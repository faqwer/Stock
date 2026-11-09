#!/usr/bin/env node
/**
 * 후보 `DN` DN-6 D6-1 — 주도주 장세 필터(L1·L2) · 잠정실적 공시 뒤 드리프트(P1·P2) (사전 고정 · 스펙 docs/WORK-2026-11-09-dn6-leader-pead-hypotheses.md)
 *
 *     node --env-file=.env scripts/analysis/dn6-leader-pead.mjs --collect-dart [--from YYYYMM] [--to YYYYMM] [--max-calls N]
 *         # DART 공시 목록 수집(무료 · 장후만 · 월별 파일 · 이어받기) → <backtest-data>/dart/I002/YYYYMM.json
 *     node --max-old-space-size=8192 scripts/analysis/dn6-leader-pead.mjs [--master <kospi_code.mst 또는 .zip>]   # 생략 = cache/master/kospi_code.mst.zip
 *         # 호출 0 · 세 기간 × 4변형 × 비용 2 → <backtest-data>/dn6-leader-pead.json
 *     node --max-old-space-size=8192 scripts/analysis/dn6-leader-pead.mjs --master <kospi_code.mst> --unseal --only L1,P2
 *         # D6-3 봉인 2011~15 · 사용자가 고른 PASS 변형 ≤ 2 · 단 1회(dn6-seal.json 이 있으면 거부)
 *     node scripts/analysis/dn6-leader-pead.mjs --selftest   # 합성 데이터 규칙 점검(호출 0 · 결과 열람 전)
 *
 * 체결·손절·하루 순서·종목군은 DN-5 `simulate` 그대로(공유 함수 · 사본 금지) — 여기서는 `LEAD_ON`(§4.1)과 P 신호(§4.2)만 만든다.
 * ⛔ 결과를 보고 창·배수·임계·종목 수·청산을 바꾸지 마라(사전 고정 · 변형 추가 = 사용자 판정).
 * ★ DART 키는 쿼리스트링이다 — 호출은 `dn6-dart-probe.mjs::makeClient`(URL·키 비유출)만 쓴다.
 * ⛔ test-gate 미등록 · state/ 무접촉 · 원천·산출물 커밋 금지(KRX 약관 §11②). 면책: 분석 도구이며 투자 자문이 아니다.
 */

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { kstParts } from '../../engine/calendar.mjs'
import { cachePath } from '../../engine/paths.mjs'
import { BT_DIR } from './bt-paths.mjs'
import { eventsOf, fatal, isPrelimEarnings, makeClient, scan } from './dn6-dart-probe.mjs'
import { loadSectors, sectorMembers, sectorReturns, sectorStrength, simulate, topByMcap, VARIANTS as V5 } from './dn5-swing.mjs'

const fin = (v) => typeof v === 'number' && Number.isFinite(v)

/** §4 — 예산 4 · 이 목록 밖은 재지 않는다. L 은 DN-5 S3c·S3b 그대로 + LEAD_ON. */
export const VARIANTS = Object.freeze({
  L1: { ...V5.S3c, lead: true },
  L2: { ...V5.S3b, lead: true },
  P1: { kind: 'P', stopK: 2, maxHold: 40 },
  P2: { kind: 'P', exit: 'chandelier', stopK: 2, maxHold: 60 },
})
/** §4.1 — 업종 강도 창 · 중앙값 비교 이력. */
export const LEAD = Object.freeze({ win: 63, look: 252 })
/** §4.2 — Q2 확정. */
export const PEAD = Object.freeze({ earMin: 0.04, volMult: 2, volWin: 20 })

// 기간 — DN-5 와 같은 세 기간(⛔ 2016 이전 평가 금지) · 봉인은 --unseal 전용.
const { PERIODS } = await import('./dn-h5.mjs')
export const SEAL = Object.freeze({ tag: 'p2011', loadFrom: '20100101', from: '20110101', to: '20151231' })

const DART_DIR = join(BT_DIR, 'dart', 'I002')

