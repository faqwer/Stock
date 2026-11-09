#!/usr/bin/env node
/**
 * 후보 `DN` DN-0a — 계좌 단위 시뮬레이터 (일봉 · 호출 0 · 캐시 cache/l-backtest/raw 만) (2026-11-04)
 *
 *     node scripts/analysis/dn-account-sim.mjs                    # 세 기간 × (보수·낙관) × (비용 0.25·0.35%p) · 운영 규칙 켬
 *     node scripts/analysis/dn-account-sim.mjs --no-stale         # STALE_POSITION(보유 5일 초과·수익 <2% → 익일 시가) 끔
 *     node scripts/analysis/dn-account-sim.mjs --no-rollover      # 장후 손절선 상향·익절 재계산 끔(종가 손절·보유 상한은 유지)
 *     node scripts/analysis/dn-account-sim.mjs --only p2016       # 한 기간만
 *
 * L 4~6회차(거래당 평균 · 날마다 독립 · 보유 0)와 다른 점 — **보유가 이어진다**:
 *   - 1단계 선발 = `l-backtest-run.mjs::run`(같은 함수) · 2단계 = `l-plan-replay.mjs::planDay`(운영 함수 그대로)
 *     단 **보유 반영**: 빈 슬롯 = 국면 상한 − 보유 · 보유 티커 제외 · 전략별 보유 수(정원) · 기준자산 = 전일 종가 평가액.
 *   - 매수는 현금 안에서만(운영규칙 4) — 모자라면 **그 후보를 건너뛴다**(수량 조정 없음 · `E-6` 매수 축과 같은 결).
 *   - 장중(일봉 근사 · 4회차 §8.1): 손절 우선 · 같은 봉 = 손절 · 1차 익절 50% → 트레일링(전 봉까지 최고가) · 2차 익절 나머지 ·
 *     다음 봉부터 갭이면 시가 체결. 진입 봉의 손절은 저가(보수) 또는 종가(낙관)로 판정.
 *   - 장후(`rollover-lines.mjs::rollover` 의 **사본** — 그 파일은 최상위 부작용이 있어 import 불가):
 *     종가 ≤ 손절선 → 익일 시가 · 보유 상한(LW 1일)·STALE → 익일 시가 · 4분기 손절 상향/익절 재계산(상향만).
 *     ⚠️ 파생 청산선 사영(§6.3.2 L1·L2)은 빠져 있다 — 운영보다 손절선이 덜 조여진다. 운영 rollover 가 바뀌면 이 사본도 고친다.
 * 재현하지 않는 것: 재무 D·공시 배제·일일 손실 한도·하락장 11:00 마감·손실 재진입 차단·월간 보유(코어)·09:03 = t 시가 근사.
 * 권리 이벤트(비수정주가 일간 ±31% 초과)가 보유 중에 나오면 **전일 종가로 청산 처리**하고 건수를 따로 센다.
 * ⛔ 봉인 데이터(2016 이전 평가 구간)는 `--unseal` 없이 돌지 않는다(DN 계획 §3 — DN-2 최종 파라미터로 단 1회).
 * ⛔ test-gate 미등록 · 캐시 커밋 금지(KRX 약관). 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { ceilToTick, floorToTick } from '../../engine/pricing.mjs'
import { strategyToParams } from '../../engine/state.mjs'
import { strategyRules } from '../../engine/strategyRules.mjs'
import { SETTINGS, STRATEGIES } from '../seed-strategies.mjs'
import { BT_DIR, BT_RAW } from './bt-paths.mjs'
import { minuteFill, walkMinutes } from './minute-bars.mjs'
import { loadPeriod, run } from './l-backtest-run.mjs'
import { PERIODS, fillOf, planDay } from './l-plan-replay.mjs'

const OUT_DIR = BT_DIR
const RAW_DIR = BT_RAW
const START_EQUITY = 100_000_000
const JUMP = 0.31
const argv = process.argv.slice(2)
const flag = (k) => argv.includes(`--${k}`)
const opt = (k) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : null)
const fin = (v) => typeof v === 'number' && Number.isFinite(v)

/**
 * 한 설정으로 한 기간을 돈다. picksByDay = 날짜 → { regime, series, top } (선발은 설정이 같으면 재사용 · preparePeriod).
 * mode = { day0Close, cost, stale, rollover, exitTransform?, eodRule? }
 */
