import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { ipcMain } from 'electron'

import type { Roots } from './config'
import { daemonRunning, guard, postmarketRunning, premarketRunning, syncRunning } from './daemonControl'
import {
  COMMISSION_PCT_DEFAULT,
  guardDowntrendActive,
  readSettings,
  readStrategies,
  validateCommission,
  validateMapping,
  validateStrategy,
  writeCommission,
  writeMappingMirrored,
  writeStrategy,
  type Mapping,
  type Strategy,
} from './strategyFile'

/**
 * 전략 관리 UI 의 main 쪽 (IPC `strategies:read` / `strategies:save` / `strategies:mapping` /
 * `strategies:commission` / `strategies:commission-validate`).
 * WORK-2026-08-17-stage-4-strategies §④ S3.
 *
 * **쓰기 단방향 · 화이트리스트 · 데몬 가동 중 잠금.** `settings.ts`(단계 0.5) 와 같은 규약이다:
 *
 *   - 데몬 또는 장전 브리핑이 도는 중이면 저장을 거부한다(409). 데몬은 부팅 시점의 파일을
 *     읽어 캐시하므로 지금 바꿔봐야 화면과 실동작이 갈라진다. **데몬 재기동을 유도**한다.
 *   - 저장은 사용자가 실제로 편집한 항목만 온다. 부분 갱신은 파일 원자성(§4.6) 을 유지한다 —
 *     같은 파일 안의 다른 전략은 그대로 남는다.
 *   - 화이트리스트: 편집 가능한 필드는 `strategyFile.validateStrategy` 가 소유한다.
 *
 * **`strategy_key` 는 편집 대상이 아니다.** 이미 열린 포지션이 `strategy_key` 를 참조하므로
 * (감사·매도 판정 앵커, §④ S2 스펙) 키를 바꾸면 히스토리와 라이브 포지션이 끊긴다.
 * 이름을 바꾸려면 신규 전략을 추가하고 매핑을 옮긴 뒤 옛 전략을 `active: false` 로 감춘다.
 *
 * **DOWNTREND 이중 방어**(E-3): `validateStrategy` 가 `allowed_regimes` 에 `DOWNTREND` 가
 * 들어가는 저장을 400 으로 거부한다. 마이그레이션 v6 의 CHECK 제약이 짝이다. 예외는 하락장 허용
 * 목록 키(정확히 `['DOWNTREND']` · 정원 1~2 · CN R11 · CN-4)이고 짝은 `0031` CHECK 다. 그 행의 켜기·끄기는
 * 매핑 저장(하락장 칸)이 소유하고 `active` 는 그 거울이다(CN-4 R7·R9).
 */

const CHANNELS: Pick<
  typeof import('./preload').CHANNELS,
  | 'strategiesRead'
  | 'strategiesSave'
  | 'strategiesMapping'
  | 'strategiesCommission'
  | 'strategiesCommissionValidate'
> = {
  strategiesRead: 'strategies:read',
  strategiesSave: 'strategies:save',
  strategiesMapping: 'strategies:mapping',
  strategiesCommission: 'strategies:commission',
  strategiesCommissionValidate: 'strategies:commission-validate',
}

type IpcFail = { error: string; code: 400 | 409 | 500 }

// ---------------------------------------------------------------------------
// 잠금
// ---------------------------------------------------------------------------

function lockReason(roots: Roots): string | null {
  if (daemonRunning(roots.data)) {
    return '데몬이 가동 중입니다. 전략·매핑 변경은 정지 후에만 가능합니다 — 데몬은 부팅 시점의 파일을 읽어 캐시하므로, 지금 바꾸면 화면과 실동작이 갈라집니다. 저장 후 데몬을 재기동하세요.'
  }
  return fileWriterReason()
}

/**
 * 같은 파일(settings·strategies)을 읽고 쓰는 GUI 발 작업이 도는 중이면 사유 (후보 CN-4c R1) — 데몬 판정과 **다른 축**이다.
 * 수수료 저장(CK §2.4 — 데몬 가동 중 허용)도 이것만은 본다: `writeCommission` 이 settings 전체를 다시 써서
 * 동기화가 받아 온 묶음을 되돌릴 수 있다.
 */
