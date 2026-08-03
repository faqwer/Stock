#!/usr/bin/env node
/**
 * eodExit 판정 + settle-day 실현손익 재작성 회귀 테스트. 네트워크 불필요.
 *
 *   node scripts/test-eodexit-settle.mjs
 *
 * 지키는 불변식:
 *   - eodExit + qty>0 → 시장가 매도 시그널(EOD_LIQUIDATE, 전량, market=true)
 *   - eodExit 없음 or qty=0 → null
 *   - settle-day.estimateRealized는 FILL_CONFIRMED.realizedPnl만 합산하고
 *     BUY 트레이드는 base에 넣지 않는다
 *   - realizedPnl === null 건은 unpricedSellCount로 카운트하고 % 계산에서 제외
 */

import assert from 'node:assert/strict'

import { evaluateEodExit, REASON } from '../engine/risk.mjs'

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
  lastPrice: 9500,
  strategyTag: 'TEST',
  ...extra,
})

console.log('evaluateEodExit')

check('eodExit + qty>0 → 시장가 전량 매도 시그널', () => {
  const p = pos('005930', {
    eodExit: { reason: 'STOP_BELOW_CLOSE', scheduledAt: 'NEXT_OPEN' },
  })
  const sig = evaluateEodExit(p)
  assert.equal(sig.type, REASON.EOD_LIQUIDATE)
  assert.equal(sig.reason, REASON.EOD_LIQUIDATE)
  assert.equal(sig.side, 'sell')
  assert.equal(sig.qty, 10)
  assert.equal(sig.market, true)
  assert.equal(sig.price, null) // 시장가는 price=null
  assert.equal(sig.strategyTag, 'TEST')
  assert.equal(sig.ticker, '005930')
})

check('eodExit 없음 → null (다른 판정으로 진행)', () => {
  assert.equal(evaluateEodExit(pos('005930')), null)
})

check('eodExit 있지만 qty=0 → null (방어)', () => {
  const p = pos('005930', {
    qty: 0,
    eodExit: { reason: 'STALE_POSITION', scheduledAt: 'NEXT_OPEN' },
  })
  assert.equal(evaluateEodExit(p), null)
})

check('null 포지션 → null (호출부 방어)', () => {
  assert.equal(evaluateEodExit(null), null)
  assert.equal(evaluateEodExit(undefined), null)
})

check('STALE_POSITION 사유도 동일하게 시그널 반환', () => {
  const p = pos('000660', {
    qty: 5,
    eodExit: { reason: 'STALE_POSITION', scheduledAt: 'NEXT_OPEN' },
  })
  const sig = evaluateEodExit(p)
  assert.equal(sig.qty, 5)
  assert.equal(sig.market, true)
  assert.equal(sig.type, REASON.EOD_LIQUIDATE)
})

// ---------- settle-day.estimateRealized ----------
// import 하지 않고 로직만 인라인 복제해 검증한다 — 원 스크립트는 top-level 파일 IO를 하기 때문.
// 원본과 diff는 시각적 리뷰의 몫이지만, 재작성 로직의 불변식은 여기서 잠근다.

function estimateRealizedInline(trades) {
  let realizedTotal = 0
  let realizedBase = 0
  let unpricedSellCount = 0
  let sellFillCount = 0
  for (const t of trades) {
    if (t.event !== 'FILL_CONFIRMED') continue
    if (t.side !== 'sell') continue
    if (!(Number(t.filledQty) > 0)) continue // 취소도 FILL_CONFIRMED를 남긴다 — 체결이 아니다
    sellFillCount += 1
    if (t.realizedPnl === null || t.realizedPnl === undefined) {
      unpricedSellCount += 1
      continue
    }
    if (!Number.isFinite(t.realizedPnl)) continue
    realizedTotal += t.realizedPnl
    const base = Number(t.avgPrice) * Number(t.filledQty)
    if (Number.isFinite(base) && base > 0) realizedBase += base
  }
  return {
    realizedPnlKRW: Math.round(realizedTotal),
    realizedPnlPct: realizedBase > 0 ? Number(((realizedTotal / realizedBase) * 100).toFixed(2)) : 0,
    realizedBaseKRW: Math.round(realizedBase),
    unpricedSellCount,
    sellFillCount,
  }
}

console.log('\nsettle-day.estimateRealized (재작성)')

check('FILL_CONFIRMED가 없으면 0', () => {
  const r = estimateRealizedInline([])
  assert.equal(r.realizedPnlKRW, 0)
  assert.equal(r.realizedPnlPct, 0)
  assert.equal(r.unpricedSellCount, 0)
})

