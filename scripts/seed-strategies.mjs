#!/usr/bin/env node
/**
 * 로컬 전략·설정 SSOT 시딩 (docs/WORK-2026-08-17-stage-4-strategies.md §④ S1)
 *
 *   node --env-file=.env scripts/seed-strategies.mjs
 *
 * **`state/strategies.json` · `state/settings.json` 을 초기값으로 만들고, 이미 있으면
 * 누락 키만 채운다** (스펙 ④ 리뷰 반환 · 2026-09-03).
 *
 *   - **존재하는 키는 값이 무엇이든 건드리지 않는다.** 사용자가 편집한 값을 뭉개면 안 된다.
 *   - **없는 키는 채운다.** 존재 확인만 하던 예전 판은 새 필드가 기존 설치에 영원히
 *     도달하지 못했다 — 미러는 push 전용이라 마이그레이션의 DB 승계도 데몬에 닿지 않는다.
 *   - `writeJSON()` (tmp → rename) 을 그대로 쓴다 — 원자성 규약은 §4.5 한 곳이 소유.
 *   - 값은 마이그레이션 시딩(`0006`·`0017`)과 **완전히 같다** (§③-1 표 · ④ §4.1). 두 곳이
 *     갈라지면 로컬 SSOT 와 Supabase 미러가 다른 값을 갖는다.
 *
 * S2 부터 데몬이 부팅 시 `ensureLocalSeed()` 를 호출한다 — 사용자가 이 스크립트를
 * 수동으로 돌리는 것을 잊어도 매매 파일이 없어 fail-closed 되지 않게. 채울 것이 없으면
 * 쓰기 자체를 하지 않으므로 데몬 부팅 시 매번 불러도 안전하다.
 */

import { fileURLToPath } from 'node:url'

import { statePath } from '../engine/paths.mjs'
import {
  CORE_MAX_POSITIONS_DEFAULT,
  DOWNTREND_ELIGIBLE_KEYS,
  EXPOSURE_PCT_DEFAULT,
  MAX_POSITIONS_DEFAULT,
  readJSON,
  writeJSON,
} from '../engine/state.mjs'

/**
 * 후보 CC — 월간 보유 전략의 표시명. 옛 이름은 0017:123 시딩과 **바이트 동일**해야 한다
 * (규칙 13 이 이 값과 엄격 일치할 때만 교체하고, `G-CC1` 이 0017 SQL 에서 파싱해 잰다).
 * 새 이름에 `③`·*"GUI 편집 대상 아님"* 을 넣지 마라 — 그 안내는 전략 탭 배지가 소유하고, 이름은
 * 보유 종목 목록에도 찍혀 거기서는 잡음이다(CC D1).
 */
export const CORE_DISPLAY_NAME_RETIRED = '월간 팩터 코어 (③ 소유 · GUI 편집 대상 아님)'
export const CORE_DISPLAY_NAME = '월간 보유 (월간 팩터)'

/**
 * 후보 CK — 수수료율 기본값(%, 매수·매도 각각). **표시 전용**이다 — 손익 달력·전략 성과의 순(추정)
 * 계산에만 쓰이고 엔진 안에 소비자가 없다(`G-CK5`). 사용자가 GUI 전략 탭에서 본인 계좌 요율로 바꾼다.
 *
 * 출처: 한국투자증권 뱅키스 온라인 국내주식 표준 요율 — 이벤트 안내
 *   https://securities.koreainvestment.com/main/customer/notice/Event.jsp?gubun=i&cmd=TF04gb010002&num=2432
 *   · 정리글 https://lifenewsn24.com/
 * ⚠️ 공식 수수료 안내는 "유관기관 제비용 별도 징수" — 이 값에 유관기관 제비용이 포함되는지 미확정.
 *
 * 사본은 `gui/main/strategyFile.ts::COMMISSION_PCT_DEFAULT` · 0030 `default` 리터럴 둘이고
 * `G-CK6` 이 3곳 동치를 잰다. ⛔ 웹 트리에 두지 마라(웹은 값이 없으면 기본값으로 메우지 않는다).
 */
export const COMMISSION_PCT_DEFAULT = 0.0140527

/**
 * 후보 DR R5 — 일간 전략 표시명 한글화 표(키 8개 · 키는 그대로). `from` 은 0018 1절·옛 시딩과 **바이트 동일**해야 한다
 * (규칙 14 와 0036 이 이 값과 엄격 일치할 때만 바꾼다 · `G-DR2` 가 0018 에서 파싱해 잰다).
 * ⛔ `core-monthly-factor` 를 넣지 마라(CC 규칙 13 소유 · `G-CC4`) · ⛔ 매핑에서 빠진 2종(rsi2·golden)을 넣지 마라
 *    (매핑에서만 빠졌고 기존 보유 알림·목록이 지금 이름을 계속 쓴다 · DR R5).
 */
export const DISPLAY_NAME_RENAMES = Object.freeze({
  'bollinger-lower-reversion': Object.freeze({ from: '볼린저 하단 이탈 후 복귀', to: '밴드 하단 반등' }),
  'chaikin-ad-line': Object.freeze({ from: '차이킨 A/D Line 매집', to: '거래량 매집 포착' }),
  'macd-cross': Object.freeze({ from: 'MACD 시그널 교차 · 0선 위', to: '상승 모멘텀 교차' }),
  'turtle-20d-breakout': Object.freeze({ from: '터틀 20일 신고가 돌파', to: '20일 신고가 돌파' }),
  'volatility-breakout-lw': Object.freeze({ from: '변동성 돌파 (래리 윌리엄스 · k=0.5)', to: '변동성 돌파' }),
  'bollinger-squeeze-breakout': Object.freeze({ from: '볼린저 스퀴즈 돌파', to: '밴드 수축 후 돌파' }),
  'downtrend-rs-breakout': Object.freeze({ from: '하락장 상대강도 돌파 (하락장 전용 · k=0.5)', to: '하락장 강세주 돌파' }),
  'leader-52w-weekly': Object.freeze({ from: '주도주 52주 고가 근접 (주간 교체 · L1)', to: '주도주 주간 교체' }),
})

