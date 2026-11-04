#!/usr/bin/env node
/**
 * 후보 `DN` DN-1 H3 — 과매도 되돌림 (사전 고정 · 스펙 docs/WORK-2026-11-04-dn1-h3-reversion.md) (2026-11-04)
 *
 *     node scripts/analysis/dn-h3.mjs        # 호출 0 · → cache/l-backtest/dn-h3.json
 *
 * R0 = 운영 1단계(run) + rsi2 단독 · V1~V3 = 자체 선발(종목군 → rowFromCandles → matchesCandidate rsi2 → RSI2 오름차순 15건)
 * → planDay(운영) → ATR 손절·익절 없음 덮어쓰기 → 장후 종가 > 5일선 · 10일 → 익일 시가.
 * ⛔ 결과를 보고 임계·종목 수·보유일을 바꾸지 마라. 봉인 구간 미사용. 면책: 분석 도구이며 투자 자문이 아니다.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { cachePath } from '../../engine/paths.mjs'
import { floorToTick } from '../../engine/pricing.mjs'
import { matchesCandidate } from '../../engine/strategyRules.mjs'
import { PERIOD_PLAN } from '../fetch-candles.mjs'
import { rowFromCandles } from '../screen-candidates.mjs'
import { SETTINGS, STRATEGIES } from '../seed-strategies.mjs'
import { preparePeriod, simulate } from './dn-account-sim.mjs'
import { MAX_PRICE, MIN_PRICE, PER_MARKET_POOL, hasJump, indexIndicators, isProductLike, loadPeriod, regimeFor } from './l-backtest-run.mjs'
import { PERIODS } from './l-plan-replay.mjs'

const OUT_DIR = cachePath('l-backtest')
const RAW_DIR = join(OUT_DIR, 'raw')
const KEY = 'rsi2-pullback'
const LIMIT = 15
const LIQUID_N = 100
const HOLD_MAX = 10
const WANT = PERIOD_PLAN.D.want
const fin = (v) => typeof v === 'number' && Number.isFinite(v)

// rsi2 단독 설정 — R0: 출하 국면(SIDEWAYS·CORRECTION) · V: 세 국면(UPTREND 허용)
const settingsWith = (regs) => ({
  ...SETTINGS,
  uptrend_strategy_keys: regs.includes('UPTREND') ? [KEY] : [],
  sideways_strategy_keys: regs.includes('SIDEWAYS') ? [KEY] : [],
  correction_strategy_keys: regs.includes('CORRECTION') ? [KEY] : [],
  downtrend_strategy_keys: [],
})
const STRAT_V = { ...STRATEGIES, [KEY]: { ...STRATEGIES[KEY], allowed_regimes: ['UPTREND', 'SIDEWAYS', 'CORRECTION'] } }

/** 자체 선발 — 날짜 → { regime, series, top } (simulate 의 picksByDay 형식). */
function buildPicks(P, { universe, includeDown }) {
  const { tradingDays, series, byDay, idx } = loadPeriod({ rawDir: RAW_DIR, loadFrom: P.loadFrom, to: P.to })
  const picks = new Map()
  const st = {}
  for (let di = 1; di < tradingDays.length; di++) {
    const t = tradingDays[di]
    const y = tradingDays[di - 1]
    const ind = {}
    for (const m of ['KOSPI', 'KOSDAQ']) ind[m] = indexIndicators(idx[m].slice(0, di).map((x) => x.close))
    const r = regimeFor('default', ind, st)
    if (!r.ok) continue
    if ((P.from && t < P.from) || (P.to && t > P.to)) continue
    let regime = r.regime
    if (regime === 'DOWNTREND') {
      if (!includeDown) continue
      regime = 'CORRECTION' // V3 — 하락장 날은 CORRECTION 정원으로 취급(스펙)
    }
    const pool = []
    for (const m of ['KOSPI', 'KOSDAQ']) {
      const ok = byDay.get(y)[m].filter(([tk, name, , , , c, v]) => /^\d{6}$/.test(tk) && !isProductLike(name) && fin(c) && c >= MIN_PRICE && c <= MAX_PRICE && fin(v) && v > 0)
      let ranked
      if (universe === 'volume30') ranked = ok.sort((a, b) => b[6] - a[6]).slice(0, PER_MARKET_POOL)
      else {
        // 20일 평균 거래대금(종가×거래량 근사 · t-1 까지 20봉) 상위 N
        const avgVal = (tk) => {
          const s = series.get(tk)
          const yi = s?.at.get(y)
          if (yi === undefined || yi < 19) return -1
          let sum = 0
          for (let k = yi - 19; k <= yi; k++) sum += s.bars[k].close * s.bars[k].volume
          return sum / 20
        }
        ranked = ok.map((row) => [row, avgVal(row[0])]).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, LIQUID_N).map((x) => x[0])
      }
      for (const [tk, name, , , , c, v, val] of ranked) pool.push({ ticker: tk, name, market: m, price: c, volumeShares: v, tradeValueRaw: val })
    }
    const sig = []
    for (const c of pool) {
      const s = series.get(c.ticker)
      const yi = s?.at.get(y)
      if (yi === undefined) continue
      const candles = s.bars.slice(Math.max(0, yi + 1 - WANT), yi + 1)
      if (candles.length < 201 || hasJump(candles)) continue
      const row = rowFromCandles(c, candles)
      if (row && matchesCandidate(row, KEY)) sig.push(row)
    }
    sig.sort((a, b) => a.indicators.rsi2 - b.indicators.rsi2)
    if (sig.length) picks.set(t, { regime, series, top: sig.slice(0, LIMIT) })
  }
  return { tradingDays, idx, picksByDay: picks }
}