/** 기준선 B(DN-0a · 출하 기본 · 보수 · 비용 0.35%p) — DN-5 판정과 같은 값. `dn-account.json` 이 없을 때만 쓴다. */
export const B_FIXED = Object.freeze({
  'p2016|보수|0.35': { total: -0.1643866406249994, mdd: -0.20041708280471981 },
  'p2020|보수|0.35': { total: -0.4044856805875, mdd: -0.42952984783581016 },
  'p2023|보수|0.35': { total: -0.2729942378249991, mdd: -0.2874833648201095 },
})

// ── §4.1 LEAD_ON ────────────────────────────────────────────────────────────

/** 모집단 표준편차(n ≥ 2) · 아니면 null. */
export function popStd(xs) {
  if (xs.length < 2) return null
  const m = xs.reduce((a, x) => a + x, 0) / xs.length
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / xs.length)
}
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b)
  const h = s.length >> 1
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2
}

/** `D[i]`(null 허용) → LEAD_ON[i] — 직전 `look` 개 D 가 전부 있고 D[i] ≥ 그 중앙값일 때만 true(예열 부족 = false). */
export function leadOnFromD(D, look = LEAD.look) {
  return D.map((x, i) => {
    if (!fin(x) || i < look) return false
    const prev = D.slice(i - look, i)
    return prev.every(fin) && x >= median(prev)
  })
}

/** 업종 63일 수익률의 업종 간 표준편차 D(t) → `{ leadOn: Map<t, boolean>, D: Map<t, number|null> }`. */
export function leadOnSeries(d, sectors) {
  const { tradingDays, byDay } = d
  const secRet = sectorReturns(d, sectors)
  const Ds = tradingDays.map((t, di) => {
    if (di < 1) return null
    const U = topByMcap(byDay.get(t), ['KOSPI'], 200).filter((x) => sectors.has(x.tk))
    const strength = sectorStrength(secRet, sectorMembers(U, sectors), tradingDays, di, LEAD.win)
    return popStd(strength.map((x) => x.lvl - 1))
  })
  const on = leadOnFromD(Ds)
  return { leadOn: new Map(tradingDays.map((t, i) => [t, on[i]])), D: new Map(tradingDays.map((t, i) => [t, Ds[i]])) }
}

// ── §4.2 P 신호 ─────────────────────────────────────────────────────────────

/** 첫 거래일 ≥ ymd 의 인덱스(없으면 -1). */
function firstOnOrAfter(days, ymd) {
  let lo = 0
  let hi = days.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (days[mid] < ymd) lo = mid + 1
    else hi = mid
  }
  return lo < days.length ? lo : -1
}

/**
 * 이벤트 `{ code, date }` → 신호 `Map<신호일 t, ticker[]>` · 체결은 simulate 가 t+1 시가로(= 공시일 기준 d+2).
 * 공시일 `d` 가 휴장일이면 그 뒤 첫 거래일을 `d` 로 본다. EAR = 종가(d+1)÷종가(d−1)−1 − 같은 창 소속 시장 지수 수익률(수정 종가).
 * 거래량 = d 또는 d+1 원거래량 ≥ d 직전 20봉 평균 × 2(20봉이 다 차지 않으면 탈락).
 */
