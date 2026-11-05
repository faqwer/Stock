#!/usr/bin/env node
/**
 * 후보 `DN` DN-1 H6 — 지수 관점 월간 보유 (사전 고정 · 스펙 docs/WORK-2026-11-05-dn1-h6-index-core.md) (2026-11-05)
 *
 *     node --max-old-space-size=8192 scripts/analysis/dn-h6.mjs        # 호출 0 · → <backtest-data>/dn-h6.json
 *
 * 비중 기반 시뮬레이터 — 월초 첫 거래일 시가에 목표 비중(시총가중 · 종목당 20% 상한 · 초과분 비례 재배분)으로 재조정 ·
 * 비용 = 거래 금액 × 왕복/2(매수·매도 각각) · 분수 주식 · 시가 없음 = 그달 그 종목 거래 안 함.
 * ⛔ 결과를 보고 N·상한·필터를 바꾸지 마라. 봉인 평가 구간 미사용. 면책: 분석 도구이며 투자 자문이 아니다.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { REGIME_MULTIPLIER } from '../../engine/state.mjs'
import { BT_DIR } from './bt-paths.mjs'
import { loadExt, mcapUniverse } from './dn-h5b.mjs'
import { PERIODS } from './dn-h5.mjs'
import { indexIndicators, regimeFor } from './l-backtest-run.mjs'

const START = 100_000_000
const CAP = 0.2
const fin = (v) => typeof v === 'number' && Number.isFinite(v)

/** 시총 비례 + 종목당 상한(초과분을 남은 종목에 비례 재배분 · 반복). */
export function cappedWeights(mcaps, cap = CAP) {
  const n = mcaps.length
  if (!n) return []
  if (n * cap < 1) return mcaps.map(() => 1 / n) // 상한으로 100% 를 못 채우면 동일비중(10종목 이상이라 도달하지 않음)
  const w = new Array(n).fill(0)
  const fixed = new Array(n).fill(false)
  for (let iter = 0; iter < n; iter++) {
    const freeSum = mcaps.reduce((a, m, i) => a + (fixed[i] ? 0 : m), 0)
    const left = 1 - w.reduce((a, x, i) => a + (fixed[i] ? x : 0), 0)
    let changed = false
    for (let i = 0; i < n; i++) if (!fixed[i]) w[i] = (left * mcaps[i]) / freeSum
    for (let i = 0; i < n; i++) if (!fixed[i] && w[i] > cap + 1e-12) { w[i] = cap; fixed[i] = true; changed = true }
    if (!changed) break
  }
  return w
}

