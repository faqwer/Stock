/**
 * CandleChart — SVG 캔들 차트 (스펙 §1.6).
 *
 * **GUI 사본 (T-1d 세션 3 · §1.8 A안).**
 * 원본: `frontend/src/components/CandleChart.tsx`.
 * import 경로만 GUI 트리에 맞게 바꿨다. 로직은 100% 동일.
 *
 * **차트 라이브러리를 넣지 않는다**(§2 불변식 7). 캔들은 사각형과 선분이고
 * 거래량은 막대다 — `<rect>` 와 `<line>` 몇 개로 끝난다.
 *
 * **렌더 순서:** 거래량(뒤) → 캔들(중간) → 이평선(앞) — 이평선이 캔들 위에 그려진다(§1.4).
 * **SVG 는 `preserveAspectRatio="none"`** 이라 안에 `<text>` 를 쓰면 찌그러진다.
 * 축 라벨·수평선 라벨·툴팁은 전부 HTML overlay 로 얹는다.
 *
 * `period` 를 prop 으로 받는다(세션 3 계약 — 내부 상태로 두지 않는다).
 * `candles` 는 이미 오래된 것부터 정렬된 상태다(훅이 보장).
 *
 * **줌·팬 (개정 4):** viewBox 를 동적으로 조정해 확대·이동한다.
 * `candleGeometry` 좌표 계산은 그대로이고, viewBox 의 x 시작·폭만 바뀐다.
 * `vector-effect="non-scaling-stroke"` 가 이미 있어 확대해도 stroke 두께 왜곡 없음.
 *
 * **개정 6 (2026-08-24 · 사용자 요구 1·3·4·5·6):**
 * 1. **팬은 포인터가 차트를 벗어나면 끝난다** — `setPointerCapture` 를 걸지 않는다.
 *    캡처를 잡으면 창 밖까지 드래그가 따라다녀서, 손을 뗀 위치를 모른 채 차트가 계속 밀렸다.
 *    캡처가 없으면 `pointerleave` 로 자연히 끝나고 터치도 좌표가 영역 밖이면 즉시 종료한다.
 * 3. 기준선(평단/포착가)을 실선으로 그린다 — 가격 게이지를 없앤 자리를 대신한다.
 * 4. 크로스헤어 + 툴팁(고가·저가·종가).
 * 5. 오른쪽 가격축 눈금.
 * 6. 아래쪽 날짜축.
 */

