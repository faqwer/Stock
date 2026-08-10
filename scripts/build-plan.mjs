#!/usr/bin/env node
/**
 * 룰 기반 당일 매매계획 **초안** 생성 (docs/WORK-2026-08-06-rule-based-premarket.md §2.1)
 *
 * `trade-strategist`(Opus) 에이전트가 하던 ④단계를 결정론적 산술로 대체한다. 하는 일은
 * 전부 사칙연산과 부등호 검사이고, 새로 발명하는 숫자가 없다 — 손절·익절폭·비중은
 * `state/regime.json`의 `params`(ARCHITECTURE §4.1 표)를 **그대로** 쓴다.
 *
 * 사용:
 *   node --env-file=.env scripts/build-plan.mjs --candidates <screen-candidates 출력.json> [--dry-run]
 *
 * 출력: `state/plan-draft-YYYY-MM-DD.json`
 *
 * ⚠️ **`state/plan-YYYY-MM-DD.json`에 직접 쓰지 않는다.** 검증 게이트(`apply-plan.mjs`)를
 *    우회하는 경로를 만들지 않기 위해서다. 초안을 낸 뒤 반드시:
 *      node --env-file=.env scripts/apply-plan.mjs state/plan-draft-YYYY-MM-DD.json
 *
 * 설계 불변식:
 *  - `params`를 조정하지 않는다. LLM에게 허용했던 "지표가 강하면 조정 가능"은 룰에서 뺀다 —
 *    조정 규칙을 새로 발명하는 것이기 때문이다.
 *  - 계산이 `NaN`/`Infinity`이거나 `stopLoss < ref < tp1 < tp2`가 깨지면 그 후보를 **버린다**.
 *    `JSON.stringify`가 NaN을 `null`로 저장해 감시 불가 포지션을 만드는 경로를 원천 차단한다.
 *  - 시세 조회 실패는 추측으로 메우지 않고 해당 종목을 제외한다(운영규칙 1).
 */

import { pathToFileURL } from 'node:url'

import { kstParts } from '../engine/calendar.mjs'
import { getOrderableCash } from '../engine/kis/balance.mjs'
import { getPrice } from '../engine/kis/quote.mjs'
import { priceIsSane } from '../engine/risk.mjs'
import { positionsPath, readJSON, statePath, writeJSON } from '../engine/state.mjs'
import { getFundamentals } from './financial-snapshot.mjs'

// ---------------------------------------------------------------------------
// 배제 게이트 (WORK-2026-08-06 §2.3) — 좋은 종목을 고르는 게 아니라 위험을 뺀다
// ---------------------------------------------------------------------------
/** 시가총액 하한. 이 아래는 호가가 얇아 손절 지정가가 체결되지 않는다. */
export const MIN_MARKET_CAP_KRW = 100_000_000_000 // 1,000억

const MARKET_WARN_LABEL = { '01': '투자주의', '02': '투자경고', '03': '투자위험' }

/** `quote.getPrice().status`의 Y/N 플래그 — 하나라도 'Y'면 배제한다. */
const STATUS_FLAGS = [
  ['managedIssue', '관리종목'],
  ['tempStop', '거래정지'],
  ['liquidation', '정리매매'],
  ['cautionIssue', '투자유의'],
  ['shortOverheat', '단기과열'],
]

/**
 * 종목 상태·규모 게이트. 통과면 `null`, 아니면 제외 사유 문자열.
 *
 * **fail-closed다.** 필드가 없거나(`null`) 값이 예상 밖이면 통과시키지 않는다 —
 * 없는 필드를 `undefined` 비교로 "이상 없음"으로 흘려보내는 것이 최악이기 때문이다(§9 `guess:`).
 *
 * `iscdStatCode`는 **쓰지 않는다.** 정상 종목의 값이 `'55'`/`'57'`이고 `'00'`이 아니라
 * (2026-08-06 실측), 이 코드로 판정하면 전 종목이 배제되거나 조건이 발명된다.
 */
export function screenStatus(status) {
  if (!status || typeof status !== 'object') return '상태 플래그 없음'
  for (const [key, label] of STATUS_FLAGS) {
    const v = status[key]
    if (v !== 'Y' && v !== 'N') return `${label} 플래그 없음 (${key}=${v})`
    if (v === 'Y') return label
  }
  const warn = status.marketWarnCode
  if (warn == null) return '시장경고 코드 없음'
  if (warn !== '00') return `시장경고 — ${MARKET_WARN_LABEL[warn] ?? warn}`
  const cap = status.marketCapKRW
  if (!Number.isFinite(cap) || cap <= 0) return `시가총액 조회 불가 (${cap})`
  if (cap < MIN_MARKET_CAP_KRW) {
    return `시가총액 ${Math.round(cap / 100_000_000).toLocaleString('ko-KR')}억 < 1,000억`
  }
  return null
}

