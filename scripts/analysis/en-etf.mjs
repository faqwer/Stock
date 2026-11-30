#!/usr/bin/env node
/**
 * 후보 `EN` — ETF 전환: 비용 벽을 낮춘 단기 규칙 재측정 (사전 고정 스펙 `6783407`
 * docs/archive/WORK-2026-11-30-en-etf-low-cost-hypothesis-spec.md)
 *
 *     node scripts/analysis/en-etf.mjs            # KIS·KRX 호출 0 · 점검 4종 → P1·P2 판정 → <보관처>/en-etf.json
 *     node scripts/analysis/en-etf.mjs --unseal   # P1·P2 EDGE 변형만 봉인 S(2011~15) 단 1회 확인
 *
 * 스펙 해석(구현 시 확정 · 결과 전에 기록):
 *  ⓘ 봉인 S 는 `--unseal` 없이는 계산하지 않는다(재실행으로 봉인을 두 번 보지 않게).
 *  ⓘ 분배락 보정 = 앞으로 누적하는 배율 · 시가도 그날 배율을 쓴다(분배락은 시가부터 반영).
 *     **개정 2(2026-11-30 · 사용자 승인 · 변형 결과 열람 전):** 판정 = NAV 수익률 − 지수 수익률 < −0.3%p · 적용 = 다음 거래일 ·
 *     크기 = NAV 이탈 · 점검 2 = 연 1~6건(진단 `--diagnose-dist` · 069500 은 연 1회 4월 분배 중심 · 종가 분배락 = NAV +1 거래일 23/23).
 *  ⓘ G2 의 RSI(2) 는 엔진 `indicators.mjs::rsi`(Wilder) · 200·5일선은 `sma` — 사본 없음. 임계는 스펙 문구대로 `< 10`.
 *  ⓘ 점검 2(분배 보정 연 2~6건)·점검 3(연 추종 ±3%p)은 **완결된 해**(2011~원천 마지막 해의 전년)만 본다.
 *  ⓘ 점검 4 = G2 진입 수(P1+P2)와 같은 수의 무작위 진입일 · 보유일은 G2 실제 보유일 목록을 섞어 배정 · 시드 20 평균.
 *  ⓘ 시가 없는 날의 체결은 다음 시가 있는 날로 미룬다(종목별).
 *
 * ⛔ 결과를 보고 창·임계·상위 N·기간 경계를 바꾸지 마라. ⛔ test-gate 미등록 · 원천 커밋 금지(DN §13).
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { rsi, sma } from '../../engine/indicators.mjs'
import { BT_DIR, BT_ETF } from './bt-paths.mjs'

const OUT = join(BT_DIR, 'en-etf.json')
const BASE = '069500'
const COST_JUDGE = 0.001
const COST_LOW = 0.0005
const TD_YEAR = 252
const DIST_GAP = -0.003
const JUMP = 0.31
const PERIODS = { P1: ['20160101', '20191231'], P2: ['20200101', '99991231'] }
const SEAL = ['20110101', '20151231']
const SECTORS = ['정보기술', '금융', '에너지화학', '건설', '중공업', '철강소재', '생활소비재', '경기소비재', '산업재', '헬스케어', '커뮤니케이션서비스']
const EXCLUDE_NAME = /레버리지|인버스|선물|커버드|TR|액티브/

const fin = (v) => typeof v === 'number' && Number.isFinite(v)
function corr(a, b) {
  const n = a.length
  if (n < 30) return null
  const ma = a.reduce((x, y) => x + y, 0) / n
  const mb = b.reduce((x, y) => x + y, 0) / n
  let sab = 0
  let saa = 0
  let sbb = 0
  for (let i = 0; i < n; i++) {
    sab += (a[i] - ma) * (b[i] - mb)
    saa += (a[i] - ma) ** 2
    sbb += (b[i] - mb) ** 2
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null
}
const log = (s = '') => process.stdout.write(`${s}\n`)
const pct = (x, d = 2) => (fin(x) ? `${x >= 0 ? '+' : ''}${(x * 100).toFixed(d)}%` : '-')

// ── 원천 ─────────────────────────────────────────────────────────────────────
export function loadEtf() {
  if (!existsSync(BT_ETF)) throw new Error(`ETF 원천이 없다: ${BT_ETF} — EK-1 백필(l-backtest --etf)을 먼저.`)
  const days = []
  const series = new Map()
  for (const f of readdirSync(BT_ETF).filter((x) => /^ETF-\d{8}\.json$/.test(x)).sort()) {
    const rows = JSON.parse(readFileSync(join(BT_ETF, f), 'utf8'))
    if (!Array.isArray(rows) || !rows.length) continue
    const d = f.slice(4, 12)
    days.push(d)
    for (const [code, name, o, h, l, c, v, val, nav, , idxName, idxClose] of rows) {
      if (!fin(c) || c <= 0) continue
      let s = series.get(code)
      if (!s) series.set(code, (s = { code, name, bars: [], at: new Map() }))
      s.name = name
      s.at.set(d, s.bars.length)
      s.bars.push({ date: d, open: fin(o) && o > 0 ? o : null, close: c, val, nav: fin(nav) && nav > 0 ? nav : null, idxName, idxClose: fin(idxClose) && idxClose > 0 ? idxClose : null })
    }
  }
  const dayIdx = new Map(days.map((d, i) => [d, i]))
  for (const s of series.values()) adjust(s)
  return { days, dayIdx, series }
}

/**
 * 분배락 보정(배율 누적) · 31% 점프 표시.
 * 개정 2(2026-11-30 · 사용자 승인): 판정 = **NAV** 수익률 − 지수 수익률 < −0.3%p(종가는 프리미엄 잡음으로 연 3~26건 오판정) ·
 * 적용 = **다음 거래일**(종가 분배락이 NAV 보정일 +1 거래일 · 23/23 관측) · 크기 = NAV 이탈(분배율). NAV 가 없으면 판정 안 함.
 */
