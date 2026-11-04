#!/usr/bin/env node
/**
 * 후보 `L` 6회차 — 국면 × 전략 매트릭스 (사전 고정 · 세 기간 · 두 가정) (2026-11-04)
 *
 *     node scripts/analysis/l-matrix.mjs        # 호출 0 · 캐시(cache/l-backtest/raw)만 · → cache/l-backtest/matrix.json
 *
 * 등록된 전략마다, 그 전략의 `allowed_regimes` 안의 국면 하나씩 **그 전략 하나만 켠 설정**으로 4회차 계획 재현
 * (`l-plan-replay.mjs::evalPeriod`)을 돈다. 다른 국면 매핑은 `[]` 라 그날은 평가하지 않는다.
 * DOWNTREND 는 하락장 매핑(`downtrend_strategy_keys`) + `active: true` 사본(출하 기본은 꺼짐) — 운영 경로
 * `resolveActiveStrategies` 그대로라 허용 목록 밖 조합은 만들지 않는다.
 * `core-monthly-factor` 는 제외(월간 보유 · 1단계 선발·2단계 배정 대상이 아니다 · `strategyEligible` 이 거른다).
 * ⛔ 결과를 보고 규칙을 바꾸지 마라(사전 고정 · 스펙). 면책: 분석 도구이며 투자 자문이 아니다.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { cachePath } from '../../engine/paths.mjs'
import { SETTINGS, STRATEGIES } from '../seed-strategies.mjs'
import { COST, PERIODS, evalPeriod, stat } from './l-plan-replay.mjs'

const REGIMES = ['UPTREND', 'SIDEWAYS', 'CORRECTION', 'DOWNTREND']
const combos = []
for (const [key, s] of Object.entries(STRATEGIES)) {
  if (key === 'core-monthly-factor') continue
  for (const regime of REGIMES) if (s.allowed_regimes?.includes(regime)) combos.push({ regime, key })
}

function settingsFor({ regime, key }) {
  const st = { ...SETTINGS }
  for (const p of ['uptrend', 'sideways', 'correction']) st[`${p}_strategy_keys`] = p === regime.toLowerCase() ? [key] : []
  st.downtrend_strategy_keys = regime === 'DOWNTREND' ? [key] : []
  return st
}
const strategiesFor = ({ key }) => ({ ...STRATEGIES, [key]: { ...STRATEGIES[key], active: true } })

const pc = (v) => (typeof v === 'number' && Number.isFinite(v) ? `${(v * 100).toFixed(2)}%` : '-')
const out = { generatedAt: null, COST, combos: {} }
for (const P of PERIODS) {
  for (const c of combos) {
    const id = `${c.regime}:${c.key}`
    const { trades, funnel } = await evalPeriod(P, { settings: settingsFor(c), strategies: strategiesFor(c) })
    const cons = stat(trades.map((x) => x.r))
    const opt = stat(trades.map((x) => x.rc))
    ;(out.combos[id] ??= {})[P.tag] = { funnel, cons, opt }
    console.log(`[${P.tag}] ${id.padEnd(40)} 평가일 ${String(funnel.days).padStart(4)} 체결 ${String(cons.n).padStart(4)} · 순 보수 ${pc(cons.net).padStart(7)} (t ${cons.t?.toFixed(2) ?? '-'}) · 낙관 ${pc(opt.net).padStart(7)} · 승률 ${pc(cons.win)}`)
  }
}

// 판정(스펙 §10.2 · 사전 고정): 세 기간 × 두 가정 6칸 모두 순 > 0 이고 기간마다 n ≥ 100
for (const [id, byP] of Object.entries(out.combos)) {
  const cells = PERIODS.map((P) => byP[P.tag])
  const enough = cells.every((x) => x.cons.n >= 100)
  const plus = cells.every((x) => x.cons.n > 0 && x.cons.net > 0 && x.opt.net > 0)
  byP.verdict = !enough ? 'N_SHORT' : plus ? 'CONSISTENT_PLUS' : 'NOT_REPRODUCED'
}
out.generatedAt = new Date().toISOString()
writeFileSync(join(cachePath('l-backtest'), 'matrix.json'), JSON.stringify(out, null, 2))
console.log('\n[판정]')
for (const [id, byP] of Object.entries(out.combos)) console.log(`  ${id.padEnd(40)} ${byP.verdict}`)
