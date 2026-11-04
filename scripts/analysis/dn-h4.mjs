#!/usr/bin/env node
/**
 * 후보 `DN` DN-1 H4 — 국면 판정의 가치 (사전 고정 · 스펙 docs/WORK-2026-11-04-dn1-h4-regime.md) (2026-11-04)
 *
 *     node scripts/analysis/dn-h4.mjs        # 호출 0 · → cache/l-backtest/dn-h4.json
 *
 * H4a — 기준 판정·KOSPI 단독 판정 라벨별 지수 전방 수익률(5일 · 20일 · t-1 종가 기준).
 * H4b — 국면 산출 변형 B·V1·V2·V3 을 계좌 시뮬레이터(dn-account-sim.mjs::simulate)로 세 기간 × 두 가정 × 두 비용.
 * ⛔ 결과를 보고 변형을 바꾸지 마라(사전 고정). 봉인 구간(2010~15) 미사용. 면책: 분석 도구이며 투자 자문이 아니다.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { cachePath } from '../../engine/paths.mjs'
import { preparePeriod, simulate } from './dn-account-sim.mjs'
import { indexIndicators, loadPeriod, regimeFor } from './l-backtest-run.mjs'
import { PERIODS } from './l-plan-replay.mjs'

const OUT_DIR = cachePath('l-backtest')
const RAW_DIR = join(OUT_DIR, 'raw')
const VARIANTS = [
  { id: 'B', mode: 'default', label: '기준선' },
  { id: 'V1', mode: 'kospi', label: 'KOSPI 단독' },
  { id: 'V2', mode: 'optimistic', label: '낙관 채택' },
  { id: 'V3', mode: 'always-up', label: '게이트 끔' },
]
const pc = (v) => (typeof v === 'number' && Number.isFinite(v) ? `${(v * 100).toFixed(2)}%` : '-')
const out = { generatedAt: null, h4a: {}, h4b: {} }

// ── H4a ──────────────────────────────────────────────────────────────────────
for (const P of PERIODS) {
  const { tradingDays, idx } = loadPeriod({ rawDir: RAW_DIR, loadFrom: P.loadFrom, to: P.to })
  for (const mode of ['default', 'kospi']) {
    const st = {}
    const acc = {}
    for (let di = 1; di < tradingDays.length; di++) {
      const t = tradingDays[di]
      const ind = {}
      for (const m of ['KOSPI', 'KOSDAQ']) ind[m] = indexIndicators(idx[m].slice(0, di).map((x) => x.close))
      const r = regimeFor(mode, ind, st)
      if (!r.ok) continue
      if ((P.from && t < P.from) || (P.to && t > P.to)) continue
      const a = (acc[r.regime] ??= { days: 0, f5: { KOSPI: [], KOSDAQ: [] }, f20: { KOSPI: [], KOSDAQ: [] } })
      a.days++
      for (const m of ['KOSPI', 'KOSDAQ']) {
        const base = idx[m][di - 1].close
        if (idx[m][di + 4]) a.f5[m].push(idx[m][di + 4].close / base - 1)
        if (idx[m][di + 19]) a.f20[m].push(idx[m][di + 19].close / base - 1)
      }
    }
    const total = Object.values(acc).reduce((s, a) => s + a.days, 0)
    const avg = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null)
    out.h4a[`${P.tag}|${mode}`] = Object.fromEntries(
      Object.entries(acc).map(([k, a]) => [k, {
        days: a.days, share: a.days / total,
        f5: { KOSPI: avg(a.f5.KOSPI), KOSDAQ: avg(a.f5.KOSDAQ) },
        f20: { KOSPI: avg(a.f20.KOSPI), KOSDAQ: avg(a.f20.KOSDAQ) },
      }]),
    )
    console.log(`\n[H4a ${P.tag} · ${mode === 'default' ? '기준 판정' : 'KOSPI 단독'}]`)
    for (const k of ['UPTREND', 'SIDEWAYS', 'CORRECTION', 'DOWNTREND']) {
      const x = out.h4a[`${P.tag}|${mode}`][k]
      if (!x) continue
      console.log(`  ${k.padEnd(10)} ${String(x.days).padStart(4)}일(${pc(x.share)}) · 전방5일 KOSPI ${pc(x.f5.KOSPI)} KOSDAQ ${pc(x.f5.KOSDAQ)} · 전방20일 KOSPI ${pc(x.f20.KOSPI)} KOSDAQ ${pc(x.f20.KOSDAQ)}`)
    }
  }
}

// ── H4b ──────────────────────────────────────────────────────────────────────
for (const P of PERIODS) {
  for (const V of VARIANTS) {
    const prep = await preparePeriod(P, { regimeMode: V.mode })
    for (const day0Close of [false, true]) {
      for (const cost of [0.0025, 0.0035]) {
        const r = await simulate({ ...prep, mode: { stale: true, rollover: true, day0Close, cost } })
        const id = `${P.tag}|${V.id}|${day0Close ? '낙관' : '보수'}|${(cost * 100).toFixed(2)}`
        out.h4b[id] = r
        console.log(`[H4b ${id}] 총 ${pc(r.total)} · 연 ${pc(r.cagr)} · MDD ${pc(r.mdd)} · 노출 ${pc(r.exposure)} · 거래 ${r.trades.n} 평균 ${pc(r.trades.mean)} · KOSPI ${pc(r.bench.KOSPI)}`)
      }
    }
  }
}

// ── 판정(스펙 · 사전 고정) ───────────────────────────────────────────────────
out.verdict = {}
for (const V of VARIANTS.filter((v) => v.id !== 'B')) {
  const cells = PERIODS.flatMap((P) => ['보수', '낙관'].map((a) => ({ v: out.h4b[`${P.tag}|${V.id}|${a}|0.35`], b: out.h4b[`${P.tag}|B|${a}|0.35`] })))
  const better = cells.every((c) => c.v.total > c.b.total)
  const mddOk = cells.every((c) => c.v.mdd >= c.b.mdd)
  const mdd5 = cells.every((c) => c.v.mdd >= c.b.mdd - 0.05)
  const pos = cells.every((c) => c.v.cagr > 0)
  const nOk = cells.every((c) => c.v.trades.n >= 100)
  out.verdict[V.id] = pos && better && mddOk && nOk ? 'PASS' : better && mdd5 ? 'RELATIVE' : 'NOT_REPRODUCED'
}
out.generatedAt = new Date().toISOString()
writeFileSync(join(OUT_DIR, 'dn-h4.json'), JSON.stringify(out, null, 2))
console.log('\n[판정]', JSON.stringify(out.verdict))
