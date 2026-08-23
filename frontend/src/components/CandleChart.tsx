/**
 * CandleChart — SVG 캔들 차트 (스펙 §1.6).
 *
 * **차트 라이브러리를 넣지 않는다**(§2 불변식 7). 캔들은 사각형과 선분이고
 * 거래량은 막대다 — `<rect>` 와 `<line>` 몇 개로 끝난다.
 *
 * **렌더 순서:** 거래량(뒤) → 캔들(중간) → 이평선(앞) — 이평선이 캔들 위에 그려진다(§1.4).
 * **SVG 는 `preserveAspectRatio="none"`** 이라 안에 `<text>` 를 쓰면 찌그러진다.
 * 수평선 라벨은 HTML overlay 로 얹는다(TrackRecordChart 와 같은 패턴).
 *
 * `period` 를 prop 으로 받는다(세션 3 계약 — 내부 상태로 두지 않는다).
 * `candles` 는 이미 오래된 것부터 정렬된 상태다(훅이 보장).
 *
 * **줌·팬 (개정 4):** viewBox 를 동적으로 조정해 확대·이동한다.
 * `candleGeometry` 좌표 계산은 그대로이고, viewBox 의 x 시작·폭만 바뀐다.
 * `vector-effect="non-scaling-stroke"` 가 이미 있어 확대해도 stroke 두께 왜곡 없음.
 */

import { useEffect, useRef, useState } from 'react'
import type { Candle } from '../lib/types'
import {
  candleGeometry,
  CVB_W,
  CVB_H,
  PRICE_H,
  MA_WINDOWS,
} from '../lib/candleGeometry'
import styles from './CandleChart.module.css'

/** 화면에 보일 봉 수 — 데이터가 이보다 적으면 있는 만큼만. */
const DEFAULT_DISPLAY: Record<'D' | 'W' | 'M', number> = { D: 120, W: 60, M: 60 }

/** 이평선 CSS 변수 이름 */
const MA_VAR: Record<number, string> = {
  5: 'var(--ma-5)',
  20: 'var(--ma-20)',
  60: 'var(--ma-60)',
  120: 'var(--ma-120)',
}

/** 줌 범위 — 스펙: [1, 5] */
const ZOOM_MIN = 1
const ZOOM_MAX = 5

/** viewBox 좌표 → % (SVG 밖 overlay 위치 계산용) */
function pct(v: number, span: number): string {
  return `${(v / span) * 100}%`
}

export interface CandleChartProps {
  /** 오래된 것부터 정렬된 봉 배열. 이평선 계산은 전체로, 화면은 displayCount만. */
  candles: Candle[]
  /** 화면에 보일 봉 수. 기본값은 period 별 DEFAULT_DISPLAY. */
  displayCount?: number
  period: 'D' | 'W' | 'M'
  stopLoss?: number | null
  takeProfit1?: number | null
  takeProfit2?: number | null
  /**
   * true 이면 수평선(손절/익절) 오른쪽 HTML 라벨을 숨기고 PAD_RIGHT 공간을 0으로 줄인다.
   * BoardDetail 에서 게이지가 라벨을 대신할 때 쓴다. 기본 false.
   */
  hideHLabels?: boolean
  /**
   * true 이면 SVG 안 손절/익절 수평선과 HTML overlay pill 라벨을 렌더하지 않는다.
   * BoardDetail 의 ChartWithGauge wrapper 가 손절/익절선을 직접 소유할 때 쓴다.
   * 기본 false — 기존 동작 유지(회귀·GUI 무영향).
   */
  hideHorizontalLines?: boolean
}

