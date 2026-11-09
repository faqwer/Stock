#!/usr/bin/env node
/**
 * 후보 `DN` DN-6 D6-P0 — DART 과거 공시 원천 탐침 (스펙 docs/WORK-2026-11-09-dn6-leader-pead-hypotheses.md §8)
 *
 *     node --env-file=.env scripts/analysis/dn6-dart-probe.mjs [--max-calls N]   # DART 무료 · 장후 · → <backtest-data>/dart/p0-probe.json
 *     node scripts/analysis/dn6-dart-probe.mjs --selftest                          # 순수 규칙·비유출 점검(호출 0)
 *
 * 재는 것: ① `list.json` 과거 조회 하한 ② 회사 코드 없는 검색의 기간 제한 ③ 실적 시즌 1개월의 `영업(잠정)실적` 건수
 * ④ 공시 유형(`I` 전체 vs 상세 `I002`)·정정 표기 ⑤ `stock_code` 결측률 · 전체 수집 호출 추정.
 * ⛔ 결과를 보고 P 규칙(EAR 창·임계·보유)을 바꾸지 마라 — 탐침은 원천의 재현 가능성만 판정한다(§8).
 * ★ 인증키가 쿼리스트링(`crtfc_key`)이다 — URL·키·`e.message`·`e.cause` 를 어디에도 출력·저장하지 않는다(`K` · `G-K4` 와 같은 결).
 * ★ 페이지는 직렬로만 · 호출 간격 ≥ 80ms(분당 1,000회 미만 · IP 1시간 차단 방지). ⛔ 병렬 금지.
 * ★ 운영 `scripts/dart-disclosures.mjs` 를 import 하지 않는다(§8 · 분석 도구가 운영 모듈 계약에 묶이지 않게).
 * ⛔ test-gate 미등록 · state/ 무접촉 · 산출물 커밋 금지. 면책: 분석 도구이며 투자 자문이 아니다.
 */

import assert from 'node:assert/strict'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { httpTimeoutMs } from '../../engine/httpTimeout.mjs'

const DART_LIST_URL = 'https://opendart.fss.or.kr/api/list.json'
const PAGE_COUNT = 100
const MIN_GAP_MS = 80
const SCAN_PAGE_CAP = 300
const KEY_CODES = new Set(['010', '011', '012', '901'])

/** ① 조회 하한 — 각 해 1월 창(1쪽만). 2010 = 봉인 예열 · 2011 = 봉인 시작 · 2016 = 세 기간 시작. */
export const RANGE_YEARS = [2010, 2011, 2015, 2016]
/** ③ 실적 시즌 표본 창(2분기 잠정실적 · 7월 중순~8월 중순) — 봉인·세 기간 각각. */
export const SEASON_YEARS = [2011, 2016, 2020, 2025]
/** ④ 상세 유형 검증 창(전체 `I` vs `I002` 비교 · 1개 시즌만 두 번 스캔). */
const VERIFY_YEAR = 2025
const DETAIL_TY = 'I002' // 공정공시로 알려져 있음 — ④ 가 실측으로 확인한다

// 외부 문자열 정제 — 제어·제로폭·bidi 제거 · 길이 상한.
const clean = (v, n) => [...String(v).replace(/[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁠-⁩﻿]/g, '')].slice(0, n).join('')

// ── 순수 규칙 (§4.2 · §8 ④) ─────────────────────────────────────────────────

/** 머리표 `[...]` 제거 · 공백·가운뎃점·마침표 제거. */
export function normalizeName(s) {
  return String(s).replace(/^(\s*\[[^\]]*\])+/, '').replace(/[\sㆍ·.]/g, '')
}
/** §4.2 이벤트 — 보고서명에 `영업(잠정)실적` 포함. */
export function isPrelimEarnings(name) {
  return typeof name === 'string' && normalizeName(name).includes('영업(잠정)실적')
}
/**
 * §4.2 제외 사유(2026-11-09 사용자 확정 · P0 ④ 뒤 사전 고정) — 'HEADER' | 'SUBSIDIARY' | 'MONTHLY' | null.
 * ① 머리표 `[...]` 가 하나라도 있으면(정정·첨부추가 등 수정본) ② `(자회사의주요경영사항)` ③ `(월별)` · 공백 제거 뒤 판정.
 */
