/**
 * 후보 `GH` — 하락장 판정일 스윙 신호 2종(분석 전용 · 매매 경로 import 0 · KIS·KRX·DART·LLM 호출 0 — 원천은 수집본).
 * 사전 고정 = docs/WORK-NEXT-backlog.md 3-57(커밋 d8c90ce) · ⛔ 결과를 본 뒤 상수를 바꾸지 마라.
 *
 *   H1 자사주 취득 공시(bb10·bb20·bb30) — 원천 backtest-data/dart/B001(월별 · complete:true 만) ·
 *      「자기주식취득결정」+「자기주식취득신탁계약체결결정」 · 정정 공시([…] 머리) 제외 · 유가(Y)·코스닥(K)만 ·
 *      J = 접수일 이하 마지막 거래일 · 대상 = J 까지 20거래일 평균 거래대금 ≥ 50억 원 · 정렬 = 그 평균 큰 순 ·
 *      진입 = J 다음 거래일 시가(그날이 DOWNTREND 판정일일 때 · 판정은 시뮬레이터) · 손절 = 시가 − 2×ATR20(J 까지 · 내림) ·
 *      익절 없음 · 청산 = 손절 또는 보유 N 거래일 장후 → 다음 시가(국면 무관).
 *   H2 KOSPI 괴리일 ETF(etf5·etf10·etf15) — KODEX 200(069500 · raw-etf/) · DOWNTREND 판정일 중 KOSPI 자신의
 *      60일선 대비 ≥ −0.5%p(국면 판정과 같은 입력 = t−1 까지 종가 · indexIndicators) · 손절 = 시가 − 2×ATR20 ·
 *      청산 = 다음 날 판정에서 조건·국면이 깨지면 다음 시가 · 상위 흐름(EI·투매·H1)이 자리를 원하면 그날 시가에 양보.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { BT_DIR } from './bt-paths.mjs'
import { indexIndicators } from './l-backtest-run.mjs'

export const GH_BB_KEY = 'virtual-gh-buyback'
export const GH_ETF_KEY = 'virtual-gh-kospi-etf'
export const GH_ETF_CODE = '069500'
export const GH_KINDS = Object.freeze(['bb10', 'bb20', 'bb30', 'etf5', 'etf10', 'etf15'])
const BB_MIN_VALUE20 = 5e9 // 20거래일 평균 거래대금 하한(원)
const BB_SIZE_PCT = 10
export const ATR_K = 2
const ATR_N = 20
const BAND = 0.5 // decide-regime BAND_PCT 와 같은 값(KOSPI 60일선 대비 −0.5%p)
const BB_NAMES = ['자기주식취득결정', '자기주식취득신탁계약체결결정']
const fin = (v) => typeof v === 'number' && Number.isFinite(v)

/** kind → { flow, hold?, sizePct, key }. 허용 밖 = throw. */
export function ghParams(kind) {
  const m = /^(bb|etf)(\d+)$/.exec(kind ?? '')
  if (!m || !GH_KINDS.includes(kind)) throw new Error(`GH 종류는 ${GH_KINDS.join('·')} 만(받은 값 ${kind})`)
  return m[1] === 'bb' ? { flow: 'bb', hold: +m[2], sizePct: BB_SIZE_PCT, key: GH_BB_KEY } : { flow: 'etf', sizePct: +m[2], key: GH_ETF_KEY }
}

/** ATR20(원 단위 · j 포함 직전 20봉 TR 평균 · 전일 종가 필요 = j ≥ 20). 결측·비유한 = null. */
export function atr20At(bars, j) {
  if (!(j >= ATR_N)) return null
  let sum = 0
  for (let k = j - ATR_N + 1; k <= j; k++) {
    const b = bars[k]
    const pc = bars[k - 1]?.close
    if (!b || !fin(b.high) || !fin(b.low) || !fin(pc) || !(b.high > 0) || !(b.low > 0) || !(pc > 0)) return null
    sum += Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc))
  }
  return sum / ATR_N
}

/** 접수일 이하 마지막 거래일(이진 탐색 · 없으면 null). */
function lastTradingDayOnOrBefore(tradingDays, d) {
  let lo = 0
  let hi = tradingDays.length - 1
  let ans = null
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (tradingDays[mid] <= d) (ans = tradingDays[mid]), (lo = mid + 1)
    else hi = mid - 1
  }
  return ans
}

/**
 * H1 신호 — Map<J, [{ ticker, value20 }]>(value20 큰 순) · stats.
 * extDays = 러너 raw-ext 날짜별 행([코드,이름,시,고,저,종,거래량,거래대금,…]) · J 범위 = from 직전 거래일 ~ to.
 * 구간에 걸친 달 파일이 없거나 complete:false 면 throw(부분 원천으로 판정하지 않는다).
 */
