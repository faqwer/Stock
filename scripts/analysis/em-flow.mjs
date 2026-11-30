#!/usr/bin/env node
/**
 * 후보 `EM` — 종목 단위 수급(외국인·기관 순매수) 가설 검증 (사전 고정 스펙 `33f6ad6`
 * docs/archive/WORK-2026-11-30-em-stock-flow-hypothesis-spec.md)
 *
 *     node scripts/analysis/em-flow.mjs        # KIS·KRX 호출 0 · 원천 <보관처>/raw-ext + raw(지수) + flow/ → <보관처>/em-flow.json
 *
 * 순서: 결과 열람 전 점검 4종(무결성 · 결합률 · 단위 · 합성) → 하나라도 실패하면 **변형 결과를 계산하지 않고** exit 1
 *       → F1~F4 × 시작 오프셋 20경로 → 스펙 판정(EDGE / NOT_REPRODUCED).
 *
 * 스펙 해석(구현 시 확정 · 결과 전에 기록):
 *  ⓘ 점검 4 합성은 **비용 전** 초과수익으로 잰다 — 시뮬레이터 편향을 보는 점검이라 비용(무작위 바구니의 높은 회전율)을 섞으면
 *     결함이 없어도 실패한다. 무작위는 시드 20개 평균(DG 와 같은 방식). 심은 신호 기준 = 비용 전 연환산 ≥ +10%p.
 *  ⓘ 점검 1 의 실패 조건 = 수급 행 날짜가 raw-ext 거래일에 없는 비율 > 1% · 수급 종가 ≠ raw-ext 종가(같은 날 · 비수정) 비율 > 1%.
 *     **개정 2026-11-30(사용자 승인 · 스펙 §개정 1):** KIS 이 API 는 수정주가 종가를 준다(진단 `--diagnose-close` · ADJ 38종목 =
 *     불일치의 97% · SHIFT 0) → 불일치율은 **ADJ 분류 종목의 불일치 행을 뺀 뒤** 잰다(임계 1% 불변 · ADJ 판정 = `classifyClose`).
 *     상장 전 자리표시 행(첫 거래량 > 0 이전)은 버리고 센다 · 종가·거래량 0/빈 값 비율은 보고만.
 *  ⓘ 종목군 = t 시점 시총 종목군 ∩ (t+1 시가·t+H 종가 있음) ∩ (신호 있음) — 기준·포트폴리오가 같은 집합을 쓴다(결합률 ≥ 95% 점검이 차이를 묶는다).
 *  ⓘ 신호 = t 당일 수급 행이 있고, t 이하 최근 L행이 모두 있는 종목만(정지일로 창이 비면 제외).
 *  ⓘ 판정 4 의 MDD = 경로별 초과수익 곡선 MDD 의 경로 평균.
 *
 * ⛔ 결과를 보고 L·H·분위·임계를 바꾸지 마라(스펙 마지막 절). ⛔ test-gate 미등록 · 원천 커밋 금지(DN §13).
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { BT_DIR } from './bt-paths.mjs'
import { loadExt, mcapUniverse } from './dn-h5b.mjs'

const FLOW_DIR = join(BT_DIR, 'flow')
const OUT = join(BT_DIR, 'em-flow.json')
const H = 20
const OFFSETS = 20
const COST_RT = 0.0035
const EVAL_FROM = '20240801'
const HALF_B_FROM = '20251001'
const PBMN_UNIT = 1e6 // 투자자 대금 = 백만원(백필 11,036행 실측)
const TD_YEAR = 252

const VARIANTS = [
  { id: 'F1', L: 20, who: ['frgn', 'orgn'], basket: 'top', min: 0.03 },
  { id: 'F2', L: 60, who: ['frgn', 'orgn'], basket: 'top', min: 0.03 },
  { id: 'F3', L: 20, who: ['frgn'], basket: 'top', min: 0.03 },
  { id: 'F4', L: 20, who: ['frgn', 'orgn'], basket: 'exclBottom', min: 0.015 },
]

const fin = (v) => typeof v === 'number' && Number.isFinite(v)
const log = (s = '') => process.stdout.write(`${s}\n`)
const pct = (x, d = 2) => (fin(x) ? `${x >= 0 ? '+' : ''}${(x * 100).toFixed(d)}%` : '-')
const median = (a) => {
  const s = [...a].sort((x, y) => x - y)
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null
}

// ── 원천 ─────────────────────────────────────────────────────────────────────
function loadFlow(ext) {
  if (!existsSync(FLOW_DIR)) throw new Error(`수급 원천이 없다: ${FLOW_DIR} — stock-flow-backfill.mjs 를 먼저 돌린다.`)
  const tdSet = new Set(ext.tradingDays)
  const rawClose = new Map() // `tk|date` → 비수정 종가
  for (const [d, day] of ext.byDay) for (const m of ['KOSPI', 'KOSDAQ']) for (const r of day[m]) rawClose.set(`${r[0]}|${d}`, r[5])

  const flow = new Map()
  const st = { files: 0, incomplete: 0, rows: 0, preListing: 0, zeroCloseOrVol: 0, notTradingDay: 0, closeChecked: 0, closeMismatch: 0, perTicker: [] }
  for (const f of readdirSync(FLOW_DIR).filter((x) => /^[0-9A-Z]{6}\.json$/.test(x))) {
    const s = JSON.parse(readFileSync(join(FLOW_DIR, f), 'utf8'))
    st.files++
    if (!s.complete) {
      st.incomplete++
      continue
    }
    const ix = Object.fromEntries(s.cols.map((c, i) => [c, i]))
    const rows = [...s.rows].sort((a, b) => a[0].localeCompare(b[0]))
    const firstLive = rows.findIndex((r) => fin(r[ix.acml_vol]) && r[ix.acml_vol] > 0)
    const drop = firstLive < 0 ? rows.length : firstLive
    st.preListing += drop
    const byDate = new Map()
    for (const r of rows.slice(drop)) {
      const d = r[0]
      st.rows++
      const c = r[ix.stck_clpr]
      if (!fin(c) || c <= 0 || !fin(r[ix.acml_vol]) || r[ix.acml_vol] <= 0) st.zeroCloseOrVol++
      if (!tdSet.has(d)) st.notTradingDay++
      const rc = rawClose.get(`${s.ticker}|${d}`)
      if (fin(rc) && fin(c)) {
        st.closeChecked++
        if (rc !== c) st.closeMismatch++
      }
      const v = (k) => (fin(r[ix[`${k}_ntby_tr_pbmn`]]) ? r[ix[`${k}_ntby_tr_pbmn`]] * PBMN_UNIT : null)
      byDate.set(d, { frgn: v('frgn'), orgn: v('orgn') })
    }
    st.perTicker.push(byDate.size)
    flow.set(s.ticker, { dates: [...byDate.keys()], at: new Map([...byDate.keys()].map((d, i) => [d, i])), byDate })
  }
  return { flow, st }
}

/** S(t) = Σ 최근 L행(t 포함) 투자자 순매수(원) ÷ 시총(t). 없으면 null. */
function signalOf(flow, series, tk, t, L, who) {
  const f = flow.get(tk)
  const i = f?.at.get(t)
  if (i === undefined || i + 1 < L) return null
  let sum = 0
  for (let j = i - L + 1; j <= i; j++) {
    const row = f.byDate.get(f.dates[j])
    for (const k of who) {
      if (!fin(row[k])) return null
      sum += row[k]
    }
  }
  const s = series.get(tk)
  const b = s?.bars[s.at.get(t)]
  return fin(b?.mcap) && b.mcap > 0 ? sum / b.mcap : null
}

