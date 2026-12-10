#!/usr/bin/env node
/**
 * 후보 `DN` DN-3 Part A — C2 에 운영 월간 보유 규칙을 누적해 건다 (사전 고정 · 스펙 docs/archive/WORK-2026-11-05-dn3-index-core-spec.md) (2026-11-05)
 *
 *     node --max-old-space-size=8192 scripts/analysis/dn3-s0.mjs        # 호출 0 · → <backtest-data>/dn3-s0.json
 *
 * A0 C2(H6) · A1 탈락·편입만 · A2 + 1~5거래일 첫 비-DOWNTREND 날 1회 매수·±5% 진입 창 · A3 + 손절 −8%·월내 재매수 불가 ·
 * A4 + 국면 축소(DOWNTREND 3거래일 연속 · 노출 > 자산×0.5×1.2 → 자산×0.5 까지 비례 매도) · A4 정수 주식(3천만·1억).
 * ⛔ 결과를 보고 N·상한·손절폭을 바꾸지 마라(Part B 사용자 판정). 면책: 분석 도구이며 투자 자문이 아니다.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { BT_DIR } from './bt-paths.mjs'
import { loadExt, mcapUniverse } from './dn-h5b.mjs'
import { PERIODS } from './dn-h5.mjs'
import { cappedWeights } from './dn-h6.mjs'
import { indexIndicators, regimeFor } from './l-backtest-run.mjs'

const N = 30
const STOP = -0.08
const GAP = 0.05
const ORD_MAX = 5
const SHRINK_DAYS = 3
const SHRINK_MULT = 0.5
const SHRINK_TRIGGER = 1.2
const fin = (v) => typeof v === 'number' && Number.isFinite(v)

function simulate(d, P, lvl, cost, { start = 100_000_000, integer = false, full = false } = {}) {
  const { tradingDays, series, byDay, idx } = d
  const regimeAt = new Map()
  const st = {}
  for (let di = 1; di < tradingDays.length; di++) {
    const ind = {}
    for (const m of ['KOSPI', 'KOSDAQ']) ind[m] = indexIndicators(idx[m].slice(0, di).map((x) => x.close))
    const r = regimeFor('default', ind, st)
    regimeAt.set(tradingDays[di], r.ok ? r.regime : null)
  }
  const px = (s, t, f) => {
    const i = s?.at.get(t)
    return i === undefined ? null : s.bars[i][f]
  }
  const lastClose = (s, di) => {
    for (let k = di; k >= 0; k--) {
      const c = px(s, tradingDays[k], 'close')
      if (fin(c)) return c
    }
    return null
  }
  let cash = start
  const hold = new Map() // tk → { s, qty, entry, stop, day }
  const curve = []
  let traded = 0
  let stops = 0
  let shrinks = 0
  let noBuyMonths = 0
  let month = null
  let ordinal = 0
  let snap = null
  let bought = false
  let stoppedThisMonth = new Set()
  let shrinkPending = false
  let streak = 0
  let expoSum = 0
  const sell = (tk, q, price) => {
    const h = hold.get(tk)
    q = Math.min(q, h.qty)
    cash += q * price * (1 - cost / 2)
    traded += q * price
    h.qty -= q
    if (h.qty <= 1e-9) hold.delete(tk)
  }
  const days = tradingDays.map((t, di) => ({ t, di })).filter(({ t, di }) => di >= 1 && t >= P.from && (!P.to || t <= P.to))
  for (const { t, di } of days) {
    const y = tradingDays[di - 1]
    const openOf = (s) => {
      const o = px(s, t, 'open')
      return fin(o) && o > 0 ? o : null
    }
    const equityPrev = () => cash + [...hold.values()].reduce((a, h) => a + h.qty * (lastClose(h.s, di - 1) ?? 0), 0)
    if (t.slice(0, 6) !== month) {
      if (month !== null && !bought && lvl >= 2) noBuyMonths++
      month = t.slice(0, 6)
      ordinal = 0
      bought = false
      stoppedThisMonth = new Set()
      const u = mcapUniverse(byDay, series, y, ['KOSPI'], N)
      const mc = new Map(byDay.get(y).KOSPI.map((r) => [r[0], r[8]]))
      const w = cappedWeights(u.map((tk) => mc.get(tk)))
      snap = new Map(u.map((tk, i) => [tk, w[i]]))
    }
    ordinal++
    // ① 장 시작 — 국면 축소(A4)
    if (shrinkPending) {
      shrinkPending = false
      const eq = equityPrev()
      const cur = [...hold.entries()].map(([tk, h]) => [tk, h, openOf(h.s)]).filter((x) => x[2])
      const val = cur.reduce((a, [, h, o]) => a + h.qty * o, 0)
      const cap = eq * SHRINK_MULT
      if (val > cap) {
        const f = 1 - cap / val
        for (const [tk, h, o] of cur) sell(tk, h.qty * f, o)
        shrinks++
      }
    }
    // ② 월초 재조정 — full(Part A-2): 재조정일 = A0(1일차) 또는 1~5거래일 첫 비-DOWNTREND 날(lvl≥2)
    const fullDay = full && !bought && (lvl < 2 ? ordinal === 1 : ordinal <= ORD_MAX && regimeAt.get(t) && regimeAt.get(t) !== 'DOWNTREND')
    if ((ordinal === 1 && lvl === 0) || fullDay) {
      {
        // H6 C2 와 같은 전 종목 재조정
        let value = cash
        for (const h of hold.values()) value += h.qty * (openOf(h.s) ?? lastClose(h.s, di - 1) ?? 0)
        const names = new Set([...hold.keys(), ...snap.keys()])
        const buys = []
        for (const tk of names) {
          const s = hold.get(tk)?.s ?? series.get(tk)
          const o = openOf(s)
          if (!o) continue
          const cur = (hold.get(tk)?.qty ?? 0) * o
          const delta = value * (snap.get(tk) ?? 0) - cur
          if (delta < 0) sell(tk, -delta / o, o)
          else if (delta > 0) {
            if (full && lvl >= 3 && stoppedThisMonth.has(tk)) continue
            const pc = lastClose(s, di - 1)
            if (full && lvl >= 2 && pc && Math.abs(o / pc - 1) > GAP) continue
            buys.push([tk, s, o, delta])
          }
        }
        const need = buys.reduce((a, b) => a + b[3] * (1 + cost / 2), 0)
        const k = need > cash ? cash / need : 1
        for (const [tk, s, o, delta] of buys) {
          const amt = delta * k
          const h = hold.get(tk) ?? { s, qty: 0, entry: o, stop: full && lvl >= 3 ? o * (1 + STOP) : null, day: t }
          h.qty += amt / o
          hold.set(tk, h)
          cash -= amt * (1 + cost / 2)
          traded += amt
        }
        bought = true
      }
    } else if (ordinal === 1 && !full) {
      {
        for (const tk of [...hold.keys()]) {
          if (snap.has(tk)) continue
          const o = openOf(hold.get(tk).s)
          if (o) sell(tk, hold.get(tk).qty, o) // 탈락분 매도(시가 없으면 다음 달)
        }
      }
    }
    // ③ 편입분 매수(A1: 첫 거래일 · A2+: 1~5거래일 첫 비-DOWNTREND 날 1회)
    const buyDay = full ? false : lvl === 1 ? ordinal === 1 : lvl >= 2 && ordinal <= ORD_MAX && regimeAt.get(t) && regimeAt.get(t) !== 'DOWNTREND'
    if (lvl >= 1 && !bought && buyDay) {
      bought = true
      const eq = equityPrev()
      for (const [tk, w] of snap) {
        if (hold.has(tk)) continue
        if (lvl >= 3 && stoppedThisMonth.has(tk)) continue
        const s = series.get(tk)
        const o = openOf(s)
        if (!o) continue
        const pc = lastClose(s, di - 1)
        if (lvl >= 2 && pc && Math.abs(o / pc - 1) > GAP) continue
        const amt = eq * w
        const qty = integer ? Math.floor(amt / o) : amt / o
        if (qty <= 0 || qty * o * (1 + cost / 2) > cash) continue
        cash -= qty * o * (1 + cost / 2)
        traded += qty * o
        hold.set(tk, { s, qty, entry: o, stop: o * (1 + STOP), day: t })
      }
    }
    // ④ 장중 손절(A3+)
    if (lvl >= 3) {
      for (const [tk, h] of [...hold]) {
        if (!fin(h.stop)) continue
        const i = h.s.at.get(t)
        if (i === undefined) continue
        const b = h.s.bars[i]
        if (h.day !== t && fin(b.open) && b.open > 0 && b.open <= h.stop) sell(tk, h.qty, b.open)
        else if (fin(b.low) && b.low > 0 && b.low <= h.stop) sell(tk, h.qty, h.stop)
        else continue
        stops++
        stoppedThisMonth.add(tk)
      }
    }
    // ⑤ 장후 — 평가 · 국면 축소 판정(A4)
    let inv = 0
    for (const h of hold.values()) inv += h.qty * (lastClose(h.s, di) ?? 0)
    const eq = cash + inv
    streak = regimeAt.get(t) === 'DOWNTREND' ? streak + 1 : 0
    if (lvl >= 4 && streak >= SHRINK_DAYS && inv > eq * SHRINK_MULT * SHRINK_TRIGGER) shrinkPending = true
    expoSum += inv / eq
    curve.push(eq)
  }
  if (!bought && lvl >= 2) noBuyMonths++
  const mddOf = (xs) => {
    let pk = -Infinity
    let m = 0
    for (const x of xs) {
      pk = Math.max(pk, x)
      m = Math.min(m, x / pk - 1)
    }
    return m
  }
  const end = curve.at(-1)
  const years = curve.length / 252
  const k0 = idx.KOSPI[days[0].di - 1].close
  const ks = days.map(({ di }) => idx.KOSPI[di].close)
  return {
    total: end / start - 1, cagr: (end / start) ** (1 / years) - 1, mdd: mddOf(curve), exposure: expoSum / curve.length,
    turnover: traded / ((start + end) / 2) / years, stops, shrinks, noBuyMonths, months: new Set(days.map(({ t }) => t.slice(0, 6))).size,
    kospi: ks.at(-1) / k0 - 1, kospiMdd: mddOf([k0, ...ks]),
  }
}

const pc = (v) => (fin(v) ? `${(v * 100).toFixed(2)}%` : '-')
let B = null
try {
  B = JSON.parse(readFileSync(join(BT_DIR, 'dn-account.json'), 'utf8')).runs
} catch {
  B = null
}
const FULL = process.argv.includes('--full')
const LEVELS = FULL ? [2, 3, 4] : [0, 1, 2, 3, 4]
const TAG = FULL ? 'F' : 'A'
const out = { generatedAt: null, runs: {} }
for (const P of PERIODS) {
  const d = loadExt(P)
  for (const lvl of LEVELS) {
    for (const cost of [0.0025, 0.0035]) {
      const r = simulate(d, P, lvl, cost, { full: FULL })
      const key = `${P.tag}|${TAG}${lvl}|${(cost * 100).toFixed(2)}`
      out.runs[key] = r
      console.log(`[${key}] 총 ${pc(r.total)} · 연 ${pc(r.cagr)} · MDD ${pc(r.mdd)} · 노출 ${pc(r.exposure)} · 회전 ${r.turnover.toFixed(2)} · 손절 ${r.stops} · 축소 ${r.shrinks} · 매수0 ${r.noBuyMonths}/${r.months}달 · KOSPI ${pc(r.kospi)} (MDD ${pc(r.kospiMdd)}) · B ${pc(B?.[`${P.tag}|보수|0.35`]?.total)}`)
    }
  }
  for (const start of [30_000_000, 100_000_000]) {
    const r = simulate(d, P, 4, 0.0035, { start, integer: true, full: FULL })
    const key = `${P.tag}|${TAG}4-int-${start / 1e6}M|0.35`
    out.runs[key] = r
    console.log(`[${key}] 총 ${pc(r.total)} · MDD ${pc(r.mdd)} · 노출 ${pc(r.exposure)}`)
  }
}
const track = (id) => PERIODS.every((P) => {
  const v = out.runs[`${P.tag}|${id}|0.35`]
  const b = B?.[`${P.tag}|보수|0.35`]
  return b && v.total >= v.kospi - 0.1 && v.mdd >= v.kospiMdd - 0.05 && v.total > b.total
})
out.verdict = Object.fromEntries(LEVELS.map((l) => [`${TAG}${l}`, track(`${TAG}${l}`)]))
out.verdict.OPS_TRACK = out.verdict[`${TAG}4`]
out.verdict.firstBreak = (FULL ? LEVELS : LEVELS.slice(1)).find((l) => !out.verdict[`${TAG}${l}`]) ?? null
if (FULL) {
  out.verdict.RISK_CUT_F4_vs_F2 = PERIODS.every((P) => {
    const f4 = out.runs[`${P.tag}|F4|0.35`]
    const f2 = out.runs[`${P.tag}|F2|0.35`]
    return f4.mdd >= f2.mdd + 0.03 && f4.total >= f2.total - 0.15
  })
}
out.generatedAt = new Date().toISOString()
writeFileSync(join(BT_DIR, FULL ? 'dn3-s0-full.json' : 'dn3-s0.json'), JSON.stringify(out, null, 2))
console.log('\n[판정]', JSON.stringify(out.verdict))
