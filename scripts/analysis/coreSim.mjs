/**
 * 월간 보유(코어) 시뮬레이션 전용 순수 함수 — 후보 EU ② · Q4 ⓑ (2026-12-09 사용자 판정).
 *
 * 운영 코드(`engine/coreIndex.mjs`·`scripts/core-monthly.mjs`·`build-plan` 의 코어 분기)는 EU ② 에서 삭제됐다.
 * 과거 백테스트(`dn-account-sim`·`ds-account-run`·`dn-h6`·`lowvol-core` 등)를 재현할 수 있게 그 순수 함수만
 * **삭제 직전 그대로** 여기로 옮겼다. ⛔ 운영 경로(`engine/`·`scripts/*.mjs`)에서 import 하지 마라(`G-EU7`).
 * 운영 build-plan 의 `freeSlots`·`computeCapitalPlan`·`allocateCandidates` 는 EU ② 로 단기 1몫이 됐다 —
 * 아래 같은 이름의 함수는 **옛 2몫 계약**이다(시뮬레이터 비트 재현용 · 운영과 다르다).
 * 투자 자문 아님 — 시뮬레이션 결과는 실거래를 보장하지 않는다.
 */

import { CASH_RESERVE_RATIO, MARKET_SLIPPAGE_RATIO } from '../../engine/risk.mjs'
import { krxNum } from '../../engine/krx.mjs'
import { isProductLike, MIN_PRICE } from '../../engine/universe.mjs'
import { positionBucket } from '../../engine/state.mjs'
import { KRX_MIN_ROWS } from '../kis-master.mjs'
import { pushSkip } from '../build-plan.mjs'

export const CORE_STRATEGY_KEY = 'core-monthly-factor'

/**
 * 옛 출하 시딩 상수의 월간 보유 전략 행 — 후보 EU ③ 이 `seed-strategies.mjs::STRATEGIES` 에서 지웠다(삭제 직전 값 그대로 · 동결).
 * 시뮬레이터의 전략 맵에 이 키가 없으면 코어 포지션이 귀속 불명(`strategyHeldCount` +1)으로 세어져 옛 정책 재현이 깨진다 —
 * `withFrozenCore` 로 **없을 때만** 채운다(사용자가 넘긴 맵의 값은 건드리지 않는다).
 */
export const CORE_STRATEGY_FROZEN = Object.freeze({
  strategy_key: CORE_STRATEGY_KEY,
  display_name: '월간 보유 (월간 팩터)',
  max_positions: 0,
  position_size_pct: 0,
  stop_loss_pct: -8.0,
  take_profit_1_pct: 0.01,
  take_profit_2_pct: null,
  trailing_stop_pct: 0.01,
  max_daily_loss_pct: -5.0,
  allow_new_entry: true,
  allowed_regimes: Object.freeze(['UPTREND', 'SIDEWAYS', 'CORRECTION']),
  active: true,
})

/** 전략 맵에 옛 월간 보유 행이 없으면 동결 사본을 더한 새 맵을 돌려준다(있으면 그대로). */
export function withFrozenCore(strategies) {
  if (!strategies || Object.hasOwn(strategies, CORE_STRATEGY_KEY)) return strategies
  return { ...strategies, [CORE_STRATEGY_KEY]: CORE_STRATEGY_FROZEN }
}
export const GAP_DOWN_PCT = 0.05
export const GAP_UP_PCT = 0.05

/** 종목당 비중 상한(코어 예산 대비). `MAX_POSITION_SIZE_PCT`(계좌 대비 20%)와 같은 값이지만 축이 다르다. */
export const CORE_WEIGHT_CAP = 0.2

/** 시총 상위 N 의 N(사용자 판정 Q1 · 2026-11-05). 스냅샷은 언제나 이만큼 싣는다. */
export const CORE_INDEX_TOP_N = 30

/** 옛 `core-monthly.mjs::TOP_N` 별칭. */
export const TOP_N = CORE_INDEX_TOP_N

/** 부동소수 비교 여유 — `cappedWeights` 의 고정 판정과 같은 값(검증이 생성 함수보다 엄격하면 정상 계획이 거부된다). */
export const CORE_WEIGHT_EPS = 1e-12

