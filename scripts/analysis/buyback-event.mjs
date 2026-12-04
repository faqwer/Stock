#!/usr/bin/env node
/**
 * 자사주 취득 공시 이벤트 — 공시 **다음 거래일 시가**에 사면 이후 지수보다 나은가 (분석 전용 · 2026-12-03 사용자 요청 · 후보 B)
 *
 *   ① 탐침(DART 호출 ≈ 12회): 표본 달의 주요사항보고서(B001) 건수로 전체 수집 호출 수를 추정한다
 *     node --env-file=.env scripts/analysis/buyback-event.mjs --probe
 *   ② 수집(DART 호출 · 장후만 · 월별 파일 · 이어받기 · ⚠️ 탐침의 추정 호출 수를 보고 사용자 승인 뒤):
 *     node --env-file=.env scripts/analysis/buyback-event.mjs --collect [--from 201512] [--to YYYYMM] [--max-calls 5000]
 *       → <backtest-data>/dart/B001/YYYYMM.json (자사주 취득 공시 행만 저장)
 *   ③ 집계(호출 0):
 *     node scripts/analysis/buyback-event.mjs --run [--load-from 20150101] [--from 20160101] [--to 20231031] [--tag x]
 *   ④ 2단계 견고성 + 포트폴리오(호출 0 · 2026-12-04 · 1단계 두 구간 통과 뒤 · 규칙은 결과 열람 전 고정):
 *     node scripts/analysis/buyback-event.mjs --run2 [--load-from …] [--from …] [--to …] [--tag x]
 *
 * 근거: 국내 연구 — 자기주식 취득 공시 전후 누적 초과수익(+4.1% · 2024~2026 코스피 282건) · 매입 다음 해 +1.9%(주가 안정 목적 +6.8%).
 *   수익 상당 부분이 공시일에 난다 — 그래서 **공시 다음 거래일 시가 진입**(DART list 는 접수 시각이 없다 · 장중 공시라도 당일 진입 가정 금지).
 * 이벤트(사전 고정 · ⛔ 결과를 보고 고치지 마라):
 *   공시 = 주요사항보고서(B001) 중 report_nm 에 '자기주식취득결정' 또는 '자기주식취득신탁계약체결결정' 이 들어간 것 · 유가(Y)·코스닥(K) · 6자리 종목코드.
 *   제외 = 정정·첨부 표기([기재정정]·[첨부추가] 등 '[' 로 시작) · 같은 종목 20거래일 안 재공시(첫 공시만).
 *   '주식소각결정'·자기주식 처분은 범위 밖(B001 상세가 아니거나 반대 방향).
 * 측정: 진입 = 접수일 다음 거래일 시가 · 청산 = 진입 포함 H 거래일째 종가(H = 5·20·60) · 초과 = 같은 시장 지수(유가 → KOSPI · 코스닥 → KOSDAQ)
 *   의 (진입 전일 종가 → 청산일 종가) 대비 · 권리 이벤트 추정(일간 ±31% 초과)·봉 결측 창은 제외. 참고: 공시일 반응(접수일 종가 ÷ 전일 종가 − 1 · 매매 불가 몫).
 * 통과 기준(사전 고정 · 두 구간 모두): 20일 초과 평균 − 0.26%(연도별 거래세+수수료 왕복 근사) > 0 ∧ 이벤트 n ≥ 100.
 *   통과해도 다음 단계는 포트폴리오(동시 보유·비중) 재현 + 사용자 승인이다.
 * 한계: 지수 대비 초과는 시가 진입 vs 전일 종가 기준 지수(갭 몫 차이) · 2026 상법 개정(취득 후 1년 내 소각 의무) 전후 성격 상이 — 연도별로만 본다 · 배당 미반영.
 * ★ DART 인증키는 쿼리스트링(`crtfc_key`) — URL·키·e.message 를 어디에도 싣지 않는다(dn6-dart-probe.mjs 클라이언트 재사용 · `K` · `G-K4`). 직렬 · 80ms 간격(분당 1,000 미만).
 * 계약: 매매 경로 아님 · test-gate 미등록 · state/ 쓰기 0 · KIS·KRX 호출 0 · ⛔ 원천·산출물 커밋 금지
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { kstParts } from '../../engine/calendar.mjs'
import { COMMISSION_PCT_DEFAULT } from '../seed-strategies.mjs'
import { sellTaxPct } from './close-bet-cost.mjs'
import { run as lowvolRun } from './lowvol-core.mjs'
import { BT_DIR, BT_RAW } from './bt-paths.mjs'
import { fatal, makeClient, scan } from './dn6-dart-probe.mjs'
import { MIN_PRICE, isProductLike, loadPeriod } from './l-backtest-run.mjs'

const DIR = join(BT_DIR, 'dart', 'B001')
const JUMP = 0.31
const HORIZONS = [5, 20, 60]
const DEDUP_DAYS = 20
export const COST_HURDLE = 0.0026
const fin = (v) => typeof v === 'number' && Number.isFinite(v)
const pct = (x, d = 3) => (x === null || !fin(x) ? null : Number((x * 100).toFixed(d)))
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

export const isBuyback = (nm) => typeof nm === 'string' && !nm.trim().startsWith('[') && (nm.includes('자기주식취득결정') || nm.includes('자기주식취득신탁계약체결결정'))
export const kindOf = (nm) => (nm.includes('신탁') ? 'TRUST' : 'DIRECT')

const monthsBetween = (from, to) => {
  const out = []
  let y = +from.slice(0, 4), m = +from.slice(4, 6)
  while (y * 100 + m <= +to) {
    out.push(`${y}${String(m).padStart(2, '0')}`)
    if (++m > 12) { m = 1; y++ }
  }
  return out
}
const monthEnd = (ym) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(4, 6), 0)).toISOString().slice(0, 10).replaceAll('-', '')
const todayKst = () => {
  const p = kstParts()
  return `${p.y}${String(p.m).padStart(2, '0')}${String(p.d).padStart(2, '0')}`
}
function afterCloseOnly() {
  const p = kstParts()
  const wd = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()
  const hm = p.hh * 100 + p.mi
  return !(wd >= 1 && wd <= 5 && hm >= 730 && hm < 1540)
}
const dartKey = () => (typeof process.env.DART_API_KEY === 'string' ? process.env.DART_API_KEY.trim() : '')

async function probe() {
  if (!afterCloseOnly()) return console.log('⛔ 평일 07:30~15:40 KST 에는 호출하지 않는다 — 장후에 다시 돈다'), 2
  const key = dartKey()
  if (!key) return console.log('[buyback] DART_API_KEY 미설정 · 호출 0'), 0
  const client = makeClient({ key, maxCalls: 20 })
  const sample = ['201603', '201806', '202003', '202109', '202306', '202509']
  let sum = 0, n = 0, hits = 0
  for (const ym of sample) {
    const r = await client.get({ bgn_de: `${ym}01`, end_de: monthEnd(ym), pblntf_ty: 'B', pblntf_detail_ty: 'B001', page_no: '1' })
    if (r.status !== '000') {
      console.log(`  ${ym}: status=${r.status}`)
      if (fatal(r.status)) break
      continue
    }
    const tc = r.json.total_count
    const hit = (r.json.list ?? []).filter((x) => isBuyback(x.report_nm)).length
    console.log(`  ${ym}: 주요사항보고서 ${tc}건 · 1쪽(100건) 중 자사주 취득 ${hit}건`)
    sum += tc
    hits += hit
    n++
  }
  if (!n) return 1
  const months = monthsBetween('201512', todayKst().slice(0, 6)).length
  const perMonth = sum / n
  console.log(`[buyback] 표본 ${n}달 평균 ${perMonth.toFixed(0)}건/달 → 전체 ${months}달 예상 호출 ≈ ${Math.ceil(months * Math.ceil(perMonth / 100))}회(쪽당 100건 · 80ms 간격 ≈ ${Math.ceil((months * Math.ceil(perMonth / 100) * 0.08) / 60)}분) · 이번 탐침 호출 ${client.calls()}회`)
  console.log(`  (참고: 표본 1쪽의 자사주 취득 비율 ${((hits / (n * 100)) * 100).toFixed(1)}% — 실제 건수는 수집 뒤 확정)`)
  return 0
}

async function collect(argv) {
  const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d)
  const today = todayKst()
  const from = arg('--from', '201512'), to = arg('--to', today.slice(0, 6))
  const maxCalls = Number(arg('--max-calls', '5000'))
  if (!/^\d{6}$/.test(from) || !/^\d{6}$/.test(to) || from > to) return process.stderr.write('--from/--to 는 YYYYMM\n'), 2
  if (!Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > 15000) return process.stderr.write('--max-calls 는 1~15000\n'), 2
  if (!afterCloseOnly()) return process.stderr.write('⛔ 평일 07:30~15:40 KST 에는 수집하지 않는다 — 장후에 다시 돈다\n'), 2
  const key = dartKey()
  if (!key) return console.log('[buyback] DART_API_KEY 미설정 · 호출 0'), 0
  mkdirSync(DIR, { recursive: true })
  const client = makeClient({ key, maxCalls })
  let done = 0, skipped = 0
  const failed = []
  for (const ym of monthsBetween(from, to)) {
    const file = join(DIR, `${ym}.json`)
    if (existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).complete) { skipped++; continue }
    const end = monthEnd(ym)
    const s = await scan(client, { bgn_de: `${ym}01`, end_de: end < today ? end : today, pblntf_ty: 'B', pblntf_detail_ty: 'B001' })
    if (s.status !== 'OK') {
      failed.push(`${ym}:${s.status}`)
      if (fatal(s.status)) { process.stderr.write(`[buyback] ${ym} status=${s.status} — 중단\n`); break }
      continue
    }
    const rows = s.rows.filter((r) => r && isBuyback(r.report_nm)).map((r) => ({ rcept_no: String(r.rcept_no ?? ''), rcept_dt: String(r.rcept_dt ?? ''), stock_code: String(r.stock_code ?? ''), corp_cls: String(r.corp_cls ?? ''), report_nm: String(r.report_nm ?? '') }))
    writeFileSync(file + '.tmp', JSON.stringify({ month: ym, fetchedOn: today, complete: end < today, totalCount: s.totalCount, pages: s.pages, rows }))
    renameSync(file + '.tmp', file)
    done++
    console.log(`[buyback] ${ym} 쪽 ${s.pages} · 주요사항보고서 ${s.totalCount} · 자사주 취득 ${rows.length}`)
  }
  console.log(`[buyback] 받음 ${done} · 건너뜀 ${skipped} · 실패 ${failed.length}${failed.length ? ` (${failed.join(' ')})` : ''} · 호출 ${client.calls()}회 → ${DIR}`)
  return failed.length ? 1 : 0
}

/** 월별 파일 → 이벤트(정정 제외 · 같은 종목 20거래일 안 재공시 제외). 빠진 달이 있으면 던진다(부분 원천 판정 금지). */
export function loadEvents(fromYm, toYm, tradingDays) {
  const need = monthsBetween(fromYm, toYm)
  const missing = need.filter((ym) => !existsSync(join(DIR, `${ym}.json`)))
  if (missing.length) throw new Error(`DART B001 월별 파일 없음 ${missing.length}개(${missing.slice(0, 6).join(',')}${missing.length > 6 ? '…' : ''}) — --collect 를 먼저 돈다`)
  const rows = need.flatMap((ym) => JSON.parse(readFileSync(join(DIR, `${ym}.json`), 'utf8')).rows)
  const pos = new Map(tradingDays.map((d, i) => [d, i]))
  const idxAfter = (dt) => {
    // 접수일 다음 거래일 인덱스
    let lo = 0, hi = tradingDays.length
    while (lo < hi) {
      const m = (lo + hi) >> 1
      if (tradingDays[m] <= dt) lo = m + 1
      else hi = m
    }
    return lo < tradingDays.length ? lo : null
  }
  const ev = []
  const lastAt = new Map()
  for (const r of rows.filter((x) => isBuyback(x.report_nm) && /^\d{6}$/.test(x.stock_code.trim()) && (x.corp_cls === 'Y' || x.corp_cls === 'K')).sort((a, b) => a.rcept_dt.localeCompare(b.rcept_dt) || a.rcept_no.localeCompare(b.rcept_no))) {
    const code = r.stock_code.trim()
    const ei = idxAfter(r.rcept_dt)
    if (ei === null) continue
    const prev = lastAt.get(code)
    if (prev !== undefined && ei - prev < DEDUP_DAYS) continue
    lastAt.set(code, ei)
    ev.push({ code, rcept: r.rcept_dt, entryIdx: ei, cls: r.corp_cls, kind: kindOf(r.report_nm), rceptIdx: pos.get(r.rcept_dt) ?? null })
  }
  return ev
}