// ── 회차 ─────────────────────────────────────────────────────────────────────
/** 회차 t(인덱스 ti) 의 종목군·수익률·신호. 결합률 계산용 원자료도 돌려준다. */
function periodUniverse(ctx, ti, L, who) {
  const { ext, flow } = ctx
  const td = ext.tradingDays
  const t = td[ti]
  const tIn = td[ti + 1]
  const tOut = td[ti + H]
  const pool = [...mcapUniverse(ext.byDay, ext.series, t, ['KOSPI'], 100), ...mcapUniverse(ext.byDay, ext.series, t, ['KOSDAQ'], 50)]
  let priceOk = 0
  let noPrice = 0
  const names = []
  for (const tk of pool) {
    const s = ext.series.get(tk)
    const bIn = s?.bars[s.at.get(tIn)]
    const bOut = s?.bars[s.at.get(tOut)]
    if (!fin(bIn?.open) || bIn.open <= 0 || !fin(bOut?.close) || bOut.close <= 0) {
      noPrice++
      continue
    }
    priceOk++
    const sig = signalOf(flow, ext.series, tk, t, L, who)
    if (sig === null) continue
    names.push({ tk, sig, ret: bOut.close / bIn.open - 1 })
  }
  return { t, names, priceOk, noPrice, coverage: priceOk ? names.length / priceOk : 0 }
}

