#!/usr/bin/env node
/**
 * 리스크 판정 순수 함수 회귀 테스트. 네트워크·계좌 불필요.
 *
 *   node scripts/test-gate.mjs
 *
 * 지키는 불변식:
 *   - 미체결 주문이 있는 종목에 일일손실 청산 주문을 겹쳐 내지 않는다
 *     (겹치면 attachPending이 기존 orderId를 덮어써 체결 추적이 끊긴다)
 *   - 임계 판정과 시그널 생성이 분리되어, 트립 후 평가손이 회복돼도 청산이 중단되지 않는다
 *   - qty NaN이 진입 시그널을 통과하지 못한다
 */

import assert from 'node:assert/strict'

import { applyPendingFill, resolvePendingOrders } from '../engine/executor.mjs'
import {
  dailyLossExitSignals,
  evaluateEntry,
  isDailyLossBreached,
  REASON,
} from '../engine/risk.mjs'

let passed = 0
const check = (name, fn) => {
  try {
    fn()
    passed += 1
    console.log(`  ✅ ${name}`)
  } catch (e) {
    console.error(`  ❌ ${name}\n     ${e.message}`)
    process.exitCode = 1
  }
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

console.log(`\n${passed}건 통과${process.exitCode ? ' — 실패 있음' : ''}`)
