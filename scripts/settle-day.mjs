#!/usr/bin/env node
/**
 * 장후 정산 + 프론트 스냅샷 (docs/ARCHITECTURE.md §7.3 장후요약, §11)
 *
 * 흐름:
 *   1) state/trades.jsonl 에서 오늘 체결만 집계 (매수/매도, 실현손익 대략치)
 *   2) state/positions.json 현재 보유 요약
 *   3) state/regime.json + state/plan-YYYY-MM-DD.json 병합
 *   4) frontend/public/state/snapshot.json 으로 저장 (Vercel 대시보드가 읽음)
 *
 * 스냅샷 정책 (§11):
 *   - 계좌번호·예수금 절대액 등 민감정보 제외
 *   - 손익은 절대액 아니라 %로만
 *
 * 사용:
 *   node --env-file=.env scripts/settle-day.mjs [--date YYYY-MM-DD]
 */

import { mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { kstParts } from '../engine/calendar.mjs'
import { readJSON, readJSONL, statePath } from '../engine/state.mjs'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const SNAPSHOT_DIR = join(ROOT, 'frontend', 'public', 'state')
const SNAPSHOT_FILE = join(SNAPSHOT_DIR, 'snapshot.json')

function todayKstIso() {
  const p = kstParts()
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
}

const args = process.argv.slice(2)
const dateArg = (() => {
  const i = args.indexOf('--date')
  return i >= 0 ? args[i + 1] : null
})()
const targetDate = dateArg || todayKstIso()

// ---------- 데이터 로드 ----------

const trades = readJSONL(statePath('trades.jsonl'))
const positionsData = readJSON(statePath('positions.json')) ?? { positions: [] }
const regime = readJSON(statePath('regime.json')) ?? null
const plan = readJSON(statePath(`plan-${targetDate}.json`))

// 오늘 체결만
const todaysTrades = trades.filter((t) => {
  if (!t.ts) return false
  return t.ts.slice(0, 10) === targetDate
})

// ---------- 실현손익 집계 ----------
// FILL_CONFIRMED.realizedPnl(executor.applyPendingFill이 기록)을 진실 원천으로 삼는다.
// 데몬의 daemon.restoreRealizedToday와 동일한 원천 — 대시보드와 카톡·데몬 로그가
// 어긋나지 않게 한다. BUY 트레이드 재계산 방식(옛 근사치)은 부분체결·평단 갱신·취소가
// 얽힌 경로에서 데몬 계산값과 어긋난다.
//
// realizedPnl === null(체결가 불명) 건은 % 계산에서 제외하고 unpricedSellCount로 표기한다.
// 낙관치로 메우지 않는다.

function estimateRealized() {
  let realizedTotal = 0
  let realizedBase = 0 // 취득원가 합(SELL 체결 기준). 카톡 장후요약의 계좌자산 분모와는 다르다 — 표기 시 유의.
  let unpricedSellCount = 0
  let sellFillCount = 0
  for (const t of todaysTrades) {
    if (t.event !== 'FILL_CONFIRMED') continue
    if (t.side !== 'sell') continue // BUY는 realizedPnl=0이라 합산해도 무해하지만 base 산정에서 배제
    sellFillCount += 1
    if (t.realizedPnl === null || t.realizedPnl === undefined) {
      unpricedSellCount += 1
      continue
    }
    if (!Number.isFinite(t.realizedPnl)) continue
    realizedTotal += t.realizedPnl
    // 취득원가 = avgPrice × filledQty. executor.applyPendingFill이 두 값 모두 기록한다.
    const base = Number(t.avgPrice) * Number(t.filledQty)
    if (Number.isFinite(base) && base > 0) realizedBase += base
  }
  return {
    realizedPnlKRW: Math.round(realizedTotal),
    realizedPnlPct: realizedBase > 0 ? Number(((realizedTotal / realizedBase) * 100).toFixed(2)) : 0,
    realizedBaseKRW: Math.round(realizedBase),
    unpricedSellCount,
    sellFillCount,
  }
}

// ---------- 포지션 요약 (민감정보 제외) ----------

function positionSummary() {
  const rows = (positionsData.positions ?? []).map((p) => {
    const last = p.lastPrice ?? p.avgPrice
    const unrealizedPct = p.avgPrice ? Number((((last - p.avgPrice) / p.avgPrice) * 100).toFixed(2)) : null
    return {
      ticker: p.ticker,
      name: p.name,
      qty: p.qty,
      avgPrice: p.avgPrice,
      lastPrice: last,
      unrealizedPct,
      holdingDays: p.holdingDays ?? 0,
      strategyTag: p.strategyTag ?? null,
      stopLoss: p.stopLoss?.price ?? null,
      tp1: p.takeProfit?.[0]?.price ?? null,
      tp2: p.takeProfit?.[1]?.price ?? null,
      trailingActive: !!p.trailingStop?.active,
      eodExit: p.eodExit ?? null,
    }
  })
  const totalUnreal = rows.reduce((s, r) => s + (r.unrealizedPct ?? 0) * (r.avgPrice ?? 0) * (r.qty ?? 0), 0)
  const totalBase = rows.reduce((s, r) => s + (r.avgPrice ?? 0) * (r.qty ?? 0), 0)
  return {
    positions: rows,
    totalUnrealizedPct: totalBase > 0 ? Number((totalUnreal / totalBase).toFixed(2)) : 0,
    positionsCount: rows.length,
  }
}

// ---------- 조립 ----------

const realized = estimateRealized()
const pos = positionSummary()

const snapshot = {
  date: targetDate,
  generatedAt: new Date().toISOString(),
  mode: (process.env.TRADING_MODE ?? 'paper').toLowerCase(),
  regime: regime
    ? { regime: regime.regime, confidence: regime.confidence, evidence: regime.evidence ?? [] }
    : null,
  portfolio: {
    positionsCount: pos.positionsCount,
    totalUnrealizedPct: pos.totalUnrealizedPct,
    // todayRealizedPnlPct의 분모는 취득원가 합(realizedBase)이다.
    // 카톡 장후요약(eodSummary)의 분모는 계좌 전체(baseEquityKRW) 기준이라 두 지표의
    // 절대값 크기가 다를 수 있다. 데몬 로그의 실현손익(원)은 realizedPnlKRW와 정확히 일치.
    todayRealizedPnlPct: realized.realizedPnlPct,
    todayRealizedPnlKRW: realized.realizedPnlKRW,
    todayRealizedBaseKRW: realized.realizedBaseKRW,
    // 체결가 불명(applyPendingFill의 realizedPnl === null) 건수. 대시보드에서 % 신뢰도
    // 힌트로 쓴다 — 이 값이 크면 표기 %가 실체결과 어긋날 수 있다는 뜻.
    unpricedSellCount: realized.unpricedSellCount,
    todayTradeCount: todaysTrades.filter((t) => !t.event).length,
  },
  positions: pos.positions,
  todayTrades: todaysTrades
    .filter((t) => !t.event)
    .map((t) => ({
      time: t.ts?.slice(11, 19) ?? null,
      ticker: t.ticker,
      side: t.side,
      qty: t.qty,
      price: t.price,
      reason: t.reason,
      strategyTag: t.strategyTag ?? null,
      dryRun: !!t.dryRun,
    })),
  watchlist: (plan?.candidates ?? []).map((c) => ({
    ticker: c.ticker,
    name: c.name,
    strategyTag: c.strategyTag ?? null,
    conviction: c.conviction ?? null,
  })),
  disclaimer: '본 정보는 자동매매 시스템의 스냅샷으로 투자 자문이 아닙니다.',
}

// ---------- 저장 (원자적) ----------

mkdirSync(SNAPSHOT_DIR, { recursive: true })
const tmp = `${SNAPSHOT_FILE}.tmp`
writeFileSync(tmp, JSON.stringify(snapshot, null, 2))
renameSync(tmp, SNAPSHOT_FILE)

console.log(`✅ 스냅샷 저장: ${SNAPSHOT_FILE}`)
console.log(`   국면: ${snapshot.regime?.regime ?? '-'}`)
console.log(`   보유: ${snapshot.portfolio.positionsCount}종목, 미실현 ${snapshot.portfolio.totalUnrealizedPct}%`)
console.log(
  `   오늘 실현: ${snapshot.portfolio.todayRealizedPnlPct}% ` +
    `(${snapshot.portfolio.todayRealizedPnlKRW.toLocaleString('ko-KR')}원, ` +
    `${snapshot.portfolio.todayTradeCount}건 체결` +
    (snapshot.portfolio.unpricedSellCount ? `, 체결가불명 ${snapshot.portfolio.unpricedSellCount}건 제외` : '') +
    `)`,
)
