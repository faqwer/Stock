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
import { getExecutions, getOrderableCash } from './kis/balance.mjs'
import { CASH_RESERVE_RATIO, MARKET_SLIPPAGE_RATIO } from './risk.mjs'
import { appendJSONL, statePath } from './state.mjs'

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
 * 시그널 1건을 실행. 주문 성공 시 trades.jsonl에 append하고 pending 정보를 반환.
 * dryRun=true면 실제 주문 없이 로그만.
 * @returns { pending, trade, clampedFrom } 또는 막힌 경우 { skipped, reason, detail, pending: null, trade: null }
 *          — pending을 positions.json에 부착해야 다음 틱 중복 방지
 *          — `clampedFrom` 은 매도 수량이 하향된 경우의 **원래 수량**(없으면 undefined)
 *
 * `heldQty` 는 daemon 이 기동 잔고로 만든 원장의 값이다(E-6 §4.2). **기본값 `null`(=미지)은
 * 필수다** — ⛔ `0` 으로 바꾸면 인자를 빠뜨린 호출부 하나가 **그날 매도를 전멸시킨다.**
 * ⚠️ 드라이런은 원장이 언제나 `null` 이라 이 게이트가 통과만 한다 — **검증 주체는
 *    드라이런이 아니라 scripts/test-gate.mjs 의 주입 케이스다**(§6.5).
 */
export async function executeSignal(signal, { dryRun = false, heldQty = null } = {}) {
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
      // POST 타임아웃 — "보냈는데 응답을 못 받음". 재시도하면 중복 주문 위험(§6.2).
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
        }
        // 감사 로그. orderId 없이도 "이 시각에 타임아웃이 있었다" 는 사실을 남긴다.
        appendJSONL(statePath('trades.jsonl'), {
          ts: nowIso,
          ticker: signal.ticker,
          side: signal.side,
          qty,
          price: signal.market ? null : signal.price,
          market: !!signal.market,
          reason: signal.reason,
          strategyTag: signal.strategyTag ?? null,
          orderId: null,
          orgNo: null,
          dryRun,
          notified: false,
          event: 'ORDER_TIMEOUT',
        })
        return { pending, trade: null, orderResult: null, timedOut: true, clampedFrom }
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
    orderId: orderResult.orderId,
    orgNo: orderResult.orgNo,
    dryRun,
    notified: false,
  }
  appendJSONL(statePath('trades.jsonl'), trade)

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
  const qty = isBuy ? Math.max(0, position.qty - ordered) + filled : Math.max(0, position.qty - filled)
  if (qty === 0) return { position: null, closed: true, appliedQty: filled, realizedPnl }

  return {
    // stopLoss·takeProfit·trailingStop·entryDate는 전부 가격 기준선이라 수량과 무관하다 — 유지한다.
    // 매도는 평단을 바꾸지 않는다.
    position: {
      ...rest,
      qty,
      ...(isBuy && avgFill > 0 ? { avgPrice: avgFill } : {}),
    },
    closed: true,
    appliedQty: filled,
    realizedPnl,
  }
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
 *   `getExecutions` 결과에서 회수하고, 상한(§③-4) 도달 시 매수는 포지션 제거, 매도는
 *   `pendingOrder` 만 제거해 손절 감시를 되살린다.
 *
 * @returns {
 *   positions, resolved, removed, stillPending, realizedPnlKRW, unpricedSells,
 *   sellFillsToNotify, unconfirmedExpired, fills
 * }
 *   `fills` — 확정 체결 [{ ticker, side, filledQty }] (daemon 의 매도 수량 원장 갱신용)
 *   `sellFillsToNotify` — 미확정에서 매칭된 뒤 정상 확정된 매도 (daemon 이 텔레그램 발송)
 *   `unconfirmedExpired` — 상한 도달로 승격된 항목 (daemon 이 텔레그램 발송)
 */
