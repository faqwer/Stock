/**
 * 후보 `L` — 재현·집계 (호출 0 · `l-backtest.mjs --run` 이 부른다). 계약·한계는 l-backtest.mjs 머리 주석.
 * 면책: 분석 도구이며 투자 자문이 아니다.
 */

import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { resolveActiveStrategies } from '../../engine/state.mjs'
import { matchesCandidate } from '../../engine/strategyRules.mjs'
import { strategyEligible } from '../build-plan.mjs'
import { decideRegime, paramsFor } from '../decide-regime.mjs'
import { indexReturns } from '../market-indicators.mjs'
import { PERIOD_PLAN } from '../fetch-candles.mjs'
import { applyRelativeStrength, rankCandidates, rowFromCandles } from '../screen-candidates.mjs'
import { SETTINGS, STRATEGIES } from '../seed-strategies.mjs'

// DM 풀 규칙 — 이름·최저가 필터는 엔진 1벌(`engine/universe.mjs`)을 재수출한다(동작 동일). 나머지는 screen-candidates 와 같은 값.
import { isProductLike, MIN_PRICE } from '../../engine/universe.mjs'
export { isProductLike, MIN_PRICE }
export const PER_MARKET_POOL = 30
export const MAX_PRICE = 1_000_000
/** 한 시장의 하루 KRX 행 → 거래량 상위 30(DM 풀 규칙) · 장후 수집기와 run() 이 같은 함수를 쓴다(사본 0). */
export function volumePoolRows(rows) {
  return rows
    .filter(([tk, name, , , , c, v]) => /^\d{6}$/.test(tk) && !isProductLike(name) && fin(c) && c >= MIN_PRICE && c <= MAX_PRICE && fin(v) && v > 0)
    .sort((a, b) => b[6] - a[6])
    .slice(0, PER_MARKET_POOL)
}
const LIMIT = 15
const JUMP = 0.31 // 일간 ±31% 초과 = 권리 이벤트 추정(가격제한폭 30%)
const HOLD_MAX = 10 // 손절·익절 선착 판정 창(거래일)
const log = (s) => process.stdout.write(`${s}\n`)
const fin = (v) => typeof v === 'number' && Number.isFinite(v)

// 6회차(매트릭스)는 같은 기간을 조합마다 다시 돈다 — 마지막 1건만 기억한다(기간이 바뀌면 버린다 · 메모리 1벌)
let loadMemo = null
function load(rawDir, loadFrom, loadTo) {
  const key = `${rawDir}|${loadFrom}|${loadTo}`
  if (loadMemo?.key !== key) loadMemo = { key, data: loadRaw(rawDir, loadFrom, loadTo) }
  return loadMemo.data
}

/** 기간 원천(메모 공유) — DN-0a 계좌 시뮬레이터가 run() 과 **같은 시계열 객체**를 받는다(사본 0). */
export function loadPeriod({ rawDir, loadFrom = null, to = null }) {
  // 성과 창(최대 10거래일)이 평가 끝 뒤로 나가므로 원천 끝은 `to` 보다 넉넉히(+30일) 읽는다
  const loadTo = to ? new Date(Date.UTC(+to.slice(0, 4), +to.slice(4, 6) - 1, +to.slice(6, 8) + 30)).toISOString().slice(0, 10).replaceAll('-', '') : null
  return { ...load(rawDir, loadFrom, loadTo), loadTo }
}

