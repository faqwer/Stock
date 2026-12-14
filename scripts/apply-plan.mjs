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
 *   - DOWNTREND면 단기 후보 0건 · 또는 하락장 전용 전략 1개·satellite·≤2건·상한≤2·노출≤20% (CN R7)
 *   - 각 candidate: splits 합=100%, stopLoss<price, tp 오름차순
 *   - --no-price-check가 아니면 KIS 시세로 sanity(가격이 현재가와 ±30% 이내) + 상태·재무
 *     게이트(§7.5). 재무 게이트는 정상 경로에서 build-plan 캐시가 히트해 KIS 0건.
 *   - --no-cash-check가 아니면 KIS 주문가능현금과 예산 합계 대조(부족률 10% 이내면 비례 축소)
 */

import { readFileSync, writeSync } from 'node:fs'

import { kstParts } from '../engine/calendar.mjs'
import { cachePath } from '../engine/paths.mjs'
import { CASH_RESERVE_RATIO, MARKET_SLIPPAGE_RATIO, priceIsSane } from '../engine/risk.mjs'
import { DOWNTREND_ELIGIBLE_KEYS, DOWNTREND_EXPOSURE_PCT, DOWNTREND_MAX_POSITIONS, loadStrategies, statePath, writeJSON } from '../engine/state.mjs'
// 게이트 함수는 build-plan.mjs에서 그대로 import한다(§7.5 불변식 3). 복제하면 test-gate가
// 잠근 정의와 갈라진다.
// `getPriceRetryOnce`(BE-2) — 시세 획득만 일시 오류 1회 재시도한다. 정의는 build-plan 한 벌이다.
// `getOrderableCashRetryOnce`(BS) — 현금 검증의 주문가능현금 조회도 같은 규약으로 1회 재시도한다.
// `confirmSessionToday`(BA R4) — 오늘 정규장 세션 확인. 정의·사유 문장은 build-plan 한 벌이다.
import { confirmSessionToday, financialVerdict, oneShareBudget, getOrderableCashRetryOnce, getPriceRetryOnce, quoteIsLive, quoteLineViolations, screenStatus, sessionNotConfirmedText } from './build-plan.mjs'
import { getFundamentals } from './financial-snapshot.mjs'
import { checkJudgment, LEADER_L1_KEY, leaderBudgetViolation, leaderCandidateViolations, leaderRefViolation } from '../engine/leaderL1.mjs'
import { checkEiSignal, EI_KEY, eiCandidateViolations, eiRefViolation } from '../engine/secondPullback.mjs'
import { checkPanicSignal, PANIC_KEY, panicCandidateViolations, panicRefViolation } from '../engine/panicRebound.mjs'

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

// CS-2 R2 — 거부 사유 코드. 선언 순서 = 동률 정렬 순서 · 라벨은 텔레그램·GUI 에 그대로 나간다(상수만).
const REJECT_REASON = {
  PLAN_SCHEMA: '계획 형식 오류',
  PLAN_CANDIDATE: '후보 규칙 위반',
  PLAN_CAPITAL: '자금 구조 위반',
  SESSION_NOT_CONFIRMED: '정규장 세션 미확인',
  QUOTE_FETCH_FAILED: '시세 조회 실패',
  QUOTE_NOT_LIVE: '시가 미형성',
  LEADER_REF_MISMATCH: '주도주 기준가가 당일 시가와 다름',
  EI_REF_MISMATCH: '재눌림 기준가가 당일 시가와 다름',
  PANIC_REF_MISMATCH: '투매 기준가가 당일 시가와 다름',
  PRICE_INSANE: '현재가 이상치',
  QUOTE_OUTSIDE_LINES: '현재가가 손절·익절선 밖',
  PRICE_DRIFT: '진입가가 현재가와 30% 넘게 차이',
  STATUS: '종목 상태 게이트',
  FINANCIAL: '재무 게이트',
  FINANCIAL_FETCH_FAILED: '재무 수집 실패',
  CASH_SHORT: '주문가능현금 부족',
  CASH_FETCH_FAILED: '주문가능현금 조회 실패',
  SCALED_BELOW_ONE_SHARE: '현금 축소 뒤 1주도 매수 불가',
}

/**
 * 빈 `takeProfit`·`riskReward` 면제 술어 1벌 — 주도주 L1 키 ∧ 단기 매매 몫(DN-8 Q9 ⓐ)
 * ∨ 하락장 신고가 뒤 재눌림 키 ∧ 단기 매매 몫(EI Q2 ⓐ · 2026-11-18 사용자 승인)
 * ∨ 하락장 투매일 반등 키 ∧ 단기 매매 몫(FT-E · 2026-12-14 사용자 승인 · 신호 파일 `triggered:true` 대조). ⛔ 그 밖 키·몫 미상으로 넓히지 마라.
 * (옛 월간 보유 항은 EU ② 에서 지웠다 — core 후보는 `validateCoreRemoved` 가 계획째 거부한다.)
 * 배열 **누락**은 전부 거부한다(`undefined` 는 "폭이 없다" 가 아니라 "채우지 않았다"). L1·EI·투매는 각자 파일 대조를 함께 지나야 한다.
 */