// §③-1 표. 마이그레이션 0006 시딩과 동일. `trailing_stop_pct` 는 시딩 시점 계산된 명시값.
export const STRATEGIES = {
  // ③ 소유 상수 — GUI 편집 대상 아님. `apply-plan` §8.2 FK 검증이 코어 후보를 통과시키려면
  // 이 상수의 실체가 반드시 있어야 한다(없으면 코어 편성 전부 exit 1).
  // 값은 마이그레이션 0017 시딩과 정확히 일치해야 한다 — 갈라지면 로컬 SSOT 와 Supabase 미러가
  // 다른 값을 갖는다. display_name 만 예외 — 0028 이 DB 를 이 값으로 옮긴다(CC). `take_profit_1_pct`·`trailing_stop_pct` 는 CHECK(>0) 통과용 극소 양수
  // (0006:48·50 · 코어는 embedded 값 우선이라 실질 미소비).
  'core-monthly-factor': {
    strategy_key: 'core-monthly-factor',
    display_name: CORE_DISPLAY_NAME,
    max_positions: 0,
    position_size_pct: 0,
    stop_loss_pct: -8.0,
    take_profit_1_pct: 0.01,
    take_profit_2_pct: null,
    trailing_stop_pct: 0.01,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND', 'SIDEWAYS', 'CORRECTION'],
    active: true,
  },
  // ---------------------------------------------------------------------------
  // ⑤ 일간 전략 8행 (스펙 ⑤ §10.1 표 · S3). 값은 마이그레이션 0018 시딩과 **정확히 일치**해야
  // 한다 (G-D22) — 갈라지면 로컬 SSOT 와 Supabase 미러가 다른 값을 갖는다.
  // display_name 만 예외 — 0018 1절은 옛 이름이고 0036 이 DB 를 새 이름으로 옮긴다(DR · `DISPLAY_NAME_RENAMES`).
  //
  //  · `stop_loss_pct` — 국면 기본값 축 그대로 (UPTREND -4.0 · SIDEWAYS -3.0 · CORRECTION -2.5).
  //  · `take_profit_1_pct` — |stop| × 1.75~2.0. ⚠️ **1.5 배(= MIN_RISK_REWARD)로 낮추지 마라** —
  //    호가 반올림만으로 후보의 44~47% 가 R:R 탈락한다(§10.1 4회차 차단 3 · G-D57 이 잠근다).
  //  · `take_profit_2_pct = tp1 × 2` · `trailing_stop_pct = |stop| × 0.75`.
  //  · `max_daily_loss_pct` 는 포트폴리오 단위 지표라 전 전략 동일하다.
  //
  // ⛔ ORB(오프닝 레인지) 전략 행은 만들지 않는다 (§4.3 사용자 판정) — 실체가 있으면 사용자가
  //    GUI 에서 켤 수 있다. **키 문자열조차 남기지 않는다** (`G-D46` 이 리포 전역을 grep 한다).
  // ⛔ 옛 기본 전략 3종은 S6 이 지웠다(마이그레이션 0018 3절). **되살리지 마라** —
  //    `ensureLocalSeed` 가 매 부팅에 부활시켜 진입 조건 없는 전략이 다시 매매에 든다.
  // ---------------------------------------------------------------------------
  'turtle-20d-breakout': {
    strategy_key: 'turtle-20d-breakout',
    display_name: DISPLAY_NAME_RENAMES['turtle-20d-breakout'].to,
    max_positions: 2,
    position_size_pct: 12,
    stop_loss_pct: -4.0,
    take_profit_1_pct: 7.0,
    take_profit_2_pct: 14.0,
    trailing_stop_pct: 3.0,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND'],
    active: true,
  },
  'volatility-breakout-lw': {
    strategy_key: 'volatility-breakout-lw',
    display_name: DISPLAY_NAME_RENAMES['volatility-breakout-lw'].to,
    max_positions: 2,
    position_size_pct: 12,
    stop_loss_pct: -4.0,
    take_profit_1_pct: 7.0,
    take_profit_2_pct: 14.0,
    trailing_stop_pct: 3.0,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND'],
    active: true,
  },
  'bollinger-squeeze-breakout': {
    strategy_key: 'bollinger-squeeze-breakout',
    display_name: DISPLAY_NAME_RENAMES['bollinger-squeeze-breakout'].to,
    max_positions: 2,
    position_size_pct: 10,
    stop_loss_pct: -4.0,
    take_profit_1_pct: 7.0,
    take_profit_2_pct: 14.0,
    trailing_stop_pct: 3.0,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND', 'SIDEWAYS'],
    active: true,
  },
  'bollinger-lower-reversion': {
    strategy_key: 'bollinger-lower-reversion',
    display_name: DISPLAY_NAME_RENAMES['bollinger-lower-reversion'].to,
    max_positions: 1,
    position_size_pct: 8,
    stop_loss_pct: -3.0,
    take_profit_1_pct: 5.5,
    take_profit_2_pct: 11.0,
    trailing_stop_pct: 2.25,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['SIDEWAYS', 'CORRECTION'],
    active: true,
  },
  'rsi2-pullback': {
    strategy_key: 'rsi2-pullback',
    display_name: 'RSI(2) 눌림목',
    max_positions: 2,
    position_size_pct: 8,
    stop_loss_pct: -2.5,
    take_profit_1_pct: 5.0,
    take_profit_2_pct: 10.0,
    trailing_stop_pct: 1.875,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['SIDEWAYS', 'CORRECTION'],
    active: true,
  },
  'macd-cross': {
    strategy_key: 'macd-cross',
    display_name: DISPLAY_NAME_RENAMES['macd-cross'].to,
    max_positions: 1,
    position_size_pct: 10,
    stop_loss_pct: -4.0,
    take_profit_1_pct: 7.0,
    take_profit_2_pct: 14.0,
    trailing_stop_pct: 3.0,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND'],
    active: true,
  },
  'golden-cross-align': {
    strategy_key: 'golden-cross-align',
    display_name: '골든크로스 · 정배열',
    max_positions: 1,
    position_size_pct: 10,
    stop_loss_pct: -4.0,
    take_profit_1_pct: 7.0,
    take_profit_2_pct: 14.0,
    trailing_stop_pct: 3.0,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND'],
    active: true,
  },
  'chaikin-ad-line': {
    strategy_key: 'chaikin-ad-line',
    display_name: DISPLAY_NAME_RENAMES['chaikin-ad-line'].to,
    max_positions: 1,
    position_size_pct: 10,
    stop_loss_pct: -4.0,
    take_profit_1_pct: 7.0,
    take_profit_2_pct: 14.0,
    trailing_stop_pct: 3.0,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND', 'SIDEWAYS'],
    active: true,
  },
  // CN — 하락장 전용 상대강도 변동성 돌파 (운영 규칙 3 의 유일한 예외 · 2026-10-20 사용자 판정).
  // 청산 %는 LW 값 그대로(Q2) · 일일 손실 −2(엔진 바닥 R9 와 같은 값) · 5% × 정원 2 = 10%(`DE` 2026-10-29 —
  // Q3 의 10% 에서 낮췄다 · 노출 상한 상수 20 은 그대로 위에 있다 · ⚠️ 시딩은 부재만 채우므로 기존 설치는 GUI 에서 고친다) ·
  // **`active: false`**(Q9 — GUI 에서 켜야 시작 · `fillMissing` 은 부재만 물질화하므로 켠 값을 덮지 않는다).
  // ⚠️ 이 행은 마이그레이션 시딩이 없다 — DB 에는 데몬 미러가 올린다(원격 v31 이상일 때만 · `strategyRows`).
  //    `allowed_regimes` 는 정확히 `['DOWNTREND']` 다(0031 CHECK · GUI 저장 경계 · resolveActiveStrategies).
  'downtrend-rs-breakout': {
    strategy_key: 'downtrend-rs-breakout',
    display_name: DISPLAY_NAME_RENAMES['downtrend-rs-breakout'].to,
    max_positions: 2,
    position_size_pct: 5,
    stop_loss_pct: -4.0,
    take_profit_1_pct: 7.0,
    take_profit_2_pct: 14.0,
    trailing_stop_pct: 3.0,
    max_daily_loss_pct: -2.0,
    allow_new_entry: true,
    allowed_regimes: ['DOWNTREND'],
    active: false,
  },
  // DN-8 주도주 L1 (52주 고가 근접 상위 5 · 주간 교체 · Q4 정원 3 × 10%). 이 행의 손절·익절·트레일링 %는 **판정에 쓰이지 않는다** —
  // L1 선은 `engine/leaderL1.mjs::planLeaderCandidate` 가 ATR 로 만들고 데몬은 embedded 값만 본다(R10). 값은 DB CHECK(0006)·
  // GUI `validateStrategy`·`strategyEligible`(tp2 > 0)를 통과하고 잘못 소비돼도 무해한 방향이다(−99 = rollover 가 잘못 써도 상향 없음 ·
  // `planCandidate` 가 잘못 써도 R:R 로 버린다). ⛔ `take_profit_2_pct` 를 null 로 바꾸지 마라(L1 배정 0).
  // ⛔ 출하 기본 매핑(`DEFAULT_STRATEGY_KEYS`)에 넣지 마라 — 사용자가 GUI 매핑 3국면에 넣는다(Q2) · 빈 매핑을 이 키로 채우지 마라.
  // DB 반영은 사용자 정의 전략과 같은 미러 `strategyRows` 경로다(마이그레이션 0).
  'leader-52w-weekly': {
    strategy_key: 'leader-52w-weekly',
    display_name: DISPLAY_NAME_RENAMES['leader-52w-weekly'].to,
    max_positions: 3,
    position_size_pct: 10,
    stop_loss_pct: -99,
    take_profit_1_pct: 0.01,
    take_profit_2_pct: 0.02,
    trailing_stop_pct: 0.01,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND', 'SIDEWAYS', 'CORRECTION'],
    active: true,
  },
  // 후보 EI 하락장 신고가 뒤 재눌림(EH ① · 2026-11-18 사용자 승인 · 운영 규칙 3 허용 목록 2번째). 손절·익절·트레일링 %는 L1 과 같은 이유로
  // **판정에 쓰이지 않는 자리표시**다 — 선은 `engine/secondPullback.mjs::planEiCandidate` 가 ATR 로 만들고 데몬은 embedded 값만 본다.
  // −2 = 하락장 일일 손실 바닥 · 정원 2 = 하락장 합계 상한과 같다(합계 상한은 상수 그대로) · **`active: false`**(GUI 하락장 매핑 저장이 켠다 · CN-4).
  // ⚠️ DB 반영은 미러(원격 v38 이상일 때만 · `downtrendKeyPushable`) · `DISPLAY_NAME_RENAMES` 대상 아님(처음부터 한국어 이름).
  'downtrend-second-pullback': {
    strategy_key: 'downtrend-second-pullback',
    display_name: '하락장 신고가 뒤 재눌림',
    max_positions: 2,
    position_size_pct: 10,
    stop_loss_pct: -99,
    take_profit_1_pct: 0.01,
    take_profit_2_pct: 0.02,
    trailing_stop_pct: 0.01,
    max_daily_loss_pct: -2.0,
    allow_new_entry: true,
    allowed_regimes: ['DOWNTREND'],
    active: false,
  },
}

