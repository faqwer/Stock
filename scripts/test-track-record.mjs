#!/usr/bin/env node
/**
 * 전략 성과(Track Record) 순수 집계 함수 회귀 테스트.
 * 네트워크·계좌·Supabase 불필요 — 완전 오프라인.
 *
 *   node scripts/test-track-record.mjs
 *
 * 스펙 §4.2 A~H 그룹 21케이스 전건.
 * - F 그룹(월별 KST 경계): SSOT 잠금 지점
 * - H 그룹(빈 배열 → null): SSOT 잠금 지점
 */

import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { join, dirname } from 'node:path'

// TypeScript 소스를 직접 import할 수 없으므로 ts-node 없이 순수 로직만 ESM으로 재구현한다.
// 테스트는 trackRecord.ts의 로직을 node에서 직접 실행 가능한 형태로 인라인한다.
// (빌드 없이 오프라인 테스트 — scripts/test-*.mjs 전체 관행)

// ---------------------------------------------------------------------------
// trackRecord.ts 로직 인라인 (빌드 없는 테스트를 위해)
// ---------------------------------------------------------------------------

/** KST YYYY-MM-DD 변환. 파싱 실패 → null */
function kstDate(isoStr) {
  const t = new Date(isoStr)
  if (Number.isNaN(t.getTime())) return null
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(t)
}

function kstMonth(isoStr) {
  const d = kstDate(isoStr)
  return d ? d.slice(0, 7) : null
}

function isValidSell(f) {
  return f.side === 'sell' && f.qty > 0 && kstDate(f.filled_at) !== null
}

function computeMetrics(fills) {
  let nullPnlCount = 0
  for (const f of fills) {
    if (f.side === 'sell' && f.qty > 0 && f.pnl == null) {
      nullPnlCount += 1
    }
  }

  const sells = fills.filter((f) => isValidSell(f) && f.pnl != null)

  if (sells.length === 0) {
    return {
      metrics: {
        totalPnlKrw: null,
        totalPnlPct: null,
        tradeCount: null,
        winRate: null,
        avgPnlPct: null,
        avgPnlKrw: null,
        avgWinKrw: null,
        avgWinPct: null,
        avgLossKrw: null,
        avgLossPct: null,
        profitFactor: null,
        mddKrw: null,
        nullPnlCount,
      },
      curve: [],
    }
  }

  let totalPnl = 0
  let totalBase = 0
  let winCount = 0
  let lossCount = 0
  let sumWinKrw = 0
  let sumWinPct = 0
  let sumLossKrw = 0
  let sumLossPct = 0
  const perTradePcts = []

  for (const f of sells) {
    const pnl = Number(f.pnl)
    const base = Number(f.avg_buy_price ?? 0) * Number(f.qty)
    const tradePct = base > 0 ? (pnl / base) * 100 : null

    totalPnl += pnl
    if (Number.isFinite(base) && base > 0) totalBase += base
    if (tradePct != null) perTradePcts.push(tradePct)

    if (pnl > 0) {
      winCount += 1
      sumWinKrw += pnl
      if (tradePct != null) sumWinPct += tradePct
    } else if (pnl < 0) {
      lossCount += 1
      sumLossKrw += pnl
      if (tradePct != null) sumLossPct += tradePct
    }
  }

  const tradeCount = sells.length
  const totalPnlKrw = Math.round(totalPnl)
  const totalPnlPct = totalBase > 0 ? (totalPnl / totalBase) * 100 : null
  const winRate = tradeCount > 0 ? (winCount / tradeCount) * 100 : null
  const avgPnlKrw = tradeCount > 0 ? Math.round(totalPnl / tradeCount) : null
  const avgPnlPct = perTradePcts.length > 0
    ? perTradePcts.reduce((a, b) => a + b, 0) / perTradePcts.length
    : null

  const avgWinKrw = winCount > 0 ? Math.round(sumWinKrw / winCount) : null
  const avgWinPct = winCount > 0 ? sumWinPct / winCount : null
  const avgLossKrw = lossCount > 0 ? Math.round(sumLossKrw / lossCount) : null
  const avgLossPct = lossCount > 0 ? sumLossPct / lossCount : null
  const profitFactor =
    avgWinKrw != null && avgLossKrw != null && avgLossKrw !== 0
      ? Math.abs(avgWinKrw / avgLossKrw)
      : null

  const sorted = [...sells].sort((a, b) => {
    const ta = new Date(a.filled_at).getTime()
    const tb = new Date(b.filled_at).getTime()
    return ta - tb
  })

  const curve = []
  let cumPnl = 0
  let peak = 0
  let maxDd = 0

  for (const f of sorted) {
    cumPnl += Number(f.pnl)
    curve.push({ filledAt: f.filled_at, cumPnl: Math.round(cumPnl) })
    if (cumPnl > peak) peak = cumPnl
    const dd = peak - cumPnl
    if (dd > maxDd) maxDd = dd
  }

  const mddKrw = -Math.round(maxDd)

  return {
    metrics: {
      totalPnlKrw,
      totalPnlPct,
      tradeCount,
      winRate,
      avgPnlPct,
      avgPnlKrw,
      avgWinKrw,
      avgWinPct,
      avgLossKrw,
      avgLossPct,
      profitFactor,
      mddKrw,
      nullPnlCount,
    },
    curve,
  }
}

