/**
 * KIS 국내주식 현금 주문 (docs/ARCHITECTURE.md §5.2)
 *
 * 매수/매도는 order-cash, 취소는 order-rvsecncl.
 * tr_id 접두사는 TRADING_MODE로 자동 결정: paper=V, live=T. live는 명시적 선택이어야 함.
 *
 * 멱등성(중복 주문 방지)은 이 모듈이 아니라 executor의 pendingOrder 가드가 책임진다(§6.2).
 * 이 모듈은 "지금 이 주문 한 건을 KIS에 보낸다"만 한다.
 */

import { getToken, kisConfig, commonHeaders, noteTokenFailure } from './auth.mjs'
import { acquire } from './limiter.mjs'
import { httpTimeoutMs, timeoutMessage } from '../httpTimeout.mjs'

/**
 * 주문 POST 타임아웃 (WORK-2026-08-25-order-timeout §②-1).
 *
 * ★ **조회(5초)보다 크다.** 주문 확정은 KIS 라우팅·거래소 접수까지 가야 응답이 오므로 조회보다 느리다.
 *   실측 없이 여유를 3~4배 잡아 오탐이 잦지 않게 한다. **오탐이 재시도를 유발하는 설계가 아니라**
 *   더 짧게 잡을 이유가 없다 — 접수 불명이면 `pendingOrder.status='unconfirmed'` 로 남기고 다음
 *   `resolvePendingOrders` 사이클이 KIS 체결 조회로 매칭한다(§②-2). 응답 본문 수신까지 이 시간 안이다.
 *
 * ★ **`err.name = 'OrderTimeout'` = "KIS 가 주문을 받았는지 모른다"(접수 불명 · 후보 GV)** 이다. 이름과 달리
 *   타임아웃만이 아니다 — 연결·본문 끊김, 비 JSON, 주문번호 없는 수락, 아래 코드 집합도 같다. executor·daemon 이
 *   접수 불명 vs 확정 거부를 구분하는 **유일한 분기 신호**다. 문구 매칭·`instanceof` 는 쓰지 않는다.
 */
const DEFAULT_ORDER_TIMEOUT_MS = 10_000
const DEFAULT_CANCEL_TIMEOUT_MS = 10_000

/**
 * 코드가 있어도 접수 불명인 응답 (후보 GV Q2). KIS 공식 오류코드 표가 둘 다 "직전 거래를 반드시 확인하세요" 라고 적는다 —
 * 00301 "연결 시간이 초과되었습니다" · 00302 "거래시간이 초과되었습니다"
 * (https://apiportal.koreainvestment.com/faq-error-code · 2026-12-24 열람 · 실제 응답은 미관측).
 * ⛔ 근거가 관측된 코드만 더한다 — 넓히면 그 종목 손절 감시가 멈추는 날이 는다.
 */
const ORDER_UNKNOWN_MSG_CDS = new Set(['EGW00301', 'EGW00302'])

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

