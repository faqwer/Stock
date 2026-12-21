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
 *   ↳ 후보 `DS`(2026-11-11) — `mode.ops` 를 주면 코어·L1·일일 손실·DE·운영 기준자산·흐름 함수를 켠다(기본 꺼짐 = 위 동작 그대로 ·
 *     러너 scripts/analysis/ds-account-run.mjs · 스펙 docs/WORK-2026-11-11-integrated-account-backtest-spec.md).
 * 권리 이벤트(비수정주가 일간 ±31% 초과)가 보유 중에 나오면 **전일 종가로 청산 처리**하고 건수를 따로 센다.
 * ⛔ 봉인 데이터(2016 이전 평가 구간)는 `--unseal` 없이 돌지 않는다(DN 계획 §3 — DN-2 최종 파라미터로 단 1회).
 * ⛔ test-gate 미등록 · 캐시 커밋 금지(KRX 약관). 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { allocateCandidates, capitalPcts, computeCapitalPlan, coreSellProceedsKRW, coreTargetBudgetKRW, coreTargetQty, coreTargetWeights, freeSlots, planCoreCandidate, regimeMultiplierFor, withFrozenCore } from './coreSim.mjs'
import { resolveIntradayTrigger } from '../../engine/intradayTrigger.mjs'
import { LEADER_L1_KEY, planLeaderCandidate } from '../../engine/leaderL1.mjs'
import { ceilToTick, floorToTick } from '../../engine/pricing.mjs'
import { isDailyLossBreached, openingCarryKRW } from '../../engine/risk.mjs'
import { MAX_HOLD as PANIC_MAX_HOLD, PANIC_KEY, STOP_RATIO_PCT as PANIC_STOP_PCT } from '../../engine/panicRebound.mjs'
import { DOWNTREND_ELIGIBLE_KEYS, DOWNTREND_EXPOSURE_PCT, DOWNTREND_MAX_POSITIONS, resolveActiveStrategies, strategyCapacity, strategyHeldCount, strategyToParams } from '../../engine/state.mjs'
import { strategyEntryBlock, strategyRules } from '../../engine/strategyRules.mjs'
import { applyDerivedLines, baseEquityOf, fillSatelliteFlows, fillSatellites, oneShareBudget, planCandidate, quoteLineViolations, resolveEntryRef, satelliteInputsOf } from '../build-plan.mjs'
import { SETTINGS, STRATEGIES } from '../seed-strategies.mjs'
import { BT_DIR, BT_RAW } from './bt-paths.mjs'
import { ENTRY_FROM, minuteFill, walkMinutes } from './minute-bars.mjs'
import { loadPeriod, run } from './l-backtest-run.mjs'
import { PERIODS, fillOf, planDay } from './l-plan-replay.mjs'

const OUT_DIR = BT_DIR
const RAW_DIR = BT_RAW
const START_EQUITY = 100_000_000
const CORE_KEY = 'core-monthly-factor' // EK-2 — ETF 포지션의 전략 키(바구니와 같은 월간 보유 · tradeList 는 etf:true 로 가른다)
const JUMP = 0.31
const argv = process.argv.slice(2)
const flag = (k) => argv.includes(`--${k}`)
const opt = (k) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : null)
const fin = (v) => typeof v === 'number' && Number.isFinite(v)

/**
 * 한 설정으로 한 기간을 돈다. picksByDay = 날짜 → { regime, series, top } (선발은 설정이 같으면 재사용 · preparePeriod).
 * mode = { day0Close, cost, stale, rollover, exitTransform?, eodRule?, ops? }
 * mode.ops — 후보 `DS` 통합 계좌(월간 보유 + 주도주 L1 + 단기 매매 · 스펙 docs/WORK-2026-11-11-integrated-account-backtest-spec.md).
 *   없으면(기본) 아래 경로는 DN-0a 와 바이트 동일하다(P0). 있으면 하루 순서가 운영 순서(R4)로 바뀐다:
 *   권리 이벤트(R10) → 09:00 예약 매도 → 시가 일일 손실 판정 → 09:03 계획(코어 → 단기 흐름 · 운영 함수) → 체결 → 장중 → 장중 일일 손실 판정 → 장후.
 *   ops = { core, l1, dailyLoss: 'DT'|'PRE_DT'|null, de, baseEquity: 'cost'|'mtm', series, regimeAt, ordinal, snapshots, l1Judgments, l1E, basisEvents, lossLimit }
 *   ops.swing(후보 DW·DY · 선택) = virtual-swing.mjs::s2aOps·dxOps 반환 — 세 번째 단기 흐름(가상 스윙 · { tag, vkey, rankKey, signals, plan, eod }). 없으면 아래 경로 무변화.
 *   ops.coreRegimeFree·coreVolScale(후보 EB · 선택) — 하락장 날에도 월간 트랙(국면 배율 1 · 불변식 5 해제) · 코어 상한 × s(t). 없으면 아래 경로 무변화.
 *   ops.sizeBudget(사이징 실험 · 선택) = (candidate, 'short'|'l1') → 예산(원) — 단기·L1 진입 수량의 예산만 바꾼다(코어·가상 스윙 무관). 없으면 c.budgetKRW.
 *   ops.coreEtf(후보 EK-2 · 선택) = { code, series } — 재조정일 바구니 내림 잔여로 지수 ETF 를 산다(코어 몫 · 손절 없음 · 다음 재조정에서 다시 맞춤). 없으면 아래 경로 무변화.
 */
