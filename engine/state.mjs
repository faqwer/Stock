/**
 * 상태 파일 read/write — 원자성 보장 (docs/ARCHITECTURE.md §4.5)
 *
 * 데몬이 중간에 죽어도 파일이 반쪽으로 남지 않도록 tmp → rename 패턴을 쓴다.
 * renameSync는 같은 볼륨 내에서 원자적이다(POSIX·NTFS 모두).
 *
 * trades.jsonl만 append 허용. 나머지는 전체 덮어쓰기.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync, appendFileSync, existsSync } from 'node:fs'
import { dirname } from 'node:path'

import { statePath } from './paths.mjs'

// 데이터 루트 계산은 paths.mjs 한 곳이다(docs/SystemDesign.md §3.5). 여기서 다시 계산하면
// 설치본에서 state/가 두 폴더로 갈린다. 기존 호출부를 위해 그대로 다시 내보낸다.
export { statePath }

/**
 * 보유 포지션 파일 경로. **드라이런과 실거래는 절대 같은 파일을 쓰지 않는다.**
 *
 * 공유하면 드라이런 테스트 한 번이 실보유 종목의 손절선·pending 주문을 덮어쓴다.
 * daily-risk가 같은 이유로 이미 분리돼 있다(daemon.mjs). positions는 소비처가
 * daemon·rollover-lines·settle-day 셋이라, 각자 경로를 계산하면 한 곳을 빠뜨렸을 때
 * 조용히 실거래 파일을 건드린다 — 규칙을 여기 한 곳에 고정한다.
 *
 * 기본값을 두지 않는다. 인자를 빠뜨린 미래의 호출이 조용히 실거래 파일을 건드리는 것이
 * 이 함수가 막으려는 사고이므로, 누락은 즉시 실패해야 한다.
 *
 * @param dryRun 호출자의 --dry-run 플래그 (boolean 필수)
 */
export function positionsPath(dryRun) {
  if (typeof dryRun !== 'boolean') {
    throw new TypeError(`positionsPath(dryRun): boolean이 필요하다 (받은 값: ${dryRun})`)
  }
  return statePath(dryRun ? 'positions.dryrun.json' : 'positions.json')
}

export function readJSON(path) {
  if (!existsSync(path)) return null
  const raw = readFileSync(path, 'utf8')
  if (!raw.trim()) return null
  return JSON.parse(raw)
}

export function writeJSON(path, data) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
  renameSync(tmp, path)
}

export function appendJSONL(path, obj) {
  mkdirSync(dirname(path), { recursive: true })
  appendFileSync(path, JSON.stringify(obj) + '\n', { mode: 0o600 })
}

export function readJSONL(path) {
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line))
}

/**
 * 후보 BN R1 — 깨진 줄에서 던지지 않는 JSONL 판독기. **데몬 기동·지연 확정 전용이다.**
 * ⛔ `readJSONL` 을 이것으로 대체·위임하지 마라 — settle-day 는 던짐에 기대 시끄럽게 실패하고,
 *   조용히 건너뛰면 정산 금액이 표시 없이 줄어든다.
 * 버퍼를 `\n` 바이트로 가르는 이유: `bad[].raw` 는 R2-0 마커의 sha256 원천이라 **원문 바이트**여야
 * 한다(잘린 꼬리는 UTF-8 한 글자가 반쯤 잘려 있기 쉽고, 문자열 디코드는 그 바이트를 U+FFFD 로 뭉갠다).
 * 파일 없음 = 빈 결과 · 그 밖의 I/O 예외는 **던진다**(빈 배열로 접으면 "오늘 거래 0" 이 된다).
 * @returns {{ rows: any[], rowLineNos: number[], bad: { lineNo: number, rowsBefore: number, raw: Buffer }[] }}
 *   lineNo 는 빈 줄까지 센 물리 줄 번호(1부터 · 편집기에서 그 줄로 가야 한다).
 */
