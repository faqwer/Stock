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
 *   6) daemon 별도 루프: resolvePending(positions) → KIS 체결 조회 → 체결됐으면 clearPending
 */

import { buy, sell } from './kis/order.mjs'
import { getExecutions } from './kis/balance.mjs'
import { appendJSONL, statePath } from './state.mjs'

export function hasPendingOrder(position) {
  return !!position?.pendingOrder
}

/**
 * 시그널 1건을 실행. 주문 성공 시 trades.jsonl에 append하고 pending 정보를 반환.
 * dryRun=true면 실제 주문 없이 로그만.
 * @returns { pending, trade } — pending을 positions.json에 부착해야 다음 틱 중복 방지
 */
export async function executeSignal(signal, { dryRun = false } = {}) {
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

export function clearPending(positions, ticker) {
  return positions.map((p) => {
    if (p.ticker !== ticker) return p
    const { pendingOrder, ...rest } = p
    return rest
  })
}

/**
 * KIS 체결 조회로 pending 상태를 갱신. daemon이 주기적으로 호출(예: 30초마다).
 * 체결 완료된 것은 pending 제거 + trades.jsonl의 해당 레코드에 fill 정보 append(정정 로그).
 * 30초 미체결이면 별도 재시도 로직에서 정정/취소 처리(§6.2). 여기선 상태 갱신까지만.
 * @returns { resolved: [ticker...], stillPending: [ticker...] }
 */
export async function resolvePendingOrders(positions, { dryRun = false } = {}) {
  const pendings = positions.filter((p) => p.pendingOrder)
  if (!pendings.length) return { resolved: [], stillPending: [] }
  if (dryRun) return { resolved: pendings.map((p) => p.ticker), stillPending: [] }

  const executions = await getExecutions({ filled: 'all' })
  const filledByOrderId = new Map()
  for (const e of executions) {
    if (e.canceled) continue
    if (e.filledQty > 0) filledByOrderId.set(e.orderId, e)
  }

  const resolved = []
  const stillPending = []
  for (const p of pendings) {
    const fill = filledByOrderId.get(p.pendingOrder.orderId)
    if (fill && fill.filledQty >= p.pendingOrder.qty) {
      appendJSONL(statePath('trades.jsonl'), {
        ts: new Date().toISOString(),
        ticker: p.ticker,
        orderId: p.pendingOrder.orderId,
        event: 'FILL_CONFIRMED',
        filledQty: fill.filledQty,
        avgFillPrice: fill.avgFillPrice,
      })
      resolved.push(p.ticker)
    } else {
      stillPending.push(p.ticker)
    }
  }
  return { resolved, stillPending }
}

/** pending 주문이 얼마나 오래됐는지(ms). daemon이 30초 초과 판단에 사용. */
export function pendingAgeMs(pending, now = Date.now()) {
  const submitted = Date.parse(pending?.submittedAt ?? 0)
  return Number.isFinite(submitted) ? now - submitted : 0
}