export function run({ rawDir = BT_RAW, loadFrom = null, from = null, to = null } = {}) {
  const { tradingDays, series, idx } = loadPeriod({ rawDir, loadFrom, to })
  const fromYm = (from ?? tradingDays[0]).slice(0, 6), toYm = (to ?? tradingDays.at(-1)).slice(0, 6)
  const events = loadEvents(fromYm, toYm, tradingDays).filter((e) => (!from || tradingDays[e.entryIdx] >= from) && (!to || tradingDays[e.entryIdx] <= to))
  const idxMap = { Y: new Map(idx.KOSPI.map((x) => [x.date, x.close])), K: new Map(idx.KOSDAQ.map((x) => [x.date, x.close])) }
  const recs = []
  let dropped = 0
  for (const e of events) {
    const s = series.get(e.code)
    const d0 = tradingDays[e.entryIdx]
    const si = s?.at.get(d0)
    if (si === undefined || si < 1) { dropped++; continue }
    const open = s.bars[si].open
    if (!(open > 0) || Math.abs(open / s.bars[si - 1].close - 1) > JUMP) { dropped++; continue }
    const rec = { year: d0.slice(0, 4), kind: e.kind, cls: e.cls }
    // 공시일 반응(참고 · 매매 불가 몫)
    const ri = e.rceptIdx !== null ? s.at.get(tradingDays[e.rceptIdx]) : undefined
    rec.ann = ri !== undefined && ri >= 1 && s.bars[ri - 1].close > 0 && Math.abs(s.bars[ri].close / s.bars[ri - 1].close - 1) <= JUMP ? s.bars[ri].close / s.bars[ri - 1].close - 1 : null
    let ok = true
    for (const H of HORIZONS) {
      const xi = si + H - 1
      if (xi >= s.bars.length) { ok = false; break }
      let bad = false
      for (let k = si + 1; k <= xi; k++) if (!(s.bars[k].close > 0) || Math.abs(s.bars[k].close / s.bars[k - 1].close - 1) > JUMP) bad = true
      if (bad) { ok = false; break }
      const r = s.bars[xi].close / open - 1
      const dPrev = tradingDays[e.entryIdx - 1], dExit = s.bars[xi].date
      const i0 = idxMap[e.cls].get(dPrev), i1 = idxMap[e.cls].get(dExit)
      rec[`r${H}`] = r
      rec[`x${H}`] = i0 && i1 ? r - (i1 / i0 - 1) : null
    }
    if (!ok || HORIZONS.some((H) => rec[`x${H}`] === null)) { dropped++; continue }
    recs.push(rec)
  }
  const summ = (xs) => {
    const o = { n: xs.length, annPct: pct(mean(xs.filter((x) => x.ann !== null).map((x) => x.ann))) }
    for (const H of HORIZONS) {
      o[`r${H}`] = pct(mean(xs.map((x) => x[`r${H}`])))
      o[`x${H}`] = pct(mean(xs.map((x) => x[`x${H}`])))
      o[`win${H}`] = xs.length ? pct(xs.filter((x) => x[`x${H}`] > 0).length / xs.length, 1) : null
    }
    return o
  }
  const group = (f) => Object.fromEntries([...new Set(recs.map(f))].sort().map((k) => [k, summ(recs.filter((x) => f(x) === k))]))
  const all = summ(recs)
  return {
    events: events.length,
    dropped,
    all,
    byKind: group((x) => x.kind),
    byMarket: group((x) => x.cls),
    byYear: group((x) => x.year),
    criteria: { net20Pct: all.x20 === null ? null : Number((all.x20 - COST_HURDLE * 100).toFixed(3)), pass: all.n >= 100 && all.x20 !== null && all.x20 - COST_HURDLE * 100 > 0 },
  }
}

