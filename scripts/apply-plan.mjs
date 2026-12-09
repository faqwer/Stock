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
 *   - DOWNTREND면 단기 후보 0건 · 또는 하락장 전용 전략 1개·satellite·≤2건·상한≤2·노출≤20% (CN R7) · 월간 보유 재조정 매수는 국면 무관(EF)
 *   - 각 candidate: splits 합=100%, stopLoss<price, tp 오름차순
 *   - --no-price-check가 아니면 KIS 시세로 sanity(가격이 현재가와 ±30% 이내) + 상태·재무
 *     게이트(§7.5). 재무 게이트는 정상 경로에서 build-plan 캐시가 히트해 KIS 0건.
 *   - --no-cash-check가 아니면 KIS 주문가능현금과 예산 합계 대조(부족률 10% 이내면 비례 축소)
 */

import { readFileSync, writeSync } from 'node:fs'

import { CORE_REFRESH_MAX_ORDINAL, kstParts, tradingDayOrdinalInMonth } from '../engine/calendar.mjs'
import { cachePath } from '../engine/paths.mjs'
import { CASH_RESERVE_RATIO, MARKET_SLIPPAGE_RATIO, priceIsSane } from '../engine/risk.mjs'
import { DOWNTREND_ELIGIBLE_KEYS, DOWNTREND_EXPOSURE_PCT, DOWNTREND_MAX_POSITIONS, loadStrategies, statePath, writeJSON } from '../engine/state.mjs'
// 게이트 함수는 build-plan.mjs에서 그대로 import한다(§7.5 불변식 3). 복제하면 test-gate가
// 잠근 정의와 갈라진다.
// `getPriceRetryOnce`(BE-2) — 시세 획득만 일시 오류 1회 재시도한다. 정의는 build-plan 한 벌이다.
// `getOrderableCashRetryOnce`(BS) — 현금 검증의 주문가능현금 조회도 같은 규약으로 1회 재시도한다.
// `confirmSessionToday`(BA R4) — 오늘 정규장 세션 확인. 정의·사유 문장은 build-plan 한 벌이다.
import { confirmSessionToday, financialVerdict, oneShareBudget, getOrderableCashRetryOnce, getPriceRetryOnce, quoteIsLive, quoteLineViolations, screenStatus, sessionNotConfirmedText } from './build-plan.mjs'
import { CORE_WEIGHT_CAP, CORE_WEIGHT_EPS, coreSellProceedsKRW, coreTargetBudgetKRW, coreTargetWeights } from '../engine/coreIndex.mjs'
import { FACTOR_SET_VERSION, markSnapshotConsumed, TOP_N } from './core-monthly.mjs'
import { getFundamentals } from './financial-snapshot.mjs'
import { checkJudgment, LEADER_L1_KEY, leaderBudgetViolation, leaderCandidateViolations, leaderRefViolation } from '../engine/leaderL1.mjs'
import { checkEiSignal, EI_KEY, eiCandidateViolations, eiRefViolation } from '../engine/secondPullback.mjs'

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
 * 빈 `takeProfit`·`riskReward` 면제 술어 1벌 — 월간 보유(③ §4.5) ∨ 주도주 L1 키 ∧ 단기 매매 몫(DN-8 Q9 ⓐ)
 * ∨ 하락장 신고가 뒤 재눌림 키 ∧ 단기 매매 몫(EI Q2 ⓐ · 2026-11-18 사용자 승인). ⛔ 그 밖 키·몫 미상으로 넓히지 마라.
 * 배열 **누락**은 전부 거부한다(`undefined` 는 "폭이 없다" 가 아니라 "채우지 않았다"). L1·EI 는 각자 파일 대조를 함께 지나야 한다.
 */
