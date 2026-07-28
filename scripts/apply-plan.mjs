#!/usr/bin/env node
/**
 * 당일 매매계획 JSON 검증 → state/plan-YYYY-MM-DD.json 저장.
 *
 * `trade-strategist` 에이전트가 draft 계획을 파일로 저장한 뒤 이 스크립트를 호출한다.
 * 검증 실패 시 exit 1 + stderr에 사유. 통과 시 state/에 원자적 저장.
 *
 * 사용:
 *   node --env-file=.env scripts/apply-plan.mjs <draft.json> [--no-price-check]
 *
 * 검증 (docs/ARCHITECTURE.md §4.2, §9.4):
 *   - 스키마: 필수 필드 존재, 타입, 열거값
 *   - asOfDate = 오늘(KST)
 *   - DOWNTREND면 candidates.length === 0
 *   - 각 candidate: splits 합=100%, stopLoss<price, tp 오름차순
 *   - --no-price-check가 아니면 KIS 시세로 sanity(가격이 현재가와 ±30% 이내)
 */

import { readFileSync } from 'node:fs'

import { kstParts } from '../engine/calendar.mjs'
import { getPrice } from '../engine/kis/quote.mjs'
import { priceIsSane } from '../engine/risk.mjs'
import { statePath, writeJSON } from '../engine/state.mjs'

const args = process.argv.slice(2)
const skipPriceCheck = args.includes('--no-price-check')
const draftPath = args.find((a) => !a.startsWith('--'))
if (!draftPath) {
  process.stderr.write('사용: node --env-file=.env scripts/apply-plan.mjs <draft.json> [--no-price-check]\n')
  process.exit(2)
}

const VALID_REGIMES = new Set(['UPTREND', 'CORRECTION', 'DOWNTREND', 'SIDEWAYS'])
const VALID_MARKETS = new Set(['KOSPI', 'KOSDAQ'])
const VALID_ENTRY_MODES = new Set(['MARKET_OPEN', 'LIMIT_ON_DIP', 'BREAKOUT'])
const VALID_CONVICTIONS = new Set(['HIGH', 'MEDIUM', 'LOW'])
const VALID_GRADES = new Set(['A', 'B', 'C', 'D'])

const errors = []
const push = (path, msg) => errors.push(`${path}: ${msg}`)

let plan
try {
  plan = JSON.parse(readFileSync(draftPath, 'utf8'))
} catch (e) {
  process.stderr.write(`draft 파일 로드 실패: ${e.message}\n`)
  process.exit(2)
}

// ---------- 스키마 ----------

const p = kstParts()
const todayIso = `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`

if (plan.asOfDate !== todayIso) push('asOfDate', `오늘(${todayIso})과 불일치: ${plan.asOfDate}`)
if (!VALID_REGIMES.has(plan.regime)) push('regime', `열거값 밖: ${plan.regime}`)
if (typeof plan.cashKRW !== 'number' || plan.cashKRW < 0) push('cashKRW', `숫자·양수여야 함: ${plan.cashKRW}`)
if (!Array.isArray(plan.candidates)) push('candidates', '배열이 아님')

if (plan.regime === 'DOWNTREND' && Array.isArray(plan.candidates) && plan.candidates.length > 0) {
  push('candidates', 'DOWNTREND 국면에서는 신규 진입 금지 — candidates 비어야 함')
}

// ---------- candidate 별 검증 ----------