export async function simulate({ tradingDays, idx, from, to, picksByDay, mode, settings = SETTINGS, strategies: strategiesIn = STRATEGIES, startEquity = START_EQUITY }) {
  // EU ③ — 시딩 상수·로컬 맵에서 월간 보유 행이 빠졌다. 옛 정책 재현을 위해 없을 때만 동결 사본을 더한다(coreSim.mjs).
  const strategies = withFrozenCore(strategiesIn)
  const ops = mode.ops ?? null
  // 후보 GA(분석 전용) — 익절 없는 전략 하나에 전량 익절선(체결가 × (1 + pct%) · 호가 올림). 미지정 = Infinity(현행 그대로).
  //   T1 = T2 라 기존 장중·분봉 경로가 같은 봉에서 전량을 판다 · 진입 봉은 tpDay0 가 손절 판정 뒤에 본다(손절 우선).
  const tpOf = (key, fill, market) => (ops?.tpOverride?.key === key ? ceilToTick(fill * (1 + ops.tpOverride.pct / 100), market) : Infinity)
  const tpDay0 = (p, b) => {
    if (p.qty > 0 && b.high >= p.T1) sell(p, p.qty, p.T1), (p.tp1Filled = true)
  }
  let cash = startEquity
  const positions = [] // { ticker, key, market, s, qty, avg, stop, T1, T2, trail, tp1Filled, active, peak, holdingDays, pendingExit, realized, cost0, entryDay } (+ ops: bucket, l1Stop)
  const trades = []
  const curve = []
  let jumpExits = 0
  let skippedCash = 0
  const minuteStats = { day0: 0, day0Daily: 0, day0NoFill: 0, hold: 0 }
  // ops 전용 집계 — 기본 경로는 읽지도 쓰지도 않는다
  const X = ops && {
    day: null, // 그날 장부 { base, realized, book, limit, lossToday, tripped }
    prevLoss: new Set(), // 직전 거래일 손실 청산 티커(DE)
    trips: [],
    de: { cutoffApplied: 0, cutoffBlocked: 0, cutoffUnknown: 0, lossReentryBlocked: 0 },
    skipped: { core: 0, l1: 0, short: 0 },
    rebalances: [],
    consumed: new Set(),
    snapshotFailed: new Set(),
    l1: { entries: 0, rotations: 0, stops: 0, entryLog: [], rotationLog: [] },
    corpActions: 0,
    traded: { core: 0, l1: 0, short: 0 },
    // 후보 DW·DY — ops.swing 이 있을 때만 요약에 나간다(키 = tag · s2a 는 DW 4키 그대로 = DW parity · dx 는 heldOther 를 더한다)
    //   heldSkipped = 신호 중 **모든 몫**(코어·L1·단기 · 자기 몫 포함) 보유 티커 수 · heldOther = 그중 자기 몫(vkey)을 뺀 보유
    // 후보 FT-E(백테스트) — ops.panic 이 있을 때만 요약에 나간다(신호일 · 매수 · 자리 없음 · 현금 부족)
    panic: ops?.panic ? { events: 0, buys: 0, noSlot: 0, cashSkip: 0 } : null,
    // 후보 GH(분석 전용) — ops.gh 가 있을 때만 요약에 나간다(신호 · 매수 · 자리 없음 · 현금 부족 · 손실 재진입 차단 · ATR 불가 · ETF 양보 · ETF 조건 청산)
    gh: ops?.gh ? { signals: 0, buys: 0, noSlot: 0, cashSkip: 0, lossBlocked: 0, noAtr: 0, yielded: 0, condExit: 0 } : null,
    swing: ops?.swing ? { signals: 0, heldSkipped: 0, planned: 0, entered: 0, ...(ops.swing.tag === 's2a' ? {} : { heldOther: 0 }) } : null,
    // 후보 DZ — 코어 공백(트립으로 코어를 판 날의 di → 다음 코어 매수 체결) · ⓐ1 재편입 대기(트립일). 출력은 ops.coreMetrics 일 때만.
    coreGapFrom: null,
    reentryGaps: [],
    volScales: [], // 후보 EB — V3 재조정일 s(출력은 ops.coreVolScale 일 때만)
    coreReentryPending: null,
    reentries: [], // 후보 EK-3 — 대기 해제(재편입 실행) 기록 { tripDay, day, gap } · 출력은 ops.coreReentry 일 때만
    // 후보 EK-2 — ops.coreEtf 일 때만 요약에 나간다
    etf: { rebalances: 0, missing: 0, cashSkipped: 0, residual: 0, unused: 0, qtyLast: 0, qtyMax: 0 },
  }
  // 후보 GD(2026-12-15) — 거래정지 봉(KRX 원자료 시가·고가·저가 0 · 종가 = 기준가)은 체결할 수 없다.
  //   보유 경로(예약 청산·장중·일일손실 청산)는 그 봉을 건너뛰고, 그 뒤 거래가 한 번도 없으면(상장폐지·주식교환) 정지 첫날 종가로 정리한다(DELISTED).
  //   옛 경로는 시가 0 을 체결가로 써서 2023-01-30 메리츠화재(주식교환) L1 을 −100% 로 팔았다.
  const halted = (b) => !(b.open > 0)
  const haltedAt = (p, t) => {
    const i = p.s.at.get(t)
    return i !== undefined && halted(p.s.bars[i])
  }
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
    if (ops) {
      // R3-4 — DE·일일 손실용 실현손익은 비용 제외(체결가 − 평단) × 수량 · 손실 체결은 그날 손실 청산 티커
      const pnl = q * (px - p.avg)
      if (X.day) {
        X.day.realized += pnl
        X.day.realizedBy[p.bucket] += pnl // 후보 DZ ⓑ3 — 몫별 실현(합은 realized 와 같은 값 · 현행 판정은 읽지 않는다)
        if (pnl < 0) X.day.lossToday.add(p.ticker)
      }
      X.traded[p.bucket] += q * px
    }
  }
  const closeOut = (p, day, why0) => {
    // 후보 GA — 익절 지정 키는 T1 = T2 라 tp1Filled = 익절 전량 청산이다(손절 집계 L1 stops·byExit 와 섞지 않는다)
    const why = ops?.tpOverride?.key === p.key && p.tp1Filled ? 'TP_OVERRIDE' : why0
    trades.push({ day: p.entryDay, exitDay: day, key: p.key, regime: p.regime, ret: p.realized / p.cost0, why, amb: p.amb ?? null, ambDay: p.ambDay ?? (p.amb ? p.entryDay : null), ticker: p.ticker, minuteDay0: !!p.minuteDay0, ...(ops ? { bucket: p.bucket, pnlKRW: p.realized } : {}), ...(p.etf ? { etf: true } : {}) })
  }
  const prune = () => {
    for (let k = positions.length - 1; k >= 0; k--) if (positions[k].qty <= 0) positions.splice(k, 1)
  }
  const fail = (n, msg) => {
    throw new Error(`[DS] 불변식 ${n} 위반 — ${msg}`)
  }
  const evalDays = tradingDays.map((d, di) => ({ d, di })).filter(({ d }) => (!from || d >= from) && (!to || d <= to))
  for (const { d: t, di } of evalDays) {
    if (ops) opsDayStart(t, di)
    // 1) 장 시작 — 예약 청산(익일 시가) · 권리 이벤트
    for (const p of positions) {
      const i = p.s.at.get(t)
      if (i === undefined || i < 1) continue
      const b = p.s.bars[i]
      const prev = p.s.bars[i - 1].close
      // ops 의 코어·L1 은 권리 이벤트를 opsDayStart(R10)가 이미 처리했다 — JUMP 는 단기 매매만(R10-1)
      if ((!ops || p.bucket === 'short') && (Math.abs(b.open / prev - 1) > JUMP || Math.abs(b.close / prev - 1) > JUMP)) {
        sell(p, p.qty, prev)
        jumpExits++
        closeOut(p, t, 'JUMP')
        continue
      }
      if (halted(b)) {
        if (!p.s.bars.slice(i).some((x) => !halted(x))) {
          sell(p, p.qty, b.close)
          closeOut(p, t, 'DELISTED')
        }
        continue
      }
      if (p.pendingExit) {
        sell(p, p.qty, b.open)
        closeOut(p, t, p.pendingExit)
        if (ops && p.pendingExit === 'L1_ROTATION_OUT') X.l1.rotationLog.push({ day: t, ticker: p.ticker, px: b.open })
      }
    }
    // 2) 장중 — 기존 보유(진입 봉이 아닌 날). ops 는 계획·체결 뒤로 미룬다(R4-7 — 장중 매도 현금이 09:03 매수를 채우지 않게).
    const intraday = () => {
      for (const p of positions) {
        if (p.qty <= 0) continue
        if (ops && (p.bucket === 'core' || p.entryDay === t)) continue // 코어 = 장중 판정 없음(R5-7) · 오늘 진입분은 진입 봉 판정을 이미 받았다
        const i = p.s.at.get(t)
        if (i === undefined) continue
        const b = p.s.bars[i]
        if (halted(b)) continue // 후보 GD — 거래정지 봉은 장중 판정 없음
        // 분봉이 있으면 장중 순서를 분 단위로 판정한다(mode.minute · 없으면 아래 일봉 근사)
        const mb = mode.minute?.(p.ticker, t, b)
        if (mb) {
          minuteStats.hold++
          walkMinutes(p, mb, 0, (q, px) => sell(p, q, px))
          if (p.qty <= 0) closeOut(p, t, 'INTRADAY')
          continue
        }
        const level = p.active ? Math.max(p.stop, p.peak * (1 - p.trail)) : p.stop
        const tp0 = p.tp1Filled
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
        // 불변식 7(일봉) — 손절선에 닿은 봉은 전량 손절로 끝나야 한다(익절·잔량이 있으면 순서가 깨진 것). 분봉 경로는 walkMinutes 순서가 보장(단언 없음).
        if (ops && b.low <= level && (p.qty > 0 || p.tp1Filled !== tp0)) fail(7, `${p.ticker} ${t} 손절선 ${level} 터치 봉에서 손절 아닌 결과`)
        if (p.qty <= 0) closeOut(p, t, 'INTRADAY')
      }
      prune()
    }
    if (!ops) intraday()
    else {
      prune()
      dailyLossCheck(t, di, 'open')
    }

    // 3) 신규 진입 — 2단계 계획(보유 반영)
    const tryEnter = (c, regime) => {
      const b = c._series.bars[c._ti]
      let fill = fillOf(c, b, c._trig)
      if (fill === null) return
      const mb = mode.minute?.(c.ticker, t, b)
      let mk = null
      if (mb) {
        const mf = minuteFill(c, mb, c._trig)
        if (!mf) {
          minuteStats.day0NoFill++ // 일봉으론 체결 · 분봉으론 09:03 이후 진입 창을 안 지났다
          return
        }
        fill = mf.fill
        mk = mf.k
      }
      if (ops?.de && deBlocked(c, mb ? mb[mk].t : null)) return
      // 후보 GL(분석 전용 · 백로그 3-68) — 분봉 판정 진입만 · 대상 키만 · 미지정 = 현행
      if (mb && ops?.entryFilter?.keys.includes(c.strategyKey) && chaseBlocked(c, t, mb, mk, fill, ops.entryFilter)) return
      // 후보 GM(분석 전용 · 백로그 3-70) — 터틀만 · 그날 일봉 시가 ≥ 트리거 × (1 + x%) 이면 진입 생략(분봉·일봉 체결 모두) · 미지정 = 현행
      if (Number.isFinite(ops?.turtleGapSkip) && c.strategyKey === 'turtle-20d-breakout') {
        const trig = Number.isFinite(c._trig) ? c._trig : c.entry.triggerPrice
        if (b.open >= trig * (1 + ops.turtleGapSkip / 100)) {
          console.error(`[GM] 생략 ${mode.day0Close ? '낙관' : '보수'} ${t} ${c.ticker} open=${b.open} trig=${trig}`)
          return
        }
      }
      // 사이징 실험(ds-account-run --sizing · 선택) — 없으면 계획 예산 그대로
      const qty = Math.floor((ops?.sizeBudget ? ops.sizeBudget(c, 'short') : c.budgetKRW) / fill)
      if (qty < 1) return
      if (qty * fill > cash) {
        skippedCash++
        if (ops) X.skipped.short++
        return
      }
      if (ops) buyGuard(`${t} 단기 ${c.ticker}`, false, regime)
      cash -= qty * fill
      if (ops) X.traded.short += qty * fill
      const p = {
        ticker: c.ticker, key: c.strategyKey, market: c.market, s: c._series, qty, avg: fill,
        stop: c.stopLoss.price, T1: c.takeProfit[0].price, T2: c.takeProfit[1].price, trail: c.trailingStop.trailPct / 100,
        tp1Filled: false, active: false, peak: null, holdingDays: 0, pendingExit: null, realized: 0, cost0: qty * fill, entryDay: t, regime,
        ...(ops ? { bucket: 'short' } : {}),
      }
      if (mb) {
        minuteStats.day0++
        p.minuteDay0 = true
        walkMinutes(p, mb, mk + 1, (q, px) => sell(p, q, px))
        if (p.qty <= 0) closeOut(p, t, 'DAY0')
        else positions.push(p)
        return
      }
      minuteStats.day0Daily++
      // 진입 봉 — 손절은 저가(보수) 또는 종가(낙관) · 익절은 지정가
      // 일봉 모호성 — 진입 봉 저가가 손절선 이하인데 종가는 위: 저가가 진입 전인지 후인지 모른다
      if (b.low <= p.stop && b.close > p.stop) p.amb = 'DAY0_LOW'
      const lowSeen = mode.day0Close ? b.close : b.low
      if (lowSeen <= p.stop) sell(p, p.qty, mode.day0Close ? b.close : p.stop)
      else {
        if (ops && lowSeen <= p.stop) fail(7, `${p.ticker} ${t} 진입 봉 손절 터치에서 익절 판정`)
        if (b.high >= p.T1) {
          sell(p, p.qty > 1 ? Math.floor(p.qty / 2) : p.qty, p.T1)
          p.tp1Filled = true
          p.active = true
          p.peak = p.T1
        }
        if (p.qty > 0 && p.tp1Filled && b.high >= p.T2) sell(p, p.qty, p.T2)
        if (p.active) p.peak = Math.max(p.peak, b.high)
      }
      if (ops && lowSeen <= p.stop && p.qty > 0) fail(7, `${p.ticker} ${t} 진입 봉 손절 터치 뒤 잔량`)
      if (p.qty <= 0) closeOut(p, t, 'DAY0')
      else positions.push(p)
    }
    const ghStash = ops?.gh?.flow === 'etf' ? ghStashEtf(t) : null // 후보 GH H2 — 우선순위 최하위: 상위 흐름 배정 동안 자리를 비워 둔다(ops 블록 첫 줄은 opsPlan · G-FT18)
    if (ops) {
      await opsPlan(t, di, tryEnter)
      if (ops.panic) panicEnter(t, di) // 후보 FT-E — opsPlan 의 국면 게이트 밖(투매 단독 실행) · ⛔ else 짝을 이 줄에 붙이지 마라
      if (ops.gh) ghEnter(t, di, ghStash) // 후보 GH — EI·투매 뒤(우선순위 EI·투매 > H1 > H2)
    } else {
      const pk = picksByDay.get(t)
      if (pk) {
        const equity = cash + positions.reduce((a, p) => a + p.qty * lastClose(p, di - 1), 0)
        const heldByKey = new Map()
        for (const p of positions) heldByKey.set(p.key, (heldByKey.get(p.key) ?? 0) + 1)
        // 빈 슬롯 = 국면 상한 − 보유(build-plan freeSlots 와 같은 축 · 단기 매매 몫만 — 이 경로에는 코어 없음)
        const capOf = pk.regime === 'DOWNTREND' ? null : settings[`${pk.regime.toLowerCase()}_max_positions`]
        const { planned, cap } = await planDay({
          t, regime: pk.regime, series: pk.series, top: pk.top, settings, strategies,
          heldByKey, slots: Math.max(0, (capOf ?? Infinity) - positions.length), exclude: new Set(positions.map((p) => p.ticker)), baseEquity: equity,
        })
        const room = Math.max(0, cap - positions.length) // DOWNTREND 상한(상수)은 planDay 가 낸 cap 으로 다시 자른다
        // mode.exitTransform — DN-1 H2 V4(ATR 청산선) 처럼 계획 뒤 청산선만 덮어쓰는 변형. null 이면 운영 계획 그대로.
        for (const c of planned.slice(0, room).map((x) => (mode.exitTransform ? mode.exitTransform(x) : x)).filter(Boolean)) tryEnter(c, pk.regime)
      }
    }
    if (ops) {
      intraday()
      dailyLossCheck(t, di, 'intraday')
    }

    // 4) 장후 재배치 — rollover-lines.mjs::rollover 사본(파생 사영 제외 · R13 사본 ① — 원천 scripts/rollover-lines.mjs:332 `function rollover(`)
    for (const p of positions) {
      const i = p.s.at.get(t)
      if (i === undefined) continue
      // 원천 :343-350 — 월간 보유는 맨 앞에서 돌려보낸다(손절·STALE·보유일·라인 재배치 없음 · DN-3 C-3)
      if (ops && p.bucket === 'core') continue
      const close = p.s.bars[i].close
      const pnlPct = ((close - p.avg) / p.avg) * 100
      if (p.stop && close <= p.stop) {
        p.pendingExit = 'STOP_BELOW_CLOSE'
        continue
      }
      // 원천 :366-387 — 주도주 L1: STOP_BELOW_CLOSE 뒤 · 보유일 룰 앞. 고정 손절 · 판정일 F 장후 상위 5 밖이면 익일 시가 교체 매도.
      if (ops && p.bucket === 'l1') {
        if (p.stop !== p.l1Stop) fail(4, `${p.ticker} L1 손절선이 진입 뒤 바뀌었다 (${p.l1Stop} → ${p.stop})`)
        const j = ops.l1Judgments?.get(t)
        if (j?.ok && !j.top.some((x) => x.ticker === p.ticker) && !p.pendingExit) p.pendingExit = 'L1_ROTATION_OUT'
        p.holdingDays++
        continue
      }
      // 후보 DW 규칙 16 · DY 규칙 12 — 가상 스윙: L1 분기 뒤 · eodRule/STALE 앞(STALE·라인 재배치·익절 재계산 면제).
      //   손절은 직전 eod 가 남긴 값 그대로여야 하고(그 밖의 경로가 바꾸면 fail 4) · eod 가 준 새 손절은 상향만(하향 = fail 4 · 운영규칙 2).
      //   청산 = eod.exit(S2a 5일선 등) 또는 보유 상한 → 익일 시가. 진입일 장후가 1일째(DX `di − entryDi + 1` 과 같다).
      if (ops?.swing && p.key === ops.swing.vkey) {
        if (p.stop !== p.swingStop) fail(4, `${p.ticker} ${ops.swing.tag} 손절선이 eod 밖에서 바뀌었다 (${p.swingStop} → ${p.stop})`)
        const r = ops.swing.eod(p, t)
        if (r.stop !== undefined) {
          if (!(r.stop >= p.stop)) fail(4, `${p.ticker} ${ops.swing.tag} 손절선 하향 (${p.stop} → ${r.stop})`)
          p.stop = p.swingStop = r.stop
        }
        if (r.exit) p.pendingExit = r.exit
        else if (p.holdingDays + 1 >= strategyRules[p.key].maxHoldingDays) p.pendingExit = 'MAX_HOLDING_DAYS'
        // 후보 EI-B — closeExit 흐름만: 장후 판정 청산(eod·시간 상한)을 다음 날 시가 대신 **당일 종가**로(운영 15:00 시장가 매도의 일봉 근사).
        //   손절·STOP_BELOW_CLOSE·JUMP·일일 손실은 기존 경로 그대로. 미지정 흐름은 위 두 줄 그대로(다음 날 시가).
        if (ops.swing.closeExit && p.pendingExit) {
          sell(p, p.qty, close)
          closeOut(p, t, `${p.pendingExit}@CLOSE`)
          p.pendingExit = null
          continue
        }
        p.holdingDays++
        continue
      }
      // 후보 GH — 손절선 고정(진입 뒤 불변) · 익절 없음 · H1 = 보유 N 거래일째 장후 → 다음 날 시가 · H2 = 다음 날 판정(국면·KOSPI 조건)이 깨지면 다음 날 시가
      if (ops?.gh && p.key === ops.gh.key) {
        if (p.stop !== p.ghStop) fail(4, `${p.ticker} GH 손절선이 진입 뒤 바뀌었다 (${p.ghStop} → ${p.stop})`)
        p.holdingDays++
        if (ops.gh.flow === 'bb') {
          if (p.holdingDays >= ops.gh.hold) p.pendingExit = 'GH_HOLD'
        } else {
          const nt = tradingDays[di + 1]
          if (nt !== undefined && !p.pendingExit && !(ops.regimeAt.get(nt) === 'DOWNTREND' && ops.gh.kospiOk.get(nt) === true)) {
            p.pendingExit = 'GH_COND'
            X.gh.condExit++
          }
        }
        continue
      }
      // 후보 FT-E — 투매 포지션은 손절선 고정 · 익절 없음 · 보유 PANIC_MAX_HOLD(5)일째 장후 → 다음 날 시가(⛔ 다른 장후 규칙을 타지 않는다)
      if (ops?.panic && p.key === PANIC_KEY) {
        p.holdingDays++
        if (p.holdingDays >= PANIC_MAX_HOLD) p.pendingExit = 'FT_HOLD'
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
        const stop0 = p.stop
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
        if (ops && p.stop < stop0) fail(4, `${p.ticker} 단기 손절선 하향 (${stop0} → ${p.stop})`)
      }
      p.holdingDays++
    }
    if (ops?.swing?.closeExit) prune() // 후보 EI-B — 당일 종가로 판 포지션(수량 0)을 평가 전에 걷는다(미지정 흐름은 무변화)
    // 5) 평가
    const invested = positions.reduce((a, p) => a + p.qty * lastClose(p, di), 0)
    if (!ops) curve.push({ day: t, equity: cash + invested, invested })
    else {
      if (cash < -1e-6) fail(1, `${t} 현금 ${cash}`)
      const by = { core: 0, l1: 0, short: 0 }
      const seen = new Map()
      for (const p of positions) {
        by[p.bucket] += p.qty * lastClose(p, di)
        if (seen.has(p.ticker) && seen.get(p.ticker) !== p.bucket) fail(2, `${t} ${p.ticker} 가 ${seen.get(p.ticker)}·${p.bucket} 두 몫에 있다`)
        seen.set(p.ticker, p.bucket)
        if (p.bucket === 'core' && p.stop !== null) fail(4, `${t} ${p.ticker} 코어에 손절선 ${p.stop}`)
      }
      curve.push({ day: t, equity: cash + invested, invested, ...by, regime: ops.regimeAt.get(t) ?? null, ...(ops.coreEtf ? { etf: positions.reduce((a, p) => a + (p.etf ? p.qty * lastClose(p, di) : 0), 0) } : {}) })
      X.prevLoss = X.day.lossToday
    }
  }
  // 기간 끝 — 남은 보유는 마지막 종가로 평가 청산
  const lastDi = evalDays.at(-1)?.di ?? 0
  if (ops) X.day = null // 기간 끝 평가 청산은 DE·일일 손실 장부 밖
  for (const p of positions) {
    sell(p, p.qty, lastClose(p, lastDi))
    closeOut(p, evalDays.at(-1)?.d, 'END')
  }
  const out = { ...summarize({ curve, trades, jumpExits, skippedCash, idx, tradingDays, evalDays, startEquity }), minuteStats }
  return ops ? { ...out, ...opsSummary() } : out

  // ── ops(후보 DS) 전용 ──────────────────────────────────────────────────────
  /** 그날 기준가(운영 `stck_sdpr` 축) — 코어·L1 은 raw-ext 기준가 이벤트가 있으면 그 값(R10 조정 뒤 수량과 같은 축) · 그 밖 전일 종가. */
  function refClose(p, t, di) {
    const ev = p.bucket === 'short' ? undefined : ops.basisEvents.get(`${p.ticker}|${t}`)
    return typeof ev === 'number' ? ev : lastClose(p, di - 1)
  }
  function basisOfSeries(ticker, s, i, t) {
    const ev = ops.basisEvents.get(`${ticker}|${t}`)
    return typeof ev === 'number' ? ev : s.bars[i - 1].close
  }

  function holdingOf(p) {
    // 운영 함수(baseEquityOf·freeSlots·strategyHeldCount)가 읽는 모양 — 몫은 positionBucket 과 같은 뜻(R3-1)
    return { ticker: p.ticker, qty: p.qty, avgPrice: p.avg, capitalBucket: p.bucket === 'core' ? 'core' : 'satellite', strategy_key: p.key }
  }

  /** R4-1·R4-2 — 권리 이벤트(코어·L1) → 장 시작 장부(기준자산·이월분 장부·한도). */
  function opsDayStart(t, di) {
    // 당일 장부를 먼저 연다 — 아래 기준가 미상 JUMP 청산의 손실이 오늘(DE 의 다음 날 '직전 거래일') 장부에 남게.
    //   그 청산은 장부(이월분)에도 기준가 = 전일 종가로 넣어 실현 − 이월분 = 0 이 되게 한다(단기 JUMP 와 같은 축).
    X.day = { base: 0, realized: 0, realizedBy: { core: 0, l1: 0, short: 0 }, book: [], limit: null, lossToday: new Set(), tripped: false, trippedShort: false, trippedAll: false, coreSellsLeft: 0 }
    const jumpBook = []
    for (const p of positions) {
      if (p.bucket === 'short' || p.qty <= 0) continue
      const i = p.s.at.get(t)
      if (i === undefined || i < 1) continue
      const prev = p.s.bars[i - 1].close
      const ev = ops.basisEvents.get(`${p.ticker}|${t}`) // 없음 = 기준가 = 전일 종가 · null = 기준가 미상
      if (ev === undefined) continue
      if (ev === null) {
        const b = p.s.bars[i]
        if (Math.abs(b.open / prev - 1) > JUMP || Math.abs(b.close / prev - 1) > JUMP) {
          jumpBook.push({ ticker: p.ticker, qty: p.qty, avgPrice: p.avg, basis: prev, bucket: p.bucket })
          sell(p, p.qty, prev)
          jumpExits++
          closeOut(p, t, 'JUMP')
        }
        continue
      }
      if (Math.abs(ev / prev - 1) <= 0.005) continue
      // R10-2 — 수량·평단을 비율로 조정(평가액 보존). ponytail: 분수 잔량은 단주 현금(기준가)으로 정리한다 —
      //   스펙 R10 은 "분수 허용"이지만 운영 7-C 는 비정수 수량을 재조정 생략 + 매수 전면 보류로, openingCarryKRW 는 기준가 미지로 본다(결과 절 "구현 중 발견").
      const r = prev / ev
      const nq = p.qty * r
      const iq = Math.floor(nq + 1e-9)
      p.avg /= r
      cash += (nq - iq) * ev
      p.realized += (nq - iq) * (ev - p.avg)
      p.qty = iq
      if (p.stop) p.l1Stop = p.stop = p.stop / r
      X.corpActions++
      if (iq <= 0) closeOut(p, t, 'CORP_ACTION')
    }
    prune()
    const book = positions.map((p) => {
      const ev = p.bucket === 'short' ? undefined : ops.basisEvents.get(`${p.ticker}|${t}`)
      return { ticker: p.ticker, qty: p.qty, avgPrice: p.avg, basis: typeof ev === 'number' ? ev : lastClose(p, di - 1), bucket: p.bucket }
    }).concat(jumpBook)
    // 당일 시작 자산은 JUMP 청산 전 보유 기준(그 매도 대금 − 원가 = 실현으로 지표에 들어간다)
    X.day.base = baseEquityOf(cash, positions.map(holdingOf)) - X.day.realized
    X.day.book = book
    X.day.limit = ops.dailyLoss ? ops.lossLimit(t, ops.regimeAt.get(t) ?? null) : null
  }

  /** R8 — 일일 손실 판정(시가 · 장중). 지표 = (실현 + Σ(가격 − 평단)×수량 − 이월분) ÷ 당일 시작 자산. V-C(PRE_DT) 는 이월분 0. */
  function dailyLossCheck(t, di, stage) {
    if (ops.splitDailyLoss) return splitDailyLossCheck(t, di, stage)
    const D = X.day
    if (!ops.dailyLoss || D.tripped || !(D.base > 0)) return
    const unreal = unrealOf(t, di, stage)
    const carry = carryOf(D.book)
    const metric = ((D.realized + unreal.core + unreal.l1 + unreal.short - carry) / D.base) * 100
    if (!isDailyLossBreached(metric, D.limit)) return
    D.tripped = true
    X.trips.push({ day: t, stage, metric, limit: D.limit, unrealByBucket: unreal, carry })
    liquidate(t, di, stage, () => true)
  }

  /**
   * 후보 DZ ⓑ3 — 2단 한도(독립 래치 2개). ⓘ 단기 몫(단기+L1) 지표 × 현행 한도(D.limit · 하락장 −2 바닥 포함) → 단기·L1 만 청산 ·
   * ⓙ 계좌 지표(현행 산식) × env 한도(ops.envLossLimit) → 남은 전량 청산. 어느 쪽이든 트립하면 D.tripped(그날 신규 매수 0 · 코어 포함 · 불변식 6).
   */
  function splitDailyLossCheck(t, di, stage) {
    const D = X.day
    if (!fin(ops.envLossLimit)) throw new Error(`[DZ] ⓑ3 계좌 한도(envLossLimit)가 수치가 아니다: ${ops.envLossLimit}`)
    if (!ops.dailyLoss || D.trippedAll || !(D.base > 0)) return
    const unreal = unrealOf(t, di, stage)
    const carryAll = carryOf(D.book)
    const carryShort = carryOf(D.book.filter((e) => e.bucket !== 'core'))
    const v = splitLossVerdict({ base: D.base, realized: D.realized, realizedShort: D.realizedBy.short + D.realizedBy.l1, unreal, carryAll, carryShort, shortLimit: D.limit, envLimit: ops.envLossLimit })
    if (v.all) {
      D.tripped = D.trippedShort = D.trippedAll = true
      X.trips.push({ day: t, stage, scope: 'all', metric: v.metricAll, limit: ops.envLossLimit, unrealByBucket: unreal, carry: carryAll })
      liquidate(t, di, stage, () => true)
    } else if (v.short && !D.trippedShort) {
      D.tripped = D.trippedShort = true
      X.trips.push({ day: t, stage, scope: 'short', metric: v.metricShort, limit: D.limit, unrealByBucket: unreal, carry: carryShort })
      liquidate(t, di, stage, (p) => p.bucket !== 'core')
    }
  }

  function lossPx(p, t, di, stage) {
    const i = p.s.at.get(t)
    if (i === undefined) return lastClose(p, di - 1)
    const b = p.s.bars[i]
    if (halted(b)) return b.close // 후보 GD — 거래정지 = 기준가(종가)로 평가
    return stage === 'open' ? b.open : mode.day0Close ? b.close : b.low
  }
  function unrealOf(t, di, stage) {
    const unreal = { core: 0, l1: 0, short: 0 }
    for (const p of positions) if (p.qty > 0) unreal[p.bucket] += (lossPx(p, t, di, stage) - p.avg) * p.qty
    return unreal
  }
  function carryOf(book) {
    return ops.dailyLoss === 'DT' ? openingCarryKRW(book, new Set()) : 0
  }
  /** 일일 손실 청산(pick 이 고른 보유 전량 · 판정가). 코어를 1건이라도 팔면 공백 시작(DZ 지표) · ⓐ1 이면 재편입 대기 = 트립일. */
  function liquidate(t, di, stage, pick) {
    let coreSold = false
    for (const p of positions) {
      if (p.qty <= 0 || !pick(p) || haltedAt(p, t)) continue // 후보 GD — 거래정지는 팔 수 없다(다음 거래일·상장폐지 정리로)
      if (p.bucket === 'core') coreSold = true
      sell(p, p.qty, lossPx(p, t, di, stage))
      closeOut(p, t, 'DAILY_LOSS')
    }
    prune()
    if (coreSold) {
      X.coreGapFrom ??= di
      if (ops.coreReentryAfterTrip) X.coreReentryPending = t
    }
  }

  /** R9 — 진입 직전 DE. hhmmStr = 분봉 체결 분('HHMMSS') · null = 일봉 체결(903 · 마감 규칙 전략만 cutoffUnknown). */
  function deBlocked(c, hhmmStr) {
    const rule = strategyRules[c.strategyKey]
    if (Number.isInteger(rule?.entryCutoffHhmm)) {
      if (hhmmStr === null) X.de.cutoffUnknown++
      else X.de.cutoffApplied++
    }
    const hhmm = hhmmStr === null ? 903 : Number(hhmmStr.slice(0, 4))
    const why = strategyEntryBlock(c.strategyKey, c.ticker, { hhmm, lossExitTickers: new Set([...X.prevLoss, ...X.day.lossToday]) })
    if (!why) return false
    if (why.startsWith('진입 마감')) X.de.cutoffBlocked++
    else X.de.lossReentryBlocked++
    return true
  }

  /** 후보 GL — 장중 추격 회피(분석 전용). 판정은 체결 분봉 mk **직전까지**의 분봉만(사후 정보 0).
   *  F1 = 체결가 ≥ VWAP(09:00~mk−1 · 대표가×거래량) × (1 + vwapPct%) · F2 = 체결가 ≥ 09:00~mk−1 최고가.
   *  거래량 합 0 이면 F1 판정 불가 → 막지 않는다(stderr 집계). 생략 건은 stderr `[GL]` 한 줄(3-68 판정 ③ 대조용 · 파일 출력 0). */
  function chaseBlocked(c, day, mb, mk, fill, F) {
    let pv = 0
    let vv = 0
    let hi = -Infinity
    for (let k = 0; k < mk; k++) {
      const b = mb[k]
      hi = Math.max(hi, b.h)
      if (Number.isFinite(b.v) && b.v > 0) {
        pv += ((b.h + b.l + b.c) / 3) * b.v
        vv += b.v
      }
    }
    const why = []
    if (F.vwapPct !== null) {
      if (vv > 0) {
        if (fill >= (pv / vv) * (1 + F.vwapPct / 100)) why.push('F1')
      } else console.error(`[GL] VWAP 판정 불가 ${day} ${c.ticker}`)
    }
    if (F.hod && mk > 0 && fill >= hi) why.push('F2')
    if (!why.length) return false
    console.error(`[GL] 생략 ${mode.day0Close ? '낙관' : '보수'} ${day} ${c.ticker} ${c.strategyKey} ${why.join('+')} ${mb[mk].t}`)
    return true
  }

  /** 불변식 5·6 — 매수 실행 입구(현금이 빠지기 직전): 트립 뒤 매수 0 · 코어 매수는 그날 코어 매도가 다 끝난 뒤 · 하락장 코어 매수 0. */
  function buyGuard(what, isCore, regime) {
    if (X.day.tripped) fail(6, `${what} — 일일 손실 트립 뒤 매수`)
    if (isCore && X.day.coreSellsLeft > 0) fail(6, `${what} — 코어 매도 ${X.day.coreSellsLeft}건 미완 상태의 코어 매수`)
    if (isCore && regime === 'DOWNTREND' && !ops.coreRegimeFree) fail(5, `${what} — 하락장 코어 매수`) // 후보 EB 만 해제
  }

  /** 후보 FT-E — 투매 진입(하루 1회 · opsPlan 뒤 · 트립 날 0). */
  function panicEnter(t, di) {
    // 후보 FT-E — 하락장 투매일 반등(일봉 근사 · `FT-3` 임시 줄을 정식화). 신호 = J(직전 거래일) 엔진 `judgePanic` 트리거(ops.panic.signals · 러너가 만든다).
    //   진입 = 오늘 시가 · 매핑 순서 [EI, 투매] 대로 EI·단기 배정 **뒤** · 자리·노출은 전 보유와 공유(DOWNTREND 상한 2종목·20% · 운영 freeSlots 와 같다) ·
    //   이 전략 보유 중에는 새 신호를 무시(⛔ 정원으로 바꾸지 마라 · 운영 규칙) · 손절 = 시가 × 93% 고정 · 익절 없음 · 5일째 장후 → 다음 날 시가.
    //   ⚠️ 운영과 다른 점(근사): 가격선 호가 정렬·진입 창(시가 체결이면 늘 안쪽)·신호 종가 괴리 가드(±상장 이벤트)는 재지 않는다 ·
    //   예산 기준 = 전일 종가 평가 자산(운영 baseEquityOf 는 원가 기준).
    //   opsPlan 밖에 둔다 — opsPlan 은 하락장 매핑 [] 이면 국면 게이트에서 먼저 돌아가 투매 단독 실행이 0건이 된다(리뷰 차단 1).
    const regime = ops.regimeAt.get(t) ?? null
    if (regime === 'DOWNTREND' && !X.day.tripped && !positions.some((q) => q.qty > 0 && q.key === PANIC_KEY)) {
      const picks = ops.panic.signals.get(tradingDays[di - 1])
      if (picks) {
        const eq0 = curve.at(-1)?.equity ?? startEquity
        // 국면 최대 종목 수·노출은 **전 보유**를 센다(운영 freeSlots · strategies.md · 몫 필터 금지 — 리뷰 차단 2)
        const sh = positions.filter((q) => q.qty > 0)
        let slots = DOWNTREND_MAX_POSITIONS - sh.length
        let room = (eq0 * DOWNTREND_EXPOSURE_PCT) / 100 - sh.reduce((q, x) => q + x.qty * x.avg, 0)
        const size = (eq0 * ops.panic.sizePct) / 100
        X.panic.events++
        if (slots <= 0) X.panic.noSlot++
        for (const tk of picks) {
          if (slots <= 0) break
          const s = ops.series.get(tk)
          const ti = s?.at.get(t)
          if (ti === undefined || ti < 1 || !(s.bars[ti].open > 0)) continue
          if (positions.some((q) => q.qty > 0 && q.ticker === tk)) continue
          const b = s.bars[ti]
          const fill = b.open
          const qty = Math.floor(Math.min(size, room) / fill)
          if (qty < 1) break
          if (qty * fill > cash) {
            X.panic.cashSkip++
            continue
          }
          buyGuard(`${t} 투매 ${tk}`, false, regime)
          cash -= qty * fill
          X.traded.short += qty * fill
          slots--
          room -= qty * fill
          X.panic.buys++
          const stop = (fill * PANIC_STOP_PCT) / 100
          const tp = tpOf(PANIC_KEY, fill, s.market)
          const p = { ticker: tk, key: PANIC_KEY, bucket: 'short', market: s.market, s, qty, avg: fill, stop, T1: tp, T2: tp, trail: 0, tp1Filled: false, active: false, peak: null, holdingDays: 0, pendingExit: null, realized: 0, cost0: qty * fill, entryDay: t, regime }
          if (mode.day0Close ? b.close <= stop : b.low <= stop) sell(p, p.qty, mode.day0Close ? b.close : stop)
          else tpDay0(p, b)
          if (p.qty <= 0) closeOut(p, t, 'DAY0')
          else positions.push(p)
        }
      }
    }
  }

  /** 후보 GH H2 — 보유 ETF 를 상위 흐름 배정 동안 잠시 빼 둔다(시가 평가액을 현금에 임시 가산 · 비용 0 · ghEnter 가 되돌리거나 판다). 시세 없는 날 = 빼지 않는다. */
  function ghStashEtf(t) {
    const k = positions.findIndex((q) => q.qty > 0 && q.key === ops.gh.key)
    if (k < 0) return null
    const p = positions[k]
    const i = p.s.at.get(t)
    if (i === undefined || !(p.s.bars[i].open > 0)) return null
    positions.splice(k, 1)
    const px = p.s.bars[i].open
    // 리뷰 권고 1 — 임시 가산은 매도 비용을 뺀 실현 가능액(양보 매도 시 실제 유입과 같다 · 음수 현금 방지)
    const v = p.qty * px - p.qty * p.avg * mode.cost
    cash += v
    // ⚠️ 근사(리뷰 권고 2): 빼 둔 동안 상위 흐름의 기준자산은 ETF 를 원가 대신 시가 현금으로 센다(차이 = qty × (시가 − 평단))
    return { p, px, v }
  }

  /**
   * 후보 GH — 하락장 판정일 스윙 신호(분석 전용 · scripts/analysis/gh-downtrend.mjs · 백로그 3-57 사전 고정).
   *   자리·노출은 전 보유와 공유(DOWNTREND 상한 2종목·20% · panicEnter 와 같은 축) · 트립 날 0 · 손실 청산 티커 재진입 차단(오늘·직전 거래일 · DE 와 같은 집합) ·
   *   진입 = 오늘 시가 · 손절 = 시가 − atrK×ATR20(J 까지 · 내림 · 고정) · 익절 없음.
   *   H2 보유분(stash)은 상위 흐름 배정 뒤 자리·노출·현금이 남고 조건이 유지되면 그대로 되돌리고, 아니면 그날 시가에 판다(GH_YIELD).
   *   ⚠️ 근사: ETF 호가단위는 주식 표(floorToTick)로 내린다 · 운영 진입 창·호가 정렬·공시 시각(장중/장후)은 재지 않는다(접수일 다음 거래일 시가).
   */
  function ghEnter(t, di, stash) {
    const G = ops.gh
    const regime = ops.regimeAt.get(t) ?? null
    const eq0 = curve.at(-1)?.equity ?? startEquity
    const heldNow = () => positions.filter((q) => q.qty > 0)
    const roomOf = (sh) => (eq0 * DOWNTREND_EXPOSURE_PCT) / 100 - sh.reduce((a, x) => a + x.qty * x.avg, 0)
    if (stash) {
      const { p, px, v } = stash
      cash -= v
      const sh = heldNow()
      // 리뷰 차단 1 — 자리·노출 판정은 오늘 상위 흐름이 새로 들어온 날에만(사전 고정 청산 = 조건·국면 이탈 · 손절 · 상위 흐름의 자리 요구뿐 · 노출 표류로 팔지 않는다)
      const took = sh.some((q) => q.entryDay === t)
      const keep = regime === 'DOWNTREND' && G.kospiOk.get(t) === true && cash >= 0 && (!took || (sh.length < DOWNTREND_MAX_POSITIONS && roomOf(sh) >= p.qty * p.avg - 1e-6))
      positions.push(p)
      if (!keep) {
        sell(p, p.qty, px)
        closeOut(p, t, 'GH_YIELD')
        prune()
        X.gh.yielded++
      }
      return
    }
    if (regime !== 'DOWNTREND' || X.day.tripped) return
    let picks
    if (G.flow === 'bb') picks = (G.signals.get(tradingDays[di - 1]) ?? []).map((x) => x.ticker)
    else {
      if (G.kospiOk.get(t) !== true || positions.some((q) => q.qty > 0 && q.key === G.key)) return
      picks = [G.etfCode]
    }
    if (!picks.length) return
    const sh = heldNow()
    let slots = DOWNTREND_MAX_POSITIONS - sh.length
    let room = roomOf(sh)
    const size = (eq0 * G.sizePct) / 100
    X.gh.signals += picks.length
    if (slots <= 0) {
      X.gh.noSlot++
      return
    }
    for (const tk of picks) {
      if (slots <= 0) break
      const s = G.flow === 'etf' ? G.etfSeries : ops.series.get(tk)
      const ti = s?.at.get(t)
      if (ti === undefined || ti < 1 || !(s.bars[ti].open > 0)) continue
      if (positions.some((q) => q.qty > 0 && q.ticker === tk)) continue
      if (X.prevLoss.has(tk) || X.day.lossToday.has(tk)) {
        X.gh.lossBlocked++
        continue
      }
      const b = s.bars[ti]
      const fill = b.open
      const a = G.atrAt(s.bars, ti - 1)
      const stop = a === null ? null : floorToTick(fill - G.atrK * a, s.market)
      if (!(stop > 0 && stop < fill)) {
        X.gh.noAtr++
        continue
      }
      const qty = Math.floor(Math.min(size, room) / fill)
      if (qty < 1) break
      if (qty * fill > cash) {
        X.gh.cashSkip++
        continue
      }
      buyGuard(`${t} GH ${tk}`, false, regime)
      cash -= qty * fill
      X.traded.short += qty * fill
      slots--
      room -= qty * fill
      X.gh.buys++
      const p = { ticker: tk, key: G.key, bucket: 'short', market: s.market, s, qty, avg: fill, stop, ghStop: stop, T1: Infinity, T2: Infinity, trail: 0, tp1Filled: false, active: false, peak: null, holdingDays: 0, pendingExit: null, realized: 0, cost0: qty * fill, entryDay: t, regime }
      if (mode.day0Close ? b.close <= stop : b.low <= stop) sell(p, p.qty, mode.day0Close ? b.close : stop)
      if (p.qty <= 0) closeOut(p, t, 'DAY0')
      else positions.push(p)
    }
  }

  /** R4-5·R4-6 — 09:03 계획(운영 게이트 순서 · 운영 함수) + 체결(코어 매도 → 코어 매수 → 단기·L1). */
  async function opsPlan(t, di, tryEnter) {
    const regime = ops.regimeAt.get(t) ?? null
    const pk = picksByDay.get(t)
    if (pk && pk.regime !== regime) fail(8, `${t} 선발 국면 ${pk.regime} ≠ 1패스 국면 ${regime}`)
    if (!regime || X.day.tripped) return
    // 후보 DV — ops.resolveActive·downtrendEligible·exitOf 는 가상 하락장 실험만 준다(없으면 운영 함수·허용 목록 그대로)
    const resolved = (ops.resolveActive ?? resolveActiveStrategies)({ regime }, settings, strategies)
    const act = resolved.list
    const downtrendException = regime === 'DOWNTREND' && act.length > 0
    // 후보 EB(분석 전용 · 미지정 = 현행) — 하락장 날에도 월간 트랙만 돈다(단기 흐름은 act 가 비어 0 · 국면 상한 0 → satSlots 0).
    // 하락장 예외일(하락장 매핑 있음)은 단기 하락장 흐름 + 월간 트랙이 함께 돈다(아래 :576 · 운영 EF R2-2 와 같다 — 월간 보유는 국면과 분리).
    const coreOnly = !!ops.coreRegimeFree && regime === 'DOWNTREND' && !downtrendException
    if (!downtrendException && regime === 'DOWNTREND' && !coreOnly) return // build-plan :1440-1444
    if (act.length === 0 && !coreOnly) return // :1449-1452
    const holdings = positions.filter((p) => p.qty > 0).map(holdingOf)
    const mtm = cash + positions.reduce((a, p) => a + p.qty * refClose(p, t, di), 0)
    const baseEquityKRW = ops.baseEquity === 'mtm' ? mtm : baseEquityOf(cash, holdings)
    const pcts = capitalPcts(settings)
    const cp = computeCapitalPlan({
      baseEquityKRW,
      corePct: pcts.corePct,
      satellitePct: pcts.satellitePct,
      unsetFallback: pcts.unsetFallback,
      // 후보 EB 규칙 1 — 국면 무관 = 하락장 날 코어 상한에 국면 배율(0.5)을 걸지 않는다(그날 단기 몫은 국면 상한 0 이라 배율 무관)
      regimeMultiplier: ops.coreRegimeFree && regime === 'DOWNTREND' ? 1 : regimeMultiplierFor(regime),
      regimeMaxPositions: resolved.regimeMaxPositions,
      coreMaxPositions: settings?.core_max_positions,
      regimeExposurePct: resolved.regimeExposurePct,
      coreReservedByHoldings: Math.round(positions.reduce((a, p) => a + (p.bucket === 'core' ? p.qty * refClose(p, t, di) : 0), 0)),
    })
    // 후보 EB 규칙 3(V3) — 코어 상한 × s(재조정일 · 순수 함수 · 미지정 = 1). 새 진입 상한은 같은 산식(상한 − 예약)으로 다시 낸다.
    const volS = ops.coreVolScale ? ops.coreVolScale(t) : 1
    if (volS !== 1) {
      if (!(volS > 0 && volS <= 1)) fail(5, `${t} 코어 변동성 배율 ${volS} — (0, 1] 밖`)
      cp.coreExposureCapKRW = Math.floor(cp.coreExposureCapKRW * volS)
      cp.coreNewEntryCapKRW = cp.coreCycleSkipped ? 0 : Math.max(0, cp.coreExposureCapKRW - cp.coreReservedByHoldings)
    }
    const { satSlots } = freeSlots({ regimeMaxPositions: cp.regimeMaxPositions, coreMaxPositions: cp.coreMaxPositions, holdings })
    if (!(satSlots > 0) && !(cp.coreBudgetKRW > 0)) return // :1572-1575
    // 월간 트랙 — 그 달 1~5번째 거래일 · 스냅샷 미소비 · 하락장 예외일은 들어가지 않는다(:1486-1488)
    const month = t.slice(0, 6)
    let snap = null
    // 후보 DZ ⓐ1 — 트립으로 코어를 판 다음 거래일부터 첫 비-하락장 날: ordinal·소비 조건 없이 그 달 스냅샷으로 7-C 재현 1회(미지정 = false · 현행 그대로)
    // 후보 EK-3 — ops.coreReentry === 'next'(VB) = 하락장 제외 없이 다음 거래일(EF 국면 무관과 같은 결) · 그 밖 = DZ ⓐ1 정의 그대로(VA)
    const reentry = !!ops.coreReentryAfterTrip && coreReentryDue(X.coreReentryPending, t, regime, ops.coreReentry === 'next')
    // 국면 무관 모드(EB·EF)는 하락장 예외일에도 월간 트랙에 들어간다(운영 build-plan 은 EF 에서 예외일 우회를 지웠다). 미지정 = 현행(예외일 제외).
    if (ops.core && (!downtrendException || ops.coreRegimeFree) && ((ops.ordinal.get(t) <= 5 && !X.consumed.has(month)) || reentry)) {
      snap = ops.snapshots.get(month) ?? null
      if (snap && !snap.ok) {
        X.snapshotFailed.add(month)
        snap = null
      }
    }
    if (!(satSlots > 0) && !snap) return // :1597-1600
    const held = new Set(holdings.map((h) => h.ticker))
    const skipped = []
    const reasons = {}
    const corePriced = []
    const coreItems = []
    const rb = { month, day: t, items: 0, sells: 0, buys: 0, gapBlocked: 0, belowOneShare: 0, cashSkipped: 0 }
    const coreTargets = snap ? coreTargetWeights(snap.scored, cp.coreMaxPositions) : null
    let outKRW = 0
    let outUnknown = false
    let etfItem = null // EK-2 — { base, qty, open, p } · null = 이번 재조정에 ETF 조정 없음
    if (coreTargets !== null && cp.coreExposureCapKRW > 0) {
      // build-plan 7-C 재현(:1569-) — 시세 = 당일 시가 · 매수만 게이트(진입 창 ±5% · CS) · 공시·상태·재무 D 는 원천 없음(§7)
      const coreHold = positions.filter((p) => p.qty > 0 && p.bucket === 'core' && !p.etf) // EK-2 — ETF 는 바구니 목록 밖(아래 ETF 블록이 따로 맞춘다)
      const targetBy = new Map(coreTargets.map((x) => [x.ticker, x]))
      for (const ticker of new Set([...coreTargets.map((x) => x.ticker), ...coreHold.map((p) => p.ticker)])) {
        const tg = targetBy.get(ticker) ?? null
        const h = coreHold.find((p) => p.ticker === ticker) ?? null
        if (!h && held.has(ticker)) continue // HELD — 단기 매매로 보유 중
        const s = ops.series.get(ticker)
        const i = s?.at.get(t)
        if (i === undefined || i < 1 || !(s.bars[i].open > 0)) continue // 거래정지 = 시세 없음 → 목록 밖 보유
        const refPrice = s.bars[i].open
        const weight = tg ? tg.weight : 0
        const baseQty = h ? h.qty : 0
        const targetQty = coreTargetQty(cp.coreExposureCapKRW, weight, refPrice)
        if (targetQty === null) continue
        if (!h && targetQty < 1) {
          rb.belowOneShare++
          continue
        }
        const item = { ticker, weight, rank: tg?.rank ?? null, refPrice, baseQty, targetQty, s, ti: i }
        if (targetQty > baseQty) {
          const r = planCoreCandidate({ ticker, name: tg.name ?? ticker, market: s.market, ref: basisOfSeries(ticker, s, i, t), refPrice, baseQty, targetQty, weight, rank: tg.rank, floorTick: floorToTick, ceilTick: ceilToTick })
          let blocked = null
          if (!r.ok) {
            blocked = r.code ?? 'PLAN_REJECTED'
            if (r.code === 'CORE_GAP') rb.gapBlocked++
          } else if (quoteLineViolations(r.candidate, refPrice).length) blocked = 'QUOTE_OUTSIDE_LINES'
          else corePriced.push({ ...r.candidate, _item: item })
          if (blocked) {
            if (!h) continue
            item.targetQty = baseQty
            item.buyBlocked = blocked
          }
        }
        coreItems.push(item)
      }
      // ── R13 사본 ② — 원천 scripts/build-plan.mjs:1704-1742(main 인라인 · import 불가) · 재조정 목록 밖 코어 보유의 노출 ──
      //    값 = 수량 × 관측가(여기선 전일 종가) · 매수 후 합 > 상한이면 비중 작은 매수부터 보류 · 값 미상이면 매수 전부 보류.
      const inItems = new Set(coreItems.map((x) => x.ticker))
      const outside = coreHold
        .filter((p) => !inItems.has(p.ticker))
        .map((p) => {
          const lp = refClose(p, t, di)
          return { ticker: p.ticker, qty: p.qty, valueKRW: Number.isInteger(p.qty) && p.qty > 0 && Number.isFinite(lp) && lp > 0 ? Math.round(p.qty * lp) : null }
        })
      if (outside.length > 0) {
        outUnknown = outside.some((x) => x.valueKRW === null)
        outKRW = outside.reduce((a, x) => a + (x.valueKRW ?? 0), 0)
        const unknown = outUnknown
        const afterKRW = () => coreItems.reduce((a, x) => a + x.targetQty * x.refPrice, 0) + outKRW
        const buys = coreItems.filter((x) => x.targetQty > x.baseQty).sort((a, b) => a.weight - b.weight || (b.rank ?? 0) - (a.rank ?? 0))
        for (const x of buys) {
          if (!unknown && afterKRW() <= cp.coreExposureCapKRW) break
          const k = corePriced.findIndex((c) => c.ticker === x.ticker)
          if (k >= 0) corePriced.splice(k, 1)
          if (x.baseQty > 0) {
            x.targetQty = x.baseQty
            x.buyBlocked = 'CORE_CAP_UNPRICED'
          } else coreItems.splice(coreItems.indexOf(x), 1)
        }
      }
      // ── 사본 ② 끝 ──
      // 후보 EK-2 — 바구니 내림 잔여 → ETF(스펙 §9-3). 바구니 수량은 위 그대로(목표 비중 = coreTargetWeights 1벌) · ETF 시가 없음 = 조정 생략(보유 유지 · 추측 0).
      //   코어 상한을 넘지 않게 상한 − (바구니 계획 + 목록 밖 보유)로 자른다 · 목록 밖 값 미상이면 늘리지 않는다(위 매수 보류와 같은 결).
      // EK-2 정정(2026-11-23 company_pc 결과) — 바구니 전 종목이 1주 미만(coreItems 0건)인 소액 계좌가 ETF 를 사는 바로 그 경우다 → coreItems 유무로 막지 않는다.
      if (ops.coreEtf) {
        const es = ops.coreEtf.series
        const ei = es.at.get(t)
        const open = ei === undefined ? null : es.bars[ei].open
        const { residual, qty } = coreEtfQty(cp.coreExposureCapKRW, coreTargets.map((x) => {
          const s = ops.series.get(x.ticker)
          const i = s?.at.get(t)
          return { weight: x.weight, refPrice: i === undefined || i < 1 ? null : s.bars[i].open }
        }), open)
        const p = positions.find((q) => q.qty > 0 && q.etf) ?? null
        const base = p ? p.qty : 0
        X.etf.rebalances++
        X.etf.residual += residual
        if (qty === null) {
          X.etf.missing++
          X.etf.unused += residual
        } else {
          const room = cp.coreExposureCapKRW - coreItems.reduce((a, x) => a + x.targetQty * x.refPrice, 0) - outKRW
          let q = Math.min(qty, Math.max(0, Math.floor(room / open)))
          if (outUnknown) q = Math.min(q, base)
          X.etf.unused += residual - q * open
          etfItem = { base, qty: q, open, p }
        }
        rb.etf = { residual, qty: etfItem?.qty ?? null, base, open }
      }
    }
    // 단기 매매 두 흐름(R6-4·R7-2) — 운영 fillSatelliteFlows · 입력에서 보유·같은 계획 코어 제외
    const heldByKey = new Map(act.map((x) => [x.key, strategyHeldCount(holdings, x.key, strategies)]))
    const stage1Inputs = pk ? satelliteInputsOf(pk.top.map((c) => ({ ...c })), held, corePriced, skipped, reasons) : []
    let leaderRaw = []
    if (ops.l1 && act.some((x) => x.key === LEADER_L1_KEY)) {
      const F = ops.l1E?.get(t)
      const j = F ? ops.l1Judgments.get(F) : null
      if (j?.ok && j.leadOn === true) {
        leaderRaw = j.top.map((x) => ({ ticker: x.ticker, name: x.name, market: x.market, indicators: { leaderRank: x.rank, highRatio: x.ratio, atr20: x.atr20, closeJ: x.closeJ }, basisDate: j.basisDate }))
      }
    }
    const leaderInputs = satelliteInputsOf(leaderRaw, held, corePriced, skipped, reasons)
    const tryPlan = async (c) => {
        const s = ops.series.get(c.ticker)
        const ti = s?.at.get(t)
        if (ti === undefined || ti < 1) return null
        const bar = s.bars[ti]
        if (!fin(bar.open) || bar.open <= 0) return null
        if (ops.swing && c.strategyKey === ops.swing.vkey) {
          // 후보 DW 규칙 13 · DY 규칙 10 — 가상 스윙 입력(rankKey)만 여기 온다. 1단계·L1 후보가 VKEY 에 배정됐다면 규칙 등록(fail-open 차단)이 깨진 것이다.
          if (!Number.isInteger(c.indicators?.[ops.swing.rankKey])) fail(9, `${t} ${c.ticker} ${ops.swing.tag} 아닌 입력이 ${c.strategyKey} 에 배정됐다`)
          if (ops.basisEvents.has(`${c.ticker}|${t}`)) return null // J 원 단위 ATR 이 E 에서 틀린다(L1 BASIS_GAP 과 같은 결)
          const r = ops.swing.plan({ ref: bar.open, atr20Raw: c.indicators.atr20Raw, market: s.market, baseEquityKRW })
          if (!r) return null
          return { ticker: c.ticker, name: c.name, market: s.market, strategyKey: c.strategyKey, capitalBucket: 'satellite', budgetKRW: r.budgetKRW, stopLoss: { price: r.stop }, takeProfit: [], _swing: true, _ti: ti, _series: s }
        }
        if (c.strategyKey === LEADER_L1_KEY) {
          // R6-5 — planLeaderCandidate(기준가 = E 시가 · 2×ATR 고정 손절 · 익절 없음) → CS 선 검사
          const ind = c.indicators
          const r = planLeaderCandidate({ ticker: c.ticker, name: c.name, market: s.market, open: bar.open, previousClose: basisOfSeries(c.ticker, s, ti, t), atr20: ind.atr20, closeJ: ind.closeJ, rank: ind.leaderRank, ratio: ind.highRatio, basisDate: c.basisDate, baseEquityKRW, positionSizePct: strategyToParams(strategies[LEADER_L1_KEY])?.positionSizePct, regime, oneShareBudget })
          if (!r.ok || quoteLineViolations(r.candidate, bar.open).length) return null
          return { ...r.candidate, _l1: true, _ti: ti, _series: s }
        }
        // ── 사본(분석 코드) — 원천 scripts/analysis/l-plan-replay.mjs:94-112 `planDay` 의 tryPlan 본문 그대로(planDay 는 fillSatellites 를 고정 호출해 흐름 함수로 못 바꾼다) ──
        const q = { price: bar.open, open: bar.open }
        const { entryMode, ref } = resolveEntryRef(c.strategyKey, c.indicators, q.price, c.market, q.open)
        if (ref === null) return null
        const r = planCandidate({ ticker: c.ticker, name: c.name, market: c.market, ref, params: strategyToParams(strategies[c.strategyKey]), baseEquityKRW, regime, strategyKey: c.strategyKey, entryMode })
        if (!r.ok) return null
        const dl = applyDerivedLines(r.candidate, c.indicators, c.strategyKey, c.market, q.price)
        // DV 규칙 12(사본 위에 얹은 삽입 · 미지정이면 무동작) — 가상 전략 청산선(atrExit) 교체는 파생 뒤 · 선 검사 앞. null = 그 후보를 버린다(지어내지 않는다)
        const exitOf = ops.exitOf?.[c.strategyKey]
        const cand = exitOf ? exitOf({ ...dl.candidate, _ind: c.indicators }) : dl.candidate
        if (!cand) return null
        if (quoteLineViolations(cand, q.price).length) return null
        const trig = resolveIntradayTrigger({ ...cand, indicators: c.indicators }, q, c.strategyKey)
        if (trig.skip) return null
        return { ...cand, _ti: ti, _series: s, _trig: trig.triggerPrice, _ind: c.indicators }
    }
    const sats = await fillSatelliteFlows({ leaderInputs, stage1Inputs, activeStrategies: act, regimeName: regime, skipped, reasons, heldByKey, slots: satSlots, tryPlan })
    // 후보 DW 규칙 12 · DY 규칙 9 — 세 번째 흐름(가상 스윙 · 매핑 끝 = 맨 뒤 · 국면 단기 슬롯 공유). ops.swing 이 없으면 빈 배열 = 기존 동작.
    let swing = []
    const actS = ops.swing ? act.filter((x) => x.key === ops.swing.vkey) : []
    if (actS.length) {
      const raw = (ops.swing.signals.get(t) ?? []).map((c) => ({ ...c })) // 사본 — 배정이 strategyKey 를 심는다(신호는 실행 간 공유)
      X.swing.signals += raw.length
      X.swing.heldSkipped += raw.filter((c) => held.has(c.ticker)).length
      if ('heldOther' in X.swing) X.swing.heldOther += raw.filter((c) => positions.some((p) => p.qty > 0 && p.ticker === c.ticker && p.key !== ops.swing.vkey)).length
      const taken = new Set(sats.map((c) => String(c.ticker)))
      const fresh = satelliteInputsOf(raw, held, corePriced, skipped, reasons).filter((c) => !taken.has(String(c.ticker)))
      swing = await fillSatellites(fresh, actS, regime, skipped, reasons, heldByKey, satSlots - sats.length, tryPlan)
      X.swing.planned += swing.length
    }
    const alloc = allocateCandidates([...corePriced, ...sats, ...swing], {
      coreNewEntryCapKRW: coreItems.length > 0 ? cp.coreExposureCapKRW : cp.coreNewEntryCapKRW,
      regimeSatelliteCapKRW: cp.regimeSatelliteCapKRW,
      regimeMaxPositions: cp.regimeMaxPositions,
      coreMaxPositions: cp.coreMaxPositions,
      orderableCashKRW: cash, // 후보 ES R7 — 운영 build-plan 과 같은 계획 단계 현금 상한(시가 예약 청산 뒤 현금 = 운영 09:03 계획 시점 주문가능현금)
      coreSellKRW: coreSellProceedsKRW({ coreRebalance: { items: coreItems } }),
    })
    // 체결 ① 코어 매도(시가 · 게이트 없음) ② 코어 매수(시가 · 현금 · 매도 뒤) ③ 단기·L1(배정 순)
    X.day.coreSellsLeft = coreItems.filter((x) => x.targetQty < x.baseQty).length + (etfItem && etfItem.qty < etfItem.base ? 1 : 0)
    for (const x of coreItems) {
      if (!(x.targetQty < x.baseQty)) continue
      const p = positions.find((q) => q.qty > 0 && q.bucket === 'core' && q.ticker === x.ticker)
      sell(p, x.baseQty - x.targetQty, x.refPrice)
      rb.sells++
      X.day.coreSellsLeft--
      if (p.qty <= 0) closeOut(p, t, 'CORE_REBALANCE')
    }
    if (etfItem && etfItem.qty < etfItem.base) {
      // EK-2 — ETF 줄이기는 코어 매도와 같은 자리(매수보다 먼저 · 불변식 6)
      sell(etfItem.p, etfItem.base - etfItem.qty, etfItem.open)
      X.day.coreSellsLeft--
      if (etfItem.p.qty <= 0) closeOut(etfItem.p, t, 'CORE_REBALANCE')
    }
    prune()
    if (coreItems.length > 0 || etfItem) { // EK-2 — ETF 만 맞춘 재조정도 그 달 소비(소액 계좌가 1~5번째 거래일마다 다시 사지 않게)
      rb.items = coreItems.length
      X.consumed.add(month)
      if (ops.coreVolScale) X.volScales.push(volS) // 후보 EB — 재조정이 실제로 소비된 날의 s(출력만 · n = 재조정 수)
      X.rebalances.push(rb)
      if (X.coreReentryPending !== null) X.reentries.push({ tripDay: X.coreReentryPending, day: t, gap: di - tradingDays.indexOf(X.coreReentryPending) })
      X.coreReentryPending = null // 코어 항목 1건 이상 시세 확정 = 재편입 실행(정상 창이 먼저 와도 여기서 해제)
    }
    const entered = []
    // EK-2 — ETF 늘리기는 바구니 매수 뒤 · 단기 매수 앞(잔여를 채우는 몫이라 바구니가 현금 우선) · 1회만
    const buyEtf = () => {
      if (!etfItem || !(etfItem.qty > etfItem.base)) return
      const { qty: target, base, open } = etfItem
      etfItem = null
      const qty = target - base
      if (qty * open > cash) {
        X.etf.cashSkipped++
        return
      }
      buyGuard(`${t} 코어 ETF ${ops.coreEtf.code}`, true, regime)
      cash -= qty * open
      X.traded.core += qty * open
      const h = positions.find((q) => q.qty > 0 && q.etf)
      if (h) {
        h.avg = (h.avg * h.qty + open * qty) / (h.qty + qty)
        h.qty += qty
        h.cost0 += qty * open
      } else positions.push({ ticker: ops.coreEtf.code, key: CORE_KEY, bucket: 'core', etf: true, market: ops.coreEtf.series.market, s: ops.coreEtf.series, qty, avg: open, stop: null, T1: Infinity, T2: Infinity, trail: 0, tp1Filled: false, active: false, peak: null, holdingDays: 0, pendingExit: null, realized: 0, cost0: qty * open, entryDay: t, regime })
    }
    for (const c of alloc.accepted) {
      if (c.capitalBucket !== 'core') buyEtf()
      if (c.capitalBucket === 'core') {
        const x = c._item
        const qty = c.rebalance.targetQty - c.rebalance.baseQty
        const px = x.refPrice
        if (qty * px > cash) {
          X.skipped.core++
          rb.cashSkipped++
          continue
        }
        buyGuard(`${t} 코어 ${c.ticker}`, true, regime)
        cash -= qty * px
        X.traded.core += qty * px
        rb.buys++
        if (X.coreGapFrom !== null) {
          X.reentryGaps.push(di - X.coreGapFrom)
          X.coreGapFrom = null
        }
        const h = positions.find((q) => q.qty > 0 && q.bucket === 'core' && q.ticker === c.ticker)
        if (h) {
          h.avg = (h.avg * h.qty + px * qty) / (h.qty + qty)
          h.qty += qty
          h.cost0 += qty * px
        } else {
          positions.push({ ticker: c.ticker, key: c.strategyKey, bucket: 'core', market: x.s.market, s: x.s, qty, avg: px, stop: null, T1: Infinity, T2: Infinity, trail: 0, tp1Filled: false, active: false, peak: null, holdingDays: 0, pendingExit: null, realized: 0, cost0: qty * px, entryDay: t, regime })
        }
        continue
      }
      const before = positions.length
      const tradesBefore = trades.length
      if (c._l1) enterL1(c, t, regime)
      else if (c._swing) enterSwing(c, t, regime)
      else tryEnter(c, regime)
      if (positions.length > before || trades.length > tradesBefore) entered.push(c)
    }
    buyEtf()
    if (rb.etf) {
      const h = positions.find((q) => q.qty > 0 && q.etf)
      X.etf.qtyLast = h ? h.qty : 0
      X.etf.qtyMax = Math.max(X.etf.qtyMax, X.etf.qtyLast)
    }
    if (X.swing) X.swing.entered += entered.filter((c) => c._swing).length
    // 불변식 3·5 — 단기 진입 수 ≤ 빈 슬롯(국면 상한 − 단기 보유) · 전략 보유 + 진입 ≤ 정원 · 하락장 진입은 허용 목록 ∩ 하락장 매핑뿐
    //   (오늘 진입 즉시 청산된 건도 진입 시점에는 자리를 차지했으므로 진입 수로 잰다)
    if (entered.length > satSlots) fail(3, `${t} 단기 진입 ${entered.length} > 빈 슬롯 ${satSlots}`)
    for (const k of new Set(entered.map((c) => c.strategyKey))) {
      const cap = strategyCapacity(strategies[k]) ?? 0
      const heldK = strategyHeldCount(holdings, k, strategies)
      const newK = entered.filter((c) => c.strategyKey === k).length
      if (heldK + newK > Math.max(cap, heldK)) fail(3, `${t} 전략 ${k} 보유 ${heldK} + 진입 ${newK} > 정원 ${cap}`)
      if (regime === 'DOWNTREND' && !((ops.downtrendEligible ?? DOWNTREND_ELIGIBLE_KEYS).includes(k) && (settings.downtrend_strategy_keys ?? []).includes(k))) fail(5, `${t} 하락장 진입 ${k}`)
    }
  }

  /** R11 — L1 체결: 일봉 = 시가가 [하한, 상한] 안 · 분봉 = 09:03 이후 첫 분봉 시가가 [하한, 상한] 안. 장중은 손절만(익절 없음). */
  function enterL1(c, t, regime) {
    const b = c._series.bars[c._ti]
    const { minPrice, maxPrice } = c.entry
    const mb = mode.minute?.(c.ticker, t, b)
    let fill = null
    let mk = null
    if (mb) {
      for (let k = 0; k < mb.length; k++) {
        if (mb[k].t >= ENTRY_FROM && mb[k].o >= minPrice && mb[k].o <= maxPrice) {
          fill = mb[k].o
          mk = k
          break
        }
      }
    } else if (b.open >= minPrice && b.open <= maxPrice) fill = b.open
    if (fill === null) return
    if (ops.de && deBlocked(c, mb ? mb[mk].t : null)) return
    // 수량은 지정가(상한) 기준 — 데몬은 계획 지정가로 주문 수량을 낸다(체결가가 지정가보다 낮아도 수량은 같다)
    const qty = Math.floor((ops.sizeBudget ? ops.sizeBudget(c, 'l1') : c.budgetKRW) / c.entry.splits[0].price)
    if (qty < 1) return
    if (qty * fill > cash) {
      X.skipped.l1++
      return
    }
    buyGuard(`${t} L1 ${c.ticker}`, false, regime)
    cash -= qty * fill
    X.traded.l1 += qty * fill
    X.l1.entries++
    X.l1.entryLog.push({ day: t, ticker: c.ticker })
    const tp = tpOf(LEADER_L1_KEY, fill, c.market)
    const p = { ticker: c.ticker, key: LEADER_L1_KEY, bucket: 'l1', market: c.market, s: c._series, qty, avg: fill, stop: c.stopLoss.price, l1Stop: c.stopLoss.price, T1: tp, T2: tp, trail: 0, tp1Filled: false, active: false, peak: null, holdingDays: 0, pendingExit: null, realized: 0, cost0: qty * fill, entryDay: t, regime }
    if (mb) walkMinutes(p, mb, mk + 1, (q, px) => sell(p, q, px))
    else if (b.low <= p.stop) sell(p, p.qty, p.stop) // 시가 체결 → 그날 봉 전체가 체결 뒤(stopFill: 시가 > 손절은 하한 > 손절이 보장)
    else tpDay0(p, b)
    if (p.qty <= 0) closeOut(p, t, 'DAY0')
    else positions.push(p)
  }

  /** 후보 DW 규칙 14 · DY 규칙 11 — 가상 스윙 체결: E 일봉 시가(분봉 미사용 · DN-5 와 같음) · 수량 = floor(예산 ÷ 시가) · 진입 봉 손절 = 보수 저가 / 낙관 종가. */
  function enterSwing(c, t, regime) {
    const b = c._series.bars[c._ti]
    const fill = b.open
    if (ops.de && deBlocked(c, null)) return // 규칙상 DE 비적용(마감·재진입 차단 없음) — 운영 진입 경로와 같은 자리에서 판정만 지난다
    const qty = Math.floor(c.budgetKRW / fill)
    if (qty < 1) return
    if (qty * fill > cash) {
      X.skipped.short++
      return
    }
    buyGuard(`${t} ${ops.swing.tag} ${c.ticker}`, false, regime)
    cash -= qty * fill
    X.traded.short += qty * fill
    const stop = c.stopLoss.price
    const tp = tpOf(c.strategyKey, fill, c.market)
    const p = { ticker: c.ticker, key: c.strategyKey, bucket: 'short', market: c.market, s: c._series, qty, avg: fill, stop, swingStop: stop, T1: tp, T2: tp, trail: 0, tp1Filled: false, active: false, peak: null, holdingDays: 0, pendingExit: null, realized: 0, cost0: qty * fill, entryDay: t, regime }
    if (b.low <= stop && b.close > stop) p.amb = 'DAY0_LOW'
    if (mode.day0Close ? b.close <= stop : b.low <= stop) sell(p, p.qty, mode.day0Close ? b.close : stop)
    else tpDay0(p, b)
    if (p.qty <= 0) closeOut(p, t, 'DAY0')
    else positions.push(p)
  }

  function opsSummary() {
    const evalMonths = [...new Set(evalDays.map(({ d }) => d.slice(0, 6)))]
    const byBucket = {}
    for (const k of ['core', 'l1', 'short']) {
      const tr = trades.filter((x) => x.bucket === k)
      const pnl = tr.reduce((a, x) => a + x.pnlKRW, 0)
      const avgEq = curve.reduce((a, c) => a + c.equity, 0) / Math.max(1, curve.length)
      byBucket[k] = { pnlKRW: pnl, contributionPct: pnl / startEquity, trades: stat(tr.map((x) => x.ret)), turnover: X.traded[k] / avgEq / Math.max(1e-9, curve.length / 252) }
    }
    const byRegime = {}
    for (let k = 0; k < curve.length; k++) {
      const c = curve[k]
      const prev = k ? curve[k - 1].equity : startEquity
      const g = (byRegime[c.regime ?? 'NONE'] ??= { days: 0, pnlKRW: 0, growth: 1 })
      g.days++
      g.pnlKRW += c.equity - prev
      g.growth *= c.equity / prev
    }
    const n = Math.max(1, curve.length)
    const l1Trades = trades.filter((x) => x.bucket === 'l1')
    return {
      exposure: { all: curve.reduce((a, c) => a + c.invested / c.equity, 0) / n, core: curve.reduce((a, c) => a + c.core / c.equity, 0) / n, l1: curve.reduce((a, c) => a + c.l1 / c.equity, 0) / n, short: curve.reduce((a, c) => a + c.short / c.equity, 0) / n },
      byRegime: Object.fromEntries(Object.entries(byRegime).map(([k, v]) => [k, { days: v.days, pnlKRW: v.pnlKRW, pnlPct: v.growth - 1 }])),
      byBucket,
      dailyLoss: { trips: X.trips, tripDays: new Set(X.trips.map((x) => x.day)).size },
      de: X.de,
      core: { rebalances: X.rebalances, noRebalanceMonths: evalMonths.filter((m) => !X.consumed.has(m)).length, snapshotFailed: X.snapshotFailed.size },
      l1: { entries: X.l1.entries, rotations: l1Trades.filter((x) => x.why === 'L1_ROTATION_OUT').length, stops: l1Trades.filter((x) => ['INTRADAY', 'DAY0', 'STOP_BELOW_CLOSE'].includes(x.why)).length, entryLog: X.l1.entryLog, rotationLog: X.l1.rotationLog },
      skippedCash: X.skipped,
      corpActions: X.corpActions,
      ...(ops.swing ? { [ops.swing.tag]: X.swing } : {}),
      ...(ops.panic ? { panic: X.panic } : {}),
      ...(ops.gh ? { gh: X.gh } : {}),
      // 후보 EB — V3 재조정일 s 분포(미지정이면 키 없음)
      ...(ops.coreVolScale ? { volScale: volScaleStats(X.volScales) } : {}),
      // 후보 EK-2 — --core-etf 실행만(미지정이면 키 없음). 노출 = 평가일 평균(종가 평가 ÷ 자산) · 금액 = 재조정 1회 평균
      ...(ops.coreEtf
        ? {
            coreEtf: {
              code: ops.coreEtf.code,
              basketExposure: curve.reduce((a, c) => a + (c.core - c.etf) / c.equity, 0) / n,
              etfExposure: curve.reduce((a, c) => a + c.etf / c.equity, 0) / n,
              qtyLast: X.etf.qtyLast,
              qtyMax: X.etf.qtyMax,
              rebalances: X.etf.rebalances,
              residualAvgKRW: X.etf.rebalances ? X.etf.residual / X.etf.rebalances : null,
              unusedAvgKRW: X.etf.rebalances ? X.etf.unused / X.etf.rebalances : null,
              missingDays: X.etf.missing,
              cashSkipped: X.etf.cashSkipped,
            },
          }
        : {}),
      // 후보 EK-3 — --core-reentry 실행만(미지정·DZ ⓐ1 은 키 없음). gap = 트립일 → 재편입일 거래일 수
      ...(ops.coreReentry ? { coreReentry: { mode: ops.coreReentry, count: X.reentries.length, events: X.reentries } } : {}),
      // 후보 DZ — --core-rule 실행만(미지정이면 키 자체가 없다 = 상세 출력 불변)
      ...(ops.coreMetrics
        ? {
            coreMetrics: {
              avgExposurePct: (100 * curve.reduce((a, c) => a + c.core / c.equity, 0)) / n,
              reentryGaps: X.reentryGaps,
              reentryOpenDays: X.coreGapFrom === null ? null : lastDi - X.coreGapFrom, // 기간 끝까지 다시 못 산 공백(닫히지 않음 · reentryGaps 밖)
              coreLiquidatingTrips: new Set(trades.filter((x) => x.bucket === 'core' && x.why === 'DAILY_LOSS').map((x) => x.exitDay)).size,
              belowOneShare: X.rebalances.reduce((a, x) => a + x.belowOneShare, 0),
            },
          }
        : {}),
    }
  }
}