function simulate(d, P, V, cost) {
  const { tradingDays, series, byDay, idx } = d
  let cash = START
  const hold = new Map() // tk → { s, qty }
  const curve = []
  let traded = 0
  let lastM = null
  const st = {}
  const regimeAt = new Map()
  for (let di = 1; di < tradingDays.length; di++) {
    const ind = {}
    for (const m of ['KOSPI', 'KOSDAQ']) ind[m] = indexIndicators(idx.KOSPI.length ? idx[m].slice(0, di).map((x) => x.close) : [])
    const r = regimeFor('default', ind, st)
    regimeAt.set(tradingDays[di], r.ok ? r.regime : null)
  }
  const pxAt = (s, t, field) => {
    const i = s?.at.get(t)
    return i === undefined ? null : s.bars[i][field]
  }
  const lastClose = (s, di) => {
    for (let k = di; k >= 0; k--) {
      const c = pxAt(s, tradingDays[k], 'close')
      if (fin(c)) return c
    }
    return null
  }
  const days = tradingDays.map((t, di) => ({ t, di })).filter(({ t, di }) => di >= 1 && t >= P.from && (!P.to || t <= P.to))
  let expoSum = 0
  for (const { t, di } of days) {
    const y = tradingDays[di - 1]
    if (t.slice(0, 6) !== lastM) {
      lastM = t.slice(0, 6)
      // 노출
      let expo = 1
      if (V.mode === 'regime') {
        const rg = regimeAt.get(t)
        expo = rg ? REGIME_MULTIPLIER[rg] ?? 0.5 : 0.5 // 모르는 국면 = 가장 좁은 쪽(운영 regimeMultiplierFor 와 같은 결)
      } else if (V.mode === 'ma200') {
        const c = idx.KOSPI.slice(Math.max(0, di - 200), di).map((x) => x.close)
        expo = c.length === 200 && c.at(-1) > c.reduce((a, x) => a + x, 0) / 200 ? 1 : 0
      }
      const u = mcapUniverse(byDay, series, y, ['KOSPI'], V.n)
      const mc = new Map(byDay.get(y).KOSPI.map((r) => [r[0], r[8]]))
      const w = cappedWeights(u.map((tk) => mc.get(tk)))
      const target = new Map(u.map((tk, i) => [tk, w[i] * expo]))
      // 평가액(시가 · 없으면 직전 종가)
      const openOr = (s) => {
        const o = pxAt(s, t, 'open')
        return fin(o) && o > 0 ? o : null
      }
      let value = cash
      for (const h of hold.values()) value += h.qty * (openOr(h.s) ?? lastClose(h.s, di - 1) ?? 0)
      // 매도 먼저(목표 미만) → 매수(현금 한도)
      const names = new Set([...hold.keys(), ...target.keys()])
      const buys = []
      for (const tk of names) {
        const s = hold.get(tk)?.s ?? series.get(tk)
        const px = openOr(s)
        if (!px) continue // 시가 없음 = 그달 거래 안 함(보유 유지)
        const cur = (hold.get(tk)?.qty ?? 0) * px
        const want = value * (target.get(tk) ?? 0)
        const delta = want - cur
        if (delta < 0) {
          const q = -delta / px
          const h = hold.get(tk)
          h.qty -= q
          cash += -delta - -delta * (cost / 2)
          traded += -delta
          if (h.qty <= 1e-9) hold.delete(tk)
        } else if (delta > 0) buys.push([tk, s, px, delta])
      }
      const need = buys.reduce((a, b) => a + b[3] * (1 + cost / 2), 0)
      const scale = need > cash ? cash / need : 1
      for (const [tk, s, px, delta] of buys) {
        const amt = delta * scale
        const h = hold.get(tk) ?? { s, qty: 0 }
        h.qty += amt / px
        hold.set(tk, h)
        cash -= amt * (1 + cost / 2)
        traded += amt
      }
    }
    let inv = 0
    for (const h of hold.values()) inv += h.qty * (lastClose(h.s, di) ?? 0)
    const eq = cash + inv
    expoSum += inv / eq
    curve.push({ t, eq })
  }
  const mddOf = (xs) => {
    let pk = -Infinity
    let m = 0
    for (const x of xs) {
      pk = Math.max(pk, x)
      m = Math.min(m, x / pk - 1)
    }
    return m
  }
  const end = curve.at(-1).eq
  const years = curve.length / 252
  const kSeries = days.map(({ di }) => idx.KOSPI[di].close)
  const k0 = idx.KOSPI[days[0].di - 1].close
  return {
    days: curve.length, total: end / START - 1, cagr: (end / START) ** (1 / years) - 1, mdd: mddOf(curve.map((c) => c.eq)),
    exposure: expoSum / curve.length, turnover: traded / ((START + end) / 2) / years,
    kospi: kSeries.at(-1) / k0 - 1, kospiMdd: mddOf([k0, ...kSeries]),
  }
}

export { simulate }

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()

function main() {
const VARIANTS = { C1: { n: 10, mode: 'full' }, C2: { n: 30, mode: 'full' }, C3: { n: 30, mode: 'regime' }, C4: { n: 30, mode: 'ma200' } }
const pc = (v) => (fin(v) ? `${(v * 100).toFixed(2)}%` : '-')
let B = null
try {
  B = JSON.parse(readFileSync(join(BT_DIR, 'dn-account.json'), 'utf8')).runs
} catch {
  B = null
}
const out = { generatedAt: null, runs: {} }
for (const P of PERIODS) {
  const d = loadExt(P)
  for (const [id, V] of Object.entries(VARIANTS)) {
    for (const cost of [0.0025, 0.0035]) {
      const r = simulate(d, P, V, cost)
      const key = `${P.tag}|${id}|${(cost * 100).toFixed(2)}`
      out.runs[key] = r
      console.log(`[${key}] 총 ${pc(r.total)} · 연 ${pc(r.cagr)} · MDD ${pc(r.mdd)} · 노출 ${pc(r.exposure)} · 회전율 ${r.turnover.toFixed(2)}/년 · KOSPI ${pc(r.kospi)} (MDD ${pc(r.kospiMdd)}) · B ${pc(B?.[`${P.tag}|보수|0.35`]?.total)}`)
    }
  }
}
out.verdict = {}
for (const id of Object.keys(VARIANTS)) {
  const cells = PERIODS.map((P) => ({ v: out.runs[`${P.tag}|${id}|0.35`], c2: out.runs[`${P.tag}|C2|0.35`], b: B?.[`${P.tag}|보수|0.35`] }))
  const track = cells.every((c) => c.b && c.v.total >= c.v.kospi - 0.1 && c.v.mdd >= c.v.kospiMdd - 0.05 && c.v.total > c.b.total)
  const riskCut = ['C3', 'C4'].includes(id) && cells.every((c) => c.v.mdd >= c.c2.mdd + 0.03 && c.v.total >= c.c2.total - 0.15)
  out.verdict[id] = { TRACK: track, RISK_CUT: ['C3', 'C4'].includes(id) ? riskCut : null }
}
out.generatedAt = new Date().toISOString()
writeFileSync(join(BT_DIR, 'dn-h6.json'), JSON.stringify(out, null, 2))
console.log('\n[판정]', JSON.stringify(out.verdict))
}