function loadRaw(rawDir, loadFrom, loadTo) {
  const files = readdirSync(rawDir)
  const days = [...new Set(files.filter((f) => f.startsWith('KOSPI-')).map((f) => f.slice(6, 14)))]
    .filter((d) => (!loadFrom || d >= loadFrom) && (!loadTo || d <= loadTo))
    .sort()
  const read = (f) => {
    try {
      return JSON.parse(readFileSync(join(rawDir, f), 'utf8'))
    } catch {
      return null
    }
  }
  const tradingDays = []
  const series = new Map() // ticker → { name, market, bars: [] }
  const byDay = new Map() // day → { KOSPI: rows, KOSDAQ: rows }
  const idx = { KOSPI: [], KOSDAQ: [] } // [{date, close}]
  for (const d of days) {
    const k = read(`KOSPI-${d}.json`)
    const q = read(`KOSDAQ-${d}.json`)
    const ik = read(`IDX_KOSPI-${d}.json`)
    const iq = read(`IDX_KOSDAQ-${d}.json`)
    if (!Array.isArray(k) || k.length === 0 || !Array.isArray(q) || q.length === 0 || !fin(ik?.close) || !fin(iq?.close)) continue
    tradingDays.push(d)
    byDay.set(d, { KOSPI: k, KOSDAQ: q })
    idx.KOSPI.push({ date: d, close: ik.close })
    idx.KOSDAQ.push({ date: d, close: iq.close })
    for (const [market, rows] of [['KOSPI', k], ['KOSDAQ', q]]) {
      for (const [t, name, o, h, l, c, v] of rows) {
        if (!/^\d{6}$/.test(t) || !fin(c) || c <= 0) continue
        let s = series.get(t)
        if (!s) series.set(t, (s = { name, market, bars: [], at: new Map() }))
        s.at.set(d, s.bars.length)
        s.bars.push({ date: d, open: o, high: h, low: l, close: c, volume: v })
      }
    }
  }
  return { tradingDays, series, byDay, idx }
}

/** market-indicators::analyze 와 같은 산식(최신순 종가 · current = 직전 종가 · 08:00 장 전). */
export function indexIndicators(closesAsc) {
  const closes = [...closesAsc].reverse().slice(0, 100) // KIS 지수 일봉 1회 ≈ 100봉
  const sma = (v, p) => (v.length < p ? null : v.slice(0, p).reduce((a, b) => a + b, 0) / p)
  const daysAbove = (p) => {
    let n = 0
    for (let i = 0; i + p <= closes.length; i++) {
      if (closes[i] > sma(closes.slice(i), p)) n++
      else break
    }
    return n
  }
  const cur = closes[0]
  const m20 = sma(closes, 20)
  const m60 = sma(closes, 60)
  const pct = (m) => (m ? Number((((cur - m) / m) * 100).toFixed(2)) : null)
  return { priceVsMA20Pct: pct(m20), priceVsMA60Pct: pct(m60), aboveMA20Days: daysAbove(20), aboveMA60Days: daysAbove(60), sampleCandles: closes.length }
}

/** t-1(y) 까지 20봉 평균 거래대금(종가×거래량 근사). 20봉 미만·시계열 없음 = -1. */
export function avgValue20(s, y) {
  const yi = s?.at.get(y)
  if (yi === undefined || yi < 19) return -1
  let sum = 0
  for (let k = yi - 19; k <= yi; k++) sum += s.bars[k].close * s.bars[k].volume
  return sum / 20
}

export const hasJump = (bars) => bars.some((b, i) => i > 0 && Math.abs(b.close / bars[i - 1].close - 1) > JUMP)

/** t 시가 진입 성과 — retH: t+H-1 종가 · exit: 국면 손절/1차 익절 선착(같은 봉 = 손절) · 창 HOLD_MAX. null = 데이터 부족·권리 이벤트. */
function outcome(s, ti, H, p) {
  const fwd = s.bars.slice(ti, ti + Math.max(H, HOLD_MAX))
  if (fwd.length < Math.max(H, HOLD_MAX)) return null
  const entry = fwd[0].open
  if (!fin(entry) || entry <= 0) return null
  if (hasJump([s.bars[ti - 1], ...fwd])) return null
  const retH = fwd[H - 1].close / entry - 1
  const sl = entry * (1 + p.stopLossPct / 100)
  const tp = entry * (1 + p.takeProfit1Pct / 100)
  let exit = 'NONE'
  let exitRet = fwd[HOLD_MAX - 1].close / entry - 1
  for (const b of fwd.slice(0, HOLD_MAX)) {
    if (b.low <= sl) {
      exit = 'STOP'
      exitRet = Math.min(b.open, sl) / entry - 1 // 갭하락이면 시가 체결
      break
    }
    if (b.high >= tp) {
      exit = 'TAKE'
      exitRet = Math.max(b.open, tp) / entry - 1
      break
    }
  }
  return { retH, exit, exitRet }
}