export function peadSignals(d, events, cfg = PEAD) {
  const { tradingDays, series, idx } = d
  const signals = new Map()
  const st = { events: events.length, outOfData: 0, noSeries: 0, noBars: 0, earPass: 0, volPass: 0, signals: 0, byDay: new Map() }
  for (const e of events) {
    const i0 = firstOnOrAfter(tradingDays, e.date)
    if (i0 < 1 || i0 + 1 >= tradingDays.length) { st.outOfData++; continue }
    const s = series.get(e.code)
    if (!s) { st.noSeries++; continue }
    const [tm, t0, t1] = [tradingDays[i0 - 1], tradingDays[i0], tradingDays[i0 + 1]]
    const [bm, b0, b1] = [tm, t0, t1].map((t) => s.at.get(t))
    if (bm === undefined || b0 === undefined || b1 === undefined) { st.noBars++; continue }
    const ix = idx[s.market]
    if (!ix || !fin(ix[i0 - 1]?.close) || !fin(ix[i0 + 1]?.close) || !(s.bars[bm].close > 0)) { st.noBars++; continue }
    const ear = s.bars[b1].close / s.bars[bm].close - 1 - (ix[i0 + 1].close / ix[i0 - 1].close - 1)
    if (!(ear >= cfg.earMin)) continue
    st.earPass++
    const prior = s.bars.slice(b0 - cfg.volWin, b0)
    if (b0 < cfg.volWin || prior.length !== cfg.volWin || !prior.every((b) => fin(b.volume))) continue
    const avg = prior.reduce((a, b) => a + b.volume, 0) / cfg.volWin
    const vmax = Math.max(fin(s.bars[b0].volume) ? s.bars[b0].volume : -Infinity, fin(s.bars[b1].volume) ? s.bars[b1].volume : -Infinity)
    if (!(avg > 0 && vmax >= cfg.volMult * avg)) continue
    st.volPass++
    const list = signals.get(t1) ?? []
    if (!list.includes(e.code)) {
      list.push(e.code)
      st.signals++
      st.byDay.set(t1, (st.byDay.get(t1) ?? 0) + 1)
    }
    signals.set(t1, list)
  }
  return { signals, stats: st }
}

/** 기간 안(신호일 ∈ [from, to])만 센 P 통계. */
function peadStatsIn(st, P) {
  let n = 0
  for (const [t, c] of st.byDay) if (t >= P.from && (!P.to || t <= P.to)) n += c
  return { signalsInPeriod: n }
}

// ── DART 원천(월별 파일) ────────────────────────────────────────────────────

const monthsBetween = (from, to) => {
  const out = []
  let y = +from.slice(0, 4)
  let m = +from.slice(4, 6)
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

/** 이벤트 판독 — 필요한 달이 하나라도 없으면 던진다(부분 원천으로 판정하지 않는다). */
export function loadEvents(fromYmd, toYmd, dir = DART_DIR) {
  const need = monthsBetween(fromYmd.slice(0, 6), toYmd.slice(0, 6))
  const missing = need.filter((ym) => !existsSync(join(dir, `${ym}.json`)))
  if (missing.length) throw new Error(`DART 월별 파일 없음 ${missing.length}개(${missing.slice(0, 3).join(',')}…) — --collect-dart 를 먼저 돈다`)
  const rows = []
  const partial = []
  for (const ym of need) {
    const f = JSON.parse(readFileSync(join(dir, `${ym}.json`), 'utf8'))
    if (!f.complete) partial.push(`${ym}(${f.fetchedOn})`)
    rows.push(...f.rows)
  }
  const ev = eventsOf(rows)
  return { events: ev.events, excluded: ev.excluded, noCode: ev.noCode, months: need.length, partial }
}

async function collectDart(argv) {
  const arg = (k, dflt) => {
    const i = argv.indexOf(k)
    return i >= 0 ? argv[i + 1] : dflt
  }
  const today = todayKst()
  const from = arg('--from', '201512')
  const to = arg('--to', today.slice(0, 6))
  const maxCalls = Number(arg('--max-calls', '12000'))
  if (!/^\d{6}$/.test(from) || !/^\d{6}$/.test(to) || from > to || from < '201001') { process.stderr.write('--from/--to 는 YYYYMM(201001 이후 · from ≤ to)\n'); return 2 }
  if (!Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > 20_000) { process.stderr.write('--max-calls 는 1~20000 정수\n'); return 2 }
  // Q4 — 장후에만(평일 07:30~15:40 KST 거부 · 휴장일도 보수적으로 거부)
  const p = kstParts()
  const wd = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()
  const hm = p.hh * 100 + p.mi
  if (wd >= 1 && wd <= 5 && hm >= 730 && hm < 1540) { process.stderr.write('⛔ 평일 07:30~15:40 KST 에는 수집하지 않는다(스펙 Q4 · 장후) — 15:40 이후에 다시 돈다\n'); return 2 }
  const key = typeof process.env.DART_API_KEY === 'string' ? process.env.DART_API_KEY.trim() : ''
  if (key === '') { console.log('[dn6-collect] status=UNCONFIGURED — DART_API_KEY 미설정 · 호출 0'); return 0 }
  mkdirSync(DART_DIR, { recursive: true })
  const client = makeClient({ key, maxCalls })
  let done = 0
  let skipped = 0
  const failed = []
  for (const ym of monthsBetween(from, to)) {
    const file = join(DART_DIR, `${ym}.json`)
    if (existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).complete) { skipped++; continue }
    const end = monthEnd(ym)
    const s = await scan(client, { bgn_de: `${ym}01`, end_de: end < today ? end : today, pblntf_ty: 'I', pblntf_detail_ty: 'I002' })
    if (s.status !== 'OK') {
      failed.push(`${ym}:${s.status}`)
      if (fatal(s.status)) { process.stderr.write(`[dn6-collect] ${ym} status=${s.status} — 중단\n`); break }
      continue
    }
    const rows = s.rows.filter((r) => r && isPrelimEarnings(r.report_nm)).map((r) => ({
      rcept_no: String(r.rcept_no ?? ''), rcept_dt: String(r.rcept_dt ?? ''), stock_code: String(r.stock_code ?? ''), corp_cls: String(r.corp_cls ?? ''), report_nm: String(r.report_nm ?? ''),
    }))
    const body = JSON.stringify({ month: ym, fetchedOn: today, complete: end < today, totalCount: s.totalCount, pages: s.pages, rows })
    writeFileSync(file + '.tmp', body)
    renameSync(file + '.tmp', file)
    done++
    console.log(`[dn6-collect] ${ym} 쪽 ${s.pages} · 전체 ${s.totalCount} · 잠정실적 행 ${rows.length}${end < today ? '' : ' (진행 중인 달 — 다음 수집에서 다시 받는다)'}`)
  }
  console.log(`[dn6-collect] 받음 ${done} · 건너뜀 ${skipped} · 실패 ${failed.length}${failed.length ? ` (${failed.join(' ')})` : ''} · 호출 ${client.calls()}회 → ${DART_DIR}`)
  return failed.length ? 1 : 0
}