export function CandleChart({
  candles,
  displayCount,
  period,
  stopLoss,
  takeProfit1,
  takeProfit2,
  hideHLabels = false,
  hideHorizontalLines = false,
}: CandleChartProps) {
  const dc = displayCount ?? DEFAULT_DISPLAY[period]

  // ── 줌·팬 상태 ────────────────────────────────────────────
  const [zoom, setZoom] = useState(1)
  const [offsetX, setOffsetX] = useState(0)

  // period/ticker 전환 시 초기화 — 스펙: "useEffect([ticker, period])".
  // ticker는 candles 배열의 내용이 바뀌는 것으로 간접 감지한다.
  // candles 참조 자체를 의존에 걸면 폴링마다 리셋되므로 period 만 건다.
  useEffect(() => {
    setZoom(1)
    setOffsetX(0)
  }, [period])

  // ── 드래그 팬 ─────────────────────────────────────────────
  const dragRef = useRef<{ startX: number; startOffsetX: number } | null>(null)

  // ── 터치 핀치 ─────────────────────────────────────────────
  const touchRef = useRef<{ dist: number; zoom: number; midX: number } | null>(null)

  // ── native wheel listener (passive:false) — 개정 3 §14 / 개정 5 §16 ───
  // React onWheel 은 passive 로 등록돼 preventDefault() 가 무시된다.
  // native 로 다시 등록해 Ctrl+휠을 항상 차단한다.
  //
  // 결함 2(§16): zoom 이 ZOOM_MIN 이라 clamp 후 변화 없어도 브라우저 축소가 실행됐다.
  // 수정: Ctrl+휠이면 zoom 계산·상태 변경과 **무관하게 항상 먼저** preventDefault() 호출.
  //   1. e.ctrlKey 검사
  //   2. e.preventDefault()  ← 항상 · zoom 계산 전
  //   3. zoom 계산·clamp 는 handleWheel 이 담당
  // Ctrl 없으면 페이지 스크롤을 통과시킨다.
  const chartWrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = chartWrapRef.current
    if (!el) return
    function onNativeWheel(e: WheelEvent) {
      if (!e.ctrlKey) return
      // Ctrl+휠: zoom 계산 전에 무조건 preventDefault (결함 2 수정)
      e.preventDefault()
    }
    el.addEventListener('wheel', onNativeWheel, { passive: false })
    return () => el.removeEventListener('wheel', onNativeWheel)
  }, [])

  // ── offsetX clamp 헬퍼 ────────────────────────────────────
  function clampOffset(off: number, z: number): number {
    if (z <= 1) return 0
    return Math.max(0, Math.min(off, CVB_W - CVB_W / z))
  }

  if (candles.length === 0) {
    return (
      <div className={styles.empty} role="status">
        캔들 데이터 없음
      </div>
    )
  }

  const geo = candleGeometry(candles, dc, period, stopLoss, takeProfit1, takeProfit2)

  if (geo.empty) {
    return (
      <div className={styles.empty} role="status">
        캔들 데이터 없음
      </div>
    )
  }

  // 유효한 이평선(선을 그릴 수 있는 점 2개 이상)만 범례에 낸다(§2 불변식 2)
  const activeMaWindows = MA_WINDOWS[period].filter((w) => {
    const line = geo.maLines.find((m) => m.window === w)
    return line && line.points.length >= 2
  })

  const ariaLabel =
    `${period === 'D' ? '일봉' : period === 'W' ? '주봉' : '월봉'} 캔들 차트. ` +
    `${candles.length}개 봉.` +
    (stopLoss != null ? ` 손절선 ${stopLoss}.` : '') +
    (takeProfit1 != null ? ` 익절선1 ${takeProfit1}.` : '')

  // 동적 viewBox — zoom·offsetX 로 표시 구간을 이동한다.
  // 좌표 계산(candleGeometry)은 그대로이고 viewBox 만 바뀐다.
  const visibleW = CVB_W / zoom
  const dynamicViewBox = `${offsetX} 0 ${visibleW} ${CVB_H}`

  // HTML overlay 위치: y 좌표는 viewBox 높이 기준 % 로 계산한다.
  // x 는 라벨이 항상 오른쪽 끝에 붙어 있어 변환 불필요.
  function overlayPct(viewBoxY: number): string {
    return pct(viewBoxY, CVB_H)
  }

  // ── 이벤트 핸들러 ─────────────────────────────────────────

  function handleWheel(e: React.WheelEvent<HTMLDivElement>) {
    if (!e.ctrlKey) return // Ctrl 없으면 페이지 스크롤에 넘긴다
    e.preventDefault()
    const rect = e.currentTarget.getBoundingClientRect()
    // 마우스 위치를 viewBox 좌표로 변환해 피벗으로 쓴다
    const pivotX = offsetX + ((e.clientX - rect.left) / rect.width) * visibleW
    const factor = e.deltaY > 0 ? 0.85 : 1.18 // 축소/확대
    const nextZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoom * factor))
    const ratio = (pivotX - offsetX) / visibleW
    const newOffset = pivotX - ratio * (CVB_W / nextZoom)
    setZoom(nextZoom)
    setOffsetX(clampOffset(newOffset, nextZoom))
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (zoom <= 1) return // zoom=1 이면 팬 의미 없음
    if (e.pointerType === 'touch') return // 터치는 handleTouchStart가 담당
    dragRef.current = { startX: e.clientX, startOffsetX: offsetX }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return
    if (e.pointerType === 'touch') return
    const dx = e.clientX - dragRef.current.startX
    const rect = e.currentTarget.getBoundingClientRect()
    // 픽셀 이동 → viewBox 단위 이동
    const dxVB = -(dx / rect.width) * visibleW
    setOffsetX(clampOffset(dragRef.current.startOffsetX + dxVB, zoom))
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (dragRef.current) {
      dragRef.current = null
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }

  function handlePointerCancel(e: React.PointerEvent<HTMLDivElement>) {
    if (dragRef.current) {
      dragRef.current = null
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }

  function touchDist(t: React.TouchList): number {
    if (t.length < 2) return 0
    const dx = t[0].clientX - t[1].clientX
    const dy = t[0].clientY - t[1].clientY
    return Math.sqrt(dx * dx + dy * dy)
  }

  function handleTouchStart(e: React.TouchEvent<HTMLDivElement>) {
    if (e.touches.length === 2) {
      // 핀치 시작
      const dist = touchDist(e.touches)
      const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2
      touchRef.current = { dist, zoom, midX }
    }
  }

  function handleTouchMove(e: React.TouchEvent<HTMLDivElement>) {
    if (e.touches.length === 2 && touchRef.current) {
      // 핀치 줌
      const newDist = touchDist(e.touches)
      if (touchRef.current.dist === 0) return
      const ratio = newDist / touchRef.current.dist
      const nextZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, touchRef.current.zoom * ratio))
      const rect = e.currentTarget.getBoundingClientRect()
      const midXScreen = (e.touches[0].clientX + e.touches[1].clientX) / 2
      const pivotX = offsetX + ((midXScreen - rect.left) / rect.width) * visibleW
      const pivotRatio = (pivotX - offsetX) / visibleW
      const newOffset = pivotX - pivotRatio * (CVB_W / nextZoom)
      setZoom(nextZoom)
      setOffsetX(clampOffset(newOffset, nextZoom))
    } else if (e.touches.length === 1 && zoom > 1) {
      // 단일 터치 팬 (zoom > 1 일 때만)
      if (!dragRef.current) {
        dragRef.current = { startX: e.touches[0].clientX, startOffsetX: offsetX }
        return
      }
      const dx = e.touches[0].clientX - dragRef.current.startX
      const rect = e.currentTarget.getBoundingClientRect()
      const dxVB = -(dx / rect.width) * visibleW
      setOffsetX(clampOffset(dragRef.current.startOffsetX + dxVB, zoom))
    }
  }

  function handleTouchEnd() {
    touchRef.current = null
    dragRef.current = null
  }

  return (
    <div className={styles.wrap}>
      {/* 이평선 범례 — 유효한 것만(§2 불변식 2) */}
      {activeMaWindows.length > 0 && (
        <div className={styles.legend} aria-hidden="true">
          {activeMaWindows.map((w) => (
            <span key={w} className={styles.legendItem}>
              <span
                className={styles.legendDot}
                style={{ background: MA_VAR[w] }}
              />
              {w}일
            </span>
          ))}
          {zoom > 1 && (
            <span className={styles.zoomBadge} aria-hidden="true">
              {zoom.toFixed(1)}×
            </span>
          )}
        </div>
      )}

      {/* 차트 영역: SVG + HTML overlay (수평선 라벨) */}
      <div
        ref={chartWrapRef}
        className={styles.chartWrap}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        style={{ cursor: zoom > 1 ? 'grab' : 'default', touchAction: zoom > 1 ? 'none' : 'pan-y' }}
      >
        <svg
          className={styles.svg}
          viewBox={dynamicViewBox}
          preserveAspectRatio="none"
          role="img"
          aria-label={ariaLabel}
        >
          {/* ── 가격 영역 배경 구분선 ── */}
          <line
            className={styles.divider}
            x1={offsetX} y1={PRICE_H}
            x2={offsetX + visibleW - 60 / zoom} y2={PRICE_H}
            vectorEffect="non-scaling-stroke"
          />

          {/* ── 거래량 막대 (뒤쪽) ── */}
          {geo.volumes.map((v) => (
            <rect
              key={v.index}
              className={v.bullish ? styles.volUp : styles.volDown}
              x={v.x}
              y={v.y}
              width={v.w}
              height={v.h}
              vectorEffect="non-scaling-stroke"
            />
          ))}

          {/* ── 캔들 (중간) ── */}
          {geo.candles.map((c) => (
            <g key={c.index}>
              {/* 꼬리(위아래 모두 같은 색 — 몸통이 방향을 말한다) */}
              <line
                className={c.bullish ? styles.wickUp : styles.wickDown}
                x1={c.highX} y1={c.highY}
                x2={c.highX} y2={c.lowY}
                vectorEffect="non-scaling-stroke"
              />
              {/* 몸통 */}
              <rect
                className={c.bullish ? styles.bodyUp : styles.bodyDown}
                x={c.bodyX}
                y={c.bodyY}
                width={c.bodyW}
                height={c.bodyH}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          ))}

          {/* ── 이평선 (앞쪽 — 캔들보다 나중에 그린다. §1.4) ── */}
          {geo.maLines.map((ma) => {
            if (ma.points.length < 2) return null
            const d = ma.points
              .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`)
              .join(' ')
            return (
              <path
                key={ma.window}
                d={d}
                fill="none"
                stroke={MA_VAR[ma.window]}
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
                opacity={0.6}
              />
            )
          })}

          {/* ── 손절/익절 수평선 — viewBox 전체 폭에 그린다 ── */}
          {/* hideHorizontalLines=true 이면 wrapper(ChartWithGauge)가 소유하므로 생략 */}
          {!hideHorizontalLines && geo.hLines.map((h) => (
            <line
              key={h.label}
              className={h.kind === 'stop' ? styles.hStop : styles.hTp}
              x1={offsetX} y1={h.y}
              x2={offsetX + visibleW} y2={h.y}
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>

        {/* HTML overlay: 수평선 라벨.
            hideHLabels=true 이면 게이지가 라벨을 대신한다.
            hideHorizontalLines=true 이면 wrapper 가 라인+라벨 모두 소유하므로 생략. */}
        {!hideHLabels && !hideHorizontalLines && geo.hLines.map((h) => (
          <span
            key={h.label}
            className={`${styles.hLabel} ${h.kind === 'stop' ? styles.hLabelStop : styles.hLabelTp}`}
            style={{ top: overlayPct(h.y) }}
            aria-hidden="true"
          >
            {h.label}
          </span>
        ))}
      </div>

      {/* 거래량 라벨 */}
      <div className={styles.volLabel} aria-hidden="true">거래량 {zoom > 1 ? '· Ctrl+휠로 줌, 드래그로 이동' : '· Ctrl+휠로 줌'}</div>
    </div>
  )
}