/**
 * 2단계(사전 고정 · 2026-12-04):
 *   견고성 — 20일 초과의 중앙값 · 양끝 5% 절사 평균 · **같은 시장 유동 종목 동일 가중 평균 대비 초과**(시총가중 지수 ↔ 중소형 쏠림 보정 ·
 *     유동 = 진입 전일 기준 종가 ≥ MIN_PRICE · 20일 평균 거래대금 ≥ 10억 · 보통주) · 유동 이벤트만 · 2020-03 접수 제외.
 *   포트폴리오 — 유동 이벤트만 · 진입일 시가 매수(전일 종가 기준 계좌의 10% · 현금 한도) · 동시 최대 10 · 자리가 없으면 건너뜀(같은 날 여럿이면 20일 평균 거래대금 큰 순) ·
 *     진입 포함 20거래일째 종가 매도 · 수수료 편도 COMMISSION_PCT_DEFAULT · 매도 거래세 연도별 · S1 슬리피지 0 · S2 편도 0.05% · 보유 중 일간 ±31% 초과 = 0(권리 이벤트) ·
 *     봉 결측 = 값 유지 · 예정일 봉 없으면 다음 봉 종가에 매도.
 *   통과(두 구간 모두): ① 중앙값 > 0 ∧ 동일 가중 대비 초과 평균 > 0 ② 포트폴리오 S2 연수익 > 0 ∧ MDD 가 CAP30(lowvol-core 의 운영 월간 보유 산식 · S2)보다 나쁘지 않음.
 */