/**
 * 시총 비례 + 종목당 상한(초과분을 남은 종목에 시총 비례로 반복 재배분).
 * 상한으로 100% 를 못 채우는 종목 수(n × cap < 1)면 **전 종목 상한**이고 나머지는 현금으로 남는다 —
 * 동일비중(1/n)으로 접으면 상한을 넘는다(그 계획은 apply-plan 이 거부해 그날 단기 매매까지 잃는다).
 * ponytail: 백테스트(n = 10·30)는 이 분기에 닿지 않아 결과가 옮기기 전과 같다.
 */
export function cappedWeights(mcaps, cap = CORE_WEIGHT_CAP) {
  const n = mcaps.length
  if (!n) return []
  if (n * cap < 1) return mcaps.map(() => cap)
  const w = new Array(n).fill(0)
  const fixed = new Array(n).fill(false)
  for (let iter = 0; iter < n; iter++) {
    const freeSum = mcaps.reduce((a, m, i) => a + (fixed[i] ? 0 : m), 0)
    const left = 1 - w.reduce((a, x, i) => a + (fixed[i] ? x : 0), 0)
    let changed = false
    for (let i = 0; i < n; i++) if (!fixed[i]) w[i] = (left * mcaps[i]) / freeSum
    for (let i = 0; i < n; i++) if (!fixed[i] && w[i] > cap + CORE_WEIGHT_EPS) { w[i] = cap; fixed[i] = true; changed = true }
    if (!changed) break
  }
  return w
}

/**
 * 스냅샷 `scored`(시총 순위) → 목표 비중 상위 `n`. `n` 은 `settings.core_max_positions` 다(1~TOP_N 정수 ·
 * 손상이면 `null` → 호출자가 재조정하지 않는다). 순위·시총이 깨진 행이 하나라도 있으면 `null` — 일부만으로 비중을
 * 다시 나누면 남은 종목이 부풀어 상한 축이 거짓이 된다.
 * @returns `[{ ticker, name, rank, mktcap, weight }]` 순위 오름차순 | null
 */
export function coreTargetWeights(scored, n) {
  if (!Array.isArray(scored) || !Number.isInteger(n) || n < 1 || n > CORE_INDEX_TOP_N) return null
  const rows = [...scored].sort((a, b) => a?.rank - b?.rank)
  for (const r of rows) {
    if (!/^\d{6}$/.test(String(r?.ticker ?? '')) || !Number.isInteger(r?.rank) || !(Number.isFinite(r?.mktcap) && r.mktcap > 0)) return null
  }
  const top = rows.slice(0, n)
  if (top.length === 0) return null
  const w = cappedWeights(top.map((r) => r.mktcap))
  return top.map((r, i) => ({ ticker: String(r.ticker), name: r.name ?? null, rank: r.rank, mktcap: r.mktcap, weight: w[i] }))
}

/**
 * 종목별 목표 예산 = 코어 상한 × 비중 (`build-plan` 의 옛 `corePerNameBudgetKRW` = 예산 ÷ 상한 을 대체).
 * 비중이 0~상한 밖이거나 예산이 0 이상 유한이 아니면 `null`(편성하지 않는다 · 지어내지 않는다).
 */
export function coreTargetBudgetKRW(coreCapKRW, weight) {
  if (!Number.isFinite(coreCapKRW) || coreCapKRW < 0) return null
  if (!Number.isFinite(weight) || weight < 0 || weight > CORE_WEIGHT_CAP + CORE_WEIGHT_EPS) return null
  return Math.floor(coreCapKRW * weight)
}

/** 목표 수량 = floor(목표 예산 ÷ 기준가). 1주 미만이면 0 — ⛔ 수량을 올려 메우지 않는다. */
export function coreTargetQty(coreCapKRW, weight, refPrice) {
  const b = coreTargetBudgetKRW(coreCapKRW, weight)
  if (b === null || !(Number.isFinite(refPrice) && refPrice > 0)) return null
  return Math.floor(b / refPrice)
}

/**
 * 재조정 계획의 매도 항목 — 목표가 계획 당시 보유보다 작은 것(전량·부분).
 * 계획 파일은 외부 입력이라 형식이 어긋난 항목은 **버린다**(팔지 않는다).
 */