function fileWriterReason(): string | null {
  if (premarketRunning()) {
    return '장전 브리핑이 실행 중입니다. 완료 후 변경하세요 — 파이프라인이 활성 전략의 파라미터를 읽는 중일 수 있습니다.'
  }
  // 후보 CN-4c R1·R3 — 장후 패스 전체(정산·재배치·종목마스터 갱신·상태 동기화)와 수동 동기화는 settings·strategies 를
  //   쓴다. 상태 동기화 스크립트의 CAS 와 rename 사이 수 ms 창에 저장이 끼면 매핑과 active 가 어긋난다.
  if (postmarketRunning()) {
    return '장후 정산이 실행 중입니다. 완료 후 변경하세요 — 정산·상태 동기화가 전략 파일을 읽고 쓰는 중일 수 있습니다.'
  }
  if (syncRunning()) {
    return '상태 동기화가 실행 중입니다. 완료 후 변경하세요 — 동기화가 설정·전략 파일을 쓰는 중일 수 있습니다.'
  }
  return null
}

function blockedNow(roots: Roots): IpcFail | null {
  const reason = lockReason(roots)
  return reason ? { error: reason, code: 409 } : null
}

// ---------------------------------------------------------------------------
// 읽기
// ---------------------------------------------------------------------------

export interface StrategiesState {
  locked: boolean
  lockReason: string | null
  /** null = 파일 부재. 데몬을 한 번이라도 기동하면 시딩된다 — 화면은 안내 문구를 띄운다. */
  strategies: Record<string, Strategy> | null
  strategiesUpdatedAt: string | null
  mapping: Mapping | null
  mappingUpdatedAt: string | null
  /**
   * **설치와 함께 심어지는 전략 키**(`scripts/seed-strategies.mjs::STRATEGIES`).
   *
   * 화면이 *"기본 제공"* 과 *"사용자 정의"* 를 가르는 유일한 근거다. 파일 맵에는 있는데 이
   * 목록에 없으면 사용자가 `state/strategies.json` 을 손편집해 더한 것이다(현재 UI 는 신규
   * 전략 추가를 지원하지 않는다 — `saveStrategy` 가 기존 키만 허용한다).
   *
   * ⛔ **렌더러에 키 목록을 하드코딩하지 마라 · 이 트리에 사본을 만들지 마라** — 소유자는
   *    시딩 상수 하나이고, 사본을 두면 전략이 늘 때마다 조용히 갈라진다(`shared/glossary.json`
   *    선례와 같은 규약). 읽지 못하면 **`null`** 이고, 그때 화면은 **배지를 아예 숨긴다** —
   *    모르는 것을 "사용자 정의" 로 단정하면 거짓 표시가 된다.
   */
  builtinKeys: string[] | null
  /** 수수료율 카드의 판독값 (후보 CK §2.4) — 표시 전용 · 매매 무관. */
  commission: CommissionState
}

export interface CommissionState {
  /** 파일 원값 — **타입을 고치지 않는다**(손편집 `"0.014"`·`-1` 도 그대로 · 화면이 원문을 보인다). */
  raw: unknown
  /** 원값이 표시층이 쓰는 유한 숫자(0~1)인가(부재·손상이면 false → "확인 필요"). */
  ok: boolean
  /** 안내 문구용 기본값(`COMMISSION_PCT_DEFAULT`) — ⛔ 손상값 대신 보이지 마라. */
  defaultPct: number
}

/**
 * 판독값 → 수수료율 카드 상태. 판정은 표시층 `readCommissionPct` 와 같은 술어다(아래 주석).
 */
export function commissionState(settings: Record<string, unknown> | null | undefined): CommissionState {
  const raw = settings?.commission_pct
  // 표시층 `tradeCosts.ts::readCommissionPct` 와 같은 술어 — 달라지면 카드가 "계산에 안 쓰인다" 고 말하는
  // 값을 달력은 쓴다(손편집 `1e-7`·소수 8자리). 저장 형식 검사(`validateCommission`)는 입력에만 쓴다.
  const ok = typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw <= 1
  return { raw, ok, defaultPct: COMMISSION_PCT_DEFAULT }
}

