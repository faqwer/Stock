/**
 * 캔들 차트 좌표 계산 — 순수 함수(스펙 §1.6 · §2 불변식 8).
 *
 * **GUI 사본 (T-1d 세션 3 · §1.8 A안).**
 * 원본: `frontend/src/lib/candleGeometry.ts`. import 경로만 GUI 트리에 맞게 바꿨다.
 * 로직은 100% 동일 — `scripts/test-candle-geometry.mjs` 가 두 사본을 같은 케이스로 태운다.
 *
 * **컴포넌트에서 뗀 이유는 검증이다.** SVG 는 y 가 아래로 증가해서 고가가 화면 아래에
 * 내려오는 반전이 생기고, 손절선이 y축 범위 밖으로 잘리는 문제를 테스트가 잡는다.
 * (`scripts/test-candle-geometry.mjs`)
 *
 * **이평선은 표시 구간 밖의 봉으로 계산한다**(§2 불변식 3). 화면에 120봉을 보여줘도
 * 이평선 첫 점은 그 앞 119봉을 써야 정확하다 — 훅이 넘긴 candles 전체로 계산하고
 * displayCount 만큼만 그린다.
 */

import type { Candle } from '../types/candles'

/** 조회 limit 상수 — 훅과 컴포넌트가 공유한다. 매직 넘버 산재 금지(§7.4). */
export const CANDLE_LIMIT: Record<'D' | 'W' | 'M', number> = { D: 250, W: 100, M: 100 }

/** 이평선 기간 — period별로 지원하는 창 */
export const MA_WINDOWS: Record<'D' | 'W' | 'M', number[]> = {
  D: [5, 20, 60, 120],
  W: [5, 20, 60],
  M: [5, 20, 60],
}

/** 고정 viewBox */
export const CVB_W = 600
/** 가격 영역 75% + 거래량 영역 25% (§1.6) */
export const PRICE_H = 150
export const VOL_H = 50
export const CVB_H = PRICE_H + VOL_H

/** 위아래 여백 — 라인이 테두리에 닿으면 잘려 보인다 */
export const PAD = 6
/** 오른쪽 여백 — 손절/익절 라벨이 y축 밖에 붙는다 */
export const PAD_RIGHT = 60

/** 단일 캔들의 SVG 좌표 */
export interface CandleRect {
  /** 봉 인덱스(0 = 가장 오래된 것) */
  index: number
  /** 캔들 몸통: x·y·width·height (SVG 좌표) */
  bodyX: number
  bodyY: number
  bodyW: number
  bodyH: number
  /** 윗꼬리: x1·y1·x2·y2 */
  highX: number
  highY: number
  lowY: number
  /** 양봉이면 true */
  bullish: boolean
}

/** 거래량 막대 */
export interface VolumeBar {
  index: number
  x: number
  y: number
  w: number
  h: number
  bullish: boolean
}

/** 이평선 한 개 */
export interface MaLine {
  window: number
  /** 표시 구간(displayCount)에 해당하는 점들만. 계산은 전체 봉으로 했다. */
  points: Array<{ x: number; y: number }>
}

/** 손절·익절 수평선 */
export interface HLine {
  label: string
  y: number
  value: number
  kind: 'stop' | 'tp'
}

export interface CandleGeometry {
  candles: CandleRect[]
  volumes: VolumeBar[]
  maLines: MaLine[]
  hLines: HLine[]
  /** 표시 구간(displayCount)에서 고가의 y */
  priceTop: number
  /** 표시 구간(displayCount)에서 저가의 y */
  priceBottom: number
  /**
   * y축 실제 가격 범위. 손절/익절을 포함해 확장된 뒤의 값.
   * PriceGauge 에 axisMin/axisMax 로 넘겨 두 뷰가 같은 y축을 쓰게 한다.
   */
  axisMinPrice: number
  axisMaxPrice: number
  /** 봉이 0개거나 표시할 수 없는 상태 */
  empty: boolean
}

/**
 * 캔들 차트 좌표를 계산한다.
 *
 * @param candles  오래된 것부터 정렬된 봉 배열 (훅이 반환한 전체 — 이평선 계산에 쓴다)
 * @param displayCount  화면에 보일 봉 수 (<= candles.length)
 * @param period  D/W/M
 * @param stopLoss  손절선 가격(null이면 선 없음)
 * @param takeProfit1  익절선 1 가격
 * @param takeProfit2  익절선 2 가격
 */
