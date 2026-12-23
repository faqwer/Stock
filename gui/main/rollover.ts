import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { ipcMain } from 'electron'

import { run, tail } from './childProc'
import type { Roots } from './config'
import { daemonRunning, kisChildEnv, setRolloverProbe } from './daemonControl'

/**
 * 익일 손절·익절선 재배치 트리거 (IPC `rollover:run` / `rollover:status`).
 *
 * **왜 GUI에 붙이나 (단계 2.5 S5).** 워크플로우 C-2는 사용자가 CLI로 돌리는 절차였는데,
 * 설치본에서는 코드 루트와 데이터 루트가 갈라져 **사용자가 `STOCK_ROOT`를 직접 걸어야 한다.**
 * 빠뜨리면 코드 루트의 빈 `state/`에 재배치가 돌고 **실보유 포지션의 손절선은 갱신되지
 * 않는다** — 그러고도 스크립트는 성공으로 끝난다. 그 실수를 없애려고 GUI가 spawn을 소유한다.
 *
 * **판정 로직은 여기 없다.** `scripts/rollover-lines.mjs`를 spawn하는 얇은 껍데기다
 * (`premarket.ts`와 같은 방침) — 재배치 규칙이 TypeScript와 Node 양쪽에 생기면 갈라진다.
 *
 * ★★ **데몬과 양방향으로 배타적이다.** 데몬은 틱마다 `positions.json`을 read-modify-write
 *    하므로, 재배치가 같은 파일을 쓰면 **재배치 결과가 통째로 유실된다**(백로그 후보 E-1).
 *    손절선 상향이 조용히 사라지는 형태라 다음 날 아침까지 아무도 모른다.
 *      - 이쪽 → 저쪽: `daemonRunning()`으로 시작을 막는다.
 *      - 저쪽 → 이쪽: `setRolloverProbe()`로 **재배치 중 데몬 기동을 막는다**(리뷰 지적).
 *    한 방향만 막으면 그 사이의 좁은 창이 그대로 남는다.
 */

// 채널명은 preload가 단일 출처다. 값 import는 금지(main이 preload를 실행하면 크래시).
const CHANNELS: Pick<typeof import('./preload').CHANNELS, 'rolloverRun' | 'rolloverStatus'> = {
  rolloverRun: 'rollover:run',
  rolloverStatus: 'rollover:status',
}

/** KIS를 부르지 않는 순수 계산이다(포지션·국면 파일만 읽는다). 장전 브리핑의 10분과 다르다. */
const ROLLOVER_TIMEOUT_MS = 60_000

/**
 * 재배치 출력은 종목별 변경 내역이 본문이라 기본 tail(12줄)로는 잘린다 — 포지션 3~4건이면
 * "무엇이 바뀌었는지"가 화면에서 사라진다. 이 화면이 그것을 볼 유일한 자리다.
 */
const OUTPUT_LINES = 60

/** 0=정상 · 1=실패(저장 안 됨) · 2=저장됨 + 손절 감시 경보(예약 또는 잔여 무감시 · 스크립트 헤더 참조). */
const EXIT_SAVED_WITH_ALERT = 2

export type RolloverResult = 'done' | 'alert' | 'failed' | 'busy' | 'blocked'

export interface RolloverResponse {
  ok: boolean
  result: RolloverResult
  at?: string
  /** 어느 파티션을 건드렸는지 — 응답에 실어 화면이 되짚어 보여준다. */
  dryRun?: boolean
  preview?: boolean
  reason?: string
  exitCode?: number | null
  /** 재배치 요약(스크립트 stdout+stderr). **성공해도 보여준다** — 무엇이 바뀌었는지가 본문이다. */
  output?: string[]
}

export interface RolloverStatus {
  /** 오늘 데몬 기동의 드라이런 여부. null = 오늘 기동 이력 없음(짝을 알 수 없다). */
  todayDryRun: boolean | null
  /** 오늘 데몬 기동의 계좌 모드(하트비트 `mode`). null = 오늘 기동 이력 없음 또는 paper/live 가 아님. 표시 전용. */
  todayMode: 'paper' | 'live' | null
  /** 각 파티션의 보유 포지션 수. **둘 다 보여주는 것이 요점이다**(아래 참조). */
  counts: { real: number; dryrun: number }
  /** 각 파티션이 오늘 이미 재배치됐는지 — 스크립트의 멱등성 가드와 같은 판정. */
  rolledToday: { real: boolean; dryrun: boolean }
}

let running = false

function readJsonSafe(path: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** KST 기준 같은 날인가. 스크립트의 `kstParts` 비교와 같은 판정이다. */
function isTodayKst(iso: unknown): boolean {
  if (typeof iso !== 'string') return false
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return false
  const fmt = (d: Date) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d)
  return fmt(new Date(t)) === fmt(new Date())
}

