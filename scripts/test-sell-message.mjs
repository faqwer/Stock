#!/usr/bin/env node
/**
 * 매도 알림 두 통(후보 DA) 유닛 테스트. 네트워크 불필요.
 *
 *   node scripts/test-sell-message.mjs
 *
 * 지키는 불변식 (WORK-2026-07-29-kakao-unpriced-sell 승계 · 후보 DA):
 *   - 주문 알림(sellMessage)에는 체결가·실현손익이 없다 — 주문 시점에는 모른다(시장가는 체결가가 주문 뒤에 정해진다).
 *   - 체결 확정 알림(sellFillMessage)은 실체결가만 쓴다 — 체결가를 모르면 "체결가 미확인" 이고 "+0원" 같은
 *     추정 손익을 싣지 않는다(옛 pricingUnknown 분기의 목적 — 무손실 청산 오독 — 을 이 경로가 승계한다).
 */

import assert from 'node:assert/strict'
import { sellFillMessage, sellMessage } from '../engine/notify/templates.mjs'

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

const ts = new Date('2026-07-29T05:00:00Z')
const order = {
  ticker: '005930',
  name: '삼성전자',
  qty: 10,
  market: true,
  reason: 'EOD_LIQUIDATE',
  reasonLabel: '🔴 장전 손절선 하회 청산',
  strategyTag: 'TEST',
  avgBuyPrice: 70000,
  mode: 'paper',
  ts,
}
const fill = { ticker: '005930', name: '삼성전자', orderedQty: 10, filledQty: 10, market: true, mode: 'paper', ts }

console.log('매도 알림 · 주문/체결 확정')

check('주문 알림 — 사유 라벨·시장가 수량·평단·전략 · 체결가/실현손익 없음', () => {
  const msg = sellMessage(order)
  assert.ok(msg.startsWith('🔴 장전 손절선 하회 청산 — 삼성전자(005930)\n'), msg)
  assert.ok(msg.includes('시장가 10주 매도 주문했습니다 · 체결되면 따로 알립니다.'), msg)
  assert.ok(msg.includes('평단  70,000원') && msg.includes('전략  TEST'), msg)
  assert.ok(!/체결  |실현손익|\+0원/.test(msg), `주문 알림에 체결가·손익이 있다: ${msg}`)
})

check('주문 알림 — 지정가는 가격을 주문가로 적는다', () => {
  const msg = sellMessage({ ...order, market: false, price: 71000, reason: 'TAKE_PROFIT_1', reasonLabel: undefined })
  assert.ok(msg.startsWith('🟢 1차 익절 — '), msg)
  assert.ok(msg.includes('71,000원 지정가 10주 매도 주문했습니다'), msg)
})

check('체결 확정 — 실체결가·실현손익', () => {
  const msg = sellFillMessage({ ...fill, price: 69000, realizedPnl: -10000, realizedPnlPct: -1.43 })
  assert.ok(msg.startsWith('🔵 매도 체결 — 삼성전자(005930)\n실현손익 -10,000원 (-1.4%)\n'), msg)
  assert.ok(msg.includes('체결  69,000원 × 10주 = 690,000원'), msg)
})

check('체결가 미확인 → "체결가 미확인" · 손익 줄 없음(+0원 미노출)', () => {
  const msg = sellFillMessage({ ...fill, price: null, realizedPnl: 0, realizedPnlPct: 0 })
  assert.ok(msg.includes('체결가 미확인'), msg)
  assert.ok(!msg.includes('+0원') && !msg.includes('실현손익 '), msg)
})

check('0주 확정 → 매도 미체결 · 보유 유지 안내', () => {
  const msg = sellFillMessage({ ...fill, filledQty: 0, price: null, market: false, limitPrice: 71000 })
  assert.ok(msg.startsWith('ℹ️ 매도 미체결 — 삼성전자(005930)\n주문  71,000원 × 10주 — 체결 0주\n'), msg)
  assert.ok(!msg.includes('매도 체결'), msg)
})

console.log(`\n총 ${passed}개 통과${process.exitCode ? ' (실패 있음)' : ''}`)
if (process.exitCode) process.exit(process.exitCode)