export function coreSellItems(plan) {
  const items = plan?.coreRebalance?.items
  if (!Array.isArray(items)) return []
  return items.filter(
    (it) =>
      /^\d{6}$/.test(String(it?.ticker ?? '')) &&
      Number.isInteger(it.baseQty) &&
      Number.isInteger(it.targetQty) &&
      it.targetQty >= 0 &&
      it.targetQty < it.baseQty,
  )
}

/**
 * 재조정 매도 대금(계획 시가 기준) — apply-plan 현금 순액 규칙과 build-plan 현금 상한(후보 ES R7)의 **공용 원천**(⛔ 사본 금지).
 * 시가를 모르는 항목은 0(대금을 지어내지 않는다 = 필요 현금을 크게 보는 안전 방향).
 */
export function coreSellProceedsKRW(plan) {
  return coreSellItems(plan).reduce((a, it) => a + (Number.isFinite(it.refPrice) && it.refPrice > 0 ? (it.baseQty - it.targetQty) * it.refPrice : 0), 0)
}

export const REGIME_MULTIPLIER = { UPTREND: 1.0, SIDEWAYS: 1.0, CORRECTION: 1.0, DOWNTREND: 1.0 }

/** 모르는 국면은 **가장 좁은 쪽**으로 접는다 — 상한을 넓히는 방향으로 추측하지 않는다. */
export function regimeMultiplierFor(regime) {
  const m = REGIME_MULTIPLIER[regime]
  return Number.isFinite(m) ? m : 0.5
}

/**
 * `settings` 의 코어/새틀라이트 몫 판독 — **순수 함수** (스펙 ② §2.2 · §6.1 · G-7).
 *
 * **fail-closed 의 방향은 "미설정 모드" 다.** 값이 없거나 이상하면 두 몫을 0 으로 두고
 * `unsetFallback` 을 세운다 — 계획 편성은 전 자금을 새틀라이트로 돌린다(§6.1). 이것이
 * 안전한 이유는 코어 예산이 0 이면 ③(월간 트랙)이 신규 코어를 **한 건도 열 수 없기** 때문이다.
 * 반대로 이상값을 그대로 믿으면(예: 합계 140) 계획이 기준자산을 넘는 예산을 편성한다.
 *
 * DB 는 `settings_pct_sum` CHECK 로 같은 조건을 막지만, 로컬 SSOT 는 `state/settings.json`
 * 파일이라 사용자가 손으로 편집할 수 있다 — 그래서 코드 쪽에도 같은 가드를 둔다.
 *
 * @param {object|null} settings loadSettings() 반환값
 * @returns {{corePct: number, satellitePct: number, unsetFallback: boolean, warning: string|null}}
 */
export function capitalPcts(settings) {
  const unset = (warning) => ({ corePct: 0, satellitePct: 0, unsetFallback: true, warning })
  if (!settings || typeof settings !== 'object') return unset(null)

  const core = settings.core_pct
  const sat = settings.satellite_pct
  // 둘 다 없는 것은 이상이 아니라 마이그레이션 직후의 정상 상태다 — 경고를 내지 않는다.
  if (core === undefined && sat === undefined) return unset(null)

  const ok = (v) => Number.isInteger(v) && v >= 0 && v <= 100
  if (!ok(core) || !ok(sat)) {
    return unset(`settings.core_pct/satellite_pct 가 0~100 정수가 아니다 (core=${core}, satellite=${sat}) — 미설정 모드로 대체`)
  }
  if (core + sat > 100) {
    return unset(`settings.core_pct + satellite_pct = ${core + sat} > 100 — 미설정 모드로 대체`)
  }
  if (core + sat === 0) return unset(null)
  return { corePct: core, satellitePct: sat, unsetFallback: false, warning: null }
}

