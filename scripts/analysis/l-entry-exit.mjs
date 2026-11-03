#!/usr/bin/env node
/**
 * 후보 `L` 3회차 — 진입 시점·청산 폭 변형 (사전 고정 · 두 기간 재현) (2026-11-03)
 *
 *     node scripts/analysis/l-entry-exit.mjs          # 호출 0 · 캐시(cache/l-backtest/raw)만 · 두 기간 모두
 *
 * 선발은 `l-backtest-run.mjs::run` 의 `onDay` 로 받는다(같은 선발 · 로직 사본 0). 변형·판정 규칙은 **실행 전에**
 * 스펙 §7 에 고정했다 — ⛔ 결과를 보고 변형을 더하거나 고르지 마라(더하려면 스펙을 먼저 고치고 두 기간을 다시 돈다).
 * 계약은 l-backtest.mjs 와 같다(매매 경로 아님 · test-gate 미등록 · state/ 쓰기 0 · 원천 커밋 금지).
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { cachePath } from '../../engine/paths.mjs'
import { paramsFor } from '../decide-regime.mjs'
import { run } from './l-backtest-run.mjs'

const OUT_DIR = cachePath('l-backtest')
const RAW_DIR = join(OUT_DIR, 'raw')
const PERIODS = [
  { tag: 'p2016', loadFrom: '20150101', from: '20160101', to: '20191231' },
  { tag: 'p2023', loadFrom: '20231101', from: null, to: null },
]
const WIN = 10 // 청산 판정 창(거래일) — 1·2회차와 같다
const JUMP = 0.31
const COST = 0.0025 // 왕복 비용 가정(수수료·거래세·슬리피지 합의 거친 값) — 표시용 순손익에만
// ── 사전 고정 변형 (스펙 §7.1) ─────────────────────────────────────────
const ENTRIES = ['E0_OPEN', 'E1_CLOSE', 'E2_GAPCAP', 'E3_PREVHIGH']
const EXITS = [
  ['XR_REGIME', null], // 국면 paramsFor 손절·1차 익절(1·2회차 기준)
  ['X1_2_3', [-2, 3]],
  ['X2_3_6', [-3, 6]],
  ['X3_5_10', [-5, 10]],
  ['X4_8_16', [-8, 16]],
  ['X5_HOLD5', 'H5'],
  ['X6_HOLD10', 'H10'],
]
const GROUPS = ['top', 'matched', 'pool']
const fin = (v) => typeof v === 'number' && Number.isFinite(v)

/** 진입 → { entry, bars(진입 봉부터 · 진입 봉의 저가·고가를 손절·익절 판정에 쓴다 = 보수), skip } */
function entryOf(kind, b, ti) {
  const prev = b[ti - 1]
  const day = b[ti]
  if (kind === 'E0_OPEN') return { entry: day.open, from: ti }
  if (kind === 'E1_CLOSE') return { entry: day.close, from: ti + 1 } // 당일 종가 매수 → 다음 봉부터 판정
  if (kind === 'E2_GAPCAP') return day.open <= prev.close * 1.01 ? { entry: day.open, from: ti } : null // 갭 상승 1% 초과면 건너뜀
  if (kind === 'E3_PREVHIGH') return day.high >= prev.high ? { entry: Math.max(day.open, prev.high), from: ti } : null // 전일 고가 돌파 시에만
  return null
}

function exitRet(bars, entry, ex, regime) {
  if (typeof ex[1] === 'string') {
    const h = ex[1] === 'H5' ? 5 : 10
    return { r: bars[h - 1].close / entry - 1, how: 'HOLD' }
  }
  const [sl, tp] = ex[1] ?? (() => {
    const p = paramsFor(regime === 'DOWNTREND' ? 'CORRECTION' : regime)
    return [p.stopLossPct, p.takeProfit1Pct]
  })()
  const S = entry * (1 + sl / 100)
  const T = entry * (1 + tp / 100)
  for (let i = 0; i < WIN; i++) {
    const x = bars[i]
    // 진입 봉(i=0)은 시가가 진입가 이하일 수 있다 — 갭 체결은 다음 봉부터만 적용
    if (x.low <= S) return { r: (i > 0 ? Math.min(x.open, S) : S) / entry - 1, how: 'STOP' }
    if (x.high >= T) return { r: (i > 0 ? Math.max(x.open, T) : T) / entry - 1, how: 'TAKE' }
  }
  return { r: bars[WIN - 1].close / entry - 1, how: 'NONE' }
}

