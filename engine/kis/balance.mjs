/**
 * KIS 국내주식 잔고·체결 조회 (docs/ARCHITECTURE.md §5.2)
 *
 * - 잔고(VTTC8434R/TTTC8434R): 보유 종목 + 계좌 요약(예수금 등)
 * - 체결(VTTC8001R/TTTC8001R): 방금 낸 주문의 체결 확인 — executor 멱등성의 핵심 (§6.2)
 * - 매수가능조회(VTTC8908R/TTTC8908R): 주문가능현금 — 매수 전 현금 게이트의 근거
 */

import { getToken, kisConfig, commonHeaders } from './auth.mjs'
import { acquire } from './limiter.mjs'
import { tradingConfig } from './order.mjs'

function num(v) {
  if (v === null || v === undefined || v === '') return 0
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

function yyyymmdd(d) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}${m}${day}`
}

/** 계좌 잔고 조회. { positions: [...], summary: {...} } */
export async function getBalance(kis = kisConfig(), trading = tradingConfig()) {
  await acquire()
  const token = await getToken(kis)
  const trId = trading.isPaper ? 'VTTC8434R' : 'TTTC8434R'
  const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/trading/inquire-balance`)
  const params = {
    CANO: trading.cano,
    ACNT_PRDT_CD: trading.acntPrdtCd,
    AFHR_FLPR_YN: 'N',
    OFL_YN: '',
    INQR_DVSN: '02',
    UNPR_DVSN: '01',
    FUND_STTL_ICLD_YN: 'N',
    FNCG_AMT_AUTO_RDPT_YN: 'N',
    PRCS_DVSN: '00',
    CTX_AREA_FK100: '',
    CTX_AREA_NK100: '',
  }
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)

  const res = await fetch(url, { headers: commonHeaders(kis, token, trId) })
  const text = await res.text()
  let j = {}
  try {
    j = text ? JSON.parse(text) : {}
  } catch {
    /* non-JSON */
  }
  if (!res.ok || j?.rt_cd !== '0') {
    throw new Error(`KIS 잔고 조회 실패 (${res.status}): ${j?.msg1 ?? text.slice(0, 200)}`)
  }

  const positions = (j.output1 ?? [])
    .map((r) => ({
      ticker: r.pdno,
      name: r.prdt_name,
      qty: num(r.hldg_qty),
      availableQty: num(r.ord_psbl_qty),
      avgPrice: num(r.pchs_avg_pric),
      buyAmount: num(r.pchs_amt),
      marketValue: num(r.evlu_amt),
      pnl: num(r.evlu_pfls_amt),
      pnlPct: num(r.evlu_pfls_rt),
      lastPrice: num(r.prpr),
    }))
    .filter((p) => p.qty > 0)

  const s = (j.output2 ?? [])[0] ?? {}
  return {
    positions,
    summary: {
      // 주문가능현금은 여기에 두지 않는다. inquire-balance의 ord_psbl_cash는 계좌 상태에 따라
      // 비어 오는 경우가 있어 num()이 조용히 0으로 만든다 → getOrderableCash()를 쓸 것.
      cash: num(s.dnca_tot_amt),
      totalBuyAmount: num(s.pchs_amt_smtl_amt),
      totalMarketValue: num(s.evlu_amt_smtl_amt),
      totalPnl: num(s.evlu_pfls_smtl_amt),
      totalAssets: num(s.tot_evlu_amt),
    },
  }
}

/**
 * 주문가능현금 조회 (inquire-psbl-order, VTTC8908R/TTTC8908R).
 *
 * ord_psbl_cash는 **계좌 단위 값**이라 종목·주문구분·주문단가와 무관하다(2026-07-29 실측:
 * 005930/000660/454910 × 시장가/지정가 5조합 모두 99,500,000 동일). 다만 API가 PDNO를
 * 요구하므로 계좌 단위 조회는 005930·시장가 고정 규약을 쓴다. (max_buy_qty는 종목 종속이라
 * 여기서 쓰지 않는다.)
 *
 * **호출자는 인자 없이 부른다(§5.2 규약).** 실제 종목·지정가를 넘기면 호가단위 비적합가나
 * 거래정지 종목에서 KIS가 조회를 거부해, 값이 같은데도 조회만 실패하는 경로가 생긴다.
 *
 * 캐시하지 않는다 — 장중 체결·수동매매로 현금은 시시각각 바뀐다. 낡은 값으로 주문하면
 * 예수금 부족 거부가 난다.
 *
 * @returns { orderableCash, checkedAt }
 */