function adjust(s) {
  let f = 1
  let pendingF = null
  s.distDates = []
  s.jump = false
  // 버그 수정(2026-11-30 · 후보 EO 1차 실행에서 발견): 보정 규칙은 *"ETF 가 기초지수와 같은 방향(+1배)"* 을 전제한다.
  // 인버스(기초지수 칸 = 오르는 방향 선물지수)에 적용하면 시장이 오르는 날마다 *"분배"* 로 오판정해 가격을 부풀렸다
  // (EO 1차: 연 +136~+558% · 승률 95~100%). ⇒ NAV 일수익률과 기초지수 일수익률의 상관이 0.5 이하면 보정하지 않는다.
  const xs = []
  const ys = []
  for (let i = 1; i < s.bars.length; i++) {
    const b = s.bars[i]
    const p = s.bars[i - 1]
    if (fin(b.nav) && fin(p.nav) && fin(b.idxClose) && fin(p.idxClose)) {
      xs.push(b.nav / p.nav - 1)
      ys.push(b.idxClose / p.idxClose - 1)
    }
  }
  s.trackCorr = corr(xs, ys)
  s.adjSkipped = !(fin(s.trackCorr) && s.trackCorr > 0.5)
  s.bars.forEach((b, i) => {
    if (pendingF !== null) {
      f *= pendingF
      pendingF = null
    }
    if (i > 0) {
      const p = s.bars[i - 1]
      if (Math.abs(b.close / p.close - 1) > JUMP) s.jump = true
      if (!s.adjSkipped && fin(b.idxClose) && fin(p.idxClose) && fin(b.nav) && fin(p.nav)) {
        const ir = b.idxClose / p.idxClose - 1
        const nr = b.nav / p.nav - 1
        if (nr - ir < DIST_GAP) {
          pendingF = (1 + ir) / (1 + nr)
          s.distDates.push(b.date)
        }
      }
    }
    b.aClose = b.close * f
    b.aOpen = b.open === null ? null : b.open * f
  })
}