function stats(xs) {
  const n = xs.length
  if (!n) return { n: 0 }
  const m = xs.reduce((a, b) => a + b, 0) / n
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, n - 1))
  const s = [...xs].sort((a, b) => a - b)
  return { n, mean: m, median: s[Math.floor(n / 2)], win: xs.filter((x) => x > 0).length / n, t: n > 1 ? m / (sd / Math.sqrt(n)) : null }
}

// settings·strategies — 6회차(국면×전략 매트릭스)가 조합 하나만 켠 사본을 넘긴다. 기본 = 출하 기본(1~5회차 그대로).
// DN-1 H4 — 국면 산출 변형(스펙 docs/WORK-2026-11-04-dn1-h4-regime.md). 'default' = 운영 그대로(1~6회차 불변).
const ORDER = ['DOWNTREND', 'CORRECTION', 'SIDEWAYS', 'UPTREND'] // decide-regime.mjs::CONSERVATIVE_ORDER 와 같은 순서(⚠️ 사본 · export 안 됨)
/** 후보 EC — 하락장 깊이 조건 모드(문턱 = 고점 대비 낙폭). 이 모드만 호출부가 `ind.kospiCloses`(t−1 까지 KOSPI 종가 오름차순)를 싣는다. */
export const BEAR_MODES = Object.freeze({ 'bear-10': 0.1, 'bear-15': 0.15 })

/**
 * 후보 EC 규칙 3·4 — KOSPI 깊이 조건: 마지막 종가 < SMA200 ∧ 마지막 종가 / 250봉 최고 종가 − 1 ≤ −x.
 * 봉 부족(250 미만)·결측·비정상 = **참**(현행 하락장 유지 · ⛔ 거짓으로 접지 않는다 — 결측이 하락장을 풀면 안 된다).
 * `indexIndicators` 는 100봉으로 자르므로 별도 함수다(그 함수 바이트 불변).
 */
export function bearDepth(closesAsc, x) {
  if (!Array.isArray(closesAsc) || closesAsc.length < 250 || !fin(x)) return true
  const w = closesAsc.slice(-250)
  if (!w.every((c) => fin(c) && c > 0)) return true
  const last = w[249]
  const sma200 = w.slice(-200).reduce((a, b) => a + b, 0) / 200
  return last < sma200 && last / Math.max(...w) - 1 <= -x
}