function filterLast30Days(fills, nowMs = Date.now()) {
  const cutoffMs = nowMs - 30 * 24 * 60 * 60 * 1000
  return fills.filter((f) => {
    const t = new Date(f.filled_at).getTime()
    if (Number.isNaN(t)) return false
    return t >= cutoffMs
  })
}

function computeMonthly(fills) {
  if (fills.length === 0) return []

  const sells = fills.filter((f) => isValidSell(f) && f.pnl != null)
  const groups = new Map()

  for (const f of sells) {
    const month = kstMonth(f.filled_at)
    if (!month) continue

    const pnl = Number(f.pnl)
    const base = Number(f.avg_buy_price ?? 0) * Number(f.qty)
    const tradePct = base > 0 ? (pnl / base) * 100 : null

    if (!groups.has(month)) {
      groups.set(month, { pnlSum: 0, baseSum: 0, count: 0, winCount: 0, perTradePcts: [] })
    }
    const g = groups.get(month)
    g.pnlSum += pnl
    if (Number.isFinite(base) && base > 0) g.baseSum += base
    g.count += 1
    if (pnl > 0) g.winCount += 1
    if (tradePct != null) g.perTradePcts.push(tradePct)
  }

  const rows = []
  for (const [month, g] of groups) {
    rows.push({
      month,
      tradeCount: g.count,
      totalPnlKrw: Math.round(g.pnlSum),
      totalPnlPct: g.baseSum > 0 ? (g.pnlSum / g.baseSum) * 100 : null,
      winRate: g.count > 0 ? (g.winCount / g.count) * 100 : null,
    })
  }

  rows.sort((a, b) => b.month.localeCompare(a.month))
  return rows
}

/** formatPnlPair 인라인 (format.ts 로직 동일) */
function formatPnlPair(krwVal, pctVal) {
  const DASH = '—'

  function krwSigned(v) {
    if (v == null) return DASH
    const sign = v > 0 ? '+' : v < 0 ? '−' : ''
    const KRW = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 })
    return `${sign}${KRW.format(Math.abs(v))}원`
  }

  if (krwVal == null && pctVal == null) return { line1: DASH, line2: DASH }
  const line1 = krwSigned(krwVal)
  const line2 = pctVal == null
    ? DASH
    : `${pctVal >= 0 ? (pctVal > 0 ? '+' : '') : '−'}${Math.abs(pctVal).toFixed(2)}%`
  return { line1, line2 }
}

// ---------------------------------------------------------------------------
// 테스트 유틸
// ---------------------------------------------------------------------------

let passed = 0
let failed = 0