function noTakeProfitAllowed(c) {
  const empty = Array.isArray(c?.takeProfit) && c.takeProfit.length === 0
  return empty && c.capitalBucket === 'satellite' && (c.strategyKey === LEADER_L1_KEY || c.strategyKey === EI_KEY || c.strategyKey === PANIC_KEY)
}

const errors = []
const errorCodes = []
// CS-2 R1 — 구조 검사 절은 절 머리에서 바꾸는 기본 코드를 쓴다. KIS 대조 절(가격 sanity·예수금)은
//   지점마다 코드를 명시한다(G-RJ3) — 기본값에 기대지 마라.
let section = 'PLAN_SCHEMA'
const push = (path, msg, code = section) => {
  errors.push(`${path}: ${msg}`)
  errorCodes.push(code)
}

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

// CN R7 (P4) · CN-4 R6 — DOWNTREND 계획은 하락장 허용 목록의 전략 · 단기 매매 몫 · 후보 ≤ 2 · 상한 ≤ 2 ·
// 노출 ≤ 20%. 하나라도 어기면 계획 **전체**를 거부한다(clamp·자동 축소 금지 — 거부만 한다). 0건 계획은 통과.
// ⛔ 축을 줄이지 마라 — LLM·손편집 계획 경로의 마지막 방어다(운영 규칙 3 예외의 범위 = 이 4축).
// ⛔ 하락장 매핑(settings)을 읽지 마라 — 다른 국면도 이 게이트는 매핑 소속을 재지 않고, 새 판독은 새 실패
//    경로다. 매핑에서 뺀 키의 손편집 계획은 데몬 `entryStrategyKeys`(P5)가 막는다.
// EU ② — 옛 EF 의 월간 보유 재조정 매수 면제는 기능 삭제로 없다(하락장 계획의 모든 후보가 4축 대상).
const downtrendSatellites = Array.isArray(plan.candidates) ? plan.candidates : []
if (plan.regime === 'DOWNTREND' && downtrendSatellites.length > 0) {
  plan.candidates.forEach((c, i) => {
    if (!DOWNTREND_ELIGIBLE_KEYS.includes(c?.strategyKey)) {
      push(`candidates[${i}].strategyKey`, `DOWNTREND 국면에서는 하락장 허용 목록(${DOWNTREND_ELIGIBLE_KEYS.join(', ')})의 전략만 신규 진입 가능: ${c?.strategyKey}`)
    }
    if (c?.capitalBucket !== 'satellite') {
      push(`candidates[${i}].capitalBucket`, `DOWNTREND 국면에서는 단기 매매 몫(satellite)만 가능: ${c?.capitalBucket}`)
    }
  })
  if (downtrendSatellites.length > DOWNTREND_MAX_POSITIONS) {
    push('candidates', `DOWNTREND 국면 후보 ${downtrendSatellites.length}건 — 상한 ${DOWNTREND_MAX_POSITIONS}건 초과`)
  }
  const cp = plan.capitalPlan
  if (!(Number.isFinite(cp?.regimeMaxPositions) && cp.regimeMaxPositions <= DOWNTREND_MAX_POSITIONS)) {
    push('capitalPlan.regimeMaxPositions', `DOWNTREND 상한은 ${DOWNTREND_MAX_POSITIONS} 이하여야 함: ${cp?.regimeMaxPositions}`)
  }
  if (!(Number.isFinite(cp?.regimeExposurePct) && cp.regimeExposurePct <= DOWNTREND_EXPOSURE_PCT)) {
    push('capitalPlan.regimeExposurePct', `DOWNTREND 노출 상한은 ${DOWNTREND_EXPOSURE_PCT}% 이하여야 함: ${cp?.regimeExposurePct}`)
  }
}

// ---------- candidate 별 검증 ----------

section = 'PLAN_CANDIDATE'

// ④ §8.2 — `strategyKey` FK 검증용. **로드 실패는 fail-closed** 다: strategies 없이 계획을
// 통과시키면 어떤 전략으로 진입하는지 아무도 모르는 채로 장이 열린다(배정 자체가 성립하지
// 않아 진입 0건이 되는데, 사용자는 "계획 확정" 알림을 이미 받은 뒤다).
const strategies = loadStrategies()
if (!strategies) {
  push('root', 'strategies 로드 실패 · 계획 검증 불가 (state/strategies.json 확인 필요)')
}