/**
 * 호가단위 판정에 쓸 시장. **후보 파일의 `market` 라벨을 믿지 않는다** — 전환기에는
 * `stock-screener`(LLM)가 만든 계획도 같은 필드를 채우고, 오라벨은 호가 비적합가 →
 * **KIS 주문 거부**를 만든다(세션 1이 고친 것과 같은 경로).
 *
 * 2026-08-06 실측한 `rprs_mrkt_kor_name`: KOSPI 종목 `'KOSPI200'`·`'KOSPI'`,
 * KOSDAQ 종목 `'KOSDAQ'`·`'KSQ150'`.
 *
 * **모르는 값은 KOSPI로 접는다** — KOSPI 호가(500·1,000)는 100의 배수라 KOSDAQ에서도
 * 유효한 가격이 나오지만, 역방향(KOSDAQ 100원 호가를 고가 KOSPI 종목에)은 거부된다.
 */
export function resolveMarket(marketName) {
  return /^(KOSDAQ|KSQ)/i.test(String(marketName ?? '')) ? 'KOSDAQ' : 'KOSPI'
}

/** `stac_yymm`(YYYYMM)이 속한 회계연도. 결산월이 12면 역년과 같다. */
function fiscalYearOf(period, fyEndMonth) {
  const s = String(period ?? '')
  if (!/^\d{6}$/.test(s)) return null
  const y = Number(s.slice(0, 4))
  const m = Number(s.slice(4, 6))
  if (!(m >= 1 && m <= 12)) return null
  return m <= fyEndMonth ? y : y + 1
}

/**
 * KIS 손익계산서의 **누적(YTD)** 영업이익을 분기값으로 되돌린다. 최신이 앞.
 *
 * ⚠️ 이 복원 없이 누적값을 그대로 "2기 연속 적자"로 재면 **양방향으로 틀린다.**
 *  - 통과 오류(돈이 걸린다): 067290 실측 — `202409=128 → 202412=100`이라 **Q4가 −28 적자**인데
 *    누적은 둘 다 양수다. 게이트가 잡아야 할 회사를 놓친다.
 *  - 배제 오류: 한 분기 손실이 그 회계연도 남은 모든 누적값을 음수로 오염시켜, 직전 분기가
 *    흑자인 회사를 최대 4기 동안 배제한다.
 *
 * 회계연도가 바뀌는 자리에서는 누적 = 그 분기다. 판단할 근거(다음 기간·결산월)가 없으면
 * **추측하지 않고 `null`을 낸다** — 호출자가 fail-closed로 배제한다.
 */
export function quarterlyOperatingIncome(periods, cumulative, fyEndMonth, count = 2) {
  if (!Array.isArray(periods) || !Array.isArray(cumulative)) return null
  if (!Number.isInteger(fyEndMonth) || fyEndMonth < 1 || fyEndMonth > 12) return null

  const out = []
  for (let i = 0; i < count; i++) {
    const v = cumulative[i]
    const fy = fiscalYearOf(periods[i], fyEndMonth)
    if (!Number.isFinite(v) || fy === null) return null
    // 다음 기간이 없으면 이것이 회계연도 첫 기간인지 알 수 없다
    if (i + 1 >= periods.length) return null
    const fyPrev = fiscalYearOf(periods[i + 1], fyEndMonth)
    if (fyPrev === null) return null
    if (fyPrev !== fy) {
      out.push(v) // 회계연도 첫 기간 — 누적이 곧 분기
      continue
    }
    const prev = cumulative[i + 1]
    if (!Number.isFinite(prev)) return null
    out.push(v - prev)
  }
  return out
}

/**
 * 재무 D 게이트. 통과면 `null`, 아니면 제외 사유.
 *
 * **A/B/C 등급은 판정하지 않는다**(업종 보정 없는 등급은 오판을 만든다 — §2.3-D).
 * 매매 가부만 가르고 `financialGrade`는 `null`로 남긴다.
 *
 * D 조건 셋은 전부 기존 에이전트 정의에 숫자로 적혀 있던 것이다:
 *   부채비율 ≥ 300% · 자본잠식(자본총계 ≤ 0) · 영업이익 2개 기간 연속 적자.
 *
 * 필수 지표가 없으면 **제외**한다 — "재무를 모르는 종목은 거래하지 않는다".
 */