export function readJSONLTolerant(path) {
  let buf
  try {
    buf = readFileSync(path)
  } catch (e) {
    if (e.code === 'ENOENT') return { rows: [], rowLineNos: [], bad: [] }
    throw e
  }
  const rows = []
  const rowLineNos = []
  const bad = []
  let start = 0
  for (let lineNo = 1; start < buf.length; lineNo += 1) {
    let end = buf.indexOf(10, start)
    if (end < 0) end = buf.length
    const raw = buf.subarray(start, end)
    start = end + 1
    const line = raw.toString('utf8')
    if (!line.trim()) continue
    try {
      rows.push(JSON.parse(line))
      rowLineNos.push(lineNo)
    } catch {
      bad.push({ lineNo, rowsBefore: rows.length, raw })
    }
  }
  return { rows, rowLineNos, bad }
}

/**
 * 후보 BN R4 — 마지막 바이트가 `\n` 이 아니면 `\n` 1바이트만 덧붙인다. 없거나 빈 파일은 무접촉.
 * 잘린 꼬리 뒤에 다음 appendJSONL 이 붙으면 **다음 레코드까지** 판독 불가가 된다 — 그것만 막는다.
 * ⛔ 재작성(writeFileSync·rename·truncate) 금지 — 원문 보존. ⛔ appendJSONL 안으로 넣지 마라
 *   (잘린 꼬리는 크래시 뒤 기동에서만 생긴다 · 쓰는 주체가 데몬 하나).
 * @returns {boolean} 덧붙였는지
 */
export function terminateJSONLTail(path) {
  let buf
  try {
    buf = readFileSync(path)
  } catch (e) {
    if (e.code === 'ENOENT') return false
    throw e
  }
  if (buf.length === 0 || buf[buf.length - 1] === 10) return false
  appendFileSync(path, '\n')
  return true
}

// ---------- 전략·설정 로더 (WORK-2026-08-17-stage-4-strategies §④ S2) ----------
//
// 로컬 SSOT 는 `state/strategies.json` · `state/settings.json` 이다(SystemDesign §11-1 C안).
// 두 로더 모두 **드라이런/실거래 파일을 가르지 않는다** — 전략 정의는 매매 모드와 독립이고,
// 국면 파라미터를 dryRun 파일로 분리하면 사용자가 GUI에서 편집한 값이 두 벌로 갈라져 어느 쪽이
// 매매에 쓰이는지 모호해진다(daily-risk 는 반대로 분리하는 게 맞다 — 그건 당일 앵커라 dry 오염이
// 실거래 트립 기준을 흔든다).
//
// **fail-open 하지 않는다.** 파일이 없거나 파싱 실패면 `null` 반환 — 호출자(daemon.mjs)가
// fail-closed(paramsFor fallback + 경고)를 결정한다. 이 함수가 기본값을 반환하면 사용자가
// 편집한 전략 파일이 사라진 사실이 조용히 묻힌다.

/**
 * `state/strategies.json` 로드.
 * @returns {object|null} `strategy_key → strategy` 매핑 객체 (예: `{'turtle-20d-breakout': {...}}`).
 *                        파일 없거나 파싱 실패면 null. 스키마가 어긋나면 null(호출자가 경고).
 */
export function loadStrategies() {
  try {
    const data = readJSON(statePath('strategies.json'))
    if (!data || typeof data !== 'object') return null
    const strategies = data.strategies
    if (!strategies || typeof strategies !== 'object') return null
    return strategies
  } catch {
    // 손상된 JSON 하나가 데몬을 죽이지 않는다. 호출자가 null 을 받아 fallback 을 태운다.
    return null
  }
}

/**
 * `<regime>_max_positions` 부재 승계 기본값. 옛 국면 상수(`paramsFor`)와 같다 — 이월 파일이
 * 현행과 같게 돈다 (④ §4.2).
 *
 * ⚠️ **`scripts/seed-strategies.mjs` 가 파일에 물리적으로 심는 값과 같은 상수여야 한다.**
 * 두 곳이 갈라지면 "읽을 때 승계하는 값" 과 "파일에 적힌 값" 이 달라져, 사용자가 편집한 적
 * 없는 값으로 조용히 매매가 나간다. 그래서 사본을 두지 않고 여기서 export 한다.
 */
export const MAX_POSITIONS_DEFAULT = { uptrend: 5, sideways: 3, correction: 2 }

