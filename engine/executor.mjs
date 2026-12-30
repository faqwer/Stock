/**
 * 시그널→주문 실행 + 멱등성 (docs/ARCHITECTURE.md §6.2)
 *
 * 같은 조건이 연속 틱에서 계속 참이므로, 주문 전송 후 반드시 pendingOrder를
 * positions.json에 기록해 다음 틱의 판정을 건너뛰게 한다.
 * **이 멱등성 처리가 빠지면 손절 한 번에 주문이 수십 건 나간다.**
 *
 * 흐름:
 *   1) daemon: risk.evaluateHolding(position, price)로 시그널 도출
 *   2) daemon: hasPendingOrder(position) 이면 스킵
 *   3) executor.executeSignal(signal) → KIS 주문 전송 + trades.jsonl append + pending 반환
 *   4) daemon: attachPending(positions, ticker, pending)로 상태 저장
 *   5) 다음 틱들: pending이 남아 있으므로 risk 판정 스킵
 *   6) daemon 별도 루프: resolvePendingOrders(positions) → KIS 체결 조회 → 체결 수량을 qty에 반영
 */

import { buy, sell } from './kis/order.mjs'
import { getBalance, getExecutions, getExecutionSummary, getOrderableCash, MAX_CCLD_PAGES } from './kis/balance.mjs'
import { isNightExit, isOvernight, nightSettleDue, pendingClockMs } from './nightClose.mjs'
import { CASH_RESERVE_RATIO, MARKET_SLIPPAGE_RATIO, REASON } from './risk.mjs'
import { appendJSONL, readJSONLTolerant, statePath } from './state.mjs'

/**
 * 미확정 pending 상한 (WORK-2026-08-25-order-timeout §③-4).
 *
 * 초 단위. env `ORDER_UNCONFIRMED_MAX_SEC` 로 60~900 범위에서 조정.
 * 기본 180초는 KIS 체결 조회 반영 지연 실측 없이 추정한 값 — 조회 30초 주기에서 6회 시도.
 *
 * 상한 도달 시:
 *  - **매수**: 포지션 제거 + 알림. "접수됐을 가능성" 을 사용자에게 알린다.
 *  - **매도**: `pendingOrder` 만 제거하고 포지션은 남긴다. 손절 감시가 부활한다.
 *    (매도 pending 이 방치돼 손절이 완전히 꺼지는 것이 최악의 실패 — 미확정 방치보다 안전.)
 */
const DEFAULT_UNCONFIRMED_MAX_SEC = 180

function unconfirmedMaxSec() {
  const raw = process.env.ORDER_UNCONFIRMED_MAX_SEC
  if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_UNCONFIRMED_MAX_SEC
  const v = Number(raw)
  return Number.isFinite(v) && v >= 60 && v <= 900 ? v : DEFAULT_UNCONFIRMED_MAX_SEC
}

export function hasPendingOrder(position) {
  return !!position?.pendingOrder
}

const skip = (reason, detail) => ({ skipped: true, reason, detail, pending: null, trade: null })

/**
 * 매수 차단 사유 판정 (E-6 §5.1). 순수 함수 — I/O 없음.
 *
 * ⚠️ **음수 검사가 `needed` 비교보다 앞이다.** 음수는 언제나 `needed` 미만이라 순서를
 *    뒤집으면 `MARGIN_DEBT` 에 **영원히 도달하지 않는다** — 미수 상태가 종목별
 *    "현금 부족" 으로 묻히던 것이 이 결함의 정체였다.
 */
export function classifyCashBlock(orderableCash, needed) {
  if (orderableCash < 0) return 'MARGIN_DEBT'
  if (orderableCash < needed) return 'INSUFFICIENT_CASH'
  return null
}

/**
 * 매도 수량 상한 게이트 (E-6 §6.1). 순수 함수 — 전송할 수량 또는 `null`(차단).
 *
 * **모르면 통과한다.** `heldQty` 가 null·undefined·비정수·음수·NaN 이면 요청 수량 그대로다.
 * ⛔ 손상값을 `Number(v) || 0` 으로 세탁하지 마라 — 0 은 차단이라 **손절이 전멸한다.**
 * 하향(전량 거부가 아니라)인 이유: 전량 거부는 팔 수 있었던 수량까지 못 팔게 한다(§6.2).
 */
export function sellQtyGate(requestedQty, heldQty) {
  if (!Number.isInteger(heldQty) || heldQty < 0) return requestedQty
  if (heldQty === 0) return null
  return heldQty < requestedQty ? heldQty : requestedQty
}

/**
 * 매수 전용 현금 게이트. 통과면 null, 막으면 skipped 응답.
 * 수량은 절대 조정하지 않는다 — 허용/거부만 한다(계획 수량을 몰래 줄이면 손익 계산이 어긋난다).
 * **매도는 이 함수를 거치지 않는다.** 손절·익절이 현금 조회 실패로 멈추면 안 된다.
 */
async function cashGate(signal) {
  const unit = signal.price ?? signal.refPrice * (1 + MARKET_SLIPPAGE_RATIO)
  const needed = Math.ceil(signal.qty * unit * (1 + CASH_RESERVE_RATIO))
  if (!Number.isFinite(needed) || needed <= 0) {
    // 계획·시그널 결함이지 API 장애가 아니다. CASH_CHECK_FAILED와 섞으면 멀쩡한 API에서도
    // 조회 실패 스트릭이 차올라 신규 진입이 동결된다(추정치로 메우지는 않는다).
    return skip(
      'INVALID_ORDER_AMOUNT',
      `주문금액 산출 불가 — qty=${signal.qty}, price=${signal.price}, refPrice=${signal.refPrice}`,
    )
  }

  let orderableCash
  try {
    // 인자 없이 = 계좌 단위 규약(§5.2). 종목·지정가를 넘기면 값은 같은데 조회만 실패할 수 있다.
    ;({ orderableCash } = await getOrderableCash())
  } catch (e) {
    return skip('CASH_CHECK_FAILED', e instanceof Error ? e.message : String(e))
  }
  // 판정은 classifyCashBlock 한 곳이다 — 리터럴 비교를 여기 남기면 한쪽만 고치는 날이 온다.
  const blocked = classifyCashBlock(orderableCash, needed)
  if (blocked) return skip(blocked, { needed, orderableCash })
  return null
}

/**
 * `executeSignal` 전용 감사 기록 (후보 GV R2). 이 시점의 주문은 KIS 가 받았거나 받았을 수 있다 — 기록 실패로 던지면
 * pending 이 사라져 같은 종목을 두 번 사거나 보유가 손절 감시 밖에 남는다. 못 쓴 줄 전체를 stderr 에 남기고 계속한다.
 * ⛔ 다른 곳에서 쓰지 마라 — `appendJSONL` 은 던지는 것이 맞는 호출부가 더 많다.
 */
function appendOrderRow(row) {
  try {
    appendJSONL(statePath('trades.jsonl'), row)
  } catch (e) {
    process.stderr.write(`[executor] 🚨 trades.jsonl 기록 실패 (${e?.code ?? e?.message}) — 못 쓴 줄: ${JSON.stringify(row)}\n`)
  }
}

/**
 * 시그널 1건을 실행. 주문 성공 시 trades.jsonl에 append하고 pending 정보를 반환.
 * dryRun=true면 실제 주문 없이 로그만.
 * @returns { pending, trade, clampedFrom } 또는 막힌 경우 { skipped, reason, detail, pending: null, trade: null }
 *          — pending을 positions.json에 부착해야 다음 틱 중복 방지
 *          — `clampedFrom` 은 매도 수량이 하향된 경우의 **원래 수량**(없으면 undefined)
 *          — 접수 불명이면 `timedOut: true` + `detail`(오류 메시지 · 로그 전용)이 붙고 pending 은 `unconfirmed` 다
 *
 * `heldQty` 는 daemon 이 기동 잔고로 만든 원장의 값이다(E-6 §4.2). **기본값 `null`(=미지)은
 * 필수다** — ⛔ `0` 으로 바꾸면 인자를 빠뜨린 호출부 하나가 **그날 매도를 전멸시킨다.**
 * ⚠️ 드라이런은 원장이 언제나 `null` 이라 이 게이트가 통과만 한다 — **검증 주체는
 *    드라이런이 아니라 scripts/test-gate.mjs 의 주입 케이스다**(§6.5).
 */