export function regimeFor(mode, ind, st) {
  if (mode === 'always-up') return { ok: true, regime: 'UPTREND' }
  // 후보 EC — 기준 판정(히스테리시스 포함)의 상태 기계는 기준 결과로 잇고, 라벨만 내린다(down-as-correction 과 같은 방식)
  if (Object.hasOwn(BEAR_MODES, mode)) {
    const r = decideRegime(ind, st.prev ?? null)
    if (r.ok) st.prev = r.regime
    if (r.ok && r.regime === 'DOWNTREND' && !bearDepth(ind.kospiCloses, BEAR_MODES[mode])) return { ...r, regime: 'CORRECTION' }
    return r
  }
  // 후보 DV R2 — 히스테리시스 없음(이전 국면 null · st 읽기·쓰기 0). 두 지수 중 보수적인 쪽은 decideRegime 이 그대로 한다.
  if (mode === 'no-hysteresis') return decideRegime(ind, null)
  if (mode === 'kospi') {
    const r = decideRegime({ KOSPI: ind.KOSPI, KOSDAQ: ind.KOSPI }, st.prev ?? null)
    if (r.ok) st.prev = r.regime
    return r
  }
  if (mode === 'optimistic') {
    const k = decideRegime({ KOSPI: ind.KOSPI, KOSDAQ: ind.KOSPI }, st.prevK ?? null)
    const q = decideRegime({ KOSPI: ind.KOSDAQ, KOSDAQ: ind.KOSDAQ }, st.prevQ ?? null)
    if (!k.ok || !q.ok) return k.ok ? q : k
    st.prevK = k.regime
    st.prevQ = q.regime
    return { ok: true, regime: ORDER.indexOf(k.regime) >= ORDER.indexOf(q.regime) ? k.regime : q.regime }
  }
  const r = decideRegime(ind, st.prev ?? null)
  if (r.ok) st.prev = r.regime
  // 가상 변형(분석 전용) — 하락장 판정일을 조정장으로 취급해 신규 진입을 허용한다(히스테리시스는 실제 국면으로 이어 간다)
  if (mode === 'down-as-correction' && r.ok && r.regime === 'DOWNTREND') return { ...r, regime: 'CORRECTION' }
  return r
}