/** `<regime>_exposure_pct` 부재 기본 100 = 전액 허용(별도 상한 없음 · 현행 동작 · ④ §4.2). */
export const EXPOSURE_PCT_DEFAULT = 100

/**
 * `core_max_positions`(월간 보유 상한) 부재 승계값 = 허용 상한 (BY R1 · 판정 7).
 * DN-3 C-1 부터 의미는 **시총 상위 N 의 N** 이다(목표 = 상위 N · 시총가중 · 종목당 20%) — 기본·상한 30.
 * 이미 저장된 값(옛 기본 10 포함)은 고치지 않는다 — 그 값이 N 이 된다(상위 10 · 비중 재배분). 30 으로 올리는 것은 GUI 전략 탭.
 *
 * ⚠️ 원천은 `engine/coreIndex.mjs::CORE_INDEX_TOP_N`(= `core-monthly.mjs::TOP_N`)이다. 거기서 import 하지 않는 이유는
 * 순환이다(`coreIndex` → 이 모듈). 사본 동치는 `G-BY1` 이 잰다.
 */
export const CORE_MAX_POSITIONS_DEFAULT = 30

/**
 * 포지션·후보의 자금 몫 (② §6.2 · G-12 · BY R3 에서 `build-plan` 으로부터 이동).
 *
 * **옛 포지션(`capitalBucket` 없음)은 단기 매매(satellite)다.** 자동 재분류하지 않는다 — 코어를
 * 골라 낼 근거(팩터 스코어)가 없다. 이 한 줄이 "null 은 코어가 아니다" 의 유일한 정의이고
 * `build-plan`(빈 슬롯·예약)·`risk.mjs::evaluateEntry`(보유 수 상한)가 같은 함수를 쓴다 — ⛔ 사본 금지.
 */
export function positionBucket(p) {
  return p?.capitalBucket === 'core' ? 'core' : 'satellite'
}

/**
 * 전략 정원 판독 (후보 `CL` R1). `max_positions` 가 0 이상 정수일 때만 그 값 · 그 밖은 `null`.
 * 소비자는 `null` 을 **0 자리**로 쓴다(fail-closed). ⛔ `Number(v) || 0` 세탁 금지 —
 * 손편집 손상값(`"3"`·`1.5`)을 정원으로 받으면 사용자가 넣지 않은 값으로 매수가 나간다.
 * 판독 원천은 이 함수 하나다(`build-plan`·`risk`·`screen-candidates` · ⛔ 사본 금지).
 */
export function strategyCapacity(strategy) {
  const v = strategy?.max_positions
  return Number.isInteger(v) && v >= 0 ? v : null
}

/**
 * 전략 정원의 보유 계수 (후보 `CL` R2). 단기 매매 보유(`positionBucket === 'satellite'`)만 센다 —
 * 월간 보유는 `core_max_positions` 가 소유한다. `pendingOrder`·`eodExit` 가 걸린 포지션도 센다
 * (사라지기 전까지 보유다 · `freeSlots` 와 같은 규약).
 * 포지션의 귀속 필드는 `strategy_key`(snake_case · 진입 당시 확정)다 — 계획 후보의 `strategyKey` 와 다르다.
 * **귀속 불명**(문자열 아님 · 전략 맵에 없는 키)은 **모든 전략에 +1**(Q1 판정 · ⛔ 0 으로 접지 마라).
 * `strategies` 는 객체여야 한다(호출자 책임). 드라이런 파티션은 호출자가 고른다 — ⛔ 합산 금지.
 */
export function strategyHeldCount(holdings, strategyKey, strategies) {
  let n = 0
  for (const p of Array.isArray(holdings) ? holdings : []) {
    if (positionBucket(p) !== 'satellite') continue
    if (isUnattributed(p, strategies) || p.strategy_key === strategyKey) n += 1
  }
  return n
}

/** 전략 귀속 불명 (CL R2-4) — `strategy_key` 가 문자열이 아니거나 전략 맵에 없는 키. 판정 원천 1벌. */
export function isUnattributed(p, strategies) {
  const k = p?.strategy_key
  return typeof k !== 'string' || !Object.hasOwn(strategies, k)
}