import { useEffect, useRef, useState } from 'react'
import type { Candle } from '../types/candles'
import {
  candleGeometry,
  formatCandleDate,
  pickTickIndices,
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

/** 날짜축에 찍을 눈금 최대 개수 — 더 많으면 라벨이 겹친다 */
const DATE_TICKS = 5

/** viewBox 좌표 → % (SVG 밖 overlay 위치 계산용) */
function pct(v: number, span: number): string {
  return `${(v / span) * 100}%`
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

/** 커서가 가리키는 봉 — 크로스헤어 상태 */
interface Cursor {
  /** geo.shown 인덱스 */
  idx: number
  /** 가로선 y (viewBox 좌표) */
  y: number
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
  /** 기준가 — 보유는 평단가, 포착은 포착가. 실선으로 그린다. */
  anchorPrice?: number | null
  /** 기준선 라벨. 예: `평단`, `포착가`. */
  anchorLabel?: string
}

export function CandleChart({
  candles,
  displayCount,
  period,
  stopLoss,
  takeProfit1,
  takeProfit2,
  anchorPrice = null,
  anchorLabel = '평단',
}: CandleChartProps) {
  const dc = displayCount ?? DEFAULT_DISPLAY[period]

  // ── 줌·팬 상태 ────────────────────────────────────────────
  const [zoom, setZoom] = useState(1)
  const [offsetX, setOffsetX] = useState(0)

  // ── 크로스헤어 상태 (요구 4) ──────────────────────────────
  const [cursor, setCursor] = useState<Cursor | null>(null)

  // period/ticker 전환 시 초기화 — 스펙: "useEffect([ticker, period])".
  // ticker는 candles 배열의 내용이 바뀌는 것으로 간접 감지한다.
  // candles 참조 자체를 의존에 걸면 폴링마다 리셋되므로 period 만 건다.
  useEffect(() => {
    setZoom(1)
    setOffsetX(0)
    setCursor(null)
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
  // Ctrl 없으면 페이지 스크롤을 통과시킨다 — 요구 2(스크롤 체이닝)의 전제다.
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

  const geo = candleGeometry(candles, dc, period, stopLoss, takeProfit1, takeProfit2, {
    price: anchorPrice,
    label: anchorLabel,
  })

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

  const n = geo.shown.length
  const slotW = geo.slotW || 1
  /** 봉 중심 x (viewBox 좌표) — 캔들이 실제로 그려진 좌표를 그대로 쓴다 */
  const cx = (i: number): number => geo.candles[i]?.highX ?? i * slotW + slotW / 2
  /** viewBox x → 컨테이너 폭 기준 % */
  const xPct = (vx: number): number => ((vx - offsetX) / visibleW) * 100

  // HTML overlay 위치: y 좌표는 viewBox 높이 기준 % 로 계산한다.
  function overlayPct(viewBoxY: number): string {
    return pct(viewBoxY, CVB_H)
  }

  // ── 날짜축 눈금 (요구 6) ─────────────────────────────────
  // 확대 중에는 "보이는 구간"에서만 고른다 — 화면 밖 날짜를 그려봐야 잘린다.
  const firstVisible = clamp(Math.floor(offsetX / slotW), 0, n - 1)
  const lastVisible = clamp(Math.ceil((offsetX + visibleW) / slotW) - 1, 0, n - 1)
  const dateTicks = pickTickIndices(firstVisible, lastVisible, DATE_TICKS)
    .map((i) => ({ i, x: xPct(cx(i)), label: formatCandleDate(geo.shown[i].date, period) }))
    .filter((t) => t.x >= 0 && t.x <= 100)

  // ── 크로스헤어가 가리키는 봉 ──────────────────────────────
  const hover = cursor != null && cursor.idx >= 0 && cursor.idx < n ? geo.shown[cursor.idx] : null
  const hoverX = hover != null ? cx(cursor!.idx) : 0
  const hoverXPct = hover != null ? xPct(hoverX) : 0

  // ── 이벤트 핸들러 ─────────────────────────────────────────

  /** 화면 좌표 → 크로스헤어 상태. 차트 밖이면 null. */
  function cursorAt(clientX: number, clientY: number, el: HTMLElement): Cursor | null {
    const rect = el.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return null
    const insideX = clientX >= rect.left && clientX <= rect.right
    const insideY = clientY >= rect.top && clientY <= rect.bottom
    if (!insideX || !insideY) return null
    const vx = offsetX + ((clientX - rect.left) / rect.width) * visibleW
    const vy = ((clientY - rect.top) / rect.height) * CVB_H
    const idx = clamp(Math.floor(vx / slotW), 0, n - 1)
    return { idx, y: clamp(vy, 0, PRICE_H) }
  }

  function handleWheel(e: React.WheelEvent<HTMLDivElement>) {
    if (!e.ctrlKey) return // Ctrl 없으면 페이지 스크롤에 넘긴다(요구 2)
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
    if (e.pointerType === 'touch') return // 터치는 handleTouch* 가 담당
    if (zoom <= 1) return // zoom=1 이면 팬 의미 없음
    // **포인터 캡처를 잡지 않는다**(요구 1) — 차트를 벗어나면 pointerleave 로 끝나야 한다.
    dragRef.current = { startX: e.clientX, startOffsetX: offsetX }
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'touch') return
    if (dragRef.current) {
      const dx = e.clientX - dragRef.current.startX
      const rect = e.currentTarget.getBoundingClientRect()
      // 픽셀 이동 → viewBox 단위 이동
      const dxVB = -(dx / rect.width) * visibleW
      setOffsetX(clampOffset(dragRef.current.startOffsetX + dxVB, zoom))
      setCursor(null) // 팬 중에는 크로스헤어를 감춘다 — 값을 읽는 동작이 아니다
      return
    }
    setCursor(cursorAt(e.clientX, e.clientY, e.currentTarget))
  }

  /** 팬·크로스헤어를 함께 끝낸다 — 이탈·버튼 해제·취소가 모두 같은 종료다(요구 1). */
  function endInteraction() {
    dragRef.current = null
    touchRef.current = null
    setCursor(null)
  }

  function handlePointerUp() {
    dragRef.current = null
  }

  function handleTouchDistance(t: React.TouchList): number {
    if (t.length < 2) return 0
    const dx = t[0].clientX - t[1].clientX
    const dy = t[0].clientY - t[1].clientY
    return Math.sqrt(dx * dx + dy * dy)
  }

  function handleTouchStart(e: React.TouchEvent<HTMLDivElement>) {
    if (e.touches.length === 2) {
      // 핀치 시작
      const dist = handleTouchDistance(e.touches)
      const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2
      touchRef.current = { dist, zoom, midX }
      setCursor(null)
      return
    }
    if (e.touches.length === 1 && zoom <= 1) {
      // 확대 전이면 단일 터치는 값 읽기(크로스헤어)다
      setCursor(cursorAt(e.touches[0].clientX, e.touches[0].clientY, e.currentTarget))
    }
  }

  function handleTouchMove(e: React.TouchEvent<HTMLDivElement>) {
    if (e.touches.length === 2 && touchRef.current) {
      // 핀치 줌
      const newDist = handleTouchDistance(e.touches)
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
      return
    }

    if (e.touches.length !== 1) return
    const t = e.touches[0]
    const rect = e.currentTarget.getBoundingClientRect()
    const outside =
      t.clientX < rect.left || t.clientX > rect.right || t.clientY < rect.top || t.clientY > rect.bottom

    // **터치가 차트를 벗어나면 그 자리에서 끝낸다**(요구 1).
    // touchmove 는 시작 요소로 계속 배달되므로 좌표로 직접 판정해야 한다.
    if (outside) {
      endInteraction()
      return
    }

    if (zoom > 1) {
      // 단일 터치 팬 (zoom > 1 일 때만)
      if (!dragRef.current) {
        dragRef.current = { startX: t.clientX, startOffsetX: offsetX }
        return
      }
      const dx = t.clientX - dragRef.current.startX
      const dxVB = -(dx / rect.width) * visibleW
      setOffsetX(clampOffset(dragRef.current.startOffsetX + dxVB, zoom))
      return
    }

    // 확대 전 단일 터치는 크로스헤어 이동
    setCursor(cursorAt(t.clientX, t.clientY, e.currentTarget))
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

      {/* 차트 영역: SVG + HTML overlay (수평선 라벨·가격축·툴팁) */}
      <div
        ref={chartWrapRef}
        className={styles.chartWrap}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={endInteraction}
        onPointerLeave={endInteraction}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={endInteraction}
        onTouchCancel={endInteraction}
        style={{ cursor: zoom > 1 ? 'grab' : 'crosshair', touchAction: zoom > 1 ? 'none' : 'pan-y' }}
      >
        <svg
          className={styles.svg}
          viewBox={dynamicViewBox}
          preserveAspectRatio="none"
          role="img"
          aria-label={ariaLabel}
        >
          {/* ── 가격축 그리드 (가장 뒤) ── */}
          {geo.priceTicks.map((t) => (
            <line
              key={`grid-${t.price}`}
              className={styles.grid}
              x1={offsetX} y1={t.y}
              x2={offsetX + visibleW} y2={t.y}
              vectorEffect="non-scaling-stroke"
            />
          ))}

          {/* ── 가격 영역 배경 구분선 ── */}
          <line
            className={styles.divider}
            x1={offsetX} y1={PRICE_H}
            x2={offsetX + visibleW} y2={PRICE_H}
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

          {/* ── 손절/익절/기준 수평선 — viewBox 전체 폭에 그린다 ──
              기준선(anchor)만 실선이다(요구 3) — 손절·익절은 "앞으로의 선"이고
              기준선은 "이미 일어난 사실"이라 시각적으로 갈라야 한다. */}
          {geo.hLines.map((h) => (
            <line
              key={h.label}
              className={
                h.kind === 'stop' ? styles.hStop : h.kind === 'tp' ? styles.hTp : styles.hAnchor
              }
              x1={offsetX} y1={h.y}
              x2={offsetX + visibleW} y2={h.y}
              strokeDasharray={h.kind === 'anchor' ? undefined : '4 3'}
              vectorEffect="non-scaling-stroke"
            />
          ))}

          {/* ── 크로스헤어 (맨 앞 · 요구 4) ── */}
          {hover != null && (
            <g className={styles.crosshair} aria-hidden="true">
              <line
                x1={hoverX} y1={0}
                x2={hoverX} y2={CVB_H}
                vectorEffect="non-scaling-stroke"
                strokeDasharray="3 3"
              />
              <line
                x1={offsetX} y1={cursor!.y}
                x2={offsetX + visibleW} y2={cursor!.y}
                vectorEffect="non-scaling-stroke"
                strokeDasharray="3 3"
              />
            </g>
          )}
        </svg>

        {/* HTML overlay: 수평선 라벨 — 왼쪽에 붙인다(오른쪽은 가격축 자리다) */}
        {geo.hLines.map((h) => (
          <span
            key={h.label}
            className={`${styles.hLabel} ${
              h.kind === 'stop'
                ? styles.hLabelStop
                : h.kind === 'tp'
                  ? styles.hLabelTp
                  : styles.hLabelAnchor
            }`}
            style={{ top: overlayPct(h.y) }}
            aria-hidden="true"
          >
            {h.label}
          </span>
        ))}

        {/* HTML overlay: 오른쪽 가격축 (요구 5) */}
        <div className={styles.priceAxis} aria-hidden="true">
          {geo.priceTicks.map((t) => (
            <span key={t.price} className={styles.priceTick} style={{ top: overlayPct(t.y) }}>
              {t.label}
            </span>
          ))}
        </div>

        {/* HTML overlay: 크로스헤어 툴팁 (요구 4) */}
        {hover != null && (
          <div
            className={styles.tooltip}
            style={
              hoverXPct > 55
                ? { right: `${100 - hoverXPct}%`, marginRight: '0.5rem' }
                : { left: `${hoverXPct}%`, marginLeft: '0.5rem' }
            }
            role="status"
          >
            <span className={styles.tooltipDate}>{formatCandleDate(hover.date, period)}</span>
            <span className={styles.tooltipRow}>
              <span className={styles.tooltipKey}>고가</span>
              <span className={styles.tooltipVal}>{fmtNum(hover.high)}</span>
            </span>
            <span className={styles.tooltipRow}>
              <span className={styles.tooltipKey}>저가</span>
              <span className={styles.tooltipVal}>{fmtNum(hover.low)}</span>
            </span>
            <span className={styles.tooltipRow}>
              <span className={styles.tooltipKey}>종가</span>
              <span className={styles.tooltipVal}>{fmtNum(hover.close)}</span>
            </span>
          </div>
        )}
      </div>

      {/* 날짜축 (요구 6) — 확대·이동하면 보이는 구간의 날짜만 다시 고른다 */}
      <div className={styles.dateAxis} aria-hidden="true">
        {dateTicks.map((t) => (
          <span
            key={t.i}
            className={styles.dateTick}
            style={{
              left: `${t.x}%`,
              transform: t.x < 5 ? 'none' : t.x > 95 ? 'translateX(-100%)' : 'translateX(-50%)',
            }}
          >
            {t.label}
          </span>
        ))}
      </div>

      {/* 거래량 라벨 */}
      <div className={styles.volLabel} aria-hidden="true">거래량 {zoom > 1 ? '· Ctrl+휠로 줌, 드래그로 이동' : '· Ctrl+휠로 줌'}</div>
    </div>
  )
}

/** 툴팁 숫자 — 천단위 콤마 */
function fmtNum(v: number): string {
  return new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 }).format(v)
}