/**
 * 후보 EK-2 — 바구니 내림 잔여 → ETF 수량(스펙 §9-3). 순수. targets = [{ weight, refPrice|null }].
 * 잔여 = Σ(코어 예산 × 비중 − floor(코어 예산 × 비중 ÷ 시가) × 시가) — 산식은 coreTargetBudgetKRW·coreTargetQty 1벌(시가 없는 종목 = 0).
 * ETF 수량 = floor(잔여 ÷ ETF 시가) · ETF 시가가 유한 양수가 아니면 qty = null(생략 · 추측 0).
 */
export function coreEtfQty(capKRW, targets, etfOpen) {
  let residual = 0
  for (const { weight, refPrice } of targets) {
    const q = coreTargetQty(capKRW, weight, refPrice)
    if (q !== null) residual += coreTargetBudgetKRW(capKRW, weight) - q * refPrice
  }
  return { residual, qty: fin(etfOpen) && etfOpen > 0 ? Math.floor(residual / etfOpen) : null }
}

/** 후보 EB — 재조정일 s 분포 { n, min, median, max } (빈 배열 = n 0 · 나머지 null). */
function volScaleStats(xs) {
  const v = [...xs].sort((a, b) => a - b)
  return { n: v.length, min: v[0] ?? null, median: v.length ? v[Math.floor(v.length / 2)] : null, max: v.at(-1) ?? null }
}