/** 손절 2×ATR20 · 익절 지정가 없음(무한대) — 기준가·ATR 을 모르면 버린다. */
function reversionExit(c) {
  const ref = c.entry?.splits?.[0]?.price
  const a = c._ind?.atr20
  if (!(ref > 0) || !(a > 0)) return null
  const stop = floorToTick(ref - 2 * a, c.market)
  if (!(stop > 0) || stop >= ref) return null
  return { ...c, stopLoss: { ...c.stopLoss, price: stop }, takeProfit: [{ ...c.takeProfit[0], price: Infinity }, { ...c.takeProfit[1], price: Infinity }] }
}
/** 장후: 종가 > 5일선(t 포함) → 신호 청산 · 보유 10거래일 → 시간 청산(둘 다 익일 시가). */
function reversionEod(p, i) {
  const b = p.s.bars
  if (i >= 4) {
    let sum = 0
    for (let k = i - 4; k <= i; k++) sum += b[k].close
    if (b[i].close > sum / 5) return 'SIGNAL_EXIT'
  }
  return p.holdingDays + 1 >= HOLD_MAX ? 'TIME_EXIT' : null
}

const VARIANTS = [
  { id: 'R0', kind: 'ops' },
  { id: 'V1', kind: 'self', universe: 'volume30', includeDown: false },
  { id: 'V2', kind: 'self', universe: 'liquid100', includeDown: false },
  { id: 'V3', kind: 'self', universe: 'liquid100', includeDown: true },
]
const pc = (v) => (fin(v) ? `${(v * 100).toFixed(2)}%` : '-')
const out = { generatedAt: null, runs: {}, picks: {} }
for (const P of PERIODS) {
  for (const V of VARIANTS) {
    const t0 = Date.now()
    let prep
    let settings
    let strategies
    let modeExtra
    if (V.kind === 'ops') {
      settings = settingsWith(['SIDEWAYS', 'CORRECTION'])
      strategies = STRATEGIES
      prep = await preparePeriod(P, { settings, strategies })
      modeExtra = { stale: true, rollover: true }
    } else {
      settings = settingsWith(['UPTREND', 'SIDEWAYS', 'CORRECTION'])
      strategies = STRAT_V
      prep = { ...buildPicks(P, V), from: P.from, to: P.to }
      modeExtra = { stale: false, rollover: false, exitTransform: reversionExit, eodRule: reversionEod }
    }
    out.picks[`${P.tag}|${V.id}`] = { days: prep.picksByDay.size, avgTop: [...prep.picksByDay.values()].reduce((a, x) => a + x.top.length, 0) / Math.max(1, prep.picksByDay.size) }
    for (const day0Close of [false, true]) {
      for (const cost of [0.0025, 0.0035]) {
        const r = await simulate({ ...prep, settings, strategies, mode: { ...modeExtra, day0Close, cost } })
        const id = `${P.tag}|${V.id}|${day0Close ? '낙관' : '보수'}|${(cost * 100).toFixed(2)}`
        out.runs[id] = r
        console.log(`[${id}] 총 ${pc(r.total)} · 연 ${pc(r.cagr)} · MDD ${pc(r.mdd)} · 노출 ${pc(r.exposure)} · 거래 ${r.trades.n} 평균 ${pc(r.trades.mean)} 승률 ${pc(r.trades.win)} t=${r.trades.t?.toFixed(2)} · ${JSON.stringify(r.byExit)}`)
      }
    }
    console.log(`  (${P.tag} ${V.id} 신호일 ${out.picks[`${P.tag}|${V.id}`].days} · 하루 평균 후보 ${out.picks[`${P.tag}|${V.id}`].avgTop.toFixed(1)} · ${((Date.now() - t0) / 1000).toFixed(0)}초)`)
  }
}

// 판정 — PASS·RELATIVE 의 비교 기준은 출하 기본 기준선 B(DN-0a · cache/l-backtest/dn-account.json)
let B = null
try {
  B = JSON.parse(readFileSync(join(OUT_DIR, 'dn-account.json'), 'utf8')).runs
} catch {
  B = null
}
out.verdict = {}
for (const V of VARIANTS.filter((v) => v.id !== 'R0')) {
  const cells = PERIODS.flatMap((P) => ['보수', '낙관'].map((a) => ({ v: out.runs[`${P.tag}|${V.id}|${a}|0.35`], b: B?.[`${P.tag}|${a}|0.35`] })))
  const nOk = cells.every((c) => c.v.trades.n >= 100)
  const tradePlus = nOk && cells.every((c) => c.v.trades.mean > 0)
  const haveB = cells.every((c) => c.b)
  const better = haveB && cells.every((c) => c.v.total > c.b.total)
  const pass = nOk && better && cells.every((c) => c.v.cagr > 0 && c.v.mdd >= c.b.mdd)
  const rel = better && cells.every((c) => c.v.mdd >= c.b.mdd - 0.05)
  out.verdict[V.id] = { tradePlus, verdict: !haveB ? 'NO_BASELINE' : pass ? 'PASS' : rel ? 'RELATIVE' : 'NOT_REPRODUCED' }
}
out.generatedAt = new Date().toISOString()
writeFileSync(join(OUT_DIR, 'dn-h3.json'), JSON.stringify(out, null, 2))
console.log('\n[판정]', JSON.stringify(out.verdict))
