import { useEffect, useRef } from 'react'
import {
  CandlestickSeries,
  ColorType,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type UTCTimestamp,
} from 'lightweight-charts'

import type { Candle } from '../hooks/useQuote'
import type { Theme } from '../hooks/useTheme'
import styles from './CandleChart.module.css'

/**
 * 일봉 캔들 + 수평선 오버레이(손절·평단·익절·트리거).
 *
 * 색은 전부 index.css의 기존 CSS 변수에서 읽는다. lightweight-charts는 canvas라
 * CSS를 상속받지 못하므로 getComputedStyle로 값을 꺼내 옵션에 넣는다 —
 * 그래서 theme이 바뀌면 차트를 다시 만들어야 색이 따라온다(deps에 theme 포함).
 */

export interface ChartLine {
  price: number
  /** index.css에 이미 있는 변수명. 새 색을 하드코딩하지 않는다. */
  cssVar: string
  style: 'solid' | 'dashed' | 'dotted'
  title: string
  bold?: boolean
}

export interface ChartMarker {
  /** unix seconds. 캔들과 정확히 일치하는 시각만 넘어온다(호출자가 보장). */
  time: number
  text: string
}

interface Props {
  candles: Candle[]
  lines: ChartLine[]
  marker?: ChartMarker | null
  theme: Theme
  height?: number
}

const LINE_STYLE = {
  solid: LineStyle.Solid,
  dashed: LineStyle.Dashed,
  dotted: LineStyle.Dotted,
} as const

function cssVarValue(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return v || fallback
}

export default function CandleChart({ candles, lines, marker, theme, height = 320 }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el || candles.length === 0) return

    const bg = cssVarValue('--chart-bg', '#ffffff')
    const text = cssVarValue('--chart-text', '#6b7280')
    const grid = cssVarValue('--chart-grid', '#f3f4f6')
    const scaleBorder = cssVarValue('--chart-scale-border', '#e5e7eb')
    // 국내 관행: 상승=빨강(--chart-up), 하락=파랑(--chart-down). 뒤집지 않는다.
    const up = cssVarValue('--chart-up', '#dc2626')
    const down = cssVarValue('--chart-down', '#2563eb')

    const chart = createChart(el, {
      width: el.clientWidth,
      height,
      layout: {
        background: { type: ColorType.Solid, color: bg },
        textColor: text,
        attributionLogo: false,
      },
      grid: { vertLines: { color: grid }, horzLines: { color: grid } },
      rightPriceScale: { borderColor: scaleBorder },
      timeScale: { borderColor: scaleBorder, fixLeftEdge: true, fixRightEdge: true },
      localization: { locale: 'ko-KR' },
      handleScale: false,
      handleScroll: false,
    })

    const series = chart.addSeries(CandlestickSeries, {
      upColor: up,
      downColor: down,
      borderUpColor: up,
      borderDownColor: down,
      wickUpColor: up,
      wickDownColor: down,
    })

    // api/quote가 오름차순으로 정렬해 준다 — 여기서 다시 정렬하거나 시각을 보정하지 않는다.
    series.setData(candles.map((c) => ({ ...c, time: c.time as UTCTimestamp })))

    for (const line of lines) {
      series.createPriceLine({
        price: line.price,
        color: cssVarValue(line.cssVar, text),
        lineWidth: line.bold ? 2 : 1,
        lineStyle: LINE_STYLE[line.style],
        axisLabelVisible: true,
        title: line.title,
      })
    }

    if (marker) {
      // v5는 플러그인 함수다. series.setMarkers()는 존재하지 않는다.
      createSeriesMarkers(series, [
        {
          time: marker.time as UTCTimestamp,
          position: 'belowBar',
          shape: 'arrowUp',
          color: cssVarValue('--color-accent', '#2563eb'),
          text: marker.text,
        },
      ])
    }

    chart.timeScale().fitContent()

    // 고정 px 폭을 쓰면 좁은 화면에서 페이지가 가로로 넘친다. 컨테이너를 따라간다.
    const ro = new ResizeObserver(() => {
      chart.applyOptions({ width: el.clientWidth })
    })
    ro.observe(el)

    return () => {
      ro.disconnect()
      chart.remove() // 누수 방지
    }
  }, [candles, lines, marker, theme, height])

  if (candles.length === 0) {
    return <div className={styles.empty}>표시할 봉이 없습니다.</div>
  }

  return <div ref={containerRef} className={styles.chart} />
}
