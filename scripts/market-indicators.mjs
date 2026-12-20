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
import { getToken, kisConfig, commonHeaders, exitCodeFor, noteTokenFailure } from '../engine/kis/auth.mjs'
import { acquire } from '../engine/kis/limiter.mjs'
import { DEFAULT_QUOTE_TIMEOUT_MS } from '../engine/kis/quote.mjs'
import { httpTimeoutMs, timeoutMessage } from '../engine/httpTimeout.mjs'
import { periodReturn } from '../engine/indicators.mjs'
import { pathToFileURL } from 'node:url'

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

/**
 * 지수 조회 1건 (BH R1·R3).
 *
 * ★ **타임아웃이 선결이다.** 없던 시절 서버가 TCP 만 붙고 무응답이면(09-29 관측 형태) 이 자식이
 *   무한 대기했고 부모 `spawnSync` 도 따라 매달렸다 — 재시도 루프가 제어권을 되찾을 수 없다.
 *   값은 `getPrice` 와 같은 env·기본값이다(새 env 금지).
 * ★ **일시/영구는 발생 지점에서 속성으로 가른다**(⛔ 메시지 파싱): fetch reject(본문 수신 중 타임아웃 포함)·
 *   5xx·`rt_cd !== '0'`(파라미터 고정 조회라 종목 데이터 조건이 없다 · Q1=A)은 `transient`,
 *   4xx·200 인데 JSON 이 아님은 영구다.
 */
async function fetchIndex(url, kis, token, trId, label) {
  const timeoutMs = httpTimeoutMs('KIS_QUOTE_TIMEOUT_MS', DEFAULT_QUOTE_TIMEOUT_MS)
  let res
  let text
  try {
    res = await fetch(url, { headers: commonHeaders(kis, token, trId), signal: AbortSignal.timeout(timeoutMs) })
    text = await res.text()
  } catch (e) {
    throw Object.assign(new Error(`${label} 실패: ${timeoutMessage(e, timeoutMs)}`), { transient: true })
  }
  if (!res.ok) {
    // 상태 코드를 싣는다 — 다음 장애에서 5xx 인지 200+rt_cd 인지의 실측 재료다(Q1).
    const err = new Error(`${label} 실패 (${res.status}): ${text.slice(0, 200)}`)
    // 토큰 무효(GJ)는 상태와 무관하게 일시 — 캐시를 폐기했으니 BH 재시도가 새 토큰으로 성공한다.
    if (noteTokenFailure(kis, token, text) || res.status >= 500) err.transient = true
    throw err
  }
  const j = JSON.parse(text) // 200 인데 JSON 이 아니면 SyntaxError — 영구(분류 불가를 일시로 접지 않는다)
  if (j?.rt_cd !== '0') {
    noteTokenFailure(kis, token, j) // GJ — 이 분기는 이미 일시다
    throw Object.assign(new Error(`${label} 실패: ${j?.msg1}`), { transient: true })
  }
  return j
}

async function getIndexPrice(code, kis, token) {
  await acquire()
  const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/quotations/inquire-index-price`)
  url.searchParams.set('FID_COND_MRKT_DIV_CODE', 'U')
  url.searchParams.set('FID_INPUT_ISCD', code)
  const j = await fetchIndex(url, kis, token, 'FHPUP02100000', '지수 현재가 조회')
  const o = j.output ?? {}
  return {
    current: num(o.bstp_nmix_prpr),
    changePct: num(o.bstp_nmix_prdy_ctrt),
    change: num(o.bstp_nmix_prdy_vrss),
    open: num(o.bstp_nmix_oprc),
    high: num(o.bstp_nmix_hgpr),
    low: num(o.bstp_nmix_lwpr),
    volumeShares: num(o.acml_vol),
    // 후보 AF — 지수 API 의 단위는 미측정이다(E-7 의 원 단위 실측은 순위 API 다) · 이름이 단위를 단정하지 않는다.
    tradeValueRaw: num(o.acml_tr_pbmn),
  }
}

/**
 * 지수 일봉 100건(최신순).
 *
 * ⚠️ `FID_INPUT_DATE_1`은 "조회 시작일"이 아니라 **기준일**이다. KIS는 이 날짜에서
 * **과거로** 100건을 돌려준다(범위 조회가 아니다). 여기에 과거 날짜를 넣으면 그 시점의
 * 옛 데이터가 오는데, `current`는 실시간 시세 API에서 오므로 **두 원천이 통째로 어긋난다.**
 * 실제로 180일 전을 넣었을 때 6개월 낡은 이평이 나와 이평 배열이 역전되고, 국면 판정이
 * 정반대(역배열 약세 → 정배열 강세)로 뒤집혔다. 기준일은 반드시 오늘이어야 한다.
 */
async function getIndexCandles(code, kis, token) {
  await acquire()
  const today = new Date()
  const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/quotations/inquire-index-daily-price`)
  url.searchParams.set('FID_COND_MRKT_DIV_CODE', 'U')
  url.searchParams.set('FID_INPUT_ISCD', code)
  url.searchParams.set('FID_INPUT_DATE_1', yyyymmdd(today))
  url.searchParams.set('FID_INPUT_DATE_2', yyyymmdd(today))
  url.searchParams.set('FID_PERIOD_DIV_CODE', 'D')
  const j = await fetchIndex(url, kis, token, 'FHPUP02120000', '지수 일봉 조회')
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