/**
 * 국면 배율 (② §2.3 · ③ §9.1). **월간 보유 몫에만** 곱한다 — 새틀라이트는 국면 파라미터
 * (`allowNewEntry`·`maxPositions`·`positionSizePct`)가 이미 조이므로 이중으로 걸지 않는다.
 *
 * 선언은 리포 전역 1벌이다(Y-2 R6). `build-plan` 이 상한을, `core-monthly` 의 축소 판정이
 * "배율 <1 국면 집합" 을 이 표에서 읽는다 — `core-monthly` 를 `build-plan` 이 import 하므로
 * 반대 방향 import 는 순환이라 여기(둘 다 이미 import 하는 곳)에 둔다. `build-plan` 은 재수출한다.
 */
// EF R2-3 (2026-11-17 사용자 승인 · EB V2) — 하락장 0.5 → 1.0. 월간 보유 재조정이 국면 무관이 되면서 하락장 재조정일의
//   목표 수량도 같은 상한으로 잡는다(EB 백테스트와 같은 정의). ⛔ 0.5 로 되돌리면 하락장 재조정일마다 보유의 절반을 판다
//   (목표 수량 = 상한 × 비중 ÷ 시가). 모르는 국면 0.5 폴백(아래)은 그대로다.
export const REGIME_MULTIPLIER = { UPTREND: 1.0, SIDEWAYS: 1.0, CORRECTION: 1.0, DOWNTREND: 1.0 }

/** 모르는 국면은 **가장 좁은 쪽**으로 접는다 — 상한을 넓히는 방향으로 추측하지 않는다. */
export function regimeMultiplierFor(regime) {
  const m = REGIME_MULTIPLIER[regime]
  return Number.isFinite(m) ? m : 0.5
}

/**
 * `state/settings.json` 로드 — 국면별 **전략 배열** shape (스펙 ④ §4).
 *
 * 두 가지를 여기서 한다.
 *  1. **배열 승계** — `<regime>_strategy_keys` 가 없으면 옛 단일 컬럼(`<regime>_strategy_key`)
 *     에서 승계한다(마이그레이션 미실행 파일 이월 대비). 승계할 옛 값도 없으면 `null` 이다 —
 *     활성 전략을 모르는 채로 매매하지 않는다(fail-closed · 호출자가 fallback 을 결정한다).
 *  2. **부재만 승계하고 손상은 고치지 않는다** (④ §4.2 · `money:`). 값이 없으면 옛 국면 기본을
 *     넣고, 값이 **있는데** 정수가 아니거나 범위 밖이면 **그대로 흘려보낸다.** 기본값이 대개
 *     가장 느슨한 값이라(`exposure_pct` 100 = 국면 노출 상한 해제 · `max_positions` 기본 5)
 *     여기서 "안전하게" 되돌리면 위험 축이 완화되고, 사용자가 넣은 의도와 다른 값으로 매매가
 *     나간다. 거부는 마지막 게이트(`apply-plan` 의 `intIn`)가 한다 = 시끄러운 실패.
 *     **이 결정은 세 지점 연쇄다**: `loadSettings`(고치지 않음) → `build-plan`(세탁 없음) →
 *     `apply-plan intIn`(거부). 하나라도 값을 고치면 나머지 둘이 무의미해진다.
 *
 * @returns {object|null} 매핑 객체. 파일 없거나 파싱 실패, 승계 불가면 null.
 */
