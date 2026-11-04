#!/usr/bin/env node
/**
 * 후보 `DN` DN-1 H2 — 보유·손절 구조 (사전 고정 · 스펙 docs/WORK-2026-11-04-dn1-h2-exit-structure.md) (2026-11-04)
 *
 *     node scripts/analysis/dn-h2.mjs        # 호출 0 · → cache/l-backtest/dn-h2.json
 *
 * 진입은 기준선과 같다(선발 재사용) — 전략 % 배율(V1~V3) 또는 ATR 덮어쓰기(V4)와 STALE 켬/끔만 바꾼다.
 * ⛔ 결과를 보고 배율·계수를 바꾸지 마라. 봉인 구간 미사용. 면책: 분석 도구이며 투자 자문이 아니다.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { cachePath } from '../../engine/paths.mjs'
import { ceilToTick, floorToTick } from '../../engine/pricing.mjs'
import { STRATEGIES } from '../seed-strategies.mjs'
import { preparePeriod, simulate } from './dn-account-sim.mjs'
import { PERIODS } from './l-plan-replay.mjs'

const OUT_DIR = cachePath('l-backtest')
const scaled = (k) =>
  Object.fromEntries(
    Object.entries(STRATEGIES).map(([key, s]) => [
      key,
      key === 'core-monthly-factor'
        ? s
        : { ...s, stop_loss_pct: s.stop_loss_pct * k, take_profit_1_pct: s.take_profit_1_pct * k, take_profit_2_pct: s.take_profit_2_pct * k, trailing_stop_pct: s.trailing_stop_pct * k },
    ]),
  )
/** V4 — 기준가 기준 ATR20 청산선. ATR·기준가를 모르면 그 후보를 버린다(지어내지 않는다). */
function atrExit(c) {
  const ref = c.entry?.splits?.[0]?.price
  const a = c._ind?.atr20
  if (!(ref > 0) || !(a > 0)) return null
  const stop = floorToTick(ref - 2 * a, c.market)
  if (!(stop > 0) || stop >= ref) return null
  return {
    ...c,
    stopLoss: { ...c.stopLoss, price: stop },
    takeProfit: [{ ...c.takeProfit[0], price: ceilToTick(ref + 3 * a, c.market) }, { ...c.takeProfit[1], price: ceilToTick(ref + 6 * a, c.market) }],
    trailingStop: { ...c.trailingStop, trailPct: ((1.5 * a) / ref) * 100 },
  }
}
const VARIANTS = [
  { id: 'B', strategies: STRATEGIES, stale: true },
  { id: 'V1', strategies: scaled(2), stale: true },
  { id: 'V2', strategies: scaled(2), stale: false },
  { id: 'V3', strategies: scaled(3), stale: false },
  { id: 'V4', strategies: STRATEGIES, stale: false, exitTransform: atrExit },
]
const pc = (v) => (typeof v === 'number' && Number.isFinite(v) ? `${(v * 100).toFixed(2)}%` : '-')
const out = { generatedAt: null, runs: {} }
for (const P of PERIODS) {
  const prep = await preparePeriod(P) // 선발은 전략 % 와 무관(조건 규칙만 본다) — 변형 간 공유
  for (const V of VARIANTS) {
    for (const day0Close of [false, true]) {
      for (const cost of [0.0025, 0.0035]) {
        const r = await simulate({ ...prep, strategies: V.strategies, mode: { stale: V.stale, rollover: true, day0Close, cost, exitTransform: V.exitTransform ?? null } })
        const id = `${P.tag}|${V.id}|${day0Close ? '낙관' : '보수'}|${(cost * 100).toFixed(2)}`
        out.runs[id] = r
        console.log(`[${id}] 총 ${pc(r.total)} · 연 ${pc(r.cagr)} · MDD ${pc(r.mdd)} · 노출 ${pc(r.exposure)} · 거래 ${r.trades.n} 평균 ${pc(r.trades.mean)} 승률 ${pc(r.trades.win)} · ${JSON.stringify(r.byExit)}`)
      }
    }
  }
}
out.verdict = {}
for (const V of VARIANTS.filter((v) => v.id !== 'B')) {
  const cells = PERIODS.flatMap((P) => ['보수', '낙관'].map((a) => ({ v: out.runs[`${P.tag}|${V.id}|${a}|0.35`], b: out.runs[`${P.tag}|B|${a}|0.35`] })))
  const nOk = cells.every((c) => c.v.trades.n >= 100)
  const tradePlus = nOk && cells.every((c) => c.v.trades.mean > 0)
  const better = cells.every((c) => c.v.total > c.b.total)
  const pass = nOk && better && cells.every((c) => c.v.cagr > 0 && c.v.mdd >= c.b.mdd)
  const rel = better && cells.every((c) => c.v.mdd >= c.b.mdd - 0.05)
  out.verdict[V.id] = { tradePlus, verdict: pass ? 'PASS' : rel ? 'RELATIVE' : 'NOT_REPRODUCED' }
}
out.generatedAt = new Date().toISOString()
writeFileSync(join(OUT_DIR, 'dn-h2.json'), JSON.stringify(out, null, 2))
console.log('\n[판정]', JSON.stringify(out.verdict))
