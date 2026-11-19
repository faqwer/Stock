import { chmodSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * `state/strategies.json` · `state/settings.json` 의 순수 판독·기록 계층
 * (WORK-2026-08-17-stage-4-strategies §④ S3).
 *
 * electron 을 import 하지 않는다 — `strategies.ts`(IPC)와 오프라인 테스트가 같은 파서를
 * 쓰기 위해서다. 두 벌이 되면 한쪽만 고쳐져 GUI 저장 값과 데몬 판독 값이 갈라지고,
 * 손절폭이 화면과 실제 매매에서 어긋난다.
 *
 * **로컬 SSOT 는 이 두 파일이다**(SystemDesign §11-1 C안). Supabase 는 미러다 —
 * 저장은 파일이 먼저이고, 데몬이 부팅·편집 후 재기동 시 파일에서 읽는다.
 *
 * **원자적 부분 갱신** (§4.6): 임시파일 → rename. 반쪽 파일이 남지 않는다.
 * `engine/state.mjs:writeJSON` 과 같은 패턴이되, electron main 에서는 CJS 로 컴파일되므로
 * ESM 모듈을 import 하지 않고 여기 안에서 반복한다.
 */

// ---------------------------------------------------------------------------
// 스키마 — 마이그레이션 v6 (§③-1) 와 정합
// ---------------------------------------------------------------------------

/** 전략 1행. 마이그레이션 v6 `strategies` 컬럼과 동일. */
export interface Strategy {
  strategy_key: string
  display_name: string
  max_positions: number
  position_size_pct: number
  stop_loss_pct: number
  take_profit_1_pct: number
  /** null 허용 (일부 전략은 2차 익절 없음). */
  take_profit_2_pct: number | null
  trailing_stop_pct: number
  max_daily_loss_pct: number
  allow_new_entry: boolean
  /** DOWNTREND 는 §③-3 에 의해 들어가지 않는다 — 예외는 `DOWNTREND_ELIGIBLE_KEYS` 원소(정확히 `['DOWNTREND']` · CN R11 · CN-4 R7). */
  allowed_regimes: string[]
  active: boolean
}

/**
 * 국면 → **새틀라이트 전략 목록** 매핑 (④ §10.2). DOWNTREND 컬럼은 없다(C-3).
 *
 * 배열 순서가 곧 우선순위다 — 데몬(`engine/state.mjs::resolveActiveStrategies`)이 그 순서대로
 * 정원을 소진한다. 옛 단수 컬럼(`<regime>_strategy_key`)은 폐기 유예 중이고(§3.4) 이 타입에는
 * 없다 — 원천을 두 벌로 만들지 않는다.
 */
export interface Mapping {
  id: 1
  uptrend_strategy_keys: string[]
  sideways_strategy_keys: string[]
  correction_strategy_keys: string[]
  /** 국면 동시보유 상한 (정수). 전략별 정원과 별개 축 — 데몬 `maxPositions` 의 원천(④ §6.3). */
  uptrend_max_positions: number
  sideways_max_positions: number
  correction_max_positions: number
  /** 국면 노출 상한 %. **0~100 정수** — DB 가 int 이고 apply-plan 이 `intIn(0,100)` 이다(④ §6.2). */
  uptrend_exposure_pct: number
  sideways_exposure_pct: number
  correction_exposure_pct: number
  /**
   * 하락장 매핑 (`CN-4`) — 허용 목록(`DOWNTREND_ELIGIBLE_KEYS`) 원소만 · 배열 순서 = 우선순위 · `[]` = 꺼짐(정상).
   * **선택 필드**다: 입력에 없으면 출력에도 없고 `writeMapping` 병합이 파일의 현재 상태(부재 포함)를 보존한다(R8-1).
   */
  downtrend_strategy_keys?: string[]
}

export interface StrategiesFile {
  updatedAt: string
  strategies: Record<string, Strategy>
}

export interface SettingsFile {
  updatedAt: string
  settings: Mapping
}

// ---------------------------------------------------------------------------
// 경로
// ---------------------------------------------------------------------------

export function strategiesPath(dataRoot: string): string {
  return resolve(dataRoot, 'state', 'strategies.json')
}

export function settingsPath(dataRoot: string): string {
  return resolve(dataRoot, 'state', 'settings.json')
}

// ---------------------------------------------------------------------------
// 읽기
// ---------------------------------------------------------------------------

function readJsonFile<T>(path: string): T | null {
  let raw: string
  try {
    raw = readFileSync(path, 'utf8').replace(/^﻿/, '')
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') return null
    throw e
  }
  if (!raw.trim()) return null
  return JSON.parse(raw) as T
}

/**
 * `state/strategies.json` 로드. 파일 없거나 파싱 실패면 null 을 던지는 대신 null 반환 —
 * 스키마가 어긋나면 null. 호출자(strategies.ts)가 fail-closed 결정.
 *
 * **데몬(engine/state.mjs:loadStrategies)이 하는 것과 같은 규약이다** — 두 판독기가
 * 시딩 자동 트리거(부팅 시 `ensureLocalSeed`)를 같은 조건에서 촉발해야 한다.
 */
export function readStrategies(dataRoot: string): StrategiesFile | null {
  try {
    const data = readJsonFile<StrategiesFile>(strategiesPath(dataRoot))
    if (!data || typeof data !== 'object') return null
    if (!data.strategies || typeof data.strategies !== 'object') return null
    return data
  } catch {
    return null
  }
}

export function readSettings(dataRoot: string): SettingsFile | null {
  try {
    const data = readJsonFile<SettingsFile>(settingsPath(dataRoot))
    if (!data || typeof data !== 'object') return null
    if (!data.settings || typeof data.settings !== 'object') return null
    return data
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// 검증 (E-3 · §③-1 CHECK 제약과 정합)
// ---------------------------------------------------------------------------

const KEY_RE = /^[a-z0-9][a-z0-9-]*$/

/**
 * ③(월간 팩터 트랙)이 소유하는 코어 전략 키. **GUI 편집 대상이 아니다**(④ §1.5 · §10.3).
 * 새틀라이트 배열에 들어가면 새틀라이트 후보가 코어 파라미터(stop_loss_pct=-8)로 태그된다.
 */
const CORE_STRATEGY_KEY = 'core-monthly-factor'

/**
 * 종목당 비중 상한(%) — 후보 AC (2026-09-13 · ⚠️ 리스크). 상한이 없으면 `position_size_pct = 100`
 * 인 전략 하나가 기준자산 전액을 한 종목에 싣고, 포트폴리오 상한(`regimeSatelliteCapKRW`)·
 * `max_positions` 를 **둘 다 만족하면서** 통과한다(간접 조임은 분산의 하한을 보장하지 않는다).
 *
 * 20 인 이유와 사본 계약은 `scripts/apply-plan.mjs::MAX_POSITION_SIZE_PCT` 주석이 갖는다 —
 * 사본은 그 둘뿐이고 `G-AC2` 가 드리프트를 잰다(표시 문구는 `StrategiesView.tsx` 힌트 1건).
 *
 * ⛔ **초과를 clamp 하지 마라** — 저장을 거부할 뿐 값을 고치지 않는다. 코어 전략이 0 이므로
 * 하한 0 은 그대로다.
 */
export const MAX_POSITION_SIZE_PCT = 20

/**
 * 하락장 허용 목록 (후보 CN · CN-4 · 운영 규칙 3 의 예외 · 2026-10-20 사용자 승인).
 * 원천은 `engine/state.mjs::DOWNTREND_ELIGIBLE_KEYS`·`DOWNTREND_MAX_POSITIONS` 다 — GUI 번들은 엔진을
 * import 하지 않으므로(`MAX_POSITION_SIZE_PCT` 와 같은 규약) 여기 사본 1벌만 둔다. `G-CN10` 이 동치를 잰다.
 * `allowed_regimes` 에 DOWNTREND 를 담을 수 있는 키·하락장 매핑에 들어갈 수 있는 키는 **이 목록의 원소뿐**이다
 * (DB `0031` CHECK 와 이중 방어 P6). ⛔ 사용자 승인 없이 넓히지 마라(G-CN18) · ⛔ 정원 초과를 clamp 하지 마라.
 */
export const DOWNTREND_ELIGIBLE_KEYS: readonly string[] = Object.freeze(['downtrend-rs-breakout', 'downtrend-second-pullback'])
export const DOWNTREND_MAX_POSITIONS = 2

/**
 * 월간 보유 상한(`settings.core_max_positions`)의 GUI 저장 검증 상한 (후보 BY R1-2 · DN-3 C-1 에서 10 → 30).
 * 의미는 **시총 상위 N 의 N** 이다(목표 = 상위 N · 시총가중 · 종목당 코어 예산의 20%).
 * 원천은 `scripts/core-monthly.mjs::TOP_N` 이다 — GUI 번들이 엔진 스크립트를 import 하지 않으므로
 * 사본이고, `engine/state.mjs::CORE_MAX_POSITIONS_DEFAULT` 와 함께 `G-BY1` 이 동치를 잰다.
 */
export const CORE_MAX_POSITIONS_LIMIT = 30

/** 월간 보유 종목당 비중 상한(코어 예산 대비 %). 원천 `engine/coreIndex.mjs::CORE_WEIGHT_CAP`(0.2) — GUI 번들 사본(G-DN 동치). */
export const CORE_WEIGHT_CAP_PCT = 20

/** 자금 배분 3키 — `settings.json` 안에서 이 파일이 쓰는 유일한 몫(`writeCapital`). */
export interface Capital {
  core_pct: number
  satellite_pct: number
  core_max_positions: number
}

export type CapitalCode = 'SHAPE' | 'SUM' | 'MAX_RANGE' | 'PER_NAME_CAP'

export type CapitalVerdict =
  | { ok: true; value: Capital }
  | { ok: false; code: CapitalCode; error: string }

/**
 * 자금 배분 검증 (후보 BY R5-1-2). **순서가 규칙의 일부다** — 첫 실패 하나만 낸다.
 * 렌더러는 `strategies:capital-validate` 로 이 함수를 불러 빨강을 정한다(⛔ 렌더러 산식 사본).
 *
 * ⛔ **어떤 값도 고치지 않는다**(clamp·반올림·`Number()` 세탁 금지) — 거부만 한다. 합 ≠ 100 을
 * 조용히 맞추면 사용자가 넣지 않은 비중으로 매매가 나간다(판정 3).
 * 종목당 상한은 기존 `MAX_POSITION_SIZE_PCT` 를 쓴다(`G-AC2` 의 *"정확히 2벌"* — 새 선언 금지).
 */
export function validateCapital(input: unknown): CapitalVerdict {
  const obj = (input && typeof input === 'object' && !Array.isArray(input) ? input : {}) as Record<string, unknown>
  const c = obj.core_pct
  const s = obj.satellite_pct
  const m = obj.core_max_positions
  const pct = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100
  if (!pct(c) || !pct(s)) {
    return { ok: false, code: 'SHAPE', error: '비중은 0~100 정수여야 합니다.' }
  }
  if (c + s !== 100) {
    return { ok: false, code: 'SUM', error: `합이 100 이 아닙니다 (현재 ${c + s})` }
  }
  if (typeof m !== 'number' || !Number.isInteger(m) || m < 1 || m > CORE_MAX_POSITIONS_LIMIT) {
    return { ok: false, code: 'MAX_RANGE', error: `월간 보유 상한은 1~${CORE_MAX_POSITIONS_LIMIT} 정수여야 합니다.` }
  }
  // DN-3 — 종목당 최대 = 월간 보유 비중 × 코어 대비 상한 20%(엔진 `engine/coreIndex.mjs::CORE_WEIGHT_CAP` 사본 ·
  //   시총가중이라 종목 수와 무관). 정수 연산(× 20 ÷ 100)으로 잰다. 비중이 0~100 이면 닿지 않는 방어선이다.
  if (c * CORE_WEIGHT_CAP_PCT > MAX_POSITION_SIZE_PCT * 100) {
    const perName = Math.floor((c * CORE_WEIGHT_CAP_PCT) / 10) / 10
    return {
      ok: false,
      code: 'PER_NAME_CAP',
      error: `월간 보유 ${c}% × 종목당 ${CORE_WEIGHT_CAP_PCT}% = 종목당 최대 ${perName}% — 계좌 대비 종목당 상한 ${MAX_POSITION_SIZE_PCT}% 를 넘습니다. 비중을 줄이세요.`,
    }
  }
  return { ok: true, value: { core_pct: c, satellite_pct: s, core_max_positions: m } }
}

/**
 * 수수료율 기본값(%) — 후보 CK. 원천은 `scripts/seed-strategies.mjs::COMMISSION_PCT_DEFAULT`(출처 주석은
 * 그쪽) — GUI 번들이 엔진 스크립트를 import 하지 않으므로 사본이고, 0030 `default` 와 함께 `G-CK6` 이
 * 3곳 동치를 잰다. 쓰임은 전략 탭 안내 문구뿐이다(⛔ 손상값을 이 값으로 바꿔 보이지 마라).
 */
export const COMMISSION_PCT_DEFAULT = 0.0140527

export type CommissionCode = 'SHAPE' | 'RANGE'

export type CommissionVerdict =
  | { ok: true; value: number }
  | { ok: false; code: CommissionCode; error: string }

/** `0`·`0.0140527` 처럼 소수 7자리까지 · 부호·지수·공백 없음. */
const COMMISSION_RE = /^\d+(\.\d{1,7})?$/

/**
 * 수수료율 입력 검증 (후보 CK §2.4) — **순서가 규칙의 일부다**(첫 실패 하나). 렌더러는
 * `strategies:commission-validate` 로 이 함수를 불러 빨강을 정한다(⛔ 렌더러 사본).
 *
 * ⛔ clamp·반올림·자릿수 절사 금지 — 거부만 한다(8자리를 반올림해 받으면 사용자가 넣지 않은 요율이 된다).
 * 표시 전용 값이다 — 매매·손절·손실 한도에는 영향이 없다.
 */
export function validateCommission(raw: unknown): CommissionVerdict {
  if (typeof raw !== 'string' || !COMMISSION_RE.test(raw)) {
    return { ok: false, code: 'SHAPE', error: '0~1 사이 숫자, 소수 7자리까지 입력하세요.' }
  }
  const v = Number(raw)
  if (!Number.isFinite(v) || v < 0 || v > 1) {
    return { ok: false, code: 'RANGE', error: '0% 이상 1% 이하여야 합니다.' }
  }
  return { ok: true, value: v }
}

/** 문자열 필드 화이트리스트(§③-1). 저장 시 이 목록의 키만 받는다. */
const STRATEGY_STRING_FIELDS = ['strategy_key', 'display_name'] as const
const STRATEGY_NUMBER_FIELDS = [
  'max_positions',
  'position_size_pct',
  'stop_loss_pct',
  'take_profit_1_pct',
  'trailing_stop_pct',
  'max_daily_loss_pct',
] as const

/**
 * 전략 1행을 검증·정규화한다. 실패면 사유. 성공이면 정규화된 객체.
 *
 * ⚠️ **DOWNTREND 를 `allowed_regimes` 에 넣지 않는다**(E-3 · §③-3). 스키마 CHECK 와 이중.
 *    예외는 `DOWNTREND_ELIGIBLE_KEYS` 원소 — 정확히 `['DOWNTREND']` · 정원 1~2(CN R11 · CN-4 R7 · 0031 과 짝).
 * `take_profit_2_pct` 는 코어 전략에서만 nullable — 그 외 숫자는 유한한 실수여야 한다(④ 5회차 X3).
 */
export function validateStrategy(input: unknown): { ok: true; value: Strategy } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: '전략 객체가 필요합니다.' }
  }
  const obj = input as Record<string, unknown>

  for (const k of STRATEGY_STRING_FIELDS) {
    if (typeof obj[k] !== 'string' || (obj[k] as string).trim() === '') {
      return { ok: false, error: `${k}: 비어 있지 않은 문자열이어야 합니다.` }
    }
  }
  const strategy_key = (obj.strategy_key as string).trim()
  if (!KEY_RE.test(strategy_key)) {
    return { ok: false, error: `strategy_key: 소문자·숫자·하이픈만 허용됩니다 (예: turtle-20d-breakout).` }
  }
  const display_name = (obj.display_name as string).trim()

  const numbers: Record<string, number> = {}
  for (const k of STRATEGY_NUMBER_FIELDS) {
    const n = obj[k]
    if (typeof n !== 'number' || !Number.isFinite(n)) {
      return { ok: false, error: `${k}: 유한한 숫자여야 합니다.` }
    }
    numbers[k] = n
  }

  // CHECK 제약과 정합 (마이그레이션 v6 · §③-1)
  if (numbers.max_positions < 0 || !Number.isInteger(numbers.max_positions)) {
    return { ok: false, error: 'max_positions: 0 이상의 정수여야 합니다.' }
  }
  if (numbers.position_size_pct < 0 || numbers.position_size_pct > MAX_POSITION_SIZE_PCT) {
    return {
      ok: false,
      error:
        `position_size_pct: 0 이상 ${MAX_POSITION_SIZE_PCT} 이하여야 합니다 — ` +
        `한 종목에 자산이 집중되는 것을 막습니다(최대 종목 수 5 × ${MAX_POSITION_SIZE_PCT}% = 100%).`,
    }
  }
  if (numbers.stop_loss_pct >= 0) {
    return { ok: false, error: 'stop_loss_pct: 음수여야 합니다 (예: -4).' }
  }
  if (numbers.take_profit_1_pct <= 0) {
    return { ok: false, error: 'take_profit_1_pct: 양수여야 합니다 (예: 6).' }
  }
  if (numbers.trailing_stop_pct <= 0) {
    return { ok: false, error: 'trailing_stop_pct: 양수여야 합니다.' }
  }
  if (numbers.max_daily_loss_pct >= 0) {
    return { ok: false, error: 'max_daily_loss_pct: 음수여야 합니다 (예: -5).' }
  }

  const tp2Raw = obj.take_profit_2_pct
  let take_profit_2_pct: number | null
  if (tp2Raw === null || tp2Raw === undefined) {
    // ★ ④ 5회차 X3 — **새틀라이트 전략은 tp2 가 필수다.** null 이면 계획의 익절 배열이
    //   1단만 남아 `apply-plan` 의 `sellPctOfPosition` 합계가 100 에 못 미치고 **그날 계획이
    //   통째로 거부된다.** 코어(③ 소유)만 예외 — 별도 편성 경로라 익절 배열 자체가 비어 있다.
    if (strategy_key !== CORE_STRATEGY_KEY) {
      return {
        ok: false,
        error: 'take_profit_2_pct: 단기 매매 전략은 2차 익절(양수)이 필요합니다 — 없으면 그날 계획이 거부됩니다.',
      }
    }
    take_profit_2_pct = null
  } else if (typeof tp2Raw === 'number' && Number.isFinite(tp2Raw) && tp2Raw > 0) {
    take_profit_2_pct = tp2Raw
  } else {
    return { ok: false, error: 'take_profit_2_pct: 양수이거나 null 이어야 합니다.' }
  }

  if (typeof obj.allow_new_entry !== 'boolean') {
    return { ok: false, error: 'allow_new_entry: true/false 여야 합니다.' }
  }
  if (typeof obj.active !== 'boolean') {
    return { ok: false, error: 'active: true/false 여야 합니다.' }
  }
  if (!Array.isArray(obj.allowed_regimes) || obj.allowed_regimes.length === 0) {
    return { ok: false, error: 'allowed_regimes: 최소 하나의 국면이 필요합니다.' }
  }
  const regimes: string[] = []
  for (const r of obj.allowed_regimes) {
    if (typeof r !== 'string' || r.trim() === '') {
      return { ok: false, error: 'allowed_regimes: 문자열 배열이어야 합니다.' }
    }
    const trimmed = r.trim()
    // ★ E-3: DOWNTREND 는 저장 자체를 거부한다(§③-3). 스키마 CHECK 와 이중 방어.
    //   CN R11 — 예외는 하락장 전용 전략 키 하나뿐이다(아래에서 배열·정원을 따로 잰다).
    if (trimmed === 'DOWNTREND' && !DOWNTREND_ELIGIBLE_KEYS.includes(strategy_key)) {
      return {
        ok: false,
        error: 'allowed_regimes: DOWNTREND 는 넣을 수 없습니다 — 하락장에서는 신규 진입이 금지됩니다(§③-3).',
      }
    }
    regimes.push(trimmed)
  }
  // CN R11 — 하락장 전용 전략은 정확히 `['DOWNTREND']` · 정원 1~2 정수. 빼는 저장도 거부한다
  //   (DOWNTREND 를 뺀 이 행은 어느 국면에서도 쓰이지 않는 죽은 행이다 — 끄려면 하락장 매핑에서 뺀다 · CN-4).
  if (DOWNTREND_ELIGIBLE_KEYS.includes(strategy_key)) {
    if (regimes.length !== 1 || regimes[0] !== 'DOWNTREND') {
      return {
        ok: false,
        error: `allowed_regimes: 하락장 전용 전략은 하락장(DOWNTREND)만 허용합니다 — 끄려면 국면별 매핑의 하락장 칸에서 빼세요.`,
      }
    }
    if (numbers.max_positions < 1 || numbers.max_positions > DOWNTREND_MAX_POSITIONS) {
      return {
        ok: false,
        error: `max_positions: 하락장 전용 전략의 정원은 1~${DOWNTREND_MAX_POSITIONS} 정수여야 합니다 (입력 ${numbers.max_positions}).`,
      }
    }
  }

  return {
    ok: true,
    value: {
      strategy_key,
      display_name,
      max_positions: numbers.max_positions,
      position_size_pct: numbers.position_size_pct,
      stop_loss_pct: numbers.stop_loss_pct,
      take_profit_1_pct: numbers.take_profit_1_pct,
      take_profit_2_pct,
      trailing_stop_pct: numbers.trailing_stop_pct,
      max_daily_loss_pct: numbers.max_daily_loss_pct,
      allow_new_entry: obj.allow_new_entry,
      allowed_regimes: regimes,
      active: obj.active,
    },
  }
}

