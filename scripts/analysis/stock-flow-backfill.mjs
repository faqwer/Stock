#!/usr/bin/env node
/**
 * 종목 단위 수급 백필 — KIS 종목별 투자자 일별(`FHPTJ04160001`) 과거 원천 수집
 * (2026-11-24 사용자 *"백필 진행"* · 제0원칙 1회성 수집 승인 · 실측 근거 `stock-flow-probe.mjs`:
 *  1회 30거래일 · 날짜 역행 페이징 · 20페이지 600거래일 연속 확인)
 *
 *     node scripts/analysis/stock-flow-backfill.mjs --plan          # KIS 0 · 풀·호출 추정만
 *     node --env-file=.env scripts/analysis/stock-flow-backfill.mjs  # 수집(이어받기 · 실행당 --max-calls)
 *     node scripts/analysis/stock-flow-backfill.mjs --status        # KIS 0 · 진행 현황 · 대금 단위 판독
 *
 * 옵션: --from YYYYMMDD(기본 20240501 · 지표 예열 포함) · --to YYYYMMDD(기본 직전 거래일)
 *       --kospi-top N(기본 100) · --kosdaq-top N(기본 50) · --max-calls N(기본 1500 · 상한 5000)
 *
 * ── 풀 (생존 편향 방어) ───────────────────────────────────────────────────
 *  기간 중 **매월 첫 거래일**의 KRX 시가총액 상위(KOSPI N · KOSDAQ M · `isProductLike` 제외)의 **합집합**.
 *  원천은 백테스트 보관처 `raw-ext/`(bt-paths) — 지금 풀을 과거에 쓰지 않는다. 그 사이 상장폐지된 종목은
 *  KIS 가 거부할 수 있다 → 실패로 기록하고 다음 종목으로 간다(조용히 빼지 않는다 · `--status` 가 센다).
 *
 * ── 이 파일의 계약 ────────────────────────────────────────────────────────
 *  1. **매매 경로가 아니다.** engine/·build-plan·daemon 어디서도 import 되지 않는다 · `test-gate` 미등록.
 *  2. **`state/` 를 건드리지 않는다.** 산출물은 `<백테스트 보관처>/flow/` 뿐이다(커밋·공유 금지 · DN §13).
 *  3. **주문을 내지 않는다.** 조회(GET)뿐이다 · limiter 0.8건/초.
 *  4. **거래일 08:00~15:40 에는 거부한다**(장전 1단계·데몬과 KIS 한도를 나눠 쓴다) · 실행 중 08:00 에 닿으면 멈춘다.
 *     데몬 pid 가 살아 있으면 거부한다. ⚠️ 다른 PC 데몬이 같은 앱키를 쓰는 것까지는 못 본다 — 시각 가드가 그 방어다.
 *  5. **이어받기:** 종목 파일에 `nextCursor` 를 페이지마다 원자적으로 쓴다 · 완료 파일은 건너뛴다.
 *  6. 값은 원문 숫자 그대로(단위 변환 없음) · 빈 값·비숫자는 null(⛔ `|| 0` 세탁 금지).
 * ──────────────────────────────────────────────────────────────────────────
 * 면책: 분석 도구이며 투자 자문이 아니다.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { isTradingDay, kstParts, previousTradingDay } from '../../engine/calendar.mjs'
import { runningDaemonPid } from '../../engine/daemonPid.mjs'
import { httpTimeoutMs, timeoutMessage } from '../../engine/httpTimeout.mjs'
import { commonHeaders, getToken, kisConfig } from '../../engine/kis/auth.mjs'
import { acquire } from '../../engine/kis/limiter.mjs'
import { isProductLike } from '../../engine/universe.mjs'
import { BT_DIR, BT_EXT } from './bt-paths.mjs'

const TIMEOUT_MS = httpTimeoutMs('KIS_QUOTE_TIMEOUT_MS', 5_000)
const PATH = '/uapi/domestic-stock/v1/quotations/investor-trade-by-stock-daily'
const TR_ID = 'FHPTJ04160001'
const OUT_DIR = join(BT_DIR, 'flow')
const MANIFEST = join(OUT_DIR, 'manifest.json')
const ROWS_PER_PAGE = 30 // 실측(2026-11-24 · 3종목 23회 전부 30행)
const MAX_CALLS_CAP = 5000
const MAX_CONSEC_ERRORS = 5

/** 저장 열 — 가격·거래 + 투자자 3대 분류(수량·대금) + 기관 세부 대금 + 매수 대금(단위 대조용). */
const COLS = [
  'stck_bsop_date', 'stck_oprc', 'stck_hgpr', 'stck_lwpr', 'stck_clpr', 'acml_vol', 'acml_tr_pbmn',
  'frgn_ntby_qty', 'orgn_ntby_qty', 'prsn_ntby_qty', 'etc_ntby_qty',
  'frgn_ntby_tr_pbmn', 'orgn_ntby_tr_pbmn', 'prsn_ntby_tr_pbmn', 'etc_ntby_tr_pbmn',
  'scrt_ntby_tr_pbmn', 'ivtr_ntby_tr_pbmn', 'pe_fund_ntby_tr_pbmn', 'bank_ntby_tr_pbmn',
  'insu_ntby_tr_pbmn', 'mrbn_ntby_tr_pbmn', 'fund_ntby_tr_pbmn',
  'frgn_shnu_tr_pbmn', 'orgn_shnu_tr_pbmn', 'prsn_shnu_tr_pbmn', 'etc_shnu_tr_pbmn',
]