export async function simulate({ tradingDays, idx, from, to, picksByDay, mode, settings = SETTINGS, strategies = STRATEGIES, startEquity = START_EQUITY }) {
  let cash = startEquity
  const positions = [] // { ticker, key, market, s, qty, avg, stop, T1, T2, trail, tp1Filled, active, peak, holdingDays, pendingExit, realized, cost0, entryDay }
  const trades = []
  const curve = []
  let jumpExits = 0
  let skippedCash = 0
  const minuteStats = { day0: 0, day0Daily: 0, day0NoFill: 0, hold: 0 }
  const lastClose = (p, di) => {
    for (let k = di; k >= 0; k--) {
      const i = p.s.at.get(tradingDays[k])
      if (i !== undefined) return p.s.bars[i].close
    }
    return p.avg
  }
  const sell = (p, q, px) => {
    q = Math.min(q, p.qty)
    if (q <= 0) return
    cash += q * px - q * p.avg * mode.cost // 왕복 비용을 매도 시점에 원가 기준으로 뗀다(표시 가정)
    p.realized += q * (px - p.avg) - q * p.avg * mode.cost
    p.qty -= q
  }
  const closeOut = (p, day, why) => {
    trades.push({ day: p.entryDay, exitDay: day, key: p.key, regime: p.regime, ret: p.realized / p.cost0, why, amb: p.amb ?? null, ambDay: p.ambDay ?? (p.amb ? p.entryDay : null), ticker: p.ticker, minuteDay0: !!p.minuteDay0 })
  }
  const evalDays = tradingDays.map((d, di) => ({ d, di })).filter(({ d }) => (!from || d >= from) && (!to || d <= to))
  for (const { d: t, di } of evalDays) {
    // 1) 장 시작 — 예약 청산(익일 시가) · 권리 이벤트
    for (const p of positions) {
      const i = p.s.at.get(t)
      if (i === undefined || i < 1) continue
      const b = p.s.bars[i]
      const prev = p.s.bars[i - 1].close
      if (Math.abs(b.open / prev - 1) > JUMP || Math.abs(b.close / prev - 1) > JUMP) {
        sell(p, p.qty, prev)
        jumpExits++
        closeOut(p, t, 'JUMP')
        continue
      }
      if (p.pendingExit) {
        sell(p, p.qty, b.open)
        closeOut(p, t, p.pendingExit)
      }
    }
    // 2) 장중 — 기존 보유(진입 봉이 아닌 날)
    for (const p of positions) {
      if (p.qty <= 0) continue
      const i = p.s.at.get(t)
      if (i === undefined) continue
      const b = p.s.bars[i]
      // 분봉이 있으면 장중 순서를 분 단위로 판정한다(mode.minute · 없으면 아래 일봉 근사)
      const mb = mode.minute?.(p.ticker, t, b)
      if (mb) {
        minuteStats.hold++
        walkMinutes(p, mb, 0, (q, px) => sell(p, q, px))
        if (p.qty <= 0) closeOut(p, t, 'INTRADAY')
        continue
      }
      const level = p.active ? Math.max(p.stop, p.peak * (1 - p.trail)) : p.stop
      if (b.open <= level) sell(p, p.qty, b.open)
      else if (b.low <= level) {
        // 일봉 모호성 — 같은 봉에 익절선에도 닿았다면 어느 쪽이 먼저였는지 모른다(여기선 손절 우선 가정)
        if (b.high >= (p.tp1Filled ? p.T2 : p.T1)) (p.amb ??= 'SAME_BAR'), (p.ambDay ??= t)
        sell(p, p.qty, level)
      }
      else {
        if (!p.tp1Filled && b.high >= p.T1) {
          sell(p, p.qty > 1 ? Math.floor(p.qty / 2) : p.qty, Math.max(b.open, p.T1))
          p.tp1Filled = true
          if (!p.active) (p.active = true), (p.peak = p.T1)
        }
        if (p.qty > 0 && p.tp1Filled && b.high >= p.T2) sell(p, p.qty, Math.max(b.open, p.T2))
        if (p.active) p.peak = Math.max(p.peak, b.high)
      }
      if (p.qty <= 0) closeOut(p, t, 'INTRADAY')
    }
    for (let k = positions.length - 1; k >= 0; k--) if (positions[k].qty <= 0) positions.splice(k, 1)

    // 3) 신규 진입 — 2단계 계획(보유 반영)
    const pk = picksByDay.get(t)
    if (pk) {
      const equity = cash + positions.reduce((a, p) => a + p.qty * lastClose(p, di - 1), 0)
      const heldByKey = new Map()
      for (const p of positions) heldByKey.set(p.key, (heldByKey.get(p.key) ?? 0) + 1)
      // 빈 슬롯 = 국면 상한 − 보유(build-plan freeSlots 와 같은 축 · 단기 매매 몫만 — 이 시뮬레이터에 코어 없음)
      const capOf = pk.regime === 'DOWNTREND' ? null : settings[`${pk.regime.toLowerCase()}_max_positions`]
      const { planned, cap } = await planDay({
        t, regime: pk.regime, series: pk.series, top: pk.top, settings, strategies,
        heldByKey, slots: Math.max(0, (capOf ?? Infinity) - positions.length), exclude: new Set(positions.map((p) => p.ticker)), baseEquity: equity,
      })
      const room = Math.max(0, cap - positions.length) // DOWNTREND 상한(상수)은 planDay 가 낸 cap 으로 다시 자른다
      // mode.exitTransform — DN-1 H2 V4(ATR 청산선) 처럼 계획 뒤 청산선만 덮어쓰는 변형. null 이면 운영 계획 그대로.
      for (const c of planned.slice(0, room).map((x) => (mode.exitTransform ? mode.exitTransform(x) : x)).filter(Boolean)) {
        const b = c._series.bars[c._ti]
        let fill = fillOf(c, b, c._trig)
        if (fill === null) continue
        const mb = mode.minute?.(c.ticker, t, b)
        let mk = null
        if (mb) {
          const mf = minuteFill(c, mb, c._trig)
          if (!mf) {
            minuteStats.day0NoFill++ // 일봉으론 체결 · 분봉으론 09:03 이후 진입 창을 안 지났다
            continue
          }
          fill = mf.fill
          mk = mf.k
        }
        const qty = Math.floor(c.budgetKRW / fill)
        if (qty < 1) continue
        if (qty * fill > cash) {
          skippedCash++
          continue
        }
        cash -= qty * fill
        const p = {
          ticker: c.ticker, key: c.strategyKey, market: c.market, s: c._series, qty, avg: fill,
          stop: c.stopLoss.price, T1: c.takeProfit[0].price, T2: c.takeProfit[1].price, trail: c.trailingStop.trailPct / 100,
          tp1Filled: false, active: false, peak: null, holdingDays: 0, pendingExit: null, realized: 0, cost0: qty * fill, entryDay: t, regime: pk.regime,
        }
        if (mb) {
          minuteStats.day0++
          p.minuteDay0 = true
          walkMinutes(p, mb, mk + 1, (q, px) => sell(p, q, px))
          if (p.qty <= 0) closeOut(p, t, 'DAY0')
          else positions.push(p)
          continue
        }
        minuteStats.day0Daily++
        // 진입 봉 — 손절은 저가(보수) 또는 종가(낙관) · 익절은 지정가
        // 일봉 모호성 — 진입 봉 저가가 손절선 이하인데 종가는 위: 저가가 진입 전인지 후인지 모른다
        if (b.low <= p.stop && b.close > p.stop) p.amb = 'DAY0_LOW'
        const lowSeen = mode.day0Close ? b.close : b.low
        if (lowSeen <= p.stop) sell(p, p.qty, mode.day0Close ? b.close : p.stop)
        else {
          if (b.high >= p.T1) {
            sell(p, p.qty > 1 ? Math.floor(p.qty / 2) : p.qty, p.T1)
            p.tp1Filled = true
            p.active = true
            p.peak = p.T1
          }
          if (p.qty > 0 && p.tp1Filled && b.high >= p.T2) sell(p, p.qty, p.T2)
          if (p.active) p.peak = Math.max(p.peak, b.high)
        }
        if (p.qty <= 0) closeOut(p, t, 'DAY0')
        else positions.push(p)
      }
    }

    // 4) 장후 재배치 — rollover-lines.mjs::rollover 사본(파생 사영 제외)
    for (const p of positions) {
      const i = p.s.at.get(t)
      if (i === undefined) continue
      const close = p.s.bars[i].close
      const pnlPct = ((close - p.avg) / p.avg) * 100
      if (p.stop && close <= p.stop) {
        p.pendingExit = 'STOP_BELOW_CLOSE'
        continue
      }
      // mode.eodRule — DN-1 H3 처럼 장후 판정으로 익일 시가 청산을 거는 변형(운영 `eodExit NEXT_OPEN` 장치와 같은 결)
      const why = mode.eodRule?.(p, i)
      if (why) {
        p.pendingExit = why
        continue
      }
      const maxHold = strategyRules[p.key]?.maxHoldingDays ?? null
      const maxHoldDue = Number.isInteger(maxHold) && p.holdingDays + 1 >= maxHold
      const staleDue = mode.stale && p.holdingDays > 5 && pnlPct < 2
      if (staleDue || maxHoldDue) {
        p.pendingExit = staleDue ? 'STALE_POSITION' : 'MAX_HOLDING_DAYS'
        continue
      }
      if (mode.rollover) {
        const prm = strategyToParams(strategies[p.key])
        if (pnlPct >= 6) {
          if (p.avg < close && p.avg > p.stop) p.stop = floorToTick(p.avg, p.market)
          if (!p.active) (p.active = true), (p.peak = close)
        } else if (pnlPct >= 0) {
          const ns = close * (1 + prm.stopLossPct / 100)
          if (ns > 0 && ns < close && ns > p.stop) p.stop = floorToTick(ns, p.market)
        } else if (pnlPct >= -2) {
          if (!p.tp1Filled) {
            const nt = p.avg * (1 + prm.takeProfit1Pct / 100)
            if (nt > p.avg) p.T1 = ceilToTick(nt, p.market)
          }
        } else if (!p.tp1Filled) {
          const esc = p.avg * 1.02
          if (esc < p.T1) p.T1 = ceilToTick(esc, p.market)
        }
      }
      p.holdingDays++
    }
    // 5) 평가
    const invested = positions.reduce((a, p) => a + p.qty * lastClose(p, di), 0)
    curve.push({ day: t, equity: cash + invested, invested })
  }
  // 기간 끝 — 남은 보유는 마지막 종가로 평가 청산
  const lastDi = evalDays.at(-1)?.di ?? 0
  for (const p of positions) {
    sell(p, p.qty, lastClose(p, lastDi))
    closeOut(p, evalDays.at(-1)?.d, 'END')
  }
  return { ...summarize({ curve, trades, jumpExits, skippedCash, idx, tradingDays, evalDays, startEquity }), minuteStats }
}