/**
 * 활성 매핑을 검증한다 (④ §10.4). 배열 원소가 모두 `strategies` 에 존재해야 한다 —
 * 존재하지 않는 키를 저장하면 데몬이 부팅 시 국면 매핑에 실패해 신규 진입 게이트가 잠긴다.
 *
 * **여기가 매매 경로의 유일한 저장 시점 방어축이다.** 데몬은 로컬 `state/settings.json` 만
 * 읽고 Supabase 를 조회하지 않는다 — DB 트리거는 웹 표시본만 지킨다.
 *
 * `id` 는 입력에서 읽지 않고 항상 1 로 심는다 — 렌더러(`useStrategies.ts::saveMapping`)가 IPC 직전
 * `{ id: 1, ...mapping }` 으로 다시 붙이지만, 그 값을 신뢰하지 않고 여기서 덮어쓴다.
 */
export function validateMapping(
  input: unknown,
  strategies: Record<string, Strategy>,
): { ok: true; value: Mapping } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: '매핑 객체가 필요합니다.' }
  }
  const obj = input as Record<string, unknown>
  // 세 국면 루프가 9필드를 채운다 — 하나라도 빠지면 위 검사 중 하나가 이미 return 했다.
  const out = { id: 1 } as Mapping

  for (const regime of ['uptrend', 'sideways', 'correction'] as const) {
    const arr = obj[`${regime}_strategy_keys`]
    if (!Array.isArray(arr) || arr.length === 0) {
      return { ok: false, error: `${regime}_strategy_keys: 전략 1개 이상이 필요합니다.` }
    }
    const trimmedArr: string[] = []
    for (const k of arr) {
      if (typeof k !== 'string' || k.trim() === '') {
        return { ok: false, error: `${regime}_strategy_keys: 비어 있지 않은 전략 키가 필요합니다.` }
      }
      const trimmed = k.trim()
      // ★ 코어 상수는 새틀라이트 배열에 넣을 수 없다(④ §1.5 · 3회차 D5·D6). 데몬 쪽
      //   `resolveActiveStrategies` 가 이중으로 막지만, 저장 시점에 잡아야 사용자가 안다.
      if (trimmed === CORE_STRATEGY_KEY) {
        return {
          ok: false,
          error: `${regime}_strategy_keys: '${CORE_STRATEGY_KEY}' 는 ③ 이 소유하는 월간 보유 전략입니다 — 단기 매매 목록에 넣을 수 없습니다.`,
        }
      }
      if (!strategies[trimmed]) {
        return { ok: false, error: `${regime}_strategy_keys: '${trimmed}' 전략이 존재하지 않습니다.` }
      }
      // CN-4 R8-3 — 하락장 허용 목록 키는 하락장 칸 전용이다(손편집 경로를 이 키들에 한해 닫는다).
      if (DOWNTREND_ELIGIBLE_KEYS.includes(trimmed)) {
        return { ok: false, error: `${regime}_strategy_keys: '${trimmed}' 는 하락장 전용 전략입니다 — 하락장 칸에만 넣을 수 있습니다.` }
      }
      trimmedArr.push(trimmed)
    }
    if (new Set(trimmedArr).size !== trimmedArr.length) {
      return { ok: false, error: `${regime}_strategy_keys: 중복된 전략 키가 있습니다.` }
    }
    out[`${regime}_strategy_keys`] = trimmedArr

    const maxP = obj[`${regime}_max_positions`]
    if (typeof maxP !== 'number' || !Number.isInteger(maxP) || maxP < 0) {
      return { ok: false, error: `${regime}_max_positions: 0 이상 정수가 필요합니다.` }
    }
    out[`${regime}_max_positions`] = maxP

    const expP = obj[`${regime}_exposure_pct`]
    // ★ ④ 7회차 Z3 (`money:`) — `Number.isFinite` 면 50.5 가 통과한다. DB 는 int 이고
    //   apply-plan 은 `intIn(0,100)` 이라 소수를 저장하면 **그날 계획이 통째로 거부된다.**
    //   세 곳(DB · GUI · apply-plan)이 같은 계약을 말해야 한다.
    if (typeof expP !== 'number' || !Number.isInteger(expP) || expP < 0 || expP > 100) {
      return { ok: false, error: `${regime}_exposure_pct: 0~100 정수가 필요합니다.` }
    }
    out[`${regime}_exposure_pct`] = expP
  }

  // CN-4 R8 — 하락장 칸. **입력에 없으면 통과하고 출력에도 싣지 않는다**(파일 상태 보존 · 렌더러가 잠근 칸).
  //   있으면: 배열 · `[]` 허용(정상 opt-out) · 허용 목록 원소 · 맵 존재 · 그 행 정확히 ['DOWNTREND'] · 중복 금지.
  //   `active` 는 보지 않는다 — 저장(`writeMappingMirrored`)이 매핑에 맞춘다(R9).
  if (Object.hasOwn(obj, 'downtrend_strategy_keys')) {
    const arr = obj.downtrend_strategy_keys
    if (!Array.isArray(arr)) {
      return { ok: false, error: 'downtrend_strategy_keys: 배열이 필요합니다(비우면 하락장 신규 진입 0).' }
    }
    const dt: string[] = []
    for (const k of arr) {
      if (typeof k !== 'string' || k.trim() === '') {
        return { ok: false, error: 'downtrend_strategy_keys: 비어 있지 않은 전략 키가 필요합니다.' }
      }
      const trimmed = k.trim()
      if (!DOWNTREND_ELIGIBLE_KEYS.includes(trimmed)) {
        return { ok: false, error: `downtrend_strategy_keys: '${trimmed}' 는 하락장 허용 목록에 없습니다.` }
      }
      const row = strategies[trimmed]
      if (!row) {
        return { ok: false, error: `downtrend_strategy_keys: '${trimmed}' 전략이 존재하지 않습니다.` }
      }
      const ar = row.allowed_regimes
      if (!Array.isArray(ar) || ar.length !== 1 || ar[0] !== 'DOWNTREND') {
        return { ok: false, error: `downtrend_strategy_keys: '${trimmed}' 의 허용 국면이 정확히 하락장(DOWNTREND)이 아닙니다.` }
      }
      dt.push(trimmed)
    }
    if (new Set(dt).size !== dt.length) {
      return { ok: false, error: 'downtrend_strategy_keys: 중복된 전략 키가 있습니다.' }
    }
    out.downtrend_strategy_keys = dt
  }

  return { ok: true, value: out }
}

