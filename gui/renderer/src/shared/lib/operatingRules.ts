/**
 * 운용 원칙 카드의 행 조립 — **순수 함수**.
 *
 * 웹 `frontend/src/lib/operatingRules.ts` 의 GUI 판이다. **두 트리는 컴포넌트를 공유하지
 * 않는다**(STATUS 트리별 역할) — 로직도 데이터 원천도 같고, 트리만 다르다. 양쪽 다
 * Supabase `strategies`+`settings` 를 읽는다(GUI 는 main 프로세스를 거친다).
 *
 * ★ **활성 전략을 유도하지 않는다.** 국면 × 매핑으로 활성 키를 계산하면
 *   `engine/state.mjs:resolveActiveStrategy` 의 사본이 생겨 이중 진실이 된다. 여기서 받는
 *   `activeKey` 는 **`daemon_heartbeat.active_strategy_key`** 하나뿐이고, 이 함수는 그것과
 *   매핑 키가 같은지만 본다.
 *
 * ★ **없는 것을 지어내지 않는다.** 매핑이 비었으면 `unmapped`, 매핑된 키가 `strategies` 에
 *   없으면 `missing` — 둘 다 화면이 그대로 말한다. 데몬도 같은 상태에서 경고를 남기고
 *   `paramsFor()` fallback 으로 떨어진다.
 */

import type { OperatingRulesSettings as Settings, OperatingRulesStrategy as Strategy } from '../../types/daemon'

export type RegimeKind = 'UPTREND' | 'SIDEWAYS' | 'CORRECTION' | 'DOWNTREND'

/**
 * 국면 4종의 표시 순서. **DOWNTREND 가 마지막이자 반드시 포함된다** — 매핑 컬럼이 없다는
 * 이유로 빠지면 화면이 "하락장에는 무슨 일이 일어나는가" 에 답하지 않는다.
 */
const REGIME_ORDER: readonly RegimeKind[] = ['UPTREND', 'SIDEWAYS', 'CORRECTION', 'DOWNTREND']

/** 매핑 컬럼 이름. `engine/state.mjs:MAPPING_COLUMN` 과 정합. */
const MAPPING_COLUMN: Partial<Record<RegimeKind, keyof Settings>> = {
  UPTREND: 'uptrend_strategy_keys',
  SIDEWAYS: 'sideways_strategy_keys',
  CORRECTION: 'correction_strategy_keys',
}

/**
 * `settings` 의 국면별 **동시보유 상한** 컬럼 이름 (`Z-8`). 전략 정원(`strategy.max_positions`)
 * 과 **다른 축이다** — 이쪽이 데몬의 진입을 실제로 막는 값이고(`risk.mjs`), 피제수는 단기
 * 매매 보유 수다(전 보유 · EU ② 이후 몫은 하나). **DOWNTREND 는 없다** — 그 국면은 신규 진입 자체를 하지 않는다.
 */
const CAP_COLUMN: Partial<Record<RegimeKind, keyof Settings>> = {
  UPTREND: 'uptrend_max_positions',
  SIDEWAYS: 'sideways_max_positions',
  CORRECTION: 'correction_max_positions',
}

export type RuleBody =
  /** 정상 — 파라미터를 편다. */
  | { kind: 'strategy'; strategy: Strategy }
  /** 매핑은 있는데 그 키의 전략이 없다(사용자가 지웠거나 파일이 갈라졌다). */
  | { kind: 'missing'; key: string }
  /** 매핑이 비어 있다. */
  | { kind: 'unmapped' }
  /**
   * DOWNTREND — 상한·노출 컬럼은 없고(상수) **매핑 배열 `downtrend_strategy_keys` 하나**만 있다(`CN-4`).
   * 기본은 신규 진입 금지이고 예외는 *하락장 허용 목록 ∩ 매핑* 이다. `state` 는 켜짐(`on`) · 꺼짐(`off` = `[]` 이거나
   * 통과 0) · 허용 행 없음(`none`) · 모름(`null` = 컬럼 부재·`null`·손상·전략 판독 실패 — v32 미만 포함).
   * `mapped` 는 *매핑 ∩ (행 allowed_regimes 에 DOWNTREND ∧ active !== false)* 를 **매핑 순서대로** 담는다.
   */
  | { kind: 'no-entry'; state: DowntrendState; mapped: Strategy[] }