// ── 시뮬레이터 (목표 비중 · 시가 체결) ───────────────────────────────────────
/**
 * targetAt(dayIndex) → Map(code → 목표 비중) | null(유지). 그날 **시가**에 맞춘다(결정은 전일 종가까지의 정보).
 * 시가 없는 종목은 보유를 그대로 두고 다음 날 다시 시도한다.
 * taxRates(선택 · 후보 EO): Map(code → 세율) — 그 종목을 **전량 매도**할 때 이익이 났으면 이익 × 세율을 현금에서 뺀다(손실 상계 없음).
 * 생략하면 세금 0(EN 결과 불변).
 */
export function simulate(ctx, from, to, targetAt, cost, taxRates = null) {
  const { days, series } = ctx
  const i0 = days.findIndex((d) => d >= from)
  let i1 = days.length - 1
  while (i1 >= 0 && days[i1] > to) i1--
  let cash = 1e8
  const units = new Map()
  let pending = null
  const curve = []
  const trades = []
  const open = new Map() // code → { entryPx, entryIdx }
  let expSum = 0
  let turnover = 0
  let taxTotal = 0
  const bar = (code, i) => {
    const s = series.get(code)
    const k = s?.at.get(days[i])
    return k === undefined ? null : s.bars[k]
  }
  const lastClose = (code, i) => {
    const s = series.get(code)
    for (let j = i; j >= 0; j--) {
      const k = s?.at.get(days[j])
      if (k !== undefined) return s.bars[k].aClose
    }
    return null
  }
  for (let i = i0; i <= i1; i++) {
    const t = targetAt(i)
    if (t) pending = t
    if (pending) {
      const value = cash + [...units].reduce((a, [c, u]) => a + u * (bar(c, i)?.aOpen ?? lastClose(c, i - 1)), 0)
      const codes = new Set([...units.keys(), ...pending.keys()])
      let done = true
      for (const c of codes) {
        const b = bar(c, i)
        if (!b?.aOpen) {
          done = false
          continue
        }
        const want = ((pending.get(c) ?? 0) * value) / b.aOpen
        const have = units.get(c) ?? 0
        const dq = want - have
        if (Math.abs(dq * b.aOpen) < 1) continue
        const amt = Math.abs(dq * b.aOpen)
        cash -= dq * b.aOpen + amt * (cost / 2)
        turnover += amt / value
        if (want === 0) units.delete(c)
        else units.set(c, want)
        if (have === 0 && want > 0) open.set(c, { px: b.aOpen, idx: i })
        if (want === 0 && have > 0 && open.has(c)) {
          const o = open.get(c)
          const gain = (b.aOpen - o.px) * have
          const tax = taxRates?.has(c) && gain > 0 ? gain * taxRates.get(c) : 0
          cash -= tax
          taxTotal += tax
          trades.push({ code: c, gross: b.aOpen / o.px - 1, days: i - o.idx, taxRate: tax > 0 ? taxRates.get(c) : 0 })
          open.delete(c)
        }
      }
      if (done) pending = null
    }
    const inv = [...units].reduce((a, [c, u]) => a + u * (bar(c, i)?.aClose ?? lastClose(c, i)), 0)
    const v = cash + inv
    expSum += v > 0 ? inv / v : 0
    curve.push(v)
  }
  const n = curve.length
  let peak = curve[0]
  let mdd = 0
  for (const v of curve) {
    peak = Math.max(peak, v)
    mdd = Math.min(mdd, v / peak - 1)
  }
  return {
    from: days[i0], to: days[i1], n,
    ann: (curve.at(-1) / 1e8) ** (TD_YEAR / n) - 1,
    mdd, exposure: expSum / n, turnoverYear: (turnover / n) * TD_YEAR, taxTotal,
    trades, tradeMeanNet: trades.length ? trades.reduce((a, x) => a + x.gross, 0) / trades.length - cost : null,
    winRate: trades.length ? trades.filter((x) => x.gross - cost > 0).length / trades.length : null,
  }
}

// ── 전략 ─────────────────────────────────────────────────────────────────────
const W1 = (code) => new Map([[code, 1]])
const W0 = new Map()

function monthMarks(days) {
  const last = new Set()
  const nth = new Map() // dayIdx → 그 달 몇 번째 거래일
  days.forEach((d, i) => {
    if (i === days.length - 1 || days[i + 1].slice(0, 6) !== d.slice(0, 6)) last.add(i)
    nth.set(i, i > 0 && days[i - 1].slice(0, 6) === d.slice(0, 6) ? nth.get(i - 1) + 1 : 1)
  })
  return { last, nth }
}

