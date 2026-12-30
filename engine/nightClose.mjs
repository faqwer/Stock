/**
 * 후보 HB — 종가에 사서 다음 거래일 시가에 파는 전략의 상수·판정 1벌 (스펙 docs/WORK-2026-12-30-hb-overnight-engine-merge-spec.md §4).
 *
 * 고르기는 `scripts/night-pick.mjs` 가 하고 계획 파일만 남긴다. **지정가·수량은 여기서만 계산하고 주문은 데몬만 낸다.**
 * I/O 0 — 파일·네트워크·지금 시각을 보지 않는다(시각은 인자로 받는다). ⛔ 주문 모듈을 import 하지 마라(고르는 자식이 이 파일을 읽는다).
 * ⛔ 값을 모르거나 손상됐으면 고쳐 쓰지 않고 0주다 — 기본값으로 메우면 사용자가 넣지 않은 크기로 산다.
 * 면책: 투자 자문이 아니다. 과거 성적은 앞으로의 수익을 보장하지 않는다.
 */
import { kstMinuteMs, kstParts, regularOpenMinutes } from './calendar.mjs'
import { floorToTick } from './pricing.mjs'
import { CASH_RESERVE_RATIO, evaluateEodExit, MAX_POSITION_SIZE_PCT, REASON } from './risk.mjs'
import { resolveActiveStrategies, statePath, strategyCapacity, strategyHeldCount } from './state.mjs'

export const OVERNIGHT_KEY = 'overnight-close'

/** 고르는 자식이 쓰고 데몬이 읽는 계획 파일(R3). */
export const nightPlanFile = (date) => statePath(`night-plan-${date}.json`)
/** 있으면 매수만 멈춘다(R12) — 이미 산 것의 매도는 막지 않는다. */
export const NIGHT_STOP_FILE = statePath('NIGHT_STOP')

// 시각은 전부 KST 자정부터의 분이다.
/** 마감 단일가 시작 — 이보다 먼저 떠 있던 데몬만 산다(R4-5). */
const AUCTION_FROM_MIN = 15 * 60 + 20
/** 이 시각부터 새로 사지 않는다 — 15:30 마감까지 접수 확인 시간을 남긴다(R4-1). */
const BUY_UNTIL_MIN = 15 * 60 + 28
/** 마감 단일가가 체결되는 시각 — 이 전에는 체결이 있을 수 없다. */
const AUCTION_END_MIN = 15 * 60 + 30
/** 이 시각부터 KIS 가 알려 준 체결 수량으로 매수를 닫는다(R7). */
const SETTLE_FROM_MIN = 15 * 60 + 35
/** 개장 전 매도 창 = 개장 30분 전 ~ 개장 · 마지막 2분은 정리·기준 자산 확정을 기다리지 않는다(R8). */
const PRE_OPEN_MIN = 30
const SELL_DEADLINE_MIN = 2
/** 산 수량을 끝내 모르면 개장 3분 전에 그 주문을 뺀 보유로 기준 자산을 확정한다 — 위 매도 마감보다 **먼저**여야 한다(먼저 팔면 '오늘 주문 발생' 으로 그날 한도가 꺼진다). */
const BASE_DEADLINE_MIN = 3

/** 지정가 = 멈춘 현재가의 102% · 손절선 = 지정가의 90%(정수 곱 뒤 나눗셈 — 부동소수 오차로 한 호가 내려가지 않게). */
const LIMIT_PCT = 102
const STOP_PCT = 90

const pos = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0

/** 산 순간 함께 저장하는 매도 예약(R6). */
export const NIGHT_EOD_EXIT = Object.freeze({ reason: REASON.OVERNIGHT_OPEN, scheduledAt: 'OPEN_AUCTION' })

/** 다음 거래일 개장 전에 팔 예약이 걸린 포지션인가. */
export function isNightExit(p) {
  return p?.eodExit?.reason === NIGHT_EOD_EXIT.reason && p.eodExit.scheduledAt === NIGHT_EOD_EXIT.scheduledAt
}

// ── 매수 (R4 · R5) ─────────────────────────────────────────────────────────

/** 15:20:00 ≤ 지금 < 15:28:00. */
export function inNightBuyWindow(nowMs) {
  const d = new Date(nowMs)
  return nowMs >= kstMinuteMs(AUCTION_FROM_MIN, d) && nowMs < kstMinuteMs(BUY_UNTIL_MIN, d)
}