export function loadSettings() {
  try {
    const data = readJSON(statePath('settings.json'))
    if (!data || typeof data !== 'object') return null
    const settings = data.settings
    if (!settings || typeof settings !== 'object') return null

    for (const p of Object.values(REGIME_PREFIX)) {
      if (Array.isArray(settings[`${p}_strategy_keys`])) continue
      const legacy = settings[`${p}_strategy_key`]
      if (typeof legacy !== 'string') return null // fail-closed (④ §4.2)
      settings[`${p}_strategy_keys`] = [legacy]
    }

    // 부재 → 기본값 승계 · 손상 → 원본 유지 + stderr. **clamp 도 기본값 복귀도 하지 않는다.**
    const intOrKeep = (field, v, dflt, lo, hi) => {
      if (v === undefined || v === null) return dflt
      if (Number.isInteger(v) && v >= lo && v <= hi) return v
      process.stderr.write(
        `⚠️ settings.${field}=${JSON.stringify(v)} 은(는) ${lo}~${hi} 정수가 아니다 — ` +
          `값을 고치지 않는다 (apply-plan 이 계획을 거부한다 · GUI 에서 수정하라)\n`,
      )
      return v
    }
    for (const p of Object.values(REGIME_PREFIX)) {
      settings[`${p}_max_positions`] = intOrKeep(
        `${p}_max_positions`, settings[`${p}_max_positions`], MAX_POSITIONS_DEFAULT[p], 0, 100,
      )
      settings[`${p}_exposure_pct`] = intOrKeep(
        `${p}_exposure_pct`, settings[`${p}_exposure_pct`], EXPOSURE_PCT_DEFAULT, 0, 100,
      )
    }
    // BY R1-3 — 월간 보유 상한. 같은 3지점 연쇄(부재 승계 · 손상 유지 · apply-plan 거부).
    settings.core_max_positions = intOrKeep(
      'core_max_positions', settings.core_max_positions, CORE_MAX_POSITIONS_DEFAULT, 1, CORE_MAX_POSITIONS_DEFAULT,
    )
    return settings
  } catch {
    return null
  }
}

/**
 * 전략 객체(snake_case)를 `regime.params` shape(camelCase)로 변환한다.
 * `evaluateEntry`·`resolveDailyLossLimit` 이 이 shape 을 기대하므로 여기서 한 번만 변환한다 —
 * 매핑 두 벌을 만들면 한쪽만 고쳤을 때 조용히 갈라진다.
 *
 * `engine/daemon.mjs` 에서 이관됨(스펙 ④ §14 · 6회차 Y1). `build-plan.mjs`·`rollover-lines.mjs`
 * 가 같은 매핑을 필요로 하는데 이 모듈이 이미 관련 함수 4종을 소유하므로 여기로 모은다.
 * 판독 사본을 만들지 마라(daemonPid.mjs 3벌 사례).
 */
export function strategyToParams(strategy) {
  if (!strategy) return null
  return {
    maxPositions: strategy.max_positions,
    positionSizePct: strategy.position_size_pct,
    stopLossPct: strategy.stop_loss_pct,
    takeProfit1Pct: strategy.take_profit_1_pct,
    takeProfit2Pct: strategy.take_profit_2_pct,
    trailingStopPct: strategy.trailing_stop_pct,
    maxDailyLossPct: strategy.max_daily_loss_pct,
    allowNewEntry: strategy.allow_new_entry,
  }
}

/**
 * 국면 → settings 컬럼 접두사 (settings 테이블 shape 와 정합 · §③-4 · ④ §3·§4).
 * 세 컬럼 족(`_strategy_keys`·`_max_positions`·`_exposure_pct`)이 같은 접두사를 쓴다.
 * **DOWNTREND 는 없다** (C-3) — 매핑을 하지 않는 것으로 신규 진입을 자연 스킵한다.
 */
const REGIME_PREFIX = {
  UPTREND: 'uptrend',
  SIDEWAYS: 'sideways',
  CORRECTION: 'correction',
}

/**
 * ③ 소유 코어 상수. 새틀라이트 배열에 들어오면 배제한다(④ §5.2 · §1.5 · 이중 방어).
 * GUI 저장 시점의 `validateMapping` 이 1차로 막지만, 수동 SQL·옛 파일 이월 경로가 남는다 —
 * 유입되면 새틀라이트 후보가 코어 파라미터(`stop_loss_pct=-8.0`)로 태그돼 진입한다.
 */
const CORE_STRATEGY_KEY = 'core-monthly-factor'

/**
 * DOWNTREND 예외 (`CN` · `CN-4` · 운영 규칙 3 · 2026-10-20 사용자 승인 Q1).
 * 하락장 전용 전략의 정체성 키 — 진입 가능 여부는 아래 허용 목록 ∩ 하락장 매핑이 정한다
 * (GUI 는 엔진 import 가 불가해 `gui/main/strategyFile.ts` 에 사본 1벌 · DB 는 `0031` CHECK).
 * 상한 두 값은 **상수**다(설정 아님 · Q8) — 국면 표(`decide-regime` REGIME_TABLE.DOWNTREND)는
 * 불변이고 예외는 전략 축에서만 연다. 넓히는 변경은 사용자 재승인 사항이다.
 */
