/**
 * Yahoo Finance 시세/차트 조회 코어 로직.
 * Vercel 서버리스 함수(api/quote.ts)와 Vite 개발 미들웨어(vite.config.ts)가 공유한다.
 * (브라우저가 아닌 서버/Node 환경에서만 실행 — CORS 회피 목적)
 */

const ALLOWED_INTERVALS = new Set(['1d', '1wk', '1mo'])
const ALLOWED_RANGES = new Set(['1mo', '3mo', '6mo', '1y', '2y', '5y', '10y', 'max'])

export interface Candle {
  time: number // unix seconds
  open: number
  high: number
  low: number
  close: number
}

export interface QuoteResult {
  symbol: string
  price: number | null
  previousClose: number | null
  marketTime: number | null // unix seconds
  currency: string
  candles: Candle[]
}

/** HTTP 상태코드를 동반한 조회 오류 */
export class QuoteError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
    this.name = 'QuoteError'
  }
}

export interface QuoteParams {
  ticker: string
  market: string
  interval: string
  range: string
}

function suffixFor(market: string): string {
  // 코스닥은 .KQ, 그 외(코스피 등)는 .KS
  return market.toUpperCase() === 'KOSDAQ' ? '.KQ' : '.KS'
}

export async function getQuote(params: QuoteParams): Promise<QuoteResult> {
  const ticker = String(params.ticker ?? '').trim()
  const market = String(params.market ?? 'KOSPI').trim()
  const interval = String(params.interval ?? '1wk').trim()
  const range = String(params.range ?? '2y').trim()

  if (!/^\d{6}$/.test(ticker)) throw new QuoteError(400, 'ticker는 6자리 숫자여야 합니다.')
  if (!ALLOWED_INTERVALS.has(interval)) throw new QuoteError(400, `허용되지 않은 interval: ${interval}`)
  if (!ALLOWED_RANGES.has(range)) throw new QuoteError(400, `허용되지 않은 range: ${range}`)

  const symbol = `${ticker}${suffixFor(market)}`
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}` +
    `?interval=${interval}&range=${range}`

  const upstream = await fetch(url, {
    headers: {
      // Yahoo는 기본 UA 요청을 종종 차단하므로 브라우저 UA를 명시한다.
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
        '(KHTML, like Gecko) Chrome/120.0 Safari/537.36',
      Accept: 'application/json',
    },
  })

  if (!upstream.ok) throw new QuoteError(502, `Yahoo 응답 오류 (${upstream.status})`)

  const json: any = await upstream.json()
  const result = json?.chart?.result?.[0]
  if (!result) {
    const desc = json?.chart?.error?.description ?? '데이터 없음'
    throw new QuoteError(404, `시세를 찾을 수 없습니다: ${desc}`)
  }

  const meta = result.meta ?? {}
  const timestamps: number[] = result.timestamp ?? []
  const quote = result.indicators?.quote?.[0] ?? {}
  const opens: (number | null)[] = quote.open ?? []
  const highs: (number | null)[] = quote.high ?? []
  const lows: (number | null)[] = quote.low ?? []
  const closes: (number | null)[] = quote.close ?? []

  const candles: Candle[] = []
  for (let i = 0; i < timestamps.length; i++) {
    const o = opens[i]
    const h = highs[i]
    const l = lows[i]
    const c = closes[i]
    // 미체결/결측 구간은 건너뛴다(추측으로 채우지 않음).
    if (o == null || h == null || l == null || c == null) continue
    candles.push({ time: timestamps[i], open: o, high: h, low: l, close: c })
  }

  return {
    symbol,
    price: meta.regularMarketPrice ?? null,
    previousClose: meta.chartPreviousClose ?? null,
    marketTime: meta.regularMarketTime ?? null,
    currency: meta.currency ?? 'KRW',
    candles,
  }
}
