import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { ipcMain } from 'electron'

import { run } from './childProc'
import type { Roots } from './config'
import { daemonRunning, kisChildEnv, sendAutoStartNotification, setPostmarketProbe } from './daemonControl'
import { type TradingMode } from './envFile'
import { rolloverStatus, runRollover, type RolloverResponse } from './rollover'
import { loadCalendar, type CalendarApi } from './schedule'

/**
 * 장후 정산 자동화 (후보 Y-5 · IPC `postmarket:run` / `postmarket:status`).
 *
 * 워크플로우 C 의 1~3 번(`settle-day` → `rollover-lines` → `kis-master`)을 거래일 장후에
 * **한 번** 순차 실행하고, 끝에 상태 동기화(`sync-state --sync` · 후보 AU R4-2)를 붙인다.
 * 정산과 재배치 사이에 주도주 L1 판정(`leader-l1.mjs` · DN-8 R5)이 돈다 — 재배치가 그 판정 파일을 읽는다.
 * 4 번(장후 LLM)은 자동화 대상이 아니다 — 엔진이 스스로 에이전트를 부르지 않는다(제1원칙 §2.3).
 *
 * ── 왜 GUI 타이머인가 (판정 1) ───────────────────────────────────────────────
 * 데몬 종료 훅이 아니다. 훅은 **비정상 종료한 날 통째로 빠지고**, 죽는 프로세스 안에서 돌아
 * `daemon.pid` 가 아직 살아 있으며(재배치는 "데몬이 없을 때"가 전제다), 주문을 내는 프로세스에
 * 35 분짜리 KIS 배치를 spawn 할 권한을 새로 주게 된다.
 *
 * ── 왜 "창"인가 (판정 2 · ⛔ `dueTrigger` 로 바꾸지 마라) ────────────────────
 * 브리핑(`STAGE_TIMES`)의 **분 단위 정확 일치 · 소급 없음**은 1단계 산출물이 데몬 기동(`AUTO_START_TIMES`)의 입력이라
 * *늦은 실행이 의미를 바꾸기* 때문이다. 장후는 반대다 — 입력(종가·보유·캔들)이 전부 확정값이라
 * 17 시에 돌아도 15:50 과 결과가 같다. 반대로 창을 닫으면 *"15:50 에 GUI 를 안 켜 둔 날은
 * 재배치가 통째로 빠진다"* 가 되어 익일 아침 손절선이 **어제 값**으로 남는다(운영규칙 2 역행).
 * **단, 휴장일 판정은 `engine/calendar.mjs`(= `schedule.ts::loadCalendar`) 하나뿐이다** —
 * 사본을 만들면 엔진과 갈라진다.
 *
 * ⛔ **15:40 으로 당기지 마라.** 데몬 tick 은 `TICK_BUDGET_MS`+드레인이 붙어 실제 종료가
 *    최대 ~15:43 이고, 데몬이 살아 있으면 `fetch-candles` 가 **조용히 0 건**으로 건너뛴 채
 *    정산이 **성공으로 끝난다**. 그날 파생 청산선(§6.3)과 코어 모멘텀이 근거를 잃는다.
 *
 * ⛔ **자동화는 데몬을 STOP 시키지 않는다**(판정 2). 데몬은 15:40 에 스스로 끝난다. 기다리거나,
 *    22:00 에 알리고 포기한다 — 한 줄의 회귀가 손절 감시를 끄는 권한이라 대가가 비대칭이다.
 *
 * ── 판정 로직은 여기 없다 (불변식 8) ────────────────────────────────────────
 * `premarket.ts`·`rollover.ts` 와 같은 방침이다. 이 모듈은 spawn 껍데기이고 규칙은 전부
 * `scripts/` 가 소유한다. 재배치는 spawn 조차 새로 짜지 않고 **`rollover.ts::runRollover`** 를
 * 부른다 — 데몬 가드·`todayDryRun` 가드·`exit 2` 해석·역방향 probe 가 두 벌이 되면 갈라진다.
 */

// 채널명은 preload가 단일 출처다. 값 import는 금지(main이 preload를 실행하면 크래시).
const CHANNELS: Pick<typeof import('./preload').CHANNELS, 'postmarketRun' | 'postmarketStatus'> = {
  postmarketRun: 'postmarket:run',
  postmarketStatus: 'postmarket:status',
}

// ---------------------------------------------------------------------------
// 상수 (§4.1) — ⛔ 설정 파일·환경변수로 노출하지 마라(스펙 확정값)
// ---------------------------------------------------------------------------
/** 창 시작 15:50 KST. 데몬 최대 종료 시각(~15:43)에 7분 여유. */
export const POSTMARKET_START_MIN = 15 * 60 + 50
/** 창 마감 22:00 KST. 최악 소요(76분)를 더해도 KST 자정을 넘지 않는다. */
export const POSTMARKET_DEADLINE_MIN = 22 * 60
/** 브리핑·자동 START 와 같은 폴링 주기. 소비자는 아래 `setInterval` 하나다. */
const POSTMARKET_POLL_MS = 20_000
/** 정산은 KIS 를 ~180회 태운다(지수·보유·유니버스 캔들). 실측 ~5분. */
export const SETTLE_TIMEOUT_MS = 900_000
/**
 * 종목마스터 갱신 상한(후보 EU ① R1-6) — 다운로드 1건(스크립트 내부 fetch 타임아웃 30초 · `MASTER_DOWNLOAD_TIMEOUT_MS`) +
 * 파싱·원자적 교체. 내부 타임아웃보다 길게 둔다 — `run()` 의 `timeout` 은 자식을 **강제 종료**하고 `code: null` 을 돌려준다
 * (교체는 tmp → rename 이라 죽어도 직전 파일이 남는다). 옛 월간 보유 편성(`core-monthly` · 60분)은 장후 패스에서 빠졌다.
 */
