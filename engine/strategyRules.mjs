/**
 * 전략별 규칙 계층 (스펙 ⑤ §7 · S3) — **순수 상수 + 순수 함수. I/O 0건.**
 *
 * `strategy_key → { requiredIndicators, matchesCandidate, entryMode, triggerFrom, deriveLines, maxHoldingDays,
 *                   entryCutoffHhmm, lossReentryBlock }`
 *
 * 소비자는 셋이고 **세션이 갈린다**:
 *   · `matchesCandidate` → `build-plan.mjs::assignByPriority` (S3 · 배선 완료)
 *   · `triggerFrom`      → S4 (`build-plan` 의 `ref` 산출 · `engine/intradayTrigger.mjs`)
 *     계약은 `(ind, open)` — `open`(당일 시가)은 LW 계열만 읽고 나머지 규칙은 무시한다(`CU`).
 *   · `deriveLines`      → S5 (`build-plan`·`rollover-lines` 의 청산선 사영)
 *   · `maxHoldingDays`   → S5 (`rollover-lines` 의 `eodExit` 예약 · LW 계열 2종만 1)
 *   · `entryCutoffHhmm`·`lossReentryBlock` → `strategyEntryBlock`(이 파일)(데몬 관심 루프 · `DE` · 하락장 1종만)
 * **S3 시점에 호출되는 것은 `matchesCandidate` 하나다** — 나머지는 정의만 있고 호출부가 없다.
 *
 * ⚠️ **값을 바꾸려면 스펙 §7 표를 먼저 고친다** (세 곳 정합 규약: 코드 · §7 표 · `test-gate` 성공조건).
 *
 * ⚠️ **`|| 0` · `Number(v) || 0` 세탁 금지** — 지표가 `null` 이면 그 전략에 배정하지 않는다
 *    (§5.3 fail-closed · *"모르면 그 전략으로는 안 산다"*). 0 으로 접으면 `종가 > 0` 같은
 *    비교가 참이 되어 검증이 통째로 무의미해진다(G-D16).
 *
 * ⚠️ **EMA 를 여기서 다시 구현하지 마라** — `chaikinOsc` 는 `engine/indicators.mjs` 가 이미
 *    계산해 `candidate.indicators` 에 실어 온다. 이 파일은 **부호 하나만 본다**(§7.3.2 · G-D51 ⓐ).
 *
 * ⚠️ **A/D 를 정렬 키·절대값 비교에 쓰지 마라** (§7.3.2 · G-D52). 그 순간 정규화가 필요해지고
 *    정규화 방식이 발명값이 된다. 여기서 쓰는 것은 `chaikinOsc > 0` 뿐이다.
 */

import { LEADER_L1_KEY, TOP_N as LEADER_TOP_N } from './leaderL1.mjs'
import { EI_KEY, MAX_HOLD as EI_MAX_HOLD, PICK_N as EI_PICK_N } from './secondPullback.mjs'
import { MAX_HOLD as PANIC_MAX_HOLD, PANIC_KEY, PICK_N as PANIC_PICK_N } from './panicRebound.mjs'
import { OVERNIGHT_KEY } from './nightClose.mjs'

/** 유한 수치인가. 문자열 `"150"` 은 false — 조용한 변환을 만들지 않는다. */
const fin = (v) => typeof v === 'number' && Number.isFinite(v)

// ---------------------------------------------------------------------------
// §7.9 공통 모멘텀 조건 — **추세추종 6종에만** 적용한다
//
// 평균회귀 2종(`bollinger-lower-reversion`·`rsi2-pullback`)에 걸지 마라 —
// 상향 편향 필터를 걸면 그 전략의 후보풀이 통째로 사라진다(카탈로그 §2.0 경고 · G-D18).
// ---------------------------------------------------------------------------
export const MOMENTUM_INDICATORS = Object.freeze(['ret63', 'ret126', 'ret250', 'prevClose', 'sma200', 'ma200Slope', 'high50w'])