const arg = (name) => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : null
}
const has = (name) => process.argv.includes(name)
const pad = (v) => String(v).padStart(2, '0')
const die = (msg) => {
  console.error(`❌ ${msg}`)
  process.exit(1)
}
const ymdOf = (d) => {
  const p = kstParts(d)
  return `${p.y}${pad(p.m)}${pad(p.d)}`
}
const dayBefore = (s) => new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)) - 86_400_000).toISOString().slice(0, 10).replaceAll('-', '')
const num = (v) => {
  if (typeof v !== 'string' || !/^-?\d+(\.\d+)?$/.test(v.trim())) return null
  return Number(v)
}
const readJ = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null)
const writeAtomic = (p, data) => {
  const tmp = `${p}.tmp`
  writeFileSync(tmp, JSON.stringify(data))
  renameSync(tmp, p)
}
const intArg = (name, def, lo, hi) => {
  const raw = arg(name)
  const n = raw === null ? def : Number(raw)
  if (!Number.isInteger(n) || n < lo || n > hi) die(`${name} 는 ${lo}~${hi} 정수다: "${raw}"`)
  return n
}
const dateArg = (name, def) => {
  const v = arg(name) ?? def
  if (!/^\d{8}$/.test(v)) die(`${name} 는 YYYYMMDD 8자리다: "${v}"`)
  return v
}

// ── 풀 ───────────────────────────────────────────────────────────────────────
/** raw-ext 행: [코드, 이름, 시, 고, 저, 종, 거래량, 거래대금, 시총, 상장주식수, 등락률%, 대비]. */
function buildUniverse(from, to, kospiTop, kosdaqTop) {
  if (!existsSync(BT_EXT)) die(`raw-ext 원천이 없다: ${BT_EXT} — 보관처(backtest-data/)를 먼저 가져온다(DN §13).`)
  const dates = [...new Set(readdirSync(BT_EXT).filter((f) => /^KOSPI-\d{8}\.json$/.test(f)).map((f) => f.slice(6, 14)))]
    .filter((d) => d >= from && d <= to).sort()
  const firstOfMonth = new Map()
  for (const d of dates) if (!firstOfMonth.has(d.slice(0, 6))) firstOfMonth.set(d.slice(0, 6), d)
  // 기간의 모든 달이 있어야 한다 — 빠진 달이 있으면 그 달 편입 종목이 조용히 빠진다.
  const months = []
  for (let y = +from.slice(0, 4), m = +from.slice(4, 6); `${y}${pad(m)}` <= to.slice(0, 6); m === 12 ? (y++, (m = 1)) : m++) months.push(`${y}${pad(m)}`)
  const missing = months.filter((m) => !firstOfMonth.has(m))
  if (missing.length) die(`raw-ext 에 빠진 달이 있다: ${missing.join(' ')} — 백테스트 원천을 먼저 채운다(l-backtest --ext).`)

  const uni = new Map()
  for (const d of firstOfMonth.values()) {
    for (const [market, top] of [['KOSPI', kospiTop], ['KOSDAQ', kosdaqTop]]) {
      const rows = readJ(join(BT_EXT, `${market}-${d}.json`))
      if (!Array.isArray(rows) || !rows.length) die(`raw-ext ${market}-${d}.json 이 비었다 — 원천 결함`)
      const picked = rows
        .filter((r) => /^[0-9A-Z]{6}$/.test(r[0] ?? '') && !isProductLike(r[1]) && Number.isFinite(r[8]) && r[8] > 0)
        .sort((a, b) => b[8] - a[8])
        .slice(0, top)
      for (const [tk, name] of picked) if (!uni.has(tk)) uni.set(tk, { ticker: tk, name, market, firstSeen: d })
    }
  }
  return [...uni.values()].sort((a, b) => a.ticker.localeCompare(b.ticker))
}