const LIQ_VALUE = 10e8
const SLOTS = 10
const HOLD = 20

function avgValue(s, i) {
  if (i < 20) return null
  let v = 0
  for (let k = i - 19; k <= i; k++) {
    const b = s.bars[k]
    if (!fin(b.close) || !fin(b.volume)) return null
    v += b.close * b.volume
  }
  return v / 20
}

export function run2({ rawDir = BT_RAW, loadFrom = null, from = null, to = null, fee = COMMISSION_PCT_DEFAULT / 100 } = {}) {
  const P = loadPeriod({ rawDir, loadFrom, to })
  const { tradingDays, series, byDay } = P
  const fromYm = (from ?? tradingDays[0]).slice(0, 6), toYm = (to ?? tradingDays.at(-1)).slice(0, 6)
  const events = loadEvents(fromYm, toYm, tradingDays).filter((e) => (!from || tradingDays[e.entryIdx] >= from) && (!to || tradingDays[e.entryIdx] <= to))
  // 같은 시장 유동 종목 동일 가중 20일 수익(진입일 시가 → 진입 포함 20거래일째 종가) — (진입일, 시장) 메모
  const ewMemo = new Map()
  const ewRet = (ei, cls) => {
    const k = `${ei}|${cls}`
    if (ewMemo.has(k)) return ewMemo.get(k)
    const m = cls === 'Y' ? 'KOSPI' : 'KOSDAQ'
    const y = tradingDays[ei - 1]
    const rs = []
    for (const [tk, name] of byDay.get(y)?.[m] ?? []) {
      if (!/^\d{6}$/.test(tk) || isProductLike(name)) continue
      const s = series.get(tk)
      const yi = s?.at.get(y)
      if (yi === undefined || !(s.bars[yi].close >= MIN_PRICE) || !(avgValue(s, yi) >= LIQ_VALUE)) continue
      const si = s.at.get(tradingDays[ei])
      if (si !== yi + 1) continue
      const xi = si + HOLD - 1
      if (xi >= s.bars.length || !(s.bars[si].open > 0)) continue
      let bad = Math.abs(s.bars[si].open / s.bars[yi].close - 1) > JUMP
      for (let q = si + 1; q <= xi && !bad; q++) if (!(s.bars[q].close > 0) || Math.abs(s.bars[q].close / s.bars[q - 1].close - 1) > JUMP) bad = true
      if (!bad) rs.push(s.bars[xi].close / s.bars[si].open - 1)
    }
    const v = rs.length >= 30 ? mean(rs) : null
    ewMemo.set(k, v)
    return v
  }
  const recs = []
  for (const e of events) {
    const s = series.get(e.code)
    const si = s?.at.get(tradingDays[e.entryIdx])
    if (si === undefined || si < 21) continue
    const open = s.bars[si].open
    if (!(open > 0) || Math.abs(open / s.bars[si - 1].close - 1) > JUMP) continue
    const xi = si + HOLD - 1
    if (xi >= s.bars.length) continue
    let bad = false
    for (let q = si + 1; q <= xi; q++) if (!(s.bars[q].close > 0) || Math.abs(s.bars[q].close / s.bars[q - 1].close - 1) > JUMP) bad = true
    if (bad) continue
    const r = s.bars[xi].close / open - 1
    const ew = ewRet(e.entryIdx, e.cls)
    const val = avgValue(s, si - 1)
    recs.push({ ...e, r, ew, xew: ew === null ? null : r - ew, liquid: val !== null && val >= LIQ_VALUE && s.bars[si - 1].close >= MIN_PRICE, val, m2003: e.rcept.slice(0, 6) === '202003' })
  }
  const median = (xs) => {
    if (!xs.length) return null
    const a = [...xs].sort((p, q) => p - q)
    return a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2
  }
  const trimmed = (xs) => {
    if (xs.length < 20) return mean(xs)
    const a = [...xs].sort((p, q) => p - q)
    const k = Math.floor(a.length * 0.05)
    return mean(a.slice(k, a.length - k))
  }
  const rob = (xs) => {
    const x = xs.filter((r) => r.xew !== null)
    return { n: xs.length, meanRawPct: pct(mean(xs.map((r) => r.r))), medianRawPct: pct(median(xs.map((r) => r.r))), meanXewPct: pct(mean(x.map((r) => r.xew))), medianXewPct: pct(median(x.map((r) => r.xew))), trimmedXewPct: pct(trimmed(x.map((r) => r.xew))), winXewPct: x.length ? pct(x.filter((r) => r.xew > 0).length / x.length, 1) : null }
  }
  const robust = {
    all: rob(recs),
    liquid: rob(recs.filter((r) => r.liquid)),
    ex202003: rob(recs.filter((r) => !r.m2003)),
    liquidEx202003: rob(recs.filter((r) => r.liquid && !r.m2003)),
    trust: rob(recs.filter((r) => r.kind === 'TRUST' && r.liquid)),
    direct: rob(recs.filter((r) => r.kind === 'DIRECT' && r.liquid)),
  }
  // ── 포트폴리오 ──
  const liquidEvents = recs.filter((r) => r.liquid)
  const byEntry = new Map()
  for (const r of liquidEvents) {
    if (!byEntry.has(r.entryIdx)) byEntry.set(r.entryIdx, [])
    byEntry.get(r.entryIdx).push(r)
  }
  const startIdx = liquidEvents.length ? Math.min(...liquidEvents.map((r) => r.entryIdx)) : null
  let endIdx = tradingDays.length - 1
  if (to) while (endIdx > 0 && tradingDays[endIdx] > to) endIdx--
  const portfolio = {}
  for (const [sk, slip] of [['S1', 0], ['S2', 0.0005]]) {
    if (startIdx === null) break
    let cash = 1
    let pos = [] // { code, s, units, last, exitIdx }
    const eq = []
    let taken = 0, skipped = 0
    const yearly = {}
    let prevEq = 1
    for (let i = startIdx; i <= endIdx; i++) {
      const d = tradingDays[i]
      const equityPrev = cash + pos.reduce((a, p) => a + p.units * p.last, 0)
      // 진입(시가)
      const cand = (byEntry.get(i) ?? []).sort((a, b) => b.val - a.val)
      for (const c of cand) {
        if (pos.length >= SLOTS || pos.some((p) => p.code === c.code)) { skipped++; continue }
        const s = series.get(c.code)
        const si = s.at.get(d)
        const open = s.bars[si].open
        const budget = Math.min(equityPrev / SLOTS, cash)
        if (budget <= 0) { skipped++; continue }
        const units = budget / (open * (1 + fee + slip))
        cash -= budget
        pos.push({ code: c.code, s, units, last: open, exitIdx: i + HOLD - 1 })
        taken++
      }
      // 종가 평가 · 매도
      const keep = []
      for (const p of pos) {
        const k = p.s.at.get(d)
        if (k !== undefined) {
          const c = p.s.bars[k].close
          if (c > 0) p.last = Math.abs(c / p.last - 1) <= JUMP ? c : p.last
        }
        if (i >= p.exitIdx && k !== undefined) cash += p.units * p.last * (1 - fee - slip - sellTaxPct(d) / 100)
        else keep.push(p)
      }
      pos = keep
      const E = cash + pos.reduce((a, p) => a + p.units * p.last, 0)
      eq.push(E)
      yearly[d.slice(0, 4)] = (yearly[d.slice(0, 4)] ?? 1) * (E / prevEq)
      prevEq = E
    }
    let peak = 1, mdd = 0
    for (const v of eq) { peak = Math.max(peak, v); mdd = Math.min(mdd, v / peak - 1) }
    const yrs = eq.length / 252
    const total = eq.at(-1)
    portfolio[sk] = { taken, skipped, totalPct: pct(total - 1, 2), cagrPct: pct(yrs > 0 ? total ** (1 / yrs) - 1 : null, 2), mddPct: pct(mdd, 2), byYearPct: Object.fromEntries(Object.entries(yearly).map(([y, v]) => [y, pct(v - 1, 1)])) }
  }
  const lv = lowvolRun({ rawDir, loadFrom, from, to })
  const cap30 = lv.scenarios.S2.CAP30
  const L = robust.liquid
  const c1 = fin(L.medianXewPct) && L.medianXewPct > 0 && fin(L.meanXewPct) && L.meanXewPct > 0
  const c2 = fin(portfolio.S2?.cagrPct) && portfolio.S2.cagrPct > 0 && fin(portfolio.S2?.mddPct) && portfolio.S2.mddPct >= cap30.mddPct
  return { events: events.length, recs: recs.length, robust, portfolio, cap30S2: { cagrPct: cap30.cagrPct, mddPct: cap30.mddPct, totalPct: cap30.totalPct }, kospiTotalPct: lv.kospiTotalPct, criteria: { c1_medianAndEwPositive: c1, c2_portfolioPositiveAndMddOk: c2, pass: c1 && c2 } }
}