/** 데몬이 오늘 15:20 전부터 떠 있었나. 모르면 false — 그 뒤에 다시 떴으면 이미 냈는지 확실히 알 수 없다. */
export function startedBeforeAuction(startedAt, nowMs) {
  return Date.parse(startedAt) < kstMinuteMs(AUCTION_FROM_MIN, new Date(nowMs))
}

/**
 * 데몬이 직접 다시 보는 전략 상태(R4-3) — 켜져 있으면 `{ strategy, maxPositions, exposurePct }`, 아니면 null.
 * ⛔ 하락장 거부를 허용 목록에 맡기지 마라 — 목록이 바뀌어도 이 전략은 하락장에 사지 않는다(운영규칙 3).
 */
export function nightActive(regime, settings, strategies, today) {
  if (regime?.asOfDate !== today || regime.regime === 'DOWNTREND') return null
  const a = resolveActiveStrategies(regime, settings, strategies)
  const strategy = a.list.find((x) => x.key === OVERNIGHT_KEY)?.strategy
  if (strategy?.allow_new_entry !== true) return null
  return { strategy, maxPositions: a.regimeMaxPositions, exposurePct: a.regimeExposurePct }
}

/** 계획 파일(외부 입력) 검사(R4-2) — 쓸 수 없는 까닭 또는 null. ⛔ 고치거나 채우지 않는다. */
export function nightPlanProblem(doc, { today, mode, dryRun, nowMs }) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return '객체가 아니다'
  if (doc.date !== today) return `날짜가 다르다 (${doc.date})`
  if (doc.mode !== mode || doc.dryRun !== dryRun) return `모드가 다르다 (${doc.mode} · 드라이런 ${doc.dryRun})`
  if (doc.strategyKey !== OVERNIGHT_KEY) return `전략이 다르다 (${doc.strategyKey})`
  if (doc.complete !== true) return '고르기가 끝나지 않았다'
  const at = Date.parse(doc.generatedAt)
  if (!(at >= kstMinuteMs(AUCTION_FROM_MIN, new Date(nowMs)) && at <= nowMs)) return `만든 시각이 오늘 15:20 뒤가 아니다 (${doc.generatedAt})`
  if (typeof doc.marketUp !== 'boolean') return `시장 방향을 알 수 없다 (${doc.marketUp})`
  if (!Array.isArray(doc.picks)) return '종목 목록이 없다'
  const seen = new Set()
  let last = 0
  for (const x of doc.picks) {
    const t = x?.ticker
    if (typeof t !== 'string' || !/^\d{6}$/.test(t) || seen.has(t)) return `종목코드 형식·중복 (${t})`
    seen.add(t)
    if (!(Number.isInteger(x.rank) && x.rank > last)) return `${t} 순위 (${x.rank})`
    last = x.rank
    if (typeof x.name !== 'string' || !x.name) return `${t} 이름 없음`
    if (x.market !== 'KOSPI' && x.market !== 'KOSDAQ') return `${t} 시장 (${x.market})`
    if (!pos(x.price) || !pos(x.upperLimit) || x.upperLimit < x.price) return `${t} 가격 (${x.price} · 상한가 ${x.upperLimit})`
  }
  return null
}

/**
 * 낼 주문을 미리 전부 정한다(R5). 앞 순위부터 보며 **이미 가진 종목 · 오늘 손실로 판 종목 · 1주가 한 칸보다 비싼 종목**만 다음
 * 순위로 넘긴다. 상한에 걸려 줄거나 빠진 자리는 채우지 않는다. 금액은 모두 지정가로 센다. 현금(⑤)은 주문 직전에 KIS 값으로 본다.
 * @returns {{ orders: { rank, ticker, name, market, price, limit, stop, qty }[], reason: string|null }}
 */