export function financialVerdict(f) {
  if (!f || typeof f !== 'object') return '재무 수집 실패'
  if (f.incomplete) return `재무 필수 지표 누락 (${f.incomplete})`

  const debt = f.stability?.debtRatioPct
  if (!Number.isFinite(debt)) return '부채비율 없음'
  if (debt >= 300) return `부채비율 ${debt}% ≥ 300%`

  const equity = f.stability?.totalEquity
  if (!Number.isFinite(equity)) return '자본총계 없음'
  if (equity <= 0) return `자본잠식 (자본총계 ${equity})`

  // 누적(YTD)을 분기로 되돌린 뒤 본다 — 누적값을 그대로 재면 양방향으로 틀린다.
  const q = quarterlyOperatingIncome(f.history?.period, f.history?.operatingIncome, f.fiscalYearEndMonth)
  if (!q) return '영업이익 분기 복원 불가'
  if (q[0] < 0 && q[1] < 0) return `영업이익 2분기 연속 적자 (${q[0]}, ${q[1]})`

  return null
}

// ---------------------------------------------------------------------------
// 호가단위 (국내)
// ---------------------------------------------------------------------------
/**
 * 소비처가 이 파일 하나뿐이라 `engine/`으로 올리지 않는다. 경계값은 `test-gate`가 잠근다.
 *
 * 2023-01 KRX 개편 기준. 5만원 미만은 두 시장이 같고, **그 위가 갈린다**:
 *   공통      2천원 미만 1원 / 5천원 미만 5원 / 2만원 미만 10원 / 5만원 미만 50원
 *   KOSDAQ    5만원 이상 100원 (고정)
 *   KOSPI     20만원 미만 100원 / 50만원 미만 500원 / 50만원 이상 1,000원
 *
 * **호가에 맞지 않는 가격은 KIS가 주문을 거부한다.** 익절·손절이 지정가 매도라
 * (`risk.evaluateHolding` → `executor`가 `ORD_UNPR`로 그대로 전송) 비적합가를 쓰면
 * 익절 주문이 아예 나가지 않고 매도 실패 스트릭만 쌓인다.
 *
 * `market`을 모르면 **KOSPI 규칙**으로 접는다 — 500·1,000은 100의 배수라 KOSDAQ에서도
 * 유효한 가격이 나오지만, 그 반대(KOSDAQ 규칙을 KOSPI 고가주에 적용)는 거부된다.
 */
export function tickSize(price, market = 'KOSPI') {
  if (price < 2000) return 1
  if (price < 5000) return 5
  if (price < 20000) return 10
  if (price < 50000) return 50
  if (market === 'KOSDAQ') return 100
  if (price < 200000) return 100
  if (price < 500000) return 500
  return 1000
}

// 부동소수 오차 흡수용. 5000 × 1.06 이 5300.000000000001로 나오는 것을 5310으로 올리지 않는다.
const TICK_EPS = 1e-6

/** 손절선은 **내림**. 반대로 하면 체결이 안 된다. */
export function floorToTick(price, market) {
  const t = tickSize(price, market)
  return Math.floor(price / t + TICK_EPS) * t
}

/** 익절선은 **올림**. */
export function ceilToTick(price, market) {
  const t = tickSize(price, market)
  return Math.ceil(price / t - TICK_EPS) * t
}

// ---------------------------------------------------------------------------
// 후보 1건 → 계획 candidate (순수 함수)
// ---------------------------------------------------------------------------
const MIN_RISK_REWARD = 1.5

const pct = (v) => (v > 0 ? `+${v}` : String(v))

/**
 * 기준가와 국면 파라미터로 계획 1건을 만든다. 네트워크·파일 접근 없음 — `test-gate`가
 * 경계값을 잠글 수 있도록 순수 함수로 둔다.
 *
 * @returns {{ok: true, candidate: object} | {ok: false, reason: string}}
 */
