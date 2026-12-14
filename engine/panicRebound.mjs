/**
 * 후보 FT-E — 하락장 투매일 반등 · 상수·판정·계획·대조 1벌 (스펙 docs/WORK-2026-12-14-ft-downtrend-panic-rebound-spec.md §12.2).
 *
 * 투매 폭 B(J) = J(직전 거래일) 시총 상위 200 중 수정 종가가 볼린저(20일 · 2σ · 모표준편차) 하단 **아래**인 종목 비율
 * (분모 = 계산 가능 종목 수). 신호 = B ≥ 20% · 후보 = 하단 이탈 종목을 z 오름차순 상위 5.
 * 진입 = 2단계 당일 시가 기준(EI·L1 과 같은 창) · 손절 = 기준가 × 93% **고정** · 익절 없음 · 청산 = 보유 5일째 장후 → 다음 날 시가.
 *
 * I/O 0 — 파일·네트워크·시계를 보지 않는다. 엔진은 `scripts/` 를 import 하지 않는다.
 * ⛔ 상수·식 사본 금지(종목군·수정 봉·모표준편차는 `leaderL1.mjs` 1벌) · ⛔ `isEiPosition`·`isLeaderL1Position` 과 합치지 마라.
 * 면책: 투자 자문이 아니다. 모의 결과는 실거래를 보장하지 않는다.
 */

import { adjustedSeries, BASIS_GAP_MAX, MAX_PRICE_MULT, popStd, topByMcap } from './leaderL1.mjs'
import { ceilToTick, floorToTick } from './pricing.mjs'
import { DOWNTREND_PANIC_REBOUND_KEY, positionBucket } from './state.mjs'

// ---------------------------------------------------------------------------
// 상수 — ⛔ 사본 금지 · 값 변경은 사용자 판정(Q6 ⓐ · FT-3 사전 고정)
// ---------------------------------------------------------------------------
export const PANIC_KEY = DOWNTREND_PANIC_REBOUND_KEY
export const POOL_N = 200
export const B_MIN = 0.2
export const BB_N = 20
export const BB_K = 2
/** 계산 가능 종목이 이보다 적으면 판정 불가(시험 조건 · 부분 원천으로 비율을 내지 않는다). */
export const MIN_COMPUTABLE = 150
/** 손절 = 기준가 × 93/100 · 하한 = × 97/100 — 정수 곱 뒤 나눗셈(`× 0.93` 부동소수 오차가 한 호가 아래로 내리는 일을 막는다 · D5). */
export const STOP_RATIO_PCT = 93
export const MIN_RATIO_PCT = 97
export const MAX_HOLD = 5
export const PICK_N = 5
/** 신호 창 = 볼린저 창(D4) — 종목 z 는 창 20일 전부에 행이 있을 때만 계산한다(거래정지일이 끼면 제외). */
export const WINDOW_DAYS = BB_N
export const SIGNAL_VERSION = 1
export const SIGNAL_RULE = 'FT_PANIC_REBOUND'

const fin = (v) => typeof v === 'number' && Number.isFinite(v)
const pos = (v) => fin(v) && v > 0
const isInt = (v) => Number.isInteger(v)
const MARKETS = ['KOSPI', 'KOSDAQ']
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const pctText = (r) => `${Math.round(r * 100)}%`

// ---------------------------------------------------------------------------
// 판정 (신호 스크립트가 부른다)
// ---------------------------------------------------------------------------

/**
 * `days` = J 로 끝나는 비어 있지 않은 KRX 일 `WINDOW_DAYS` 개(날짜 오름차순 · 두 시장 모두 행 있음).
 * 하나라도 어기면 `{ ok:false, reason }`(부분 원천 판정 금지 · `judgeEi` 와 같은 형식 검사). 비트리거도 ok.
 */