// ── 실행 ────────────────────────────────────────────────────────────────────

function corr(a, b) {
  const m = new Map(b.map((x) => [x.t, x.eq]))
  const xs = []
  const ys = []
  for (let i = 1; i < a.length; i++) {
    const p = m.get(a[i - 1].t)
    const q = m.get(a[i].t)
    if (!fin(p) || !fin(q)) continue
    xs.push(a[i].eq / a[i - 1].eq - 1)
    ys.push(q / p - 1)
  }
  if (xs.length < 2) return null
  const mx = xs.reduce((s, x) => s + x, 0) / xs.length
  const my = ys.reduce((s, x) => s + x, 0) / ys.length
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < xs.length; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my)
    sxx += (xs[i] - mx) ** 2
    syy += (ys[i] - my) ** 2
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null
}

async function run(argv) {
  const mi = argv.indexOf('--master')
  // 생략 시 core-monthly 가 매월 받아 두는 마스터 zip(읽기만 · 쓰지 않는다)
  const masterPath = mi >= 0 && argv[mi + 1] && !argv[mi + 1].startsWith('--') ? argv[mi + 1] : cachePath('master', 'kospi_code.mst.zip')
  if (!existsSync(masterPath)) throw new Error(`KOSPI 마스터가 없다: ${masterPath} — --master <kospi_code.mst 또는 .zip> 로 지정한다(L 의 업종 원천)`)
  const unseal = argv.includes('--unseal')
  const oi = argv.indexOf('--only')
  const only = oi >= 0 ? String(argv[oi + 1] ?? '').split(',').filter(Boolean) : null
  if (only && (only.length < 1 || only.length > 2 || !only.every((id) => Object.hasOwn(VARIANTS, id)))) throw new Error('--only 는 L1·L2·P1·P2 중 1~2개')
  if (unseal && !only) throw new Error('--unseal 은 --only(사용자가 고른 PASS 변형 ≤ 2)와 함께만 돈다(§5)')
  const outFile = join(BT_DIR, unseal ? 'dn6-seal.json' : 'dn6-leader-pead.json')
  if (unseal && existsSync(outFile)) throw new Error(`봉인은 단 1회다 — ${outFile} 가 이미 있다(§5 · 지우고 다시 돌리지 마라)`)
  const periods = unseal ? [SEAL] : PERIODS
  for (const P of periods) if (!unseal && P.from < '20160101') throw new Error(`${P.tag}: 2016 이전 평가는 --unseal 전용`)
  const ids = only ?? Object.keys(VARIANTS)

  await selftest()
  const sectors = await loadSectors(masterPath)
  console.log(`[업종] 마스터 ${sectors.size}종목 (${masterPath})`)
  const { loadExt } = await import('./dn-h5b.mjs')
  const { simulate: simulateC2 } = await import('./dn-h6.mjs')
  const pc = (v) => (fin(v) ? `${(v * 100).toFixed(2)}%` : '-')
  // 기준선 B(DN-0a) — 보관 규칙(§13) 이전 산출물은 cache/l-backtest/ 에 남아 있을 수 있다
  // 파일이 없으면 DN-5 가 판정에 쓴 DN-0a 산출물(2026-11-04T03:05:08Z)의 값 그대로(B_FIXED) — 지금 다시 돌리면
  // 그 뒤 바뀐 운영 코드가 섞여 DN-5 와 다른 기준선이 될 수 있다.
  const bFile = [join(BT_DIR, 'dn-account.json'), cachePath('l-backtest', 'dn-account.json')].find((f) => existsSync(f))
  const B = bFile ? JSON.parse(readFileSync(bFile, 'utf8')).runs : B_FIXED
  console.log(`[기준선 B] ${bFile ?? '내장값 B_FIXED(DN-0a 2026-11-04T03:05:08Z)'} · ${PERIODS.map((P) => `${P.tag} ${pc(B[`${P.tag}|보수|0.35`]?.total)}`).join(' · ')} (DN-5 기록: −16.44% · −40.45% · −27.30%)`)
  const out = { generatedAt: null, spec: 'DN-6 사전 고정 2557d3d·51b26a2', unseal, runs: {}, lead: {}, pead: {} }
  const needP = ids.some((id) => VARIANTS[id].kind === 'P')
  const needL = ids.some((id) => VARIANTS[id].lead)
  for (const P of periods) {
    const d = loadExt(P)
    if (!d.tradingDays.length) throw new Error(`${P.tag}: 일봉 원천이 비었다(봉인이면 2010~2014 --ext 백필이 선행)`)
    const lastDay = d.tradingDays.at(-1)
    const inP = (t) => t >= P.from && (!P.to || t <= P.to)
    const ext = {}
    if (needL) {
      const { leadOn, D } = leadOnSeries(d, sectors)
      const days = d.tradingDays.filter(inP)
      out.lead[P.tag] = { days: days.length, on: days.filter((t) => leadOn.get(t)).length, dAvailable: days.filter((t) => fin(D.get(t))).length, firstOn: days.find((t) => leadOn.get(t)) ?? null }
      ext.leadOn = leadOn
      console.log(`[LEAD_ON ${P.tag}] ${out.lead[P.tag].on}/${days.length}일 · 첫 ON ${out.lead[P.tag].firstOn}`)
    }
    if (needP) {
      const fromM = new Date(Date.UTC(+P.from.slice(0, 4), +P.from.slice(4, 6) - 2, 1)).toISOString().slice(0, 10).replaceAll('-', '')
      const ev = loadEvents(fromM, P.to ?? lastDay)
      const { signals, stats } = peadSignals(d, ev.events)
      const { byDay, ...rest } = stats
      out.pead[P.tag] = { ...rest, ...peadStatsIn(stats, P), excluded: ev.excluded, noCode: ev.noCode, months: ev.months, partialMonths: ev.partial }
      ext.signals = signals
      console.log(`[P ${P.tag}] 이벤트 ${rest.events} · 시세 없음 ${rest.noSeries} · EAR 통과 ${rest.earPass} · 거래량 통과 ${rest.volPass} · 기간 안 신호 ${out.pead[P.tag].signalsInPeriod}${ev.partial.length ? ` · 진행 중 달 ${ev.partial.join(',')}` : ''}`)
    }
    const c2 = simulateC2(d, P, { n: 30, mode: 'full' }, 0.0035).curve
    for (const id of ids) {
      const V = VARIANTS[id]
      const e = V.kind === 'P' ? { signals: ext.signals } : { leadOn: ext.leadOn }
      for (const cost of [0.0025, 0.0035]) {
        const { curve, ...r } = simulate(d, P, V, cost, sectors, e)
        if (cost === 0.0035) r.corrC2 = corr(curve, c2)
        const k = `${P.tag}|${id}|${(cost * 100).toFixed(2)}`
        out.runs[k] = r
        const b = B[`${P.tag}|보수|0.35`]
        console.log(`[${k}] 총 ${pc(r.total)} · 연 ${pc(r.cagr)} · MDD ${pc(r.mdd)} · n ${r.trades.n} · 거래당 ${pc(r.trades.mean)} · 승률 ${pc(r.trades.win)} · 보유 ${r.trades.avgDays?.toFixed(1)}일 · 노출 ${pc(r.exposure)} · 회전 ${r.turnover.toFixed(1)}/년 · 강제청산 ${r.forced}${r.corrC2 !== undefined ? ` · C2 상관 ${r.corrC2?.toFixed(2)}` : ''} · B ${b ? pc(b.total) : '없음'}`)
      }
    }
  }
  out.verdict = {}
  for (const id of ids) {
    const cells = periods.map((P) => ({ v: out.runs[`${P.tag}|${id}|0.35`], b: B[`${P.tag}|보수|0.35`] }))
    out.verdict[id] = cells.some((c) => !c.b) ? 'NO_BASELINE'
      : cells.every((c) => c.v.cagr > 0 && c.v.total > c.b.total && c.v.mdd >= c.b.mdd && c.v.trades.n >= 100) ? 'PASS' : 'NOT_REPRODUCED'
  }
  out.generatedAt = new Date().toISOString()
  writeFileSync(outFile + '.tmp', JSON.stringify(out, null, 2))
  renameSync(outFile + '.tmp', outFile)
  console.log('\n[판정]', JSON.stringify(out.verdict), '→', outFile)
  return 0
}

