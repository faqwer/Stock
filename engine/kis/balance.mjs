/**
 * KIS 국내주식 잔고·체결 조회 (docs/ARCHITECTURE.md §5.2)
 *
 * - 잔고(VTTC8434R/TTTC8434R): 보유 종목 + 계좌 요약(예수금 등)
 * - 체결(VTTC8001R/TTTC8001R): 방금 낸 주문의 체결 확인 — executor 멱등성의 핵심 (§6.2)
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
      cash: num(s.dnca_tot_amt),
      orderableCash: num(s.ord_psbl_cash),
      totalBuyAmount: num(s.pchs_amt_smtl_amt),
      totalMarketValue: num(s.evlu_amt_smtl_amt),
      totalPnl: num(s.evlu_pfls_smtl_amt),
      totalAssets: num(s.tot_evlu_amt),
    },
  }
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