/**
 * 국면 접두사 → **신규 설치 기본 배열** (DR R1 · 2026-11-10 사용자 판정).
 *
 * **순서 = 2단계 배정 우선순위다** — 두 전략 조건에 다 맞는 후보는 앞 전략의 청산선·비중을 받는다
 * (`build-plan.mjs::assignByPriority`). 순서 근거는 단기 전략 백테스트 §3.2 비모호 승률 내림차순이고,
 * `volatility-breakout-lw` 를 상승 맨 끝에 남긴 것은 2026-11-10 사용자 판정(Q3 ⓑ)이다.
 * ⚠️ 마이그레이션 `0018` 2절과 **정확히 같아야 한다** (`G-D43`) — 갈라지면 로컬 SSOT(데몬이
 *    읽는 값)와 Supabase(웹이 보는 값)가 다른 매핑을 갖는다.
 * ④ 실효 부등식(`Σ 앞 n-1 전략 정원 < 국면 상한`)을 만족한다: UPTREND 1+1+2=4 < 5 ·
 * SIDEWAYS·CORRECTION 원소 1개. **⛔ 원소를 더하려면 정원·상한을 함께 본다** —
 * 부등식이 깨지면 뒤쪽 전략이 배정돼도 `allocateCandidates` 가 전부 잘라낸다.
 * ⛔ 국면 상한(5/3/2)을 올리는 것은 노출 증가라 사용자 승인 사항이다.
 * ⛔ 기존 설치의 매핑을 이 값으로 바꾸는 이행을 만들지 마라(DR R4) — 사용자가 고른 값과 출하 기본이
 *    남은 값을 구분할 수 없다. 출하 기본에서 빠진 전략도 정의·`active`·이름은 그대로다(R11).
 */
const DEFAULT_STRATEGY_KEYS = {
  uptrend: ['chaikin-ad-line', 'macd-cross', 'turtle-20d-breakout', 'volatility-breakout-lw'],
  sideways: ['bollinger-lower-reversion'],
  correction: ['bollinger-lower-reversion'],
}

/**
 * 국면 접두사 → 옛 단수 키의 시딩 기본값. **각 배열의 첫 원소다** — 두 곳에 값을 적으면
 * 갈라진다. 단수 키는 ④ 가 남긴 폐기 유예 필드이고 데몬은 배열만 읽는다(미러만 push 한다).
 */
const DEFAULT_STRATEGY_KEY = Object.fromEntries(
  Object.entries(DEFAULT_STRATEGY_KEYS).map(([p, keys]) => [p, keys[0]]),
)

// §③-4 표. DOWNTREND 컬럼 없음 (C-3).
const SETTINGS_BASE = {
  id: 1,
  uptrend_strategy_key: DEFAULT_STRATEGY_KEY.uptrend,
  sideways_strategy_key: DEFAULT_STRATEGY_KEY.sideways,
  correction_strategy_key: DEFAULT_STRATEGY_KEY.correction,
  // 스펙 ② §9-A — 코어/새틀라이트 몫. **기본값 0 은 안전장치다**: 0+0 은 "미설정" 이고
  // 계획 편성이 전 자금을 새틀라이트로 돌린다(현행 동작). 시딩이 자동으로 자금 배분을
  // 바꾸지 않는다. GUI 편집 화면은 ④ 의 몫이라, 그전에는 이 파일을 직접 고친다.
  // ★ Supabase 는 **단방향 미러**다 — DB 를 고쳐도 데몬은 이 파일만 읽는다.
  core_pct: 0,
  satellite_pct: 0,
  // BY R1-4 — 월간 보유 상한. `fillMissing` 이 **부재일 때만** 물질화한다(손상값은 고치지 않는다 ·
  // `loadSettings` 의 부재 승계와 같은 상수). 이 키가 미러 투영(`settingsRow`)과 짝이 안 맞으면
  // 동기화가 settings 묶음을 unsyncable 로 본다 — 둘은 같은 커밋이다.
  core_max_positions: CORE_MAX_POSITIONS_DEFAULT,
  // 후보 CK §2.3 — 표시 전용 수수료율. `fillMissing` 이 **부재일 때만** 물질화한다 — 존재하는 손상값
  // (문자열·음수·1 초과)은 고치지 않는다(표시층이 null 로 보이고 미러는 컬럼을 생략한다). 미러 투영
  // (`settingsRow`)·0030 과 같은 커밋이다(짝이 안 맞으면 동기화가 settings 를 unsyncable 로 본다).
  commission_pct: COMMISSION_PCT_DEFAULT,
}