export function planNightOrders({ picks, positions, baseEquityKRW, active, strategies, lossTickers }) {
  const no = (reason) => ({ orders: [], reason })
  const { strategy, maxPositions, exposurePct } = active
  const size = strategy.position_size_pct
  const cap = strategyCapacity(strategy)
  if (!pos(baseEquityKRW)) return no(`기준 자산을 모른다 (${baseEquityKRW})`)
  // 밤 주문은 `apply-plan` 을 지나지 않으므로 종목당 상한을 여기서 거부한다(R5 ① · ⛔ 상한으로 깎지 마라).
  if (!pos(size) || size > MAX_POSITION_SIZE_PCT) return no(`한 종목 비중 설정이 이상하다 (${size})`)
  if (cap === null) return no(`전략 정원 설정이 이상하다 (${strategy.max_positions})`)
  if (!Number.isInteger(maxPositions) || maxPositions < 0) return no(`국면 동시 보유 상한 설정이 이상하다 (${maxPositions})`)
  if (!Number.isInteger(exposurePct) || exposurePct < 0 || exposurePct > 100) return no(`국면 노출 한도 설정이 이상하다 (${exposurePct})`)

  // 걸린 매수는 이미 qty 에 들어 있다 — 지정가가 현재가보다 높으면 지정가로 센다(덜 사는 쪽).
  let used = 0
  for (const p of positions) {
    const px = p.pendingOrder?.side === 'buy' && p.pendingOrder.price > p.lastPrice ? p.pendingOrder.price : p.lastPrice
    if (!pos(p.qty) || !pos(p.lastPrice) || !pos(px)) return no(`보유 ${p.ticker} 의 평가액을 모른다`)
    used += p.qty * px
  }
  let slots = Math.min(cap - strategyHeldCount(positions, OVERNIGHT_KEY, strategies), maxPositions - positions.length)
  if (slots <= 0) return no('남은 자리가 없다')

  const slotKRW = (baseEquityKRW * size) / 100
  const limitKRW = (baseEquityKRW * exposurePct) / 100
  const held = new Set(positions.map((p) => String(p.ticker)))
  const orders = []
  for (const x of picks) {
    if (slots === 0) break
    if (held.has(x.ticker) || lossTickers.has(x.ticker)) continue
    const limit = floorToTick(Math.min((x.price * LIMIT_PCT) / 100, x.upperLimit), x.market)
    const stop = floorToTick((limit * STOP_PCT) / 100, x.market)
    if (!pos(limit) || !pos(stop)) return no(`${x.ticker} 지정가를 만들 수 없다`)
    const full = Math.floor(slotKRW / limit)
    if (full < 1) continue
    slots -= 1
    const qty = Math.min(full, Math.floor((limitKRW - used) / limit))
    if (qty < 1) continue // 노출 한도 — 자리는 쓴 것으로 센다(다른 종목으로 채우지 않는다)
    used += qty * limit
    orders.push({ rank: x.rank, ticker: x.ticker, name: x.name, market: x.market, price: x.price, limit, stop, qty })
  }
  return { orders, reason: orders.length ? null : '남은 한도로 살 수 있는 종목이 없다' }
}

/** 이 현금으로 살 수 있는 수량 — 현금 게이트(`executor.cashGate`)와 같은 식으로 센다. */
export function affordableQty(cash, limit) {
  if (!pos(cash)) return 0
  let q = Math.floor(cash / (limit * (1 + CASH_RESERVE_RATIO)))
  while (q > 0 && Math.ceil(q * limit * (1 + CASH_RESERVE_RATIO)) > cash) q -= 1
  return q
}

// ── 주문 닫기 · 시계 (R7 · R8) ─────────────────────────────────────────────

/** 이 전략의 단일가 주문(종가 매수·개장 전 매도)인가 — 주문·장부 줄이 같은 필드를 쓴다. */
export function isOvernight(x) {
  return x?.reason === REASON.OVERNIGHT_ENTRY || x?.reason === REASON.OVERNIGHT_OPEN
}

/**
 * 미확인 시간을 재기 시작하는 시각(epoch ms). 단일가 주문은 그 단일가가 열리기 전에 체결될 수 없다 — 접수 시각부터 재면
 * 마감 전에 거짓 경보가 나고, 개장 무렵 매도가 풀려 같은 것을 두 번 판다(F11). 다른 주문은 `from` 그대로다.
 */
export function pendingClockMs(po, from = po?.submittedAt) {
  const t = Date.parse(from)
  if (!Number.isFinite(t)) return t
  const d = new Date(t)
  if (po.reason === REASON.OVERNIGHT_ENTRY) return Math.max(t, kstMinuteMs(AUCTION_END_MIN, d))
  if (po.reason === REASON.OVERNIGHT_OPEN) return Math.max(t, kstMinuteMs(regularOpenMinutes(d), d))
  return t
}

/** 종가 매수를 KIS 체결 수량으로 닫아도 되는 때인가 — 주문한 날 15:35 부터(R7). */
export function nightSettleDue(po, nowMs) {
  const t = Date.parse(po?.submittedAt)
  return po?.reason === REASON.OVERNIGHT_ENTRY && Number.isFinite(t) && nowMs >= kstMinuteMs(SETTLE_FROM_MIN, new Date(t))
}