/**
 * 후보 DZ ⓐ1 — 재편입 날인가: 대기 중(트립일) · 트립 다음 거래일 이후 · 하락장 아님(불변식 5 · DN-3 하락장 코어 매수 0). 순수.
 * 후보 EK-3 VB — anyRegime = true 면 하락장 제외만 뺀다(국면 무관 모드 전용 · 하락장 코어 매수는 coreRegimeFree 가 따로 허용해야 buyGuard 를 지난다).
 */
export function coreReentryDue(pending, t, regime, anyRegime = false) {
  return pending !== null && t > pending && (anyRegime || regime !== 'DOWNTREND')
}

/**
 * 후보 DZ ⓑ3 — 2단 판정. 순수. 분모는 둘 다 당일 시작 자산(DT 와 같은 축).
 *   ⓘ metricShort = (단기+L1 실현 + 단기+L1 미실현 − 단기+L1 이월분) ÷ base × 100 vs shortLimit(현행 computeDailyLossLimit)
 *   ⓙ metricAll   = (전체 실현 + 전체 미실현 − 전체 이월분) ÷ base × 100 vs envLimit(resolveDailyLossLimit(env, undefined))
 */
export function splitLossVerdict({ base, realized, realizedShort, unreal, carryAll, carryShort, shortLimit, envLimit }) {
  const metricShort = ((realizedShort + unreal.l1 + unreal.short - carryShort) / base) * 100
  const metricAll = ((realized + unreal.core + unreal.l1 + unreal.short - carryAll) / base) * 100
  return { metricShort, metricAll, short: isDailyLossBreached(metricShort, shortLimit), all: isDailyLossBreached(metricAll, envLimit) }
}