export async function run({ rawDir, outDir, from, to, loadFrom = null, H, tag = '', onDay = null, quiet = false, settings = SETTINGS, strategies = STRATEGIES, regimeMode = 'default', liquidN = null, resolveActive = resolveActiveStrategies }) {
  const { tradingDays, series, byDay, idx, loadTo } = loadPeriod({ rawDir, loadFrom, to })
  log(`거래일 ${tradingDays.length} (${tradingDays[0]}~${tradingDays.at(-1)}) · 종목 ${series.size}`)
  const WANT = PERIOD_PLAN.D.want
  const groups = { top: [], matched: [], unmatchedTop: [], filtered: [], pool: [] } // 행 단위
  const byStrategy = {} // 전략 키 → 부합 행(필터 통과 전체 · 컷 무관) — 2단계는 부합 행만 배정한다
  const daily = [] // 일 단위 평균 차(top − pool)
  const regimeDays = {}
  const regimeState = {} // 히스테리시스 이전 국면(변형별 · regimeFor 가 갱신)
  const rows = []
  for (let di = 1; di < tradingDays.length; di++) {
    const t = tradingDays[di]
    const y = tradingDays[di - 1]
    // 국면 — t-1 까지의 지수 종가(장 전 08:00 과 같은 정보)
    const ind = {}
    for (const m of ['KOSPI', 'KOSDAQ']) ind[m] = indexIndicators(idx[m].slice(0, di).map((x) => x.close))
    if (Object.hasOwn(BEAR_MODES, regimeMode)) ind.kospiCloses = idx.KOSPI.slice(0, di).map((x) => x.close) // 후보 EC 만
    const r = regimeFor(regimeMode, ind, regimeState)
    if (!r.ok) continue
    const regime = r.regime
    if ((from && t < from) || (to && t > to)) continue
    regimeDays[regime] = (regimeDays[regime] ?? 0) + 1
    // 후보 DV — resolveActive 주입(기본 = 운영 함수 · 가상 하락장 실험만 바꾼다)
    const act = resolveActive({ regime }, settings, strategies)
    const activeKeys = act.list.filter((x) => strategyEligible(x.strategy, regime)).map((x) => x.key)
    if (regime === 'DOWNTREND' && activeKeys.length === 0) continue // 출하 기본: 하락장 매핑 [] = 선발 없음
    const p = paramsFor(regime === 'DOWNTREND' ? 'CORRECTION' : regime)
    // 풀 — t-1 KRX 거래량 상위 30/시장
    const pool = []
    for (const m of ['KOSPI', 'KOSDAQ']) {
      const ok = byDay
        .get(y)
        [m].filter(([tk, name, , , , c, v]) => /^\d{6}$/.test(tk) && !isProductLike(name) && fin(c) && c >= MIN_PRICE && c <= MAX_PRICE && fin(v) && v > 0)
      // DN-1 H1 — liquidN 이면 t-1 까지 20거래일 평균 거래대금(종가×거래량 근사) 상위 N. null = 현행(DM 규칙 · 1~6회차 불변)
      const top = liquidN
        ? ok
            .map((row) => [row, avgValue20(series.get(row[0]), y)])
            .filter((x) => x[1] > 0)
            .sort((a, b) => b[1] - a[1])
            .slice(0, liquidN)
            .map((x) => x[0])
        : volumePoolRows(ok)
      for (const [tk, name, , , , c, v, val] of top) pool.push({ ticker: tk, name, market: m, price: c, volumeShares: v, tradeValueRaw: val })
    }
    const enriched = []
    for (const c of pool) {
      const s = series.get(c.ticker)
      const yi = s?.at.get(y)
      if (yi === undefined) continue
      const candles = s.bars.slice(Math.max(0, yi + 1 - WANT), yi + 1)
      if (hasJump(candles)) continue
      const row = rowFromCandles(c, candles)
      if (row) enriched.push(row)
    }
    // 지수 수익률(rs20·rs60 원천) — t-1 까지의 지수 종가 · 운영 `market-indicators::indexReturns` 그대로(최신순 입력).
    // 6회차 전에는 null 이었다 — rs 는 DOWNTREND 필터·점수·`downtrend-rs-breakout` 만 쓰므로 1~5회차 결과는 불변이다.
    const idxRet = {}
    for (const m of ['KOSPI', 'KOSDAQ']) idxRet[m] = indexReturns(idx[m].slice(Math.max(0, di - 70), di).reverse(), t)
    const ranked = rankCandidates(applyRelativeStrength(enriched, idxRet), regime, activeKeys.length ? activeKeys : null, null, null)
    const top = ranked.ordered.slice(0, LIMIT)
    const matchedN = ranked.matchedSize ?? 0
    const matchedSet = new Set(ranked.ordered.slice(0, matchedN).map((x) => x.ticker))
    const topSet = new Set(top.map((x) => x.ticker))
    const filteredSet = new Set(ranked.ordered.map((x) => x.ticker))
    const res = (tk) => {
      const s = series.get(tk)
      const ti = s?.at.get(t)
      return ti === undefined || ti < 1 ? null : outcome(s, ti, H, p)
    }
    const dayTop = []
    const dayPool = []
    for (const c of enriched) {
      const o = res(c.ticker)
      if (!o) continue
      const rec = { day: t, regime, ...o }
      groups.pool.push(rec)
      dayPool.push(o.retH)
      if (filteredSet.has(c.ticker)) {
        groups.filtered.push(rec)
        for (const k of activeKeys) if (matchesCandidate(c, k)) (byStrategy[`${regime}:${k}`] ??= []).push(rec)
      }
      if (topSet.has(c.ticker)) {
        groups.top.push(rec)
        dayTop.push(o.retH)
        if (matchedSet.has(c.ticker)) groups.matched.push(rec)
        else groups.unmatchedTop.push(rec)
      }
    }
    if (dayTop.length && dayPool.length) {
      const avg = (a) => a.reduce((x, z) => x + z, 0) / a.length
      daily.push({ day: t, regime, diff: avg(dayTop) - avg(dayPool) })
    }
    // 후속 분석(진입·청산 변형 · l-entry-exit.mjs)이 같은 선발을 재사용한다 — 선발 로직 사본 0
    onDay?.({ t, regime, series, enriched, top, topSet, matchedSet, activeKeys })
    rows.push({ day: t, regime, pool: pool.length, enriched: enriched.length, filtered: ranked.filteredSize, matched: matchedN, top: top.length })
  }

  const summarize = (recs) => {
    const ret = stats(recs.map((x) => x.retH))
    const ex = stats(recs.map((x) => x.exitRet))
    const c = (k) => recs.filter((x) => x.exit === k).length / Math.max(1, recs.length)
    return { n: recs.length, retH: ret, exit: { ...ex, stop: c('STOP'), take: c('TAKE'), none: c('NONE') } }
  }
  const by = (recs, key) => {
    const out = {}
    for (const r of recs) (out[key(r)] ??= []).push(r)
    return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, summarize(v)]))
  }
  const result = {
    generatedAt: new Date().toISOString(),
    params: { H, HOLD_MAX, LIMIT, PER_MARKET_POOL, JUMP, from, to, loadFrom, loadTo, settings: 'seed(출하 기본)' },
    days: rows.length,
    regimeDays,
    overall: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, summarize(v)])),
    byStrategy: Object.fromEntries(Object.entries(byStrategy).map(([k, v]) => [k, summarize(v)])),
    byRegime: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, by(v, (r) => r.regime)])),
    byYear: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, by(v, (r) => r.day.slice(0, 4))])),
    dailyDiffTopVsPool: { all: stats(daily.map((d) => d.diff)), ...Object.fromEntries(Object.entries(daily.reduce((o, d) => ((o[d.regime] ??= []).push(d.diff), o), {})).map(([k, v]) => [k, stats(v)])) },
    funnel: stats(rows.map((r) => r.matched)),
    avgCounts: Object.fromEntries(['pool', 'enriched', 'filtered', 'matched', 'top'].map((k) => [k, rows.reduce((a, r) => a + r[k], 0) / Math.max(1, rows.length)])),
  }
  writeFileSync(join(outDir, `result${tag ? `-${tag}` : ''}-h${H}.json`), JSON.stringify(result, null, 2))
  if (quiet) return result
  const pc = (v) => (fin(v) ? `${(v * 100).toFixed(2)}%` : '-')
  log(`\n평가일 ${result.days} · 국면 ${JSON.stringify(regimeDays)} · 하루 평균 ${JSON.stringify(Object.fromEntries(Object.entries(result.avgCounts).map(([k, v]) => [k, v.toFixed(1)])))}`)
  log(`\n[전체] H=${H} 수익률(시가→종가) · 손절/익절 선착(창 ${HOLD_MAX}일)`)
  for (const [k, g] of Object.entries(result.overall)) {
    log(`  ${k.padEnd(13)} n=${String(g.n).padStart(6)}  평균 ${pc(g.retH.mean)}  중앙 ${pc(g.retH.median)}  승률 ${pc(g.retH.win)}  | 청산 평균 ${pc(g.exit.mean)}  손절 ${pc(g.exit.stop)} 익절 ${pc(g.exit.take)} 미도달 ${pc(g.exit.none)}`)
  }
  for (const [reg, g] of Object.entries(result.byRegime.top)) {
    const pool = result.byRegime.pool[reg]
    log(`  [${reg}] top 평균 ${pc(g.retH.mean)} (n=${g.n}) · pool 평균 ${pc(pool?.retH.mean)} (n=${pool?.n}) · top 손절 ${pc(g.exit.stop)} 익절 ${pc(g.exit.take)}`)
  }
  log('\n[전략별 부합 행 — 국면 필터 통과 · 컷 무관]')
  for (const [k, g] of Object.entries(result.byStrategy)) log(`  ${k.padEnd(40)} n=${String(g.n).padStart(5)}  평균 ${pc(g.retH.mean)}  승률 ${pc(g.retH.win)}  손절 ${pc(g.exit.stop)} 익절 ${pc(g.exit.take)}`)
  const dd = result.dailyDiffTopVsPool.all
  log(`\n일별 (top − pool) 평균 ${pc(dd.mean)} · t=${dd.t?.toFixed(2)} · n=${dd.n} (⚠️ H>1 이면 창이 겹쳐 t 는 과대)`)
  return result
}