/** 50주 신고가 근접 계수 (§7.9-6). 카탈로그 값 — 발명값이 아니다. */
const HIGH50W_PROXIMITY = 0.85

/**
 * §7.9 6조건 — 이름별로 export 하는 이유: 분석 스크립트(`scripts/analysis/w-pool-study.mjs`)가
 * 조건별 통과 수를 센다. 사본을 두면 조건이 갈라진다.
 * ⚠️ 각 함수는 **`MOMENTUM_INDICATORS` 가 전부 유한일 때만** 의미가 있다(`null` 비교가 참이 될 수 있다).
 */
export const MOMENTUM_CONDITIONS = Object.freeze({
  ret63: (ind) => ind.ret63 > 0,
  ret126: (ind) => ind.ret126 > 0,
  ret250: (ind) => ind.ret250 > 0,
  aboveSma200: (ind) => ind.prevClose > ind.sma200,
  ma200Rising: (ind) => ind.ma200Slope > 0,
  nearHigh50w: (ind) => ind.prevClose >= ind.high50w * HIGH50W_PROXIMITY,
})

/** 6조건 전부 참이어야 true. 유한성은 `requiredIndicators` 가 앞에서 보장한다. */
const momentumOk = (ind) => Object.values(MOMENTUM_CONDITIONS).every((f) => f(ind))

/** 필요한 지표가 전부 유한 수치인가 (§5.3 fail-closed). 하나라도 없으면 false. */
function hasAllIndicators(ind, keys) {
  if (!ind || typeof ind !== 'object') return false
  for (const k of keys) {
    if (!fin(ind[k])) return false
  }
  return true
}

/**
 * 규칙 1건. `test(ind)` 는 **유한성 검사를 통과한 뒤에만** 불린다 —
 * 조건식이 `null` 비교를 신경 쓰지 않아도 되게 하려는 것이고, 그것이 fail-closed 의 소재지다.
 */
const defineRule = ({
  requiredIndicators,
  test,
  entryMode,
  triggerFrom = null,
  // ⚠️ 기본값은 `null` 이다 — `() => ({})` 로 두면 소비자의 `rule?.deriveLines` 가드가
  //    never-true 가 되어, **파생 축이 없는 전략도 캔들을 읽고 경고를 찍는다**(S5 리뷰 권고).
  deriveLines = null,
  maxHoldingDays = null,
  // 후보 `DE` — 신규 진입 마감(KST `hhmm` · 이 시각 **이상**이면 진입하지 않는다) · 손실 청산 종목 재진입 차단.
  // 판정은 `strategyEntryBlock`(이 파일) 하나다. 기본값은 "제한 없음"(현행 그대로).
  entryCutoffHhmm = null,
  lossReentryBlock = false,
}) => ({
  requiredIndicators: Object.freeze(requiredIndicators),
  entryMode,
  triggerFrom,
  deriveLines,
  maxHoldingDays,
  entryCutoffHhmm,
  lossReentryBlock,
  // 인자는 후보 하나다 — 전략 행(파라미터)은 조건 판정에 쓰이지 않는다.
  // 손절·익절·정원은 DB 컬럼이 소유하고, 진입 조건은 이 파일이 소유한다(두 축을 섞지 않는다).
  matchesCandidate(candidate) {
    const ind = candidate?.indicators
    if (!hasAllIndicators(ind, requiredIndicators)) return false
    return test(ind) === true
  },
})

/**
 * LW 의 레인지 계수 (§7.2). Larry Williams 원전 통상값.
 * 소비자는 `lwTriggerAtOpen` 하나다(2단계 계획 · 장중 재판정 공용) —
 * ⛔ 사본을 만들지 마라(계획 목표가와 장중 실제치가 갈라진다).
 */
export const LW_K = 0.5

/** 유한 양수인가 — `intradayTrigger.mjs` 의 `pos` 와 같은 의미(0·음수·문자열·NaN 은 false). */
const pos = (v) => fin(v) && v > 0

