/**
 * 손절선 근접 판정(현재가 대비 손절선까지 거리 %) — 상세 배너·보유 목록 칩·U5 전이 강조가 같은 판정을 쓴다.
 * 두 트리(frontend/src/lib · gui/renderer/src/shared/lib)가 바이트 동일한 복제본이다(G-AT6 ⓐ).
 * 표시 전용이다 — 매매 판정(데몬 `engine/risk.mjs`)과 무관하고 그쪽을 대신하지 않는다.
 * **손절 예외는 없다**(EU ③ — 옛 월간 보유 예외 `isStopLossExempt` 삭제 · 잔여 코어도 손절선이 없으면 경고가 맞다).
 */
export const NEAR_STOP_PCT = 2

/** (현재가 − 손절선) / 현재가 × 100. 손절선·현재가를 모르면 null(지어내지 않는다). */
export function stopProximityPct(p: { stop_loss: number | null; last_price: number | null }): number | null {
  return p.stop_loss != null && p.last_price != null && p.last_price > 0
    ? ((p.last_price - p.stop_loss) / p.last_price) * 100
    : null
}

/** 손절선 위 2% 이내. 이미 손절선 아래(음수)는 근접이 아니라 발동 영역이라 제외한다(옛 판정 그대로). */
export function isNearStopLoss(p: { stop_loss: number | null; last_price: number | null }): boolean {
  const d = stopProximityPct(p)
  return d != null && d >= 0 && d <= NEAR_STOP_PCT
}

/** 경고할 손절 공백 — 손절선이 비었다(예외 없음 · 목록 칩·상세 배너·현황 개수가 같은 판정을 쓴다). */
export function isStopLossMissing(p: { stop_loss: number | null }): boolean {
  return p.stop_loss == null
}
