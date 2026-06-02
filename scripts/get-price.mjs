#!/usr/bin/env node
/**
 * 종목 현재가 조회 CLI — 한국투자증권(KIS) Open API 사용.
 *
 * 에이전트(재무 분석가·전략가·프론트엔드)가 LLM 추측으로 currentPrice를
 * 채우는 문제를 막기 위한 단일 실행 스크립트. 프론트엔드 프록시
 * (`frontend/api/quote.ts`)와 **동일한 KIS 엔드포인트/심볼 규칙**을
 * Node 환경에 맞춰 옮긴 것.
 *
 * 사용:
 *   node --env-file=.env scripts/get-price.mjs <ticker> [market]
 *   (또는 환경변수가 이미 export 되어 있다면 --env-file 생략 가능)
 *
 *   - ticker: 6자리(KOSPI/KOSDAQ) 또는 미국 티커(NASDAQ/NYSE/AMEX)
 *   - market: KOSPI(기본) | KOSDAQ | NASDAQ | NYSE | AMEX
 *
 * 필수 환경변수:
 *   KIS_APP_KEY, KIS_APP_SECRET, KIS_BASE_URL
 *   (모의: https://openapivts.koreainvestment.com:29443 / 실전: https://openapi.koreainvestment.com:9443)
 *
 * 출력(stdout, JSON 한 줄):
 *   { ticker, market, symbol, price, previousClose, changePct,
 *     marketTime, marketTimeISO, currency, source: "kis-vts" | "kis-real" }
 *
 * 실패: 종료코드 1 + stderr 메시지.
 */

import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
if (args.length < 1) {
  process.stderr.write('Usage: node --env-file=.env scripts/get-price.mjs <ticker> [market]\n')
  process.exit(2)
}

const ticker = String(args[0]).trim()
const market = String(args[1] ?? 'KOSPI').trim().toUpperCase()

const baseUrl = (process.env.KIS_BASE_URL ?? '').trim().replace(/\/$/, '')
const appKey = (process.env.KIS_APP_KEY ?? '').trim()
const appSecret = (process.env.KIS_APP_SECRET ?? '').trim()
if (!baseUrl || !appKey || !appSecret) {
  process.stderr.write(
    '[get-price] KIS 환경변수가 비어 있습니다(KIS_BASE_URL/KIS_APP_KEY/KIS_APP_SECRET).\n' +
      '            `.env` 파일에 등록 후 `node --env-file=.env scripts/get-price.mjs ...` 로 실행하세요.\n',
  )
  process.exit(1)
}

const isVts = baseUrl.includes('openapivts')
const sourceTag = isVts ? 'kis-vts' : 'kis-real'

const DOMESTIC = new Set(['KOSPI', 'KOSDAQ'])
const OVERSEAS_EXCD = { NASDAQ: 'NAS', NYSE: 'NYS', AMEX: 'AMS', US: 'NAS' }

// ---------------------------------------------------------------------------
// 토큰 파일 캐시
// ---------------------------------------------------------------------------
// KIS access token은 24h 유효 + 발급이 1분당 1회로 제한된다. 이 스크립트는 매 호출이
// 별도 프로세스라 모듈 스코프 캐시가 공유되지 않으므로(예: 두 종목 연속 조회 시 두 번째가
// EGW00133 rate-limit에 걸림), OS 임시 디렉토리에 토큰을 파일로 캐시해 재사용한다.
// 프록시(frontend/api/quote.ts)의 모듈 캐시와 같은 정책(만료 60초 전 갱신).
// 파일에는 24h 만료 토큰만 담기며(앱키/시크릿 아님) 0600 권한으로 저장한다.
const TOKEN_CACHE_FILE = join(tmpdir(), 'kis-token-cache.json')

function readCachedToken(cacheKey) {
  try {
    const all = JSON.parse(readFileSync(TOKEN_CACHE_FILE, 'utf8'))
    const entry = all?.[cacheKey]
    const now = Math.floor(Date.now() / 1000)
    if (entry?.accessToken && entry.expiresAt - 60 > now) return entry.accessToken
  } catch {
    // 캐시 파일 없음/파손 — 무시하고 새로 발급
  }
  return null
}

function writeCachedToken(cacheKey, accessToken, expiresAt) {
  let all = {}
  try {
    all = JSON.parse(readFileSync(TOKEN_CACHE_FILE, 'utf8')) ?? {}
  } catch {
    // 기존 캐시 없음 — 새 객체로 시작
  }
  all[cacheKey] = { accessToken, expiresAt }
  try {
    writeFileSync(TOKEN_CACHE_FILE, JSON.stringify(all), { mode: 0o600 })
  } catch {
    // 캐시 기록 실패는 치명적이지 않음(다음 호출에서 재발급)
  }
}