export async function getOrderableCash(
  { ticker = '005930', price = 0, market = true } = {},
  kis = kisConfig(),
  trading = tradingConfig(),
) {
  await acquire()
  const token = await getToken(kis)
  const trId = trading.isPaper ? 'VTTC8908R' : 'TTTC8908R'
  const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/trading/inquire-psbl-order`)
  const params = {
    CANO: trading.cano,
    ACNT_PRDT_CD: trading.acntPrdtCd,
    PDNO: String(ticker),
    ORD_DVSN: market ? '01' : '00',
    ORD_UNPR: market ? '0' : String(price),
    CMA_EVLU_AMT_ICLD_YN: 'N',
    OVRS_ICLD_YN: 'N',
  }
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)

  const res = await fetch(url, { headers: commonHeaders(kis, token, trId) })
  const text = await res.text()
  let j = {}
  try {
    j = text ? JSON.parse(text) : {}
  } catch {
    /* non-JSON */
  }
  if (!res.ok || j?.rt_cd !== '0') {
    throw new Error(`KIS 주문가능현금 조회 실패 (${res.status}): ${j?.msg1 ?? text.slice(0, 200)}`)
  }

  const o = (Array.isArray(j.output) ? j.output[0] : j.output) ?? {}
  const raw = o.ord_psbl_cash
  const cash = Number(raw)
  // num()을 쓰지 않는 이유: rate limit(EGW00201) 실패 응답에는 output 자체가 없다.
  // 0으로 대체하면 "주문가능현금 0원"으로 둔갑해 모든 매수가 조용히 막힌다. 반드시 예외로 올린다.
  // 공백 패딩('   ')도 Number()가 0으로 바꾸므로 trim 후 판단한다 — KIS는 숫자 필드를
  // 공백으로 채워 보내는 경우가 있고, 0으로 통과시키면 "조회 실패"가 "현금 부족"으로 오분류된다.
  if (raw === undefined || raw === null || String(raw).trim() === '' || !Number.isFinite(cash)) {
    throw new Error(
      `KIS 주문가능현금 필드(ord_psbl_cash) 없음/비정상 (값: ${JSON.stringify(raw)}) — 응답 키: ${Object.keys(o).join(',')}`,
    )
  }
  // 음수(미수 등)도 그대로 반환한다. 0으로 클램프하면 부족 상태가 가려진다.
  return { orderableCash: cash, checkedAt: new Date().toISOString() }
}

/**
 * 일별 주문/체결 조회. 미지정 시 오늘 하루.
 * @param filter { from, to, ticker, side, filled } — filled: 'all'|'filled'|'pending'
 */
export async function getExecutions(filter = {}, kis = kisConfig(), trading = tradingConfig()) {
  const today = new Date()
  const from = filter.from ?? yyyymmdd(today)
  const to = filter.to ?? yyyymmdd(today)
  const side = { buy: '02', sell: '01' }[filter.side] ?? '00'
  const filledDvsn = { filled: '01', pending: '02' }[filter.filled] ?? '00'

  await acquire()
  const token = await getToken(kis)
  const trId = trading.isPaper ? 'VTTC8001R' : 'TTTC8001R'
  const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/trading/inquire-daily-ccld`)
  const params = {
    CANO: trading.cano,
    ACNT_PRDT_CD: trading.acntPrdtCd,
    INQR_STRT_DT: from,
    INQR_END_DT: to,
    SLL_BUY_DVSN_CD: side,
    INQR_DVSN: '00',
    PDNO: filter.ticker ?? '',
    CCLD_DVSN: filledDvsn,
    ORD_GNO_BRNO: '',
    ODNO: '',
    INQR_DVSN_3: '00',
    INQR_DVSN_1: '',
    CTX_AREA_FK100: '',
    CTX_AREA_NK100: '',
  }
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)

  const res = await fetch(url, { headers: commonHeaders(kis, token, trId) })
  const text = await res.text()
  let j = {}
  try {
    j = text ? JSON.parse(text) : {}
  } catch {
    /* non-JSON */
  }
  if (!res.ok || j?.rt_cd !== '0') {
    throw new Error(`KIS 체결 조회 실패 (${res.status}): ${j?.msg1 ?? text.slice(0, 200)}`)
  }

  return (j.output1 ?? []).map((r) => ({
    orderDate: r.ord_dt,
    orderId: r.odno,
    orgOrderId: r.orgn_odno,
    ticker: r.pdno,
    name: r.prdt_name,
    side: r.sll_buy_dvsn_cd === '02' ? 'buy' : 'sell',
    ordType: r.ord_dvsn_name,
    orderQty: num(r.ord_qty),
    orderPrice: num(r.ord_unpr),
    filledQty: num(r.tot_ccld_qty),
    avgFillPrice: num(r.avg_prvs),
    filledAmount: num(r.tot_ccld_amt),
    orderTime: r.ord_tmd,
    canceled: r.cncl_yn === 'Y',
  }))
}