/**
 * 시딩 상수의 키 집합. main 은 CJS·`seed-strategies.mjs` 는 ESM 이라 동적 import 를 쓰고,
 * Windows 절대경로는 `file://` URL 로 바꾼다(`daemonControl.ts::loadSummarize` 와 같은 규약).
 * `repoRoot` 기준인 이유도 같다 — 패키징되면 앱 코드는 asar 안이고 스크립트는 `resources/` 다.
 *
 * ⚠️ **import 만 한다 — `ensureLocalSeed` 를 부르지 않는다.** 그 함수는 파일을 쓴다.
 * 모듈 최상위에 부작용이 없다는 것은 `G-D65` 가 잠근다.
 */
async function loadBuiltinKeys(repoRoot: string): Promise<string[] | null> {
  try {
    const url = pathToFileURL(resolve(repoRoot, 'scripts', 'seed-strategies.mjs')).href
    const mod = (await import(url)) as { STRATEGIES?: unknown }
    const s = mod.STRATEGIES
    if (!s || typeof s !== 'object') return null
    return Object.keys(s as Record<string, unknown>)
  } catch (e) {
    // 읽지 못해도 화면은 돌아야 한다 — 배지 하나 때문에 전략 탭이 죽으면 START 경로를 잃는다.
    // ⚠️ **조용히 삼키지는 않는다.** `extraResources` 에서 `scripts/` 가 빠지는 패키징 회귀는
    //    다른 곳이 잡아 주지 않아, 배지가 말없이 사라지는 것이 유일한 증상이 된다.
    console.warn(
      `[strategies] 시딩 상수를 읽지 못했습니다 — "기본 제공/사용자 정의" 배지를 숨깁니다: ` +
        `${e instanceof Error ? e.message : String(e)}`,
    )
    return null
  }
}

function buildState(roots: Roots, builtinKeys: string[] | null): StrategiesState {
  const lock = lockReason(roots)
  const strat = readStrategies(roots.data)
  const set = readSettings(roots.data)
  return {
    locked: lock !== null,
    lockReason: lock,
    strategies: strat?.strategies ?? null,
    strategiesUpdatedAt: strat?.updatedAt ?? null,
    mapping: set?.settings ?? null,
    mappingUpdatedAt: set?.updatedAt ?? null,
    builtinKeys,
    commission: commissionState(set?.settings as Record<string, unknown> | undefined),
  }
}

// ---------------------------------------------------------------------------
// 저장 — 전략
// ---------------------------------------------------------------------------

interface SaveResult {
  ok: true
  saved: string
}

function saveStrategy(roots: Roots, payload: unknown): SaveResult | IpcFail {
  const blocked = blockedNow(roots)
  if (blocked) return blocked

  const strategy = (payload as { strategy?: unknown } | null)?.strategy
  const check = validateStrategy(strategy)
  if (!check.ok) return { error: check.error, code: 400 }

  // 기존에 있던 키만 수정을 허용한다 — 신규 전략 추가는 이번 단계 UI 에서 지원하지 않는다.
  // 미래에 지원하면 이 게이트를 풀되, `strategy_key` 슬러그화 규약(부록의 URL-safe 소문자·하이픈)을
  // 함께 넣는다. 지금은 시딩된 전략만 편집 가능하다 — 그래서 정상 설치의 전략은 전부
  // "기본 제공" 이고, "사용자 정의" 는 `state/strategies.json` 을 손편집해야만 생긴다.
  const current = readStrategies(roots.data)
  if (!current) {
    return {
      error: 'state/strategies.json 이 없습니다. 데몬을 한 번 기동해 시딩을 촉발하세요.',
      code: 409,
    }
  }
  if (!current.strategies[check.value.strategy_key]) {
    return {
      error: `전략 '${check.value.strategy_key}' 이(가) 존재하지 않습니다. 이번 단계 UI 는 기존 전략의 편집만 지원합니다.`,
      code: 400,
    }
  }

  // CN-4 R7-2 — 하락장 허용 키 행: 끄기는 반영 · 켜기(false→true)는 거부(켜는 자리는 하락장 매핑 하나).
  const dt = guardDowntrendActive(check.value, current.strategies[check.value.strategy_key])
  if (!dt.ok) return { error: dt.error, code: 400 }

  try {
    writeStrategy(roots.data, dt.value)
  } catch (e) {
    return { error: `저장 실패: ${e instanceof Error ? e.message : String(e)}`, code: 500 }
  }
  return { ok: true, saved: check.value.strategy_key }
}