/**
 * ④ §4.1 복수 shape 의 9필드 기본값 (배열 3 · `_max_positions` 3 · `_exposure_pct` 3).
 *
 *  - **기존 파일(승계 경로): 그 파일의 옛 단수 키 하나로 배열을 만든다** — `0017`
 *    마이그레이션 절차 2(`coalesce(..., array[<regime>_strategy_key])`)와 같은 규칙이다.
 *    사용자가 단수 키를 바꿔 놨는데 시딩 기본으로 되돌리면 그 편집이 사라진다
 *    (④ `G-N29` · ⑤ `G-D46b` 가 잠근 계약 — **⛔ 여기서 §10.2 기본 배열을 얹지 마라**).
 *  - **신규 설치(단수 키 부재): ⑤ §10.2 기본 배열을 그대로 심는다** — 국면당 2~3전략.
 *    승계할 편집이 없는 자리라 출하 기본값이 그대로 간다(`G-D43`).
 *  - **수치 기본값은 `loadSettings::intOrKeep` 의 부재 승계와 같은 상수를 import 해서 쓴다**
 *    (④ §4.2 · 승계 규칙 이중화 금지). 여기는 파일에 **물리적으로 심는** 자리이고
 *    `loadSettings` 는 **읽을 때** 부재를 승계하는 자리다 — 두 값이 갈라지면 안 된다.
 *
 *  - ⛔ **단수 키(`<regime>_strategy_key`)를 배열 첫 원소에서 파생하지 마라** (Z-3 W3 판정 ·
 *    2026-09-09 · `G-Z4` ⓒ 가 잠근다). 단수 키가 없으면 `SETTINGS_BASE` 의 **출하 기본**이
 *    그대로 간다. 그 값의 소유자는 규칙 12(`fixRetiredSingularKeys`)와 미러 가드
 *    (`engine/mirror/map.mjs::settingsRow`) **둘뿐**이고, 여기에 세 번째 소유자를 만들면
 *    사용자가 고르지 않은 값이 웹에 사실처럼 뜬다. 표시 축의 잔여는 백로그 `Z-1` 이 갖는다.
 *
 * @param {object} prev 기존 settings (없으면 `{}`)
 */
function multiShapeDefaults(prev) {
  const out = {}
  for (const p of Object.keys(DEFAULT_STRATEGY_KEYS)) {
    const legacy = prev[`${p}_strategy_key`]
    out[`${p}_strategy_keys`] =
      typeof legacy === 'string' && legacy ? [legacy] : [...DEFAULT_STRATEGY_KEYS[p]]
    out[`${p}_max_positions`] = MAX_POSITIONS_DEFAULT[p]
    out[`${p}_exposure_pct`] = EXPOSURE_PCT_DEFAULT
  }
  return out
}

/**
 * 신규 설치가 처음부터 ④ shape 이 되게 한다 (단수 컬럼 + 자금 몫 + 복수 9필드 · §4.1).
 *
 * ⚠️ `multiShapeDefaults(SETTINGS_BASE)` 가 아니라 **`{}`** 를 넘긴다 — `SETTINGS_BASE` 에는
 *    단수 키가 있어서 승계 분기를 타고 배열이 원소 1개로 접힌다. 여기는 승계할 사용자 편집이
 *    없는 **신규 설치 자리**이므로 §10.2 기본 배열(2~3전략)이 맞다.
 */
export const SETTINGS = { ...SETTINGS_BASE, ...multiShapeDefaults({}), downtrend_strategy_keys: [] }

/**
 * `CN-4` §4.1 — 하락장 매핑(`downtrend_strategy_keys`)의 **부재 물질화 값**. 배포된 CN 의 켜짐/꺼짐을
 * 그대로 옮긴다: 이번 부팅 **전부터** 있던 허용 목록 행이 `active === true` ∧ 정확히 `['DOWNTREND']`
 * 이면 그 키, 아니면 `[]`(신규 설치의 기본 `[]` 과 시딩 행 `active:false` 가 거울로 맞는다).
 *
 *  - "이번 부팅 전부터 있던 행" = strategies 단계가 이번에 새로 만들거나 채우지 않은 행 — 시딩값을
 *    사용자 의도로 읽지 않는다(결과는 같지만 판정을 시딩값에 기대지 않는다).
 *  - **strategies 판독 실패(`a.value === null`)면 `{}`** = 이번 부팅엔 물질화하지 않는다. 의도를 모르는 채
 *    `[]` 를 심으면 켜 둔 사용자의 설정이 조용히 꺼진다 — 다음 부팅에 다시 판정(그 사이 엔진은 부재 경고 ·
 *    하락장 진입 0 = 안전 방향).
 *  - ⛔ `active` 를 여기서 바꾸지 마라(§2.2 기각 ⓐ — 옛 빌드가 뒤집힌 `true` 를 켜짐으로 읽는다).
 *  - ⛔ `multiShapeDefaults` 국면 루프에 넣지 마라(그 루프는 3국면 · 단수 키 승계 규약).
 *
 * @param {{ wrote: number, filled: string[], value: object|null }} a strategies 단계 결과
 */
function downtrendMappingDefault(a) {
  if (!a.value || typeof a.value !== 'object') return {}
  return {
    downtrend_strategy_keys: DOWNTREND_ELIGIBLE_KEYS.filter((k) => {
      const row = a.value[k]
      const ar = row?.allowed_regimes
      return a.wrote === 0 && !a.filled.includes(k) && row?.active === true &&
        Array.isArray(ar) && ar.length === 1 && ar[0] === 'DOWNTREND'
    }),
  }
}

/**
 * `defaults` 중 `target` 에 **물리적으로 없는 키만** 채운다. 존재하는 키는 값이 무엇이든
 * 건드리지 않는다 — 사용자 편집값 보존이 이 파일의 유일한 불변식이고, 손상값을 여기서
 * "고치면" ④ §4.2 의 세 지점 연쇄(`loadSettings` → `build-plan` → `apply-plan intIn`)가
 * 통째로 무의미해진다. `core_pct`/`satellite_pct` 의 기존 값도 이 규칙으로 보존된다.
 *
 * ⭐ **3분기 구분선** (Z-3 W2 판정 · 2026-09-09 사용자 확정 · `G-Z4` 가 잠근다):
 *  ⓐ **부재(`undefined`)는 물질화한다.** 선택이 **기록된 적이 없는** ④ 이행 상태이고, 여기서
 *     fail-closed 를 택하면 스키마를 얹은 날 아침에 전 사용자의 매매가 멈춘다(`Z-2` 유형).
 *  ⓑ **빈 배열(`[]`)은 절대 채우지 않는다.** `[]` 를 만드는 주체는 규칙 10 과 손편집뿐이고
 *     (GUI 는 `[]` 를 만들 수 없다 · `strategyFile.ts::validateMapping`), 그래서 그것은 부재가
 *     아니라 **기록된 상태**다. 채우면 사용자가 명시적으로 비운 상태가 소리 없이 되살아난다
 *     (2026-09-04 사용자 판정 위반). ⛔ `!target[k]` 로 넓히지 마라 — `0`·`[]` 이 함께 덮인다.
 *  ⓒ **읽기 실패는 무접촉.** `ensureFile` 의 catch 가 파일을 원문 그대로 두고 `value:null`.
 *
 * @returns {string[]} 채운 키 목록 (빈 배열이면 쓸 것이 없다)
 */
function fillMissing(target, defaults) {
  const filled = []
  for (const [k, v] of Object.entries(defaults)) {
    if (target[k] !== undefined) continue
    target[k] = v
    filled.push(k)
  }
  return filled
}

