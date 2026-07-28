#!/usr/bin/env node
/**
 * 재무 원시지표 수집 (docs/ARCHITECTURE.md §2.1-4)
 *
 * KIS 재무비율·안정성비율 API로 종목당 재무 요약을 수집·캐시한다.
 * cache/fundamentals/<ticker>.json (TTL 30일). LLM(fundamental-analyst)는
 * 이 요약만 받고, 원시 API 응답은 다루지 않는다.
 *
 * 사용:
 *   node --env-file=.env scripts/financial-snapshot.mjs <ticker> [--refresh]
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { getToken, kisConfig, commonHeaders } from '../engine/kis/auth.mjs'
import { acquire } from '../engine/kis/limiter.mjs'

async function fetchQuoteValuation(kis, token) {
  await acquire()
  const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/quotations/inquire-price`)
  url.searchParams.set('fid_cond_mrkt_div_code', 'J')
  url.searchParams.set('fid_input_iscd', ticker)
  const res = await fetch(url, { headers: commonHeaders(kis, token, 'FHKST01010100') })
  const j = await res.json().catch(() => ({}))
  if (j?.rt_cd !== '0') return {}
  const o = j.output ?? {}
  return {
    per: num(o.per),
    pbr: num(o.pbr),
    marketCap: num(o.hts_avls) ? Number(o.hts_avls) * 100_000_000 : null, // 시가총액(억) → 원
    currentPrice: num(o.stck_prpr),
  }
}

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const CACHE_DIR = join(ROOT, 'cache', 'fundamentals')
const TTL_MS = 30 * 86400_000

const args = process.argv.slice(2)
const ticker = args.find((a) => /^\d{6}$/.test(a))
const forceRefresh = args.includes('--refresh')
if (!ticker) {
  process.stderr.write('사용: node --env-file=.env scripts/financial-snapshot.mjs <ticker6자리> [--refresh]\n')
  process.exit(2)
}

const cachePath = join(CACHE_DIR, `${ticker}.json`)

function readCache() {
  if (!existsSync(cachePath)) return null
  try {
    const j = JSON.parse(readFileSync(cachePath, 'utf8'))
    if (Date.now() - Number(j.fetchedAt ?? 0) < TTL_MS) return j
  } catch {
    /* corrupt */
  }
  return null
}

function writeCache(data) {
  mkdirSync(dirname(cachePath), { recursive: true })
  const tmp = `${cachePath}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
  renameSync(tmp, cachePath)
}

function num(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

async function fetchKis(path, trId, kis, token, extra = {}) {
  await acquire()
  const url = new URL(`${kis.baseUrl}${path}`)
  url.searchParams.set('FID_DIV_CLS_CODE', '1') // 분기
  url.searchParams.set('fid_cond_mrkt_div_code', 'J')
  url.searchParams.set('fid_input_iscd', ticker)
  for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v)
  const res = await fetch(url, { headers: commonHeaders(kis, token, trId) })
  const text = await res.text()
  let j = {}
  try {
    j = text ? JSON.parse(text) : {}
  } catch {
    /* non-JSON */
  }
  if (!res.ok || j?.rt_cd !== '0') {
    throw new Error(`KIS ${trId} 실패 (${res.status}): ${j?.msg1 ?? text.slice(0, 200)}`)
  }
  return Array.isArray(j.output) ? j.output : []
}

async function collect() {
  const kis = kisConfig()
  const token = await getToken(kis)

  // 재무비율 (수익성·성장성): FHKST66430300
  const ratio = await fetchKis('/uapi/domestic-stock/v1/finance/financial-ratio', 'FHKST66430300', kis, token)
  // 안정성비율: FHKST66430600
  const stability = await fetchKis('/uapi/domestic-stock/v1/finance/stability-ratio', 'FHKST66430600', kis, token)
  // 수익성비율(마진): FHKST66430400
  const profit = await fetchKis('/uapi/domestic-stock/v1/finance/profit-ratio', 'FHKST66430400', kis, token)
  // 시세 API에서 per/pbr/시가총액 보강
  const val = await fetchQuoteValuation(kis, token)

  const latest = (arr) => arr[0] ?? {} // 응답은 최신 앞

  const r = latest(ratio)
  const s = latest(stability)
  const pf = latest(profit)

  return {
    ticker,
    fetchedAt: Date.now(),
    period: r.stac_yymm ?? null,
    valuation: {
      per: val.per,
      pbr: val.pbr,
      eps: num(r.eps),
      bps: num(r.bps),
      marketCapKRW: val.marketCap,
      currentPrice: val.currentPrice,
    },
    profitability: {
      revenueGrowthPct: num(r.grs), // 매출액 성장률
      opIncomeGrowthPct: num(r.bsop_prfi_inrt), // 영업이익 성장률
      netIncomeGrowthPct: num(r.ntin_inrt), // 순이익 성장률
      grossMarginPct: num(pf.sale_totl_rate), // 매출액총이익률
      netMarginPct: num(pf.sale_ntin_rate), // 매출액순이익률
      roe: num(r.roe_val ?? pf.self_cptl_ntin_inrt), // 자기자본순이익률
      roa: num(pf.cptl_ntin_rate), // 총자산순이익률
    },
    stability: {
      debtRatioPct: num(s.lblt_rate ?? s.debt_rate),
      currentRatioPct: num(s.crnt_rate ?? s.current_rate),
      quickRatioPct: num(s.quck_rate ?? s.quick_rate),
      interestCoverage: num(s.intrst_cvrg_rate),
    },
    history: {
      revenueLatest: num(r.sale_account),
      opIncomeLatest: num(r.bsop_prfi),
      netIncomeLatest: num(r.thtr_ntin),
    },
    // 원시 최신 스냅샷도 유지 (LLM 프롬프트에서는 미사용, 디버그·재해석용)
    _raw: { ratio: r, stability: s, profit: pf },
  }
}

async function main() {
  if (!forceRefresh) {
    const cached = readCache()
    if (cached) {
      process.stderr.write(`[cache hit] ${ticker} (fetched ${new Date(cached.fetchedAt).toISOString()})\n`)
      process.stdout.write(JSON.stringify(cached, null, 2) + '\n')
      return
    }
  }
  const data = await collect()
  writeCache(data)
  process.stdout.write(JSON.stringify(data, null, 2) + '\n')
}

main().catch((e) => {
  process.stderr.write(`[financial-snapshot] ${e.message}\n`)
  process.exit(1)
})