export async function resolvePendingOrders(positions, { dryRun = false, now = Date.now() } = {}) {
  if (!positions.some((p) => p.pendingOrder)) {
    return {
      positions,
      resolved: [],
      removed: [],
      stillPending: [],
      realizedPnlKRW: 0,
      unpricedSells: [],
      sellFillsToNotify: [],
      unconfirmedExpired: [],
      fills: [],
    }
  }

  // 미확정 pending 이 있으면 executions 를 한 번 부르고 아래 fillOf 와 재사용한다 —
  // 같은 tick 안에서 API 두 번 부르지 않는다(§5.3 rate 예산).
  const anyUnconfirmed = positions.some((p) => p.pendingOrder?.status === 'unconfirmed')

  let executions = null
  let fillOf
  if (dryRun) {
    // 시장가는 pendingOrder.price가 null이다. 평단으로 대신하면 실현손익이 항상 0이 되어
    // 손익 경로를 드라이런으로 전혀 검증할 수 없으므로, 최근 시세를 체결가로 가정한다.
    fillOf = (p) => ({
      filledQty: p.pendingOrder.qty,
      avgFillPrice: p.pendingOrder.price ?? p.lastPrice ?? p.avgPrice,
      canceled: false,
    })
  } else {
    executions = await getExecutions({ filled: 'all' })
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
  }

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
      const match = executions.find((e) => {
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

  const maxUnconfirmedSec = unconfirmedMaxSec()
  const next = []
  const resolved = []
  const removed = []
  const stillPending = []
  const unpricedSells = []
  const sellFillsToNotify = []
  const unconfirmedExpired = []
  // 확정 체결만 모은다 — daemon 의 매도 수량 원장이 이 값으로만 증감한다(E-6 §6.3).
  const fills = []
  let realizedPnlKRW = 0
  for (const p of positions) {
    if (!p.pendingOrder) {
      next.push(p)
      continue
    }

    // ── 2단계: 매칭 못 한 미확정은 상한 판정만 한다 — orderId 가 없어 applyPendingFill 로 못 간다.
    if (p.pendingOrder.status === 'unconfirmed') {
      const po = p.pendingOrder
      const ageSec = Math.max(0, (now - Date.parse(po.unconfirmedSince)) / 1000)
      if (ageSec > maxUnconfirmedSec) {
        // 상한 도달 — 승격.
        const detail = {
          ticker: p.ticker,
          name: p.name,
          side: po.side,
          qty: po.qty,
          price: po.price,
          market: po.market,
          reason: po.reason,
          unconfirmedSec: Math.round(ageSec),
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
          dryRun,
        })
        unconfirmedExpired.push(detail)
        if (po.side === 'buy') {
          // 매수: 포지션 제거. 알림에서 "접수됐을 가능성 있음 — HTS 확인 필요" 를 알린다.
          removed.push(p.ticker)
        } else {
          // 매도: pendingOrder 만 제거. **포지션은 남긴다** — 손절 감시 부활.
          // 재판정에서 매도 조건이 여전히 참이면 새 주문이 나간다(중복 방지 가드가 해제됐으므로).
          const { pendingOrder, ...rest } = p
          next.push(rest)
        }
        continue
      }
      // 상한 미도달 — 계속 미확정. 다음 사이클에 다시 매칭 시도.
      stillPending.push(p.ticker)
      next.push(p)
      continue
    }

    // ── 3단계: 일반 경로 (orderId 있음). 미확정에서 매칭된 것도 여기서 확정된다.
    const fill = fillOf(p)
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
      dryRun, // 드라이런 체결이 실거래 집계에 섞이지 않게 하는 표식
    })
    fills.push({ ticker: p.ticker, side: p.pendingOrder.side, filledQty: appliedQty })
    resolved.push(p.ticker)
    // 매도 체결 알림 — 미확정에서 매칭된 매도는 executeSellSignal 시점에 알림을 못 보냈다(§③-3-d).
    // 여기서 daemon 에 반환해 대신 발송한다. 정상 경로(orderId 를 처음부터 갖고 있던 매도)는
    // `executeSellSignal` 이 이미 보냈으므로 unconfirmedReason 이 있는 것만 대상이다.
    if (p.pendingOrder.side === 'sell' && p.pendingOrder.unconfirmedReason) {
      sellFillsToNotify.push({
        ticker: p.ticker,
        name: p.name,
        qty: appliedQty,
        price: fill.avgFillPrice ?? p.pendingOrder.price ?? null,
        reason: p.pendingOrder.reason,
        strategyTag: p.strategyTag ?? null,
        avgBuyPrice: p.avgPrice,
        realizedPnl,
        realizedPnlPct:
          realizedPnl != null && p.avgPrice > 0 ? (realizedPnl / (p.avgPrice * appliedQty)) * 100 : null,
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
    unconfirmedExpired,
    fills,
    matchLog, // 미확정 매칭 성공 항목 — daemon 이 로그로 남긴다
  }
}

/** pending 주문이 얼마나 오래됐는지(ms). daemon이 30초 초과 판단에 사용. */
export function pendingAgeMs(pending, now = Date.now()) {
  const submitted = Date.parse(pending?.submittedAt ?? 0)
  return Number.isFinite(submitted) ? now - submitted : 0
}