/**
 * 캔들이 현재 시세와 같은 시점인지. `current`는 실시간 API, 이평은 캔들 API에서 오므로
 * 둘의 시점이 어긋나면 지표 전체가 거짓이 된다 — 그런데 값 자체는 멀쩡해 보여서
 * 아무도 모른다. 실제로 6개월 어긋난 채 국면이 정반대로 뒤집힌 적이 있다.
 * 국면 판정은 이 지표만 보고 손절폭을 정하므로, 어긋나면 추측으로 메우지 않고 실패한다
 * (CLAUDE.md 운영규칙 1). 휴장·연휴를 감안해 5거래일치 여유를 둔다.
 */
const MAX_CANDLE_STALE_DAYS = 7

function assertCandlesFresh(name, candles) {
  const latest = candles[0]?.date
  if (!latest) throw new Error(`${name}: 지수 일봉이 비어 있다 — 국면 판정 불가`)
  const d = new Date(`${latest.slice(0, 4)}-${latest.slice(4, 6)}-${latest.slice(6, 8)}T00:00:00+09:00`)
  const ageDays = (Date.now() - d.getTime()) / 86400_000
  if (!(ageDays < MAX_CANDLE_STALE_DAYS)) {
    throw new Error(
      `${name}: 지수 일봉이 낡았다 (최신 ${latest}, ${Math.floor(ageDays)}일 전). ` +
        `현재가와 이평의 시점이 어긋나 국면 판정이 뒤집힐 수 있다 — 조회 파라미터를 확인하라.`,
    )
  }
}

/**
 * 지수 20·60일 수익률 (CN R3-1 · 하락장 전용 전략의 상대강도 기준) — 순수 함수 · KIS +0.
 * ★ **KST 실행일 봉을 먼저 버린다**(`BD` 와 같은 축) — 08:00 지수 일봉에 오늘 자리표시·부분 봉이
 *   오면 종목 쪽(`screen-candidates` 는 실행일 봉을 받지 않는다)과 창이 하루 어긋난다.
 * 입력은 최신순(KIS 응답 그대로) — 오름차순으로 뒤집어 `periodReturn` 에 넘긴다.
 * 값을 못 내면 `null` — ⛔ 0 으로 세탁하지 마라(rs 가 거짓 양수/음수가 된다).
 * @param {Array<{date: string, close: number|null}>} candles 최신순
 * @param {string} todayYmd `YYYYMMDD` (KST)
 */
export function indexReturns(candles, todayYmd) {
  const closes = (Array.isArray(candles) ? candles : [])
    .filter((c) => c && String(c.date) !== todayYmd)
    .map((c) => c.close)
    .reverse()
  // 결측 봉이 섞이면 창이 어긋난다 — 하나라도 비유한이면 그 수익률은 모른다.
  const ret = (n) => {
    const w = closes.slice(-(n + 1))
    return w.length === n + 1 && w.every((v) => typeof v === 'number' && Number.isFinite(v)) ? periodReturn(w, n) : null
  }
  return { ret20: ret(20), ret60: ret(60) }
}

async function analyze(idx, kis, token, todayYmd) {
  const [price, candles] = [await getIndexPrice(idx.code, kis, token), await getIndexCandles(idx.code, kis, token)]
  assertCandlesFresh(idx.key, candles)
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
    ...indexReturns(candles, todayYmd),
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
  const todayYmd = out.asOfDate.replaceAll('-', '')
  for (const idx of INDICES) {
    out[idx.key] = await analyze(idx, kis, token, todayYmd)
  }
  process.stdout.write(JSON.stringify(out, null, 2) + '\n')
}

// CLI 진입점 가드 — 게이트가 `indexReturns` 를 import 할 때 KIS 를 부르지 않게(CN G-CN4).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    process.stderr.write(`[market-indicators] ${e.message}\n`)
    // 일시 장애면 75 — 부모(premarket)가 재시도 여부를 이 코드 하나로 안다(BH R2).
    process.exit(exitCodeFor(e))
  })
}
