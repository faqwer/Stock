#!/usr/bin/env node
/**
 * 시장 국면 지표 수집기 (docs/ARCHITECTURE.md §2.1-3)
 *
 * KOSPI/KOSDAQ 지수 현재가·이평(5/20/60일)·20일선 상회 연속일수·거래대금 등을 계산.
 * LLM(market-regime-analyst)에는 이 요약 JSON만 전달 — 원시 캔들 금지.
 *
 * 사용:
 *   node --env-file=.env scripts/market-indicators.mjs
 *
 * 출력(stdout, JSON):
 *   {
 *     asOfDate, asOfTime,
 *     KOSPI:  { current, changePct, ma5, ma20, ma60, aboveMA20Days, ... },
 *     KOSDAQ: { ... }
 *   }
 */

import { kstParts } from '../engine/calendar.mjs'
import { getToken, kisConfig, commonHeaders } from '../engine/kis/auth.mjs'
import { acquire } from '../engine/kis/limiter.mjs'

const INDICES = [
  { key: 'KOSPI', code: '0001' },
  { key: 'KOSDAQ', code: '1001' },
]

function num(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function yyyymmdd(d) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}${m}${day}`
}

async function getIndexPrice(code, kis, token) {
  await acquire()
  const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/quotations/inquire-index-price`)
  url.searchParams.set('FID_COND_MRKT_DIV_CODE', 'U')
  url.searchParams.set('FID_INPUT_ISCD', code)
  const res = await fetch(url, { headers: commonHeaders(kis, token, 'FHPUP02100000') })
  const j = await res.json()
  if (j.rt_cd !== '0') throw new Error(`지수 현재가 조회 실패: ${j.msg1}`)
  const o = j.output ?? {}
  return {
    current: num(o.bstp_nmix_prpr),
    changePct: num(o.bstp_nmix_prdy_ctrt),
    change: num(o.bstp_nmix_prdy_vrss),
    open: num(o.bstp_nmix_oprc),
    high: num(o.bstp_nmix_hgpr),
    low: num(o.bstp_nmix_lwpr),
    volumeShares: num(o.acml_vol),
    tradeValueKRW: num(o.acml_tr_pbmn),
  }
}

async function getIndexCandles(code, kis, token, days = 90) {
  await acquire()
  const today = new Date()
  const from = new Date(today.getTime() - days * 2 * 86400_000) // 여유
  const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/quotations/inquire-index-daily-price`)
  url.searchParams.set('FID_COND_MRKT_DIV_CODE', 'U')
  url.searchParams.set('FID_INPUT_ISCD', code)
  url.searchParams.set('FID_INPUT_DATE_1', yyyymmdd(from))
  url.searchParams.set('FID_INPUT_DATE_2', yyyymmdd(today))
  url.searchParams.set('FID_PERIOD_DIV_CODE', 'D')
  const res = await fetch(url, { headers: commonHeaders(kis, token, 'FHPUP02120000') })
  const j = await res.json()
  if (j.rt_cd !== '0') throw new Error(`지수 일봉 조회 실패: ${j.msg1}`)
  return (j.output2 ?? []).map((r) => ({
    date: r.stck_bsop_date,
    close: num(r.bstp_nmix_prpr),
    open: num(r.bstp_nmix_oprc),
    high: num(r.bstp_nmix_hgpr),
    low: num(r.bstp_nmix_lwpr),
  }))
}

function sma(values, period) {
  if (values.length < period) return null
  const slice = values.slice(0, period)
  return slice.reduce((a, b) => a + b, 0) / period
}

/** 최신 캔들부터 거슬러 종가가 N일 이평보다 위인 연속 일수. */
function daysAboveMA(closes, period) {
  let count = 0
  for (let i = 0; i + period <= closes.length; i++) {
    const ma = sma(closes.slice(i), period)
    if (closes[i] > ma) count++
    else break
  }
  return count
}

async function analyze(idx, kis, token) {
  const [price, candles] = [await getIndexPrice(idx.code, kis, token), await getIndexCandles(idx.code, kis, token)]
  const closes = candles.map((c) => c.close).filter((v) => v != null)
  const ma5 = sma(closes, 5)
  const ma20 = sma(closes, 20)
  const ma60 = sma(closes, 60)
  const aboveMA20Days = daysAboveMA(closes, 20)
  const aboveMA60Days = daysAboveMA(closes, 60)

  // 최근 5거래일 평균 등락률
  const recent5 = closes.slice(0, 6)
  const changes5d =
    recent5.length >= 2
      ? Number((((recent5[0] - recent5[recent5.length - 1]) / recent5[recent5.length - 1]) * 100).toFixed(2))
      : null

  return {
    ...price,
    ma5: ma5 != null ? Number(ma5.toFixed(2)) : null,
    ma20: ma20 != null ? Number(ma20.toFixed(2)) : null,
    ma60: ma60 != null ? Number(ma60.toFixed(2)) : null,
    priceVsMA5Pct: ma5 && price.current ? Number((((price.current - ma5) / ma5) * 100).toFixed(2)) : null,
    priceVsMA20Pct: ma20 && price.current ? Number((((price.current - ma20) / ma20) * 100).toFixed(2)) : null,
    priceVsMA60Pct: ma60 && price.current ? Number((((price.current - ma60) / ma60) * 100).toFixed(2)) : null,
    aboveMA20Days,
    aboveMA60Days,
    change5DPct: changes5d,
    sampleCandles: candles.length,
  }
}

async function main() {
  const kis = kisConfig()
  const token = await getToken(kis)
  const p = kstParts()
  const out = {
    asOfDate: `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`,
    asOfTime: `${String(p.hh).padStart(2, '0')}:${String(p.mm).padStart(2, '0')}`,
    source: 'kis',
  }
  for (const idx of INDICES) {
    out[idx.key] = await analyze(idx, kis, token)
  }
  process.stdout.write(JSON.stringify(out, null, 2) + '\n')
}

main().catch((e) => {
  process.stderr.write(`[market-indicators] ${e.message}\n`)
  process.exit(1)
})