function stat(xs) {
  const n = xs.length
  if (!n) return { n }
  const m = xs.reduce((a, b) => a + b, 0) / n
  const sd = n > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1)) : null
  return { n, mean: m, win: xs.filter((x) => x > 0).length / n, t: sd ? m / (sd / Math.sqrt(n)) : null }
}

/**
 * 후보 EV — 자산 곡선 위험 지표(순수 · 던지지 않는다). 일수익률 r_t = equity_t / equity_{t−1} − 1(첫날은 시작 자금 대비).
 * 무위험수익률 0(Q1) · 연환산 √252. 모르는 값은 null — ⛔ 0 으로 메우지 않는다("샤프 0" 은 거짓 정보다).
 * MDD 구간 = 최저 (equity / 그때까지의 고점 − 1) 를 만든 저점과 그 고점. 회복 = 저점 뒤 그 고점 이상으로 처음 돌아온 날(없으면 null).
 * 고점 정의는 summarize 의 mdd 와 같다 — 곡선 안의 값만(시작 자금은 고점이 아니다 · 같은 표의 MDD 행과 MDD 기간 행이 같은 낙폭을 말해야 한다 · 리뷰 차단 반영).
 */
export function riskOf(curve, startEquity) {
  const none = { vol: null, sharpe: null, sortino: null, mddPeakDay: null, mddTroughDay: null, mddDays: null, recoveryDays: null, longestUnderwaterDays: null }
  if (!Array.isArray(curve) || curve.length === 0 || !(startEquity > 0)) return none
  const rets = []
  let prev = startEquity
  for (const c of curve) {
    rets.push(c.equity / prev - 1)
    prev = c.equity
  }
  const n = rets.length
  const mean = rets.reduce((a, r) => a + r, 0) / n
  const sd = n >= 2 ? Math.sqrt(rets.reduce((a, r) => a + (r - mean) ** 2, 0) / (n - 1)) : 0
  const dd = Math.sqrt(rets.reduce((a, r) => a + Math.min(r, 0) ** 2, 0) / n)
  const ann = Math.sqrt(252)
  // MDD 구간 · 최장 수면(직전 고점 아래 연속 일수)
  let peak = -Infinity
  let peakI = 0
  let worst = 0
  let wPeakI = null
  let wTroughI = null
  let under = 0
  let longest = 0
  for (let i = 0; i < curve.length; i++) {
    const e = curve[i].equity
    if (e >= peak) {
      peak = e
      peakI = i
      under = 0
    } else {
      under++
      longest = Math.max(longest, under)
      const d = e / peak - 1
      if (d < worst) {
        worst = d
        wPeakI = peakI
        wTroughI = i
      }
    }
  }
  let recoveryDays = null
  if (wTroughI !== null) {
    const level = curve[wPeakI].equity
    for (let i = wTroughI + 1; i < curve.length; i++) {
      if (curve[i].equity >= level) {
        recoveryDays = i - wTroughI
        break
      }
    }
  }
  return {
    vol: n >= 2 && sd > 0 ? sd * ann : null,
    sharpe: n >= 2 && sd > 0 ? (mean / sd) * ann : null,
    sortino: n >= 2 && dd > 0 ? (mean / dd) * ann : null,
    mddPeakDay: wTroughI === null ? null : curve[wPeakI].day,
    mddTroughDay: wTroughI === null ? null : curve[wTroughI].day,
    mddDays: wTroughI === null ? null : wTroughI - wPeakI,
    recoveryDays,
    longestUnderwaterDays: longest,
  }
}