async function getToken() {
  const cacheKey = baseUrl
  const cached = readCachedToken(cacheKey)
  if (cached) return cached

  const res = await fetch(`${baseUrl}/oauth2/tokenP`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'client_credentials',
      appkey: appKey,
      appsecret: appSecret,
    }),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    // 토큰 rate-limit(1분 1회)은 캐시가 있으면 거의 안 나지만, 캐시 만료 직후 동시 호출 시 가능
    const hint = text.includes('EGW00133')
      ? ' — 토큰 발급은 1분당 1회 제한입니다. 약 1분 후 재시도하세요(직전 호출의 캐시가 곧 재사용됩니다).'
      : ''
    throw new Error(`KIS 토큰 발급 실패 (${res.status}): ${text.slice(0, 200)}${hint}`)
  }
  const j = await res.json()
  if (!j?.access_token) throw new Error(`KIS 토큰 응답이 비어 있음: ${JSON.stringify(j).slice(0, 200)}`)
  const expiresIn = Number(j?.expires_in ?? 0)
  const expiresAt = Math.floor(Date.now() / 1000) + (expiresIn > 0 ? expiresIn : 86400)
  writeCachedToken(cacheKey, j.access_token, expiresAt)
  return j.access_token
}

function authHeaders(token, trId) {
  return {
    authorization: `Bearer ${token}`,
    appkey: appKey,
    appsecret: appSecret,
    tr_id: trId,
    custtype: 'P',
    'content-type': 'application/json; charset=utf-8',
  }
}

async function fetchDomestic() {
  if (!/^\d{6}$/.test(ticker)) throw new Error('국내 ticker는 6자리 숫자여야 합니다.')
  const token = await getToken()
  const url = new URL(`${baseUrl}/uapi/domestic-stock/v1/quotations/inquire-price`)
  url.searchParams.set('fid_cond_mrkt_div_code', 'J')
  url.searchParams.set('fid_input_iscd', ticker)
  const res = await fetch(url, { headers: authHeaders(token, 'FHKST01010100') })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`KIS 국내 현재가 조회 실패 (${res.status}): ${text.slice(0, 200)}`)
  }
  const j = await res.json()
  if (j?.rt_cd && j.rt_cd !== '0') throw new Error(`KIS 응답 오류: ${j.msg1 ?? '시세 없음'}`)
  const o = j?.output ?? {}
  return {
    symbol: ticker,
    price: num(o.stck_prpr),
    previousClose: num(o.stck_prdy_clpr ?? o.stck_sdpr),
    currency: 'KRW',
  }
}

async function fetchOverseas(excd) {
  const symbol = ticker.toUpperCase()
  if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(symbol)) throw new Error('해외 ticker 형식이 올바르지 않습니다.')
  const token = await getToken()
  const url = new URL(`${baseUrl}/uapi/overseas-price/v1/quotations/price`)
  url.searchParams.set('AUTH', '')
  url.searchParams.set('EXCD', excd)
  url.searchParams.set('SYMB', symbol)
  const res = await fetch(url, { headers: authHeaders(token, 'HHDFS00000300') })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`KIS 해외 현재가 조회 실패 (${res.status}): ${text.slice(0, 200)}`)
  }
  const j = await res.json()
  if (j?.rt_cd && j.rt_cd !== '0') throw new Error(`KIS 응답 오류: ${j.msg1 ?? '해외 시세 없음'}`)
  const o = j?.output ?? {}
  return {
    symbol,
    price: num(o.last),
    previousClose: num(o.base),
    currency: 'USD',
  }
}

function num(v) {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'string' ? Number(v) : v
  return Number.isFinite(n) ? n : null
}

async function main() {
  let data
  if (DOMESTIC.has(market)) {
    data = await fetchDomestic()
  } else if (OVERSEAS_EXCD[market]) {
    data = await fetchOverseas(OVERSEAS_EXCD[market])
  } else {
    throw new Error(`지원하지 않는 market: ${market}`)
  }

  const changePct =
    data.price != null && data.previousClose != null && data.previousClose !== 0
      ? Number((((data.price - data.previousClose) / data.previousClose) * 100).toFixed(2))
      : null
  const marketTime = Math.floor(Date.now() / 1000)

  const out = {
    ticker,
    market,
    symbol: data.symbol,
    price: data.price,
    previousClose: data.previousClose,
    changePct,
    marketTime,
    marketTimeISO: new Date(marketTime * 1000).toISOString(),
    currency: data.currency,
    source: sourceTag,
  }
  process.stdout.write(JSON.stringify(out) + '\n')
}

main().catch((e) => {
  process.stderr.write(`[get-price] ${e instanceof Error ? e.message : String(e)}\n`)
  process.exit(1)
})