export function excludedReason(name) {
  const s = String(name)
  if (/^\s*\[/.test(s)) return 'HEADER'
  const norm = s.replace(/\s/g, '')
  if (norm.includes('(자회사의주요경영사항)')) return 'SUBSIDIARY'
  if (norm.includes('(월별)')) return 'MONTHLY'
  return null
}
/** 같은 종목 같은 접수일 중복은 1건 · §4.2 제외(`corrections` = 제외 합계 · `excluded` = 사유별) · `stock_code` 없는 행은 따로 센다. */
export function eventsOf(rows) {
  const seen = new Set()
  const events = []
  const excluded = { HEADER: 0, SUBSIDIARY: 0, MONTHLY: 0 }
  let corrections = 0
  let noCode = 0
  for (const r of rows) {
    if (!r || !isPrelimEarnings(r.report_nm)) continue
    const why = excludedReason(r.report_nm)
    if (why) { excluded[why]++; corrections++; continue }
    const code = typeof r.stock_code === 'string' ? r.stock_code.trim() : ''
    if (!/^\d{6}$/.test(code)) { noCode++; continue }
    const k = `${code}|${r.rcept_dt}`
    if (seen.has(k)) continue
    seen.add(k)
    events.push({ code, date: String(r.rcept_dt), cls: String(r.corp_cls ?? '') })
  }
  return { events, corrections, excluded, noCode }
}

// ── 호출 (직렬 · 비유출) ─────────────────────────────────────────────────────

export function makeClient({ key, fetchImpl = globalThis.fetch, maxCalls, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now }) {
  let calls = 0
  let last = -Infinity
  const perReq = httpTimeoutMs('DART_TIMEOUT_MS', 8000)
  /** `{ status, json? }` — status: DART 응답 코드 또는 'HTTP'·'TIMEOUT'·'FAILED'·'BUDGET'. ⛔ 던지지 않는다. */
  async function get(params) {
    if (calls >= maxCalls) return { status: 'BUDGET' }
    const wait = last + MIN_GAP_MS - now()
    if (wait > 0) await sleep(wait)
    calls++
    last = now()
    try {
      const url = new URL(DART_LIST_URL)
      for (const [k, v] of Object.entries({ crtfc_key: key, page_count: String(PAGE_COUNT), sort: 'date', sort_mth: 'desc', ...params })) url.searchParams.set(k, v)
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(perReq) })
      if (!res || !res.ok) return { status: 'HTTP' }
      const json = await res.json()
      return { status: typeof json?.status === 'string' ? json.status : 'FAILED', json }
    } catch (e) {
      // ⛔ e.message·e.cause 금지 — 요청 URL(키)이 섞일 수 있다.
      return { status: e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'TIMEOUT' : 'FAILED' }
    }
  }
  return { get, calls: () => calls }
}

/** 창 전체를 직렬로 읽는다 — `{ status, rows, pages, totalCount }`. 키 오류·한도는 즉시 중단 신호로 올린다. */
export async function scan(client, params) {
  const rows = []
  let totalPage = 1
  let totalCount = null
  let pages = 0
  for (let p = 1; p <= totalPage; p++) {
    if (pages >= SCAN_PAGE_CAP) return { status: 'TRUNCATED', rows, pages, totalCount }
    const r = await client.get({ ...params, page_no: String(p) })
    pages++
    if (r.status === '013') return { status: 'OK', rows, pages, totalCount: 0 }
    if (r.status !== '000') return { status: r.status, rows, pages, totalCount }
    const j = r.json
    if (!Array.isArray(j.list) || !Number.isInteger(j.total_page)) return { status: 'FAILED', rows, pages, totalCount }
    totalPage = Math.max(totalPage, j.total_page)
    totalCount = j.total_count
    rows.push(...j.list)
  }
  return { status: 'OK', rows, pages, totalCount }
}

export const fatal = (s) => KEY_CODES.has(s) || s === '020' || s === 'BUDGET'
const season = (y) => ({ bgn_de: `${y}0715`, end_de: `${y}0814` })

