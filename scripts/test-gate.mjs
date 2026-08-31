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
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync, unlinkSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { isMonthlyTriggerDay, isTradingDay, kstParts } from '../engine/calendar.mjs'
import { capitalPcts } from '../engine/state.mjs'
import { applyPendingFill, resolvePendingOrders } from '../engine/executor.mjs'
import {
  parseTickBudgetMs,
  TICK_BUDGET_DEFAULT_MS,
  TICK_BUDGET_MAX_MS,
  TICK_BUDGET_MIN_MS,
} from '../engine/daemon.mjs'
import { ceilToTick, floorToTick, tickSize } from '../engine/pricing.mjs'
import {
  allocateCandidates,
  computeCapitalPlan,
  computeCoreReservedByHoldings,
  financialVerdict,
  MIN_MARKET_CAP_KRW,
  planCandidate,
  positionBucket,
  quarterlyOperatingIncome,
  regimeMultiplierFor,
  resolveMarket,
  screenStatus,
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
  dailyLossExitSignals,
  evaluateEntry,
  evaluateHolding,
  isDailyLossBreached,
  isStopLossArmed,
  isValidStopPrice,
  isValidTakeProfitPrice,
  REASON,
  reconcilePositions,
  resolveDailyLossLimit,
} from '../engine/risk.mjs'

/** 리포 루트. Windows 의 `/S:/...` 형태를 드라이브 문자로 되돌린다. */
const REPO_ROOT_PATH = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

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
 * 해제된 mock·지워진 임시 디렉토리를 만나 **실제 카톡 spawn 을 시도하는 것까지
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
  strategyKey: 'default-uptrend',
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
  const PREMARKET_TIMES = ['08:30'] // gui/main/premarket.ts의 AUTO_TRIGGER_TIMES와 같은 값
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

}

// ---------------------------------------------------------------------------
// 데몬 자동 START (WORK-2026-08-18 auto-start S1)
// ---------------------------------------------------------------------------
// 브리핑과 **같은 트리거 골격**을 재사용하는지, 기동 게이트를 우회하지 않는지, 실패 시
// 카톡 경로가 호출되는지, GUI 재시작 후 fired 가 초기화돼도 같은 슬롯에서 두 번 뛰지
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
  await check('★ 게이트 차단 시 spawn 하지 않고 카톡 경로가 호출된다 (알림 mock)', async () => {
    // 시간대: 거래일 08:50 KST — 트리거 발화 시각.
    const now = new Date('2026-08-07T08:50:00+09:00')
    // 임시 데이터 루트 — .env 없이 두면 checkStartBlocked 가 ".env 없음" 으로 차단한다.
    const dataRoot = mkdtempSync(join(tmpdir(), 'auto-start-blocked-'))
    const roots = { repo: process.cwd(), data: dataRoot }
    let calls = []
    daemonControl._setKakaoNotifierForTest(async (msg) => { calls.push(msg) })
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
        assert.equal(calls.length, 1, `카톡 알림이 정확히 1건 발송돼야 한다 (실제: ${calls.length})`)
        assert.match(calls[0], /차단/, `알림 문구에 "차단" 이 없다: ${calls[0]}`)
        assert.match(calls[0], /\.env 없음/, `알림에 게이트 사유가 실려야 한다: ${calls[0]}`)
      } finally {
        globalThis.Date = origDate
      }
    } finally {
      daemonControl._setKakaoNotifierForTest(null)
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
  await check('★ 같은 슬롯 (08:50) 두 번 tick — 두 번째는 skipped (idem)', async () => {
    const now = new Date('2026-08-07T08:50:00+09:00')
    // .env 는 없지만 게이트 차단 여부는 상관없다 — 두 번째 호출이 dueTrigger 단계에서
    // 걸러지는 것을 검증한다(첫 호출의 결과와 무관).
    const dataRoot = mkdtempSync(join(tmpdir(), 'auto-start-idem-'))
    const roots = { repo: process.cwd(), data: dataRoot }
    let calls = []
    daemonControl._setKakaoNotifierForTest(async (msg) => { calls.push(msg) })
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
        assert.equal(calls.length, 1, `같은 슬롯에 카톡이 2회 이상 나갔다: ${calls.length}건`)
      } finally {
        globalThis.Date = origDate
      }
    } finally {
      daemonControl._setKakaoNotifierForTest(null)
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })

  // 5) GUI 재시작 시나리오 — 08:50 직전(예: 08:49:59)에 재시작하면 fired 가 초기화돼도
  //    바로 다음 폴링에서 dueTrigger 가 정확히 08:50 슬롯 1회만 잡는다. **08:50 지난 뒤**
  //    재시작하면 소급 실행이 없어 다시 뛰지 않는다(불변식 6).
  await check('★ GUI 재시작 후 08:50 지나면 소급 실행 없음 (불변식 6 · fired 초기화 무해)', async () => {
    const now = new Date('2026-08-07T08:51:00+09:00') // 08:50 이 이미 지났다
    const dataRoot = mkdtempSync(join(tmpdir(), 'auto-start-recover-'))
    const roots = { repo: process.cwd(), data: dataRoot }
    let calls = []
    daemonControl._setKakaoNotifierForTest(async (msg) => { calls.push(msg) })
    // "재시작" = fired 가 null 로 초기화된 상태(모듈 로드 직후와 동일). 소급 없음 규칙은
    // dueTrigger 의 "분 단위 정확 일치" 계약이 잠근다 — 08:50 이 지난 뒤에는 fired 가 null
    // 이어도 08:50 슬롯이 다시 뛰지 않는다.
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
          `08:51 재시작 후 tick 이 skipped 가 아니다 — 소급 실행 금지 규칙이 깨졌다: ${result}`)
        assert.equal(calls.length, 0,
          `소급 실행이 없으면 카톡도 안 가야 한다 (실제: ${calls.length}건)`)
      } finally {
        globalThis.Date = origDate
      }
    } finally {
      daemonControl._setKakaoNotifierForTest(null)
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })
}