function noTakeProfitAllowed(c) {
  const empty = Array.isArray(c?.takeProfit) && c.takeProfit.length === 0
  return empty && (c.capitalBucket === 'core' || (c.capitalBucket === 'satellite' && c.strategyKey === LEADER_L1_KEY) || (c.capitalBucket === 'satellite' && c.strategyKey === EI_KEY))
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
// EF R2·R3-3 — 월간 보유 **재조정 매수**(코어 몫 · `rebalance` 있음)는 국면 무관이라 이 4축 밖이다. 짝·수량·노출은 아래
//   재조정 검증(`coreRebalance` 짝 · 목표 수량 · 상한)이 국면과 무관하게 잰다. `rebalance` 없는 코어 후보는 하락장에서 거부한다.
//   ⛔ 이 면제를 단기 몫·몫 미상으로 넓히지 마라 — 운영규칙 3 예외의 범위는 여전히 허용 목록 4축이다.
const isCoreRebalanceBuy = (c) => c?.capitalBucket === 'core' && c?.rebalance !== undefined
const downtrendSatellites = Array.isArray(plan.candidates) ? plan.candidates.filter((c) => !isCoreRebalanceBuy(c)) : []
if (plan.regime === 'DOWNTREND' && downtrendSatellites.length > 0) {
  plan.candidates.forEach((c, i) => {
    if (isCoreRebalanceBuy(c)) return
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

// EF R1 — 월간 보유 재조정은 국면 무관이다(2026-11-17 사용자 승인 · EB V2). 옛 DN-3 C-2 의 "하락장 계획의
//   `coreRebalance` 거부" 를 지웠다 — 재조정 검증(짝·수량·노출·재시도 창)은 국면과 무관하게 아래에서 그대로 돈다.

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
    // EF R1 — 하락장 날의 월간 보유 재조정 매수는 국면 무관이다(전략 행 `allowed_regimes` 는 0031 CHECK 때문에 DOWNTREND 를
    //   담을 수 없다 · 데이터를 바꾸지 않고 여기서만 면제한다). ⛔ 면제를 재조정 아닌 후보·다른 국면으로 넓히지 마라.
    else if (!(plan.regime === 'DOWNTREND' && isCoreRebalanceBuy(c)) && (!Array.isArray(st.allowed_regimes) || !st.allowed_regimes.includes(plan.regime))) {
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

  // stopLoss
  //
  // ★ **월간 보유(`capitalBucket: 'core'`)는 손절선이 없어야 한다 — `null` 만 받는다** (DN-3 C-3 · 운영규칙 2 의 월간 보유 예외 ·
  //   2026-11-05 사용자 승인 Q4 ⓒ). 청산은 월간 재조정·일일 손실 한도 둘뿐이다. `undefined`(채우지 않음)·손절선 객체는 거부한다 —
  //   LLM 경로가 −8% 를 되살리는 문을 닫는다. ⛔ **단기 매매 몫의 손절 필수 검사는 한 줄도 완화하지 않는다**(`capitalBucket` 이
  //   null·옛 값·오타면 아래 필수 검사 그대로 · `G-DN17` 역주입).
  const sl = c.stopLoss
  if (c.capitalBucket === 'core') {
    if (sl !== null) push(at('stopLoss'), `월간 보유는 null 이어야 함 — 손절 없음(DN-3 C-3): ${JSON.stringify(sl ?? '누락')}`)
  } else {
    if (!sl || typeof sl.price !== 'number' || sl.price <= 0) push(at('stopLoss.price'), '양의 숫자여야 함')
    if (!sl || typeof sl.pct !== 'number' || sl.pct >= 0) push(at('stopLoss.pct'), '음수여야 함(예: -4)')
  }

  // takeProfit
  //
  // ★ **코어(월간 트랙)와 주도주 L1 단기 매매 후보만 빈 배열을 허용한다** (③ §4.5 · DN-8). 코어의 청산 신호는 월간 리밸런싱
  //   탈락이지 익절선이 아니다 — 없는 익절선을 지어내면 그 값이 손절·R:R 과 함께 계획에
  //   실려 거짓이 된다. **배열 자체의 누락은 코어도 거부한다**: `undefined` 는 "폭이 없다"
  //   가 아니라 "채우지 않았다" 이고, 두 상태를 같게 보면 LLM 경로의 누락이 조용히 통과한다.
  //   `evaluateHolding`·`rollover-lines` 는 `takeProfit?.[0]` 이라 빈 배열이 안전하다(DN-3 C-3 이후 코어는 손절도 없다).
  //   DN-8 Q9 ⓐ(2026-11-09 사용자 승인) — 주도주 L1 키 ∧ 단기 매매 몫 후보도 빈 배열을 받는다(이익 실현 = 주간 교체 매도).
  //   그 예외는 아래 L1 대조(판정 파일 · R8-2)를 통과한 후보만 얻는다. ⛔ 다른 키·몫 미상(`null`)으로 넓히지 마라.
  const tp = c.takeProfit
  const noTakeProfit = noTakeProfitAllowed(c)
  if (!Array.isArray(tp) || (tp.length < 1 && !noTakeProfit)) {
    push(at('takeProfit'), '최소 1개 필요 (빈 배열은 capitalBucket=core 와 주도주 L1 단기 매매 후보만 허용 — ③ §4.5 · DN-8)')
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

/** §4.3-D 화이트리스트. **③·④·⑤ 가 code 를 추가할 때는 스펙 개정을 거친다**(§11-D-4). */
const VALID_WARNING_CODES = new Set([
  'CORE_CYCLE_SKIPPED',
  'CORE_QUOTE_STALE',
  'CORE_NEW_ENTRY_BLOCKED',
  'SETTINGS_UNSET',
  // ③ 월간 트랙 (§4.3). **이 목록은 세 곳이 함께 갖는다** — 여기 · ③ §4.3 표 ·
  // `.claude/agents/trade-strategist.md` 의 프롬프트. 한 곳만 고치면 LLM 경로가 거부된다.
  'CORE_MASTER_STALE',
  'CORE_FACTOR_STALE',
  'CORE_FORCED_REBALANCE',
  // (옛 CA R5 의 CORE_REBALANCE_PENDING 은 DN-3 C-2 재조정이 편성 보류를 흡수하며 만드는 곳이 없어 뺐다.)
])
const VALID_SEVERITIES = new Set(['block', 'warn', 'info'])
const VALID_BUCKETS = new Set(['core', 'satellite'])
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/

const warningsOf = (pl) => (Array.isArray(pl.warnings) ? pl.warnings : [])
const coreCandidates = (pl) =>
  (Array.isArray(pl.candidates) ? pl.candidates : []).filter((c) => c?.capitalBucket === 'core')
// DN-3 C-2 — 재조정 전 종목 목록(형식 검사는 `validateCoreRebalance`). 배열이 아니면 빈 목록 — 존재 여부 판정에만 쓴다.
const rebalanceItems = (pl) => (Array.isArray(pl.coreRebalance?.items) ? pl.coreRebalance.items : [])
/** 재조정 매도 예상 대금(시가 × 매도 수량) — 같은 계획의 매수가 쓰는 현금의 원천. 형식이 어긋난 항목은 0(지어내지 않는다). */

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
    // tickers 는 조건부 필수(§4.3-D) — 어느 종목 때문인지 모르면 사후 감사가 불가능하다.
    const needsTickers = w.code === 'CORE_CYCLE_SKIPPED' || w.code === 'CORE_QUOTE_STALE'
    if (w.tickers !== undefined || needsTickers) {
      if (!Array.isArray(w.tickers) || w.tickers.length === 0) {
        push(at('tickers'), `${w.code} 는 비어 있지 않은 배열이 필요함`)
      }
    }
  }
}

function validateCapitalPlan(pl) {
  const cp = pl.capitalPlan
  if (!cp || typeof cp !== 'object') {
    push('capitalPlan', '필수 — 코어/새틀라이트 예산 근거 없이 계획을 저장하지 않는다')
    return
  }
  const at = (f) => `capitalPlan.${f}`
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
  const finiteGte0 = (f) => {
    const v = cp[f]
    if (!Number.isFinite(v) || v < 0) {
      push(at(f), `0 이상 숫자여야 함: ${v}`)
      return false
    }
    return true
  }

  const pctsOk = intIn('corePct', 0, 100) && intIn('satellitePct', 0, 100)
  if (pctsOk && cp.corePct + cp.satellitePct > 100) {
    push(at('corePct+satellitePct'), `100 이하여야 함: ${cp.corePct + cp.satellitePct}`)
  }
  if (typeof cp.unsetFallback !== 'boolean') push(at('unsetFallback'), `boolean 이어야 함: ${cp.unsetFallback}`)
  if (typeof cp.coreCycleSkipped !== 'boolean') {
    push(at('coreCycleSkipped'), `boolean 이어야 함: ${cp.coreCycleSkipped}`)
  }
  const budgetsOk =
    finiteGte0('coreBudgetKRW') &&
    finiteGte0('satelliteBudgetKRW') &&
    finiteGte0('coreExposureCapKRW') &&
    finiteGte0('regimeSatelliteCapKRW') &&
    finiteGte0('coreNewEntryCapKRW')
  const mult = cp.regimeMultiplier
  const multOk = Number.isFinite(mult) && mult >= 0 && mult <= 1
  if (!multOk) push(at('regimeMultiplier'), `0~1 이어야 함: ${mult}`)
  // ④ §8.4 (`money:`) — **상한 100 을 건다.** `>= 0` 만 보면 손편집된 `150` 이 그대로 통과하고
  // `risk.mjs` 의 동시보유 상한이 사실상 해제된다. `exposure_pct` 와 같은 계약이다.
  // (비수치 손상은 `computeCapitalPlan` 이 이미 0 으로 접어 여기 도달하지 않는다 — 상한 0 =
  //  진입 없음이라 안전 방향이고, 이 게이트가 잡는 것은 "수치이면서 범위 밖" 인 경우다.)
  const maxPosOk = intIn('regimeMaxPositions', 0, 100)

  // ④ §8.3 — 국면 노출 상한 스냅샷. 선행 검증이 실패하면 파생 검사를 돌리지 않는다
  // (`Math.floor(NaN) !== NaN` 이 항상 참이라 같은 원인으로 에러가 2건 찍힌다 · `pctsOk` 패턴).
  const expOk = intIn('regimeExposurePct', 0, 100)

  if (budgetsOk && pctsOk && typeof cp.unsetFallback === 'boolean') {
    // 두 분기가 **같은 식**이다 — 미설정 모드는 `satelliteBudgetKRW === base` 라
    // `min(base, cap)` 과 값이 같다. 한쪽만 고쳐지는 것을 막으려고 식을 하나로 둔다.
    const expSatCap = expOk
      ? Math.min(cp.unsetFallback ? base : cp.satelliteBudgetKRW, Math.floor((base * cp.regimeExposurePct) / 100))
      : null
    if (cp.unsetFallback) {
      // 미설정 모드(§6.1)의 대체값. 정상 모드 산식(floor(base × 0 / 100) = 0)과 어긋나므로
      // **분기 자체를 값으로 검증한다** — 우회 경로를 하나만 두는 것이 불변식 7이다.
      if (cp.corePct + cp.satellitePct !== 0) {
        push(at('unsetFallback'), `true 인데 corePct+satellitePct=${cp.corePct + cp.satellitePct} (0 이어야 함)`)
      }
      if (cp.coreBudgetKRW !== 0) push(at('coreBudgetKRW'), `미설정 모드에서는 0 이어야 함: ${cp.coreBudgetKRW}`)
      if (cp.satelliteBudgetKRW !== base) {
        push(at('satelliteBudgetKRW'), `미설정 모드에서는 기준자산(${base})과 같아야 함: ${cp.satelliteBudgetKRW}`)
      }
      if (cp.coreExposureCapKRW !== 0) {
        push(at('coreExposureCapKRW'), `미설정 모드에서는 0 이어야 함: ${cp.coreExposureCapKRW}`)
      }
      // ④ §8.3 — 미설정 모드에서도 국면 노출 상한은 걸린다. 상한이 기준자산 **이하**가 되므로
      // 옛 등호 검사(`=== base`)를 그대로 두면 미설정 사용자의 정상 계획이 통째로 거부된다.
      if (expOk && cp.regimeSatelliteCapKRW !== expSatCap) {
        push(at('regimeSatelliteCapKRW'), `미설정 모드 상한 ${expSatCap} 과 어긋남: ${cp.regimeSatelliteCapKRW}`)
      }
    } else {
      const expCore = Math.floor((base * cp.corePct) / 100)
      const expSat = Math.floor((base * cp.satellitePct) / 100)
      if (Math.abs(cp.coreBudgetKRW - expCore) > KRW_TOL) {
        push(at('coreBudgetKRW'), `기준자산×${cp.corePct}% = ${expCore} 와 어긋남: ${cp.coreBudgetKRW}`)
      }
      if (Math.abs(cp.satelliteBudgetKRW - expSat) > KRW_TOL) {
        push(at('satelliteBudgetKRW'), `기준자산×${cp.satellitePct}% = ${expSat} 와 어긋남: ${cp.satelliteBudgetKRW}`)
      }
      if (multOk) {
        const expCap = Math.floor(cp.coreBudgetKRW * mult)
        if (Math.abs(cp.coreExposureCapKRW - expCap) > KRW_TOL) {
          push(at('coreExposureCapKRW'), `코어 몫×배율 ${mult} = ${expCap} 와 어긋남: ${cp.coreExposureCapKRW}`)
        }
      }
      // ④ §8.3 — 미설정 분기와 같은 식이다(위 `expSatCap` 주석).
      if (expOk && Math.abs(cp.regimeSatelliteCapKRW - expSatCap) > KRW_TOL) {
        push(
          at('regimeSatelliteCapKRW'),
          `새틀라이트 몫과 국면 상한의 min(${expSatCap}) 과 어긋남: ${cp.regimeSatelliteCapKRW}`,
        )
      }
    }
    if (cp.regimeSatelliteCapKRW > cp.satelliteBudgetKRW + KRW_TOL) {
      push(at('regimeSatelliteCapKRW'), `새틀라이트 몫(${cp.satelliteBudgetKRW})을 넘음: ${cp.regimeSatelliteCapKRW}`)
    }
    // 불변식 4의 마지막 고리. DB 의 settings_pct_sum CHECK 는 settings 편집만 잡을 뿐
    // 계획 파일 자체는 안 잡는다 — 어느 한 지점에서라도 사라지면 전 체인이 무너진다.
    if (cp.coreBudgetKRW + cp.satelliteBudgetKRW > base + KRW_TOL) {
      push(
        at('coreBudgetKRW+satelliteBudgetKRW'),
        `기준자산(${base})을 넘음: ${cp.coreBudgetKRW + cp.satelliteBudgetKRW}`,
      )
    }
  }

  // BY R3 — 후보 수 상한은 **몫별**이다. 국면 상한은 단기 매매 후보만 세고, 월간 보유 후보는
  // `coreMaxPositions` 로 센다(데몬 `evaluateEntry`·build-plan 빈 슬롯과 같은 규약 — 한쪽만 되돌리면
  // 계획은 통과하는데 데몬이 거부한다).
  // `coreMaxPositions` 는 **있으면** 1~TOP_N 정수 · **없으면** 월간 보유 후보가 있을 때만 거부한다 —
  // 휴면 LLM 경로의 미설정 템플릿(코어 0건)을 깨지 않는다. 룰 경로는 항상 싣는다.
  const cands = Array.isArray(pl.candidates) ? pl.candidates : []
  const coreN = coreCandidates(pl).length
  const satN = cands.length - coreN
  if (maxPosOk && satN > cp.regimeMaxPositions) {
    // build-plan 은 절차 4 로 자르지만 LLM 경로는 그 알고리즘을 돌지 않는다.
    push('candidates', `국면 포지션 상한 ${cp.regimeMaxPositions}건 초과: 단기 매매 후보 ${satN}건`)
  }
  if (cp.coreMaxPositions === undefined) {
    if (coreN > 0) push(at('coreMaxPositions'), `월간 보유 후보가 있는데 coreMaxPositions 가 없다 (${coreN}건)`)
  } else if (intIn('coreMaxPositions', 1, TOP_N) && coreN > cp.coreMaxPositions) {
    push('candidates', `월간 보유 상한 ${cp.coreMaxPositions}건 초과: 월간 보유 후보 ${coreN}건`)
  }

  // 사이클 fail-closed 양방향 정합 (§11-B-1-fc)
  const skipWarns = warningsOf(pl).filter((w) => w?.code === 'CORE_CYCLE_SKIPPED')
  if (cp.coreCycleSkipped === true) {
    if (cp.coreReservedByHoldings !== null) {
      push(at('coreReservedByHoldings'), `사이클 skip 이면 null 이어야 함 (값 확정 불가): ${cp.coreReservedByHoldings}`)
    }
    if (cp.coreNewEntryCapKRW !== 0) {
      push(at('coreNewEntryCapKRW'), `사이클 skip 이면 0 이어야 함: ${cp.coreNewEntryCapKRW}`)
    }
    if (skipWarns.length !== 1) {
      push('warnings', `CORE_CYCLE_SKIPPED 가 정확히 1건이어야 함: ${skipWarns.length}건`)
    } else if (skipWarns[0].severity !== 'block') {
      push('warnings', `CORE_CYCLE_SKIPPED 의 severity 는 block 이어야 함: ${skipWarns[0].severity}`)
    }
    if (coreCandidates(pl).length > 0) {
      push('candidates', `사이클 skip 인데 코어 후보가 ${coreCandidates(pl).length}건 담겼다 — 신규 코어 편성 금지`)
    }
  } else if (cp.coreCycleSkipped === false) {
    const reserved = cp.coreReservedByHoldings
    if (!Number.isInteger(reserved) || reserved < 0) {
      push(at('coreReservedByHoldings'), `0 이상 정수여야 함: ${reserved}`)
    } else if (Number.isFinite(cp.coreExposureCapKRW) && Number.isFinite(cp.coreNewEntryCapKRW)) {
      const expect = Math.max(0, cp.coreExposureCapKRW - reserved)
      if (cp.coreNewEntryCapKRW !== expect) {
        push(at('coreNewEntryCapKRW'), `max(0, ${cp.coreExposureCapKRW} − ${reserved}) = ${expect} 와 어긋남: ${cp.coreNewEntryCapKRW}`)
      }
    }
    if (skipWarns.length > 0) {
      push('warnings', 'coreCycleSkipped=false 인데 CORE_CYCLE_SKIPPED 경고가 있다 (양방향 정합 위반)')
    }
  }
}

function validateCapitalBucket(pl) {
  const cands = Array.isArray(pl.candidates) ? pl.candidates : []
  const coreTickers = new Set()
  const satTickers = new Set()
  const perName = [] // 후보 AC — 종목당 상한 검사용. 상한이 `baseEquityKRW` 기준이라 아래 caps 가드 뒤에서 본다.
  let coreSum = 0
  let satSum = 0
  for (let i = 0; i < cands.length; i++) {
    const c = cands[i]
    const at = (f) => `candidates[${i}].${f}`
    if (!VALID_BUCKETS.has(c?.capitalBucket)) {
      push(at('capitalBucket'), `core/satellite 여야 함: ${c?.capitalBucket} — 누락을 통과시키지 않는다`)
      continue
    }
    if (typeof c.strategyKey !== 'string' || !c.strategyKey) {
      push(at('strategyKey'), `비어 있지 않은 문자열이어야 함: ${c.strategyKey}`)
    }
    const budget = Number(c.budgetKRW)
    if (!Number.isFinite(budget)) continue // budgetKRW 자체의 오류는 위 후보 루프가 이미 잡았다
    perName.push({ i, ticker: c.ticker, budget })
    if (c.capitalBucket === 'core') {
      coreTickers.add(String(c.ticker))
      coreSum += budget
    } else {
      satTickers.add(String(c.ticker))
      satSum += budget
    }
  }

  // D-8: 같은 종목이 두 몫에서 예산을 받으면 노출이 이중 계상된다.
  const dup = [...coreTickers].filter((t) => satTickers.has(t))
  if (dup.length) push('candidates', `코어·새틀라이트에 같은 종목이 있다 (D-8 위반): ${dup.join(', ')}`)

  const cp = pl.capitalPlan
  // ★ **`coreNewEntryCapKRW` 를 반드시 넣는다** (③ §7.3.1 규칙 3). 없거나 NaN 이면
  //   `coreSum > NaN` 이 **항상 false** 라 아래 상한 검증이 조용히 통과한다 — 고치려던
  //   구멍보다 나쁘다. `validateCapitalPlan` 이 같은 필드를 따로 보지만 **두 함수의 실행
  //   순서에 안전을 의존시키지 않는다.**
  //   `coreExposureCapKRW` 는 빼지 않는다 — §7-A 의 `coreBudget × 배율` 산식 검증이 계속 쓴다.
  const caps = [cp?.coreExposureCapKRW, cp?.coreNewEntryCapKRW, cp?.regimeSatelliteCapKRW, cp?.baseEquityKRW]
  if (!caps.every(Number.isFinite)) {
    // ★ 여기서 `?? 0` 으로 접으면 `0+0 ≤ 0` 이 항상 참이 되어 **거짓 보증**이 된다.
    //   상한을 모르면 예산 합계를 검증할 수 없고, 검증할 수 없으면 통과시키지 않는다.
    push('capitalPlan', '예산 상한 필드가 없어 후보 예산 합계를 검증할 수 없다 — 계획을 거부한다')
    return
  }
  // ★ 후보 AC (2026-09-13 · ⚠️ money) — **종목당** 비중 상한. 합계 상한 3종은 포트폴리오 축이라
  //   `max_positions = 1` + `position_size_pct = 100` 조합을 **전부 통과시킨다**(미설정 모드에서는
  //   `regimeSatelliteCapKRW === baseEquityKRW` 다). 분산의 하한은 여기서만 보장된다.
  //   ⚠️ **`caps.every(Number.isFinite)` 가드 뒤에 둔다** — `baseEquityKRW` 가 NaN 이면 `>` 비교가
  //   항상 false 라 조용히 통과한다(바로 위 `coreNewEntryCapKRW` 주석이 지불한 것과 같은 유형).
  //   ⛔ 분모를 `satelliteBudgetKRW` 로 바꾸지 마라 — `budgetKRW` 의 정의(`build-plan.mjs` 의
  //   `baseEquityKRW × positionSizePct / 100`)와 갈라져 같은 설정이 모드에 따라 다르게 판정된다.
  //   ⛔ `capitalBucket` 으로 가리지 마라 — 코어는 `floor(coreBudgetKRW / coreMaxPositions)` 라
  //   `corePct ≤ 20 × coreMaxPositions` 이면 상한 아래이고(BY R4), 그 조합을 넘긴 손편집은
  //   여기서 공짜로 잡힌다(계획 전체 거부 · clamp 하지 않는다).
  //   ⚠️ **여기에는 `KRW_TOL` 을 붙이지 않는다 — 아래 세 검사와 다른 축이다.** 그쪽은 floor 된
  //   값들의 **합계**라 1원 오차가 자연스럽지만, 이쪽은 단일 값을 **같은 산식**의 상한과 잰다
  //   (`budgetKRW` 도 `cap` 도 `floor(base × pct/100)` 이라 비중이 20 이면 정확히 같은 값이다).
  //   근거 없는 허용오차는 상한을 1원 올릴 뿐이다.
  const perNameCapKRW = Math.floor((cp.baseEquityKRW * MAX_POSITION_SIZE_PCT) / 100)
  for (const { i, ticker, budget } of perName) {
    if (budget > perNameCapKRW) {
      push(
        `candidates[${i}].budgetKRW`,
        `${ticker} 예산(${budget})이 종목당 상한(${perNameCapKRW} = 기준자산의 ${MAX_POSITION_SIZE_PCT}%)을 넘음`,
      )
    }
  }
  // ★ 기준은 **신규 코어 상한**이다 (③ §7.3.1 · ③-1 · ⚠️ money). `coreExposureCapKRW` 는
  //   기보유 코어를 포함한 **전체** 노출 상한이라, 그것으로 신규 예산만 재면 `기보유 + 신규`
  //   가 상한을 넘는 계획이 통과한다(이중 계상). 룰 경로(`allocateCandidates`)는 이미 좁은
  //   값으로 자르고 있었고, 벌어진 것은 **LLM 경로**뿐이었다.
  //   DN-3 C-2 — 재조정 계획은 같은 계획의 매도가 비우는 자리까지 산다. 그래서 매수 합계의 기준이 **노출 상한 자체**다 —
  //   재조정 **후** 노출(Σ 목표 수량 × 시가)이 상한 이하인지는 `validateCoreRebalance` 가 따로 잰다(둘 다 거부만 한다).
  const coreCap = rebalanceItems(pl).length > 0 ? cp.coreExposureCapKRW : cp.coreNewEntryCapKRW
  if (coreSum > coreCap + KRW_TOL) {
    push('candidates', `코어 예산 합계(${coreSum})가 ${rebalanceItems(pl).length > 0 ? '코어 노출' : '신규 코어'} 상한(${coreCap})을 넘음`)
  }
  if (satSum > cp.regimeSatelliteCapKRW + KRW_TOL) {
    push('candidates', `새틀라이트 예산 합계(${satSum})가 새틀라이트 상한(${cp.regimeSatelliteCapKRW})을 넘음`)
  }
  // 위 둘과 같은 기준으로 통일한다 — 두 기준이 섞이면 어느 쪽이 참인지 다음 사람이 헤맨다.
  if (coreSum + satSum > coreCap + cp.regimeSatelliteCapKRW + KRW_TOL) {
    push('candidates', `총 예산(${coreSum + satSum})이 두 상한의 합을 넘음`)
  }
  // 부등식 체인의 마지막 고리 (불변식 4)
  if (coreSum + satSum > cp.baseEquityKRW + KRW_TOL) {
    push('candidates', `총 예산(${coreSum + satSum})이 기준자산(${cp.baseEquityKRW})을 넘음`)
  }
}

/**
 * ③ §7.3 — 월경계 트리거 게이트 (② §11-D-1 계약을 실제로 잠근다).
 *
 * **이 검증이 없으면 daily build-plan 이 매일 새 코어를 연다** — 월간 트랙이 회전율만 올린
 * 일간 전략이 되고, ② §11-B-2 의 "시가 변동 요동은 월경계 트리거가 흡수한다" 근거가 통째로
 * 무너진다.
 *
 * `severity: 'block'` 인 `CORE_MASTER_STALE` 은 여기서 계획을 막지 않는다(③ §4.3 C6) —
 * 그것은 **사용자 알림 축**이고, 안전 축은 build-plan 이 이미 코어 후보 0건으로 끝냈다.
 * 여기서 거부하면 그날의 새틀라이트 편성까지 함께 잃는다(안전 축 초과 반응).
 */
function validateMonthlyTrigger(pl) {
  const cp = pl.capitalPlan
  const forced = cp?.forcedRebalance
  const forcedWarns = warningsOf(pl).filter((w) => w?.code === 'CORE_FORCED_REBALANCE')

  if (forced !== undefined && typeof forced !== 'boolean') {
    push('capitalPlan.forcedRebalance', `boolean 이어야 함 (없으면 false): ${forced}`)
  }
  // 양방향 정합 — 플래그만 있고 근거가 없으면 사후 감사가 불가능하고, 근거만 있고 플래그가
  // 없으면 아래 트리거 게이트가 우회된 사실이 계획에 남지 않는다.
  if (forced === true && forcedWarns.length !== 1) {
    push('warnings', `forcedRebalance=true 이면 CORE_FORCED_REBALANCE 가 정확히 1건이어야 함: ${forcedWarns.length}건`)
  }
  if (forced !== true && forcedWarns.length > 0) {
    push('warnings', 'forcedRebalance 가 아닌데 CORE_FORCED_REBALANCE 경고가 있다 (양방향 정합 위반)')
  }

  const cores = coreCandidates(pl)
  // 규칙 3 — coreScoring 은 코어 후보가 없으면 선택 필드다. DN-3 C-2 — 매도만 있는 재조정 계획도 코어 계획이다.
  const nItems = rebalanceItems(pl).length
  if (cores.length === 0 && nItems === 0 && pl.coreRebalance === undefined) return

  // 규칙 1 (재시도 창 · 5회차 B6) — asOfDate 는 위에서 오늘(KST)로 강제됐다.
  //
  // ★ 게이트의 목적은 *"달력의 특정 하루에만 산다"* 가 아니라 **"월 1회를 넘겨 사지
  //   않는다"** 다. 4회차의 "첫 거래일만" 은 §7.5 의 자동 재시도(조달 실패를 며칠 안에
  //   흡수한다)와 정면으로 충돌했다 — 재시도가 성공해도 그 계획이 통과할 길이 없었다.
  //   넓어진 창의 대가는 아래 규칙 2 의 스냅샷 대조가 되갚는다.
  const ordinal = tradingDayOrdinalInMonth()
  if (!(ordinal >= 1 && ordinal <= CORE_REFRESH_MAX_ORDINAL) && forced !== true) {
    push(
      'candidates',
      `그 달의 ${ordinal || '거래일이 아닌'}번째 거래일인데 코어 후보 ${cores.length}건 · 재조정 ${nItems}건이 담겼다 — ` +
        `신규 코어 편성은 1~${CORE_REFRESH_MAX_ORDINAL}번째 거래일(재시도 창)에만 한다 ` +
        '(강제 리밸런싱은 capitalPlan.forcedRebalance=true 로 표기한다)',
    )
  }

  const cs = pl.coreScoring
  if (!cs || typeof cs !== 'object') {
    push('coreScoring', '코어 후보가 있으면 필수 — 어느 달의 어느 유니버스로 뽑았는지 없이 저장하지 않는다')
    return
  }
  const monthKey = todayIso.slice(0, 7) // asOfDate 는 위에서 오늘로 강제됐다
  if (cs.monthKey !== monthKey) push('coreScoring.monthKey', `이번 달(${monthKey})과 불일치: ${cs.monthKey}`)
  if (!Number.isInteger(cs.universeSize) || cs.universeSize <= 0) {
    push('coreScoring.universeSize', `양의 정수여야 함: ${cs.universeSize}`)
  }
  // §6.6 (B2) — `universeSize` 와 **별 필드**다. 전에는 99 만 적으면서 3종목을 채점했다.
  if (!Number.isInteger(cs.scoredCount) || cs.scoredCount <= 0) {
    push('coreScoring.scoredCount', `양의 정수여야 함(실제 채점된 종목 수): ${cs.scoredCount}`)
  }

  // 규칙 2 (스냅샷 대조 · 5회차 B6) — **LLM 이 만들 수 없는 파일과 맞춘다.**
  //
  // ★ 형식 검사만으로는 `capitalBucket: 'core'` 와 `coreScoring` 을 지어낸 계획이 그대로
  //   통과한다(리뷰 권고 P2 · 코어는 takeProfit·riskReward 를 면제받으므로 이득이 크다).
  //   `cache/factors/latest.json` 은 §7.2.A 장후 편성만 쓴다. **`consumedOnDate` 를 찍는
  //   주체는 이 파일이다**(§7.3.2 · 아래 `markSnapshotConsumed` 호출) — build-plan 은 읽기만
  //   한다. 여기서 build-plan 을 의심하지 마라: 소비를 acceptance 경계로 옮긴 것이 5회차
  //   조치이고, 그래서 이 계획이 거부되면 소비가 남지 않는다.
  let snap = null
  try {
    snap = JSON.parse(readFileSync(cachePath('factors', 'latest.json'), 'utf8'))
  } catch (e) {
    push('coreScoring', `팩터 스냅샷(cache/factors/latest.json)을 읽을 수 없어 코어 후보를 검증할 수 없다: ${e.message}`)
    return
  }
  if (snap?.monthKey !== monthKey || snap?.monthKey !== cs.monthKey) {
    push('coreScoring.monthKey', `스냅샷(${snap?.monthKey})·계획(${cs.monthKey})·오늘(${monthKey}) 3자 불일치`)
  }
  // 후보 CA R6 — 데몬이 `plan.coreScoring` 을 포지션 세대(`coreGen`)로 굳힌다. 그 값이 스냅샷 세대와 같다는
  // 것을 마지막 게이트가 보증한다(룰 경로는 항상 같다 · 휴면 LLM 경로 방어). 다르면 탈락 판정이 거짓이 된다.
  if (cs.asOfDate !== snap?.coreScoring?.asOfDate) {
    push('coreScoring.asOfDate', `스냅샷과 세대 불일치 — 계획 ${cs.asOfDate} · 스냅샷 ${snap?.coreScoring?.asOfDate}`)
  }
  // 후보 Y-6 — 규칙 1 의 재시도 창 우회(`forced`)도 스냅샷과 맞춘다. 룰 경로는 build-plan 이
  // `snap.forcedRebalance` 에서 파생해 항상 같다 · 손으로 쓴 초안이 플래그만 붙여 창 밖에 코어를 사는 길을 닫는다.
  if (forced === true && snap?.forcedRebalance !== true) {
    push('capitalPlan.forcedRebalance', '스냅샷에 강제 리밸런싱 요청이 없는데 계획이 재시도 창을 우회했다')
  }
  // `null`(아직 미소비)이 **정상**이다 — 소비 표기는 이 스크립트가 검증을 통과한 뒤에
  // 찍는다(§7.3.2). 막는 것은 **어제 이전에 소비된 스냅샷의 재사용** 하나다.
  const consumedOnDate = snap?.consumedOnDate ?? null
  if (consumedOnDate !== null && consumedOnDate !== todayIso) {
    push(
      'coreScoring',
      `스냅샷이 이미 ${consumedOnDate} 에 소비됐다 (계획일 ${todayIso}) — 그 달 코어는 이미 편성됐다`,
    )
  }
  const snapTickers = new Set((Array.isArray(snap?.scored) ? snap.scored : []).map((x) => String(x?.ticker)))
  const outside = cores.map((c) => String(c.ticker)).filter((t) => !snapTickers.has(t))
  if (outside.length > 0) {
    push('candidates', `팩터 스냅샷에 없는 종목이 코어로 담겼다: ${outside.join(', ')}`)
  }
  const topN = cs.topN
  if (!Number.isInteger(topN) || topN <= 0) {
    push('coreScoring.topN', `양의 정수여야 함: ${topN}`)
  } else {
    for (const c of cores) {
      if (!Number.isInteger(c.factorRank) || c.factorRank < 1 || c.factorRank > topN) {
        push(`candidates[${c.ticker}].factorRank`, `1~${topN} 정수여야 함: ${c.factorRank}`)
      }
      if (!Number.isFinite(c.factorScore) || c.factorScore < 0 || c.factorScore > 1) {
        push(`candidates[${c.ticker}].factorScore`, `0~1 이어야 함: ${c.factorScore}`)
      }
    }
  }
  validateCoreRebalance(pl, snap)
}

/**
 * DN-3 C-2 — 월간 보유 전 종목 재조정 검증. **거부만 한다**(clamp·수량 조정 금지 · `AC` 와 같은 결).
 *
 * 비중은 스냅샷(장후 KRX · LLM 이 만들 수 없는 파일)에서 `coreTargetWeights` 로 **다시 낸 값과 비트 단위로 같아야** 한다 —
 * build-plan 이 쓴 함수와 같은 함수다(사본 금지). 그 위에 축을 따로 잰다: 종목당 비중 ≤ 20%(코어 예산 대비) ·
 * 비중 합 ≤ 1 · 목표 금액 ≤ 기준자산의 20%(`MAX_POSITION_SIZE_PCT` · ⛔ `KRW_TOL` 없음 — 단일 값을 같은 산식의 상한과 잰다) ·
 * 재조정 후 노출 ≤ 코어 노출 상한 · 목표 수량 = floor(상한 × 비중 ÷ 시가)(매수가 게이트에 막힌 보유는 보유 그대로) ·
 * 매수 후보(`rebalance`)와 목록의 수량·예산 일치.
 * ⚠️ 상한 필드가 유한할 때만 판정한다 — NaN 이면 `>` 비교가 항상 false 라 조용히 통과한다(`caps` 가드와 같은 이유).
 */
function validateCoreRebalance(pl, snap) {
  const cp = pl.capitalPlan
  const cores = coreCandidates(pl)
  if (snap?.coreScoring?.factorSetVersion !== FACTOR_SET_VERSION || pl.coreScoring?.factorSetVersion !== FACTOR_SET_VERSION) {
    push(
      'coreScoring.factorSetVersion',
      `시총 스냅샷 형식(v${FACTOR_SET_VERSION})이 아니다 — 스냅샷 v${snap?.coreScoring?.factorSetVersion} · 계획 v${pl.coreScoring?.factorSetVersion}`,
    )
    return
  }
  const items = pl.coreRebalance?.items
  if (!Array.isArray(items) || items.length === 0) {
    push('coreRebalance.items', '월간 보유 계획에는 재조정 목록이 필수다(1건 이상)')
    return
  }
  if (cp?.coreCycleSkipped === true) push('coreRebalance', '코어 사이클 skip 인데 재조정 목록이 있다 — 월간 보유 편성 금지')
  const cap = cp?.coreExposureCapKRW
  if (!Number.isFinite(cap) || !Number.isFinite(cp?.baseEquityKRW)) {
    push('capitalPlan', '코어 노출 상한·기준자산이 없어 재조정 목록을 검증할 수 없다 — 계획을 거부한다')
    return
  }
  const targets = coreTargetWeights(snap.scored, cp.coreMaxPositions)
  if (!targets) {
    push('coreRebalance', `스냅샷에서 목표 비중을 다시 낼 수 없다 (상한 ${cp.coreMaxPositions} · 스냅샷 순위·시총 손상)`)
    return
  }
  const expW = new Map(targets.map((t) => [t.ticker, t.weight]))
  const perNameCapKRW = Math.floor((cp.baseEquityKRW * MAX_POSITION_SIZE_PCT) / 100)
  const seen = new Map()
  let wSum = 0
  let after = 0
  items.forEach((it, i) => {
    const at = (f) => `coreRebalance.items[${i}].${f}`
    const t = String(it?.ticker ?? '')
    if (!/^\d{6}$/.test(t)) return push(at('ticker'), `6자리 숫자여야 함: ${it?.ticker}`)
    if (seen.has(t)) return push(at('ticker'), `중복 종목: ${t}`)
    seen.set(t, it)
    if (!Number.isInteger(it.baseQty) || it.baseQty < 0) return push(at('baseQty'), `0 이상 정수여야 함: ${it.baseQty}`)
    if (!Number.isInteger(it.targetQty) || it.targetQty < 0) return push(at('targetQty'), `0 이상 정수여야 함: ${it.targetQty}`)
    if (!(Number.isFinite(it.refPrice) && it.refPrice > 0)) return push(at('refPrice'), `양수여야 함(당일 시가): ${it.refPrice}`)
    if (!Number.isFinite(it.weight) || it.weight < 0) return push(at('weight'), `0 이상이어야 함: ${it.weight}`)
    if (it.weight > CORE_WEIGHT_CAP + CORE_WEIGHT_EPS) {
      return push(at('weight'), `종목당 비중 ${it.weight} 이 상한 ${CORE_WEIGHT_CAP}(코어 예산 대비)을 넘음`)
    }
    wSum += it.weight
    const w = expW.has(t) ? expW.get(t) : 0 // 목표 밖(보유만) = 비중 0
    if (it.weight !== w) push(at('weight'), `스냅샷에서 다시 낸 비중 ${w} 과 다름: ${it.weight}`)
    if (w === 0 && it.baseQty === 0) push(at('ticker'), `목표에도 보유에도 없는 종목: ${t}`)
    const value = it.targetQty * it.refPrice
    after += value
    if (value > perNameCapKRW) {
      push(at('targetQty'), `${t} 목표 금액(${value})이 종목당 상한(${perNameCapKRW} = 기준자산의 ${MAX_POSITION_SIZE_PCT}%)을 넘음`)
    }
    const want = Math.floor(coreTargetBudgetKRW(cap, it.weight) / it.refPrice)
    const blockedHold = typeof it.buyBlocked === 'string' && it.targetQty === it.baseQty && it.baseQty < want
    if (it.targetQty !== want && !blockedHold) {
      push(at('targetQty'), `목표 수량 ${want}주(상한 ${cap} × 비중 ÷ 시가 ${it.refPrice})와 다름: ${it.targetQty}`)
    }
  })
  // 리뷰 권고 4 — 목록 밖 월간 보유(시세 미확정)의 관측 노출도 재조정 후 노출에 더한다. 값을 모르는 보유가 있으면
  //   상한 이하를 증명할 수 없으므로 월간 보유 매수가 담긴 계획을 거부한다(매도만 있는 계획은 통과).
  const out = pl.coreRebalance?.heldUnpriced ?? []
  if (!Array.isArray(out)) {
    push('coreRebalance.heldUnpriced', '배열이어야 함')
  } else {
    let unknownOut = false
    out.forEach((h, i) => {
      const at = (f) => `coreRebalance.heldUnpriced[${i}].${f}`
      if (!/^\d{6}$/.test(String(h?.ticker ?? ''))) return push(at('ticker'), `6자리 숫자여야 함: ${h?.ticker}`)
      if (seen.has(String(h.ticker))) return push(at('ticker'), `재조정 목록과 겹친다: ${h.ticker}`)
      if (h.valueKRW === null) unknownOut = true
      else if (!Number.isInteger(h.valueKRW) || h.valueKRW < 0) return push(at('valueKRW'), `0 이상 정수 또는 null 이어야 함: ${h.valueKRW}`)
      else after += h.valueKRW
    })
    if (unknownOut && cores.length > 0) push('coreRebalance.heldUnpriced', `노출을 모르는 월간 보유가 있는데 매수 후보가 ${cores.length}건 담겼다 — 상한 이하를 증명할 수 없다`)
  }
  if (wSum > 1 + CORE_WEIGHT_EPS * items.length) push('coreRebalance', `비중 합 ${wSum} 이 1 을 넘음`)
  // 재조정 후 노출 상한은 **월간 보유 매수가 1건 이상일 때만** 잰다 — 매도·현상유지만 있는 계획은 노출을 늘리지 않는다.
  //   매수 0건에 재면 관측가가 있는 목록 밖 보유(거래정지 등) 하나가 계획 전체(단기 매매 포함)를 거부시키고 소비도 못 찍어
  //   재조정 창 내내 반복된다(재리뷰 차단 2026-11-05 · G-DN12b).
  if (cores.length > 0 && after > cap + KRW_TOL) push('coreRebalance', `재조정 후 노출(${after})이 코어 노출 상한(${cap})을 넘음`)
  for (const c of cores) {
    const r = c.rebalance
    const it = seen.get(String(c.ticker))
    if (!r || !it) {
      push(`candidates[${c.ticker}].rebalance`, '재조정 목록과 짝이 없는 월간 보유 매수 후보 — 옛 형식(예산 기반) 월간 보유 후보는 받지 않는다')
      continue
    }
    if (r.baseQty !== it.baseQty || r.targetQty !== it.targetQty || !(r.targetQty > r.baseQty)) {
      push(`candidates[${c.ticker}].rebalance`, `재조정 목록과 수량 불일치 (후보 ${r.baseQty}→${r.targetQty} · 목록 ${it.baseQty}→${it.targetQty})`)
    } else if (c.budgetKRW !== (r.targetQty - r.baseQty) * it.refPrice) {
      push(`candidates[${c.ticker}].budgetKRW`, `매수 수량 × 시가 ${(r.targetQty - r.baseQty) * it.refPrice} 와 다름: ${c.budgetKRW}`)
    }
  }
}

/**
 * 후보 EU ① R1-2 — 월간 보유(코어) 기능 삭제. 코어 후보·재조정 목록·강제 리밸런싱이 하나라도 실린 계획은 **전체** 거부한다.
 * build-plan 은 이미 만들지 않는다(R1-1) — 이 게이트는 손 초안·LLM 초안·구 빌드 초안을 막는 마지막 자리다.
 * 거부되므로 `markSnapshotConsumed` 에도 도달하지 않는다(코어 0 계획은 원래 소비하지 않는다).
 * ⛔ 이 검사를 지우지 마라 — 코어 분기 코드는 ② 까지 남아 있어 통과하면 데몬이 재조정을 실행한다.
 */
const CORE_REMOVED_REASON = '월간 보유 기능 삭제(EU) — core 후보 거부'
function validateCoreRemoved(pl) {
  const n = coreCandidates(pl).length
  if (n > 0) push('candidates', `${CORE_REMOVED_REASON} (${n}건)`, 'PLAN_CANDIDATE')
  if (pl.coreRebalance !== undefined) push('coreRebalance', `${CORE_REMOVED_REASON} — 재조정 목록을 받지 않는다`, 'PLAN_CANDIDATE')
  if (pl.capitalPlan?.forcedRebalance === true) push('capitalPlan.forcedRebalance', `${CORE_REMOVED_REASON} — 강제 리밸런싱을 받지 않는다`, 'PLAN_CAPITAL')
}

validateWarnings(plan)
validateCapitalPlan(plan)
validateCapitalBucket(plan)
validateCoreRemoved(plan)
validateMonthlyTrigger(plan)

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
  // DN-3 C-2 — 재조정 매수는 같은 계획의 재조정 매도 대금으로 산다(데몬은 매도 체결 확인 뒤에만 매수 · 매수마다
  //   `ord_psbl_cash` 게이트). 그래서 필요액은 **매도 대금을 뺀 순액**이다 — 빼지 않으면 전액 투자된 계좌의 재조정이
  //   매달 CASH_SHORT 로 계획 전체(단기 매매 포함)를 잃는다. 순액은 단기 매매 몫 아래로 내려가지 않는다(매도 대금은 코어 매수만 덮는다).
  const sellKRW = coreSellProceedsKRW(plan)
  const sumOf = (pred, slip) =>
    (plan.candidates ?? [])
      .filter(pred)
      .reduce((s, c) => s + c.budgetKRW * (slip && c.entry?.mode === 'MARKET_OPEN' ? 1 + MARKET_SLIPPAGE_RATIO : 1), 0)
  const isRb = (c) => c.rebalance !== undefined
  const requiredKRW = sumOf((c) => !isRb(c), false) + Math.max(0, sumOf(isRb, false) - sellKRW)
  // 장중 게이트(executor)는 시장가 진입에 슬리피지 여유를 얹어 현금을 요구한다. 축소 계수가
  // 이를 모르면 factor<1인 계획의 마지막 후보가 게이트에 걸려 통째로 진입 불가가 된다.
  const gatedKRW = sumOf((c) => !isRb(c), true) + Math.max(0, sumOf(isRb, true) - sellKRW)

  if (skipCashCheck) {
    plan.cashCheck = { skipped: true }
    process.stderr.write('⚠️ 예수금 검증 생략 — 실계좌 대조 없이 저장됨\n')
  } else if (!plan.candidates?.length || !(gatedKRW > 0)) {
    // 후보 0건(DOWNTREND 비활성 등) — 나갈 돈이 없으니 조회하지 않는다. cashKRW가 KIS 실측값이 아니므로 skipped로 표기한다.
    // DN-3 C-2 — 후보는 있지만 재조정 매도 대금이 매수를 전부 덮는 날도 조회하지 않는다(매수마다 데몬 현금 게이트가 본다).
    plan.cashCheck = { requiredKRW: 0, skipped: true, reason: plan.candidates?.length ? 'covered-by-core-sells' : 'no-candidates' }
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
        // 재조정 매수(`rebalance`)는 축소하지 않는다 — 데몬은 예산이 아니라 계획 수량으로 사고, 현금이 모자라면
        //   매수마다의 현금 게이트가 그 주문만 막는다(수량을 몰래 줄이지 않는다 · 운영규칙 4).
        if (factor < 1) {
          for (const c of plan.candidates) if (!isRb(c)) c.budgetKRW = Math.floor(c.budgetKRW * factor)
        }
        // 축소가 1주도 못 사는 예산을 만들면 계획 자체가 무의미하다
        for (let i = 0; i < plan.candidates.length; i++) {
          const c = plan.candidates[i]
          if (isRb(c)) continue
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

// ---------- 팩터 스냅샷 소비 표기 (③ §7.3.2 · ⚠️ 순서가 규칙의 일부다) ----------
//
// ★ **검증을 통과한 뒤**(위 `exit(1)` 게이트 다음)에만 찍는다. build-plan 시점에 찍으면
//   여기서 거부된 계획의 소비가 되돌아오지 않아 그 달 코어가 **조용히** 빠진다(§7.3.2).
// ★ **저장보다 먼저다.** 두 실패 방향의 무게가 다르기 때문이다:
//     표기 성공 → 저장 실패 = 그 달 코어를 잃는다 (기회 손실)
//     저장 성공 → 표기 실패 = 다음 날 코어를 **다시** 편성한다 = 한 달에 두 번 매수 (money)
//   안전한 쪽으로 순서를 고정한다.
// ★ 코어 후보가 실제로 담겼을 때만 찍는다 — 0건인 날 찍으면 §7.5 재시도 창이 통째로 닫힌다.
// DN-3 C-2 — 재조정 목록이 있는 계획(매도만 있어도)도 그 달 재조정이다 — 찍지 않으면 다음 날 새 시가로 다시 재조정한다.
if (coreCandidates(plan).length > 0 || rebalanceItems(plan).length > 0) {
  const err = markSnapshotConsumed(todayIso)
  // 표기 실패가 저장을 막지는 않는다(이미 검증을 통과한 계획이다). 대신 위험한 방향이므로
  // 조용히 넘기지 않는다.
  if (err) {
    process.stderr.write(
      `⚠️ 팩터 스냅샷 소비 표기 실패 — ${err}
` +
        `   내일 코어가 중복 편성될 수 있다. cache/factors/latest.json 의 consumedOnDate 를 확인하라.
`,
    )
  }
}

const outPath = statePath(`plan-${todayIso}.json`)
writeJSON(outPath, plan)
console.log(`✅ 계획 저장: ${outPath}`)
console.log(`   국면: ${plan.regime}, 후보: ${plan.candidates.length}종목, 예수금: ${plan.cashKRW.toLocaleString('ko-KR')}원`)
if (cashLogLine) console.log(cashLogLine)
