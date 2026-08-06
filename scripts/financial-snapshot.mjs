#!/usr/bin/env node
/**
 * 재무 원시지표 수집 (docs/ARCHITECTURE.md §2.1-4)
 *
 * KIS 재무비율·안정성·수익성·손익계산서·대차대조표 API로 종목당 재무 요약을 수집·캐시한다.
 * cache/fundamentals/<ticker>.json (TTL 30일). LLM(fundamental-analyst)는 이 요약만 받고,
 * 원시 API 응답은 다루지 않는다.
 *
 * 사용:
 *   node --env-file=.env scripts/financial-snapshot.mjs <ticker> [--refresh]
 *
 * `build-plan.mjs`의 재무 D 게이트(WORK-2026-08-06 §2.3-D)가 `getFundamentals()`를
 * **같은 프로세스에서** import해 쓴다. 하위 프로세스로 spawn하지 않는다 — rate limiter가
 * 프로세스 스코프라 분리하면 초당 한도를 두 배로 밟는다.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { getToken, kisConfig, commonHeaders } from '../engine/kis/auth.mjs'
import { acquire } from '../engine/kis/limiter.mjs'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const CACHE_DIR = join(ROOT, 'cache', 'fundamentals')
const TTL_MS = 30 * 86400_000

/**
 * 캐시 스키마 버전. **올리면 이전 캐시는 미스로 처리된다.**
 * 2: 손익계산서·대차대조표 추가(영업이익 절대값·자본총계). D 게이트가 이 둘을 요구하는데
 *    v1 캐시에는 없어서, 버전 없이 두면 게이트가 "자본총계 없음"으로 전 종목을 fail-closed
 *    배제한다 — 시스템이 조용히 멈춘다.
 */
const SCHEMA = 2

const cachePathOf = (ticker) => join(CACHE_DIR, `${ticker}.json`)

function readCache(ticker) {
  const p = cachePathOf(ticker)
  if (!existsSync(p)) return null
  try {
    const j = JSON.parse(readFileSync(p, 'utf8'))
    if (j?.schema !== SCHEMA) return null
    if (Date.now() - Number(j.fetchedAt ?? 0) < TTL_MS) return j
  } catch {
    /* corrupt */
  }
  return null
}

function writeCache(ticker, data) {
  const p = cachePathOf(ticker)
  mkdirSync(dirname(p), { recursive: true })
  const tmp = `${p}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
  renameSync(tmp, p)
}

function num(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

async function fetchKis(path, trId, ticker, kis, token, extra = {}) {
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

async function fetchQuoteValuation(ticker, kis, token) {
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
    marketCap: num(o.hts_avls) != null ? num(o.hts_avls) * 100_000_000 : null, // 시가총액(억) → 원
    currentPrice: num(o.stck_prpr),
  }
}

async function collect(ticker) {
  const kis = kisConfig()
  const token = await getToken(kis)

  // 재무비율 (수익성·성장성): FHKST66430300
  const ratio = await fetchKis('/uapi/domestic-stock/v1/finance/financial-ratio', 'FHKST66430300', ticker, kis, token)
  // 안정성비율: FHKST66430600
  const stability = await fetchKis('/uapi/domestic-stock/v1/finance/stability-ratio', 'FHKST66430600', ticker, kis, token)
  // 수익성비율(마진): FHKST66430400
  const profit = await fetchKis('/uapi/domestic-stock/v1/finance/profit-ratio', 'FHKST66430400', ticker, kis, token)
  // 손익계산서: FHKST66430200 — 영업이익 **절대값**. 재무비율 API는 증감률만 주므로
  // "영업적자 2기 연속"을 판정할 수 없었다(2026-08-06 실호출 확인).
  const income = await fetchKis('/uapi/domestic-stock/v1/finance/income-statement', 'FHKST66430200', ticker, kis, token)
  // 대차대조표: FHKST66430100 — 자본총계(자본잠식 판정)·부채총계.
  const balance = await fetchKis('/uapi/domestic-stock/v1/finance/balance-sheet', 'FHKST66430100', ticker, kis, token)
  // 시세 API에서 per/pbr/시가총액 보강
  const val = await fetchQuoteValuation(ticker, kis, token)

  const latest = (arr) => arr[0] ?? {} // 응답은 최신 앞

  const r = latest(ratio)
  const s = latest(stability)
  const pf = latest(profit)
  const inc = latest(income)
  const bs = latest(balance)

  return {
    ticker,
    schema: SCHEMA,
    fetchedAt: Date.now(),
    period: r.stac_yymm ?? inc.stac_yymm ?? null,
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
      totalEquity: num(bs.total_cptl), // 자본총계(억원). ≤ 0이면 자본잠식
      totalLiabilities: num(bs.total_lblt),
      totalAssets: num(bs.total_aset),
    },
    history: {
      // ⚠️ KIS 응답은 **누적(YTD)** 값이다 — 202603은 2026년 1분기 누적, 202512는 2025년 연간 누적.
      //    최신이 앞. D 게이트는 "최근 2개 기간이 모두 적자"를 본다.
      period: income.map((q) => q.stac_yymm ?? null),
      operatingIncome: income.map((q) => num(q.bsop_prti)),
      revenue: income.map((q) => num(q.sale_account)),
      netIncome: income.map((q) => num(q.thtr_ntin)),
      revenueLatest: num(inc.sale_account),
      opIncomeLatest: num(inc.bsop_prti),
      netIncomeLatest: num(inc.thtr_ntin),
    },
    // 원시 최신 스냅샷도 유지 (LLM 프롬프트에서는 미사용, 디버그·재해석용)
    _raw: { ratio: r, stability: s, profit: pf, income: inc, balance: bs },
  }
}

/**
 * 종목 1건의 재무 스냅샷. 캐시 히트면 KIS 호출 0건, 미스면 6건.
 * 실패는 예외로 던진다 — 호출자가 fail-closed(해당 종목 제외)로 다룬다.
 */
export async function getFundamentals(ticker, { refresh = false } = {}) {
  if (!/^\d{6}$/.test(String(ticker))) throw new Error(`국내 ticker는 6자리 숫자여야 합니다: ${ticker}`)
  if (!refresh) {
    const cached = readCache(ticker)
    if (cached) return cached
  }
  const data = await collect(ticker)
  writeCache(ticker, data)
  return data
}

async function main() {
  const args = process.argv.slice(2)
  const ticker = args.find((a) => /^\d{6}$/.test(a))
  if (!ticker) {
    process.stderr.write('사용: node --env-file=.env scripts/financial-snapshot.mjs <ticker6자리> [--refresh]\n')
    process.exit(2)
  }
  const refresh = args.includes('--refresh')
  if (!refresh && readCache(ticker)) {
    process.stderr.write(`[cache hit] ${ticker}\n`)
  }
  const data = await getFundamentals(ticker, { refresh })
  process.stdout.write(JSON.stringify(data, null, 2) + '\n')
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((e) => {
    process.stderr.write(`[financial-snapshot] ${e.message}\n`)
    process.exit(1)
  })
}