export interface RuleRow {
  regime: RegimeKind
  body: RuleBody
  /**
   * 데몬이 지금 이 전략을 쓰고 있다. **데몬이 멈춰 있으면 항상 false** — 낡은 값으로
   * "지금" 을 말하지 않는다.
   *
   * 두 국면이 같은 전략을 가리키면 두 행 모두 true 다. 배지 문구가 "지금 이 국면" 이 아니라
   * "지금 사용 중" 인 이유다 — 어느 쪽이든 거짓이 아니다.
   */
  isActive: boolean
  /** 매핑된 전략이 `active=false` 다. 사실만 표기하고 "안 돌아간다" 고 쓰지 않는다. */
  isDisabled: boolean
  /**
   * 매핑된 전략의 `allowed_regimes` 에 **이 국면이 없다** (`Z-1` 신설).
   *
   * 데몬은 `resolveActiveStrategies` 에서 이런 전략을 **조용히 거른다** — 배열을 나열하는
   * 순간 그 사실이 화면에 드러나야 한다. `isDisabled` 와 같은 종류의 **사실 표기**이고,
   * 여기서도 "안 돌아간다" 고 단정하지 않는다.
   */
  isExcluded: boolean
  /**
   * 렌더러의 React key. **한 국면이 여러 행을 내므로 `regime` 만으로는 유일하지 않다.**
   * `` `${regime}:${전략키 또는 body.kind}` ``. ⛔ 렌더러에서 조립하지 마라 — 두 트리가 갈라진다.
   */
  rowKey: string
  /**
   * 국면 동시보유 상한 (`settings.<regime>_max_positions`). 없거나 손상이면 `null` 이고
   * 카드는 그때 **아무것도 그리지 않는다**(0017 미적용 DB 에서 헛경고가 뜬다).
   */
  regimeCap: number | null
  /**
   * 이 국면의 첫 행. 상한을 **국면당 1회만** 그리기 위한 표시다 — 같은 값을 3행에 반복하면
   * 그것이 다시 *행 단위 숫자*로 읽힌다(`Z-8` 이 없애는 오독). ⛔ 렌더러에서 유도하지 마라.
   */
  isRegimeHead: boolean
}

