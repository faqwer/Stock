import type { VercelRequest, VercelResponse } from '@vercel/node'

/**
 * Yahoo Finance 시세/차트 프록시 (Vercel 서버리스 함수) + 코어 로직.
 *
 * 정적 프론트엔드에서 Yahoo를 직접 부르면 CORS로 차단되므로,
 * 이 함수가 서버측에서 대신 호출해 같은 출처로 돌려준다(키 불필요).
 *
 * 주의: 이 파일은 **상대 import를 두지 않는다**. Vercel ESM 런타임에서 같은 폴더의
 * 모듈을 import하면 로드 시점에 해석 실패(FUNCTION_INVOCATION_FAILED)할 수 있어,
 * 코어 로직(getQuote/QuoteError)을 이 파일 안에 함께 둔다.
 * Vite 개발 미들웨어(vite.config.ts)는 여기서 getQuote를 가져와 공유한다
 * (`import type`로 들어오는 @vercel/node는 런타임에서 erase되므로 dev에 영향 없음).
 *
 * 쿼리: ?ticker=005490&market=KOSPI&interval=1wk&range=2y
 * 응답: { symbol, price, previousClose, marketTime, currency, candles: [{time,open,high,low,close}] }
 * Yahoo는 비공식 엔드포인트 + 약 15~20분 지연 시세.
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

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const data = await getQuote({
      ticker: String(req.query.ticker ?? ''),
      market: String(req.query.market ?? 'KOSPI'),
      interval: String(req.query.interval ?? '1wk'),
      range: String(req.query.range ?? '2y'),
    })
    // CDN 5분 캐시 — Yahoo 호출/무료 한도 절약, 지연 시세라 5분 캐시 무해.
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600')
    res.status(200).json(data)
  } catch (e) {
    if (e instanceof QuoteError) {
      res.status(e.status).json({ error: e.message })
    } else {
      res.status(500).json({ error: e instanceof Error ? e.message : '시세 조회 중 알 수 없는 오류' })
    }
  }
}