function stat(xs) {
  const n = xs.length
  if (!n) return { n }
  const m = xs.reduce((a, b) => a + b, 0) / n
  const sd = n > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1)) : null
  return { n, mean: m, win: xs.filter((x) => x > 0).length / n, t: sd ? m / (sd / Math.sqrt(n)) : null }
}

function summarize({ curve, trades, jumpExits, skippedCash, idx, tradingDays, evalDays, startEquity }) {
  if (!curve.length) return { days: 0 }
  const end = curve.at(-1).equity
  const years = curve.length / 252
  const START_EQUITY = startEquity
  let peak = -Infinity
  let mdd = 0
  for (const c of curve) {
    peak = Math.max(peak, c.equity)
    mdd = Math.min(mdd, c.equity / peak - 1)
  }
  const bench = {}
  for (const m of ['KOSPI', 'KOSDAQ']) {
    const a = idx[m][evalDays[0].di - 1]?.close ?? idx[m][evalDays[0].di].close
    const b = idx[m][evalDays.at(-1).di].close
    bench[m] = b / a - 1
  }
  const byYear = {}
  let prevEq = START_EQUITY
  for (const c of curve) {
    const y = c.day.slice(0, 4)
    byYear[y] ??= { start: prevEq }
    byYear[y].end = c.equity
    prevEq = c.equity
  }
  const by = (f) => Object.fromEntries(Object.entries(trades.reduce((o, x) => ((o[f(x)] ??= []).push(x.ret), o), {})).map(([k, v]) => [k, stat(v)]))
  return {
    days: curve.length,
    total: end / START_EQUITY - 1,
    cagr: (end / START_EQUITY) ** (1 / years) - 1,
    mdd,
    exposure: curve.reduce((a, c) => a + c.invested / c.equity, 0) / curve.length,
    trades: stat(trades.map((x) => x.ret)),
    byStrategy: by((x) => x.key),
    ambiguity: Object.fromEntries(Object.entries(trades.reduce((o, x) => ((o[x.key] ??= []).push(x), o), {})).map(([k, v]) => {
      const clean = v.filter((x) => !x.amb)
      return [k, { n: v.length, day0Low: v.filter((x) => x.amb === 'DAY0_LOW').length, sameBar: v.filter((x) => x.amb === 'SAME_BAR').length, clean: stat(clean.map((x) => x.ret)), ambWins: v.filter((x) => x.amb && x.ret > 0).length }]
    })),
    byExit: Object.fromEntries(Object.entries(trades.reduce((o, x) => ((o[x.why] = (o[x.why] ?? 0) + 1), o), {}))),
    byYear: Object.fromEntries(Object.entries(byYear).map(([y, v]) => [y, v.end / v.start - 1])),
    jumpExits,
    skippedCash,
    bench,
    tradeList: trades,
  }
}

