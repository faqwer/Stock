/**
 * 가격 sanity check (§9.4) — 전일종가 대비 ±30% 밖이면 이상치. ±30% 판정의 **유일한 소유자**다.
 *
 * ⛔ 이 모듈에 import 를 더하지 마라 — 말단(leaf)이어야 한다. `engine/summary.mjs`(GUI main 이 창을 띄우기
 * 전에 동적 import 한다)가 이걸 쓰는데, 여기서 state.mjs→paths.mjs 가 끌려오면 `STOCK_ROOT` 불량 하나가
 * GUI 기동 실패(= 데몬을 켜는 유일한 경로 상실)가 된다(BR-2 리뷰). 기존 소비자는 `risk.mjs` 의 re-export 로 쓴다.
 */
export function priceIsSane(price, previousClose) {
  if (!Number.isFinite(price) || !Number.isFinite(previousClose) || previousClose <= 0) return false
  const change = Math.abs(price - previousClose) / previousClose
  return change <= 0.30
}
