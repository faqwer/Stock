#!/usr/bin/env node
/**
 * 당일 매매계획 JSON 검증 → state/plan-YYYY-MM-DD.json 저장.
 *
 * `trade-strategist` 에이전트가 draft 계획을 파일로 저장한 뒤 이 스크립트를 호출한다.
 * 검증 실패 시 exit 1 + stderr에 사유. 통과 시 state/에 원자적 저장.
 *
 * 사용:
 *   node --env-file=.env scripts/apply-plan.mjs <draft.json> [--no-price-check] [--no-cash-check]
 *
 * 검증 (docs/ARCHITECTURE.md §4.2, §9.4):
 *   - 스키마: 필수 필드 존재, 타입, 열거값
 *   - asOfDate = 오늘(KST)
 *   - DOWNTREND면 candidates.length === 0
 *   - 각 candidate: splits 합=100%, stopLoss<price, tp 오름차순
 *   - --no-price-check가 아니면 KIS 시세로 sanity(가격이 현재가와 ±30% 이내) + 상태·재무
 *     게이트(§7.5). 재무 게이트는 정상 경로에서 build-plan 캐시가 히트해 KIS 0건.
 *   - --no-cash-check가 아니면 KIS 주문가능현금과 예산 합계 대조(부족률 10% 이내면 비례 축소)
 */

import { readFileSync } from 'node:fs'

import { kstParts } from '../engine/calendar.mjs'
import { getOrderableCash } from '../engine/kis/balance.mjs'
import { getPrice } from '../engine/kis/quote.mjs'
import { CASH_RESERVE_RATIO, MARKET_SLIPPAGE_RATIO, priceIsSane } from '../engine/risk.mjs'
import { statePath, writeJSON } from '../engine/state.mjs'
// 게이트 함수는 build-plan.mjs에서 그대로 import한다(§7.5 불변식 3). 복제하면 test-gate가
// 잠근 정의와 갈라진다.
import { financialVerdict, screenStatus } from './build-plan.mjs'
import { getFundamentals } from './financial-snapshot.mjs'