export function buildRuleRows(
  settings: Settings | null,
  strategies: Strategy[] | null,
  activeKey: string | null,
  daemonStopped: boolean,
): RuleRow[] {
  const byKey = new Map((strategies ?? []).map((s) => [s.strategy_key, s]))
  // 멈춘 데몬의 키로는 아무 행도 강조하지 않는다.
  const liveKey = daemonStopped ? null : activeKey

  return REGIME_ORDER.flatMap((regime): RuleRow[] => {
    // 국면 단위 사실이다 — 그 국면이 몇 행을 내든 값은 하나이고 첫 행에만 그려진다.
    const regimeCap = regimeCapOf(settings, regime)
    const column = MAPPING_COLUMN[regime]
    if (!column) {
      // ★ `CN-4` — 원천은 **매핑 배열**이고(엔진 AND 와 같은 식 · `downtrendMappingOf`) 시각·달력·국면을
      //   렌더러가 다시 재지 않는다(`AH`). 키 리터럴도 쓰지 않는다 — 저장 경계가 허용 목록을 소유한다.
      const { state, mapped } = downtrendMappingOf(settings?.downtrend_strategy_keys, strategies)
      return withRegimeCap(
        [row(regime, `${regime}:no-entry`, { kind: 'no-entry', state, mapped }, false, false, false)],
        regimeCap,
      )
    }

    // ★ `Z-1` — **배열 순서 그대로** 펼친다. 순서가 곧 우선순위다(④ §5.2).
    //   ⛔ 정렬·중복 제거·재배치 금지 · ⛔ 단수 키로 폴백하지 마라(그 폴백이 이 스펙이
    //   없애는 거짓말이다 — 단수 키의 소유자는 출하 기본값이지 사용자의 선택이 아니다).
    const raw = settings ? settings[column] : null
    const keys = Array.isArray(raw) ? raw.map(String).filter((k) => k !== '') : []
    if (keys.length === 0) {
      return withRegimeCap([row(regime, `${regime}:unmapped`, { kind: 'unmapped' }, false, false, false)], regimeCap)
    }

    // ★ `isActive` 는 **국면 단위** 판정이고 그 국면의 모든 행에 같은 값이 실린다.
    //   하트비트는 목록의 첫 전략 하나만 싣지만(`daemon.mjs` ④ §9), `includes` 로 보면
    //   **같은 값으로 참인 문장**이 된다 — "데몬이 지금 이 국면의 목록으로 매매 중".
    //   하트비트가 `settings` 보다 먼저 드레인돼 일시적으로 어긋나면 false = 강조가 빠진다
    //   (낡은 값으로 "지금" 을 말하지 않는다 · 기존 안전 방향과 같다).
    const isActive = liveKey != null && keys.includes(liveKey)

    return withRegimeCap(keys.map((key) => {
      const strategy = byKey.get(key)
      if (!strategy) {
        return row(regime, `${regime}:${key}`, { kind: 'missing', key }, isActive, false, false)
      }
      return row(
        regime,
        `${regime}:${key}`,
        { kind: 'strategy', strategy },
        isActive,
        !strategy.active,
        // ★ 사실만 표기한다 — "안 돌아간다" 고 쓰지 않는다(기존 §4-3 규약).
        //   배열을 나열하는 순간, 데몬이 `resolveActiveStrategies` 에서 **조용히 거르는**
        //   전략이 "이 국면의 운용 원칙" 으로 실린다. GUI picker 는 자격 있는 전략만
        //   제시하지만, 매핑 후 그 전략의 `allowed_regimes` 를 편집하면 도달한다.
        !(strategy.allowed_regimes ?? []).includes(regime),
      )
    }), regimeCap)
  })
}

/** 행 1개. ⛔ 렌더러에서 조립하지 마라 — 두 트리가 갈라진다. */
function row(
  regime: RegimeKind,
  rowKey: string,
  body: RuleBody,
  isActive: boolean,
  isDisabled: boolean,
  isExcluded: boolean,
): RuleRow {
  // 국면 단위 필드는 `withRegimeCap` 이 얹는다 — 행 하나는 자기가 몇 번째인지 모른다.
  return { regime, rowKey, body, isActive, isDisabled, isExcluded, regimeCap: null, isRegimeHead: false }
}

/**
 * 국면 단위 사실을 그 국면의 행들에 얹는다 (`Z-8`). **상한은 첫 행에만 그려진다.**
 *
 * ⛔ 카드에서 `rows[i - 1].regime !== row.regime` 로 유도하지 마라 — 그러면 같은 그룹핑의
 *   사본이 두 트리에 하나씩 생긴다(`rowKey` 선례와 같은 이유).
 */
function withRegimeCap(rows: RuleRow[], regimeCap: number | null): RuleRow[] {
  return rows.map((r, i) => ({ ...r, regimeCap, isRegimeHead: i === 0 }))
}

/**
 * 국면 동시보유 상한을 읽는다. 판정을 통과하지 못하면 **`null`**(DOWNTREND · `settings`
 * 부재 · 컬럼 부재 · 손상값).
 *
 * ⛔ `Number(v) || 0` 세탁 금지 · ⛔ 기본값(5/3/2) 대체 금지 — 사용자가 넣지 않은 숫자를
 *   화면이 사실처럼 말한다. **`0` 은 유효값이다**(그 국면 신규 진입 정지) — falsy 로
 *   떨구면 화면이 상한을 숨긴다.
 */
function regimeCapOf(settings: Settings | null, regime: RegimeKind): number | null {
  const column = CAP_COLUMN[regime]
  if (!settings || !column) return null
  const v = settings[column]
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null
}

/**
 * 하락장 예외의 **표시용 상수** (`CN` · Q8). 원천은 `engine/state.mjs::DOWNTREND_MAX_POSITIONS`·
 * `DOWNTREND_EXPOSURE_PCT` 이고 설정이 아니라 상수다 — 렌더러는 엔진을 import 할 수 없어 사본을 갖는다
 * (`G-CN13` 이 값 일치를 잰다). ⛔ 값을 settings 에서 읽지 마라(상한·노출 설정 키는 없다(상수) · 매핑 배열만 있다).
 */