export function judgePanic({ days }) {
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
  const scored = [] // 계산 가능 종목(U 순서)
  for (const { tk } of U) {
    const s = series.get(tk)
    // 창 20일 전부에 행이 있어야 한다(D4) — 하루라도 빠지면 20봉이 20거래일 밖으로 늘어나 정의가 달라진다.
    if (!s || s.bars.length !== BB_N || s.at.get(J) !== BB_N - 1) continue
    const closes = s.bars.map((b) => b.close)
    if (!closes.every(pos)) continue
    const sd = popStd(closes)
    if (!fin(sd) || !(sd > 0)) continue
    const m = closes.reduce((a, x) => a + x, 0) / BB_N
    const z = (closes[BB_N - 1] - m) / sd
    if (!fin(z)) continue
    const rawJ = s.bars[BB_N - 1].rawClose
    if (!pos(rawJ)) continue
    scored.push({ ticker: tk, name: s.name, market: s.market, z, closeJ: rawJ })
  }
  const computable = scored.length
  if (computable < MIN_COMPUTABLE) return { ok: false, reason: `계산 가능 ${computable}/${POOL_N}` }
  // 엄격 부등 — 하단(평균 − 2σ) **아래**만 이탈로 센다(U1 · 시험 정의).
  const below = scored.filter((x) => x.z < -BB_K)
  const ratio = below.length / computable
  const triggered = ratio >= B_MIN
  // Array.prototype.sort 는 안정 정렬 — z 동률은 U(시총) 순서를 유지한다.
  const picks = triggered
    ? [...below]
        .sort((a, b) => a.z - b.z)
        .slice(0, PICK_N)
        .map((x, i) => ({ rank: i + 1, ticker: x.ticker, name: x.name, market: x.market, z: x.z, closeJ: x.closeJ }))
    : []
  return { ok: true, signalDate: J, universeSize: U.length, computable, below: below.length, ratio, triggered, picks }
}

// ---------------------------------------------------------------------------
// 신호 파일 형식 — build-plan·apply-plan 공용 검사 1벌
// ---------------------------------------------------------------------------

/** 신호 파일(외부 입력) 형식 검사 + `effectiveDate` 대조. 통과 = `{ doc }` · 아니면 `{ doc: null, reason }`. ⛔ 고치거나 채우지 않는다. */
export function checkPanicSignal(doc, effectiveDate) {
  const bad = (reason) => ({ doc: null, reason })
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return bad('객체가 아니다')
  if (doc.version !== SIGNAL_VERSION || doc.rule !== SIGNAL_RULE) return bad(`version/rule 불일치 (${doc.version}/${doc.rule})`)
  for (const k of ['signalDate', 'effectiveDate']) if (typeof doc[k] !== 'string' || !ISO_DATE.test(doc[k])) return bad(`${k} 형식 위반`)
  if (doc.effectiveDate !== effectiveDate) return bad(`effectiveDate ${doc.effectiveDate} ≠ ${effectiveDate}`)
  const { universeSize: u, computable: c, below: b } = doc
  if (!(isInt(u) && u >= 0 && u <= POOL_N)) return bad(`universeSize ${u}`)
  if (!(isInt(c) && c >= MIN_COMPUTABLE && c <= u)) return bad(`computable ${c}`)
  if (!(isInt(b) && b >= 0 && b <= c)) return bad(`below ${b}`)
  if (doc.ratio !== b / c) return bad(`ratio ${doc.ratio} ≠ ${b}/${c}`)
  if (doc.triggered !== doc.ratio >= B_MIN) return bad(`triggered ${doc.triggered} ≠ (ratio ≥ ${B_MIN})`)
  const want = doc.triggered ? Math.min(PICK_N, b) : 0
  if (!Array.isArray(doc.picks) || doc.picks.length !== want) return bad(`picks 길이 ${Array.isArray(doc.picks) ? doc.picks.length : '배열 아님'} ≠ ${want}`)
  const seen = new Set()
  for (let i = 0; i < doc.picks.length; i++) {
    const x = doc.picks[i]
    if (!x || typeof x !== 'object') return bad(`picks[${i}] 객체 아님`)
    if (x.rank !== i + 1) return bad(`picks[${i}].rank ${x.rank}`)
    if (typeof x.ticker !== 'string' || !/^\d{6}$/.test(x.ticker) || seen.has(x.ticker)) return bad(`picks[${i}].ticker 형식·중복 위반`)
    seen.add(x.ticker)
    if (typeof x.name !== 'string' || !x.name) return bad(`picks[${i}].name 없음`)
    if (!MARKETS.includes(x.market)) return bad(`picks[${i}].market ${x.market}`)
    if (!(fin(x.z) && x.z < -BB_K)) return bad(`picks[${i}].z ${x.z}`)
    if (i > 0 && !(doc.picks[i - 1].z <= x.z)) return bad(`picks[${i}].z 순서 위반`)
    if (!pos(x.closeJ)) return bad(`picks[${i}].closeJ ${x.closeJ}`)
  }
  return { doc, reason: null }
}

