#!/usr/bin/env node
/**
 * 후보 `L` 4회차 — 2단계 계획·진입·청산을 일봉으로 재현 (사전 고정 · 두 기간) (2026-11-03)
 *
 *     node scripts/analysis/l-plan-replay.mjs        # 호출 0 · 캐시(cache/l-backtest/raw)만
 *
 * 1단계 선발은 `l-backtest-run.mjs::run` 의 `onDay`(같은 선발). 2단계는 **운영 함수를 그대로** 부른다:
 *   `fillSatellites`(정원·배정 · 보유 0 가정) → `resolveEntryRef`(LW = t 시가 기준) → `planCandidate`(전략 파라미터)
 *   → `applyDerivedLines` → `quoteLineViolations` → `resolveIntradayTrigger`. 09:03 시세 = t 시가로 근사.
 * 데몬 진입·청산은 일봉 규칙(스펙 §8.1)으로 근사한다 — 운영 코드가 아니라 근사다(분봉 없음).
 * ⛔ 결과를 보고 규칙을 바꾸지 마라(사전 고정 · 스펙 §8). 계약은 l-backtest.mjs 와 같다.
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { cachePath } from '../../engine/paths.mjs'
import { resolveIntradayTrigger } from '../../engine/intradayTrigger.mjs'
import { resolveActiveStrategies, strategyToParams } from '../../engine/state.mjs'
import { strategyRules } from '../../engine/strategyRules.mjs'
import { applyDerivedLines, fillSatellites, planCandidate, quoteLineViolations, resolveEntryRef } from '../build-plan.mjs'
import { SETTINGS, STRATEGIES } from '../seed-strategies.mjs'
import { run } from './l-backtest-run.mjs'

const OUT_DIR = cachePath('l-backtest')
const RAW_DIR = join(OUT_DIR, 'raw')
const PERIODS = [
  { tag: 'p2016', loadFrom: '20150101', from: '20160101', to: '20191231' },
  { tag: 'p2023', loadFrom: '20231101', from: null, to: null },
  // 5회차(스펙 §9 · 사전 고정) — turtle 단독 재현 기간. 원천은 2019 예열 + 2023-11 성과 창까지 이어진다
  { tag: 'p2020', loadFrom: '20190101', from: '20200101', to: '20231031' },
]
const WIN = 10 // 보유 창(거래일) — 끝나면 종가 청산(운영 rollover·STALE 규칙 미재현)
const JUMP = 0.31
const COST = 0.0025
const BASE_EQUITY = 1e10 // 예산 게이트를 끄는 값(1주 불가 제외 없음)
// 사후 민감도(판정에 쓰지 않는다 · 스펙 §8.4): --day0-close 면 진입 봉의 손절을 저가 대신 종가로 판정(돌파 전 저가 제외)
const DAY0_CLOSE = process.argv.includes('--day0-close')
const fin = (v) => typeof v === 'number' && Number.isFinite(v)

/** 진입 체결 근사(§8.1) — 체결가는 언제나 계획 지정가(splits[0].price · 보수: 더 싼 체결 가정 없음).
 *  LIMIT_ON_DIP: t 중 [minPrice, ref] 구간을 지났다 = 저가 ≤ ref 이고 고가 ≥ minPrice.
 *  BREAKOUT: 유효 트리거에 닿았고(고가 ≥ trig) 지정가까지 내려왔다(저가 ≤ ref) — trig = ref 면 '닿음' 하나다. */
export function fillOf(c, bar, trig) {
  const e = c.entry
  const ref = e.splits[0].price
  if (e.mode === 'LIMIT_ON_DIP') return bar.low <= ref && bar.high >= e.minPrice ? ref : null
  const t = fin(trig) ? trig : e.triggerPrice
  return bar.high >= t && bar.low <= ref ? ref : null
}

