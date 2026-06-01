import { useState, useEffect } from 'react'

export interface Candle {
  time: number // unix seconds
  open: number
  high: number
  low: number
  close: number
}

export interface QuoteData {
  symbol: string
  price: number | null
  previousClose: number | null
  marketTime: number | null // unix seconds
  currency: string
  candles: Candle[]
}

export type ChartInterval = '1wk' | '1mo'

interface UseQuoteState {
  data: QuoteData | null
  loading: boolean
  error: string | null
}

const RANGE_FOR: Record<ChartInterval, string> = {
  '1wk': '2y', // 주봉: 2년
  '1mo': '10y', // 월봉: 10년
}

/**
 * 선택된 종목의 라이브(지연) 시세 + 차트 캔들을 /api/quote 프록시에서 조회.
 *
 * App.tsx의 loadReport 패턴(fetch + loading/error state)을 훅으로 일반화한 것.
 * 시세 조회가 실패해도 리포트 본문 렌더에는 영향을 주지 않도록 호출 측에서 degrade 처리한다.
 */
export function useQuote(
  ticker: string | null,
  market: string | null,
  interval: ChartInterval,
): UseQuoteState {
  const [data, setData] = useState<QuoteData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!ticker || !market) {
      setData(null)
      setError(null)
      setLoading(false)
      return
    }

    let cancelled = false
    const controller = new AbortController()

    async function load() {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams({
          ticker: ticker as string,
          market: market as string,
          interval,
          range: RANGE_FOR[interval],
        })
        const res = await fetch(`${import.meta.env.BASE_URL}api/quote?${params}`, {
          signal: controller.signal,
        })
        if (!res.ok) {
          const body = await res.json().catch(() => null)
          throw new Error(body?.error ?? `시세를 불러오지 못했습니다. (${res.status})`)
        }
        const json: QuoteData = await res.json()
        if (!cancelled) setData(json)
      } catch (e) {
        if (cancelled || (e instanceof DOMException && e.name === 'AbortError')) return
        setError(e instanceof Error ? e.message : '시세 조회 중 알 수 없는 오류')
        setData(null)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [ticker, market, interval])

  return { data, loading, error }
}
