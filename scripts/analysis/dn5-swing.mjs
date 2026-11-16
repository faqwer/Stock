#!/usr/bin/env node
/**
 * 후보 `DN` DN-5 — 단기 매매 몫의 새 스윙 가설 (사전 고정 · 스펙 docs/WORK-2026-11-08-dn5-swing-hypotheses.md)
 *
 *     node --max-old-space-size=8192 scripts/analysis/dn5-swing.mjs --master <kospi_code.mst>     # 호출 0 · → <backtest-data>/dn5-swing.json
 *     node scripts/analysis/dn5-swing.mjs --selftest                                              # 체결 규칙 단위 점검(결과 열람 전)
 *
 * 계좌 단위 시뮬레이터 — 신호 t 종가 · 체결 t+1 시가 · 정수 주식 · 동시 보유 ≤ 5 · 종목당 기준자산 15% ·
 * 손절은 일봉 보수 가정(시가 ≤ 손절 → 시가 · 저가 ≤ 손절 → 손절가) · DOWNTREND 날 신규 진입 0(운영 regimeFor).
 * ⛔ 결과를 보고 창·배수·종목 수·청산을 바꾸지 마라(변형 추가 = 예산 변경 = 사용자 판정). 봉인 평가 구간(2011~15) 미사용.
 * ⛔ test-gate 미등록 · state/ 무접촉 · 원천 커밋 금지(KRX 약관 §11②). 면책: 분석 도구이며 투자 자문이 아니다.
 */

import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { atr, rsi } from '../../engine/indicators.mjs'
import { BT_DIR } from './bt-paths.mjs'
import { simulate as simulateC2 } from './dn-h6.mjs'
import { loadExt } from './dn-h5b.mjs'
import { PERIODS } from './dn-h5.mjs'
import { MIN_PRICE, indexIndicators, isProductLike, regimeFor } from './l-backtest-run.mjs'

const START = 100_000_000
const MAX_POS = 5
const SIZE = 0.15
const fin = (v) => typeof v === 'number' && Number.isFinite(v)

export const VARIANTS = {
  S1a: { kind: 'S1', win: 63, sma50: false, stopK: 2 },
  S1b: { kind: 'S1', win: 126, sma50: false, stopK: 2 },
  S1c: { kind: 'S1', win: 63, sma50: true, stopK: 2 },
  S2a: { kind: 'S2', top: 100, stopK: 2.5, maxHold: 10 },
  S2b: { kind: 'S2', top: 50, stopK: 2.5, maxHold: 10 },
  S3a: { kind: 'S3', exit: 'low20', stopK: 2, maxHold: 60 },
  S3b: { kind: 'S3', exit: 'chandelier', stopK: 2, maxHold: 60 },
  S3c: { kind: 'S3c', top: 5, stopK: 2 },
}

// ── 체결 규칙(순수) ─────────────────────────────────────────────────────────

/** 손절 체결가 — 시가 ≤ 손절 → 시가 · 저가 ≤ 손절 → 손절가 · 아니면 null. */
export function stopFill(bar, stop) {
  if (!fin(stop) || !bar) return null
  if (fin(bar.open) && bar.open > 0 && bar.open <= stop) return bar.open
  if (fin(bar.low) && bar.low <= stop) return stop
  return null
}

/** 정수 주식 수량 — 기준자산 × 비중 ÷ 시가(내림) · 비용 포함 현금 초과면 0. */
export function sizeOrder(baseEquity, open, cash, cost) {
  if (!(open > 0) || !(baseEquity > 0)) return 0
  const qty = Math.floor((baseEquity * SIZE) / open)
  if (qty < 1) return 0
  return qty * open * (1 + cost / 2) <= cash ? qty : 0
}

/** 주(월~일) 키 — UTC 날짜 기준 그 주 월요일. */
const weekKey = (ymd) => {
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)))
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10)
}

