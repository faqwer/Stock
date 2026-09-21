#!/usr/bin/env node
/**
 * sellMessage — pricingUnknown 분기 유닛 테스트. 네트워크 불필요.
 *
 *   node scripts/test-sell-message.mjs
 *
 * 지키는 불변식 (WORK-2026-07-29-kakao-unpriced-sell):
 *   - pricingUnknown=true → "체결가 미확인" 문자열 포함 + "+0원" 미노출
 *   - pricingUnknown=false/undefined → 기존 실현손익 표기 그대로 (회귀 없음)
 *   - pricingUnknown=true여도 realizedPnl 원본 필드는 페이로드에 그대로 전달되어야 함
 *     (표기만 대체 — 대시보드 등 다른 소비자는 원값을 본다)
 */

import assert from 'node:assert/strict'

import { sellMessage } from '../engine/notify/templates.mjs'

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

const base = {
  ticker: '005930',
  name: '삼성전자',
  price: 70000,
  qty: 10,
  reason: 'EOD_LIQUIDATE',
  reasonLabel: '🔴 장전 손절선 하회 청산',
  strategyTag: 'TEST',
  avgBuyPrice: 70000, // 폴백된 avgPrice가 currentPrice로 들어간 상황을 재현
  mode: 'paper',
  ts: new Date('2026-07-29T05:00:00Z'),
}

console.log('sellMessage · pricingUnknown 분기')

check('pricingUnknown=true → "체결가 미확인" 포함, +0원 미노출', () => {
  const msg = sellMessage({
    ...base,
    realizedPnl: 0, // avgPrice 폴백으로 계산된 값 — 이 숫자가 알림에 그대로 뜨면 오독
    realizedPnlPct: 0,
    pricingUnknown: true,
  })
  assert.ok(msg.includes('체결가 미확인'), `"체결가 미확인" 문자열이 없음: ${msg}`)
  assert.ok(!msg.includes('+0원'), `"+0원" 표기가 남아있음: ${msg}`)
  assert.ok(!msg.includes('+0.0%'), `"+0.0%" 표기가 남아있음: ${msg}`)
  assert.ok(msg.includes('참고값'), `배지 문구가 없음: ${msg}`)
})

check('pricingUnknown=false → 기존 실현손익 표기 유지 (회귀 없음)', () => {
  const msg = sellMessage({
    ...base,
    price: 71000,
    avgBuyPrice: 70000,
    realizedPnl: 10000,
    realizedPnlPct: 1.43,
    pricingUnknown: false,
  })
  assert.ok(msg.includes('+10,000원'), `실현손익 원 표기 누락: ${msg}`)
  assert.ok(msg.includes('+1.4%'), `실현손익 % 표기 누락: ${msg}`)
  assert.ok(!msg.includes('체결가 미확인'), `미확인 문구가 잘못 노출: ${msg}`)
})

check('pricingUnknown 미지정(undefined) → 기존 표기 그대로', () => {
  const msg = sellMessage({
    ...base,
    price: 69000,
    avgBuyPrice: 70000,
    realizedPnl: -10000,
    realizedPnlPct: -1.43,
    // pricingUnknown 필드 없음 — 기존 호출부 호환
  })
  assert.ok(msg.includes('-10,000원'), `손실 표기 누락: ${msg}`)
  assert.ok(!msg.includes('체결가 미확인'), `미확인 문구가 잘못 노출: ${msg}`)
})

check('pricingUnknown=true여도 다른 라인(전략/평단/체결)은 유지', () => {
  const msg = sellMessage({
    ...base,
    realizedPnl: 0,
    realizedPnlPct: 0,
    pricingUnknown: true,
  })
  assert.ok(msg.includes('삼성전자(005930)'), `종목 라인 누락: ${msg}`)
  assert.ok(msg.includes('전략'), `전략 라인 누락: ${msg}`)
  assert.ok(msg.includes('평단'), `평단 라인 누락: ${msg}`)
  assert.ok(msg.includes('장전 손절선 하회 청산'), `reasonLabel 누락: ${msg}`)
})

check('realizedPnl=null + pricingUnknown=true → 미확인 배지가 우선', () => {
  // 시세 폴백 판별과 실현손익 산출은 서로 독립 — 둘 다 없을 때 배지가 나와야 오해 없음
  const msg = sellMessage({
    ...base,
    realizedPnl: null,
    realizedPnlPct: null,
    pricingUnknown: true,
  })
  assert.ok(msg.includes('체결가 미확인'), `배지 누락: ${msg}`)
})

console.log(`\n총 ${passed}개 통과${process.exitCode ? ' (실패 있음)' : ''}`)
if (process.exitCode) process.exit(process.exitCode)