/** 청산 근사(§8.1) — 손절 우선 · tp1 50% → 트레일링 · tp2 50% · LW(maxHoldingDays 1) 익일 시가 · 창 끝 종가. */
function exitOf(c, bars, fill, key, day0Close = DAY0_CLOSE) {
  const S = c.stopLoss.price
  const T1 = c.takeProfit[0].price
  const T2 = c.takeProfit[1].price
  const trail = c.trailingStop.trailPct / 100
  const maxHold = strategyRules[key]?.maxHoldingDays ?? null
  let left = 1
  let pnl = 0
  let peak = null // tp1 이후 최고가(전 봉까지)
  const sell = (frac, px) => {
    pnl += frac * (px / fill - 1)
    left -= frac
  }
  for (let i = 0; i < bars.length && left > 1e-9; i++) {
    const b = bars[i]
    if (maxHold !== null && i >= maxHold) { sell(left, b.open); break } // 익일 시가 청산(eodExit NEXT_OPEN)
    const level = peak === null ? S : Math.max(S, peak * (1 - trail))
    if (i > 0 && b.open <= level) { sell(left, b.open); break }
    if ((i === 0 && day0Close ? b.close : b.low) <= level) { sell(left, i === 0 && day0Close ? b.close : level); break } // 같은 봉 = 손절 먼저(보수)
    if (peak === null && b.high >= T1) { sell(0.5, i > 0 ? Math.max(b.open, T1) : T1); peak = T1 }
    if (peak !== null && b.high >= T2) { sell(left, i > 0 ? Math.max(b.open, T2) : T2); break }
    if (peak !== null) peak = Math.max(peak, b.high)
  }
  if (left > 1e-9) sell(left, bars[bars.length - 1].close)
  return pnl
}

/**
 * 하루치 2단계 계획(운영 함수 그대로 · §8.1) — 4회차·6회차·DN-0a 계좌 시뮬레이터가 공유한다(사본 0).
 * heldByKey(전략별 보유 수)·slots(빈 슬롯)·exclude(보유 티커)·baseEquity 는 계좌 시뮬레이터만 넘긴다 —
 * 기본값이 4회차 그대로(보유 0 · 국면 상한 전체 · 예산 게이트 끔)다.
 */
export async function planDay({ t, regime, series, top, settings = SETTINGS, strategies = STRATEGIES, heldByKey = new Map(), slots = null, exclude = null, baseEquity = BASE_EQUITY }) {
  const resolved = resolveActiveStrategies({ regime }, settings, strategies)
  const act = resolved.list
  // DOWNTREND 상한은 settings 가 아니라 상수(`DOWNTREND_MAX_POSITIONS` · resolveActiveStrategies 가 낸다)
  const cap = regime === 'DOWNTREND' ? resolved.regimeMaxPositions : settings[`${regime.toLowerCase()}_max_positions`]
  const skipped = []
  const reasons = {}
  const inputs = top.filter((c) => !exclude?.has(c.ticker)).map((c) => ({ ...c }))
  const planned = await fillSatellites(inputs, act, regime, skipped, reasons, heldByKey, slots ?? cap, async (c) => {
    const s = series.get(c.ticker)
    const ti = s?.at.get(t)
    if (ti === undefined || ti < 1) return null
    const bar = s.bars[ti]
    if (!fin(bar.open) || bar.open <= 0) return null
    const q = { price: bar.open, open: bar.open }
    const { entryMode, ref } = resolveEntryRef(c.strategyKey, c.indicators, q.price, c.market, q.open)
    if (ref === null) return null
    const r = planCandidate({ ticker: c.ticker, name: c.name, market: c.market, ref, params: strategyToParams(strategies[c.strategyKey]), baseEquityKRW: baseEquity, regime, strategyKey: c.strategyKey, entryMode })
    if (!r.ok) return null
    const dl = applyDerivedLines(r.candidate, c.indicators, c.strategyKey, c.market, q.price)
    if (quoteLineViolations(dl.candidate, q.price).length) return null
    const trig = resolveIntradayTrigger({ ...dl.candidate, indicators: c.indicators }, q, c.strategyKey)
    if (trig.skip) return null
    return { ...dl.candidate, _ti: ti, _series: s, _trig: trig.triggerPrice, _ind: c.indicators }
  })
  return { planned, reasons, cap }
}

