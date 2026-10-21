/**
 * 장중 트리거 해석기 (스펙 ⑤ §8.3 · S4) — **LW 계열 전용 · 순수 함수 · KIS 호출 0 · 상태 0.**
 *
 * 계획 파일은 불변이다. 데몬이 **메모리 상 후보 객체**에서 트리거를 다시 재는 자리이고,
 * 그 이유는 LW 의 목표가만 **당일 시가**에 의존해 계획 단계(08:30)에 실제 값이 없기 때문이다.
 * 2단계(09:03)는 시가를 알므로 `build-plan` 이 같은 함수로 미리 뺀다(`CT`) — 데몬 호출은 안전망.
 * 나머지 7전략은 `triggerFrom` 이 전일 캔들에서 확정하므로 여기서는 **아무것도 하지 않는다.**
 *
 * ⚠️ **시각 인자도 상태 인자도 없다** (G-D31b). `q.open` 은 하루 종일 불변이고 전일 레인지는
 *    캐시된 과거값이라 **LW 는 재기동에 면역**이다 — 같은 입력이면 언제 불러도 같은 출력이다.
 *    ⛔ **ORB 축을 되살리지 마라** — 허용 창·`orbState` Map·`orbFixedAt` 은 범위 밖이다
 *    (§2 비범위 1b · 2회차에 ORB 가 폐기됐다). 그 설계는 여기 상태를 요구하므로 게이트가 막는다.
 */

import { LW_K } from './strategyRules.mjs'
import { DOWNTREND_STRATEGY_KEY } from './state.mjs'

/** §7.2 변동성 돌파 LW. */
export const LW_STRATEGY_KEY = 'volatility-breakout-lw'

/**
 * 이 파일이 특별 취급하는 **LW 계열** 전략 — 계획 목표가가 같은 식(`strategyRules` 의 LW 추정식)이라
 * 장중 시가 기준 재산정도 같아야 한다(CN R8-3). 규칙 2~4 는 그대로다.
 * (배열 + `includes` 다 — `new Set` 은 G-D31b 무상태 게이트가 금지한다)
 */
export const LW_TRIGGER_KEYS = Object.freeze([LW_STRATEGY_KEY, DOWNTREND_STRATEGY_KEY])

/** 유한 양수인가. 문자열·`null`·0·NaN 은 전부 false — 조용한 변환을 만들지 않는다. */
const pos = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0

/**
 * 오늘의 **유효 진입 트리거**를 정한다.
 *
 * @param {object} candidate 계획 후보 (`entry.triggerPrice`·`entry.maxPrice`·`indicators`)
 * @param {object} quote 관심 루프가 **이미 받은** 시세 응답 — KIS 호출은 늘지 않는다
 * @param {string} strategyKey 진입 당시 전략 키
 * @returns {{ triggerPrice: number|undefined, skip: boolean, reason: string|null }}
 */
export function resolveIntradayTrigger(candidate, quote, strategyKey) {
  const planned = candidate?.entry?.triggerPrice

  // 규칙 1 — LW 계열이 아니면 no-op. `quote` 를 읽지 않는다(G-D25).
  if (!LW_TRIGGER_KEYS.includes(strategyKey)) {
    return { triggerPrice: planned, skip: false, reason: null }
  }

  // LW 라도 계획이 `BREAKOUT` 이 아니면 해석할 트리거가 없다 — 그대로 no-op 이다.
  // 룰 경로(`build-plan`)는 LW 를 항상 BREAKOUT 으로 내지만 LLM 경로는 `mode` 를 직접 쓴다.
  // 이 가드가 없으면 정상적인 `LW + LIMIT_ON_DIP` 후보가 아래 트리거 검사에서 통째로 제외된다.
  if (candidate?.entry?.mode !== 'BREAKOUT') {
    return { triggerPrice: planned, skip: false, reason: null }
  }

  // LW 는 `BREAKOUT` 이라 build-plan 이 `triggerPrice` 를 반드시 심는다(§8.2). 없다는 것은
  // 계획이 깨졌다는 뜻이고, 그때 `Math.max` 는 NaN 을 내 진입이 **조용히** 사라진다 —
  // 시끄럽게 건너뛴다.
  if (!pos(planned)) {
    return { triggerPrice: planned, skip: true, reason: 'LW 계획 트리거 없음 — 그날 제외' }
  }

  // 규칙 2 — 실제 목표가. `prevHigh`·`prevLow` 는 **계획에 실린 지표**에서 읽는다(장중 조회 0).
  const open = quote?.open
  const prevHigh = candidate?.indicators?.prevHigh
  const prevLow = candidate?.indicators?.prevLow
  if (!pos(open) || !pos(prevHigh) || !pos(prevLow)) {
    // 지어내지 않는다 — 셋 중 하나라도 모르면 그날 그 종목은 안 산다(§5.3 fail-closed).
    return { triggerPrice: planned, skip: true, reason: 'LW 목표가 산출 불가 — 그날 제외' }
  }
  const tReal = open + (prevHigh - prevLow) * LW_K

  // 규칙 3 — **올리기만 한다.** 내리면 `T_real` 에 닿지 않은, 즉 **돌파가 성립하지 않은**
  // 자리에서 진입 신호가 난다. 그것은 LW 가 아니다. 반대 방향(계획값이 실제보다 높음)은
  // 기회 손실이지 위험이 아니다.
  const triggerPrice = Math.max(planned, tReal)

  // 규칙 4 — F-2 데드락 회피. ⛔ **`maxPrice` 를 올려 맞추지 마라** — 그 값은 익절폭을 지키는
  // 장치다(검수 F-2). 트리거가 상한 위면 진입해도 `evaluateEntry` 의 상한에서 막히므로
  // 매 틱 헛돈다.
  const maxPrice = candidate?.entry?.maxPrice
  if (Number.isFinite(maxPrice) && triggerPrice > maxPrice) {
    return { triggerPrice, skip: true, reason: '유효 트리거가 maxPrice 초과 — 그날 제외' }
  }

  return { triggerPrice, skip: false, reason: null }
}
