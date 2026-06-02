import { useEffect, useRef } from 'react'
import {
  createChart,
  CandlestickSeries,
  ColorType,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type IPriceLine,
  type UTCTimestamp,
} from 'lightweight-charts'
import type { Candle, ChartInterval } from '../hooks/useQuote'
import { formatPrice } from '../utils/format'
import styles from './PriceChart.module.css'

/** 현재 테마의 차트 색을 CSS 변수에서 읽는다(테마 무관, 토큰만 참조). */
function readChartColors() {
  const s = getComputedStyle(document.documentElement)
  const v = (name: string, fallback: string) => s.getPropertyValue(name).trim() || fallback
  return {
    bg: v('--chart-bg', '#ffffff'),
    text: v('--chart-text', '#6b7280'),
    grid: v('--chart-grid', '#f3f4f6'),
    scaleBorder: v('--chart-scale-border', '#e5e7eb'),
    up: v('--chart-up', '#dc2626'),
    down: v('--chart-down', '#2563eb'),
    baseline: v('--chart-baseline', '#9ca3af'),
  }
}

interface Props {
  candles: Candle[] | undefined
  interval: ChartInterval
  onIntervalChange: (interval: ChartInterval) => void
  /** 분석시점가 — 차트 위 수평 기준선으로 표시 */
  analysisPrice: number | null
  loading: boolean
  error: string | null
}

export default function PriceChart({
  candles,
  interval,
  onIntervalChange,
  analysisPrice,
  loading,
  error,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const priceLineRef = useRef<IPriceLine | null>(null)

  // 차트 1회 생성 + 리사이즈 옵저버
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const c = readChartColors()
    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: c.bg },
        textColor: c.text,
        fontSize: 11,
      },
      grid: {
        vertLines: { color: c.grid },
        horzLines: { color: c.grid },
      },
      rightPriceScale: { borderColor: c.scaleBorder },
      timeScale: { borderColor: c.scaleBorder, timeVisible: false },
      crosshair: { mode: 0 },
      height: 320,
      autoSize: false,
      width: container.clientWidth,
    })

    // 한국 관례: 상승=빨강, 하락=파랑 (테마 토큰에서 읽음)
    const series = chart.addSeries(CandlestickSeries, {
      upColor: c.up,
      downColor: c.down,
      borderUpColor: c.up,
      borderDownColor: c.down,
      wickUpColor: c.up,
      wickDownColor: c.down,
      priceFormat: { type: 'price', precision: 0, minMove: 1 },
    })

    chartRef.current = chart
    seriesRef.current = series

    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width
      if (w) chart.applyOptions({ width: Math.floor(w) })
    })
    ro.observe(container)

    return () => {
      ro.disconnect()
      chart.remove()
      chartRef.current = null
      seriesRef.current = null
      priceLineRef.current = null
    }
  }, [])

  // 테마 변경 감지 — <html data-theme> 변화 시 차트 색을 토큰값으로 재적용
  useEffect(() => {
    function applyTheme() {
      const chart = chartRef.current
      const series = seriesRef.current
      if (!chart || !series) return
      const c = readChartColors()
      chart.applyOptions({
        layout: { background: { type: ColorType.Solid, color: c.bg }, textColor: c.text },
        grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
        rightPriceScale: { borderColor: c.scaleBorder },
        timeScale: { borderColor: c.scaleBorder },
      })
      series.applyOptions({
        upColor: c.up,
        downColor: c.down,
        borderUpColor: c.up,
        borderDownColor: c.down,
        wickUpColor: c.up,
        wickDownColor: c.down,
      })
      priceLineRef.current?.applyOptions({ color: c.baseline })
    }
    const observer = new MutationObserver(applyTheme)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])

  // 캔들 데이터 갱신
  useEffect(() => {
    const series = seriesRef.current
    if (!series) return
    if (!candles || candles.length === 0) {
      series.setData([])
      return
    }
    series.setData(
      candles.map((c) => ({
        time: c.time as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      })),
    )
    chartRef.current?.timeScale().fitContent()
  }, [candles])

  // 분석시점가 수평 기준선
  useEffect(() => {
    const series = seriesRef.current
    if (!series) return
    if (priceLineRef.current) {
      series.removePriceLine(priceLineRef.current)
      priceLineRef.current = null
    }
    if (analysisPrice != null) {
      priceLineRef.current = series.createPriceLine({
        price: analysisPrice,
        color: readChartColors().baseline,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: '분석시점가',
      })
    }
  }, [analysisPrice, candles])

  return (
    <section className={styles.section} aria-label="주가 차트">
      <div className={styles.header}>
        <h2 className={styles.title}>주가 차트</h2>
        <div className={styles.toggle} role="group" aria-label="차트 주기 선택">
          <button
            type="button"
            className={`${styles.toggleBtn} ${interval === '1wk' ? styles.active : ''}`}
            aria-pressed={interval === '1wk'}
            onClick={() => onIntervalChange('1wk')}
          >
            주봉
          </button>
          <button
            type="button"
            className={`${styles.toggleBtn} ${interval === '1mo' ? styles.active : ''}`}
            aria-pressed={interval === '1mo'}
            onClick={() => onIntervalChange('1mo')}
          >
            월봉
          </button>
        </div>
      </div>

      <div className={styles.chartArea}>
        <div ref={containerRef} className={styles.chart} />
        {loading && <div className={styles.overlay}>차트 불러오는 중…</div>}
        {!loading && error && <div className={styles.overlay}>차트를 불러오지 못했습니다.</div>}
        {!loading && !error && (!candles || candles.length === 0) && (
          <div className={styles.overlay}>차트 데이터가 없습니다.</div>
        )}
      </div>

      {analysisPrice != null && (
        <p className={styles.legend}>
          <span className={styles.legendLine} aria-hidden="true" /> 점선 = 분석시점가{' '}
          {formatPrice(analysisPrice)}
          <span className={styles.delayed}> · 지연 시세(약 15~20분) 기준</span>
        </p>
      )}
    </section>
  )
}
