#!/usr/bin/env node
/**
 * 후보 `DN` DN-1 H5 — 저회전(월간·주간) 가설 (사전 고정 · 스펙 docs/WORK-2026-11-04-dn1-h5-low-turnover.md) (2026-11-04)
 *
 *     node scripts/analysis/dn-h5.mjs        # 호출 0 · → cache/l-backtest/dn-h5.json
 *
 * 자체 포트폴리오 시뮬레이터 — 판정 t-1 종가 · 체결 t 시가 · 동일 비중 · 남는 종목 비중 재조정 없음 · 현금 부족 = 건너뜀.
 * ⛔ 결과를 보고 창·슬롯·필터를 바꾸지 마라. 봉인 평가 구간(2011~15) 미사용. 면책: 분석 도구이며 투자 자문이 아니다.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { cachePath } from '../../engine/paths.mjs'
import { MIN_PRICE, avgValue20, hasJump, isProductLike, loadPeriod } from './l-backtest-run.mjs'

const OUT_DIR = cachePath('l-backtest')
const RAW_DIR = join(OUT_DIR, 'raw')
const START = 100_000_000
const JUMP = 0.31
export const PERIODS = [
  { tag: 'p2016', loadFrom: '20150101', from: '20160101', to: '20191231' },
  { tag: 'p2020', loadFrom: '20190101', from: '20200101', to: '20231031' },
  { tag: 'p2023', loadFrom: '20221101', from: '20231101', to: null },
]
export const dbg = []
const fin = (v) => typeof v === 'number' && Number.isFinite(v)
// H5b — 데이터 정합성 설정(종목군·분수 주식). 기본값 = H5 그대로.
const CFG = { universe: valueUniverse, fractional: false }
export function configure(cfg) {
  Object.assign(CFG, cfg)
}
const universe = (...a) => CFG.universe(...a)

/** t-1(y) 기준 종목군 — 시장별 20일 평균 거래대금 상위 n(H5). H5b 는 configure() 로 시가총액 종목군을 넣는다. */
function valueUniverse(byDay, series, y, markets, n) {
  const out = []
  for (const m of markets) {
    const ok = byDay.get(y)[m].filter(([tk, name, , , , c, v]) => /^\d{6}$/.test(tk) && !isProductLike(name) && fin(c) && c >= MIN_PRICE && fin(v) && v > 0)
    out.push(...ok.map((r) => [r[0], avgValue20(series.get(r[0]), y)]).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, n).map((x) => x[0]))
  }
  return out
}
/** y 시점 인덱스 기준 과거 종가(k 봉 전). 없거나 창에 권리 이벤트면 null. */
function closeAgo(s, yi, k) {
  return yi - k >= 0 ? s.bars[yi - k].close : null
}
function retWin(s, yi, from, to) {
  if (yi - from < 0) return null
  const win = s.bars.slice(yi - from, yi - to + 1)
  if (hasJump(win)) return null
  const a = closeAgo(s, yi, from)
  const b = closeAgo(s, yi, to)
  return a > 0 && b > 0 ? b / a - 1 : null
}
const sma = (s, yi, n) => {
  if (yi - n + 1 < 0) return null
  let x = 0
  for (let k = yi - n + 1; k <= yi; k++) x += s.bars[k].close
  return x / n
}

