import type { Signal } from './types'

/**
 * 신호 레이더 집계 — **순수 함수**(T-3 스펙 §5 · S3).
 *
 * ★ **수익률은 저장값이 아니라 여기서 계산한다**(§2-3). `captured_price` 와
 *   `horizon_close` 두 관측값이 원천이고, 파생값을 DB 에 넣으면 갱신 누락 시 화면이
 *   거짓말을 한다(`watchlist` 등락률을 저장하지 않는 것과 같은 규약).
 *
 * ★ **이 카드가 답하려는 질문은 "사지 않은 후보가 어땠나" 다.** 그래서 전체 평균과
 *   **미진입 평균을 따로 낸다** — 산 종목의 성과는 이미 전략 성과(T-1)가 보여준다.
 *
 * ★ **모르는 값을 0으로 접지 않는다.** 채점 전(`tracking`)·채점 실패(`failed`)·
 *   `entered` 판정 불가(null)는 각각 집계에서 **빠진다**. 분모에 넣으면 승률이 조용히
 *   낮아지고, 0%로 넣으면 평균이 0 쪽으로 끌린다.
 */

/** 채점이 끝나 수익률을 낼 수 있는 신호인가. */
export function isScored(s: Signal): boolean {
  return s.tracking_status === 'done' && s.horizon_close != null && s.captured_price > 0
}

/**
 * 포착가 대비 20거래일 종가 수익률(%). 채점 전이거나 값이 없으면 null.
 *
 * **종가 기준이다**(§6). 구간 고가로 계산하면 장중 고점에 팔 수 있었다는 가정이 들어가는데,
 * 그건 관측이 아니라 희망이다. 고가·저가는 `hit_stop`·`hit_target` 판정에만 쓴다.
 */
export function returnPct(s: Signal): number | null {
  if (!isScored(s)) return null
  return ((s.horizon_close as number) / s.captured_price - 1) * 100
}

export interface RadarSummary {
  total: number
  tracking: number
  scored: number
  failed: number
  /** 채점된 신호의 평균 수익률(%). 채점된 게 없으면 null. */
  avgReturnPct: number | null
  /** ★ 진입하지 않은 신호만의 평균 — 이 카드의 핵심 숫자다. */
  avgReturnNotEntered: number | null
  /** 미진입 표본 수. 평균이 몇 건에서 나온 값인지 화면이 함께 보여야 한다. */
  notEnteredCount: number
  /** 채점된 신호 중 수익률 > 0 의 비율(%). */
  winRate: number | null
  /** 구간 저가가 손절선을 뚫은 비율(%). 판정 불가(기준선 없음)는 분모에서 빠진다. */
  hitStopRate: number | null
  /** 구간 고가가 1차 익절선에 닿은 비율(%). */
  hitTargetRate: number | null
}

const avg = (xs: number[]): number | null =>
  xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length

/** 참/거짓이 확정된 것만 세어 비율을 낸다. null(판정 불가)은 분모에서 뺀다. */
function rateOf(values: Array<boolean | null>): number | null {
  const decided = values.filter((v): v is boolean => v != null)
  if (decided.length === 0) return null
  return (decided.filter(Boolean).length / decided.length) * 100
}

export function summarize(signals: Signal[]): RadarSummary {
  const list = signals ?? []
  const scored = list.filter(isScored)
  const returns = scored.map(returnPct).filter((v): v is number => v != null)
  // ★ `entered === false` 만 미진입이다. null(판정 불가)을 여기 넣으면 산 종목이 섞인다.
  const notEntered = scored.filter((s) => s.entered === false)

  return {
    total: list.length,
    tracking: list.filter((s) => s.tracking_status === 'tracking').length,
    scored: scored.length,
    failed: list.filter((s) => s.tracking_status === 'failed').length,
    avgReturnPct: avg(returns),
    avgReturnNotEntered: avg(notEntered.map(returnPct).filter((v): v is number => v != null)),
    notEnteredCount: notEntered.length,
    winRate: returns.length === 0 ? null : (returns.filter((r) => r > 0).length / returns.length) * 100,
    hitStopRate: rateOf(scored.map((s) => s.hit_stop)),
    hitTargetRate: rateOf(scored.map((s) => s.hit_target)),
  }
}

/**
 * 표시 순서 — **포착일 최신순**, 같은 날이면 티커순.
 *
 * 추적 중인 것을 위로 올리지 않는다. 사용자가 보는 축은 "언제 포착했나" 이고,
 * 상태는 행 안의 배지가 말한다 — 두 축으로 정렬하면 같은 날 신호가 흩어진다.
 */
export function sortSignals(signals: Signal[]): Signal[] {
  return [...(signals ?? [])].sort((a, b) => {
    if (a.capture_date !== b.capture_date) return a.capture_date < b.capture_date ? 1 : -1
    return a.ticker.localeCompare(b.ticker)
  })
}
