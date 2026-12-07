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
import { acquireBuildPlanLock } from '../engine/daemonPid.mjs'
import { resolveIntradayTrigger } from '../engine/intradayTrigger.mjs'
import { getOrderableCash } from '../engine/kis/balance.mjs'
import { limiterRole } from '../engine/kis/limiter.mjs'
import { getCandles, getPrice } from '../engine/kis/quote.mjs'
import { ceilToTick, floorToTick } from '../engine/pricing.mjs'
import { sessionBarVerdict } from '../engine/sessionWatch.mjs'
import { CASH_RESERVE_RATIO, isValidStopPrice, isValidTakeProfitPrice, MARKET_SLIPPAGE_RATIO, priceIsSane } from '../engine/risk.mjs'
import { matchesCandidate, strategyRules } from '../engine/strategyRules.mjs'
import {
  capitalPcts,
  isUnattributed,
  loadSettings,
  loadStrategies,
  positionBucket,
  positionsPath,
  readJSON,
  regimeMultiplierFor,
  resolveActiveStrategies,
  statePath,
  strategyCapacity,
  strategyHeldCount,
  strategyToParams,
  writeJSON,
} from '../engine/state.mjs'
import { coreSellProceedsKRW, coreTargetQty, coreTargetWeights } from '../engine/coreIndex.mjs'
import {
  appendMonthlyTrackLog,
  CORE_STRATEGY_KEY,
  loadCoreSnapshot,
  planCoreCandidate,
  TOP_N,
} from './core-monthly.mjs'
import { DART_LINE_MARKER, disclosureLine, fetchDisclosureFlags, isDartFailure, statusMarker } from './dart-disclosures.mjs'
import { getFundamentals } from './financial-snapshot.mjs'
import { ensureLocalSeed } from './seed-strategies.mjs'
import { LEADER_L1_KEY, leaderInputsFrom, planLeaderCandidate } from '../engine/leaderL1.mjs'
import { EI_KEY, eiInputsFrom, planEiCandidate } from '../engine/secondPullback.mjs'
import { cachePath } from '../engine/paths.mjs'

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
 * **오늘 정규장에서 체결이 있었는가** — 가격이 손절·익절·진입선으로 흘러가기 전의 양성 확인
 * (AG 스펙 §0.3 · §2.4). 08:30 동시호가의 `stck_prpr` 은 **전일 종가**다(T0 4거래일 실측 · 무예외).
 * 그 값으로 선을 그으면 **어제 종가로 오늘 손절선이 잡힌다**(룰화 스펙 §8-6).
 *
 * **판별자는 시가 하나다.** 대리 지표가 아니라 인과가 붙어 있다 — 시가는 09:00 단일가 체결로
 * 비로소 결정된다(죽은 시각 24관측 전부 0 · 라이브 12관측 전부 >0 · 예외 0건).
 *
 * ⛔ 누적거래량 축을 보조로도 더하지 마라 — **날짜가 값을 뒤집는다**(09-15 08:35 은 27·209·40,
 *    09-18 08:35 은 전 종목 0). `&&` 는 사유를 흐리고 `||` 는 09-15 유형의 날에 전 종목을
 *    **거짓 라이브**로 통과시킨다. 축이 하나뿐이면 조합할 이유가 없다.
 * ⛔ `new_mkop_cls_code`(장운영구분)를 찾지 마라 — 응답에 없다(4거래일 전 관측).
 *
 * **필드 부재·null·NaN 은 거부다** — `> 0` 이 전부 false 로 만든다(fail-closed 방향).
 * ⛔ `Number(v) || 0` 세탁 금지.
 *
 * ⚠️ 이 함수는 *"오늘이 거래일인가"* 를 재지 않는다. 재는 것은 *"현재 세션의 시가가 형성됐는가"*
 *    하나이고 휴장일 판정의 소유자는 `engine/calendar.mjs` 다(휴장일의 시가 값은 미측정).
 *
 * `priceIsSane`(전일 종가 대비 ±30%)과는 **판정 축이 다르다** — 동시호가 값은 정확히 전일
 * 종가라 그 함수를 항상 통과한다. 그래서 고치지 않고 함수를 나눈다.
 */
export function quoteIsLive(q) {
  return q?.open > 0
}

/**
 * 포지션에 남길 시장 라벨(호가 판정은 2023-01 개편으로 두 시장 동일 표라 시장을 쓰지 않는다). **후보 파일의 `market` 라벨을 믿지 않는다** — 전환기에는
 * `stock-screener`(LLM)가 만든 계획도 같은 필드를 채운다(옛 규칙에서는 오라벨이 호가 비적합가 →
 * KIS 주문 거부를 만들었다 · 2023-01 개편 후 표가 같아 지금은 라벨 정확성 문제만 남는다).
 *
 * 2026-08-06 실측한 `rprs_mrkt_kor_name`: KOSPI 종목 `'KOSPI200'`·`'KOSPI'`,
 * KOSDAQ 종목 `'KOSDAQ'`·`'KSQ150'`.
 *
 * **모르는 값은 KOSPI로 접는다.** 2023-01-25 KRX 호가 통일 이후 두 시장 호가표가 같아
 * 호가 판정에는 영향이 없다(`engine/pricing.mjs`) — 라벨은 포지션 `market` 필드로 남는다.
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
// 후보 1건 → 계획 candidate (순수 함수)
// ---------------------------------------------------------------------------
const MIN_RISK_REWARD = 1.5

const pct = (v) => (v > 0 ? `+${v}` : String(v))

/**
 * 진입 모드와 기준가를 정한다 (⑤ S4 §8.2). **순수 함수 — 게이트가 직접 부른다.**
 *
 * `BREAKOUT` 계열 6전략의 기준가는 08:30 현재가가 아니라 **전일 캔들에서 확정된 돌파 레벨**이다.
 * 그래야 손절·익절·상한·R:R 이 전부 같은 기준으로 서고 `triggerPrice` 와 어긋나지 않는다
 * (CLAUDE.md 확정 조항). `LIMIT_ON_DIP` 2전략과 **규칙 없는 키**(`default-*`·`core-monthly-factor`·
 * 사용자 정의)는 `quotePrice` 그대로다 — `matchesCandidate` 의 fail-safe 와 같은 축이다.
 *
 * `open`(당일 시가 · 2단계 `q.open`)은 LW 계열 `triggerFrom` 만 읽는다(`CU` · 원전 목표가
 * `시가 + 전일 레인지×K`). 안 넘기거나 결측이면 LW 는 `ref: null` — 추정식으로 폴백하지 않는다.
 *
 * @returns {{ entryMode: string, ref: number|null, reason: string|null }} `ref === null` 이면 후보를 버린다
 */
export function resolveEntryRef(strategyKey, indicators, quotePrice, market, open) {
  const rule = strategyRules[strategyKey]
  const entryMode = rule?.entryMode ?? 'LIMIT_ON_DIP'
  if (entryMode !== 'BREAKOUT') return { entryMode, ref: quotePrice, reason: null }

  const trigger = rule.triggerFrom?.(indicators, open)
  // 지어내지 않는다 — 돌파 레벨을 모르면 그 종목은 오늘 안 산다(§5.3 fail-closed).
  // `assignByPriority` 가 이미 `requiredIndicators` 유한성을 봤으므로 정상 경로에서는 도달하지
  // 않지만, 그 두 집합이 갈라지는 순간을 조용히 넘기지 않기 위해 남긴다.
  if (!Number.isFinite(trigger) || trigger <= 0) {
    return { entryMode, ref: null, reason: `돌파 기준가 산출 불가 (${strategyKey})` }
  }

  // ⚠️ **호가단위 정렬은 생략할 수 없다** (`money:`). `ref` 는 그대로 `entry.splits[0].price` 가
  //    되고 그 값이 `executor` 를 거쳐 KIS 의 `ORD_UNPR` 로 나간다. 그런데 `triggerFrom` 산출값이
  //    전부 호가에 맞는 것은 아니다 — `bbUpper` 는 `middle + k·σ` 라 정수도 아니고, LW 목표가
  //    `open + range×0.5` 는 **반틱**이 나온다. 정렬하지 않으면 트리거가 성립할 때마다 주문이
  //    거부되고(`pricing.mjs` 헤더) 그 종목은 그날 영구 미진입이다 — 로그도 `진입 주문 실패` 뿐이다.
  //    ⛔ **올림이다.** 내리면 돌파가 확인되지 않은 자리에 지정가가 선다.
  //    입력이 유한 양수이고 `tickSize >= 1` 이라 반환도 항상 유한 양수다 — 재검사하지 않는다.
  return { entryMode, ref: ceilToTick(trigger, market), reason: null }
}

/**
 * 기준자산 = 주문가능현금 + Σ(qty × avgPrice) (후보 `CV` R5-1) — 1단계 예산 정렬(`screen-candidates`)과
 * 2단계 계획이 **같은 함수**를 쓴다. ⛔ 사본 금지 — 두 단계의 분모가 갈라지면 1단계가 민 행과
 * 2단계가 거부하는 행이 어긋난다. 변환은 옛 인라인 식 그대로다(이 스펙에서 의미를 바꾸지 않는다).
 */
export function baseEquityOf(orderableCash, holdings) {
  return orderableCash + holdings.reduce((s, p) => s + (Number(p.qty) || 0) * (Number(p.avgPrice) || 0), 0)
}

/**
 * 종목당 예산과 1주 매수 가능 여부 (후보 `CV` R5-1) — 예산 산식의 **유일한 원천**이다(`G-CV2`).
 * 비용(수수료·세금)을 넣지 않는다(`CK`) · 비중을 clamp 하지 않는다(`AC` — 상한은 거부 게이트 소유).
 */
export function oneShareBudget(baseEquityKRW, positionSizePct, price) {
  const budgetKRW = Math.floor((baseEquityKRW * positionSizePct) / 100)
  return { budgetKRW, oneShare: Math.floor(budgetKRW / price) >= 1 }
}

/**
 * 기준가와 국면 파라미터로 계획 1건을 만든다. 네트워크·파일 접근 없음 — `test-gate`가
 * 경계값을 잠글 수 있도록 순수 함수로 둔다.
 *
 * @returns {{ok: true, candidate: object} | {ok: false, reason: string}}
 */