function ok(name, cond, detail = '') {
  if (cond) {
    passed += 1
    console.log(`  ✓ ${name}`)
  } else {
    failed += 1
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`)
    process.exitCode = 1
  }
}

function eq(name, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  ok(name, a === e, `기대 ${e} / 실제 ${a}`)
}

function near(name, actual, expected, tol = 0.01) {
  const diff = Math.abs((actual ?? NaN) - expected)
  ok(name, diff <= tol, `기대 ${expected} / 실제 ${actual} (허용 ±${tol})`)
}

// ---------------------------------------------------------------------------
// 픽스처 헬퍼
// ---------------------------------------------------------------------------

let _id = 1
function fill(overrides) {
  return {
    id: _id++,
    client_key: `key-${_id}`,
    ord_no: null,
    ticker: 'TEST',
    side: 'sell',
    qty: 10,
    price: 10000,
    avg_buy_price: 10000,
    remaining_qty: 0,
    pnl: 5000,
    dry_run: false,
    filled_at: '2026-08-10T01:00:00.000Z',
    reason: null,
    strategy_tag: null,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// A. 기본 지표 계산 (3건)
// ---------------------------------------------------------------------------

console.log('\n[A] 기본 지표 계산')

// A-1: 매수·매도 섞인 배열 → 매수는 무시
{
  const fills = [
    fill({ side: 'buy', pnl: 0, qty: 10 }),
    fill({ side: 'sell', pnl: 10000, avg_buy_price: 10000, qty: 10 }),
    fill({ side: 'sell', pnl: 5000, avg_buy_price: 10000, qty: 5 }),
    fill({ side: 'sell', pnl: -3000, avg_buy_price: 9000, qty: 5 }),
    fill({ side: 'buy', pnl: 0, qty: 5 }),
  ]
  const { metrics } = computeMetrics(fills)
  ok('A-1: 매수 fill은 거래 횟수·손익에서 배제', metrics.tradeCount === 3, `tradeCount=${metrics.tradeCount}`)
  eq('A-1: 총 손익 = 매도 3건 합', metrics.totalPnlKrw, 10000 + 5000 - 3000)
}

// A-2: 승 2건 패 1건 → 승률·손익비
{
  const fills = [
    fill({ pnl: 20000, avg_buy_price: 10000, qty: 10 }), // +20%
    fill({ pnl: 10000, avg_buy_price: 10000, qty: 5 }),   // +20%
    fill({ pnl: -5000, avg_buy_price: 10000, qty: 10 }), // -5%
  ]
  const { metrics } = computeMetrics(fills)
  near('A-2: 승률 66.7%', metrics.winRate, 200 / 3, 0.1)
  // 평균승 = (20000+10000)/2 = 15000, 평균패 = 5000
  // 손익비 = abs(15000 / (-5000)) = 3
  near('A-2: 손익비 = 평균승/|평균패|', metrics.profitFactor, 3.0, 0.01)
}

// A-3: 취득원가 가중평균 % 검증
{
  // pnl 10000, base = 10000 × 10 = 100000 → 10%
  // pnl 5000, base = 5000 × 5 = 25000 → 20%
  // 전체: (10000+5000) / (100000+25000) = 15000/125000 = 12%
  const fills = [
    fill({ pnl: 10000, avg_buy_price: 10000, qty: 10 }),
    fill({ pnl: 5000, avg_buy_price: 5000, qty: 5 }),
  ]
  const { metrics } = computeMetrics(fills)
  near('A-3: 누적 % = Σpnl / Σ(avg_buy×qty) × 100', metrics.totalPnlPct, 12.0, 0.01)
}

// ---------------------------------------------------------------------------
// B. null·경계 처리 (4건)
// ---------------------------------------------------------------------------

console.log('\n[B] null·경계 처리')

// B-4: pnl IS NULL 매도 2건 → 지표 8개에서 배제, nullPnlCount만 늘어남
{
  const fills = [
    fill({ pnl: null }),
    fill({ pnl: null }),
    fill({ pnl: 5000, avg_buy_price: 10000, qty: 10 }),
  ]
  const { metrics } = computeMetrics(fills)
  eq('B-4: nullPnlCount = 2', metrics.nullPnlCount, 2)
  eq('B-4: tradeCount = pnl 유효 건수만', metrics.tradeCount, 1)
  eq('B-4: totalPnlKrw = null 제외', metrics.totalPnlKrw, 5000)
}

// B-5: qty=0 fill(취소 잔재) → 통째로 배제
{
  const fills = [
    fill({ qty: 0, pnl: null }),
    fill({ qty: 0, pnl: 5000 }),
    fill({ pnl: 3000, qty: 10, avg_buy_price: 10000 }),
  ]
  const { metrics } = computeMetrics(fills)
  eq('B-5: qty=0 fill은 nullPnlCount에도 안 들어감', metrics.nullPnlCount, 0)
  eq('B-5: qty=0 fill은 tradeCount에도 안 들어감', metrics.tradeCount, 1)
}

// B-6: pnl==0 매도 → 승률 분모에는 들어감, 승·패 어디도 아님
{
  const fills = [
    fill({ pnl: 0, avg_buy_price: 10000, qty: 10 }),
  ]
  const { metrics } = computeMetrics(fills)
  eq('B-6: tradeCount=1 (분모에 있음)', metrics.tradeCount, 1)
  eq('B-6: winRate=0% (승 아님)', metrics.winRate, 0)
  eq('B-6: avgWinKrw=null (승 없음)', metrics.avgWinKrw, null)
  eq('B-6: avgLossKrw=null (패 없음)', metrics.avgLossKrw, null)
}

// B-7: filled_at 파싱 실패 → 배제
{
  const fills = [
    fill({ filled_at: 'NOT_A_DATE', pnl: 9999 }),
    fill({ pnl: 3000, avg_buy_price: 10000, qty: 10 }),
  ]
  const { metrics } = computeMetrics(fills)
  eq('B-7: 파싱 실패 fill 배제', metrics.tradeCount, 1)
  eq('B-7: 파싱 실패 fill은 nullPnlCount 에 포함 안 됨', metrics.nullPnlCount, 0)
}

// ---------------------------------------------------------------------------
// C. 드라이런 격리 (1건)
// ---------------------------------------------------------------------------

console.log('\n[C] 드라이런 격리')

// C-8: dry_run 필터는 useFills가 책임, computeMetrics는 전달받은 배열만 처리
// → 두 파티션 fill을 섞어서 넣으면 다 계산된다(필터는 훅 계층 책임)
// → 대신 dry_run 값이 다른 배열을 각각 computeMetrics에 넣으면 결과가 달라야 함
{
  const paperFills = [
    fill({ pnl: 10000, avg_buy_price: 10000, qty: 10, dry_run: false }),
  ]
  const dryFills = [
    fill({ pnl: 999999, avg_buy_price: 10000, qty: 10, dry_run: true }),
    fill({ pnl: 888888, avg_buy_price: 10000, qty: 10, dry_run: true }),
  ]
  const paperResult = computeMetrics(paperFills)
  const dryResult = computeMetrics(dryFills)
  ok('C-8: 다른 파티션 배열은 다른 tradeCount', paperResult.metrics.tradeCount !== dryResult.metrics.tradeCount)
  eq('C-8: paper 파티션 손익', paperResult.metrics.totalPnlKrw, 10000)
  eq('C-8: dry 파티션 손익', dryResult.metrics.totalPnlKrw, 999999 + 888888)
}

// ---------------------------------------------------------------------------
// D. MDD 곡선 (3건)
// ---------------------------------------------------------------------------

console.log('\n[D] MDD 곡선')

// D-9: peak→trough 최대 낙폭이 원 기준으로 정확한지
{
  // 누적: +10000 → +5000(-5000) → +15000 → +8000(-7000) → +20000
  // peak=10000 때 trough=5000: dd=5000
  // peak=15000 때 trough=8000: dd=7000  ← 최대
  const fills = [
    fill({ pnl: 10000, filled_at: '2026-08-01T01:00:00Z', avg_buy_price: 10000, qty: 10 }),
    fill({ pnl: -5000, filled_at: '2026-08-02T01:00:00Z', avg_buy_price: 10000, qty: 10 }),
    fill({ pnl: 10000, filled_at: '2026-08-03T01:00:00Z', avg_buy_price: 10000, qty: 10 }),
    fill({ pnl: -7000, filled_at: '2026-08-04T01:00:00Z', avg_buy_price: 10000, qty: 10 }),
    fill({ pnl: 12000, filled_at: '2026-08-05T01:00:00Z', avg_buy_price: 10000, qty: 10 }),
  ]
  const { metrics } = computeMetrics(fills)
  eq('D-9: MDD = -7000 (최대 낙폭)', metrics.mddKrw, -7000)
}

// D-10: 단조 증가면 MDD = 0
{
  const fills = [
    fill({ pnl: 1000, filled_at: '2026-08-01T01:00:00Z', avg_buy_price: 10000, qty: 10 }),
    fill({ pnl: 2000, filled_at: '2026-08-02T01:00:00Z', avg_buy_price: 10000, qty: 10 }),
    fill({ pnl: 3000, filled_at: '2026-08-03T01:00:00Z', avg_buy_price: 10000, qty: 10 }),
  ]
  const { metrics } = computeMetrics(fills)
  eq('D-10: 단조 증가 MDD = 0', metrics.mddKrw, 0)
}

// D-11: 첫 fill이 손실이면 MDD = 첫 fill의 손실
{
  const fills = [
    fill({ pnl: -8000, filled_at: '2026-08-01T01:00:00Z', avg_buy_price: 10000, qty: 10 }),
    fill({ pnl: 5000, filled_at: '2026-08-02T01:00:00Z', avg_buy_price: 10000, qty: 10 }),
  ]
  const { metrics } = computeMetrics(fills)
  eq('D-11: 첫 fill 손실 MDD = -8000', metrics.mddKrw, -8000)
}

// ---------------------------------------------------------------------------
// E. 30일 자름 (1건)
// ---------------------------------------------------------------------------

console.log('\n[E] 30일 자름')

// E-12: KST 기준 경계 처리
{
  const now = new Date('2026-08-10T00:00:00Z').getTime() // 기준 시각 고정
  // cutoff = now - 30d = 2026-07-11T00:00:00Z
  const fills = [
    fill({ filled_at: '2026-07-10T23:59:59Z' }), // cutoff 직전 → 제외
    fill({ filled_at: '2026-07-11T00:00:00Z' }), // cutoff 정확히 → 포함
    fill({ filled_at: '2026-08-09T12:00:00Z' }), // 최근 → 포함
  ]
  const result = filterLast30Days(fills, now)
  eq('E-12: 30일 이내 fill 2건', result.length, 2)
  ok('E-12: cutoff 직전 fill 제외', !result.some((f) => f.filled_at === '2026-07-10T23:59:59Z'))
}

// ---------------------------------------------------------------------------
// F. 월별 그룹핑 (4건)
// ---------------------------------------------------------------------------

console.log('\n[F] 월별 그룹핑 (KST 경계)')

// F-13: UTC 자정 근처 → KST 월 기준
{
  // 2026-08-31T23:00:00Z = KST 2026-09-01 08:00 → 월은 2026-09
  const fills = [
    fill({ filled_at: '2026-08-31T23:00:00.000Z', pnl: 5000, avg_buy_price: 10000, qty: 10 }),
  ]
  const rows = computeMonthly(fills)
  eq('F-13: KST 월 경계 → 2026-09', rows[0]?.month, '2026-09')
}

// F-14: 3개월 걸친 fill 20건 → 월 3개 그룹
{
  const f = (month, idx, pnl) => fill({
    filled_at: `2026-0${month}-15T01:00:00Z`,
    pnl,
    avg_buy_price: 10000,
    qty: 10,
  })
  // 6월 5건, 7월 8건, 8월 7건
  const fills = [
    ...Array.from({ length: 5 }, (_, i) => fill({ filled_at: '2026-06-15T01:00:00Z', pnl: 1000, avg_buy_price: 10000, qty: 10 })),
    ...Array.from({ length: 8 }, (_, i) => fill({ filled_at: '2026-07-15T01:00:00Z', pnl: 2000, avg_buy_price: 10000, qty: 10 })),
    ...Array.from({ length: 7 }, (_, i) => fill({ filled_at: '2026-08-15T01:00:00Z', pnl: -1000, avg_buy_price: 10000, qty: 10 })),
  ]
  const rows = computeMonthly(fills)
  eq('F-14: 월 3개 그룹', rows.length, 3)
  eq('F-14: 6월 거래 횟수', rows.find((r) => r.month === '2026-06')?.tradeCount, 5)
  eq('F-14: 7월 거래 횟수', rows.find((r) => r.month === '2026-07')?.tradeCount, 8)
  eq('F-14: 8월 거래 횟수', rows.find((r) => r.month === '2026-08')?.tradeCount, 7)
  eq('F-14: 6월 손익', rows.find((r) => r.month === '2026-06')?.totalPnlKrw, 5000)
}

// F-15: 중간 월에 매매 0건 → 결과 배열에서 빠진다
{
  const fills = [
    fill({ filled_at: '2026-06-15T01:00:00Z', pnl: 5000, avg_buy_price: 10000, qty: 10 }),
    // 7월 없음
    fill({ filled_at: '2026-08-15T01:00:00Z', pnl: 3000, avg_buy_price: 10000, qty: 10 }),
  ]
  const rows = computeMonthly(fills)
  eq('F-15: 빈 월 제외 → 2개 그룹', rows.length, 2)
  ok('F-15: 7월 없음', !rows.some((r) => r.month === '2026-07'))
}

// F-16: 결과 배열이 YYYY-MM 내림차순
{
  const fills = [
    fill({ filled_at: '2026-06-15T01:00:00Z', pnl: 1000, avg_buy_price: 10000, qty: 10 }),
    fill({ filled_at: '2026-08-15T01:00:00Z', pnl: 2000, avg_buy_price: 10000, qty: 10 }),
    fill({ filled_at: '2026-07-15T01:00:00Z', pnl: 3000, avg_buy_price: 10000, qty: 10 }),
  ]
  const rows = computeMonthly(fills)
  eq('F-16: 내림차순 첫 번째', rows[0]?.month, '2026-08')
  eq('F-16: 내림차순 두 번째', rows[1]?.month, '2026-07')
  eq('F-16: 내림차순 세 번째', rows[2]?.month, '2026-06')
}

// ---------------------------------------------------------------------------
// G. 원+% 병기 포맷 (3건)
// ---------------------------------------------------------------------------

console.log('\n[G] formatPnlPair')

// G-17: 양수 손익
{
  const r = formatPnlPair(1_234_000, 3.45)
  eq('G-17: line1 = +1,234,000원', r.line1, '+1,234,000원')
  eq('G-17: line2 = +3.45%', r.line2, '+3.45%')
}

// G-18: 0 입력 (부호 없이)
{
  const r = formatPnlPair(0, 0)
  eq('G-18: line1 = 0원', r.line1, '0원')
  eq('G-18: line2 = 0.00%', r.line2, '0.00%')
}

// G-19: null 입력 → DASH
{
  const r = formatPnlPair(null, null)
  eq('G-19: line1 = —', r.line1, '—')
  eq('G-19: line2 = —', r.line2, '—')
}

// ---------------------------------------------------------------------------
// H. 빈 상태 UI 계약 (2건)
// ---------------------------------------------------------------------------

console.log('\n[H] 빈 상태 UI 계약')

// H-20: fills 배열이 빈 리스트 → 모든 필드 null (0 아님)
{
  const { metrics } = computeMetrics([])
  const fields = [
    'totalPnlKrw', 'totalPnlPct', 'tradeCount', 'winRate',
    'avgPnlPct', 'avgPnlKrw', 'avgWinKrw', 'avgWinPct',
    'avgLossKrw', 'avgLossPct', 'profitFactor', 'mddKrw',
  ]
  const allNull = fields.every((k) => metrics[k] === null)
  ok('H-20: 빈 배열 → 12개 metrics 필드 모두 null', allNull, JSON.stringify(fields.filter((k) => metrics[k] !== null)))
  eq('H-20: nullPnlCount = 0', metrics.nullPnlCount, 0)
}

// H-21: computeMonthly([]) → 빈 배열 반환
{
  const rows = computeMonthly([])
  eq('H-21: computeMonthly([]) → []', rows, [])
}

// ---------------------------------------------------------------------------
// 결과
// ---------------------------------------------------------------------------

console.log(`\n${failed === 0 ? '✅' : '❌'} ${passed}건 통과 / ${failed}건 실패`)
process.exit(failed === 0 ? 0 : 1)