/** G1 — 마지막 거래일 시가 매수 · 다음 달 4번째 거래일 시가 매도. */
const g1 = (ctx) => {
  const { last, nth } = monthMarks(ctx.days)
  return (i) => (last.has(i) ? W1(BASE) : nth.get(i) === 4 ? W0 : null)
}

/** G2 — 종가 t: RSI2<10 & 종가>SMA200 → t+1 시가 매수 · 종가>SMA5 또는 보유 10일 → 다음 시가 매도. */
function g2Signals(ctx) {
  const s = ctx.series.get(BASE)
  const sig = new Map() // dayIdx(체결일) → 'BUY' | 'SELL'
  let holding = false
  let held = 0
  const closes = []
  for (let k = 0; k < s.bars.length; k++) {
    const b = s.bars[k]
    closes.push(b.aClose)
    const di = ctx.dayIdx.get(b.date)
    const next = di + 1
    if (next >= ctx.days.length) break
    if (!holding) {
      if (closes.length < 202) continue
      const r = rsi(closes, 2)
      const m200 = sma(closes, 200)
      if (fin(r) && fin(m200) && r < 10 && b.aClose > m200) {
        sig.set(next, 'BUY')
        holding = true
        held = 0
      }
    } else {
      held++
      const m5 = sma(closes, 5)
      if ((fin(m5) && b.aClose > m5) || held >= 10) {
        sig.set(next, 'SELL')
        holding = false
      }
    }
  }
  return sig
}
const g2 = (ctx) => {
  const sig = g2Signals(ctx)
  return (i) => (sig.get(i) === 'BUY' ? W1(BASE) : sig.get(i) === 'SELL' ? W0 : null)
}

/** G3 종목군 — 기초지수명 규칙(스펙 고정) · 기초지수당 거래대금 1위 ETF. */
function g3Candidates(ctx) {
  const out = []
  for (const s of ctx.series.values()) {
    const idx = s.bars.at(-1)?.idxName ?? s.bars.find((b) => b.idxName)?.idxName
    if (!idx || !idx.includes('200') || !SECTORS.some((w) => idx.includes(w)) || EXCLUDE_NAME.test(s.name) || s.jump) continue
    out.push({ code: s.code, idx })
  }
  return out
}
function g3(ctx, record) {
  const cands = g3Candidates(ctx)
  const { nth } = monthMarks(ctx.days)
  return (i) => {
    if (nth.get(i) !== 1 || i === 0) return null
    const y = i - 1
    const best = new Map() // idx → { code, val20 }
    for (const c of cands) {
      const s = ctx.series.get(c.code)
      const k = s.at.get(ctx.days[y])
      if (k === undefined || k < 60) continue
      const window = s.bars.slice(Math.max(0, k - 19), k + 1).map((b) => b.val).filter(fin)
      const val20 = window.length ? window.reduce((a, b) => a + b, 0) / window.length : 0
      const ret60 = s.bars[k].aClose / s.bars[k - 60].aClose - 1
      const cur = best.get(c.idx)
      if (!cur || val20 > cur.val20) best.set(c.idx, { code: c.code, val20, ret60 })
    }
    const ranked = [...best.values()].sort((a, b) => b.ret60 - a.ret60 || a.code.localeCompare(b.code))
    record?.(ctx.days[i], ranked.length)
    const top = ranked.slice(0, 3)
    return top.length ? new Map(top.map((x) => [x.code, 1 / top.length])) : W0
  }
}

const bh = (ctx, from) => {
  const i0 = ctx.days.findIndex((d) => d >= from)
  return (i) => (i === i0 ? W1(BASE) : null)
}

// ── 판정 ─────────────────────────────────────────────────────────────────────
function judgeTiming(r, b) {
  const enough = r.trades.length >= 30
  const eff = r.exposure > 0 ? r.ann / r.exposure : null
  const ok = r.ann > 0 && fin(r.tradeMeanNet) && r.tradeMeanNet > 0 && enough && r.mdd >= -0.2 && fin(eff) && eff >= b.ann
  return { ok, eff }
}
function judgeRotation(r, b, minEligible) {
  if (minEligible < 3) return { ok: false, invalid: true }
  return { ok: r.ann - b.ann >= 0.02 && r.mdd >= b.mdd - 0.05, invalid: false }
}