export function planCandidate({
  ticker,
  name,
  market,
  ref,
  metrics = {},
  params,
  baseEquityKRW,
  regime,
  strategyKey,
  capitalBucket = 'satellite',
  // ⑤ S4 §8.2 — 진입 모드. 기본값이 기존 동작이라 다른 호출부(코어·테스트)는 0줄 바뀐다.
  // `BREAKOUT` 이면 `ref` 는 **전일 캔들에서 확정된 돌파 레벨**이고(LW 계열은 2단계 당일 시가 기준 · CU)(호출부가 `triggerFrom` 으로
  // 만든다) 손절·익절·상한·R:R 이 전부 그 기준으로 계산된다 — 본문 산식은 한 줄도 바뀌지 않는다.
  entryMode = 'LIMIT_ON_DIP',
}) {
  if (!Number.isFinite(ref) || ref <= 0) return { ok: false, reason: `기준가 이상 (${ref})` }
  // 두 필드는 apply-plan 이 **누락을 거부**한다(스펙 ② §7-B). 여기서 걸러 두지 않으면 후보 하나
  // 때문에 계획 전체가 exit 1 이 된다 — 후보 단위로 버리는 편이 일관되고 덜 아프다.
  if (typeof strategyKey !== 'string' || strategyKey.length === 0) {
    return { ok: false, reason: `strategyKey 없음 (${strategyKey})` }
  }
  if (capitalBucket !== 'core' && capitalBucket !== 'satellite') {
    return { ok: false, reason: `capitalBucket 이상 (${capitalBucket})` }
  }
  // ⑤ 가 내는 모드는 2종뿐이다. `MARKET_OPEN` 은 apply-plan 이 허용하지만 이 함수가 낸 적이
  // 없고(상한 없이 개장가로 사는 경로다), 오타는 `entry.mode` 에 그대로 실려 계획 **전체**가
  // apply-plan 에서 거부된다 — 후보 단위로 버리는 편이 일관되고 덜 아프다(strategyKey 와 같은 축).
  if (entryMode !== 'LIMIT_ON_DIP' && entryMode !== 'BREAKOUT') {
    return { ok: false, reason: `entryMode 이상 (${entryMode})` }
  }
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

  const { budgetKRW, oneShare } = oneShareBudget(baseEquityKRW, positionSizePct, ref)
  if (!Number.isFinite(budgetKRW) || budgetKRW <= 0) return { ok: false, reason: `예산 이상 (${budgetKRW})` }
  if (!oneShare) {
    return { ok: false, code: 'BUDGET_BELOW_ONE_SHARE', reason: `예산 ${budgetKRW}원으로 1주(${ref}원)도 못 산다` }
  }

  // 근거 문장은 지표에서 조립한다 — 문장을 지어내지 않는다. 이 두 값은 알림에 그대로 실린다.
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
      // 자금 몫 태그 (스펙 ② §4.3 · D-9). ② 마감 시점은 전부 'satellite' 다 — ③(월간 트랙)이
      // 코어 후보를 담기 시작하면 그때부터 'core' 가 섞인다.
      capitalBucket,
      // 진입 당시 활성 전략 키. ② 마감 시점은 단수 전략이라 전 후보가 같은 값이고,
      // ④ 가 다전략을 켜면 후보별로 배정된 키가 들어온다.
      strategyKey,
      conviction: 'MEDIUM', // 룰은 확신도를 판정하지 않는다. 비중 차등도 하지 않는다(§2.1-5-8)
      strategyTag,
      financialGrade: null, // 세션 3(재무 게이트)에서 채운다
      entry: {
        mode: entryMode, // §8 결정 2 — 미체결이면 그날 안 사는 것이 안전 방향
        minPrice,
        maxPrice,
        // ⑤ S4 §8.2 — 기준가와 **같은 값**이다. `maxPrice = ceilToTick(ref×1.01)` 이므로
        // apply-plan 의 `triggerPrice > maxPrice` 검사는 구조적으로 통과한다.
        // ⛔ `ref` 를 현재가로 두고 `triggerPrice` 만 따로 심지 마라 — R:R 이 거짓이 된다
        //    (CLAUDE.md 확정 조항 · G-D23). `LIMIT_ON_DIP` 에는 **키 자체를 두지 않는다**(G-D24).
        ...(entryMode === 'BREAKOUT' ? { triggerPrice: ref } : {}),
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

/**
 * 파생 청산선을 계획 후보에 사영한다 (⑤ §6.3 · S5). **순수 함수 — 게이트가 직접 부른다.**
 *
 * ⚠️ **파생은 개선 장치이지 진입 자격이 아니다.** 어느 층이 실패해도 **그 축의 파생만 버리고**
 *    `%` 값으로 계속한다 — ⛔ **후보를 탈락시키지 마라**(§6.3.1 · 4회차 차단 4 · `G-D58`).
 *    3회차 문장(*"부등호가 깨지면 후보 탈락"*)은 폐기됐다. 되살리면 `rsi2-pullback` 이 죽어
 *    **S6 이후 CORRECTION 매매가 조용히 0** 이 된다.
 *
 * **4층 게이트 (§6.3.1):**
 *   L1 유한 양수 · L2 `stop < ref` / `tp > ref`(`risk.mjs` 재사용) ·
 *   L3 손절폭 >= 트레일링 폭(손절 축만) · L4 적용 후 부등호·R:R
 *
 * ⚠️ **두 L4 는 각각 *상대 축을 `%` 값으로* 두고 검사한다.** 손절 채택은 risk 를 줄여 R:R 을
 *    **올리므로** 결합은 항상 각 검사값보다 좋다 — 그래서 동시 적용이 안전하다(`G-D35` ⓒ).
 *
 * ⚠️ **호가 정렬은 층 검사 *앞*에 온다** (`S4` 가 남긴 계약). 파생값은 지표라 호가에 맞지 않고
 *    (`sma20`·`bbMiddle` 은 평균이다), 그대로 심으면 **지정가 매도 주문이 거부된다**. 손절은
 *    `floorToTick`·익절은 `ceilToTick` — 기존 방향 규약 그대로다(`G-N17b`).
 *
 * @returns {{ candidate: object, derived: string[] }} `derived` 는 채택된 축 (M-12 계측)
 */
export function applyDerivedLines(candidate, indicators, strategyKey, market, quotePrice) {
  const rule = strategyRules[strategyKey]
  const d = rule?.deriveLines?.(indicators)
  if (!d || (d.stopCandidate === undefined && d.tp1Candidate === undefined)) {
    return { candidate, derived: [] }
  }

  const ref = candidate.entry?.splits?.[0]?.price
  const minPrice = candidate.entry?.minPrice
  const maxPrice = candidate.entry?.maxPrice
  const pctStop = candidate.stopLoss?.price
  const pctTp1 = candidate.takeProfit?.[0]?.price
  const tp2 = candidate.takeProfit?.[1]?.price
  const trailPct = candidate.trailingStop?.trailPct
  // ⚠️ `quotePrice` 를 모르면 파생하지 않는다 — ④ 축을 검사할 수 없는 상태에서 선을 옮기면
  //    apply-plan 이 계획 전체를 거부할 수 있다(fail-safe · 지어내지 않는다).
  if (![ref, minPrice, maxPrice, pctStop, pctTp1, tp2, trailPct, quotePrice].every((v) => Number.isFinite(v) && v > 0)) {
    return { candidate, derived: [] }
  }

  const rr = (stop, tp) => (tp - ref) / (ref - stop)
  // ⚠️⚠️ **L4 = "계획을 죽이는 검사" 의 완전집합이다.** 세 바퀴 연속 같은 유형(축 누락)이 나왔고,
  //    원인은 이 목록을 *"planCandidate 검사"* 로 좁게 출발해 **사후에 하나씩 붙여 온 것**이다.
  //    ⛔ **새 축을 붙이는 방식으로 고치지 마라** — 아래 목록이 완전집합이고, 근거는 3바퀴 리뷰가
  //    `apply-plan` 의 `push` 조건을 **전수 확인**한 결과다. 이 목록을 바꾸려면 스펙 §6.3.1 을 먼저 고친다.
  //
  //      ① stop < ref < tp < tp2      — planCandidate:301
  //      ② stop < minPrice            — planCandidate:304 · apply-plan:131   (trailPct <= |stop|/2 에서 도달)
  //      ③ tp > maxPrice              — apply-plan:166   *"사자마자 절반을 판다"*  (1.5×|stop| <= 1% 에서 도달)
  //      ④ stop < 현재가 < tp          — apply-plan:643·647 (라이브 시세 축)
  //         ⚠️ 파생은 손절을 **위로**·익절을 **아래로** = 둘 다 현재가 쪽으로 민다. 이 두 검사의
  //            여유를 **구조적으로 깎는다** — 익절 쪽은 여유가 `ref×1.05` → `ref×1.01` 로 4배 줄었다.
  //            `BREAKOUT` 은 `ref`(돌파 레벨) ≠ 현재가라 ①~③ 만으로는 못 막는다.
  //         ℹ️ build-plan 시점과 apply-plan 시점의 시세는 다르므로 **드리프트분은 못 막는다.**
  //            그래도 파생이 만드는 **체계적 증가분**은 사라진다.
  //      ⑤ R:R >= MIN_RISK_REWARD     — planCandidate:312
  //
  //    ⛔ 그 밖의 apply-plan 조건은 파생이 건드리지 않는다(3바퀴 전수 확인):
  //       `sl.pct<0`·`tp.pct>0`(부호는 ① 이 보장) · `tp[j-1] >= tp[j]` · `sl >= tp[0]`(① 이 함의) ·
  //       `activateAtPct>0` · `riskReward>0` · `priceIsSane`(파생은 항상 ref 쪽으로 **좁힌다**) ·
  //       `minPrice/maxPrice ↔ splits[0]/triggerPrice`(파생이 안 건드린다).
  const ok = (stop, tp) =>
    stop < ref &&
    ref < tp &&
    tp < tp2 &&
    stop < minPrice &&
    tp > maxPrice &&
    stop < quotePrice &&
    tp > quotePrice &&
    rr(stop, tp) >= MIN_RISK_REWARD

  // ---- 손절 축 — `max` 사영 (더 높은 쪽 = 더 엄격) ----
  let stopPrice = pctStop
  if (Number.isFinite(d.stopCandidate)) {
    const v = floorToTick(d.stopCandidate, market)
    // L3 하한은 `trailing_stop_pct` 에서 파생한다 — 발명값이 아니다. 손절폭이 트레일링 폭보다
    // 좁으면 **트레일링이 발동할 기회 자체가 없다**(같은 되돌림에서 손절이 먼저 나간다).
    // ⚠️ 경계값이 정확히 같으면 **채택**한다(`<=` · `G-D33`·`G-D58` L3 가 같은 계약을 잰다).
    const l3Cap = ref * (1 - trailPct / 100)
    if (isValidStopPrice(v, ref) && v <= l3Cap) {
      const merged = Math.max(pctStop, v)
      // L4 — 상대 축(익절)은 `%` 값으로 둔다.
      if (ok(merged, pctTp1)) stopPrice = merged
    }
  }

  // ---- 익절 축 — `min` 사영 (더 낮은 쪽 = 더 빨리 실현) ----
  let tp1 = pctTp1
  if (Number.isFinite(d.tp1Candidate)) {
    const w = ceilToTick(d.tp1Candidate, market)
    if (isValidTakeProfitPrice(w, ref)) {
      const merged = Math.min(pctTp1, w)
      // L4 — 상대 축(손절)은 `%` 값으로 둔다.
      if (ok(pctStop, merged)) tp1 = merged
    }
  }

  const derived = []
  if (stopPrice !== pctStop) derived.push('stop')
  if (tp1 !== pctTp1) derived.push('tp1')
  if (derived.length === 0) return { candidate, derived }

  // ⚠️ **`pct`·`rationale` 도 함께 맞춘다** (`money:` 인접 · 리뷰 권고). 매수 체결 알림은
  //    `stopLoss.pct` 로 `손절 97,000원 (-4.0%)` 를 찍고 `rationale` 로 `(R:R 1.75)` 를 찍는다 —
  //    가격만 바꾸면 **한 메시지 안에서 세 값이 서로 어긋난다**(실제 −3.0% · R:R 2.33).
  //    원문을 고치지 않고 **뒤에 정정을 덧붙인다** — 그러면 모순이 아니라 이력이 되고,
  //    `planCandidate` 의 문장 조립을 사본으로 만들 필요도 없다.
  const riskReward = rr(stopPrice, tp1)
  const pctOf = (price) => Number((((price - ref) / ref) * 100).toFixed(2))
  const stopPct = pctOf(stopPrice)
  const tp1Pct = pctOf(tp1)
  return {
    candidate: {
      ...candidate,
      stopLoss: { ...candidate.stopLoss, price: stopPrice, pct: stopPct },
      takeProfit: candidate.takeProfit.map((t, i) => (i === 0 ? { ...t, price: tp1, pct: tp1Pct } : t)),
      // 표시 축이지만 `pct` 를 맞춘 이유가 그대로 적용된다 — 실제 활성화는 tp1 **가격** 체결이
      // 판정한다(`risk.mjs`). 값이 갈리면 화면과 판정이 다른 숫자를 말한다.
      trailingStop: { ...candidate.trailingStop, activateAtPct: tp1Pct },
      riskReward: Number(riskReward.toFixed(2)),
      rationale:
        `${candidate.rationale} · 청산선 파생(${derived.join('·')}) → ` +
        `손절 ${stopPct}% / 1차 익절 ${tp1Pct}% (R:R ${riskReward.toFixed(2)})`,
    },
    derived,
  }
}


// ---------------------------------------------------------------------------
// 자금 구조 — 코어/새틀라이트 (스펙 ② docs/WORK-2026-08-26-strategy-engine-02-capital-structure.md)
//
// 상한 계산을 계획 편성 안에서만 하는 것이 §5.1 결정이다 — `evaluateEntry`·`cashGate` 는 가격
// 스칼라 1개만 보는 자리라 예산 뷰를 갖지 못하고, 장중에 상한이 흔들리면 계획과 갈라진다.
// `computeCoreReservedByHoldings` 만 시세 조회를 주입받고 나머지는 순수 함수다.
// ---------------------------------------------------------------------------

// 국면 배율의 선언은 `engine/state.mjs` 1벌이다(Y-2 R6 · core-monthly 와의 순환 회피). 재수출은 기존 import 경로 호환.
export { REGIME_MULTIPLIER, regimeMultiplierFor } from '../engine/state.mjs'

// 몫의 정의는 `engine/state.mjs::positionBucket` 한 벌이다(BY R3 · 데몬·risk.mjs 와 공유). 재export 는 테스트 호환.
export { positionBucket }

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

/** 코어 보유 시세의 1차 소스(`positions.lastPrice`)를 신선하다고 볼 기준 시각 (KST). */
export const CORE_QUOTE_FRESH_FROM_KST = '08:30'

/**
 * 코어 보유의 **시가(MTM) 기준** 예약액 (§11-B · D-10).
 *
 * 원금(`qty × avgPrice`) 기준을 쓰지 않는 이유: 국면 배율의 취지가 *"현재 노출 통제"* 인데
 * 평가익이 큰 코어는 원금이 시가보다 작아 **상한을 이미 넘었는데도 새 코어를 편성**하게 된다.
 *
 * 조회 규약(§11-B-1 · ③ §2.2 로 **세 조건 AND** 강화):
 *  1) `positions.lastPrice` — **세 조건 AND** 를 만족할 때만 믿는다.
 *     (a) 값이 유한 양수 (b) 파일의 `updatedAt` 이 오늘 08:30 KST 이후
 *     (c) **그 종목의 `lastPriceAt` 이 오늘 08:30 KST 이후** (③ 신설 — 종목별 stale 방지).
 *  2) stale 이면 `engine/kis/quote.mjs::getPrice` 를 **in-process 로** 부른다.
 *     ★ `scripts/get-price.mjs` CLI spawn 을 쓰지 마라 — 별 프로세스는 limiter(모듈 in-memory)를
 *       공유하지 못해 rate 예산이 갈라진다.
 *  3) 한 종목이라도 실패하면 **사이클 통째로 skip** (§11-B-1-fc). 부분 편성은
 *     `coreReservedByHoldings` 를 "일부만 시가 반영된 혼합값" 으로 오염시켜 D-10 을 배반한다.
 *
 * @param positionsData state/positions*.json 원문 (`{updatedAt, positions[]}`)
 * @param deps 테스트 주입용 — `{ getQuote, now }`
 * @returns {Promise<{coreCycleSkipped: boolean, coreReservedByHoldings: number|null, warnings: object[]}>}
 */
export async function computeCoreReservedByHoldings(
  positionsData,
  { getQuote = getPrice, now = new Date() } = {},
) {
  const positions = Array.isArray(positionsData?.positions) ? positionsData.positions : []
  const core = positions.filter((p) => positionBucket(p) === 'core')
  if (core.length === 0) return { coreCycleSkipped: false, coreReservedByHoldings: 0, warnings: [] }

  const freshFrom = Date.parse(`${kstParts(now).isoDate}T${CORE_QUOTE_FRESH_FROM_KST}:00+09:00`)
  const updatedAt = Date.parse(positionsData?.updatedAt ?? '')
  const fileFresh = Number.isFinite(updatedAt) && Number.isFinite(freshFrom) && updatedAt >= freshFrom

  const failures = []
  const staleTickers = []
  let reserved = 0
  for (const p of core) {
    const ticker = String(p?.ticker ?? '')
    const qty = Number(p?.qty)
    if (!/^\d{6}$/.test(ticker) || !Number.isFinite(qty) || qty <= 0) {
      // 수량·티커가 깨진 코어 포지션은 시세 실패와 같은 취급이다 — 값을 확정할 수 없으면
      // 편성하지 않는다(추측으로 메우면 노출이 과소 계상돼 상한이 뚫린다).
      failures.push(ticker || '(ticker 없음)')
      continue
    }
    const last = Number(p?.lastPrice)
    // 조건 3 (③ §2.2 신설) — **종목별** 갱신 시각. 파일 `updatedAt` 은 다른 종목이 갱신돼도
    // 새로 찍히므로 조건 2 만으로는 "17시간+ 갭" 이 남는다(② §11-B-1 의 남는 미지).
    // 옛 포지션은 `lastPriceAt` 이 없어 stale 로 떨어진다 — KIS 재조회가 안전 방향이다.
    const lastAt = Date.parse(p?.lastPriceAt ?? '')
    const tickerFresh = Number.isFinite(lastAt) && lastAt >= freshFrom
    if (fileFresh && tickerFresh && Number.isFinite(last) && last > 0) {
      reserved += qty * last
      continue
    }
    let price = null
    try {
      price = Number((await getQuote(ticker))?.price)
    } catch {
      price = null
    }
    if (!Number.isFinite(price) || price <= 0) {
      failures.push(ticker)
      continue
    }
    staleTickers.push(ticker)
    reserved += qty * price
  }

  const at = new Date().toISOString()
  if (failures.length > 0) {
    // fail-closed 는 **코어 축에만** 걸린다. 새틀라이트 편성은 계속한다(§11-B-1-fc-3).
    return {
      coreCycleSkipped: true,
      coreReservedByHoldings: null, // 값 확정 불가라 0 이 아니라 null 이다
      warnings: [
        {
          code: 'CORE_CYCLE_SKIPPED',
          severity: 'block',
          message: `코어 편성 사이클 시세 실패로 신규 편성 건너뜀 (${failures.length}건)`,
          tickers: failures,
          at,
        },
      ],
    }
  }
  const warnings = staleTickers.length
    ? [
        {
          code: 'CORE_QUOTE_STALE',
          severity: 'warn',
          message: `코어 보유 ${staleTickers.length}건의 lastPrice 가 stale 이라 KIS 로 실시간 조회했다`,
          tickers: staleTickers,
          at,
        },
      ]
    : []
  return { coreCycleSkipped: false, coreReservedByHoldings: Math.round(reserved), warnings }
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
 * 손절·1차 익절선 대 현재가 술어 (후보 CS R1) — `apply-plan` 가격 sanity 와 **한 벌**이다.
 *
 * build-plan 은 위반 후보만 빼고(`QUOTE_OUTSIDE_LINES`), apply-plan 은 위반이 하나라도 있으면
 * 계획 전체를 거부한다(손 초안도 막는 마지막 게이트).
 * ⛔ 조건식을 `Number.isFinite` 가드·`>`·`<` 로 다시 쓰지 마라 — 옛 apply-plan 인라인 비교
 *    (옵셔널 체이닝 + 관계 연산 강제 변환 · 빈 `takeProfit` = 위반 아님)와 동치여야 마지막
 *    게이트가 완화되지 않는다. 문구도 옛 apply-plan 문자열 그대로다(G-CS1 ⓔ).
 *
 * @returns {{ field: string, text: string }[]} 순서 고정: 손절 → 1차 익절
 */
export function quoteLineViolations(candidate, quotePrice) {
  const out = []
  if (candidate?.stopLoss?.price >= quotePrice) {
    out.push({ field: 'stopLoss', text: `손절가(${candidate.stopLoss.price}) ≥ 현재가(${quotePrice}) — 진입 즉시 청산 위험` })
  }
  if (candidate?.takeProfit?.[0]?.price <= quotePrice) {
    out.push({ field: 'takeProfit[0]', text: `1차 익절가(${candidate.takeProfit[0].price}) ≤ 현재가(${quotePrice}) — 즉시 익절 발동` })
  }
  return out
}

/**
 * 편성 제외 사유 코드 (AV R1) — **어느 게이트가 거부했는가** 하나의 축이다.
 *
 * ⛔ `trades.jsonl` 의 `REASON`(청산 발동 메커니즘 · 후보 AB)과 다른 열거형이다 — 섞으면 두 축의
 *    과거 행이 다른 규약으로 갈린다. 이름부터 가른다.
 * 선언 순서가 `screening.reasons` 의 **동률 정렬 순서**다. 라벨은 텔레그램·GUI 에 그대로 나간다
 * (상수 문자열만 — 티커·수치를 넣지 마라).
 */
export const PLAN_SKIP_REASON = Object.freeze({
  QUOTE_NOT_LIVE: '시가 미형성(정규장 체결 전 시세)',
  STRATEGY_CONDITION: '전략 조건 불충족(§7)',
  STRATEGY_UNASSIGNED: '전략 배정 실패(정원·미적격)',
  FINANCIAL: '재무 게이트',
  FUNDAMENTALS_FETCH_FAILED: '재무 수집 실패',
  QUOTE_FETCH_FAILED: '시세 조회 실패',
  PREV_CLOSE_MISSING: '전일 종가 없음',
  PRICE_INVALID: '현재가 이상',
  PRICE_INSANE: '가격 이상치',
  STATUS_EXCLUDED: '종목 상태·규모 배제',
  ENTRY_REF_MISSING: '진입 기준가 없음',
  PLAN_REJECTED: '가격선 산출 거부',
  QUOTE_OUTSIDE_LINES: '현재가가 손절·익절선 밖',
  INTRADAY_TRIGGER_SKIP: '장중 트리거 제외(시가 기준 유효 트리거 > 진입 상한 등)',
  HELD: '보유 중',
  CORE_SAME_PLAN: '같은 계획의 월간 보유 후보',
  REGIME_MAX_POSITIONS: '국면 포지션 상한',
  CORE_MAX_POSITIONS: '월간 보유 상한',
  // DN-3 C-2 — 월간 보유 재조정. 생략(목표 산출 불가·같은 종목 다중 포지션·수량 손상·미체결 주문 중) · 진입 창 밖(전일 종가 ±5%).
  CORE_REBALANCE_SKIP: '월간 보유 재조정 생략',
  CORE_GAP: '월간 보유 진입 창 밖(전일 종가 ±5%)',
  BUDGET_INVALID: '예산 이상',
  BUDGET_SHORT: '예산 잔액 부족',
  SESSION_NOT_CONFIRMED: '정규장 미확인(휴장 의심·조회 실패)',
  // 후보 K R4-1 — 공시 보고서명 일치(빼기 전용 · fail-open). BUDGET_BELOW_ONE_SHARE 바로 앞.
  DISCLOSURE_EXCLUDED: '공시 배제(DART)',
  // CV R5-2 — ⛔ 맨 끝에 둔다. 선언 순서 = 동률 정렬 순서이고 G-CS R6 이 PLAN_REJECTED 바로 뒤를 잠근다.
  BUDGET_BELOW_ONE_SHARE: '예산으로 1주 불가',
})

/**
 * 2단계 시세 조회 — 일시 오류에 한해 **1회만** 다시 묻는다 (후보 `BE` · 2026-09-28).
 *
 * 실측: 장중 전체 실행에서 모멘텀 통과 1종목이 5초 타임아웃 1회로 `QUOTE_FETCH_FAILED` →
 * 그날 채택 0. 판정은 `quote.mjs` 가 **발생 지점에서** 단 `transient` 속성 하나다 —
 * ⛔ 메시지 파싱 금지(문구가 바뀌면 조용히 재시도가 죽는다). 영구 오류(`rt_cd`·4xx·기타)는
 * 다시 물어도 같으므로 즉시 던진다. 두 번째 실패는 `transient` 를 **옮기지 않는다** —
 * 상위가 또 재시도하면 종목당 호출 ≤2 불변식이 깨진다. 대기는 limiter 용이 아니라
 * (`getPrice` 안의 `acquire()` 가 이미 지킨다) 서버 회복용이다.
 * ⛔ 데몬 경로에 사본을 만들지 마라 — 데몬은 다음 tick 이 재시도다.
 */
export const QUOTE_RETRY_DELAY_MS = 2000

export async function getPriceRetryOnce(
  ticker,
  { getQuote = getPrice, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), delayMs = QUOTE_RETRY_DELAY_MS } = {},
) {
  try {
    return await getQuote(ticker)
  } catch (e1) {
    if (e1?.transient !== true) throw e1
    console.log(`[build-plan] ${ticker} 시세 조회 일시 오류 — ${delayMs}ms 뒤 1회 재시도 (${e1.message})`)
  }
  await sleep(delayMs)
  try {
    return await getQuote(ticker)
  } catch (e2) {
    throw new Error('재시도 후 ' + (e2?.message ?? String(e2)))
  }
}

export const SESSION_REF_TICKER = '005930'

/**
 * 오늘 정규장 세션 확인 (후보 `BA` R2) — 달력에 없는 임시공휴일에 **동결된 직전 거래일 시세**로
 * 가격선이 그어지는 것을 막는다. 휴장일 `inquire-price` 는 전 필드가 동결이라 `quoteIsLive` 를
 * 통과한다(AW §1.1). 판정 원천은 기준 종목 일봉 행의 **날짜 하나**다(`sessionBarVerdict`).
 *
 * 재시도는 분류 없이 1회 — `getCandles` 는 `transient` 를 달지 않는다. 대기는 BE-2 와 같은 값.
 * 재실패는 `UNKNOWN` 이고 호출부는 **차단**한다(R5 · 휴장일 모의 서버는 타임아웃이 평상시라
 * 통과로 접으면 바로 그날 가드가 0 이 된다 · 대가는 신규 진입 0 뿐 — 손절 감시 무영향).
 * ⛔ 달력·시각·시가·거래량을 보지 마라(같은 축이거나 동결값이다). ⛔ 데몬 경로에 사본 금지.
 * `deps` 는 게이트 주입용이다(기본값 = 실함수 · 가변 전역 setter 금지).
 */
export async function confirmSessionToday({
  fetchCandles = getCandles,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  delayMs = QUOTE_RETRY_DELAY_MS,
} = {}) {
  const todayYmd = kstParts().isoDate.replaceAll('-', '')
  const query = () => fetchCandles(SESSION_REF_TICKER, { period: 'D', from: todayYmd, to: todayYmd })
  let bars
  try {
    bars = await query()
  } catch (e1) {
    console.log(`[session] ${SESSION_REF_TICKER} 일봉 조회 실패 — ${delayMs}ms 뒤 1회 재시도 (${e1?.message ?? e1})`)
    await sleep(delayMs)
    try {
      bars = await query()
    } catch (e2) {
      return { verdict: 'UNKNOWN', todayYmd, error: String(e2?.message ?? e2).slice(0, 200) }
    }
  }
  return {
    verdict: sessionBarVerdict(bars, todayYmd),
    todayYmd,
    barDates: Array.isArray(bars) ? bars.map((b) => b?.date ?? null).slice(0, 5) : [],
  }
}

/** 비-LIVE 사유 본문 (R3-2) — build-plan 제외 사유와 apply-plan 거부 사유가 같은 문장을 쓴다. */
export function sessionNotConfirmedText(s) {
  if (s?.verdict === 'STALE') {
    const d = s.todayYmd
    const iso = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`
    return (
      `오늘(${iso}) 정규장 세션 미확인 — ${SESSION_REF_TICKER} 일봉에 오늘 봉 없음 ` +
      `(최신 ${s.barDates?.[0] ?? '없음'}) · 달력에 없는 휴장일일 수 있다`
    )
  }
  return `오늘 정규장 세션 확인 조회 실패 (${s?.error ?? '응답 형식 이상'})`
}

/**
 * 2단계 주문가능현금 조회 — 일시 오류에 한해 **1회만** 다시 묻는다 (후보 `BS` · 2026-10-07).
 *
 * 실측(2026-10-01): `build-plan` 이 현금 조회 타임아웃 8초 1회로 exit 1 → 그날 계획 없음 = 진입 0.
 * `getPriceRetryOnce` 의 형제다(판정 규약 동일 · `transient` 엄격 비교 · 두 번째 실패는 표식 비전파).
 * 대기가 10초인 이유: 실패가 8초 무응답 뒤에 확정되므로 서버 회복 틈을 더 주되, 두 곳
 * (`build-plan`·`apply-plan`) 모두 1회씩 재시도해도 2단계 상한 안에 끝나는 값이다(스펙 §5.3 · BG-3 이후 데몬은 08:55 에 먼저 떠 있다).
 * 로그 접두사가 `[cash-retry]` 인 이유: 두 스크립트가 공유한다.
 * `getCash` 는 **인자 없이** 부른다(`balance.mjs` §5.2 규약 — 계좌 단위 조회).
 * ⛔ 데몬 경로에 사본을 만들지 마라 — 데몬은 다음 tick·`BM` 지연 재시도가 재시도다.
 * ⛔ 실패를 추정·0·어제 값으로 메우지 마라 — 계획이 없으면 진입 0 이고 그것이 안전한 쪽이다.
 */
export const CASH_RETRY_DELAY_MS = 10_000

export async function getOrderableCashRetryOnce({
  getCash = getOrderableCash,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  delayMs = CASH_RETRY_DELAY_MS,
} = {}) {
  try {
    return await getCash()
  } catch (e1) {
    if (e1?.transient !== true) throw e1
    console.log(`[cash-retry] 주문가능현금 조회 일시 오류 — ${delayMs}ms 뒤 1회 재시도 (${e1.message})`)
  }
  await sleep(delayMs)
  try {
    return await getCash()
  } catch (e2) {
    throw new Error('재시도 후 ' + (e2?.message ?? String(e2)))
  }
}

/**
 * 제외 1건을 기록한다. **분류는 여기(push 지점)에서 코드로 붙인다** — stderr `제외:` 문자열을
 * 사후 파싱하면 문구가 바뀌는 날 조용히 오분류된다. `text` 는 기존 문구 그대로다.
 * `reasons` 가 없으면 세지 않는다(기존 4인자 `assignByPriority` 호출).
 */
export function pushSkip(skipped, reasons, code, text) {
  skipped.push(text)
  if (reasons && typeof reasons === 'object') reasons[code] = (reasons[code] ?? 0) + 1
}

/**
 * 새틀라이트 입력 (④ §7.2 · 후보 W §8) — 보유 중 종목과 **같은 계획에 이미 월간 보유로 담긴 종목**을 뺀다.
 *
 * ★ 보유를 먼저 뺀다 — 이미 든 종목이 전략 정원을 먹으면 그만큼 오늘 살 수 있는 후보가 줄어든다.
 * ★ **월간 보유 우선**(2026-10-14 사용자 판정). 같은 티커가 두 몫에 담기면 `apply-plan` 의 D-8 이
 *   **계획 전체**를 exit 1 로 거부한다(코어 포함 · 그날 신규 진입 0). KOSPI100 캐시 풀(후보 W)이 코어
 *   유니버스와 겹쳐 빈도가 오른다. 코어가 없는 날은 입력 그대로다.
 * 입력 순서를 유지한다(순서 = 배정 우선순위).
 */
export function satelliteInputsOf(inputs, held, priced, skipped, reasons) {
  const coreInPlan = new Set(priced.filter((c) => c?.capitalBucket === 'core').map((c) => String(c.ticker)))
  const out = []
  for (const c of inputs) {
    const t = String(c?.ticker ?? '')
    if (held.has(t)) {
      pushSkip(skipped, reasons, 'HELD', `${t} 보유 중`)
      continue
    }
    if (coreInPlan.has(t)) {
      pushSkip(skipped, reasons, 'CORE_SAME_PLAN', `${t} 같은 계획의 월간 보유 후보`)
      continue
    }
    out.push(c)
  }
  return out
}

/**
 * 코드별 건수 → `screening.reasons` (AV R3) — `count > 0` 만 · 건수 내림차순 · 동률은 선언 순서.
 * 정렬의 소유자는 여기 하나다(소비자는 순서대로 쓴다). 표에 없는 코드는 싣지 않는다 —
 * 그러면 `Σcount ≠ skipped` 가 되어 소비자의 폴백이 잡는다(진단 필드 하나로 계획을 잃지 않는다).
 */
export function summarizeSkipReasons(reasons) {
  return Object.keys(PLAN_SKIP_REASON)
    .filter((code) => reasons?.[code] > 0)
    .map((code) => ({ code, label: PLAN_SKIP_REASON[code], count: reasons[code] }))
    .sort((a, b) => b.count - a.count) // Array#sort 는 안정 정렬 — 동률은 선언 순서가 남는다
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
  //   매도 대금 원천 = `coreIndex.mjs::coreSellProceedsKRW`(apply-plan 과 1벌). 미지정(undefined) = 상한 없음(옛 호출) · 비수치 = 0(fail-closed).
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

// ---------------------------------------------------------------------------
// 전략 배정 (스펙 ④ §7.2) — 순수 함수
// ---------------------------------------------------------------------------

/**
 * 전략 하나의 **적격성**만 판정한다 — 후보 인자가 없다(④ §7.2 · 7회차 Z1).
 *
 * 후보를 전략에 나누는 일은 `assignByPriority` 의 정원 소진이 한다. 여기에 후보 조건을
 * 더하면 두 축이 한 함수에 섞여 다음 세션이 "후보별 배정이 이미 있다" 고 읽는다.
 * **포트폴리오 게이트(보유 수·중복보유)는 여기서 보지 않는다** — `held` Set 과 tick 시점
 * `evaluateEntry` 가 이미 소유한다.
 */
export function strategyEligible(strategy, regimeName) {
  if (!strategy || typeof strategy !== 'object') return false
  // `resolveActiveStrategies` 가 이미 거르지만 이중 방어다 — 국면 전환 사이 창에서 통과할 수 있다.
  if (strategy.active === false) return false
  if (!Array.isArray(strategy.allowed_regimes) || !strategy.allowed_regimes.includes(regimeName)) return false
  // ★ **전략별 신규 진입 정지**(④ §7.2 · 9회차 V2 · `order:`). 국면 단위 `allowNewEntry` 는
  //   활성 전략들의 **OR 집계**라 A(true)·B(false) 조합에서 참이 되고, tick 게이트는 그 값만
  //   읽는다 — 이 줄이 없으면 GUI 의 정지 스위치가 다전략을 켜는 순간 죽는다.
  //   `active === false` 와 같은 종류의 스위치이고, 하나만 존중하면 일관성이 깨진다.
  if (strategy.allow_new_entry === false) return false
  // 코어 상수는 새틀라이트 배정에 쓰지 않는다(③ 소유 · §1.5).
  if (strategy.strategy_key === CORE_STRATEGY_KEY) return false
  // 새틀라이트는 tp2 가 필수다(§7.2 X3). 사전 필터가 없어도 잘못된 계획이 통과하지는 않지만
  // (`planCandidate` 가 후보를 버린다), 그 로그는 "어느 전략이 왜 배정되지 않았는가" 를 남기지
  // 않는다 — 진단 비용 축이다.
  if (!(Number(strategy.take_profit_2_pct) > 0)) return false
  return true
}

/**
 * 새틀라이트 후보를 우선순위 순서로 전략에 배정한다 (④ §7.2 절차 4 · 불변식 3b).
 *
 * **입력 순서가 곧 우선순위다**(재정렬하지 않는다 · `conviction` 은 전 후보 'MEDIUM' 이라
 * 정렬 키가 아니다). 전략별 잔여 정원(`left`)이 배열을 실효화한다 — 정원이 없으면 첫 전략이
 * 전 후보를 가져가고 `<regime>_strategy_keys` 의 2번째 이후 원소가 매매에 도달하지 않는다.
 *
 * ⚠️ `regimeName` 은 **문자열**이다(`regimeData.regime`). 객체를 받는 것은
 *    `resolveActiveStrategies` 쪽이다 — 섞으면 전 전략이 국면 미허용으로 떨어져 매일 후보 0건이 된다.
 *
 * @param {object[]} satelliteCandidates 코어가 아닌 후보 (배정된 후보에 `strategyKey` 를 심는다)
 * @param {Array<{strategy: object, key: string}>} activeStrategies 우선순위 순서
 * @param {string} regimeName 국면 문자열
 * @param {string[]} skipped 제외 사유 수집기(호출부의 배열을 그대로 쓴다)
 * @param {object} [reasons] 사유 코드별 건수(AV · 선택 — 기존 4인자 호출은 세지 않는다)
 * @param {Map<string, number>} [heldByKey] 전략별 단기 매매 보유 수(CL R3 · `strategyHeldCount`).
 *   부재는 옛 호출 호환(=보유 0)일 뿐이다 — **운영 호출부는 반드시 넘긴다**(`G-CL4`).
 */
export function assignByPriority(satelliteCandidates, activeStrategies, regimeName, skipped, reasons, heldByKey) {
  const list = Array.isArray(activeStrategies) ? activeStrategies : []
  // CL R1·R3 — 정원 = 그 전략 **동시 보유** 상한이라 오늘 잔여 = 정원 − 보유. 손상 정원은 0 자리(fail-closed ·
  //   ⛔ 숫자 세탁 금지 — 손편집 `"3"` 을 3 으로 받지 않는다). 판독·계수 원천은 `engine/state.mjs` 두 함수뿐이다.
  const left = new Map(
    list.map((x) => [x.key, Math.max(0, (strategyCapacity(x.strategy) ?? 0) - (heldByKey?.get(x.key) ?? 0))]),
  )
  const assigned = []
  for (const c of satelliteCandidates ?? []) {
    let placed = null
    let condFail = 0 // §7 후보 조건으로 떨어진 전략 수 — 배정 실패 사유를 정원·적격성과 가른다
    for (const x of list) {
      if ((left.get(x.key) ?? 0) <= 0) continue // 정원 소진 → 다음 전략으로
      if (!strategyEligible(x.strategy, regimeName)) continue
      // ⑤ S3 — 전략별 후보 조건 (§7). **정원·적격성 검사 뒤**에 온다: 조건 불충족은 그 전략의
      //   정원을 소진시키지 않고 다음 전략으로 넘어간다(G-D14). 규칙이 없는 전략(`default-*` 등)은
      //   `matchesCandidate` 가 true 를 반환한다 — ⑤ 이전 동작 그대로다.
      // ⚠️ **`x.key` 를 넘긴다 — `x.strategy.strategy_key` 가 아니다.** 정원(`left`)·
      //   `c.strategyKey`·포지션·rollover 가 전부 `x.key` 축이라, 손편집된 `strategies.json` 에서
      //   맵 키 ≠ 내부 `strategy_key` 면 진입 조건만 조용히 사라진다(fail-open · S3 리뷰 권고).
      if (!matchesCandidate(c, x.key)) {
        condFail += 1
        continue
      }
      placed = x
      break
    }
    if (!placed) {
      // 사유를 갈라 적는다 — 전략이 §7 조건으로 영구 0건이 되는 상태가 로그에서 구분돼야 한다(S3 리뷰 권고).
      // ★ `list.length > 0` 필수 — 활성 전략 0개면 `0 === 0` 이 참이 되어 "조건 불충족" 거짓 라벨이 붙는다(AV R1).
      const code = list.length > 0 && condFail === list.length ? 'STRATEGY_CONDITION' : 'STRATEGY_UNASSIGNED'
      pushSkip(skipped, reasons, code,
        `${c?.ticker ?? ''} 활성 전략 ${list.length}개 배정 실패 — ` +
          `정원 소진/미적격 ${list.length - condFail}개 · 후보 조건 불충족 ${condFail}개 (§7)`
      )
      continue
    }
    c.strategyKey = placed.key
    left.set(placed.key, left.get(placed.key) - 1)
    assigned.push(c)
  }
  return assigned
}

/**
 * 새틀라이트 배정과 검사를 한 바퀴로 돈다 (후보 CQ R1·R4).
 *
 * 정원은 후보가 **검사를 통과한 뒤에만** 찬다 — 일괄 배정 뒤 검사하던 옛 순서는 상태·재무로 빠질 후보가
 * 정원을 먼저 가져가 뒤 후보를 `STRATEGY_UNASSIGNED` 로 떨궜다(2026-10-21 하락장 정원 2 → 계획 0).
 * 배정·사유 코드는 `assignByPriority` 가 그대로 소유한다(후보 1건씩 · 그 순간의 점유로).
 * ⛔ 점유 차감을 `tryPlan` 앞으로 옮기지 마라(`G-CQ1` 역주입 대상) · ⛔ `slots`(국면 상한)와 정원을 합치지 마라.
 *
 * @param {Map<string, number>} [heldByKey] 전략별 보유 수(CL R3) — 점유의 초깃값(사본 · 원본 무접촉)
 * @param {number} slots 단기 매매 빈 슬롯(`satSlots`)
 * @param {(c: object) => Promise<object|null>} tryPlan 검사 본문 — 계획 후보 또는 `null`(탈락 · 사유는 스스로 남긴다)
 */
export async function fillSatellites(inputs, activeStrategies, regimeName, skipped, reasons, heldByKey, slots, tryPlan) {
  const occupied = new Map(heldByKey ?? [])
  const out = []
  for (const input of inputs ?? []) {
    if (out.length >= slots) break
    const [c] = assignByPriority([input], activeStrategies, regimeName, skipped, reasons, occupied)
    if (!c) continue
    const planned = await tryPlan(c)
    if (!planned) continue
    out.push(planned)
    occupied.set(c.strategyKey, (occupied.get(c.strategyKey) ?? 0) + 1)
  }
  return out
}

/**
 * DN-8 R7-3 · EI §12.4-3 — 단기 매매 입력 흐름. 별도 흐름(주도주 L1 판정 파일 · EI 신호 파일)은 **자기 키 항목만**,
 * 1단계 입력은 **별도 흐름 키를 뺀 목록**으로 돈다.
 * ⛔ 한 목록으로 합치지 마라 — 규칙 없는 사용자 정의 전략(fail-open · `G-D13`)이 앞에 있으면 별도 흐름 종목을 가져간다.
 * 순서 = 각 흐름 키(1단계 흐름은 별도 흐름 키가 아닌 첫 원소)가 매핑 배열에서 처음 나오는 인덱스 오름차순 · 없는 키는 맨 뒤
 * (안정 정렬 · 기본 순서 1단계 → L1 → EI) — EI 가 없으면 옛 D7(L1 이 첫 원소면 L1 먼저) 과 비트 동일.
 * 뒤 흐름의 슬롯 = `slots − 앞 흐름 채택 수`(국면 단기 슬롯 공유) · 전략 정원은 각 흐름이 `strategyCapacity` 로 따로 소진한다.
 * 뒤 흐름은 앞 흐름이 담은 티커를 뺀다(같은 종목이 두 후보로 예산을 이중으로 받지 않게 · 기록은 `STRATEGY_UNASSIGNED`).
 */
export async function fillSatelliteFlows({ leaderInputs, eiInputs, stage1Inputs, activeStrategies, regimeName, skipped, reasons, heldByKey, slots, tryPlan }) {
  const list = Array.isArray(activeStrategies) ? activeStrategies : []
  const separate = { [LEADER_L1_KEY]: leaderInputs ?? [], [EI_KEY]: eiInputs ?? [] }
  const isSeparate = (k) => Object.hasOwn(separate, k)
  const flows = [
    [list.filter((x) => !isSeparate(x.key)), stage1Inputs ?? [], list.findIndex((x) => !isSeparate(x.key))],
    ...Object.entries(separate).map(([k, inputs]) => [list.filter((x) => x.key === k), inputs, list.findIndex((x) => x.key === k)]),
  ]
  const firstAt = (i) => (i < 0 ? Infinity : i)
  flows.sort((a, b) => firstAt(a[2]) - firstAt(b[2]))
  const out = []
  for (const [strategiesOfFlow, inputs] of flows) {
    if (inputs.length === 0) continue
    const fresh = []
    for (const c of inputs) {
      if (out.some((o) => String(o.ticker) === String(c?.ticker))) {
        pushSkip(skipped, reasons, 'STRATEGY_UNASSIGNED', `${c?.ticker ?? ''} 같은 계획에 다른 전략 후보로 이미 담김`)
      } else fresh.push(c)
    }
    out.push(...(await fillSatellites(fresh, strategiesOfFlow, regimeName, skipped, reasons, heldByKey, slots - out.length, tryPlan)))
  }
  return out
}

/**
 * 활성 전략별 단기 매매 보유 수 (CL R3-1·R3-4). stderr 진단만 낸다(계획 파일·텔레그램 아님).
 * `strategies` 가 객체가 아니면 빈 맵 — 그때는 활성 전략도 0개다(`resolveActiveStrategies`).
 */
function strategyHeldByKey(holdings, activeStrategies, strategies) {
  const map = new Map()
  if (!strategies || typeof strategies !== 'object') return map
  const list = Array.isArray(activeStrategies) ? activeStrategies : []
  for (const x of list) {
    const h = strategyHeldCount(holdings, x.key, strategies)
    map.set(x.key, h)
    if (h > 0) {
      const cap = strategyCapacity(x.strategy) ?? 0
      process.stderr.write(`전략 ${x.key} 정원 ${cap} · 보유 ${h} → 오늘 잔여 ${Math.max(0, cap - h)}\n`)
    }
  }
  const unknown = (Array.isArray(holdings) ? holdings : []).filter(
    (p) => positionBucket(p) === 'satellite' && isUnattributed(p, strategies),
  )
  if (unknown.length > 0) {
    process.stderr.write(
      `⚠️ 전략 귀속 불명 단기 보유 ${unknown.length}건(${unknown.map((p) => p?.ticker).join(',')}) — ` +
        `모든 전략 정원에서 ${unknown.length}씩 차감\n`,
    )
  }
  return map
}

/**
 * 실효 부등식 경고 (④ §7.2 · 8회차 W3 · 10회차 Q1) — **계획을 막지 않는다.**
 *
 * 앞선 전략들의 정원 합이 국면 상한을 채우면 뒤 전략에 배정된 후보는 `allocateCandidates` 가
 * 전부 잘라낸다 — 정원만으로는 배열이 실효화되지 않는 구간이다. 출하 기본값(정원 5 · 상한 5)이
 * 정확히 그 상태라 사용자가 2번째 전략을 추가하는 순간이 이 경고가 의미를 갖는 시점이다.
 *
 * @returns {string|null} 경고 문구 (stderr 전용 · `plan.warnings[]` 가 아니다 — code 화이트리스트는 ② 소유)
 */
export function effectiveQuotaWarning(activeStrategies, regimeMaxPositions, regimeName) {
  const list = Array.isArray(activeStrategies) ? activeStrategies : []
  if (list.length < 2 || !Number.isFinite(regimeMaxPositions)) return null
  let sum = 0
  for (let i = 0; i < list.length - 1; i++) {
    sum += Number(list[i].strategy?.max_positions) || 0
    if (sum >= regimeMaxPositions) {
      return (
        `⚠️ 국면 ${regimeName} · 앞선 전략 정원 합 ${sum} ≥ 국면 상한 ${regimeMaxPositions} — ` +
        `${i + 2}번째 이후 전략에 배정된 후보는 전부 잘린다 (GUI 에서 정원 또는 국면 상한을 조정하라)`
      )
    }
  }
  return null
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

  // 0) pid lock — 데몬·재배치가 돌고 있으면 편성하지 않는다 (스펙 ② §5.1-0).
  //
  //    ★ KIS limiter 는 **프로세스 단위**다. 겹치면 두 프로세스의 예산이 합쳐져 실호출이 한도를
  //      넘고(`EGW00201`) → 데몬이 그 tick 의 시세를 못 받아 **손절 판정을 조용히 유실**한다.
  //      막는 대상은 수십 초짜리 편성이고 대가는 하루치 손절 감시다 — 그래서 여기서 멈춘다.
  //    ★ 판독 소유자는 `engine/daemonPid.mjs` 하나다 (CLAUDE.md 확정 결정 · 사본 금지).
  //      stale 은 그 모듈이 이미 무시한다(pid 생존 확인 + 재배치 락 나이 10분 상한).
  //    ★ ③ §0.4 — read-only 검사에서 **write-then-check 락**으로 바꿨다. 자기 pid 를 먼저 쓰고
  //      상대를 확인해야 두 축이 "상대가 없다" 고 동시에 판단하는 창이 사라진다. 락은 15분
  //      상한(진행 중 touch · ③ §0.4.1)이고, **데몬·재배치는 이 락을 보지 않는다** —
  //      그 방향의 fail-closed 는 하루치 손절 감시를 잃는 오답이다(③ §0.4 안 A).
  //    BG-2 규칙 28 — KIS 한도 임대(guest)로 도는 장전 브리핑 자식만 데몬 거부를 면제한다(칸을 나눠 쓰므로
  //    손절 감시 시세가 밀리지 않는다). 그 밖의 실행은 오늘처럼 거부.
  try {
    acquireBuildPlanLock({ allowDaemon: limiterRole() === 'guest' })
  } catch (e) {
    process.stderr.write(`${e.message}\n`)
    process.exit(1)
  }

  // 0-1) 로컬 SSOT 시딩 (Z-2). 이 경로는 `strategies.json` 을 **읽기만** 해서, 스키마가 늘어난
  //      배포 뒤 데몬이 한 번도 안 뜬 아침이면 `apply-plan` §8.2 FK 가 그날 계획을 통째로 거부했다.
  //      ★ **락 안쪽**이어야 한다 — 밖이면 데몬과 동시 쓰기가 열린다.
  //      ★ 채울 것이 0 이면 쓰지도 출력하지도 않는다. 쓰기 오류는 잡지 않는다 —
  //        상태 파일을 못 쓰는 환경은 계획 파일도 못 쓴다(main().catch → exit 1 · fail-closed).
  ensureLocalSeed((m) => process.stderr.write(`⚠️ [시딩] ${m}\n`))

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

  const positionsData = readJSON(positionsPath(dryRun))
  const holdings = positionsData?.positions ?? []
  const draftPath = statePath(`plan-draft-${today}.json`)

  // 활성 전략 **목록** — 모든 후보가 반드시 `strategyKey` 를 갖는다(§4.3 · apply-plan 이
  // 누락을 거부한다). 배열 순서가 곧 우선순위이고(④ §7.2), 후보별 배정은 정원 소진이 한다.
  // 넘기는 것은 **객체**(`regimeData`)다 — 문자열(`regime`)을 넘기면 국면 매핑이 통째로
  // 실패해 전 전략이 미허용으로 떨어지고 매일 후보 0건이 된다(조용한 진입 정지).
  const settings = loadSettings()
  const strategies = loadStrategies()
  const active = resolveActiveStrategies(regimeData, settings, strategies)
  for (const w of active.warnings) process.stderr.write(`⚠️ ${w}\n`)
  const activeStrategies = active.list

  // 2) 기준자산 — 예산의 분모이자 `capitalPlan` 의 분모. 조회 실패는 추측으로 메우지 않는다.
  //
  //    ★ **DOWNTREND·빈 슬롯 게이트보다 앞에 둔다.** 계획의 `capitalPlan` 은 후보 0건인 날에도
  //      필수라(§4.3) `baseEquityKRW` 없이는 스키마를 채울 수 없다. 그 대가로 진입 금지일에도
  //      잔고 조회 1건이 나가지만, pid lock(§5.1-0)이 데몬 부재를 이미 확인했으므로 rate 경합은
  //      없다. 조회가 실패하면 계획 파일을 만들지 않는다 — 없는 계획은 진입 0건이라 안전 방향이다.
  let orderableCash
  try {
    ;({ orderableCash } = await getOrderableCashRetryOnce())
  } catch (e) {
    process.stderr.write(`주문가능현금 조회 실패 — 계획을 만들지 않는다: ${e.message}\n`)
    process.exit(1)
  }
  const baseEquityKRW = baseEquityOf(orderableCash, holdings)
  const holdingsValue = baseEquityKRW - orderableCash // 아래 stderr 표시 전용

  // 3) 자금 구조 — 코어 예약(시가 기준) → 두 몫 → 상한 (§11-B · §2.2)
  const coreReserve = await computeCoreReservedByHoldings(positionsData)
  const warnings = [...coreReserve.warnings]
  const pcts = capitalPcts(settings)
  if (pcts.warning) process.stderr.write(`⚠️ ${pcts.warning}\n`)

  let capitalPlan
  try {
    capitalPlan = computeCapitalPlan({
      baseEquityKRW,
      corePct: pcts.corePct,
      satellitePct: pcts.satellitePct,
      unsetFallback: pcts.unsetFallback,
      regimeMultiplier: regimeMultiplierFor(regime),
      // ④ §6.3 — 원천은 `settings.<regime>_max_positions` 다(`resolveActiveStrategies` 가 같은
      // 접두사 매핑으로 이미 읽어 둔 값 · 판독 사본을 만들지 않는다).
      // ⚠️ `Number(...) || 0` 로 **세탁하지 않는다**(11회차 T1 · `money:`). 문자열 "150" 을
      //    숫자로 만들면 `loadSettings` 가 손상값을 흘려보낸 결정이 무의미해지고
      //    `apply-plan` 의 `intIn(0,100)` 이 잡을 기회가 사라진다. 그대로 스냅샷에 싣는다.
      regimeMaxPositions: active.regimeMaxPositions,
      coreMaxPositions: settings?.core_max_positions,
      regimeExposurePct: active.regimeExposurePct,
      coreReservedByHoldings: coreReserve.coreReservedByHoldings,
      coreCycleSkipped: coreReserve.coreCycleSkipped,
    })
  } catch (e) {
    process.stderr.write(`자금 계획을 만들 수 없다 — ${e.message}\n`)
    process.exit(1)
  }

  const nowIso = new Date().toISOString()
  if (capitalPlan.unsetFallback) {
    warnings.push({
      code: 'SETTINGS_UNSET',
      severity: 'info',
      message: '코어/새틀라이트 비율 미설정 — 전 자금을 새틀라이트로 편성한다',
      at: nowIso,
    })
  }
  // 상한 자체가 0 인 미설정 모드에서는 이 경고가 무의미하다 — "예약이 상한을 채웠다" 는
  // 사실을 말하는 코드이므로 상한이 있을 때만 낸다(§4.3-D). 사이클 skip 도 제외한다 —
  // 그때 여유가 0 인 이유는 예약이 아니라 시세 실패이고, CORE_CYCLE_SKIPPED 가 이미 말한다.
  if (
    !capitalPlan.coreCycleSkipped &&
    capitalPlan.coreExposureCapKRW > 0 &&
    capitalPlan.coreNewEntryCapKRW === 0
  ) {
    warnings.push({
      code: 'CORE_NEW_ENTRY_BLOCKED',
      severity: 'warn',
      message: '코어 예약이 상한을 채웠다 — 신규 코어 편성 여유 없음',
      at: nowIso,
    })
  }

  // 월중 배율 계측 (③ §9.2 · D-9). 왕복 상한 없이 배율을 켰으므로 실측 로그가 상한
  // 필요성을 판단할 **유일한 근거**다. 같은 배율이 이어지면 기록하지 않는다.
  appendMonthlyTrackLog({ kind: 'transition', to: capitalPlan.regimeMultiplier, regime })

  // ③ §4.1 — 코어 후보가 실릴 때만 채워진다(코어 0건이면 apply-plan 이 선택 필드로 본다).
  let coreScoring = null

  const planShell = () => ({
    asOfDate: today,
    regime,
    generatedAt: kstNowIso(),
    cashKRW: orderableCash,
    capitalPlan,
    ...(coreScoring ? { coreScoring } : {}),
    warnings,
  })

  const emptyPlan = (reason) => {
    process.stderr.write(`신규 진입 없음 — ${reason}\n`)
    writeJSON(draftPath, { ...planShell(), candidates: [], buildNote: reason })
    console.log(`✅ 초안 저장(후보 0건): ${draftPath}`)
  }

  // 4) 신규 진입 금지 국면 — 계획 파일 자체는 만든다
  //    CN R6 (P3) · CN-4 — DOWNTREND 는 하락장 매핑에 활성 전략이 있을 때(R1 목록 ≥ 1 · 허용 목록 ∩ 매핑)만 진행한다. 그때는
  //    `params.allowNewEntry`(국면 표 · DOWNTREND 에서 계속 false)를 보지 않는다 — 예외는 국면 표가
  //    아니라 전략 축에서 연다. 목록·상한(2)·노출(20)은 `resolveActiveStrategies` 가 이미 상수로 냈다.
  //    비활성이면 현행과 같은 빈 계획(같은 문구) · 비-DOWNTREND 경로는 그대로다.
  //    EF R2-1 — 예외가 없는 하락장 날은 빈 계획으로 끝내지 않고 **월간 트랙만** 돈다(`coreOnly` · 단기 슬롯 0 ·
  //    후보 파일 판독 0). 월간 보유 재조정은 국면 무관이다(재조정일이 아니면 아래 6.6 이 빈 계획으로 끝낸다).
  //    ⛔ `coreOnly` 날 단기·L1 후보를 담지 마라 — 운영규칙 3 은 단기 몫에 그대로다.
  const downtrendException = regime === 'DOWNTREND' && activeStrategies.length > 0
  const coreOnly = regime === 'DOWNTREND' && !downtrendException
  if (!coreOnly && !downtrendException && params.allowNewEntry !== true) {
    emptyPlan(`국면 ${regime} (allowNewEntry=${params.allowNewEntry})`)
    return
  }
  //    EF R3-2 · 리뷰 차단 2 — 하락장 매핑 판독에 경고가 있으면 데몬은 fail-closed(재조정 매수 면제 없음 · `currentRegimeParams`)다.
  //    여기서 재조정을 담으면 데몬이 **매도만** 내고(`coreSellItems` 는 국면 무관) 매수는 막혀, 스냅샷은 소비된 채 그 달이 반쪽이 된다.
  //    판정 축을 데몬과 같게 맞춘다 — 빈 계획 · 소비 없음 → 1~5 재시도 창이 다음 거래일 다시 연다. ⛔ 이 조건을 지우지 마라.
  if (coreOnly && active.warnings.length > 0) {
    emptyPlan(`국면 DOWNTREND — 하락장 매핑 경고가 있어 월간 보유 재조정을 보류한다(다음 거래일 재시도): ${active.warnings.join(' · ')}`)
    return
  }

  // 5) 활성 전략 키가 없으면 후보를 만들지 않는다 — `strategyKey` 는 필수 필드라(§7-B)
  //    채우지 못한 후보는 apply-plan 이 계획 **전체**를 거부한다. 여기서 0건으로 끝내는 편이
  //    같은 결과에 더 조용하다. (DOWNTREND 비활성은 위 게이트에서 이미 끝난다.)
  if (!coreOnly && activeStrategies.length === 0) {
    emptyPlan(`활성 전략 키 없음 (국면 ${regime}) — state/settings.json·strategies.json 확인`)
    return
  }
  // 실효 부등식 경고 (④ §7.2) — 계획을 막지 않는다. 단일 전략 사용자는 대상이 아니다.
  const quotaWarn = coreOnly ? null : effectiveQuotaWarning(activeStrategies, capitalPlan.regimeMaxPositions, regime)
  if (quotaWarn) process.stderr.write(quotaWarn + '\n')

  // 6) 빈 슬롯 — 몫별 (BY R3 · R3b). 국면 상한의 원천은 `capitalPlan` 스냅샷(= settings 원값)이고
  //    regime.json 의 옛 상수는 여기서 쓰지 않는다 — 같은 값이 allocateCandidates·apply-plan·데몬으로
  //    간다. 두 몫이 다 막혔을 때만 끝낸다(월간 보유는 예산이 있어야 자리다).
  const slots = freeSlots({
    regimeMaxPositions: capitalPlan.regimeMaxPositions,
    coreMaxPositions: capitalPlan.coreMaxPositions,
    holdings,
  })
  const { coreSlots, satHeld, coreHeld } = slots
  const satSlots = coreOnly ? 0 : slots.satSlots // EF R2-1 — 하락장 월간 트랙 전용 날은 단기 슬롯 0
  // DN-3 C-2 — 월간 보유 재조정은 빈 슬롯이 아니라 스냅샷이 연다(목표 밖 보유를 팔고 목표 비중으로 맞춘다 ·
  //   보유가 상한을 채워도 돈다). 그래서 단기 매매 슬롯이 0 이면 스냅샷을 본 뒤에 끝낸다(아래 6.6).
  const slotsFullText = coreOnly
    ? `국면 DOWNTREND — 단기 매매 신규 진입 금지 · 월간 보유 재조정일 아님`
    : `빈 슬롯 없음 (단기 매매 상한 ${capitalPlan.regimeMaxPositions} / 보유 ${satHeld} · ` +
    `월간 보유 상한 ${capitalPlan.coreMaxPositions} / 보유 ${coreHeld})`
  if (!(satSlots > 0) && !(capitalPlan.coreBudgetKRW > 0)) {
    emptyPlan(slotsFullText)
    return
  }

  // 6.5) 월간 트랙 (③ §7.2.B 단계 B) — **스냅샷을 읽기만 한다. KIS 호출 0회.**
  //
  //      ★ 5회차에 무거운 KIS 축(마스터·재무 34.6분·팩터)이 **장후**(`core-monthly.mjs`)로
  //        갔다. 여기 남겨 두면 데몬 자동 START(`AUTO_START_TIMES`)와 겹쳐 개장 직후 손절 감시 시세가
  //        `EGW00201` 로 밀린다(리뷰 차단 B4). 팩터 스냅샷은 월 단위 산출물이라 전날 저녁
  //        값과 당일 아침 값이 같다 — 최신성 요건이 걸리지 않는다.
  //      ★ **DOWNTREND·활성 전략·빈 슬롯 게이트 뒤에 그대로 둔다.** 진입이 없는 날에는
  //        `consumedOnDate` 를 찍지 않아야 국면이 풀린 날 그 달의 코어를 편성할 수 있다(§7.2.B).
  //      EF R1·R2-2 — 월간 보유 재조정은 **국면 무관**이다(2026-11-17 사용자 승인 · EB V2). 하락장 날·하락장 예외일에도
  //      스냅샷을 읽는다 — 옛 CN R6-2 ⓒ(예외일 월간 트랙 진입 금지)를 이 스펙이 대체했다. 재조정일 판정(1~5번째 거래일 ·
  //      미소비)·소비 표기 소유자(apply-plan)는 그대로다. ⛔ 국면 조건을 다시 넣지 마라(재조정 없는 달 16~24/35 로 돌아간다).
  const monthly = loadCoreSnapshot()
  warnings.push(...monthly.warnings)
  if (monthly.forcedRebalance) {
    // ③ §4.1 신설 필드. apply-plan 이 이 값 ↔ CORE_FORCED_REBALANCE warning 을 양방향으로 본다.
    capitalPlan.forcedRebalance = true
  }
  // 6.6) 후보 CA R5 의 편성 보류(탈락 보유가 남은 날 신규 월간 보유를 열지 않는다)는 DN-3 C-2 가 흡수했다 —
  //      재조정이 같은 계획에서 탈락분을 목표 0주로 팔고, 데몬이 **매도 체결 확인 뒤에만** 매수한다(`coreSellsOutstanding`).
  if (!(satSlots > 0) && monthly.top.length === 0) {
    emptyPlan(slotsFullText)
    return
  }

  // EF R2-1 — 하락장 월간 트랙 전용 날은 1단계 후보 파일을 읽지 않는다(단기 후보 0 · screen-candidates 는 빈 파일을 낸다).
  const raw = coreOnly ? { candidates: [] } : readJSON(candPath)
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

  process.stderr.write(
    `기준자산 ${baseEquityKRW.toLocaleString('ko-KR')}원 ` +
      `(주문가능 ${orderableCash.toLocaleString('ko-KR')} + 보유 ${holdingsValue.toLocaleString('ko-KR')}) · ` +
      `빈 슬롯 단기 ${satSlots} · 월간 ${coreSlots} · 코어 ${capitalPlan.coreBudgetKRW.toLocaleString('ko-KR')} / ` +
      `새틀라이트 ${capitalPlan.satelliteBudgetKRW.toLocaleString('ko-KR')}원` +
      `${capitalPlan.unsetFallback ? ' (미설정 — 전액 새틀라이트)' : ''}\n`,
  )

  // 6.9) 후보 K — 공시 조회를 **발사만** 하고 첫 판정 직전에 기다린다(R2 · 던지지 않는다 · KIS·limiter 무관).
  //      대상은 코어·단기 매매 입력 합집합(Q4) — 시장 전체 날짜 조회라 티커 수가 호출 수를 바꾸지 않는다.
  //      ponytail: 발사 시점이 후보 파일 판독 뒤라 앞선 KIS 작업(현금·코어 예약)과는 겹치지 않는다 — 필요하면 판독을 앞당긴다.
  const dartP = fetchDisclosureFlags({
    tickers: [...monthly.top.map((s) => String(s.ticker)), ...inputs.map((c) => String(c?.ticker ?? ''))],
    today,
  })
  let dart = null
  const dartExcluded = [] // R5-2 알림 줄 — 실제로 뺀 후보만
  // skipped·reasons 는 아래에서 선언되지만 이 함수는 그 뒤에만 불린다.
  const disclosureFlag = async (ticker, name, tag = '') => {
    dart ??= await dartP
    const f = dart.flagged.get(ticker)
    // 코어에서 빠진 종목이 단기 매매 입력에도 있으면 두 번 판정된다 — 알림·제외 건수는 종목당 1회.
    if (f && !dartExcluded.some((e) => e.ticker === ticker)) {
      dartExcluded.push({ ticker, name, reportName: f.reportName })
      pushSkip(skipped, reasons, 'DISCLOSURE_EXCLUDED', `${ticker} ${tag}${f.reportName} (${f.rceptDt})`)
    }
    return f ?? null
  }

  // 7) 입력 순서를 우선순위로 본다 — 재정렬하지 않는다
  const held = new Set(holdings.map((p) => String(p.ticker)))
  const priced = []
  const skipped = []
  const reasons = {} // AV — 사유 코드별 건수(`pushSkip` 이 센다 · 판정에는 쓰지 않는다)
  // BA R3 — 오늘 정규장 세션 확인. **첫 시세 조회 직전에 한 번만** 묻는다(지연 판정) — 시세를 조회할
  //   후보가 0건인 날은 KIS +0 이고, 코어·새틀라이트 두 루프가 같은 결과 하나를 본다(한 곳만 막으면
  //   코어가 뚫린다). 비-LIVE(STALE·UNKNOWN 둘 다)면 남은 후보 전부 `SESSION_NOT_CONFIRMED` · 시세 조회 0.
  let session = null
  const sessionLive = async () => {
    session ??= await confirmSessionToday()
    return session.verdict === 'LIVE'
  }

  // 7-C) 월간 보유 재조정 (DN-3 C-2 · ③ §4.1~4.5) — 새틀라이트보다 **먼저** 담는다(입력 순서 = 우선순위).
  //      스냅샷이 열린 날(1~5번째 거래일 중 미소비 첫날 · 국면 무관 · EF · `loadCoreSnapshot` 이 판정) **전 종목**을 목표 비중으로 맞춘다:
  //      목표 = 시총 상위 N(`settings.core_max_positions`) · 시총가중 · 종목당 20% 상한(`coreTargetWeights` 1벌) ·
  //      목표 수량 = floor(코어 상한 × 비중 ÷ 당일 시가). 보유 > 목표 → 매도(전량·부분 · 데몬이 `coreRebalance.items` 로 판다) ·
  //      보유 < 목표 → 매수 후보(`rebalance` 수량 · 데몬이 매도 체결 확인 뒤에만 산다). 목표 밖 보유(옛 팩터 종목 포함)는 목표 0주다.
  //      - 기준가 = **당일 시가**(`quoteIsLive` 통과 시세만 · 모르면 그 종목은 그 달 거래 없음 — 폴백 금지).
  //      - 매수 쪽만 게이트를 지난다(공시 K · 상태 · 진입 창 ±5% · 재무 D · CS) — 걸리면 보유는 그대로(목표 = 보유), 신규는 제외.
  //        매도는 게이트를 보지 않는다(팔 수 있었던 것을 못 팔게 하지 않는다).
  //      - 1주 미만(목표 0주)인 목표 종목: 보유가 없으면 제외 + 사유 · 보유가 있으면 0주로 매도(수량 조정으로 메우지 않는다).
  //      - 코어 사이클 skip(보유 시세 실패)·상한 0·상한 손상이면 들어가지 않는다(fail-closed · 코어 0건).
  //      ★ 소비 표기는 여기서 찍지 않는다(③ §7.3.2 · 소유자는 apply-plan) — `coreScoring` 은 시세가 확정된 항목이 1건 이상일 때만 싣는다.
  const coreItems = []
  let coreHeldUnpriced = []
  const coreTargets = coreTargetWeights(monthly.top, capitalPlan.coreMaxPositions)
  if (monthly.top.length > 0 && coreTargets === null) {
    pushSkip(skipped, reasons, 'CORE_REBALANCE_SKIP', `월간 보유 목표 산출 불가 — 상한 ${capitalPlan.coreMaxPositions} · 스냅샷 순위·시총 손상`)
  }
  if (coreTargets !== null && capitalPlan.coreExposureCapKRW > 0 && !capitalPlan.coreCycleSkipped) {
    if (Number.isInteger(capitalPlan.coreMaxPositions) && capitalPlan.coreMaxPositions < TOP_N) {
      process.stderr.write(`ℹ️ 월간 보유 상한 ${capitalPlan.coreMaxPositions} — 시총 상위 ${capitalPlan.coreMaxPositions}종목만 목표로 잡는다(전체 ${TOP_N} · GUI 전략 탭)\n`)
    }
    const coreHoldings = holdings.filter((p) => positionBucket(p) === 'core')
    const targetBy = new Map(coreTargets.map((t) => [t.ticker, t]))
    const names = [...new Set([...coreTargets.map((t) => t.ticker), ...coreHoldings.map((p) => String(p.ticker))])]
    for (const ticker of names) {
      const t = targetBy.get(ticker) ?? null
      const mine = coreHoldings.filter((p) => String(p.ticker) === ticker)
      const h = mine[0] ?? null
      // 이름은 표시 전용 — 스냅샷(KRX)·보유 기록 둘 다 없으면 티커(apply-plan 이 이름 누락을 계획 전체 거부한다 · 지어낸 이름 금지).
      const name = t?.name || h?.name || ticker
      if (mine.length > 1) {
        pushSkip(skipped, reasons, 'CORE_REBALANCE_SKIP', `${ticker} 월간 보유 포지션 ${mine.length}건 — 재조정 생략(보유 기록 확인)`)
        continue
      }
      if (h && !(Number.isInteger(h.qty) && h.qty > 0)) {
        pushSkip(skipped, reasons, 'CORE_REBALANCE_SKIP', `${ticker} 월간 보유 수량 이상 (${h.qty}) — 재조정 생략`)
        continue
      }
      if (h?.pendingOrder) {
        pushSkip(skipped, reasons, 'CORE_REBALANCE_SKIP', `${ticker} 미체결 주문 중 — 이번 달 재조정 생략`)
        continue
      }
      if (!h && held.has(ticker)) {
        // D-8 — 같은 종목이 두 몫에 있으면 노출이 이중 계상된다(apply-plan 이 계획 전체를 거부하는 조합).
        pushSkip(skipped, reasons, 'HELD', `${ticker} 단기 매매로 보유 중 — 월간 보유 편입 생략`)
        continue
      }
      // 후보 K R4-3 — 신규 편입은 시세 조회 전에 본다(KIS 1건 절약 · 맨 앞). 보유 종목은 매수 방향일 때만 아래에서 본다(매도를 막지 않는다).
      if (!h && (await disclosureFlag(ticker, name, '코어 '))) continue
      if (!(await sessionLive())) {
        pushSkip(skipped, reasons, 'SESSION_NOT_CONFIRMED', `${ticker} 코어 ${sessionNotConfirmedText(session)}`)
        continue
      }
      let q
      try {
        q = await getPriceRetryOnce(ticker)
      } catch (e) {
        pushSkip(skipped, reasons, 'QUOTE_FETCH_FAILED', `${ticker} 코어 시세 조회 실패 (${e.message})`)
        continue
      }
      // AG §2.4 — 오늘 정규장 체결이 있는 시세만 계획으로 흘려보낸다. 시가가 곧 재조정 기준가다.
      if (!quoteIsLive(q)) {
        pushSkip(skipped, reasons, 'QUOTE_NOT_LIVE', `${ticker} 코어 시가 미형성 — 정규장 체결 전 시세 (open=${q.open})`)
        continue
      }
      if (!priceIsSane(q.price, q.previousClose)) {
        pushSkip(skipped, reasons, 'PRICE_INSANE', `${ticker} 코어 가격 이상치 (price=${q.price}, prev=${q.previousClose})`)
        continue
      }
      const refPrice = Number(q.open)
      const weight = t ? t.weight : 0
      const baseQty = h ? h.qty : 0
      const targetQty = coreTargetQty(capitalPlan.coreExposureCapKRW, weight, refPrice)
      if (targetQty === null) {
        pushSkip(skipped, reasons, 'CORE_REBALANCE_SKIP', `${ticker} 목표 수량 산출 불가 (비중 ${weight} · 시가 ${refPrice})`)
        continue
      }
      if (!h && targetQty < 1) {
        pushSkip(skipped, reasons, 'BUDGET_BELOW_ONE_SHARE', `${ticker} 코어 목표 ${Math.floor(capitalPlan.coreExposureCapKRW * weight)}원으로 시가(${refPrice}원) 1주도 못 산다`)
        continue
      }
      const item = { ticker, name, weight, rank: t?.rank ?? null, refPrice, baseQty, targetQty }
      if (targetQty > baseQty) {
        // 매수 방향 게이트 — 하나라도 걸리면 보유는 그대로(목표 = 보유 · `buyBlocked`), 신규는 제외.
        const block = async () => {
          if (h && (await disclosureFlag(ticker, name, '코어 '))) return 'DART'
          const bad = screenStatus(q.status)
          if (bad) {
            pushSkip(skipped, reasons, 'STATUS_EXCLUDED', `${ticker} ${bad}`)
            return 'STATUS_EXCLUDED'
          }
          const prev = Number(q.previousClose)
          if (!Number.isFinite(prev) || prev <= 0) {
            pushSkip(skipped, reasons, 'PREV_CLOSE_MISSING', `${ticker} 전일 종가 없음 (${q.previousClose})`)
            return 'PREV_CLOSE_MISSING'
          }
          const r = planCoreCandidate({
            ticker,
            name,
            market: resolveMarket(q.status?.marketName),
            ref: prev,
            refPrice,
            baseQty,
            targetQty,
            weight,
            rank: t.rank,
            floorTick: floorToTick,
            ceilTick: ceilToTick,
          })
          if (!r.ok) {
            pushSkip(skipped, reasons, r.code ?? 'PLAN_REJECTED', `${ticker} 코어 ${r.reason}`)
            return r.code ?? 'PLAN_REJECTED'
          }
          // CS R4 — apply-plan 과 같은 술어로 이 후보만 뺀다(계획 전체 거부 → 그날 단기 매매까지 상실 방지).
          const coreBad = quoteLineViolations(r.candidate, q.price)
          if (coreBad.length > 0) {
            pushSkip(skipped, reasons, 'QUOTE_OUTSIDE_LINES', `${ticker} 코어 ${coreBad.map((v) => v.text).join(' · ')}`)
            return 'QUOTE_OUTSIDE_LINES'
          }
          // 재무 D 게이트는 마지막(장후 core-monthly 가 선발 종목을 워밍해 둔다 — 정상 경로는 캐시 히트 · KIS 0건).
          let fundamentals
          try {
            fundamentals = await getFundamentals(ticker)
          } catch (e) {
            pushSkip(skipped, reasons, 'FUNDAMENTALS_FETCH_FAILED', `${ticker} 코어 재무 수집 실패 (${e.message})`)
            return 'FUNDAMENTALS_FETCH_FAILED'
          }
          const dq = financialVerdict(fundamentals)
          if (dq) {
            pushSkip(skipped, reasons, 'FINANCIAL', `${ticker} ${dq}`)
            return 'FINANCIAL'
          }
          priced.push(r.candidate)
          return null
        }
        const blocked = await block()
        if (blocked) {
          if (!h) continue
          item.targetQty = baseQty
          item.buyBlocked = blocked
        }
      }
      coreItems.push(item)
    }
    // DN-3 리뷰 권고 4 — 재조정 목록에 못 든 월간 보유(시세 실패·시가 미형성·주문 중·수량 손상·다중 포지션)도 재조정 뒤
    //   노출에 남는다. 값은 보유 기록의 관측가(`lastPrice` · 데몬이 KIS 에서 받은 값)로만 센다 — 모르면 null(추측 금지).
    //   그 노출 때문에 상한을 넘는 **매수**는 담지 않는다(비중 작은 것부터 · 같으면 순위 뒤부터) · 하나라도 값을 모르면 매수 전부 보류.
    //   매도는 그대로다. apply-plan 이 `coreRebalance.heldUnpriced` 를 노출 검증에 더한다.
    const inItems = new Set(coreItems.map((x) => x.ticker))
    coreHeldUnpriced = coreHoldings
      .filter((p) => !inItems.has(String(p.ticker)))
      .map((p) => ({
        ticker: String(p.ticker),
        qty: p.qty,
        valueKRW: Number.isInteger(p.qty) && p.qty > 0 && Number.isFinite(p.lastPrice) && p.lastPrice > 0 ? Math.round(p.qty * p.lastPrice) : null,
      }))
    if (coreHeldUnpriced.length > 0) {
      const unknown = coreHeldUnpriced.some((x) => x.valueKRW === null)
      const outKRW = coreHeldUnpriced.reduce((a, x) => a + (x.valueKRW ?? 0), 0)
      const afterKRW = () => coreItems.reduce((a, x) => a + x.targetQty * x.refPrice, 0) + outKRW
      const buys = coreItems
        .filter((x) => x.targetQty > x.baseQty)
        .sort((a, b) => a.weight - b.weight || (b.rank ?? 0) - (a.rank ?? 0))
      const dropped = []
      // 매수를 전부 빼도 상한을 넘으면(목록 밖 보유가 크다) 매수 0 으로 끝낸다 — 매도·현상유지는 그대로 담는다.
      //   apply-plan 은 매수 0건 계획에 노출 상한을 재지 않는다(노출을 늘리지 않으므로 · G-DN12b).
      for (const x of buys) {
        if (!unknown && afterKRW() <= capitalPlan.coreExposureCapKRW) break
        const i = priced.findIndex((c) => c.capitalBucket === 'core' && String(c.ticker) === x.ticker)
        if (i >= 0) priced.splice(i, 1)
        if (x.baseQty > 0) {
          x.targetQty = x.baseQty
          x.buyBlocked = 'CORE_CAP_UNPRICED'
        } else coreItems.splice(coreItems.indexOf(x), 1)
        dropped.push(x.ticker)
        pushSkip(skipped, reasons, 'CORE_REBALANCE_SKIP', `${x.ticker} 코어 매수 보류 — 재조정 목록 밖 보유의 노출로 상한 초과${unknown ? '(값 미상)' : ''}`)
      }
      if (dropped.length > 0) {
        warnings.push({
          code: 'CORE_NEW_ENTRY_BLOCKED',
          severity: 'warn',
          message:
            `월간 보유 재조정 매수 ${dropped.length}건 보류 — 시세를 확정하지 못한 보유(${coreHeldUnpriced.map((x) => x.ticker).join(', ')})의 ` +
            `노출${unknown ? '을 알 수 없어' : ' 때문에 상한을 넘어'} 신규·추가 매수를 담지 않았다: ${dropped.join(', ')}`,
          at: nowIso,
        })
      }
    }
    // ★ 소비 표기(`consumedOnDate`)는 여기서 찍지 않는다 (③ §7.3.2 · 소유자는 apply-plan).
    if (coreItems.length > 0) coreScoring = monthly.coreScoring
  }

  // 7-D) 코어 후보의 `strategyKey` 는 ③ 이 심는다 (④ §1.5·§7.3). ④ 는 **재배정하지 않고
  //      상수 검증만** 한다 — 다른 값이 들어오면 그 후보는 새틀라이트 전략 파라미터로 판정될
  //      수 있고 코어 예산 축과 어긋난다. 편성을 중단하는 편이 안전하다(fail-closed).
  for (const c of priced) {
    if (c.capitalBucket === 'core' && c.strategyKey !== CORE_STRATEGY_KEY) {
      throw new Error(
        `코어 후보 ${c.ticker} strategyKey 이상 (${c.strategyKey}) · 기대 '${CORE_STRATEGY_KEY}'`,
      )
    }
  }

  // 7-E) 새틀라이트 전략 배정 (④ §7.2) — 입력 순서 = 배정 순서 · 전략별 정원 소진.
  //      ★ **보유 중 종목을 먼저 뺀다.** 이미 든 종목이 전략 정원을 먹으면 그만큼 오늘 살 수
  //        있는 후보가 줄어든다(배정은 됐지만 아래 루프가 곧바로 버리는 자리다).
  //      ★ 같은 계획에 월간 보유로 담긴 종목도 뺀다(후보 W §8 · D-8 계획 전체 거부 방지).
  //      ★ CL R3 — 전략 정원은 **보유 포함**이다. 계수는 이 계획의 파티션(`positionsPath(dryRun)`) 보유만.
  const heldByKey = strategyHeldByKey(holdings, activeStrategies, strategies)
  const satelliteInputs = satelliteInputsOf(inputs, held, priced, skipped, reasons)
  // DN-8 R7-2 — 주도주 L1 입력(판정 파일 · 활성 전략에 L1 이 있을 때만). 없음·손상·LEAD_ON 거짓 = 입력 0 + stderr 1줄(계획을 막지 않는다).
  let leaderRaw = []
  if (!coreOnly && activeStrategies.some((x) => x.key === LEADER_L1_KEY)) {
    let r
    try {
      const doc = readJSON(cachePath('leader-l1', `judgment-${today}.json`))
      r = doc === null ? { inputs: [], reason: '오늘 체결 판정 파일 없음(판정일 다음 거래일만 편입)' } : leaderInputsFrom(doc, today)
    } catch (e) {
      r = { inputs: [], reason: `판정 파일 판독 실패 (${e.name})` }
    }
    if (r.reason) process.stderr.write(`ℹ️ 주도주 L1 입력 0 — ${r.reason}\n`)
    leaderRaw = r.inputs
  }
  const leaderInputs = satelliteInputsOf(leaderRaw, held, priced, skipped, reasons)
  // EI §12.4-2 — 하락장 신고가 뒤 재눌림 입력(2단계 머리 신호 파일 · 활성 전략에 EI 가 있을 때만). 없음·손상 = 입력 0 + stderr 1줄(계획을 막지 않는다).
  let eiRaw = []
  if (!coreOnly && activeStrategies.some((x) => x.key === EI_KEY)) {
    let r
    try {
      const doc = readJSON(cachePath('ei-signal', `signal-${today}.json`))
      r = doc === null ? { inputs: [], reason: '오늘 신호 파일 없음' } : eiInputsFrom(doc, today)
    } catch (e) {
      r = { inputs: [], reason: `신호 파일 판독 실패 (${e.name})` }
    }
    if (r.reason) process.stderr.write(`ℹ️ 신고가 뒤 재눌림 입력 0 — ${r.reason}\n`)
    eiRaw = r.inputs
  }
  const eiInputs = satelliteInputsOf(eiRaw, held, priced, skipped, reasons)
  // CQ R1 — 배정과 검사를 한 바퀴로 돈다(`fillSatellites`). 정원은 아래 검사를 **통과한** 후보만 차지한다.
  // BY R3 — 이 루프가 담는 **단기 매매 수**를 `satSlots` 로 자른다(앞서 담긴 코어는 자기 몫이라 세지 않는다).
  // DN-8 R7-3 — L1 입력과 1단계 입력은 별도 흐름이다(`fillSatelliteFlows` · 슬롯 공유 · D7 순서).
  const satellites = await fillSatelliteFlows({ leaderInputs, eiInputs, stage1Inputs: satelliteInputs, activeStrategies, regimeName: regime, skipped, reasons, heldByKey, slots: satSlots, tryPlan: async (c) => {
    const ticker = String(c.ticker ?? '')

    // 후보 K R4-2 — 맨 앞(시세 조회 전). null 반환 = 정원 미소비(CQ) → 뒤 후보가 자리를 받는다.
    if (await disclosureFlag(ticker, c.name)) return null
    if (!(await sessionLive())) {
      pushSkip(skipped, reasons, 'SESSION_NOT_CONFIRMED', `${ticker} ${sessionNotConfirmedText(session)}`)
      return null
    }
    let q
    try {
      q = await getPriceRetryOnce(ticker)
    } catch (e) {
      pushSkip(skipped, reasons, 'QUOTE_FETCH_FAILED', `${ticker} 시세 조회 실패 (${e.message})`)
      return null
    }
    if (!Number.isFinite(q.price) || q.price <= 0) {
      pushSkip(skipped, reasons, 'PRICE_INVALID', `${ticker} 현재가 이상 (${q.price})`)
      return null
    }
    // AG §2.4 — 위와 같은 가드. 가격이 계획으로 흘러가는 지점이 둘이므로 둘 다 선다
    // (한 곳만 막으면 코어가 뚫린다).
    if (!quoteIsLive(q)) {
      pushSkip(skipped, reasons, 'QUOTE_NOT_LIVE', `${ticker} 시가 미형성 — 정규장 체결 전 시세 (open=${q.open})`)
      return null
    }
    if (!priceIsSane(q.price, q.previousClose)) {
      pushSkip(skipped, reasons, 'PRICE_INSANE', `${ticker} 가격 이상치 (price=${q.price}, prev=${q.previousClose})`)
      return null
    }

    // 상태·규모 게이트 — 같은 getPrice 응답에서 나오므로 KIS 추가 호출 0건
    const bad = screenStatus(q.status)
    if (bad) {
      pushSkip(skipped, reasons, 'STATUS_EXCLUDED', `${ticker} ${bad}`)
      return null
    }

    // ⑤ S4 §8.2 — 진입 모드와 기준가는 **배정된 전략**이 정한다 (`resolveEntryRef` 가 소유).
    //   시장 라벨은 여기서 확정한다 — 후보 파일의 라벨이 아니라 KIS 응답이다(호가 표는 두 시장 동일).
    //   CU — LW 계열 기준가는 `q.open`(위 `quoteIsLive` 통과분) 기준 원전 목표가다. 시가를 모르면
    //   `ENTRY_REF_MISSING` 으로 제외 — 추정식 폴백 금지(데몬이 같은 조건에서 그날 제외한다).
    const market = resolveMarket(q.status?.marketName)

    // DN-8 R7-4 — 주도주 L1 갈래. 위 공시·세션·시세·시가·이상치·상태 게이트는 그대로 지났다. 여기서부터
    //   `resolveEntryRef`·`planCandidate`·`applyDerivedLines`·`resolveIntradayTrigger` 대신 `planLeaderCandidate`(기준가 = 당일 시가 ·
    //   2×ATR 고정 손절 · 익절 없음 Q9 ⓐ) → CS 선 검사 → 재무 D. null 반환 = 정원 미소비(CQ).
    if (c.strategyKey === LEADER_L1_KEY) {
      const ind = c.indicators ?? {}
      const r = planLeaderCandidate({
        ticker,
        name: c.name,
        market,
        open: q.open,
        previousClose: q.previousClose,
        atr20: ind.atr20,
        closeJ: ind.closeJ,
        rank: ind.leaderRank,
        ratio: ind.highRatio,
        basisDate: c.basisDate,
        baseEquityKRW,
        positionSizePct: strategyToParams(strategies?.[LEADER_L1_KEY])?.positionSizePct,
        regime,
        oneShareBudget,
      })
      if (!r.ok) {
        pushSkip(skipped, reasons, r.code ?? 'PLAN_REJECTED', `${ticker} 주도주 L1 ${r.reason}`)
        return null
      }
      const l1Bad = quoteLineViolations(r.candidate, q.price)
      if (l1Bad.length > 0) {
        pushSkip(skipped, reasons, 'QUOTE_OUTSIDE_LINES', `${ticker} ${l1Bad.map((v) => v.text).join(' · ')}`)
        return null
      }
      let l1Fund
      try {
        l1Fund = await getFundamentals(ticker)
      } catch (e) {
        pushSkip(skipped, reasons, 'FUNDAMENTALS_FETCH_FAILED', `${ticker} 재무 수집 실패 (${e.message})`)
        return null
      }
      const l1Dq = financialVerdict(l1Fund)
      if (l1Dq) {
        pushSkip(skipped, reasons, 'FINANCIAL', `${ticker} ${l1Dq}`)
        return null
      }
      return { ...r.candidate, indicators: c.indicators }
    }

    // EI §12.4-4 — 하락장 신고가 뒤 재눌림 갈래(L1 갈래와 같은 선행 게이트·같은 순서). 기준가 = 당일 시가 · 2.5×ATR 고정 손절 · 익절 없음(Q2 ⓐ).
    //   ⛔ `resolveEntryRef`·`planCandidate`·`applyDerivedLines`·`resolveIntradayTrigger` 를 거치지 마라. null 반환 = 정원 미소비(CQ).
    if (c.strategyKey === EI_KEY) {
      const ind = c.indicators ?? {}
      const r = planEiCandidate({
        ticker,
        name: c.name,
        market,
        open: q.open,
        previousClose: q.previousClose,
        atr20: ind.atr20,
        closeJ: ind.closeJ,
        closes19: ind.closes19,
        rank: ind.eiRank,
        signalDate: c.signalDate,
        baseEquityKRW,
        positionSizePct: strategyToParams(strategies?.[EI_KEY])?.positionSizePct,
        regime,
        oneShareBudget,
      })
      if (!r.ok) {
        pushSkip(skipped, reasons, r.code ?? 'PLAN_REJECTED', `${ticker} 신고가 뒤 재눌림 ${r.reason}`)
        return null
      }
      const eiBad = quoteLineViolations(r.candidate, q.price)
      if (eiBad.length > 0) {
        pushSkip(skipped, reasons, 'QUOTE_OUTSIDE_LINES', `${ticker} ${eiBad.map((v) => v.text).join(' · ')}`)
        return null
      }
      let eiFund
      try {
        eiFund = await getFundamentals(ticker)
      } catch (e) {
        pushSkip(skipped, reasons, 'FUNDAMENTALS_FETCH_FAILED', `${ticker} 재무 수집 실패 (${e.message})`)
        return null
      }
      const eiDq = financialVerdict(eiFund)
      if (eiDq) {
        pushSkip(skipped, reasons, 'FINANCIAL', `${ticker} ${eiDq}`)
        return null
      }
      return { ...r.candidate, indicators: c.indicators }
    }

    const { entryMode, ref, reason: refReason } = resolveEntryRef(c.strategyKey, c.indicators, q.price, market, q.open)
    if (ref === null) {
      pushSkip(skipped, reasons, 'ENTRY_REF_MISSING', `${ticker} ${refReason}`)
      return null
    }

    const r = planCandidate({
      ticker,
      name: c.name,
      market,
      ref,
      metrics: { priceVsMA20Pct: c.priceVsMA20Pct, change5DPct: c.change5DPct },
      // ④ §7.2 절차 5 — 국면값이 아니라 **배정된 전략**의 파라미터로 embedded 값을 만든다.
      // 진입 당시 전략이 손절·익절·비중을 소유한다(SystemDesign §5.2.1).
      params: strategyToParams(strategies?.[c.strategyKey]),
      baseEquityKRW,
      regime,
      strategyKey: c.strategyKey,
      // ② 마감 시점의 룰 경로는 전부 새틀라이트다 (D-9). ③ 이 코어 후보를 담기 시작한다.
      capitalBucket: 'satellite',
      entryMode,
    })
    if (!r.ok) {
      pushSkip(skipped, reasons, r.code ?? 'PLAN_REJECTED', `${ticker} ${r.reason}`)
      return null
    }

    // ⑤ S5 §6.3 — 전략별 청산선 파생을 사영한다. **후보를 죽이지 않는다** — 층이 실패하면
    //   파생만 버리고 % 값으로 계속한다(G-D58). 채택 여부는 M-12 계측 대상이라 한 줄 남긴다.
    //   CS R3 — 아래 CS 검사가 **최종 선**을 재야 하므로 재무 앞으로 옮겼다(순수 함수 · 재무 무입력 → 산출 동일).
    const dl = applyDerivedLines(r.candidate, c.indicators, c.strategyKey, market, q.price)
    process.stderr.write(
      `   ${ticker} 청산선 ${dl.derived.length ? dl.derived.map((x) => `derived:${x}`).join(' ') : 'derived:none'}\n`,
    )

    // CS R3 — BREAKOUT 선은 triggerPrice 기준이라 현재가가 선 밖일 수 있다. apply-plan 과 같은
    //   술어로 이 후보만 뺀다 — 후보 1건이 계획 전체를 거부시키지 않게. null 반환 = 정원 미소비(CQ).
    const lineBad = quoteLineViolations(dl.candidate, q.price)
    if (lineBad.length > 0) {
      pushSkip(skipped, reasons, 'QUOTE_OUTSIDE_LINES', `${ticker} ${lineBad.map((v) => v.text).join(' · ')}`)
      return null
    }

    // CT R2~R4 — 데몬이 그날 버릴 LW 후보를 여기서 뺀다. 2단계는 `quoteIsLive` 를 지난 시세라 데몬과
    //   같은 `q.open` 을 이미 안다 → **데몬과 같은 객체·같은 함수**로 부르면 판정이 같다(사본 금지).
    //   null 반환 = 정원 미소비(CQ). 계획 값은 바꾸지 않는다 — `trig.triggerPrice` 는 기록에만 쓴다.
    //   CS 뒤(겹치면 계획 전체 거부 축의 사유로 기록) · 재무 앞(KIS 0 산술이 먼저).
    const planned = { ...dl.candidate, indicators: c.indicators }
    const trig = resolveIntradayTrigger(planned, q, planned.strategyKey)
    if (trig.skip === true) {
      pushSkip(skipped, reasons, 'INTRADAY_TRIGGER_SKIP', `${ticker} ${trig.reason} (시가 ${q.open} · 유효 트리거 ${trig.triggerPrice} · 상한 ${planned.entry?.maxPrice})`)
      return null
    }

    // 재무 D 게이트는 **마지막**에 본다. 캐시 미스면 KIS 6건이 드는데, 위 산술 게이트에서
    // 떨어질 종목에 그 비용을 쓸 이유가 없다.
    let fundamentals
    try {
      fundamentals = await getFundamentals(ticker)
    } catch (e) {
      pushSkip(skipped, reasons, 'FUNDAMENTALS_FETCH_FAILED', `${ticker} 재무 수집 실패 (${e.message})`)
      return null
    }
    const dq = financialVerdict(fundamentals)
    if (dq) {
      pushSkip(skipped, reasons, 'FINANCIAL', `${ticker} ${dq}`)
      return null
    }

    // ⑤ S2 — screen-candidates 가 계산한 §9.4 지표 블록을 계획에 그대로 통과시킨다.
    //   apply-plan 은 이 블록을 검증하지 않는다(표시·감사용 · G-D12). 유일한 소비자는
    //   S3 의 matchesCandidate 와 §8.3 장중 트리거(prevHigh·prevLow)다(위 CT 검사가 같은 객체를 쓴다).
    return planned
  } })
  priced.push(...satellites)

  // 8) 예산 배정 (§3.5 절차 3·4 · §5-A) — 남은 몫에 못 미치는 후보는 통째로 제외한다.
  const alloc = allocateCandidates(priced, {
    // DN-3 C-2 — 재조정일의 코어 매수는 같은 계획의 매도가 비우는 자리까지 쓴다. 목표 합계가 이미 상한 이하라
    //   (Σ floor(상한 × 비중) ≤ 상한 · apply-plan 이 다시 잰다) 매수 합계의 상한은 노출 상한 자체다.
    coreNewEntryCapKRW: coreItems.length > 0 ? capitalPlan.coreExposureCapKRW : capitalPlan.coreNewEntryCapKRW,
    regimeSatelliteCapKRW: capitalPlan.regimeSatelliteCapKRW,
    regimeMaxPositions: capitalPlan.regimeMaxPositions,
    coreMaxPositions: capitalPlan.coreMaxPositions,
    orderableCashKRW: orderableCash, // 후보 ES R7 — 계획 단계 현금 상한(apply-plan 전체 거부 방지)
    coreSellKRW: coreSellProceedsKRW({ coreRebalance: { items: coreItems } }),
  })
  const accepted = alloc.accepted
  skipped.push(...alloc.skipped)
  for (const [code, n] of Object.entries(alloc.reasons)) reasons[code] = (reasons[code] ?? 0) + n

  // 후보 K R5 — 마커만 남긴다(URL·키 없음). 알림 줄은 stdout 마커로 premarket 에 넘긴다 —
  //   ⛔ 보고서명 목록을 계획 파일에 싣지 마라(R4-4 · Y-6 결). 계획에는 `{ status, excluded }` 1필드뿐.
  dart ??= await dartP
  ;(isDartFailure(dart.status) ? process.stderr : process.stdout).write(`${statusMarker(dart)}\n`)
  const dartLine = disclosureLine(dart, dartExcluded)
  if (dartLine !== null) console.log(`${DART_LINE_MARKER}${dartLine}`)

  writeJSON(draftPath, {
    ...planShell(),
    // **후보 0건의 두 원인을 구분하기 위한 계수다.** "국면상 진입 금지라 애초에 후보가 없었다"와
    // "후보는 있었는데 전부 걸러졌다"는 전혀 다른 상황인데, 제외 사유는 stderr로만 나가서
    // 산출물만 보면 똑같이 `candidates: []`다. 08:30 동시호가에 `stck_prpr`이 0을 반환하면
    // 전 종목이 시세 이상으로 걸러지는데(§8-6 미실측), 그것이 "오늘은 후보가 없네"로 읽힌다.
    // `reasons`(AV R3) — 거부한 게이트별 건수. 실패 알림이 "시간을 잘못 골랐다" 와 "살 게 없다" 를
    // 가르는 원천이다. 진단 필드라 `Σcount ≠ skipped` 여도 던지지 않는다(소비자 폴백이 잡는다).
    screening: {
      inputs: inputs.length,
      accepted: accepted.length,
      skipped: skipped.length,
      reasons: summarizeSkipReasons(reasons),
      disclosure: { status: dart.status, excluded: dartExcluded.length },
    },
    candidates: accepted,
    // DN-3 C-2 — 재조정 전 종목(시세 확정분). 데몬은 `targetQty < baseQty` 를 매도로, 매수는 위 후보의 `rebalance` 로 집행한다.
    //   `heldUnpriced` — 목록 밖 월간 보유의 관측 노출(재조정 후 노출 검증용 · 매매 없음).
    ...(coreItems.length > 0 ? { coreRebalance: { items: coreItems, heldUnpriced: coreHeldUnpriced } } : {}),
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
