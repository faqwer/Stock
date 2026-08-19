import type { CumulativePoint, MddRange } from '../lib/trackRecord'
import { curveGeometry, toPolylinePoints, VB_H, VB_W } from '../lib/chartGeometry'
import { krwSigned } from '../lib/format'
import { kstDate } from '../lib/trackRecord'
import styles from './TrackRecordCard.module.css'

/**
 * 누적 손익 곡선 — SVG `<polyline>` 하나(§1.6 ③).
 *
 * **차트 라이브러리를 넣지 않는다.** 점이 수십~수백 개인 단순 라인이라 폴리라인 하나로 끝난다.
 * `lightweight-charts` 는 후보 P(시세 차트) 몫이지 여기 몫이 아니다.
 *
 * **좌표계**: 고정 viewBox + `preserveAspectRatio="none"` 으로 컨테이너를 채운다. 선 두께는
 * `vector-effect="non-scaling-stroke"` 가 지켜 주고, 마커 원은 가로세로 스케일 차만큼
 * 타원이 되는데 슬롯 높이가 고정(140/200px)이라 **폭이 넓을수록 커진다**(900px 폭이면 1.5배).
 * ResizeObserver 를 들이기 전에 실기기에서 눈에 띄는지 먼저 본다.
 *
 * 좌표 계산은 `lib/chartGeometry.ts` 가 소유한다(테스트 대상 · SVG 의 y 반전을 틀리면
 * 번 것이 잃은 것처럼 그려진다).
 */
export function TrackRecordChart({
  curve,
  mddRange,
  mddKrw,
}: {
  curve: CumulativePoint[]
  mddRange: MddRange | null
  mddKrw: number | null
}) {
  const { points, zeroY, peak, trough, single } = curveGeometry(curve, mddRange)
  if (points.length === 0) return null

  const last = curve[curve.length - 1].cumPnl
  const strokeClass = last >= 0 ? styles.curveUp : styles.curveDown

  // 곡선 자체는 스크린리더가 읽을 수 없다 — 요약을 문장으로 준다.
  const label =
    `누적 손익 곡선. ${kstDate(curve[0].filledAt) ?? ''}부터 ${curve.length}건, ` +
    `최종 ${krwSigned(last)}` +
    (mddKrw != null && mddKrw < 0 ? `, 최대 낙폭 ${krwSigned(mddKrw)}` : '')

  return (
    <svg
      className={styles.chart}
      viewBox={`0 0 ${VB_W} ${VB_H}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
    >
      <line
        className={styles.zeroLine}
        x1={0}
        y1={zeroY}
        x2={VB_W}
        y2={zeroY}
        vectorEffect="non-scaling-stroke"
      />

      {/* 고점 → 저점 보조선. 최대 낙폭이 "얼마나 밀렸나" 를 눈으로 잇는다. */}
      {peak && trough && (
        <line
          className={styles.mddLine}
          x1={peak.x}
          y1={peak.y}
          x2={trough.x}
          y2={trough.y}
          vectorEffect="non-scaling-stroke"
        />
      )}

      {single ? (
        /* 점 1개이거나 모든 체결이 같은 시각이라 선을 그릴 수 없다. **마지막 점**을 찍는다 —
           첫 점을 찍으면 같은 시각 체결이 여러 건일 때 최종 누적이 화면에서 사라진다. */
        <circle
          className={styles.pointOnly}
          cx={points[points.length - 1].x}
          cy={points[points.length - 1].y}
          r={4}
        />
      ) : (
        <polyline
          className={`${styles.curve} ${strokeClass}`}
          points={toPolylinePoints(points)}
          vectorEffect="non-scaling-stroke"
        />
      )}

      {peak && <circle className={styles.markerPeak} cx={peak.x} cy={peak.y} r={4} />}
      {trough && <circle className={styles.markerTrough} cx={trough.x} cy={trough.y} r={4} />}
    </svg>
  )
}
