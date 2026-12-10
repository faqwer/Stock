#!/usr/bin/env node
/**
 * 1:2:6 분할 매매 — 후지모토 시게루식 분할 + 사용자 지정 신호 (분석 전용 · 2026-12-08 사용자 요청)
 *
 *     node scripts/analysis/fujimoto-126.mjs [--from 20160101] [--to 20231031] [--rsi-weak 70|50]
 *         [--stop 8] [--pos 10] [--max-pos 10] [--min-value 50] [--max-hold 120] [--tag x]
 *       호출 0 · 원천 raw/(loadPeriod) → <BT_DIR>/fujimoto-126[-tag].json
 *
 * 규칙(사용자 지정 2026-12-08 · 해석은 사전 고정 — ⛔ 결과를 보고 고치지 마라. 바꾸려면 플래그·변형을 더하고 둘 다 남긴다):
 *   신호는 전부 **일봉 종가**로 판정하고 **다음 거래일 시가**에 체결한다.
 *   지표: RSI 14(Wilder) · MACD 12/26/9(EMA seed = SMA) · 일목 9/26/52(선행스팬 26 앞 · t 의 구름 = t-26 에 계산한 스팬).
 *   매수(순서대로 · 앞 단계를 산 뒤에만 다음 단계):
 *     ① 1/9 — RSI 가 30 을 아래→위로 회복(전일 < 30 · 당일 ≥ 30)
 *     ② 2/9 — ① 이후 MACD 골든크로스(전일 MACD ≤ 시그널 · 당일 >)
 *     ③ 6/9 — ② 이후, 종가가 구름 상단을 뚫은 적이 있고(돌파 표시) 그 뒤 저가가 구름 상단 이하로 내려왔지만
 *             종가는 구름 상단 이상(되돌림을 구름이 받침)
 *   매도(각 1회 · 수량 기준 = 첫 매도 신호 시점 보유):
 *     ❶ 1/9 — MACD 데드크로스(전일 MACD ≥ 시그널 · 당일 <)
 *     ❷ 2/9 — "RSI 약화" = RSI 가 --rsi-weak(기본 70) 를 위→아래로 이탈
 *     ❸ 잔량 — 종가가 구름 하단을 위→아래로 이탈(전일 ≥ 하단 · 당일 <)
 *     매도가 한 번이라도 나가면 그 회차는 추가 매수를 멈춘다.
 *   안전장치(운영규칙 2 — 원전엔 손절이 없지만 우리 시스템은 손절 없는 전략을 쓰지 않는다):
 *     손절 — 종가 ≤ 평균 단가 × (1 − --stop%) 이면 다음 시가 전량 · 보유 상한 --max-hold 거래일 · 권리락 추정(일간 ±31%) = 전일 종가 청산.
 *   계좌: 시작 1억 · 회차 예산(9/9) = 신호 전일 평가자산 × --pos% · 동시 회차 ≤ --max-pos · 현금 초과 매수 금지(수량 내림).
 *   종목군(① 신호일): 보통주 · 상품명 제외 · 종가 ≥ MIN_PRICE · 20일 평균 거래대금 ≥ --min-value 억 · 80봉 이상 이력.
 *   같은 날 ① 후보가 빈 자리보다 많으면 20일 평균 거래대금 큰 순.
 *   비용: 매수 수수료 편도 · 매도 수수료 편도 + 매도일 거래세(close-bet-cost 표) · 슬리피지 없음.
 * 변형(같은 신호·손절·계좌):
 *   P126 — 매수 1:2:6 · 매도 1:2:6 (사용자 규칙 그대로)
 *   PBUY — 매수 1:2:6 · 매도 ❸·손절에서만 전량
 *   ALL  — ① 에서 9/9 전량 매수 · 매도 ❸·손절에서만 전량 (분할 없는 기준선)
 *   AS126 — ① 에서 9/9 전량 매수 · 매도 1:2:6
 * `--entry cloud`(2026-12-09 · 1회차 결과에서 6/9 회차만 이겼다 → 구름 지지를 단독 진입으로 · 결과에서 고른 조건이라 두 기간 모두 통과해야 인정):
 *   ① 신호를 cloudSupport() 로 바꾼다(아래 정의). 변형 4종은 그대로 — P126·PBUY 의 2/9 = 다음 MACD 골든크로스 · 6/9 = 그 뒤 다음 구름 받침.
 * 한계: 체결가 = 시가(갭 그대로) · 상하한가 미체결 미반영 · 원천이 수정주가가 아니면 권리락을 강제 청산으로 처리 · 생존 편향 소량.
 * 계약: 매매 경로 아님 · test-gate 미등록 · state/ 쓰기 0 · KIS·KRX 호출 0 · ⛔ 원천·산출물 커밋 금지(KRX 약관 §11②)
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { emaSeries } from '../../engine/indicators.mjs'
import { COMMISSION_PCT_DEFAULT } from '../seed-strategies.mjs'
import { BT_DIR, BT_RAW } from './bt-paths.mjs'
import { curveStats, sellTaxPct } from './close-bet-cost.mjs'
import { MIN_PRICE, isProductLike, loadPeriod } from './l-backtest-run.mjs'

const fin = (v) => typeof v === 'number' && Number.isFinite(v)
const JUMP = 0.31
const WARMUP = 80
export const VARIANTS = {
  P126: { buy: '126', sell: '126', label: '매수 1:2:6 · 매도 1:2:6 (사용자 규칙)' },
  PBUY: { buy: '126', sell: 'all', label: '매수 1:2:6 · 매도 구름 이탈 전량' },
  ALL: { buy: 'all', sell: 'all', label: 'RSI 회복 전량 매수 · 구름 이탈 전량 (기준선)' },
  AS126: { buy: 'all', sell: '126', label: 'RSI 회복 전량 매수 · 매도 1:2:6' },
}

// ── 지표 시계열(오래된 → 최신 · 계산 불가 = null) ──────────────────────────
export function rsiSeries(closes, n = 14) {
  const out = new Array(closes.length).fill(null)
  if (closes.length <= n) return out
  let g = 0, l = 0
  for (let i = 1; i <= n; i++) {
    const d = closes[i] - closes[i - 1]
    if (d > 0) g += d
    else l -= d
  }
  g /= n
  l /= n
  out[n] = l === 0 ? 100 : 100 - 100 / (1 + g / l)
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1]
    g = (g * (n - 1) + Math.max(d, 0)) / n
    l = (l * (n - 1) + Math.max(-d, 0)) / n
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l)
  }
  return out
}

function emaArr(vals, n) {
  const out = new Array(vals.length).fill(null)
  const start = vals.findIndex((v) => v !== null)
  if (start < 0 || vals.length - start < n) return out
  // 산식은 engine/indicators.mjs::emaSeries 1벌(SMA seed · 평활계수 사본 금지 · G-D5 ⓒ)
  const s = emaSeries(vals.slice(start), n)
  for (let j = 0; j < s.length; j++) out[start + n - 1 + j] = s[j]
  return out
}

export function macdSeries(closes, fast = 12, slow = 26, sig = 9) {
  const ef = emaArr(closes, fast)
  const es = emaArr(closes, slow)
  const m = closes.map((_, i) => (ef[i] !== null && es[i] !== null ? ef[i] - es[i] : null))
  return { macd: m, signal: emaArr(m, sig) }
}

export function cloudSeries(bars) {
  const mid = (i, n) => {
    if (i < n - 1) return null
    let hi = -Infinity, lo = Infinity
    for (let k = i - n + 1; k <= i; k++) {
      const b = bars[k] // 거래정지 봉(시·고·저 = 0)은 종가로 메운다 — 0 이 저가로 들어가면 구름이 바닥까지 꺼진다
      hi = Math.max(hi, b.high > 0 ? b.high : b.close)
      lo = Math.min(lo, b.low > 0 ? b.low : b.close)
    }
    return (hi + lo) / 2
  }
  const top = new Array(bars.length).fill(null)
  const bot = new Array(bars.length).fill(null)
  for (let i = 26; i < bars.length; i++) {
    const j = i - 26
    const t = mid(j, 9), kj = mid(j, 26), b = mid(j, 52)
    if (t === null || kj === null || b === null) continue
    const a = (t + kj) / 2
    top[i] = Math.max(a, b)
    bot[i] = Math.min(a, b)
  }
  return { top, bot }
}

const memo = new Map()
function ind(tk, s) {
  let x = memo.get(tk)
  if (!x) {
    const closes = s.bars.map((b) => b.close)
    memo.set(tk, (x = { rsi: rsiSeries(closes), ...macdSeries(closes), ...cloudSeries(s.bars) }))
  }
  return x
}

const crossUp = (a0, a1, b0, b1) => [a0, a1, b0, b1].every(fin) && a0 <= b0 && a1 > b1
const crossDn = (a0, a1, b0, b1) => [a0, a1, b0, b1].every(fin) && a0 >= b0 && a1 < b1

/**
 * 구름 지지 진입(`--entry cloud` · 2026-12-09 사용자 요청 · 사전 고정 — ⛔ 결과를 보고 고치지 마라):
 *   당일 저가 ≤ 구름 상단 ∧ 종가 ≥ 구름 상단(되돌림을 구름이 받침)이고,
 *   직전 --look(20) 거래일 안에 **새 돌파**(전일 종가 ≤ 상단 · 당일 종가 > 상단)가 있었으며,
 *   그 돌파일부터 전일까지 종가가 구름 하단 아래로 내려간 적이 없다. 돌파 당일은 받침으로 세지 않는다(j ≤ k−1).
 */
