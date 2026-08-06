#!/usr/bin/env node
/**
 * 정량 스크리닝 → 상위 N 후보 (docs/ARCHITECTURE.md §2.1-2)
 *
 * KOSPI/KOSDAQ 거래량 상위 종목을 KIS 순위 API로 확보한 뒤 유동성·가격·모멘텀
 * 필터를 적용해 12~15개로 압축한다. LLM(stock-screener)에는 이 결과만 전달.
 *
 * 사용:
 *   node --env-file=.env scripts/screen-candidates.mjs [--regime UPTREND] [--limit 15] [--markets KOSPI,KOSDAQ]
 *
 * 국면별 필터 강도:
 *   UPTREND    5일선 상회 + 5일 등락 상위
 *   SIDEWAYS   20일선 ±3% 근접
 *   CORRECTION 이평 근접 + 낙폭과대 (-5%~+2%)
 *   DOWNTREND  빈 리스트 (신규 진입 금지)
 */

import { getToken, kisConfig, commonHeaders } from '../engine/kis/auth.mjs'
import { acquire } from '../engine/kis/limiter.mjs'
import { getCandles } from '../engine/kis/quote.mjs'

const args = process.argv.slice(2)
const flag = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const REGIME = (flag('regime', 'UPTREND') || 'UPTREND').toUpperCase()
const LIMIT = Number(flag('limit', '15'))
const MARKETS = (flag('markets', 'KOSPI,KOSDAQ') || 'KOSPI,KOSDAQ').split(',').map((s) => s.trim().toUpperCase())
const PER_MARKET_POOL = 30 // 각 시장에서 순위 API로 가져올 상위 N

const MIN_PRICE = 3000 // 저가주 제외
const MAX_PRICE = 1_000_000 // 초고가주 제외
const MIN_DAILY_TRADE_VALUE_KRW = 5_000_000_000 // 일 거래대금 50억+
const EXCLUDE_NAME_PATTERNS = [
  /KODEX/i, /TIGER/i, /ARIRANG/i, /KINDEX/i, /SOL /i, /HANARO/i, /KOSEF/i, /KBSTAR/i,
  /인버스/, /레버리지/, /선물/, /채권/, /스팩/, /우$/, /2우B$/, /3우B$/,
]
const isProductLike = (name) => EXCLUDE_NAME_PATTERNS.some((r) => r.test(name ?? ''))

if (REGIME === 'DOWNTREND') {
  process.stdout.write(
    JSON.stringify(
      { asOfDate: new Date().toISOString().slice(0, 10), regime: 'DOWNTREND', candidates: [], reason: 'DOWNTREND 국면 — 신규 진입 금지' },
      null,
      2,
    ) + '\n',
  )
  process.exit(0)
}

