/**
 * 후보 EI — 하락장 신고가 뒤 재눌림(EH ①) · 상수·술어·계획·대조 1벌 (스펙 docs/WORK-2026-11-18-ei-downtrend-second-pullback-paper-spec.md §12.2).
 *
 * 신호 = 종목 상승 추세 U ∧ 20일선 지지 양봉 B ∧ 신고가 뒤 첫 재눌림 ① (J = 직전 거래일 · KRX 일별 원천 · 시총 상위 100 · 상위 5).
 * 진입 = 2단계 당일 시가 기준(L1 과 같은 창) · 손절 = 기준가 − 2.5×ATR(20) **고정** · 익절 없음 · 청산 = 15:00 20일선 판정·보유 10일째(이 전략 전용).
 *
 * I/O 0 — 파일·네트워크·시계를 보지 않는다(시각·날짜는 인자). 엔진은 `scripts/` 를 import 하지 않는다.
 * ⛔ 분석 도구(`scripts/analysis/virtual-swing.mjs`)는 고치지 않는다 — 술어 동치는 `G-EI2` parity 로 잰다(DN-8 D2 선례).
 * ⛔ 상수·식 사본 금지 · ⛔ `stopLossExempt`·`isLeaderL1Position` 과 합치지 마라(EI 는 손절선이 있고 움직이지 않는 축이다).
 * 면책: 투자 자문이 아니다. 모의 결과는 실거래를 보장하지 않는다.
 */

import { atr, sma } from './indicators.mjs'
import { adjustedSeries, BASIS_GAP_MAX, MAX_PRICE_MULT, MIN_K, topByMcap } from './leaderL1.mjs'
import { ceilToTick, floorToTick } from './pricing.mjs'
import { DOWNTREND_SECOND_PULLBACK_KEY, positionBucket } from './state.mjs'

// ---------------------------------------------------------------------------
// 상수 — ⛔ 사본 금지 · 값 변경은 사용자 판정(EH 사전 고정 · §12.2)
// ---------------------------------------------------------------------------
export const EI_KEY = DOWNTREND_SECOND_PULLBACK_KEY
export const POOL_N = 100
export const PICK_N = 5
export const STOP_K = 2.5
export const TOUCH = 1.01
export const VOL_RATIO = 0.8
export const LOOK = 60
export const U_BARS = 65
export const MAX_HOLD = 10
/** 신호 창(비어 있지 않은 KRX 일 수) — ① 이 j ≥ 79(80봉)를 요구하고 여유를 둔다. */
export const WINDOW_DAYS = 90
/** 15:00 판정 창 [FROM, TO) — TO = REGULAR 끝(`calendar.mjs::marketPhase` 15:20). */
export const EXIT_FROM_HHMM = 1500
export const EXIT_TO_HHMM = 1520
export const SIGNAL_VERSION = 1
export const SIGNAL_RULE = 'EH1_SECOND_PULLBACK'
const ATR_N = 20
const CLOSES_N = 19

const fin = (v) => typeof v === 'number' && Number.isFinite(v)
const pos = (v) => fin(v) && v > 0
const MARKETS = ['KOSPI', 'KOSDAQ']
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

// ---------------------------------------------------------------------------
// 술어 — 백테스트(`virtual-swing.mjs` `stockUptrendAt`·`pullbackSignalAt` B 분기·`secondPullbackAfterHigh`)와 문자 그대로 같은 식
// bars = 수정 봉 · j = J 인덱스(J 까지만 읽는다 · 미래 0) · 봉 부족·결측 = false(⛔ 참으로 접지 않는다)
// ---------------------------------------------------------------------------

/** U(J): close_J > SMA60_J ∧ SMA20_J > SMA60_J ∧ SMA20_J > SMA20_{J−5} ∧ SMA60_J > SMA60_{J−5}. */
export function stockUptrendAt(bars, j) {
  if (!Array.isArray(bars) || !Number.isInteger(j) || j + 1 < U_BARS || j >= bars.length) return false
  const closes = (a, b) => bars.slice(a, b + 1).map((x) => x?.close)
  const m20 = sma(closes(j - 19, j), 20)
  const m20p = sma(closes(j - 24, j - 5), 20)
  const m60 = sma(closes(j - 59, j), 60)
  const m60p = sma(closes(j - 64, j - 5), 60)
  const c = bars[j]?.close
  if (![m20, m20p, m60, m60p, c].every(fin)) return false
  return c > m60 && m20 > m60 && m20 > m20p && m60 > m60p
}