/** ATR20 청산선(DN-1 H2 V4 · H1 V3·V4 공유) — ATR·기준가를 모르면 그 후보를 버린다(지어내지 않는다). */
export function atrExit(c) {
  const ref = c.entry?.splits?.[0]?.price
  const a = c._ind?.atr20
  if (!(ref > 0) || !(a > 0)) return null
  const stop = floorToTick(ref - 2 * a, c.market)
  if (!(stop > 0) || stop >= ref) return null
  return {
    ...c,
    stopLoss: { ...c.stopLoss, price: stop },
    takeProfit: [{ ...c.takeProfit[0], price: ceilToTick(ref + 3 * a, c.market) }, { ...c.takeProfit[1], price: ceilToTick(ref + 6 * a, c.market) }],
    trailingStop: { ...c.trailingStop, trailPct: ((1.5 * a) / ref) * 100 },
  }
}
/** 기간 하나의 원천 + 선발(설정 고정 · run() 그대로)을 모은다 — 같은 설정의 여러 mode 가 재사용한다. */
export async function preparePeriod(P, { settings = SETTINGS, strategies = STRATEGIES, regimeMode = 'default', liquidN = null } = {}) {
  const data = loadPeriod({ rawDir: RAW_DIR, loadFrom: P.loadFrom, to: P.to })
  const picksByDay = new Map()
  await run({
    rawDir: RAW_DIR, outDir: OUT_DIR, from: P.from, to: P.to, loadFrom: P.loadFrom, H: 5, tag: `dn-${P.tag}-${regimeMode}${liquidN ? `-liq${liquidN}` : ''}`, quiet: true, settings, strategies, regimeMode, liquidN,
    onDay: ({ t, regime, series, top, activeKeys }) => {
      if (activeKeys?.length) picksByDay.set(t, { regime, series, top })
    },
  })
  return { tradingDays: data.tradingDays, idx: data.idx, picksByDay, from: P.from, to: P.to, settings, strategies }
}

