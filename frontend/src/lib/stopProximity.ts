/**
 * 손절선 근접 판정(현재가 대비 손절선까지 거리 %) — 상세 배너·보유 목록 칩·U5 전이 강조가 같은 판정을 쓴다.
 * 두 트리(frontend/src/lib · gui/renderer/src/shared/lib)가 바이트 동일한 복제본이다(G-AT6 ⓐ).
 * 표시 전용이다 — 매매 판정(데몬 `engine/risk.mjs`)과 무관하고 그쪽을 대신하지 않는다.
 */
export const NEAR_STOP_PCT = 2

/** (현재가 − 손절선) / 현재가 × 100. 손절선·현재가를 모르면 null(지어내지 않는다). */
export function stopProximityPct(p: { stop_loss: number | null; last_price: number | null; capital_bucket?: string | null }): number | null {
  // 월간 보유는 손절 예외라 배포 전 옛 손절선이 남아 있어도 근접을 말하지 않는다(데몬이 그 선으로 팔지 않는다 · DN-3 C-3).
  return !isStopLossExempt(p) && p.stop_loss != null && p.last_price != null && p.last_price > 0
    ? ((p.last_price - p.stop_loss) / p.last_price) * 100
    : null
}

/** 손절선 위 2% 이내. 이미 손절선 아래(음수)는 근접이 아니라 발동 영역이라 제외한다(옛 판정 그대로). */
export function isNearStopLoss(p: { stop_loss: number | null; last_price: number | null; capital_bucket?: string | null }): boolean {
  const d = stopProximityPct(p)
  return d != null && d >= 0 && d <= NEAR_STOP_PCT
}

/**
 * 손절선이 **없어야 정상**인 보유인가 — 월간 보유(`capital_bucket === 'core'`)만 참이다(DN-3 C-3 · 운영규칙 2 의 월간 보유 예외).
 * ⚠️ EU ② 로 엔진의 손절 예외는 삭제됐다(잔여 코어도 무감시 경보·F 대상) — 이 표시 예외는 ③ 에서 지운다(잔여 코어 0 확인 뒤). `capital_bucket` 을 모르면(v15 미만 원격·옛 행)
 * 단기 매매로 본다 — "손절선 없음" 경고를 지우는 쪽으로 접지 않는다.
 */
export function isStopLossExempt(p: { capital_bucket?: string | null }): boolean {
  return p.capital_bucket === 'core'
}

/** 경고할 손절 공백 — 손절선이 비었고 월간 보유가 아니다(목록 칩·상세 배너·현황 개수가 같은 판정을 쓴다). */
export function isStopLossMissing(p: { stop_loss: number | null; capital_bucket?: string | null }): boolean {
  return p.stop_loss == null && !isStopLossExempt(p)
}