/**
 * KRX 유가증권 일별매매(`sto/stk_bydd_trd`) 행 → 시총 상위 `n` 스냅샷 행. **부분 결과를 만들지 않는다.**
 *
 * 필터는 1단계 풀과 같은 규칙 1벌(`engine/universe.mjs::isProductLike`·`MIN_PRICE` · 6자리 숫자 코드) +
 * 거래량 > 0 + 시총 > 0. 값은 KRX 그대로(`krxNum` · ⛔ `|| 0` 세탁 금지 — 결측 행은 빠진다).
 * 동률은 티커 오름차순(같은 입력 = 같은 순위).
 *
 * @returns `{ ok: true, scored, universeSize }` | `{ ok: false, reason, detail }`
 *   reason ∈ `NOT_PUBLISHED`(0행) · `PARTIAL`(행 수 하한 미달) · `BAD_RESPONSE`(기준일 불일치·중복 티커) · `TOO_FEW`(적격 < n)
 */
export function selectMcapTop(rows, basDd, n = TOP_N) {
  if (!Array.isArray(rows) || rows.length === 0) return { ok: false, reason: 'NOT_PUBLISHED', detail: `기준일 ${basDd} 자료 0행` }
  if (rows.length < KRX_MIN_ROWS) return { ok: false, reason: 'PARTIAL', detail: `응답 ${rows.length}행 < 하한 ${KRX_MIN_ROWS}행` }
  if (rows.some((r) => r?.BAS_DD !== basDd)) return { ok: false, reason: 'BAD_RESPONSE', detail: '응답 행 기준일 불일치' }
  const seen = new Set()
  const eligible = []
  for (const r of rows) {
    const ticker = typeof r?.ISU_CD === 'string' ? r.ISU_CD : ''
    if (seen.has(ticker)) return { ok: false, reason: 'BAD_RESPONSE', detail: `중복 종목코드 ${ticker}` }
    seen.add(ticker)
    const name = typeof r.ISU_NM === 'string' ? r.ISU_NM : ''
    const close = krxNum(r.TDD_CLSPRC)
    const volume = krxNum(r.ACC_TRDVOL)
    const mktcap = krxNum(r.MKTCAP)
    if (!/^\d{6}$/.test(ticker) || isProductLike(name)) continue
    if (!(close >= MIN_PRICE) || !(volume > 0) || !(mktcap > 0)) continue
    eligible.push({ ticker, name, close, mktcap })
  }
  if (eligible.length < n) return { ok: false, reason: 'TOO_FEW', detail: `적격 ${eligible.length}종목 < ${n}` }
  eligible.sort((a, b) => b.mktcap - a.mktcap || (a.ticker < b.ticker ? -1 : 1))
  const top = eligible.slice(0, n)
  const w = cappedWeights(top.map((r) => r.mktcap))
  return {
    ok: true,
    universeSize: eligible.length,
    // `factorRank`·`factorScore` 는 v1 소비자(데몬 포지션 `factorRank` · apply-plan 형식 검사) 호환 별칭이다 —
    // 순위 = 시총 순위 · 점수 = 비중(0~0.2). 판정의 원천은 `rank`·`mktcap`(비중은 build-plan·apply-plan 이 같은 함수로 다시 낸다).
    scored: top.map((r, i) => ({ ticker: r.ticker, name: r.name, rank: i + 1, mktcap: r.mktcap, weight: w[i], close: r.close, factorRank: i + 1, factorScore: w[i] })),
  }
}

/**
 * 월간 보유 **재조정 매수** 후보 1건 (DN-3 C-2 · ③ §4.2·§4.4·§4.5). 신규(`baseQty` 0)·추가(`baseQty` > 0) 둘 다.
 * `planCandidate` 와 달리 국면 익절폭을 쓰지 않는다 — 코어의 청산은 월간 재조정이 낸다(§4.5).
 *
 * - 진입 창: **전일 종가 ±5%**(`GAP_DOWN_PCT`·`GAP_UP_PCT` · §4.4) — 당일 시가가 창 밖이면 그 종목 매수를 건너뛴다(`CORE_GAP`).
 *   데몬도 같은 창을 체결 직전 시세로 다시 본다(`evaluateEntry`).
 * - 수량: **목표 − 계획 당시 보유**(정수 · 당일 시가 기준으로 build-plan 이 낸 값). 예산은 그 수량 × 시가(표시·현금 검증용) —
 *   데몬은 예산이 아니라 `rebalance` 수량으로 산다(⛔ 수량을 예산으로 다시 나누지 않는다 · 1주 미만 보정 없음).
 * - 손절: **없음**(`stopLoss: null` · DN-3 C-3 · 운영규칙 2 의 월간 보유 예외). 청산은 월간 재조정·일일 손실 한도 둘뿐이다.
 *   ⛔ 손절선을 지어내지 마라 — `apply-plan` 이 코어 후보의 손절선 객체를 거부한다.
 *
 * @returns `{ ok: true, candidate }` 또는 `{ ok: false, code?, reason }`
 */