// ── CLI ──────────────────────────────────────────────────────────────────────
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  const only = opt('only')
  const periods = PERIODS.filter((P) => !only || P.tag === only)
  for (const P of periods) {
    if (!flag('unseal') && (P.from ?? P.loadFrom) < '20150101') {
      process.stderr.write(`⛔ ${P.tag}: 봉인 구간(2016 이전 평가) — --unseal 없이 돌지 않는다(DN 계획 §3)\n`)
      process.exit(1)
    }
  }
  const base = { stale: !flag('no-stale'), rollover: !flag('no-rollover') }
  const pc = (v) => (fin(v) ? `${(v * 100).toFixed(2)}%` : '-')
  const out = { generatedAt: new Date().toISOString(), START_EQUITY, mode: base, runs: {} }
  for (const P of periods) {
    const prep = await preparePeriod(P)
    for (const day0Close of [false, true]) {
      for (const cost of [0.0025, 0.0035]) {
        const mode = { ...base, day0Close, cost }
        const r = await simulate({ ...prep, mode })
        const id = `${P.tag}|${day0Close ? '낙관' : '보수'}|${(cost * 100).toFixed(2)}`
        out.runs[id] = r
        console.log(`[${id}] 일수 ${r.days} · 총 ${pc(r.total)} · 연 ${pc(r.cagr)} · MDD ${pc(r.mdd)} · 노출 ${pc(r.exposure)} · 거래 ${r.trades.n} 평균 ${pc(r.trades.mean)} 승률 ${pc(r.trades.win)} · 권리청산 ${r.jumpExits} · 현금부족 ${r.skippedCash} · KOSPI ${pc(r.bench.KOSPI)} KOSDAQ ${pc(r.bench.KOSDAQ)}`)
      }
    }
  }
  const suffix = `${only ? `-${only}` : ''}${base.stale ? '' : '-nostale'}${base.rollover ? '' : '-norollover'}`
  writeFileSync(join(OUT_DIR, `dn-account${suffix}.json`), JSON.stringify(out, null, 2))
}