// ---------------------------------------------------------------------------
// 저장 — 활성 매핑
// ---------------------------------------------------------------------------

/** export 는 잠금 게이트(`G-CN4c1`) 용이다 — IPC 경로는 `registerStrategies` 의 핸들러 하나다. */
export function saveMapping(roots: Roots, payload: unknown): SaveResult | IpcFail {
  const blocked = blockedNow(roots)
  if (blocked) return blocked

  const current = readStrategies(roots.data)
  if (!current) {
    return {
      error: 'state/strategies.json 이 없습니다. 매핑을 저장하려면 전략 파일이 먼저 있어야 합니다.',
      code: 409,
    }
  }

  const mapping = (payload as { mapping?: unknown } | null)?.mapping
  const check = validateMapping(mapping, current.strategies)
  if (!check.ok) return { error: check.error, code: 400 }

  try {
    // CN-4 R9 — 하락장 칸이 있으면 허용 키의 `active` 를 매핑에 맞춘다(끄기 = active 먼저 · 켜기 = 매핑 먼저).
    writeMappingMirrored(roots.data, check.value)
  } catch (e) {
    return { error: `저장 실패: ${e instanceof Error ? e.message : String(e)}`, code: 500 }
  }
  return { ok: true, saved: 'mapping' }
}

// ---------------------------------------------------------------------------
// 저장 — 수수료율 (후보 CK §2.4)
// ---------------------------------------------------------------------------

/**
 * 수수료율 저장. **데몬 잠금을 걸지 않는다** — 엔진 안에 이 값의 소비자가 0 이라(표시 전용) 데몬이 부팅 시
 * 캐시한 settings 와 갈라져도 매매가 달라지지 않는다(스펙 §2.4 "데몬 가동 중 저장 허용").
 * 단 파일 쓰기 경합(브리핑·장후 정산·동기화)은 막는다(후보 CN-4c — settings 전체 재작성이 동기화 결과를 되돌린다).
 * 거부면 파일을 건드리지 않는다.
 */
export function saveCommission(roots: Roots, payload: unknown): SaveResult | IpcFail {
  const busy = fileWriterReason()
  if (busy) return { error: busy, code: 409 }
  const check = validateCommission((payload as { raw?: unknown } | null)?.raw)
  if (!check.ok) return { error: check.error, code: 400 }
  try {
    writeCommission(roots.data, check.value)
  } catch (e) {
    return { error: `저장 실패: ${e instanceof Error ? e.message : String(e)}`, code: 500 }
  }
  return { ok: true, saved: 'commission' }
}

// ---------------------------------------------------------------------------
// 등록
// ---------------------------------------------------------------------------

export async function registerStrategies(roots: Roots): Promise<void> {
  // **등록 시 1회만 읽는다** — 시딩 상수는 코드이고 세션 중 바뀌지 않는다. `guard` 는 동기
  // 함수라 async 핸들러의 거부를 못 잡으므로, 여기서 미리 풀어 두면 읽기 경로가 동기로 남는다
  // (`registerDaemonControl` 의 `loadSummarize` 와 같은 규약).
  const builtinKeys = await loadBuiltinKeys(roots.repo)
  ipcMain.handle(CHANNELS.strategiesRead, () => guard(() => buildState(roots, builtinKeys)))
  ipcMain.handle(CHANNELS.strategiesSave, (_e, payload: unknown) =>
    guard(() => saveStrategy(roots, payload)),
  )
  ipcMain.handle(CHANNELS.strategiesMapping, (_e, payload: unknown) =>
    guard(() => saveMapping(roots, payload)),
  )
  ipcMain.handle(CHANNELS.strategiesCommission, (_e, payload: unknown) =>
    guard(() => saveCommission(roots, payload)),
  )
  ipcMain.handle(CHANNELS.strategiesCommissionValidate, (_e, payload: unknown) =>
    guard(() => validateCommission((payload as { raw?: unknown } | null)?.raw)),
  )
}