export function candleGeometry(
  candles: Candle[],
  displayCount: number,
  period: 'D' | 'W' | 'M',
  stopLoss?: number | null,
  takeProfit1?: number | null,
  takeProfit2?: number | null,
): CandleGeometry {
  if (candles.length === 0) {
    return { candles: [], volumes: [], maLines: [], hLines: [], priceTop: 0, priceBottom: PRICE_H, axisMinPrice: 0, axisMaxPrice: 0, empty: true }
  }

  // 표시 구간 — candles 뒤쪽 displayCount개
  const show = candles.slice(Math.max(0, candles.length - displayCount))
  const n = show.length
  if (n === 0) {
    return { candles: [], volumes: [], maLines: [], hLines: [], priceTop: 0, priceBottom: PRICE_H, axisMinPrice: 0, axisMaxPrice: 0, empty: true }
  }

  // ── y 범위: 표시 구간 + 손절/익절선 포함(§2 불변식 5) ──────────────
  let minPrice = Math.min(...show.map((c) => c.low))
  let maxPrice = Math.max(...show.map((c) => c.high))

  if (stopLoss != null && stopLoss > 0) {
    minPrice = Math.min(minPrice, stopLoss)
    maxPrice = Math.max(maxPrice, stopLoss)
  }
  if (takeProfit1 != null && takeProfit1 > 0) {
    minPrice = Math.min(minPrice, takeProfit1)
    maxPrice = Math.max(maxPrice, takeProfit1)
  }
  if (takeProfit2 != null && takeProfit2 > 0) {
    minPrice = Math.min(minPrice, takeProfit2)
    maxPrice = Math.max(maxPrice, takeProfit2)
  }

  const priceSpan = maxPrice - minPrice || 1  // 0으로 나누기 방지

  /**
   * 가격 → SVG y 좌표 (★ SVG y는 아래로 증가 — 고가일수록 y가 작아야 한다)
   * 가격 영역: PAD ~ PRICE_H - PAD
   */
  const py = (price: number): number =>
    PAD + ((maxPrice - price) / priceSpan) * (PRICE_H - PAD * 2)

  // 봉 폭: 오른쪽 PAD_RIGHT는 라벨 공간. 봉 사이 갭 20%
  const slotW = (CVB_W - PAD_RIGHT) / n
  const bodyW = Math.max(1, slotW * 0.7)
  const cx = (i: number): number => i * slotW + slotW / 2  // 봉 중심 x

  // ── 캔들 좌표 ──────────────────────────────────────────────────────────
  const candleRects: CandleRect[] = show.map((c, i) => {
    const bullish = c.close >= c.open
    // 몸통: open↔close 중 낮은 쪽이 bodyY, 높은 쪽 - 낮은 쪽이 bodyH
    const bodyTop = py(Math.max(c.open, c.close))
    const bodyBot = py(Math.min(c.open, c.close))
    const bH = Math.max(1, bodyBot - bodyTop)  // 최소 1px — 도지봉

    return {
      index: i,
      bodyX: round(cx(i) - bodyW / 2),
      bodyY: round(bodyTop),
      bodyW: round(bodyW),
      bodyH: round(bH),
      highX: round(cx(i)),
      highY: round(py(c.high)),
      lowY: round(py(c.low)),
      bullish,
    }
  })

  // ── 거래량 좌표 ────────────────────────────────────────────────────────
  const maxVol = Math.max(...show.map((c) => c.volume)) || 1
  const volAreaTop = PRICE_H  // 거래량 영역은 PRICE_H 아래

  const volumeBars: VolumeBar[] = show.map((c, i) => {
    const barH = (c.volume / maxVol) * (VOL_H - PAD)
    return {
      index: i,
      x: round(cx(i) - bodyW / 2),
      y: round(volAreaTop + VOL_H - PAD - barH),
      w: round(bodyW),
      h: round(Math.max(1, barH)),
      bullish: c.close >= c.open,
    }
  })

  // ── 이평선 계산 (§2 불변식 2·3) ─────────────────────────────────────
  //
  // candles 전체로 계산하되, 좌표는 표시 구간에 해당하는 점만.
  // candles[0]이 가장 오래된 봉. show[i]는 candles[candles.length - n + i].
  const showStart = candles.length - n  // show[0]이 candles에서의 인덱스

  const windows = MA_WINDOWS[period]
  const maLines: MaLine[] = []

  for (const w of windows) {
    if (candles.length < w) {
      // **데이터 부족이면 빈 배열** — 범례에도 내지 않는다(§2 불변식 2)
      maLines.push({ window: w, points: [] })
      continue
    }

    const points: Array<{ x: number; y: number }> = []
    // 표시 구간 각 봉(j = show 인덱스)에서 SMA를 계산
    for (let j = 0; j < n; j++) {
      const ci = showStart + j  // candles 인덱스
      if (ci < w - 1) continue  // 아직 충분한 이전 봉이 없다

      let sum = 0
      for (let k = ci - w + 1; k <= ci; k++) {
        sum += candles[k].close
      }
      const smaVal = sum / w

      points.push({ x: round(cx(j)), y: round(py(smaVal)) })
    }

    maLines.push({ window: w, points })
  }

  // ── 수평선 ─────────────────────────────────────────────────────────────
  const hLines: HLine[] = []
  if (stopLoss != null && stopLoss > 0) {
    hLines.push({ label: `손절 ${fmtPrice(stopLoss)}`, y: round(py(stopLoss)), value: stopLoss, kind: 'stop' })
  }
  if (takeProfit1 != null && takeProfit1 > 0) {
    hLines.push({ label: `익절1 ${fmtPrice(takeProfit1)}`, y: round(py(takeProfit1)), value: takeProfit1, kind: 'tp' })
  }
  if (takeProfit2 != null && takeProfit2 > 0) {
    hLines.push({ label: `익절2 ${fmtPrice(takeProfit2)}`, y: round(py(takeProfit2)), value: takeProfit2, kind: 'tp' })
  }

  return {
    candles: candleRects,
    volumes: volumeBars,
    maLines,
    hLines,
    priceTop: round(py(maxPrice)),
    priceBottom: round(py(minPrice)),
    axisMinPrice: minPrice,
    axisMaxPrice: maxPrice,
    empty: false,
  }
}

/**
 * 단일 봉의 SMA를 계산한다.
 *
 * @param closes  close 배열(오래된 것부터)
 * @param endIdx  이 인덱스(포함)까지의 window개 평균
 * @param window  이평 기간
 * @returns  null = 데이터 부족
 */
export function sma(closes: number[], endIdx: number, window: number): number | null {
  if (endIdx < window - 1) return null
  let sum = 0
  for (let i = endIdx - window + 1; i <= endIdx; i++) sum += closes[i]
  return sum / window
}

/** 소수점 2자리 반올림 — DOM 속성 크기 절약 */
function round(v: number): number {
  return Math.round(v * 100) / 100
}

/** 가격 라벨: 천단위 콤마, 소수 없음 */
function fmtPrice(v: number): string {
  return new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 }).format(v)
}