// settings·strategies — 6회차 매트릭스가 조합 하나만 켠 사본을 넘긴다(기본 = 출하 기본 · 1~5회차 그대로).
// 거래마다 r(진입 봉 저가 = 보수) 과 rc(진입 봉 종가 = 낙관) 을 함께 남긴다 — 한 번 돌아 두 가정을 다 얻는다.
export async function evalPeriod(P, { settings = SETTINGS, strategies = STRATEGIES } = {}) {
  const trades = []
  const funnel = { days: 0, picks: 0, planned: 0, skipped: {}, filled: 0 }
  const pending = []
  await run({
    rawDir: RAW_DIR, outDir: OUT_DIR, from: P.from, to: P.to, loadFrom: P.loadFrom, H: 5, tag: `pr-${P.tag}`, quiet: true, settings, strategies,
    onDay: ({ t, regime, series, top, activeKeys }) => {
      if (!activeKeys?.length) return
      funnel.days++
      pending.push({ t, regime, series, top })
    },
  })
  for (const { t, regime, series, top } of pending) {
    funnel.picks += top.length
    const { planned, reasons } = await planDay({ t, regime, series, top, settings, strategies })
    for (const [k, v] of Object.entries(reasons)) funnel.skipped[k] = (funnel.skipped[k] ?? 0) + (v?.count ?? v ?? 0)
    funnel.planned += planned.length
    for (const c of planned) {
      const b = c._series.bars
      const span = b.slice(c._ti - 1, c._ti + WIN)
      if (span.length < WIN + 1 || span.some((x, i) => i > 0 && Math.abs(x.close / span[i - 1].close - 1) > JUMP)) continue
      const fill = fillOf(c, b[c._ti], c._trig)
      if (fill === null) continue
      funnel.filled++
      const fwd = b.slice(c._ti, c._ti + WIN)
      trades.push({ day: t, regime, key: c.strategyKey, r: exitOf(c, fwd, fill, c.strategyKey), rc: exitOf(c, fwd, fill, c.strategyKey, true) })
    }
  }
  return { trades, funnel }
}

export const stat = (rs) => {
  const n = rs.length
  if (!n) return { n }
  const m = rs.reduce((a, b) => a + b, 0) / n
  const sd = n > 1 ? Math.sqrt(rs.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1)) : null
  const s = [...rs].sort((a, b) => a - b)
  return { n, mean: m, net: m - COST, median: s[Math.floor(n / 2)], win: rs.filter((x) => x > 0).length / n, t: sd ? m / (sd / Math.sqrt(n)) : null }
}
const pc = (v) => (fin(v) ? `${(v * 100).toFixed(2)}%` : '-')
export { PERIODS, COST }
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
const out = {}
// --only <tag> — 한 기간만(5회차는 p2020 만 새로 돈다 · 기존 두 기간 결과는 이미 기록됨)
const ONLY = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null
for (const P of isMain ? PERIODS.filter((x) => !ONLY || x.tag === ONLY) : []) {
  const { trades, funnel } = await evalPeriod(P)
  const by = (f) => Object.fromEntries(Object.entries(trades.reduce((o, x) => ((o[f(x)] ??= []).push(x.r), o), {})).map(([k, v]) => [k, stat(v)]))
  out[P.tag] = { funnel, all: stat(trades.map((x) => x.r)), byStrategy: by((x) => x.key), byRegime: by((x) => x.regime), byYear: by((x) => x.day.slice(0, 4)) }
  const o = out[P.tag]
  console.log(`\n[${P.tag}] 평가일 ${funnel.days} · 선발 ${funnel.picks} → 계획 ${funnel.planned} → 체결 ${funnel.filled} · 제외 ${JSON.stringify(funnel.skipped)}`)
  console.log(`  전체 n=${o.all.n} 평균 ${pc(o.all.mean)} 순 ${pc(o.all.net)} 중앙 ${pc(o.all.median)} 승률 ${pc(o.all.win)} t=${o.all.t?.toFixed(2)}`)
  for (const [k, g] of Object.entries(o.byStrategy)) console.log(`  ${k.padEnd(28)} n=${String(g.n).padStart(5)} 평균 ${pc(g.mean)} 순 ${pc(g.net)} 승률 ${pc(g.win)} t=${g.t?.toFixed(2)}`)
  for (const [k, g] of Object.entries(o.byYear)) console.log(`  ${k} n=${g.n} 평균 ${pc(g.mean)} 순 ${pc(g.net)}`)
}
if (isMain) writeFileSync(join(OUT_DIR, `plan-replay${ONLY ? `-${ONLY}` : ''}${DAY0_CLOSE ? '-day0close' : ''}.json`), JSON.stringify({ generatedAt: new Date().toISOString(), COST, WIN, out }, null, 2))
