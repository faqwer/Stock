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

// 재시도 정책: 최초 1회 + 재시도 2회. 백오프는 시도 사이 지연(ms).
const MAX_ATTEMPTS = 3
const BACKOFF_MS = [600, 1500]

/** 상태코드별 사용자용 기본 메시지(프록시가 error 본문을 주지 않을 때의 폴백) */
function fallbackMessage(status: number): string {
  if (status === 404) return '해당 종목의 시세를 찾을 수 없습니다.'
  if (status === 400) return '잘못된 시세 요청입니다.'
  if (status === 429) return '시세 요청이 많아 잠시 후 다시 시도해 주세요.'
  if (status >= 500) return '시세 서버 오류로 불러오지 못했습니다.'
  return `시세를 불러오지 못했습니다. (${status})`
}

/** abort 가능한 지연 — 종목 변경/언마운트 시 대기를 즉시 취소 */
function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException('Aborted', 'AbortError'))
    const t = setTimeout(resolve, ms)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(t)
        reject(new DOMException('Aborted', 'AbortError'))
      },
      { once: true },
    )
  })
}

type AttemptResult =
  | { ok: true; data: QuoteData }
  | { ok: false; retryable: boolean; message: string }

/**
 * 선택된 종목의 라이브(지연) 시세 + 차트 캔들을 /api/quote 프록시에서 조회.
 *
 * 일시적 실패(429 토큰 rate-limit, 5xx, 네트워크 단절)는 백오프로 자동 재시도하고,
 * 영구적 실패(400 잘못된 요청, 404 종목없음)는 즉시 중단해 불필요한 재시도를 막는다.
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
    const params = new URLSearchParams({
      ticker,
      market,
      interval,
      range: RANGE_FOR[interval],
    })
    const url = `${import.meta.env.BASE_URL}api/quote?${params}`

    // 1회 시도: 성공/실패와 재시도 가능 여부를 판별해 반환. AbortError는 상위로 전파.
    async function attemptOnce(): Promise<AttemptResult> {
      try {
        const res = await fetch(url, { signal: controller.signal })
        if (res.ok) {
          return { ok: true, data: (await res.json()) as QuoteData }
        }
        const body = await res.json().catch(() => null)
        // 429(토큰 rate-limit)·5xx(서버 일시 오류)만 재시도. 4xx는 재시도 무의미.
        const retryable = res.status === 429 || res.status >= 500
        return {
          ok: false,
          retryable,
          message: body?.error ?? fallbackMessage(res.status),
        }
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') throw e
        // fetch 자체 실패(네트워크 단절 등) — 재시도 대상
        return { ok: false, retryable: true, message: '네트워크 오류로 시세를 불러오지 못했습니다.' }
      }
    }

    async function load() {
      setLoading(true)
      setError(null)
      try {
        for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
          const result = await attemptOnce()
          if (cancelled) return

          if (result.ok) {
            setData(result.data)
            setError(null)
            return
          }

          const canRetry = result.retryable && attempt < MAX_ATTEMPTS - 1
          if (!canRetry) {
            setError(result.message)
            setData(null)
            return
          }
          // 재시도 전 백오프 대기(취소되면 AbortError로 빠져나감)
          await delay(BACKOFF_MS[attempt] ?? 1500, controller.signal)
        }
      } catch (e) {
        // AbortError(종목 변경/언마운트)는 조용히 무시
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