function evalPeriod(P) {
  const acc = {} // key → { rs:[], stop, take, n }
  const add = (k, o) => {
    const a = (acc[k] ??= { rs: [], stop: 0, take: 0, skip: 0 })
    if (!o) return void a.skip++
    a.rs.push(o.r)
    if (o.how === 'STOP') a.stop++
    if (o.how === 'TAKE') a.take++
  }
  return run({
    rawDir: RAW_DIR,
    outDir: OUT_DIR,
    from: P.from,
    to: P.to,
    loadFrom: P.loadFrom,
    H: 5,
    tag: `ee-${P.tag}`,
    quiet: true,
    onDay: ({ t, regime, series, enriched, topSet, matchedSet }) => {
      for (const c of enriched) {
        const s = series.get(c.ticker)
        const ti = s?.at.get(t)
        if (ti === undefined || ti < 1) continue
        const b = s.bars
        const span = b.slice(ti - 1, ti + 1 + WIN)
        if (span.length < WIN + 2 || span.some((x, i) => i > 0 && Math.abs(x.close / span[i - 1].close - 1) > JUMP) || !fin(b[ti].open) || b[ti].open <= 0) continue
        const groups = ['pool', ...(topSet.has(c.ticker) ? ['top'] : []), ...(matchedSet.has(c.ticker) && topSet.has(c.ticker) ? ['matched'] : [])]
        for (const e of ENTRIES) {
          const en = entryOf(e, b, ti)
          for (const ex of EXITS) {
            const o = en && fin(en.entry) && en.entry > 0 ? exitRet(b.slice(en.from, en.from + WIN), en.entry, ex, regime) : null
            for (const g of groups) add(`${g}|${e}|${ex[0]}`, o)
          }
        }
      }
    },
  }).then(() => acc)
}

const stat = (a) => {
  const n = a.rs.length
  const m = n ? a.rs.reduce((x, y) => x + y, 0) / n : null
  const sd = n > 1 ? Math.sqrt(a.rs.reduce((x, y) => x + (y - m) ** 2, 0) / (n - 1)) : null
  const s = [...a.rs].sort((x, y) => x - y)
  return { n, skip: a.skip, mean: m, net: m === null ? null : m - COST, median: n ? s[Math.floor(n / 2)] : null, win: n ? a.rs.filter((x) => x > 0).length / n : null, stop: n ? a.stop / n : null, take: n ? a.take / n : null, t: sd ? m / (sd / Math.sqrt(n)) : null }
}

const out = {}
for (const P of PERIODS) {
  const acc = await evalPeriod(P)
  out[P.tag] = Object.fromEntries(Object.entries(acc).map(([k, a]) => [k, stat(a)]))
}
writeFileSync(join(OUT_DIR, 'entry-exit.json'), JSON.stringify({ generatedAt: new Date().toISOString(), COST, WIN, ENTRIES, EXITS: EXITS.map((x) => x[0]), out }, null, 2))
const pc = (v) => (fin(v) ? `${(v * 100).toFixed(2)}%` : '   -  ')
for (const g of GROUPS) {
  console.log(`\n[${g}] 평균(총) / 순(−${COST * 100}%p) / 승률 / 손절% — 2016~2019 | 2023-11~2026-11`)
  for (const e of ENTRIES) {
    for (const [x] of EXITS) {
      const a = out.p2016[`${g}|${e}|${x}`]
      const b = out.p2023[`${g}|${e}|${x}`]
      console.log(`  ${e.padEnd(12)} ${x.padEnd(10)} ${pc(a?.mean)} ${pc(a?.net)} ${pc(a?.win)} ${pc(a?.stop)} n=${String(a?.n).padStart(5)} | ${pc(b?.mean)} ${pc(b?.net)} ${pc(b?.win)} ${pc(b?.stop)} n=${String(b?.n).padStart(5)}`)
    }
  }
}