export async function executeSignal(signal, { dryRun = false, heldQty = null, baseQty = null } = {}) {
  // 주문 전 브로커 보유(후보 BO §3.1 단계 2 의 기준점). daemon 이 원장에서 KIS 0회로 만든다.
  // 정수가 아니면 null(=잔고 증분 확정 불가 · 단계 1 만 탄다) — 추측값을 싣지 않는다.
  const base = Number.isInteger(baseQty) ? baseQty : null
  // dry-run에서도 검사한다 — 게이트 자체가 검증 대상이다.
  if (signal.side === 'buy') {
    const blocked = await cashGate(signal)
    if (blocked) return blocked // 주문도 보내지 않고 trades.jsonl에도 남기지 않는다
  }

  // 아래 모든 소비처(KIS args · trade · pending)가 이 값을 쓴다. pending 이 원래 수량으로
  // 남으면 applyPendingFill 의 `ordered` 가 틀려 전량 체결이 부분체결로 오판정되고,
  // pending 이 영구화되면 그 종목 손절이 미확정 상한(180초)까지 멈춘다.
  let qty = signal.qty
  let clampedFrom
  if (signal.side === 'sell') {
    const allowed = sellQtyGate(signal.qty, heldQty)
    if (allowed === null) return skip('NO_SELLABLE_QTY', { requested: signal.qty, heldQty })
    if (allowed < signal.qty) {
      clampedFrom = signal.qty
      qty = allowed
    }
  }

  const args = {
    ticker: signal.ticker,
    qty,
    price: signal.market ? undefined : signal.price,
    market: !!signal.market,
  }

  let orderResult
  if (dryRun) {
    orderResult = {
      side: signal.side,
      ticker: signal.ticker,
      qty,
      price: signal.market ? null : signal.price,
      market: !!signal.market,
      orderId: `DRYRUN-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      orgNo: 'DRYRUN',
      orderTime: null,
      trId: 'DRYRUN',
      submittedAt: new Date().toISOString(),
    }
  } else {
    try {
      if (signal.side === 'buy') orderResult = await buy(args)
      else if (signal.side === 'sell') orderResult = await sell(args)
      else throw new Error(`알 수 없는 side: ${signal.side}`)
    } catch (e) {
      // 접수 불명 — "보냈는데 KIS 가 받았는지 모른다"(판정은 order.mjs · GV R1). 재시도하면 중복 주문 위험(§6.2).
      // 미확정 pending 을 만들어 반환하고, 다음 resolve 사이클이 KIS 체결 조회로 매칭한다.
      // 매칭 성공하면 정상 확정, 상한(180초) 안에 매칭 못 하면 매수는 포지션 제거·매도는
      // pendingOrder 제거로 승격한다(§③-4).
      if (e?.name === 'OrderTimeout') {
        const nowIso = new Date().toISOString()
        const pending = {
          orderId: null,
          orgNo: null,
          side: signal.side,
          qty,
          price: signal.market ? null : signal.price,
          market: !!signal.market,
          reason: signal.reason,
          submittedAt: nowIso,
          attempts: 1,
          status: 'unconfirmed',
          unconfirmedSince: nowIso,
          unconfirmedReason: 'timeout',
          baseQty: base,
        }
        // 감사 로그. orderId 없이도 "이 시각에 접수 불명이 있었다" 는 사실을 남긴다(이벤트 이름은 옛 그대로).
        appendOrderRow({
          ts: nowIso,
          ticker: signal.ticker,
          side: signal.side,
          qty,
          price: signal.market ? null : signal.price,
          market: !!signal.market,
          reason: signal.reason,
          strategyTag: signal.strategyTag ?? null,
          strategyKey: signal.strategyKey ?? null,
          name: signal.name ?? null,
          orderId: null,
          orgNo: null,
          dryRun,
          notified: false,
          event: 'ORDER_TIMEOUT',
        })
        return { pending, trade: null, orderResult: null, timedOut: true, detail: e.message, clampedFrom }
      }
      throw e
    }
  }

  const trade = {
    ts: new Date().toISOString(),
    ticker: signal.ticker,
    side: signal.side,
    qty,
    price: signal.market ? null : signal.price,
    market: !!signal.market,
    reason: signal.reason,
    strategyTag: signal.strategyTag ?? null,
    // 후보 CY — 미러가 orders.strategy_key·name 으로 싣는다(표시 전용 · 판정 무관).
    strategyKey: signal.strategyKey ?? null,
    name: signal.name ?? null,
    orderId: orderResult.orderId,
    orgNo: orderResult.orgNo,
    dryRun,
    notified: false,
  }
  appendOrderRow(trade)

  const pending = {
    orderId: orderResult.orderId,
    orgNo: orderResult.orgNo,
    side: signal.side,
    qty,
    price: signal.market ? null : signal.price,
    market: !!signal.market,
    reason: signal.reason,
    submittedAt: orderResult.submittedAt,
    attempts: 1,
    baseQty: base,
  }

  return { pending, trade, orderResult, clampedFrom }
}

export function attachPending(positions, ticker, pending) {
  return positions.map((p) => (p.ticker === ticker ? { ...p, pendingOrder: pending } : p))
}

/**
 * pending 주문의 체결 결과를 포지션에 반영한다. KIS 호출·파일 IO 없는 순수 함수.
 *
 * 체결이 qty에 반영되지 않으면 포지션이 "유령"으로 남아, 이미 판 수량으로 재매도가 나가거나
 * 청산 완료를 주문 전송 사실로 대신 판정하게 된다. 그 우회가 감시 구멍을 만들었다.
 *
 * 2차 매수 pending 부착 계약(후보 BL 규칙 1 · **DN-3 C-2 월간 보유 추가 매수가 이 경로를 연다** — `buyFillMessage` 의 0주
 * 문구는 `prevQty` 로 기보유 기준이 됐다 · 미확정 미접수는 REVERTED): 기보유 포지션에 매수 pending 을 붙이는
 * 경로는 `qty` 에 주문 수량을 **더하고**(qty = 기보유 + ordered) `avgPrice` 를 **건드리지 않는다**(기보유 평단
 * 유지). 깨지면 아래 가중평균의 기보유 수량·평단이 둘 다 틀린다 — 그 경로를 여는 스펙이 이 계약과 게이트를 승계한다.
 *
 * @param position pendingOrder를 가진 포지션 1건
 * @param fill { filledQty, avgFillPrice, canceled } — KIS 체결 조회의 **누적** 값
 * @returns { position, closed, appliedQty } — position === null 이면 보유 0(호출부가 배열에서 제거)
 */
export function applyPendingFill(position, fill) {
  const ordered = position.pendingOrder.qty
  // 주문 수량을 넘는 체결량은 신뢰하지 않는다 — qty가 음수가 되는 것을 막는 외부 데이터 방어.
  const filled = Math.max(0, Math.min(Number(fill?.filledQty) || 0, ordered))
  const closed = filled >= ordered || fill?.canceled === true

  // 부분체결 중간 상태는 반영하지 않는다. pending 가드가 이미 감시를 막고 있어 이득이 없다.
  if (!closed) return { position, closed: false, appliedQty: 0, realizedPnl: 0 }

  const { pendingOrder, ...rest } = position
  const isBuy = pendingOrder.side === 'buy'
  const avgFill = Number(fill?.avgFillPrice)

  // 실현손익은 **여기서** 계산한다. 나중에 구하려면 취득 평단이 이미 사라져 있다.
  // 체결가를 모를 때 0을 넣으면 손실이 없었던 것처럼 집계되므로 null(집계 제외)로 구분한다.
  const realizedPnl = isBuy
    ? 0
    : avgFill > 0 && Number.isFinite(avgFill)
      ? (avgFill - position.avgPrice) * filled
      : null

  // 매도는 보유에서 뺀다. 매수는 주문 수량만큼 낙관적으로 기록해 둔 것을 실제 체결량으로 되돌린다
  // — 기보유분(분할 2차 매수)이 있으면 그건 건드리지 않는다.
  const prevQty = Math.max(0, position.qty - ordered)
  const qty = isBuy ? prevQty + filled : Math.max(0, position.qty - filled)
  if (qty === 0) return { position: null, closed: true, appliedQty: filled, realizedPnl }

  // 매수 평단 (후보 BL). 기보유 0 은 옛 식 그대로 — 가중평균 식에 합치면 (0·old + f·a)/f 가 부동소수 오차로
  // a 와 비트 단위로 달라진다. 기보유 > 0 이면 KIS `pchs_avg_pric`(총매입/보유)과 같은 정의로 가중평균한다.
  // 0체결 취소·체결가 불명·기존 평단 손상이면 평단 불변 — 주문가·잔고 평단으로 메우거나 손상을 덮어 고치지 않는다
  // (어긋남은 AU-3 동기화가 충돌로 드러낸다). 반올림 안 함(avgFill = A/Q 도 반올림하지 않는다 · 같은 규약).
  const oldAvg = position.avgPrice
  const fillOk = avgFill > 0 && Number.isFinite(avgFill)
  const buyAvg = !isBuy
    ? null
    : prevQty === 0
      ? (avgFill > 0 ? avgFill : null)
      : filled > 0 && fillOk && Number.isFinite(oldAvg) && oldAvg > 0
        ? (prevQty * oldAvg + filled * avgFill) / qty
        : null

  return {
    // stopLoss·takeProfit·trailingStop·entryDate는 전부 가격 기준선이라 수량과 무관하다 — 유지한다.
    // 매도는 평단을 바꾸지 않는다.
    position: {
      ...rest,
      qty,
      ...(buyAvg !== null ? { avgPrice: buyAvg } : {}),
    },
    closed: true,
    appliedQty: filled,
    realizedPnl,
  }
}

// ---------- 상세 행 없는 체결 확정 (후보 BO · docs/archive/WORK-2026-09-30-bo-fill-confirm-fallback.md) ----------
//
// `output1` 에 주문번호 행이 없어도(2026-09-30 실측 · 체결 20분 뒤에도 0건) KIS 값 두 원천 — 체결 요약
// `output2` · 잔고 증분 — 으로 체결을 확정한다. 둘 다 못 하면 **가드를 유지한 채 격리**한다.
// ⛔ **시간 경과로 pendingOrder 를 지우지 마라**(1회차 R5 · 사용자가 되돌렸다) — 주문수량이 든 채 가드가
//    풀리면 확인되지 않은 수량이 포지션으로 남는다(유령 → 없는 평가손이 일일 손실 한도를 트립시킨다).

/** 첫 점검까지 · 3회차까지 간격 · 그 뒤 간격 · pending 당 총 점검 상한 (§3.5 · R4). */
const FALLBACK_FIRST_MS = 60_000
const FALLBACK_FAST_MS = 60_000
const FALLBACK_SLOW_MS = 300_000
const FALLBACK_FAST_COUNT = 3
export const FALLBACK_MAX_CHECKS = 12
/** 격리 알림 시점(주문 경과) — R6. */
const ISOLATE_ALERT_MS = 180_000

/**
 * "취소할 잔량 없음"(ⓐ) 인식 (R8). 전량 체결된 지정가를 90초 취소 경로가 부르면 이 응답이 온다.
 * ponytail: live `msg_cd` 는 미측정이라 집합이 비어 있다 — 첫 관측 시 채운다(별도 커밋 · §11).
 * ⛔ 뜻이 확인되지 않은 코드를 더하지 마라 — ⓐ 는 10분 뒤 체결 0 확정의 근거다(GY R3). 다른 거절에도 쓰이는 코드면 거짓 0주가 된다.
 */
const NO_REMAINING_MSG_CDS = new Set()
export function isNoRemainingCancelError(e) {
  if (e?.msgCd && NO_REMAINING_MSG_CDS.has(String(e.msgCd))) return true
  return /정정\/?취소할 수량이 없/.test(String(e?.msg1 ?? ''))
}

/**
 * 계좌 단위 **영구** 주문 거부 인식 (후보 BP). 2026-09-30 옛 모의 계좌 만료로 *"모의투자 주문이 불가한
 * 계좌입니다."*(HTTP 200 · rt_cd≠0)가 왔고 데몬이 종목마다 1분 간격으로 재주문했다(약 40건).
 * ⛔ 종목 단위 거부(호가·수량·종목 상태)와 섞지 마라 — 그건 그 종목만의 사정이다.
 * ponytail: `msg_cd` 는 미측정이라 집합이 비어 있다 — 첫 관측 시 채운다(별도 커밋).
 */
const ACCOUNT_REJECT_MSG_CDS = new Set()
export function isAccountOrderReject(e) {
  if (e?.msgCd && ACCOUNT_REJECT_MSG_CDS.has(String(e.msgCd))) return true
  return /주문이 불가한 계좌/.test(String(e?.msg1 ?? ''))
}

/**
 * 단계 1 — 체결 요약 판정 (§3.1). 순수 함수.
 * @param s { ordQty:O, ccldQty:C, ccldAmt:A } — 종목·방향·주문일 필터 합계
 * @param Q pendingOrder.qty (E-6 하향 뒤)
 * @param noRemaining ⓐ 관측 여부
 * ★ `O == Q` 가 핵심이다 — 같은 날 같은 종목·방향의 다른 주문이 섞이면 합계가 이 주문의 것이 아니다.
 * `NOT_ACCEPTED` 는 호출부가 **미확정(orderId 없음) 전용**으로만 쓴다 — 주문번호가 있는 pending 에선 UNKNOWN.
 */
export function classifyCcldSummary(s, Q, noRemaining) {
  const { ordQty: O, ccldQty: C, ccldAmt: A } = s ?? {}
  if (O === Q && C === Q && A > 0) return { kind: 'FILLED', filledQty: Q, avgFillPrice: A / Q, canceled: false }
  // ★ `O === Q` 필수 — ⓐ 는 **전량 체결일 때도** 온다. 요약이 이 주문을 아직 못 봐서 `O=0,C=0` 인
  //   순간 "체결 0" 으로 닫으면 매도는 판 주식이 남는 유령 · 매수는 실보유 무추적이 된다(리뷰 차단).
  if (O === Q && C === 0 && noRemaining === true) return { kind: 'CANCELED_ZERO', filledQty: 0, avgFillPrice: null, canceled: true }
  // ⓐ 는 주문이 접수됐다는 증거라 미접수 증명이 될 수 없다 → UNKNOWN(격리 · 안전 측).
  if (O === 0 && C === 0 && noRemaining !== true) return { kind: 'NOT_ACCEPTED' }
  return { kind: 'UNKNOWN' }
}

/**
 * 단계 2 — 잔고 증분 판정 (§3.1). 순수 함수.
 * `B`=pendingOrder.baseQty(주문 전 브로커 보유) · `H`=잔고 hldg_qty(없으면 0 · 조회 실패면 null) ·
 * `P`=잔고 평단 · `localPre`=주문 전 로컬 수량 · `s`=같은 사이클 요약.
 * ★ 규칙 2(`localPre === B`)가 "확정 뒤 로컬 수량 = 브로커 보유" 를 보장한다 — 빼면 증분이 로컬과
 *   어긋난 수량 위에 얹힌다.
 * ⛔ 매수 평단을 주문가로 메우지 않는다 — KIS 값이 없으면 `NO_PRICE` 로 확정하지 않는다.
 */
export function classifyBalanceDelta({ side, Q, B, H, P, localPre, noRemaining, settled, s }) {
  const U = (reason) => ({ kind: 'UNRESOLVED', reason })
  if (!Number.isInteger(B)) return U('NO_BASE')
  if (!Number.isInteger(H)) return U('NO_BALANCE')
  if (!s) return U('NO_SUMMARY')
  if (localPre !== B) return U('LOCAL_DRIFT')
  const C = s.ccldQty
  const A = s.ccldAmt
  const isBuy = side === 'buy'
  const f = isBuy ? H - B : B - H
  if (f < 0 || f > Q || f > C) return U('INCONSISTENT')
  let kind
  let canceled = false
  // f === 0 은 "이 주문 체결을 잔고가 못 봤다" 일 뿐이다 — 닫으면 위 CANCELED_ZERO 의 `O === Q` 보호를
  // 우회한다(요약·잔고가 함께 늦으면 체결 0 오확정). 사유를 부분체결과 갈라 알림이 오독되지 않게 한다.
  // 예외는 정착(BU §3.1 · isSettled · 매도는 ⓐ 뒤 600초도 — GY R3)뿐이다 — 반영 지연 가능성이 닫힌 뒤의 `C === 0 && H === B` 는 KIS 가
  // 말한 체결 0 이다. 시간은 신뢰 조건일 뿐 근거가 아니다(⛔ `C === 0` 을 빼지 마라 — 체결을 지운다).
  if (f === 0) {
    if (settled === true && C === 0) return { kind: 'CANCELED_ZERO', filledQty: 0, avgFillPrice: null, canceled: true }
    return { kind: 'OPEN', reason: noRemaining === true ? 'NOT_SEEN' : 'OPEN' }
  }
  if (f === Q) kind = 'FILLED'
  else if (noRemaining === true && f === C) {
    kind = 'FILLED_CLOSED'
    canceled = true
  } else return { kind: 'PARTIAL_OPEN', reason: 'PARTIAL_OPEN' }

  let avgFillPrice
  if (f === C && A > 0) avgFillPrice = A / C
  else if (isBuy && B === 0 && H === f && P > 0) avgFillPrice = P
  else if (!isBuy) avgFillPrice = null // 매도: 기존 "체결가 불명 · 실현손익 집계 제외" 경로
  else return U('NO_PRICE')
  return { kind, filledQty: f, avgFillPrice, canceled }
}

/** ISO 시각 → KST 'YYYYMMDD'. 판독 불가면 null (R2). */
function kstYmd(iso) {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  return new Date(ms + 9 * 3600_000).toISOString().slice(0, 10).replace(/-/g, '')
}

/**
 * 이 주문을 **내기 전에** 장부에 반영한 같은 날(KST)·종목·방향의 체결 (GV R6). 데몬이 체결을 수량에 반영하는 곳은 `FILL_CONFIRMED` 를
 * 적은 직후 한 곳이라 이 줄이 원천이다. ⛔ 메모리 목록으로 바꾸지 마라 — 오전 익절 → 재기동 → 오후 손절에서 비어 있다.
 * ⛔ 시각 조건을 빼지 마라 — 확정 줄을 적고 보유를 저장하기 전에 꺼지면, 이 주문 자신의 줄이 앞 체결로 빠져 실보유가 격리된다.
 * "같은 날" 은 확정한 날이 아니라 **주문을 낸 날**이다 (GY R2) — KIS 합계가 주문일로 센다. 어제 낸 주문이 오늘 확정된 줄을 오늘 합계에서 빼면
 * 오늘 첫 매도가 격리된다. `submittedAt` 이 없는 옛 줄만 `ts` 로 본다.
 * 그렇게 다시 확정된 주문은 줄이 두 개라 주문당 한 번만 센다 — 제출 시각이 먼저다(번호 없이 확정한 뒤 번호로 다시 확정되면 번호가 다르다).
 */
function bookedFills(rows, p) {
  const { side, submittedAt } = p.pendingOrder
  const byOrder = new Map()
  for (const r of rows) {
    if (r?.event !== 'FILL_CONFIRMED' || r.dryRun !== false || r.ticker !== p.ticker || r.side !== side) continue
    if (kstYmd(r.submittedAt ?? r.ts) === kstYmd(submittedAt) && Date.parse(r.ts) <= Date.parse(submittedAt)) byOrder.set(r.submittedAt ?? r.orderId ?? r.ts, r)
  }
  return [...byOrder.values()]
}

/** 우리 취소 수락 뒤 요약·잔고 반영 지연을 배제하는 대기 (BU §3.1 정착 ① · T1 실측 확정 81초의 7배+). */
export const ZERO_SETTLE_MS = 600_000

/**
 * 정착 판정 (BU R2). 순수 함수 — true 면 `f === 0` 관측이 체결 0 의 증거가 된다.
 * ② 전일 주문: 당일 유효 주문이라 잔량은 소멸했고 하룻밤이 지나 반영 지연도 없다.
 * ① 같은 날: 우리 취소가 **수락**됐고(이후 새 체결 불가) ⓐ 가 왔고 수락 후 600초가 지났다.
 * ⛔ `cancelRequestedAt` 으로 대신하지 마라 — 실패한 취소에도 찍힌다(U5).
 */
export function isSettled(po, now) {
  const d = kstYmd(po?.submittedAt)
  if (!d) return false
  if (d < kstYmd(new Date(now).toISOString())) return true
  const acc = Date.parse(po.cancelAcceptedAt)
  return Number.isFinite(acc) && Number.isFinite(Date.parse(po.noRemainingAt)) && now - acc >= ZERO_SETTLE_MS
}

/** 오늘(KST) 점검 횟수 (BU R4) — 상한 12 는 점검일 기준이다. 포기된 격리가 다음 거래일에 다시 결론을 시도한다. */
function effCount(po, now) {
  return kstYmd(po.checkedAt) === kstYmd(new Date(now).toISOString()) ? (po.checkCount ?? 0) : 0
}

/** 대체 점검 시각 도래 여부 (R4). */
function fallbackDue(po, now) {
  if (!(now - pendingClockMs(po) >= FALLBACK_FIRST_MS)) return false // 단일가 주문은 그 단일가부터 잰다(HB)
  const n = effCount(po, now)
  if (n >= FALLBACK_MAX_CHECKS) return false
  const last = Date.parse(po.checkedAt)
  if (!Number.isFinite(last)) return true
  if (Date.parse(po.noRemainingAt) > last) return true // ⓐ 관측 직후는 즉시
  return now - last >= (n < FALLBACK_FAST_COUNT ? FALLBACK_FAST_MS : FALLBACK_SLOW_MS)
}

/**
 * KIS 체결 조회로 pending을 정리하고 체결 결과를 포지션에 반영한다. daemon이 30초마다 호출.
 *
 * **드라이런은 전량 체결을 가정하므로 부분체결·취소 경로를 검증하지 못한다.**
 * 그 경로는 applyPendingFill 단위 테스트(scripts/test-gate.mjs)로만 커버된다.
 *
 * 미체결 주문의 취소는 daemon의 만기 점검이 담당한다(§6.2).
 *
 * ★ **미확정(`status='unconfirmed'`) pending 도 여기서 다룬다** — POST 타임아웃 후 orderId 가
 *   null 이라 일반 경로가 매칭 못 한다. `(ticker · side · qty · price · submittedAt ± 60초)` 로
 *   `getExecutions` 결과에서 회수한다. 상한 만료 순간 요약·잔고로 한 번 더 확정을 시도하고(BO §3.4),
 *   `NOT_ACCEPTED` 증명일 때만 매수 포지션을 제거한다 — 그 밖의 매수는 **격리**(가드 유지)한다.
 *   매도는 기존대로 `pendingOrder` 만 제거해 손절 감시를 되살린다.
 *   ⛔ **"이 주문의 체결" 일 때만 확정한다 (GV R6)** — KIS 체결 조회·요약은 그날 그 종목·방향 **전체**라 같은 날 앞 체결이 섞인다.
 *   이미 확정한 주문번호에는 매칭하지 않고 · 합계에서 앞 체결을 빼고 · 잔고와 맞춰 본다. 셋은 막는 날이 다르다 — 하나도 빼지 마라.
 *   앞 체결 빼기는 **주문번호가 있어도** 한다 (GY R1) — 상세 행이 없으면 주문번호는 합계에서 이 주문을 가려 주지 못한다.
 *
 * ★ **상세 행이 없는 주문번호 pending**(BO R3)은 60초부터 요약 → 잔고 증분으로 확정한다(R4·R5).
 *   못 하면 가드를 유지하고 180초에 격리 알림 1건 · 점검 상한 12회에 1건 더(R6).
 *   상한은 **점검일(KST) 기준**이라 포기된 격리는 다음 거래일 첫 점검에서 정착 ② 로 다시 결론을 시도한다(BU R4).
 *
 * 주입(R12): `fetchExecutions`·`fetchSummary`·`fetchBalance` — 기본값 실함수(전부 limiter 경유).
 *
 * @returns {
 *   positions, resolved, removed, stillPending, realizedPnlKRW, unpricedSells,
 *   sellFillsToNotify, buyFillsToNotify, unconfirmedExpired, fills, matchLog, checked, isolated, isolatedGaveUp, fallbackLog
 * }
 *   `fills` — 확정 체결 [{ ticker, side, filledQty, baseQty }] (daemon 의 매도 수량 원장 갱신용)
 *   `sellFillsToNotify` — 확정된 매도 전부(0주 취소 · 미확정 매칭 후 확정 포함 · 후보 DA · daemon 이 텔레그램 발송)
 *   `buyFillsToNotify` — 확정된 매수 전부(0주 취소 포함 · 후보 CX · daemon 이 텔레그램 발송)
 *   `unconfirmedExpired` — 상한 도달 항목 · `outcome`: REMOVED(매수 제거) | REVERTED(추가 매수 · 수량을 주문 전으로) |
 *     ISOLATED(매수 격리) | RELEASED(매도 가드 해제)
 *   `checked` — 이 사이클에 대체 점검한 종목(pendingOrder 의 점검 필드가 바뀌었다 → daemon 이 저장)
 *   `isolated`·`isolatedGaveUp` — 격리 알림 대상 (daemon 이 텔레그램 발송)
 */
export async function resolvePendingOrders(
  positions,
  {
    dryRun = false,
    now = Date.now(),
    fetchExecutions = getExecutions,
    fetchSummary = getExecutionSummary,
    fetchBalance = getBalance,
  } = {},
) {
  if (!positions.some((p) => p.pendingOrder)) {
    return {
      positions,
      resolved: [],
      removed: [],
      stillPending: [],
      realizedPnlKRW: 0,
      unpricedSells: [],
      sellFillsToNotify: [],
      buyFillsToNotify: [],
      unconfirmedExpired: [],
      fills: [],
      matchLog: [],
      checked: [],
      isolated: [],
      isolatedGaveUp: [],
      fallbackLog: [],
    }
  }

  // 미확정 pending 이 있으면 executions 를 한 번 부르고 아래 fillOf 와 재사용한다 —
  // 같은 tick 안에서 API 두 번 부르지 않는다(§5.3 rate 예산).
  const anyUnconfirmed = positions.some((p) => p.pendingOrder?.status === 'unconfirmed')

  let executions = null
  let fillOf
  let hasRow = () => true // 드라이런: 대체 확정 대상 없음(R11)
  if (dryRun) {
    // 시장가는 pendingOrder.price가 null이다. 평단으로 대신하면 실현손익이 항상 0이 되어
    // 손익 경로를 드라이런으로 전혀 검증할 수 없으므로, 최근 시세를 체결가로 가정한다.
    fillOf = (p) => ({
      filledQty: p.pendingOrder.qty,
      avgFillPrice: p.pendingOrder.price ?? p.lastPrice ?? p.avgPrice,
      canceled: false,
    })
  } else {
    executions = await fetchExecutions({ filled: 'all' })
    const byOrderId = new Map()
    const canceledByOrigin = new Set()
    for (const e of executions) {
      // 취소 레코드를 버리면 그 주문이 영원히 pending으로 남는다. canceled도 종료 사유다.
      // 같은 orderId가 여럿이면 filledQty는 누적값이므로 최댓값이 최신이고, canceled는 OR로 합친다.
      // **filledQty와 avgFillPrice는 짝으로 갱신한다** — 실현손익이 이 평단을 쓰므로,
      // 수량은 최신인데 가격은 옛 부분체결가인 조합이 나오면 손익이 틀어진다.
      const prev = byOrderId.get(e.orderId)
      const qty = e.filledQty ?? 0
      const newer = !prev || qty > prev.filledQty
      byOrderId.set(e.orderId, {
        filledQty: newer ? qty : prev.filledQty,
        avgFillPrice: newer ? e.avgFillPrice : prev.avgFillPrice,
        canceled: !!(prev?.canceled || e.canceled),
      })
      // KIS가 취소를 **별도 주문번호**로 반환하면 원주문 행의 cncl_yn만 봐서는 닫히지 않는다.
      // 취소 행은 orgn_odno로 원주문을 가리키므로 그 관계로도 종료를 인식한다.
      if (e.orgOrderId && e.canceled) canceledByOrigin.add(e.orgOrderId)
    }
    fillOf = (p) => {
      const hit = byOrderId.get(p.pendingOrder.orderId) ?? { filledQty: 0, canceled: false }
      return canceledByOrigin.has(p.pendingOrder.orderId) ? { ...hit, canceled: true } : hit
    }
    hasRow = (id) => byOrderId.has(id) || canceledByOrigin.has(id)
  }

  // 앞 체결의 원천. 합계로 확정할 주문이 있는 바퀴만 읽는다 — 상세 행이 있는 평소 바퀴는 판독 실패에 막히지 않는다.
  // ⛔ 확정 루프 안에서 읽지 마라 (GV R6) — 도중에 던지면 먼저 확정한 종목의 체결 줄이 다음 바퀴에 한 번 더 남는다.
  const needLedger = !dryRun && (anyUnconfirmed || positions.some(({ pendingOrder: po }) => po?.orderId && !hasRow(po.orderId) && fallbackDue(po, now)))
  const ledger = needLedger ? readJSONLTolerant(statePath('trades.jsonl')).rows : []

  // ── 1단계: 미확정 pending 을 실체결 조회에서 매칭해 orderId 회수 (§③-3-c).
  //
  // dryRun 은 타임아웃이 발생하지 않으므로 미확정 로직 자체가 도지 않는다.
  // 매칭 규약: 당일 · 같은 ticker · 같은 side · 같은 qty · (지정가면 price 일치) · submittedAt ± 60초.
  // 매칭 실패는 "접수 안 됨" 이 아니라 "아직 모름" — 다음 사이클에 다시 시도한다.
  const matchLog = [] // { ticker, orderId } — daemon 이 로그로 남긴다
  if (!dryRun && anyUnconfirmed && executions) {
    for (const p of positions) {
      const po = p.pendingOrder
      if (po?.status !== 'unconfirmed') continue
      const submitMs = Date.parse(po.submittedAt)
      const booked = new Set(bookedFills(ledger, p).map((r) => r.orderId))
      const match = executions.find((e) => {
        if (booked.has(e.orderId)) return false // 이미 확정한 앞 주문이다 (GV R6)
        // GK — 신 TR 은 취소를 별도 odno 행(같은 종목·수량 · 단가 0)으로 준다. 시장가는 가격 검사가 없어 그 행에
        // 매칭되면 orderId 가 취소 행 번호가 되고 체결 0·취소로 거짓 종료된다. ⛔ `!e.orgOrderId` 로 바꾸지 마라(원주문 행도 '0000000000').
        if (e.canceled) return false
        if (e.ticker !== p.ticker) return false
        if (e.side !== po.side) return false
        if (e.orderQty !== po.qty) return false
        if (!po.market && e.orderPrice !== po.price) return false
        // KIS ord_tmd 는 HHMMSS. 없으면 000000 으로 폴백해 시각 비교 자체를 통과시키지 않는다.
        // ord_dt 는 YYYYMMDD — ISO 문자열로 만들 때 하이픈이 필요하다. 하이픈 없이 붙이면
        // `Date.parse` 가 브라우저·Node 어디서도 NaN 을 준다(=매칭이 늘 실패한다).
        const t = e.orderTime && /^\d{6}$/.test(e.orderTime) ? e.orderTime : '000000'
        const d = e.orderDate
        if (!d || !/^\d{8}$/.test(d)) return false
        const iso = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}+09:00`
        const execMs = Date.parse(iso)
        if (!Number.isFinite(execMs)) return false
        return Math.abs(execMs - submitMs) < 60_000
      })
      if (match) {
        // orderId 회수. **orgNo 는 체결 조회 응답에 없으므로 null 로 남는다** (§③-3-c 한계).
        // 취소가 필요한 경우 `cancelStalePendings` 가 orgNo 없음을 감지하고 알림으로 승격한다.
        matchLog.push({ ticker: p.ticker, orderId: match.orderId })
        p.pendingOrder = {
          ...po,
          orderId: match.orderId,
          orgNo: null,
          status: 'sent',
          // unconfirmedSince / unconfirmedReason 은 감사 목적으로 남겨 둔다 — 필요 없으면 지워도 되나
          // 삭제해도 이득이 없고 남겨 두면 "이 주문은 타임아웃을 거쳤다" 를 로그로 재구성 가능하다.
        }
      }
    }
  }

  // ── 대체 확정 (BO R5). 잔고는 **사이클당 1회**만 부르고 대상 종목이 공유한다(§3.5 · rate 예산).
  //    조회 실패도 사이클 안에서는 재시도하지 않는다(null 캐시).
  const fallbackLog = [] // { ticker, msg } — daemon 이 로그로 남긴다
  // 체결 조회가 페이지 상한에서 잘렸다(BQ R6) — 판정은 무변경이고 로그만 남긴다(상한 초과는 그날 지속이라 텔레그램 없음).
  if (executions?.truncated) {
    fallbackLog.push({
      ticker: '-',
      msg: `체결 조회 ${MAX_CCLD_PAGES}페이지 상한 — 오래된 행 미수집 · 고아 취소 행 ${executions.droppedOrphanCancels ?? 0}건 제외(대체 확정으로 감)`,
    })
  }
  let balancePromise = null
  const balanceOnce = () =>
    (balancePromise ??= Promise.resolve()
      .then(() => fetchBalance())
      .then((b) => {
        const m = new Map()
        for (const x of b.positions) m.set(String(x.ticker), x)
        return m
      })
      .catch((e) => {
        fallbackLog.push({ ticker: '-', msg: `잔고 조회 실패(대체 확정): ${e?.message ?? e}` })
        return null
      }))

  /**
   * 점검 1회. pendingOrder 의 `checkedAt`·`checkCount` 를 갱신한다(조회 실패도 1회로 센다 — 상한이 호출량을 묶는다).
   * @returns { fill, by } 확정 | { notAccepted: true } | { reason, H } 미확정
   */
  const fallbackCheck = async (p, unconfirmed) => {
    const po = p.pendingOrder
    po.checkCount = effCount(po, now) + 1 // ★ checkedAt 갱신 전에 센다 — 뒤에 세면 날짜가 늘 오늘이다
    po.checkedAt = new Date(now).toISOString()
    const date = kstYmd(po.submittedAt)
    if (!date) return { reason: 'NO_DATE', H: null }
    let s
    try {
      s = await fetchSummary({ ticker: p.ticker, side: po.side, date })
    } catch (e) {
      fallbackLog.push({ ticker: p.ticker, msg: `체결 요약 조회 실패: ${e?.message ?? e}` })
      return { reason: 'SUMMARY_ERROR', H: null }
    }
    // GV R6 · GY R1 — 앞 체결을 뺀 나머지가 이 주문의 몫이다. 주문수량 합계는 "모름" 으로 둔다 — 체결 없이 취소된 앞 주문은 줄이 0주라
    //   못 빼고, 제출 시각이 없는 옛 줄은 더 뺄 수 있다. 그때 합계가 0 이 되면 거짓 "미접수 증명" 으로 실보유 매수를 지운다.
    //   모름이면 잔고 증분까지 맞아야 확정된다.
    for (const r of bookedFills(ledger, p)) {
      if (!(r.filledQty > 0)) continue
      s = { ordQty: null, ccldQty: s.ccldQty - r.filledQty, ccldAmt: s.ccldAmt - r.filledQty * (r.avgFillPrice > 0 ? r.avgFillPrice : NaN) }
    }
    // 전일 주문은 잔량이 구조적으로 소멸했다(당일 유효 · BU R5) — ⓐ 와 같은 사실이다.
    const noRemaining = !!po.noRemainingAt || date < kstYmd(po.checkedAt)
    // GY R3 — ⓐ 를 처음 본 뒤 600초: ⓐ 는 살아 있는 잔량이 없다는 KIS 의 답이라 그 뒤 새 체결은 없다. 다만 **전량 체결된 지정가의 정상 응답**이기도 해
    //   우리 취소의 수락(isSettled)보다 약하다 — 합계에 이 주문이 보일 때(O === Q)만 이것으로 충분하다.
    const quiet = isSettled(po, now) || now - Date.parse(po.noRemainingAt) >= ZERO_SETTLE_MS
    //   합계가 이 주문을 못 본 날(취소 수량이 빠지는 계좌 = 지연과 구분 불가)은 **매도만** 이것으로 닫는다 — 닫지 않으면 그 종목 손절 감시가 종일 멈춘다.
    //   ⛔ 매수로 넓히지 마라 — 합계·잔고가 함께 늦으면 산 주식이 기록에서 사라져 감시 밖이 된다(G-BU3). 매수는 격리되고 다음 거래일에 정리된다.
    const settled = isSettled(po, now) || (po.side === 'sell' && quiet)
    const c1 = classifyCcldSummary(s, po.qty, noRemaining)
    // ⛔ 요약의 체결 0 을 정착 전에 받지 마라 (GY R3) — 합계에 주문만 먼저 보이고 체결이 늦으면 전량 체결을 0주로 닫는다.
    const bySummary = c1.kind === 'FILLED' || (c1.kind === 'CANCELED_ZERO' && quiet) ? { fill: c1, by: 'ccld-summary' } : null
    // 주문번호 주문의 전량 체결만 잔고 없이 닫는다(앞 체결을 뺀 날은 주문수량이 "모름" 이라 여기 오지 않는다). 체결 0 은 아래 잔고와 맞춰 본다.
    if (bySummary && !unconfirmed && c1.kind === 'FILLED') return bySummary
    if (c1.kind === 'NOT_ACCEPTED' && unconfirmed) return { notAccepted: true }
    const B = Number.isInteger(po.baseQty) ? po.baseQty : null
    // 기준점이 없으면 잔고를 불러도 확정할 수 없다 — 호출하지 않는다(규칙 1 과 같은 결과 · 예산 절약).
    const bal = B === null ? null : await balanceOnce()
    const row = bal?.get(String(p.ticker))
    const H = bal ? (row?.qty ?? 0) : null
    // GV R6 — 이 PC 에 앞 체결 기록이 없는 날(같은 날 PC 교체)은 위의 빼기가 못 막는다. 잔고가 그만큼 움직였는지 본다(못 보면 요약을 믿는다).
    if (bySummary && (H === null || (po.side === 'buy' ? H - B : B - H) === c1.filledQty)) return bySummary
    const c2 = classifyBalanceDelta({
      side: po.side,
      Q: po.qty,
      B,
      H,
      P: row?.avgPrice ?? 0,
      localPre: po.side === 'buy' ? p.qty - po.qty : p.qty,
      noRemaining,
      settled,
      s,
    })
    if (c2.kind === 'FILLED' || c2.kind === 'FILLED_CLOSED' || c2.kind === 'CANCELED_ZERO') return { fill: c2, by: 'balance-delta' }
    return { reason: c2.reason, H }
  }

  /**
   * 후보 HB R7 — 종가 매수의 상세 행이 주문보다 적은 체결을 말할 때(15:35 뒤) 그 수량으로 닫는다. 단일가는 끝났고 당일 주문이라 남은 수량은
   * 더 체결되지 않는데, KIS 가 취소 표시를 주지 않으면 안 산 수량이 밤을 넘겨 아침 매도를 막는다(F10).
   * ⛔ 잔고 대조를 빼지 마라 — 행의 빈 칸은 0 으로 읽히고(`balance.mjs::num`), 0주로 닫으면 실보유가 기록에서 사라져 감시 밖이 된다.
   *   잔고가 안 맞거나 못 보면 닫지 않고 다음 바퀴(30초 뒤) · 끝내 못 닫으면 다음 거래일 첫 정리의 대체 확정으로 넘어간다.
   */
  const settleNight = async (p, fill) => {
    const { qty, baseQty } = p.pendingOrder
    const got = fill.filledQty
    if (fill.canceled || !Number.isInteger(got) || got < 0 || got >= qty) return fill
    if (Number.isInteger(baseQty)) {
      const bal = await balanceOnce()
      if (!bal) return fill
      const H = bal.get(String(p.ticker))?.qty ?? 0
      if (H - baseQty !== got) {
        fallbackLog.push({ ticker: p.ticker, msg: `종가 매수 체결 ${got}/${qty}주인데 잔고 증가는 ${H - baseQty}주 — 아직 닫지 않는다` })
        return fill
      }
    } else if (got === 0) return fill // 기동 잔고를 모르면 0주를 증명할 수 없다
    return { ...fill, canceled: true }
  }

  const isolationDetail = (p, r, ageMs) => ({
    ticker: p.ticker,
    name: p.name,
    side: p.pendingOrder.side,
    qty: p.pendingOrder.qty,
    reasonCode: r.reason ?? 'UNKNOWN',
    brokerQty: r.H ?? null,
    baseQty: Number.isInteger(p.pendingOrder.baseQty) ? p.pendingOrder.baseQty : null,
    elapsedSec: Math.round(ageMs / 1000),
    checkCount: p.pendingOrder.checkCount,
  })

  const maxUnconfirmedSec = unconfirmedMaxSec()
  const next = []
  const resolved = []
  const removed = []
  const stillPending = []
  const unpricedSells = []
  const sellFillsToNotify = []
  const buyFillsToNotify = []
  const unconfirmedExpired = []
  const checked = []
  const isolated = []
  const isolatedGaveUp = []
  // 확정 체결만 모은다 — daemon 의 매도 수량 원장이 이 값으로만 바뀐다(E-6 §6.3).
  const fills = []
  let realizedPnlKRW = 0
  for (const p of positions) {
    if (!p.pendingOrder) {
      next.push(p)
      continue
    }

    let fill = null
    let confirmedBy = null

    // ── 2단계: 매칭 못 한 미확정 — orderId 가 없어 상세 행으로는 못 간다.
    if (p.pendingOrder.status === 'unconfirmed') {
      const po = p.pendingOrder
      const ageSec = Math.max(0, (now - pendingClockMs(po, po.unconfirmedSince)) / 1000)
      if (!(ageSec > maxUnconfirmedSec)) {
        // 상한 미도달 — 계속 미확정. 다음 사이클에 다시 매칭 시도.
        stillPending.push(p.ticker)
        next.push(p)
        continue
      }
      if (po.isolatedAlertedAt) {
        // 만료 뒤 격리된 매수 — R4 주기로 확정만 시도한다(만료 이벤트·알림은 이미 1회 나갔다 · R7).
        // ponytail: 여기서의 NOT_ACCEPTED 는 제거하지 않는다(격리 유지 · 사람이 이미 알림을 받았다).
        if (!dryRun && fallbackDue(po, now)) {
          checked.push(p.ticker)
          const r = await fallbackCheck(p, true)
          if (r.fill) {
            fill = r.fill
            confirmedBy = r.by
          } else if (po.checkCount >= FALLBACK_MAX_CHECKS) {
            isolatedGaveUp.push(isolationDetail(p, r, now - Date.parse(po.submittedAt)))
          }
        }
        if (!fill) {
          stillPending.push(p.ticker)
          next.push(p)
          continue
        }
      } else {
        // 상한 도달 순간 — 단계 1 → 단계 2 (BO §3.4). 드라이런은 조회하지 않는다(R11 · 기존 동작).
        const r = dryRun ? {} : await fallbackCheck(p, true)
        if (!dryRun) checked.push(p.ticker)
        if (r.fill) {
          fill = r.fill
          confirmedBy = r.by
        } else {
          const isBuy = po.side === 'buy'
          // 추가 매수(DN-3 C-2 · BL 계약: qty = 기보유 + 주문)의 기보유분. 0 이면 신규 진입이다.
          const prevQty = isBuy ? Math.max(0, p.qty - po.qty) : 0
          // 매수 제거는 **미접수 증명(NOT_ACCEPTED)** 일 때만 — 모르면 지우지 않는다(F6).
          // ★ 추가 매수면 포지션을 지우지 않고 수량만 주문 전으로 되돌린다(REVERTED) — 기보유분은 실보유다
          //   (지우면 그 보유가 무추적 = 손절 감시 0). 매도는 기존 동작(pendingOrder 제거 · 손절 감시 부활).
          const outcome = isBuy
            ? dryRun || r.notAccepted
              ? prevQty > 0
                ? 'REVERTED'
                : 'REMOVED'
              : 'ISOLATED'
            : 'RELEASED'
          const detail = {
            ticker: p.ticker,
            name: p.name,
            side: po.side,
            qty: po.qty,
            price: po.price,
            market: po.market,
            reason: po.reason,
            unconfirmedSec: Math.round(ageSec),
            outcome,
            reasonCode: r.notAccepted ? 'NOT_ACCEPTED' : (r.reason ?? null),
            ...(outcome === 'REVERTED' ? { prevQty } : {}),
            // 후보 HB — 오늘 냈다가 증명 없이 풀린 종가 매수분의 청산은 오늘 다시 내지 않는다(두 번 팔 수 있다). 알림이 '새 주문이 나갑니다' 라고 말하지 않게 한다.
            //   전날 낸 것이면 오늘 다시 판다 — 그때 '직접 파세요' 라고 하면 사람과 겹쳐 판다.
            ...(isNightExit(p) && !r.notAccepted && kstYmd(po.submittedAt) === kstYmd(new Date(now).toISOString()) && (po.reason === REASON.OVERNIGHT_OPEN || po.reason === REASON.EOD_LIQUIDATE) ? { noResell: true } : {}),
          }
          appendJSONL(statePath('trades.jsonl'), {
            ts: new Date().toISOString(),
            ticker: p.ticker,
            event: 'ORDER_UNCONFIRMED_TIMEOUT',
            side: po.side,
            qty: po.qty,
            price: po.price,
            market: po.market,
            reason: po.reason,
            unconfirmedSec: Math.round(ageSec),
            outcome,
            reasonCode: detail.reasonCode, // 미접수 증명인지 — 다시 떠도 같은 판정을 하려면 장부에 있어야 한다(HB R8)
            dryRun,
          })
          unconfirmedExpired.push(detail)
          if (outcome === 'REMOVED') removed.push(p.ticker)
          else if (outcome === 'ISOLATED') {
            // 가드·수량·평단 무변경. 이 표식이 "만료 알림 1회" 와 이후 주기 점검(R7)을 가른다.
            po.isolatedAlertedAt = new Date(now).toISOString()
            stillPending.push(p.ticker)
            next.push(p)
          } else if (outcome === 'REVERTED') {
            // 평단·손절선은 주문 전 그대로다(BL 계약 — 추가 매수 pending 은 평단을 건드리지 않았다).
            const { pendingOrder, ...rest } = p
            next.push({ ...rest, qty: prevQty })
          } else {
            const { pendingOrder, ...rest } = p
            next.push(rest)
          }
          continue
        }
      }
    } else {
      // ── 3단계: 일반 경로 (orderId 있음). 미확정에서 매칭된 것도 여기서 확정된다.
      fill = fillOf(p)
      const po = p.pendingOrder
      if (!dryRun && nightSettleDue(po, now) && hasRow(po.orderId)) fill = await settleNight(p, fill)
      // R3 — 상세 행도 취소 행도 없는 주문번호 pending 만 대체 확정 대상이다(행이 있으면 기존 경로).
      if (!dryRun && po.orderId && !hasRow(po.orderId) && fallbackDue(po, now)) {
        checked.push(p.ticker)
        const r = await fallbackCheck(p, false)
        if (r.fill) {
          fill = r.fill
          confirmedBy = r.by
        } else {
          // R6 — 격리. ⛔ pendingOrder 제거·수량/평단 변경·FILL_CONFIRMED 전부 없음.
          const ageMs = now - pendingClockMs(po)
          // BU R6 — 우리 취소가 수락됐고 정착 대기 중인 체결 0 관측은 보류한다. 옛 체결조회 TR(8001R)이 이 모의
          // 계좌에 output1 을 주지 않아(GK 실측 · 원인 가설) 미체결 취소마다 거짓 "손절 감시 꺼짐" 이 나갔다.
          // GK 로 신 TR(0081R)에 이관해 행이 오면 R3 불성립이라 드물게만 닿는다 — 행이 늦는 날의 안전망으로 유지.
          // 600초 뒤 미확정이면 다음 점검에서 1회.
          const settling =
            now - Date.parse(po.cancelAcceptedAt) < ZERO_SETTLE_MS && (r.reason === 'OPEN' || r.reason === 'NOT_SEEN')
          if (ageMs >= ISOLATE_ALERT_MS && !po.isolatedAlertedAt && !settling) {
            po.isolatedAlertedAt = new Date(now).toISOString()
            isolated.push(isolationDetail(p, r, ageMs))
          }
          if (po.checkCount >= FALLBACK_MAX_CHECKS) isolatedGaveUp.push(isolationDetail(p, r, ageMs))
        }
      }
    }

    const { position, closed, appliedQty, realizedPnl } = applyPendingFill(p, fill)
    if (!closed) {
      stillPending.push(p.ticker)
      next.push(p)
      continue
    }
    if (realizedPnl === null) unpricedSells.push(p.ticker)
    else realizedPnlKRW += realizedPnl
    appendJSONL(statePath('trades.jsonl'), {
      ts: new Date().toISOString(),
      ticker: p.ticker,
      orderId: p.pendingOrder.orderId,
      event: 'FILL_CONFIRMED',
      side: p.pendingOrder.side,
      filledQty: appliedQty,
      remainingQty: position?.qty ?? 0,
      avgFillPrice: fill.avgFillPrice ?? null,
      avgPrice: p.avgPrice, // 실현손익의 근거를 로그만으로 재구성할 수 있게 남긴다
      realizedPnl,
      capitalBucket: p.capitalBucket ?? null, // EF R4-5 — 재기동 시 단기 몫 실현손익 재생(부재·null = 단기 몫)
      ...(confirmedBy ? { confirmedBy } : {}), // 상세 행 없이 확정된 경로(BO §4)
      // HB — 전날 단일가 주문의 정리를 '오늘 낸 주문' 으로 세지 않게 사유를 남긴다(daemon `countTodayTradeRows`). 다른 주문의 줄은 그대로다.
      ...(isOvernight(p.pendingOrder) ? { reason: p.pendingOrder.reason } : {}),
      submittedAt: p.pendingOrder.submittedAt, // 주문을 낸 시각 — bookedFills 가 날짜와 같은 주문 묶기에 쓴다(GY R2). ⛔ 실현손익·정산의 날짜는 ts 다
      dryRun, // 드라이런 체결이 실거래 집계에 섞이지 않게 하는 표식
    })
    // baseQty 동봉 — 확정 뒤 원장은 이 값에서 계산한다(GW). 원장에 없던 종목(오늘 산 종목)의 키도 이 값으로 생긴다(BO R9).
    fills.push({
      ticker: p.ticker,
      side: p.pendingOrder.side,
      filledQty: appliedQty,
      baseQty: Number.isInteger(p.pendingOrder.baseQty) ? p.pendingOrder.baseQty : null,
      realizedPnl, // 후보 DE — 손실 청산 재진입 차단(`risk.mjs::isLossExit`)이 같은 값을 본다
      capitalBucket: p.capitalBucket ?? null, // EF R4-5 — 단기 몫 실현손익 누적
    })
    resolved.push(p.ticker)
    // 매도 체결 확정 알림 (후보 DA) — 주문 시점 알림은 "주문" 이고 체결가·실현손익(0주 취소 포함)은 여기서만 확정된다.
    // 미확정에서 매칭된 매도(§③-3-d)도 같은 길이다 — 주문 시점 알림이 없었을 뿐 확정 알림은 같다.
    // 체결가는 확정 평균가만(주문가·시세로 메우지 않는다 — CX 규칙 2 승계).
    if (p.pendingOrder.side === 'sell') {
      const price = appliedQty > 0 && Number(fill.avgFillPrice) > 0 ? Number(fill.avgFillPrice) : null
      sellFillsToNotify.push({
        ticker: p.ticker,
        name: p.name,
        orderedQty: p.pendingOrder.qty,
        filledQty: appliedQty,
        price,
        limitPrice: p.pendingOrder.price ?? null,
        market: p.pendingOrder.market === true,
        // 미확정(POST 타임아웃) 매도는 주문 알림이 없었다 — 확정 알림이 사유를 대신 싣는다(손절이었는지 알 수 있게).
        unconfirmed: Boolean(p.pendingOrder.unconfirmedReason),
        reason: p.pendingOrder.reason ?? null,
        realizedPnl: price != null ? realizedPnl : null,
        realizedPnlPct:
          price != null && realizedPnl != null && p.avgPrice > 0 ? (realizedPnl / (p.avgPrice * appliedQty)) * 100 : null,
      })
    }
    // 매수 체결 확정 알림 (후보 CX) — 주문 시점 알림은 "주문" 이고 체결(0주 취소 포함)은 여기서만 확정된다.
    // 미확정 만료로 제거된 매수(위 `continue`)는 `unconfirmedExpired` 가 따로 알린다 — 여기 오지 않는다.
    if (p.pendingOrder.side === 'buy') {
      buyFillsToNotify.push({
        ticker: p.ticker,
        name: p.name,
        // 추가 매수(DN-3 C-2)의 기보유분 — 0주 체결 문구가 "보유에 넣지 않았다" 로 거짓말하지 않게 한다.
        prevQty: Math.max(0, p.qty - p.pendingOrder.qty),
        orderedQty: p.pendingOrder.qty,
        filledQty: appliedQty,
        price: appliedQty > 0 && Number(fill.avgFillPrice) > 0 ? Number(fill.avgFillPrice) : null,
        limitPrice: p.pendingOrder.price ?? null,
        market: p.pendingOrder.market === true,
        ...(p.pendingOrder.reason === REASON.OVERNIGHT_ENTRY ? { overnight: true } : {}), // 0주일 때 '다시 주문합니다' 라고 말하지 않게(HB)
      })
    }
    if (position) next.push(position)
    else removed.push(p.ticker)
  }
  return {
    positions: next,
    resolved,
    removed,
    stillPending,
    realizedPnlKRW,
    unpricedSells,
    sellFillsToNotify,
    buyFillsToNotify,
    unconfirmedExpired,
    fills,
    matchLog, // 미확정 매칭 성공 항목 — daemon 이 로그로 남긴다
    checked,
    isolated,
    isolatedGaveUp,
    fallbackLog,
  }
}

/** pending 주문이 얼마나 오래됐는지(ms). daemon이 30초 초과 판단에 사용. */
export function pendingAgeMs(pending, now = Date.now()) {
  const submitted = Date.parse(pending?.submittedAt ?? 0)
  return Number.isFinite(submitted) ? now - submitted : 0
}