function simulate(data, P, variant, cost) {
  const { tradingDays, series, byDay, idx } = data
  let cash = START
  const hold = new Map() // ticker → { s, qty, avg }
  const trades = []
  const curve = []
  let jumps = 0
  const lastClose = (h, di) => {
    for (let k = di; k >= 0; k--) {
      const i = h.s.at.get(tradingDays[k])
      if (i !== undefined) return h.s.bars[i].close
    }
    return h.avg
  }
  let curDay = null
  const sellAll = (tk, px) => {
    const h = hold.get(tk)
    cash += h.qty * px - h.qty * h.avg * cost
    trades.push((px - h.avg) / h.avg - cost)
    if (process.env.H5_DEBUG) dbg.push({ tk, name: h.s.name, in: h.day, out: curDay, avg: h.avg, px, r: (px - h.avg) / h.avg })
    hold.delete(tk)
  }
  let lastKey = null
  const days = tradingDays.map((d, di) => ({ d, di })).filter(({ d, di }) => di >= 1 && d >= P.from && (!P.to || d <= P.to))
  for (const { d: t, di } of days) {
    curDay = t
    const y = tradingDays[di - 1]
    // 권리 이벤트 — 전일 종가 청산
    for (const [tk, h] of [...hold]) {
      const i = h.s.at.get(t)
      if (i === undefined || i < 1) continue
      const prev = h.s.bars[i - 1].close
      const b = h.s.bars[i]
      if (Math.abs(b.open / prev - 1) > JUMP || Math.abs(b.close / prev - 1) > JUMP) {
        sellAll(tk, prev)
        jumps++
      }
    }
    const key = variant.weekly ? isoWeek(t) : t.slice(0, 6)
    if (key !== lastKey) {
      lastKey = key
      const eq = cash + [...hold.values()].reduce((a, h) => a + h.qty * lastClose(h, di - 1), 0)
      const openOf = (s) => {
        const i = s?.at.get(t)
        return i !== undefined && s.bars[i].open > 0 ? s.bars[i].open : null
      }
      const target = variant.pick({ byDay, series, idx, y, di, hold })
      // 매도 — 목표에 없는 보유
      for (const tk of [...hold.keys()]) {
        if (target.keep.has(tk)) continue
        const px = openOf(hold.get(tk).s)
        if (px) sellAll(tk, px)
      }
      // 매수 — 빈 슬롯을 목표 순서대로
      const per = eq / variant.slots
      for (const tk of target.buy) {
        if (hold.size >= variant.slots) break
        if (hold.has(tk)) continue
        const s = series.get(tk)
        const px = openOf(s)
        if (!px) continue
        // H5b 분수 근사 — 슬롯 몫(현금 한도 안)만큼 산다 · H5 = 정수 주식 · 현금 부족 = 건너뜀
        const qty = CFG.fractional ? Math.min(per, cash) / px : Math.floor(per / px)
        if (CFG.fractional ? qty * px < 1 : qty < 1 || qty * px > cash) continue
        cash -= qty * px
        hold.set(tk, { s, qty, avg: px, day: t })
      }
    }
    const inv = [...hold.values()].reduce((a, h) => a + h.qty * lastClose(h, di), 0)
    curve.push({ day: t, equity: cash + inv, inv })
  }
  const lastDi = days.at(-1).di
  for (const [tk, h] of [...hold]) sellAll(tk, lastClose(h, lastDi))
  const end = curve.at(-1).equity
  let pk = -Infinity
  let mdd = 0
  for (const c of curve) {
    pk = Math.max(pk, c.equity)
    mdd = Math.min(mdd, c.equity / pk - 1)
  }
  const b0 = idx.KOSPI[days[0].di - 1].close
  const b1 = idx.KOSPI[lastDi].close
  const mean = trades.length ? trades.reduce((a, x) => a + x, 0) / trades.length : null
  return {
    days: curve.length, total: end / START - 1, cagr: (end / START) ** (252 / curve.length) - 1, mdd,
    exposure: curve.reduce((a, c) => a + c.inv / c.equity, 0) / curve.length,
    trades: { n: trades.length, mean, win: trades.filter((x) => x > 0).length / Math.max(1, trades.length) },
    perYear: trades.length / (curve.length / 252), jumps, kospi: b1 / b0 - 1,
  }
}
function isoWeek(ymd) {
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)))
  const day = (d.getUTCDay() + 6) % 7
  d.setUTCDate(d.getUTCDate() - day)
  return d.toISOString().slice(0, 10)
}