// ── 매도 (R8) ──────────────────────────────────────────────────────────────

/**
 * 개장 전에 팔 것. `waiting` = 기준 자산 확정을 기다리는 중.
 * 전날 매수의 정리(수량 확인)와 기준 자산 확정이 먼저지만, 개장 2분 전부터는 기다리지 않는다. 그때도 수량을 모르는 종목은 팔지 않는다.
 * @returns {{ sell: object[], unknown: object[] }} unknown = 산 수량을 아직 모르는 종목(알림 대상)
 */
export function nightSellTargets(positions, { nowMs, today, waiting }) {
  const none = { sell: [], unknown: [] }
  const open = kstMinuteMs(regularOpenMinutes(new Date(nowMs)), new Date(nowMs))
  if (nowMs < open - PRE_OPEN_MIN * 60_000 || nowMs >= open) return none
  const due = positions.filter((p) => isNightExit(p) && p.entryDate < today && p.qty > 0)
  const unknown = due.filter((p) => p.pendingOrder?.side === 'buy')
  if (nowMs < open - SELL_DEADLINE_MIN * 60_000 && (waiting || unknown.length > 0)) return none
  return { sell: due.filter((p) => !p.pendingOrder), unknown }
}

/** 보유 전량 시장가 매도 시그널 — 기존 청산 시그널에 사유만 바꾼다. */
export function nightSellSignal(p) {
  const sig = evaluateEodExit(p)
  return sig && { ...sig, type: REASON.OVERNIGHT_OPEN, reason: REASON.OVERNIGHT_OPEN }
}

/** 접수됐거나 접수됐을 수 있는 주문 줄의 KST 날짜들(읽을 수 없는 날짜는 null) — "오늘 이미 냈나" 를 장부로 센다. */
export function orderDays(rows, dryRun, match) {
  return rows
    .filter((r) => !!r?.dryRun === dryRun && (r?.event === undefined || r.event === 'ORDER_TIMEOUT') && match(r))
    .map((r) => {
      const t = Date.parse(r.ts)
      return Number.isFinite(t) ? kstParts(new Date(t)).isoDate : null
    })
}

/**
 * 오늘 이 종목의 매도를 이미 냈나(R8). KIS 가 **접수되지 않았다고 증명한 것**(`NOT_ACCEPTED` 로 풀린 줄)보다 앞선 매도는 세지 않는다 —
 * 그 종목의 그날 매도 주문이 0 건이라는 뜻이라 다시 팔아도 겹치지 않는다. ⛔ 증명 없이 풀린 것(조회 실패 등)까지 빼지 마라 — 두 번 팔 수 있다.
 */
export function soldToday(rows, { dryRun, ticker, today }) {
  const mine = (r) => r?.side === 'sell' && String(r.ticker) === String(ticker)
  const proof = rows.findLastIndex((r) => mine(r) && !!r.dryRun === dryRun && r.event === 'ORDER_UNCONFIRMED_TIMEOUT' && r.reasonCode === 'NOT_ACCEPTED')
  return orderDays(rows.slice(proof + 1), dryRun, mine).includes(today)
}

/** 산 수량을 더 기다리지 않고 기준 자산을 확정할 때인가 — 개장 3분 전부터(R8). */
export function nightBaseDue(nowMs) {
  const d = new Date(nowMs)
  return nowMs >= kstMinuteMs(regularOpenMinutes(d) - BASE_DEADLINE_MIN, d)
}

/** 전날(이전) 종가 매수가 아직 정리되지 않았나 — 산 수량을 모르는 포지션이다. */
export function isUnsettledNightBuy(p, today) {
  return p?.pendingOrder?.reason === REASON.OVERNIGHT_ENTRY && p.entryDate < today
}

/** 산 수량을 모르는 종가 매수의 주문 수량을 뺀 보유(R8 기준 자산) — 그 전부터 갖고 있던 몫은 남긴다. */
export function withoutUnsettledNightBuys(positions, today) {
  return positions.flatMap((p) => {
    if (!isUnsettledNightBuy(p, today)) return [p]
    const { pendingOrder, ...rest } = p
    const qty = p.qty - pendingOrder.qty
    return qty > 0 ? [{ ...rest, qty }] : []
  })
}