/** 후보 EV — 월별 수익률 { 'YYYY-MM': ret } · byYear 와 같은 방식(전월 말 → 그달 말 · 첫 달은 시작 자금). */
export function byMonthOf(curve, startEquity) {
  const m = {}
  let prevEq = startEquity
  for (const c of curve ?? []) {
    const s = String(c.day).replace(/-/g, '')
    const k = `${s.slice(0, 4)}-${s.slice(4, 6)}`
    m[k] ??= { start: prevEq }
    m[k].end = c.equity
    prevEq = c.equity
  }
  return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.end / v.start - 1]))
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
    byMonth: byMonthOf(curve, START_EQUITY),
    risk: riskOf(curve, START_EQUITY),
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
export async function preparePeriod(P, { settings = SETTINGS, strategies = STRATEGIES, regimeMode = 'default', liquidN = null, resolveActive = resolveActiveStrategies } = {}) {
  const data = loadPeriod({ rawDir: RAW_DIR, loadFrom: P.loadFrom, to: P.to })
  const picksByDay = new Map()
  await run({
    rawDir: RAW_DIR, outDir: OUT_DIR, from: P.from, to: P.to, loadFrom: P.loadFrom, H: 5, tag: `dn-${P.tag}-${regimeMode}${liquidN ? `-liq${liquidN}` : ''}`, quiet: true, settings, strategies, regimeMode, liquidN, resolveActive,
    onDay: ({ t, regime, series, top, activeKeys }) => {
      if (activeKeys?.length) picksByDay.set(t, { regime, series, top })
    },
  })
  return { tradingDays: data.tradingDays, idx: data.idx, picksByDay, from: P.from, to: P.to, settings, strategies, regimeMode }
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
