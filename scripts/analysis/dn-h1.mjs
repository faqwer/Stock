#!/usr/bin/env node
/**
 * 후보 `DN` DN-1 H1 — 후보 풀 교체 (사전 고정 · 스펙 docs/WORK-2026-11-04-dn1-h1-pool.md) (2026-11-04)
 *
 *     node scripts/analysis/dn-h1.mjs        # 호출 0 · → cache/l-backtest/dn-h1.json
 *
 * 1단계 run() 의 풀만 바꾼다(liquidN = 20일 평균 거래대금 상위 N/시장) — 국면 필터·점수·부합·15건 컷·2단계·정원 운영 그대로.
 * ⛔ 결과를 보고 N·계수를 바꾸지 마라. 봉인 구간 미사용. 면책: 분석 도구이며 투자 자문이 아니다.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { cachePath } from '../../engine/paths.mjs'
import { atrExit, preparePeriod, simulate } from './dn-account-sim.mjs'
import { PERIODS } from './l-plan-replay.mjs'

const OUT_DIR = cachePath('l-backtest')
const VARIANTS = [
  { id: 'B', liquidN: null, atr: false },
  { id: 'V1', liquidN: 100, atr: false },
  { id: 'V2', liquidN: 200, atr: false },
  { id: 'V3', liquidN: 100, atr: true },
  { id: 'V4', liquidN: 200, atr: true },
]
const pc = (v) => (typeof v === 'number' && Number.isFinite(v) ? `${(v * 100).toFixed(2)}%` : '-')
const out = { generatedAt: null, runs: {} }
for (const P of PERIODS) {
  const preps = new Map()
  for (const V of VARIANTS) {
    if (!preps.has(V.liquidN)) preps.set(V.liquidN, await preparePeriod(P, { liquidN: V.liquidN }))
    const prep = preps.get(V.liquidN)
    for (const day0Close of [false, true]) {
      for (const cost of [0.0025, 0.0035]) {
        const mode = V.atr ? { stale: false, rollover: true, exitTransform: atrExit } : { stale: true, rollover: true }
        const r = await simulate({ ...prep, mode: { ...mode, day0Close, cost } })
        const id = `${P.tag}|${V.id}|${day0Close ? '낙관' : '보수'}|${(cost * 100).toFixed(2)}`
        out.runs[id] = r
        console.log(`[${id}] 총 ${pc(r.total)} · 연 ${pc(r.cagr)} · MDD ${pc(r.mdd)} · 노출 ${pc(r.exposure)} · 거래 ${r.trades.n} 평균 ${pc(r.trades.mean)} 승률 ${pc(r.trades.win)} t=${r.trades.t?.toFixed(2)}`)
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
writeFileSync(join(OUT_DIR, 'dn-h1.json'), JSON.stringify(out, null, 2))
console.log('\n[판정]', JSON.stringify(out.verdict))
