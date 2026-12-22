/**
 * KIS 국내주식 잔고·체결 조회 (docs/ARCHITECTURE.md §5.2)
 *
 * - 잔고(VTTC8434R/TTTC8434R): 보유 종목 + 계좌 요약(예수금 등)
 * - 체결(VTTC0081R/TTTC0081R · GK 신 TR — 구 8001R 은 이 모의 계좌에 상세 행 0): 방금 낸 주문의 체결 확인 — executor 멱등성의 핵심 (§6.2)
 * - 매수가능조회(VTTC8908R/TTTC8908R): 주문가능현금 — 매수 전 현금 게이트의 근거
 */

import { getToken, kisConfig, commonHeaders, noteTokenFailure } from './auth.mjs'
import { acquire } from './limiter.mjs'
import { tradingConfig } from './order.mjs'
import { httpTimeoutMs, timeoutMessage } from '../httpTimeout.mjs'

/**
 * 잔고·체결 조회 1회 타임아웃 (E-5 · 2026-08-25).
 *
 * ★ **셋 다 GET 이라 멱등성 논거가 적용되지 않는다** — 주문(`order.mjs`)의 타임아웃은
 *   "보냈는데 응답을 못 받은" 상태를 만들어 중복 주문과 얽히지만, 여기는 조회다.
 *
 * ★ **둘이 tick 안이다.** `getExecutions` 는 `resolvePendingOrders` 가 pending 이 있을 때마다,
 *   `getOrderableCash` 는 진입 경로에서 불린다. 여기가 매달리면 `getPrice` 에 타임아웃을
 *   넣어 둔 것이 무의미해진다 — 데몬 메인 루프가 그대로 정지하고 손절 감시·로컬 하트비트·
 *   원격 STOP 이 함께 멎는다. 자세한 사정은 `engine/httpTimeout.mjs` 주석.
 *
 * **8초인 이유:** 목록 응답이라 현재가(5초)보다 크고, 매 틱 부르는 값이 아니다.
 */
const DEFAULT_BALANCE_TIMEOUT_MS = 8_000