export const DOWNTREND_STRATEGY_KEY = 'downtrend-rs-breakout'
/**
 * 하락장 **허용 목록** (`CN-4` · 운영 규칙 3) — 하락장 매핑(`settings.downtrend_strategy_keys`)에
 * 들어가 진입할 수 있는 키는 이 목록의 원소뿐이다. 원본은 여기 1벌이고 GUI 사본은
 * `gui/main/strategyFile.ts`(G-CN10 이 동치를 잰다) · DB 는 `0031` CHECK 리터럴이다.
 * ⛔ 키를 더하는 것은 사용자 승인 커밋이다 — 함께 바꿀 지점은 G-CN18 이 나열한다.
 * `DOWNTREND_STRATEGY_KEY` 는 그 전략의 정체성(트리거·시딩·DB 버전 술어)으로 남는다.
 */
/**
 * 후보 `EI` — 하락장 신고가 뒤 재눌림(EH ①) 키 (2026-11-18 사용자 승인 · 운영 규칙 3 확대 1 → 2).
 * 판정 원천은 `engine/secondPullback.mjs` 1벌이고 그 모듈이 여기서 키를 import 한다(순환 회피 — state 는 그 모듈을 모른다).
 */
export const DOWNTREND_SECOND_PULLBACK_KEY = 'downtrend-second-pullback'
/** 순서 = 정의 순(매핑 순서가 우선순위 · 이 순서는 판정에 쓰이지 않는다). */
export const DOWNTREND_ELIGIBLE_KEYS = Object.freeze([DOWNTREND_STRATEGY_KEY, DOWNTREND_SECOND_PULLBACK_KEY])
export const DOWNTREND_MAX_POSITIONS = 2
export const DOWNTREND_EXPOSURE_PCT = 20

/**
 * 활성 전략 **목록** 결정 — **순수 함수** (스펙 ④ §5.2).
 *
 * 국면 → `settings.<regime>_strategy_keys` 배열 → strategies 조회. 배열 순서가 곧 우선순위다
 * (사용자 GUI 편집 순서) — 재정렬하지 않는다. 배제된 key 마다 warning 1건을 남긴다(조용히 접지
 * 않는다). 국면 미판정은 매핑이 없어 자연 빈 목록이고 **경고 대상이 아니다.** DOWNTREND 는
 * 하락장 매핑(`downtrend_strategy_keys`)을 허용 목록으로 거르는 전용 분기다(`CN-4` R1 · `[]` 는 무경고).
 *
 * @param {{regime?: string}|null} regimeData state/regime.json 로드 결과 **객체**(regime 필드만 본다)
 * @param {object|null} settings loadSettings() 반환값
 * @param {object|null} strategies loadStrategies() 반환값 (strategy_key → strategy)
 * @returns {{ list: Array<{strategy: object, key: string}>, warnings: string[],
 *            regimeMaxPositions: number, regimeExposurePct: number }}
 */
