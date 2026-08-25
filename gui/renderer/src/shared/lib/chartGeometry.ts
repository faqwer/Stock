/**
 * **GUI 판 — 웹 `frontend/src/lib/` 의 복제다.** 두 트리는 코드를 공유하지 않는다
 * (STATUS 트리별 역할). 로직이 갈라지면 같은 체결을 두 화면이 다르게 집계한다 —
 * 한쪽을 고치면 다른 쪽도 고친다.
 *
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

/** 축 눈금 하나. `pos` 는 viewBox 좌표. */
export interface AxisTick {
  pos: number
  value: number
  label: string
}

export interface CurveGeometry {
  points: CurvePoint[]
  /**
   * y축 눈금 — **최대·0·최소 셋뿐**(§1.5). 더 넣으면 모바일 140px 높이에서 라벨이 겹친다.
   * 최대·최소가 0 과 같으면 그 항목은 빠진다(같은 자리에 두 라벨이 겹치지 않게).
   */
  yTicks: AxisTick[]
  /** x축 눈금 — 첫·마지막 체결일(KST). 가운데는 넣지 않는다(시간 비례라 특별한 날이 아니다). */
  xTicks: AxisTick[]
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
    return { points: [], yTicks: [], xTicks: [], zeroY: VB_H / 2, peak: null, trough: null, single: false }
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

  // 최대·최소가 0 과 겹치면 라벨이 한자리에 포개진다 — 그때는 0 만 남긴다.
  const yTicks: AxisTick[] = []
  if (maxY > 0) yTicks.push({ pos: py(maxY), value: maxY, label: krwShort(maxY) })
  yTicks.push({ pos: zeroY, value: 0, label: '0' })
  if (minY < 0) yTicks.push({ pos: py(minY), value: minY, label: krwShort(minY) })

  const xTicks: AxisTick[] = single
    ? [{ pos: points[0].x, value: times[0], label: mmdd(curve[0].filledAt) }]
    : [
        { pos: points[0].x, value: minX, label: mmdd(curve[0].filledAt) },
        {
          pos: points[points.length - 1].x,
          value: maxX,
          label: mmdd(curve[curve.length - 1].filledAt),
        },
      ]

  return { points, yTicks, xTicks, zeroY, peak, trough, single }
}

/**
 * 커서의 viewBox x → **가장 가까운 데이터 점의 인덱스**(§2 불변식 7).
 *
 * 선분 위 임의 지점의 보간값을 쓰지 않는다 — 곡선은 체결 시점에만 값이 있고 그 사이는
 * 선분일 뿐이라, 보간하면 **없는 거래를 있는 것처럼** 보여준다.
 * 양 끝을 넘어가면 첫/마지막 점으로 붙는다.
 */
export function nearestIndex(points: CurvePoint[], x: number): number | null {
  if (points.length === 0) return null
  let best = 0
  let bestDist = Infinity
  for (let i = 0; i < points.length; i++) {
    const d = Math.abs(points[i].x - x)
    // **동률이면 뒤쪽을 고른다.** 같은 시각 체결이 여러 건이면 x 가 같은데, 화면은
    // 그 자리에 마지막 점을 그린다(누적의 최종값). 앞쪽을 고르면 원과 툴팁이 어긋난다.
    if (d <= bestDist) {
      bestDist = d
      best = i
    }
  }
  return best
}

/** 축 라벨용 축약 — `+1.2M`·`-340K`. 전체 자릿수를 쓰면 140px 높이에서 라벨이 곡선을 덮는다. */
function krwShort(v: number): string {
  const sign = v > 0 ? '+' : v < 0 ? '−' : ''
  const a = Math.abs(v)
  if (a >= 1_000_000) return `${sign}${(a / 1_000_000).toFixed(a >= 10_000_000 ? 0 : 1)}M`
  if (a >= 1_000) {
    const k = a / 1_000
    return `${sign}${k >= 10 ? Math.round(k) : k.toFixed(1)}K`
  }
  return `${sign}${a}`
}

/** KST `MM-DD`. */
function mmdd(iso: string): string {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(iso))
  return d.slice(5)
}

/** `<polyline points>` 속성 문자열. */
export function toPolylinePoints(points: CurvePoint[]): string {
  return points.map((p) => `${round(p.x)},${round(p.y)}`).join(' ')
}

/** 소수점이 길어지면 DOM 속성만 커진다 — 서브픽셀 정밀도는 필요 없다. */
function round(v: number): number {
  return Math.round(v * 100) / 100
}