const args = process.argv.slice(2)
const skipPriceCheck = args.includes('--no-price-check')
const skipCashCheck = args.includes('--no-cash-check')
const draftPath = args.find((a) => !a.startsWith('--'))
if (!draftPath) {
  process.stderr.write(
    '사용: node --env-file=.env scripts/apply-plan.mjs <draft.json> [--no-price-check] [--no-cash-check]\n' +
      '  --no-price-check: 시세 sanity + 상태·재무 게이트 스킵(가격 검사가 꺼진 상태에서 재무만 도는 것은 일관성 없음)\n',
  )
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
  // entry.minPrice — 갭하락 진입 차단(§2.1.1). **누락을 통과시키지 않는다.**
  // "없으면 검사 생략"으로 두면 손절선이 진입가 위에 놓이는 구멍이 조용히 되살아난다.
  if (typeof e?.minPrice !== 'number' || !Number.isFinite(e.minPrice)) {
    push(at('entry.minPrice'), '숫자여야 함 — 갭하락 시 진입 즉시 손절을 막는 하한선')
  } else {
    // `sl`은 아래 stopLoss 절에서 선언되므로 여기서는 원본을 직접 본다(TDZ 회피).
    const slPrice = c.stopLoss?.price
    if (typeof slPrice === 'number' && !(slPrice < e.minPrice)) {
      push(at('entry.minPrice'), `손절가(${slPrice})보다 커야 함: ${e.minPrice}`)
    }
    const s0price = e?.splits?.[0]?.price
    if (typeof s0price === 'number' && e.minPrice > s0price) {
      push(at('entry.minPrice'), `1차 분할가(${s0price}) 이하여야 함: ${e.minPrice}`)
    }
  }

  // entry.maxPrice — 갭상승 진입 차단. **누락을 통과시키지 않는다**(minPrice와 같은 취급).
  // "구버전 계획 호환"으로 선택 필드로 두면 상한 없이 도는 계획이 영구히 허용된다 — 위 L67이
  // asOfDate를 오늘로 강제하므로 검증 대상은 언제나 오늘 만든 계획이고, 룰(build-plan)도
  // LLM(trade-strategist)도 이 필드를 채운다.
  // risk.evaluateEntry가 이 값을 상한으로 읽으므로, 창이 뒤집힌 계획은 종목이 조용히 진입되지
  // 않는 결과로 끝난다 — 로그도 예외도 남지 않는다. 그래서 계획 단계에서 잡는다.
  if (typeof e?.maxPrice !== 'number' || !Number.isFinite(e.maxPrice)) {
    push(at('entry.maxPrice'), '숫자여야 함 — 갭상승 시 익절폭이 깎인 자리에서 진입하는 것을 막는 상한선')
  } else {
    if (typeof e.minPrice === 'number' && !(e.maxPrice > e.minPrice)) {
      push(at('entry.maxPrice'), `minPrice(${e.minPrice})보다 커야 함: ${e.maxPrice}`)
    }
    const s0p = e?.splits?.[0]?.price
    if (typeof s0p === 'number' && e.maxPrice < s0p) {
      push(at('entry.maxPrice'), `1차 분할가(${s0p}) 이상이어야 함: ${e.maxPrice} — 상한에 먼저 막혀 진입이 없다`)
    }
    // BREAKOUT은 price >= triggerPrice에서 진입한다. 상한이 그 아래면 영원히 진입하지 않는다.
    // triggerPrice가 없으면 evaluateEntry가 splits[0].price를 쓰는데, 그 경우는 바로 위
    // 검사가 이미 같은 사유로 잡는다 — 여기서 폴백을 두면 죽은 분기가 된다.
    const trig = e.mode === 'BREAKOUT' ? e.triggerPrice : null
    if (typeof trig === 'number' && e.maxPrice < trig) {
      push(at('entry.maxPrice'), `BREAKOUT 트리거(${trig}) 이상이어야 함: ${e.maxPrice} — 진입 조건과 상한이 동시에 성립하지 않는다`)
    }
    // minPrice↔stopLoss와 대칭. 상한이 1차 익절선 위면 그 가격에 진입한 순간 익절 조건이
    // 이미 성립한다 — 사자마자 절반을 판다. 룰(build-plan)의 R:R 하한이 이 조합을 못 만들지만,
    // trade-strategist가 maxPrice를 직접 고르므로 LLM 경로에서는 도달 가능하다.
    const tp1 = c.takeProfit?.[0]?.price
    if (typeof tp1 === 'number' && !(e.maxPrice < tp1)) {
      push(at('entry.maxPrice'), `1차 익절가(${tp1})보다 작아야 함: ${e.maxPrice} — 진입 즉시 익절이 나간다`)
    }
  }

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
  process.stderr.write(`가격 sanity + 상태·재무 게이트 (${plan.candidates.length}종목)...\n`)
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
      // 상태 게이트 — 위에서 이미 부른 q.status를 그대로 넘긴다(KIS 추가 호출 0건).
      // 수동 draft에서 관리·정지·정리매매·유의·과열·시장경고·시가총액 미달을 잡는다.
      // 사유가 나오면 즉시 다음 후보로 넘긴다 — 재무 게이트까지 돌리면 rate limiter가 밀리고
      // (본느 226340 실측: 6건 몰림), 어차피 draft 전체가 거부되므로 판정 반복은 무의미하다.
      const badStatus = screenStatus(q.status)
      if (badStatus) {
        push(`candidates[${i}]`, `상태 게이트 — ${badStatus}`)
        continue
      }
      // 재무 게이트 — 정상 경로는 build-plan이 방금 채운 캐시가 히트(KIS 0건).
      // 수동 경로 캐시 미스면 종목당 6건, 08:30~08:50 장전 구간이므로 §5.3 한도 안이다.
      try {
        const badFin = financialVerdict(await getFundamentals(c.ticker))
        if (badFin) push(`candidates[${i}]`, `재무 게이트 — ${badFin}`)
      } catch (e) {
        push(`candidates[${i}]`, `재무 수집 실패: ${e.message}`)
      }
    } catch (e) {
      push(`candidates[${i}]`, `시세 조회 실패: ${e.message}`)
    }
  }
}