export function resolveActiveStrategies(regimeData, settings, strategies) {
  const empty = (warnings) => ({ list: [], warnings, regimeMaxPositions: 0, regimeExposurePct: 0 })
  const regimeName = regimeData?.regime
  if (regimeName === 'DOWNTREND') {
    // CN-4 R1 — 하락장 매핑 배열을 순회한다: 허용 목록 ∩ 맵 존재 ∩ active !== false ∩ allowed_regimes
    // 정확히 ['DOWNTREND']. 상한·노출은 목록 길이와 무관한 상수다(합산 상한).
    // ⛔ REGIME_PREFIX 에 DOWNTREND 를 넣지 마라 — loadSettings 승계 루프가 null 을 낸다.
    // ⛔ `[]` 에 경고를 붙이지 마라 — 사용자가 끈 정상 opt-out 이다(다른 국면의 `[]` 와 다르다 ·
    //    매일 울리면 경보 피로). 부재·손상·배제 원소는 경고한다(모르는 채 조용히 0 이 되지 않게).
    if (!settings || typeof settings !== 'object') {
      return empty(['settings 없음 — DOWNTREND 활성 전략 결정 불가'])
    }
    const keys = settings.downtrend_strategy_keys
    if (keys === undefined) return empty(['settings.downtrend_strategy_keys 없음 — 시딩 전 · 하락장 진입 0'])
    if (!Array.isArray(keys)) {
      return empty([`settings.downtrend_strategy_keys 가 배열이 아님 (${JSON.stringify(keys)}) — 하락장 진입 0`])
    }
    if (keys.length === 0) return empty([])
    if (!strategies || typeof strategies !== 'object') {
      return empty(['strategies 없음 — DOWNTREND 활성 전략 조회 불가'])
    }
    const list = []
    const warnings = []
    const seen = new Set()
    for (const key of keys) {
      if (seen.has(key)) continue
      seen.add(key)
      // 코어 키도 허용 목록 밖이라 여기서 잡힌다(별도 분기 불필요).
      if (!DOWNTREND_ELIGIBLE_KEYS.includes(key)) {
        warnings.push(`${key} 는 하락장 허용 목록 밖 — 제외`)
        continue
      }
      const s = strategies[key]
      if (!s || typeof s !== 'object') {
        warnings.push(`strategy_key=${key} 가 strategies 에 없음 (DOWNTREND)`)
        continue
      }
      // 매핑과 active 는 AND — 어긋남(손편집·옛 빌드 GUI·쓰기 중단)은 언제나 꺼짐 쪽이다(§2.2).
      if (s.active === false) {
        warnings.push(`${key} 매핑에는 있으나 사용 꺼짐(active:false) — 제외 · GUI 매핑을 다시 저장하면 맞춰진다`)
        continue
      }
      const ar = s.allowed_regimes
      if (!Array.isArray(ar) || ar.length !== 1 || ar[0] !== 'DOWNTREND') {
        warnings.push(`strategy_key=${key} 의 allowed_regimes 가 정확히 ['DOWNTREND'] 가 아님 — 제외`)
        continue
      }
      list.push({ strategy: s, key })
    }
    if (list.length === 0) return empty(warnings)
    return {
      list,
      warnings,
      regimeMaxPositions: DOWNTREND_MAX_POSITIONS,
      regimeExposurePct: DOWNTREND_EXPOSURE_PCT,
    }
  }
  const prefix = regimeName ? REGIME_PREFIX[regimeName] : null
  if (!prefix) return empty([]) // 국면 미판정: 신규 진입 스킵의 자연 경로
  if (!settings || typeof settings !== 'object') {
    return empty([`settings 없음 — ${regimeName} 활성 전략 결정 불가`])
  }
  if (!strategies || typeof strategies !== 'object') {
    return empty([`strategies 없음 — ${regimeName} 활성 전략 조회 불가`])
  }

  const keys = settings[`${prefix}_strategy_keys`]
  const list = []
  const warnings = []
  if (!Array.isArray(keys)) {
    warnings.push(`settings.${prefix}_strategy_keys 가 배열이 아님 (${JSON.stringify(keys)})`)
  } else if (keys.length === 0) {
    // 빈 배열은 Array.isArray 가 참이라 루프가 0회 돌고 **warnings 가 빈 채로** list:[] 가 된다.
    // 그러면 daemon.mjs 의 경보 게이트(warnings.length > 0)가 이 설정 오류를 "정상 DOWNTREND"
    // 로 오인해 조용히 넘긴다 — 매매가 멈춘 채로. DB CHECK(array_length >= 1)는 손편집한
    // state/settings.json 경로를 막지 못한다. 이 한 줄로 `warnings.length === 0` 이
    // 정확히 절차 1(DOWNTREND·국면 미판정) 과 동치가 된다(④ §5.2 절차 4).
    warnings.push(`settings.${prefix}_strategy_keys 가 비어 있음 — 활성 전략 0`)
  } else {
    const seen = new Set()
    for (const key of keys) {
      if (seen.has(key)) continue // 같은 key 중복은 첫 등장만 (사용자 실수 방어)
      seen.add(key)
      if (key === CORE_STRATEGY_KEY) {
        warnings.push(`새틀라이트 배열에 코어 상수 유입: ${key} 제외`)
        continue
      }
      const strategy = strategies[key]
      if (!strategy) {
        warnings.push(`strategy_key=${key} 가 strategies 에 없음 (${regimeName})`)
        continue
      }
      if (strategy.active === false) {
        warnings.push(`strategy_key=${key} 비활성`)
        continue
      }
      if (!Array.isArray(strategy.allowed_regimes) || !strategy.allowed_regimes.includes(regimeName)) {
        warnings.push(`strategy_key=${key} 국면 미허용 (${regimeName})`)
        continue
      }
      list.push({ strategy, key })
    }
  }
  return {
    list,
    warnings,
    // ⚠️ 손상값을 여기서 고치지 않는다(§4.2 연쇄) — 그대로 넘겨 마지막 게이트가 거부하게 둔다.
    regimeMaxPositions: settings[`${prefix}_max_positions`],
    regimeExposurePct: settings[`${prefix}_exposure_pct`],
  }
}

