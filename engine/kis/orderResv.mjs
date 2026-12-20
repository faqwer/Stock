/**
 * KIS 국내주식 **예약주문** (docs/WORK-2026-08-18-candidate-s-backstop.md §④ S1)
 *
 * 손절 백스톱 전용이다. 일반 주문은 `order.mjs` 가 한다 — 둘을 섞지 않는다.
 *
 * **왜 예약주문인가.** 일반 지정가 주문은 당일 장 마감에 소멸한다. 데몬이 꺼져 있는 밤을
 * 넘겨 KIS 서버에 살아 있을 수 있는 주문은 예약주문뿐이다(스펙 §①).
 *
 * **접수 가능 시간은 15:40 ~ 익일 07:30.** 장중에 부르면 KIS 가 거부한다 — 이 모듈은 시간을
 * 검사하지 않는다(호출부인 장후 스크립트가 그 시간에 돈다). 거부는 그대로 던진다.
 *
 * ★ **`CTSC*` 는 실전/모의 쌍이 없다.** 다른 주문 TR 은 `VTTC*`(모의)/`TTTC*`(실전) 로 갈리는데
 *   예약주문은 코드가 하나다. **모의계좌 지원 여부가 확인되지 않았다**(스펙 §⑧-1). 미지원이면
 *   이 모듈은 실전에서만 처음 도는 코드가 되므로, 그 사실을 확인하기 전에는 백스톱을 운영에
 *   넣지 않는다.
 *
 * 조회 API 는 **넣지 않았다** — TR·경로를 확정하지 못했고, 확인 전에 추측해서 박지 않는다
 * (운영규칙 1). 등록 응답이 `RSVN_ORD_SEQ` 를 주므로 취소에는 조회가 필요 없다.
 */

import { getToken, kisConfig, commonHeaders, noteTokenFailure } from './auth.mjs'
import { acquire } from './limiter.mjs'
import { tradingConfig } from './order.mjs'
import { httpTimeoutMs, timeoutMessage } from '../httpTimeout.mjs'

/**
 * 예약주문 POST 타임아웃 (WORK-2026-08-25-order-timeout §②-4).
 *
 * ★ **일반 주문과 같은 env(`KIS_ORDER_TIMEOUT_MS`) 를 공유한다** — 예약 전용 env 를 미리 만들지
 *   않는다. 후보 S 는 모의 미지원(`EGW02006`) 으로 동결 상태고, 재개 시 필요하면 그때 분리한다.
 *
 * ★ **미확정 상태(`status='unconfirmed'`) 는 여기서 만들지 않는다.** 후보 S 는 자체 상태 파일
 *   (`state/backstop.json`) 을 쓰고 데몬 tick 밖에서 도는데, 미확정 로직을 지금 미리 넣으면
 *   검증 못 하는 코드가 손절 백스톱 경로에 생긴다. 타임아웃 시 예외를 그대로 던져 호출부
 *   (장후 스크립트, 사람이 보는 자리) 가 로그로 알아채게 한다.
 */
const DEFAULT_RESV_TIMEOUT_MS = 10_000

const TR_ID = {
  place: 'CTSC0008U',
  cancel: 'CTSC0009U',
}

const PATH = {
  place: '/uapi/domestic-stock/v1/trading/order-resv',
  cancel: '/uapi/domestic-stock/v1/trading/order-resv-rvsecncl',
}

function assertTicker(ticker) {
  if (!/^\d{6}$/.test(String(ticker))) throw new Error(`ticker는 6자리 숫자: ${ticker}`)
}

/** `YYYYMMDD`. 예약 종료일은 KST 영업일 기준으로 호출부가 계산해 넘긴다. */
function assertYmd(v, label) {
  if (!/^\d{8}$/.test(String(v))) throw new Error(`${label}는 YYYYMMDD 8자리: ${v}`)
}