export function planCandidate({ ticker, name, market, ref, metrics = {}, params, baseEquityKRW, regime }) {
  if (!Number.isFinite(ref) || ref <= 0) return { ok: false, reason: `기준가 이상 (${ref})` }
  if (!Number.isFinite(baseEquityKRW) || baseEquityKRW <= 0) {
    return { ok: false, reason: `기준자산 이상 (${baseEquityKRW})` }
  }
  const { stopLossPct, takeProfit1Pct, takeProfit2Pct, positionSizePct, trailingStopPct } = params ?? {}
  // trailingStopPct도 필수다. 없을 때 값을 지어내면 "params를 조정하지 않는다"는 불변식이
  // 깨지고, 오염된 regime.json이 조용히 통과한다.
  for (const [k, v] of Object.entries({
    stopLossPct,
    takeProfit1Pct,
    takeProfit2Pct,
    positionSizePct,
    trailingStopPct,
  })) {
    if (!Number.isFinite(v)) return { ok: false, reason: `params.${k} 없음/비수치` }
  }
  // trailingStopPct만 부호 검사가 따로 필요하다. 나머지는 아래 부등호·예산 검사가 부호 오류를
  // 잡아내지만(음수 익절폭이면 `ref < tp1`이 깨진다), trailPct는 계획에 그대로 실려
  // apply-plan이 계획 **전체**를 거부한다 — 후보 단위로 버리는 편이 일관되고 덜 아프다.
  if (!(trailingStopPct > 0)) return { ok: false, reason: `params.trailingStopPct 양수여야 함 (${trailingStopPct})` }

  const stopPrice = floorToTick(ref * (1 + stopLossPct / 100), market)
  const tp1 = ceilToTick(ref * (1 + takeProfit1Pct / 100), market)
  const tp2 = ceilToTick(ref * (1 + takeProfit2Pct / 100), market)
  // 갭하락 하한: 손절폭의 **절반**이 남아 있어야 진입한다. 개장가가 기준가 대비 손절폭보다
  // 깊게 빠지면 손절선이 이미 진입가 위라 진입 즉시 손절이 나간다(§2.1.1).
  const minPrice = floorToTick(ref * (1 + stopLossPct / 200), market)
  const maxPrice = ceilToTick(ref * 1.01, market)

  if (![stopPrice, tp1, tp2, minPrice, maxPrice].every(Number.isFinite)) {
    return { ok: false, reason: '가격 계산이 유한하지 않음' }
  }
  // 부등호가 깨진 계획은 내지 않는다. 경고 후 통과시키지 않는다.
  if (!(stopPrice < ref && ref < tp1 && tp1 < tp2)) {
    return { ok: false, reason: `부등호 역전 (손절 ${stopPrice} / 기준 ${ref} / 익절 ${tp1}·${tp2})` }
  }
  if (!(stopPrice < minPrice && minPrice <= ref)) {
    return { ok: false, reason: `minPrice 범위 이상 (${stopPrice} < ${minPrice} ≤ ${ref} 불성립)` }
  }

  // R:R은 **호가단위 반올림 이후에** 계산한다. 반올림 전에 재면 반올림이 R:R을 1.5 아래로
  // 떨어뜨린 케이스를 놓친다.
  const riskReward = (tp1 - ref) / (ref - stopPrice)
  if (!Number.isFinite(riskReward)) return { ok: false, reason: 'R:R 계산 불가' }
  if (riskReward < MIN_RISK_REWARD) {
    return { ok: false, reason: `R:R ${riskReward.toFixed(2)} < ${MIN_RISK_REWARD}` }
  }

  const budgetKRW = Math.floor((baseEquityKRW * positionSizePct) / 100)
  if (!Number.isFinite(budgetKRW) || budgetKRW <= 0) return { ok: false, reason: `예산 이상 (${budgetKRW})` }
  if (Math.floor(budgetKRW / ref) < 1) {
    return { ok: false, reason: `예산 ${budgetKRW}원으로 1주(${ref}원)도 못 산다` }
  }

  // 근거 문장은 지표에서 조립한다 — 문장을 지어내지 않는다. 이 두 값은 카톡에 그대로 실린다.
  const bits = []
  if (Number.isFinite(metrics.priceVsMA20Pct)) bits.push(`20일선 ${pct(metrics.priceVsMA20Pct)}%`)
  if (Number.isFinite(metrics.change5DPct)) bits.push(`5일 ${pct(metrics.change5DPct)}%`)
  const strategyTag = [regime, ...bits].join(' · ')
  const rationale =
    `국면 ${regime}${bits.length ? ' · ' + bits.join(' · ') : ''} · ` +
    `손절 ${stopLossPct}% / 1차 익절 ${takeProfit1Pct}% (R:R ${riskReward.toFixed(2)})`

  return {
    ok: true,
    candidate: {
      ticker,
      name,
      market,
      conviction: 'MEDIUM', // 룰은 확신도를 판정하지 않는다. 비중 차등도 하지 않는다(§2.1-5-8)
      strategyTag,
      financialGrade: null, // 세션 3(재무 게이트)에서 채운다
      entry: {
        mode: 'LIMIT_ON_DIP', // §8 결정 2 — 미체결이면 그날 안 사는 것이 안전 방향
        minPrice,
        maxPrice,
        splits: [{ seq: 1, pctOfBudget: 100, price: ref }],
      },
      budgetKRW,
      stopLoss: { price: stopPrice, pct: stopLossPct },
      takeProfit: [
        { seq: 1, price: tp1, pct: takeProfit1Pct, sellPctOfPosition: 50 },
        { seq: 2, price: tp2, pct: takeProfit2Pct, sellPctOfPosition: 50 },
      ],
      trailingStop: { activateAtPct: takeProfit1Pct, trailPct: trailingStopPct },
      riskReward: Number(riskReward.toFixed(2)),
      rationale,
    },
  }
}