function print2(r, meta) {
  const log = (s) => process.stdout.write(`${s}\n`)
  const pad = (v, w) => String(v ?? '-').padStart(w)
  log(`[2단계] 자사주 취득 공시 · ${meta.from ?? '처음'}~${meta.to ?? '끝'} · 이벤트 ${r.events} · 20일 창 유효 ${r.recs}`)
  log('20일 = 접수 다음 거래일 시가 → 20거래일째 종가 · EW = 같은 시장 유동 종목(종가 ≥ 3,000 · 20일 평균 거래대금 ≥ 10억) 동일 가중 같은 창')
  log('  묶음                  |     n | 평균% | 중앙값% | EW 대비 평균% | EW 대비 중앙값% | EW 대비 절사평균% | EW 대비 승률%')
  const lab = { all: '전체', liquid: '유동만', ex202003: '2020-03 제외', liquidEx202003: '유동 · 2020-03 제외', trust: '유동 · 신탁', direct: '유동 · 직접 취득' }
  for (const [k, x] of Object.entries(r.robust)) log(`  ${lab[k].padEnd(20)} | ${pad(x.n, 5)} | ${pad(x.meanRawPct, 6)} | ${pad(x.medianRawPct, 7)} | ${pad(x.meanXewPct, 12)} | ${pad(x.medianXewPct, 14)} | ${pad(x.trimmedXewPct, 15)} | ${pad(x.winXewPct, 11)}`)
  log('')
  log(`[포트폴리오] 유동 이벤트 · 동시 ${SLOTS} · 종목당 계좌 10% · ${HOLD}거래일 보유 · 비교 CAP30(운영 월간 보유 산식 · S2) 연 ${r.cap30S2.cagrPct}% · MDD ${r.cap30S2.mddPct}% · KOSPI 단순 ${r.kospiTotalPct}%`)
  for (const [sk, x] of Object.entries(r.portfolio)) {
    log(`  ${sk}${sk === 'S2' ? '(슬리피지 0.05%)' : '(슬리피지 0)'} | 누적 ${x.totalPct}% · 연 ${x.cagrPct}% · MDD ${x.mddPct}% · 편입 ${x.taken} · 자리 없어 건너뜀 ${x.skipped}`)
    log(`      연도별 %: ${Object.entries(x.byYearPct).map(([y, v]) => `${y} ${v}`).join(' · ')}`)
  }
  log('')
  const c = r.criteria
  log(`[2단계 사전 기준] ① 유동 이벤트 EW 대비 중앙값 > 0 ∧ 평균 > 0 → ${c.c1_medianAndEwPositive ? '충족' : '미충족'} · ② 포트폴리오 S2 연수익 > 0 ∧ MDD ≥ CAP30 → ${c.c2_portfolioPositiveAndMddOk ? '충족' : '미충족'} · 이 구간 ${c.pass ? '통과' : '미통과'}(두 구간 모두 통과해야 운영 스펙 논의)`)
  log('※ DART 접수 시각 없음 → 다음 날 시가 · 배당 미반영 · 상장폐지 창 제외(낙관 쪽). 투자 자문 아님.')
}