/**
 * ④ §4B.1 **규칙 10 (⑤ 신설)** — `<regime>_strategy_keys` 배열에서 `STRATEGIES` 상수에 없는
 * 키를 **제거한다**.
 *
 * 왜 필요한가: ⑤ 가 `default-*` 3종을 지웠는데 기존 설치의 `settings` 배열은 그 키를 계속
 * 가리킨다. 그대로 두면 `resolveActiveStrategies` 가 매 tick warning 을 내고 fail-closed 로
 * 접힌다(신규 진입 0). 사용자가 GUI 에서 새 전략을 고르면 정상 복귀한다.
 *
 *  - **제거만 한다. 추가하지도 치환하지도 않는다.** 빈 배열이 되어도 채우지 않는다 —
 *    사용자가 고르지 않은 전략으로 매매를 시작하는 것이 더 나쁘다(그때는 §9.3.1 대로
 *    "활성 전략 0" warning → 알림 1건 + 신규 진입 정지).
 *  - ⭐ **판정 기준은 `known`(규칙 11 을 태운 뒤의 *로컬 전략 맵*)에 그 키가 있는가 하나**다.
 *    ⛔ **`STRATEGIES` 상수로 재지 마라** — 그것은 술어 필터이고 **사용자 정의 전략을
 *    매 부팅 지운다.** 재현: 사용자가 GUI 에서 `my-custom` 을 배정(picker 는 파일 맵으로
 *    옵션을 만들고 `validateMapping` 도 파일 맵으로 검증한다 · `strategyFile.ts:310`) →
 *    다음 부팅에 규칙 10 이 제거 → 그 국면 배열이 `[]` → **신규 진입 0** → 다시 골라도
 *    또 지워진다(영구 루프 · 편집이 파일에서 소실된다). 유효성의 원천은 **파일 맵 하나**여야
 *    한다 — `resolveActiveStrategies`(`engine/state.mjs:251`)·`validateMapping`·GUI picker 가
 *    전부 그것을 쓴다. 규칙 11 이 `default-*` 를 맵에서 이미 지웠으므로 그 3키는 그대로 잡힌다.
 *  - 값의 좋고 나쁨을 보지 않는다 — 그래야 "손상값을 고친다" 로 번질 표면이 없다
 *    (CLAUDE.md: 설정을 "안전하게 고치면" 위험 축에서는 완화가 된다).
 *  - 배열 필드가 없거나 배열이 아니면 아무것도 하지 않는다 (규칙 1·2 가 소유).
 *  - ⛔ **단수 키(`<regime>_strategy_key`)에는 적용하지 않는다** — `not null` FK 라 제거하면
 *    또 다른 제약 위반이다. 그 축은 미러 push 스킵이 소유한다(§9.3.2 · `engine/mirror/map.mjs`).
 *
 * @param {object|null} known 로컬 전략 맵. **null 이면 아무것도 제거하지 않는다** —
 *        전략 파일이 손상돼 무엇이 유효한지 모르는 상태에서 참조를 지우면 복구 불가능한
 *        사용자 데이터가 사라진다. 그 경우 로더가 fail-closed 하므로 매매는 어차피 멈춘다.
 * @returns {string[]} 제거한 키 (순서 보존 · `filled` 와 **별개 배열**)
 */
function pruneInvalidStrategyKeys(settings, known) {
  const removed = []
  if (!known || typeof known !== 'object') return removed
  // CN-4 §4.1 — 하락장 매핑도 같은 규칙(맵에 없는 키 제거만). 허용 목록 밖 원소는 지우지 않는다
  //   (손상은 고치지 않는다 · 엔진 P1 이 경고와 함께 제외).
  for (const field of [...Object.keys(DEFAULT_STRATEGY_KEYS).map((p) => `${p}_strategy_keys`), 'downtrend_strategy_keys']) {
    const arr = settings[field]
    if (!Array.isArray(arr)) continue
    const kept = arr.filter((k) => Object.hasOwn(known, k))
    if (kept.length === arr.length) continue
    for (const k of arr) if (!Object.hasOwn(known, k)) removed.push(String(k))
    settings[field] = kept
  }
  return removed
}

/**
 * ⑤ S6 이 지운 옛 기본 전략 3종. **리터럴 목록이다 — 술어가 아니다**(§9.2.1).
 *
 * ⛔ *"`STRATEGIES` 에 없으면 제거"* 로 일반화하지 마라. `gui/main/strategyFile.ts:172` 의
 *    `validateStrategy` 는 `KEY_RE` 만 통과하면 **임의 키를 허용**하므로 사용자 정의 전략이
 *    실재할 수 있고, 술어 필터는 그것을 조용히 지운다. §9.2 의 원 근거가 바로 그것이다.
 * ⛔ `core-monthly-factor` 를 이 목록에 넣지 마라 (③ 소유 · `G-D47`).
 */
export const S6_REMOVED_STRATEGY_KEYS = ['default-uptrend', 'default-sideways', 'default-correction']

/**
 * ④ §4B.1 **규칙 11 (⑤ 11회차 신설)** — `strategies` 맵에서 위 3키를 **삭제한다**.
 *
 * 왜 `ensureLocalSeed` 인가: 이 함수는 데몬 부팅 경로에서 **전략 로드·미러 push 보다 앞**에
 * 돈다(`engine/daemon.mjs:1520` vs `:1523`·`:1621`). 로컬 맵을 먼저 비워야 **부활 경로에 창이
 * 남지 않는다** — 마이그레이션 `0018` 3절이 DB 에서 지운 3행을, 로컬 맵을 그대로 옮기는
 * `strategyRows` + `merge-duplicates` upsert 가 다음 부팅에 **INSERT 로 되살리기** 때문이다.
 *
 * ⛔ **`engine/mirror/map.mjs::strategyRows` 에 키 필터를 넣지 마라** — 부활 차단의 소유자는
 *    이 규칙 하나다. 소유자를 둘로 두면 판정이 갈리고, 술어 필터는 사용자 정의 전략을 지운다.
 * ⛔ 추가·치환 금지. 맵이 비어도 채우지 않는다(부재는 규칙 1 이 소유한다).
 *
 * @returns {string[]} 삭제한 키 — ⛔ **`removed`(규칙 10 산출물)와 합치지 마라**(§9.2.1)
 */
function dropRetiredStrategies(strategies) {
  const dropped = []
  for (const k of S6_REMOVED_STRATEGY_KEYS) {
    if (!Object.hasOwn(strategies, k)) continue
    delete strategies[k]
    dropped.push(k)
  }
  return dropped
}

/**
 * 후보 CC **규칙 13** — `core-monthly-factor` 의 표시명이 옛 이름과 **엄격 일치**할 때만 새 이름으로
 * 바꾼다.
 *
 * 왜 필요한가: 상수만 바꾸면 `fillMissing` 은 이미 있는 키를 건드리지 않아 기존 설치에 도달하지
 * 않는다. DB 쪽 짝은 마이그레이션 0028 이다(같은 조건부 UPDATE).
 *
 * ⛔ **리터럴 키 1개만 본다 — 맵 순회 금지.** 사용자 정의 전략의 이름이 우연히 옛 문자열과 같아도
 *    무접촉이어야 한다(규칙 11 과 같은 결 · 술어 일반화는 사용자 데이터를 바꾼다).
 * ⛔ trim·정규화 금지 — 사용자가 손으로 바꾼 이름은 그대로 둔다.
 *
 * @returns {boolean} 바꿨으면 true
 */
function renameRetiredCoreDisplayName(strategies) {
  const s = strategies['core-monthly-factor']
  if (!s || typeof s !== 'object' || s.display_name !== CORE_DISPLAY_NAME_RETIRED) return false
  s.display_name = CORE_DISPLAY_NAME
  return true
}