// ── main ─────────────────────────────────────────────────────────────────────
// ── 진단: 분배 보정 규칙 (전략 수익률 계산 없음 · 결과 열람 아님) ─────────────
/**
 * 069500 하나로 두 판정 기준을 비교한다: PRICE(현행 · 종가 수익률 − 지수 수익률) · NAV(NAV 수익률 − 지수 수익률).
 * 해마다 보정 건수·보정 뒤 지수 대비 연 차이 · NAV 기준 보정일의 달 분포 · 상위 이탈일.
 */
function diagnoseDist(ctx) {
  const b = ctx.series.get(BASE).bars
  const run = (key) => {
    let f = 1
    const flags = []
    const adj = b.map((x, i) => {
      if (i > 0) {
        const p = b[i - 1]
        const ir = fin(x.idxClose) && fin(p.idxClose) ? x.idxClose / p.idxClose - 1 : null
        const vx = key === 'NAV' ? x.nav : x.close
        const vp = key === 'NAV' ? p.nav : p.close
        if (ir !== null && fin(vx) && fin(vp)) {
          const er = vx / vp - 1
          if (er - ir < DIST_GAP) {
            f *= (1 + ir) / (1 + er)
            flags.push({ date: x.date, gap: er - ir, priceGap: x.close / p.close - 1 - ir })
          }
        }
      }
      return x.close * f
    })
    return { adj, flags }
  }
  const navFill = b.filter((x) => x.date >= SEAL[0] && fin(x.nav)).length / b.filter((x) => x.date >= SEAL[0]).length
  const lastYear = Number(ctx.days.at(-1).slice(0, 4)) - 1
  const P = run('PRICE')
  const N = run('NAV')
  log(`\n🩺 분배 보정 진단 (${BASE} · 전략 수익률 계산 없음) — NAV 채움률(2011~) ${(navFill * 100).toFixed(1)}%`)
  log('   연도 | PRICE 건수 · 추종 차 | NAV 건수 · 추종 차 | (참고) 지수 연 · 종가 연(보정 전)')
  const yr = (adj, y) => {
    const i1 = b.findLastIndex((x) => x.date.startsWith(String(y)))
    const i0 = b.findIndex((x) => x.date.startsWith(String(y))) - 1
    if (i0 < 0 || i1 < 0 || !fin(b[i0].idxClose) || !fin(b[i1].idxClose)) return null
    return { etf: adj[i1] / adj[i0] - 1, idx: b[i1].idxClose / b[i0].idxClose - 1, raw: b[i1].close / b[i0].close - 1 }
  }
  for (let y = 2011; y <= lastYear; y++) {
    const p = yr(P.adj, y)
    const n = yr(N.adj, y)
    if (!p) continue
    log(`   ${y} | ${P.flags.filter((x) => x.date.startsWith(String(y))).length} · ${pct(p.etf - p.idx)} | ${N.flags.filter((x) => x.date.startsWith(String(y))).length} · ${pct(n.etf - n.idx)} | ${pct(p.idx)} · ${pct(p.raw)}`)
  }
  const months = {}
  for (const x of N.flags) months[x.date.slice(4, 6)] = (months[x.date.slice(4, 6)] ?? 0) + 1
  log(`\n   NAV 기준 보정일의 달 분포: ${JSON.stringify(months)}`)
  log('   NAV 기준 보정일 (날짜 · NAV 이탈 · 같은 날 종가 이탈):')
  log('   ' + N.flags.map((x) => `${x.date} ${pct(x.gap)}/${pct(x.priceGap)}`).join(' · '))
  // 종가 분배락이 NAV 보정일보다 앞서는가 — 보정일 기준 −3~+1 거래일의 종가 이탈(종가 수익률 − 지수 수익률)
  const gapAt = (i) => (i > 0 && i < b.length && fin(b[i].idxClose) && fin(b[i - 1].idxClose) ? b[i].close / b[i - 1].close - 1 - (b[i].idxClose / b[i - 1].idxClose - 1) : null)
  const at = new Map(b.map((x, i) => [x.date, i]))
  const offs = [-3, -2, -1, 0, 1]
  const minAt = Object.fromEntries(offs.map((o) => [o, 0]))
  log('\n   NAV 보정일 주변 종가 이탈 (−3 · −2 · −1 · 0 · +1 거래일) · ◀ = 그 창에서 가장 낮은 날:')
  for (const x of N.flags) {
    const i = at.get(x.date)
    const gs = offs.map((o) => gapAt(i + o))
    const lo = gs.reduce((m, g, k) => (fin(g) && (m < 0 || g < gs[m]) ? k : m), -1)
    if (lo >= 0) minAt[offs[lo]]++
    log(`   ${x.date} NAV ${pct(x.gap)} | ${gs.map((g, k) => `${pct(g)}${k === lo ? '◀' : ''}`).join(' · ')}`)
  }
  log(`   가장 낮은 날의 위치 분포: ${JSON.stringify(minAt)}`)
  writeFileSync(join(BT_DIR, 'en-etf-diagnose.json'), JSON.stringify({ navFill, price: P.flags, nav: N.flags }, null, 2))
  log()
}