// ── selftest (합성 데이터 · 호출 0) ─────────────────────────────────────────

/** 합성 데이터 — 평일 거래일 n 개 · 지수 꾸준한 상승 · 종목 `{ tk: { closes, volumes, opens? } }`. */
function synth(n, stocks, idxStep = 0.001) {
  const tradingDays = []
  const t0 = Date.UTC(2015, 0, 5)
  for (let k = 0; tradingDays.length < n; k++) {
    const dt = new Date(t0 + k * 86_400_000)
    if (dt.getUTCDay() % 6 !== 0) tradingDays.push(dt.toISOString().slice(0, 10).replaceAll('-', ''))
  }
  const idx = { KOSPI: [], KOSDAQ: [] }
  const byDay = new Map()
  const series = new Map()
  tradingDays.forEach((t, i) => {
    for (const m of ['KOSPI', 'KOSDAQ']) idx[m].push({ date: t, close: 1000 * (1 + idxStep) ** i })
    byDay.set(t, { KOSPI: [], KOSDAQ: [] })
  })
  for (const [tk, cfg] of Object.entries(stocks)) {
    const s = { name: `합성${tk}`, market: cfg.market ?? 'KOSPI', bars: [], at: new Map() }
    tradingDays.forEach((t, i) => {
      const c = cfg.closes[i]
      if (!fin(c)) return
      const o = cfg.opens?.[i] ?? c
      const v = cfg.volumes?.[i] ?? 1000
      s.at.set(t, s.bars.length)
      s.bars.push({ date: t, open: o, high: Math.max(o, c) * 1.01, low: Math.min(o, c) * 0.99, close: c, volume: v, mcap: cfg.mcap ?? 1e12 })
      byDay.get(t)[s.market].push([tk, s.name, o, Math.max(o, c) * 1.01, Math.min(o, c) * 0.99, c, v, 0, cfg.mcap ?? 1e12, 0, 0, 0])
    })
    series.set(tk, s)
  }
  return { tradingDays, series, byDay, idx }
}

