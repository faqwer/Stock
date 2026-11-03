#!/usr/bin/env node
/**
 * KRX Open API 실측 — 후보 `DK`(섹터 지도 원천 KRX 교체) · `L`(과거 거래량 풀 복원) 의 선행 실측 (2026-11-02)
 *
 *     node --env-file=.env scripts/analysis/krx-probe.mjs                 # 실측 전체(조회 ≈ 12회)
 *     node --env-file=.env scripts/analysis/krx-probe.mjs --poll          # ① 게시 시각: 10분 간격으로 "직전 거래일 이후 첫 미게시 거래일" 데이터가 생길 때까지
 *     node --env-file=.env scripts/analysis/krx-probe.mjs --fields        # DK-0: 필드 키·값 형식(숫자→9)·지수 이름·단위/등락률 정합·틀린 키 상태(KRX 3회 · 값 출력 0)
 *     node scripts/analysis/krx-probe.mjs --summary                      # 호출 0건 · 마지막 덤프 재출력
 *
 * 무엇을 재나(백로그 DK 절 "착수 전 실측" 번호와 같다):
 *  ① T-1 게시 시각 — `--poll` 이 담당한다. 오늘(거래일)이면 오늘 날짜, 아니면 다음 거래일을 대상으로 10분마다 1회 조회해
 *     **처음 행이 생긴 KST 시각**을 남긴다(상한: 다음 날 09:00 · 최대 약 100회 — 한도 10,000회/일의 1%).
 *     실측 전체 모드도 "지금 이 시각에 오늘/직전 거래일 데이터가 있는가" 1점을 남긴다.
 *  ② KOSPI 시리즈 지수 목록 ↔ 현행 업종 띠(`state/sector-map.json` `band[].name`) 대응.
 *  ③ 일별매매정보 종가·등락률·시가총액 ↔ 현행 섹터 지도(`stocks[]` — KIS D봉·마스터 상장주수 산식) 대조 · 거래대금 단위.
 *     + 캔들 파일(`state/candles/<티커>.json` · **KIS 수정주가** `FID_ORG_ADJ_PRC=0`) 과 최근 5거래일 OHLCV 대조 —
 *     KRX 가 비수정주가면 분할·증자 종목에서 어긋난다(어긋난 티커를 그대로 남긴다 · 판정은 사람이 한다).
 *  ④ 휴장일·주말 조회 응답(빈 배열인가 · 직전 거래일 값인가) · 연휴 뒤 첫 거래일 응답.
 *  ⑤ 약관 — 코드로 못 잰다(사람이 openapi.krx.co.kr 에서 확인).
 *  + 생존 편향: 1년 전 날짜의 종목 코드 중 직전 거래일에 없는 코드 수(> 0 이면 상장폐지 종목이 그날 기준으로 들어 있다).
 *  + 인증 방식: 헤더 `AUTH_KEY` 를 먼저 쓰고, 거부되면 쿼리 `AUTH_KEY` 를 1회 시도해 **어느 쪽이 통하는지** 기록한다.
 *  + 종목기본정보(`stk_isu_base_info`) 응답 필드 목록 — 업종 칸이 있는지(DK "종목→섹터 분류").
 *
 * 엔드포인트 원천: 커뮤니티 래퍼 2종(`pykrx-openapi` 0.1.1 `constants.py`·`client.py` · `openstock-kr` 0.1.2 `core.py`)이
 *   공통으로 쓰는 `https://data-dbg.krx.co.kr/svc/apis/{idx|sto}/<서비스>` + 파라미터 `basDd=YYYYMMDD` · 응답 `OutBlock_1`.
 *   ⚠️ 공식 명세 대조 전이다 — 그래서 필드 이름을 가정하지 않고 **응답 키를 그대로 덤프**하고, 대조는 후보 키를 순서대로 찾는다.
 *
 * ── 이 파일의 계약 (multprice-probe.mjs 와 같은 결) ─────────────────────────
 *  1. **매매 경로가 아니다.** engine/·build-plan·daemon 어디서도 import 되지 않는다.
 *  2. **`test-gate` 에 등록하지 않는다** — 살아 있는 외부 API 를 읽는다.
 *  3. **`state/` 에 쓰지 않는다**(`sector-map.json`·`candles/` 는 읽기만). 산출물은 `cache/krx-probe/` 뿐이다.
 *  4. **KIS 를 부르지 않는다** — KRX 는 KIS limiter 와 별개라 데몬 가동 중에도 돌려도 된다.
 *  5. **인증키를 어디에도 싣지 않는다** — 요청 URL 을 로그·예외·덤프에 남기지 않는다(쿼리 방식 시도 시 키가 URL 에 실린다 ·
 *     `K`·`AK` 와 같은 결). 예외는 `e.name` 만 본다.
 *  6. **원천 데이터 재배포 금지(약관)** — 덤프는 로컬 `cache/` 에만 둔다. ⛔ 커밋·업로드 금지.
 *  7. 유지보수 의무 없음 — 실측이 끝나면 지워도 된다.
 * ──────────────────────────────────────────────────────────────────────────
 *
 * ⛔ **관측된 값만 백로그·스펙에 쓴다.**
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { isTradingDay, kstParts, nextTradingDay, previousTradingDay } from '../../engine/calendar.mjs'
import { httpTimeoutMs } from '../../engine/httpTimeout.mjs'
import { cachePath } from '../../engine/paths.mjs'
import { statePath } from '../../engine/state.mjs'

const BASE = 'https://data-dbg.krx.co.kr/svc/apis'
const KEY_ENV = 'KRX_API_KEY'
const TIMEOUT_MS = httpTimeoutMs('KRX_TIMEOUT_MS', 15_000)
const OUT_DIR = cachePath('krx-probe')
const POLL_MS = 10 * 60_000

const pad = (v) => String(v).padStart(2, '0')
const ymd = (d) => kstParts(d).isoDate.replaceAll('-', '')
const iso = (s) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`
const kstNow = () => {
  const p = kstParts(new Date())
  return `${p.isoDate} ${pad(p.hh)}:${pad(p.mm)}`
}
const dateOf = (s) => new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), 3)) // KST 정오

// ── 호출 ────────────────────────────────────────────────────────────────
let authMode = null // 'header' | 'query' — 처음 통한 방식으로 고정
let calls = 0

async function once(path, basDd, mode, key) {
  const url = new URL(`${BASE}/${path}`)
  url.searchParams.set('basDd', basDd)
  const headers = { Accept: 'application/json' }
  if (mode === 'header') headers.AUTH_KEY = key
  else url.searchParams.set('AUTH_KEY', key)
  calls++
  const t0 = Date.now()
  let res
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e) {
    return { ok: false, status: null, error: e?.name ?? 'Error', ms: Date.now() - t0 } // ⛔ e.message 금지(URL 이 실릴 수 있다)
  }
  const ms = Date.now() - t0
  const text = await res.text().catch(() => '')
  let body = null
  try {
    body = JSON.parse(text)
  } catch {
    body = null
  }
  const rows = Array.isArray(body?.OutBlock_1) ? body.OutBlock_1 : null
  return {
    ok: res.ok && rows !== null,
    status: res.status,
    ms,
    rows,
    topKeys: body && typeof body === 'object' ? Object.keys(body) : null,
    // 오류 본문은 앞 200자만 · 키가 메아리칠 수 있어 가린다
    errorBody: rows === null ? text.slice(0, 200).split(key).join('<KEY>') : undefined,
  }
}

async function call(path, basDd, key) {
  if (authMode) return once(path, basDd, authMode, key)
  const h = await once(path, basDd, 'header', key)
  if (h.ok) {
    authMode = 'header'
    return h
  }
  const q = await once(path, basDd, 'query', key)
  if (q.ok) authMode = 'query'
  return { ...q, headerAttempt: { status: h.status, error: h.error, errorBody: h.errorBody } }
}

// ── 필드 찾기(이름 가정 금지 — 후보를 순서대로) ─────────────────────────
const pick = (row, names) => {
  for (const n of names) if (row && Object.hasOwn(row, n)) return row[n]
  return undefined
}
const num = (v) => {
  if (v === undefined || v === null || v === '' || v === '-') return null
  const n = Number(String(v).replaceAll(',', ''))
  return Number.isFinite(n) ? n : null
}
const F = {
  code: ['ISU_SRT_CD', 'ISU_CD'],
  name: ['ISU_NM', 'ISU_ABBRV'],
  close: ['TDD_CLSPRC', 'CLSPRC'],
  open: ['TDD_OPNPRC', 'OPNPRC'],
  high: ['TDD_HGPRC', 'HGPRC'],
  low: ['TDD_LWPRC', 'LWPRC'],
  vol: ['ACC_TRDVOL', 'TRDVOL'],
  val: ['ACC_TRDVAL', 'TRDVAL'],
  rate: ['FLUC_RT'],
  mcap: ['MKTCAP'],
  shares: ['LIST_SHRS'],
  idxName: ['IDX_NM'],
  idxClose: ['CLSPRC_IDX'],
}
const tickerOf = (row) => {
  const c = String(pick(row, F.code) ?? '')
  return /^\d{6}$/.test(c) ? c : c.length === 12 ? c.slice(3, 9) : c // 표준코드(KR7xxxxxx...)면 단축코드 자리
}

// ── 로컬 대조 원천(읽기만) ──────────────────────────────────────────────
function readJSONSafe(f) {
  try {
    return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null
  } catch {
    return null
  }
}

function compareStocks(krxRows, sectorDoc) {
  const byTicker = new Map(krxRows.map((r) => [tickerOf(r), r]))
  const out = { compared: 0, missingInKrx: [], close: { equal: 0, diff: [] }, rate: { within001: 0, diff: [] }, mcap: { ratios: [] }, tradeValueUnitHint: null }
  for (const s of sectorDoc?.stocks ?? []) {
    const r = byTicker.get(s.ticker)
    if (!r) {
      out.missingInKrx.push(s.ticker)
      continue
    }
    out.compared++
    const kc = num(pick(r, F.close))
    if (s.close !== null && kc !== null) {
      if (kc === s.close) out.close.equal++
      else out.close.diff.push({ ticker: s.ticker, kis: s.close, krx: kc })
    }
    const kr = num(pick(r, F.rate))
    if (s.changePct !== null && kr !== null) {
      if (Math.abs(kr - s.changePct) <= 0.01) out.rate.within001++
      else out.rate.diff.push({ ticker: s.ticker, kis: s.changePct, krx: kr })
    }
    const km = num(pick(r, F.mcap))
    if (km !== null && s.marketCapKRW) out.mcap.ratios.push(+(km / s.marketCapKRW).toFixed(4))
  }
  // 거래대금 단위: 종가×거래량 대비 비(1 근처 = 원)
  const ratios = krxRows
    .map((r) => {
      const c = num(pick(r, F.close)), v = num(pick(r, F.vol)), t = num(pick(r, F.val))
      return c && v && t ? t / (c * v) : null
    })
    .filter((x) => x !== null)
    .sort((a, b) => a - b)
  out.tradeValueUnitHint = ratios.length ? { median: +ratios[Math.floor(ratios.length / 2)].toFixed(4), n: ratios.length } : null
  const mr = out.mcap.ratios.slice().sort((a, b) => a - b)
  out.mcap = { n: mr.length, median: mr.length ? mr[Math.floor(mr.length / 2)] : null, min: mr[0] ?? null, max: mr.at(-1) ?? null }
  return out
}

function compareCandles(krxByDate, tickers) {
  // krxByDate: Map<YYYYMMDD, Map<ticker,row>> · 캔들 파일 D봉(KIS 수정주가)과 OHLCV 대조
  const res = { tickers: 0, rows: 0, exact: 0, mismatches: [] }
  for (const t of tickers) {
    const c = readJSONSafe(statePath('candles', `${t}.json`))
    const D = Array.isArray(c?.periods?.D) ? c.periods.D : []
    if (!D.length) continue
    res.tickers++
    for (const [d, m] of krxByDate) {
      const k = D.find((x) => x?.date === d)
      const r = m.get(t)
      if (!k || !r) continue
      res.rows++
      const pairs = [['open', F.open], ['high', F.high], ['low', F.low], ['close', F.close], ['volume', F.vol]]
      const bad = pairs.filter(([kf, rf]) => num(pick(r, rf)) !== k[kf]).map(([kf, rf]) => `${kf} kis=${k[kf]} krx=${num(pick(r, rf))}`)
      if (bad.length === 0) res.exact++
      else if (res.mismatches.length < 30) res.mismatches.push({ ticker: t, date: d, bad })
    }
  }
  return res
}

// ── 실측 전체 ───────────────────────────────────────────────────────────
async function runAll(key) {
  const now = new Date()
  const today = ymd(now)
  const prev = ymd(previousTradingDay(now))
  const prev5 = [prev]
  while (prev5.length < 5) prev5.push(ymd(previousTradingDay(dateOf(prev5.at(-1)))))
  const yearAgo = ymd(previousTradingDay(new Date(now.getTime() - 365 * 86400_000)))
  const holiday = '20260925' // 추석(HOLIDAYS)
  const afterHoliday = ymd(nextTradingDay(dateOf('20260925')))
  const weekend = '20261101' // 일요일

  const dump = { probedAt: new Date().toISOString(), probedAtKst: kstNow(), base: BASE, dates: { today, prev, prev5, yearAgo, holiday, afterHoliday, weekend }, results: {} }
  const R = dump.results
  const log = (s) => console.log(s)
  const summarize = (r) => ({ ok: r.ok, status: r.status, ms: r.ms, rows: r.rows?.length ?? null, topKeys: r.topKeys, fields: r.rows?.[0] ? Object.keys(r.rows[0]) : null, errorBody: r.errorBody, headerAttempt: r.headerAttempt })

  // 인증 + 직전 거래일 KOSPI 일별매매
  const stkPrev = await call('sto/stk_bydd_trd', prev, key)
  R.auth = { mode: authMode, first: summarize(stkPrev) }
  log(`인증: ${authMode ?? '실패'} · 유가증권 일별매매 ${iso(prev)} → HTTP ${stkPrev.status} · ${stkPrev.rows?.length ?? '—'}행`)
  if (!stkPrev.ok) {
    log(`   본문: ${stkPrev.errorBody ?? '—'} · 헤더 시도: ${JSON.stringify(stkPrev.headerAttempt ?? null)}`)
    return dump
  }
  R.stkPrev = summarize(stkPrev)

  // ① 지금 이 시각의 게시 여부(오늘이 거래일일 때)
  if (isTradingDay(now)) {
    const t = await call('sto/stk_bydd_trd', today, key)
    R.todayNow = { ...summarize(t), at: kstNow() }
    log(`① ${kstNow()} 기준 오늘(${iso(today)}) 데이터: ${t.rows?.length ?? '—'}행`)
  }

  // ② 지수 목록 ↔ 업종 띠
  const ksp = await call('idx/kospi_dd_trd', prev, key)
  const ksq = await call('idx/kosdaq_dd_trd', prev, key)
  const sector = readJSONSafe(statePath('sector-map.json'))
  const bandNames = (sector?.band ?? []).map((b) => b?.name).filter(Boolean)
  const kspNames = (ksp.rows ?? []).map((r) => String(pick(r, F.idxName) ?? ''))
  R.kospiIdx = { ...summarize(ksp), names: kspNames }
  R.kosdaqIdx = { ...summarize(ksq), names: (ksq.rows ?? []).map((r) => String(pick(r, F.idxName) ?? '')) }
  const norm = (s) => s.replace(/\s|·|\./g, '')
  R.bandMatch = {
    sectorMapAsOf: sector?.asOfDate ?? null,
    bandCount: bandNames.length,
    matched: bandNames.filter((n) => kspNames.some((k) => norm(k).includes(norm(n)) || norm(n).includes(norm(k)))),
    unmatched: bandNames.filter((n) => !kspNames.some((k) => norm(k).includes(norm(n)) || norm(n).includes(norm(k)))),
  }
  log(`② KOSPI 시리즈 ${kspNames.length}개 · KOSDAQ 시리즈 ${R.kosdaqIdx.names.length}개 · 업종 띠 ${bandNames.length}칸 중 이름 대응 ${R.bandMatch.matched.length} · 미대응 ${R.bandMatch.unmatched.length}`)

  // ③ 섹터 지도 대조(같은 날짜일 때만 의미)
  if (sector?.asOfDate) {
    const d = sector.asOfDate.replaceAll('-', '')
    const rows = d === prev ? stkPrev.rows : (await call('sto/stk_bydd_trd', d, key)).rows
    R.sectorCompare = rows ? { date: d, ...compareStocks(rows, sector) } : { date: d, error: 'KRX 행 없음' }
    const c = R.sectorCompare
    if (rows) log(`③ 섹터 지도(${sector.asOfDate}) 대조 ${c.compared}종목 · 종가 일치 ${c.close.equal} 불일치 ${c.close.diff.length} · 등락률 ±0.01 ${c.rate.within001} · 시총비 중앙 ${c.mcap.median} · 거래대금/(종가×거래량) 중앙 ${c.tradeValueUnitHint?.median}`)
  } else {
    R.sectorCompare = { error: 'state/sector-map.json 없음' }
  }

  // ③ 캔들 5거래일 OHLCV 대조
  const byDate = new Map()
  for (const d of prev5) {
    const rows = d === prev ? stkPrev.rows : (await call('sto/stk_bydd_trd', d, key)).rows
    if (rows) byDate.set(d, new Map(rows.map((r) => [tickerOf(r), r])))
  }
  let tickers = []
  try {
    tickers = readdirSync(statePath('candles')).filter((f) => /^\d{6}\.json$/.test(f)).map((f) => f.slice(0, 6))
  } catch {
    tickers = []
  }
  R.candleCompare = compareCandles(byDate, tickers)
  log(`③ 캔들(KIS 수정주가) 대조 ${R.candleCompare.tickers}종목 · ${R.candleCompare.rows}행 · OHLCV 완전 일치 ${R.candleCompare.exact} · 불일치 ${R.candleCompare.rows - R.candleCompare.exact}(앞 30건 덤프)`)

  // ④ 휴장일·주말·연휴 뒤
  for (const [k, d] of [['holiday', holiday], ['weekend', weekend], ['afterHoliday', afterHoliday]]) {
    const r = await call('sto/stk_bydd_trd', d, key)
    R[k] = { date: d, ...summarize(r), sampleBasDd: r.rows?.[0] ? pick(r.rows[0], ['BAS_DD']) ?? null : null }
    log(`④ ${k} ${iso(d)} → HTTP ${r.status} · ${r.rows?.length ?? '—'}행${R[k].sampleBasDd ? ` · BAS_DD ${R[k].sampleBasDd}` : ''}`)
  }

  // 생존 편향
  const old = await call('sto/stk_bydd_trd', yearAgo, key)
  if (old.rows) {
    const nowSet = new Set(stkPrev.rows.map(tickerOf))
    const gone = old.rows.filter((r) => !nowSet.has(tickerOf(r)))
    R.survivorship = { yearAgo, oldCount: old.rows.length, prevCount: stkPrev.rows.length, goneCount: gone.length, goneSample: gone.slice(0, 10).map((r) => `${tickerOf(r)} ${pick(r, F.name) ?? ''}`) }
    log(`생존 편향: ${iso(yearAgo)} ${old.rows.length}종목 중 ${iso(prev)} 에 없는 코드 ${gone.length}개(> 0 = 상폐 종목 포함)`)
  }

  // 종목기본정보 필드
  const base = await call('sto/stk_isu_base_info', prev, key)
  R.isuBaseInfo = summarize(base)
  log(`종목기본정보 필드: ${R.isuBaseInfo.fields?.join(' · ') ?? `실패 HTTP ${base.status}`}`)

  return dump
}

// ── ① 게시 시각 폴링 ────────────────────────────────────────────────────
async function runPoll(key) {
  const now = new Date()
  const target = isTradingDay(now) ? ymd(now) : ymd(nextTradingDay(now))
  const p = kstParts(now)
  const deadline = Date.UTC(p.y, p.m - 1, p.d + (target === ymd(now) ? 1 : 2), 0, 0) // 다음 날(또는 대상 다음 날) 09:00 KST = 00:00 UTC
  const seen = { target, startedAtKst: kstNow(), attempts: [] }
  console.log(`① 게시 시각 폴링 — 대상 ${iso(target)} · 10분 간격 · 상한 ${new Date(deadline).toISOString()}`)
  for (;;) {
    const r = await call('sto/stk_bydd_trd', target, key)
    seen.attempts.push({ at: kstNow(), status: r.status, rows: r.rows?.length ?? null, error: r.error })
    console.log(`   ${kstNow()} → HTTP ${r.status ?? r.error} · ${r.rows?.length ?? '—'}행`)
    if (r.rows?.length) {
      seen.firstSeenKst = kstNow()
      // 지수도 같은 시각에 있는지 1회
      const ix = await call('idx/kospi_dd_trd', target, key)
      seen.kospiIdxRowsAtFirstSeen = ix.rows?.length ?? null
      break
    }
    if (Date.now() + POLL_MS > deadline) {
      seen.firstSeenKst = null
      break
    }
    await new Promise((res) => setTimeout(res, POLL_MS))
  }
  return { probedAt: new Date().toISOString(), poll: seen, authMode }
}

// ── DK-0 필드 형식 확인 (스펙 docs/WORK-2026-11-03-dk-krx-sector-map.md §1.3) ──
// KRX 3회(종목 1 · 지수 1 · 틀린 키 1). ⛔ 값은 출력하지 않는다 — 숫자는 형식 서명(숫자→9)으로만,
// 이름은 지수 IDX_NM(공개 명칭)만. 단위·등락률은 KRX 응답끼리의 내부 정합으로만 잰다(로컬 state 불필요).
const shapeOf = (v) => (v === null || v === undefined ? String(v) : typeof v !== 'string' ? `<${typeof v}>` : v === '' ? "''" : /^[\d,.\-+\s]+$/.test(v) ? v.replace(/\d/g, '9') : '<text>')

async function runFields(key) {
  const target = ymd(previousTradingDay(new Date()))
  const out = { target: iso(target) }
  const stk = await call('sto/stk_bydd_trd', target, key)
  const idx = await call('idx/kospi_dd_trd', target, key)
  const shapes = (rows) => {
    const m = {}
    for (const r of (rows ?? []).slice(0, 3)) for (const [k, v] of Object.entries(r)) (m[k] ??= new Set()).add(shapeOf(v))
    return Object.fromEntries(Object.entries(m).map(([k, s]) => [k, [...s]]))
  }
  // 빈 값 표기 전수(어떤 키에 '' · '-' 가 나오는가)
  const blanks = (rows) => {
    const m = {}
    for (const r of rows ?? []) for (const [k, v] of Object.entries(r)) if (v === '' || v === '-') m[k] = (m[k] ?? 0) + 1
    return m
  }
  out.stk = { status: stk.status, rows: stk.rows?.length ?? null, keys: stk.rows?.[0] ? Object.keys(stk.rows[0]) : null, shapes: shapes(stk.rows), blanks: blanks(stk.rows) }
  out.idx = { status: idx.status, rows: idx.rows?.length ?? null, keys: idx.rows?.[0] ? Object.keys(idx.rows[0]) : null, shapes: shapes(idx.rows), blanks: blanks(idx.rows) }
  out.idx.names = (idx.rows ?? []).map((r) => String(pick(r, F.idxName) ?? ''))
  // BAS_DD 일치
  out.basDdMismatch = { stk: (stk.rows ?? []).filter((r) => r.BAS_DD !== target).length, idx: (idx.rows ?? []).filter((r) => r.BAS_DD !== target).length }
  // ⓐ 등락률 정합: FLUC_RT ≈ CMPPREVDD_PRC / (종가 − CMPPREVDD_PRC) × 100
  if (stk.rows?.length) {
    let n = 0, ok = 0
    for (const r of stk.rows) {
      const c = num(r.TDD_CLSPRC), d = num(r.CMPPREVDD_PRC), f = num(r.FLUC_RT)
      if (c === null || d === null || f === null || c - d <= 0) continue
      n++
      if (Math.abs((d / (c - d)) * 100 - f) <= 0.011) ok++
    }
    out.flucCheck = { compared: n, within0011: ok }
  }
  // ⓔ 지수 거래대금 단위: '코스피' 지수 ACC_TRDVAL ÷ 종목 ACC_TRDVAL 합(원) — 1 근처 = 원 · 1e-6 근처 = 백만원
  const kospiRow = (idx.rows ?? []).find((r) => String(pick(r, F.idxName) ?? '').trim() === '코스피')
  const stkSum = (stk.rows ?? []).reduce((a, r) => a + (num(r.ACC_TRDVAL) ?? 0), 0)
  out.idxTradeValUnit = kospiRow ? { kospiIdxKeysHasTrdval: Object.hasOwn(kospiRow, 'ACC_TRDVAL'), ratio: num(kospiRow.ACC_TRDVAL) && stkSum ? Number((num(kospiRow.ACC_TRDVAL) / stkSum).toExponential(4)) : null } : { error: "'코스피' 행 없음 — names 목록 참고" }
  // 틀린 키의 응답 상태(B9 KEY_REJECTED)
  const bad = await once('sto/stk_bydd_trd', target, 'header', 'dk0-invalid-key')
  out.badKey = { status: bad.status, rows: bad.rows?.length ?? null, error: bad.error ?? null, topKeys: bad.topKeys }
  console.log(JSON.stringify(out, null, 2))
  return { probedAt: new Date().toISOString(), fields: out }
}

// ── main ────────────────────────────────────────────────────────────────
function lastDump() {
  if (!existsSync(OUT_DIR)) return null
  const f = readdirSync(OUT_DIR).filter((x) => x.endsWith('.json')).sort().at(-1)
  return f ? join(OUT_DIR, f) : null
}

const args = process.argv.slice(2)
if (args.includes('--summary')) {
  const f = lastDump()
  console.log(f ? readFileSync(f, 'utf8') : '덤프 없음')
  process.exit(0)
}
const key = process.env[KEY_ENV]
if (!key) {
  console.error(`${KEY_ENV} 미설정 — .env 에 KRX Open API 인증키를 넣는다(KRX 호출 0건).`)
  process.exit(1)
}
const mode = args.includes('--poll') ? 'poll' : args.includes('--fields') ? 'fields' : 'probe'
const dump = mode === 'poll' ? await runPoll(key) : mode === 'fields' ? await runFields(key) : await runAll(key)
dump.calls = calls
mkdirSync(OUT_DIR, { recursive: true })
const p = kstParts(new Date())
const out = join(OUT_DIR, `krx-${mode}-${p.isoDate.replaceAll('-', '')}-${pad(p.hh)}${pad(p.mm)}.json`)
writeFileSync(out, JSON.stringify(dump, null, 2))
console.log(`\n덤프: ${out} · KRX 호출 ${calls}회 · ⛔ 원천 재배포 금지 — 커밋·업로드하지 마라`)