/** 2단계 투매 입력 — 형식 통과 ∧ triggered 만(순위순). reason = 입력 0 의 사유(stderr 1줄 · 계획을 막지 않는다). */
export function panicInputsFrom(doc, today) {
  const { doc: ok, reason } = checkPanicSignal(doc, today)
  if (!ok) return { inputs: [], reason: `신호 파일 무효 — ${reason}` }
  if (!ok.triggered) return { inputs: [], reason: `투매 아님 (하단 이탈 ${pctText(ok.ratio)})` }
  return {
    inputs: ok.picks.map((x) => ({
      ticker: x.ticker,
      name: x.name,
      market: x.market,
      indicators: { panicRank: x.rank, z: x.z, closeJ: x.closeJ },
      signalDate: ok.signalDate,
      ratio: ok.ratio, // 근거 문구용 · 판정에 쓰지 않는다
    })),
    reason: null,
  }
}

// ---------------------------------------------------------------------------
// 계획 · 대조
// ---------------------------------------------------------------------------

/** 기준가(당일 시가)로 투매 가격선 — 손절·하한 내림 · 상한 올림(`G-D23b`). 산식 1벌(build-plan·apply-plan 공용 · D5). */
export function panicLines(ref, market) {
  return {
    stop: floorToTick((ref * STOP_RATIO_PCT) / 100, market),
    minPrice: floorToTick((ref * MIN_RATIO_PCT) / 100, market),
    maxPrice: ceilToTick(ref * MAX_PRICE_MULT, market),
  }
}

/**
 * 투매 계획 후보 1건(순수) — `planEiCandidate` 와 같은 순서·같은 거부. 익절·트레일링·R:R 은 두지 않는다.
 * ⛔ `planCandidate` 를 거치지 마라 · ⛔ 익절을 지어 넣지 마라. `oneShareBudget` 은 `build-plan.mjs` 1벌을 주입받는다.
 */
export function planPanicCandidate({ ticker, name, market, open, previousClose, closeJ, z, rank, signalDate, ratio, baseEquityKRW, positionSizePct, regime, oneShareBudget }) {
  const no = (reason, code) => ({ ok: false, reason, ...(code ? { code } : {}) })
  if (!pos(closeJ)) return no(`신호 종가 없음 (${closeJ})`)
  if (!pos(open)) return no(`시가 없음 (${open})`)
  if (!pos(previousClose)) return no(`전일 종가 없음 (${previousClose})`)
  // J 이후 분할·병합이면 기준 종가가 엉뚱하다(L1 D10 · EI 와 같은 가드).
  const gap = previousClose / closeJ - 1
  if (Math.abs(gap) > BASIS_GAP_MAX) return no(`신호 종가 ${closeJ} 대비 전일 종가 ${previousClose} 괴리 ${(gap * 100).toFixed(1)}% — 상장 이벤트 의심`)
  const ref = open
  const { stop, minPrice, maxPrice } = panicLines(ref, market)
  if (!(0 < stop && stop < minPrice && minPrice <= ref && ref < maxPrice)) {
    return no(`가격선 부등식 위반 (0 < 손절 ${stop} < 하한 ${minPrice} ≤ 시가 ${ref} < 상한 ${maxPrice})`)
  }
  if (!pos(baseEquityKRW)) return no(`기준자산 이상 (${baseEquityKRW})`)
  if (!pos(positionSizePct)) return no(`비중 이상 (${positionSizePct})`)
  const { budgetKRW, oneShare } = oneShareBudget(baseEquityKRW, positionSizePct, maxPrice)
  if (!pos(budgetKRW)) return no(`예산 이상 (${budgetKRW})`)
  if (!oneShare) return no(`예산 ${budgetKRW}원으로 1주(${maxPrice}원)도 못 산다`, 'BUDGET_BELOW_ONE_SHARE')
  const pct = Math.round(((stop - ref) / ref) * 10000) / 100
  const ratioText = fin(ratio) ? ` · 하단 이탈 ${pctText(ratio)}` : ''
  return {
    ok: true,
    candidate: {
      ticker,
      name,
      market,
      capitalBucket: 'satellite',
      strategyKey: PANIC_KEY,
      conviction: 'MEDIUM',
      strategyTag: `${regime} · 투매일 반등 ${rank}위`,
      financialGrade: null,
      entry: { mode: 'LIMIT_ON_DIP', minPrice, maxPrice, splits: [{ seq: 1, pctOfBudget: 100, price: maxPrice }] },
      budgetKRW,
      stopLoss: { price: stop, pct },
      takeProfit: [],
      panic: { rank, z, closeJ, signalDate, ref },
      rationale: `하락장 투매일 반등 ${rank}위${ratioText} · 손절 −${100 - STOP_RATIO_PCT}% 고정 ${pct}% · 익절 없음 · 보유 ${MAX_HOLD}일째 장후 → 다음 날 시가 청산`,
    },
  }
}