function summarize(s) {
  const { events, corrections, excluded, noCode } = eventsOf(s.rows)
  const matched = s.rows.filter((r) => r && isPrelimEarnings(r.report_nm))
  const names = {}
  for (const r of matched) { const n = clean(r.report_nm, 80); names[n] = (names[n] ?? 0) + 1 }
  const byCls = {}
  for (const e of events) byCls[e.cls || '?'] = (byCls[e.cls || '?'] ?? 0) + 1
  return {
    status: s.status, pages: s.pages, totalCount: s.totalCount,
    matchedRows: matched.length, events: events.length, uniqueCodes: new Set(events.map((e) => e.code)).size,
    corrections, excluded, noCode, byCls, names,
  }
}

async function probe(maxCalls) {
  const key = typeof process.env.DART_API_KEY === 'string' ? process.env.DART_API_KEY.trim() : ''
  if (key === '') {
    console.log('[dn6-probe] status=UNCONFIGURED — DART_API_KEY 미설정 · 호출 0')
    return 0
  }
  const { BT_DIR } = await import('./bt-paths.mjs')
  const client = makeClient({ key, maxCalls })
  const out = { probedAt: new Date().toISOString(), spec: 'DN-6 §8', range: [], window: [], verify: null, seasons: [], estimate: null, aborted: null }
  const stop = (why) => { out.aborted = why; return why }

  // ① 조회 하한
  for (const y of RANGE_YEARS) {
    const r = await client.get({ bgn_de: `${y}0104`, end_de: `${y}0131`, page_no: '1', page_count: '1' })
    out.range.push({ year: y, status: r.status, totalCount: r.json?.total_count ?? null })
    console.log(`① ${y}-01 조회: status=${r.status} total_count=${r.json?.total_count ?? '-'}`)
    if (fatal(r.status)) return finish(out, client, BT_DIR, stop(r.status))
  }
  // ② 회사 코드 없는 검색의 기간 제한 — 3개월 · 5개월 창
  for (const [label, end] of [['3개월', '20250331'], ['5개월', '20250531']]) {
    const r = await client.get({ bgn_de: '20250101', end_de: end, page_no: '1', page_count: '1' })
    out.window.push({ label, status: r.status, message: typeof r.json?.message === 'string' ? clean(r.json.message, 120) : null })
    console.log(`② ${label} 창: status=${r.status}${r.json?.message ? ` (${clean(r.json.message, 120)})` : ''}`)
    if (fatal(r.status)) return finish(out, client, BT_DIR, stop(r.status))
  }
  // ④ 상세 유형 검증 — 같은 시즌을 `I` 전체 · `I002` 로 각각 스캔해 잠정실적 건수 비교
  const all = summarize(await scan(client, { ...season(VERIFY_YEAR), pblntf_ty: 'I' }))
  if (fatal(all.status)) return finish(out, client, BT_DIR, stop(all.status))
  const det = summarize(await scan(client, { ...season(VERIFY_YEAR), pblntf_ty: 'I', pblntf_detail_ty: DETAIL_TY }))
  if (fatal(det.status)) return finish(out, client, BT_DIR, stop(det.status))
  const detailOk = all.status === 'OK' && det.status === 'OK' && det.matchedRows === all.matchedRows && all.matchedRows > 0
  out.verify = { year: VERIFY_YEAR, typeI: all, detail: { ty: DETAIL_TY, ...det }, detailCoversAll: detailOk }
  console.log(`④ ${VERIFY_YEAR} 시즌: I 전체 ${all.pages}쪽 · 일치 ${all.matchedRows}행 / ${DETAIL_TY} ${det.pages}쪽 · 일치 ${det.matchedRows}행 → 상세 유형 ${detailOk ? '충분' : '불충분(I 전체로 수집)'}`)

  // ③·⑤ 시즌 표본
  const params = detailOk ? { pblntf_ty: 'I', pblntf_detail_ty: DETAIL_TY } : { pblntf_ty: 'I' }
  for (const y of SEASON_YEARS) {
    const s = y === VERIFY_YEAR ? (detailOk ? det : all) : summarize(await scan(client, { ...season(y), ...params }))
    out.seasons.push({ year: y, ...s })
    console.log(`③ ${y} 시즌(7/15~8/14): status=${s.status} 쪽 ${s.pages} · 이벤트 ${s.events}(고유 종목 ${s.uniqueCodes}) · 제외 ${s.corrections} ${JSON.stringify(s.excluded)} · 코드 결측 ${s.noCode} · 시장 ${JSON.stringify(s.byCls)}`)
    if (fatal(s.status)) return finish(out, client, BT_DIR, stop(s.status))
  }
  // 전체 수집 추정 — 시즌 1개월 쪽수 × 12개월(상한 추정 · 비시즌 달은 더 적다) × 연수
  const okSeasons = out.seasons.filter((s) => s.status === 'OK')
  const maxPages = okSeasons.length ? Math.max(...okSeasons.map((s) => s.pages)) : null
  out.estimate = maxPages === null ? null : {
    params: detailOk ? `I/${DETAIL_TY}` : 'I',
    pagesPerMonthMax: maxPages,
    calls2016to2026: maxPages * 12 * 11,
    calls2010to2015: maxPages * 12 * 6,
    note: '상한 추정(시즌 달 쪽수 × 12) · 하루 20,000회 한도와 비교',
  }
  if (out.estimate) console.log(`추정: 2016~2026 수집 ≤ ${out.estimate.calls2016to2026}회 · 2010~2015 ≤ ${out.estimate.calls2010to2015}회 (${out.estimate.params})`)
  return finish(out, client, BT_DIR, null)
}