function pick(names, basket) {
  const k = Math.max(1, Math.round(names.length * 0.2))
  const sorted = [...names].sort((a, b) => b.sig - a.sig || a.tk.localeCompare(b.tk))
  return basket === 'top' ? sorted.slice(0, k) : sorted.slice(0, sorted.length - k)
}

const turnover = (prev, next) => {
  const keys = new Set([...prev.keys(), ...next.keys()])
  let s = 0
  for (const k of keys) s += Math.abs((next.get(k) ?? 0) - (prev.get(k) ?? 0))
  return s / 2 // 한 방향 회전율
}
const eqW = (list) => new Map(list.map((x) => [x.tk, 1 / list.length]))

/** 한 경로. sigMap(names) 로 신호를 바꿔 끼울 수 있다(합성 점검). */
function runPath(ctx, v, offset, sigMap = null) {
  const td = ctx.ext.tradingDays
  const periods = []
  let wP = new Map()
  let wB = new Map()
  for (let ti = ctx.firstIdx + offset; ti + H < td.length; ti += H) {
    const u = ctx.cache(ti, v)
    if (!u.names.length) continue
    const names = sigMap ? sigMap(u, ti) : u.names
    const port = pick(names, v.basket)
    const nP = eqW(port)
    const nB = eqW(names)
    const rp = port.reduce((a, x) => a + x.ret, 0) / port.length
    const rb = names.reduce((a, x) => a + x.ret, 0) / names.length
    const toP = turnover(wP, nP)
    const toB = turnover(wB, nB)
    wP = nP
    wB = nB
    periods.push({ t: u.t, gross: rp - rb, net: rp - toP * COST_RT - (rb - toB * COST_RT), rb: rb - toB * COST_RT, toP, n: names.length, k: port.length })
  }
  return periods
}

function curveStats(periods, key) {
  if (!periods.length) return { ann: null, mdd: null }
  let eq = 1
  let peak = 1
  let mdd = 0
  for (const p of periods) {
    eq *= 1 + p[key]
    peak = Math.max(peak, eq)
    mdd = Math.min(mdd, eq / peak - 1)
  }
  return { ann: eq ** (TD_YEAR / (periods.length * H)) - 1, mdd }
}

function summarizeVariant(paths) {
  const by = (sel, key) => paths.map((ps) => curveStats(ps.filter(sel), key))
  const all = by(() => true, 'net')
  const A = by((p) => p.t < HALF_B_FROM, 'net')
  const B = by((p) => p.t >= HALF_B_FROM, 'net')
  const gross = by(() => true, 'gross')
  const bench = by(() => true, 'rb')
  const mean = (xs) => {
    const ok = xs.filter(fin)
    return ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null
  }
  const flat = paths.flat()
  const nets = flat.map((p) => p.net)
  const m = mean(nets)
  const sd = Math.sqrt(mean(nets.map((x) => (x - m) ** 2)) ?? 0)
  return {
    annExcess: mean(all.map((x) => x.ann)),
    annExcessA: mean(A.map((x) => x.ann)),
    annExcessB: mean(B.map((x) => x.ann)),
    pathsPositive: all.filter((x) => fin(x.ann) && x.ann > 0).length,
    mdd: mean(all.map((x) => x.mdd)),
    annGross: mean(gross.map((x) => x.ann)),
    benchAbsAnn: mean(bench.map((x) => x.ann)),
    perPeriodMean: m,
    perPeriodSd: sd,
    turnover: mean(flat.map((p) => p.toP)),
    periodsPerPath: mean(paths.map((ps) => ps.length)),
    namesMean: mean(flat.map((p) => p.n)),
    pathAnn: all.map((x) => x.ann),
  }
}

// ── 합성 점검용 ───────────────────────────────────────────────────────────────
function rng(seed) {
  let x = seed >>> 0 || 1
  return () => {
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    return (x >>> 0) / 2 ** 32
  }
}