// ── 수집 ─────────────────────────────────────────────────────────────────────
function inBlockedHours(now = new Date()) {
  const { hh, mm } = kstParts(now)
  const t = hh * 60 + mm
  return isTradingDay(now) && t >= 8 * 60 && t < 15 * 60 + 40
}

async function fetchPage(kis, token, ticker, date) {
  await acquire()
  const url = new URL(`${kis.baseUrl}${PATH}`)
  for (const [k, v] of Object.entries({ FID_COND_MRKT_DIV_CODE: 'J', FID_INPUT_ISCD: ticker, FID_INPUT_DATE_1: date, FID_ORG_ADJ_PRC: '', FID_ETC_CLS_CODE: '' })) {
    url.searchParams.set(k, v)
  }
  let res
  try {
    res = await fetch(url, { headers: commonHeaders(kis, token, TR_ID), signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e) {
    return { ok: false, why: timeoutMessage(e, TIMEOUT_MS) } // ⛔ URL 을 싣지 않는다
  }
  let body
  try {
    body = await res.json()
  } catch (e) {
    return { ok: false, why: `HTTP ${res.status} · JSON 아님(${e?.name ?? 'Error'})` }
  }
  if (res.status !== 200 || body?.rt_cd !== '0') return { ok: false, why: `HTTP ${res.status} · rt_cd ${body?.rt_cd} · ${body?.msg_cd ?? ''} ${body?.msg1 ?? ''}`.trim() }
  const rows = (Array.isArray(body.output2) ? body.output2 : []).filter((r) => /^\d{8}$/.test(r?.stck_bsop_date ?? ''))
  return { ok: true, rows }
}

async function collect({ from, to, universe, maxCalls }) {
  if (inBlockedHours()) die('거래일 08:00~15:40 에는 돌지 않는다 — 장전 1단계·데몬과 KIS 한도를 나눠 쓴다. 15:40 이후에 다시 돌린다.')
  const daemon = runningDaemonPid()
  if (daemon) die(`데몬이 가동 중이다 (pid ${daemon}) — 종료 뒤 다시 돌린다.`)

  mkdirSync(OUT_DIR, { recursive: true })
  const manifest = readJ(MANIFEST) ?? { from, to, failures: {} }
  if (manifest.from !== from || manifest.to !== to) {
    die(`기존 수집 범위(${manifest.from}~${manifest.to})와 다르다(${from}~${to}) — 같은 범위로 이어받거나 ${OUT_DIR} 를 비우고 새로 시작한다.`)
  }
  manifest.universe = universe.length

  const kis = kisConfig()
  const token = await getToken(kis)
  let calls = 0
  let consecErrors = 0
  let done = 0
  let stopReason = null

  outer: for (const u of universe) {
    const file = join(OUT_DIR, `${u.ticker}.json`)
    const st = readJ(file) ?? { ticker: u.ticker, name: u.name, market: u.market, from, to, cols: COLS, rows: [], nextCursor: to, complete: false }
    if (st.complete) {
      done++
      continue
    }
    while (!st.complete) {
      if (calls >= maxCalls) {
        stopReason = `실행당 호출 상한(${maxCalls}) 도달`
        break outer
      }
      if (inBlockedHours()) {
        stopReason = '08:00 도달 — 장전 1단계와 겹치지 않게 멈춘다'
        break outer
      }
      const r = await fetchPage(kis, token, u.ticker, st.nextCursor)
      calls++
      if (!r.ok) {
        manifest.failures[u.ticker] = { at: st.nextCursor, why: r.why }
        consecErrors++
        process.stdout.write(`  ✗ ${u.ticker} ${u.name} @${st.nextCursor}: ${r.why}\n`)
        if (consecErrors >= MAX_CONSEC_ERRORS) {
          stopReason = `연속 실패 ${MAX_CONSEC_ERRORS}회 — 토큰·네트워크를 확인한다`
          break outer
        }
        break // 다음 종목 · 다음 실행에서 이 커서부터 다시
      }
      consecErrors = 0
      delete manifest.failures[u.ticker]
      const seen = new Set(st.rows.map((x) => x[0]))
      const fresh = r.rows.filter((x) => !seen.has(x.stck_bsop_date)).map((x) => COLS.map((c) => (c === 'stck_bsop_date' ? x[c] : num(x[c]))))
      st.rows.push(...fresh)
      const oldest = r.rows.map((x) => x.stck_bsop_date).sort()[0]
      if (!oldest || !fresh.length) {
        st.complete = true // 더 옛날이 없다 = 상장일 이후 전부(그 사이 상장 종목)
        st.exhausted = true
      } else if (oldest <= from) {
        st.complete = true
      } else {
        st.nextCursor = dayBefore(oldest)
      }
      if (st.complete) {
        st.rows = st.rows.filter((x) => x[0] >= from && x[0] <= to).sort((a, b) => a[0].localeCompare(b[0]))
        delete st.nextCursor
      }
      writeAtomic(file, st)
    }
    if (st.complete) {
      done++
      process.stdout.write(`  ✓ ${u.ticker} ${u.name} ${st.rows.length}행${st.exhausted ? ' (상장 이후 전부)' : ''} · 누적 ${done}/${universe.length} · 호출 ${calls}\n`)
    }
  }
  manifest.lastRun = { at: new Date().toISOString(), calls, done, stopReason }
  writeAtomic(MANIFEST, manifest)
  console.log(`\n${stopReason ? `⏸ ${stopReason}` : '✅ 이번 실행에서 남은 종목 없음'} · 호출 ${calls}회 · 완료 ${done}/${universe.length} · 실패 ${Object.keys(manifest.failures).length}종목`)
  console.log('   이어받기: 같은 명령을 다시 돌린다(완료 종목은 건너뛴다).\n')
}

// ── 현황 · 대금 단위 판독 ────────────────────────────────────────────────────
function status(universe) {
  const manifest = readJ(MANIFEST)
  const files = existsSync(OUT_DIR) ? readdirSync(OUT_DIR).filter((f) => /^[0-9A-Z]{6}\.json$/.test(f)) : []
  const sts = files.map((f) => readJ(join(OUT_DIR, f)))
  const complete = sts.filter((s) => s.complete)
  console.log(`\n📦 ${OUT_DIR}`)
  console.log(`   풀 ${universe.length} · 파일 ${files.length} · 완료 ${complete.length} (상장 이후 전부 ${complete.filter((s) => s.exhausted).length}) · 실패 ${Object.keys(manifest?.failures ?? {}).length}`)
  for (const [tk, f] of Object.entries(manifest?.failures ?? {})) console.log(`     ✗ ${tk} @${f.at}: ${f.why}`)
  if (manifest?.lastRun) console.log(`   마지막 실행 ${manifest.lastRun.at} · 호출 ${manifest.lastRun.calls} · ${manifest.lastRun.stopReason ?? '정상 종료'}`)

  // 대금 단위: 거래대금 ÷ (외국인+기관+개인+기타 매수 대금). 1 근처 = 같은 단위 · 1e6 근처 = 투자자 대금이 백만원.
  const ix = (c) => COLS.indexOf(c)
  const ratios = []
  for (const s of complete.slice(0, 20)) {
    for (const r of s.rows) {
      const buys = ['frgn_shnu_tr_pbmn', 'orgn_shnu_tr_pbmn', 'prsn_shnu_tr_pbmn', 'etc_shnu_tr_pbmn'].map((c) => r[ix(c)])
      const tv = r[ix('acml_tr_pbmn')]
      if (buys.every(Number.isFinite) && Number.isFinite(tv)) {
        const sum = buys.reduce((a, b) => a + b, 0)
        if (sum > 0 && tv > 0) ratios.push(tv / sum)
      }
    }
  }
  ratios.sort((a, b) => a - b)
  if (ratios.length) {
    const q = (p) => ratios[Math.floor((ratios.length - 1) * p)]
    console.log(`\n💰 대금 단위 대조 (${ratios.length}행): 거래대금 ÷ 투자자 매수대금 합 — p10 ${q(0.1).toPrecision(4)} · 중앙 ${q(0.5).toPrecision(4)} · p90 ${q(0.9).toPrecision(4)}`)
    const med = q(0.5)
    const verdict = Math.abs(Math.log10(med)) < 0.05 ? '같은 단위(원)' : Math.abs(Math.log10(med) - 6) < 0.05 ? '투자자 대금 = 백만원 · 거래대금 = 원' : '판정 불가 — 원문을 사람이 본다'
    console.log(`   판정: ${verdict}`)
  } else {
    console.log('\n💰 대금 단위 대조: 완료 파일이 없다 — 수집 뒤 다시 본다.')
  }
  console.log()
}

// ── main ────────────────────────────────────────────────────────────────────
const from = dateArg('--from', '20240501')
const to = dateArg('--to', ymdOf(previousTradingDay(new Date())))
if (from >= to) die(`--from(${from}) 은 --to(${to}) 보다 앞이어야 한다`)
const kospiTop = intArg('--kospi-top', 100, 0, 500)
const kosdaqTop = intArg('--kosdaq-top', 50, 0, 500)
const maxCalls = intArg('--max-calls', 1500, 1, MAX_CALLS_CAP)
const universe = buildUniverse(from, to, kospiTop, kosdaqTop)

if (has('--plan')) {
  const months = new Set(universe.map((u) => u.firstSeen.slice(0, 6))).size
  // 기간 거래일 ≈ 달력일 × 245/365 → 페이지 = 올림(거래일/30)
  const days = Math.round(((Date.UTC(+to.slice(0, 4), +to.slice(4, 6) - 1, +to.slice(6, 8)) - Date.UTC(+from.slice(0, 4), +from.slice(4, 6) - 1, +from.slice(6, 8))) / 86_400_000) * 245 / 365)
  const pages = Math.ceil(days / ROWS_PER_PAGE)
  const calls = pages * universe.length
  console.log(`\n🗂 풀 ${universe.length}종목 (KOSPI 상위 ${kospiTop} ∪ KOSDAQ 상위 ${kosdaqTop} · 매월 첫 거래일 · 신규 편입이 있던 달 ${months}개)`)
  console.log(`   KOSPI ${universe.filter((u) => u.market === 'KOSPI').length} · KOSDAQ ${universe.filter((u) => u.market === 'KOSDAQ').length}`)
  console.log(`   기간 ${from}~${to} ≈ ${days}거래일 → 종목당 ${pages}페이지 · 총 ≈ ${calls}회 (0.8건/초 ≈ ${Math.ceil(calls / 0.8 / 60)}분)`)
  console.log(`   실행당 상한 --max-calls ${maxCalls} → 약 ${Math.ceil(calls / maxCalls)}회 실행으로 나눠 받는다 · KIS 호출 0 (이 출력은 추정)\n`)
} else if (has('--status')) {
  status(universe)
} else {
  await collect({ from, to, universe, maxCalls })
}