export function planCoreCandidate({ ticker, name, market, ref, refPrice, baseQty, targetQty, weight, rank, floorTick, ceilTick }) {
  if (!Number.isFinite(ref) || ref <= 0) return { ok: false, reason: `전일 종가 이상 (${ref})` }
  if (!Number.isFinite(refPrice) || refPrice <= 0) return { ok: false, reason: `당일 시가 이상 (${refPrice})` }
  if (!Number.isInteger(baseQty) || baseQty < 0 || !Number.isInteger(targetQty) || targetQty <= baseQty) {
    return { ok: false, reason: `재조정 수량 이상 (보유 ${baseQty} → 목표 ${targetQty})` }
  }
  const minPrice = floorTick(ref * (1 - GAP_DOWN_PCT), market)
  const maxPrice = ceilTick(ref * (1 + GAP_UP_PCT), market)
  if (![minPrice, maxPrice].every(Number.isFinite)) {
    return { ok: false, reason: '가격 계산이 유한하지 않음' }
  }
  if (!(minPrice > 0 && minPrice < maxPrice)) {
    return { ok: false, reason: `가격 창 역전 (하한 ${minPrice} / 상한 ${maxPrice})` }
  }
  if (refPrice < minPrice || refPrice > maxPrice) {
    return { ok: false, code: 'CORE_GAP', reason: `당일 시가 ${refPrice}원이 진입 창(${minPrice}~${maxPrice}원 · 전일 종가 ±5%) 밖` }
  }
  const qty = targetQty - baseQty
  const pct = (weight * 100).toFixed(2)
  return {
    ok: true,
    candidate: {
      ticker,
      name,
      market,
      capitalBucket: 'core',
      strategyKey: CORE_STRATEGY_KEY,
      // v1 형식 호환 별칭(apply-plan 형식 검사 · 데몬 포지션 `factorRank`) — 순위 = 시총 순위 · 점수 = 비중.
      factorScore: weight,
      factorRank: rank,
      weight,
      conviction: 'MEDIUM',
      strategyTag: `월간 보유 · 시총 ${rank}위 · 비중 ${pct}%${baseQty > 0 ? ' · 추가 매수' : ''}`,
      financialGrade: null,
      entry: {
        mode: 'MARKET_OPEN',
        minPrice,
        maxPrice,
        splits: [{ seq: 1, pctOfBudget: 100, price: refPrice }],
      },
      budgetKRW: qty * refPrice,
      rebalance: { baseQty, targetQty },
      // DN-3 C-3 — 손절선 없음(`null` 이 그 사실의 표기 · `undefined` 는 "채우지 않음" 이라 apply-plan 이 거부한다).
      stopLoss: null,
      // §4.5 — 익절선 없음. 청산은 월간 재조정이 낸다. 빈 배열이 그 사실의 표기다.
      takeProfit: [],
      rationale:
        `월간 보유 · KOSPI 시총 ${rank}위 · 목표 비중 ${pct}% · ${baseQty > 0 ? `보유 ${baseQty}주 → ` : ''}목표 ${targetQty}주 · ` +
        '손절 없음 · 청산은 월간 재조정',
    },
  }
}

/**
 * 빈 슬롯 — 몫별로 따로 센다 (BY R3 · R3b · 순수 함수).
 *
 * 국면 동시보유 상한은 **단기 매매 보유만** 센다(월간 보유 제외) · 월간 보유는 `coreMaxPositions` 로 센다.
 * 상한의 원천은 `settings.<regime>_max_positions` 를 실은 `capitalPlan` 스냅샷이다(R3b) —
 * ⛔ `regime.json params.maxPositions`(옛 상수 5/3/2) 로 되돌리지 마라 · ⛔ 손상값을 상수로 대체하지 마라.
 * 손상(비정수·범위 밖)은 **그 몫 0 슬롯**(신규 0 · 시세 조회 0 · 안전 방향)이고, 유한한 손상은
 * apply-plan 이 계획 전체를 거부한다. 음수(보유 > 상한)는 0 이다 — 설정값이 아니라 남은 자리 수다.
 */