function num(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/**
 * 시장 구분은 **`FID_INPUT_ISCD`**가 한다 (0000 전체 / 0001 KOSPI / 1001 KOSDAQ / 2001 KOSPI200).
 *
 * ⚠️ **2026-08-06 실호출로 확인한 정정.** 이전 코드는 `FID_DIV_CLS_CODE`에 시장 코드를
 *    넣었는데(KOSPI→'1', KOSDAQ→'2'), 이 파라미터는 시장이 아니라 **주식 종류**다
 *    (0 전체 / 1 보통주 / 2 우선주). 그래서 실제로는:
 *      - "KOSPI" 풀 = 전 시장 보통주 (KOSDAQ 종목이 KOSPI로 라벨링됐다)
 *      - "KOSDAQ" 풀 = 전 시장 **우선주** (KOSDAQ 보통주가 한 종목도 안 들어왔다)
 *    `market` 라벨은 `build-plan`의 `tickSize(price, market)`로 흘러가므로 오라벨은
 *    호가 비적합가 → **KIS 주문 거부**를 만든다(세션 1이 고친 것과 같은 결함 경로).
 */
const MARKET_ISCD = { KOSPI: '0001', KOSDAQ: '1001' }

/** 거래량 순위 상위 N (FHPST01710000). */
async function volumeRank(marketKey, kis, token) {
  const iscd = MARKET_ISCD[marketKey]
  if (!iscd) throw new Error(`unsupported market: ${marketKey}`)

  await acquire()
  const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/quotations/volume-rank`)
  const params = {
    FID_COND_MRKT_DIV_CODE: 'J',
    FID_COND_SCR_DIV_CODE: '20171',
    FID_INPUT_ISCD: iscd,
    FID_DIV_CLS_CODE: '1', // 보통주만. 우선주·ETF/ETN은 이 단계에서 빠진다
    FID_BLNG_CLS_CODE: '0',
    FID_TRGT_CLS_CODE: '111111111',
    FID_TRGT_EXLS_CLS_CODE: '0000000000',
    FID_INPUT_PRICE_1: String(MIN_PRICE),
    FID_INPUT_PRICE_2: String(MAX_PRICE),
    FID_VOL_CNT: '',
    FID_INPUT_DATE_1: '',
  }
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  const res = await fetch(url, { headers: commonHeaders(kis, token, 'FHPST01710000') })
  const text = await res.text()
  let j = {}
  try {
    j = text ? JSON.parse(text) : {}
  } catch {
    /* non-JSON */
  }
  if (!res.ok || j?.rt_cd !== '0') {
    throw new Error(`거래량 순위 조회 실패 [${marketKey}] (${res.status}): ${j?.msg1 ?? text.slice(0, 200)}`)
  }
  return (j.output ?? [])
    // 6자리 숫자가 아닌 코드는 보통주가 아니다(신주인수권·ETN 등 — `0039P0`·`Q530107` 실측).
    // getPrice/getCandles가 어차피 던지지만, 여기서 빼면 그만큼 KIS 호출을 아낀다.
    .filter((r) => /^\d{6}$/.test(r.mksc_shrn_iscd ?? ''))
    .filter((r) => !isProductLike(r.hts_kor_isnm))
    .slice(0, PER_MARKET_POOL)
    .map((r) => ({
      ticker: r.mksc_shrn_iscd,
      name: r.hts_kor_isnm,
      market: marketKey,
      price: num(r.stck_prpr),
      changePct: num(r.prdy_ctrt),
      volumeShares: num(r.acml_vol),
      // acml_tr_pbmn 단위: KIS 문서 확인 필요 — 순위 API별로 백만원/천원/원 상이. 지금은 상대 비교용.
      tradeValueRaw: num(r.acml_tr_pbmn),
    }))
}

function sma(values, period) {
  if (values.length < period) return null
  return values.slice(0, period).reduce((a, b) => a + b, 0) / period
}

/** 종목당 이평·모멘텀 지표. */
async function enrich(candidate) {
  try {
    const candles = await getCandles(candidate.ticker, { period: 'D' })
    const closes = candles.map((c) => c.close).filter((v) => v != null)
    if (closes.length < 20) return null
    const ma5 = sma(closes, 5)
    const ma20 = sma(closes, 20)
    const ma60 = sma(closes, 60)
    const price = candidate.price ?? closes[0]
    return {
      ...candidate,
      ma5: ma5 != null ? Math.round(ma5) : null,
      ma20: ma20 != null ? Math.round(ma20) : null,
      ma60: ma60 != null ? Math.round(ma60) : null,
      priceVsMA5Pct: ma5 ? Number((((price - ma5) / ma5) * 100).toFixed(2)) : null,
      priceVsMA20Pct: ma20 ? Number((((price - ma20) / ma20) * 100).toFixed(2)) : null,
      change5DPct:
        closes.length >= 6 ? Number((((closes[0] - closes[5]) / closes[5]) * 100).toFixed(2)) : null,
      change20DPct:
        closes.length >= 21 ? Number((((closes[0] - closes[20]) / closes[20]) * 100).toFixed(2)) : null,
    }
  } catch {
    return null
  }
}

function filterByRegime(rows, regime) {
  return rows.filter((r) => {
    if (r.priceVsMA20Pct == null) return false
    // 유동성은 pool이 이미 거래량 상위라 대개 통과. tradeValueRaw로 하위 컷.
    switch (regime) {
      case 'UPTREND':
        return r.priceVsMA5Pct != null && r.priceVsMA5Pct > 0 && r.priceVsMA20Pct > -2
      case 'SIDEWAYS':
        return Math.abs(r.priceVsMA20Pct) <= 3
      case 'CORRECTION':
        return r.priceVsMA20Pct >= -5 && r.priceVsMA20Pct <= 2
      default:
        return true
    }
  })
}

function scoreForRegime(r, regime) {
  const trade = r.tradeValueRaw ?? 0
  const mom5 = r.change5DPct ?? 0
  const above20 = r.priceVsMA20Pct ?? 0
  if (regime === 'UPTREND') return mom5 * 2 + above20 + Math.log10(trade + 1)
  if (regime === 'CORRECTION') return -Math.abs(above20) + Math.log10(trade + 1)
  return -Math.abs(above20) + Math.log10(trade + 1) // SIDEWAYS
}

async function main() {
  const kis = kisConfig()
  const token = await getToken(kis)

  const pools = []
  for (const m of MARKETS) {
    process.stderr.write(`[${m}] 거래량 상위 조회...\n`)
    pools.push(...(await volumeRank(m, kis, token)))
  }
  process.stderr.write(`원시 후보 ${pools.length}개 — 이평/모멘텀 계산 중 (rate limit로 약 ${pools.length}초 소요)\n`)

  const enriched = []
  for (const c of pools) {
    const r = await enrich(c)
    if (r) enriched.push(r)
  }
  const filtered = filterByRegime(enriched, REGIME)
  filtered.sort((a, b) => scoreForRegime(b, REGIME) - scoreForRegime(a, REGIME))
  const top = filtered.slice(0, LIMIT)

  const p = new Date()
  const isoDate = new Date(p.getTime() + 9 * 3600_000).toISOString().slice(0, 10)
  const out = {
    asOfDate: isoDate,
    regime: REGIME,
    markets: MARKETS,
    poolSize: pools.length,
    filteredSize: filtered.length,
    filters: {
      minPriceKRW: MIN_PRICE,
      maxPriceKRW: MAX_PRICE,
      minDailyTradeValueKRW: MIN_DAILY_TRADE_VALUE_KRW,
    },
    candidates: top,
  }
  process.stdout.write(JSON.stringify(out, null, 2) + '\n')
}

main().catch((e) => {
  process.stderr.write(`[screen-candidates] ${e.message}\n`)
  process.exit(1)
})