// ── 업종 원천 ───────────────────────────────────────────────────────────────

/** KIS KOSPI 마스터 → ticker → 업종 코드(중분류 우선 · 규칙 원천 `scripts/sectorCode.mjs` 1벌 — ⛔ sector-map.mjs import 금지 · G-DK8). */
export async function loadSectors(path) {
  const { MASTER_PART2_LEN, unzipFirstEntry } = await import('../core-monthly.mjs')
  const { masterSectorMap } = await import('../sectorCode.mjs')
  const raw = readFileSync(path)
  // `.mst` 원본 또는 core-monthly 가 받아 두는 `cache/master/kospi_code.mst.zip`(읽기만)
  const text = new TextDecoder('euc-kr').decode(/\.zip$/i.test(path) ? unzipFirstEntry(raw) : raw)
  // 판독 본문은 DN-8 이 `scripts/sectorCode.mjs::masterSectorMap` 으로 옮겼다(운영 `LEAD_ON` 과 같은 1벌).
  return masterSectorMap(text, MASTER_PART2_LEN)
}

// ── 시뮬레이터 ──────────────────────────────────────────────────────────────

/** 그날 시가총액 상위 n(시장 합산) — 이름 필터 · 원가격 ≥ 3,000 · 거래량 > 0(H5b 와 같은 필터). DN-6 공유. */
export function topByMcap(day, markets, n) {
  const rows = []
  for (const m of markets) {
    for (const r of day[m]) {
      const [tk, name, , , , c, v, , mc] = r
      if (/^\d{6}$/.test(tk) && !isProductLike(name) && fin(c) && c >= MIN_PRICE && fin(v) && v > 0 && fin(mc) && mc > 0) rows.push(r)
    }
  }
  return rows.sort((a, b) => b[8] - a[8]).slice(0, n).map((r) => ({ tk: r[0], mcap: r[8] }))
}

/** S1 업종 일간 수익률 — t → Map(sector → r) · 그날 종목군 = 전일 KOSPI 시총 상위 200 · 전일 시총 가중 (DN-6 LEAD_ON 공유). */
export function sectorReturns(d, sectors) {
  const { tradingDays, series, byDay } = d
  const barOf = (s, t) => {
    const i = s?.at.get(t)
    return i === undefined ? null : s.bars[i]
  }
  const secRet = new Map()
  for (let di = 1; di < tradingDays.length; di++) {
    const t = tradingDays[di]
    const y = tradingDays[di - 1]
    const acc = new Map()
    for (const { tk, mcap } of topByMcap(byDay.get(y), ['KOSPI'], 200)) {
      const sec = sectors.get(tk)
      if (!sec) continue
      const s = series.get(tk)
      const b = barOf(s, t)
      const p = barOf(s, y)
      if (!b || !p || !(p.close > 0)) continue
      const a = acc.get(sec) ?? { w: 0, wr: 0 }
      a.w += mcap
      a.wr += mcap * (b.close / p.close - 1)
      acc.set(sec, a)
    }
    secRet.set(t, new Map([...acc].map(([k, a]) => [k, a.wr / a.w])))
  }
  return secRet
}

/** 종목군 → 업종별 구성 종목 (DN-6 공유). */
export function sectorMembers(U, sectors) {
  const members = new Map()
  for (const x of U) members.set(sectors.get(x.tk), [...(members.get(sectors.get(x.tk)) ?? []), x.tk])
  return members
}

/** 업종 강도 — 구성 3종목 이상 · `win` 거래일 수익률 연결 수준(lvl) · 창이 다 차지 않은 업종 제외 · 정렬 안 함 (DN-6 공유). */
export function sectorStrength(secRet, members, tradingDays, di, win) {
  const strength = []
  for (const [sec, tks] of members) {
    if (tks.length < 3) continue
    let lvl = 1
    let n = 0
    for (let k = di; k > di - win && k >= 1; k--) {
      const r = secRet.get(tradingDays[k])?.get(sec)
      if (fin(r)) lvl *= 1 + r
      n++
    }
    if (n === win) strength.push({ sec, lvl })
  }
  return strength
}