export async function selftest() {
  // LEAD_ON — 예열 부족 = false · 중앙값 이상 = true · 직전 창에 결측이 있으면 false
  const D = [...Array(10).fill(1), 0.5, 1, 2, null, 1]
  const on = leadOnFromD(D, 10)
  assert.deepEqual(on.slice(0, 10), Array(10).fill(false))
  assert.equal(on[10], false) // 0.5 < 중앙값 1
  assert.equal(on[11], true) // 1 ≥ 1
  assert.equal(on[12], true) // 2 ≥ 1
  assert.equal(on[13], false) // D 결측
  assert.equal(on[14], false) // 직전 창에 결측
  assert.equal(leadOnFromD([1, 2, 3, 4, 2.5], 4)[4], true) // 짝수 창 중앙값 = (2+3)/2 = 2.5
  assert.equal(leadOnFromD([1, 2, 3, 4, 2.4], 4)[4], false)
  assert.equal(popStd([1]), null)
  assert.equal(popStd([1, 3]), 1)

  // P 신호 — EAR 창 d−1~d+1 · 지수 차감 · 거래량 20봉 · 휴장일 공시 → 다음 거래일 · 신호일 = d+1
  const n = 60
  const T0 = synth(n, {}).tradingDays
  const J = T0.findIndex((t, i) => i >= 30 && new Date(Date.UTC(+t.slice(0, 4), +t.slice(4, 6) - 1, +t.slice(6, 8))).getUTCDay() === 1) // 첫 월요일 ≥ 30
  const flat = Array(n).fill(10_000)
  const jump = flat.map((c, i) => (i <= J ? c : c * 1.1)) // d=J(i0) 다음날(J+1) +10%
  const vol = flat.map((_, i) => (i === J + 1 ? 5000 : 1000))
  const d = synth(n, {
    '000001': { closes: jump, volumes: vol }, // 통과
    '000002': { closes: jump }, // 거래량 미달
    '000003': { closes: flat.map((c, i) => (i <= 30 ? c : c * 1.03)), volumes: vol }, // EAR 3% − 지수 → 미달
    '000004': { closes: jump.map((c, i) => (i < 15 ? NaN : c)), volumes: vol }, // 직전 20봉 부족
  }, 0)
  const T = d.tradingDays
  const sun = (() => { const x = new Date(Date.UTC(+T[J].slice(0, 4), +T[J].slice(4, 6) - 1, +T[J].slice(6, 8))); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10).replaceAll('-', '') })()
  const evs = [
    { code: '000001', date: T[J] }, { code: '000002', date: T[J] }, { code: '000003', date: T[J] }, { code: '000004', date: T[J] },
    { code: '999999', date: T[J] }, // 시세 없음
    { code: '000001', date: T[n - 1] }, // d+1 없음
  ]
  const { signals, stats } = peadSignals(d, evs)
  assert.deepEqual([...signals], [[T[J + 1], ['000001']]])
  assert.equal(stats.noSeries, 1)
  assert.equal(stats.outOfData, 1)
  assert.equal(stats.earPass, 3) // 1·2·4
  assert.equal(stats.volPass, 1)
  // 지수가 같이 오르면 EAR 이 깎인다 — 종목 +10% · 지수 +8%(2일) → 2%p 미달
  const d2 = synth(n, { '000001': { closes: jump, volumes: vol } }, 0.04)
  assert.equal(peadSignals(d2, [{ code: '000001', date: T[J] }]).signals.size, 0)
  // 휴장일(일요일) 공시 → 그 뒤 첫 거래일(월)을 d 로
  assert.ok(sun > T[J - 1] && sun < T[J])
  assert.deepEqual([...peadSignals(d, [{ code: '000001', date: sun }]).signals], [[T[J + 1], ['000001']]])

  // simulate 배선 — 상승 지수(국면 비-하락장) · P 신호 t → t+1 시가 매수 · P1 40거래일 보유 뒤 다음 날 시가 매도
  const N = 420
  const up = Array(N).fill(0).map((_, i) => 10_000 * 1.001 ** i)
  const dd = synth(N, { '000001': { closes: up, opens: up.map((c) => c * 0.999) } }, 0.002)
  const TT = dd.tradingDays
  const P = { tag: 'syn', from: TT[300], to: null }
  const sig = new Map([[TT[310], ['000001']]])
  const r1 = simulate(dd, P, VARIANTS.P1, 0.0035, null, { signals: sig })
  const r0 = simulate(dd, P, VARIANTS.P1, 0.0035, null, {})
  assert.equal(r0.trades.n, 0) // 신호 없으면 거래 0
  if (r1.trades.n === 0) throw new Error('selftest: 합성 상승장에서 국면 게이트가 열리지 않았다 — 배선 점검 불가')
  assert.equal(r1.trades.n, 1)
  assert.equal(r1.trades.avgDays, 40) // 체결일 311 · 350 종가 신호 · 351 시가 매도
  // LEAD_ON 이 false 면 같은 신호로도 진입 0 (진입 게이트만 막는다)
  const off = new Map(TT.map((t) => [t, false]))
  assert.equal(simulate(dd, P, VARIANTS.P1, 0.0035, null, { signals: sig, leadOn: off }).trades.n, 0)
  // leadOnSeries 종단 — 업종 2개 × 3종목(업종 하나만 추세가 바뀐다) · 예열(63+252 거래일 전) 은 전부 false · 이후 true 가 생긴다
  const M = 420
  const mk = (k) => ({ closes: Array(M).fill(0).map((_, i) => 10_000 * (k < 3 ? 1.0005 ** i * (1 + 0.05 * Math.sin(i / 20)) : 1.0003 ** i)), mcap: 1e12 - k })
  const dl = synth(M, Object.fromEntries([0, 1, 2, 3, 4, 5].map((k) => [`10000${k}`, mk(k)])), 0.001)
  const secs = new Map([0, 1, 2, 3, 4, 5].map((k) => [`10000${k}`, k < 3 ? 'A' : 'B']))
  const { leadOn: lo, D: dmap } = leadOnSeries(dl, secs)
  const LT = dl.tradingDays
  assert.ok(LT.slice(0, LEAD.win + LEAD.look).every((t) => lo.get(t) === false))
  assert.ok(fin(dmap.get(LT[LEAD.win])) && dmap.get(LT[LEAD.win - 2]) === null) // 창이 다 차야 D
  assert.ok(LT.slice(LEAD.win + LEAD.look).some((t) => lo.get(t) === true))
  // 이벤트 판독 — 달 하나라도 없으면 던진다
  assert.throws(() => loadEvents('20160101', '20160201', join(BT_DIR, '__dn6_none__')), /DART 월별 파일 없음/)
  assert.deepEqual(monthsBetween('201511', '201602'), ['201511', '201512', '201601', '201602'])
  assert.equal(monthEnd('202402'), '20240229')
  console.log('[selftest] LEAD_ON 중앙값·예열 · P 신호(EAR·지수 차감·거래량·휴장일·d+1) · simulate 배선(t+1 시가·40일 보유·LEAD_ON 게이트) · 월 범위 통과')
  return 0
}

async function main(argv) {
  if (argv.includes('--selftest')) return selftest()
  if (argv.includes('--collect-dart')) return collectDart(argv)
  return run(argv)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      // DART 호출은 makeClient 안에서만 일어나고 거기서 예외를 삼킨다 — 여기 오는 예외는 로컬 판독·인자 오류다(URL 무관).
      process.stderr.write(`[dn6] ${e?.message ?? '내부 오류'}\n`)
      process.exit(1)
    },
  )
}