export interface PositionPartition {
  /** 그 파티션의 보유 포지션 수(미체결 낙관적 포지션 포함). */
  count: number
  rolledToday: boolean
  /**
   * 파일을 **확정적으로** 판독했는가. `false` = 미지(파일은 있는데 내용을 못 읽었다).
   *
   * `readJsonSafe` 는 부재와 파싱 실패를 둘 다 `null` 로 접는데, 그 접기는 손상된 파일을
   * **"보유 0건"** 으로 읽는 fail-open 이다. 재배치에서는 무해했지만(어차피 스크립트가 다시
   * 읽는다) 장중 편성 판정에서는 **무감시 공백을 여는 방향**이라 갈라야 한다(후보 AH 축 1-G).
   * 부재는 첫 실행의 정상 상태이므로 0건이 맞다 — 미지가 아니다.
   */
  readable: boolean
}

/**
 * 포지션 파티션 판독기 — **리포에 한 벌뿐이다**(사본 금지 · `engine/daemonPid.mjs` 와 같은 축).
 * 소비자는 `rolloverStatus`(둘 다 보고)와 `premarket.ts` 의 장중 편성 게이트다.
 */
export function readPositionsPartition(dataRoot: string, dryRun: boolean): PositionPartition {
  const file = resolve(dataRoot, 'state', dryRun ? 'positions.dryrun.json' : 'positions.json')
  const data = readJsonSafe(file)
  // 부재 → 판독 성공(0건) · 존재하는데 못 읽음 → 미지. `positions` 가 배열이 아닌 것도 미지다
  // (엔진이 쓴 파일은 언제나 배열을 담는다 — 아니면 파일이 손상된 것이다).
  const readable = data === null ? !existsSync(file) : Array.isArray(data.positions)
  const positions = Array.isArray(data?.positions) ? data.positions : []
  return { count: positions.length, rolledToday: isTodayKst(data?.rolledOverAt), readable }
}

/**
 * ★ **두 파티션을 모두 보고한다** (리뷰 차단 지적).
 *
 * 초판은 `daemon-status.json` 하나로 대상을 정했는데, 그것은 **오늘 마지막 기동의 모드**다.
 * 오전 실거래 → 오후 드라이런 테스트를 한 날에는 대상이 드라이런으로 잡혀, 버튼이 드라이런
 * 파티션만 재배치하고 **실보유 포지션은 손대지 않은 채 "완료"로 끝난다** — §6.4가 그날
 * 실행되지 않고 손절선이 어제 값에 머문다. CLI 안내도 목록에서 뺐으므로 남은 경로가 없었다.
 *
 * 그래서 판정을 화면에 넘기지 않고 **사실을 넘긴다**: 어느 쪽에 포지션이 몇 건 있고 어느 쪽이
 * 오늘 이미 돌았는지. 기본 대상은 여전히 하트비트가 정하되, 반대편에 남은 포지션이 보인다.
 */
export function rolloverStatus(roots: Roots): RolloverStatus {
  const hb = readJsonSafe(resolve(roots.data, 'state', 'daemon-status.json'))
  const real = readPositionsPartition(roots.data, false)
  const dryrun = readPositionsPartition(roots.data, true)
  return {
    todayDryRun:
      hb && isTodayKst(hb.lastTickAt ?? hb.startedAt) ? hb.dryRun === true : null,
    // 후보 BK — 표시 전용(판정 입력 아님). dryRun 짝과 **같은 하트비트·같은 오늘 조건**에서 읽는다.
    // ⛔ paper/live 가 아니면 null — `.env` 등 다른 원천으로 메우지 마라(추측 금지 · 원천 하나).
    todayMode:
      hb && isTodayKst(hb.lastTickAt ?? hb.startedAt) && (hb.mode === 'paper' || hb.mode === 'live')
        ? hb.mode
        : null,
    counts: { real: real.count, dryrun: dryrun.count },
    rolledToday: { real: real.rolledToday, dryrun: dryrun.rolledToday },
  }
}

/** 하트비트 파일이 **있는데** 못 읽는다 — `rolloverStatus` 는 이것을 "오늘 기동 없음"(null)으로 접으므로 모드 전환(GO-2 P4)이 따로 본다. */
export function heartbeatUnreadable(dataRoot: string): boolean {
  const file = resolve(dataRoot, 'state', 'daemon-status.json')
  return existsSync(file) && readJsonSafe(file) === null
}