function main() {
  const t0 = Date.now()
  const unseal = process.argv.includes('--unseal')
  const ctx = loadEtf()
  if (process.argv.includes('--diagnose-dist')) return diagnoseDist(ctx)
  const base = ctx.series.get(BASE)
  if (!base) throw new Error(`${BASE} 행이 원천에 없다`)
  const lastYear = Number(ctx.days.at(-1).slice(0, 4)) - 1

  // ── 점검 ───────────────────────────────────────────────────────────────────
  const checks = []
  const ranges = { ...PERIODS, S: SEAL }
  const cover = Object.fromEntries(Object.entries(ranges).map(([k, [a, z]]) => {
    const ds = ctx.days.filter((d) => d >= a && d <= z)
    const have = ds.filter((d) => base.at.has(d)).length
    return [k, { days: ds.length, missingRatio: ds.length ? 1 - have / ds.length : 1 }]
  }))
  const inRange = base.bars.filter((b) => b.date >= SEAL[0])
  const idxFill = inRange.filter((b) => fin(b.idxClose)).length / inRange.length
  checks.push({ id: '1 원천', ok: Object.values(cover).every((c) => c.days > 0 && c.missingRatio <= 0.005) && idxFill >= 0.95 && !base.jump, detail: { cover, idxFill, jump: base.jump } })

  const years = []
  for (let y = 2011; y <= lastYear; y++) years.push(y)
  const distPerYear = Object.fromEntries(years.map((y) => [y, base.distDates.filter((d) => d.startsWith(String(y))).length]))
  checks.push({ id: '2 분배 보정 연 1~6건(개정 2)', ok: years.every((y) => distPerYear[y] >= 1 && distPerYear[y] <= 6), detail: distPerYear })

  const track = {}
  for (const y of years) {
    const bs = base.bars.filter((b) => b.date.startsWith(String(y)))
    const prev = base.bars[base.at.get(bs[0].date) - 1]
    if (!prev || !fin(prev.idxClose) || !fin(bs.at(-1).idxClose)) {
      track[y] = null
      continue
    }
    track[y] = (bs.at(-1).aClose / prev.aClose - 1) - (bs.at(-1).idxClose / prev.idxClose - 1)
  }
  checks.push({ id: '3 지수 추종 연 ±3%p', ok: years.every((y) => fin(track[y]) && Math.abs(track[y]) <= 0.03), detail: track })

  // 점검 4 — G2 진입을 무작위로(비용 전)
  const g2Runs = Object.values(PERIODS).map(([a, z]) => simulate(ctx, a, z, g2(ctx), 0))
  const g2Trades = g2Runs.flatMap((r) => r.trades)
  const span = ctx.days.map((d, i) => i).filter((i) => ctx.days[i] >= PERIODS.P1[0] && base.at.has(ctx.days[i]) && base.bars[base.at.get(ctx.days[i])].aOpen)
  const pxOpen = (i) => base.bars[base.at.get(ctx.days[i])]?.aOpen
  let dailySum = 0
  let dailyN = 0
  for (let k = 1; k < span.length; k++) {
    if (span[k] === span[k - 1] + 1) {
      dailySum += pxOpen(span[k]) / pxOpen(span[k - 1]) - 1
      dailyN++
    }
  }
  const avgHold = g2Trades.length ? g2Trades.reduce((a, x) => a + x.days, 0) / g2Trades.length : 0
  const expected = (dailySum / dailyN) * avgHold
  const rng = (seed) => {
    let x = seed >>> 0 || 1
    return () => ((x ^= x << 13), (x ^= x >>> 17), (x ^= x << 5), (x >>> 0) / 2 ** 32)
  }
  const means = []
  for (let seed = 1; seed <= 20; seed++) {
    const r = rng(seed * 104729)
    const holds = g2Trades.map((x) => x.days).sort(() => r() - 0.5)
    let s = 0
    let n = 0
    for (const h of holds) {
      const k = Math.floor(r() * (span.length - h - 1))
      const a = pxOpen(span[k])
      const z = pxOpen(span[Math.min(span.length - 1, k + h)])
      if (a && z) {
        s += z / a - 1
        n++
      }
    }
    means.push(n ? s / n : 0)
  }
  const randMean = means.reduce((a, b) => a + b, 0) / means.length
  checks.push({ id: '4 합성(무작위 진입 ≈ 기준 일평균 × 평균 보유일 ±0.1%p · 비용 전)', ok: g2Trades.length > 0 && Math.abs(randMean - expected) <= 0.001, detail: { entries: g2Trades.length, avgHold, expected, randMean } })

  log(`\n🔎 결과 열람 전 점검 (원천 ${ctx.days[0]}~${ctx.days.at(-1)} · ETF ${ctx.series.size}종)`)
  for (const c of checks) log(`  ${c.ok ? '✅' : '❌'} ${c.id} — ${JSON.stringify(c.detail)}`)
  const out = { spec: '6783407', at: new Date().toISOString(), checks }
  if (!checks.every((c) => c.ok)) {
    writeFileSync(OUT, JSON.stringify(out, null, 2))
    log(`\n⛔ 점검 실패 — 스펙대로 변형 결과를 계산하지 않는다. 원자료: ${OUT}\n`)
    process.exit(1)
  }

  // ── 변형 ───────────────────────────────────────────────────────────────────
  const runAll = (ranges2) => {
    const res = {}
    for (const [pk, [a, z]] of Object.entries(ranges2)) {
      const elig = []
      const B = simulate(ctx, a, z, bh(ctx, a), COST_JUDGE)
      const rows = {
        G1: { r: simulate(ctx, a, z, g1(ctx), COST_JUDGE), low: simulate(ctx, a, z, g1(ctx), COST_LOW), gross: simulate(ctx, a, z, g1(ctx), 0) },
        G2: { r: simulate(ctx, a, z, g2(ctx), COST_JUDGE), low: simulate(ctx, a, z, g2(ctx), COST_LOW), gross: simulate(ctx, a, z, g2(ctx), 0) },
        G3: { r: simulate(ctx, a, z, g3(ctx, (d, n) => elig.push({ d, n })), COST_JUDGE), low: simulate(ctx, a, z, g3(ctx), COST_LOW), gross: simulate(ctx, a, z, g3(ctx), 0) },
      }
      const minElig = elig.length ? Math.min(...elig.map((x) => x.n)) : 0
      rows.G1.j = judgeTiming(rows.G1.r, B)
      rows.G2.j = judgeTiming(rows.G2.r, B)
      rows.G3.j = judgeRotation(rows.G3.r, B, minElig)
      res[pk] = { B, rows, minElig, eligFirst: elig[0] ?? null }
    }
    return res
  }
  const strip = (r) => ({ ...r, trades: r.trades.length })
  const show = (res, title) => {
    log(`\n📊 ${title} (왕복 ${COST_JUDGE * 100}%p 판정 · 괄호 = 0.05%p / 비용 전)`)
    for (const [pk, v] of Object.entries(res)) {
      log(`\n  [${pk}] ${v.B.from}~${v.B.to} · 기준(${BASE} 보유) 연 ${pct(v.B.ann)} · MDD ${pct(v.B.mdd, 1)}`)
      log('   변형 | 연환산(순) | MDD | 거래 | 거래당 순 | 승률 | 평균 노출 | 노출 대비 연 | 판정')
      for (const g of ['G1', 'G2', 'G3']) {
        const { r, low, gross, j } = v.rows[g]
        const eff = r.exposure > 0 ? r.ann / r.exposure : null
        const verdict = j.invalid ? '⏸ 무효(적격 < 3)' : j.ok ? '✅' : '❌'
        log(`   ${g} | ${pct(r.ann)} (${pct(low.ann)} / ${pct(gross.ann)}) | ${pct(r.mdd, 1)} | ${r.trades.length} | ${pct(r.tradeMeanNet)} | ${fin(r.winRate) ? (r.winRate * 100).toFixed(0) + '%' : '-'} | ${(r.exposure * 100).toFixed(0)}% | ${pct(eff)} | ${verdict}`)
      }
      log(`   G3 회차별 적격 섹터 최소 ${v.minElig}`)
    }
  }

  const res = runAll(PERIODS)
  show(res, '판정 기간')
  const verdict = Object.fromEntries(['G1', 'G2', 'G3'].map((g) => {
    const vs = Object.values(res).map((v) => v.rows[g].j)
    return [g, vs.some((x) => x.invalid) ? 'INVALID' : vs.every((x) => x.ok) ? 'EDGE' : 'NOT_REPRODUCED']
  }))
  log(`\n  판정: ${Object.entries(verdict).map(([g, v]) => `${g} ${v}`).join(' · ')}`)
  out.periods = Object.fromEntries(Object.entries(res).map(([pk, v]) => [pk, { B: strip(v.B), minElig: v.minElig, rows: Object.fromEntries(Object.entries(v.rows).map(([g, x]) => [g, { r: strip(x.r), low: strip(x.low), gross: strip(x.gross), j: x.j }])) }]))
  out.verdict = verdict
  out.distDates = base.distDates

  const sealed = Object.entries(verdict).filter(([, v]) => v === 'EDGE').map(([g]) => g)
  if (!sealed.length) {
    log('\n  봉인 S 대상 없음 — 봉인은 쓰지 않은 채 남는다.')
  } else if (!unseal) {
    log(`\n  🔒 봉인 S(2011~15) 대상: ${sealed.join(' · ')} — 확인은 \`--unseal\` 로 단 1회(파라미터 그대로 · 실패 시 수정 없이 기록).`)
  } else {
    const s = runAll({ S: SEAL }).S
    log(`\n🔓 봉인 S ${s.B.from}~${s.B.to} · 기준 연 ${pct(s.B.ann)} · MDD ${pct(s.B.mdd, 1)}`)
    out.seal = {}
    for (const g of sealed) {
      const { r, j } = s.rows[g]
      const v = j.invalid ? 'INVALID' : j.ok ? 'PASS' : 'FAIL'
      out.seal[g] = { r: strip(r), j, verdict: v }
      log(`   ${g} | 연 ${pct(r.ann)} · MDD ${pct(r.mdd, 1)} · 거래 ${r.trades.length} · 거래당 순 ${pct(r.tradeMeanNet)} · 노출 ${(r.exposure * 100).toFixed(0)}% → ${v}${g === 'G3' ? ` (적격 최소 ${s.minElig})` : ''}`)
    }
  }
  writeFileSync(OUT, JSON.stringify(out, null, 2))
  log(`\n  원자료: ${OUT} · ${((Date.now() - t0) / 1000).toFixed(0)}초`)
  log('  ⛔ 결과를 보고 창·임계·상위 N·기간을 바꾸지 마라. EDGE 여도 운영 근거가 아니다(스펙 마지막 절).')
  log('  ※ 정보 제공 목적이며 투자 자문이 아닙니다.\n')
}

if (process.argv[1]?.endsWith('en-etf.mjs')) main()