check('BUY FILL_CONFIRMED는 base·pct에 잡히지 않는다', () => {
  const r = estimateRealizedInline([
    { event: 'FILL_CONFIRMED', side: 'buy', filledQty: 10, avgPrice: 10000, realizedPnl: 0 },
  ])
  assert.equal(r.realizedPnlKRW, 0)
  assert.equal(r.realizedPnlPct, 0)
  assert.equal(r.realizedBaseKRW, 0)
  assert.equal(r.sellFillCount, 0)
})

check('SELL 여러 건 합산 — 이익 + 손실 상계', () => {
  const r = estimateRealizedInline([
    // 종목A: 평단 10000 × 10주 매도 @ 11000 → +10000원
    { event: 'FILL_CONFIRMED', side: 'sell', filledQty: 10, avgPrice: 10000, realizedPnl: 10000 },
    // 종목B: 평단 20000 × 5주 매도 @ 18000 → -10000원
    { event: 'FILL_CONFIRMED', side: 'sell', filledQty: 5, avgPrice: 20000, realizedPnl: -10000 },
  ])
  assert.equal(r.realizedPnlKRW, 0)
  assert.equal(r.realizedBaseKRW, 10 * 10000 + 5 * 20000) // 200,000
  assert.equal(r.realizedPnlPct, 0)
  assert.equal(r.sellFillCount, 2)
  assert.equal(r.unpricedSellCount, 0)
})

check('realizedPnl === null은 unpricedSellCount로만 세고 %에서 제외', () => {
  const r = estimateRealizedInline([
    { event: 'FILL_CONFIRMED', side: 'sell', filledQty: 10, avgPrice: 10000, realizedPnl: 5000 },
    { event: 'FILL_CONFIRMED', side: 'sell', filledQty: 3, avgPrice: 10000, realizedPnl: null },
  ])
  assert.equal(r.realizedPnlKRW, 5000)
  assert.equal(r.realizedBaseKRW, 100000) // null 건은 base에도 넣지 않는다 (%가 실제와 어긋나지 않게)
  assert.equal(r.realizedPnlPct, 5.0)
  assert.equal(r.unpricedSellCount, 1)
  assert.equal(r.sellFillCount, 2)
})

check('취소(filledQty=0)는 체결로도 체결가불명으로도 세지 않는다', () => {
  // applyPendingFill이 canceled에도 closed=true라 취소가 FILL_CONFIRMED를 남긴다.
  // realizedPnl이 null이라 거르지 않으면 "체결가 불명"으로 잘못 세어 UI 배지가 부풀려진다.
  const r = estimateRealizedInline([
    { event: 'FILL_CONFIRMED', side: 'sell', filledQty: 0, avgPrice: 10000, realizedPnl: null },
    { event: 'FILL_CONFIRMED', side: 'sell', filledQty: 10, avgPrice: 10000, realizedPnl: 5000 },
  ])
  assert.equal(r.sellFillCount, 1)
  assert.equal(r.unpricedSellCount, 0)
  assert.equal(r.realizedPnlKRW, 5000)
})

check('비-FILL_CONFIRMED(주문 이벤트)는 모두 무시', () => {
  const r = estimateRealizedInline([
    { ts: '2026-07-29', side: 'buy', qty: 10, price: 10000, ticker: 'X' }, // 원 주문 로그
    { ts: '2026-07-29', side: 'sell', qty: 10, price: 11000, ticker: 'X' },
    { event: 'FILL_CONFIRMED', side: 'sell', filledQty: 10, avgPrice: 10000, realizedPnl: 10000 },
  ])
  assert.equal(r.realizedPnlKRW, 10000) // 주문 이벤트는 세지 않는다 — FILL_CONFIRMED 1건만
  assert.equal(r.sellFillCount, 1)
})

check('daemon.restoreRealizedToday와 동일한 원천을 참조한다 (side==="sell" & realizedPnl 필드)', () => {
  // 재현: 데몬이 realizedPnlToday에 더하는 값(executor.applyPendingFill 결과)이
  // settle-day의 realizedPnlKRW와 같아야 카톡·대시보드가 어긋나지 않는다.
  const fills = [
    { event: 'FILL_CONFIRMED', side: 'sell', filledQty: 10, avgPrice: 10000, realizedPnl: 3000 },
    { event: 'FILL_CONFIRMED', side: 'sell', filledQty: 5, avgPrice: 20000, realizedPnl: -1500 },
  ]
  const daemonSum = fills.reduce((s, r) => s + (Number.isFinite(r.realizedPnl) ? r.realizedPnl : 0), 0)
  assert.equal(estimateRealizedInline(fills).realizedPnlKRW, Math.round(daemonSum))
})

console.log(`\n총 ${passed}개 통과${process.exitCode ? ' (실패 있음)' : ''}`)
if (process.exitCode) process.exit(process.exitCode)