export const MASTER_TIMEOUT_MS = 300_000
/**
 * 주도주 L1(DN-8 R5-2) 상한 — 첫 백필 632 호출(KRX)을 덮는다. 스크립트 내부 수집 상한 25분보다 길게 둔다
 * (⛔ 짧게 두면 `run()` 이 수집 도중 자식을 죽이고 `failed` — 받은 스냅샷은 남아 다음 패스가 잇는다).
 */
export const LEADER_TIMEOUT_MS = 1_800_000
/** 주도주 L1 결과 줄 접두(stdout) — 원천은 `scripts/leader-l1.mjs::LEADER_LINE_MARKER`(ESM 이라 import 불가 · 리터럴 사본). */
export const LEADER_LINE_PREFIX = 'LEADER_L1_LINE '
/**
 * 상태 동기화 합계 상한 — 원천은 `engine/sync/base.mjs::SYNC_PARENT_TIMEOUT_MS`(CJS 라 import 불가 · 리터럴 사본 ·
 * `G-AU4 ⓙ` 가 같은 값인지 잰다). sync-state 는 첫 쓰기 전에 자기 예산(`SYNC_COMMIT_BUDGET_MS`)을 보고 넘으면
 * 쓰지 않고 멈춘다 — 이 kill 이 쓰기 도중에 떨어지지 않게 하는 짝이다. 넘기면 `run()` 이 죽이고 `failed`.
 */
export const SYNC_TIMEOUT_MS = 90_000
/**
 * 동기화가 **돌지 않은** exit 0 — 미설정·로컬 가동 중·다른 PC 데몬 생존. 구분은 stdout 마커다
 * (⛔ exit code 하나로 미설정을 가르지 않는다 · `G-TG10` 승계). 성공으로 적으면 요약이 거짓이 된다.
 */
const SYNC_NOT_RUN = /^SYNC_(UNCONFIGURED|BUSY|REMOTE_DAEMON_LIVE)\b/m

// ---------------------------------------------------------------------------
// 마커 (§4.2)
// ---------------------------------------------------------------------------
/** `ok`=성공 · `alert`=저장됨+경보(성공이다) · `already`=오늘 이미 완료(실패가 아니다) · `failed` · `skipped`. */
export type StepResult = 'ok' | 'alert' | 'already' | 'failed' | 'skipped'

export interface PostmarketSteps {
  settle: StepResult
  /** 주도주 L1 판정(DN-8 R5-3). 옛 마커(필드 없음)는 `skipped` 로 읽는다(`readPostmarketMarker`). */
  leader: StepResult
  rollover: StepResult
  /** 종목마스터 갱신(EU ① R1-6 · 옛 `core`). 옛 마커(필드 없음)는 `skipped` 로 읽는다(`readPostmarketMarker`). */
  master: StepResult
  /** 상태 동기화(AU R4-2). `alert` = exit 2(충돌 묶음만 무변경) · `skipped` = 미설정 등 미실행. */
  sync: StepResult
}

export interface PostmarketMarker {
  /** 소비 판정은 이 필드 **하나**다 — KST ISO 날짜가 오늘이면 오늘 슬롯은 소비됐다. */
  date: string
  /** 어느 파티션을 건드렸는지. 미실행(창 마감)일 때만 null. */
  dryRun: boolean | null
  startedAt: string
  /** 패스 도중 GUI 가 죽으면 null 로 남는다 — 그래도 오늘 슬롯은 소비된 것으로 본다(불변식 6). */
  finishedAt: string | null
  steps: PostmarketSteps
  trigger: 'auto' | 'manual'
}

function markerPath(dataRoot: string): string {
  return resolve(dataRoot, 'state', 'postmarket-run.json')
}

/**
 * 판독 실패(손상·EACCES)는 **부재와 같게** 취급한다 — 패스를 한 번 더 도는 쪽이 안전하다.
 * 진짜 위험인 재배치 이중 실행은 `positions.json::rolledOverAt` 이 따로 막는다(2층 멱등).
 */
export function readPostmarketMarker(dataRoot: string): PostmarketMarker | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(markerPath(dataRoot), 'utf8'))
    if (!parsed || typeof parsed !== 'object') return null
    const m = parsed as Partial<PostmarketMarker>
    if (typeof m.date !== 'string') return null
    // DN-8 R5-3 — 옛 빌드 마커에는 `leader` 가 없다 → 미실행으로 읽는다(⛔ 성공으로 메우지 마라).
    const steps = { ...(m.steps as Partial<PostmarketSteps> | undefined) }
    if (steps.leader === undefined) steps.leader = 'skipped'
    // EU ① R1-6 — 옛 빌드 마커는 `core` 를 갖고 `master` 가 없다 → 미실행으로 읽는다(⛔ `core` 값을 옮겨 적지 마라 — 다른 단계다).
    if (steps.master === undefined) steps.master = 'skipped'
    return { ...(m as PostmarketMarker), steps: steps as PostmarketSteps }
  } catch {
    return null
  }
}

