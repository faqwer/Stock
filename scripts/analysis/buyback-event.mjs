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
import { BT_DIR, BT_RAW } from './bt-paths.mjs'
import { fatal, makeClient, scan } from './dn6-dart-probe.mjs'
import { loadPeriod } from './l-backtest-run.mjs'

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
  else if (argv.includes('--run')) {
    const meta = { from: opt('from'), to: opt('to') }
    const r = run({ loadFrom: opt('load-from'), from: meta.from, to: meta.to })
    print(r, meta)
    const out = join(BT_DIR, `buyback-event${opt('tag') ? `-${opt('tag')}` : ''}.json`)
    writeFileSync(out, `${JSON.stringify({ ...meta, ...r }, null, 2)}\n`)
    process.stdout.write(`→ ${out}\n`)
  } else process.stdout.write('사용법: --probe | --collect | --run (머리 주석 참조)\n')
}