async function call(path, trId, body, kis) {
  const token = await getToken(kis)
  await acquire()
  const timeoutMs = httpTimeoutMs('KIS_ORDER_TIMEOUT_MS', DEFAULT_RESV_TIMEOUT_MS)
  let res
  try {
    res = await fetch(`${kis.baseUrl}${path}`, {
      method: 'POST',
      headers: commonHeaders(kis, token, trId),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (e) {
    const err = new Error(`KIS 예약주문 타임아웃 or 통신 오류 (${trId}): ${timeoutMessage(e, timeoutMs)}`)
    err.name = 'OrderTimeout'
    err.timeoutMs = timeoutMs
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
    noteTokenFailure(kis, token, j) // GJ — 캐시 폐기만 · ⛔ 재전송 금지
    const err = new Error(`KIS 예약주문 실패 (${res.status} ${trId}): ${j?.msg1 ?? text.slice(0, 200)}`)
    // 호출부가 "모의 미지원"과 "그 밖의 실패"를 가려야 한다(§⑧-1). 코드·문구를 실어 보낸다.
    err.kisCode = j?.msg_cd ?? null
    err.kisMessage = j?.msg1 ?? null
    err.status = res.status
    throw err
  }
  return j
}

/**
 * 손절 매도 예약 1건.
 *
 * **매도 전용이다.** 매수 예약은 인간 관문(스펙 §0-5)에 걸리므로 인자로도 받지 않는다.
 *
 * @param ticker   6자리 종목코드
 * @param qty      수량(양의 정수). 보유 수량을 넘기지 않는 책임은 호출부에 있다(§⑦ `order:`).
 * @param price    지정가 = `stopLoss.price`. 시장가 예약은 쓰지 않는다 — 백스톱의 요점이
 *                 "이 가격에 닿으면 판다"이고, 시장가로 걸면 장 시작에 즉시 팔린다.
 * @param endDate  `RSVN_ORD_END_DT` (YYYYMMDD). 불변식 7 — 다음 영업일 하루.
 * @returns { rsvnOrdSeq, ticker, qty, price, endDate, submittedAt, trId }
 */
export async function placeSellReservation(
  { ticker, qty, price, endDate },
  kis = kisConfig(),
  trading = tradingConfig(),
) {
  assertTicker(ticker)
  if (!Number.isInteger(qty) || qty <= 0) throw new Error(`qty는 양의 정수: ${qty}`)
  if (!Number.isFinite(price) || price <= 0) throw new Error(`price는 양수: ${price}`)
  if (!Number.isInteger(price)) throw new Error(`price는 정수(원): ${price}`)
  assertYmd(endDate, 'endDate')

  const j = await call(
    PATH.place,
    TR_ID.place,
    {
      CANO: trading.cano,
      ACNT_PRDT_CD: trading.acntPrdtCd,
      PDNO: String(ticker),
      ORD_QTY: String(qty),
      ORD_UNPR: String(price),
      SLL_BUY_DVSN_CD: '01', // 01=매도 (02=매수는 쓰지 않는다)
      ORD_DVSN_CD: '00', // 00=지정가
      ORD_OBJT_CBLC_DVSN_CD: '10', // 10=현금 (미수·신용은 §4.4 금지)
      RSVN_ORD_END_DT: String(endDate),
    },
    kis,
  )
  const o = j.output ?? {}
  const seq = o.RSVN_ORD_SEQ ?? null
  if (!seq) {
    // 순번이 없으면 **취소할 방법이 없다.** 조회 API 가 아직 없으므로(§⑪) 이 상태는
    // "계좌에 유령 예약이 남았는데 우리는 못 지운다"가 된다 — 조용히 넘기면 안 된다.
    throw new Error(`예약주문은 접수됐으나 RSVN_ORD_SEQ 가 응답에 없다 — 취소 불가 상태: ${JSON.stringify(o).slice(0, 200)}`)
  }
  return {
    rsvnOrdSeq: String(seq),
    ticker: String(ticker),
    qty,
    price,
    endDate: String(endDate),
    trId: TR_ID.place,
    submittedAt: new Date().toISOString(),
  }
}

/**
 * 예약주문 취소.
 *
 * 데몬 기동 시퀀스가 부른다. **실패는 기동을 막는다**(불변식 6) — 예약과 데몬이 공존하면
 * 이중 매도로 데몬 손절이 보유 초과로 거부될 수 있다.
 *
 * @param rsvnOrdSeq 등록 응답으로 받아 `state/backstop.json` 에 보관한 순번
 */
export async function cancelReservation(
  { rsvnOrdSeq },
  kis = kisConfig(),
  trading = tradingConfig(),
) {
  if (!rsvnOrdSeq) throw new Error('cancelReservation: rsvnOrdSeq 필수')
  await call(
    PATH.cancel,
    TR_ID.cancel,
    {
      CANO: trading.cano,
      ACNT_PRDT_CD: trading.acntPrdtCd,
      RSVN_ORD_SEQ: String(rsvnOrdSeq),
    },
    kis,
  )
  return { rsvnOrdSeq: String(rsvnOrdSeq), canceledAt: new Date().toISOString() }
}