// ── 변형 ────────────────────────────────────────────────────────────────────
const rankBy = (byDay, series, y, markets, n, score, k) => {
  const rows = []
  for (const tk of universe(byDay, series, y, markets, n)) {
    const s = series.get(tk)
    const yi = s?.at.get(y)
    if (yi === undefined) continue
    const v = score(s, yi)
    if (fin(v)) rows.push([tk, v])
  }
  return rows.sort((a, b) => b[1] - a[1]).slice(0, k).map((x) => x[0])
}
const monthlyTop = (score) => ({ byDay, series, y }) => {
  const top = rankBy(byDay, series, y, ['KOSPI'], 100, score, 10)
  return { keep: new Set(top), buy: top }
}
const kospiAbove200 = (idx, di) => {
  const c = idx.KOSPI.slice(Math.max(0, di - 200), di).map((x) => x.close)
  return c.length === 200 && c.at(-1) > c.reduce((a, x) => a + x, 0) / 200
}
const VARIANTS = {
  M0: { slots: 100, pick: ({ byDay, series, y }) => { const u = universe(byDay, series, y, ['KOSPI'], 100); return { keep: new Set(u), buy: u } } },
  M1: { slots: 10, pick: monthlyTop((s, yi) => retWin(s, yi, 252, 21)) },
  M2: { slots: 10, pick: monthlyTop((s, yi) => retWin(s, yi, 63, 1)) },
  M3: {
    slots: 10, weekly: true,
    pick: ({ byDay, series, y, hold }) => {
      const keep = new Set()
      for (const [tk, h] of hold) {
        const yi = h.s.at.get(y)
        const m50 = yi !== undefined ? sma(h.s, yi, 50) : null
        if (yi === undefined || m50 === null || h.s.bars[yi].close >= m50) keep.add(tk) // 50일선 이탈만 매도(모르면 유지)
      }
      const cand = []
      for (const tk of universe(byDay, series, y, ['KOSPI', 'KOSDAQ'], 100)) {
        const s = series.get(tk)
        const yi = s?.at.get(y)
        if (yi === undefined || yi < 200) continue
        const win = s.bars.slice(yi - 54, yi + 1)
        if (hasJump(s.bars.slice(yi - 200, yi + 1))) continue
        const c = s.bars[yi].close
        const m200 = sma(s, yi, 200)
        if (c >= Math.max(...win.map((b) => b.close)) && c > m200) cand.push([tk, retWin(s, yi, 63, 1) ?? -Infinity])
      }
      return { keep, buy: cand.sort((a, b) => b[1] - a[1]).map((x) => x[0]) }
    },
  },
  M4: {
    slots: 10,
    pick: (ctx) => (kospiAbove200(ctx.idx, ctx.di) ? VARIANTS.M1.pick(ctx) : { keep: new Set(), buy: [] }),
  },
}

const pc = (v) => (fin(v) ? `${(v * 100).toFixed(2)}%` : '-')
export function runAll(load, outName) {
const out = { generatedAt: null, runs: {} }
for (const P of PERIODS) {
  const data = load(P)
  for (const [id, V] of Object.entries(VARIANTS)) {
    for (const cost of [0.0025, 0.0035]) {
      const r = simulate(data, P, V, cost)
      const key = `${P.tag}|${id}|${(cost * 100).toFixed(2)}`
      out.runs[key] = r
      console.log(`[${key}] 총 ${pc(r.total)} · 연 ${pc(r.cagr)} · MDD ${pc(r.mdd)} · 노출 ${pc(r.exposure)} · 청산 ${r.trades.n}(연 ${r.perYear.toFixed(0)}) 평균 ${pc(r.trades.mean)} 승률 ${pc(r.trades.win)} · 권리 ${r.jumps} · KOSPI ${pc(r.kospi)}`)
    }
  }
}
out.verdict = {}
for (const id of ['M1', 'M2', 'M3', 'M4']) {
  const cells = PERIODS.map((P) => ({ v: out.runs[`${P.tag}|${id}|0.35`], b: out.runs[`${P.tag}|M0|0.35`] }))
  const better = cells.every((c) => c.v.total > c.b.total)
  const pass = better && cells.every((c) => c.v.cagr > 0 && c.v.mdd >= c.b.mdd - 0.05 && c.v.trades.n >= 30)
  out.verdict[id] = pass ? 'PASS' : better ? 'RELATIVE' : 'NOT_REPRODUCED'
}
out.generatedAt = new Date().toISOString()
writeFileSync(join(OUT_DIR, outName), JSON.stringify(out, null, 2))
console.log('\n[판정]', JSON.stringify(out.verdict))
return out
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runAll((P) => loadPeriod({ rawDir: RAW_DIR, loadFrom: P.loadFrom, to: P.to }), 'dn-h5.json')
}