// ── 진단: 점검 1 종가 불일치의 정체 (수익률·신호를 계산하지 않는다 · 결과 열람 아님) ────
/**
 * 종목별로 수급 종가 ≠ raw-ext 종가 행을 분류한다.
 *  · ADJ(수정주가 추정): 불일치가 기간 **앞쪽에 연속**(마지막 불일치 뒤로는 전부 일치 · 그 뒤 일치 행이 **있어야** 한다)이고 비율(수급/KRX)이 몇 개 수준으로만 움직인다
 *  · SHIFT(날짜 밀림): 불일치 행의 절반 넘게가 KRX 의 전날·다음날 종가와 같다
 *  · OTHER: 그 밖
 */
function classifyClose(ext) {
  const td = ext.tradingDays
  const tdi = new Map(td.map((d, i) => [d, i]))
  const rawClose = new Map()
  for (const [d, day] of ext.byDay) for (const m of ['KOSPI', 'KOSDAQ']) for (const r of day[m]) rawClose.set(`${r[0]}|${d}`, r[5])
  const res = []
  for (const f of readdirSync(FLOW_DIR).filter((x) => /^[0-9A-Z]{6}\.json$/.test(x))) {
    const s = JSON.parse(readFileSync(join(FLOW_DIR, f), 'utf8'))
    const ix = Object.fromEntries(s.cols.map((c, i) => [c, i]))
    const rows = [...s.rows].sort((a, b) => a[0].localeCompare(b[0]))
    const live = rows.slice(Math.max(0, rows.findIndex((r) => fin(r[ix.acml_vol]) && r[ix.acml_vol] > 0)))
    let checked = 0
    let lastMis = null
    let firstMatchAfter = null
    let shift = 0
    const mis = []
    for (const r of live) {
      const d = r[0]
      const c = r[ix.stck_clpr]
      const rc = rawClose.get(`${s.ticker}|${d}`)
      if (!fin(rc) || !fin(c)) continue
      checked++
      if (rc === c) continue
      mis.push({ d, ratio: c / rc })
      lastMis = d
      const i = tdi.get(d)
      const nb = [td[i - 1], td[i + 1]].map((x) => rawClose.get(`${s.ticker}|${x}`))
      if (nb.includes(c)) shift++
    }
    if (!mis.length) continue
    for (const r of live) if (r[0] > lastMis && fin(r[ix.stck_clpr]) && rawClose.get(`${s.ticker}|${r[0]}`) === r[ix.stck_clpr]) { firstMatchAfter = r[0]; break }
    const prefix = live.filter((r) => r[0] <= lastMis && fin(r[ix.stck_clpr]) && fin(rawClose.get(`${s.ticker}|${r[0]}`))).length === mis.length
    const levels = new Set(mis.map((m) => m.ratio.toFixed(3))).size
    const cls = shift > mis.length / 2 ? 'SHIFT' : prefix && levels <= 3 && firstMatchAfter !== null ? 'ADJ' : 'OTHER' // ADJ = 이벤트(이후 전부 일치)가 있어야 한다
    const ratios = mis.map((m) => m.ratio)
    res.push({ ticker: s.ticker, name: s.name, cls, mis: mis.length, checked, from: mis[0].d, to: lastMis, firstMatchAfter, levels, ratioMin: Math.min(...ratios), ratioMax: Math.max(...ratios), shift })
  }
  res.sort((a, b) => b.mis - a.mis)
  return res
}

function diagnoseClose(ext) {
  const res = classifyClose(ext)
  const tot = (c) => res.filter((x) => !c || x.cls === c).reduce((a, x) => a + x.mis, 0)
  log(`\n🩺 종가 불일치 진단 (수익률·신호 계산 없음) — 불일치 종목 ${res.length} · 행 ${tot()}`)
  for (const c of ['ADJ', 'SHIFT', 'OTHER']) log(`   ${c}: 종목 ${res.filter((x) => x.cls === c).length} · 행 ${tot(c)}`)
  log('\n   종목 | 분류 | 불일치/대조 | 불일치 구간 | 이후 첫 일치 | 비율(수급÷KRX) 범위 · 수준 수 | 전후일 일치')
  for (const x of res.slice(0, 40)) {
    log(`   ${x.ticker} ${x.name} | ${x.cls} | ${x.mis}/${x.checked} | ${x.from}~${x.to} | ${x.firstMatchAfter ?? '-'} | ${x.ratioMin.toFixed(4)}~${x.ratioMax.toFixed(4)} · ${x.levels} | ${x.shift}`)
  }
  if (res.length > 40) log(`   … 외 ${res.length - 40}종목 (원자료 em-flow-diagnose.json)`)
  writeFileSync(join(BT_DIR, 'em-flow-diagnose.json'), JSON.stringify(res, null, 2))
  log()
}