export async function runRollover(
  roots: Roots,
  { dryRun, preview, force }: { dryRun: boolean; preview: boolean; force: boolean },
): Promise<RolloverResponse> {
  // 두 가드 모두 첫 await 이전에 동기적으로 돈다 — 사이에 다른 요청이 끼어들 틈이 없다.
  if (running) return { ok: false, result: 'busy' }
  if (daemonRunning(roots.data)) {
    return {
      ok: false,
      result: 'blocked',
      reason:
        '데몬이 가동 중입니다. 정지 후 실행하십시오 — 가동 중에 재배치하면 데몬이 같은 파일을 덮어써 손절선 상향이 유실됩니다.',
    }
  }
  // ★ 짝 맞추기를 **main도 검사한다**. 렌더러의 비활성만 믿으면, 그 조건이 회귀하는 순간
  //   `dryRun: false`가 그대로 실거래 재배치로 통과한다. 오늘 기동 이력이 없으면 어느 쪽이
  //   맞는지 알 수 없으므로 거부한다 — 추측하지 않는다(`daemon:start`와 같은 방침).
  const st = rolloverStatus(roots)
  if (!preview && st.todayDryRun === null) {
    return {
      ok: false,
      result: 'blocked',
      reason:
        '오늘 데몬 기동 이력이 없어 드라이런 여부를 확정할 수 없습니다. 미리보기는 가능합니다.',
    }
  }
  // L0 C4-3·4 — 모드·주소는 `.env` 파생 정합 쌍 + 당일 모드 일관성. 실패면 spawn 0 · 기존 `blocked` 경로(사유 표시 ·
  //   장후 자동 패스는 그 결과를 단계 실패로 분류한다). ⛔ 미리보기도 예외가 아니다(같은 계좌 판독).
  const trading = kisChildEnv(roots.data)
  if (!trading.ok) return { ok: false, result: 'blocked', reason: `${trading.reason} — ${trading.detail}` }
  running = true
  try {
    const r = await run(
      process.execPath,
      [
        `--env-file=${resolve(roots.data, '.env')}`,
        resolve(roots.repo, 'scripts', 'rollover-lines.mjs'),
        ...(dryRun ? ['--dry-run'] : []),
        ...(preview ? ['--preview'] : []),
        ...(force ? ['--force'] : []),
      ],
      roots.repo,
      ROLLOVER_TIMEOUT_MS,
      // `premarket.ts`와 같은 원천(`kisChildEnv`)의 모드·주소다 — 셸 값이 `.env` 와 다르면 이미 거부됐다.
      // STOCK_ROOT를 빠뜨리면 코드 루트의 빈 state/를 재배치한다 — 이 모듈의 존재 이유다.
      {
        ELECTRON_RUN_AS_NODE: '1',
        STOCK_ROOT: roots.data,
        ...trading.env,
      },
      // 장후 자동 패스의 재배치도 이 호출 하나를 지난다 — 로깅은 여기서만 한다(이중 기록 금지 · 후보 AQ).
      { dataRoot: roots.data, name: 'rollover' },
    )
    const at = new Date().toISOString()
    // 스크립트는 손절선 없이 남은 포지션을 **stderr**로 경보한다. stdout만 보여주면 그 경보가
    // 화면에서 사라진다 — 붙여서 넘긴다.
    const output = tail(`${r.stdout}\n${r.stderr}`, OUTPUT_LINES)
    if (r.code === 0) return { ok: true, result: 'done', at, dryRun, preview, output }
    // ★ **저장됐는데 경보가 있는 상태를 실패로 접지 않는다.** 실패로 보이면 사용자가 다시
    //   누르고, 그때마다 holdingDays가 올라가 익일 시초가 청산이 앞당겨진다.
    if (r.code === EXIT_SAVED_WITH_ALERT) {
      return { ok: true, result: 'alert', at, dryRun, preview, output }
    }
    return { ok: false, result: 'failed', at, dryRun, preview, exitCode: r.code, output }
  } finally {
    running = false
  }
}

export function registerRollover(roots: Roots): void {
  // 역방향 가드 — 재배치가 도는 중에는 데몬을 띄우지 못한다(위 헤더 주석).
  setRolloverProbe(() => running)

  ipcMain.handle(CHANNELS.rolloverStatus, () => rolloverStatus(roots))

  ipcMain.handle(CHANNELS.rolloverRun, async (_e, payload: unknown) => {
    // **기본값으로 메우지 않는다.** dryRun을 추측하면 드라이런 테스트가 실보유 포지션의
    // 손절선을 재배치한다(워크플로우 C의 짝 맞추기). `daemon:start`와 같은 방침이다.
    // `preview`도 boolean 필수다 — 미지정을 "저장함"으로 접으면 안전하지 않은 쪽이 기본이 된다.
    const p = (payload ?? {}) as { dryRun?: unknown; preview?: unknown; force?: unknown }
    if (typeof p.dryRun !== 'boolean' || typeof p.preview !== 'boolean') {
      return {
        ok: false,
        result: 'failed' as const,
        reason: 'dryRun·preview(boolean)이 필요합니다.',
      }
    }
    return runRollover(roots, {
      dryRun: p.dryRun,
      preview: p.preview,
      force: p.force === true,
    })
  })
}