/**
 * 활성 전략 1건 — `resolveActiveStrategies(...).list[0]` 의 wrapper (④ §5.1 · 불변식 14).
 *
 * 폐기 유예용이다(⑤ 완료 후 삭제) — 하트비트 표시(§9)와 부팅 요약 로그가 여전히 단수를 쓴다.
 * **정상 경로에서 warning 을 승계하지 않는다** (5회차 R-1: 소비자 0건).
 *
 * @param {{regime?: string}|null} regimeData state/regime.json (regime 필드만 본다)
 * @returns {{ strategy: object|null, key: string|null, warning: string|null }}
 */
export function resolveActiveStrategy(regimeData, settings, strategies) {
  const r = resolveActiveStrategies(regimeData, settings, strategies)
  if (r.list.length === 0) {
    return { strategy: null, key: null, warning: r.warnings[0] ?? null }
  }
  return { strategy: r.list[0].strategy, key: r.list[0].key, warning: null }
}

/**
 * `settings` 의 코어/새틀라이트 몫 판독 — **순수 함수** (스펙 ② §2.2 · §6.1 · G-7).
 *
 * **fail-closed 의 방향은 "미설정 모드" 다.** 값이 없거나 이상하면 두 몫을 0 으로 두고
 * `unsetFallback` 을 세운다 — 계획 편성은 전 자금을 새틀라이트로 돌린다(§6.1). 이것이
 * 안전한 이유는 코어 예산이 0 이면 ③(월간 트랙)이 신규 코어를 **한 건도 열 수 없기** 때문이다.
 * 반대로 이상값을 그대로 믿으면(예: 합계 140) 계획이 기준자산을 넘는 예산을 편성한다.
 *
 * DB 는 `settings_pct_sum` CHECK 로 같은 조건을 막지만, 로컬 SSOT 는 `state/settings.json`
 * 파일이라 사용자가 손으로 편집할 수 있다 — 그래서 코드 쪽에도 같은 가드를 둔다.
 *
 * @param {object|null} settings loadSettings() 반환값
 * @returns {{corePct: number, satellitePct: number, unsetFallback: boolean, warning: string|null}}
 */
export function capitalPcts(settings) {
  const unset = (warning) => ({ corePct: 0, satellitePct: 0, unsetFallback: true, warning })
  if (!settings || typeof settings !== 'object') return unset(null)

  const core = settings.core_pct
  const sat = settings.satellite_pct
  // 둘 다 없는 것은 이상이 아니라 마이그레이션 직후의 정상 상태다 — 경고를 내지 않는다.
  if (core === undefined && sat === undefined) return unset(null)

  const ok = (v) => Number.isInteger(v) && v >= 0 && v <= 100
  if (!ok(core) || !ok(sat)) {
    return unset(`settings.core_pct/satellite_pct 가 0~100 정수가 아니다 (core=${core}, satellite=${sat}) — 미설정 모드로 대체`)
  }
  if (core + sat > 100) {
    return unset(`settings.core_pct + satellite_pct = ${core + sat} > 100 — 미설정 모드로 대체`)
  }
  if (core + sat === 0) return unset(null)
  return { corePct: core, satellitePct: sat, unsetFallback: false, warning: null }
}
