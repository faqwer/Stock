/**
 * 누적 손익 곡선의 좌표 계산 — 순수 함수(§1.6 ③).
 *
 * **컴포넌트에서 뗀 이유는 검증이다.** SVG 는 y 가 아래로 증가해서 부호를 뒤집어야 하는데,
 * 그 반전을 틀리면 **번 것이 잃은 것처럼 그려진다.** `fills` 가 0건인 동안에는 화면으로
 * 확인할 방법이 없으므로 회귀 테스트가 대신 잡는다(`scripts/test-track-record.mjs` J 그룹).
 */

import type { CumulativePoint, MddRange } from './trackRecord'

/** 고정 viewBox. 컨테이너 폭은 `preserveAspectRatio="none"` 이 맞춘다. */
export const VB_W = 600
export const VB_H = 200
/** 위아래 여백 — 곡선이 테두리에 닿으면 선이 잘려 보인다. */
export const PAD = 12

export interface CurvePoint {
  x: number
  y: number
}

export interface CurveGeometry {
  points: CurvePoint[]
  /** 본전선(누적 0)의 y. 항상 그린다 — 없으면 이익 구간인지 손실 구간인지 못 읽는다. */
  zeroY: number
  /** MDD 고점. `peakIndex < 0` 이면 원점이라 곡선 위가 아니라 본전선 위에 놓는다. */
  peak: CurvePoint | null
  trough: CurvePoint | null
  /** 점이 하나뿐이거나 모든 체결이 같은 시각이면 선을 그릴 수 없다. */
  single: boolean
}

/**
 * 누적 곡선을 viewBox 좌표로 옮긴다.
 *
 * **x 는 시간 비례다**(체결 순번이 아니라). 거래가 없던 기간이 넓게 벌어지는 것 자체가
 * 정보다 — 순번으로 등간격 배치하면 한 달 쉰 구간과 하루 두 건이 같은 간격으로 보인다.
 *
 * **y 범위에 0 을 항상 포함한다.** 전 구간이 이익이어도 본전선이 바닥에 보여야 "얼마나
 * 위에 있는지" 가 읽힌다.
 */
export function curveGeometry(curve: CumulativePoint[], mddRange: MddRange | null): CurveGeometry {
  if (curve.length === 0) {
    return { points: [], zeroY: VB_H / 2, peak: null, trough: null, single: false }
  }

  const times = curve.map((p) => new Date(p.filledAt).getTime())
  const values = curve.map((p) => p.cumPnl)

  const minX = Math.min(...times)
  const maxX = Math.max(...times)
  const minY = Math.min(0, ...values)
  const maxY = Math.max(0, ...values)

  const spanX = maxX - minX
  const spanY = maxY - minY
  const single = curve.length === 1 || spanX === 0

  const px = (t: number) => (single ? VB_W / 2 : PAD + ((t - minX) / spanX) * (VB_W - PAD * 2))
  // ★ 여기서 부호가 뒤집힌다. 값이 클수록 y 는 작아야(위로) 한다.
  const py = (v: number) =>
    spanY === 0 ? VB_H / 2 : VB_H - PAD - ((v - minY) / spanY) * (VB_H - PAD * 2)

  const points = curve.map((p, i) => ({ x: px(times[i]), y: py(p.cumPnl) }))
  const zeroY = py(0)

  const peak =
    mddRange == null
      ? null
      : mddRange.peakIndex < 0
        ? { x: px(minX), y: zeroY }
        : points[mddRange.peakIndex]
  const trough = mddRange == null ? null : points[mddRange.troughIndex]

  return { points, zeroY, peak, trough, single }
}

/** `<polyline points>` 속성 문자열. */
export function toPolylinePoints(points: CurvePoint[]): string {
  return points.map((p) => `${round(p.x)},${round(p.y)}`).join(' ')
}

/** 소수점이 길어지면 DOM 속성만 커진다 — 서브픽셀 정밀도는 필요 없다. */
function round(v: number): number {
  return Math.round(v * 100) / 100
}