/**
 * LW 계열 목표가 `당일 시가 + 전일 레인지 × LW_K` — 래리 윌리엄스 원전 공식 (`CU`).
 * 2단계 `build-plan` 의 `ref` 와 데몬 `intradayTrigger` 의 `tReal` 이 **이 함수 하나**를 쓴다 —
 * 같은 시가면 계획과 장중 재판정이 같은 값이 되어 데몬 규칙 3·4 가 no-op 이다.
 * ⛔ 이 식을 다른 파일에 쓰지 마라 · 전일 종가 추정식으로 되돌리지 마라(시가 근사 = 가격 추측).
 * 셋 중 하나라도 모르면 `null` — 지어내지 않는다(§5.3 fail-closed).
 */
export function lwTriggerAtOpen(ind, open) {
  return pos(open) && pos(ind?.prevHigh) && pos(ind?.prevLow)
    ? open + (ind.prevHigh - ind.prevLow) * LW_K
    : null
}

/** RSI(2) 진입 임계 (§7.6). Connors 원전. **이하**이지 미만이 아니다. */
const RSI2_ENTRY_MAX = 10

/** Chaikin 판정 창 안에 결함 봉이 없어야 한다 (§7.3.5). `true`·`null` 둘 다 배정하지 않는다. */
const adWindowClean = (ind) => ind.adWindowFlat === false

