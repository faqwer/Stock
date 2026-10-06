#!/usr/bin/env node
/**
 * 리스크 판정 순수 함수 회귀 테스트. 네트워크·계좌 불필요.
 *
 *   node scripts/test-gate.mjs                    # 순수 함수 케이스만 (기본)
 *   node --env-file=.env scripts/test-gate.mjs --integration
 *                                                 # apply-plan spawn 통합 케이스 포함 (KIS 필요)
 *
 * 지키는 불변식:
 *   - 미체결 주문이 있는 종목에 일일손실 청산 주문을 겹쳐 내지 않는다
 *     (겹치면 attachPending이 기존 orderId를 덮어써 체결 추적이 끊긴다)
 *   - 임계 판정과 시그널 생성이 분리되어, 트립 후 평가손이 회복돼도 청산이 중단되지 않는다
 *   - qty NaN이 진입 시그널을 통과하지 못한다
 *   - apply-plan.mjs가 상태·재무 게이트를 실제로 호출한다 (--integration에서만 검증)
 */

import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync, existsSync, unlinkSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

import {
  CORE_REFRESH_MAX_ORDINAL,
  isMonthlyTriggerDay,
  isTradingDay,
  kstParts,
  nextTradingDay,
  tradingDayOrdinalInMonth,
} from '../engine/calendar.mjs'
import {
  capitalPcts,
  EXPOSURE_PCT_DEFAULT,
  MAX_POSITIONS_DEFAULT,
  resolveActiveStrategies,
  resolveActiveStrategy,
  strategyToParams,
} from '../engine/state.mjs'
import {
  applyPendingFill,
  classifyBalanceDelta,
  classifyCashBlock,
  classifyCcldSummary,
  isNoRemainingCancelError,
  isSettled,
  resolvePendingOrders,
  sellQtyGate,
} from '../engine/executor.mjs'
import { parseCcldSummary } from '../engine/kis/balance.mjs'
import {
  applyFillToHeldQty,
  eodExitLabel,
  forgetHeldQty,
  initHeldQty,
  parseTickBudgetMs,
  baseQtyOf,
  unrealizedPnlKRW,
  TICK_BUDGET_DEFAULT_MS,
  TICK_BUDGET_MAX_MS,
  TICK_BUDGET_MIN_MS,
} from '../engine/daemon.mjs'
import { ceilToTick, floorToTick, tickSize } from '../engine/pricing.mjs'
import {
  allocateCandidates,
  assignByPriority,
  computeCapitalPlan,
  computeCoreReservedByHoldings,
  effectiveQuotaWarning,
  financialVerdict,
  getPriceRetryOnce,
  MIN_MARKET_CAP_KRW,
  planCandidate,
  applyDerivedLines,
  resolveEntryRef,
  positionBucket,
  quarterlyOperatingIncome,
  quoteIsLive,
  regimeMultiplierFor,
  resolveMarket,
  screenStatus,
  strategyEligible,
} from './build-plan.mjs'
import {
  computeFactorScores,
  downloadMasterFile,
  factorAxes,
  momentumPct,
  parseMasterFile,
  planCoreCandidate,
  selectShrinkTargets,
} from './core-monthly.mjs'
import { BAND_PCT, decideRegime, hysteresisInput, isPrevFresh, paramsFor } from './decide-regime.mjs'
import {
  S6_REMOVED_STRATEGY_KEYS as SEED_RETIRED_KEYS,
  SETTINGS as SEED_SETTINGS,
  STRATEGIES as SEED_STRATEGIES,
} from './seed-strategies.mjs'
import { fetchSeries, PERIOD_PLAN, UNIVERSE_D_PLAN } from './fetch-candles.mjs'
import {
  dailyLossExitSignals,
  evaluateEntry,
  evaluateEodExit,
  evaluateHolding,
  isDailyLossBreached,
  isStopLossArmed,
  isValidStopPrice,
  isValidTakeProfitPrice,
  REASON,
  reconcilePositions,
  resolveDailyLossLimit,
} from '../engine/risk.mjs'
import * as INDICATORS from '../engine/indicators.mjs'
import { strategyRules } from '../engine/strategyRules.mjs'
import { LW_STRATEGY_KEY, resolveIntradayTrigger } from '../engine/intradayTrigger.mjs'
import {
  adLine,
  atr,
  bbWidthRank126,
  bollinger,
  chaikinOsc,
  chaikinOscFromCandles,
  ema,
  emaSeries,
  high20,
  high50w,
  low10,
  ma200Slope,
  macd,
  periodReturn,
  rsi,
  sma,
  smaSeries,
} from '../engine/indicators.mjs'

/** 리포 루트. Windows 의 `/S:/...` 형태를 드라이브 문자로 되돌린다. */
const REPO_ROOT_PATH = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

/**
 * 임시 STOCK_ROOT 에 `state/strategies.json` 을 심는다 (④ §8.2).
 *
 * **apply-plan 은 이 파일이 없으면 계획 전체를 거부한다** — fail-closed 가 규약이고
 * G-N8b 가 그 부재 쪽을 잠근다. 그래서 "정상 계획이 통과한다" 를 단언하는 픽스처는
 * 전부 이 파일을 먼저 깔아야 한다. 값은 시딩 상수를 그대로 쓴다 — 픽스처용 사본을
 * 만들면 FK 계약이 두 벌이 된다.
 */
const seedStrategiesFile = (root, strategies = SEED_STRATEGIES) => {
  mkdirSync(join(root, 'state'), { recursive: true })
  writeFileSync(
    join(root, 'state', 'strategies.json'),
    JSON.stringify({ updatedAt: new Date().toISOString(), strategies }),
  )
  return root
}

let passed = 0
const pass = (name) => {
  passed += 1
  console.log(`  ✅ ${name}`)
}
const fail = (name, e) => {
  console.error(`  ❌ ${name}\n     ${e.message}`)
  process.exitCode = 1
}

/**
 * ★ **async 테스트는 호출부에서 `await check(...)` 해야 한다.**
 *
 * 예전에는 `fn()` 의 반환값을 버렸다 — async 테스트가 **실행되기도 전에 ✅ 로 찍히고**
 * 본문은 나중에 돌았다. 즉 **검증이 아니었다.** 더 나쁜 것은, 늦게 도는 본문이 이미
 * 해제된 mock·지워진 임시 디렉토리를 만나 **실제 알림 spawn 을 시도하는 것까지
 * 관측됐다**(2026-08-25). 자동 START 3건이 그동안 이 상태였다.
 */
const check = (name, fn) => {
  try {
    const r = fn()
    if (r && typeof r.then === 'function') {
      return r.then(
        () => pass(name),
        (e) => fail(name, e),
      )
    }
    pass(name)
  } catch (e) {
    fail(name, e)
  }
  return undefined
}

const pos = (ticker, extra = {}) => ({
  ticker,
  name: `종목${ticker}`,
  qty: 10,
  avgPrice: 10000,
  lastPrice: 9000,
  ...extra,
})

console.log('일일손실 임계 판정')

check('경계값 포함 — 한도와 정확히 같으면 트립', () => {
  assert.equal(isDailyLossBreached(-5, -5), true)
})

check('한도 미달이면 트립하지 않는다', () => {
  assert.equal(isDailyLossBreached(-4.99, -5), false)
})

check('NaN이면 트립하지 않는다', () => {
  assert.equal(isDailyLossBreached(NaN, -5), false)
})

check('전 포지션이 미체결이어도 임계 판정은 여전히 true — 트립 누락 방지', () => {
  // 시그널이 0건이어도 트립 자체는 일어나야 한다. 임계 판정과 시그널 생성을 한 함수가
  // 겸하던 옛 구조에서는 여기서 트립이 통째로 누락됐다.
  assert.equal(isDailyLossBreached(-6, -5), true)
})

console.log('\n일일손실 청산 시그널')

check('정상 포지션은 전량 시장가 청산 시그널이 된다', () => {
  const sigs = dailyLossExitSignals([pos('005930'), pos('000660')])
  assert.equal(sigs.length, 2)
  assert.equal(sigs[0].side, 'sell')
  assert.equal(sigs[0].qty, 10)
  assert.equal(sigs[0].market, true)
  assert.equal(sigs[0].reason, REASON.DAILY_LOSS_LIQUIDATE)
})

check('★ 미체결 주문이 있는 종목은 제외된다 (중복 청산 회귀)', () => {
  const sigs = dailyLossExitSignals([
    pos('005930', { pendingOrder: { orderId: 'A1', side: 'sell' } }),
    pos('000660'),
  ])
  assert.deepEqual(
    sigs.map((s) => s.ticker),
    ['000660'],
  )
})

check('미체결 매수분도 보류한다 — 아직 보유 물량이 아니다', () => {
  const sigs = dailyLossExitSignals([pos('005930', { pendingOrder: { orderId: 'B1', side: 'buy' } })])
  assert.equal(sigs.length, 0)
})

check('excludeTickers에 든 티커는 제외된다 (재시도 시 중복 방지)', () => {
  const sigs = dailyLossExitSignals([pos('005930'), pos('000660')], new Set(['005930']))
  assert.deepEqual(
    sigs.map((s) => s.ticker),
    ['000660'],
  )
})

check('qty <= 0 은 제외된다', () => {
  const sigs = dailyLossExitSignals([pos('005930', { qty: 0 }), pos('000660', { qty: -1 })])
  assert.equal(sigs.length, 0)
})

check('임계 판정을 겸하지 않는다 — 평가손이 회복돼도 시그널을 낸다', () => {
  // 트립 후 재시도 패스에서 가격이 반등한 상황. 옛 evaluateDailyLoss는 여기서 빈 배열을
  // 반환해 청산이 중도 중단됐다.
  const sigs = dailyLossExitSignals([pos('005930', { lastPrice: 20000 })])
  assert.equal(sigs.length, 1)
})

console.log('\n진입 시그널 수량 가드')

const candidate = {
  ticker: '005930',
  name: '삼성전자',
  budgetKRW: 10_000_000,
  strategyTag: 'TEST',
  entry: { mode: 'LIMIT_ON_DIP', splits: [{ price: 70000, pctOfBudget: 100 }] },
}
const portfolio = { positionsCount: 0, holdings: [] }
const params = { allowNewEntry: true, maxPositions: 5 }

check('정상 후보는 시그널을 낸다', () => {
  const sig = evaluateEntry(candidate, 70000, portfolio, params)
  assert.equal(sig.qty, 142)
  assert.equal(sig.refPrice, 70000) // 시장가 게이트가 금액을 계산하려면 필수
})

check('budgetKRW가 NaN이면 시그널을 내지 않는다', () => {
  // qty <= 0 은 NaN을 통과시킨다. 통과하면 게이트에서 orderableCash < NaN === false 가 되어
  // 현금 검증까지 뚫린다.
  const sig = evaluateEntry({ ...candidate, budgetKRW: NaN }, 70000, portfolio, params)
  assert.equal(sig, null)
})

check('예산이 1주 값에 못 미치면 시그널을 내지 않는다', () => {
  const sig = evaluateEntry({ ...candidate, budgetKRW: 1000 }, 70000, portfolio, params)
  assert.equal(sig, null)
})

check('DOWNTREND(allowNewEntry=false)에서는 시그널이 없다', () => {
  const sig = evaluateEntry(candidate, 70000, portfolio, { ...params, allowNewEntry: false })
  assert.equal(sig, null)
})

console.log('\n체결 반영 (applyPendingFill)')

const withPending = (side, orderedQty, extra = {}) => ({
  ...pos('005930'),
  qty: 10,
  avgPrice: 100000,
  stopLoss: { price: 90000 },
  takeProfit: [{ price: 120000, sellPctOfPosition: 50, filled: false }],
  trailingStop: { active: false, trailPct: 5 },
  pendingOrder: { orderId: 'O1', side, qty: orderedQty },
  ...extra,
})

check('매도 전량 체결 → 포지션 제거', () => {
  const r = applyPendingFill(withPending('sell', 10), { filledQty: 10, canceled: false })
  assert.equal(r.position, null)
  assert.equal(r.closed, true)
  assert.equal(r.appliedQty, 10)
})

check('매도 부분체결 + 취소 → 잔량 차감, 기준선 불변', () => {
  const before = withPending('sell', 10)
  const r = applyPendingFill(before, { filledQty: 4, canceled: true })
  assert.equal(r.closed, true)
  assert.equal(r.position.qty, 6)
  assert.equal(r.position.pendingOrder, undefined)
  // 가격 기준선은 수량과 무관하다 — 부분체결이 손절선을 흔들면 안 된다.
  assert.equal(r.position.avgPrice, before.avgPrice)
  assert.deepEqual(r.position.stopLoss, before.stopLoss)
  assert.deepEqual(r.position.takeProfit, before.takeProfit)
  assert.deepEqual(r.position.trailingStop, before.trailingStop)
})

check('매도 부분체결(미취소) → 아무것도 바꾸지 않는다', () => {
  const before = withPending('sell', 10)
  const r = applyPendingFill(before, { filledQty: 4, canceled: false })
  assert.equal(r.closed, false)
  assert.equal(r.appliedQty, 0)
  assert.equal(r.position, before) // pending 유지
})

check('매수 전량 체결 → 평단이 실제 체결가로 갱신', () => {
  const r = applyPendingFill(withPending('buy', 10), { filledQty: 10, avgFillPrice: 98000 })
  assert.equal(r.position.qty, 10)
  assert.equal(r.position.avgPrice, 98000)
})

check('매수 부분체결 + 취소 → 실제 체결 수량으로 대체', () => {
  const r = applyPendingFill(withPending('buy', 10), {
    filledQty: 3,
    avgFillPrice: 98000,
    canceled: true,
  })
  assert.equal(r.position.qty, 3) // 낙관적으로 기록한 10주가 아니라 실제 3주
})

check('매수 0체결 + 취소 → 포지션 제거', () => {
  const r = applyPendingFill(withPending('buy', 10), { filledQty: 0, canceled: true })
  assert.equal(r.position, null)
})

check('★ 주문 수량 초과 체결은 클램프된다 (qty 음수 방지)', () => {
  const r = applyPendingFill(withPending('sell', 10), { filledQty: 999, canceled: false })
  assert.equal(r.position, null) // 10주 전량 매도로 처리, qty가 음수가 되지 않음
  assert.equal(r.appliedQty, 10)
})

check('filledQty가 쓰레기값이어도 qty가 깨지지 않는다', () => {
  const r = applyPendingFill(withPending('sell', 10), { filledQty: 'abc', canceled: true })
  assert.equal(r.position.qty, 10) // 0체결로 간주
})

// resolvePendingOrders는 trades.jsonl에 append하므로 순수 함수가 아니다 — 여기서 부르면
// state/를 오염시킨다. 그 경로(전량 체결 반영·removed·배열 제거)는 데몬 드라이런으로 검증한다.
console.log('\n실현손익 (applyPendingFill)')

check('매도 전량체결 → (체결가 - 평단) × 수량', () => {
  const r = applyPendingFill(withPending('sell', 10), { filledQty: 10, avgFillPrice: 94000 })
  assert.equal(r.realizedPnl, (94000 - 100000) * 10) // -60,000원
})

check('매도 부분체결+취소 → 체결분만큼만 계산', () => {
  const r = applyPendingFill(withPending('sell', 10), {
    filledQty: 4,
    avgFillPrice: 94000,
    canceled: true,
  })
  assert.equal(r.realizedPnl, (94000 - 100000) * 4) // -24,000원
})

check('★ 체결가 불명 → null (0이 아니다)', () => {
  // 0을 넣으면 손실이 없었던 것처럼 집계된다. 집계에서 빼야 할 값과 "손익 0"은 다르다.
  const r = applyPendingFill(withPending('sell', 10), { filledQty: 10, avgFillPrice: 0 })
  assert.equal(r.realizedPnl, null)
})

check('매수 체결 → 실현손익 0', () => {
  const r = applyPendingFill(withPending('buy', 10), { filledQty: 10, avgFillPrice: 98000 })
  assert.equal(r.realizedPnl, 0)
})

check('미종료(부분체결 미취소) → 실현손익 0, 포지션 불변', () => {
  const before = withPending('sell', 10)
  const r = applyPendingFill(before, { filledQty: 4, canceled: false })
  assert.equal(r.realizedPnl, 0)
  assert.equal(r.position, before)
})

check('★ 분할 2차 매수여도 기보유분이 지워지지 않는다', () => {
  // qty=30(1차 20 + 2차 주문 10), pendingOrder.qty=10 → 체결 10주면 30 유지.
  // 옛 `qty = filled` 방식은 10이 되어 1차 물량 20주가 증발했다.
  const p = { ...withPending('buy', 10), qty: 30 }
  const r = applyPendingFill(p, { filledQty: 10, avgFillPrice: 98000 })
  assert.equal(r.position.qty, 30)
})

check('★ 2차 매수 부분체결 → 기보유 + 실제 체결분', () => {
  const p = { ...withPending('buy', 10), qty: 30 }
  const r = applyPendingFill(p, { filledQty: 3, avgFillPrice: 98000, canceled: true })
  assert.equal(r.position.qty, 23) // 기보유 20 + 체결 3
})

const noPending = [pos('005930')]
const noPendingResult = await resolvePendingOrders(noPending, { dryRun: true })
check('pending이 없으면 배열을 그대로 돌려준다 (IO 없음)', () => {
  assert.equal(noPendingResult.positions, noPending)
  assert.equal(noPendingResult.resolved.length, 0)
  assert.equal(noPendingResult.removed.length, 0)
})

// ---------- 미확정 pending 상한 승격 (WORK-2026-08-25-order-timeout §③-4) ----------
//
// POST 타임아웃 시 만들어지는 `pendingOrder.status='unconfirmed'` 는 orderId 없이 상한 판정을
// 받아야 한다(매수=포지션 제거 / 매도=pendingOrder 해제로 손절 감시 부활). 상한 초과 검증은
// **파일 IO 를 태우므로**(line 266 규약 — trades.jsonl 오염 방지) test-gate 밖으로 뺀다.
// mock fetch 를 태우는 경로는 스펙 §⑧-3 에서 다룬다.
//
// 여기서는 상한 미달 상태만 확인한다 — trades.jsonl 을 건드리지 않고 반환값만 본다.
const unconfirmedSellHolding = {
  ...pos('005930'),
  qty: 10,
  avgPrice: 100000,
  stopLoss: { price: 90000 },
  pendingOrder: {
    orderId: null,
    orgNo: null,
    side: 'sell',
    qty: 10,
    price: 90000,
    market: false,
    reason: 'STOP_LOSS',
    submittedAt: '2026-08-25T00:00:00.000Z',
    attempts: 1,
    status: 'unconfirmed',
    unconfirmedSince: '2026-08-25T00:00:00.000Z',
    unconfirmedReason: 'timeout',
  },
}
const barelyNow = Date.parse('2026-08-25T00:00:10.000Z') // 상한(180초) 미달 — trades.jsonl 미접근
const barelyResult = await resolvePendingOrders([unconfirmedSellHolding], { dryRun: true, now: barelyNow })
check('★ 미확정 pending + 상한 미도달 → 유지 (fillOf 미접근 · trades.jsonl 미기록)', () => {
  assert.equal(barelyResult.positions.length, 1)
  assert.equal(barelyResult.positions[0].pendingOrder?.status, 'unconfirmed')
  assert.equal(barelyResult.stillPending.length, 1)
  assert.equal(barelyResult.unconfirmedExpired.length, 0)
  // 반환 스키마에 새 필드가 있는지 (daemon 이 순회하는 배열들)
  assert.ok(Array.isArray(barelyResult.sellFillsToNotify))
  assert.ok(Array.isArray(barelyResult.matchLog))
})

// ---------- 손절 감시 유효성 (S-2) ----------
// evaluateHolding의 손절 분기는 stopLoss.price가 falsy면 조용히 건너뛴다. rollover가
// 불완전한 국면 파라미터로 NaN을 계산하면 JSON에 null로 저장돼 그 포지션이 무한정
// 무감시가 된다. 감시 불가를 판정 가능한 상태로 잠근다.

check('★ stopLoss.price가 null이면 감시 불가로 판정한다 (NaN → JSON null 경로)', () => {
  assert.equal(isStopLossArmed({ stopLoss: { price: null, rolledOver: true } }), false)
})

check('★ 손절선이 무효면 evaluateHolding이 손절을 내지 않는다 — 경보가 유일한 방어', () => {
  const p = { ticker: '005930', qty: 10, avgPrice: 100000, stopLoss: { price: null } }
  // 폭락해도 손절 시그널이 없다. isStopLossArmed가 false를 반환하는 것이 이 상태의 유일한 신호다.
  assert.equal(evaluateHolding(p, 10).signal, null)
  assert.equal(isStopLossArmed(p), false)
})

check('stopLoss 자체가 없거나 NaN·0·음수도 감시 불가', () => {
  for (const sl of [undefined, null, { price: undefined }, { price: NaN }, { price: 0 }, { price: -1 }]) {
    assert.equal(isStopLossArmed({ stopLoss: sl }), false, `stopLoss=${JSON.stringify(sl)}`)
  }
})

check('정상 손절선은 감시 정상으로 판정하고 손절도 발동한다', () => {
  const p = { ticker: '005930', qty: 10, avgPrice: 100000, stopLoss: { price: 95000 } }
  assert.equal(isStopLossArmed(p), true)
  assert.equal(evaluateHolding(p, 94000)?.signal?.reason, REASON.STOP_LOSS)
})

// ---------- 재배치 시 손절·익절 가격 불변식 (S-2 층 2) ----------
// 유한한 양수인 것만으로는 부족하다. stopLossPct 부호가 뒤집히면 손절선이 기준가 위에
// 놓이고 익일 첫 틱에 전량 청산된다 — CLAUDE.md 운영규칙 1이 경고하는 사고.

check('★ 손절선이 기준가 위면 거부한다 (stopLossPct 부호 뒤집힘 → 익일 즉시 청산)', () => {
  // 103000 × (1 + 2/100) = 105060 — 유한 양수지만 종가 위다
  assert.equal(isValidStopPrice(105060, 103000), false)
  assert.equal(isValidStopPrice(103000, 103000), false) // 같아도 즉시 발동
  assert.equal(isValidStopPrice(100940, 103000), true) // 103000 × 0.98 — 정상
})

check('★ 익절선이 기준가 아래면 거부한다 (takeProfit1Pct 음수 → 즉시 익절)', () => {
  // 100000 × (1 - 6/100) = 94000 — 평단 아래
  assert.equal(isValidTakeProfitPrice(94000, 100000), false)
  assert.equal(isValidTakeProfitPrice(100000, 100000), false)
  assert.equal(isValidTakeProfitPrice(106000, 100000), true)
})

check('NaN·0·음수·Infinity는 손절·익절 가격이 될 수 없다 (params 키 누락 경로)', () => {
  for (const bad of [NaN, 0, -1, Infinity, undefined, null]) {
    assert.equal(isValidStopPrice(bad, 100000), false, `stop=${bad}`)
    assert.equal(isValidTakeProfitPrice(bad, 100000), false, `tp=${bad}`)
  }
  // 기준가가 오염돼도 거부한다 — 비교 자체가 무의미해진다
  assert.equal(isValidStopPrice(95000, NaN), false)
  assert.equal(isValidTakeProfitPrice(106000, 0), false)
})

// ---------- 일일 손실 한도의 국면 반영 (후보 G) ----------
// 원천이 둘(환경변수·국면)이라 더 엄격한 쪽을 쓴다. 어느 방향으로도 한도가 느슨해지면 안 된다.

check('★ 국면이 더 엄격하면 국면값을 쓴다 (하락장에서 한도를 조인다)', () => {
  const r = resolveDailyLossLimit(-5, -2)
  assert.equal(r.pct, -2)
  assert.equal(r.source, 'regime')
})

check('★ 환경변수가 더 엄격하면 국면이 한도를 풀지 못한다', () => {
  const r = resolveDailyLossLimit(-2, -5)
  assert.equal(r.pct, -2)
  assert.equal(r.source, 'env')
})

check('국면값이 없거나 오염되면 환경변수로 떨어진다', () => {
  for (const bad of [undefined, null, NaN, 0, 2, 'abc']) {
    assert.equal(resolveDailyLossLimit(-5, bad).pct, -5, `regime=${bad}`)
  }
})

check('★ 스케일 오류(-0.02)를 거부한다 — 엄격한 쪽 규칙이 이 오류만 골라 증폭한다', () => {
  // 퍼센트/비율 혼동. 부호만 검사하면 통과해 1억 계좌가 평가손 2만원에 전량 청산된다.
  const r = resolveDailyLossLimit(-5, -0.02)
  assert.equal(r.pct, -5)
  assert.equal(r.source, 'env')
  assert.ok(r.warnings.length > 0, '경고 없이 조용히 넘기면 안 된다')
  // 반대 방향(느슨한 오류)은 Math.max가 이미 걸러내지만 범위 검사로도 막는다
  assert.equal(resolveDailyLossLimit(-5, -200).pct, -5)
})

check('★ 오염된 환경변수를 조용히 기본값으로 덮지 않는다 (부호 누락 오타)', () => {
  // MAX_DAILY_LOSS_PCT=2 → 운영자 의도는 -2인데 조용히 -5가 되면 3%p 늦게 트립한다.
  const r = resolveDailyLossLimit(2, undefined)
  assert.equal(r.pct, -5)
  assert.equal(r.source, 'default') // 'env'로 위장하지 않는다
  assert.ok(r.warnings.some((w) => w.includes('MAX_DAILY_LOSS_PCT')))
})

check('환경변수가 오염돼도 국면값이 정상이면 그쪽이 살아난다', () => {
  const r = resolveDailyLossLimit(NaN, -3)
  assert.equal(r.pct, -3)
  assert.equal(r.source, 'regime')
  assert.ok(r.warnings.length > 0)
})

check('두 원천이 모두 무효면 기본값 + source=default', () => {
  const r = resolveDailyLossLimit(NaN, undefined)
  assert.equal(r.pct, -5)
  assert.equal(r.source, 'default')
})

check('국면 채택값에서의 경계 — 한도와 정확히 같으면 트립한다', () => {
  const { pct } = resolveDailyLossLimit(-5, -2)
  assert.equal(isDailyLossBreached(-2, pct), true) // 등호 포함
  assert.equal(isDailyLossBreached(-1.99, pct), false)
})

check('트립 판정이 확정된 한도를 그대로 쓴다 (-2%에서 -3% 손실이면 트립)', () => {
  const { pct } = resolveDailyLossLimit(-5, -2)
  assert.equal(isDailyLossBreached(-3, pct), true) // 국면 반영 전(-5)이면 false였다
  assert.equal(isDailyLossBreached(-1, pct), false)
})

// ---------- 기동 잔고 대조 (E-3) ----------
// 감시 루프는 positions 파일에 있는 종목만 순회한다. 파일에 없는 실보유는 가격 조회조차
// 되지 않아 손절이 통째로 없다 — 그 상태를 판정 가능한 사실로 만드는 함수다.
// 4개 유형을 실계좌로 재현하려면 실제 주문이 필요하므로 분류 규칙 전체를 여기서 잠근다.

console.log('\n기동 잔고 대조 (reconcilePositions)')

const bal = (ticker, qty, extra = {}) => ({ ticker, name: `종목${ticker}`, qty, avgPrice: 10000, ...extra })

check('★ 잔고에만 있는 종목은 untracked — 손절 감시가 아예 없는 상태', () => {
  const r = reconcilePositions([pos('005930')], [bal('005930', 10), bal('000660', 7)])
  assert.deepEqual(r.untracked.map((p) => p.ticker), ['000660'])
  assert.equal(r.untracked[0].qty, 7)
  assert.equal(r.clean, false)
})

check('★ 파일에만 있는 종목은 phantom — 없는 수량을 팔려 한다', () => {
  const r = reconcilePositions([pos('005930'), pos('000660')], [bal('005930', 10)])
  assert.deepEqual(r.phantom.map((p) => p.ticker), ['000660'])
  assert.equal(r.phantom[0].fileQty, 10)
  assert.equal(r.untracked.length, 0)
})

check('수량 차이는 방향별로 qtyOver / qtyUnder에 들어간다', () => {
  const r = reconcilePositions(
    [pos('005930', { qty: 10 }), pos('000660', { qty: 3 })],
    [bal('005930', 4), bal('000660', 9)],
  )
  assert.deepEqual(r.qtyOver.map((p) => [p.ticker, p.fileQty, p.brokerQty]), [['005930', 10, 4]])
  assert.deepEqual(r.qtyUnder.map((p) => [p.ticker, p.fileQty, p.brokerQty]), [['000660', 3, 9]])
  assert.equal(r.phantom.length, 0)
  assert.equal(r.comparedCount, 2) // 정상 로그의 "대조 대상 N건"이 이 값이다
})

check('수량 0인 파일 항목은 대조 대상도 phantom도 아니다', () => {
  // target 필터의 `qty > 0`을 잠근다. 이게 없으면 청산 완료 잔재가 유령으로 잡혀
  // 매 기동마다 오경보가 나고, comparedCount가 부풀어 로그의 두 수치가 축을 잃는다.
  const r = reconcilePositions([pos('005930', { qty: 0 }), pos('000660', { qty: 5 })], [bal('000660', 5)])
  assert.equal(r.phantom.length, 0)
  assert.equal(r.comparedCount, 1)
  assert.equal(r.clean, true)
})

check('★ pendingOrder가 붙은 포지션은 잔고에 없어도 phantom이 아니다 (멱등성 가드 보호)', () => {
  // 미체결 매수는 파일에만 있는 것이 정상이다. 여기서 경보하면 재시작마다 오경보가 나고,
  // 오경보는 진짜 경보를 죽인다. 수렴은 resolvePendingOrders가 30초마다 한다.
  const r = reconcilePositions([pos('005930', { pendingOrder: { orderId: 'A1', side: 'buy' } })], [])
  assert.equal(r.phantom.length, 0)
  assert.equal(r.qtyOver.length, 0)
  assert.equal(r.qtyUnder.length, 0)
  assert.equal(r.excludedCount, 1)
  assert.equal(r.clean, true)
  // 제외분은 대조 대상이 아니다 — 로그의 "대조 대상"과 "잔고 보유"가 축을 공유해야 한다
  assert.equal(r.comparedCount, 0)
})

check('★ 미체결 매수 종목이 잔고에 나타나도 untracked가 아니다 (파일 인덱스에 pending 포함)', () => {
  // 부분체결로 잔고에 먼저 잡히는 구간. 파일 인덱스에서 pending을 빼면 자기 주문을
  // "사용자가 손으로 산 미추적 종목"으로 뒤집어 센다.
  const r = reconcilePositions(
    [pos('005930', { qty: 10, pendingOrder: { orderId: 'A1', side: 'buy' } })],
    [bal('005930', 4)],
  )
  assert.equal(r.untracked.length, 0)
  assert.equal(r.excludedCount, 1)
  assert.equal(r.clean, true)
})

check("★ '005930'과 '5930'을 같은 종목으로 보지 않는다 (Number() 금지 잠금)", () => {
  // 숫자 변환이 섞이면 앞 0이 사라져 전 종목이 오분류된다.
  const r = reconcilePositions([pos('005930')], [bal('5930', 10)])
  assert.deepEqual(r.untracked.map((p) => p.ticker), ['5930'])
  assert.deepEqual(r.phantom.map((p) => p.ticker), ['005930'])
})

check('양쪽 모두 비면 clean: true (보유 0건 / 잔고 0건도 정상)', () => {
  const r = reconcilePositions([], [])
  assert.equal(r.clean, true)
  assert.equal(r.excludedCount, 0)
})

check('★ 잔고가 비배열·null이어도 예외를 던지지 않고 clean: true도 반환하지 않는다', () => {
  // "판단 불가"를 "이상 없음"으로 둔갑시키지 않는다. 별도 분기 없이 전 파일 포지션이
  // phantom으로 잡혀 자연히 clean이 아니게 되는 성질을 잠근다.
  for (const bad of [null, undefined, 'abc', 42, {}]) {
    const r = reconcilePositions([pos('005930')], bad)
    assert.equal(r.clean, false, `broker=${JSON.stringify(bad)}`)
    assert.deepEqual(r.phantom.map((p) => p.ticker), ['005930'])
  }
  // 입력 객체를 변형하지 않는다(부작용 0)
  const file = [pos('005930')]
  const snapshot = JSON.stringify(file)
  reconcilePositions(file, null)
  assert.equal(JSON.stringify(file), snapshot)
})

// ---------------------------------------------------------------------------
// 계획 생성 (build-plan.mjs) — 룰이 trade-strategist를 대체한다
// ---------------------------------------------------------------------------
console.log('\n계획 생성 (build-plan)')

check('★ 호가단위 경계 — 경계값 자체는 위 구간에 속한다 (5만원까지는 두 시장 공통)', () => {
  for (const m of ['KOSPI', 'KOSDAQ']) {
    assert.equal(tickSize(1999, m), 1)
    assert.equal(tickSize(2000, m), 5) // 2천원 "미만"이 1원이므로 2000은 5원
    assert.equal(tickSize(4999, m), 5)
    assert.equal(tickSize(5000, m), 10)
    assert.equal(tickSize(19999, m), 10)
    assert.equal(tickSize(20000, m), 50)
    assert.equal(tickSize(49999, m), 50)
    assert.equal(tickSize(50000, m), 100)
  }
})

check('★ 5만원 위는 시장이 갈린다 — KOSPI 20만/50만 구간(2023-01 개편)', () => {
  // KOSPI: 20만 미만 100 / 50만 미만 500 / 그 위 1,000
  assert.equal(tickSize(199_999, 'KOSPI'), 100)
  assert.equal(tickSize(200_000, 'KOSPI'), 500)
  assert.equal(tickSize(499_999, 'KOSPI'), 500)
  assert.equal(tickSize(500_000, 'KOSPI'), 1000)
  assert.equal(tickSize(1_540_000, 'KOSPI'), 1000)
  // KOSDAQ: 5만 이상 전부 100원 고정
  assert.equal(tickSize(200_000, 'KOSDAQ'), 100)
  assert.equal(tickSize(1_540_000, 'KOSDAQ'), 100)
})

check('★ market 미지정은 KOSPI로 접는다 — 반대로 접으면 고가 KOSPI 주문이 거부된다', () => {
  // 500·1000은 100의 배수라 KOSDAQ에서도 유효한 가격이 나온다(보수적 방향).
  assert.equal(tickSize(300_000), 500)
  assert.equal(tickSize(600_000), 1000)
  assert.equal(tickSize(300_000, '알수없음'), 500)
})

check('★ 손절선은 내림, 익절선은 올림 — 반대면 체결이 안 된다', () => {
  assert.equal(floorToTick(5307), 5300)
  assert.equal(ceilToTick(5301), 5310)
  assert.equal(floorToTick(1999.9), 1999)
  assert.equal(ceilToTick(19990.1), 20000)
  // 이미 호가에 맞은 값은 움직이지 않는다
  assert.equal(floorToTick(5300), 5300)
  assert.equal(ceilToTick(5300), 5300)
})

check('★ 부동소수 오차가 익절선을 한 틱 밀어올리지 않는다', () => {
  // 5000 × 1.06 = 5300.000000000001 (IEEE754). 5310이 되면 안 된다.
  assert.equal(ceilToTick(5000 * 1.06), 5300)
  assert.equal(floorToTick(10000 * 0.96), 9600)
})

check('★ 실례 — 74,000 KOSPI +6% 익절가가 100원 호가에 올림된다 (후보 N 원류)', () => {
  // 74,000 × 1.06 = 78,440 → 5~20만원 구간 100원 호가 → 78,500
  assert.equal(ceilToTick(74000 * 1.06, 'KOSPI'), 78500)
})

check('★ KOSPI 20만원대 익절가가 500원 호가에 올림된다', () => {
  // 208,500 × 0.98 = 204,330 → 20~50만원 구간 500원 호가 → 올림 204,500
  assert.equal(ceilToTick(208500 * 0.98, 'KOSPI'), 204500)
})

check('★ KOSPI 20만원대 손절선이 500원 호가에 내림된다 (익절 케이스와 대칭)', () => {
  // 같은 입력(208,500 × 0.98 = 204,330)에 floorToTick → 내림 204,000.
  // 익절·손절 두 방향을 대칭으로 검증하고 호가가 100이 아니라 500 단위임을 함께 잠근다.
  assert.equal(floorToTick(208500 * 0.98, 'KOSPI'), 204000)
})

check('★ KOSDAQ 10만원대 익절가는 100원 호가 (KOSPI 규칙 아님)', () => {
  assert.equal(ceilToTick(100000 * 1.06, 'KOSDAQ'), 106000)
})

check('★ market undefined 폴백은 KOSPI 규칙 — 500원 올림으로 안전 방향', () => {
  // KOSDAQ 21만원 종목 익절 +6% = 222,600 → 실제 KOSDAQ 100원 호가면 222,600 그대로 유효.
  // 폴백은 KOSPI 500원 규칙 → 223,000으로 더 보수적(위로 밀어 KIS 거부 없음).
  assert.equal(ceilToTick(210000 * 1.06), 223000)
})

const upParams = {
  maxPositions: 5,
  positionSizePct: 15,
  stopLossPct: -4,
  takeProfit1Pct: 6,
  takeProfit2Pct: 12,
  trailingStopPct: 3,
  allowNewEntry: true,
}
const planArgs = (over = {}) => ({
  ticker: '005930',
  name: '삼성전자',
  market: 'KOSPI',
  ref: 70000,
  params: upParams,
  baseEquityKRW: 100_000_000,
  regime: 'UPTREND',
  // 스펙 ② §4.3 — 두 필드는 필수다(apply-plan 이 누락을 거부한다).
  strategyKey: 'turtle-20d-breakout',
  ...over,
})

check('정상 후보: 손절 내림·익절 올림·부등호·예산이 전부 맞는다', () => {
  const r = planCandidate(planArgs())
  assert.equal(r.ok, true, r.reason)
  const c = r.candidate
  assert.equal(c.stopLoss.price, 67200) // 70000 × 0.96
  assert.equal(c.takeProfit[0].price, 74200) // 70000 × 1.06
  assert.equal(c.takeProfit[1].price, 78400) // 70000 × 1.12
  assert.ok(c.stopLoss.price < 70000 && 70000 < c.takeProfit[0].price)
  assert.equal(c.budgetKRW, 15_000_000) // 1억 × 15%
  assert.equal(c.entry.mode, 'LIMIT_ON_DIP')
  assert.equal(c.entry.splits[0].price, 70000)
})

check('★ 고가주 익절선이 실제 호가에 맞는다 (리뷰 차단 사례 재현)', () => {
  // ref 1,540,000(KOSPI) → 1,000원 호가. 100원으로 계산하면 1,632,400이 나와 KIS가 주문을 거부한다.
  const c = planCandidate(planArgs({ ref: 1_540_000, market: 'KOSPI', baseEquityKRW: 1_000_000_000 }))
  assert.equal(c.ok, true, c.reason)
  const prices = [
    c.candidate.stopLoss.price,
    c.candidate.takeProfit[0].price,
    c.candidate.takeProfit[1].price,
    c.candidate.entry.minPrice,
    c.candidate.entry.maxPrice,
  ]
  for (const v of prices) assert.equal(v % 1000, 0, `${v}는 1,000원 호가 배수가 아니다`)
  // 같은 가격이라도 KOSDAQ이면 100원 단위가 유효하다
  const k = planCandidate(planArgs({ ref: 1_540_000, market: 'KOSDAQ', baseEquityKRW: 1_000_000_000 }))
  assert.equal(k.candidate.takeProfit[0].price % 100, 0)
})

check('★ R:R은 호가 반올림 **이후에** 재고, 1.5 미만이면 후보를 버린다', () => {
  // 기준 70000 · 손절 -4% → 67200(risk 2800). 익절 +6% → 74200(reward 4200) = R:R 1.5 경계 통과.
  assert.equal(planCandidate(planArgs()).ok, true)

  // +5.8% → 74060을 100원 호가로 **올림**해 74100(reward 4100) → R:R 1.464 → 거부.
  const tight = planCandidate(planArgs({ params: { ...upParams, takeProfit1Pct: 5.8 } }))
  assert.equal(tight.ok, false)
  assert.match(tight.reason, /R:R/)

  // 반대 방향도 잠근다: +5.9%는 반올림 **전**이면 1.475로 미달이지만, 올림이 74200을 만들어
  // R:R이 정확히 1.5가 된다 — 반올림 전 값으로 판정하면 이걸 잘못 버린다.
  assert.equal(planCandidate(planArgs({ params: { ...upParams, takeProfit1Pct: 5.9 } })).ok, true)
})

check('★ 부등호가 역전되면 계획을 내지 않는다 (경고 후 통과 금지)', () => {
  // 익절폭 0 → tp1 == ref → ref < tp1 이 깨진다
  const r = planCandidate(planArgs({ params: { ...upParams, takeProfit1Pct: 0 } }))
  assert.equal(r.ok, false)
  assert.match(r.reason, /부등호 역전/)
  // 2차가 1차보다 낮아도 거부
  const r2 = planCandidate(planArgs({ params: { ...upParams, takeProfit2Pct: 3 } }))
  assert.equal(r2.ok, false)
})

check('★ NaN/Infinity는 계획에 실리지 않는다 (JSON이 null로 저장해 감시 불가가 된다)', () => {
  for (const bad of [NaN, Infinity, undefined, null, '70000']) {
    assert.equal(planCandidate(planArgs({ ref: bad })).ok, false, `ref=${bad}`)
    assert.equal(planCandidate(planArgs({ baseEquityKRW: bad })).ok, false, `equity=${bad}`)
  }
  for (const key of ['stopLossPct', 'takeProfit1Pct', 'takeProfit2Pct', 'positionSizePct', 'trailingStopPct']) {
    const r = planCandidate(planArgs({ params: { ...upParams, [key]: NaN } }))
    assert.equal(r.ok, false, key)
  }
})

check('★ params 키가 누락되면 값을 지어내지 않고 후보를 버린다', () => {
  // trailingStopPct를 takeProfit1Pct/2로 메우면 "params를 조정하지 않는다"는 불변식이 깨지고
  // 오염된 regime.json이 조용히 통과한다.
  for (const key of ['stopLossPct', 'takeProfit1Pct', 'takeProfit2Pct', 'positionSizePct', 'trailingStopPct']) {
    const params = { ...upParams }
    delete params[key]
    const r = planCandidate(planArgs({ params }))
    assert.equal(r.ok, false, `${key} 누락이 통과했다`)
    assert.match(r.reason, new RegExp(key))
  }
  // trailPct는 부등호 검사에 안 걸려 계획에 그대로 실린다 — apply-plan이 계획 **전체**를
  // 거부하기 전에 후보 단위로 버린다.
  for (const bad of [0, -3]) {
    const r = planCandidate(planArgs({ params: { ...upParams, trailingStopPct: bad } }))
    assert.equal(r.ok, false, `trailingStopPct=${bad}가 통과했다`)
  }
})

check('1주도 못 사는 예산이면 후보를 버린다', () => {
  const r = planCandidate(planArgs({ ref: 900_000, baseEquityKRW: 1_000_000 })) // 예산 15만
  assert.equal(r.ok, false)
  assert.match(r.reason, /1주/)
})

check('★ minPrice는 손절폭의 절반 — 손절가 < minPrice ≤ 기준가', () => {
  const c = planCandidate(planArgs()).candidate
  assert.equal(c.entry.minPrice, 68600) // 70000 × (1 - 0.02)
  assert.ok(c.stopLoss.price < c.entry.minPrice)
  assert.ok(c.entry.minPrice <= c.entry.splits[0].price)
})

check('근거 문장은 지표에서 조립하고, 지표가 없으면 그 항목을 뺀다', () => {
  const withM = planCandidate(planArgs({ metrics: { priceVsMA20Pct: 2.3, change5DPct: -1.1 } })).candidate
  assert.match(withM.rationale, /20일선 \+2\.3%/)
  assert.match(withM.rationale, /5일 -1\.1%/)
  assert.match(withM.strategyTag, /^UPTREND · /)
  const bare = planCandidate(planArgs()).candidate
  assert.equal(bare.strategyTag, 'UPTREND')
  assert.match(bare.rationale, /^국면 UPTREND · 손절/)
})

// ---------------------------------------------------------------------------
// 갭하락 진입 차단 (entry.minPrice → evaluateEntry)
// ---------------------------------------------------------------------------
console.log('\n갭하락 진입 차단')

const entryCand = (over = {}) => ({
  ticker: '005930',
  budgetKRW: 15_000_000,
  entry: { mode: 'LIMIT_ON_DIP', minPrice: 68600, splits: [{ seq: 1, pctOfBudget: 100, price: 70000 }] },
  ...over,
})
const emptyPortfolio = { positionsCount: 0, holdings: [] }
const upRegime = { allowNewEntry: true, maxPositions: 5 }

check('★ 개장 갭하락이 minPrice 아래면 진입하지 않는다 (진입 즉시 손절 방지)', () => {
  // 손절선 67200. 개장가 68000이면 진입가 68000 > 손절 67200이라 당장은 안 팔리지만,
  // 손절폭이 1.2%밖에 안 남아 첫 진동에 털린다. minPrice(68600)가 이걸 막는다.
  assert.equal(evaluateEntry(entryCand(), 68000, emptyPortfolio, upRegime), null)
  // 손절선보다 더 빠진 경우는 말할 것도 없다
  assert.equal(evaluateEntry(entryCand(), 67000, emptyPortfolio, upRegime), null)
})

check('★ minPrice 경계: 같으면 진입, 한 틱 아래면 거부', () => {
  const at = evaluateEntry(entryCand(), 68600, emptyPortfolio, upRegime)
  assert.ok(at, 'minPrice와 같으면 진입해야 한다')
  assert.equal(at.side, 'buy')
  assert.equal(evaluateEntry(entryCand(), 68599, emptyPortfolio, upRegime), null)
})

check('minPrice가 없는 구버전 계획은 이 검사를 건너뛴다 (회귀 방지)', () => {
  const legacy = entryCand({
    entry: { mode: 'LIMIT_ON_DIP', splits: [{ seq: 1, pctOfBudget: 100, price: 70000 }] },
  })
  assert.ok(evaluateEntry(legacy, 60000, emptyPortfolio, upRegime))
})

check('minPrice는 mode와 무관하게 적용된다 (MARKET_OPEN 갭하락도 막는다)', () => {
  const mkt = entryCand({
    entry: {
      mode: 'MARKET_OPEN',
      minPrice: 68600,
      splits: [{ seq: 1, pctOfBudget: 100, price: 70000 }],
    },
  })
  assert.equal(evaluateEntry(mkt, 68000, emptyPortfolio, upRegime), null)
  assert.ok(evaluateEntry(mkt, 69000, emptyPortfolio, upRegime))
})

// ---------------------------------------------------------------------------
// 갭상승 진입 차단 (entry.maxPrice → evaluateEntry) · 2026-08-26 후보 J
//
// build-plan은 maxPrice(= 기준가 × 1.01)를 매일 채워 왔지만 evaluateEntry가 읽지 않았다 —
// 계획 JSON에는 상한이 있는데 실제로는 안 걸리는 상태였다. minPrice와 대칭으로 배선한다.
// ---------------------------------------------------------------------------
console.log('\n갭상승 진입 차단 (entry.maxPrice)')

const mktCand = (over = {}) => ({
  ticker: '005930',
  budgetKRW: 15_000_000,
  entry: {
    mode: 'MARKET_OPEN',
    minPrice: 68600,
    maxPrice: 70700, // ceilToTick(70000 × 1.01)
    splits: [{ seq: 1, pctOfBudget: 100, price: 70000 }],
    ...(over.entry ?? {}),
  },
})

check('★ 개장 갭상승이 maxPrice 위면 진입하지 않는다 (MARKET_OPEN)', () => {
  // 기준가 70000 계획인데 71000에 개장했다. 그대로 사면 1차 익절까지의 폭이 이미 깎여 있다.
  assert.equal(evaluateEntry(mktCand(), 71000, emptyPortfolio, upRegime), null)
})

check('★ maxPrice 경계: 같으면 진입, 한 틱 위면 거부', () => {
  const at = evaluateEntry(mktCand(), 70700, emptyPortfolio, upRegime)
  assert.ok(at, 'maxPrice와 같으면 진입해야 한다')
  assert.equal(at.side, 'buy')
  assert.equal(evaluateEntry(mktCand(), 70800, emptyPortfolio, upRegime), null)
})

check('maxPrice가 없는 구버전 계획은 이 검사를 건너뛴다 (회귀 방지)', () => {
  const legacy = mktCand({
    entry: { mode: 'MARKET_OPEN', minPrice: 68600, maxPrice: undefined, splits: [{ seq: 1, pctOfBudget: 100, price: 70000 }] },
  })
  assert.ok(evaluateEntry(legacy, 90000, emptyPortfolio, upRegime))
})

check('LIMIT_ON_DIP(룰 브리핑 경로)은 maxPrice의 영향을 받지 않는다', () => {
  // 룰이 내는 계획은 항상 이 모드이고 진입 조건(price <= 70000)이 상한(70700)보다 아래다.
  // 배선이 기존 진입을 하나라도 막았다면 여기서 깨진다.
  const dip = entryCand({
    entry: { mode: 'LIMIT_ON_DIP', minPrice: 68600, maxPrice: 70700, splits: [{ seq: 1, pctOfBudget: 100, price: 70000 }] },
  })
  assert.ok(evaluateEntry(dip, 69000, emptyPortfolio, upRegime))
  assert.ok(evaluateEntry(dip, 70000, emptyPortfolio, upRegime))
})

// ---------------------------------------------------------------------------
// 국면 판정 (decide-regime.mjs)
// ---------------------------------------------------------------------------
console.log('\n국면 판정 (decide-regime)')

const B = BAND_PCT
/** 지수 하나의 지표. 기본은 어느 조건도 만족하지 않는 중립대(→ SIDEWAYS). */
const ix = (over = {}) => ({
  priceVsMA20Pct: 0,
  priceVsMA60Pct: 0,
  aboveMA20Days: 0,
  aboveMA60Days: 30,
  change5DPct: 0,
  sampleCandles: 100,
  ...over,
})
const both = (o) => ({ KOSPI: ix(o), KOSDAQ: ix(o) })

const DOWN = { priceVsMA60Pct: -5, aboveMA60Days: 0, change5DPct: -3, priceVsMA20Pct: -6 }
const CORR = { priceVsMA20Pct: -3, priceVsMA60Pct: 1 }
const UP = { priceVsMA20Pct: 3, priceVsMA60Pct: 4, aboveMA20Days: 12 }

check('4국면을 각각 판정한다', () => {
  assert.equal(decideRegime(both(DOWN)).regime, 'DOWNTREND')
  assert.equal(decideRegime(both(CORR)).regime, 'CORRECTION')
  assert.equal(decideRegime(both(UP)).regime, 'UPTREND')
  assert.equal(decideRegime(both({})).regime, 'SIDEWAYS') // 중립대
})

check('★ 나쁜 것부터 본다 — DOWNTREND 조건이 서면 UPTREND 조건과 무관하게 하락장', () => {
  // 20일선은 위인데 60일선을 이탈하고 5일 하락인 모순 지표
  const weird = { ...UP, priceVsMA60Pct: -5, aboveMA60Days: 0, change5DPct: -1 }
  assert.equal(decideRegime(both(weird)).regime, 'DOWNTREND')
})

check('★ 60일선을 크게 이탈했으면 5일 반등이 있어도 하락장이다', () => {
  // 실제 2026-08-05 KOSPI: 60일선 -14.02%, 20일선 -1.13%, 5일 +16.51%, 60일선 상회 0일.
  // 초안 스펙은 DOWNTREND에 `change5DPct < 0`을 요구해 이 날이 탈락했고, CORRECTION은
  // 60일선 지지를 요구하므로 어느 조건에도 안 걸려 **SIDEWAYS**로 떨어졌다 —
  // SIDEWAYS는 allowNewEntry: true라 하락장 한복판에서 신규 진입이 열린다.
  const rebound = { priceVsMA60Pct: -14.02, priceVsMA20Pct: -1.13, change5DPct: 16.51, aboveMA60Days: 0 }
  assert.equal(decideRegime(both(rebound)).regime, 'DOWNTREND')
  assert.equal(paramsFor(decideRegime(both(rebound)).regime).allowNewEntry, false)
  // 60일선을 회복하면 그때 다른 국면이 열린다(영원히 갇히지 않는다)
  assert.notEqual(decideRegime(both({ ...rebound, priceVsMA60Pct: 1 })).regime, 'DOWNTREND')
})

check('★ 실시간가와 캔들이 어긋나도 60일선 아래면 하락장이다 (두 번째 갭 경로)', () => {
  // priceVsMA60Pct는 실시간 지수, aboveMA60Days는 캔들 종가로 계산된다. 갭하락 개장이나
  // 일봉 미갱신으로 두 원천이 어긋나면 `aboveMA60Days === 0` 연언이 DOWNTREND를 탈락시켰고,
  // CORRECTION은 60일선 지지를 요구하므로 SIDEWAYS(신규 진입 허용)로 떨어졌다.
  const skewed = { priceVsMA60Pct: -3, aboveMA60Days: 2, priceVsMA20Pct: 0 }
  assert.equal(decideRegime(both(skewed)).regime, 'DOWNTREND')
  assert.equal(paramsFor(decideRegime(both(skewed)).regime).allowNewEntry, false)
})

check('판정에 쓰이지 않는 지표가 없어도 판정한다 (거부는 손실한도를 느슨하게 만든다)', () => {
  // change5DPct·aboveMA60Days는 evidence 표시용이다. 이것 때문에 판정을 거부하면
  // regime.json이 갱신되지 않아 국면 손실한도 조임(DOWNTREND -2%)을 잃는다.
  const r = decideRegime(both({ ...DOWN, change5DPct: null, aboveMA60Days: null }))
  assert.equal(r.ok, true)
  assert.equal(r.regime, 'DOWNTREND')
})

check('★ 밴드 경계 양쪽 — ±B 안쪽은 중립대라 SIDEWAYS로 떨어진다', () => {
  // UPTREND는 +B "초과"여야 한다
  assert.equal(decideRegime(both({ priceVsMA20Pct: B, priceVsMA60Pct: B, aboveMA20Days: 5 })).regime, 'SIDEWAYS')
  assert.equal(
    decideRegime(both({ priceVsMA20Pct: B + 0.01, priceVsMA60Pct: B + 0.01, aboveMA20Days: 5 })).regime,
    'UPTREND',
  )
  // CORRECTION은 -B "미만"이어야 한다
  assert.equal(decideRegime(both({ priceVsMA20Pct: -B })).regime, 'SIDEWAYS')
  assert.equal(decideRegime(both({ priceVsMA20Pct: -B - 0.01 })).regime, 'CORRECTION')
})

check('★ UPTREND는 20일선 상회 2일 이상을 요구한다 (하루짜리 반등을 추세로 보지 않는다)', () => {
  assert.equal(decideRegime(both({ ...UP, aboveMA20Days: 1 })).regime, 'SIDEWAYS')
  assert.equal(decideRegime(both({ ...UP, aboveMA20Days: 2 })).regime, 'UPTREND')
})

check('★ 두 지수가 다르면 더 보수적인 쪽을 채택한다', () => {
  assert.equal(decideRegime({ KOSPI: ix(UP), KOSDAQ: ix(DOWN) }).regime, 'DOWNTREND')
  assert.equal(decideRegime({ KOSPI: ix(CORR), KOSDAQ: ix(UP) }).regime, 'CORRECTION')
  assert.equal(decideRegime({ KOSPI: ix({}), KOSDAQ: ix(UP) }).regime, 'SIDEWAYS')
})

check('★ 히스테리시스: 나빠지는 방향은 즉시 (확인을 요구하지 않는다)', () => {
  assert.equal(decideRegime(both(DOWN), 'UPTREND').regime, 'DOWNTREND')
  assert.equal(decideRegime(both(CORR), 'UPTREND').regime, 'CORRECTION')
})

check('★ 히스테리시스: 완화는 2B 초과 확인 + 한 단계씩 — 둘 다 요구한다', () => {
  // 2B 이하 개선이면 완화하지 않는다 (이전 국면 유지)
  const weak = { priceVsMA20Pct: 2 * B, priceVsMA60Pct: 4, aboveMA20Days: 12 }
  assert.equal(decideRegime(both(weak), 'DOWNTREND').regime, 'DOWNTREND')
  // 2B를 넘겨도 한 단계씩만 — DOWNTREND에서 UPTREND로 하루에 점프하지 않는다
  const strong = { priceVsMA20Pct: 2 * B + 0.01, priceVsMA60Pct: 4, aboveMA20Days: 12 }
  assert.equal(decideRegime(both(strong), 'DOWNTREND').regime, 'CORRECTION')
  // 개선이 지속되면 그다음 단계가 열린다
  assert.equal(decideRegime(both(strong), 'CORRECTION').regime, 'SIDEWAYS')
  assert.equal(decideRegime(both(strong), 'SIDEWAYS').regime, 'UPTREND')
})

check('★ 인접 단계 완화도 확인을 면제받지 않는다 (비중 10→15%가 조용히 열리던 구멍)', () => {
  const weak = { priceVsMA20Pct: 2 * B, priceVsMA60Pct: 4, aboveMA20Days: 12 } // UPTREND 후보
  assert.equal(decideRegime(both(weak), 'SIDEWAYS').regime, 'SIDEWAYS')
  assert.equal(paramsFor(decideRegime(both(weak), 'SIDEWAYS').regime).positionSizePct, 10)
})

check('★ 완화 판정은 두 지수 중 나쁜 쪽을 본다 (한쪽만 좋으면 완화하지 않는다)', () => {
  const r = decideRegime({ KOSPI: ix({ ...UP, priceVsMA20Pct: 5 }), KOSDAQ: ix({ ...UP, priceVsMA20Pct: 0.6 }) }, 'DOWNTREND')
  assert.equal(r.regime, 'DOWNTREND')
})

check('★ 표본이 60봉 미만이면 판정을 거부한다 (추측으로 채우지 않는다)', () => {
  const r = decideRegime({ KOSPI: ix({ sampleCandles: 59 }), KOSDAQ: ix() })
  assert.equal(r.ok, false)
  assert.match(r.reason, /표본 부족/)
  // 지수 자체가 없어도 거부
  assert.equal(decideRegime({ KOSPI: ix() }).ok, false)
  // 판정에 쓰이는 지표가 null/NaN이면 거부 — undefined 비교로 "이상 없음" 통과 금지
  for (const f of ['priceVsMA20Pct', 'priceVsMA60Pct', 'aboveMA20Days']) {
    assert.equal(decideRegime({ KOSPI: ix({ [f]: null }), KOSDAQ: ix() }).ok, false, f)
  }
})

check('★ params는 §4.1 표 값 그대로 — 판정이 값을 조정하지 않는다', () => {
  assert.deepEqual(paramsFor('UPTREND'), {
    maxPositions: 5, positionSizePct: 15, stopLossPct: -4.0, takeProfit1Pct: 6.0,
    takeProfit2Pct: 12.0, maxDailyLossPct: -5.0, allowNewEntry: true, trailingStopPct: 3.0,
  })
  assert.equal(paramsFor('SIDEWAYS').maxPositions, 3)
  assert.equal(paramsFor('CORRECTION').stopLossPct, -2.5)
  // DOWNTREND는 신규 진입 금지 — 어떤 경로로도 뒤집히지 않아야 한다
  assert.equal(paramsFor('DOWNTREND').allowNewEntry, false)
  assert.equal(paramsFor('DOWNTREND').maxPositions, 0)
  // trailingStopPct는 |stopLossPct| × 0.75 (§4.1 예시·운영값과 일치)
  assert.equal(paramsFor('DOWNTREND').trailingStopPct, 1.5)
  // build-plan이 요구하는 키가 전부 있고 양수 조건도 만족한다
  for (const r of ['UPTREND', 'SIDEWAYS', 'CORRECTION']) {
    const p = paramsFor(r)
    for (const k of ['stopLossPct', 'takeProfit1Pct', 'takeProfit2Pct', 'positionSizePct', 'trailingStopPct']) {
      assert.ok(Number.isFinite(p[k]), `${r}.${k}`)
    }
    assert.ok(p.trailingStopPct > 0, r)
  }
})

check('★ 이전 국면 신선도 — 5거래일 넘게 낡으면 히스테리시스 근거로 쓰지 않는다', () => {
  const now = new Date('2026-08-06T09:00:00+09:00') // 목요일
  assert.equal(isPrevFresh('2026-08-06', now), true) // 오늘 재실행
  assert.equal(isPrevFresh('2026-08-05', now), true)
  assert.equal(isPrevFresh('2026-07-30', now), true) // 5거래일
  assert.equal(isPrevFresh('2026-07-29', now), false) // 6거래일
  assert.equal(isPrevFresh(null, now), false)
  assert.equal(isPrevFresh('2026-08-07', now), false) // 미래 날짜는 오염
  assert.equal(isPrevFresh('20260805', now), false)
})

check('★ 같은 날 재실행이 완화 단계를 누적하지 않는다 (멱등)', () => {
  const now = new Date('2026-08-06T09:00:00+09:00')
  const strong = { priceVsMA20Pct: 2 * B + 0.01, priceVsMA60Pct: 4, aboveMA20Days: 12 }

  // 1회차: 어제 DOWNTREND → 한 단계 완화 → CORRECTION, 기준(base)은 DOWNTREND로 기록
  const base1 = hysteresisInput({ asOfDate: '2026-08-05', regime: 'DOWNTREND' }, now)
  assert.equal(base1, 'DOWNTREND')
  const r1 = decideRegime(both(strong), base1)
  assert.equal(r1.regime, 'CORRECTION')

  // 2·3회차: 오늘 파일을 다시 읽어도 기준은 여전히 DOWNTREND라 결과가 같다.
  // 이 가드가 없으면 prev.regime(=CORRECTION)을 읽어 SIDEWAYS → UPTREND로 누적된다.
  let file = { asOfDate: '2026-08-06', regime: r1.regime, hysteresisBase: base1 }
  for (let i = 0; i < 3; i++) {
    const base = hysteresisInput(file, now)
    assert.equal(base, 'DOWNTREND', `${i + 2}회차 기준`)
    const r = decideRegime(both(strong), base)
    assert.equal(r.regime, 'CORRECTION', `${i + 2}회차 결과`)
    file = { asOfDate: '2026-08-06', regime: r.regime, hysteresisBase: base }
  }

  // 히스테리시스 없이 만들어진 오늘 파일(base=null)을 다시 읽어도 완화가 시작되지 않는다
  assert.equal(hysteresisInput({ asOfDate: '2026-08-06', regime: 'DOWNTREND', hysteresisBase: null }, now), null)
  // 어제 파일이면 정상적으로 그 국면을 기준으로 쓴다
  assert.equal(hysteresisInput({ asOfDate: '2026-08-05', regime: 'SIDEWAYS' }, now), 'SIDEWAYS')
  // 오염된 값은 무시
  assert.equal(hysteresisInput({ asOfDate: '2026-08-05', regime: 'BULL' }, now), null)
  assert.equal(hysteresisInput(null, now), null)
})

check('★ evidence는 §4.1의 3~5개를 항상 만족한다 (두 지수가 같아도)', () => {
  const mixed = decideRegime({ KOSPI: ix(UP), KOSDAQ: ix(DOWN) }, 'SIDEWAYS')
  assert.ok(mixed.evidence.length >= 3 && mixed.evidence.length <= 5, `${mixed.evidence.length}개`)
  assert.match(mixed.evidence[0], /KOSPI 20일선 대비 \+3%/)
  assert.ok(mixed.evidence.some((e) => /불일치/.test(e)))
  assert.ok(mixed.confidence >= 0 && mixed.confidence <= 1)

  // 두 지수가 같은 국면 + 히스테리시스 미적용이면 지수 2줄뿐이라 3개에 미달했다(실측 결함).
  for (const [ind, prev] of [[both(DOWN), null], [both(UP), null], [both({}), 'SIDEWAYS'], [both(DOWN), 'DOWNTREND']]) {
    const r = decideRegime(ind, prev)
    assert.ok(r.evidence.length >= 3 && r.evidence.length <= 5, `${r.evidence.length}개`)
    // 판정 요약에는 재현에 필요한 밴드·이전 국면이 들어 있다
    assert.match(r.evidence[r.evidence.length - 1], /밴드 ±/)
  }
})

// ---------------------------------------------------------------------------
// 악재 배제 게이트 (build-plan.screenStatus) — 세션 3
// ---------------------------------------------------------------------------
console.log('\n악재 배제 게이트 (screenStatus)')

/** 2026-08-06 삼성전자 실호출 응답을 그대로 옮긴 정상 상태. */
const okStatus = (over = {}) => ({
  iscdStatCode: '55',
  marketWarnCode: '00',
  managedIssue: 'N',
  tempStop: 'N',
  liquidation: 'N',
  cautionIssue: 'N',
  shortOverheat: 'N',
  marketCapKRW: 1_347_567_200_000_000,
  sectorName: '전기·전자',
  ...over,
})

check('정상 종목은 통과한다 (005930 실응답 기준)', () => {
  assert.equal(screenStatus(okStatus()), null)
  // 000660(SK하이닉스)도 같은 형태였다
  assert.equal(screenStatus(okStatus({ marketCapKRW: 1_090_625_100_000_000 })), null)
})

check('★ iscd_stat_cls_code로 판정하지 않는다 — 정상값이 00이 아니다', () => {
  // 2026-08-06 실측: 삼성전자·SK하이닉스 '55'(신용가능), JW신약·알트 '57'(증거금100%),
  // 투자경고 '53', 투자주의 '54'. `!== '00'`으로 재면 **전 종목이 배제된다.**
  for (const code of ['55', '57', '53', '54', '00', null]) {
    assert.equal(screenStatus(okStatus({ iscdStatCode: code })), null, `iscdStatCode=${code}`)
  }
})

check('★ 관리·정지·정리매매·유의·과열 플래그는 하나라도 Y면 배제한다', () => {
  const cases = [
    ['managedIssue', '관리종목'],
    ['tempStop', '거래정지'],
    ['liquidation', '정리매매'],
    ['cautionIssue', '투자유의'],
    ['shortOverheat', '단기과열'],
  ]
  for (const [key, label] of cases) {
    const r = screenStatus(okStatus({ [key]: 'Y' }))
    assert.equal(r, label, key)
  }
})

check('★ 시장경고는 주의(01)부터 배제한다 — 손절이 안 나가는 종목을 피하는 게 목적이다', () => {
  // 2026-08-06 실측: 대한광통신·우리기술·휴림로봇 등 '01', 본느 '02'.
  assert.match(screenStatus(okStatus({ marketWarnCode: '01' })), /투자주의/)
  assert.match(screenStatus(okStatus({ marketWarnCode: '02' })), /투자경고/)
  assert.match(screenStatus(okStatus({ marketWarnCode: '03' })), /투자위험/)
  assert.equal(screenStatus(okStatus({ marketWarnCode: '00' })), null)
})

check('★ 필드가 없으면 통과시키지 않는다 (fail-closed — undefined 비교 금지)', () => {
  assert.match(screenStatus(null), /상태 플래그 없음/)
  assert.match(screenStatus(undefined), /상태 플래그 없음/)
  assert.match(screenStatus({}), /플래그 없음/)
  for (const key of ['managedIssue', 'tempStop', 'liquidation', 'cautionIssue', 'shortOverheat']) {
    for (const bad of [null, undefined, '', 'y', 0]) {
      assert.ok(screenStatus(okStatus({ [key]: bad })), `${key}=${bad}가 통과했다`)
    }
  }
  assert.match(screenStatus(okStatus({ marketWarnCode: null })), /시장경고 코드 없음/)
})

check('★ 시가총액 1,000억 미만은 배제하고, 조회 불가도 배제한다', () => {
  assert.equal(MIN_MARKET_CAP_KRW, 100_000_000_000)
  assert.equal(screenStatus(okStatus({ marketCapKRW: MIN_MARKET_CAP_KRW })), null) // 경계는 통과
  assert.match(screenStatus(okStatus({ marketCapKRW: MIN_MARKET_CAP_KRW - 1 })), /1,000억/)
  // 본느 실측 401억
  assert.match(screenStatus(okStatus({ marketCapKRW: 40_100_000_000 })), /401억/)
  for (const bad of [null, undefined, NaN, 0, -1, '1e15']) {
    assert.ok(screenStatus(okStatus({ marketCapKRW: bad })), `marketCap=${bad}가 통과했다`)
  }
})

// ---------------------------------------------------------------------------
// 재무 D 게이트 (build-plan.financialVerdict) — 세션 3
// ---------------------------------------------------------------------------
console.log('\n재무 D 게이트 (financialVerdict)')

/** 2026-08-06 005930 실응답 기준(단위 억원, 손익은 **누적 YTD**·최신 앞). */
const okFin = (over = {}) => ({
  fiscalYearEndMonth: 12,
  stability: { debtRatioPct: 30.15, totalEquity: 4_866_360, ...(over.stability ?? {}) },
  history: {
    period: ['202603', '202512', '202509', '202506', '202503', '202412'],
    operatingIncome: [572_328, 436_011, 235_274, 113_613, 66_853, 327_260],
    ...(over.history ?? {}),
  },
  ...(over.top ?? {}),
})

check('정상 재무는 통과한다 (005930 실응답 기준)', () => {
  assert.equal(financialVerdict(okFin()), null)
})

check('★ D 조건 셋 — 부채비율 300%·자본잠식·영업적자 2분기 연속', () => {
  assert.match(financialVerdict(okFin({ stability: { debtRatioPct: 300, totalEquity: 100 } })), /부채비율/)
  assert.equal(financialVerdict(okFin({ stability: { debtRatioPct: 299.99, totalEquity: 100 } })), null) // 경계
  assert.match(financialVerdict(okFin({ stability: { debtRatioPct: 30, totalEquity: 0 } })), /자본잠식/)
  assert.match(financialVerdict(okFin({ stability: { debtRatioPct: 30, totalEquity: -5 } })), /자본잠식/)
  // 누적 [-10, 30, 100] → 분기 [-10(Q1 2026), 30−100=−70(Q4 2025)] 둘 다 적자
  assert.match(financialVerdict(okFin({ history: { operatingIncome: [-10, 30, 100] } })), /2분기 연속 적자/)
})

check('★ 누적(YTD)을 분기로 되돌린 뒤 판정한다 — 그대로 재면 적자를 놓친다', () => {
  // 067290 실측값 형태. 누적은 둘 다 **양수**(100, 128)지만 Q4 = 100−128 = −28 적자다.
  // 직전 분기도 128−150 = −22 적자 → 2분기 연속. 누적으로 재던 구버전은 이걸 통과시켰다.
  const hidden = {
    top: { fiscalYearEndMonth: 12 },
    history: { period: ['202412', '202409', '202406'], operatingIncome: [100, 128, 150] },
  }
  assert.deepEqual(quarterlyOperatingIncome(hidden.history.period, hidden.history.operatingIncome, 12), [-28, -22])
  assert.match(financialVerdict(okFin(hidden)), /2분기 연속 적자/)
})

check('★ 반대 방향도 고친다 — 누적이 둘 다 적자여도 직전 분기가 흑자면 통과', () => {
  // 한 분기 손실이 그 회계연도 남은 누적을 전부 음수로 오염시킨다. 누적으로 재면
  // 직전 분기가 흑자로 돌아선 회사를 최대 4기 동안 배제했다.
  const recovering = {
    history: { period: ['202506', '202503', '202412'], operatingIncome: [-50, -60, 300] },
  }
  // Q2 = −50 −(−60) = +10 (흑자 전환), Q1 = −60 (회계연도 첫 기간이라 누적 = 분기)
  assert.deepEqual(quarterlyOperatingIncome(recovering.history.period, recovering.history.operatingIncome, 12), [10, -60])
  assert.equal(financialVerdict(okFin(recovering)), null)
})

check('★ 적자가 연속이 아니면 통과한다 (한 분기만 적자는 배제 사유가 아니다)', () => {
  // 최근 분기만 적자: 분기 [-10, 100−30=70]
  assert.equal(financialVerdict(okFin({ history: { operatingIncome: [-10, 100, 30] } })), null)
  // 직전 분기만 적자: 분기 [10, 30−100=−70]
  assert.equal(financialVerdict(okFin({ history: { operatingIncome: [10, 30, 100] } })), null)
})

check('★ 결산월이 12가 아니면 회계연도 경계가 달라진다 (역년 가정 금지)', () => {
  const period = ['202603', '202512', '202509']
  const cum = [400, 300, 100]
  // 12월 결산: 202603은 새 회계연도 첫 기간 → 누적이 곧 분기
  assert.deepEqual(quarterlyOperatingIncome(period, cum, 12), [400, 300 - 100])
  // 3월 결산: 202512·202603 모두 FY2026 → 202603은 차분해야 한다
  assert.deepEqual(quarterlyOperatingIncome(period, cum, 3), [400 - 300, 300 - 100])
})

check('★ 분기 복원 근거가 없으면 추측하지 않고 배제한다 (fail-closed)', () => {
  const p = ['202603', '202512', '202509']
  const v = [100, 80, 50]
  assert.equal(quarterlyOperatingIncome(p, v, 12).length, 2)
  // 결산월이 없거나 범위 밖
  for (const fy of [null, undefined, NaN, 0, 13, '12', 12.5]) {
    assert.equal(quarterlyOperatingIncome(p, v, fy), null, `fy=${fy}`)
  }
  // 기간 배열이 짧으면 직전 기간을 알 수 없다 (분기 2개엔 누적 3개가 필요하다)
  assert.equal(quarterlyOperatingIncome(['202603', '202512'], [100, 80], 12), null)
  // 기간 형식이 깨졌거나 값이 비었으면 복원하지 않는다
  assert.equal(quarterlyOperatingIncome(['2026Q1', '202512', '202509'], v, 12), null)
  assert.equal(quarterlyOperatingIncome(p, [100, null, 50], 12), null)
  assert.equal(quarterlyOperatingIncome(p, [null, 80, 50], 12), null)
  assert.equal(quarterlyOperatingIncome(null, v, 12), null)
  // 게이트로도 이어진다
  assert.match(financialVerdict(okFin({ top: { fiscalYearEndMonth: null } })), /분기 복원 불가/)
})

check('★ 불완전 스냅샷은 게이트를 통과하지 못한다 (캐시에 굳지도 않는다)', () => {
  // getFundamentals가 필수 지표 누락 시 `incomplete`를 달아 **캐시하지 않고** 반환한다.
  // 캐시에 굳으면 30일짜리 무조건 배제가 되어 시스템이 조용히 멈춘다.
  assert.match(financialVerdict({ ...okFin(), incomplete: 'stability.totalEquity' }), /필수 지표 누락/)
})

check('★ 재무를 모르는 종목은 거래하지 않는다 (fail-closed)', () => {
  assert.match(financialVerdict(null), /재무 수집 실패/)
  assert.match(financialVerdict({}), /부채비율 없음/)
  for (const bad of [null, undefined, NaN, '30']) {
    assert.ok(financialVerdict(okFin({ stability: { debtRatioPct: bad, totalEquity: 100 } })), `debt=${bad}`)
    assert.ok(financialVerdict(okFin({ stability: { debtRatioPct: 30, totalEquity: bad } })), `equity=${bad}`)
  }
  // 손익 이력이 모자라거나 값이 비면 판정할 수 없다 → 배제
  assert.match(financialVerdict(okFin({ history: { operatingIncome: [100] } })), /분기 복원 불가/)
  assert.match(financialVerdict(okFin({ history: { operatingIncome: [] } })), /분기 복원 불가/)
  // history 키 자체가 없는 스냅샷 (구버전 캐시 형태)
  assert.match(financialVerdict({ stability: { debtRatioPct: 30, totalEquity: 100 } }), /분기 복원 불가/)
  assert.match(financialVerdict(okFin({ history: { operatingIncome: [null, null, null] } })), /분기 복원 불가/)
  assert.match(financialVerdict(okFin({ history: { operatingIncome: [100, null, 50] } })), /분기 복원 불가/)
})

check('★ 호가단위 시장은 후보 라벨이 아니라 KIS 응답에서 정한다', () => {
  // 2026-08-06 실측값
  assert.equal(resolveMarket('KOSDAQ'), 'KOSDAQ')
  assert.equal(resolveMarket('KSQ150'), 'KOSDAQ')
  assert.equal(resolveMarket('KOSPI'), 'KOSPI')
  assert.equal(resolveMarket('KOSPI200'), 'KOSPI')
  // 모르는 값·누락은 KOSPI로 접는다 — 500·1,000은 100의 배수라 KOSDAQ에서도 유효하지만
  // 역방향(KOSDAQ 100원 호가를 고가 KOSPI 종목에)은 KIS가 거부한다.
  for (const v of [null, undefined, '', '코스닥', 'NXT', 123]) {
    assert.equal(resolveMarket(v), 'KOSPI', `${v}`)
  }
  // 잘못된 라벨이 실제로 주문 거부가를 만든다는 것을 값으로 잠근다
  assert.equal(tickSize(300_000, resolveMarket('KOSPI200')), 500)
  assert.equal(tickSize(300_000, resolveMarket('KOSDAQ')), 100)
})

check('★ 등급은 판정하지 않는다 — 매매 가부만 가른다', () => {
  // financialVerdict의 반환은 null(통과) 아니면 사유 문자열뿐이다. A/B/C 등급을 만들지 않는다.
  const r = financialVerdict(okFin())
  assert.equal(r, null)
  assert.equal(planCandidate(planArgs()).candidate.financialGrade, null)
})

// ---------------------------------------------------------------------------
// GUI 자동 트리거 (세션 4 · WORK-2026-08-06 §3.2)
// ---------------------------------------------------------------------------
// `dueTrigger`는 시각 목록을 인자로 받는 순수 함수다. 지금 소비자는 장전 브리핑(08:30)
// 하나뿐이다 — 웹 푸시(08:50·15:45)는 단계 2 S9에서 폐기됐다. 소유 모듈도 webPush.ts에서
// schedule.ts로 옮겼다.
//
// TS 원본은 electron을 import해 Node에서 직접 읽을 수 없다. tsc가 낸 CJS 산출물을 require한다
// (require('electron')은 실행 파일 경로 문자열을 돌려줄 뿐이라 로드에 지장이 없다).
// 산출물이 없으면 **조용히 건너뛰지 않고 실패시킨다** — skip은 회귀를 잠그지 못한다.
console.log('\nGUI 자동 트리거 (dueTrigger)')

const guiScheduleJs = join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'schedule.js')
check('gui 컴파일 산출물 존재 (없으면 npx tsc -p gui)', () => {
  assert.ok(existsSync(guiScheduleJs), `${guiScheduleJs} 없음 — "npx tsc -p gui"로 먼저 빌드하라`)
})

if (existsSync(guiScheduleJs)) {
  const { dueTrigger } = createRequire(import.meta.url)(guiScheduleJs)
  const cal = { isTradingDay, kstParts }
  // gui/main/premarket.ts 의 AUTO_TRIGGER_TIMES 와 같은 값(= STAGE_TIMES · 인덱스+1 이 스테이지).
  // **소스 값과의 일치는 G-AG13 이 잰다** — 상수가 바뀌면 거기서 빨개진다.
  const PREMARKET_TIMES = ['08:30', '09:03']
  const at = (iso) => new Date(iso)

  check('08:30 거래일 → 발화', () => {
    // 2026-08-07은 금요일(거래일)
    assert.equal(dueTrigger(cal, at('2026-08-07T08:30:00+09:00'), null, PREMARKET_TIMES), '2026-08-07 08:30')
  })

  check('08:31 → 미발화 (분 단위 정확 일치 · 소급 실행 없음)', () => {
    assert.equal(dueTrigger(cal, at('2026-08-07T08:31:00+09:00'), null, PREMARKET_TIMES), null)
  })

  check('휴장일 08:30 → 미발화', () => {
    // 2026-08-08은 토요일, 2026-08-15는 광복절
    assert.equal(dueTrigger(cal, at('2026-08-08T08:30:00+09:00'), null, PREMARKET_TIMES), null)
    assert.equal(dueTrigger(cal, at('2026-08-15T08:30:00+09:00'), null, PREMARKET_TIMES), null)
  })

  check('같은 분 2회 → 1회만 발화', () => {
    const now = at('2026-08-07T08:30:00+09:00')
    const first = dueTrigger(cal, now, null, PREMARKET_TIMES)
    assert.equal(first, '2026-08-07 08:30')
    // 20초 폴링이라 같은 분에 세 번까지 걸린다. lastFired가 있으면 두 번째부터 null이다.
    assert.equal(dueTrigger(cal, now, first, PREMARKET_TIMES), null)
    assert.equal(dueTrigger(cal, at('2026-08-07T08:30:40+09:00'), first, PREMARKET_TIMES), null)
  })

  // --- 후보 AG T3: 2슬롯(08:30 1단계 / 09:03 2단계) ---
  check('G-AG14 09:03(2단계) 거래일 → 발화 · 09:04 → 미발화 · 휴장일 → 미발화 (AG §2.5-1)', () => {
    assert.equal(dueTrigger(cal, at('2026-08-07T09:03:00+09:00'), null, PREMARKET_TIMES), '2026-08-07 09:03')
    // 분 단위 정확 일치 — 09:04 에 GUI 를 켠 날은 소급 실행이 없다(실패 모드 #20).
    assert.equal(dueTrigger(cal, at('2026-08-07T09:04:00+09:00'), null, PREMARKET_TIMES), null)
    // 휴장일 판정은 engine/calendar.mjs 하나다(토요일 · 광복절).
    assert.equal(dueTrigger(cal, at('2026-08-08T09:03:00+09:00'), null, PREMARKET_TIMES), null)
    assert.equal(dueTrigger(cal, at('2026-08-15T09:03:00+09:00'), null, PREMARKET_TIMES), null)
  })

  check('G-AG15 두 슬롯이 단일 lastFired 로 충돌하지 않는다 — 각각 1회씩 (schedule.ts 무변경 근거)', () => {
    // 키에 시각이 들어 있으므로 1단계 발화 기록이 2단계를 막지 않는다. 막히면 그날 계획이 0건이다.
    let lastFired = null
    const tick = (iso) => {
      const k = dueTrigger(cal, at(iso), lastFired, PREMARKET_TIMES)
      if (k) lastFired = k
      return k
    }
    assert.equal(tick('2026-08-07T08:30:00+09:00'), '2026-08-07 08:30')
    assert.equal(tick('2026-08-07T08:30:20+09:00'), null, '같은 분 재폴링이 두 번 발화했다')
    assert.equal(tick('2026-08-07T09:03:00+09:00'), '2026-08-07 09:03',
      '1단계 발화 기록이 2단계 슬롯을 먹었다 — 단일 lastFired 로는 두 슬롯이 못 산다는 뜻이다')
    assert.equal(tick('2026-08-07T09:03:40+09:00'), null, '같은 분 재폴링이 두 번 발화했다')
    assert.equal(lastFired, '2026-08-07 09:03')
  })

}

// ---------------------------------------------------------------------------
// 데몬 자동 START (WORK-2026-08-18 auto-start S1)
// ---------------------------------------------------------------------------
// 브리핑과 **같은 트리거 골격**을 재사용하는지, 기동 게이트를 우회하지 않는지, 실패 시
// 텔레그램 경로가 호출되는지, GUI 재시작 후 fired 가 초기화돼도 같은 슬롯에서 두 번 뛰지
// 않는지 — 스펙 §⑤ 회귀 항목 4건.
console.log('\n데몬 자동 START (WORK-2026-08-18 · dueTrigger 재사용 / 게이트 통과 / 알림 / idem)')

const guiDaemonControlJs = join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'daemonControl.js')
check('gui/dist/main/daemonControl.js 존재 (없으면 npm --prefix gui run build:main)', () => {
  assert.ok(existsSync(guiDaemonControlJs), `${guiDaemonControlJs} 없음`)
})

if (existsSync(guiDaemonControlJs) && existsSync(guiScheduleJs)) {
  const req = createRequire(import.meta.url)
  const scheduleMod = req(guiScheduleJs)
  const daemonControl = req(guiDaemonControlJs)
  const cal = { isTradingDay, kstParts }

  // 1) 함수 아이덴티티 — 데몬 자동 트리거가 브리핑(schedule.ts)과 **같은** dueTrigger 를 쓴다.
  //    복제하면 휴장일 판정이 갈라져 데몬만 켜지는 사고가 난다(스펙 §⑤ 회귀 항목 1).
  check('★ 자동 트리거는 브리핑과 같은 dueTrigger 함수를 쓴다 (복제 금지)', () => {
    // daemonControl 은 값 import 하지 않으므로 export 로 확인할 수 없다 — 대신 소스에서
    // schedule 을 import 하는지 본다. 함수 자체의 동일성은 schedule.js 케이스가 잠근다.
    const src = readFileSync(join(REPO_ROOT_PATH, 'gui', 'main', 'daemonControl.ts'), 'utf8')
    assert.match(src, /from ['"]\.\/schedule['"]/,
      'daemonControl.ts 가 ./schedule 을 import 하지 않는다 — dueTrigger 를 복제했을 가능성')
    assert.match(src, /dueTrigger\s*\(/,
      'daemonControl.ts 가 dueTrigger 를 호출하지 않는다 — 자체 판정으로 대체됐을 가능성')
    // 컴파일 산출물에도 실제로 dueTrigger 를 부르는 코드가 있는지 다시 확인한다.
    const js = readFileSync(guiDaemonControlJs, 'utf8')
    assert.match(js, /dueTrigger/, 'dist 에 dueTrigger 호출이 없다 — 빌드가 반영되지 않았다')
  })

  // 2) 게이트 통과 필수 — checkStartBlocked 가 실패하면 spawn 하지 않고 알림만 낸다.
  //    우회로가 생기면 여기서 blocked 가 아니라 started 가 나온다(스펙 §⑦).
  await check('★ 게이트 차단 시 spawn 하지 않고 텔레그램 경로가 호출된다 (알림 mock)', async () => {
    // 시간대: 거래일 09:05 KST — 트리거 발화 시각(후보 AG §2.7.2 로 08:50 에서 이동했다).
    const now = new Date('2026-08-07T09:05:00+09:00')
    // 임시 데이터 루트 — .env 없이 두면 checkStartBlocked 가 ".env 없음" 으로 차단한다.
    const dataRoot = mkdtempSync(join(tmpdir(), 'auto-start-blocked-'))
    const roots = { repo: process.cwd(), data: dataRoot }
    let calls = []
    daemonControl._setTelegramNotifierForTest(async (msg) => { calls.push(msg) })
    daemonControl._resetAutoStartFiredForTest()
    try {
      // 시간 주입을 위해 Date 를 잠시 고정한다. dueTrigger 는 now 를 인자로 받으므로
      // 여기서는 tickAutoStart 가 내부에서 만드는 new Date() 만 고정하면 된다.
      const origDate = Date
      globalThis.Date = class extends origDate {
        constructor(...args) { if (args.length === 0) super(now.getTime()); else super(...args) }
        static now() { return now.getTime() }
      }
      globalThis.Date.parse = origDate.parse
      globalThis.Date.UTC = origDate.UTC
      try {
        const result = await daemonControl.tickAutoStart(roots, cal)
        assert.equal(result, 'blocked', `게이트 차단 시 blocked 를 반환해야 한다 (실제: ${result})`)
        assert.equal(calls.length, 1, `텔레그램 알림이 정확히 1건 발송돼야 한다 (실제: ${calls.length})`)
        assert.match(calls[0], /차단/, `알림 문구에 "차단" 이 없다: ${calls[0]}`)
        assert.match(calls[0], /\.env 없음/, `알림에 게이트 사유가 실려야 한다: ${calls[0]}`)
      } finally {
        globalThis.Date = origDate
      }
    } finally {
      daemonControl._setTelegramNotifierForTest(null)
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })

  // 3) 성공/실패 문구 구분 — spawn 실패 경보가 게이트 차단 경보와 다른 문구를 쓴다.
  //    (spawn 자체를 mock 하기가 무거우므로 성공 경로가 아니라 blocked 문구의 차별성을
  //    다시 확인해, 두 실패 유형이 하나로 접히지 않는지 잠근다.)
  check('★ blocked 알림에 "차단", spawn 실패 알림에 "spawn 실패" 가 각각 실린다 (문구 구분)', () => {
    const src = readFileSync(guiDaemonControlJs, 'utf8')
    assert.match(src, /차단/, 'blocked 알림에 "차단" 이 없다 — 실패 유형 구분 상실')
    assert.match(src, /spawn 실패/, 'spawn 실패 알림에 "spawn 실패" 가 없다 — 실패 유형 구분 상실')
    // U-1: 자동 기동은 항상 실거래(--dry-run 없음). 문구에서도 dryRun 이 false 로 나가는지.
    assert.match(src, /startDaemon\(roots,\s*false\)/,
      '자동 START 는 startDaemon(roots, false) — 항상 실거래여야 한다(U-1)')
    // live 자동 기동 시 문구 구분(스펙 §⑦ live: 관문).
    assert.match(src, /실전\(LIVE\)/, '알림 문구에 "실전(LIVE)" 이 없다 — live 자동 기동을 인지시켜야 한다')
  })

  // 4) idem — 같은 슬롯에 두 번 발화되지 않는다. GUI 재시작으로 모듈이 리로드되어도
  //    dueTrigger 의 fired 계약이 다음 폴링을 막는 것이 아니라, **폴링 간격보다 짧은
  //    시간 안에 재시작한 경우** 가 위험이다(§⑦ bug 항목). 여기서는 같은 프로세스 안에서
  //    같은 슬롯을 두 번 tick 해도 두 번째가 skipped 인지 검증한다 — 이것이 fired 초기화
  //    후에도 같은 슬롯이 두 번 spawn 되지 않는 최소 보장이다(모듈 재로드는 시나리오가
  //    아니라 원인일 뿐이라, 같은 슬롯 중복 발화 방지는 dueTrigger 계약 자체로 잠긴다).
  await check('★ 같은 슬롯 (09:05) 두 번 tick — 두 번째는 skipped (idem)', async () => {
    const now = new Date('2026-08-07T09:05:00+09:00')
    // .env 는 없지만 게이트 차단 여부는 상관없다 — 두 번째 호출이 dueTrigger 단계에서
    // 걸러지는 것을 검증한다(첫 호출의 결과와 무관).
    const dataRoot = mkdtempSync(join(tmpdir(), 'auto-start-idem-'))
    const roots = { repo: process.cwd(), data: dataRoot }
    let calls = []
    daemonControl._setTelegramNotifierForTest(async (msg) => { calls.push(msg) })
    daemonControl._resetAutoStartFiredForTest()
    try {
      const origDate = Date
      globalThis.Date = class extends origDate {
        constructor(...args) { if (args.length === 0) super(now.getTime()); else super(...args) }
        static now() { return now.getTime() }
      }
      globalThis.Date.parse = origDate.parse
      globalThis.Date.UTC = origDate.UTC
      try {
        const first = await daemonControl.tickAutoStart(roots, cal)
        const second = await daemonControl.tickAutoStart(roots, cal)
        // 첫 호출은 게이트에 걸리든 성공하든 dueTrigger 를 통과했으니 발화 기록이 남는다.
        assert.notEqual(first, 'skipped', `첫 tick 이 skipped 다 — dueTrigger 시각 판정이 안 맞는다: ${first}`)
        assert.equal(second, 'skipped', `같은 슬롯 두 번째 tick 은 skipped 여야 한다 (실제: ${second})`)
        // 알림도 두 번 나가지 않는다.
        assert.equal(calls.length, 1, `같은 슬롯에 알림이 2회 이상 나갔다: ${calls.length}건`)
      } finally {
        globalThis.Date = origDate
      }
    } finally {
      daemonControl._setTelegramNotifierForTest(null)
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })

  // 5) GUI 재시작 시나리오 — 09:05 직전(예: 09:04:59)에 재시작하면 fired 가 초기화돼도
  //    바로 다음 폴링에서 dueTrigger 가 정확히 09:05 슬롯 1회만 잡는다. **09:05 지난 뒤**
  //    재시작하면 소급 실행이 없어 다시 뛰지 않는다(불변식 6).
  await check('★ GUI 재시작 후 09:05 지나면 소급 실행 없음 (불변식 6 · fired 초기화 무해)', async () => {
    const now = new Date('2026-08-07T09:06:00+09:00') // 09:05 가 이미 지났다
    const dataRoot = mkdtempSync(join(tmpdir(), 'auto-start-recover-'))
    const roots = { repo: process.cwd(), data: dataRoot }
    let calls = []
    daemonControl._setTelegramNotifierForTest(async (msg) => { calls.push(msg) })
    // "재시작" = fired 가 null 로 초기화된 상태(모듈 로드 직후와 동일). 소급 없음 규칙은
    // dueTrigger 의 "분 단위 정확 일치" 계약이 잠근다 — 09:05 가 지난 뒤에는 fired 가 null
    // 이어도 09:05 슬롯이 다시 뛰지 않는다.
    daemonControl._resetAutoStartFiredForTest()
    try {
      const origDate = Date
      globalThis.Date = class extends origDate {
        constructor(...args) { if (args.length === 0) super(now.getTime()); else super(...args) }
        static now() { return now.getTime() }
      }
      globalThis.Date.parse = origDate.parse
      globalThis.Date.UTC = origDate.UTC
      try {
        const result = await daemonControl.tickAutoStart(roots, cal)
        assert.equal(result, 'skipped',
          `09:06 재시작 후 tick 이 skipped 가 아니다 — 소급 실행 금지 규칙이 깨졌다: ${result}`)
        assert.equal(calls.length, 0,
          `소급 실행이 없으면 알림도 안 가야 한다 (실제: ${calls.length}건)`)
      } finally {
        globalThis.Date = origDate
      }
    } finally {
      daemonControl._setTelegramNotifierForTest(null)
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })

  // -------------------------------------------------------------------------
  // 스펙 ③ §7.6 — 편성 락 ↔ 자동 START (G-M33~G-M36 · B4 2차 방어 · ⚠️ ratelimit)
  //
  // 잠그는 것: **차단이 아니라 지연**이다. 편성 락 하나로 그날 감시가 0 이 되면
  // (`tickAutoStart` 는 소급 실행이 없다) 겹침을 막은 대가로 손절 감시를 통째로 잃는다.
  // -------------------------------------------------------------------------
  /** KST 시각을 고정한다 — `tickAutoStart` 가 내부에서 만드는 `new Date()` 만 잡으면 된다. */
  const atFixedTime = async (iso, fn) => {
    const now = new Date(iso)
    const origDate = Date
    globalThis.Date = class extends origDate {
      constructor(...args) { if (args.length === 0) super(now.getTime()); else super(...args) }
      static now() { return now.getTime() }
    }
    globalThis.Date.parse = origDate.parse
    globalThis.Date.UTC = origDate.UTC
    try {
      return await fn()
    } finally {
      globalThis.Date = origDate
    }
  }

  /**
   * ★ **spawn 방지 안전벨트.** 아래 케이스들은 게이트를 통과하는 `.env` 를 쓴다 — 지연이
   *   동작하지 않으면 `startDaemon` 이 **진짜 데몬을 띄운다**(구현 전 실행에서 실제로 관측했다).
   *   재배치 훅을 켜 두면 `checkStartBlocked` 를 통과해도 spawn 직전에 멈춘다.
   *
   *   ⚠️ **브리핑 훅을 쓰면 안 된다** — 후보 AG §2.7.1 이후 그 훅은 `tickAutoStart` 에서
   *   **지연 사유**라, 안전벨트로 쓰면 아래 케이스들이 전부 `deferred` 로 접혀 초록인 채
   *   죽는다(재배치 훅은 `startDaemon` 안에서만 보므로 판정을 가리지 않는다).
   */
  const withNoSpawn = async (fn) => {
    daemonControl.setRolloverProbe(() => true)
    try {
      return await fn()
    } finally {
      daemonControl.setRolloverProbe(() => false)
    }
  }

  /**
   * 편성 락 파일. **mtime 을 명시로 준다** — 나이 판정은 `Date.now()` 기준인데 아래
   * 케이스들이 시각을 고정하므로, 실제 파일 시각을 그대로 두면 나이가 음수가 된다.
   */
  const writeBuildPlanLock = (dataRoot, mtime) => {
    const file = join(dataRoot, 'state', 'build-plan.pid')
    writeFileSync(file, String(process.pid))
    utimesSync(file, mtime, mtime)
  }

  /** 게이트를 통과하는 최소 `.env`. 이게 없으면 `.env 없음` 에서 먼저 걸려 편성 락까지 못 간다. */
  const writeGateEnv = (dataRoot) =>
    writeFileSync(
      join(dataRoot, '.env'),
      'TRADING_MODE=paper\nKIS_BASE_URL=https://openapivts.koreainvestment.com:29443\n' +
        'KIS_APP_KEY=k\nKIS_APP_SECRET=s\nKIS_CANO=12345678\nKIS_ACNT_PRDT_CD=01\n',
    )

  check('G-M33 GUI·엔진의 build-plan 락 나이 상한이 같은 값이다 (§7.6 · 5회차)', () => {
    const minutesOf = (path, label) => {
      const src = readFileSync(path, 'utf8')
      const m = src.match(/BUILD_PLAN_LOCK_MAX_AGE_MS\s*=\s*(\d+)\s*\*\s*60\s*\*\s*1000/)
      assert.ok(m, `${label} 에 BUILD_PLAN_LOCK_MAX_AGE_MS 선언이 없다`)
      return Number(m[1])
    }
    const engine = minutesOf(join(REPO_ROOT_PATH, 'engine', 'daemonPid.mjs'), 'engine/daemonPid.mjs')
    const gui = minutesOf(join(REPO_ROOT_PATH, 'gui', 'main', 'daemonControl.ts'), 'gui/main/daemonControl.ts')
    assert.equal(engine, 15, `엔진 상한이 15분이 아니다 (${engine}분) — 실측 34.6분 편성에는 touch 가 짝이다`)
    assert.equal(gui, engine, `GUI(${gui}분)와 엔진(${engine}분)이 갈라졌다 — 두 쪽이 다른 판정을 낸다`)
  })

  await check('G-M34 살아 있는 편성 락은 START 를 막고, stale(15분 초과) 락은 막지 않는다 (§7.6)', async () => {
    const src = readFileSync(join(REPO_ROOT_PATH, 'gui', 'main', 'daemonControl.ts'), 'utf8')
    assert.match(src, /AUTO_START_DEFER_REASON = '계획 편성 실행 중'/, '차단 사유 상수가 없다')
    assert.match(src, /reason: AUTO_START_DEFER_REASON/, 'checkStartBlocked 가 사유를 내지 않는다 — 배너에 안 뜬다')

    const dataRoot = mkdtempSync(join(tmpdir(), 'auto-start-stale-lock-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
    writeGateEnv(dataRoot)
    // 고정 시각(09:05) 기준 16분 전 — 상한 15분을 넘겨 stale 이다.
    writeBuildPlanLock(dataRoot, new Date(Date.parse('2026-08-07T08:49:00+09:00')))
    const calls = []
    daemonControl._setTelegramNotifierForTest(async (m) => calls.push(m))
    daemonControl._resetAutoStartFiredForTest()
    try {
      const r = await withNoSpawn(() => atFixedTime('2026-08-07T09:05:00+09:00', () =>
        daemonControl.tickAutoStart({ repo: process.cwd(), data: dataRoot }, cal)))
      assert.notEqual(r, 'deferred', 'stale 락이 START 를 지연시켰다 — 크래시가 남긴 파일이 감시를 막는다')
    } finally {
      daemonControl._setTelegramNotifierForTest(null)
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })

  await check('G-M35 편성 락이 있으면 차단이 아니라 지연이다 — 알림 0건 · 슬롯 미소비 (⚠️ 감시 공백)', async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'auto-start-defer-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
    writeGateEnv(dataRoot)
    writeBuildPlanLock(dataRoot, new Date(Date.parse('2026-08-07T09:04:30+09:00')))
    const roots = { repo: process.cwd(), data: dataRoot }
    const calls = []
    daemonControl._setTelegramNotifierForTest(async (m) => calls.push(m))
    daemonControl._resetAutoStartFiredForTest()
    try {
      const first = await withNoSpawn(() => atFixedTime('2026-08-07T09:05:00+09:00', () => daemonControl.tickAutoStart(roots, cal)))
      assert.equal(first, 'deferred', `편성 중에는 지연이어야 한다 (실제: ${first}) — blocked 면 그날 감시가 0 이 된다`)
      assert.equal(calls.length, 0, `지연은 조용하다 — 알림 ${calls.length}건`)

      // 08:50 슬롯을 소비하지 않았으므로 다음 폴링이 다시 시도한다 (dueTrigger 는 08:51 에
      // 발화하지 않는다 — 지연 상태가 그 자리를 대신한다).
      const again = await withNoSpawn(() => atFixedTime('2026-08-07T09:06:00+09:00', () => daemonControl.tickAutoStart(roots, cal)))
      assert.equal(again, 'deferred', `락이 남아 있으면 계속 지연이어야 한다 (실제: ${again})`)
      assert.equal(calls.length, 0, `반복 지연에도 알림은 없다 — ${calls.length}건`)

      // 편성이 끝나면(락 해제) 다음 폴링이 정상 경로로 간다. 여기서 'started' 를 요구하지
      // 않는 이유: 성공 경로는 **진짜 데몬을 spawn** 한다 — 테스트가 KIS 프로세스를 띄우면 안 된다.
      // 대신 재배치 락으로 갈아 끼워 "지연이 풀리고 게이트가 다시 평가된다" 를 확인한다.
      unlinkSync(join(dataRoot, 'state', 'build-plan.pid'))
      writeFileSync(join(dataRoot, 'state', 'rollover.pid'), String(process.pid))
      const resumed = await withNoSpawn(() => atFixedTime('2026-08-07T09:06:20+09:00', () => daemonControl.tickAutoStart(roots, cal)))
      assert.equal(resumed, 'blocked', `락 해제 후 재평가되지 않았다 (실제: ${resumed})`)
      assert.equal(calls.length, 1, `다른 사유는 즉시 알린다 — 알림 ${calls.length}건`)
      assert.match(calls[0], /재배치 실행 중/, `사유가 실려야 한다: ${calls[0]}`)
    } finally {
      daemonControl._setTelegramNotifierForTest(null)
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })

  await check('G-M36 지연 상한은 KST 09:20 — 알림 1건 + 확정, 수동 START 는 조용히 해제 (idem)', async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'auto-start-deadline-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
    writeGateEnv(dataRoot)
    writeBuildPlanLock(dataRoot, new Date(Date.parse('2026-08-07T09:04:30+09:00')))
    const roots = { repo: process.cwd(), data: dataRoot }
    const calls = []
    daemonControl._setTelegramNotifierForTest(async (m) => calls.push(m))
    daemonControl._resetAutoStartFiredForTest()
    try {
      assert.equal(await withNoSpawn(() => atFixedTime('2026-08-07T09:05:00+09:00', () => daemonControl.tickAutoStart(roots, cal))), 'deferred')
      // 편성이 계속 돌고 있다 — 엔진은 락을 touch 한다(G-M33 주석). 그래야 상한 도달 시점에도
      // 여전히 '지연 사유' 다: touch 를 빼면 15분 상한에 락이 먼저 stale 이 돼 다른 축을 재게 된다.
      writeBuildPlanLock(dataRoot, new Date(Date.parse('2026-08-07T09:19:00+09:00')))
      const atDeadline = await withNoSpawn(() => atFixedTime('2026-08-07T09:20:00+09:00', () => daemonControl.tickAutoStart(roots, cal)))
      assert.equal(atDeadline, 'blocked', `09:20 도달 시 확정돼야 한다 (실제: ${atDeadline})`)
      assert.equal(calls.length, 1, `상한 도달 알림은 정확히 1건 (실제: ${calls.length})`)
      // ⚠️ /편성/ 로는 못 잡는다 — 옛 마지막 줄("편성을 끝내고…")이 **사유와 무관하게** 매칭돼
      //    지연 사유 삼항을 뒤집어도 초록이었다(T3 리뷰). 사유 문자열 자체로 좁힌다.
      assert.match(calls[0], /계획 편성 실행 중/, `상한 알림에 이 축의 지연 사유가 없다: ${calls[0]}`)
      const after = await withNoSpawn(() => atFixedTime('2026-08-07T09:20:20+09:00', () => daemonControl.tickAutoStart(roots, cal)))
      assert.equal(after, 'skipped', `확정 후에는 재시도하지 않는다 (실제: ${after})`)
      assert.equal(calls.length, 1, `재발송이 있었다: ${calls.length}건`)
    } finally {
      daemonControl._setTelegramNotifierForTest(null)
      rmSync(dataRoot, { recursive: true, force: true })
    }

    // 지연 중 사용자가 수동 START 하면 조용히 해제된다 (알림 0건).
    const dataRoot2 = mkdtempSync(join(tmpdir(), 'auto-start-manual-'))
    mkdirSync(join(dataRoot2, 'state'), { recursive: true })
    writeGateEnv(dataRoot2)
    writeBuildPlanLock(dataRoot2, new Date(Date.parse('2026-08-07T09:04:30+09:00')))
    const roots2 = { repo: process.cwd(), data: dataRoot2 }
    const calls2 = []
    daemonControl._setTelegramNotifierForTest(async (m) => calls2.push(m))
    daemonControl._resetAutoStartFiredForTest()
    try {
      assert.equal(await withNoSpawn(() => atFixedTime('2026-08-07T09:05:00+09:00', () => daemonControl.tickAutoStart(roots2, cal))), 'deferred')
      // 사용자가 손으로 켰다 — daemon.pid 가 살아 있다.
      writeFileSync(join(dataRoot2, 'state', 'daemon.pid'), String(process.pid))
      const r = await withNoSpawn(() => atFixedTime('2026-08-07T09:06:00+09:00', () => daemonControl.tickAutoStart(roots2, cal)))
      assert.equal(r, 'busy', `수동 START 를 인지하지 못했다 (실제: ${r})`)
      assert.equal(calls2.length, 0, `조용히 해제해야 한다 — 알림 ${calls2.length}건`)
      const after = await withNoSpawn(() => atFixedTime('2026-08-07T09:06:20+09:00', () => daemonControl.tickAutoStart(roots2, cal)))
      assert.equal(after, 'skipped', `해제 후 슬롯이 다시 뛰었다 (실제: ${after})`)
    } finally {
      daemonControl._setTelegramNotifierForTest(null)
      rmSync(dataRoot2, { recursive: true, force: true })
    }
  })

  // -------------------------------------------------------------------------
  // 후보 AG §2.7.1 — `premarketRunning()` 을 지연 사유로 승격 (G-AG16)
  //
  // 잠그는 것: **락이 풀린 구간**이다. 2단계는 `apply-plan` 으로 끝나는데 그 스크립트는
  // build-plan 락을 쥐지 않는다 → `checkStartBlocked` 는 `null` → 승격이 없으면
  // `startDaemon` 이 409(`premarketBusy`)를 내고 `tickAutoStart` 가 **'failed' 로 확정**하며
  // 슬롯을 소비한다(소급 실행 없음 = 그날 데몬이 뜨지 않는다). 이 구간은 매 거래일 열린다.
  // -------------------------------------------------------------------------
  await check('G-AG16 ⓒ 브리핑 실행 중은 차단이 아니라 지연 — 락 없는 apply-plan 구간 · 상한 09:20 경계 (§2.7.1)', async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'auto-start-premarket-defer-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
    writeGateEnv(dataRoot)
    // ⚠️ 편성 락을 **일부러 만들지 않는다** — 그게 이 케이스의 전부다(있으면 다른 축을 잰다).
    assert.equal(existsSync(join(dataRoot, 'state', 'build-plan.pid')), false, '전제가 깨졌다')
    const roots = { repo: process.cwd(), data: dataRoot }
    const calls = []
    daemonControl._setTelegramNotifierForTest(async (m) => calls.push(m))
    daemonControl._resetAutoStartFiredForTest()
    // 브리핑 훅이 이 케이스의 입력이다. **spawn 안전벨트를 겸한다** — 승격이 되돌려져도
    // `startDaemon` 의 `premarketBusy` 검사가 spawn 직전에 막는다(그때 반환은 'failed' 다).
    daemonControl.setPremarketProbe(() => true)
    try {
      const first = await atFixedTime('2026-08-07T09:05:00+09:00', () => daemonControl.tickAutoStart(roots, cal))
      assert.equal(first, 'deferred',
        `브리핑 중에는 지연이어야 한다 (실제: ${first}) — 'failed' 면 슬롯이 소비돼 그날 데몬이 안 뜬다`)
      assert.equal(calls.length, 0, `지연은 조용하다 — 알림 ${calls.length}건`)
      assert.equal(existsSync(join(dataRoot, 'logs')), false, 'startDaemon 이 호출됐다 — 로그 디렉터리가 생겼다')

      // 슬롯 미소비 — dueTrigger 가 발화하지 않는 시각에도 재시도가 이어진다.
      const again = await atFixedTime('2026-08-07T09:06:00+09:00', () => daemonControl.tickAutoStart(roots, cal))
      assert.equal(again, 'deferred', `재시도가 끊겼다 (실제: ${again}) — 슬롯을 소비했다는 뜻이다`)

      // 상한 경계: 09:19 지연 · 09:20 확정. 두 상수가 함께 움직이지 않으면 여기서 갈린다.
      const edge = await atFixedTime('2026-08-07T09:19:00+09:00', () => daemonControl.tickAutoStart(roots, cal))
      assert.equal(edge, 'deferred', `09:19 는 상한 이전이다 (실제: ${edge})`)
      assert.equal(calls.length, 0, `상한 전 알림 ${calls.length}건`)

      const over = await atFixedTime('2026-08-07T09:20:00+09:00', () => daemonControl.tickAutoStart(roots, cal))
      assert.equal(over, 'blocked', `09:20 상한에서 확정돼야 한다 (실제: ${over})`)
      assert.equal(calls.length, 1, `상한 알림은 정확히 1건 (실제: ${calls.length})`)
      assert.match(calls[0], /장전 브리핑 실행 중/, `지연 사유가 실려야 한다: ${calls[0]}`)
      assert.match(calls[0], /09:20/, `상한 시각 문구가 상수와 갈렸다(옛 09:00): ${calls[0]}`)
      // 🚨 **문구가 사용자를 무감시 공백에서 기다리게 하면 안 된다** — 이 분기는 "기동하지 않기로
      //    확정한" 알림이다(AH 가 DAEMON_HOLDINGS 에서 고친 것과 같은 유형 · T3 리뷰 차단 1).
      assert.doesNotMatch(calls[0], /기동합니다/,
        `상한 도달 알림이 자동 기동을 약속한다 — 사용자를 무감시 공백에 세워 둔다: ${calls[0]}`)
      assert.match(calls[0], /수동 START/, `수동 START 가 필요하다는 안내가 없다: ${calls[0]}`)
      assert.match(calls[0], /손절 감시가 돌지 않습니다/, `지금 감시가 0 이라는 사실이 빠졌다: ${calls[0]}`)
      // 사유에 따라 **사용자가 찾을 대상**이 다르다(옛 고정 문구 "편성을 끝내고" = 엉뚱한 곳 안내).
      assert.match(calls[0], /장전 브리핑\(2단계\)이 끝나면/,
        `다음 할 일이 사유와 갈렸다 — 브리핑 지연인데 편성을 가리킨다: ${calls[0]}`)
      assert.equal(existsSync(join(dataRoot, 'logs')), false, '상한 도달 후 기동했다 — ⛔ 강제 기동 금지')
    } finally {
      daemonControl.setPremarketProbe(() => false)
      daemonControl._setTelegramNotifierForTest(null)
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })

  // -------------------------------------------------------------------------
  // 후보 AP — 자동 START 배지 상태는 main 이 판정하고 지연을 놓침으로 읽지 않는다 (G-AP1)
  //
  // 잠그는 것: `buildAutoStart` 의 5상태 · 판정 순서 · "오늘" = 키의 날짜 접두 · 놓침은 엄격 `>`.
  // 상태는 **`tickAutoStart` 실경로**로 만든다(⛔ test-only setter 금지 · 스펙 R1-3).
  // 값 단언(ⓐ~ⓕ)과 소스 grep(ⓖ)을 함께 둔다 — 렌더러 몫(ⓗ)은 렌더러 변경과 함께 들어온다.
  // -------------------------------------------------------------------------
  const apRoot = (tag) => {
    const dataRoot = mkdtempSync(join(tmpdir(), `ap1-${tag}-`))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
    writeGateEnv(dataRoot)
    return { repo: process.cwd(), data: dataRoot }
  }
  const apPhase = (iso) => daemonControl.buildAutoStart(cal, new Date(iso))
  const apRun = async (tag, fn) => {
    const roots = apRoot(tag)
    const calls = []
    daemonControl._setTelegramNotifierForTest(async (m) => calls.push(m))
    daemonControl._resetAutoStartFiredForTest()
    try {
      await fn(roots, calls)
    } finally {
      daemonControl._resetAutoStartFiredForTest()
      daemonControl._setTelegramNotifierForTest(null)
      rmSync(roots.data, { recursive: true, force: true })
    }
  }

  await check('G-AP1 ⓐ 9/23 재현 — 편성 지연 중 09:06:56 은 DEFERRED (놓침 아님) · 상한은 상수에서', async () => {
    assert.equal(typeof daemonControl.buildAutoStart, 'function', 'buildAutoStart 가 export 되지 않았다')
    await apRun('deferred', async (roots) => {
      writeBuildPlanLock(roots.data, new Date(Date.parse('2026-08-07T09:04:30+09:00')))
      const r = await withNoSpawn(() => atFixedTime('2026-08-07T09:05:00+09:00', () => daemonControl.tickAutoStart(roots, cal)))
      assert.equal(r, 'deferred', `전제: 지연이어야 한다 (실제: ${r})`)
      const s = apPhase('2026-08-07T09:06:56+09:00')
      assert.equal(s.phase, 'DEFERRED', `지연 중을 ${s.phase} 로 읽었다 — 화면이 헛된 수동 START 를 지시한다`)
      assert.equal(s.deferDeadline, '09:20', `deferDeadline=${s.deferDeadline}`)
      assert.equal(s.triggerTime, '09:05', `triggerTime=${s.triggerTime}`)
      assert.equal(s.notStartedReason, null, 'DEFERRED 에 사유가 실렸다')
      for (const k of ['staleToday', 'firedToday', 'triggerTimePassed'])
        assert.equal(k in s, false, `삭제된 필드 ${k} 가 남아 있다 — 같은 뜻의 필드가 두 벌이다`)
    })
  })

  await check('G-AP1 ⓑ 진짜 놓침 경계 — 트리거 분 안은 NONE · 분이 끝나야 MISSED (엄격 >)', async () => {
    await apRun('missed', async () => {
      assert.equal(apPhase('2026-08-07T09:04:59+09:00').phase, 'NONE')
      assert.equal(apPhase('2026-08-07T09:05:30+09:00').phase, 'NONE',
        '트리거 분 안(폴링 대기)을 놓침으로 읽었다 — 09:05:00~첫 폴링 사이 거짓 배지')
      const s = apPhase('2026-08-07T09:06:00+09:00')
      assert.equal(s.phase, 'MISSED', `발화·지연·기동 없이 분이 지났는데 ${s.phase}`)
      assert.equal(s.notStartedReason, null)
    })
  })

  await check('G-AP1 ⓒⓕ 날짜를 넘긴 발화 키는 오늘을 가리지 않는다 · busy 는 STARTED · 휴장일 NONE', async () => {
    await apRun('stale-key', async (roots) => {
      // 어제(08-06) 이미 떠 있던 데몬 → busy 로 어제 키가 남는다(GUI 상주 시나리오).
      writeFileSync(join(roots.data, 'state', 'daemon.pid'), String(process.pid))
      const r = await withNoSpawn(() => atFixedTime('2026-08-06T09:05:00+09:00', () => daemonControl.tickAutoStart(roots, cal)))
      assert.equal(r, 'busy', `전제: busy 여야 한다 (실제: ${r})`)
      assert.equal(apPhase('2026-08-06T09:06:00+09:00').phase, 'STARTED', '오늘 busy 발화는 STARTED 다 (ⓕ)')
      const s = apPhase('2026-08-07T09:06:00+09:00')
      assert.equal(s.phase, 'MISSED', `어제 키가 오늘의 놓침을 가렸다 (실제: ${s.phase}) — 거짓 음성`)
      assert.equal(apPhase('2026-08-08T10:00:00+09:00').phase, 'NONE', '토요일은 NONE 이다 (ⓕ)')
    })
  })

  await check('G-AP1 ⓓ 지연 상한 도달은 NOT_STARTED — 사유는 지연 사유 라벨', async () => {
    await apRun('deadline', async (roots) => {
      writeBuildPlanLock(roots.data, new Date(Date.parse('2026-08-07T09:04:30+09:00')))
      assert.equal(await withNoSpawn(() => atFixedTime('2026-08-07T09:05:00+09:00', () => daemonControl.tickAutoStart(roots, cal))), 'deferred')
      writeBuildPlanLock(roots.data, new Date(Date.parse('2026-08-07T09:19:00+09:00')))
      assert.equal(await withNoSpawn(() => atFixedTime('2026-08-07T09:20:00+09:00', () => daemonControl.tickAutoStart(roots, cal))), 'blocked')
      const s = apPhase('2026-08-07T09:20:20+09:00')
      assert.equal(s.phase, 'NOT_STARTED', `기동하지 못한 날 화면이 ${s.phase} 로 침묵한다`)
      assert.equal(s.notStartedReason, '계획 편성 실행 중', `사유=${s.notStartedReason}`)
      assert.equal(apPhase('2026-08-10T09:20:20+09:00').phase, 'MISSED', '어제의 NOT_STARTED 가 다음 거래일로 번졌다')
    })
  })

  await check('G-AP1 ⓔ 게이트 차단은 NOT_STARTED — 사유는 짧은 라벨(상세·pid 없음)', async () => {
    await apRun('gate', async (roots) => {
      writeFileSync(join(roots.data, 'state', 'rollover.pid'), String(process.pid))
      const r = await withNoSpawn(() => atFixedTime('2026-08-07T09:05:00+09:00', () => daemonControl.tickAutoStart(roots, cal)))
      assert.equal(r, 'blocked', `전제: 차단이어야 한다 (실제: ${r})`)
      const s = apPhase('2026-08-07T09:05:30+09:00')
      assert.equal(s.phase, 'NOT_STARTED', `게이트 차단을 ${s.phase} 로 읽었다`)
      assert.equal(s.notStartedReason, '재배치 실행 중', `사유=${s.notStartedReason}`)
    })
  })

  // -------------------------------------------------------------------------
  // 후보 BC — 자동 START 성공은 기동 확인(창 안 생존) 뒤에만 알린다 (G-BC1)
  //
  // 실경로로 잰다: roots.repo 를 가짜 리포로 돌려 `engine/daemon.mjs` 자리에 즉시 끝나는/오래 사는
  // 스크립트를 둔다 — 진짜 데몬은 뜰 수 없다. 확인 창은 테스트 setter 로 줄인다.
  // -------------------------------------------------------------------------
  const bcRun = async (tag, daemonSrc, fn) => {
    const fakeRepo = mkdtempSync(join(tmpdir(), `bc1-repo-${tag}-`))
    mkdirSync(join(fakeRepo, 'engine'), { recursive: true })
    writeFileSync(join(fakeRepo, 'engine', 'daemon.mjs'), daemonSrc)
    await apRun(`bc-${tag}`, async (roots, calls) => {
      daemonControl._setBootConfirmMsForTest(1500)
      try {
        await fn({ repo: fakeRepo, data: roots.data }, calls)
      } finally {
        daemonControl._setBootConfirmMsForTest(60_000)
        // 자식이 로그 fd 를 쥔 채면 임시 루트 삭제가 실패하고 다음 케이스가 busy 로 접힌다 — 종료까지 기다린다.
        if (daemonControl.daemonRunState(roots.data).kind === 'gui') await daemonControl.stopDaemonForQuit(roots)
      }
    })
    rmSync(fakeRepo, { recursive: true, force: true })
  }

  await check('G-BC1 ⓐ 기동 직후 종료 → failed · 실패 알림 1건(성공 0) · 배지 NOT_STARTED', async () => {
    await bcRun('exit', 'process.exit(3)\n', async (roots, calls) => {
      const r = await atFixedTime('2026-08-07T09:05:00+09:00', () => daemonControl.tickAutoStart(roots, cal))
      assert.equal(r, 'failed', `기동 직후 끝난 데몬을 ${r} 로 읽었다`)
      assert.equal(calls.length, 1, `알림 ${calls.length}건`)
      assert.match(calls[0], /기동 직후 종료/)
      assert.match(calls[0], /종료 코드: 3/)
      assert.doesNotMatch(calls[0], /성공/, '실패 알림에 "성공" 이 섞였다')
      assert.doesNotMatch(calls[0], /daemon\.mjs|bc1-repo|[A-Za-z]:\\/, '알림에 경로가 실렸다')
      const s = apPhase('2026-08-07T09:06:00+09:00')
      assert.equal(s.phase, 'NOT_STARTED', `배지가 ${s.phase} 로 남았다 — 거짓 STARTED`)
      assert.equal(s.notStartedReason, '기동 직후 종료')
    })
  })

  await check('G-BC1 ⓑ 확인 창을 살아서 넘김 → started · 성공 알림 1건 · 배지 STARTED', async () => {
    await bcRun('alive', 'setTimeout(() => {}, 30000)\n', async (roots, calls) => {
      const r = await atFixedTime('2026-08-07T09:05:00+09:00', () => daemonControl.tickAutoStart(roots, cal))
      assert.equal(r, 'started', `살아 있는 데몬을 ${r} 로 읽었다`)
      assert.equal(calls.length, 1, `알림 ${calls.length}건`)
      assert.match(calls[0], /자동 START 성공/)
      assert.match(calls[0], /기동 확인: 2초 생존/)
      assert.equal(apPhase('2026-08-07T09:06:00+09:00').phase, 'STARTED')
    })
  })

  await check('G-BC1 ⓒ 확인 창 안에 사용자 STOP → 알림 0건 (거짓 경고 금지)', async () => {
    await bcRun('stop', 'setTimeout(() => {}, 30000)\n', async (roots, calls) => {
      const p = atFixedTime('2026-08-07T09:05:00+09:00', () => daemonControl.tickAutoStart(roots, cal))
      await new Promise((res) => setTimeout(res, 300))
      const q = await daemonControl.stopDaemonForQuit(roots)
      assert.equal(q.ok, true, `전제: STOP 이 끝나야 한다 (${q.reason})`)
      assert.equal(await p, 'started', '전제: 기동 경로를 탔어야 한다(busy·blocked 로 접히면 이 단언은 죽는다)')
      assert.equal(calls.length, 0, `사용자 STOP 에 알림 ${calls.length}건: ${calls[0]}`)
    })
  })

  await check('G-BC1 ⓔ 확인 창 안 exit 0(웹 원격 STOP·신호) → 알림 0건 · 부팅 거부는 exit 1 이라 ⓐ 가 잡는다', async () => {
    await bcRun('exit0', 'process.exit(0)\n', async (roots, calls) => {
      const r = await atFixedTime('2026-08-07T09:05:00+09:00', () => daemonControl.tickAutoStart(roots, cal))
      assert.equal(r, 'started', `의도된 종료를 ${r} 로 읽었다`)
      assert.equal(calls.length, 0, `의도된 종료에 알림 ${calls.length}건: ${calls[0]}`)
    })
  })

  check('G-BC1 ⓓ 소스 — 성공 문구는 waitForExit 뒤 · hostGuard 거부 문구에 옛 보정 0건', () => {
    const src = readFileSync(join(REPO_ROOT_PATH, 'gui', 'main', 'daemonControl.ts'), 'utf8')
    const start = src.indexOf('export async function tickAutoStart(')
    assert.ok(start >= 0, 'tickAutoStart 선언을 찾지 못했다')
    const body = src.slice(start)
    const wait = body.indexOf('waitForExit(c, autoStartBootConfirmMs)')
    const ok = body.indexOf('데몬 자동 START 성공')
    assert.ok(wait >= 0 && ok >= 0, `확인 대기(${wait}) 또는 성공 문구(${ok})가 없다`)
    assert.ok(wait < ok, '성공 문구가 기동 확인보다 앞이다 — spawn 직후 거짓 성공')
    const hg = readFileSync(join(REPO_ROOT_PATH, 'engine', 'hostGuard.mjs'), 'utf8')
    assert.equal(hg.includes('자동 START 성공'), false, 'hostGuard 에 옛 보정 문구가 남았다')
  })

  check('G-AP1 ⓖ buildAutoStart 는 시각을 원천 상수에서 파생한다 (리터럴 0건 · 상한 선언 형태 유지)', () => {
    const src = readFileSync(join(REPO_ROOT_PATH, 'gui', 'main', 'daemonControl.ts'), 'utf8')
    const start = src.indexOf('export function buildAutoStart(')
    assert.ok(start >= 0, 'buildAutoStart 선언을 찾지 못했다')
    const endMatch = /\r?\n\}\r?\n/.exec(src.slice(start))
    assert.ok(endMatch, 'buildAutoStart 본문 끝을 찾지 못했다 — 경계 구분자 -1 은 실패다')
    const body = src.slice(start, start + endMatch.index)
    const count = (re) => (body.match(re) ?? []).length
    assert.equal(count(/hhmmOfMinutes\(AUTO_START_DEFER_DEADLINE_MIN\)/g), 1, 'deferDeadline 이 상수에서 파생되지 않는다')
    assert.ok(count(/AUTO_START_TIMES\[0\]/g) >= 1, 'triggerTime·놓침 판정이 AUTO_START_TIMES 를 읽지 않는다')
    assert.equal(count(/'0?9:\d\d'/g), 0, 'buildAutoStart 에 아침 시각 리터럴이 있다 (AG 조항)')
    assert.equal(count(/autoStartFired\s*===\s*null/g), 0, '"오늘" 판정을 null 비교로 되돌렸다 (§1.1-3ⓐ)')
    assert.equal((src.match(/AUTO_START_DEFER_DEADLINE_MIN\s*=\s*9\s*\*\s*60\s*\+\s*20/g) ?? []).length, 1,
      '상한 선언 형태(9 * 60 + 20)가 바뀌었다 — G-AN1 ⓐ 가 그 모양으로 판독한다')
  })

  check('G-AP1 ⓗ 렌더러는 5상태를 그대로 그린다 · 지연 문구에 수동 기동 지시 0건', () => {
    const hookPath = join(REPO_ROOT_PATH, 'gui', 'renderer', 'src', 'hooks', 'useDaemon.ts')
    const tsxPath = join(REPO_ROOT_PATH, 'gui', 'renderer', 'src', 'components', 'DaemonControl.tsx')
    const hookSrc = readFileSync(hookPath, 'utf8')
    const tsxSrc = readFileSync(tsxPath, 'utf8')

    // 1. useDaemon.ts 의 `autoStart:` 타입 블록 안에 삭제된 필드가 남아 있지 않다.
    const blockStart = hookSrc.indexOf('autoStart:')
    assert.ok(blockStart >= 0, 'useDaemon.ts 에서 autoStart: 타입 선언을 찾지 못했다')
    const blockEndMatch = /\r?\n\s*\}/.exec(hookSrc.slice(blockStart))
    assert.ok(blockEndMatch, 'autoStart 타입 블록의 끝(줄바꿈+})을 찾지 못했다 — 경계 구분자 -1 은 실패다')
    const autoStartBlock = hookSrc.slice(blockStart, blockStart + blockEndMatch.index)
    assert.equal((autoStartBlock.match(/staleToday/g) ?? []).length, 0,
      'autoStart 타입 블록에 삭제된 staleToday 가 남아 있다')
    assert.equal((hookSrc.match(/autoStart\.staleToday/g) ?? []).length, 0,
      'useDaemon.ts 에 autoStart.staleToday 참조가 남아 있다')
    assert.equal((tsxSrc.match(/autoStart\.staleToday/g) ?? []).length, 0,
      'DaemonControl.tsx 에 autoStart.staleToday 참조가 남아 있다')

    // 2. 3상태 문자열이 렌더러 어딘가(타입 선언 또는 분기 비교)에 등장한다.
    const combined = hookSrc + '\n' + tsxSrc
    for (const phase of ['MISSED', 'DEFERRED', 'NOT_STARTED']) {
      assert.ok(combined.includes(`'${phase}'`), `phase 값 '${phase}' 가 렌더러에서 사라졌다`)
    }

    // 3. deferDeadline 이 실제로 렌더링된다.
    assert.ok(tsxSrc.includes('{status.autoStart.deferDeadline}'),
      'DEFERRED 배지가 deferDeadline 을 렌더링하지 않는다')

    // 4. 아침 시각 리터럴 0건 (기존 08:50 금지 grep 과 같은 축).
    assert.equal((hookSrc.match(/\b0?9:\d\d\b/g) ?? []).length, 0, 'useDaemon.ts 에 아침 시각 리터럴이 있다')
    assert.equal((tsxSrc.match(/\b0?9:\d\d\b/g) ?? []).length, 0, 'DaemonControl.tsx 에 아침 시각 리터럴이 있다')

    // 5. 'DEFERRED' 분기 ~ 다음 phase === 사이에 "수동으로 기동" 문구가 없다.
    const deferredCondIdx = tsxSrc.indexOf("phase === 'DEFERRED'")
    assert.ok(deferredCondIdx >= 0, "DaemonControl.tsx 에 phase === 'DEFERRED' 분기가 없다")
    const nextPhaseIdx = tsxSrc.indexOf('phase ===', deferredCondIdx + 1)
    assert.ok(nextPhaseIdx > deferredCondIdx, "DEFERRED 다음 phase === 분기를 찾지 못했다 — 경계 구분자 -1 은 실패다")
    const deferredSection = tsxSrc.slice(deferredCondIdx, nextPhaseIdx)
    assert.equal(deferredSection.includes('수동으로 기동'), false,
      'DEFERRED 문구가 수동 기동을 지시한다 — 이 후보의 불변식 위반')
    assert.equal(/수동\s*START/.test(deferredSection), false,
      'DEFERRED 문구가 수동 START 를 지시한다 — 이 후보의 불변식 위반')
  })
}

// ---------------------------------------------------------------------------
// 데몬 무응답 감시 (2026-08-25)
//
// 데몬이 hang 이면 스스로 알릴 수 없고, 클라우드 감시자는 Vault 토큰이 없어 발송하지
// 못한다. GUI 가 로컬 봇 토큰으로 3분에 알리는 경로가 이 케이스들이 잠그는 대상이다.
// ---------------------------------------------------------------------------
console.log('\n데몬 무응답 감시 (3분 임계 / 중복 방지 / 드라이런 제외)')
{
  const req = createRequire(import.meta.url)
  const daemonControl = req(guiDaemonControlJs)
  const cal = { isTradingDay, kstParts }

  // 살아 있는 pid + 하트비트 파일을 심어 "가동 중" 상태를 만든다.
  // process.pid 를 쓰는 이유: pidAlive() 가 실제 프로세스 생존을 본다.
  const makeRoot = ({ ageMs, dryRun }) => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'hang-watch-'))
    const stateDir = join(dataRoot, 'state')
    mkdirSync(stateDir, { recursive: true })
    writeFileSync(join(stateDir, 'daemon.pid'), String(process.pid))
    writeFileSync(
      join(stateDir, 'daemon-status.json'),
      JSON.stringify({
        pid: process.pid,
        dryRun,
        mode: 'paper',
        startedAt: new Date(Date.now() - 3_600_000).toISOString(),
        lastTickAt: new Date(Date.now() - ageMs).toISOString(),
      }),
    )
    return { roots: { repo: process.cwd(), data: dataRoot }, dataRoot }
  }
  const summarize = (positions) => ({ positions, count: positions.length, totalUnrealizedPct: 0 })

  const runWatch = async ({ ageMs, dryRun = false }) => {
    const { roots, dataRoot } = makeRoot({ ageMs, dryRun })
    const calls = []
    daemonControl._setTelegramNotifierForTest(async (msg) => { calls.push(msg) })
    daemonControl._resetHangAlertedForTest()
    try {
      const first = await daemonControl.tickHangWatch(roots, summarize, cal)
      const second = await daemonControl.tickHangWatch(roots, summarize, cal)
      return { first, second, calls }
    } finally {
      daemonControl._setTelegramNotifierForTest(null)
      rmSync(dataRoot, { recursive: true, force: true })
    }
  }

  await check('정상 주기(30초 전 틱)에는 경보하지 않는다', async () => {
    const { first, calls } = await runWatch({ ageMs: 30_000 })
    assert.equal(first, 'ok', `정상이면 ok 여야 한다 (실제: ${first})`)
    assert.equal(calls.length, 0, `알림이 나가면 안 된다 (실제: ${calls.length}건)`)
  })

  await check('임계 직전(2분 50초)에는 아직 경보하지 않는다 — 화면 배지보다 보수적', async () => {
    const { first, calls } = await runWatch({ ageMs: 170_000 })
    assert.equal(first, 'ok', `3분 미만이면 ok 여야 한다 (실제: ${first})`)
    assert.equal(calls.length, 0, `알림이 나가면 안 된다 (실제: ${calls.length}건)`)
  })

  await check('★ 3분 초과면 알림 1건 — 손절 감시가 멈췄을 수 있다는 사실을 알린다', async () => {
    const { first, calls } = await runWatch({ ageMs: 200_000 })
    assert.equal(first, 'alerted', `3분 초과면 alerted 여야 한다 (실제: ${first})`)
    assert.equal(calls.length, 1, `알림이 정확히 1건이어야 한다 (실제: ${calls.length}건)`)
    assert.match(calls[0], /응답하지 않습니다/, `문구가 무응답을 말해야 한다: ${calls[0]}`)
    assert.match(calls[0], /손절/, `손절 감시 위험을 말해야 한다: ${calls[0]}`)
  })

  await check('★★ 중복 방지 — 같은 무응답 구간에서 두 번째 폴링은 알림을 내지 않는다', async () => {
    const { second, calls } = await runWatch({ ageMs: 200_000 })
    assert.equal(second, 'suppressed', `두 번째는 suppressed 여야 한다 (실제: ${second})`)
    assert.equal(calls.length, 1, `20초마다 알림이 나가면 재앙이다 (실제: ${calls.length}건)`)
  })

  await check('★ 드라이런은 경보하지 않는다 — 주문을 안 내므로 손절할 포지션이 없다', async () => {
    const { first, calls } = await runWatch({ ageMs: 600_000, dryRun: true })
    assert.equal(first, 'ok', `드라이런은 ok 로 접혀야 한다 (실제: ${first})`)
    assert.equal(calls.length, 0, `개발 중 드라이런마다 알림이 오면 안 된다 (실제: ${calls.length}건)`)
  })

  await check('데몬이 안 돌면 경보하지 않는다 — 멈춘 것은 무응답이 아니다', async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'hang-watch-off-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
    const calls = []
    daemonControl._setTelegramNotifierForTest(async (msg) => { calls.push(msg) })
    daemonControl._resetHangAlertedForTest()
    try {
      const r = await daemonControl.tickHangWatch({ repo: process.cwd(), data: dataRoot }, summarize, cal)
      assert.equal(r, 'ok', `pid 파일이 없으면 ok 여야 한다 (실제: ${r})`)
      assert.equal(calls.length, 0, `알림이 나가면 안 된다 (실제: ${calls.length}건)`)
    } finally {
      daemonControl._setTelegramNotifierForTest(null)
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })
}

// S9 회귀 — 웹 스냅샷 자동 푸시가 되살아나면, 데이터를 읽는 사람이 없는데도 거래일
// 08:50·15:45에 GUI가 스냅샷을 커밋해 origin으로 밀어 올린다(사용자가 관여하지 않는 커밋).
// **소스를 본다** — dist를 보면 tsc가 산출물을 청소하지 않으므로 소스를 되살리고 재빌드하지
// 않은 상태에서 통과해 버리고, 반대로 낡은 dist가 남은 머신에서는 거짓 실패한다.
console.log('\nS9 — 웹 푸시 폐기 회귀')
{
  const guiMain = join(REPO_ROOT_PATH, 'gui', 'main')
  check('gui/main/webPush.ts가 되살아나지 않았다', () => {
    assert.equal(existsSync(join(guiMain, 'webPush.ts')), false,
      'gui/main/webPush.ts가 있다 — 웹 스냅샷 자동 커밋·푸시가 부활했다(단계 2 S9에서 폐기)')
  })
  check('공용 유틸은 childProc·schedule이 소유한다', () => {
    assert.ok(existsSync(join(guiMain, 'childProc.ts')), 'gui/main/childProc.ts 없음 — KIS 앱키 마스킹의 소유 모듈')
    assert.ok(existsSync(join(guiMain, 'schedule.ts')), 'gui/main/schedule.ts 없음 — dueTrigger의 소유 모듈')
  })
}

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// rollover-lines CLI 데몬 가드 (2026-08-26 후보 E-1)
//
// 데몬은 틱마다 positions를 read-modify-write 한다. 가동 중 재배치는 결과가 통째로
// 유실되거나 데몬 갱신을 덮는다. GUI 경로는 단계 2.5 S5에서 닫혔고, 여기서 잠그는 것은
// `node scripts/rollover-lines.mjs` 를 직접 치는 경로다.
// ---------------------------------------------------------------------------
console.log('\nrollover-lines CLI 데몬 가드')
{
  const rollover = join(REPO_ROOT_PATH, 'scripts', 'rollover-lines.mjs')
  const runRollover = (args) => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'rollover-guard-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
    // process.pid 를 심는다 — 가드가 process.kill(pid, 0) 로 실제 생존을 본다.
    writeFileSync(join(dataRoot, 'state', 'daemon.pid'), String(process.pid))
    try {
      const r = spawnSync(process.execPath, [rollover, ...args], {
        env: { ...process.env, STOCK_ROOT: dataRoot },
        encoding: 'utf8',
      })
      return { code: r.status, stderr: r.stderr ?? '', stdout: r.stdout ?? '' }
    } finally {
      rmSync(dataRoot, { recursive: true, force: true })
    }
  }

  check('★ 데몬 가동 중이면 재배치를 거부한다 (exit 1)', () => {
    const r = runRollover([])
    assert.equal(r.code, 1, `exit 1이어야 한다 (실제: ${r.code} · stderr: ${r.stderr})`)
    assert.match(r.stderr, /데몬이 가동 중/, `거부 사유가 stderr에 없다:\n${r.stderr}`)
  })

  check('★ --force로도 뚫리지 않는다 (그 플래그는 동시 쓰기 허용이 아니다)', () => {
    const r = runRollover(['--force'])
    assert.equal(r.code, 1, `exit 1이어야 한다 (실제: ${r.code} · stderr: ${r.stderr})`)
  })

  check('--dry-run도 같이 막힌다 (daemon.pid는 모드를 가르지 않는다)', () => {
    const r = runRollover(['--dry-run'])
    assert.equal(r.code, 1, `exit 1이어야 한다 (실제: ${r.code} · stderr: ${r.stderr})`)
  })

  check('--preview는 통과한다 — 저장하지 않으므로 경합이 없다 (경고만)', () => {
    const r = runRollover(['--preview'])
    assert.notEqual(r.code, 1, `preview가 막혔다 (stderr: ${r.stderr})`)
    assert.match(r.stderr, /가동 중/, `경고가 없다:\n${r.stderr}`)
    assert.doesNotMatch(r.stderr, /데몬이 가동 중입니다/, '거부 메시지가 나왔다')
  })
}

// ---------------------------------------------------------------------------
// 재배치 ↔ 데몬 기동 상호 배제 (2026-08-26 O-5 · race:)
//
// E-1 이 "데몬 가동 중 재배치" 를 닫았고 여기는 그 역방향이다. GUI 의 rolloverBusy 는
// in-process 플래그라 `node scripts/rollover-lines.mjs` 를 보지 못한다.
// ---------------------------------------------------------------------------
console.log('\n재배치 ↔ 데몬 기동 상호 배제 (rollover.pid)')
{
  const pidModUrl = pathToFileURL(join(REPO_ROOT_PATH, 'engine', 'daemonPid.mjs')).href

  // 임시 STOCK_ROOT 에서 돌린다 — 리포 루트로 두면 실제 state/rollover.pid 를 만든다.
  const runPidScenario = (body) => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'rollover-lock-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
    const script = `import(${JSON.stringify(pidModUrl)}).then((m) => { ${body} })`
    try {
      const r = spawnSync(process.execPath, ['-e', script], {
        env: { ...process.env, STOCK_ROOT: dataRoot },
        encoding: 'utf8',
      })
      return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() }
    } finally {
      rmSync(dataRoot, { recursive: true, force: true })
    }
  }

  check('★ 재배치 락을 잡으면 runningRolloverPid 가 그 pid 를 본다 · release 하면 사라진다', () => {
    const r = runPidScenario(
      'const before = m.runningRolloverPid();' +
        'const release = m.acquireRolloverLock();' +
        'const during = m.runningRolloverPid();' +
        'release();' +
        'const after = m.runningRolloverPid();' +
        'console.log(JSON.stringify({ before, during, after, pid: process.pid }))',
    )
    assert.equal(r.code, 0, `시나리오가 실패했다: ${r.out}`)
    const v = JSON.parse(r.out)
    assert.equal(v.before, 0, '락이 없는데 pid 가 나왔다')
    assert.equal(v.during, v.pid, `락을 잡았는데 안 보인다 (${v.during})`)
    assert.equal(v.after, 0, 'release 후에도 락이 남았다')
  })

  check('★★ stale 락(죽은 pid)은 무시한다 — 크래시가 남긴 파일이 아침 기동을 막으면 안 된다', () => {
    // 이 축에서 fail-closed 는 오답이다: 막는 대상이 몇 초짜리 작업인데 대가가 하루치 손절 감시다.
    const r = runPidScenario(
      "const fs = require('node:fs'), path = require('node:path');" +
        "fs.writeFileSync(path.join(process.env.STOCK_ROOT, 'state', 'rollover.pid'), '999999');" +
        'console.log(JSON.stringify({ pid: m.runningRolloverPid() }))',
    )
    assert.equal(r.code, 0, `시나리오가 실패했다: ${r.out}`)
    assert.equal(JSON.parse(r.out).pid, 0, 'stale 락을 살아 있는 것으로 봤다')
  })

  check('★★ 데몬은 자기 락을 쓴 뒤에 재배치를 확인한다 (write-then-check 순서)', () => {
    // 순서가 뒤집히면 두 쪽이 "상대가 없다" 고 동시에 판단하는 창이 남는다.
    const src = readFileSync(join(REPO_ROOT_PATH, 'engine', 'daemon.mjs'), 'utf8')
    const call = src.indexOf('  acquireLock()' + String.fromCharCode(10))
    const check2 = src.indexOf('  refuseIfRolloverRunning()')
    assert.ok(call > 0, 'acquireLock() 호출이 없다')
    assert.ok(check2 > 0, '데몬이 재배치 락을 확인하지 않는다')
    assert.ok(call < check2, 'acquireLock 보다 먼저 확인한다 — 순서가 뒤집혔다')
  })

  check('★ 재배치도 자기 락을 먼저 쓴다 · --preview 는 락을 만들지 않는다', () => {
    const src = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'rollover-lines.mjs'), 'utf8')
    const acquire = src.indexOf('acquireRolloverLock()')
    const probe = src.indexOf('runningDaemonPid()')
    assert.ok(acquire > 0 && probe > 0, '락/프로브 호출이 없다')
    assert.ok(acquire < probe, '데몬을 먼저 보고 락을 쓴다 — 순서가 뒤집혔다')
    assert.match(src, /if \(!PREVIEW\)/, '--preview 가 락을 쓴다 — 저장하지 않는 실행은 경합이 없다')
  })

  check('★ GUI 기동 게이트도 파일 락을 본다 (rolloverBusy 훅이 못 보는 CLI 경로)', () => {
    const src = readFileSync(join(REPO_ROOT_PATH, 'gui', 'main', 'daemonControl.ts'), 'utf8')
    assert.match(src, /liveRolloverPidFromFile/, 'GUI 가 rollover.pid 를 보지 않는다')
    assert.match(src, /reason: '재배치 실행 중'/, 'checkStartBlocked 가 사유를 내지 않는다 — 배너에 안 뜬다')
  })

  check('★★ 살아 있는 남의 락은 덮지 않는다 — 덮으면 먼저 끝난 쪽이 남의 락을 지운다', () => {
    // 이 케이스가 막는 것: GUI 버튼과 CLI 재배치가 겹칠 때 먼저 끝난 쪽의 release 가
    // 소유자 검사를 통과해 unlink → 아직 도는 재배치가 무방비가 되고 그 창에 데몬이 뜬다.
    const r = runPidScenario(
      "const fs = require('node:fs'), path = require('node:path');" +
        // 부모(test-gate)의 pid 는 확실히 살아 있다
        `fs.writeFileSync(path.join(process.env.STOCK_ROOT, 'state', 'rollover.pid'), '${process.pid}');` +
        'let threw = false;' +
        'try { m.acquireRolloverLock() } catch { threw = true }' +
        "const kept = fs.readFileSync(path.join(process.env.STOCK_ROOT, 'state', 'rollover.pid'), 'utf8');" +
        'console.log(JSON.stringify({ threw, kept }))',
    )
    assert.equal(r.code, 0, `시나리오가 실패했다: ${r.out}`)
    const v = JSON.parse(r.out)
    assert.ok(v.threw, '살아 있는 락을 덮어썼다')
    assert.equal(v.kept, String(process.pid), '남의 락이 지워졌다')
  })

  check('★ 나이 상한을 넘은 락은 무시한다 (Windows 강제 종료는 exit 훅을 안 태운다)', () => {
    // pid 가 살아 있어도(재사용 포함) 10분 넘은 재배치 락은 없는 것으로 본다 — 재배치는 수초다.
    const r = runPidScenario(
      "const fs = require('node:fs'), path = require('node:path');" +
        "const f = path.join(process.env.STOCK_ROOT, 'state', 'rollover.pid');" +
        `fs.writeFileSync(f, '${process.pid}');` +
        'const old = Date.now() / 1000 - 11 * 60;' +
        'fs.utimesSync(f, old, old);' +
        'console.log(JSON.stringify({ pid: m.runningRolloverPid() }))',
    )
    assert.equal(r.code, 0, `시나리오가 실패했다: ${r.out}`)
    assert.equal(JSON.parse(r.out).pid, 0, '11분 된 락을 살아 있는 것으로 봤다')
  })

  check('★★ 데몬은 재배치 락을 보면 실제로 기동을 거부한다 (행위 · 순서 검사와 별개)', () => {
    const daemonUrl = pathToFileURL(join(REPO_ROOT_PATH, 'engine', 'daemon.mjs')).href
    const dataRoot = mkdtempSync(join(tmpdir(), 'daemon-refuse-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
    writeFileSync(join(dataRoot, 'state', 'rollover.pid'), String(process.pid))
    try {
      const script =
        `import(${JSON.stringify(daemonUrl)}).then((m) => {` +
        'let msg = null;' +
        'try { m.refuseIfRolloverRunning() } catch (e) { msg = e.message }' +
        'console.log("REFUSE_RESULT " + JSON.stringify({ msg }));' +
        'process.exit(0)' +
        '})'
      const r = spawnSync(process.execPath, ['-e', script], {
        env: { ...process.env, STOCK_ROOT: dataRoot },
        encoding: 'utf8',
        timeout: 30_000,
      })
      const line = `${r.stdout ?? ''}`.split(/\r?\n/).find((l) => l.startsWith('REFUSE_RESULT '))
      assert.ok(line, `결과 줄이 없다 (stdout: ${r.stdout} / stderr: ${r.stderr})`)
      const { msg } = JSON.parse(line.slice('REFUSE_RESULT '.length))
      assert.ok(msg, '재배치 락이 있는데 기동을 허용했다')
      assert.match(msg, /재배치가 실행 중/, `사유가 다르다: ${msg}`)
      assert.match(msg, /rollover\.pid/, '무엇을 확인해야 하는지 알려주지 않는다')
    } finally {
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })

  check('pid 락 판독의 소유자는 engine/daemonPid.mjs 하나다 (사본 금지 · O-5 ④)', () => {
    const fc = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'fetch-candles.mjs'), 'utf8')
    assert.doesNotMatch(fc, /export function runningDaemonPid/, 'fetch-candles 가 아직 소유한다')
    assert.match(fc, /from '\.\.\/engine\/daemonPid\.mjs'/, 'fetch-candles 가 새 모듈을 쓰지 않는다')
    for (const f of ['premarket.mjs', 'rollover-lines.mjs', 'track-signals.mjs', 'fetch-market-pulse.mjs']) {
      const src = readFileSync(join(REPO_ROOT_PATH, 'scripts', f), 'utf8')
      assert.match(src, /from '\.\.\/engine\/daemonPid\.mjs'/, `${f} 가 옛 경로를 쓴다`)
    }
  })
}

// ---------------------------------------------------------------------------
// 자식 출력 캡처는 뒤를 남긴다 (2026-08-26 후보 O-1)
//
// premarket.mjs의 PREMARKET_RESULT 마커는 stdout **맨 끝**에 있다. 상한 초과 시 앞을
// 남기면 마커가 잘려 **성공한 브리핑이 failed로 뒤집힌다.**
// ---------------------------------------------------------------------------
console.log('\n자식 출력 캡처 (CAPTURE_MAX 초과 시 뒤를 남긴다)')
{
  const childProcJs = join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'childProc.js')
  check('gui/dist/main/childProc.js 존재 (없으면 npm --prefix gui run build:main)', () => {
    assert.ok(existsSync(childProcJs), `${childProcJs} 없음`)
  })
  if (existsSync(childProcJs)) {
    const req2 = createRequire(import.meta.url)
    const childProc = req2(childProcJs)
    await check('★★ 타임아웃 뒤에는 손자도 남지 않는다 (O-3 불변식 · 회귀 테스트가 아니다)', async () => {
      // 자식이 spawnSync 로 손자를 띄우고 손자가 3초 뒤 파일을 쓴다. 1초에 타임아웃을 걸고
      // 그 파일이 **생기지 않아야** 통과한다.
      //
      // ★ 이 케이스는 **종전 구현(spawn 의 timeout 옵션)에서도 통과한다** — 착수 전 실측에서
      //   부모를 SIGTERM 으로 죽이면 spawnSync 손자도 함께 죽었다(node·electron·detached
      //   세 조건 모두). 백로그 O-3 의 전제가 이 환경에서는 재현되지 않았다.
      //   그래서 이것은 회귀 테스트가 아니라 **불변식 잠금**이다: 우리가 기대는 것이 문서화된
      //   계약이 아니라 관측이므로, 그 관측이 바뀌는 날(Node·Electron 업그레이드) 여기서 잡는다.
      //   발현하면 조용하다 — GUI 는 failed 로 보고했는데 계획 파일이 뒤늦게 생기고,
      //   데몬은 todayPlanPath() 를 조건 없이 읽는다.
      const dir = mkdtempSync(join(tmpdir(), 'killtree-'))
      const marker = join(dir, 'grandchild.txt')
      try {
        const grand =
          `setTimeout(() => require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'alive'), 3000)`
        const kid =
          "require('node:child_process').spawnSync(process.execPath, ['-e', " +
          JSON.stringify(grand) +
          "], { stdio: 'ignore' })"
        const r = await childProc.run(process.execPath, ['-e', kid], REPO_ROOT_PATH, 1_000)
        // 타임아웃이 실제로 발화했는지만 본다. **사유 문구는 검사하지 않는다** — 그것은
        // 구현이 고르는 것이고, 이 케이스가 지키는 것은 구현이 아니라 아래 불변식이다.
        assert.notEqual(r.code, 0, `타임아웃인데 정상 종료로 보고했다 (code ${r.code})`)
        // 손자가 파일을 쓸 시각(3초)을 지나 확인한다.
        await new Promise((res) => setTimeout(res, 4_000))
        assert.equal(existsSync(marker), false, '손자가 살아남아 파일을 썼다 — 트리 종료 실패')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })

    await check('정상 종료는 타임아웃 타이머에 걸리지 않는다 (타이머 해제 회귀)', async () => {
      const started = Date.now()
      const r = await childProc.run(process.execPath, ['-e', "console.log('ok')"], REPO_ROOT_PATH, 600_000)
      assert.equal(r.code, 0, `정상 종료가 아니다 (${r.stderr})`)
      assert.match(r.stdout, /ok/, '출력이 없다')
      assert.ok(Date.now() - started < 30_000, '즉시 반환하지 않았다')
    })

    await check('★ 16KB를 넘겨도 마지막 줄(결과 마커)이 살아남는다', async () => {
      // 20,000줄 × 약 20바이트 = 400KB 를 쏟고 마지막에 마커를 찍는다.
      const script =
        "for (let i = 0; i < 20000; i++) console.log('noise line ' + i);" +
        "console.log('PREMARKET_RESULT {\"ok\":true}')"
      const r = await childProc.run(process.execPath, ['-e', script], REPO_ROOT_PATH, 60_000)
      assert.equal(r.code, 0, `자식이 실패했다 (stderr: ${r.stderr})`)
      assert.match(r.stdout, /PREMARKET_RESULT/, '마커가 잘렸다 — 앞을 남기는 캡처로 되돌아갔다')
      assert.ok(r.stdout.length <= 16_000, `상한을 넘겼다: ${r.stdout.length}`)
    })
  }
}

// ---------------------------------------------------------------------------
// 후보 P 불변식 — GUI 메인 프로세스는 KIS 에 직접 닿지 않는다 (2026-08-26)
//
// **회귀 테스트가 아니라 감시다.** 현행 구현에서 통과한다 — `gui/main` 의 아웃바운드는
// Supabase REST 두 곳뿐이고 KIS 호출은 0건이다. 잠그는 이유는 백로그 후보 P("상세 현재가를
// IPC 로 되살린다")가 **정확히 이 선을 넘자고 제안**했기 때문이고, 그 제안이 기댄
// "데몬과 같은 rate limiter 를 공유한다"는 현 구조에서 **불가능**하기 때문이다.
//
// 넘으면 어떻게 되는가: `engine/kis/limiter.mjs` 의 토큰버킷은 모듈 in-memory 상태
// (`tokens`·`lastRefill`·`queue`)라 **프로세스 경계를 못 넘는다.** 예산은 0.8건/초인데
// GUI 가 별도 limiter 로 1콜만 얹어도 데몬의 시세 조회와 같은 초에 착지하면 EGW00201 이
// 나고, `daemon.mjs` 의 `if (!q) continue` 가 **그 tick 의 손절 판정을 통째로 건너뛴다.**
// 발현하면 조용하다 — 로그도 예외도 남지 않는다.
//
// 정적 검사인 이유: 막으려는 것은 "호출이 일어나는 것"이 아니라 **"호출 경로가 생기는 것"**
// 이다. 실제 호출 관측에는 KIS 자격이 필요한데 그것은 이 불변식이 지키려는 대상이 아니다.
//
// **화면은 이미 실시간이다** — 상세 현재가는 데몬이 KIS 에서 받아 미러로 올린 값을
// `gui/main/board.ts` 가 Supabase 에서 읽어 온다. 이 검사가 빨간불이면 먼저 물어라:
// 그 값으로 부족한 이유가 무엇인가.
// ---------------------------------------------------------------------------
console.log('\n후보 P 불변식 — GUI main 의 아웃바운드 (정적 검사)')
{
  const mainDir = join(REPO_ROOT_PATH, 'gui', 'main')
  // **재귀로 훑는다.** 플랫으로 두면 `gui/main/quote/kisQuote.ts` 한 폴더로 검사가 통째로
  // 우회되고, 그것이 정확히 후보 P 를 되살리는 사람이 만들 법한 구조다.
  const mainFiles = readdirSync(mainDir, { recursive: true }).filter((f) => String(f).endsWith('.ts'))

  check('★★ gui/main 의 fetch 는 Supabase REST 뿐이다 — KIS 직접 호출 금지 (후보 P)', () => {
    // 파일이 0건이면 검사가 조용히 무력화된다. 경로가 바뀌는 날 여기서 잡는다.
    assert.ok(mainFiles.length > 0, 'gui/main 에 .ts 가 없다 — 검사가 무력화됐다')
    const offenders = []
    for (const f of mainFiles) {
      const src = readFileSync(join(mainDir, f), 'utf8')
      // 호출 인자가 여러 줄에 걸칠 수 있어 `fetch(` 이후 200자를 본다.
      for (const m of src.matchAll(/\bfetch\(/g)) {
        const arg = src.slice(m.index, m.index + 200)
        if (!arg.includes('/rest/v1/')) offenders.push(`${f}: ${arg.split('\n')[0].trim()}`)
      }
    }
    assert.deepEqual(
      offenders,
      [],
      `Supabase REST 가 아닌 fetch 가 생겼다 — limiter 를 공유할 수 없다:\n     ${offenders.join('\n     ')}`,
    )
  })

  check('★★ gui/main 은 engine/kis 를 import 하지 않는다 (후보 P)', () => {
    // import 경로에 `kis` 세그먼트가 들어간 모듈을 전부 본다 — `engine/kis/quote.mjs` 든
    // 사본이든 이름이 무엇이든, KIS 를 부르는 모듈은 이 이름을 지나간다.
    const offenders = mainFiles.filter((f) => {
      const src = readFileSync(join(mainDir, f), 'utf8')
      return /\bfrom\s+['"][^'"]*\bkis\b[^'"]*['"]/i.test(src) || /\brequire\(\s*['"][^'"]*\bkis\b[^'"]*['"]/i.test(src)
    })
    assert.deepEqual(offenders, [], `KIS 모듈을 끌어들였다: ${offenders.join(', ')}`)
  })
}

// ---------------------------------------------------------------------------
// tick 시간 예산 (WORK-2026-08-26-tick-budget)
//
// 개별 호출은 전부 유계지만(fetch 13곳 타임아웃) **합계 예산이 없다.** 전면 지연 시 tick
// 1회가 약 370초까지 가서 GUI 알림(180초)·클라우드 v7(300초) 임계를 **정상 동작 중에**
// 넘긴다 — 오경보가 반복되면 진짜 경보가 무시된다. 관심종목 진입 탐색 루프에만 예산을
// 걸어 그 아래로 유지한다. **보유 감시는 예산 대상이 아니다** — 손절을 자르는 일이다.
//
// 아래 정적 검사들은 **순서와 위치를 지킨다.** 로직이 맞아도 순서가 뒤집히면 방어가
// 사라지는 종류라 단위 테스트로는 잡히지 않는다.
// ---------------------------------------------------------------------------
console.log('\ntick 시간 예산 (clamp + 흐름 정적 검사)')
{
  check('★ TICK_BUDGET_MS clamp — 범위 밖·비수치는 조용히 기본값으로', () => {
    assert.equal(parseTickBudgetMs(undefined), TICK_BUDGET_DEFAULT_MS, '미설정')
    assert.equal(parseTickBudgetMs(''), TICK_BUDGET_DEFAULT_MS, '빈 문자열')
    assert.equal(parseTickBudgetMs('   '), TICK_BUDGET_DEFAULT_MS, '공백')
    assert.equal(parseTickBudgetMs('abc'), TICK_BUDGET_DEFAULT_MS, '비수치')
    assert.equal(parseTickBudgetMs('NaN'), TICK_BUDGET_DEFAULT_MS, 'NaN 문자열')
    // 상한이 없으면 한 줄로 이 방어가 통째로 무력화된다.
    assert.equal(parseTickBudgetMs(String(TICK_BUDGET_MAX_MS + 1)), TICK_BUDGET_DEFAULT_MS, '상한 초과')
    // 하한이 없으면 관심 루프가 통째로 죽는다(매 tick 0건 검사).
    assert.equal(parseTickBudgetMs(String(TICK_BUDGET_MIN_MS - 1)), TICK_BUDGET_DEFAULT_MS, '하한 미만')
    // 경계는 통과한다.
    assert.equal(parseTickBudgetMs(String(TICK_BUDGET_MIN_MS)), TICK_BUDGET_MIN_MS, '하한 경계')
    assert.equal(parseTickBudgetMs(String(TICK_BUDGET_MAX_MS)), TICK_BUDGET_MAX_MS, '상한 경계')
    assert.equal(parseTickBudgetMs('45000'), 45_000, '정상값')
  })

  check('★ 기본 예산은 GUI 알림 임계(180초) 아래에서 끝난다', () => {
    // 예산 검사가 후보 처리 **앞**이라 통과 직후 최대 (보유 패스 31초 + quote 6.25초)
    // 약 37초가 더 간다. 기본값을 올리면 이 여유가 사라져 오경보가 돌아온다.
    const WORST_TAIL_MS = 37_000
    const GUI_ALERT_MS = 180_000 // gui/main/daemonControl.ts 의 HEARTBEAT_ALERT_MS
    assert.ok(
      TICK_BUDGET_DEFAULT_MS + WORST_TAIL_MS < GUI_ALERT_MS,
      `기본 예산 ${TICK_BUDGET_DEFAULT_MS}ms + 꼬리 ${WORST_TAIL_MS}ms 가 GUI 알림 임계 ${GUI_ALERT_MS}ms 를 넘는다`,
    )
  })

  const daemonSrc = readFileSync(join(REPO_ROOT_PATH, 'engine', 'daemon.mjs'), 'utf8')

  check('★★ 예산 검사가 후보 처리보다 앞에 온다 (뒤면 마지막 1건이 넘겨도 늦다)', () => {
    const budget = daemonSrc.indexOf('Date.now() - tickStartMs > TICK_BUDGET_MS')
    const pick = daemonSrc.indexOf('const c = cands[watchCursor]')
    assert.ok(budget > 0, '예산 검사가 없다')
    assert.ok(pick > 0, '라운드로빈 후보 선택이 없다')
    assert.ok(budget < pick, '예산 검사가 후보 처리 뒤로 밀렸다')
  })

  check('★★ 커서·검사수 증가가 루프 본문보다 앞에 온다 (continue 가 건너뛰면 갇힌다)', () => {
    const cursor = daemonSrc.indexOf('watchCursor = (watchCursor + 1) % cands.length')
    const scanned = daemonSrc.indexOf('scanned += 1')
    const pick = daemonSrc.indexOf('const c = cands[watchCursor]')
    const body = daemonSrc.indexOf('const q = await fetchPriceSafe(c.ticker)')
    assert.ok(cursor > 0 && scanned > 0, '커서·검사수 증가가 없다')
    assert.ok(body > 0, '관심 루프 본문을 찾지 못했다')
    assert.ok(cursor > pick && cursor < body, '커서 증가가 본문 뒤로 밀렸다')
    assert.ok(scanned > pick && scanned < body, '검사수 증가가 본문 뒤로 밀렸다')
  })

  check('★★ lastWatchTick 은 완주했을 때만 찍는다 (미완주면 다음 tick 이 이어간다)', () => {
    // 진입 시 찍는 옛 형태가 되살아나면 예산으로 잘린 뒤 60초를 더 기다린다.
    assert.ok(
      !/\)\s*\{\s*\n\s*lastWatchTick = now\b/.test(daemonSrc),
      '관심 루프 진입 시 lastWatchTick 을 찍는 옛 형태가 돌아왔다',
    )
    assert.ok(
      daemonSrc.includes('if (!budgetExceeded) lastWatchTick = Math.floor(Date.now() / 1000)'),
      '완주 조건부 갱신이 없다',
    )
  })

  check('★★ 보유 감시 패스에는 예산을 걸지 않는다 (손절을 자르는 일이다)', () => {
    const at = daemonSrc.indexOf('async function maybeHoldingPass')
    assert.ok(at > 0, 'maybeHoldingPass 를 찾지 못했다')
    const body = daemonSrc.slice(at, daemonSrc.indexOf('\n}\n', at))
    assert.ok(!body.includes('TICK_BUDGET_MS'), 'maybeHoldingPass 가 예산을 본다 — 손절 감시가 잘린다')
  })
}

// ---------------------------------------------------------------------------
// apply-plan 의 entry.maxPrice 정합성 검증 (2026-08-26 후보 J)
//
// **이 검증이 BREAKOUT 조용한 데드락의 유일한 방어다** — triggerPrice > maxPrice 인 계획은
// evaluateEntry 가 영원히 진입하지 않고 로그도 예외도 남기지 않는다. 검증이 조용히 회귀하면
// 안전망이 통째로 사라지므로 spawn 으로 잠근다(KIS 불필요 — 스키마 검증이 게이트보다 먼저다).
//
// STOCK_ROOT 를 임시 디렉터리로 돌린다. 리포 루트로 두면 정상 케이스가 **실제 state/ 에
// plan-<오늘>.json 을 저장한다**(구현 중 실제로 밟았다).
// ---------------------------------------------------------------------------
console.log('\napply-plan entry.maxPrice 정합성 검증 (spawn)')
{
  const applyPlanJs = join(REPO_ROOT_PATH, 'scripts', 'apply-plan.mjs')
  const kstToday = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10)

  // ref 70,000 기준. 손절 63,000 < minPrice 64,400 <= 1차 분할가 68,600 < tp1 80,500.
  const draftWith = (entryOver) => ({
    asOfDate: kstToday,
    regime: 'SIDEWAYS',
    cashKRW: 100_000_000,
    // 스펙 ② — capitalPlan·warnings 는 계획 최상위 필수 필드다(§4.3).
    capitalPlan: unsetCapitalPlan(100_000_000, 3),
    warnings: [],
    candidates: [
      {
        ticker: '005930',
        name: '삼성전자',
        market: 'KOSPI',
        capitalBucket: 'satellite',
        strategyKey: 'rsi2-pullback',
        budgetKRW: 10_000_000,
        conviction: 'MEDIUM',
        riskReward: 2.0,
        entry: {
          mode: 'LIMIT_ON_DIP',
          minPrice: 64_400,
          splits: [{ price: 68_600, pctOfBudget: 100 }],
          ...entryOver,
        },
        stopLoss: { price: 63_000, pct: -8 },
        takeProfit: [{ price: 80_500, pct: 15, sellPctOfPosition: 100 }],
      },
    ],
  })

  const runApply = (entryOver) => {
    const dataRoot = seedStrategiesFile(mkdtempSync(join(tmpdir(), 'apply-maxprice-')))
    const draftPath = join(dataRoot, 'draft.json')
    writeFileSync(draftPath, JSON.stringify(draftWith(entryOver)))
    try {
      const r = spawnSync(
        process.execPath,
        [applyPlanJs, draftPath, '--no-price-check', '--no-cash-check'],
        { env: { ...process.env, STOCK_ROOT: dataRoot }, encoding: 'utf8', timeout: 30_000 },
      )
      return {
        code: r.status,
        out: `${r.stdout ?? ''}${r.stderr ?? ''}`,
        saved: existsSync(join(dataRoot, 'state', `plan-${kstToday}.json`)),
      }
    } finally {
      rmSync(dataRoot, { recursive: true, force: true })
    }
  }

  check('정상 maxPrice(1차 분할가 위)는 통과해 저장된다 — 검증이 과하게 막지 않는다', () => {
    const r = runApply({ maxPrice: 70_700 })
    assert.equal(r.code, 0, `exit 0이어야 한다 (실제: ${r.code} · ${r.out})`)
    assert.ok(r.saved, '계획이 저장되지 않았다')
  })

  check('★ BREAKOUT 트리거가 maxPrice 위면 거부한다 (조용한 진입 데드락 차단)', () => {
    const r = runApply({ mode: 'BREAKOUT', triggerPrice: 71_000, maxPrice: 70_700 })
    assert.notEqual(r.code, 0, `거부해야 한다 (${r.out})`)
    assert.match(r.out, /BREAKOUT 트리거/, `사유가 없다: ${r.out}`)
    assert.equal(r.saved, false, '거부했는데 저장됐다')
  })

  check('★ maxPrice가 1차 분할가 아래면 거부한다 (상한에 먼저 막혀 진입이 없다)', () => {
    const r = runApply({ maxPrice: 68_000 })
    assert.notEqual(r.code, 0, `거부해야 한다 (${r.out})`)
    assert.match(r.out, /1차 분할가/, `사유가 없다: ${r.out}`)
  })

  check('maxPrice가 minPrice 이하면 거부한다 (창이 뒤집힌 계획)', () => {
    const r = runApply({ maxPrice: 60_000 })
    assert.notEqual(r.code, 0, `거부해야 한다 (${r.out})`)
    assert.match(r.out, /minPrice/, `사유가 없다: ${r.out}`)
  })

  check('maxPrice가 비수치면 거부한다', () => {
    const r = runApply({ maxPrice: 'abc' })
    assert.notEqual(r.code, 0, `거부해야 한다 (${r.out})`)
    assert.match(r.out, /숫자여야 함/, `사유가 없다: ${r.out}`)
  })

  check('★ maxPrice 누락은 거부한다 (2026-08-26 O-5 — 필수 승격 · minPrice와 같은 취급)', () => {
    const r = runApply({})
    assert.notEqual(r.code, 0, `거부해야 한다 (${r.out})`)
    assert.match(r.out, /entry\.maxPrice/, `사유가 없다: ${r.out}`)
    assert.equal(r.saved, false, '거부했는데 저장됐다')
  })

  check('★ maxPrice가 1차 익절가 이상이면 거부한다 (진입 즉시 익절 · minPrice↔stopLoss와 대칭)', () => {
    // tp1 = 80,500. 상한이 그 위면 그 가격에 산 순간 익절 조건이 이미 성립한다.
    const r = runApply({ maxPrice: 81_000 })
    assert.notEqual(r.code, 0, `거부해야 한다 (${r.out})`)
    assert.match(r.out, /1차 익절가/, `사유가 없다: ${r.out}`)
  })

  check('★ trade-strategist 프롬프트가 maxPrice 규칙을 갖는다 (프롬프트는 코드보다 조용히 낡는다)', () => {
    // 필수 승격의 진짜 비용은 여기다 — LLM 경로가 이 필드를 안 채우면 브리핑 재개 날
    // 계획이 통째로 거부된다. 룰 경로만 보고 승격하면 몇 주 뒤에 발현한다.
    const md = readFileSync(join(REPO_ROOT_PATH, '.claude', 'agents', 'trade-strategist.md'), 'utf8')
    assert.match(md, /entry\.maxPrice/, '프롬프트에 maxPrice 규칙이 없다')
    assert.match(md, /BREAKOUT/, 'BREAKOUT 예외(triggerPrice 기준)가 없다')
  })
}

// apply-plan 게이트 이중 배치 (세션 3.5 · WORK-2026-08-06 §7.5)
// ---------------------------------------------------------------------------
// build-plan에만 있던 게이트를 apply-plan도 호출하도록 잠근다. 순수 함수 조합 케이스는
// 963~1017행이 이미 잠갔으므로 여기서 재확인해봤자 회귀를 못 잡는다 — apply-plan의
// 게이트 호출부를 통째로 지워도 통과하기 때문이다. 세션 3.5 code-reviewer 권고 2에 따라
// **apply-plan.mjs를 실제 spawn하는 통합 케이스**로 대체한다.
//
// 통합 케이스는 KIS가 필요하므로 `--integration` 플래그로 옵트인. 기본 실행(CI·개발 로컬
// KIS 없이)에서는 상단의 순수 함수 케이스만 돈다.
if (process.argv.includes('--integration')) {
  console.log('\napply-plan 게이트 이중 배치 — 통합 (세션 3.5 · --integration)')

  const applyPlan = join(REPO_ROOT_PATH, 'scripts', 'apply-plan.mjs')
  // **state/는 코드 루트가 아니라 데이터 루트에 있다**(SystemDesign §3.5). spawn된 apply-plan은
  // STOCK_ROOT를 상속하므로 여기서 코드 루트를 쓰면, 백업·복원은 빈 파일을 지키고 **실제 당일
  // 계획은 더미 draft로 덮인 채 남는다** — 데몬은 틱마다 그 파일을 읽는다.
  const { statePath } = await import('../engine/paths.mjs')
  const kstDate = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10)
  const outPath = statePath(`plan-${kstDate}.json`)

  // 정상 draft를 만들기 전에 005930 실측가를 얻어 splits/손절/익절을 그 근처에 배치한다.
  // 시세 sanity는 ±30% 편차, 손절 < 현재가, 익절 > 현재가를 모두 만족해야 한다.
  const { getPrice } = await import('../engine/kis/quote.mjs')
  const ref = await getPrice('005930')
  const refPrice = ref.price
  process.stdout.write(`     005930 실측가 ${refPrice.toLocaleString('ko-KR')}원 기준으로 draft 구성\n`)

  // ---- 프로세스 간 limiter 부재 대응 ----
  // engine/kis/limiter는 in-process 상태만 관리한다. 최상단 getPrice와 spawn된 apply-plan의
  // 첫 getPrice가 KIS 서버 쪽 초당 카운터에 겹쳐 걸리는 사례(3회 중 1회)가 재현돼, spawn 전에
  // 여유 대기를 둔다. `sleep`은 아래에서 재사용한다.
  const sleepMs = async (ms) => new Promise((r) => setTimeout(r, ms))
  await sleepMs(2000)

  // 정상 draft 스켈레톤. 캐시 히트가 확인된 005930을 쓴다 — 재무 조회 KIS 0건, getPrice만 1건.
  const draft = (overrides = {}) => ({
    asOfDate: kstDate,
    regime: 'SIDEWAYS',
    cashKRW: 100_000_000,
    candidates: [
      {
        ticker: '005930',
        name: '삼성전자',
        market: 'KOSPI',
        budgetKRW: 10_000_000,
        conviction: 'MEDIUM',
        riskReward: 2.0,
        entry: {
          mode: 'LIMIT_ON_DIP',
          // minPrice는 손절가보다 위, 1차 분할가 이하여야 한다.
          minPrice: Math.floor(refPrice * 0.92 / 100) * 100,
          splits: [{ price: Math.floor(refPrice * 0.98 / 100) * 100, pctOfBudget: 100 }],
        },
        stopLoss: {
          price: Math.floor(refPrice * 0.90 / 100) * 100, // 현재가·minPrice보다 아래
          pct: -8,
        },
        takeProfit: [{
          price: Math.ceil(refPrice * 1.15 / 100) * 100, // 현재가보다 위 → 즉시 익절 안 됨
          pct: 15,
          sellPctOfPosition: 100,
        }],
      },
    ],
    ...overrides,
  })

  // 각 spawn은 독립 프로세스라 engine/kis/limiter의 in-process 카운터를 공유하지 않는다.
  // 짧은 간격으로 연달아 spawn하면 KIS 서버 쪽 초당 한도(§5.3)에 걸린다. 케이스 사이에
  // 2초 대기로 안전 여유를 둔다.
  const run = (draftObj) => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'test-gate-'))
    const draftPath = join(tmpDir, 'draft.json')
    writeFileSync(draftPath, JSON.stringify(draftObj))
    // 저장된 실계획을 보호한다 — spawn 전 백업, 후 복원.
    // apply-plan은 성공 시 state/plan-YYYY-MM-DD.json에 원자적으로 쓰기 때문에 기존 파일을
    // 덮어쓴다. 개발자 로컬에 오늘 계획이 이미 있으면 파괴하지 않도록 감싼다.
    const hadExisting = existsSync(outPath)
    const backup = hadExisting ? readFileSync(outPath) : null
    try {
      const t0 = Date.now()
      // --no-cash-check로 KIS 계좌 조회를 뺀다(게이트 회귀 검증에는 무관). --no-price-check는
      // 붙이지 않는다 — 그러면 게이트 자체가 스킵되어 이 테스트의 의미가 사라진다.
      const proc = spawnSync(
        process.execPath,
        ['--env-file=.env', applyPlan, draftPath, '--no-cash-check'],
        { cwd: REPO_ROOT_PATH, encoding: 'utf8', timeout: 30_000 },
      )
      return {
        exitCode: proc.status,
        stdout: proc.stdout ?? '',
        stderr: proc.stderr ?? '',
        elapsedMs: Date.now() - t0,
        saved: existsSync(outPath) && (!hadExisting || readFileSync(outPath).length !== (backup?.length ?? -1)),
      }
    } finally {
      // 새로 저장된 파일은 지우고, 기존 파일은 원상복구한다.
      if (hadExisting) writeFileSync(outPath, backup)
      else if (existsSync(outPath)) unlinkSync(outPath)
      rmSync(tmpDir, { recursive: true, force: true })
    }
  }

  const case1 = run(draft())
  check('★ 통합 — 정상 draft(005930)는 exit 0 · 파일 저장', () => {
    assert.equal(case1.exitCode, 0, `stderr:\n${case1.stderr}`)
    assert.equal(case1.saved, true, '파일이 저장되지 않았다')
    // 실행 시간 기록 — 캐시 히트 상황에서 KIS 호출은 getPrice 1건뿐이어야 한다.
    console.log(`     (elapsed ${case1.elapsedMs}ms)`)
  })

  await sleepMs(2000)
  // 상태 게이트 사유가 나오는 실측 종목으로 게이트 호출부의 존재를 잠근다. 관리종목/시장경고
  // 실측 종목은 시간이 지나면 상태가 바뀌므로 **시가총액 미달 KOSDAQ 종목**을 쓴다 —
  // 대형주로 편입될 여지가 거의 없어 상태 게이트가 항상 사유를 뱉는다. 226340(본느)은 세션
  // 3.5 실측에서 시가총액 401억으로 확인된 종목. 상태가 바뀌어 통과하기 시작하면 실측
  // 시나리오가 사라졌다는 뜻이므로 종목을 갱신한다.
  //
  // 권고 1(상태 사유 즉시 continue) 반영으로 이 케이스에서 재무 게이트까지 안 돈다 — rate
  // limit 초과가 사라졌는지 stderr로 실측 확인한다.
  const case2 = run(draft({
    candidates: [{ ...draft().candidates[0], ticker: '226340', name: '본느', market: 'KOSDAQ' }],
  }))
  check('★ 통합 — 상태 게이트 사유는 stderr에 "상태 게이트" 문자열이 실려야 한다 (게이트 호출부 존재 회귀)', () => {
    assert.notEqual(case2.exitCode, 0, `exit 코드가 0이다 (stderr: ${case2.stderr})`)
    // 게이트 호출부가 지워지면 이 문자열이 나오지 않는다 — 회귀 잠금 핵심.
    assert.match(case2.stderr, /상태 게이트/, `stderr에 "상태 게이트"가 없다:\n${case2.stderr}`)
    assert.equal(case2.saved, false, '파일이 저장됐다')
    // 권고 1 검증: 재무 게이트가 돌지 않아야 한다 → rate limit 초과 사유가 없어야 한다.
    assert.doesNotMatch(case2.stderr, /초당 거래건수 초과/, `재무 게이트가 돌아 rate limit이 발생했다 — 권고 1(즉시 continue) 미반영:\n${case2.stderr}`)
    console.log(`     (elapsed ${case2.elapsedMs}ms · rate limit 초과 없음 확인)`)
  })
} else {
  console.log('\napply-plan 통합 케이스는 스킵됨 — 활성화: node --env-file=.env scripts/test-gate.mjs --integration')
}

// ===========================================================================
// 스펙 ② 자금 구조 (G-1 ~ G-22)
//   docs/WORK-2026-08-26-strategy-engine-02-capital-structure.md §10-A
//
// 잠그는 것: 부등식 체인(불변식 4) · 미설정 예외의 산식 우회(불변식 7) · 코어 시세의
// 사이클 fail-closed · pid lock · warnings 화이트리스트. 어느 하나가 사라지면 계획이
// 기준자산을 넘는 예산을 담거나(돈), 코어 노출이 상한을 넘긴 채 편성된다.
// ===========================================================================

/** 미설정 모드(§6.1)의 capitalPlan — 계획 픽스처가 공유한다. */
function unsetCapitalPlan(baseEquityKRW, regimeMaxPositions) {
  return {
    baseEquityKRW,
    corePct: 0,
    satellitePct: 0,
    coreBudgetKRW: 0,
    satelliteBudgetKRW: baseEquityKRW,
    regimeMultiplier: 1.0,
    coreExposureCapKRW: 0,
    regimeSatelliteCapKRW: baseEquityKRW,
    regimeMaxPositions,
    // ④ §8.3 — 국면 노출 상한 스냅샷은 필수 필드다. 100 = 상한 없음 = ④ 이전 동작이라
    // 파생 검증(regimeSatelliteCapKRW = min(satBudget, base×pct/100))이 그대로 통과한다.
    regimeExposurePct: 100,
    unsetFallback: true,
    coreReservedByHoldings: 0,
    coreNewEntryCapKRW: 0,
    coreCycleSkipped: false,
  }
}

console.log('\n스펙 ② 자금 구조 — 순수 함수 (G-1~G-8 · G-12 · G-17 · G-18 · G-21)')

check('G-1 planCandidate 가 capitalBucket·strategyKey 를 반환한다 (기본 satellite)', () => {
  const c = planCandidate(planArgs()).candidate
  assert.equal(c.capitalBucket, 'satellite')
  assert.equal(c.strategyKey, 'turtle-20d-breakout')
})

check('G-1b strategyKey 누락은 후보 단위로 버린다 — 계획 전체를 죽이지 않는다', () => {
  const r = planCandidate({ ...planArgs(), strategyKey: undefined })
  assert.equal(r.ok, false)
  assert.match(r.reason, /strategyKey/)
  const b = planCandidate({ ...planArgs(), capitalBucket: 'monthly' })
  assert.equal(b.ok, false)
  assert.match(b.reason, /capitalBucket/)
})

const allocCand = (ticker, budgetKRW, capitalBucket = 'satellite') => ({ ticker, budgetKRW, capitalBucket })

check('G-2 코어 잔액이 요구액보다 적으면 그 후보를 제외한다 (남은 후보 예산은 그대로)', () => {
  const r = allocateCandidates([allocCand('005930', 10_000_000, 'core'), allocCand('000660', 3_000_000, 'core')], {
    coreNewEntryCapKRW: 5_000_000,
    regimeSatelliteCapKRW: 0,
    regimeMaxPositions: 5,
  })
  assert.deepEqual(
    r.accepted.map((c) => c.ticker),
    ['000660'],
  )
  assert.equal(r.accepted[0].budgetKRW, 3_000_000, '통과한 후보의 예산이 바뀌었다')
  assert.match(r.skipped.join(' '), /005930/)
})

check('G-3 새틀라이트 잔액이 마지막 후보에 못 미치면 그 후보만 제외 — 앞 후보를 축소하지 않는다', () => {
  const r = allocateCandidates([allocCand('005930', 6_000_000), allocCand('000660', 6_000_000)], {
    coreNewEntryCapKRW: 0,
    regimeSatelliteCapKRW: 10_000_000,
    regimeMaxPositions: 5,
  })
  assert.equal(r.accepted.length, 1)
  assert.equal(r.accepted[0].budgetKRW, 6_000_000, 'R:R 을 깨는 비례 축소가 일어났다')
})

check('G-5 regimeMaxPositions 초과분은 우선순위 하위(입력 순서 뒤)부터 잘린다', () => {
  const r = allocateCandidates(
    [allocCand('005930', 1_000_000), allocCand('000660', 1_000_000), allocCand('035720', 1_000_000)],
    { coreNewEntryCapKRW: 0, regimeSatelliteCapKRW: 100_000_000, regimeMaxPositions: 2 },
  )
  assert.deepEqual(
    r.accepted.map((c) => c.ticker),
    ['005930', '000660'],
  )
})

check('G-6 regimeMultiplier=0.5 면 coreExposureCapKRW 가 코어 몫의 절반', () => {
  const cp = computeCapitalPlan({
    baseEquityKRW: 100_000_000,
    corePct: 40,
    satellitePct: 60,
    unsetFallback: false,
    regimeMultiplier: 0.5,
    regimeMaxPositions: 3,
  })
  assert.equal(cp.coreBudgetKRW, 40_000_000)
  assert.equal(cp.coreExposureCapKRW, 20_000_000)
  assert.equal(cp.coreNewEntryCapKRW, 20_000_000)
  assert.equal(cp.satelliteBudgetKRW, 60_000_000)
  assert.equal(cp.regimeSatelliteCapKRW, 60_000_000)
  // 불변식 4 — 두 몫의 합이 기준자산을 넘지 않는다
  assert.ok(cp.coreBudgetKRW + cp.satelliteBudgetKRW <= cp.baseEquityKRW)
})

check('G-6b DOWNTREND 배율 0.5 · 모르는 국면은 가장 좁은 쪽으로 접는다', () => {
  assert.equal(regimeMultiplierFor('UPTREND'), 1.0)
  assert.equal(regimeMultiplierFor('DOWNTREND'), 0.5)
  assert.equal(regimeMultiplierFor('WAT'), 0.5, '모르는 국면에서 상한이 넓어졌다')
})

check('G-7 core_pct + satellite_pct > 100 은 미설정 모드로 접고 경고를 남긴다 (fail-closed)', () => {
  const r = capitalPcts({ core_pct: 70, satellite_pct: 50 })
  assert.equal(r.unsetFallback, true)
  assert.equal(r.corePct, 0)
  assert.equal(r.satellitePct, 0)
  assert.ok(r.warning, '경고가 없다 — 사용자가 잘못된 설정을 모른 채 돈다')
})

check('G-7b 비정수·범위 밖도 같은 경로 · 정상값은 그대로 통과', () => {
  assert.equal(capitalPcts({ core_pct: 40.5, satellite_pct: 10 }).unsetFallback, true)
  assert.equal(capitalPcts({ core_pct: -1, satellite_pct: 10 }).unsetFallback, true)
  assert.equal(capitalPcts(null).unsetFallback, true)
  const ok = capitalPcts({ core_pct: 40, satellite_pct: 60 })
  assert.deepEqual([ok.corePct, ok.satellitePct, ok.unsetFallback, ok.warning], [40, 60, false, null])
})

check('G-8 core_pct + satellite_pct == 0 이면 전 자금이 새틀라이트 (§6.1)', () => {
  const p = capitalPcts({ core_pct: 0, satellite_pct: 0 })
  assert.equal(p.unsetFallback, true)
  assert.equal(p.warning, null, '마이그레이션 직후의 정상 상태는 경고 대상이 아니다')
  const cp = computeCapitalPlan({
    baseEquityKRW: 123_456_789,
    corePct: p.corePct,
    satellitePct: p.satellitePct,
    unsetFallback: p.unsetFallback,
    regimeMultiplier: 1,
    regimeMaxPositions: 3,
  })
  assert.equal(cp.satelliteBudgetKRW, 123_456_789)
  assert.equal(cp.regimeSatelliteCapKRW, 123_456_789)
  assert.equal(cp.coreBudgetKRW, 0)
  assert.equal(cp.coreExposureCapKRW, 0)
  assert.equal(cp.unsetFallback, true)
})

check('G-12 옛 포지션(capitalBucket 없음)은 새틀라이트로 취급한다', () => {
  assert.equal(positionBucket({}), 'satellite')
  assert.equal(positionBucket({ capitalBucket: null }), 'satellite')
  assert.equal(positionBucket({ capitalBucket: 'core' }), 'core')
})

/** 오늘 KST `hh:mm` 의 UTC ISO — positions.updatedAt 나이 판정용 픽스처 */
const kstIsoAt = (hhmm) => new Date(`${kstParts().isoDate}T${hhmm}:00+09:00`).toISOString()

await check('G-12b 옛 포지션은 코어 예약에 계상되지 않는다 (KIS 호출도 없다)', async () => {
  let calls = 0
  const r = await computeCoreReservedByHoldings(
    { updatedAt: kstIsoAt('09:00'), positions: [{ ticker: '005930', qty: 10, lastPrice: null }] },
    {
      getQuote: async () => {
        calls += 1
        return { price: 1 }
      },
    },
  )
  assert.equal(calls, 0)
  assert.equal(r.coreReservedByHoldings, 0)
  assert.equal(r.coreCycleSkipped, false)
})

await check('G-17 코어 예약은 positions.lastPrice 를 1차 소스로 쓴다 (KIS 호출 0건)', async () => {
  let calls = 0
  const r = await computeCoreReservedByHoldings(
    {
      updatedAt: kstIsoAt('09:00'),
      positions: [
        // ③ §2.2 — `lastPriceAt` 이 세 번째 조건이다. 없으면 종목별 stale 로 떨어진다.
        { ticker: '005930', qty: 10, avgPrice: 60_000, lastPrice: 70_000, lastPriceAt: kstIsoAt('09:00'), capitalBucket: 'core' },
        { ticker: '000660', qty: 5, avgPrice: 100_000, lastPrice: 120_000, lastPriceAt: kstIsoAt('09:00'), capitalBucket: 'satellite' },
      ],
    },
    {
      getQuote: async () => {
        calls += 1
        return { price: 1 }
      },
    },
  )
  assert.equal(calls, 0, 'lastPrice 가 유효한데 KIS 를 불렀다')
  // 시가 기준 700,000 (원금 600,000 이 아니다 — D-10)
  assert.equal(r.coreReservedByHoldings, 700_000)
  assert.equal(r.coreCycleSkipped, false)
  assert.deepEqual(r.warnings, [])
})

await check('G-21 lastPrice 가 stale 이면 getPrice 를 in-process 로 부르고 CORE_QUOTE_STALE 을 남긴다', async () => {
  const asked = []
  const r = await computeCoreReservedByHoldings(
    { updatedAt: kstIsoAt('09:00'), positions: [{ ticker: '005930', qty: 10, lastPrice: null, capitalBucket: 'core' }] },
    {
      getQuote: async (t) => {
        asked.push(t)
        return { price: 71_000 }
      },
    },
  )
  assert.deepEqual(asked, ['005930'])
  assert.equal(r.coreReservedByHoldings, 710_000)
  assert.equal(r.coreCycleSkipped, false)
  assert.equal(r.warnings.length, 1)
  assert.equal(r.warnings[0].code, 'CORE_QUOTE_STALE')
  assert.equal(r.warnings[0].severity, 'warn')
  assert.deepEqual(r.warnings[0].tickers, ['005930'])
})

await check('G-21b updatedAt 이 오늘 08:30 이전이면 lastPrice 가 있어도 stale (두 조건 AND)', async () => {
  let calls = 0
  const r = await computeCoreReservedByHoldings(
    { updatedAt: kstIsoAt('08:00'), positions: [{ ticker: '005930', qty: 1, lastPrice: 70_000, capitalBucket: 'core' }] },
    {
      getQuote: async () => {
        calls += 1
        return { price: 71_000 }
      },
    },
  )
  assert.equal(calls, 1, '파일 전체가 stale 인데 lastPrice 를 그대로 믿었다')
  assert.equal(r.coreReservedByHoldings, 71_000)
})

check('G-21c build-plan 은 get-price CLI 를 spawn 하지 않는다 (limiter 는 프로세스 단위)', () => {
  const src = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'build-plan.mjs'), 'utf8')
  // 별 프로세스는 engine/kis/limiter.mjs (모듈 in-memory) 를 공유하지 못한다 — rate 예산이
  // 갈라지면 EGW00201 이 나고 데몬의 손절 감시 시세가 밀린다.
  assert.doesNotMatch(src, /child_process/, 'child_process import 가 있다 — CLI spawn 경로')
  assert.doesNotMatch(src, /spawn(Sync)?\(/, 'spawn 호출이 있다')
  assert.match(src, /engine\/kis\/quote\.mjs/, 'getPrice in-process import 가 없다')
})

await check('G-18 코어 한 종목이라도 시세 실패면 사이클 통째로 skip (fail-closed)', async () => {
  const r = await computeCoreReservedByHoldings(
    {
      updatedAt: kstIsoAt('09:00'),
      positions: [
        { ticker: '005930', qty: 10, lastPrice: 70_000, lastPriceAt: kstIsoAt('09:00'), capitalBucket: 'core' },
        { ticker: '000660', qty: 5, lastPrice: null, capitalBucket: 'core' },
      ],
    },
    {
      getQuote: async () => {
        throw new Error('EGW00201')
      },
    },
  )
  assert.equal(r.coreCycleSkipped, true)
  assert.equal(r.coreReservedByHoldings, null, '값 확정 불가인데 0/원금으로 메웠다 (fail-open)')
  assert.equal(r.warnings.length, 1)
  assert.equal(r.warnings[0].code, 'CORE_CYCLE_SKIPPED')
  assert.equal(r.warnings[0].severity, 'block')
  assert.deepEqual(r.warnings[0].tickers, ['000660'])

  const cp = computeCapitalPlan({
    baseEquityKRW: 100_000_000,
    corePct: 40,
    satellitePct: 60,
    unsetFallback: false,
    regimeMultiplier: 1,
    regimeMaxPositions: 3,
    coreReservedByHoldings: r.coreReservedByHoldings,
    coreCycleSkipped: r.coreCycleSkipped,
  })
  assert.equal(cp.coreNewEntryCapKRW, 0, 'skip 인데 신규 코어 편성 여유가 남았다')
  assert.equal(cp.coreReservedByHoldings, null)
  // skip 이면 코어 후보가 예산 배정에서 전부 떨어진다
  const alloc = allocateCandidates([allocCand('005930', 1, 'core'), allocCand('000660', 1_000_000)], {
    coreNewEntryCapKRW: cp.coreNewEntryCapKRW,
    regimeSatelliteCapKRW: cp.regimeSatelliteCapKRW,
    regimeMaxPositions: cp.regimeMaxPositions,
  })
  assert.deepEqual(
    alloc.accepted.map((c) => c.ticker),
    ['000660'],
    '새틀라이트 편성까지 막히거나 코어가 통과했다',
  )
})

// ---------------------------------------------------------------------------
// apply-plan 정합 검증 (spawn) — G-4 · G-9 ~ G-11 · G-13 ~ G-16 · G-18b · G-19 · G-22
//
// **STOCK_ROOT 를 임시 디렉터리로 돌린다** — 정상 케이스가 실제 state/plan-<오늘>.json 을
// 저장한다(`--no-price-check --no-cash-check` 는 KIS 만 건너뛸 뿐 저장은 막지 않는다).
// ---------------------------------------------------------------------------
console.log('\n스펙 ② 자금 구조 — apply-plan 정합 검증 (spawn)')
{
  const applyPlanJs = join(REPO_ROOT_PATH, 'scripts', 'apply-plan.mjs')
  const kstToday = kstParts().isoDate

  /** ref 70,000 기준의 통과 가능한 후보 1건. */
  const candidate = (over = {}) => ({
    ticker: '005930',
    name: '삼성전자',
    market: 'KOSPI',
    capitalBucket: 'satellite',
    strategyKey: 'rsi2-pullback',
    budgetKRW: 10_000_000,
    conviction: 'MEDIUM',
    riskReward: 2.0,
    entry: {
      mode: 'LIMIT_ON_DIP',
      minPrice: 64_400,
      maxPrice: 70_700,
      splits: [{ price: 68_600, pctOfBudget: 100 }],
    },
    stopLoss: { price: 63_000, pct: -8 },
    takeProfit: [{ price: 80_500, pct: 15, sellPctOfPosition: 100 }],
    ...over,
  })

  /** 정상 모드(core 40 / satellite 60) capitalPlan — 기준자산 1억. */
  const normalCapitalPlan = (over = {}) => ({
    baseEquityKRW: 100_000_000,
    corePct: 40,
    satellitePct: 60,
    coreBudgetKRW: 40_000_000,
    satelliteBudgetKRW: 60_000_000,
    regimeMultiplier: 1.0,
    coreExposureCapKRW: 40_000_000,
    regimeSatelliteCapKRW: 60_000_000,
    regimeMaxPositions: 3,
    regimeExposurePct: 100, // ④ §8.3 — 필수 스냅샷. 100 = 상한 없음
    unsetFallback: false,
    coreReservedByHoldings: 0,
    coreNewEntryCapKRW: 40_000_000,
    coreCycleSkipped: false,
    ...over,
  })

  const draft = (over = {}) => ({
    asOfDate: kstToday,
    regime: 'SIDEWAYS',
    cashKRW: 100_000_000,
    capitalPlan: normalCapitalPlan(),
    warnings: [],
    candidates: [candidate()],
    ...over,
  })

  const runApply = (plan) => {
    const dataRoot = seedStrategiesFile(mkdtempSync(join(tmpdir(), 'apply-capital-')))
    const draftPath = join(dataRoot, 'draft.json')
    writeFileSync(draftPath, JSON.stringify(plan))
    try {
      const r = spawnSync(process.execPath, [applyPlanJs, draftPath, '--no-price-check', '--no-cash-check'], {
        env: { ...process.env, STOCK_ROOT: dataRoot },
        encoding: 'utf8',
        timeout: 30_000,
      })
      return {
        code: r.status,
        out: `${r.stdout ?? ''}${r.stderr ?? ''}`,
        saved: existsSync(join(dataRoot, 'state', `plan-${kstToday}.json`)),
      }
    } finally {
      rmSync(dataRoot, { recursive: true, force: true })
    }
  }

  check('정상 계획(정상 모드)은 통과해 저장된다 — 검증이 과하게 막지 않는다', () => {
    const r = runApply(draft())
    assert.equal(r.code, 0, `exit 0 이어야 한다: ${r.out}`)
    assert.ok(r.saved, '계획이 저장되지 않았다')
  })

  check('G-15 unsetFallback=true 계획도 통과한다 (satelliteBudgetKRW === baseEquityKRW)', () => {
    const r = runApply(draft({ capitalPlan: unsetCapitalPlan(100_000_000, 3) }))
    assert.equal(r.code, 0, `exit 0 이어야 한다: ${r.out}`)
    assert.ok(r.saved)
  })

  check('G-15b unsetFallback=true 인데 대체값이 어긋나면 거부한다 (산식 우회는 한 곳뿐)', () => {
    const r = runApply(draft({ capitalPlan: unsetCapitalPlan(100_000_000, 3) }))
    assert.equal(r.code, 0) // 기준선
    const bad = runApply(
      draft({ capitalPlan: { ...unsetCapitalPlan(100_000_000, 3), satelliteBudgetKRW: 50_000_000 } }),
    )
    assert.notEqual(bad.code, 0, `거부해야 한다: ${bad.out}`)
    assert.match(bad.out, /미설정 모드/, `사유가 없다: ${bad.out}`)
  })

  check('G-9 capitalPlan 누락 계획을 거부한다', () => {
    const p = draft()
    delete p.capitalPlan
    const r = runApply(p)
    assert.notEqual(r.code, 0, `거부해야 한다: ${r.out}`)
    assert.match(r.out, /capitalPlan/)
    assert.equal(r.saved, false, '거부했는데 저장됐다')
  })

  check('G-10 candidate 의 capitalBucket 누락을 거부한다', () => {
    const c = candidate()
    delete c.capitalBucket
    const r = runApply(draft({ candidates: [c] }))
    assert.notEqual(r.code, 0, `거부해야 한다: ${r.out}`)
    assert.match(r.out, /capitalBucket/)
  })

  check('G-16 candidate 의 strategyKey 누락을 거부한다', () => {
    const c = candidate()
    delete c.strategyKey
    const r = runApply(draft({ candidates: [c] }))
    assert.notEqual(r.code, 0, `거부해야 한다: ${r.out}`)
    assert.match(r.out, /strategyKey/)
  })

  check('G-4 코어·새틀라이트에 같은 종목이 있으면 거부한다 (D-8 이중 계상)', () => {
    const r = runApply(
      draft({
        candidates: [candidate(), candidate({ capitalBucket: 'core', budgetKRW: 1_000_000 })],
      }),
    )
    assert.notEqual(r.code, 0, `거부해야 한다: ${r.out}`)
    assert.match(r.out, /D-8/)
  })

  check('G-11 Σ budgetKRW 가 상한을 넘으면 거부한다 (합계 축 · 종목당 상한과 분리)', () => {
    // ★ 후보 AC (2026-09-13) — 픽스처를 **4건 × 16,000,000** 으로 쪼갰다. 옛 픽스처는 2건 ×
    //   40,000,000 이라 **종목당 상한(base 의 20% = 20,000,000)에도 걸렸고**, 단언이
    //   `/상한|넘음/` 이라 새 메시지에 그대로 매치됐다 — 합계 검사 3종을 전부 지워도 초록이
    //   되는 상태였다(리뷰 차단). 지금은 각 후보가 상한 아래이고 합계만 넘는다.
    //   64,000,000 > 새틀라이트 상한 60,000,000.
    const r = runApply(
      draft({
        capitalPlan: normalCapitalPlan({ regimeMaxPositions: 4 }),
        candidates: ['005930', '000660', '035720', '051910'].map((t) =>
          candidate({ ticker: t, budgetKRW: 16_000_000 }),
        ),
      }),
    )
    assert.notEqual(r.code, 0, `거부해야 한다: ${r.out}`)
    // 사유를 합계 축으로 좁힌다 — 넓은 `/상한|넘음/` 은 어떤 거부에도 매치돼 축을 못 잰다.
    assert.match(r.out, /새틀라이트 예산 합계|두 상한의 합/)
    assert.doesNotMatch(r.out, /종목당 상한/, '종목당 상한이 대신 발화했다 — 픽스처가 축을 벗어났다')
  })

  check('G-13 candidates.length > regimeMaxPositions 를 거부한다', () => {
    const r = runApply(
      draft({
        capitalPlan: normalCapitalPlan({ regimeMaxPositions: 1 }),
        candidates: [candidate(), candidate({ ticker: '000660', name: 'SK하이닉스' })],
      }),
    )
    assert.notEqual(r.code, 0, `거부해야 한다: ${r.out}`)
    assert.match(r.out, /국면 포지션 상한/)
  })

  check('G-14 coreBudgetKRW + satelliteBudgetKRW > baseEquityKRW 를 거부한다 (불변식 4 마지막 고리)', () => {
    // ★ **필드별 ±1 허용오차가 쌓이는 자리다.** 두 몫이 각각 floor 산식과 1원씩 어긋나면
    //   개별 검사는 전부 통과하는데 합계는 기준자산을 2원 넘긴다 — 마지막 고리만 이걸 잡는다.
    //   그래서 여기 사유를 "기준자산 … 넘음" **단독**으로 좁힌다. pctSum·산식 검사가
    //   대신 잡아 주는 케이스로 적으면 마지막 고리가 지워져도 테스트가 통과한다.
    const r = runApply(
      draft({
        capitalPlan: normalCapitalPlan({
          corePct: 50,
          satellitePct: 50,
          coreBudgetKRW: 50_000_001, // floor(1억×50%) 와 +1 (허용오차 안)
          satelliteBudgetKRW: 50_000_001, // 같음 → 합계 100,000,002 > 기준자산
          coreExposureCapKRW: 50_000_001,
          regimeSatelliteCapKRW: 50_000_001,
          coreNewEntryCapKRW: 50_000_001,
        }),
      }),
    )
    assert.notEqual(r.code, 0, `거부해야 한다: ${r.out}`)
    assert.match(r.out, /기준자산[(]100000000[)]을 넘음/, `마지막 고리가 단독으로 잡지 못했다: ${r.out}`)
    // 다른 검사가 대신 잡은 것이 아님을 확인한다 — 이 케이스는 오직 마지막 고리만 걸려야 한다.
    assert.doesNotMatch(r.out, /100 이하여야 함/, `pctSum 검사가 대신 잡았다: ${r.out}`)
    assert.doesNotMatch(r.out, /기준자산×/, `floor 산식 검사가 대신 잡았다: ${r.out}`)
  })

  check('G-19 warnings 화이트리스트 밖 code 를 거부한다', () => {
    const r = runApply(
      draft({
        warnings: [
          { code: 'CORE_MADE_UP_CODE', severity: 'warn', message: '임의 코드', at: new Date().toISOString() },
        ],
      }),
    )
    assert.notEqual(r.code, 0, `거부해야 한다: ${r.out}`)
    assert.match(r.out, /화이트리스트/)
  })

  check('G-19b warnings 필드 자체가 없으면 거부한다 · 필수 필드 누락도 거부한다', () => {
    const p = draft()
    delete p.warnings
    assert.notEqual(runApply(p).code, 0, 'warnings 누락이 통과했다')
    const noAt = runApply(
      draft({ warnings: [{ code: 'SETTINGS_UNSET', severity: 'info', message: '미설정' }] }),
    )
    assert.notEqual(noAt.code, 0, 'at 누락이 통과했다')
    assert.match(noAt.out, /ISO 8601/)
  })

  const skippedPlan = (over = {}) =>
    draft({
      capitalPlan: normalCapitalPlan({
        coreCycleSkipped: true,
        coreReservedByHoldings: null,
        coreNewEntryCapKRW: 0,
      }),
      warnings: [
        {
          code: 'CORE_CYCLE_SKIPPED',
          severity: 'block',
          message: '코어 편성 사이클 시세 실패로 신규 편성 건너뜀 (1건)',
          tickers: ['000660'],
          at: new Date().toISOString(),
        },
      ],
      ...over,
    })

  check('G-18b coreCycleSkipped=true 계획은 정상 계획으로 통과한다 (새틀라이트는 편성)', () => {
    const r = runApply(skippedPlan())
    assert.equal(r.code, 0, `exit 0 이어야 한다 — fail-closed 는 코어 축만이다: ${r.out}`)
    assert.ok(r.saved)
  })

  check('G-22 coreCycleSkipped=true 인데 코어 후보가 담기면 거부한다 (양방향 정합)', () => {
    const r = runApply(
      skippedPlan({
        candidates: [candidate({ ticker: '000660', name: 'SK하이닉스', capitalBucket: 'core', budgetKRW: 1_000_000 })],
      }),
    )
    assert.notEqual(r.code, 0, `거부해야 한다: ${r.out}`)
    assert.match(r.out, /신규 코어 편성 금지/)
  })

  check('G-22b coreCycleSkipped=true 인데 CORE_CYCLE_SKIPPED 경고가 없으면 거부한다', () => {
    const r = runApply(skippedPlan({ warnings: [] }))
    assert.notEqual(r.code, 0, `거부해야 한다: ${r.out}`)
    assert.match(r.out, /CORE_CYCLE_SKIPPED/)
  })

  check('G-22c coreCycleSkipped=false 인데 coreNewEntryCapKRW 산식이 어긋나면 거부한다', () => {
    const r = runApply(
      draft({ capitalPlan: normalCapitalPlan({ coreReservedByHoldings: 30_000_000, coreNewEntryCapKRW: 40_000_000 }) }),
    )
    assert.notEqual(r.code, 0, `거부해야 한다: ${r.out}`)
    assert.match(r.out, /coreNewEntryCapKRW/)
  })
}

// ---------------------------------------------------------------------------
// G-20 build-plan pid lock (§5.1-0) · G-12c rollover 의 holdingDays 룰 유지 (§6.2)
// ---------------------------------------------------------------------------
console.log('\n스펙 ② — build-plan pid lock · 옛 포지션 취급 (spawn)')
{
  const buildPlanJs = join(REPO_ROOT_PATH, 'scripts', 'build-plan.mjs')

  const runBuildPlan = (pidFiles) => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'buildplan-lock-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
    for (const [file, pid] of Object.entries(pidFiles)) {
      writeFileSync(join(dataRoot, 'state', file), String(pid))
    }
    const candFile = join(dataRoot, 'cands.json')
    writeFileSync(candFile, JSON.stringify({ candidates: [] }))
    try {
      const r = spawnSync(process.execPath, [buildPlanJs, '--candidates', candFile], {
        env: { ...process.env, STOCK_ROOT: dataRoot },
        encoding: 'utf8',
        timeout: 30_000,
      })
      return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }
    } finally {
      rmSync(dataRoot, { recursive: true, force: true })
    }
  }

  check('G-20 데몬이 살아 있으면 build-plan 은 exit 1 (KIS limiter 는 프로세스 단위)', () => {
    const r = runBuildPlan({ 'daemon.pid': process.pid })
    assert.equal(r.code, 1, `exit 1 이어야 한다: ${r.out}`)
    assert.match(r.out, /데몬\(pid=/, `사유가 없다: ${r.out}`)
  })

  check('G-20b 재배치가 살아 있으면 build-plan 은 exit 1', () => {
    const r = runBuildPlan({ 'rollover.pid': process.pid })
    assert.equal(r.code, 1, `exit 1 이어야 한다: ${r.out}`)
    assert.match(r.out, /재배치\(pid=/, `사유가 없다: ${r.out}`)
  })

  check('G-20c stale pid 는 무시하고 진행한다 (이 축의 fail-closed 는 오답이다)', () => {
    // 죽은 pid → 락을 통과하고 그 다음 게이트(regime.json 없음)에서 멈춘다.
    const r = runBuildPlan({ 'daemon.pid': 999_999, 'rollover.pid': 999_999 })
    assert.match(r.out, /regime\.json/, `pid lock 을 통과하지 못했다: ${r.out}`)
    assert.doesNotMatch(r.out, /실행 중/, `stale pid 를 살아 있는 것으로 봤다: ${r.out}`)
  })

  check('G-12c rollover-lines 의 holdingDays > 5 룰이 옛 포지션에 그대로 적용된다', () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'rollover-bucket-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
    writeFileSync(
      join(dataRoot, 'state', 'regime.json'),
      JSON.stringify({ asOfDate: kstParts().isoDate, regime: 'UPTREND', params: upParams }),
    )
    writeFileSync(
      join(dataRoot, 'state', 'positions.dryrun.json'),
      JSON.stringify({
        updatedAt: new Date().toISOString(),
        positions: [
          {
            // capitalBucket 없음 = 옛 포지션 (§6.2 새틀라이트 취급)
            ticker: '005930',
            name: '삼성전자',
            market: 'KOSPI',
            qty: 10,
            avgPrice: 70_000,
            lastPrice: 70_100,
            holdingDays: 7,
            stopLoss: { price: 67_000, pct: -4 },
            takeProfit: [{ price: 74_200, pct: 6, sellPctOfPosition: 100 }],
          },
        ],
      }),
    )
    try {
      const r = spawnSync(
        process.execPath,
        [join(REPO_ROOT_PATH, 'scripts', 'rollover-lines.mjs'), '--dry-run', '--preview'],
        { env: { ...process.env, STOCK_ROOT: dataRoot }, encoding: 'utf8', timeout: 30_000 },
      )
      const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
      assert.match(out, /STALE_POSITION/, `옛 포지션에 holdingDays 룰이 안 걸렸다: ${out}`)
    } finally {
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })
}

// ===========================================================================
// 스펙 ③ 월간 트랙 (G-M1 ~ G-M27)
//   docs/archive/WORK-2026-08-30-strategy-engine-03-monthly-track.md §11.1
//
// 잠그는 것: 마스터 파일 자기검증(fail-closed) · 팩터 스코어링 결정론 · 월경계 트리거 판정 ·
// `holdingDays > 5` 코어 예외(⚠️ 리스크) · 코어 예산 상한(⚠️ money) · warnings 화이트리스트 ·
// build-plan pid lock. 어느 하나가 사라지면 코어 노출이 상한을 넘거나(돈), 월간 전략이
// 하루 만에 청산되거나, 근거 없는 팩터 점수로 편성된다.
// ===========================================================================

console.log('\n스펙 ③ 월간 트랙 — 순수 함수 (G-M1~G-M3 · G-M7 · G-M8 · G-M14 · G-M15)')

/** 마스터 파일 한 줄을 조립한다. 실데이터 227자 + 앞부분(단축코드 9 · 표준코드 12 · 한글명). */
const mstRow = (ticker, name, { k100 = 'N', k50 = 'N', sector = '5' } = {}) => {
  const head = ticker.padEnd(9) + `KR7${ticker}000`.padEnd(12) + name
  const tail = ('X'.repeat(18) + sector + k100 + k50).padEnd(227, 'Z')
  return head + tail
}

const masterBuf = (rows) => Buffer.from(new TextEncoder().encode(rows.join('\n')))

check('G-M1 자기검증 통과(K100=100·K50=50)면 파싱 결과를 반환한다', () => {
  const rows = []
  for (let i = 0; i < 100; i++) {
    const t = String(100000 + i)
    rows.push(mstRow(t, `NAME${t}`, { k100: 'Y', k50: i < 50 ? 'Y' : 'N' }))
  }
  rows.push(mstRow('999999', 'NAME999999', { k100: 'N', k50: 'N', sector: '0' }))
  const warnings = []
  const p = parseMasterFile(masterBuf(rows), { warnings })
  assert.ok(p, '자기검증을 통과했는데 null 이다')
  assert.equal(p.kospi100Count, 100)
  assert.equal(p.kospi50Count, 50)
  assert.equal(p.tickers.length, 101)
  assert.equal(p.kospi200SectorCount, 100) // sector '0' 인 1건 제외
  assert.equal(warnings.length, 0)
  assert.equal(p.tickers[0].ticker, '100000')
  assert.equal(p.tickers[0].name, 'NAME100000')
})

check('G-M2 자기검증 실패면 null + CORE_MASTER_STALE (fail-closed · §5.3)', () => {
  const rows = []
  for (let i = 0; i < 99; i++) rows.push(mstRow(String(100000 + i), 'x', { k100: 'Y', k50: i < 50 ? 'Y' : 'N' }))
  const warnings = []
  const p = parseMasterFile(masterBuf(rows), { warnings })
  assert.equal(p, null, 'K100=99 인데 통과했다 — 포맷 변경이 조용히 지나간다')
  assert.equal(warnings.length, 1)
  assert.equal(warnings[0].code, 'CORE_MASTER_STALE')
  assert.equal(warnings[0].severity, 'warn')
  assert.match(warnings[0].message, /K100=99/)
})

check('G-M2b 오프셋이 한 칸만 밀려도 자기검증이 잡는다 (227 vs 228)', () => {
  const rows = []
  for (let i = 0; i < 100; i++) rows.push(mstRow(String(100000 + i), 'x', { k100: 'Y', k50: i < 50 ? 'Y' : 'N' }))
  // 뒤에 한 글자를 더하면 슬라이스 창이 밀려 K100 이 0 이 된다.
  const shifted = rows.map((r) => r + 'Z')
  assert.equal(parseMasterFile(masterBuf(shifted), { warnings: [] }), null)
})

check('G-M3 팩터 스코어링은 결정론적이다 — 입력 순서를 바꿔도 같은 결과 (§6.3)', () => {
  const mk = (t, v) => ({ ticker: t, name: t, axes: { value: v, profitability: v, growth: v, stability: v, momentum: v } })
  const entries = [mk('005930', 3), mk('000660', 1), mk('035720', 2)]
  const a = computeFactorScores(entries)
  const b = computeFactorScores([...entries].reverse())
  assert.deepEqual(a, b, '입력 순서가 결과를 바꿨다')
  assert.deepEqual(a.map((x) => x.ticker), ['005930', '035720', '000660'])
  assert.deepEqual(a.map((x) => x.factorRank), [1, 2, 3])
  // 소수점 6자리 반올림 — 부동소수 오차가 아카이브에 굳지 않게 한다.
  for (const x of a) assert.ok(String(x.factorScore).replace(/^\d+\.?/, '').length <= 6, `${x.factorScore}`)
})

check('G-M3b 축 값이 전부 동점이어도 결과가 흔들리지 않는다 (tie-breaker · §6.3)', () => {
  const same = { value: 1, profitability: 1, growth: 1, stability: 1, momentum: 1 }
  const mk = (t) => ({ ticker: t, axes: { ...same } })
  const a = computeFactorScores([mk('035720'), mk('000660'), mk('005930')])
  const b = computeFactorScores([mk('005930'), mk('035720'), mk('000660')])
  assert.deepEqual(a, b, '입력 순서가 동점 처리 결과를 바꿨다')
  // percentile rank 는 동점을 **티커 오름차순으로 갈라** 순위를 준다(§6.3) — 낮은 티커가
  // 낮은 percentile 이므로 최종 점수는 티커 내림차순이 된다. 값 자체보다 **재현성**이 계약이다.
  assert.deepEqual(a.map((x) => x.ticker), ['035720', '005930', '000660'])
  assert.deepEqual(a.map((x) => x.factorRank), [1, 2, 3])
})

check('G-M15 팩터 결측 종목은 유니버스에서 제외된다 (0 으로 치환하지 않는다 · §6.1)', () => {
  const base = {
    valuation: { per: 10 },
    profitability: { roe: 12, revenueGrowthPct: 5 },
    stability: { debtRatioPct: 40 },
  }
  const candles = { periods: { D: Array.from({ length: 70 }, (_, i) => ({ date: `2026010${i}`, close: 100 + i })) } }
  assert.ok(factorAxes(base, candles.periods.D), '정상 입력이 null 이다')
  assert.equal(factorAxes({ ...base, profitability: { roe: null, revenueGrowthPct: 5 } }, candles.periods.D), null)
  assert.equal(factorAxes({ ...base, valuation: { per: -3 } }, candles.periods.D), null, 'per ≤ 0 은 역수 축이 뒤집힌다')
  assert.equal(factorAxes({ ...base, stability: { debtRatioPct: 0 } }, candles.periods.D), null)
  // 봉이 모자라면 모멘텀이 null → 종목 제외
  assert.equal(factorAxes(base, candles.periods.D.slice(0, 10)), null)
  assert.equal(momentumPct(candles.periods.D), ((169 - 106) / 106) * 100)
})

check('G-M7 월경계 트리거는 그 달의 첫 거래일에만 참이다 (§7.1 · D-6)', () => {
  const at = (iso) => isMonthlyTriggerDay(new Date(`${iso}T00:00:00Z`))
  assert.equal(at('2026-08-01'), false, '토요일')
  assert.equal(at('2026-08-02'), false, '일요일')
  assert.equal(at('2026-08-03'), true, '8월 첫 거래일')
  assert.equal(at('2026-08-04'), false)
  assert.equal(at('2026-09-01'), true, '9/1 은 화요일')
})

check('G-M8 공휴일이 앞에 놓이면 그 다음 거래일이 첫 거래일이다 (§7.1)', () => {
  const at = (iso) => isMonthlyTriggerDay(new Date(`${iso}T00:00:00Z`))
  assert.equal(at('2026-01-01'), false, '신정 — 휴장')
  assert.equal(at('2026-01-02'), true, '휴장 다음 거래일')
  assert.equal(at('2026-03-02'), false, '삼일절 대체휴일')
  assert.equal(at('2026-03-03'), true)
  // 캘린더가 판정의 유일한 원천이다 — 임시공휴일이 HOLIDAYS 에 들어가면 자동 반영된다.
  assert.equal(isTradingDay(new Date('2026-03-02T00:00:00Z')), false)
})

await check('③ §6.1.1 유니버스 경량 패스 — D 1회·100봉 · 기존 250봉을 자르지 않는다 (B1)', async () => {
  // 규칙 2 — 종목당 KIS **1회**다. `PERIOD_PLAN`(D3+W1+M1)을 그대로 쓰면 99종목 495회가 된다.
  assert.deepEqual(UNIVERSE_D_PLAN, { want: 100, windowDays: 150, maxCalls: 1 })
  const calls = []
  const rows = Array.from({ length: 100 }, (_, i) => ({ date: String(20260101 + i), close: 100 + i }))
  const got = await fetchSeries('005930', 'D', async (t, o) => (calls.push(o), rows), { plan: UNIVERSE_D_PLAN })
  assert.equal(calls.length, 1, `KIS 1회여야 한다: ${calls.length}회`)
  assert.equal(calls[0].period, 'D')
  assert.equal(calls[0].adjusted, true)
  assert.equal(got.length, 100)

  // 규칙 4 — ⚠️ `want = max(기존 D 길이, 100)`. 이게 없으면 보유 종목의 250봉이 100봉으로
  //          잘려 프론트 120일선(화면 밖 119봉 필요)이 깨진다.
  //
  // ★ **테스트가 want 를 다시 계산하지 않는다** (리뷰 2회차 커버리지 지적). 여기서 max 를
  //   재현하면 구현이 `UNIVERSE_D_PLAN.want` 로 퇴행해도 통과한다 — 실제 `fetchUniverseCandles`
  //   를 **돌려서** 저장된 파일의 길이를 본다. KIS 는 `getCandlesImpl` 로 주입한다.
  const dataRoot = mkdtempSync(join(tmpdir(), 'uni-merge-'))
  const candleFile = (t) => join(dataRoot, 'state', 'candles', `${t}.json`)
  try {
    mkdirSync(join(dataRoot, 'state', 'candles'), { recursive: true })
    mkdirSync(join(dataRoot, 'cache', 'master'), { recursive: true })
    writeFileSync(
      join(dataRoot, 'cache', 'master', 'kospi_code.parsed.json'),
      JSON.stringify({
        tickers: [
          { ticker: '005930', name: '삼성전자', kospi100: true },
          { ticker: '000660', name: 'SK하이닉스', kospi100: true },
          { ticker: '0126Z0', name: '영숫자단축코드', kospi100: true },
          { ticker: '999999', name: '비K100', kospi100: false },
        ],
      }),
    )
    // 다른 경로(차트용 전체 계획)로 250봉 + W·M 이 쌓인 파일. 보유도 후보도 아니라
    // 유니버스 패스의 대상이 된다 — 규칙 4 가 지키려는 바로 그 파일이다.
    const prev = Array.from({ length: 250 }, (_, i) => ({ date: String(20250101 + i), close: i }))
    writeFileSync(
      candleFile('005930'),
      JSON.stringify({ ticker: '005930', name: '삼성전자', periods: { D: prev, W: [{ date: '20250101', close: 1 }], M: [{ date: '20250101', close: 2 }] } }),
    )
    const runner = join(dataRoot, 'run.mjs')
    const modUrl = pathToFileURL(join(REPO_ROOT_PATH, 'scripts', 'fetch-candles.mjs')).href
    writeFileSync(
      runner,
      `import { fetchUniverseCandles } from ${JSON.stringify(modUrl)}
` +
        `const rows = Array.from({ length: 100 }, (_, i) => ({ date: String(20260101 + i), close: 100 + i }))
` +
        `let calls = 0
` +
        `const r = await fetchUniverseCandles({ log: () => {}, getCandlesImpl: async () => (calls++, rows) })
` +
        `console.log('RESULT ' + JSON.stringify({ ...r, calls }))
`,
    )
    const run = spawnSync(process.execPath, [runner], {
      env: { ...process.env, STOCK_ROOT: dataRoot },
      encoding: 'utf8',
      timeout: 30_000,
    })
    const out = `${run.stdout ?? ''}${run.stderr ?? ''}`
    assert.equal(run.status, 0, out)
    const res = JSON.parse(out.match(/RESULT (.*)/)[1])
    assert.deepEqual({ targets: res.targets, ok: res.ok, failed: res.failed }, { targets: 2, ok: 2, failed: [] }, out)
    assert.equal(res.calls, 2, `종목당 KIS 1회여야 한다 (2종목 → ${res.calls}회)`)

    const merged = JSON.parse(readFileSync(candleFile('005930'), 'utf8'))
    assert.equal(merged.periods.D.length, 250, '기존 250봉이 100봉으로 잘렸다 — 프론트 120일선이 깨진다')
    // 주입 시리즈의 마지막 값과 같은 식으로 계산한다(픽스처 날짜는 정렬만 되면 된다).
    assert.equal(merged.periods.D.at(-1).date, String(20260101 + 99), '새 봉이 병합되지 않았다')
    assert.equal(merged.periods.W.length, 1, 'D-only 패스가 W 를 지웠다')
    assert.equal(merged.periods.M.length, 1, 'D-only 패스가 M 을 지웠다')
    // 기존 파일이 없는 종목은 100봉으로 새로 생긴다.
    assert.equal(JSON.parse(readFileSync(candleFile('000660'), 'utf8')).periods.D.length, 100)
    // 매매 불가 영숫자 단축코드·비 KOSPI100 은 대상이 아니다(§5.4 와 같은 필터).
    assert.equal(existsSync(candleFile('0126Z0')), false)
    assert.equal(existsSync(candleFile('999999')), false)
  } finally {
    rmSync(dataRoot, { recursive: true, force: true })
  }
})

check('③ §6.1.1 규칙 7 — 마스터 파싱 캐시가 없으면 유니버스 패스를 건너뛴다', () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'uni-candles-'))
  mkdirSync(join(dataRoot, 'state'), { recursive: true })
  const runner = join(dataRoot, 'run.mjs')
  const modUrl = pathToFileURL(join(REPO_ROOT_PATH, 'scripts', 'fetch-candles.mjs')).href
  writeFileSync(
    runner,
    `import { fetchUniverseCandles } from ${JSON.stringify(modUrl)}\n` +
      `console.log('RESULT ' + JSON.stringify(await fetchUniverseCandles({ log: () => {} })))\n`,
  )
  try {
    const r = spawnSync(process.execPath, [runner], {
      env: { ...process.env, STOCK_ROOT: dataRoot },
      encoding: 'utf8',
      timeout: 30_000,
    })
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
    assert.equal(r.status, 0, out)
    // 마스터 조달의 소유자는 §7.2.A 단계 A 하나다 — 여기서 새로 받지 않는다.
    assert.match(out, /RESULT .*"skipped":"마스터 파싱 캐시 없음/, `건너뛰지 않았다: ${out}`)
    assert.doesNotMatch(out, /limiter/, 'KIS 모듈을 읽었다 — 대상이 0건이면 limiter 도 건드리지 않는다')
  } finally {
    rmSync(dataRoot, { recursive: true, force: true })
  }
})

check('G-M38 재시도 창 경계 — ordinal 1~5 는 편성 가능, 6부터는 그 달을 보낸다 (§7.1 · 5회차)', () => {
  const at = (iso) => tradingDayOrdinalInMonth(new Date(`${iso}T00:00:00Z`))
  assert.equal(at('2026-08-01'), 0, '토요일은 거래일이 아니다')
  assert.equal(at('2026-08-03'), 1, '8월 첫 거래일')
  assert.equal(at('2026-08-07'), 5, '재시도 창의 마지막 날')
  assert.equal(at('2026-08-10'), 6, '창 밖 — 그 달은 코어 없이 지나간다')
  assert.equal(CORE_REFRESH_MAX_ORDINAL, 5)
  // 두 셈이 갈라지면 한 달에 두 번 사거나 통째로 빠진다 — 같은 함수 위에 세운다(B6).
  for (const iso of ['2026-08-03', '2026-08-04', '2026-09-01', '2026-01-02']) {
    const d = new Date(`${iso}T00:00:00Z`)
    assert.equal(isMonthlyTriggerDay(d), tradingDayOrdinalInMonth(d) === 1, iso)
  }
  // 장후 편성은 **다음 거래일** 기준으로 판정한다(§7.2.A) — 7/31 장후의 대상 달은 8월이다.
  assert.equal(kstParts(nextTradingDay(new Date('2026-07-31T10:00:00Z'))).isoDate, '2026-08-03')
  assert.equal(tradingDayOrdinalInMonth(nextTradingDay(new Date('2026-07-31T10:00:00Z'))), 1)
})

check('G-M32 HOLIDAYS 연간 갱신 강제 (§7.1.1 · P6)', () => {
  // ③ 이 이 표에 **그 달의 자금 배분 여부**를 새로 의존시켰다 — 2027 항목이 비면
  // 2027-01-01 이 거래일로 판정된다. KRX 공표(12월 초) 뒤인 12/15 부터 강제한다.
  const p = kstParts()
  if (!(p.m === 12 && p.d >= 15)) return // 12/15 이전에는 검사하지 않는다(런타임 비용 0)
  const src = readFileSync(join(REPO_ROOT_PATH, 'engine', 'calendar.mjs'), 'utf8')
  assert.match(
    src,
    new RegExp(`'${p.y + 1}-`),
    `engine/calendar.mjs 의 HOLIDAYS 에 ${p.y + 1}년 항목이 없다 — 다음 해 1월 코어 편성이 오판된다`,
  )
})

check('G-M14 배율 축소 대상은 팩터 하위 순이다 (§9.3)', () => {
  const p = (t, rank) => ({ ticker: t, qty: 10, lastPrice: 10_000, factorRank: rank })
  // 노출 30만 · 상한 10만 → 20만어치를 정리해야 한다 = 하위 2건
  const targets = selectShrinkTargets([p('A', 1), p('B', 5), p('C', 9)], { exposureKRW: 300_000, capKRW: 100_000 })
  assert.deepEqual(targets.map((x) => x.ticker), ['C', 'B'])
})

check('G-M14b 상한을 넘지 않으면 대상이 없다 · factorRank 모르는 포지션이 가장 먼저다', () => {
  const p = (t, rank) => ({ ticker: t, qty: 10, lastPrice: 10_000, factorRank: rank })
  assert.deepEqual(selectShrinkTargets([p('A', 1)], { exposureKRW: 100_000, capKRW: 100_000 }), [])
  assert.deepEqual(selectShrinkTargets([p('A', 1)], { exposureKRW: 100_000, capKRW: NaN }), [], '상한 미상이면 팔지 않는다')
  const unknown = { ticker: 'Z', qty: 10, lastPrice: 10_000 }
  const t2 = selectShrinkTargets([p('A', 1), p('B', 9), unknown], { exposureKRW: 300_000, capKRW: 200_000 })
  assert.deepEqual(t2.map((x) => x.ticker), ['Z'])
})

check('G-M4~G-M6 코어 손절폭·진입 창이 §4.4·§4.5 대로 계산된다', () => {
  const r = planCoreCandidate({
    ticker: '005930',
    name: '삼성전자',
    market: 'KOSPI',
    ref: 70_000,
    budgetKRW: 4_000_000,
    factorScore: 0.847,
    factorRank: 3,
    floorTick: floorToTick,
    ceilTick: ceilToTick,
  })
  assert.ok(r.ok, r.reason)
  const c = r.candidate
  assert.equal(c.capitalBucket, 'core')
  assert.equal(c.strategyKey, 'core-monthly-factor')
  assert.equal(c.entry.mode, 'MARKET_OPEN')
  assert.equal(c.stopLoss.pct, -8)
  assert.equal(c.stopLoss.price, floorToTick(70_000 * 0.92, 'KOSPI'))
  assert.equal(c.entry.minPrice, floorToTick(70_000 * 0.95, 'KOSPI'))
  assert.equal(c.entry.maxPrice, ceilToTick(70_000 * 1.05, 'KOSPI'))
  assert.deepEqual(c.takeProfit, [], '§4.5 — 코어는 익절선을 두지 않는다')
  assert.ok(c.stopLoss.price < c.entry.minPrice, '손절선이 진입 하한 위면 갭하락 진입 즉시 청산된다')
  // 예산이 1주도 못 사면 후보를 버린다 — 지어내지 않는다
  assert.equal(planCoreCandidate({ ticker: '005930', name: 'x', market: 'KOSPI', ref: 70_000, budgetKRW: 1000, factorScore: 0.5, factorRank: 1, floorTick: floorToTick, ceilTick: ceilToTick }).ok, false)
})

await check('G-M18 마스터 다운로드는 타임아웃 signal 을 반드시 건다 (§5.1 · CLAUDE.md 함정)', async () => {
  let sawSignal = false
  await downloadMasterFile({
    fetchImpl: async (_url, init) => {
      sawSignal = init?.signal instanceof AbortSignal
      return { ok: true, headers: { get: () => null }, arrayBuffer: async () => new Uint8Array(2048).buffer }
    },
  })
  assert.ok(sawSignal, 'AbortSignal.timeout 이 없다 — 응답 없는 호출 하나가 편성을 영원히 멈춘다')
  await assert.rejects(
    downloadMasterFile({ fetchImpl: async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }) } }),
    /타임아웃/,
  )
  await assert.rejects(downloadMasterFile({ fetchImpl: async () => ({ ok: false, status: 503 }) }), /HTTP 503/)
})

// ---------------------------------------------------------------------------
// G-M17 · G-M19 코어 예약의 세 조건 AND (③ §2.2) — computeCoreReservedByHoldings
// ---------------------------------------------------------------------------
console.log('\n스펙 ③ — lastPriceAt 세 조건 AND · 조합 시나리오 (G-M17 · G-M19)')

const kstTodayIso = kstParts().isoDate
const at0830 = `${kstTodayIso}T08:30:00+09:00`
const freshIso = new Date(Date.parse(at0830) + 60_000).toISOString()
const staleIso = new Date(Date.parse(at0830) - 60_000).toISOString()

await check('G-M17 lastPriceAt 이 오늘 08:30 이전이면 lastPrice 가 있어도 stale — KIS 재조회', async () => {
  let calls = 0
  const r = await computeCoreReservedByHoldings(
    {
      updatedAt: freshIso,
      positions: [{ ticker: '005930', qty: 10, avgPrice: 70_000, lastPrice: 71_000, lastPriceAt: staleIso, capitalBucket: 'core' }],
    },
    { getQuote: async () => { calls += 1; return { price: 72_000 } } },
  )
  assert.equal(calls, 1, '종목별 stale 을 못 잡았다 — 17시간 묵은 값으로 상한을 정한다')
  assert.equal(r.coreReservedByHoldings, 720_000)
  assert.equal(r.warnings[0].code, 'CORE_QUOTE_STALE')
})

await check('G-M17b 세 조건이 모두 참이면 KIS 호출 0건', async () => {
  let calls = 0
  const r = await computeCoreReservedByHoldings(
    {
      updatedAt: freshIso,
      positions: [{ ticker: '005930', qty: 10, avgPrice: 70_000, lastPrice: 71_000, lastPriceAt: freshIso, capitalBucket: 'core' }],
    },
    { getQuote: async () => { calls += 1; return { price: 72_000 } } },
  )
  assert.equal(calls, 0)
  assert.equal(r.coreReservedByHoldings, 710_000)
  assert.equal(r.warnings.length, 0)
})

await check('G-M17c lastPriceAt 이 없는 옛 포지션은 stale 로 떨어진다 (마이그레이션 · §2.2)', async () => {
  let calls = 0
  await computeCoreReservedByHoldings(
    {
      updatedAt: freshIso,
      positions: [{ ticker: '005930', qty: 10, avgPrice: 70_000, lastPrice: 71_000, capitalBucket: 'core' }],
    },
    { getQuote: async () => { calls += 1; return { price: 72_000 } } },
  )
  assert.equal(calls, 1, 'lastPriceAt 부재를 신선하다고 봤다')
})

// ---------------------------------------------------------------------------
// apply-plan (spawn) — G-M9~G-M11 · G-M23~G-M27
//
// **STOCK_ROOT 를 임시 디렉터리로 돌린다** — 정상 케이스가 실제 state/plan-<오늘>.json 을
// 저장한다.
// ---------------------------------------------------------------------------
console.log('\n스펙 ③ — apply-plan 트리거 게이트 · 코어 상한 (spawn)')
{
  const applyPlanJs = join(REPO_ROOT_PATH, 'scripts', 'apply-plan.mjs')
  const kstToday = kstParts().isoDate
  const monthKey = kstToday.slice(0, 7)
  const ordinalToday = tradingDayOrdinalInMonth()

  const satCandidate = (over = {}) => ({
    ticker: '000660',
    name: 'SK하이닉스',
    market: 'KOSPI',
    capitalBucket: 'satellite',
    strategyKey: 'rsi2-pullback',
    budgetKRW: 1_000_000,
    conviction: 'MEDIUM',
    riskReward: 2.0,
    entry: { mode: 'LIMIT_ON_DIP', minPrice: 64_400, maxPrice: 70_700, splits: [{ price: 68_600, pctOfBudget: 100 }] },
    stopLoss: { price: 63_000, pct: -8 },
    takeProfit: [{ price: 80_500, pct: 15, sellPctOfPosition: 100 }],
    ...over,
  })

  /** ③ 코어 후보 — `planCoreCandidate` 가 만드는 모양 그대로(익절선 없음 · R:R 없음). */
  const coreCandidate = (over = {}) => ({
    ticker: '005930',
    name: '삼성전자',
    market: 'KOSPI',
    capitalBucket: 'core',
    strategyKey: 'core-monthly-factor',
    factorScore: 0.847,
    factorRank: 3,
    budgetKRW: 1_000_000,
    conviction: 'MEDIUM',
    entry: { mode: 'MARKET_OPEN', minPrice: 66_500, maxPrice: 73_500, splits: [{ price: 70_000, pctOfBudget: 100 }] },
    stopLoss: { price: 64_400, pct: -8 },
    takeProfit: [],
    ...over,
  })

  const capitalPlan = (over = {}) => ({
    baseEquityKRW: 100_000_000,
    corePct: 40,
    satellitePct: 60,
    coreBudgetKRW: 40_000_000,
    satelliteBudgetKRW: 60_000_000,
    regimeMultiplier: 1.0,
    coreExposureCapKRW: 40_000_000,
    regimeSatelliteCapKRW: 60_000_000,
    regimeMaxPositions: 3,
    regimeExposurePct: 100, // ④ §8.3 — 필수 스냅샷. 100 = 상한 없음
    unsetFallback: false,
    coreReservedByHoldings: 0,
    coreNewEntryCapKRW: 40_000_000,
    coreCycleSkipped: false,
    ...over,
  })

  const coreScoring = (over = {}) => ({
    asOfDate: kstToday,
    universe: 'KOSPI100',
    universeSize: 99, // 매매 가능 종목 수 (영숫자 단축코드 제외 · 5회차 신고 4)
    scoredCount: 87, // ← §6.6 B2. universeSize 와 **별 필드**다
    factorSetVersion: 1,
    topN: 10,
    monthKey,
    ...over,
  })

  const draft = (over = {}) => ({
    asOfDate: kstToday,
    regime: 'SIDEWAYS',
    cashKRW: 100_000_000,
    capitalPlan: capitalPlan(),
    warnings: [],
    candidates: [satCandidate()],
    ...over,
  })

  /**
   * §7.3 규칙 2 가 대조하는 팩터 스냅샷. **계획과 정합인 기본값**을 만든다 —
   * 이게 없으면 코어 후보가 담긴 계획은 전부 거부된다(그게 P2 를 닫는 방식이다).
   */
  const snapshotFor = (plan) => ({
    monthKey: plan.coreScoring?.monthKey ?? monthKey,
    // §7.3.2 — 검증 시점에는 **아직 null 이 정상**이다. 소비 표기는 apply-plan 자신이
    // 검증을 통과한 **뒤**에 찍는다(build-plan 이 미리 찍으면 거부 시 되돌아오지 않는다).
    consumedOnDate: null,
    coreScoring: plan.coreScoring ?? coreScoring(),
    weights: {},
    scored: (plan.candidates ?? [])
      .filter((c) => c?.capitalBucket === 'core')
      .map((c, i) => ({ ticker: c.ticker, factorScore: c.factorScore, factorRank: c.factorRank ?? i + 1 })),
    forcedRebalance: plan.capitalPlan?.forcedRebalance === true,
  })

  /** 검증 후 스냅샷 파일을 읽어야 하는 케이스용 — dataRoot 를 지우지 않고 돌려준다. */
  const runApplyKeep = (plan, snapshot = snapshotFor(plan), dataRoot = null) => {
    const root = seedStrategiesFile(dataRoot ?? mkdtempSync(join(tmpdir(), 'apply-consume-')))
    if (snapshot) {
      mkdirSync(join(root, 'cache', 'factors'), { recursive: true })
      writeFileSync(join(root, 'cache', 'factors', 'latest.json'), JSON.stringify(snapshot))
    }
    const draftPath = join(root, 'draft.json')
    writeFileSync(draftPath, JSON.stringify(plan))
    const r = spawnSync(process.execPath, [applyPlanJs, draftPath, '--no-price-check', '--no-cash-check'], {
      env: { ...process.env, STOCK_ROOT: root },
      encoding: 'utf8',
      timeout: 30_000,
    })
    const snapPath = join(root, 'cache', 'factors', 'latest.json')
    return {
      code: r.status,
      out: `${r.stdout ?? ''}${r.stderr ?? ''}`,
      root,
      consumedOnDate: existsSync(snapPath) ? JSON.parse(readFileSync(snapPath, 'utf8')).consumedOnDate ?? null : undefined,
      planSaved: existsSync(join(root, 'state', `plan-${kstToday}.json`)),
    }
  }

  const runApply = (plan, snapshot = snapshotFor(plan)) => {
    const dataRoot = seedStrategiesFile(mkdtempSync(join(tmpdir(), 'apply-monthly-')))
    if (snapshot) {
      mkdirSync(join(dataRoot, 'cache', 'factors'), { recursive: true })
      writeFileSync(join(dataRoot, 'cache', 'factors', 'latest.json'), JSON.stringify(snapshot))
    }
    const draftPath = join(dataRoot, 'draft.json')
    writeFileSync(draftPath, JSON.stringify(plan))
    try {
      const r = spawnSync(process.execPath, [applyPlanJs, draftPath, '--no-price-check', '--no-cash-check'], {
        env: { ...process.env, STOCK_ROOT: dataRoot },
        encoding: 'utf8',
        timeout: 30_000,
      })
      return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }
    } finally {
      rmSync(dataRoot, { recursive: true, force: true })
    }
  }

  /** 트리거일이 아닌 날에도 코어 후보를 합법으로 만드는 조합 (강제 리밸런싱). */
  const forcedCorePlan = (over = {}, cpOver = {}) =>
    draft({
      capitalPlan: capitalPlan({ forcedRebalance: true, ...cpOver }),
      coreScoring: coreScoring(),
      warnings: [
        { code: 'CORE_FORCED_REBALANCE', severity: 'info', message: '강제 리밸런싱 소비', at: new Date().toISOString() },
      ],
      candidates: [coreCandidate()],
      ...over,
    })

  check('③ 코어 후보(익절선 없음)가 담긴 정상 계획은 통과한다 — 검증이 과하게 막지 않는다', () => {
    const r = runApply(forcedCorePlan())
    assert.equal(r.code, 0, `exit 0 이어야 한다: ${r.out}`)
  })

  check('G-M9 재시도 창(1~5번째 거래일) 밖의 코어 후보는 거부된다 (§7.3 규칙 1 · 5회차 개정)', () => {
    // ⚠️ apply-plan 은 `asOfDate === 오늘(KST)` 을 강제하므로 ordinal 을 주입할 수 없다 —
    //    오늘의 실제 ordinal 로 갈라 검사한다. 경계 자체는 G-M38 이 순수 함수로 잠근다.
    const r = runApply(draft({ coreScoring: coreScoring(), candidates: [coreCandidate()] }))
    if (ordinalToday >= 1 && ordinalToday <= 5) {
      assert.equal(r.code, 0, `재시도 창 안(${ordinalToday}번째)인데 거부됐다: ${r.out}`)
    } else {
      assert.notEqual(r.code, 0, `거부해야 한다(${ordinalToday}번째): ${r.out}`)
      assert.match(r.out, /재시도 창/)
    }
  })

  check('G-M10 forcedRebalance=true 면 트리거일이 아니어도 통과한다 (§7.4)', () => {
    const r = runApply(forcedCorePlan())
    assert.equal(r.code, 0, `exit 0 이어야 한다: ${r.out}`)
  })

  check('G-M10b forcedRebalance ↔ CORE_FORCED_REBALANCE 양방향 정합', () => {
    // 플래그만 있고 근거 warning 이 없다
    const a = runApply(forcedCorePlan({ warnings: [] }))
    assert.notEqual(a.code, 0, `거부해야 한다: ${a.out}`)
    assert.match(a.out, /CORE_FORCED_REBALANCE 가 정확히 1건/)
    // warning 만 있고 플래그가 없다
    const b = runApply(
      draft({
        warnings: [{ code: 'CORE_FORCED_REBALANCE', severity: 'info', message: 'x', at: new Date().toISOString() }],
      }),
    )
    assert.notEqual(b.code, 0, `거부해야 한다: ${b.out}`)
    assert.match(b.out, /양방향 정합 위반/)
  })

  check('G-M10c 강제 리밸런싱 + 마스터 실패 warning 이 공존해도 통과한다 (C7)', () => {
    const r = runApply(
      forcedCorePlan({
        candidates: [satCandidate()], // §5.5 (b) — 신규 코어 편성 없음
        coreScoring: undefined,
        warnings: [
          { code: 'CORE_FORCED_REBALANCE', severity: 'info', message: '강제 리밸런싱 소비', at: new Date().toISOString() },
          { code: 'CORE_MASTER_STALE', severity: 'block', message: '유니버스 조달 실패', at: new Date().toISOString() },
        ],
      }),
    )
    assert.equal(r.code, 0, `exit 0 이어야 한다: ${r.out}`)
  })

  check('G-M11 · G-M27 warnings 화이트리스트가 정확히 7종이다 (③ §4.3 · 세 곳 정합)', () => {
    const src = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'apply-plan.mjs'), 'utf8')
    const block = src.slice(src.indexOf('const VALID_WARNING_CODES'), src.indexOf('const VALID_SEVERITIES'))
    const codes = [...block.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]).sort()
    assert.deepEqual(codes, [
      'CORE_CYCLE_SKIPPED',
      'CORE_FACTOR_STALE',
      'CORE_FORCED_REBALANCE',
      'CORE_MASTER_STALE',
      'CORE_NEW_ENTRY_BLOCKED',
      'CORE_QUOTE_STALE',
      'SETTINGS_UNSET',
    ])
    // 프롬프트(LLM 경로)와 문자 단위로 같아야 한다 — 한 곳만 고치면 계획이 거부된다.
    const prompt = readFileSync(join(REPO_ROOT_PATH, '.claude', 'agents', 'trade-strategist.md'), 'utf8')
    for (const c of codes) assert.match(prompt, new RegExp(`\`${c}\``), `프롬프트에 ${c} 가 없다`)
    // 8번째 code 는 거부
    const r = runApply(
      draft({ warnings: [{ code: 'CORE_SOMETHING_NEW', severity: 'warn', message: 'x', at: new Date().toISOString() }] }),
    )
    assert.notEqual(r.code, 0, `거부해야 한다: ${r.out}`)
    assert.match(r.out, /화이트리스트 밖/)
  })

  check('G-M23 CORE_MASTER_STALE 이 block 이어도 계획은 통과한다 (알림 축 · C6)', () => {
    const r = runApply(
      draft({
        warnings: [{ code: 'CORE_MASTER_STALE', severity: 'block', message: '유니버스 조달 실패', at: new Date().toISOString() }],
      }),
    )
    assert.equal(r.code, 0, `새틀라이트 편성까지 잃으면 안 된다: ${r.out}`)
  })

  check('G-M24 코어 예산 합계가 coreNewEntryCapKRW 를 넘으면 거부한다 (⚠️ money · §7.3.1)', () => {
    // 기보유 코어 300만 · 상한 400만 → 신규 여유는 100만뿐인데 후보가 200만을 요구한다.
    const r = runApply(
      forcedCorePlan(
        { candidates: [coreCandidate({ budgetKRW: 2_000_000 })] },
        { coreExposureCapKRW: 4_000_000, coreReservedByHoldings: 3_000_000, coreNewEntryCapKRW: 1_000_000, coreBudgetKRW: 4_000_000, corePct: 4, satellitePct: 60 },
      ),
    )
    assert.notEqual(r.code, 0, `이중 계상을 통과시켰다 — 코어 노출 상한이 무력화된다: ${r.out}`)
    assert.match(r.out, /신규 코어 상한/, `검증 기준이 coreNewEntryCapKRW 가 아니다: ${r.out}`)
  })

  check('G-M24b 여유 안쪽이면 통과한다 (경계에서 정상 계획을 막지 않는다)', () => {
    const r = runApply(
      forcedCorePlan(
        { candidates: [coreCandidate({ budgetKRW: 1_000_000 })] },
        { coreExposureCapKRW: 4_000_000, coreReservedByHoldings: 3_000_000, coreNewEntryCapKRW: 1_000_000, coreBudgetKRW: 4_000_000, corePct: 4, satellitePct: 60 },
      ),
    )
    assert.equal(r.code, 0, `exit 0 이어야 한다: ${r.out}`)
  })

  check('G-M25 coreNewEntryCapKRW 가 없으면 예산 합계를 검증할 수 없다 → 거부 (fail-open 방지)', () => {
    const cp = capitalPlan({ forcedRebalance: true })
    delete cp.coreNewEntryCapKRW
    const r = runApply(
      draft({
        capitalPlan: cp,
        coreScoring: coreScoring(),
        warnings: [{ code: 'CORE_FORCED_REBALANCE', severity: 'info', message: 'x', at: new Date().toISOString() }],
        candidates: [coreCandidate()],
      }),
    )
    assert.notEqual(r.code, 0, `거부해야 한다: ${r.out}`)
    // ★ `coreSum > NaN` 은 항상 false 다 — caps 유한성 배열에 이 필드가 있어야 잡힌다.
    assert.match(r.out, /예산 상한 필드가 없어/, `caps 배열에 coreNewEntryCapKRW 가 빠졌다: ${r.out}`)
  })

  check('G-M26 경계 3종에서 정상 계획을 거부하지 않는다 (§7.3.1 표)', () => {
    // (a) coreCycleSkipped=true · 코어 0건
    const a = runApply(
      draft({
        capitalPlan: capitalPlan({ coreCycleSkipped: true, coreReservedByHoldings: null, coreNewEntryCapKRW: 0 }),
        warnings: [
          { code: 'CORE_CYCLE_SKIPPED', severity: 'block', message: 'x', tickers: ['005930'], at: new Date().toISOString() },
        ],
      }),
    )
    assert.equal(a.code, 0, `(a) exit 0 이어야 한다: ${a.out}`)
    // (b) unsetFallback=true · 코어 0건
    const b = runApply(draft({ capitalPlan: unsetCapitalPlan(100_000_000, 3) }))
    assert.equal(b.code, 0, `(b) exit 0 이어야 한다: ${b.out}`)
    // (c) CORE_NEW_ENTRY_BLOCKED (여유 0) · 코어 0건
    const c = runApply(
      draft({
        capitalPlan: capitalPlan({ coreReservedByHoldings: 40_000_000, coreNewEntryCapKRW: 0 }),
        warnings: [{ code: 'CORE_NEW_ENTRY_BLOCKED', severity: 'warn', message: 'x', at: new Date().toISOString() }],
      }),
    )
    assert.equal(c.code, 0, `(c) exit 0 이어야 한다: ${c.out}`)
  })

  check('G-M26b 코어 후보가 있으면 coreScoring 이 필수이고 monthKey·factorRank 가 검증된다', () => {
    const noScoring = runApply(forcedCorePlan({ coreScoring: undefined }))
    assert.notEqual(noScoring.code, 0)
    assert.match(noScoring.out, /coreScoring/)
    const badMonth = runApply(forcedCorePlan({ coreScoring: coreScoring({ monthKey: '2020-01' }) }))
    assert.notEqual(badMonth.code, 0)
    assert.match(badMonth.out, /이번 달/)
    const badRank = runApply(forcedCorePlan({ candidates: [coreCandidate({ factorRank: 99 })] }))
    assert.notEqual(badRank.code, 0)
    assert.match(badRank.out, /factorRank/)
  })

  check('③ 코어가 아닌 후보의 빈 takeProfit 은 그대로 거부된다 (완화는 코어에만)', () => {
    const r = runApply(draft({ candidates: [satCandidate({ takeProfit: [] })] }))
    assert.notEqual(r.code, 0, `거부해야 한다: ${r.out}`)
    assert.match(r.out, /takeProfit/)
    // 배열 자체의 누락은 코어도 거부한다 — "폭이 없다" 와 "안 채웠다" 는 다르다
    const m = runApply(forcedCorePlan({ candidates: [coreCandidate({ takeProfit: undefined })] }))
    assert.notEqual(m.code, 0, `거부해야 한다: ${m.out}`)
  })

  check('G-M16 DOWNTREND 는 트리거일이라도 코어 후보를 담을 수 없다 (운영규칙 3 · 3중 게이트)', () => {
    const r = runApply(forcedCorePlan({ regime: 'DOWNTREND' }))
    assert.notEqual(r.code, 0, `거부해야 한다: ${r.out}`)
    assert.match(r.out, /DOWNTREND/)
  })

  // -------------------------------------------------------------------------
  // G-M37 스냅샷 대조 (§7.3 규칙 2 · 5회차 B6) — **P2 를 함께 닫는 축이다.**
  //
  // 형식 검사만 있던 4회차 게이트는 LLM 이 `capitalBucket:'core'` 와 `coreScoring` 을
  // 지어내면 통과시켰다(코어는 takeProfit·riskReward 를 면제받으므로 이득이 크다).
  // 스냅샷은 장후 편성만 쓰는 파일이라 LLM 이 만들 수 없다.
  // -------------------------------------------------------------------------
  check('G-M37 팩터 스냅샷과 대조하지 못하는 코어 후보는 거부된다 (§7.3 규칙 2 · P2)', () => {
    const base = forcedCorePlan()

    // (0) 스냅샷 자체가 없다 — 읽기 실패는 거부다(fail-closed).
    const none = runApply(base, null)
    assert.notEqual(none.code, 0, `스냅샷 없이 통과했다: ${none.out}`)
    assert.match(none.out, /팩터 스냅샷/)

    // (a) 스냅샷에 없는 티커를 코어로 담았다 (LLM 이 임의 종목에 core 를 붙인 경우).
    const alien = runApply(base, { ...snapshotFor(base), scored: [{ ticker: '000660', factorScore: 0.9, factorRank: 1 }] })
    assert.notEqual(alien.code, 0, `스냅샷 밖 종목이 통과했다: ${alien.out}`)
    assert.match(alien.out, /스냅샷에 없는 종목/)

    // (b) consumedOnDate 가 **null 도 asOfDate 도 아니면** 거부한다 (§7.3.2 로 완화된 규칙 2).
    //     null 은 정상이다 — 소비 표기는 apply-plan 자신이 검증 **뒤**에 찍는다.
    const old = runApply(base, { ...snapshotFor(base), consumedOnDate: '2026-01-02' })
    assert.notEqual(old.code, 0, `어제 이전 소비 스냅샷 재사용이 통과했다: ${old.out}`)
    assert.match(old.out, /이미 2026-01-02 에 소비/)
    const sameDay = runApply(base, { ...snapshotFor(base), consumedOnDate: kstToday })
    assert.equal(sameDay.code, 0, `같은 날 재실행(멱등)이 거부됐다: ${sameDay.out}`)

    // (c) monthKey 3자 불일치.
    const wrongMonth = runApply(base, { ...snapshotFor(base), monthKey: '1999-01' })
    assert.notEqual(wrongMonth.code, 0, `monthKey 불일치가 통과했다: ${wrongMonth.out}`)
    assert.match(wrongMonth.out, /3자 불일치/)

    // (d) 정상 대조 → 통과. (ordinal 은 forcedRebalance 로 우회한다 — apply-plan 이
    //     asOfDate=오늘을 강제해 ordinal 을 주입할 수 없기 때문이다. 규칙 1 은 G-M38.)
    assert.equal(runApply(base).code, 0, '정상 대조인데 거부됐다')
  })

  check('G-M45 apply-plan 이 거부하면 소비 표기가 남지 않는다 (§7.3.2 · ⚠️ 소비 되돌림 창)', () => {
    // 코어와 **무관한 사유**로 거부시킨다 — 새틀라이트 후보의 손절가가 진입가 위(§4.2 위반).
    // 환경류 거부(장전 갭·시세 실패·현금 부족)가 정상 운영에서 나는 것과 같은 자리다.
    const bad = forcedCorePlan({
      candidates: [coreCandidate(), satCandidate({ stopLoss: { price: 99_000, pct: -8 } })],
    })
    const rejected = runApplyKeep(bad)
    try {
      assert.notEqual(rejected.code, 0, `거부돼야 한다: ${rejected.out}`)
      assert.equal(rejected.planSaved, false, '거부됐는데 계획이 저장됐다')
      assert.equal(
        rejected.consumedOnDate,
        null,
        `거부된 계획이 소비를 찍었다 — 그 달 코어가 조용히 빠진다(§7.2.B (c) 는 warning 이 없다): ${rejected.out}`,
      )
      // 사유를 고친 같은 계획을 같은 스냅샷으로 다시 넣으면 통과한다(정상 복구 경로).
      const retry = runApplyKeep(forcedCorePlan(), undefined, rejected.root)
      assert.equal(retry.code, 0, `재실행이 통과해야 한다: ${retry.out}`)
      assert.equal(retry.consumedOnDate, kstToday, '재실행 성공인데 소비가 안 찍혔다')
    } finally {
      rmSync(rejected.root, { recursive: true, force: true })
    }
  })

  check('G-M46 성공 시에만 · 코어가 담겼을 때만 소비를 찍는다 (§7.3.2 규칙 3·4)', () => {
    const ok = runApplyKeep(forcedCorePlan())
    try {
      assert.equal(ok.code, 0, ok.out)
      assert.equal(ok.consumedOnDate, kstToday, `성공 계획이 소비를 안 찍었다: ${ok.out}`)
      assert.equal(ok.planSaved, true)
    } finally {
      rmSync(ok.root, { recursive: true, force: true })
    }

    // 코어 0건 계획은 찍지 않는다 — 찍으면 §7.5 재시도 시나리오가 전부 깨진다.
    const satOnly = runApplyKeep(draft(), snapshotFor(forcedCorePlan()))
    try {
      assert.equal(satOnly.code, 0, satOnly.out)
      assert.equal(satOnly.consumedOnDate, null, '코어 0건인데 소비를 찍었다 — 그 달 코어를 못 산다')
    } finally {
      rmSync(satOnly.root, { recursive: true, force: true })
    }
  })

  check('G-M37b scoredCount 가 없으면 거부된다 (§6.6 B2 — universeSize 와 별 필드)', () => {
    const plan = forcedCorePlan({ coreScoring: coreScoring({ scoredCount: undefined }) })
    const r = runApply(plan)
    assert.notEqual(r.code, 0, `scoredCount 없이 통과했다: ${r.out}`)
    assert.match(r.out, /scoredCount/)
  })

  check('G-Z3 ★★ apply-plan 은 시딩하지 않는다 — 마지막 게이트가 자기 검증 대상을 만들면 안 된다', () => {
    // Z-2 를 "apply-plan 에 ensureLocalSeed 를 넣어" 닫는 미래 수정을 차단한다. 넣으면 §8.2 FK 가
    // 자기가 방금 만든 상수를 참조하게 되고, G-N8b 가 잠근 fail-closed 계약이 통째로 무너진다.
    const noCore = { ...SEED_STRATEGIES }
    delete noCore['core-monthly-factor']
    const root = seedStrategiesFile(mkdtempSync(join(tmpdir(), 'apply-z3-')), noCore)
    try {
      const plan = forcedCorePlan()
      mkdirSync(join(root, 'cache', 'factors'), { recursive: true })
      writeFileSync(join(root, 'cache', 'factors', 'latest.json'), JSON.stringify(snapshotFor(plan)))
      const draftPath = join(root, 'draft.json')
      writeFileSync(draftPath, JSON.stringify(plan))
      const r = spawnSync(process.execPath, [applyPlanJs, draftPath, '--no-price-check', '--no-cash-check'], {
        env: { ...process.env, STOCK_ROOT: root },
        encoding: 'utf8',
        timeout: 30_000,
      })
      const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
      assert.notEqual(r.status, 0, `core-monthly-factor 가 없는데 코어 계획이 통과했다: ${out}`)
      assert.match(out, /strategies 에 없음: core-monthly-factor/)
      assert.equal(existsSync(join(root, 'state', `plan-${kstToday}.json`)), false, '거부했는데 저장됐다')
      const after = JSON.parse(readFileSync(join(root, 'state', 'strategies.json'), 'utf8')).strategies
      assert.equal(after['core-monthly-factor'], undefined, 'apply-plan 이 자기 검증 대상을 만들어 냈다')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
}

// ---------------------------------------------------------------------------
// G-M12 · G-M13 아카이빙 · G-M20~G-M22 build-plan pid lock (spawn)
// ---------------------------------------------------------------------------
console.log('\n스펙 ③ — 아카이빙 · build-plan pid lock')


/** `core-monthly.mjs` 를 별 프로세스에서 돌린다 — `paths.mjs` 가 루트를 한 번만 계산하기 때문이다. */
const runCoreMonthly = (dataRoot, expr) => {
  const runner = join(dataRoot, 'run.mjs')
  const modUrl = pathToFileURL(join(REPO_ROOT_PATH, 'scripts', 'core-monthly.mjs')).href
  writeFileSync(runner, `import { archiveMonthly } from ${JSON.stringify(modUrl)}
console.log('RESULT', ${expr})
`)
  const r = spawnSync(process.execPath, [runner], {
    env: { ...process.env, STOCK_ROOT: dataRoot },
    encoding: 'utf8',
    timeout: 30_000,
  })
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }
}

check('G-M12 아카이빙은 원자적으로 쓰고 .tmp 를 남기지 않는다 (§10)', () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'archive-monthly-'))
  try {
    mkdirSync(join(dataRoot, 'cache', 'master'), { recursive: true })
    mkdirSync(join(dataRoot, 'cache', 'fundamentals-raw'), { recursive: true })
    writeFileSync(join(dataRoot, 'cache', 'master', 'kospi_code.mst.zip'), 'ZIPDATA')
    writeFileSync(join(dataRoot, 'cache', 'fundamentals-raw', '005930.json'), '{"ticker":"005930"}')
    // `paths.mjs` 는 프로세스 수명 동안 루트를 한 번만 계산한다 — 별 프로세스로 돌린다.
    const r = runCoreMonthly(dataRoot, "archiveMonthly({ monthKey: '2026-08', factors: { monthKey: '2026-08' }, universeTickers: ['005930'] })")
    assert.equal(r.status, 0, `아카이빙 실패: ${r.out}`)
    assert.match(r.out, /RESULT null/, `사유가 남았다: ${r.out}`)
    assert.ok(existsSync(join(dataRoot, 'archive', 'master', '2026-08.mst.zip')))
    assert.ok(existsSync(join(dataRoot, 'archive', 'factors', '2026-08.json')))
    assert.ok(existsSync(join(dataRoot, 'archive', 'fundamentals-raw', '2026-08', '005930.json')))
    for (const d of ['master', 'factors']) {
      assert.equal(readdirSync(join(dataRoot, 'archive', d)).filter((f) => f.endsWith('.tmp')).length, 0, '.tmp 가 남았다')
    }
  } finally {
    rmSync(dataRoot, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// G-M30 · G-M31 채점 커버리지 fail-closed (§6.6 · B2 · ⚠️ money)
//
// 잠그는 것: **증거 위조를 막는다.** 전에는 `universeSize: 99` 를 기록하면서 실제로는
// 3종목만 채점했고, percentile 이 0/0.5/1 이 되어 그 3건이 전부 상위 N 으로 실매수됐다.
// 커버리지가 임계 아래면 코어 0건 · 스냅샷 미갱신 · 아카이브 미생성이어야 한다.
// ---------------------------------------------------------------------------
{
  /** K100=100 · K50=50 을 만족하는 마스터 텍스트. `alnum` 개는 매매 불가 영숫자 단축코드. */
  const masterText = (alnum = 0) => {
    const rows = []
    for (let i = 0; i < 100; i++) {
      const t = i < alnum ? `01${String(i).padStart(2, '0')}Z0` : String(100000 + i)
      rows.push(mstRow(t, `NAME${i}`, { k100: 'Y', k50: i < 50 ? 'Y' : 'N' }))
    }
    return rows.join('\n')
  }
  const numericTickers = (alnum = 0) =>
    Array.from({ length: 100 - alnum }, (_, i) => String(100000 + alnum + i))

  /** 단계 A 를 별 프로세스에서 돌린다 (`paths.mjs` 가 루트를 한 번만 계산한다). */
  const runRefresh = ({ alnum = 0, goodCount = 100, seedSnapshot = null }) => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'core-coverage-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
    writeFileSync(join(dataRoot, 'master.mst'), masterText(alnum), 'latin1')
    if (seedSnapshot) {
      mkdirSync(join(dataRoot, 'cache', 'factors'), { recursive: true })
      writeFileSync(join(dataRoot, 'cache', 'factors', 'latest.json'), JSON.stringify(seedSnapshot))
    }
    const runner = join(dataRoot, 'run.mjs')
    const modUrl = pathToFileURL(join(REPO_ROOT_PATH, 'scripts', 'core-monthly.mjs')).href
    writeFileSync(
      runner,
      `import { readFileSync } from 'node:fs'\n` +
        `import { join } from 'node:path'\n` +
        `import { maybeMonthlyCoreRefresh } from ${JSON.stringify(modUrl)}\n` +
        `const mst = readFileSync(join(process.env.STOCK_ROOT, 'master.mst'))\n` +
        `const zip = Buffer.alloc(30 + mst.length)\n` +
        `zip.writeUInt32LE(0x04034b50, 0); zip.writeUInt16LE(0, 8); zip.writeUInt32LE(mst.length, 18)\n` +
        `mst.copy(zip, 30)\n` +
        `const good = new Set(JSON.parse(process.env.GOOD_TICKERS))\n` +
        `const D = Array.from({ length: 70 }, (_, i) => ({ date: '2026' + String(10000 + i), close: 100 + i }))\n` +
        `const r = await maybeMonthlyCoreRefresh({\n` +
        `  now: new Date('2026-07-31T18:00:00+09:00'),\n` +
        `  fetchImpl: async () => ({ ok: true, headers: { get: () => null },\n` +
        `    arrayBuffer: async () => zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.length) }),\n` +
        `  fundamentalsOf: async (t) => good.has(t)\n` +
        `    ? { valuation: { per: 10 }, profitability: { roe: 12, revenueGrowthPct: 5 }, stability: { debtRatioPct: 40 } }\n` +
        `    : { incomplete: true },\n` +
        `  candlesOf: () => ({ periods: { D } }),\n` +
        `})\n` +
        `console.log('RESULT ' + JSON.stringify({ due: r.due, ok: r.ok, top: r.top.length, monthKey: r.monthKey,\n` +
        `  scoredCount: r.coreScoring?.scoredCount ?? null, universeSize: r.coreScoring?.universeSize ?? null,\n` +
        `  warnings: r.warnings.map((w) => ({ code: w.code, severity: w.severity, message: w.message })) }))\n`,
    )
    try {
      const r = spawnSync(process.execPath, [runner], {
        env: {
          ...process.env,
          STOCK_ROOT: dataRoot,
          GOOD_TICKERS: JSON.stringify(numericTickers(alnum).slice(0, goodCount)),
        },
        encoding: 'utf8',
        timeout: 60_000,
      })
      const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
      const m = out.match(/RESULT (.*)/)
      return {
        status: r.status,
        out,
        result: m ? JSON.parse(m[1]) : null,
        snapshotExists: existsSync(join(dataRoot, 'cache', 'factors', 'latest.json')),
        snapshot: existsSync(join(dataRoot, 'cache', 'factors', 'latest.json'))
          ? JSON.parse(readFileSync(join(dataRoot, 'cache', 'factors', 'latest.json'), 'utf8'))
          : null,
        archiveExists: existsSync(join(dataRoot, 'archive', 'factors', '2026-08.json')),
      }
    } finally {
      rmSync(dataRoot, { recursive: true, force: true })
    }
  }

  check('G-M30 채점 커버리지 미달이면 코어 0건 · 스냅샷 미갱신 · 아카이브 미생성 (⚠️ money)', () => {
    const prev = { monthKey: '2026-07', coreScoring: { monthKey: '2026-07' }, scored: [], consumedOnDate: null }
    const r = runRefresh({ goodCount: 3, seedSnapshot: prev })
    assert.equal(r.status, 0, r.out)
    assert.equal(r.result.due, true, '7/31 장후는 8월 편성 발동일이다')
    assert.equal(r.result.ok, false, `커버리지 3/100 인데 편성됐다: ${r.out}`)
    assert.equal(r.result.top, 0, '근거 없는 3종목이 상위 N 으로 나갔다')
    const w = r.result.warnings.filter((x) => x.code === 'CORE_FACTOR_STALE')
    assert.equal(w.length, 1, `CORE_FACTOR_STALE 1건이어야 한다: ${JSON.stringify(r.result.warnings)}`)
    assert.equal(w[0].severity, 'block', '알림·배너가 뜨지 않는다')
    assert.match(w[0].message, /3\/100/, `메시지에 숫자가 없다: ${w[0].message}`)
    assert.equal(r.snapshot.monthKey, '2026-07', '부실한 달의 스냅샷이 이전 것을 덮었다')
    assert.equal(r.archiveExists, false, '부실한 달을 아카이브했다 — 백테스트가 사실로 읽는다')
  })

  check('G-M31 커버리지 경계 — 70/100 통과 · 69/100 거부 · 29/30 거부 (§6.6)', () => {
    const pass = runRefresh({ goodCount: 70 })
    assert.equal(pass.result.ok, true, `70/100(0.70)은 통과해야 한다: ${pass.out}`)
    assert.equal(pass.result.scoredCount, 70)
    assert.equal(pass.result.universeSize, 100)
    assert.equal(pass.result.monthKey, '2026-08', '장후 편성의 monthKey 는 다음 거래일 기준이다')
    assert.equal(pass.snapshot.consumedOnDate, null, '장후 편성은 미소비 상태로 저장한다')
    assert.equal(pass.snapshot.coreScoring.asOfDate, '2026-07-31', 'asOfDate 는 실행일이다')
    assert.equal(pass.archiveExists, true)

    const fail = runRefresh({ goodCount: 69 })
    assert.equal(fail.result.ok, false, `69/100(0.69)은 거부해야 한다: ${fail.out}`)

    // 절대 하한 — 유니버스가 작아지면 비율만으로는 무의미하다(TOP_N=10 이 집합의 1/3 초과).
    const small = runRefresh({ alnum: 70, goodCount: 29 })
    assert.equal(small.result.ok, false, `29종목(유니버스 30)은 거부해야 한다: ${small.out}`)
    assert.match(
      small.result.warnings.find((w) => w.code === 'CORE_FACTOR_STALE').message,
      /29\/30/,
      '영숫자 단축코드가 유니버스에서 빠지지 않았다',
    )
  })

  check('③ 단계 B — 스냅샷 소비 3분기 · CORE_FACTOR_STALE 격상 (§7.2.B · §4.3)', () => {
    const runLoad = (snapshot, nowIso) => {
      const dataRoot = mkdtempSync(join(tmpdir(), 'core-stageb-'))
      mkdirSync(join(dataRoot, 'cache', 'factors'), { recursive: true })
      if (snapshot) writeFileSync(join(dataRoot, 'cache', 'factors', 'latest.json'), JSON.stringify(snapshot))
      const runner = join(dataRoot, 'run.mjs')
      const modUrl = pathToFileURL(join(REPO_ROOT_PATH, 'scripts', 'core-monthly.mjs')).href
      writeFileSync(
        runner,
        `import { loadCoreSnapshot } from ${JSON.stringify(modUrl)}\n` +
          `const r = loadCoreSnapshot({ now: new Date(${JSON.stringify(nowIso)}) })\n` +
          `console.log('RESULT ' + JSON.stringify({ top: r.top.length, forced: r.forcedRebalance,\n` +
          `  warnings: r.warnings.map((w) => ({ code: w.code, severity: w.severity })) }))\n`,
      )
      try {
        const r = spawnSync(process.execPath, [runner], {
          env: { ...process.env, STOCK_ROOT: dataRoot },
          encoding: 'utf8',
          timeout: 30_000,
        })
        const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
        const m = out.match(/RESULT (.*)/)
        return {
          out,
          result: m ? JSON.parse(m[1]) : null,
          saved: JSON.parse(readFileSync(join(dataRoot, 'cache', 'factors', 'latest.json'), 'utf8')),
        }
      } finally {
        rmSync(dataRoot, { recursive: true, force: true })
      }
    }
    const snap = (over = {}) => ({
      monthKey: '2026-08',
      coreScoring: { monthKey: '2026-08', universeSize: 99, scoredCount: 87, topN: 10 },
      scored: [{ ticker: '005930', factorScore: 0.9, factorRank: 1 }],
      forcedRebalance: false,
      consumedOnDate: null,
      ...over,
    })

    // (a) 달 불일치 · 재시도 창 안(8/3 = 1번째) → warn. 창 밖(8/10 = 6번째) → block.
    const inWindow = runLoad(snap({ monthKey: '2026-07' }), '2026-08-03T08:30:00+09:00')
    assert.equal(inWindow.result.top, 0)
    assert.deepEqual(inWindow.result.warnings, [{ code: 'CORE_FACTOR_STALE', severity: 'warn' }])
    const outWindow = runLoad(snap({ monthKey: '2026-07' }), '2026-08-10T08:30:00+09:00')
    assert.deepEqual(
      outWindow.result.warnings,
      [{ code: 'CORE_FACTOR_STALE', severity: 'block' }],
      '재시도 창을 넘겼는데 warn 이면 그 달을 코어 없이 보내는 사실이 알림·배너에 안 뜬다',
    )

    // (b) 미소비 → 편성. 같은 날 재실행도 같은 결과(멱등).
    const fresh = runLoad(snap(), '2026-08-03T08:30:00+09:00')
    assert.equal(fresh.result.top, 1)
    assert.deepEqual(fresh.result.warnings, [])
    // §7.3.2 — 단계 B 는 **읽기만** 한다. 소비 표기는 apply-plan 이 승인 뒤에 찍는다
    // (여기서 찍으면 apply-plan 이 거부했을 때 되돌아오지 않는다).
    assert.equal(fresh.saved.consumedOnDate, null, 'build-plan 경로가 소비를 찍었다 — 거부되면 되돌아오지 않는다')
    const same = runLoad(snap({ consumedOnDate: '2026-08-03' }), '2026-08-03T15:00:00+09:00')
    assert.equal(same.result.top, 1, '같은 날 재실행에서 코어가 빠지면 두 번째 계획이 첫 계획과 달라진다')

    // (c) 월중 정상 — 이미 소비했다. 코어 0건 · **warning 없음**(조용해야 한다).
    const midMonth = runLoad(snap({ consumedOnDate: '2026-08-03' }), '2026-08-04T08:30:00+09:00')
    assert.equal(midMonth.result.top, 0)
    assert.deepEqual(midMonth.result.warnings, [], '월중 정상 경로가 매일 경고를 낸다')

    // ⚠️ **재시도 창은 일치 경로에도 적용된다** (§7.2.B 3-(b) · 리뷰 2회차 차단).
    //   1~5거래일이 DOWNTREND 면 consumedOnDate 가 안 찍힌다 — 국면이 6번째 거래일 이후
    //   풀린 날 코어를 담으면 apply-plan 규칙 1(ordinal > 5)이 **계획 전체를 거부**해
    //   그날 새틀라이트 편성까지 잃는다.
    const boundary = runLoad(snap(), '2026-08-07T08:30:00+09:00') // ordinal 5 — 창 안
    assert.equal(boundary.result.top, 1, `ordinal 5 는 아직 편성 가능하다: ${boundary.out}`)
    const late = runLoad(snap(), '2026-08-10T08:30:00+09:00') // ordinal 6 — 창 밖
    assert.equal(late.result.top, 0, `창 밖(ordinal 6)인데 코어를 담았다 — 계획이 통째로 거부된다: ${late.out}`)
    assert.deepEqual(
      late.result.warnings,
      [{ code: 'CORE_FACTOR_STALE', severity: 'block' }],
      '그 달 코어가 확정 실패했는데 조용하다 — 코어 예산이 한 달 내내 노는 것을 아무도 모른다(§4.3 ㈏)',
    )
    assert.equal(late.saved.consumedOnDate, null, '편성하지 않았는데 소비 처리했다')

    // 강제 리밸런싱 스냅샷은 CORE_FORCED_REBALANCE(info) 를 계획에 싣는다(양방향 정합).
    const forced = runLoad(snap({ forcedRebalance: true }), '2026-08-03T08:30:00+09:00')
    assert.equal(forced.result.forced, true)
    assert.deepEqual(forced.result.warnings, [{ code: 'CORE_FORCED_REBALANCE', severity: 'info' }])
  })

  check('G-M39 강제 리밸런싱 요청의 나이 상한 7일 (§7.4-4 · P4)', () => {
    const runConsume = (req) => {
      const dataRoot = mkdtempSync(join(tmpdir(), 'core-rebalance-'))
      mkdirSync(join(dataRoot, 'state'), { recursive: true })
      const file = join(dataRoot, 'state', 'rebalance-request.json')
      writeFileSync(file, JSON.stringify(req))
      const runner = join(dataRoot, 'run.mjs')
      const modUrl = pathToFileURL(join(REPO_ROOT_PATH, 'scripts', 'core-monthly.mjs')).href
      writeFileSync(
        runner,
        `import { consumeRebalanceRequest } from ${JSON.stringify(modUrl)}\n` +
          `console.log('RESULT ' + consumeRebalanceRequest())\n`,
      )
      try {
        const r = spawnSync(process.execPath, [runner], {
          env: { ...process.env, STOCK_ROOT: dataRoot },
          encoding: 'utf8',
          timeout: 30_000,
        })
        return { out: `${r.stdout ?? ''}${r.stderr ?? ''}`, fileLeft: existsSync(file) }
      } finally {
        rmSync(dataRoot, { recursive: true, force: true })
      }
    }
    const iso = (daysAgo) => new Date(Date.now() - daysAgo * 86_400_000).toISOString()

    const fresh = runConsume({ triggerNextBuildPlan: true, requestedAt: iso(1), requestedBy: 'user' })
    assert.match(fresh.out, /RESULT true/, `1일 전 요청은 소비돼야 한다: ${fresh.out}`)
    assert.equal(fresh.fileLeft, false, '소비 후에도 파일이 남았다 — 다음 실행이 재소비한다')

    // 3주 전 요청이 예고 없이 발동하는 경로를 닫는다(DOWNTREND 가 이어지면 실제로 생긴다).
    const old = runConsume({ triggerNextBuildPlan: true, requestedAt: iso(8), requestedBy: 'user' })
    assert.match(old.out, /RESULT false/, `8일 전 요청이 발동했다: ${old.out}`)
    assert.equal(old.fileLeft, false, '만료 요청은 삭제만 한다')

    const noDate = runConsume({ triggerNextBuildPlan: true })
    assert.match(noDate.out, /RESULT false/, '나이를 모르는 요청을 발동시켰다')
    assert.equal(noDate.fileLeft, false)
  })

  check('G-M31b 스냅샷이 이미 그 달 것이면 발동하지 않는다 (멱등 — 한 달에 두 번 사지 않는다)', () => {
    const r = runRefresh({
      goodCount: 100,
      seedSnapshot: { monthKey: '2026-08', coreScoring: { monthKey: '2026-08' }, scored: [], consumedOnDate: '2026-08-03' },
    })
    assert.equal(r.result.due, false, `같은 달에 다시 편성했다: ${r.out}`)
    assert.equal(r.snapshot.consumedOnDate, '2026-08-03', '소비 기록이 지워졌다 — 그날 코어를 두 번 산다')
  })
}

check('G-M13 아카이빙 실패는 사유를 반환할 뿐 던지지 않는다 (§10.2 — 편성이 우선)', () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'archive-fail-'))
  try {
    // `factors: undefined` 는 JSON.stringify 가 undefined 를 내서 쓰기가 던진다.
    const r = runCoreMonthly(dataRoot, "archiveMonthly({ monthKey: '2026-08', factors: undefined, universeTickers: null })")
    assert.equal(r.status, 0, `던졌다 — 아카이빙 실패가 계획 편성을 막으면 안 된다: ${r.out}`)
    assert.doesNotMatch(r.out, /RESULT null/, '실패했는데 사유가 없다')
  } finally {
    rmSync(dataRoot, { recursive: true, force: true })
  }
})

{
  const buildPlanJs = join(REPO_ROOT_PATH, 'scripts', 'build-plan.mjs')
  const runBuildPlan = (pidFiles) => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'buildplan-m-lock-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
    for (const [file, pid] of Object.entries(pidFiles)) writeFileSync(join(dataRoot, 'state', file), String(pid))
    const candFile = join(dataRoot, 'cands.json')
    writeFileSync(candFile, JSON.stringify({ candidates: [] }))
    try {
      const r = spawnSync(process.execPath, [buildPlanJs, '--candidates', candFile], {
        env: { ...process.env, STOCK_ROOT: dataRoot },
        encoding: 'utf8',
        timeout: 30_000,
      })
      return {
        code: r.status,
        out: `${r.stdout ?? ''}${r.stderr ?? ''}`,
        lockLeft: existsSync(join(dataRoot, 'state', 'build-plan.pid')),
      }
    } finally {
      rmSync(dataRoot, { recursive: true, force: true })
    }
  }

  check('G-M20 데몬이 있으면 exit 1 이고 자기 락을 남기지 않는다 (§0.4)', () => {
    const r = runBuildPlan({ 'daemon.pid': process.pid })
    assert.equal(r.code, 1, `exit 1 이어야 한다: ${r.out}`)
    assert.match(r.out, /데몬\(pid=/)
    assert.equal(r.lockLeft, false, 'build-plan.pid 가 남았다 — 15분간 자기 재시도를 막는다')
  })

  check('G-M21 재배치가 있으면 exit 1 이고 자기 락을 남기지 않는다 (§0.4)', () => {
    const r = runBuildPlan({ 'rollover.pid': process.pid })
    assert.equal(r.code, 1, `exit 1 이어야 한다: ${r.out}`)
    assert.match(r.out, /재배치\(pid=/)
    assert.equal(r.lockLeft, false)
  })

  check('G-M22 stale build-plan 락은 무시한다 (fail-closed 는 이 축에서 오답)', () => {
    const r = runBuildPlan({ 'build-plan.pid': 999_999 })
    assert.match(r.out, /regime\.json/, `자기 stale 락에 막혔다: ${r.out}`)
    assert.doesNotMatch(r.out, /이미 실행 중/, `stale 락을 살아 있는 것으로 봤다: ${r.out}`)
  })

  check('G-M22b 살아 있는 build-plan 락은 두 번째 실행을 막는다', () => {
    const r = runBuildPlan({ 'build-plan.pid': process.pid })
    assert.equal(r.code, 1, `exit 1 이어야 한다: ${r.out}`)
    assert.match(r.out, /계획 편성이 이미 실행 중이다/)
  })

  // G-M22c · G-M29 — 상한 15분 + touch (§0.4.1 · 5회차 B5 · ⚠️ race)
  //
  // 실측 34.6분짜리 편성이 **스스로를 stale 로 만들어** 두 번째 편성이 락을 얻는 것을
  // 막는다. 상한을 올리는 대신 touch 를 넣고 상한은 오히려 내렸다(15분).
  const runLockProbe = (expr) => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'buildplan-touch-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
    const runner = join(dataRoot, 'run.mjs')
    const modUrl = pathToFileURL(join(REPO_ROOT_PATH, 'engine', 'daemonPid.mjs')).href
    writeFileSync(
      runner,
      `import { utimesSync } from 'node:fs'\n` +
        `import { join } from 'node:path'\n` +
        `import { acquireBuildPlanLock, runningBuildPlanPid } from ${JSON.stringify(modUrl)}\n` +
        `const lockFile = join(process.env.STOCK_ROOT, 'state', 'build-plan.pid')\n` +
        `const ageMinutes = (m) => { const t = new Date(Date.now() - m * 60_000); utimesSync(lockFile, t, t) }\n` +
        `${expr}\n`,
    )
    try {
      const r = spawnSync(process.execPath, [runner], {
        env: { ...process.env, STOCK_ROOT: dataRoot },
        encoding: 'utf8',
        timeout: 30_000,
      })
      return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }
    } finally {
      rmSync(dataRoot, { recursive: true, force: true })
    }
  }

  check('G-M22c 나이 상한은 15분이다 — 16분 된 자기 락은 stale (§0.4.1)', () => {
    const r = runLockProbe(
      'const lock = acquireBuildPlanLock()\n' +
        'ageMinutes(14)\nconsole.log("AT14", runningBuildPlanPid() === process.pid)\n' +
        'ageMinutes(16)\nconsole.log("AT16", runningBuildPlanPid())\n',
    )
    assert.equal(r.status, 0, r.out)
    assert.match(r.out, /AT14 true/, '14분 된 락이 stale 로 판정됐다 — 정상 실행이 스스로를 죽인다')
    assert.match(r.out, /AT16 0/, '16분 된 락이 살아 있다고 판정됐다 — 상한이 15분이 아니다')
  })

  check('G-M29 touch 하면 34.6분 실행도 stale 이 되지 않는다 (§0.4.1 · B5)', () => {
    const r = runLockProbe(
      'const lock = acquireBuildPlanLock()\n' +
        // 60초 throttle — 획득 직후의 touch 는 no-op 이어야 한다(mtime 을 매 종목마다 쓰지 않는다).
        'console.log("THROTTLED", lock.touch())\n' +
        'ageMinutes(16)\n' +
        'console.log("STALE_WITHOUT_TOUCH", runningBuildPlanPid())\n' +
        'console.log("TOUCHED", lock.touch(Date.now() + 61_000))\n' +
        'console.log("ALIVE_AFTER_TOUCH", runningBuildPlanPid() === process.pid)\n',
    )
    assert.equal(r.status, 0, r.out)
    assert.match(r.out, /THROTTLED false/, 'throttle 이 없다 — 매 종목마다 mtime 을 쓴다')
    assert.match(r.out, /STALE_WITHOUT_TOUCH 0/)
    assert.match(r.out, /TOUCHED true/)
    assert.match(r.out, /ALIVE_AFTER_TOUCH true/, 'touch 가 나이를 갱신하지 못했다 — 두 번째 편성이 락을 얻는다')
  })

  check('G-M29b 남의 락은 touch 하지 않는다 (소유자 검사 — 남의 락이 영원히 안 늙는다)', () => {
    const r = runLockProbe(
      'import { writeFileSync } from "node:fs"\n' +
        'const lock = acquireBuildPlanLock()\n' +
        'writeFileSync(lockFile, String(process.pid + 1))\n' +
        'console.log("FOREIGN", lock.touch(Date.now() + 61_000))\n',
    )
    assert.equal(r.status, 0, r.out)
    assert.match(r.out, /FOREIGN false/, '남의 락을 touch 했다 — 그 락이 영원히 stale 이 되지 않는다')
  })
}

// ---------------------------------------------------------------------------
// G-M4 ~ G-M6 `holdingDays > 5` 코어 예외 (§8 · ⚠️ 리스크 로직) — rollover-lines spawn
// ---------------------------------------------------------------------------
console.log('\n스펙 ③ — holdingDays > 5 코어 예외 (⚠️ 리스크 로직)')
{
  const runRollover = (capitalBucket, posOver = {}) => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'rollover-core-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
    writeFileSync(
      join(dataRoot, 'state', 'regime.json'),
      JSON.stringify({ asOfDate: kstParts().isoDate, regime: 'UPTREND', params: upParams }),
    )
    const pos = {
      ticker: '005930',
      name: '삼성전자',
      market: 'KOSPI',
      qty: 10,
      avgPrice: 70_000,
      lastPrice: 69_300, // pnl -1%
      holdingDays: 30,
      stopLoss: { price: 64_400, pct: -8 },
      takeProfit: [{ price: 80_500, pct: 15, sellPctOfPosition: 100 }],
    }
    if (capitalBucket !== undefined) pos.capitalBucket = capitalBucket
    Object.assign(pos, posOver)
    writeFileSync(
      join(dataRoot, 'state', 'positions.dryrun.json'),
      JSON.stringify({ updatedAt: new Date().toISOString(), positions: [pos] }),
    )
    try {
      const r = spawnSync(
        process.execPath,
        [join(REPO_ROOT_PATH, 'scripts', 'rollover-lines.mjs'), '--dry-run', '--preview'],
        { env: { ...process.env, STOCK_ROOT: dataRoot }, encoding: 'utf8', timeout: 30_000 },
      )
      return `${r.stdout ?? ''}${r.stderr ?? ''}`
    } finally {
      rmSync(dataRoot, { recursive: true, force: true })
    }
  }

  check('G-M4 코어는 holdingDays=30 · pnl -1% 여도 청산 예약이 없다 (§8)', () => {
    const out = runRollover('core')
    assert.doesNotMatch(out, /STALE_POSITION/, `코어가 5일 룰에 걸렸다 — 월간 전략이 성립하지 않는다: ${out}`)
  })

  check('G-M5 새틀라이트는 같은 조건에서 청산 예약이 있다', () => {
    assert.match(runRollover('satellite'), /STALE_POSITION/)
  })

  check('G-M6 capitalBucket=null 인 옛 포지션도 룰에 그대로 걸린다 (② §6.2 · R3)', () => {
    assert.match(runRollover(null), /STALE_POSITION/)
    assert.match(runRollover(undefined), /STALE_POSITION/)
  })

  // ★ B3 — 코어 손절폭 -8% 가 익일 국면값 -4% 로 좁혀지는 축 (⚠️ stoploss · rollover-lines:209)
  //   스펙 §16.3 의 검산을 그대로 재현한다: ref 78,500 진입 · 손절 72,200 · 익일 종가 78,600.
  //   국면 재계산이 코어에 적용되면 78,600×0.96 = 75,400 으로 **상향**돼 평단 대비 -3.95% 가 된다.
  const b3Pos = {
    avgPrice: 78_500,
    lastPrice: 78_600, // pnl +0.13% → `pnlPct >= 0` 분기
    holdingDays: 1,
    stopLoss: { price: 72_200, pct: -8 },
    takeProfit: [],
  }

  check('G-M4b 코어 손절선은 익일 국면값(-4%)으로 좁혀지지 않는다 (⚠️ stoploss · B3)', () => {
    const out = runRollover('core', b3Pos)
    assert.doesNotMatch(out, /75,?400/, `코어 손절선이 -8% → -3.95% 로 좁혀졌다: ${out}`)
    // ④ §11.4 P5 — 재계산 원천이 문구에 실린다(`regime-fallback:<국면>` 또는 `strategy:<key>`).
    assert.doesNotMatch(out, /regime-fallback|strategy:/, `코어에 국면 손절폭이 적용됐다: ${out}`)
  })

  check('G-M4c 새틀라이트는 같은 조건에서 국면 재계산이 그대로 돈다 (변이 대조)', () => {
    const out = runRollover('satellite', b3Pos)
    // strategy_key 없는 픽스처라 층 2(국면값) 로 떨어진다 — 문구는 §11.4 P5 가 정한 원천 표기다.
    assert.match(out, /regime-fallback:UPTREND/, `새틀라이트까지 막았다 — 과잉 차단이다: ${out}`)
  })

  // -------------------------------------------------------------------------
  // G-M42~G-M44 — **코어의 라인은 rollover 가 건드리지 않는다** (③ §4.5.1 · ⚠️ stoploss)
  //
  // 불변식 한 줄: *"`capitalBucket === 'core'` 포지션의 stopLoss·takeProfit·trailingStop 은
  // rollover 전후로 값이 같다."* 본전 상향(`pnlPct >= 6`)은 §4.5 가 열거한 코어 청산 경로
  // 셋(월간 리밸런싱 탈락 · -8% 손절선 · 일일손실 청산) 중 무엇도 아니고, 같은 분기가
  // §4.5 가 금지한 트레일링까지 켠다.
  // -------------------------------------------------------------------------
  /** +7.01% — 본전 상향·트레일링 분기(`pnlPct >= 6`). */
  const gainPos = {
    avgPrice: 78_500,
    lastPrice: 84_000,
    holdingDays: 1,
    stopLoss: { price: 72_200, pct: -8 },
    trailingStop: { active: false, pct: 3, peakPrice: null },
  }

  check('G-M42 코어는 +7% 여도 손절선이 평단으로 오르지 않고 트레일링도 안 켜진다 (§4.5.1)', () => {
    const out = runRollover('core', gainPos)
    assert.match(out, /라인 재배치 없음/, `가드가 없다: ${out}`)
    assert.doesNotMatch(out, /본전 상향/, `본전 상향 뒤에는 -0.1% 되돌림 한 번에 청산된다: ${out}`)
    assert.doesNotMatch(out, /트레일링 활성/, `§4.5 가 금지한 트레일링이 켜졌다: ${out}`)
    assert.match(out, /현재 손절 72200 /, `손절선이 진입 시 확정값에서 바뀌었다: ${out}`)

    // 익절 두 분기도 가드 뒤에는 **도달하지 않는다**(오늘 no-op 인 것에 안전을 의존시키지
    // 않는다 — ④ 가 코어에 takeProfit 을 줘도 국면값이 덮지 못한다).
    const loss = runRollover('core', { avgPrice: 78_500, lastPrice: 74_575, holdingDays: 1, stopLoss: { price: 72_200, pct: -8 } })
    assert.match(loss, /라인 재배치 없음/, loss)
    assert.doesNotMatch(loss, /익절1 →/, `코어 익절선이 재배치됐다: ${loss}`)
    assert.match(loss, /익절1 80500/, `익절선 값이 바뀌었다: ${loss}`)
  })

  check('G-M43 새틀라이트·옛 포지션은 같은 조건에서 본전 상향이 그대로 돈다 (변이 대조)', () => {
    for (const bucket of ['satellite', null, undefined]) {
      const out = runRollover(bucket, gainPos)
      assert.match(out, /본전 상향/, `bucket=${bucket} 까지 막았다 — 과잉 차단이다: ${out}`)
      assert.match(out, /트레일링 활성/, `bucket=${bucket} 트레일링이 안 켜졌다: ${out}`)
    }
  })

  check('G-M44 ⚠️ 코어도 종가 ≤ 손절선이면 STOP_BELOW_CLOSE 는 그대로 예약된다 (가드 위치)', () => {
    // 가드를 STOP_BELOW_CLOSE 분기 **앞**에 두면 -8% 손절선이 발화하지 않는다 — B3 보다 큰 사고다.
    const out = runRollover('core', { avgPrice: 78_500, lastPrice: 72_000, holdingDays: 1, stopLoss: { price: 72_200, pct: -8 } })
    assert.match(out, /STOP_BELOW_CLOSE/, `코어 손절이 가드에 삼켜졌다: ${out}`)
    assert.doesNotMatch(out, /라인 재배치 없음/, `가드가 손절 예약보다 먼저 걸렸다: ${out}`)
  })
}


// ===========================================================================
// 스펙 ④ 다전략 구조 (G-N1 ~ G-N26)
//   docs/WORK-2026-08-30-strategy-engine-04-multi-strategy.md §15.1
//
// 잠그는 것: 활성 전략 **목록** 결정(순서·배제·warning) · fallback 경보 게이트(무경보 정상 ↔
// 시끄러운 실패) · 전략별 정원 소진 · 전략별 진입 정지 2층 · 국면 노출/포지션 상한(⚠️ money) ·
// 손상 설정의 무세탁 3지점 연쇄 · rollover 진입 전략 보존. 어느 하나가 사라지면 배열 2번째
// 이후 전략이 매매에 도달하지 않거나(실효 상실), 손상된 상한이 세탁돼 동시보유가 풀리거나,
// DOWNTREND 인 날마다 알림이 울려 진짜 실패가 묻힌다.
// ===========================================================================

console.log('\n스펙 ④ — resolveActiveStrategies 순수 함수 (G-N1~G-N6 · G-N6e · G-N10b · G-N12 · G-N20)')
{
  const nStrat = (key, over = {}) => ({
    strategy_key: key,
    display_name: key,
    max_positions: 3,
    position_size_pct: 10,
    stop_loss_pct: -4,
    take_profit_1_pct: 6,
    take_profit_2_pct: 12,
    trailing_stop_pct: 3,
    max_daily_loss_pct: -5,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND'],
    active: true,
    ...over,
  })
  /** 세 국면 배열이 전부 있어야 loadSettings 를 거치지 않는 순수 호출에서도 shape 이 같다. */
  const nSettings = (over = {}) => ({
    id: 1,
    uptrend_strategy_keys: ['a', 'b'],
    sideways_strategy_keys: ['a'],
    correction_strategy_keys: ['a'],
    uptrend_max_positions: 5,
    uptrend_exposure_pct: 60,
    ...over,
  })
  const nStrats = (over = {}) => ({ a: nStrat('a'), b: nStrat('b'), ...over })
  const UP = { regime: 'UPTREND' }

  check('G-N1 배열 순서가 곧 우선순위다 — 재정렬하지 않는다', () => {
    const r = resolveActiveStrategies(UP, nSettings(), nStrats())
    assert.equal(r.list[0].key, 'a')
    assert.equal(r.list[1].key, 'b')
    assert.equal(r.warnings.length, 0, `정상 경로에 경고가 있다: ${r.warnings.join(' · ')}`)
    // 상한 두 축은 settings 원천을 그대로 옮긴다 (④ §6.2·§6.3).
    assert.equal(r.regimeMaxPositions, 5)
    assert.equal(r.regimeExposurePct, 60)
  })

  check('G-N2 비활성 전략은 배제되고 warning 이 남는다 (조용히 접지 않는다)', () => {
    const r = resolveActiveStrategies(UP, nSettings(), nStrats({ a: nStrat('a', { active: false }) }))
    assert.deepEqual(r.list.map((x) => x.key), ['b'])
    assert.equal(r.warnings.length, 1)
    assert.match(r.warnings[0], /비활성/)
  })

  check('G-N3 국면 미허용 전략은 배제된다', () => {
    const r = resolveActiveStrategies(UP, nSettings(), nStrats({ a: nStrat('a', { allowed_regimes: ['SIDEWAYS'] }) }))
    assert.deepEqual(r.list.map((x) => x.key), ['b'])
    assert.match(r.warnings[0], /국면 미허용/)
  })

  check('G-N4 중복 key 는 첫 등장만 남긴다', () => {
    const r = resolveActiveStrategies(UP, nSettings({ uptrend_strategy_keys: ['a', 'a', 'b'] }), nStrats())
    assert.equal(r.list[0].key, 'a')
    assert.equal(r.list.length, 2)
  })

  check('G-N5 ★★ DOWNTREND 는 자연 스킵이고 warning 이 0 건이다 (§6.1 경보 게이트의 전제)', () => {
    // 여기에 warning 을 더하면 G-N6d 의 게이트가 DOWNTREND 마다 알림을 쏜다.
    const r = resolveActiveStrategies({ regime: 'DOWNTREND' }, nSettings(), nStrats())
    assert.equal(r.list.length, 0)
    assert.equal(r.warnings.length, 0, `DOWNTREND 에 경고가 붙었다: ${r.warnings.join(' · ')}`)
    assert.equal(r.regimeMaxPositions, 0)
    assert.equal(r.regimeExposurePct, 0)
    // 국면 미판정도 같은 경로다.
    const u = resolveActiveStrategies({}, nSettings(), nStrats())
    assert.equal(u.list.length, 0)
    assert.equal(u.warnings.length, 0)
  })

  check('G-N6 settings 로드 실패는 fail-closed + warning 1건', () => {
    const r = resolveActiveStrategies(UP, null, nStrats())
    assert.equal(r.list.length, 0)
    assert.equal(r.warnings.length, 1)
    assert.match(r.warnings[0], /settings 없음/)
    // strategies 쪽도 같은 규약이다.
    const s = resolveActiveStrategies(UP, nSettings(), null)
    assert.equal(s.list.length, 0)
    assert.match(s.warnings[0], /strategies 없음/)
  })

  check('G-N6e ★★ 빈 배열은 조용하면 안 된다 — 게이트의 fail-closed 축', () => {
    // 이 warning 이 없으면 warnings.length === 0 이 되어 §6.1 게이트가 설정 오류를
    // "정상 DOWNTREND" 로 분류한다(fail-open). G-N6d 와 짝이다.
    const r = resolveActiveStrategies(UP, nSettings({ uptrend_strategy_keys: [] }), nStrats())
    assert.equal(r.list.length, 0)
    assert.equal(r.warnings.length, 1, `빈 배열이 조용히 넘어갔다: ${JSON.stringify(r.warnings)}`)
    assert.match(r.warnings[0], /비어 있음/)
    // 배열이 아닌 경우(undefined)도 warning 1건.
    const u = resolveActiveStrategies(UP, nSettings({ uptrend_strategy_keys: undefined }), nStrats())
    assert.equal(u.warnings.length, 1)
    assert.match(u.warnings[0], /배열이 아님/)
  })

  check('G-N10b 코어 상수가 새틀라이트 배열에 유입되면 배제 + warning (수동 SQL 우회)', () => {
    const r = resolveActiveStrategies(
      UP,
      nSettings({ uptrend_strategy_keys: ['core-monthly-factor', 'a'] }),
      nStrats({ 'core-monthly-factor': nStrat('core-monthly-factor', { allowed_regimes: ['UPTREND'] }) }),
    )
    assert.deepEqual(r.list.map((x) => x.key), ['a'])
    assert.equal(r.warnings.length, 1)
    assert.match(r.warnings[0], /코어 상수 유입/)
  })

  check('G-N12 옛 resolveActiveStrategy wrapper 정합 (정상 경로는 warning 을 승계하지 않는다)', () => {
    const ok = resolveActiveStrategy(UP, nSettings(), nStrats())
    assert.equal(ok.key, 'a')
    assert.equal(ok.strategy.strategy_key, 'a')
    assert.equal(ok.warning, null)
    const bad = resolveActiveStrategy(UP, null, nStrats())
    assert.equal(bad.strategy, null)
    assert.equal(bad.key, null)
    assert.match(bad.warning, /settings 없음/)
  })

  check('G-N20 strategyToParams 는 engine/state.mjs 한 곳이 소유한다 (사본 금지 · snake→camel 8필드)', () => {
    const p = strategyToParams(nStrat('a'))
    assert.deepEqual(p, {
      maxPositions: 3,
      positionSizePct: 10,
      stopLossPct: -4,
      takeProfit1Pct: 6,
      takeProfit2Pct: 12,
      trailingStopPct: 3,
      maxDailyLossPct: -5,
      allowNewEntry: true,
    })
    assert.equal(strategyToParams(null), null)
    // 정의는 한 벌뿐이고, 두 신규 소비자는 import 로 쓴다(SyntaxError 없이 해석되는지도 함께).
    const defs = ['engine/state.mjs', 'engine/daemon.mjs', 'scripts/build-plan.mjs', 'scripts/rollover-lines.mjs']
      .map((f) => readFileSync(join(REPO_ROOT_PATH, f), 'utf8'))
    assert.equal(
      defs.filter((s) => /^export function strategyToParams|^function strategyToParams/m.test(s)).length,
      1,
      'strategyToParams 정의가 2벌 이상이다 — daemonPid 3벌 사례를 반복한다',
    )
    for (const f of ['scripts/build-plan.mjs', 'scripts/rollover-lines.mjs']) {
      assert.match(readFileSync(join(REPO_ROOT_PATH, f), 'utf8'), /strategyToParams/, `${f} 가 공용 매핑을 안 쓴다`)
    }
  })
}

// ---------------------------------------------------------------------------
// ④ 데몬 내부 — currentRegimeParams 경보 게이트 · strictestOf (G-N6b~G-N6d · G-N22)
//
// 두 함수는 **미export** 다(④ §6.1 Z5 가 "build-plan 이 이 객체를 못 본다" 의 근거로 그
// 사실을 든다). 그래서 원본을 한 글자도 고치지 않고 **같은 디렉터리에 사본 + test 전용
// export 두 줄**을 붙여 자식 프로세스에서 실행한다. 사본이 engine/ 안이어야 상대 import
// (`./notify/telegram.mjs` 등)가 해석된다. spawnSync 는 동기라 사본은 그 호출 동안만 산다.
//
// 알림 spy 는 **마커 파일**이다 — `notifyBlock` 은 마커를 쓴 뒤에야 `sendText` 로 가고,
// 자식은 TELEGRAM_* 를 비워 띄우므로 실제 발송 경로는 애초에 닫혀 있다.
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// 데몬 내부 함수용 shim 하네스 (④ G-N6b~G-N6d · ⑤ G-D63 이 공유한다)
//
// 원본을 한 글자도 고치지 않고 **같은 디렉터리에 사본 + test 전용 export 두 줄**을 붙여
// 자식 프로세스에서 실행한다. 사본이 engine/ 안이어야 상대 import(`./notify/telegram.mjs` 등)가
// 해석된다. spawnSync 는 동기라 사본은 그 호출 동안만 산다.
// ---------------------------------------------------------------------------
const DAEMON_SRC = join(REPO_ROOT_PATH, 'engine', 'daemon.mjs')
const DAEMON_SHIM = join(REPO_ROOT_PATH, 'engine', '__daemon-test-shim.mjs')
const SHIM_TAIL =
  '\n// test-gate 전용 (④ §15.1). 원본은 미export — 사본에만 붙는다.\n' +
  'export { currentRegimeParams, strictestOf, noteAboveMax }\n' +
  'export function __loadForTest() { strategies = loadStrategies(); settings = loadSettings() }\n'
/**
 * @param files state/ 에 심을 JSON (`settings.json` 을 빼면 loadSettings() 가 null 이다)
 * @param body  자식에서 돌 코드. `m`(사본 모듈)·`out`(결과 배열)이 스코프에 있다.
 */
const runShim = (files, body) => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'daemon-shim-'))
  mkdirSync(join(dataRoot, 'state'), { recursive: true })
  for (const [name, data] of Object.entries(files)) {
    writeFileSync(join(dataRoot, 'state', name), JSON.stringify(data))
  }
  writeFileSync(DAEMON_SHIM, readFileSync(DAEMON_SRC, 'utf8') + SHIM_TAIL)
  try {
    const r = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const m = await import(${JSON.stringify(pathToFileURL(DAEMON_SHIM).href)})\n` +
          'm.__loadForTest()\nconst out = []\n' +
          body +
          "\nconsole.log('##R##' + JSON.stringify(out))\n",
      ],
      {
        env: { ...process.env, STOCK_ROOT: dataRoot, TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '' },
        encoding: 'utf8',
        timeout: 30_000,
      },
    )
    const text = `${r.stdout ?? ''}${r.stderr ?? ''}`
    const line = text.split('\n').find((l) => l.startsWith('##R##'))
    const p = kstParts()
    const markerFile = join(
      dataRoot,
      'state',
      `notif-strategy-fallback-${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}.json`,
    )
    return {
      code: r.status,
      out: text,
      results: line ? JSON.parse(line.slice(5)) : null,
      // 경보 로그 건수 — lastFallbackCause 의 중복 억제를 여기서 센다.
      alertLogs: (text.match(/활성 전략 결정 실패/g) ?? []).length,
      marker: existsSync(markerFile) ? JSON.parse(readFileSync(markerFile, 'utf8')) : null,
    }
  } finally {
    rmSync(DAEMON_SHIM, { force: true })
    rmSync(dataRoot, { recursive: true, force: true })
  }
}

console.log('\n스펙 ④ — currentRegimeParams 경보 게이트 · strictestOf (G-N6b~G-N6d · G-N22)')
{

  const nStrat = (key, over = {}) => ({
    strategy_key: key,
    display_name: key,
    max_positions: 3,
    position_size_pct: 10,
    stop_loss_pct: -4,
    take_profit_1_pct: 6,
    take_profit_2_pct: 12,
    trailing_stop_pct: 3,
    max_daily_loss_pct: -5,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND', 'SIDEWAYS', 'CORRECTION'],
    active: true,
    ...over,
  })
  const validSettings = (over = {}) => ({
    id: 1,
    uptrend_strategy_keys: ['a'],
    sideways_strategy_keys: ['a'],
    correction_strategy_keys: ['a'],
    uptrend_max_positions: 4,
    uptrend_exposure_pct: 70,
    ...over,
  })
  const validStrategies = (over = {}) => ({ a: nStrat('a'), ...over })


  // settings.json 을 안 심으면 loadSettings() === null → warnings 1건짜리 **진짜 실패**다.
  const FAIL_FILES = { 'strategies.json': { strategies: validStrategies() } }
  const OK_FILES = {
    'strategies.json': { strategies: validStrategies() },
    'settings.json': { settings: validSettings() },
  }

  check('G-N6b ★ fallback shape — maxPositions 0 · allowNewEntry false · 소비자 없는 필드 부재 · 알림 1건', () => {
    const r = runShim(FAIL_FILES, "out.push(m.currentRegimeParams({ regime: 'UPTREND' }))")
    assert.equal(r.code, 0, `시나리오가 실패했다: ${r.out}`)
    const p = r.results[0]
    // ★ 7회차 Z6 — `...base`(paramsFor('UPTREND'))가 maxPositions: 5 를 물려준다. 명시적으로
    //   0 을 덮지 않으면 risk.mjs:320 의 방어가 통째로 사라진다(4회차 B-12 회귀).
    assert.equal(p.maxPositions, 0, `fallback 이 국면 기본값을 물려받았다: ${JSON.stringify(p)}`)
    assert.equal(p.allowNewEntry, false)
    // `...base` 자체는 살아 있어야 한다 — UPTREND 국면 상수가 실려야 이 케이스가 의미를 갖는다.
    assert.equal(p.stopLossPct, -4, `base 스프레드가 사라졌다: ${JSON.stringify(p)}`)
    for (const f of ['regimeMaxPositions', 'regimeExposurePct', '_list']) {
      assert.equal(f in p, false, `tick 소비자 0건인 필드가 남아 있다: ${f}`)
    }
    assert.ok(r.marker, `알림 wrapper 가 발화하지 않았다: ${r.out}`)
    assert.equal(r.alertLogs, 1, `경보 로그가 ${r.alertLogs}건이다`)
  })

  check('G-N6c ★ fallback 알림은 하루 1회 — 두 번째 tick 은 마커에 막힌다', () => {
    const r = runShim(
      FAIL_FILES,
      "out.push(m.currentRegimeParams({ regime: 'UPTREND' }))\n" +
        "out.push(m.currentRegimeParams({ regime: 'UPTREND' }))",
    )
    assert.equal(r.code, 0, r.out)
    assert.ok(r.marker, '마커 파일이 없다 — rate limit 의 원천이 사라졌다')
    // 마커가 있으면 notifyBlock 은 sendText 앞에서 되돌아간다 = 발송 0건.
    assert.equal(r.alertLogs, 1, `같은 원인인데 로그가 ${r.alertLogs}건 — lastFallbackCause 억제가 없다`)
    assert.equal(r.results.length, 2)
    assert.equal(r.results[1].allowNewEntry, false)
  })

  check('G-N6d ★★ 경보 게이트 — DOWNTREND·국면 미판정은 조용하다 (13회차 구현은 여기서 실패한다)', () => {
    for (const regime of [{ regime: 'DOWNTREND' }, {}]) {
      const r = runShim(
        OK_FILES,
        `out.push(m.currentRegimeParams(${JSON.stringify(regime)}))\n` +
          `out.push(m.currentRegimeParams(${JSON.stringify(regime)}))`,
      )
      assert.equal(r.code, 0, r.out)
      assert.equal(r.marker, null, `${JSON.stringify(regime)} 에서 알림이 나갔다 — 매일 오경보다`)
      assert.equal(r.alertLogs, 0, `${JSON.stringify(regime)} 에서 경보 로그 ${r.alertLogs}건`)
      // 값 축은 그대로 fail-closed 다 — 조용한 것은 경보뿐이다.
      assert.equal(r.results[0].maxPositions, 0)
      assert.equal(r.results[0].allowNewEntry, false)
    }
    // 대조군: 진짜 실패는 시끄럽다.
    const bad = runShim(FAIL_FILES, "out.push(m.currentRegimeParams({ regime: 'UPTREND' }))")
    assert.ok(bad.marker, '진짜 실패인데 알림이 없다 — 게이트가 과잉 차단이다')
    assert.equal(bad.alertLogs, 1)
  })

  check('G-N6e-b ★★ 빈 배열은 알림이 발화한다 (G-N6e 의 짝 · fail-open 방지)', () => {
    const files = {
      'strategies.json': { strategies: validStrategies() },
      'settings.json': { settings: validSettings({ uptrend_strategy_keys: [] }) },
    }
    const r = runShim(files, "out.push(m.currentRegimeParams({ regime: 'UPTREND' }))")
    assert.equal(r.code, 0, r.out)
    assert.ok(r.marker, '빈 배열(설정 오류)이 정상 DOWNTREND 로 분류됐다 — 게이트가 fail-open 이다')
    assert.match(r.marker.cause, /비어 있음/)
    assert.equal(r.results[0].allowNewEntry, false)
  })

  check('★ 활성 전략이 있으면 상한 원천은 settings 다 (fallback 아님 · 대조군)', () => {
    const r = runShim(OK_FILES, "out.push(m.currentRegimeParams({ regime: 'UPTREND' }))")
    assert.equal(r.code, 0, r.out)
    assert.equal(r.results[0].maxPositions, 4, 'settings.uptrend_max_positions 가 원천이 아니다')
    assert.equal(r.results[0].allowNewEntry, true)
    assert.equal(r.marker, null, '정상 경로에서 알림이 나갔다')
  })

  check('G-N22 ★★ 일일손실 한도는 가장 엄격한 값 — Math.min 이면 -5 가 나와 실패한다', () => {
    const body =
      'const loose = { strategy: { max_daily_loss_pct: -5 } }\n' +
      'const tight = { strategy: { max_daily_loss_pct: -3 } }\n' +
      "out.push(m.strictestOf([loose, tight], 'max_daily_loss_pct'))\n" +
      "out.push(m.strictestOf([tight, loose], 'max_daily_loss_pct'))"
    const r = runShim(OK_FILES, body)
    assert.equal(r.code, 0, r.out)
    assert.equal(r.results[0], -3, '느슨한 쪽(-5)이 채택됐다 — Math.min 부호 오류')
    assert.equal(r.results[1], -3, '배열 순서가 결과를 바꿨다')
    // list 가 비면 호출되지 않는다 (§12 불변식 11) — 빈 배열이면 -Infinity 라 청산이 영구 미발동.
    const src = readFileSync(DAEMON_SRC, 'utf8')
    const guard = src.indexOf('if (active.list.length > 0)')
    const call = src.indexOf("strictestOf(active.list, 'max_daily_loss_pct')")
    assert.ok(guard > 0 && call > guard, `strictestOf 가 length 가드 밖에서 불린다 (${guard}/${call})`)
  })
}

// ---------------------------------------------------------------------------
// ④ 데몬 tick 축 — 전략별 진입 정지 · 진입 시점 태그 (G-N24c · G-N11 · G-N19)
//
// 후보 루프는 tick() 안이라 spawn 없이 실행할 수 없다. 잠그는 것은 **게이트의 위치와 형태**다:
// evaluateEntry 앞이어야 하고, `?.` 여야 한다(strategies 로드 실패 시 통과 — 막으면
// strategies.json 손상 하나가 그날 진입을 통째로 없앤다).
// ---------------------------------------------------------------------------
console.log('\n스펙 ④ — tick 축 전략별 정지 · 진입 태그 (G-N24c · G-N11 · G-N19)')
{
  const daemonSrc = readFileSync(join(REPO_ROOT_PATH, 'engine', 'daemon.mjs'), 'utf8')

  check('G-N24c ★★ 후보 루프가 evaluateEntry **앞**에서 전략별 정지를 본다 (§7.4b · order)', () => {
    const gate = daemonSrc.indexOf("if (strategies?.[c.strategyKey]?.allow_new_entry === false) continue")
    assert.ok(gate > 0, '전략별 진입 정지 게이트가 없다 — 편성 후에 전략을 꺼도 그날 진입이 나간다')
    // ⑤ S4 — 인자가 `c` 에서 `cc` 로 바뀌었다. 장중 트리거 해석기(§8.3)가 만든 **얕은 사본**이고,
    // 그 사본은 이 정지 게이트 **뒤**에서 만들어진다 — 즉 게이트가 여전히 판정보다 앞이다.
    // ⛔ `c` 로 되돌리지 마라: 되돌리면 LW 의 실제 목표가가 반영되지 않은 계획 트리거로 진입한다.
    const call = daemonSrc.indexOf('evaluateEntry(cc, q.price, portfolio, regimeParams)')
    assert.ok(call > 0, '후보 루프의 evaluateEntry 호출을 찾지 못했다 (⑤ S4 이후 인자는 트리거 해석 사본 cc 다)')
    assert.ok(gate < call, '게이트가 evaluateEntry 뒤에 있다 — 판정이 이미 끝난 뒤다')
    // `?.` 가 없으면 strategies === null 에서 TypeError 로 tick 이 죽는다(손절 감시 상실).
    assert.doesNotMatch(
      daemonSrc,
      /if \(strategies\[c\.strategyKey\]/,
      'strategies 를 옵셔널 없이 인덱싱한다 — 로드 실패 시 tick 이 죽는다',
    )
  })

  check('G-N11 진입 시점에 배정된 전략 키를 그대로 태그한다 (§7.5)', () => {
    assert.match(daemonSrc, /strategy_key: c\.strategyKey/, '포지션이 후보의 배정값을 태그하지 않는다')
    // 국면·활성 전략을 다시 조회해 태그하면 진입 당시 전략 유지(SystemDesign §5.2.1)가 깨진다.
    assert.doesNotMatch(daemonSrc, /strategy_key: activeStrategyKey/, '하트비트 표시값을 태그에 썼다')
  })

  check('G-N19 evaluateEntry 는 4인자 그대로다 (§6.5 X10 — 5인자 호출 0건)', () => {
    assert.equal(evaluateEntry.length, 4, `시그니처가 ${evaluateEntry.length}인자다`)
    const riskSrc = readFileSync(join(REPO_ROOT_PATH, 'engine', 'risk.mjs'), 'utf8')
    assert.match(riskSrc, /export function evaluateEntry\(candidate, price, portfolio, regimeParams\)/)
    for (const f of ['engine/daemon.mjs', 'scripts/build-plan.mjs']) {
      const s = readFileSync(join(REPO_ROOT_PATH, f), 'utf8')
      assert.doesNotMatch(s, /evaluateEntry\([^)]*,[^)]*,[^)]*,[^)]*,/, `${f} 에 5인자 호출이 있다`)
    }
  })
}

// ---------------------------------------------------------------------------
// ④ 전략 배정 — build-plan 순수 함수 (G-N7b · G-N11b · G-N11d · G-N11e · G-N17* · G-N21* · G-N24*)
//
// 잠그는 것: 전략 적격성 술어가 후보를 보지 않는다(순환 해소) · 전략별 정원이 배열을
// 실효화한다(정원이 없으면 2번째 이후 전략이 매매에 도달하지 않는다) · 전략별 정지 스위치 ·
// 국면 총 상한과 전략 정원이 **별개 축**이라는 것.
// ---------------------------------------------------------------------------
console.log('\n스펙 ④ — 전략 배정 순수 함수 (G-N7b · G-N11b~e · G-N17* · G-N21* · G-N24*)')
{
  const bStrat = (key, over = {}) => ({
    strategy_key: key,
    display_name: key,
    max_positions: 3,
    position_size_pct: 10,
    stop_loss_pct: -4,
    take_profit_1_pct: 6,
    take_profit_2_pct: 12,
    trailing_stop_pct: 3,
    max_daily_loss_pct: -5,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND'],
    active: true,
    ...over,
  })
  const entry = (key, over = {}) => ({ key, strategy: bStrat(key, over) })
  const cands = (n) => Array.from({ length: n }, (_, i) => ({ ticker: `T${i + 1}`, name: `종목${i + 1}` }))

  check('G-N7b planCandidate 의 strategyKey 폐기 게이트 — 빈 문자열도 버린다', () => {
    for (const bad of [undefined, '', null]) {
      const r = planCandidate({ ...planArgs(), strategyKey: bad })
      assert.equal(r.ok, false, `strategyKey=${JSON.stringify(bad)} 가 통과했다`)
      assert.match(r.reason, /strategyKey 없음/)
      assert.equal(r.candidate, undefined, '거부인데 후보가 나왔다')
    }
  })

  check('G-N17 ★ strategyEligible 은 전략 적격성만 본다 (후보 인자 없음 · 순환 해소)', () => {
    assert.equal(strategyEligible.length, 2, `시그니처가 ${strategyEligible.length}인자다 — 후보 인자가 붙었다`)
    const body = strategyEligible.toString()
    // `allow_new_entry` 와 겹치지 않게 후보 필드 접근 형태로 본다.
    for (const banned of [/entry\./, /splits/, /minPrice/, /budgetKRW/, /candidate/]) {
      assert.doesNotMatch(body, banned, `술어가 후보 필드(${banned})를 본다 — §7.2 X1 순환이 되살아났다`)
    }
    // 술어가 실제로 보는 축 넷.
    assert.equal(strategyEligible(bStrat('a'), 'UPTREND'), true)
    assert.equal(strategyEligible(bStrat('a', { active: false }), 'UPTREND'), false)
    assert.equal(strategyEligible(bStrat('a', { allow_new_entry: false }), 'UPTREND'), false)
    assert.equal(strategyEligible(bStrat('a'), 'SIDEWAYS'), false)
    assert.equal(strategyEligible(null, 'UPTREND'), false)
  })

  check('G-N17c 새틀라이트 전략은 tp2 가 필수다 — 사전 필터가 원인을 남긴다 (§7.2 X3)', () => {
    assert.equal(strategyEligible(bStrat('a', { take_profit_2_pct: null }), 'UPTREND'), false)
    assert.equal(strategyEligible(bStrat('a', { take_profit_2_pct: 0 }), 'UPTREND'), false)
    assert.equal(strategyEligible(bStrat('a', { take_profit_2_pct: 8 }), 'UPTREND'), true)
  })

  check('G-N11d 코어 상수는 새틀라이트 배정에 쓰이지 않는다 (③ 소유 · §1.5)', () => {
    const core = bStrat('core-monthly-factor', { allowed_regimes: ['UPTREND'], take_profit_2_pct: 12 })
    assert.equal(strategyEligible(core, 'UPTREND'), false, '코어 상수가 새틀라이트 술어를 통과했다')
    // 우회로 배열에 들어와도 후보를 못 받는다 — 받으면 stop_loss_pct=-8 로 태그된다.
    const skipped = []
    const assigned = assignByPriority(cands(2), [{ key: 'core-monthly-factor', strategy: core }], 'UPTREND', skipped)
    assert.equal(assigned.length, 0)
    assert.equal(skipped.length, 2)
  })

  check('G-N17d 입력 순서 = 배정 순서 (conviction 재정렬 없음 · §7.2 X4)', () => {
    const skipped = []
    const input = cands(3)
    const assigned = assignByPriority(input, [entry('a')], 'UPTREND', skipped)
    assert.deepEqual(assigned.map((c) => c.ticker), ['T1', 'T2', 'T3'])
    const src = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'build-plan.mjs'), 'utf8')
    assert.match(src, /for \(const c of inputs\)/, '후보 루프가 입력 배열을 그대로 돌지 않는다')
    assert.doesNotMatch(src, /inputs\.sort\(|\.sort\(\(a, b\) => .*conviction/, 'conviction 재정렬이 들어왔다')
  })

  check('G-N21 ★★ 전략별 정원 소진 — T3·T4·T5 는 strat-b 여야 한다 (동어반복 방지 축)', () => {
    // `left` Map 을 뺀 naive 구현은 6종 전부 strat-a 가 되어 이 단언에서 실패한다.
    const skipped = []
    const list = [entry('strat-a', { max_positions: 2 }), entry('strat-b', { max_positions: 3 })]
    const assigned = assignByPriority(cands(6), list, 'UPTREND', skipped)
    assert.deepEqual(
      assigned.map((c) => `${c.ticker}:${c.strategyKey}`),
      ['T1:strat-a', 'T2:strat-a', 'T3:strat-b', 'T4:strat-b', 'T5:strat-b'],
    )
    assert.equal(assigned.length, 5)
    assert.equal(skipped.length, 1, `T6 이 배정 실패로 남지 않았다: ${JSON.stringify(skipped)}`)
    assert.match(skipped[0], /T6/)
  })

  check('G-N21c max_positions = 0 인 전략은 후보를 받지 않는다 (0006 CHECK 가 >= 0 이라 합법)', () => {
    const skipped = []
    const list = [entry('strat-a', { max_positions: 0 }), entry('strat-b', { max_positions: 3 })]
    const assigned = assignByPriority(cands(2), list, 'UPTREND', skipped)
    assert.deepEqual(assigned.map((c) => c.strategyKey), ['strat-b', 'strat-b'])
    assert.equal(skipped.length, 0, '에러가 아니어야 한다')
  })

  check('G-N21d 전략 정원과 국면 총 상한은 별개 축이다', () => {
    const budget = (c) => ({ ...c, budgetKRW: 1_000_000, capitalBucket: 'satellite' })
    const alloc = (n, regimeMaxPositions) =>
      allocateCandidates(n.map(budget), {
        coreNewEntryCapKRW: 0,
        regimeSatelliteCapKRW: 100_000_000,
        regimeMaxPositions,
      }).accepted.length

    // 정원 합 5 · 국면 상한 3 → 배정은 5종이지만 allocateCandidates 가 3종으로 자른다.
    const many = assignByPriority(cands(6), [entry('a', { max_positions: 2 }), entry('b', { max_positions: 3 })], 'UPTREND', [])
    assert.equal(many.length, 5)
    assert.equal(alloc(many, 3), 3)
    // 반대로 정원 합 2 · 국면 상한 5 → 2종이 상한이다.
    const few = assignByPriority(cands(6), [entry('a', { max_positions: 2 })], 'UPTREND', [])
    assert.equal(few.length, 2)
    assert.equal(alloc(few, 5), 2)
  })

  check('G-N24 ★★ allow_new_entry=false 전략은 정원이 있어도 후보를 못 받는다 (장전 축)', () => {
    // ⚠️ A 정원을 2 로 고정하는 것이 이 테스트의 핵심이다 — 안 박으면 A 가 6종을 다 가져가
    //    `strategyEligible` 의 allow_new_entry 줄이 없는 구현도 통과한다(동어반복).
    const skipped = []
    const list = [
      entry('A', { allow_new_entry: true, max_positions: 2 }),
      entry('B', { allow_new_entry: false, max_positions: 3 }),
    ]
    const assigned = assignByPriority(cands(6), list, 'UPTREND', skipped)
    assert.equal(assigned.length, 2, `B 가 후보를 받았다: ${JSON.stringify(assigned.map((c) => c.strategyKey))}`)
    assert.deepEqual(assigned.map((c) => c.strategyKey), ['A', 'A'])
    assert.equal(skipped.length, 4)
  })

  check('G-N24b 전 전략 정지 = 후보 0건 (층 1) · 국면 OR 도 false (층 2) — 두 층이 독립이다', () => {
    const skipped = []
    const list = [entry('A', { allow_new_entry: false }), entry('B', { allow_new_entry: false })]
    assert.equal(assignByPriority(cands(3), list, 'UPTREND', skipped).length, 0)
    assert.equal(skipped.length, 3)
    // 층 2 — §6.1 의 OR 집계. list 는 비지 않으므로 fallback 이 아니라 OR 자체가 false 여야 한다.
    const settings = {
      id: 1,
      uptrend_strategy_keys: ['A', 'B'],
      sideways_strategy_keys: ['A'],
      correction_strategy_keys: ['A'],
      uptrend_max_positions: 5,
      uptrend_exposure_pct: 100,
    }
    const strategies = { A: list[0].strategy, B: list[1].strategy }
    const r = resolveActiveStrategies({ regime: 'UPTREND' }, settings, strategies)
    assert.equal(r.list.length, 2, 'OR 축은 목록을 줄이지 않는다 — 두 층은 역할이 다르다')
    assert.equal(r.list.some((x) => x.strategy.allow_new_entry), false)
  })

  check('G-N21e 실효 부등식 경고 — 2전략 (계획을 막지 않는다 · stderr 전용)', () => {
    const list = [entry('a', { max_positions: 5 }), entry('b')]
    const w = effectiveQuotaWarning(list, 5, 'UPTREND')
    assert.ok(w, '앞선 정원 합 5 >= 국면 상한 5 인데 경고가 없다')
    assert.match(w, /2번째 이후/)
    // 부등식이 참이면 조용하다.
    assert.equal(effectiveQuotaWarning([entry('a', { max_positions: 3 }), entry('b')], 5, 'UPTREND'), null)
    // 단일 전략 사용자는 대상이 아니다.
    assert.equal(effectiveQuotaWarning([entry('a', { max_positions: 9 })], 5, 'UPTREND'), null)
  })

  check('G-N21f ★★ 실효 부등식 경고 — 3전략 (list[0]-only 구현은 여기서 실패한다)', () => {
    const list3 = (a, b, c) => [
      entry('a', { max_positions: a }),
      entry('b', { max_positions: b }),
      entry('c', { max_positions: c }),
    ]
    // Σ(list[0..1]) = 5 >= 5 → 3번째 이후가 잘린다. list[0]-only 는 2 < 5 로 보고 침묵한다.
    const w = effectiveQuotaWarning(list3(2, 3, 2), 5, 'UPTREND')
    assert.ok(w, 'list[0] 만 보는 구현이다 — 3전략에서 경고가 사라진다')
    assert.match(w, /3번째 이후/)
    assert.equal(effectiveQuotaWarning(list3(2, 2, 2), 7, 'UPTREND'), null)
  })

  check('G-N17b 호가 방향 — 손절은 floor · 익절은 ceil (round 로 계산하면 실패한다)', () => {
    // ref 12,350 (호가 10원). 손절 11,856 → floor 11,850 · round 11,860.
    //                          익절1 13,091 → ceil  13,100 · round 13,090.
    const r = planCandidate({ ...planArgs(), ticker: '035720', market: 'KOSDAQ', ref: 12_350 })
    assert.equal(r.ok, true, r.reason)
    assert.equal(r.candidate.stopLoss.price, floorToTick(12_350 * 0.96, 'KOSDAQ'))
    assert.equal(r.candidate.stopLoss.price, 11_850)
    assert.equal(r.candidate.takeProfit[0].price, ceilToTick(12_350 * 1.06, 'KOSDAQ'))
    assert.equal(r.candidate.takeProfit[0].price, 13_100)
    // 반올림이면 손절이 위로, 익절이 아래로 간다 — 둘 다 진입 즉시 체결 방향이다.
    assert.notEqual(r.candidate.stopLoss.price, 11_860)
    assert.notEqual(r.candidate.takeProfit[0].price, 13_090)
  })

  check('G-N11e ★ 종목 단위 배정 — embedded 값은 **배정된 전략**의 파라미터로 만든다 (호출부 축)', () => {
    const strategies = {
      'strat-a': bStrat('strat-a', { stop_loss_pct: -4 }),
      'strat-b': bStrat('strat-b', { stop_loss_pct: -2 }),
    }
    const list = [
      { key: 'strat-a', strategy: strategies['strat-a'] },
      { key: 'strat-b', strategy: strategies['strat-b'] },
    ]
    const assigned = assignByPriority([{ ticker: '005930', name: '삼성전자' }], list, 'UPTREND', [])
    assert.equal(assigned[0].strategyKey, 'strat-a', '우선순위 첫 통과가 아니다')

    // 호출부(build-plan)가 하는 것과 같은 조합: 배정 키 → strategies 조회 → strategyToParams.
    const c = assigned[0]
    const r = planCandidate({
      ...planArgs(),
      params: strategyToParams(strategies[c.strategyKey]),
      strategyKey: c.strategyKey,
    })
    assert.equal(r.ok, true, r.reason)
    assert.equal(r.candidate.stopLoss.price, floorToTick(70_000 * 0.96, 'KOSPI')) // strat-a = -4%
    // 다른 전략 파라미터로 조회하면 값이 달라야 한다 — 같으면 embedded 가 국면값이라는 뜻이다.
    const other = planCandidate({
      ...planArgs(),
      params: strategyToParams(strategies['strat-b']),
      strategyKey: 'strat-b',
    })
    assert.notEqual(other.candidate.stopLoss.price, r.candidate.stopLoss.price)
    assert.equal(other.candidate.stopLoss.price, floorToTick(70_000 * 0.98, 'KOSPI'))

    // 호출부가 실제로 그 조합을 쓰는지 (국면값으로 되돌아가면 §7.2 절차 5 가 무효가 된다).
    const src = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'build-plan.mjs'), 'utf8')
    assert.match(src, /params: strategyToParams\(strategies\?\.\[c\.strategyKey\]\)/, '호출부가 배정 전략을 안 쓴다')
  })

  check('G-N11b 코어 후보의 strategyKey 는 상수 검증만 한다 — 재배정 없음 · 아니면 throw', () => {
    const src = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'build-plan.mjs'), 'utf8')
    // 새틀라이트 배정 대상에 코어 후보가 섞이지 않는다(별도 배열).
    assert.match(src, /assignByPriority\(satelliteInputs, activeStrategies, regime, skipped, reasons\)/,
      '배정 입력이 새틀라이트 전용 배열이 아니다')
    // 상수가 아니면 편성을 중단한다(fail-closed).
    assert.match(src, /코어 후보 \$\{c\.ticker\} strategyKey 이상/, '코어 상수 검증 throw 가 없다')
    const guard = src.indexOf("c.capitalBucket === 'core' && c.strategyKey !== CORE_STRATEGY_KEY")
    const assign = src.indexOf('assignByPriority(satelliteInputs')
    assert.ok(guard > 0 && guard < assign, '상수 검증이 배정 뒤에 있다 — 재배정된 값을 검사하게 된다')
  })
}

// ---------------------------------------------------------------------------
// ④ apply-plan 검증 (spawn) — G-N8 · G-N8b · G-N9* · G-N10 · G-N18 · G-N25*
//
// **STOCK_ROOT 를 임시 디렉터리로 돌린다** — 정상 케이스가 실제 state/plan-<오늘>.json 을
// 저장한다. `state/strategies.json` 은 §8.2 FK 검증의 전제라 기본으로 심고, G-N8b 만 뺀다.
// ---------------------------------------------------------------------------
console.log('\n스펙 ④ — apply-plan 검증 (spawn · G-N8 · G-N8b · G-N9* · G-N10 · G-N18 · G-N25*)')
{
  const applyPlanJs = join(REPO_ROOT_PATH, 'scripts', 'apply-plan.mjs')
  const kstToday = kstParts().isoDate

  const nCand = (over = {}) => ({
    ticker: '000660',
    name: 'SK하이닉스',
    market: 'KOSPI',
    capitalBucket: 'satellite',
    strategyKey: 'rsi2-pullback',
    budgetKRW: 1_000_000,
    conviction: 'MEDIUM',
    riskReward: 2.0,
    entry: { mode: 'LIMIT_ON_DIP', minPrice: 64_400, maxPrice: 70_700, splits: [{ price: 68_600, pctOfBudget: 100 }] },
    stopLoss: { price: 63_000, pct: -8 },
    takeProfit: [{ price: 80_500, pct: 15, sellPctOfPosition: 100 }],
    ...over,
  })

  /** 정상 모드(core 40 / satellite 60) · 기준자산 1억 · 국면 노출 상한 없음(100). */
  const nCp = (over = {}) => ({
    baseEquityKRW: 100_000_000,
    corePct: 40,
    satellitePct: 60,
    coreBudgetKRW: 40_000_000,
    satelliteBudgetKRW: 60_000_000,
    regimeMultiplier: 1.0,
    coreExposureCapKRW: 40_000_000,
    regimeSatelliteCapKRW: 60_000_000,
    regimeMaxPositions: 3,
    regimeExposurePct: 100,
    unsetFallback: false,
    coreReservedByHoldings: 0,
    coreNewEntryCapKRW: 40_000_000,
    coreCycleSkipped: false,
    ...over,
  })

  /** 미설정 모드 · 국면 노출 상한 `pct` (§8.3 unsetFallback 분기). */
  const nUnsetCp = (base, pct, over = {}) => ({
    baseEquityKRW: base,
    corePct: 0,
    satellitePct: 0,
    coreBudgetKRW: 0,
    satelliteBudgetKRW: base,
    regimeMultiplier: 1.0,
    coreExposureCapKRW: 0,
    regimeSatelliteCapKRW: Math.min(base, Math.floor((base * pct) / 100)),
    regimeMaxPositions: 3,
    regimeExposurePct: pct,
    unsetFallback: true,
    coreReservedByHoldings: 0,
    coreNewEntryCapKRW: 0,
    coreCycleSkipped: false,
    ...over,
  })

  const nDraft = (over = {}) => ({
    asOfDate: kstToday,
    regime: 'SIDEWAYS',
    cashKRW: 100_000_000,
    capitalPlan: nCp(),
    warnings: [],
    candidates: [nCand()],
    ...over,
  })

  /** @param opts.seed strategies.json 을 심을지 (§8.2 fail-closed 를 태울 때만 false) */
  const runApply = (plan, { seed = true, settings = null } = {}) => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'apply-n4-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
    if (seed) seedStrategiesFile(dataRoot)
    if (settings) writeFileSync(join(dataRoot, 'state', 'settings.json'), JSON.stringify({ settings }))
    const draftPath = join(dataRoot, 'draft.json')
    writeFileSync(draftPath, JSON.stringify(plan))
    try {
      const r = spawnSync(process.execPath, [applyPlanJs, draftPath, '--no-price-check', '--no-cash-check'], {
        env: { ...process.env, STOCK_ROOT: dataRoot },
        encoding: 'utf8',
        timeout: 30_000,
      })
      return {
        code: r.status,
        out: `${r.stdout ?? ''}${r.stderr ?? ''}`,
        saved: existsSync(join(dataRoot, 'state', `plan-${kstToday}.json`)),
      }
    } finally {
      rmSync(dataRoot, { recursive: true, force: true })
    }
  }

  check('④ 기준선 — strategies.json 이 있고 regimeExposurePct 가 실린 계획은 통과해 저장된다', () => {
    const r = runApply(nDraft())
    assert.equal(r.code, 0, `exit 0 이어야 한다: ${r.out}`)
    assert.ok(r.saved, '계획이 저장되지 않았다')
  })

  check('G-N8 strategyKey 없는 후보는 계획 전체를 거부한다 (§8.1 · capitalBucket 검사와 별개)', () => {
    const c = nCand()
    delete c.strategyKey
    const r = runApply(nDraft({ candidates: [c] }))
    assert.notEqual(r.code, 0, `거부해야 한다: ${r.out}`)
    assert.match(r.out, /strategyKey/)
    assert.equal(r.saved, false, '거부했는데 저장됐다')
    // 두 필드가 동시에 깨져도 원인이 둘 다 보인다(§8.1 주석의 중복 아님 근거).
    const both = runApply(nDraft({ candidates: [nCand({ capitalBucket: 'weird', strategyKey: undefined })] }))
    assert.match(both.out, /strategyKey/)
    assert.match(both.out, /capitalBucket/)
  })

  check('G-N8 (FK) strategies 에 없는 strategyKey 는 거부된다 (시나리오 D)', () => {
    const r = runApply(nDraft({ candidates: [nCand({ strategyKey: 'nonexistent' })] }))
    assert.notEqual(r.code, 0, `거부해야 한다: ${r.out}`)
    assert.match(r.out, /strategies 에 없음: nonexistent/)
    assert.equal(r.saved, false)
  })

  check('G-N8b ★★ strategies 로드 실패는 fail-closed — 계획 검증 불가 (C3)', () => {
    const r = runApply(nDraft(), { seed: false })
    assert.notEqual(r.code, 0, `strategies 없이 계획이 통과했다: ${r.out}`)
    assert.match(r.out, /strategies 로드 실패/)
    assert.equal(r.saved, false, '거부했는데 저장됐다')
  })

  check('G-N9 새틀라이트 예산 합계가 국면 상한을 넘으면 거부한다 (② 회귀)', () => {
    // ★ 후보 AC — 3건 × 25,000,000 은 종목당 상한(20,000,000)에도 걸려 단독 발화가 아니었다.
    //   4건 × 16,000,000 = 64,000,000 > 60,000,000 으로 합계 축만 남긴다.
    const four = ['000660', '005930', '035720', '051910'].map((t) => nCand({ ticker: t, budgetKRW: 16_000_000 }))
    const r = runApply(nDraft({ capitalPlan: nCp({ regimeMaxPositions: 4 }), candidates: four }))
    assert.notEqual(r.code, 0, `64M > 60M 인데 통과했다: ${r.out}`)
    assert.match(r.out, /새틀라이트 예산 합계/)
    assert.doesNotMatch(r.out, /종목당 상한/, '종목당 상한이 대신 발화했다 — 픽스처가 축을 벗어났다')
  })

  check('G-N9g ★ 미설정 모드 + 국면 노출 상한 — 정상 계획이 통과한다 (등호 검사면 거부된다)', () => {
    // base 10M · exposure 60 → regimeSatelliteCapKRW 6M. ④ 개정 전(`=== base`)이면 여기서 거부된다.
    const ok = runApply(
      nDraft({ capitalPlan: nUnsetCp(10_000_000, 60), cashKRW: 10_000_000, candidates: [nCand({ budgetKRW: 1_000_000 })] }),
    )
    assert.equal(ok.code, 0, `미설정 모드 정상 계획이 거부됐다: ${ok.out}`)
    assert.ok(ok.saved)
    // 반대로 산식과 어긋난 상한(7M)은 거부한다 — 우회 경로는 한 곳뿐이다(불변식 7).
    const bad = runApply(
      nDraft({
        capitalPlan: nUnsetCp(10_000_000, 60, { regimeSatelliteCapKRW: 7_000_000 }),
        cashKRW: 10_000_000,
        candidates: [nCand({ budgetKRW: 1_000_000 })],
      }),
    )
    assert.notEqual(bad.code, 0, `산식 우회가 통과했다: ${bad.out}`)
    assert.match(bad.out, /미설정 모드 상한/)
  })

  check('G-N9h ★ regimeExposurePct 범위 검증 — 라이브 settings 를 읽지 않는다 (§8.3)', () => {
    for (const v of [-1, 101, 50.5]) {
      const r = runApply(nDraft({ capitalPlan: nCp({ regimeExposurePct: v }) }))
      assert.notEqual(r.code, 0, `regimeExposurePct=${v} 가 통과했다: ${r.out}`)
      assert.match(r.out, /regimeExposurePct/)
    }
    const missing = nCp()
    delete missing.regimeExposurePct
    const r = runApply(nDraft({ capitalPlan: missing }))
    assert.notEqual(r.code, 0, `필드 부재가 통과했다: ${r.out}`)
    assert.match(r.out, /regimeExposurePct/)
    // 스냅샷만 본다 — 라이브 settings 를 심어도(exposure 10) 정상 계획의 판정은 그대로다.
    const withSettings = runApply(nDraft(), {
      settings: {
        id: 1,
        uptrend_strategy_keys: ['turtle-20d-breakout'],
        sideways_strategy_keys: ['rsi2-pullback'],
        correction_strategy_keys: ['bollinger-lower-reversion'],
        sideways_exposure_pct: 10,
      },
    })
    assert.equal(withSettings.code, 0, `라이브 settings 를 읽고 있다: ${withSettings.out}`)
  })

  check('G-N9b capitalPlan.baseEquityKRW 는 폴백이 없다 (plan.cashKRW 도 탑레벨도 아님)', () => {
    for (const patch of [{ baseEquityKRW: undefined }, { baseEquityKRW: -1 }, { baseEquityKRW: Infinity }]) {
      const cp = nCp()
      if (patch.baseEquityKRW === undefined) delete cp.baseEquityKRW
      else cp.baseEquityKRW = patch.baseEquityKRW
      const r = runApply(nDraft({ capitalPlan: cp, baseEquityKRW: 100_000_000 }))
      assert.notEqual(r.code, 0, `baseEquityKRW=${patch.baseEquityKRW} 가 통과했다: ${r.out}`)
      assert.match(r.out, /baseEquityKRW/)
    }
  })

  check('G-N9e 두 몫의 합이 기준자산을 넘으면 거부한다 (± 1 은 통과 · ② 회귀)', () => {
    const over = runApply(nDraft({ capitalPlan: nCp({ satelliteBudgetKRW: 60_000_002 }) }))
    assert.notEqual(over.code, 0, `기준자산 + 2 가 통과했다: ${over.out}`)
    assert.match(over.out, /기준자산/)
    const tol = runApply(nDraft({ capitalPlan: nCp({ satelliteBudgetKRW: 60_000_001 }) }))
    assert.equal(tol.code, 0, `1원 오차를 거부했다 — 반올림마다 계획이 죽는다: ${tol.out}`)
  })

  check('G-N9f 후보 예산 합계가 기준자산을 넘으면 거부한다 (± 1 은 통과 · ② 회귀)', () => {
    // 상한 축과 겹치지 않게 미설정 모드(cap = base)에서 잰다.
    // ★ 후보 AC (2026-09-13) — **후보를 6건으로 쪼갠다.** 옛 픽스처는 후보 1건에 기준자산
    //   전액을 실었는데, 그 형태는 이제 종목당 상한(base 의 20%)에 걸려 *다른 사유로* 거부된다
    //   — 그대로 두면 이 게이트가 재는 축(합계 vs 기준자산의 ± 1 허용오차)을 못 재게 된다.
    //   6 × 1,666,667 = 10,000,002 이고 각 후보는 상한 2,000,000 아래다.
    const cp = nUnsetCp(10_000_000, 100, { regimeMaxPositions: 6 })
    const split = (total) => {
      const each = Math.floor(total / 6)
      return Array.from({ length: 6 }, (_, k) =>
        nCand({ ticker: `00000${k}`, budgetKRW: k === 5 ? total - each * 5 : each }),
      )
    }
    const at = (n) => runApply(nDraft({ capitalPlan: cp, cashKRW: 10_000_000, candidates: split(n) }))
    const over = at(10_000_002)
    assert.notEqual(over.code, 0, `기준자산 + 2 가 통과했다: ${over.out}`)
    assert.match(over.out, /기준자산/)
    // 종목당 상한이 대신 잡은 것이 아님을 확정한다 (이 게이트의 축을 지킨다).
    assert.doesNotMatch(over.out, /종목당 상한/, '종목당 상한이 대신 발화했다 — 픽스처가 축을 벗어났다')
    assert.equal(at(10_000_001).code, 0, '1원 오차를 거부했다')
  })

  check('G-N10 후보 수가 국면 포지션 상한을 넘으면 거부한다 (원천은 settings 로 바뀌었다)', () => {
    const four = ['000660', '005930', '035720', '000270'].map((t) => nCand({ ticker: t }))
    const r = runApply(nDraft({ candidates: four }))
    assert.notEqual(r.code, 0, `4건 > 상한 3 인데 통과했다: ${r.out}`)
    assert.match(r.out, /국면 포지션 상한/)
    assert.equal(runApply(nDraft({ candidates: four, capitalPlan: nCp({ regimeMaxPositions: 4 }) })).code, 0)
  })

  check('G-N18 예산 필수 필드는 fail-closed 다 (`?? 0` 세탁 3건이 전부 다른 축)', () => {
    for (const f of ['coreBudgetKRW', 'satelliteBudgetKRW']) {
      const cp = nCp()
      delete cp[f]
      const r = runApply(nDraft({ capitalPlan: cp }))
      assert.notEqual(r.code, 0, `${f} 부재가 통과했다: ${r.out}`)
      assert.match(r.out, new RegExp(f))
    }
    // `?? 0` 매치 3건이 예산 상한 축이 아님을 함께 확인한다(접으면 `0+0 <= 0` 거짓 보증).
    const src = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'apply-plan.mjs'), 'utf8')
    const hits = src.split('\n').filter((l) => l.includes('?? 0'))
    assert.equal(hits.length, 3, `"?? 0" 매치가 ${hits.length}건이다 — 새 세탁이 들어왔는지 본다`)
    assert.ok(hits.some((l) => l.includes('candidates?.length')), '루프 가드가 사라졌다')
    assert.ok(hits.some((l) => l.includes('pctOfBudget')), '합계 100 검사가 사라졌다')
    assert.ok(hits.some((l) => l.trim().startsWith('//')), '나머지 1건은 주석이어야 한다 — 예산 상한이 접혔다')
  })

  check('G-N25 ★★ regimeMaxPositions 상한 100 (11회차 이전 구현은 150 을 통과시킨다)', () => {
    // 150 이 통과하면 risk.mjs 의 동시보유 상한이 사실상 해제된다.
    for (const v of [150, 101, -1, 3.5]) {
      const r = runApply(nDraft({ capitalPlan: nCp({ regimeMaxPositions: v }) }))
      assert.notEqual(r.code, 0, `regimeMaxPositions=${v} 가 통과했다: ${r.out}`)
      assert.match(r.out, /regimeMaxPositions/)
    }
    assert.equal(runApply(nDraft({ capitalPlan: nCp({ regimeMaxPositions: 100 }) })).code, 0, '경계 100 을 거부했다')
  })

  // -------------------------------------------------------------------------
  // G-N25b · G-N25c — 손상 설정 3지점 연쇄
  //
  // `loadSettings`(고치지 않음) → `computeCapitalPlan` 호출부(세탁 없음) → `apply-plan intIn`.
  // 첫 두 지점은 STOCK_ROOT 를 읽으므로 자식 프로세스에서 태운다(경로는 프로세스당 1회 확정).
  // -------------------------------------------------------------------------
  const chainSettings = (over = {}) => ({
    id: 1,
    uptrend_strategy_keys: ['turtle-20d-breakout'],
    sideways_strategy_keys: ['rsi2-pullback'],
    correction_strategy_keys: ['bollinger-lower-reversion'],
    ...over,
  })

  /** settings 를 손편집한 상태에서 build-plan 과 **같은 조합**으로 capitalPlan 스냅샷을 만든다. */
  const snapshotFrom = (settings) => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'chain-n4-'))
    seedStrategiesFile(dataRoot)
    writeFileSync(join(dataRoot, 'state', 'settings.json'), JSON.stringify({ settings }))
    try {
      const r = spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `const st = await import(${JSON.stringify(pathToFileURL(join(REPO_ROOT_PATH, 'engine', 'state.mjs')).href)})\n` +
            `const bp = await import(${JSON.stringify(pathToFileURL(join(REPO_ROOT_PATH, 'scripts', 'build-plan.mjs')).href)})\n` +
            "const settings = st.loadSettings()\n" +
            "const active = st.resolveActiveStrategies({ regime: 'SIDEWAYS' }, settings, st.loadStrategies())\n" +
            'const pcts = st.capitalPcts(settings)\n' +
            'const cp = bp.computeCapitalPlan({\n' +
            '  baseEquityKRW: 100000000, corePct: pcts.corePct, satellitePct: pcts.satellitePct,\n' +
            '  unsetFallback: pcts.unsetFallback, regimeMultiplier: 1.0,\n' +
            '  regimeMaxPositions: active.regimeMaxPositions, regimeExposurePct: active.regimeExposurePct,\n' +
            '  coreReservedByHoldings: 0, coreCycleSkipped: false,\n' +
            '})\n' +
            "console.log('##R##' + JSON.stringify({ raw: settings.sideways_max_positions, cp }))\n",
        ],
        { env: { ...process.env, STOCK_ROOT: dataRoot }, encoding: 'utf8', timeout: 30_000 },
      )
      const text = `${r.stdout ?? ''}${r.stderr ?? ''}`
      const line = text.split('\n').find((l) => l.startsWith('##R##'))
      assert.ok(line, `스냅샷 생성이 실패했다: ${text}`)
      return { ...JSON.parse(line.slice(5)), out: text }
    } finally {
      rmSync(dataRoot, { recursive: true, force: true })
    }
  }

  check('G-N25b ★★ 수치 손상은 끝까지 손상인 채로 흘러 apply-plan 이 거부한다', () => {
    for (const v of [150, 150.5]) {
      const s = snapshotFrom(chainSettings({ sideways_max_positions: v }))
      assert.equal(s.raw, v, `loadSettings 가 값을 고쳤다 (${JSON.stringify(s.raw)}) — 연쇄가 끊긴다`)
      assert.match(s.out, /정수가 아니다/, 'stderr 경고가 없다 — 손편집이 관측되지 않는다')
      assert.equal(s.cp.regimeMaxPositions, v, `computeCapitalPlan 호출부가 값을 세탁했다: ${s.cp.regimeMaxPositions}`)
      const r = runApply(nDraft({ capitalPlan: { ...nCp(), regimeMaxPositions: s.cp.regimeMaxPositions } }))
      assert.notEqual(r.code, 0, `손상값 ${v} 가 마지막 게이트를 통과했다: ${r.out}`)
      assert.match(r.out, /regimeMaxPositions/)
    }
  })

  check('G-N25c ★★ 비수치 손상은 0 으로 접혀 안전 방향으로 종결된다 (억지 계획은 exit 1)', () => {
    // ★ 16회차 Q2 — '150' 은 숫자처럼 보여도 Number.isFinite('150') === false 라 여기다(강제 변환 없음).
    for (const v of ['abc', '150', {}]) {
      const s = snapshotFrom(chainSettings({ sideways_max_positions: v }))
      assert.deepEqual(s.raw, v, `loadSettings 가 값을 고쳤다: ${JSON.stringify(s.raw)}`)
      assert.match(s.out, /정수가 아니다/, 'stderr 경고가 없다')
      assert.equal(s.cp.regimeMaxPositions, 0, `비수치가 0 으로 접히지 않았다: ${s.cp.regimeMaxPositions}`)
      // 후보 0건인 계획은 통과한다 — 상한 0 이라 그날 진입이 없다(안전 방향).
      const empty = runApply(nDraft({ capitalPlan: nCp({ regimeMaxPositions: 0 }), candidates: [] }))
      assert.equal(empty.code, 0, `후보 0건 계획이 거부됐다: ${empty.out}`)
      // ★ 14회차 R4-(b) — 같은 스냅샷에 후보 1건을 억지로 담으면 거부다. tick 축이 의존하는
      //   "후보 0건" 을 강제하는 지점이 여기다(risk.mjs:320 은 이 값에서 fail-open 이다).
      const forced = runApply(nDraft({ capitalPlan: nCp({ regimeMaxPositions: 0 }), candidates: [nCand()] }))
      assert.notEqual(forced.code, 0, `상한 0 인데 후보 1건이 통과했다: ${forced.out}`)
      assert.match(forced.out, /국면 포지션 상한/)
    }
  })

  check('G-N25c-b 부재(undefined)는 기본값 승계다 — 손상과 가른다 (§4.2 의 원래 목적)', () => {
    const s = snapshotFrom(chainSettings())
    assert.equal(s.raw, 3, `SIDEWAYS 기본값 3 이 승계되지 않았다: ${s.raw}`)
    assert.equal(s.cp.regimeMaxPositions, 3)
    assert.equal(s.cp.regimeExposurePct, 100, 'exposure_pct 부재 기본 100(상한 없음)이 아니다')
    assert.doesNotMatch(s.out, /정수가 아니다/, '부재에 손상 경고가 났다')
  })

  // -------------------------------------------------------------------------
  // 후보 AC — 종목당 비중 상한 (2026-09-13 · ⚠️ money)
  //
  // 픽스처의 `baseEquityKRW` 가 1억이라 상한은 **2,000만원**이고
  // `regimeSatelliteCapKRW` 는 6,000만원이다 — 합계 상한에 걸리지 않는 구간이라
  // **새 검사만 단독으로 발화**한다(대리 지표 회피).
  // -------------------------------------------------------------------------
  check('G-AC1 ★★ 종목당 상한(기준자산 20%) 초과 후보는 계획 전체를 거부한다 (money · 후보 AC)', () => {
    const pass = runApply(nDraft({ candidates: [nCand({ budgetKRW: 20_000_000 })] }))
    assert.equal(pass.code, 0, `경계값 2,000만원이 거부됐다: ${pass.out}`)
    assert.ok(pass.saved, '경계값 계획이 저장되지 않았다')

    // 역주입 — 1원 초과
    const fail = runApply(nDraft({ candidates: [nCand({ budgetKRW: 20_000_001 })] }))
    assert.notEqual(fail.code, 0, `상한 1원 초과가 통과했다: ${fail.out}`)
    assert.ok(!fail.saved, '거부된 계획이 저장됐다')
    assert.match(fail.out, /종목당 상한/, '사유에 종목당 상한이 보이지 않는다')
    assert.match(fail.out, /000660/, '사유에 티커가 없다 — 어느 종목인지 알 수 없다')
    assert.match(fail.out, /20000000|20,000,000/, '사유에 상한 금액이 없다')
    // ★ 대리 지표 차단 — 기존 **합계** 상한이 대신 잡은 것이 아님을 확정한다.
    assert.doesNotMatch(fail.out, /새틀라이트 예산 합계/, '합계 검사가 대신 잡았다 — 새 검사가 발화하지 않았다')
  })

  check('G-AC1b 코어 후보는 동작 변화가 없다 — 버킷을 가리지 않되 base 10% 는 통과한다 (§6)', () => {
    // 코어 예산은 `floor(coreBudgetKRW / TOP_N)` 이라 구조적으로 상한 아래다. 월경계 게이트가
    // 별도 사유로 거부할 수 있으므로 **종목당 상한 사유가 붙지 않는 것**만 본다(대리 지표 회피).
    const okCore = runApply(nDraft({ candidates: [nCand({ capitalBucket: 'core', budgetKRW: 10_000_000 })] }))
    assert.doesNotMatch(okCore.out, /종목당 상한/, 'base 10% 코어 후보에 상한 사유가 붙었다')
    // 그럼에도 버킷을 가리지 않는다 — `TOP_N`·`corePct` 가 바뀌는 날 잡히게 둔다.
    const bigCore = runApply(nDraft({ candidates: [nCand({ capitalBucket: 'core', budgetKRW: 30_000_000 })] }))
    assert.match(bigCore.out, /종목당 상한/, '코어가 상한 검사에서 면제됐다 — 버킷을 가리면 안 된다')
  })

  check('G-AC1c 상한 판정은 baseEquityKRW 기준이다 — 기준자산이 작으면 상한도 함께 내려간다', () => {
    // ⛔ 분모를 `satelliteBudgetKRW` 로 바꾸면 같은 설정이 모드에 따라 다르게 판정된다(불변식 4).
    // 미설정 모드(base = 1,000만 · 노출 100%)에서 상한은 200만원이다.
    const cp = nUnsetCp(10_000_000, 100)
    const pass = runApply(nDraft({ cashKRW: 10_000_000, capitalPlan: cp, candidates: [nCand({ budgetKRW: 2_000_000 })] }))
    assert.equal(pass.code, 0, `경계값 200만원이 거부됐다: ${pass.out}`)
    const fail = runApply(nDraft({ cashKRW: 10_000_000, capitalPlan: cp, candidates: [nCand({ budgetKRW: 2_000_001 })] }))
    assert.notEqual(fail.code, 0, `기준자산 1,000만 계좌에서 200만 초과가 통과했다: ${fail.out}`)
    assert.match(fail.out, /종목당 상한/)
  })
}

// ---------------------------------------------------------------------------
// ④ rollover 전략 보존 (spawn) — G-N16 ~ G-N16e (§11)
//
// 새틀라이트 라인의 원천은 **진입 당시 전략**이다(SystemDesign §5.2.1 의 rollover 축).
// 국면이 바뀌어도 진입 당시 전략의 손절폭으로 재계산해야 한다 — 아니면 전략을 바꾸는
// 순간 이월 포지션의 손절선이 남의 전략 값으로 조여진다.
//
// ⚠️ 대부분 `--preview` 다 (저장하지 않는다). 마커를 봐야 하는 G-N16d 만 저장 경로로 돈다 —
//    임시 루트라 실 포지션과 무관하고, rollover 는 하루 1회 규약도 그 루트 안에서만 산다.
// ---------------------------------------------------------------------------
console.log('\n스펙 ④ — rollover 진입 전략 보존 (spawn · G-N16~G-N16e)')
{
  const rolloverJs = join(REPO_ROOT_PATH, 'scripts', 'rollover-lines.mjs')
  const sidewaysParams = {
    maxPositions: 3,
    positionSizePct: 10,
    stopLossPct: -3,
    takeProfit1Pct: 4,
    takeProfit2Pct: 8,
    trailingStopPct: 2.25,
    maxDailyLossPct: -5,
    allowNewEntry: true,
  }

  /** @param opts.seed strategies.json 을 심을지 · opts.preview 저장 억제 여부 */
  const runRollover = (posOver = {}, { seed = true, preview = true } = {}) => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'rollover-n4-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
    if (seed) seedStrategiesFile(dataRoot)
    writeFileSync(
      join(dataRoot, 'state', 'regime.json'),
      JSON.stringify({ asOfDate: kstParts().isoDate, regime: 'SIDEWAYS', params: sidewaysParams }),
    )
    const pos = {
      ticker: '005930',
      name: '삼성전자',
      market: 'KOSPI',
      capitalBucket: 'satellite',
      strategy_key: 'turtle-20d-breakout',
      qty: 10,
      avgPrice: 70_000,
      lastPrice: 70_100, // pnl +0.14% → `pnlPct >= 0` 분기(손절 재계산)
      holdingDays: 1,
      stopLoss: { price: 60_000, pct: -8 },
      takeProfit: [{ price: 80_000, pct: 14, sellPctOfPosition: 100 }],
      ...posOver,
    }
    writeFileSync(
      join(dataRoot, 'state', 'positions.dryrun.json'),
      JSON.stringify({ updatedAt: new Date().toISOString(), positions: [pos] }),
    )
    try {
      const args = preview ? ['--dry-run', '--preview'] : ['--dry-run']
      const r = spawnSync(process.execPath, [rolloverJs, ...args], {
        env: { ...process.env, STOCK_ROOT: dataRoot, TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '' },
        encoding: 'utf8',
        timeout: 30_000,
      })
      const p = kstParts()
      const markerFile = join(
        dataRoot,
        'state',
        `notif-rollover-strategies-fail-${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}.json`,
      )
      return {
        code: r.status,
        out: `${r.stdout ?? ''}${r.stderr ?? ''}`,
        marker: existsSync(markerFile),
        dataRoot,
      }
    } finally {
      rmSync(dataRoot, { recursive: true, force: true })
    }
  }

  check('G-N16 ★★ 층 1 — 진입 당시 전략(-4%)으로 재계산한다 (국면값 -3% 가 아니다)', () => {
    const r = runRollover()
    assert.equal(r.code, 0, r.out)
    // 70,100 × 0.96 = 67,296 → floor 67,200 (turtle-20d-breakout). 국면값이면 67,900 이 나온다.
    assert.match(r.out, /손절 60000 → 67200 \(strategy:turtle-20d-breakout\)/, `층 1 이 안 돌았다: ${r.out}`)
    assert.doesNotMatch(r.out, /67900/, `국면값(-3%)으로 재계산됐다: ${r.out}`)
  })

  check('G-N16b 층 2 — strategy_key 가 없거나 조회 실패면 국면값 fallback + 경고', () => {
    for (const key of [null, 'gone']) {
      const r = runRollover({ strategy_key: key })
      assert.equal(r.code, 0, r.out)
      assert.match(r.out, /손절 60000 → 67900 \(regime-fallback:SIDEWAYS/, `층 2 값이 아니다: ${r.out}`)
      assert.match(r.out, /조회 실패 — 국면값으로 fallback/, `경고 로그가 없다: ${r.out}`)
    }
  })

  check('G-N16c ★ 손절선은 상향만 — 진입 당시 전략을 유지한 채로도 하향 금지다 (운영규칙 2)', () => {
    // 기존 손절선이 새 값보다 낮으면 상향한다.
    assert.match(runRollover({ stopLoss: { price: 60_000, pct: -8 } }).out, /→ 67200/)
    // 기존 손절선이 새 값보다 높으면 **그대로 둔다** — 내리면 손실 폭이 넓어진다.
    const keep = runRollover({ stopLoss: { price: 69_000, pct: -1.4 } })
    assert.equal(keep.code, 0, keep.out)
    assert.doesNotMatch(keep.out, /손절 69000 →/, `손절선이 하향됐다: ${keep.out}`)
    assert.match(keep.out, /현재 손절 69000/, keep.out)
  })

  check('G-N16d ★ strategies 로드 실패는 exit 0 + 층 2 + 알림 1건 (§11.5)', () => {
    const r = runRollover({}, { seed: false, preview: false })
    assert.equal(r.code, 0, `로드 실패로 재배치가 죽었다 — 그날 손절선이 전일 값에 묶인다: ${r.out}`)
    assert.match(r.out, /strategies\.json 로드 실패/, r.out)
    assert.match(r.out, /regime-fallback:SIDEWAYS/, `층 2 로 안 떨어졌다: ${r.out}`)
    assert.ok(r.marker, '마커 파일이 없다 — 하루 1회 rate limit 의 원천이 사라졌다')
    // --preview 는 마커를 먹지 않는다 (계산만 보는 실행이 그날 경보 1회를 소진하면 안 된다).
    assert.equal(runRollover({}, { seed: false, preview: true }).marker, false, '--preview 가 마커를 썼다')
  })

  check('G-N16e 코어 선행 가드 유지 — ④ 는 이 축을 건드리지 않았다 (③ §4.5.1)', () => {
    const r = runRollover({ capitalBucket: 'core', strategy_key: 'core-monthly-factor' })
    assert.equal(r.code, 0, r.out)
    assert.match(r.out, /코어 — 라인 재배치 없음/, r.out)
    assert.match(r.out, /현재 손절 60000 \/ 익절1 80000/, `코어 라인이 재배치됐다: ${r.out}`)
    assert.doesNotMatch(r.out, /strategy:core-monthly-factor/, '코어가 층 1 재계산까지 갔다')
  })
}

// ---------------------------------------------------------------------------
// ④ GUI 저장 게이트 — validateMapping · writeMapping (G-N13* · G-N26)
//
// **여기가 매매 경로의 유일한 저장 시점 방어축이다** — 데몬은 로컬 파일만 읽고 DB 트리거는
// 웹 표시본만 지킨다. 소스가 아니라 **컴파일 산출물**을 본다(빌드가 반영됐는지도 함께 잠근다).
// ---------------------------------------------------------------------------
console.log('\n스펙 ④ — GUI 전략 저장 게이트 (G-N13 · G-N13b · G-N13c · G-N26)')
{
  const req = createRequire(import.meta.url)
  const strategyFileJs = join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'strategyFile.js')
  const sf = req(strategyFileJs)

  const guiStrats = {
    'turtle-20d-breakout': SEED_STRATEGIES['turtle-20d-breakout'],
    'rsi2-pullback': SEED_STRATEGIES['rsi2-pullback'],
    'bollinger-lower-reversion': SEED_STRATEGIES['bollinger-lower-reversion'],
  }
  const mapping = (over = {}) => ({
    uptrend_strategy_keys: ['turtle-20d-breakout'],
    sideways_strategy_keys: ['rsi2-pullback'],
    correction_strategy_keys: ['bollinger-lower-reversion'],
    uptrend_max_positions: 5,
    sideways_max_positions: 3,
    correction_max_positions: 2,
    uptrend_exposure_pct: 100,
    sideways_exposure_pct: 100,
    correction_exposure_pct: 100,
    ...over,
  })

  check('G-N13 validateMapping — 빈 배열 · 중복 · 잘못된 상한을 전부 거부한다', () => {
    assert.equal(sf.validateMapping(mapping(), guiStrats).ok, true, '정상 매핑을 거부한다')
    const bad = [
      { uptrend_strategy_keys: [] },
      { uptrend_strategy_keys: ['turtle-20d-breakout', 'turtle-20d-breakout'] },
      { uptrend_strategy_keys: [''] },
      { uptrend_max_positions: -1 },
      { uptrend_max_positions: 2.5 },
      { uptrend_exposure_pct: 101 },
      { uptrend_exposure_pct: -1 },
    ]
    for (const over of bad) {
      const r = sf.validateMapping(mapping(over), guiStrats)
      assert.equal(r.ok, false, `${JSON.stringify(over)} 가 통과했다`)
      assert.ok(r.error, '사유가 없다')
    }
  })

  check('G-N13b validateMapping — 존재하지 않는 전략 키를 거부한다 (C2)', () => {
    const r = sf.validateMapping(mapping({ uptrend_strategy_keys: ['nonexistent'] }), guiStrats)
    assert.equal(r.ok, false)
    assert.match(r.error, /nonexistent/)
  })

  check('G-N13c validateMapping — 코어 상수는 새틀라이트 배열에 넣을 수 없다 (3회차 D5·D6)', () => {
    const r = sf.validateMapping(
      mapping({ uptrend_strategy_keys: ['core-monthly-factor', 'turtle-20d-breakout'] }),
      { ...guiStrats, 'core-monthly-factor': SEED_STRATEGIES['core-monthly-factor'] },
    )
    assert.equal(r.ok, false, '코어 상수가 새틀라이트 배열에 저장됐다 — stop_loss_pct=-8 로 태그된다')
    assert.match(r.error, /core-monthly-factor/)
    assert.match(r.error, /새틀라이트/)
  })

  check('G-N23 (GUI) exposure_pct 는 Number.isInteger 계약이다 — 50.5 를 거부한다', () => {
    // Number.isFinite 면 소수가 통과해 apply-plan 의 intIn 이 그날 계획을 통째로 거부한다.
    assert.equal(sf.validateMapping(mapping({ uptrend_exposure_pct: 50.5 }), guiStrats).ok, false)
    assert.equal(sf.validateMapping(mapping({ uptrend_exposure_pct: 50 }), guiStrats).ok, true)
  })

  check('G-N23 (validateStrategy) 새틀라이트는 tp2 필수 · 코어 상수만 null 허용 (5회차 X3)', () => {
    const base = { ...SEED_STRATEGIES['turtle-20d-breakout'] }
    assert.equal(sf.validateStrategy({ ...base, take_profit_2_pct: null }).ok, false)
    assert.equal(sf.validateStrategy({ ...base, take_profit_2_pct: 12 }).ok, true)
    assert.equal(sf.validateStrategy({ ...SEED_STRATEGIES['core-monthly-factor'] }).ok, true)
    // DOWNTREND 는 저장 자체를 거부한다 (§③-3 · 이중 방어).
    assert.equal(sf.validateStrategy({ ...base, allowed_regimes: ['DOWNTREND'] }).ok, false)
  })

  check('G-AC2 종목당 상한값 사본이 일치하고 20 이다 (후보 AC · 드리프트 측정)', () => {
    // ⛔ "셋이 서로 같다" 만 재지 마라 — 셋이 함께 50 으로 바뀌어도 초록이 된다(대리 지표).
    //    **값 20 자체**를 단언한다.
    const EXPECTED = 20
    assert.equal(sf.MAX_POSITION_SIZE_PCT, EXPECTED, 'GUI 컴파일 산출물의 상한이 20 이 아니다 (build:main 미반영일 수 있다)')

    // ★ **리포 전역으로 잰다 — 한 파일만 grep 하면 제3의 파일에 리터럴이 생기는 것을 못 잡는다**
    //   (불변식 2 = "정확히 2벌"). 성질을 직접 재는 형태다.
    //   `git grep --untracked` 를 쓰는 이유: **미추적 신규 파일까지 본다**(사본은 커밋 전에
    //   태어난다). `.gitignore` 대상은 자동으로 빠지므로 빌드 산출물이 사본으로 세어지지
    //   않는다 — 후보 AD 가 `G-D5 ⓒ` 에서 지불한 것과 같은 축이다.
    //   ⛔ `--untracked` 를 빼지 마라 · ⛔ `--no-index` 를 붙이지 마라(추적 원본이 무시로 판정된다).
    const grep = spawnSync(
      'git',
      [
        'grep', '-nI', '--untracked', '-E',
        '(const|let|var)[[:space:]]+MAX_POSITION_SIZE_PCT[[:space:]]*=[[:space:]]*[0-9]+',
        '--', '*.mjs', '*.js', '*.ts', '*.tsx', '*.mts', '*.cts',
      ],
      { cwd: REPO_ROOT_PATH, encoding: 'utf8' },
    )
    // 적중 0건이면 exit 1 이다 — 그때도 아래 deepEqual 이 빨개진다(조용히 초록이 되지 않는다).
    assert.ok(grep.status === 0 || grep.status === 1, `git grep 실행 실패 (status ${grep.status}): ${grep.stderr}`)
    const declSites = (grep.stdout ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      // test-gate.mjs 자체는 제외한다 — 이 게이트의 패턴 문자열이 여기 있다(`G-D5 ⓒ` 와 같은 규약).
      .filter((line) => !line.startsWith('scripts/test-gate.mjs:'))
      .map((line) => {
        const [rel] = line.split(':')
        return { rel, value: Number(/=[^0-9]*([0-9]+)/.exec(line)[1]) }
      })
    assert.deepEqual(
      declSites.map((d) => d.rel).sort(),
      ['gui/main/strategyFile.ts', 'scripts/apply-plan.mjs'],
      `상한 선언은 정확히 2벌이어야 한다 (불변식 2): ${JSON.stringify(declSites)}`,
    )
    for (const d of declSites) assert.equal(d.value, EXPECTED, `${d.rel} 의 상한이 ${EXPECTED} 이 아니다`)

    // 표시 문구(렌더러 소스)도 같은 숫자를 보여야 한다 — 화면이 거짓말하면 사용자가 저장에서 막힌다.
    const viewSrc = readFileSync(
      join(REPO_ROOT_PATH, 'gui', 'renderer', 'src', 'components', 'StrategiesView.tsx'),
      'utf8',
    )
    const hint = /\['position_size_pct',\s*'[^']*',\s*'([^']*)'\]/.exec(viewSrc)
    assert.ok(hint, 'StrategiesView 의 position_size_pct 힌트를 찾지 못했다')
    // ⛔ `includes('20')` 으로 재지 마라 — `'0 이상 200 이하'` 도 통과한다.
    assert.match(hint[1], new RegExp(`\\b${EXPECTED}\\b`), `힌트 문구에 상한 ${EXPECTED} 이 없다: ${hint[1]}`)

    // LLM 경로(휴면 중인 장전 브리핑)의 프롬프트도 같은 숫자를 말해야 한다 — 어긋나면 재개일에
    // `trade-strategist` 가 옛 값으로 계획을 만들고 apply-plan 이 그날 계획을 통째로 거부한다.
    const promptSrc = readFileSync(join(REPO_ROOT_PATH, '.claude', 'agents', 'trade-strategist.md'), 'utf8')
    assert.match(promptSrc, new RegExp(`종목당 상한 ${EXPECTED}%`), `trade-strategist 프롬프트의 상한이 ${EXPECTED}% 가 아니다`)
  })

  check('G-AC3 ★★ validateStrategy 가 종목당 상한 초과를 거부한다 (후보 AC · 하한 0 은 유지)', () => {
    const base = { ...SEED_STRATEGIES['turtle-20d-breakout'] }
    assert.equal(sf.validateStrategy({ ...base, position_size_pct: 20 }).ok, true, '경계값 20 이 거부됐다')
    // 역주입 — 경계 바로 위
    const over = sf.validateStrategy({ ...base, position_size_pct: 20.1 })
    assert.equal(over.ok, false, '20.1 이 통과했다')
    assert.match(over.error, /20/, '사유에 상한값이 없다 — 사용자가 얼마까지인지 모른다')
    assert.equal(sf.validateStrategy({ ...base, position_size_pct: 100 }).ok, false, '100% 집중이 통과했다')
    // 하한은 그대로 0 이다 — 코어 전략이 0 이라 여기를 올리면 코어가 저장 불가가 된다.
    assert.equal(sf.validateStrategy({ ...SEED_STRATEGIES['core-monthly-factor'] }).ok, true, '코어(0%)가 거부됐다')
    assert.equal(sf.validateStrategy({ ...base, position_size_pct: -1 }).ok, false, '음수가 통과했다')
    // ⛔ 거부는 clamp 가 아니다 — 성공 케이스의 값이 고쳐지지 않았는지 확인한다.
    const kept = sf.validateStrategy({ ...base, position_size_pct: 20 })
    assert.equal(kept.value.position_size_pct, 20, '값이 조용히 바뀌었다 — clamp 금지(불변식 1)')
  })

  check('G-N26 ★★ writeMapping 은 자금 몫 2필드를 지우지 않는다 (money · 통째 대체는 실패한다)', () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'write-mapping-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
    try {
      writeFileSync(
        join(dataRoot, 'state', 'settings.json'),
        JSON.stringify({
          updatedAt: new Date().toISOString(),
          settings: {
            id: 1,
            uptrend_strategy_key: 'turtle-20d-breakout',
            sideways_strategy_key: 'rsi2-pullback',
            correction_strategy_key: 'bollinger-lower-reversion',
            core_pct: 30,
            satellite_pct: 70,
          },
        }),
      )
      const v = sf.validateMapping(mapping({ uptrend_strategy_keys: ['rsi2-pullback'] }), guiStrats)
      assert.equal(v.ok, true, v.error)
      sf.writeMapping(dataRoot, v.value)

      const saved = JSON.parse(readFileSync(join(dataRoot, 'state', 'settings.json'), 'utf8')).settings
      // ③ 소유 자금 배분이 살아 있어야 한다 — 사라지면 capitalPcts 가 미설정 모드로 떨어지고
      // 코어 예산 0 = 월간 코어가 한 건도 안 열린다.
      assert.equal(saved.core_pct, 30, '코어 몫이 사라졌다 — 통째 대체 구현이다')
      assert.equal(saved.satellite_pct, 70, '새틀라이트 몫이 사라졌다')
      assert.equal(capitalPcts(saved).unsetFallback, false, 'capitalPcts 가 미설정 모드로 떨어졌다')
      assert.deepEqual(saved.uptrend_strategy_keys, ['rsi2-pullback'], '매핑이 갱신되지 않았다')
      assert.equal(saved.sideways_exposure_pct, 100)
      // 폐기 유예 중인 옛 단수 키도 함께 지워지지 않는다.
      assert.equal(saved.uptrend_strategy_key, 'turtle-20d-breakout')

      // 파일이 없으면 매핑만 써도 통과한다 (fail-safe).
      const empty = mkdtempSync(join(tmpdir(), 'write-mapping-empty-'))
      try {
        sf.writeMapping(empty, v.value)
        const only = JSON.parse(readFileSync(join(empty, 'state', 'settings.json'), 'utf8')).settings
        assert.deepEqual(only.correction_strategy_keys, ['bollinger-lower-reversion'])
      } finally {
        rmSync(empty, { recursive: true, force: true })
      }
    } finally {
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })
}

// ---------------------------------------------------------------------------
// ④ 마이그레이션 0017 (G-N11c · G-N14 · G-N15 · G-N15b · G-N23 sql)
//
// 실행 가능한 Postgres 가 없으므로 **SQL 텍스트**를 본다 — `test-supabase-mirror.mjs` 가
// 마이그레이션을 잠그는 방식과 같다. 조항이 통째로 빠지면 여기서 잡힌다.
// ---------------------------------------------------------------------------
console.log('\n스펙 ④ — 마이그레이션 0017 (G-N11c · G-N14 · G-N15 · G-N15b · G-N23 sql)')
{
  const sqlPath = join(REPO_ROOT_PATH, 'supabase', 'migrations', '0017_multi_strategy_settings.sql')
  const sql = readFileSync(sqlPath, 'utf8')

  check('G-N14 옛 단일 값이 배열로 승계된다 (coalesce 라 재실행 안전)', () => {
    for (const p of ['uptrend', 'sideways', 'correction']) {
      assert.match(
        sql,
        new RegExp(`${p}_strategy_keys\\s*=\\s*coalesce\\(${p}_strategy_keys,\\s*array\\[${p}_strategy_key\\]\\)`),
        `${p} 승계 UPDATE 가 없다 — 마이그레이션 후 배열이 비어 CHECK 에 걸린다`,
      )
      assert.match(sql, new RegExp(`alter column ${p}_strategy_keys\\s+set not null`), `${p}_strategy_keys NOT NULL 없음`)
    }
    // 배열에는 default 를 주지 않는다 — 사용자가 명시적으로 편집해야 하는 필드다.
    assert.doesNotMatch(sql, /alter column \w+_strategy_keys\s+set default/, '배열 default 가 정책 변경을 감춘다')
  })

  check('G-N15b ★★ 빈 배열 CHECK — coalesce 없이는 `{}` 가 통과한다 (5회차 X6)', () => {
    // array_length('{}', 1) 은 NULL 이고 CHECK 는 NULL 을 FALSE 로 보지 않는다.
    for (const p of ['uptrend', 'sideways', 'correction']) {
      assert.match(
        sql,
        new RegExp(`check \\(coalesce\\(array_length\\(${p}_strategy_keys, 1\\), 0\\) >= 1\\)`),
        `${p} 빈 배열 CHECK 가 coalesce 없이 걸려 있다`,
      )
    }
  })

  check('G-N15 FK 트리거 — 배열 원소가 strategies 에 없으면 저장이 거부된다', () => {
    assert.match(sql, /create or replace function public\.check_strategy_keys_exist\(\) returns trigger/)
    for (const p of ['uptrend', 'sideways', 'correction']) {
      assert.match(sql, new RegExp(`foreach k in array new\\.${p}_strategy_keys`), `${p} 배열이 검사에서 빠졌다`)
    }
    assert.match(sql, /before insert or update on public\.settings/, 'INSERT·UPDATE 양쪽에 안 걸렸다')
    assert.match(sql, /execute function public\.check_strategy_keys_exist\(\)/)
  })

  check('G-N11c 코어 상수 시딩 — 없으면 코어 편성이 전부 exit 1 이다 (§8.2 FK)', () => {
    assert.match(sql, /insert into public\.strategies[\s\S]*'core-monthly-factor'/, '코어 상수 시딩이 없다')
    assert.match(sql, /on conflict \(strategy_key\) do nothing/, '재실행 안전하지 않다')
    // 값은 seed-strategies.mjs 와 **정확히 일치**해야 한다 — 갈라지면 로컬 SSOT 와 미러가 다르다.
    const core = SEED_STRATEGIES['core-monthly-factor']
    assert.equal(core.stop_loss_pct, -8.0)
    assert.equal(core.take_profit_2_pct, null)
    assert.match(sql, /0, 0, -8\.0, 0\.01, null, 0\.01, -5\.0, true/, 'SQL 시딩 값이 로컬 상수와 다르다')
  })

  check('G-N23 (sql) exposure_pct 는 int 다 — numeric 이면 50.5 가 DB 를 통과한다', () => {
    for (const p of ['uptrend', 'sideways', 'correction']) {
      assert.match(sql, new RegExp(`${p}_exposure_pct\\s+int`), `${p}_exposure_pct 가 int 가 아니다`)
      assert.match(sql, new RegExp(`check \\(${p}_exposure_pct\\s+between 0 and 100\\)`), `${p} 범위 CHECK 없음`)
      assert.match(sql, new RegExp(`check \\(${p}_max_positions\\s+>= 0\\)`), `${p}_max_positions CHECK 없음`)
    }
    assert.doesNotMatch(sql, /_exposure_pct\s+numeric/, 'numeric 이면 소수가 조용히 반올림 저장된다')
  })

  check('0017 은 자기 버전을 기록한다 (미러가 원격 버전을 읽어 미적용분만 고른다)', () => {
    assert.match(sql, /insert into public\.schema_version \(version\) values \(17\)/)
    assert.match(sql, /notify pgrst, 'reload schema'/)
  })
}

// ---------------------------------------------------------------------------
// ④ 리뷰 반환분 (2026-09-03) — 시딩 누락 키 병합 · GUI 배열 부재 방어 (G-N27~G-N34)
//
// **반환 사유(뿌리 하나):** 예전 `ensureLocalSeed` 는 파일이 있으면 손도 대지 않았다
// (`existsSync` → kept). 그래서 ④ 가 새로 요구하는 settings 9필드와 `core-monthly-factor`
// 상수가 **기존 설치에 영원히 도달하지 않는다** — 미러는 push 전용이라 `0017` 의 DB 승계도
// 데몬에 닿지 않는다(로컬 파일이 SSOT). 결과는 셋: GUI 렌더 크래시(배열 순회) ·
// `resolveActiveStrategies` fail-closed 로 신규 진입 0 · `apply-plan` §8.2 FK 로 계획 exit 1.
//
// **임시 STOCK_ROOT 에서 자식 프로세스로 돌린다** — `paths.mjs` 의 `DATA_ROOT` 는 모듈 로드
// 시점에 굳으므로 in-process 로 부르면 **실제 `state/` 를 건드린다**(CLAUDE.md 함정).
//
// 라벨이 `G-N` 이 아닌 이유: 스펙 §15.1 에 없는 케이스다(리뷰 반환분 · 편입은 기획자 판정).
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// `ensureLocalSeed` 하네스 (④ G-N27~G-N34 · ⑤ S6 G-D41·G-D45* 가 공유한다)
//
// **임시 STOCK_ROOT 에서 자식 프로세스로 돌린다** — `paths.mjs` 의 `DATA_ROOT` 는 모듈 로드
// 시점에 굳으므로 in-process 로 부르면 **실제 `state/` 를 건드린다**(CLAUDE.md 함정).
// ---------------------------------------------------------------------------
const seedModUrl = pathToFileURL(join(REPO_ROOT_PATH, 'scripts', 'seed-strategies.mjs')).href

/**
 * 픽스처 값이 이것이면 파일 대신 **디렉터리**를 만든다 — `readJSON` 이 파싱이 아닌 이유로
 * 던지는 경로(EISDIR/EACCES)를 실물로 재현하는 유일한 방법이다 (Z-3 W4 · `G-Z4` ⓓ).
 * 반환값에서도 같은 표시로 돌아온다(디렉터리는 `readFileSync` 가 던지므로 문자열이 없다).
 */
const SEED_DIR = '<<DIR>>'

/** 임시 루트에 파일을 깔고 자식에서 `ensureLocalSeed()` 1회 · 결과 파일을 되돌린다. */
const runSeed = (files) => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'seed-merge-'))
  mkdirSync(join(dataRoot, 'state'), { recursive: true })
  for (const [name, body] of Object.entries(files)) {
    if (body === SEED_DIR) {
      mkdirSync(join(dataRoot, 'state', name), { recursive: true })
      continue
    }
    const raw = typeof body === 'string' ? body : JSON.stringify(body, null, 2)
    writeFileSync(join(dataRoot, 'state', name), raw)
  }
  try {
    const r = spawnSync(
      process.execPath,
      [
        '-e',
        `import(${JSON.stringify(seedModUrl)}).then((m) => {` +
          'const logs = []; const r = m.ensureLocalSeed((x) => logs.push(x)); ' +
          'console.log(JSON.stringify({ filled: r.filled, removed: r.removed, logs })) })',
      ],
      { env: { ...process.env, STOCK_ROOT: dataRoot }, encoding: 'utf8' },
    )
    const readState = (name) => {
      const f = join(dataRoot, 'state', name)
      if (!existsSync(f)) return null
      // 디렉터리면 바이트가 없다 — 덮이지 않았음을 이 표시로 단언한다(`G-Z4` ⓓ).
      return statSync(f).isDirectory() ? SEED_DIR : readFileSync(f, 'utf8')
    }
    return {
      code: r.status,
      out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(),
      filled: r.status === 0 ? JSON.parse(String(r.stdout).trim()).filled : null,
      removed: r.status === 0 ? JSON.parse(String(r.stdout).trim()).removed : null,
      logs: r.status === 0 ? JSON.parse(String(r.stdout).trim()).logs : null,
      settingsRaw: readState('settings.json'),
      strategiesRaw: readState('strategies.json'),
    }
  } finally {
    rmSync(dataRoot, { recursive: true, force: true })
  }
}

console.log('\n스펙 ④ 리뷰 반환 — 시딩 누락 키 병합 · GUI 배열 부재 방어 (G-N27~G-N34)')
{

  /** 기존 설치 재현 — 단수 키 3개뿐인 실측 shape (2026-09-03 `state/settings.json`). */
  const legacySettings = (over = {}) => ({
    updatedAt: '2026-08-18T00:57:26.424Z',
    settings: {
      id: 1,
      uptrend_strategy_key: 'turtle-20d-breakout',
      sideways_strategy_key: 'rsi2-pullback',
      correction_strategy_key: 'bollinger-lower-reversion',
      ...over,
    },
  })
  const legacyStrategies = (over = {}) => ({
    updatedAt: '2026-08-18T00:57:26.421Z',
    strategies: {
      'turtle-20d-breakout': { ...SEED_STRATEGIES['turtle-20d-breakout'], ...over },
      'rsi2-pullback': SEED_STRATEGIES['rsi2-pullback'],
      'bollinger-lower-reversion': SEED_STRATEGIES['bollinger-lower-reversion'],
    },
  })

  check('G-N27 ★★ 기존 설치의 누락 9필드가 채워진다 (없으면 그날부터 신규 진입 0)', () => {
    const r = runSeed({ 'settings.json': legacySettings(), 'strategies.json': legacyStrategies() })
    assert.equal(r.code, 0, `시딩이 실패했다: ${r.out}`)
    const s = JSON.parse(r.settingsRaw).settings
    for (const pfx of ['uptrend', 'sideways', 'correction']) {
      assert.ok(Array.isArray(s[`${pfx}_strategy_keys`]), `${pfx}_strategy_keys 가 안 채워졌다`)
      assert.ok(Number.isInteger(s[`${pfx}_max_positions`]), `${pfx}_max_positions 가 안 채워졌다`)
      assert.ok(Number.isInteger(s[`${pfx}_exposure_pct`]), `${pfx}_exposure_pct 가 안 채워졌다`)
    }
    assert.equal(s.uptrend_max_positions, 5)
    assert.equal(s.sideways_max_positions, 3)
    assert.equal(s.correction_max_positions, 2)
    assert.equal(s.uptrend_exposure_pct, 100)
  })

  check('G-N28 ★★ 사용자 편집값은 보존된다 — 있는 키는 값이 무엇이든 안 건드린다 (money)', () => {
    // 자금 몫을 되돌리면 사용자가 정한 배분이 사라지고, max_positions 를 기본값으로
    // "고치면" 상한이 2 → 5 로 **완화**된다 (기본값이 대개 가장 느슨한 값이다).
    // ⭐ `correction_max_positions: 0` 은 **유효값이면서 falsy** 다 (Z-4 ⓐ) —
    //    `loadSettings::intOrKeep` 의 허용 범위가 0~100 이고(`engine/state.mjs:152`)
    //    `0` 은 "그 국면 신규 진입 금지" 다. 기본값 `2` 로 "고치면" **위험 축에서 완화**다.
    //    ⛔ 이 줄을 truthy 로 바꾸지 마라 — 보존 판정식을 `!target[k]` 로 뒤집는 회귀를
    //    이 게이트가 **직접** 잡는 유일한 근거가 사라진다(전에는 `G-N31` 이 우연히 잡았다).
    const r = runSeed({
      'settings.json': legacySettings({
        core_pct: 40,
        satellite_pct: 60,
        uptrend_max_positions: 2,
        sideways_exposure_pct: 30,
        correction_max_positions: 0,
      }),
      'strategies.json': legacyStrategies(),
    })
    assert.equal(r.code, 0, `시딩이 실패했다: ${r.out}`)
    const s = JSON.parse(r.settingsRaw).settings
    assert.equal(s.core_pct, 40, '자금 몫이 덮였다')
    assert.equal(s.satellite_pct, 60, '자금 몫이 덮였다')
    assert.equal(s.uptrend_max_positions, 2, '사용자 상한이 기본값으로 완화됐다')
    assert.equal(s.sideways_exposure_pct, 30, '사용자 노출 상한이 완화됐다')
    assert.equal(s.correction_max_positions, 0, 'falsy 유효값(0)이 기본값 2 로 완화됐다')
    assert.ok(!r.filled.includes('correction_max_positions'), 'falsy 유효값을 "부재" 로 보고 채웠다')
    assert.ok(!r.filled.includes('uptrend_max_positions'), '있는 키를 채웠다고 보고했다')
    assert.ok(r.filled.includes('uptrend_strategy_keys'), '없는 키를 안 채웠다')
  })

  check('G-N29 배열은 옛 단수 키를 승계한다 (0017 절차 2 와 같은 규칙)', () => {
    // ⚠️ ⑤ §9.3.4 개정 — 승계 계약(*"단수 키를 시딩 기본값으로 덮지 않는다"*)만 잠그고
    //    **키를 실재 키로 바꿨다.** 이 게이트의 표적은 승계 하나이고 키 이름과 무관하다.
    // ℹ️ 11회차 정정 — 3회차 주석은 *"`'my-custom'` 은 규칙 10 이 제거한다"* 였는데, 그것은
    //    **규칙 10 의 결함을 서술한 것**이었다(판정 원천이 `STRATEGIES` 상수였다). 지금은
    //    파일 맵이 원천이라 커스텀 키도 살아남는다 — 그 축은 `G-D45h` 가 소유한다.
    const r = runSeed({
      'settings.json': legacySettings({ uptrend_strategy_key: 'turtle-20d-breakout' }),
      'strategies.json': legacyStrategies(),
    })
    assert.equal(r.code, 0, `시딩이 실패했다: ${r.out}`)
    const s = JSON.parse(r.settingsRaw).settings
    assert.deepEqual(s.uptrend_strategy_keys, ['turtle-20d-breakout'], '단수 키 편집이 시딩 기본으로 덮였다')
    assert.deepEqual(s.sideways_strategy_keys, ['rsi2-pullback'])
  })

  check('G-N30 ★★ core-monthly-factor 가 백필된다 — 없으면 §8.2 FK 로 그날 계획이 통째로 거부된다', () => {
    const r = runSeed({
      'settings.json': legacySettings(),
      'strategies.json': legacyStrategies({ max_positions: 9 }),
    })
    assert.equal(r.code, 0, `시딩이 실패했다: ${r.out}`)
    const st = JSON.parse(r.strategiesRaw).strategies
    assert.deepEqual(
      st['core-monthly-factor'],
      SEED_STRATEGIES['core-monthly-factor'],
      '코어 상수가 백필되지 않았거나 값이 갈라졌다',
    )
    assert.equal(st['turtle-20d-breakout'].max_positions, 9, '기존 전략의 편집값이 덮였다')
  })

  check('G-N31 채울 것이 없으면 다시 쓰지 않는다 (updatedAt 보존 = 부팅마다 무해)', () => {
    // ⚠️ **약화 금지 — falsy 보존의 이중 방어다.** `SEED_SETTINGS.core_pct` 는 `0` 이라,
    //    `fillMissing` 의 조건이 `!target[k]` 로 뒤집히면 이 픽스처는 `filled` 가 비지 않아
    //    여기서도 빨개진다. 1차 방어는 `G-N28`(`correction_max_positions: 0`)이고 이쪽은 그
    //    짝이다 — 둘 중 하나를 truthy 로 "정리" 하면 방어가 한 겹 사라진다.
    const r = runSeed({
      'settings.json': { updatedAt: 'KEEP-ME', settings: { ...SEED_SETTINGS } },
      'strategies.json': { updatedAt: 'KEEP-ME-2', strategies: { ...SEED_STRATEGIES } },
    })
    assert.equal(r.code, 0, `시딩이 실패했다: ${r.out}`)
    assert.deepEqual(r.filled, [], '채울 것이 없는데 채웠다')
    assert.equal(JSON.parse(r.settingsRaw).updatedAt, 'KEEP-ME', '쓸 것이 없는데 파일을 다시 썼다')
    assert.equal(JSON.parse(r.strategiesRaw).updatedAt, 'KEEP-ME-2', '쓸 것이 없는데 파일을 다시 썼다')
  })

  check('G-N32 ★★ 손상 JSON 은 덮어쓰지 않는다 (복구 가능한 사용자 데이터 · 로더가 fail-closed)', () => {
    const broken = '{ "settings": { "id": 1, '
    const r = runSeed({ 'settings.json': broken, 'strategies.json': legacyStrategies() })
    assert.equal(r.code, 0, `데몬 부팅 경로가 죽었다 — 그날 손절 감시가 0 이 된다: ${r.out}`)
    assert.equal(r.settingsRaw, broken, '손상 파일을 덮어썼다 — 복구 경로가 사라진다')
    // 한쪽이 손상이어도 다른 파일의 보강은 계속된다.
    assert.ok(JSON.parse(r.strategiesRaw).strategies['core-monthly-factor'], '한쪽 손상이 다른 쪽을 막았다')
  })

  check('G-N33 시딩 기본값은 loadSettings 의 부재 승계와 같은 상수다 (승계 규칙 이중화 금지)', () => {
    // 두 곳이 갈라지면 "파일에 적힌 값" 과 "읽을 때 승계하는 값" 이 달라진다 — ④ §4.2.
    for (const pfx of ['uptrend', 'sideways', 'correction']) {
      assert.equal(
        SEED_SETTINGS[`${pfx}_max_positions`],
        MAX_POSITIONS_DEFAULT[pfx],
        `${pfx}_max_positions 기본값이 loadSettings 와 갈라졌다`,
      )
      assert.equal(
        SEED_SETTINGS[`${pfx}_exposure_pct`],
        EXPOSURE_PCT_DEFAULT,
        `${pfx}_exposure_pct 기본값이 loadSettings 와 갈라졌다`,
      )
      // ⑤ S6 — 신규 설치 기본 배열은 국면당 1~3전략이다(§10.2). 단수 키는 **첫 원소**여야
      // 한다 — 두 값이 갈라지면 미러가 push 하는 표시값과 데몬이 읽는 배열이 어긋난다.
      assert.equal(SEED_SETTINGS[`${pfx}_strategy_keys`][0], SEED_SETTINGS[`${pfx}_strategy_key`])
    }
    assert.equal(SEED_SETTINGS.core_pct, 0, '자금 몫 기본 0 은 안전장치다')
    assert.equal(SEED_SETTINGS.satellite_pct, 0, '자금 몫 기본 0 은 안전장치다')
  })

  check('G-N34 ★★ GUI 는 배열 부재에서 크래시하지 않는다 (2층 · 크래시하면 START 경로가 사라진다)', () => {
    // 렌더러 컴파일 산출물은 리포에 없어(dist 는 gitignore) 소스를 본다. 지키는 것은
    // "세 지점이 전부 keysOf 를 거친다" — 하나라도 직접 순회로 돌아가면 여기서 잡힌다.
    const src = readFileSync(
      join(REPO_ROOT_PATH, 'gui', 'renderer', 'src', 'components', 'StrategiesView.tsx'),
      'utf8',
    )
    assert.ok(src.includes('function keysOf('), 'keysOf 방어 헬퍼가 없다')
    assert.ok(src.includes('Array.isArray(v) ? v : []'), 'keysOf 가 배열 여부를 보지 않는다')
    assert.ok(src.includes('for (const k of keysOf('), 'mappedKeys 가 배열을 직접 순회한다')
    assert.ok(src.includes('[...keysOf(m, '), 'mappingDraftFrom 이 배열을 직접 스프레드한다')
    assert.ok(src.includes('keysOf(state.mapping, regime)'), '렌더 루프가 배열을 직접 읽는다')
    assert.ok(src.includes('brokenRegimes.length > 0'), '깨진 shape 안내 문구가 없다')
    // 수치 필드도 같은 축 — 값이 빠지면 화면에 "undefined종" 이 뜬다.
    assert.ok(src.includes('function numText('), '수치 부재 표시 방어가 없다')
  })
}

// ---------------------------------------------------------------------------
// 스펙 Z-2 — 08:30 브리핑 파이프라인의 로컬 SSOT 시딩 (G-Z1 · G-Z2)
//
// 닫는 창: ④ 급 스키마 추가를 배포한 뒤 데몬이 한 번도 뜨지 않은 아침이면
// `state/strategies.json` 에 `core-monthly-factor` 가 없어 `apply-plan` §8.2 FK 가
// 그날 계획을 통째로 exit 1 시킨다(새틀라이트까지).
// ---------------------------------------------------------------------------
console.log('\n스펙 Z-2 — 브리핑 경로 로컬 SSOT 시딩 (G-Z1 · G-Z2)')

check('G-Z1 ★★ build-plan 은 KIS 에 닿기 전에 로컬 SSOT 를 시딩한다', () => {
  // 빈 루트다 — `state/` 를 미리 만들지 않는다(만들면 "첫 실행에만 나는" 결함을 덮는다).
  const root = mkdtempSync(join(tmpdir(), 'buildplan-z1-'))
  try {
    const r = spawnSync(
      process.execPath,
      [join(REPO_ROOT_PATH, 'scripts', 'build-plan.mjs'), '--candidates', join(root, 'nope.json')],
      { env: { ...process.env, STOCK_ROOT: root }, encoding: 'utf8', timeout: 30_000 },
    )
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
    // regime.json 부재로 멈춘다 = KIS 호출·후보 파일 읽기 이전 지점이다. 여기서 안 멈추면
    // 이 테스트 자체가 실계좌 호출을 낸다.
    assert.equal(r.status, 1, `regime.json 단계에서 멈춰야 한다: ${out}`)
    assert.match(out, /regime\.json/)
    const stratPath = join(root, 'state', 'strategies.json')
    assert.ok(existsSync(stratPath), `시딩이 돌지 않았다: ${out}`)
    assert.deepEqual(
      JSON.parse(readFileSync(stratPath, 'utf8')).strategies['core-monthly-factor'],
      SEED_STRATEGIES['core-monthly-factor'],
      '코어 상수가 시딩 상수와 다르다 — §8.2 FK 가 여전히 계획을 거부한다',
    )
    assert.ok(existsSync(join(root, 'state', 'settings.json')), 'settings.json 이 시딩되지 않았다')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

check('G-Z2 ★★ 두 진입점 모두 pid 락 안쪽에서 · 발동 조건 판정보다 먼저 시딩한다', () => {
  // ⚠️ core-monthly 는 spawn 으로 검사하지 않는다. `due` 가 `monthKeyOf(nextTradingDay(now))`
  //    로 갈려서 월말 실행·자정 경계에서 부모와 자식의 판정이 어긋나면 due 분기로 들어가
  //    **KIS 594회를 실계좌로 소비한다**(스펙 Z-2 §D G-Z2 하드 제약). 소스 순서를 단언한다.
  const cm = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'core-monthly.mjs'), 'utf8')
  const cmMain = cm.slice(cm.indexOf('async function main()'))
  const cmLock = cmMain.indexOf('acquireBuildPlanLock()')
  const cmSeed = cmMain.indexOf('ensureLocalSeed(')
  const cmRefresh = cmMain.indexOf('await maybeMonthlyCoreRefresh(')
  assert.ok(cmLock >= 0 && cmSeed >= 0 && cmRefresh >= 0, 'core-monthly main() 의 세 호출 중 하나가 없다')
  assert.ok(cmLock < cmSeed, '시딩이 pid 락 밖이다 — 데몬과 동시 쓰기가 열린다')
  assert.ok(cmSeed < cmRefresh, '시딩이 발동 조건 판정 뒤다 — 트리거일이 아닌 날엔 시딩이 돌지 않는다')

  // build-plan 은 G-Z1 이 실물로 확인하지만, "락 안쪽" 은 spawn 으로 관측되지 않는다.
  const bp = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'build-plan.mjs'), 'utf8')
  const bpMain = bp.slice(bp.indexOf('async function main()'))
  const bpLock = bpMain.indexOf('acquireBuildPlanLock()')
  const bpSeed = bpMain.indexOf('ensureLocalSeed(')
  // ★ 부재 가드가 없으면 -1 < seedIdx 가 참이라, 락이 헬퍼로 감싸지거나 이름이 바뀐 순간
  //   순서 단언이 **조용히 무력화**된다 (cm 쪽과 같은 형태로 맞춘다).
  assert.ok(bpLock >= 0 && bpSeed >= 0, 'build-plan main() 의 락·시딩 호출 중 하나가 없다')
  assert.ok(bpLock < bpSeed, 'build-plan 의 시딩이 pid 락 밖이다')

  // apply-plan 은 반대 방향이다 — 시딩이 **없어야** 한다(G-Z3 이 거동으로 잠근다).
  assert.doesNotMatch(
    readFileSync(join(REPO_ROOT_PATH, 'scripts', 'apply-plan.mjs'), 'utf8'),
    /ensureLocalSeed/,
    'apply-plan 이 시딩한다 — 마지막 게이트가 자기 검증 대상을 만든다',
  )
})

// ---------------------------------------------------------------------------
// 스펙 Z-3 — 시딩의 3분기 구분선 · seed CLI pid 가드 (G-Z4 · G-Z5)
//
// 2026-09-09 사용자 판정: **부재는 물질화 · 빈 배열은 유지 · 읽기 실패는 무접촉.** 코드는
// 이미 그렇게 돈다 — 여기서 잠그는 것은 **구분선 자체**다. 빈 배열을 채우면 사용자가 명시적으로
// 비운 상태가 소리 없이 되살아나고(2026-09-04 판정 위반), 부재를 fail-closed 로 만들면 스키마를
// 얹은 날 아침 전 사용자의 매매가 멈춘다(`Z-2` 유형).
// ---------------------------------------------------------------------------
console.log('\n스펙 Z-3 — 시딩 3분기 구분선 · seed CLI pid 가드 (G-Z4 · G-Z5)')

{
  /** ④ shape 에 도달하지 않은 파일 — 단수·복수 전략 키가 **둘 다 없다**. */
  const bareSettings = (over = {}) => ({
    updatedAt: 'Z4-KEEP',
    settings: { id: 1, core_pct: 40, satellite_pct: 60, ...over },
  })
  const fullStrategies = () => ({ updatedAt: 'Z4-KEEP-2', strategies: { ...SEED_STRATEGIES } })
  const REGIMES = ['uptrend', 'sideways', 'correction']

  check('G-Z4 ★★ 시딩의 3분기 구분선 — 부재는 물질화 · 빈 배열은 유지 · 읽기 실패는 무접촉', () => {
    // ⓐ 부재(undefined) → 출하 기본 배열로 물질화한다. 안 채우면 GUI 전략 탭이 렌더 크래시하고
    //    `resolveActiveStrategies` 가 fail-closed 로 접혀 그날 신규 진입이 0 이 된다(④ §4B).
    {
      const r = runSeed({ 'settings.json': bareSettings(), 'strategies.json': fullStrategies() })
      assert.equal(r.code, 0, `시딩이 실패했다: ${r.out}`)
      const s = JSON.parse(r.settingsRaw).settings
      for (const p of REGIMES) {
        assert.deepEqual(
          s[`${p}_strategy_keys`],
          SEED_SETTINGS[`${p}_strategy_keys`],
          `${p}_strategy_keys 가 출하 기본으로 물질화되지 않았다`,
        )
        assert.ok(r.filled.includes(`${p}_strategy_keys`), `${p}_strategy_keys 를 채우고도 보고하지 않았다`)
      }
      assert.equal(s.core_pct, 40, '있는 키를 덮었다')
      assert.ok(
        r.logs.some((l) => /보강/.test(l)),
        '파일을 고치고도 로그 1줄을 남기지 않았다 — 조용한 변경이다',
      )
    }

    // ⓑ 빈 배열([]) → **채우지 않는다.** `[]` 를 만드는 주체는 규칙 10 과 손편집뿐이고
    //    (GUI 는 `validateMapping` 이 빈 배열을 거부해 만들 수 없다) 그래서 그것은 부재가
    //    아니라 **기록된 상태**다. 채우면 2026-09-04 사용자 판정을 정면으로 뒤집는다.
    {
      const r = runSeed({
        'settings.json': bareSettings({ uptrend_strategy_keys: [] }),
        'strategies.json': fullStrategies(),
      })
      assert.equal(r.code, 0, `시딩이 실패했다: ${r.out}`)
      const s = JSON.parse(r.settingsRaw).settings
      assert.deepEqual(s.uptrend_strategy_keys, [], '빈 배열이 기본값으로 되살아났다')
      assert.ok(!r.filled.includes('uptrend_strategy_keys'), '빈 배열을 "부재" 로 보고 채웠다')
      // 빈 배열 하나가 다른 국면의 백필을 막지 않는다 (분기는 키 단위다).
      for (const p of ['sideways', 'correction']) {
        assert.deepEqual(s[`${p}_strategy_keys`], SEED_SETTINGS[`${p}_strategy_keys`], `${p} 백필이 막혔다`)
      }
    }

    // ⓒ 배열은 사용자 선택 · 단수 키는 부재 → 단수 키는 **출하 기본**이다.
    //    ⛔ 배열 첫 원소에서 파생하지 않는다 — 그 값의 소유자는 규칙 12 와 미러 가드 둘뿐이고,
    //    세 번째 소유자를 만들면 사용자가 고르지 않은 값이 웹에 사실처럼 뜬다.
    //    표시 축의 잔여(웹이 배열 대신 단수 키를 읽는다)는 백로그 `Z-1` 이 갖는다.
    {
      const chosen = {
        uptrend_strategy_keys: ['golden-cross-align'],
        sideways_strategy_keys: ['bollinger-lower-reversion'],
        correction_strategy_keys: ['golden-cross-align'],
      }
      const r = runSeed({ 'settings.json': bareSettings(chosen), 'strategies.json': fullStrategies() })
      assert.equal(r.code, 0, `시딩이 실패했다: ${r.out}`)
      const s = JSON.parse(r.settingsRaw).settings
      for (const p of REGIMES) {
        // 픽스처는 세 국면 모두 첫 원소가 출하 기본과 **다르다** — 파생 구현이면 여기서 갈린다.
        assert.notEqual(chosen[`${p}_strategy_keys`][0], SEED_SETTINGS[`${p}_strategy_key`])
        assert.equal(
          s[`${p}_strategy_key`],
          SEED_SETTINGS[`${p}_strategy_key`],
          `${p}_strategy_key 를 배열 첫 원소에서 파생했다 — 소유자가 셋이 된다`,
        )
        assert.deepEqual(s[`${p}_strategy_keys`], chosen[`${p}_strategy_keys`], '사용자 선택 배열을 건드렸다')
      }
    }

    // ⓓ 읽기 실패(디렉터리) → **무접촉.** 부팅 경로는 살고, 파일은 원문 그대로 남고,
    //    다른 파일의 보강은 계속된다. 라벨은 `읽기 실패` 여야 한다(Z-3 W4) — `파싱 실패` 는
    //    사람을 JSON 본문 쪽으로 잘못 보낸다.
    //    ℹ️ 2026-09-09 실측(Windows 10 · Node 20): 디렉터리 `readFileSync` 의 errno 는 `EISDIR`.
    //       다른 OS·권한 형태를 위해 코드 집합을 넓게 둔다.
    {
      const r = runSeed({ 'settings.json': SEED_DIR, 'strategies.json': fullStrategies() })
      assert.equal(r.code, 0, `데몬 부팅 경로가 죽었다 — 그날 손절 감시가 0 이 된다: ${r.out}`)
      assert.equal(r.settingsRaw, SEED_DIR, '읽기 실패한 자리를 덮어썼다 — 복구 경로가 사라진다')
      assert.ok(
        JSON.parse(r.strategiesRaw).strategies['core-monthly-factor'],
        '한쪽 읽기 실패가 다른 파일의 보강을 막았다',
      )
      const line = r.logs.find((l) => /읽기 실패/.test(l))
      assert.ok(line, `진단 라벨이 '읽기 실패' 가 아니다: ${JSON.stringify(r.logs)}`)
      assert.match(line, /EISDIR|EPERM|EACCES|EBUSY/, 'e.message 를 가공했다 — OS 오류 코드가 사라졌다')
    }

    // ⓔ 소스 — 값 단언이 못 보는 배선을 잡는다.
    {
      const src = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'seed-strategies.mjs'), 'utf8').replace(/\r\n/g, '\n')
      const i = src.indexOf('function fillMissing(')
      assert.ok(i >= 0, 'fillMissing 을 찾지 못했다 — 게이트가 조용히 무력해진다')
      const body = src.slice(i, src.indexOf('\n}\n', i))
      assert.match(body, /target\[k\] !== undefined/, 'fillMissing 이 "물리적 부재" 가 아닌 것으로 판정한다')
      assert.doesNotMatch(
        src,
        /_strategy_keys[^\n]{0,20}length === 0/,
        '배열 길이 기반 채움 분기가 생겼다 — 빈 배열이 기본값으로 되살아난다',
      )
    }
  })

  /** 임시 루트에 pid 파일만 깔고 **CLI 진입점**을 자식으로 돌린다 (`G-Z5`). */
  const runSeedCli = (pidFiles = {}) => {
    const root = mkdtempSync(join(tmpdir(), 'seed-cli-'))
    mkdirSync(join(root, 'state'), { recursive: true })
    for (const [name, pid] of Object.entries(pidFiles)) {
      writeFileSync(join(root, 'state', name), String(pid))
    }
    try {
      const r = spawnSync(process.execPath, [join(REPO_ROOT_PATH, 'scripts', 'seed-strategies.mjs')], {
        env: { ...process.env, STOCK_ROOT: root },
        encoding: 'utf8',
        timeout: 30_000,
      })
      return {
        code: r.status,
        out: `${r.stdout ?? ''}${r.stderr ?? ''}`,
        err: String(r.stderr ?? ''),
        files: readdirSync(join(root, 'state')).sort(),
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }

  check('G-Z5 ★★ seed CLI 는 데몬·계획 편성과 겹쳐 돌지 않는다 (lost update · 읽기 전용 판정)', () => {
    // 파일 쓰기는 원자적이라 찢어진 파일은 안 생긴다. 막는 것은 **lost update** 다 —
    // CLI 의 read-modify-write 사이에 GUI(`writeMapping`)나 데몬 부팅이 쓰면 그 편집이
    // 조용히 사라진다. CLI 는 사람이 손으로 치는 명령이라 거부가 즉시 도달한다(시끄러운 실패).

    // ⓐ 데몬이 살아 있으면 거부한다 — **아무것도 쓰지 않는다.**
    {
      const r = runSeedCli({ 'daemon.pid': process.pid })
      assert.equal(r.code, 1, `데몬 가동 중인데 시딩이 돌았다: ${r.out}`)
      assert.match(r.err, new RegExp(String(process.pid)), 'stderr 에 어느 pid 인지가 없다')
      assert.match(r.err, /STOP/, '복귀 경로(GUI STOP) 안내가 없다')
      assert.deepEqual(r.files, ['daemon.pid'], '거부하면서 파일을 썼다 — lost update 창이 그대로다')
    }

    // ⓑ 아무도 안 돌면 기존 동작 그대로다.
    {
      const r = runSeedCli()
      assert.equal(r.code, 0, `정상 실행이 막혔다: ${r.out}`)
      assert.deepEqual(r.files, ['settings.json', 'strategies.json'], `시딩이 돌지 않았다: ${r.out}`)
    }

    // ⓒ stale pid 는 없는 것으로 본다. ⛔ fail-closed 로 만들지 마라 — 크래시로 남은 파일
    //    하나가 사람이 손으로 치는 복구 명령을 영구히 막는다(`daemonPid.mjs` 규약과 같은 결).
    {
      // 리포 관례 — 존재하지 않는 pid 는 `999_999` 리터럴이다(G-20c·G-M22·G-D59 와 같다).
      // ⛔ spawn 으로 만든 죽은 pid 를 쓰지 마라 — OS 가 pid 를 재사용하면 드물게 흔들린다.
      const r = runSeedCli({ 'daemon.pid': 999_999 })
      assert.equal(r.code, 0, `stale 락에 막혔다 — fail-closed 는 이 축의 오답이다: ${r.out}`)
      assert.ok(r.files.includes('settings.json'), `stale 인데 시딩이 안 됐다: ${r.out}`)
    }

    // ⓓ 계획 편성 락도 같은 축이다 (`build-plan`·`core-monthly` 가 이 락 안쪽에서 시딩한다).
    {
      const r = runSeedCli({ 'build-plan.pid': process.pid })
      assert.equal(r.code, 1, `편성 중인데 시딩이 돌았다: ${r.out}`)
      assert.deepEqual(r.files, ['build-plan.pid'], '거부하면서 파일을 썼다')
    }

    // ⓔ 소스 — 가드는 **CLI 블록 안**에만 있다. `ensureLocalSeed` 안으로 옮기면
    //    `build-plan`·`core-monthly` 가 자기가 쥔 락에 자기가 막혀 08:30 계획이 통째로 죽는다.
    {
      const src = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'seed-strategies.mjs'), 'utf8').replace(/\r\n/g, '\n')
      const cliIdx = src.indexOf('if (process.argv[1] === fileURLToPath(import.meta.url))')
      assert.ok(cliIdx > 0, 'CLI 진입점 블록을 찾지 못했다 — 게이트가 조용히 무력해진다')
      const bodyOf = (name) => {
        const i = src.indexOf(`function ${name}(`)
        assert.ok(i >= 0, `${name} 을 찾지 못했다`)
        const end = src.indexOf('\n}\n', i)
        assert.ok(end > i, `${name} 본문 끝을 찾지 못했다`)
        return src.slice(i, end)
      }
      for (const fn of ['runningDaemonPid', 'runningBuildPlanPid']) {
        assert.ok(
          src.indexOf(fn) > cliIdx,
          `${fn} 가 CLI 블록 밖에서 쓰인다 — 락을 쥔 build-plan·core-monthly 가 자기 락에 막힌다`,
        )
        for (const target of ['ensureLocalSeed', 'ensureFile']) {
          assert.ok(!bodyOf(target).includes(fn), `${target} 본문에 ${fn} 가 있다 (§3.4 재진입)`)
        }
      }
      // pid 판독의 소유자는 `engine/daemonPid.mjs` 하나다 — 사본·자체 stale 판정 금지.
      assert.doesNotMatch(src, /process\.kill\(/, 'pid 판독을 복제했다 — 소유자는 daemonPid.mjs 하나다')
      // 락을 **획득하지** 않는다(읽기 전용 판정). 획득하면 릴리스 경로·역방향 대기가 생긴다.
      assert.doesNotMatch(src, /acquire(BuildPlan|Rollover)Lock\s*\(/, 'seed CLI 가 락을 획득한다 — 읽기 전용 판정이다')
    }
  })
}

// ---------------------------------------------------------------------------
// 스펙 Z-5 — 계획 스키마 문서가 코드와 동기화돼 있다 (G-Z6)
//
// `capitalPlan`·`warnings`·`capitalBucket`·`strategyKey`·`indicators` 는 ②·③·④·⑤ 가
// 차례로 얹었는데 `ARCHITECTURE.md` §4.2 에는 **한 번도 적히지 않았다.** 같은 드리프트가 세
// 스펙 연속으로 났으므로 문서만 고치고 끝내지 않는다 — 이 게이트가 코드↔문서를 잰다.
// 계약은 세 곳이 함께 갖는다(코드 · trade-strategist 프롬프트 · 이 문서). 한 곳만 고치면
// LLM 경로의 계획이 통째로 거부된다.
// ---------------------------------------------------------------------------
console.log('\n스펙 Z-5 — 계획 스키마 문서 동기화 (G-Z6)')

check('G-Z6 ★★ ARCHITECTURE §4.2 가 apply-plan 의 계획 계약과 동기화돼 있다', () => {
  const doc = readFileSync(join(REPO_ROOT_PATH, 'docs', 'ARCHITECTURE.md'), 'utf8').replace(/\r\n/g, '\n')
  const from = doc.indexOf('### 4.2 ')
  const to = doc.indexOf('### 4.3 ', from + 1)
  assert.ok(from >= 0 && to > from, '§4.2~§4.3 구간을 찾지 못했다 — 절 번호가 바뀌었다면 이 게이트를 함께 고친다')
  const raw = doc.slice(from, to)
  // ★ **JSON 예시 블록은 계약이 아니다 — 구간에서 제외한다.** 예시를 포함하면 표에서 필드 설명을
  //   통째로 지워도 같은 토큰이 예시에 남아 **초록이 된다**(2세션 리뷰 실측: `capitalPlan` 표 16줄을
  //   전부 지워도 `forcedRebalance` 하나만 걸렸다). 재는 대상은 **서술과 표**이고, 그것을 읽는 것은
  //   사람과 `trade-strategist` 프롬프트다.
  const fences = raw.match(/```[\s\S]*?```/g) ?? []
  assert.ok(
    fences.some((f) => f.startsWith('```json')),
    '§4.2 의 계획 JSON 예시 블록을 찾지 못했다 — 예시가 사라졌거나 펜스 형식이 바뀌면 제외 로직이 무력해진다',
  )
  const sec = raw.replace(/```[\s\S]*?```/g, '')
  const src = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'apply-plan.mjs'), 'utf8').replace(/\r\n/g, '\n')

  // ⓐ 경고 코드 (코드 → 문서). 화이트리스트에 code 를 더하고 문서를 안 고치면 여기서 빨개진다.
  const wcBlock = src.match(/VALID_WARNING_CODES\s*=\s*new Set\(\[([\s\S]*?)\]\)/)
  assert.ok(wcBlock, 'VALID_WARNING_CODES 블록을 찾지 못했다 — 추출이 깨졌다')
  const codes = [...wcBlock[1].matchAll(/'([A-Z0-9_]+)'/g)].map((m) => m[1])
  // ★ 추출이 비면 **실패**로 접는다. 리팩터로 정규식이 안 맞게 되면 단언 0건 = 영구 초록이
  //   되는데, 그것이 이 게이트가 막으려는 바로 그 상태다(⑤ 게이트 규약 · `G-D62`).
  assert.ok(codes.length > 0, '경고 코드 추출이 0건이다 — 조용한 초록을 막으려고 실패로 접는다')
  assert.ok(
    codes.includes('CORE_CYCLE_SKIPPED'),
    `추출 집합이 잘렸다 (${codes.join(',')}) — apply-plan 자신이 이 code 를 이름으로 분기한다`,
  )
  // ★ **불릿 1개 토큰 삭제가 빨개져야 한다.** 구간 어디에나 있으면 통과하는 방식은 약하다 —
  //   `CORE_QUOTE_STALE` 은 `tickers` 조건부 필수 설명에도 나오므로 화이트리스트에서 지워도
  //   초록이었다. 대조 대상은 **화이트리스트를 자처하는 그 서술** 하나다.
  // ★ 단위는 **줄이 아니라 서술 블록**이다 (Z-7). 줄로 재면 불릿을 두 줄로 리플로우하는 것만으로
  //   빨개졌다 — 서식만 바꾼 정당한 개정이 헛빨강을 만든다. 블록은 **빈 줄·불릿 시작·표 행·제목**
  //   에서 끊는다.
  // ⚠️ **여기서 더 넓히지 마라.** "연속 비어 있지 않은 줄 전체" 로 묶으면 `warnings` 불릿 5개가
  //   한 블록이 되어, 화이트리스트에서 `CORE_QUOTE_STALE` 을 지워도 같은 토큰이 `tickers` 불릿에
  //   남아 **초록이 된다** — 바로 위 주석이 막으려던 그 사례가 되살아난다.
  const blocks = []
  let cur = null
  for (const line of sec.split('\n')) {
    if (line.trim() === '') {
      cur = null // 빈 줄이 블록을 닫는다
      continue
    }
    const isRow = /^\s*\|/.test(line)
    if (cur === null || isRow || /^\s*[-*+]\s/.test(line) || /^\s{0,3}#/.test(line)) {
      cur = [line]
      blocks.push(cur)
    } else {
      cur.push(line) // 리플로우된 불릿·문단의 연속 줄
    }
    if (isRow) cur = null // 표 행은 한 줄이 한 블록 — 다음 줄과 잇지 않는다
  }
  const owners = blocks.map((b) => b.join('\n')).filter((b) => b.includes('VALID_WARNING_CODES'))
  assert.ok(
    owners.length > 0,
    '§4.2 에 `VALID_WARNING_CODES` 를 소유자로 지목한 화이트리스트 서술 블록이 없다 — 서술이 사라졌거나 블록 형식(불릿/문단/표)이 바뀌었다',
  )
  if (!owners.some((b) => codes.every((c) => b.includes(c)))) {
    // 진단이 오해를 만들지 않게 **code 를 가장 많이 담은 후보 블록** 기준으로 빠진 것만 찍는다.
    const hits = (b) => codes.filter((c) => b.includes(c)).length
    const best = owners.reduce((a, b) => (hits(b) > hits(a) ? b : a))
    const missing = codes.filter((c) => !best.includes(c))
    assert.fail(
      `§4.2 화이트리스트 서술에 경고 code ${missing.join(',')} 가 없다 (후보 블록 ${owners.length}개 · 최다 일치 블록 기준) — 문서가 코드보다 낡았거나 화이트리스트 서술이 여러 블록으로 쪼개졌다`,
    )
  }

  // ⓑ capitalPlan 필드 (코드 → 문서). 합계 라벨(`a+b`)은 필드가 아니라 제외한다.
  const i = src.indexOf('function validateCapitalPlan(pl) {')
  assert.ok(i > 0, 'validateCapitalPlan 을 찾지 못했다 — 추출이 깨졌다')
  const end = src.indexOf('\n}\n', i)
  assert.ok(end > i, 'validateCapitalPlan 본문 끝을 찾지 못했다')
  const body = src.slice(i, end)
  const fields = [...new Set([...body.matchAll(/\b(?:intIn|finiteGte0|at)\(\s*'([^']+)'/g)].map((m) => m[1]))].filter(
    (f) => !f.includes('+'),
  )
  assert.ok(fields.length > 0, 'capitalPlan 필드 추출이 0건이다 — 조용한 초록을 막으려고 실패로 접는다')
  // 추출 집합이 스펙 §4.4 의 13필드를 **포함**하는지 — 검증기를 다른 형태로 다시 쓰면
  // 추출이 조용히 얇아진다. 그때 빨개지는 것이 여기다.
  for (const f of [
    'baseEquityKRW',
    'corePct',
    'satellitePct',
    'unsetFallback',
    'coreCycleSkipped',
    'coreBudgetKRW',
    'satelliteBudgetKRW',
    'coreExposureCapKRW',
    'regimeSatelliteCapKRW',
    'coreNewEntryCapKRW',
    'regimeMultiplier',
    'regimeMaxPositions',
    'regimeExposurePct',
  ]) {
    assert.ok(fields.includes(f), `추출 집합에 ${f} 가 없다 — 검증기가 그 필드를 안 보거나 추출이 깨졌다`)
  }
  // ★ **표 1줄 삭제가 빨개져야 한다** (§8.4.6). `sec.includes(f)` 는 약하다 — 같은 토큰이
  //   본문 서술에도 나와서(`coreNewEntryCapKRW` 는 3곳) 행을 지워도 초록이었다. 계약을 지고
  //   있는 것은 **표의 그 행**이므로 행 단위로 잰다. 첫 칸의 백틱 식별자를 모두 모은다
  //   (`corePct` · `satellitePct` 처럼 한 행이 두 필드를 담는 경우가 있다).
  // ★ 재는 것은 행의 **존재**가 아니라 행이 담은 **계약**이다 (Z-7). 존재만 재면 함정이 한 칸
  //   옆으로 옮겨간다 — 행을 남기고 **검증 칸만 비우면 조용한 초록**이었고, 그것이 이 게이트가
  //   막으려는 실패 유형 자신이다(`G-D62`). 반대로 첫 칸을 굵게 쓰면 행을 놓쳐 헛빨강이었다 —
  //   그 축을 고치는 것은 **칸 분해 + 백틱 앵커**이지 강조 제거가 아니다(강조는 백틱 밖에 붙는다).
  const rowOf = new Map()
  for (const line of sec.split('\n')) {
    if (!/^\s*\|/.test(line)) continue
    const parts = line.split('|')
    // 앞뒤 구분자가 만든 빈 조각만 버린다 — `while` 로 벗기면 **비어 있는 마지막 칸**까지 사라져
    // "검증 칸이 비었다" 가 "칸 수가 모자라다" 로 둔갑한다.
    if (parts[0].trim() === '') parts.shift()
    if (parts.length && parts[parts.length - 1].trim() === '') parts.pop()
    const cells = parts.map((c) => c.trim())
    if (cells.length === 0) continue
    // 첫 칸의 백틱 식별자가 앵커다. 헤더·구분선·비필드 표는 여기서 걸러진다.
    for (const n of cells[0].matchAll(/`([A-Za-z0-9_]+)`/g)) {
      if (!rowOf.has(n[1])) rowOf.set(n[1], cells) // 같은 식별자가 두 행이면 먼저 나온 행
    }
  }
  assert.ok(rowOf.size > 0, '§4.2 에서 필드 표 행을 하나도 찾지 못했다 — 표가 사라졌거나 형식이 바뀌었다')
  // `forcedRebalance` 는 소유자가 `validateMonthlyTrigger` 라 `fields` 추출에 안 잡힌다. 여기서
  // 함께 재면 아래 ⓒ 고정 문자열 목록보다 **상위집합**이다(행 존재 + 3칸 + 어휘 + 검증 서술).
  for (const f of [...fields, 'forcedRebalance']) {
    const cells = rowOf.get(f)
    assert.ok(cells, `§4.2 필드 표에 capitalPlan.${f} 행이 없다 — 문서가 코드보다 낡았다`)
    // ⚠️ 칸 **순서** 전제: `필드 | 필수 | 검증`. 4칸 이상으로 늘리는 것은 통과하지만, 그때
    //    `cells[1]`·`cells[2]` 가 여전히 필수·검증 칸이어야 한다. 순서를 바꾸면 이 게이트를 함께 고친다.
    assert.ok(
      cells.length >= 3,
      `§4.2 필드 표의 \`${f}\` 행이 3칸 이상이 아니다 — 표 형식이 바뀌었으면 이 게이트를 함께 고친다 (${cells.join(' | ')})`,
    )
    assert.ok(
      /^(필수|선택|조건부)/.test(cells[1].replace(/[*_`\s]/g, '')),
      `\`${f}\` 행의 필수 칸이 \`필수|선택|조건부\` 가 아니다 (\`${cells[1]}\`)`,
    )
    // 길이 임계는 두지 않는다 — 대리 지표라 본문을 정당하게 줄이는 개정에서 헛빨강을 만든다
    // (가장 짧은 칸은 `regimeMultiplier` 의 `유한 **0~1**` 이다). 재는 성질은 "계약 서술이 있다".
    assert.ok(
      cells[2].replace(/[*_`\s·-]/g, '').length > 0,
      `§4.2 필드 표의 \`${f}\` 행에 검증 설명이 없다 — 행만 남기고 계약을 지웠다`,
    )
  }

  // ⓒ 고정 문자열 — 후보 레벨 계약과 `indicators` 의 보장된 소비 지점.
  //    `prevHigh`·`prevLow` 는 `apply-plan` 이 검증하지 않지만 `intradayTrigger` 가 읽는다.
  //    문서에서 빠지면 "미검증 = 안 쓰임" 으로 오독돼 블록이 얇아진다(그러면 조용히 매매가 준다).
  //    `forcedRebalance` 는 위 표 검사가 상위집합이라 여기서 뺐다(Z-7).
  for (const t of ['capitalBucket', 'strategyKey', 'indicators', 'prevHigh', 'prevLow']) {
    assert.ok(sec.includes(t), `§4.2 에 ${t} 서술이 없다`)
  }

  // ⚠️ **한계.** ⓑ 의 추출은 `validateCapitalPlan` 이 `intIn(...)`·`finiteGte0(...)`·`at(...)`
  //    형태로 필드명을 문자열 리터럴로 쓰는 것에 의존한다. 검증기를 다른 형태(테이블 주도 등)로
  //    다시 쓰면 추출이 깨지고, 그때는 위의 "0건이면 실패" 가드와 13필드 포함 단언이 빨강으로
  //    알린다 — 조용히 초록이 되지는 않는다.
  //    ⓐ `owners.some(...)` 은 *"어느 한 블록이 7 code 를 전부 담는다"* 를 잰다 — 중복 서술이
  //      있으면 **그중 하나만 최신이어도 초록**이다. `every` 로 바꾸면 문서 어디서든 code 를
  //      언급하는 순간 빨개지므로 오답이다.
  //    ⓐ 화이트리스트 열거를 **여러 블록으로 쪼개면**(빈 줄로 가르기 · 하위 불릿으로 내리기 ·
  //      표로 전환) 빨개진다 — 구조 변경이라 정당한 빨강이고, 진단이 "여러 블록으로 쪼개졌다"
  //      를 말한다.
  //    ⓑ 검증 칸은 **비어 있지 않음**까지만 잰다 — 한 글자짜리 설명은 통과한다(사람 리뷰가
  //      잡는 축). 길이 임계는 대리 지표라 두지 않았다.
  //    ⓑ 첫 칸 식별자는 **백틱**이 앵커다 — 백틱 없는 평문 필드명은 행으로 잡지 않는다
  //      (산문과 구분이 불가능해진다). 백틱 **안쪽** 강조(`` `**corePct**` ``)도 잡지 않는데,
  //      코드 스팬은 강조를 렌더하지 않으므로 그 표기 자체가 문서 오타다(빨강이 옳다).
  //    ⓑ 첫 칸은 "칸 안 어디서나" 로 잡는다 — §4.2 **앞쪽**에 같은 식별자를 첫 칸에 포함한
  //      다른 3칸 표 행이 생기면 그 행이 맵을 차지해(먼저 나온 행 우선) 진짜 행의 검증 칸을
  //      비워도 초록이다. 오늘 §4.2 의 표는 `capitalPlan` 하나뿐이라 미노출이고, 표가 늘면
  //      이 게이트를 함께 고친다.
})

// ---------------------------------------------------------------------------
// 스펙 ⑤ S1 — 지표 계층 (G-D1~G-D8 + G-D48~G-D50)
//
// engine/indicators.mjs 는 소비자 0 · 순수 함수 · 부작용 0. S2 부터 배선된다.
// 여기서 잠그는 계약이 뒤 세션 여섯 개(S2~S7)의 발판이다.
// ---------------------------------------------------------------------------
console.log('\n스펙 ⑤ S1 — 지표 계층 (G-D1~G-D8 · G-D48~G-D50)')

check('G-D1 SMA·EMA 경계 · 봉 수 < 기간 → null · 봉 수 == 기간 → 값 1개', () => {
  // 부분합·0 으로 메우면 여기서 실패한다(운영규칙 1).
  assert.equal(sma([1, 2, 3], 4), null)
  assert.equal(ema([1, 2, 3], 4), null)
  // 정확히 같으면 값 1개 (= 그대로 평균)
  assert.equal(sma([2, 4, 6], 3), 4)
  assert.equal(ema([2, 4, 6], 3), 4)
  // 길이 부족한 여러 얼굴
  assert.equal(sma([], 1), null)
  assert.equal(sma('not-array', 3), null)
  assert.equal(sma([1, 2, 3], 0), null)
  assert.equal(sma([1, 2, 3], -1), null)
  assert.equal(ema([1, 2, 3], 3.5), null) // 정수 period 만
})

check('G-D2 RSI(2) 산식 · 손계산 일치 · 상승/하락 · 봉 4개 미만 → null', () => {
  // 봉 period+2 미만 → null. period=2 에서 4개 미만.
  assert.equal(rsi([1, 2, 3], 2), null)
  assert.equal(rsi([1, 2], 2), null)
  // 4봉이면 산출 (period+2)
  const r = rsi([10, 11, 10, 12], 2)
  assert.ok(r != null && Number.isFinite(r))
  // 손계산: 시드 avgGain=0.5, avgLoss=0.5. 다음 봉 d=+2 → avgGain=1.25, avgLoss=0.25.
  // rs=5, rsi = 100 − 100/6 = 83.3333...
  assert.ok(Math.abs(r - (100 - 100 / 6)) < 1e-9, `기대 ${100 - 100 / 6}, 실측 ${r}`)
  // 전 구간 상승 → 100 근처(정확히 100 · 손실 0 특판)
  assert.equal(rsi([1, 2, 3, 4, 5, 6, 7, 8], 2), 100)
  // 전 구간 하락 → 0 근처(정확히 0 · 이익 0)
  assert.equal(rsi([8, 7, 6, 5, 4, 3, 2, 1], 2), 0)
})

check('G-D3 볼린저(20, 2σ) · 대칭 · std 0 · bandWidth 정의', () => {
  const vals = Array.from({ length: 30 }, (_, i) => 100 + Math.sin(i) * 5)
  const b = bollinger(vals, 20, 2)
  assert.ok(b && Number.isFinite(b.upper) && Number.isFinite(b.lower) && Number.isFinite(b.middle))
  // 대칭
  assert.ok(Math.abs((b.upper - b.middle) - (b.middle - b.lower)) < 1e-9)
  // bandWidth = (upper - lower) / middle
  assert.ok(Math.abs(b.bandWidth - (b.upper - b.lower) / b.middle) < 1e-9)
  // 표준편차 0 (전부 같은 값)
  const flat = new Array(20).fill(100)
  const bf = bollinger(flat, 20, 2)
  assert.equal(bf.upper, bf.middle)
  assert.equal(bf.middle, bf.lower)
  assert.equal(bf.upper, 100)
  // 봉 수 부족
  assert.equal(bollinger(new Array(19).fill(100), 20, 2), null)
})

check('G-D4 bbWidthRank126 · 밴드폭 최저 위치에서 1 · 봉 146 미만 → null', () => {
  // 145봉 → null
  assert.equal(bbWidthRank126(new Array(145).fill(100)), null)
  // 146봉 · 스퀴즈를 마지막에 심는다: 앞 봉은 변동성 큰 시퀀스, 마지막 20봉은 완전 평평
  const vals = []
  for (let i = 0; i < 126; i += 1) vals.push(100 + (i % 2 === 0 ? 20 : -20))
  for (let i = 0; i < 20; i += 1) vals.push(100) // 마지막 20봉 → std=0 → 밴드폭 0 = 최저
  const rank = bbWidthRank126(vals)
  assert.equal(rank, 1, `마지막 스퀴즈에서 rank=1 이어야 한다: ${rank}`)
})

// G-D5 는 세 파트로 나눠 각각 check() — 실패 지점이 명확해진다.
check('G-D5 ⓐ MACD(12,26,9) · macd = ema12 − ema26 · signal = macd 의 EMA9 · 봉 60 미만 → null', () => {
  assert.equal(macd(new Array(59).fill(100)), null)
  const vals = Array.from({ length: 80 }, (_, i) => 100 + i) // 단조 증가
  const m = macd(vals)
  assert.ok(m && Number.isFinite(m.macd) && Number.isFinite(m.signal) && Number.isFinite(m.histogram))
  // 단조 증가에서 EMA12 > EMA26 (짧은 창이 더 최근값에 가깝다) → macd > 0
  assert.ok(m.macd > 0, `단조 증가에서 macd 는 양수여야 한다: ${m.macd}`)
  // 손계산 정합: macd 의 마지막 값 = ema(vals,12) − ema(vals,26)
  const expectedMacd = ema(vals, 12) - ema(vals, 26)
  assert.ok(Math.abs(m.macd - expectedMacd) < 1e-9)
  // signal = ema(macdSeries, 9) 의 마지막 값
  const expectedSignal = ema(m.macdSeries, 9)
  assert.ok(Math.abs(m.signal - expectedSignal) < 1e-9)
})

check('G-D5 ⓑ EMA seed = 첫 n 값의 SMA · ema(x, n) === SMA(x, n) at length n (차단 8)', () => {
  // 0 seed 구현은 여기서 실패한다 — AD 스케일에서 chaikinOsc 부호를 뒤집는다.
  const x = [3, 5, 7, 9, 11]
  assert.equal(ema(x, 5), sma(x, 5))
  const y = Array.from({ length: 26 }, (_, i) => (i + 1) * 100)
  assert.equal(ema(y, 26), sma(y, 26))
  // 큰 스케일에서도 동치 (AD 계열이 10⁸~10¹⁰)
  const big = Array.from({ length: 10 }, (_, i) => 1e9 + i * 1e7)
  assert.equal(ema(big, 10), sma(big, 10))
})

check('G-D5 ⓒ 평활계수 리터럴 `2 / (n + 1)` 은 리포 전체에서 1건만 발생 (test-gate.mjs 제외)', () => {
  // ⚠️ 이 게이트 자체의 정규식 문자열은 파일에 남지만 test-gate.mjs 를 스캔 대상에서 뺀다.
  //    다른 곳(engine/·scripts/·gui/·frontend/)에 사본이 생기면 이 게이트가 잡는다.
  const roots = ['engine', 'scripts', 'gui', 'frontend', 'supabase', 'shared']
  const exts = new Set(['.mjs', '.js', '.ts', '.tsx', '.mts', '.cts'])
  // ⚠️ **`skipDirs` 는 순회 가지치기(속도)일 뿐 무시 *판정*이 아니다** (후보 AD).
  //    ⛔ 여기에 `release` 같은 산출물 디렉터리를 더하지 마라 — 무시 규칙의 소유자는
  //    `.gitignore` 하나이고, 아래 `git check-ignore` 가 그것을 읽는다. 리터럴을 더하면
  //    원천이 둘로 갈라져 다음 산출물 디렉터리가 생기는 날 같은 결함이 되돌아온다.
  const skipDirs = new Set(['node_modules', 'dist', 'build', '.next', 'renderer'])
  const pattern = /2\s*\/\s*\(\s*(?:n|period|N|len|length|k|p)\s*\+\s*1\s*\)/g
  const relPath = (p) => relative(REPO_ROOT_PATH, p).split(sep).join('/')
  const raw = []
  const walk = (dir) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const p = join(dir, e.name)
      if (e.isDirectory()) {
        if (skipDirs.has(e.name)) continue
        walk(p)
      } else if (e.isFile()) {
        const dotIdx = e.name.lastIndexOf('.')
        const ext = dotIdx >= 0 ? e.name.slice(dotIdx) : ''
        if (!exts.has(ext)) continue
        // test-gate.mjs 자체는 제외 (이 정규식 리터럴이 여기 있다)
        if (p === join(REPO_ROOT_PATH, 'scripts', 'test-gate.mjs')) continue
        const src = readFileSync(p, 'utf8')
        const m = src.match(pattern)
        if (m && m.length > 0) raw.push({ p, rel: relPath(p), n: m.length })
      }
    }
  }
  for (const r of roots) walk(join(REPO_ROOT_PATH, r))

  // **적중 경로에서 gitignore 된 것을 걸러낸다** (후보 AD · 2026-09-13).
  //   `gui/release/` 같은 빌드 산출물은 `engine/indicators.mjs` 의 사본을 그대로 담고 있어
  //   패키징한 사람에게만 빨개졌다 — 그 빨강이 "원래 빨강" 으로 학습되면 옆의 진짜 빨강이
  //   함께 무뎌진다(`G-D62` 유형). `G-D46` 은 이미 `git ls-files` 로 같은 함정을 피한다.
  // ⛔ `git ls-files` 로 갈아타지 마라 — **미추적 사본**을 놓친다. 사본은 바로 그 상태로 태어난다.
  // ⛔ `--no-index` 를 붙이지 마라 — 추적 중인 **원본**까지 무시로 판정될 수 있다.
  let ignored = new Set()
  if (raw.length > 0) {
    const ci = spawnSync('git', ['check-ignore', '--stdin'], {
      cwd: REPO_ROOT_PATH,
      input: raw.map((h) => h.rel).join('\n') + '\n',
      encoding: 'utf8',
    })
    // 적중 0건이면 exit 1 · 오류면 128. **거르지 못하면 거르지 않는다** — 게이트가 빨개지고
    // 사람이 본다. 조용히 초록이 되는 방향으로 실패하지 않는다.
    if (ci.status === 0) {
      ignored = new Set(ci.stdout.split('\n').map((x) => x.trim()).filter(Boolean))
    }
  }
  const kept = raw.filter((h) => !ignored.has(h.rel))
  const count = kept.reduce((n, h) => n + h.n, 0)
  const hits = kept.map((h) => `${h.p} × ${h.n}`)
  assert.equal(count, 1, `평활계수 리터럴은 engine/indicators.mjs 한 자리에만 있어야 한다. 발생: ${count}\n  ${hits.join('\n  ')}`)
  // 그리고 그 한 건은 indicators.mjs 에 있어야 한다 (사본이 아니라 원본)
  assert.ok(
    hits[0] && hits[0].includes(join('engine', 'indicators.mjs')),
    `원본이 engine/indicators.mjs 가 아니다: ${hits[0]}`,
  )
})

check('G-D5 ⓓ MACD 와 Chaikin Oscillator 는 같은 ema 참조를 쓴다 (사본 금지)', () => {
  // 소비자에 EMA 재구현이 있는지 grep (인라인 재구현 방어).
  // 지표 파일 자체는 대상이 아니다. S2 이후에 배선되는 파일은 없으면 스킵.
  const consumers = [
    join('engine', 'strategyRules.mjs'),
    join('scripts', 'build-plan.mjs'),
    join('scripts', 'rollover-lines.mjs'),
    join('scripts', 'core-monthly.mjs'),
    join('scripts', 'screen-candidates.mjs'),
  ]
  const emaRe = /(?:function\s+ema\b|const\s+ema\s*=|let\s+ema\s*=)/g
  for (const rel of consumers) {
    const p = join(REPO_ROOT_PATH, rel)
    if (!existsSync(p)) continue
    const src = readFileSync(p, 'utf8')
    const m = src.match(emaRe)
    assert.ok(!m || m.length === 0, `${rel} 에 EMA 재구현이 있다 — indicators.mjs::ema 를 import 해서 써라: ${m && m.join(',')}`)
  }
  // 산출값 정합: 같은 시퀀스에 emaSeries 를 두 번 부르면 같은 배열 (순수성 재확인)
  const seq = Array.from({ length: 40 }, (_, i) => 1000 + i)
  assert.deepEqual(emaSeries(seq, 10), emaSeries(seq, 10))
  // MACD 는 60봉 이상. 그리고 MACD 의 signal 이 emaSeries(macdSeries, 9) 의 마지막 값과 같다
  const longSeq = Array.from({ length: 80 }, (_, i) => 1000 + i)
  const m = macd(longSeq)
  assert.ok(m != null)
  const expected = ema(m.macdSeries, 9)
  assert.ok(Math.abs(m.signal - expected) < 1e-9, `MACD.signal 이 ema(macdSeries,9) 와 불일치: ${m.signal} vs ${expected}`)
  // Chaikin Oscillator 도 emaSeries 를 통해 만들어진다 — 값 정합 확인.
  // AD 계열 하나로 두 경로가 같은 결과를 만들어야 한다.
  const candles = Array.from({ length: 40 }, (_, i) => ({
    high: 100 + i, low: 100 - i, close: 100 + (i % 3 - 1), volume: 1000 + i * 10,
  }))
  const ad = adLine(candles).series
  const oscFromSeries = chaikinOsc(ad) // 배열 반환
  const oscFromCandles = chaikinOscFromCandles(candles) // 스칼라+시계열 반환
  // 두 경로가 같은 알고리즘 (ema3 − ema10) 을 쓴다면 시계열 마지막 값이 일치해야 한다
  assert.ok(Math.abs(oscFromSeries[oscFromSeries.length - 1] - oscFromCandles.value) < 1e-9)
})

check('G-D6 ATR(20) · high20 · low10 — 이동평균 · 최근 창 · 당일 봉 제외 계약', () => {
  // ATR: TR 의 이동평균. 봉 21 이상 필요 (첫 TR 에 prev close).
  assert.equal(atr(new Array(20).fill({ high: 1, low: 1, close: 1 }), 20), null)
  // 완전 평평한 봉 21개 → TR = 0 전부 → ATR = 0
  const flatCandles = Array.from({ length: 21 }, () => ({ high: 100, low: 100, close: 100 }))
  assert.equal(atr(flatCandles, 20), 0)
  // 변동성 있는 21봉
  const c = Array.from({ length: 21 }, (_, i) => ({
    high: 100 + i,
    low: 100 - i,
    close: 100 + (i % 2 === 0 ? 1 : -1),
  }))
  const a = atr(c, 20)
  assert.ok(a > 0 && Number.isFinite(a))

  // high20: 최근 20봉 고가 최대. 소비자가 "당일 봉 제외" 를 지키려면 t-1 까지의 배열을 넘긴다.
  const candles20 = Array.from({ length: 20 }, (_, i) => ({ high: i + 1, low: i, close: i })) // 고가 20 이 최대
  assert.equal(high20(candles20), 20)
  assert.equal(high20(new Array(19).fill({ high: 1, low: 1, close: 1 })), null)

  // low10: 최근 10봉 저가 최소
  const candles10 = Array.from({ length: 10 }, (_, i) => ({ high: 100, low: 100 - i, close: 100 }))
  assert.equal(low10(candles10), 91) // 100, 99, ..., 91
  assert.equal(low10(new Array(9).fill({ high: 1, low: 1, close: 1 })), null)

  // ⚠️ **함수는 스스로 자르지 않는다** (⑤ S3.1 · 6회차 판정 ②). 21봉을 주면 **뒤 20봉**
  //    (= 마지막 봉을 **포함**)의 max 다 — 첫 봉이 빠질 뿐이다. 터틀의 `t-2 … t-21` 창은
  //    소비자(`screen-candidates.mjs::computeIndicators`)가 `slice(0, -1)` 로 만든다(G-D17 ⓐ).
  //    ⛔ 함수 본문에 slice 를 넣으면 저녁에 도는 `rollover-lines`(마지막 봉이 이미 t-1)가
  //    t-2 를 보게 된다.
  const candles21 = Array.from({ length: 21 }, (_, i) => ({ high: i + 1, low: -i, close: i }))
  assert.equal(high20(candles21), 21, '마지막 봉(high=21)이 포함돼야 한다 — 함수가 자르면 20 이 나온다')
  assert.equal(low10(candles21), -20, '마지막 봉(low=-20)이 포함돼야 한다 — 함수가 자르면 -19 가 나온다')
  const indSrc = readFileSync(join(REPO_ROOT_PATH, 'engine', 'indicators.mjs'), 'utf8')
  const winBody = indSrc.slice(indSrc.indexOf('export function high20'), indSrc.indexOf('export function high50w'))
  assert.ok(winBody.length > 0, 'high20~low10 본문을 찾지 못했다')
  assert.doesNotMatch(winBody, /slice\s*\(/, 'high20·low10 본문에 slice 금지 — 자르기는 소비자 몫이다')
})

check('G-D7 high50w · ma200Slope · periodReturn — 봉 수 미달 시 null', () => {
  // high50w: 250봉이면 산출, 249봉이면 null
  const c249 = new Array(249).fill({ high: 100, low: 100, close: 100 })
  assert.equal(high50w(c249), null)
  const c250 = Array.from({ length: 250 }, (_, i) => ({ high: i + 1, low: 1, close: 1 }))
  assert.equal(high50w(c250), 250)

  // ma200Slope: 221봉 필요, 220 이면 null
  assert.equal(ma200Slope(new Array(220).fill(100)), null)
  // 단조 증가 시퀀스 → slope 양수
  const inc = Array.from({ length: 221 }, (_, i) => 100 + i)
  const s = ma200Slope(inc)
  assert.ok(s > 0 && Number.isFinite(s))
  // 완전 평평 → slope 0
  assert.equal(ma200Slope(new Array(221).fill(100)), 0)

  // periodReturn: period+1 미만 → null
  assert.equal(periodReturn([100, 110], 3), null)
  // 부동소수 오차로 strict equal 이 안 된다 — 근사 비교로.
  const r3 = periodReturn([100, 110, 120, 130], 3)
  assert.ok(Math.abs(r3 - 0.3) < 1e-9, `기대 0.3, 실측 ${r3}`)
  assert.equal(periodReturn([100], 1), null)
  // 63/126/250 각각
  const growing = Array.from({ length: 300 }, (_, i) => 100 + i)
  assert.ok(periodReturn(growing, 63) > 0)
  assert.ok(periodReturn(growing, 126) > 0)
  assert.ok(periodReturn(growing, 250) > 0)
  // 봉 수 미달
  assert.equal(periodReturn(new Array(63).fill(100), 63), null)
  assert.equal(periodReturn(new Array(126).fill(100), 126), null)
  assert.equal(periodReturn(new Array(250).fill(100), 250), null)
})

check('G-D8 순수성 — 입력 배열 불변 · 같은 입력 같은 출력 · import 에 kis·fetch·fs 매치 0건', () => {
  // 입력 배열 불변 (deep-equal 유지)
  const arr = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]
  const snapshot = JSON.parse(JSON.stringify(arr))
  sma(arr, 5)
  ema(arr, 5)
  rsi(arr, 2)
  bollinger(arr, 5, 2)
  smaSeries(arr, 5)
  emaSeries(arr, 5)
  assert.deepEqual(arr, snapshot, '입력 배열이 변형됐다')

  const candles = Array.from({ length: 30 }, (_, i) => ({ high: 100 + i, low: 100 - i, close: 100, volume: 1000 + i }))
  const cSnap = JSON.parse(JSON.stringify(candles))
  atr(candles, 20)
  high20(candles.slice(0, 20))
  low10(candles.slice(0, 10))
  adLine(candles)
  chaikinOscFromCandles(candles)
  assert.deepEqual(candles, cSnap, 'candles 입력이 변형됐다')

  // 같은 입력 → 같은 출력
  const v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
  assert.equal(ema(v, 5), ema(v, 5))
  assert.equal(sma(v, 5), sma(v, 5))
  const b1 = bollinger(v, 5, 2)
  const b2 = bollinger(v, 5, 2)
  assert.deepEqual(b1, b2)

  // 소스에 kis·fetch·fs import 매치 0건
  const src = readFileSync(join(REPO_ROOT_PATH, 'engine', 'indicators.mjs'), 'utf8')
  const importLines = src.split('\n').filter((l) => /^\s*import\b/.test(l))
  for (const line of importLines) {
    assert.doesNotMatch(line, /['"](?:.*\/)?kis(?:\/|['"])/, `KIS import 금지: ${line}`)
    assert.doesNotMatch(line, /['"](?:node:)?fs['"]/, `fs import 금지: ${line}`)
    assert.doesNotMatch(line, /['"](?:node:)?fetch['"]/, `fetch import 금지: ${line}`)
  }
  // 전역 fetch 를 파일 안에서 부르지 않는다
  assert.doesNotMatch(src, /\bfetch\s*\(/, `전역 fetch 호출 금지`)
  // process·globalThis 시간·환경 접근도 없어야 순수 (선택 검증)
  assert.doesNotMatch(src, /\bDate\.now\b|\bnew Date\b|\bprocess\.env\b/, `시간·환경 접근 금지`)
})

console.log('\n스펙 ⑤ S1 — 차이킨 A/D Line (G-D48·G-D49·G-D50)')

check('G-D48 CLV · A/D 누적 산식 · 시작점 0', () => {
  // H=110, L=90, C=110 → CLV = ((110-90)-(110-110))/(110-90) = 20/20 = 1
  const a1 = adLine([{ high: 110, low: 90, close: 110, volume: 1000 }])
  assert.equal(a1.series[0], 1 * 1000)
  // C=90 → CLV = ((90-90)-(110-90))/20 = -1
  const a2 = adLine([{ high: 110, low: 90, close: 90, volume: 1000 }])
  assert.equal(a2.series[0], -1 * 1000)
  // C=100 → CLV = ((100-90)-(110-100))/20 = 0
  const a3 = adLine([{ high: 110, low: 90, close: 100, volume: 1000 }])
  assert.equal(a3.series[0], 0)
  // ⚠️ Money Flow Multiplier 오형 `(C-L)/(H-L)` 이면 C=100 에서 0.5 · C=110 에서 1 · C=90 에서 0 이 나온다.
  //    a3 이 0.5 * 1000 = 500 이면 그 정의를 쓴 것 — 여기서 실패한다.
  assert.equal(a3.series[0], 0, `Money Flow Multiplier 오형 감지: ${a3.series[0]}`)

  // 누적: AD(t) = AD(t-1) + CLV(t) × volume(t) · 시작점 AD = 0
  // 두 번째 봉은 CLV=0 을 만들려면 C = (H+L)/2 이어야 한다 (H=120, L=100 → C=110)
  const two = adLine([
    { high: 110, low: 90, close: 110, volume: 1000 }, // CLV=1 · +1000
    { high: 120, low: 100, close: 110, volume: 500 }, // CLV=0 · +0
  ])
  assert.equal(two.series[0], 1000)
  assert.equal(two.series[1], 1000)
  assert.equal(two.flatBars, 0)

  // 세 번째 케이스: CLV<0 이 실제로 누적을 낮춘다
  const down = adLine([
    { high: 110, low: 90, close: 110, volume: 1000 }, // +1000
    { high: 120, low: 100, close: 100, volume: 500 }, // CLV = ((100-100)-(120-100))/20 = -1 · -500
  ])
  assert.equal(down.series[1], 500)

  // 시작점 AD = 0 (빈 입력 앞에서 시작한다는 뜻 — 첫 봉이 첫 값을 만든다)
  const one = adLine([{ high: 200, low: 100, close: 150, volume: 2000 }])
  // CLV = ((150-100)-(200-150))/100 = 0 → AD(0) = 0
  assert.equal(one.series[0], 0)
})

check('G-D49 H === L 은 조용히 접지 않는다 · flatBars 증가 · `|| 0` 매치 0건', () => {
  // H===L 봉 하나 → 기여 0 · flatBars = 1
  const r = adLine([
    { high: 100, low: 100, close: 100, volume: 5000 }, // flat
  ])
  assert.equal(r.series[0], 0)
  assert.equal(r.flatBars, 1)

  // 중간에 섞인 경우
  const mix = adLine([
    { high: 110, low: 90, close: 110, volume: 1000 }, // +1000 (CLV=1)
    { high: 100, low: 100, close: 100, volume: 9999 }, // flat → +0, flatBars +=1
    { high: 110, low: 90, close: 90, volume: 500 }, // -500 (CLV=-1)
  ])
  assert.equal(mix.series[0], 1000)
  assert.equal(mix.series[1], 1000) // flat 이라 누적 유지
  assert.equal(mix.series[2], 500)
  assert.equal(mix.flatBars, 1)
  // 계열에 NaN 없음
  for (const v of mix.series) assert.ok(Number.isFinite(v), `NaN 오염: ${v}`)

  // 소스 전체에 `|| 0` 매치 0건 (H===L 봉을 명시 분기로 처리한다)
  const src = readFileSync(join(REPO_ROOT_PATH, 'engine', 'indicators.mjs'), 'utf8')
  assert.doesNotMatch(src, /\|\|\s*0\b/, `|| 0 세탁 금지 — 명시 분기 h === l ? 0 : ... 를 써라`)
  // 그리고 h === l 명시 분기가 실제로 있다
  assert.match(src, /h\s*===\s*l/, `h === l 명시 분기가 없다`)

  // chaikinOscFromCandles 도 창 안 flat 을 잡는다 (§7.3.1 두 층)
  // 창 안에 flat 봉을 넣고 adWindowFlat === true 확인
  const c = Array.from({ length: 40 }, (_, i) => ({
    high: 100 + i,
    low: 100 - i,
    close: 100,
    volume: 1000,
  }))
  // 마지막 30봉 안에 flat 을 심는다 (마지막 5봉 앞 = 판정 창 안)
  c[35] = { high: 100, low: 100, close: 100, volume: 1000 }
  const osc = chaikinOscFromCandles(c)
  assert.equal(osc.adWindowFlat, true, `창 안 flat 이 감지되지 않았다`)
  assert.ok(osc.adFlatBars >= 1)
})

check('G-D50 volume === 0 은 정상 · null·문자열은 fail-closed · 계열에 NaN 없음', () => {
  // volume === 0 → 기여 0 (산식이 자연스레 그렇다) · flatBars 증가 없음
  const zero = adLine([{ high: 110, low: 90, close: 110, volume: 0 }])
  assert.equal(zero.series[0], 0)
  assert.equal(zero.flatBars, 0, `volume=0 은 정상이라 flatBars 를 늘리면 안 된다`)

  // volume === null → 기여 0 + flatBars 증가
  const nullVol = adLine([
    { high: 110, low: 90, close: 110, volume: 1000 },
    { high: 110, low: 90, close: 110, volume: null },
  ])
  assert.equal(nullVol.series[0], 1000)
  assert.equal(nullVol.series[1], 1000) // null 봉은 기여 0
  assert.equal(nullVol.flatBars, 1)
  for (const v of nullVol.series) assert.ok(Number.isFinite(v), `NaN 오염: ${v}`)

  // volume === 'abc' → 마찬가지
  const strVol = adLine([{ high: 110, low: 90, close: 110, volume: 'abc' }])
  assert.equal(strVol.series[0], 0)
  assert.equal(strVol.flatBars, 1)
  for (const v of strVol.series) assert.ok(Number.isFinite(v))

  // volume === undefined
  const undefVol = adLine([{ high: 110, low: 90, close: 110 }])
  assert.equal(undefVol.series[0], 0)
  assert.equal(undefVol.flatBars, 1)

  // 판정 창 안에 volume 비수치 봉 → adWindowFlat = true
  const c = Array.from({ length: 40 }, (_, i) => ({
    high: 100 + i,
    low: 100 - i,
    close: 100,
    volume: 1000,
  }))
  c[35] = { high: 105, low: 95, close: 100, volume: null } // 창 안 (마지막 30봉 안)
  const oscIn = chaikinOscFromCandles(c)
  assert.equal(oscIn.adWindowFlat, true)

  // 창 밖(마지막 30봉 앞)에 volume 비수치 봉 → adWindowFlat = false, flatBars 증가는 있음
  const c2 = Array.from({ length: 40 }, (_, i) => ({
    high: 100 + i,
    low: 100 - i,
    close: 100,
    volume: 1000,
  }))
  c2[5] = { high: 105, low: 95, close: 100, volume: null } // 창 밖 (40-30=10 앞)
  const oscOut = chaikinOscFromCandles(c2)
  assert.equal(oscOut.adWindowFlat, false)
  assert.ok(oscOut.adFlatBars >= 1)

  // 소스에 `Number(v) || 0` 세탁 금지 (이미 G-D49 가 `|| 0` 을 잡지만 명시적으로 한 번 더)
  const src = readFileSync(join(REPO_ROOT_PATH, 'engine', 'indicators.mjs'), 'utf8')
  assert.doesNotMatch(src, /Number\s*\([^)]*\)\s*\|\|\s*0/, `Number(v) || 0 세탁 금지`)

  // 그리고 chaikinOsc 소비자는 indicators.mjs::ema 를 통해서만 계산한다 — 참조 정합.
  // 여기서는 `INDICATORS` 네임스페이스 import 로 원본이 하나임을 표시.
  assert.ok(typeof INDICATORS.ema === 'function' && typeof INDICATORS.chaikinOsc === 'function')
})

// ---------------------------------------------------------------------------
// 스펙 ⑤ S2 — 배선 (G-D9~G-D12 · G-D59)
//
// screen-candidates.mjs 가 250봉 3회로 확장되고 `indicators` 블록을 낸다.
// G-D59 는 데몬 상호배제 (write-then-check 락 · GUI 자동 START 는 09:00 까지 지연 재시도).
// ---------------------------------------------------------------------------
console.log('\n스펙 ⑤ S2 — 지표 배선 (G-D9~G-D12 · G-D59)')

// enrich 를 부르지 않는 게이트에서 KIS 를 static import 하지 않도록 동적 로드.
const SCREEN = await import('./screen-candidates.mjs')

/**
 * 250봉 픽스처 — 값 시퀀스만 주면 close 로 채우고 나머지 필드는 안전 기본값.
 * H·L·volume 이 필요한 지표(ATR·차이킨)를 위해 close 를 중심으로 밴드를 넣는다.
 */
const makeCandles = (closes) =>
  closes.map((c, i) => ({
    date: `2026${String(1 + (i % 9)).padStart(2, '0')}${String(1 + (i % 28)).padStart(2, '0')}`,
    open: c,
    high: c + 1,
    low: c - 1,
    close: c,
    volume: 1000 + i,
  }))

await check('G-D9 250봉 창 3회 · 풀 60종목 → getCandles 정확히 180회 · PERIOD_PLAN.D 값 사용', () => {
  // ★ mock 카운터 — 각 종목당 3회를 요구하려면 fetchSeries 가 3창 전부 100봉을 채우게 해야 한다
  //   (fetch-candles.mjs:181 `if (byDate.size >= plan.want) break`). 100봉씩 채우면 300 이 되어
  //   plan.want=250 을 넘어 2회에 break — 3회를 강제하려면 창별 90봉으로 준다(3창 = 270 > 250 이지만
  //   3번째 창의 응답을 받아야 200봉이 채워진다).
  //   더 명료한 방법: 창별 응답 90봉 · maxCalls=3 · want=250 → 3회 소비 후 break.
  let calls = 0
  const perTicker = new Map()
  const fetchFn = async (ticker, { from, to }) => {
    calls += 1
    perTicker.set(ticker, (perTicker.get(ticker) ?? 0) + 1)
    // 90개 다른 날짜를 반환 (중복 흡수를 피하려고 창별로 다른 시작점을 쓴다).
    // to 는 YYYYMMDD 문자열. 그 날짜로부터 90일 전까지 봉을 넣는다.
    const y = Number(to.slice(0, 4))
    const m = Number(to.slice(4, 6))
    const d = Number(to.slice(6, 8))
    const base = new Date(Date.UTC(y, m - 1, d))
    const out = []
    for (let i = 0; i < 90; i += 1) {
      const dt = new Date(base.getTime() - i * 86400000)
      out.push({
        date:
          `${dt.getUTCFullYear()}` +
          `${String(dt.getUTCMonth() + 1).padStart(2, '0')}` +
          `${String(dt.getUTCDate()).padStart(2, '0')}`,
        open: 100,
        high: 101,
        low: 99,
        close: 100,
        volume: 1000,
      })
    }
    return out
  }

  const pool = Array.from({ length: 60 }, (_, i) => ({
    ticker: String(100000 + i).padStart(6, '0'),
    price: 100,
    tradeValueRaw: 1000,
  }))

  return (async () => {
    for (const c of pool) await SCREEN.enrich(c, { fetchFn })
    assert.equal(calls, 180, `종목당 3회 · 60종목 = 180회 여야 한다 (실측 ${calls})`)
    for (const [t, n] of perTicker) assert.equal(n, 3, `${t} 는 3회여야 한다 (실측 ${n})`)

    // 별도 상수 매치 0건 — PERIOD_PLAN.D 를 그대로 쓴다.
    const src = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'screen-candidates.mjs'), 'utf8')
    assert.doesNotMatch(
      src,
      // ⚠️ 봉 수를 리터럴로 박지 마라 — `want` 는 개정된다(7회차 250 → 251). 잡는 것은 "별도 상수" 자체다.
      /(?:const|let|var)\s+\w+\s*=\s*\{\s*want\s*:\s*\d+\s*,\s*windowDays/,
      '별도 창 상수를 만들지 마라 — PERIOD_PLAN.D 를 쓴다',
    )
    assert.match(src, /PERIOD_PLAN\.D\b/, 'PERIOD_PLAN.D 참조가 있어야 한다')
  })()
})

await check('G-D10 부분 실패 내성 — 3회 중 2번째 throw → 종목 유지 · 받은 봉으로 계산', () => {
  // ★ 첫 창 성공 (90봉) · 두 번째 throw · 세 번째 도달 안 함(빈 응답으로 break).
  //   결과: bars 90 정도 · indicators.rsi2 는 값 · sma200·high50w·bbWidthRank126 은 null.
  let call = 0
  const fetchFn = async (_ticker, { to }) => {
    call += 1
    if (call === 2) throw new Error('2번째 실패 (mock)')
    const y = Number(to.slice(0, 4))
    const m = Number(to.slice(4, 6))
    const d = Number(to.slice(6, 8))
    const base = new Date(Date.UTC(y, m - 1, d))
    const out = []
    for (let i = 0; i < 90; i += 1) {
      const dt = new Date(base.getTime() - i * 86400000)
      out.push({
        date:
          `${dt.getUTCFullYear()}` +
          `${String(dt.getUTCMonth() + 1).padStart(2, '0')}` +
          `${String(dt.getUTCDate()).padStart(2, '0')}`,
        open: 100,
        high: 101,
        low: 99,
        close: 100 + (i % 3),
        volume: 1000,
      })
    }
    return out
  }

  return (async () => {
    const r = await SCREEN.enrich({ ticker: '005930', price: 100, tradeValueRaw: 1000 }, { fetchFn })
    assert.ok(r, '종목을 버리면 안 된다 (부분 실패 내성)')
    assert.ok(r.indicators, 'indicators 블록이 실려야 한다')
    // 첫 창 = 90봉 (2번째 실패로 break)
    assert.ok(r.indicators.bars >= 80 && r.indicators.bars <= 100, `bars 는 90 근처 (실측 ${r.indicators.bars})`)
    // 요건 250 인 지표는 null · 요건 짧은 지표는 값
    assert.equal(r.indicators.sma200, null, 'sma200 은 200봉 요구 · 여기서는 null')
    assert.equal(r.indicators.high50w, null, 'high50w 는 250봉 요구 · null')
    assert.equal(r.indicators.bbWidthRank126, null, 'bbWidthRank126 은 146봉 요구 · null')
    assert.ok(Number.isFinite(r.indicators.rsi2), 'rsi2 는 4봉만 필요 · 값이 있어야 한다')
  })()
})

check('G-D11 지표 미달은 null 로 실린다 · bars < 250 이라도 짧은 지표는 값', () => {
  // 120봉 픽스처 — 봉 수를 직접 통제해 sma200·high50w·bbWidthRank126 은 null,
  // rsi2 는 값이어야 한다(§5.3 마지막 경고 · 일괄 게이트 금지).
  const candles = makeCandles(Array.from({ length: 120 }, (_, i) => 100 + i))
  const ind = SCREEN.computeIndicators(candles, '20260901')
  assert.equal(ind.bars, 120)
  assert.equal(ind.sma200, null, 'sma200 은 null (200봉 미달)')
  assert.equal(ind.high50w, null, 'high50w 는 null (250봉 미달)')
  assert.equal(ind.bbWidthRank126, null, 'bbWidthRank126 은 null (146봉 미달)')
  assert.ok(Number.isFinite(ind.rsi2), 'rsi2 는 값이 있어야 한다 (4봉만 필요)')
  // 0 이 아니어야 한다 — 세탁 방지
  assert.notEqual(ind.sma200, 0)
  assert.notEqual(ind.high50w, 0)
})

check('G-D12 plan.candidates[].indicators 통과 · apply-plan 은 검증하지 않는다', () => {
  // build-plan 은 planCandidate 산출물에 후보의 indicators 를 그대로 얹는다.
  // 여기서는 build-plan 을 spawn 하지 않고 소스에서 두 축을 잠근다:
  //   ⓐ apply-plan.mjs 에 `indicators` 매치 0건 (검증 대상 아님)
  //   ⓑ build-plan.mjs 에 후보의 indicators 를 계획에 통과시키는 경로
  const applyPlanSrc = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'apply-plan.mjs'), 'utf8')
  assert.doesNotMatch(applyPlanSrc, /\bindicators\b/, 'apply-plan 은 indicators 를 검증하지 않는다')
  const buildPlanSrc = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'build-plan.mjs'), 'utf8')
  assert.match(
    buildPlanSrc,
    /indicators\s*:\s*c\.indicators/,
    'build-plan 은 후보의 indicators 를 계획에 그대로 실어야 한다 (선택 필드 · §9.4)',
  )
})

await check('G-D59 데몬 상호배제 5계약 (ⓐ~ⓔ)', async () => {
  // ⓔ 판독 사본 없음 — daemonPid 관련 import 가 engine/daemonPid.mjs 하나뿐
  const src = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'screen-candidates.mjs'), 'utf8')
  const daemonPidImports = src.match(/from ['"][^'"]*daemonPid[^'"]*['"]/g) ?? []
  assert.equal(daemonPidImports.length, 1, `daemonPid import 는 1건이어야 한다 (실측 ${daemonPidImports.length})`)
  assert.match(daemonPidImports[0], /engine\/daemonPid\.mjs/, 'import 는 engine/daemonPid.mjs 만')
  assert.match(src, /acquireBuildPlanLock/, 'acquireBuildPlanLock 을 사용해야 한다')
  assert.doesNotMatch(src, /daemon\.pid|runningDaemonPid/, 'daemon.pid 판독 사본 금지')

  // ⓐ·ⓑ·ⓓ — spawn 으로 실제 락 상태를 만들어 확인
  const script = join(REPO_ROOT_PATH, 'scripts', 'screen-candidates.mjs')

  const tmpRoot = mkdtempSync(join(tmpdir(), 'gate-d59-'))
  const stateDir = join(tmpRoot, 'state')
  mkdirSync(stateDir, { recursive: true })
  try {
    // ⓐ 살아 있는 데몬 락 → screen-candidates 는 KIS 를 부르지 않고 exit ≠ 0.
    //   KIS 확인은 exit code + stderr 로 한다 (KIS 환경 필요 없음 — .env 이슈로 fail 하면 exit ≠ 0 이지만
    //   그건 이 게이트가 잡는 실패 원인이 아니다). 대신 stderr 에 "데몬" 이라는 토큰이 있어야 한다.
    writeFileSync(join(stateDir, 'daemon.pid'), String(process.pid), { mode: 0o600 })
    let r = spawnSync(process.execPath, [script, '--regime', 'UPTREND'], {
      env: { ...process.env, STOCK_ROOT: tmpRoot },
      encoding: 'utf8',
      timeout: 15000,
    })
    assert.notEqual(r.status, 0, `살아 있는 데몬 락 → exit ≠ 0 (실측 ${r.status})`)
    assert.match(r.stderr, /데몬/, `stderr 에 "데몬" 토큰이 있어야 한다: ${r.stderr}`)

    // ⓓ stale 데몬 락 (죽은 pid) → 무시하고 정상 실행 시도
    //   → KIS 환경이 있으면 다른 곳에서 실패할 수 있지만, "데몬" 사유로는 실패하지 않아야 한다.
    //   .env 가 없어도 acquireBuildPlanLock 은 통과한다 — 그 뒤 KIS 조회에서 실패한다.
    //   여기서는 "데몬" 사유가 아닌지만 확인.
    const deadPid = 999_999
    writeFileSync(join(stateDir, 'daemon.pid'), String(deadPid), { mode: 0o600 })
    r = spawnSync(process.execPath, [script, '--regime', 'UPTREND'], {
      env: { ...process.env, STOCK_ROOT: tmpRoot, KIS_APP_KEY: '', KIS_APP_SECRET: '' },
      encoding: 'utf8',
      timeout: 15000,
    })
    // stale 이면 "데몬이 실행 중" 사유로 죽지 않아야 한다. KIS 사유로 죽는 것은 상관 없다.
    assert.doesNotMatch(r.stderr, /데몬\(pid=\d+\)이 실행 중/, `stale 데몬 락은 무시해야 한다: ${r.stderr}`)

    // ⓑ 락 없음 · KIS 도 없으면 KIS 사유로 실패하지만 락 사유는 아니다.
    //   (이미 위에서 통과)
    unlinkSync(join(stateDir, 'daemon.pid'))

    // ⓒ write-then-check — 실행 중에는 자기 build-plan 락을 먼저 쓴다.
    //   GUI 쪽 checkStartBlocked 실측:
    //   그 사이 GUI 의 checkStartBlocked 가 사유 `AUTO_START_DEFER_REASON` 을 낸다.
    //   여기서는 GUI 사본에 그 상수가 있는지만 확인 — spec §11.S2.1 5회차 권고 4.
    const guiSrc = readFileSync(join(REPO_ROOT_PATH, 'gui', 'main', 'daemonControl.ts'), 'utf8')
    assert.match(
      guiSrc,
      /AUTO_START_DEFER_REASON\s*=\s*'계획 편성 실행 중'/,
      `GUI 의 checkStartBlocked 가 지연 사유(AUTO_START_DEFER_REASON)를 낸다 · 이 게이트는 spec §11.S2.1 5회차 권고 4 를 잠근다`,
    )
    assert.match(guiSrc, /liveBuildPlanPidFromFile/, `GUI 가 build-plan.pid 를 본다`)
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// 스펙 ⑤ S3 — 전략 규칙 계층 + 배정 배선 (G-D13~G-D22 · G-D51~G-D53 · G-D57)
//
// ★ 이 세션이 끝난 시점의 정합성: `settings` 배열이 여전히 `default-*` 라
//   `resolveActiveStrategies` 의 list 에 새 전략이 들어가지 않는다 → 실운영에서
//   `matchesCandidate` 가 호출되지 않는다 → **매매 동작 0줄 변경**. 아래 게이트는
//   전부 픽스처로 규칙 계층을 직접 두드린다.
// ---------------------------------------------------------------------------

/** §7.9 6조건과 8전략 조건을 **전부 통과**하는 지표 블록 (§9.4 형태). */
const dInd = (over = {}) => ({
  asOf: '2026-09-03',
  bars: 250,
  // §7.9 공통 모멘텀 6조건 (10000 > 8000 · 10000 >= 11000 × 0.85 = 9350)
  ret63: 0.05,
  ret126: 0.1,
  ret250: 0.2,
  prevClose: 10000,
  sma200: 8000,
  ma200Slope: 12,
  high50w: 11000,
  // 전략별 조건
  high20: 9900,
  low10: 9000,
  prevHigh: 10100,
  prevLow: 9400,
  bbUpper: 10500,
  bbMiddle: 10000,
  bbLower: 9500,
  bbWidthRank126: 1,
  prevVolume: 200000,
  volAvg20: 150000,
  rsi2: 5,
  sma5: 10200,
  sma20: 10100,
  sma60: 10000,
  sma5Prev: 10000,
  sma20Prev: 10050,
  macd: 50,
  macdSignal: 40,
  macdPrev: 30,
  macdSignalPrev: 45,
  chaikinOsc: 1200,
  chaikinOscPrev: 900,
  adWindowFlat: false,
  adFlatBars: 0,
  atr20: 200,
  ...over,
})

const dCand = (over = {}, ticker = '000001') => ({ ticker, name: '테스트', indicators: dInd(over) })

/** 전략 행 픽스처. 국면은 호출부가 고른다 — `strategyEligible` 를 통과시키기 위한 최소 조정. */
const dStrat = (key, over = {}) => ({ ...SEED_STRATEGIES[key], allowed_regimes: ['UPTREND'], ...over })

const D_TREND_KEYS = [
  'turtle-20d-breakout',
  'volatility-breakout-lw',
  'bollinger-squeeze-breakout',
  'macd-cross',
  'golden-cross-align',
  'chaikin-ad-line',
]
const D_REVERSION_KEYS = ['bollinger-lower-reversion', 'rsi2-pullback']
const D_ALL_KEYS = [...D_TREND_KEYS, ...D_REVERSION_KEYS]

console.log('\n스펙 ⑤ S3 — 전략 규칙 · 배정 (G-D13~G-D22)')

check('G-D13 matchesCandidate 삽입 위치 — 정원 → strategyEligible → matchesCandidate · 2인자 시그니처 유지', () => {
  const src = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'build-plan.mjs'), 'utf8')
  const body = src.slice(src.indexOf('export function assignByPriority'))
  const iLeft = body.indexOf('left.get(x.key)')
  const iElig = body.indexOf('strategyEligible(x.strategy, regimeName)')
  // ⚠️ 인자는 `x.key` 다 — 정원·c.strategyKey·포지션이 전부 그 축이라 식별자를 갈라 두지 않는다(S3 리뷰 권고).
  const iMatch = body.indexOf('matchesCandidate(c, x.key)')
  assert.ok(iLeft > 0 && iElig > 0 && iMatch > 0, '세 검사가 assignByPriority 안에 있어야 한다')
  assert.ok(iLeft < iElig, '정원(left) 검사가 strategyEligible 보다 앞')
  assert.ok(iElig < iMatch, 'matchesCandidate 는 strategyEligible 뒤 (④ 7회차 Z1)')
  // ④ 7회차 Z1 — strategyEligible 은 전략 적격성만 소유한다. 후보를 인자로 받지 않는다.
  assert.match(
    src,
    /export function strategyEligible\(strategy, regimeName\)/,
    'strategyEligible 시그니처는 (strategy, regimeName) 2인자여야 한다',
  )

  // ★ S3 정합성 계약 — **규칙 부재는 "조건 없음" 이지 "부적격" 이 아니다.**
  //   `strategyRules` 에 없는 키(사용자 정의 전략 · ③ 소유의 `core-monthly-factor`)는
  //   `matchesCandidate` 가 **true** 를 낸다(fail-open · ④ §11 층 1 fail-safe 와 같은 축).
  //   여기서 false 를 반환하는 구현은 **그 전략의 후보가 그날부터 0건**이 된다.
  //
  //   ⚠️ **픽스처는 `turtle-20d-breakout` 가 아니라 커스텀 키다** (`S6` 착수 전 선결 · 2026-09-08).
  //      예전에는 `turtle-20d-breakout` 로 쟀는데, `S6` 이 그 키를 **지우면**(§9.3) 픽스처가
  //      `undefined` 를 참조해 **설계상 옳은 이유로 실패**했다. ⛔ 그때 게이트를 통과시키려고
  //      자동 삭제·치환 방향으로 고치지 마라 — **계약은 키 이름이 아니라 "규칙 부재" 축이다.**
  //      커스텀 키는 삭제 대상이 아니므로 이 단언은 `S6` 전후로 같은 것을 잰다.
  //      ⛔ 이 키를 `strategyRules` 에 등록하지 마라 — 등록하는 순간 이 게이트가 공허해진다.
  const customKey = 'my-custom'
  assert.equal(strategyRules[customKey], undefined, `${customKey} 가 규칙을 얻었다 — 이 게이트가 공허해진다`)
  const legacy = [{ key: customKey, strategy: dStrat('turtle-20d-breakout', { strategy_key: customKey }) }]
  const noInd = { ticker: 'T00099', name: '지표없음' }
  const sk = []
  assert.equal(assignByPriority([noInd], legacy, 'UPTREND', sk).length, 1, '규칙 없는 전략은 ⑤ 이전 그대로 배정된다')
  assert.equal(noInd.strategyKey, customKey)
  assert.equal(sk.length, 0)
})


check('G-D14 후보 조건 불충족 → 다음 전략으로 · 앞 전략 정원은 소진되지 않는다', () => {
  const list = [
    { key: 'turtle-20d-breakout', strategy: dStrat('turtle-20d-breakout', { max_positions: 1 }) },
    { key: 'rsi2-pullback', strategy: dStrat('rsi2-pullback', { max_positions: 1 }) },
  ]
  // T1 은 터틀 실패(전일종가 < high20) · RSI2 통과. T2 는 터틀 통과.
  const t1 = dCand({ high20: 10500 }, 'T00001')
  const t2 = dCand({}, 'T00002')
  const skipped = []
  const assigned = assignByPriority([t1, t2], list, 'UPTREND', skipped)
  assert.equal(t1.strategyKey, 'rsi2-pullback', 'T1 은 조건을 만족하는 두 번째 전략으로 간다')
  // 터틀 정원(1)이 T1 에게 소진됐다면 T2 는 배정 실패했을 것이다.
  assert.equal(t2.strategyKey, 'turtle-20d-breakout', '앞 전략의 정원은 소진되지 않았다')
  assert.equal(assigned.length, 2)
  assert.equal(skipped.length, 0)
})

check('G-D15 전 전략 불충족 → skipped 1건 · assigned 0 · 에러 아님', () => {
  const list = [
    { key: 'turtle-20d-breakout', strategy: dStrat('turtle-20d-breakout') },
    { key: 'macd-cross', strategy: dStrat('macd-cross') },
  ]
  // 지표 블록이 통째로 없다 → 전 전략 fail-closed
  const c = { ticker: 'T00003', name: '지표없음' }
  const skipped = []
  const assigned = assignByPriority([c], list, 'UPTREND', skipped)
  assert.equal(assigned.length, 0)
  assert.equal(skipped.length, 1)
  assert.match(skipped[0], /T00003/)
  assert.equal(c.strategyKey, undefined)
})

check('G-D16 지표 null 은 fail-closed — sma200 부재 → rsi2-pullback false (0 으로 접지 않는다)', () => {
  const rule = strategyRules['rsi2-pullback']
  assert.equal(rule.matchesCandidate(dCand({ sma200: null })), false, 'null')
  assert.equal(rule.matchesCandidate(dCand({ sma200: undefined })), false, 'undefined')
  // ⚠️ 0 으로 접는 구현은 `prevClose > 0` 이 참이 되어 통과한다 — 그것이 이 케이스의 존재 이유다.
  assert.equal(rule.matchesCandidate(dCand({ sma200: 0 })), true, '실제 0 은 수치이므로 판정이 돈다(대조군)')
  // 문자열도 세탁하지 않는다.
  assert.equal(rule.matchesCandidate(dCand({ sma200: '8000' })), false, '문자열은 유한 수치가 아니다')
  assert.equal(rule.matchesCandidate(dCand()), true, '대조군 — 값이 있으면 판정이 돈다')
})

check('G-D17 터틀 진입 조건 + 창 경계 — high20 은 t-2 … t-21 (⑤ S3.1 · 6회차)', () => {
  const rule = strategyRules['turtle-20d-breakout']

  // 21봉 오름차순. 앞 20봉(t-2…t-21) 고가 최대 = **10000** · 마지막 봉(t-1) 고가 = **10100**.
  //  ⚠️ 두 값이 다른 것이 이 게이트의 본체다 — 5회차 정의(창에 t-1 포함)는 10100 을 낸다.
  const turtle21 = Array.from({ length: 21 }, (_, i) => {
    const high = i < 20 ? 9810 + i * 10 : 10100 // i=19 → 10000 (앞 20봉 최대)
    return {
      date: `202608${String(i + 1).padStart(2, '0')}`,
      open: high - 10,
      high,
      low: high - 20,
      close: i < 20 ? high - 5 : 10050,
      volume: 1000 + i,
    }
  })

  // ⓐ 창 경계 — computeIndicators 를 직접 부른다
  const ind = SCREEN.computeIndicators(turtle21, '20260907')
  assert.equal(ind.high20, 10000, 'high20 은 t-1 봉을 포함하지 않는다 — 10100 이면 5회차 정의로 회귀한 것이다')
  assert.equal(ind.prevHigh, 10100, '대조군 — 마지막 봉(t-1)의 고가')
  assert.equal(ind.prevClose, 10050, '대조군 — 마지막 봉(t-1)의 종가')

  // ⓑ 판정 — §7.9 6조건을 통과하는 픽스처에 위 두 값을 얹는다
  assert.equal(
    rule.matchesCandidate(dCand({ high20: ind.high20, prevClose: ind.prevClose })),
    true,
    '10050 >= 10000 → true',
  )
  // ⚠️ 옛 정의였다면 high20 = prevHigh = 10100 이고 10050 < 10100 이라 false 다.
  //    ⓐ·ⓑ 가 함께 두 정의를 구분한다(§17 6회차 필수 확인 5).
  assert.equal(
    rule.matchesCandidate(dCand({ high20: ind.prevHigh, prevClose: ind.prevClose })),
    false,
    '5회차 정의(t-1 포함)라면 false — 이 단언이 옛 구현을 잡는다',
  )

  // ⓒ 미달
  assert.equal(rule.matchesCandidate(dCand({ high20: 10000, prevClose: 9990 })), false, '9990 < 10000 → false')

  // ⓓ triggerFrom 이 **같은 값**이다 — 한쪽만 옛 창으로 남으면 5회차의 이중 문턱이 되살아난다
  assert.equal(rule.triggerFrom(ind), ind.high20, 'triggerFrom === high20')
  assert.equal(rule.triggerFrom(ind), 10000)
  assert.notEqual(rule.triggerFrom(ind), ind.prevHigh, 'triggerFrom 은 prevHigh(10100)가 아니다')

  // ⓔ §7.9 6조건 중 하나라도 거짓이면 false
  const breaks = [
    { ret63: -0.01 },
    { ret126: -0.01 },
    { ret250: -0.01 },
    { sma200: 10000 }, // prevClose > sma200 이 깨진다 (같으면 거짓)
    { ma200Slope: 0 }, // 양수여야 한다
    { high50w: 20000 }, // 10000 < 20000 × 0.85 = 17000
  ]
  for (const b of breaks) {
    assert.equal(rule.matchesCandidate(dCand(b)), false, `§7.9 위반: ${JSON.stringify(b)}`)
  }

  // ⓕ 봉 수 경계 — 자른 뒤 20봉이 있어야 값이 난다. **자르지 않는 구현은 20봉에서 값을 내 실패한다.**
  assert.equal(
    SCREEN.computeIndicators(turtle21.slice(0, 20), '20260907').high20,
    null,
    '20봉 → 자르면 19봉 → null (0 으로 메우지 않는다)',
  )
  assert.ok(Number.isFinite(ind.high20), '21봉이면 값이 있다')
  assert.equal(rule.matchesCandidate(dCand({ high20: null })), false, 'high20 이 null 이면 fail-closed')
})

check('G-D18 §7.9 는 평균회귀 2종에 적용되지 않는다 (카탈로그 §2.0 경고 회귀)', () => {
  // 기준 후보는 8전략 조건을 전부 통과한다 — 아래 차이가 모멘텀 축 하나임을 보장한다.
  for (const k of D_ALL_KEYS) {
    assert.equal(strategyRules[k].matchesCandidate(dCand()), true, `기준 후보는 ${k} 를 통과해야 한다`)
  }
  const bear = dCand({ ret63: -0.2, ret126: -0.3, ret250: -0.4 })
  for (const k of D_TREND_KEYS) {
    assert.equal(strategyRules[k].matchesCandidate(bear), false, `추세추종 ${k} 는 §7.9 로 탈락해야 한다`)
  }
  for (const k of D_REVERSION_KEYS) {
    assert.equal(strategyRules[k].matchesCandidate(bear), true, `평균회귀 ${k} 는 §7.9 를 보지 않는다`)
  }
})

check('G-D19 RSI2 임계·추세 필터 — 10 이하 · 전일종가 > SMA200', () => {
  const rule = strategyRules['rsi2-pullback']
  assert.equal(rule.matchesCandidate(dCand({ rsi2: 10 })), true, '10 은 이하라 true')
  assert.equal(rule.matchesCandidate(dCand({ rsi2: 10.1 })), false, '10.1 은 false')
  assert.equal(rule.matchesCandidate(dCand({ sma200: 10000 })), false, '종가와 같으면 false (초과여야 한다)')
  assert.equal(rule.matchesCandidate(dCand({ sma200: 12000 })), false, '200일선 아래는 false')
})

check('G-D20 볼린저 하단 이탈 후 복귀', () => {
  const rule = strategyRules['bollinger-lower-reversion']
  assert.equal(rule.matchesCandidate(dCand({ prevLow: 9400, prevClose: 10000, bbLower: 9500 })), true)
  assert.equal(rule.matchesCandidate(dCand({ prevLow: 9500 })), false, '이탈하지 않았다 (같으면 false)')
  assert.equal(rule.matchesCandidate(dCand({ prevClose: 9500 })), false, '복귀하지 않았다 (같으면 false)')
  assert.equal(rule.matchesCandidate(dCand({ prevClose: 9400 })), false, '밴드 아래 마감')
})

check('G-D21 MACD 교차 + 0선 — 세 조건 전부여야 true', () => {
  const rule = strategyRules['macd-cross']
  assert.equal(rule.matchesCandidate(dCand()), true, '기준 (30<=45 · 50>40 · 50>0)')
  assert.equal(rule.matchesCandidate(dCand({ macdPrev: 46 })), false, '전전일에 이미 교차 위였다')
  assert.equal(rule.matchesCandidate(dCand({ macdSignal: 50 })), false, '전일 교차가 없다 (같으면 false)')
  assert.equal(rule.matchesCandidate(dCand({ macd: -1, macdSignal: -2 })), false, '0선 아래')
  assert.equal(rule.matchesCandidate(dCand({ macd: 0, macdSignal: -2 })), false, '0 은 초과가 아니다')
})

check('G-D22 8행 시딩 정합 — seed-strategies ↔ 0018 · CHECK 제약 · R:R 하한', () => {
  const sql = readFileSync(join(REPO_ROOT_PATH, 'supabase', 'migrations', '0018_daily_strategies.sql'), 'utf8')
  // ⑤ S6 이 2·3절(settings UPDATE · 옛 3행 DELETE)을 채웠다 — 순서는 `G-D42` 가 잰다.
  assert.doesNotMatch(sql, /orb-opening-range/, 'ORB 는 어디에도 만들지 않는다 (§4.3)')
  assert.match(
    sql,
    /insert into public\.schema_version \(version\) values \(18\) on conflict do nothing;/,
    'schema_version 18 을 기록해야 한다 — 없으면 미러가 매 기동 재적용한다',
  )
  assert.match(sql, /on conflict \(strategy_key\) do nothing/, '재적용 안전')

  for (const key of D_ALL_KEYS) {
    const s = SEED_STRATEGIES[key]
    assert.ok(s, `seed-strategies 에 ${key} 가 있어야 한다`)
    const re = new RegExp(
      `\\('${key}',\\s*'([^']*)',\\s*` +
        `(-?[\\d.]+),\\s*(-?[\\d.]+),\\s*(-?[\\d.]+),\\s*(-?[\\d.]+),\\s*(-?[\\d.]+),\\s*(-?[\\d.]+),\\s*(-?[\\d.]+),\\s*` +
        `(true|false),\\s*array\\[([^\\]]*)\\]\\)`,
    )
    const m = sql.match(re)
    assert.ok(m, `0018 에 ${key} 행이 있어야 한다`)
    const [, displayName, maxPos, sizePct, stop, tp1, tp2, trail, dailyLoss, allowNew, regimesRaw] = m
    assert.equal(displayName, s.display_name, `${key} display_name`)
    assert.equal(Number(maxPos), s.max_positions, `${key} max_positions`)
    assert.equal(Number(sizePct), s.position_size_pct, `${key} position_size_pct`)
    assert.equal(Number(stop), s.stop_loss_pct, `${key} stop_loss_pct`)
    assert.equal(Number(tp1), s.take_profit_1_pct, `${key} take_profit_1_pct`)
    assert.equal(Number(tp2), s.take_profit_2_pct, `${key} take_profit_2_pct`)
    assert.equal(Number(trail), s.trailing_stop_pct, `${key} trailing_stop_pct`)
    assert.equal(Number(dailyLoss), s.max_daily_loss_pct, `${key} max_daily_loss_pct`)
    assert.equal(allowNew === 'true', s.allow_new_entry, `${key} allow_new_entry`)
    const regimes = regimesRaw.split(',').map((x) => x.trim().replace(/'/g, ''))
    assert.deepEqual(regimes, s.allowed_regimes, `${key} allowed_regimes`)

    // ④ X3 — 새틀라이트는 tp2 가 필수다 (strategyEligible 이 거른다)
    assert.ok(s.take_profit_2_pct > 0, `${key} take_profit_2_pct > 0`)
    // R:R 하한 (호가 반올림 전 · 실제 반올림 뒤 검증은 G-D57)
    assert.ok(
      s.take_profit_1_pct >= Math.abs(s.stop_loss_pct) * 1.5,
      `${key} tp1(${s.take_profit_1_pct}) >= |stop|×1.5`,
    )
    // 0006 CHECK 3종
    assert.ok(s.stop_loss_pct < 0 && s.trailing_stop_pct > 0 && s.max_daily_loss_pct < 0, `${key} CHECK 부호`)
    assert.ok(s.allowed_regimes.length >= 1, `${key} at_least_one_regime`)
    assert.ok(!s.allowed_regimes.includes('DOWNTREND'), `${key} no_downtrend_strategy`)
  }
  // ⛔ ORB 는 시딩 상수에도 없다 (실체가 있으면 사용자가 GUI 에서 켤 수 있다)
  assert.equal(SEED_STRATEGIES['orb-opening-range'], undefined)
  // ⑤ S6 — 코어 상수는 남고(③ 소유 · 없으면 코어 편성 전부 exit 1) 옛 3종은 사라졌다.
  assert.ok(SEED_STRATEGIES['core-monthly-factor'], 'core-monthly-factor 는 삭제 대상이 아니다')
})

console.log('\n스펙 ⑤ S3.1 — 지표 공급 정정 (G-D60~G-D62 · 축 A~D)')

check('G-D60 requiredIndicators ⊆ computeIndicators 키 집합 — 8전략 전부 (거짓 확신 방어)', () => {
  // ⚠️ 키 집합 K 를 **하드코딩하지 마라.** computeIndicators 를 실제로 돌려 만든다 —
  //    두 파일이 실제로 만나는 지점을 재는 것이 이 게이트의 전부다. 손으로 적은 목록은
  //    다음 회차에 목록만 갱신되고 결함(배정 영구 0건)이 되살아난다.
  // ⚠️ 길이도 리터럴로 적지 마라 — 실운영 공급값을 참조한다 (7회차 · `G-D62` ⓐ 와 같은 규약).
  const ind = SCREEN.computeIndicators(
    makeCandles(Array.from({ length: PERIOD_PLAN.D.want }, (_, i) => 100 + i)),
    '20260907',
  )
  const K = new Set(Object.keys(ind))
  const missing = []
  for (const [key, rule] of Object.entries(strategyRules)) {
    for (const k of rule.requiredIndicators) if (!K.has(k)) missing.push(`${key} → ${k}`)
  }
  assert.deepEqual(
    missing,
    [],
    `computeIndicators 가 싣지 않는 지표가 있다 (그 전략은 배정 영구 0건): ${missing.join(' · ')}`,
  )
  assert.equal(Object.keys(strategyRules).length, 8, '8전략 전부가 검사 대상이어야 한다')
  // §9.4.1 4필드가 실제로 K 에 있다 (S3.1 의 산출물)
  for (const k of ['prevVolume', 'volAvg20', 'sma5Prev', 'sma20Prev']) {
    assert.ok(K.has(k), `§9.4.1 4필드 누락: ${k}`)
  }
})

check('G-D61 §9.4.1 4필드 계산 규약 (ⓐ~ⓕ)', () => {
  // ⓐⓑ 거래량 — makeCandles 의 volume 은 1000 + i
  const c250 = makeCandles(Array.from({ length: 250 }, (_, i) => 100 + i))
  const ind250 = SCREEN.computeIndicators(c250, '20260907')
  assert.equal(ind250.prevVolume, 1249, 'prevVolume = 마지막 봉(t-1)의 volume')
  // 창은 t-1 … t-20 = volume 1230…1249 → 산술평균 (1230 + 1249) / 2
  assert.equal(ind250.volAvg20, 1239.5, 'volAvg20 = 거래량 20봉 SMA (손계산 일치)')

  // ⓑ 봉 20 미만 → null (prevVolume 은 살아 있다 — 요건이 다르다)
  const ind19 = SCREEN.computeIndicators(makeCandles(Array.from({ length: 19 }, (_, i) => 100 + i)), '20260907')
  assert.equal(ind19.volAvg20, null, '19봉 → volAvg20 null')
  assert.equal(ind19.prevVolume, 1018, '19봉이라도 prevVolume 은 값')

  // ⓑ 창 안에 유한 수치가 아닌 volume 이 하나라도 있으면 창째로 null (평균 오염 금지)
  for (const bad of [null, undefined, NaN, '1500']) {
    const dirty = c250.map((x, i) => (i === 240 ? { ...x, volume: bad } : x))
    const r = SCREEN.computeIndicators(dirty, '20260907')
    assert.equal(r.volAvg20, null, `창 안 volume=${String(bad)} → null (0 으로 세탁 금지)`)
    assert.equal(r.prevVolume, 1249, '창 안 결측이므로 prevVolume 은 영향 없다')
  }
  // 창 **밖**(t-21 이전) 결측은 volAvg20 을 죽이지 않는다 — 대조군
  const outside = c250.map((x, i) => (i === 100 ? { ...x, volume: null } : x))
  assert.equal(SCREEN.computeIndicators(outside, '20260907').volAvg20, 1239.5, '창 밖 결측은 무관')
  // 마지막 봉 volume 결측 → prevVolume null (0 이 아니다)
  const noLastVol = c250.map((x, i) => (i === 249 ? { ...x, volume: null } : x))
  assert.equal(
    SCREEN.computeIndicators(noLastVol, '20260907').prevVolume,
    null,
    'prevVolume 은 null — 0 으로 접지 않는다',
  )

  // ⓑ 소스 grep — `|| 0` 세탁 금지 (주석 줄은 제외한다)
  const scCode = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'screen-candidates.mjs'), 'utf8')
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n')
  assert.doesNotMatch(scCode, /\|\|\s*0\b/, '`|| 0` 세탁 금지 — 결측은 명시 분기로 null 을 낸다')
  assert.doesNotMatch(scCode, /Number\s*\([^)]*\)\s*\|\|\s*0/, '`Number(v) || 0` 세탁 금지')

  // ⓒ sma5Prev·sma20Prev 는 t-2 기준 — 마지막 봉 종가가 극단값이어도 영향을 받지 않는다
  const ex = SCREEN.computeIndicators(makeCandles([...Array.from({ length: 20 }, () => 100), 300]), '20260907')
  assert.equal(ex.sma20Prev, 100, 'sma20Prev 는 t-2 기준 — 마지막 봉 300 의 영향을 받지 않는다')
  assert.equal(ex.sma5Prev, 100, 'sma5Prev 도 t-2 기준')
  assert.equal(ex.sma20, 110, '대조군 — sma20 은 t-1 기준이라 300 의 영향을 받는다 (2200/20)')
  assert.equal(ex.sma5, 140, '대조군 — sma5 도 영향을 받는다 (700/5)')

  // ⓓ sma5·sma20·sma60·sma200 은 t-1 기준 그대로 (자르지 않는다 · 회귀)
  //    close = i 인 250봉: 마지막 창의 산술평균이 손계산과 일치해야 한다.
  const asc = SCREEN.computeIndicators(makeCandles(Array.from({ length: 250 }, (_, i) => i)), '20260907')
  assert.equal(asc.sma5, 247, 'sma5 = mean(245..249)')
  assert.equal(asc.sma20, 239.5, 'sma20 = mean(230..249)')
  assert.equal(asc.sma60, 219.5, 'sma60 = mean(190..249)')
  assert.equal(asc.sma200, 149.5, 'sma200 = mean(50..249)')
  assert.equal(asc.sma5Prev, 246, 'sma5Prev = mean(244..248) — 한 칸 앞')
  assert.equal(asc.sma20Prev, 238.5, 'sma20Prev = mean(229..248) — 한 칸 앞')

  // ⓔ 봉 수 경계 — 원배열 6 미만 / 21 미만이면 각각 null
  const nBars = (n) => SCREEN.computeIndicators(makeCandles(Array.from({ length: n }, (_, i) => 100 + i)), '20260907')
  assert.ok(Number.isFinite(nBars(6).sma5Prev), '6봉 → sma5Prev 값')
  assert.equal(nBars(5).sma5Prev, null, '5봉 → sma5Prev null')
  assert.ok(Number.isFinite(nBars(21).sma20Prev), '21봉 → sma20Prev 값')
  assert.equal(nBars(20).sma20Prev, null, '20봉 → sma20Prev null')

  // ⓕ **7회차 삭제.** `matchesCandidate` 통과 단언은 `G-D62` 가 소유한다.
  //    ⚠️ 여기 있던 260봉 픽스처는 **실운영에 존재할 수 없는 봉 수**였다(공급 상한은
  //    `PERIOD_PLAN.D.want`). 주석이 *"ret250 이 251봉을 요구하므로 250봉으로는 부족하다"* 라고
  //    사실을 관측하고도 그 봉 수로 우회해, **실운영에서는 여전히 배정 0건인데 게이트가 초록**
  //    이었다. ⛔ 이 게이트에 통과 단언을 되살리지 마라 — 이 게이트는 4필드의 **계산 규약**만
  //    소유한다. 값이 실제로 판정을 통과시키는가는 `G-D62`(실운영 봉 수)가 잰다.

  // ⓖ `volAvg20 === 0` 은 `null` 이 아니다 — 0(관측값)과 결측을 가른다 (§7.4.1 · 7회차 신설)
  const halted = c250.map((x) => ({ ...x, volume: 0 }))
  const indHalted = SCREEN.computeIndicators(halted, '20260907')
  assert.equal(indHalted.volAvg20, 0, 'volAvg20 === 0 — ⛔ null 로 접지 마라(조용한 변환 · 관측이 사라진다)')
  assert.equal(indHalted.prevVolume, 0, 'prevVolume === 0 — 0 은 실제로 관측된 값이다')
  assert.notEqual(indHalted.volAvg20, null)
  // 거르는 자리는 **규칙 계층 하나**다 (§7.4.1) — 공허참 차단의 실제 단언은 `G-D62` ⓔ 가 갖는다.
})

// ---------------------------------------------------------------------------
// G-D62 — 값 축의 끝 (⑤ 7회차 신설)
//
// ⚠️ **이 게이트의 존재 이유:** 6회차까지 `computeIndicators → matchesCandidate` 를 **끝까지**
//    통과시키는 게이트가 한 건도 없었다. `dInd`(하드코딩 지표)를 얹는 게이트만 있었고, 그래서
//    공급(250봉) < 요구(251봉 · `ret250` = `period + 1`)이라 **추세추종 6전략이 실운영에서 배정
//    영구 0건**인 상태를 아무도 못 잡았다. 여기는 **실운영과 같은 봉 수**로 그 축을 잰다.
// ---------------------------------------------------------------------------

/** 실운영 공급 봉 수. ⛔ 리터럴로 적지 마라 — `PERIOD_PLAN.D.want` 하나가 소유한다. */
const D_WANT = PERIOD_PLAN.D.want

/** 봉 하나. 종가가 고가 쪽에 붙어 A/D 가 **매집**으로 잡힌다 (CLV = +0.5 · §7.3). */
const gBar = (c, over = {}) => ({
  date: '20260101',
  open: c,
  high: c + 1,
  low: c - 3,
  close: c,
  volume: 100000,
  ...over,
})

/**
 * 픽스처 빌더 — ⓐ 계약을 **런타임으로** 강제한다.
 *
 * ⛔ `PERIOD_PLAN.D.want` 보다 긴 배열은 실운영에 존재할 수 없다(`fetchSeries` 가 `.slice(-want)`).
 *    6회차가 정확히 그 봉 수(260)로 우회해 초록을 만들었다 — 그래서 grep 이 아니라 **던진다.**
 *    짧은 쪽은 실재한다(수집 실패·신규 상장)이라 허용한다.
 */
const gFix = (closes, { tail = {}, each = () => ({}) } = {}) => {
  if (closes.length > D_WANT) {
    throw new Error(
      `픽스처 ${closes.length}봉 > PERIOD_PLAN.D.want(${D_WANT}) — 실운영에 존재할 수 없는 봉 수다`,
    )
  }
  return closes.map((c, i) => gBar(c, { ...each(i, closes.length, c), ...(i === closes.length - 1 ? tail : {}) }))
}

/** ⓑ 후보의 지표는 **`computeIndicators` 반환 객체 그대로**다. ⛔ `dInd` 를 얹지 않는다. */
const gInd = (candles) => SCREEN.computeIndicators(candles, '20260907')
const gMatch = (key, candles) =>
  strategyRules[key].matchesCandidate({ ticker: '000002', name: 'G-D62', indicators: gInd(candles) })

/** 단조 상승 종가. §7.9 6조건·MACD·A/D 가 전부 성립하는 기준 시나리오. */
const gUp = (n) => Array.from({ length: n }, (_, i) => 100 + i)
/** 상승 → 19봉 하락(t-2 역배열·MACD 데드크로스) → 마지막 봉 급등(t-1 교차). */
const gCross = (n, jump) => {
  const c = gUp(n - 20)
  const top = c[c.length - 1]
  for (let i = 1; i <= 19; i += 1) c.push(top - i * 2)
  c.push(top + jump)
  return c
}
/** 상승 → 마지막 4봉 연속 하락. Wilder RSI(2) 가 10 이하로 내려간다. */
const gRsi = (n) => {
  const c = gUp(n - 4)
  const top = c[c.length - 1]
  for (let i = 1; i <= 4; i += 1) c.push(top - i)
  return c
}
/** 마지막 봉에 깊은 아래꼬리 — 밴드 하단 이탈 후 종가 복귀(§7.5). */
const gDeepWick = (n) => ({ tail: { low: 100 + n - 1 - 100 } })

check('G-D62 ⭐ 실운영 봉 수에서 computeIndicators → matchesCandidate 통과 (ⓐ~ⓗ)', () => {
  // >>> G-D62 BODY START
  // ⓐ 픽스처 봉 수 = PERIOD_PLAN.D.want. 초과 픽스처는 만들 수 없다(런타임 차단).
  assert.throws(
    () => gFix(gUp(D_WANT + 1)),
    /실운영에 존재할 수 없는 봉 수/,
    'want 보다 긴 픽스처는 만들 수 없어야 한다 — 6회차가 정확히 이 방식으로 우회했다',
  )
  const up = gFix(gUp(D_WANT))
  const indUp = gInd(up)
  assert.equal(indUp.bars, D_WANT, `픽스처는 실운영 공급 봉 수여야 한다 (want=${D_WANT})`)

  // ⓒ 8전략의 requiredIndicators 가 전부 유한 수치다 (= hasAllIndicators 통과).
  //    하나라도 유한하지 않으면 그 전략은 실운영에서 배정 영구 0건이다.
  const notFinite = []
  for (const [key, rule] of Object.entries(strategyRules)) {
    for (const k of rule.requiredIndicators) {
      const v = indUp[k]
      if (!(typeof v === 'number' && Number.isFinite(v))) notFinite.push(`${key} → ${k} = ${String(v)}`)
    }
  }
  assert.deepEqual(
    notFinite,
    [],
    `bars=${indUp.bars} 에서 유한하지 않은 지표가 있다 — 그 전략은 실운영 배정 영구 0건이다: ${notFinite.join(' · ')}`,
  )

  // ⓓ 8전략 각각 true 인 픽스처가 존재한다 — 지표는 전부 computeIndicators 산출값이다.
  const cross = gFix(gCross(D_WANT, 80))
  const lowRev = gFix(gUp(D_WANT), gDeepWick(D_WANT))
  const rsiPull = gFix(gRsi(D_WANT))
  const passing = {
    'turtle-20d-breakout': up,
    'volatility-breakout-lw': up,
    'bollinger-squeeze-breakout': up,
    'chaikin-ad-line': up,
    'macd-cross': cross,
    'golden-cross-align': cross,
    'bollinger-lower-reversion': lowRev,
    'rsi2-pullback': rsiPull,
  }
  assert.deepEqual(
    Object.keys(passing).sort(),
    Object.keys(strategyRules).sort(),
    '8전략 전부에 통과 픽스처가 있어야 한다',
  )
  for (const [key, c] of Object.entries(passing)) {
    assert.equal(gMatch(key, c), true, `${key} 가 실운영 봉 수(${D_WANT})에서 통과해야 한다`)
  }

  // ⓔ 대칭 — 조건 한 항을 깨면 false. 무조건 참인 판정이 아님을 보인다.
  const haltedVol = gFix(gUp(D_WANT), { each: (i, n) => (i >= n - 20 ? { volume: 0 } : {}) })
  const noJump = gFix(gCross(D_WANT, -40))
  const lastClose = 100 + D_WANT - 1
  const failing = [
    // 터틀 — 전일 종가를 20일 창 최고가 아래로
    ['turtle-20d-breakout', gFix([...gUp(D_WANT - 1), lastClose - 5])],
    // LW — 레인지 0 (전일 고가 === 전일 저가)
    ['volatility-breakout-lw', gFix(gUp(D_WANT), { tail: { high: lastClose, low: lastClose } })],
    // 스퀴즈 — §7.4.1 공허참: 20봉 전부 거래정지(0) 라 분모가 0 이다
    ['bollinger-squeeze-breakout', haltedVol],
    // 스퀴즈 — 전일 거래량이 20일 평균 미만
    ['bollinger-squeeze-breakout', gFix(gUp(D_WANT), { tail: { volume: 1 } })],
    // 볼린저 복귀 — 아래꼬리가 없다(밴드 하단을 이탈하지 않았다)
    ['bollinger-lower-reversion', up],
    // RSI2 — 상승 일변도라 RSI(2) = 100
    ['rsi2-pullback', up],
    // MACD·골든크로스 — 마지막 봉 급등이 없어 교차가 일어나지 않는다
    ['macd-cross', noJump],
    ['golden-cross-align', noJump],
    // 차이킨 — 종가가 저가 쪽에 붙어 분산(A/D 하락)
    ['chaikin-ad-line', gFix(gUp(D_WANT), { each: (i, n, c) => ({ high: c + 3, low: c - 1 }) })],
  ]
  for (const [key, c] of failing) {
    assert.equal(gMatch(key, c), false, `${key} — 조건 한 항을 깬 픽스처는 false 여야 한다`)
  }
  // ⚠️ 공허참 차단 대조군 — `volAvg20 > 0` 이 없는 구현은 `0 >= 0` 이 참이라 여기서 실패한다.
  const indHalted = gInd(haltedVol)
  assert.equal(indHalted.volAvg20, 0, '거래정지 픽스처의 분모는 0 이다 (null 이 아니다 · G-D61 ⓖ)')
  assert.equal(indHalted.bbWidthRank126, 1, '평평한 20봉이라 스퀴즈 조건 자체는 성립한다 — 막는 것은 분모다')

  // ⓕ 공급 ≥ 요구 불변식 (§16 불변식 19). N* 는 **탐색으로 구한다** — 상수로 적으면 지표가
  //    추가될 때 그 상수만 낡고 결함이 되살아난다(이 게이트의 존재 이유가 정확히 그것이다).
  let nStar = null
  for (let n = 1; n <= D_WANT && nStar === null; n += 1) {
    const ind = gInd(gFix(gUp(n)))
    let ok = true
    for (const rule of Object.values(strategyRules)) {
      for (const k of rule.requiredIndicators) {
        const v = ind[k]
        if (!(typeof v === 'number' && Number.isFinite(v))) {
          ok = false
          break
        }
      }
      if (!ok) break
    }
    if (ok) nStar = n
  }
  assert.ok(
    nStar !== null,
    `요구 봉 수 N* 를 PERIOD_PLAN.D.want(${D_WANT}) 안에서 찾지 못했다 — 공급 < 요구다(§16 불변식 19). ` +
      '8전략 중 일부가 실운영 배정 영구 0건이다. `PERIOD_PLAN.D.want` 를 올려라.',
  )
  assert.ok(D_WANT >= nStar, `공급 < 요구: PERIOD_PLAN.D.want(${D_WANT}) < N*(${nStar})`)

  // ⓖ 회귀 대조 — 개정 전 공급(250)으로 되돌리면 깨진다. 여기가 초록이면 want 가 되돌아간 것이다.
  const prevSupply = 250 // ⚠️ 7회차 **이전** 공급값. 회귀 대조 전용 리터럴이다 — 픽스처 기본값으로 쓰지 마라.
  assert.ok(prevSupply < D_WANT, `개정 전 공급(${prevSupply})은 현재 want(${D_WANT})보다 작아야 한다`)
  const indPrev = gInd(gFix(gUp(prevSupply)))
  assert.equal(indPrev.ret250, null, `${prevSupply}봉에서는 12개월 수익률이 null 이다 (periodReturn 은 period + 1 봉을 요구한다)`)
  for (const key of D_TREND_KEYS) {
    assert.equal(
      gMatch(key, gFix(gUp(prevSupply))),
      false,
      `${key} 는 ${prevSupply}봉에서 false 여야 한다 — 이것이 6회차 차단의 재현 케이스다`,
    )
  }
  // 평균회귀 2종은 §7.9 를 보지 않으므로 개정 전 공급에서도 true 가 가능하다 (G-D18 축과 정합)
  assert.equal(gMatch('bollinger-lower-reversion', gFix(gUp(prevSupply), gDeepWick(prevSupply))), true)
  assert.equal(gMatch('rsi2-pullback', gFix(gRsi(prevSupply))), true)

  // ⓗ 호출 수 불변 근거를 함께 잠근다 (§5.3). 창을 넓히면 그 논증이 깨진다.
  assert.equal(PERIOD_PLAN.D.windowDays, 150, 'windowDays 를 늘리면 §5.3 호출 수 불변 논증이 깨진다')
  assert.equal(PERIOD_PLAN.D.maxCalls, 3, 'maxCalls 3 불변')
  // ⚠️ **want 는 요청값이지 도달 가능값이 아니다** (S3.1 2차 리뷰 권고 1).
  //    ⓕ 는 N* 를 want 와만 비교하므로 want 를 실제 수확 상한 위로 올려도 초록이 된다 —
  //    그러면 게이트는 통과하는데 실운영은 봉이 모자라 조용히 배정 0건이다(7회차 차단과 같은 종류).
  //    KIS 는 한 창에 100건까지 준다(engine/kis/quote.mjs) → 도달 가능 상한 = maxCalls × 100.
  const D_REACHABLE = PERIOD_PLAN.D.maxCalls * 100
  assert.ok(
    D_WANT <= D_REACHABLE,
    `PERIOD_PLAN.D.want(${D_WANT}) 가 도달 가능 상한(maxCalls ${PERIOD_PLAN.D.maxCalls} × 100건 = ${D_REACHABLE})을 넘는다 ` +
      '— 요청해도 그만큼 오지 않는다. maxCalls 를 함께 올리거나(제0원칙: KIS 호출 증가 = 사용자 승인) want 를 낮춰라.',
  )
  assert.deepEqual(
    UNIVERSE_D_PLAN,
    { want: 100, windowDays: 150, maxCalls: 1 },
    '유니버스 경량 창은 ③ 소유 — ⑤ 가 건드리지 않는다',
  )

  // ⓑ 자기 검사 — 이 게이트 본문에 하드코딩 지표가 없다 (6회차 우회 재발 방지)
  const selfSrc = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'test-gate.mjs'), 'utf8')
  const bStart = selfSrc.indexOf('// >>> G-D62 BODY START')
  const bEnd = selfSrc.indexOf('// <<< G-D62 BODY END')
  assert.ok(bStart > 0 && bEnd > bStart, 'G-D62 본문 경계 주석을 지우지 마라')
  const body = selfSrc.slice(bStart, bEnd)
  assert.doesNotMatch(body, /\bdInd\b/, 'dInd(하드코딩 지표)를 얹지 마라 — 후보 지표는 computeIndicators 산출물이어야 한다')
  for (const k of Object.keys(indUp)) {
    assert.doesNotMatch(body, new RegExp(`\\b${k}\\s*:`), `지표 키 리터럴 할당 금지 — ${k} 를 손으로 적지 마라`)
  }
  assert.ok(body.includes('PERIOD_PLAN.D.want'), '픽스처 길이는 PERIOD_PLAN.D.want 를 참조해야 한다')
  // ⛔ 본문의 **모든 수치 리터럴이 want 이하**여야 한다 — 6회차는 want 를 넘는 봉 수를 손으로
  //    적어 우회했다. 그 방향을 소스 수준에서도 닫는다(런타임 차단은 gFix 가 이미 한다).
  const literals = (body.match(/[0-9]+/g) ?? []).map(Number)
  const tooLong = literals.filter((n) => n > D_WANT)
  assert.deepEqual(
    tooLong,
    [],
    `본문 수치 리터럴이 PERIOD_PLAN.D.want(${D_WANT}) 를 넘는다 — 실운영에 존재할 수 없는 봉 수다: ${tooLong.join(', ')}`,
  )
  // <<< G-D62 BODY END
})

// ---------------------------------------------------------------------------
// 후보 BD — 장전 1단계가 KST 실행일 봉(08:30 자리표시 봉 · 장중 부분 봉)을 받지 않는다
//
// ⚠️ `gbd1` 은 **자기완결 함수**다 — `G-BD2` 가 `toString()` 으로 자식 프로세스에 그대로 옮겨
//    역주입 사본에 돌린다. 바깥 식별자를 참조하지 마라(자식에서 ReferenceError = 거짓 빨강).
// ---------------------------------------------------------------------------

async function gbd1(mod, src, { assert, D_WANT, strategyRules }, part = 'all') {
  const DAY = 86_400_000
  const T = Date.UTC(2026, 8, 28) // 주입 today — 실행 시각과 무관하게 결정적이다
  const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '')
  const msOf = (s) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8)))
  const closeAt = (ms) => 1000 + (ms - Date.UTC(2025, 0, 1)) / DAY
  // 완성봉 — 종가가 고가 쪽(CLV +0.5 · 매집) · 레인지 4 · 거래량 정상. G-D62 `gBar` 와 같은 모양.
  const bar = (ms) => {
    const c = closeAt(ms)
    return { date: ymdOf(ms), open: c, high: c + 1, low: c - 3, close: c, volume: 100000 }
  }
  // KIS 흉내 — `to` 를 존중하고 한 창 100건 상한. `to >= 오늘` 이면 오늘 날짜 **자리표시 봉**
  // (O=H=L=C=전일종가 · 동시호가 거래량 1087 · 2026-09-28 036540 실측 형태)을 끝에 붙인다.
  const fetchFn = async (_ticker, { from, to }) => {
    const out = []
    const hi = Math.min(msOf(to), T - DAY)
    for (let ms = msOf(from); ms <= hi; ms += DAY) out.push(bar(ms))
    if (msOf(to) >= T) {
      const p = closeAt(T - DAY)
      out.push({ date: ymdOf(T), open: p, high: p, low: p, close: p, volume: 1087 })
    }
    return out.slice(-100)
  }

  if (part === 'a' || part === 'all') {
    // 함수 경계는 **진짜 줄바꿈**으로 자른다 · CRLF 체크아웃도 같은 경계가 되게 LF 로 접는다.
    const s = src.replace(/\r\n/g, '\n')
    const i = s.indexOf('async function fetchCandlesResilient(')
    const j = s.indexOf('\n}\n', i)
    assert.ok(i >= 0 && j > i, 'fetchCandlesResilient 본문 경계를 찾지 못했다')
    const body = s.slice(i, j).replace(/\/\/.*$/gm, '')
    assert.match(body, /fetchSeries\([^)]*\{[^}]*\btoday\s*:/, 'fetchSeries 옵션에 today(요청 범위 끝)가 없다 (BD)')
    assert.doesNotMatch(body, /\.filter\(/, '받은 뒤 거르지 마라 — 251→250봉 → ret250 null (BD 규칙 4)')
  }

  const r = await mod.enrich({ ticker: '036540', price: 12000, tradeValueRaw: 1000 }, { fetchFn, today: new Date(T) })
  const ind = r.indicators

  if (part === 'b' || part === 'all') {
    const expected = Array.from({ length: D_WANT }, (_, k) => bar(T - (D_WANT - k) * DAY))
    const last = expected[expected.length - 1].date
    assert.ok(ind.asOf < ymdOf(T), `asOf(${ind.asOf}) 가 실행일(${ymdOf(T)}) 보다 앞이어야 한다`)
    assert.equal(ind.asOf, last, '마지막 봉은 마지막 완성봉이어야 한다')
    assert.equal(ind.bars, D_WANT, `완성봉 ${D_WANT}개여야 한다 (실측 ${ind.bars})`)
    assert.notEqual(ind.ret250, null, 'ret250 이 null — 추세추종 6전략 영구 0건')
    assert.notEqual(ind.prevHigh, ind.prevLow, 'prevHigh === prevLow — 자리표시 봉을 t-1 로 먹었다')
    assert.equal(ind.adWindowFlat, false, 'Chaikin 창에 H=L 봉이 들었다')
    // 성질 단언 — 필드별 대리 지표가 아니라 "완성봉만으로 계산한 것과 같다".
    assert.deepStrictEqual(ind, mod.computeIndicators(expected, last))
  }

  if (part === 'c' || part === 'all') {
    for (const key of ['volatility-breakout-lw', 'chaikin-ad-line']) {
      const ok = strategyRules[key].matchesCandidate({ ticker: '036540', name: 'G-BD1', indicators: ind })
      assert.equal(ok, true, `${key} 가 완성봉 기준에서 통과해야 한다`)
    }
  }
}

console.log('\n후보 BD — 장전 1단계 실행일 봉 제외 (G-BD1·G-BD2)')

await check('G-BD1 fetchCandlesResilient 가 KST 실행일 봉을 요청하지 않는다 (ⓐ 소스 · ⓑ 값 · ⓒ 전략)', () =>
  gbd1(SCREEN, readFileSync(join(REPO_ROOT_PATH, 'scripts', 'screen-candidates.mjs'), 'utf8'), {
    assert,
    D_WANT,
    strategyRules,
  }),
)

await check('G-BD2 역주입 — today 삭제 · 받은 뒤 filter 사본은 G-BD1 이 빨강 (exit code 로만)', () => {
  const orig = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'screen-candidates.mjs'), 'utf8').replace(/\r\n/g, '\n')
  const repoUrl = pathToFileURL(REPO_ROOT_PATH).href.replace(/\/$/, '')
  const dir = mkdtempSync(join(tmpdir(), 'gbd2-'))
  const needle = "return fetchSeries(ticker, 'D', wrapped, { plan: PERIOD_PLAN.D, today: prevDay })"
  const mutants = {
    control: orig,
    noToday: orig.replace(needle, "return fetchSeries(ticker, 'D', wrapped, { plan: PERIOD_PLAN.D })"),
    filter: orig.replace(
      needle,
      "return (await fetchSeries(ticker, 'D', wrapped, { plan: PERIOD_PLAN.D })).filter((c) => c.date < today.toISOString().slice(0, 10).replace(/-/g, ''))",
    ),
  }
  // no-op 가드 — 치환이 빗나가면 사본이 원본과 같아 "빨강 기대" 가 거짓 근거로 초록이 된다.
  assert.ok(orig.includes(needle), `역주입 대상 문장이 원본에 없다: ${needle}`)
  assert.notEqual(mutants.noToday, orig)
  assert.notEqual(mutants.filter, orig)
  const run = (name, part) => {
    const copy = join(dir, `${name}.mjs`)
    writeFileSync(
      copy,
      mutants[name].replace(/from '\.\.\//g, `from '${repoUrl}/`).replace(/from '\.\//g, `from '${repoUrl}/scripts/`),
    )
    const runner = join(dir, `run-${name}.mjs`)
    writeFileSync(
      runner,
      `import assert from 'node:assert/strict'\n` +
        `import { readFileSync } from 'node:fs'\n` +
        `import * as mod from ${JSON.stringify(pathToFileURL(copy).href)}\n` +
        `import { PERIOD_PLAN } from ${JSON.stringify(`${repoUrl}/scripts/fetch-candles.mjs`)}\n` +
        `import { strategyRules } from ${JSON.stringify(`${repoUrl}/engine/strategyRules.mjs`)}\n` +
        `const gbd1 = ${gbd1.toString()}\n` +
        `await gbd1(mod, readFileSync(${JSON.stringify(copy)}, 'utf8'), { assert, D_WANT: PERIOD_PLAN.D.want, strategyRules }, ${JSON.stringify(part)})\n`,
    )
    const r = spawnSync(process.execPath, [runner], {
      env: { ...process.env, STOCK_ROOT: dir },
      encoding: 'utf8',
      timeout: 30_000,
    })
    return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }
  }
  try {
    const c = run('control', 'all')
    assert.equal(c.status, 0, `대조군(원본 사본)이 초록이어야 한다 — 러너가 망가졌다:\n${c.out}`)
    for (const part of ['a', 'b', 'c']) {
      const r = run('noToday', part)
      assert.notEqual(r.status, 0, `today 삭제 사본에서 G-BD1 ${part} 가 초록이다 — 게이트가 죽었다`)
    }
    for (const part of ['a', 'b']) {
      const r = run('filter', part)
      assert.notEqual(r.status, 0, `받은 뒤 filter 사본에서 G-BD1 ${part} 가 초록이다 — 게이트가 죽었다`)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

console.log('\n스펙 ⑤ S3 — 차이킨 A/D 전략 (G-D51~G-D53)')

/** 매집(종가가 고가 근처) 또는 분산(종가가 저가 근처) 캔들 n개. 오름차순. */
const dAdCandles = (n, { accumulate = true, flatAt = null } = {}) => {
  const out = []
  for (let i = 0; i < n; i += 1) {
    const base = 1000 + i * 10
    if (i === flatAt) {
      out.push({ high: base, low: base, close: base, volume: 100000 })
      continue
    }
    out.push({
      high: base + 20,
      low: base - 20,
      close: accumulate ? base + 15 : base - 15,
      volume: 100000,
    })
  }
  return out
}

check('G-D51 ⓐ chaikinOsc === EMA3(AD) − EMA10(AD) · strategyRules 에 EMA 재구현 0건', () => {
  const candles = dAdCandles(60)
  const { series } = adLine(candles)
  const e3 = emaSeries(series, 3)
  const e10 = emaSeries(series, 10)
  const expected = e3[e3.length - 1] - e10[e10.length - 1]
  const co = chaikinOscFromCandles(candles)
  assert.ok(Math.abs(co.value - expected) < 1e-6, `손계산 ${expected} vs ${co.value}`)
  // ⓐ 후단 — 규칙 계층은 EMA 를 다시 구현하지 않는다. 부호 하나만 본다(§7.3.2).
  //    (`indicators.mjs::ema` 가 유일한 소유자다 — G-D5 ⓒⓓ 가 그 축을 잠근다)
  const src = readFileSync(join(REPO_ROOT_PATH, 'engine', 'strategyRules.mjs'), 'utf8')
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  assert.doesNotMatch(code, /ema/i, 'strategyRules 안에 EMA 구현·계산이 있으면 안 된다')
  assert.doesNotMatch(code, /2\s*\/\s*\(\s*\w+\s*\+\s*1\s*\)/, '평활계수 리터럴 사본 금지')
})

check('G-D51 ⓑⓒ 진입 조건 = chaikinOsc(t-1) > 0 + §7.9 · 교차 전환을 요구하지 않는다', () => {
  const rule = strategyRules['chaikin-ad-line']
  assert.equal(rule.matchesCandidate(dCand({ chaikinOsc: 1 })), true, '양수면 true')
  assert.equal(rule.matchesCandidate(dCand({ chaikinOsc: 0 })), false, '0 은 초과가 아니다')
  assert.equal(rule.matchesCandidate(dCand({ chaikinOsc: -1 })), false, '음수면 false')
  // 이미 양수인 채로 유지 중 — 교차 전환을 요구하는 구현은 여기서 false 가 되어 실패한다.
  assert.equal(rule.matchesCandidate(dCand({ chaikinOsc: 1200, chaikinOscPrev: 900 })), true)
  // ⓒ §7.9 중 하나라도 거짓이면 false (갭 왜곡 종목 차단 · §7.3.4 완화책 1)
  assert.equal(rule.matchesCandidate(dCand({ ret126: -0.01 })), false)
  assert.equal(rule.matchesCandidate(dCand({ ma200Slope: -1 })), false)
  // chaikinOscPrev 는 판정에 쓰이지 않는다 — 없어도 판정이 돈다
  assert.equal(rule.matchesCandidate(dCand({ chaikinOscPrev: null })), true)
})

check('G-D52 A/D 는 절대값·정렬에 쓰이지 않는다 — 시작점 불변 · sort 키 0건', () => {
  const candles = dAdCandles(60)
  const { series } = adLine(candles)
  const shifted = series.map((v) => v + 1e9) // 계열 전체에 상수를 더한다 (시작점 변경과 동치)
  const a = chaikinOsc(series)
  const b = chaikinOsc(shifted)
  const rel = Math.abs(a[a.length - 1] - b[b.length - 1]) / Math.abs(a[a.length - 1])
  assert.ok(rel < 1e-6, `시작점이 오실레이터를 바꾸면 안 된다 (${a[a.length - 1]} vs ${b[b.length - 1]})`)

  // 배정 결과도 동일해야 한다 (오실레이터 부호만 보므로)
  const list = [{ key: 'chaikin-ad-line', strategy: dStrat('chaikin-ad-line', { max_positions: 2 }) }]
  const c1 = dCand({ chaikinOsc: a[a.length - 1] }, 'T00010')
  const c2 = dCand({ chaikinOsc: b[b.length - 1] }, 'T00011')
  const skipped = []
  const assigned = assignByPriority([c1, c2], list, 'UPTREND', skipped)
  assert.equal(assigned.length, 2)
  assert.equal(c1.strategyKey, c2.strategyKey)

  // 정렬 키·비교 함수에 AD 가 등장하지 않는다 (§7.3.2 — 정규화 발명값 차단)
  for (const f of ['engine/strategyRules.mjs', 'scripts/build-plan.mjs']) {
    const src = readFileSync(join(REPO_ROOT_PATH, ...f.split('/')), 'utf8')
    for (const line of src.split('\n')) {
      if (!/\.sort\(|localeCompare/.test(line)) continue
      assert.doesNotMatch(line, /ad(Line|Series|Now)?\b|chaikin/i, `정렬에 AD 를 쓰면 안 된다: ${line.trim()}`)
    }
  }
})

check('G-D53 봉 수 요건 · 판정 창 30봉 (ⓐ~ⓓ)', () => {
  const rule = strategyRules['chaikin-ad-line']
  // ⓐ 29봉 → null · 0 으로 메우지 않는다
  assert.equal(chaikinOscFromCandles(dAdCandles(29)), null)
  assert.equal(rule.matchesCandidate(dCand({ chaikinOsc: null })), false)
  // ⓑ 30봉 → 값이 있다
  const co30 = chaikinOscFromCandles(dAdCandles(30))
  assert.ok(co30 && Number.isFinite(co30.value), '30봉이면 계산된다')
  assert.equal(co30.adWindowFlat, false)
  // ⓒ 최근 30봉 안의 H===L 봉 → adWindowFlat true → matchesCandidate false
  const inWindow = chaikinOscFromCandles(dAdCandles(60, { flatAt: 45 }))
  assert.equal(inWindow.adWindowFlat, true)
  assert.equal(rule.matchesCandidate(dCand({ chaikinOsc: inWindow.value, adWindowFlat: true })), false)
  // ⓓ 창 밖(31봉 이전)의 flat 봉 → adWindowFlat false · adFlatBars >= 1 · 판정은 계속된다
  const outWindow = chaikinOscFromCandles(dAdCandles(60, { flatAt: 5 }))
  assert.equal(outWindow.adWindowFlat, false, '창 밖 flat 봉으로 종목을 통째로 버리지 않는다')
  assert.ok(outWindow.adFlatBars >= 1, '관측은 남는다')
  assert.equal(
    rule.matchesCandidate(dCand({ chaikinOsc: outWindow.value, adWindowFlat: false, adFlatBars: outWindow.adFlatBars })),
    true,
  )
  // adWindowFlat 이 null(미상)이어도 배정하지 않는다 — fail-closed
  assert.equal(rule.matchesCandidate(dCand({ adWindowFlat: null })), false)
})

console.log('\n스펙 ⑤ S3 — 호가 반올림 뒤 R:R (G-D57)')

check('G-D57 8행 전부 1,000~400,000 전 구간에서 R:R 탈락 0건 · MIN_RISK_REWARD === 1.5 불변', () => {
  const src = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'build-plan.mjs'), 'utf8')
  // ⚠️ 게이트를 통과시키려고 상수를 낮추는 것은 완화다 — 값 자체를 잠근다.
  assert.match(src, /const MIN_RISK_REWARD = 1\.5\b/, 'MIN_RISK_REWARD 는 1.5 여야 한다')

  // R:R 은 (ref, market, stop%, tp1%) 만의 함수다(정원·비중·tp2 는 R:R 에 들어가지 않는다).
  // 8행이 3개 서명으로 모이므로 **서명당 전 구간 1회**면 8행을 전부 덮는다 — 그 사실을
  // 아래에서 명시적으로 단언한다(스캔 생략이 커버리지 누락이 아님을 보이기 위해).
  const scanned = new Map()
  for (const key of D_ALL_KEYS) {
    const s = SEED_STRATEGIES[key]
    const params = strategyToParams(s)
    for (const market of ['KOSPI', 'KOSDAQ']) {
      const sig = `${market}|${s.stop_loss_pct}|${s.take_profit_1_pct}`
      if (scanned.has(sig)) {
        scanned.get(sig).push(key)
        continue
      }
      scanned.set(sig, [key])
      for (let ref = 1000; ref <= 400000; ref += 1) {
        const r = planCandidate({
          ticker: '000001',
          name: '스캔',
          market,
          ref,
          params,
          baseEquityKRW: 1_000_000_000,
          regime: 'UPTREND',
          strategyKey: key,
        })
        if (!r.ok) {
          assert.fail(`${key} · ${market} · ref=${ref} → ${r.reason} (§10.1 표를 고쳤으면 이 게이트를 다시 돌린다)`)
        }
      }
    }
  }
  const covered = [...scanned.values()].flat()
  for (const key of D_ALL_KEYS) assert.ok(covered.includes(key), `${key} 가 스캔 서명에 포함돼야 한다`)
})

// ---------------------------------------------------------------------------
// 스펙 ⑤ S4 — 진입 모드 · 장중 트리거 (G-D23~G-D28 · G-D31b)
//
// ⚠️ `order:` 등급이다. 여기가 지키는 것은 둘이다:
//   ① 계획의 **모든 선이 같은 기준가(`ref`)에서** 나온다 — 하나라도 현재가 기준으로 남으면
//      R:R 이 거짓이 되거나 apply-plan 이 계획을 통째로 거부한다(CLAUDE.md 확정 조항).
//   ② 장중 해석기가 **무상태**다 — ORB 축(§2 비범위 1b)이 되살아나면 여기서 막힌다.
// ---------------------------------------------------------------------------
console.log('\n스펙 ⑤ S4 — 진입 모드 · 장중 트리거 (G-D23~G-D28 · G-D31b)')

/** 8전략의 `triggerFrom` 이 요구하는 지표를 한 벌에 담은 픽스처. `bbUpper` 는 일부러 비틱이다. */
const dEntryInd = {
  high20: 70_000,
  bbUpper: 61_234.71827,
  bbMiddle: 60_000,
  prevHigh: 68_000,
  prevLow: 66_000,
  prevClose: 67_000,
}

check('G-D23 BREAKOUT 의 기준가 = triggerPrice — 모든 선이 ref 에서 나온다', () => {
  const r = planCandidate(planArgs({ ref: 100_000, entryMode: 'BREAKOUT' }))
  assert.equal(r.ok, true, r.reason)
  const c = r.candidate
  assert.equal(c.entry.mode, 'BREAKOUT')
  assert.equal(c.entry.triggerPrice, 100_000)
  assert.equal(c.entry.splits[0].price, 100_000, '주문가 = 트리거가 (§8.2.1 ⓐ 되돌림 지정가)')
  assert.equal(c.stopLoss.price, floorToTick(100_000 * (1 + upParams.stopLossPct / 100), 'KOSPI'))
  assert.equal(c.takeProfit[0].price, ceilToTick(100_000 * (1 + upParams.takeProfit1Pct / 100), 'KOSPI'))
  assert.equal(c.entry.maxPrice, ceilToTick(100_000 * 1.01, 'KOSPI'))
  assert.equal(c.entry.minPrice, floorToTick(100_000 * (1 + upParams.stopLossPct / 200), 'KOSPI'))
  // R:R 도 ref 기준이다 — 현재가로 재면 계획에 실린 값이 실현값과 갈라진다.
  assert.equal(
    c.riskReward,
    Number(((c.takeProfit[0].price - 100_000) / (100_000 - c.stopLoss.price)).toFixed(2)),
  )
  // apply-plan:124~129 의 `triggerPrice > maxPrice` 는 구조적으로 통과한다(maxPrice = ref×1.01).
  assert.ok(c.entry.triggerPrice <= c.entry.maxPrice, 'apply-plan 이 거부하지 않는 정합이어야 한다')

  // ⚠️ 호출부 배선 — 소스 grep 이 아니라 **순수 함수를 직접 부른다.** grep 은 우회 가능하다
  //    (리뷰 권고): `ref` 를 현재가로 둔 채 `triggerFrom` 을 호출만 하는 구현이 통과한다.
  //    8전략 전부에 대해 모드와 기준가 축을 값으로 확인한다.
  for (const [key, rule] of Object.entries(strategyRules)) {
    const got = resolveEntryRef(key, dEntryInd, 55_555, 'KOSPI')
    assert.equal(got.entryMode, rule.entryMode, `${key} 의 entryMode`)
    if (rule.entryMode === 'BREAKOUT') {
      assert.equal(got.ref, ceilToTick(rule.triggerFrom(dEntryInd), 'KOSPI'), `${key} 는 돌파 레벨을 기준가로 쓴다`)
      assert.notEqual(got.ref, 55_555, `${key} 가 현재가를 기준가로 남겼다 — R:R 이 거짓이 된다`)
    } else {
      assert.equal(got.ref, 55_555, `${key} 는 현재가 그대로다 (LIMIT_ON_DIP 회귀)`)
    }
  }
  // 규칙 없는 키(사용자 정의 전략 · ③ 소유 `core-monthly-factor`)는 현재가 · LIMIT_ON_DIP.
  // ⚠️ 픽스처는 **삭제 대상이 아닌 커스텀 키**다 (`G-D13` 선례 · S6) — 계약은 키 이름이 아니라
  //    "규칙 부재" 축이고, 실재 전략 키로 바꾸면 그 전략의 돌파 기준가를 재게 되어 공허해진다.
  assert.deepEqual(resolveEntryRef('my-custom', {}, 55_555, 'KOSPI'), {
    entryMode: 'LIMIT_ON_DIP',
    ref: 55_555,
    reason: null,
  })
  // 돌파 레벨을 모르면 후보를 버린다 — 지어내지 않는다(§5.3 fail-closed).
  const noInd = resolveEntryRef('turtle-20d-breakout', {}, 55_555, 'KOSPI')
  assert.equal(noInd.ref, null)
  assert.match(noInd.reason, /산출 불가/)

  // ⚠️ 값 단언은 **순수 함수만** 본다 — 호출부가 그 함수를 실제로 쓰는지는 소스가 소유한다
  //    (`G-D12` 선례). 이 두 줄이 없으면 호출부를 `ref: q.price` 로 되돌려도 게이트가 전부
  //    초록이다 — 1바퀴 차단 1(비틱 주문가)이 그대로 되살아난다.
  const bp = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'build-plan.mjs'), 'utf8')
  assert.match(
    bp,
    /resolveEntryRef\(c\.strategyKey, c\.indicators, q\.price, market\)/,
    '새틀라이트 호출부가 resolveEntryRef 를 쓰지 않는다 — 기준가가 현재가로 되돌아갔다',
  )
  assert.match(bp, /^\s*entryMode,$/m, 'planCandidate 에 entryMode 를 넘기지 않으면 항상 LIMIT_ON_DIP 이다')
})

check('G-D25b 데몬 배선 — 트리거 해석 → skip → 얕은 사본 → evaluateEntry 순서', () => {
  // ⚠️ `G-N24c` 는 `evaluateEntry(cc, …)` 만 보므로 `const cc = c` 로 축소해도 통과한다.
  //    해석기를 부르고, skip 을 실제로 건너뛰고, 사본으로 판정한다는 **순서**를 여기서 잠근다.
  const src = readFileSync(join(REPO_ROOT_PATH, 'engine', 'daemon.mjs'), 'utf8')
  const resolve = src.indexOf('resolveIntradayTrigger(c, q, c.strategyKey)')
  const skip = src.indexOf('if (trig.skip)', resolve)
  const copy = src.indexOf('{ ...c, entry: { ...c.entry, triggerPrice: trig.triggerPrice } }', skip)
  const call = src.indexOf('evaluateEntry(cc, q.price, portfolio, regimeParams)', copy)
  assert.ok(resolve > 0, '관심 루프가 트리거 해석기를 부르지 않는다')
  assert.ok(skip > resolve, 'skip 판정이 해석 뒤에 없다 — 제외 사유가 무시된다')
  assert.ok(copy > skip, '얕은 사본이 skip 뒤에 없다')
  assert.ok(call > copy, 'evaluateEntry 가 사본보다 앞이다 — 상향된 트리거가 반영되지 않는다')
  // 계획 객체·계획 파일을 고치는 구현을 막는다 (§8.3 5항 — 얕은 사본만 만든다).
  assert.doesNotMatch(src, /c\.entry\.triggerPrice\s*=/, '계획 후보의 트리거를 직접 대입한다')
})

check('G-D23b ★★ BREAKOUT 의 기준가는 호가단위에 정렬된다 (money: 비틱 주문가는 KIS 가 거부한다)', () => {
  // ⚠️ `triggerFrom` 산출값이 전부 호가에 맞는 것은 아니다. `bbUpper` 는 `middle + k·σ` 라 정수도
  //    아니고, LW 추정치 `prevClose + range×0.5` 는 **반틱**이 나온다. 이 값이 그대로
  //    `entry.splits[0].price` → `ORD_UNPR` 로 나가므로, 정렬하지 않으면 트리거가 성립할 때마다
  //    주문이 거부되고 그 종목은 그날 **영구 미진입**이다(로그는 `진입 주문 실패` 뿐이다).
  const cases = [
    // 6만원대 KOSPI = 100원 호가. bbUpper 는 애초에 정수가 아니다.
    { key: 'bollinger-squeeze-breakout', market: 'KOSPI', ind: { bbUpper: 61_234.71827, bbMiddle: 60_000 } },
    // 3만원대 KOSPI = 50원 호가. 레인지 50 → 추정치가 정확히 반틱(30,475)에 떨어진다.
    { key: 'volatility-breakout-lw', market: 'KOSPI', ind: { prevClose: 30_450, prevHigh: 30_500, prevLow: 30_450 } },
    // 5만원 이상 KOSDAQ = 100원 호가 (시장이 갈리는 구간).
    { key: 'bollinger-squeeze-breakout', market: 'KOSDAQ', ind: { bbUpper: 61_234.71827, bbMiddle: 60_000 } },
  ]
  for (const { key, market, ind } of cases) {
    const raw = strategyRules[key].triggerFrom(ind)
    assert.ok(Number.isFinite(raw))
    const got = resolveEntryRef(key, ind, 50_000, market)
    assert.ok(Number.isFinite(got.ref), `${key}·${market} 기준가가 유한해야 한다`)
    assert.equal(got.ref % tickSize(got.ref, market), 0, `${key}·${market} 기준가 ${got.ref} 가 호가에 맞지 않는다`)
    // ⛔ 올림이다 — 내리면 돌파가 확인되지 않은 자리에 지정가가 선다.
    assert.ok(got.ref >= raw, `${key}·${market} 기준가가 돌파 레벨 아래로 내려갔다`)
    assert.ok(got.ref - raw < tickSize(got.ref, market), '한 틱 넘게 올리지 않는다')

    // 계획 산출물까지 — 실제로 KIS 에 나가는 값들이 전부 호가에 맞아야 한다.
    // 국면 기본 익절폭(6%)은 저가 구간에서 호가 반올림 탓에 R:R 1.5 를 못 넘는다 — 이 게이트가
    // 재는 것은 **정렬**이므로 여유 있는 익절폭을 쓴다(R:R 축은 G-D57 이 전 구간을 이미 잠갔다).
    const p = planCandidate(
      planArgs({ ref: got.ref, market, entryMode: 'BREAKOUT', params: { ...upParams, takeProfit1Pct: 7 } }),
    )
    assert.equal(p.ok, true, p.reason)
    const e = p.candidate
    for (const [label, v] of [
      ['splits[0].price', e.entry.splits[0].price],
      ['triggerPrice', e.entry.triggerPrice],
      ['minPrice', e.entry.minPrice],
      ['maxPrice', e.entry.maxPrice],
      ['stopLoss', e.stopLoss.price],
      ['tp1', e.takeProfit[0].price],
      ['tp2', e.takeProfit[1].price],
    ]) {
      assert.equal(v % tickSize(v, market), 0, `${key}·${market} ${label}=${v} 가 호가에 맞지 않는다`)
    }
    assert.ok(e.entry.triggerPrice <= e.entry.maxPrice, 'apply-plan 의 상한 검사는 정렬 후에도 통과해야 한다')
  }
})

check('G-D24 기본값 회귀 — entryMode 미지정은 LIMIT_ON_DIP · triggerPrice 키 부재', () => {
  const c = planCandidate(planArgs()).candidate
  assert.equal(c.entry.mode, 'LIMIT_ON_DIP')
  assert.equal('triggerPrice' in c.entry, false, 'LIMIT_ON_DIP 에는 키 자체를 두지 않는다')
  // 오타·미지원 모드는 후보 단위로 버린다 — 계획 전체가 apply-plan 에서 거부되는 것보다 덜 아프다.
  for (const bad of ['breakout', 'MARKET_OPEN', '', null, 1]) {
    assert.equal(planCandidate(planArgs({ entryMode: bad })).ok, false, `entryMode=${String(bad)}`)
  }
})

check('G-D25 트리거 해석기 no-op — LW 외 7전략은 quote 를 읽지 않는다', () => {
  // quote 를 만지는 순간 실패한다. no-op 경로가 시세에 의존하면 재기동 결정론이 깨진다.
  const tripwire = new Proxy(
    {},
    {
      get(_t, prop) {
        assert.fail(`no-op 경로가 quote.${String(prop)} 를 읽었다`)
      },
    },
  )
  assert.equal(Object.keys(strategyRules).length, 8, '8전략 전부가 검사 대상이어야 한다')
  for (const key of Object.keys(strategyRules)) {
    if (key === LW_STRATEGY_KEY) continue
    const t = resolveIntradayTrigger({ entry: { triggerPrice: 12_345, maxPrice: 20_000 } }, tripwire, key)
    assert.equal(t.triggerPrice, 12_345, `${key} 는 계획 트리거를 그대로 낸다`)
    assert.equal(t.skip, false, key)
  }
  // 규칙 없는 키(`core-monthly-factor`·사용자 정의)도 같은 no-op 이다 (정합성 근거).
  assert.deepEqual(resolveIntradayTrigger({ entry: {} }, tripwire, 'my-custom'), {
    triggerPrice: undefined,
    skip: false,
    reason: null,
  })
  // LW 라도 계획이 `BREAKOUT` 이 아니면 해석할 트리거가 없다 — no-op 이다(리뷰 권고).
  // ⚠️ 이 가드가 없으면 정상적인 `LW + LIMIT_ON_DIP` 후보가 트리거 검사에서 통째로 제외된다.
  assert.deepEqual(
    resolveIntradayTrigger({ entry: { mode: 'LIMIT_ON_DIP', splits: [{ price: 100 }] } }, tripwire, LW_STRATEGY_KEY),
    { triggerPrice: undefined, skip: false, reason: null },
  )
})

/** LW 후보 하나. `entry`·`indicators` 만 덮어쓴다. */
const lwCand = (over = {}) => ({
  entry: { mode: 'BREAKOUT', triggerPrice: 100, maxPrice: 100_000, ...over.entry },
  indicators: { prevHigh: 110, prevLow: 90, ...over.indicators },
})

check('G-D26 LW 실제 T = open + (prevHigh − prevLow) × 0.5 · 결측은 fail-closed', () => {
  const t = resolveIntradayTrigger(lwCand(), { open: 100 }, LW_STRATEGY_KEY)
  assert.equal(t.skip, false)
  assert.equal(t.triggerPrice, 110) // 100 + (110 − 90) × 0.5
  // 셋 중 하나라도 유한 양수가 아니면 그날 그 종목은 안 산다 — 지어내지 않는다.
  for (const bad of [null, 0, NaN, undefined, '100']) {
    const label = String(bad)
    assert.equal(resolveIntradayTrigger(lwCand(), { open: bad }, LW_STRATEGY_KEY).skip, true, `open=${label}`)
    assert.equal(
      resolveIntradayTrigger(lwCand({ indicators: { prevHigh: bad } }), { open: 100 }, LW_STRATEGY_KEY).skip,
      true,
      `prevHigh=${label}`,
    )
    assert.equal(
      resolveIntradayTrigger(lwCand({ indicators: { prevLow: bad } }), { open: 100 }, LW_STRATEGY_KEY).skip,
      true,
      `prevLow=${label}`,
    )
  }
  // 계획 트리거 자체가 없으면(계획 파손) 조용히 NaN 을 내지 않고 시끄럽게 건너뛴다.
  assert.equal(
    resolveIntradayTrigger(lwCand({ entry: { triggerPrice: null } }), { open: 100 }, LW_STRATEGY_KEY).skip,
    true,
  )
})

check('G-D27 유효 트리거는 올리기만 한다 — 내리지 않는다', () => {
  // T_real 110 > 계획 105 → 올린다
  assert.equal(
    resolveIntradayTrigger(lwCand({ entry: { triggerPrice: 105 } }), { open: 100 }, LW_STRATEGY_KEY).triggerPrice,
    110,
  )
  // T_real 100 < 계획 105 → **그대로 105.** 내리면 돌파가 성립하지 않은 자리에서 신호가 난다.
  assert.equal(
    resolveIntradayTrigger(lwCand({ entry: { triggerPrice: 105 } }), { open: 90 }, LW_STRATEGY_KEY).triggerPrice,
    105,
  )
})

check('G-D28 유효 트리거 > maxPrice 면 그날 제외 — maxPrice 를 올려 맞추지 않는다', () => {
  const c = lwCand({ entry: { triggerPrice: 105, maxPrice: 108 }, indicators: { prevHigh: 130, prevLow: 90 } })
  const t = resolveIntradayTrigger(c, { open: 100 }, LW_STRATEGY_KEY) // T_real = 100 + 40×0.5 = 120
  assert.equal(t.skip, true)
  assert.match(t.reason, /maxPrice/, '사유에 maxPrice 토큰이 있어야 한다')
  // maxPrice 는 익절폭을 지키는 장치다(검수 F-2) — 값이 변하면 실패다.
  assert.equal(c.entry.maxPrice, 108)
  assert.equal(c.entry.triggerPrice, 105, '계획 객체를 변형하지 않는다')
})

check('G-D31b 트리거 해석기는 무상태다 (ORB 축 범위 게이트)', () => {
  assert.equal(resolveIntradayTrigger.length, 3, '시그니처는 3인자다 — 시각·상태 인자를 더하지 마라')
  const src = readFileSync(join(REPO_ROOT_PATH, 'engine', 'intradayTrigger.mjs'), 'utf8')
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  for (const pat of [/\blet\b/, /\bnew Map\b/, /\bnew Set\b/, /\borbState\b/, /\borbFixedAt\b/, /\bDate\b/]) {
    assert.doesNotMatch(code, pat, `무상태·무시각 위반 — ${pat} (ORB 를 되살리려면 스펙 §2 를 먼저 고친다)`)
  }
  const c = lwCand()
  assert.deepEqual(
    resolveIntradayTrigger(c, { open: 100 }, LW_STRATEGY_KEY),
    resolveIntradayTrigger(c, { open: 100 }, LW_STRATEGY_KEY),
    '같은 입력 → 같은 출력',
  )
  // 키 오타 방어 — 이 파일이 특별 취급하는 키가 실재하는 BREAKOUT 전략인가.
  assert.equal(strategyRules[LW_STRATEGY_KEY]?.entryMode, 'BREAKOUT')
  assert.equal(strategyRules[LW_STRATEGY_KEY]?.maxHoldingDays, 1)
})

// ---------------------------------------------------------------------------
// 스펙 ⑤ S5 — 전략별 청산선 파생 (G-D32~G-D37 · G-D58)
//
// ⚠️ `stoploss:` 등급이다. 여기가 지키는 것은 셋이다:
//   ① 손절은 `max`(더 엄격) · 익절은 `min`(더 빨리) — 반대 방향은 구조적으로 불가능해야 한다.
//   ② **파생 실패로 후보를 죽이지 않는다** — 파생만 버리고 `%` 값으로 간다(4회차 차단 4).
//   ③ `evaluateHolding` 은 0줄이다 — 전략별 청산은 **가격 값**이지 판정 분기가 아니다.
// ---------------------------------------------------------------------------
console.log('\n스펙 ⑤ S5 — 청산선 파생 (G-D32~G-D37 · G-D58)')

/** §10.1 실제 파라미터 (seed-strategies 와 같은 값). */
const D_TURTLE = { stopLossPct: -4, takeProfit1Pct: 7, takeProfit2Pct: 14, positionSizePct: 12, trailingStopPct: 3 }
const D_RSI2 = { stopLossPct: -2.5, takeProfit1Pct: 5, takeProfit2Pct: 10, positionSizePct: 8, trailingStopPct: 1.875 }
/** L4 ② 축 도달용 — `trailPct <= |stop|/2` 라야 L3 상한이 minPrice 위로 올라간다. */
const wideStop = { stopLossPct: -8, takeProfit1Pct: 14, takeProfit2Pct: 20, positionSizePct: 10, trailingStopPct: 3 }
/** L4 ③ 축 도달용 — `1.5 × |stop| <= 1%` 라야 R:R 하한이 maxPrice 아래로 내려간다. */
const tightStop = { stopLossPct: -0.6, takeProfit1Pct: 5, takeProfit2Pct: 10, positionSizePct: 8, trailingStopPct: 0.45 }

/** ref 로 계획 1건을 만들고 파생을 사영한다. 두 축을 한 번에 재는 헬퍼. */
// ⚠️ `quote` 는 **`ref` 와 다를 수 있다** — `BREAKOUT` 의 `ref` 는 돌파 레벨이고 현재가가 아니다.
//    apply-plan:643·647 이 라이브 시세로 손절·익절을 다시 보므로 파생도 그 축을 검사해야 한다.
const derive = (strategyKey, params, indicators, ref = 100_000, market = 'KOSPI', quote = ref) => {
  const r = planCandidate(planArgs({ ref, market, params, strategyKey, entryMode: 'BREAKOUT' }))
  assert.equal(r.ok, true, r.reason)
  return applyDerivedLines(r.candidate, indicators, strategyKey, market, quote)
}

check('G-D32 evaluateHolding 불변 — 전략별 청산은 가격 값이지 판정 분기가 아니다', () => {
  assert.equal(evaluateHolding.length, 2, `시그니처가 ${evaluateHolding.length}인자다`)
  const src = readFileSync(join(REPO_ROOT_PATH, 'engine', 'risk.mjs'), 'utf8')
  // ⚠️ 전략 테이블이 risk.mjs 에 들어오는 순간 판정 순서와 파라미터가 두 곳으로 갈린다.
  assert.doesNotMatch(src, /\bstrategyRules\b/, 'risk.mjs 가 전략 규칙을 참조한다')
  assert.doesNotMatch(src, /\bstrategies\b/, 'risk.mjs 가 전략 테이블을 참조한다')
  assert.match(src, /export function evaluateHolding\(position, price\)/)
})

check('G-D33 손절선 파생은 max — 더 엄격한 쪽 (L3 포함 경계 시험 겸함)', () => {
  // ⭐ ref×(1−3.0/100) = 97000 이라 low10 이 L3 상한과 **정확히 같다.**
  //    L3 를 `<` 로 쓴 구현은 파생을 버려 96000 이 되어 실패한다. ⛔ 세 숫자를 바꾸지 마라.
  const a = derive('turtle-20d-breakout', D_TURTLE, { low10: 97_000 })
  assert.equal(a.candidate.stopLoss.price, 97_000, '경계값은 채택한다(<=)')
  assert.deepEqual(a.derived, ['stop'])
  // 파생값이 %손절선보다 낮으면 max 가 % 를 고른다. ⚠️ min 이면 94000 이 되어 손절이 느슨해진다.
  const b = derive('turtle-20d-breakout', D_TURTLE, { low10: 94_000 })
  assert.equal(b.candidate.stopLoss.price, 96_000, 'max 사영 — %손절선 유지')
  assert.deepEqual(b.derived, [])
})

check('G-D34 익절선 파생은 min — 더 빨리 실현 (L4 밴드 [103800, 105000])', () => {
  // stop −2.5 → 97500(risk 2500) · %익절선 105000 · L4 하한 = ceilToTick(100000 + 1.5×2500) = 103800
  const base = derive('rsi2-pullback', D_RSI2, {})
  assert.equal(base.candidate.stopLoss.price, 97_500)
  assert.equal(base.candidate.takeProfit[0].price, 105_000)

  const a = derive('rsi2-pullback', D_RSI2, { sma5: 104_000 }) // 밴드 안
  assert.equal(a.candidate.takeProfit[0].price, 104_000, 'min 사영 — 파생 채택')
  assert.equal(a.candidate.riskReward, 1.6, 'R:R 을 파생 후 값으로 다시 싣는다')
  const b = derive('rsi2-pullback', D_RSI2, { sma5: 106_000 }) // % 가 더 낮다
  assert.equal(b.candidate.takeProfit[0].price, 105_000, 'max 면 익절이 뒤로 밀린다')
  // ⭐ ⓒ 밴드 아래 — R:R 0.8 < 1.5 → L4 실패 → **파생만 버린다.** ⛔ ok:false 가 아니다.
  const c = derive('rsi2-pullback', D_RSI2, { sma5: 102_000 })
  assert.equal(c.candidate.takeProfit[0].price, 105_000)
  assert.deepEqual(c.derived, [])
})

check('G-D35 파생 적용 후 산출물이 정합하다 — 네 분기 전부', () => {
  const inv = (label, out) => {
    const c = out.candidate
    const ref = c.entry.splits[0].price
    assert.ok(c.stopLoss.price < ref, `${label}: stop < ref`)
    assert.ok(ref < c.takeProfit[0].price, `${label}: ref < tp1`)
    assert.ok(c.takeProfit[0].price < c.takeProfit[1].price, `${label}: tp1 < tp2`)
    const rr = (c.takeProfit[0].price - ref) / (ref - c.stopLoss.price)
    assert.ok(rr >= 1.5, `${label}: R:R ${rr.toFixed(2)} >= 1.5`)
    // ⛔ 후보 생존 계약의 소유자는 G-D58 하나다 — 여기서 ok:false 를 기대하지 마라.
    assert.equal(c.ticker, '005930', `${label}: 후보가 살아 있다`)
  }
  inv('ⓐ 손절만', derive('turtle-20d-breakout', D_TURTLE, { low10: 97_000 }))
  inv('ⓑ 익절만', derive('rsi2-pullback', D_RSI2, { sma5: 104_000 }))
  // ⭐ ⓒ 결합 — **현행 8전략은 축을 하나만 낸다.** 두 L4 는 각각 *상대 축을 % 값으로* 검사하므로
  //    동시 적용은 어느 층도 직접 검사하지 않는데, **지금은 그 경로에 도달할 수 없다.**
  //    ⚠️ 도달 불가한 케이스를 "통과" 로 위장하지 않는다 — 대신 **전제 자체를 단언**한다.
  //    두 축을 함께 내는 전략이 추가되면 이 단언이 실패하고, 그때 결합 안전성
  //    (손절 채택은 risk 를 줄여 R:R 을 **올리므로** 결합은 각 검사값보다 항상 좋다)을
  //    직접 재는 케이스를 여기 추가한다.
  const twoAxis = []
  for (const [key, rule] of Object.entries(strategyRules)) {
    // ⚠️ 키 무관 probe — 고정 키 목록이면 새 전략이 다른 지표(atr14·keltner 등)를 쓸 때
    //    `{}` 를 받아 **조용히 초록**이 되고 미검증 결합 L4 가 열린다.
    const probe = new Proxy({}, { get: () => 100_000 })
    const d = rule.deriveLines?.(probe) ?? {}
    if (d.stopCandidate !== undefined && d.tp1Candidate !== undefined) twoAxis.push(key)
  }
  assert.deepEqual(
    twoAxis,
    [],
    `두 축을 함께 내는 전략이 생겼다 — 결합 L4 안전성을 직접 단언하는 케이스를 G-D35 에 추가하라: ${twoAxis.join(', ')}`,
  )
  inv('ⓓ 둘 다 기각', derive('turtle-20d-breakout', D_TURTLE, { low10: 99_999 })) // L3 위 → 기각
})

check('G-D36 파생값이 비유한이면 전략 % 값만 쓴다 — 에러가 아니다', () => {
  for (const bad of [null, NaN, 0, undefined, '97000']) {
    const out = derive('turtle-20d-breakout', D_TURTLE, { low10: bad })
    assert.equal(out.candidate.stopLoss.price, 96_000, `low10=${String(bad)}`)
    assert.deepEqual(out.derived, [])
  }
  // 지표 블록 자체가 없어도 같다 — 지어내지 않는다.
  assert.equal(derive('turtle-20d-breakout', D_TURTLE, {}).candidate.stopLoss.price, 96_000)
  // 규칙 없는 키(사용자 정의 전략 등)는 파생 자체가 없다 — 청산선은 전략 % 값 그대로다.
  const none = derive('my-custom', D_TURTLE, { low10: 97_000 })
  assert.deepEqual(none.derived, [])
  assert.equal(none.candidate.stopLoss.price, 96_000)
})

check('G-D37 tp2·트레일링은 파생 대상이 아니다', () => {
  for (const [key, params, ind] of [
    ['turtle-20d-breakout', D_TURTLE, { low10: 97_000 }],
    ['rsi2-pullback', D_RSI2, { sma5: 104_000 }],
  ]) {
    const c = derive(key, params, ind).candidate
    assert.equal(c.takeProfit[1].price, ceilToTick(100_000 * (1 + params.takeProfit2Pct / 100), 'KOSPI'))
    assert.equal(c.trailingStop.trailPct, params.trailingStopPct)
  }
})

check('G-D58 파생 채택 4층 게이트 — 실패하면 파생만 버린다 (ok:true 유지)', () => {
  // L2 — 손절 후보가 ref 위(하락 구간 SMA20). 채택하면 익일 첫 틱 전량 청산이다.
  const l2 = derive('golden-cross-align', D_TURTLE, { sma20: 101_000 })
  assert.equal(l2.candidate.stopLoss.price, 96_000)
  assert.deepEqual(l2.derived, [])
  // L2 대칭 — 익절 후보가 ref 아래.
  const l2t = derive('rsi2-pullback', D_RSI2, { sma5: 99_000 })
  assert.equal(l2t.candidate.takeProfit[0].price, 105_000)
  // L3 — 손절폭이 트레일링 폭보다 좁다(97001 > 상한 97000). 잡음 한 번에 청산될 자리다.
  const l3 = derive('turtle-20d-breakout', D_TURTLE, { low10: 97_100 })
  assert.equal(l3.candidate.stopLoss.price, 96_000, 'L3 상한 위는 기각')
  // L4 — 익절 후보가 R:R 을 1.5 아래로 떨어뜨린다.
  const l4 = derive('rsi2-pullback', D_RSI2, { sma5: 102_000 })
  assert.equal(l4.candidate.takeProfit[0].price, 105_000)
  // ⚠️ 네 케이스 전부에서 후보가 살아 있어야 한다 — ok:false 구현은 여기서 실패한다.
  for (const out of [l2, l2t, l3, l4]) assert.ok(out.candidate.budgetKRW > 0)

  // ⭐ L4 minPrice 축 (리뷰 차단) — 파생 손절선이 **갭하락 하한 위**로 올라가면
  //    `apply-plan.mjs:131` 이 **계획 전체를 거부**해(exit 1) 그날 신규 진입이 0 이 된다.
  //    후보 하나의 파생 때문에 계획이 통째로 죽는 것이 이 축의 실제 대가다.
  //    도달 조건은 `trailPct <= |stopLossPct| / 2` — 현행 시드값(`trailing = |stop| × 0.75`)
  //    에서는 닿지 않지만 **둘의 비율을 강제하는 제약이 코드·DB 어디에도 없다**(GUI 편집 대상).
  const l4min = derive('turtle-20d-breakout', wideStop, { low10: 96_500 })
  assert.equal(l4min.candidate.entry.minPrice, 96_000)
  assert.equal(l4min.candidate.stopLoss.price, 92_000, 'minPrice 검사가 빠지면 96500 이 채택되어 계획 전체가 거부된다')
  assert.deepEqual(l4min.derived, [])
  assert.ok(l4min.candidate.stopLoss.price < l4min.candidate.entry.minPrice, 'apply-plan:131 계약')
  // ⚠️ 경계 — `apply-plan:131` 은 `slPrice < minPrice` **엄격**이다. `<=` 구현은 여기서 실패한다.
  const l4minEdge = derive('turtle-20d-breakout', wideStop, { low10: 96_000 })
  assert.deepEqual(l4minEdge.derived, [], 'stop === minPrice 는 기각이다(엄격 부등호)')

  // ⭐ L4 maxPrice 축 (2바퀴 리뷰 차단) — 익절 `min` 사영이 tp1 을 **진입 상한 아래**로 끌어내리면
  //    `apply-plan:166` 이 계획 전체를 거부한다 — *"상한이 1차 익절선 위면 그 가격에 진입한 순간
  //    익절 조건이 이미 성립한다 — 사자마자 절반을 판다."*
  //    ⚠️ **1바퀴에 "apply-plan 도 이 검사를 하지 않는다" 로 잘못 판단했다** — `minPrice` 절만
  //    보고 `maxPrice` 절을 확인하지 않은 것이 원인이다. 두 축의 도달 등급은 같다.
  const l4max = derive('rsi2-pullback', tightStop, { sma5: 100_900 })
  assert.equal(l4max.candidate.entry.maxPrice, 101_000)
  assert.equal(l4max.candidate.takeProfit[0].price, 105_000, 'maxPrice 검사가 빠지면 100900 이 채택되어 계획 전체가 거부된다')
  assert.deepEqual(l4max.derived, [])
  assert.ok(l4max.candidate.entry.maxPrice < l4max.candidate.takeProfit[0].price, 'apply-plan:166 계약')
  // 상한 **위**는 정상 채택된다 — 축을 통째로 막는 구현이 아니다.
  const above = derive('rsi2-pullback', tightStop, { sma5: 101_100 })
  assert.equal(above.candidate.takeProfit[0].price, 101_100)
  assert.deepEqual(above.derived, ['tp1'])
  // ⚠️ 경계 — `apply-plan:166` 은 `maxPrice < tp1` **엄격**이다. `>=` 구현은 여기서 실패한다.
  const l4maxEdge = derive('rsi2-pullback', tightStop, { sma5: 101_000 })
  assert.deepEqual(l4maxEdge.derived, [], 'tp === maxPrice 는 기각이다(엄격 부등호)')

  // ⭐ L4 라이브 시세 축 (3바퀴 리뷰 차단) — `BREAKOUT` 은 `ref`(돌파 레벨) ≠ 현재가라
  //    ①~③ 만으로는 못 막는다. 파생은 손절을 위로·익절을 아래로 밀어 `apply-plan:643·647`
  //    의 여유를 **구조적으로 깎는다.**
  const q = derive('golden-cross-align', D_TURTLE, { sma20: 97_000 }, 100_000, 'KOSPI', 96_500)
  assert.deepEqual(q.derived, [], '파생 손절선이 현재가 위인데 채택됐다 — 진입 즉시 청산·계획 거부')
  assert.equal(q.candidate.stopLoss.price, 96_000)
  // 현재가가 충분히 위면 같은 값이 정상 채택된다 — 축을 통째로 막는 구현이 아니다.
  const qOk = derive('golden-cross-align', D_TURTLE, { sma20: 97_000 }, 100_000, 'KOSPI', 99_000)
  assert.deepEqual(qOk.derived, ['stop'])
  assert.equal(qOk.candidate.stopLoss.price, 97_000)
  // 시세를 모르면 파생하지 않는다(fail-safe · 지어내지 않는다).
  for (const badQ of [null, 0, NaN, '100000']) {
    assert.deepEqual(derive('golden-cross-align', D_TURTLE, { sma20: 97_000 }, 100_000, 'KOSPI', badQ).derived, [])
  }
  // ⚠️ 인자를 **생략한** 호출도 파생하지 않아야 한다 — 헬퍼의 기본값을 우회해 직접 부른다
  //    (`derive(…, undefined)` 는 기본값이 채워져 이 축을 재지 못한다).
  const bare = planCandidate(planArgs({ ref: 100_000, params: D_TURTLE, strategyKey: 'golden-cross-align', entryMode: 'BREAKOUT' }))
  assert.deepEqual(applyDerivedLines(bare.candidate, { sma20: 97_000 }, 'golden-cross-align', 'KOSPI').derived, [])

  // 호가 정렬 — 파생값은 지표라 호가에 맞지 않는다(sma20·bbMiddle 은 평균이다).
  //   S4 가 남긴 계약: 정렬하지 않으면 지정가 매도 주문이 거부된다.
  const t = derive('golden-cross-align', D_TURTLE, { sma20: 96_512.837 })
  assert.equal(t.candidate.stopLoss.price % tickSize(t.candidate.stopLoss.price, 'KOSPI'), 0)
  assert.deepEqual(t.derived, ['stop'])
  assert.equal(t.candidate.stopLoss.price, floorToTick(96_512.837, 'KOSPI'), '손절은 floor (G-N17b)')
})

// ---------------------------------------------------------------------------
// 스펙 ⑤ S5 — rollover 축 (G-D38~G-D40 · G-D54~G-D56 · G-D64)
//
// spawn 방식이다 — `rollover-lines.mjs` 는 top-level 에서 CLI 를 실행하므로 import 할 수 없다.
// 임시 `STOCK_ROOT` 에 상태를 심고 `--dry-run --preview` 로 돌려 출력을 읽는다.
// ---------------------------------------------------------------------------
console.log('\n스펙 ⑤ S5 — rollover 축 (G-D38~G-D40 · G-D54~G-D56 · G-D64)')

/** 오늘(KST) YYYYMMDD — 캔들 봉 date 형식. */
const dToday = () => {
  const p = kstParts()
  return `${p.y}${String(p.m).padStart(2, '0')}${String(p.d).padStart(2, '0')}`
}

/**
 * 합성 일봉 30개. 마지막 봉의 date 로 신선도를 만든다.
 * `low` 가 곧 `low10` 이므로 터틀 손절 후보를 이 값으로 직접 통제한다.
 */
const dBars = (lastDate, { low = 98_000 } = {}) => {
  const D = []
  for (let i = 0; i < 30; i += 1) {
    D.push({ date: String(20260101 + i), open: 100_000, high: 101_000, low, close: 100_000, volume: 1000 })
  }
  D[D.length - 1].date = lastDate
  return D
}

/** rollover 를 1회 돌리고 stdout+stderr 를 돌려준다. candles=null 이면 파일 자체가 없다. */
const dRollover = (over = {}, candles = dBars(dToday())) => {
  const root = mkdtempSync(join(tmpdir(), 'd-roll-'))
  try {
    seedStrategiesFile(root)
    mkdirSync(join(root, 'state', 'candles'), { recursive: true })
    writeFileSync(
      join(root, 'state', 'regime.json'),
      JSON.stringify({ asOfDate: kstParts().isoDate, regime: 'UPTREND', params: upParams }),
    )
    const pos = {
      ticker: '005930',
      name: '삼성전자',
      market: 'KOSPI',
      qty: 10,
      avgPrice: 100_000,
      lastPrice: 100_000, // rollover 축의 ref = 당일 종가 (§6.3.2)
      holdingDays: 2,
      strategy_key: 'turtle-20d-breakout',
      capitalBucket: 'satellite',
      stopLoss: { price: 97_000, pct: -4 },
      takeProfit: [
        { price: 107_000, pct: 7, sellPctOfPosition: 50 },
        { price: 114_000, pct: 14, sellPctOfPosition: 50 },
      ],
      ...over,
    }
    writeFileSync(
      join(root, 'state', 'positions.dryrun.json'),
      JSON.stringify({ updatedAt: new Date().toISOString(), positions: [pos] }),
    )
    if (candles) {
      writeFileSync(
        join(root, 'state', 'candles', `${pos.ticker}.json`),
        JSON.stringify({
          ticker: pos.ticker,
          name: pos.name,
          updatedAt: new Date().toISOString(),
          periods: { D: candles },
        }),
      )
    }
    const r = spawnSync(
      process.execPath,
      [join(REPO_ROOT_PATH, 'scripts', 'rollover-lines.mjs'), '--dry-run', '--preview'],
      { env: { ...process.env, STOCK_ROOT: root }, encoding: 'utf8', timeout: 30_000 },
    )
    return { out: `${r.stdout ?? ''}${r.stderr ?? ''}`, code: r.status }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

check('G-D38 rollover 손절선은 상향만 — 파생이 낮으면 어제 값이 산다 (④ 불변식 19)', () => {
  // 당일 종가 100000 · low10 98000 → L2 통과(98000 < 100000) · 어제 손절선 97000 보다 높다 → 상향
  const up = dRollover({}, dBars(dToday(), { low: 98_000 }))
  assert.match(up.out, /손절 97000 → 98000 \(파생/, `상향이 안 됐다: ${up.out}`)
  // ⚠️ L3(트레일링 하한)는 rollover 축에 적용하지 않는다(§6.3.2-(1)) — 적용하면 여기서
  //    98000 이 기각되고 **어제의 더 느슨한 97000 이 남는다.** 그것이 운영규칙 2 와 반대다.

  // 파생값이 어제 손절선보다 낮으면 그대로 유지한다 — 하향 금지.
  const down = dRollover({}, dBars(dToday(), { low: 95_000 }))
  assert.doesNotMatch(down.out, /손절 97000 →/, `손절선이 내려갔다: ${down.out}`)
  assert.match(down.out, /현재 손절 97000/)
})

check('G-D39 rollover 는 진입 당시 전략을 쓴다 — 국면이 바뀌어도 (④ §11 층 1)', () => {
  const r = dRollover({}, dBars(dToday(), { low: 98_000 }))
  assert.match(r.out, /strategy:turtle-20d-breakout/, `진입 당시 전략 태그가 없다: ${r.out}`)
  // 규칙 없는 키(사용자 정의 전략)는 파생이 없다 — 어제 손절선을 전략 % 값으로만 옮긴다.
  const legacy = dRollover({ strategy_key: 'my-custom' }, dBars(dToday(), { low: 98_000 }))
  assert.doesNotMatch(legacy.out, /\(파생 ·/, `규칙 없는 키에 파생이 돌았다: ${legacy.out}`)
})

check('G-D40 코어는 파생 대상이 아니다 (③ §4.5.1)', () => {
  const r = dRollover(
    { capitalBucket: 'core', strategy_key: 'core-monthly-factor' },
    dBars(dToday(), { low: 98_000 }),
  )
  assert.match(r.out, /코어 — 라인 재배치 없음/)
  assert.doesNotMatch(r.out, /\(파생 ·/, `코어에 파생이 돌았다: ${r.out}`)
  assert.match(r.out, /현재 손절 97000/, '코어 손절선이 바뀌었다')
})

check('G-D54 LW = 익일 시가 청산 · off-by-one 없음 (진입일 장후 첫 rollover 에서 예약)', () => {
  // ⚠️ holdingDays=0 이 진입일이다(daemon 이 0 으로 심는다). 3회차 판정식(>= 1 을 증가 전
  //    값에 적용)은 여기서 예약하지 않아 **D+2 청산**이 된다 — 원전보다 하룻밤+하루 더 노출.
  const r = dRollover({ strategy_key: 'volatility-breakout-lw', holdingDays: 0, lastPrice: 108_000 })
  assert.match(r.out, /eodExit=MAX_HOLDING_DAYS/, `진입일 장후에 예약되지 않았다: ${r.out}`)
  assert.match(r.out, /보유 상한 1일 도달/)
  // 손익 무관 — 원전은 무조건 청산이다(pnlPct 를 끼우면 원전이 아니다).
  const loss = dRollover({ strategy_key: 'volatility-breakout-lw', holdingDays: 0, lastPrice: 99_000 })
  assert.match(loss.out, /eodExit=MAX_HOLDING_DAYS/, `손실이면 예약이 빠졌다: ${loss.out}`)
  // §6.6.1 — pendingOrder 가 있으면 적용하지 않는다. 익일 시초에 산 즉시 팔리는 것을 막는다.
  const pend = dRollover({
    strategy_key: 'volatility-breakout-lw',
    holdingDays: 0,
    lastPrice: 108_000,
    pendingOrder: { orderNo: 'X1' },
  })
  assert.doesNotMatch(pend.out, /MAX_HOLDING_DAYS/, `pendingOrder 인데 예약됐다: ${pend.out}`)
})

check('G-D55 기존 룰은 그대로 산다 — 두 항의 기준이 다르다', () => {
  // ⓐ 현행 룰은 **증가 전** 값으로 판정한다(maxHoldingDays = null 인 전략).
  const a = dRollover({ holdingDays: 6, lastPrice: 100_500 })
  assert.match(a.out, /eodExit=STALE_POSITION/, `기존 룰이 죽었다: ${a.out}`)
  assert.match(a.out, /보유 6일 & 수익/)
  // ⓑ 경계 — 5 > 5 는 거짓이다. 신설 항이 이 경계를 앞당기면 안 된다.
  const b = dRollover({ holdingDays: 5, lastPrice: 100_500 })
  assert.doesNotMatch(b.out, /eodExit=/, `경계가 앞당겨졌다: ${b.out}`)
  // ⓒ 수익 2% 이상이면 예약 없음 (기존 조건 불변)
  const c = dRollover({ holdingDays: 6, lastPrice: 103_000 })
  assert.doesNotMatch(c.out, /STALE_POSITION/, `수익 조건이 깨졌다: ${c.out}`)
})

check('G-D56 코어는 두 항 어디에도 도달하지 않는다 (4회차 차단 1 회귀)', () => {
  // ⓐ 코어 + 기존 룰 조건 → 예약 없음. ⚠️ :269 조기 return 은 이 분기보다 **뒤**라
  //    방어가 되지 않는다 — 코어 제외는 조건 **안쪽**의 항이 한다.
  const a = dRollover({
    capitalBucket: 'core',
    strategy_key: 'core-monthly-factor',
    holdingDays: 6,
    lastPrice: 99_000,
  })
  assert.doesNotMatch(a.out, /eodExit=/, `코어가 강제 청산됐다: ${a.out}`)
  assert.match(a.out, /코어 — 라인 재배치 없음/)
  // ⓑ 코어에 LW 키를 억지로 넣어도 신설 항이 발화하지 않는다(OR 전체가 코어 항 안쪽이다).
  const b = dRollover({
    capitalBucket: 'core',
    strategy_key: 'volatility-breakout-lw',
    holdingDays: 6,
    lastPrice: 99_000,
  })
  assert.doesNotMatch(b.out, /MAX_HOLDING_DAYS/, `코어에 보유 상한이 걸렸다: ${b.out}`)
})

check('G-D64 ⭐ 캔들 신선도 — 필드가 실재하고 실데이터에서 통과한다', () => {
  const src = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'rollover-lines.mjs'), 'utf8')
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  // ⓐ ⚠️ **asOfDate 는 캔들 파일에 없는 필드다.** 쓰면 undefined !== 오늘 이 항상 참이라
  //    파생이 **영구 0건**이 된다 — 픽스처에 그 필드를 넣으면 초록이 되므로 소스로 막는다.
  const fnAt = code.indexOf('function derivedCandidatesFor')
  assert.ok(fnAt > 0, '신선도 판정 함수를 찾지 못했다')
  const fnBody = code.slice(fnAt, code.indexOf('\n}', fnAt))
  // ⚠️ 판정 함수 본문으로 좁힌다 — rollover 가 나중에 `regime.asOfDate` 를 **정당하게** 읽을 수
  //    있고, 파일 전체 grep 이면 그때 엉뚱한 사유로 실패한다.
  assert.doesNotMatch(fnBody, /asOfDate/, 'rollover 가 존재하지 않는 필드로 신선도를 잰다')
  // updatedAt 은 "언제 수집했나" 이지 "어느 날 봉까지 있나" 가 아니다 — 부분 실패에 갱신된다.
  // ⚠️ **신선도 판정 함수 본문으로 한정한다** — 파일 전체에는 positions 저장의 `updatedAt` 이
  //    정상적으로 있고, 그것과 섞으면 이 단언이 무의미해진다.
  assert.doesNotMatch(fnBody, /updatedAt/, 'updatedAt 을 신선도 판정에 쓴다')
  assert.match(fnBody, /periods\?\.D|periods\.D/, '캔들 봉 배열을 보지 않는다')

  // ⓑ 마지막 봉이 오늘 → 파생 적용
  assert.match(dRollover({}, dBars(dToday(), { low: 98_000 })).out, /손절 97000 → 98000 \(파생/)
  // ⓒ 어제 → 파생 없음 · 경고 1줄 · rollover 는 정상 완료(다른 포지션 처리 계속)
  const stale = dRollover({}, dBars('20260101', { low: 98_000 }))
  assert.match(stale.out, /캔들이 오늘 것이 아니다/)
  assert.match(stale.out, /derived:none/)
  assert.doesNotMatch(stale.out, /\(파생 ·/, '적용 로그가 아니라 경고 로그만 있어야 한다')
  assert.match(stale.out, /재배치 결과/, 'rollover 가 중단됐다')
  // ⓓ 파일 부재·빈 배열 → 같은 처리 · 예외 전파 0
  for (const c of [null, []]) {
    const r = dRollover({}, c)
    assert.match(r.out, /derived:none/, `fail-safe 가 아니다: ${r.out}`)
    assert.match(r.out, /재배치 결과/)
  }
  // ⓔ ⭐ 실데이터 통과 시험 — 리포의 실제 캔들을 **그대로 읽어** 마지막 봉 date 만 오늘로 바꾼다.
  //    합성 픽스처만으로는 "실파일 구조에서 실제로 도는가" 를 못 잰다.
  const realPath = join(REPO_ROOT_PATH, 'state', 'candles', '005930.json')
  // ⚠️ `state/` 는 커밋되지 않는다 — 클린 체크아웃에서 이 축이 **조용히 사라지면** 아무도
  //    모른다. skip 을 시끄럽게 남긴다(게이트 실패는 아니다 · 환경 데이터라 CI 성격이 다르다).
  if (!existsSync(realPath)) {
    console.log('     ⚠️ G-D64 ⓔ skip — state/candles/005930.json 이 없다 (실데이터 통과 시험 미실행)')
  } else {
    const real = JSON.parse(readFileSync(realPath, 'utf8'))
    const D = real.periods.D.map((b) => ({ ...b }))
    D[D.length - 1].date = dToday()
    const close = D[D.length - 1].close
    const r = dRollover({ avgPrice: close, lastPrice: close }, D)
    assert.match(r.out, /재배치 결과/)
    assert.doesNotMatch(r.out, /캔들이 오늘 것이 아니다/, '실데이터가 stale 로 판정됐다')
    assert.doesNotMatch(r.out, /derived:none/, `실데이터에서 파생이 돌지 않았다: ${r.out}`)
  }
})

// ---------------------------------------------------------------------------
// G-D58 ⓕ·ⓖ — L4 완전집합의 **노화 감지** (10회차 신설 · §6.3.1.1)
//
// ⚠️ 이 두 게이트의 존재 이유는 *"다음 세션이 축을 하나씩 붙이는 것"* 을 막는 것이다.
//    `S5` 리뷰 1·2·3바퀴가 **전부 L4 축 누락**으로 차단됐고(②minPrice → ③maxPrice → ④현재가),
//    원인은 목록을 사람이 재열거해 온 것이다. ⓕ 는 축마다 행동을 잠그고,
//    ⓖ 는 **실제 `apply-plan` 을 돌려** 목록이 낡았는지 코드가 스스로 말하게 한다.
// ---------------------------------------------------------------------------
console.log('\nG-D58 ⓕ·ⓖ — L4 완전집합 노화 감지 (§6.3.1.1)')

check('G-D58 ⓕ ⭐ L4 5축 — 축마다 한 케이스씩 잠근다', () => {
  // 각 축을 **하나만** 위반시킨다 → 파생이 버려지고 % 값이 남는다 · ok:true · derived []
  const kept = (label, out, expectStop, expectTp1) => {
    assert.deepEqual(out.derived, [], `${label}: 파생이 채택됐다`)
    assert.equal(out.candidate.stopLoss.price, expectStop, `${label}: 손절이 % 값이 아니다`)
    assert.equal(out.candidate.takeProfit[0].price, expectTp1, `${label}: 익절이 % 값이 아니다`)
    assert.ok(out.candidate.budgetKRW > 0, `${label}: 후보가 죽었다`)
  }

  // ① stop < ref — 손절 후보가 기준가 위 (하락 구간 SMA20)
  kept('① stop<ref', derive('golden-cross-align', D_TURTLE, { sma20: 101_000 }), 96_000, 107_000)
  // ② stop < minPrice — 갭하락 하한 위 (planCandidate:304 · apply-plan:131)
  kept('② stop<minPrice', derive('turtle-20d-breakout', wideStop, { low10: 96_500 }), 92_000, 114_000)
  // ③ tp > maxPrice — 진입 상한 이하 (apply-plan:166 "사자마자 절반을 판다")
  kept('③ tp>maxPrice', derive('rsi2-pullback', tightStop, { sma5: 100_900 }), 99_400, 105_000)
  // ④ stop < 현재가 < tp — 라이브 시세 축 (apply-plan:643·647)
  //    ⚠️ **`BREAKOUT` 픽스처로 잰다** — `quote = ref` 기본값으로 재면 ④ 가 ① 에 흡수돼
  //       케이스가 공허해진다. 여기서는 ref(돌파 레벨) 100,000 ≠ quote 96,500 이다.
  kept('④ stop<quote', derive('golden-cross-align', D_TURTLE, { sma20: 97_000 }, 100_000, 'KOSPI', 96_500), 96_000, 107_000)
  // ⑤ R:R >= 1.5 — 익절 후보가 하한 아래
  kept('⑤ R:R', derive('rsi2-pullback', D_RSI2, { sma5: 102_000 }), 97_500, 105_000)

  // ⚠️ 다섯 축이 **전부 살아 있어야** 한다 — 하나라도 빠지면 그 케이스가 채택으로 바뀐다.
  //    ④ 는 다른 축으로 대체 불가다: 같은 입력을 quote 만 올리면 정상 채택된다.
  const q = derive('golden-cross-align', D_TURTLE, { sma20: 97_000 }, 100_000, 'KOSPI', 99_000)
  assert.deepEqual(q.derived, ['stop'], '④ 축이 다른 축에 흡수됐다 — 케이스가 공허하다')
})

check('G-D58 ⓖ ⭐ 드리프트 — 파생 산출물이 *실제* apply-plan 을 통과한다 (spawn)', () => {
  // **파생이 최대로 채택되는 극단 픽스처** — 두 선을 게이트가 허용하는 한 가장 ref 쪽으로 민다.
  //   손절: L3 상한에 **정확히**(ref×0.97 = 97,000) · 익절: R:R 하한 바로 위(103,800)
  // ⚠️ 두 축을 함께 내는 전략이 없으므로(G-D35 ⓒ) 국면이 다른 두 계획으로 나눠 돌린다.
  const cases = [
    { key: 'turtle-20d-breakout', params: D_TURTLE, ind: { low10: 97_000 }, regime: 'UPTREND', stop: 97_000, tp1: 107_000 },
    { key: 'rsi2-pullback', params: D_RSI2, ind: { sma5: 103_800 }, regime: 'SIDEWAYS', stop: 97_500, tp1: 103_800 },
  ]
  const kstToday = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10)

  for (const c of cases) {
    const r = planCandidate(planArgs({ ref: 100_000, params: c.params, strategyKey: c.key, entryMode: 'BREAKOUT' }))
    assert.equal(r.ok, true, r.reason)
    const dl = applyDerivedLines(r.candidate, c.ind, c.key, 'KOSPI', 100_000)
    assert.equal(dl.candidate.stopLoss.price, c.stop, `${c.key}: 극단 픽스처가 채택되지 않았다`)
    assert.equal(dl.candidate.takeProfit[0].price, c.tp1, `${c.key}: 익절 극단값이 다르다`)

    // ⚠️ STOCK_ROOT 를 임시 디렉터리로 준다 — 리포 루트면 정상 케이스가 **실제 state/ 에**
    //    plan-<오늘>.json 을 쓴다(CLAUDE.md 함정). ⛔ 코어 후보를 넣지 마라(consumedOnDate 부작용).
    const dataRoot = seedStrategiesFile(mkdtempSync(join(tmpdir(), 'd58g-')))
    const draftPath = join(dataRoot, 'draft.json')
    writeFileSync(
      draftPath,
      JSON.stringify({
        asOfDate: kstToday,
        regime: c.regime,
        cashKRW: 100_000_000,
        capitalPlan: unsetCapitalPlan(100_000_000, 3),
        warnings: [],
        candidates: [{ ...dl.candidate, financialGrade: 'B' }],
      }),
    )
    try {
      const p = spawnSync(
        process.execPath,
        [join(REPO_ROOT_PATH, 'scripts', 'apply-plan.mjs'), draftPath, '--no-price-check', '--no-cash-check'],
        { env: { ...process.env, STOCK_ROOT: dataRoot }, encoding: 'utf8', timeout: 30_000 },
      )
      const out = `${p.stdout ?? ''}${p.stderr ?? ''}`
      // ⚠️ **여기가 터지면 `apply-plan` 이 새 검사를 얻은 것이다** — §6.3.1.1 의 5축 목록이 낡았다.
      //    ⛔ 픽스처를 완화해 통과시키지 마라. 목록을 먼저 고치고 `ok()` 에 축을 더한다.
      assert.equal(p.status, 0, `${c.key}: 파생 산출물이 apply-plan 에 거부됐다 — L4 목록이 낡았다\n${out}`)
      assert.ok(existsSync(join(dataRoot, 'state', `plan-${kstToday}.json`)), `${c.key}: 저장되지 않았다`)
    } finally {
      rmSync(dataRoot, { recursive: true, force: true })
    }
  }
  // ℹ️ ④ 축은 이 케이스가 못 잰다 — `--no-price-check` 가 apply-plan:643·647 을 건너뛴다.
  //    ④ 의 소유자는 ⓕ 다.
})


// ===========================================================================
// 스펙 ⑤ S6 — 전환 · `default-*` 삭제 (§12 S6 표 · G-D41~G-D47 · G-D63)
//
// ⚠️ **여기서 처음으로 매매 동작이 바뀐다.** 옛 기본 전략 3종이 파일·DB 에서 사라지고,
//    기존 설치의 `settings` 배열은 `ensureLocalSeed` 규칙 10 이 **제거만** 한다.
//    빈 배열은 "채우지 않는다" 가 계약이고, 그 상태에서 매매가 **멈추는 것**이 의도다.
// ===========================================================================
console.log('\n스펙 ⑤ S6 — 전환 · 삭제 (G-D41~G-D47 · G-D63)')

/**
 * ⑤ S6 이 지운 옛 기본 전략 3종. **리터럴의 소유자는 `seed-strategies.mjs` 하나다** —
 * 규칙 11·12 가 그 목록으로 돌고, 게이트가 사본을 두면 둘이 갈라진 채 초록일 수 있다.
 */
const S6_REMOVED_KEYS = SEED_RETIRED_KEYS
const M0018 = readFileSync(
  join(REPO_ROOT_PATH, 'supabase', 'migrations', '0018_daily_strategies.sql'),
  'utf8',
)

check('G-D41 ★★ 옛 기본 전략 3종이 되살아나지 않는다 (시딩 상수가 본체다)', () => {
  // 백로그가 "이게 본체다" 로 적은 지점 — 상수에 남아 있으면 `ensureLocalSeed` 가 **매 부팅에
  // 부활시킨다.** 마이그레이션으로 DB 에서 지워도 로컬 SSOT 가 데몬이 읽는 SSOT 라 무의미해진다.
  for (const k of S6_REMOVED_KEYS) {
    assert.equal(SEED_STRATEGIES[k], undefined, `시딩 상수에 ${k} 가 남아 있다 — 매 부팅에 부활한다`)
  }
  // ⛔ 코어는 삭제 대상이 아니다 (③ 소유 · 없으면 apply-plan §8.2 FK 로 코어 편성 전부 exit 1)
  assert.ok(SEED_STRATEGIES['core-monthly-factor'], 'core-monthly-factor 가 함께 지워졌다 (Z-2 회귀)')

  // 빈 STOCK_ROOT 에 시딩해도 3키가 생기지 않는다 — 상수 검사만으로는 파생 경로를 못 잡는다.
  const r = runSeed({})
  assert.equal(r.code, 0, `빈 루트 시딩이 실패했다: ${r.out}`)
  const stratFile = JSON.parse(r.strategiesRaw).strategies
  for (const k of S6_REMOVED_KEYS) {
    assert.equal(stratFile[k], undefined, `신규 설치 파일에 ${k} 가 생겼다`)
  }
  assert.ok(stratFile['core-monthly-factor'], '신규 설치에 core-monthly-factor 가 없다')
  // 신규 설치의 settings 도 옛 키를 가리키지 않는다.
  const setFile = JSON.parse(r.settingsRaw).settings
  for (const p of ['uptrend', 'sideways', 'correction']) {
    assert.ok(
      !S6_REMOVED_KEYS.includes(setFile[`${p}_strategy_key`]),
      `신규 설치 단수 키가 삭제된 전략을 가리킨다: ${setFile[`${p}_strategy_key`]}`,
    )
    for (const k of setFile[`${p}_strategy_keys`]) {
      assert.ok(SEED_STRATEGIES[k], `신규 설치 배열 원소 ${k} 가 STRATEGIES 에 없다 (FK 위반)`)
    }
  }
})

check('G-D42 ★★ 마이그레이션 순서 — settings UPDATE 가 DELETE 앞이다 (뒤집으면 FK 위반)', () => {
  const iInsert = M0018.search(/insert into public\.strategies/i)
  const iUpdate = M0018.search(/update public\.settings/i)
  const iDelete = M0018.search(/delete from public\.strategies/i)
  assert.ok(iInsert >= 0, '1절 INSERT 가 없다')
  assert.ok(iUpdate >= 0, '2절 settings UPDATE 가 없다 — 기존 설치가 삭제된 키를 계속 가리킨다')
  assert.ok(iDelete >= 0, '3절 DELETE 가 없다 — 옛 3행이 DB 에 남는다')
  // 1 → 2 → 3. 2절 시점에 새 8행이 있어야 0017 트리거를 통과하고, 3절 시점에 참조가 없어야
  // `settings.<regime>_strategy_key`(not null FK)가 DELETE 를 막지 않는다.
  assert.ok(iInsert < iUpdate, 'INSERT 가 UPDATE 뒤에 있다 — 0017 배열 FK 트리거에 걸린다')
  assert.ok(iUpdate < iDelete, 'UPDATE 가 DELETE 뒤에 있다 — FK 위반으로 통째로 롤백된다')
  // 3절이 지우는 것은 옛 3종뿐이다.
  const delStmt = M0018.slice(iDelete, M0018.indexOf(';', iDelete))
  for (const k of S6_REMOVED_KEYS) assert.ok(delStmt.includes(k), `DELETE 에 ${k} 가 없다`)
  assert.ok(
    !delStmt.includes('core-monthly-factor'),
    'DELETE 가 코어 상수까지 지운다 — 코어 편성 전부 exit 1 (Z-2)',
  )
  for (const k of D_ALL_KEYS) assert.ok(!delStmt.includes(k), `DELETE 가 ⑤ 신규 전략 ${k} 를 지운다`)
})

check('G-D43 ★★ settings 기본 배열 — seed ↔ 0018 일치 · 실효 부등식 (뒤 전략이 매매에 도달한다)', () => {
  const iUpdate = M0018.search(/update public\.settings/i)
  const upd = M0018.slice(iUpdate, M0018.indexOf(';', iUpdate))
  const caps = { uptrend: 5, sideways: 3, correction: 2 }

  for (const p of ['uptrend', 'sideways', 'correction']) {
    const arr = SEED_SETTINGS[`${p}_strategy_keys`]
    assert.ok(Array.isArray(arr) && arr.length >= 1, `${p} 기본 배열이 비었다 (0017 nonempty CHECK)`)

    // ⓐ 마이그레이션 2절과 **정확히 같은 배열**이어야 한다 — 갈라지면 로컬 SSOT(데몬)와
    //    Supabase(웹)가 다른 매핑을 갖는다. SQL 에서 실제 배열 리터럴을 파싱해 비교한다.
    const m = upd.match(new RegExp(p + '_strategy_keys\\s*=\\s*array\\[([^\\]]*)\\]', 'i'))
    assert.ok(m, `0018 2절에 ${p}_strategy_keys 가 없다`)
    const sqlArr = m[1].split(',').map((x) => x.trim().replace(/'/g, ''))
    assert.deepEqual(sqlArr, arr, `${p} 기본 배열이 seed-strategies 와 0018 사이에서 갈라졌다`)

    // ⓑ 단수 키도 갈라지면 안 된다 — 첫 원소다.
    const ms = upd.match(new RegExp(p + "_strategy_key\\s*=\\s*'([^']*)'", 'i'))
    assert.ok(ms, `0018 2절에 ${p}_strategy_key 가 없다`)
    assert.equal(ms[1], SEED_SETTINGS[`${p}_strategy_key`], `${p} 단수 키가 갈라졌다`)
    assert.equal(ms[1], arr[0], `${p} 단수 키가 배열 첫 원소가 아니다`)

    // ⓒ 원소가 전부 실재 키다 (0017 배열 FK 트리거 · apply-plan §8.2 FK)
    for (const k of arr) {
      assert.ok(SEED_STRATEGIES[k], `${p} 배열 원소 ${k} 가 STRATEGIES 에 없다`)
      // ⚠️ 국면 허용도 함께 본다 (리뷰 2바퀴 권고) — 배정은 되는데 `allowed_regimes` 가 그
      //    국면을 안 담으면 §5.2 국면 필터가 전부 배제해 **출하 기본값이 배정 0건**이 된다.
      assert.ok(
        SEED_STRATEGIES[k].allowed_regimes.includes(p.toUpperCase()),
        `${p} 기본 배열의 ${k} 가 그 국면을 허용하지 않는다 (allowed_regimes=${SEED_STRATEGIES[k].allowed_regimes})`,
      )
    }

    // ⓓ ④ 실효 부등식 — Σ(앞 n-1 전략 정원) < 국면 상한. 깨지면 뒤 전략이 배정돼도
    //    allocateCandidates 가 전부 잘라내 **조용히** 배정 0건이 된다.
    assert.equal(SEED_SETTINGS[`${p}_max_positions`], caps[p], `${p} 상한이 바뀌었다 (노출 증가)`)
    const sumHead = arr.slice(0, -1).reduce((a, k) => a + SEED_STRATEGIES[k].max_positions, 0)
    assert.ok(
      arr.length === 1 || sumHead < caps[p],
      `${p} 실효 부등식 위반: Σ(앞 ${arr.length - 1}개)=${sumHead} >= 상한 ${caps[p]}`,
    )

    // ⓔ ④ 게이트 재사용 — 같은 판정을 실제 함수로 한 번 더 잰다.
    const list = arr.map((k) => ({ key: k, strategy: SEED_STRATEGIES[k] }))
    assert.equal(
      effectiveQuotaWarning(list, caps[p], p.toUpperCase()),
      null,
      `${p} 기본 배열이 effectiveQuotaWarning 을 발화시킨다 — 출하 기본값이 경고 상태다`,
    )
  }
})

check('G-D44 ★★ 빈 배열 → 시끄러운 실패 (조용히 묻히면 원인을 영원히 못 찾는다)', () => {
  // 규칙 10 이 무효 원소를 전부 제거한 뒤의 상태를 그대로 재현한다.
  const strategies = { 'turtle-20d-breakout': SEED_STRATEGIES['turtle-20d-breakout'] }
  const settings = {
    id: 1,
    uptrend_strategy_keys: [],
    sideways_strategy_keys: ['turtle-20d-breakout'],
    correction_strategy_keys: ['turtle-20d-breakout'],
    uptrend_max_positions: 5,
    uptrend_exposure_pct: 100,
  }
  const r = resolveActiveStrategies({ regime: 'UPTREND' }, settings, strategies)
  assert.equal(r.list.length, 0, '빈 배열인데 활성 전략이 나왔다')
  // ⚠️ warnings 가 비면 ④ G-N6d 게이트가 이것을 "정상 DOWNTREND" 로 오인해 알림이 안 나간다.
  assert.equal(r.warnings.length, 1, `warnings 가 ${r.warnings.length}건이다 — 조용한 실패다`)
  assert.match(r.warnings[0], /비어 있음 — 활성 전략 0/)

  // 데몬 경로 — 알림 1건 + 매매 정지.
  const shim = runShim(
    { 'strategies.json': { strategies }, 'settings.json': { settings } },
    "out.push(m.currentRegimeParams({ regime: 'UPTREND' }))",
  )
  assert.equal(shim.code, 0, shim.out)
  assert.equal(shim.results[0].maxPositions, 0, '빈 배열인데 국면 기본 상한을 물려받았다')
  assert.equal(shim.results[0].allowNewEntry, false)
  assert.ok(shim.marker, '알림이 나가지 않았다 — 사용자가 매매 정지 사실을 모른다')
  assert.match(shim.marker.cause, /비어 있음 — 활성 전략 0/, '마커 원인이 빈 배열을 말하지 않는다')

  // ⑤ §9.3.3 — 알림 문구가 **복귀 경로**를 말해야 한다. 규칙 10 이 만든 빈 배열은
  // 데몬을 다시 띄워도 채워지지 않으므로(제거만 한다) *"재기동하세요"* 는 거짓 안내다.
  // ⚠️ 마커 파일은 `{marker,title,cause,at}` 만 담고 `guide` 는 알림 본문에만 실린다
  //    (`engine/notify/telegram.mjs::notifyBlock`) — 그래서 문구는 소스에서 잰다.
  const dsrc = readFileSync(join(REPO_ROOT_PATH, 'engine', 'daemon.mjs'), 'utf8')
  const iMarker = dsrc.indexOf("marker: 'strategy-fallback'")
  assert.ok(iMarker > 0, 'strategy-fallback 알림 블록이 사라졌다')
  const block = dsrc.slice(Math.max(0, iMarker - 900), iMarker)
  assert.ok(block.includes('GUI 전략 탭'), 'guide 가 복귀 경로(GUI 전략 탭)를 말하지 않는다')
  assert.ok(block.includes('신규 진입이 멈춥니다'), 'guide 가 매매 정지 사실을 말하지 않는다')
})

// ── 규칙 10 (⑤ §9.3) — 무효 참조 제거. **제거만 · 추가·치환 금지 · 빈 배열을 채우지 않는다.**
{
  /**
   * 사용자가 GUI 에서 만든 전략. `gui/main/strategyFile.ts:172` 가 `KEY_RE` 만 통과하면 임의
   * 키를 허용하고, picker·`validateMapping`·`resolveActiveStrategies` 가 **전부 파일 맵**을
   * 유효성의 원천으로 쓴다. 규칙 10 만 다른 원천을 보면 그 순간 편집이 소실된다.
   */
  const MY_CUSTOM_STRATEGY = {
    strategy_key: 'my-custom',
    display_name: '내가 만든 전략',
    max_positions: 2,
    position_size_pct: 10,
    stop_loss_pct: -3.0,
    take_profit_1_pct: 5.0,
    take_profit_2_pct: 10.0,
    trailing_stop_pct: 2.25,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND'],
    active: true,
  }

  /** 기존 설치 재현 — 옛 단수 키 + 옛 배열. `over` 로 배열만 갈아끼운다. */
  const legacyFiles = (settingsOver = {}) => ({
    'settings.json': {
      updatedAt: '2026-08-18T00:57:26.424Z',
      settings: {
        id: 1,
        uptrend_strategy_key: 'turtle-20d-breakout',
        sideways_strategy_key: 'rsi2-pullback',
        correction_strategy_key: 'rsi2-pullback',
        uptrend_strategy_keys: ['turtle-20d-breakout'],
        sideways_strategy_keys: ['rsi2-pullback'],
        correction_strategy_keys: ['rsi2-pullback'],
        uptrend_max_positions: 5,
        uptrend_exposure_pct: 100,
        sideways_max_positions: 3,
        sideways_exposure_pct: 100,
        correction_max_positions: 2,
        correction_exposure_pct: 100,
        core_pct: 0,
        satellite_pct: 0,
        ...settingsOver,
      },
    },
    // ⭐ **사용자 정의 전략을 픽스처에 상시 둔다** (11회차 리뷰 2바퀴 차단). 규칙 10 의 판정
    //    기준이 `STRATEGIES` 상수면 이 키가 매 부팅 지워지는데, 상수만 담은 픽스처로는
    //    그 결함이 **한 케이스도 드러나지 않는다.** `c46191f` 가 *"커스텀 키는 실재한다"* 를
    //    계약으로 못박았다(`G-D13`).
    'strategies.json': {
      updatedAt: '2026-08-18T00:57:26.421Z',
      strategies: { ...SEED_STRATEGIES, 'my-custom': MY_CUSTOM_STRATEGY },
    },
  })
  const settingsOf = (r) => JSON.parse(r.settingsRaw).settings

  check('G-D45 ★★ 규칙 10 — 무효 원소는 제거하고, 치환하지 않는다', () => {
    const r = runSeed(legacyFiles({ uptrend_strategy_keys: ['default-uptrend', 'turtle-20d-breakout'] }))
    assert.equal(r.code, 0, r.out)
    const s = settingsOf(r)
    // ⚠️ 1회차의 "아무것도 하지 않는다" 구현은 원본을 그대로 둬 여기서 실패한다.
    assert.deepEqual(s.uptrend_strategy_keys, ['turtle-20d-breakout'], '무효 원소가 남았거나 치환됐다')
    assert.deepEqual(r.removed, ['default-uptrend'], `removed 가 ${JSON.stringify(r.removed)} 다`)
    // ⛔ `filled` 와 별개 배열이다 — 합치면 "채운 키" 로그가 거짓이 되고 ④ G-N31 판정식이 흐려진다.
    assert.ok(!r.filled.includes('default-uptrend'), 'removed 가 filled 에 섞였다')
    // ⚠️ 새 키를 자동 추가하는 구현은 배열 길이가 늘어 여기서 실패한다.
    assert.equal(s.uptrend_strategy_keys.length, 1, '원소가 추가됐다 — 규칙 10 은 제거만 한다')
    // 다른 국면은 손대지 않는다 (순서 보존 포함)
    assert.deepEqual(s.sideways_strategy_keys, ['rsi2-pullback'])
    assert.deepEqual(s.correction_strategy_keys, ['rsi2-pullback'])
  })

  check('G-D45 ⓑ ★ 순서 보존 — 유효 원소의 상대 순서가 곧 우선순위다', () => {
    const r = runSeed(
      legacyFiles({
        uptrend_strategy_keys: [
          'turtle-20d-breakout',
          'default-uptrend',
          'volatility-breakout-lw',
          'default-sideways',
          'golden-cross-align',
        ],
      }),
    )
    assert.equal(r.code, 0, r.out)
    // 순서가 뒤집히면 정원 소진 순서가 바뀌어 **배정 결과가 달라진다**(④ 실효 부등식).
    assert.deepEqual(settingsOf(r).uptrend_strategy_keys, [
      'turtle-20d-breakout',
      'volatility-breakout-lw',
      'golden-cross-align',
    ])
    assert.deepEqual(r.removed, ['default-uptrend', 'default-sideways'])
  })

  check('G-D45b ★★ 규칙 10 — 전부 무효면 빈 배열로 둔다 (시딩 기본값으로 채우지 않는다)', () => {
    const r = runSeed(legacyFiles({ uptrend_strategy_keys: ['default-uptrend'] }))
    assert.equal(r.code, 0, r.out)
    const s = settingsOf(r)
    // ⚠️ 빈 배열을 기본값으로 메우는 구현은 **사용자가 고르지 않은 전략으로 매매를 시작한다** —
    //    그것이 이 케이스의 존재 이유다(2026-09-04 사용자 판정).
    assert.deepEqual(s.uptrend_strategy_keys, [], '빈 배열이 기본값으로 메워졌다')
    assert.deepEqual(r.removed, ['default-uptrend'])
    // 파일이 실제로 다시 쓰였고 로그 1줄이 남는다.
    assert.ok(
      r.logs.some((l) => /무효 전략 참조/.test(l)),
      `제거 로그가 없다: ${JSON.stringify(r.logs)}`,
    )
  })

  check('G-D45c ★ 규칙 10 — 무효가 없으면 파일을 다시 쓰지 않는다 (④ G-N31 과 같은 축)', () => {
    const files = legacyFiles()
    const before = files['settings.json'].updatedAt
    const r = runSeed(files)
    assert.equal(r.code, 0, r.out)
    assert.deepEqual(r.removed, [], `무효가 없는데 removed 가 ${JSON.stringify(r.removed)} 다`)
    assert.deepEqual(r.filled, [], '채울 것도 없어야 한다 (픽스처가 완전 shape 이다)')
    // 봉투 updatedAt 보존 = 쓰기가 일어나지 않았다는 관측 가능한 증거다.
    assert.equal(JSON.parse(r.settingsRaw).updatedAt, before, '쓸 것이 없는데 파일을 다시 썼다')
  })

  check('G-D45d ★★ 규칙 10 은 수치 필드·단수 키를 건드리지 않는다', () => {
    // ⚠️ **단수 키 픽스처는 삭제 3키가 아니어야 한다** (11회차). 규칙 12 가 그 3키만 정정하므로
    //    `default-uptrend` 로 재면 규칙 10 의 불간섭이 아니라 규칙 12 의 정정을 재게 된다.
    //    손상값을 써서 **규칙 10·12 둘 다 손대지 않는 것**을 한 번에 잠근다.
    const r = runSeed(
      legacyFiles({
        core_pct: 40,
        satellite_pct: 60,
        uptrend_max_positions: 2,
        uptrend_strategy_key: 'zzz-hand-edited', // 손상 단수 키 — 규칙 12 대상이 아니다
        uptrend_strategy_keys: ['default-uptrend', 'turtle-20d-breakout'],
      }),
    )
    assert.equal(r.code, 0, r.out)
    const s = settingsOf(r)
    // ⚠️ 단수 키까지 제거하는 구현은 DB 의 `not null` FK 를 깨고 여기서 실패한다.
    //    ⚠️ 손상값을 "고치는" 구현도 여기서 실패한다 — CLAUDE.md: 손상은 고치지 말고 마지막
    //       게이트가 거부하게 둔다. 그 게이트가 §9.3.2 미러 가드다.
    assert.equal(s.uptrend_strategy_key, 'zzz-hand-edited', '단수 키가 제거·치환됐다')
    // 사용자 편집 수치는 그대로 (기본값으로 "고치면" 상한 2 → 5 로 **완화**된다)
    assert.equal(s.core_pct, 40)
    assert.equal(s.satellite_pct, 60)
    assert.equal(s.uptrend_max_positions, 2)
    // 배열만 좁아진다
    assert.deepEqual(s.uptrend_strategy_keys, ['turtle-20d-breakout'])
  })

  check('G-D45h ★★ 규칙 10 은 사용자 정의 전략을 지우지 않는다 (판정 원천 = 파일 맵)', () => {
    // ⚠️ **판정 기준을 `STRATEGIES` 상수로 둔 구현은 여기서 실패한다** — 그것이 이 케이스의
    //    존재 이유다(11회차 리뷰 2바퀴 차단). 재현 경로:
    //      사용자가 GUI picker 에서 `my-custom` 배정(picker·validateMapping 둘 다 파일 맵을 본다)
    //      → 다음 데몬 부팅에 규칙 10 이 제거 → 그 국면 배열 `[]` → **신규 진입 0**
    //      → 다시 골라도 또 지워진다(영구 루프 · 사용자 편집이 파일에서 소실된다).
    const r = runSeed(
      legacyFiles({ uptrend_strategy_keys: ['my-custom', 'default-uptrend', 'turtle-20d-breakout'] }),
    )
    assert.equal(r.code, 0, r.out)
    const s = settingsOf(r)
    assert.deepEqual(
      s.uptrend_strategy_keys,
      ['my-custom', 'turtle-20d-breakout'],
      '사용자 정의 전략이 지워졌다 — 규칙 10 의 판정 원천이 파일 맵이 아니다',
    )
    assert.deepEqual(r.removed, ['default-uptrend'], `removed 가 ${JSON.stringify(r.removed)} 다`)
    // 규칙 11 이 전략 맵에서도 커스텀 키를 살려 둬야 위 결과가 성립한다(두 규칙의 짝).
    assert.ok(JSON.parse(r.strategiesRaw).strategies['my-custom'], '규칙 11 이 커스텀 전략을 지웠다')

    // ⓑ 전략 파일이 손상되면 **아무것도 제거하지 않는다** — 무엇이 유효한지 모르는 상태에서
    //    참조를 지우면 복구 불가능한 사용자 데이터가 사라진다(로더가 어차피 fail-closed 한다).
    const broken = runSeed({
      'settings.json': legacyFiles({ uptrend_strategy_keys: ['my-custom'] })['settings.json'],
      'strategies.json': '{ not json',
    })
    assert.equal(broken.code, 0, broken.out)
    assert.deepEqual(broken.removed, [], '손상 전략 파일에서 참조를 지웠다 — fail-open 이어야 한다')
    assert.deepEqual(settingsOf(broken).uptrend_strategy_keys, ['my-custom'], '배열이 바뀌었다')
  })

  check('G-D45g ★★ 규칙 12 — 삭제된 단수 키만 정정한다 (표시 축 · 매매 무관)', () => {
    // ⓐ 삭제 3키 → SETTINGS_BASE 값으로 정정. 없으면 §9.3.2 가드가 레거시 설치의 settings
    //    push 를 **영구 스킵**한다 — GUI 는 배열만 저장해 단수 키를 되살릴 경로가 없다.
    const r = runSeed(
      legacyFiles({
        uptrend_strategy_key: 'default-uptrend',
        sideways_strategy_key: 'default-sideways',
        correction_strategy_key: 'golden-cross-align', // 유효 키 — 손대면 안 된다
      }),
    )
    assert.equal(r.code, 0, r.out)
    const s = settingsOf(r)
    assert.equal(s.uptrend_strategy_key, SEED_SETTINGS.uptrend_strategy_key, '정정되지 않았다')
    assert.equal(s.sideways_strategy_key, SEED_SETTINGS.sideways_strategy_key, '정정되지 않았다')
    // ⓑ 유효 키는 그대로 — 사용자가 고른 값을 시딩 기본으로 되돌리면 그 편집이 사라진다.
    assert.equal(s.correction_strategy_key, 'golden-cross-align', '유효 단수 키가 덮였다')
    // ⓒ ⛔ 배열 첫 원소로 동기화하지 않는다 — 사용자가 고르지 않은 값이 웹에 사실처럼 뜬다.
    //    픽스처의 배열은 그대로이므로 단수 키가 배열과 달라도 정상이다.
    assert.deepEqual(s.sideways_strategy_keys, ['rsi2-pullback'])
    // ⓓ 반환 shape 불변 — 규칙 12 의 변경을 `removed`·`filled` 에 섞지 않는다(§9.2.1).
    assert.deepEqual(r.removed, [], `removed 에 규칙 12 결과가 섞였다: ${JSON.stringify(r.removed)}`)
    assert.ok(
      r.logs.some((l) => /단수 키/.test(l)),
      `정정 로그가 없다: ${JSON.stringify(r.logs)}`,
    )
  })

  check('G-D45f ★★ 규칙 10 은 fillMissing 뒤에 돈다 (승계가 심은 무효 원소까지 잡는다)', () => {
    // 배열 필드가 **아예 없고** 단수 키만 무효인 파일 — 실제 기존 설치의 shape 이다.
    const files = legacyFiles()
    const s0 = files['settings.json'].settings
    s0.uptrend_strategy_key = 'default-uptrend'
    delete s0.uptrend_strategy_keys
    const r = runSeed(files)
    assert.equal(r.code, 0, r.out)
    const s = settingsOf(r)
    // ⓐ fillMissing + multiShapeDefaults 가 `['default-uptrend']` 를 승계로 심고
    // ⓑ 규칙 10 이 그것을 제거해 최종 `[]`.
    // ⚠️ 규칙 10 을 fillMissing **앞**에 둔 구현은 그 시점에 배열이 없어 아무것도 못 하고,
    //    승계가 무효 원소를 새로 심은 채 끝나 `['default-uptrend']` 가 남는다 — 여기서 실패한다.
    assert.deepEqual(s.uptrend_strategy_keys, [], `승계가 심은 무효 원소가 남았다: ${JSON.stringify(s.uptrend_strategy_keys)}`)
    assert.ok(r.filled.includes('uptrend_strategy_keys'), `filled 에 없다: ${JSON.stringify(r.filled)}`)
    assert.deepEqual(r.removed, ['default-uptrend'])
    // 파일 재기록은 **1회**다 (채움 + 제거가 같이 나도).
    assert.equal(
      r.logs.filter((l) => /로컬 SSOT 보강/.test(l) && /settings\.json/.test(l)).length,
      1,
      `settings.json 을 두 번 썼다: ${JSON.stringify(r.logs)}`,
    )
  })

  check('G-D46b ★★ ④ G-N29 승계 계약은 그대로 잠긴다 (유효 단수 키는 배열로 승계된다)', () => {
    // 단수 키만 있고 배열이 없는 파일 — 시딩 기본값으로 **덮지 않는다**.
    // ℹ️ ④ 원문 픽스처는 `'my-custom'` 이었고 실재 키로 바꿨다. **키 이름은 이 게이트의
    //    표적이 아니다.** 커스텀 키 생존은 `G-D45h` 가 따로 잠근다(11회차 정정).
    //    **승계 계약 자체는 변하지 않았다** — 무효 키 여부는 그 목적과 무관했다.
    const files = legacyFiles()
    const s0 = files['settings.json'].settings
    s0.uptrend_strategy_key = 'golden-cross-align'
    delete s0.uptrend_strategy_keys
    const r = runSeed(files)
    assert.equal(r.code, 0, r.out)
    const s = settingsOf(r)
    assert.deepEqual(
      s.uptrend_strategy_keys,
      ['golden-cross-align'],
      '승계가 아니라 §10.2 기본 배열로 덮였다 — 사용자 편집이 사라진다',
    )
    assert.deepEqual(r.removed, [], '유효 키인데 제거됐다')
  })
}


check('G-D41b ★★ 규칙 11 — 로컬 맵에서 옛 3키를 지운다 (술어가 아니라 리터럴 목록이다)', () => {
  // 레거시 설치 재현 — 옛 3키 + ⑤ 신규 + 코어 + **사용자 정의 전략**.
  const legacy = {
    updatedAt: '2026-08-18T00:57:26.421Z',
    strategies: {
      'default-uptrend': { strategy_key: 'default-uptrend', max_positions: 5, allowed_regimes: ['UPTREND'] },
      'default-sideways': { strategy_key: 'default-sideways', max_positions: 3, allowed_regimes: ['SIDEWAYS'] },
      'default-correction': { strategy_key: 'default-correction', max_positions: 2, allowed_regimes: ['CORRECTION'] },
      'core-monthly-factor': SEED_STRATEGIES['core-monthly-factor'],
      'turtle-20d-breakout': SEED_STRATEGIES['turtle-20d-breakout'],
      // ⭐ 사용자가 GUI 에서 만든 전략. `gui/main/strategyFile.ts:172` 는 KEY_RE 만 통과하면
      //    임의 키를 허용하므로 실재 가능하다.
      'my-custom': { strategy_key: 'my-custom', max_positions: 1, allowed_regimes: ['UPTREND'] },
    },
  }
  const r = runSeed({ 'strategies.json': legacy })
  assert.equal(r.code, 0, r.out)
  const s = JSON.parse(r.strategiesRaw).strategies
  for (const k of S6_REMOVED_KEYS) assert.equal(s[k], undefined, `${k} 가 남았다`)
  // ⚠️ **술어("STRATEGIES 에 없으면 제거")로 구현하면 여기서 실패한다** — 그것이 이 케이스의
  //    존재 이유다. 사용자 정의 전략이 조용히 사라지고, 그게 §9.2 의 원 근거였다.
  assert.ok(s['my-custom'], '사용자 정의 전략이 함께 지워졌다 — 규칙 11 이 술어로 구현됐다')
  assert.ok(s['core-monthly-factor'], 'core-monthly-factor 가 지워졌다 (③ 소유 · Z-2)')
  assert.ok(s['turtle-20d-breakout'], '⑤ 신규 전략이 지워졌다')
  // 반환 shape 불변 — 규칙 11 의 변경을 `removed`·`filled` 에 섞지 않는다(§9.2.1).
  assert.deepEqual(r.removed, [], `removed 에 규칙 11 결과가 섞였다: ${JSON.stringify(r.removed)}`)
  assert.ok(
    r.logs.some((l) => /옛 기본 전략/.test(l)),
    `삭제 로그가 없다: ${JSON.stringify(r.logs)}`,
  )
})

await check('G-D41c ★★ 부활 경로가 닫혔다 — 부팅 순서 그대로 재현한 push payload (end-to-end)', async () => {
  // ⚠️ 이것이 `S6` 리뷰 차단 1건이 살던 자리다. 개별 규칙이 전부 초록이어도 **부팅 순서**로
  //    이으면 로컬 맵이 그대로 미러로 나가 `0018` 3절이 지운 DB 3행이 되살아났다.
  //    `strategyRows` 는 무필터이고 `upsert` 는 merge-duplicates POST 라 없는 행을 INSERT 한다.
  const { strategyRows } = await import('../engine/mirror/map.mjs')
  const legacy = {
    updatedAt: '2026-08-18T00:57:26.421Z',
    strategies: {
      'default-uptrend': { strategy_key: 'default-uptrend', max_positions: 5, allowed_regimes: ['UPTREND'] },
      'default-sideways': { strategy_key: 'default-sideways', max_positions: 3, allowed_regimes: ['SIDEWAYS'] },
      'default-correction': { strategy_key: 'default-correction', max_positions: 2, allowed_regimes: ['CORRECTION'] },
      'core-monthly-factor': SEED_STRATEGIES['core-monthly-factor'],
      'my-custom': { strategy_key: 'my-custom', max_positions: 1, allowed_regimes: ['UPTREND'] },
    },
  }
  // ① ensureLocalSeed (daemon.mjs:1520) → ② 전략 로드 (:1523) → ③ 미러 push (:1621)
  const r = runSeed({ 'strategies.json': legacy })
  assert.equal(r.code, 0, r.out)
  const loaded = JSON.parse(r.strategiesRaw).strategies
  const pushed = strategyRows(loaded).map((row) => row.strategy_key)
  for (const k of S6_REMOVED_KEYS) {
    assert.ok(
      !pushed.includes(k),
      `push payload 에 ${k} 가 실렸다 — 다음 부팅에 DB 로 부활한다 (upsert 가 없는 행을 INSERT 한다)`,
    )
  }
  // ⚠️ **`strategyRows` 에 키 필터를 넣어 통과시키는 구현은 여기서 실패한다** — 사용자 정의
  //    전략이 미러에서 사라진다. 부활 차단의 소유자는 규칙 11 **하나**다(§9.2.1).
  assert.ok(pushed.includes('my-custom'), 'push 에서 사용자 정의 전략이 사라졌다 — 필터 해법이다')
  assert.ok(pushed.includes('core-monthly-factor'), 'push 에서 코어가 사라졌다')
  // 소유자 단일성 — 미러 쪽에 삭제 키 목록이 생기지 않았는지 소스로 잰다.
  const msrc = readFileSync(join(REPO_ROOT_PATH, 'engine', 'mirror', 'map.mjs'), 'utf8')
  const i0 = msrc.indexOf('export function strategyRows')
  const fn = msrc.slice(i0, msrc.indexOf('\n}\n', i0))
  assert.ok(!/default-/.test(fn), 'strategyRows 에 키 필터가 생겼다 — 소유자가 둘이 됐다')
})
check('G-D65 ★★ 기본 제공/사용자 정의 분류의 원천은 시딩 상수 하나다 (사본 금지)', () => {
  // 사용자 질문(2026-09-08)이 만든 축 — 화면이 "설치와 함께 온 전략" 과 "손으로 더한 전략" 을
  // 구분하지 못했다. 구분 자체보다 **원천이 하나인 것**이 계약이다: 전략이 늘 때마다 사본이
  // 조용히 갈라지면 배지가 거짓이 된다(`shared/glossary.json` 선례와 같은 규약).
  const mainSrc = readFileSync(join(REPO_ROOT_PATH, 'gui', 'main', 'strategies.ts'), 'utf8')
  const viewSrc = readFileSync(
    join(REPO_ROOT_PATH, 'gui', 'renderer', 'src', 'components', 'StrategiesView.tsx'),
    'utf8',
  )
  // ⓐ main 이 시딩 상수를 **읽는다** — 목록을 자기 안에 적지 않는다.
  assert.match(mainSrc, /seed-strategies\.mjs/, 'main 이 시딩 상수를 읽지 않는다')
  assert.match(mainSrc, /STRATEGIES/, 'main 이 STRATEGIES 를 참조하지 않는다')
  // ⓑ ⛔ **`ensureLocalSeed` 를 부르지 마라** — 그 함수는 파일을 쓴다. GUI 읽기 경로가
  //    상태 파일을 건드리면 데몬 가동 중 잠금 규약(409)이 무의미해진다.
  // ⚠️ 단어가 아니라 **호출 형태**로 잡는다 — 금지를 적어 둔 주석까지 걸리면 게이트가
  //    자기 설명을 못 쓰게 만든다.
  assert.ok(
    !/ensureLocalSeed\s*\(/.test(mainSrc),
    'GUI 읽기 경로가 ensureLocalSeed 를 호출한다 — 읽기가 상태 파일을 쓴다',
  )
  // ⓒ ⛔ 두 트리 어디에도 전략 키를 하드코딩한 목록이 없다.
  for (const [name, src] of [['gui/main/strategies.ts', mainSrc], ['StrategiesView.tsx', viewSrc]]) {
    for (const k of D_ALL_KEYS) {
      assert.ok(!src.includes(k), `${name} 에 전략 키 ${k} 가 하드코딩됐다 — 사본이다`)
    }
  }
  // ⓓ **`null` 이면 배지를 숨긴다** — 모르는 것을 "사용자 정의" 로 단정하면 거짓 표시다.
  assert.match(viewSrc, /builtinSet !== null/, '목록 부재를 구분하지 않는다 (거짓 표시 경로)')
  assert.ok(viewSrc.includes('기본 제공') && viewSrc.includes('사용자 정의'), '배지 문구가 없다')
  // ⓔ `seed-strategies.mjs` 는 **import 만으로 파일을 쓰지 않는다.**
  //    ⚠️ **소스 grep 으로 재지 마라** — CLI 진입점 가드가 살아 있어도 모듈 최상위나 전이
  //       의존(`engine/paths.mjs`·`state.mjs`)에 새 부작용이 붙으면 초록으로 통과한다.
  //       **성질 자체를 잰다:** 빈 임시 `STOCK_ROOT` 에서 import 하고 생성 파일 0건을 단언한다.
  //       이 성질이 깨지면 GUI 가 전략 탭을 열 때마다 state/ 를 건드리고, 데몬 가동 중
  //       잠금 규약(409)이 무의미해진다.
  const probeRoot = mkdtempSync(join(tmpdir(), 'seed-import-'))
  try {
    const probe = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const m = await import(${JSON.stringify(seedModUrl)})
` +
          `console.log(JSON.stringify({ keys: Object.keys(m.STRATEGIES ?? {}).length }))`,
      ],
      { env: { ...process.env, STOCK_ROOT: probeRoot }, encoding: 'utf8', timeout: 30_000 },
    )
    assert.equal(probe.status, 0, `import 가 실패했다: ${probe.stdout}${probe.stderr}`)
    assert.ok(
      JSON.parse(String(probe.stdout).trim()).keys > 0,
      'STRATEGIES 가 비었다 — 배지 원천이 사라졌다',
    )
    assert.deepEqual(
      readdirSync(probeRoot),
      [],
      'import 만으로 파일이 생겼다 — GUI 읽기 경로가 상태 파일을 쓴다(잠금 규약 무력화)',
    )
  } finally {
    rmSync(probeRoot, { recursive: true, force: true })
  }
})

await check('G-D45e ★★ 미러 가드는 양방향이다 — 손상 키는 막고, 이행 후에는 통과시킨다', async () => {
  const { settingsRow } = await import('../engine/mirror/map.mjs')
  const base = {
    id: 1,
    uptrend_strategy_key: SEED_SETTINGS.uptrend_strategy_key,
    sideways_strategy_key: SEED_SETTINGS.sideways_strategy_key,
    correction_strategy_key: SEED_SETTINGS.correction_strategy_key,
    // ★ `Z-1` — 배열 3컬럼도 실린다(표시 축). 없으면 v17 payload 가 그 컬럼을 생략해
    //   ⓐ 가 "정상 상태" 를 재지 못한다.
    uptrend_strategy_keys: SEED_SETTINGS.uptrend_strategy_keys,
    sideways_strategy_keys: SEED_SETTINGS.sideways_strategy_keys,
    correction_strategy_keys: SEED_SETTINGS.correction_strategy_keys,
  }
  // ⚠️ **맵을 손으로 만들지 마라** — 키를 일부러 뺀 인위적 맵으로 재면 게이트가 초록인데
  //    실제 이행 경로에서는 조건이 never-true 일 수 있다(11회차 리뷰가 잡은 것이 그것이다).
  //    규칙 11 을 태운 뒤의 **실제 맵**과 같은 것을 쓴다 = `STRATEGIES` 상수 그대로.
  const strategies = SEED_STRATEGIES

  // ⓐ 이행 후 정상 상태 → **push 된다.** 규칙 12 가 단수 키를 정정하므로 레거시 설치도
  //    한 번 부팅하면 여기로 온다. ⚠️ 가드만 두고 규칙 12 가 없으면 이 케이스에 영영
  //    도달하지 못해 `core_pct`·`satellite_pct` 가 웹에서 옛 값으로 굳는다.
  assert.ok(settingsRow(base, 17, strategies), '이행 완료 상태인데 push 가 막혔다 — 영구 스킵이다')
  for (const p of ['uptrend', 'sideways', 'correction']) {
    assert.ok(
      Object.hasOwn(strategies, base[`${p}_strategy_key`]),
      `${p} 단수 기본값이 STRATEGIES 에 없다 — 규칙 12 의 정정 대상값이 무효다`,
    )
  }
  // ⓑ 삭제된 키·손상 키를 가리키면 push 스킵 + 로그 1줄. 그대로 보내면 DB FK 위반으로 던지고,
  //    settings 는 drain 순서상 맨 앞이라 그 아래 positions·orders·fills 가 세션 내내 멈춘다.
  //    규칙 12 는 리터럴 3키만 정정하므로 **손상 키는 여기까지 살아 와야 한다.**
  for (const badKey of ['default-uptrend', 'zzz-hand-edited']) {
    const logs = []
    const bad = { ...base, uptrend_strategy_key: badKey }
    assert.equal(settingsRow(bad, 17, strategies, (m) => logs.push(m)), null, `FK 위반 행이 push 됐다 (${badKey})`)
    assert.equal(logs.length, 1, `로그가 ${logs.length}줄이다 (${badKey})`)
    assert.match(logs[0], new RegExp(`uptrend_strategy_key=${badKey}`))
  }
  // ⓒ ⛔ 배열 첫 원소로 **치환하지 않는다** — 규칙 10 의 "치환 금지" 를 미러가 스스로 깨는 것이고,
  //    사용자가 고르지 않은 값이 웹에 사실처럼 뜬다.
  //
  //    ⚠️ **2026-09-13(`Z-1`) 정정 — 옛 판정은 대리 지표였다.** `!/_strategy_keys/.test(fn)`
  //    (= 함수 본문에 그 문자열이 없다)로 쟀는데, 잠그려던 **성질**은 *"단수 키를 배열에서
  //    파생하지 않는다"* 다. 미러가 배열을 **그대로 싣기만** 해도 옛 판정은 빨개져
  //    **테스트가 결함 없는 구현을 금지**했다. 지금은 **출력값으로** 치환 부재를 잰다.
  const secondKey = SEED_SETTINGS.uptrend_strategy_keys[1]
  assert.ok(
    secondKey && secondKey !== SEED_SETTINGS.uptrend_strategy_key && Object.hasOwn(strategies, secondKey),
    '프로브 픽스처 무효 — 배열 두 번째 원소가 단수 키와 달라야 치환을 관측할 수 있다',
  )
  // 배열 첫 원소를 **단수 키와 다른 유효 키**로 둔다 — 치환이 일어나면 출력이 이 값이 된다.
  const probed = settingsRow(
    { ...base, uptrend_strategy_keys: [secondKey, SEED_SETTINGS.uptrend_strategy_key] },
    17,
    strategies,
  )
  assert.ok(probed, '치환 프로브 행이 통째로 스킵됐다 — 픽스처가 잘못됐다')
  assert.equal(
    probed.uptrend_strategy_key,
    SEED_SETTINGS.uptrend_strategy_key,
    '단수 키가 입력값과 다르다 — 어딘가에서 배열로부터 파생됐다',
  )
  assert.notEqual(probed.uptrend_strategy_key, secondKey, '단수 키가 배열 첫 원소로 치환됐다')
  // 그리고 배열은 **손대지 않고 그대로** 실린다(정렬·중복 제거·부분 제거 금지 · 순서 = 우선순위).
  assert.deepEqual(
    probed.uptrend_strategy_keys,
    [secondKey, SEED_SETTINGS.uptrend_strategy_key],
    '배열이 재정렬·변형됐다 — 순서가 곧 우선순위다',
  )
  // 구조 축 — 첨자 파생(`[0]`·`.at(0)`·`.shift()`)이 생기면 잡는다. 성질 단언과 **함께** 둔다.
  const src = readFileSync(join(REPO_ROOT_PATH, 'engine', 'mirror', 'map.mjs'), 'utf8')
  const i0 = src.indexOf('export function settingsRow')
  // ⚠️ 구분자는 **진짜 줄바꿈 문자**여야 한다 — 백슬래시를 이스케이프해 적으면 indexOf 가
  //    -1 이라 `fn` 이 함수가 아니라 **파일 전체**가 되고, 아래 단언이 **초록인 채로 죽는다**
  //    (1회차 리뷰가 잡았다 · 리포의 나머지 6곳과 같은 형태를 쓴다).
  const fn = src.slice(i0, src.indexOf('\n}\n', i0))
  assert.ok(
    !/_strategy_keys[^\n]*(\[\s*0\s*\]|\.at\(\s*0\s*\)|\.shift\(\))/.test(fn),
    'settingsRow 가 배열에서 첫 원소를 꺼낸다 — 치환 경로가 생겼다',
  )
  // ⓓ `strategies` 를 안 주면 검사하지 않는다 (기존 호출부 호환 · 부팅 전 push 를 막지 않는다)
  assert.ok(
    settingsRow({ ...base, uptrend_strategy_key: 'default-uptrend' }, 17),
    'strategies 미제공인데 push 가 막혔다 — 검사가 fail-closed 다',
  )
  // ⓔ 데몬이 실제로 전략 맵을 넘긴다 — 순수 함수만 보면 호출부 배선을 못 잡는다(S4 교훈).
  const dsrc = readFileSync(join(REPO_ROOT_PATH, 'engine', 'daemon.mjs'), 'utf8')
  assert.match(dsrc, /markSettings\(settings,\s*strategies\)/, '데몬이 전략 맵을 안 넘긴다')
  const isrc = readFileSync(join(REPO_ROOT_PATH, 'engine', 'mirror', 'index.mjs'), 'utf8')
  assert.match(isrc, /settingsRow\(settings,\s*state\.schemaVersion,\s*strategies/, '미러가 맵을 안 넘긴다')
})

// ---------------------------------------------------------------------------
// 스펙 Z-1 — 국면별 전략 **배열**의 미러 push 와 표시층 소비 (G-Z8 · G-Z9)
//
// 표시 축이고 매매와 무관하다(데몬은 로컬 파일의 배열만 읽는다). 그러나 **화면이 사용자가
// 고르지 않은 전략의 손절·비중을 사실처럼 펴는** 상태였다 — 단수 키의 소유자는 규칙 12 와
// 미러 가드 둘뿐이고 둘 다 출하 기본값을 쓴다.
// ---------------------------------------------------------------------------
console.log('\n스펙 Z-1 — 전략 배열 표시 (G-Z8 · G-Z9)')

await check('G-Z8 ★★ 미러가 전략 배열을 싣는다 — 버전 가드 + 컬럼 단위 생략 (Z-1 §4-A)', async () => {
  const { settingsRow, MULTI_STRATEGY_SCHEMA_VERSION } = await import('../engine/mirror/map.mjs')
  const strategies = SEED_STRATEGIES
  const keys = SEED_SETTINGS.uptrend_strategy_keys
  const base = {
    id: 1,
    uptrend_strategy_key: SEED_SETTINGS.uptrend_strategy_key,
    sideways_strategy_key: SEED_SETTINGS.sideways_strategy_key,
    correction_strategy_key: SEED_SETTINGS.correction_strategy_key,
    uptrend_strategy_keys: SEED_SETTINGS.uptrend_strategy_keys,
    sideways_strategy_keys: SEED_SETTINGS.sideways_strategy_keys,
    correction_strategy_keys: SEED_SETTINGS.correction_strategy_keys,
    // `Z-8` — 상한 3컬럼도 실린다. `loadSettings` 가 부재를 기본값으로 승계하므로 데몬
    // 메모리의 settings 에는 **언제나 있다**(없으면 미러가 컬럼을 생략하고 1줄 남긴다).
    uptrend_max_positions: SEED_SETTINGS.uptrend_max_positions,
    sideways_max_positions: SEED_SETTINGS.sideways_max_positions,
    correction_max_positions: SEED_SETTINGS.correction_max_positions,
    // `AU-2` R2-1 — 노출 상한 3컬럼도 실린다(같은 이유로 데몬 메모리에는 언제나 있다).
    uptrend_exposure_pct: SEED_SETTINGS.uptrend_exposure_pct,
    sideways_exposure_pct: SEED_SETTINGS.sideways_exposure_pct,
    correction_exposure_pct: SEED_SETTINGS.correction_exposure_pct,
  }
  const COLS = ['uptrend_strategy_keys', 'sideways_strategy_keys', 'correction_strategy_keys']

  // ⓔ 가드 상수는 0017 과 같은 번호다.
  assert.equal(MULTI_STRATEGY_SCHEMA_VERSION, 17, '가드 상수가 0017 과 다르다')

  // ⓐ 0017 미적용 DB 에는 **키 자체를 싣지 않는다** — 보내면 PGRST204 이고 settings 는 drain
  //   순서상 맨 앞이라 그 아래 positions·orders·fills 가 세션 내내 멈춘다.
  const v16 = settingsRow(base, 16, strategies)
  for (const c of COLS) assert.ok(!(c in v16), `v16 에 ${c} 가 실렸다 — PGRST204 로 drain 이 멈춘다`)
  assert.ok(
    !('uptrend_strategy_keys' in settingsRow(base, undefined, strategies)),
    '버전 인자 누락 시에도 싣지 않아야 한다 (기본값 0 = 모름 → 안전 방향)',
  )

  // ⓑ v17 이상이면 **원소·순서까지 로컬 배열 그대로**. ⛔ 정렬·중복 제거·부분 제거 금지.
  const v17 = settingsRow(base, 17, strategies)
  for (const c of COLS) assert.deepEqual(v17[c], base[c], `${c} 가 로컬 배열과 다르다`)
  assert.ok(keys.length >= 2, '픽스처 전제 무효 — UPTREND 기본 배열이 2개 이상이어야 한다')

  // ⓒ ★★ 원소 하나가 맵에 없으면 **그 컬럼만 빠지고 행은 살아 있다.** 행 전체 스킵으로
  //   되돌리면 `core_pct`·단수 키·updated_at 까지 함께 얼어붙는데, 배열 컬럼은 not null 이라
  //   어차피 DB 의 옛 값을 지울 수 없어 **얻는 것이 0**이다.
  const logs = []
  const bad = settingsRow(
    { ...base, uptrend_strategy_keys: [keys[0], 'zzz-hand-edited'] },
    17,
    strategies,
    (m) => logs.push(m),
  )
  assert.ok(bad, '무효 원소 때문에 행이 통째로 스킵됐다 — 부수 피해가 크다 (Z-1 §4-A 규칙 4)')
  assert.ok(!('uptrend_strategy_keys' in bad), '무효 원소가 있는 컬럼이 그대로 실렸다 — FK 트리거로 던진다')
  assert.equal(bad.sideways_strategy_keys.length, base.sideways_strategy_keys.length, '멀쩡한 컬럼까지 빠졌다')
  assert.equal(bad.uptrend_strategy_key, base.uptrend_strategy_key, '단수 키가 함께 사라졌다')
  assert.ok('core_pct' in bad, 'core_pct 가 함께 사라졌다 — 행 스킵으로 되돌아갔다')
  assert.equal(logs.length, 1, `로그가 ${logs.length}줄이다`)
  assert.match(logs[0], /uptrend_strategy_keys/)

  // ⓓ 빈 배열·비배열도 같은 처분이다(0017 nonempty CHECK · not null).
  for (const badVal of [[], null, undefined, 'not-an-array', {}]) {
    const r = settingsRow({ ...base, correction_strategy_keys: badVal }, 17, strategies)
    assert.ok(r, `${JSON.stringify(badVal)} 에서 행이 스킵됐다`)
    assert.ok(!('correction_strategy_keys' in r), `${JSON.stringify(badVal)} 가 그대로 실렸다`)
    assert.ok('uptrend_strategy_keys' in r, `${JSON.stringify(badVal)} 때문에 멀쩡한 컬럼이 빠졌다`)
  }

  // ⓔ2 ★★ 맵이 없으면 **검사하지 않고 생략한다 — 통과시키지 않는다.**
  //   ⛔ 단수 키의 ⓓ 계약("맵 미제공이면 무검사 통과")을 배열로 전용하지 마라. 단수 키는
  //   시딩이 소유해 DB 에 항상 존재하지만 배열 원소는 **사용자 소유**다. `loadStrategies()` 가
  //   손상 JSON 에 null 을 내는 경로가 실재하고(데몬은 그때도 markSettings 를 부른다),
  //   무검사로 실으면 0017 FK 트리거가 던져 **drain 이 세션 내내 멈춘다**(1회차 리뷰 차단).
  const noMap = settingsRow({ ...base, uptrend_strategy_keys: ['zzz-hand-edited'] }, 17)
  assert.ok(noMap, '맵이 없다고 행을 통째로 스킵했다 — 부수 피해가 크다')
  for (const c of COLS) {
    assert.ok(!(c in noMap), `맵 미제공인데 ${c} 가 무검사로 실렸다 — drain 정지 경로다`)
  }
  assert.equal(noMap.uptrend_strategy_key, base.uptrend_strategy_key, '단수 키까지 사라졌다')

  // ⓖ ★ 원소 판정의 기준은 **`strategyRows` 가 DB 로 올리는 키**다 — 맵에 키가 있는 것만으로는
  //   부족하다. 그 함수는 값 객체의 `s.strategy_key` 로 행을 만들므로, 값에 그 필드가 없거나
  //   **다른 키**가 들어 있으면 이 원소는 DB 에 없는 상태가 되고 0017 FK 트리거가 던진다
  //   (= drain 정지). 두 손편집 형태를 모두 잠근다.
  for (const [label, entry] of [
    ['strategy_key 없음', {}],
    ['strategy_key 불일치', { strategy_key: 'somewhere-else' }],
  ]) {
    const key = 'hand-edited-entry'
    const r = settingsRow(
      { ...base, uptrend_strategy_keys: [key] },
      17,
      { ...strategies, [key]: entry },
    )
    assert.ok(r, `${label}: 행이 통째로 스킵됐다`)
    assert.ok(
      !('uptrend_strategy_keys' in r),
      `${label}: 맵에 키만 있으면 통과시켰다 — strategyRows 는 이 원소를 DB 로 올리지 않는다 (FK 정지)`,
    )
  }

  // ⓕ 호출부 배선 — 순수 함수만 보면 배선을 못 잡는다(S4 교훈 · G-D45e ⓔ 와 같은 이유).
  const isrc = readFileSync(join(REPO_ROOT_PATH, 'engine', 'mirror', 'index.mjs'), 'utf8')
  assert.match(isrc, /settingsRow\(settings,\s*state\.schemaVersion,\s*strategies/, '미러가 버전·맵을 안 넘긴다')
})

check('G-Z9 ★ 표시층은 옛 단수 매핑 키를 읽지 않는다 (Z-1 불변식)', () => {
  // 단수 키는 DB 의 not null FK 자리표시자로만 남는다. 표시층이 그것을 읽으면 화면이
  // **사용자가 고르지 않은 전략**의 파라미터를 편다 — 이 스펙이 없앤 거짓말이다.
  // ⚠️ `active_strategy_key`(하트비트)는 **다른 필드다** — 국면 접두사로만 판정한다.
  const tracked = spawnSync('git', ['ls-files', 'frontend/src', 'gui/renderer/src', 'gui/main'], {
    cwd: REPO_ROOT_PATH,
    encoding: 'utf8',
  })
  assert.equal(tracked.status, 0, 'git ls-files 실패')
  const files = tracked.stdout.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
  assert.ok(files.length > 20, `추적 파일이 ${files.length}건이다 — 스캔 범위가 무너졌다`)
  const hits = []
  for (const rel of files) {
    if (!/\.(ts|tsx)$/.test(rel)) continue
    const src = readFileSync(join(REPO_ROOT_PATH, rel), 'utf8')
    // 복수형을 **먼저 지운 뒤** 남은 단수형을 센다(가변 길이 lookbehind 회피).
    const stripped = src.split('_strategy_keys').join('_STRATEGY_ARRAY_')
    for (const m of stripped.matchAll(/(uptrend|sideways|correction)_strategy_key/g)) {
      hits.push(`${rel}: ${m[0]}`)
    }
  }
  assert.deepEqual(hits, [], `표시층이 옛 단수 매핑 키를 읽는다: ${hits.join(' · ')}`)
})

// ---------------------------------------------------------------------------
// 스펙 Z-8 — 국면 **동시보유 상한**의 미러 push 와 표시층 소비 (G-Z10 · G-Z11)
//
// 표시 축이다(데몬은 로컬 파일만 읽는다). 그러나 두 카드가 **전략 정원**을 "최대 보유" 로
// 부르고 있었고 — `Z-1` 로 한 국면이 여러 행이 되면서 3행이 각각 "최대 보유 5종목" 을
// 말하는데 실제 상한은 5 인 상태였다(화면이 15종목까지 산다고 읽힌다). 진입을 실제로 막는
// 값(`settings.<regime>_max_positions`)은 두 화면 어디에도 없었다.
// ---------------------------------------------------------------------------
console.log('\n스펙 Z-8 — 국면 동시보유 상한 표시 (G-Z10 · G-Z11)')

await check('G-Z10 ★★ 미러가 국면 동시보유 상한을 싣는다 — 버전 가드 + 컬럼 단위 생략 (Z-8 §4-A)', async () => {
  const { settingsRow, MULTI_STRATEGY_SCHEMA_VERSION } = await import('../engine/mirror/map.mjs')
  const strategies = SEED_STRATEGIES
  const base = {
    id: 1,
    uptrend_strategy_key: SEED_SETTINGS.uptrend_strategy_key,
    sideways_strategy_key: SEED_SETTINGS.sideways_strategy_key,
    correction_strategy_key: SEED_SETTINGS.correction_strategy_key,
    uptrend_strategy_keys: SEED_SETTINGS.uptrend_strategy_keys,
    sideways_strategy_keys: SEED_SETTINGS.sideways_strategy_keys,
    correction_strategy_keys: SEED_SETTINGS.correction_strategy_keys,
    uptrend_max_positions: SEED_SETTINGS.uptrend_max_positions,
    sideways_max_positions: SEED_SETTINGS.sideways_max_positions,
    correction_max_positions: SEED_SETTINGS.correction_max_positions,
    uptrend_exposure_pct: SEED_SETTINGS.uptrend_exposure_pct,
    sideways_exposure_pct: SEED_SETTINGS.sideways_exposure_pct,
    correction_exposure_pct: SEED_SETTINGS.correction_exposure_pct,
  }
  const CAPS = ['uptrend_max_positions', 'sideways_max_positions', 'correction_max_positions']
  for (const c of CAPS) {
    assert.ok(Number.isInteger(base[c]), `픽스처 전제 무효 — SEED_SETTINGS.${c} 가 정수가 아니다`)
  }

  // ⓖ 버전 게이트는 0017 이 만든 같은 컬럼이다 — ⛔ 새 상수를 만들지 않았다.
  assert.equal(MULTI_STRATEGY_SCHEMA_VERSION, 17, '가드 상수가 0017 과 다르다')

  // ⓐ 0017 미적용 DB 에는 **키 자체를 싣지 않는다**(PGRST204). settings 는 drain 맨 앞이라
  //   여기서 던지면 positions·orders·fills 가 세션 내내 멈춘다.
  const v16 = settingsRow(base, 16, strategies)
  for (const c of CAPS) assert.ok(!(c in v16), `v16 에 ${c} 가 실렸다 — PGRST204 로 drain 이 멈춘다`)
  const noVer = settingsRow(base, undefined, strategies)
  for (const c of CAPS) assert.ok(!(c in noVer), `버전 인자 누락인데 ${c} 가 실렸다 (기본 0 = 모름 → 안전 방향)`)

  // ⓑ v17 이상이면 로컬 값을 **그대로** 싣는다.
  const v17 = settingsRow(base, 17, strategies)
  for (const c of CAPS) assert.equal(v17[c], base[c], `${c} 가 로컬 값과 다르다`)

  // ⓒ ★★ `0` 은 유효값이다 — 그 국면 신규 진입 정지. falsy 로 떨구면 화면이 상한을 숨긴다.
  const zero = settingsRow({ ...base, uptrend_max_positions: 0 }, 17, strategies)
  assert.equal(zero.uptrend_max_positions, 0, '0 이 떨어졌다 — 진입 정지는 사용자가 고를 수 있는 설정이다')

  // ⓓ·ⓔ 손상값은 **그 컬럼만** 빠진다. 행·다른 상한·배열·단수 키·core_pct 는 살아 있다.
  //   ⛔ 대체값(5/3/2/0)이 실리면 안 된다 — 사용자가 넣지 않은 숫자가 화면에 사실처럼 뜬다.
  //   `2147483648` 은 int4 overflow(22003) 이고 GUI 전략 탭이 저장할 수 있는 값이다(도달 가능).
  //   ★ **세 접두사 전부에 주입한다** (Z-8 리뷰 권고). 구현이 3접두사 루프라 위험은 낮지만,
  //     **한 접두사만 가드하는 회귀**는 ⓑ(정상값)로 잡히지 않는다 — 그 컬럼만 손상값이
  //     그대로 실려 DB 가 던지고 settings 가 drain 맨 앞이라 세션 내내 멈춘다.
  for (const prefix of ['uptrend', 'sideways', 'correction']) {
    const col = `${prefix}_max_positions`
    const others = CAPS.filter((c) => c !== col)
    for (const bad of ['150', '5', 3.5, -1, NaN, null, undefined, true, [], {}, 2147483648]) {
      const label = `${col}=${String(bad)}`
      const logs = []
      const r = settingsRow({ ...base, [col]: bad }, 17, strategies, (m) => logs.push(m))
      assert.ok(r, `${label}: 행이 통째로 스킵됐다 — 부수 피해가 크다 (Z-8 §4-A 규칙 4)`)
      assert.ok(!(col in r), `${label}: 손상값이 그대로 실렸다 — DB 가 던진다`)
      for (const sub of [5, 3, 2, 0]) {
        assert.notEqual(r[col], sub, `${label}: 대체값 ${sub} 이 실렸다 — clamp 회귀`)
      }
      // ⓕ 정상 컬럼은 그대로 실린다(정상값과 손상값이 섞인 상태).
      for (const o of others) assert.equal(r[o], base[o], `${label}: 멀쩡한 상한(${o})까지 빠졌다`)
      assert.deepEqual(r[`${prefix}_strategy_keys`], base[`${prefix}_strategy_keys`], `${label}: 배열 컬럼이 함께 빠졌다`)
      assert.equal(r[`${prefix}_strategy_key`], base[`${prefix}_strategy_key`], `${label}: 단수 키가 함께 사라졌다`)
      assert.ok('core_pct' in r, `${label}: core_pct 가 함께 사라졌다 — 행 스킵으로 되돌아갔다`)
      assert.ok(r.updated_at, `${label}: updated_at 이 함께 사라졌다`)
      assert.equal(logs.length, 1, `${label}: 로그가 ${logs.length}줄이다`)
      assert.match(logs[0], new RegExp(col), `${label}: 로그가 어느 컬럼인지 말하지 않는다`)
    }
  }
})

check('G-Z11 ★ 표시층이 국면 동시보유 상한을 소비한다 + 전략 탭 용어 동형 (Z-8 §4-B·§4-C · 후보 AE · 소스 grep)', () => {
  // 추적 파일만 본다(빌드 산출물 배제 · `G-Z9`·`G-D5 ⓒ` 규약).
  const tracked = spawnSync('git', ['ls-files', 'frontend/src', 'gui/renderer/src'], {
    cwd: REPO_ROOT_PATH,
    encoding: 'utf8',
  })
  assert.equal(tracked.status, 0, 'git ls-files 실패')
  const files = new Set(tracked.stdout.split(/\r?\n/).map((x) => x.trim()).filter(Boolean))
  assert.ok(files.size > 20, `추적 파일이 ${files.size}건이다 — 스캔 범위가 무너졌다`)

  // ⓐ 두 트리의 순수 함수가 **각각** 컬럼을 읽는다 — 한쪽만 고친 상태를 차단한다.
  for (const rel of ['frontend/src/lib/operatingRules.ts', 'gui/renderer/src/shared/lib/operatingRules.ts']) {
    assert.ok(files.has(rel), `${rel} 이 추적 파일에 없다 — 경로가 바뀌었다`)
    const src = readFileSync(join(REPO_ROOT_PATH, rel), 'utf8')
    for (const p of ['uptrend', 'sideways', 'correction']) {
      assert.ok(src.includes(`${p}_max_positions`), `${rel}: ${p}_max_positions 를 읽지 않는다`)
    }
    assert.ok(src.includes('isRegimeHead'), `${rel}: 국면당 1회 표시를 순수 함수가 내지 않는다`)
  }

  // ⓑ·ⓒ 카드 2벌 — 옛 라벨 0건 · 신규 문구 3종이 **각각 1건**(두 트리 바이트 동일).
  const FOOTNOTE =
    '전략 정원은 그 전략 하나에 배정되는 종목 수이고, 국면 동시보유 상한은 그 국면일 때 계좌 ' +
    '전체의 보유 종목 수 상한입니다 — 정원의 합이 상한보다 커도 상한에 도달하면 신규 진입이 멈춥니다.'
  const CAP_TITLE = '이 국면일 때 계좌 전체 보유 종목 수가 이 값에 도달하면 신규 진입이 멈춥니다 (코어 포함)'
  const count = (body, needle) => body.split(needle).length - 1
  for (const rel of [
    'frontend/src/components/OperatingRulesCard.tsx',
    'gui/renderer/src/shared/components/OperatingRulesCard.tsx',
  ]) {
    assert.ok(files.has(rel), `${rel} 이 추적 파일에 없다 — 경로가 바뀌었다`)
    const raw = readFileSync(join(REPO_ROOT_PATH, rel), 'utf8')
    assert.equal(count(raw, '최대 보유'), 0, `${rel}: 옛 라벨 "최대 보유" 가 남아 있다 — 전략 정원을 국면 상한처럼 말한다`)
    assert.equal(count(raw, CAP_TITLE), 1, `${rel}: 상한 줄 title 이 1건이 아니다 (두 트리 바이트 동일이어야 한다)`)
    // JSX 본문은 줄바꿈+들여쓰기로 접히므로 **공백을 접어서** 센다.
    const flat = raw.replace(/\s+/g, ' ')
    assert.equal(count(flat, FOOTNOTE), 1, `${rel}: §4-C 3 각주 문장이 1건이 아니다`)
    // ⚠️ 각주에도 두 용어가 들어 있다 — **각주를 지운 뒤** 표시 문구를 세지 않으면
    //    "정확히 1건" 이 구조적으로 불가능해진다(문구가 맞아도 2건).
    const body = flat.split(FOOTNOTE).join(' ')
    assert.equal(count(body, '전략 정원'), 1, `${rel}: 라벨 "전략 정원" 이 1건이 아니다`)
    assert.equal(count(body, '국면 동시보유 상한'), 1, `${rel}: 상한 줄 문구가 1건이 아니다 (국면당 1회)`)
  }

  // ⓓ GUI 전략 탭 용어 동형 (후보 AE §6.3) — 대상은 이 파일 **한 개**다.
  //    ⛔ `gui/main/strategyFile.ts` 를 넣지 마라(§8 비범위 · `최대 종목 수` 가 살아 있어 ⓓ-1 이 즉시 빨개진다).
  //    ⛔ 맨 `최대` 2글자를 0-카운트로 재지 마라 — 흔한 낱말이라 헛빨강이 난다.
  const STRAT_VIEW = 'gui/renderer/src/components/StrategiesView.tsx'
  assert.ok(files.has(STRAT_VIEW), `${STRAT_VIEW} 이 추적 파일에 없다 — 경로가 바뀌었다`)
  {
    const flat = readFileSync(join(REPO_ROOT_PATH, STRAT_VIEW), 'utf8').replace(/\s+/g, ' ')
    // 옛 용어는 0건으로 잰다 — 산문이 늘어도 안 깨지고 옛 용어가 돌아올 때만 깨진다.
    assert.equal(count(flat, '최대 종목 수'), 0, `${STRAT_VIEW}: 옛 구 "최대 종목 수" 가 남아 있다 — 두 축을 같은 이름으로 부른다`)
    assert.equal(count(flat, 'summaryLabel}>최대<'), 0, `${STRAT_VIEW}: 요약 칩 라벨이 "최대" 로 남아 있다 — 전략 정원을 국면 상한처럼 말한다`)
    assert.equal(count(flat, '국면 상한'), 0, `${STRAT_VIEW}: 옛 라벨 "국면 상한" 이 남아 있다`)
    // 칩 라벨은 소스 2벌(코어 카드 + 전략 목록) — 한쪽만 고친 상태를 차단한다.
    assert.equal(count(flat, 'summaryLabel}>정원<'), 2, `${STRAT_VIEW}: 요약 칩 라벨 "정원" 이 2건이 아니다 — 2벌 중 한쪽만 고쳤다`)
    // 신규 용어는 "정확히 1건" 이 구조적으로 보장되는 지점에서만 센다(라벨 지우기 우회 차단).
    assert.equal(count(flat, '국면 동시보유 상한(종목 수)'), 1, `${STRAT_VIEW}: 매핑 카드 필드 라벨이 1건이 아니다`)
    assert.equal(
      count(flat, '국면 동시보유 상한은 0 이상 정수여야 합니다'),
      1,
      `${STRAT_VIEW}: 검증 에러 문장이 1건이 아니다`,
    )
    assert.equal(count(flat, "'전략 정원(종목 수)'"), 1, `${STRAT_VIEW}: 편집 폼 입력 라벨이 1건이 아니다`)
  }
})

check('G-D46 ★★ 픽스처 정리 완료 — 리포에 옛 키가 남지 않았다 (ORB 범위 게이트 포함)', () => {
  // ⚠️ **추적 파일만 본다.** `gui/release/`·`gui/dist/` 는 gitignore 된 빌드 산출물이라
  //    포함하면 게이트가 빌드 캐시 유무에 따라 흔들린다.
  const tracked = spawnSync('git', ['ls-files', 'scripts', 'engine', 'gui', 'supabase', 'frontend'], {
    cwd: REPO_ROOT_PATH,
    encoding: 'utf8',
  })
  assert.equal(tracked.status, 0, `git ls-files 실패: ${tracked.stderr}`)
  const files = tracked.stdout.split('\n').map((f) => f.trim()).filter(Boolean)
  assert.ok(files.length > 50, `추적 파일이 ${files.length}건 — grep 범위가 비었다`)

  // 예외는 **파일 단위 면제가 아니라 "정확히 N건"** 이다 (11회차 Q4 · 리뷰 권고).
  // ⛔ `<=` 로 바꾸지 마라 — 추가도 삭제도 사람이 한 번 보게 하는 것이 이 게이트의 목적이다.
  // ⛔ 줄 범위·마커로 좁히지 마라 — 픽스처를 옮길 때마다 낡는다.
  //   · 0006 — 옛 3종을 심은 이력 SQL. `0018` 3절이 그 행을 지운다(§12 G-D46 원문 제외 대상).
  //   · 0018 — 3절 DELETE 가 지울 대상을 이름으로 적어야 한다(같은 제외 대상).
  //   · seed-strategies.mjs — 규칙 11·12 의 **리터럴 3키 목록**(§9.2.1). 술어로 바꾸면
  //     사용자 정의 전략이 지워지므로 이 3건은 **있어야 한다**.
  //   · test-gate.mjs — 이 게이트 자신. 금지 문자열을 적지 않으면 검사할 수 없다.
  const ALLOWED = new Map([
    ['supabase/migrations/0006_strategies_and_settings.sql', 12],
    ['supabase/migrations/0018_daily_strategies.sql', 3],
    ['scripts/seed-strategies.mjs', 3],
    ['scripts/test-gate.mjs', 40],
  ])
  const BANNED = [...S6_REMOVED_KEYS, 'orb-opening-range']
  const countIn = (body) =>
    BANNED.reduce((n, k) => n + body.split(k).length - 1, 0)
  const hits = []
  for (const f of files) {
    let body
    try {
      body = readFileSync(join(REPO_ROOT_PATH, f), 'utf8')
    } catch {
      continue // 바이너리·심볼릭 링크
    }
    const n = countIn(body)
    const allowed = ALLOWED.get(f) ?? 0
    if (n !== allowed) {
      hits.push(`${f} → ${n}건 (기대 ${allowed}건 · G-D46)`)
    }
  }
  assert.deepEqual(
    hits,
    [],
    `옛 전략 키 매치 수가 기대와 다르다 — 늘었으면 되살린 것이고, 줄었으면 ALLOWED 를 함께 고쳐라:\n  ${hits.join('\n  ')}`,
  )

  // 허용 목록의 0018 도 **DELETE 문에서만** 옛 키를 쓴다 — 그 앞에 나오면 되살리는 경로다.
  const i0018Del = M0018.search(/delete from public\.strategies/i)
  const before = M0018.slice(0, i0018Del)
  for (const k of S6_REMOVED_KEYS) {
    assert.ok(!before.includes(k), `0018 이 DELETE 앞에서 ${k} 를 쓴다 (되살리는 경로다)`)
  }
  assert.ok(!M0018.includes('orb-opening-range'), 'ORB 는 어디에도 만들지 않는다 (§4.3)')
})

check('G-D47 ★★ core-monthly-factor 생존 — 없으면 코어 편성이 전부 exit 1 (Z-2 회귀)', () => {
  // ⓐ 시딩 상수 · ⓑ 마이그레이션 시딩(0017) 양쪽에 있다.
  assert.ok(SEED_STRATEGIES['core-monthly-factor'], '시딩 상수에서 사라졌다')
  const m0017 = readFileSync(
    join(REPO_ROOT_PATH, 'supabase', 'migrations', '0017_multi_strategy_settings.sql'),
    'utf8',
  )
  assert.ok(m0017.includes('core-monthly-factor'), '0017 시딩에서 사라졌다')
  // ⓒ 0018 3절이 지우지 않는다 (G-D42 가 같은 것을 다른 각도로 본다)
  const delStmt = M0018.slice(M0018.search(/delete from public\.strategies/i))
  assert.ok(!delStmt.includes('core-monthly-factor'), '0018 DELETE 가 코어를 지운다')
  // ⓓ 신규 설치 파일에도 실린다 — 상수만 보면 파생 경로를 못 잡는다.
  const r = runSeed({})
  assert.equal(r.code, 0, r.out)
  assert.ok(JSON.parse(r.strategiesRaw).strategies['core-monthly-factor'], '신규 설치에 코어가 없다')
  // ⓑ ⭐ **규칙 11 을 태운 뒤에도 살아남는다** (11회차). 삭제 목록에 코어를 넣거나 술어로
  //    구현하면 여기서 사라지고, 그러면 `apply-plan` §8.2 FK 로 코어 편성이 전부 exit 1 이다.
  const legacy = runSeed({
    'strategies.json': {
      updatedAt: '2026-08-18T00:57:26.421Z',
      strategies: {
        'default-uptrend': { strategy_key: 'default-uptrend', max_positions: 5, allowed_regimes: ['UPTREND'] },
        'core-monthly-factor': SEED_STRATEGIES['core-monthly-factor'],
      },
    },
  })
  assert.equal(legacy.code, 0, legacy.out)
  const after = JSON.parse(legacy.strategiesRaw).strategies
  assert.ok(after['core-monthly-factor'], '규칙 11 이 코어까지 지웠다 (Z-2 회귀)')
  assert.equal(after['default-uptrend'], undefined, '규칙 11 이 돌지 않았다')
  // ⓔ ⑤ 가 코어에 진입 규칙을 붙이지 않았다 — 팩터로 뽑힌 종목이라 ⑤ 조건을 만족할 이유가 없다.
  assert.equal(strategyRules['core-monthly-factor'], undefined, '코어에 ⑤ 진입 규칙이 생겼다')
})

check('G-D63 ★★ 터틀 maxPrice 컷 관측 로그 — 침묵 감지 (제어 흐름은 불변)', () => {
  const cand = (over = {}) => ({
    ticker: '005930',
    entry: { mode: 'BREAKOUT', maxPrice: 101_000, triggerPrice: 100_000, ...over },
  })
  const body =
    `const C = ${JSON.stringify(cand())}\n` +
    // ⓐ BREAKOUT · 상한 초과 → 로그 1건. 같은 종목 10틱을 돌려도 여전히 1건(logTriggerOnce).
    'for (let i = 0; i < 10; i++) m.noteAboveMax(C, 103000)\n' +
    // ⓑ LIMIT_ON_DIP 은 상한 위에서 도는 것이 정상 상태다 → 0건
    `m.noteAboveMax(${JSON.stringify(cand({ mode: 'LIMIT_ON_DIP' }))}, 103000)\n` +
    // ⓒ 상한 이하 → 0건 (경계값 포함: 같으면 초과가 아니다)
    `m.noteAboveMax(${JSON.stringify({ ...cand(), ticker: '000660' })}, 101000)\n` +
    // ⓓ maxPrice 부재 계획 → 0건 · 예외 없음
    `m.noteAboveMax(${JSON.stringify({ ticker: '035420', entry: { mode: 'BREAKOUT' } })}, 103000)\n` +
    `m.noteAboveMax(${JSON.stringify({ ticker: '051910' })}, 103000)\n` +
    'out.push("done")'
  const r = runShim({}, body)
  assert.equal(r.code, 0, `noteAboveMax 가 던졌다: ${r.out}`)
  assert.deepEqual(r.results, ['done'])
  const hits = r.out.match(/above-max/g) ?? []
  // ⚠️ 모드 조건이 없는 구현은 ⓑ 에서 2건이 되어 실패한다 — 눌림목 후보 전원이 매일 찍으면
  //    로그가 마비되고, 그 피로가 진짜 신호를 덮는다(§8.3 규칙 5).
  assert.equal(hits.length, 1, `above-max 로그가 ${hits.length}건이다 (기대 1건)`)
  assert.match(r.out, /005930[^\n]*진입 상한 초과/)
  assert.ok(!/000660/.test(r.out), '상한 이하인데 로그가 났다')
  assert.ok(!/035420|051910/.test(r.out), 'maxPrice 부재인데 로그가 났다')

  // ⓔ **제어 흐름 불변** — 로그가 나간 뒤에도 evaluateEntry 가 호출된다.
  //    컷의 소유자는 risk.mjs 하나다. 제어를 이중화하면 판정이 두 곳으로 갈린다.
  const dsrc = readFileSync(join(REPO_ROOT_PATH, 'engine', 'daemon.mjs'), 'utf8')
  const iCall = dsrc.indexOf('noteAboveMax(cc, q.price)')
  assert.ok(iCall > 0, 'daemon 관심 루프에 noteAboveMax 호출이 없다 — 순수 함수만 있고 배선이 없다')
  const iEval = dsrc.indexOf('evaluateEntry(cc,', iCall)
  assert.ok(iEval > iCall, 'noteAboveMax 뒤에 evaluateEntry 호출이 없다')
  const between = dsrc.slice(iCall, iEval)
  assert.ok(
    !/\b(continue|return)\b/.test(between),
    `noteAboveMax 와 evaluateEntry 사이에 제어 이탈이 있다: ${between}`,
  )
  // ⓕ **컷 판정의 소유자는 `risk.mjs` 하나다** (⑤ 전 세션 규약).
  //    ⚠️ **`git diff HEAD` 로 재지 마라** — 커밋 직후부터 항상 빈 문자열이라 영구 초록이고,
  //       고정 커밋 기준도 정당한 `risk.mjs` 변경이 오면 낡는다(11회차 Q4 판정).
  //       관측 코드가 `risk.mjs` 로 새지 않았는지를 **소스로** 잰다.
  const rsrc = readFileSync(join(REPO_ROOT_PATH, 'engine', 'risk.mjs'), 'utf8')
  assert.ok(!rsrc.includes('above-max'), 'risk.mjs 에 관측 토큰이 새어 들어갔다')
  assert.ok(!rsrc.includes('logTriggerOnce'), 'risk.mjs 가 관측 로거를 쓴다 — 소유가 갈렸다')
  assert.ok(!rsrc.includes('noteAboveMax'), 'risk.mjs 가 관측 함수를 부른다 — 제어가 이중화됐다')
  // 컷 자체는 여전히 risk.mjs 에 있다 — 관측을 넣으면서 판정을 옮기지 않았는지.
  // ⚠️ `/maxPrice/` 로 재지 마라 — 같은 파일의 **주석**에도 걸려 공허해진다(리뷰 2바퀴 권고).
  //    실제 컷 문장을 앵커로 잡는다.
  assert.match(
    rsrc,
    /Number\.isFinite\(entry\.maxPrice\)\s*&&\s*price\s*>\s*entry\.maxPrice/,
    'risk.mjs 에서 maxPrice 컷 문장이 사라졌다 — 판정이 daemon 으로 옮겨졌다',
  )
})
// ---------------------------------------------------------------------------
// 후보 E-7 — 선발 유동성 표기 (G-E7a~G-E7c)
// 2026-08-26 발견: MIN_DAILY_TRADE_VALUE_KRW 가 선언·출력만 되고 어떤 판정에도 쓰이지
// 않았다. E-7 은 필터를 만들지 않고 거짓 표기를 지웠다(단위·08:30 시간 의미 미실측).
// 아래 3건은 전부 동기라 await 이 필요 없다.
// ---------------------------------------------------------------------------
console.log('\n후보 E-7 — 선발 유동성 표기 (G-E7a~G-E7c)')

check('G-E7a ★ 선언된 MIN_/MAX_ 임계는 전부 판정처가 있고 filters 는 판정하는 것만 광고한다', () => {
  const src = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'screen-candidates.mjs'), 'utf8')
  // ⚠️ 구분자는 **진짜 줄바꿈**이다. 이스케이프된 문자열을 쓰면 indexOf 가 -1 이라
  //    검사 대상이 파일 전체가 되고 단언이 초록인 채로 죽는다(Z-1 이 값을 치른 유형).
  const NL = String.fromCharCode(10)
  const iF = src.indexOf(NL + '    filters: {')
  assert.notEqual(iF, -1, 'filters 블록을 못 찾았다 — 게이트가 죽었다')
  const iEnd = src.indexOf(NL + '    },', iF)
  assert.notEqual(iEnd, -1, 'filters 블록의 끝을 못 찾았다 — 게이트가 죽었다')
  const filtersBlock = src.slice(iF, iEnd)

  // 선언 수집. 정규식이 죽으면 빈 배열로 조용히 통과하므로 표본 크기를 먼저 확정한다.
  const declared = [...src.matchAll(/^const\s+((?:MIN|MAX)_[A-Z0-9_]+)\s*=/gm)].map((m) => m[1])
  assert.ok(
    declared.length >= 2,
    '임계 상수 선언을 2건 미만 수집했다 — 정규식이 죽었다: ' + JSON.stringify(declared),
  )

  // 판정처 후보 텍스트 = 소스에서 **선언 줄 전체**와 filters 리터럴을 뺀 나머지.
  const rest = src
    .split(NL)
    .filter((line) => !/^const\s+(?:MIN|MAX)_[A-Z0-9_]+\s*=/.test(line))
    .join(NL)
    .replace(filtersBlock, '')

  // ⓐ 선언된 임계는 전부 어딘가에서 판정에 쓰인다.
  const orphans = declared.filter((n) => !rest.includes(n))
  assert.deepEqual(
    orphans,
    [],
    orphans.map((n) => n + ' 는 선언만 있고 판정에 쓰이지 않는다').join(' · '),
  )

  // ⓑ filters 의 각 항목은 "<키>: <식별자>," 꼴이고 그 식별자가 declared 에 있어야 한다.
  const items = [...filtersBlock.matchAll(/^\s{6}([A-Za-z][A-Za-z0-9]*):\s*([A-Za-z_][A-Za-z0-9_]*),/gm)]
  assert.ok(items.length >= 1, 'filters 항목을 1건도 수집하지 못했다 — 게이트가 죽었다')
  for (const [, key, ident] of items) {
    assert.ok(
      declared.includes(ident),
      'filters.' + key + ' 가 참조하는 ' + ident + ' 는 선언된 임계가 아니다',
    )
  }
  // ⛔ 리터럴 값 금지 — 위 정규식에 안 걸리는 항목이 남아 있으면 실패시킨다.
  //    (filtersBlock 의 첫 두 줄은 빈 줄과 filters 여는 줄이라 항목이 아니다.)
  const itemLines = filtersBlock.split(NL).slice(2).filter((l) => l.includes(':'))
  assert.equal(
    itemLines.length,
    items.length,
    'filters 에 식별자 참조가 아닌 항목이 있다(리터럴 금지): ' + JSON.stringify(itemLines),
  )
})

check('G-E7b ★★ filterByRegime 은 tradeValueRaw 5벌에 불변 (값 단언 · 대조군 포함)', () => {
  const base = { ticker: '005930', priceVsMA5Pct: 1.5, priceVsMA20Pct: 2.0, change5DPct: 3.0 }
  const regimes = ['UPTREND', 'SIDEWAYS', 'CORRECTION', 'DOWNTREND']

  // 🚨 살아 있음 증명(대조군) 먼저 — 픽스처가 실제로 후보를 통과시킨다는 것을 확정한다.
  //    이게 없으면 "어차피 전부 0건이라 항상 같다" 로 초록인 채 죽는다.
  for (const regime of ['UPTREND', 'SIDEWAYS', 'CORRECTION']) {
    assert.equal(
      SCREEN.filterByRegime([{ ...base }], regime).length,
      1,
      regime + ': 기준 행이 통과하지 않는다 — 대조군이 죽어 불변 단언이 공허해진다',
    )
    assert.equal(
      SCREEN.filterByRegime([{ ...base, priceVsMA20Pct: null }], regime).length,
      0,
      regime + ': priceVsMA20Pct=null 이 걸러지지 않는다 — 필터가 아무것도 안 한다',
    )
  }

  // 불변: tradeValueRaw 를 어떻게 바꿔도 통과 건수가 같다.
  for (const regime of regimes) {
    const expected = SCREEN.filterByRegime([{ ...base }], regime).length
    for (const trade of [undefined, null, 0, 1, 9.9e12]) {
      assert.equal(
        SCREEN.filterByRegime([{ ...base, tradeValueRaw: trade }], regime).length,
        expected,
        regime + ': tradeValueRaw=' + String(trade) + ' 에서 통과 건수가 달라졌다 — 유동성 컷이 들어왔다',
      )
    }
  }
})

check('G-E7c ★ scoreForRegime 은 유동성에 단조증가하고 단위 변환에 정렬이 불변', () => {
  const scored = ['UPTREND', 'SIDEWAYS', 'CORRECTION']

  // 단조성 — log10 항이 지워지지 않았는지(상수 제거가 살아 있는 사용처를 함께 지우는 사고).
  const a = { ticker: 'A', tradeValueRaw: 1e9, change5DPct: 2.0, priceVsMA20Pct: 1.0 }
  const b = { ...a, ticker: 'B', tradeValueRaw: 1e10 }
  for (const regime of scored) {
    assert.ok(
      SCREEN.scoreForRegime(b, regime) > SCREEN.scoreForRegime(a, regime),
      regime + ': tradeValueRaw 가 10배인데 점수가 크지 않다 — log10 가중치가 사라졌다',
    )
  }

  // 단위 불변 — 모든 행에 같은 배율을 곱하면 log10 항은 상수 이동이라 정렬이 그대로다.
  // ⚠️ 픽스처는 실측 자릿수(1e8~1e12)만 쓴다. trade 가 작으면 log10(x+1) 의 +1 항이
  //    지배해 상수 이동이 성립하지 않는다 — 결함이 아니라 log10(x+1) 의 성질이다.
  const rows = [
    { ticker: 'AAA', tradeValueRaw: 3e11, change5DPct: 1.0, priceVsMA20Pct: 2.0 },
    { ticker: 'BBB', tradeValueRaw: 8e9, change5DPct: 4.0, priceVsMA20Pct: 0.5 },
    { ticker: 'CCC', tradeValueRaw: 5e10, change5DPct: 2.5, priceVsMA20Pct: 1.2 },
  ]
  const order = (rs, regime) =>
    [...rs].sort((x, y) => SCREEN.scoreForRegime(y, regime) - SCREEN.scoreForRegime(x, regime)).map((r) => r.ticker)
  const scaled = rows.map((r) => ({ ...r, tradeValueRaw: r.tradeValueRaw * 1e-6 }))
  for (const regime of scored) {
    assert.deepEqual(
      order(scaled, regime),
      order(rows, regime),
      regime + ': 단위를 백만 분의 1 로 바꾸자 정렬이 달라졌다 — log10 가중치가 상수 이동이 아니다',
    )
  }
})

// ===========================================================================
// E-6 — 3층 주문 가드 2건 (미수 동결 · 매도 수량)
//   WORK-2026-09-14-e6-order-guards.md §9
//
// 규약: **소스 grep 과 값 단언을 함께 둔다.** 값 단언만으로는 호출부 배선을 못 잡고,
// grep 만으로는 판정이 실제로 그 값을 내는지 못 잡는다.
// ===========================================================================

console.log('\nE-6 주문 가드 (미수 동결 · 매도 수량)')

/**
 * 함수 본문만 잘라낸다. 구분자는 **진짜 줄바꿈**이다 — 이스케이프하면 indexOf 가 -1 이라
 * 검사 대상이 파일 전체가 되고 **단언이 초록인 채로 죽는다**(Z-1 에서 이 유형 3건).
 */
const sliceFnBody = (src, header) => {
  const start = src.indexOf(header)
  assert.ok(start >= 0, `함수를 찾지 못했다: ${header}`)
  const end = src.indexOf('\n}\n', start)
  assert.ok(end > start, `함수 끝(줄 첫 칸의 닫는 중괄호)을 찾지 못했다: ${header}`)
  return src.slice(start, end)
}

const EXECUTOR_SRC_PATH = join(REPO_ROOT_PATH, 'engine', 'executor.mjs')

check('G-E6a ★★ classifyCashBlock — 음수는 MARGIN_DEBT, 부족은 INSUFFICIENT_CASH (판정 순서)', () => {
  // 음수는 언제나 needed 미만이다. 순서가 뒤집히면 MARGIN_DEBT 에 **영원히 도달하지 않는다**.
  assert.equal(classifyCashBlock(-1, 1000), 'MARGIN_DEBT', '음수 현금이 미수로 판정되지 않았다')
  assert.equal(classifyCashBlock(-1, 1), 'MARGIN_DEBT', 'needed 가 작아도 음수는 미수다')
  assert.equal(classifyCashBlock(0, 1000), 'INSUFFICIENT_CASH')
  assert.equal(classifyCashBlock(999, 1000), 'INSUFFICIENT_CASH')
  assert.equal(classifyCashBlock(1000, 1000), null, '정확히 같으면 통과해야 한다')
  assert.equal(classifyCashBlock(1001, 1000), null)
})

check('G-E6b ★★ cashGate 는 그 판정만 쓴다 — 리터럴 비교가 두 벌로 남지 않는다', () => {
  const src = readFileSync(EXECUTOR_SRC_PATH, 'utf8')
  const body = sliceFnBody(src, 'async function cashGate(signal) {')
  assert.ok(body.includes('classifyCashBlock('), 'cashGate 가 classifyCashBlock 을 부르지 않는다')
  assert.equal(
    body.split('orderableCash < needed').length - 1,
    0,
    'cashGate 에 orderableCash < needed 리터럴 비교가 남아 있다 — 판정이 두 벌이면 한쪽만 고치는 날이 온다',
  )
})

check('G-E6c ★★ daemon 이 MARGIN_DEBT 에서 신규 진입을 동결한다 (INSUFFICIENT_CASH 보다 앞)', () => {
  const src = readFileSync(DAEMON_SRC, 'utf8')
  const body = sliceFnBody(src, 'function handleEntrySkip(candidate, result) {')
  const margin = body.indexOf("result.reason === 'MARGIN_DEBT'")
  const insufficient = body.indexOf("result.reason === 'INSUFFICIENT_CASH'")
  assert.ok(margin >= 0, 'handleEntrySkip 에 MARGIN_DEBT 분기가 없다')
  assert.ok(insufficient >= 0, 'INSUFFICIENT_CASH 분기가 사라졌다')
  assert.ok(margin < insufficient, 'MARGIN_DEBT 분기가 INSUFFICIENT_CASH 뒤에 있다')
  const block = body.slice(margin, insufficient)
  assert.ok(block.includes('entryFrozen = true'), 'MARGIN_DEBT 인데 신규 진입을 동결하지 않는다')
  assert.ok(
    block.includes('cashCheckFailStreak = 0'),
    '조회는 성공했는데 실패 스트릭을 리셋하지 않는다 — 두 사건이 섞인다',
  )
})

check('G-E6d ★★ 미수 알림은 하루 1건 · 문구가 "신규 매수" 를 명시한다', () => {
  const src = readFileSync(DAEMON_SRC, 'utf8')
  const body = sliceFnBody(src, 'function handleEntrySkip(candidate, result) {')
  const margin = body.indexOf("result.reason === 'MARGIN_DEBT'")
  const insufficient = body.indexOf("result.reason === 'INSUFFICIENT_CASH'")
  assert.ok(margin >= 0 && margin < insufficient, 'MARGIN_DEBT 분기를 찾지 못했다')
  const block = body.slice(margin, insufficient)
  assert.match(
    block,
    /if \(!entryFrozen\)[\s\S]*?notifySafe\(/,
    '미수 알림이 !entryFrozen 가드 밖에 있다 — 60초마다 반복 발송된다',
  )
  // ★ **알림 본문만 잰다.** 블록 전체를 재면 log 줄 하나로 "신규 매수" 가 충족되고(대리 지표),
  //   금지 문구 쪽은 주석까지 걸린다 — 둘 다 성질이 아니라 텍스트를 재는 것이다.
  const msgStart = block.indexOf('notifySafe(')
  const message = block
    .slice(msgStart)
    .split('\n')
    .filter((l) => !l.trim().startsWith('//'))
    .join('\n')
  assert.ok(message.includes('신규 매수'), '알림 본문이 "신규 매수" 를 명시하지 않는다')
  assert.ok(
    !message.includes('매매 중단'),
    '"매매 중단" 으로 쓰면 손절까지 멈춘 것으로 오독된다 — 동결 대상은 신규 매수뿐이다',
  )
})

check('G-E6e ★★ sellQtyGate — 모르면 통과 · 0 이면 차단 · 적으면 하향', () => {
  // 손상값을 0 으로 세탁하면(Number(v) || 0 함정) 손절이 전멸한다.
  assert.equal(sellQtyGate(10, null), 10, 'null(미지)에서 매도가 막혔다')
  assert.equal(sellQtyGate(10, undefined), 10)
  assert.equal(sellQtyGate(10, NaN), 10)
  assert.equal(sellQtyGate(10, '4'), 10, '문자열은 미지다 — 숫자로 세탁하면 안 된다')
  assert.equal(sellQtyGate(10, -1), 10)
  assert.equal(sellQtyGate(10, 1.5), 10)
  assert.equal(sellQtyGate(10, 10), 10)
  assert.equal(sellQtyGate(10, 25), 10, '원장이 더 크면 요청 수량 그대로다 — 매도를 늘리지 않는다')
  assert.equal(sellQtyGate(10, 4), 4, '하향이 아니라 전량 거부면 팔 수 있던 수량까지 못 판다')
  assert.equal(sellQtyGate(10, 0), null)
})

await check('G-E6f ★★ 하향이 주문·trade·pending 전부에 관통한다 · 차단은 trades.jsonl 을 남기지 않는다', () => {
  // pending.qty 가 원래 수량으로 남으면 applyPendingFill 의 ordered 가 틀려 전량 체결이
  // 부분체결로 오판정되고, pending 영구화로 **그 종목 손절이 180초 상한까지 멈춘다.**
  // executor 는 DATA_ROOT 를 모듈 로드 시점에 굳히므로 자식 프로세스로 돌린다.
  const executorUrl = pathToFileURL(EXECUTOR_SRC_PATH).href
  const dataRoot = mkdtempSync(join(tmpdir(), 'e6-sellgate-'))
  mkdirSync(join(dataRoot, 'state'), { recursive: true })
  try {
    const script =
      "const fs = require('node:fs'), path = require('node:path');" +
      "const f = path.join(process.env.STOCK_ROOT, 'state', 'trades.jsonl');" +
      "const lines = () => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\\n').filter(Boolean).length : 0);" +
      `import(${JSON.stringify(executorUrl)}).then(async (m) => {` +
      "const sig = { ticker: '005930', side: 'sell', qty: 10, price: 70000, market: false, reason: 'STOP_LOSS' };" +
      'const clamped = await m.executeSignal(sig, { dryRun: true, heldQty: 4 });' +
      'const afterClamp = lines();' +
      'const blocked = await m.executeSignal(sig, { dryRun: true, heldQty: 0 });' +
      "console.log('E6F ' + JSON.stringify({" +
      ' pendingQty: clamped.pending && clamped.pending.qty,' +
      ' tradeQty: clamped.trade && clamped.trade.qty,' +
      ' clampedFrom: clamped.clampedFrom,' +
      ' skipped: !!blocked.skipped, reason: blocked.reason,' +
      ' afterClamp, afterBlock: lines() }));' +
      'process.exit(0)' +
      '})'
    const r = spawnSync(process.execPath, ['-e', script], {
      env: { ...process.env, STOCK_ROOT: dataRoot },
      encoding: 'utf8',
      timeout: 30_000,
    })
    const line = `${r.stdout ?? ''}`.split(/\r?\n/).find((l) => l.startsWith('E6F '))
    assert.ok(line, `결과 줄이 없다 (stdout: ${r.stdout} / stderr: ${r.stderr})`)
    const v = JSON.parse(line.slice('E6F '.length))
    assert.equal(v.clampedFrom, 10, '하향 전 수량(clampedFrom)이 실리지 않았다 — 호출부가 알림을 못 낸다')
    assert.equal(v.pendingQty, 4, 'pending.qty 가 하향되지 않았다 — applyPendingFill 의 ordered 가 틀어진다')
    assert.equal(v.tradeQty, 4, 'trades.jsonl 의 qty 가 실제 전송 수량과 다르다')
    assert.equal(v.afterClamp, 1, '하향 전송이 trades.jsonl 에 1건 남지 않았다')
    assert.ok(v.skipped, 'heldQty 0 인데 매도가 전송됐다')
    assert.equal(v.reason, 'NO_SELLABLE_QTY', `차단 사유가 다르다: ${v.reason}`)
    assert.equal(
      v.afterBlock,
      v.afterClamp,
      '차단인데 trades.jsonl 이 늘었다 — cashGate 와 같은 규약이어야 한다',
    )
  } finally {
    rmSync(dataRoot, { recursive: true, force: true })
  }
})

check('G-E6g ★★ 두 가드가 서로의 축을 침범하지 않는다 · heldQty 기본값이 null', () => {
  const src = readFileSync(EXECUTOR_SRC_PATH, 'utf8')
  const body = sliceFnBody(src, 'export async function executeSignal(signal, {')
  assert.match(
    body.slice(0, body.indexOf(')')),
    /heldQty = null/,
    'heldQty 기본값이 null 이 아니다 — 0 이면 인자를 빠뜨린 호출부 하나가 그날 매도를 전멸시킨다',
  )
  // 각 게이트 호출 앞의 가장 가까운 side 분기를 본다.
  const sideOf = (idx) => {
    const before = body.slice(0, idx)
    return before.lastIndexOf("signal.side === 'buy'") > before.lastIndexOf("signal.side === 'sell'")
      ? 'buy'
      : 'sell'
  }
  const cashIdx = body.indexOf('cashGate(')
  const sellIdx = body.indexOf('sellQtyGate(')
  assert.ok(cashIdx > 0, 'executeSignal 이 cashGate 를 부르지 않는다')
  assert.ok(sellIdx > 0, 'executeSignal 이 sellQtyGate 를 부르지 않는다')
  // ★ **분기 자체의 존재를 따로 단언한다.** sideOf 는 두 마커가 모두 없으면(둘 다 -1 →
  //   -1 > -1 이 false) 'sell' 을 돌려준다 — 그 상태면 게이트를 **최상단 무조건 호출**로
  //   옮겨 매수에까지 클램프가 걸려도 초록이다.
  assert.ok(
    body.lastIndexOf("signal.side === 'buy'", cashIdx) >= 0,
    "cashGate 앞에 signal.side === 'buy' 분기가 없다 — 매도가 현금 조회에 묶인다",
  )
  assert.ok(
    body.lastIndexOf("signal.side === 'sell'", sellIdx) >= 0,
    "sellQtyGate 앞에 signal.side === 'sell' 분기가 없다 — 매수 수량까지 클램프된다",
  )
  assert.equal(sideOf(cashIdx), 'buy', 'cashGate 가 매수 분기 밖에서 불린다 — 손절이 현금 조회에 묶인다')
  assert.equal(sideOf(sellIdx), 'sell', 'sellQtyGate 가 매도 분기 밖에서 불린다')
})

check('G-E6h ★★ daemon 배선 5축 (원장 초기화 · 전달 · 진입 경로 불변 · 체결 · 만료)', () => {
  const src = readFileSync(DAEMON_SRC, 'utf8')
  // ① 매도 경로가 원장을 넘긴다
  const sellBody = sliceFnBody(src, 'async function executeSellSignal(sig, positionsData, ctx) {')
  assert.match(
    sellBody,
    /executeSignal\(sig, \{ dryRun: DRY_RUN, heldQty:/,
    '매도가 heldQty 를 넘기지 않는다',
  )
  // ② 진입(매수) 경로에는 heldQty 가 없다 — 매수는 이 가드의 축이 아니다
  //    (후보 BO 가 baseQty 만 더했다 · 호출부는 매수 1 + 매도 1 = 2건)
  assert.equal(
    (src.match(/executeSignal\(sig, \{\n\s+dryRun: DRY_RUN,\n\s+baseQty: [^\n]*\n\s+\}\)/g) ?? []).length,
    1,
    '진입 경로 호출이 1건이 아니다 — 매수에 heldQty 가 붙었거나 baseQty 가 빠졌다',
  )
  assert.equal((src.match(/executeSignal\(sig, /g) ?? []).length, 2, 'executeSignal 호출부가 2건(매수·매도)이 아니다')
  // ③ 잔고 조회 성공 경로에서만 원장을 만든다 (드라이런·실패는 null 유지)
  const reconcileBody = sliceFnBody(src, 'async function reconcileWithBroker(filePositions) {')
  assert.match(reconcileBody, /initHeldQty\(/, '잔고 대조가 원장을 초기화하지 않는다')
  // ④ 미확정 매수 만료 → 미지로 되돌림
  assert.match(
    src,
    /for \(const u of r\.unconfirmedExpired[\s\S]{0,400}?forgetHeldQty\(/,
    '미확정 매수 만료가 원장 키를 지우지 않는다',
  )
  // ⑤ 확정 체결로만 증감
  assert.match(
    src,
    /for \(const f of r\.fills[\s\S]{0,200}?applyFillToHeldQty\(/,
    '확정 체결이 원장에 반영되지 않는다',
  )
})

check('G-E6i ★★ 원장 순수 함수 3종 — 키를 만들지 않고, 손상값은 미지로 되돌린다', () => {
  // 키가 숫자면 '005930' 의 앞 0 이 사라져 원장이 영영 매칭되지 않는다.
  const m = initHeldQty([
    { ticker: 5930, qty: 10 },
    { ticker: '000660', qty: 7 },
  ])
  assert.deepEqual([...m.keys()].sort(), ['000660', '5930'], '키가 문자열이 아니다')
  assert.equal(m.get('5930'), 10)
  // 손상값·0 이하는 키를 만들지 않는다 = 미지 = 무검사 통과
  const bad = initHeldQty([
    { ticker: 'A', qty: '10' },
    { ticker: 'B', qty: 0 },
    { ticker: 'C', qty: -1 },
  ])
  assert.equal(bad.size, 0, `손상·0 이하 수량이 원장에 들어갔다: ${[...bad.keys()]}`)
  // 티커가 없으면 String() 이 'undefined' 키를 만든다 — 규약은 "손상값은 키를 만들지 않는다" 다.
  const noTicker = initHeldQty([{ qty: 10 }, { ticker: null, qty: 5 }, { ticker: '', qty: 5 }])
  assert.equal(noTicker.size, 0, `티커 없는 행이 키를 만들었다: ${[...noTicker.keys()]}`)
  assert.equal(initHeldQty(null).size, 0)

  // 없는 키를 만들지 않는다 — 스냅샷에 없던 티커는 영원히 미지다(UNTRACKED 가능)
  const led = initHeldQty([{ ticker: '005930', qty: 10 }])
  applyFillToHeldQty(led, { ticker: '999999', side: 'buy', filledQty: 5 })
  assert.equal(led.has('999999'), false, '원장이 모르던 티커에 키를 만들었다 — 추정 상한으로 손절이 깎인다')
  applyFillToHeldQty(led, { ticker: '005930', side: 'buy', filledQty: 5 })
  assert.equal(led.get('005930'), 15)
  applyFillToHeldQty(led, { ticker: '005930', side: 'sell', filledQty: 4 })
  assert.equal(led.get('005930'), 11)
  applyFillToHeldQty(led, { ticker: '005930', side: 'sell', filledQty: 999 })
  assert.equal(led.get('005930'), 0, '하한 0 이 아니다')
  applyFillToHeldQty(led, { ticker: '005930', side: 'sell', filledQty: -1 })
  assert.equal(led.has('005930'), false, '손상 체결량인데 키가 남았다 — 모르게 됐으면 미지로 되돌린다')

  // null 원장(=전 종목 미지)에서 던지지 않는다
  assert.doesNotThrow(() => applyFillToHeldQty(null, { ticker: 'x', side: 'sell', filledQty: 1 }))
  assert.doesNotThrow(() => forgetHeldQty(null, 'x'))
  const f = initHeldQty([{ ticker: '005930', qty: 10 }])
  forgetHeldQty(f, '005930')
  assert.equal(f.has('005930'), false, 'forgetHeldQty 가 키를 지우지 않았다')
})


// ===========================================================================
// 후보 F — 무감시 포지션의 지속 시간 제한 (G-F1 ~ G-F6)
//   docs/WORK-2026-09-14-f-unarmed-position-ttl.md §8
//
// 잠그는 것: 무감시 새틀라이트에 익일 시초가 청산이 **예약되고 저장된다** · 코어에는 예약하지
// 않는다(팔면 그 달 재매수 불가) · 기존 `eodExit` 사유를 덮어쓰지 않는다 · 무장 포지션은
// 건드리지 않는다 · 사유가 소멸하면(손절선 확정) 집행하지 않는다 · 그 가드가 다른 사유로
// 새지 않는다(새면 LW 보유 상한 청산이 죽는다).
//
// ⚠️ **`--preview` 없이 돌린다.** 저장·exit 2 는 preview 에서 재현되지 않는다(preview 는 그 앞에서
//    exit 0 으로 나간다). 그래서 텔레그램 경로가 실제로 열린다 — spawn env 에 텔레그램 자격을 **빈 값**으로
//    주고(미설정 → 네트워크 0), 임시 루트에 `strategies.json` 을 함께 깔아
//    `loadStrategies()` 실패 알림까지 막는다.
// ===========================================================================

console.log('\n후보 F — 무감시 포지션 TTL (G-F1~G-F6)')

/** 무감시 픽스처 한 건. 손실 -1.43% 라 rollover 의 3번째 분기(익절만)에 떨어져 손절선이 비어 있는 채로 남는다. */
const fPos = (over = {}) => ({
  ticker: '005930',
  name: '삼성전자',
  market: 'KOSPI',
  qty: 10,
  avgPrice: 70_000,
  lastPrice: 69_000,
  holdingDays: 1,
  takeProfit: [{ price: 74_200, pct: 6, sellPctOfPosition: 100 }],
  ...over,
})

const runRolloverF = (positions) => {
  const root = mkdtempSync(join(tmpdir(), 'rollover-f-'))
  seedStrategiesFile(root)
  writeFileSync(
    join(root, 'state', 'regime.json'),
    JSON.stringify({ asOfDate: kstParts().isoDate, regime: 'UPTREND', params: upParams }),
  )
  writeFileSync(
    join(root, 'state', 'positions.dryrun.json'),
    JSON.stringify({ updatedAt: new Date().toISOString(), positions }),
  )
  try {
    const r = spawnSync(process.execPath, [join(REPO_ROOT_PATH, 'scripts', 'rollover-lines.mjs'), '--dry-run'], {
      env: {
        ...process.env,
        STOCK_ROOT: root,
        // ⚠️ 비preview 실행은 알림 경로가 열려 있다. 빈 값이면 isConfigured() 가 false 라 네트워크 0.
        TELEGRAM_BOT_TOKEN: '',
        TELEGRAM_CHAT_ID: '',
      },
      encoding: 'utf8',
      timeout: 30_000,
    })
    const saved = JSON.parse(readFileSync(join(root, 'state', 'positions.dryrun.json'), 'utf8'))
    return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`, saved: saved.positions }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

check('G-F1 무감시 새틀라이트에 UNARMED_STOPLOSS 가 심기고 저장된다 · exit 2', () => {
  const r = runRolloverF([fPos({ capitalBucket: 'satellite' })])
  // ★ 저장 파일이 정본이다 — stdout 만 보면 "찍기만 하고 저장 안 함" 회귀를 놓친다.
  assert.equal(r.saved.length, 1)
  assert.equal(
    r.saved[0].eodExit?.reason,
    'UNARMED_STOPLOSS',
    `예약이 저장되지 않았다: ${JSON.stringify(r.saved[0].eodExit)} / ${r.out}`,
  )
  assert.equal(r.saved[0].eodExit?.scheduledAt, 'NEXT_OPEN')
  // 손절선을 지어내지 않는다 — F 는 시간을 제한하는 스펙이지 손절선을 만드는 스펙이 아니다.
  assert.equal(isStopLossArmed(r.saved[0]), false, `F 가 손절선을 채웠다: ${JSON.stringify(r.saved[0].stopLoss)}`)
  // 예약 패스는 `rolled[i]` 를 **새 객체로 교체**한다. 그 교체가 `cleaned = rolled.map(...)` 의
  // `rolloverChanges` 제거보다 **뒤**로 가면 요약 전용 필드가 상태 파일에 굳는다(리뷰 권고 · 축 4).
  assert.equal(
    r.saved[0].rolloverChanges,
    undefined,
    `요약 전용 필드가 저장 파일에 샜다: ${JSON.stringify(r.saved[0].rolloverChanges)}`,
  )
  assert.equal(r.status, 2, `exit 2 여야 한다(저장됨 + 경보): ${r.status} / ${r.out}`)
})

check('G-F2 무감시 코어에는 예약하지 않는다 — 그래도 exit 2 로 경보한다', () => {
  const r = runRolloverF([fPos({ capitalBucket: 'core', strategy_key: 'core-monthly-factor' })])
  assert.equal(r.saved.length, 1)
  assert.equal(
    r.saved[0].eodExit,
    undefined,
    `코어에 청산이 예약됐다 — 팔면 그 달 재매수가 불가능하다: ${JSON.stringify(r.saved[0].eodExit)}`,
  )
  assert.equal(r.status, 2, `무감시 코어가 조용히 통과했다: ${r.status} / ${r.out}`)
})

check('G-F3 이미 있는 eodExit 사유를 덮어쓰지 않는다', () => {
  const r = runRolloverF([
    fPos({ capitalBucket: 'satellite', eodExit: { reason: 'STALE_POSITION', scheduledAt: 'NEXT_OPEN' } }),
  ])
  assert.equal(
    r.saved[0].eodExit?.reason,
    'STALE_POSITION',
    `사유가 바뀌었다 — 사후 감사가 어긋난다: ${JSON.stringify(r.saved[0].eodExit)}`,
  )
  // 이미 예약된 포지션은 새 예약도 잔여 무감시도 아니다 → 경보 없음.
  assert.equal(r.status, 0, `덮어쓰기가 일어나 예약 건수가 늘었다: ${r.status} / ${r.out}`)
})

check('G-F4 무장 포지션은 예약되지 않는다 · exit 0 (오탐 방지)', () => {
  const r = runRolloverF([fPos({ capitalBucket: 'satellite', stopLoss: { price: 67_000, pct: -4 } })])
  assert.equal(r.saved[0].eodExit, undefined, `무장 포지션이 청산 예약됐다: ${JSON.stringify(r.saved[0].eodExit)}`)
  assert.equal(r.saved[0].stopLoss?.price, 67_000, '무장 포지션의 손절선이 바뀌었다')
  assert.equal(r.status, 0, `정상인데 경보가 났다: ${r.status} / ${r.out}`)
})

check('G-F5 evaluateEodExit 사유 소멸 재검사 — 3방향 값 단언', () => {
  const base = { ticker: '005930', qty: 10, avgPrice: 70_000 }
  // ⓐ UNARMED_STOPLOSS + 손절선 확정 → 팔지 않는다(사용자의 교정 창이 가짜가 되면 안 된다)
  assert.equal(
    evaluateEodExit({ ...base, stopLoss: { price: 67_000, pct: -4 }, eodExit: { reason: 'UNARMED_STOPLOSS' } }),
    null,
    '손절선을 확정했는데 예약이 그대로 집행됐다',
  )
  // ⓑ UNARMED_STOPLOSS + 여전히 무감시 → 전량 시장가 청산
  const b = evaluateEodExit({ ...base, stopLoss: null, eodExit: { reason: 'UNARMED_STOPLOSS' } })
  assert.equal(b?.reason, REASON.EOD_LIQUIDATE, `매도 사유가 EOD_LIQUIDATE 가 아니다: ${JSON.stringify(b)}`)
  assert.equal(b?.side, 'sell')
  assert.equal(b?.qty, 10, '전량이 아니다')
  assert.equal(b?.market, true, '시장가가 아니다')
  // ⓒ 다른 사유 + 손절선 확정 → **그대로 집행된다**. 여기가 빨개지면 가드가 번진 것이고,
  //    그러면 "손절선이 있으니 보유 상한을 무시한다" 가 되어 LW 익일 시가 청산이 죽는다.
  const c = evaluateEodExit({ ...base, stopLoss: { price: 67_000, pct: -4 }, eodExit: { reason: 'STALE_POSITION' } })
  assert.equal(c?.reason, REASON.EOD_LIQUIDATE, `가드가 STALE_POSITION 으로 번졌다: ${JSON.stringify(c)}`)
  const d = evaluateEodExit({ ...base, stopLoss: { price: 67_000, pct: -4 }, eodExit: { reason: 'MAX_HOLDING_DAYS' } })
  assert.equal(d?.reason, REASON.EOD_LIQUIDATE, `가드가 MAX_HOLDING_DAYS 로 번졌다: ${JSON.stringify(d)}`)
})

check('G-F6 드리프트 — 라벨은 있고 REASON 에는 새 값이 없다 · 리터럴이 세 곳에 산다', () => {
  // ⓐ 라벨 값 단언. 모르는 값은 null 폴백이라 "라벨이 없어도 안전" 하지만, 사용자는 왜 팔렸는지 알아야 한다.
  const label = eodExitLabel('UNARMED_STOPLOSS')
  assert.equal(typeof label, 'string', `UNARMED_STOPLOSS 라벨이 없다: ${JSON.stringify(label)}`)
  assert.ok(label.length > 0)
  assert.equal(eodExitLabel('NOPE_UNKNOWN'), null, '모르는 사유의 폴백이 깨졌다')
  // ⓑ 후보 AB 조항 — `reason` 은 발동 메커니즘 축이고 trades.jsonl 의 소급 규약을 가른다.
  //    새로 생긴 문자열은 `eodExit.reason` 하위 사유이지 REASON 상수가 아니다.
  const strayed = Object.values(REASON).filter((v) => /UNARMED/i.test(String(v)))
  assert.deepEqual(strayed, [], `REASON 에 UNARMED 계열 값이 생겼다: ${strayed.join(',')}`)
  const reasonSrc = readFileSync(join(REPO_ROOT_PATH, 'engine', 'risk.mjs'), 'utf8')
  const reasonBlock = reasonSrc.slice(
    reasonSrc.indexOf('export const REASON'),
    reasonSrc.indexOf('export function evaluateEodExit'),
  )
  assert.ok(reasonBlock.length > 100, 'REASON 블록을 찾지 못했다 — 게이트가 빈 문자열을 재고 있다')
  assert.doesNotMatch(reasonBlock, /UNARMED/, 'REASON 상수 블록에 UNARMED 가 들어왔다')
  // ⓒ 세 축(심는 곳·판정하는 곳·라벨)이 같은 리터럴을 쓴다. 하나가 사라지면 예약이 조용히 무의미해진다.
  for (const [dir, file] of [
    ['scripts', 'rollover-lines.mjs'],
    ['engine', 'risk.mjs'],
    ['engine', 'daemon.mjs'],
  ]) {
    const src = readFileSync(join(REPO_ROOT_PATH, dir, file), 'utf8')
    assert.match(src, /'UNARMED_STOPLOSS'/, `${dir}/${file} 에 UNARMED_STOPLOSS 리터럴이 없다`)
  }
})

check('G-F7 순서 의존 — rollover 4분기가 먼저 무장시키면 예약하지 않는다', () => {
  // ★ **예약 패스의 위치가 규칙의 일부다.** `rollover()` 4분기 **뒤**여야 한다.
  //   앞·안쪽으로 옮기면 "그 분기가 손절선을 부여할 수 있었던" 포지션까지 청산 예약이 되어,
  //   살릴 수 있는 포지션을 익일 시가에 전량 시장가로 판다. G-F1~F6 은 전부 **손실** 픽스처라
  //   이 회귀를 **초록인 채로 통과시킨다** — 수익 픽스처가 있어야 잠긴다(리뷰 권고 · 축 1).
  const r = runRolloverF([fPos({ capitalBucket: 'satellite', lastPrice: 71_000 })])
  assert.equal(
    isStopLossArmed(r.saved[0]),
    true,
    `4분기가 손절선을 부여하지 못했다 — 픽스처 전제가 깨졌다: ${JSON.stringify(r.saved[0].stopLoss)} / ${r.out}`,
  )
  assert.equal(
    r.saved[0].eodExit,
    undefined,
    `무장 가능한 포지션에 청산이 예약됐다 — 예약 패스가 4분기보다 앞에 있다: ${JSON.stringify(r.saved[0].eodExit)}`,
  )
  assert.equal(r.status, 0, `정상 무장인데 경보가 났다: ${r.status} / ${r.out}`)
})

// ---------------------------------------------------------------------------
// 장후 정산 자동화 (후보 Y-5 · G-Y5a ~ G-Y5i)
// ---------------------------------------------------------------------------
// 잠그는 것: **창 판정**(정각이 아니라 15:50~22:00) · **데몬 공존 시 실행 0** ·
// **모드 추측 금지** · **하루 1회** · **`--force` 0건** · **드라이런 짝** · **직렬 실행** ·
// **결과 분류**(exit 2 = 성공 / exit 1 + 이미 재배치 = 실패 아님) · **드리프트**.
//
// ⓑ **실제 spawn 을 하지 않는다** — 단계 실행기를 주입한다. 실측 단계는 최대 35분이다.
// ⓒ **알림은 `_setTelegramNotifierForTest` 로 가로챈다** — 안 하면 게이트가 실제 알림을 쏜다.
console.log('\n장후 정산 자동화 (Y-5 · 창 / 데몬 공존 / 모드 짝 / 하루1회 / force0 / 직렬 / 분류)')

const guiPostmarketJs = join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'postmarket.js')
const guiPostmarketTs = join(REPO_ROOT_PATH, 'gui', 'main', 'postmarket.ts')
// ⓐ **산출물이 없으면 skip 이 아니라 FAIL 이다.** require 가 그대로 던져 게이트 전체가
//    비정상 종료한다 — 존재 확인 check 를 따로 두면 뒤 9건이 조용히 사라진다(skip 은 회귀를
//    잠그지 못한다). 빌드 명령: npm --prefix gui run build:main
const y5req = createRequire(import.meta.url)
const postmarketMod = y5req(guiPostmarketJs)
const y5daemonControl = y5req(guiDaemonControlJs)
const y5cal = { isTradingDay, kstParts }

/** KST 시각 고정 — 마커의 `date`(`new Date()` 기반)와 주입 시각이 갈리면 멱등 판정이 무의미해진다. */
const y5at = async (iso, fn) => {
  const now = new Date(iso)
  const origDate = Date
  globalThis.Date = class extends origDate {
    constructor(...args) { if (args.length === 0) super(now.getTime()); else super(...args) }
    static now() { return now.getTime() }
  }
  globalThis.Date.parse = origDate.parse
  globalThis.Date.UTC = origDate.UTC
  try {
    return await fn()
  } finally {
    globalThis.Date = origDate
  }
}

/** 단계 순서·겹침 판정용 단조 카운터. `Date.now()` 는 고정돼 있어 쓸 수 없다. */
let y5seq = 0

/**
 * 임시 데이터 루트. ⛔ 실 `state/` 를 건드리지 않는다.
 * @param heartbeat null 이면 `daemon-status.json` 부재 = `todayDryRun === null`(모드 미확정).
 */
const y5MakeRoot = ({ nowIso, heartbeat = { dryRun: false }, daemonAlive = false, rolledOverAt = null, real = 1, dry = 1 }) => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'y5-postmarket-'))
  mkdirSync(join(dataRoot, 'state'), { recursive: true })
  if (heartbeat) {
    writeFileSync(
      join(dataRoot, 'state', 'daemon-status.json'),
      JSON.stringify({ lastTickAt: nowIso, dryRun: heartbeat.dryRun }),
    )
  }
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ ticker: String(100000 + i) }))
  const target = heartbeat?.dryRun === true ? 'positions.dryrun.json' : 'positions.json'
  for (const [f, n] of [['positions.json', real], ['positions.dryrun.json', dry]]) {
    const body = { positions: mk(n) }
    if (rolledOverAt && f === target) body.rolledOverAt = rolledOverAt
    writeFileSync(join(dataRoot, 'state', f), JSON.stringify(body))
  }
  if (daemonAlive) writeFileSync(join(dataRoot, 'state', 'daemon.pid'), String(process.pid))
  return { repo: process.cwd(), data: dataRoot }
}

/** 주입 실행기 — 인자·순서·구간을 기록한다(실제 spawn 없음). */
const y5MakeRunner = ({ settleCode = 0, coreCode = 0, syncCode = 0, syncStdout = '', rolloverRes = { ok: true, result: 'done' }, delayMs = 0 } = {}) => {
  const calls = []
  const stamp = async (rec) => {
    calls.push(rec)
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs))
    rec.exit = y5seq++
    return rec
  }
  return {
    calls,
    runner: {
      async exec(_roots, args, timeoutMs) {
        const has = (n) => args.some((a) => String(a).includes(n))
        const name = has('settle-day') ? 'settle' : has('sync-state') ? 'sync' : 'core'
        await stamp({ name, args, timeoutMs, enter: y5seq++, exit: -1 })
        const code = { settle: settleCode, core: coreCode, sync: syncCode }[name]
        return { code, stdout: name === 'sync' ? syncStdout : '', stderr: '' }
      },
      async rollover(_roots, opts) {
        await stamp({ name: 'rollover', opts, enter: y5seq++, exit: -1 })
        return rolloverRes
      },
    },
  }
}

/** 루트·실행기·알림 주입을 한 번에 걸고 반드시 되돌린다. */
const y5with = async (opts, fn) => {
  const roots = y5MakeRoot(opts)
  const { calls, runner } = y5MakeRunner(opts)
  const sent = []
  postmarketMod._setStepRunnerForTest(runner)
  // 미실행 알림 래치는 모듈 수명(날짜 키)이다 — 초기화하지 않으면 같은 날짜를 쓰는 뒤
  // 케이스가 "알림 0건" 으로 뒤집힌다(테스트끼리 상태가 샌다).
  postmarketMod._resetMissedLatchForTest()
  y5daemonControl._setTelegramNotifierForTest(async (m) => { sent.push(m) })
  try {
    return await fn({ roots, calls, sent })
  } finally {
    postmarketMod._setStepRunnerForTest(null)
    y5daemonControl._setTelegramNotifierForTest(null)
    rmSync(roots.data, { recursive: true, force: true })
  }
}

const y5Tick = (roots, iso) => y5at(iso, () => postmarketMod.tickPostmarket(roots, y5cal, new Date(iso)))
const y5Marker = (roots) => {
  const f = join(roots.data, 'state', 'postmarket-run.json')
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null
}

await check('G-Y5a 창 판정 5축 — 15:49 미발화 · 15:50 발화 · 18:30 발화(정각 아님) · 22:00 미발화 · 휴장일 미발화', async () => {
  // 2026-08-07 금(거래일) · 2026-08-08 토(휴장).
  // ★ 18:30 이 **발화**여야 한다 — 장후는 입력이 전부 확정값이라 늦은 실행이 의미를 바꾸지
  //   않는다. 여기를 `dueTrigger`(분 단위 정확 일치)로 바꾸면 GUI 를 15:50 에 안 켜 둔 날의
  //   재배치가 통째로 사라지고 익일 손절선이 어제 값에 머문다.
  const cases = [
    ['2026-08-07T15:49:00+09:00', 'skipped'],
    ['2026-08-07T15:50:00+09:00', 'done'],
    ['2026-08-07T18:30:00+09:00', 'done'],
    ['2026-08-07T22:00:00+09:00', 'missed'],
    ['2026-08-08T16:00:00+09:00', 'skipped'],
  ]
  for (const [iso, want] of cases) {
    await y5with({ nowIso: iso }, async ({ roots, calls }) => {
      const r = await y5Tick(roots, iso)
      assert.equal(r, want, `${iso} → ${r} (기대 ${want})`)
      assert.equal(
        calls.length,
        want === 'done' ? 4 : 0,
        `${iso} 의 단계 실행 횟수가 ${calls.length}건이다 (기대 ${want === 'done' ? 4 : 0})`,
      )
    })
  }
})

await check('G-Y5b 데몬 생존 시 실행 0 — 단계 0회 · 마커 미생성 · 대기(⛔ STOP 시키지 않는다)', async () => {
  const iso = '2026-08-07T16:00:00+09:00'
  await y5with({ nowIso: iso, daemonAlive: true }, async ({ roots, calls, sent }) => {
    const r = await y5Tick(roots, iso)
    // 'waiting' 이어야 한다. 'blocked' 면 조건 5 가 tick 에서 사라져 패스 본문의 가드가
    // 대신 막은 것이고, 그러면 데몬이 꺼진 뒤 자동 재시도가 사라진다.
    assert.equal(r, 'waiting', `데몬 생존 시 대기여야 한다 (실제: ${r})`)
    assert.equal(calls.length, 0, `데몬 가동 중에 단계가 돌았다: ${calls.length}건`)
    assert.equal(y5Marker(roots), null, '마커가 생성됐다 — 오늘 슬롯이 소비되면 데몬 종료 후 자동 실행이 사라진다')
    assert.equal(sent.length, 0, `대기는 조용하다 — 알림 ${sent.length}건`)
  })
})

await check('G-Y5c 모드 추측 금지 — 하트비트 부재면 실행 0 · 22:00 뒤 알림 1건 + 마커 전부 skipped', async () => {
  const iso = '2026-08-07T16:00:00+09:00'
  await y5with({ nowIso: iso, heartbeat: null }, async ({ roots, calls, sent }) => {
    const r = await y5Tick(roots, iso)
    // `?? false` 기본값을 주면 여기서 패스가 돌고 **드라이런 테스트가 실보유 손절선을 바꾼다**.
    assert.equal(r, 'waiting', `모드 미확정이면 대기여야 한다 (실제: ${r})`)
    assert.equal(calls.length, 0, `모드를 추측해 단계를 돌렸다: ${calls.length}건`)
    assert.equal(sent.length, 0)

    const late = '2026-08-07T22:00:30+09:00'
    const r2 = await y5Tick(roots, late)
    assert.equal(r2, 'missed', `마감 뒤에는 미실행을 알려야 한다 (실제: ${r2}) — 조용한 누락이 최대 위험이다`)
    assert.equal(calls.length, 0, `마감 뒤에 단계가 돌았다: ${calls.length}건`)
    assert.equal(sent.length, 1, `미실행 알림은 정확히 1건 (실제: ${sent.length})`)
    assert.match(sent[0], /미실행/, `문구에 미실행이 없다: ${sent[0]}`)
    assert.match(sent[0], /기동 이력/, `사유가 실려야 한다: ${sent[0]}`)
    const m = y5Marker(roots)
    assert.deepEqual(m?.steps, { settle: 'skipped', rollover: 'skipped', core: 'skipped', sync: 'skipped' }, `steps: ${JSON.stringify(m?.steps)}`)
    assert.equal(m?.dryRun, null, `미실행 마커의 dryRun 은 null 이어야 한다: ${JSON.stringify(m?.dryRun)}`)
  })
})

await check('G-Y5d 패스 1일 1회 — 같은 날 3회 tick 에 1세트 · 마커 날짜가 바뀌면 다시 1세트', async () => {
  const iso = '2026-08-07T16:00:00+09:00'
  await y5with({ nowIso: iso }, async ({ roots, calls }) => {
    for (let i = 0; i < 3; i += 1) await y5Tick(roots, iso)
    assert.equal(calls.length, 4, `같은 날 3회 tick 에 1세트(4단계)만 돌아야 한다 — 실제 ${calls.length}건 (KIS ~180회 재소비 + 알림 중복)`)
    // 날짜가 바뀌면 자동 해제된다(마커의 소비 판정은 `date` 하나다).
    const f = join(roots.data, 'state', 'postmarket-run.json')
    const m = JSON.parse(readFileSync(f, 'utf8'))
    m.date = '2026-08-06'
    writeFileSync(f, JSON.stringify(m))
    await y5Tick(roots, iso)
    assert.equal(calls.length, 8, `날짜 해제 후 다시 1세트가 돌아야 한다 — 실제 누적 ${calls.length}건`)
  })
})

await check('G-Y5e ⚠️ 자동 경로에 강제 플래그가 없다 — 인자 0건 · runRollover force:false · 소스 grep', async () => {
  const iso = '2026-08-07T16:00:00+09:00'
  await y5with({ nowIso: iso }, async ({ roots, calls }) => {
    await y5Tick(roots, iso)
    const forced = calls.filter((c) => (c.args ?? []).includes('--force'))
    assert.deepEqual(forced.map((c) => c.name), [], `spawn 인자에 강제 플래그가 있다: ${JSON.stringify(forced)}`)
    const ro = calls.find((c) => c.name === 'rollover')
    assert.ok(ro, '재배치 단계가 실행되지 않았다 — 픽스처 전제가 깨졌다')
    assert.equal(ro.opts.force, false, `재배치가 강제로 불렸다 — holdingDays 가 +1 되고 팔리지 않아야 할 종목이 익일 시가에 팔린다: ${JSON.stringify(ro.opts)}`)
    assert.equal(ro.opts.preview, false, `자동 경로는 저장해야 한다: ${JSON.stringify(ro.opts)}`)
  })
  // 값 단언만으로는 다른 호출부가 생기는 것을 못 잡는다 — 소스 grep 을 함께 둔다.
  const src = readFileSync(guiPostmarketTs, 'utf8')
  assert.doesNotMatch(src, /--force/, 'postmarket.ts 에 강제 플래그 리터럴이 생겼다 — 자동 경로에 그것이 존재할 이유가 없다')
  assert.doesNotMatch(src, /force:\s*true/, 'postmarket.ts 에 force: true 가 생겼다')
  assert.match(src, /force:\s*false/, 'postmarket.ts 에서 force: false 가 사라졌다 — 재배치 호출이 기본값에 의존하게 됐다')
})

await check('G-Y5f 드라이런 짝 맞추기 — settle 에만 --dry-run · rollover 는 같은 값 · core 에는 없다(양방향)', async () => {
  for (const dryRun of [true, false]) {
    const iso = '2026-08-07T16:00:00+09:00'
    await y5with({ nowIso: iso, heartbeat: { dryRun } }, async ({ roots, calls }) => {
      const r = await y5Tick(roots, iso)
      assert.equal(r, 'done', `dryRun=${dryRun} 패스가 돌지 않았다: ${r}`)
      const settle = calls.find((c) => c.name === 'settle')
      const core = calls.find((c) => c.name === 'core')
      const ro = calls.find((c) => c.name === 'rollover')
      assert.equal(settle.args.includes('--dry-run'), dryRun, `정산 인자가 짝과 어긋난다 (dryRun=${dryRun}): ${JSON.stringify(settle.args)}`)
      assert.equal(ro.opts.dryRun, dryRun, `재배치가 반대 파티션을 건드린다 (dryRun=${dryRun}): ${JSON.stringify(ro.opts)}`)
      // 코어 편성에는 드라이런 축이 없다 — 팩터 스냅샷은 시장 사실이다(워크플로우 C 각주).
      assert.equal(core.args.includes('--dry-run'), false, `코어 편성에 드라이런 인자가 붙었다: ${JSON.stringify(core.args)}`)
      // 상태 동기화도 드라이런 축이 없다 — 실거래 파티션만 만진다(AU R0-7 · 인자 자체가 없다).
      const sync = calls.find((c) => c.name === 'sync')
      assert.equal(sync?.args.includes('--dry-run'), false, `상태 동기화에 드라이런 인자가 붙었다: ${JSON.stringify(sync?.args)}`)
      // 마커도 같은 파티션을 가리켜야 한다.
      assert.equal(y5Marker(roots)?.dryRun, dryRun)
    })
  }
})

await check('G-Y5g 직렬 실행 — settle → rollover → core 순서 · 구간 겹침 0 (⛔ Promise.all 금지)', async () => {
  const iso = '2026-08-07T16:00:00+09:00'
  // 지연을 넣어야 병렬화가 실제로 겹침으로 드러난다(즉시 반환이면 우연히 직렬로 보인다).
  await y5with({ nowIso: iso, delayMs: 15 }, async ({ roots, calls }) => {
    await y5Tick(roots, iso)
    assert.deepEqual(calls.map((c) => c.name), ['settle', 'rollover', 'core', 'sync'], `단계 순서가 워크플로우 C(+AU R4-2 동기화)와 다르다: ${calls.map((c) => c.name).join('→')}`)
    for (let i = 0; i + 1 < calls.length; i += 1) {
      // 프로세스별 limiter — 겹치면 합산 호출이 한도를 넘어 EGW00201 이 난다.
      assert.ok(
        calls[i].exit < calls[i + 1].enter,
        `${calls[i].name} 과 ${calls[i + 1].name} 의 구간이 겹친다 (exit ${calls[i].exit} / enter ${calls[i + 1].enter})`,
      )
    }
  })
})

await check('G-Y5h 실패가 뒤를 막지 않는다 + 결과 분류 4종 — failed / alert=성공 / already / 타임아웃', async () => {
  const iso = '2026-08-07T16:00:00+09:00'
  // ⓐ 단계 1 이 실패해도 2·3 이 돈다. 막으면 정산 실패 한 번이 그날 재배치를 막아
  //    손절선이 어제 값에 머문다(운영규칙 2 역행).
  await y5with({ nowIso: iso, settleCode: 1 }, async ({ roots, calls }) => {
    await y5Tick(roots, iso)
    assert.deepEqual(calls.map((c) => c.name), ['settle', 'rollover', 'core', 'sync'], `앞 단계 실패가 뒤를 막았다: ${calls.map((c) => c.name).join('→')}`)
    assert.equal(y5Marker(roots)?.steps.settle, 'failed')
  })
  // ⓑ exit 2 = 저장됨 + 손절 감시 경보. **성공이다** — 실패로 접으면 사용자가 다시 누르고
  //    그때마다 holdingDays 가 올라간다.
  await y5with({ nowIso: iso, rolloverRes: { ok: true, result: 'alert', exitCode: 2 } }, async ({ roots }) => {
    await y5Tick(roots, iso)
    assert.equal(y5Marker(roots)?.steps.rollover, 'alert', `exit 2 가 성공으로 분류되지 않았다: ${JSON.stringify(y5Marker(roots)?.steps)}`)
  })
  // ⓒ exit 1 + 오늘 이미 재배치됨 = `already`. 실패가 아니다(사용자가 15:45 에 눌러 둔 정상 상황).
  //    1차 근거는 출력 문자열이 아니라 `rolledOverAt` 이라는 **사실**이다.
  await y5with({ nowIso: iso, rolledOverAt: iso, rolloverRes: { ok: false, result: 'failed', exitCode: 1 } }, async ({ roots }) => {
    await y5Tick(roots, iso)
    assert.equal(y5Marker(roots)?.steps.rollover, 'already', `이미 완료가 실패로 접혔다: ${JSON.stringify(y5Marker(roots)?.steps)}`)
  })
  // ⓓ code:null = 타임아웃(자식 강제 종료) → failed.
  await y5with({ nowIso: iso, coreCode: null }, async ({ roots, sent }) => {
    await y5Tick(roots, iso)
    assert.equal(y5Marker(roots)?.steps.core, 'failed', `타임아웃이 실패로 잡히지 않았다: ${JSON.stringify(y5Marker(roots)?.steps)}`)
    // 알림은 패스당 1건이다(⛔ 단계마다 보내지 마라).
    assert.equal(sent.length, 1, `요약 알림이 ${sent.length}건이다 — 하루 1건이 이 패스의 계약이다`)
    assert.match(sent[0], /일부 실패/, `실패가 요약에 드러나야 한다: ${sent[0]}`)
  })
})

check('G-Y5i 드리프트·경계 — 타임아웃 상한 · 자정 미초과 · dueTrigger 미사용(달력은 재사용) · probe 배선', () => {
  const M = postmarketMod
  // ⓐ 실측 34.6분짜리 편성을 자르면 매달 한 번 반토막 난 채 실패로 기록된다.
  assert.equal(M.POSTMARKET_START_MIN, 15 * 60 + 50, `창 시작이 15:50 이 아니다: ${M.POSTMARKET_START_MIN}`)
  assert.equal(M.POSTMARKET_DEADLINE_MIN, 22 * 60, `창 마감이 22:00 이 아니다: ${M.POSTMARKET_DEADLINE_MIN}`)
  assert.ok(M.CORE_TIMEOUT_MS >= 35 * 60_000, `코어 타임아웃이 35분 미만이다: ${M.CORE_TIMEOUT_MS}ms`)
  // ⓑ 마감 직전 착수라도 KST 자정을 넘지 않는다(`core-monthly` 는 실행 중 KST 날짜를 여러 번 센다).
  const roSrc = readFileSync(join(REPO_ROOT_PATH, 'gui', 'main', 'rollover.ts'), 'utf8')
  const roMatch = roSrc.match(/ROLLOVER_TIMEOUT_MS\s*=\s*([\d_]+)/)
  assert.ok(roMatch, 'rollover.ts 에서 ROLLOVER_TIMEOUT_MS 를 찾지 못했다 — 합계를 잴 수 없다')
  assert.ok(Number.isFinite(M.SYNC_TIMEOUT_MS) && M.SYNC_TIMEOUT_MS > 0, `SYNC_TIMEOUT_MS 가 없다: ${M.SYNC_TIMEOUT_MS}`)
  const totalMin = (M.SETTLE_TIMEOUT_MS + Number(roMatch[1].replace(/_/g, '')) + M.CORE_TIMEOUT_MS + M.SYNC_TIMEOUT_MS) / 60_000
  assert.ok(M.POSTMARKET_DEADLINE_MIN + totalMin < 24 * 60, `마감(${M.POSTMARKET_DEADLINE_MIN}분) + 최악 소요(${totalMin}분)가 자정을 넘는다`)
  // ⓒ 창이지 정각이 아니다 — 의도를 주석으로 남기고, **컴파일 산출물에는 호출이 0건**이어야
  //    한다. 달력만은 반드시 재사용한다(휴장일 판정 사본 금지).
  const src = readFileSync(guiPostmarketTs, 'utf8')
  const js = readFileSync(guiPostmarketJs, 'utf8')
  assert.match(src, /⛔ `dueTrigger`/, 'postmarket.ts 에 dueTrigger 를 쓰지 않는다는 의도 주석이 없다')
  // ⚠️ tsc 는 주석을 지우지 않는다 — 문자열 grep 은 위 의도 주석에 거짓 양성으로 걸린다.
  //    재는 것은 **호출**이다: CJS 산출물에서 명명 import 호출은 `schedule_1.<이름>` 으로 남는다.
  assert.doesNotMatch(js, /schedule_1\.dueTrigger/, '컴파일 산출물이 dueTrigger 를 부른다 — 창이 정각으로 좁아졌다')
  assert.doesNotMatch(src, /import\s*\{[^}]*dueTrigger/, 'postmarket.ts 가 dueTrigger 를 import 한다')
  assert.match(src, /loadCalendar\(/, 'postmarket.ts 가 loadCalendar 를 쓰지 않는다 — 달력을 자체 구현했을 가능성')
  assert.match(js, /schedule_1\.loadCalendar/, '산출물에 loadCalendar 호출이 없다 — 달력 재사용이 주석뿐이다')
  assert.doesNotMatch(src, /function isTradingDay|HOLIDAYS/, 'postmarket.ts 가 휴장일 판정을 복제했다')
  // 마커를 **쓰는 쪽**과 tick 이 **읽고 비교하는 쪽**이 다른 KST 포매터를 쓰면 한쪽이 바뀌는 날
  // 멱등 판정이 조용히 깨진다. 원천은 `cal.kstParts().isoDate` 하나뿐이어야 한다.
  assert.doesNotMatch(src, /Asia\/Seoul/, 'postmarket.ts 가 자체 KST 포매터를 들고 있다 — 날짜 원천이 둘로 갈라졌다')
  // ⓓ 역방향 가드가 **`startDaemon` 안에** 배선돼 있다. `settle-day` 구간(~5분 · KIS ~180회)이
  //    유일한 무방비 구간이라, 그 사이 데몬이 뜨면 limiter 가 갈라져 캔들 수집이 밀린다.
  assert.equal(typeof y5daemonControl.setPostmarketProbe, 'function', 'daemonControl 에 setPostmarketProbe 가 없다')
  assert.match(src, /setPostmarketProbe\(/, 'postmarket.ts 가 probe 를 등록하지 않는다 — 역방향 가드가 꺼져 있다')
  const dcSrc = readFileSync(join(REPO_ROOT_PATH, 'gui', 'main', 'daemonControl.ts'), 'utf8')
  const fnStart = dcSrc.indexOf('function startDaemon(')
  assert.ok(fnStart > 0, 'daemonControl.ts 에서 startDaemon 을 찾지 못했다')
  // 함수 경계 구분자는 **진짜 줄바꿈**이다 — 이스케이프하면 indexOf 가 -1 이라 검사 대상이
  // 파일 전체가 되고 단언이 초록인 채로 죽는다(Z-1 이 값을 치른 유형).
  const fnEnd = dcSrc.indexOf('\n}\n', fnStart)
  assert.ok(fnEnd > fnStart, 'startDaemon 의 끝을 찾지 못했다 — 게이트가 파일 전체를 재고 있다')
  const body = dcSrc.slice(fnStart, fnEnd)
  assert.ok(body.length > 100 && body.length < dcSrc.length, `startDaemon 본문 추출이 이상하다: ${body.length}자`)
  assert.match(body, /postmarketBusy\(\)/, 'startDaemon 이 장후 정산 probe 를 보지 않는다 — 정산 중 데몬 기동이 그대로 통과한다')
})

await check('G-Y5j 미실행 알림은 하루 1건 — 마커 쓰기가 실패해도 20초 폴링이 반복 발송하지 않는다 (idem)', async () => {
  const late = '2026-08-07T22:05:00+09:00'
  await y5with({ nowIso: late, heartbeat: null }, async ({ roots, calls, sent }) => {
    // ★ 실패 주입: 마커 경로를 **디렉터리**로 막는다 → tmp→rename 이 EPERM 으로 죽고
    //   판독도 EISDIR 로 죽어 **마커가 영영 부재**다 = 20초 폴링이 같은 분기로 되돌아온다.
    //   이때 발송을 막는 것은 마커가 아니라 **날짜 래치**다(불변식 10).
    mkdirSync(join(roots.data, 'state', 'postmarket-run.json'), { recursive: true })
    for (let i = 0; i < 3; i += 1) {
      assert.equal(await y5Tick(roots, late), 'missed', `${i + 1}회차 tick 이 missed 가 아니다`)
    }
    assert.equal(
      postmarketMod.readPostmarketMarker(roots.data),
      null,
      '마커 쓰기 실패 주입이 먹지 않았다 — 픽스처 전제가 깨졌다(이 게이트가 아무것도 재지 않는다)',
    )
    assert.equal(
      sent.length,
      1,
      `미실행 알림이 ${sent.length}건이다 — 래치가 없으면 22:00~24:00 동안 약 360건이 나간다`,
    )
    assert.equal(calls.length, 0, `미실행 분기에서 단계가 돌았다: ${calls.length}건`)
  })
})

// ---------------------------------------------------------------------------
// 장중 브리핑 게이트 (후보 AH · G-AH1 ~ G-AH8)
// ---------------------------------------------------------------------------
// 한 문장 규칙: **"장전 브리핑을 못 돌린 날에만 · 감시를 멈출 것이 없을 때만 · 14:00 전까지만."**
//
// 잠그는 것: **판정 순서**(TODAY_PLAN 이 맨 앞 · DEADLINE 이 데몬 검사 앞) · **보유 술어**
// (DAEMON_HOLDINGS 문구에 "정지 후" 부재) · **미지 = 차단**(부재는 0건) · **계획 파일 무접촉**
// (존재 검사 1회 · 파싱 0) · **국면 무예외** · **진입 창 무변경** · **엔진/스크립트 무오염**.
//
// 판정 함수가 순수해서 **픽스처만으로 6축 결론이 전부 검증된다** — KIS 0건 · 실 state/ 무접촉.
console.log('\n장중 브리핑 게이트 (AH · 순서 / 보유 술어 / 미지 차단 / 계획 무접촉 / 국면 무예외)')

const guiPremarketJs = join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'premarket.js')
check('gui/dist/main/premarket.js 존재 (없으면 npm --prefix gui run build:main)', () => {
  assert.ok(existsSync(guiPremarketJs), `${guiPremarketJs} 없음`)
})

// 산출물이 없으면 require 가 그대로 던져 게이트 전체가 비정상 종료한다 — 위 존재 확인이
// 그것을 먼저 빨간불로 남긴다(skip 은 회귀를 잠그지 못한다).
const ahPremarket = createRequire(import.meta.url)(guiPremarketJs)
const { evaluatePremarketGate: ahGate, collectGateInput: ahCollect } = ahPremarket
const ahTsPath = join(REPO_ROOT_PATH, 'gui', 'main', 'premarket.ts')
const ahTs = readFileSync(ahTsPath, 'utf8')
const ahCal = { isTradingDay, kstParts }

/** 기본 입력 = "전부 통과" 상태. 각 케이스는 재는 축만 덮어쓴다. */
const ahIn = (o = {}) => ({
  running: false,
  positionsReadable: true,
  positionCount: 0,
  todayPlanExists: false,
  daemonRunning: false,
  isTradingDay: true,
  minutesOfDayKST: 10 * 60,
  ...o,
})
const ahCode = (o = {}) => ahGate(ahIn(o)).code
/**
 * 수집기 픽스처의 고정 시각(2026-09-18 금 10:00 KST · 마감 전).
 * ⛔ `new Date()` 를 쓰지 마라 — 14:00 이후에 돌리면 DEADLINE 이 끼어들어 다른 축의 단언이
 * 빨개진다(게이트가 시각에 따라 결과를 바꾸면 회귀를 잠그지 못한다).
 */
const ahNow = new Date('2026-09-18T10:00:00+09:00')

/**
 * `evaluatePremarketGate` **본문만** 잘라낸다.
 * 함수 경계 구분자는 **진짜 줄바꿈**이다 — 이스케이프하면 indexOf 가 -1 이라 검사 대상이
 * 파일 전체가 되고 단언이 초록인 채로 죽는다(Z-1 이 값을 치른 유형).
 */
const ahGateBody = (() => {
  const from = ahTs.indexOf('export function evaluatePremarketGate(')
  assert.ok(from > 0, 'premarket.ts 에서 evaluatePremarketGate 를 찾지 못했다')
  const to = ahTs.indexOf('\n}\n', from)
  assert.ok(to > from, 'evaluatePremarketGate 의 끝을 찾지 못했다 — 게이트가 파일 전체를 재고 있다')
  const body = ahTs.slice(from, to)
  assert.ok(body.length > 200 && body.length < ahTs.length / 2, `본문 추출이 이상하다: ${body.length}자`)
  return body
})()

/** 임시 데이터 루트 — 실 `state/` 를 건드리지 않는다. */
const ahMakeRoot = ({ plan = false, real = null, dry = null, daemonAlive = false } = {}) => {
  const data = mkdtempSync(join(tmpdir(), 'ah-premarket-'))
  mkdirSync(join(data, 'state'), { recursive: true })
  const write = (f, body) => writeFileSync(join(data, 'state', f), body)
  // null = 파일 부재(첫 실행) · 숫자 = 정상 n건 · 문자열 = 그 내용 그대로(손상 주입).
  for (const [f, v] of [['positions.json', real], ['positions.dryrun.json', dry]]) {
    if (v === null) continue
    write(
      f,
      typeof v === 'string'
        ? v
        : JSON.stringify({ positions: Array.from({ length: v }, (_, i) => ({ ticker: String(100000 + i) })) }),
    )
  }
  // ⛔ 벽시계 금지 — 계획 파일명은 **주입 시각(`ahNow`)** 으로 짓는다. `new Date()` 로 지으면
  //    수집기가 주입 시각을 제대로 쓰는지를 못 재고(둘이 갈려도 초록), 픽스처가 날짜를 탄다.
  if (plan) write(`plan-${kstParts(ahNow).isoDate}.json`, JSON.stringify({ candidates: [] }))
  if (daemonAlive) write('daemon.pid', String(process.pid))
  return { repo: REPO_ROOT_PATH, data }
}
const ahWith = (opts, fn) => {
  const roots = ahMakeRoot(opts)
  try {
    return fn(roots)
  } finally {
    rmSync(roots.data, { recursive: true, force: true })
  }
}

check('G-AH1 보유 술어 — 데몬O·보유0 → DAEMON · 데몬O·보유1 → DAEMON_HOLDINGS(문구에 "정지 후" 금지) · 데몬X·보유1 → 허용', () => {
  assert.equal(ahCode({ daemonRunning: true, positionCount: 0 }), 'DAEMON')
  const held = ahGate(ahIn({ daemonRunning: true, positionCount: 3 }))
  assert.equal(held.code, 'DAEMON_HOLDINGS', `보유가 있는데 ${held.code} 다 — 화면이 사용자를 무감시 공백으로 안내한다`)
  assert.match(held.reason, /보유 3종목/, `사유에 보유 수가 없다: ${held.reason}`)
  // 이 조항이 스펙의 핵심이다 — 보유가 있을 때 정지를 권하면 손절 감시가 5~10분 사라진다.
  assert.doesNotMatch(held.reason, /정지 후/, `DAEMON_HOLDINGS 문구가 정지를 권한다: ${held.reason}`)
  // 데몬이 없으면 지금 이 순간 잃는 감시가 0이다 — 대가를 치를지는 사람이 정한다(확인 대화).
  const free = ahGate(ahIn({ daemonRunning: false, positionCount: 3 }))
  assert.equal(free.allowed, true, `데몬 없이 보유만 있는데 막혔다: ${free.code}`)
  assert.equal(free.code, null)
  // 소스: 보유 분기가 `daemonRunning` 판정 **뒤**에 붙어 있다(본문 내 위치 비교).
  assert.ok(
    ahGateBody.indexOf('daemonRunning') < ahGateBody.indexOf('DAEMON_HOLDINGS'),
    '보유 분기가 daemonRunning 판정보다 앞에 있다 — 데몬이 없는 날에도 보유만으로 막힌다',
  )
})

check('G-AH2 마감 시각 — 거래일 13:59 허용 · 14:00 DEADLINE · 21:00 DEADLINE · 토요일 21:00 허용 · 리터럴 1곳', () => {
  assert.equal(ahGate(ahIn({ minutesOfDayKST: 13 * 60 + 59 })).allowed, true)
  assert.equal(ahCode({ minutesOfDayKST: 14 * 60 }), 'DEADLINE', '14:00 정각이 통과했다 — 경계는 이상(>=)이다')
  assert.equal(ahCode({ minutesOfDayKST: 21 * 60 }), 'DEADLINE', '장후가 열려 있다 — rollover-lines 직전에 regime.json 이 바뀐다')
  assert.equal(
    ahGate(ahIn({ isTradingDay: false, minutesOfDayKST: 21 * 60 })).allowed,
    true,
    '비거래일까지 막혔다(개발·검증 경로)',
  )
  // 소스: `14 * 60` 리터럴이 gui/main 전역에서 정확히 1곳(불변식 6).
  const mainDir = join(REPO_ROOT_PATH, 'gui', 'main')
  const tsFiles = readdirSync(mainDir, { recursive: true }).filter((f) => String(f).endsWith('.ts'))
  assert.ok(tsFiles.length > 0, 'gui/main 에 .ts 가 없다 — 검사가 무력화됐다')
  const hits = tsFiles.flatMap((f) =>
    (readFileSync(join(mainDir, f), 'utf8').match(/14\s*\*\s*60/g) ?? []).map(() => String(f)),
  )
  assert.deepEqual(hits, ['premarket.ts'], `마감 리터럴이 premarket.ts 1곳이 아니다: ${JSON.stringify(hits)}`)
  // 배선: 수집기가 KST 분·거래일을 실제로 계산한다(순수 함수 단언만으로는 못 잡는다).
  ahWith({}, (roots) => {
    const fri = ahCollect(roots, ahCal, new Date('2026-09-18T14:00:00+09:00'))
    assert.equal(fri.minutesOfDayKST, 14 * 60, `KST 분 계산이 틀렸다: ${fri.minutesOfDayKST}`)
    assert.equal(fri.isTradingDay, true)
    assert.equal(ahGate(fri).code, 'DEADLINE')
    const sat = ahCollect(roots, ahCal, new Date('2026-09-19T21:00:00+09:00'))
    assert.equal(sat.isTradingDay, false, '토요일이 거래일로 잡혔다 — 달력 판정이 복제됐다')
  })
})

check('G-AH3 오늘 브리핑 완주 시 거부 — TODAY_PLAN · 계획 파일 무접촉(존재 검사 1회) · entriesToday 0건', () => {
  assert.equal(ahCode({ todayPlanExists: true }), 'TODAY_PLAN')
  assert.equal(ahGate(ahIn({ todayPlanExists: false })).allowed, true)
  // 진입 건수·국면과 무관하다 — 빈 계획도 5단계 완주의 증거다(축 5).
  assert.equal(ahCode({ todayPlanExists: true, positionCount: 0, daemonRunning: false }), 'TODAY_PLAN')
  // 배선 + 불변식 9: 존재만 본다. 읽지도·지우지도·덮어쓰지도 않는다.
  ahWith({ plan: true }, (roots) => {
    const f = join(roots.data, 'state', `plan-${kstParts(ahNow).isoDate}.json`)
    const before = readFileSync(f, 'utf8')
    const mtime = statSync(f).mtimeMs
    assert.equal(ahCollect(roots, ahCal, ahNow).todayPlanExists, true, '계획 파일이 있는데 false 다 — 경로 조립이 틀렸다')
    assert.equal(ahGate(ahCollect(roots, ahCal, ahNow)).code, 'TODAY_PLAN')
    assert.ok(existsSync(f), '계획 파일이 사라졌다 — 게이트가 계획을 지웠다')
    assert.equal(readFileSync(f, 'utf8'), before, '계획 파일 내용이 바뀌었다')
    assert.equal(statSync(f).mtimeMs, mtime, '계획 파일 mtime 이 바뀌었다')
  })
  ahWith({}, (roots) => {
    assert.equal(ahCollect(roots, ahCal, ahNow).todayPlanExists, false, '계획이 없는데 true 다 — 복구 경로가 통째로 막힌다')
  })
  // 소스 ⓐ: premarket.ts 가 파일에서 읽는 것은 `regime.json` 뿐이다(계획은 존재 검사만).
  const reads = ahTs.split('\n').filter((l) => l.includes('readFileSync('))
  assert.ok(reads.length > 0, 'readFileSync 가 0건이다 — 이 검사가 무력화됐다(국면 판독이 사라졌나)')
  assert.deepEqual(
    reads.filter((l) => !l.includes("'regime.json'")),
    [],
    `premarket.ts 가 regime.json 외의 파일을 읽는다 — 계획 파일 파싱 금지(불변식 9):\n     ${reads.join('\n     ')}`,
  )
  // 선언 1건은 호출이 아니다 — 빼고 센다(안 빼면 "1건 모자람"이 영구 빨강이 된다).
  assert.equal((ahTs.match(/function todayPlanPath\(/g) ?? []).length, 1, 'todayPlanPath 선언이 1개가 아니다')
  const planPathCalls = (ahTs.match(/todayPlanPath\(/g) ?? []).length - 1
  assert.ok(planPathCalls >= 2, `todayPlanPath 호출이 ${planPathCalls}건이다 — 검사 전제가 깨졌다`)
  assert.equal(
    (ahTs.match(/existsSync\(todayPlanPath\(/g) ?? []).length,
    planPathCalls,
    '계획 경로가 existsSync 이외의 자리에 쓰였다 — 파싱·쓰기 경로가 생겼다',
  )
  // 소스 ⓑ: 1차 결론(진입 존재 술어)의 잔재가 없다. 구체 토큰이라 헛빨강이 나지 않는다.
  const mainDir = join(REPO_ROOT_PATH, 'gui', 'main')
  const offenders = readdirSync(mainDir, { recursive: true })
    .filter((f) => String(f).endsWith('.ts'))
    .filter((f) => readFileSync(join(mainDir, f), 'utf8').includes('entriesToday'))
  assert.deepEqual(offenders.map(String), [], `entriesToday 가 되살아났다(축 5 개정으로 폐기): ${offenders}`)
})

check('G-AH4 미지 = 차단 — 파싱 실패 → UNKNOWN_POSITIONS · 파일 부재 → 허용(0건) · 두 파티션 OR', () => {
  assert.equal(ahCode({ positionsReadable: false }), 'UNKNOWN_POSITIONS')
  // 미지를 0으로 메우면 "보유 0건이라 허용" 이라는 거짓 판정이 된다.
  assert.equal(
    ahCode({ positionsReadable: false, daemonRunning: true, positionCount: 0 }),
    'UNKNOWN_POSITIONS',
  )
  // 부재 = 첫 실행의 정상 상태다. fail-closed 로 만들면 새 설치가 통째로 막힌다.
  ahWith({}, (roots) => {
    const i = ahCollect(roots, ahCal, ahNow)
    assert.equal(i.positionsReadable, true, '파일 부재가 미지로 잡혔다 — 첫 실행이 막힌다')
    assert.equal(i.positionCount, 0)
    assert.equal(ahGate(i).allowed, true)
  })
  // 손상은 파티션 어느 쪽이든 미지다(OR).
  for (const [name, opts] of [['real', { real: '{"positions":' }], ['dryrun', { dry: '{oops' }]]) {
    ahWith(opts, (roots) => {
      const i = ahCollect(roots, ahCal, ahNow)
      assert.equal(i.positionsReadable, false, `${name} 파티션 손상이 미지로 잡히지 않았다`)
      assert.equal(ahGate(i).code, 'UNKNOWN_POSITIONS')
    })
  }
  // 정상 두 파티션은 합산된다(어느 쪽을 정지시키든 감시 대상이 있다는 사실은 같다).
  ahWith({ real: 2, dry: 1, daemonAlive: true }, (roots) => {
    const i = ahCollect(roots, ahCal, ahNow)
    assert.equal(i.positionCount, 3, `두 파티션 합계가 ${i.positionCount} 다`)
    assert.equal(i.daemonRunning, true, '데몬 pid 판독이 배선되지 않았다')
    assert.equal(ahGate(i).code, 'DAEMON_HOLDINGS')
  })
  // 소스: 판독기가 ENOENT 와 파싱 실패를 **다르게** 처리한다(판독기는 1벌 · 사본 금지).
  const roSrc = readFileSync(join(REPO_ROOT_PATH, 'gui', 'main', 'rollover.ts'), 'utf8')
  const from = roSrc.indexOf('export function readPositionsPartition(')
  assert.ok(from > 0, 'rollover.ts 에 readPositionsPartition 이 없다 — 판독기 사본이 생겼을 수 있다')
  const to = roSrc.indexOf('\n}\n', from)
  assert.ok(to > from, 'readPositionsPartition 의 끝을 찾지 못했다 — 게이트가 파일 전체를 재고 있다')
  assert.match(roSrc.slice(from, to), /existsSync\(file\)/, '판독기가 부재와 파싱 실패를 구분하지 않는다')
  assert.match(ahTs, /readPositionsPartition/, 'premarket.ts 가 공용 판독기를 쓰지 않는다 — 사본 금지(F-16)')
})

check('G-AH5 판정 순서 — ⓐ TODAY_PLAN 이 가장 앞 · ⓑ DEADLINE 이 데몬 검사 앞 · ⓒ 미지가 보유 판정 앞', () => {
  // ⓐ 그날 내내 참인 조건이 맨 앞이다. 뒤에 두면 "STOP 했더니 오늘은 이미 돌았다고 한다".
  assert.equal(
    ahCode({
      todayPlanExists: true,
      positionsReadable: false,
      daemonRunning: true,
      positionCount: 1,
      minutesOfDayKST: 14 * 60 + 30,
    }),
    'TODAY_PLAN',
  )
  // ⓑ 시각은 사용자가 무엇을 해도 안 바뀐다 — STOP 뒤의 "2단계 발견"을 막는다.
  assert.equal(ahCode({ daemonRunning: true, positionCount: 1, minutesOfDayKST: 14 * 60 + 30 }), 'DEADLINE')
  // ⓒ 5번이 그 수를 쓴다 — 미지인 채로 통과시키면 판정이 거짓말이 된다.
  assert.equal(ahCode({ positionsReadable: false, daemonRunning: true, positionCount: 1 }), 'UNKNOWN_POSITIONS')
  assert.equal(ahCode({ running: true, todayPlanExists: true }), 'BUSY')
  // 소스 순서도 함께 잰다(값 단언만으로는 분기가 중복 추가된 경우를 못 가른다).
  const order = ['BUSY', 'TODAY_PLAN', 'UNKNOWN_POSITIONS', 'DEADLINE', 'DAEMON_HOLDINGS', 'DAEMON']
  const at = order.map((c) => ahGateBody.indexOf(`'${c}'`))
  assert.deepEqual(
    at.filter((i) => i < 0),
    [],
    `본문에서 사유 코드를 찾지 못했다: ${JSON.stringify(order.map((c, i) => [c, at[i]]))}`,
  )
  assert.deepEqual(
    at,
    [...at].sort((a, b) => a - b),
    `판정 분기 순서가 바뀌었다: ${JSON.stringify(order.map((c, i) => [c, at[i]]))}`,
  )
})

check('G-AH6 진입 창 무변경 — maxPrice 계수·resolveEntryRef 선언이 현행 그대로 (실측으로 닫힌 축)', () => {
  const bp = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'build-plan.mjs'), 'utf8')
  assert.equal(
    (bp.match(/const maxPrice = ceilToTick\(ref \* 1\.01, market\)/g) ?? []).length,
    1,
    'maxPrice 계수가 바뀌었다 — 진입 창은 AH 의 비범위다(N-4)',
  )
  assert.equal(
    (bp.match(/export function resolveEntryRef\(strategyKey, indicators, quotePrice, market\)/g) ?? []).length,
    1,
    'resolveEntryRef 선언이 바뀌었다 — 기준가 축은 AH 의 비범위다(N-4)',
  )
})

check('G-AH7 엔진·스크립트 무오염 — premarket.mjs 데몬 가드 유지 · 시각/포지션 판정 0건 · GUI 새 타이머 0개', () => {
  const pm = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'premarket.mjs'), 'utf8')
  // ⓐ 0번 단계 데몬 가드는 그대로 둔다(불변식 2 · 우회 경로를 만들지 않는다).
  // BH — 1단계 시도마다 같은 가드를 다시 잰다(재시도 창 race) → 0번 단계 1 + 시도 본문 1 = 2.
  assert.equal(
    (pm.match(/runningDaemonPid\(\)/g) ?? []).length,
    2,
    'premarket.mjs 의 데몬 가드(0번 단계 + 1단계 시도마다)가 2곳이 아니다(N-3 · BH)',
  )
  // ⓑ 14:00 은 **유용성**의 문제라 GUI 가 소유한다 — 스크립트는 개발자의 수동 복구 경로다.
  assert.equal((pm.match(/marketPhase\(/g) ?? []).length, 0, 'premarket.mjs 에 시각 게이트가 들어갔다(불변식 1)')
  assert.equal((pm.match(/positions\.json/g) ?? []).length, 0, 'premarket.mjs 가 포지션을 판정한다(불변식 1)')
  // ⓒ AH 가 자동 실행을 만들지 않는다(N-1). 타이머 **1개**가 이 항목의 본체다 — 그 1개는
  //    AG 의 아침 트리거(08:30·09:03)이고, 2개가 되는 날이 AH 가 장중 자동 실행을 더한 날이다.
  //    ⚠️ AG T6 이 2026-09-22 에 `AUTO_TRIGGER_ENABLED` 를 켰다 — 옛 주석의 *"실제로 걸리는
  //    타이머는 0개"* 전제는 **이제 거짓이다**(그 전제로 이 단언을 읽지 마라).
  assert.equal(
    (ahTs.match(/setInterval\(/g) ?? []).length,
    1,
    'gui/main/premarket.ts 에 타이머가 추가됐다 — 장중 자동 실행 금지(N-1)',
  )
  assert.match(ahTs, /const AUTO_TRIGGER_ENABLED: boolean = true/, 'AUTO_TRIGGER_ENABLED 가 true 가 아니다 — T6(2026-09-22)이 켠 값이다(불변식 3)')
  //    아래 비활성 조기 반환 단언들은 **그대로 살린다** — 플래그를 되돌리는 순간 타이머가
  //    걸리지 않아야 하고, 그 되돌릴 수 있는 구조가 남아 있는지가 이 단언들의 몫이다.
  //    ⚠️ 블록의 **존재**만 재면 대리 지표다 — 본문을 `console.log` 만 남겨도 초록인 채로
  //    08:30 타이머가 실제로 걸린다. 블록을 잘라 `return` 을 직접 잰다.
  const offGuard = ahTs.indexOf('if (!AUTO_TRIGGER_ENABLED) {')
  assert.ok(offGuard > 0, '비활성 조기 반환이 사라졌다 — 타이머가 실제로 걸린다')
  // 블록 경계 구분자는 **진짜 줄바꿈**이다(이스케이프하면 indexOf 가 -1 이라 파일 전체를 잰다).
  const offEnd = ahTs.indexOf('\n  }\n', offGuard)
  assert.ok(offEnd > offGuard, '비활성 블록의 끝을 찾지 못했다 — 게이트가 파일 전체를 재고 있다')
  assert.match(
    ahTs.slice(offGuard, offEnd),
    /return/,
    '비활성 블록이 return 하지 않는다 — 로그만 남기고 08:30 타이머가 그대로 걸린다(N-1)',
  )
  // 데몬을 자동으로 정지·재기동하지 않는다(N-2).
  assert.doesNotMatch(ahTs, /stopDaemon|startDaemon/, 'premarket.ts 가 데몬을 직접 조작한다(N-2)')
})

check('G-AH8 DOWNTREND 무예외 — 판정 입력에 국면이 없다 · 본문 0건 · screen-candidates 조기 반환 유지', () => {
  // 시그니처 단언: 수집기가 내는 키는 7개뿐이고 국면이 없다(런타임 확인 · 주석이 아니다).
  ahWith({}, (roots) => {
    assert.deepEqual(
      Object.keys(ahCollect(roots, ahCal, ahNow)).sort(),
      [
        'daemonRunning',
        'isTradingDay',
        'minutesOfDayKST',
        'positionCount',
        'positionsReadable',
        'running',
        'todayPlanExists',
      ],
      '판정 입력 집합이 바뀌었다 — 국면이 들어오면 오늘의 국면으로 오늘의 실행을 막게 된다(축 6)',
    )
  })
  // 국면을 실어 보내도 판정은 달라지지 않는다.
  assert.equal(
    ahGate({ ...ahIn(), regime: 'DOWNTREND' }).allowed,
    true,
    '국면이 판정을 바꿨다 — 판정 순서가 뒤집힌다(축 6)',
  )
  assert.doesNotMatch(ahGateBody, /DOWNTREND/, '판정 함수가 국면을 본다 — 안내는 렌더러 소유다')
  const sc = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'screen-candidates.mjs'), 'utf8')
  assert.equal(
    (sc.match(/if \(REGIME === 'DOWNTREND'\) \{/g) ?? []).length,
    1,
    'screen-candidates 의 DOWNTREND 조기 반환이 사라졌다 — 운영규칙 3 의 소유자다',
  )
})

check('G-AH9 실행 직전 재판정 — runPremarket 이 gate 를 다시 부른다 (§5.2 · 렌더러 비활성만 믿지 않는다)', () => {
  // ⚠️ 이 검사는 **소스 단언뿐**이다. `runPremarket` 을 실제로 부르면 게이트가 회귀한 순간
  //    `scripts/premarket.mjs` 가 spawn 돼 KIS 약 200건이 나간다 — 테스트가 브리핑을 돌리면 안 된다.
  const from = ahTs.indexOf('export async function runPremarket(')
  assert.ok(from > 0, 'premarket.ts 에서 runPremarket 을 찾지 못했다')
  // 함수 경계 구분자는 **진짜 줄바꿈**이다(이스케이프하면 indexOf 가 -1 이라 파일 전체를 잰다).
  const to = ahTs.indexOf('\n}\n', from)
  assert.ok(to > from, 'runPremarket 의 끝을 찾지 못했다 — 게이트가 파일 전체를 재고 있다')
  const body = ahTs.slice(from, to)
  assert.ok(body.length > 200 && body.length < ahTs.length / 2, `본문 추출이 이상하다: ${body.length}자`)
  // 이 3줄이 사라지면 남는 방어가 렌더러 비활성뿐이고, 그 조건이 회귀하는 순간 그대로 통과한다(F-17).
  assert.equal(
    (body.match(/evaluatePremarketGate\(/g) ?? []).length,
    1,
    'runPremarket 이 실행 직전 재판정을 하지 않는다 — 상태 조회와 클릭 사이의 변화를 놓친다(§5.2)',
  )
  assert.equal(
    (body.match(/collectGateInput\(/g) ?? []).length,
    1,
    'runPremarket 이 입력을 새로 모으지 않는다 — 조회 시점의 낡은 판정으로 실행된다',
  )
  assert.match(body, /result: 'blocked'/, '거부 결과가 blocked 로 반환되지 않는다')
})

check('G-AH10 C-2 술어(watchGapRisk) — 토요일 10:00 경고 없음 · 평일 08:55 경고 있음 · 렌더러 시각 판정 0건', () => {
  const { watchGapRisk: ahWatchGap } = ahPremarket
  assert.equal(typeof ahWatchGap, 'function', 'watchGapRisk 가 main 에서 export 되지 않는다')
  // ── 값: 두 픽스처가 이 술어의 존재 이유다(리뷰가 잡은 결함 ①·②) ──────────────
  ahWith({ real: 2 }, (roots) => {
    // ① 거짓 경고: 토요일 10:00. 휴장일에는 멈출 감시가 없다 — 거짓 경고가 진짜 경고를 죽인다.
    const sat = ahCollect(roots, ahCal, new Date('2026-09-19T10:00:00+09:00'))
    assert.equal(sat.isTradingDay, false, '토요일이 거래일로 잡혔다 — 픽스처 전제가 깨졌다')
    assert.equal(ahWatchGap(sat), false, '토요일 10:00 에 무감시 경고가 떴다 — 휴장일 분기가 빠졌다')
    // ② 경고 누락: 평일 08:55 = AH 의 주 시나리오. 09:05 완료면 정규장 5분이 실제로 무감시다.
    const pre = ahCollect(roots, ahCal, new Date('2026-09-18T08:55:00+09:00'))
    assert.equal(ahWatchGap(pre), true, '08:55 착수(→09:05 완료)에 경고가 0건이다 — 주 시나리오를 놓친다')
  })
  // 경계: 편성 상한을 더한 시점이 09:00 이상인가. "지금이 장중인가" 가 아니다.
  const held = { positionCount: 1 }
  assert.equal(ahWatchGap(ahIn({ ...held, minutesOfDayKST: 8 * 60 + 49 })), false, '08:49 → 08:59 완료인데 경고가 떴다')
  assert.equal(ahWatchGap(ahIn({ ...held, minutesOfDayKST: 8 * 60 + 50 })), true, '08:50 → 09:00 완료인데 경고가 없다')
  // 상한 없음: 거래일 14:00 이후는 게이트 4번(DEADLINE)이 막는다 — 여기 새 리터럴을 만들지 않는다.
  assert.equal(ahWatchGap(ahIn({ ...held, minutesOfDayKST: 13 * 60 + 59 })), true, '13:59 에 경고가 꺼졌다 — 상한 리터럴이 생겼다')
  // 나머지 축: 멈출 감시가 없거나(보유 0) 이미 멈춰 있지 않으면(데몬 O) 경고할 것이 없다.
  assert.equal(ahWatchGap(ahIn({ positionCount: 0 })), false, '보유 0건인데 경고가 떴다')
  assert.equal(ahWatchGap(ahIn({ ...held, daemonRunning: true })), false, '데몬 가동 중인데 C-2 가 떴다 — 그쪽은 게이트가 막는다')
  // ── 소스: 상한 리터럴 파생(사본 금지) · 상태 배선 ────────────────────────────
  assert.match(
    ahTs,
    /const PREMARKET_MAX_MINUTES = PREMARKET_TIMEOUT_MS \/ 60_000/,
    '편성 상한이 타임아웃에서 파생되지 않는다 — 두 번째 리터럴이 생겼다',
  )
  assert.equal((ahTs.match(/600_000/g) ?? []).length, 1, '편성 상한 리터럴이 2곳이다(사본 금지)')
  assert.match(ahTs, /watchGapRisk: watchGapRisk\(input\)/, 'premarket:status 가 watchGapRisk 를 안 내려준다')
  // ── 소유권: 렌더러는 시각·달력을 판정하지 않는다(gate.reason 과 같은 축) ──────
  const rendererSrc = join(REPO_ROOT_PATH, 'gui', 'renderer', 'src')
  const rFiles = readdirSync(rendererSrc, { recursive: true }).filter((f) => /\.tsx?$/.test(String(f)))
  assert.ok(rFiles.length > 0, 'gui/renderer/src 에 .ts(x) 가 없다 — 검사가 무력화됐다')
  const rHit = (re) =>
    rFiles.filter((f) => re.test(readFileSync(join(rendererSrc, f), 'utf8'))).map(String)
  assert.deepEqual(rHit(/isRegularSessionNow/), [], '렌더러가 정규장 창을 스스로 판정한다(§5.4.1)')
  // REGULAR 창 리터럴은 UI 층에 사본이 0건이다 — 지금이 안 만드는 비용 0인 유일한 시점이다.
  assert.deepEqual(rHit(/15\s*\*\s*60\s*\+\s*20/), [], '렌더러에 정규장 종료 리터럴이 생겼다')
  assert.deepEqual(rHit(/9\s*\*\s*60/), [], '렌더러에 개장 시각 리터럴이 생겼다')
  const dc = readFileSync(join(rendererSrc, 'components', 'DaemonControl.tsx'), 'utf8')
  assert.match(dc, /watchGapRisk === true/, 'C-2 가 main 의 술어를 쓰지 않는다')
  // `gate` 는 왔는데 `positionCount` 만 없는 조합에서 `?? 0` 이 C-2 를 조용히 껐다.
  assert.doesNotMatch(dc, /positionCount \?\? 0/, 'positionCount 폴백이 남아 있다 — 경고가 조용히 꺼진다')
  const hk = readFileSync(join(rendererSrc, 'hooks', 'usePremarket.ts'), 'utf8')
  assert.match(hk, /\n  positionCount: number\n/, 'positionCount 가 여전히 optional 이다')
  assert.match(hk, /\n  watchGapRisk: boolean\n/, 'watchGapRisk 가 훅 타입에 없다')
  // 사유 문구의 소유자는 main 하나다(6코드 중 1개에만 맞는 폴백은 거짓말이 된다).
  assert.doesNotMatch(hk, /데몬 가동 중에는 실행할 수 없습니다/, 'blocked 폴백 문구가 남아 있다 — 사유 사본이다')
})

// ---------------------------------------------------------------------------
// 후보 AG T1 — 장전 브리핑 2단계 분리 + 재무 캐시 워밍
//   (docs/WORK-2026-08-12-premarket-two-stage-trigger.md §2.1·§2.2·§2.2.1·§2.3·§4)
//
// 잠그는 것:
//   · `--stage` 는 1·2 외에 기본값을 추정하지 않는다 — 오타 하나가 09:03에 08:30 파이프라인을
//     다시 돌리면 그날 계획이 동시호가 시세로 만들어진다.
//   · 2단계 진입 조건은 fail-closed 다 — 어긋나면 **아무 파일도 쓰지 않는다.**
//   · 08:30 동시호가의 `stck_prpr = 0` 이 전 종목을 **조용히** 탈락시키지 않는다.
//   · 재무 워밍은 최적화이지 게이트가 아니다 — 실패해도 선발 결과·exit code 를 바꾸지 않는다.
// ---------------------------------------------------------------------------
console.log('\n후보 AG T1 — 장전 브리핑 스테이지 분리 (G-AG1~G-AG8)')

const AG_PREMARKET = join(REPO_ROOT_PATH, 'scripts', 'premarket.mjs')
const AG_SCREEN = join(REPO_ROOT_PATH, 'scripts', 'screen-candidates.mjs')
const agPremarketSrc = readFileSync(AG_PREMARKET, 'utf8')
const agScreenSrc = readFileSync(AG_SCREEN, 'utf8')
// 동적 로드 — CLI 가드 덕분에 import 만으로는 브리핑이 돌지 않는다(G-AG1 이 그 가드를 잰다).
const PREMARKET_MOD = await import('./premarket.mjs')

/**
 * 주석을 지운 소스. **소스 단언은 코드를 재야 한다** — 주석이 양성 단언을 만족시키면 게이트가
 * 초록인 채로 죽고(구현 0줄에도 통과), 음성 단언을 위반하면 ⛔ 경고 주석 하나가 빨간불을 만든다.
 * (URL 의 `//` 는 앞 문자가 `:` 라 남는다.)
 */
const agStripComments = (src) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
const agPremarketCode = agStripComments(agPremarketSrc)
const agScreenCode = agStripComments(agScreenSrc)

/** 자격증명을 비워 둔다 — 게이트가 실제 알림·KIS 를 부르면 안 된다(2026-08-25 실측 사고). */
const agEnv = (root) => ({
  ...process.env,
  STOCK_ROOT: root,
  TELEGRAM_BOT_TOKEN: '',
  TELEGRAM_CHAT_ID: '',
  KIS_APP_KEY: '',
  KIS_APP_SECRET: '',
})

/** state/ 전체의 내용 스냅샷. "파일 무변경" 은 mtime 이 아니라 **내용**으로 잰다. */
const agSnapshot = (dir) => {
  if (!existsSync(dir)) return {}
  const out = {}
  for (const f of readdirSync(dir, { recursive: true })) {
    const p = join(dir, String(f))
    if (statSync(p).isFile()) out[String(f)] = readFileSync(p, 'utf8')
  }
  return out
}

/** 임시 STOCK_ROOT 하나를 만들고 정리까지 책임진다. */
const agWithRoot = (fn) => {
  const root = mkdtempSync(join(tmpdir(), 'gate-ag-'))
  const stateDir = join(root, 'state')
  mkdirSync(stateDir, { recursive: true })
  try {
    return fn(root, stateDir)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const agToday = kstParts().isoDate
const agYesterday = (() => {
  const d = new Date(`${agToday}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
})()

check('G-AG1 --stage 파싱 — 1·2·미지정만 허용 · 잘못된 값은 파일을 건드리기 전에 exit 1', () => {
  const { parseStageArg } = PREMARKET_MOD
  // ── 값: 세 케이스(§7 T1 검증 7) ─────────────────────────────────────────────
  assert.equal(parseStageArg(['--stage', '1']), 1)
  assert.equal(parseStageArg(['--stage', '2']), 2)
  assert.equal(parseStageArg([]), null, '인자 없는 전체 실행은 살아 있어야 한다(§2.1-1)')
  // `=` 형식도 **같은 검증**을 지난다 — 옛 indexOf 판정은 여기서 -1 을 냈고, -1 이 곧
  // "미지정"(= 전체 실행)이었다. T3 의 GUI 매핑이 `--stage=1` 이면 08:30 에 build-plan 이 돈다.
  assert.equal(parseStageArg(['--stage=1']), 1)
  assert.equal(parseStageArg(['--stage=2']), 2)
  // ⛔ 기본값 추정 금지 — 잘못된 값도, 오타도, 모르는 인자도 **전부 예외**다(null 이 아니다).
  const agBadArgs = [
    ['--stage', '3'],
    ['--stage', '0'],
    ['--stage', 'one'],
    ['--stage'],
    ['--stage', ''],
    ['--stage=3'],
    ['--stage='],
    ['--stag', '1'],
    ['-s', '1'],
    ['--stage', '1', 'extra'],
    ['--stage', '1', '--stage', '2'],
  ]
  for (const bad of agBadArgs) {
    assert.throws(() => parseStageArg(bad), /--stage|알 수 없는 인자/, `조용히 통과했다: ${JSON.stringify(bad)}`)
  }

  // ── 성질: 실제 프로세스가 **아무것도 쓰지 않고** exit 1 인가 ────────────────
  agWithRoot((root, stateDir) => {
    const before = agSnapshot(stateDir)
    for (const args of [['--stage', '3'], ['--stage=3'], ['--stag', '1']]) {
      const r = spawnSync(process.execPath, [AG_PREMARKET, ...args], {
        env: agEnv(root),
        encoding: 'utf8',
        timeout: 20_000,
      })
      assert.equal(r.status, 1, `[${args.join(' ')}] 잘못된 인자는 exit 1 이어야 한다 (실측 ${r.status})`)
      assert.match(`${r.stderr}`, /--stage|알 수 없는 인자/, `[${args.join(' ')}] 사유가 없다: ${r.stderr}`)
      assert.deepEqual(agSnapshot(stateDir), before, `[${args.join(' ')}] 인자 오류인데 state/ 가 바뀌었다`)
    }
  })

  // ── 소스: import 로 파이프라인이 돌면 안 된다(테스트가 KIS 200건을 쏜다) ────
  assert.match(
    agPremarketCode,
    /import\.meta\.url === pathToFileURL\(process\.argv\[1\]\)\.href/,
    'premarket.mjs 에 CLI 진입점 가드가 없다 — import 만으로 브리핑이 돈다',
  )
})

await check('G-AG2 2단계 진입 조건 fail-closed — stage1-missing · 어제 파일 · regime-mismatch · state/ 무변경', async () => {
  const stage1 = (date, regime) => JSON.stringify({ asOfDate: date, regime, candidates: [] })
  const regimeFile = (date, regime) => JSON.stringify({ asOfDate: date, regime, params: {} })
  const cases = [
    { name: '1단계 파일 없음', files: { 'regime.json': regimeFile(agToday, 'UPTREND') }, reason: /stage1-missing/ },
    {
      name: '1단계 파일이 어제 것',
      files: {
        [`premarket-stage1-${agYesterday}.json`]: stage1(agYesterday, 'UPTREND'),
        [`premarket-stage1-${agToday}.json`]: stage1(agYesterday, 'UPTREND'),
        'regime.json': regimeFile(agToday, 'UPTREND'),
      },
      reason: /stage1-missing/,
    },
    {
      name: '1단계 파일이 깨졌다',
      files: { [`premarket-stage1-${agToday}.json`]: '{ 반쪽', 'regime.json': regimeFile(agToday, 'UPTREND') },
      reason: /stage1-missing/,
    },
    {
      name: '국면이 1단계와 다르다',
      files: {
        [`premarket-stage1-${agToday}.json`]: stage1(agToday, 'UPTREND'),
        'regime.json': regimeFile(agToday, 'CORRECTION'),
      },
      reason: /regime-mismatch/,
    },
    {
      name: 'regime.json 이 어제 판정',
      files: {
        [`premarket-stage1-${agToday}.json`]: stage1(agToday, 'UPTREND'),
        'regime.json': regimeFile(agYesterday, 'UPTREND'),
      },
      reason: /regime-mismatch/,
    },
  ]
  for (const c of cases) {
    agWithRoot((root, stateDir) => {
      for (const [f, body] of Object.entries(c.files)) writeFileSync(join(stateDir, f), body)
      const before = agSnapshot(stateDir)
      const r = spawnSync(process.execPath, [AG_PREMARKET, '--stage', '2'], {
        env: agEnv(root),
        encoding: 'utf8',
        timeout: 30_000,
      })
      const out = `${r.stdout}\n${r.stderr}`
      assert.equal(r.status, 1, `[${c.name}] exit 1 이어야 한다 (실측 ${r.status}) — ${out.slice(0, 400)}`)
      assert.match(out, c.reason, `[${c.name}] 사유 문자열이 스펙과 다르다: ${out.slice(0, 400)}`)
      // ★ 핵심: 아무 파일도 쓰지 않는다. 계획·초안이 생기면 그날 동시호가 가격이 계획에 남는다.
      assert.deepEqual(agSnapshot(stateDir), before, `[${c.name}] 거부했는데 state/ 가 바뀌었다`)
      assert.ok(!existsSync(join(stateDir, `plan-${agToday}.json`)), `[${c.name}] 계획 파일이 생겼다`)
      assert.ok(!existsSync(join(stateDir, `plan-draft-${agToday}.json`)), `[${c.name}] 초안이 생겼다`)
    })
  }
})

await check('G-AG3 데몬 가동 중이면 스테이지와 무관하게 사전 점검에서 멈춘다 (§2.1-4 · 파일 무변경)', async () => {
  // `--stage=2` 도 실제 CLI 경로로 함께 잰다 — 파싱이 살아 있어야 이 가드에 도달한다.
  for (const args of [['--stage', '1'], ['--stage', '2'], ['--stage=2'], []]) {
    agWithRoot((root, stateDir) => {
      // 살아 있는 pid = 이 테스트 프로세스 자신.
      writeFileSync(join(stateDir, 'daemon.pid'), String(process.pid), { mode: 0o600 })
      writeFileSync(join(stateDir, `premarket-stage1-${agToday}.json`), JSON.stringify({ asOfDate: agToday, regime: 'UPTREND', candidates: [] }))
      writeFileSync(join(stateDir, 'regime.json'), JSON.stringify({ asOfDate: agToday, regime: 'UPTREND', params: {} }))
      const before = agSnapshot(stateDir)
      const r = spawnSync(process.execPath, [AG_PREMARKET, ...args], {
        env: agEnv(root),
        encoding: 'utf8',
        timeout: 30_000,
      })
      const out = `${r.stdout}\n${r.stderr}`
      assert.equal(r.status, 1, `[${args.join(' ') || '전체'}] 데몬 가동 중인데 exit ${r.status}`)
      assert.match(out, /데몬이 가동 중/, `[${args.join(' ') || '전체'}] 사유가 데몬이 아니다: ${out.slice(0, 300)}`)
      assert.match(out, /사전 점검/, `[${args.join(' ') || '전체'}] 사전 점검 단계에서 멈추지 않았다`)
      assert.deepEqual(agSnapshot(stateDir), before, `[${args.join(' ') || '전체'}] state/ 가 바뀌었다`)
    })
  }
})

check('G-AG4 전체 실행은 분기 두 벌이 아니다 — 1→2 순차 호출 · 데몬 가드가 첫머리 (소스)', () => {
  const idx = (s) => agPremarketCode.indexOf(s)
  assert.ok(idx('await runStage1(today, ctx)') > 0, '전체 실행이 runStage1 을 부르지 않는다')
  assert.ok(idx('await runStage2(today, ctx)') > 0, '전체 실행이 runStage2 를 부르지 않는다')
  assert.match(agPremarketCode, /stage === null \|\| stage === 1/, '전체 실행이 1단계를 건너뛴다')
  assert.match(agPremarketCode, /stage === null \|\| stage === 2/, '전체 실행이 2단계를 건너뛴다')
  // ★ 하위 스크립트 spawn 은 각 1건 — 스테이지별 분기가 두 벌이 되면 여기가 2 가 된다.
  for (const s of ['market-indicators.mjs', 'decide-regime.mjs', 'screen-candidates.mjs', 'build-plan.mjs', 'apply-plan.mjs']) {
    const n = (agPremarketCode.match(new RegExp(s.replace('.', '\\.'), 'g')) ?? []).length
    assert.equal(n, 1, `${s} 참조가 ${n}건이다 — 분기가 두 벌이 됐다`)
  }
  // 1단계 파일을 쓰는 곳도 한 곳뿐이고, **전체 실행도 그 경로를 지난다**(§2.1-2).
  assert.equal(
    (agPremarketCode.match(/writeJSON\(/g) ?? []).length,
    1,
    '상태 쓰기가 두 곳이다 — 원자적 쓰기 경로는 하나여야 한다',
  )
  // state/ 로 나가는 쓰기는 전부 writeJSON(임시파일 → rename)이다. fs 직접 쓰기는 임시
  // 디렉터리의 지표 이음매 1건뿐 — 상태가 아니라 파이프의 이음매다.
  assert.doesNotMatch(agPremarketCode, /writeFileSync\([^)]*statePath/, 'state/ 에 fs 직접 쓰기가 생겼다')
  const agFsWrites = agPremarketCode.match(/writeFileSync\(\w+/g) ?? []
  assert.deepEqual(agFsWrites, ['writeFileSync(indPath'], `fs 직접 쓰기가 늘었다: ${JSON.stringify(agFsWrites)}`)
  // 데몬 가드는 스테이지 분기보다 **앞**이다(세션 4 리뷰 차단 2 · 되돌리지 않는다).
  assert.ok(
    idx('runningDaemonPid()') > 0 && idx('runningDaemonPid()') < idx('await runStage1(today, ctx)'),
    '데몬 가동 검사가 스테이지 분기 뒤로 갔다 — 앞 단계가 regime.json 을 이미 갈아치운 뒤가 된다',
  )
  // PREMARKET_RESULT 의 기존 문자열 `stage` 를 숫자로 덮지 않는다(GUI 파서 회귀 금지 · §2.1-6).
  assert.match(agPremarketCode, /stageNo: 1/, '결과 줄에 스테이지 번호가 없다')
  assert.match(agPremarketCode, /stageNo: 2/, '결과 줄에 스테이지 번호가 없다')
  assert.match(agPremarketCode, /stage: '완료'/, '기존 stage 문자열 필드가 사라졌다 — GUI 파서 회귀')
})

await check('G-AG5 §2.2 전일 종가 대체 — 0·음수·null·NaN 이 전 종목 조용한 탈락을 만들지 않는다', async () => {
  // 종가가 전부 100 인 봉 → ma20 = 100. 옛 `??` 는 price=0 을 통과시켜 priceVsMA20Pct = -100 이
  // 되고 filterByRegime 이 전 종목을 버렸다(08:30 동시호가에서 실제로 열리는 경로).
  const fetchFn = async (_ticker, { to }) => {
    const y = Number(to.slice(0, 4))
    const m = Number(to.slice(4, 6))
    const d = Number(to.slice(6, 8))
    const base = new Date(Date.UTC(y, m - 1, d))
    return Array.from({ length: 40 }, (_, i) => {
      const dt = new Date(base.getTime() - i * 86400000)
      return {
        date: `${dt.getUTCFullYear()}${String(dt.getUTCMonth() + 1).padStart(2, '0')}${String(dt.getUTCDate()).padStart(2, '0')}`,
        open: 100,
        high: 101,
        low: 99,
        close: 100,
        volume: 1000,
      }
    })
  }
  for (const bad of [0, -1, null, undefined, NaN, '100']) {
    const r = await SCREEN.enrich({ ticker: '005930', price: bad, tradeValueRaw: 1000 }, { fetchFn })
    assert.equal(
      r.priceVsMA20Pct,
      0,
      `price=${String(bad)} 가 전일 종가로 대체되지 않았다 (실측 ${r.priceVsMA20Pct}) — 전 종목이 조용히 탈락한다`,
    )
    // ★ 이것이 결함의 정체다 — 대체가 없으면 priceVsMA20Pct = -100 이라 **전 종목이 탈락**한다.
    assert.equal(
      SCREEN.filterByRegime([r], 'SIDEWAYS').length,
      1,
      `price=${String(bad)} 가 SIDEWAYS 필터에서 탈락했다 — 조용한 전 종목 탈락 경로`,
    )
  }
  // 정상 값은 그대로 쓴다 — 대체가 정상 경로를 덮으면 순위가 거짓이 된다.
  const ok = await SCREEN.enrich({ ticker: '005930', price: 110, tradeValueRaw: 1000 }, { fetchFn })
  assert.equal(ok.priceVsMA20Pct, 10, `정상 현재가가 대체됐다 (실측 ${ok.priceVsMA20Pct})`)
  // 소스: `??` 로 되돌리면 0 이 다시 통과한다.
  assert.doesNotMatch(agScreenCode, /candidate\.price \?\? closes/, '`??` 대체가 되살아났다 — 0 이 통과한다')
  assert.match(agScreenCode, /전일 종가 대체 \$\{priceFallbacks\}/, '대체 건수 stderr 집계가 없다(§2.2)')
})

await check('G-AG6 §2.2.1 재무 워밍 — 예외 전파 0 · 히트/수집 분류 · 후보를 거르지 않는다 (값)', async () => {
  const startedAt = Date.now()
  const table = {
    '000001': { fetchedAt: startedAt - 86_400_000 }, // 캐시 히트
    '000002': { fetchedAt: startedAt + 5 }, // 이번 실행에서 수집
    '000003': { fetchedAt: startedAt + 5, incomplete: 'stability.totalEquity' }, // 미캐시 → 실패
    '000004': 'throw',
    '000005': null,
  }
  const fundamentalsOf = async (t) => {
    if (table[t] === 'throw') throw new Error('mock KIS 장애')
    return table[t]
  }
  const r = await SCREEN.warmFundamentals(Object.keys(table), { fundamentalsOf, startedAt })
  assert.deepEqual(r, { total: 5, hit: 1, collected: 1, failed: 3 }, `워밍 집계가 다르다: ${JSON.stringify(r)}`)

  // ★ 실패 모드 #19 — 전 종목이 던져도 **거부되지 않는다**(exit code 불변의 근거).
  const allThrow = await SCREEN.warmFundamentals(['000001', '000002'], {
    fundamentalsOf: async () => {
      throw new Error('mock')
    },
  })
  assert.deepEqual(allThrow, { total: 2, hit: 0, collected: 0, failed: 2 })

  // ★ 검증 0ⓐ 의 성질 — 같은 날 두 번째 실행은 전부 캐시 히트(수집 0 · KIS 0건).
  const second = await SCREEN.warmFundamentals(['000001', '000002'], {
    fundamentalsOf: async () => ({ fetchedAt: Date.now() - 3_600_000 }),
  })
  assert.equal(second.collected, 0, '캐시 히트가 수집으로 잡힌다 — 2회차 stderr 가 거짓이 된다')
  assert.equal(second.hit, 2)

  // ★ 워밍은 **후보를 거르지 않는다** — 반환값에 종목 목록이 없다(재무 D 게이트 소유자는 build-plan).
  assert.deepEqual(Object.keys(r).sort(), ['collected', 'failed', 'hit', 'total'])
})

check('G-AG7 §2.2.1 배치·소유권 (소스) — stdout 뒤 · refresh 금지 · 새 프로세스 0건 · premarket 은 재무를 모른다', () => {
  // ⓓ 위치: 산출물이 먼저 확정되어야 워밍 실패가 선발 결과를 죽이지 못한다.
  //    **진짜 줄바꿈 기준**으로 자른 문자열 위치 비교다(이스케이프하면 indexOf 가 -1 이라 단언이 죽는다).
  const outIdx = agScreenCode.indexOf('process.stdout.write(JSON.stringify(out')
  const warmIdx = agScreenCode.indexOf('await warmFundamentals(top.map(')
  assert.ok(outIdx > 0, 'stdout 산출물 출력 지점을 찾지 못했다 — 이 게이트가 무력화됐다')
  assert.ok(warmIdx > 0, '워밍 호출 지점을 찾지 못했다(대상이 top 이 아니다?)')
  assert.ok(warmIdx > outIdx, '워밍이 stdout 출력보다 앞이다 — 워밍 지연·예외가 선발 결과를 죽인다')
  // 대상은 후보(≤LIMIT)뿐 — pool 전체(60×6=360건)로 넓히지 않는다.
  assert.doesNotMatch(agScreenCode, /warmFundamentals\(pools/, '워밍 대상이 pool 전체다 — KIS 360건')
  // refresh 금지 — 매일 전 종목 재수집이면 KIS 90건/일이 상설로 늘어난다(제0원칙).
  assert.equal((agScreenCode.match(/refresh:\s*true/g) ?? []).length, 0, '`refresh: true` 가 들어갔다')
  // 소유자는 이 프로세스 하나 — 새 프로세스를 띄우면 limiter 가 갈라져 EGW00201.
  assert.doesNotMatch(agScreenCode, /child_process|spawnSync?\(/, 'screen-candidates 가 프로세스를 띄운다')
  assert.equal(
    (agScreenCode.match(/from '\.\/financial-snapshot\.mjs'/g) ?? []).length,
    1,
    '재무 import 가 1건이 아니다',
  )
  // 워밍 뒤에는 산출물을 다시 만지지 않는다 — 결과로 후보를 거르면 게이트가 두 벌이 된다.
  const tail = agScreenCode.slice(warmIdx)
  assert.doesNotMatch(tail, /top\s*=|out\.candidates|\.filter\(/, '워밍 결과가 후보를 거른다(§4 불변식)')
  // premarket 은 spawn 오케스트레이터다 — KIS 를 직접 부르지 않는다.
  assert.doesNotMatch(agPremarketCode, /financial-snapshot|getFundamentals/, 'premarket 이 재무를 직접 부른다')
  // BH R2 — 종료 코드 상수 `EXIT_TRANSIENT` **하나만** auth.mjs 에서 받는 것은 허용한다(정의 한 벌 · G-BH5 ⓒ).
  //   그 한 줄을 정확히 지운 뒤 잰다 — 다른 이름이 import 에 끼면 줄이 안 지워져 여기서 빨개진다.
  const agPmNoExitImport = agPremarketCode.replace("import { EXIT_TRANSIENT } from '../engine/kis/auth.mjs'", '')
  assert.doesNotMatch(agPmNoExitImport, /kis\/(quote|auth|order)\.mjs/, 'premarket 이 KIS API 를 직접 부른다')
  assert.doesNotMatch(agPremarketCode, /\bgetToken\b|\bkisConfig\b|\bgetPrice\b/, 'premarket 이 KIS 호출 함수를 쓴다')
  // 프로세스 경계에는 limiter 가 없다 — 단계 간격은 유지한다(§2.1-5).
  assert.match(agPremarketCode, /const STAGE_GAP_MS = Math\.max\(1500, Math\.ceil\(CALL_GAP_MS \* 1\.2\)\)/, 'STAGE_GAP_MS 가 사라졌다')
})

await check('G-AG8 DOWNTREND — 락 앞에서 반환 · 워밍 0건 · asOfDate 는 KST(UTC 날짜 회귀 잠금)', async () => {
  agWithRoot((root, stateDir) => {
    // ★ **살아 있는 편성 락을 미리 깔아 둔다.** 예전 단언(`!existsSync(build-plan.pid)`)은
    //   죽어 있었다 — `acquireBuildPlanLock` 이 `process.on('exit')` 로 지우므로 spawnSync
    //   반환 시점엔 **언제나** 파일이 없다(흔적은 관측 불가능하다). 여기서는 성질을 잰다:
    //   조기 반환이 락 **뒤**로 밀리면 acquireBuildPlanLock 이 "이미 실행 중" 으로 던져 exit 1 이다.
    writeFileSync(join(stateDir, 'build-plan.pid'), String(process.pid), { mode: 0o600 })
    const r = spawnSync(process.execPath, [AG_SCREEN, '--regime', 'DOWNTREND'], {
      env: agEnv(root),
      encoding: 'utf8',
      timeout: 20_000,
    })
    assert.equal(
      r.status,
      0,
      `편성 락이 살아 있어도 DOWNTREND 는 락 앞에서 반환해야 한다 (실측 exit ${r.status}): ${r.stderr}`,
    )
    const j = JSON.parse(r.stdout)
    assert.deepEqual(j.candidates, [], 'DOWNTREND 에 후보가 나왔다 — 운영규칙 3')
    // ★ UTC 회귀: 08:30 KST 는 UTC 로 전날 23:30 이다. 어제 날짜를 쓰면 2단계가 매번
    //   stage1-missing 으로 막혀 DOWNTREND 날의 빈 계획이 만들어지지 않는다(§5).
    assert.equal(j.asOfDate, agToday, `asOfDate 가 KST 오늘이 아니다 (실측 ${j.asOfDate})`)
    assert.doesNotMatch(`${r.stderr}`, /재무 워밍/, 'DOWNTREND 인데 워밍이 돌았다(§2.2.1 규칙 8)')
    // 남의 락을 건드리지 않았는가 — 소유자 검사 없이 release 하면 남의 편성이 두 벌로 돈다.
    assert.equal(
      readFileSync(join(stateDir, 'build-plan.pid'), 'utf8'),
      String(process.pid),
      'DOWNTREND 실행이 남의 편성 락을 덮거나 지웠다',
    )
  })
  assert.doesNotMatch(
    agScreenCode,
    /new Date\(\)\.toISOString\(\)/,
    'UTC 날짜 계산이 되살아났다 — KST 소유자는 engine/calendar.mjs::kstParts 하나다',
  )
})

// ---------------------------------------------------------------------------
// 후보 AG T2 — 가격 양성 확인 가드 (스펙 §0.3 · §2.4 · 실패 모드 #9·#10)
//
// 닫는 결함: 09:03 에도 시세가 죽어 있는 날(지연 개장 · 종목 단위 거래정지·VI · 시장 전체
//            조치)에 **어제 종가로 오늘 손절선이 잡히는** 경로. 2단계 분리만으로는 빈도만
//            낮아지고 남는다. 08:35·08:50 의 `stck_prpr` 이 전일 종가라는 것은 T0 4거래일
//            실측이고(무예외), 판별자는 `stck_oprc > 0` **단독**이다.
//
// 재는 것 셋 — 하나라도 빠지면 다음 세션이 모르고 깬다:
//   ⓐ 판정 자체(값) — 순수 함수라 값으로 잰다. 거래량 축이 섞이지 않은 것도 **값으로** 잰다.
//   ⓑ 호출부 배선(구조) — 값 단언은 함수만 보고 "그게 실제로 불리는가" 를 못 본다.
//   ⓒ 주입(성질) — 08:30 구간 시세를 스텁 KIS 로 먹여 **실제로 제외/거부되는지** 본다.
//      소스 단언이 통과하면서도 가드가 죽어 있는 경우는 여기서만 잡힌다.
// ---------------------------------------------------------------------------
console.log('\n후보 AG T2 — 가격 양성 확인 가드 (G-AG9~G-AG12)')

const AG_BUILD = join(REPO_ROOT_PATH, 'scripts', 'build-plan.mjs')
const AG_APPLY = join(REPO_ROOT_PATH, 'scripts', 'apply-plan.mjs')
const agBuildCode = agStripComments(readFileSync(AG_BUILD, 'utf8'))
const agApplyCode = agStripComments(readFileSync(AG_APPLY, 'utf8'))

/**
 * KIS 시세가 들어오는 지점마다 **그 뒤 구간**을 잘라 준다 — 그 경계가 곧 *"이 시세로 무엇을
 * 하기 전에 무엇을 검사하는가"* 의 경계다. 호출부는 잘린 구간의 `indexOf` 에 **`> 0` 선행
 * 단언**을 단다(-1 이면 검사 대상이 뒤엉켜 단언이 초록인 채로 죽는다).
 */
const agQuoteSegments = (code) => {
  // `getPriceRetryOnce`(BE) 는 build-plan 의 시세 지점 래퍼다 — 같은 지점으로 센다.
  const marks = [...code.matchAll(/await getPrice(?:RetryOnce)?\(/g)].map((m) => m.index)
  return marks.map((start, n) => code.slice(start, marks[n + 1] ?? code.length))
}

/**
 * KIS 스텁. **주입 검증이 실제 KIS 를 부르면 안 된다** — 08:30 구간은 하루 30분뿐이라
 * 재현할 수 없고, 게이트는 휴장일에도 같은 답을 내야 한다. `KIS_BASE_URL` 하나로 전 경로가 갈린다.
 * ★ 자식은 **비동기로** 띄운다 — `spawnSync` 는 이벤트 루프를 막아 이 서버가 응답하지 못한다.
 * BE-2 — `outputOf(ticker, n)` 의 `n` 은 **그 종목의 n번째 시세 요청**(1부터)이고, 반환이
 *   `{ __httpStatus }` 면 그 상태로 응답한다(일시 오류 모사). `quoteHits` 가 종목별 요청 수다 —
 *   재시도 단언은 출력이 아니라 **서버가 실제로 받은 요청 수**로 잰다(스텁 거짓 초록 방지).
 */
const agStubKis = async (outputOf) => {
  const quoteHits = new Map()
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const json = (body, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (url.pathname === '/oauth2/tokenP') return json({ access_token: 'gate-stub', expires_in: 86_400 })
    if (url.pathname.endsWith('/trading/inquire-psbl-order')) {
      return json({ rt_cd: '0', output: { ord_psbl_cash: '100000000' } })
    }
    if (url.pathname.endsWith('/quotations/inquire-price')) {
      const t = url.searchParams.get('fid_input_iscd')
      const n = (quoteHits.get(t) ?? 0) + 1
      quoteHits.set(t, n)
      const o = outputOf(t, n)
      if (o?.__httpStatus) return json({}, o.__httpStatus)
      return o ? json({ rt_cd: '0', output: o }) : json({ rt_cd: '1', msg1: '스텁 미등록 종목' })
    }
    res.writeHead(404)
    res.end('{}')
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    quoteHits,
    close: () => new Promise((r) => server.close(r)),
  }
}

/** 스텁 전용 env. ★ `KIS_BASE_URL` 을 **항상** 덮어쓴다 — 빠지면 게이트가 실계좌를 친다. */
const agStubEnv = (root, baseUrl) => ({
  ...process.env,
  STOCK_ROOT: root,
  // 토큰 캐시(`auth.mjs` 의 `join(tmpdir(), …)`)를 임시 루트 안으로 격리한다 — 안 하면 스텁 실행이
  // **실제** `kis-token-cache.json` 에 스텁 항목을 read-modify-write 로 써서, 데몬의 토큰 재발급과
  // 겹치면 실 항목이 유실될 수 있다(BE-2 리뷰 권고 · G-BE2 와 같은 규약). 루트는 호출부가 지운다.
  TEMP: root,
  TMP: root,
  TMPDIR: root,
  KIS_BASE_URL: baseUrl,
  KIS_APP_KEY: 'gate-stub',
  KIS_APP_SECRET: 'gate-stub',
  KIS_CANO: '50000000',
  KIS_ACNT_PRDT_CD: '01',
  TRADING_MODE: 'paper',
  TELEGRAM_BOT_TOKEN: '',
  TELEGRAM_CHAT_ID: '',
})

const agRun = (args, env, timeoutMs = 90_000) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, args, { env })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, out })
    })
  })

/**
 * 08:30 동시호가 모사 (T0 4거래일 실측 그대로): `stck_prpr === 전일 종가` · **`stck_oprc = 0`**.
 * ★ `acml_vol` 은 **0이 아니다**(09-15 08:35 의 27·209·40 유형). 거래량을 보는 판정이라면
 *   이 시세를 라이브로 오인한다 — 값이 0이 아닌 것이 이 픽스처의 요점이다.
 */
const agDeadQuote = (price) => ({
  stck_prpr: String(price),
  stck_prdy_clpr: String(price),
  stck_oprc: '0',
  acml_vol: '209',
  prdy_ctrt: '0.00',
  mrkt_warn_cls_code: '00',
  mang_issu_cls_code: 'N',
  temp_stop_yn: 'N',
  sltr_yn: 'N',
  invt_caful_yn: 'N',
  short_over_yn: 'N',
  hts_avls: '3000000',
  rprs_mrkt_kor_name: 'KOSPI',
})

check('G-AG9 quoteIsLive — 시가 단독 판정 · 부재/비유한값 거부 · 거래량 축 0건 (값 + 함수 본문)', () => {
  // ── 값: §7 T2 검증 1 ───────────────────────────────────────────────────────
  assert.equal(quoteIsLive({ open: 248000 }), true, '정규장 시가를 거부했다 — 그날 전 종목이 탈락한다')
  assert.equal(quoteIsLive({ open: 0 }), false, '동시호가(시가 0)를 통과시켰다 — 어제 종가로 손절선이 잡힌다')
  assert.equal(quoteIsLive({ open: null }), false, 'null 통과 (engine/kis/quote.mjs 의 num 은 결측을 null 로 준다)')
  assert.equal(quoteIsLive({}), false, '필드 부재를 통과시켰다 — fail-closed 방향이 뒤집혔다')
  assert.equal(quoteIsLive({ open: undefined }), false, 'undefined 를 통과시켰다')
  assert.equal(quoteIsLive({ open: NaN }), false, 'NaN 을 통과시켰다')
  assert.equal(quoteIsLive({ open: -1 }), false, '음수를 통과시켰다')
  assert.equal(quoteIsLive(null), false, '응답이 통째로 없을 때 던지거나 통과시켰다')
  assert.equal(quoteIsLive(undefined), false, '응답이 통째로 없을 때 던지거나 통과시켰다')
  // ★ 이 두 건이 "거래량 축이 섞이지 않았다" 를 **값으로** 잰다 — T0 3차 판정 3의 실측 쌍이다.
  //   09-15 08:35(죽은 시각)은 acml_vol 이 27·209·40, 09-18 08:35 은 전 종목 0 이었다.
  //   AND 로 두면 아래 두 번째가, OR 로 두면 첫 번째가 깨진다.
  assert.equal(quoteIsLive({ open: 0, volume: 209 }), false, '거래량으로 죽은 시각을 라이브로 판정했다(09-15 유형)')
  assert.equal(quoteIsLive({ open: 248000, volume: 0 }), true, '거래량 0 을 이유로 정규장 시세를 버렸다(09-18 유형)')

  // ── 소스: 함수 **본문**에 거래량 축이 없다 (경계는 진짜 줄바꿈) ────────────
  const fnStart = agBuildCode.indexOf('export function quoteIsLive(')
  assert.ok(fnStart > 0, 'build-plan 이 quoteIsLive 를 export 하지 않는다 — apply-plan 의 import 가 링크 시점에 죽는다')
  const fnEnd = agBuildCode.indexOf('\n}', fnStart)
  assert.ok(fnEnd > fnStart, '함수 끝을 못 찾았다 — 구분자가 어긋나면 검사 대상이 파일 전체가 되어 단언이 초록인 채 죽는다')
  const body = agBuildCode.slice(fnStart, fnEnd)
  assert.match(body, /open/, 'quoteIsLive 가 시가를 보지 않는다')
  assert.doesNotMatch(
    body,
    /volume|acml_vol/,
    'quoteIsLive 에 거래량 축이 들어왔다 — 날짜가 값을 뒤집는다(T0 3차 판정 3). 축이 하나뿐이면 조합할 이유가 없다',
  )
  assert.doesNotMatch(body, /new_mkop_cls_code/, '장운영구분은 KIS 응답에 존재하지 않는다(4거래일 전 관측)')
})

check('G-AG10 배선(소스) — 직접 호출 시세 지점마다 quoteIsLive 가 priceIsSane 앞에 선다', () => {
  // build-plan: 코어(③ §4.1)와 새틀라이트 두 경로다. **한 곳만 막으면 코어가 뚫린다.**
  const segs = agQuoteSegments(agBuildCode)
  assert.ok(segs.length >= 2, `build-plan 의 KIS 시세 지점이 ${segs.length}곳이다 — 두 경로가 보이지 않는다`)

  // ⚠️ 위 구간 단언은 `await getPrice(` 형태만 본다 — **주입형(DI) 경로는 대상이 아니다.**
  // 현재 1건 = `computeCoreReservedByHoldings`(`:619`)이고 **의도적 면제**다(T2 리뷰 판정 ⓒ):
  // 그 경로는 보유 코어의 예산 점유분에 **값을 매길 뿐 선을 긋지 않고**(소비처는
  // `coreNewEntryCapKRW` 하나), 밤샘 보유분에는 전일 종가가 **올바른 mark** 이며, 가드를 넣어도
  // `lastPrice` 신선 분기는 `getQuote` 를 아예 부르지 않아 차단이 파일 신선도에 좌우된다.
  // ⛔ 수를 늘리려거든 **가드 필요 여부를 먼저 판정하라** — 늘어난 경로는 이 게이트가 못 본다.
  assert.equal(
    // BE 재시도 헬퍼 본문의 `getQuote` 는 시세 지점이 아니라 위 2곳의 래퍼 안쪽이라 뺀다.
    [...agBuildCode.replace(/export async function getPriceRetryOnce\([\s\S]*?\r?\n\}\r?\n/, '').matchAll(/await getQuote\(/g)].length,
    1,
    '주입형 시세 경로가 늘었다 — G-AG10 의 구간 단언은 이 형태를 보지 못한다',
  )
  segs.forEach((seg, n) => {
    const gi = seg.indexOf('quoteIsLive(')
    const pi = seg.indexOf('priceIsSane(')
    assert.ok(gi > 0, `build-plan 시세 지점 #${n + 1} 에 가드가 없다 — 그 경로로 어제 종가가 계획에 들어간다`)
    assert.ok(pi > 0, `build-plan 시세 지점 #${n + 1} 에서 priceIsSane 이 사라졌다 — 배치 기준점이 없어졌다`)
    // 순서가 뒤집히면 "가격 이상치" 사유가 "시가 미형성" 을 가린다. 동시호가 값은 전일 종가라
    // priceIsSane 을 **항상 통과**하므로, 뒤에 두면 가드는 여전히 돌지만 진단이 흐려진다.
    assert.ok(gi < pi, `build-plan 시세 지점 #${n + 1}: 가드가 priceIsSane 뒤에 있다 (§2.4 는 **직전**을 요구한다)`)
    const guard = seg.slice(gi, pi)
    // AV(G-AV1 ⓒ) — 집계 요구를 **사유 코드까지** 잰다. `skipped.push(` 로 되돌리거나 다른 코드를
    //   달면(시가 미형성이 "가격 이상치" 로 세어진다) 실패 알림이 "시간 탓" 을 "살 게 없다" 로 읽힌다.
    assert.match(guard, /pushSkip\([^)]*'QUOTE_NOT_LIVE'/, `build-plan 시세 지점 #${n + 1}: 제외 사유가 QUOTE_NOT_LIVE 로 집계되지 않는다 — 조용한 탈락·오분류다`)
    assert.match(guard, /continue/, `build-plan 시세 지점 #${n + 1}: 가드가 걸려도 그 후보가 계속 진행된다`)
  })

  // apply-plan: 정의는 **한 벌**이다. 사본이 생기면 게이트가 잠근 정의와 갈라진다.
  assert.match(
    agApplyCode,
    /import \{[^}]*\bquoteIsLive\b[^}]*\} from '\.\/build-plan\.mjs'/,
    'apply-plan 이 quoteIsLive 를 build-plan 에서 import 하지 않는다 — 사본을 만들었는지 확인하라',
  )
  assert.doesNotMatch(agApplyCode, /function quoteIsLive/, 'apply-plan 에 quoteIsLive 사본이 생겼다')
  const applySegs = agQuoteSegments(agApplyCode)
  assert.ok(applySegs.length > 0, 'apply-plan 의 시세 sanity 루프에서 KIS 호출이 사라졌다')
  applySegs.forEach((seg, n) => {
    const gi = seg.indexOf('quoteIsLive(')
    const pi = seg.indexOf('priceIsSane(')
    assert.ok(gi > 0, `apply-plan 시세 지점 #${n + 1} 에 가드가 없다`)
    assert.ok(pi > 0, `apply-plan 시세 지점 #${n + 1} 에서 priceIsSane 이 사라졌다`)
    assert.ok(gi < pi, `apply-plan 시세 지점 #${n + 1}: 가드가 priceIsSane 뒤에 있다`)
    // ★ 거동이 build-plan 과 **다르다** — 조용한 제외가 아니라 **draft 전체 거부**다.
    assert.match(
      seg.slice(gi, pi),
      /push\(/,
      `apply-plan 시세 지점 #${n + 1}: 가드 실패가 errors 로 올라가지 않는다 — 죽은 시세가 통과한다`,
    )
  })
})

/** 자식 출력에서 **마지막** `PREMARKET_RESULT` 줄을 읽는다(GUI 파서와 같은 규약) · 없으면 null. */
const avResultOf = (out) => {
  const line = String(out).split(/\r?\n/).filter((l) => l.startsWith('PREMARKET_RESULT ')).pop()
  return line ? JSON.parse(line.slice('PREMARKET_RESULT '.length)) : null
}
/** G-AV1 ⓕ 가 "ⓔ 와 다른 문구" 를 값으로 대조하려고 G-AG11 의 실패 사유를 받아 둔다. */
let avDeadReason = null

await check('G-AG11 주입 — 08:30 시세는 코어·새틀라이트 두 경로에서 제외되고 premarket 이 실패로 접는다', async () => {
  const root = mkdtempSync(join(tmpdir(), 'gate-ag-t2-build-'))
  // 코어 후보 005930(팩터 스냅샷) · 새틀라이트 후보 000660(1단계 후보 파일). 둘 다 죽은 시세다.
  const stub = await agStubKis((t) =>
    t === '005930' ? agDeadQuote(70_000) : t === '000660' ? agDeadQuote(60_000) : null,
  )
  try {
    const stateDir = join(root, 'state')
    mkdirSync(stateDir, { recursive: true })
    mkdirSync(join(root, 'cache', 'factors'), { recursive: true })
    writeFileSync(
      join(stateDir, 'regime.json'),
      JSON.stringify({ asOfDate: agToday, regime: 'SIDEWAYS', params: { allowNewEntry: true, maxPositions: 3 } }),
    )
    // ★ 규칙 없는 커스텀 전략 — matchesCandidate 가 fail-open(true)이라 지표 픽스처 없이
    //   후보가 배정된다. 시드 전략을 쓰면 후보가 **지표 조건**에서 먼저 떨어져, 이 테스트가
    //   가드와 무관한 이유로 초록이 된다(측정 대상이 바뀐다).
    writeFileSync(
      join(stateDir, 'strategies.json'),
      JSON.stringify({
        updatedAt: new Date().toISOString(),
        strategies: {
          ...SEED_STRATEGIES,
          'gate-ag-probe': {
            strategy_key: 'gate-ag-probe',
            display_name: 'T2 주입 프로브',
            max_positions: 3,
            position_size_pct: 8,
            stop_loss_pct: -5,
            take_profit_1_pct: 5,
            take_profit_2_pct: 10,
            trailing_stop_pct: 2,
            max_daily_loss_pct: -5,
            allow_new_entry: true,
            allowed_regimes: ['SIDEWAYS'],
            active: true,
          },
        },
      }),
    )
    writeFileSync(
      join(stateDir, 'settings.json'),
      JSON.stringify({
        updatedAt: new Date().toISOString(),
        settings: { ...SEED_SETTINGS, sideways_strategy_keys: ['gate-ag-probe'] },
      }),
    )
    writeFileSync(
      join(root, 'cache', 'factors', 'latest.json'),
      JSON.stringify({
        monthKey: agToday.slice(0, 7),
        consumedOnDate: null,
        forcedRebalance: true,
        coreScoring: { monthKey: agToday.slice(0, 7) },
        weights: {},
        scored: [{ ticker: '005930', factorScore: 1, factorRank: 1 }],
      }),
    )
    writeFileSync(
      join(stateDir, `premarket-stage1-${agToday}.json`),
      JSON.stringify({
        asOfDate: agToday,
        regime: 'SIDEWAYS',
        candidates: [{ ticker: '000660', name: 'SK하이닉스', market: 'KOSPI' }],
      }),
    )

    const r = await agRun([AG_PREMARKET, '--stage', '2'], agStubEnv(root, stub.url))
    // ⓐ 두 경로가 **각각** 이 가드로 떨어졌는가 — 사유를 안 재면 "배정 실패"·"시세 조회 실패"
    //    같은 다른 이유로 0건이 된 것을 그대로 통과시킨다(측정 대상이 바뀐다).
    assert.match(r.out, /005930 코어 시가 미형성/, `코어 경로가 가드를 지나지 않았다: ${r.out.slice(-1500)}`)
    assert.match(r.out, /000660 시가 미형성/, `새틀라이트 경로가 가드를 지나지 않았다: ${r.out.slice(-1500)}`)
    // ⓑ 초안 집계 — inputs > 0 이어야 premarket 의 접기 규칙이 발동한다.
    const draft = JSON.parse(readFileSync(join(stateDir, `plan-draft-${agToday}.json`), 'utf8'))
    assert.ok(draft.screening.inputs > 0, '후보가 0건으로 들어갔다 — 이 픽스처는 접기 규칙을 재지 못한다')
    assert.equal(draft.screening.accepted, 0, `죽은 시세로 만든 후보가 채택됐다: ${JSON.stringify(draft.screening)}`)
    assert.ok(draft.screening.skipped >= 2, `제외 집계가 2건 미만이다: ${JSON.stringify(draft.screening)}`)
    // ⓒ premarket 이 **실패로 접는다** — 판정은 exit code 로만 한다(문구 grep 은 거짓 양성).
    assert.equal(r.code, 1, `2단계가 exit 1 로 끝나지 않았다 (실측 ${r.code}): ${r.out.slice(-1500)}`)
    // G-AV1 ⓔ — 초안 집계가 **시가 미형성 단독**이고 실패 사유가 그것을 말한다(stderr 지시 0건).
    assert.deepEqual(
      draft.screening.reasons,
      [{ code: 'QUOTE_NOT_LIVE', label: '시가 미형성(정규장 체결 전 시세)', count: draft.screening.skipped }],
      `G-AV1 ⓔ 사유 집계가 QUOTE_NOT_LIVE 단독이 아니다: ${JSON.stringify(draft.screening)}`,
    )
    const res = avResultOf(r.out)
    assert.ok(res, `G-AV1 ⓔ PREMARKET_RESULT 줄이 없다: ${r.out.slice(-800)}`)
    assert.match(res.reason, /시가 미형성/, `G-AV1 ⓔ 실패 사유에 게이트 라벨이 없다: ${res.reason}`)
    assert.doesNotMatch(res.reason, /stderr/, `G-AV1 ⓔ 실패 사유가 여전히 stderr 를 가리킨다: ${res.reason}`)
    avDeadReason = res.reason
    // ⓓ 계획 미생성 — 어제 종가로 만든 손절선이 state 에 남으면 데몬이 그것으로 감시한다.
    assert.equal(existsSync(join(stateDir, `plan-${agToday}.json`)), false, '계획 파일이 만들어졌다')
  } finally {
    await stub.close()
    rmSync(root, { recursive: true, force: true })
  }
})

/** G-AG12·G-BE4 공용 초안 — **새틀라이트만**(코어 없음 → `cache/factors` `consumedOnDate` 무접촉). */
const agApplyDraft = {
  asOfDate: agToday,
  regime: 'SIDEWAYS',
  cashKRW: 100_000_000,
  capitalPlan: {
    baseEquityKRW: 100_000_000,
    corePct: 40,
    satellitePct: 60,
    coreBudgetKRW: 40_000_000,
    satelliteBudgetKRW: 60_000_000,
    regimeMultiplier: 1.0,
    coreExposureCapKRW: 40_000_000,
    regimeSatelliteCapKRW: 60_000_000,
    regimeMaxPositions: 3,
    regimeExposurePct: 100,
    unsetFallback: false,
    coreReservedByHoldings: 0,
    coreNewEntryCapKRW: 40_000_000,
    coreCycleSkipped: false,
  },
  warnings: [],
  candidates: [
    {
      ticker: '005930',
      name: '삼성전자',
      market: 'KOSPI',
      capitalBucket: 'satellite',
      strategyKey: 'rsi2-pullback',
      budgetKRW: 10_000_000,
      conviction: 'MEDIUM',
      riskReward: 2.0,
      entry: {
        mode: 'LIMIT_ON_DIP',
        minPrice: 64_400,
        maxPrice: 70_700,
        splits: [{ price: 68_600, pctOfBudget: 100 }],
      },
      stopLoss: { price: 63_000, pct: -8 },
      takeProfit: [{ price: 80_500, pct: 15, sellPctOfPosition: 100 }],
    },
  ],
}

// ★ STOCK_ROOT 를 임시 디렉터리로 돌린다 — 통과 케이스가 **실제** state/plan-<오늘>.json 을
//   저장하고, 코어가 담긴 계획이면 cache/factors 의 consumedOnDate 까지 찍는다.
const agRunApply = async (outputOf) => {
  const root = seedStrategiesFile(mkdtempSync(join(tmpdir(), 'gate-ag-t2-apply-')))
  const stub = await agStubKis(outputOf)
  const draftPath = join(root, 'draft.json')
  writeFileSync(draftPath, JSON.stringify(agApplyDraft))
  try {
    const r = await agRun([AG_APPLY, draftPath, '--no-cash-check'], agStubEnv(root, stub.url))
    return { ...r, saved: existsSync(join(root, 'state', `plan-${agToday}.json`)), quoteHits: stub.quoteHits }
  } finally {
    await stub.close()
    rmSync(root, { recursive: true, force: true })
  }
}

await check('G-AG12 주입 — apply-plan 은 draft 전체를 거부하고 파일을 만들지 않는다 (시가>0 은 통과)', async () => {
  // ⓐ 죽은 시세 → errors 에 사유가 실리고 **파일 미생성**
  const dead = await agRunApply((t) => (t === '005930' ? agDeadQuote(68_600) : null))
  assert.match(dead.out, /시가 미형성/, `거부 사유가 없다: ${dead.out.slice(-1500)}`)
  assert.equal(dead.code, 1, `exit 1 이어야 한다 (실측 ${dead.code}): ${dead.out.slice(-1500)}`)
  assert.equal(dead.saved, false, 'plan 파일이 저장됐다 — 어제 종가로 만든 손절선을 데몬이 읽는다')

  // ⓑ 대조군: 시가가 형성된 같은 시세는 **이 가드를 지난다**(뒤의 상태 게이트에서 걸린다).
  //    가드가 true 상수면 ⓐ 가, 전 시세를 거부하면 ⓑ 가 깨진다 — 두 방향을 함께 잠근다.
  const live = await agRunApply((t) =>
    t === '005930'
      ? { ...agDeadQuote(68_600), stck_oprc: '68600', acml_vol: '0', mang_issu_cls_code: 'Y' }
      : null,
  )
  assert.doesNotMatch(live.out, /시가 미형성/, `시가가 형성된 시세를 가드가 거부했다: ${live.out.slice(-1500)}`)
  assert.match(live.out, /관리종목/, `가드 뒤의 상태 게이트에 도달하지 못했다: ${live.out.slice(-1500)}`)
})


// ---------------------------------------------------------------------------
// 후보 AG T3 — 아침 순서 상수 · 스테이지 매핑 (G-AG13 · G-AG17)
//
// 잠그는 것: **시각 네 개의 순서**다. 하나만 움직이면 조용히 망가진다 —
//   · 2단계 ≥ 자동 START  → 매 거래일 2단계가 `blocked` = 신규 진입 영구 0
//   · 지연 상한 ≤ 자동 START → 발화 즉시 상한 도달 = 지연 경로가 통째로 죽는다
// ⛔ 리터럴 grep 으로 접지 않는다 — **분 단위 값으로 잰다**(§2.7.2).
// ---------------------------------------------------------------------------
console.log('\n후보 AG T3 — GUI 트리거 2슬롯 + 자동 START 순서 (G-AG13 · G-AG17)')

const AG_PREMARKET_TS = join(REPO_ROOT_PATH, 'gui', 'main', 'premarket.ts')
const AG_DAEMON_CTL_TS = join(REPO_ROOT_PATH, 'gui', 'main', 'daemonControl.ts')
const agPremarketTsCode = agStripComments(readFileSync(AG_PREMARKET_TS, 'utf8'))
const agDaemonCtlCode = agStripComments(readFileSync(AG_DAEMON_CTL_TS, 'utf8'))
/** `HH:MM` → 분. 부등식은 문자열이 아니라 이 값으로 잰다. */
const agMinutesOf = (hhmm) => {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm)
  assert.ok(m, `시각 형식이 아니다: ${hhmm}`)
  return Number(m[1]) * 60 + Number(m[2])
}

check('G-AG13 아침 순서 상수 — 1단계 < 2단계 < 자동 START < 지연 상한 (분 단위 값 · §2.7.2)', () => {
  const stageDecl = /const STAGE_TIMES = \[([^\]]*)\] as const/.exec(agPremarketTsCode)
  assert.ok(stageDecl, 'premarket.ts 에 STAGE_TIMES 선언이 없다 — 스테이지↔시각 매핑의 원천이다')
  const stageTimes = stageDecl[1].match(/\d{2}:\d{2}/g) ?? []
  assert.deepEqual(stageTimes, ['08:30', '09:03'],
    `스테이지 시각이 확정값과 다르다: ${JSON.stringify(stageTimes)} (1단계 08:30 · 2단계 09:03)`)

  const startDecl = /const AUTO_START_TIMES: readonly string\[\] = \[([^\]]*)\]/.exec(agDaemonCtlCode)
  assert.ok(startDecl, 'daemonControl.ts 에 AUTO_START_TIMES 선언이 없다')
  const startTimes = startDecl[1].match(/\d{2}:\d{2}/g) ?? []
  assert.deepEqual(startTimes, ['09:05'],
    `자동 START 시각이 확정값과 다르다: ${JSON.stringify(startTimes)} (09:05 · 옛 08:50 이면 2단계가 매일 blocked)`)

  const dlDecl = /const AUTO_START_DEFER_DEADLINE_MIN = (\d+) \* 60 \+ (\d+)/.exec(agDaemonCtlCode)
  assert.ok(dlDecl, 'AUTO_START_DEFER_DEADLINE_MIN 이 `h * 60 + m` 형태가 아니다 — 09:00 그대로일 가능성')
  const deadlineMin = Number(dlDecl[1]) * 60 + Number(dlDecl[2])
  assert.equal(deadlineMin, agMinutesOf('09:20'), `지연 상한이 09:20 이 아니다 (${deadlineMin}분)`)

  const [s1, s2, start] = [stageTimes[0], stageTimes[1], startTimes[0]].map(agMinutesOf)
  assert.ok(s1 < s2, `1단계(${s1})가 2단계(${s2}) 뒤다 — 가격 확정이 선발보다 앞선다`)
  assert.ok(s2 < start, `2단계(${s2}) ≥ 자동 START(${start}) — 데몬이 먼저 떠 2단계가 매 거래일 blocked 다`)
  assert.ok(start < deadlineMin,
    `자동 START(${start}) ≥ 지연 상한(${deadlineMin}) — 발화 즉시 상한 도달이라 지연 경로가 죽는다`)

  // 매핑 원천은 한 벌이다 — 시각 목록이 STAGE_TIMES 에서 파생한다(둘을 따로 적으면 갈라진다).
  assert.match(agPremarketTsCode, /const AUTO_TRIGGER_TIMES: readonly string\[\] = STAGE_TIMES/,
    'AUTO_TRIGGER_TIMES 가 STAGE_TIMES 에서 파생하지 않는다 — 시각 목록과 스테이지가 따로 논다')
  // T6 이 2026-09-22 에 켰다(별도 커밋). 여기서 되돌리면 아침 무인 실행이 커밋 없이 사라진다.
  assert.match(agPremarketTsCode, /const AUTO_TRIGGER_ENABLED: boolean = true/,
    'AUTO_TRIGGER_ENABLED 가 true 가 아니다 — T6(2026-09-22)이 켠 값이고 되돌리는 것도 별도 커밋이다')
  // ⛔ 조건부 배선 금지: 아침 순서는 하나다(플래그를 켜는 날 한쪽을 빠뜨리면 진입 영구 0).
  assert.doesNotMatch(agDaemonCtlCode, /AUTO_TRIGGER_ENABLED/,
    'daemonControl.ts 가 브리핑 활성 플래그를 읽는다 — START 시각이 조건부가 됐다')
})

check('G-AG17 스테이지 매핑·인자 배선 — 08:30→1 · 09:03→2 · 미지는 null · 수동 버튼은 인자 없음 (§2.5-2·4)', () => {
  const premarketJs = join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'premarket.js')
  assert.ok(existsSync(premarketJs), `${premarketJs} 없음 — npm --prefix gui run build:main`)
  const { stageOfKey } = createRequire(import.meta.url)(premarketJs)
  assert.equal(typeof stageOfKey, 'function', 'stageOfKey 가 없다 — 매핑을 값으로 잴 수 없다')
  assert.equal(stageOfKey('2026-08-07 08:30'), 1)
  assert.equal(stageOfKey('2026-08-07 09:03'), 2)
  // 모르는 슬롯은 **추측하지 않는다** — 기본값 1·2 중 하나를 고르면 엉뚱한 스테이지가 돈다.
  assert.equal(stageOfKey('2026-08-07 09:04'), null)
  assert.equal(stageOfKey(''), null)

  // 자동 경로만 `--stage` 를 준다. 수동 버튼(IPC)은 인자 없는 전체 실행이다 —
  // 렌더러가 스테이지를 고를 수 있으면 검증 순서를 우회한다(W-1).
  assert.match(agPremarketTsCode, /stage === null \? \[\] : \['--stage', String\(stage\)\]/,
    'spawn 인자에 --stage 배선이 없다 — 두 슬롯이 같은 전체 실행을 돌린다')
  assert.match(agPremarketTsCode, /ipcMain\.handle\(CHANNELS\.premarketRun, \(\) => runPremarket\(roots, cal\)\)/,
    '수동 버튼 핸들러가 인자를 받는다 — 렌더러가 스테이지를 지정할 수 있으면 안 된다')
  assert.match(agPremarketTsCode, /runPremarket\(roots, cal, stage\)/,
    '자동 트리거가 스테이지를 넘기지 않는다')

  // staleToday 의 기준은 **2단계 시각**이다 — 1단계로 재면 08:31 부터 거짓 경고가 뜬다.
  assert.match(agPremarketTsCode, /timePassed\(cal, now, STAGE_TIMES\[1\]\) && !input\.todayPlanExists/,
    'staleToday 기준이 STAGE_TIMES[1](09:03)이 아니다 — 08:31~09:03 내내 거짓 경고')
  assert.match(agPremarketTsCode, /stageNo: num\(r\.stageNo\)/, 'parseResult 가 stageNo 를 읽지 않는다')
  assert.match(agPremarketTsCode, /stage: str\(r\.stage\)/,
    'stage(실패 단계명 문자열) 파싱이 사라졌다 — 숫자로 덮으면 화면에서 단계명이 사라진다')
})

// ---------------------------------------------------------------------------
// 후보 AG T3b — 자동 경로 `blocked` 알림 1건 + 트리거 추출 (G-AG18)
//
// 잠그는 것: **조용한 유실의 부재**다. `AUTO_TRIGGER_ENABLED` 를 켜는 날 자동 트리거가
// `blocked` 로 끝나면 콘솔 로그뿐이라 아무도 모른다 — 사용자는 *"오늘 계획이 없다"* 를
// 알 수 없다(`AH` 이전의 결함과 같은 결).
//
// ⚠️ **발송 훅의 사본 금지는 런타임으로 증명된다** — 아래 케이스들은 `daemonControl` 에
//    주입한 mock 하나로 `premarket.ts` 의 발송을 가로챈다. 사본이면 가로채지지 않아
//    `calls.length === 0` 으로 **빨개진다**(소스 grep 보다 강하다).
// ---------------------------------------------------------------------------
console.log('\n후보 AG T3b — 자동 경로 blocked 알림 (G-AG18)')

const ag3bPremarketJs = join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'premarket.js')
const ag3bDaemonJs = join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'daemonControl.js')
check('gui/dist/main 산출물 존재 (없으면 npm --prefix gui run build:main)', () => {
  assert.ok(existsSync(ag3bPremarketJs), `${ag3bPremarketJs} 없음`)
  assert.ok(existsSync(ag3bDaemonJs), `${ag3bDaemonJs} 없음`)
})

const ag3bReq = createRequire(import.meta.url)
const ag3bPm = ag3bReq(ag3bPremarketJs)
const ag3bDc = ag3bReq(ag3bDaemonJs)
const ag3bCal = { isTradingDay, kstParts }

/**
 * KST 시각을 고정한다 — `tickPremarketTrigger` 가 내부에서 만드는 `new Date()` 만 잡으면 된다.
 * (자동 START 블록의 같은 이름 헬퍼는 그 블록 스코프 안이라 여기서 쓸 수 없다.)
 */
const ag3bAt = async (iso, fn) => {
  const now = new Date(iso)
  const origDate = Date
  globalThis.Date = class extends origDate {
    constructor(...args) { if (args.length === 0) super(now.getTime()); else super(...args) }
    static now() { return now.getTime() }
  }
  globalThis.Date.parse = origDate.parse
  globalThis.Date.UTC = origDate.UTC
  try {
    return await fn()
  } finally {
    globalThis.Date = origDate
  }
}

/**
 * 임시 데이터 루트. `daemonAlive` 는 **자기 pid** 를 심어 `daemonRunning` 을 참으로 만든다
 * (AH 하네스와 같은 방식) → AH 게이트가 `DAEMON` 으로 막는다 = 실패 모드 #6.
 * ⛔ 실 `state/` 를 쓰지 마라 · ⛔ `repo` 에 리포 루트를 주지 마라(진짜 브리핑이 spawn 된다).
 */
const ag3bRoot = ({ plan = null, daemonAlive = false } = {}) => {
  const data = mkdtempSync(join(tmpdir(), 'ag3b-pm-'))
  mkdirSync(join(data, 'state'), { recursive: true })
  if (plan) writeFileSync(join(data, 'state', `plan-${plan}.json`), JSON.stringify({ candidates: [] }))
  if (daemonAlive) writeFileSync(join(data, 'state', 'daemon.pid'), String(process.pid))
  // repo 는 **빈 임시 디렉터리**다 — 게이트를 통과하는 케이스에서도 spawn 이 즉시 실패한다.
  const repo = mkdtempSync(join(tmpdir(), 'ag3b-repo-'))
  return { repo, data }
}
const ag3bWith = async (opts, fn) => {
  const roots = ag3bRoot(opts)
  const calls = []
  ag3bDc._setTelegramNotifierForTest(async (m) => { calls.push(m) })
  try {
    return await fn(roots, calls)
  } finally {
    ag3bDc._setTelegramNotifierForTest(null)
    // run() 은 배치 로그 스트림의 end() 를 기다리지 않는다(후보 AQ 규칙 3-4 · best-effort) —
    // Windows 는 열린 파일이 남은 디렉터리를 못 지운다. **비동기** rm 으로 재시도해야 그 사이 이벤트 루프가
    //   스트림을 닫는다(rmSync 의 재시도는 루프를 막고 기다려서 영영 안 닫힌다).
    await rm(roots.data, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    rmSync(roots.repo, { recursive: true, force: true })
  }
}

// 'lastFired' 는 모듈 전역이다 — 케이스마다 **다른 거래일**을 쓴다(같은 날을 재사용하면
// 앞 케이스가 슬롯을 먹어 뒤 케이스가 'skipped' 로 접히고, 초록인 채 아무것도 못 잰다).
check('G-AG18 ⓪ 픽스처 날짜가 전부 거래일이다 (아니면 아래가 전부 skipped 로 접힌다)', () => {
  for (const d of ['2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13', '2026-08-14', '2026-08-18', '2026-08-19']) {
    assert.equal(isTradingDay(new Date(`${d}T09:03:00+09:00`)), true, `${d} 가 거래일이 아니다`)
  }
})

await check('G-AG18 ⓐ 자동 경로 blocked → 알림 정확히 1건 · 사유 + 신규진입0 + 보유감시 · 기동약속/정지지시 0건 (§2.5-8·§2.6)', async () => {
  await ag3bWith({ daemonAlive: true }, async (roots, calls) => {
    const r = await ag3bAt('2026-08-10T09:03:00+09:00', () =>
      ag3bPm.tickPremarketTrigger(roots, ag3bCal, true))
    assert.equal(r, 'blocked', `데몬 가동 중 09:03 슬롯이 blocked 가 아니다: ${r}`)
    assert.equal(calls.length, 1, `blocked 알림이 ${calls.length}건이다 — 1건이어야 한다(조용한 유실 금지)`)
    const m = calls[0]
    // ⓐ-1 사유: 게이트 코드에서 온 문장이 실려야 한다(무엇이 막았는지 모르면 알림이 무의미하다).
    assert.match(m, /사유: 데몬이 가동 중입니다/, `사유가 실리지 않았다:\n${m}`)
    assert.match(m, /2단계/, `스테이지 번호가 없다:\n${m}`)
    // ⓐ-2 그날의 결과 두 축 — 하나라도 빠지면 사용자가 "감시까지 멈췄나" 로 오해한다.
    assert.match(m, /신규 진입은 0건/, `신규 진입 0 축이 없다:\n${m}`)
    assert.match(m, /보유 종목의 손절 감시/, `보유 감시 축이 없다:\n${m}`)
    // ⓐ-3 기동 약속·정지 지시·대기 지시 금지. T3 리뷰가 자동 START 상한 알림에서 차단한
    //      유형이고, 게이트 문구를 그대로 실으면(`DAEMON` = "정지 후 … 실행하십시오")
    //      알림이 사용자를 **무감시 공백으로 안내한다**.
    assert.doesNotMatch(m, /기동|정지|중지|멈추|기다|STOP/, `기동 약속·정지/대기 지시가 실렸다:\n${m}`)
    assert.doesNotMatch(m, /정지 후 장전 브리핑을 실행/, `게이트 reason 이 그대로 실렸다:\n${m}`)
  })
})

await check('G-AG18 ⓑ skip·미발화는 알림 0건 — 계획이 이미 있는 것은 정상이다 (§2.5-8)', async () => {
  // ⓑ-1 오늘 산출물이 이미 있다 → 'already-done' · **발송 대상이 아니다**.
  await ag3bWith({ plan: '2026-08-11' }, async (roots, calls) => {
    const r = await ag3bAt('2026-08-11T09:03:00+09:00', () =>
      ag3bPm.tickPremarketTrigger(roots, ag3bCal, true))
    assert.equal(r, 'already-done', `계획이 있는데 ${r} 다 — skip 판정이 깨졌다`)
    assert.equal(calls.length, 0, `skip 에 알림이 ${calls.length}건 나갔다 — 정상 상태에 알림을 쏘면 진짜 경보가 죽는다`)
  })
  // ⓑ-2 슬롯 시각이 아니다 → 'skipped' · 0건(소급 실행 없음).
  await ag3bWith({}, async (roots, calls) => {
    const r = await ag3bAt('2026-08-12T09:04:00+09:00', () =>
      ag3bPm.tickPremarketTrigger(roots, ag3bCal, true))
    assert.equal(r, 'skipped', `슬롯 시각이 아닌데 ${r} 다`)
    assert.equal(calls.length, 0, `미발화에 알림이 ${calls.length}건 나갔다`)
  })
})

// ⚠️ **두 축을 모두 남긴다.** T6(2026-09-22)이 상수를 켠 뒤로 *"비활성이면 발화하지 않는다"* 는
//    기본값 호출로 잴 수 없다 — 그래서 ⓒ-1 은 `false` 를 **명시 주입**해서 그 성질(플래그 검사가
//    `dueTrigger` 발화보다 **앞**이라 슬롯을 소비하지 않는다)을 그대로 잰다. ⓒ-2 는 **기본값 호출**
//    (프로덕션 타이머와 같은 호출)이 켜진 상태로 도는지를 잰다 — 상수만 켜고 배선이 어긋나면
//    ⓒ-1 은 초록인 채로 무인 실행이 0건이다.
await check('G-AG18 ⓒ-1 비활성 주입(false)은 발화하지 않는다 — 슬롯도 소비하지 않는다', async () => {
  await ag3bWith({ daemonAlive: true }, async (roots, calls) => {
    const off = await ag3bAt('2026-08-13T09:03:00+09:00', () =>
      ag3bPm.tickPremarketTrigger(roots, ag3bCal, false))
    assert.equal(off, 'disabled', `플래그를 꺼서 불렀는데 ${off} 다 — 되돌릴 수 있는 비활성 경로가 사라졌다`)
    assert.equal(calls.length, 0, '비활성 경로에서 알림이 나갔다')
    // ★ **슬롯 미소비를 값으로 잰다.** 위 호출이 `dueTrigger` 뒤에서 걸렀다면 `lastFired` 가
    //   이미 찍혀 아래가 'skipped' 로 접힌다 — 그러면 이 단언이 빨개진다.
    const on = await ag3bAt('2026-08-13T09:03:00+09:00', () =>
      ag3bPm.tickPremarketTrigger(roots, ag3bCal, true))
    assert.equal(on, 'blocked', `비활성 호출이 슬롯을 먹었다(${on}) — 플래그 검사가 발화 뒤에 있다`)
    assert.equal(calls.length, 1)
  })
  // 소스: 기본값의 원천은 상수 한 벌이다(두 벌이면 되돌리는 날 한쪽이 남는다).
  assert.match(agPremarketTsCode, /enabled: boolean = AUTO_TRIGGER_ENABLED/,
    'tickPremarketTrigger 의 enabled 기본값이 AUTO_TRIGGER_ENABLED 에서 오지 않는다')
  assert.match(agPremarketTsCode, /const AUTO_TRIGGER_ENABLED: boolean = true/,
    'AUTO_TRIGGER_ENABLED 가 true 가 아니다 — T6(2026-09-22)이 켠 값이다')
})

await check('G-AG18 ⓒ-2 기본값 호출(= 상수)은 켜져 있다 — 프로덕션 타이머 경로가 실제로 발화한다 (T6)', async () => {
  // 'lastFired' 가 모듈 전역이라 ⓒ-1 이 쓴 08-13 을 재사용하면 'skipped' 로 접힌다 — 새 거래일.
  await ag3bWith({ daemonAlive: true }, async (roots, calls) => {
    // 3번째 인자를 **주지 않는 것**이 프로덕션 타이머(`setInterval` → tickPremarketTrigger(roots, cal))와
    // 같은 호출이다. 상수가 꺼져 있으면 여기가 'disabled' 로 접혀 빨개진다.
    const dflt = await ag3bAt('2026-08-19T09:03:00+09:00', () =>
      ag3bPm.tickPremarketTrigger(roots, ag3bCal))
    assert.equal(dflt, 'blocked', `기본값 호출이 ${dflt} 다 — 상수가 꺼져 있으면 아침 무인 실행이 0건이다(T6)`)
    assert.equal(calls.length, 1, `기본값 호출의 blocked 알림이 ${calls.length}건이다 — 1건이어야 한다`)
  })
})

// ⓓ 실패 알림의 소유자는 **마커가 가른다**(§7 `T3c`). 옛 ⓓ 는 *"blocked 이외에는 0건"* 이라
// 단언했는데, 그 픽스처가 **곧 이 결함의 케이스**였다(빈 repo → spawn 실패 → 마커 없음 →
// 스크립트가 알리지 못한 채 종료). 즉 **게이트가 결함을 값으로 고정하고 있었다.**
// 축을 느슨하게 푸는 것이 아니라 **판별선을 정확하게** 만든다 — ⓓ-2 가 옛 금지를 그대로 잇는다.
await check('G-AG18 ⓓ-1 마커 부재로 죽은 failed → 알림 정확히 1건 · "?단계" 아님 (§7 T3c)', async () => {
  // 게이트는 통과하고(데몬 없음·계획 없음·거래일 08:30) spawn 이 즉시 실패하는 픽스처다.
  // repo 가 빈 임시 디렉터리라 `scripts/premarket.mjs`·`.env` 가 없어 자식이 곧장 죽는다 —
  // **KIS 도 스크립트 알림도 타지 않는다.** 이때 GUI 가 대신 알리지 않으면 조용한 유실이다.
  await ag3bWith({}, async (roots, calls) => {
    const r = await ag3bAt('2026-08-14T08:30:00+09:00', () =>
      ag3bPm.tickPremarketTrigger(roots, ag3bCal, true))
    assert.equal(r, 'failed', `게이트 통과 후 spawn 실패가 ${r} 로 접혔다 — 픽스처가 게이트에 걸렸나`)
    assert.equal(calls.length, 1, `마커 없이 죽은 failed 의 알림이 ${calls.length}건이다 — 1건이어야 한다(조용한 유실 금지)`)
    const m = calls[0]
    // ★ 스테이지 번호의 출처는 `stageOfKey` 의 지역값이다. `r.stageNo` 를 쓰면 **마커에서
    //   오는 값**이라 이 경로에서는 언제나 `undefined` → 문안이 "?단계" 가 된다.
    assert.match(m, /1단계/, `스테이지 번호가 없다:\n${m}`)
    assert.doesNotMatch(m, /\?단계/, `스테이지 번호가 마커(r.stageNo)에서 왔다 — 이 경로에서는 항상 undefined 다:\n${m}`)
    assert.match(m, /결과를 남기지 못하고/, `사유 한 줄이 없다:\n${m}`)
    assert.match(m, /신규 진입은 0건/, `신규 진입 0 축이 없다:\n${m}`)
    assert.match(m, /손절 감시/, `보유 감시 축이 없다:\n${m}`)
    // 무인 알림에 행동 지시를 넣으면 사용자를 **무감시 공백으로 안내한다**(ⓐ 와 같은 축).
    assert.doesNotMatch(m, /기동|정지|중지|멈추|기다|STOP/, `기동 약속·정지/대기 지시가 실렸다:\n${m}`)
  })
})

await check('G-AG18 ⓓ-2 마커를 남긴 failed → 알림 0건 — 그 실패는 스크립트가 이미 알렸다 (§2.6)', async () => {
  // **실제로 spawn 한다.** 가짜 `scripts/premarket.mjs` 가 마커 한 줄을 뱉고 exit 1 한다 —
  // `premarket.mjs` 의 `catch` 가 `notify` 뒤에 `emitResult` 하는 것과 같은 상태다(ⓓ-3 이 그
  // 순서를 잠근다). 여기서 GUI 까지 알리면 **2건**이 되어 옛 ⓓ 가 막던 것이 되살아난다.
  await ag3bWith({}, async (roots, calls) => {
    mkdirSync(join(roots.repo, 'scripts'), { recursive: true })
    writeFileSync(
      join(roots.repo, 'scripts', 'premarket.mjs'),
      'process.stdout.write(`PREMARKET_RESULT ${JSON.stringify({ ok: false, stageNo: 1, stage: "선발", reason: "테스트" })}\\n`)\nprocess.exit(1)\n',
    )
    // `--env-file` 은 **부재를 거부한다** — 빈 파일이면 통과한다(자격증명 0건).
    writeFileSync(join(roots.data, '.env'), '')
    const r = await ag3bAt('2026-08-18T08:30:00+09:00', () =>
      ag3bPm.tickPremarketTrigger(roots, ag3bCal, true))
    assert.equal(r, 'failed', `마커를 남긴 exit 1 이 ${r} 로 접혔다 — 픽스처가 게이트에 걸렸나`)
    assert.equal(calls.length, 0, `스크립트가 이미 알린 실패에 GUI 가 ${calls.length}건 더 냈다 — 알림 2건이 된다`)
  })
  // 소스: 술어의 **방향**은 값으로 못 잰다(필드가 항상 실려 있으면 두 표현이 같은 값을 낸다).
  // `=== false` 는 필드를 빠뜨린 리팩터가 **조용한 유실로 복귀**하는 쪽이고, `!== true` 는
  // 중복 1건으로 끝나는 쪽이다 — 미탐이 더 비싸므로 알리는 쪽으로 fail-safe 해야 한다.
  assert.match(agPremarketTsCode, /r\.result === 'failed' && r\.resultLineSeen !== true/,
    "실패 알림 술어가 `r.resultLineSeen !== true` 가 아니다 — `=== false` 면 필드 누락이 조용한 유실이 된다(§7 T3c 판정 ②-다)")
})

check('G-AG18 ⓓ-3 premarket.mjs 의 catch 는 notify 를 emitResult 보다 **먼저** 한다 (ⓓ 판별선의 인과)', () => {
  // 마커 부재가 *"알리지 못했다"* 의 **인과**인 근거가 이 순서다. 뒤집히면 마커를 남기고도
  // 알림 없이 죽는 창이 열려 ⓓ-1·ⓓ-2 가 **초록인 채로** 술어의 전제가 무너진다.
  // 블록 경계는 **진짜 줄바꿈**이다(이스케이프하면 indexOf 가 -1 이라 파일 전체를 잰다).
  const from = agPremarketCode.indexOf('\n  } catch (e) {\n    const failedStage')
  assert.ok(from > 0, 'premarket.mjs 의 main catch 블록을 찾지 못했다 — 단언이 파일 전체를 재고 있다')
  const to = agPremarketCode.indexOf('\n  }\n', from + 1)
  assert.ok(to > from, 'main catch 블록의 끝을 찾지 못했다 — 단언이 파일 전체를 재고 있다')
  const block = agPremarketCode.slice(from, to)
  const notifyAt = block.indexOf('notify(')
  const emitAt = block.indexOf('emitResult(')
  assert.ok(notifyAt > 0, `catch 블록에 notify( 호출이 없다 — 실패 알림이 사라졌다:\n${block}`)
  assert.ok(emitAt > 0, `catch 블록에 emitResult( 호출이 없다 — GUI 가 실패 사유를 못 읽는다:\n${block}`)
  assert.ok(
    notifyAt < emitAt,
    `catch 에서 emitResult 가 notify 보다 먼저다 — "마커가 있다 ⟹ 알림이 시도됐다" 가 거짓이 되어 G-AG18 ⓓ 의 판별선이 무너진다`,
  )
})

check('G-AG18 ⓔ 발송 훅은 사본이 아니고, 데몬 제어로 번지지 않는다 (§2.5-7·§2.5-8)', () => {
  // ⓔ-1 daemonControl 에서 가져오는 이름의 **집합**을 잰다. 새 이름이 늘면 빨개진다 —
  //      `startDaemon`·`stopDaemon` 이 들어오는 날이 §2.5-7 을 넘는 날이다.
  //
  // ⛔ **`exec` 로 첫 줄만 보지 마라** — import 는 여러 줄일 수 있고, 그러면 두 번째 줄에
  //    `import { startDaemon } from './daemonControl'` 를 더해도 **게이트가 초록이다**
  //    (2026-09-20 리뷰가 역주입으로 실증했다 · gui 에 ESLint 가 없어 중복 import 방어도 0).
  //    그래서 **전 건의 합집합**을 잰다.
  const imps = [...agPremarketTsCode.matchAll(/import \{([^}]*)\} from '\.\/daemonControl'/g)]
  assert.ok(imps.length > 0, "premarket.ts 가 './daemonControl' 에서 import 하지 않는다 — 발송 훅이 사본이 됐나")
  assert.deepEqual(
    [...new Set(imps.flatMap((m) => m[1].split(',').map((s) => s.trim()).filter(Boolean)))].sort(),
    ['daemonRunning', 'sendAutoStartNotification', 'setPremarketProbe'],
    '브리핑이 daemonControl 에서 가져오는 이름이 바뀌었다 — 데몬 생사 조작 금지(§2.5-7)',
  )
  // ⓔ-1b 위는 `from './daemonControl'` 형태만 본다. **제어 함수의 이름 자체**를 소스 전역에서
  //      0-카운트로 잰다 — 경로를 달리 쓰거나(`../main/daemonControl`) 동적 import 로 우회해도 걸린다.
  for (const name of ['startDaemon', 'stopDaemon', 'requestStop']) {
    assert.equal(
      (agPremarketTsCode.match(new RegExp(`\\b${name}\\b`, 'g')) ?? []).length,
      0,
      `premarket.ts 에 ${name} 이 있다 — 브리핑이 데몬을 켜거나 끈다(§2.5-7 ⛔)`,
    )
  }
  // ⓔ-2 알림 스택을 직접 띄우지 않는다(사본 0건). 문구·마스킹·타임아웃이 두 벌이 되면 갈라진다.
  assert.equal((agPremarketTsCode.match(/kakao/gi) ?? []).length, 0,
    'premarket.ts 가 알림 스크립트를 직접 spawn 한다 — 발송 훅 사본 금지(§2.5-8)')
  // ⓔ-3 자동 트리거는 타이머 하나이고 본문은 추출된 함수다(클로저면 게이트가 값을 못 잰다).
  assert.match(agPremarketTsCode, /setInterval\(\(\) => void tickPremarketTrigger\(roots, cal\), TRIGGER_POLL_MS\)/,
    '타이머가 tickPremarketTrigger 를 부르지 않는다 — 판정이 다시 클로저로 들어갔다')
  // ⓔ-4 사유 문구의 소유자는 BLOCKED_CAUSE 한 벌이고 **게이트 reason 을 싣지 않는다.**
  assert.match(agPremarketTsCode, /const BLOCKED_CAUSE: Record<GateCode, string>/,
    'BLOCKED_CAUSE 가 Record<GateCode, …> 가 아니다 — 새 게이트 코드가 undefined 사유로 나간다')
  const from = agPremarketTsCode.indexOf('export async function tickPremarketTrigger(')
  assert.ok(from > 0, 'premarket.ts 에서 tickPremarketTrigger 를 찾지 못했다')
  // 함수 경계 구분자는 **진짜 줄바꿈**이다(이스케이프하면 indexOf 가 -1 이라 파일 전체를 잰다).
  const to = agPremarketTsCode.indexOf('\n}\n', from)
  assert.ok(to > from, 'tickPremarketTrigger 의 끝을 찾지 못했다 — 단언이 파일 전체를 재고 있다')
  const body = agPremarketTsCode.slice(from, to)
  assert.ok(body.length > 400 && body.length < agPremarketTsCode.length / 2, `본문 추출이 이상하다: ${body.length}자`)
  // 발송 **인자**만 잘라 잰다 — 함수 전체를 재면 콘솔 로그의 `r.reason` 에 걸려 빨개진다
  //   (그 로그는 T3 거동이고 사용자에게 가지 않는다). 경계는 **진짜 줄바꿈**이다.
  const sendAt = body.indexOf('sendAutoStartNotification(')
  assert.ok(sendAt > 0, 'tickPremarketTrigger 가 알림을 보내지 않는다 — blocked 가 조용히 유실된다(§2.5-8)')
  const sendEnd = body.indexOf('\n    )', sendAt)
  assert.ok(sendEnd > sendAt, '발송 호출의 끝을 찾지 못했다 — 단언이 함수 전체를 재고 있다')
  assert.doesNotMatch(body.slice(sendAt, sendEnd), /r\.reason/,
    '알림 본문이 게이트 reason 을 싣는다 — DAEMON 사유는 "정지 후 … 실행하십시오" 로 끝난다(무감시 공백 안내)')
})


// ---------------------------------------------------------------------------
// 후보 AG T4 — 렌더러 2단계 패널 + 기동 맞교환 경고 (G-AG19)
//
// 잠그는 것 셋:
//   ⓐ **경고 술어의 소유권** — 거래일·시각 판정은 main 이다. 렌더러 사본이 실제로
//      "토요일 10:00 거짓 경고" 를 냈고, **거짓 경고가 진짜 경고를 죽인다**.
//   ⓑ **시각 리터럴 0건** — 화면의 `08:50` 은 상수가 09:05 로 움직인 뒤에도 그대로 남아
//      화면이 거짓말을 했다. 원천은 `STAGE_TIMES`·`AUTO_START_TIMES` 둘뿐이다.
//   ⓒ **"오늘 계획 없음" 축** — 빼면 계획이 이미 있는 날에도 경고가 떠서(=매일) 경고가 죽는다.
//
// ⚠️ 이 블록은 **판정을 값으로 잰다**(소스 grep 은 배선·소유권에만 쓴다). 술어가 순수해서
//    픽스처만으로 4축 결론이 전부 나온다 — KIS 0건 · 실 `state/` 무접촉.
// ---------------------------------------------------------------------------
console.log('\n후보 AG T4 — 렌더러 2단계 패널 · 기동 맞교환 경고 (G-AG19)')

const t4Pm = ag3bReq(join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'premarket.js'))
const t4Cal = { isTradingDay, kstParts }
const t4RendererSrc = join(REPO_ROOT_PATH, 'gui', 'renderer', 'src')
const t4Dc = readFileSync(join(t4RendererSrc, 'components', 'DaemonControl.tsx'), 'utf8')
const t4Hook = readFileSync(join(t4RendererSrc, 'hooks', 'usePremarket.ts'), 'utf8')

check('G-AG19 ⓐ 경고 술어 값 — 2단계 전 경고 · 지난 뒤 미경고 · 휴장일 미경고 · 계획 있으면 미경고 (§3.3)', () => {
  const f = t4Pm.startBlocksStage2
  assert.equal(typeof f, 'function', 'startBlocksStage2 가 main 에서 export 되지 않는다')
  // 픽스처 전제부터 못박는다 — 아니면 아래가 전부 "거래일이 아니라서 false" 로 초록이 된다.
  const tradingDay = '2026-09-18' // 금
  const holiday = '2026-09-19' // 토
  assert.equal(isTradingDay(new Date(`${tradingDay}T09:02:00+09:00`)), true, '픽스처 전제가 깨졌다(거래일)')
  assert.equal(isTradingDay(new Date(`${holiday}T09:02:00+09:00`)), false, '픽스처 전제가 깨졌다(휴장일)')
  const at = (iso, plan = false) => f(t4Cal, new Date(iso), plan)
  // ① 아침 전 구간 — 아직 살릴 수 있다.
  assert.equal(at(`${tradingDay}T08:00:00+09:00`), true, '08:00 에 경고가 없다 — 기동이 2단계를 버리는 시점이다')
  assert.equal(at(`${tradingDay}T09:02:00+09:00`), true, '09:02 에 경고가 없다 — T4 의 주 시나리오를 놓친다')
  // ② 경계 — 2단계 슬롯 정각부터는 기동이 그날 2단계를 못 막는다(그 뒤의 축은 staleToday 다).
  assert.equal(at(`${tradingDay}T09:03:00+09:00`), false, '09:03 정각에 경고가 남았다 — 경계가 한 칸 밀렸다')
  assert.equal(at(`${tradingDay}T09:04:00+09:00`), false, '09:04 에 경고가 떴다 — 지난 슬롯을 막겠다고 말한다')
  // ③ 휴장일 — 멈출 것도 버릴 것도 없다. 이 축을 빼면 토요일 아침마다 거짓 경고다.
  assert.equal(at(`${holiday}T09:02:00+09:00`), false, '토요일 09:02 에 경고가 떴다 — 거짓 경고가 진짜 경고를 죽인다')
  // ④ 오늘 계획이 이미 있으면 기동이 버릴 것이 없다.
  assert.equal(at(`${tradingDay}T09:02:00+09:00`, true), false, '계획이 있는데 경고가 떴다 — "계획 없음" 축이 빠졌다')
  // ⑤ `staleToday` 와 **반대 축**임을 값으로 못박는다(합치면 둘 중 하나가 늘 거짓이 된다).
  assert.notEqual(
    at(`${tradingDay}T09:02:00+09:00`),
    at(`${tradingDay}T09:04:00+09:00`),
    '경고가 2단계 슬롯 전후로 갈리지 않는다 — 시각 축이 판정에서 빠졌다',
  )
})

check('G-AG19 ⓑ 배선·원천 — status 가 술어와 시각을 내려보낸다 · 새 시각 비교식 0건 (§2.5-5)', () => {
  // 술어 본문: 세 축이 **모두** 있고, 시각 비교는 **기존 `timePassed` 하나**를 쓴다.
  // 함수 경계 구분자는 **진짜 줄바꿈**이다 — 이스케이프하면 indexOf 가 -1 이라 검사 대상이
  // 파일 전체가 되고 단언이 초록인 채로 죽는다(Z-1 이 값을 치른 유형).
  const from = agPremarketTsCode.indexOf('export function startBlocksStage2(')
  assert.ok(from > 0, 'premarket.ts 에서 startBlocksStage2 를 찾지 못했다')
  const to = agPremarketTsCode.indexOf('\n}\n', from)
  assert.ok(to > from, 'startBlocksStage2 의 끝을 찾지 못했다 — 단언이 파일 전체를 재고 있다')
  const body = agPremarketTsCode.slice(from, to)
  assert.ok(body.length > 50 && body.length < agPremarketTsCode.length / 2, `본문 추출이 이상하다: ${body.length}자`)
  assert.match(body, /cal\.isTradingDay\(now\)/, '술어에서 거래일 축이 빠졌다')
  assert.match(body, /timePassed\(cal, now, STAGE_TIMES\[1\]\)/, '2단계 시각 판정이 기존 timePassed·STAGE_TIMES 에서 오지 않는다')
  // ⛔ 맨 `todayPlanExists` 로 재지 마라 — 인자 이름만 남아도 통과한다(역주입이 실증했다).
  //    **부정 조건으로 쓰이는가**를 잰다. 값 단언(ⓐ ④)이 본진이고 이건 그 배선 확인이다.
  assert.match(body, /&& !todayPlanExists/, '술어에서 "오늘 계획 없음" 축이 빠졌다')
  // ⛔ 새 시각 비교식 금지 — 분 환산·시각 파싱이 본문에 생기면 원천이 둘로 갈라진다.
  assert.doesNotMatch(body, /\d+\s*\*\s*60|split\(':'\)|getHours|kstParts/, '술어에 새 시각 비교식이 생겼다(원천 2벌)')
  // status 배선 — 값이 화면까지 가지 않으면 위 단언은 순수 함수만 재고 끝난다(호출부 누락).
  assert.match(
    agPremarketTsCode,
    /startBlocksStage2: startBlocksStage2\(cal, now, input\.todayPlanExists\)/,
    'premarket:status 가 startBlocksStage2 를 안 내려준다',
  )
  assert.match(agPremarketTsCode, /\n      stageTimes: STAGE_TIMES,\n/, 'premarket:status 가 stageTimes 를 안 내려준다')
  // 시각의 원천은 상수 한 벌이다(따옴표 리터럴 기준).
  assert.equal((agPremarketTsCode.match(/'09:03'/g) ?? []).length, 1, "premarket.ts 에 '09:03' 리터럴이 2곳이다 — STAGE_TIMES 가 원천이다")
})

check('G-AG19 ⓒ 렌더러 소유권 — 경고·단계 판정 구간에 시각·달력 0건 (§5.4.1 과 같은 축)', () => {
  // 시작만 자른다. 앞쪽의 `fmtClock`·`todayKst`(포맷·장후 마커 축)는 이 지점보다 위에 있어
  // 걸리지 않고, **뒤로는 JSX 까지 전부 잰다.**
  //
  // 🚨 ⛔ **`return (` 앞에서 끊지 마라.** 그렇게 잘랐더니 파일 34KB 중 파생부 4.5KB 만 재고
  //    **JSX 22KB 가 통째로 무검사**였다 — 2026-09-21 리뷰가 JSX 에
  //    `{showStartWarn && new Date().getDay() !== 6 && (` 를 심어 **exit 0(초록)** 으로 실증했다.
  //    **렌더러 판정이 되살아나는 가장 자연스러운 자리가 JSX 의 `&&` 가드**인데 바로 거기가
  //    사각지대였다. 경계를 못 찾으면 검사 대상이 0자가 되어 초록인 채 죽는 것도 같은 결이다.
  const from = t4Dc.indexOf('  // ── 2단계 상태 패널 (AG §7 T4)')
  assert.ok(from > 0, 'DaemonControl.tsx 에서 2단계 파생 구간의 시작을 찾지 못했다')
  const raw = t4Dc.slice(from)
  assert.ok(raw.length > 1000, `구간 추출이 이상하다: ${raw.length}자`)
  // 구간이 **JSX 를 실제로 덮는지**를 성질로 잰다(길이 상한 같은 대리 지표가 아니다).
  assert.ok(
    raw.includes('\n  return (\n'),
    '구간에 JSX return 이 없다 — 게이트가 렌더 본문을 보지 않는다(약한 단언)',
  )
  // **코드를 재고 산문은 재지 않는다.** 주석에는 ⛔ 조항이 금지 토큰을 그대로 인용하므로,
  // 주석을 남겨 두면 *"하지 마라"* 라고 적은 줄이 게이트를 빨갛게 만든다(그러면 다음 사람이
  // 게이트를 약하게 고친다). 대신 **벗긴 뒤에도 구간이 여전히 크다**는 것을 먼저 확인한다 —
  // 벗기기가 과하면 검사 대상이 비어 단언이 **초록인 채로 죽는다**.
  const region = raw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((l) => l.replace(/\/\/.*$/, ''))
    .join('\n')
  assert.ok(region.length > 800, `주석을 벗기니 구간이 ${region.length}자다 — 검사 대상이 비었다`)
  for (const [re, why] of [
    [/new Date\b/, '렌더러가 벽시계를 읽는다'],
    [/Date\.now/, '렌더러가 벽시계를 읽는다'],
    [/Intl\.DateTimeFormat/, '렌더러가 달력을 판정한다'],
    [/isTradingDay|kstParts|marketPhase/, '렌더러가 거래일·국면을 판정한다'],
    [/getHours|getMinutes/, '렌더러가 시·분을 판정한다'],
  ]) {
    assert.doesNotMatch(region, re, `${why} — 판정의 소유자는 main 이다(토요일 거짓 경고 전례)`)
  }
  // 경고는 main 의 술어를 **그대로** 읽는다(`?? true` 류 세탁 금지 — 미지가 경고가 되면 안 된다).
  assert.match(region, /startBlocksStage2 === true/, '경고가 main 의 술어를 쓰지 않는다')
  assert.doesNotMatch(region, /startBlocksStage2 \?\?/, '경고 술어에 기본값 세탁이 생겼다(미지 = 경고 아님)')
  // 시각 문구는 status 값이고, 없으면 **아예 띄우지 않는다**(시각 없는 경고는 안내가 아니다).
  assert.match(region, /pmStage2Time !== null/, '시각 부재를 견디지 않는다 — 경고가 빈 시각을 말한다')
  assert.match(region, /Array\.isArray\(pmSt\?\.stageTimes\)/, 'stageTimes 부재를 견디지 않는다 — 렌더 크래시 = START 경로 상실')
})

check('G-AG19 ⓓ 시각 리터럴 0건 — 렌더러 전역 (08:50 회귀 잠금)', () => {
  const files = readdirSync(t4RendererSrc, { recursive: true }).filter((f) => /\.tsx?$/.test(String(f)))
  assert.ok(files.length > 0, 'gui/renderer/src 에 .ts(x) 가 없다 — 검사가 무력화됐다')
  // 아침 순서 상수는 **전부** main 소유다. 주석의 사본도 금지한다 — 조용히 낡아서,
  // 다음 사람이 그 주석을 근거로 화면 문구를 되돌린다(이 트랙이 실제로 밟았다).
  for (const t of ['08:50', '09:03', '09:05', '08:30']) {
    const hit = files.filter((f) => readFileSync(join(t4RendererSrc, f), 'utf8').includes(t)).map(String)
    assert.deepEqual(hit, [], `렌더러에 ${t} 리터럴이 있다 — 원천은 STAGE_TIMES·AUTO_START_TIMES 다`)
  }
  // 배지·경고가 값을 **렌더링**하는지(리터럴만 지우고 값을 안 쓰면 위 단언은 초록이다).
  assert.match(t4Dc, /\{status\.autoStart\.triggerTime\}/, '자동 START 배지가 triggerTime 을 렌더링하지 않는다')
  assert.match(t4Dc, /\{pmStage2Time\}/, '경고가 2단계 시각을 렌더링하지 않는다')
  assert.match(t4Dc, /데몬은 \$\{autoStartTime\}에 자동으로 뜹니다/, '경고가 자동 START 시각을 렌더링하지 않는다')
  assert.match(t4Dc, /오늘 신규 진입이 없습니다/, '경고가 대가(신규 진입 0)를 말하지 않는다')
  // ⛔ AH 가 고친 결함으로 되돌아가지 않는다 — 화면이 사용자를 무감시 공백으로 안내하면 안 된다.
  assert.doesNotMatch(t4Dc, /정지 후/, '화면에 "정지 후" 안내가 생겼다 — 무감시 공백으로 안내한다(AH ⛔)')
})

check('G-AG19 ⓔ 5상태 전수 · 미지를 0으로 메우지 않는다 (훅 타입은 부재를 견딘다)', () => {
  // 5상태가 **전부** 있다. 하나라도 빠지면 그 상태의 화면 표현이 사라진다(대기 ≠ 실패 ≠ 차단).
  assert.match(t4Dc, /type StageState = 'pending' \| 'running' \| 'done' \| 'failed' \| 'blocked'/, '단계 상태 5종이 아니다')
  assert.match(t4Dc, /Record<StageState, \{ label: string; mark: string; cls: string \}>/, '상태 표가 전수(Record<StageState,…>) 가 아니다')
  for (const label of ['대기', '실행 중', '완료', '실패', '차단']) {
    assert.ok(t4Dc.includes(`label: '${label}'`), `상태 라벨 "${label}" 이 없다 — 색만으로는 상태가 사라진다`)
  }
  // 색맹 대응: 색(cls)과 라벨을 **둘 다** 준다 — 다섯 항목 모두 mark 를 갖는다.
  // ⛔ 파일 전역에서 세지 마라 — 데몬 배지에도 `mark:` 가 있어 카운트가 흔한 낱말이 된다(헛빨강).
  const viewFrom = t4Dc.indexOf('const STAGE_STATE_VIEW')
  assert.ok(viewFrom > 0, 'STAGE_STATE_VIEW 를 찾지 못했다')
  // 함수·객체 경계 구분자는 **진짜 줄바꿈**이다(이스케이프하면 indexOf 가 -1 이라 파일 전체를 잰다).
  const viewTo = t4Dc.indexOf('\n}\n', viewFrom)
  assert.ok(viewTo > viewFrom, 'STAGE_STATE_VIEW 의 끝을 찾지 못했다 — 단언이 파일 전체를 재고 있다')
  const view = t4Dc.slice(viewFrom, viewTo)
  assert.equal((view.match(/mark: '/g) ?? []).length, 5, '상태 표의 mark 가 5건이 아니다 — 색 외의 축이 빠졌다')
  assert.equal((view.match(/cls: styles\./g) ?? []).length, 5, '상태 표의 색 지정이 5건이 아니다')
  // 구 main 대비 **부재를 견딘다**: optional 이라 무방비 인덱싱은 tsc 가 막는다.
  assert.match(t4Hook, /\n  stage1\?: \{ doneAt: string \| null; stale: boolean \}\n/, 'stage1 이 optional 이 아니다')
  assert.match(t4Hook, /\n  stageTimes\?: readonly string\[\]\n/, 'stageTimes 가 optional 이 아니다')
  assert.match(t4Hook, /\n  startBlocksStage2\?: boolean\n/, 'startBlocksStage2 가 optional 이 아니다')
  // `stage`(단계명)와 `stageNo`(숫자)는 다른 축이다 — 덮으면 실패 단계가 화면에서 사라진다.
  assert.match(t4Hook, /\n  stage\?: string\n/, '훅에서 stage(단계명)가 사라졌다')
  assert.match(t4Hook, /\n  stageNo\?: number\n/, '훅에 stageNo 가 없다 — 어느 단계의 숫자인지 화면이 모른다')
  assert.match(t4Dc, /pmResult\.stageNo === no/, '결과 숫자를 단계와 대조하지 않는다 — 엉뚱한 단계에 후보 수가 붙는다')
})

check('G-AG19 ⓕ 웹 무오염 — 2단계 패널은 GUI 전용이다 (§7 T4 · GUI 상위집합)', () => {
  const webSrc = join(REPO_ROOT_PATH, 'frontend', 'src')
  const files = readdirSync(webSrc, { recursive: true }).filter((f) => /\.tsx?$/.test(String(f)))
  assert.ok(files.length > 0, 'frontend/src 에 .ts(x) 가 없다 — 검사가 무력화됐다')
  for (const t of ['startBlocksStage2', 'stageTimes', 'premarket-stage1']) {
    const hit = files.filter((f) => readFileSync(join(webSrc, f), 'utf8').includes(t)).map(String)
    assert.deepEqual(hit, [], `웹에 ${t} 가 생겼다 — 이 패널은 GUI 전용이다(웹은 데몬을 기동하지 않는다)`)
  }
})

check('G-AG19 ⓖ 상태가 사실을 말한다 — 실행 중은 차단이 아니고, 어제 결과는 오늘이 아니다', () => {
  // 2026-09-21 리뷰 차단 2건의 회귀 잠금. **둘 다 "화면이 사실이 아닌 것을 말하는" 결함**이고,
  // 이 리포가 *"거짓 경고가 진짜 경고를 죽인다"* 로 값을 치른 축과 같은 결이다.
  const body = (() => {
    const from = t4Dc.indexOf('const stageStateOf =')
    assert.ok(from > 0, 'stageStateOf 를 찾지 못했다')
    const to = t4Dc.indexOf('\n  }\n', from)
    assert.ok(to > from, 'stageStateOf 의 끝을 찾지 못했다 — 단언이 파일 전체를 재고 있다')
    return t4Dc.slice(from, to)
  })()

  // ⓖ-1 **실행 중 분기가 blocked 판정보다 앞**이다. 브리핑이 도는 동안 main 의 게이트는
  //      `BUSY` 로 `allowed:false` 를 내는데, 그것은 *"지금 새로 돌릴 수 없다"* 이지 그 단계가
  //      차단됐다는 뜻이 아니다. 뒤로 가면 1단계가 도는 5~10분 내내 2단계가 "⊘ 차단" 이다.
  const iBusy = body.indexOf('if (pmBusyNow)')
  const iBlocked = body.indexOf("return 'blocked'")
  assert.ok(iBusy > 0, 'stageStateOf 에 pmBusyNow 분기가 없다')
  assert.ok(iBlocked > 0, "stageStateOf 에 blocked 판정이 없다")
  assert.ok(
    iBusy < iBlocked,
    '실행 중 판정이 blocked 뒤로 갔다 — 브리핑이 도는 동안 다음 단계가 "차단" 으로 표시된다(대기다)',
  )
  // 실행 중일 때 아직 차례가 아닌 단계는 **대기**여야 한다(차단도, 실행 중도 아니다).
  assert.match(
    body,
    /if \(pmBusyNow\) return [^\n]*'pending'/,
    '실행 중인데 차례가 아닌 단계를 pending 으로 내지 않는다',
  )

  // ⓖ-2 **어제 결과를 오늘로 그리지 않는다.** `lastResult` 는 앱 수명 동안 살고 날짜 경계에서
  //      비워지지 않는데 GUI 상주는 설계된 운영 모드다(장후 자동 패스 · 자동 START).
  const iRes = t4Dc.indexOf('const resOf =')
  assert.ok(iRes > 0, 'resOf 를 찾지 못했다')
  const resBody = t4Dc.slice(iRes, t4Dc.indexOf('\n', t4Dc.indexOf('\n', iRes) + 1) + 1)
  assert.match(
    resBody,
    /lastRunToday === true/,
    'resOf 가 lastRunToday 를 보지 않는다 — 어제 실패가 오늘의 상태로 표시된다',
  )
  // ⛔ 렌더러가 날짜를 직접 재지 않는다(판정의 소유자는 main).
  assert.doesNotMatch(resBody, /new Date|toISOString|slice\(0, ?10\)/, 'resOf 가 날짜를 직접 잰다')

  // ⓖ-3 main 이 그 판정을 소유하고 status 로 내려보낸다.
  const mainSrc = agStripComments(readFileSync(AG_PREMARKET_TS, 'utf8'))
  assert.match(mainSrc, /lastRunToday:/, 'premarket:status 가 lastRunToday 를 내려보내지 않는다')
  assert.match(
    mainSrc,
    /cal\.kstParts\([^)]*\)\.isoDate === cal\.kstParts\(now\)\.isoDate/,
    'lastRunToday 가 KST 날짜 비교로 판정되지 않는다',
  )
})
// ---------------------------------------------------------------------------
// 후보 AK / TG1 — 알림 채널 전면 대체 (텔레그램 → 텔레그램 봇)
//
// 🚨 이 채널의 위험 축은 카카오와 다르다: **봇 토큰이 URL 경로에 있다**
//    (`https://api.telegram.org/bot<TOKEN>/sendMessage`). 카카오는 헤더였다.
//    그래서 "요청 URL 을 어디에도 남기지 않는다" 가 `secret:` 불변식이 됐다.
//
// ⚠️ TG1 은 **로컬 발송 경로만** 소유한다. 감시자(`engine/mirror/watchdog.mjs`·`supabase/`)는
//    TG2, GUI 설정·배지는 TG3, 문서는 TG4 다. 아래 게이트의 제목은 그 범위를 그대로 말한다 —
//    ⛔ 재기 쉬운 범위만 재고 제목이 전체를 주장하게 하지 마라.
// ---------------------------------------------------------------------------
console.log('\n후보 AK / TG1 — 텔레그램 발송 채널 (G-TG1~G-TG5 · G-TG8)')

const TELEGRAM_SRC_PATH = join(REPO_ROOT_PATH, 'engine', 'notify', 'telegram.mjs')
const TELEGRAM_SRC = existsSync(TELEGRAM_SRC_PATH) ? readFileSync(TELEGRAM_SRC_PATH, 'utf8') : ''

/**
 * 텔레그램 모듈을 **자식 프로세스**에서 돌린다.
 *
 * 자식인 이유 셋: ① `warnUnconfiguredOnce` 가 모듈 전역 상태라 한 프로세스에서 두 번 못 잰다
 * ② `logs/telegram.log` 를 임시 STOCK_ROOT 로 격리해 실제 내용을 읽을 수 있다
 * ③ 자격증명을 게이트 프로세스의 `process.env` 에 심지 않는다.
 *
 * **자격증명 기본값은 빈 문자열이다** — 인자로 주지 않으면 실발송 경로가 애초에 닫힌다.
 * @param env  덮어쓸 환경변수
 * @param body 자식에서 돌 코드. `m`(모듈)·`out`(결과 배열)이 스코프에 있다.
 */
const runTelegram = (env, body) => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'tg-test-'))
  try {
    const r = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const m = await import(${JSON.stringify(pathToFileURL(TELEGRAM_SRC_PATH).href)})\nconst out = []\n` +
          body +
          "\nconsole.log('##R##' + JSON.stringify(out))\n",
      ],
      {
        env: {
          ...process.env,
          STOCK_ROOT: dataRoot,
          TELEGRAM_BOT_TOKEN: '',
          TELEGRAM_CHAT_ID: '',
          TELEGRAM_TIMEOUT_MS: '',
          ...env,
        },
        encoding: 'utf8',
        timeout: 30_000,
      },
    )
    const text = `${r.stdout ?? ''}${r.stderr ?? ''}`
    const line = text.split('\n').find((l) => l.startsWith('##R##'))
    const logFile = join(dataRoot, 'logs', 'telegram.log')
    return {
      code: r.status,
      out: text,
      results: line ? JSON.parse(line.slice(5)) : null,
      log: existsSync(logFile) ? readFileSync(logFile, 'utf8') : '',
    }
  } finally {
    rmSync(dataRoot, { recursive: true, force: true })
  }
}

// 형식만 유효한 **가짜** 자격증명. 실제 값은 `.env` 에만 있고 게이트는 절대 읽지 않는다.
const FAKE_BOT_TOKEN = '1234567890:AAFfakefakefakefakefakefakefake_XYZ'
const FAKE_CHAT_ID = '987654321'
const CONFIGURED_ENV = { TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN, TELEGRAM_CHAT_ID: FAKE_CHAT_ID }

check('G-TG1 ⓐ 카카오 잔재 — TG1 소관 코드에 0건 · 남은 소유자는 알려진 목록 그대로', () => {
  // ⚠️ **무시 판정의 소유자는 `.gitignore` 하나다**(후보 AD) — 아래 `git check-ignore` 가 그것을
  //    읽는다. `skipDirs` 는 순회 가지치기(속도)일 뿐 판정이 아니다. ⛔ 여기에 `release` 같은
  //    산출물 디렉터리를 더하지 마라. ⛔ `git ls-files` 로 갈아타지 마라(미추적 사본을 놓친다).
  const roots = ['engine', 'scripts', 'gui', 'frontend', 'supabase', 'shared']
  const exts = new Set(['.mjs', '.js', '.ts', '.tsx', '.mts', '.cts', '.sql', '.json', '.css'])
  const skipDirs = new Set(['node_modules', 'dist', 'build', '.next'])
  const pattern = /KAKAO_|kapi\.kakao\.com|kauth\.kakao\.com|kakao-token\.json|kakao\.mjs|kakao-test|'kakao'/g
  // ⚠️ 이 게이트 자신은 위 패턴을 리터럴로 품는다 — 스캔에서 뺀다(`G-D5 ⓒ` 와 같은 규약).
  //    ⛔ `docs/` 는 애초에 스캔 대상이 아니다(문서 전환은 TG4·TG5 소관 · 경로 목록에 없다).
  const SELF = join(REPO_ROOT_PATH, 'scripts', 'test-gate.mjs')
  const relPath = (p) => relative(REPO_ROOT_PATH, p).split(sep).join('/')
  const raw = []
  const walk = (dir) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const p = join(dir, e.name)
      if (e.isDirectory()) {
        if (skipDirs.has(e.name)) continue
        walk(p)
      } else if (e.isFile()) {
        const dot = e.name.lastIndexOf('.')
        if (!exts.has(dot >= 0 ? e.name.slice(dot) : '')) continue
        if (p === SELF) continue
        pattern.lastIndex = 0
        if (pattern.test(readFileSync(p, 'utf8'))) raw.push(relPath(p))
      }
    }
  }
  for (const r of roots) walk(join(REPO_ROOT_PATH, r))

  let ignored = new Set()
  if (raw.length > 0) {
    const ci = spawnSync('git', ['check-ignore', '--stdin'], {
      cwd: REPO_ROOT_PATH,
      input: `${raw.join('\n')}\n`,
      encoding: 'utf8',
    })
    // 적중 0건이면 exit 1 · 오류면 128. **거르지 못하면 거르지 않는다** — 조용히 초록이 되는
    // 방향으로 실패하지 않는다.
    if (ci.status === 0) ignored = new Set(ci.stdout.split('\n').map((x) => x.trim()).filter(Boolean))
  }
  const hits = raw.filter((p) => !ignored.has(p)).sort()

  // **아직 카카오를 소유한 파일의 완전 목록.** 늘어나도 줄어도 빨개진다 —
  //   · 늘면: TG1 이 지운 것이 되살아났거나 새 참조가 생겼다
  //   · 줄면: TG2·TG3 가 전환했는데 이 목록이 따라오지 않았다(드리프트)
  // ⛔ 여기에 파일을 **더해서** 초록을 만들지 마라. 전환하거나, 왜 남는지를 옆에 적어라.
  // ✅ TG3 가 전환 완료: daemonControl.ts · settings.ts · SettingsView.tsx · StatusBadges.tsx ·
  //    test-env-config.mjs — **다시 넣지 마라**(되살아나면 이 단언이 빨개지는 것이 정상이다).
  // ✅ TG2 가 전환 완료: watchdog.mjs · supabase-selftest.mjs · notify-daemon-stale/index.ts.
  //    남은 셋은 **전부 영구**다 — 아래에 왜 남는지를 적는다.
  const PENDING = [
    // 0007 의 허용목록 리터럴을 회귀로 잰다. 0007 은 고치지 않으므로 이 단언도 그대로다.
    'scripts/test-supabase-mirror.mjs', //             ⛔ 영구 — 0007 허용목록 회귀
    'supabase/migrations/0007_daemon_watchdog.sql', // ⛔ 영구 — 기존 마이그레이션은 고치지 않는다(0019 가 얹는다)
    // 죽은 시크릿을 **지우는** delete 문이라 그 이름을 품을 수밖에 없다(§5.3-6).
    'supabase/migrations/0019_telegram_watchdog.sql', // ⛔ 영구 — Vault 정리 대상 이름
  ].sort()
  assert.deepEqual(
    hits,
    PENDING,
    `카카오 잔재 목록이 예상과 다르다.\n  실제: ${JSON.stringify(hits)}\n  예상: ${JSON.stringify(PENDING)}`,
  )
})

check('G-TG1 ⓑ 파일 개명 — telegram.mjs·telegram-test.mjs 가 있고 kakao 짝은 사라졌다', () => {
  // ⚠️ `!existsSync(...)` 단독은 경로 오타만 나도 초록이다(이 리포가 실제로 밟은 약한 단언).
  //    **있어야 할 쪽을 함께 단언**해 짝을 맞춘다.
  assert.ok(existsSync(TELEGRAM_SRC_PATH), 'engine/notify/telegram.mjs 가 없다')
  assert.ok(existsSync(join(REPO_ROOT_PATH, 'scripts', 'telegram-test.mjs')), 'scripts/telegram-test.mjs 가 없다')
  assert.ok(!existsSync(join(REPO_ROOT_PATH, 'engine', 'notify', 'kakao.mjs')), 'engine/notify/kakao.mjs 가 남아 있다')
  assert.ok(!existsSync(join(REPO_ROOT_PATH, 'scripts', 'kakao-test.mjs')), 'scripts/kakao-test.mjs 가 남아 있다')
})

check('G-TG1 ⓒ import 5곳이 새 모듈을 가리킨다 (경로 + 이름)', () => {
  // 🚨 경로만 재면 `notifyKakaoBlock` 같은 옛 이름이 남아도 초록이다 — **줄 전체**를 잰다.
  const wants = [
    [
      'engine/daemon.mjs',
      "import { isConfigured as telegramConfigured, notifyBlock, sendText } from './notify/telegram.mjs'",
    ],
    ['scripts/premarket.mjs', "import { sendText } from '../engine/notify/telegram.mjs'"],
    ['scripts/rollover-lines.mjs', "import { notifyBlock } from '../engine/notify/telegram.mjs'"],
    ['scripts/core-monthly.mjs', "await import('../engine/notify/telegram.mjs')"],
    ['scripts/telegram-test.mjs', "import { isConfigured, sendText } from '../engine/notify/telegram.mjs'"],
  ]
  for (const [rel, want] of wants) {
    const src = readFileSync(join(REPO_ROOT_PATH, ...rel.split('/')), 'utf8')
    assert.ok(src.includes(want), `${rel} 의 import 가 바뀌지 않았다 — 기대: ${want}`)
    assert.ok(!/notifyKakaoBlock|kakaoConfigured/.test(src), `${rel} 에 옛 export 이름이 남아 있다`)
  }
  // 데몬 기동 문구도 채널을 말한다(미설정이면 하루치 알림이 조용히 사라지는 축).
  const daemon = readFileSync(join(REPO_ROOT_PATH, 'engine', 'daemon.mjs'), 'utf8')
  assert.ok(daemon.includes('telegramConfigured()'), '기동 시 채널 설정 여부를 알리지 않는다')
  assert.match(daemon, /텔레그램 알림: 미설정/, '미설정 경고 문구가 채널을 말하지 않는다')
})

await check('G-TG2 미설정이면 네트워크에 닿지 않는다 — fetch 호출 0회 (⛔ grep 으로 대신하지 마라)', () => {
  const r = runTelegram(
    {}, // 자격증명 없음(기본값)
    'let calls = 0\n' +
      "globalThis.fetch = async () => { calls += 1; return new Response('{}') }\n" +
      "out.push(await m.sendText('x'))\n" +
      "out.push(await m.sendText('y'))\n" +
      "out.push(await m.notifyBlock({ title: 't', cause: 'c', marker: 'tg-gate' }))\n" +
      'out.push(calls)\n',
  )
  assert.equal(r.code, 0, r.out)
  assert.equal(r.results[3], 0, `미설정인데 fetch 가 ${r.results[3]}회 나갔다`)
  assert.equal(r.results[0].ok, false)
  assert.equal(r.results[0].skipped, true, '미설정 반환에 skipped 가 없다')
  assert.equal(r.results[0].reason, 'telegram-not-configured', `reason 이 다르다: ${r.results[0].reason}`)
  // notifyBlock 도 같은 경로로 접힌다(마커를 쓴 뒤 sendText 가 건너뛴다).
  assert.equal(r.results[2].reason, 'telegram-not-configured', 'notifyBlock 이 다른 경로로 샜다')
  // 로그는 **프로세스당 1줄**. 장중 알림이 수십 건 나도 같아야 한다.
  assert.equal(
    (r.log.match(/skip: 텔레그램 미설정/g) ?? []).length,
    1,
    `미설정 로그가 프로세스당 1줄이 아니다:\n${r.log}`,
  )
})

await check('G-TG3 4096자 상한 — 앞을 남기고 `…(N자 잘림)` 표기 · 서러게이트 보호 · 분할 없음', () => {
  const head = '🔵 매수 체결 — 삼성전자(005930) 무엇/왜가 첫 줄에 있다'
  const long = head + 'x'.repeat(5000)
  const emoji = 'A'.repeat(4000) + '\u{1F600}'.repeat(100)
  const r = runTelegram(
    CONFIGURED_ENV,
    'const seen = []\n' +
      "globalThis.fetch = async (u, init) => { seen.push(JSON.parse(init.body)); return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } }) }\n" +
      `out.push(await m.sendText(${JSON.stringify(long)}))\n` +
      // 서러게이트 경계: 4000자 뒤부터 2코드유닛 이모지가 이어진다 — 절단면이 짝 중간에 온다.
      `out.push(await m.sendText(${JSON.stringify(emoji)}))\n` +
      'out.push(seen)\n',
  )
  assert.equal(r.code, 0, r.out)
  const seen = r.results[2]
  assert.equal(seen.length, 2, `분할 전송이 일어났다 — 요청 ${seen.length}건 (알림 1건 = 사건 1건)`)

  const t = seen[0].text
  assert.ok(t.length <= 4096, `상한 초과 ${t.length}자 — 텔레그램이 400 으로 거부한다`)
  const mk = t.match(/\n…\((\d+)자 잘림\)$/)
  assert.ok(mk, `잘린 사실이 본문에 없다(조용한 절단) — 꼬리 40자: ${JSON.stringify(t.slice(-40))}`)
  assert.equal(t.slice(0, head.length), head, '앞이 아니라 꼬리를 남겼다 — 무엇에 대한 메시지인지가 사라진다')
  // N 이 실제 버린 글자 수와 일치한다(대충 적은 숫자가 아니다).
  assert.equal(Number(mk[1]), long.length - (t.length - mk[0].length), 'N 이 실제 버린 글자 수와 다르다')

  const e = seen[1].text
  const emk = e.match(/\n…\((\d+)자 잘림\)$/)
  assert.ok(emk, '서러게이트 케이스에 잘림 표기가 없다')
  assert.ok(e.length <= 4096, `서러게이트 보정 뒤 상한 초과 ${e.length}자`)
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(e), '짝 없는 상위 서러게이트가 남았다 — 400 을 부른다')
  assert.ok(!/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(e), '짝 없는 하위 서러게이트가 남았다')
  // 🚨 **보정이 실제로 발동했는지**를 잰다. 보정이 없으면 머리 길이가 딱 `4096 - 표기길이` 다.
  assert.equal(
    e.length - emk[0].length,
    4096 - emk[0].length - 1,
    '이모지 경계 보정이 발동하지 않았다(머리가 1자 줄지 않았다)',
  )

  // 구 카카오 경로의 **조용한 절단**이 되살아나지 않는다.
  assert.equal((TELEGRAM_SRC.match(/slice\(0, ?1000\)/g) ?? []).length, 0, 'slice(0, 1000) 조용한 절단이 남아 있다')
})

await check('G-TG4 parse_mode 0건 — 소스 grep + 실제 payload 키 부재 (평문만 보낸다)', () => {
  // ⓐ 소스. 본문의 `*`·`_`·`-` 가 파싱되면 400 이 나거나 표시가 깨진다.
  assert.equal((TELEGRAM_SRC.match(/parse_mode/g) ?? []).length, 0, 'telegram.mjs 에 parse_mode 가 있다')
  // ⓑ 값. 소스 grep 만으로는 배선을 못 잡는다(게이트 규약) — 실제 payload 를 본다.
  const plain = '별표 * 밑줄 _ 괄호 ( 하이픈 - 퍼센트 %'
  const r = runTelegram(
    CONFIGURED_ENV,
    'let body = null\n' +
      "globalThis.fetch = async (u, init) => { body = JSON.parse(init.body); return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } }) }\n" +
      `await m.sendText(${JSON.stringify(plain)})\n` +
      'out.push(body)\nout.push(Object.keys(body).sort())\n',
  )
  assert.equal(r.code, 0, r.out)
  assert.deepEqual(r.results[1], ['chat_id', 'text'], `payload 키가 chat_id·text 둘뿐이 아니다: ${r.results[1]}`)
  assert.equal(r.results[0].chat_id, FAKE_CHAT_ID, 'chat_id 가 실리지 않았다')
  assert.equal(r.results[0].text, plain, '본문이 변형됐다 — 평문 그대로여야 한다')
})

await check('G-TG5 🚨 마스킹 — 봇 토큰·요청 URL 이 반환값·로그 어디에도 남지 않는다', () => {
  // 텔레그램은 토큰이 **URL 경로**에 있다(카카오는 헤더였다). 오류 본문이 요청 URL 을 그대로
  // 되돌려 주는 상황을 스텁으로 만든다 — 이것이 실제 유출 경로다.
  const r = runTelegram(
    CONFIGURED_ENV,
    "globalThis.fetch = async (u) => new Response(JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request at ' + String(u) + ' token=' + process.env.TELEGRAM_BOT_TOKEN }), { status: 400, headers: { 'content-type': 'application/json' } })\n" +
      "out.push(await m.sendText('hi'))\n" +
      // 예외 경로도 같은 방어를 통과해야 한다(`fetch failed` 의 cause·프록시 메시지).
      "globalThis.fetch = async (u) => { throw new TypeError('connect ECONNREFUSED ' + String(u)) }\n" +
      "out.push(await m.sendText('hi'))\n",
  )
  assert.equal(r.code, 0, r.out)
  const dump = JSON.stringify(r.results)
  for (const [label, text] of [
    ['반환값', dump],
    ['로그 파일', r.log],
  ]) {
    assert.ok(!text.includes(FAKE_BOT_TOKEN), `${label}에 봇 토큰 원문이 있다`)
    assert.ok(!text.includes('api.telegram.org'), `${label}에 요청 URL 이 있다 — 토큰이 경로에 있다`)
  }
  // 🚨 **필드를 통째로 지운 것이 아니라 마스킹했는지**를 함께 잰다.
  //    (없는 것을 없다고 재면 진단값을 다 버려도 초록이다 — 이 리포가 밟은 약한 단언 유형)
  assert.equal(r.results[0].ok, false)
  assert.equal(r.results[0].status, 400, '실패 응답의 status 가 사라졌다')
  assert.match(
    r.results[0].response.description,
    /bot\*\*\*|<텔레그램 API>/,
    `응답 본문이 마스킹 흔적 없이 비었다: ${JSON.stringify(r.results[0].response)}`,
  )
  assert.match(r.results[1].error, /<텔레그램 API>/, `예외 메시지에 마스킹 흔적이 없다: ${r.results[1].error}`)
  assert.ok(r.log.includes('send failed 400'), `실패가 로그에 남지 않았다:\n${r.log}`)
})

await check('G-TG5 ⓑ 타임아웃은 httpTimeoutMs() 파생 — 기동 시 await 가 데몬을 멈추지 않는다', () => {
  // 소스 grep(배선) + 실제 소요 시간(값). 둘 중 하나만으로는 못 잡는다.
  assert.match(
    TELEGRAM_SRC,
    /httpTimeoutMs\('TELEGRAM_TIMEOUT_MS', DEFAULT_TELEGRAM_TIMEOUT_MS\)/,
    '타임아웃이 httpTimeoutMs 파생이 아니다',
  )
  assert.match(TELEGRAM_SRC, /signal: AbortSignal\.timeout\(timeoutMs\)/, 'fetch 에 AbortSignal 이 붙지 않았다')
  const t0 = Date.now()
  const r = runTelegram(
    { ...CONFIGURED_ENV, TELEGRAM_TIMEOUT_MS: '1500' },
    // 응답하지 않는 서버. signal 을 존중해야만 끝난다.
    // ⚠️ `AbortSignal.timeout` 의 타이머는 unref 돼 이벤트 루프를 붙잡지 않는다 — 유지
    //    타이머가 없으면 자식이 abort 전에 exit 13(unsettled TLA)으로 끝나 측정이 안 된다.
    'globalThis.fetch = (u, init) => new Promise((_, rej) => {\n' +
    '  const keep = setTimeout(() => {}, 20000)\n' +
    '  init.signal.addEventListener("abort", () => { clearTimeout(keep); rej(init.signal.reason) })\n' +
    '})\n' +
      "out.push(await m.sendText('hang'))\n",
  )
  const elapsed = Date.now() - t0
  assert.equal(r.code, 0, `타임아웃이 없어 자식이 매달렸다\n${r.out}`)
  assert.equal(r.results[0].ok, false)
  assert.match(r.results[0].error, /타임아웃 1500ms/, `env 값이 타임아웃에 반영되지 않았다: ${r.results[0].error}`)
  // 상한만 재면 기본값 8초를 하드코딩해도 통과한다 — 자식 기동(~1초)을 감안한 창으로 잰다.
  assert.ok(elapsed < 6000, `1500ms 로 설정했는데 ${elapsed}ms 걸렸다 — 값이 무시됐다`)
})

// 감시자 소스는 여기(G-TG8)와 아래 TG2 블록이 함께 쓴다 — **한 벌만 읽는다**(두 벌이면
// 한쪽만 갱신되는 날 두 게이트가 다른 파일을 보고 판정한다).
const WATCHDOG_SRC_PATH = join(REPO_ROOT_PATH, 'engine', 'mirror', 'watchdog.mjs')
const WATCHDOG_SRC = readFileSync(WATCHDOG_SRC_PATH, 'utf8')

check('G-TG8 🚨 토큰 갱신 기계 부활 차단 — telegram.mjs · watchdog.mjs (봇 토큰은 만료가 없다)', () => {
  // §0.3 결함의 회귀 잠금: 카카오는 접근토큰이 6시간이고 **갱신 주체가 데몬**이라,
  // 데몬이 6시간 넘게 죽으면 클라우드 감시자까지 벙어리가 됐다.
  for (const bad of ['refresh', 'accessToken', 'access_token', 'expiresAt', 'expires_in', 'getAccessToken', 'kakao']) {
    assert.equal(
      (TELEGRAM_SRC.match(new RegExp(bad, 'g')) ?? []).length,
      0,
      `telegram.mjs 에 갱신 기계 잔재 '${bad}' 가 있다`,
    )
  }
  // 호출을 실제로 끊었는가 — 이름 grep 은 동적 import 를 놓치므로 import 경로 전체를 본다.
  assert.ok(!/from '\.\.\/mirror\//.test(TELEGRAM_SRC), 'telegram.mjs 가 감시자 모듈을 다시 import 한다')
  // 상태 파일 접근은 **하루 1회 마커**뿐이다(자격증명의 소유자는 process.env 하나).
  const stateLines = TELEGRAM_SRC.split('\n').filter((l) => l.includes('statePath('))
  assert.ok(stateLines.length > 0, 'statePath 사용처를 찾지 못했다 — notifyBlock 의 마커가 사라졌나')
  for (const l of stateLines) {
    assert.ok(l.includes('notif-'), `statePath 가 마커 외의 파일을 만진다: ${l.trim()}`)
  }
  // 자격증명은 env 에서만 온다.
  assert.match(TELEGRAM_SRC, /process\.env\[name\]/, '자격증명을 process.env 에서 읽지 않는다')

  // 🚨 **감시자 쪽 절반** (TG2 가 지웠다). 갱신 훅이 여기 되살아나면 §0.3 결함이 그대로
  //    돌아온다 — Vault 값이 6시간마다 만료되고, 갱신 주체가 죽은 데몬이 된다.
  for (const bad of ['readJSON', 'statePath', 'AccessToken', 'access_token', 'expiresAt', 'kakao', 'KAKAO']) {
    assert.equal(
      (WATCHDOG_SRC.match(new RegExp(bad, 'g')) ?? []).length,
      0,
      `watchdog.mjs 에 갱신 기계 잔재 '${bad}' 가 있다`,
    )
  }
})

// ---------------------------------------------------------------------------
// 후보 AK / TG2 — 클라우드 감시자 3점 (watchdog.mjs · 0019 · Edge Function)
//
// 🚨 이 경로의 실패 방식은 **조용하다.** 자격이 덜 갖춰졌는데 URL·KEY 만 Vault 에 올라가면
//    `check_daemon_alive()` 가 stale 을 **claim 하고**(`stale_alerted_at` 소비) 발송에 실패한다 —
//    **그 사이클 경보가 영영 유실되고 다시 울리지 않는다.** 아무것도 안 올리면 `0007:207-212`
//    가 claim 을 되돌려 설정이 끝난 뒤 첫 주기에 울린다. 그래서 **전부 아니면 전무**다.
// ---------------------------------------------------------------------------
console.log('\n후보 AK / TG2 — 클라우드 감시자 (G-TG7 · G-TG9)')

// `WATCHDOG_SRC_PATH`·`WATCHDOG_SRC` 는 G-TG8 앞에서 이미 읽었다 — 여기서 다시 읽지 마라.
const MIG_0019_PATH = join(REPO_ROOT_PATH, 'supabase', 'migrations', '0019_telegram_watchdog.sql')
const MIG_0019 = existsSync(MIG_0019_PATH) ? readFileSync(MIG_0019_PATH, 'utf8') : ''

/**
 * `configureWatchdog` 을 **자식 프로세스**에서 실제로 돌리고 나간 rpc 를 값으로 잡는다.
 *
 * 자식인 이유: 자격증명이 `process.env` 에서 오므로(모듈이 env 를 직접 읽는다) 게이트
 * 프로세스의 env 를 오염시키지 않고 조합을 바꾸려면 프로세스를 갈아야 한다.
 * **스텁은 `globalThis.fetch`** 다 — `rpc` 를 mock 하면 `rest.mjs` 배선을 건너뛰어
 * *"rpc 를 안 불렀다"* 가 아니라 *"내 mock 을 안 불렀다"* 를 재게 된다(대리 지표).
 */
const runWatchdog = (env, cfgUrl = 'https://proj.supabase.co') => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'wd-test-'))
  try {
    const r = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const m = await import(${JSON.stringify(pathToFileURL(WATCHDOG_SRC_PATH).href)})\n` +
          'const calls = []\n' +
          'globalThis.fetch = async (url, init) => {\n' +
          '  calls.push({ url: String(url), body: init?.body ?? null })\n' +
          '  return new Response(null, { status: 204 })\n' +
          '}\n' +
          `const cfg = { url: ${JSON.stringify(cfgUrl)}, key: 'k'.repeat(40), timeoutMs: 5000 }\n` +
          'const res = await m.configureWatchdog(cfg, { log: () => {} })\n' +
          "console.log('##R##' + JSON.stringify({ res, calls }))\n",
      ],
      {
        env: {
          ...process.env,
          STOCK_ROOT: dataRoot,
          WATCHDOG_INVOKE_KEY: '',
          TELEGRAM_BOT_TOKEN: '',
          TELEGRAM_CHAT_ID: '',
          ...env,
        },
        encoding: 'utf8',
        timeout: 30_000,
      },
    )
    const text = `${r.stdout ?? ''}${r.stderr ?? ''}`
    const line = text.split('\n').find((l) => l.startsWith('##R##'))
    const parsed = line ? JSON.parse(line.slice(5)) : { res: null, calls: null }
    return { code: r.status, out: text, res: parsed.res, calls: parsed.calls }
  } finally {
    rmSync(dataRoot, { recursive: true, force: true })
  }
}

const GOOD_KEY = { WATCHDOG_INVOKE_KEY: 'w'.repeat(24) }
/**
 * 🚨 **순서가 규칙의 일부다 — DB 가 발사 스위치로 보는 값(URL·KEY)이 맨 뒤다.**
 *
 * `check_daemon_alive()`(`0007:205-212`)는 **URL·KEY 둘만 보고** 발사할지 claim 을 되돌릴지
 * 정한다 — 텔레그램 자격은 DB 에 노출조차 하지 않는 것이 설계(§5.3-3)라 볼 방법이 없다.
 * 그래서 **URL·KEY 가 먼저 올라가 있으면 claim 되돌리기가 돌지 않는다**: DB 가 "채널 준비됨"
 * 으로 보고 `stale_alerted_at` 을 claim 한 채 발사하고, Edge Function 이
 * `telegram_not_configured` 로 실패해 **그 사이클 경보가 영영 유실된다.**
 * 이 순서면 BOT/CHAT push 가 실패해도 URL·KEY 가 아직 없어 `0007:207-212` 가 claim 을 되돌리고,
 * 설정이 끝난 뒤 첫 주기에 울린다.
 */
const PUSH_NAMES = ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'WATCHDOG_FUNCTION_URL', 'WATCHDOG_INVOKE_KEY']

await check('G-TG7 ⓐ 자격 4종이 갖춰지면 정확히 4건 push — 이름·순서·값을 잰다', () => {
  const r = runWatchdog({ ...GOOD_KEY, ...CONFIGURED_ENV })
  assert.equal(r.code, 0, r.out)
  assert.equal(r.res.configured, true, `configured=false — 사유: ${r.res.reason}`)
  for (const c of r.calls) {
    assert.ok(
      c.url.endsWith('/rest/v1/rpc/watchdog_set_secret'),
      `watchdog_set_secret 이 아닌 곳으로 나갔다: ${c.url}`,
    )
  }
  const bodies = r.calls.map((c) => JSON.parse(c.body))
  // 🚨 순서까지 잰다 — 근거는 위 `PUSH_NAMES` 주석(URL·KEY 를 먼저 올리면 claim 되돌리기가
  //    죽어 그 사이클 경보가 유실된다). ⛔ 기대값을 URL·KEY 앞으로 되돌리지 마라.
  assert.deepEqual(bodies.map((b) => b.p_name), PUSH_NAMES, `push 이름·순서가 다르다`)
  const byName = Object.fromEntries(bodies.map((b) => [b.p_name, b.p_value]))
  // 값이 `.env`·`SUPABASE_URL` 에서 온다 — 이름만 재면 빈 값·엉뚱한 값을 올려도 초록이다.
  assert.equal(byName.WATCHDOG_FUNCTION_URL, 'https://proj.supabase.co/functions/v1/notify-daemon-stale')
  assert.equal(byName.WATCHDOG_INVOKE_KEY, GOOD_KEY.WATCHDOG_INVOKE_KEY)
  assert.equal(byName.TELEGRAM_BOT_TOKEN, FAKE_BOT_TOKEN, '봇 토큰이 .env 값 그대로 올라가지 않았다')
  assert.equal(byName.TELEGRAM_CHAT_ID, FAKE_CHAT_ID, 'chat_id 가 .env 값 그대로 올라가지 않았다')
})

await check('G-TG7 ⓑ WATCHDOG_INVOKE_KEY 가 없거나 짧으면 rpc 0회 — 안 쓰는 기능에 봇 토큰을 올리지 않는다', () => {
  for (const [label, env] of [
    ['미설정', {}],
    ['너무 짧음', { WATCHDOG_INVOKE_KEY: 'short' }],
  ]) {
    const r = runWatchdog({ ...env, ...CONFIGURED_ENV })
    assert.equal(r.code, 0, r.out)
    assert.equal(r.calls.length, 0, `호출 키 ${label}인데 rpc 가 ${r.calls.length}건 나갔다`)
    assert.equal(r.res.configured, false, `호출 키 ${label}인데 configured=true`)
  }
  // SUPABASE_URL 이 없어도 같다(cfg 축) — 지어낸 주소를 올리지 않는다. **값으로 잰다**
  //   (`cfg` 는 인자라 주입할 수 있다 — 소스 grep 으로 대신할 이유가 없다).
  const noUrl = runWatchdog({ ...GOOD_KEY, ...CONFIGURED_ENV }, '')
  assert.equal(noUrl.code, 0, noUrl.out)
  assert.equal(noUrl.calls.length, 0, `SUPABASE_URL 이 없는데 rpc 가 ${noUrl.calls.length}건 나갔다`)
  assert.equal(noUrl.res.configured, false, 'SUPABASE_URL 이 없는데 configured=true')
  assert.match(noUrl.res.reason, /SUPABASE_URL/, `사유가 어떤 값이 없는지 말하지 않는다: ${noUrl.res.reason}`)
})

await check('G-TG7 ⓒ 🚨 텔레그램 자격이 하나라도 없으면 rpc 0회 — 전부 아니면 전무 (부분 push 금지)', () => {
  // ★ 부분 조합이 핵심이다. "둘 다 없음" 만 재면 **봇 토큰만 있는 설치**가 URL·KEY 를 올려
  //   claim 을 소비하는 경로가 초록인 채로 산다.
  for (const [label, env] of [
    ['둘 다 없음', {}],
    ['chat_id 만 없음', { TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN }],
    ['봇 토큰만 없음', { TELEGRAM_CHAT_ID: FAKE_CHAT_ID }],
    ['봇 토큰 형식 무효', { TELEGRAM_BOT_TOKEN: 'not-a-token', TELEGRAM_CHAT_ID: FAKE_CHAT_ID }],
    ['chat_id 형식 무효', { TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN, TELEGRAM_CHAT_ID: '12' }],
  ]) {
    const r = runWatchdog({ ...GOOD_KEY, ...env })
    assert.equal(r.code, 0, r.out)
    assert.equal(r.calls.length, 0, `${label} 인데 rpc 가 ${r.calls.length}건 나갔다 — 부분 push 는 경보를 잃는다`)
    assert.equal(r.res.configured, false, `${label} 인데 configured=true`)
  }
})

await check('G-TG7 ⓓ 🚨 거부 사유에 "미설정" 이 없다 — 있으면 원격 경고가 통째로 삼켜진다', () => {
  // 두 벌의 결합이라 **양쪽을 함께** 잰다: 필터는 `index.mjs` 가, 문자열은 `watchdog.mjs` 가
  // 소유한다. 한쪽만 재면 다른 쪽이 조용히 바뀌어도 초록이다.
  const mirrorIndex = readFileSync(join(REPO_ROOT_PATH, 'engine', 'mirror', 'index.mjs'), 'utf8')
  assert.match(
    mirrorIndex,
    /!\/미설정\/\.test\(w\.reason\)/,
    'index.mjs 의 경고 필터가 바뀌었다 — 아래 문자열 제약의 근거가 사라졌으니 함께 다시 판단해라',
  )
  const r = runWatchdog({ ...GOOD_KEY })
  assert.equal(r.code, 0, r.out)
  assert.ok(r.res.reason, '거부 사유가 비어 있다 — 사유가 없으면 index.mjs 가 아무것도 남기지 않는다')
  assert.ok(
    !/미설정/.test(r.res.reason),
    `사유에 "미설정" 이 들어 있어 원격 로그 경고가 삼켜진다: ${r.res.reason}`,
  )
  // 사유가 무엇을 넣어야 하는지 말해야 한다 — "켰다고 믿는 사람" 이 읽을 유일한 줄이다.
  assert.match(r.res.reason, /TELEGRAM_BOT_TOKEN/, '사유가 어떤 값이 없는지 말하지 않는다')
})

check('G-TG9 🚨 0019 허용목록 ↔ watchdog.mjs push 이름 집합이 같다 (갈리면 감시자가 조용히 죽는다)', () => {
  assert.ok(MIG_0019.length > 0, 'supabase/migrations/0019_telegram_watchdog.sql 이 없다')
  // 실제로 push 하는 이름을 소스에서 뽑는다 — 상수 목록을 믿지 않는다.
  const pushed = [...WATCHDOG_SRC.matchAll(/p_name: '([A-Z_]+)'/g)].map((m) => m[1])
  assert.deepEqual(pushed, PUSH_NAMES, 'watchdog.mjs 의 push 이름이 바뀌었다')

  // `watchdog_secret` · `watchdog_set_secret` 두 벌 모두 같은 집합이어야 한다.
  const allow = [...MIG_0019.matchAll(/p_name not in \(([^)]*)\)/g)].map((m) =>
    [...m[1].matchAll(/'([A-Z_]+)'/g)].map((x) => x[1]),
  )
  assert.equal(allow.length, 2, `0019 의 허용목록이 2벌이 아니다 (발견 ${allow.length}벌)`)
  const want = [...PUSH_NAMES].sort()
  for (const set of allow) {
    assert.deepEqual([...set].sort(), want, `허용목록이 push 대상과 다르다: ${JSON.stringify(set)}`)
  }
  // 카카오 통로는 drop 된다 — 남기면 다음 세션이 살아 있는 경로로 읽는다.
  assert.match(MIG_0019, /drop function if exists public\.watchdog_kakao_token\(\)/, '옛 통로를 drop 하지 않는다')
  // Vault 정리 블록은 **던지면 안 된다** — 던지면 스키마 버전이 영구히 멈춘다.
  const cleanup = MIG_0019.slice(MIG_0019.indexOf('delete from vault.secrets'))
  assert.match(cleanup, /exception when others then\s*\n\s*raise notice/, 'Vault 정리 예외를 notice 로 접지 않는다')
})

check('G-TG9 ⓑ 같은 4종을 상태 조회·selftest 도 본다 (한 곳만 늘면 확인 절차가 거짓말을 한다)', () => {
  // 함수 경계로 잘라서 본다 — 자르지 않으면 §5.3-6 의 delete 문(`KAKAO_ACCESS_TOKEN` 포함)이
  // 같은 정규식에 걸려 **검사 대상이 파일 전체**가 된다.
  const i = MIG_0019.indexOf('function public.watchdog_status')
  const j = MIG_0019.indexOf('revoke all on function public.watchdog_status', i)
  assert.ok(i >= 0 && j > i, 'watchdog_status 함수 경계를 찾지 못했다')
  const statusNames = [...MIG_0019.slice(i, j).matchAll(/where name in \(([^)]*)\)/g)]
  assert.equal(statusNames.length, 1, 'watchdog_status 안의 시크릿 이름 목록이 1벌이 아니다')
  assert.deepEqual(
    [...statusNames[0][1].matchAll(/'([A-Z_]+)'/g)].map((x) => x[1]).sort(),
    [...PUSH_NAMES].sort(),
    'watchdog_status 가 세는 시크릿 집합이 push 대상과 다르다',
  )
  const selftest = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'supabase-selftest.mjs'), 'utf8')
  const need = selftest.match(/const need = \[([^\]]*)\]/)
  assert.ok(need, 'supabase-selftest.mjs 의 need 목록을 찾지 못했다')
  assert.deepEqual(
    [...need[1].matchAll(/'([A-Z_]+)'/g)].map((x) => x[1]).sort(),
    [...PUSH_NAMES].sort(),
    'selftest 가 확인하는 시크릿 집합이 push 대상과 다르다 — §10-7 절차가 거짓이 된다',
  )
})

check('G-TG4 ⓒ Edge Function 도 평문만 보낸다 — 발송 body 리터럴이 chat_id·text 둘뿐', () => {
  // §8.2 의 G-TG4 는 *"telegram.mjs·Edge Function 소스"* 를 잰다. 로컬 절반은 TG1 이 닫았고
  // 함수 본문을 텔레그램으로 바꾼 것이 TG2 라 나머지 절반을 여기서 닫는다.
  // ⛔ 단순 `parse_mode` grep 으로 재지 마라 — 이 파일은 *"⛔ parse_mode 를 넣지 마라"* 라는
  //    금지 주석을 2건 품고 있어 **주석이 있다는 이유로 빨개진다**(대리 지표).
  //    재는 것은 **성질**이다: 실제로 나가는 payload 의 키 집합.
  const fn = readFileSync(
    join(REPO_ROOT_PATH, 'supabase', 'functions', 'notify-daemon-stale', 'index.ts'),
    'utf8',
  )
  const i = fn.indexOf('api.telegram.org')
  assert.ok(i > 0, 'Edge Function 이 텔레그램으로 보내지 않는다')
  const m = /body: JSON\.stringify\(\{([^}]*)\}\)/.exec(fn.slice(i))
  assert.ok(m, '텔레그램 발송의 body 리터럴을 찾지 못했다')
  const keys = m[1].split(',').map((s) => s.trim().split(':')[0].trim()).filter(Boolean).sort()
  assert.deepEqual(keys, ['chat_id', 'text'], `발송 payload 키가 chat_id·text 둘뿐이 아니다: ${keys}`)
  // 발송 실패 응답도 **키 집합으로** 잰다(같은 이유 — 금지어 grep 은 금지 주석에 걸린다).
  // 텔레그램 오류 본문은 요청 URL 을 echo 할 수 있고 그 URL 에 봇 토큰이 들어 있다
  // (카카오는 헤더였다 — 축이 다르다). ⛔ `description`·URL·스택을 여기에 더하지 마라.
  const err = /json\(502, \{([^}]*telegram_send_failed[^}]*)\}\)/.exec(fn)
  assert.ok(err, '발송 실패 응답 리터럴을 찾지 못했다')
  const errKeys = err[1].split(',').map((s) => s.trim().split(':')[0].trim()).filter(Boolean).sort()
  assert.deepEqual(errKeys, ['code', 'error', 'status'], `실패 응답 키가 늘었다: ${errKeys}`)
})

// ---------------------------------------------------------------------------
console.log('\n후보 AK / TG3 — GUI 설정·배지 + 🚨 미설정 판정 축 (G-TG6 · G-TG10)')

const tg3Req = createRequire(import.meta.url)
const TG3_SETTINGS_TS = readFileSync(join(REPO_ROOT_PATH, 'gui', 'main', 'settings.ts'), 'utf8')
const TG3_SETTINGS_VIEW = readFileSync(
  join(REPO_ROOT_PATH, 'gui', 'renderer', 'src', 'components', 'SettingsView.tsx'),
  'utf8',
)
const TG3_STATUS_BADGES = readFileSync(
  join(REPO_ROOT_PATH, 'gui', 'renderer', 'src', 'components', 'StatusBadges.tsx'),
  'utf8',
)
const TG3_DAEMON_CONTROL_TS = readFileSync(join(REPO_ROOT_PATH, 'gui', 'main', 'daemonControl.ts'), 'utf8')
const TG3_TELEGRAM_TEST = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'telegram-test.mjs'), 'utf8')

/**
 * `const <name> = /…/flags` 의 정규식 **리터럴 문자열**을 소스에서 그대로 뽑는다.
 *
 * ⛔ 평가한 `RegExp` 끼리 비교하지 마라 — `source` 가 같아도 flags 가 다를 수 있고, 무엇보다
 *    G-TG6 이 재려는 것은 *"문자 단위로 같다"* 이다(사람이 한쪽만 고치는 것을 막는 축).
 */
const tg3ReLiteral = (src, name, where) => {
  const m = new RegExp(`const\\s+${name}\\s*=\\s*(/[^\\n]*/[a-z]*)`).exec(src)
  assert.ok(m, `${where} 에서 ${name} 리터럴을 찾지 못했다 — 이름이 바뀌었나`)
  return m[1]
}

/** 소스에서 뽑은 리터럴을 실제 판정에 쓴다(리터럴 동일성 + 값 단언을 함께 재는 규약). */
const tg3Compile = (lit) => {
  const end = lit.lastIndexOf('/')
  return new RegExp(lit.slice(1, end), lit.slice(end + 1))
}

check('G-TG6 🚨 검증 정규식 2벌 동일 — telegram.mjs ↔ gui/main/settings.ts', () => {
  // 갈리면 **GUI 가 통과시킨 값을 엔진이 거부한다** — 저장은 됐는데 알림은 안 온다(조용한 실패).
  // 2벌인 것은 계층 경계 때문이다(⛔ gui/main 이 엔진 모듈을 import 하게 만들지 마라 · 후보 P).
  for (const [engineName, guiName] of [
    ['BOT_RE', 'TELEGRAM_BOT_RE'],
    ['CHAT_RE', 'TELEGRAM_CHAT_RE'],
  ]) {
    assert.equal(
      tg3ReLiteral(TG3_SETTINGS_TS, guiName, 'gui/main/settings.ts'),
      tg3ReLiteral(TELEGRAM_SRC, engineName, 'engine/notify/telegram.mjs'),
      `${engineName} ↔ ${guiName} 리터럴이 갈렸다 — GUI 가 통과시킨 값을 엔진이 거부한다`,
    )
  }
})

check('G-TG6 ⓑ 값 단언 — 플레이스홀더·짧은 값은 떨어지고 그룹 음수 chat_id 는 통과한다', () => {
  // 리터럴 동일성(위)만 재면 *"둘 다 똑같이 틀린"* 경우를 못 잡는다. 소스에서 뽑은 그 리터럴로
  // 실제 판정을 돌린다. ⚠️ 아래 토큰은 **형식만 맞춘 가짜다** — ⛔ 실 자격증명을 게이트에 적지 마라.
  const bot = tg3Compile(tg3ReLiteral(TELEGRAM_SRC, 'BOT_RE', 'engine/notify/telegram.mjs'))
  const chat = tg3Compile(tg3ReLiteral(TELEGRAM_SRC, 'CHAT_RE', 'engine/notify/telegram.mjs'))
  for (const [re, value, want, label] of [
    [bot, '8012345678:AAHk9xQ-_zZ1234567890abcdefghijklmno', true, '정상 봇 토큰'],
    [bot, '봇_토큰을_여기에', false, '.env.example 한글 플레이스홀더'],
    [bot, '', false, '빈 값'],
    [bot, '8012345678:short', false, '시크릿부 30자 미만'],
    [bot, '8012345678', false, '콜론 없음'],
    [chat, '123456789', true, '개인 chat_id'],
    [chat, '-1001234567890', true, '그룹 chat_id(음수)'],
    [chat, '숫자를_여기에', false, '한글 플레이스홀더'],
    [chat, '1234', false, '5자리 미만'],
    [chat, '', false, '빈 값'],
  ]) {
    assert.equal(re.test(value), want, `${label}: ${JSON.stringify(value)} 판정이 ${want} 여야 한다`)
  }
})

check('G-TG10 ⓐ 🚨 미설정 마커 2벌 동일 — telegram-test.mjs ↔ daemonControl.ts ↔ dist', () => {
  const cli = /const SKIPPED_MARKER = '([^']+)'/.exec(TG3_TELEGRAM_TEST)
  const gui = /const TELEGRAM_SKIPPED_MARKER = '([^']+)'/.exec(TG3_DAEMON_CONTROL_TS)
  assert.ok(cli, 'telegram-test.mjs 에 SKIPPED_MARKER 가 없다 — 미설정이 다시 조용해진다')
  assert.ok(gui, 'daemonControl.ts 에 TELEGRAM_SKIPPED_MARKER 가 없다')
  assert.equal(gui[1], cli[1], '마커 2벌이 갈렸다 — 미설정이 "발송 성공" 으로 읽힌다')

  // 실 spawn 경로가 읽는 것은 **dist** 다. ⓑ 가 값으로 재지만, 빌드 누락은 여기서 먼저 잡는다.
  assert.ok(
    readFileSync(guiDaemonControlJs, 'utf8').includes(cli[1]),
    'gui/dist/main/daemonControl.js 에 마커가 없다 — build:main 이 반영되지 않았다',
  )

  // ⛔ **성공 경로에서 찍으면 안 된다** — 그러면 모든 발송이 "미설정" 으로 읽혀 진짜 사고가 묻힌다.
  //    마커 출력이 `if (!isConfigured())` 분기 안(= 그 분기의 exit 앞)인지를 위치로 잰다.
  const guardAt = TG3_TELEGRAM_TEST.indexOf('if (!isConfigured())')
  const printAt = TG3_TELEGRAM_TEST.indexOf('console.log(SKIPPED_MARKER)')
  const exitAt = TG3_TELEGRAM_TEST.indexOf('process.exit(0)', guardAt)
  assert.ok(
    guardAt >= 0 && printAt > guardAt && exitAt > printAt,
    '마커 출력이 미설정 분기 밖이다 — 성공 경로에서도 찍히면 모든 발송이 "미설정" 으로 읽힌다',
  )
  // ⛔ **CLI 가 argv 본문을 stdout 으로 되울리면 안 된다** — 호출부는 stdout 에서 마커를 찾는다.
  //    되울리는 순간, 본문에 마커 문자열이 든 알림 1건이 **발송 성공을 "미설정" 으로 뒤집는다**
  //    (사용자 메시지는 이 리포 밖에서도 온다 — `premarket.ts` 의 게이트 사유 문자열 등).
  assert.ok(
    !/console\.log\([^)]*\b(text|custom)\b/.test(TG3_TELEGRAM_TEST),
    'telegram-test.mjs 가 본문을 stdout 으로 되울린다 — 마커 판정이 본문에 오염된다',
  )
  // 미설정의 exit 코드는 **0 이 옳다**(§12.1 `AJ` 승계 — 미설정은 실패가 아니다).
  // ⛔ exit 1 로 되돌리지 마라 — 알림 미설정이 자동 START 실패로 보고된다.
  assert.ok(
    !/process\.exit\(1\)/.test(TG3_TELEGRAM_TEST.slice(guardAt, exitAt)),
    '미설정 분기가 exit 1 로 끝난다 — 미설정은 실패가 아니다',
  )
})

await check('G-TG10 ⓑ 🚨 미설정 설치에서 실 spawn 경로가 로그를 남긴다 (mock 우회 없음)', async () => {
  // ⚠️ **이 축을 mock 으로 재면 안 된다.** `G-AG18` 은 notifier 를 주입해 실 spawn 경로를
  //    우회했고, 그래서 *"exit 0 = 발송 성공"* 함정이 게이트 전부 초록인 채 살아 있었다.
  //    여기서는 주입 없이(`_setTelegramNotifierForTest(null)` 상태) **진짜 자식**을 띄운다.
  const dc = tg3Req(guiDaemonControlJs)
  // ⚠️ `createRequire` 캐시를 앞 블록들과 공유한다 — 그쪽이 mock 을 복원하지 않았으면 여기서
  //    재는 대상이 통째로 바뀐다(실패 방향이라 안전하긴 하나, 원인이 엉뚱한 곳을 가리킨다).
  //    **이 테스트는 자족해야 한다** — 실 경로를 명시적으로 되돌리고 시작한다.
  dc._setTelegramNotifierForTest(null)
  const dataRoot = mkdtempSync(join(tmpdir(), 'tg3-unconfigured-'))
  // `--env-file` 은 파일이 **없으면 exit 9** 다 → code!==0 이라 "발송 실패" 로 읽혀 재려는 축
  // (미설정)이 측정되지 않는다. 빈 파일로 둔다.
  writeFileSync(join(dataRoot, '.env'), '')

  // 🚨 `childProc.run` 이 `{ ...process.env }` 를 자식에 넘긴다 — 이 PC 에 실 자격증명이
  //    export 돼 있으면 **게이트가 실제 텔레그램을 쏜다.** 빈 값으로 덮어 그 경로를 닫는다.
  const saved = { bot: process.env.TELEGRAM_BOT_TOKEN, chat: process.env.TELEGRAM_CHAT_ID }
  process.env.TELEGRAM_BOT_TOKEN = ''
  process.env.TELEGRAM_CHAT_ID = ''

  const errs = []
  const origError = console.error
  console.error = (...a) => errs.push(a.map(String).join(' '))
  try {
    await dc.sendAutoStartNotification(
      { repo: REPO_ROOT_PATH, data: dataRoot },
      '자동 START 성공 — 게이트 픽스처\n둘째 줄은 로그에 실리지 않는다',
    )
  } finally {
    console.error = origError
    for (const [k, v] of [
      ['TELEGRAM_BOT_TOKEN', saved.bot],
      ['TELEGRAM_CHAT_ID', saved.chat],
    ]) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
    rmSync(dataRoot, { recursive: true, force: true })
  }

  assert.equal(
    errs.length,
    1,
    `미설정인데 로그가 ${errs.length}건이다 — 조용한 실패가 이 스펙의 최대 위험이다\n${errs.join('\n')}`,
  )
  assert.match(errs[0], /미설정/, `로그가 미설정을 말하지 않는다: ${errs[0]}`)
  // 미설정과 발송 실패는 **사용자가 고칠 것이 다르다** — 섞어 적으면 진단이 어긋난다.
  assert.ok(!/발송 실패|exit /.test(errs[0]), `미설정이 발송 실패로 보고된다: ${errs[0]}`)
  // 무엇을 못 받았는지가 실려야 한다 — 다만 **첫 줄만**(본문 전체는 로그를 삼킨다).
  assert.match(errs[0], /자동 START 성공/, `잃어버린 알림의 내용이 없다: ${errs[0]}`)
  assert.ok(!errs[0].includes('둘째 줄'), `본문 전체가 로그에 실린다 — 첫 줄만 남긴다: ${errs[0]}`)

  // 소스 축 — **두 분기가 같은 방어를 건다.** 값으로 잰 것은 미설정 분기 하나뿐이고(위),
  // 실패 분기의 `r.stderr` 는 자식이 쓴 것이라 무엇이 실릴지 이쪽이 정할 수 없다.
  // 한쪽만 `scrub` 하면 안전한 경로와 아닌 경로가 같은 함수 안에 공존한다.
  for (const line of TG3_DAEMON_CONTROL_TS.split('\n').filter((l) => l.includes('[gui] 텔레그램'))) {
    if (!/\$\{/.test(line)) continue // 보간이 없는 줄은 자식 출력을 싣지 않는다
    assert.match(line, /scrub\(/, `텔레그램 로그 줄이 scrub 을 거치지 않는다: ${line.trim()}`)
  }
})

check('G-TG10 ⓒ GUI 설정 필드 — chat_id 는 가리지 않는다 · main↔renderer secret 일치', () => {
  // main 의 `FIELDS` 가 정본(저장·검증)이고 renderer 의 `FieldMeta` 는 **입력 타입**을 정한다.
  // 갈리면 password 칸에 넣은 값이 화면으로 되돌아온다.
  const flagAfter = (src, anchor, where) => {
    const i = src.indexOf(anchor)
    assert.ok(i >= 0, `${where} 에 ${anchor} 가 없다`)
    const m = /secret:\s*(true|false)/.exec(src.slice(i, i + 400))
    assert.ok(m, `${where} 의 ${anchor} 에서 secret 플래그를 찾지 못했다`)
    return m[1] === 'true'
  }
  for (const key of ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID']) {
    assert.equal(
      flagAfter(TG3_SETTINGS_VIEW, `key: '${key}'`, 'SettingsView.tsx'),
      flagAfter(TG3_SETTINGS_TS, `${key}: {`, 'gui/main/settings.ts'),
      `${key} 의 secret 플래그가 main↔renderer 에서 갈렸다`,
    )
  }
  // ★ 봇 토큰만 가린다. **chat_id 는 보여야 한다** — 가리면 "알림이 안 온다" 의 원인이 토큰인지
  //   chat_id 인지 사용자가 구분할 수 없다(⛔ hidden 으로도 바꾸지 마라 · 스펙 §7.2).
  assert.equal(flagAfter(TG3_SETTINGS_TS, 'TELEGRAM_BOT_TOKEN: {', 'settings.ts'), true, '봇 토큰이 노출된다')
  assert.equal(
    flagAfter(TG3_SETTINGS_TS, 'TELEGRAM_CHAT_ID: {', 'settings.ts'),
    false,
    'chat_id 를 가리면 오설정 진단이 불가능해진다',
  )
  // ⛔ 알림은 **필수가 아니다** — 필수로 올리면 알림 설정 하나가 그날 손절 감시를 0으로 만든다.
  const req = /REQUIRED_KEYS\s*=\s*\[([^\]]*)\]/.exec(
    readFileSync(join(REPO_ROOT_PATH, 'gui', 'main', 'envFile.ts'), 'utf8'),
  )
  assert.ok(req, 'envFile.ts 의 REQUIRED_KEYS 를 찾지 못했다')
  assert.ok(!/TELEGRAM/.test(req[1]), 'TELEGRAM_* 이 필수 키가 됐다 — 알림 미설정이 데몬 기동을 막는다')
})

check('G-TG10 ⓓ 배지 ↔ 설정 섹션 앵커가 이어진다 (문구 고정)', () => {
  // 배지를 눌러 해당 칸으로 가는 경로다 — 리터럴이 갈리면 스크롤이 **조용히** 죽는다.
  assert.match(TG3_STATUS_BADGES, /section:\s*'telegram'/, '배지의 section 이 telegram 이 아니다')
  assert.match(TG3_SETTINGS_VIEW, /bind\('telegram'\)/, 'SettingsView 에 telegram 앵커가 없다')
  assert.match(
    TG3_SETTINGS_VIEW,
    /SettingsSection\s*=\s*'kis'\s*\|\s*'telegram'/,
    "SettingsSection 타입에 'telegram' 이 없다",
  )
  // ⛔ 문구를 바꾸지 마라 — 사용자가 잃는 것은 "채널" 이 아니라 **체결 사실**이다.
  assert.ok(
    TG3_STATUS_BADGES.includes('알림 꺼짐 — 체결돼도 알려주지 않습니다'),
    '배지 문구가 바뀌었다 — 무엇을 잃는지가 사라지면 사용자가 켜지 않는다',
  )
  // 두 화면이 같은 축을 본다. **부재·null 을 견뎌야 한다** — 구버전 main 이 이 키를 안
  // 내려보내면 `?.set` 없이 터지고, 렌더러에 ErrorBoundary 가 0건이라 크래시는 곧 START 경로
  // 상실이다(④ 가 밟은 유형).
  for (const [src, where] of [
    [TG3_STATUS_BADGES, 'StatusBadges.tsx'],
    [TG3_SETTINGS_VIEW, 'SettingsView.tsx'],
  ]) {
    assert.match(src, /TELEGRAM_BOT_TOKEN\?\.set/, `${where} 가 봇 토큰 설정 여부를 옵셔널 체이닝으로 읽지 않는다`)
    assert.match(src, /TELEGRAM_CHAT_ID\?\.set/, `${where} 가 chat_id 설정 여부를 옵셔널 체이닝으로 읽지 않는다`)
  }
})

check('G-AO1 ★ 하트비트 배너의 assertive 영역이 나이를 담지 않는다 (후보 AO · 개정판 · 소스 + 문구 불변)', () => {
  // 추적 파일만 본다(빌드 산출물 배제 · `G-Z11` 규약).
  const BANNER = 'frontend/src/components/HeartbeatBanner.tsx'
  const FRESHNESS = 'frontend/src/lib/freshness.ts'
  const tracked = spawnSync('git', ['ls-files', 'frontend/src'], {
    cwd: REPO_ROOT_PATH,
    encoding: 'utf8',
  })
  assert.equal(tracked.status, 0, 'git ls-files 실패')
  const frontendFiles = tracked.stdout.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
  const frontendFileSet = new Set(frontendFiles)
  assert.ok(frontendFileSet.has(BANNER), `${BANNER} 이 추적 파일에 없다 — 경로가 바뀌었다`)
  assert.ok(frontendFileSet.has(FRESHNESS), `${FRESHNESS} 이 추적 파일에 없다 — 경로가 바뀌었다`)

  // ⓐ 구조 — **JSX 영역만** 본다(⚠️ 파일 전체로 재면 주석에 리터럴을 적기만 해도 빨개진다).
  //    `indexOf` 가 -1 이면 fail-closed(검사 대상을 못 찾았다는 뜻이지 통과가 아니다).
  const bannerSrc = readFileSync(join(REPO_ROOT_PATH, BANNER), 'utf8')
  const jsxStart = bannerSrc.indexOf('return (')
  assert.ok(jsxStart >= 0, "HeartbeatBanner.tsx 에서 'return (' 을 찾지 못했다 — JSX 영역을 특정할 수 없다(fail-closed)")
  const jsx = bannerSrc.slice(jsxStart)

  const alertCount = (jsx.match(/role="alert"/g) ?? []).length
  assert.equal(alertCount, 2, `JSX 영역의 role="alert" 가 ${alertCount}건이다 — 정확히 2건이어야 한다(침묵 축도 이 값이 잠근다)`)

  const leadSpan = '<span role="alert">{parts.lead}</span>'
  const restSpan = '<span role="alert">{parts.rest}</span>'
  assert.ok(jsx.includes(leadSpan), 'lead 를 담은 alert 스팬이 정확한 형태로 없다')
  assert.ok(jsx.includes(restSpan), 'rest 를 담은 alert 스팬이 정확한 형태로 없다')

  const ageNeedle = '{parts.age}'
  const ageCount = jsx.split(ageNeedle).length - 1
  assert.equal(ageCount, 1, `JSX 영역의 ${ageNeedle} 가 ${ageCount}건이다 — 정확히 1건이어야 한다`)

  // ⛔ 옛 판독 "두 매치 밖" 은 스팬 리터럴 안에 {parts.age} 가 물리적으로 들어갈 수 없어 구조적으로
  //    항상 참이었다(죽은 단언 · `Z-1` 유형) — 뺐다. 대신 §B-4 가 새로 세운 두 축을 잰다.
  const ariaLiveCount = (jsx.match(/aria-live/g) ?? []).length
  assert.equal(ariaLiveCount, 0, `JSX 영역에 aria-live 가 ${ariaLiveCount}건이다 — live region 재낭독 결함이 부활한다`)
  const ariaHiddenCount = (jsx.match(/aria-hidden/g) ?? []).length
  assert.equal(ariaHiddenCount, 0, `JSX 영역에 aria-hidden 이 ${ariaHiddenCount}건이다 — 나이를 읽을 수 없게 만든다(§B-4)`)

  // §9.4 확정 문장 — ⓑ·ⓒ 가 함께 쓴다.
  const literals3 = [
    '데몬 응답 없음 · ',
    '보유 종목 수를 확인하지 못했습니다. 손절 감시가 멈춰 있을 수 있습니다 — PC 상태를 확인하세요.',
    '종목의 손절 감시가 멈춰 있을 수 있습니다. PC 상태를 확인하세요.',
  ]

  // ⓑ 조립 원천 1벌 — **함수 이름이 아니라 성질을 잰다**(개명이라는 정상 변경까지 빨개지면 안 된다).
  const freshnessSrc = readFileSync(join(REPO_ROOT_PATH, FRESHNESS), 'utf8')
  const assemblerExports = freshnessSrc.match(/export function heartbeatBanner\w*/g) ?? []
  assert.equal(
    assemblerExports.length,
    1,
    `freshness.ts 가 export 하는 배너 조립 함수가 ${assemblerExports.length}건이다 — 정확히 1개여야 한다: ${assemblerExports.join(', ')}`,
  )

  // 문장 리터럴은 freshness.ts 밖(추적된 frontend/src 전체)에 0건이어야 한다 — 조립 원천이 갈리면
  // 검색이 한쪽만 고친 상태를 놓친다.
  for (const rel of frontendFiles) {
    if (rel === FRESHNESS) continue
    const body = readFileSync(join(REPO_ROOT_PATH, rel), 'utf8')
    for (const lit of literals3) {
      const n = body.split(lit).length - 1
      assert.equal(n, 0, `${rel} 에 배너 문장 리터럴 "${lit}" 이 있다 — 조립 원천이 2벌이다`)
    }
  }

  assert.match(
    bannerSrc,
    /import\s*\{[^}]*\bheartbeatBannerParts\b[^}]*\}\s*from\s*['"]\.\.\/lib\/freshness['"]/,
    'HeartbeatBanner.tsx 가 heartbeatBannerParts 를 import 로 배선하지 않는다',
  )

  // ⓒ 문구 불변 — §9.4 확정 문장 3개가 `freshness.ts` 안에 각각 1건 + 선행 줄바꿈(소스형 `\n보유 `) 2건.
  //    🆕 선행 `\n` 은 문장의 일부다(§B-4) — 지우면 보이는 문자열이 바뀌는데 옛 목록은 이 축을 못 잡았다.
  for (const lit of literals3) {
    const n = freshnessSrc.split(lit).length - 1
    assert.equal(n, 1, `문구 "${lit}" 가 freshness.ts 에 ${n}건이다 — 정확히 1건이어야 한다(§9.4 확정 문구)`)
  }
  // ⚠️ 여기의 `'\\n보유 '` 는 이스케이프 2글자(백슬래시+n)를 **소스 문자열 그대로** 센다 — 실제
  //    줄바꿈 문자로 치환해 세면 안 된다(치환하면 파일에 실제 개행이 없으므로 항상 0건이 되어 죽는다).
  const nlBoyuNeedle = '\\n보유 '
  const nlBoyuCount = freshnessSrc.split(nlBoyuNeedle).length - 1
  assert.equal(nlBoyuCount, 2, `freshness.ts 의 소스형 '\\n보유 ' 가 ${nlBoyuCount}건이다 — 정확히 2건이어야 한다(선행 줄바꿈 보존)`)
})

// ---------------------------------------------------------------------------
// 후보 AQ — GUI 배치의 자식 출력이 마스킹을 거쳐 파일에 보관된다 (G-AQ1)
//
// 자식을 **실제로** 돌려 파일 내용을 본다(대리 지표 금지). ⓒ 가 이 게이트의 존재 이유다 —
// 청크 단위 scrub 은 앱키가 청크 경계에 걸리는 날에만 새서 **대부분의 실행에서 초록**이다.
// 그래서 자식이 비밀값을 여러 write 로 **일부러 쪼개** 내보낸다.
// ---------------------------------------------------------------------------
console.log('\n후보 AQ — 배치 로그 보관 (G-AQ1)')
{
  const aqChildJs = join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'childProc.js')
  const aqSinkJs = join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'logSink.js')
  check('G-AQ1 gui/dist/main/childProc.js·logSink.js 존재 (없으면 npm --prefix gui run build:main)', () => {
    assert.ok(existsSync(aqChildJs), `${aqChildJs} 없음`)
    assert.ok(existsSync(aqSinkJs), `${aqSinkJs} 없음`)
  })
  if (existsSync(aqChildJs) && existsSync(aqSinkJs)) {
    const aqReq = createRequire(import.meta.url)
    const aqChild = aqReq(aqChildJs)
    const aqSink = aqReq(aqSinkJs)
    const APPKEY = 'PSgateFAKEappkeyAbCdEfGhIjKlMnOpQrStUvWx' // 40자
    const BOTTOK = '1234567890:AAHgateFAKEbotTOKENabcdefghijklmnopq'
    const ACCT = '50123456789'
    const dataRoot = mkdtempSync(join(tmpdir(), 'aq1-'))
    const brokenRoot = mkdtempSync(join(tmpdir(), 'aq1b-'))
    try {
      writeFileSync(join(dataRoot, '.env'), `KIS_APP_KEY=${APPKEY}\nTELEGRAM_BOT_TOKEN=${BOTTOK}\n`)
      aqChild.loadMaskTargets(dataRoot)
      const logPath = join(dataRoot, 'logs', `gate-probe-${aqSink.kstDate()}.log`)
      // 비밀값 3종을 7자·6자·나머지로 쪼개 80ms 간격 write — 수신 측에서 청크가 갈리게 한다.
      const probe =
        `const K=${JSON.stringify(APPKEY)},T=${JSON.stringify(BOTTOK)},N=${JSON.stringify(ACCT)};` +
        'const sl=(ms)=>new Promise((r)=>setTimeout(r,ms));' +
        '(async()=>{' +
        "for(let i=0;i<400;i++)console.log('filler-'+i+'-'+'y'.repeat(50));" +
        "console.error('stderr-line-1');await sl(100);" +
        "for(const s of [K,T,N]){process.stdout.write('leak:'+s.slice(0,7));await sl(80);" +
        "process.stdout.write(s.slice(7,13));await sl(80);process.stdout.write(s.slice(13)+'\\n');await sl(80)}" +
        "process.stderr.write('err:'+K.slice(0,5));await sl(80);process.stderr.write(K.slice(5)+'\\n');" +
        "console.log('tail-line')})()"
      const logOpt = { dataRoot, name: 'gate-probe' }
      // end() 는 완료를 기다리지 않는다(best-effort) — 푸터가 n건 보일 때까지 폴링한다. 상한 5초를 넘기면
      // 그냥 돌아가고 뒤의 단언이 빨갛게 만든다(고정 sleep 은 느린 머신에서 헛빨강 · 빠른 머신에서 낭비).
      const aqWaitEnd = async (path, name, n) => {
        for (const t0 = Date.now(); Date.now() - t0 < 5_000; await new Promise((res) => setTimeout(res, 20))) {
          if (existsSync(path) && readFileSync(path, 'utf8').split(` END ${name} code=`).length - 1 >= n) return
        }
      }

      await check('G-AQ1 ⓐ ★ 자식 출력 전문(16KB 초과)이 헤더·푸터와 함께 파일에 남는다', async () => {
        const r = await aqChild.run(process.execPath, ['-e', probe], REPO_ROOT_PATH, 30_000, {}, logOpt)
        assert.equal(r.code, 0, `자식 실패 (${r.stderr})`)
        assert.match(r.stdout, /tail-line/, '반환 stdout 이 달라졌다')
        assert.ok(r.stdout.length <= 16_000, `반환 버퍼 상한이 바뀌었다: ${r.stdout.length}`)
        await aqWaitEnd(logPath, 'gate-probe', 1)
        assert.ok(existsSync(logPath), `${logPath} 없음 — sink 배선이 없다`)
        const body = readFileSync(logPath, 'utf8')
        assert.equal((body.match(/^===== .+ START gate-probe =====$/gm) ?? []).length, 1, 'START 헤더가 1건이 아니다')
        assert.equal((body.match(/ END gate-probe code=0 /g) ?? []).length, 1, 'END 푸터(code=0)가 1건이 아니다')
        assert.equal((body.match(/^filler-\d+-y{50}$/gm) ?? []).length, 400, '본문 400줄 전부가 남지 않았다 (CAPTURE_MAX 우회 실패)')
        assert.ok(body.length > 20_000, `파일이 전문보다 작다: ${body.length}`)
        assert.match(body, /^stderr-line-1$/m, 'stderr 가 파일에 없다')
      })

      await check('G-AQ1 ⓒ ★★ 청크 경계로 쪼갠 비밀값이 파일에 평문으로 남지 않는다', async () => {
        assert.ok(existsSync(logPath), `${logPath} 없음`)
        const body = readFileSync(logPath, 'utf8')
        assert.equal(body.includes(APPKEY), false, 'KIS 앱키 평문이 파일에 있다 — 청크 단위 scrub 인가')
        assert.equal(body.includes(BOTTOK.slice(BOTTOK.indexOf(':'))), false, '봇 토큰 뒷부분(:AAH…)이 평문으로 남았다')
        assert.equal(body.includes(BOTTOK.slice(0, 10)), false, '봇 토큰 숫자 접두부가 남았다')
        assert.equal(body.includes(ACCT), false, '8자리 이상 숫자(계좌번호류)가 평문으로 남았다')
        assert.ok(body.includes('[비밀값마스킹]'), '[비밀값마스킹] 이 0건이다')
        assert.equal(body.includes('KIS 키 마스킹됨'), false, '옛 라벨(KIS 키 마스킹됨)이 남았다 — 봇 토큰에 KIS 라벨이 붙는다')
      })

      check('G-AQ1 ⓒ-2 가린 라벨 뒤에서도 URL 자격증명 규칙이 사용자 부분까지 잡는다 (라벨 공백 금지)', () => {
        const out = aqChild.scrub(`fetch https://gateuser:${APPKEY}@example.com/x 실패`)
        assert.equal(out, 'fetch https://[자격증명 마스킹됨]@example.com/x 실패', `라벨이 URL 규칙을 깨뜨렸다: ${out}`)
      })

      // 강제 flush 픽스처 공용 — 싱크 하나에 feed 들을 넣고 푸터까지 기다린 뒤 파일 본문을 준다.
      const aqFlushBody = async (name, feeds) => {
        const path = join(dataRoot, 'logs', `${name}-${aqSink.kstDate()}.log`)
        const sink = aqSink.createLogSink(dataRoot, name, aqChild.scrub)
        assert.ok(sink, 'createLogSink 가 null')
        const feed = sink.feeder()
        for (const s of feeds) feed(s)
        sink.end(`===== END ${name} code=0 =====`)
        await aqWaitEnd(path, name, 1)
        const body = readFileSync(path, 'utf8')
        assert.equal(body.split(` END ${name} code=`).length - 1, 1, '푸터가 없다')
        return body
      }
      // 공백 있는 개행 없는 채움 — 강제 flush 가 공백 경계에서 자르는 경로를 탄다.
      const aqSpaced = 'x'.repeat(99) + ' '
      const AQ_SPACED_N = 700 // 70,000자 > 64KB

      await check('G-AQ1 ⓖ ★ 개행 없는 64KB 강제 flush 경계에 걸친 비밀값이 쪼개져 새지 않는다', async () => {
        // 온전히 도착한 키 40개가 자름선 부근을 덮고 · 마지막 키는 20자만 도착한 상태로 64KB 를 넘긴다.
        const body = await aqFlushBody('gate-flush', [
          aqSpaced.repeat(AQ_SPACED_N) + ` ${APPKEY}`.repeat(40) + ` ${APPKEY.slice(0, 20)}`,
          `${APPKEY.slice(20)}\n`,
        ])
        assert.equal(body.includes(APPKEY.slice(0, 12)), false, '키 앞 조각이 평문으로 남았다')
        assert.equal(body.includes(APPKEY.slice(-12)), false, '키 뒤 조각이 평문으로 남았다')
        assert.equal(body.split('[비밀값마스킹]').length - 1, 41, '가린 키가 41건이 아니다')
        assert.equal(body.split('x').length - 1, 99 * AQ_SPACED_N, '강제 flush 가 본문을 잃거나 두 번 썼다')
      })

      await check('G-AQ1 ⓖ-2 ★★ 숫자 접두부만 도착한 봇 토큰·계좌번호가 자름선에 걸려도 나머지가 새지 않는다', async () => {
        // 가린 문자열을 자르면 숫자 규칙이 `1234567890` 을 먼저 라벨로 바꿔 놓아, 이어 오는 `:AAH…` 에
        // 값 대조가 빗나간다(합성 안정성 결함 · 재리뷰 재현). 계좌번호는 앞 9자리만 가려지고 `89` 가 붙는다.
        const body = await aqFlushBody('gate-flush-num', [
          aqSpaced.repeat(AQ_SPACED_N) + ' tok=' + BOTTOK.slice(0, 10),
          BOTTOK.slice(10) + ' ' + aqSpaced.repeat(AQ_SPACED_N) + ' acct=' + ACCT.slice(0, 9),
          `${ACCT.slice(9)} done\n`,
        ])
        assert.equal(body.includes(BOTTOK.slice(10)), false, '봇 토큰 비밀 부분(:AAH…)이 평문으로 남았다 — 가린 뒤 잘랐다')
        assert.equal(body.includes(BOTTOK.slice(0, 10)), false, '봇 토큰 숫자 접두부가 남았다')
        assert.ok(body.includes('tok=[비밀값마스킹]'), '봇 토큰이 값 대조로 통째 가려지지 않았다')
        assert.equal(/마스킹됨\]\d/.test(body), false, '숫자 라벨 뒤에 숫자가 붙었다 — 계좌번호 뒤 조각이 샜다')
        assert.ok(/acct=\[숫자 마스킹됨\] done/.test(body), '계좌번호가 한 번에 가려지지 않았다')
      })

      await check('G-AQ1 ⓖ-3 ★ 공백 없는 64KB 초과 덩어리는 조각을 남기지 않고 통째로 생략한다', async () => {
        // 어디를 잘라도 비밀값이 걸칠 수 있는 경우 — 누설 쪽이 아니라 과잉 생략 쪽이어야 한다.
        const body = await aqFlushBody('gate-flush-blob', [
          'head ' + 'z'.repeat(70_000) + APPKEY.slice(0, 20),
          'z'.repeat(70_000) + BOTTOK.slice(0, 10),
          BOTTOK.slice(10) + ' after-blob\n',
        ])
        assert.equal(body.includes(APPKEY.slice(0, 12)), false, '키 앞 조각이 남았다')
        assert.equal(body.includes(BOTTOK.slice(10)), false, '봇 토큰 비밀 부분이 남았다')
        assert.equal(body.includes('zzzz'), false, '덩어리 조각이 남았다 — 생략이 아니라 잘랐다')
        assert.ok(body.includes('[공백 없는 긴 덩어리 생략'), '생략 표지가 없다')
        assert.ok(/^head /m.test(body) && body.includes(' after-blob'), '덩어리 앞뒤 본문을 잃었다')
      })

      await check('G-AQ1 ⓗ ★ 청크 경계에서 쪼개진 한글이 깨지지 않는다 (화면 버퍼·파일 둘 다)', async () => {
        const utf8Path = join(dataRoot, 'logs', `gate-utf8-${aqSink.kstDate()}.log`)
        const probeKo =
          "const b=Buffer.from('한글경계-확인\\n','utf8');" +
          'process.stdout.write(b.subarray(0,1));setTimeout(()=>process.stdout.write(b.subarray(1)),150)'
        const r = await aqChild.run(process.execPath, ['-e', probeKo], REPO_ROOT_PATH, 30_000, {}, { dataRoot, name: 'gate-utf8' })
        assert.equal(r.code, 0, `자식 실패 (${r.stderr})`)
        assert.match(r.stdout, /^한글경계-확인$/m, `반환 stdout 의 한글이 깨졌다: ${JSON.stringify(r.stdout)}`)
        await aqWaitEnd(utf8Path, 'gate-utf8', 1)
        const body = readFileSync(utf8Path, 'utf8')
        assert.match(body, /^한글경계-확인$/m, '파일의 한글이 깨졌다 — 청크마다 toString 하고 있다')
        assert.equal(body.includes('\uFFFD'), false, '파일에 U+FFFD 가 있다')
      })

      await check('G-AQ1 ⓑ 같은 날 재실행은 append — START 헤더 정확히 2건', async () => {
        const r = await aqChild.run(process.execPath, ['-e', "console.log('second')"], REPO_ROOT_PATH, 30_000, {}, logOpt)
        assert.equal(r.code, 0)
        await aqWaitEnd(logPath, 'gate-probe', 2)
        const body = readFileSync(logPath, 'utf8')
        assert.equal((body.match(/^===== .+ START gate-probe =====$/gm) ?? []).length, 2, '앞 실행이 덮였다 (truncate)')
        assert.match(body, /^second$/m)
      })

      await check('G-AQ1 ⓓ 로그를 못 열어도 자식은 돌고 반환이 같다 · createLogSink 는 null', async () => {
        writeFileSync(join(brokenRoot, 'logs'), 'logs 자리에 파일') // mkdir 실패 유도
        assert.equal(aqSink.createLogSink(brokenRoot, 'gate-probe', (s) => s), null, 'createLogSink 가 null 을 돌려주지 않았다')
        const r = await aqChild.run(process.execPath, ['-e', "console.log('ok')"], REPO_ROOT_PATH, 30_000, {}, {
          dataRoot: brokenRoot,
          name: 'gate-probe',
        })
        assert.equal(r.code, 0, `자식이 실패했다 (${r.stderr})`)
        assert.match(r.stdout, /^ok/)
      })
    } finally {
      await rm(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
      await rm(brokenRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    }
  }

  check('G-AQ1 ⓔ 로깅 대상은 호출부 리터럴 4종 · 텔레그램 자식은 0건', () => {
    // 주석을 걷어낸 뒤 잰다 — 주석 속 리터럴이 개수를 채우면 배선이 빠져도 초록이다.
    // (`https://` 같은 문자열 속 `//` 는 앞 글자가 `:` 라 걷히지 않는다.)
    const src = (f) =>
      readFileSync(join(REPO_ROOT_PATH, 'gui', 'main', f), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/.*$/gm, '$1')
    const count = (s, needle) => s.split(needle).length - 1
    // `open` 위치의 `(` 부터 짝이 맞는 `)` 까지(호출 인자 전체).
    const callText = (s, open) => {
      let depth = 0
      let j = open
      for (; j < s.length; j++) {
        if (s[j] === '(') depth++
        else if (s[j] === ')' && --depth === 0) break
      }
      return s.slice(open, j + 1)
    }
    assert.equal(count(src('premarket.ts'), "name: 'premarket'"), 1, "premarket.ts 의 name: 'premarket' 가 1건이 아니다")
    assert.equal(count(src('rollover.ts'), "name: 'rollover'"), 1, "rollover.ts 의 name: 'rollover' 가 1건이 아니다")
    const pm = src('postmarket.ts')
    assert.equal(count(pm, "'settle-day'"), 1, "postmarket.ts 의 'settle-day' 가 1건이 아니다")
    assert.equal(count(pm, "'core-monthly'"), 1, "postmarket.ts 의 'core-monthly' 가 1건이 아니다")
    // ★ 성질: 기본 실행기가 받은 logName 을 run() 의 로그 인자로 **실제로** 넘긴다. 호출부가 이름을
    // 넘겨도 여기서 버리면 settle-day·core-monthly 는 파일이 안 생긴다(개수 세기는 그걸 못 잡는다).
    const drAt = pm.indexOf('const defaultRunner')
    const exAt = pm.indexOf('exec:', drAt)
    const roAt = pm.indexOf('rollover:', exAt)
    const runAt = pm.indexOf('run(', exAt)
    assert.ok(drAt >= 0 && exAt > drAt && runAt > exAt && runAt < roAt, 'postmarket.ts 의 defaultRunner.exec → run( 을 찾지 못했다')
    assert.match(pm.slice(exAt, runAt), /^exec:\s*\([^)]*\blogName\b[^)]*\)\s*=>\s*$/, 'defaultRunner.exec 가 logName 을 받지 않는다')
    const runArgs = callText(pm, runAt + 'run'.length)
    assert.match(
      runArgs,
      /\{\s*dataRoot\s*:\s*roots\.data\s*,\s*name\s*:\s*logName\s*,?\s*\}\s*,?\s*\)$/,
      `defaultRunner.exec 가 run() 의 마지막 인자로 { dataRoot, name: logName } 을 넘기지 않는다:\n${runArgs}`,
    )
    // daemonControl 의 runChild( 호출 인자 전체를 괄호 짝으로 잘라 본다(함수 경계 판독이 아니다).
    const dc = src('daemonControl.ts')
    let calls = 0
    for (let i = dc.indexOf('runChild('); i >= 0; i = dc.indexOf('runChild(', i + 1)) {
      const argText = callText(dc, i + 'runChild'.length)
      calls++
      assert.equal(
        /\bname\s*:|dataRoot\s*:/.test(argText),
        false,
        `daemonControl.ts 의 runChild 호출에 로그 인자가 있다(§1.3 — 봇 토큰이 URL 에 있다):\n${argText}`,
      )
    }
    assert.ok(calls >= 1, 'daemonControl.ts 에 runChild( 호출이 없다 — 판독 대상이 사라졌다')
  })

  check('G-AQ1 ⓕ kstDate 정의는 logSink.ts 한 곳 · daemonControl 은 import', () => {
    const dir = join(REPO_ROOT_PATH, 'gui', 'main')
    const owners = readdirSync(dir)
      .filter((f) => f.endsWith('.ts'))
      .flatMap((f) => (readFileSync(join(dir, f), 'utf8').match(/function kstDate\s*\(/g) ?? []).map(() => f))
    assert.deepEqual(owners, ['logSink.ts'], `kstDate 정의 위치: ${owners.join(', ')}`)
    assert.match(
      readFileSync(join(dir, 'daemonControl.ts'), 'utf8'),
      /import\s*\{[^}]*\bkstDate\b[^}]*\}\s*from\s*'\.\/logSink'/,
      'daemonControl.ts 가 kstDate 를 logSink 에서 import 하지 않는다',
    )
  })
}

// ---------------------------------------------------------------------------
// 후보 AQ — 로그 보존 정리가 대상만 지운다 (G-AQ2)
//
// 같은 디렉터리에 **지우면 안 되는 것**이 있다 — `telegram.log`(발송 이력 누적) ·
// `monthly-track/`(월간 트랙 원장). 픽스처 전수로 잰다.
// ---------------------------------------------------------------------------
console.log('\n후보 AQ — 로그 보존 정리 (G-AQ2)')
{
  const aq2Dir = join(REPO_ROOT_PATH, 'gui', 'main')
  check('G-AQ2 ⓐ 보존 일수 리터럴은 logSink.ts 한 곳', () => {
    assert.equal((readFileSync(join(aq2Dir, 'logSink.ts'), 'utf8').match(/LOG_RETENTION_DAYS\s*=\s*30/g) ?? []).length, 1)
    for (const f of readdirSync(aq2Dir).filter((x) => x.endsWith('.ts') && x !== 'logSink.ts')) {
      assert.equal(/LOG_RETENTION_DAYS\s*=/.test(readFileSync(join(aq2Dir, f), 'utf8')), false, `${f} 에 보존 일수 사본이 있다`)
    }
  })

  const aq2SinkJs = join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'logSink.js')
  check('G-AQ2 ⓑ ★ pruneLogs 는 이름 규약 + 최상위 파일 + 30일 초과만 지운다', () => {
    assert.ok(existsSync(aq2SinkJs), `${aq2SinkJs} 없음 (npm --prefix gui run build:main)`)
    const { pruneLogs } = createRequire(import.meta.url)(aq2SinkJs)
    const now = new Date('2026-09-23T03:00:00Z') // KST 2026-09-23 12:00
    const ago = (n) => new Date(Date.parse('2026-09-23T00:00:00Z') - n * 86_400_000).toISOString().slice(0, 10)
    const root = mkdtempSync(join(tmpdir(), 'aq2-'))
    try {
      const logs = join(root, 'logs')
      mkdirSync(join(logs, 'monthly-track'), { recursive: true })
      // ⑨ 이름은 규약에 맞지만 **디렉터리**다 — 최상위 파일 조건·재귀 삭제 금지를 잰다.
      mkdirSync(join(logs, 'archive-2020-01-01.log'), { recursive: true })
      const keep = [
        `daemon-${ago(0)}.log`, // ① 오늘
        `premarket-${ago(29)}.log`, // ② 29일 전
        'telegram.log', // ⑤ 날짜 없는 누적
        join('monthly-track', '2026-09.json'), // ⑥ 디렉터리 안
        'daemon-2026-13-45.log', // ⑦ 불가능한 날짜
        'daemon-2025-02-30.log', // ⑦' 불가능한 **과거** 날짜 — 왕복 검사를 빼면 이것이 지워진다
        '메모.txt', // ⑧
        join('archive-2020-01-01.log', 'inner.txt'), // ⑨ 디렉터리 안
      ]
      const gone = [`premarket-${ago(31)}.log`, `daemon-${ago(400)}.log`] // ③ ④
      // mtime 은 **전부 400일 전**으로 심는다 — 이름이 아니라 mtime 으로 판정하는 회귀가 오면
      // 지우면 안 되는 파일(①②⑤…)이 사라져 빨개진다(방금 만든 파일이면 그 회귀가 초록이다).
      const old = new Date(Date.parse('2026-09-23T00:00:00Z') - 400 * 86_400_000)
      for (const f of [...keep, ...gone]) {
        writeFileSync(join(logs, f), 'x')
        utimesSync(join(logs, f), old, old)
      }
      pruneLogs(root, { now })
      for (const f of keep) assert.ok(existsSync(join(logs, f)), `${f} 가 지워졌다 — 지우면 안 되는 파일이다`)
      for (const f of gone) assert.equal(existsSync(join(logs, f)), false, `${f} 가 남았다 — 30일 초과인데 안 지웠다`)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  check('G-AQ2 ⓒ pruneLogs 는 index.ts 기동 경로 try 안에서만 불린다', () => {
    const idx = readFileSync(join(aq2Dir, 'index.ts'), 'utf8')
    assert.equal((idx.match(/pruneLogs\(/g) ?? []).length, 1, 'index.ts 의 pruneLogs( 호출이 1건이 아니다')
    assert.match(idx, /try\s*\{\s*pruneLogs\(/, 'pruneLogs 가 try 블록 안에 있지 않다')
    for (const f of readdirSync(aq2Dir).filter((x) => x.endsWith('.ts') && x !== 'index.ts')) {
      const n = (readFileSync(join(aq2Dir, f), 'utf8').match(/(?<!function )\bpruneLogs\(/g) ?? []).length
      assert.equal(n, 0, `${f} 가 pruneLogs 를 부른다 — 배치 경로 호출 금지`)
    }
  })
}

// ---------------------------------------------------------------------------
// 후보 AV — 2단계 실패 알림이 제외 사유를 게이트별로 싣는다 · 사유 줄의 경로 치환 (G-AV1)
//   (docs/WORK-2026-09-23-av-premarket-failure-reasons.md §6)
//
// 소스 판독(ⓐⓑⓒⓗⓚ)과 값 단언(ⓑⓓⓔⓕⓖⓘⓙ)을 **함께** 둔다 — 값 단언은 호출부 배선을 못 보고,
// 소스 단언은 동작을 못 본다. ⓒ 는 G-AG10 안에, ⓔ 는 G-AG11 안에 있다.
// ⚠️ 구간 경계는 **괄호 짝 세기**로 자른다 — 첫 `])` 는 템플릿 안에 속을 수 있다. 짝을 못 찾으면 실패.
// ---------------------------------------------------------------------------
console.log('\n후보 AV — 장전 실패 알림 사유 분해 · 경로 치환 (G-AV1)')
{
  const BP = await import('./build-plan.mjs')
  const { formatScreeningFailure, redactPaths, PATH_ROOTS } = PREMARKET_MOD
  const { homedir } = await import('node:os')
  const { parse } = await import('node:path')
  const avBuildCode = agStripComments(readFileSync(AG_BUILD, 'utf8'))
  const avPmCode = agStripComments(readFileSync(AG_PREMARKET, 'utf8'))

  /** `code[open]` 의 여는 괄호에 짝이 되는 닫는 괄호 위치. 못 찾으면 -1(호출부가 실패로 판정한다). */
  const avMatch = (code, open) => {
    const pairs = { '(': ')', '[': ']', '{': '}' }
    const close = pairs[code[open]]
    if (!close) return -1
    let depth = 0
    for (let i = open; i < code.length; i += 1) {
      if (code[i] === code[open]) depth += 1
      else if (code[i] === close) {
        depth -= 1
        if (depth === 0) return i
      }
    }
    return -1
  }
  /** `marker` 가 나타나는 모든 곳에서, marker 끝의 여는 괄호부터 짝까지의 구간. */
  const avSpans = (code, marker) => {
    const out = []
    for (let i = code.indexOf(marker); i !== -1; i = code.indexOf(marker, i + 1)) {
      const open = i + marker.length - 1
      const end = avMatch(code, open)
      assert.ok(end > open, `${marker} 의 짝 괄호를 찾지 못했다 — 구간이 파일 전체가 되어 단언이 초록인 채로 죽는다`)
      out.push(code.slice(open, end + 1))
    }
    return out
  }
  /** 함수 본문(선언 ~ 줄머리 `}`) — CRLF 안전 · 못 찾으면 실패. */
  const avFnBody = (code, decl) => {
    const s = code.indexOf(decl)
    assert.ok(s > 0, `${decl} 선언을 찾지 못했다`)
    const m = /\r?\n\}(\r?\n|$)/.exec(code.slice(s))
    assert.ok(m, `${decl} 본문 끝을 찾지 못했다`)
    return code.slice(s, s + m.index)
  }

  check('G-AV1 ⓐ 우회 push 0건 — skipped.push( 는 pushSkip 본문 1 + alloc 병합 1 · pushSkip 호출 23곳', () => {
    const pushes = [...avBuildCode.matchAll(/skipped\.push\(/g)].length
    assert.equal(pushes, 2, `build-plan 의 skipped.push( 가 ${pushes}건이다 — 사유 코드 없이 제외하는 지점이 생겼다`)
    assert.match(avFnBody(avBuildCode, 'export function pushSkip('), /skipped\.push\(text\)/, 'pushSkip 본문이 skipped 에 넣지 않는다')
    assert.match(avBuildCode, /skipped\.push\(\.\.\.alloc\.skipped\)/, 'alloc 병합 지점이 사라졌다')
    const calls = [...avBuildCode.matchAll(/(?<!function )\bpushSkip\(/g)].length
    assert.equal(calls, 23, `pushSkip 호출이 ${calls}곳이다 — 스펙 §3 의 23지점과 다르다`)
  })

  check('G-AV1 ⓑ 코드 집합 — 소스 리터럴 ∪ assignByPriority 두 코드 == PLAN_SKIP_REASON 키 (양방향)', () => {
    const lit = [...avBuildCode.matchAll(/\bpushSkip\(\s*skipped,\s*reasons,\s*'([A-Z_]+)'/g)].map((m) => m[1])
    const assign = avFnBody(avBuildCode, 'export function assignByPriority(')
    const assignCodes = [...assign.matchAll(/'(STRATEGY_[A-Z_]+)'/g)].map((m) => m[1])
    assert.deepEqual([...new Set(assignCodes)].sort(), ['STRATEGY_CONDITION', 'STRATEGY_UNASSIGNED'], 'assignByPriority 의 두 코드가 다르다')
    // 리터럴이 아닌 호출은 assignByPriority 의 1건뿐이다(그 밖은 코드가 소스에서 안 보여 이 게이트를 우회한다).
    const nonLit = [...avBuildCode.matchAll(/(?<!function )\bpushSkip\(\s*skipped,\s*reasons,(?!\s*')/g)].length
    assert.equal(nonLit, 1, `리터럴이 아닌 사유 코드 호출이 ${nonLit}건이다`)
    assert.match(assign, /pushSkip\(skipped, reasons, code,/, '비리터럴 호출이 assignByPriority 밖에 있다')
    const src = new Set([...lit, ...assignCodes])
    const keys = new Set(Object.keys(BP.PLAN_SKIP_REASON))
    assert.equal(keys.size, 16, `PLAN_SKIP_REASON 이 ${keys.size}개다 — 스펙 R1 은 16개`)
    for (const k of keys) assert.ok(src.has(k), `PLAN_SKIP_REASON.${k} 를 쓰는 지점이 없다(죽은 코드)`)
    for (const k of src) assert.ok(keys.has(k), `표에 없는 사유 코드 '${k}' 를 쓴다 — 집계에서 조용히 빠진다`)
    for (const [k, v] of Object.entries(BP.PLAN_SKIP_REASON)) {
      assert.ok(typeof v === 'string' && v !== '' && !/\d{6}/.test(v), `라벨 ${k} 가 비었거나 티커를 품는다`)
    }
  })

  check('G-AV1 ⓓ 순수 함수 — allocate 3코드 · assign 조건/정원/0전략 · 4인자 호환 · 텍스트 불변 · 정렬', () => {
    const alloc = BP.allocateCandidates(
      [
        { ticker: 'A', budgetKRW: 1_000_000, capitalBucket: 'satellite' },
        { ticker: 'B', budgetKRW: 0, capitalBucket: 'satellite' },
        { ticker: 'C', budgetKRW: 999_000_000, capitalBucket: 'satellite' },
        { ticker: 'D', budgetKRW: 1_000_000, capitalBucket: 'satellite' },
        { ticker: 'E', budgetKRW: 1_000_000, capitalBucket: 'satellite' },
      ],
      { coreNewEntryCapKRW: 0, regimeSatelliteCapKRW: 10_000_000, regimeMaxPositions: 2 },
    )
    assert.deepEqual(alloc.accepted.map((c) => c.ticker), ['A', 'D'])
    assert.deepEqual(alloc.reasons, { BUDGET_INVALID: 1, BUDGET_SHORT: 1, REGIME_MAX_POSITIONS: 1 })
    assert.equal(Object.values(alloc.reasons).reduce((s, n) => s + n, 0), alloc.skipped.length, 'allocate Σcount ≠ skipped')
    // 텍스트 불변 — 기존 문구와 정확히 일치(stderr·로그·기존 게이트가 이 문자열을 읽는다).
    assert.equal(alloc.skipped[0], 'B 예산 이상 (0)')
    assert.equal(alloc.skipped[2], 'E 국면 포지션 상한 2건 초과 (우선순위 하위)')

    const keys = Object.keys(strategyRules).slice(0, 6)
    assert.equal(keys.length, 6, '규칙 있는 전략이 6개 미만이다 — 픽스처를 고쳐라')
    const list = (maxPos) =>
      keys.map((k) => ({
        key: k,
        strategy: { strategy_key: k, allowed_regimes: ['UPTREND'], take_profit_2_pct: 10, max_positions: maxPos },
      }))
    const cand = () => [{ ticker: 'X', indicators: {} }] // 지표 부재 → 모든 규칙이 조건 거부
    const sum = (r) => Object.values(r).reduce((s, n) => s + n, 0)

    const sk1 = []
    const r1 = {}
    BP.assignByPriority(cand(), list(3), 'UPTREND', sk1, r1)
    assert.deepEqual(r1, { STRATEGY_CONDITION: 1 }, `① 6전략 전부 조건 거부가 ${JSON.stringify(r1)} 로 세어졌다`)
    assert.equal(sk1[0], 'X 활성 전략 6개 배정 실패 — 정원 소진/미적격 0개 · 후보 조건 불충족 6개 (§7)')

    const sk2 = []
    const r2 = {}
    BP.assignByPriority(cand(), list(0), 'UPTREND', sk2, r2)
    assert.deepEqual(r2, { STRATEGY_UNASSIGNED: 1 }, `② 정원 0 이 ${JSON.stringify(r2)} 로 세어졌다`)

    const sk3 = []
    const r3 = {}
    BP.assignByPriority(cand(), [], 'UPTREND', sk3, r3)
    assert.deepEqual(r3, { STRATEGY_UNASSIGNED: 1 }, `③ 활성 전략 0개가 ${JSON.stringify(r3)} 로 세어졌다 — "조건 불충족" 거짓 라벨`)
    for (const [sk, r] of [[sk1, r1], [sk2, r2], [sk3, r3]]) assert.equal(sum(r), sk.length, 'assign Σcount ≠ skipped')

    const sk4 = []
    BP.assignByPriority(cand(), list(3), 'UPTREND', sk4) // ④ 5번째 인자 없음 — 기존 호출 계약
    assert.deepEqual(sk4, sk1, '④ 4인자 호출의 skipped 가 다르다')

    // 정렬 — 건수 내림차순 · 동률은 선언 순서 · 0 과 표에 없는 코드는 싣지 않는다.
    const s = BP.summarizeSkipReasons({ HELD: 1, QUOTE_NOT_LIVE: 1, FINANCIAL: 3, BOGUS: 2, PRICE_INSANE: 0 })
    assert.deepEqual(
      s.map((x) => [x.code, x.count]),
      [['FINANCIAL', 3], ['QUOTE_NOT_LIVE', 1], ['HELD', 1]],
    )
    assert.equal(s[0].label, BP.PLAN_SKIP_REASON.FINANCIAL)
  })

  await check('G-AV1 ⓕ 대조 — 라이브 시세 · §7 조건 위반 → STRATEGY_CONDITION · 문구가 ⓔ 와 다르다', async () => {
    const root = mkdtempSync(join(tmpdir(), 'gate-av-cond-'))
    // 시세는 **라이브**(open > 0)다 — 그래도 시가 미형성으로 세어지면 분류가 거짓이다.
    const live = (p) => ({ ...agDeadQuote(p), stck_oprc: String(p) })
    const stub = await agStubKis((t) => (t === '000660' || t === '035720' ? live(60_000) : null))
    try {
      const stateDir = join(root, 'state')
      mkdirSync(stateDir, { recursive: true })
      writeFileSync(
        join(stateDir, 'regime.json'),
        JSON.stringify({ asOfDate: agToday, regime: 'SIDEWAYS', params: { allowNewEntry: true, maxPositions: 3 } }),
      )
      writeFileSync(join(stateDir, 'strategies.json'), JSON.stringify({ updatedAt: new Date().toISOString(), strategies: SEED_STRATEGIES }))
      writeFileSync(
        join(stateDir, 'settings.json'),
        JSON.stringify({ updatedAt: new Date().toISOString(), settings: { ...SEED_SETTINGS, sideways_strategy_keys: ['rsi2-pullback'] } }),
      )
      // rsi2-pullback: rsi2 ≤ 10 AND prevClose > sma200. 둘 다 한 축씩 어긴다.
      writeFileSync(
        join(stateDir, `premarket-stage1-${agToday}.json`),
        JSON.stringify({
          asOfDate: agToday,
          regime: 'SIDEWAYS',
          candidates: [
            { ticker: '000660', name: 'SK하이닉스', market: 'KOSPI', indicators: { rsi2: 50, prevClose: 100, sma200: 90 } },
            { ticker: '035720', name: '카카오', market: 'KOSPI', indicators: { rsi2: 5, prevClose: 80, sma200: 90 } },
          ],
        }),
      )
      const r = await agRun([AG_PREMARKET, '--stage', '2'], agStubEnv(root, stub.url))
      assert.equal(r.code, 1, `2단계가 exit 1 이 아니다 (실측 ${r.code}): ${r.out.slice(-1500)}`)
      const draft = JSON.parse(readFileSync(join(stateDir, `plan-draft-${agToday}.json`), 'utf8'))
      const codes = draft.screening.reasons.map((x) => x.code)
      assert.ok(codes.includes('STRATEGY_CONDITION'), `조건 불충족이 세어지지 않았다: ${JSON.stringify(draft.screening)}`)
      assert.ok(!codes.includes('QUOTE_NOT_LIVE'), `라이브 시세인데 시가 미형성으로 세어졌다: ${JSON.stringify(draft.screening)}`)
      assert.equal(
        draft.screening.reasons.reduce((s, x) => s + x.count, 0),
        draft.screening.skipped,
        'Σcount ≠ skipped',
      )
      const res = avResultOf(r.out)
      assert.ok(res, 'PREMARKET_RESULT 줄이 없다')
      assert.match(res.reason, /전략 조건 불충족/, `사유에 조건 라벨이 없다: ${res.reason}`)
      assert.ok(avDeadReason, 'G-AG11(ⓔ) 이 실패 사유를 남기지 않았다 — 대조 대상이 없다')
      assert.notEqual(res.reason, avDeadReason, '"시간 탓" 과 "살 게 없다" 가 같은 문구다 — 이 후보의 존재 이유가 무너졌다')
    } finally {
      await stub.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  check('G-AV1 ⓖ formatScreeningFailure — 유효/부재/Σ불일치/원소손상 · 16코드 길이 · stderr·티커 0건', () => {
    const lab = BP.PLAN_SKIP_REASON
    const ok = formatScreeningFailure({
      inputs: 15,
      accepted: 0,
      skipped: 15,
      reasons: [
        { code: 'STRATEGY_CONDITION', label: lab.STRATEGY_CONDITION, count: 14 },
        { code: 'FINANCIAL', label: lab.FINANCIAL, count: 1 },
      ],
    })
    assert.equal(ok, '후보 15종목이 전부 제외됐다 — 제외 15건: 전략 조건 불충족(§7) 14 · 재무 게이트 1')
    const fb = '후보 15종목이 전부 제외됐다 (제외 15건 · 사유 집계를 읽지 못했다)'
    const outs = [ok]
    for (const bad of [
      { inputs: 15, accepted: 0, skipped: 15 }, // 부재(옛 초안)
      { inputs: 15, accepted: 0, skipped: 15, reasons: [{ code: 'FINANCIAL', label: lab.FINANCIAL, count: 14 }] }, // Σ 불일치
      { inputs: 15, accepted: 0, skipped: 15, reasons: [{ code: 'FINANCIAL', label: '', count: 15 }] }, // 라벨 손상
      { inputs: 15, accepted: 0, skipped: 15, reasons: [{ code: 'FINANCIAL', label: lab.FINANCIAL, count: '15' }] }, // 건수 손상
      { inputs: 15, accepted: 0, skipped: 15, reasons: [null] },
    ]) {
      const t = formatScreeningFailure(bad)
      assert.equal(t, fb, `손상·부재 입력이 폴백 문구가 아니다: ${t}`)
      outs.push(t)
    }
    const all = Object.entries(lab).map(([code, label], i) => ({ code, label, count: i + 1 }))
    const big = formatScreeningFailure({ inputs: 200, accepted: 0, skipped: all.reduce((s, x) => s + x.count, 0), reasons: all })
    assert.ok(big.length < 4096, `16코드 문구가 ${big.length}자다`)
    for (const { label } of all) assert.ok(big.includes(label), `0이 아닌 사유 '${label}' 가 빠졌다 — 전부 실어야 한다`)
    outs.push(big)
    for (const t of outs) {
      assert.doesNotMatch(t, /stderr/, `문구에 stderr 지시가 있다: ${t}`)
      assert.doesNotMatch(t, /\b\d{6}\b/, `문구에 티커가 있다: ${t}`)
    }
  })

  check('G-AV1 ⓗ 꼬리 한 줄 — 실패 notify 에 logs/ 1건 · 로그 파일명 0건 · emitResult reason 은 원문', () => {
    const arrays = avSpans(avPmCode, 'notify([')
    const failArr = arrays.filter((a) => a.includes('장전 브리핑 실패'))
    assert.equal(failArr.length, 1, '실패 notify 배열을 하나로 특정하지 못했다')
    assert.equal((failArr[0].match(/logs\//g) ?? []).length, 1, '실패 알림에 로그 위치 꼬리가 1줄이 아니다')
    assert.doesNotMatch(failArr[0], /premarket-/, '실패 알림에 로그 파일명이 박혔다 — 이름의 소유자는 GUI logSink 다')
    assert.doesNotMatch(avPmCode, /premarket-[^'"`\s]*\.log/, 'premarket.mjs 에 로그 파일명 리터럴이 생겼다')
    const emits = avSpans(avPmCode, 'emitResult(').filter((a) => a.includes('ok: false'))
    assert.equal(emits.length, 1, '실패 emitResult 를 하나로 특정하지 못했다')
    assert.doesNotMatch(emits[0], /logs\/|redactPaths/, 'GUI 로 가는 reason 에 꼬리·치환이 들어갔다')
  })

  check('G-AV1 ⓘ redactPaths — 중첩·두 경로·임시·홈 직하·루트 가드·무경로·POSIX', () => {
    const H = 'C:\\Users\\gate-user'
    const D = `${H}\\stock-data`
    const T = `${H}\\AppData\\Local\\Temp`
    const A = 'D:\\apps\\stock'
    // ★ 짧은 홈을 **먼저** 둔다 — 길이 정렬이 없으면 ① 이 `<사용자 폴더>\stock-data…` 가 된다.
    const roots = [[H, '<사용자 폴더>'], [T, '<임시 폴더>'], [A, '<앱 폴더>'], [D, '<데이터 폴더>']]
    const r1 = redactPaths(`EPERM: open '${D}\\state\\x.json'`, roots)
    assert.equal(r1, "EPERM: open '<데이터 폴더>\\state\\x.json'")
    assert.ok(!r1.includes(H), '① 홈 경로가 남았다')
    const r2 = redactPaths(`rename '${D}\\a.tmp' -> '${D}\\a'`, roots)
    assert.equal((r2.match(/<데이터 폴더>/g) ?? []).length, 2, `② 두 경로 중 하나만 치환됐다: ${r2}`)
    assert.equal(redactPaths(`rmdir ${T}\\premarket-abc`, roots), 'rmdir <임시 폴더>\\premarket-abc')
    assert.equal(redactPaths(`spawnSync ${H}\\App\\x.exe ENOENT`, roots), 'spawnSync <사용자 폴더>\\App\\x.exe ENOENT')
    assert.equal(redactPaths(`실행 ${A}\\node.exe`, roots), '실행 <앱 폴더>\\node.exe')
    // ⑤ 루트 가드 — 파일시스템 루트·빈 값·비문자열 홈이 본문을 뭉개지 않는다.
    const fsRoot = parse(REPO_ROOT_PATH).root
    const plain = '후보 3종목이 전부 제외됐다 (제외 3건 · 사유 집계를 읽지 못했다)'
    const withRoot = `open '${fsRoot}x' 와 '/y'`
    for (const h of [fsRoot, '/', '', undefined]) {
      const t = [[h, '<사용자 폴더>']]
      assert.equal(redactPaths(plain, t), plain, `⑤ 홈=${JSON.stringify(h)} 가 경로 없는 문장을 바꿨다`)
      assert.equal(redactPaths(withRoot, t), withRoot, `⑤ 홈=${JSON.stringify(h)} 가 루트 문장을 뭉갰다`)
    }
    // ⑥ 경로 없는 문장은 모든 표에서 바이트 동일
    for (const t of [roots, PATH_ROOTS, [], null]) assert.equal(redactPaths(plain, t), plain)
    assert.equal(redactPaths(undefined, roots), '')
    // ⑦ POSIX 형
    const ph = '/home/u'
    const r7 = redactPaths(`open '${ph}/stock-data/state/x.json'`, [[ph, '<사용자 폴더>'], [`${ph}/stock-data`, '<데이터 폴더>']])
    assert.equal(r7, "open '<데이터 폴더>/state/x.json'")
    // 실제 표 — 라벨 4개 · 임시/홈 값은 os 에서 받는다(재계산 금지는 ⓚ 가 소스로 잰다).
    assert.deepEqual(PATH_ROOTS.map((p) => p[1]), ['<데이터 폴더>', '<앱 폴더>', '<임시 폴더>', '<사용자 폴더>'])
    assert.equal(PATH_ROOTS[2][0], tmpdir())
    assert.equal(PATH_ROOTS[3][0], homedir())
  })

  await check('G-AV1 ⓙ e2e — 실제 실패 알림 본문에 루트 경로 0건 · PREMARKET_RESULT.reason 은 원문 (fetch 스텁 · 실발송 0)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'gate-av-tg-'))
    const work = mkdtempSync(join(tmpdir(), 'gate-av-tgstub-'))
    try {
      const sink = join(work, 'sent.jsonl')
      const preload = join(work, 'fetch-stub.mjs')
      // ⛔ 실발송 금지 — 자식의 fetch 를 통째로 가로챈다(KIS 도달 전 종료라 다른 호출도 없다).
      writeFileSync(
        preload,
        "import { appendFileSync } from 'node:fs'\n" +
          'globalThis.fetch = async (u, init) => {\n' +
          '  appendFileSync(process.env.AV_TG_SINK, JSON.stringify(JSON.parse(init.body).text) + "\\n")\n' +
          "  return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200, headers: { 'content-type': 'application/json' } })\n" +
          '}\n',
      )
      const env = {
        ...process.env,
        ...CONFIGURED_ENV,
        STOCK_ROOT: root, // 1단계 파일 없음 → 사전 점검 실패(경로를 품는 분기)
        KIS_BASE_URL: 'http://127.0.0.1:9', // 도달하면 안 된다 — 도달해도 실계좌가 아니다
        AV_TG_SINK: sink,
      }
      const r = await agRun(['--import', pathToFileURL(preload).href, AG_PREMARKET, '--stage', '2'], env, 60_000)
      assert.equal(r.code, 1, `exit 1 이 아니다 (실측 ${r.code}): ${r.out.slice(-1500)}`)
      const sent = existsSync(sink) ? readFileSync(sink, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
      assert.equal(sent.length, 1, `텔레그램 본문이 ${sent.length}건이다: ${r.out.slice(-800)}`)
      const body = sent[0]
      const reasonLine = body.split('\n').find((l) => l.startsWith('사유: '))
      assert.ok(reasonLine, `본문에 사유 줄이 없다: ${body}`)
      assert.match(reasonLine, /stage1-missing/)
      assert.ok(reasonLine.includes('<데이터 폴더>'), `사유 줄에 데이터 폴더 라벨이 없다: ${reasonLine}`)
      for (const v of [root, homedir(), tmpdir()]) {
        assert.ok(!body.includes(v), `텔레그램 본문에 경로 루트가 샜다 (${v})`)
      }
      assert.ok(body.includes('logs/'), '본문에 로그 위치 꼬리가 없다')
      const res = avResultOf(r.out)
      assert.ok(res, 'PREMARKET_RESULT 줄이 없다')
      assert.ok(res.reason.includes(root), `PREMARKET_RESULT.reason 이 원문 경로를 잃었다 — 치환이 GUI 진단까지 먹었다: ${res.reason}`)
    } finally {
      rmSync(root, { recursive: true, force: true })
      rmSync(work, { recursive: true, force: true })
    }
  })

  check('G-AV1 ⓚ 알림 배열 전수 — 경로 생성식·.message 는 redactPaths 인자 안에서만 · 루트 표 원천', () => {
    const arrays = avSpans(avPmCode, 'notify([')
    assert.equal(arrays.length, 3, `notify([ 가 ${arrays.length}건이다 — 배열이 늘면 이 게이트를 먼저 고쳐라`)
    for (const a of arrays) {
      let outside = a
      for (const inner of avSpans(a, 'redactPaths(')) outside = outside.split(inner).join('()')
      for (const bad of ['.message', 'statePath(', 'stage1Path(', 'DATA_ROOT', 'REPO_ROOT', 'tmpdir(', 'homedir(']) {
        assert.ok(!outside.includes(bad), `알림 배열에 ${bad} 가 redactPaths 밖에서 실린다:\n${a}`)
      }
    }
    const failArr = arrays.filter((a) => a.includes('장전 브리핑 실패'))
    assert.equal(failArr.length, 1)
    assert.equal((failArr[0].match(/redactPaths\(/g) ?? []).length, 1, '실패 배열의 redactPaths( 가 1건이 아니다')
    assert.match(failArr[0], /redactPaths\(e\.message, PATH_ROOTS\)/, '사유 줄이 PATH_ROOTS 로 치환하지 않는다')
    const decl = avSpans(avPmCode, 'export const PATH_ROOTS = Object.freeze(')
    assert.equal(decl.length, 1, 'PATH_ROOTS 선언을 찾지 못했다')
    for (const [needle, re] of [['DATA_ROOT', /\bDATA_ROOT\b/g], ['REPO_ROOT', /\bREPO_ROOT\b/g], ['tmpdir()', /\btmpdir\(\)/g], ['homedir()', /\bhomedir\(\)/g]]) {
      assert.equal((decl[0].match(re) ?? []).length, 1, `PATH_ROOTS 선언의 ${needle} 가 1건이 아니다`)
    }
    assert.match(avPmCode, /import \{[^}]*\bDATA_ROOT\b[^}]*\} from '\.\.\/engine\/paths\.mjs'/, 'DATA_ROOT 를 paths.mjs 에서 받지 않는다')
    assert.doesNotMatch(avPmCode, /STOCK_ROOT|\bresolve\(/, 'premarket.mjs 가 데이터 루트를 다시 계산한다')
    assert.equal((avPmCode.match(/reason: e\.message/g) ?? []).length, 1, 'emitResult 의 원문 reason 이 1건이 아니다')
  })
}

// 후보 AR ⓐ — GUI 창 X 는 종료가 아니라 트레이 숨김 (G-AR1)
// Electron main 은 node 로 돌릴 수 없으므로 소스 단언이다(§6). 구간은 앵커 뒤 첫 여는
// 괄호부터 **짝이 맞는** 닫는 괄호까지로 자른다 — 중첩 객체 리터럴(displayBalloon 등)에
// 흔들리지 않는다. 앵커·짝을 못 찾으면 즉시 실패한다(Z-1 유형 방지 · 전 파일이 검사
// 대상이 되는 사고를 막는다).
//
// `arMatchBrace`·`arRegion`·`arCount` 는 모듈 최상위 함수다 — G-AR1 뿐 아니라 후보 `AS`
// 의 `G-AS1` 도 그대로 재사용한다(스펙 §6 — 사본 금지).
/** 여는 괄호(code[open])부터 짝이 맞는 닫는 괄호까지 — 중첩에 흔들리지 않는다. */
function arMatchBrace(code, open) {
  const pairs = { '(': ')', '[': ']', '{': '}' }
  const close = pairs[code[open]]
  if (!close) return -1
  let depth = 0
  for (let i = open; i < code.length; i += 1) {
    if (code[i] === code[open]) depth += 1
    else if (code[i] === close) {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

/** anchor 뒤 첫 openChar 부터 짝이 맞는 곳까지의 구간. 못 찾으면 실패로 판정한다. */
function arRegion(code, anchor, openChar = '{') {
  const start = code.indexOf(anchor)
  assert.ok(start >= 0, `${anchor} 를 찾지 못했다`)
  // anchor **뒤**부터 openChar 를 찾는다 — anchor 자체(예: 반환 타입 `{ ... }`)에 openChar 가
  // 섞여 있으면 start 기준 탐색이 그 안쪽에서 멈춰 함수 본문이 아니라 타입 리터럴을 자른다.
  const open = code.indexOf(openChar, start + anchor.length)
  assert.ok(open >= 0, `${anchor} 뒤 여는 '${openChar}' 를 찾지 못했다`)
  const close = arMatchBrace(code, open)
  assert.ok(close > open, `${anchor} 의 짝을 찾지 못했다 — 구간 경계 -1 은 실패다`)
  return code.slice(start, close + 1)
}

function arCount(s, re) {
  return (s.match(re) ?? []).length
}

console.log('\n후보 AR ⓐ — GUI 창 닫기(X)는 트레이 숨김 (G-AR1)')
{
  const guiMainRoot = join(REPO_ROOT_PATH, 'gui', 'main')
  const arIdxSrc = readFileSync(join(guiMainRoot, 'index.ts'), 'utf8')
  const arCfgSrc = readFileSync(join(guiMainRoot, 'config.ts'), 'utf8')

  check('G-AR1 ⓐ 무조건 종료 없음 — window-all-closed 핸들러는 정확히 1건 · tray 가드를 거친다', () => {
    assert.equal(
      arCount(arIdxSrc, /window-all-closed['"]\s*,\s*\(\)\s*=>\s*app\.quit\(\)/g),
      0,
      '무조건 app.quit() 으로 되돌아갔다',
    )
    assert.equal(
      arCount(arIdxSrc, /app\.on\(\s*['"]window-all-closed['"]/g),
      1,
      'window-all-closed 핸들러가 정확히 1건이 아니다(지워졌거나 늘었다)',
    )
    const region = arRegion(arIdxSrc, "app.on('window-all-closed'")
    assert.ok(arCount(region, /\btray\b/g) >= 1, 'window-all-closed 구간에 tray 참조가 없다')
  })

  check('G-AR1 ⓑ 다시 띄우기 — showMainWindow 는 show·focus 각 1건 · second-instance 는 showMainWindow 로 수렴', () => {
    const fn = arRegion(arIdxSrc, 'function showMainWindow(): void ')
    assert.equal(arCount(fn, /\.show\(\)/g), 1, 'showMainWindow 에 .show() 가 없다')
    assert.equal(arCount(fn, /\.focus\(\)/g), 1, 'showMainWindow 에 .focus() 가 없다')
    const region = arRegion(arIdxSrc, "app.on('second-instance'")
    assert.equal(arCount(region, /showMainWindow\(/g), 1, 'second-instance 가 showMainWindow 를 부르지 않는다')
  })

  check('G-AR1 ⓒ 숨김 가로채기 — close 는 preventDefault·hide·quitting, before-quit·session-end 는 quitting=true', () => {
    const closeRegion = arRegion(arIdxSrc, "win.on('close'")
    for (const [label, re] of [
      ['preventDefault', /preventDefault/g],
      ['.hide()', /\.hide\(\)/g],
      ['quitting', /\bquitting\b/g],
    ]) {
      assert.ok(arCount(closeRegion, re) >= 1, `close 핸들러 구간에 ${label} 이 없다`)
    }
    const beforeQuit = arRegion(arIdxSrc, "app.on('before-quit'")
    assert.ok(arCount(beforeQuit, /quitting\s*=\s*true/g) >= 1, 'before-quit 이 quitting 을 세우지 않는다')
    const sessionEnd = arRegion(arIdxSrc, "win.on('session-end'")
    assert.ok(arCount(sessionEnd, /quitting\s*=\s*true/g) >= 1, 'session-end 가 quitting 을 세우지 않는다')
    // R5-1 폴백 — tray 가 없으면(트레이 생성 실패) preventDefault 전에 반드시 빠져나가야
    // 한다. 그 순서가 뒤집히면 트레이 없이 숨겨 유령 프로세스가 된다.
    const preventIdx = closeRegion.indexOf('preventDefault')
    assert.ok(preventIdx >= 0, 'close 핸들러에 preventDefault 가 없다')
    const trayGuardMatch = /if\s*\(\s*!(?:tray|t)\s*\)\s*return/.exec(closeRegion)
    assert.ok(trayGuardMatch, 'close 핸들러에 tray 널 가드(if (!tray) return 류)가 없다 — R5-1 폴백 누락')
    assert.ok(
      trayGuardMatch.index < preventIdx,
      'tray 널 가드가 preventDefault 보다 뒤에 있다 — 트레이 없이도 숨김이 발동할 수 있다(R5-1)',
    )
  })

  check('G-AR1 ⓓ 트레이 메뉴 범위 — label 정확히 2건(창 열기·종료) · START 노출 0건', () => {
    const menu = arRegion(arIdxSrc, 'Menu.buildFromTemplate(', '[')
    assert.equal(arCount(menu, /label/g), 2, '트레이 메뉴 label 이 정확히 2건이 아니다')
    assert.match(menu, /창 열기/, '창 열기 항목이 없다')
    assert.match(menu, /종료/, '종료 항목이 없다')
    assert.equal(arCount(arIdxSrc, /startDaemon/g), 0, '트레이 관련 파일에 startDaemon 참조가 있다')
    assert.equal(arCount(arIdxSrc, /daemon:start/g), 0, "트레이 관련 파일에 'daemon:start' 참조가 있다")
  })

  check('G-AR1 ⓔ 정적 아이콘 — daemon-status·heartbeat·setImage( 파일 전역 0건', () => {
    for (const re of [/daemon-status/g, /heartbeat/g, /setImage\(/g]) {
      assert.equal(arCount(arIdxSrc, re), 0, `${re} 가 index.ts 에 있다 — 트레이 아이콘은 정적이어야 한다`)
    }
  })

  check('G-AR1 ⓕ 문구·1회 영속 — 풍선 문구 정확히 1건 · trayHintShown 은 config.ts 에 있다 · index.ts 는 state 경로를 조립하지 않는다', () => {
    const phrase = '트레이로 숨겼습니다 — 자동화는 계속 돕니다'
    assert.equal(arIdxSrc.split(phrase).length - 1, 1, '풍선 안내 문구가 정확히 1건이 아니다(문구가 바뀌었을 수 있다)')
    assert.ok(arCount(arCfgSrc, /trayHintShown/g) >= 1, "config.ts 에 'trayHintShown' 이 없다")
    assert.equal(arCount(arIdxSrc, /'state'/g), 0, "index.ts 가 'state' 경로를 직접 조립한다 — config.ts 의 기존 쓰기를 재사용해야 한다")
  })

  check('G-AR1 ⓖ markTrayHintShown 은 ok=false(파일은 있는데 읽기·파싱 실패)면 쓰지 않는다 — writeConfig 보다 가드가 먼저', () => {
    const fn = arRegion(arCfgSrc, 'export function markTrayHintShown(): void ')
    const guardMatch = /if\s*\(\s*!ok\s*\)/.exec(fn)
    assert.ok(guardMatch, 'markTrayHintShown 에 ok 가드가 없다 — ENOENT 와 손상 파일을 구분하지 않는다')
    const writeIdx = fn.indexOf('writeConfig(')
    assert.ok(writeIdx >= 0, 'markTrayHintShown 이 writeConfig 를 부르지 않는다')
    assert.ok(
      guardMatch.index < writeIdx,
      'ok 가드가 writeConfig 호출보다 뒤에 있다 — 손상된 설정 위에 trayHintShown 을 병합 쓰기할 수 있다(repoRoot·dataRoot 소실 위험)',
    )
  })

  check('G-AR1 ⓖ readConfigResult 의 파일-읽기 실패 분기가 isMissingFileError 배선을 잃지 않았다 (dist 가 오래돼도 잡는 소스 회귀)', () => {
    // 반환 타입 자체가 `{ config: ...; ok: boolean }` 로 여는 중괄호를 품는다 — anchor 를
    // 그 타입까지 포함해 통째로 넘겨야 arRegion 이 본문(진짜 함수 바디)을 자른다.
    const fn = arRegion(arCfgSrc, 'function readConfigResult(): { config: StoredConfig; ok: boolean } ')
    assert.ok(
      /ok:\s*isMissingFileError\(e\)/.test(fn),
      "readConfigResult 의 catch(e) 분기가 'ok: isMissingFileError(e)' 를 배선하지 않는다 — ENOENT/손상 구분이 소스에서 끊겼다",
    )
  })
}

// 후보 AR ⓐ — 설정 파일 읽기 실패 분류는 값으로 잠근다 (G-AR1 ⓖ).
// isMissingFileError·parseStoredConfig 는 app.getPath 에 닿지 않는 순수 함수라 Electron 없이
// 컴파일 산출물을 직접 require 해 실제 값으로 검증할 수 있다(dueTrigger 와 같은 관례 ·
// require('electron')은 실행 파일 경로 문자열을 돌려줄 뿐이라 로드에 지장이 없다).
console.log('\n후보 AR ⓐ — 설정 파일 읽기 실패 분류 (G-AR1 ⓖ · config.ts 값 단언)')
const guiConfigJs = join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'config.js')
check('gui 컴파일 산출물 존재 (없으면 npm --prefix gui run build:main)', () => {
  assert.ok(existsSync(guiConfigJs), `${guiConfigJs} 없음`)
})
if (existsSync(guiConfigJs)) {
  const { isMissingFileError, parseStoredConfig } = createRequire(import.meta.url)(guiConfigJs)

  check('G-AR1 ⓖ isMissingFileError — ENOENT 만 true, EBUSY·EACCES·코드 없음·null 은 전부 false', () => {
    assert.equal(isMissingFileError({ code: 'ENOENT' }), true, 'ENOENT 를 손상으로 오판했다')
    assert.equal(isMissingFileError({ code: 'EBUSY' }), false, 'EBUSY(백신 잠금 유형)를 파일 없음으로 오판했다')
    assert.equal(isMissingFileError({ code: 'EACCES' }), false, 'EACCES 를 파일 없음으로 오판했다')
    assert.equal(isMissingFileError(new Error('code 없음')), false, 'code 없는 예외를 파일 없음으로 오판했다')
    assert.equal(isMissingFileError(null), false)
  })

  check('G-AR1 ⓖ parseStoredConfig — 정상 JSON 은 객체, 손상·잘린 JSON 은 null', () => {
    assert.deepEqual(parseStoredConfig('{"repoRoot":"C:\\\\x","dataRoot":"C:\\\\y"}'), {
      repoRoot: 'C:\\x',
      dataRoot: 'C:\\y',
    })
    assert.equal(parseStoredConfig('not json'), null, '완전히 깨진 JSON 을 통과시켰다')
    assert.equal(parseStoredConfig('{"a":1,'), null, '잘린 JSON(중간에 끊긴 쓰기 유형)을 통과시켰다')
    assert.equal(parseStoredConfig(''), null, '빈 문자열(0바이트 파일)을 통과시켰다')
    assert.equal(parseStoredConfig('\uFEFF{"repoRoot":"C:\\\\x"}'), null, 'BOM 이 붙은 JSON 을 통과시켰다 — JSON.parse 는 BOM 을 벗기지 않는다')
    assert.deepEqual(parseStoredConfig('null'), {}, 'JSON null 값을 객체가 아닌 것으로 잘못 처리했다')
    assert.deepEqual(parseStoredConfig('"just a string"'), {})
  })
}

// 후보 AR ⓑ — 트레이 `종료` 시 데몬 동반 종료 (G-AR2)
// 소스 단언은 §6 규약대로 앵커 뒤 첫 여는 괄호부터 짝이 맞는 곳까지 자른다(Z-1 유형 방지).
console.log('\n후보 AR ⓑ — 트레이 종료 시 데몬 동반 종료 (G-AR2)')
{
  const guiMainRoot = join(REPO_ROOT_PATH, 'gui', 'main')
  const ar2IdxSrc = readFileSync(join(guiMainRoot, 'index.ts'), 'utf8')
  const ar2DcSrc = readFileSync(join(guiMainRoot, 'daemonControl.ts'), 'utf8')

  const ar2MatchBrace = (code, open) => {
    const pairs = { '(': ')', '[': ']', '{': '}' }
    const close = pairs[code[open]]
    if (!close) return -1
    let depth = 0
    for (let i = open; i < code.length; i += 1) {
      if (code[i] === code[open]) depth += 1
      else if (code[i] === close) {
        depth -= 1
        if (depth === 0) return i
      }
    }
    return -1
  }
  const ar2Region = (code, anchor, openChar = '{') => {
    const start = code.indexOf(anchor)
    assert.ok(start >= 0, `${anchor} 를 찾지 못했다`)
    // anchor 뒤부터 openChar 를 찾는다 — anchor 자체(반환 타입 `{ ... }` 등)에 openChar 가
    // 섞여 있으면 start 기준 탐색이 그 안쪽에서 멈춰 진짜 본문이 아니라 타입 리터럴을 자른다.
    const open = code.indexOf(openChar, start + anchor.length)
    assert.ok(open >= 0, `${anchor} 뒤 여는 '${openChar}' 를 찾지 못했다`)
    const close = ar2MatchBrace(code, open)
    assert.ok(close > open, `${anchor} 의 짝을 찾지 못했다 — 구간 경계 -1 은 실패다`)
    return code.slice(start, close + 1)
  }
  const ar2Count = (s, re) => (s.match(re) ?? []).length
  const STOP_FOR_QUIT_ANCHOR =
    'export async function stopDaemonForQuit(roots: Roots): Promise<{ ok: true } | { ok: false; reason: string }> '
  const ON_TRAY_QUIT_ANCHOR = 'async function onTrayQuit(roots: Roots): Promise<void> '

  check('G-AR2 ⓐ 트레이 종료만 동반 종료 — 메뉴 구간 app.quit 0 · onTrayQuit( 1 · stopDaemonForQuit( 전역 1건은 onTrayQuit 안', () => {
    const menu = ar2Region(ar2IdxSrc, 'Menu.buildFromTemplate(', '[')
    assert.equal(ar2Count(menu, /app\.quit/g), 0, '트레이 메뉴에 app.quit 이 남아 있다 — 확인 없이 끝난다')
    assert.equal(ar2Count(menu, /onTrayQuit\(/g), 1, '트레이 종료 항목이 onTrayQuit 를 부르지 않는다')
    assert.equal(ar2Count(ar2IdxSrc, /stopDaemonForQuit\(/g), 1, 'stopDaemonForQuit( 호출이 index.ts 전역에 정확히 1건이 아니다')
    const fn = ar2Region(ar2IdxSrc, ON_TRAY_QUIT_ANCHOR)
    assert.ok(ar2Count(fn, /stopDaemonForQuit\(/g) >= 1, 'stopDaemonForQuit 호출이 onTrayQuit 구간 밖에 있다')
  })

  check('G-AR2 ⓑ 확인 창 무조건 — 첫 await 는 showMessageBox(quitConfirmSpec( · 보유/국면/시각 분기 금지', () => {
    const fn = ar2Region(ar2IdxSrc, ON_TRAY_QUIT_ANCHOR)
    const firstAwait = fn.indexOf('await')
    assert.ok(firstAwait >= 0, 'onTrayQuit 에 await 가 없다')
    assert.match(
      fn.slice(firstAwait, firstAwait + 80),
      /await dialog\.showMessageBox\(quitConfirmSpec\(/,
      '첫 await 가 showMessageBox(quitConfirmSpec( 이 아니다 — 무조건 확인이 깨졌다',
    )
    for (const bad of ['positions', 'marketPhase', 'isTradingDay']) {
      assert.equal(ar2Count(fn, new RegExp(bad, 'g')), 0, `onTrayQuit 이 ${bad} 로 분기한다 — 무조건 확인이 아니다`)
    }
  })

  check('G-AR2 ⓒ external 은 죽이지 않는다 — stopDaemonForQuit 구간에 process.kill 0건', () => {
    const fn = ar2Region(ar2DcSrc, STOP_FOR_QUIT_ANCHOR)
    assert.equal(ar2Count(fn, /process\.kill/g), 0, 'stopDaemonForQuit 이 외부 pid 를 죽이려 한다')
  })

  check('G-AR2 ⓓ 정지 실패 비침묵 — waitForExit( 1건 · onTrayQuit 의 .ok 분기 뒤 showMessageBox', () => {
    const stopFn = ar2Region(ar2DcSrc, STOP_FOR_QUIT_ANCHOR)
    assert.equal(ar2Count(stopFn, /waitForExit\(/g), 1, 'stopDaemonForQuit 이 waitForExit 로 재확인하지 않는다')
    const quitFn = ar2Region(ar2IdxSrc, ON_TRAY_QUIT_ANCHOR)
    const okIdx = quitFn.search(/if\s*\(\s*q\.ok\s*\)/)
    assert.ok(okIdx >= 0, 'onTrayQuit 에 q.ok 분기가 없다')
    const dialogIdx = quitFn.indexOf('showMessageBox', okIdx)
    assert.ok(dialogIdx > okIdx, '.ok 분기 뒤에 실패 안내 showMessageBox 가 없다 — 정지 실패가 조용히 넘어간다')
  })

  check('G-AR2 ⓔ detached 무접촉 — daemonControl.ts 에 detached: true 정확히 1건', () => {
    assert.equal(ar2Count(ar2DcSrc, /detached:\s*true/g), 1, 'detached: true 가 정확히 1건이 아니다')
  })

  check('G-AR2 ⓕ before-quit·session-end 무변경 — quitting=true 1건 · preventDefault·await·stopDaemon 0건', () => {
    for (const anchor of ["app.on('before-quit'", "win.on('session-end'"]) {
      const region = ar2Region(ar2IdxSrc, anchor)
      assert.equal(ar2Count(region, /quitting\s*=\s*true/g), 1, `${anchor} 구간에 quitting = true 가 정확히 1건이 아니다`)
      for (const bad of [/preventDefault/g, /\bawait\b/g, /stopDaemon/g]) {
        assert.equal(ar2Count(region, bad), 0, `${anchor} 구간에 ${bad} 가 있다 — Windows 종료를 막을 수 있다`)
      }
    }
  })

  check('G-AR2 ⓖ 재진입 가드(idem) — 진행 중 재클릭은 무시 · try/finally 로 항상 해제', () => {
    assert.equal(
      ar2Count(ar2IdxSrc, /^let quitInFlight = false$/m),
      1,
      'quitInFlight 모듈 플래그 선언(let, 최상위)이 없다',
    )
    const fn = ar2Region(ar2IdxSrc, ON_TRAY_QUIT_ANCHOR)
    const guardIdx = fn.search(/if\s*\(\s*quitInFlight\s*\)/)
    assert.ok(guardIdx >= 0, 'onTrayQuit 에 quitInFlight 재진입 가드가 없다')
    const setTrueIdx = fn.indexOf('quitInFlight = true')
    assert.ok(setTrueIdx > guardIdx, 'quitInFlight = true 가 가드보다 앞서 있다 — 재진입 가드가 무의미하다')
    const firstAwaitIdx = fn.indexOf('await ')
    assert.ok(firstAwaitIdx > 0 && setTrueIdx < firstAwaitIdx, 'quitInFlight = true 가 첫 await(확인 창) 뒤에 있다 — 창이 떠 있는 동안 재클릭이 두 번째 확인 창·STOP 을 만든다')
    assert.equal(ar2Count(fn, /\bapp\.quit\(\)/g), 1, 'onTrayQuit 의 app.quit() 은 quit() 헬퍼 안 1건뿐이어야 한다 — 가드를 푸는 종료 경로가 생긴다')
    assert.ok(/if\s*\(\s*!leaving\s*\)\s*quitInFlight\s*=\s*false/.test(fn),'finally 가 종료 경로(leaving)에서도 가드를 푼다 — 종료 중 재클릭이 STOP 을 한 번 더 넣는다')
    const finallyIdx = fn.search(/finally\s*\{/)
    assert.ok(finallyIdx > setTrueIdx, 'onTrayQuit 에 finally 블록이 없다(재진입 가드가 없으면 취소/실패 경로에서 영구히 잠긴다)')
    const releaseIdx = fn.indexOf('quitInFlight = false', finallyIdx)
    assert.ok(releaseIdx > finallyIdx, 'finally 블록이 quitInFlight 를 해제하지 않는다')
  })

  check('G-AR2 ⓗ buildStatus 는 daemonRunState 를 부른다 — 3분기 인라인 사본 금지', () => {
    const fn = ar2Region(ar2DcSrc, 'function buildStatus(roots: Roots, summarizePositions: SummarizeFn, cal: CalendarApi) ')
    assert.ok(ar2Count(fn, /daemonRunState\(/g) >= 1, 'buildStatus 가 daemonRunState 를 부르지 않는다 — 화면 배지와 트레이 종료가 서로 다른 상태를 볼 수 있다')
  })
}

// 후보 AR ⓑ — 확인 문구·정지 후 재판독은 값으로 잠근다 (G-AR2 값 단언).
// daemonRunState·quitConfirmSpec·stopDaemonForQuit 는 ipcMain 을 함수 안에서만 쓰는 export라
// Electron 없이 컴파일 산출물을 직접 require 해 실제 값으로 검증할 수 있다(G-AR1 ⓖ 와 같은 관례).
console.log('\n후보 AR ⓑ — 트레이 종료 확인·정지 재판독 (G-AR2 값 단언)')
// guiDaemonControlJs 는 위(GUI 자동 트리거 섹션)에서 이미 선언한 모듈 전역 상수를 재사용한다.
check('gui 컴파일 산출물 존재 (없으면 npm --prefix gui run build:main) — G-AR2', () => {
  assert.ok(existsSync(guiDaemonControlJs), `${guiDaemonControlJs} 없음`)
})
if (existsSync(guiDaemonControlJs)) {
  const { daemonRunState, quitConfirmSpec, stopDaemonForQuit } = createRequire(import.meta.url)(guiDaemonControlJs)

  check('G-AR2 ⓑ quitConfirmSpec — 3상태 모두 defaultId=0·cancelId=0·buttons[0]="취소" · gui 문구 고정', () => {
    for (const kind of ['gui', 'external', 'none']) {
      const spec = quitConfirmSpec({ kind, pid: kind === 'none' ? null : 4242 })
      assert.equal(spec.defaultId, 0, `${kind} defaultId`)
      assert.equal(spec.cancelId, 0, `${kind} cancelId`)
      assert.equal(spec.buttons[0], '취소', `${kind} buttons[0]`)
    }
    const gui = quitConfirmSpec({ kind: 'gui', pid: 4242 })
    assert.equal(gui.message, '데몬도 함께 종료되어 손절 감시가 멈춥니다.')
  })

  await check('G-AR2 ⓒ external 은 daemonRunState 로 잡히고 "종료하지 않습니다" 문구를 낸다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gate-ar2-ext-'))
    try {
      mkdirSync(join(dir, 'state'), { recursive: true })
      writeFileSync(join(dir, 'state', 'daemon.pid'), String(process.pid))
      const s = daemonRunState(dir)
      assert.equal(s.kind, 'external', `kind=${s.kind}`)
      assert.equal(s.pid, process.pid)
      assert.match(quitConfirmSpec(s).message, /종료하지 않습니다/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  await check('G-AR2 ⓓ 정지 실패 비침묵 — 여전히 가동 중인 외부 pid 는 ok:false(reason 에 pid) · 빈 dataRoot 는 ok:true', async () => {
    const extDir = mkdtempSync(join(tmpdir(), 'gate-ar2-ext2-'))
    const emptyDir = mkdtempSync(join(tmpdir(), 'gate-ar2-empty-'))
    try {
      mkdirSync(join(extDir, 'state'), { recursive: true })
      writeFileSync(join(extDir, 'state', 'daemon.pid'), String(process.pid))
      const r1 = await stopDaemonForQuit({ repo: REPO_ROOT_PATH, data: extDir })
      assert.equal(r1.ok, false, 'child 없이도 여전히 가동 중인 외부 pid 를 ok:true 로 오판했다')
      assert.ok(r1.reason.includes(String(process.pid)), `reason 에 pid 가 없다: ${r1.reason}`)

      const r2 = await stopDaemonForQuit({ repo: REPO_ROOT_PATH, data: emptyDir })
      assert.equal(r2.ok, true, `빈 dataRoot 인데 ok:true 가 아니다: ${JSON.stringify(r2)}`)
    } finally {
      rmSync(extDir, { recursive: true, force: true })
      rmSync(emptyDir, { recursive: true, force: true })
    }
  })
}

// ---------------------------------------------------------------------------
// 후보 AS-1 — PC 로그인 시 GUI 자동 실행은 사용자가 고를 때만 · 설치본만 · 되읽은 상태만
//   (docs/WORK-2026-09-24-as-login-item.md §6 · G-AS1 ⓐ~ⓖ)
//
// 구간 절단은 G-AR1 의 arMatchBrace·arRegion·arCount 를 그대로 재사용한다(사본 금지).
// ⚠️ SettingsView.tsx 는 .gitattributes 상 text=auto 라 작업 트리 CRLF 가능 — 줄바꿈
// 구분자로 자르지 않고 앵커 문자열 indexOf 와 공백 정규화(\s+)로만 비교한다.
// ---------------------------------------------------------------------------
console.log('\n후보 AS-1 — 로그인 자동 실행은 사용자가 고를 때만 · 설치본만 · 되읽은 상태만 (G-AS1)')
{
  const guiMainRoot = join(REPO_ROOT_PATH, 'gui', 'main')
  const asLoginSrc = readFileSync(join(guiMainRoot, 'loginItem.ts'), 'utf8')
  const asIdxSrc = readFileSync(join(guiMainRoot, 'index.ts'), 'utf8')
  const asCfgSrc = readFileSync(join(guiMainRoot, 'config.ts'), 'utf8')
  const asMainFiles = readdirSync(guiMainRoot).filter((f) => f.endsWith('.ts'))
  const asSrcOf = (f) => (f === 'loginItem.ts' ? asLoginSrc : f === 'index.ts' ? asIdxSrc : readFileSync(join(guiMainRoot, f), 'utf8'))
  const APPLY_ANCHOR = 'export function applyLoginItem(openAtLogin: boolean): ApplyLoginItemResult '

  check('G-AS1 ⓐ 쓰기 1곳 — setLoginItemSettings( 은 gui/main 전역 정확히 1건이고 applyLoginItem 구간 안 · index.ts 는 0건', () => {
    let total = 0
    for (const f of asMainFiles) total += arCount(asSrcOf(f), /setLoginItemSettings\(/g)
    assert.equal(total, 1, 'gui/main 전역 setLoginItemSettings( 호출이 정확히 1건이 아니다')
    const fn = arRegion(asLoginSrc, APPLY_ANCHOR)
    assert.equal(arCount(fn, /setLoginItemSettings\(/g), 1, 'applyLoginItem 구간 안에 setLoginItemSettings( 호출이 없다')
    assert.equal(arCount(asIdxSrc, /setLoginItemSettings\(/g), 0, 'index.ts 가 setLoginItemSettings 를 직접 부른다')
    assert.equal(arCount(asIdxSrc, /applyLoginItem\(/g), 0, 'index.ts 가 applyLoginItem 을 직접 부른다')
  })

  check('G-AS1 ⓑ 인자 규약 · 창 숨김 없음', () => {
    const anchorIdx = asLoginSrc.indexOf('setLoginItemSettings(')
    assert.ok(anchorIdx >= 0, 'setLoginItemSettings( 호출을 찾지 못했다')
    const open = anchorIdx + 'setLoginItemSettings'.length
    assert.equal(asLoginSrc[open], '(', 'setLoginItemSettings 뒤가 여는 괄호가 아니다')
    const close = arMatchBrace(asLoginSrc, open)
    assert.ok(close > open, 'setLoginItemSettings( 인자 괄호의 짝을 찾지 못했다')
    const argRegion = asLoginSrc.slice(open, close + 1)
    // `\bpath\b` 류로 잡는다(콜론 요구 금지) — `{ openAtLogin, path, name }` 같은 ES2015
    // 축약 속성은 `path:` 로 안 써도 값을 얹는다. 이 region 은 setLoginItemSettings 호출의
    // 인자 괄호 안으로 좁혀 뒀으므로 classifyLoginItem 의 launchItems 판정 코드(같은 파일의
    // path·enabled 참조)와 충돌하지 않는다.
    for (const bad of ['path', 'args', 'enabled', 'openAsHidden']) {
      assert.equal(new RegExp(`\\b${bad}\\b`).test(argRegion), false, `setLoginItemSettings 인자에 ${bad} 가 있다`)
    }
    assert.equal(arCount(argRegion, /name:\s*LOGIN_ITEM_NAME/g), 1, 'setLoginItemSettings 인자에 name: LOGIN_ITEM_NAME 이 정확히 1건이 아니다')

    for (const f of asMainFiles) {
      const src = asSrcOf(f)
      for (const m of src.matchAll(/getLoginItemSettings\(([^)]*)\)/g)) {
        assert.equal(m[1], '', `${f} 의 getLoginItemSettings 호출이 빈 괄호가 아니다: (${m[1]})`)
      }
      for (const bad of [/wasOpenedAtLogin/g, /openAsHidden/g, /--hidden/g]) {
        assert.equal(arCount(src, bad), 0, `${f} 에 ${bad} 가 있다`)
      }
    }
  })

  check('G-AS1 ⓒ 설치본 전용 — isPackaged 가 OS 접촉보다 먼저(login-item:read·login-item:set 각각)', () => {
    const readRegion = arRegion(asLoginSrc, "'login-item:read'")
    const readPackagedIdx = readRegion.search(/isPackaged/)
    assert.ok(readPackagedIdx >= 0, "login-item:read 구간에 isPackaged 가 없다")
    const readOsIdx = readRegion.indexOf('getLoginItemSettings(')
    assert.ok(readOsIdx > readPackagedIdx, "login-item:read 구간에서 isPackaged 가 getLoginItemSettings( 보다 먼저 오지 않는다")

    const setRegion = arRegion(asLoginSrc, "'login-item:set'")
    const setPackagedIdx = setRegion.search(/isPackaged/)
    assert.ok(setPackagedIdx >= 0, "login-item:set 구간에 isPackaged 가 없다")
    const setApplyIdx = setRegion.indexOf('applyLoginItem(')
    assert.ok(setApplyIdx > setPackagedIdx, "login-item:set 구간에서 isPackaged 가 applyLoginItem( 보다 먼저 오지 않는다")
  })

  check('G-AS1 ⓓ 되읽기 — applyLoginItem 은 쓰기 뒤에 되읽는다 · login-item:set 은 boolean 타입가드를 갖는다', () => {
    const fn = arRegion(asLoginSrc, APPLY_ANCHOR)
    const setIdx = fn.indexOf('setLoginItemSettings(')
    const getIdx = fn.indexOf('getLoginItemSettings(')
    assert.ok(setIdx >= 0 && getIdx >= 0, 'applyLoginItem 구간에 setLoginItemSettings(/getLoginItemSettings( 가 없다')
    assert.ok(getIdx > setIdx, 'applyLoginItem 이 되읽기보다 쓰기를 나중에 한다 — 순서가 뒤집혔다')
    assert.equal(arCount(fn, /classifyLoginItem\(/g), 1, 'applyLoginItem 구간의 classifyLoginItem( 호출이 1건이 아니다')
    assert.equal(arCount(fn, /ok:\s*false/g), 1, 'applyLoginItem 구간의 ok: false 가 1건이 아니다')

    const setRegion = arRegion(asLoginSrc, "'login-item:set'")
    assert.equal(
      arCount(setRegion, /typeof\s+[\w.?]+\s*!==\s*['"]boolean['"]/g),
      1,
      "login-item:set 구간에 typeof ... !== 'boolean' 타입가드가 정확히 1건이 아니다",
    )
  })

  check('G-AS1 ⓔ 사본 없음 — config.ts 에 상태 사본 없음 · loginItem.ts 는 파일에 쓰지 않는다', () => {
    for (const bad of ['openAtLogin', 'loginItem', 'autoLaunch']) {
      assert.equal(asCfgSrc.includes(bad), false, `config.ts 에 '${bad}' 가 있다 — 로그인 항목 상태 사본 금지(R1)`)
    }
    for (const bad of ['writeFileSync', 'writeConfig']) {
      assert.equal(asLoginSrc.includes(bad), false, `loginItem.ts 에 '${bad}' 가 있다`)
    }
  })

  check('G-AS1 ⓕ 인간 관문 무혼입 · 안내 문구 고정', () => {
    for (const bad of ['daemonControl', 'premarket', 'startDaemon', 'daemon:start']) {
      assert.equal(asLoginSrc.includes(bad), false, `loginItem.ts 에 '${bad}' 가 있다 — 인간 관문 혼입`)
    }
    const svPath = join(REPO_ROOT_PATH, 'gui', 'renderer', 'src', 'components', 'SettingsView.tsx')
    const svSrc = readFileSync(svPath, 'utf8')
    const anchorIdx = svSrc.indexOf('PC 시작 시 실행')
    assert.ok(anchorIdx >= 0, "SettingsView.tsx 에 'PC 시작 시 실행' 섹션을 찾지 못했다")
    const sectionEnd = svSrc.indexOf('</section>', anchorIdx)
    assert.ok(sectionEnd >= 0, "'PC 시작 시 실행' 뒤 </section> 을 찾지 못했다")
    const region = svSrc.slice(anchorIdx, sectionEnd)
    assert.equal(arCount(region, /\d{1,2}:\d{2}/g), 0, "'PC 시작 시 실행' 섹션에 시각 리터럴이 있다(CLAUDE.md AG 조항)")
    // CRLF·JSX 줄바꿈 흡수 — 공백류를 단일 스페이스로 정규화한 뒤 비교한다.
    const normalized = region.replace(/\s+/g, ' ')
    const phrase =
      '이 설정은 GUI 창을 띄우는 것까지입니다. 데몬 기동은 기존 자동 START 규칙과 기동 게이트가 정합니다. PC 를 켠 뒤 Windows 에 로그인해야 실행됩니다.'
    assert.equal(normalized.split(phrase).length - 1, 1, 'R8-6 고정 안내 문구가 정확히 1건이 아니다')
  })
}

// 후보 AS-1 — 로그인 자동 실행 상태 분류는 값으로 잠근다 (G-AS1 ⓖ).
// classifyLoginItem 은 Electron 에 닿지 않는 순수 함수라 컴파일 산출물을 직접 require 해
// 실제 값으로 검증할 수 있다(G-AR1 ⓖ 와 같은 관례).
console.log('\n후보 AS-1 — 로그인 자동 실행 상태 분류 (G-AS1 ⓖ · loginItem.ts 값 단언)')
const guiLoginItemJs = join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'loginItem.js')
check('gui 컴파일 산출물 존재 (없으면 npm --prefix gui run build:main) — G-AS1', () => {
  assert.ok(existsSync(guiLoginItemJs), `${guiLoginItemJs} 없음`)
})
if (existsSync(guiLoginItemJs)) {
  const { classifyLoginItem, LOGIN_ITEM_NAME } = createRequire(import.meta.url)(guiLoginItemJs)

  // 2회차 정정(리뷰 차단) — 판정 원천을 launchItems 로 바꿨다. openAtLogin·
  // executableWillLaunchAtLogin 은 AUMID 이름의 항목만 봐서 우리가 고정한 이름(name)으로
  // 쓴 값과 어긋난다(Electron 33.4.11 electron.d.ts 확인 — LoginItemSettingsOptions 에
  // name 이 없다). EXEC_PATH 는 픽스처 공통 실행 파일 경로.
  const EXEC_PATH = 'C:\\Program Files\\Stock Daemon GUI\\Stock Daemon GUI.exe'
  const item = (over) => ({ name: LOGIN_ITEM_NAME, path: EXEC_PATH, scope: 'user', enabled: true, ...over })

  check('G-AS1 ⓖ classifyLoginItem — launchItems 판정 순서·미지 미접힘 값 단언 · LOGIN_ITEM_NAME 고정', () => {
    assert.equal(
      classifyLoginItem(false, { launchItems: [item()] }, EXEC_PATH),
      'unsupported',
      '개발 실행(packaged=false)을 unsupported 로 접지 않는다',
    )
    assert.equal(classifyLoginItem(true, null, EXEC_PATH), 'unknown', 'null 을 unknown 으로 접지 않는다')
    assert.equal(
      classifyLoginItem(true, { launchItems: 'nope' }, EXEC_PATH),
      'unknown',
      'launchItems 가 배열이 아닌데 unknown 이 아니다',
    )
    assert.equal(
      classifyLoginItem(true, { launchItems: [item({ name: 'other-app' })] }, EXEC_PATH),
      'off',
      '이름이 다른 항목만 있는데 off 가 아니다 — 등록된 적 없음과 같은 상태다',
    )
    assert.equal(
      classifyLoginItem(true, { launchItems: [item({ scope: 'machine' })] }, EXEC_PATH),
      'off',
      'scope: machine 항목을(시스템 전역 설치 등) 우리 사용자 항목으로 오판했다',
    )
    assert.equal(
      classifyLoginItem(true, { launchItems: [item({ path: 'C:\\other\\app.exe' })] }, EXEC_PATH),
      'unknown',
      'path 가 실행 파일과 다른 고아 항목을 on/off 로 접었다',
    )
    assert.equal(
      classifyLoginItem(true, { launchItems: [item(), item({ enabled: false })] }, EXEC_PATH),
      'unknown',
      '같은 이름 항목이 2개 이상인데 unknown 이 아니다 — 중복을 임의로 골랐다',
    )
    assert.equal(
      classifyLoginItem(true, { launchItems: [item({ path: EXEC_PATH.toUpperCase() })] }, EXEC_PATH),
      'on',
      'path 대소문자 차이를 다른 경로로 오판했다(Windows 경로는 대소문자를 구분하지 않는다)',
    )
    // 3회차 정정(설치본 실물 · 2026-09-24) — Electron 33 은 공백 경로를 따옴표 없이 Run 에 쓰고
    // 되읽을 때 공백으로 잘라 돌려준다. 실측 형태 그대로의 픽스처다(위 item() 은 자르지 않은
    // 비현실 형태라 이 결함을 초록으로 통과시켰다).
    const [splitPath, ...splitArgs] = EXEC_PATH.split(' ')
    assert.equal(
      classifyLoginItem(true, { launchItems: [item({ path: splitPath, args: splitArgs })] }, EXEC_PATH),
      'on',
      'Electron 이 공백에서 자른 path·args 를 다시 잇지 않았다 — 설치본에서 켜도 항상 unknown 이 된다',
    )
    assert.equal(
      classifyLoginItem(true, { launchItems: [item({ path: splitPath, args: splitArgs, enabled: false })] }, EXEC_PATH),
      'blocked',
    )
    assert.equal(
      classifyLoginItem(true, { launchItems: [item({ args: ['--hidden'] })] }, EXEC_PATH),
      'unknown',
      '우리가 쓰지 않는 인자가 붙은 항목을 on 으로 접었다',
    )
    assert.equal(
      classifyLoginItem(true, { launchItems: [item({ path: splitPath, args: [1, 2] })] }, EXEC_PATH),
      'unknown',
      'args 가 문자열 배열이 아닌데 unknown 이 아니다',
    )
    assert.equal(classifyLoginItem(true, { launchItems: [item({ enabled: false })] }, EXEC_PATH), 'blocked')
    assert.equal(
      classifyLoginItem(true, { launchItems: [item({ enabled: undefined })] }, EXEC_PATH),
      'unknown',
      'enabled 필드 결측을 on/off 로 접었다 — 미지를 긍정으로 접지 마라',
    )
    assert.equal(LOGIN_ITEM_NAME, 'com.stock.daemon-gui')
  })
}

// ---------------------------------------------------------------------------
// 후보 AS-2 — 설치 화면 체크박스 · 제거 시 정리
//   (docs/WORK-2026-09-24-as-login-item.md §3B · G-AS1 ⓗ~ⓛ)
//
// NSIS 파일은 arRegion(중괄호 매칭)을 쓸 수 없다 — `!macro NAME ... !macroend` ·
// `Function NAME ... FunctionEnd` 는 중괄호가 아니라 짝이 되는 키워드로 닫힌다. 그래서
// 전용 절단 함수 nsisRegion 을 쓴다(첫 매치 기준 · 못 찾으면 즉시 실패).
// ⚠️ installer.nsh 도 .gitattributes 상 text=auto 라 CRLF 가능 — 줄바꿈 구분자로 자르지
// 않는다(G-AS1 ⓐ~ⓖ 규약과 동일).
// ---------------------------------------------------------------------------
console.log('\n후보 AS-2 — 설치 화면 체크박스 · 제거 시 정리는 요청 파일 1회용 · 업그레이드 무접촉 (G-AS1 ⓗ~ⓛ)')
{
  const nshPath = join(REPO_ROOT_PATH, 'gui', 'build', 'installer.nsh')
  const nshSrc = readFileSync(nshPath, 'utf8')
  const ebYamlSrc = readFileSync(join(REPO_ROOT_PATH, 'gui', 'electron-builder.yml'), 'utf8')
  const as2LoginSrc = readFileSync(join(REPO_ROOT_PATH, 'gui', 'main', 'loginItem.ts'), 'utf8')
  const as2IdxSrc = readFileSync(join(REPO_ROOT_PATH, 'gui', 'main', 'index.ts'), 'utf8')

  /** anchor 부터 그 뒤 첫 endMarker 까지 — `!macro/!macroend`·`Function/FunctionEnd` 처럼
   *  중괄호가 아니라 짝 키워드로 닫히는 NSIS 블록 전용(G-AR1 의 arRegion 과 같은 규약 ·
   *  못 찾으면 즉시 실패). */
  function nsisRegion(code, anchor, endMarker) {
    const start = code.indexOf(anchor)
    assert.ok(start >= 0, `${anchor} 를 찾지 못했다`)
    const end = code.indexOf(endMarker, start + anchor.length)
    assert.ok(end >= 0, `${anchor} 뒤 '${endMarker}' 를 찾지 못했다`)
    return code.slice(start, end + endMarker.length)
  }

  check('G-AS1 ⓗ 기본 해제 — StrCpy $AsLoginItem 0 · NSD_Uncheck 1건 · NSD_Check 0건 · oneClick:false · include 고정', () => {
    assert.ok(arCount(nshSrc, /StrCpy\s+\$AsLoginItem\s+0/g) >= 1, "installer.nsh 에 'StrCpy $AsLoginItem 0' 이 없다 — 초기값이 꺼짐이 아니다")
    assert.equal(arCount(nshSrc, /NSD_Uncheck/g), 1, 'NSD_Uncheck 호출이 정확히 1건이 아니다')
    assert.equal(arCount(nshSrc, /NSD_Check\b/g), 0, "NSD_Check 가 있다 — 체크박스가 체크된 상태로 생성된다(기본 켜짐)")
    assert.equal(arCount(ebYamlSrc, /oneClick:\s*false/g), 1, "electron-builder.yml 에 'oneClick: false' 가 정확히 1건이 아니다")
    assert.equal(
      arCount(ebYamlSrc, /include:\s*build\/installer\.nsh/g),
      1,
      "electron-builder.yml 에 'include: build/installer.nsh' 가 정확히 1건이 아니다",
    )
  })

  check('G-AS1 ⓘ 설치기는 Run 에 안 쓴다 — WriteReg 전역 0건 · customInstall 구간에 $AsLoginItem 조건 · MUI_FINISHPAGE_SHOWREADME 0건', () => {
    assert.equal(arCount(nshSrc, /WriteReg/g), 0, 'installer.nsh 전역에 WriteReg 가 있다 — 설치기가 Run 키에 직접 쓴다')
    const installRegion = nsisRegion(nshSrc, '!macro customInstall', '!macroend')
    assert.ok(arCount(installRegion, /\$AsLoginItem/g) >= 1, 'customInstall 구간에 $AsLoginItem 조건이 없다')
    assert.equal(arCount(nshSrc, /MUI_FINISHPAGE_SHOWREADME/g), 0, 'MUI_FINISHPAGE_SHOWREADME 를 재활용했다 — 판정 1 이 기각한 방안(finish 앱 실행과 경합)')
  })

  check('G-AS1 ⓙ 업그레이드 무접촉 — customUnInstall 은 isUpdated 가드 뒤에 DeleteRegValue 2건 · AsLoginItemShow 는 isUpdated 1건', () => {
    const unRegion = nsisRegion(nshSrc, '!macro customUnInstall', '!macroend')
    const updIdx = unRegion.search(/isUpdated/)
    assert.ok(updIdx >= 0, 'customUnInstall 구간에 isUpdated 가드가 없다')
    const delIdx = unRegion.indexOf('DeleteRegValue')
    assert.ok(delIdx >= 0, 'customUnInstall 구간에 DeleteRegValue 가 없다')
    assert.ok(updIdx < delIdx, 'customUnInstall 의 isUpdated 가드가 DeleteRegValue 보다 뒤에 있다 — 업그레이드 제거에서도 지운다')
    assert.equal(arCount(unRegion, /DeleteRegValue/g), 2, 'customUnInstall 구간의 DeleteRegValue 가 정확히 2건(Run · StartupApproved\\Run)이 아니다')
    // 가드의 **극성**까지 잰다 — ${if} ${isUpdated} 로 뒤집으면 위치 단언은 초록인 채
    // "업그레이드 때만 지운다" 로 역회귀한다(AS-2 리뷰 권고). 삭제 3건이 모두 가드 블록 안이어야 한다.
    const guard = unRegion.match(/\$\{ifNot\}\s*\$\{isUpdated\}([\s\S]*?)\$\{endIf\}/)
    assert.ok(guard, 'customUnInstall 에 ${ifNot} ${isUpdated} … ${endIf} 가드가 없다 — 극성이 뒤집혔거나 가드가 사라졌다')
    assert.equal(arCount(guard[1], /DeleteRegValue/g), 2, 'DeleteRegValue 2건이 ${ifNot} ${isUpdated} 가드 블록 안에 있지 않다')
    assert.ok(guard[1].includes('login-item-request'), '요청 파일 Delete 가 ${ifNot} ${isUpdated} 가드 블록 안에 있지 않다')

    const showRegion = nsisRegion(nshSrc, 'Function AsLoginItemShow', 'FunctionEnd')
    assert.equal(arCount(showRegion, /isUpdated/g), 1, 'AsLoginItemShow 구간의 isUpdated 가 정확히 1건이 아니다 — 업그레이드에서 페이지를 건너뛰지 않을 수 있다')
  })

  check('G-AS1 ⓚ 리터럴 2벌 동일 — DeleteRegValue 값 이름 2건 == LOGIN_ITEM_NAME · 요청 파일 이름이 installer.nsh·loginItem.ts 양쪽에 존재', () => {
    const unRegion = nsisRegion(nshSrc, '!macro customUnInstall', '!macroend')
    const names = [...unRegion.matchAll(/DeleteRegValue\s+HKCU\s+"[^"]+"\s+"([^"]+)"/g)].map((m) => m[1])
    assert.equal(names.length, 2, 'customUnInstall 구간에서 DeleteRegValue 값 이름을 2건 추출하지 못했다(정규식이 실제 형태와 어긋났을 수 있다)')
    for (const n of names) {
      assert.equal(n, 'com.stock.daemon-gui', `DeleteRegValue 값 이름이 loginItem.ts::LOGIN_ITEM_NAME 과 다르다: '${n}'`)
    }
    assert.ok(nshSrc.includes('login-item-request'), "installer.nsh 에 'login-item-request' 가 없다")
    assert.ok(as2LoginSrc.includes('login-item-request'), "loginItem.ts 에 'login-item-request' 가 없다")
  })

  check('G-AS1 ⓛ 소비 순서(idem) — isPackaged < unlinkSync < applyLoginItem( · await dialog 0건 · index.ts 배선 · applyLoginItem 호출자 정확히 2곳', () => {
    const fn = arRegion(as2LoginSrc, 'export function consumeInstallRequest(): void ')
    const packagedIdx = fn.search(/isPackaged/)
    const unlinkIdx = fn.indexOf('unlinkSync')
    const applyIdx = fn.indexOf('applyLoginItem(')
    assert.ok(packagedIdx >= 0, 'consumeInstallRequest 구간에 isPackaged 가 없다')
    assert.ok(unlinkIdx >= 0, 'consumeInstallRequest 구간에 unlinkSync 가 없다')
    assert.ok(applyIdx >= 0, 'consumeInstallRequest 구간에 applyLoginItem( 호출이 없다')
    assert.ok(packagedIdx < unlinkIdx, 'isPackaged 검사가 unlinkSync 보다 뒤에 있다 — 개발 실행이 요청 파일을 건드릴 수 있다')
    assert.ok(unlinkIdx < applyIdx, 'unlinkSync 가 applyLoginItem( 호출보다 뒤에 있다 — 지우지 못한 채 적용하면 매 기동마다 되살아난다(idem 위반)')
    assert.equal(arCount(fn, /await\s+dialog/g), 0, 'consumeInstallRequest 구간에 await dialog 가 있다 — 대화상자가 기동 경로(창 생성)를 막는다')
    // 위치만으로는 "삭제 실패 → 그래도 적용" 회귀를 못 잡는다(AS-2 리뷰 권고) — unlinkSync 와
    // applyLoginItem( 사이에 return 이 있어야 삭제 실패 시 등록하지 않는다.
    assert.ok(/\breturn\b/.test(fn.slice(unlinkIdx, applyIdx)), 'unlinkSync 와 applyLoginItem( 사이에 return 이 없다 — 요청 파일을 지우지 못해도 등록해 매 기동마다 되살아난다')

    assert.equal(arCount(as2IdxSrc, /consumeInstallRequest\(/g), 1, 'index.ts 의 consumeInstallRequest( 호출이 정확히 1건이 아니다')
    const createWinIdx = as2IdxSrc.indexOf('createWindow()')
    const consumeIdx = as2IdxSrc.indexOf('consumeInstallRequest(')
    assert.ok(createWinIdx >= 0 && consumeIdx > createWinIdx, 'consumeInstallRequest( 호출이 createWindow() 보다 뒤에 있지 않다')

    const applyTotal = arCount(as2LoginSrc, /applyLoginItem\(/g)
    const applyDef = arCount(as2LoginSrc, /function applyLoginItem\(/g)
    assert.equal(applyTotal - applyDef, 2, "applyLoginItem( 호출자가 loginItem.ts 안에 정확히 2곳(login-item:set · consumeInstallRequest)이 아니다")
  })
}

console.log('\n후보 AU-1 — 판독 전용 상태 대조 (G-AU1)')
{
  // CRLF → LF 정규화 — autocrlf 환경에서 구간·줄 단언이 초록인 채로 죽지 않게 한다.
  const lf = (p) => readFileSync(join(REPO_ROOT_PATH, ...p), 'utf8').replace(/\r\n/g, '\n')
  const au1Cli = lf(['scripts', 'sync-state.mjs'])
  const au1SyncDir = join(REPO_ROOT_PATH, 'engine', 'sync')
  const au1SyncSrcs = readdirSync(au1SyncDir).filter((f) => f.endsWith('.mjs')).map((f) => [f, lf(['engine', 'sync', f])])
  const au1Decide = lf(['engine', 'sync', 'decide.mjs'])
  const { canonicalHash, compareSets, decide3, diffRow } = await import(pathToFileURL(join(au1SyncDir, 'decide.mjs')).href)

  check('G-AU1 ⓐ 판독 전용(--check) — COMMIT 앞(import 제외)에 쓰기·원격 쓰기·락·KIS·fetch 0건 · --check 는 COMMIT 앞에서 exit · 알림은 CHECK 가드 함수 1곳 · engine/sync 쓰기 0', () => {
    // AU-2 이후 쓰기가 생겼다 — 판독 전용 성질은 이제 "`--check` 가 쓰기 구간에 도달하지 못한다" 로 잰다.
    const marker = au1Cli.indexOf('// ── COMMIT ──')
    assert.ok(marker > 0, "sync-state.mjs 에 '// ── COMMIT ──' 구간 표지가 없다")
    const pre = au1Cli.slice(0, marker).split('\n').filter((l) => !/^import /.test(l)).join('\n')
    const writes = /writeJSON|writeFileSync|renameSync|appendFileSync|appendJSONL|unlinkSync|mkdirSync|rmSync|\bupsert\(|\bpatch\(|\bremove\(|pushSettings\(|insertIgnoreDuplicates\(|\brpc\(|acquire\w*Lock|engine\/kis\/|\bfetch\(/g
    const hits = pre.match(writes) ?? []
    assert.equal(hits.length, 0, `COMMIT 구간 앞에 쓰기 토큰이 있다: ${hits.join(', ')} — --check 가 도달할 수 있다(R1-3)`)
    // --check 탈출은 COMMIT 직전의 마지막 문장이다 — 그 뒤에는 닫는 괄호·주석·빈 줄뿐.
    const chk = pre.lastIndexOf('if (CHECK) {')
    assert.ok(chk > 0, 'COMMIT 앞에 if (CHECK) { 탈출 블록이 없다')
    const tail = pre.slice(chk)
    const ex = tail.indexOf('process.exit(')
    assert.ok(ex > 0, 'if (CHECK) 블록이 process.exit 로 끝나지 않는다 — --check 가 COMMIT 에 들어간다')
    const after = tail.slice(ex).split('\n').slice(1)
    assert.ok(after.every((l) => /^\s*(\}|\/\/.*)?\s*$/.test(l)), `--check 탈출과 COMMIT 사이에 문장이 있다: ${after.filter((l) => l.trim()).join(' | ')}`)
    // 알림은 alert 하나로만 · 그 첫 문장이 CHECK 가드다.
    assert.equal(arCount(au1Cli, /sendText\(/g), 1, 'sendText( 호출이 alert 1곳이 아니다')
    assert.ok(/async function alert\(text\) \{\n\s*if \(CHECK \|\| !text\) return\n\s*const r = await sendText\(text\)/.test(au1Cli), 'alert 의 첫 문장이 CHECK 가드가 아니다 — --check 가 알림을 보낸다')
    // engine/sync/*.mjs 는 순수·판독 전용이다(쓰기 주체는 sync-state 의 COMMIT 구간 하나).
    const banned = /writeJSON|writeFileSync|renameSync|appendFileSync|appendJSONL|unlinkSync|mkdirSync|rmSync|\bupsert\(|\bpatch\(|\bremove\(|insertIgnoreDuplicates\(|\brpc\(|notify|telegram|sendText|acquire\w*Lock|engine\/kis\/|mirror\/index|\bfetch\(/g
    for (const [f, src] of au1SyncSrcs) {
      const h = src.match(banned) ?? []
      assert.equal(h.length, 0, `engine/sync/${f} 에 쓰기·알림 토큰이 있다: ${h.join(', ')}`)
    }
  })

  check('G-AU1 ⓑ decide3 값 표 — R1-4 5행 + 기준 부재 ∧ L≠R = conflict + 해시 아닌 인자는 던진다', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((ch) => ch.repeat(64))
    assert.equal(decide3(a, a, null), 'agree')
    assert.equal(decide3(a, a, b), 'agree')
    assert.equal(decide3(a, a, a), 'agree')
    assert.equal(decide3(a, b, null), 'conflict', '기준 부재 ∧ L≠R 이 conflict 가 아니다 — 첫 대면을 pull 로 접으면 출하 시딩이 편집을 덮는다')
    assert.equal(decide3(a, b, undefined), 'conflict', '기준 undefined 가 부재로 취급되지 않는다')
    assert.equal(decide3(b, a, b), 'pull')
    assert.equal(decide3(a, b, b), 'push')
    assert.equal(decide3(a, b, c), 'conflict')
    // ★ AU-1 리뷰 권고 1 — 해시 누락(undefined·undefined)이 agree 로 기준을 심는 경로를 닫는다.
    assert.throws(() => decide3(undefined, undefined, null), /hex 64/, '해시 누락이 agree 로 접힌다 — 쓰기 판단에 쓰인다')
    assert.throws(() => decide3('x', 'x', null), /hex 64/, '해시가 아닌 같은 문자열이 agree 로 접힌다')
    assert.throws(() => decide3(a, b, 'zz'), /기준 B/, '해시가 아닌 기준이 통과한다')
    assert.throws(() => decide3(a.toUpperCase(), a.toUpperCase(), null), /hex 64/, '대문자 hex 가 통과한다(canonicalHash 는 소문자다)')
    // compareSets 는 기준 없이 부르면 다른 행을 conflict 로 보고한다(AU-1 의 실제 호출 형태).
    const [row] = compareSets([{ k: 'x', v: 1 }], [{ k: 'x', v: 2 }], 'k')
    assert.equal(row.status, 'diff')
    assert.equal(row.decision, 'conflict')
  })

  check('G-AU1 ⓒ canonicalHash — 키 순서 무관 · 배열 순서 유관 · 최상위 updatedAt/updated_at 만 제외', () => {
    const h = canonicalHash
    assert.equal(h({ a: 1, b: { c: 2, d: 3 } }), h({ b: { d: 3, c: 2 }, a: 1 }), '키 순서가 해시를 바꾼다')
    assert.notEqual(h({ keys: ['x', 'y'] }), h({ keys: ['y', 'x'] }), '배열 순서가 해시에 반영되지 않는다 — 국면 전략 배열 순서 = 우선순위다')
    assert.equal(h({ a: 1, updatedAt: 't1' }), h({ a: 1, updatedAt: 't2' }), 'updatedAt 만 다른데 해시가 다르다')
    assert.equal(h({ a: 1, updated_at: 't1' }), h({ a: 1 }), 'updated_at 만 다른데 해시가 다르다')
    assert.notEqual(h({ a: 1, b: 2 }), h({ a: 1, b: 3 }), '그 밖의 필드 1개 차이를 못 잰다')
    assert.notEqual(h({ a: 1 }), h({ a: 1, b: null }), '필드 부재와 null 이 같게 해시된다')
    assert.notEqual(h({ n: { updatedAt: 't1' } }), h({ n: { updatedAt: 't2' } }), '중첩된 updatedAt 까지 지운다 — 제외는 최상위뿐이다(R0-10)')
    // diffRow — 원격에만 있는 컬럼은 "다름" 이 아니라 비교 불가로 분리된다(R1-2).
    const d = diffRow({ a: 1, b: 2, updated_at: 'x' }, { a: 1, b: 3, extra: 9, updated_at: 'y' })
    assert.deepEqual(d, { same: false, diff: ['b'], localOnly: [], remoteOnly: ['extra'] })
    assert.equal(diffRow({ a: 1 }, { a: 1, extra: 9 }).same, true)
    assert.throws(() => compareSets([{ k: 'x' }, { k: 'x' }], [], 'k'), /두 번/, '같은 키 2행을 조용히 덮는다')
  })

  check('G-AU1 ⓓ 시계 0 · I/O 0 — decide.mjs 에 Date.now·new Date 0건 · import 는 node:crypto 하나', () => {
    assert.equal(arCount(au1Decide, /Date\.now|new Date/g), 0, 'engine/sync/decide.mjs 에 벽시계가 있다 — "더 최신" 을 시각으로 가르지 않는다(§4-3)')
    const imports = [...au1Decide.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1])
    assert.deepEqual(imports, ['node:crypto'], `decide.mjs import 가 node:crypto 하나가 아니다: ${imports.join(', ')}`)
  })

  check('G-AU1 ⓔ 미설정 — 빈 STOCK_ROOT · SUPABASE 없음 → exit 0 · SYNC_UNCONFIGURED · 루트 파일은 배지 원천 state/sync-last.json 하나 (AU-4)', () => {
    const root = mkdtempSync(join(tmpdir(), 'au1-unconf-'))
    try {
      const r = spawnSync(process.execPath, [join(REPO_ROOT_PATH, 'scripts', 'sync-state.mjs'), '--sync'], {
        env: { ...process.env, STOCK_ROOT: root, SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' },
        encoding: 'utf8',
      })
      assert.equal(r.status, 0, `미설정이 exit ${r.status} — 미설정은 실패가 아니다\n${r.stderr}`)
      assert.ok(r.stdout.includes('SYNC_UNCONFIGURED'), `stdout 에 SYNC_UNCONFIGURED 가 없다: ${r.stdout}`)
      // AU-4 R4-3 — 미설정도 배지 원천은 남긴다("오늘 동기화 없음" 과 구별된다). 그 밖의 파일은 0개다.
      assert.deepEqual(readdirSync(root), ['state'], '미설정 실행이 데이터 루트에 state/ 밖의 무언가를 만들었다')
      assert.deepEqual(readdirSync(join(root, 'state')), ['sync-last.json'], '미설정 실행이 sync-last.json 외의 파일을 만들었다')
      assert.equal(JSON.parse(readFileSync(join(root, 'state', 'sync-last.json'), 'utf8')).result, 'unconfigured', '미설정의 sync-last.json result 가 unconfigured 가 아니다')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  check('G-AU1 ⓔ-2 로컬 가동 중 — 살아 있는 daemon.pid → 네트워크 전에 SYNC_BUSY · exit 0 · 파일 불변', () => {
    const root = mkdtempSync(join(tmpdir(), 'au1-busy-'))
    try {
      mkdirSync(join(root, 'state'))
      writeFileSync(join(root, 'state', 'daemon.pid'), String(process.pid)) // 이 게이트 자신 = 살아 있는 pid
      // 닿을 수 없는 주소 — 가드가 select 뒤로 밀리면 요청 실패로 exit 1 이 된다.
      const r = spawnSync(process.execPath, [join(REPO_ROOT_PATH, 'scripts', 'sync-state.mjs'), '--sync'], {
        env: { ...process.env, STOCK_ROOT: root, SUPABASE_URL: 'https://au1-gate.invalid', SUPABASE_SERVICE_ROLE_KEY: 'k'.repeat(40), MIRROR_TIMEOUT_MS: '1000' },
        encoding: 'utf8',
      })
      assert.equal(r.status, 0, `가동 중 가드가 exit ${r.status}\n${r.stdout}${r.stderr}`)
      assert.ok(r.stdout.includes('SYNC_BUSY'), `stdout 에 SYNC_BUSY 가 없다: ${r.stdout}`)
      assert.ok(!r.stdout.includes('k'.repeat(40)) && !r.stderr.includes('k'.repeat(40)), '출력에 service_role 키가 실렸다')
      assert.deepEqual(readdirSync(join(root, 'state')), ['daemon.pid'], 'BUSY 실행이 state/ 를 바꿨다')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  check('G-AU1 ⓕ 가드 순서·소유자 — daemonPid.mjs 3함수 import · .pid 직접 판독 0 · 미설정 < 로컬 가드 < 원격 하트비트 < 첫 select', () => {
    const imp = au1Cli.match(/^import \{([^}]*)\} from '\.\.\/engine\/daemonPid\.mjs'/m)
    assert.ok(imp, "sync-state.mjs 가 '../engine/daemonPid.mjs' 에서 import 하지 않는다")
    for (const n of ['livePid', 'runningRolloverPid', 'runningBuildPlanPid']) {
      assert.ok(new RegExp(`\\b${n}\\b`).test(imp[1]), `daemonPid.mjs import 에 ${n} 가 없다`)
    }
    assert.equal(arCount(au1Cli, /readFileSync/g), 0, 'sync-state.mjs 가 readFileSync 를 직접 쓴다 — pid 판독 사본 금지')
    const unconf = au1Cli.indexOf("'SYNC_UNCONFIGURED")
    const guard = au1Cli.indexOf('livePid(')
    const guardEnd = au1Cli.indexOf('runningBuildPlanPid()')
    const hb = au1Cli.indexOf("'daemon_heartbeat'")
    const firstSelect = Math.min(...[au1Cli.indexOf('select('), au1Cli.indexOf('remoteRows(')].filter((i) => i >= 0))
    assert.ok(unconf >= 0 && guard >= 0 && guardEnd >= 0 && hb >= 0 && Number.isFinite(firstSelect), '가드 앵커를 찾지 못했다')
    assert.ok(unconf < guard, '미설정 판정이 로컬 가동 가드보다 뒤다(R0-2 ①<②)')
    assert.ok(guardEnd < firstSelect, '로컬 가동 가드가 첫 원격 판독(select)보다 뒤다 — 데몬과 겹친 채 읽는다(§4-6)')
    assert.ok(guardEnd < hb, '로컬 가동 가드가 원격 하트비트 판독보다 뒤다(R0-2 ②<③)')
    const noHb = au1Cli.slice(0, hb)
    for (const t of ["'settings'", "'strategies'", "'positions'", "'regime'"]) {
      assert.ok(!noHb.includes(t), `원격 하트비트 판정 앞에서 ${t} 를 읽는다(R0-2 ③)`)
    }
  })

  check('G-AU1 ⓖ 파티션 — dry_run=eq.false 질의 · 드라이런 경로 0건 · positionsPath 인자는 리터럴 false 뿐', () => {
    assert.ok(au1Cli.includes('dry_run=eq.false'), '원격 positions 질의에 dry_run=eq.false 가 없다')
    assert.equal(arCount(au1Cli, /dry_run=eq\.true|positions\.dryrun|DRY_RUN|dryRun\s*[:=]/g), 0, 'sync-state.mjs 에 드라이런 파티션 경로가 있다(R0-7)')
    const calls = [...au1Cli.matchAll(/positionsPath\(([^)]*)\)/g)].map((m) => m[1].trim())
    assert.ok(calls.length >= 1, 'positionsPath( 호출이 없다')
    assert.ok(calls.every((a) => a === 'false'), `positionsPath 인자가 리터럴 false 가 아니다: ${calls.join(', ')}`)
  })

  check('G-AU1 ⓗ 투영 사본 없음 — map.mjs 4함수 import · stop_loss: 리터럴 0 · 매핑 함수 재정의 0 · 키는 scrubKey 로만', () => {
    const imp = au1Cli.match(/^import \{([^}]*)\} from '\.\.\/engine\/mirror\/map\.mjs'/m)
    assert.ok(imp, "sync-state.mjs 가 '../engine/mirror/map.mjs' 에서 import 하지 않는다")
    for (const n of ['settingsRow', 'strategyRows', 'positionRows', 'regimeRow']) {
      assert.ok(new RegExp(`\\b${n}\\b`).test(imp[1]), `map.mjs import 에 ${n} 가 없다`)
    }
    assert.equal(arCount(au1Cli, /stop_loss\s*:/g), 0, 'sync-state.mjs 에 stop_loss: 리터럴이 있다 — 투영 사본이다')
    assert.equal(arCount(au1Cli, /function\s+(settingsRow|strategyRows|positionRows?|regimeRow)\b/g), 0, '매핑 함수를 로컬에 다시 정의했다')
    assert.equal(arCount(au1Cli, /cfg\.url/g), 0, 'sync-state.mjs 가 cfg.url 을 직접 쓴다 — 요청 URL 을 출력에 실을 수 있다')
    assert.equal(arCount(au1Cli, /cfg\.key/g), 1, 'cfg.key 사용이 scrubKey 1곳이 아니다')
    assert.ok(/scrubKey\(.*, cfg\.key\)/.test(au1Cli), 'cfg.key 가 scrubKey 인자로만 쓰이지 않는다')
  })
}

// ---------------------------------------------------------------------------
// 후보 AU-2 — settings·strategies 양방향 · 데몬 부팅 push 게이트 (G-AU2)
//
// ⚠️ 실제 Supabase·텔레그램 0건 — 루프백 스텁 서버 + 임시 STOCK_ROOT 만 쓴다(`TELEGRAM_*` 는 비운다).
// ⚠️ 자식은 **비동기 spawn** 이다 — spawnSync 는 이 프로세스의 이벤트 루프를 멈춰 스텁이 응답하지 못한다.
// 데몬 게이트(R2-7)의 요청 단위 검증은 `test-supabase-mirror` 가 갖는다(ⓘ·ⓚ).
// ---------------------------------------------------------------------------
console.log('\n후보 AU-2 — settings·strategies 양방향 (G-AU2)')
{
  const lf = (p) => readFileSync(join(REPO_ROOT_PATH, ...p), 'utf8').replace(/\r\n/g, '\n')
  const au2Cli = lf(['scripts', 'sync-state.mjs'])
  const au2Idx = lf(['engine', 'mirror', 'index.mjs'])
  const au2Decide = lf(['engine', 'sync', 'decide.mjs'])
  const au2Map = await import('../engine/mirror/map.mjs')
  const au2D = await import('../engine/sync/decide.mjs')
  const au2Base = await import('../engine/sync/base.mjs')
  const au2Mirror = await import('../engine/mirror/index.mjs')
  const SV = 19
  const project = { settingsRow: au2Map.settingsRow, strategyRows: au2Map.strategyRows }
  const clone = (v) => structuredClone(v)
  const hashesOf = (settings, strategies) => ({
    projectionVersion: au2Base.PROJECTION_VERSION,
    ...au2D.configHashes({ schemaVersion: SV, settings, strategies }, project),
  })
  const remoteOf = (settings, strategies) => ({ settings: au2Map.settingsRow(settings, SV, strategies), strategies: au2Map.strategyRows(strategies) })
  const plan = (local, strategies, remote, base, adopt = null) =>
    au2D.planConfig({ schemaVersion: SV, local: { settings: clone(local), strategies: clone(strategies) }, remote: clone(remote), base, adopt, removedKeys: SEED_RETIRED_KEYS }, project)

  const L0 = clone(SEED_SETTINGS)
  const S0 = clone(SEED_STRATEGIES)
  const B0 = hashesOf(L0, S0)
  const R0 = remoteOf(L0, S0)
  const SK = 'turtle-20d-breakout'
  assert.ok(S0[SK] && L0.uptrend_strategy_keys.includes(SK), `픽스처 전제 무효 — ${SK} 가 시딩에 없다`)

  // ── 스텁 Supabase (루프백) ──
  let st = null
  const au2Server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      st.reqs.push({ method: req.method, url: req.url, body })
      const json = (code, obj) => {
        res.writeHead(code, { 'content-type': 'application/json' })
        res.end(obj === undefined ? '' : JSON.stringify(obj))
      }
      const u = req.url
      if (req.method === 'GET') {
        if (u.startsWith('/rest/v1/daemon_heartbeat')) return json(200, st.hb ?? [{ running: false, last_seen_at: null }])
        if (u.startsWith('/rest/v1/schema_version')) return json(200, [{ version: SV }])
        if (u.startsWith('/rest/v1/settings')) return json(200, st.remote.settings ? [st.remote.settings] : [])
        if (u.startsWith('/rest/v1/strategies')) return json(200, st.remote.strategies)
        if (u.startsWith('/rest/v1/positions')) return json(200, [])
        if (u.startsWith('/rest/v1/regime')) {
          // 계획 뒤 · 커밋 전의 마지막 판독 — CAS 주입 지점(GUI 저장 흉내).
          st.onRegime?.()
          return json(200, [])
        }
        return json(404, { message: `stub: 모르는 GET ${u}` })
      }
      if (req.method === 'PATCH' && u.startsWith('/rest/v1/settings')) {
        if (st.patchStatus !== 200) return json(st.patchStatus, { message: 'stub 강제 오류' })
        st.remote.settings = { ...st.remote.settings, ...JSON.parse(body) }
        return json(200, [st.remote.settings])
      }
      if (req.method === 'POST' && u.startsWith('/rest/v1/strategies')) {
        for (const r of JSON.parse(body)) st.remote.strategies = [...st.remote.strategies.filter((x) => x.strategy_key !== r.strategy_key), r]
        res.writeHead(201)
        return res.end()
      }
      return json(400, { message: `stub: 예상 밖 쓰기 ${req.method} ${u}` })
    })
  })
  await new Promise((r) => au2Server.listen(0, '127.0.0.1', r))
  const au2Port = au2Server.address().port

  /** 시나리오 1회 — 임시 루트에 로컬 파일을 심고 CLI 를 돌린다. 판정은 exit code·파일·가로챈 요청으로만. */
  async function au2Run({ local, strategies, remote, base = null, baseRaw = null, args = ['--sync'], patchStatus = 200, onRegime = null, hb = null, lastDir = false, env = {} }) {
    const root = mkdtempSync(join(tmpdir(), 'au2-'))
    mkdirSync(join(root, 'state'))
    const sp = join(root, 'state', 'settings.json')
    const tp = join(root, 'state', 'strategies.json')
    const bp = join(root, 'state', 'sync-base.json')
    writeFileSync(sp, JSON.stringify({ updatedAt: 'T0', settings: local }, null, 2))
    writeFileSync(tp, JSON.stringify({ updatedAt: 'T0', strategies }, null, 2))
    if (base || baseRaw) writeFileSync(bp, baseRaw ?? JSON.stringify(base))
    const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null)
    const before = { s: read(sp), t: read(tp), b: read(bp) }
    // lastDir — sync-last.json 자리를 디렉터리로 막아 그 파일 쓰기만 실패시킨다(G-AU4 ⓕ).
    const lp = join(root, 'state', 'sync-last.json')
    if (lastDir) mkdirSync(lp)
    st = { reqs: [], remote: clone(remote), patchStatus, onRegime: onRegime ? () => onRegime(sp) : null, hb }
    const child = spawn(process.execPath, [join(REPO_ROOT_PATH, 'scripts', 'sync-state.mjs'), ...args], {
      env: {
        ...process.env,
        STOCK_ROOT: root,
        SUPABASE_URL: `http://127.0.0.1:${au2Port}`,
        SUPABASE_SERVICE_ROLE_KEY: 'k'.repeat(40),
        MIRROR_TIMEOUT_MS: '5000',
        TELEGRAM_BOT_TOKEN: '',
        TELEGRAM_CHAT_ID: '',
        ...env,
      },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    const code = await new Promise((r) => child.on('close', r))
    const after = { s: read(sp), t: read(tp), b: read(bp) }
    const lastRaw = existsSync(lp) && statSync(lp).isFile() ? readFileSync(lp, 'utf8') : null
    rmSync(root, { recursive: true, force: true })
    const writes = st.reqs.filter((q) => q.method !== 'GET')
    return { code, stdout, stderr, writes, before, after, lastRaw, last: lastRaw === null ? null : JSON.parse(lastRaw), out: `${stdout}\n${stderr}` }
  }
  const unchanged = (r, label) => {
    assert.equal(r.after.s, r.before.s, `${label}: settings.json 이 바뀌었다`)
    assert.equal(r.after.t, r.before.t, `${label}: strategies.json 이 바뀌었다`)
    assert.equal(r.after.b, r.before.b, `${label}: sync-base.json 이 바뀌었다`)
    assert.deepEqual(r.writes.map((q) => `${q.method} ${q.url}`), [], `${label}: 원격 쓰기가 나갔다`)
  }

  const Lrev = { ...L0, sideways_strategy_keys: [...L0.sideways_strategy_keys].reverse() }
  const L1 = { ...L0, uptrend_max_positions: L0.uptrend_max_positions - 1 }
  const S1 = { ...S0, [SK]: { ...S0[SK], position_size_pct: S0[SK].position_size_pct - 1 } }

  check('G-AU2 ⓐ exposure_pct 컬럼 단위 생략 — -1·"150"·3.5·2147483648·150 → 키 부재 · 0·40·100 → 실림 · 행·다른 컬럼 생존 · 로그 1줄', () => {
    for (const prefix of ['uptrend', 'sideways', 'correction']) {
      const col = `${prefix}_exposure_pct`
      for (const bad of [-1, '150', 3.5, 2147483648, 150, null, undefined]) {
        const logs = []
        const r = au2Map.settingsRow({ ...L0, [col]: bad }, SV, S0, (m) => logs.push(m))
        assert.ok(r, `${col}=${String(bad)}: 행이 통째로 스킵됐다`)
        assert.ok(!(col in r), `${col}=${String(bad)}: 손상값이 실렸다 — 0017 CHECK·int4 로 settings 가 영구 실패한다`)
        assert.equal(r[`${prefix}_max_positions`], L0[`${prefix}_max_positions`], `${col}=${String(bad)}: 옆 컬럼이 빠졌다`)
        assert.equal(logs.length, 1, `${col}=${String(bad)}: 로그가 ${logs.length}줄이다`)
      }
      for (const good of [0, 40, 100]) {
        assert.equal(au2Map.settingsRow({ ...L0, [col]: good }, SV, S0)[col], good, `${col}=${good} 가 실리지 않는다 — push 누락(R2-1)`)
      }
      assert.ok(!(col in au2Map.settingsRow(L0, 16, S0)), `v16 에 ${col} 가 실렸다 — PGRST204`)
    }
  })

  check('G-AU2 ⓑ pushSettings export · 리포 전역 upsert(cfg, \'settings\' 는 pushSettings 폴백 1곳 · sync-state 의 settings 쓰기는 pushSettings 하나', () => {
    assert.equal(typeof au2Mirror.pushSettings, 'function', 'pushSettings 가 export 되지 않았다')
    const files = spawnSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: REPO_ROOT_PATH, encoding: 'utf8' })
      .stdout.split('\n').filter((f) => /\.(mjs|js|ts)$/.test(f) && !/^scripts\/test-/.test(f) && !/node_modules|\/dist\//.test(f))
    const hits = files.filter((f) => readFileSync(join(REPO_ROOT_PATH, f), 'utf8').includes("upsert(cfg, 'settings'"))
    // `supabase-selftest.mjs` 는 FK 시험이 **뚫렸을 때의 원복** 1곳이다(push 경로가 아닌 진단 탐침 ·
    // AU-2 이전부터 있음). 그 밖의 새 사본은 전부 빨강이다.
    assert.deepEqual(hits, ['engine/mirror/index.mjs', 'scripts/supabase-selftest.mjs'], `upsert(cfg, 'settings' 가 폴백 1곳 밖에 있다: ${hits.join(', ')} — 0017 트리거 22004 로 드레인 전멸(Z-8)`)
    assert.equal(arCount(readFileSync(join(REPO_ROOT_PATH, 'scripts', 'supabase-selftest.mjs'), 'utf8'), /upsert\(cfg, 'settings'/g), 1, 'selftest 의 settings upsert 가 원복 1곳이 아니다')
    // 주석 줄(⛔ 경고문)은 호출이 아니다 — 코드 줄만 센다.
    const code = au2Idx.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')
    assert.equal(arCount(code, /upsert\(cfg, 'settings'/g), 1, 'index.mjs 의 settings upsert 코드가 폴백 1곳이 아니다')
    const fb = code.slice(code.indexOf('export async function pushSettings('))
    assert.ok(fb.indexOf("patch(cfg, 'settings', 'id=eq.1', row)") >= 0 && fb.indexOf("patch(cfg, 'settings'") < fb.indexOf("upsert(cfg, 'settings'"), 'pushSettings 가 PATCH 먼저가 아니다(Z-8)')
    assert.equal(arCount(au2Cli, /pushSettings\(cfg, plan\.push\.settings, schemaVersion\)/g), 1, 'sync-state 가 pushSettings 로 settings 를 쓰지 않는다')
    assert.equal(arCount(au2Cli, /patch\(|'settings', \[/g), 0, 'sync-state 가 settings 를 직접 쓴다 — pushSettings 사본이다')
  })

  check('G-AU2 ⓒ R2-2 unsyncable — 세탁되는 로컬(position_size_pct "12" · stop_loss_pct null · core_pct 2.5 · [] 배열)은 쓰지 않는다 (AU-1 리뷰 권고 2)', () => {
    const cases = [
      ['position_size_pct "12"', L0, { ...S0, [SK]: { ...S0[SK], position_size_pct: String(S0[SK].position_size_pct) } }],
      ['stop_loss_pct null(??0 세탁)', L0, { ...S0, [SK]: { ...S0[SK], stop_loss_pct: null } }],
      ['active 부재(지어낸 true)', L0, { ...S0, [SK]: Object.fromEntries(Object.entries(S0[SK]).filter(([k]) => k !== 'active')) }],
      ['core_pct 2.5(0 세탁)', { ...L0, core_pct: 2.5 }, S0],
      ['exposure "150"(컬럼 생략)', { ...L0, uptrend_exposure_pct: '150' }, S0],
      // ★ Z-3 — [] 는 사용자 선택 상태다. 원격(nonempty CHECK)이 표현 못 하니 동기화 불가일 뿐, 채우지 않는다.
      ['[] 배열', { ...L0, sideways_strategy_keys: [] }, S0],
    ]
    for (const [label, ls, ss] of cases) {
      // 원격을 "로컬 투영과 같음" 으로 둔다 — 세탁 뒤의 '같음' 이 agree/push 로 새지 않는지가 요점이다.
      const p = plan(ls, ss, remoteOf(ls, ss), B0)
      assert.equal(p.status, 'unsyncable', `${label}: 상태가 ${p.status} — 세탁 뒤 '같음' 이 쓰기로 샌다`)
      assert.deepEqual([p.next, p.push], [{ settings: null, strategies: null }, { settings: null, strategies: [] }], `${label}: 쓰기 계획이 있다`)
      assert.equal(au2D.configPushBlocked(p) !== null, true, `${label}: 데몬 게이트가 막지 않는다`)
    }
  })

  await check('G-AU2 ⓒ-2 unsyncable spawn — exit 2 · 로컬·원격·기준 무변경', async () => {
    const bad = { ...S0, [SK]: { ...S0[SK], position_size_pct: String(S0[SK].position_size_pct) } }
    const r = await au2Run({ local: L0, strategies: bad, remote: remoteOf(Lrev, S0), base: B0 })
    assert.equal(r.code, 2, `exit ${r.code}\n${r.out}`)
    unchanged(r, 'unsyncable')
    assert.match(r.stdout, /동기화 불가/, 'stdout 에 동기화 불가 사유가 없다')
  })

  check('G-AU2 ⓓ R2-4 부재 4분기 + S6 원격 행은 로컬에 쓰지 않는다', () => {
    const [a, b] = ['a', 'b'].map((c) => c.repeat(64))
    assert.equal(au2D.strategyKeyAction(a, null, null), 'push', '원격 부재(기준 없음)가 push 가 아니다')
    assert.equal(au2D.strategyKeyAction(a, null, b), 'push', '원격 부재(기준 있음)가 push 가 아니다 — 원격은 행을 지우지 않는다')
    assert.equal(au2D.strategyKeyAction(null, a, b), 'deleted-local', '로컬 부재 + 기준 있음이 deleted-local 이 아니다')
    assert.equal(au2D.strategyKeyAction(null, a, null), 'remote-only', '로컬 부재 + 기준 없음이 remote-only 가 아니다')
    assert.equal(au2D.strategyKeyAction(a, b, b), 'push')
    assert.equal(au2D.strategyKeyAction(a, b, a), 'pull')
    assert.equal(au2D.strategyKeyAction(a, b, null), 'conflict')
    // 원격에만 있는 사용자 전략 — 참조되지 않으면 받지 않고, pull 된 settings 가 참조하면 받는다.
    const userRow = { ...au2Map.strategyRows({ [SK]: S0[SK] })[0], strategy_key: 'user-x', display_name: '사용자' }
    const pIgn = plan(L0, S0, { ...R0, strategies: [...R0.strategies, userRow] }, B0)
    assert.equal(pIgn.items.find((i) => i.key === 'user-x')?.action, 'remote-only')
    assert.equal(pIgn.next.strategies, null, '참조되지 않는 원격 전략을 받았다')
    const Lx = { ...L0, sideways_strategy_keys: [...L0.sideways_strategy_keys, 'user-x'] }
    const pRef = plan(L0, S0, { settings: au2Map.settingsRow(Lx, SV, { ...S0, 'user-x': { ...S0[SK], strategy_key: 'user-x', display_name: '사용자' } }), strategies: [...R0.strategies, userRow] }, B0)
    assert.equal(pRef.status, 'ok', `참조 pull 이 막혔다: ${[...pRef.unsyncable, ...pRef.conflicts].join(' · ')}`)
    assert.equal(pRef.items.find((i) => i.key === 'user-x')?.action, 'pull')
    assert.equal(pRef.next.strategies?.['user-x']?.strategy_key, 'user-x', '참조된 원격 전략을 받지 않았다 — 닫힘이 깨진다')
    // 로컬에서 지운 키(기준 있음) → 원격이 남아 있어도 되살리지 않는다.
    const { [SK]: _gone, ...Sdel } = S0
    const Ldel = { ...L0 }
    for (const p of ['uptrend', 'sideways', 'correction']) Ldel[`${p}_strategy_keys`] = L0[`${p}_strategy_keys`].filter((k) => k !== SK)
    Ldel.uptrend_strategy_key = Ldel.uptrend_strategy_keys[0]
    const pDel = plan(Ldel, Sdel, R0, B0)
    assert.equal(pDel.items.find((i) => i.key === SK)?.action, 'deleted-local', '이 PC 가 지운 키를 deleted-local 로 읽지 않는다')
    assert.equal(pDel.next.strategies, null, '이 PC 가 지운 전략을 되살렸다')
    // S6 — 원격 settings 가 지운 출하 키를 가리켜도 로컬에 쓰지 않는다(규칙 11) → 닫힘 위반으로 묶음 무변경.
    const s6 = SEED_RETIRED_KEYS[0]
    const s6Row = { ...au2Map.strategyRows({ [SK]: S0[SK] })[0], strategy_key: s6 }
    const Ls6 = { ...L0, uptrend_strategy_keys: [...L0.uptrend_strategy_keys, s6] }
    const pS6 = plan(L0, S0, { settings: { ...R0.settings, uptrend_strategy_keys: Ls6.uptrend_strategy_keys }, strategies: [...R0.strategies, s6Row] }, B0)
    assert.equal(pS6.items.find((i) => i.key === s6)?.action, 'ignored-removed', `S6 키 ${s6} 가 pull 된다 — 규칙 11 역행`)
    assert.notEqual(pS6.status, 'ok', 'S6 키를 가리키는 settings 가 닫힘 검사를 통과했다')
    // 닫힘(R2-5)은 왕복 검사에 가려 exit code 로는 안 보인다 — 사유로 직접 잰다(역주입 closure-off).
    assert.ok(pS6.conflicts.some((c) => /닫힘 위반/.test(c) && c.includes(s6)), `닫힘 위반 사유가 없다: ${[...pS6.unsyncable, ...pS6.conflicts].join(' · ')}`)
    assert.deepEqual(au2D.closureMissing({ ...L0, uptrend_strategy_keys: [SK, 'zzz'] }, S0), ['zzz'])
    assert.deepEqual(au2D.closureMissing(L0, S0), [])
    assert.equal(pS6.next.strategies, null)
  })

  await check('G-AU2 ⓔ R2-5 닫힘 위반(S6 참조) spawn — exit 2 · 두 파일 원문 그대로 · 원격 쓰기 0', async () => {
    const s6 = SEED_RETIRED_KEYS[0]
    const s6Row = { ...au2Map.strategyRows({ [SK]: S0[SK] })[0], strategy_key: s6 }
    const remote = { settings: { ...R0.settings, uptrend_strategy_keys: [...L0.uptrend_strategy_keys, s6] }, strategies: [...R0.strategies, s6Row] }
    const r = await au2Run({ local: L0, strategies: S0, remote, base: B0 })
    assert.equal(r.code, 2, `exit ${r.code}\n${r.out}`)
    unchanged(r, '닫힘 위반')
    assert.ok(!r.after.t.includes(s6), `strategies.json 에 ${s6} 가 기록됐다`)
  })

  check('G-AU2 ⓕ R2-6 쓰기 순서 3분기 + 단일 파일', () => {
    const w = au2D.writeOrder
    assert.equal(w({ settingsChanged: true, strategiesChanged: true, stratFirstClosed: true, settingsFirstClosed: true }), 'strategies-first')
    assert.equal(w({ settingsChanged: true, strategiesChanged: true, stratFirstClosed: false, settingsFirstClosed: true }), 'settings-first')
    assert.equal(w({ settingsChanged: true, strategiesChanged: true, stratFirstClosed: false, settingsFirstClosed: false }), null, '중간이 닫히지 않는데 순서를 골랐다')
    assert.equal(w({ settingsChanged: true, strategiesChanged: false, stratFirstClosed: false, settingsFirstClosed: false }), 'settings')
    assert.equal(w({ settingsChanged: false, strategiesChanged: false }), 'none')
  })

  await check('G-AU2 ⓖ R0-4 CAS — 계획 뒤 settings.json 변경 주입 → exit 1 · 주입된 원문 그대로 · 기준 불변 · 원격 쓰기 0', async () => {
    const gui = JSON.stringify({ updatedAt: 'GUI', settings: { ...L0, uptrend_max_positions: 7 } }, null, 2)
    const r = await au2Run({ local: L0, strategies: S0, remote: remoteOf(Lrev, S0), base: B0, onRegime: (sp) => writeFileSync(sp, gui) })
    assert.equal(r.code, 1, `exit ${r.code}\n${r.out}`)
    assert.equal(r.after.s, gui, 'CAS 불일치인데 settings.json 을 덮었다 — GUI 편집이 사라진다')
    assert.equal(r.after.t, r.before.t)
    assert.equal(r.after.b, r.before.b, 'CAS 실패인데 기준을 갱신했다')
    assert.equal(r.writes.length, 0)
    assert.match(r.stdout, /CAS/)
  })

  await check('G-AU2 ⓗ 기준은 커밋 뒤에만 — 원격 쓰기 실패(5xx·4xx) 주입 → exit 1 · sync-base.json 불변', async () => {
    for (const status of [500, 400]) {
      const r = await au2Run({ local: L1, strategies: S0, remote: R0, base: B0, patchStatus: status })
      assert.equal(r.code, 1, `PATCH ${status}: exit ${r.code}\n${r.out}`)
      assert.equal(r.after.b, r.before.b, `PATCH ${status}: 원격 쓰기가 실패했는데 기준을 갱신했다 — 다음 실행이 원격 옛 값을 pull 한다`)
      assert.equal(r.writes.filter((q) => q.method === 'PATCH').length, 1)
    }
    const src = au2Cli.slice(au2Cli.indexOf('// ── COMMIT ──'))
    const iRemote = src.indexOf('pushSettings(cfg')
    const iBase = src.indexOf('writeJSON(statePath(SYNC_BASE_FILE)')
    const iLocal = src.indexOf('writeJSON(path, next)')
    assert.ok(iLocal > 0 && iRemote > iLocal && iBase > iRemote, `쓰기 순서가 로컬 → 원격 → 기준이 아니다 (${iLocal}/${iRemote}/${iBase})`)
  })

  check('G-AU2 ⓘ R2-7 데몬 게이트 배선 — initMirror 가 원격 판독 뒤 schedule · 두 mark 가 허용 플래그를 먼저 본다 · 채택 방향 null', () => {
    const init = au2Idx.slice(au2Idx.indexOf('export async function initMirror'), au2Idx.indexOf('export async function stopMirror'))
    const iGate = init.indexOf('state.configPushAllowed = await configPushGate(cfg)')
    const iSchema = init.indexOf('state.schemaVersion = r.version')
    const iSched = init.indexOf('schedule()')
    assert.ok(iGate > iSchema && iSched > iGate, `게이트가 스키마 확인 뒤 · 드레인 시작 전에 있지 않다 (${iSchema}/${iGate}/${iSched})`)
    for (const [fn, proj] of [['markStrategies', 'strategyRows('], ['markSettings', 'settingsRow(']]) {
      const body = au2Idx.slice(au2Idx.indexOf(`export function ${fn}(`))
      const iFlag = body.indexOf('if (!state.configPushAllowed) return')
      assert.ok(iFlag > 0 && iFlag < body.indexOf(proj), `${fn} 가 허용 플래그를 슬롯 적재 전에 보지 않는다`)
    }
    const gate = au2Idx.slice(au2Idx.indexOf('async function configPushGate'), au2Idx.indexOf('/** 정상 종료 경로 전용.'))
    assert.ok(/select\(cfg, 'settings'/.test(gate) && /select\(cfg, 'strategies'/.test(gate), '게이트가 원격 settings·strategies 를 읽지 않는다')
    assert.ok(gate.includes('planConfig(') && gate.includes('configPushBlocked(plan)'), '게이트가 sync-state 와 같은 계획 함수를 쓰지 않는다')
    assert.ok(/adopt: null/.test(gate), '데몬 게이트가 채택 방향을 정한다(R2-9)')
    assert.ok(/catch \(e\) \{\n\s*reason = /.test(gate) && /return false\n\}/.test(gate), '판독 실패가 push 거부로 접히지 않는다')
    assert.match(au2Idx, /configPushAllowed: false,/, '허용 플래그 기본값이 false 가 아니다')
    // 결정 표: pull·conflict·unsyncable 은 막고 push·agree 는 연다.
    assert.equal(au2D.configPushBlocked(plan(L1, S0, R0, B0)), null, 'push 결정을 막았다')
    assert.equal(au2D.configPushBlocked(plan(L0, S0, R0, B0)), null, 'agree 를 막았다')
    assert.match(au2D.configPushBlocked(plan(L0, S0, remoteOf(Lrev, S0), B0)) ?? '', /pull/, 'pull 결정에서 push 한다 — 원격의 최신을 로컬 옛 값으로 덮는다')
    assert.match(au2D.configPushBlocked(plan(L1, S0, R0, null)) ?? '', /conflict/, '첫 대면에서 push 한다 — 출하 기본이 원격을 덮는다')
  })

  await check('G-AU2 ⓙ 알림 0건 조건 — 무변경은 syncMessage null · alert 인자는 전부 syncMessage · agree spawn 은 exit 0 · 기준 생성 · 쓰기 0', async () => {
    assert.equal(au2D.syncMessage({}), null, '무변경인데 알림 본문이 있다')
    assert.equal(au2D.syncMessage({ pulls: 0, pushes: 0, blocked: 0, lines: ['x'] }), null, '변경 0 인데 줄만으로 알림이 나간다')
    assert.match(au2D.syncMessage({ pulls: 2, pushes: 1 }) ?? '', /^🔄 상태 동기화 — 원격→로컬 2 · 로컬→원격 1 · 충돌 0$/)
    assert.match(au2D.syncMessage({ failure: 'x' }) ?? '', /실패/)
    assert.equal(arCount(au2Cli, /await alert\(/g), arCount(au2Cli, /await alert\(syncMessage\(/g), 'alert 에 syncMessage 를 거치지 않은 본문이 있다 — 무변경 0건 규칙 우회')
    assert.equal(arCount(au2Cli, /parse_mode/g), 0)
    const r = await au2Run({ local: L0, strategies: S0, remote: R0, base: null })
    assert.equal(r.code, 0, `exit ${r.code}\n${r.out}`)
    assert.match(r.stdout, /SYNC_DONE — 원격→로컬 0 · 로컬→원격 0/)
    assert.equal(r.writes.length, 0, 'agree 인데 원격 쓰기')
    assert.deepEqual(JSON.parse(r.after.b), hashesOf(L0, S0), '첫 agree 가 기준을 만들지 않았다(§7 ②)')
    assert.equal(r.after.s, r.before.s)
  })

  await check('G-AU2 pull — 기준=로컬 · 원격 배열 순서 변경 → settings.json 해당 키만 교체 · 원격 쓰기 0 · 기준 갱신 · 필드 전→후 보고', async () => {
    const r = await au2Run({ local: L0, strategies: S0, remote: remoteOf(Lrev, S0), base: B0 })
    assert.equal(r.code, 0, `exit ${r.code}\n${r.out}`)
    const f = JSON.parse(r.after.s)
    assert.deepEqual(f.settings.sideways_strategy_keys, Lrev.sideways_strategy_keys, '배열 순서가 받아지지 않았다 — 순서가 우선순위다')
    assert.deepEqual({ ...f.settings, sideways_strategy_keys: null }, { ...L0, sideways_strategy_keys: null }, '다른 키가 바뀌었다')
    assert.equal(r.after.t, r.before.t, 'strategies.json 이 바뀌었다')
    assert.equal(r.writes.length, 0, 'pull 인데 원격 쓰기가 나갔다')
    assert.equal(JSON.parse(r.after.b).settings, hashesOf(Lrev, S0).settings, '기준이 새 값으로 갱신되지 않았다')
    assert.match(r.stdout, /settings\.sideways_strategy_keys: .* → .* \(원격→로컬\)/, '필드 단위 전→후가 없다(§4-5)')
  })

  await check('G-AU2 push — 로컬 편집(settings·전략) → strategies upsert 가 settings PATCH 보다 먼저 · 기준 갱신 · 로컬 무변경', async () => {
    const r = await au2Run({ local: L1, strategies: S1, remote: R0, base: B0 })
    assert.equal(r.code, 0, `exit ${r.code}\n${r.out}`)
    const kinds = r.writes.map((q) => `${q.method} ${q.url.split('?')[0]}`)
    assert.deepEqual(kinds, ['POST /rest/v1/strategies', 'PATCH /rest/v1/settings'], `원격 쓰기 순서·종류: ${kinds.join(', ')}`)
    assert.equal(r.writes[1].url, '/rest/v1/settings?id=eq.1', 'settings 가 PATCH id=eq.1 이 아니다(Z-8)')
    assert.equal(JSON.parse(r.writes[1].body).uptrend_max_positions, L1.uptrend_max_positions)
    assert.deepEqual(JSON.parse(r.writes[0].body).map((x) => x.strategy_key), [SK], '바뀐 전략 1개만 올려야 한다')
    assert.equal(r.after.s, r.before.s)
    assert.equal(r.after.t, r.before.t)
    assert.deepEqual(JSON.parse(r.after.b), hashesOf(L1, S1))
  })

  await check('G-AU2 R2-9 첫 대면 — 기준 없음 ∧ 로컬≠원격 → 첫 줄이 채택 질문 · exit 2 · 무변경 · 기준 미생성 (기본 채택 없음)', async () => {
    const r = await au2Run({ local: L1, strategies: S0, remote: R0, base: null })
    assert.equal(r.code, 2, `exit ${r.code}\n${r.out}`)
    assert.ok(r.stdout.split('\n')[0].startsWith('첫 대면 — 어느 쪽을 기준으로 삼을지 정하세요: `--sync --adopt local`(이 PC) 또는 `--sync --adopt remote`(원격)'), `첫 줄: ${r.stdout.split('\n')[0]}`)
    unchanged(r, '첫 대면')
    assert.match(r.stdout, /uptrend_max_positions: 로컬 \d+ · 원격 \d+/, '필드 단위 차이 보고가 없다')
    // 손상 기준 파일 = 기준 부재(⛔ 빈 객체로 접지 마라) → 같은 결론.
    const c = await au2Run({ local: L1, strategies: S0, remote: R0, baseRaw: '{not json' })
    assert.equal(c.code, 2, `손상 기준: exit ${c.code}\n${c.out}`)
    assert.match(c.stdout, /기준 파일 손상/)
    assert.equal(c.writes.length, 0)
    assert.equal(c.after.s, c.before.s)
  })

  await check('G-AU2 R2-8 --adopt remote|local — 사람이 고른 방향만 · 부재 규칙은 그대로 · 인자 없는 --adopt 는 거부', async () => {
    const rr = await au2Run({ local: L1, strategies: S0, remote: R0, base: null, args: ['--sync', '--adopt', 'remote'] })
    assert.equal(rr.code, 0, `adopt remote: exit ${rr.code}\n${rr.out}`)
    assert.equal(JSON.parse(rr.after.s).settings.uptrend_max_positions, L0.uptrend_max_positions, 'adopt remote 가 원격 값을 받지 않았다')
    assert.equal(rr.writes.length, 0)
    const rl = await au2Run({ local: L1, strategies: S0, remote: R0, base: null, args: ['--sync', '--adopt', 'local'] })
    assert.equal(rl.code, 0, `adopt local: exit ${rl.code}\n${rl.out}`)
    assert.equal(rl.after.s, rl.before.s)
    assert.deepEqual(rl.writes.map((q) => q.method), ['PATCH'])
    const bad = await au2Run({ local: L1, strategies: S0, remote: R0, base: null, args: ['--adopt'] })
    assert.equal(bad.code, 1, '방향 없는 --adopt 가 받아들여졌다 — 기본 채택 방향이 생긴다')
    assert.equal(bad.writes.length + bad.stdout.length, 0)
    for (const a of [['--adopt', 'remote'], ['--sync', '--adopt'], ['--sync', '--adopt', 'both'], ['--check', '--sync']]) {
      const x = await au2Run({ local: L1, strategies: S0, remote: R0, base: null, args: a })
      assert.equal(x.code, 1, `${a.join(' ')} 가 받아들여졌다 — --adopt 는 --sync 뒤의 방향 하나만`)
      unchanged(x, a.join(' '))
    }
  })

  await check('G-AU2 인자 없는 실행 = 사용 오류 — pull 이 걸리는 상태에서도 exit 1 · 사용법 안내 · 요청 0 · 파일·기준 무변경 (AU-2 리뷰 bug:)', async () => {
    const r = await au2Run({ local: L0, strategies: S0, remote: remoteOf(Lrev, S0), base: B0, args: [] })
    assert.equal(r.code, 1, `인자 없는 실행이 exit ${r.code} — 쓰기(또는 조용한 --check)로 해석됐다\n${r.out}`)
    unchanged(r, '인자 없음')
    assert.match(r.stderr, /--check[\s\S]*--sync/, '사용법 안내가 없다')
    assert.equal(r.stdout, '', '인자 없는 실행이 보고를 냈다 — --check 로 조용히 접혔다')
  })

  await check('G-AU2 --check — pull 이 걸리는 상태에서도 쓰기·기준·알림 0 · exit 2 (G-AU1 ⓐ 행동 측정)', async () => {
    const r = await au2Run({ local: L0, strategies: S0, remote: remoteOf(Lrev, S0), base: B0, args: ['--check'] })
    assert.equal(r.code, 2, `exit ${r.code}\n${r.out}`)
    unchanged(r, '--check')
    assert.match(r.stdout, /SYNC_CHECK_DONE/)
    assert.ok(!r.out.includes('k'.repeat(40)), '출력에 service_role 키가 실렸다')
  })

  check('G-AU2 R0-2 ③ 원격 하트비트 판독 불가 = 살아 있음 (fail-closed · AU-1 리뷰 권고 3)', () => {
    const now = Date.parse('2026-09-25T00:30:00Z')
    const W = 10 * 60 * 1000
    assert.equal(au2D.remoteDaemonLive({ running: true, last_seen_at: 'garbage' }, now, W), true, '판독 불가 시각이 "죽음" 으로 읽힌다 — 다른 PC 데몬이 움직이는 중에 쓴다')
    assert.equal(au2D.remoteDaemonLive({ running: true, last_seen_at: null }, now, W), true, 'null 시각이 "죽음" 으로 읽힌다')
    assert.equal(au2D.remoteDaemonLive({ running: true, last_seen_at: '2026-09-25T00:25:00Z' }, now, W), true)
    assert.equal(au2D.remoteDaemonLive({ running: true, last_seen_at: '2026-09-25T00:10:00Z' }, now, W), false)
    assert.equal(au2D.remoteDaemonLive({ running: false, last_seen_at: '2026-09-25T00:29:00Z' }, now, W), false)
    assert.equal(au2D.remoteDaemonLive(undefined, now, W), false)
    assert.ok(au2Decide.includes('return !(Date.parse(hb.last_seen_at) <= nowMs - windowMs)'), 'remoteDaemonLive 의 fail-closed 형태(!(… <= …))가 바뀌었다')
    assert.equal(arCount(au2Cli, /remoteDaemonLive\(hb, Date\.now\(\), REMOTE_LIVE_WINDOW_MS\)/g), 1, 'sync-state 가 생존 판정을 decide.mjs 에 맡기지 않는다')
    assert.equal(arCount(au2Cli, /Date\.parse|last_seen_at\s*[<>]/g), 0, 'sync-state 에 생존 판정 사본이 있다')
  })

  await check('G-AU4 ⓕ sync-last.json 값 — unchanged·synced·conflict(첫 대면 · 필드 차이 · adoptable)·failed·remote-live · --check 는 안 쓴다 · 쓰기 실패가 exit code·결과를 바꾸지 않는다 · 키 0', async () => {
    const today = kstParts(new Date()).isoDate
    const shape = (r, label) => {
      const l = r.last
      assert.ok(l, `${label}: sync-last.json 이 없다\n${r.out}`)
      assert.equal(l.date, today, `${label}: date 가 오늘(KST)이 아니다: ${l.date}`)
      assert.ok(!Number.isNaN(Date.parse(l.at)), `${label}: at 이 시각이 아니다: ${l.at}`)
      assert.equal(typeof l.summary, 'string', `${label}: summary 가 문자열이 아니다`)
      assert.ok(Array.isArray(l.conflicts) && l.conflicts.every((x) => typeof x === 'string'), `${label}: conflicts 가 문자열 배열이 아니다`)
      assert.equal(typeof l.adoptable, 'boolean', `${label}: adoptable 이 boolean 이 아니다`)
      assert.ok(!r.lastRaw.includes('k'.repeat(40)), `${label}: sync-last.json 에 service_role 키가 실렸다`)
      return l
    }
    const a = await au2Run({ local: L0, strategies: S0, remote: R0, base: B0 })
    assert.equal(a.code, 0, `agree exit ${a.code}\n${a.out}`)
    let l = shape(a, 'agree')
    assert.equal(l.result, 'unchanged')
    assert.deepEqual([l.conflicts, l.adoptable], [[], false])

    const p = await au2Run({ local: L0, strategies: S0, remote: remoteOf(Lrev, S0), base: B0 })
    assert.equal(p.code, 0, `pull exit ${p.code}\n${p.out}`)
    assert.equal(shape(p, 'pull').result, 'synced', '변경이 있었는데 synced 가 아니다')

    // 첫 대면 — 버튼을 누르기 전에 보일 내용(R4-5): 채택 질문 + 필드 단위 차이 + exposure 경고(R2-9).
    const f = await au2Run({ local: L1, strategies: S0, remote: R0, base: null })
    assert.equal(f.code, 2, `첫 대면 exit ${f.code}\n${f.out}`)
    l = shape(f, '첫 대면')
    assert.equal(l.result, 'conflict')
    assert.ok(l.conflicts[0]?.startsWith('첫 대면 — 어느 쪽을 기준으로 삼을지 정하세요'), `conflicts 첫 줄이 채택 질문이 아니다: ${l.conflicts[0]}`)
    assert.ok(l.conflicts.some((x) => /uptrend_max_positions: 로컬 \d+ · 원격 \d+/.test(x)), `필드 단위 차이가 conflicts 에 없다:\n${l.conflicts.join('\n')}`)
    assert.ok(l.conflicts.some((x) => /exposure_pct/.test(x)), 'exposure 신뢰 불가 경고가 conflicts 에 없다(R2-9)')
    assert.equal(l.adoptable, true, '설정 충돌인데 adoptable 이 false 다 — 버튼이 안 보인다')

    const x = await au2Run({ local: L1, strategies: S1, remote: R0, base: B0, patchStatus: 500 })
    assert.equal(x.code, 1, `원격 쓰기 실패 exit ${x.code}\n${x.out}`)
    l = shape(x, '실패')
    assert.equal(l.result, 'failed')
    assert.ok(l.summary.length > 0, '실패인데 summary 가 비었다')
    assert.equal(l.adoptable, false)

    const rl = await au2Run({ local: L0, strategies: S0, remote: R0, base: B0, hb: [{ running: true, last_seen_at: new Date().toISOString() }] })
    assert.equal(rl.code, 0, `원격 데몬 생존 exit ${rl.code}\n${rl.out}`)
    assert.match(rl.stdout, /SYNC_REMOTE_DAEMON_LIVE/)
    assert.equal(shape(rl, '원격 생존').result, 'remote-live')

    const c = await au2Run({ local: L0, strategies: S0, remote: remoteOf(Lrev, S0), base: B0, args: ['--check'] })
    assert.equal(c.code, 2, `--check exit ${c.code}\n${c.out}`)
    assert.equal(c.lastRaw, null, '--check 가 sync-last.json 을 썼다(R1-3 파일 0개)')

    // 쓰기 실패 — 동기화 결과(파일·exit code)는 그대로다.
    const w = await au2Run({ local: L0, strategies: S0, remote: remoteOf(Lrev, S0), base: B0, lastDir: true })
    assert.equal(w.code, 0, `sync-last.json 쓰기 실패가 exit code 를 바꿨다: ${w.code}\n${w.out}`)
    assert.match(w.stdout, /SYNC_DONE/)
    assert.match(w.stderr, /sync-last\.json 기록 실패/, '쓰기 실패가 로그에 남지 않았다')
    assert.deepEqual(JSON.parse(w.after.s).settings.sideways_strategy_keys, Lrev.sideways_strategy_keys, '쓰기 실패가 pull 을 막았다')
    const w2 = await au2Run({ local: L1, strategies: S0, remote: R0, base: null, lastDir: true })
    assert.equal(w2.code, 2, `첫 대면 + 쓰기 실패 exit ${w2.code}`)
  })

  await check('G-AU4 ⓙ-2 시간 예산 값 — 예산 0 주입 → pull·push 가 걸린 상태에서도 쓰기 0(로컬·원격·기준) · exit 1 · sync-last failed(사유 예산) · 늘리는 주입은 무시', async () => {
    for (const [label, opt] of [['pull', { local: L0, strategies: S0, remote: remoteOf(Lrev, S0), base: B0 }], ['push', { local: L1, strategies: S1, remote: R0, base: B0 }]]) {
      const r = await au2Run({ ...opt, env: { SYNC_COMMIT_BUDGET_MS: '0' } })
      assert.equal(r.code, 1, `${label}: 예산 초과가 exit ${r.code}\n${r.out}`)
      unchanged(r, `${label} 예산 초과`)
      assert.equal(r.last?.result, 'failed', `${label}: sync-last 가 failed 가 아니다: ${r.lastRaw}`)
      assert.match(r.last.summary, /시간 예산 초과/, `${label}: 사유가 예산이 아니다: ${r.last.summary}`)
    }
    // 늘리는 방향(기본값 초과)은 무시된다 — 정상 pull 이 그대로 돈다(예산 0 과 대조군).
    const big = await au2Run({ local: L0, strategies: S0, remote: remoteOf(Lrev, S0), base: B0, env: { SYNC_COMMIT_BUDGET_MS: '999999999' } })
    assert.equal(big.code, 0, `대조군 exit ${big.code}\n${big.out}`)
    assert.equal(big.last?.result, 'synced')
  })

  await new Promise((r) => au2Server.close(r))
}

// ---------------------------------------------------------------------------
// 후보 AU-3 — 포지션·국면 양방향 (G-AU3 ★ 손절 하향 0 · 날조 0 · 부분 적용 0)
//
// ⚠️ 실제 Supabase·KIS·텔레그램 0건 — 루프백 스텁 하나가 PostgREST 와 KIS(토큰·잔고)를 함께 흉내낸다.
//    KIS 토큰 캐시(`auth.mjs` 의 tmpdir)는 TEMP/TMP 를 임시 루트로 돌려 격리한다(G-BE2 규약).
// ⚠️ 판정은 exit code · 파일 원문 · 스텁이 실제로 받은 요청으로만 잰다.
// ---------------------------------------------------------------------------
console.log('\n후보 AU-3 — 포지션·국면 양방향 (G-AU3)')
{
  const lf = (p) => readFileSync(join(REPO_ROOT_PATH, ...p), 'utf8').replace(/\r\n/g, '\n')
  const au3Cli = lf(['scripts', 'sync-state.mjs'])
  const au3Map = await import('../engine/mirror/map.mjs')
  const au3D = await import('../engine/sync/decide.mjs')
  const au3Base = await import('../engine/sync/base.mjs')
  const SV = 22
  const clone = (v) => structuredClone(v)
  const SK = 'turtle-20d-breakout'
  // §1 #4 의 손실 필드를 **전부** 담은 로컬 포지션(stopLoss.pct·rolledOver·takeProfit[].filled·sellPctOfPosition·
  // eodExit·factorRank·lastPriceAt·strategyTag · pendingOrder 는 ⓙ 에서 따로).
  const P = (o = {}) => ({
    ticker: '005930',
    name: '삼성전자',
    market: 'KOSPI',
    capitalBucket: 'satellite',
    factorRank: null,
    qty: 10,
    avgPrice: 70000,
    entryDate: '2026-09-20',
    holdingDays: 3,
    strategyTag: 'UPTREND · 20일선 +2.1%',
    strategy_key: SK,
    rationale: '돌파',
    stopLoss: { price: 66000, pct: -4, rolledOver: true },
    takeProfit: [{ price: 75000, sellPctOfPosition: 50, filled: false }, { price: 80000, sellPctOfPosition: 50, filled: false }],
    trailingStop: null,
    lastPrice: 71000,
    lastPriceAt: '2026-09-29T06:30:00.000Z',
    eodExit: { type: 'NEXT_OPEN', reason: 'MAX_HOLDING_DAYS' },
    ...o,
  })
  const withStop = (d, price) => ({ ...d, stopLoss: price === null ? null : { ...(d.stopLoss ?? {}), price } })
  const rowOf = (d, sv = SV) => au3Map.positionRow(d, false, '2026-09-29T00:00:00.000Z', sv)
  // KIS 잔고 행 — 평단 기본값은 P() 의 avgPrice(70000)와 같다(원격 문서 평단 대조 · 3차 리뷰).
  const K = (ticker, qty, lastPrice = 71000, avgPrice = 70000) => ({ ticker, qty, lastPrice, avgPrice })
  const planP = (local, remote, broker, sv = SV) =>
    au3D.planPositions({ schemaVersion: sv, local: clone(local), remote: remote.map((d) => (d && d.dry_run === false ? clone(d) : rowOf(d, sv))), broker: broker === null ? null : clone(broker) })
  const stopIn = (p, id) => {
    const d = (p.next ?? p.push ?? []).find((x) => `${x.ticker}|${x.entryDate}` === id)
    return d ? (d.stopLoss?.price ?? null) : undefined
  }

  check('G-AU3 ⓐ 손절 max 값 표 — 원격 낮음→로컬 · 원격 높음→원격 · null/값→값 · 값/null→값 · null/null→null (계획 경유)', () => {
    const m = au3D.mergeStop
    assert.equal(m(66000, 65000), 66000)
    assert.equal(m(66000, 67000), 67000)
    assert.equal(m(null, 67000), 67000, '무감시 로컬이 원격 값으로 해소되지 않는다')
    assert.equal(m(66000, null), 66000, '원격 무감시가 로컬 손절선을 지운다 — 값 → null 금지(§4-1)')
    assert.equal(m(null, null), null, '둘 다 null 인데 손절선을 지어냈다(F 조항)')
    const id = '005930|2026-09-20'
    const run = (l, r) => planP([withStop(P(), l)], [withStop(P(), r)], [K('005930', 10)])
    const low = run(66000, 65000)
    assert.equal(low.status, 'ok')
    assert.equal(stopIn(low, id), 66000, '원격이 낮은데 로컬 손절선이 내려갔다')
    assert.equal(low.next, null, '원격이 낮을 뿐인데 로컬을 바꿨다')
    const high = run(66000, 67000)
    assert.equal(high.status, 'ok')
    assert.equal(high.next?.[0]?.stopLoss?.price, 67000, '원격이 높은데 받지 않았다')
    assert.equal(high.next[0].stopLoss.pct, -4, '손절선 외 필드가 진 쪽에서 섞였다(R3-5)')
    assert.match(high.stopRaises[0] ?? '', /손절선 상향 005930\|2026-09-20: 66000 → 67000/, '손절선 상향 줄이 없다(알림 맨 앞)')
    assert.equal(run(null, 67000).next?.[0]?.stopLoss?.price, 67000)
    assert.equal(stopIn(run(66000, null), id), 66000)
    const nn = run(null, null)
    assert.equal(nn.status, 'ok')
    assert.deepEqual([nn.next, nn.push], [null, null], 'null/null 인데 값이 생겼다(무변경 = 로컬 null 유지)')
    // 손상 값은 null 로 접지 않는다 — 접으면 원격 값으로 "무감시 해소" 가 일어난다.
    assert.equal(planP([withStop(P(), 'x')], [P()], null).status, 'unsyncable', '손상 손절선이 무감시로 접혔다')
  })

  check('G-AU3 ⓑ R3-7 표 7행 + 수량 불일치 + 동일 티커 복수 entryDate → 무변경', () => {
    const A = P()
    const Bp = P({ ticker: '000660', name: 'SK하이닉스', entryDate: '2026-09-22', qty: 5, holdingDays: 1 })
    // 1 L·R·K → 선택 문서
    const r1 = planP([A], [A], [K('005930', 10)])
    assert.deepEqual([r1.status, r1.next, r1.push], ['ok', null, null], '같은 문서인데 쓰기가 생겼다')
    // 2 −·R·K → 원격 문서 추가 (본 시나리오)
    const r2 = planP([], [A], [K('005930', 10)])
    assert.equal(r2.status, 'ok')
    assert.deepEqual(r2.next, [A], '다른 PC 가 산 보유를 추가하지 않았다')
    assert.equal(r2.push, null, '원격과 같은데 push 했다')
    // 3 L·−·K → 로컬 유지 (원격 부재는 삭제 근거가 아니다) + 원격에 올린다
    const r3 = planP([A], [], [K('005930', 10)])
    assert.deepEqual([r3.status, r3.next, r3.push], ['ok', null, [A]])
    // 4 −·R·− → 추가하지 않음(원격의 낡은 행은 결과 집합 = 빈 목록으로 정리)
    const r4 = planP([], [A], [])
    assert.deepEqual([r4.status, r4.next, r4.push], ['ok', null, []], 'KIS 0 인 원격 문서를 추가했다(날조)')
    // 5 L·−·− → 제거 (양쪽 증거)
    const r5 = planP([A, Bp], [Bp], [K('000660', 5)])
    assert.equal(r5.status, 'ok')
    assert.deepEqual(r5.next, [Bp], '원격 부재 ∧ KIS 0 인 로컬 포지션을 지우지 않았다')
    // 6 L·R·− → 로컬 유지 (PHANTOM 은 기동 잔고 대조 소유)
    const r6 = planP([A], [A], [])
    assert.deepEqual([r6.status, r6.next, r6.push], ['ok', null, null], 'L·R·KIS0 에서 로컬을 지웠다')
    // 7 −·−·K → 아무것도 하지 않음 (UNTRACKED 편입 금지)
    const r7 = planP([A], [A], [K('005930', 10), K('035420', 3)])
    assert.equal(r7.status, 'ok')
    assert.equal(r7.next, null, 'UNTRACKED 를 편입했다 — 손절선을 모른다')
    assert.equal(r7.push, null)
    // 수량 불일치 → 무변경 (⛔ KIS 값으로 고쳐 쓰지 않는다)
    const q = planP([], [A], [K('005930', 7)])
    assert.equal(q.status, 'conflict', '수량 불일치가 통과했다')
    assert.deepEqual([q.next, q.push], [null, null])
    // 동일 티커 복수 entryDate → 무변경
    const dup = planP([A], [P({ entryDate: '2026-09-25', holdingDays: 0 })], [K('005930', 10)])
    assert.equal(dup.status, 'conflict', '같은 티커에 진입일 둘이 남았는데 통과했다')
    assert.match(dup.conflicts.join(' '), /진입일이 다른 포지션 2개/)
    // KIS 는 1차 계획에서 부르지 않는다 — 양쪽이 비면 KIS 도 필요 없다
    assert.equal(planP([A], [A], null).status, 'need-broker')
    assert.equal(planP([], [], null).status, 'ok', '양쪽 빈 포지션인데 KIS 를 요구한다')
  })

  await check('G-AU3 ⓒ R3-6 가격 가드 — 진 쪽 값 ≥ 현재가 → 무변경 · 원격발 문서(추가·채택) 손절 ≥ · 미체결 익절 ≤(또는 비수치) · 트레일링 발동가 ≥ 현재가 → 무변경 · 로컬 채택 문서 자신 → 통과 (2026-09-29 사용자 판정)', async () => {
    const loserHigh = planP([withStop(P({ holdingDays: 3 }), 66000)], [withStop(P({ holdingDays: 2 }), 72000)], [K('005930', 10, 71000)])
    assert.equal(loserHigh.status, 'conflict', '진 쪽(원격) 손절선이 현재가 위인데 받았다 — 즉시 시장가 청산')
    assert.deepEqual([loserHigh.next, loserHigh.push], [null, null])
    assert.equal(planP([withStop(P(), 66000)], [withStop(P({ holdingDays: 2 }), 71000)], [K('005930', 10, 71000)]).status, 'conflict', '현재가와 같은 값(≥)이 통과했다')
    // 로컬 채택 문서 자신의 손절선 ≥ 현재가 → 통과(재배치 STOP_BELOW_CLOSE 정당 상태 · 재판정하지 않는다)
    const own = planP([withStop(P({ holdingDays: 4 }), 72000)], [withStop(P({ holdingDays: 3 }), 66000)], [K('005930', 10, 71000)])
    assert.equal(own.status, 'ok', '로컬 채택 문서 자신의 손절선을 재판정했다(재배치 STOP_BELOW_CLOSE 상태)')
    assert.deepEqual(own.push?.[0]?.stopLoss?.price, 72000)
    // 원격 채택 문서(holdingDays 큼) 자신의 손절선 ≥ 현재가 → 무변경
    const rWinStop = planP([withStop(P({ holdingDays: 3 }), 66000)], [withStop(P({ holdingDays: 4 }), 72000)], [K('005930', 10, 71000)])
    assert.equal(rWinStop.status, 'conflict', '원격 채택 문서의 손절선이 현재가 위인데 받았다 — 즉시 손절 매도')
    assert.match(rWinStop.conflicts[0], /^🚫 005930\|2026-09-20: 원격 문서 손절선 72000 ≥ KIS 현재가 71000/)
    // 원격 채택 문서의 미체결 익절 ≤ 현재가 → 무변경 · 체결된 단은 재지 않는다
    const tpLow = [{ price: 70000, sellPctOfPosition: 50, filled: false }, { price: 80000, sellPctOfPosition: 50, filled: false }]
    const rWinTp = planP([P({ holdingDays: 3 })], [P({ holdingDays: 4, takeProfit: tpLow })], [K('005930', 10, 71000)])
    assert.equal(rWinTp.status, 'conflict', '원격 채택 문서의 익절가가 현재가 아래인데 받았다 — 즉시 익절 매도')
    assert.deepEqual([rWinTp.next, rWinTp.push], [null, null])
    const tpFilled = [{ ...tpLow[0], filled: true }, tpLow[1]]
    assert.equal(planP([P({ holdingDays: 3 })], [P({ holdingDays: 4, takeProfit: tpFilled })], [K('005930', 10, 71000)]).status, 'ok', '체결된 익절 단까지 재서 1차 익절 뒤 오른 종목이 매번 충돌이 된다')
    // 원격 추가 문서(로컬 없음) 손절 ≥ 현재가 · 익절 ≤ 현재가 → 무변경
    const addStop = planP([], [withStop(P(), 71000)], [K('005930', 10, 71000)])
    assert.equal(addStop.status, 'conflict', '원격 추가 문서의 손절선이 현재가 이상인데 추가했다')
    assert.deepEqual([addStop.next, addStop.push], [null, null])
    assert.equal(planP([], [P({ takeProfit: tpLow })], [K('005930', 10, 71000)]).status, 'conflict', '원격 추가 문서의 익절가가 현재가 이하인데 추가했다')
    // 현재가 판독 불가(0·NaN) → 원격발 문서는 충돌(안전 방향) · 로컬 채택 무변경 경로는 통과
    assert.equal(planP([], [P()], [K('005930', 10, 0)]).status, 'conflict')
    // 손절·익절 비교로는 안 걸리는 문서(무감시 · 익절 없음)도 현재가를 모르면 받지 않는다 — 가드 단독 측정.
    assert.equal(planP([], [withStop(P({ takeProfit: [] }), null)], [K('005930', 10, 0)]).status, 'conflict', '현재가 판독 불가인데 원격 문서를 추가했다')
    assert.equal(planP([], [withStop(P({ takeProfit: [] }), null)], [K('005930', 10, 71000)]).status, 'ok')
    assert.equal(planP([P({ holdingDays: 3 })], [P({ holdingDays: 4, name: 'x' })], [{ ticker: '005930', qty: 10, lastPrice: 0, avgPrice: 70000 }]).status, 'conflict')
    assert.equal(planP([P()], [P()], [K('005930', 10, 0)]).status, 'ok', '로컬 채택·무변경 문서를 현재가 판독 불가로 막았다')
    // 현재가 0(판독 불가) — 올라간 손절선은 무조건 막힌다(안전 방향).
    assert.equal(planP([withStop(P(), 66000)], [withStop(P({ holdingDays: 1 }), 67000)], [K('005930', 10, 0)]).status, 'conflict')
    // 트레일링 스톱 (재리뷰 bug: a) — 발동가 = 80000*(1-10/100) = 72000
    const trail = (o) => P({ trailingStop: { active: true, peakPrice: 80000, trailPct: 10, ...o } })
    assert.equal(planP([], [trail()], [K('005930', 10, 71000)]).status, 'conflict', '원격 추가 문서의 트레일링이 발동 조건인데 추가했다 — 즉시 전량 매도')
    assert.equal(planP([], [{ ...trail(), lastPrice: 72000 }], [K('005930', 10, 72000)]).status, 'conflict', '발동가와 같은 현재가(<=)가 통과했다')
    assert.equal(planP([P({ holdingDays: 3 })], [{ ...trail(), holdingDays: 4 }], [K('005930', 10, 71000)]).status, 'conflict', '원격 채택 문서의 트레일링 발동 조건이 통과했다')
    assert.equal(planP([], [{ ...trail(), lastPrice: 72500 }], [K('005930', 10, 72500)]).status, 'ok', '트레일링 발동가 미만(현재가 > 발동가)인데 막았다')
    assert.equal(planP([], [trail({ active: false, peakPrice: null })], [K('005930', 10, 71000)]).status, 'ok', '비활성 트레일링을 막았다')
    for (const bad of [{ peakPrice: null }, { peakPrice: '80000' }, { trailPct: NaN }, { trailPct: undefined }, { trailPct: 0 }]) {
      // 익절 단을 비워 다른 가드가 먼저 걸리지 않게 한다 — 파라미터 가드 단독 측정.
      const d = { ...trail(bad), takeProfit: [], lastPrice: 99000 }
      assert.equal(planP([], [d], [K('005930', 10, 99000)]).status, 'conflict', `활성 트레일링 파라미터 ${JSON.stringify(bad)} 가 통과했다`)
    }
    // 비수치 미체결 익절가 (재리뷰 bug: b) — 엔진은 문자열을 숫자로 바꿔 비교해 발동한다
    const tpStr = [{ price: '1', sellPctOfPosition: 50, filled: false }, { price: 80000, sellPctOfPosition: 50, filled: false }]
    assert.equal(planP([], [P({ takeProfit: tpStr })], [K('005930', 10, 71000)]).status, 'conflict', '익절가 문자열 "1" 이 통과했다')
    assert.equal(planP([], [P({ takeProfit: [{ ...tpStr[0], filled: true }, tpStr[1]] })], [K('005930', 10, 71000)]).status, 'ok', '체결된 단의 가격까지 잰다')
    // 값 대조 — 엔진이 매도 시그널을 내는 원격 문서는 반드시 막힌다(risk.mjs::evaluateHolding 과 한 방향 동치).
    const { evaluateHolding } = await import('../engine/risk.mjs')
    let missed = 0
    for (const peak of [70000, 75000, 80000, 90000]) {
      for (const pct of [1, 5, 10, 20]) {
        for (const price of [60000, 66500, 68000, 71000, 72000, 74000, 79000]) {
          const d = P({ lastPrice: price, takeProfit: [{ price: 99000, sellPctOfPosition: 50, filled: false }, { price: 99500, sellPctOfPosition: 50, filled: false }], trailingStop: { active: true, peakPrice: peak, trailPct: pct } })
          const sells = evaluateHolding(d, price).signal !== null
          const blocked = planP([], [d], [K('005930', 10, price)]).status === 'conflict'
          if (sells && !blocked) missed += 1
        }
      }
    }
    assert.equal(missed, 0, `엔진은 매도하는데 동기화가 받은 원격 문서 ${missed}건`)
    // 소스 대조 — 발동 산식·부등호 사본이 어긋나지 않는다(decide.mjs 는 node:crypto 외 import 금지라 값+소스로 잠근다).
    const riskSrc = lf(['engine', 'risk.mjs'])
    const decSrc = lf(['engine', 'sync', 'decide.mjs'])
    const F = 'const trigger = ts.peakPrice * (1 - ts.trailPct / 100)'
    assert.ok(riskSrc.includes(F) && decSrc.includes(F), 'risk.mjs 와 decide.mjs 의 트레일링 발동 산식이 같은 문장이 아니다')
    assert.ok(/if \(price <= trigger\)/.test(riskSrc) && /if \(lastPrice <= trigger\)/.test(decSrc), '트레일링 발동 부등호(<=)가 두 벌에서 같지 않다')
  })

  await check('G-AU3 ⓒ-2 일일 손실 입력 — 원격발 문서 avgPrice·lastPrice 를 KIS 와 대조 · 모양 검사 · 데몬 산식 값 대조(KIS 로는 안 트립 → 문서로 트립 0건) (3차 리뷰 차단 · 2026-09-29 사용자 판정)', async () => {
    // avgPrice — 위로 +0.5원 · 아래로 −1%
    const add = (o, k = K('005930', 10)) => planP([], [P(o)], [k]).status
    assert.equal(add({ avgPrice: 1e8 }), 'conflict', '원격 문서 평단 1억이 통과했다 — 일일 손실 한도가 거짓 발동한다')
    assert.equal(add({ avgPrice: 70000.4 }), 'ok', 'KIS 평단 반올림 차이(0.4원)를 막았다')
    assert.equal(add({ avgPrice: 70000.6 }), 'conflict', '평단 +0.6원(손실 과장 방향)이 통과했다')
    assert.equal(add({ avgPrice: 69400 }), 'ok', '평단 −0.86%(안전 방향 · 허용 폭 안)를 막았다')
    assert.equal(add({ avgPrice: 69000 }), 'conflict', '평단 −1.4% 가 통과했다')
    assert.equal(add({}, K('005930', 10, 71000, 0)), 'conflict', 'KIS 평단 판독 불가(0)인데 원격 문서를 받았다')
    // lastPrice — 비교하지 않고 KIS 현재가로 **대체**한다(4차 리뷰 · 2026-09-29). 결과 문서 값으로 잰다.
    const lastOf = (o, k = K('005930', 10)) => {
      const x = planP([], [P(o)], [k])
      return [x.status, x.next?.[0]?.lastPrice]
    }
    assert.deepEqual(lastOf({ lastPrice: 70500 }, K('005930', 10, 71000)), ['ok', 71000], '정상 문서(15:20 관측가 < KIS 종가)가 충돌했거나 KIS 값으로 대체되지 않았다')
    assert.deepEqual(lastOf({ lastPrice: 60000 }), ['ok', 71000], '묵은(더 낮은) 문서가 충돌했거나 대체되지 않았다')
    assert.deepEqual(lastOf({ lastPrice: 90000 }), ['ok', 71000], '묵은(더 높은) 문서가 대체되지 않았다')
    assert.deepEqual(lastOf({ lastPrice: 1 }), ['ok', 71000], '조작 lastPrice(1원)가 결과에 남았다 — 첫 보유 패스가 한도를 트립한다')
    assert.deepEqual(lastOf({ lastPrice: null }), ['ok', 71000], 'lastPrice null 문서가 대체되지 않았다')
    const rwLast = planP([P({ holdingDays: 3 })], [P({ holdingDays: 4, lastPrice: 1 })], [K('005930', 10)])
    assert.deepEqual([rwLast.status, rwLast.next?.[0]?.lastPrice], ['ok', 71000], '원격 채택 문서의 lastPrice 가 KIS 값으로 대체되지 않았다')
    assert.ok(rwLast.changes.some((c) => /lastPrice: 1 → 71000 \(KIS 현재가로 대체/.test(c)), '대체가 필드 변경 줄에 없다(stdout 전→후)')
    // 로컬 채택 문서는 건드리지 않는다(로컬 데몬이 쓴 값)
    const keep = planP([P({ holdingDays: 4, lastPrice: 60000 })], [P({ holdingDays: 3 })], [K('005930', 10)])
    assert.deepEqual([keep.status, keep.next], ['ok', null], '로컬 채택 문서의 lastPrice 를 바꿨다')
    // KIS 현재가가 유한 양수가 아니면 여전히 충돌
    assert.equal(lastOf({}, K('005930', 10, 0))[0], 'conflict')
    // 로컬 채택 문서는 대조하지 않는다(로컬 데몬이 쓴 값)
    assert.equal(planP([P({ holdingDays: 4, lastPrice: 60000 })], [P({ holdingDays: 3 })], [K('005930', 10)]).status, 'ok')
    // 모양 (권고) — 원격 문서의 금액·배열 필드
    for (const [o, label] of [[{ avgPrice: '70000' }, 'avgPrice 문자열'], [{ takeProfit: [{ price: 99000, sellPctOfPosition: 150 }] }, 'sellPctOfPosition 150'], [{ takeProfit: [{ price: 99000, sellPctOfPosition: 0 }] }, 'sellPctOfPosition 0'], [{ takeProfit: [{ price: 99000, sellPctOfPosition: '50' }] }, 'sellPctOfPosition 문자열'], [{ takeProfit: {} }, 'takeProfit 객체'], [{ takeProfit: [1] }, 'takeProfit 원소 숫자']]) {
      assert.equal(planP([], [P(o)], null).status, 'unsyncable', `원격 문서 ${label} 가 모양 검사를 통과했다`)
    }
    // 데몬 산식 사본 잠금 — daemon.mjs 는 최상위 부작용이 있어 import 할 수 없다. 문장을 대조한다.
    const dSrc = lf(['engine', 'daemon.mjs'])
    for (const line of [
      // 후보 BO R10 — 매수 pending 의 주문 수량은 미실현에서 뺀다(아래 사본도 같은 산식)
      "const q = p.pendingOrder?.side === 'buy' ? Math.max(0, p.qty - p.pendingOrder.qty) : p.qty",
      'unreal += ((p.lastPrice ?? p.avgPrice) - p.avgPrice) * q',
      'return ((realizedPnlToday + unrealizedPnlKRW(positions)) / baseEquityKRW) * 100',
      'for (const p of positionsData.positions) base += p.avgPrice * p.qty',
      'isDailyLossBreached(pnlPct, maxDailyLossPct)',
    ]) assert.ok(dSrc.includes(line), `daemon.mjs 일일 손실 산식이 바뀌었다 — 게이트 사본을 함께 고쳐라: ${line}`)
    const { isDailyLossBreached } = await import('../engine/risk.mjs')
    const pct = (positions, cash, realized) => {
      let base = cash
      for (const p of positions) base += p.avgPrice * p.qty
      let unreal = 0
      for (const p of positions) {
        const q = p.pendingOrder?.side === 'buy' ? Math.max(0, p.qty - p.pendingOrder.qty) : p.qty
        unreal += ((p.lastPrice ?? p.avgPrice) - p.avgPrice) * q
      }
      return ((realized + unreal) / base) * 100
    }
    // 값 대조 — 고정 시드. KIS 실제 값으로는 트립하지 않는 계좌에 원격 문서를 넣었을 때 트립하는 조합이
    // **대조를 통과한 것 중** 0건이어야 한다. 대조 없이 넣으면 트립하는 조합이 실제로 있어야(공허 방지).
    let seed = 0xa3_0929
    const rnd = () => {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const pick = (a) => a[Math.floor(rnd() * a.length)]
    const LIMIT = -5
    let accepted = 0
    let violations = 0
    let unguarded = 0
    for (let i = 0; i < 400; i++) {
      const qty = 1 + Math.floor(rnd() * 200)
      const avgK = Math.round((10000 + rnd() * 90000) * 100) / 100
      const lastK = Math.max(1, Math.round(avgK * (0.8 + rnd() * 0.4)))
      const cash = 1e6 + rnd() * 5e7
      const other = { ticker: '000660', qty: 5, avgPrice: 100000, lastPrice: 100000 * (0.9 + rnd() * 0.2) }
      const base0 = cash + avgK * qty + other.avgPrice * other.qty
      const realized = -base0 * (0.02 + rnd() * 0.03) // 실현 −2%~−5% — 한도 경계 근처를 많이 만든다
      const avgD = pick([avgK, avgK + 0.3, avgK + 0.6, avgK * 1.005, avgK * 0.995, avgK * 0.98, avgK * 1000, avgK * 0.001])
      const lastD = pick([lastK, lastK + 500, Math.round(lastK * 0.99), Math.round(lastK * 0.7), Math.round(lastK * 1.5), 1])
      const doc = P({ qty, avgPrice: avgD, lastPrice: lastD, stopLoss: { price: 1 }, takeProfit: [{ price: lastK * 10, filled: false }], trailingStop: null })
      const truth = { ...doc, avgPrice: avgK, lastPrice: lastK }
      const kisTrips = isDailyLossBreached(pct([truth, other], cash, realized), LIMIT)
      if (kisTrips) continue
      const docTrips = isDailyLossBreached(pct([doc, other], cash, realized), LIMIT)
      if (docTrips) unguarded += 1
      const p = planP([], [doc], [K('005930', qty, lastK, avgK)])
      if (p.status !== 'ok') continue
      accepted += 1
      // 결과 문서(대체 후)로 잰다 — 데몬이 읽는 것은 원문이 아니라 동기화가 쓴 문서다.
      if (isDailyLossBreached(pct([p.next[0], other], cash, realized), LIMIT)) violations += 1
    }
    assert.equal(violations, 0, `대조를 통과한 원격 문서가 일일 손실 한도를 거짓 트립한 조합 ${violations}건`)
    assert.ok(unguarded > 0, '대조 없이도 트립하는 조합이 없다 — 값 대조가 공허하다')
    assert.ok(accepted >= 50, `대조를 통과한 조합이 ${accepted}건뿐 — 정상 문서가 거짓 충돌을 낸다`)
  })

  check('G-AU3 eodExit 수용 알림 — 원격발 문서의 eodExit 는 통과 · 알림 맨 앞 줄 문구 (2026-09-29 사용자 판정 "예외로 수용")', () => {
    const d = P({ eodExit: { type: 'NEXT_OPEN', reason: 'UNARMED_STOPLOSS' } })
    const p = planP([], [d], [K('005930', 10)])
    assert.equal(p.status, 'ok', '원격 eodExit 문서를 막았다 — 사용자 판정은 수용이다')
    assert.deepEqual(p.notices, ['⚠️ 005930: 다음 정규장 시가(첫 REGULAR tick) 전량 청산 예정(원격 eodExit · UNARMED_STOPLOSS)'])
    const rw = planP([P({ eodExit: null, holdingDays: 3 })], [{ ...d, holdingDays: 4 }], [K('005930', 10)])
    assert.equal(rw.notices.length, 1, '원격 채택 문서의 eodExit 를 알리지 않는다')
    assert.deepEqual(planP([{ ...d, holdingDays: 4 }], [P({ eodExit: null })], [K('005930', 10)]).notices, [], '로컬 문서의 eodExit 까지 원격 예약으로 알린다')
    assert.match(au3Cli, /const stopLines = posOk \? \[\.\.\.posPlan\.notices, \.\.\.posPlan\.stopRaises\] : \[\]/, 'eodExit 알림이 알림 줄 맨 앞(손절 상향보다 앞)이 아니다')
  })

  check('G-AU3 ⓓ holdingDays 동률 → 로컬 문서 · 원격이 크면 원격 문서 전체 (⛔ updatedAt·lastPriceAt 으로 고르지 않는다)', () => {
    const l = P({ name: '로컬', lastPriceAt: '2026-01-01T00:00:00.000Z' })
    const r = P({ name: '원격', lastPriceAt: '2099-01-01T00:00:00.000Z', eodExit: null })
    const tie = planP([l], [r], [K('005930', 10)])
    assert.equal(tie.status, 'ok')
    assert.equal(tie.next, null, '동률인데 원격 문서를 택했다')
    assert.deepEqual(tie.push, [l], '동률 = 로컬 문서가 원격으로 올라가야 한다')
    const win = planP([l], [{ ...r, holdingDays: 4 }], [K('005930', 10)])
    assert.deepEqual(win.next, [{ ...r, holdingDays: 4 }], 'holdingDays 가 큰 원격 문서 전체를 택하지 않았다')
    assert.equal(win.next[0].eodExit, null, '문서 단위 선택인데 로컬 eodExit 가 섞였다')
  })

  check('G-AU3 ⓔ pendingOrder 한쪽 → 포지션 묶음 무변경 (KIS 전에 판정)', () => {
    const po = { side: 'sell', qty: 10, orderId: 'X1', status: 'submitted', price: 66000, reason: 'STOP_LOSS' }
    for (const [label, l, r] of [['로컬', P({ pendingOrder: po }), P()], ['원격', P(), P({ pendingOrder: po })]]) {
      const x = planP([l], [r], null)
      assert.equal(x.status, 'conflict', `${label} 미체결이 통과했다(R3-8)`)
      assert.deepEqual([x.next, x.push], [null, null])
    }
  })

  check('G-AU3 ⓕ doc null 원격 행 → 포지션 묶음 unsyncable · 스키마 v21 → unsyncable (⛔ 행 컬럼으로 재구성 금지)', () => {
    const legacy = { ...rowOf(P()), doc: null }
    const x = planP([P({ ticker: '000660' })], [rowOf(P({ ticker: '000660' })), legacy], null)
    assert.equal(x.status, 'unsyncable', 'doc 없는 원격 행이 있는데 동기화한다')
    assert.deepEqual([x.next, x.push], [null, null])
    const noKey = rowOf(P(), 21)
    assert.ok(!('doc' in noKey))
    assert.equal(planP([], [noKey], null, 22).status, 'unsyncable', 'doc 키가 없는 행이 통과했다')
    assert.equal(planP([P()], [], null, 21).status, 'unsyncable', 'v21 에서 포지션을 동기화한다(무손실 아님)')
    const bad = { ...rowOf(P()), doc: { ...P(), ticker: '000660' } }
    assert.equal(planP([], [bad], null).status, 'unsyncable', 'doc.ticker ≠ 행 ticker 가 통과했다')
  })

  // ── 스텁 (Supabase + KIS) ──
  let st = null
  const au3Server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      st.reqs.push({ method: req.method, url: req.url, body })
      const json = (code, obj) => {
        res.writeHead(code, { 'content-type': 'application/json' })
        res.end(obj === undefined ? '' : JSON.stringify(obj))
      }
      const u = req.url
      if (u.startsWith('/oauth2/tokenP')) return json(200, { access_token: 'au3-stub', expires_in: 86_400 })
      if (u.includes('/trading/inquire-balance')) {
        st.kisHits += 1
        if (st.balanceStatus !== 200) return json(st.balanceStatus, { rt_cd: '1', msg1: 'stub 강제 오류' })
        const output1 = st.balance.map((b) => ({ pdno: b.ticker, prdt_name: b.ticker, hldg_qty: String(b.qty), ord_psbl_qty: String(b.qty), pchs_avg_pric: String(b.avgPrice ?? 70000), prpr: String(b.lastPrice) }))
        return json(200, { rt_cd: '0', output1, output2: [{ dnca_tot_amt: '0' }] })
      }
      if (req.method === 'GET') {
        if (u.startsWith('/rest/v1/daemon_heartbeat')) return json(200, [{ running: false, last_seen_at: null }])
        if (u.startsWith('/rest/v1/schema_version')) return json(200, [{ version: st.sv }])
        if (u.startsWith('/rest/v1/settings')) return json(200, st.remote.settings ? [st.remote.settings] : [])
        if (u.startsWith('/rest/v1/strategies')) return json(200, st.remote.strategies)
        if (u.startsWith('/rest/v1/positions')) return json(200, st.remote.positions)
        if (u.startsWith('/rest/v1/regime')) return json(200, st.remote.regime ? [st.remote.regime] : [])
        return json(404, { message: `stub: 모르는 GET ${u}` })
      }
      if (req.method === 'PATCH' && u.startsWith('/rest/v1/settings')) {
        st.remote.settings = { ...st.remote.settings, ...JSON.parse(body) }
        return json(200, [st.remote.settings])
      }
      if (req.method === 'POST' && (u.startsWith('/rest/v1/strategies') || u.startsWith('/rest/v1/positions') || u.startsWith('/rest/v1/regime'))) {
        // 0022 흉내 — 미적용(v<22) 스키마에 새 컬럼을 실으면 PGRST204.
        const rows = JSON.parse(body)
        if (st.sv < 22 && rows.some((r) => 'doc' in r || 'hysteresis_base' in r)) return json(400, { code: 'PGRST204', message: 'column not found' })
        res.writeHead(201)
        return res.end()
      }
      if (req.method === 'DELETE' && u.startsWith('/rest/v1/positions')) {
        res.writeHead(204)
        return res.end()
      }
      return json(400, { message: `stub: 예상 밖 쓰기 ${req.method} ${u}` })
    })
  })
  await new Promise((r) => au3Server.listen(0, '127.0.0.1', r))
  const au3Url = `http://127.0.0.1:${au3Server.address().port}`

  const project = { settingsRow: au3Map.settingsRow, strategyRows: au3Map.strategyRows }
  const L0 = clone(SEED_SETTINGS)
  const S0 = clone(SEED_STRATEGIES)
  const B0 = { projectionVersion: au3Base.PROJECTION_VERSION, ...au3D.configHashes({ schemaVersion: SV, settings: L0, strategies: S0 }, project) }
  const R0 = { settings: au3Map.settingsRow(L0, SV, S0), strategies: au3Map.strategyRows(S0) }
  const Lrev = { ...L0, sideways_strategy_keys: [...L0.sideways_strategy_keys].reverse() }
  const REG = { asOfDate: '2026-09-28', regime: 'SIDEWAYS', confidence: 0.5, evidence: ['e'], params: { maxPositions: 3 }, hysteresisBase: 'SIDEWAYS' }

  /** 시나리오 1회 — 판정은 exit code·파일 원문·가로챈 요청으로만. */
  async function au3Run({ positions = undefined, regime = undefined, remote = {}, balance = [], balanceStatus = 200, sv = SV, settingsRemote = R0 }) {
    const root = mkdtempSync(join(tmpdir(), 'au3-'))
    mkdirSync(join(root, 'state'))
    const f = (n) => join(root, 'state', n)
    writeFileSync(f('settings.json'), JSON.stringify({ updatedAt: 'T0', settings: L0 }, null, 2))
    writeFileSync(f('strategies.json'), JSON.stringify({ updatedAt: 'T0', strategies: S0 }, null, 2))
    writeFileSync(f('sync-base.json'), JSON.stringify(B0))
    if (positions !== undefined) writeFileSync(f('positions.json'), JSON.stringify({ updatedAt: 'T0', positions }, null, 2))
    if (regime !== undefined) writeFileSync(f('regime.json'), JSON.stringify(regime, null, 2))
    const names = ['settings.json', 'strategies.json', 'sync-base.json', 'positions.json', 'regime.json']
    const snap = () => Object.fromEntries(names.map((n) => [n, existsSync(f(n)) ? readFileSync(f(n), 'utf8') : null]))
    const before = snap()
    st = {
      reqs: [],
      sv,
      kisHits: 0,
      balance,
      balanceStatus,
      remote: { settings: clone(settingsRemote.settings), strategies: clone(settingsRemote.strategies), positions: (remote.positions ?? []).map((d) => (d.dry_run === false ? clone(d) : rowOf(d, sv))), regime: remote.regime ?? null },
    }
    const child = spawn(process.execPath, [join(REPO_ROOT_PATH, 'scripts', 'sync-state.mjs'), '--sync'], {
      env: {
        ...process.env,
        STOCK_ROOT: root,
        TEMP: root,
        TMP: root,
        TMPDIR: root,
        SUPABASE_URL: au3Url,
        SUPABASE_SERVICE_ROLE_KEY: 'k'.repeat(40),
        MIRROR_TIMEOUT_MS: '5000',
        KIS_BASE_URL: au3Url, // ★ 항상 덮는다 — 빠지면 게이트가 실계좌를 친다
        KIS_APP_KEY: 'gate-stub',
        KIS_APP_SECRET: 'gate-stub',
        KIS_CANO: '50000000',
        KIS_ACNT_PRDT_CD: '01',
        TRADING_MODE: 'paper',
        TELEGRAM_BOT_TOKEN: '',
        TELEGRAM_CHAT_ID: '',
      },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    const code = await new Promise((r) => child.on('close', r))
    const after = snap()
    const lockLeft = existsSync(f('rollover.pid'))
    rmSync(root, { recursive: true, force: true })
    const writes = st.reqs.filter((q) => q.method !== 'GET' && !q.url.startsWith('/oauth2/') && !q.url.includes('/uapi/'))
    return { code, stdout, stderr, out: `${stdout}\n${stderr}`, before, after, writes, kisHits: st.kisHits, lockLeft }
  }

  await check('G-AU3 ⓖ KIS 실패 스텁 → 전 묶음 무변경 (settings pull 이 걸린 상태에서도) · exit 1 · 원격 쓰기 0', async () => {
    const r = await au3Run({
      positions: [P()],
      remote: { positions: [withStop(P({ holdingDays: 4 }), 68000)] },
      balanceStatus: 500,
      settingsRemote: { settings: au3Map.settingsRow(Lrev, SV, S0), strategies: R0.strategies },
    })
    assert.equal(r.code, 1, `exit ${r.code}\n${r.out}`)
    assert.ok(r.kisHits >= 1, 'KIS 잔고를 부르지 않았다 — 스텁 전제 무효')
    assert.deepEqual(r.after, r.before, 'KIS 실패인데 로컬 파일이 바뀌었다(settings 포함 전 묶음 무변경 · R0-3 ①)')
    assert.deepEqual(r.writes.map((q) => `${q.method} ${q.url}`), [], 'KIS 실패인데 원격 쓰기가 나갔다')
    assert.match(r.stdout, /KIS 잔고 중재 실패/)
    assert.ok(!r.out.includes('k'.repeat(40)), '출력에 service_role 키가 실렸다')
  })

  check('G-AU3 ⓗ 재배치 락 → R0-2 ② 재확인 → 포지션 writeJSON 순서 · 새 .pid 리터럴 0 · 락 획득은 daemonPid.mjs 하나', () => {
    const src = au3Cli.slice(au3Cli.indexOf('// ── COMMIT ──'))
    const iLock = src.indexOf('acquireRolloverLock()')
    const iBusy = src.indexOf('const nowBusy = busyList()')
    const iWrite = src.indexOf('writeJSON(path, next)')
    const iPosPush = src.indexOf('POSITIONS_FILE, {')
    assert.ok(iPosPush > 0 && iLock > iPosPush, '포지션 쓰기 계획 뒤에 락을 쥐지 않는다')
    assert.ok(iLock > 0 && iBusy > iLock && iWrite > iBusy, `락 < 재확인 < 쓰기 순서가 아니다 (${iLock}/${iBusy}/${iWrite})`)
    assert.match(src, /const releaseLock = positionsWrite \? acquireRolloverLock\(\) : null/, '포지션을 쓰는 실행만 락을 쥐는 형태가 아니다')
    assert.equal(arCount(au3Cli, /\.pid'/g), 1, "sync-state 에 'daemon.pid' 외의 .pid 리터럴이 있다 — 새 락 파일 금지(R3-9)")
    assert.match(au3Cli, /^import \{[^}]*\bacquireRolloverLock\b[^}]*\} from '\.\.\/engine\/daemonPid\.mjs'/m)
    // 자기 락을 자기 가동으로 읽지 않는다(재확인이 영원히 BUSY 가 되는 결함).
    assert.match(au3Cli, /\.filter\(\(\[, pid\]\) => pid > 0 && pid !== process\.pid\)/)
  })

  check('G-AU3 권고 — decide.mjs 의 REGIME_VALUES 사본이 decide-regime.mjs 의 CONSERVATIVE_ORDER 와 같은 집합', () => {
    const grab = (m, name) => {
      assert.ok(m, `${name} 선언을 찾지 못했다`)
      return [...m[1].matchAll(/'([A-Z]+)'/g)].map((x) => x[1]).sort()
    }
    const a = grab(lf(['engine', 'sync', 'decide.mjs']).match(/const REGIME_VALUES = \[([^\]]*)\]/), 'REGIME_VALUES')
    const b = grab(lf(['scripts', 'decide-regime.mjs']).match(/const CONSERVATIVE_ORDER = \[([^\]]*)\]/), 'CONSERVATIVE_ORDER')
    assert.equal(a.length, 4)
    assert.deepEqual(a, b, `국면 목록이 갈라졌다: sync ${a.join(',')} · decide-regime ${b.join(',')}`)
  })

  await check('G-AU3 getBalance — rt_cd 0 인데 output1 부재·null·객체 → 던진다 · [] → 보유 0건 · hldg_qty 판독 불가 → 던진다 · 데몬 소비자는 try 안', async () => {
    let body = null
    const srv = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      if (req.url.startsWith('/oauth2/tokenP')) return res.end(JSON.stringify({ access_token: 'bal-stub', expires_in: 86_400 }))
      res.end(JSON.stringify(body))
    })
    await new Promise((r) => srv.listen(0, '127.0.0.1', r))
    const root = mkdtempSync(join(tmpdir(), 'au3-bal-'))
    const code = "import { getBalance } from './engine/kis/balance.mjs'\ngetBalance().then((r) => console.log('OK ' + r.positions.length), (e) => console.log('THROW ' + e.message))"
    const run = async (b) => {
      body = b
      const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
        cwd: REPO_ROOT_PATH,
        env: { ...process.env, TEMP: root, TMP: root, TMPDIR: root, KIS_BASE_URL: `http://127.0.0.1:${srv.address().port}`, KIS_APP_KEY: 'gate-stub', KIS_APP_SECRET: 'gate-stub', KIS_CANO: '50000000', KIS_ACNT_PRDT_CD: '01', TRADING_MODE: 'paper' },
      })
      let o = ''
      child.stdout.on('data', (d) => (o += d))
      child.stderr.on('data', (d) => (o += d))
      await new Promise((r) => child.on('close', r))
      // limiter 가 기동 줄을 찍는다 — 결과 줄만 고른다.
      return o.split(/\r?\n/).filter((l) => /^(OK|THROW) /.test(l)).join('\n')
    }
    try {
      const row = { pdno: '005930', prdt_name: 'x', hldg_qty: '10', ord_psbl_qty: '10', pchs_avg_pric: '70000', prpr: '71000' }
      assert.match(await run({ rt_cd: '0', output2: [{}] }), /^THROW .*output1 배열이 없다/, 'output1 부재가 보유 0건으로 접혔다 — 동기화가 로컬 포지션을 지운다')
      assert.match(await run({ rt_cd: '0', output1: null, output2: [{}] }), /^THROW /, 'output1 null 이 통과했다')
      assert.match(await run({ rt_cd: '0', output1: {}, output2: [{}] }), /^THROW /, 'output1 객체가 통과했다')
      assert.equal(await run({ rt_cd: '0', output1: [], output2: [{}] }), 'OK 0', '빈 배열(진짜 무보유)을 거부했다')
      assert.equal(await run({ rt_cd: '0', output1: [row], output2: [{}] }), 'OK 1')
      assert.match(await run({ rt_cd: '0', output1: [{ ...row, hldg_qty: '' }], output2: [{}] }), /^THROW .*수량 판독 불가/, '수량 판독 불가 행이 0주로 접혀 사라졌다')
      assert.match(await run({ rt_cd: '0', output1: [{ ...row, hldg_qty: 'abc' }], output2: [{}] }), /^THROW /)
    } finally {
      await new Promise((r) => srv.close(r))
      rmSync(root, { recursive: true, force: true })
    }
    // 데몬 소비자 — 새 예외가 기동·감시를 멈추지 않는다: 호출이 try 안이고 catch 가 경보 후 return 이다.
    const d = lf(['engine', 'daemon.mjs'])
    const rc = d.slice(d.indexOf('async function reconcileWithBroker('))
    const iTry = rc.indexOf('try {')
    const iCall = rc.indexOf('(await getBalance()).positions')
    const iCatch = rc.indexOf('} catch (e) {')
    assert.ok(iTry > 0 && iCall > iTry && iCatch > iCall, '데몬 잔고 대조의 getBalance 가 try 안이 아니다 — 새 예외가 기동을 죽인다')
    assert.match(rc.slice(iCatch, iCatch + 1200), /잔고 대조 실패[\s\S]*?return\n/, 'catch 가 경보 후 return 하지 않는다')
  })

  check('G-AU3 ⓘ doc·hysteresis_base 는 schemaVersion >= 22 에서만 (21 → 키 부재) · 상수 22 두 벌 일치 · 0022 존재', () => {
    assert.ok(!('doc' in au3Map.positionRow(P(), false, 'T', 21)), 'v21 에 doc 이 실렸다 — PGRST204 로 positions 드레인이 멈춘다')
    assert.ok('doc' in au3Map.positionRow(P(), false, 'T', 22), 'v22 에 doc 이 없다 — 원격이 무손실이 아니다')
    assert.ok(!('doc' in au3Map.positionRow(P(), false, 'T')), '스키마 버전 미지(0)에 doc 이 실렸다')
    assert.ok(!('hysteresis_base' in au3Map.regimeRow(REG, 21)), 'v21 에 hysteresis_base 가 실렸다')
    assert.equal(au3Map.regimeRow(REG, 22).hysteresis_base, 'SIDEWAYS')
    assert.equal(au3Map.regimeRow({ ...REG, hysteresisBase: null }, 22).hysteresis_base, null)
    assert.equal(au3Map.SYNC_DOC_SCHEMA_VERSION, 22)
    assert.equal(au3D.SYNC_DOC_SCHEMA, au3Map.SYNC_DOC_SCHEMA_VERSION, 'decide.mjs 와 map.mjs 의 0022 임계가 갈라졌다')
    const mig = readdirSync(join(REPO_ROOT_PATH, 'supabase', 'migrations')).filter((n) => n.startsWith('0022_'))
    assert.equal(mig.length, 1, '0022 마이그레이션이 하나가 아니다')
    assert.match(lf(['supabase', 'migrations', mig[0]]), /values \(22\)/)
    // 미러 배선 — 드레인이 스키마 버전을 넘긴다(안 넘기면 0 = 영구 미적재).
    assert.match(lf(['engine', 'mirror', 'index.mjs']), /regimeRow\(regime, state\.schemaVersion\)/)
  })

  check('G-AU3 ⓙ doc 왕복 deep-equal — §1 #4 손실 필드 전부 + pendingOrder 객체 · 매핑 뒤 원본 변형이 doc 에 새지 않는다', () => {
    const src = P({ pendingOrder: { side: 'buy', qty: 10, orderId: 'O1', status: 'unconfirmed', price: null, unconfirmedReason: 'timeout' } })
    const row = au3Map.positionRow(src, false, 'T', 22)
    const back = JSON.parse(JSON.stringify(row)).doc
    assert.deepEqual(back, src, 'doc 왕복에서 필드가 바뀌었다')
    for (const k of ['eodExit', 'factorRank', 'lastPriceAt', 'strategyTag']) assert.ok(k in back, `${k} 가 doc 에 없다`)
    assert.equal(back.stopLoss.pct, -4)
    assert.equal(back.takeProfit[0].filled, false)
    src.stopLoss.price = 1
    assert.equal(row.doc.stopLoss.price, 66000, 'doc 이 원본 참조다 — 드레인 전에 데몬이 바꾼 값이 올라간다')
    // 원격 → 계획 → 로컬 쓰기 문서도 원문 그대로(재구성 0)
    const pulled = planP([], [P()], [K('005930', 10)])
    assert.deepEqual(pulled.next, [P()])
  })

  check('G-AU3 ⓚ 0022 에 default·not null·check·replica identity 0건 (주석 제외)', () => {
    const mig = readdirSync(join(REPO_ROOT_PATH, 'supabase', 'migrations')).find((n) => n.startsWith('0022_'))
    const code = lf(['supabase', 'migrations', mig]).replace(/--[^\n]*/g, '')
    for (const re of [/\bdefault\b/i, /\bnot\s+null\b/i, /\bcheck\b/i, /replica\s+identity/i]) {
      assert.ok(!re.test(code), `0022 에 ${re} 가 있다 — 기존 행 검사로 스키마 버전이 멈추거나 Realtime 유출이 되살아난다`)
    }
    assert.match(code, /add column if not exists doc jsonb;/)
    assert.match(code, /add column if not exists hysteresis_base text;/)
  })

  check('G-AU3 ⓛ 불변식 1 성질 검사 — 고정 시드 무작위 200쌍 · 결과 손절 < 로컬 손절 0건 · 값→null 0건', () => {
    let seed = 0x5eed_a3
    const rnd = () => {
      // mulberry32 — 고정 시드 재현
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const stop = () => (rnd() < 0.25 ? null : 50000 + Math.floor(rnd() * 30000))
    let violations = 0
    let decided = 0
    for (let i = 0; i < 200; i++) {
      const l = withStop(P({ holdingDays: Math.floor(rnd() * 5) }), stop())
      const r = withStop(P({ holdingDays: Math.floor(rnd() * 5), name: `원격${i}` }), stop())
      const lastPrice = rnd() < 0.3 ? 50000 + Math.floor(rnd() * 30000) : 1e9
      const p = planP([l], [r], [K('005930', 10, lastPrice)])
      if (p.status !== 'ok') continue
      decided += 1
      const after = stopIn({ next: p.next ?? [l] }, '005930|2026-09-20')
      const before = l.stopLoss?.price ?? null
      if (before !== null && !(after !== null && after >= before)) violations += 1
    }
    assert.equal(violations, 0, `손절선이 내려간 결과 ${violations}건 (§4-1)`)
    assert.ok(decided >= 100, `판정된 쌍이 ${decided}건뿐 — 성질 검사가 공허하다`)
  })

  await check('G-AU3 PC-B 시나리오 — 포지션 파일 없음 · 원격 문서 + KIS 보유 → 문서 추가(손절선 = 원격 값) · 원격 쓰기 0 · 락 해제', async () => {
    const A = withStop(P({ holdingDays: 4 }), 68000)
    const r = await au3Run({ remote: { positions: [A] }, balance: [K('005930', 10)] })
    assert.equal(r.code, 0, `exit ${r.code}\n${r.out}`)
    assert.equal(r.kisHits, 1, `KIS 잔고 호출이 ${r.kisHits}회 — 1회여야 한다`)
    assert.deepEqual(JSON.parse(r.after['positions.json']).positions, [A], '원격 문서가 원문 그대로 추가되지 않았다')
    assert.deepEqual(r.writes.map((q) => q.method), [], '원격과 같은 결과인데 원격 쓰기가 나갔다')
    assert.equal(r.lockLeft, false, '재배치 락이 남았다 — 데몬 기동이 막힌다')
    assert.equal(r.after['settings.json'], r.before['settings.json'])
  })

  await check('G-AU3 push — 로컬 재배치 상향(holdingDays↑) → positions upsert(doc 포함) 다음 staleTickerFilter 삭제 · 로컬 무변경', async () => {
    const local = withStop(P({ holdingDays: 4 }), 68000)
    const r = await au3Run({ positions: [local], remote: { positions: [withStop(P({ holdingDays: 3 }), 66000), P({ ticker: '000660', entryDate: '2026-09-01' })] }, balance: [K('005930', 10)] })
    assert.equal(r.code, 0, `exit ${r.code}\n${r.out}`)
    const kinds = r.writes.map((q) => `${q.method} ${q.url.split('?')[0]}`)
    assert.deepEqual(kinds, ['POST /rest/v1/positions', 'DELETE /rest/v1/positions'], `원격 쓰기 순서: ${kinds.join(', ')} — upsert 먼저(드레인과 같은 순서)`)
    assert.deepEqual(JSON.parse(r.writes[0].body).map((x) => x.doc), [local], 'doc 이 로컬 문서가 아니다')
    assert.equal(decodeURIComponent(r.writes[1].url.split('?')[1]), 'dry_run=eq.false&ticker=not.in.("005930")', '삭제 필터가 staleTickerFilter 가 아니다')
    assert.equal(r.after['positions.json'], r.before['positions.json'], 'push 인데 로컬을 바꿨다')
  })

  await check('G-AU3 R0-3 ② 묶음 독립 — 포지션 충돌(미체결) + settings pull → settings 만 반영 · 포지션 무변경 · exit 2 · KIS 0', async () => {
    const r = await au3Run({
      positions: [P({ pendingOrder: { side: 'sell', qty: 10, orderId: 'X', status: 'submitted' } })],
      remote: { positions: [P()] },
      settingsRemote: { settings: au3Map.settingsRow(Lrev, SV, S0), strategies: R0.strategies },
    })
    assert.equal(r.code, 2, `exit ${r.code}\n${r.out}`)
    assert.deepEqual(JSON.parse(r.after['settings.json']).settings.sideways_strategy_keys, Lrev.sideways_strategy_keys, '다른 묶음(settings)이 진행되지 않았다')
    assert.equal(r.after['positions.json'], r.before['positions.json'])
    assert.equal(r.kisHits, 0, '이미 충돌인 포지션 묶음 때문에 KIS 를 불렀다')
    assert.deepEqual(r.writes, [])
    assert.match(r.stdout, /SYNC_BLOCKED — \{positions\} 무변경/)
  })

  await check('G-AU3 regime R3-11 — 원격 최신 pull(hysteresis_base 포함) · null 이면 unsyncable · 로컬 최신 push · 같은 날 다른 내용 conflict', async () => {
    const newer = au3Map.regimeRow({ ...REG, asOfDate: '2026-09-29', regime: 'UPTREND', hysteresisBase: 'SIDEWAYS' }, SV)
    const pull = await au3Run({ regime: REG, remote: { regime: newer } })
    assert.equal(pull.code, 0, `exit ${pull.code}\n${pull.out}`)
    assert.deepEqual(JSON.parse(pull.after['regime.json']), { ...REG, asOfDate: '2026-09-29', regime: 'UPTREND', hysteresisBase: 'SIDEWAYS' })
    assert.equal(pull.kisHits, 0, '포지션이 없는데 KIS 를 불렀다')
    const nul = await au3Run({ regime: REG, remote: { regime: { ...newer, hysteresis_base: null } } })
    assert.equal(nul.code, 2, `hysteresis_base null: exit ${nul.code}\n${nul.out}`)
    assert.equal(nul.after['regime.json'], nul.before['regime.json'], 'hysteresis_base 없는 원격을 받았다(무손실 아님)')
    const push = await au3Run({ regime: { ...REG, asOfDate: '2026-09-29' }, remote: { regime: au3Map.regimeRow(REG, SV) } })
    assert.equal(push.code, 0, `exit ${push.code}\n${push.out}`)
    assert.deepEqual(push.writes.map((q) => `${q.method} ${q.url.split('?')[0]}`), ['POST /rest/v1/regime'])
    assert.equal(JSON.parse(push.writes[0].body)[0].hysteresis_base, 'SIDEWAYS')
    const same = await au3Run({ regime: REG, remote: { regime: au3Map.regimeRow({ ...REG, regime: 'CORRECTION' }, SV) } })
    assert.equal(same.code, 2, `같은 날 다른 내용: exit ${same.code}\n${same.out}`)
    assert.equal(same.after['regime.json'], same.before['regime.json'])
    assert.deepEqual(same.writes, [])
  })

  await new Promise((r) => au3Server.close(r))
}

// ---------------------------------------------------------------------------
// 후보 AU-4 — 배선 (G-AU4 ★ 장전 첫 스텝 · 장후 넷째 스텝 · 차단 게이트 0 · START 경로 0 · GUI 쓰기 0)
//
// ⚠️ 실제 Supabase·텔레그램 0건 — 미설정·`.invalid` 주소·임시 STOCK_ROOT 만 쓴다. 장후 값 단언은 Y-5 의
//    주입 실행기(y5with)를 재사용한다(실 spawn 0).
// ---------------------------------------------------------------------------
console.log('\n후보 AU-4 — 배선 (G-AU4)')
{
  const lf = (p) => readFileSync(join(REPO_ROOT_PATH, ...p), 'utf8').replace(/\r\n/g, '\n')
  const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  /** 함수 본문 — 경계는 **진짜 줄바꿈**의 열 0 `}` 다(이스케이프하면 -1 → 파일 전체가 검사 대상이 된다). */
  const fnOf = (src, head) => {
    const a = src.indexOf(head)
    assert.ok(a >= 0, `${head} 를 찾지 못했다`)
    const b = src.indexOf('\n}\n', a)
    assert.ok(b > a, `${head} 의 끝을 찾지 못했다`)
    const body = src.slice(a, b)
    assert.ok(body.length < src.length / 2, `${head} 본문 추출이 이상하다(${body.length}자 / 파일 ${src.length}자)`)
    return body
  }
  const au4Pre = lf(['scripts', 'premarket.mjs'])
  const au4Pm = lf(['gui', 'main', 'postmarket.ts'])
  const au4Cli = lf(['scripts', 'sync-state.mjs'])
  const guiMainDir = join(REPO_ROOT_PATH, 'gui', 'main')
  const guiMainSrcs = readdirSync(guiMainDir).filter((f) => f.endsWith('.ts')).map((f) => [f, lf(['gui', 'main', f])])

  check('G-AU4 ⓐ 장전 — 1단계에서 runSyncStep( < market-indicators · 호출 줄이 결과를 쓰지 않는다 · 함수에 fail(/throw/exit 0 · --sync · 2단계 구간 sync 0건', () => {
    const st1 = fnOf(au4Pre, 'async function runStage1(')
    const syncAt = st1.indexOf('runSyncStep(')
    const indAt = st1.indexOf("'market-indicators.mjs'")
    assert.ok(syncAt > 0 && indAt > 0, `1단계에서 runSyncStep( (${syncAt}) 또는 'market-indicators.mjs' (${indAt}) 를 찾지 못했다`)
    assert.ok(syncAt < indAt, '상태 동기화가 market-indicators 뒤에 있다 — 국면 판정 입력(히스테리시스·포지션)을 받지 못한다(R3-11 · R4-1)')
    // 호출 줄은 결과를 버린다 — fail( 로 잇거나 if 로 분기하면 차단 게이트다(R4-1 ⛔).
    const line = st1.slice(st1.lastIndexOf('\n', syncAt) + 1, st1.indexOf('\n', syncAt)).trim()
    assert.equal(line, 'runSyncStep()', `동기화 호출 줄이 결과를 쓴다: ${line}`)
    const fn = fnOf(au4Pre, 'export function runSyncStep(')
    assert.equal(arCount(fn, /\bfail\(|\bthrow\b|process\.exit|exitCode/g), 0, 'runSyncStep 이 1단계를 멈출 수 있다 — 동기화 결과와 무관하게 계속해야 한다(R4-1)')
    assert.match(fn, /'sync-state\.mjs'\), '--sync'\]/, "runSyncStep 이 '--sync' 로 부르지 않는다 — 인자 없는 실행은 사용 오류 exit 1 이다(R1-1)")
    assert.match(fn, /timeout: timeoutMs/, 'runSyncStep 에 합계 상한(timeout)이 없다')
    assert.equal(arCount(au4Pre, /'sync-state\.mjs'/g), 1, "premarket.mjs 의 'sync-state.mjs' 가 1곳이 아니다")
    for (const head of ['async function runStage2(', 'function checkStage2Preconditions(']) {
      assert.equal(arCount(fnOf(au4Pre, head), /sync-state|runSyncStep|--sync|SYNC_/g), 0, `${head} 구간에 동기화가 있다 — 2단계(09:03)에는 넣지 않는다(R4-1)`)
    }
  })

  await check('G-AU4 ⓐ-2 runSyncStep 값 — 미설정(exit 0)·실패(exit 1)·타임아웃 전부 던지지 않고 반환 · --sync 로 부른다(sync-last.json 결과로 확인) · 상한 ≤ 90초', async () => {
    const pre = await import(pathToFileURL(join(REPO_ROOT_PATH, 'scripts', 'premarket.mjs')).href)
    assert.ok(pre.SYNC_STEP_TIMEOUT_MS > 0 && pre.SYNC_STEP_TIMEOUT_MS <= 90_000, `합계 상한이 90초를 넘는다: ${pre.SYNC_STEP_TIMEOUT_MS}`)
    const url = pathToFileURL(join(REPO_ROOT_PATH, 'scripts', 'premarket.mjs')).href
    const root = mkdtempSync(join(tmpdir(), 'au4-pre-'))
    const run = (env, t) =>
      spawnSync(process.execPath, ['--input-type=module', '-e', `const m = await import(${JSON.stringify(url)}); console.log('OUTCOME ' + m.runSyncStep(${t}))`], {
        env: { ...process.env, TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '', STOCK_ROOT: root, ...env },
        encoding: 'utf8',
        timeout: 60_000,
      })
    const last = () => JSON.parse(readFileSync(join(root, 'state', 'sync-last.json'), 'utf8')).result
    try {
      const u = run({ SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' }, 60_000)
      assert.equal(u.status, 0, `미설정: 호출자가 exit ${u.status}\n${u.stdout}${u.stderr}`)
      assert.match(u.stdout, /SYNC_UNCONFIGURED/)
      assert.match(u.stdout, /OUTCOME 종료 코드 0/)
      assert.equal(last(), 'unconfigured', '--sync 로 부르지 않았다(인자 없는 실행은 사용 오류라 파일을 쓰지 않는다)')
      const f = run({ SUPABASE_URL: 'https://au4-gate.invalid', SUPABASE_SERVICE_ROLE_KEY: 'k'.repeat(40), MIRROR_TIMEOUT_MS: '1000' }, 60_000)
      assert.equal(f.status, 0, `동기화 실패가 호출자를 멈췄다: exit ${f.status}\n${f.stdout}${f.stderr}`)
      assert.match(f.stdout, /OUTCOME 종료 코드 1/, `실패가 exit 1 로 관측되지 않았다:\n${f.stdout}${f.stderr}`)
      assert.equal(last(), 'failed')
      assert.ok(!`${f.stdout}${f.stderr}`.includes('k'.repeat(40)), '출력에 service_role 키가 실렸다')
      const t = run({ SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' }, 1)
      assert.equal(t.status, 0, `타임아웃이 호출자를 멈췄다: exit ${t.status}\n${t.stderr}`)
      assert.match(t.stdout, /OUTCOME 타임아웃 1ms/, `타임아웃이 관측되지 않았다:\n${t.stdout}${t.stderr}`)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  check("G-AU4 ⓑ 장후 — runPostmarketPass 에서 'sync-state.mjs' > 'core-monthly.mjs' · --sync · 강제·채택 인자 0 · sync-state 리터럴 1곳", () => {
    const pass = fnOf(au4Pm, 'export async function runPostmarketPass(')
    const coreAt = pass.indexOf("'core-monthly.mjs'")
    const syncAt = pass.indexOf("'sync-state.mjs'")
    assert.ok(coreAt > 0 && syncAt > 0, `패스 본문에서 core-monthly(${coreAt})·sync-state(${syncAt}) 를 찾지 못했다`)
    assert.ok(syncAt > coreAt, '상태 동기화가 core-monthly 앞이다 — 확정 전의 팩터 스냅샷·손절선을 올린다(R4-2)')
    assert.match(pass, /'sync-state\.mjs'\), '--sync'\]/, "장후 동기화가 '--sync' 로 부르지 않는다")
    assert.equal(arCount(au4Pm, /--force|--adopt/g), 0, 'postmarket.ts 에 강제·채택 인자가 있다 — 채택 방향은 사람이 고른다(R2-9 · Y-5)')
    assert.equal(arCount(au4Pm, /'sync-state\.mjs'/g), 1)
    assert.equal(arCount(au4Pm, /'sync-state'/g), 1, "로그 이름 'sync-state' 가 호출부 리터럴 1곳이 아니다(AQ 규칙 1-3)")
  })

  await check('G-AU4 ⓑ-2 장후 넷째 단계 값 — core 뒤 · --sync · 0=ok · 미설정 마커=skipped · 2=alert · 1/타임아웃=failed · 앞 3단계·요약 1건 불변', async () => {
    const iso = '2026-08-07T16:00:00+09:00'
    const cases = [
      [{ syncCode: 0 }, 'ok', '완료'],
      [{ syncCode: 0, syncStdout: 'SYNC_UNCONFIGURED — 미설정\n' }, 'skipped', '완료'],
      [{ syncCode: 0, syncStdout: 'x\nSYNC_REMOTE_DAEMON_LIVE — 생존\n' }, 'skipped', '완료'],
      [{ syncCode: 2 }, 'alert', '완료'],
      [{ syncCode: 1 }, 'failed', '일부 실패'],
      [{ syncCode: null }, 'failed', '일부 실패'],
    ]
    for (const dryRun of [false, true]) {
      for (const [opt, want, head] of cases) {
        await y5with({ nowIso: iso, heartbeat: { dryRun }, ...opt }, async ({ roots, calls, sent }) => {
          const label = `dryRun=${dryRun} ${JSON.stringify(opt)}`
          assert.equal(await y5Tick(roots, iso), 'done', `${label}: 패스가 끝나지 않았다`)
          const m = y5Marker(roots)
          assert.deepEqual(m?.steps, { settle: 'ok', rollover: 'ok', core: 'ok', sync: want }, `${label}: steps ${JSON.stringify(m?.steps)}`)
          assert.ok(m?.finishedAt, `${label}: 동기화 결과가 마커 완료를 막았다`)
          assert.equal(sent.length, 1, `${label}: 요약 알림 ${sent.length}건 — 하루 1건`)
          assert.match(sent[0], new RegExp(`장후 정산 ${head} `), `${label}: 요약 머리: ${sent[0].split('\n')[0]}`)
          assert.match(sent[0], /· 상태 동기화: /, `${label}: 요약에 동기화 줄이 없다`)
          const last = calls.at(-1)
          assert.equal(last?.name, 'sync', `${label}: 마지막 단계가 동기화가 아니다`)
          assert.ok(last.args.includes('--sync'), `${label}: --sync 가 없다: ${JSON.stringify(last.args)}`)
          for (const bad of ['--force', '--adopt', '--dry-run']) assert.ok(!last.args.includes(bad), `${label}: ${bad} 가 붙었다`)
        })
      }
    }
  })

  check('G-AU4 ⓒ service_role 키 값이 렌더러·프론트에 닿지 않는다 — frontend/src 0건 · 렌더러는 .env 필드 이름 리터럴뿐 · main 이 secret 으로 잠근다', () => {
    const files = (dir) =>
      readdirSync(dir, { recursive: true })
        .map(String)
        .filter((f) => /\.(ts|tsx|js|jsx|mjs)$/.test(f))
        .map((f) => [f, strip(readFileSync(join(dir, f), 'utf8'))])
    const fe = files(join(REPO_ROOT_PATH, 'frontend', 'src')).filter(([, t]) => /SERVICE_ROLE/.test(t)).map(([f]) => f)
    assert.deepEqual(fe, [], `frontend/src 에 SERVICE_ROLE 이 있다(불변식 9): ${fe.join(', ')}`)
    const rendererDir = join(REPO_ROOT_PATH, 'gui', 'renderer', 'src')
    const rendererFiles = files(rendererDir)
    assert.ok(rendererFiles.length > 10, `렌더러 소스를 못 읽었다(${rendererFiles.length}개) — 게이트가 아무것도 재지 않는다`)
    // 렌더러는 .env 편집 화면이라 **필드 이름**은 안다. 값의 통로(import.meta.env·process.env·다른 식별자)는 0이어야 한다.
    const bad = rendererFiles.filter(([, t]) => /SERVICE_ROLE/.test(t.split("'SUPABASE_SERVICE_ROLE_KEY'").join(''))).map(([f]) => f)
    assert.deepEqual(bad, [], `렌더러에 필드 이름 리터럴 밖의 SERVICE_ROLE 이 있다: ${bad.join(', ')}`)
    const settings = lf(['gui', 'main', 'settings.ts'])
    assert.match(settings, /SUPABASE_SERVICE_ROLE_KEY: \{ secret: true,/, 'settings.ts 가 service_role 키를 secret 으로 잠그지 않는다 — 저장 값이 렌더러로 되돌아간다')
  })

  check('G-AU4 ⓓ START 경로에 동기화 0건 — daemonControl.ts 에 sync-state 0 · gui/main 에서 sync-state 를 부르는 파일은 postmarket.ts·sync.ts 뿐', () => {
    const dc = guiMainSrcs.find(([f]) => f === 'daemonControl.ts')
    assert.ok(dc, 'daemonControl.ts 를 찾지 못했다')
    assert.equal(arCount(dc[1], /sync-state/g), 0, 'daemonControl.ts 에 sync-state 가 있다 — 09:05 자동 START 순서(AG)를 흔든다(R4-4)')
    // sync.ts — 충돌 배지의 [원격으로 맞추기]·[이 PC 로 맞추기] 가 `--sync --adopt` 를 spawn 하는
    // 유일한 자리다(R4-3). 허용 목록은 이 파일 **하나만** 늘린다 — daemonControl.ts 0건 단언은 그대로다.
    const users = guiMainSrcs.filter(([, t]) => /sync-state/.test(t)).map(([f]) => f).sort()
    assert.deepEqual(users, ['postmarket.ts', 'sync.ts'], `gui/main 에서 sync-state 를 부르는 파일: ${users.join(', ')}`)
  })

  check('G-AU4 ⓔ gui/main 은 Supabase 상태를 쓰지 않는다 — 쓰기 메서드 fetch 는 daemon_commands STOP 큐 1곳뿐 · mirror 모듈 import 0', () => {
    const callText = (t, open) => {
      let depth = 0
      let j = open
      for (; j < t.length; j++) {
        if (t[j] === '(') depth++
        else if (t[j] === ')' && --depth === 0) break
      }
      return t.slice(open, j + 1)
    }
    const WRITE = /method:\s*['"`](POST|PATCH|PUT|DELETE)['"`]/i
    const writes = []
    let fetches = 0
    for (const [f, raw] of guiMainSrcs) {
      const t = strip(raw)
      for (let i = t.indexOf('fetch('); i >= 0; i = t.indexOf('fetch(', i + 1)) {
        fetches++
        const call = callText(t, i + 'fetch'.length)
        if (WRITE.test(call)) writes.push([f, call])
      }
      assert.doesNotMatch(t, /from\s+['"][^'"]*mirror\/|require\(\s*['"][^'"]*mirror\//, `${f} 가 engine/mirror 를 import 한다 — GUI main 은 원격에 쓰지 않는다(R0-1)`)
    }
    assert.ok(fetches >= 2, `gui/main 에서 fetch( 를 ${fetches}건밖에 못 찾았다 — 게이트가 아무것도 재지 않는다`)
    const total = guiMainSrcs.reduce((n, [, raw]) => n + arCount(strip(raw), new RegExp(WRITE.source, 'gi')), 0)
    assert.equal(total, writes.length, 'fetch( 밖에 쓰기 메서드가 있다 — 다른 HTTP 경로로 원격에 쓴다')
    // 유일한 예외 — 웹 원격 STOP 과 같은 명령 큐(단계 3 · 상태 테이블이 아니다).
    assert.equal(writes.length, 1, `gui/main 의 쓰기 fetch 가 ${writes.length}건이다:\n${writes.map(([f, c]) => `${f}: ${c.slice(0, 120)}`).join('\n')}`)
    assert.equal(writes[0][0], 'daemonControl.ts')
    assert.match(writes[0][1], /\/rest\/v1\/daemon_commands`/, `유일한 쓰기가 daemon_commands 가 아니다: ${writes[0][1].slice(0, 120)}`)
  })

  check('G-AU4 ⓕ-1 sync-last.json 쓰기 배선 — recordLast 는 COMMIT 아래 · 첫 문장 CHECK 가드 · writeJSON 1곳(try 안 · 삼킴) · BUSY 가드에는 없다 · failed 5곳 · adoptable 은 decide3 conflict 에서만', () => {
    const commit = au4Cli.indexOf('// ── COMMIT ──')
    const def = au4Cli.indexOf('\nfunction recordLast(')
    assert.ok(commit > 0 && def > commit, 'recordLast 정의가 COMMIT 구간 아래가 아니다 — 쓰기 토큰이 --check 경로에 놓인다(G-AU1 ⓐ)')
    const body = fnOf(au4Cli, '\nfunction recordLast(')
    assert.match(body, /^\nfunction recordLast\([^\n]*\{\n\s*if \(CHECK\) return\n\s*try \{/, 'recordLast 의 첫 문장이 CHECK 가드가 아니다 — --check 가 파일을 쓴다(R1-3)')
    assert.equal(arCount(au4Cli, /writeJSON\(statePath\(SYNC_LAST_FILE\)/g), 1, 'sync-last.json 쓰기가 1곳이 아니다')
    assert.equal(arCount(body, /writeJSON\(statePath\(SYNC_LAST_FILE\)/g), 1, 'sync-last.json 쓰기가 recordLast 밖에 있다')
    assert.match(body, /\} catch \(e\) \{\n\s*console\.error\(/, 'recordLast 가 쓰기 실패를 삼키지 않는다 — 배지 파일 하나가 동기화 exit code 를 바꾼다')
    assert.equal(arCount(body, /process\.exit|\bthrow\b/g), 0, 'recordLast 가 종료·예외를 낸다')
    const busyAt = au4Cli.indexOf('if (busy.length > 0) {')
    const busy = au4Cli.slice(busyAt, au4Cli.indexOf('\n}\n', busyAt))
    assert.ok(busyAt > 0 && busy.includes('SYNC_BUSY'), 'SYNC_BUSY 가드를 찾지 못했다')
    assert.equal(arCount(busy, /recordLast\(/g), 0, 'SYNC_BUSY 에서 파일을 쓴다 — 로컬 가동 중 0바이트(§4-6)')
    assert.equal(arCount(au4Cli, /recordLast\('failed'/g), 6, "recordLast('failed' 가 6곳(설정 오류·가드 판독·판독 실패·KIS·시간 예산·커밋)이 아니다")
    assert.match(au4Cli, /const adoptable = !cfgOk && plan\.status === 'conflict' && plan\.items\.some\(\(i\) => i\.action === 'conflict'\)/, 'adoptable 판정이 바뀌었다 — --adopt 가 풀 수 없는 충돌에 버튼이 뜬다')
  })

  await check('G-AU4 ⓙ 시간 예산 배선 — 예산 검사가 KIS 중재 뒤 · 락·로컬 rename·원격 쓰기 앞 · 부모 상한 3벌 같은 값 · 예산 + 원격 쓰기 최악 < 부모 · 줄이는 주입만 허용', async () => {
    const commit = au4Cli.indexOf('// ── COMMIT ──')
    const kis = au4Cli.indexOf('await getBalance()')
    const chk = au4Cli.indexOf('if (elapsedMs > COMMIT_BUDGET_MS) {')
    const firstWrite = Math.min(
      ...['acquireRolloverLock()', 'writeJSON(path, next)', 'await upsert(cfg', 'pushSettings(cfg'].map((t) => {
        const i = au4Cli.indexOf(t, commit)
        assert.ok(i > 0, `COMMIT 구간에서 ${t} 를 찾지 못했다`)
        return i
      }),
    )
    assert.ok(commit > 0 && kis > commit && chk > 0, `앵커를 찾지 못했다 (COMMIT ${commit} · KIS ${kis} · 예산 ${chk})`)
    assert.ok(chk > kis, '예산 검사가 KIS 중재 앞이다 — 잔고 조회가 늦으면 예산을 넘긴 채 쓴다')
    assert.ok(chk < firstWrite, '예산 검사가 첫 쓰기(락·rename·원격) 뒤다 — 부모 kill 이 쓰기 도중에 떨어진다(§4-4·§4-5)')
    const block = au4Cli.slice(chk, au4Cli.indexOf('\n}\n', chk))
    assert.match(block, /recordLast\('failed', msg\)[\s\S]*process\.exit\(1\)/, '예산 초과 분기가 failed 기록 + exit 1 이 아니다')
    assert.equal(arCount(block, /writeJSON|upsert\(|pushSettings\(|remove\(|acquire\w*Lock/g), 0, '예산 초과 분기가 무언가를 쓴다')
    assert.match(au4Cli, /const elapsedMs = Math\.round\(performance\.now\(\)\)/, '경과 기점이 프로세스 시작(performance.now)이 아니다')
    assert.match(au4Cli, /v >= 0 && v <= SYNC_COMMIT_BUDGET_MS \? v : SYNC_COMMIT_BUDGET_MS/, 'env 예산 주입이 늘리는 방향을 허용한다')
    const base = await import(pathToFileURL(join(REPO_ROOT_PATH, 'engine', 'sync', 'base.mjs')).href)
    const pre = await import(pathToFileURL(join(REPO_ROOT_PATH, 'scripts', 'premarket.mjs')).href)
    assert.equal(pre.SYNC_STEP_TIMEOUT_MS, base.SYNC_PARENT_TIMEOUT_MS, '장전 kill 상한이 base.mjs 원천과 다르다')
    assert.equal(postmarketMod.SYNC_TIMEOUT_MS, base.SYNC_PARENT_TIMEOUT_MS, '장후 kill 상한(postmarket.ts 사본)이 base.mjs 원천과 다르다')
    // 원격 쓰기 최대 6건(strategies·settings·positions upsert+remove·regime·factor) × MIRROR 기본 8초.
    assert.ok(base.SYNC_COMMIT_BUDGET_MS + 6 * 8000 < base.SYNC_PARENT_TIMEOUT_MS, `예산 ${base.SYNC_COMMIT_BUDGET_MS} + 커밋 최악 48000 이 부모 ${base.SYNC_PARENT_TIMEOUT_MS} 이상이다`)
  })

  // ── GUI 쪽 (R4-3·R4-5 · gui/main/sync.ts · gui/renderer/src/components/DaemonControl.tsx) ──
  const au4SyncTs = lf(['gui', 'main', 'sync.ts'])
  const au4DcTsx = lf(['gui', 'renderer', 'src', 'components', 'DaemonControl.tsx'])
  /** `(` 에서 시작해 짝이 맞는 `)` 까지. `callText`(ⓔ)와 같은 방식이다. */
  const parenBlock = (t, openIdx) => {
    let depth = 0
    let j = openIdx
    for (; j < t.length; j++) {
      if (t[j] === '(') depth++
      else if (t[j] === ')' && --depth === 0) break
    }
    return t.slice(openIdx, j + 1)
  }

  check('G-AU4 ⓖ-1 adopt 버튼이 conflicts 표시와 같은 조건 블록 안에 있다 — 보고가 버튼보다 앞 · adoptable 조건 안에서만(R4-5·R2-8)', () => {
    const scAt = au4DcTsx.indexOf('syncConflict && (')
    assert.ok(scAt > 0, "DaemonControl.tsx 에서 'syncConflict && (' 를 찾지 못했다")
    const scBlock = parenBlock(au4DcTsx, au4DcTsx.indexOf('(', scAt))
    assert.match(scBlock, /syncConflict\.conflicts/, 'syncConflict 조건 블록 안에 차이 보고(conflicts)가 없다')
    assert.match(scBlock, /원격으로 맞추기/, "'원격으로 맞추기' 버튼이 syncConflict 조건 블록 밖에 있다")
    assert.match(scBlock, /이 PC 로 맞추기/, "'이 PC 로 맞추기' 버튼이 syncConflict 조건 블록 밖에 있다")
    const confAt = scBlock.indexOf('syncConflict.conflicts')
    const btnAt = scBlock.indexOf('원격으로 맞추기')
    assert.ok(confAt >= 0 && btnAt > confAt, '차이 보고가 버튼보다 뒤에 있다 — 보고 없이 방향만 고르게 한다(R4-5)')
    const adoptAt = scBlock.indexOf('syncAdoptable')
    assert.ok(adoptAt >= 0 && adoptAt < btnAt, "'syncAdoptable' 조건이 버튼보다 뒤에 있다 — 풀 수 없는 충돌에도 버튼이 뜬다(R2-8)")
  })

  await check('G-AU4 ⓖ-2 adopt 인자 값 — buildAdoptArgs 는 remote·local 외 전부 null(임의 문자열도) · spawn args 는 --sync --adopt <dir> 뿐 · --force 0건', async () => {
    const guiSyncJs = join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'sync.js')
    // ⓐ(위 주석 참조)와 같은 방침 — 산출물이 없으면 require 가 그대로 던져 게이트 전체가 FAIL 한다.
    const syncMod = createRequire(import.meta.url)(guiSyncJs)
    assert.deepEqual(syncMod.buildAdoptArgs('remote'), ['--sync', '--adopt', 'remote'])
    assert.deepEqual(syncMod.buildAdoptArgs('local'), ['--sync', '--adopt', 'local'])
    for (const bad of ['REMOTE', 'both', '--force', '', undefined, null, 1, { direction: 'remote' }, ['remote']]) {
      assert.equal(syncMod.buildAdoptArgs(bad), null, `buildAdoptArgs(${JSON.stringify(bad)}) 이 null 이 아니다 — 렌더러가 임의 값을 보내도 spawn 되면 안 된다(R2-9)`)
    }
    assert.equal(arCount(strip(au4SyncTs), /--force/g), 0, 'sync.ts 에 --force 가 있다(주석 제외) — 채택 방향은 사람이 고른다(R2-9)')
    assert.equal(arCount(au4SyncTs, /'sync-state\.mjs'/g), 1, "sync.ts 의 'sync-state.mjs' 가 1곳이 아니다")

    // 값 단언 — runSyncAdopt 가 잘못된 direction 을 받으면 spawn 없이 즉시 실패로 끝난다.
    const root = mkdtempSync(join(tmpdir(), 'au4-sync-'))
    try {
      const res = await syncMod.runSyncAdopt({ repo: REPO_ROOT_PATH, data: root }, 'bogus')
      assert.deepEqual(res, { ok: false, result: 'failed', reason: "direction 은 'remote' 또는 'local' 이어야 합니다." })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  check('G-AU4 ⓗ 렌더러 폴링 — useSync.ts·usePostmarket.ts 모두 폴링 useEffect 안에 setInterval + cancelled 래치 + clearInterval(언마운트 정리)', () => {
    /** `{` 에서 시작해 짝이 맞는 `}` 까지. */
    const braceBlock = (t, openIdx) => {
      let depth = 0
      let j = openIdx
      for (; j < t.length; j++) {
        if (t[j] === '{') depth++
        else if (t[j] === '}' && --depth === 0) break
      }
      return t.slice(openIdx, j + 1)
    }
    const files = [
      ['useSync.ts', lf(['gui', 'renderer', 'src', 'hooks', 'useSync.ts'])],
      ['usePostmarket.ts', lf(['gui', 'renderer', 'src', 'hooks', 'usePostmarket.ts'])],
    ]
    for (const [name, src] of files) {
      const ueAt = src.indexOf('useEffect(() => {')
      assert.ok(ueAt >= 0, `${name} 에서 폴링 useEffect(() => { 를 찾지 못했다`)
      const ueBlock = braceBlock(src, src.indexOf('{', ueAt))
      assert.match(
        ueBlock,
        /window\.setInterval\(/,
        `${name} 의 useEffect 안에 window.setInterval 이 없다 — GUI 는 08:30 전부터 떠 있는데 마운트 1회만 읽으면 그날 갱신을 놓친다`,
      )
      assert.match(
        ueBlock,
        /return \(\) => \{\s*cancelled = true\s*window\.clearInterval\(id\)/,
        `${name} 의 cleanup 이 cancelled 래치 + window.clearInterval 로 정리하지 않는다 — 언마운트 후에도 폴링이 남는다`,
      )
    }
  })

  await check('G-AU4 ⓘ adopt 가 장전·장후 실행 중이면 busy 로 즉시 거부(spawn 없음) — daemonControl 의 기존 판정 재사용(사본 금지) · 사유 표시 · SyncStatus.running 제거', async () => {
    assert.match(
      au4SyncTs,
      /import \{ premarketRunning, postmarketRunning \} from '\.\/daemonControl'/,
      "sync.ts 가 daemonControl 의 기존 실행 중 판정을 재사용하지 않는다 — premarket.ts·postmarket.ts 에 사본을 만들면 안 된다",
    )
    const guiSyncJs = join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'sync.js')
    const syncMod = createRequire(import.meta.url)(guiSyncJs)
    const dc = createRequire(import.meta.url)(guiDaemonControlJs)
    const root = mkdtempSync(join(tmpdir(), 'au4-busy-'))
    try {
      dc.setPremarketProbe(() => true)
      const t0 = Date.now()
      const r1 = await syncMod.runSyncAdopt({ repo: REPO_ROOT_PATH, data: root }, 'remote')
      assert.ok(Date.now() - t0 < 2000, '장전 브리핑 가드가 spawn 을 기다렸다 — 첫 await 전에 동기적으로 거부해야 한다')
      assert.deepEqual(r1, {
        ok: false,
        result: 'busy',
        reason: '장전 브리핑이 실행 중입니다 — 끝난 뒤 다시 시도하십시오.',
      })
      dc.setPremarketProbe(() => false)

      dc.setPostmarketProbe(() => true)
      const t1 = Date.now()
      const r2 = await syncMod.runSyncAdopt({ repo: REPO_ROOT_PATH, data: root }, 'local')
      assert.ok(Date.now() - t1 < 2000, '장후 정산 가드가 spawn 을 기다렸다 — 첫 await 전에 동기적으로 거부해야 한다')
      assert.deepEqual(r2, {
        ok: false,
        result: 'busy',
        reason: '장후 정산이 실행 중입니다 — 끝난 뒤 다시 시도하십시오.',
      })
    } finally {
      // 이 훅은 daemonControl 모듈 전역 상태다 — 되돌리지 않으면 뒤의 다른 게이트가 오염된다.
      dc.setPremarketProbe(() => false)
      dc.setPostmarketProbe(() => false)
      // 가드가 깨져 실제로 spawn 되면(역주입) 자식이 `logs/` 에 쓰는 중일 수 있다 — 다른 곳과
      // 같은 재시도 정리를 쓴다(ENOTEMPTY 가 진짜 단언 실패를 가리면 안 된다).
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    }
    // 권고 3 — 읽는 곳이 없던 SyncStatus.running 을 지웠다.
    const ifaceAt = au4SyncTs.indexOf('export interface SyncStatus {')
    assert.ok(ifaceAt >= 0, 'sync.ts 에서 SyncStatus 인터페이스를 찾지 못했다')
    const ifaceBlock = au4SyncTs.slice(ifaceAt, au4SyncTs.indexOf('}', ifaceAt))
    assert.doesNotMatch(ifaceBlock, /running/, 'SyncStatus 에 쓰이지 않는 running 필드가 남아 있다')
  })
}

// ---------------------------------------------------------------------------
// 후보 AU-5 — 코어 편성 소비 표식 동기화 (G-AU5 ★ 소비 소실 0 · 부분 적용 0(R5-5 예외 하나) · 경로 사본 0)
//
// ⚠️ 실제 Supabase·KIS·텔레그램 0건 — 루프백 스텁 하나가 PostgREST 를 흉내낸다(포지션 0건이라 KIS 는 안 불린다).
// ⚠️ 판정은 exit code · 파일 원문 · 스텁이 실제로 받은 요청으로만 잰다.
// ---------------------------------------------------------------------------
console.log('\n후보 AU-5 — 코어 편성 소비 표식 동기화 (G-AU5)')
{
  const lf = (p) => readFileSync(join(REPO_ROOT_PATH, ...p), 'utf8').replace(/\r\n/g, '\n')
  const au5Cli = lf(['scripts', 'sync-state.mjs'])
  const au5Dsrc = lf(['engine', 'sync', 'decide.mjs'])
  const au5D = await import('../engine/sync/decide.mjs')
  const au5Map = await import('../engine/mirror/map.mjs')
  const au5Base = await import('../engine/sync/base.mjs')
  const SV = 23
  const clone = (v) => structuredClone(v)
  // core-monthly 가 쓰는 모양 그대로(monthKey 는 N 기준 · asOfDate 는 실행일 — 둘이 다른 것이 정상).
  const F = (o = {}, cs = {}) => ({
    monthKey: '2026-10',
    coreScoring: { asOfDate: '2026-09-30', universe: 'KOSPI100', universeSize: 100, scoredCount: 95, factorSetVersion: 1, topN: 10, monthKey: '2026-10', ...cs },
    weights: { momentum: 0.5, value: 0.5 },
    scored: [{ ticker: '005930', score: 1.2 }, { ticker: '000660', score: 0.9 }],
    forcedRebalance: false,
    consumedOnDate: null,
    ...o,
  })
  const row = (d) => ({ month_key: d.monthKey, doc: clone(d) })
  const plan = (local, remote, sv = SV) => au5D.planFactor({ schemaVersion: sv, local: local ? clone(local) : null, remote: remote ? row(remote) : null })
  const result = (p, L) => p.localNext ?? p.pushDoc ?? L // 무변경이면 로컬(= 원격)이 결과다

  check('G-AU5 ⓐ 세대 선택 값 표 — (monthKey, asOfDate) 큰 쪽 · 동률 → 로컬 · 한쪽 부재 → 있는 쪽 · asOfDate 형식 위반 → unsyncable', () => {
    const newerDay = F({}, { asOfDate: '2026-10-01' })
    let p = plan(F(), newerDay)
    assert.equal(p.status, 'ok')
    assert.deepEqual(p.localNext, newerDay, '원격 세대(asOfDate)가 큰데 원격 문서 전체를 받지 않았다')
    assert.equal(p.pushDoc, null)
    const newerMonth = F({ monthKey: '2026-11' }, { asOfDate: '2026-10-30' })
    p = plan(newerMonth, F({}, { asOfDate: '2026-10-31' }))
    assert.deepEqual([p.localNext, p.pushDoc], [null, newerMonth], 'monthKey 가 먼저다 — 로컬 다음 달 문서를 올리지 않았다')
    const tieL = F({ scored: [{ ticker: '005930', score: 1.2 }] })
    p = plan(tieL, F())
    assert.equal(p.status, 'conflict', '같은 세대·다른 내용인데 한쪽을 골랐다')
    // 동률의 W 가 로컬인지는 overlay 알림 줄로만 관측된다 — W=로컬(미소비)이면 "null → 원격 소비" 줄이 생기고,
    // W=원격(이미 소비)이면 값이 안 바뀌어 줄이 없다(알림 누락).
    p = plan(F(), F({ consumedOnDate: '2026-10-01' }))
    assert.equal(p.status, 'ok')
    assert.equal(p.localNext?.consumedOnDate, '2026-10-01')
    assert.match(p.overlayLine ?? '', /null → "2026-10-01"/, '동률인데 원격 문서를 W 로 골랐다(R5-3 동률 → 로컬) — 로컬 소비 변경 알림이 사라진다')
    p = plan(F(), F())
    assert.deepEqual([p.status, p.localNext, p.pushDoc], ['ok', null, null], '같은 문서인데 쓰기가 생겼다')
    p = plan(null, F())
    assert.deepEqual([p.localNext, p.pushDoc], [F(), null], '로컬 부재인데 원격을 받지 않았다')
    p = plan(F(), null)
    assert.deepEqual([p.localNext, p.pushDoc], [null, F()], '원격 부재인데 로컬을 올리지 않았다')
    for (const bad of [F({}, { asOfDate: '2026/09/30' }), F({}, { asOfDate: undefined }), F({ coreScoring: null }), F({ monthKey: 202610 }), F({ consumedOnDate: 'yesterday' })]) {
      for (const [l, r] of [[bad, F()], [F(), bad]]) {
        p = plan(l, r)
        assert.equal(p.status, 'unsyncable', `형식 위반 문서가 통과했다: ${JSON.stringify(bad.coreScoring?.asOfDate)} · ${JSON.stringify(bad.monthKey)} · ${JSON.stringify(bad.consumedOnDate)}`)
        assert.deepEqual([p.localNext, p.pushDoc], [null, null], 'unsyncable 인데 쓰기가 있다')
      }
    }
    p = au5D.planFactor({ schemaVersion: SV, local: F(), remote: { month_key: '2026-09', doc: F() } })
    assert.equal(p.status, 'unsyncable', 'month_key ≠ doc.monthKey 원격 행이 통과했다')
    assert.equal(plan(F(), null, 22).status, 'unsyncable', 'v22(0023 미적용)에서 로컬 스냅샷을 동기화한다고 했다')
    assert.deepEqual([plan(null, null, 22).status, plan(null, null, 22).localNext], ['ok', null], 'v22 · 로컬 없음은 할 일 없음(ok)이어야 한다')
  })

  check('G-AU5 ⓑ 소비 overlay 값 표 — 미소비 W+다른 문서 소비 → D · D1·D2 → min · 다른 달 소비 → 무시 · 강제 W+옛 세대 소비(생성일 당일 포함) → null · 강제 W+같은 세대 소비 → 그 날짜', () => {
    const W = F({}, { asOfDate: '2026-10-01' }) // 원격 · 세대가 커서 W
    let p = plan(F({ consumedOnDate: '2026-10-01' }), W)
    assert.equal(p.localNext?.consumedOnDate, '2026-10-01', '로컬이 안 소비를 원격 새 세대가 지웠다(불변식 12)')
    assert.equal(p.pushDoc?.consumedOnDate, '2026-10-01', '소비 overlay 가 원격에 실리지 않았다')
    assert.match(p.overlayLine ?? '', /null → "2026-10-01"/, 'overlay 로 값이 바뀌었는데 알림 줄이 없다')
    p = plan(F({ consumedOnDate: '2026-10-02' }), F({ consumedOnDate: '2026-10-01' }, { asOfDate: '2026-10-01' }))
    assert.equal(result(p, null).consumedOnDate, '2026-10-01', '두 소비 중 min 이 아니다')
    p = plan(F({ consumedOnDate: '2026-10-01' }), F({ consumedOnDate: '2026-10-02' }, { asOfDate: '2026-10-01' }))
    assert.equal(result(p, null).consumedOnDate, '2026-10-01', '두 소비 중 min 이 아니다(반대 방향)')
    p = plan(F({ monthKey: '2026-09', consumedOnDate: '2026-09-01' }, { asOfDate: '2026-08-29', monthKey: '2026-09' }), F())
    assert.equal(result(p, null).consumedOnDate, null, '다른 달 소비가 이번 달 문서에 얹혔다')
    // 강제 W — 같은 세대 문서의 소비만 인정한다(R5-4 ② · 2026-09-30 사용자 판정 · 날짜 비교 아님).
    const forced = (asOf, o = {}) => F({ forcedRebalance: true, ...o }, { asOfDate: asOf })
    p = plan(F({ consumedOnDate: '2026-10-01' }), forced('2026-10-05'))
    assert.equal(result(p, null).consumedOnDate, null, '강제 리밸런싱 세대에 옛 세대 소비가 남았다(정당한 초기화 무효)')
    p = plan(F({ consumedOnDate: '2026-10-06' }), forced('2026-10-05'))
    assert.equal(result(p, null).consumedOnDate, null, '옛 세대 소비는 생성일 뒤 날짜여도 강제 세대에 얹히지 않는다')
    // 두 PC 흐름(리뷰 발견): 로컬 옛 문서가 X 09:03 에 소비 · 원격 강제 문서는 X 장후 생성·미소비 → 강제 리밸런싱이 살아야 한다.
    p = plan(F({ consumedOnDate: '2026-10-05' }), forced('2026-10-05'))
    assert.equal(p.status, 'ok')
    assert.equal(p.localNext?.consumedOnDate, null, '생성일 당일 옛 세대 소비가 강제 세대에 얹혔다 — 강제 리밸런싱이 조용히 사라진다')
    assert.equal(p.localNext?.forcedRebalance, true)
    assert.equal(p.pushDoc, null, '원격 강제 문서를 소비됨으로 덮으려 한다')
    assert.equal(au5D.overlayConsumed(forced('2026-10-05'), [forced('2026-10-05'), F({ consumedOnDate: '2026-10-05' })]), null, '옛 세대의 생성일 당일 소비가 남았다')
    // 같은 세대 문서의 소비는 남는다(장후 수동 apply-plan 이 강제 문서 자신에 찍은 소비).
    assert.equal(au5D.overlayConsumed(forced('2026-10-05'), [forced('2026-10-05'), forced('2026-10-05', { consumedOnDate: '2026-10-06' })]), '2026-10-06', '강제 W 와 같은 세대 소비를 지웠다')
    p = plan(forced('2026-10-05', { consumedOnDate: '2026-10-06' }), forced('2026-10-05'))
    assert.equal(result(p, null).consumedOnDate, '2026-10-06', '같은 세대 소비가 동기화로 사라졌다(불변식 12)')
  })

  check('G-AU5 ⓒ 성질 검사 — 고정 시드 무작위 200쌍 · 같은 달 유효 소비가 있는데 결과 null 0건(강제 리밸런싱 초기화 제외)', () => {
    let seed = 20260929
    // LCG 하위 비트는 주기가 짧다 — 상위 비트를 쓴다.
    const rnd = (n) => ((seed = (seed * 1103515245 + 12345) % 2147483648), Math.floor(seed / 65536) % n)
    const pickOf = (a) => a[rnd(a.length)]
    const gen = () =>
      F(
        { monthKey: pickOf(['2026-09', '2026-10']), forcedRebalance: rnd(4) === 0, consumedOnDate: pickOf([null, null, '2026-10-01', '2026-10-03', '2026-10-07']) },
        { asOfDate: pickOf(['2026-09-30', '2026-10-02', '2026-10-05']) },
      )
    let applicable = 0
    let bad = 0
    for (let i = 0; i < 200; i += 1) {
      const L = rnd(8) === 0 ? null : gen()
      const R = rnd(8) === 0 ? null : gen()
      if (!L && !R) continue
      const p = plan(L, R)
      assert.notEqual(p.status, 'unsyncable', '유효 문서인데 unsyncable')
      // W 를 독립적으로 다시 계산한다(검사 대상 함수를 쓰지 않는다).
      const k = (d) => `${d.monthKey}|${d.coreScoring.asOfDate}`
      const W = !R ? L : !L ? R : k(R) > k(L) ? R : L
      // 강제 W 는 같은 세대 문서의 소비만 유효하다(R5-4 ② 세대 기준).
      const valid = [L, R].filter((d) => d && d.monthKey === W.monthKey && d.consumedOnDate && (!W.forcedRebalance || k(d) === k(W)))
      if (valid.length === 0) continue
      applicable += 1
      const out = p.status === 'conflict' ? (p.localNext ?? L) : result(p, L)
      if (out.consumedOnDate === null || out.consumedOnDate === undefined) bad += 1
    }
    assert.ok(applicable >= 40, `성질이 적용되는 쌍이 ${applicable}건뿐 — 검사가 공허하다`)
    assert.equal(bad, 0, `같은 달 유효 소비가 있는데 결과가 미소비인 쌍 ${bad}건 — 코어 이중 매수 창`)
  })

  check('G-AU5 ⓓ R5-5 같은 세대·다른 내용 → conflict · 로컬 문서의 consumedOnDate 외 필드 원문 그대로 · 소비만 overlay · 원격 무접촉', () => {
    const L = F({ scored: [{ ticker: '035420', score: 2 }] })
    const R = F({ consumedOnDate: '2026-10-01' })
    const p = plan(L, R)
    assert.equal(p.status, 'conflict')
    assert.equal(p.pushDoc, null, '충돌인데 원격에 쓴다')
    assert.deepEqual(p.localNext, { ...L, consumedOnDate: '2026-10-01' }, '로컬 문서가 소비 외 필드까지 바뀌었거나 소비가 얹히지 않았다')
    assert.ok(p.overlayLine, '충돌 overlay 에 알림 줄이 없다')
    const q = plan(F({ scored: [], consumedOnDate: '2026-10-01' }), F())
    assert.deepEqual([q.status, q.localNext], ['conflict', null], '로컬이 이미 소비인데 로컬 쓰기가 생겼다')
  })

  check('G-AU5 ⓔ 경로 사본 없음 — 동기화 코드에 factors·latest.json 리터럴 0건 · factorsLatestPath 를 core-monthly 에서 import · decide.mjs 시계 0', () => {
    for (const [name, src] of [['sync-state.mjs', au5Cli], ['decide.mjs', au5Dsrc]]) {
      assert.equal(arCount(src, /['"`]factors['"`]/g), 0, `${name} 에 'factors' 리터럴이 있다 — 경로 사본`)
      assert.equal(arCount(src, /latest\.json/g), 0, `${name} 에 latest.json 리터럴이 있다 — 경로 사본`)
    }
    assert.match(au5Cli, /^import \{ factorsLatestPath \} from '\.\/core-monthly\.mjs'$/m, 'factorsLatestPath 를 core-monthly 에서 가져오지 않는다')
    assert.match(au5Cli, /const FACTOR_FILE = factorsLatestPath\(\)/)
    const cm = lf(['scripts', 'core-monthly.mjs'])
    assert.match(cm, /^export const factorsLatestPath = /m)
    assert.match(cm, /^if \(process\.argv\[1\] && import\.meta\.url === pathToFileURL\(process\.argv\[1\]\)\.href\) \{$/m, 'core-monthly 의 CLI 블록이 가드 밖이다 — import 만으로 편성이 돈다')
    const body = au5Dsrc.slice(au5Dsrc.indexOf('// AU-5 — {factor}'))
    assert.equal(arCount(body, /Date\.now|new Date/g), 0, 'planFactor 구간에 벽시계가 있다(불변식 3)')
  })

  check('G-AU5 ⓕ 0023 — factor_snapshot 생성 · enable row level security 1건 · create policy 0건 · schema_version 23 (주석 제외)', () => {
    const mig = readdirSync(join(REPO_ROOT_PATH, 'supabase', 'migrations')).filter((n) => n.startsWith('0023_'))
    assert.equal(mig.length, 1, '0023 마이그레이션이 하나가 아니다')
    const code = lf(['supabase', 'migrations', mig[0]]).split('\n').filter((l) => !/^\s*--/.test(l)).join('\n')
    assert.match(code, /create table if not exists public\.factor_snapshot/)
    assert.equal(arCount(code, /enable row level security/gi), 1, 'RLS enable 이 1건이 아니다')
    assert.equal(arCount(code, /create policy/gi), 0, '정책이 있다 — anon 이 코어 후보 목록에 닿는다')
    assert.match(code, /values \(23\)/)
    assert.equal(au5D.FACTOR_SYNC_SCHEMA, 23, '임계와 마이그레이션 번호가 갈라졌다')
  })

  check('G-AU5 ⓖ 데몬 미러(engine/mirror/*)에 factor_snapshot 0건 · sync-state 의 원격 쓰기 1곳(COMMIT 뒤)', () => {
    for (const n of readdirSync(join(REPO_ROOT_PATH, 'engine', 'mirror')).filter((x) => x.endsWith('.mjs'))) {
      assert.equal(arCount(lf(['engine', 'mirror', n]), /factor_snapshot/g), 0, `engine/mirror/${n} 에 factor_snapshot 이 있다 — push 주체는 동기화 스크립트 하나다`)
    }
    const commit = au5Cli.indexOf('// ── COMMIT ──')
    const w = [...au5Cli.matchAll(/upsert\(cfg, 'factor_snapshot'/g)].map((m) => m.index)
    assert.equal(w.length, 1, 'factor_snapshot 쓰기가 1곳이 아니다')
    assert.ok(w[0] > commit, 'factor_snapshot 쓰기가 COMMIT 구간 밖이다 — --check 가 쓸 수 있다')
  })

  // ── 스텁 (Supabase) ──
  let st = null
  const au5Server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      st.reqs.push({ method: req.method, url: req.url, body })
      const json = (code, obj) => {
        res.writeHead(code, { 'content-type': 'application/json' })
        res.end(obj === undefined ? '' : JSON.stringify(obj))
      }
      const u = req.url
      if (req.method === 'GET') {
        if (u.startsWith('/rest/v1/daemon_heartbeat')) return json(200, [{ running: false, last_seen_at: null }])
        if (u.startsWith('/rest/v1/schema_version')) return json(200, [{ version: st.sv }])
        if (u.startsWith('/rest/v1/settings')) return json(200, [st.settings])
        if (u.startsWith('/rest/v1/strategies')) return json(200, st.strategies)
        if (u.startsWith('/rest/v1/positions') || u.startsWith('/rest/v1/regime')) return json(200, [])
        // 0023 흉내 — 미적용이면 테이블이 없다(질의가 나가면 404 가 전 묶음 실패로 번진다).
        if (u.startsWith('/rest/v1/factor_snapshot')) return st.sv < 23 ? json(404, { code: '42P01', message: 'relation does not exist' }) : json(200, st.factor ? [row(st.factor)] : [])
        return json(404, { message: `stub: 모르는 GET ${u}` })
      }
      if (req.method === 'POST' && u.startsWith('/rest/v1/factor_snapshot')) {
        if (st.postStatus !== 201) return json(st.postStatus, { message: 'stub 강제 오류' })
        res.writeHead(201)
        return res.end()
      }
      return json(400, { message: `stub: 예상 밖 쓰기 ${req.method} ${u}` })
    })
  })
  await new Promise((r) => au5Server.listen(0, '127.0.0.1', r))
  const au5Url = `http://127.0.0.1:${au5Server.address().port}`
  const project = { settingsRow: au5Map.settingsRow, strategyRows: au5Map.strategyRows }

  async function au5Run({ local = undefined, remote = null, sv = SV, postStatus = 201, settingsRaw = null }) {
    const root = mkdtempSync(join(tmpdir(), 'au5-'))
    mkdirSync(join(root, 'state'))
    const L0 = clone(SEED_SETTINGS)
    const S0 = clone(SEED_STRATEGIES)
    writeFileSync(join(root, 'state', 'settings.json'), settingsRaw ?? JSON.stringify({ updatedAt: 'T0', settings: L0 }, null, 2))
    writeFileSync(join(root, 'state', 'strategies.json'), JSON.stringify({ updatedAt: 'T0', strategies: S0 }, null, 2))
    writeFileSync(join(root, 'state', 'sync-base.json'), JSON.stringify({ projectionVersion: au5Base.PROJECTION_VERSION, ...au5D.configHashes({ schemaVersion: sv, settings: L0, strategies: S0 }, project) }))
    const ff = join(root, 'cache', 'factors', 'latest.json') // 테스트 픽스처 경로(동기화 코드 아님)
    if (local !== undefined) {
      mkdirSync(join(root, 'cache', 'factors'), { recursive: true })
      writeFileSync(ff, typeof local === 'string' ? local : JSON.stringify(local, null, 2))
    }
    const readF = () => (existsSync(ff) ? readFileSync(ff, 'utf8') : null)
    const before = readF()
    st = { reqs: [], sv, postStatus, settings: au5Map.settingsRow(L0, sv, S0), strategies: au5Map.strategyRows(S0), factor: remote }
    const child = spawn(process.execPath, [join(REPO_ROOT_PATH, 'scripts', 'sync-state.mjs'), '--sync'], {
      env: {
        ...process.env,
        STOCK_ROOT: root,
        TEMP: root,
        TMP: root,
        TMPDIR: root,
        SUPABASE_URL: au5Url,
        SUPABASE_SERVICE_ROLE_KEY: 'k'.repeat(40),
        MIRROR_TIMEOUT_MS: '5000',
        KIS_BASE_URL: au5Url, // ★ 항상 덮는다 — 빠지면 게이트가 실계좌를 친다
        KIS_APP_KEY: 'gate-stub',
        KIS_APP_SECRET: 'gate-stub',
        KIS_CANO: '50000000',
        KIS_ACNT_PRDT_CD: '01',
        TRADING_MODE: 'paper',
        TELEGRAM_BOT_TOKEN: '',
        TELEGRAM_CHAT_ID: '',
      },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    const code = await new Promise((r) => child.on('close', r))
    const after = readF()
    rmSync(root, { recursive: true, force: true })
    const writes = st.reqs.filter((q) => q.method !== 'GET')
    const factorGets = st.reqs.filter((q) => q.method === 'GET' && q.url.startsWith('/rest/v1/factor_snapshot')).length
    return { code, stdout, out: `${stdout}\n${stderr}`, before, after, writes, factorGets }
  }

  await check('G-AU5 spawn — 로컬만 → factor_snapshot upsert(doc = 파일 원문) · 원격 새 세대 → 로컬 원문 교체 · 쓰기 0', async () => {
    const push = await au5Run({ local: F({ consumedOnDate: '2026-10-01' }) })
    assert.equal(push.code, 0, `exit ${push.code}\n${push.out}`)
    assert.deepEqual(push.writes.map((q) => `${q.method} ${decodeURIComponent(q.url)}`), ['POST /rest/v1/factor_snapshot?on_conflict=month_key'])
    const [sent] = JSON.parse(push.writes[0].body)
    assert.deepEqual([sent.month_key, sent.doc], ['2026-10', F({ consumedOnDate: '2026-10-01' })], 'doc 이 파일 원문이 아니다')
    assert.equal(push.after, push.before, 'push 인데 로컬을 바꿨다')
    const newer = F({}, { asOfDate: '2026-10-01' })
    const pull = await au5Run({ local: F({ consumedOnDate: '2026-10-01' }), remote: newer })
    assert.equal(pull.code, 0, `exit ${pull.code}\n${pull.out}`)
    assert.deepEqual(JSON.parse(pull.after), { ...newer, consumedOnDate: '2026-10-01' }, '원격 새 세대 + 로컬 소비 overlay 가 아니다')
    assert.deepEqual(pull.writes.map((q) => q.method), ['POST'], '로컬 소비가 원격 문서에 실려 올라가지 않았다')
    assert.equal(JSON.parse(pull.writes[0].body)[0].doc.consumedOnDate, '2026-10-01')
    assert.match(pull.stdout, /코어 소비 표식 2026-10: consumedOnDate null → "2026-10-01"/)
  })

  await check('G-AU5 spawn R5-5 — 같은 세대·다른 내용 → exit 2 · 로컬은 consumedOnDate 만 바뀜 · 원격 쓰기 0', async () => {
    const L = F({ scored: [{ ticker: '035420', score: 2 }] })
    const r = await au5Run({ local: L, remote: F({ consumedOnDate: '2026-10-01' }) })
    assert.equal(r.code, 2, `exit ${r.code}\n${r.out}`)
    assert.deepEqual(JSON.parse(r.after), { ...L, consumedOnDate: '2026-10-01' }, '로컬 문서의 소비 외 필드가 바뀌었거나 소비가 얹히지 않았다')
    assert.deepEqual(r.writes, [], '충돌인데 원격 쓰기가 나갔다')
    assert.match(r.stdout, /SYNC_BLOCKED — \{factor\} 무변경 \(conflict\) · 소비 표식 overlay 만 로컬 적용/)
  })

  await check('G-AU5 spawn 0023 미적용(v22) — factor_snapshot 질의 0 · 로컬 스냅샷 있으면 {factor} 만 무변경 exit 2 · 없으면 exit 0', async () => {
    const r = await au5Run({ local: F(), sv: 22 })
    assert.equal(r.code, 2, `exit ${r.code}\n${r.out}`)
    assert.equal(r.factorGets, 0, '테이블 없는 원격에 factor_snapshot 을 질의했다 — 404 가 전 묶음 실패로 번진다')
    assert.equal(r.after, r.before)
    assert.deepEqual(r.writes, [])
    const none = await au5Run({ sv: 22 })
    assert.equal(none.code, 0, `로컬 스냅샷 없음 · v22: exit ${none.code}\n${none.out}`)
  })

  await check('G-AU5 spawn 실패 — 손상 로컬 스냅샷 → exit 1 · 원격 문서로 덮지 않음 · 원격 upsert 5xx → exit 1', async () => {
    const bad = await au5Run({ local: '{"monthKey": "2026-10", ', remote: F() })
    assert.equal(bad.code, 1, `손상: exit ${bad.code}\n${bad.out}`)
    assert.equal(bad.after, bad.before, '손상 로컬 파일을 원격 문서로 덮었다(R0-3 ① 손상 = 실패)')
    assert.deepEqual(bad.writes, [])
    const fail = await au5Run({ local: F(), postStatus: 500 })
    assert.equal(fail.code, 1, `upsert 500: exit ${fail.code}\n${fail.out}`)
    assert.ok(!fail.out.includes('k'.repeat(40)), '출력에 service_role 키가 실렸다')
  })

  await check('G-AU5 spawn R5-5 예외의 경계 — factor 충돌(overlay 대기) + 다른 묶음 실패(손상 settings.json) → exit 1 · 팩터 파일 원문 무변경 · 원격 쓰기 0', async () => {
    const L = F({ scored: [{ ticker: '035420', score: 2 }] })
    const r = await au5Run({ local: L, remote: F({ consumedOnDate: '2026-10-01' }), settingsRaw: '{"updatedAt": "T0", ' })
    assert.equal(r.code, 1, `exit ${r.code}
${r.out}`)
    assert.equal(r.after, r.before, '실패(전 묶음 무변경)인데 소비 overlay 를 로컬에 썼다 — R5-5 예외는 충돌에만 적용된다')
    assert.deepEqual(r.writes, [])
  })

  await new Promise((r) => au5Server.close(r))
}

// ---------------------------------------------------------------------------
// 후보 AW-1 — 달력 오판은 거래량 변화 실측으로만 · 그날만 · 같은 문으로 (G-AW1)
//
// ⚠️ `process.env` 를 만지는 케이스는 전부 try/finally 로 원복한다(다음 게이트의 달력이 흔들린다).
// ⚠️ 임시 데이터 루트 + deps 주입 stub 만 쓴다 — 실제 CLI·텔레그램·브리핑 spawn 0건.
// ---------------------------------------------------------------------------
console.log('\n후보 AW-1 — 달력 오판 확인 (G-AW1)')
{
  const awCalMod = await import('../engine/calendar.mjs')
  const awSw = await import('../engine/sessionWatch.mjs')
  const AW_ENV = awCalMod.MARKET_OPEN_OVERRIDE_ENV
  const awCal = {
    isTradingDay: awCalMod.isTradingDay,
    kstParts: awCalMod.kstParts,
    isListedHoliday: awCalMod.isListedHoliday,
    sessionPhaseByClock: awCalMod.sessionPhaseByClock,
    openOverrideEnv: AW_ENV,
  }
  const awAt = (iso, hhmm = '12:00') => new Date(`${iso}T${hhmm}:00+09:00`)
  // CRLF 체크아웃에서도 경계·정규식이 같게 동작하도록 LF 로 정규화한다.
  const awRead = (...p) => readFileSync(join(REPO_ROOT_PATH, ...p), 'utf8').replace(/\r\n/g, '\n')
  const awSaveEnv = () => {
    const had = Object.prototype.hasOwnProperty.call(process.env, AW_ENV)
    const orig = process.env[AW_ENV]
    return () => {
      if (had) process.env[AW_ENV] = orig
      else delete process.env[AW_ENV]
    }
  }
  const awWithEnv = (v, fn) => {
    const restore = awSaveEnv()
    if (v === undefined) delete process.env[AW_ENV]
    else process.env[AW_ENV] = v
    try {
      return fn()
    } finally {
      restore()
    }
  }
  const awCalSrc = awRead('engine', 'calendar.mjs')
  const awCliSrc = awRead('scripts', 'market-open-probe.mjs')
  const awSwSrc = awRead('engine', 'sessionWatch.mjs')
  const awTs = awRead('gui', 'main', 'marketOpenProbe.ts')
  const awScan = (re) => {
    const hits = []
    for (const top of [['engine'], ['scripts'], ['gui', 'main']]) {
      const dir = join(REPO_ROOT_PATH, ...top)
      for (const f of readdirSync(dir, { recursive: true })) {
        const rel = String(f)
        if (!/\.(mjs|ts|js)$/.test(rel) || rel === 'test-gate.mjs') continue
        const n = arCount(readFileSync(join(dir, rel), 'utf8'), re)
        for (let i = 0; i < n; i++) hits.push(`${top.join('/')}/${rel.replace(/\\/g, '/')}`)
      }
    }
    return hits
  }

  check('G-AW1 ⓐ 무변경(env 부재) — 2026 전일 isTradingDay = 평일 && !isListedHoliday · marketPhase = 달력 ? 시계 : HOLIDAY', () => {
    awWithEnv(undefined, () => {
      let n = 0
      for (let t = Date.UTC(2026, 0, 1); t <= Date.UTC(2026, 11, 31); t += 86_400_000) {
        const iso = new Date(t).toISOString().slice(0, 10)
        const d = awAt(iso)
        const wd = awCalMod.kstParts(d).wday
        const weekday = wd !== 0 && wd !== 6
        assert.equal(awCalMod.isTradingDay(d), weekday && !awCalMod.isListedHoliday(d), `${iso} isTradingDay 불일치`)
        if (!weekday) assert.equal(awCalMod.isListedHoliday(d), false, `${iso}(주말) 이 isListedHoliday=true`)
        n++
      }
      assert.equal(n, 365, '2026 전일을 돌지 못했다')
      assert.equal(awCalMod.isListedHoliday(awAt('2026-09-28')), false, '09-28 은 개장일이다')
      assert.equal(awCalMod.isListedHoliday(awAt('2026-10-05')), true)
      assert.equal(awCalMod.isListedHoliday(awAt('2026-10-03')), false, '10-03(토)')
      for (const iso of ['2026-09-30', '2026-10-05']) {
        for (const hm of ['08:29', '08:30', '08:59', '09:00', '15:19', '15:20', '15:29', '15:30']) {
          const d = awAt(iso, hm)
          const want = awCalMod.isTradingDay(d) ? awCalMod.sessionPhaseByClock(d) : 'HOLIDAY'
          assert.equal(awCalMod.marketPhase(d), want, `${iso} ${hm} marketPhase`)
        }
      }
      assert.equal(awCalMod.marketPhase(awAt('2026-10-05', '10:00')), 'HOLIDAY')
      assert.equal(awCalMod.sessionPhaseByClock(awAt('2026-10-05', '10:00')), 'REGULAR')
    })
    // 값으로는 못 잡는다(HOLIDAYS 가 전부 평일이다) — 주말 배제를 소스로 잰다.
    const s = awCalSrc.indexOf('export function isListedHoliday(')
    const body = awCalSrc.slice(s, awCalSrc.indexOf('\n}\n', s))
    assert.ok(s >= 0 && /p\.wday !== 0 && p\.wday !== 6/.test(body), 'isListedHoliday 에 주말 배제가 없다')
  })

  check('G-AW1 ⓑ 오버라이드 값 — 그 날짜만 · 주말 불가 · 형식 정확히', () => {
    awWithEnv('2026-10-05', () => {
      assert.equal(awCalMod.isTradingDay(awAt('2026-10-05')), true)
      assert.equal(awCalMod.isTradingDay(awAt('2026-10-09')), false, '다른 휴장일까지 열렸다')
      assert.equal(awCalMod.isListedHoliday(awAt('2026-10-05')), true, 'isListedHoliday 가 오버라이드를 봤다')
      assert.equal(awCalMod.marketPhase(awAt('2026-10-05', '10:00')), 'REGULAR')
    })
    awWithEnv('2026-10-03', () => assert.equal(awCalMod.isTradingDay(awAt('2026-10-03')), false, '주말이 열렸다'))
    for (const v of ['', 'true', '2026-10-5', ' 2026-10-05', '2026-10-05 ', '2026-10-05\n']) {
      awWithEnv(v, () => assert.equal(awCalMod.isTradingDay(awAt('2026-10-05')), false, `형식이 틀린 값 ${JSON.stringify(v)} 이 열었다`))
    }
  })

  check('G-AW1 ⓒ 달력 순수성 · 오버라이드 이름 리터럴 1곳', () => {
    assert.equal(arCount(awCalSrc, /node:fs|\bfetch\(|readFileSync/g), 0, 'calendar.mjs 가 파일·네트워크를 본다')
    assert.equal(arCount(awCalSrc, /process\.env/g), 1, 'calendar.mjs 의 process.env 참조가 1곳이 아니다')
    assert.equal(arCount(awCalSrc, /^import /gm), 0, 'calendar.mjs 에 import 가 생겼다')
    const hits = awScan(/STOCK_MARKET_OPEN_OVERRIDE/g)
    assert.deepEqual(hits, ['engine/calendar.mjs'], `오버라이드 이름 리터럴이 1곳이 아니다: ${hits.join(', ')}`)
  })

  const awMo = createRequire(import.meta.url)(join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'marketOpenProbe.js'))
  const awPm = createRequire(import.meta.url)(join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'premarket.js'))
  const awDc = createRequire(import.meta.url)(join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'daemonControl.js'))

  check("G-AW1 ⓒ′ 간격 원천 1곳 — 정의 1 · CLI import · PROBE_TIMEOUT_MS = 간격+60초 · sessionWatch import 0", () => {
    const defs = awScan(/(const|let|var)\s+VOLUME_CHANGE_INTERVAL_MS\s*=/g)
    assert.deepEqual(defs, ['engine/sessionWatch.mjs'], `VOLUME_CHANGE_INTERVAL_MS 정의: ${defs.join(', ')}`)
    assert.equal(arCount(awSwSrc, /^\s*import\b/gm), 0, 'sessionWatch.mjs 에 import 가 있다(순수 모듈)')
    assert.ok(/^import \{[^}]*\bVOLUME_CHANGE_INTERVAL_MS\b[^}]*\} from '\.\.\/engine\/sessionWatch\.mjs'/m.test(awCliSrc), 'CLI 가 간격을 import 하지 않는다')
    assert.equal(arCount(awCliSrc, /120_?000|\b2\s*\*\s*60\b/g), 0, 'CLI 에 간격 리터럴이 있다')
    assert.equal(awMo.PROBE_TIMEOUT_MS, awSw.VOLUME_CHANGE_INTERVAL_MS + 60_000, 'PROBE_TIMEOUT_MS ≠ 간격 + 60초')
  })

  check('G-AW1 ⓓ CLI 순서·호출 수 — 시계 < 데몬 pid < getPrice < sleep < getPrice · 금지 토큰 0', () => {
    const i1 = awCliSrc.indexOf('sessionPhaseByClock(')
    const i2 = awCliSrc.indexOf('runningDaemonPid(')
    const g1 = awCliSrc.indexOf('getPrice(')
    const s1 = awCliSrc.indexOf('sleep(', g1)
    const g2 = awCliSrc.indexOf('getPrice(', g1 + 1)
    assert.ok(i1 >= 0 && i2 >= 0 && g1 >= 0 && s1 >= 0 && g2 >= 0, '앵커를 찾지 못했다')
    assert.ok(i1 < i2 && i2 < g1 && g1 < s1 && s1 < g2, `순서 위반: 시계 ${i1} · pid ${i2} · q1 ${g1} · sleep ${s1} · q2 ${g2}`)
    assert.equal(arCount(awCliSrc, /getPrice\(/g), 2, 'getPrice( 가 정확히 2건이 아니다')
    assert.ok(/^import \{[^}]*\bvolumeVerdict\b[^}]*\} from '\.\.\/engine\/sessionWatch\.mjs'/m.test(awCliSrc), 'volumeVerdict 를 sessionWatch 에서 import 하지 않는다')
    assert.ok(/^import \{[^}]*\brunningDaemonPid\b[^}]*\} from '\.\.\/engine\/daemonPid\.mjs'/m.test(awCliSrc), 'pid 판독 소유자(daemonPid.mjs)를 쓰지 않는다')
    for (const [re, what] of [
      [/quoteIsLive/g, 'quoteIsLive'], [/\.open\b/g, '.open'], [/\|\|\s*0/g, '|| 0'], [/\?\?\s*0/g, '?? 0'],
      [/sendText|notify/g, '알림'], [/acquireBuildPlanLock/g, '편성 락'], [/process\.argv/g, '인자'],
    ]) assert.equal(arCount(awCliSrc, re), 0, `CLI 에 ${what} 가 있다`)
    assert.equal(arCount(awCliSrc, /const PROBE_TICKER = '005930'/g), 1, 'PROBE_TICKER 고정 1곳이 아니다')
  })

  check('G-AW1 ⓔ volumeVerdict 값 — 증가 OPEN · 동일 CLOSED · 감소/결측/비수 UNKNOWN · 휴장 실측 픽스처', () => {
    const v = awSw.volumeVerdict
    assert.equal(v(100, 150), 'OPEN')
    assert.equal(v(100, 100), 'CLOSED')
    assert.equal(v(0, 0), 'CLOSED')
    assert.equal(v(150, 100), 'UNKNOWN')
    for (const [a, b] of [[null, 100], [100, null], [undefined, 100], [NaN, 100], [100, Infinity], ['100', 150], [-1, 5]]) {
      assert.equal(v(a, b), 'UNKNOWN', `(${a}, ${b})`)
    }
    assert.equal(v(20864376, 20864376), 'CLOSED', '2026-09-25 추석 실측(005930 · 동결)')
    assert.equal(awSw.VOLUME_CHANGE_INTERVAL_MS, 120_000)
  })

  check('G-AW1 ⓕ 확인 창 값 — [정규장 개시, 2단계 시각) · 달력 휴장 평일만 · 날짜 래치 · 시각 리터럴 0', () => {
    const due = (iso, hm, fired = null) => awMo.probeDue(awCal, awAt(iso, hm), fired)
    awWithEnv(undefined, () => {
      assert.equal(due('2026-10-05', '08:59'), false)
      assert.equal(due('2026-10-05', '09:00'), true)
      assert.equal(due('2026-10-05', '09:02'), true)
      assert.equal(due('2026-10-05', '09:03'), false)
      assert.equal(due('2026-10-06', '09:00'), false, '거래일에 발화')
      assert.equal(due('2026-10-03', '09:00'), false, '토요일에 발화')
      assert.equal(due('2026-10-05', '09:00', '2026-10-05'), false, '날짜 래치 무시')
    })
    awWithEnv('2026-10-05', () => assert.equal(due('2026-10-05', '09:01'), true, '오버라이드가 창을 닫았다'))
    assert.equal(arCount(awTs, /\b\d{1,2}:\d{2}\b/g), 0, 'marketOpenProbe.ts 에 HH:MM 리터럴이 있다')
    assert.equal(arCount(awTs, /STAGE_TIMES\[1\]/g), 1, 'STAGE_TIMES[1] 사용이 1곳이 아니다')
    assert.equal(arCount(awTs, /dueTrigger/g), 0, 'marketOpenProbe.ts 가 dueTrigger 를 쓴다')
  })

  check('G-AW1 ⓖ 기동 판정 값 — 실제 상수로 09:02·09:04 WAKE · 09:05 TOO_LATE · off AUTO_OFF · 상한 초과 TOO_LATE', () => {
    const [h, m] = awDc.AUTO_START_TIMES[0].split(':').map(Number)
    const base = {
      autoStartMin: h * 60 + m,
      deferDeadlineMin: awDc.AUTO_START_DEFER_DEADLINE_MIN,
      premarketMaxMin: awPm.PREMARKET_MAX_MINUTES,
      autoTriggerEnabled: true,
    }
    const w = (min, o = {}) => awMo.wakeDecision({ ...base, minutesOfDay: min, ...o })
    assert.equal(w(9 * 60 + 2), 'WAKE')
    assert.equal(w(9 * 60 + 4), 'WAKE')
    assert.equal(w(9 * 60 + 5), 'TOO_LATE')
    assert.equal(w(9 * 60 + 2, { autoTriggerEnabled: false }), 'AUTO_OFF')
    assert.equal(w(9 * 60 + 2, { premarketMaxMin: 30 }), 'TOO_LATE')
  })

  check('G-AW1 ⓗ 같은 문 — 데몬 기동·게이트 호출 0 · engine/kis 0 · 브리핑 호출 1(null) · 자식 env 상속 유지', () => {
    for (const t of ['startDaemon', 'daemon:start', 'tickAutoStart', 'autoStartDeferredKey', 'evaluatePremarketGate', 'engine/kis']) {
      assert.equal(awTs.split(t).length - 1, 0, `marketOpenProbe.ts 에 ${t} 가 있다`)
    }
    assert.equal(arCount(awTs, /runPremarket\(/g), 1, 'runPremarket( 호출이 1건이 아니다')
    assert.ok(/runPremarket\(roots, cal, null\)/.test(awTs), '브리핑 호출이 전체 실행(null)이 아니다')
    const fnSlice = (src, head) => {
      const s = src.indexOf(head)
      const e = src.indexOf('\n}\n', s) // 최상위 닫는 중괄호(LF 정규화 뒤)
      assert.ok(s >= 0 && e > s, `${head} 구간을 찾지 못했다`)
      return src.slice(s, e)
    }
    const sd = fnSlice(awRead('gui', 'main', 'daemonControl.ts'), 'function startDaemon(')
    assert.equal(arCount(sd, /\.\.\.process\.env\b/g), 1, 'startDaemon spawn env 에 ...process.env 가 없다')
    const rn = fnSlice(awRead('gui', 'main', 'childProc.ts'), 'export function run(')
    assert.equal(arCount(rn, /\.\.\.process\.env\b/g), 1, 'childProc run env 에 ...process.env 가 없다')
  })

  check('G-AW1 ⓘ 동기 구간 — OPEN 분기 env 대입 < 브리핑 호출 · 사이 await 0', () => {
    const a = awTs.lastIndexOf('process.env[cal.openOverrideEnv] = today')
    const b = awTs.indexOf('runPremarket(')
    assert.ok(a >= 0 && b >= 0, '앵커를 찾지 못했다')
    assert.ok(a < b, 'env 대입이 브리핑 호출보다 뒤다')
    assert.equal(arCount(awTs.slice(a, b), /\bawait\b/g), 0, 'env 대입과 브리핑 호출 사이에 await 가 있다')
  })

  // ⓙ·ⓚ — deps 주입 하네스. 모듈의 날짜 래치가 프로세스 수명이라 **케이스마다 다른 달력 휴장 평일**을
  // 쓴다(가변 전역 setter 를 만들지 않기 위해서다).
  const awRoot = () => {
    const data = mkdtempSync(join(tmpdir(), 'aw1-'))
    mkdirSync(join(data, 'state'), { recursive: true })
    return { data, repo: join(data, 'no-repo') }
  }
  const awMarker = (verdict, date) =>
    `log\nMARKET_OPEN_PROBE ${JSON.stringify({ verdict, date, ticker: '005930', volume1: 100, volume2: verdict === 'OPEN' ? 150 : 100, intervalMs: 120000, recorded: true, checkedAt: awAt(date, '09:02').toISOString() })}\n`
  const awHarness = ({ stdout = '', code = 0, clockHm = '09:02', brief = { ok: true, result: 'done' }, iso }) => {
    const calls = { run: 0, notify: [], premarket: 0, stage: undefined, envAtPremarket: undefined }
    const deps = {
      run: async () => {
        calls.run++
        return { code, stdout, stderr: '' }
      },
      notify: async (_r, text) => {
        calls.notify.push(text)
      },
      runPremarket: (_r, _c, stage) => {
        calls.premarket++
        calls.stage = stage
        calls.envAtPremarket = process.env[AW_ENV]
        return Promise.resolve(brief)
      },
      clock: () => awAt(iso, clockHm),
    }
    return { calls, deps }
  }
  const awCase = async (iso, opts, fn) => {
    const roots = awRoot()
    const restore = awSaveEnv()
    delete process.env[AW_ENV]
    try {
      const { calls, deps } = awHarness({ ...opts, iso })
      const out = await awMo.tickMarketOpenProbe(roots, awCal, awAt(iso, '09:00'), deps)
      await fn(out, calls, process.env[AW_ENV])
    } finally {
      restore()
      rmSync(roots.data, { recursive: true, force: true })
    }
  }

  await check('G-AW1 ⓙ 알림·기동 규약 — OPEN 외 알림 0·기동 0 · OPEN 09:02 경보 1+브리핑 1 · 09:05 경보 1·브리핑 0 · 후속 규약 · busy', async () => {
    const quiet = [
      ['2026-01-01', { stdout: awMarker('CLOSED', '2026-01-01') }, 'CLOSED'],
      ['2026-02-16', { stdout: awMarker('UNKNOWN', '2026-02-16') }, 'UNKNOWN'],
      ['2026-02-17', { stdout: awMarker('SKIPPED_DAEMON', '2026-02-17') }, 'SKIPPED_DAEMON'],
      ['2026-02-18', { stdout: 'MARKET_OPEN_PROBE {깨진' }, 'unknown'],
      ['2026-03-02', { stdout: awMarker('OPEN', '2026-03-02'), code: 1 }, 'unknown'],
      ['2026-12-25', { stdout: awMarker('OPEN', '2026-12-24') }, 'unknown'], // 날짜가 어긋난 마커
    ]
    for (const [iso, opts, want] of quiet) {
      await awCase(iso, opts, (out, calls, env) => {
        assert.equal(out, want, `${iso} 반환`)
        assert.equal(calls.run, 1, `${iso} run 호출`)
        assert.equal(calls.notify.length, 0, `${iso} 알림이 나갔다`)
        assert.equal(calls.premarket, 0, `${iso} 브리핑이 돌았다`)
        assert.equal(env, undefined, `${iso} 오버라이드가 설정됐다`)
      })
    }
    await awCase('2026-05-01', { stdout: awMarker('OPEN', '2026-05-01'), clockHm: '09:02' }, (out, calls, env) => {
      assert.equal(out, 'open-woken')
      assert.equal(calls.premarket, 1, '브리핑이 돌지 않았다')
      assert.equal(calls.stage, null, '전체 실행이 아니다')
      assert.equal(calls.envAtPremarket, '2026-05-01', '브리핑 호출 시점에 오버라이드가 없다')
      assert.equal(env, '2026-05-01')
      assert.equal(calls.notify.length, 1, `done 인데 알림이 ${calls.notify.length}건`)
      assert.ok(calls.notify[0].includes('달력 오판') && calls.notify[0].includes('100 → 150'), calls.notify[0])
    })
    await awCase('2026-05-05', { stdout: awMarker('OPEN', '2026-05-05'), clockHm: '09:05' }, (out, calls, env) => {
      assert.equal(out, 'open-too-late')
      assert.equal(calls.premarket, 0, '늦었는데 브리핑이 돌았다')
      assert.equal(calls.notify.length, 1)
      assert.equal(env, '2026-05-05', 'TOO_LATE 에도 오늘은 개장 취급이어야 한다')
    })
    await awCase('2026-05-25', { stdout: awMarker('OPEN', '2026-05-25'), brief: { ok: false, result: 'blocked', gateCode: 'DAEMON' } }, (out, calls) => {
      assert.equal(out, 'open-woken')
      assert.equal(calls.notify.length, 2, 'blocked 후속 알림이 1건이 아니다')
      assert.ok(calls.notify[1].includes('데몬이 가동 중입니다'), calls.notify[1])
    })
    await awCase('2026-08-17', { stdout: awMarker('OPEN', '2026-08-17'), brief: { ok: false, result: 'failed', resultLineSeen: true } }, (_o, calls) => {
      assert.equal(calls.notify.length, 1, '마커 있는 failed 에 후속이 나갔다')
    })
    // busy — 첫 tick 의 CLI 가 도는 동안 **다른 날짜**의 tick 이 와도 CLI 를 두 번 띄우지 않는다
    // (같은 날짜면 날짜 래치가 먼저 막아 이 가드를 재지 못한다).
    const roots = awRoot()
    let release
    let runs = 0
    const deps = {
      // 첫 호출만 매달린다 — 가드가 사라져 두 번째가 뜨면 즉시 끝나야 hang 이 아니라 ❌ 로 드러난다.
      run: () => {
        runs++
        if (runs > 1) return Promise.resolve({ code: 0, stdout: awMarker('CLOSED', '2026-09-25'), stderr: '' })
        return new Promise((r) => {
          release = () => r({ code: 0, stdout: awMarker('CLOSED', '2026-09-24'), stderr: '' })
        })
      },
      notify: async () => {
        throw new Error('알림 금지')
      },
      runPremarket: () => {
        throw new Error('기동 금지')
      },
      clock: () => awAt('2026-09-24', '09:02'),
    }
    try {
      const first = awMo.tickMarketOpenProbe(roots, awCal, awAt('2026-09-24', '09:00'), deps)
      const second = await awMo.tickMarketOpenProbe(roots, awCal, awAt('2026-09-25', '09:00'), deps)
      assert.equal(second, 'busy')
      release()
      assert.equal(await first, 'CLOSED')
      assert.equal(runs, 1, `CLI 가 ${runs}번 떴다`)
    } finally {
      rmSync(roots.data, { recursive: true, force: true })
    }
  })

  await check('G-AW1 ⓚ 재수화 — overrideFromRecord 값 · OPEN 기록이면 창 밖 tick 도 env 를 심는다 · 기록 있으면 CLI 0', async () => {
    const f = awMo.overrideFromRecord
    const T = '2026-10-05'
    assert.equal(f({ date: T, verdict: 'OPEN' }, T), T)
    for (const bad of [{ date: '2026-10-04', verdict: 'OPEN' }, { date: T, verdict: 'CLOSED' }, { date: T, verdict: 'UNKNOWN' }, null, undefined, [{ date: T, verdict: 'OPEN' }], 'OPEN']) {
      assert.equal(f(bad, T), null, JSON.stringify(bad))
    }
    const roots = awRoot()
    const restore = awSaveEnv()
    delete process.env[AW_ENV]
    try {
      writeFileSync(join(roots.data, 'state', `market-open-probe-${T}.json`), JSON.stringify({ date: T, verdict: 'OPEN' }))
      const { calls, deps } = awHarness({ iso: T })
      assert.equal(await awMo.tickMarketOpenProbe(roots, awCal, awAt(T, '14:00'), deps), 'skipped')
      assert.equal(process.env[AW_ENV], T, '재수화가 오버라이드를 심지 않았다')
      delete process.env[AW_ENV]
      writeFileSync(join(roots.data, 'state', 'market-open-probe-2026-10-09.json'), JSON.stringify({ date: '2026-10-09', verdict: 'CLOSED' }))
      assert.equal(await awMo.tickMarketOpenProbe(roots, awCal, awAt('2026-10-09', '09:01'), deps), 'already-done')
      assert.equal(calls.run, 0, '기록이 있는데 CLI 를 띄웠다')
      assert.equal(process.env[AW_ENV], undefined, 'CLOSED 기록이 오버라이드를 심었다')
    } finally {
      restore()
      rmSync(roots.data, { recursive: true, force: true })
    }
  })

  check('G-AW1 ⓛ 등록·타이머 — index.ts 에서 데몬 제어보다 먼저 · 타이머 1개', () => {
    const idx = awRead('gui', 'main', 'index.ts')
    const a = idx.indexOf('registerMarketOpenProbe(')
    const b = idx.indexOf('registerDaemonControl(')
    assert.ok(a >= 0 && b >= 0, '등록 앵커를 찾지 못했다')
    assert.ok(a < b, 'registerMarketOpenProbe 가 registerDaemonControl 보다 뒤다')
    assert.equal(arCount(awTs, /setInterval\(/g), 1, 'marketOpenProbe.ts 타이머가 1개가 아니다')
  })
}
// ---------------------------------------------------------------------------
// 후보 AW-2 — 반대 방향(달력=개장 · 실제=휴장)은 0건 · 거래량 불변 · 3종목 · 알림만 (G-AW2)
// ---------------------------------------------------------------------------
console.log('\n후보 AW-2 — 반대 방향 달력 점검 (G-AW2)')
{
  const aw2Sw = await import('../engine/sessionWatch.mjs')
  const aw2Read = (...p) => readFileSync(join(REPO_ROOT_PATH, ...p), 'utf8').replace(/\r\n/g, '\n')
  const aw2SwSrc = aw2Read('engine', 'sessionWatch.mjs')
  const aw2Daemon = aw2Read('engine', 'daemon.mjs')
  const IV = aw2Sw.VOLUME_CHANGE_INTERVAL_MS
  const ctx = (over = {}) => ({ phase: 'REGULAR', isoDate: '2026-10-06', listedHoliday: false, nowMs: 0, ...over })

  check('G-AW2 ⓐ 판정 값 — 3종목 불변만 ALERT 1회 · 간격 미만·반복·증가·장외·오버라이드·결측·감소·날짜', () => {
    // 3종목 불변 → 세 번째에서 ALERT · 이후 null
    let w = aw2Sw.createSessionWatch()
    for (const t of ['A', 'B', 'C']) assert.equal(w.observe(t, 100, ctx({ nowMs: 0 })), null)
    assert.equal(w.observe('A', 100, ctx({ nowMs: IV })), null)
    assert.equal(w.observe('B', 100, ctx({ nowMs: IV })), null)
    assert.equal(w.observe('C', 100, ctx({ nowMs: IV })), 'ALERT', '3종목 불변인데 ALERT 가 아니다')
    assert.equal(w.observe('D', 100, ctx({ nowMs: IV * 3 })), null, 'ALERT 뒤 재발화')
    assert.equal(w.observe('A', 100, ctx({ nowMs: IV * 3 })), null, 'ALERT 뒤 재발화')

    // 간격 미만 쌍만 → null
    w = aw2Sw.createSessionWatch()
    for (const t of ['A', 'B', 'C']) w.observe(t, 100, ctx({ nowMs: 0 }))
    for (const t of ['A', 'B', 'C']) assert.equal(w.observe(t, 100, ctx({ nowMs: IV - 1 })), null, '간격 미만에서 판정했다')

    // 같은 종목 반복 → null
    w = aw2Sw.createSessionWatch()
    w.observe('A', 100, ctx({ nowMs: 0 }))
    for (let i = 1; i <= 5; i++) assert.equal(w.observe('A', 100, ctx({ nowMs: IV * i })), null, '종목 1건으로 단정했다')

    // 한 종목 증가 → 그날 LIVE · 이후 3종목 불변이어도 null
    w = aw2Sw.createSessionWatch()
    for (const t of ['X', 'A', 'B', 'C']) w.observe(t, 100, ctx({ nowMs: 0 }))
    assert.equal(w.observe('X', 101, ctx({ nowMs: IV })), null)
    for (const t of ['A', 'B', 'C']) assert.equal(w.observe(t, 100, ctx({ nowMs: IV })), null, '증가 뒤에도 경보했다')

    // PRE_AUCTION → null(관측도 안 한다) · listedHoliday → null
    w = aw2Sw.createSessionWatch()
    for (const t of ['A', 'B', 'C']) w.observe(t, 100, ctx({ phase: 'PRE_AUCTION', nowMs: 0 }))
    for (const t of ['A', 'B', 'C']) assert.equal(w.observe(t, 100, ctx({ phase: 'PRE_AUCTION', nowMs: IV })), null, '장외에서 판정했다')
    w = aw2Sw.createSessionWatch()
    for (const t of ['A', 'B', 'C']) w.observe(t, 100, ctx({ listedHoliday: true, nowMs: 0 }))
    for (const t of ['A', 'B', 'C']) assert.equal(w.observe(t, 100, ctx({ listedHoliday: true, nowMs: IV })), null, '오버라이드 날에 경보했다')

    // 결측·비수 → 관측 무시(0 으로 세탁하면 null↔null 이 CLOSED 가 된다)
    for (const bad of [null, NaN, '100', undefined, -1]) {
      w = aw2Sw.createSessionWatch()
      for (const t of ['A', 'B', 'C']) w.observe(t, bad, ctx({ nowMs: 0 }))
      for (const t of ['A', 'B', 'C']) assert.equal(w.observe(t, bad, ctx({ nowMs: IV })), null, `결측 ${String(bad)} 을 관측으로 쳤다`)
    }

    // 감소 → 재기준(그 시점부터 간격 재계산)
    w = aw2Sw.createSessionWatch()
    for (const t of ['A', 'B', 'C']) w.observe(t, 200, ctx({ nowMs: 0 }))
    w.observe('A', 150, ctx({ nowMs: IV })) // 감소 → A 기준 = (150, IV)
    w.observe('B', 200, ctx({ nowMs: IV }))
    assert.equal(w.observe('A', 150, ctx({ nowMs: IV * 2 - 1 })), null, '감소 뒤 간격을 재계산하지 않았다')
    assert.equal(w.observe('C', 200, ctx({ nowMs: IV * 2 - 1 })), null, 'A 가 아직 불변 확정 전인데 경보')
    assert.equal(w.observe('A', 150, ctx({ nowMs: IV * 2 })), 'ALERT', '재기준 뒤 불변이 경보로 이어지지 않았다')

    // 날짜 변경 리셋
    w = aw2Sw.createSessionWatch()
    for (const t of ['A', 'B', 'C']) w.observe(t, 100, ctx({ nowMs: 0 }))
    for (const t of ['A', 'B']) w.observe(t, 100, ctx({ nowMs: IV }))
    assert.equal(w.observe('C', 100, ctx({ isoDate: '2026-10-07', nowMs: IV })), null, '날짜가 바뀌었는데 어제 관측으로 판정했다')
    w = aw2Sw.createSessionWatch()
    w.observe('X', 1, ctx({ nowMs: 0 }))
    w.observe('X', 2, ctx({ nowMs: IV })) // 10-06 LIVE 확정
    for (const t of ['A', 'B', 'C']) w.observe(t, 100, ctx({ isoDate: '2026-10-07', nowMs: 0 }))
    const out = ['A', 'B', 'C'].map((t) => w.observe(t, 100, ctx({ isoDate: '2026-10-07', nowMs: IV })))
    assert.deepEqual(out, [null, null, 'ALERT'], '날짜가 바뀌어도 어제의 LIVE 확정이 남았다')

    // 거래정지 종목은 관측하지 않는다(개장일 거짓 경보 방지) · 모르면(undefined) 관측한다
    w = aw2Sw.createSessionWatch()
    for (const t of ['A', 'B', 'C']) w.observe(t, 100, ctx({ halted: true, nowMs: 0 }))
    for (const t of ['A', 'B', 'C']) assert.equal(w.observe(t, 100, ctx({ halted: true, nowMs: IV })), null, '거래정지 종목으로 경보했다')
    w = aw2Sw.createSessionWatch()
    for (const t of ['A', 'B', 'C']) w.observe(t, 100, ctx({ nowMs: 0 }))
    const hu = ['A', 'B', 'C'].map((t) => w.observe(t, 100, ctx({ halted: undefined, nowMs: IV })))
    assert.deepEqual(hu, [null, null, 'ALERT'], '거래정지 여부 미지를 정지로 접었다')

    // 휴장 실측 픽스처(2026-09-25 추석 · 스펙 §1.1 · 9시간 간격 동결)
    w = aw2Sw.createSessionWatch()
    const fx = [['005930', 20864376], ['000660', 2947714], ['035420', 1148820]]
    for (const [t, v] of fx) w.observe(t, v, ctx({ nowMs: 0 }))
    const r = fx.map(([t, v]) => w.observe(t, v, ctx({ nowMs: 9 * 3600_000 })))
    assert.deepEqual(r, [null, null, 'ALERT'], '휴장 실측 픽스처가 ALERT 가 아니다')
    assert.equal(aw2Sw.CLOSED_SUSPECT_MIN_TICKERS, 3)
  })

  check('G-AW2 ⓑ 공유 원천 — createSessionWatch 는 volumeVerdict·간격을 같은 파일에서 쓴다 · 사본 비교식 0 · import 0', () => {
    const s = aw2SwSrc.indexOf('export function createSessionWatch(')
    assert.ok(s >= 0, 'createSessionWatch 가 없다')
    const body = aw2SwSrc.slice(s)
    assert.ok(/volumeVerdict\(/.test(body), 'createSessionWatch 가 volumeVerdict 를 쓰지 않는다')
    assert.ok(/VOLUME_CHANGE_INTERVAL_MS/.test(body), 'createSessionWatch 가 간격 상수를 쓰지 않는다')
    assert.equal(arCount(body, /volume\s*(?:[<>]=?|===)\s*f\.volume|f\.volume\s*(?:[<>]=?|===)\s*volume/g), 0, '판정 비교식 사본이 있다')
    assert.equal(arCount(aw2SwSrc, /^\s*import\b/gm), 0, 'sessionWatch.mjs 에 import 가 있다')
    assert.equal(arCount(body, /\|\|\s*0|\?\?\s*0/g), 0, '결측 세탁이 있다')
  })

  check('G-AW2 ⓒ 위치 — daemon.mjs 의 observe 1건 · fetchPriceSafe 안 · price null 검사 뒤 · q.volume', () => {
    assert.equal(arCount(aw2Daemon, /sessionWatch\.observe\(/g), 1, 'observe 호출이 1건이 아니다')
    const s = aw2Daemon.indexOf('async function fetchPriceSafe(')
    const e = aw2Daemon.indexOf('\n}\n', s)
    assert.ok(s >= 0 && e > s, 'fetchPriceSafe 경계를 찾지 못했다')
    const body = aw2Daemon.slice(s, e)
    const o = body.indexOf('sessionWatch.observe(')
    const n = body.indexOf('q?.price == null')
    assert.ok(o >= 0, 'observe 가 fetchPriceSafe 밖이다')
    assert.ok(n >= 0 && n < o, 'observe 가 price null 검사 앞이다')
    assert.ok(/sessionWatch\.observe\(ticker, q\.volume,/.test(body), 'observe 인자가 q.volume 이 아니다')
    assert.ok(/halted: q\.status\?\.tempStop === 'Y'/.test(body), '거래정지 여부를 observe 에 넘기지 않는다')
    assert.ok(/^import \{[^}]*\bcreateSessionWatch\b[^}]*\} from '\.\/sessionWatch\.mjs'/m.test(aw2Daemon), 'createSessionWatch import 가 없다')
  })

  check('G-AW2 ⓓ 매매 무영향 — ALERT 분기·경보 함수에 흐름 제어·동결·주문·조회 0', () => {
    const s = aw2Daemon.indexOf("if (seen === 'ALERT') {")
    assert.ok(s >= 0, 'ALERT 분기를 찾지 못했다')
    const blk = aw2Daemon.slice(s, aw2Daemon.indexOf('\n      }\n', s))
    const f = aw2Daemon.indexOf('function alertSessionSuspect(')
    assert.ok(f >= 0, 'alertSessionSuspect 를 찾지 못했다')
    const fn = aw2Daemon.slice(f, aw2Daemon.indexOf('\n}\n', f))
    for (const [src, where] of [[blk, 'ALERT 분기'], [fn, 'alertSessionSuspect']]) {
      assert.equal(arCount(src, /\bcontinue\b|\breturn\b|\bbreak\b|entryFrozen|shutdownRequested|\bsell\(|\bbuy\(|getPrice\(/g), 0, `${where} 에 흐름 제어·주문·조회가 있다`)
    }
  })
}
// ---------------------------------------------------------------------------
// 후보 BE — 2단계 build-plan 시세 조회 일시 오류 1회 재시도
// ---------------------------------------------------------------------------
console.log('\n2단계 시세 조회 일시 오류 1회 재시도 (BE)')
{
  const beStub = (seq) => {
    const st = { calls: 0, sleeps: [] }
    st.getQuote = async (t) => {
      const x = seq[st.calls++]
      if (x instanceof Error) throw x
      return { ticker: t, price: x }
    }
    st.sleep = async (ms) => { st.sleeps.push(ms) }
    return st
  }
  const beTransient = (m) => Object.assign(new Error(m), { transient: true })

  await check('G-BE1 헬퍼 — 일시 1회 재시도 · 영구 즉시 throw · 두 번째 실패는 transient 비전파', async () => {
    // ⓐ 1회차 일시 → 2회차 성공
    let st = beStub([beTransient('KIS 현재가 조회 실패: 타임아웃 5000ms'), 101])
    const q = await getPriceRetryOnce('036540', st)
    assert.equal(q.price, 101, '두 번째 응답을 쓰지 않았다')
    assert.equal(st.calls, 2)
    assert.deepEqual(st.sleeps, [2000], '대기가 2000ms 1회가 아니다')
    // ⓑ 2회 모두 일시 → throw · 호출 2 · transient 비전파
    st = beStub([beTransient('a'), beTransient('KIS 현재가 조회 실패 (503): x')])
    await assert.rejects(getPriceRetryOnce('036540', st), (e) => {
      assert.notEqual(e.transient, true, '두 번째 실패가 transient 를 옮겼다(상위 이중 재시도)')
      assert.ok(e.message.startsWith('재시도 후 '), `메시지: ${e.message}`)
      return true
    })
    assert.equal(st.calls, 2, '3번째 호출이 나갔다')
    // ⓒ 영구 오류 → 호출 1 · 대기 0
    st = beStub([new Error('KIS 응답 오류: 시세 없음'), 1])
    await assert.rejects(getPriceRetryOnce('036540', st), /KIS 응답 오류/)
    assert.equal(st.calls, 1, '영구 오류를 재시도했다')
    assert.equal(st.sleeps.length, 0)
    // truthy 지만 true 가 아닌 값도 영구다(엄격 비교)
    st = beStub([Object.assign(new Error('x'), { transient: 'yes' }), 1])
    await assert.rejects(getPriceRetryOnce('036540', st))
    assert.equal(st.calls, 1, 'transient 판정이 엄격 비교가 아니다')
    // ⓓ 1회차 성공
    st = beStub([7])
    assert.equal((await getPriceRetryOnce('036540', st)).price, 7)
    assert.equal(st.calls, 1)
    assert.equal(st.sleeps.length, 0)
  })

  check('G-BE2 quote.mjs 태깅 — fetch reject·5xx 만 transient · 4xx·rt_cd 는 아님 (fetch 스텁 · 토큰 캐시 격리)', () => {
    // 자식 프로세스에서 돈다 — 토큰 캐시(os.tmpdir()/kis-token-cache.json)를 임시 디렉터리로
    // 격리하고 `globalThis.fetch` 를 스텁한다. 실 KIS 호출 0건(`.invalid` 도메인).
    const tmp = mkdtempSync(join(tmpdir(), 'be2-'))
    const quoteUrl = pathToFileURL(join(REPO_ROOT_PATH, 'engine', 'kis', 'quote.mjs')).href
    const script =
      `const m = await import(${JSON.stringify(quoteUrl)})\n` +
      'let mode\n' +
      'globalThis.fetch = async (u) => {\n' +
      "  if (String(u).includes('/oauth2/tokenP')) return new Response(JSON.stringify({ access_token: 'tk', expires_in: 86400 }), { status: 200 })\n" +
      "  if (mode === 'timeout') throw new DOMException('signal timed out', 'TimeoutError')\n" +
      "  if (mode === '503') return new Response('busy', { status: 503 })\n" +
      "  if (mode === '400') return new Response('bad', { status: 400 })\n" +
      "  return new Response(JSON.stringify({ rt_cd: '1', msg1: '종목 없음' }), { status: 200 })\n" +
      '}\n' +
      'const out = {}\n' +
      "for (const k of ['timeout', '503', '400', 'rt']) {\n" +
      '  mode = k\n' +
      "  try { await m.getPrice('005930'); out[k] = 'resolved' } catch (e) { out[k] = { t: e.transient ?? null, msg: e.message } }\n" +
      '}\n' +
      'console.log(JSON.stringify(out))\n'
    try {
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        env: {
          ...process.env,
          TEMP: tmp, TMP: tmp, TMPDIR: tmp,
          KIS_BASE_URL: 'https://be2-gate.invalid',
          KIS_APP_KEY: 'BE2GATEKEY0000', KIS_APP_SECRET: 'BE2GATESECRET0000',
          KIS_RATE_LIMIT_PER_SEC: '0.8',
        },
        encoding: 'utf8',
        timeout: 30_000,
      })
      assert.equal(r.status, 0, `자식 실패: ${r.stdout}${r.stderr}`)
      const out = JSON.parse(r.stdout.trim().split('\n').pop())
      assert.equal(out.timeout.t, true, `타임아웃이 transient 가 아니다: ${JSON.stringify(out.timeout)}`)
      assert.match(out.timeout.msg, /^KIS 현재가 조회 실패: 타임아웃 \d+ms$/, '타임아웃 메시지가 바뀌었다')
      assert.equal(out['503'].t, true, `503 이 transient 가 아니다: ${JSON.stringify(out['503'])}`)
      assert.notEqual(out['400'].t, true, '400 이 transient 로 태깅됐다')
      assert.notEqual(out.rt.t, true, 'rt_cd 오류가 transient 로 태깅됐다')
      assert.match(out.rt.msg, /^KIS 응답 오류: 종목 없음$/)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  check('G-BE3 배선 — build-plan 호출부 2곳이 헬퍼 경유 · 데몬 무접촉 · 메시지 기반 판정 0', () => {
    const bp = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'build-plan.mjs'), 'utf8').replace(/\r\n/g, '\n')
    const start = bp.indexOf('export async function getPriceRetryOnce(')
    assert.ok(start >= 0, '헬퍼 정의를 찾지 못했다')
    const end = bp.indexOf('\n}\n', start)
    assert.ok(end > start, '헬퍼 본문 끝을 찾지 못했다')
    const body = bp.slice(start, end)
    const outside = bp.slice(0, start) + bp.slice(end)
    assert.ok((outside.match(/await getPriceRetryOnce\(ticker\)/g) ?? []).length >= 2, '헬퍼 호출이 2곳 미만이다')
    assert.equal((outside.match(/await getPrice\(/g) ?? []).length, 0, 'build-plan 에 getPrice 직접 호출이 남았다')
    // 기본 sleep 의 `setTimeout(` 만 빼고 잰다 — 그 외 timeout 낱말은 메시지 파싱의 흔적이다.
    assert.ok(!/타임아웃|timeout/i.test(body.replaceAll('setTimeout(', '')), '헬퍼가 메시지로 재시도를 판정한다')
    assert.ok(body.includes('?.transient !== true'), '헬퍼 판정이 transient 엄격 비교가 아니다')
    const daemon = readFileSync(join(REPO_ROOT_PATH, 'engine', 'daemon.mjs'), 'utf8')
    assert.ok(!/transient|getPriceRetryOnce/.test(daemon), 'daemon.mjs 에 재시도·transient 사본이 생겼다')
  })

  // BE-2 — apply-plan 가격 검증. 실행 규약은 G-AG12 그대로(agRunApply: 임시 STOCK_ROOT · 스텁 KIS ·
  //   --no-cash-check · 새틀라이트만). 통과 판정 = 관리종목 시세로 "가드 뒤 상태 게이트 도달".
  //   ★ 요청 수는 **스텁 서버가 받은 수**로 잰다 — 출력만 보면 스텁이 503 을 무시해도 초록이다.
  const beLive = { ...agDeadQuote(68_600), stck_oprc: '68600', acml_vol: '0', mang_issu_cls_code: 'Y' }
  await check('G-BE4 apply-plan 주입 — 503 1회는 재시도로 통과 · 2회는 거부 · 영구 오류는 재시도 0', async () => {
    // ⓐ 1번째 503 → 2번째 정상
    const a = await agRunApply((t, n) => (t !== '005930' ? null : n === 1 ? { __httpStatus: 503 } : beLive))
    assert.equal(a.quoteHits.get('005930'), 2, `ⓐ 시세 요청이 2회가 아니다 (${a.quoteHits.get('005930')}): ${a.out.slice(-1500)}`)
    assert.doesNotMatch(a.out, /시세 조회 실패/, `ⓐ 일시 오류 1회로 거부됐다: ${a.out.slice(-1500)}`)
    assert.match(a.out, /관리종목/, `ⓐ 재시도 응답으로 상태 게이트에 도달하지 못했다: ${a.out.slice(-1500)}`)
    // ⓑ 2번 모두 503 → 계획 전체 거부 · 3번째 요청 없음
    const b = await agRunApply((t) => (t === '005930' ? { __httpStatus: 503 } : null))
    assert.equal(b.code, 1, `ⓑ exit 1 이 아니다 (실측 ${b.code}): ${b.out.slice(-1500)}`)
    assert.match(b.out, /시세 조회 실패: 재시도 후/, `ⓑ 거부 사유가 없다: ${b.out.slice(-1500)}`)
    assert.equal(b.quoteHits.get('005930'), 2, `ⓑ 시세 요청이 2회가 아니다 (${b.quoteHits.get('005930')})`)
    assert.equal(b.saved, false, 'ⓑ plan 파일이 저장됐다')
    // ⓒ rt_cd '1'(스텁 미등록 = 영구) → 재시도 0
    const c = await agRunApply(() => null)
    assert.equal(c.code, 1, `ⓒ exit 1 이 아니다 (실측 ${c.code}): ${c.out.slice(-1500)}`)
    assert.match(c.out, /시세 조회 실패/, `ⓒ 거부 사유가 없다: ${c.out.slice(-1500)}`)
    assert.doesNotMatch(c.out, /재시도 후/, 'ⓒ 영구 오류를 재시도했다')
    assert.equal(c.quoteHits.get('005930'), 1, `ⓒ 시세 요청이 1회가 아니다 (${c.quoteHits.get('005930')})`)
  })

  check('G-BE5 배선 — apply-plan 호출부 1곳이 build-plan 헬퍼 경유 · 헬퍼 정의는 리포 1벌', () => {
    // ⓐ agApplyCode 는 주석 제거본이다(AG T2 에서 읽었다)
    assert.equal((agApplyCode.match(/await getPrice\(/g) ?? []).length, 0, 'apply-plan 에 getPrice 직접 호출이 남았다')
    assert.equal((agApplyCode.match(/getPriceRetryOnce\(/g) ?? []).length, 1, 'apply-plan 의 헬퍼 호출이 1건이 아니다')
    assert.match(
      agApplyCode,
      /import \{[^}]*\bgetPriceRetryOnce\b[^}]*\} from '\.\/build-plan\.mjs'/,
      'apply-plan 이 헬퍼를 build-plan 에서 import 하지 않는다',
    )
    // ⓑ 정의 1벌 — 게이트 자신(test-gate.mjs)은 문자열로 정의를 인용하므로 뺀다.
    const defs = []
    for (const dir of ['scripts', 'engine']) {
      for (const f of readdirSync(join(REPO_ROOT_PATH, dir), { recursive: true })) {
        if (!String(f).endsWith('.mjs') || String(f).endsWith('test-gate.mjs')) continue
        const code = agStripComments(readFileSync(join(REPO_ROOT_PATH, dir, String(f)), 'utf8'))
        const n = (code.match(/\bfunction\s+getPriceRetryOnce\b|\bgetPriceRetryOnce\s*=[^=]/g) ?? []).length
        for (let k = 0; k < n; k++) defs.push(join(dir, String(f)))
      }
    }
    assert.deepEqual(defs, [join('scripts', 'build-plan.mjs')], `헬퍼 정의가 1벌이 아니다: ${defs.join(', ')}`)
    // ⓒ 데몬 0건은 G-BE3 가 잰다(중복 단언 없음).
  })
}

// ---------------------------------------------------------------------------
// 후보 BI — 포착 종목 캔들 캐시(1단계 D봉 병합) · watchlist.strategy_key 미러 (G-BI1~4·6)
//
// ⚠️ `gbi1Case`·`gbi2Src`·`gbi3` 는 **자기완결 함수**다 — G-BI1·G-BI6 이 `toString()` 으로 자식
//    프로세스에 옮겨 원본·역주입 사본에 똑같이 돌린다. 바깥 식별자를 참조하지 마라.
//    G-BI1 이 자식인 이유: `paths.mjs` 의 DATA_ROOT 는 프로세스당 1회 계산이라 빈 STOCK_ROOT 가
//    필요한 캐시 쓰기 검증은 이 프로세스 안에서 할 수 없다.
// ---------------------------------------------------------------------------

async function gbi1Case(mod, part, { assert, fs, join, root }) {
  const dir = join(root, 'state', 'candles')
  const DAY = 86_400_000
  const T = Date.UTC(2026, 8, 29)
  const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '')
  const bar = (ms, c = 1000) => ({ date: ymdOf(ms), open: c, high: c + 1, low: c - 1, close: c, volume: 10 })
  const bars = (n, endMs, c) => Array.from({ length: n }, (_, k) => bar(endMs - (n - 1 - k) * DAY, c))
  const seed = (ticker, content) => {
    fs.mkdirSync(dir, { recursive: true })
    const p = join(dir, `${ticker}.json`)
    fs.writeFileSync(p, typeof content === 'string' ? content : JSON.stringify(content, null, 2))
    return p
  }
  const readF = (ticker) => JSON.parse(fs.readFileSync(join(dir, `${ticker}.json`), 'utf8'))
  if (part === 'a') {
    assert.equal(fs.existsSync(join(root, 'state')), false, 'ⓐ 빈 루트에서 시작해야 한다(state 선행 생성 금지)')
    const input = bars(5, T - DAY)
    assert.deepEqual(mod.cacheDailyCandles('005930', '삼성전자', input), { written: true, reason: 'written' })
    const f = readF('005930')
    assert.deepEqual(Object.keys(f.periods), ['D'], 'ⓐ periods 키가 D 하나가 아니다')
    assert.equal(f.periods.D.length, input.length, 'ⓐ 봉 수 ≠ 입력 수')
    assert.equal(f.ticker, '005930')
    assert.equal(f.name, '삼성전자')
    assert.deepEqual(fs.readdirSync(dir), ['005930.json'], 'ⓐ tmp 잔여물이 남았다')
  }
  if (part === 'b') {
    const W = bars(3, T, 7)
    const M = bars(2, T, 9)
    const oldD = bars(10, T) // 마지막 = 오늘(장후 정산이 이미 받은 봉)
    seed('000660', { ticker: '000660', name: '하이닉스', updatedAt: 'x', periods: { D: oldD, W, M } })
    const past = bar(T - 30 * DAY, 555) // 기존 D 에 없는 과거 날짜
    const r = mod.cacheDailyCandles('000660', '다른이름', [past, ...bars(5, T - DAY)])
    assert.equal(r.reason, 'written', `ⓑ 기록되지 않았다 (${r.reason})`)
    const f = readF('000660')
    assert.deepEqual(f.periods.W, W, 'ⓑ W 가 보존되지 않았다')
    assert.deepEqual(f.periods.M, M, 'ⓑ M 이 보존되지 않았다')
    assert.equal(f.periods.D.at(-1).date, ymdOf(T), 'ⓑ 오늘 봉이 지워졌다')
    assert.ok(f.periods.D.some((c) => c.date === past.date), 'ⓑ 새 과거 봉이 병합되지 않았다')
    assert.equal(f.name, '하이닉스', 'ⓑ 기존 name 이 이겨야 한다')
  }
  if (part === 'c') {
    const p = seed('035720', { ticker: '035720', name: '카카오', updatedAt: 'x', periods: { D: bars(10, T), W: [] } })
    const before = fs.readFileSync(p)
    assert.deepEqual(mod.cacheDailyCandles('035720', '카카오', bars(5, T - DAY)), { written: false, reason: 'unchanged' })
    assert.ok(fs.readFileSync(p).equals(before), 'ⓒ 새 정보가 없는데 파일이 바뀌었다')
  }
  if (part === 'd') {
    seed('051910', { ticker: '051910', name: 'LG화학', updatedAt: 'x', periods: { D: bars(100, T - DAY) } })
    assert.equal(mod.cacheDailyCandles('051910', 'LG화학', bars(251, T - DAY)).reason, 'written')
    assert.equal(readF('051910').periods.D.length, 251, 'ⓓ 100봉 + 251봉 → 251봉이 아니다')
  }
  if (part === 'e') {
    const p = seed('207940', '{ "periods": { "W": [1], "M": [2] ')
    const before = fs.readFileSync(p)
    assert.deepEqual(mod.cacheDailyCandles('207940', 'x', bars(5, T - DAY)), { written: false, reason: 'read-failed' })
    assert.ok(fs.readFileSync(p).equals(before), 'ⓔ 판독 실패 파일을 덮었다(W·M 유실)')
  }
  if (part === 'f') {
    assert.equal(mod.cacheDailyCandles('005380', 'x', []).reason, 'empty')
    assert.equal(mod.cacheDailyCandles('005380', 'x', null).reason, 'empty')
    assert.equal(mod.cacheDailyCandles('12345', 'x', bars(3, T - DAY)).reason, 'bad-ticker')
    assert.equal(mod.cacheDailyCandles('../x', 'x', bars(3, T - DAY)).reason, 'bad-ticker')
    assert.equal(mod.cacheDailyCandles(5930, 'x', bars(3, T - DAY)).reason, 'bad-ticker')
    assert.equal(fs.existsSync(join(root, 'state')), false, 'ⓕ 파일을 만들었다')
  }
  if (part === 'g') {
    fs.mkdirSync(join(root, 'state'), { recursive: true })
    fs.writeFileSync(join(root, 'state', 'candles'), 'not-a-dir')
    assert.deepEqual(mod.cacheDailyCandles('005930', 'x', bars(3, T - DAY)), { written: false, reason: 'write-failed' })
    assert.equal(fs.readFileSync(join(root, 'state', 'candles'), 'utf8'), 'not-a-dir')
  }
}

function gbi2Src(src, assert) {
  // 함수 경계는 **진짜 줄바꿈** · CRLF 체크아웃도 같은 경계가 되게 LF 로 접는다.
  const s = src.replace(/\r\n/g, '\n')
  const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  const body = (sig) => {
    const i = s.indexOf(sig)
    const j = s.indexOf('\n}\n', i)
    assert.ok(i >= 0 && j > i, `${sig} 본문 경계를 찾지 못했다`)
    return strip(s.slice(i, j))
  }
  // ⓑ enrich·fetchCandlesResilient 는 파일을 쓰지 않는다(게이트가 직접 부른다)
  for (const sig of ['async function enrich(', 'async function fetchCandlesResilient(']) {
    assert.doesNotMatch(body(sig), /cacheDailyCandles|writeFileSync|writeJSON/, `ⓑ ${sig} 안에서 파일을 쓴다`)
  }
  // ⓐ main — stdout 뒤 · 워밍 앞 · try 안 · 호출 1건
  const m = body('async function main(')
  const iOut = m.indexOf('process.stdout.write(JSON.stringify(out')
  const iCache = m.indexOf('cacheDailyCandles(')
  const iWarm = m.indexOf('warmFundamentals(')
  assert.ok(iOut >= 0, 'ⓐ main 에 stdout 산출물 쓰기가 없다')
  assert.ok(iCache > iOut, 'ⓐ 캐시 호출이 stdout 산출물 뒤가 아니다')
  assert.ok(iWarm > iCache, 'ⓐ 캐시 호출이 재무 워밍 앞이 아니다')
  assert.equal(m.split('cacheDailyCandles(').length - 1, 1, 'ⓐ main 의 캐시 호출이 1건이 아니다')
  const iTry = m.lastIndexOf('try {', iCache)
  const iCatch = m.indexOf('} catch', iCache)
  assert.ok(iTry > iOut && iCatch > iCache && iCatch < iWarm, 'ⓐ 캐시 호출이 자기 try 안에 있지 않다')
  // ⓓ 캐시 블록 KIS +0 · 대상은 top 뿐(pools 로 넓히지 마라)
  assert.doesNotMatch(m.slice(iTry, iCatch), /fetchSeries|getCandles/, 'ⓓ 캐시 블록이 KIS 를 부른다')
  assert.match(m.slice(iTry, iCatch), /for \(const c of top\)/, '캐시 대상이 top 이 아니다')
}

function gbi3(map, assert) {
  const V = map.WATCHLIST_STRATEGY_KEY_SCHEMA_VERSION
  assert.ok(Number.isInteger(V) && V > 0, `상수가 양의 정수가 아니다 (${V})`)
  const PLAN = {
    candidates: [
      { ticker: '035720', strategyKey: 'trend-pullback', strategyTag: 'UPTREND · 20일선 +2.1%' },
      { ticker: '000660', strategyTag: 'UPTREND' },
    ],
  }
  const a = map.watchlistRows(PLAN, false, V)
  assert.equal(a[0].strategy_key, 'trend-pullback', 'v 이상에서 strategy_key 가 실리지 않는다')
  assert.ok('strategy_key' in a[1] && a[1].strategy_key === null, 'strategyKey 없는 후보가 null 이 아니다')
  assert.equal(a[0].strategy_tag, 'UPTREND · 20일선 +2.1%', 'strategy_tag 매핑이 바뀌었다')
  assert.equal(map.watchlistRows(PLAN, false, V + 1)[0].strategy_key, 'trend-pullback')
  for (const [label, rows] of [
    ['v-1', map.watchlistRows(PLAN, false, V - 1)],
    ['인자 생략', map.watchlistRows(PLAN, false)],
  ]) {
    for (const r of rows) assert.equal('strategy_key' in r, false, `${label} 인데 strategy_key 키가 있다 — 미적용 DB 에서 drain 정지`)
  }
}

const gbiRepoUrl = pathToFileURL(REPO_ROOT_PATH).href.replace(/\/$/, '')

/**
 * 자식 프로세스 1회 — 빈 STOCK_ROOT · `modRel` 원본(또는 `mutated` 사본)을 import 해 `fnSrc` 를 돈다.
 * 판정은 **exit code** 로만 한다(출력 grep 은 거짓 양성).
 */
function gbiChild(fnSrc, modRel, part, mutated = null) {
  const root = mkdtempSync(join(tmpdir(), 'gbi-'))
  const work = mkdtempSync(join(tmpdir(), 'gbi-w-'))
  try {
    let modUrl = `${gbiRepoUrl}/${modRel}`
    if (mutated != null) {
      const base = `${gbiRepoUrl}/${modRel.split('/').slice(0, -1).join('/')}/`
      const copy = join(work, 'mod.mjs')
      writeFileSync(
        copy,
        mutated.replace(/from '\.\.\//g, `from '${new URL('../', base).href}`).replace(/from '\.\//g, `from '${base}`),
      )
      modUrl = pathToFileURL(copy).href
    }
    const runner = join(work, 'run.mjs')
    writeFileSync(
      runner,
      `import assert from 'node:assert/strict'\n` +
        `import * as fs from 'node:fs'\n` +
        `import { join } from 'node:path'\n` +
        `import * as mod from ${JSON.stringify(modUrl)}\n` +
        `const fn = ${fnSrc}\n` +
        `await fn(mod, ${JSON.stringify(part)}, { assert, fs, join, root: ${JSON.stringify(root)} })\n`,
    )
    const r = spawnSync(process.execPath, [runner], {
      env: { ...process.env, STOCK_ROOT: root },
      encoding: 'utf8',
      timeout: 30_000,
    })
    return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(work, { recursive: true, force: true })
  }
}
// gbi3·gbi2Src 를 같은 러너 모양으로 감싼다.
const gbi3Runner = `async (mod, _part, { assert }) => (${gbi3.toString()})(mod, assert)`
const gbi2Runner = (src) => `async (_mod, _part, { assert }) => (${gbi2Src.toString()})(${JSON.stringify(src)}, assert)`

console.log('\n후보 BI — 포착 종목 캔들 캐시 · watchlist.strategy_key (G-BI1~4·6)')

const gbiFetchSrc = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'fetch-candles.mjs'), 'utf8').replace(/\r\n/g, '\n')
const gbiScreenSrc = readFileSync(join(REPO_ROOT_PATH, 'scripts', 'screen-candidates.mjs'), 'utf8').replace(/\r\n/g, '\n')
const gbiMapSrc = readFileSync(join(REPO_ROOT_PATH, 'engine', 'mirror', 'map.mjs'), 'utf8').replace(/\r\n/g, '\n')
const GBI_MAP = await import('../engine/mirror/map.mjs')

check('G-BI1 cacheDailyCandles 병합 규약 (ⓐ부재 ⓑW·M 보존 ⓒ변화없음 ⓓ251 ⓔ판독실패 무접촉 ⓕ입력거부 ⓖ쓰기실패)', () => {
  for (const part of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) {
    const r = gbiChild(gbi1Case.toString(), 'scripts/fetch-candles.mjs', part)
    assert.equal(r.status, 0, `${part} 실패:\n${r.out}`)
  }
})

await check('G-BI2 1단계 배선 — ⓐ위치 ⓑenrich 무쓰기 ⓒsink 값·KIS +0 ⓓ캐시 블록 KIS 0', async () => {
  gbi2Src(gbiScreenSrc, assert)
  // ⓒ 값 — mock fetchFn. to 를 존중하고 창당 100건 상한(KIS 흉내).
  const DAY = 86_400_000
  const T = Date.UTC(2026, 8, 29)
  const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '')
  const msOf = (s) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8)))
  let calls = 0
  const fetchFn = async (_t, { from, to }) => {
    calls += 1
    const out = []
    for (let ms = msOf(from); ms <= Math.min(msOf(to), T - DAY); ms += DAY) {
      const c = 1000 + (ms - Date.UTC(2025, 0, 1)) / DAY
      out.push({ date: ymdOf(ms), open: c, high: c + 1, low: c - 3, close: c, volume: 100000 })
    }
    return out.slice(-100)
  }
  const cand = { ticker: '036540', name: 'G-BI2', price: 12000, tradeValueRaw: 1000 }
  calls = 0
  const plain = await SCREEN.enrich(cand, { fetchFn, today: new Date(T) })
  const plainCalls = calls
  calls = 0
  const sink = new Map()
  const withSink = await SCREEN.enrich(cand, { fetchFn, today: new Date(T), sink })
  assert.equal(calls, plainCalls, `sink 가 KIS 호출 수를 바꿨다 (${plainCalls} → ${calls})`)
  assert.deepStrictEqual(withSink, plain, 'sink 가 반환 객체를 바꿨다')
  assert.equal('candles' in withSink, false, '반환 객체에 봉 배열이 실렸다')
  const got = await SCREEN.fetchCandlesResilient(cand.ticker, fetchFn, new Date(T))
  assert.ok(got.length > 0, 'mock 이 봉을 주지 않았다(픽스처 결함)')
  assert.equal(sink.get(cand.ticker)?.length, got.length, 'sink 봉 수 ≠ 받은 봉 수')
  assert.ok(!Object.values(withSink).some((v) => Array.isArray(v) && v.length === got.length), '반환 객체에 봉 배열이 실렸다')
})

check('G-BI3 미러 버전 가드 — v 이상만 strategy_key · 미만·생략은 키 부재 · 부재 후보는 null', () => {
  gbi3(GBI_MAP, assert)
})

check('G-BI4 마이그레이션·배선 — 1개 · 번호 = 상수 · 연속 번호 · FK/not null/default/check 0 · markWatchlist 배선', () => {
  const migDir = join(REPO_ROOT_PATH, 'supabase', 'migrations')
  const files = readdirSync(migDir).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort()
  const mine = files.filter((f) => f.endsWith('_watchlist_strategy_key.sql'))
  assert.equal(mine.length, 1, `*_watchlist_strategy_key.sql 이 1개가 아니다: ${mine.join(', ')}`)
  const n = Number(mine[0].slice(0, 4))
  assert.equal(n, GBI_MAP.WATCHLIST_STRATEGY_KEY_SCHEMA_VERSION, `파일 번호(${n}) ≠ 상수`)
  // 건너뛰기·중복 없음 — 번호가 1..N 연속이어야 한다.
  const nums = files.map((f) => Number(f.slice(0, 4)))
  assert.deepEqual(nums, nums.map((_, i) => i + 1), `마이그레이션 번호가 연속이 아니다: ${nums.join(',')}`)
  // 주석(`--`)을 뺀 본문만 잰다 — 금지 이유를 적은 주석이 헛빨강을 내지 않게.
  const sql = readFileSync(join(migDir, mine[0]), 'utf8').replace(/--.*$/gm, '')
  assert.match(sql, /add column if not exists strategy_key text\s*;/i)
  assert.doesNotMatch(sql, /references|not null|default|check/i, 'FK·not null·default·check 금지')
  assert.match(sql, new RegExp(`insert into public\\.schema_version \\(version\\) values \\(${n}\\) on conflict do nothing`))
  const idx = readFileSync(join(REPO_ROOT_PATH, 'engine', 'mirror', 'index.mjs'), 'utf8').replace(/\r\n/g, '\n')
  const i = idx.indexOf('export function markWatchlist(')
  const j = idx.indexOf('\n}\n', i)
  assert.ok(i >= 0 && j > i, 'markWatchlist 본문 경계를 찾지 못했다')
  assert.match(idx.slice(i, j), /watchlistRows\(plan, state\.dryRun, state\.schemaVersion\)/, 'markWatchlist 가 schemaVersion 을 넘기지 않는다')
})

check('G-BI6 역주입 — ①periods 스프레드 ②3분기 판독 ③버전 가드 ④enrich 안 호출 → 해당 게이트 빨강 (exit code 로만)', () => {
  const spreadNeedle = 'periods: { ...(prev?.periods ?? {}), D: mergedD },'
  const readRe = /  let prev = null\n  if \(existsSync\(path\)\) \{[\s\S]*?\n  \}\n(?=  const prevD)/
  const guardNeedle = 'schemaVersion >= WATCHLIST_STRATEGY_KEY_SCHEMA_VERSION ? { strategy_key'
  const callNeedle = '      const r = cacheDailyCandles(c.ticker, c.name, sink.get(c.ticker))\n'
  const sinkNeedle = '  if (sink instanceof Map && candles.length > 0) sink.set(candidate.ticker, candles)\n'
  const m1 = gbiFetchSrc.replace(spreadNeedle, 'periods: { D: mergedD },')
  const m2 = gbiFetchSrc.replace(readRe, '  const prev = readCandleFile(ticker)\n')
  const m3 = gbiMapSrc.replace(guardNeedle, 'true ? { strategy_key')
  const m4 = gbiScreenSrc
    .replace(callNeedle, "      const r = { written: false, reason: 'moved' }\n")
    .replace(sinkNeedle, `${sinkNeedle}  cacheDailyCandles(candidate.ticker, candidate.name, candles)\n`)
  // no-op 가드 — 치환이 빗나가면 사본 = 원본이라 "빨강 기대" 가 거짓 근거가 된다.
  assert.notEqual(m1, gbiFetchSrc, '① 치환 실패')
  assert.notEqual(m2, gbiFetchSrc, '② 치환 실패')
  assert.notEqual(m3, gbiMapSrc, '③ 치환 실패')
  assert.ok(gbiScreenSrc.includes(callNeedle) && gbiScreenSrc.includes(sinkNeedle), '④ 치환 대상이 원본에 없다')
  // 대조군 — 원본 사본은 초록이어야 러너가 멀쩡하다는 근거가 선다.
  const cases = (srcs) => [
    [gbi1Case.toString(), 'scripts/fetch-candles.mjs', 'b', srcs[0]],
    [gbi1Case.toString(), 'scripts/fetch-candles.mjs', 'e', srcs[1]],
    [gbi3Runner, 'engine/mirror/map.mjs', '-', srcs[2]],
    [gbi2Runner(srcs[3]), 'engine/mirror/map.mjs', '-', null],
  ]
  const labels = ['① periods: { D } → G-BI1 ⓑ', '② readCandleFile 로 접기 → G-BI1 ⓔ', '③ 버전 가드 제거 → G-BI3', '④ enrich 안 호출 → G-BI2 ⓑ']
  cases([gbiFetchSrc, gbiFetchSrc, gbiMapSrc, gbiScreenSrc]).forEach(([fn, rel, part, src], k) => {
    const r = gbiChild(fn, rel, part, src)
    assert.equal(r.status, 0, `대조군 ${labels[k]} 이 빨강이다 — 러너가 망가졌다:\n${r.out}`)
  })
  cases([m1, m2, m3, m4]).forEach(([fn, rel, part, src], k) => {
    const r = gbiChild(fn, rel, part, src)
    assert.notEqual(r.status, 0, `${labels[k]} 사본에서 게이트가 초록이다 — 게이트가 죽었다`)
  })
})

// 스펙 BI — 표시 2트리: 전략 이름 (`strategyDisplayName` · 포착 목록·상세 배지 · 보유 상세 배지 Q2)

console.log('\n스펙 BI — 표시 2트리: 전략 이름 (G-BI5)')

check(
  'G-BI5 소스 — strategyDisplayName 트리당 1개 · 두 BoardDetail·PortfolioBoard 호출 · 보유 배지 원문 렌더 0건(Q2) · 새 쿼리·IPC 0증가',
  () => {
    const biCollectFiles = (root, exts) => {
      const out = []
      for (const f of readdirSync(root, { recursive: true })) {
        const rel = String(f)
        if (!exts.some((e) => rel.endsWith(e))) continue
        out.push(join(root, rel))
      }
      return out
    }

    const biTrees = {
      web: join(REPO_ROOT_PATH, 'frontend', 'src'),
      gui: join(REPO_ROOT_PATH, 'gui', 'renderer', 'src'),
    }

    for (const [label, root] of Object.entries(biTrees)) {
      const files = biCollectFiles(root, ['.ts', '.tsx'])

      // ① 정의는 트리마다 정확히 1개 — 함수 경계 구분자는 진짜 줄바꿈(`\n}\n`).
      let defCount = 0
      let defBody = ''
      for (const f of files) {
        const code = readFileSync(f, 'utf8')
        const idx = code.indexOf('export function strategyDisplayName(')
        if (idx < 0) continue
        defCount++
        const end = code.indexOf('\n}\n', idx)
        assert.ok(end > idx, `${label}: strategyDisplayName 본문 끝을 찾지 못했다 (${f})`)
        defBody = code.slice(idx, end)
      }
      assert.equal(defCount, 1, `${label}: strategyDisplayName 정의가 1개가 아니다 (실측 ${defCount})`)
      assert.ok(defBody.includes('display_name'), `${label}: 정의 본문에 display_name 참조가 없다`)
      assert.match(defBody, /:\s*key\b/, `${label}: 정의 본문에 키 원문 폴백이 없다`)

      // ② 두 BoardDetail·PortfolioBoard 가 호출한다
      const boardDetailFile = files.find((f) => f.endsWith(`${sep}BoardDetail.tsx`))
      const portfolioBoardFile = files.find((f) => f.endsWith(`${sep}PortfolioBoard.tsx`))
      assert.ok(boardDetailFile, `${label}: BoardDetail.tsx 를 찾지 못했다`)
      assert.ok(portfolioBoardFile, `${label}: PortfolioBoard.tsx 를 찾지 못했다`)
      const bdCode = readFileSync(boardDetailFile, 'utf8')
      const pbCode = readFileSync(portfolioBoardFile, 'utf8')
      assert.match(bdCode, /\bstrategyDisplayName\(/, `${label}: BoardDetail 이 strategyDisplayName 을 호출하지 않는다`)
      assert.match(pbCode, /\bstrategyDisplayName\(/, `${label}: PortfolioBoard 가 strategyDisplayName 을 호출하지 않는다`)

      // ③ 보유 상세 배지(Q2 확정) — `strategyDisplayName(p.strategy_key` 로 렌더 · 원문 렌더 0건
      assert.match(
        bdCode,
        /strategyDisplayName\(p\.strategy_key/,
        `${label}: 보유 배지가 strategyDisplayName(p.strategy_key 로 렌더하지 않는다`,
      )
      assert.equal(
        (bdCode.match(/>\{p\.strategy_key\}</g) ?? []).length,
        0,
        `${label}: 보유 배지에 strategy_key 원문 렌더가 남아 있다`,
      )
    }

    // ④ strategies 원천 경로 0증가 — 웹은 `.from('strategies')`(useOperatingRules),
    //   GUI 는 `selectRows(..., 'strategies', ...)`(gui/main/operatingRules.ts) 각 1건뿐이다.
    //   ⛔ 전체 IPC 채널 수 고정 단언을 두지 마라 — BI 와 무관한 채널 추가에 헛빨강이 난다(리뷰 권고).
    let fromStrategiesCount = 0
    let selectStrategiesCount = 0
    for (const root of [biTrees.web, biTrees.gui, join(REPO_ROOT_PATH, 'gui', 'main')]) {
      for (const f of biCollectFiles(root, ['.ts', '.tsx'])) {
        const code = readFileSync(f, 'utf8')
        fromStrategiesCount += (code.match(/\.from\(['"]strategies['"]\)/g) ?? []).length
        selectStrategiesCount += (code.match(/selectRows(?:<[^>]*>)?\([^,]+,\s*['"]strategies['"]/g) ?? []).length
      }
    }
    assert.equal(fromStrategiesCount, 1, `웹 from('strategies') 쿼리가 늘었다 (실측 ${fromStrategiesCount}건, 기존 1건)`)
    assert.equal(selectStrategiesCount, 1, `GUI selectRows('strategies') 경로가 늘었다 (실측 ${selectStrategiesCount}건, 기존 1건)`)
  },
)

// ---------------------------------------------------------------------------
// 후보 BB — 다른 PC 데몬이 살아 있으면 기동하지 않는다 · 판독 실패는 통과 · 경합은 claim 이 닫는다 (G-BB1)
// ---------------------------------------------------------------------------
console.log('\n후보 BB — 다른 PC 데몬 기동 차단 (G-BB1)')
{
  const bb = await import('../engine/hostGuard.mjs')
  const bbMap = await import('../engine/mirror/map.mjs')
  const bbRead = (...p) => readFileSync(join(REPO_ROOT_PATH, ...p), 'utf8').replace(/\r\n/g, '\n')
  const bbSrc = bbRead('engine', 'hostGuard.mjs')
  const bbDaemon = bbRead('engine', 'daemon.mjs')
  const ME = '11111111-1111-4111-8111-111111111111'
  const OTHER = '22222222-2222-4222-8222-222222222222'
  const NOW = Date.parse('2026-10-05T00:05:00.000Z')
  const iso = (ms) => new Date(ms).toISOString()
  const hb = (over = {}) => ({
    id: 1,
    running: true,
    last_seen_at: iso(NOW - 10_000),
    host_id: OTHER,
    pid: 4242,
    started_at: iso(NOW - 60_000),
    ...over,
  })
  const decide = (row) => bb.decideRemoteDaemon({ row, myHostId: ME, nowMs: NOW }).code
  const CFG = { url: 'https://bbgate.supabase.co', key: 'k'.repeat(40), timeoutMs: 1000 }
  // 주입 deps — 호출을 기록한다. rows/patchRes 가 함수면 호출 결과(던지면 그대로 던짐)를 쓴다.
  const run = async ({ rows = [hb()], patchRes = [{ id: 1 }], cfg = CFG, hostIdResult = { id: ME }, readConfigThrows = false } = {}) => {
    const calls = []
    const res = await bb.guardRemoteDaemon({
      hostIdResult,
      nowMs: NOW,
      pid: 777,
      mode: 'paper',
      dryRun: false,
      deps: {
        readConfig: () => {
          if (readConfigThrows) throw new Error('SUPABASE_URL은 https여야 한다 (받은 값: http://leak.example)')
          return cfg
        },
        select: async (...a) => {
          calls.push(['select', ...a])
          return typeof rows === 'function' ? rows() : rows
        },
        patch: async (...a) => {
          calls.push(['patch', ...a])
          return typeof patchRes === 'function' ? patchRes() : patchRes
        },
      },
    })
    return { res, calls, patches: calls.filter((c) => c[0] === 'patch') }
  }
  const boom = (msg) => () => {
    throw new Error(msg)
  }

  check('G-BB1 ⓐ 부팅 위치 — 계좌 잠금 < 가드 < writeHeartbeat < 시딩 < KIS 판독 < initMirror · 호출 1곳', () => {
    const start = bbDaemon.indexOf('async function main(')
    const end = bbDaemon.indexOf('if (process.argv[1] === fileURLToPath')
    assert.ok(start >= 0 && end > start, 'main() 구간 앵커를 찾지 못했다')
    const m = bbDaemon.slice(start, end)
    const order = ['acquireAccountLockOrExit()', 'guardRemoteDaemon(', 'writeHeartbeat()', 'ensureLocalSeed(', 'establishBaseEquity(', 'initMirror(']
    const at = order.map((k) => m.indexOf(k))
    at.forEach((v, i) => assert.ok(v >= 0, `main() 에 ${order[i]} 가 없다`))
    for (let i = 1; i < at.length; i++) assert.ok(at[i - 1] < at[i], `${order[i - 1]} 가 ${order[i]} 보다 앞이어야 한다`)
    // 리포 전역(engine·scripts 비테스트) 호출 정확히 1곳 — 정의(`function guardRemoteDaemon(`)는 뺀다.
    let calls = 0
    const walk = (dir) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const f = join(dir, e.name)
        if (e.isDirectory()) walk(f)
        else if (e.name.endsWith('.mjs') && !e.name.startsWith('test-')) {
          const code = readFileSync(f, 'utf8')
          calls += (code.match(/guardRemoteDaemon\(/g) ?? []).length - (code.match(/function guardRemoteDaemon\(/g) ?? []).length
        }
      }
    }
    walk(join(REPO_ROOT_PATH, 'engine'))
    walk(join(REPO_ROOT_PATH, 'scripts'))
    assert.equal(calls, 1, `guardRemoteDaemon( 호출이 ${calls}곳이다 (정확히 1곳)`)
    // 거부 분기 — throw 로 main().catch 경로 · stopMirror·process.exit 0건.
    const refuseAt = m.indexOf("hostGuard.action === 'REFUSE'")
    const refuseEnd = m.indexOf('const hostId = hostIdResult.id', refuseAt)
    assert.ok(refuseAt > 0 && refuseEnd > refuseAt, 'REFUSE 분기 앵커를 찾지 못했다')
    const refuseBlock = m.slice(refuseAt, refuseEnd).replace(/\/\/.*$/gm, '') // 주석(⛔ 조항)은 재지 않는다
    assert.match(refuseBlock, /throw new Error\(/, 'REFUSE 가 throw 로 main().catch 경로를 타지 않는다')
    assert.doesNotMatch(refuseBlock, /stopMirror|process\.exit/, 'REFUSE 분기에 stopMirror·process.exit 이 있다')
  })

  check('G-BB1 ⓑ 판정표 값 — R3 8행 · 경계 엄격 > · 미래 시각 · 문자열 running', () => {
    assert.equal(bb.HOST_LIVE_WINDOW_MS, 300_000)
    assert.equal(decide(null), 'NO_ROW')
    const noCol = hb()
    delete noCol.host_id
    assert.equal(decide(noCol), 'SCHEMA_PENDING')
    assert.equal(decide(hb({ running: false })), 'NOT_RUNNING')
    assert.equal(decide(hb({ running: 'true' })), 'NOT_RUNNING')
    assert.equal(decide(hb({ last_seen_at: 'garbage' })), 'UNREADABLE')
    assert.equal(decide(hb({ last_seen_at: null })), 'UNREADABLE')
    assert.equal(decide(hb({ last_seen_at: iso(NOW - 300_001) })), 'STALE')
    assert.equal(decide(hb({ last_seen_at: iso(NOW - 300_000) })), 'OTHER_HOST_LIVE', '정확히 300초는 살아 있음(엄격 >)')
    assert.equal(decide(hb({ last_seen_at: iso(NOW - 300_000), host_id: ME })), 'SELF')
    assert.equal(decide(hb({ host_id: ME })), 'SELF')
    assert.equal(decide(hb({ host_id: null })), 'LEGACY_LIVE')
    assert.equal(decide(hb()), 'OTHER_HOST_LIVE')
    assert.equal(decide(hb({ last_seen_at: iso(NOW + 60_000) })), 'OTHER_HOST_LIVE', '원격 시계가 앞서면 살아 있음')
    assert.equal(decide(hb({ mode: 'live', dry_run: true })), 'OTHER_HOST_LIVE', 'mode·dry_run 이 판정을 바꿨다')
    const fs = bbSrc.indexOf('export function decideRemoteDaemon')
    const fe = bbSrc.indexOf('// ---------- 문구', fs)
    assert.ok(fs >= 0 && fe > fs, 'decideRemoteDaemon 구간 앵커를 찾지 못했다')
    assert.doesNotMatch(bbSrc.slice(fs, fe), /Date\.now|new Date/, '판정 함수가 현재 시각을 읽는다')
  })

  await check('G-BB1 ⓒ 판독 실패 = 통과 — READ_FAILED·UNCONFIGURED·CONFIG_ERROR·비배열·GUARD_ERROR·HOSTID', async () => {
    const thrown = await run({ rows: boom('요청 실패 (GET /rest/v1/daemon_heartbeat): 타임아웃') })
    assert.equal(thrown.res.action, 'START')
    assert.equal(thrown.res.code, 'READ_FAILED')
    assert.ok(thrown.res.warn && thrown.res.warn.length > 0, 'READ_FAILED 에 경고가 없다')
    assert.equal(thrown.patches.length, 0, 'READ_FAILED 인데 patch 가 나갔다')
    const noCfg = await run({ cfg: null })
    assert.deepEqual([noCfg.res.action, noCfg.res.code, noCfg.res.warn], ['START', 'UNCONFIGURED', null])
    assert.equal(noCfg.calls.length, 0)
    const cfgErr = await run({ readConfigThrows: true })
    assert.deepEqual([cfgErr.res.action, cfgErr.res.code], ['START', 'CONFIG_ERROR'])
    assert.doesNotMatch(cfgErr.res.warn, /leak\.example|http:\/\//, 'CONFIG_ERROR 경고에 URL 이 실렸다')
    const nonArr = await run({ rows: { message: 'x' } })
    assert.deepEqual([nonArr.res.action, nonArr.res.code], ['START', 'READ_FAILED'])
    const hostErr = await run({ hostIdResult: { error: 'host-id 형식 오류' } })
    assert.deepEqual([hostErr.res.action, hostErr.res.code], ['START', 'HOSTID_UNREADABLE'])
    assert.equal(hostErr.calls.length, 0, 'HOSTID_UNREADABLE 인데 원격을 읽었다')
    // 가드 내부 예외 — 판정 함수가 던지도록 행에 getter 를 심는다.
    const bomb = {
      id: 1,
      host_id: OTHER,
      get running() {
        throw new Error('boom')
      },
    }
    const ge = await run({ rows: [bomb] })
    assert.deepEqual([ge.res.action, ge.res.code], ['START', 'GUARD_ERROR'])
    for (const r of [thrown, cfgErr, nonArr, hostErr, ge]) {
      assert.ok(r.res.warn.startsWith('⚠️ 다른 PC 데몬 확인 불가'), `${r.res.code} 경고 첫 줄이 다르다`)
      assert.doesNotMatch(r.res.warn, /미설정/, `${r.res.code} 경고에 미설정`)
      assert.doesNotMatch(r.res.warn, /k{40}|bbgate\.supabase\.co/, `${r.res.code} 경고에 키·URL`)
    }
  })

  await check('G-BB1 ⓓ claim 원자성 — [] = LOST_RACE 거부 · [row] = CLAIMED · 던짐 = CLAIM_FAILED · 필터·본문', async () => {
    const lost = await run({ rows: [hb({ running: false })], patchRes: [] })
    assert.deepEqual([lost.res.action, lost.res.code], ['REFUSE', 'LOST_RACE'])
    const won = await run({ rows: [hb({ running: false })] })
    assert.deepEqual([won.res.action, won.res.code, won.res.warn], ['START', 'CLAIMED:NOT_RUNNING', null])
    const failed = await run({ rows: [hb({ running: false })], patchRes: boom('HTTP 500') })
    assert.deepEqual([failed.res.action, failed.res.code], ['START', 'CLAIM_FAILED'])
    assert.equal((await run({ rows: [hb({ last_seen_at: iso(NOW - 400_000) })] })).res.code, 'CLAIMED:STALE')
    assert.equal((await run({ rows: [hb({ host_id: ME })] })).res.code, 'CLAIMED:SELF')
    const legacy = await run({ rows: [hb({ host_id: null })] })
    assert.equal(legacy.res.code, 'CLAIMED:LEGACY_LIVE')
    assert.ok(legacy.res.warn, 'LEGACY_LIVE 에 경고가 없다')
    const [, cfgArg, table, filter, body] = won.patches[0]
    assert.equal(cfgArg, CFG)
    assert.equal(table, 'daemon_heartbeat')
    const dec = decodeURIComponent(filter)
    for (const frag of ['id=eq.1', 'running.is.false', 'last_seen_at.lt.', `host_id.eq.${ME}`, 'host_id.is.null']) {
      assert.equal(dec.split(frag).length - 1, 1, `필터에 ${frag} 가 정확히 1건이 아니다: ${dec}`)
    }
    assert.ok(dec.includes(`last_seen_at.lt.${iso(NOW - 300_000)}`), `cutoff 가 now-300초 Z ISO 가 아니다: ${dec}`)
    assert.doesNotMatch(filter, /\+/, '필터에 + 가 있다(공백으로 풀린다)')
    assert.deepEqual(Object.keys(body).sort(), ['dry_run', 'host_id', 'last_seen_at', 'mode', 'pid', 'running', 'started_at'])
    assert.deepEqual(body, { host_id: ME, running: true, last_seen_at: iso(NOW), started_at: iso(NOW), pid: 777, mode: 'paper', dry_run: false })
    // Q4 — 이 부팅의 모드가 실린다(이전 세션 dry_run=true 가 남으면 v7·v8 둘 다 침묵).
    let dryBody = null
    const dryBoot = await bb.guardRemoteDaemon({
      hostIdResult: { id: ME },
      nowMs: NOW,
      pid: 1,
      mode: 'paper',
      dryRun: true,
      deps: {
        readConfig: () => CFG,
        select: async () => [hb({ running: false, dry_run: false })],
        patch: async (...a) => {
          dryBody = a[3]
          return [{ id: 1 }]
        },
      },
    })
    assert.equal(dryBoot.code, 'CLAIMED:NOT_RUNNING')
    assert.equal(dryBody?.dry_run, true, '드라이런 부팅인데 claim 본문 dry_run 이 true 가 아니다')
    // 소스 — 데몬이 이 부팅의 MODE·DRY_RUN 을 가드에 넘긴다.
    assert.match(bbDaemon, /guardRemoteDaemon\(\{ hostIdResult, mode: MODE, dryRun: DRY_RUN \}\)/, '데몬이 mode·dryRun 을 가드에 넘기지 않는다')
  })

  await check('G-BB1 ⓔ 거부 경로 무쓰기 — OTHER_HOST_LIVE patch 0 · LOST_RACE 추가 요청 0 · upsert/remove/rpc 0', async () => {
    const other = await run()
    assert.deepEqual([other.res.action, other.res.code], ['REFUSE', 'OTHER_HOST_LIVE'])
    assert.equal(other.patches.length, 0, 'OTHER_HOST_LIVE 인데 patch 가 나갔다')
    assert.equal(other.calls.length, 1)
    const lost = await run({ rows: [hb({ last_seen_at: iso(NOW - 400_000) })], patchRes: [] })
    assert.equal(lost.res.code, 'LOST_RACE')
    assert.deepEqual(lost.calls.map((c) => c[0]), ['select', 'patch'], 'LOST_RACE 뒤에 추가 요청이 있다')
    for (const bad of ['upsert(', 'remove(', 'rpc(']) assert.equal(bbSrc.split(bad).length - 1, 0, `hostGuard.mjs 에 ${bad} 가 있다`)
  })

  await check('G-BB1 ⓕ select 문자열 — 정확히 select=*&id=eq.1 · host_id 명시 0', async () => {
    assert.equal(bb.HEARTBEAT_QUERY, 'select=*&id=eq.1')
    const r = await run({ rows: [] })
    assert.equal(r.res.code, 'NO_ROW')
    assert.deepEqual(r.calls[0].slice(2), ['daemon_heartbeat', 'select=*&id=eq.1'])
    assert.equal((bbSrc.match(/select=[^'"`]*host_id/g) ?? []).length, 0, 'select= 에 host_id 를 명시했다')
  })

  check('G-BB1 ⓖ 하트비트 매핑 — 스키마 가드 · null 미적재 · 배선 2곳', () => {
    const V = bbMap.HOST_ID_SCHEMA_VERSION
    const base = { daemonVersion: 'x', mode: 'paper', dryRun: false, running: true, startedAt: null, pid: 1 }
    assert.equal(Object.hasOwn(bbMap.heartbeatRow({ ...base, schemaVersion: V - 1, hostId: 'x' }), 'host_id'), false, '미적용 DB 에 host_id 를 싣는다')
    assert.equal(bbMap.heartbeatRow({ ...base, schemaVersion: V, hostId: ME }).host_id, ME)
    // Q3 ⓑ — null(자기 식별자를 모른다)은 null 로 싣고, undefined·'' 는 키를 생략한다.
    const nullRow = bbMap.heartbeatRow({ ...base, schemaVersion: V, hostId: null })
    assert.ok(Object.hasOwn(nullRow, 'host_id') && nullRow.host_id === null, 'hostId=null 인데 host_id: null 이 실리지 않는다')
    assert.equal(Object.hasOwn(bbMap.heartbeatRow({ ...base, schemaVersion: V - 1, hostId: null }), 'host_id'), false, '미적용 DB 에 host_id: null 을 싣는다')
    for (const hostId of ['', undefined]) {
      assert.equal(Object.hasOwn(bbMap.heartbeatRow({ ...base, schemaVersion: V, hostId }), 'host_id'), false, `hostId=${hostId} 인데 host_id 키가 있다`)
    }
    const row = bbMap.heartbeatRow({ ...base, schemaVersion: V, hostId: ME })
    for (const k of ['stale_alerted_at', 'last_alive_check_at']) assert.equal(Object.hasOwn(row, k), false, `감시자 컬럼 ${k} 가 실렸다`)
    const idx = bbRead('engine', 'mirror', 'index.mjs')
    const ds = idx.indexOf('async function drainOnce(')
    const de = idx.indexOf("'daemon_heartbeat', [row]", ds)
    assert.ok(ds >= 0 && de > ds, 'drainOnce 하트비트 구간 앵커를 찾지 못했다')
    assert.equal(idx.slice(ds, de).split('hostId: state.slots.heartbeat.hostId').length - 1, 1, 'drainOnce 가 hostId 를 넘기지 않는다')
    const beats = bbDaemon.match(/markHeartbeat\(\{[^}]*\}\)/g) ?? []
    const boot = beats.filter((b) => b.includes('isTradingDay') && b.includes('tickAt'))
    assert.equal(boot.length, 1, `부팅 markHeartbeat 가 ${boot.length}건`)
    assert.match(boot[0], /hostId/, '부팅 markHeartbeat 에 hostId 가 없다')
  })

  check('G-BB1 ⓗ 호스트 ID 파일 — 생성·재사용 · 손상 불변 · 경로가 데이터 루트 밖', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bb-hostid-'))
    try {
      const p = bb.hostIdPath({ LOCALAPPDATA: dir })
      assert.ok(p.startsWith(dir) && p.includes('StockDaemonHost'), `경로가 LOCALAPPDATA 아래가 아니다: ${p}`)
      const a = bb.readOrCreateHostId(p)
      assert.match(a.id ?? '', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
      assert.deepEqual(bb.readOrCreateHostId(p), a, '두 번째 호출이 다른 값을 준다')
      writeFileSync(p, 'not-a-uuid')
      const bad = bb.readOrCreateHostId(p)
      assert.ok(bad.error && !bad.id, '손상 파일인데 id 를 반환했다')
      assert.equal(readFileSync(p, 'utf8'), 'not-a-uuid', '손상 파일을 덮어썼다')
      const y = join(dir, 'data-root-y')
      assert.equal(bb.hostIdPath({ LOCALAPPDATA: dir, STOCK_ROOT: y }).includes(y), false, '경로가 STOCK_ROOT 를 따른다')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    assert.equal((bbSrc.match(/hostname\(|tmpdir\(/g) ?? []).length, 0, 'hostGuard.mjs 가 hostname·tmpdir 을 쓴다')
  })

  check('G-BB1 ⓘ 마이그레이션 — 번호 연속 · host_id 파일 1개 = HOST_ID_SCHEMA_VERSION · 제약 0', () => {
    const migDir = join(REPO_ROOT_PATH, 'supabase', 'migrations')
    const files = readdirSync(migDir).filter((f) => /^\d{4}_.*\.sql$/.test(f))
    const nums = files.map((f) => Number(f.slice(0, 4))).sort((a, b) => a - b)
    nums.forEach((n, i) => assert.equal(n, i + 1, `마이그레이션 번호가 연속이 아니다: ${nums.join(',')}`))
    const withHost = files.filter((f) => /add column if not exists host_id/i.test(readFileSync(join(migDir, f), 'utf8')))
    assert.equal(withHost.length, 1, `host_id 추가 파일이 ${withHost.length}개`)
    assert.equal(Number(withHost[0].slice(0, 4)), bbMap.HOST_ID_SCHEMA_VERSION, '마이그레이션 번호 ≠ HOST_ID_SCHEMA_VERSION')
    const sql = readFileSync(join(migDir, withHost[0]), 'utf8').replace(/\r\n/g, '\n')
    const stmt = sql.match(/alter table public\.daemon_heartbeat[^;]*;/i)?.[0] ?? ''
    assert.match(stmt, /add column if not exists host_id text\s*;/i)
    assert.doesNotMatch(stmt, /not null|default|check|replica identity/i)
    assert.doesNotMatch(sql.replace(/--.*$/gm, ''), /replica identity|create index|add constraint/i)
    assert.match(sql, new RegExp(`values \\(${bbMap.HOST_ID_SCHEMA_VERSION}\\)`), 'schema_version 기록이 번호와 다르다')
  })

  check('G-BB1 ⓙ 축 분리 — sync-state 10분 유지 · 상수 재사용 0 · gui 무접촉', () => {
    assert.match(bbRead('scripts', 'sync-state.mjs'), /const REMOTE_LIVE_WINDOW_MS = 10 \* 60 \* 1000/)
    assert.doesNotMatch(bbSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''), /REMOTE_LIVE_WINDOW_MS|sync-state/, 'hostGuard 가 sync-state 의 창을 재사용한다')
    let hits = 0
    const walk = (dir) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name.startsWith('dist') || e.name === 'release') continue
        const f = join(dir, e.name)
        if (e.isDirectory()) walk(f)
        else if (/\.(ts|tsx|mjs|js)$/.test(e.name)) hits += (readFileSync(f, 'utf8').match(/hostGuard|host_id/g) ?? []).length
      }
    }
    walk(join(REPO_ROOT_PATH, 'gui', 'main'))
    walk(join(REPO_ROOT_PATH, 'gui', 'renderer', 'src'))
    assert.equal(hits, 0, `gui/ 에 hostGuard·host_id 가 ${hits}건`)
  })

  // BC R3 — GUI 가 기동 확인 뒤에만 성공을 알리므로 거부 문구의 "성공 알림은 spawn 까지만" 보정은 지웠다(0건).
  await check('G-BB1 ⓚ 문구 — 경고 미설정 0 · 거부 🚫 · 자동 START 성공 보정 0건(BC) · 경고 ⚠️', async () => {
    const other = (await run()).res.refuse
    const lost = (await run({ rows: [hb({ running: false })], patchRes: [] })).res.refuse
    for (const t of [other, lost]) {
      assert.ok(t.startsWith('🚫 데몬 기동 거부'), '거부 첫 줄이 🚫 가 아니다')
      assert.equal(t.split('자동 START 성공').length - 1, 0, '거부 문구에 옛 자동 START 성공 보정이 남았다(BC R3)')
      assert.match(t, /원격: pid 4242 · 시작 \d\d:\d\d:\d\d · 마지막 신호 \d\d:\d\d:\d\d · PC …2222/)
      assert.match(t, /이 PC: …1111/)
    }
    assert.ok(lost.startsWith('🚫 데몬 기동 거부 — 같은 순간 다른 PC 의 데몬이 먼저 기동했습니다'))
    // KST 표기 — started_at = NOW-60초 = 2026-10-05 09:04:00 KST
    assert.match(other, /시작 09:04:00/, 'KST 변환이 아니다')
    const warns = [
      (await run({ rows: boom('x') })).res.warn,
      (await run({ rows: [hb({ host_id: null })] })).res.warn,
      (await run({ rows: [hb({ last_seen_at: 'bad' })] })).res.warn,
    ]
    for (const w of warns) {
      assert.ok(w.startsWith('⚠️'), `경고 첫 줄이 ⚠️ 가 아니다: ${w}`)
      assert.doesNotMatch(w, /미설정/)
    }
  })
}

// ---------------------------------------------------------------------------
// 후보 BM — 기준 자산 지연 확정 · 미확정 동안 신규 진입 동결 (G-BM1~6)
// ---------------------------------------------------------------------------
console.log('\n후보 BM — 기준 자산 지연 확정 (G-BM1~6)')
{
  const bm = await import('../engine/daemon.mjs')
  const { readJSONL: bmReadJSONL } = await import('../engine/state.mjs')
  const bmDaemon = readFileSync(join(REPO_ROOT_PATH, 'engine', 'daemon.mjs'), 'utf8').replace(/\r\n/g, '\n')
  // 함수 본문 = 선언부터 첫 "\n}\n"(진짜 줄바꿈)까지. 앵커를 못 찾으면 빨강(파일 전체로 번지지 않게).
  const bmBody = (sig) => {
    const s = bmDaemon.indexOf(sig)
    assert.ok(s >= 0, `${sig} 를 찾지 못했다`)
    const e = bmDaemon.indexOf('\n}\n', s)
    assert.ok(e > s, `${sig} 본문 끝을 찾지 못했다`)
    return bmDaemon.slice(s, e)
  }
  const bmStrip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

  check('G-BM1 판정 순서 — 주문 행 > 장 종료 > pending > 간격(61초·300초) > 시도', () => {
    const S = bm.lateBaseEquityStep
    const base = { nowMs: 1_000_000, phase: 'REGULAR', attempts: 1, lastAttemptMs: 0, todayRows: 0, anyPending: false }
    // ⓐ 오늘 행이 있으면 phase·pending·간격과 무관하게 포기
    for (const phase of ['PRE_MARKET', 'PRE_AUCTION', 'REGULAR', 'CLOSED']) {
      assert.equal(S({ ...base, phase, todayRows: 1, anyPending: true, lastAttemptMs: base.nowMs }), 'GIVE_UP', `todayRows>0 · ${phase} 가 포기가 아니다`)
    }
    // ⓑ
    for (const phase of ['POST_AUCTION', 'CLOSED', 'HOLIDAY']) assert.equal(S({ ...base, phase }), 'GIVE_UP', `${phase} 가 포기가 아니다`)
    assert.equal(S({ ...base, phase: 'PRE_MARKET' }), 'WAIT')
    assert.equal(S({ ...base, phase: 'PRE_AUCTION' }), 'TRY')
    // ⓒ
    assert.equal(S({ ...base, anyPending: true }), 'WAIT', 'pending 중에 시도한다 — 미체결 매수가 분모를 깎는다')
    // ⓓ 첫 10회 61초
    assert.equal(S({ ...base, nowMs: 60_999, lastAttemptMs: 0 }), 'WAIT')
    assert.equal(S({ ...base, nowMs: 61_000, lastAttemptMs: 0 }), 'TRY')
    assert.equal(S({ ...base, attempts: 9, nowMs: 61_000, lastAttemptMs: 0 }), 'TRY')
    // ⓔ 10회부터 300초
    assert.equal(S({ ...base, attempts: 10, nowMs: 299_999, lastAttemptMs: 0 }), 'WAIT')
    assert.equal(S({ ...base, attempts: 10, nowMs: 300_000, lastAttemptMs: 0 }), 'TRY')
  })

  check('G-BM2 오늘 행 계수 — 파티션·KST 날짜(UTC 전일 15:30Z = KST 오늘 00:30) · ts 판독 불가 제외', () => {
    const root = mkdtempSync(join(tmpdir(), 'bm2-'))
    try {
      mkdirSync(join(root, 'state'))
      const f = join(root, 'state', 'trades.jsonl')
      const rows = [
        { ts: '2026-09-30T00:30:00.000Z', event: 'ORDER', dryRun: false }, // KST 09-30 09:30
        { ts: '2026-09-29T15:30:00.000Z', event: 'ORDER_TIMEOUT' }, // KST 09-30 00:30 · dryRun 부재 = 실거래
        { ts: '2026-09-29T14:59:00.000Z', event: 'FILL_CONFIRMED', dryRun: false }, // KST 09-29 23:59 — 전일
        { ts: '2026-09-30T01:00:00.000Z', event: 'ORDER', dryRun: true }, // 다른 파티션
        { ts: 'bad', event: 'ORDER', dryRun: false },
      ]
      writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
      const got = bmReadJSONL(f)
      assert.equal(bm.countTodayTradeRows(got, '2026-09-30', false), 2, '실거래 파티션 오늘 행이 2가 아니다')
      assert.equal(bm.countTodayTradeRows(got, '2026-09-30', true), 1, '드라이런 파티션 오늘 행이 1이 아니다')
      assert.equal(bm.countTodayTradeRows(got, '2026-10-01', false), 0)
      assert.equal(bm.countTodayTradeRows([], '2026-09-30', false), 0)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
    // 배선: 판정 입력이 이 함수 + 데몬 파티션이다.
    // BN R6 — 판독기가 관대한 판독으로 바뀌었다(깨진 줄에서 영구 WAIT 금지). 재는 성질은 그대로.
    assert.match(bmBody('export async function lateBaseEquityPass('), /countTodayTradeRows\(readJSONLTolerant\(TRADES_FILE\)\.rows, kstDate\(\), DRY_RUN\)/)
    assert.match(bmDaemon, /\nconst TRADES_FILE = statePath\('trades\.jsonl'\)\n/)
  })

  check('G-BM3 배선 — 메인 루프 tick() 뒤 1곳 · tick·maybeHoldingPass 에 없음 · 기동 순서 · transient·process.exit 신규 0', () => {
    const start = bmDaemon.indexOf('async function main(')
    const end = bmDaemon.indexOf('if (process.argv[1] === fileURLToPath')
    assert.ok(start >= 0 && end > start, 'main() 구간 앵커를 찾지 못했다')
    const m = bmDaemon.slice(start, end)
    const iWhile = m.indexOf('while (true) {')
    const iTick = m.indexOf('await tick()')
    const iPass = m.indexOf('await lateBaseEquityPass()')
    assert.ok(iWhile >= 0 && iTick > iWhile && iPass > iTick, `메인 루프에서 tick() 뒤가 아니다 (${iWhile}/${iTick}/${iPass})`)
    assert.ok(m.indexOf('establishBaseEquity(') >= 0 && m.indexOf('establishBaseEquity(') < m.indexOf('initMirror('), 'establishBaseEquity( 가 initMirror( 앞이 아니다')
    const calls = (bmStrip(bmDaemon).match(/(?<!function )lateBaseEquityPass\(/g) ?? []).length
    assert.equal(calls, 1, `lateBaseEquityPass 호출이 ${calls}곳 — 메인 루프 1곳이어야 한다`)
    for (const sig of ['async function tick() {', 'async function maybeHoldingPass(']) {
      assert.ok(!/lateBaseEquity/.test(bmBody(sig)), `${sig} 본문에 지연 확정이 들어갔다`)
    }
    assert.ok(!/transient/.test(bmDaemon), 'daemon.mjs 에 transient 가 생겼다(G-BE3)')
    const exits = (bmStrip(bmDaemon).match(/process\.exit\(/g) ?? []).length
    assert.equal(exits, 5, `daemon.mjs 의 process.exit( (주석 제외) 가 ${exits}건 — BM 이전 5건`)
  })

  await check('G-BM4 늦은 확정 — 기동 실패 → 61초 전 대기 · 뒤 성공 1회 · 파일 = 현금+Σ · kis · M2 1건 · 확정 뒤 재조회 0', async () => {
    let psbl = 0
    const srv = createServer((req, res) => {
      const json = (code, o) => {
        res.writeHead(code, { 'content-type': 'application/json' })
        res.end(JSON.stringify(o))
      }
      if (req.url.startsWith('/oauth2/tokenP')) return json(200, { access_token: 'bm-stub', expires_in: 86_400 })
      if (req.url.includes('/trading/inquire-psbl-order')) {
        psbl += 1
        return psbl === 1 ? json(500, { rt_cd: '1', msg1: 'stub 강제 오류' }) : json(200, { rt_cd: '0', output: { ord_psbl_cash: '1000000' } })
      }
      json(404, {})
    })
    await new Promise((r) => srv.listen(0, '127.0.0.1', r))
    const root = mkdtempSync(join(tmpdir(), 'bm4-'))
    try {
      mkdirSync(join(root, 'state'))
      const positions = { updatedAt: 'T0', positions: [{ ticker: '005930', name: 'x', qty: 10, avgPrice: 70000 }] }
      writeFileSync(join(root, 'state', 'positions.json'), JSON.stringify(positions))
      // ★ 텔레그램은 URL 이 고정이라 자식의 전역 fetch 를 가로채 센다 — 실제 api.telegram.org 로는 한 건도 나가지 않는다.
      const code = [
        'const tg = []',
        'const realFetch = globalThis.fetch',
        "globalThis.fetch = (u, o) => { if (String(u).startsWith('https://api.telegram.org/')) { tg.push(JSON.parse(o.body).text); return Promise.resolve(new Response('{\"ok\":true}', { status: 200 })) } return realFetch(u, o) }",
        "const d = await import('./engine/daemon.mjs')",
        "const { readFileSync } = await import('node:fs')",
        "const pos = JSON.parse(readFileSync(process.env.BM_POS, 'utf8'))",
        'const b0 = await d.establishBaseEquity(pos, null)',
        'const t0 = Date.now()',
        "await d.lateBaseEquityPass(t0 + 30_000, 'REGULAR')",
        "await d.lateBaseEquityPass(t0 + 62_000, 'REGULAR')",
        "await d.lateBaseEquityPass(t0 + 999_000, 'REGULAR')",
        "await d.lateBaseEquityPass(t0 + 9_999_000, 'CLOSED')",
        'await new Promise((r) => setTimeout(r, 300))',
        "console.log('RESULT ' + JSON.stringify({ b0, tg }))",
      ].join('\n')
      const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
        cwd: REPO_ROOT_PATH,
        env: {
          ...process.env,
          STOCK_ROOT: root,
          TEMP: root,
          TMP: root,
          TMPDIR: root,
          BM_POS: join(root, 'state', 'positions.json'),
          KIS_BASE_URL: `http://127.0.0.1:${srv.address().port}`, // ★ 항상 덮는다 — 빠지면 게이트가 실계좌를 친다
          KIS_APP_KEY: 'gate-stub',
          KIS_APP_SECRET: 'gate-stub',
          KIS_CANO: '50000000',
          KIS_ACNT_PRDT_CD: '01',
          TRADING_MODE: 'paper',
          SUPABASE_URL: '',
          SUPABASE_SERVICE_ROLE_KEY: '',
          TELEGRAM_BOT_TOKEN: `123456:${'a'.repeat(35)}`,
          TELEGRAM_CHAT_ID: '12345',
        },
      })
      let out = ''
      child.stdout.on('data', (x) => (out += x))
      child.stderr.on('data', (x) => (out += x))
      const exit = await new Promise((r) => child.on('close', r))
      assert.equal(exit, 0, `자식 exit ${exit}\n${out}`)
      const line = out.split(/\r?\n/).find((l) => l.startsWith('RESULT '))
      assert.ok(line, `결과 줄 없음\n${out}`)
      const r = JSON.parse(line.slice(7))
      assert.equal(r.b0, 0, '기동 조회 실패인데 0 이 아니다(추측값)')
      assert.equal(psbl, 2, `주문가능현금 요청 ${psbl}건 — 기동 1 + 지연 성공 1 이어야 한다(대기·확정 뒤 재조회 0)`)
      const dr = JSON.parse(readFileSync(join(root, 'state', 'daily-risk.json'), 'utf8'))
      assert.equal(dr.baseEquityKRW, 1_000_000 + 70000 * 10)
      assert.equal(dr.cashKRW, 1_000_000)
      assert.equal(dr.cashSource, 'kis')
      assert.equal(dr.dryRun, false)
      assert.equal(r.tg.length, 1, `텔레그램 ${r.tg.length}건 — M2 1건이어야 한다(확정 뒤 M3 없음)\n${r.tg.join('\n')}`)
      assert.ok(r.tg[0].startsWith('✅ 기준 자산 확정(지연 2회차) 1,700,000원'), r.tg[0])
      const m2Logs = out.split(/\r?\n/).filter((l) => !l.startsWith('RESULT ') && l.includes('기준 자산 확정(지연'))
      assert.equal(m2Logs.length, 1, '지연 확정 로그가 1줄이 아니다')
    } finally {
      await new Promise((r) => srv.close(r))
      rmSync(root, { recursive: true, force: true })
    }
  })

  check('G-BM5 문구 — 조회 실패 M1 에 "계획·보유 없음" 0 · main 의 실패 분기가 M1 을 쓴다 · M3 사유', () => {
    const m1 = bm.baseEquityMessage('M1', { error: 'KIS 주문가능현금 조회 실패: 타임아웃 8000ms' })
    assert.ok(!m1.includes('계획·보유 없음'), m1)
    assert.ok(m1.startsWith('⚠️ 기준 자산 미확정 — 주문가능현금 조회 실패(KIS 주문가능현금 조회 실패: 타임아웃 8000ms)'), m1)
    assert.ok(m1.includes('신규 진입 동결') && m1.includes('61초 뒤부터 재시도'), m1)
    assert.ok(bm.baseEquityMessage('M3', { reason: '정규장 종료' }).startsWith('🚨 기준 자산 오늘 확정 불가 — 정규장 종료.'))
    const m = bmDaemon.slice(bmDaemon.indexOf('async function main('))
    const i = m.indexOf('} else if (lateBase) {')
    assert.ok(i >= 0, 'main 에 조회 실패 분기가 없다')
    const j = m.indexOf('} else if (!baseEquityGaveUp) {', i)
    assert.ok(j > i, 'main 에 포기(M3 기발송) 분기 가드가 없다 — 재기동 시 거짓 사유가 겹친다')
    const branch = m.slice(i, j)
    assert.match(branch, /baseEquityMessage\('M1'/)
    assert.ok(!branch.includes('계획·보유 없음'), '실패 분기에 거짓 사유가 남았다')
    // 진짜 0 분기도 이제 동결된다 — 문구가 그것을 말한다.
    assert.ok(m.slice(j, m.indexOf('\n  }\n', j)).split('신규 진입').length - 1 >= 2, '진짜 0 경고에 신규 진입 동결 구절이 없다')
  })

  await check('G-BM7 기동 KIS 경로 — 오늘 주문 행 1 + 계획 없음 → KIS 조회 0 · 기준 자산 0(동결) · M3 1건 · 지연 재시도 0', async () => {
    let psbl = 0
    const srv = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      if (req.url.startsWith('/oauth2/tokenP')) return res.end(JSON.stringify({ access_token: 'bm7-stub', expires_in: 86_400 }))
      if (req.url.includes('/trading/inquire-psbl-order')) psbl += 1
      res.end(JSON.stringify({ rt_cd: '0', output: { ord_psbl_cash: '1000000' } }))
    })
    await new Promise((r) => srv.listen(0, '127.0.0.1', r))
    const root = mkdtempSync(join(tmpdir(), 'bm7-'))
    try {
      mkdirSync(join(root, 'state'))
      // 동결 중 손절 매도 체결 1행(오늘 · 실거래 파티션) — 재기동 시나리오.
      writeFileSync(join(root, 'state', 'trades.jsonl'), JSON.stringify({ ts: new Date().toISOString(), event: 'FILL_CONFIRMED', side: 'sell', dryRun: false, realizedPnl: -50000 }) + '\n')
      const code = [
        'const tg = []',
        'const realFetch = globalThis.fetch',
        "globalThis.fetch = (u, o) => { if (String(u).startsWith('https://api.telegram.org/')) { tg.push(JSON.parse(o.body).text); return Promise.resolve(new Response('{\"ok\":true}', { status: 200 })) } return realFetch(u, o) }",
        "const d = await import('./engine/daemon.mjs')",
        "const b0 = await d.establishBaseEquity({ positions: [{ ticker: '005930', name: 'x', qty: 5, avgPrice: 70000 }] }, null)",
        'const t0 = Date.now()',
        "await d.lateBaseEquityPass(t0 + 62_000, 'REGULAR')",
        "await d.lateBaseEquityPass(t0 + 999_000, 'REGULAR')",
        'await new Promise((r) => setTimeout(r, 300))',
        "console.log('RESULT ' + JSON.stringify({ b0, tg }))",
      ].join('\n')
      const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
        cwd: REPO_ROOT_PATH,
        env: {
          ...process.env,
          STOCK_ROOT: root,
          TEMP: root,
          TMP: root,
          TMPDIR: root,
          KIS_BASE_URL: `http://127.0.0.1:${srv.address().port}`, // ★ 항상 덮는다 — 빠지면 게이트가 실계좌를 친다
          KIS_APP_KEY: 'gate-stub',
          KIS_APP_SECRET: 'gate-stub',
          KIS_CANO: '50000000',
          KIS_ACNT_PRDT_CD: '01',
          TRADING_MODE: 'paper',
          SUPABASE_URL: '',
          SUPABASE_SERVICE_ROLE_KEY: '',
          TELEGRAM_BOT_TOKEN: `123456:${'a'.repeat(35)}`,
          TELEGRAM_CHAT_ID: '12345',
        },
      })
      let out = ''
      child.stdout.on('data', (x) => (out += x))
      child.stderr.on('data', (x) => (out += x))
      const exit = await new Promise((r) => child.on('close', r))
      assert.equal(exit, 0, `자식 exit ${exit}\n${out}`)
      const line = out.split(/\r?\n/).find((l) => l.startsWith('RESULT '))
      assert.ok(line, `결과 줄 없음\n${out}`)
      const r = JSON.parse(line.slice(7))
      assert.equal(psbl, 0, `오늘 주문이 있는데 주문가능현금을 ${psbl}회 조회했다 — 매도로 줄어든 분모로 확정된다`)
      assert.equal(r.b0, 0, '기준 자산이 0 이 아니다 — 진입 동결이 풀린다')
      assert.ok(!existsSync(join(root, 'state', 'daily-risk.json')), 'daily-risk 가 쓰였다')
      assert.equal(r.tg.length, 1, `텔레그램 ${r.tg.length}건 — M3 1건이어야 한다\n${r.tg.join('\n')}`)
      assert.ok(r.tg[0].startsWith('🚨 기준 자산 오늘 확정 불가 — 오늘 주문 발생.'), r.tg[0])
    } finally {
      await new Promise((r) => srv.close(r))
      rmSync(root, { recursive: true, force: true })
    }
    // 소스: 검사가 KIS 조회 앞 · plan.cashKRW 경로는 그 뒤(계획 실측값은 무검사 유지)
    const eb = bmBody('export async function establishBaseEquity(')
    const iCnt = eb.indexOf('countTodayTradeRows(')
    const iKis = eb.indexOf('await getOrderableCash()')
    const iPlan = eb.indexOf('plan?.cashCheck?.skipped === false')
    assert.ok(iPlan >= 0 && iCnt > iPlan && iKis > iCnt, `순서가 plan < 계수 < KIS 가 아니다 (${iPlan}/${iCnt}/${iKis})`)
  })

  check('G-BM6 진입 게이트 2곳에 baseEquityKRW > 0 · 매도 경로(maybeHoldingPass) 0건', () => {
    const t = bmBody('async function tick() {')
    const gate = t.slice(t.indexOf('canOpenNewPosition() &&'), t.indexOf('plan?.candidates?.length'))
    assert.ok(/\n\s+baseEquityKRW > 0 &&/.test(gate), '진입 조건(tick 상단)에 baseEquityKRW > 0 이 없다')
    assert.match(t, /if \(entryFrozen \|\| !\(baseEquityKRW > 0\) \|\| dailyLossTripped \|\| shutdownRequested \|\| !canOpenNewPosition\(\)\) break/, '루프 재검사에 baseEquityKRW > 0 이 없다')
    assert.ok(!/baseEquityKRW/.test(bmBody('async function maybeHoldingPass(')), '매도 경로에 기준 자산 조건이 들어갔다')
  })
}

// ---------------------------------------------------------------------------
// 후보 BN — trades.jsonl 깨진 줄이 데몬 기동을 막지 않는다 (G-BN1~8)
// ---------------------------------------------------------------------------
console.log('\n후보 BN — trades.jsonl 손상 줄 (G-BN1~8)')
{
  const bn = await import('../engine/daemon.mjs')
  const bnState = await import('../engine/state.mjs')
  const bnDaemon = readFileSync(join(REPO_ROOT_PATH, 'engine', 'daemon.mjs'), 'utf8').replace(/\r\n/g, '\n')
  const bnStateSrc = readFileSync(join(REPO_ROOT_PATH, 'engine', 'state.mjs'), 'utf8').replace(/\r\n/g, '\n')
  const bnStrip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  // 함수 본문 = 선언부터 첫 "\n}\n"(진짜 줄바꿈)까지. 앵커를 못 찾으면 빨강.
  const bnBody = (src, sig) => {
    const s = src.indexOf(sig)
    assert.ok(s >= 0, `${sig} 를 찾지 못했다`)
    const e = src.indexOf('\n}\n', s)
    assert.ok(e > s, `${sig} 본문 끝을 찾지 못했다`)
    return src.slice(s, e)
  }
  const bnMain = () => {
    const s = bnDaemon.indexOf('async function main(')
    const e = bnDaemon.indexOf('if (process.argv[1] === fileURLToPath')
    assert.ok(s >= 0 && e > s, 'main() 구간 앵커를 찾지 못했다')
    return bnStrip(bnDaemon.slice(s, e))
  }
  const assertOrder = (src, keys) => {
    const idx = keys.map((k) => src.indexOf(k))
    for (let i = 0; i < keys.length; i += 1) {
      assert.ok(idx[i] >= 0, `${keys[i]} 가 없다`)
      if (i > 0) assert.ok(idx[i] > idx[i - 1], `순서 위반: ${keys[i - 1]} → ${keys[i]} (${idx[i - 1]}/${idx[i]})`)
    }
  }
  const TODAY = '2026-09-30'
  const MT_TODAY = Date.parse('2026-09-30T03:00:00.000Z')
  const MT_YEST = Date.parse('2026-09-29T03:00:00.000Z')

  check('G-BN1 판독기 — 중간 깨진 줄·빈 줄·NUL 꼬리·잘린 꼬리 · 물리 줄 번호 · 던지지 않음 · readJSONL 은 여전히 던진다 · I/O 예외는 던진다', () => {
    const root = mkdtempSync(join(tmpdir(), 'bn1-'))
    try {
      const f = join(root, 't.jsonl')
      writeFileSync(f, '{"a":1}\n\n{"a":2\n{"a":3}\n\0\0\0\n{"a":4}\n{"ts":"2026-09-3')
      const r = bnState.readJSONLTolerant(f)
      assert.deepEqual(r.rows, [{ a: 1 }, { a: 3 }, { a: 4 }])
      assert.deepEqual(r.rowLineNos, [1, 4, 6])
      assert.deepEqual(r.bad.map((b) => [b.lineNo, b.rowsBefore]), [[3, 1], [5, 2], [7, 3]])
      assert.equal(Buffer.from(r.bad[2].raw).toString('utf8'), '{"ts":"2026-09-3', 'raw 가 원문 줄이 아니다')
      assert.throws(() => bnState.readJSONL(f), SyntaxError, 'readJSONL 계약이 바뀌었다 — settle-day 가 조용히 과소 정산한다')
      assert.deepEqual(bnState.readJSONLTolerant(join(root, 'none.jsonl')), { rows: [], rowLineNos: [], bad: [] })
      // I/O 예외(디렉터리 = EISDIR)는 던진다 — 빈 결과로 접으면 "오늘 거래 0" 이 된다.
      assert.throws(() => bnState.readJSONLTolerant(root), (e) => typeof e.code === 'string', 'I/O 예외를 삼켰다')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  check('G-BN2 손상 판정(R2) — mtime · 뒤 행 날짜(KST 경계 · 파티션 무관 · 무효 ts) · 날짜 미상 체결 행', () => {
    const C = (rows, bad, mtimeMs, dryRun = false) =>
      bn.classifyTradesDamage({ rows, rowLineNos: rows.map((_, i) => 100 + i), bad, mtimeMs }, TODAY, dryRun)
    const B = (lineNo, rowsBefore) => ({ lineNo, rowsBefore, raw: Buffer.from(`broken-${lineNo}`) })
    const tod = { ts: '2026-09-30T01:00:00.000Z', event: 'ORDER' }
    const yst = { ts: '2026-09-29T01:00:00.000Z', event: 'ORDER' }
    // ⓐ 잘린 마지막 줄 + mtime 오늘 → suspect
    let r = C([tod], [B(2, 1)], MT_TODAY)
    assert.deepEqual([r.suspectLines, r.pastLines], [[2], []], 'ⓐ')
    // ⓑ 같은 파일 mtime 어제 → past
    r = C([tod], [B(2, 1)], MT_YEST)
    assert.deepEqual([r.suspectLines, r.pastLines], [[], [2]], 'ⓑ mtime 어제가 과거를 증명하지 못했다')
    assert.equal(r.past[0].sha256.length, 64)
    // ⓒ 중간 깨진 줄 뒤에 KST 어제 행 → past
    r = C([yst, yst], [B(2, 1)], MT_TODAY)
    assert.deepEqual([r.suspectLines, r.pastLines], [[], [2]], 'ⓒ')
    // ⓓ 뒤에 오늘 행만 → suspect (앞의 어제 행은 증거가 아니다)
    r = C([yst, tod, tod], [B(2, 1)], MT_TODAY)
    assert.deepEqual([r.suspectLines, r.pastLines], [[2], []], 'ⓓ 오늘 행이 과거 증거가 됐다(<=)')
    // ⓔ 뒤 행 ts 무효뿐(문자열 아님 포함) → suspect
    r = C([{ ts: 'bad' }, { ts: null }, { ts: 0 }, {}], [B(1, 0)], MT_TODAY)
    assert.deepEqual([r.suspectLines, r.pastLines], [[1], []], 'ⓔ 무효 ts 가 증거가 됐다')
    // ⓕ KST 경계 — 09-29T15:30Z = KST 09-30 00:30 은 오늘이다
    r = C([{ ts: '2026-09-29T15:30:00.000Z' }], [B(1, 0)], MT_TODAY)
    assert.deepEqual(r.suspectLines, [1], 'ⓕ UTC 전일 = KST 오늘 을 과거로 봤다(slice 판정)')
    r = C([{ ts: '2026-09-29T14:59:00.000Z' }], [B(1, 0)], MT_TODAY)
    assert.deepEqual(r.pastLines, [1], 'ⓕ KST 09-29 23:59 는 과거다')
    // ⓖ 뒤 행이 다른 파티션이어도 증거다
    r = C([{ ...yst, dryRun: true }], [B(1, 0)], MT_TODAY, false)
    assert.deepEqual(r.pastLines, [1], 'ⓖ')
    // ⓗ 체결·유한 손익·같은 파티션·ts 무효 행 → 날짜 미상 항목(줄 번호는 판독기가 준 물리 번호)
    const fill = { event: 'FILL_CONFIRMED', realizedPnl: -5000, dryRun: false, ts: 'bad' }
    r = C([tod, fill], [], MT_TODAY)
    assert.deepEqual([r.suspectLines, r.pastLines], [[101], []], 'ⓗ')
    r = C([{ ...fill, ts: undefined }], [], MT_TODAY)
    assert.deepEqual(r.suspectLines, [100], 'ⓗ ts 부재')
    for (const x of [{ ...fill, dryRun: true }, { ...fill, realizedPnl: null }, { ...fill, event: 'ORDER' }]) {
      r = C([x], [], MT_TODAY)
      assert.deepEqual([r.suspectLines, r.pastLines], [[], []], `ⓗ 항목이 아니어야 한다: ${JSON.stringify(x)}`)
    }
    // 손상 없음 → 빈 판정
    assert.deepEqual(C([tod], [], MT_TODAY), { suspectLines: [], pastLines: [], past: [] })
  })

  check('G-BN3 실현손익 재생 — 무효 ts 에서 던지지 않음 · 필터 4축(이벤트·유한·파티션·KST 오늘)', () => {
    const rows = [
      { event: 'FILL_CONFIRMED', realizedPnl: -100, dryRun: false, ts: '2026-09-30T01:00:00.000Z' },
      { event: 'FILL_CONFIRMED', realizedPnl: -20, ts: '2026-09-29T15:30:00.000Z' }, // KST 오늘 00:30 · dryRun 부재 = 실거래
      { event: 'FILL_CONFIRMED', realizedPnl: -7, dryRun: false, ts: '2026-09-29T14:59:00.000Z' }, // KST 전일
      { event: 'FILL_CONFIRMED', realizedPnl: 50, dryRun: true, ts: '2026-09-30T01:00:00.000Z' },
      { event: 'FILL_CONFIRMED', realizedPnl: -1000, dryRun: false, ts: 'bad' },
      { event: 'FILL_CONFIRMED', realizedPnl: -1000, dryRun: false },
      { event: 'FILL_CONFIRMED', realizedPnl: -1000, dryRun: false, ts: null },
      { event: 'FILL_CONFIRMED', realizedPnl: null, dryRun: false, ts: '2026-09-30T01:00:00.000Z' },
      { event: 'ORDER', realizedPnl: -9, dryRun: false, ts: '2026-09-30T01:00:00.000Z' },
      null,
      5,
    ]
    assert.equal(bn.restoreRealizedToday(rows, TODAY, false), -120)
    assert.equal(bn.restoreRealizedToday(rows, TODAY, true), 50)
    assert.equal(bn.restoreRealizedToday([], TODAY, false), 0)
  })

  check('G-BN4 개행 종단 — 잘린 꼬리 +\\n 1바이트 · \\n 끝·빈 파일·없음 은 무접촉', () => {
    const root = mkdtempSync(join(tmpdir(), 'bn4-'))
    try {
      const f = join(root, 't.jsonl')
      const orig = Buffer.from('{"a":1}\n{"ts":"2026-09-3\u00ea', 'utf8').subarray(0, -1) // 멀티바이트 반쪽 꼬리
      writeFileSync(f, orig)
      assert.equal(bnState.terminateJSONLTail(f), true)
      assert.ok(readFileSync(f).equals(Buffer.concat([orig, Buffer.from('\n')])), '원본 바이트 + \\n 이 아니다')
      assert.equal(bnState.terminateJSONLTail(f), false, '두 번째 호출이 또 덧붙였다')
      for (const content of ['{"a":1}\n', '']) {
        writeFileSync(f, content)
        assert.equal(bnState.terminateJSONLTail(f), false)
        assert.equal(readFileSync(f, 'utf8'), content)
      }
      const none = join(root, 'none.jsonl')
      assert.equal(bnState.terminateJSONLTail(none), false)
      assert.ok(!existsSync(none), '없는 파일을 만들었다')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
    // 원문 보존 — 재작성 API 0건
    assert.ok(!/writeFileSync|renameSync|truncate|writeJSON\(/.test(bnStrip(bnBody(bnStateSrc, 'export function terminateJSONLTail('))), '개행 종단에 재작성 API 가 들어갔다')
  })

  check('G-BN5 배선 — readJSONL( 0 · main 순서 · 동결 분기 · trades 재작성 0 · lateBase 에 R2 0 · process.exit 기준선', () => {
    const src = bnStrip(bnDaemon)
    assert.ok(!/readJSONL\(/.test(bnDaemon), 'daemon.mjs 에 readJSONL( 가 남았다(깨진 줄 = 기동 fatal)')
    const m = bnMain()
    assertOrder(m, ['readTradesLedger(', 'establishBaseEquity(', 'restoreRealizedToday(ledger.rows', 'terminateJSONLTail(TRADES_FILE)', 'reconcileWithBroker('])
    assert.match(m, /establishBaseEquity\(startupPositions, loadTodayPlan\(\), ledger\)/, '기준 자산이 기동 판독을 받지 않는다(두 판독)')
    const iF = m.indexOf('if (ledger.error || ledger.suspectLines.length > 0) {')
    const iE = m.indexOf('} else if (ledger.pastLines.length > 0) {', iF)
    assert.ok(iF >= 0 && iE > iF, '동결 분기를 찾지 못했다')
    assert.ok(m.slice(iF, iE).includes('entryFrozen = true'), '동결 분기에 entryFrozen = true 가 없다')
    assert.ok(!m.slice(iE, m.indexOf('\n  }\n', iE)).includes('entryFrozen'), '과거 손상 분기가 동결한다(Q1 = 경고만)')
    assert.ok(!/(writeFileSync|writeJSON|renameSync|truncate\w*)\(\s*(TRADES_FILE|statePath\('trades\.jsonl'\))/.test(src), 'trades.jsonl 을 재작성한다')
    assert.equal((src.match(/entryFrozen = false/g) ?? []).length, 1, 'entryFrozen 해제 경로가 생겼다(선언 1곳뿐이어야 한다)')
    const lb = bnBody(bnDaemon, 'export async function lateBaseEquityPass(')
    assert.ok(!/classifyTradesDamage\(|readTradesLedger\(/.test(lb), 'lateBaseEquityPass 가 손상 판정을 부른다')
    assert.ok(!/restoreRealizedToday|classifyTradesDamage|entryFrozen/.test(bnBody(bnDaemon, 'async function maybeHoldingPass(')), '매도 경로에 BN 이 들어갔다')
    assert.equal((src.match(/process\.exit\(/g) ?? []).length, 5, 'process.exit 기준선(5) 변경')
    // 판독기가 readJSONL 에 위임하지 않는다(계약 분리)
    assert.ok(!/readJSONL\(/.test(bnBody(bnStateSrc, 'export function readJSONLTolerant(')))
    assert.ok(!/readJSONLTolerant/.test(bnBody(bnStateSrc, 'export function readJSONL(')))
  })

  const bnSpawn = async (root, code, extraEnv = {}, srvPort = 1) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
      cwd: REPO_ROOT_PATH,
      env: {
        ...process.env,
        STOCK_ROOT: root,
        TEMP: root,
        TMP: root,
        TMPDIR: root,
        KIS_BASE_URL: `http://127.0.0.1:${srvPort}`, // ★ 항상 덮는다 — 빠지면 게이트가 실계좌를 친다
        KIS_APP_KEY: 'gate-stub',
        KIS_APP_SECRET: 'gate-stub',
        KIS_CANO: '50000000',
        KIS_ACNT_PRDT_CD: '01',
        TRADING_MODE: 'paper',
        SUPABASE_URL: '',
        SUPABASE_SERVICE_ROLE_KEY: '',
        TELEGRAM_BOT_TOKEN: `123456:${'a'.repeat(35)}`,
        TELEGRAM_CHAT_ID: '12345',
        ...extraEnv,
      },
    })
    let out = ''
    child.stdout.on('data', (x) => (out += x))
    child.stderr.on('data', (x) => (out += x))
    const exit = await new Promise((r) => child.on('close', r))
    assert.equal(exit, 0, `자식 exit ${exit}\n${out}`)
    const line = out.split(/\r?\n/).find((l) => l.startsWith('RESULT '))
    assert.ok(line, `결과 줄 없음\n${out}`)
    return JSON.parse(line.slice(7))
  }

  await check('G-BN6 기동 KIS 경로 — 잘린 꼬리 + mtime 오늘 → 포기(손상 · KIS 0) · mtime 어제 + 오늘 행 0 → KIS 경로', async () => {
    let psbl = 0
    const srv = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      if (req.url.startsWith('/oauth2/tokenP')) return res.end(JSON.stringify({ access_token: 'bn6-stub', expires_in: 86_400 }))
      if (req.url.includes('/trading/inquire-psbl-order')) psbl += 1
      res.end(JSON.stringify({ rt_cd: '0', output: { ord_psbl_cash: '1000000' } }))
    })
    await new Promise((r) => srv.listen(0, '127.0.0.1', r))
    const root = mkdtempSync(join(tmpdir(), 'bn6-'))
    try {
      mkdirSync(join(root, 'state'))
      const yest = new Date(Date.now() - 86_400_000).toISOString()
      writeFileSync(join(root, 'state', 'trades.jsonl'), JSON.stringify({ ts: yest, event: 'ORDER', dryRun: false }) + '\n{"ts":"2026-09-3')
      const code = [
        'const tg = []',
        'const realFetch = globalThis.fetch',
        "globalThis.fetch = (u, o) => { if (String(u).startsWith('https://api.telegram.org/')) { tg.push(JSON.parse(o.body).text); return Promise.resolve(new Response('{\"ok\":true}', { status: 200 })) } return realFetch(u, o) }",
        "const d = await import('./engine/daemon.mjs')",
        "const { utimesSync } = await import('node:fs')",
        "const pos = { positions: [{ ticker: '005930', name: 'x', qty: 5, avgPrice: 70000 }] }",
        'const b0 = await d.establishBaseEquity(pos, null)',
        'await new Promise((r) => setTimeout(r, 300))',
        'const tg0 = tg.length',
        'const y = new Date(Date.now() - 86_400_000)',
        'utimesSync(process.env.BN_TRADES, y, y)',
        'const b1 = await d.establishBaseEquity(pos, null)',
        'await new Promise((r) => setTimeout(r, 300))',
        "console.log('RESULT ' + JSON.stringify({ b0, b1, tg, tg0 }))",
      ].join('\n')
      const r = await bnSpawn(root, code, { BN_TRADES: join(root, 'state', 'trades.jsonl') }, srv.address().port)
      assert.equal(r.b0, 0, '손상(오늘일 수 있음)인데 기준 자산을 확정했다')
      assert.equal(r.tg0, 1, `1차 텔레그램 ${r.tg0}건 — M3 1건이어야 한다`)
      assert.ok(r.tg[0].startsWith('🚨 기준 자산 오늘 확정 불가 — 거래 기록 손상'), r.tg[0])
      assert.equal(r.b1, 1_000_000 + 70000 * 5, 'mtime 어제(과거 손상)인데 KIS 경로로 가지 않았다')
      assert.equal(psbl, 1, `주문가능현금 조회 ${psbl}회 — 손상 기동 0 + 과거 손상 기동 1 이어야 한다`)
      assert.equal(r.tg.length, 1)
    } finally {
      await new Promise((r) => srv.close(r))
      rmSync(root, { recursive: true, force: true })
    }
  })

  await check('G-BN8 같은 날 재기동 판정 불변(R2-0) — 1·2·3회차 동일 · 마커 날짜·해시·줄 번호 불일치는 승계 없음 · suspect 비승계', async () => {
    const root = mkdtempSync(join(tmpdir(), 'bn8-'))
    try {
      mkdirSync(join(root, 'state'))
      // 자식 안의 boot() 는 main 의 R3 판독 → 마커 → R4 를 그대로 옮긴 것이다(아래 grep 이 main 쪽을 잰다).
      const code = [
        "const d = await import('./engine/daemon.mjs')",
        "const s = await import('./engine/state.mjs')",
        "const { kstParts } = await import('./engine/calendar.mjs')",
        "const fs = await import('node:fs')",
        'const T = process.env.BN_TRADES, M = process.env.BN_MARKER',
        'const today = kstParts().isoDate',
        'const y = new Date(Date.now() - 86_400_000)',
        'const boot = () => { const l = d.readTradesLedger(today); if (l.past.length) s.writeJSON(M, { date: today, past: l.past }); s.terminateJSONLTail(T); return { s: l.suspectLines, p: l.pastLines, e: l.error } }',
        'const setup = (c, old = true) => { fs.rmSync(M, { force: true }); fs.writeFileSync(T, c); if (old) fs.utimesSync(T, y, y) }',
        "const good = JSON.stringify({ ts: new Date().toISOString(), event: 'ORDER', dryRun: false }) + '\\n'",
        "const base = JSON.stringify({ ts: y.toISOString(), event: 'ORDER', dryRun: false }) + '\\n{\"ts\":\"BROKEN-A'",
        'const R = {}',
        'setup(base)',
        'R.b1 = boot()',
        'R.marker = fs.existsSync(M)',
        'fs.appendFileSync(T, good + good)',
        'R.b2 = boot()',
        'R.b3 = boot()',
        "R.prefix = fs.readFileSync(T, 'utf8') === base + '\\n' + good + good",
        // ⓐ 마커 날짜가 어제
        'setup(base); boot(); fs.appendFileSync(T, good)',
        "{ const mk = JSON.parse(fs.readFileSync(M, 'utf8')); mk.date = '2000-01-01'; s.writeJSON(M, mk) }",
        'R.a = boot()',
        // ⓑ 그 줄 원문 1바이트 변경(해시 불일치 · 줄 번호 같음)
        "setup(base); boot(); fs.writeFileSync(T, fs.readFileSync(T, 'utf8').replace('BROKEN-A', 'BROKEN-B') + good)",
        'R.b = boot()',
        // ⓒ 줄 번호만 같고 다른 깨진 줄
        "setup(base); boot(); fs.writeFileSync(T, fs.readFileSync(T, 'utf8').replace('{\"ts\":\"BROKEN-A', '{\"other\":') + good)",
        'R.c = boot()',
        // ⓒ′ 같은 원문이 다른 줄 번호로 밀림(앞 줄 삭제) → 승계 없음
        "setup(base); boot(); fs.writeFileSync(T, fs.readFileSync(T, 'utf8').split('\\n').slice(1).join('\\n') + good)",
        'R.c2 = boot()',
        // ⓓ 1회차가 suspect(mtime 오늘) → 마커에 싣지 않는다
        'setup(base, false)',
        'R.d = boot()',
        'R.dMarker = fs.existsSync(M)',
        "console.log('RESULT ' + JSON.stringify(R))",
      ].join('\n')
      const r = await bnSpawn(root, code, { BN_TRADES: join(root, 'state', 'trades.jsonl'), BN_MARKER: join(root, 'state', 'trades-damage.json') })
      assert.deepEqual(r.b1, { s: [], p: [2], e: null }, `1회차 ${JSON.stringify(r.b1)}`)
      assert.equal(r.marker, true, '1회차 과거 판정이 마커에 기록되지 않았다')
      assert.deepEqual(r.b2, r.b1, `2회차가 1회차와 다르다 ${JSON.stringify(r.b2)} — 같은 날 재기동이 동결로 뒤집힌다`)
      assert.deepEqual(r.b3, r.b1, `3회차가 1회차와 다르다 ${JSON.stringify(r.b3)}`)
      assert.equal(r.prefix, true, 'R4 가 원문 뒤 \\n 1바이트가 아니다')
      assert.deepEqual(r.a, { s: [2], p: [], e: null }, `ⓐ 다른 날짜 마커를 승계했다 ${JSON.stringify(r.a)}`)
      assert.deepEqual(r.b, { s: [2], p: [], e: null }, `ⓑ 해시 불일치를 승계했다 ${JSON.stringify(r.b)}`)
      assert.deepEqual(r.c, { s: [2], p: [], e: null }, `ⓒ 다른 줄을 승계했다 ${JSON.stringify(r.c)}`)
      assert.deepEqual(r.c2, { s: [1], p: [], e: null }, `ⓒ′ 줄 번호 불일치를 승계했다 ${JSON.stringify(r.c2)}`)
      assert.deepEqual(r.d, { s: [2], p: [], e: null }, `ⓓ ${JSON.stringify(r.d)}`)
      assert.equal(r.dMarker, false, 'ⓓ suspect 가 마커에 실렸다(비승계 위반)')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
    // main 쪽: 판정 → 마커 기록(오늘 · 과거 항목) → R4 → reconcile
    const m = bnMain()
    assertOrder(m, ['readTradesLedger(bootToday)', 'writeJSON(TRADES_DAMAGE_FILE, { date: bootToday, past: ledger.past })', 'terminateJSONLTail(TRADES_FILE)', 'reconcileWithBroker('])
    assert.match(m, /if \(ledger\.past\.length > 0\) \{/, '마커 기록 조건이 과거 항목 존재가 아니다')
  })

  check('G-BN7 문구 — M4/M5 필수 요소 · 절대 경로·줄 내용·"미설정" 0 · 5개 초과 "외 N"', () => {
    const m4 = bn.tradesDamageMessage('M4', { error: null, suspectLines: [3, 7, 9, 11, 12, 15, 20], pastLines: [] })
    assert.ok(m4.startsWith('🚨') && m4.includes('state/trades.jsonl 3, 7, 9, 11, 12번째 줄 외 2'), m4)
    for (const k of ['과소 복원', '일일 손실 한도가 느슨', '종일 신규 진입을 동결', '손절·익절은 계속', '원문은 그대로', '재기동하면 해제']) assert.ok(m4.includes(k), `M4 에 "${k}" 없음`)
    const m4e = bn.tradesDamageMessage('M4', { error: 'EBUSY', suspectLines: [], pastLines: [] })
    assert.ok(m4e.includes('판독 불가(EBUSY)'), m4e)
    const m5 = bn.tradesDamageMessage('M5', { error: null, suspectLines: [], pastLines: [4] })
    assert.ok(m5.startsWith('⚠️') && m5.includes('state/trades.jsonl 4번째 줄'), m5)
    for (const k of ['오늘 매매 영향 없음', '장후 정산·웹 체결 표시가 멈', '원문은 그대로', '고쳐']) assert.ok(m5.includes(k), `M5 에 "${k}" 없음`)
    for (const t of [m4, m4e, m5]) {
      assert.ok(!/미설정|[A-Za-z]:\\|\/Users\/|\{"/.test(t), `금지 요소: ${t}`)
    }
    // 오류는 코드만 싣는다(메시지에는 절대 경로가 들어간다)
    assert.match(bnBody(bnDaemon, 'export function readTradesLedger('), /error: String\(e\.code \?\? e\.message\)/)
  })
}

// ===========================================================================
// 후보 BO — 체결 조회 상세 행이 없을 때의 체결 확정 대체 경로 (G-BO1 ~ G-BO11)
//   docs/WORK-2026-09-30-bo-fill-confirm-fallback.md §9
//
// 잠그는 것: 상세 행(output1)이 없어도 KIS 값(체결 요약 · 잔고 증분)으로만 확정한다 · 확정 못 하면
// **가드를 유지한 채 격리**한다(⛔ 시간 경과로 pendingOrder 를 지우지 않는다 = 1회차 유령) ·
// 미확정 매수 제거는 미접수 증명일 때만 · 일일 손실 산식에서 매수 pending 수량을 뺀다.
// ===========================================================================
{
  console.log('\n후보 BO — 상세 행 없는 체결 확정')
  const boSrc = (rel) => readFileSync(join(REPO_ROOT_PATH, ...rel), 'utf8').replace(/\r\n/g, '\n')
  const boBody = (src, sig) => {
    const s = src.indexOf(sig)
    assert.ok(s >= 0, `${sig} 를 찾지 못했다`)
    const e = src.indexOf('\n}\n', s)
    assert.ok(e > s, `${sig} 본문 끝을 찾지 못했다`)
    return src.slice(s, e)
  }
  const F1 = { ordQty: 166, ccldQty: 166, ccldAmt: 7943100 } // T0 실측 2026-09-30 028050

  check('G-BO1 요약 판정 — F1 FILLED 47850 · O≠Q/C<Q/A=0 → UNKNOWN · ⓐ+C0 → CANCELED_ZERO · O0C0 → NOT_ACCEPTED', () => {
    const f = classifyCcldSummary(F1, 166, false)
    assert.deepEqual([f.kind, f.filledQty, f.avgFillPrice, f.canceled], ['FILLED', 166, 47850, false])
    assert.equal(classifyCcldSummary({ ordQty: 332, ccldQty: 332, ccldAmt: 1e7 }, 166, false).kind, 'UNKNOWN')
    // 같은 날 같은 종목·방향 주문이 둘이면 C==Q 여도 이 주문의 체결이 아닐 수 있다 — O==Q 가 막는다
    assert.equal(classifyCcldSummary({ ordQty: 332, ccldQty: 166, ccldAmt: 7943100 }, 166, false).kind, 'UNKNOWN', 'O≠Q 인데 FILLED — 다른 주문의 체결을 이 주문으로 확정했다')
    assert.equal(classifyCcldSummary({ ordQty: 166, ccldQty: 40, ccldAmt: 1e6 }, 166, false).kind, 'UNKNOWN')
    const z = classifyCcldSummary({ ordQty: 166, ccldQty: 0, ccldAmt: 0 }, 166, true)
    assert.deepEqual([z.kind, z.filledQty, z.canceled], ['CANCELED_ZERO', 0, true])
    assert.equal(classifyCcldSummary({ ordQty: 166, ccldQty: 0, ccldAmt: 0 }, 166, false).kind, 'UNKNOWN')
    // 리뷰 차단 — ⓐ 는 전량 체결에도 온다. 요약이 이 주문을 못 본(O=0) 순간 "체결 0" 으로 닫으면 유령·무추적
    assert.equal(classifyCcldSummary({ ordQty: 0, ccldQty: 0, ccldAmt: 0 }, 166, true).kind, 'UNKNOWN', 'O=0 인데 ⓐ 로 체결 0 확정 — 전량 체결 주문을 취소로 닫았다')
    assert.equal(classifyCcldSummary({ ordQty: 332, ccldQty: 0, ccldAmt: 0 }, 166, true).kind, 'UNKNOWN', 'O>Q 합산인데 ⓐ 로 체결 0 확정')
    assert.equal(classifyCcldSummary({ ordQty: 0, ccldQty: 0, ccldAmt: 0 }, 166, false).kind, 'NOT_ACCEPTED')
    assert.equal(classifyCcldSummary({ ordQty: 166, ccldQty: 166, ccldAmt: 0 }, 166, false).kind, 'UNKNOWN', 'A=0 인데 확정 — 평단이 0/NaN 이 된다')
  })

  check('G-BO2 요약 파서 — 부재·null·빈값·문자·음수 throw · F1 원문 정상 · num( 0건', () => {
    const raw = { tot_ord_qty: '166', tot_ccld_qty: '166', tot_ccld_amt: '7943100', pchs_avg_pric: '47850.0000' }
    const ok = { rt_cd: '0', msg_cd: '70070000', output1: [], output2: raw }
    assert.deepEqual(parseCcldSummary(ok), F1)
    assert.deepEqual(parseCcldSummary({ ...ok, output2: [raw] }), F1, '배열 output2')
    assert.deepEqual(parseCcldSummary({ ...ok, output2: { ...raw, tot_ord_qty: ' 166 ' } }), F1, '공백 패딩')
    assert.throws(() => parseCcldSummary({ rt_cd: '1', output2: raw }))
    assert.throws(() => parseCcldSummary({ rt_cd: '0' }), 'output2 부재')
    assert.throws(() => parseCcldSummary({ rt_cd: '0', output2: [] }), 'output2 빈 배열')
    for (const v of [undefined, null, '', '   ', 'abc', '-1']) {
      assert.throws(() => parseCcldSummary({ ...ok, output2: { ...raw, tot_ord_qty: v } }), `tot_ord_qty=${JSON.stringify(v)} 가 통과했다 — 0 세탁이면 체결된 매수가 NOT_ACCEPTED 로 제거된다`)
    }
    assert.ok(!/\bnum\(/.test(boBody(boSrc(['engine', 'kis', 'balance.mjs']), 'export function parseCcldSummary(')), 'parseCcldSummary 가 num() 을 쓴다')
  })

  check('G-BO3 잔고 증분 판정 — 매수·두 번째 매도·부분+ⓐ·무ⓐ·NO_BASE·LOCAL_DRIFT·INCONSISTENT·NO_PRICE', () => {
    const S = (O, C, A) => ({ ordQty: O, ccldQty: C, ccldAmt: A })
    const b1 = classifyBalanceDelta({ side: 'buy', Q: 166, B: 0, H: 166, P: 47850, localPre: 0, noRemaining: false, s: S(332, 166, 7943100) })
    assert.deepEqual([b1.kind, b1.filledQty, b1.avgFillPrice], ['FILLED', 166, 47850])
    // 1차 익절 30 확정 뒤 손절 50 — 요약은 두 주문 합(O=80)이라 단계 1 이 못 닫는다
    const s2 = classifyBalanceDelta({ side: 'sell', Q: 50, B: 70, H: 20, P: 0, localPre: 70, noRemaining: false, s: S(80, 80, 4e6) })
    assert.deepEqual([s2.kind, s2.filledQty, s2.avgFillPrice], ['FILLED', 50, null])
    const p1 = classifyBalanceDelta({ side: 'buy', Q: 100, B: 0, H: 40, P: 1000, localPre: 0, noRemaining: true, s: S(100, 40, 40000) })
    assert.deepEqual([p1.kind, p1.filledQty, p1.avgFillPrice, p1.canceled], ['FILLED_CLOSED', 40, 1000, true])
    assert.equal(classifyBalanceDelta({ side: 'buy', Q: 100, B: 0, H: 40, P: 1000, localPre: 0, noRemaining: false, s: S(100, 40, 40000) }).kind, 'PARTIAL_OPEN')
    // f=0 — 단순 미체결은 OPEN(부분체결로 오독 금지) · ⓐ+C=0 이어도 잔고로는 닫지 않는다(요약 O=Q 보호 우회 금지)
    assert.equal(classifyBalanceDelta({ side: 'buy', Q: 100, B: 0, H: 0, P: 0, localPre: 0, noRemaining: false, s: S(100, 0, 0) }).reason, 'OPEN')
    const z0 = classifyBalanceDelta({ side: 'sell', Q: 10, B: 10, H: 10, P: 0, localPre: 10, noRemaining: true, s: S(0, 0, 0) })
    assert.ok(z0.kind !== 'FILLED_CLOSED' && z0.reason === 'NOT_SEEN', `ⓐ + 요약 미반영을 잔고로 체결 0 확정했다: ${JSON.stringify(z0)}`)
    assert.equal(classifyBalanceDelta({ side: 'buy', Q: 166, B: null, H: 166, P: 1, localPre: 0, noRemaining: false, s: F1 }).reason, 'NO_BASE')
    assert.equal(classifyBalanceDelta({ side: 'buy', Q: 166, B: 0, H: null, P: 1, localPre: 0, noRemaining: false, s: F1 }).reason, 'NO_BALANCE')
    assert.equal(classifyBalanceDelta({ side: 'buy', Q: 166, B: 0, H: 166, P: 1, localPre: 0, noRemaining: false, s: null }).reason, 'NO_SUMMARY')
    assert.equal(classifyBalanceDelta({ side: 'buy', Q: 166, B: 0, H: 176, P: 1, localPre: 10, noRemaining: false, s: F1 }).reason, 'LOCAL_DRIFT', '로컬-브로커 불일치 위에 증분을 얹었다')
    // 수동 매수 10 이 끼었다: f=176 > Q — 그리고 f ≤ Q 여도 f > C 면 잡는다
    assert.equal(classifyBalanceDelta({ side: 'buy', Q: 166, B: 0, H: 176, P: 1, localPre: 0, noRemaining: false, s: F1 }).reason, 'INCONSISTENT')
    assert.equal(classifyBalanceDelta({ side: 'buy', Q: 166, B: 0, H: 100, P: 1, localPre: 0, noRemaining: true, s: S(166, 60, 1) }).reason, 'INCONSISTENT', 'f > C 인데 확정 — 수동분을 우리 체결로 기록한다')
    assert.equal(classifyBalanceDelta({ side: 'sell', Q: 10, B: 10, H: 12, P: 1, localPre: 10, noRemaining: false, s: F1 }).reason, 'INCONSISTENT', '음수 증분')
    assert.equal(classifyBalanceDelta({ side: 'buy', Q: 40, B: 0, H: 40, P: 0, localPre: 0, noRemaining: false, s: S(60, 60, 6e4) }).reason, 'NO_PRICE', '매수 평단을 KIS 값 없이 확정했다')
  })

  // ── G-BO4~7 · 임시 STOCK_ROOT 자식 — trades.jsonl 을 실 state/ 에 쓰지 않는다. KIS 는 전부 주입 스텁.
  const boRun = async (body) => {
    const root = mkdtempSync(join(tmpdir(), 'bo-'))
    try {
      const code = [
        `const ex = await import(${JSON.stringify(pathToFileURL(join(REPO_ROOT_PATH, 'engine', 'executor.mjs')).href)})`,
        `const { readFileSync, existsSync } = await import('node:fs')`,
        `const TR = ${JSON.stringify(join(root, 'state', 'trades.jsonl'))}`,
        `const trades = () => (existsSync(TR) ? readFileSync(TR, 'utf8').trim().split('\\n').filter(Boolean).map((l) => JSON.parse(l)) : [])`,
        `const T0 = Date.parse('2026-09-30T04:26:57.000Z')`,
        `const F1 = ${JSON.stringify(F1)}`,
        `const calls = { exec: 0, sum: 0, bal: 0 }`,
        `const po = (x = {}) => ({ orderId: '0000123', orgNo: '00950', side: 'buy', qty: 166, price: 47900, market: false, reason: 'ENTRY', submittedAt: new Date(T0).toISOString(), attempts: 1, baseQty: 0, ...x })`,
        `const pos = (x = {}, p = {}) => ({ ticker: '028050', name: 'T', qty: 166, avgPrice: 47900, lastPrice: 47900, ...x, pendingOrder: po(p) })`,
        `const opts = (sec, o = {}) => ({ now: T0 + sec * 1000,`,
        `  fetchExecutions: async () => { calls.exec++; return o.execs ?? [] },`,
        `  fetchSummary: async (a) => { calls.sum++; if (o.sumThrow) throw new Error('stub'); return typeof o.sum === 'function' ? o.sum(a) : (o.sum ?? F1) },`,
        `  fetchBalance: async () => { calls.bal++; if (o.balThrow) throw new Error('stub'); return { positions: o.bal ?? [] } } })`,
        `const out = {}`,
        body,
        `console.log('RESULT ' + JSON.stringify(out))`,
      ].join('\n')
      const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
        cwd: REPO_ROOT_PATH,
        env: {
          ...process.env,
          STOCK_ROOT: root,
          KIS_BASE_URL: 'http://127.0.0.1:1', // ★ 스텁 누락 시에도 실계좌에 닿지 않는다
          KIS_APP_KEY: 'gate-stub',
          KIS_APP_SECRET: 'gate-stub',
          KIS_CANO: '50000000',
          KIS_ACNT_PRDT_CD: '01',
          TRADING_MODE: 'paper',
          ORDER_UNCONFIRMED_MAX_SEC: '',
        },
      })
      let out = ''
      child.stdout.on('data', (x) => (out += x))
      child.stderr.on('data', (x) => (out += x))
      const exit = await new Promise((r) => child.on('close', r))
      assert.equal(exit, 0, `자식 exit ${exit}\n${out}`)
      const line = out.split(/\r?\n/).find((l) => l.startsWith('RESULT '))
      assert.ok(line, `결과 줄 없음\n${out}`)
      return JSON.parse(line.slice(7))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }

  await check('G-BO4 사고 재현 — output1 0건 · 요약 F1 · 61초 → 166주 47850 확정 · pending 해제 · ccld-summary · 잔고 0회', async () => {
    const r = await boRun(`
      const x = await ex.resolvePendingOrders([pos()], opts(61))
      const fc = trades().filter((t) => t.event === 'FILL_CONFIRMED')
      Object.assign(out, { qty: x.positions[0]?.qty, avg: x.positions[0]?.avgPrice, pending: !!x.positions[0]?.pendingOrder, fc: fc.length, by: fc[0]?.confirmedBy, fills: x.fills, ...calls })`)
    assert.deepEqual([r.qty, r.avg, r.pending], [166, 47850, false], JSON.stringify(r))
    assert.deepEqual([r.fc, r.by], [1, 'ccld-summary'])
    assert.deepEqual(r.fills, [{ ticker: '028050', side: 'buy', filledQty: 166, baseQty: 0 }], 'fills 에 baseQty 가 없다(R9 원장 보정의 입력)')
    assert.deepEqual([r.sum, r.bal], [1, 0], '요약 FILLED 인데 잔고를 불렀다')
  })

  await check('G-BO5 잔고 증분 확정 — 요약 UNKNOWN(O=332) · H=B+Q → balance-delta · 대상 2건이어도 잔고 1회', async () => {
    const r = await boRun(`
      const sum = (a) => (a.ticker === '028050' ? { ordQty: 332, ccldQty: 166, ccldAmt: 7943100 } : { ordQty: 20, ccldQty: 10, ccldAmt: 10000 })
      const bal = [{ ticker: '028050', qty: 166, avgPrice: 47850 }, { ticker: '000660', qty: 10, avgPrice: 1000 }]
      const x = await ex.resolvePendingOrders([pos(), pos({ ticker: '000660', qty: 10, avgPrice: 1100 }, { orderId: '0000124', qty: 10, price: 1100 })], opts(61, { sum, bal }))
      const fc = trades().filter((t) => t.event === 'FILL_CONFIRMED')
      Object.assign(out, { n: x.positions.filter((p) => p.pendingOrder).length, by: fc.map((t) => t.confirmedBy), avg: x.positions.map((p) => p.avgPrice), ...calls })`)
    assert.equal(r.n, 0, JSON.stringify(r))
    assert.deepEqual(r.by, ['balance-delta', 'balance-delta'])
    assert.deepEqual(r.avg, [47850, 1000])
    assert.equal(r.bal, 1, `잔고가 사이클당 1회가 아니다 (${r.bal}회)`)
  })

  await check('G-BO6 정상일 +0 · 유령 없음 — 행 있음·59초 조회 0 · NO_BASE 181/1000초 가드 유지 · 격리 1회 · 12회 뒤 조회 0', async () => {
    const r = await boRun(`
      await ex.resolvePendingOrders([pos()], opts(200, { execs: [{ orderId: '0000123', filledQty: 0, canceled: false }] }))
      out.row = { ...calls }
      await ex.resolvePendingOrders([pos()], opts(59))
      out.early = { ...calls }
      const U = { ordQty: 332, ccldQty: 166, ccldAmt: 7943100 }
      const a = await ex.resolvePendingOrders([pos({}, { baseQty: null })], opts(181, { sum: U }))
      const b = await ex.resolvePendingOrders(a.positions, opts(1000, { sum: U }))
      const p = b.positions[0]
      Object.assign(out, { pend: !!p?.pendingOrder, qty: p?.qty, avg: p?.avgPrice, fc: trades().filter((t) => t.event === 'FILL_CONFIRMED').length,
        iso: a.isolated.length + b.isolated.length, code: a.isolated[0]?.reasonCode, checked: a.checked.length, cc: p?.pendingOrder?.checkCount })
      const before = calls.sum
      await ex.resolvePendingOrders([pos({}, { baseQty: null, checkCount: 12, checkedAt: new Date(T0).toISOString() })], opts(5000, { sum: U }))
      out.capped = calls.sum - before`)
    assert.deepEqual([r.row.sum, r.row.bal], [0, 0], '상세 행이 있는데 대체 조회를 했다(정상일 +0 위반)')
    assert.deepEqual([r.early.sum, r.early.bal], [0, 0], '60초 전에 조회했다')
    assert.equal(r.pend, true, '확정 못 한 pending 의 가드가 풀렸다 — 1회차 유령(주문수량 든 채 pendingOrder 제거)')
    assert.deepEqual([r.qty, r.avg, r.fc], [166, 47900, 0], '확정 없이 수량·평단이 바뀌었거나 FILL_CONFIRMED 가 남았다')
    assert.equal(r.iso, 1, `격리 알림 ${r.iso}회`)
    assert.equal(r.code, 'NO_BASE')
    assert.deepEqual([r.checked, r.cc], [1, 2], '점검 필드가 갱신되지 않았다(daemon 저장 신호)')
    assert.equal(r.capped, 0, '점검 상한 12회 뒤에도 조회했다')
  })

  await check('G-BO7 미확정 만료 — 매수 FILLED 확정 · NOT_ACCEPTED 제거 · 그 밖/throw 격리 유지 · 매도 그 밖 가드 해제', async () => {
    const r = await boRun(`
      const un = (x = {}, p = {}) => pos(x, { orderId: null, orgNo: null, status: 'unconfirmed', unconfirmedSince: new Date(T0).toISOString(), unconfirmedReason: 'timeout', ...p })
      const U = { ordQty: 332, ccldQty: 166, ccldAmt: 7943100 }
      const f = await ex.resolvePendingOrders([un()], opts(181))
      out.filled = [f.positions[0]?.qty, f.positions[0]?.avgPrice, !!f.positions[0]?.pendingOrder, f.unconfirmedExpired.length]
      const n = await ex.resolvePendingOrders([un()], opts(181, { sum: { ordQty: 0, ccldQty: 0, ccldAmt: 0 } }))
      out.na = [n.positions.length, n.removed, n.unconfirmedExpired[0]?.outcome]
      const o = await ex.resolvePendingOrders([un({}, { baseQty: null })], opts(181, { sum: U }))
      out.other = [o.positions.length, !!o.positions[0]?.pendingOrder, o.positions[0]?.qty, o.unconfirmedExpired[0]?.outcome, o.removed.length]
      const o2 = await ex.resolvePendingOrders(o.positions, opts(1000, { sum: U }))
      out.again = [o2.unconfirmedExpired.length, !!o2.positions[0]?.pendingOrder]
      const t = await ex.resolvePendingOrders([un()], opts(181, { sumThrow: true }))
      out.thr = [t.positions.length, !!t.positions[0]?.pendingOrder, t.unconfirmedExpired[0]?.outcome]
      const s = await ex.resolvePendingOrders([un({}, { side: 'sell', reason: 'STOP_LOSS', baseQty: null })], opts(181, { sum: U }))
      out.sell = [s.positions.length, !!s.positions[0]?.pendingOrder, s.unconfirmedExpired[0]?.outcome]`)
    assert.deepEqual(r.filled, [166, 47850, false, 0], `FILLED ${JSON.stringify(r.filled)}`)
    assert.deepEqual(r.na, [0, ['028050'], 'REMOVED'])
    assert.deepEqual(r.other, [1, true, 166, 'ISOLATED', 0], '미접수 증명 없이 매수 포지션을 지웠다 — 체결됐다면 실보유가 무추적이 된다')
    assert.deepEqual(r.again, [0, true], '만료 이벤트가 두 번 나갔거나 격리가 풀렸다')
    assert.deepEqual(r.thr, [1, true, 'ISOLATED'], '요약 throw 에 매수를 지웠다')
    assert.deepEqual(r.sell, [1, false, 'RELEASED'], '매도 만료 기존 동작(가드 해제·포지션 유지)이 바뀌었다')
  })

  check('G-BO8 일일 손실 산식 — 매수 pending 수량 제외 · 기보유분만 · 매도 pending 전량', () => {
    const P = (x) => ({ ticker: 'A', avgPrice: 1000, lastPrice: 900, ...x })
    assert.equal(unrealizedPnlKRW([P({ qty: 166, pendingOrder: { side: 'buy', qty: 166 } })]), 0, '체결 미확정 매수 수량의 평가손이 한도 산식에 들어갔다')
    assert.equal(unrealizedPnlKRW([P({ qty: 15, pendingOrder: { side: 'buy', qty: 5 } })]), -1000)
    assert.equal(unrealizedPnlKRW([P({ qty: 10, pendingOrder: { side: 'sell', qty: 10 } })]), -1000)
    assert.equal(unrealizedPnlKRW([P({ qty: 10 })]), -1000)
    const d = boBody(boSrc(['engine', 'daemon.mjs']), 'function dailyPnlPct(')
    assert.match(d, /unrealizedPnlKRW\(positions\)/, 'dailyPnlPct 가 보정된 산식을 쓰지 않는다')
  })

  check('G-BO9 원장 보정 — 키 없음 + baseQty 0 매수 166 → 166 · baseQty 없음 → 미생성 · 매도 10-10 → 0', () => {
    const m = initHeldQty([])
    applyFillToHeldQty(m, { ticker: '028050', side: 'buy', filledQty: 166, baseQty: 0 })
    assert.equal(m.get('028050'), 166, '오늘 산 종목의 원장 키가 생기지 않았다 — 같은 날 매도의 baseQty 가 null 이 된다')
    applyFillToHeldQty(m, { ticker: '999999', side: 'buy', filledQty: 5 })
    assert.equal(m.has('999999'), false, 'baseQty 없는 체결이 키를 만들었다(G-E6i 추정 상한 금지)')
    applyFillToHeldQty(m, { ticker: '777777', side: 'sell', filledQty: 10, baseQty: 10 })
    assert.equal(m.get('777777'), 0)
    applyFillToHeldQty(m, { ticker: '666666', side: 'sell', filledQty: 11, baseQty: 10 })
    assert.equal(m.has('666666'), false, '음수 기준이 키를 만들었다')
    // baseQtyOf — 원장 null → null · 키 → 값 · 신규 진입 → 0 · 그 밖 → null
    assert.equal(baseQtyOf(null, 'A', 'buy', []), null)
    assert.equal(baseQtyOf(m, '028050', 'sell', []), 166)
    assert.equal(baseQtyOf(m, 'NEW', 'buy', []), 0)
    assert.equal(baseQtyOf(m, 'NEW', 'buy', [{ ticker: 'NEW' }]), null)
    assert.equal(baseQtyOf(m, 'NEW', 'sell', []), null)
  })

  check('G-BO10 ⓐ 인식 — 모의 문구 true · 주문 불가 false · 분기가 cancelAttempts 증가 앞', () => {
    assert.equal(isNoRemainingCancelError({ msg1: '모의투자 정정/취소할 수량이 없습니다.' }), true)
    assert.equal(isNoRemainingCancelError({ msg1: '정정취소할 수량이 없습니다' }), true)
    assert.equal(isNoRemainingCancelError({ msg1: '주문 불가' }), false)
    assert.equal(isNoRemainingCancelError(new Error('KIS 주문 취소 타임아웃')), false)
    const c = boBody(boSrc(['engine', 'daemon.mjs']), 'async function cancelStalePendings(')
    const i = c.indexOf('if (isNoRemainingCancelError(e)) {')
    const j = c.indexOf('po.cancelAttempts = attempts + 1')
    assert.ok(i > 0 && j > i, 'ⓐ 분기가 cancelAttempts 증가 앞에 없다 — 전량 체결이 실패 3회로 세어져 거짓 경보가 나간다')
    assert.match(c.slice(i, j), /po\.noRemainingAt = [\s\S]*?continue/, 'ⓐ 분기가 noRemainingAt 기록 후 continue 하지 않는다')
    assert.match(c, /if \(po\.noRemainingAt\) continue/, 'ⓐ 뒤 재취소 가드가 없다')
    const o = boBody(boSrc(['engine', 'kis', 'order.mjs']), 'export async function cancel(')
    assert.match(o, /err\.msgCd = j\?\.msg_cd/, '취소 예외에 msgCd 가 없다')
  })

  check('G-BO11 배선 · 가드 불변 — 두 호출부 baseQty · 보유 루프 pending 스킵 · 일일손실 pending 제외 · PENDING_BLIND 0', () => {
    const d = boSrc(['engine', 'daemon.mjs'])
    const calls = [...d.matchAll(/executeSignal\(sig, \{[\s\S]{0,200}?\}\)/g)].map((m) => m[0])
    assert.equal(calls.length, 2)
    for (const c of calls) assert.match(c, /baseQty: baseQtyOf\(heldQtyByTicker, sig\.ticker, '(buy|sell)'/, `baseQty 미전달: ${c}`)
    assert.match(boBody(d, 'async function maybeHoldingPass('), /if \(hasPendingOrder\(p\)\) continue/, '보유 루프 pending 가드가 없다')
    assert.match(boSrc(['engine', 'risk.mjs']), /!p\.pendingOrder/, 'dailyLossExitSignals 의 pending 제외가 없다')
    const ex = boSrc(['engine', 'executor.mjs'])
    assert.ok(!ex.includes('PENDING_BLIND'), '1회차 가드 해제 경로(PENDING_BLIND)가 있다')
    assert.match(boBody(d, 'async function tick('), /r\.checked\?\.length/, '점검 필드 변경이 저장되지 않는다')
  })

  // -------------------------------------------------------------------------
  // 후보 BU — 우리 취소가 수락된 체결 0 주문의 확정 · 포기된 격리의 일자 경계 (G-BU1 ~ G-BU8)
  //   docs/WORK-2026-10-06-bu-canceled-zero-isolation.md §9 · BO 의 boRun 하네스를 그대로 쓴다.
  // 잠그는 것: 체결 0 확정의 근거는 언제나 `C === 0 && H === B`(KIS 값)이고 시간은 신뢰 조건일 뿐이다 ·
  // 정착 ① 은 **취소 수락**(cancelAcceptedAt)만 증거로 친다 · 점검 상한은 점검일 기준이다.
  // -------------------------------------------------------------------------
  console.log('\n후보 BU — 취소 수락 체결 0 확정 · 포기 격리 일자 경계')
  const S0 = (O, C, A) => ({ ordQty: O, ccldQty: C, ccldAmt: A })

  check('G-BU1 단계 2 정착 — settled+C0+H=B → CANCELED_ZERO · 미정착 OPEN/NOT_SEEN · C>0·H≠B·LOCAL_DRIFT 는 닫지 않음', () => {
    const base = { side: 'buy', Q: 28, B: 0, H: 0, P: 0, localPre: 0, noRemaining: true, s: S0(0, 0, 0) }
    const z = classifyBalanceDelta({ ...base, settled: true })
    assert.deepEqual([z.kind, z.filledQty, z.avgFillPrice, z.canceled], ['CANCELED_ZERO', 0, null, true], JSON.stringify(z))
    assert.equal(classifyBalanceDelta({ ...base, settled: false }).reason, 'NOT_SEEN', '정착 전 체결 0 을 닫았다(BO 동시 지연 방어 우회)')
    assert.equal(classifyBalanceDelta({ ...base, noRemaining: false, settled: false }).reason, 'OPEN')
    assert.equal(classifyBalanceDelta(base).reason, 'NOT_SEEN', 'settled 미전달이 정착으로 읽혔다')
    const c5 = classifyBalanceDelta({ ...base, settled: true, s: S0(28, 5, 209500) })
    assert.equal(c5.kind, 'OPEN', `요약 체결 5 인데 체결 0 으로 닫았다 — 체결을 지운다: ${JSON.stringify(c5)}`)
    const f = classifyBalanceDelta({ ...base, settled: true, H: 28, P: 41900, s: S0(28, 28, 1173200) })
    assert.deepEqual([f.kind, f.filledQty, f.avgFillPrice], ['FILLED', 28, 41900])
    assert.equal(classifyBalanceDelta({ ...base, settled: true, H: 28, P: 41900 }).reason, 'INCONSISTENT', '잔고가 움직였는데 정착으로 체결 0')
    assert.equal(classifyBalanceDelta({ ...base, settled: true, localPre: 5 }).reason, 'LOCAL_DRIFT')
  })

  check('G-BU2 정착 판정 — 수락+ⓐ 599초 false · 600초 true · 요청만/수락만 false · 전일 true · KST 경계 · 판독 불가 false', () => {
    const T = Date.parse('2026-10-06T00:05:30.000Z') // KST 09:05:30
    const iso = (s) => new Date(T + s * 1000).toISOString()
    const same = { submittedAt: iso(0), cancelAcceptedAt: iso(101), noRemainingAt: iso(199) }
    assert.equal(isSettled(same, T + 700 * 1000), false, '수락 후 599초에 정착')
    assert.equal(isSettled(same, T + 701 * 1000), true)
    assert.equal(isSettled({ submittedAt: iso(0), cancelRequestedAt: iso(101), noRemainingAt: iso(199) }, T + 1101e3), false, 'cancelRequestedAt(실패에도 찍힘)을 수락으로 읽었다')
    assert.equal(isSettled({ submittedAt: iso(0), cancelAcceptedAt: iso(101) }, T + 1101e3), false, 'ⓐ 없이 정착')
    assert.equal(isSettled({ submittedAt: '2026-10-05T05:00:00.000Z' }, T), true, '전일 주문이 정착이 아니다')
    // UTC 날짜는 전일이지만 KST 로는 오늘(08:00) — UTC 로 자르면 오늘 주문을 정착 ② 로 닫는다
    assert.equal(isSettled({ submittedAt: '2026-10-05T23:00:00.000Z' }, T), false, 'KST 가 아니라 UTC 날짜로 판정했다')
    assert.equal(isSettled({ ...same, submittedAt: 'garbage' }, T + 1101e3), false)
    assert.equal(isSettled({ cancelAcceptedAt: iso(101), noRemainingAt: iso(199) }, T + 1101e3), false, 'submittedAt 부재인데 정착')
  })

  const BU_PRE = `
      const iso = (s) => new Date(T0 + s * 1000).toISOString()
      const Z = { ordQty: 0, ccldQty: 0, ccldAmt: 0 }
      const p0 = (p = {}) => pos({ ticker: '003160', qty: 28, avgPrice: 41900, lastPrice: 41900 },
        { qty: 28, price: 41900, cancelRequestedAt: iso(101), cancelAttempts: 1, cancelAcceptedAt: iso(101), noRemainingAt: iso(199), ...p })
      const fcs = () => trades().filter((t) => t.event === 'FILL_CONFIRMED')`

  await check('G-BU3 사고 재현 — 수락 +101 · ⓐ +199 · 요약 0 · 잔고 행 없음 → +700 유지·알림 보류 · +800 체결 0 확정', async () => {
    const r = await boRun(`${BU_PRE}
      const a = await ex.resolvePendingOrders([p0()], opts(700, { sum: Z }))
      out.a = { n: a.positions.length, pend: !!a.positions[0]?.pendingOrder, fc: fcs().length, iso: a.isolated.length }
      const b = await ex.resolvePendingOrders(a.positions, opts(800, { sum: Z }))
      out.b = { n: b.positions.length, removed: b.removed, fc: fcs().map((t) => [t.filledQty, t.confirmedBy]), fills: b.fills, iso: b.isolated.length }
      const { cancelAcceptedAt, ...noAcc } = p0().pendingOrder
      const c = await ex.resolvePendingOrders([{ ...p0(), pendingOrder: noAcc }], opts(700, { sum: Z }))
      const d = await ex.resolvePendingOrders(c.positions, opts(800, { sum: Z }))
      out.ctl = { iso: c.isolated.length, pend: !!d.positions[0]?.pendingOrder }`)
    assert.deepEqual(r.a, { n: 1, pend: true, fc: 0, iso: 0 }, `정착 전에 닫았거나 격리 알림이 보류되지 않았다: ${JSON.stringify(r.a)}`)
    assert.deepEqual([r.b.n, r.b.removed, r.b.fc, r.b.iso], [0, ['003160'], [[0, 'balance-delta']], 0], `정착 뒤 체결 0 확정 실패: ${JSON.stringify(r.b)}`)
    assert.deepEqual(r.b.fills, [{ ticker: '003160', side: 'buy', filledQty: 0, baseQty: 0 }])
    assert.deepEqual(r.ctl, { iso: 1, pend: true }, `수락 기록 없는 주문이 보류·확정됐다(cancelRequestedAt·ⓐ 단독은 증거가 아니다): ${JSON.stringify(r.ctl)}`)
  })

  await check('G-BU4 경합 방어 — 정착 뒤 요약 체결 28 → FILLED · 요약 0 + 잔고 28 → pending 유지(INCONSISTENT)', async () => {
    const r = await boRun(`${BU_PRE}
      const a = await ex.resolvePendingOrders([p0()], opts(700, { sum: Z }))
      const b = await ex.resolvePendingOrders(a.positions, opts(800, { sum: { ordQty: 28, ccldQty: 28, ccldAmt: 1173200 } }))
      out.f = [b.positions[0]?.qty, b.positions[0]?.avgPrice, !!b.positions[0]?.pendingOrder]
      const a2 = await ex.resolvePendingOrders([p0()], opts(700, { sum: Z }))
      const c = await ex.resolvePendingOrders(a2.positions, opts(800, { sum: Z, bal: [{ ticker: '003160', qty: 28, avgPrice: 41900 }] }))
      out.inc = [c.positions.length, !!c.positions[0]?.pendingOrder, c.positions[0]?.qty, c.isolated[0]?.reasonCode]`)
    assert.deepEqual(r.f, [28, 41900, false], `체결된 주문을 확정하지 못했다: ${JSON.stringify(r.f)}`)
    assert.deepEqual(r.inc, [1, true, 28, 'INCONSISTENT'], `잔고가 움직였는데 체결 0 으로 닫았다 — 실보유 무추적: ${JSON.stringify(r.inc)}`)
  })

  await check('G-BU5 매도 대칭 — 매도 50 · B50 H50 · 수락+ⓐ+600초 · 요약 0 → pending 해제 · qty 50 · 실현손익 0', async () => {
    const r = await boRun(`${BU_PRE}
      const s0 = pos({ ticker: '003160', qty: 50, avgPrice: 40000, lastPrice: 41900 },
        { side: 'sell', qty: 50, price: 42000, reason: 'TAKE_PROFIT_1', baseQty: 50, cancelAcceptedAt: iso(91), noRemainingAt: iso(150) })
      const x = await ex.resolvePendingOrders([s0], opts(691, { sum: Z, bal: [{ ticker: '003160', qty: 50, avgPrice: 40000 }] }))
      Object.assign(out, { n: x.positions.length, pend: !!x.positions[0]?.pendingOrder, qty: x.positions[0]?.qty, pnl: x.realizedPnlKRW,
        fills: x.fills, fc: fcs().map((t) => [t.filledQty, t.confirmedBy]) })`)
    assert.deepEqual([r.n, r.pend, r.qty, r.pnl], [1, false, 50, 0], `매도 체결 0 이 확정되지 않았다(실보유 무감시 잔존): ${JSON.stringify(r)}`)
    assert.deepEqual(r.fills, [{ ticker: '003160', side: 'sell', filledQty: 0, baseQty: 50 }])
    assert.deepEqual(r.fc, [[0, 'balance-delta']])
  })

  await check('G-BU6 일자 경계 — 전일·12회 → 오늘 재점검 · 체결 0 제거 · O>Q 혼합 FILLED 41900 · 미확정 격리 동일 · 같은 날 12회 조회 0', async () => {
    const r = await boRun(`${BU_PRE}
      const Y = { submittedAt: iso(-86400), checkCount: 12, checkedAt: iso(-86400 + 3000), cancelAcceptedAt: undefined, noRemainingAt: undefined, cancelRequestedAt: undefined }
      let k = calls.sum
      const a = await ex.resolvePendingOrders([p0(Y)], opts(10, { sum: Z }))
      out.zero = { called: calls.sum - k, n: a.positions.length, removed: a.removed }
      const b = await ex.resolvePendingOrders([p0(Y)], opts(10, { sum: { ordQty: 56, ccldQty: 28, ccldAmt: 1173200 }, bal: [{ ticker: '003160', qty: 28, avgPrice: 41900 }] }))
      out.fill = [b.positions[0]?.qty, b.positions[0]?.avgPrice, !!b.positions[0]?.pendingOrder, fcs().at(-1)?.confirmedBy]
      const U = p0({ ...Y, orderId: null, orgNo: null, status: 'unconfirmed', unconfirmedSince: iso(-86400), unconfirmedReason: 'timeout', isolatedAlertedAt: iso(-86400 + 200) })
      const c = await ex.resolvePendingOrders([U], opts(10, { sum: Z }))
      out.unc = [c.positions.length, c.removed]
      const nb = await ex.resolvePendingOrders([p0({ ...Y, baseQty: null })], opts(10, { sum: Z }))
      out.reset = [!!nb.positions[0]?.pendingOrder, nb.positions[0]?.pendingOrder?.checkCount, nb.isolatedGaveUp.length]
      k = calls.sum
      await ex.resolvePendingOrders([p0({ checkCount: 12, checkedAt: iso(100), cancelAcceptedAt: undefined, noRemainingAt: undefined })], opts(5000, { sum: Z }))
      out.capped = calls.sum - k`)
    assert.deepEqual(r.zero, { called: 1, n: 0, removed: ['003160'] }, `포기된 전일 격리가 오늘 결론나지 않았다: ${JSON.stringify(r.zero)}`)
    assert.deepEqual(r.fill, [28, 41900, false, 'balance-delta'], `전일 체결 매수 확정 실패: ${JSON.stringify(r.fill)}`)
    assert.deepEqual(r.unc, [0, ['003160']], `미확정 격리 매수가 다음 날 결론나지 않았다: ${JSON.stringify(r.unc)}`)
    assert.deepEqual(r.reset, [true, 1, 0], `점검 카운트가 날짜로 초기화되지 않았다: ${JSON.stringify(r.reset)}`)
    assert.equal(r.capped, 0, '같은 날 12회 뒤에도 조회했다(BO 상한 위반)')
  })

  check('G-BU7 취소 수락 배선 — cancelStalePendings 의 await cancel( ~ catch 사이 1건 · catch·공통 꼬리 0건', () => {
    const c = boBody(boSrc(['engine', 'daemon.mjs']), 'async function cancelStalePendings(').replace(/\/\/.*$/gm, '')
    const a = c.indexOf('await cancel(')
    const k = c.indexOf('} catch (e) {', a)
    assert.ok(a > 0 && k > a && c.includes('po.cancelAttempts = attempts + 1', k), '구조를 찾지 못했다')
    const n = (t) => (t.match(/cancelAcceptedAt\s*=/g) ?? []).length
    assert.equal(n(c.slice(a, k)), 1, '취소 성공 분기에 cancelAcceptedAt 기록이 없다 — 정착 ① 이 영영 성립하지 않는다')
    assert.equal(n(c.slice(k)), 0, 'catch·공통 꼬리에 cancelAcceptedAt — 실패한 취소가 체결 0 확정의 증거가 된다')
    assert.equal(n(c.slice(0, a)), 0, 'await cancel( 앞에 cancelAcceptedAt')
  })

  await check('G-BU8 문구 — gaveUp: 다음 거래일·동기화가 멈춥니다·격리 해제 · 옛 "재기동 전 pendingOrder 정리" 0건', async () => {
    const tpl = await import(pathToFileURL(join(REPO_ROOT_PATH, 'engine', 'notify', 'templates.mjs')).href)
    const d = { ticker: '003160', name: '일진디스플', side: 'buy', qty: 28, reasonCode: 'NOT_SEEN', brokerQty: 0, baseQty: 0, elapsedSec: 2739, checkCount: 12, mode: 'paper', ts: new Date() }
    const g = tpl.isolatedPendingMessage({ ...d, gaveUp: true })
    for (const w of ['다음 거래일', '동기화가 멈춥니다', '격리 해제']) assert.ok(g.includes(w), `gaveUp 알림에 "${w}" 없음:\n${g}`)
    const o = tpl.isolatedPendingMessage({ ...d, gaveUp: false })
    assert.ok(o.includes('동기화가 멈춥니다') && !o.includes('다음 거래일'), o)
    for (const m of [g, o]) assert.ok(!m.includes('데몬 재기동 전 pendingOrder 정리'), '틀린 안내(재기동은 pending 을 정리하지 않는다)가 남았다')
    assert.match(boSrc(['docs', 'ARCHITECTURE.md']), /\*\*격리 해제\(수동 정리\)\*\*/, 'ARCHITECTURE §6.2 에 "격리 해제" 절차가 없다')
  })
}

// ---------------------------------------------------------------------------
// 후보 BH — 장전 1단계 KIS 일시 장애 재시도 (G-BH1~9)
// ---------------------------------------------------------------------------
console.log('\n장전 1단계 KIS 일시 장애 재시도 (BH)')
{
  const bhRead = (p) => readFileSync(join(REPO_ROOT_PATH, ...p), 'utf8').replace(/\r\n/g, '\n')
  const bhStrip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  /** 함수 본문 — 경계는 **진짜 줄바꿈**의 열 0 `}` 다(이스케이프하면 -1 → 파일 전체가 검사 대상이 된다). */
  const bhFn = (src, head) => {
    const a = src.indexOf(head)
    assert.ok(a >= 0, `${head} 를 찾지 못했다`)
    const b = src.indexOf('\n}\n', a)
    assert.ok(b > a, `${head} 의 끝을 찾지 못했다`)
    const body = src.slice(a, b)
    assert.ok(body.length < src.length / 2, `${head} 본문 추출이 이상하다(${body.length}자 / 파일 ${src.length}자)`)
    return body
  }
  /** `fail(` 호출 전문(짝 괄호까지). */
  const bhFailCalls = (body) => {
    const out = []
    for (let i = body.indexOf('fail('); i >= 0; i = body.indexOf('fail(', i + 1)) {
      if (/\w/.test(body[i - 1] ?? '')) continue // `function fail(` 등 식별자 일부 제외
      const close = arMatchBrace(body, i + 4)
      assert.ok(close > i, `fail( 호출의 짝을 찾지 못했다: ${body.slice(i, i + 80)}`)
      out.push(body.slice(i, close + 1))
    }
    return out
  }
  const bhPmCode = bhStrip(bhRead(['scripts', 'premarket.mjs']))
  const pm = PREMARKET_MOD

  /**
   * KIS 스텁 — 경로별 응답을 `routes(pathname)` 이 정한다. 반환 `'hang'` 이면 **응답하지 않는다**
   * (TCP 만 붙고 무응답 · 09-29 관측 형태). ★ 자식은 비동기 spawn(agRun) — spawnSync 면 이 서버가 못 돈다.
   */
  const bhStub = async (routes) => {
    const hits = new Map()
    const server = createServer((req, res) => {
      const p = new URL(req.url, 'http://127.0.0.1').pathname
      hits.set(p, (hits.get(p) ?? 0) + 1)
      const r = routes(p)
      if (r === 'hang') return
      const body = typeof r?.body === 'string' ? r.body : JSON.stringify(r?.body ?? {})
      res.writeHead(r?.status ?? 404, { 'content-type': 'application/json' })
      res.end(body)
    })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    return {
      url: `http://127.0.0.1:${server.address().port}`,
      hits,
      close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r) }),
    }
  }
  const TOKEN_OK = { status: 200, body: { access_token: 'gate-stub', expires_in: 86_400 } }
  const bhRunChild = async (script, args, routes, extraEnv = {}, timeoutMs = 60_000) => {
    const stub = await bhStub(routes)
    const root = mkdtempSync(join(tmpdir(), 'gate-bh-'))
    try {
      const t0 = Date.now()
      const r = await agRun([join(REPO_ROOT_PATH, 'scripts', script), ...args], { ...agStubEnv(root, stub.url), ...extraEnv }, timeoutMs)
      return { ...r, ms: Date.now() - t0, hits: stub.hits }
    } finally {
      await stub.close()
      rmSync(root, { recursive: true, force: true })
    }
  }

  check('G-BH1 토큰 태깅 — reject·5xx·403+EGW00133 만 transient · 다른 403·비-JSON·토큰 부재는 아님 (fetch 스텁 · 캐시 격리)', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'bh1-'))
    const authUrl = pathToFileURL(join(REPO_ROOT_PATH, 'engine', 'kis', 'auth.mjs')).href
    const script =
      `const m = await import(${JSON.stringify(authUrl)})\n` +
      'let mode\n' +
      'globalThis.fetch = async () => {\n' +
      "  if (mode === 'a') throw new DOMException('signal timed out', 'TimeoutError')\n" +
      "  if (mode === 'b') return new Response('busy', { status: 503 })\n" +
      "  if (mode === 'c') return new Response(JSON.stringify({ error_code: 'EGW00133', error_description: '접근토큰 발급 잠시 후 다시 시도하세요(1분당 1회)' }), { status: 403 })\n" +
      "  if (mode === 'd') return new Response(JSON.stringify({ error_code: 'EGW00103', error_description: 'EGW00133 아님' }), { status: 403 })\n" +
      "  if (mode === 'e') return new Response('EGW00133 forbidden', { status: 403 })\n" +
      "  return new Response(JSON.stringify({ foo: 1 }), { status: 200 })\n" +
      '}\n' +
      'const out = {}\n' +
      "for (const k of ['a', 'b', 'c', 'd', 'e', 'f']) {\n" +
      '  mode = k\n' +
      "  try { await m.getToken(); out[k] = 'resolved' } catch (e) { out[k] = { t: e.transient ?? null, msg: e.message } }\n" +
      '}\n' +
      'console.log(JSON.stringify(out))\n'
    try {
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        env: {
          ...process.env,
          TEMP: tmp, TMP: tmp, TMPDIR: tmp,
          KIS_BASE_URL: 'https://bh1-gate.invalid',
          KIS_APP_KEY: 'BH1GATEKEY0000', KIS_APP_SECRET: 'BH1GATESECRET0000',
        },
        encoding: 'utf8',
        timeout: 30_000,
      })
      assert.equal(r.status, 0, `자식 실패: ${r.stdout}${r.stderr}`)
      const out = JSON.parse(r.stdout.trim().split('\n').pop())
      assert.equal(out.a.t, true, `ⓐ reject 가 transient 가 아니다: ${JSON.stringify(out.a)}`)
      assert.match(out.a.msg, /^KIS 토큰 발급 실패: 타임아웃 \d+ms$/, 'ⓐ 메시지가 바뀌었다(R1-3)')
      assert.equal(out.b.t, true, `ⓑ 503 이 transient 가 아니다: ${JSON.stringify(out.b)}`)
      assert.equal(out.c.t, true, `ⓒ 403+EGW00133 이 transient 가 아니다: ${JSON.stringify(out.c)}`)
      assert.match(out.c.msg, /1분당 1회 제한/, 'ⓒ 발급 제한 안내가 사라졌다(술어 1벌)')
      assert.notEqual(out.d.t, true, 'ⓓ 403 다른 error_code 가 transient 다 — 앱키·권한 오류를 23분 두드린다')
      assert.doesNotMatch(out.d.msg, /1분당 1회 제한/, 'ⓓ 안내가 문구 포함 여부로 붙었다(필드 비교가 아니다)')
      assert.notEqual(out.e.t, true, 'ⓔ 403 비-JSON 본문이 transient 다 — 문구 파싱이다')
      assert.notEqual(out.f.t, true, 'ⓕ 200 + access_token 부재가 transient 다')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  await check('G-BH2 자식 종료 코드 — 지수 503/rt_cd/무응답 → 75 · 토큰 403(비-133)·지수 4xx → 1 · 순위 503/rt_cd → 75 · 무응답은 유한 시간', async () => {
    const IDX = '/uapi/domestic-stock/v1/quotations/inquire-index-price'
    const VR = '/uapi/domestic-stock/v1/quotations/volume-rank'
    const mi = (idx, tok = TOKEN_OK, env) =>
      bhRunChild('market-indicators.mjs', [], (p) => (p === '/oauth2/tokenP' ? tok : p === IDX ? idx : { status: 404 }), env)
    const a = await mi({ status: 503, body: 'busy' })
    assert.equal(a.code, 75, `ⓐ 지수 503 → exit ${a.code}: ${a.out.slice(-600)}`)
    assert.equal(a.hits.get(IDX), 1, 'ⓐ 지수 요청이 1회가 아니다 — 자식이 스스로 재시도한다')
    const b = await mi({ status: 200, body: { rt_cd: '0' } }, { status: 403, body: { error_code: 'EGW00103' } })
    assert.equal(b.code, 1, `ⓑ 토큰 403(비-133) → exit ${b.code}: ${b.out.slice(-600)}`)
    const b2 = await mi({ status: 400, body: 'bad' })
    assert.equal(b2.code, 1, `ⓑ-2 지수 400 → exit ${b2.code}: ${b2.out.slice(-600)}`)
    assert.match(b2.out, /지수 현재가 조회 실패 \(400\)/, 'ⓑ-2 상태 코드가 메시지에 없다(R3-2 · Q1 실측 재료)')
    const d = await mi('hang', TOKEN_OK, { KIS_QUOTE_TIMEOUT_MS: '1000' })
    assert.equal(d.code, 75, `ⓓ 무응답 → exit ${d.code} (${d.ms}ms): ${d.out.slice(-600)}`)
    assert.ok(d.ms < 20_000, `ⓓ 무응답에서 ${d.ms}ms 걸렸다 — 타임아웃이 1초로 걸리지 않는다`)
    const e = await mi({ status: 200, body: { rt_cd: '1', msg1: '조회 처리 중 오류' } })
    assert.equal(e.code, 75, `ⓔ 지수 rt_cd '1' → exit ${e.code} (Q1=A 일시): ${e.out.slice(-600)}`)
    const f = await mi({ status: 200, body: 'not json' })
    assert.equal(f.code, 1, `ⓔ-2 지수 200 비-JSON → exit ${f.code} (영구): ${f.out.slice(-600)}`)
    const sc = (vr) =>
      bhRunChild('screen-candidates.mjs', ['--regime', 'UPTREND'], (p) => (p === '/oauth2/tokenP' ? TOKEN_OK : p === VR ? vr : { status: 404 }))
    const c = await sc({ status: 503, body: 'busy' })
    assert.equal(c.code, 75, `ⓒ 순위 503 → exit ${c.code}: ${c.out.slice(-600)}`)
    const c2 = await sc({ status: 200, body: { rt_cd: '1', msg1: '조회 처리 중 오류' } })
    assert.equal(c2.code, 75, `ⓔ 순위 rt_cd '1' → exit ${c2.code}: ${c2.out.slice(-600)}`)
    // 200 인데 JSON 아님(빈 본문 포함) = 영구 — 두 조회가 같은 분류다(BH R1 표)
    for (const body of ['', 'not json']) {
      const m = await mi({ status: 200, body })
      assert.equal(m.code, 1, `ⓔ-3 지수 200 본문 ${JSON.stringify(body)} → exit ${m.code} (영구여야 한다): ${m.out.slice(-600)}`)
      const s = await sc({ status: 200, body })
      assert.equal(s.code, 1, `ⓔ-3 순위 200 본문 ${JSON.stringify(body)} → exit ${s.code} (영구여야 한다): ${s.out.slice(-600)}`)
    }
    const c3 = await sc({ status: 403, body: 'no' })
    assert.equal(c3.code, 1, `ⓒ-2 순위 403 → exit ${c3.code}: ${c3.out.slice(-600)}`)
  })

  await check('G-BH3 retryStage1 값 — 일시→성공 2회·61초 1회 · 영구 1회 · 마감에서 멈춤(attempts) · 마감 없음 1회 · 간격 ≥ 60초', async () => {
    const T = (m) => Object.assign(new Error(m), { transient: true, stage: '시장 지표' })
    const run = async (seq, opts) => {
      const st = { calls: 0, sleeps: [], starts: [], t: 0 }
      const attempt = async (n) => {
        st.calls += 1
        st.starts.push(st.t)
        assert.equal(n, st.calls, '시도 번호가 1부터 연속이 아니다')
        const x = seq[Math.min(st.calls - 1, seq.length - 1)]
        if (x instanceof Error) throw x
        return x
      }
      const sleep = async (ms) => { st.sleeps.push(ms); st.t += ms }
      try {
        st.value = await pm.retryStage1(attempt, { now: () => st.t, sleep, ...opts })
      } catch (e) {
        st.error = e
      }
      return st
    }
    // ⓐ 일시 → 성공 (기본 간격 = 상수)
    let s = await run([T('x'), 'ok2'], { deadlineMs: 10_000_000 })
    assert.equal(s.value, 'ok2', 'ⓐ 두 번째 시도의 값이 아니다')
    assert.equal(s.calls, 2)
    assert.deepEqual(s.sleeps, [61_000], `ⓐ 대기가 61000ms 1회가 아니다: ${s.sleeps}`)
    // ⓑ 영구 → 1회
    s = await run([new Error('종료 코드 1'), 'never'], { deadlineMs: 10_000_000 })
    assert.equal(s.calls, 1, 'ⓑ 영구 오류를 재시도했다')
    assert.equal(s.sleeps.length, 0)
    assert.equal(s.error?.attempts, 1)
    s = await run([Object.assign(new Error('x'), { transient: 'yes' }), 'never'], { deadlineMs: 10_000_000 })
    assert.equal(s.calls, 1, 'ⓑ-2 transient 판정이 엄격 비교가 아니다')
    // ⓒ 계속 일시 — 마감 = 61000×3 + 500
    const D = 61_000 * 3 + 500
    s = await run([T('x')], { deadlineMs: D })
    assert.equal(s.calls, 4, `ⓒ 시도 수 ${s.calls} ≠ 4`)
    assert.equal(s.error?.attempts, 4, 'ⓒ attempts 가 부착되지 않았다')
    assert.equal(s.error?.transient, true, 'ⓒ 최종 Error 의 transient 가 사라졌다')
    assert.ok(s.starts.every((t) => t <= D), `ⓒ 마감 뒤에 시작한 시도가 있다: ${s.starts}`)
    assert.ok(s.sleeps.every((ms) => ms === 61_000))
    // ⓓ 마감 없음 → 1회
    for (const deadlineMs of [null, undefined, NaN]) {
      s = await run([T('x'), 'never'], { deadlineMs })
      assert.equal(s.calls, 1, `ⓓ 마감 ${deadlineMs} 에서 재시도했다`)
    }
    // ⓔ 간격 상수
    assert.ok(pm.STAGE1_RETRY_INTERVAL_MS >= 60_000, `ⓔ 간격 ${pm.STAGE1_RETRY_INTERVAL_MS} < 60000 — 토큰 1분 1회 제한`)
    assert.equal(pm.STAGE1_RETRY_INTERVAL_MS, 61_000)
  })

  check('G-BH4 env 파싱 — 부재·빈·비수치·음수·소수 → null · stage≠1 → null · 안전 정수 > 0 만 값', () => {
    const k = pm.STAGE1_RETRY_ENV
    assert.equal(k, 'PREMARKET_STAGE1_RETRY_UNTIL_MS', 'R5 가 넘기는 env 이름이 바뀌었다 — GUI 계약')
    for (const v of [undefined, '', 'abc', '-1', '1.5', '0', ' 5', '+5', '1e12', '99999999999999999999']) {
      assert.equal(pm.stage1RetryDeadline(1, v === undefined ? {} : { [k]: v }), null, `값 ${JSON.stringify(v)} 이 재시도를 켰다`)
    }
    assert.equal(pm.stage1RetryDeadline(1, { [k]: '1790000000000' }), 1_790_000_000_000)
    for (const st of [null, 2]) assert.equal(pm.stage1RetryDeadline(st, { [k]: '1790000000000' }), null, `stage ${st} 에서 재시도가 켜졌다`)
    // 배선 — main 이 stage 를 넘긴다(전체 실행·2단계는 null 이 된다)
    assert.match(bhPmCode, /retryUntilMs: stage1RetryDeadline\(stage\)/, 'main 이 stage 로 마감을 판독하지 않는다')
  })

  check('G-BH5 배선 — 헬퍼에 알림·동기화 0 · runSyncStep 1회·루프 밖 · 종료 코드 정의 1벌 · 메시지 기반 판정 0', () => {
    // ⓐ
    const loop = bhFn(bhPmCode, 'export async function retryStage1(')
    assert.equal(arCount(loop, /notify\(|sendText|runSyncStep/g), 0, 'ⓐ 재시도 헬퍼가 알림·동기화를 부른다 — 시도마다 텔레그램')
    assert.match(loop, /e\?\.transient !== true/, 'ⓐ 판정이 transient 엄격 비교가 아니다')
    assert.doesNotMatch(loop, /\.message|타임아웃|timeout/i, 'ⓐ 헬퍼가 메시지로 판정한다')
    // ⓑ
    const calls = arCount(bhPmCode, /runSyncStep\(/g) - arCount(bhPmCode, /function runSyncStep\(/g)
    assert.equal(calls, 1, `ⓑ runSyncStep( 호출이 ${calls}건이다`)
    const st1 = bhFn(bhPmCode, 'async function runStage1(')
    const syncAt = st1.indexOf('runSyncStep(')
    const loopAt = st1.indexOf('retryStage1(')
    assert.ok(syncAt > 0 && loopAt > syncAt, `ⓑ runSyncStep( (${syncAt}) 가 retryStage1( (${loopAt}) 앞에 없다 — 재시도마다 동기화가 돈다`)
    // ⓒ 정의 1벌
    const defs = []
    const walk = (d) => {
      for (const f of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, f.name)
        if (f.isDirectory()) { if (f.name !== 'node_modules') walk(p) } else if (f.name.endsWith('.mjs') && f.name !== 'test-gate.mjs') { // 게이트 자신은 패턴 문자열을 품는다
          const src = bhStrip(readFileSync(p, 'utf8'))
          if (/\bEXIT_TRANSIENT\s*=|function exitCodeFor\b|exitCodeFor\s*=/.test(src)) defs.push(relative(REPO_ROOT_PATH, p).split(sep).join('/'))
          assert.doesNotMatch(src, /process\.exit\(\s*75\s*\)/, `ⓒ ${p} 에 75 리터럴 종료가 있다 — exitCodeFor 사본`)
        }
      }
    }
    walk(join(REPO_ROOT_PATH, 'engine'))
    walk(join(REPO_ROOT_PATH, 'scripts'))
    assert.deepEqual(defs, ['engine/kis/auth.mjs'], `ⓒ EXIT_TRANSIENT/exitCodeFor 정의 위치: ${defs}`)
    for (const f of ['market-indicators.mjs', 'screen-candidates.mjs']) {
      assert.match(bhStrip(bhRead(['scripts', f])), /process\.exit\(exitCodeFor\(e\)\)/, `ⓒ ${f} 의 catch 가 exitCodeFor 를 쓰지 않는다`)
    }
    // ⓓ transient 를 다는 줄·술어에 메시지/문구 파싱 0
    const sites = [
      bhFn(bhStrip(bhRead(['engine', 'kis', 'auth.mjs'])), 'export async function getToken('),
      bhFn(bhStrip(bhRead(['engine', 'kis', 'auth.mjs'])), 'function isTokenRateLimited('),
      bhFn(bhStrip(bhRead(['scripts', 'market-indicators.mjs'])), 'async function fetchIndex('),
      bhFn(bhStrip(bhRead(['scripts', 'screen-candidates.mjs'])), 'async function volumeRank('),
    ]
    for (const body of sites) {
      for (const line of body.split('\n').filter((l) => /transient|rateLimited/.test(l))) {
        assert.doesNotMatch(line, /\.message|\.includes\(|\.test\(|\.match\(/, `ⓓ 분류가 문구 기반이다: ${line.trim()}`)
      }
      // 타임아웃 문구를 정규식으로 잡아 분류하는 형태(`/타임아웃|timeout/i.test(...)`) 0건
      assert.doesNotMatch(body, /\/[^/\n]*(타임아웃|timeout)[^/\n]*\/[a-z]*\.test\(/i, 'ⓓ 타임아웃 문구 정규식 분류가 있다')
    }
    assert.doesNotMatch(sites[1], /includes\(|\.test\(|\.match\(/, 'ⓓ EGW00133 판정이 필드 비교가 아니다')
    assert.match(sites[1], /error_code === 'EGW00133'/)
  })

  check('G-BH6 GUI 파생 값 — 마감=08:53 KST · kill=09:02:40 KST · env·상한은 stage===1 분기에만 · 08:53/09:02 리터럴 0건', () => {
    const { stage1RetryDeadlineMs, stage1RunTimeoutMs } = ahPremarket
    assert.equal(typeof stage1RetryDeadlineMs, 'function', 'gui/dist/main/premarket.js 가 stage1RetryDeadlineMs 를 export 하지 않는다(빌드 필요: npm --prefix gui run build:main)')
    assert.equal(typeof stage1RunTimeoutMs, 'function', 'gui/dist/main/premarket.js 가 stage1RunTimeoutMs 를 export 하지 않는다')

    // ⓐ 거래일 08:30 KST → 마감 = 같은 날 08:53 KST epoch (= 09:03 − PREMARKET_TIMEOUT_MS(10분))
    const now0830 = new Date('2026-09-18T08:30:00+09:00')
    assert.equal(ahCal.isTradingDay(now0830), true, '픽스처 날짜(2026-09-18)가 거래일이 아니다 — 픽스처가 깨졌다')
    const deadline = stage1RetryDeadlineMs(ahCal, now0830)
    assert.equal(
      deadline,
      new Date('2026-09-18T08:53:00+09:00').getTime(),
      `ⓐ 마감이 08:53 KST 가 아니다: ${new Date(deadline).toISOString()}`,
    )

    // ⓑ 08:30 발화 시 kill 시각 = 09:02:40 KST(09:03 폴링 20초 전) — now + timeoutMs 로 잰다
    const runTimeout = stage1RunTimeoutMs(ahCal, now0830)
    const killAt = now0830.getTime() + runTimeout
    const pollAt0903 = new Date('2026-09-18T09:03:00+09:00').getTime()
    assert.ok(killAt < pollAt0903, `ⓑ kill 시각이 09:03 폴링 전이 아니다: ${new Date(killAt).toISOString()}`)
    assert.equal(
      killAt,
      new Date('2026-09-18T09:02:40+09:00').getTime(),
      `ⓑ kill 시각이 09:02:40 KST 가 아니다: ${new Date(killAt).toISOString()}`,
    )
    // 1회 편성 상한(10분) 아래로는 줄지 않는다 — 마감 임박 호출도 정상 소요를 자르지 않는다.
    const nearDeadline = new Date('2026-09-18T08:58:00+09:00')
    assert.ok(stage1RunTimeoutMs(ahCal, nearDeadline) >= 600_000, '마감 임박 호출에서 상한이 10분 미만으로 잘렸다')

    // ⓒ env·kill 상한이 `stage === 1` 조건 없이 계산되지 않는다 — 소스 단언(실제 호출은 KIS 를
    //    태운다 · G-AH9 와 같은 이유로 runPremarket 을 직접 부르지 않는다).
    const rpFrom = ahTs.indexOf('export async function runPremarket(')
    assert.ok(rpFrom > 0, 'premarket.ts 에서 runPremarket 을 찾지 못했다')
    const rpTo = ahTs.indexOf('\n}\n', rpFrom)
    assert.ok(rpTo > rpFrom, 'runPremarket 의 끝을 찾지 못했다 — 게이트가 파일 전체를 재고 있다')
    const rpBody = ahTs.slice(rpFrom, rpTo)
    assert.ok(rpBody.length > 200 && rpBody.length < ahTs.length / 2, `본문 추출이 이상하다: ${rpBody.length}자`)
    assert.equal((rpBody.match(/STAGE1_RETRY_ENV/g) ?? []).length, 1, 'runPremarket 안에 STAGE1_RETRY_ENV 참조가 1건이 아니다')
    assert.match(
      rpBody,
      /const stage1Deadline = stage === 1 \? stage1RetryDeadlineMs\(cal, now\) : null/,
      'ⓒ 재시도 마감이 stage === 1 조건 없이 계산된다 — 2단계·전체 실행에도 env 가 실릴 수 있다',
    )
    assert.match(
      rpBody,
      /const timeoutMs = stage === 1 \? stage1RunTimeoutMs\(cal, now\) : PREMARKET_TIMEOUT_MS/,
      'ⓒ 벽시계 kill 상한이 stage === 1 조건 없이 계산된다',
    )
    assert.match(
      rpBody,
      /stage1Deadline !== null && stage1Deadline > now\.getTime\(\)\s*\n\s*\? \{ \[STAGE1_RETRY_ENV\]: String\(stage1Deadline\) \}\s*\n\s*: \{\}/,
      'ⓒ 마감을 넘긴 경우에도 env 를 넣는다(R5-3 "마감 ≤ now 면 env 를 넣지 않는다" 위반)',
    )

    // ⓓ 시각 리터럴 신설 금지 — gui/main 전역 · scripts/premarket.mjs 에 '08:53'·'09:02' 0건
    const mainDir = join(REPO_ROOT_PATH, 'gui', 'main')
    const tsFiles = readdirSync(mainDir, { recursive: true }).filter((f) => String(f).endsWith('.ts'))
    assert.ok(tsFiles.length > 0, 'gui/main 에 .ts 가 없다 — 검사가 무력화됐다')
    for (const f of tsFiles) {
      const src = readFileSync(join(mainDir, f), 'utf8')
      assert.doesNotMatch(src, /08:53|09:02/, `${f} 에 시각 리터럴이 생겼다(08:53/09:02 금지) — STAGE_TIMES 파생을 깨는 사본`)
    }
    assert.doesNotMatch(bhPmCode, /08:53|09:02/, 'scripts/premarket.mjs 에 시각 리터럴이 생겼다(08:53/09:02 금지)')

    // ⓔ env 이름 계약 — TS 사본과 premarket.mjs 원천이 같은 값이다(한쪽만 바뀌면 재시도가 **조용히 0**).
    const tsEnv = /const STAGE1_RETRY_ENV = '([A-Z0-9_]+)'/.exec(ahTs)
    assert.ok(tsEnv, "ⓔ gui/main/premarket.ts 에 const STAGE1_RETRY_ENV = '...' 가 없다")
    assert.equal(tsEnv[1], pm.STAGE1_RETRY_ENV, `ⓔ env 이름이 갈렸다 — GUI '${tsEnv[1]}' ≠ premarket.mjs '${pm.STAGE1_RETRY_ENV}'`)
  })

  check('G-BH7 사유 코드 — 1단계 fail( 전부 코드 인자 · 코드 집합 == 라벨표 · 알림 줄 값 · catch 배선', () => {
    const used = new Set()
    const take = (call, re, where) => {
      const m = re.exec(call)
      assert.ok(m, `ⓐ ${where} 의 fail( 에 사유 코드가 없다: ${call}`)
      used.add(m[1])
    }
    const st1Calls = bhFailCalls(bhFn(bhPmCode, 'async function runStage1('))
    const psCalls = bhFailCalls(bhFn(bhPmCode, 'function parseStdout('))
    const rsCalls = bhFailCalls(bhFn(bhPmCode, 'function runStage('))
    assert.ok(st1Calls.length >= 4 && psCalls.length >= 2 && rsCalls.length >= 3, `ⓐ fail( 호출 수가 이상하다 (${st1Calls.length}/${psCalls.length}/${rsCalls.length}) — 추출이 죽었다`)
    for (const c of [...st1Calls, ...psCalls]) take(c, /,\s*'([A-Z_]+)'\s*\)$/, '1단계')
    for (const c of rsCalls) take(c, /,\s*code\('([A-Z_]+)'\)(?:,\s*true)?\s*\)$/, 'runStage')
    const guard = bhFailCalls(bhFn(bhPmCode, 'async function main(')).filter((c) => c.includes('데몬이 가동 중'))
    assert.equal(guard.length, 1, 'ⓐ 데몬 가드 fail( 를 특정하지 못했다')
    take(guard[0], /,\s*'([A-Z_]+)'\s*\)$/, '데몬 가드')
    // ⓑ 전수 — 쓰인 코드 == 라벨표 키 (양방향)
    assert.deepEqual([...used].sort(), Object.keys(pm.STAGE1_REASON_LABELS).sort(), `ⓑ 코드 집합 불일치: ${[...used]}`)
    // 75 만 transient 를 단다
    const tr = rsCalls.filter((c) => /,\s*true\s*\)$/.test(c))
    assert.equal(tr.length, 1, 'ⓑ transient 를 다는 fail( 이 1건이 아니다')
    assert.match(tr[0], /code\('KIS_TRANSIENT'\)/)
    assert.match(bhFn(bhPmCode, 'function runStage('), /r\.status === EXIT_TRANSIENT/, 'ⓑ runStage 가 EXIT_TRANSIENT 로 판정하지 않는다')
    // ⓒ 값
    const D = new Date(`${agToday}T08:53:00+09:00`).getTime()
    const L = pm.STAGE1_REASON_LABELS
    let lines = pm.stage1FailureLines({ reasonCode: 'KIS_TRANSIENT', attempts: 3, transient: true }, D)
    assert.deepEqual(lines, [`원인: ${L.KIS_TRANSIENT}`, '시도: 3회 (61초 간격 · 마감 08:53 까지 회복되지 않음)'])
    lines = pm.stage1FailureLines({ reasonCode: 'KIS_TRANSIENT', attempts: 1, transient: true }, D)
    assert.equal(lines.length, 2, 'ⓒ 일시로 끝난 1회 시도에 시도 줄이 없다')
    assert.deepEqual(pm.stage1FailureLines({ reasonCode: 'STEP_FAILED', attempts: 1 }, D), [`원인: ${L.STEP_FAILED}`], 'ⓒ 영구 1회에 시도 줄이 붙었다')
    assert.deepEqual(pm.stage1FailureLines({ reasonCode: 'KIS_TRANSIENT', attempts: 1, transient: true }, null), [`원인: ${L.KIS_TRANSIENT}`], 'ⓒ 마감 없는 실행에 "마감까지" 줄이 붙었다')
    assert.deepEqual(pm.stage1FailureLines({ message: 'x' }, D), [], 'ⓒ 코드 없는 실패(2단계)에 줄이 붙었다')
    assert.deepEqual(
      pm.stage1FailureLines({ reasonCode: 'STEP_FAILED', attempts: 2 }, D),
      [`원인: ${L.STEP_FAILED}`],
      'ⓒ 2회차가 영구 오류로 끝났는데 "마감까지 회복되지 않음" 시도 줄이 붙었다',
    )
    assert.deepEqual(pm.stage1FailureLines({ reasonCode: 'toString' }, D), [], 'ⓒ 라벨표 밖 키가 라벨을 냈다')
    const all = Object.values(L).join('\n')
    for (const [v] of pm.PATH_ROOTS) assert.ok(!all.includes(v), `ⓒ 라벨에 경로 루트가 있다: ${v}`)
    assert.doesNotMatch(all, /https?:|KIS_|TELEGRAM|SUPABASE/, 'ⓒ 라벨에 URL·env 가 있다')
    // catch 배선 — 원인/시도 줄이 사유 줄 앞 · 결과 줄 선택 필드
    const from = bhPmCode.indexOf('\n  } catch (e) {\n    const failedStage')
    const to = bhPmCode.indexOf('\n  }\n', from + 1)
    assert.ok(from > 0 && to > from, 'main catch 블록을 찾지 못했다')
    const blk = bhPmCode.slice(from, to)
    const linesAt = blk.indexOf('...stage1FailureLines(e, ctx.retryUntilMs)')
    assert.ok(linesAt > 0 && linesAt < blk.indexOf('`사유: '), 'ⓒ 원인/시도 줄이 사유 줄 앞에 없다')
    assert.match(blk, /reasonCode: e\.reasonCode/, 'ⓒ PREMARKET_RESULT 에 reasonCode 가 없다')
    assert.match(blk, /attempts: e\.attempts/, 'ⓒ PREMARKET_RESULT 에 attempts 가 없다')
  })

  await check('G-BH7 ⓓ e2e — 1단계 지수 503 · 마감 임박 → 재시도 0 · exit 1 · 알림 1건(원인·시도 줄) · 결과 reasonCode/attempts (스텁 · 실발송 0)', async () => {
    const IDX = '/uapi/domestic-stock/v1/quotations/inquire-index-price'
    const stub = await bhStub((p) => (p === '/oauth2/tokenP' ? TOKEN_OK : p === IDX ? { status: 503, body: 'busy' } : { status: 404 }))
    const root = mkdtempSync(join(tmpdir(), 'gate-bh-e2e-'))
    const work = mkdtempSync(join(tmpdir(), 'gate-bh-tg-'))
    try {
      const sink = join(work, 'sent.jsonl')
      const preload = join(work, 'fetch-stub.mjs')
      // 부모(premarket)의 fetch 는 텔레그램뿐이다 — 가로채 본문만 남긴다(자식은 preload 를 받지 않는다).
      writeFileSync(
        preload,
        "import { appendFileSync } from 'node:fs'\n" +
          'globalThis.fetch = async (u, init) => {\n' +
          '  appendFileSync(process.env.BH_TG_SINK, JSON.stringify(JSON.parse(init.body).text) + "\\n")\n' +
          "  return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200, headers: { 'content-type': 'application/json' } })\n" +
          '}\n',
      )
      // 마감 = 지금 + 30초 → 첫 실패 시점에 now + 61초 > 마감 → 재시도 없이 최종 실패(실시간 61초 대기 회피).
      const deadline = Date.now() + 30_000
      const env = {
        ...agStubEnv(root, stub.url),
        ...CONFIGURED_ENV,
        SUPABASE_URL: '',
        SUPABASE_SERVICE_ROLE_KEY: '',
        BH_TG_SINK: sink,
        PREMARKET_STAGE1_RETRY_UNTIL_MS: String(deadline),
      }
      const r = await agRun(['--import', pathToFileURL(preload).href, AG_PREMARKET, '--stage', '1'], env, 120_000)
      assert.equal(r.code, 1, `exit 1 이 아니다 (실측 ${r.code}): ${r.out.slice(-1500)}`)
      assert.equal(stub.hits.get(IDX), 1, `지수 요청이 ${stub.hits.get(IDX)}회다 — 마감 임박에서 재시도했다`)
      const res = avResultOf(r.out)
      assert.ok(res, `PREMARKET_RESULT 가 없다: ${r.out.slice(-800)}`)
      assert.equal(res.reasonCode, 'KIS_TRANSIENT', `reasonCode: ${JSON.stringify(res)}`)
      assert.equal(res.attempts, 1)
      assert.equal(res.stage, '시장 지표')
      assert.match(res.reason, /KIS 일시 장애 \(종료 코드 75\)/)
      const sent = existsSync(sink) ? readFileSync(sink, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
      const fails = sent.filter((b) => b.includes('장전 브리핑 실패'))
      assert.equal(fails.length, 1, `실패 알림이 ${fails.length}건이다`)
      const body = fails[0].split('\n')
      const iCause = body.findIndex((l) => l === `원인: ${pm.STAGE1_REASON_LABELS.KIS_TRANSIENT}`)
      const iTry = body.findIndex((l) => l.startsWith('시도: 1회 (61초 간격 · 마감 '))
      const iWhy = body.findIndex((l) => l.startsWith('사유: '))
      assert.ok(iCause > 0 && iTry > iCause && iWhy > iTry, `원인→시도→사유 순서가 아니다:\n${fails[0]}`)
    } finally {
      await stub.close()
      rmSync(root, { recursive: true, force: true })
      rmSync(work, { recursive: true, force: true })
    }
  })

  check('G-BH10 race — 1단계 시도 본문 첫머리에서 데몬 가드를 다시 잰다 · DAEMON_RUNNING(영구) · 판독 소유자 재사용', () => {
    const st1 = bhFn(bhPmCode, 'async function runStage1(')
    const body = st1.slice(st1.indexOf('async (attempt) =>'))
    assert.ok(st1.indexOf('async (attempt) =>') > 0, '시도 본문 클로저를 찾지 못했다')
    const g = body.indexOf('runningDaemonPid()')
    const ind = body.indexOf("'market-indicators.mjs'")
    assert.ok(g > 0 && ind > g, `시도 본문에서 데몬 재확인(${g})이 market-indicators(${ind}) 앞에 없다 — 재시도 창에 뜬 데몬과 겹친다`)
    const calls = bhFailCalls(body.slice(g, ind)).filter((c) => c.includes('데몬이 가동 중'))
    assert.equal(calls.length, 1, '재확인 뒤 데몬 fail( 이 1건이 아니다')
    assert.match(calls[0], /,\s*'DAEMON_RUNNING'\s*\)$/, '재확인 실패가 DAEMON_RUNNING 영구가 아니다(transient 금지)')
    assert.match(bhPmCode, /import \{[^}]*\brunningDaemonPid\b[^}]*\} from '\.\.\/engine\/daemonPid\.mjs'/, '판독 소유자(daemonPid.mjs)를 쓰지 않는다')
    assert.doesNotMatch(bhPmCode, /daemon\.pid/, 'pid 파일 판독 사본이 생겼다')
  })

  check('G-BH8 데몬 무변경 — daemon.mjs 에 transient·EXIT_TRANSIENT·retryStage1·exitCodeFor 0건', () => {
    const d = bhRead(['engine', 'daemon.mjs'])
    assert.equal(arCount(d, /transient|EXIT_TRANSIENT|retryStage1|exitCodeFor/g), 0, 'daemon.mjs 에 BH 축이 번졌다')
  })

  check('G-BH9 타임아웃 존재 — 1단계 경로 3파일의 모든 fetch( 에 AbortSignal.timeout', () => {
    for (const f of ['market-indicators.mjs', 'screen-candidates.mjs', 'financial-snapshot.mjs']) {
      const src = bhStrip(bhRead(['scripts', f]))
      const idx = [...src.matchAll(/\bfetch\(/g)].map((m) => m.index)
      assert.ok(idx.length >= 1, `${f} 에서 fetch( 를 찾지 못했다 — 게이트가 죽었다`)
      for (const i of idx) {
        assert.ok(src.slice(i, i + 200).includes('AbortSignal.timeout'), `${f} 의 fetch( 에 타임아웃이 없다: ${src.slice(i, i + 120)}`)
      }
    }
  })
}

// ---------------------------------------------------------------------------
// 후보 BT — 미러가 이 세션이 모르는 원격 실거래 positions 행을 지우지 않는다 (G-BT1 ⓕⓖⓗ)
// drain 동작(ⓐ~ⓔ·ⓘ)은 fetch 스텁이 있는 scripts/test-supabase-mirror.mjs 가 잰다.
// ---------------------------------------------------------------------------
console.log('\n미러 실거래 positions 삭제 = 세션 인지 집합 한정 (BT)')
{
  const btRead = (p) => readFileSync(join(REPO_ROOT_PATH, ...p), 'utf8').replace(/\r\n/g, '\n')
  const btStrip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  /** 함수 본문 — 경계는 **진짜 줄바꿈**의 열 0 `}` 다(못 찾으면 단언 실패 — 죽은 단언 방지). */
  const btFn = (src, head) => {
    const a = src.indexOf(head)
    assert.ok(a >= 0, `${head} 를 찾지 못했다`)
    const b = src.indexOf('\n}\n', a)
    assert.ok(b > a, `${head} 의 끝을 찾지 못했다`)
    const body = src.slice(a, b)
    assert.ok(body.length < src.length / 2, `${head} 본문 추출이 이상하다(${body.length}자 / 파일 ${src.length}자)`)
    return body
  }
  const btMap = await import(pathToFileURL(join(REPO_ROOT_PATH, 'engine', 'mirror', 'map.mjs')).href)
  const btTpl = await import(pathToFileURL(join(REPO_ROOT_PATH, 'engine', 'notify', 'templates.mjs')).href)

  check('G-BT1 ⓕ ownedTickerDeleteFilter — 빈 입력은 null · 아니면 항상 dry_run=eq.false&ticker=in.( · not.in 0건', () => {
    const f = btMap.ownedTickerDeleteFilter
    assert.equal(typeof f, 'function', 'ownedTickerDeleteFilter 가 export 되지 않았다')
    for (const empty of [[], null, undefined, ['', null]]) {
      assert.equal(f(empty), null, `빈 입력 ${JSON.stringify(empty)} 에서 null 이 아니다 — 파티션 단독 필터는 실거래 전삭제다`)
    }
    assert.equal(f(['005930']), 'dry_run=eq.false&ticker=in.(%22005930%22)')
    assert.equal(f(['005930', '000660']), 'dry_run=eq.false&ticker=in.(%22005930%22,%22000660%22)')
    for (const inp of [['005930'], ['a', '', 'b'], [0, '1'], ['x"y']]) {
      const out = f(inp)
      assert.ok(out === null || (out.startsWith('dry_run=eq.false&') && out.includes('ticker=in.(') && !out.includes('not.in')),
        `입력 ${JSON.stringify(inp)} → ${out} — ticker=in.( 이 없거나 not.in 이 있다`)
    }
    assert.equal(f.length, 1, '파티션 인자를 받지 마라 — 실거래 전용이다')
  })

  check('G-BT1 ⓖ 소스 — 실거래 분기가 staleTickerFilter 를 안 부른다 · 인지 집합 초기화가 initMirror 안 · sync-state 의 staleTickerFilter 1건 유지', () => {
    const idx = btStrip(btRead(['engine', 'mirror', 'index.mjs']))
    const drain = btFn(idx, 'async function drainOnce(')
    const a = drain.indexOf('if (state.slots.positions)')
    const b = drain.indexOf('if (state.slots.watchlist)', a)
    assert.ok(a > 0 && b > a, `drainOnce 의 positions 분기를 찾지 못했다 (${a}, ${b})`)
    const posBranch = drain.slice(a, b)
    const els = posBranch.indexOf('} else {')
    assert.ok(els > 0, 'positions 분기에 드라이런/실거래 갈래(} else {)가 없다')
    const live = posBranch.slice(els)
    assert.ok(!live.includes('staleTickerFilter'), '실거래 갈래가 staleTickerFilter(not.in · 모르는 것 전부)를 부른다')
    assert.ok(live.includes('ownedTickerDeleteFilter(') && live.includes('positionTickersSeen'), '실거래 갈래가 인지 집합·ownedTickerDeleteFilter 를 쓰지 않는다')
    assert.ok(/if \(filter\) await remove\(/.test(live), '실거래 갈래가 null 필터에서 DELETE 를 건너뛰지 않는다')
    assert.ok(posBranch.indexOf("upsert(cfg, 'positions'") < posBranch.indexOf('remove('), 'upsert 가 remove 보다 먼저가 아니다')
    assert.ok(posBranch.indexOf('state.slots.positions = null') > posBranch.lastIndexOf('remove('), '슬롯 소거가 remove 뒤가 아니다(실패 시 재시도 소실)')
    const pre = posBranch.slice(0, els)
    assert.ok(/if \(state\.dryRun\)/.test(pre) && pre.includes('staleTickerFilter(tickers, true)'), '드라이런 갈래가 기존 staleTickerFilter 동작이 아니다(R5)')
    const init = btFn(idx, 'export async function initMirror(')
    assert.ok(/state\.positionTickersSeen = new Set\(\)/.test(init), 'initMirror 본문에서 positionTickersSeen 을 새 Set 으로 초기화하지 않는다')
    const mark = btFn(idx, 'export function markPositions(')
    assert.ok(/guard\(/.test(mark) && mark.includes('state.positionTickersSeen.add('), 'markPositions(guard 안)가 인지 집합에 기록하지 않는다')
    const sync = btStrip(btRead(['scripts', 'sync-state.mjs']))
    assert.equal((sync.match(/staleTickerFilter\(/g) ?? []).length, 1, 'sync-state 의 staleTickerFilter 사용(KIS 중재 경로)이 1건이 아니다')
  })

  check('G-BT1 ⓗ 잔고 대조 안내 — 미추적+미러 설정일 때만 2줄 · 첫 섹션 유지 · "미설정" 0 · daemon 배선', () => {
    const r = (untracked) => ({ untracked, phantom: [], qtyOver: [], qtyUnder: [], excludedCount: 0 })
    const U = [{ ticker: '028050', name: '삼성E&A', qty: 10, avgPrice: 30000 }]
    const L1 = '다른 PC 가 보유·관리하던 포지션일 수 있습니다.'
    const L2 = '→ 그 PC 에서 상태 동기화를 한 번 돌리고(원격에 손절선 문서를 올림), 이 PC 는 데몬 STOP 뒤 상태 동기화 → 재START 하세요.'
    const on = btTpl.reconcileMessage(r(U), { mode: 'paper', mirrorConfigured: true })
    assert.ok(on.includes(L1) && on.includes(L2), `안내 2줄이 없다:\n${on}`)
    const sec = on.split('\n\n')
    assert.ok(sec[1]?.startsWith('[🚨 미추적 실보유 1건]'), `첫 섹션 머리가 미추적이 아니다:\n${on}`)
    assert.ok(on.indexOf(L1) > on.indexOf('[🚨 미추적 실보유'), '안내가 미추적 블록보다 앞이다(절단 규약)')
    assert.ok(!on.includes('미설정'), '본문에 "미설정" 이 있다')
    const noU = btTpl.reconcileMessage({ ...r([]), phantom: [{ ticker: '1', fileQty: 1 }] }, { mode: 'paper', mirrorConfigured: true })
    assert.ok(!noU.includes(L1), 'untracked 0건인데 안내가 실렸다')
    for (const opt of [{ mode: 'paper', mirrorConfigured: false }, { mode: 'paper' }]) {
      assert.ok(!btTpl.reconcileMessage(r(U), opt).includes(L1), `mirrorConfigured=${opt.mirrorConfigured} 인데 안내가 실렸다`)
    }
    const d = btStrip(btRead(['engine', 'daemon.mjs']))
    assert.match(d, /import \{ readConfig \} from '\.\/mirror\/rest\.mjs'/, 'daemon 이 설정 판독 소유자(readConfig)를 쓰지 않는다')
    assert.match(d, /reconcileMessage\(r, \{ mode: MODE, mirrorConfigured \}\)/, 'reconcileMessage 호출부에 mirrorConfigured 가 배선되지 않았다')
    assert.doesNotMatch(d, /process\.env\.SUPABASE_(URL|SERVICE_ROLE_KEY)/, 'daemon 에 미러 env 이름 사본이 생겼다')
  })
}

console.log(`\n${passed}건 통과${process.exitCode ? ' — 실패 있음' : ''}`)