// ---------------------------------------------------------------------------
// 실행
// ---------------------------------------------------------------------------
function todayIso() {
  const p = kstParts()
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
}

/** 스키마 예시(§4.2)의 `2026-07-28T08:45:00+09:00` 형태 */
function kstNowIso() {
  return new Date(Date.now() + 9 * 3600_000).toISOString().replace(/\.\d{3}Z$/, '+09:00')
}

async function main() {
  const args = process.argv.slice(2)
  const dryRun = args.includes('--dry-run')
  const ci = args.indexOf('--candidates')
  const candPath = ci >= 0 ? args[ci + 1] : null
  if (!candPath) {
    process.stderr.write(
      '사용: node --env-file=.env scripts/build-plan.mjs --candidates <후보.json> [--dry-run]\n',
    )
    process.exit(2)
  }

  const today = todayIso()

  // 1) 국면 — 어제 국면으로 오늘 손절선을 만들지 않는다
  const regimeData = readJSON(statePath('regime.json'))
  if (!regimeData) {
    process.stderr.write('state/regime.json이 없다. 국면 판정을 먼저 실행하라.\n')
    process.exit(1)
  }
  if (regimeData.asOfDate !== today) {
    process.stderr.write(
      `state/regime.json이 오늘 것이 아니다 (asOfDate=${regimeData.asOfDate}, 오늘=${today}).\n`,
    )
    process.exit(1)
  }
  const regime = regimeData.regime
  const params = regimeData.params ?? {}

  const holdings = readJSON(positionsPath(dryRun))?.positions ?? []
  const draftPath = statePath(`plan-draft-${today}.json`)

  // cashKRW=0으로 두어도 안전하다 — 후보 0건이면 apply-plan이 cashCheck.skipped=true로 남기고,
  // 데몬은 skipped인 날의 cashKRW를 믿지 않고 기동 시 KIS에서 직접 가져온다(daemon.mjs).
  const emptyPlan = (reason) => {
    process.stderr.write(`신규 진입 없음 — ${reason}\n`)
    writeJSON(draftPath, {
      asOfDate: today,
      regime,
      generatedAt: kstNowIso(),
      cashKRW: 0,
      candidates: [],
      buildNote: reason,
    })
    console.log(`✅ 초안 저장(후보 0건): ${draftPath}`)
  }

  // 2) 신규 진입 금지 국면 — 계획 파일 자체는 만든다
  if (regime === 'DOWNTREND' || params.allowNewEntry !== true) {
    emptyPlan(`국면 ${regime} (allowNewEntry=${params.allowNewEntry})`)
    return
  }

  // 3) 빈 슬롯
  const slots = (params.maxPositions ?? 0) - holdings.length
  if (!(slots > 0)) {
    emptyPlan(`빈 슬롯 없음 (최대 ${params.maxPositions} / 보유 ${holdings.length})`)
    return
  }

  const raw = readJSON(candPath)
  if (!raw) {
    process.stderr.write(`후보 파일을 읽을 수 없다: ${candPath}\n`)
    process.exit(1)
  }
  // 전환기에는 screen-candidates(candidates)와 stock-screener(selected)가 공존한다.
  const inputs = Array.isArray(raw.candidates) ? raw.candidates : Array.isArray(raw.selected) ? raw.selected : null
  if (!inputs) {
    process.stderr.write(`후보 파일에 candidates/selected 배열이 없다: ${candPath}\n`)
    process.exit(1)
  }

  // 4) 기준자산 — 예산의 분모. 조회 실패는 추측으로 메우지 않는다
  let orderableCash
  try {
    ;({ orderableCash } = await getOrderableCash())
  } catch (e) {
    process.stderr.write(`주문가능현금 조회 실패 — 계획을 만들지 않는다: ${e.message}\n`)
    process.exit(1)
  }
  const holdingsValue = holdings.reduce((s, p) => s + (Number(p.qty) || 0) * (Number(p.avgPrice) || 0), 0)
  const baseEquityKRW = orderableCash + holdingsValue
  process.stderr.write(
    `기준자산 ${baseEquityKRW.toLocaleString('ko-KR')}원 ` +
      `(주문가능 ${orderableCash.toLocaleString('ko-KR')} + 보유 ${holdingsValue.toLocaleString('ko-KR')}) · ` +
      `빈 슬롯 ${slots}\n`,
  )

  // 5) 입력 순서를 우선순위로 본다 — 재정렬하지 않는다
  const held = new Set(holdings.map((p) => String(p.ticker)))
  const accepted = []
  const skipped = []
  for (const c of inputs) {
    if (accepted.length >= slots) break
    const ticker = String(c.ticker ?? '')
    if (held.has(ticker)) {
      skipped.push(`${ticker} 보유 중`)
      continue
    }

    let q
    try {
      q = await getPrice(ticker)
    } catch (e) {
      skipped.push(`${ticker} 시세 조회 실패 (${e.message})`)
      continue
    }
    if (!Number.isFinite(q.price) || q.price <= 0) {
      skipped.push(`${ticker} 현재가 이상 (${q.price})`)
      continue
    }
    if (!priceIsSane(q.price, q.previousClose)) {
      skipped.push(`${ticker} 가격 이상치 (price=${q.price}, prev=${q.previousClose})`)
      continue
    }

    // 상태·규모 게이트 — 같은 getPrice 응답에서 나오므로 KIS 추가 호출 0건
    const bad = screenStatus(q.status)
    if (bad) {
      skipped.push(`${ticker} ${bad}`)
      continue
    }

    const r = planCandidate({
      ticker,
      name: c.name,
      // 후보 파일의 라벨이 아니라 KIS 응답에서 시장을 정한다(호가단위가 여기서 갈린다)
      market: resolveMarket(q.status?.marketName),
      ref: q.price,
      metrics: { priceVsMA20Pct: c.priceVsMA20Pct, change5DPct: c.change5DPct },
      params,
      baseEquityKRW,
      regime,
    })
    if (!r.ok) {
      skipped.push(`${ticker} ${r.reason}`)
      continue
    }

    // 재무 D 게이트는 **마지막**에 본다. 캐시 미스면 KIS 6건이 드는데, 위 산술 게이트에서
    // 떨어질 종목에 그 비용을 쓸 이유가 없다.
    let fundamentals
    try {
      fundamentals = await getFundamentals(ticker)
    } catch (e) {
      skipped.push(`${ticker} 재무 수집 실패 (${e.message})`)
      continue
    }
    const dq = financialVerdict(fundamentals)
    if (dq) {
      skipped.push(`${ticker} ${dq}`)
      continue
    }

    accepted.push(r.candidate)
  }

  writeJSON(draftPath, {
    asOfDate: today,
    regime,
    generatedAt: kstNowIso(),
    cashKRW: orderableCash,
    // **후보 0건의 두 원인을 구분하기 위한 계수다.** "국면상 진입 금지라 애초에 후보가 없었다"와
    // "후보는 있었는데 전부 걸러졌다"는 전혀 다른 상황인데, 제외 사유는 stderr로만 나가서
    // 산출물만 보면 똑같이 `candidates: []`다. 08:30 동시호가에 `stck_prpr`이 0을 반환하면
    // 전 종목이 시세 이상으로 걸러지는데(§8-6 미실측), 그것이 "오늘은 후보가 없네"로 읽힌다.
    screening: { inputs: inputs.length, accepted: accepted.length, skipped: skipped.length },
    candidates: accepted,
  })

  for (const s of skipped) process.stderr.write(`  제외: ${s}\n`)
  console.log(`✅ 초안 저장: ${draftPath}`)
  console.log(`   국면 ${regime} · 채택 ${accepted.length}/${inputs.length}종목 · 제외 ${skipped.length}건`)
  console.log(`   다음: node --env-file=.env scripts/apply-plan.mjs ${draftPath}`)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((e) => {
    process.stderr.write(`[build-plan] ${e.message}\n`)
    process.exit(1)
  })
}