const meanOf = (xs) => (xs.length && xs.every(fin) ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const sma20At = (bars, t) => (t >= 19 ? sma(bars.slice(t - 19, t + 1).map((x) => x?.close), 20) : null)
const touchAt = (bars, t) => {
  const m = sma20At(bars, t)
  return fin(m) && fin(bars[t]?.low) ? bars[t].low <= m * TOUCH : null
}

/** B(J): low_J ≤ SMA20 × 1.01 ∧ close_J ≥ SMA20 ∧ 양봉 ∧ J−3~J−1 평균 거래량 < J−23~J−4 평균 × 0.8. */
export function supportBounceAt(bars, j) {
  if (!Array.isArray(bars) || !Number.isInteger(j) || j < 23 || j >= bars.length) return false
  const b = bars[j]
  const m20 = sma(bars.slice(j - 19, j + 1).map((x) => x?.close), 20)
  const v3 = meanOf(bars.slice(j - 3, j).map((x) => x?.volume))
  const v20 = meanOf(bars.slice(j - 23, j - 3).map((x) => x?.volume))
  if (![m20, v3, v20, b?.low, b?.open, b?.close].every(fin) || !(v20 > 0)) return false
  return b.low <= m20 * TOUCH && b.close >= m20 && b.close > b.open && v3 < v20 * VOL_RATIO
}

/**
 * ①(J): J−60~J−2 중 가장 최근의 20일 종가 신고가일 h · h 앞(J−60~h−1)에 20일선 터치 · h+1~J−1 터치 없음.
 */
export function secondPullbackAfterHigh(bars, j) {
  if (!Array.isArray(bars) || !Number.isInteger(j) || j - LOOK < 19 || j >= bars.length) return false
  let h = -1
  for (let t = j - 2; t >= j - LOOK; t--) {
    const w = bars.slice(t - 19, t + 1).map((x) => x?.close)
    if (!w.every(fin)) return false
    if (bars[t].close >= Math.max(...w)) {
      h = t
      break
    }
  }
  if (h < 0) return false
  for (let t = h + 1; t < j; t++) {
    const x = touchAt(bars, t)
    if (x === null) return false
    if (x) return false // 신고가 뒤에 이미 눌렸다 — J 는 첫 재눌림이 아니다
  }
  for (let t = h - 1; t >= j - LOOK; t--) {
    const x = touchAt(bars, t)
    if (x === null) return false
    if (x) return true
  }
  return false
}

/** EI 신호 = U ∧ B ∧ ① (백테스트 `pullbackSignalAt('B1', …)` 과 같은 결과). */
export function eiSignalAt(bars, j) {
  return stockUptrendAt(bars, j) && supportBounceAt(bars, j) && secondPullbackAfterHigh(bars, j)
}

// ---------------------------------------------------------------------------
// 판정 (신호 스크립트가 부른다)
// ---------------------------------------------------------------------------

/**
 * `days` = J 로 끝나는 비어 있지 않은 KRX 일 `WINDOW_DAYS` 개(날짜 오름차순 · 두 시장 모두 행 있음).
 * 하나라도 어기면 `{ ok:false, reason }`(부분 원천 판정 금지). 신호 0건도 ok.
 */
export function judgeEi({ days }) {
  if (!Array.isArray(days) || days.length !== WINDOW_DAYS) {
    return { ok: false, reason: `원천 ${Array.isArray(days) ? days.length : 0}/${WINDOW_DAYS}일` }
  }
  for (const d of days) {
    if (typeof d?.date !== 'string' || !/^\d{8}$/.test(d.date)) return { ok: false, reason: `날짜 형식 위반 (${d?.date})` }
    for (const m of MARKETS) {
      if (!Array.isArray(d[m]) || d[m].length === 0) return { ok: false, reason: `${d.date} ${m} 행 없음` }
    }
  }
  for (let i = 1; i < days.length; i++) {
    if (!(days[i - 1].date < days[i].date)) return { ok: false, reason: `날짜 순서 위반 (${days[i - 1].date} → ${days[i].date})` }
  }
  const J = days.at(-1).date
  const { series } = adjustedSeries(days)
  const U = topByMcap(days.at(-1), MARKETS, POOL_N)
  const picks = []
  for (const { tk } of U) {
    if (picks.length >= PICK_N) break
    const s = series.get(tk)
    const j = s?.at.get(J)
    if (j === undefined || !eiSignalAt(s.bars, j)) continue
    const b = s.bars[j]
    // 원 단위(J 축척) — 백테스트 `atrRawAt` 과 같은 식(수정 ATR × rawClose_J / close_J).
    const a = j < ATR_N ? null : atr(s.bars.slice(j - ATR_N, j + 1), ATR_N)
    const atr20 = fin(a) ? (a * b.rawClose) / b.close : null
    if (!pos(atr20)) continue
    const closes19 = s.bars.slice(j - CLOSES_N + 1, j + 1).map((x) => (x.close * b.rawClose) / b.close)
    if (closes19.length !== CLOSES_N || !closes19.every(pos) || !pos(b.rawClose)) continue
    picks.push({ rank: picks.length + 1, ticker: tk, name: s.name, market: s.market, atr20, closeJ: b.rawClose, closes19 })
  }
  return { ok: true, signalDate: J, universeSize: U.length, picks }
}

// ---------------------------------------------------------------------------
// 신호 파일 형식 — build-plan·apply-plan 공용 검사 1벌
// ---------------------------------------------------------------------------

/** 신호 파일(외부 입력) 형식 검사 + `effectiveDate` 대조. 통과 = `{ doc }` · 아니면 `{ doc: null, reason }`. ⛔ 고치거나 채우지 않는다. */
export function checkEiSignal(doc, effectiveDate) {
  const bad = (reason) => ({ doc: null, reason })
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return bad('객체가 아니다')
  if (doc.version !== SIGNAL_VERSION || doc.rule !== SIGNAL_RULE) return bad(`version/rule 불일치 (${doc.version}/${doc.rule})`)
  for (const k of ['signalDate', 'effectiveDate']) if (typeof doc[k] !== 'string' || !ISO_DATE.test(doc[k])) return bad(`${k} 형식 위반`)
  if (doc.effectiveDate !== effectiveDate) return bad(`effectiveDate ${doc.effectiveDate} ≠ ${effectiveDate}`)
  if (!Array.isArray(doc.picks) || doc.picks.length > PICK_N) return bad(`picks 가 0~${PICK_N}개 배열이 아니다`)
  const seen = new Set()
  for (let i = 0; i < doc.picks.length; i++) {
    const x = doc.picks[i]
    if (!x || typeof x !== 'object') return bad(`picks[${i}] 객체 아님`)
    if (x.rank !== i + 1) return bad(`picks[${i}].rank ${x.rank}`)
    if (typeof x.ticker !== 'string' || !/^\d{6}$/.test(x.ticker) || seen.has(x.ticker)) return bad(`picks[${i}].ticker 형식·중복 위반`)
    seen.add(x.ticker)
    if (typeof x.name !== 'string' || !x.name) return bad(`picks[${i}].name 없음`)
    if (!MARKETS.includes(x.market)) return bad(`picks[${i}].market ${x.market}`)
    if (!pos(x.atr20)) return bad(`picks[${i}].atr20 ${x.atr20}`)
    if (!pos(x.closeJ)) return bad(`picks[${i}].closeJ ${x.closeJ}`)
    if (!(Array.isArray(x.closes19) && x.closes19.length === CLOSES_N && x.closes19.every(pos))) return bad(`picks[${i}].closes19 형식 위반`)
  }
  return { doc, reason: null }
}

/** 2단계 EI 입력 — 형식 검사 통과분만(순위순). reason = 입력 0 의 사유(stderr 1줄 · 계획을 막지 않는다). */
export function eiInputsFrom(doc, today) {
  const { doc: ok, reason } = checkEiSignal(doc, today)
  if (!ok) return { inputs: [], reason: `신호 파일 무효 — ${reason}` }
  return {
    inputs: ok.picks.map((x) => ({
      ticker: x.ticker,
      name: x.name,
      market: x.market,
      indicators: { eiRank: x.rank, atr20: x.atr20, closeJ: x.closeJ, closes19: [...x.closes19] },
      signalDate: ok.signalDate,
    })),
    reason: null,
  }
}

// ---------------------------------------------------------------------------
// 계획 · 대조
// ---------------------------------------------------------------------------

/** 기준가(당일 시가)·ATR 로 EI 가격선 — 손절·하한 내림 · 상한 올림(`G-D23b`). 산식 1벌(build-plan·apply-plan 공용). */
export function eiLines(ref, atr20, market) {
  return {
    stop: floorToTick(ref - STOP_K * atr20, market),
    minPrice: floorToTick(ref - MIN_K * atr20, market),
    maxPrice: ceilToTick(ref * MAX_PRICE_MULT, market),
  }
}

/**
 * EI 계획 후보 1건(순수) — `planLeaderCandidate` 와 같은 순서·같은 거부. 익절·트레일링·R:R 은 두지 않는다(Q2 ⓐ).
 * ⛔ `planCandidate` 를 거치지 마라(익절 2단·R:R 이 EI 를 전부 거부한다) · ⛔ 익절을 지어 넣지 마라.
 * `oneShareBudget` 은 `build-plan.mjs` 1벌을 주입받는다(⛔ 예산 산식 사본 금지).
 */
export function planEiCandidate({ ticker, name, market, open, previousClose, atr20, closeJ, closes19, rank, signalDate, baseEquityKRW, positionSizePct, regime, oneShareBudget }) {
  const no = (reason, code) => ({ ok: false, reason, ...(code ? { code } : {}) })
  if (!pos(atr20)) return no(`ATR(20) 없음 (${atr20})`)
  if (!pos(closeJ)) return no(`신호 종가 없음 (${closeJ})`)
  if (!(Array.isArray(closes19) && closes19.length === CLOSES_N && closes19.every(pos))) return no('20일선 기준 종가 19개 없음')
  if (!pos(open)) return no(`시가 없음 (${open})`)
  if (!pos(previousClose)) return no(`전일 종가 없음 (${previousClose})`)
  // J 이후 분할·병합이면 원 단위 ATR·기준 종가가 엉뚱한 선을 만든다(L1 D10 과 같은 가드).
  const gap = previousClose / closeJ - 1
  if (Math.abs(gap) > BASIS_GAP_MAX) return no(`신호 종가 ${closeJ} 대비 전일 종가 ${previousClose} 괴리 ${(gap * 100).toFixed(1)}% — 상장 이벤트 의심`)
  const ref = open
  const { stop, minPrice, maxPrice } = eiLines(ref, atr20, market)
  if (!(0 < stop && stop < minPrice && minPrice <= ref && ref < maxPrice)) {
    return no(`가격선 부등식 위반 (0 < 손절 ${stop} < 하한 ${minPrice} ≤ 시가 ${ref} < 상한 ${maxPrice})`)
  }
  if (!pos(baseEquityKRW)) return no(`기준자산 이상 (${baseEquityKRW})`)
  if (!pos(positionSizePct)) return no(`비중 이상 (${positionSizePct})`)
  const { budgetKRW, oneShare } = oneShareBudget(baseEquityKRW, positionSizePct, maxPrice)
  if (!pos(budgetKRW)) return no(`예산 이상 (${budgetKRW})`)
  if (!oneShare) return no(`예산 ${budgetKRW}원으로 1주(${maxPrice}원)도 못 산다`, 'BUDGET_BELOW_ONE_SHARE')
  const pct = Math.round(((stop - ref) / ref) * 10000) / 100
  return {
    ok: true,
    candidate: {
      ticker,
      name,
      market,
      capitalBucket: 'satellite',
      strategyKey: EI_KEY,
      conviction: 'MEDIUM',
      strategyTag: `${regime} · 신고가 뒤 재눌림 ${rank}위`,
      financialGrade: null,
      entry: { mode: 'LIMIT_ON_DIP', minPrice, maxPrice, splits: [{ seq: 1, pctOfBudget: 100, price: maxPrice }] },
      budgetKRW,
      stopLoss: { price: stop, pct },
      takeProfit: [],
      ei: { rank, atr20, closeJ, closes19: [...closes19], signalDate, ref },
      rationale: `하락장 신고가 뒤 재눌림(EH ①) ${rank}위 · 손절 2.5×ATR(20) 고정 ${pct}% · 익절 없음 · 15시 20일선 판정·보유 ${MAX_HOLD}일째 청산`,
    },
  }
}

/**
 * EI 후보 1건을 신호 파일과 대조한다(위반 문구 목록 · 빈 배열 = 통과). 문서는 `checkEiSignal` 을 지난 것.
 * 손 초안이 키만 달아 빈 익절·고정 손절 예외를 얻는 길을 닫는다(L1 R8-2 와 같은 결). `ref` 자체의 KIS 대조는 `eiRefViolation`.
 * `signalDate` 도 대조한다 — 데몬이 그 값을 20일선 기준일(`eiBasis.basisDate`)로 싣는다.
 */
export function eiCandidateViolations(c, doc, asOfDate) {
  const out = []
  if (doc.effectiveDate !== asOfDate) out.push(`신호 파일 effectiveDate ${doc.effectiveDate} ≠ 계획 ${asOfDate}`)
  const x = doc.picks.find((t) => t.ticker === String(c?.ticker))
  if (!x) out.push(`신호 파일 밖 종목 (${c?.ticker})`)
  if (c?.capitalBucket !== 'satellite') out.push(`capitalBucket 이 satellite 가 아니다 (${c?.capitalBucket})`)
  const e = c?.entry
  if (e?.mode !== 'LIMIT_ON_DIP') out.push(`entry.mode 가 LIMIT_ON_DIP 이 아니다 (${e?.mode})`)
  if (!(Array.isArray(e?.splits) && e.splits.length === 1 && e.splits[0]?.price === e.maxPrice)) out.push('entry.splits 는 1개 · 가격 = maxPrice 여야 한다')
  if (!(Array.isArray(c?.takeProfit) && c.takeProfit.length === 0)) out.push('takeProfit 은 정확히 [] 여야 한다(익절 없음 · Q2 ⓐ)')
  if (c && 'trailingStop' in c) out.push('trailingStop 이 있으면 안 된다')
  if (c && 'riskReward' in c) out.push('riskReward 가 있으면 안 된다')
  const E = c?.ei
  if (!E || typeof E !== 'object') {
    out.push('ei 블록 없음')
    return out
  }
  if (x) {
    if (E.rank !== x.rank) out.push(`ei.rank ${E.rank} ≠ 신호 ${x.rank}`)
    if (E.atr20 !== x.atr20) out.push(`ei.atr20 ${E.atr20} ≠ 신호 ${x.atr20}`)
    if (E.closeJ !== x.closeJ) out.push(`ei.closeJ ${E.closeJ} ≠ 신호 ${x.closeJ}`)
    if (!(Array.isArray(E.closes19) && E.closes19.length === x.closes19.length && E.closes19.every((v, k) => v === x.closes19[k]))) out.push('ei.closes19 ≠ 신호 파일')
  }
  if (E.signalDate !== doc.signalDate) out.push(`ei.signalDate ${E.signalDate} ≠ 신호 ${doc.signalDate}`)
  if (!(pos(E.ref) && pos(E.atr20))) {
    out.push(`ei.ref·atr20 이 양수가 아니다 (${E.ref} · ${E.atr20})`)
    return out
  }
  const want = eiLines(E.ref, E.atr20, c.market)
  if (c.stopLoss?.price !== want.stop) out.push(`stopLoss.price ${c.stopLoss?.price} ≠ 재산출 ${want.stop}`)
  if (e?.minPrice !== want.minPrice) out.push(`entry.minPrice ${e?.minPrice} ≠ 재산출 ${want.minPrice}`)
  if (e?.maxPrice !== want.maxPrice) out.push(`entry.maxPrice ${e?.maxPrice} ≠ 재산출 ${want.maxPrice}`)
  return out
}

/** EI 기준가(`ei.ref`)가 KIS 당일 시가와 정확히 같은지(null = 통과). ⛔ 허용오차·`==`·Number() 세탁 금지(`leaderRefViolation` 과 같다). */
export function eiRefViolation(c, q) {
  if (typeof q?.open === 'number' && c?.ei?.ref === q.open) return null
  return `재눌림 기준가 ≠ 당일 시가 (ref=${c?.ei?.ref} · open=${q?.open})`
}

// ---------------------------------------------------------------------------
// 포지션 술어 · 15:00 판정 재료
// ---------------------------------------------------------------------------

/** 단기 매매 몫 ∧ EI 키. ⛔ `stopLossExempt`·`isLeaderL1Position` 과 합치지 마라. */
export function isEiPosition(p) {
  return positionBucket(p) === 'satellite' && p?.strategy_key === EI_KEY
}

/** 오늘 가격을 오늘 종가로 넣은 SMA20 = (Σ closes19 + price) / 20 · 입력 검사 실패 = null. */
export function eiSma20(closes19, price) {
  if (!(Array.isArray(closes19) && closes19.length === CLOSES_N && closes19.every(pos)) || !pos(price)) return null
  return (closes19.reduce((a, b) => a + b, 0) + price) / 20
}

/**
 * 20일선 기준(`eiBasis`)이 오늘 쓸 수 있나 — 기준일 = 직전 거래일 ∧ 종가 19개 유한 양수 ∧ 기준 마지막 종가 대비 `refPrice` 괴리 ≤ 30%
 * (분할·병합 가드 — 어기면 기준 없음 · ⛔ 고치지 않는다).
 */
export function eiBasisOk(basis, prevTradingIso, refPrice) {
  if (!basis || typeof basis !== 'object' || basis.basisDate !== prevTradingIso) return false
  const cs = basis.closes19
  if (!(Array.isArray(cs) && cs.length === CLOSES_N && cs.every(pos)) || !pos(refPrice)) return false
  return Math.abs(refPrice / cs[CLOSES_N - 1] - 1) <= BASIS_GAP_MAX
}