// 신 TR(GK · 2026-12) — 공식 문서: 구 TR 은 "사전고지 없이 막힐 수 있으므로 반드시 신TR로 변경이용".
// ⛔ 구 TR 폴백 금지: 신 TR 실패 뒤 구 TR 재전송은 같은 주문이 두 번 나갈 수 있다(§6.2 · 되돌림은 revert 커밋).
const TR_ID = {
  buy: { paper: 'VTTC0012U', live: 'TTTC0012U' },
  sell: { paper: 'VTTC0011U', live: 'TTTC0011U' },
  cancel: { paper: 'VTTC0013U', live: 'TTTC0013U' },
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
  const token = await getToken(kis)
  await acquire()
  const body = {
    CANO: trading.cano,
    ACNT_PRDT_CD: trading.acntPrdtCd,
    PDNO: String(ticker),
    ORD_DVSN: market ? '01' : '00',
    ORD_QTY: String(qty),
    ORD_UNPR: market ? '0' : String(price),
    EXCG_ID_DVSN_CD: 'KRX', // GK — 공식 예제 필수 · 모의는 KRX 만 · 미입력 기본값에 기대지 않는다
  }
  const timeoutMs = httpTimeoutMs('KIS_ORDER_TIMEOUT_MS', DEFAULT_ORDER_TIMEOUT_MS)
  // 접수 불명 — "보냈는데 KIS 가 받았는지 모른다". 재전송하지 않는다(같은 tick 재발주 = 중복 주문 · §6.2).
  // daemon 이 `pendingOrder.status='unconfirmed'` 로 남기고 다음 resolve 가 KIS 체결 조회로 매칭한다.
  // ⛔ 사유에 요청 본문·헤더·URL 을 싣지 마라(계좌번호·토큰) — HTTP 상태·msg_cd·응답 본문 앞 200자까지만.
  const unknown = (why) => {
    const err = new Error(`KIS ${side} 주문 접수 여부 불명 — ${why}`)
    err.name = 'OrderTimeout'
    err.timeoutMs = timeoutMs
    err.side = side
    return err
  }
  let res
  let text
  try {
    res = await fetch(`${kis.baseUrl}/uapi/domestic-stock/v1/trading/order-cash`, {
      method: 'POST',
      headers: commonHeaders(kis, token, trId),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
    text = await res.text() // 같은 try 다 — 헤더만 오고 본문이 멈추거나 끊긴 것도 접수 불명이다(GV R1)
  } catch (e) {
    throw unknown(`${res ? `HTTP ${res.status} 본문 수신 실패` : '타임아웃 or 통신 오류'}: ${timeoutMessage(e, timeoutMs)}`)
  }
  let j = null
  try {
    j = JSON.parse(text)
  } catch {
    /* 비 JSON·빈 본문 — 맨 아래 접수 불명으로 간다 */
  }
  // ── 판정표 (GV R1) — 위에서부터 먼저 맞는 줄이 이긴다. 거부로 보려면 KIS 가 거부라고 말한 근거가 있어야 한다.
  // 수락은 HTTP 상태를 보지 않는다. 주문번호가 없으면 수락으로 보지 않는다 — orderId 없는 pending 은 영영 안 풀린다.
  const o = j?.output
  if (j?.rt_cd === '0' && String(o?.ODNO ?? '').trim()) {
    return {
      side,
      ticker,
      qty,
      price: market ? null : price,
      market,
      orderId: o.ODNO,
      orgNo: o.KRX_FWDG_ORD_ORGNO ?? null,
      orderTime: o.ORD_TMD ?? null,
      trId,
      submittedAt: new Date().toISOString(),
    }
  }
  // GJ — 토큰 무효면 캐시만 폐기한다. ⛔ 재발급·재전송 금지(접수 여부와 무관하게 주문은 한 번만 · §6.2).
  noteTokenFailure(kis, token, j)
  const status = `${res.status}${j?.msg_cd ? ` ${j.msg_cd}` : ''}`
  const noEvidence = `HTTP ${status}: ${text.slice(0, 200)}`
  if (ORDER_UNKNOWN_MSG_CDS.has(j?.msg_cd)) throw unknown(noEvidence)
  // `msg1` 만 있어도 거부다 — 계좌 거부 동결(BP)이 문구로 판정하고 그 msg_cd 는 미측정이다.
  if (j?.rt_cd && j.rt_cd !== '0' && (j.msg_cd || j.msg1)) {
    // 코드·문구를 속성으로 싣는다 — 계좌 단위 영구 거부(후보 BP)를 종목 단위 거부와 구별한다.
    // 판정은 executor.isAccountOrderReject 가 한다. msg_cd 는 로그에도 남긴다(BP 실측 · 미측정).
    const err = new Error(`KIS ${side} 주문 실패 (${status}): ${j?.msg1 ?? text.slice(0, 200)}`)
    err.msgCd = j?.msg_cd ?? null
    err.msg1 = j?.msg1 ?? null
    throw err
  }
  throw unknown(noEvidence)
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
  const token = await getToken(kis)
  await acquire()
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
    EXCG_ID_DVSN_CD: 'KRX', // GK — 공식 예제 필수 · 원주문과 같은 거래소(우리 주문은 전부 KRX)
  }
  const timeoutMs = httpTimeoutMs('KIS_CANCEL_TIMEOUT_MS', DEFAULT_CANCEL_TIMEOUT_MS)
  let res
  try {
    res = await fetch(`${kis.baseUrl}/uapi/domestic-stock/v1/trading/order-rvsecncl`, {
      method: 'POST',
      headers: commonHeaders(kis, token, trId),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (e) {
    // 취소 재시도는 `cancelStalePendings` 가 이미 갖고 있다(`PENDING_CANCEL_RETRY_SEC` /
    // `PENDING_CANCEL_MAX`). 여기서 예외로 던지면 그 catch 로 떨어져 다음 사이클에 재시도된다.
    // 이미 취소된 주문의 재취소 응답 규약은 미결(§⑨-1) — paper 실측 후 스펙에 기록한다.
    const err = new Error(`KIS 주문 취소 타임아웃 or 통신 오류: ${timeoutMessage(e, timeoutMs)}`)
    err.name = 'OrderTimeout'
    err.timeoutMs = timeoutMs
    err.side = 'cancel'
    throw err
  }
  const text = await res.text()
  let j = {}
  try {
    j = text ? JSON.parse(text) : {}
  } catch {
    /* non-JSON */
  }
  if (!res.ok || j?.rt_cd !== '0') {
    noteTokenFailure(kis, token, j) // GJ — 캐시 폐기만 · ⛔ 재전송 금지(재시도는 cancelStalePendings 의 기존 주기)
    // 코드·문구를 속성으로 싣는다 — "취소할 잔량 없음"(전량 체결 · 후보 BO R8)을 실패와 구별해야
    // 거짓 "잔량이 감시 밖" 경보가 안 나간다. 판정은 executor.isNoRemainingCancelError 가 한다.
    const err = new Error(`KIS 주문 취소 실패 (${res.status}): ${j?.msg1 ?? text.slice(0, 200)}`)
    err.msgCd = j?.msg_cd ?? null
    err.msg1 = j?.msg1 ?? null
    throw err
  }
  return { orderId, orgNo, canceledAt: new Date().toISOString() }
}
