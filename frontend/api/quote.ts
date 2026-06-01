import type { VercelRequest, VercelResponse } from '@vercel/node'
import { getQuote, QuoteError } from './_yahoo'

/**
 * Yahoo Finance 시세/차트 프록시 (Vercel 서버리스 함수).
 *
 * 정적 프론트엔드에서 Yahoo를 직접 부르면 CORS로 차단되므로,
 * 이 함수가 서버측에서 대신 호출해 같은 출처로 돌려준다(키 불필요).
 *
 * 쿼리: ?ticker=005490&market=KOSPI&interval=1wk&range=2y
 * 응답: { symbol, price, previousClose, marketTime, currency, candles: [{time,open,high,low,close}] }
 * 주의: Yahoo는 비공식 엔드포인트 + 약 15~20분 지연 시세.
 */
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