/**
 * 투매 후보 1건을 신호 파일과 대조한다(위반 문구 목록 · 빈 배열 = 통과). 문서는 `checkPanicSignal` 을 지난 것.
 * 손 초안이 키만 달아 빈 익절·고정 손절 예외를 얻는 길을 닫는다(EI 와 같은 결). `ref` 자체의 KIS 대조는 `panicRefViolation`.
 */
export function panicCandidateViolations(c, doc, asOfDate) {
  const out = []
  if (doc.effectiveDate !== asOfDate) out.push(`신호 파일 effectiveDate ${doc.effectiveDate} ≠ 계획 ${asOfDate}`)
  if (doc.triggered !== true) out.push('신호 파일이 투매일이 아니다(triggered:false)')
  const x = doc.picks.find((t) => t.ticker === String(c?.ticker))
  if (!x) out.push(`신호 파일 밖 종목 (${c?.ticker})`)
  if (c?.capitalBucket !== 'satellite') out.push(`capitalBucket 이 satellite 가 아니다 (${c?.capitalBucket})`)
  const e = c?.entry
  if (e?.mode !== 'LIMIT_ON_DIP') out.push(`entry.mode 가 LIMIT_ON_DIP 이 아니다 (${e?.mode})`)
  if (!(Array.isArray(e?.splits) && e.splits.length === 1 && e.splits[0]?.price === e.maxPrice)) out.push('entry.splits 는 1개 · 가격 = maxPrice 여야 한다')
  if (!(Array.isArray(c?.takeProfit) && c.takeProfit.length === 0)) out.push('takeProfit 은 정확히 [] 여야 한다(익절 없음)')
  if (c && 'trailingStop' in c) out.push('trailingStop 이 있으면 안 된다')
  if (c && 'riskReward' in c) out.push('riskReward 가 있으면 안 된다')
  const P = c?.panic
  if (!P || typeof P !== 'object') {
    out.push('panic 블록 없음')
    return out
  }
  if (x) {
    if (P.rank !== x.rank) out.push(`panic.rank ${P.rank} ≠ 신호 ${x.rank}`)
    if (P.z !== x.z) out.push(`panic.z ${P.z} ≠ 신호 ${x.z}`)
    if (P.closeJ !== x.closeJ) out.push(`panic.closeJ ${P.closeJ} ≠ 신호 ${x.closeJ}`)
  }
  if (P.signalDate !== doc.signalDate) out.push(`panic.signalDate ${P.signalDate} ≠ 신호 ${doc.signalDate}`)
  if (!pos(P.ref)) {
    out.push(`panic.ref 가 양수가 아니다 (${P.ref})`)
    return out
  }
  const want = panicLines(P.ref, c.market)
  if (c.stopLoss?.price !== want.stop) out.push(`stopLoss.price ${c.stopLoss?.price} ≠ 재산출 ${want.stop}`)
  if (e?.minPrice !== want.minPrice) out.push(`entry.minPrice ${e?.minPrice} ≠ 재산출 ${want.minPrice}`)
  if (e?.maxPrice !== want.maxPrice) out.push(`entry.maxPrice ${e?.maxPrice} ≠ 재산출 ${want.maxPrice}`)
  return out
}

/** 투매 기준가(`panic.ref`)가 KIS 당일 시가와 정확히 같은지(null = 통과). ⛔ 허용오차·`==`·Number() 세탁 금지(`eiRefViolation` 과 같다). */
export function panicRefViolation(c, q) {
  if (typeof q?.open === 'number' && c?.panic?.ref === q.open) return null
  return `투매 기준가 ≠ 당일 시가 (ref=${c?.panic?.ref} · open=${q?.open})`
}

/** 단기 매매 몫 ∧ 투매 키. ⛔ `isEiPosition`·`isLeaderL1Position` 과 합치지 마라. */
export function isPanicPosition(p) {
  return positionBucket(p) === 'satellite' && p?.strategy_key === PANIC_KEY
}