export const DOWNTREND_EXCEPTION_MAX_POSITIONS = 2
export const DOWNTREND_EXCEPTION_EXPOSURE_PCT = 20
/** 일일 손실 한도 바닥(%) — 원천 `regime.mjs::paramsFor('DOWNTREND').maxDailyLossPct`(G-CN13 이 일치를 잰다). */
export const DOWNTREND_EXCEPTION_DAILY_LOSS_PCT = -2

/**
 * 주도주 L1 전략 키 — **표시 전용 사본**(`DN-8` · 원천 `engine/leaderL1.mjs::LEADER_L1_KEY` · `G-L1-16` 이 일치를 잰다).
 * L1 의 손절·익절·트레일링 %는 DB 자리표시값이고 판정에 쓰이지 않는다(손절 = 2×ATR(20) 고정 · 익절·트레일링 없음) —
 * 카드는 그 % 대신 아래 문구를 쓴다. ⛔ 판정 로직(손절 예외 등)에 이 키를 쓰지 마라 — 표시만이다.
 */
export const LEADER_L1_KEY = 'leader-52w-weekly'
export const LEADER_L1_STOP_TEXT = '2×ATR(20) 고정'
export const LEADER_L1_TP_TEXT = '없음 · 주간 교체'
export const LEADER_L1_TRAIL_TEXT = '없음'

/**
 * 하락장 신고가 뒤 재눌림 전략 — **표시 전용 사본**(원천 엔진 전략 정의). % 4값은 DB 자리표시이고 판정에 쓰이지 않는다
 * (손절 = 2.5×ATR(20) 고정 · 익절·트레일링 없음 · 15시에 20일선 판정으로 청산) — 카드는 그 % 대신 아래 문구를 쓴다.
 * ⛔ 판정 로직에 이 키를 쓰지 마라 — 표시만이다.
 */
export const DOWNTREND_SECOND_PULLBACK_KEY = 'downtrend-second-pullback'
export const DOWNTREND_SECOND_PULLBACK_STOP_TEXT = '2.5×ATR(20) 고정'
export const DOWNTREND_SECOND_PULLBACK_TP_TEXT = '없음 · 15시 20일선 판정'
export const DOWNTREND_SECOND_PULLBACK_TRAIL_TEXT = '없음'

/**
 * 하락장 투매일 반등 전략 — **표시 전용 사본**(원천 `engine/state.mjs::DOWNTREND_PANIC_REBOUND_KEY` · FT-E).
 * % 4값은 DB 자리표시이고 판정에 쓰이지 않는다(손절 = 기준가 −7% 고정 · 익절·트레일링 없음 · 5일째 장후 → 다음 날 시가 청산).
 * ⛔ 판정 로직에 이 키를 쓰지 마라 — 표시만이다.
 */
export const DOWNTREND_PANIC_REBOUND_KEY = 'downtrend-panic-rebound'
export const DOWNTREND_PANIC_REBOUND_STOP_TEXT = '−7% 고정'
export const DOWNTREND_PANIC_REBOUND_TP_TEXT = '없음 · 5일째 다음 날 시가'
export const DOWNTREND_PANIC_REBOUND_TRAIL_TEXT = '없음'

/**
 * 종가 매수 다음 날 시가 매도 전략 — **표시 전용 사본**(원천 `engine/nightClose.mjs::OVERNIGHT_KEY` · HB).
 * 손절선은 시가에 못 팔았을 때를 위한 것이고 하룻밤 급락을 막지 못한다. 익절·트레일링 없음.
 * ⛔ 판정 로직에 이 키를 쓰지 마라 — 표시만이다.
 */
export const OVERNIGHT_KEY = 'overnight-close'
export const OVERNIGHT_STOP_TEXT = '−10% 고정 · 밤사이 급락은 못 막음'
export const OVERNIGHT_TP_TEXT = '없음 · 다음 날 시가 매도'
export const OVERNIGHT_TRAIL_TEXT = '없음'