export function cloudSupport(x, bars, k, look = 20) {
  if (!fin(x.top[k]) || !(bars[k].low <= x.top[k] && bars[k].close >= x.top[k])) return false
  for (let j = k - 1; j >= Math.max(1, k - look); j--) {
    if (!fin(x.top[j]) || !fin(x.bot[j]) || !fin(x.top[j - 1])) return false
    if (bars[j].close < x.bot[j]) return false
    if (bars[j].close > x.top[j] && bars[j - 1].close <= x.top[j - 1]) return true
  }
  return false
}

/** 순수 판정 — 보유 회차 e 의 종가 신호(인덱스 i 의 봉 · i-1 대비). 반환: { buy: 2|6|null, sells: [1,2,3] } */
export function judge(e, x, bars, i, { rsiWeak = 70 } = {}) {
  const out = { buy: null, sells: [] }
  if (fin(x.top[i]) && bars[i].close > x.top[i]) e.brokeAbove = true
  if (!e.exiting) {
    if (e.stage === 1 && crossUp(x.macd[i - 1], x.macd[i], x.signal[i - 1], x.signal[i])) out.buy = 2
    else if (e.stage === 2 && e.brokeAboveBefore && fin(x.top[i]) && bars[i].low <= x.top[i] && bars[i].close >= x.top[i]) out.buy = 6
  }
  if (!e.sold.has(1) && crossDn(x.macd[i - 1], x.macd[i], x.signal[i - 1], x.signal[i])) out.sells.push(1)
  if (!e.sold.has(2) && fin(x.rsi[i - 1]) && fin(x.rsi[i]) && x.rsi[i - 1] >= rsiWeak && x.rsi[i] < rsiWeak) out.sells.push(2)
  if (fin(x.bot[i - 1]) && fin(x.bot[i]) && bars[i - 1].close >= x.bot[i - 1] && bars[i].close < x.bot[i]) out.sells.push(3)
  e.brokeAboveBefore = e.brokeAbove // ③ 은 돌파한 **다음 날부터** — 같은 봉의 돌파·되돌림을 받침으로 세지 않는다
  return out
}

