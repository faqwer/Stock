import { useEffect, useState } from 'react'
import type { CumulativePoint, MddRange } from '../lib/trackRecord'
import { curveGeometry, nearestIndex, toPolylinePoints, VB_H, VB_W } from '../lib/chartGeometry'
import { chartDrawEnabled, useChartReveal, REVEAL_PAD } from '../lib/useChartReveal'
import { krwSigned } from '../lib/format'
import { kstDate } from '../lib/trackRecord'
import panels from './panels.module.css'
import styles from './TrackRecordCard.module.css'

/**
 * 누적 손익 곡선 — SVG `<polyline>` 하나 + 축 + 십자선 툴팁(T-1 §1.6 ③ · T-1b §1.5~1.6).
 *
 * **차트 라이브러리를 넣지 않는다.** 점이 수십~수백 개인 단순 라인이라 폴리라인 하나로 끝난다.
 * `lightweight-charts` 는 후보 P(시세 차트) 몫이지 여기 몫이 아니다.
 *
 * **축 라벨은 SVG 밖 HTML 이다**(T-1b §2 불변식 6). SVG 는 `preserveAspectRatio="none"` 으로
 * 늘어나므로 안에 넣은 `<text>` 는 가로로 찌그러진다. 십자선도 같은 이유로 HTML 이다.
 *
 * **십자선은 데이터 점에 스냅한다**(불변식 7). 선분 위 임의 지점의 보간값을 보여주면
 * **없는 거래를 있는 것처럼** 만든다.
 *
 * **위치는 % 로 계산한다.** viewBox 좌표를 `x / 600 * 100%` 로 옮기면 컨테이너 폭을 몰라도
 * 정확하다 — `ResizeObserver` 를 들이지 않는다.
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
  const { points, yTicks, xTicks, zeroY, peak, trough, single } = curveGeometry(curve, mddRange)
  const [hover, setHover] = useState<number | null>(null)

  // 데이터가 바뀌면(전략 전환·폴링) 이전 선택을 버린다 — 포인터를 안 움직이면
  // 다른 체결의 값이 그대로 남는다.
  useEffect(() => setHover(null), [curve])

  // 차트 그리기(AT-4): 마운트당 1회(탭 진입마다) · 폴링 갱신은 재마운트가 아니라 재생 0. 점 1개·빈 곡선은 제외.
  const reveal = useChartReveal('mount', points.length > 0 && !single, VB_W)
  const draw = chartDrawEnabled() && !single

  if (points.length === 0) return null

  const last = curve[curve.length - 1].cumPnl
  const strokeClass = last >= 0 ? styles.curveUp : styles.curveDown

  /** 커서 x → 가장 가까운 체결. 이벤트 시점에 한 번 재는 것이라 ResizeObserver 가 아니다. */
  const track = (clientX: number, el: HTMLElement) => {
    const rect = el.getBoundingClientRect()
    if (rect.width === 0 || reveal.revealingRef.current) return // 그리는 중에는 값을 읽지 않는다
    setHover(nearestIndex(points, ((clientX - rect.left) / rect.width) * VB_W))
  }

  const active = hover != null && hover < points.length ? hover : null
  const ap = active != null ? points[active] : null
  const ac = active != null ? curve[active] : null
  // 오른쪽 끝에서는 툴팁이 화면 밖으로 나간다 — 방향을 뒤집는다.
  const flip = ap != null && ap.x > VB_W * 0.6

  const label =
    `누적 손익 곡선. ${kstDate(curve[0].filledAt) ?? ''}부터 ${curve.length}건, ` +
    `최종 ${krwSigned(last)}` +
    (mddKrw != null && mddKrw < 0 ? `, 최대 낙폭 ${krwSigned(mddKrw)}` : '')

  return (
    <div className={styles.chartFrame}>
      <div className={styles.chartRow}>
        <div className={styles.chartYAxis} aria-hidden="true">
          {yTicks.map((t) => (
            <span key={t.value} className={styles.axisY} style={{ top: pct(t.pos, VB_H) }}>
              {t.label}
            </span>
          ))}
        </div>

        <div
          className={styles.chartPlot}
          // 마우스와 터치가 같은 경로를 탄다. **터치에서 preventDefault 하지 않는다** —
          // 세로 스크롤 제스처까지 잡으면 이 카드를 지나갈 수 없다(§1.6).
          onPointerMove={(e) => track(e.clientX, e.currentTarget)}
          onPointerDown={(e) => track(e.clientX, e.currentTarget)}
          onPointerLeave={() => setHover(null)}
          onPointerCancel={() => setHover(null)}
        >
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
                vectorEffect="non-scaling-stroke"
              />
            ) : (
              <>
                {draw && (
                  <clipPath id={reveal.clipId}>
                    <rect ref={reveal.rectRef} x={-REVEAL_PAD} y={-REVEAL_PAD} width={VB_W + REVEAL_PAD * 2} height={VB_H + REVEAL_PAD * 2} />
                  </clipPath>
                )}
                <g clipPath={draw ? `url(#${reveal.clipId})` : undefined}>
                  <polyline
                    className={`${styles.curve} ${strokeClass}`}
                    points={toPolylinePoints(points)}
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              </>
            )}

            {peak && <circle className={styles.markerPeak} cx={peak.x} cy={peak.y} r={4} vectorEffect="non-scaling-stroke" />}
            {trough && <circle className={styles.markerTrough} cx={trough.x} cy={trough.y} r={4} vectorEffect="non-scaling-stroke" />}
          </svg>

          {/* 십자선도 HTML 이다 — SVG 안에 두면 선 두께가 가로 스케일에 눌린다. */}
          {ap && (
            <>
              <span className={styles.crosshairV} style={{ left: pct(ap.x, VB_W) }} />
              <span className={styles.crosshairH} style={{ top: pct(ap.y, VB_H) }} />
              <span
                className={styles.crosshairDot}
                style={{ left: pct(ap.x, VB_W), top: pct(ap.y, VB_H) }}
              />
            </>
          )}

          {ac && ap && (
            <div
              className={`${styles.tooltip} ${flip ? styles.tooltipFlip : ''}`}
              style={{ left: pct(ap.x, VB_W) }}
              aria-hidden="true"
            >
              <span className={styles.tooltipDate}>{kstDate(ac.filledAt) ?? ''}</span>
              <span className={styles.tooltipRow}>
                <span>누적</span>
                <b className={toneOf(ac.cumPnl)}>{krwSigned(ac.cumPnl)}</b>
              </span>
              <span className={styles.tooltipRow}>
                <span>{ac.ticker}</span>
                <b className={toneOf(ac.pnl)}>{krwSigned(ac.pnl)}</b>
              </span>
            </div>
          )}
        </div>

      </div>

      {/* 점이 가운데 하나뿐이면 라벨도 가운데다 — 왼쪽 끝에 붙으면 점과 어긋난다. */}
      <div
        className={`${styles.chartXAxis} ${single ? styles.chartXAxisCenter : ''}`}
        aria-hidden="true"
      >
        {xTicks.map((t) => (
          <span key={t.value}>{t.label}</span>
        ))}
      </div>
    </div>
  )
}

/** viewBox 좌표 → 컨테이너 기준 %. 폭·높이를 재지 않아도 정확하다. */
function pct(v: number, span: number): string {
  return `${(v / span) * 100}%`
}

function toneOf(v: number): string {
  if (v === 0) return ''
  return v > 0 ? panels.up : panels.down
}
