#!/usr/bin/env node
/**
 * 종목 현재가(지연 시세) 조회 CLI — Yahoo Finance 직접 호출.
 *
 * 에이전트(재무 분석가·전략가·프론트엔드)가 LLM 추측으로 currentPrice를
 * 채우는 문제를 막기 위해, 프론트엔드 프록시(`frontend/api/quote.ts`)와
 * **동일한 데이터 소스/심볼 규칙**을 그대로 옮긴 단일 실행 스크립트.
 *
 * 사용:
 *   node scripts/get-price.mjs <ticker> [market]
 *   - ticker: 6자리(KOSPI/KOSDAQ) 또는 미국 티커(NASDAQ/NYSE)
 *   - market: KOSPI(기본) | KOSDAQ | NASDAQ | NYSE
 *
 * 출력(stdout, JSON 한 줄):
 *   { ticker, market, symbol, price, previousClose, changePct,
 *     marketTime, marketTimeISO, currency, source: "yahoo-delayed" }
 *
 * 실패: 종료코드 1 + stderr에 에러 메시지.
 * Yahoo는 약 15~20분 지연 시세이며 비공식 엔드포인트이므로 UI/리포트에
 * "지연 시세" 표기를 함께 사용한다.
 */

const args = process.argv.slice(2)
if (args.length < 1) {
  process.stderr.write('Usage: node scripts/get-price.mjs <ticker> [market]\n')
  process.exit(2)
}

const ticker = String(args[0]).trim()
const market = String(args[1] ?? 'KOSPI').trim().toUpperCase()

function symbolFor(ticker, market) {
  if (market === 'KOSPI') {
    if (!/^\d{6}$/.test(ticker)) throw new Error('KOSPI ticker는 6자리 숫자여야 합니다.')
    return `${ticker}.KS`
  }
  if (market === 'KOSDAQ') {
    if (!/^\d{6}$/.test(ticker)) throw new Error('KOSDAQ ticker는 6자리 숫자여야 합니다.')
    return `${ticker}.KQ`
  }
  if (market === 'NASDAQ' || market === 'NYSE' || market === 'AMEX' || market === 'US') {
    if (!/^[A-Za-z][A-Za-z0-9.\-]{0,9}$/.test(ticker)) {
      throw new Error('US ticker 형식이 올바르지 않습니다.')
    }
    return ticker.toUpperCase()
  }
  throw new Error(`지원하지 않는 market: ${market}`)
}

async function main() {
  const symbol = symbolFor(ticker, market)
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}` +
    `?interval=1d&range=5d`

  const res = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
        '(KHTML, like Gecko) Chrome/120.0 Safari/537.36',
      Accept: 'application/json',
    },
  })

  if (!res.ok) {
    throw new Error(`Yahoo 응답 오류 (${res.status})`)
  }

  const json = await res.json()
  const result = json?.chart?.result?.[0]
  if (!result) {
    const desc = json?.chart?.error?.description ?? '데이터 없음'
    throw new Error(`시세를 찾을 수 없습니다: ${desc}`)
  }

  const meta = result.meta ?? {}
  const price = meta.regularMarketPrice ?? null
  const previousClose = meta.chartPreviousClose ?? meta.previousClose ?? null
  const marketTime = meta.regularMarketTime ?? null
  const currency = meta.currency ?? (market === 'KOSPI' || market === 'KOSDAQ' ? 'KRW' : 'USD')

  const changePct =
    typeof price === 'number' && typeof previousClose === 'number' && previousClose !== 0
      ? Number((((price - previousClose) / previousClose) * 100).toFixed(2))
      : null

  const out = {
    ticker,
    market,
    symbol,
    price,
    previousClose,
    changePct,
    marketTime,
    marketTimeISO: typeof marketTime === 'number' ? new Date(marketTime * 1000).toISOString() : null,
    currency,
    source: 'yahoo-delayed',
  }

  process.stdout.write(JSON.stringify(out) + '\n')
}

main().catch((e) => {
  process.stderr.write(`[get-price] ${e instanceof Error ? e.message : String(e)}\n`)
  process.exit(1)
})
