#!/usr/bin/env node
/**
 * 트레이딩 엔진 데몬 — 장중 감시·집행 (docs/ARCHITECTURE.md §1, §2, §6, §9)
 *
 * 08:50 기동 → 15:40 종료. 이 사이 LLM 0토큰.
 * 매 tick(기본 5초)마다:
 *   1) pending 주문 체결 확인 (30s 주기)
 *   2) 보유 종목 리스크 판정 (10s 주기) — 손절·트레일링·익절
 *   3) 관심 종목 진입 판정 (60s 주기, 15:15 이전만)
 *
 * 안전장치:
 *   - PID lock: 중복 실행 방지 (§9.5)
 *   - --dry-run: 주문 전송 없이 전 로직 검증 (§9.7)
 *   - live 모드 명시적 경고
 *   - 가격 sanity check로 이상 시세 스킵 (§9.4)
 */

import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { canOpenNewPosition, isTradingDay, kstParts, marketPhase } from './calendar.mjs'
import { getPrice } from './kis/quote.mjs'
import {
  dailyLossExitSignals,
  evaluateEntry,
  evaluateHolding,
  isDailyLossBreached,
  priceIsSane,
} from './risk.mjs'
import {
  attachPending,
  executeSignal,
  hasPendingOrder,
  resolvePendingOrders,
} from './executor.mjs'
import { isConfigured as kakaoConfigured, sendText } from './notify/kakao.mjs'
import { buyMessage, sellMessage } from './notify/templates.mjs'
import { readJSON, statePath, writeJSON } from './state.mjs'

const DRY_RUN = process.argv.includes('--dry-run')
const ONCE = process.argv.includes('--once') // 1틱 후 종료. 검증 자동화 전용.
const MODE = (process.env.TRADING_MODE ?? 'paper').toLowerCase()
const POLL_HOLDING_SEC = Number(process.env.POLL_HOLDING_SEC ?? 10)
const POLL_WATCH_SEC = Number(process.env.POLL_WATCH_SEC ?? 60)
const MAX_DAILY_LOSS_PCT = Number(process.env.MAX_DAILY_LOSS_PCT ?? -5)
const RESOLVE_PENDING_SEC = 30
const TICK_SEC = 5

const PID_FILE = statePath('daemon.pid')
const POSITIONS_FILE = statePath('positions.json')
const REGIME_FILE = statePath('regime.json')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (msg) => process.stdout.write(`${new Date().toISOString()} ${msg}\n`)
const notifySafe = (msg) => sendText(msg).catch(() => ({ ok: false }))

// ---------- PID lock (§9.5) ----------

function acquireLock() {
  if (existsSync(PID_FILE)) {
    const existing = Number(readFileSync(PID_FILE, 'utf8'))
    if (Number.isFinite(existing) && existing !== process.pid) {
      try {
        process.kill(existing, 0) // 존재 확인만 (신호 X)
        throw new Error(`daemon 이미 실행 중 (pid ${existing}). state/daemon.pid 확인.`)
      } catch (e) {
        if (e.code !== 'ESRCH') throw e
        log(`stale lock 감지 (pid ${existing}), 재사용`)
      }
    }
  }
  writeFileSync(PID_FILE, String(process.pid), { mode: 0o600 })
  const release = () => {
    try {
      const pid = Number(readFileSync(PID_FILE, 'utf8'))
      if (pid === process.pid) unlinkSync(PID_FILE)
    } catch {
      /* noop */
    }
  }
  process.on('exit', release)
  process.on('SIGINT', () => {
    log('SIGINT — 종료')
    release()
    process.exit(0)
  })
  process.on('SIGTERM', () => {
    log('SIGTERM — 종료')
    release()
    process.exit(0)
  })
}

// ---------- 플랜 로드 ----------