/**
 * 전략 편집 저장의 **허용 목록 키 행 `active` 규칙** (CN-4 R7-2 · 2026-10-20 리뷰 판정 ②).
 * 켜는 자리는 하락장 매핑 하나다(`writeMappingMirrored` 가 거울을 쓴다):
 *  - `active:false` 입력은 **그대로 반영**한다 — 엔진 AND(매핑 ∧ active)상 언제나 꺼짐이고 옛 빌드도 꺼짐이다.
 *    ⛔ 끄기 요청을 조용히 버리지 마라(ok 인데 켜진 채 남으면 사용자 의사와 반대로 하락장 매수가 계속된다).
 *  - false(또는 손상값) → true 는 **거부**한다 — 편집 저장이 켜면 옛 빌드 엔진이 매핑과 무관하게 켜진다.
 *  - 이미 true → true 는 통과 · 행이 새로 생기는 경우(`prev` 없음)는 입력값 그대로 · 다른 키는 무접촉.
 */
export function guardDowntrendActive(
  next: Strategy,
  prev: Strategy | undefined,
): { ok: true; value: Strategy } | { ok: false; error: string } {
  if (!DOWNTREND_ELIGIBLE_KEYS.includes(next.strategy_key) || !prev) return { ok: true, value: next }
  if (next.active === true && prev.active !== true) {
    return { ok: false, error: '하락장 전략은 전략 관리의 하락장 매핑에서 켭니다.' }
  }
  return { ok: true, value: next }
}