/**
 * `ext`(DN-6 · 생략 시 DN-5 동작 그대로):
 *   `leadOn: Map<t, boolean>` — t 종가 판정 · `true` 가 아닌 날은 신규 진입 0(보유·청산 불변)
 *   `signals: Map<t, ticker[]>` — `V.kind === 'P'` 의 t 종가 신호(체결 t+1 시가) · 종목군 = t 시총 상위 200 · 시총 큰 순
 */
export function simulate(d, P, V, cost, sectors = null, ext = {}) {
  const { tradingDays, series, byDay, idx } = d
  const regimeAt = new Map()
  const st = {}
  for (let di = 1; di < tradingDays.length; di++) {
    const ind = {}
    for (const m of ['KOSPI', 'KOSDAQ']) ind[m] = indexIndicators(idx[m].slice(0, di).map((x) => x.close))
    const r = regimeFor('default', ind, st)
    regimeAt.set(tradingDays[di], r.ok ? r.regime : null)
  }
  const barOf = (s, t) => {
    const i = s?.at.get(t)
    return i === undefined ? null : s.bars[i]
  }
  const hist = (s, t, k) => {
    const i = s?.at.get(t)
    return i === undefined ? null : s.bars.slice(Math.max(0, i - k + 1), i + 1)
  }
  const closesOf = (bars) => bars.map((b) => b.close)
  const smaAt = (s, t, p) => {
    const h = hist(s, t, p)
    return h && h.length === p ? h.reduce((a, b) => a + b.close, 0) / p : null
  }
  const atrAt = (s, t) => atr(hist(s, t, 21), 20)

  // S1 — 업종 일간 수익률(그날 종목군 = 전일 KOSPI 시총 상위 200 · 전일 시총 가중) 연결
  const secRet = V.kind === 'S1' ? sectorReturns(d, sectors) : new Map() // t → Map(sector → r)

  let cash = START
  const pos = new Map() // tk → { s, qty, basis, stop, entryDi, hiClose, sector }
  const pendingSell = new Set()
  let pendingBuy = [] // { tk, s, atr, sector }
  const trades = []
  const list = ext.tradeList ? [] : null // DX 분해(--breakdown) 전용 — 지정 없으면 null · 반환값에 싣지 않는다(기존 출력 불변)
  const why = new Map() // tk → 시가 매도 사유(list 전용)
  const curve = []
  let traded = 0
  let forced = 0
  let expoSum = 0
  let eqPrev = START
  const sell = (tk, px, di, reason) => {
    const p = pos.get(tk)
    const proceeds = p.qty * px * (1 - cost / 2)
    cash += proceeds
    traded += p.qty * px
    trades.push({ ret: proceeds / p.basis - 1, days: di - p.entryDi })
    if (list) list.push({ tk, entry: tradingDays[p.entryDi], exit: tradingDays[di], regime: regimeAt.get(tradingDays[p.entryDi]) ?? null, reason, ret: proceeds / p.basis - 1, days: di - p.entryDi, basis: p.basis })
    why.delete(tk)
    pos.delete(tk)
    pendingSell.delete(tk)
  }
  const days = tradingDays.map((t, di) => ({ t, di })).filter(({ t, di }) => di >= 1 && t >= P.from && (!P.to || t <= P.to))
  for (const { t, di } of days) {
    // ① 매도(시가)
    for (const tk of [...pendingSell]) {
      const b = barOf(pos.get(tk).s, t)
      if (b && fin(b.open) && b.open > 0) sell(tk, b.open, di, why.get(tk) ?? 'OPEN')
    }
    // ② 매수(시가 · 정수 주식 · 기준자산 = 어제 종가 평가액)
    const deferred = []
    for (const c of pendingBuy) {
      if (pos.has(c.tk)) continue
      if (pos.size >= MAX_POS) break
      const b = barOf(c.s, t)
      if (!b || !fin(b.open) || !(b.open > 0)) {
        deferred.push(c)
        continue
      }
      const qty = sizeOrder(eqPrev, b.open, cash, cost)
      if (!qty) continue
      const basis = qty * b.open * (1 + cost / 2)
      cash -= basis
      traded += qty * b.open
      pos.set(c.tk, { s: c.s, qty, basis, stop: fin(c.atr) ? b.open - V.stopK * c.atr : null, entryDi: di, hiClose: b.open, sector: c.sector })
    }
    pendingBuy = deferred
    // ③ 손절(보유 전체)
    for (const [tk, p] of [...pos]) {
      const px = stopFill(barOf(p.s, t), p.stop)
      if (px !== null) sell(tk, px, di, 'STOP')
    }
    // 상장폐지 등 — 시세가 끊긴 보유는 마지막 종가로 청산
    for (const [tk, p] of [...pos]) {
      if (!barOf(p.s, t) && p.s.bars.at(-1).date < t) {
        forced++
        sell(tk, p.s.bars.at(-1).close, di, 'FORCED')
      }
    }
    // ④ 종가 — 청산·진입 신호
    const nextT = tradingDays[di + 1] ?? null
    const entryOk = nextT !== null && regimeAt.get(nextT) && regimeAt.get(nextT) !== 'DOWNTREND' && (!ext.leadOn || ext.leadOn.get(t) === true)
    const weekly = nextT !== null && weekKey(nextT) !== weekKey(t)
    for (const [tk, p] of pos) {
      const b = barOf(p.s, t)
      if (!b) continue
      p.hiClose = Math.max(p.hiClose, b.close)
      if (V.exit === 'chandelier') {
        const a = atrAt(p.s, t)
        if (fin(a)) p.stop = Math.max(p.stop ?? -Infinity, p.hiClose - 3 * a)
      }
      if (V.maxHold && di - p.entryDi + 1 >= V.maxHold) {
        pendingSell.add(tk)
        if (!why.has(tk)) why.set(tk, 'MAX_HOLD')
      }
      if (V.kind === 'S2') {
        const m5 = smaAt(p.s, t, 5)
        if (fin(m5) && b.close > m5) pendingSell.add(tk)
      }
      if (V.exit === 'low20') {
        const h = hist(p.s, t, 21)
        if (h && h.length === 21 && b.close < Math.min(...h.slice(0, 20).map((x) => x.low))) pendingSell.add(tk)
      }
    }
    const cands = []
    if (V.kind === 'S2') {
      if (entryOk) {
        for (const { tk } of topByMcap(byDay.get(t), ['KOSPI', 'KOSDAQ'], V.top)) {
          const s = series.get(tk)
          const h = hist(s, t, 40)
          const m200 = smaAt(s, t, 200)
          if (!h || h.length < 40 || !fin(m200)) continue
          const r2 = rsi(closesOf(h), 2)
          if (fin(r2) && r2 < 5 && h.at(-1).close > m200) cands.push({ tk, s, atr: atrAt(s, t) })
        }
      }
    } else if (V.kind === 'S3') {
      if (entryOk) {
        for (const { tk } of topByMcap(byDay.get(t), ['KOSPI', 'KOSDAQ'], 200)) {
          const s = series.get(tk)
          const h = hist(s, t, 253)
          if (!h || h.length < 253) continue
          if (h.at(-1).close > Math.max(...h.slice(0, 252).map((x) => x.close))) cands.push({ tk, s, atr: atrAt(s, t) })
        }
      }
    } else if (V.kind === 'S3c' && weekly) {
      const ranked = []
      for (const { tk } of topByMcap(byDay.get(t), ['KOSPI', 'KOSDAQ'], 200)) {
        const s = series.get(tk)
        const h = hist(s, t, 252)
        if (!h || h.length < 252) continue
        ranked.push({ tk, s, ratio: h.at(-1).close / Math.max(...h.map((x) => x.close)) })
      }
      ranked.sort((a, b) => b.ratio - a.ratio || (a.tk < b.tk ? -1 : 1))
      const top = ranked.slice(0, V.top)
      const keep = new Set(top.map((x) => x.tk))
      for (const tk of pos.keys()) if (!keep.has(tk)) pendingSell.add(tk)
      if (entryOk) for (const x of top) if (!pos.has(x.tk)) cands.push({ tk: x.tk, s: x.s, atr: atrAt(x.s, t) })
    } else if (V.kind === 'P') {
      const sig = entryOk ? ext.signals?.get(t) : null
      if (sig?.length) {
        const want = new Set(sig)
        for (const { tk } of topByMcap(byDay.get(t), ['KOSPI', 'KOSDAQ'], 200)) {
          if (!want.has(tk)) continue
          const s = series.get(tk)
          cands.push({ tk, s, atr: atrAt(s, t) })
        }
      }
    } else if (V.kind === 'S1' && weekly) {
      const U = topByMcap(byDay.get(t), ['KOSPI'], 200).filter((x) => sectors.has(x.tk))
      const members = sectorMembers(U, sectors)
      const strength = sectorStrength(secRet, members, tradingDays, di, V.win)
      strength.sort((a, b) => b.lvl - a.lvl || (a.sec < b.sec ? -1 : 1))
      const topSec = strength.slice(0, 3).map((x) => x.sec)
      for (const [tk, p] of pos) if (!topSec.includes(p.sector)) pendingSell.add(tk)
      if (entryOk) {
        for (const sec of topSec) {
          if ([...pos.values()].some((p) => p.sector === sec)) continue
          let best = null
          for (const tk of members.get(sec)) {
            const s = series.get(tk)
            const h = hist(s, t, V.win + 1)
            if (!h || h.length < V.win + 1) continue
            if (V.sma50) {
              const m50 = smaAt(s, t, 50)
              if (!fin(m50) || !(h.at(-1).close > m50)) continue
            }
            const r = h.at(-1).close / h[0].close - 1
            if (!best || r > best.r) best = { tk, s, r }
          }
          if (best) cands.push({ tk: best.tk, s: best.s, atr: atrAt(best.s, t), sector: sec })
        }
      }
    }
    // 진입 후보 — S1·S3c 는 순위 순 그대로 · 그 밖은 시총 큰 순(topByMcap 순서)
    pendingBuy = [...pendingBuy, ...cands.filter((c) => !pos.has(c.tk) && !pendingSell.has(c.tk))]
    // 평가액
    let inv = 0
    for (const p of pos.values()) {
      const b = barOf(p.s, t)
      inv += p.qty * (b ? b.close : p.s.bars.filter((x) => x.date <= t).at(-1)?.close ?? 0)
    }
    eqPrev = cash + inv
    expoSum += inv / eqPrev
    curve.push({ t, eq: eqPrev })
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
  const n = trades.length
  return {
    days: curve.length, total: end / START - 1, cagr: (end / START) ** (1 / years) - 1, mdd: mddOf(curve.map((c) => c.eq)),
    exposure: expoSum / curve.length, turnover: traded / ((START + end) / 2) / years,
    trades: { n, mean: n ? trades.reduce((a, x) => a + x.ret, 0) / n : null, win: n ? trades.filter((x) => x.ret > 0).length / n : null, avgDays: n ? trades.reduce((a, x) => a + x.days, 0) / n : null },
    forced,
    curve,
    ...(list ? { list, open: [...pos].map(([tk, p]) => ({ tk, entry: tradingDays[p.entryDi], regime: regimeAt.get(tradingDays[p.entryDi]) ?? null })) } : {}),
  }
}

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

function selftest() {
  // 손절: 갭 하락(시가 ≤ 손절) → 시가 · 장중 이탈 → 손절가 · 미달 → null · 손절 없음 → null
  assert.equal(stopFill({ open: 90, low: 85 }, 95), 90)
  assert.equal(stopFill({ open: 100, low: 94 }, 95), 95)
  assert.equal(stopFill({ open: 100, low: 96 }, 95), null)
  assert.equal(stopFill({ open: 100, low: 50 }, null), null)
  // 수량: 1억 × 15% ÷ 70,000 = 214주 · 현금 부족 → 0 · 1주 미만 → 0
  assert.equal(sizeOrder(100_000_000, 70_000, 100_000_000, 0.0035), 214)
  assert.equal(sizeOrder(100_000_000, 70_000, 10_000_000, 0.0035), 0)
  assert.equal(sizeOrder(100_000, 70_000, 100_000, 0.0035), 0)
  // 주 경계: 금(2026-11-06) → 월(2026-11-09) 는 다른 주 · 월~금 같은 주
  assert.notEqual(weekKey('20261106'), weekKey('20261109'))
  assert.equal(weekKey('20261109'), weekKey('20261113'))
  console.log('[selftest] 체결·수량·주 경계 규칙 통과')
}

async function main() {
  const args = process.argv.slice(2)
  if (args.includes('--selftest')) return selftest()
  const mi = args.indexOf('--master')
  if (mi < 0 || !args[mi + 1]) throw new Error('--master <kospi_code.mst> 가 필요하다(S1 업종 원천)')
  selftest()
  const sectors = await loadSectors(args[mi + 1])
  console.log(`[업종] 마스터 ${sectors.size}종목`)
  const pc = (v) => (fin(v) ? `${(v * 100).toFixed(2)}%` : '-')
  const B = JSON.parse(readFileSync(join(BT_DIR, 'dn-account.json'), 'utf8')).runs
  const out = { generatedAt: null, runs: {} }
  for (const P of PERIODS) {
    const d = loadExt(P)
    const c2 = simulateC2(d, P, { n: 30, mode: 'full' }, 0.0035).curve
    for (const [id, V] of Object.entries(VARIANTS)) {
      for (const cost of [0.0025, 0.0035]) {
        const { curve, ...r } = simulate(d, P, V, cost, sectors)
        if (cost === 0.0035) r.corrC2 = corr(curve, c2)
        const key = `${P.tag}|${id}|${(cost * 100).toFixed(2)}`
        out.runs[key] = r
        console.log(`[${key}] 총 ${pc(r.total)} · 연 ${pc(r.cagr)} · MDD ${pc(r.mdd)} · n ${r.trades.n} · 거래당 ${pc(r.trades.mean)} · 승률 ${pc(r.trades.win)} · 보유 ${r.trades.avgDays?.toFixed(1)}일 · 노출 ${pc(r.exposure)} · 회전 ${r.turnover.toFixed(1)}/년 · 강제청산 ${r.forced}${r.corrC2 !== undefined ? ` · C2 상관 ${r.corrC2?.toFixed(2)}` : ''} · B ${pc(B[`${P.tag}|보수|0.35`].total)}`)
      }
    }
  }
  out.verdict = {}
  for (const id of Object.keys(VARIANTS)) {
    const cells = PERIODS.map((P) => ({ v: out.runs[`${P.tag}|${id}|0.35`], b: B[`${P.tag}|보수|0.35`] }))
    out.verdict[id] = cells.every((c) => c.v.cagr > 0 && c.v.total > c.b.total && c.v.mdd >= c.b.mdd && c.v.trades.n >= 100) ? 'PASS' : 'NOT_REPRODUCED'
  }
  out.generatedAt = new Date().toISOString()
  writeFileSync(join(BT_DIR, 'dn5-swing.json'), JSON.stringify(out, null, 2))
  console.log('\n[판정]', JSON.stringify(out.verdict))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