/**
 * 후보 GO-2 — 모드 전환이 상태 폴더를 새로 만들면 오늘 장후 마커가 백업으로 간다. 그날 장후 패스를 **마치고** 전환했을 때만
 * 그 날짜를 새 `state` 에 남긴다(없으면 22:00 에 거짓 "장후 정산 미실행" 이 나간다).
 * ⛔ 마커(`postmarket-run.json`) 자체를 옮기지 마라 — 전환 뒤 같은 날 새 모드 데몬을 켜면 그날 장후 패스가 막힌다.
 */
const SWITCH_NOTE = 'mode-switch-postmarket.json'
export function writeSettledBeforeSwitch(dataRoot: string, isoDate: string): void {
  const file = resolve(dataRoot, 'state', SWITCH_NOTE)
  writeFileSync(`${file}.tmp`, JSON.stringify({ settledDate: isoDate }), 'utf8')
  renameSync(`${file}.tmp`, file)
}
/** 전환 전에 장후 패스를 마친 날짜. 부재·판독 실패는 null(= 경보를 살리는 쪽). */
export function settledBeforeSwitchDate(dataRoot: string): string | null {
  try {
    const d = JSON.parse(readFileSync(resolve(dataRoot, 'state', SWITCH_NOTE), 'utf8'))?.settledDate
    return typeof d === 'string' ? d : null
  } catch {
    return null
  }
}

