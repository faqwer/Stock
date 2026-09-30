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
import { pathToFileURL } from 'node:url'

import { getToken, kisConfig, commonHeaders } from '../engine/kis/auth.mjs'
import { acquire } from '../engine/kis/limiter.mjs'
import { cachePath } from '../engine/paths.mjs'

/**
 * ⚠️ `cache/fundamentals/`가 **아니다.** 그 경로는 `fundamental-analyst`(LLM)가 자기 **판정**을
 * (`cachedAt`·`grade`·`tradeAllowed`) 쓰는 곳이고 `trade-strategist`가 그걸 게이트로 읽는다.
 * 이 스크립트의 **원시 스냅샷**을 같은 경로에 쓰면 `build-plan`이 매일 덮어써
 * 에이전트의 `tradeAllowed: false`가 소리 없이 사라진다. 산출물이 다르므로 경로를 가른다.
 */
const CACHE_DIR = cachePath('fundamentals-raw')
const TTL_MS = 30 * 86400_000

/**
 * 캐시 스키마 버전. **올리면 이전 캐시는 미스로 처리된다.**
 * 2: 손익계산서·대차대조표 추가(영업이익 절대값·자본총계). D 게이트가 이 둘을 요구하는데
 *    v1 캐시에는 없어서, 버전 없이 두면 게이트가 "자본총계 없음"으로 전 종목을 fail-closed
 *    배제한다 — 시스템이 조용히 멈춘다.
 * 3: `fiscalYearEndMonth` 추가. 손익계산서가 **누적(YTD)** 값이라 분기 영업이익을 복원해야
 *    하는데, 회계연도 경계를 결산월 없이는 가를 수 없다.
 */
const SCHEMA = 3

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

/**
 * 재무 조회 타임아웃 (BH R3) — 느린 조회 축(`quote.mjs::CANDLE_TIMEOUT_MS`·`fetch-market-pulse` 와 같은 값).
 * 없으면 무응답 서버 하나가 1단계 재무 워밍·2단계 build-plan 을 무한 대기시킨다. 실패 처리
 * (→ `incomplete`/`{}`)는 호출부가 이미 소유한다 — 여기서 태깅하지 않는다(워밍은 실패를 삼킨다).
 */
const FIN_TIMEOUT_MS = 15_000

async function fetchKis(path, trId, ticker, kis, token, extra = {}) {
  await acquire()
  const url = new URL(`${kis.baseUrl}${path}`)
  url.searchParams.set('FID_DIV_CLS_CODE', '1') // 분기
  url.searchParams.set('fid_cond_mrkt_div_code', 'J')
  url.searchParams.set('fid_input_iscd', ticker)
  for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v)
  const res = await fetch(url, { headers: commonHeaders(kis, token, trId), signal: AbortSignal.timeout(FIN_TIMEOUT_MS) })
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
  const res = await fetch(url, { headers: commonHeaders(kis, token, 'FHKST01010100'), signal: AbortSignal.timeout(FIN_TIMEOUT_MS) })
  const j = await res.json().catch(() => ({}))
  if (j?.rt_cd !== '0') return {}
  const o = j.output ?? {}
  return {
    per: num(o.per),
    pbr: num(o.pbr),
    marketCap: num(o.hts_avls) != null ? num(o.hts_avls) * 100_000_000 : null, // 시가총액(억) → 원
    currentPrice: num(o.stck_prpr),
    // 결산월. 손익계산서의 누적(YTD) 값을 분기로 되돌릴 때 회계연도 경계를 가른다.
    // 2026-08-06 실측: 확인한 6종목 전부 '12'(역년)였으나, 결산월이 다른 회사가 있으므로
    // 값을 읽어 쓴다 — 역년이라고 가정하면 3월 결산 회사의 분기 복원이 조용히 틀어진다.
    fiscalYearEndMonth: /^(0?[1-9]|1[0-2])$/.test(o.stac_month ?? '') ? Number(o.stac_month) : null,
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
    fiscalYearEndMonth: val.fiscalYearEndMonth ?? null,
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
    },
    // 원시 최신 스냅샷도 유지 (LLM 프롬프트에서는 미사용, 디버그·재해석용)
    _raw: { ratio: r, stability: s, profit: pf, income: inc, balance: bs },
  }
}

/**
 * D 게이트가 반드시 필요로 하는 지표. 하나라도 없으면 **캐시하지 않는다.**
 *
 * 일시 장애나 업종별 필드 차이로 빈 응답이 오면 `rt_cd=0 · output=[]`가 되어 전 필드가
 * `null`인 스냅샷이 만들어진다. 그걸 캐시에 굳히면 **30일짜리 무조건 배제**가 고착돼,
 * `schema` 버전이 막으려던 "조용한 정지"를 그대로 재현한다 — 게이트 실패보다 나쁜 것이
 * 캐시된 게이트 실패다. 캐시하지 않으면 다음 실행에서 다시 시도한다.
 *
 * 분기 2개를 복원하려면 누적 기간이 **3개** 필요하다(최근 2개 각각에 직전 기간이 있어야 한다).
 */
function gateCriticalMissing(d) {
  if (!Number.isFinite(d.stability?.debtRatioPct)) return 'stability.debtRatioPct'
  if (!Number.isFinite(d.stability?.totalEquity)) return 'stability.totalEquity'
  if (!Number.isInteger(d.fiscalYearEndMonth)) return 'fiscalYearEndMonth'
  const p = d.history?.period
  const o = d.history?.operatingIncome
  if (!Array.isArray(p) || !Array.isArray(o) || p.length < 3 || o.length < 3) return 'history.operatingIncome'
  return null
}

/**
 * 종목 1건의 재무 스냅샷. 캐시 히트면 KIS 호출 0건, 미스면 6건.
 *
 * 수집은 됐지만 게이트 필수 지표가 빠진 경우 `incomplete`를 달아 **캐시하지 않고** 반환한다.
 * 호출자(`build-plan`)의 게이트가 fail-closed라 그날 그 종목만 제외되고, 다음 실행에서
 * 다시 시도한다. 네트워크·인증 실패는 예외로 던진다.
 */
export async function getFundamentals(ticker, { refresh = false } = {}) {
  if (!/^\d{6}$/.test(String(ticker))) throw new Error(`국내 ticker는 6자리 숫자여야 합니다: ${ticker}`)
  if (!refresh) {
    const cached = readCache(ticker)
    if (cached) return cached
  }
  const data = await collect(ticker)
  const missing = gateCriticalMissing(data)
  if (missing) {
    data.incomplete = missing
    return data
  }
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
  const data = await getFundamentals(ticker, { refresh: args.includes('--refresh') })
  if (data.incomplete) process.stderr.write(`[미캐시] 필수 지표 누락: ${data.incomplete}\n`)
  process.stdout.write(JSON.stringify(data, null, 2) + '\n')
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((e) => {
    process.stderr.write(`[financial-snapshot] ${e.message}\n`)
    process.exit(1)
  })
}
