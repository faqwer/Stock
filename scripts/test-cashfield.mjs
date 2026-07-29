#!/usr/bin/env node
/**
 * 주문가능현금 조회의 "조용한 0" 회귀 테스트. 네트워크·계좌 불필요(fetch 스텁).
 *
 *   node scripts/test-cashfield.mjs
 *
 * 배경: inquire-balance의 output2에는 ord_psbl_cash 필드가 없는데 num()으로 읽어
 * 항상 0을 반환하던 버그가 있었다. 조회 실패가 "주문가능현금 0원"으로 둔갑하면
 * 게이트가 모든 매수를 조용히 막는다.
 *
 * rt_cd='0'인데 필드만 비정상인 응답은 실계좌로 재현할 수 없다 —
 * CANO 변형은 rt_cd 단계에서 끝나고, URL 변형은 응답 자체가 없다. 그래서 스텁이 유일한 방법이다.
 */

import assert from 'node:assert/strict'

// 실계좌 없이 돌리기 위한 더미. 스텁 fetch가 가로채므로 실제로 쓰이지 않는다.
process.env.KIS_BASE_URL ??= 'https://openapivts.koreainvestment.com:29443'
process.env.KIS_APP_KEY ??= 'STUB_APP_KEY'
process.env.KIS_APP_SECRET ??= 'STUB_APP_SECRET'
process.env.KIS_CANO ??= '00000000'
process.env.KIS_ACNT_PRDT_CD ??= '01'

let nextOutput
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
  const u = String(url)
  if (u.includes('/oauth2/tokenP')) {
    return new Response(JSON.stringify({ access_token: 'STUB', expires_in: 86400 }), { status: 200 })
  }
  if (u.includes('/inquire-psbl-order')) {
    return new Response(JSON.stringify({ rt_cd: '0', msg1: 'OK', output: nextOutput }), {
      status: 200,
    })
  }
  return realFetch(url, init)
}

const { getOrderableCash } = await import('../engine/kis/balance.mjs')

async function expectThrow(label, output) {
  nextOutput = output
  await assert.rejects(
    () => getOrderableCash(),
    (e) => {
      console.log(`  ✅ ${label} → throw: ${e.message.slice(0, 80)}`)
      return /ord_psbl_cash/.test(e.message)
    },
    `${label}: throw 해야 하는데 통과함`,
  )
}

async function expectValue(label, output, expected) {
  nextOutput = output
  const { orderableCash } = await getOrderableCash()
  assert.equal(orderableCash, expected, `${label}: ${expected} 기대, ${orderableCash} 반환`)
  console.log(`  ✅ ${label} → ${orderableCash}`)
}

console.log("rt_cd='0' 이지만 필드가 비정상인 응답 — 전부 예외여야 한다:")
await expectThrow('필드 자체 없음', { dnca_tot_amt: '100000000', max_buy_qty: '1748' })
await expectThrow("공백 패딩 '   '", { ord_psbl_cash: '   ' })
await expectThrow("빈 문자열 ''", { ord_psbl_cash: '' })
await expectThrow('null', { ord_psbl_cash: null })
await expectThrow('숫자 아님', { ord_psbl_cash: 'N/A' })
await expectThrow('output 통째로 없음', undefined)

console.log('\n정상 응답:')
await expectValue('정상값', { ord_psbl_cash: '99500000' }, 99500000)
await expectValue('음수(미수) — 0으로 클램프하지 않는다', { ord_psbl_cash: '-12345' }, -12345)

console.log('\n8건 통과 — ord_psbl_cash 부재·공백은 전부 예외, 조용한 0 경로 없음')