/** tmp → rename. 반쪽 JSON 이 남으면 다음 판독이 "오늘 안 돌았다" 로 읽어 패스를 또 돈다. */
function writeMarker(dataRoot: string, marker: PostmarketMarker): void {
  const file = markerPath(dataRoot)
  const tmp = `${file}.tmp`
  mkdirSync(resolve(dataRoot, 'state'), { recursive: true })
  writeFileSync(tmp, `${JSON.stringify(marker, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  renameSync(tmp, file)
}

// ---------------------------------------------------------------------------
// 단계 실행기 (주입 가능 — 게이트가 35분짜리 실측 단계를 돌 수 없다)
// ---------------------------------------------------------------------------
export interface PostmarketStepRunner {
  /** `settle-day`·`leader-l1`·`kis-master`·`sync-state` spawn. 기본 구현은 `childProc.run`. */
  exec(
    roots: Roots,
    args: string[],
    timeoutMs: number,
    // 로그 파일 이름 — 호출부 리터럴이다. ⛔ args 에서 파생시키지 마라(후보 AQ 규칙 1-3).
    logName: string,
  ): Promise<{ code: number | null; stdout: string; stderr: string }>
  /** 재배치. 기본 구현은 `rollover.ts::runRollover` — ⛔ spawn 을 새로 짜지 않는다. */
  rollover(
    roots: Roots,
    opts: { dryRun: boolean; preview: boolean; force: boolean },
  ): Promise<RolloverResponse>
}

/**
 * 장후 단계 자식의 모드·주소(L0 C4-3·4) — `.env` 파생 정합 쌍 + 당일 모드 일관성(오늘 데몬 모드 ≠ `.env` 면 거부).
 * 실패면 **던진다** — 각 단계의 `try/catch` 가 `failed` 로 접고 요약 알림이 그 단계를 실패로 싣는다(기존 경로 · 새 알림 0 ·
 * spawn 0). ⛔ 모드를 추측해 메우지 마라(`Y-5`).
 */
function stepTradingEnv(dataRoot: string): Record<string, string> {
  const trading = kisChildEnv(dataRoot)
  if (!trading.ok) throw new Error(`${trading.reason} — ${trading.detail}`)
  return trading.env
}

const defaultRunner: PostmarketStepRunner = {
  exec: (roots, args, timeoutMs, logName) =>
    run(
      process.execPath,
      args,
      roots.repo,
      timeoutMs,
      {
        // `premarket.ts`·`rollover.ts` 와 같은 원천(`kisChildEnv`)의 env 다.
        // ⛔ STOCK_ROOT 를 빠뜨리지 마라 — 코드 루트의 빈 state/ 를 정산하고도 성공으로 끝난다.
        ELECTRON_RUN_AS_NODE: '1',
        STOCK_ROOT: roots.data,
        ...stepTradingEnv(roots.data),
      },
      { dataRoot: roots.data, name: logName },
    ),
  rollover: (roots, opts) => runRollover(roots, opts),
}

let runner: PostmarketStepRunner = defaultRunner

/** 패스 실행 중인가 — 백테스트 원천 수집(`backtestCollect.ts`)이 겹치지 않으려고 읽는다(읽기 전용). */
export const postmarketRunning = (): boolean => running

/** 게이트가 실제 spawn 없이 단계 결과를 주입한다. 프로덕션 경로는 null 로 되돌린다. */
export function _setStepRunnerForTest(r: PostmarketStepRunner | null): void {
  runner = r ?? defaultRunner
}

// ---------------------------------------------------------------------------
// 결과 분류 (§4.4-5) — 순수 함수
// ---------------------------------------------------------------------------
/**
 * ★ `exit 2`(저장됨 + 손절 감시 경보)는 **성공**이고, `exit 1` + "오늘 이미 재배치됨"은
 *   **실패가 아니다**. 실패로 접으면 사용자가 다시 누르고, 그때마다 `holdingDays` 가 올라가
 *   익일 시초가 청산이 앞당겨진다.
 *
 * @param alreadyRolled `rolloverStatus().rolledToday[파티션]` — **1차 근거는 이 사실**이고
 *                      출력 문자열 대조는 보조다(⛔ grep 단독 판정 금지).
 */
export function classifyRollover(res: RolloverResponse, alreadyRolled: boolean): StepResult {
  if (res.result === 'done') return 'ok'
  if (res.result === 'alert') return 'alert'
  if (res.exitCode === 1 && alreadyRolled) return 'already'
  return 'failed'
}

// ---------------------------------------------------------------------------
// 텔레그램 요약 (§4.5) — 하루 1건
// ---------------------------------------------------------------------------
const STEP_KO: Record<StepResult, string> = {
  ok: '완료',
  alert: '⚠️ 경보',
  already: '이미 완료',
  failed: '실패',
  skipped: '미실행',
}

function readSnapshotLine(dataRoot: string, dryRun: boolean, isoDate: string): string {
  // ⛔ `settle-day.mjs` 에 결과 마커를 새로 심지 마라 — 이미 있는 산출물이 같은 정보를 갖는다.
  try {
    const file = resolve(dataRoot, 'state', dryRun ? 'snapshot.dryrun.json' : 'snapshot.json')
    const s = JSON.parse(readFileSync(file, 'utf8')) as {
      date?: unknown
      todayFills?: unknown
      portfolio?: { todayRealizedPnlPct?: unknown }
    }
    // 오늘 것이 아니면 수치를 싣지 않는다 — 어제 값을 오늘 실적으로 적으면 거짓이 하나 는다.
    if (s.date !== isoDate) return ''
    const fills = Array.isArray(s.todayFills) ? s.todayFills.length : null
    const pct = s.portfolio?.todayRealizedPnlPct
    const parts: string[] = []
    if (fills !== null) parts.push(`체결 ${fills}건`)
    if (typeof pct === 'number' && Number.isFinite(pct)) {
      parts.push(`실현 ${pct > 0 ? '+' : ''}${pct}%`)
    }
    return parts.length > 0 ? ` (${parts.join(' · ')})` : ''
  } catch {
    return ''
  }
}

/**
 * 텔레그램 모드 어휘 3종(후보 BK §4.4 · `모의투자`/`⚠️ 실투자`/`테스트`). ⛔ `실거래` 를 되살리지 마라 —
 * 드라이런 축의 반대말이라 모의투자 계좌가 실전으로 오독된다.
 * `모드 미확정` = 하트비트 부재(실행 안 함 · Y-5) · `모드 미확인` = 실행은 했으나 하트비트 `mode` 가 paper/live 가 아님.
 */
function modeLabel(dryRun: boolean | null, tradingMode: TradingMode | null): string {
  if (dryRun === null) return '모드 미확정'
  if (dryRun) return '테스트'
  return tradingMode === 'live' ? '⚠️ 실투자' : tradingMode === 'paper' ? '모의투자' : '모드 미확인'
}

export function buildSummaryMessage(input: {
  marker: PostmarketMarker
  settleDetail: string
  /** DN-8 R5-4 — `leader-l1` stdout 의 `LEADER_L1_LINE ` 접두 줄 본문(없으면 빈 배열 · 줄 생략). */
  leaderLines?: string[]
  rolloverNote: string | null
  otherPartition: { count: number } | null
  missedReason: string | null
  /**
   * 오늘 하트비트의 계좌 모드(`rolloverStatus().todayMode` — dryRun 짝과 같은 원천) · 드라이런 날에도 반대
   * 파티션 표기에 쓴다. ⛔ 정산 시각의 `.env` 로 메우지 마라 — 데몬이 실제로 돈 모드가 아닐 수 있다.
   */
  tradingMode: TradingMode | null
}): string {
  const { marker, settleDetail, rolloverNote, otherPartition, missedReason, tradingMode } = input
  const values = [marker.steps.settle, marker.steps.leader, marker.steps.rollover, marker.steps.master, marker.steps.sync]
  const day = marker.date.slice(5)
  if (missedReason) {
    // 🚨 — 재배치가 빠지면 익일 손절선이 어제 값으로 남는다(Y-5 · 창이 존재하는 이유).
    return [
      `🚨 장후 정산 미실행 — ${day}`,
      '재배치가 돌지 않아 익일 손절선이 어제 값으로 남습니다.',
      `사유: ${missedReason}`,
      '→ GUI 의 장후 정산 버튼으로 실행하세요',
      '',
      `${day} · ${modeLabel(marker.dryRun, tradingMode)}`,
    ].join('\n')
  }
  // 모드는 꼬리가 아니라 첫 줄에 둔다 — 정례 보고의 유일한 식별값이고 `모드 미확인`(6자)이어도 30자 안이다.
  const lines = [
    values.includes('failed')
      ? `⚠️ 장후 정산 일부 실패 — ${modeLabel(marker.dryRun, tradingMode)}`
      : `📊 장후 정산 완료 — ${modeLabel(marker.dryRun, tradingMode)}`,
  ]
  lines.push(`· 정산: ${STEP_KO[marker.steps.settle]}${settleDetail}`)
  // DN-8 R5-4 — 판정·수집·중단 기준 줄은 스크립트가 쓴 본문 그대로(발송 +0 · 줄이 없으면 생략). 단계 실패는 줄 없이도 보인다.
  for (const l of input.leaderLines ?? []) lines.push(`· 주도주 L1: ${l}`)
  if (marker.steps.leader === 'failed') lines.push(`· 주도주 L1: ${STEP_KO.failed}`)
  lines.push(
    `· 손절·익절선 재배치: ${STEP_KO[marker.steps.rollover]}${rolloverNote ? ` — ${rolloverNote}` : ''}`,
  )
  // 발동일이 아니면 `exit 0` no-op 이다 — 성공과 구분하지 않는다(§4.4-4).
  lines.push(`· 종목마스터 갱신: ${STEP_KO[marker.steps.master]}(해당 없는 날 포함)`)
  // 상세(무엇이 바뀌었나·무엇이 충돌했나)는 sync-state 가 스스로 1건 보낸다(R0-5) — 여기는 결과만.
  lines.push(
    `· 상태 동기화: ${STEP_KO[marker.steps.sync]}${
      marker.steps.sync === 'alert' ? ' — 충돌 묶음 무변경(GUI 에서 확인)' : ''
    }`,
  )
  // 짝을 모르면(dryRun null) "반대" 도 모른다 — 줄을 넣지 않는다(null 을 테스트로 적지 않는다).
  if (otherPartition && otherPartition.count > 0 && marker.dryRun !== null) {
    // 반대 파티션 = 이 패스가 건드리지 않은 쪽(불변식 4) — 표기는 같은 모드 어휘로.
    const other = modeLabel(!marker.dryRun, tradingMode)
    lines.push(`⚠️ 다른 기록(${other})에 ${otherPartition.count}종목이 남아 있습니다 — GUI 에서 확인하세요.`)
  }
  lines.push('', `${day}${marker.trigger === 'manual' ? ' · 수동 실행' : ''}`)
  return lines.join('\n')
}

/**
 * 알림 실패가 패스를 막지 않는다(best-effort). 로그는 남긴다 — 조용한 실패가 최대 위험이다.
 *
 * ⚠️ 이 `catch` 는 사실상 도달하지 않는다 — `sendAutoStartNotification` 이 예외를 스스로 삼킨다.
 *    **미설정·발송 실패의 로그 책임은 그쪽에 있다**(`TELEGRAM_SKIPPED_MARKER` 주석 참조).
 */
async function notify(roots: Roots, message: string): Promise<void> {
  try {
    await sendAutoStartNotification(roots, message)
  } catch (e) {
    console.error('[gui] 장후 정산 요약 텔레그램 실패:', e instanceof Error ? e.message : e)
  }
}

// ---------------------------------------------------------------------------
// 패스 본문 (§4.4)
// ---------------------------------------------------------------------------
export interface PostmarketResponse {
  ok: boolean
  result: 'done' | 'busy' | 'blocked'
  reason?: string
}

/** 동시 실행 가드 — **첫 `await` 이전에** 동기적으로 세운다(§4.3 조건 4). */
let running = false

/**
 * 오늘 미실행 알림을 이미 보낸 KST 날짜. **래치가 곧 중복 방지다**
 * (`daemonControl.ts::hangAlerted` 와 같은 상태 기계 · 후보 Y-5 리뷰 차단).
 *
 * ★ 마커 쓰기가 실패하면 마커는 계속 부재이고 20초 폴링이 같은 분기로 다시 들어온다 —
 *   래치가 없으면 22:00~24:00 동안 **요약 알림이 약 360건** 나간다(불변식 10 위반).
 *   날짜가 바뀌면 자동으로 풀린다.
 */
let missedNotifiedDate: string | null = null

/** 테스트가 래치를 초기화한다. ⛔ 프로덕션에서 부르지 마라 — 하루 1건 계약이 깨진다. */
export function _resetMissedLatchForTest(): void {
  missedNotifiedDate = null
}

/**
 * 세 단계를 **반드시 직렬로** 실행한다 (⛔ `Promise.all` 금지 · 불변식 5).
 * `settle-day` 와 `leader-l1`·`sync-state` 는 서로 다른 Node 프로세스이고 KIS limiter 는 **프로세스
 * 단위**다 — 겹치면 합산 호출이 한도를 넘어 `EGW00201` 이 난다. 이 직렬성이 유일한 보호다.
 *
 * **각 단계는 독립이다** — 앞이 실패해도 뒤를 계속한다(판정 4). 뒤 단계는 앞 산출물에
 * fail-soft 로 이미 대비돼 있고, 거꾸로 뒤를 막으면 정산 실패 한 번이 그날 재배치를 막아
 * 손절선이 어제 값에 머문다.
 */
export async function runPostmarketPass(
  roots: Roots,
  {
    dryRun,
    trigger,
    cal,
  }: { dryRun: boolean; trigger: 'auto' | 'manual'; cal: CalendarApi },
): Promise<PostmarketResponse> {
  // 아래 가드는 전부 첫 await 이전에 동기적으로 돈다 — 사이에 다른 요청이 끼어들 틈이 없다.
  if (running) return { ok: false, result: 'busy' }
  if (daemonRunning(roots.data)) {
    return {
      ok: false,
      result: 'blocked',
      reason:
        '데몬이 가동 중입니다 — 지금 정산하면 캔들이 조용히 0건으로 건너뛰고, 재배치는 데몬이 덮어써 손절선 상향이 유실됩니다.',
    }
  }
  // ⛔ 모드를 추측하지 않는다(불변식 3). 추측하는 순간 드라이런 테스트가 실보유 손절선을 바꾼다.
  const before = rolloverStatus(roots)
  if (before.todayDryRun === null) {
    return {
      ok: false,
      result: 'blocked',
      reason: '오늘 데몬 기동 이력이 없어 드라이런 여부를 확정할 수 없습니다.',
    }
  }
  if (before.todayDryRun !== dryRun) {
    // 호출부가 모드를 지어낸 경우다. 값이 하나만 어긋나도 실보유 손절선이 바뀐다.
    return {
      ok: false,
      result: 'blocked',
      reason: `요청 모드(${dryRun ? '드라이런' : '실거래'})가 오늘 하트비트(${
        before.todayDryRun ? '드라이런' : '실거래'
      })와 어긋납니다.`,
    }
  }
  running = true

  const marker: PostmarketMarker = {
    // ★ 날짜 원천은 **하나**다 — 쓰는 쪽(여기)과 읽고 비교하는 쪽(`tickPostmarket`)이
    //   다른 포매터를 쓰면 한쪽이 바뀌는 날 멱등 판정이 조용히 깨진다.
    date: cal.kstParts(new Date()).isoDate,
    dryRun,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    steps: { settle: 'skipped', leader: 'skipped', rollover: 'skipped', master: 'skipped', sync: 'skipped' },
    trigger,
  }
  // ★ **마커를 첫 단계 시작 전에 남긴다**(불변식 6). 패스 도중 GUI 가 죽었을 때 재기동이
  //   재배치를 다시 돌리면 `holdingDays` 가 +1 되고 익일 시가 청산이 앞당겨진다.
  try {
    writeMarker(roots.data, marker)
  } catch (e) {
    running = false
    return {
      ok: false,
      result: 'blocked',
      reason: `패스 마커를 기록하지 못했습니다 — 중복 실행을 막을 수 없어 중단합니다: ${
        e instanceof Error ? e.message : String(e)
      }`,
    }
  }

  const envFile = `--env-file=${resolve(roots.data, '.env')}`
  let rolloverNote: string | null = null
  let leaderLines: string[] = []
  try {
    // ── 단계 1 · 정산  ⛔ `--no-candles` 금지(캔들이 이 패스의 존재 이유 절반이다)
    try {
      const r = await runner.exec(
        roots,
        [
          envFile,
          resolve(roots.repo, 'scripts', 'settle-day.mjs'),
          ...(dryRun ? ['--dry-run'] : []),
        ],
        SETTLE_TIMEOUT_MS,
        'settle-day',
      )
      marker.steps.settle = r.code === 0 ? 'ok' : 'failed'
    } catch (e) {
      console.error('[gui] 장후 정산 1/3 예외:', e instanceof Error ? e.message : e)
      marker.steps.settle = 'failed'
    }

    // ── 단계 1.5 · 주도주 L1 판정 (DN-8 R5) — ⛔ 재배치 뒤로 옮기지 마라(교체 예약이 이 판정 파일을 읽는다).
    //   인자는 `--env-file` 뿐(드라이런 축 없음 — 판정은 시장 사실) · KIS 0 · 실패는 뒤 단계를 막지 않는다.
    try {
      const r = await runner.exec(
        roots,
        [envFile, resolve(roots.repo, 'scripts', 'leader-l1.mjs')],
        LEADER_TIMEOUT_MS,
        'leader-l1',
      )
      marker.steps.leader = r.code === 0 ? 'ok' : 'failed'
      leaderLines = r.stdout
        .split(/\r?\n/)
        .filter((l) => l.startsWith(LEADER_LINE_PREFIX))
        .map((l) => l.slice(LEADER_LINE_PREFIX.length).trim())
        .filter((l) => l !== '')
    } catch (e) {
      console.error('[gui] 장후 정산 주도주 L1 예외:', e instanceof Error ? e.message : e)
      marker.steps.leader = 'failed'
    }

    // ── 단계 2 · 재배치
    //   ⛔ **`force: false` 를 바꾸지 마라.** 강제 플래그의 소유자는 **사람**(GUI 재배치 버튼)이다.
    //   자동 경로가 재시도를 높이려는 순간 `holdingDays` 가 +1 되고,
    //   팔리지 않아야 할 종목이 익일 시가에 팔린다(불변식 1).
    try {
      const res = await runner.rollover(roots, { dryRun, preview: false, force: false })
      marker.steps.rollover = classifyRollover(
        res,
        rolloverStatus(roots).rolledToday[dryRun ? 'dryrun' : 'real'],
      )
      const lastLine = res.output?.filter((l) => l.trim() !== '').slice(-1)[0]
      if (marker.steps.rollover === 'already') {
        // ⛔ 스크립트의 stderr 를 그대로 싣지 마라 — 그 끝줄이 강제 재실행 안내라서, 정상 상황을
        //   알리는 메시지가 사용자를 강제 재실행으로 떠민다(불변식 1 이 막는 바로 그 행동이다).
        rolloverNote = '오늘 이미 재배치됐습니다 — 다시 돌리지 않았습니다(정상)'
      } else if (marker.steps.rollover !== 'ok') {
        rolloverNote = res.reason ?? lastLine ?? null
      }
    } catch (e) {
      console.error('[gui] 장후 정산 2/3 예외:', e instanceof Error ? e.message : e)
      marker.steps.rollover = 'failed'
    }

    // ── 단계 3 · 종목마스터 갱신 (후보 EU ① R1-5·R1-6 · 옛 월간 보유 편성 자리). 드라이런 축이 없다(시장 사실) ·
    //   KIS 0 · 발동일(다음 거래일이 1~5번째 · 캐시 월 불일치)이 아니면 no-op exit 0 · 실패는 뒤 단계를 막지 않는다.
    //   ⛔ 옛 월간 보유 편성 스크립트를 되살리지 마라(EU 삭제 · 코어 계획은 apply-plan 이 거부한다).
    try {
      const r = await runner.exec(
        roots,
        [envFile, resolve(roots.repo, 'scripts', 'kis-master.mjs')],
        MASTER_TIMEOUT_MS,
        'kis-master',
      )
      marker.steps.master = r.code === 0 ? 'ok' : 'failed'
    } catch (e) {
      console.error('[gui] 장후 정산 3/3 예외:', e instanceof Error ? e.message : e)
      marker.steps.master = 'failed'
    }

    // ── 단계 4 · 상태 동기화 (후보 AU R4-2) — **kis-master 뒤**(재배치 손절선이 확정된 뒤 올린다).
    //   드라이런 날에도 돈다 — 스크립트가 실거래 파티션만 만진다(R0-7 · `--dry-run` 인자 자체가 없다).
    //   ⛔ 강제 플래그·채택 방향 인자 금지 — 채택 방향은 사람이 고른다(R2-9). 실패는 앞 단계 결과를 바꾸지 않는다.
    try {
      const r = await runner.exec(
        roots,
        [envFile, resolve(roots.repo, 'scripts', 'sync-state.mjs'), '--sync'],
        SYNC_TIMEOUT_MS,
        'sync-state',
      )
      marker.steps.sync =
        r.code === 0
          ? SYNC_NOT_RUN.test(r.stdout)
            ? 'skipped'
            : 'ok'
          : r.code === 2
            ? 'alert'
            : 'failed'
    } catch (e) {
      console.error('[gui] 장후 정산 4/4 상태 동기화 예외:', e instanceof Error ? e.message : e)
      marker.steps.sync = 'failed'
    }

    marker.finishedAt = new Date().toISOString()
    try {
      writeMarker(roots.data, marker)
    } catch (e) {
      console.error('[gui] 장후 정산 마커 갱신 실패:', e instanceof Error ? e.message : e)
    }
  } finally {
    running = false
  }

  // ★ **한 패스는 한 파티션만 건드린다**(불변식 4). 반대 파티션은 판정하지 않고 사실만 넘긴다.
  const after = rolloverStatus(roots)
  await notify(
    roots,
    buildSummaryMessage({
      marker,
      settleDetail:
        marker.steps.settle === 'ok' ? readSnapshotLine(roots.data, dryRun, marker.date) : '',
      leaderLines,
      rolloverNote,
      otherPartition: { count: dryRun ? after.counts.real : after.counts.dryrun },
      missedReason: null,
      // 패스 진입 시 dryRun 짝을 확인한 바로 그 하트비트 판독의 mode(원천 하나 · .env 대체 없음).
      tradingMode: before.todayMode,
    }),
  )
  console.log(
    `[gui] 장후 정산 ${marker.trigger} → 정산 ${marker.steps.settle} · 주도주 L1 ${marker.steps.leader} · 재배치 ${marker.steps.rollover} · 종목마스터 ${marker.steps.master} · 동기화 ${marker.steps.sync}`,
  )
  return { ok: true, result: 'done' }
}

// ---------------------------------------------------------------------------
// 발화 조건 (§4.3)
// ---------------------------------------------------------------------------
export type PostmarketTick = 'skipped' | 'waiting' | 'missed' | 'done' | 'blocked'

/**
 * 20초 폴링 1회 판정 + 실행. **전부 참일 때만** 패스가 돈다.
 *
 *   1) 거래일             → 아니면 조용히 스킵
 *   2) 15:50 ≤ 지금 < 22:00 → 이르면 조용히 스킵 / 22:00 이후면 `missed`(알림 1건 + 마커)
 *   3) 오늘 마커 미소비    → 소비됐으면 조용히 스킵
 *   4) 동시 실행 아님      → 조용히 스킵
 *   5) 데몬 부재          → 살아 있으면 **대기**(STOP 시키지 않는다). 22:00 이 알아서 마감한다
 *   6) `todayDryRun !== null` → null 이면 **대기**(⛔ 기본값 금지 · 모드를 추측하지 않는다)
 *
 * ⛔ `dueTrigger`(분 단위 정확 일치)를 쓰지 않는다 — 위 헤더의 "왜 창인가". 달력만 재사용한다.
 */
export async function tickPostmarket(
  roots: Roots,
  cal: CalendarApi,
  now: Date = new Date(),
): Promise<PostmarketTick> {
  if (!cal.isTradingDay(now)) return 'skipped'
  const { hh, mm, isoDate } = cal.kstParts(now)
  const minutes = hh * 60 + mm
  if (minutes < POSTMARKET_START_MIN) return 'skipped'
  if (readPostmarketMarker(roots.data)?.date === isoDate) return 'skipped'
  if (running) return 'skipped'

  const daemonUp = daemonRunning(roots.data)
  const todayDryRun = rolloverStatus(roots).todayDryRun

  // GO-2 — 오늘 장후 패스를 마친 뒤 모드를 전환했고 새 모드로 데몬이 돈 적이 없다 = 할 일도 알릴 일도 없다.
  if (!daemonUp && todayDryRun === null && settledBeforeSwitchDate(roots.data) === isoDate) return 'skipped'

  // 창 마감. ⛔ 조용히 넘기지 마라 — 조용한 누락이 이 스펙의 최대 위험이다.
  if (minutes >= POSTMARKET_DEADLINE_MIN) {
    const at = new Date().toISOString()
    const marker: PostmarketMarker = {
      date: isoDate,
      dryRun: null,
      startedAt: at,
      finishedAt: at,
      steps: { settle: 'skipped', leader: 'skipped', rollover: 'skipped', master: 'skipped', sync: 'skipped' },
      trigger: 'auto',
    }
    try {
      writeMarker(roots.data, marker)
    } catch (e) {
      // 쓰기 실패는 마커 부재로 남아 20초 뒤 이 분기로 다시 들어온다. 발송을 막는 것은
      // 아래 래치이지 이 마커가 아니다 — 여기서 return 하면 **알림 자체가 사라진다**.
      console.error('[gui] 장후 정산 미실행 마커 기록 실패:', e instanceof Error ? e.message : e)
    }
    const reason = daemonUp
      ? '데몬이 22:00 까지 가동 중이었습니다'
      : todayDryRun === null
        ? '오늘 데몬 기동 이력이 없어 모드를 확정할 수 없습니다'
        : // ⛔ 재지 않은 사실을 단정하지 마라 — 반복 `blocked` 로 여기 도달할 수도 있다.
          '실행 조건이 창 안에서 충족되지 않았습니다 (사유 미상 — GUI 로그를 확인하세요)'
    // 래치는 **await 이전에** 세운다(동기 구간) — 발송이 길어져도 다음 폴링이 겹쳐 쏘지 않는다.
    const alreadyNotified = missedNotifiedDate === isoDate
    missedNotifiedDate = isoDate
    if (!alreadyNotified) {
      await notify(
        roots,
        buildSummaryMessage({
          marker,
          settleDetail: '',
          rolloverNote: null,
          otherPartition: null,
          missedReason: reason,
          tradingMode: null, // 미실행 = 모드 미확정(dryRun null) — 계좌 모드를 읽을 이유가 없다
        }),
      )
      console.log(`[gui] 장후 정산 미실행 (${isoDate}) — ${reason}`)
    }
    return 'missed'
  }

  // 데몬은 15:40 에 스스로 끝난다(실측 ①). 기다리는 것이 정상 경로다.
  if (daemonUp) {
    console.log('[gui] 장후 정산 대기 — 데몬 가동 중 (20초 뒤 재판정)')
    return 'waiting'
  }
  if (todayDryRun === null) {
    console.log('[gui] 장후 정산 대기 — 오늘 데몬 기동 이력 없음 (모드 미확정)')
    return 'waiting'
  }

  const res = await runPostmarketPass(roots, { dryRun: todayDryRun, trigger: 'auto', cal })
  if (res.ok) return 'done'
  // ⛔ 조용히 재시도하지 마라 — 사유 없이 15:50~22:00 내내 되돌아오는 것이 최대 위험이다.
  //    ('busy' 는 도달 불가다 — 위 `running` 검사와 패스의 검사 사이에 await 가 없다.)
  console.log(`[gui] 장후 정산 실행 불가 (${res.result}) — ${res.reason ?? '사유 없음'}`)
  return 'blocked'
}

// ---------------------------------------------------------------------------
// 등록 (§4.6 · §4.7)
// ---------------------------------------------------------------------------
export interface PostmarketStatus {
  marker: PostmarketMarker | null
  running: boolean
  /** 수동 버튼이 쓸 모드. null 이면 실행 불가(모드 미확정). */
  todayDryRun: boolean | null
}

export async function registerPostmarket(roots: Roots): Promise<void> {
  // 휴장일 판정의 출처는 `engine/calendar.mjs` 하나뿐이다(`schedule.ts::loadCalendar`).
  // ⛔ 달력을 자체 구현하지 마라 — 엔진과 갈라지면 휴장일에 패스가 돈다(§7 잔여 1).
  const cal = await loadCalendar(roots.repo)

  // 역방향 가드(§4.6) — `settle-day` 구간(~5분 · KIS ~180회)이 유일한 무방비 구간이다.
  // 그 사이 데몬이 뜨면 limiter 가 갈라져 캔들 수집이 `EGW00201` 로 밀린다.
  // ⛔ `checkStartBlocked` 안으로 넣지 마라 — 그쪽은 파일 기반 판정(배너용)이라 축이 다르다.
  setPostmarketProbe(() => running)

  ipcMain.handle(CHANNELS.postmarketStatus, (): PostmarketStatus => {
    const st = rolloverStatus(roots)
    return {
      marker: readPostmarketMarker(roots.data),
      running,
      todayDryRun: st.todayDryRun,
    }
  })

  // 수동 실행은 **시각 창(조건 2)·마커(조건 3)만** 우회한다. 조건 4·5·6 은 `runPostmarketPass`
  // 안에 있어 우회되지 않는다 — 우회하면 데몬 가동 중 정산·모드 추측 사고가 그대로 난다.
  // ⛔ 두 번째 실행 경로를 만들지 마라(같은 `runPostmarketPass` 를 부른다).
  // 인자를 받지 않는다 — 모드를 렌더러가 지정할 수 있으면 짝 맞추기 가드가 무의미해진다.
  ipcMain.handle(CHANNELS.postmarketRun, async (): Promise<PostmarketResponse> => {
    const st = rolloverStatus(roots)
    if (st.todayDryRun === null) {
      return {
        ok: false,
        result: 'blocked',
        reason: '오늘 데몬 기동 이력이 없어 드라이런 여부를 확정할 수 없습니다.',
      }
    }
    return runPostmarketPass(roots, { dryRun: st.todayDryRun, trigger: 'manual', cal })
  })

  setInterval(() => void tickPostmarket(roots, cal), POSTMARKET_POLL_MS)
}