function finish(out, client, btDir, abortedStatus) {
  out.calls = client.calls()
  const dir = join(btDir, 'dart')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'p0-probe.json')
  // 원자적 교체 — 부분 파일을 남기지 않는다.
  writeFileSync(file + '.tmp', JSON.stringify(out, null, 2))
  renameSync(file + '.tmp', file)
  console.log(`[dn6-probe] 호출 ${out.calls}회 · ${abortedStatus ? `중단 status=${abortedStatus}` : '완료'} → ${file}`)
  return abortedStatus ? 1 : 0
}

// ── selftest (호출 0) ───────────────────────────────────────────────────────

async function selftest() {
  assert.equal(isPrelimEarnings('연결재무제표기준영업(잠정)실적(공정공시)'), true)
  assert.equal(isPrelimEarnings('[기재정정]영업(잠정)실적(공정공시)'), true)
  assert.equal(isPrelimEarnings('영업 (잠정) 실적 (공정공시)'), true)
  assert.equal(isPrelimEarnings('매출액또는손익구조30%(대규모법인은15%)이상변동'), false)
  assert.equal(excludedReason('[기재정정]영업(잠정)실적(공정공시)'), 'HEADER')
  assert.equal(excludedReason('[첨부추가]연결재무제표기준영업(잠정)실적(공정공시)'), 'HEADER') // 정정 문구가 없어도 머리표면 제외
  assert.equal(excludedReason('  [첨부정정]영업(잠정)실적'), 'HEADER')
  assert.equal(excludedReason('영업(잠정)실적(공정공시)(자회사의 주요경영사항)'), 'SUBSIDIARY')
  assert.equal(excludedReason('연결재무제표기준영업(잠정)실적(공정공시)(월별)'), 'MONTHLY')
  assert.equal(excludedReason('연결재무제표기준영업(잠정)실적(공정공시)              '), null) // 2025 공백 패딩
  assert.equal(excludedReason('영업(잠정)실적(정정)'), null) // 머리표만 본다
  const ev = eventsOf([
    { report_nm: '영업(잠정)실적(공정공시)', stock_code: '005930', rcept_dt: '20250731', corp_cls: 'Y' },
    { report_nm: '연결재무제표기준영업(잠정)실적(공정공시)', stock_code: '005930', rcept_dt: '20250731', corp_cls: 'Y' }, // 같은 날 중복
    { report_nm: '[기재정정]영업(잠정)실적(공정공시)', stock_code: '000660', rcept_dt: '20250801', corp_cls: 'Y' }, // 정정
    { report_nm: '영업(잠정)실적(공정공시)', stock_code: ' ', rcept_dt: '20250801', corp_cls: 'E' }, // 코드 결측
    { report_nm: '영업(잠정)실적(공정공시)', stock_code: '035720', rcept_dt: '20250806', corp_cls: 'Y' },
    { report_nm: '주요사항보고서(유상증자결정)', stock_code: '111111', rcept_dt: '20250806', corp_cls: 'K' },
    { report_nm: '[첨부추가]영업(잠정)실적(공정공시)', stock_code: '035720', rcept_dt: '20250807', corp_cls: 'Y' }, // 다른 날 수정본 → 중복 이벤트 아님
    { report_nm: '영업(잠정)실적(공정공시)(자회사의 주요경영사항)', stock_code: '222222', rcept_dt: '20250807', corp_cls: 'Y' },
    { report_nm: '영업(잠정)실적(공정공시)(월별)', stock_code: '333333', rcept_dt: '20250807', corp_cls: 'Y' },
    null,
  ])
  assert.equal(ev.events.length, 2)
  assert.equal(ev.corrections, 4)
  assert.deepEqual(ev.excluded, { HEADER: 2, SUBSIDIARY: 1, MONTHLY: 1 })
  assert.equal(ev.noCode, 1)

  // 비유출 — 예외 메시지에 키가 들어 있어도 결과에 남지 않는다 · 직렬 간격 · 예산
  const KEY = 'SECRETKEY1234567890'
  const sleeps = []
  let t = 0
  const throwing = makeClient({ key: KEY, maxCalls: 2, fetchImpl: async (u) => { throw new Error(`fetch failed ${u}`) }, sleep: async (ms) => { sleeps.push(ms); t += ms }, now: () => t })
  const r1 = await throwing.get({ bgn_de: '20250101', end_de: '20250131' })
  const r2 = await throwing.get({ bgn_de: '20250101', end_de: '20250131' })
  const r3 = await throwing.get({ bgn_de: '20250101', end_de: '20250131' })
  assert.deepEqual([r1, r2, r3], [{ status: 'FAILED' }, { status: 'FAILED' }, { status: 'BUDGET' }])
  assert.ok(!JSON.stringify([r1, r2, r3]).includes(KEY))
  assert.equal(sleeps.length, 1)
  assert.ok(sleeps[0] >= MIN_GAP_MS)
  const timeout = makeClient({ key: KEY, maxCalls: 1, fetchImpl: async () => { const e = new Error(KEY); e.name = 'TimeoutError'; throw e } })
  assert.deepEqual(await timeout.get({}), { status: 'TIMEOUT' })

  // scan — 쪽 따라가기 · 013 = 0건 · 키 오류 전파
  const pagesOf = { 1: { status: '000', total_page: 2, total_count: 3, list: [{ report_nm: 'a' }, { report_nm: 'b' }] }, 2: { status: '000', total_page: 2, total_count: 3, list: [{ report_nm: 'c' }] } }
  const fake = makeClient({ key: KEY, maxCalls: 10, sleep: async () => {}, fetchImpl: async (u) => ({ ok: true, json: async () => pagesOf[u.searchParams.get('page_no')] }) })
  const s = await scan(fake, {})
  assert.equal(s.status, 'OK'); assert.equal(s.rows.length, 3); assert.equal(s.pages, 2)
  const empty = makeClient({ key: KEY, maxCalls: 10, sleep: async () => {}, fetchImpl: async () => ({ ok: true, json: async () => ({ status: '013' }) }) })
  assert.equal((await scan(empty, {})).totalCount, 0)
  const badKey = makeClient({ key: KEY, maxCalls: 10, sleep: async () => {}, fetchImpl: async () => ({ ok: true, json: async () => ({ status: '010' }) }) })
  const bk = await scan(badKey, {})
  assert.equal(bk.status, '010'); assert.ok(fatal(bk.status))
  console.log('[selftest] 이벤트·제외 3사유·중복·비유출·직렬 간격·예산·쪽 따라가기 규칙 통과')
  return 0
}

async function main(argv) {
  if (argv.includes('--selftest')) return selftest()
  const i = argv.indexOf('--max-calls')
  const maxCalls = i >= 0 ? Number(argv[i + 1]) : 1500
  if (!Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > 20_000) {
    process.stderr.write('--max-calls 는 1~20000 정수여야 한다\n')
    return 2
  }
  return probe(maxCalls)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    () => {
      // ⛔ 원본 예외 출력 금지(URL·키 비유출).
      process.stderr.write('[dn6-probe] 내부 오류\n')
      process.exit(1)
    },
  )
}