export const strategyRules = {
  // §7.1 터틀 — 20일 신고가 돌파 (System 1)
  //
  // ⚠️ **`ind.high20` 의 창은 `t-2 … t-21` 이다** (⑤ S3.1 · 6회차 판정 ①②). 원전 System 1 =
  //    "판정일(t-1)을 제외한 직전 20일 최고가 돌파". 자르는 주체는 **소비자**
  //    (`screen-candidates.mjs::computeIndicators` 가 `high20(candles.slice(0, -1))`)이고
  //    `engine/indicators.mjs` 는 0줄이다. 여기 판정식·`triggerFrom` 은 **바뀌지 않았다** —
  //    필드의 의미만 옮겨갔다. ⛔ `high20Prev` 같은 새 필드를 만들지 마라(6회차 판정 ③).
  'turtle-20d-breakout': defineRule({
    requiredIndicators: ['high20', ...MOMENTUM_INDICATORS],
    test: (ind) => ind.prevClose >= ind.high20 && momentumOk(ind),
    entryMode: 'BREAKOUT',
    triggerFrom: (ind) => (fin(ind?.high20) ? ind.high20 : null),
    // 10일 저가 이탈 = 원전 청산. 없으면(`null`) 파생 없이 %손절선이 그대로 산다(G-D36).
    deriveLines: (ind) => (fin(ind?.low10) ? { stopCandidate: ind.low10 } : {}),
  }),

  // §7.2 변동성 돌파 LW — 보유 1일(익일 시가 청산)이 원전이다
  'volatility-breakout-lw': defineRule({
    requiredIndicators: ['prevHigh', 'prevLow', ...MOMENTUM_INDICATORS],
    // 레인지 0 이면 목표가가 시가와 같아져 사실상 시가 매수가 된다 — 그 경로를 열지 않는다.
    test: (ind) => ind.prevHigh > ind.prevLow && momentumOk(ind),
    entryMode: 'BREAKOUT',
    // 2단계 당일 시가 기준 목표가(CU) — 장중 재판정(S4)도 같은 함수라 같은 시가면 no-op 이다.
    triggerFrom: lwTriggerAtOpen,
    // 원전 청산은 가격이 아니라 시간 축이다 → 청산선 파생 없음.
    maxHoldingDays: 1,
  }),

  // CN R2 — 하락장 전용 상대강도 변동성 돌파. DOWNTREND 에서 진입 가능한 **유일한** 키다
  // (`engine/state.mjs::DOWNTREND_STRATEGY_KEY` · 운영 규칙 3 예외).
  // ⛔ `MOMENTUM_INDICATORS`·`momentumOk` 를 걸지 마라 — `ret250 > 0`·`sma200` 위는 하락장에서
  //    대부분 거짓이라 후보가 구조적 0 이 된다. 임계는 전부 부호(0)뿐이다(근거 없는 수치 발명 금지).
  // `rs20`·`rs60` = 종목 수익률 − 소속 시장 지수 수익률(`screen-candidates::computeIndicators`).
  'downtrend-rs-breakout': defineRule({
    requiredIndicators: ['rs20', 'rs60', 'prevClose', 'sma20', 'prevHigh', 'prevLow'],
    test: (ind) => ind.rs20 > 0 && ind.rs60 > 0 && ind.prevClose > ind.sma20 && ind.prevHigh > ind.prevLow,
    entryMode: 'BREAKOUT',
    // LW 와 **같은 식**이다(Q6 · 2단계 당일 시가 기준(CU) · 장중 재판정도 같은 경로 — intradayTrigger LW_TRIGGER_KEYS).
    triggerFrom: lwTriggerAtOpen,
    // Q5 — 파생 없음(% 손절만) · Q4 — LW 원전 하루 보유(익일 시가 `eodExit NEXT_OPEN`).
    // ⛔ 빼거나 새 시장가 매도 경로로 바꾸지 마라 · 당일 강제 청산을 붙이지 마라(2026-10-20 판정).
    maxHoldingDays: 1,
    // DE (2026-10-29 사용자 판정) — 11:00 이후 신규 진입 없음(늦은 돌파는 장중 이익 없이 하룻밤 갭만 진다) ·
    // 오늘·직전 거래일에 손실 청산한 종목은 다시 사지 않는다. ⛔ 완화는 사용자 승인 사항이다.
    entryCutoffHhmm: 1100,
    lossReentryBlock: true,
  }),

  // §7.4 볼린저 스퀴즈 돌파
  //
  // ⚠️ `prevVolume`·`volAvg20` 은 **⑤ S3.1 이 공급한다**(§9.4.1 확정 스키마). 그 전까지 이
  //    전략은 영구 fail-closed 였다 — `G-D60`(키 집합 포함)·`G-D61` ⓕ 가 그 회귀를 잠근다.
  //    `volAvg20` 창은 t-1 … t-20 이고 결측 `volume` 이 섞이면 `null` 이다(세탁 금지).
  'bollinger-squeeze-breakout': defineRule({
    requiredIndicators: ['bbUpper', 'bbWidthRank126', 'prevVolume', 'volAvg20', ...MOMENTUM_INDICATORS],
    // 스퀴즈 = 전일 밴드폭이 126일 **최저**(rank 1). 완화 계수를 넣으면 발명값이 된다.
    // ⚠️ `volAvg20 > 0` 은 **공허참 차단**이다 (§7.4.1 · 7회차). 장기 거래정지 종목은 20봉 내내
    //    `volume === 0` 이라 `0 >= 0` 이 참 — **거래량을 한 주도 확인하지 않고** 통과한다.
    //    정지 봉은 종가가 유지되므로 §7.9 도 통과할 수 있고, 20봉이 평평하면 `bbWidthRank126 === 1`
    //    이 오히려 잘 나온다. ⛔ `prevVolume > 0` 으로 대신하지 마라 — 원인은 **분모**(20봉 평균)다.
    //    ⛔ `computeIndicators` 에서 `volAvg20 = 0` 을 `null` 로 접지 마라(조용한 변환 · 관측이 사라진다).
    test: (ind) =>
      ind.bbWidthRank126 === 1 && ind.volAvg20 > 0 && ind.prevVolume >= ind.volAvg20 && momentumOk(ind),
    entryMode: 'BREAKOUT',
    triggerFrom: (ind) => (fin(ind?.bbUpper) ? ind.bbUpper : null),
    // 반대편 밴드폭만큼 위. 돌파 방향이 위이므로 중심선은 손절 축이지 익절 축이 아니다.
    deriveLines: (ind) =>
      fin(ind?.bbUpper) && fin(ind?.bbMiddle) ? { tp1Candidate: ind.bbUpper + (ind.bbUpper - ind.bbMiddle) } : {},
  }),

  // §7.5 볼린저 하단 이탈 후 복귀 — **평균회귀** · §7.9 미적용
  'bollinger-lower-reversion': defineRule({
    requiredIndicators: ['prevLow', 'prevClose', 'bbLower'],
    test: (ind) => ind.prevLow < ind.bbLower && ind.prevClose > ind.bbLower,
    entryMode: 'LIMIT_ON_DIP',
    deriveLines: (ind) => (fin(ind?.bbMiddle) ? { tp1Candidate: ind.bbMiddle } : {}),
  }),

  // §7.6 RSI2 눌림목 — **평균회귀** · §7.9 미적용 (SMA200 필터가 그 역할의 일부를 한다)
  'rsi2-pullback': defineRule({
    requiredIndicators: ['rsi2', 'prevClose', 'sma200'],
    test: (ind) => ind.rsi2 <= RSI2_ENTRY_MAX && ind.prevClose > ind.sma200,
    entryMode: 'LIMIT_ON_DIP',
    deriveLines: (ind) => (fin(ind?.sma5) ? { tp1Candidate: ind.sma5 } : {}),
  }),

  // §7.7 MACD — 시그널 상향 교차 AND 0선 위 (두 변형을 AND 로 합친 형태)
  //
  // ⚠️ `macdPrev`·`macdSignalPrev` 가 t-2 값이다(S2 가 그렇게 실었다).
  'macd-cross': defineRule({
    requiredIndicators: ['macd', 'macdSignal', 'macdPrev', 'macdSignalPrev', 'prevHigh', ...MOMENTUM_INDICATORS],
    test: (ind) =>
      ind.macdPrev <= ind.macdSignalPrev && ind.macd > ind.macdSignal && ind.macd > 0 && momentumOk(ind),
    entryMode: 'BREAKOUT',
    // 교차는 종가로 확정되므로 장중 진입 확인이 필요하다 — 가짜 교차 뒤 밀리는 종목을 거른다.
    triggerFrom: (ind) => (fin(ind?.prevHigh) ? ind.prevHigh : null),
  }),

  // §7.8 골든크로스 · 정배열
  //
  // ⚠️ `sma5Prev`·`sma20Prev`(t-2 이평)는 **⑤ S3.1 이 공급한다**(§9.4.1). 그 전까지 이 전략도
  //    영구 fail-closed 였고, 이 전략은 §10.2 UPTREND 기본 배열에 들어가므로 S6 선결이었다.
  //    ⛔ 교차 항을 빼지 마라 — "이미 정배열인 종목" 이 전부 통과해 진입 조건이 넓어진다.
  'golden-cross-align': defineRule({
    requiredIndicators: ['sma5', 'sma20', 'sma60', 'sma5Prev', 'sma20Prev', 'prevHigh', ...MOMENTUM_INDICATORS],
    test: (ind) =>
      ind.sma5Prev <= ind.sma20Prev && ind.sma5 > ind.sma20 && ind.sma20 > ind.sma60 && momentumOk(ind),
    entryMode: 'BREAKOUT',
    triggerFrom: (ind) => (fin(ind?.prevHigh) ? ind.prevHigh : null),
    // 정배열이 깨지는 자리 = 20일선 이탈.
    deriveLines: (ind) => (fin(ind?.sma20) ? { stopCandidate: ind.sma20 } : {}),
  }),

  // §7.3 차이킨 A/D Line (Marc Chaikin · 거래량 사용) — 매집 확인
  //
  // 교차 전환(`(t-2) <= 0 && (t-1) > 0`)을 요구하지 마라 — 원문 §4-1 은 *"증가 추세면 매수"*
  // 이지 전환 시점 한정이 아니다. 조건을 좁히면 원문에서 한 걸음 더 나가고 근거가 없어진다.
  // (`chaikinOscPrev` 를 판정에 쓰지 않는 이유다)
  'chaikin-ad-line': defineRule({
    requiredIndicators: ['chaikinOsc', 'prevHigh', ...MOMENTUM_INDICATORS],
    // `> 0` 이다 — `>= 0` 이 아니다(초과이지 이상이 아니다 · G-D51 ⓑ).
    // 판정 창(최근 30봉)에 H===L·volume 결측 봉이 있으면 기울기가 왜곡되므로 배정하지 않는다.
    test: (ind) => adWindowClean(ind) && ind.chaikinOsc > 0 && momentumOk(ind),
    entryMode: 'BREAKOUT',
    // 갭 한계(원문 §3-3) 완화책 2 — 전일 고가 돌파를 장중 진입 조건으로 요구한다.
    triggerFrom: (ind) => (fin(ind?.prevHigh) ? ind.prevHigh : null),
  }),

  // DN-8 주도주 L1 (52주 고가 근접 상위 5 · 주간 교체) — 규칙 1건을 두는 이유는 fail-open 차단이다(P7 · R7-1).
  //   규칙이 없으면 `matchesCandidate` 가 true 라 1단계 후보 전부가 L1 에 배정되고 1단계 정렬도 오염된다.
  //   `leaderRank` 는 판정 파일에서 온 L1 입력만 갖는다(1단계 지표에 없다) → 1단계 후보는 L1 배정 0.
  //   가격선은 `planLeaderCandidate`(engine/leaderL1.mjs)가 만든다 — `deriveLines`·`maxHoldingDays`·`entryCutoffHhmm` 없음.
  [LEADER_L1_KEY]: defineRule({
    requiredIndicators: ['leaderRank'],
    test: (ind) => Number.isInteger(ind.leaderRank) && ind.leaderRank >= 1 && ind.leaderRank <= LEADER_TOP_N,
    entryMode: 'LIMIT_ON_DIP',
  }),

  // 후보 EI 하락장 신고가 뒤 재눌림 — 규칙을 두는 이유는 L1 과 같은 fail-open 차단이다(§12.4-6).
  //   `eiRank` 는 신호 파일(`cache/ei-signal/`)에서 온 EI 입력만 갖는다 → 1단계 후보는 EI 배정 0.
  //   가격선은 `planEiCandidate`(engine/secondPullback.mjs)가 만든다. `maxHoldingDays: 10` 은 선언이다 —
  //   재배치는 EI 분기가 보유일 룰 **앞**에서 돌려보내므로 시간 상한의 소유자는 그 분기다(15:00 판정 · 미체결 넘김).
  //   `entryCutoffHhmm`·`lossReentryBlock` 없음(Q3 DE 비적용 · 2026-11-18 사용자 확정) · `intradayTrigger` 대상 아님.
  [EI_KEY]: defineRule({
    requiredIndicators: ['eiRank'],
    test: (ind) => Number.isInteger(ind.eiRank) && ind.eiRank >= 1 && ind.eiRank <= EI_PICK_N,
    entryMode: 'LIMIT_ON_DIP',
    maxHoldingDays: EI_MAX_HOLD,
  }),

  // 후보 FT-E 하락장 투매일 반등 — 규칙을 두는 이유는 EI 와 같은 fail-open 차단이다(§12.4-6).
  //   `panicRank` 는 신호 파일(`cache/panic-signal/`)에서 온 투매 입력만 갖는다 → 1단계 후보는 배정 0.
  //   가격선은 `planPanicCandidate`(engine/panicRebound.mjs)가 만든다. `maxHoldingDays: 5` 는 선언이다 —
  //   재배치 투매 분기가 보유일 룰 **앞**에서 돌려보내므로 손절 고정·시간 상한의 소유자는 그 분기다(D2).
  //   `entryCutoffHhmm`·`lossReentryBlock` 없음(Q3 ⓐ DE 비적용) · `intradayTrigger` 대상 아님.
  [PANIC_KEY]: defineRule({
    requiredIndicators: ['panicRank'],
    test: (ind) => Number.isInteger(ind.panicRank) && ind.panicRank >= 1 && ind.panicRank <= PANIC_PICK_N,
    entryMode: 'LIMIT_ON_DIP',
    maxHoldingDays: PANIC_MAX_HOLD,
  }),

  // 후보 HB 종가 매수 — **낮 후보에는 언제나 부적격이다.** 규칙이 없으면 `matchesCandidate` 가 true 라 매핑에 넣는 순간 1단계 후보가
  //   전부 이 전략으로 배정된다(F14). 사는 길은 데몬의 15:20 매수 하나다 — ⛔ 이 규칙을 지우거나 조건을 넣지 마라.
  [OVERNIGHT_KEY]: defineRule({
    requiredIndicators: [],
    test: () => false,
    entryMode: 'LIMIT_ON_DIP',
  }),
}