/**
 * 후보 DR **규칙 14** — `DISPLAY_NAME_RENAMES` 의 키마다 표시명이 옛 이름과 **엄격 일치**할 때만 새 이름으로
 * 바꾼다. 규칙 13 과 같은 방식이고 DB 쪽 짝은 마이그레이션 0036(같은 조건부 UPDATE)이다.
 *
 * 왜 필요한가: 상수만 바꾸면 `fillMissing` 은 이미 있는 키를 건드리지 않아 기존 설치에 닿지 않는다.
 *
 * ⛔ **표의 리터럴 키만 순회한다 — 전략 맵 순회 금지.** 사용자 정의 전략의 이름이 우연히 옛 문자열과 같아도
 *    무접촉이어야 한다(규칙 11 의 교훈 · 술어 일반화는 사용자 데이터를 바꾼다).
 * ⛔ trim·정규화·부분 일치 금지 — 사용자가 손으로 바꾼 이름은 그대로 둔다.
 * 데몬 부팅 경로라 던지지 않는다(`null`·비객체는 건너뛴다).
 *
 * @returns {string[]} 바꾼 키 — ⛔ `removed`(규칙 10 전용)·`filled` 와 합치지 마라
 */
function renameRetiredDisplayNames(strategies) {
  const renamed = []
  for (const [k, { from, to }] of Object.entries(DISPLAY_NAME_RENAMES)) {
    const s = strategies[k]
    if (!s || typeof s !== 'object' || s.display_name !== from) continue
    s.display_name = to
    renamed.push(k)
  }
  return renamed
}

/**
 * ④ §4B.1 **규칙 12 (⑤ 11회차 신설)** — 단수 키 `<regime>_strategy_key` 의 값이 위 3키 중
 * 하나면 `SETTINGS_BASE` 의 같은 필드 값으로 **정정한다**.
 *
 * 왜 필요한가: 규칙 11 이 로컬 맵을 비우면 §9.3.2 미러 가드가 발동해 settings push 를
 * 건너뛴다. 그런데 **GUI 는 배열만 저장하므로**(`strategyFile.ts:291~317`) 단수 키를 되살릴
 * 경로가 **없다** → 가드가 영구 발동해 `core_pct`·`satellite_pct` 가 웹에서 옛 값으로 굳는다.
 * 이행은 이 규칙이 하고, 가드는 **상시 방어선**으로 남는다(§9.3.2 층 분리).
 *
 * **규칙 10 의 "치환 금지" 를 깨지 않는 이유** (§9.2.1 표):
 *  ⓐ 대상 필드가 **매매 판정 경로에서 읽히지 않는다** — `loadSettings` 는 배열이 있으면
 *    단수 키를 보지 않고(`engine/state.mjs:134`), 규칙 10 이 배열을 항상 만들어 둔다.
 *  ⓑ 매핑이 **리터럴 3쌍 고정**이다 — 새 상수를 만들지 않는다.
 *  ⓒ 대상 값은 **S6 이후 존재할 수 없다** — 정정하지 않으면 그 필드는 영구히 무효다.
 *  ⓓ **손상값은 고치지 않는다** — 3키가 아니면 손대지 않으므로 CLAUDE.md 의
 *    *"부재는 승계하되 손상은 고치지 말고 마지막 게이트가 거부하게 둔다"* 와 어긋나지 않는다.
 *
 * ⛔ 배열에는 적용하지 않는다(규칙 10 소유) · ⛔ 배열 첫 원소로 동기화하지 마라
 *    (사용자가 고르지 않은 값이 웹에 사실처럼 뜬다).
 *
 * @returns {string[]} 정정한 필드명 — ⛔ `filled`·`removed` 와 합치지 마라
 */
function fixRetiredSingularKeys(settings) {
  const fixed = []
  for (const p of Object.keys(DEFAULT_STRATEGY_KEYS)) {
    const field = `${p}_strategy_key`
    if (!S6_REMOVED_STRATEGY_KEYS.includes(settings[field])) continue
    settings[field] = SETTINGS_BASE[field]
    fixed.push(field)
  }
  return fixed
}

/**
 * 파일이 없으면 시딩하고, 있으면 **누락 키만 채운다**.
 *
 * 파싱 실패·shape 이상은 **던지지도 덮어쓰지도 않는다.** 이 함수는 데몬 부팅 경로라 여기서
 * 던지면 그날 손절 감시가 0 이 되고, 손상 파일을 덮으면 복구 가능한 사용자 데이터가 사라진다.
 * 그런 파일은 `loadStrategies`/`loadSettings` 가 null 로 fail-closed 한다. 파일시스템 오류
 * (쓰기 불가 등)는 `writeJSON` 이 그대로 위로 던진다 — 상태 파일을 못 만드는 환경은 정상
 * 매매가 불가능하다.
 *
 * @param {string} path 대상 파일
 * @param {'strategies'|'settings'} field 최상위 필드명
 * @param {(prev: object) => object} defaultsFor 기존 값을 받아 기본값 객체를 만든다
 * @param {(msg: string) => void} log
 * @param {((current: object) => { removed: string[], notes: string[] })|null} migrate
 *        이행 규칙(10·11·12). `notes` 가 비어 있지 않을 때만 파일을 다시 쓴다.
 *        `removed` 는 **규칙 10 산출물 하나**를 뜻한다 — 규칙 11·12 의 변경을 섞지 마라(§9.2.1).
 */
function ensureFile(path, field, defaultsFor, log, migrate = null) {
  let data
  try {
    data = readJSON(path)
  } catch (e) {
    // ⭐ 라벨은 **`읽기 실패`** 다 (Z-3 W4). `readJSON` 이 던지는 원인은 파싱만이 아니다 —
    //    권한(EACCES)·디렉터리(EISDIR)·I/O 오류가 같은 catch 로 들어온다. 이 줄은 데몬 부팅
    //    경로의 **진단 1줄**이고 그 뒤는 fail-closed 라, 사람이 어디를 볼지 정하는 유일한
    //    문장이다. ⛔ `e.message` 를 가공·요약하지 마라 — OS 오류 코드가 거기 실려 있다.
    log(
      `⚠️  ${path} 읽기 실패 — 시딩·보강을 건너뛴다 (${e.message})` +
        ' · 파싱·권한·경로 중 하나 · 로더가 fail-closed 한다',
    )
    // ⛔ `value: null` 이다 — 무엇이 유효한지 모르는 상태를 소비자가 구분해야 한다(규칙 10).
    return { wrote: 0, kept: 1, filled: [], removed: [], value: null }
  }

  if (data === null) {
    const seeded = defaultsFor({})
    writeJSON(path, { updatedAt: new Date().toISOString(), [field]: seeded })
    log(`로컬 SSOT 시딩 — ${path}`)
    // ⚠️ **얕은 사본으로 돌려준다.** `defaultsFor` 가 `strategies` 경로에서 모듈 상수
    //    `STRATEGIES` **자체**를 내므로, 소비자가 이 값을 변형하면 프로세스 내 상수가 오염되고
    //    그 뒤의 비교가 조용히 갈린다. 지금은 이 분기에서 migrate 가 돌지 않아 무해하지만,
    //    규칙 11 을 이 경로로 넓히는 순간 결함이 된다(리뷰 3바퀴 권고).
    return { wrote: 1, kept: 0, filled: [], removed: [], value: { ...seeded } }
  }

  const current = data[field]
  if (!current || typeof current !== 'object' || Array.isArray(current)) {
    log(`⚠️  ${path} 의 '${field}' 가 객체가 아니다 — 보강을 건너뛴다 · 로더가 fail-closed 한다`)
    return { wrote: 0, kept: 1, filled: [], removed: [], value: null }
  }

  const filled = fillMissing(current, defaultsFor(current))
  // ★ 이행 규칙(10·11·12)은 `fillMissing` **뒤**에 돈다 (§9.3 4회차 권고 5). 앞에 두면 배열
  //   필드가 아직 없어 규칙 10 이 아무것도 못 하고, 그 뒤 `multiShapeDefaults` 승계가 무효
  //   단수 키를 배열 원소로 새로 심어 그대로 남는다(`G-D45f`).
  const { removed, notes } = migrate ? migrate(current) : { removed: [], notes: [] }
  if (filled.length === 0 && notes.length === 0) {
    return { wrote: 0, kept: 1, filled, removed, value: current }
  }

  // 원자적 쓰기(tmp → rename)는 writeJSON 이 소유한다. 최상위의 다른 키는 스프레드로 보존한다.
  // 채움과 이행이 같이 나도 **파일 재기록은 1회**다 (§9.2.1 · `G-D45f` 가 로그 건수로 잰다).
  writeJSON(path, { ...data, updatedAt: new Date().toISOString(), [field]: current })
  const parts = []
  if (filled.length > 0) parts.push(`누락 키 ${filled.length}건 추가: ${filled.join(', ')}`)
  parts.push(...notes)
  log(`로컬 SSOT 보강 — ${path} · ${parts.join(' · ')}`)
  return { wrote: 0, kept: 1, filled, removed, value: current }
}