// ---------------------------------------------------------------------------
// 쓰기 — 임시파일 → rename (§4.6)
// ---------------------------------------------------------------------------

function writeJsonAtomic(path: string, data: unknown): void {
  mkdirSync(resolve(path, '..'), { recursive: true })
  const tmp = `${path}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, path)
    try {
      chmodSync(path, 0o600)
    } catch {
      /* 파일시스템이 지원하지 않으면 넘어간다 */
    }
  } catch (e) {
    try {
      unlinkSync(tmp)
    } catch {
      /* 이미 없으면 그만 */
    }
    throw e
  }
}

/**
 * 전략 1행을 저장한다. 기존 파일의 다른 전략은 보존한다(부분 갱신 — §4.6).
 *
 * **파일이 없으면 실패한다** — 시딩(`scripts/seed-strategies.mjs`)이 선행이어야 한다.
 * 데몬 부팅 시 `ensureLocalSeed()` 가 자동으로 시딩하므로 정상 경로에서는 이 실패가 나지 않는다.
 */
export function writeStrategy(dataRoot: string, strategy: Strategy): void {
  const current = readStrategies(dataRoot)
  if (!current) {
    throw new Error('state/strategies.json 이 없습니다. 데몬을 한 번이라도 기동해 시딩을 촉발하세요.')
  }
  const next: StrategiesFile = {
    updatedAt: new Date().toISOString(),
    strategies: { ...current.strategies, [strategy.strategy_key]: strategy },
  }
  writeJsonAtomic(strategiesPath(dataRoot), next)
}

/**
 * 국면 매핑을 저장한다. **기존 settings 에 병합한다** — `Mapping` 이 소유하지 않는 필드
 * (`core_pct`·`satellite_pct` 등 ③ 소유 자금 배분)를 통째로 덮으면 데몬의 `capitalPcts` 가
 * 미설정 모드로 떨어져 사용자가 정한 코어 예산이 조용히 사라진다.
 */
export function writeMapping(dataRoot: string, mapping: Mapping): void {
  const current = readSettings(dataRoot)
  const next: SettingsFile = {
    updatedAt: new Date().toISOString(),
    settings: { ...current?.settings, ...mapping },
  }
  writeJsonAtomic(settingsPath(dataRoot), next)
}

/**
 * 매핑 저장 = **거울 쓰기** (CN-4 R9). 하락장 칸이 페이로드에 있으면 허용 목록 키마다 `active` 를 매핑 포함
 * 여부에 맞춘다. **순서가 규칙이다** — 어느 지점에서 끊겨도 중간 상태가 엔진 AND(매핑 ∧ active)로 *꺼짐*이다:
 *   ① 끄는 키(새 매핑에 없음 ∧ active !== false): **먼저** `active:false` → 그다음 매핑
 *   ② 켜는 키(새 매핑에 있음): **먼저** 매핑 → 그다음 `active:true`(이미 true 면 생략)
 * ⛔ 순서를 뒤집지 마라 — 켜기에서 `active:true` 를 먼저 쓰면 옛 빌드(active 로 판정)가 그 사이 켜진다.
 * 하락장 칸이 없으면(R8-1) 거울 단계 전체를 건너뛴다. 쓰기 실패는 그대로 던진다(부분 상태는 꺼짐 쪽).
 * 각 쓰기는 `writeJsonAtomic`(tmp → rename) — 파일 하나가 반쪽으로 남지 않는다.
 */
export function writeMappingMirrored(dataRoot: string, mapping: Mapping): void {
  const dt = mapping.downtrend_strategy_keys
  if (dt === undefined) {
    writeMapping(dataRoot, mapping)
    return
  }
  const before = readStrategies(dataRoot)
  if (!before) {
    throw new Error('state/strategies.json 이 없거나 읽을 수 없습니다 — 하락장 매핑의 사용 여부를 맞출 수 없습니다.')
  }
  for (const k of DOWNTREND_ELIGIBLE_KEYS) {
    const row = before.strategies[k]
    if (row && !dt.includes(k) && row.active !== false) writeStrategy(dataRoot, { ...row, active: false })
  }
  writeMapping(dataRoot, mapping)
  for (const k of dt) {
    const row = readStrategies(dataRoot)?.strategies[k]
    if (!row) throw new Error(`하락장 매핑의 '${k}' 전략 행을 다시 읽지 못했습니다 — 사용 여부를 켜지 않았습니다(꺼짐으로 동작).`)
    if (row.active !== true) writeStrategy(dataRoot, { ...row, active: true })
  }
}

/**
 * 자금 배분 3키를 저장한다 (후보 BY R5-1-3). `writeMapping` 과 같은 **병합 쓰기** — 매핑 9필드·
 * 배열·옛 단수 키는 그대로 남는다.
 *
 * **파일이 없거나 읽히지 않으면 실패한다** — `writeMapping` 과 다른 점이다. 읽기 실패(손상)인데
 * 3키만 담은 새 파일로 덮으면 매핑이 통째로 사라져 그 날 국면 전략이 0 이 된다(신규 진입 정지).
 * 시딩(`ensureLocalSeed`)이 선행이어야 한다.
 */
export function writeCapital(dataRoot: string, capital: Capital): void {
  const current = readSettings(dataRoot)
  if (!current) {
    throw new Error('state/settings.json 이 없거나 읽을 수 없습니다. 데몬을 한 번이라도 기동해 시딩을 촉발하세요.')
  }
  const next: SettingsFile = {
    updatedAt: new Date().toISOString(),
    settings: {
      ...current.settings,
      core_pct: capital.core_pct,
      satellite_pct: capital.satellite_pct,
      core_max_positions: capital.core_max_positions,
    } as Mapping,
  }
  writeJsonAtomic(settingsPath(dataRoot), next)
}

/**
 * 수수료율 1키를 저장한다 (후보 CK §2.4). `writeCapital` 과 같은 **병합 쓰기** — 다른 키는 그대로다.
 *
 * **파일이 없거나 읽히지 않으면 실패한다** — 손상 파일을 1키짜리로 덮으면 매핑·자금 배분이 통째로
 * 사라진다(그날 신규 진입 정지). 시딩(`ensureLocalSeed`)이 선행이어야 한다.
 */
export function writeCommission(dataRoot: string, value: number): void {
  const current = readSettings(dataRoot)
  if (!current) {
    throw new Error('state/settings.json 이 없거나 읽을 수 없습니다. 데몬을 한 번이라도 기동해 시딩을 촉발하세요.')
  }
  const next: SettingsFile = {
    updatedAt: new Date().toISOString(),
    settings: { ...current.settings, commission_pct: value } as Mapping,
  }
  writeJsonAtomic(settingsPath(dataRoot), next)
}
