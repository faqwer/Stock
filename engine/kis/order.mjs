/**
 * KIS 국내주식 현금 주문 (docs/ARCHITECTURE.md §5.2)
 *
 * 매수/매도는 order-cash, 취소는 order-rvsecncl.
 * tr_id 접두사는 TRADING_MODE로 자동 결정: paper=V, live=T. live는 명시적 선택이어야 함.
 *
 * 멱등성(중복 주문 방지)은 이 모듈이 아니라 executor의 pendingOrder 가드가 책임진다(§6.2).
 * 이 모듈은 "지금 이 주문 한 건을 KIS에 보낸다"만 한다.
 */

import { getToken, kisConfig, commonHeaders } from './auth.mjs'
import { acquire } from './limiter.mjs'

export function tradingConfig() {
  const cano = (process.env.KIS_CANO ?? '').trim()
  const acntPrdtCd = (process.env.KIS_ACNT_PRDT_CD ?? '').trim()
  const mode = (process.env.TRADING_MODE ?? 'paper').trim().toLowerCase()
  if (!cano || cano.startsWith('여기에')) {
    throw new Error('KIS_CANO 미설정 — 모의계좌 번호 앞8자리를 .env에 등록하세요.')
  }
  if (!acntPrdtCd) {
    throw new Error('KIS_ACNT_PRDT_CD 미설정 — 보통 "01".')
  }
  if (mode === 'live') {
    process.stderr.write('[order] ⚠️ TRADING_MODE=live — 실전 주문이 나갑니다.\n')
  }
  return { cano, acntPrdtCd, isPaper: mode !== 'live', mode }
}

const TR_ID = {
  buy: { paper: 'VTTC0802U', live: 'TTTC0802U' },
  sell: { paper: 'VTTC0801U', live: 'TTTC0801U' },
  cancel: { paper: 'VTTC0803U', live: 'TTTC0803U' },
}

function assertTicker(ticker) {
  if (!/^\d{6}$/.test(String(ticker))) throw new Error(`ticker는 6자리 숫자: ${ticker}`)
}

async function placeOrder(side, { ticker, qty, price, market = false }, kis, trading) {
  assertTicker(ticker)
  if (!Number.isInteger(qty) || qty <= 0) throw new Error(`qty는 양의 정수: ${qty}`)
  if (!market && (!Number.isFinite(price) || price <= 0)) {
    throw new Error(`지정가 주문은 price가 양수여야 함: ${price}`)
  }

  const trId = TR_ID[side][trading.isPaper ? 'paper' : 'live']
  await acquire()
  const token = await getToken(kis)
  const body = {
    CANO: trading.cano,
    ACNT_PRDT_CD: trading.acntPrdtCd,
    PDNO: String(ticker),
    ORD_DVSN: market ? '01' : '00',
    ORD_QTY: String(qty),
    ORD_UNPR: market ? '0' : String(price),
  }
  const res = await fetch(`${kis.baseUrl}/uapi/domestic-stock/v1/trading/order-cash`, {
    method: 'POST',
    headers: commonHeaders(kis, token, trId),
    body: JSON.stringify(body),
  })
  const text = await res.text()
  let j = {}
  try {
    j = text ? JSON.parse(text) : {}
  } catch {
    /* non-JSON */
  }
  if (!res.ok || j?.rt_cd !== '0') {
    throw new Error(`KIS ${side} 주문 실패 (${res.status}): ${j?.msg1 ?? text.slice(0, 200)}`)
  }
  const o = j.output ?? {}
  return {
    side,
    ticker,
    qty,
    price: market ? null : price,
    market,
    orderId: o.ODNO ?? null,
    orgNo: o.KRX_FWDG_ORD_ORGNO ?? null,
    orderTime: o.ORD_TMD ?? null,
    trId,
    submittedAt: new Date().toISOString(),
  }
}

export function buy(args, kis = kisConfig(), trading = tradingConfig()) {
  return placeOrder('buy', args, kis, trading)
}

export function sell(args, kis = kisConfig(), trading = tradingConfig()) {
  return placeOrder('sell', args, kis, trading)
}

/** 주문 취소. 정정은 아직 미지원(필요 시 RVSE_CNCL_DVSN_CD='01'로 확장). */
export async function cancel(
  { ticker, orderId, orgNo, qty },
  kis = kisConfig(),
  trading = tradingConfig(),
) {
  assertTicker(ticker)
  if (!orderId || !orgNo) throw new Error('cancel: orderId / orgNo 필수')

  const trId = TR_ID.cancel[trading.isPaper ? 'paper' : 'live']
  await acquire()
  const token = await getToken(kis)
  const body = {
    CANO: trading.cano,
    ACNT_PRDT_CD: trading.acntPrdtCd,
    KRX_FWDG_ORD_ORGNO: String(orgNo),
    ORGN_ODNO: String(orderId),
    ORD_DVSN: '00',
    RVSE_CNCL_DVSN_CD: '02', // 02=취소, 01=정정
    ORD_QTY: qty ? String(qty) : '0',
    ORD_UNPR: '0',
    QTY_ALL_ORD_YN: qty ? 'N' : 'Y',
  }
  const res = await fetch(`${kis.baseUrl}/uapi/domestic-stock/v1/trading/order-rvsecncl`, {
    method: 'POST',
    headers: commonHeaders(kis, token, trId),
    body: JSON.stringify(body),
  })
  const text = await res.text()
  let j = {}
  try {
    j = text ? JSON.parse(text) : {}
  } catch {
    /* non-JSON */
  }
  if (!res.ok || j?.rt_cd !== '0') {
    throw new Error(`KIS 주문 취소 실패 (${res.status}): ${j?.msg1 ?? text.slice(0, 200)}`)
  }
  return { orderId, orgNo, canceledAt: new Date().toISOString() }
}