/**
 * DN-3 — `core_max_positions` 의미 교체 이행 (사용자 지시 2026-11-05 · 1회).
 * 옛 의미 = 동일비중 종목 상한(기본·최대 10) · 새 의미 = **시총 상위 N(기본 30)**. 저장값이 **정확히 옛 기본 10** 이면
 * 30 으로 한 번 올린다 — 10 은 옛 시딩이 물리적으로 심은 값이자 옛 최댓값이라 "가능한 만큼" 이라는 의도와 같다.
 * 10 이 아닌 값은 사용자 선택이라 건드리지 않는다.
 *
 * 표식은 **별도 파일**(`state/seed-migrations.json`)이다 — ⛔ settings.json 안(키·봉투)에 두지 마라:
 *   ㈀ settings 키는 미러 투영(`settingsRow`)과 짝이 안 맞으면 동기화가 settings 묶음을 unsyncable 로 막는다(AU R2-4)
 *   ㈁ GUI 저장(`writeMapping`·`writeCapital`)은 `{ updatedAt, settings }` 로 다시 써서 봉투 키를 지운다 → 사용자가 10 으로
 *      내린 값을 다음 부팅에 또 올린다.
 * 멱등: 표식이 있으면 무접촉 · 표식 파일·settings 를 못 읽으면 아무것도 쓰지 않는다(다음 실행에서 다시 본다).
 * 동기화(AU): 올린 값은 다른 설정 변경과 같은 로컬 편집이다 — 기준(base)이 10 이면 push · 다른 PC 의 새 빌드는 pull 또는
 *   스스로 이행해 agree. ⚠️ 옛 빌드 데몬은 부팅 때 로컬 10 을 미러로 밀어 원격을 되돌릴 수 있다 — 두 PC 는 같은 날 갱신한다.
 */
export const CORE_MAX_LEGACY_DEFAULT = 10
export const SEED_MIGRATION_CORE_MAX = 'dn3CoreMaxPositions30'
export const seedMigrationsPath = () => statePath('seed-migrations.json')

export function migrateCoreMaxPositions(log = () => {}) {
  const migPath = seedMigrationsPath()
  const setPath = statePath('settings.json')
  let mig
  try {
    mig = readJSON(migPath) ?? {}
  } catch (e) {
    log(`⚠️  ${migPath} 읽기 실패 — 월간 보유 상한 이행을 건너뛴다 (${e.message})`)
    return { changed: false, marked: false }
  }
  if (!mig || typeof mig !== 'object' || Array.isArray(mig)) {
    log(`⚠️  ${migPath} 가 객체가 아니다 — 월간 보유 상한 이행을 건너뛴다`)
    return { changed: false, marked: false }
  }
  if (mig[SEED_MIGRATION_CORE_MAX]) return { changed: false, marked: false }
  let data
  try {
    data = readJSON(setPath)
  } catch {
    return { changed: false, marked: false } // ensureLocalSeed 가 이미 읽기 실패를 알렸다
  }
  const cur = data?.settings
  if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return { changed: false, marked: false }
  const from = Object.hasOwn(cur, 'core_max_positions') ? cur.core_max_positions : null
  const changed = from === CORE_MAX_LEGACY_DEFAULT
  if (changed) {
    writeJSON(setPath, { ...data, updatedAt: new Date().toISOString(), settings: { ...cur, core_max_positions: CORE_MAX_POSITIONS_DEFAULT } })
    log(`월간 보유 상한 이행 — core_max_positions ${CORE_MAX_LEGACY_DEFAULT} → ${CORE_MAX_POSITIONS_DEFAULT} (DN-3 · 의미: 시총 상위 N · 1회)`)
  }
  writeJSON(migPath, { ...mig, [SEED_MIGRATION_CORE_MAX]: { at: new Date().toISOString(), from, to: changed ? CORE_MAX_POSITIONS_DEFAULT : from } })
  return { changed, marked: true }
}

/**
 * 로컬 SSOT 파일을 시딩하고 **누락 키를 채운다**.
 *
 * **사용자가 편집한 값은 절대 뭉개지 않는다** — 존재하는 키는 그대로 두고 없는 키만 채운다.
 * 존재 확인만 하던 예전 판은 멱등했지만, 그래서 ④ 가 새로 요구하는 9필드와
 * `core-monthly-factor` 상수가 **기존 설치에 영원히 도달하지 않았다**(미러는 push 전용이라
 * `0017` 의 DB 승계도 데몬에 닿지 않는다 — 로컬 파일이 SSOT다). 그 결과가 셋이었다:
 * GUI 렌더 크래시(배열 부재) · `resolveActiveStrategies` fail-closed 로 신규 진입 0 ·
 * `apply-plan` §8.2 FK 가 `core-monthly-factor` 를 못 찾아 그날 계획 전체 exit 1.
 *
 * 데몬 부팅 경로(engine/daemon.mjs main)에서 호출된다. 채운 내용은 log 로 사실만 남긴다.
 *
 * @param {(msg: string) => void} log 로그 채널 (기본 noop — CLI 는 자체 console.log 를 씀)
 * @returns {{ wrote: number, kept: number, filled: string[], removed: string[], paths: string[] }} 시딩 결과
 */
