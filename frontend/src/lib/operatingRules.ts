import type { RegimeKind, Settings, Strategy } from './types'

/**
 * 운용 원칙 카드의 행 조립 — **순수 함수**(T-2 스펙 §5).
 *
 * ★ **활성 전략을 유도하지 않는다**(§2). 국면 × 매핑으로 활성 키를 계산하면
 *   `engine/state.mjs:resolveActiveStrategy` 의 사본이 웹에 생겨 이중 진실이 된다.
 *   여기서 받는 `activeKey` 는 **데몬 하트비트가 실어 보낸 값** 하나뿐이고, 이 함수는
 *   그것과 매핑 키가 같은지만 본다.
 *
 * ★ **없는 것을 지어내지 않는다.** 매핑 컬럼이 비었으면 `unmapped`, 매핑된 키가
 *   `strategies` 에 없으면 `missing` — 둘 다 화면이 그대로 말한다. 데몬도 같은 상태에서
 *   경고를 남기고 `paramsFor()` fallback 으로 떨어진다(`state.mjs:147`·`:152`).
 */

/**
 * 국면 4종의 표시 순서. **DOWNTREND 가 마지막이자 반드시 포함된다** — `settings` 에 컬럼이
 * 없다는 이유로 빠지면 화면이 "하락장에는 무슨 일이 일어나는가"에 답하지 않는다.
 */
const REGIME_ORDER: readonly RegimeKind[] = ['UPTREND', 'SIDEWAYS', 'CORRECTION', 'DOWNTREND']

/** `settings` 의 국면별 매핑 컬럼 이름. `engine/state.mjs:MAPPING_COLUMN` 과 정합. */
const MAPPING_COLUMN: Partial<Record<RegimeKind, keyof Settings>> = {
  UPTREND: 'uptrend_strategy_keys',
  SIDEWAYS: 'sideways_strategy_keys',
  CORRECTION: 'correction_strategy_keys',
}

export type RuleBody =
  /** 정상 — 파라미터를 편다. */
  | { kind: 'strategy'; strategy: Strategy }
  /** 매핑은 있는데 그 키의 전략 행이 없다(사용자가 지웠거나 파일이 갈라졌다). */
  | { kind: 'missing'; key: string }
  /** 매핑 컬럼이 비어 있다. */
  | { kind: 'unmapped' }
  /** DOWNTREND — 매핑 컬럼 자체가 없다(v6 C-3). 신규 진입 금지. */
  | { kind: 'no-entry' }

export interface RuleRow {
  regime: RegimeKind
  body: RuleBody
  /**
   * 데몬이 지금 이 전략을 쓰고 있다. **하트비트가 stale 이면 항상 false** —
   * 낡은 값으로 "지금"을 말하지 않는다(`StatusBar` 의 `RunningBadge` 규약).
   *
   * 두 국면이 같은 전략을 가리키면 두 행 모두 true 다. 배지 문구를 "지금 이 국면"이
   * 아니라 "지금 사용 중"으로 두는 이유다 — 어느 쪽이든 거짓이 아니다.
   */
  isActive: boolean
  /** 매핑된 전략이 `active=false` 다. 사실만 표기하고 "안 돌아간다"고 쓰지 않는다(§4-3). */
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
}

export function buildRuleRows(
  settings: Settings | null,
  strategies: Strategy[] | null,
  activeKey: string | null,
  stale: boolean,
): RuleRow[] {
  const byKey = new Map((strategies ?? []).map((s) => [s.strategy_key, s]))
  // stale 하트비트의 키로는 아무 행도 강조하지 않는다.
  const liveKey = stale ? null : activeKey

  return REGIME_ORDER.flatMap((regime): RuleRow[] => {
    const column = MAPPING_COLUMN[regime]
    if (!column) {
      return [row(regime, `${regime}:no-entry`, { kind: 'no-entry' }, false, false, false)]
    }

    // ★ `Z-1` — **배열 순서 그대로** 펼친다. 순서가 곧 우선순위다(④ §5.2).
    //   ⛔ 정렬·중복 제거·재배치 금지 · ⛔ 단수 키로 폴백하지 마라(그 폴백이 이 스펙이
    //   없애는 거짓말이다 — 단수 키의 소유자는 출하 기본값이지 사용자의 선택이 아니다).
    const raw = settings ? settings[column] : null
    const keys = Array.isArray(raw) ? raw.map(String).filter((k) => k !== '') : []
    if (keys.length === 0) {
      return [row(regime, `${regime}:unmapped`, { kind: 'unmapped' }, false, false, false)]
    }

    // ★ `isActive` 는 **국면 단위** 판정이고 그 국면의 모든 행에 같은 값이 실린다.
    //   하트비트는 목록의 첫 전략 하나만 싣지만(`daemon.mjs` ④ §9), `includes` 로 보면
    //   **같은 값으로 참인 문장**이 된다 — "데몬이 지금 이 국면의 목록으로 매매 중".
    //   하트비트가 `settings` 보다 먼저 드레인돼 일시적으로 어긋나면 false = 강조가 빠진다
    //   (낡은 값으로 "지금" 을 말하지 않는다 · 기존 안전 방향과 같다).
    const isActive = liveKey != null && keys.includes(liveKey)

    return keys.map((key) => {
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
    })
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
  return { regime, rowKey, body, isActive, isDisabled, isExcluded }
}