function print(r, meta) {
  const log = (s) => process.stdout.write(`${s}\n`)
  const pad = (v, w) => String(v ?? '-').padStart(w)
  log(`자사주 취득 공시 이벤트 · ${meta.from ?? '처음'}~${meta.to ?? '끝'} · 이벤트 ${r.events} · 제외(창 결측·권리 이벤트) ${r.dropped}`)
  log('진입 = 접수일 다음 거래일 시가 · 초과 = 같은 시장 지수 대비(전일 종가 기준) · 공시일 반응 = 접수일 종가 ÷ 전일 종가(매매 불가 몫 · 참고)')
  log('')
  log('  묶음            |     n | 공시일% | 5일% (초과%) | 20일% (초과%) | 20일 초과 승률% | 60일% (초과%)')
  const line = (lab, x) => log(`  ${lab.padEnd(15)} | ${pad(x.n, 5)} | ${pad(x.annPct, 7)} | ${pad(`${x.r5} (${x.x5})`, 14)} | ${pad(`${x.r20} (${x.x20})`, 15)} | ${pad(x.win20, 13)} | ${pad(`${x.r60} (${x.x60})`, 15)}`)
  line('전체', r.all)
  for (const [k, x] of Object.entries(r.byKind)) line(k === 'TRUST' ? '신탁계약' : '직접 취득', x)
  for (const [k, x] of Object.entries(r.byMarket)) line(k === 'Y' ? '유가' : '코스닥', x)
  log('')
  log('[연도별]')
  for (const [k, x] of Object.entries(r.byYear)) line(k, x)
  log('')
  log(`[사전 기준] 20일 초과 평균 − ${COST_HURDLE * 100}% = ${r.criteria.net20Pct}%p · n ${r.all.n} ≥ 100 → 이 구간 ${r.criteria.pass ? '통과' : '미통과'}(두 구간 모두 통과해야 다음 단계)`)
  log('※ DART 접수 시각 없음 → 다음 날 시가 진입 · 지수 대비는 근사 · 2026 상법 개정 전후 성격 상이 · 배당 미반영. 투자 자문 아님.')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2)
  const opt = (k) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : null)
  if (argv.includes('--probe')) process.exitCode = await probe()
  else if (argv.includes('--collect')) process.exitCode = await collect(argv)
  else if (argv.includes('--run2')) {
    const meta = { from: opt('from'), to: opt('to') }
    const r = run2({ loadFrom: opt('load-from'), from: meta.from, to: meta.to })
    print2(r, meta)
    const out = join(BT_DIR, `buyback-event2${opt('tag') ? `-${opt('tag')}` : ''}.json`)
    writeFileSync(out, `${JSON.stringify({ ...meta, ...r }, null, 2)}\n`)
    process.stdout.write(`→ ${out}\n`)
  } else if (argv.includes('--run')) {
    const meta = { from: opt('from'), to: opt('to') }
    const r = run({ loadFrom: opt('load-from'), from: meta.from, to: meta.to })
    print(r, meta)
    const out = join(BT_DIR, `buyback-event${opt('tag') ? `-${opt('tag')}` : ''}.json`)
    writeFileSync(out, `${JSON.stringify({ ...meta, ...r }, null, 2)}\n`)
    process.stdout.write(`→ ${out}\n`)
  } else process.stdout.write('사용법: --probe | --collect | --run (머리 주석 참조)\n')
}