export function ensureLocalSeed(log = () => {}) {
  const stratPath = statePath('strategies.json')
  const setPath = statePath('settings.json')

  // 규칙 11 — 옛 기본 전략 3종을 로컬 맵에서 지운다. **리터럴 3키만**이고 사용자가 손으로
  // 만든 전략·`core-monthly-factor` 는 건드리지 않는다(§9.2.1). 이것이 미러 부활 경로를 닫는
  // 유일한 지점이다 — 이 함수는 미러 push(`daemon.mjs:1621`)보다 **앞**에 돈다.
  const a = ensureFile(stratPath, 'strategies', () => STRATEGIES, log, (cur) => {
    const dropped = dropRetiredStrategies(cur)
    const notes =
      dropped.length > 0
        ? [`옛 기본 전략 ${dropped.length}종 삭제: ${dropped.join(', ')} (⑤ S6 · 마이그레이션 0018 3절과 짝)`]
        : []
    // 규칙 13 — 규칙 11 뒤. note 는 `removed`(규칙 10 전용)에 섞지 않는다.
    if (renameRetiredCoreDisplayName(cur)) notes.push('월간 보유 전략 표시명 교체: core-monthly-factor (CC · 0028 과 짝)')
    // 규칙 14 — 규칙 13 바로 뒤(DR R7-4).
    const renamed = renameRetiredDisplayNames(cur)
    if (renamed.length > 0) notes.push(`전략 표시명 한글화 ${renamed.length}건: ${renamed.join(', ')} (DR · 0036 과 짝)`)
    return { removed: [], notes }
  })
  // 규칙 10(배열의 무효 참조 제거) + 규칙 12(단수 키 정정). 둘 다 settings 에만 준다.
  // CN-4 §4.1 — 하락장 매핑 부재 물질화는 strategies 결과(`a`)가 정한다. 신규 설치 기본 `[]` 은
  //   `SETTINGS` 에서 빼고 `downtrendMappingDefault(a)` 로만 넣는다(strategies 판독 실패면 넣지 않는다).
  const { downtrend_strategy_keys: _dtSeed, ...settingsSeed } = SETTINGS
  let dtMaterialized = null // 이번 실행에서 부재를 물질화한 값(로그용)
  const b = ensureFile(
    setPath,
    'settings',
    (prev) => {
      const dt = downtrendMappingDefault(a)
      if (prev.downtrend_strategy_keys === undefined && dt.downtrend_strategy_keys) dtMaterialized = dt.downtrend_strategy_keys
      return { ...settingsSeed, ...multiShapeDefaults(prev), ...dt }
    },
    log,
    (cur) => {
      // ⭐ 규칙 10 의 판정 기준은 **규칙 11 을 태운 뒤의 로컬 전략 맵**이다 (`a.value`).
      //    ⛔ `STRATEGIES` 상수를 넘기지 마라 — 사용자 정의 전략이 매 부팅 지워진다.
      //    전략 파일이 손상돼 `a.value` 가 null 이면 규칙 10 은 아무것도 제거하지 않는다.
      const removed = pruneInvalidStrategyKeys(cur, a.value)
      const fixed = fixRetiredSingularKeys(cur)
      const notes = []
      if (removed.length > 0) {
        notes.push(`무효 전략 참조 ${removed.length}건 제거: ${removed.join(', ')} (GUI 전략 탭에서 선택)`)
      }
      if (fixed.length > 0) {
        notes.push(`삭제된 전략을 가리키던 단수 키 ${fixed.length}건 정정: ${fixed.join(', ')} (표시 축 · 매매 무관)`)
      }
      if (dtMaterialized) {
        notes.push(`(기존 하락장 전략 사용 여부 승계: ${dtMaterialized.length > 0 ? '켜짐' : '꺼짐'})`)
      }
      return { removed, notes }
    },
  )

  // DN-3 — 의미가 바뀐 월간 보유 상한의 1회 이행(위 함수 주석). settings 보강 **뒤**(부재는 이미 30 으로 물질화됐다).
  //   이행 실패(표식·settings 쓰기 예외)는 로그만 남기고 다음 실행에서 재시도한다 — 매매 판정 무해이고, 던지면 데몬 부팅이
  //   exit 1(그날 손절 감시 0)이 된다(재리뷰 권고 2). ⛔ 위 시딩 쓰기 실패 규약은 바꾸지 않는다(그쪽은 그대로 던진다).
  try {
    migrateCoreMaxPositions(log)
  } catch (e) {
    log(`⚠️  월간 보유 상한 이행 실패 — 다음 실행에서 다시 시도한다 (${e instanceof Error ? e.message : String(e)})`)
  }

  return {
    wrote: a.wrote + b.wrote,
    kept: a.kept + b.kept,
    filled: [...a.filled, ...b.filled],
    // ⛔ `filled` 와 합치지 마라 — "채운 키" 로그가 거짓이 되고 ④ `G-N31`(*"채울 것이 없으면
    //    다시 쓰지 않는다"*)의 판정식이 흐려진다 (§9.2 항목 6).
    removed: [...a.removed, ...b.removed],
    paths: [stratPath, setPath],
  }
}

// CLI 진입점. 데몬이 import 만 할 때는 이 블록이 실행되지 않는다.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // ⚠️ **pid 가드는 이 블록 안에만 있다** (Z-3 W5 · §3.4). `ensureLocalSeed` 본문에 넣으면
  //    `build-plan`·`core-monthly` 가 **자기가 쥔 락에 자기가 막혀** 08:30 계획이 통째로 죽는다
  //    (그 둘은 `acquireBuildPlanLock` 안쪽에서 이 함수를 부른다 · `Z-2`).
  // 왜 막나: 파일 쓰기는 원자적(tmp→rename)이라 찢어진 파일은 안 생기지만, CLI 의
  //    read-modify-write 사이에 GUI(`writeMapping`)나 데몬 부팅이 쓰면 그 편집이 **조용히
  //    사라진다**(lost update). 건강한 설치에서 CLI 는 아무것도 쓰지 않으므로(`G-N31`) 여기서
  //    막히는 실행은 대부분 불필요한 실행이고, 진짜 치유가 필요하면 데몬 재기동이 같은 일을 한다.
  // ⛔ 락을 **획득하지 않는다** — 읽기 전용 판정이다(릴리스 경로·역방향 대기를 만들지 않는다).
  //    TOCTOU(판정 직후 데몬 기동)는 남지만 결과가 **같은 내용의 재기록**이라 손실이 없다.
  // ⛔ pid 판독·stale 판정을 여기 복제하지 마라 — 소유자는 `engine/daemonPid.mjs` 하나다.
  //    **CLI 블록 안에서 동적 import** 한다 — 근거는 둘이다: ⓐ `G-D65` ⓔ(*"import 만으로 파일을
  //    쓰지 않는다"*) ⓑ TLA 전파를 CLI 경로에 가둔다. ⛔ *"최상위 부작용을 늘리지 않으려고"* 가
  //    아니다 — `daemonPid.mjs` 는 부작용이 0 이다(2026-09-09 리뷰 정정).
  const { runningBuildPlanPid, runningDaemonPid } = await import('../engine/daemonPid.mjs')
  const busy = [
    ['데몬', runningDaemonPid()],
    ['계획 편성(build-plan·core-monthly)', runningBuildPlanPid()],
  ].find(([, pid]) => pid > 0)
  if (busy) {
    console.error(
      `❌ ${busy[0]}이 실행 중이다 (pid ${busy[1]}) — 시딩을 거부한다 (아무것도 쓰지 않았다).\n` +
        `   데몬 부팅·계획 편성 경로가 이미 같은 시딩을 돌린다 — 지금 겹쳐 쓰면 그쪽 편집이 조용히 사라진다.\n` +
        '   필요하면 GUI 에서 STOP 후 다시 실행하라.',
    )
    // ⛔ `process.exit()` 를 쓰지 마라 — **Windows 는 TTY stderr 가 비동기**라 위 3줄이 잘린 채
    //    종료될 수 있다(2026-09-09 리뷰 권고). 이 CLI 가 막힐 때 사람이 받는 유일한 안내문이라,
    //    종료 코드만 세우고 자연 종료시켜 출력을 비운다.
    process.exitCode = 1
  } else {
    const { wrote, kept, filled, removed } = ensureLocalSeed((m) => console.log(`  ✓ ${m}`))
    if (kept > 0 && wrote < 2 && filled.length === 0 && removed.length === 0) {
      console.log(`  (건너뜀 ${kept}건 — 이미 존재하는 파일은 보존)`)
    }
    console.log(
      `\n완료: 새로 만든 파일 ${wrote}건 · 기존 파일 보존 ${kept}건 · 채운 누락 키 ${filled.length}건` +
        ` · 제거한 무효 전략 참조 ${removed.length}건`,
    )
  }
}