function num(v) {
  if (v === null || v === undefined || v === '') return 0
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

function numOrNull(v) {
  if (v === null || v === undefined || String(v).trim() === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function yyyymmdd(d) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}${m}${day}`
}

/**
 * 잔고 연속조회 페이지 상한.
 *
 * 한 번의 호출로 오는 보유 종목은 실전 50건·모의 20건까지다(KIS 공식 예제 명시). 그 이상은
 * 연속조회로만 받을 수 있는데, **잘린 목록을 그대로 돌려주면 안 된다** — 기동 잔고 대조가
 * 다음 페이지의 종목을 "파일에만 있는 유령 포지션"으로 오분류한다. 상한을 넘으면 조용히
 * 자르지 말고 throw해서 "모른다"로 처리한다(호출부가 대조 실패로 알린다).
 */
const MAX_BALANCE_PAGES = 5

function toPosition(r) {
  return {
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
  }
}

/**
 * 계좌 잔고 조회. { positions: [...], summary: {...} }
 *
 * 연속조회 규약(2026-08-04 KIS 공식 예제 `examples_llm/domestic_stock/inquire_balance` 기준):
 * 요청 헤더 `tr_cont`는 최초 공백·이후 `'N'`, 응답 헤더 `tr_cont`가 `'F'`/`'M'`이면 다음
 * 페이지가 있고 다음 요청의 `CTX_AREA_FK100/NK100`을 **응답 본문의 동명 필드**로 채운다.
 * 그 외 값(`'D'`/`'E'`/공백/미상)은 마지막 페이지로 본다 — 모르는 값에 루프를 계속 도는 것보다
 * 단일 페이지 계정의 기존 동작을 보존하는 쪽이 안전하다.
 */
export async function getBalance(kis = kisConfig(), trading = tradingConfig()) {
  const trId = trading.isPaper ? 'VTTC8434R' : 'TTTC8434R'
  const positions = []
  let summary = null
  let ctxFk = ''
  let ctxNk = ''
  let trCont = ''

  for (let page = 1; page <= MAX_BALANCE_PAGES; page++) {
    // limiter는 페이지마다 지난다. 루프 밖에 한 번만 두면 연속조회분이 한도를 우회해
    // EGW00201을 부르고, 그 실패가 같은 틱의 시세 조회(손절 감시)까지 끌고 내려간다.
    const token = await getToken(kis)
    await acquire()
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
      CTX_AREA_FK100: ctxFk,
      CTX_AREA_NK100: ctxNk,
    }
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)

    const timeoutMs = httpTimeoutMs('KIS_BALANCE_TIMEOUT_MS', DEFAULT_BALANCE_TIMEOUT_MS)
    let res
    try {
      res = await fetch(url, {
        headers: { ...commonHeaders(kis, token, trId), tr_cont: trCont },
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (e) {
      throw new Error(`KIS 잔고 조회 실패: ${timeoutMessage(e, timeoutMs)}`)
    }
    const text = await res.text()
    let j = {}
    try {
      j = text ? JSON.parse(text) : {}
    } catch {
      /* non-JSON */
    }
    if (!res.ok || j?.rt_cd !== '0') {
      const err = new Error(`KIS 잔고 조회 실패 (${res.status}, ${page}페이지): ${j?.msg1 ?? text.slice(0, 200)}`)
      if (noteTokenFailure(kis, token, j)) err.transient = true
      throw err
    }

    // ★ **`output1` 이 배열이 아니면(부재·null·객체) 던진다** (AU-3 리뷰). `?? []` 로 접으면 "모름" 이
    //   "보유 0건" 이 되어, 동기화가 로컬 포지션을 "다른 PC 에서 청산됨" 으로 지운다. 진짜 무보유는 KIS 가
    //   **빈 배열**로 준다 — 그 구분이 핵심이라 `[]` 은 그대로 통과한다. 호출자(데몬 기동 대조·sync)는
    //   둘 다 이 예외를 "대조 실패" 경로로 받는다(데몬은 경보만 · 기동·감시 계속).
    if (!Array.isArray(j.output1)) {
      throw new Error(`KIS 잔고 응답에 output1 배열이 없다 (${page}페이지 · ${JSON.stringify(j.output1)?.slice(0, 60)}) — 보유를 모른다`)
    }
    for (const r of j.output1) {
      // 수량이 숫자로 읽히지 않는 행을 0 으로 접으면 그 보유가 목록에서 사라진다(위와 같은 결과). 모른다로 던진다.
      if (!Number.isFinite(Number(r?.hldg_qty)) || r?.hldg_qty === '' || r?.hldg_qty == null) {
        throw new Error(`KIS 잔고 행 수량 판독 불가 (${r?.pdno ?? '종목코드 없음'} · hldg_qty=${JSON.stringify(r?.hldg_qty)})`)
      }
      const p = toPosition(r)
      if (p.qty > 0) positions.push(p)
    }
    // summary(output2)는 계좌 요약이라 페이지마다 같은 값이 온다. 마지막 것을 쓴다.
    summary = (j.output2 ?? [])[0] ?? {}

    const next = String(res.headers.get('tr_cont') ?? '').trim().toUpperCase()
    if (next !== 'F' && next !== 'M') {
      const s = summary
      return {
        positions,
        summary: {
          // 주문가능현금은 여기에 두지 않는다. inquire-balance의 ord_psbl_cash는 계좌 상태에 따라
          // 비어 오는 경우가 있어 num()이 조용히 0으로 만든다 → getOrderableCash()를 쓸 것.
          // ★ 예수금·총평가는 결측·비수치면 null 로 둔다(L0 C2-4) — num() 의 0 은 계좌 보고에 "0원" 이라는
          //   거짓 사실을 그린다. 유일한 소비자는 bootAccountReport(보고 전용)이고 null 을 "확인 불가" 로 그린다.
          cash: numOrNull(s.dnca_tot_amt),
          totalBuyAmount: num(s.pchs_amt_smtl_amt),
          totalMarketValue: num(s.evlu_amt_smtl_amt),
          totalPnl: num(s.evlu_pfls_smtl_amt),
          totalAssets: numOrNull(s.tot_evlu_amt),
        },
      }
    }

    // 패딩(공백)까지 그대로 되돌려준다 — 공식 예제가 응답값을 가공 없이 다음 요청에 넘긴다.
    ctxFk = j.ctx_area_fk100 ?? ''
    ctxNk = j.ctx_area_nk100 ?? ''
    trCont = 'N'
  }

  throw new Error(
    `KIS 잔고 연속조회가 ${MAX_BALANCE_PAGES}페이지에서 끝나지 않음 — 보유 목록이 잘려 잔고 대조를 신뢰할 수 없다`,
  )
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
  const token = await getToken(kis)
  await acquire()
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

  const timeoutMs = httpTimeoutMs('KIS_BALANCE_TIMEOUT_MS', DEFAULT_BALANCE_TIMEOUT_MS)
  let res
  try {
    res = await fetch(url, {
      headers: commonHeaders(kis, token, trId),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (e) {
    // `transient` — 2단계(`build-plan`·`apply-plan`)의 1회 재시도 판정 표식(후보 `BS`).
    // 데몬은 읽지 않는다(다음 tick·`BM` 지연 재시도가 데몬의 재시도다). 메시지는 바꾸지 않는다.
    const err = new Error(`KIS 주문가능현금 조회 실패: ${timeoutMessage(e, timeoutMs)}`)
    err.transient = true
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
    const err = new Error(`KIS 주문가능현금 조회 실패 (${res.status}): ${j?.msg1 ?? text.slice(0, 200)}`)
    // 5xx 만 일시로 본다 — 2xx/4xx 의 rt_cd 거부(계좌·권한·파라미터)는 다시 물어도 같다(`BS` §4.1).
    // 토큰 무효(GJ)는 상태와 무관하게 일시 — 캐시를 폐기했으니 재시도가 새 토큰으로 성공한다.
    if (noteTokenFailure(kis, token, j) || res.status >= 500) err.transient = true
    throw err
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
 * 일별 주문/체결 조회(inquire-daily-ccld) 원 요청. 상세(`getExecutions`)와 요약(`getExecutionSummary`)이
 * **같은 TR** 이라 요청·limiter·타임아웃을 한 곳에 둔다. `{ j: 응답 JSON, next: 응답 헤더 tr_cont }` 를 돌려준다.
 *
 * `ctx` 는 연속조회 1페이지 분(후보 BQ) — 기본값이 최초 요청이다. limiter 는 **호출(=페이지)마다** 여기서
 * 지난다 — 루프 쪽에서 한 번만 잡으면 연속조회분이 한도를 우회해 EGW00201 이 같은 tick 의 손절 시세를 밀어낸다.
 */
async function inquireDailyCcld({ from, to, side, ticker, filledDvsn }, kis, trading, ctx = { fk: '', nk: '', trCont: '' }) {
  const token = await getToken(kis)
  await acquire()
  // GK — 신 TR(3개월 이내). ⛔ EXCG_ID_DVSN_CD 를 넣지 마라: 상세 행 실측(T0-a)은 그 파라미터 없이 얻었다(Q3).
  // ⛔ 구 TR 폴백 금지 — 그 TR 은 이 계좌에 행을 주지 않아 얻는 게 없고 실패는 기존 경로(재시도·BO)가 받는다.
  const trId = trading.isPaper ? 'VTTC0081R' : 'TTTC0081R'
  const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/trading/inquire-daily-ccld`)
  const params = {
    CANO: trading.cano,
    ACNT_PRDT_CD: trading.acntPrdtCd,
    INQR_STRT_DT: from,
    INQR_END_DT: to,
    SLL_BUY_DVSN_CD: side,
    INQR_DVSN: '00',
    PDNO: ticker ?? '',
    CCLD_DVSN: filledDvsn,
    ORD_GNO_BRNO: '',
    ODNO: '',
    INQR_DVSN_3: '00',
    INQR_DVSN_1: '',
    CTX_AREA_FK100: ctx.fk,
    CTX_AREA_NK100: ctx.nk,
  }
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)

  const timeoutMs = httpTimeoutMs('KIS_BALANCE_TIMEOUT_MS', DEFAULT_BALANCE_TIMEOUT_MS)
  let res
  try {
    res = await fetch(url, {
      headers: { ...commonHeaders(kis, token, trId), tr_cont: ctx.trCont },
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (e) {
    throw new Error(`KIS 체결 조회 실패: ${timeoutMessage(e, timeoutMs)}`)
  }
  const text = await res.text()
  let j = {}
  try {
    j = text ? JSON.parse(text) : {}
  } catch {
    /* non-JSON */
  }
  if (!res.ok || j?.rt_cd !== '0') {
    const err = new Error(`KIS 체결 조회 실패 (${res.status}): ${j?.msg1 ?? text.slice(0, 200)}`)
    if (noteTokenFailure(kis, token, j)) err.transient = true
    throw err
  }
  return { j, next: String(res.headers.get('tr_cont') ?? '').trim().toUpperCase() }
}

/**
 * 체결 조회 연속조회 페이지 상한 (후보 BQ · 2026-10-09 사용자 Q1 승인).
 *
 * 1회 응답은 모의 15건·실전 100건(KIS 공식 예제 `inquire_daily_ccld` 명시) → 5페이지 = 모의 75행.
 * 데몬 자체 주문만으로는 닿지 않는다(닿으면 HTS 수동 주문이 섞인 날). `MAX_BALANCE_PAGES` 와 같은 값이다.
 *
 * ★ **잔고와 반대로 상한 초과에 throw 하지 않는다.** 상한 초과는 그날 내내 지속되는 상태라, 던지면
 *   `resolvePendingOrders` 가 매 tick 실패해 미확정 매도의 180초 가드 해제가 영영 안 돈다(= 그 종목 손절
 *   감시 하루 종일 꺼짐). 잘린 목록이 거짓 확정을 만드는 경로는 "취소 행만 보이고 원주문 행 미수집" 하나뿐이라
 *   그 행(고아 취소 행)만 빼고 부분 반환한다 — 원주문 행이 없으면 executor 가 BO 대체 확정(요약·잔고)으로 간다.
 */
export const MAX_CCLD_PAGES = 5

/**
 * 일별 주문/체결 조회. 미지정 시 오늘 하루.
 * @param filter { from, to, ticker, side, filled } — filled: 'all'|'filled'|'pending'
 */
export async function getExecutions(filter = {}, kis = kisConfig(), trading = tradingConfig()) {
  const today = new Date()
  const q = {
    from: filter.from ?? yyyymmdd(today),
    to: filter.to ?? yyyymmdd(today),
    side: { buy: '02', sell: '01' }[filter.side] ?? '00',
    ticker: filter.ticker,
    filledDvsn: { filled: '01', pending: '02' }[filter.filled] ?? '00',
  }
  const rows = []
  let ctx = { fk: '', nk: '', trCont: '' }
  for (let page = 1; page <= MAX_CCLD_PAGES; page++) {
    // 페이지 도중 실패(네트워크·타임아웃·rt_cd≠0)는 그대로 던진다 — 부분 반환하지 않는다(호출부가 다음 tick 재시도).
    const { j, next } = await inquireDailyCcld(q, kis, trading, ctx)
    // 2페이지 이상에서 output1 이 배열이 아니면 던진다. "행 없음" 으로 접으면 앞 페이지의 취소 행만 남고
    // 원주문 행이 빠져, 상한 안에서도 부분체결 주문이 체결 0 으로 거짓 확정된다(BQ §1 ②).
    if (page > 1 && !Array.isArray(j.output1)) {
      throw new Error(`KIS 체결 조회 ${page}페이지에 output1 배열이 없다 (${JSON.stringify(j.output1)?.slice(0, 60)})`)
    }
    rows.push(...(j.output1 ?? []).map(toExecution))
    if (next !== 'F' && next !== 'M') return rows
    // 공백 패딩까지 그대로 되돌려준다(공식 예제가 응답값을 가공 없이 다음 요청에 넘긴다) — ⛔ trim 금지.
    ctx = { fk: j.ctx_area_fk100 ?? '', nk: j.ctx_area_nk100 ?? '', trCont: 'N' }
  }

  // 상한 도달 — 오래된 행이 빠졌다. 원주문 행 없이 남은 취소 행만 뺀다(그 주문은 hasRow false → 대체 확정).
  // ⛔ 상한 미도달 목록에는 적용하지 마라 — 전 페이지 목록의 고아 취소 행은 BU 수렴 경로일 수 있다.
  const ids = new Set(rows.map((e) => e.orderId))
  const kept = rows.filter((e) => !(e.canceled && e.orgOrderId && !ids.has(e.orgOrderId)))
  kept.truncated = true
  kept.droppedOrphanCancels = rows.length - kept.length
  return kept
}

function toExecution(r) {
  return {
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
  }
}

/**
 * 체결 요약 판독 (후보 BO R1). 순수 함수 — 응답 JSON → `{ ordQty, ccldQty, ccldAmt }`.
 *
 * ⛔ **`num()` 을 쓰지 마라.** 빈 `tot_ord_qty` 가 0 으로 세탁되면 `NOT_ACCEPTED`(주문 0 · 체결 0)로
 *    판정되어 **체결된 매수 포지션이 제거된다**(= 실보유 무감시). 판독 불가는 전부 throw(= 모른다).
 * `msg_cd 70070000` + 숫자 `output2` 는 정상이다(T0 실측 2026-09-30 · `output1` 0건이어도 온다).
 */
export function parseCcldSummary(j) {
  if (j?.rt_cd !== '0') throw new Error(`KIS 체결 요약 rt_cd=${JSON.stringify(j?.rt_cd)} — 판독 불가`)
  const o = Array.isArray(j.output2) ? j.output2[0] : j.output2
  if (!o || typeof o !== 'object' || Array.isArray(o)) {
    throw new Error(`KIS 체결 요약에 output2 가 없다 (${JSON.stringify(j.output2)?.slice(0, 60)})`)
  }
  const field = (k) => {
    const raw = o[k]
    if ((typeof raw !== 'string' && typeof raw !== 'number') || String(raw).trim() === '') {
      throw new Error(`KIS 체결 요약 ${k} 판독 불가 (${JSON.stringify(raw)})`)
    }
    const v = Number(String(raw).trim())
    if (!Number.isFinite(v) || v < 0) throw new Error(`KIS 체결 요약 ${k} 비정상 (${JSON.stringify(raw)})`)
    return v
  }
  return { ordQty: field('tot_ord_qty'), ccldQty: field('tot_ccld_qty'), ccldAmt: field('tot_ccld_amt') }
}

/**
 * 종목·방향·주문일 체결 요약 (후보 BO 단계 1). 상세 행(`output1`)이 비어도 `output2` 합계는 온다
 * (2026-09-30 실측 · `PDNO`·`SLL_BUY_DVSN_CD` 필터가 `output2` 에 먹는다).
 * @param date 'YYYYMMDD' (KST 주문일)
 */
export async function getExecutionSummary({ ticker, side, date }, kis = kisConfig(), trading = tradingConfig()) {
  if (!/^\d{8}$/.test(String(date))) throw new Error(`체결 요약 조회 날짜 비정상: ${JSON.stringify(date)}`)
  const dvsn = { buy: '02', sell: '01' }[side]
  if (!dvsn) throw new Error(`체결 요약 조회 방향 비정상: ${JSON.stringify(side)}`)
  // 첫 페이지 1회만 — 요약(output2)은 페이징하지 않는다(BQ D3 · output2 가 전 페이지 합계인지 미측정).
  const { j } = await inquireDailyCcld({ from: date, to: date, side: dvsn, ticker: String(ticker), filledDvsn: '00' }, kis, trading)
  return parseCcldSummary(j)
}