// ---------------------------------------------------------------------------
// 데몬 무응답 감시 (2026-08-25)
//
// 데몬이 hang 이면 스스로 알릴 수 없고, 클라우드 감시자는 Vault 토큰이 없어 발송하지
// 못한다. GUI 가 로컬 카톡 토큰으로 알리는 경로가 이 케이스들이 잠그는 대상이다.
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
    daemonControl._setKakaoNotifierForTest(async (msg) => { calls.push(msg) })
    daemonControl._resetHangAlertedForTest()
    try {
      const first = await daemonControl.tickHangWatch(roots, summarize, cal)
      const second = await daemonControl.tickHangWatch(roots, summarize, cal)
      return { first, second, calls }
    } finally {
      daemonControl._setKakaoNotifierForTest(null)
      rmSync(dataRoot, { recursive: true, force: true })
    }
  }

  await check('정상 주기(30초 전 틱)에는 경보하지 않는다', async () => {
    const { first, calls } = await runWatch({ ageMs: 30_000 })
    assert.equal(first, 'ok', `정상이면 ok 여야 한다 (실제: ${first})`)
    assert.equal(calls.length, 0, `카톡이 나가면 안 된다 (실제: ${calls.length}건)`)
  })

  await check('임계 직전(2분 50초)에는 아직 경보하지 않는다 — 화면 배지보다 보수적', async () => {
    const { first, calls } = await runWatch({ ageMs: 170_000 })
    assert.equal(first, 'ok', `3분 미만이면 ok 여야 한다 (실제: ${first})`)
    assert.equal(calls.length, 0, `카톡이 나가면 안 된다 (실제: ${calls.length}건)`)
  })

  await check('★ 3분 초과면 카톡 1건 — 손절 감시가 멈췄을 수 있다는 사실을 알린다', async () => {
    const { first, calls } = await runWatch({ ageMs: 200_000 })
    assert.equal(first, 'alerted', `3분 초과면 alerted 여야 한다 (실제: ${first})`)
    assert.equal(calls.length, 1, `카톡이 정확히 1건이어야 한다 (실제: ${calls.length}건)`)
    assert.match(calls[0], /응답하지 않습니다/, `문구가 무응답을 말해야 한다: ${calls[0]}`)
    assert.match(calls[0], /손절/, `손절 감시 위험을 말해야 한다: ${calls[0]}`)
  })

  await check('★★ 중복 방지 — 같은 무응답 구간에서 두 번째 폴링은 카톡을 내지 않는다', async () => {
    const { second, calls } = await runWatch({ ageMs: 200_000 })
    assert.equal(second, 'suppressed', `두 번째는 suppressed 여야 한다 (실제: ${second})`)
    assert.equal(calls.length, 1, `20초마다 카톡이 나가면 재앙이다 (실제: ${calls.length}건)`)
  })

  await check('★ 드라이런은 경보하지 않는다 — 주문을 안 내므로 손절할 포지션이 없다', async () => {
    const { first, calls } = await runWatch({ ageMs: 600_000, dryRun: true })
    assert.equal(first, 'ok', `드라이런은 ok 로 접혀야 한다 (실제: ${first})`)
    assert.equal(calls.length, 0, `개발 중 드라이런마다 카톡이 오면 안 된다 (실제: ${calls.length}건)`)
  })

  await check('데몬이 안 돌면 경보하지 않는다 — 멈춘 것은 무응답이 아니다', async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'hang-watch-off-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
    const calls = []
    daemonControl._setKakaoNotifierForTest(async (msg) => { calls.push(msg) })
    daemonControl._resetHangAlertedForTest()
    try {
      const r = await daemonControl.tickHangWatch({ repo: process.cwd(), data: dataRoot }, summarize, cal)
      assert.equal(r, 'ok', `pid 파일이 없으면 ok 여야 한다 (실제: ${r})`)
      assert.equal(calls.length, 0, `카톡이 나가면 안 된다 (실제: ${calls.length}건)`)
    } finally {
      daemonControl._setKakaoNotifierForTest(null)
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
// 1회가 약 370초까지 가서 GUI 카톡(180초)·클라우드 v7(300초) 임계를 **정상 동작 중에**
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

  check('★ 기본 예산은 GUI 카톡 임계(180초) 아래에서 끝난다', () => {
    // 예산 검사가 후보 처리 **앞**이라 통과 직후 최대 (보유 패스 31초 + quote 6.25초)
    // 약 37초가 더 간다. 기본값을 올리면 이 여유가 사라져 오경보가 돌아온다.
    const WORST_TAIL_MS = 37_000
    const GUI_ALERT_MS = 180_000 // gui/main/daemonControl.ts 의 HEARTBEAT_ALERT_MS
    assert.ok(
      TICK_BUDGET_DEFAULT_MS + WORST_TAIL_MS < GUI_ALERT_MS,
      `기본 예산 ${TICK_BUDGET_DEFAULT_MS}ms + 꼬리 ${WORST_TAIL_MS}ms 가 GUI 카톡 임계 ${GUI_ALERT_MS}ms 를 넘는다`,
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
        strategyKey: 'default-sideways',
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
    const dataRoot = mkdtempSync(join(tmpdir(), 'apply-maxprice-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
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
  assert.equal(c.strategyKey, 'default-uptrend')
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
    strategyKey: 'default-sideways',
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
    const dataRoot = mkdtempSync(join(tmpdir(), 'apply-capital-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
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

  check('G-11 Σ budgetKRW 가 두 상한의 합을 넘으면 거부한다', () => {
    // 새틀라이트 상한 60,000,000 — 후보 2건 × 40,000,000 = 80,000,000
    const r = runApply(
      draft({
        candidates: [
          candidate({ budgetKRW: 40_000_000 }),
          candidate({ ticker: '000660', name: 'SK하이닉스', budgetKRW: 40_000_000 }),
        ],
      }),
    )
    assert.notEqual(r.code, 0, `거부해야 한다: ${r.out}`)
    assert.match(r.out, /상한|넘음/)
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
//   docs/WORK-2026-08-30-strategy-engine-03-monthly-track.md §11.1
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
  const triggerToday = isMonthlyTriggerDay()

  const satCandidate = (over = {}) => ({
    ticker: '000660',
    name: 'SK하이닉스',
    market: 'KOSPI',
    capitalBucket: 'satellite',
    strategyKey: 'default-sideways',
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
    unsetFallback: false,
    coreReservedByHoldings: 0,
    coreNewEntryCapKRW: 40_000_000,
    coreCycleSkipped: false,
    ...over,
  })

  const coreScoring = (over = {}) => ({
    asOfDate: kstToday,
    universe: 'KOSPI100',
    universeSize: 100,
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

  const runApply = (plan) => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'apply-monthly-'))
    mkdirSync(join(dataRoot, 'state'), { recursive: true })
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

  check('G-M9 트리거일이 아닌 날의 코어 후보는 거부된다 (§7.3 · ② §11-D-1)', () => {
    const r = runApply(draft({ coreScoring: coreScoring(), candidates: [coreCandidate()] }))
    if (triggerToday) {
      // 오늘이 실제 첫 거래일이면 게이트가 통과시키는 것이 정답이다(월 1회).
      assert.equal(r.code, 0, `트리거일인데 거부됐다: ${r.out}`)
    } else {
      assert.notEqual(r.code, 0, `거부해야 한다: ${r.out}`)
      assert.match(r.out, /월경계 트리거일이 아닌데 코어 후보/)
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
    assert.equal(r.lockLeft, false, 'build-plan.pid 가 남았다 — 30분간 자기 재시도를 막는다')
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
}

// ---------------------------------------------------------------------------
// G-M4 ~ G-M6 `holdingDays > 5` 코어 예외 (§8 · ⚠️ 리스크 로직) — rollover-lines spawn
// ---------------------------------------------------------------------------
console.log('\n스펙 ③ — holdingDays > 5 코어 예외 (⚠️ 리스크 로직)')
{
  const runRollover = (capitalBucket) => {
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
}

console.log(`\n${passed}건 통과${process.exitCode ? ' — 실패 있음' : ''}`)