/**
 * 후보가 그 전략의 진입 조건을 만족하는가 (§7 · G-D14~G-D22).
 *
 * ★ **규칙이 없는 전략은 `true` 다 — fail-safe.** `default-*` 3종·
 *   사용자 정의 전략에는 ⑤ 의 후보 조건이 없다. 여기서 false 를 반환하면 **⑤ 이전에 돌던
 *   편성이 그날부터 후보 0건이 된다.** 규칙의 부재는 "조건 없음" 이지 "부적격" 이 아니다.
 *   (④ §11 층 1·2·3 fail-safe 와 같은 축 — `maxHoldingDays` 도 같은 규약이다)
 *
 * @param {object} candidate `indicators` 블록을 가진 후보 (§9.4)
 * @param {object|string} strategy 전략 행 또는 `strategy_key`
 */
export function matchesCandidate(candidate, strategy) {
  const key = typeof strategy === 'string' ? strategy : strategy?.strategy_key
  const rule = strategyRules[key]
  if (!rule) return true
  return rule.matchesCandidate(candidate)
}

/**
 * 후보 `DE` — 전략별 진입 제한. 순수. 막으면 사유 문자열, 아니면 `null`.
 * 규칙(`strategyRules[key].entryCutoffHhmm`·`lossReentryBlock`)이 없는 전략은 언제나 `null`(현행 그대로).
 * `lossExitTickers` 를 모르면(`Set` 이 아니면) 그 규칙을 가진 전략은 막는다 — 모르는 상태로 다시 사지 않는다.
 * @param {string} strategyKey
 * @param {string} ticker
 * @param {{ hhmm: number, lossExitTickers: Set<string>|null }} ctx  `hhmm` = KST 시·분(예 1100)
 */
export function strategyEntryBlock(strategyKey, ticker, { hhmm, lossExitTickers }) {
  const rule = strategyRules[strategyKey]
  if (!rule) return null
  if (Number.isInteger(rule.entryCutoffHhmm) && !(hhmm < rule.entryCutoffHhmm)) {
    return `진입 마감 ${String(rule.entryCutoffHhmm).padStart(4, '0').replace(/(\d\d)$/, ':$1')} 이후`
  }
  if (rule.lossReentryBlock) {
    if (!(lossExitTickers instanceof Set)) return '손실 청산 이력 미지'
    if (lossExitTickers.has(String(ticker))) return '오늘·직전 거래일 손실 청산 종목'
  }
  return null
}

// ⚠️ `maxHoldingDays` 접근자(`maxHoldingDaysFor`)는 두지 않는다 — 소비자는 S5 뿐이고,
//    지금 두면 `strategyRules[key].maxHoldingDays` 직접 접근과 두 경로가 된다(S3 리뷰 권고 · yagni).