export function run({ rawDir = BT_RAW, from = '20160101', to = '20231031', loadFrom = null, rsiWeak = 70, entry = 'rsi', look = 20, stopPct = 8, posPct = 10, maxPos = 10, minValue = 50, maxHold = 120, slip = 0, only = null, fee = COMMISSION_PCT_DEFAULT } = {}) {
  const lf = loadFrom ?? new Date(Date.UTC(+from.slice(0, 4), +from.slice(4, 6) - 1, +from.slice(6, 8) - 200)).toISOString().slice(0, 10).replaceAll('-', '')
  const { tradingDays, series } = loadPeriod({ rawDir, loadFrom: lf, to })
  const days = tradingDays.filter((d) => d >= from && d <= to)
  const out = { from, to, entry, look, rsiWeak, stopPct, posPct, maxPos, minValue, maxHold, slip, fee, variants: {} }
  const entryLabel = entry === 'cloud' ? '구름 지지' : 'RSI 회복'

  for (const [vk, V] of Object.entries(VARIANTS)) {
    if (only && !only.includes(vk)) continue
    let cash = 1e8
    const open = new Map() // tk → 회차
    const closed = []
    const daily = []
    let prevEq = cash
    let pendingNew = [] // 전일 ① 신호 [{tk, s, value}]
    const eqOf = (d) => {
      let v = cash
      for (const e of open.values()) {
        const k = e.s.at.get(d)
        v += e.qty * (k !== undefined ? e.s.bars[k].close : e.lastClose)
      }
      return v
    }
    const sell = (e, q, px, d, why) => {
      q = Math.min(q, e.qty)
      if (q <= 0) return
      px *= 1 - slip / 100 // 슬리피지 편도(강건성 · 기본 0)
      const gross = q * px
      const avg = e.cost / e.qty
      const net = gross * (1 - (fee + sellTaxPct(d)) / 100)
      cash += net
      e.realized += net - avg * q
      e.cost -= avg * q
      e.qty -= q
      e.events.push(`${d} 매도${why} ${q}@${px}`)
      if (e.qty === 0) {
        open.delete(e.tk)
        closed.push({ tk: e.tk, start: e.start, end: d, stage: e.stage, invested: e.invested, pnl: e.realized, why })
      }
    }
    const buy = (e, units, px, d) => {
      px *= 1 + slip / 100 // 슬리피지 편도(강건성 · 기본 0)
      const want = Math.floor((e.unit * units) / px)
      const afford = Math.floor(cash / (px * (1 + fee / 100)))
      const q = Math.min(want, afford)
      if (q <= 0) return 0
      const c = q * px * (1 + fee / 100)
      cash -= c
      e.cost += c
      e.invested += c
      e.qty += q
      e.events.push(`${d} 매수${units}/9 ${q}@${px}`)
      return q
    }

    for (const d of days) {
      // 1) 시가 체결 — 보유 회차의 예약 → 신규 ①
      for (const e of [...open.values()]) {
        const k = e.s.at.get(d)
        if (k === undefined || !(e.s.bars[k].open > 0)) continue // 거래정지(시가 0) — 예약 유지 · 시가 0 체결은 NaN·0원 매도를 만든다
        const b = e.s.bars[k]
        if (k > 0 && Math.abs(b.close / e.s.bars[k - 1].close - 1) > JUMP) {
          sell(e, e.qty, e.s.bars[k - 1].close, d, '(권리락 추정)')
          continue
        }
        const p = e.pending
        e.pending = { buy: null, sells: [], all: null }
        if (p.all) {
          sell(e, e.qty, b.open, d, p.all)
          continue
        }
        for (const st of p.sells) {
          if (st === 3 || V.sell === 'all') sell(e, e.qty, b.open, d, '❸')
          else sell(e, Math.round((e.sellBase * st) / 9), b.open, d, st === 1 ? '❶' : '❷')
          if (!open.has(e.tk)) break
        }
        if (open.has(e.tk) && p.buy && !e.exiting) {
          buy(e, p.buy, b.open, d) // 현금 부족으로 0주여도 단계는 소비한다(신호는 한 번뿐)
          e.stage = p.buy
        }
      }
      for (const c of pendingNew) {
        if (open.size >= maxPos || open.has(c.tk)) continue
        const k = c.s.at.get(d)
        if (k === undefined) continue
        const b = c.s.bars[k]
        if (!(b.open > 0) || Math.abs(b.close / c.s.bars[k - 1].close - 1) > JUMP) continue
        const e = { tk: c.tk, s: c.s, start: d, unit: (prevEq * posPct) / 100 / 9, qty: 0, cost: 0, invested: 0, realized: 0, stage: 1, sold: new Set(), exiting: false, brokeAbove: entry === 'cloud', brokeAboveBefore: entry === 'cloud', // 구름 진입은 이미 돌파·받침을 거쳤다 — 6/9 는 다음 받침에서
          sellBase: 0, held: 0, lastClose: b.close, pending: { buy: null, sells: [], all: null }, events: [] }
        if (buy(e, V.buy === 'all' ? 9 : 1, b.open, d) > 0) {
          if (V.buy === 'all') e.stage = 9
          open.set(c.tk, e)
        }
      }
      pendingNew = []

      // 2) 종가 판정
      for (const e of open.values()) {
        const k = e.s.at.get(d)
        if (k === undefined) continue
        const bars = e.s.bars
        e.lastClose = bars[k].close
        if (!(bars[k].open > 0)) continue // 거래정지 봉은 신호를 내지 않는다
        e.held++
        const x = ind(e.tk, e.s)
        const j = judge(e, x, bars, k, { rsiWeak })
        if (V.buy === 'all') j.buy = null
        const sells = V.sell === 'all' ? j.sells.filter((s) => s === 3) : j.sells
        if (sells.length) {
          if (!e.exiting) e.sellBase = e.qty
          e.exiting = true
          for (const s of sells) e.sold.add(s)
          e.pending.sells = sells.sort()
        } else if (j.buy) e.pending.buy = j.buy
        if (bars[k].close <= (e.cost / e.qty) * (1 - stopPct / 100)) e.pending.all = '(손절)'
        else if (e.held >= maxHold) e.pending.all = '(보유 상한)'
      }
      for (const [tk, s] of series) {
        if (open.has(tk)) continue
        const k = s.at.get(d)
        if (k === undefined || k < WARMUP || isProductLike(s.name)) continue
        const b = s.bars[k]
        if (b.close < MIN_PRICE || !(b.open > 0)) continue
        const x = ind(tk, s)
        if (entry === 'cloud' ? !cloudSupport(x, s.bars, k, look) : !(fin(x.rsi[k - 1]) && fin(x.rsi[k]) && x.rsi[k - 1] < 30 && x.rsi[k] >= 30)) continue
        let v = 0
        for (let q = k - 19; q <= k; q++) v += s.bars[q].close * s.bars[q].volume
        v /= 20
        if (v < minValue * 1e8) continue
        pendingNew.push({ tk, s, value: v })
      }
      pendingNew.sort((a, b) => b.value - a.value)
      const eq = eqOf(d)
      daily.push(eq / prevEq - 1)
      prevEq = eq
    }
    // 끝 — 남은 보유는 마지막 종가로 평가만(실현 집계 제외)
    const st = curveStats(daily)
    const n = closed.length
    const years = {}
    days.forEach((d, i) => (years[d.slice(0, 4)] ??= []).push(daily[i]))
    const byYear = Object.fromEntries(Object.entries(years).map(([y, rs]) => [y, curveStats(rs).totalPct]))
    const pnlAll = closed.reduce((a, c) => a + c.pnl, 0)
    const top = [...closed].sort((a, b) => b.pnl - a.pnl).slice(0, 10)
    const top10Pnl = top.reduce((a, c) => a + c.pnl, 0)
    const byStage = {}
    for (const c of closed) {
      const g = (byStage[c.stage] ??= { n: 0, win: 0, pnl: 0, invested: 0 })
      g.n++
      g.win += c.pnl > 0 ? 1 : 0
      g.pnl += c.pnl
      g.invested += c.invested
    }
    const whys = {}
    for (const c of closed) whys[c.why] = (whys[c.why] ?? 0) + 1
    out.variants[vk] = {
      label: V.label.replace('RSI 회복', entryLabel),
      ...st,
      byYear,
      realizedPnl: Math.round(pnlAll),
      top10Pnl: Math.round(top10Pnl),
      top10: top.map((c) => ({ tk: c.tk, start: c.start, end: c.end, pnl: Math.round(c.pnl) })),
      finalEquity: Math.round(prevEq),
      episodes: n,
      openAtEnd: open.size,
      winRate: n ? Number(((closed.filter((c) => c.pnl > 0).length / n) * 100).toFixed(1)) : null,
      pnlPerInvestedPct: n ? Number(((closed.reduce((a, c) => a + c.pnl, 0) / closed.reduce((a, c) => a + c.invested, 0)) * 100).toFixed(2)) : null,
      lastExit: whys,
      byStage: Object.fromEntries(Object.entries(byStage).map(([k, g]) => [k, { n: g.n, winRate: Number(((g.win / g.n) * 100).toFixed(1)), pnlPerInvestedPct: Number(((g.pnl / g.invested) * 100).toFixed(2)) }])),
    }
  }
  return out
}