function todayPlanPath() {
  const p = kstParts()
  const date = `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
  return statePath(`plan-${date}.json`)
}

function loadTodayPlan() {
  return readJSON(todayPlanPath())
}

// ---------- 시세 안전 조회 ----------

async function fetchPriceSafe(ticker) {
  try {
    return await getPrice(ticker)
  } catch (e) {
    log(`[${ticker}] 시세 조회 실패: ${e.message}`)
    return null
  }
}

// ---------- 상태 ----------

let lastHoldingTick = 0
let lastWatchTick = 0
let lastResolveTick = 0
let cashCheckFailStreak = 0 // 주문가능현금 조회 연속 실패
let entryFrozen = false // 신규 진입만 동결. 손절·익절 감시는 계속 돈다.
const insufficientCashNotified = new Set() // 현금 부족 카톡은 종목당 하루 1회
const invalidAmountNotified = new Set() // 주문금액 산출 실패 카톡도 종목당 하루 1회

// 일일 손실 청산 (§6.1-5, §9.2)
const DAILY_LOSS_EXIT_MAX_ATTEMPTS = 3 // §9.6 주문 실패 3회와 동일 수치
const DAILY_LOSS_EXIT_DEADLINE_SEC = 300 // 트립 후 5분

let dailyLossTripped = false // **영구 래치** — 어떤 경로에서도 false로 되돌리지 않는다
let dailyLossTrippedAt = 0 // epoch sec
let dailyLossSettledLogged = false // "청산 완료" 로그 1회
let dailyLossAlertSent = false // 미완료 경보 카톡 1회
const dailyLossExit = new Map() // ticker → { attempts }

// ---------- 메인 tick ----------

async function tick() {
  const now = Math.floor(Date.now() / 1000)
  const phase = marketPhase()

  if (phase === 'HOLIDAY') return
  if (phase === 'PRE_MARKET') return

  const positionsData = readJSON(POSITIONS_FILE) ?? { updatedAt: null, positions: [] }
  const regime = readJSON(REGIME_FILE) ?? { params: {} }
  const plan = loadTodayPlan()

  // 1) 미체결 주문 체결 확인 (30s)
  if (now - lastResolveTick >= RESOLVE_PENDING_SEC && positionsData.positions.some(hasPendingOrder)) {
    lastResolveTick = now
    try {
      // 배열에서 포지션을 제거하는 곳은 여기 한 곳뿐이다. 판정 루프들은 인덱스 순회 중
      // 길이를 바꾸지 않는다.
      const r = await resolvePendingOrders(positionsData.positions, { dryRun: DRY_RUN })
      positionsData.positions = r.positions
      if (r.resolved.length || r.removed.length) {
        positionsData.updatedAt = new Date().toISOString()
        writeJSON(POSITIONS_FILE, positionsData)
        log(
          `체결 반영 → 해제: ${r.resolved.join(', ') || '-'}` +
            (r.removed.length ? ` / 청산완료 제거: ${r.removed.join(', ')}` : ''),
        )
      }
    } catch (e) {
      // 조회 실패 시 pending을 임의로 닫지 않는다 — 미체결을 체결로 오인하면 재매도가 나간다.
      log(`체결 조회 실패: ${e.message}`)
    }
  }

  // 2) 보유 종목 리스크 판정 (10s)
  await maybeHoldingPass(positionsData, phase)

  // 3) 신규 진입 (60s, 15:15 이전)
  if (
    canOpenNewPosition() &&
    !dailyLossTripped &&
    !entryFrozen &&
    now - lastWatchTick >= POLL_WATCH_SEC &&
    plan?.candidates?.length
  ) {
    lastWatchTick = now
    for (const c of plan.candidates) {
      // 관심종목 한 바퀴가 limiter 때문에 수십 초 걸린다. 후보 1건마다 보유 감시 만기를
      // 확인해 손절 판정이 뒤로 밀리지 않게 한다 (§5.3 보유 감시 우선).
      await maybeHoldingPass(positionsData, phase)
      // 재검사는 반드시 이 **뒤**에 온다. 루프 내 유일한 트립 유발 지점이 maybeHoldingPass이고,
      // 앞에만 두면 같은 반복이 그대로 내려가 강제 청산 중에 매수 1건을 낸다(§6.1 우선순위).
      // canOpenNewPosition()도 다시 본다 — 인터리브로 루프가 수십 초 늘어나 15:15 컷오프를
      // 넘길 수 있는데, 틱 시작의 판정을 그대로 쓰면 마감 후 진입이 나간다(§6.3).
      if (entryFrozen || dailyLossTripped || !canOpenNewPosition()) break

      const q = await fetchPriceSafe(c.ticker)
      if (!q) continue
      if (!priceIsSane(q.price, q.previousClose)) continue
      // 매도 체결 처리로 positions 배열이 교체될 수 있어 매번 최신 상태로 판정한다.
      const portfolio = {
        positionsCount: positionsData.positions.length,
        holdings: positionsData.positions,
      }
      const sig = evaluateEntry(c, q.price, portfolio, regime.params)
      if (!sig) continue

      try {
        const result = await executeSignal(sig, { dryRun: DRY_RUN })
        // 현금 게이트에 막힌 경우: 주문이 나가지 않았으므로 포지션도 만들지 않는다.
        if (result.skipped) {
          handleEntrySkip(c, result)
          continue
        }
        cashCheckFailStreak = 0
        const { pending } = result
        const newPos = {
          ticker: c.ticker,
          name: c.name,
          qty: sig.qty,
          avgPrice: sig.market ? q.price : sig.price,
          entryDate: kstDate(),
          holdingDays: 0,
          strategyTag: c.strategyTag,
          stopLoss: c.stopLoss,
          takeProfit: c.takeProfit,
          trailingStop: c.trailingStop,
          lastPrice: q.price,
          pendingOrder: pending,
        }
        positionsData.positions.push(newPos)
        positionsData.updatedAt = new Date().toISOString()
        writeJSON(POSITIONS_FILE, positionsData)
        log(`[${c.ticker}] 진입 주문 전송 (${sig.qty}주 @ ${sig.market ? '시장가' : sig.price})`)
        notifySafe(
          buyMessage({
            ticker: c.ticker,
            name: c.name,
            price: sig.market ? q.price : sig.price,
            qty: sig.qty,
            strategyTag: c.strategyTag,
            regime: regime.regime,
            regimeConfidence: regime.confidence,
            rationale: c.rationale,
            stopLoss: c.stopLoss,
            tp1: c.takeProfit?.[0]
              ? { ...c.takeProfit[0], sellPct: c.takeProfit[0].sellPctOfPosition }
              : null,
            tp2: c.takeProfit?.[1],
            riskReward: c.riskReward,
            mode: MODE,
            ts: new Date(),
          }),
        )
      } catch (e) {
        log(`[${c.ticker}] 진입 주문 실패: ${e.message}`)
      }
    }
  }
}

/**
 * 보유 감시 한 바퀴. 주기(POLL_HOLDING_SEC)가 지났을 때만 돈다.
 *
 * 틱 시작뿐 아니라 **관심종목 루프 중간에서도** 호출된다. limiter가 초당 0.8건이라
 * 관심 15종목 한 바퀴가 19초쯤 걸리는데, 그동안 손절 판정이 통째로 굶기 때문이다(§5.3).
 * 시각을 인자로 받지 않고 매번 다시 읽는 이유도 같다 — 틱 시작 시각을 쓰면 루프 중간 호출이
 * 영원히 만기 판정을 통과하지 못한다.
 */
async function maybeHoldingPass(positionsData, phase) {
  if (phase !== 'REGULAR' && phase !== 'POST_AUCTION') return
  const now = Math.floor(Date.now() / 1000)
  if (now - lastHoldingTick < POLL_HOLDING_SEC) return
  lastHoldingTick = now
  let changed = false

  const nowSec = Math.floor(Date.now() / 1000)

  // 일일 손실 한도 — 임계 판정은 1회만 (§6.1-5)
  if (!dailyLossTripped && isDailyLossBreached(portfolioPnlPct(positionsData.positions), MAX_DAILY_LOSS_PCT)) {
    dailyLossTripped = true // 첫 청산 주문 전송보다 반드시 먼저 — 진입 게이트 3곳이 이 플래그를 본다
    dailyLossTrippedAt = nowSec
    const pnlPct = portfolioPnlPct(positionsData.positions)
    log(`⚠️ 일일 손실 한도 도달 (${pnlPct.toFixed(2)}%) — 전 포지션 시장가 청산`)
    notifySafe(
      `🚨 일일 손실 한도 도달 (${pnlPct.toFixed(2)}%)\n전 포지션 시장가 청산 + 당일 신규 진입 중단`,
    )
  }

  // 청산 진행 — 종료 플래그로 막지 않는다. 대상이 없으면 KIS 호출 0으로 즉시 반환한다.
  // (게이트로 막았더니 "완료" 오판정이 감시까지 함께 꺼버렸다.)
  if (dailyLossTripped) {
    changed = (await runDailyLossExit(positionsData, nowSec)) || changed
  }

  // 종목별 판정. **트립 중에도 계속 돈다** — qty가 체결로 줄고 0이면 포지션이 제거되므로,
  // 여기 남아 있다는 건 아직 팔 수량이 남았다는 뜻이다. 중복 매도는 pendingOrder 가드가 막는다
  // (청산 루프가 먼저 돌아 주문을 내고 pendingOrder를 붙인다).
  for (let i = 0; i < positionsData.positions.length; i++) {
    const p = positionsData.positions[i]
    if (p.qty <= 0) continue // 방어 — 정상 경로에선 제거되어 존재하지 않는다
    if (hasPendingOrder(p)) continue

    const q = await fetchPriceSafe(p.ticker)
    if (!q) continue
    if (!priceIsSane(q.price, q.previousClose)) {
      log(`[${p.ticker}] 가격 이상치 (${q.price} vs 전일 ${q.previousClose}) — 스킵`)
      continue
    }

    const { signal, patch } = evaluateHolding(p, q.price)
    if (patch) {
      positionsData.positions[i] = { ...p, ...patch, lastPrice: q.price }
      changed = true
    } else {
      positionsData.positions[i] = { ...p, lastPrice: q.price }
    }
    if (signal) {
      await executeSellSignal(signal, positionsData, {
        name: p.name,
        currentPrice: q.price,
        avgBuyPrice: p.avgPrice,
      })
      changed = true
    }
  }

  if (changed) {
    positionsData.updatedAt = new Date().toISOString()
    writeJSON(POSITIONS_FILE, positionsData)
  }
}

/**
 * 일일 손실 청산 시도. 트립된 동안 매 홀딩 패스마다 호출된다 — 종료 플래그로 막지 않는다.
 *
 * 완료 기준은 **주문 전송이 아니라 보유 잔량**이다. 전송을 기준으로 삼으면 미체결·부분체결이
 * 즉시 "완료"로 판정돼 잔량이 무감시로 남는다.
 * 미체결 주문이 있는 종목은 dailyLossExitSignals가 걸러내므로 attempts가 오르지 않는다
 * — **대기는 시도가 아니다.**
 *
 * @returns 주문을 1건이라도 전송했는지
 */
async function runDailyLossExit(positionsData, nowSec) {
  const givenUp = new Set()
  for (const [ticker, rec] of dailyLossExit) {
    if (rec.attempts >= DAILY_LOSS_EXIT_MAX_ATTEMPTS) givenUp.add(ticker)
  }

  let sent = false
  let newlyGivenUp = false
  for (const sig of dailyLossExitSignals(positionsData.positions, givenUp)) {
    const rec = dailyLossExit.get(sig.ticker) ?? { attempts: 0 }
    rec.attempts += 1
    dailyLossExit.set(sig.ticker, rec)
    // 전송 성공 후 재주문은 pendingOrder·qty가 막으므로 attempts를 되돌리지 않는다.
    if (await executeSellSignal(sig, positionsData, { name: findName(positionsData, sig.ticker) })) {
      sent = true
    } else if (rec.attempts >= DAILY_LOSS_EXIT_MAX_ATTEMPTS) {
      givenUp.add(sig.ticker)
      newlyGivenUp = true
      log(
        `[${sig.ticker}] 일일손실 청산 ${DAILY_LOSS_EXIT_MAX_ATTEMPTS}회 실패 — 재시도 포기 (손절·익절 감시는 계속)`,
      )
    }
  }

  // 대기 중인 종목도 미완료로 센다. 체결로 qty가 0이 되면 포지션 자체가 제거된다.
  const outstanding = positionsData.positions.filter((p) => p.qty > 0 && !givenUp.has(p.ticker))

  if (outstanding.length === 0 && givenUp.size === 0) {
    if (!dailyLossSettledLogged) {
      dailyLossSettledLogged = true
      log('일일손실 청산 완료 — 보유 잔량 0') // 개별 매도 카톡이 이미 나갔으므로 알림 없음
    }
    return sent
  }

  // 데드라인은 절차를 끝내지 않는다 — 사실을 알릴 뿐이다. 이후에도 재시도와 감시는 계속된다.
  const overdue = nowSec - dailyLossTrippedAt >= DAILY_LOSS_EXIT_DEADLINE_SEC
  if (!dailyLossAlertSent && (newlyGivenUp || overdue)) {
    dailyLossAlertSent = true
    const tickers = [...new Set([...outstanding.map((p) => p.ticker), ...givenUp])].join(', ')
    log(`⚠️ 일일손실 청산 미완료 — 미청산: ${tickers} (대기 ${outstanding.length} / 포기 ${givenUp.size})`)
    notifySafe(
      `⚠️ 일일손실 청산 미완료\n미청산: ${tickers} (대기 ${outstanding.length} / 재시도포기 ${givenUp.size})\n` +
        '손절·익절 감시는 계속됩니다. 수동 확인이 필요합니다.',
    )
  }
  return sent
}

/** 현금 게이트에 막힌 진입 처리. 포지션·카톡·positions.json 어느 것도 건드리지 않는다. */
function handleEntrySkip(candidate, result) {
  // 계획·시그널 결함(수량/가격 이상). API는 멀쩡하므로 조회 실패 스트릭을 건드리지 않는다.
  // 다만 로그만 남기면 60초마다 영원히 조용히 반복되므로 종목당 1회는 알린다.
  if (result.reason === 'INVALID_ORDER_AMOUNT') {
    log(`[${candidate.ticker}] 진입 스킵 — ${result.detail}`)
    if (!invalidAmountNotified.has(candidate.ticker)) {
      invalidAmountNotified.add(candidate.ticker)
      notifySafe(
        `⚠️ ${candidate.name}(${candidate.ticker}) 진입 불가 — 주문금액 산출 실패\n` +
          `계획의 수량·가격을 확인하세요: ${result.detail}`,
      )
    }
    return
  }

  if (result.reason === 'INSUFFICIENT_CASH') {
    const { needed, orderableCash } = result.detail ?? {}
    cashCheckFailStreak = 0 // 조회가 성공했다는 증거 — 흩어진 실패로 동결되지 않게 리셋
    log(`[${candidate.ticker}] 현금 부족 — 진입 스킵 (필요 ${needed}원 / 주문가능 ${orderableCash}원)`)
    // 60초마다 재판정되므로 카톡은 종목당 하루 1회로 억제한다.
    if (!insufficientCashNotified.has(candidate.ticker)) {
      insufficientCashNotified.add(candidate.ticker)
      notifySafe(
        `💸 ${candidate.name}(${candidate.ticker}) 진입 보류 — 주문가능현금 부족\n` +
          `필요 ${Number(needed).toLocaleString('ko-KR')}원 / 가용 ${Number(orderableCash).toLocaleString('ko-KR')}원`,
      )
    }
    return // 현금 부족은 정상 응답이므로 조회 실패 카운터에 넣지 않는다
  }

  cashCheckFailStreak += 1
  log(
    `[${candidate.ticker}] 주문가능현금 조회 실패(${cashCheckFailStreak}회 연속) — 진입 스킵: ${result.detail}`,
  )
  if (cashCheckFailStreak >= 3 && !entryFrozen) {
    entryFrozen = true
    log('⚠️ 주문가능현금 조회 3회 연속 실패 — 당일 신규 진입 동결 (보유 감시는 계속)')
    notifySafe('⚠️ 주문가능현금 조회 3회 연속 실패 — 신규 진입 중단. 보유 감시는 계속됩니다.')
  }
}

/** @returns 주문 전송 성공 여부. 일일손실 청산이 재시도 판단에 쓴다. */
async function executeSellSignal(sig, positionsData, ctx) {
  try {
    const result = await executeSignal(sig, { dryRun: DRY_RUN })
    const { pending } = result
    // 매도는 현금 게이트를 거치지 않으므로 도달하지 않는 경로지만, attachPending(null)이
    // 기존 pendingOrder를 지워 멱등성 가드를 무력화하므로 막아 둔다.
    if (result.skipped || !pending) {
      log(`[${sig.ticker}] 매도 주문 미전송 (${result.reason ?? 'pending 없음'})`)
      return false
    }
    positionsData.positions = attachPending(positionsData.positions, sig.ticker, pending)
    log(
      `[${sig.ticker}] 매도 주문 전송 (${sig.qty}주 ${sig.market ? '시장가' : `@${sig.price}`}) reason=${sig.reason}`,
    )
    const realizedPnl =
      ctx.avgBuyPrice != null && ctx.currentPrice != null
        ? (ctx.currentPrice - ctx.avgBuyPrice) * sig.qty
        : null
    const realizedPnlPct =
      ctx.avgBuyPrice != null && ctx.currentPrice != null
        ? ((ctx.currentPrice - ctx.avgBuyPrice) / ctx.avgBuyPrice) * 100
        : null
    notifySafe(
      sellMessage({
        ticker: sig.ticker,
        name: ctx.name,
        price: sig.market ? ctx.currentPrice : sig.price,
        qty: sig.qty,
        reason: sig.reason,
        strategyTag: sig.strategyTag,
        realizedPnl,
        realizedPnlPct,
        avgBuyPrice: ctx.avgBuyPrice,
        mode: MODE,
        ts: new Date(),
      }),
    )
    return true
  } catch (e) {
    log(`[${sig.ticker}] 매도 주문 실패: ${e.message}`)
    return false
  }
}

// ---------- helpers ----------

function portfolioPnlPct(positions) {
  let total = 0
  let unreal = 0
  for (const p of positions) {
    const bought = p.avgPrice * p.qty
    const now = (p.lastPrice ?? p.avgPrice) * p.qty
    total += bought
    unreal += now - bought
  }
  return total > 0 ? (unreal / total) * 100 : 0
}

function findName(positionsData, ticker) {
  return positionsData.positions.find((p) => p.ticker === ticker)?.name
}

function kstDate() {
  const p = kstParts()
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
}

// ---------- 메인 ----------

async function main() {
  log(`자동매매 엔진 시작 (mode=${MODE}, dryRun=${DRY_RUN}, tick=${TICK_SEC}s)`)
  if (MODE === 'live') log('⚠️  TRADING_MODE=live — 실전 주문이 나갑니다!')
  // 카톡은 데몬의 유일한 대사용자 채널이다. 미설정이면 하루치 알림이 조용히 사라지므로 기동 시 알린다.
  log(
    kakaoConfigured()
      ? '카카오 알림: 사용 가능'
      : '⚠️  카카오 알림: 미설정 — 매매 알림이 발송되지 않습니다 (.env의 KAKAO_* 확인)',
  )
  acquireLock()

  while (true) {
    const tickStart = Date.now()
    try {
      await tick()
    } catch (e) {
      log(`tick 예외: ${e instanceof Error ? e.stack : String(e)}`)
    }

    if (ONCE) {
      log('--once — 1틱 후 종료')
      break
    }

    // 15:40 이후 종료 (평일에만; 휴장일에는 즉시 재확인 후 계속 대기)
    if (isTradingDay()) {
      const { hh, mm } = kstParts()
      if (hh * 100 + mm >= 1540) {
        log('15:40 도달 — 데몬 종료')
        break
      }
    }

    // 틱 자체가 이미 수 초~수십 초 걸린다(limiter 대기). 고정 5초를 더 자면 손절 감지가
    // 그만큼 늦어지므로 소요 시간을 뺀 만큼만 쉰다.
    await sleep(Math.max(0, TICK_SEC * 1000 - (Date.now() - tickStart)))
  }
  process.exit(0)
}

// import만으로 주문 루프가 기동하면 live 모드에서 실주문 사고로 직결된다(실제 사고 이력 있음).
// 로드 검증은 이 가드 덕에 안전하고, 동작 확인은 --dry-run/--once로 한다.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    log(`fatal: ${e instanceof Error ? e.stack : String(e)}`)
    process.exit(1)
  })
}