for (let i = 0; i < (plan.candidates?.length ?? 0); i++) {
  const c = plan.candidates[i]
  const at = (f) => `candidates[${i}].${f}`

  if (!/^\d{6}$/.test(String(c.ticker ?? ''))) push(at('ticker'), '6자리 숫자 아님')
  if (!c.name) push(at('name'), '누락')
  if (!VALID_MARKETS.has(c.market)) push(at('market'), `KOSPI/KOSDAQ 아님: ${c.market}`)
  if (c.conviction && !VALID_CONVICTIONS.has(c.conviction)) push(at('conviction'), `열거값 밖: ${c.conviction}`)
  if (c.financialGrade && !VALID_GRADES.has(c.financialGrade)) push(at('financialGrade'), `A/B/C/D 아님`)
  if (typeof c.budgetKRW !== 'number' || c.budgetKRW <= 0) push(at('budgetKRW'), '양의 숫자여야 함')

  // entry
  const e = c.entry
  if (!e || !VALID_ENTRY_MODES.has(e.mode)) push(at('entry.mode'), `MARKET_OPEN/LIMIT_ON_DIP/BREAKOUT 아님`)
  if (!Array.isArray(e?.splits) || e.splits.length === 0) {
    push(at('entry.splits'), '최소 1개 필요')
  } else {
    const pctSum = e.splits.reduce((s, x) => s + Number(x.pctOfBudget ?? 0), 0)
    if (Math.abs(pctSum - 100) > 0.5) push(at('entry.splits[*].pctOfBudget'), `합계 100% 필요, 현재 ${pctSum}`)
    for (let j = 0; j < e.splits.length; j++) {
      const s = e.splits[j]
      if (typeof s.price !== 'number' || s.price <= 0) push(at(`entry.splits[${j}].price`), '양수여야 함')
      if (typeof s.pctOfBudget !== 'number') push(at(`entry.splits[${j}].pctOfBudget`), '숫자여야 함')
    }
  }

  // stopLoss
  const sl = c.stopLoss
  if (!sl || typeof sl.price !== 'number' || sl.price <= 0) push(at('stopLoss.price'), '양의 숫자여야 함')
  if (!sl || typeof sl.pct !== 'number' || sl.pct >= 0) push(at('stopLoss.pct'), '음수여야 함(예: -4)')

  // takeProfit
  const tp = c.takeProfit
  if (!Array.isArray(tp) || tp.length < 1) {
    push(at('takeProfit'), '최소 1개 필요')
  } else {
    let sellSum = 0
    for (let j = 0; j < tp.length; j++) {
      const t = tp[j]
      if (typeof t.price !== 'number' || t.price <= 0) push(at(`takeProfit[${j}].price`), '양수여야 함')
      if (typeof t.pct !== 'number' || t.pct <= 0) push(at(`takeProfit[${j}].pct`), '양수여야 함')
      if (typeof t.sellPctOfPosition !== 'number') push(at(`takeProfit[${j}].sellPctOfPosition`), '숫자여야 함')
      else sellSum += t.sellPctOfPosition
      if (j > 0 && tp[j - 1].price >= t.price) push(at(`takeProfit[${j}].price`), '앞 단계보다 커야 함')
    }
    if (Math.abs(sellSum - 100) > 0.5) push(at('takeProfit[*].sellPctOfPosition'), `합계 100% 필요, 현재 ${sellSum}`)
    // stopLoss < 첫 분할가 < 첫 익절가 논리
    if (sl?.price && tp[0]?.price && sl.price >= tp[0].price) {
      push(at('stopLoss/takeProfit'), '손절가가 1차 익절가보다 낮아야 함')
    }
  }

  // trailingStop (선택)
  if (c.trailingStop) {
    if (typeof c.trailingStop.trailPct !== 'number' || c.trailingStop.trailPct <= 0) {
      push(at('trailingStop.trailPct'), '양수여야 함')
    }
    if (typeof c.trailingStop.activateAtPct !== 'number' || c.trailingStop.activateAtPct <= 0) {
      push(at('trailingStop.activateAtPct'), '양수여야 함')
    }
  }

  if (typeof c.riskReward !== 'number' || c.riskReward <= 0) push(at('riskReward'), '양수여야 함')
}

// ---------- 가격 sanity (KIS 시세 대조) ----------

if (!skipPriceCheck && errors.length === 0 && plan.candidates?.length) {
  process.stderr.write(`가격 sanity 검사 (${plan.candidates.length}종목)...\n`)
  for (let i = 0; i < plan.candidates.length; i++) {
    const c = plan.candidates[i]
    try {
      const q = await getPrice(c.ticker)
      if (!priceIsSane(q.price, q.previousClose)) {
        push(`candidates[${i}]`, `현재가 이상치 (price=${q.price}, prevClose=${q.previousClose})`)
        continue
      }
      // 손절선이 현재가 위에 있으면 진입 즉시 청산됨 — CLAUDE.md 운영규칙 1
      if (c.stopLoss?.price >= q.price) {
        push(`candidates[${i}].stopLoss`, `손절가(${c.stopLoss.price}) ≥ 현재가(${q.price}) — 진입 즉시 청산 위험`)
      }
      // 1차 익절가가 현재가 이하면 즉시 익절
      if (c.takeProfit?.[0]?.price <= q.price) {
        push(`candidates[${i}].takeProfit[0]`, `1차 익절가(${c.takeProfit[0].price}) ≤ 현재가(${q.price}) — 즉시 익절 발동`)
      }
      // ±30% 이내
      const drift = Math.abs(c.entry?.splits?.[0]?.price - q.price) / q.price
      if (drift > 0.30) {
        push(`candidates[${i}].entry.splits[0].price`, `현재가와 ${(drift * 100).toFixed(1)}% 편차`)
      }
    } catch (e) {
      push(`candidates[${i}]`, `시세 조회 실패: ${e.message}`)
    }
  }
}

// ---------- 결과 ----------

if (errors.length) {
  process.stderr.write('❌ 검증 실패:\n')
  for (const e of errors) process.stderr.write(`  - ${e}\n`)
  process.exit(1)
}

const outPath = statePath(`plan-${todayIso}.json`)
writeJSON(outPath, plan)
console.log(`✅ 계획 저장: ${outPath}`)
console.log(`   국면: ${plan.regime}, 후보: ${plan.candidates.length}종목, 예수금: ${plan.cashKRW.toLocaleString('ko-KR')}원`)