/** 손절·익절·트레일링 % 대신 고정 문구를 쓰는 전략(주도주 · 하락장 재눌림 · 투매일 반등 · 종가 매수)의 표시 문구. 해당 없으면 null. */
export function fixedLineTexts(key: string): { stop: string; tp: string; trail: string } | null {
  if (key === LEADER_L1_KEY) return { stop: LEADER_L1_STOP_TEXT, tp: LEADER_L1_TP_TEXT, trail: LEADER_L1_TRAIL_TEXT }
  if (key === OVERNIGHT_KEY) return { stop: OVERNIGHT_STOP_TEXT, tp: OVERNIGHT_TP_TEXT, trail: OVERNIGHT_TRAIL_TEXT }
  if (key === DOWNTREND_PANIC_REBOUND_KEY) {
    return {
      stop: DOWNTREND_PANIC_REBOUND_STOP_TEXT,
      tp: DOWNTREND_PANIC_REBOUND_TP_TEXT,
      trail: DOWNTREND_PANIC_REBOUND_TRAIL_TEXT,
    }
  }
  if (key === DOWNTREND_SECOND_PULLBACK_KEY) {
    return {
      stop: DOWNTREND_SECOND_PULLBACK_STOP_TEXT,
      tp: DOWNTREND_SECOND_PULLBACK_TP_TEXT,
      trail: DOWNTREND_SECOND_PULLBACK_TRAIL_TEXT,
    }
  }
  return null
}

export type DowntrendState = 'on' | 'off' | 'none' | null

/**
 * 하락장 켜짐/꺼짐/모름 판정 (`CN-4` R12-5) — 운용 원칙 카드 2벌 · GUI C-3 확인 대화 · 전략 탭이 같은 식을 쓴다.
 * 식 = *매핑 ∩ (행 `allowed_regimes` 에 DOWNTREND ∧ `active !== false`)* (엔진 `resolveActiveStrategies` AND 와 같다).
 *
 *  - `null`(모름): 매핑이 배열이 아니거나(부재 · 원격 `null` · v32 미만 · 손상) 전략 목록을 모른다.
 *  - `none`: 전략 행 중 허용 국면에 DOWNTREND 가 든 행이 하나도 없다.
 *  - `off`: 매핑이 `[]` 이거나 통과 원소가 0 — **정상 opt-out 이다**(경고 아님).
 *  - `on`: 통과 원소 ≥ 1 · `mapped` 는 매핑 순서(= 우선순위).
 *
 * ⛔ 키 리터럴 비교 금지 · ⛔ 모름을 꺼짐으로 접지 마라 · ⛔ `active` 만으로 판정하지 마라(원천은 매핑).
 */
export function downtrendMappingOf<
  T extends { strategy_key: string; allowed_regimes?: readonly string[] | null; active?: boolean | null },
>(rawKeys: unknown, strategies: readonly T[] | null | undefined): { state: DowntrendState; mapped: T[] } {
  if (!Array.isArray(rawKeys) || !strategies) return { state: null, mapped: [] }
  const isDt = (s: T) => (s.allowed_regimes ?? []).includes('DOWNTREND')
  if (!strategies.some(isDt)) return { state: 'none', mapped: [] }
  const byKey = new Map(strategies.map((s) => [s.strategy_key, s]))
  const mapped: T[] = []
  for (const k of rawKeys) {
    const s = byKey.get(String(k))
    if (s && isDt(s) && s.active !== false && !mapped.includes(s)) mapped.push(s)
  }
  return { state: mapped.length > 0 ? 'on' : 'off', mapped }
}

/**
 * 설정값의 부호 표기 — 양수에 `+` 를 붙인다(익절 `+6%`).
 *
 * ★ **반올림하지 않는다.** `toFixed(1)` 로 접으면 트레일링 `1.875%` 가 `1.9%` 로, 손절
 *   `-2.75%` 가 `-2.8%` 로 보인다 — 리스크 파라미터를 화면이 실제와 다르게 말하는 것이고,
 *   GUI 전략 편집칸(`String(값)`)과 대조도 되지 않는다. 있는 그대로 쓴다.
 */
export function signedPct(v: number): string {
  return v > 0 ? `+${v}%` : `${v}%`
}