for (let i = 0; i < (plan.candidates?.length ?? 0); i++) {
  const c = plan.candidates[i]
  const at = (f) => `candidates[${i}].${f}`

  // 원소가 null/스칼라면 아래 `c.ticker` 가 TypeError 로 죽어 **검증 사유 목록 대신 스택이
  // 찍힌다.** 종료 코드는 어차피 1 이지만, 사용자가 무엇이 틀렸는지 못 읽는다.
  if (!c || typeof c !== 'object') {
    push(`candidates[${i}]`, `객체여야 함: ${JSON.stringify(c)}`)
    continue
  }

  if (!/^\d{6}$/.test(String(c.ticker ?? ''))) push(at('ticker'), '6자리 숫자 아님')
  if (!c.name) push(at('name'), '누락')
  if (!VALID_MARKETS.has(c.market)) push(at('market'), `KOSPI/KOSDAQ 아님: ${c.market}`)
  if (c.conviction && !VALID_CONVICTIONS.has(c.conviction)) push(at('conviction'), `열거값 밖: ${c.conviction}`)
  if (c.financialGrade && !VALID_GRADES.has(c.financialGrade)) push(at('financialGrade'), `A/B/C/D 아님`)
  if (typeof c.budgetKRW !== 'number' || c.budgetKRW <= 0) push(at('budgetKRW'), '양의 숫자여야 함')

  // strategyKey (④ §8.1·§8.2) — 필수 + strategies FK.
  // ⚠️ `validateCapitalBucket` 의 같은 검사와 **중복이 아니다.** 그쪽은 `capitalBucket` 이
  //    이상하면 `continue` 로 건너뛰어 도달하지 않는다 — 두 필드가 동시에 깨진 계획에서
  //    사용자가 원인을 절반만 보게 된다.
  if (typeof c.strategyKey !== 'string' || c.strategyKey.length === 0) {
    push(at('strategyKey'), `문자열 필수 (strategies FK): ${c.strategyKey}`)
  } else if (strategies) {
    const st = strategies[c.strategyKey]
    if (!st) push(at('strategyKey'), `strategies 에 없음: ${c.strategyKey}`)
    else if (st.active === false) push(at('strategyKey'), `비활성 전략: ${c.strategyKey}`)
    else if (!Array.isArray(st.allowed_regimes) || !st.allowed_regimes.includes(plan.regime)) {
      push(at('strategyKey'), `국면 ${plan.regime} 미허용: ${c.strategyKey}`)
    }
  }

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

  // stopLoss — 전 후보 필수(EU ② · 옛 월간 보유 `null` 예외 삭제). ⛔ 몫·전략으로 예외를 다시 만들지 마라(운영규칙 2).
  const sl = c.stopLoss
  if (!sl || typeof sl.price !== 'number' || sl.price <= 0) push(at('stopLoss.price'), '양의 숫자여야 함')
  if (!sl || typeof sl.pct !== 'number' || sl.pct >= 0) push(at('stopLoss.pct'), '음수여야 함(예: -4)')

  // takeProfit
  //
  // ★ **주도주 L1·EI 단기 매매 후보만 빈 배열을 허용한다** (DN-8 · EI). **배열 자체의 누락은 거부한다**: `undefined` 는
  //   "폭이 없다" 가 아니라 "채우지 않았다" 이고, 두 상태를 같게 보면 LLM 경로의 누락이 조용히 통과한다.
  //   DN-8 Q9 ⓐ(2026-11-09 사용자 승인) — 주도주 L1 키 ∧ 단기 매매 몫 후보는 빈 배열을 받는다(이익 실현 = 주간 교체 매도).
  //   그 예외는 아래 L1 대조(판정 파일 · R8-2)를 통과한 후보만 얻는다. ⛔ 다른 키·몫 미상(`null`)으로 넓히지 마라.
  const tp = c.takeProfit
  const noTakeProfit = noTakeProfitAllowed(c)
  if (!Array.isArray(tp) || (tp.length < 1 && !noTakeProfit)) {
    push(at('takeProfit'), '최소 1개 필요 (빈 배열은 주도주 L1·재눌림(EI)·투매 반등 단기 매매 후보만 허용 — DN-8 · EI · FT-E)')
  } else if (tp.length > 0) {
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

  // 익절선이 없으면 R:R 은 정의되지 않는다(분자가 없다). 코어·L1(같은 술어)에만 면제하고 나머지는 그대로
  // 필수다 — 여기서 0 이나 임의값을 채우게 두면 R:R 하한 검사가 통째로 무의미해진다.
  if (!noTakeProfit && (typeof c.riskReward !== 'number' || c.riskReward <= 0)) {
    push(at('riskReward'), '양수여야 함')
  }
}

// DN-8 R8-2 — 주도주 L1 후보는 판정 파일(`cache/leader-l1/judgment-<asOfDate = 오늘>.json`)과 대조한다(D9 · 손 초안이 키만 달아
//   빈 익절·고정 손절 예외를 얻는 길을 닫는다 · `Y-6` 결). 판독 실패·형식 위반·대조 위반 하나라도 = 계획 전체 거부(exit 1).
const leaderCands = (plan.candidates ?? []).map((c, i) => [c, i]).filter(([c]) => c?.strategyKey === LEADER_L1_KEY)
if (leaderCands.length > 0) {
  let doc = null
  try {
    // 경로는 오늘(KST) 날짜로만 만든다 — `plan.asOfDate` 는 외부 입력이고 오늘이 아니면 위에서 이미 거부됐다.
    const r = checkJudgment(JSON.parse(readFileSync(cachePath('leader-l1', `judgment-${todayIso}.json`), 'utf8')), todayIso)
    if (r.doc) doc = r.doc
    else push('leader', `주도주 L1 판정 파일 무효 — ${r.reason}`)
  } catch (e) {
    push('leader', `주도주 L1 판정 파일 판독 실패 (${e.code ?? e.name}) — L1 후보를 검증할 수 없다`)
  }
  if (doc) {
    for (const [c, i] of leaderCands) for (const v of leaderCandidateViolations(c, doc, plan.asOfDate)) push(`candidates[${i}].leader`, v)
  }
  // 후보 ES R4 — L1 예산 = 위험 기준 재산출(정확 일치 · 현금 축소 factor 보다 앞 = 원본만 잰다)
  for (const [c, i] of leaderCands) {
    const v = leaderBudgetViolation(c, { baseEquityKRW: plan.capitalPlan?.baseEquityKRW, positionSizePct: strategies?.[LEADER_L1_KEY]?.position_size_pct, oneShareBudget })
    if (v) push(`candidates[${i}].budgetKRW`, v)
  }
}

// EI §12.4-5 (b) — 하락장 신고가 뒤 재눌림 후보는 2단계 머리 신호 파일(`cache/ei-signal/signal-<오늘>.json`)과 대조한다(L1 과 같은 결 ·
//   손 초안이 키만 달아 빈 익절·고정 손절 예외를 얻는 길을 닫는다). 판독 실패·형식 위반·대조 위반 하나라도 = 계획 전체 거부(exit 1).
const eiCands = (plan.candidates ?? []).map((c, i) => [c, i]).filter(([c]) => c?.strategyKey === EI_KEY)
if (eiCands.length > 0) {
  let doc = null
  try {
    const r = checkEiSignal(JSON.parse(readFileSync(cachePath('ei-signal', `signal-${todayIso}.json`), 'utf8')), todayIso)
    if (r.doc) doc = r.doc
    else push('ei', `재눌림 신호 파일 무효 — ${r.reason}`)
  } catch (e) {
    push('ei', `재눌림 신호 파일 판독 실패 (${e.code ?? e.name}) — 재눌림 후보를 검증할 수 없다`)
  }
  if (doc) {
    for (const [c, i] of eiCands) for (const v of eiCandidateViolations(c, doc, plan.asOfDate)) push(`candidates[${i}].ei`, v)
  }
}

// FT-E §12.4-5 (b) — 투매일 반등 후보는 2단계 머리 신호 파일(`cache/panic-signal/signal-<오늘>.json`)과 대조한다(EI 와 같은 결).
//   판독 실패·형식 위반·대조 위반(`triggered:false` 파일 포함) 하나라도 = 계획 전체 거부(exit 1).
const panicCands = (plan.candidates ?? []).map((c, i) => [c, i]).filter(([c]) => c?.strategyKey === PANIC_KEY)
if (panicCands.length > 0) {
  let doc = null
  try {
    const r = checkPanicSignal(JSON.parse(readFileSync(cachePath('panic-signal', `signal-${todayIso}.json`), 'utf8')), todayIso)
    if (r.doc) doc = r.doc
    else push('panic', `투매 신호 파일 무효 — ${r.reason}`)
  } catch (e) {
    push('panic', `투매 신호 파일 판독 실패 (${e.code ?? e.name}) — 투매 후보를 검증할 수 없다`)
  }
  if (doc) {
    for (const [c, i] of panicCands) for (const v of panicCandidateViolations(c, doc, plan.asOfDate)) push(`candidates[${i}].panic`, v)
  }
}

// ---------- 자금 구조 정합 (스펙 ② §7-A·§7-B·§4.3-D) ----------

section = 'PLAN_CAPITAL'
//
// **이 검증의 존재 이유는 LLM 경로다.** `trade-strategist` 는 `capitalPlan` 값을 임의로 채울 수
// 있고, 산식과 어긋난 배분은 계획 총 예산이 기준자산을 넘는 계획을 만든다. 룰 경로
// (`build-plan.mjs`)는 같은 산식으로 만들지만, 검증기가 없으면 두 경로 중 하나만 안전하다.
//
// **초과 시 자동 축소하지 않는다** — 축소는 계획을 만드는 자의 책임이고, 검증기가 계획을
// 재작성하면 손절·익절과 얽힌 R:R 이 조용히 무너진다(§7-B).

/** ± 1원 — 예산은 원 단위 정수이고 백분율 나눗셈에 floor 가 있어 1원 이내 오차가 자연스럽다. */
const KRW_TOL = 1

/**
 * 종목당 비중 상한(%) — 후보 AC (2026-09-13 · ⚠️ money). 기준자산 대비 **한 종목**의 예산 상한이다.
 *
 * 20 인 이유: 출하된 모든 값(⑤ 8전략 8~12 · 국면 기본 8~15 · 코어 0)보다 엄격히 크고,
 * `max_positions` 최댓값 5(UPTREND) × 20% = 정확히 100% 라 두 축이 모순되지 않으며,
 * 전액 노출 시 최소 5종목 분산이 보장된다.
 *
 * ⛔ **초과를 clamp 하지 마라** — 거부만 한다. 사용자가 넣지 않은 값으로 매매가 나간다.
 * 사본은 `gui/main/strategyFile.ts::MAX_POSITION_SIZE_PCT` 하나뿐이고 `G-AC2` 가 드리프트를 잰다.
 */
const MAX_POSITION_SIZE_PCT = 20

/**
 * §4.3-D 화이트리스트. **새 code 를 추가할 때는 스펙 개정을 거친다**(§11-D-4).
 * EU ② — 옛 코드(`CORE_*`·`SETTINGS_UNSET`)는 월간 보유와 함께 삭제됐고 지금 편성 경고 코드는 0개다(룰 경로는 `warnings: []`).
 * **이 목록은 세 곳이 함께 갖는다** — 여기 · ARCHITECTURE §4.2 · `.claude/agents/trade-strategist.md`.
 */
const VALID_WARNING_CODES = new Set([])
const VALID_SEVERITIES = new Set(['block', 'warn', 'info'])
// EU ② — 몫은 'satellite' 하나다. 'core' 는 `validateCoreRemoved` 가 이유를 붙여 따로 거부한다.
const VALID_BUCKETS = new Set(['satellite'])
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/

const coreCandidates = (pl) =>
  (Array.isArray(pl.candidates) ? pl.candidates : []).filter((c) => c?.capitalBucket === 'core')

function validateWarnings(pl) {
  if (!Array.isArray(pl.warnings)) {
    push('warnings', '배열이어야 함 (없으면 []) — 편성 중 관측된 이상을 담는 자리다')
    return
  }
  for (let i = 0; i < pl.warnings.length; i++) {
    const w = pl.warnings[i]
    const at = (f) => `warnings[${i}].${f}`
    if (!w || typeof w !== 'object') {
      push(`warnings[${i}]`, '객체여야 함')
      continue
    }
    if (!VALID_WARNING_CODES.has(w.code)) {
      push(at('code'), `화이트리스트 밖: ${w.code} — 새 code 는 스펙 개정 대상이다(§11-D-4)`)
    }
    if (!VALID_SEVERITIES.has(w.severity)) push(at('severity'), `block/warn/info 아님: ${w.severity}`)
    if (typeof w.message !== 'string' || !w.message) push(at('message'), '비어 있지 않은 문자열이어야 함')
    if (typeof w.at !== 'string' || !ISO_UTC.test(w.at) || !Number.isFinite(Date.parse(w.at))) {
      push(at('at'), `ISO 8601 UTC 여야 함: ${w.at}`)
    }
    // tickers 는 선택 필드 — 있으면 비어 있지 않은 배열이어야 한다(§4.3-D · 사후 감사).
    if (w.tickers !== undefined && (!Array.isArray(w.tickers) || w.tickers.length === 0)) {
      push(at('tickers'), `${w.code} 의 tickers 는 비어 있지 않은 배열이어야 함`)
    }
  }
}

/**
 * `capitalPlan` 필드 목록 (EU ② R3-2 · Q1 ⓐ · 2026-12-09 사용자 승인). **이 목록은 세 곳이 함께 갖는다** —
 * 여기 · ARCHITECTURE §4.2 · `.claude/agents/trade-strategist.md`(G-EU10 이 드리프트를 잰다).
 * 원천 산식은 `build-plan.mjs::computeCapitalPlan` 1벌.
 */
const CAPITAL_PLAN_FIELDS = ['baseEquityKRW', 'regimeExposurePct', 'regimeSatelliteCapKRW', 'regimeMaxPositions']

function validateCapitalPlan(pl) {
  const cp = pl.capitalPlan
  if (!cp || typeof cp !== 'object') {
    push('capitalPlan', '필수 — 예산 근거 없이 계획을 저장하지 않는다')
    return
  }
  const at = (f) => `capitalPlan.${f}`
  // EU ② — 모르는 필드(옛 코어 계약 `corePct`·`satellitePct`·`unsetFallback`·`coreBudgetKRW`·`forcedRebalance` 등)는
  //   무시하지 않고 **거부**한다 — 손 초안·LLM 초안이 옛 계약을 믿고 쓴 계획을 저장하지 않는다(위 화이트리스트와 같은 결).
  for (const k of Object.keys(cp)) {
    if (!CAPITAL_PLAN_FIELDS.includes(k)) push(at(k), `알 수 없는 필드 — 월간 보유 삭제(EU ②)로 capitalPlan 은 ${CAPITAL_PLAN_FIELDS.join('·')} 뿐이다`)
  }
  const base = cp.baseEquityKRW
  if (!Number.isFinite(base) || base <= 0) {
    // 이후 산식이 전부 기준자산을 분모로 쓴다. 여기서 멈추지 않으면 파생 오류만 쏟아진다.
    push(at('baseEquityKRW'), `양수여야 함: ${base}`)
    return
  }
  const intIn = (f, lo, hi) => {
    const v = cp[f]
    if (!Number.isInteger(v) || v < lo || v > hi) {
      push(at(f), `${lo}~${hi} 정수여야 함: ${v}`)
      return false
    }
    return true
  }
  // ④ §8.4 (`money:`) — **상한 100 을 건다.** `>= 0` 만 보면 손편집된 `150` 이 그대로 통과하고
  // `risk.mjs` 의 동시보유 상한이 사실상 해제된다. `exposure_pct` 와 같은 계약이다.
  const maxPosOk = intIn('regimeMaxPositions', 0, 100)
  // ④ §8.3 — 국면 노출 상한 스냅샷. 선행 검증이 실패하면 파생 검사를 돌리지 않는다(같은 원인으로 에러 2건 방지).
  const expOk = intIn('regimeExposurePct', 0, 100)
  const capOk = Number.isFinite(cp.regimeSatelliteCapKRW) && cp.regimeSatelliteCapKRW >= 0
  if (!capOk) push(at('regimeSatelliteCapKRW'), `0 이상 숫자여야 함: ${cp.regimeSatelliteCapKRW}`)
  if (expOk && capOk) {
    // Q1 ⓐ — 상한 = floor(기준자산 × 국면 노출 %/100). `satellite_pct` 는 읽지 않는다.
    const expCap = Math.floor((base * cp.regimeExposurePct) / 100)
    if (Math.abs(cp.regimeSatelliteCapKRW - expCap) > KRW_TOL) {
      push(at('regimeSatelliteCapKRW'), `기준자산×${cp.regimeExposurePct}% = ${expCap} 와 어긋남: ${cp.regimeSatelliteCapKRW}`)
    }
  }
  const cands = Array.isArray(pl.candidates) ? pl.candidates : []
  if (maxPosOk && cands.length > cp.regimeMaxPositions) {
    // build-plan 은 절차 4 로 자르지만 LLM 경로는 그 알고리즘을 돌지 않는다.
    push('candidates', `국면 포지션 상한 ${cp.regimeMaxPositions}건 초과: 후보 ${cands.length}건`)
  }
}

function validateCapitalBucket(pl) {
  const cands = Array.isArray(pl.candidates) ? pl.candidates : []
  const perName = [] // 후보 AC — 종목당 상한 검사용. 상한이 `baseEquityKRW` 기준이라 아래 caps 가드 뒤에서 본다.
  let sum = 0
  for (let i = 0; i < cands.length; i++) {
    const c = cands[i]
    const at = (f) => `candidates[${i}].${f}`
    if (!VALID_BUCKETS.has(c?.capitalBucket)) {
      push(at('capitalBucket'), `satellite 여야 함: ${c?.capitalBucket} — 누락을 통과시키지 않는다`)
      continue
    }
    if (typeof c.strategyKey !== 'string' || !c.strategyKey) {
      push(at('strategyKey'), `비어 있지 않은 문자열이어야 함: ${c.strategyKey}`)
    }
    const budget = Number(c.budgetKRW)
    if (!Number.isFinite(budget)) continue // budgetKRW 자체의 오류는 위 후보 루프가 이미 잡았다
    perName.push({ i, ticker: c.ticker, budget })
    sum += budget
  }

  const cp = pl.capitalPlan
  const caps = [cp?.regimeSatelliteCapKRW, cp?.baseEquityKRW]
  if (!caps.every(Number.isFinite)) {
    // ★ 여기서 `?? 0` 으로 접으면 `0 ≤ 0` 이 항상 참이 되어 **거짓 보증**이 된다.
    //   상한을 모르면 예산 합계를 검증할 수 없고, 검증할 수 없으면 통과시키지 않는다.
    push('capitalPlan', '예산 상한 필드가 없어 후보 예산 합계를 검증할 수 없다 — 계획을 거부한다')
    return
  }
  // ★ 후보 AC (2026-09-13 · ⚠️ money) — **종목당** 비중 상한. 합계 상한은 포트폴리오 축이라
  //   `max_positions = 1` + `position_size_pct = 100` 조합을 **전부 통과시킨다**. 분산의 하한은 여기서만 보장된다.
  //   ⚠️ **`caps.every(Number.isFinite)` 가드 뒤에 둔다** — `baseEquityKRW` 가 NaN 이면 `>` 비교가
  //   항상 false 라 조용히 통과한다.
  //   ⛔ 분모를 바꾸지 마라 — `budgetKRW` 의 정의(`build-plan.mjs` 의 `baseEquityKRW × positionSizePct / 100`)와 같아야 한다.
  //   ⚠️ **여기에는 `KRW_TOL` 을 붙이지 않는다 — 아래 합계 검사와 다른 축이다.** 이쪽은 단일 값을 **같은 산식**의
  //   상한과 잰다(`budgetKRW` 도 `cap` 도 `floor(base × pct/100)` 이라 비중이 20 이면 정확히 같은 값이다).
  const perNameCapKRW = Math.floor((cp.baseEquityKRW * MAX_POSITION_SIZE_PCT) / 100)
  for (const { i, ticker, budget } of perName) {
    if (budget > perNameCapKRW) {
      push(
        `candidates[${i}].budgetKRW`,
        `${ticker} 예산(${budget})이 종목당 상한(${perNameCapKRW} = 기준자산의 ${MAX_POSITION_SIZE_PCT}%)을 넘음`,
      )
    }
  }
  if (sum > cp.regimeSatelliteCapKRW + KRW_TOL) {
    push('candidates', `예산 합계(${sum})가 국면 노출 상한(${cp.regimeSatelliteCapKRW})을 넘음`)
  }
  // 부등식 체인의 마지막 고리 (불변식 4)
  if (sum > cp.baseEquityKRW + KRW_TOL) {
    push('candidates', `총 예산(${sum})이 기준자산(${cp.baseEquityKRW})을 넘음`)
  }
}

/**
 * 후보 EU — 월간 보유(코어) 기능 삭제. 코어 후보·재조정 목록·코어 편성 블록이 하나라도 실린 계획은 **전체** 거부한다.
 * build-plan 은 만들지 않는다 — 이 게이트는 손 초안·LLM 초안·구 빌드 초안을 막는 마지막 자리다(① R1-2 · ② 유지).
 * ⛔ 이 검사를 지우지 마라 — 구 빌드 데몬(다른 PC·설치본)은 재조정을 실행할 수 있다.
 */
const CORE_REMOVED_REASON = '월간 보유 기능 삭제(EU) — core 후보 거부'
function validateCoreRemoved(pl) {
  const n = coreCandidates(pl).length
  if (n > 0) push('candidates', `${CORE_REMOVED_REASON} (${n}건)`, 'PLAN_CANDIDATE')
  if (pl.coreRebalance !== undefined) push('coreRebalance', `${CORE_REMOVED_REASON} — 재조정 목록을 받지 않는다`, 'PLAN_CANDIDATE')
  if (pl.coreScoring !== undefined) push('coreScoring', `${CORE_REMOVED_REASON} — 코어 편성 블록을 받지 않는다`, 'PLAN_CANDIDATE')
}

validateWarnings(plan)
validateCapitalPlan(plan)
validateCapitalBucket(plan)
validateCoreRemoved(plan)

// ---------- 가격 sanity (KIS 시세 대조) ----------

if (!skipPriceCheck && errors.length === 0 && plan.candidates?.length) {
  // BA R4 — 달력에 없는 휴장일의 동결 시세는 아래 가드(quoteIsLive 포함)를 전부 통과한다. 사람·LLM
  //   초안도 막는 마지막 게이트라 여기서 다시 확인한다. 비-LIVE(조회 실패 포함 · R5 fail-closed)면
  //   계획 전체 거부 · 후보 루프를 돌지 않는다(시세 조회 0 · 계획 파일·consumedOnDate 무기록).
  const session = await confirmSessionToday()
  const sessionLive = session.verdict === 'LIVE'
  if (!sessionLive) push('session', sessionNotConfirmedText(session), 'SESSION_NOT_CONFIRMED')
  else process.stderr.write(`가격 sanity + 상태·재무 게이트 (${plan.candidates.length}종목)...\n`)
  for (let i = 0; sessionLive && i < plan.candidates.length; i++) {
    const c = plan.candidates[i]
    try {
      // BE-2 — 일시 오류(타임아웃·5xx)만 2초 뒤 1회 재시도. 아래 게이트는 하나도 완화하지 않는다.
      const q = await getPriceRetryOnce(c.ticker)
      // AG §2.4 — 오늘 정규장 체결이 없는 시세(동시호가·지연개장·거래정지·VI)로 그은 선은
      // **어제 종가 기준**이다. build-plan 은 그 후보만 조용히 빼지만, 여기 오는 초안은
      // 사람이 만들었을 수 있으므로 **표면화한다** — draft 전체 거부(세션 3.5 불변식과 같은 방향).
      if (!quoteIsLive(q)) {
        push(`candidates[${i}]`, `시가 미형성 — 오늘 정규장 체결 전 시세 (open=${q.open})`, 'QUOTE_NOT_LIVE')
        continue
      }
      // DN-8 R8-3 — L1 기준가는 이미 받은 q 의 시가와 정확히 같아야 한다(KIS +0 · 위반 = 계획 전체 거부).
      if (c.strategyKey === LEADER_L1_KEY) {
        const v = leaderRefViolation(c, q)
        if (v) push(`candidates[${i}].leader.ref`, v, 'LEADER_REF_MISMATCH')
      }
      // EI §12.4-5 (c) — 재눌림 기준가도 같은 q 의 시가와 정확히 같아야 한다(KIS +0 · 위반 = 계획 전체 거부).
      if (c.strategyKey === EI_KEY) {
        const v = eiRefViolation(c, q)
        if (v) push(`candidates[${i}].ei.ref`, v, 'EI_REF_MISMATCH')
      }
      // FT-E §12.4-5 (c) — 투매 기준가도 같은 q 의 시가와 정확히 같아야 한다(KIS +0 · 위반 = 계획 전체 거부).
      if (c.strategyKey === PANIC_KEY) {
        const v = panicRefViolation(c, q)
        if (v) push(`candidates[${i}].panic.ref`, v, 'PANIC_REF_MISMATCH')
      }
      if (!priceIsSane(q.price, q.previousClose)) {
        push(`candidates[${i}]`, `현재가 이상치 (price=${q.price}, prevClose=${q.previousClose})`, 'PRICE_INSANE')
        continue
      }
      // 손절선 ≥ 현재가(진입 즉시 청산 — CLAUDE.md 운영규칙 1) · 1차 익절가 ≤ 현재가(즉시 익절).
      // CS R2 — 술어·문구의 소유자는 build-plan 의 quoteLineViolations 1벌이다(룰 경로는 후보 단위로
      //   미리 뺀다). 여기서는 위반이 하나라도 있으면 계획 전체 거부 — continue 없이 다음 검사로 간다.
      for (const v of quoteLineViolations(c, q.price)) push(`candidates[${i}].${v.field}`, v.text, 'QUOTE_OUTSIDE_LINES')
      // ±30% 이내
      const drift = Math.abs(c.entry?.splits?.[0]?.price - q.price) / q.price
      if (drift > 0.30) {
        push(`candidates[${i}].entry.splits[0].price`, `현재가와 ${(drift * 100).toFixed(1)}% 편차`, 'PRICE_DRIFT')
      }
      // 상태 게이트 — 위에서 이미 부른 q.status를 그대로 넘긴다(KIS 추가 호출 0건).
      // 수동 draft에서 관리·정지·정리매매·유의·과열·시장경고·시가총액 미달을 잡는다.
      // 사유가 나오면 즉시 다음 후보로 넘긴다 — 재무 게이트까지 돌리면 rate limiter가 밀리고
      // (본느 226340 실측: 6건 몰림), 어차피 draft 전체가 거부되므로 판정 반복은 무의미하다.
      const badStatus = screenStatus(q.status)
      if (badStatus) {
        push(`candidates[${i}]`, `상태 게이트 — ${badStatus}`, 'STATUS')
        continue
      }
      // 재무 게이트 — 정상 경로는 build-plan이 방금 채운 캐시가 히트(KIS 0건).
      // 캐시 미스면 종목당 6건. 브리핑 경로는 limiter guest 칸(데몬 가동 중 · BG-2)으로 한도 안이고, 수동 CLI 는 exclusive 라 데몬 정지 상태에서 돌린다.
      try {
        const badFin = financialVerdict(await getFundamentals(c.ticker))
        if (badFin) push(`candidates[${i}]`, `재무 게이트 — ${badFin}`, 'FINANCIAL')
      } catch (e) {
        push(`candidates[${i}]`, `재무 수집 실패: ${e.message}`, 'FINANCIAL_FETCH_FAILED')
      }
    } catch (e) {
      push(`candidates[${i}]`, `시세 조회 실패: ${e.message}`, 'QUOTE_FETCH_FAILED')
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
  const sumOf = (slip) =>
    (plan.candidates ?? []).reduce((s, c) => s + c.budgetKRW * (slip && c.entry?.mode === 'MARKET_OPEN' ? 1 + MARKET_SLIPPAGE_RATIO : 1), 0)
  const requiredKRW = sumOf(false)
  // 장중 게이트(executor)는 시장가 진입에 슬리피지 여유를 얹어 현금을 요구한다. 축소 계수가
  // 이를 모르면 factor<1인 계획의 마지막 후보가 게이트에 걸려 통째로 진입 불가가 된다.
  const gatedKRW = sumOf(true)

  if (skipCashCheck) {
    plan.cashCheck = { skipped: true }
    process.stderr.write('⚠️ 예수금 검증 생략 — 실계좌 대조 없이 저장됨\n')
  } else if (!plan.candidates?.length || !(gatedKRW > 0)) {
    // 후보 0건(DOWNTREND 비활성 등) — 나갈 돈이 없으니 조회하지 않는다. cashKRW가 KIS 실측값이 아니므로 skipped로 표기한다.
    plan.cashCheck = { requiredKRW: 0, skipped: true, reason: 'no-candidates' }
  } else if (plan.cashKRW < requiredKRW) {
    push('cashKRW', `예산 합계(${requiredKRW})보다 작음`, 'PLAN_CAPITAL') // 내부 불일치는 KIS 호출 전에 잡는다
  } else {
    try {
      const { orderableCash, checkedAt } = await getOrderableCashRetryOnce()
      const factor = Math.min(1, (orderableCash * (1 - CASH_RESERVE_RATIO)) / gatedKRW)

      if (factor < 0.9) {
        push(
          'cashCheck',
          `주문가능현금(${orderableCash})이 필요액(${Math.ceil(gatedKRW)}, 예산 합계 ${requiredKRW})의 ` +
            `${(factor * 100).toFixed(1)}% — 부족률 10% 초과. trade-strategist를 실제 예수금 기준으로 재실행하세요.`,
          'CASH_SHORT',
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
            push(`candidates[${i}].budgetKRW`, '축소 후 1주도 매수 불가', 'SCALED_BELOW_ONE_SHARE')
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
      push('cashCheck', `주문가능현금 조회 실패: ${e.message}`, 'CASH_FETCH_FAILED')
    }
  }
}

// ---------- 결과 ----------

if (errors.length) {
  process.stderr.write('❌ 검증 실패:\n')
  for (const e of errors) process.stderr.write(`  - ${e}\n`)
  // CS-2 R3 — 2단계 실패 알림용 집계 1줄(코드·라벨·건수만 · ⛔ 위반 문구·티커·금액 금지 — 문구가 금액을 품는다).
  //   ⛔ `process.stdout.write` 로 바꾸지 마라 — 파이프가 비동기인 플랫폼에서 바로 뒤 exit 가 줄을 버린다.
  const order = Object.keys(REJECT_REASON)
  const counts = new Map()
  for (const c of errorCodes) counts.set(c, counts.has(c) ? counts.get(c) + 1 : 1)
  const reasons = [...counts]
    .sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0]))
    .map(([code, count]) => ({ code, label: REJECT_REASON[code] ?? code, count }))
  writeSync(1, `APPLY_PLAN_REJECT ${JSON.stringify({ total: errors.length, reasons })}\n`)
  process.exit(1)
}

const outPath = statePath(`plan-${todayIso}.json`)
writeJSON(outPath, plan)
console.log(`✅ 계획 저장: ${outPath}`)
console.log(`   국면: ${plan.regime}, 후보: ${plan.candidates.length}종목, 예수금: ${plan.cashKRW.toLocaleString('ko-KR')}원`)
if (cashLogLine) console.log(cashLogLine)