export function buybackSignalsOf({ extDays, tradingDays, from, to, dartDir = join(BT_DIR, 'dart', 'B001') }) {
  const stats = { disclosures: 0, corrections: 0, otherMarket: 0, noJ: 0, illiquid: 0, noValue: 0, signals: 0, days: 0 }
  const i0 = Math.max(0, tradingDays.findIndex((d) => d >= from) - 1)
  const jFrom = tradingDays[i0]
  const months = []
  for (let y = +jFrom.slice(0, 4), m = +jFrom.slice(4, 6); `${y}${String(m).padStart(2, '0')}` <= to.slice(0, 6); m === 12 ? ((y += 1), (m = 1)) : (m += 1)) months.push(`${y}${String(m).padStart(2, '0')}`)
  // 거래대금 20일 평균 — extDays 에서 티커별 누적(J 포함 직전 20행)
  const vIdx = new Map() // ticker → [{ date, v }]
  for (const day of extDays) {
    if (day.date > to) break
    for (const mk of ['KOSPI', 'KOSDAQ']) for (const r of day[mk] ?? []) if (fin(r[7]) && r[7] >= 0) (vIdx.get(r[0]) ?? vIdx.set(r[0], []).get(r[0])).push({ date: day.date, v: r[7] })
  }
  const value20 = (tk, J) => {
    const a = vIdx.get(tk)
    if (!a) return null
    let lo = 0
    let hi = a.length - 1
    let k = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (a[mid].date <= J) (k = mid), (lo = mid + 1)
      else hi = mid - 1
    }
    if (k < 19 || a[k].date !== J) return null // J 당일 행이 없으면(정지 등) 판정 불가
    let s = 0
    for (let q = k - 19; q <= k; q++) s += a[q].v
    return s / 20
  }
  const byJ = new Map()
  for (const ym of months) {
    const f = join(dartDir, `${ym}.json`)
    if (!existsSync(f)) throw new Error(`GH — DART B001 ${ym} 파일이 없다(${f})`)
    const doc = JSON.parse(readFileSync(f, 'utf8'))
    if (doc.complete !== true) throw new Error(`GH — DART B001 ${ym} 이 complete:false(부분 원천으로 판정하지 않는다)`)
    for (const r of doc.rows ?? []) {
      const nm = String(r.report_nm ?? '').trim()
      if (!BB_NAMES.some((x) => nm === `주요사항보고서(${x})`)) {
        if (BB_NAMES.some((x) => nm.includes(x))) stats.corrections++ // 머리 […] 정정 공시
        continue
      }
      const d = String(r.rcept_dt ?? '')
      if (d < jFrom || d > to) continue
      stats.disclosures++
      if (!['Y', 'K'].includes(r.corp_cls) || !/^\d{6}$/.test(r.stock_code ?? '')) {
        stats.otherMarket++
        continue
      }
      const J = lastTradingDayOnOrBefore(tradingDays, d)
      if (!J || J < jFrom) {
        stats.noJ++
        continue
      }
      const v = value20(r.stock_code, J)
      if (v === null) {
        stats.noValue++
        continue
      }
      if (v < BB_MIN_VALUE20) {
        stats.illiquid++
        continue
      }
      const list = byJ.get(J) ?? byJ.set(J, []).get(J)
      if (!list.some((x) => x.ticker === r.stock_code)) list.push({ ticker: r.stock_code, value20: v })
    }
  }
  for (const list of byJ.values()) {
    list.sort((a, b) => b.value20 - a.value20 || (a.ticker < b.ticker ? -1 : 1))
    stats.signals += list.length
  }
  stats.days = byJ.size
  return { signals: byJ, stats }
}

/**
 * H2 조건 — Map<t, boolean>(t 의 08:00 판정 입력 = t−1 까지 KOSPI 종가 · regimePass 와 같은 축) · true = KOSPI 60일선 대비 ≥ −0.5%p.
 * closeOf(d) = KOSPI 종가 · 60봉 미만이면 false(판정 불가 = 진입 없음).
 */
export function kospiOkOf(tradingDays, closeOf) {
  const out = new Map()
  const cl = []
  for (let di = 0; di < tradingDays.length; di++) {
    if (di >= 1) {
      const ix = indexIndicators(cl)
      out.set(tradingDays[di], ix.sampleCandles >= 60 && fin(ix.priceVsMA60Pct) && ix.priceVsMA60Pct >= -BAND)
    }
    cl.push(closeOf(tradingDays[di]))
  }
  return out
}

// ── selftest(합성 · 파일 0) ─────────────────────────────────────────────────
function selftest() {
  const ok = (c, m) => {
    if (!c) throw new Error(`selftest 실패 — ${m}`)
  }
  ok(ghParams('bb20').hold === 20 && ghParams('bb20').key === GH_BB_KEY, 'bb20')
  ok(ghParams('etf15').sizePct === 15 && ghParams('etf15').flow === 'etf', 'etf15')
  let threw = false
  try {
    ghParams('bb25')
  } catch {
    threw = true
  }
  ok(threw, 'bb25 거부')
  const bars = Array.from({ length: 30 }, (_, k) => ({ high: 110 + k, low: 100 + k, close: 105 + k }))
  ok(atr20At(bars, 19) === null, 'ATR 봉 부족')
  ok(Math.abs(atr20At(bars, 25) - 10) < 1e-9, `ATR 10 (${atr20At(bars, 25)})`)
  const days = Array.from({ length: 70 }, (_, k) => `2020${String(Math.floor(k / 28) + 1).padStart(2, '0')}${String((k % 28) + 1).padStart(2, '0')}`)
  const flat = kospiOkOf(days, () => 100)
  ok(flat.get(days[60]) === true && flat.get(days[59]) === false, '60봉 경계')
  const down = kospiOkOf(days, (d) => (d === days[60] ? 99 : 100))
  ok(down.get(days[61]) === false && down.get(days[60]) === true, '−1% 이탈 = 다음 날 false')
  ok(lastTradingDayOnOrBefore(['20200102', '20200103', '20200106'], '20200105') === '20200103', '주말 접수 → 금요일')
  console.log('gh-downtrend selftest OK')
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href && process.argv.includes('--selftest')) selftest()