// ── main ─────────────────────────────────────────────────────────────────────
function main() {
  const t0 = Date.now()
  const ext = loadExt({ loadFrom: '20240101', to: null })
  if (process.argv.includes('--diagnose-close')) return diagnoseClose(ext)
  const { flow, st } = loadFlow(ext)
  const td = ext.tradingDays
  const firstIdx = td.findIndex((d) => d >= EVAL_FROM)
  if (firstIdx < 0 || firstIdx + H >= td.length) throw new Error('평가 구간 거래일이 부족하다')

  const memo = new Map()
  const ctx = {
    ext, flow, firstIdx,
    cache: (ti, v) => {
      const key = `${ti}|${v.L}|${v.who.join('+')}`
      if (!memo.has(key)) memo.set(key, periodUniverse(ctx, ti, v.L, v.who))
      return memo.get(key)
    },
  }

  // ── 점검 1 · 무결성 ────────────────────────────────────────────────────────
  // 개정 2026-11-30(사용자 승인 · 스펙 §개정 1): 종가 불일치 중 ADJ(수정주가 패턴) 종목의 불일치 행은 뺀다 · 임계 1% 불변.
  const adjList = classifyClose(ext).filter((x) => x.cls === 'ADJ')
  const adjMis = { tickers: adjList.length, rows: adjList.reduce((a, x) => a + x.mis, 0) }
  const checks = []
  const ratio = (a, b) => (b ? a / b : 0)
  const c1 = {
    files: st.files, incomplete: st.incomplete, rows: st.rows, preListingDropped: st.preListing,
    zeroCloseOrVolRatio: ratio(st.zeroCloseOrVol, st.rows),
    notTradingDayRatio: ratio(st.notTradingDay, st.rows),
    closeMismatchRatio: ratio(st.closeMismatch, st.closeChecked), closeChecked: st.closeChecked,
    closeMismatchExAdjRatio: ratio(st.closeMismatch - adjMis.rows, st.closeChecked), adjTickers: adjMis.tickers, adjRows: adjMis.rows,
    rowsPerTicker: { min: Math.min(...st.perTicker), median: median(st.perTicker), max: Math.max(...st.perTicker) },
  }
  const ok1 = st.incomplete === 0 && c1.notTradingDayRatio <= 0.01 && c1.closeMismatchExAdjRatio <= 0.01 && st.closeChecked > 0
  checks.push({ id: '1 무결성', ok: ok1, detail: c1 })

  // ── 점검 2 · 결합률(모든 회차 · 모든 L) ─────────────────────────────────────
  const covs = []
  for (const v of VARIANTS) for (let ti = firstIdx; ti + H < td.length; ti++) covs.push({ v: v.id, t: td[ti], c: ctx.cache(ti, v).coverage })
  const worst = covs.reduce((a, b) => (b.c < a.c ? b : a), covs[0])
  checks.push({ id: '2 결합률 ≥ 95%', ok: worst.c >= 0.95, detail: { worst, below: covs.filter((x) => x.c < 0.95).length, of: covs.length } })

  // ── 점검 3 · 단위 ──────────────────────────────────────────────────────────
  const s20 = []
  for (let ti = firstIdx; ti + H < td.length; ti += H) for (const x of ctx.cache(ti, VARIANTS[0]).names) s20.push(Math.abs(x.sig))
  const med = median(s20)
  checks.push({ id: '3 단위 |S20| 중앙 1e-5~1e-1', ok: fin(med) && med >= 1e-5 && med <= 1e-1, detail: { median: med, n: s20.length } })

  // ── 점검 4 · 합성(비용 전) ─────────────────────────────────────────────────
  const F1 = VARIANTS[0]
  const grossAnn = (sigMap) => {
    const anns = []
    for (let o = 0; o < OFFSETS; o++) anns.push(curveStats(runPath(ctx, F1, o, sigMap), 'gross').ann)
    return anns.reduce((a, b) => a + b, 0) / anns.length
  }
  const shuffled = []
  for (let seed = 1; seed <= 20; seed++) {
    const r = rng(seed * 7919)
    shuffled.push(grossAnn((u) => {
      const sigs = u.names.map((x) => x.sig)
      for (let i = sigs.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1))
        ;[sigs[i], sigs[j]] = [sigs[j], sigs[i]]
      }
      return u.names.map((x, i) => ({ ...x, sig: sigs[i] }))
    }))
  }
  const shuffledMean = shuffled.reduce((a, b) => a + b, 0) / shuffled.length
  const planted = grossAnn((u) => u.names.map((x) => ({ ...x, sig: x.ret })))
  checks.push({ id: '4 합성(무작위 |값|<1%p · 심은 신호 ≥ +10%p · 비용 전)', ok: Math.abs(shuffledMean) < 0.01 && planted >= 0.10, detail: { shuffledMean, shuffledMin: Math.min(...shuffled), shuffledMax: Math.max(...shuffled), planted } })

  log(`\n🔎 결과 열람 전 점검 (평가 ${td[firstIdx]} ~ ${td.at(-1)} · H ${H} · 경로 ${OFFSETS})`)
  for (const c of checks) log(`  ${c.ok ? '✅' : '❌'} ${c.id} — ${JSON.stringify(c.detail)}`)
  const out = { spec: '33f6ad6', at: new Date().toISOString(), checks }
  if (!checks.every((c) => c.ok)) {
    writeFileSync(OUT, JSON.stringify(out, null, 2))
    log(`\n⛔ 점검 실패 — 스펙대로 변형 결과를 계산하지 않는다. 원자료: ${OUT}\n`)
    process.exit(1)
  }

  // ── 변형 ───────────────────────────────────────────────────────────────────
  out.variants = {}
  log(`\n📊 변형 (비용 ${(COST_RT * 100).toFixed(2)}%p · 경로 평균 · 기준 = 같은 종목군 동일비중 · 반쪽 B 시작 ${HALF_B_FROM})`)
  log('  변형 | 연 초과(순) | A | B | 양(+) 경로 | 초과 MDD | 연 초과(비용 전) | 회전율 | 판정')
  for (const v of VARIANTS) {
    const paths = []
    for (let o = 0; o < OFFSETS; o++) paths.push(runPath(ctx, v, o))
    const s = summarizeVariant(paths)
    const edge = fin(s.annExcess) && s.annExcess >= v.min && s.annExcessA > 0 && s.annExcessB > 0 && s.pathsPositive >= 15 && s.mdd >= -0.15
    s.verdict = edge ? 'EDGE' : 'NOT_REPRODUCED'
    out.variants[v.id] = { ...v, ...s }
    log(`  ${v.id} | ${pct(s.annExcess)} (기준 ${pct(v.min, 1)}) | ${pct(s.annExcessA)} | ${pct(s.annExcessB)} | ${s.pathsPositive}/${OFFSETS} | ${pct(s.mdd, 1)} | ${pct(s.annGross)} | ${(s.turnover * 100).toFixed(0)}% | ${edge ? '✅ EDGE' : '❌ NOT_REPRODUCED'}`)
  }
  const ki = ext.idx.KOSPI
  const kFrom = ki.find((x) => x.date >= td[firstIdx])
  const v1 = out.variants.F1
  out.reference = { benchAbsAnnF1: v1.benchAbsAnn, kospiFrom: kFrom?.date, kospiTo: ki.at(-1).date, kospiTotal: kFrom ? ki.at(-1).close / kFrom.close - 1 : null }
  log(`\n  (참고) 기준 바구니 절대 연수익(F1 · 순) ${pct(v1.benchAbsAnn)} · KOSPI ${out.reference.kospiFrom}~${out.reference.kospiTo} 총 ${pct(out.reference.kospiTotal)} · 회차당 종목 ${v1.namesMean?.toFixed(0)} · 경로당 회차 ${v1.periodsPerPath?.toFixed(1)}`)
  writeFileSync(OUT, JSON.stringify(out, null, 2))
  log(`\n  원자료: ${OUT} · ${((Date.now() - t0) / 1000).toFixed(0)}초`)
  log('  ⛔ 결과를 보고 L·H·분위·임계를 바꾸지 마라. EDGE 여도 운영 근거가 아니라 모의 관찰 후보다(스펙 마지막 절).')
  log('  ※ 정보 제공 목적이며 투자 자문이 아닙니다.\n')
}

main()
