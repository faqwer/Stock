/**
 * 호가 단위 산술 — `build-plan`(진입가 산정)과 `rollover-lines`(익일 재배치)가 함께 소비.
 * 경계값은 `test-gate`가 잠근다.
 *
 * 2023-01 KRX 개편 기준. 5만원 미만은 두 시장이 같고, **그 위가 갈린다**:
 *   공통      2천원 미만 1원 / 5천원 미만 5원 / 2만원 미만 10원 / 5만원 미만 50원
 *   KOSDAQ    5만원 이상 100원 (고정)
 *   KOSPI     20만원 미만 100원 / 50만원 미만 500원 / 50만원 이상 1,000원
 *
 * **호가에 맞지 않는 가격은 KIS가 주문을 거부한다.** 익절·손절이 지정가 매도라
 * (`risk.evaluateHolding` → `executor`가 `ORD_UNPR`로 그대로 전송) 비적합가를 쓰면
 * 익절 주문이 아예 나가지 않고 매도 실패 스트릭만 쌓인다.
 *
 * `market`을 모르면 **KOSPI 규칙**으로 접는다 — 500·1,000은 100의 배수라 KOSDAQ에서도
 * 유효한 가격이 나오지만, 그 반대(KOSDAQ 규칙을 KOSPI 고가주에 적용)는 거부된다.
 */
export function tickSize(price, market = 'KOSPI') {
  if (price < 2000) return 1
  if (price < 5000) return 5
  if (price < 20000) return 10
  if (price < 50000) return 50
  if (market === 'KOSDAQ') return 100
  if (price < 200000) return 100
  if (price < 500000) return 500
  return 1000
}

// 부동소수 오차 흡수용. 5000 × 1.06 이 5300.000000000001로 나오는 것을 5310으로 올리지 않는다.
const TICK_EPS = 1e-6

/** 손절선은 **내림**. 반대로 하면 체결이 안 된다. */
export function floorToTick(price, market) {
  const t = tickSize(price, market)
  return Math.floor(price / t + TICK_EPS) * t
}

/** 익절선은 **올림**. */
export function ceilToTick(price, market) {
  const t = tickSize(price, market)
  return Math.ceil(price / t - TICK_EPS) * t
}
