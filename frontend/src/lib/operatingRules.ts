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
  UPTREND: 'uptrend_strategy_key',
  SIDEWAYS: 'sideways_strategy_key',
  CORRECTION: 'correction_strategy_key',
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

  return REGIME_ORDER.map((regime) => {
    const column = MAPPING_COLUMN[regime]
    if (!column) {
      return { regime, body: { kind: 'no-entry' } as RuleBody, isActive: false, isDisabled: false }
    }

    const key = settings ? String(settings[column] ?? '') : ''
    if (!key) {
      return { regime, body: { kind: 'unmapped' } as RuleBody, isActive: false, isDisabled: false }
    }

    const strategy = byKey.get(key)
    const isActive = liveKey != null && liveKey === key
    if (!strategy) {
      return { regime, body: { kind: 'missing', key } as RuleBody, isActive, isDisabled: false }
    }

    return {
      regime,
      body: { kind: 'strategy', strategy } as RuleBody,
      isActive,
      isDisabled: !strategy.active,
    }
  })
}