function print(r) {
  console.log(`\n📋 1:2:6 분할 매매 · 진입 ${r.entry === 'cloud' ? `구름 지지(돌파 후 ${r.look}일 안)` : 'RSI 30 회복'} · ${r.from}~${r.to} · RSI 약화 ${r.rsiWeak} · 손절 ${r.stopPct}% · 회차 예산 ${r.posPct}% × 최대 ${r.maxPos} · 거래대금 ≥ ${r.minValue}억 · 슬리피지 편도 ${r.slip}%\n`)
  for (const [k, v] of Object.entries(r.variants)) {
    console.log(`${k.padEnd(6)} ${v.label}`)
    console.log(`       누적 ${v.totalPct}% · CAGR ${v.cagrPct}% · MDD ${v.mddPct}% · 회차 ${v.episodes}(미청산 ${v.openAtEnd}) · 승률 ${v.winRate}% · 투입 대비 ${v.pnlPerInvestedPct}%`)
    console.log(`       단계별(마지막 매수 단계 1·2·6·9=전량): ${Object.entries(v.byStage).map(([s, g]) => `${s}→${g.n}건 승률 ${g.winRate}% 투입 대비 ${g.pnlPerInvestedPct}%`).join(' · ')}`)
    console.log(`       마지막 청산 사유: ${Object.entries(v.lastExit).map(([w, c]) => `${w} ${c}`).join(' · ')}`)
    console.log(`       연도별: ${Object.entries(v.byYear).map(([y, t]) => `${y} ${t}%`).join(' · ')}`)
    console.log(`       실현 손익 ${(v.realizedPnl / 1e6).toFixed(1)}백만 중 상위 10건 ${(v.top10Pnl / 1e6).toFixed(1)}백만 → 상위 10건 제외 ${((v.realizedPnl - v.top10Pnl) / 1e6).toFixed(1)}백만`)
  }
  console.log('\n  ⚠️ 분석 도구이며 투자 자문이 아닙니다. 과거 재현은 미래 성과를 보장하지 않습니다.\n')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (n, d) => {
    const i = process.argv.indexOf(n)
    return i >= 0 ? process.argv[i + 1] : d
  }
  const num = (n, d) => {
    const v = Number(arg(n, d))
    if (!Number.isFinite(v) || v <= 0) throw new Error(`${n} 는 양수여야 한다`)
    return v
  }
  const base = {
    from: arg('--from', '20160101'),
    to: arg('--to', '20231031'),
    rsiWeak: num('--rsi-weak', 70),
    entry: (() => {
      const v = arg('--entry', 'rsi')
      if (!['rsi', 'cloud'].includes(v)) throw new Error('--entry 는 rsi 또는 cloud')
      return v
    })(),
    look: num('--look', 20),
    stopPct: num('--stop', 8),
    posPct: num('--pos', 10),
    maxPos: num('--max-pos', 10),
    minValue: num('--min-value', 50),
    maxHold: num('--max-hold', 120),
    slip: Number(arg('--slip', 0)),
  }
  if (!(base.slip >= 0)) throw new Error('--slip 는 0 이상')
  const tag = arg('--tag', '')
  if (process.argv.includes('--grid')) {
    // 강건성 격자(2026-12-09 사전 고정 · ⛔ 결과를 보고 칸을 고치지 마라): 기준 · 돌파 후 기간 10/30 · 손절 6/10 · 슬리피지 0.1/0.2 — PBUY·ALL 만
    const cells = [['기준', {}], ['look 10', { look: 10 }], ['look 30', { look: 30 }], ['손절 6', { stopPct: 6 }], ['손절 10', { stopPct: 10 }], ['슬립 0.1', { slip: 0.1 }], ['슬립 0.2', { slip: 0.2 }]]
    const rows = []
    console.log(`\n📋 강건성 격자 · 진입 ${base.entry} · ${base.from}~${base.to} (기준: look ${base.look} · 손절 ${base.stopPct}% · 슬립 ${base.slip}%)\n`)
    console.log('칸        변형  누적%     CAGR%  MDD%     회차  투입대비%  상위10 제외 손익(백만)')
    for (const [name, o] of cells) {
      const r = run({ ...base, ...o, only: ['PBUY', 'ALL'] })
      for (const [k, v] of Object.entries(r.variants)) {
        rows.push({ cell: name, variant: k, ...v, top10: undefined })
        console.log(`${name.padEnd(9)} ${k.padEnd(5)} ${String(v.totalPct).padStart(8)} ${String(v.cagrPct).padStart(7)} ${String(v.mddPct).padStart(7)} ${String(v.episodes).padStart(6)} ${String(v.pnlPerInvestedPct).padStart(9)} ${((v.realizedPnl - v.top10Pnl) / 1e6).toFixed(1).padStart(12)}`)
      }
    }
    const file = join(BT_DIR, `fujimoto-126-grid${tag ? `-${tag}` : ''}.json`)
    writeFileSync(file, JSON.stringify({ base, rows }, null, 2))
    console.log(`\n  산출: ${file}\n  ⚠️ 분석 도구이며 투자 자문이 아닙니다. 과거 재현은 미래 성과를 보장하지 않습니다.\n`)
    process.exit(0)
  }
  const r = run(base)
  const file = join(BT_DIR, `fujimoto-126${tag ? `-${tag}` : ''}.json`)
  writeFileSync(file, JSON.stringify(r, null, 2))
  print(r)
  console.log(`  산출: ${file}`)
}
