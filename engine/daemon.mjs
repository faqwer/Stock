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

import { canOpenNewPosition, isTradingDay, kstParts, marketPhase } from './calendar.mjs'
import { getPrice } from './kis/quote.mjs'
import {
  evaluateDailyLoss,
  evaluateEntry,
  evaluateHolding,
  priceIsSane,
} from './risk.mjs'
import {
  attachPending,
  clearPending,
  executeSignal,
  hasPendingOrder,
  resolvePendingOrders,
} from './executor.mjs'
import { sendText } from './notify/kakao.mjs'
import { buyMessage, sellMessage } from './notify/templates.mjs'
import { readJSON, statePath, writeJSON } from './state.mjs'

const DRY_RUN = process.argv.includes('--dry-run')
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
let dailyLossTripped = false // 하루 1회 트립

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
      const { resolved } = await resolvePendingOrders(positionsData.positions, { dryRun: DRY_RUN })
      for (const t of resolved) positionsData.positions = clearPending(positionsData.positions, t)
      if (resolved.length) {
        positionsData.updatedAt = new Date().toISOString()
        writeJSON(POSITIONS_FILE, positionsData)
        log(`체결 확인 → pending 해제: ${resolved.join(', ')}`)
      }
    } catch (e) {
      log(`체결 조회 실패: ${e.message}`)
    }
  }

  // 정규장/장마감 동시호가: 보유 종목 리스크 판정 (10s)
  if (
    (phase === 'REGULAR' || phase === 'POST_AUCTION') &&
    now - lastHoldingTick >= POLL_HOLDING_SEC
  ) {
    lastHoldingTick = now
    let changed = false

    // 2a) 일일 손실 한도 (§6.1-5)
    if (!dailyLossTripped) {
      const pnlPct = portfolioPnlPct(positionsData.positions)
      const liquidations = evaluateDailyLoss(pnlPct, MAX_DAILY_LOSS_PCT, positionsData.positions)
      if (liquidations.length) {
        dailyLossTripped = true
        log(`⚠️ 일일 손실 한도 도달 (${pnlPct.toFixed(2)}%) — 전 포지션 시장가 청산`)
        for (const sig of liquidations) {
          await executeSellSignal(sig, positionsData, { name: findName(positionsData, sig.ticker) })
        }
        changed = true
      }
    }

    // 2b) 종목별 판정
    for (let i = 0; i < positionsData.positions.length; i++) {
      const p = positionsData.positions[i]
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

  // 3) 신규 진입 (60s, 15:15 이전)
  if (
    canOpenNewPosition() &&
    !dailyLossTripped &&
    now - lastWatchTick >= POLL_WATCH_SEC &&
    plan?.candidates?.length
  ) {
    lastWatchTick = now
    const portfolio = {
      positionsCount: positionsData.positions.length,
      holdings: positionsData.positions,
    }
    for (const c of plan.candidates) {
      const q = await fetchPriceSafe(c.ticker)
      if (!q) continue
      if (!priceIsSane(q.price, q.previousClose)) continue
      const sig = evaluateEntry(c, q.price, portfolio, regime.params)
      if (!sig) continue

      try {
        const { pending } = await executeSignal(sig, { dryRun: DRY_RUN })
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
        portfolio.positionsCount += 1
        portfolio.holdings.push(newPos)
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

async function executeSellSignal(sig, positionsData, ctx) {
  try {
    const { pending } = await executeSignal(sig, { dryRun: DRY_RUN })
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
  } catch (e) {
    log(`[${sig.ticker}] 매도 주문 실패: ${e.message}`)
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
  acquireLock()

  while (true) {
    try {
      await tick()
    } catch (e) {
      log(`tick 예외: ${e instanceof Error ? e.stack : String(e)}`)
    }

    // 15:40 이후 종료 (평일에만; 휴장일에는 즉시 재확인 후 계속 대기)
    if (isTradingDay()) {
      const { hh, mm } = kstParts()
      if (hh * 100 + mm >= 1540) {
        log('15:40 도달 — 데몬 종료')
        break
      }
    }

    await sleep(TICK_SEC * 1000)
  }
  process.exit(0)
}

main().catch((e) => {
  log(`fatal: ${e instanceof Error ? e.stack : String(e)}`)
  process.exit(1)
})