export function freeSlots({ regimeMaxPositions, coreMaxPositions, holdings }) {
  const list = Array.isArray(holdings) ? holdings : []
  const coreHeld = list.filter((p) => positionBucket(p) === 'core').length
  const satHeld = list.length - coreHeld
  const regimeOk = Number.isInteger(regimeMaxPositions) && regimeMaxPositions >= 0 && regimeMaxPositions <= 100
  const coreOk = Number.isInteger(coreMaxPositions) && coreMaxPositions >= 1 && coreMaxPositions <= TOP_N
  return {
    satSlots: Math.max(0, (regimeOk ? regimeMaxPositions : 0) - satHeld),
    coreSlots: coreOk ? Math.max(0, coreMaxPositions - coreHeld) : 0,
    satHeld,
    coreHeld,
  }
}

/**
 * 계획의 `capitalPlan` 블록 — 순수 함수 (§2.2 · §4.3 · §7-A 가 이 산식을 그대로 검증한다).
 *
 * 부등식 체인(불변식 4)의 앞 고리를 여기서 만든다:
 *   `coreExposureCap + regimeSatelliteCap ≤ coreBudget + satelliteBudget ≤ baseEquity`.
 * 마지막 고리(계획 총 예산 ≤ 기준자산)는 `allocateCandidates` 와 apply-plan 이 잠근다.
 */
export function computeCapitalPlan({
  baseEquityKRW,
  corePct,
  satellitePct,
  unsetFallback,
  regimeMultiplier,
  regimeMaxPositions,
  // BY R3 — 월간 보유 상한(`settings.core_max_positions` 원값). 세탁하지 않는다(regimeMaxPositions 와 같은 규약).
  coreMaxPositions,
  // ④ §6.2 — 국면 노출 상한(%). **부재는 100 이다** = 상한 없음 = ④ 이전 동작. 마이그레이션이
  // 매매 정책을 바꾸지 않게 하는 자리이고(② §6.1 과 같은 방향), 손상값은 여기서 고치지 않는다.
  regimeExposurePct = 100,
  coreReservedByHoldings = 0,
  coreCycleSkipped = false,
}) {
  if (!Number.isFinite(baseEquityKRW) || baseEquityKRW <= 0) {
    throw new Error(`기준자산이 양수가 아니다 (baseEquityKRW=${baseEquityKRW}) — capitalPlan 을 만들 수 없다`)
  }
  if (!Number.isFinite(regimeMultiplier) || regimeMultiplier < 0 || regimeMultiplier > 1) {
    throw new Error(`국면 배율이 0~1 범위 밖이다 (regimeMultiplier=${regimeMultiplier})`)
  }

  // 미설정(§6.1): 전 자금을 새틀라이트로 돌린다 = 현행 동작. 마이그레이션이 자동으로 매매
  // 정책을 바꾸지 않게 하는 자리다. 이 분기의 대체값은 §7-A 가 등호로 다시 검증한다.
  const coreBudgetKRW = unsetFallback ? 0 : Math.floor((baseEquityKRW * corePct) / 100)
  const satelliteBudgetKRW = unsetFallback ? baseEquityKRW : Math.floor((baseEquityKRW * satellitePct) / 100)
  const coreExposureCapKRW = unsetFallback ? 0 : Math.floor(coreBudgetKRW * regimeMultiplier)
  // ④ §6.2 — 국면 노출 상한. 전략 수에 비례해 새틀라이트 노출이 늘어나는 것을 막는다.
  // 미설정 모드(`satelliteBudgetKRW === baseEquityKRW`)도 같은 식이 `min(base, cap)` 으로
  // 자연히 떨어져 분기가 필요 없다 — apply-plan 의 등호 검사도 같은 산식으로 함께 고쳤다(§8.3).
  const regimeExposureCapKRW = Math.floor((baseEquityKRW * regimeExposurePct) / 100)
  const regimeSatelliteCapKRW = Math.min(satelliteBudgetKRW, regimeExposureCapKRW)

  const reserved = coreCycleSkipped ? null : coreReservedByHoldings
  if (!coreCycleSkipped && (!Number.isFinite(reserved) || reserved < 0)) {
    throw new Error(`코어 예약액이 0 이상 유한값이 아니다 (coreReservedByHoldings=${reserved})`)
  }
  const coreNewEntryCapKRW = coreCycleSkipped ? 0 : Math.max(0, coreExposureCapKRW - reserved)

  return {
    baseEquityKRW,
    corePct: unsetFallback ? 0 : corePct,
    satellitePct: unsetFallback ? 0 : satellitePct,
    coreBudgetKRW,
    satelliteBudgetKRW,
    regimeMultiplier,
    coreExposureCapKRW,
    regimeSatelliteCapKRW,
    // 원천은 `settings.<regime>_max_positions` 다(④ §6.3 에서 국면 상수 → 사용자 편집값으로
    // 교체됐다). 계획 파일에는 편성 시점의 근거를 **스냅샷**해 둔다 — 데몬은 매 tick 원천을
    // 다시 본다(§4.3 규약). **비수치는 0 으로 접는다** — 0 은 "진입 없음" 이라 안전 방향이고,
    // 유한한 손상값(150)은 그대로 실려 apply-plan 의 `intIn(0,100)` 이 계획을 거부한다.
    regimeMaxPositions: Number.isFinite(regimeMaxPositions) ? regimeMaxPositions : 0,
    // BY R3 — 같은 규약: 비수치는 0(apply-plan 이 `intIn(1, TOP_N)` 으로 거부) · 유한한 손상은 그대로.
    coreMaxPositions: Number.isFinite(coreMaxPositions) ? coreMaxPositions : 0,
    // ④ §6.2 — 편성 시점 **스냅샷**. apply-plan 은 이 값으로 산술 정합만 재계산하고 라이브
    // `settings` 를 다시 읽지 않는다(세 원천 확산 회피). 손상값도 그대로 실어 보낸다 —
    // 여기서 숫자로 세탁하면 `intIn(0,100)` 이 잡을 기회가 사라진다(§4.2 연쇄).
    regimeExposurePct,
    unsetFallback: !!unsetFallback,
    coreReservedByHoldings: reserved,
    coreNewEntryCapKRW,
    coreCycleSkipped: !!coreCycleSkipped,
  }
}