// ---------- 예수금 검증 (KIS 주문가능현금 대조) ----------
//
// 실제로 나갈 돈은 plan.cashKRW가 아니라 후보 예산의 합계다. 부족률 10% 이내(예수금 1억 vs
// 주문가능 9,950만처럼 상시 발생하는 소액 차이)는 예산을 비례 축소하고, 그보다 크면 구조적
// 불일치이므로 거부한다 — 조용히 축소하면 포지션이 수수료·슬리피지에 잠식되는 크기가 된다.

let cashLogLine = null

if (errors.length === 0) {
  const requiredKRW = (plan.candidates ?? []).reduce((s, c) => s + c.budgetKRW, 0)
  // 장중 게이트(executor)는 시장가 진입에 슬리피지 여유를 얹어 현금을 요구한다. 축소 계수가
  // 이를 모르면 factor<1인 계획의 마지막 후보가 게이트에 걸려 통째로 진입 불가가 된다.
  const gatedKRW = (plan.candidates ?? []).reduce(
    (s, c) => s + c.budgetKRW * (c.entry?.mode === 'MARKET_OPEN' ? 1 + MARKET_SLIPPAGE_RATIO : 1),
    0,
  )

  if (skipCashCheck) {
    plan.cashCheck = { skipped: true }
    process.stderr.write('⚠️ 예수금 검증 생략 — 실계좌 대조 없이 저장됨\n')
  } else if (!plan.candidates?.length) {
    // DOWNTREND — 나갈 돈이 없으니 조회하지 않는다. cashKRW가 KIS 실측값이 아니므로 skipped로 표기한다.
    plan.cashCheck = { requiredKRW: 0, skipped: true, reason: 'no-candidates' }
  } else if (plan.cashKRW < requiredKRW) {
    push('cashKRW', `예산 합계(${requiredKRW})보다 작음`) // 내부 불일치는 KIS 호출 전에 잡는다
  } else {
    try {
      const { orderableCash, checkedAt } = await getOrderableCash()
      const factor = Math.min(1, (orderableCash * (1 - CASH_RESERVE_RATIO)) / gatedKRW)

      if (factor < 0.9) {
        push(
          'cashCheck',
          `주문가능현금(${orderableCash})이 필요액(${Math.ceil(gatedKRW)}, 예산 합계 ${requiredKRW})의 ` +
            `${(factor * 100).toFixed(1)}% — 부족률 10% 초과. trade-strategist를 실제 예수금 기준으로 재실행하세요.`,
        )
      } else {
        if (factor < 1) {
          for (const c of plan.candidates) c.budgetKRW = Math.floor(c.budgetKRW * factor)
        }
        // 축소가 1주도 못 사는 예산을 만들면 계획 자체가 무의미하다
        for (let i = 0; i < plan.candidates.length; i++) {
          const c = plan.candidates[i]
          const s0 = c.entry.splits[0]
          if (Math.floor((c.budgetKRW * (s0.pctOfBudget / 100)) / s0.price) <= 0) {
            push(`candidates[${i}].budgetKRW`, '축소 후 1주도 매수 불가')
          }
        }
        plan.cashCheck = {
          checkedAt,
          orderableCash,
          plannedCashKRW: plan.cashKRW, // 원본 보존
          requiredKRW,
          gatedKRW: Math.ceil(gatedKRW), // 시장가 슬리피지 여유를 포함한 실제 필요액 = 축소 계수의 분모
          scaleFactor: factor,
          skipped: false,
        }
        plan.cashKRW = orderableCash // 저장되는 값은 항상 KIS 실측값
        cashLogLine =
          `   주문가능현금: ${orderableCash.toLocaleString('ko-KR')}원 ` +
          `(예산 합계 ${requiredKRW.toLocaleString('ko-KR')}원, 게이트 기준 필요액 ` +
          `${Math.ceil(gatedKRW).toLocaleString('ko-KR')}원, 축소율 ${factor.toFixed(4)})`
      }
    } catch (e) {
      // fail-closed: 추측으로 메우지 않는다
      push('cashCheck', `주문가능현금 조회 실패: ${e.message}`)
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
if (cashLogLine) console.log(cashLogLine)
