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

export function hasPendingOrder(position) {
  return !!position?.pendingOrder
}

const skip = (reason, detail) => ({ skipped: true, reason, detail, pending: null, trade: null })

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
  if (orderableCash < needed) return skip('INSUFFICIENT_CASH', { needed, orderableCash })
  return null
}

/**
 * 시그널 1건을 실행. 주문 성공 시 trades.jsonl에 append하고 pending 정보를 반환.
 * dryRun=true면 실제 주문 없이 로그만.
 * @returns { pending, trade } 또는 매수가 막힌 경우 { skipped, reason, detail, pending: null, trade: null }
 *          — pending을 positions.json에 부착해야 다음 틱 중복 방지
 */
export async function executeSignal(signal, { dryRun = false } = {}) {
  // dry-run에서도 검사한다 — 게이트 자체가 검증 대상이다.
  if (signal.side === 'buy') {
    const blocked = await cashGate(signal)
    if (blocked) return blocked // 주문도 보내지 않고 trades.jsonl에도 남기지 않는다
  }

  const args = {
    ticker: signal.ticker,
    qty: signal.qty,
    price: signal.market ? undefined : signal.price,
    market: !!signal.market,
  }

  let orderResult
  if (dryRun) {
    orderResult = {
      side: signal.side,
      ticker: signal.ticker,
      qty: signal.qty,
      price: signal.market ? null : signal.price,
      market: !!signal.market,
      orderId: `DRYRUN-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      orgNo: 'DRYRUN',
      orderTime: null,
      trId: 'DRYRUN',
      submittedAt: new Date().toISOString(),
    }
  } else if (signal.side === 'buy') {
    orderResult = await buy(args)
  } else if (signal.side === 'sell') {
    orderResult = await sell(args)
  } else {
    throw new Error(`알 수 없는 side: ${signal.side}`)
  }

  const trade = {
    ts: new Date().toISOString(),
    ticker: signal.ticker,
    side: signal.side.toUpperCase(),
    qty: signal.qty,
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
    qty: signal.qty,
    price: signal.market ? null : signal.price,
    market: !!signal.market,
    reason: signal.reason,
    submittedAt: orderResult.submittedAt,
    attempts: 1,
  }

  return { pending, trade, orderResult }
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
 * @returns { positions, resolved, removed, stillPending, realizedPnlKRW, unpricedSells }
 */
export async function resolvePendingOrders(positions, { dryRun = false } = {}) {
  if (!positions.some((p) => p.pendingOrder)) {
    return { positions, resolved: [], removed: [], stillPending: [], realizedPnlKRW: 0, unpricedSells: [] }
  }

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
    const byOrderId = new Map()
    const canceledByOrigin = new Set()
    for (const e of await getExecutions({ filled: 'all' })) {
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

  const next = []
  const resolved = []
  const removed = []
  const stillPending = []
  const unpricedSells = []
  let realizedPnlKRW = 0
  for (const p of positions) {
    if (!p.pendingOrder) {
      next.push(p)
      continue
    }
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
    resolved.push(p.ticker)
    if (position) next.push(position)
    else removed.push(p.ticker)
  }
  return { positions: next, resolved, removed, stillPending, realizedPnlKRW, unpricedSells }
}

/** pending 주문이 얼마나 오래됐는지(ms). daemon이 30초 초과 판단에 사용. */
export function pendingAgeMs(pending, now = Date.now()) {
  const submitted = Date.parse(pending?.submittedAt ?? 0)
  return Number.isFinite(submitted) ? now - submitted : 0
}