/**
 * 후보별 예산 배정 — 순수 함수 (§3.5 절차 3·4 · §5-A).
 *
 * **입력 순서가 곧 우선순위다** (재정렬하지 않는다). 남은 예산이 후보의 요구액보다 적으면
 * 그 후보를 **통째로 제외한다** — 비례 축소하지 않는다. 축소는 손절폭(%)은 그대로 두고 원금만
 * 줄여 R:R 과 실제 손실 금액을 왜곡하고, apply-plan 이 이미 검증한 R:R 을 무의미하게 만든다.
 *
 * 코어 후보의 상한은 `coreExposureCapKRW` 가 아니라 `coreNewEntryCapKRW` 다 — 이미 보유 중인
 * 코어가 먹은 몫을 빼고 남은 자리만 신규 편성에 쓴다(§11-B). 사이클 skip 이면 이 값이 0 이라
 * 코어 후보가 자동으로 전부 제외된다(§11-B-1-fc).
 */
export function allocateCandidates(
  candidates,
  { coreNewEntryCapKRW, regimeSatelliteCapKRW, regimeMaxPositions, coreMaxPositions, orderableCashKRW, coreSellKRW = 0 },
) {
  let coreLeft = Number.isFinite(coreNewEntryCapKRW) ? coreNewEntryCapKRW : 0
  let satLeft = Number.isFinite(regimeSatelliteCapKRW) ? regimeSatelliteCapKRW : 0
  // 후보 ES R7 — 주문가능현금 상한(apply-plan 현금 검증과 같은 식: 예비율 차감 · 시장가 진입 슬리피지 여유). 넘는 후보는
  //   통째로 제외한다(축소하지 않는다) — 없으면 합계가 현금을 넘는 날 apply-plan 이 계획 **전체**를 거부한다(PLAN_CAPITAL·CASH_SHORT).
  //   재조정 매수(`rebalance`)는 apply-plan 순액 규칙 그대로 *max(0, Σ재조정 − 매도 대금)* 을 **먼저** 예약하고(입력 순서 무관)
  //   제외하지 않는다(재조정은 축소·부분 집행하지 않는다 · 그 순액만으로 현금을 넘는 날은 단기·L1 이 전부 빠지고 거부는 재조정 축의 기존 경로다).
  //   매도 대금 원천 = 이 파일의 `coreSellProceedsKRW`. 미지정(undefined) = 상한 없음(옛 호출) · 비수치 = 0(fail-closed).
  const slipOf = (c) => (c?.entry?.mode === 'MARKET_OPEN' ? 1 + MARKET_SLIPPAGE_RATIO : 1)
  const rbNetKRW = Math.max(0, (candidates ?? []).filter((c) => c?.rebalance !== undefined).reduce((s, c) => s + (Number.isFinite(c.budgetKRW) ? c.budgetKRW : 0) * slipOf(c), 0) - (Number.isFinite(coreSellKRW) ? coreSellKRW : 0))
  let cashLeft = orderableCashKRW === undefined ? Infinity : Number.isFinite(orderableCashKRW) ? orderableCashKRW * (1 - CASH_RESERVE_RATIO) - rbNetKRW : 0
  // BY R3 — 채택 수도 몫별이다. 빈 슬롯이 이미 잘라 주지만 방어선으로 남긴다(R3b-3 · LLM 경로·순서 변경 대비).
  // 비수치는 0 = 그 몫 전부 제외(fail-closed).
  const maxN = Number.isFinite(regimeMaxPositions) ? regimeMaxPositions : 0
  const coreMaxN = Number.isFinite(coreMaxPositions) ? coreMaxPositions : 0
  let satN = 0
  let coreN = 0
  const accepted = []
  const skipped = []
  const reasons = {}
  for (const c of candidates ?? []) {
    const ticker = String(c?.ticker ?? '')
    const isCore = positionBucket(c) === 'core'
    if (!isCore && satN >= maxN) {
      pushSkip(skipped, reasons, 'REGIME_MAX_POSITIONS', `${ticker} 국면 포지션 상한 ${maxN}건 초과 (우선순위 하위)`)
      continue
    }
    if (isCore && coreN >= coreMaxN) {
      pushSkip(skipped, reasons, 'CORE_MAX_POSITIONS', `${ticker} 월간 보유 상한 ${coreMaxN}건 초과 (우선순위 하위)`)
      continue
    }
    const need = Number(c?.budgetKRW)
    if (!Number.isFinite(need) || need <= 0) {
      pushSkip(skipped, reasons, 'BUDGET_INVALID', `${ticker} 예산 이상 (${c?.budgetKRW})`)
      continue
    }
    const left = isCore ? coreLeft : satLeft
    if (need > left) {
      pushSkip(skipped, reasons, 'BUDGET_SHORT',
        `${ticker} ${isCore ? '코어' : '새틀라이트'} 예산 잔액 ${left.toLocaleString('ko-KR')}원 < ` +
          `요구 ${need.toLocaleString('ko-KR')}원 — 후보 제외(축소하지 않는다)`,
      )
      continue
    }
    const cashNeed = c?.rebalance !== undefined ? 0 : need * slipOf(c) // 재조정 순액은 위에서 예약했다
    if (cashNeed > 0 && cashNeed > cashLeft) {
      pushSkip(skipped, reasons, 'BUDGET_SHORT',
        `${ticker} 주문가능현금 잔액 ${Math.floor(cashLeft).toLocaleString('ko-KR')}원 < ` +
          `요구 ${Math.ceil(cashNeed).toLocaleString('ko-KR')}원 — 후보 제외(축소하지 않는다 · 계획 전체 거부 방지)`,
      )
      continue
    }
    cashLeft -= cashNeed
    if (isCore) {
      coreLeft -= need
      coreN++
    } else {
      satLeft -= need
      satN++
    }
    accepted.push(c)
  }
  return { accepted, skipped, reasons }
}
