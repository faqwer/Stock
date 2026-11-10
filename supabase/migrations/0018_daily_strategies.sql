-- ===========================================================================
-- 0018 — ⑤ 일간 전략 8행 시딩 + 전환 + 옛 3행 삭제 (스펙 ⑤ §9.1 · §10 · S3+S6)
--
-- **4절 구성이다 (S3 이 1·4절 · S6 이 2·3절을 채웠다).**
--   1절 `strategies` 8행 INSERT · 2절 `settings` 를 새 키로 UPDATE ·
--   3절 옛 `default-*` 3행 DELETE · 4절 `schema_version`.
--
-- ⚠️ **2절이 3절보다 앞이어야 한다 — 뒤집으면 FK 위반으로 통째로 실패한다** (§10.4).
--   `settings.<regime>_strategy_key` 는 `not null references strategies`(0006:83~85)이고
--   `<regime>_strategy_keys` 원소는 `0017:105~106` 트리거가 존재를 검증한다.
--   1절이 맨 앞인 이유도 같다 — 2절 시점에 새 8행이 이미 있어야 트리거를 통과한다.
--   `G-D42` 가 파일 안의 이 순서를 잰다.
--
-- 컬럼 변경 없음 → `0006` CHECK(take_profit_1_pct > 0 · trailing_stop_pct > 0 ·
-- no_downtrend_strategy · at_least_one_regime)를 그대로 만족한다.
-- ⛔ `strategies` 에 진입 조건 컬럼을 추가하지 않는다 (§2 비범위 3) — 진입 조건은
--    `engine/strategyRules.mjs` 코드 상수가 소유한다. 사용자가 GUI 에서 바꿀 축이 아니다.
-- ⛔ ORB(오프닝 레인지) 전략 행은 만들지 않는다 (§4.3 · 2026-09-04 사용자 판정) —
--    실체가 있으면 사용자가 GUI 에서 켤 수 있다. 키 문자열조차 남기지 않는다(G-D22·G-D46).
--
-- ⚠️ 값은 `scripts/seed-strategies.mjs::STRATEGIES` 와 **정확히 일치해야 한다** (G-D22).
--    갈라지면 로컬 SSOT(데몬이 읽는 값)와 Supabase 미러(웹이 읽는 값)가 다른 값을 갖는다.
--
-- 파생 규약 (§10.1):
--   take_profit_1_pct  = |stop_loss_pct| × 1.75~2.0   ← ⚠️ 1.5 배가 아니다
--   take_profit_2_pct  = take_profit_1_pct × 2
--   trailing_stop_pct  = |stop_loss_pct| × 0.75
--
--   ⚠️ tp1 을 `|stop| × 1.5`(= MIN_RISK_REWARD)로 낮추면 **호가 반올림만으로 후보의 44~47% 가
--      R:R 탈락한다** (4회차 차단 3 · 리뷰어 실측). 손절폭을 넓히는 방향으로 R:R 을 맞추지 마라 —
--      위험이 늘어난다. 익절을 올리는 쪽이 유일한 안전 방향이다. `G-D57` 이 이 표를 잠근다.
-- ===========================================================================

insert into public.strategies (
  strategy_key, display_name,
  max_positions, position_size_pct,
  stop_loss_pct, take_profit_1_pct, take_profit_2_pct,
  trailing_stop_pct, max_daily_loss_pct,
  allow_new_entry, allowed_regimes
) values
  ('turtle-20d-breakout',        '터틀 20일 신고가 돌파',
     2, 12,  -4.0, 7.0, 14.0,  3.0,   -5.0, true, array['UPTREND']),
  ('volatility-breakout-lw',     '변동성 돌파 (래리 윌리엄스 · k=0.5)',
     2, 12,  -4.0, 7.0, 14.0,  3.0,   -5.0, true, array['UPTREND']),
  ('bollinger-squeeze-breakout', '볼린저 스퀴즈 돌파',
     2, 10,  -4.0, 7.0, 14.0,  3.0,   -5.0, true, array['UPTREND', 'SIDEWAYS']),
  ('bollinger-lower-reversion',  '볼린저 하단 이탈 후 복귀',
     1,  8,  -3.0, 5.5, 11.0,  2.25,  -5.0, true, array['SIDEWAYS', 'CORRECTION']),
  ('rsi2-pullback',              'RSI(2) 눌림목',
     2,  8,  -2.5, 5.0, 10.0,  1.875, -5.0, true, array['SIDEWAYS', 'CORRECTION']),
  ('macd-cross',                 'MACD 시그널 교차 · 0선 위',
     1, 10,  -4.0, 7.0, 14.0,  3.0,   -5.0, true, array['UPTREND']),
  ('golden-cross-align',         '골든크로스 · 정배열',
     1, 10,  -4.0, 7.0, 14.0,  3.0,   -5.0, true, array['UPTREND']),
  ('chaikin-ad-line',            '차이킨 A/D Line 매집',
     1, 10,  -4.0, 7.0, 14.0,  3.0,   -5.0, true, array['UPTREND', 'SIDEWAYS'])
on conflict (strategy_key) do nothing;

-- ---------------------------------------------------------------------------
-- 2절 — settings 를 새 전략 키로 교체 (§9.1 2절 · §10.2 기본 배열)
--
-- ⚠️ **3절 DELETE 보다 반드시 먼저 온다** — 이 UPDATE 가 안 돌면 `default-*` 를 가리키는
--    참조가 남아 3절이 FK 위반으로 실패한다.
-- ⚠️ 배열은 항상 nonempty 다 — `0017:66~70` CHECK 를 만족한다.
-- ⚠️ 값은 `scripts/seed-strategies.mjs` 의 `SETTINGS_BASE`·`multiShapeDefaults` 신규 설치
--    기본값과 **정확히 일치해야 한다** (`G-D43`). 갈라지면 로컬 SSOT 와 웹이 다른 매핑을 본다.
--
-- 배열 순서 = 우선순위이고 ④ 실효 부등식(Σ 앞 n-1 정원 < 국면 상한)을 만족한다:
--   UPTREND    1+1+2 = 4 < 5   ·  SIDEWAYS·CORRECTION 원소 1개(부등식 무의미)
--
-- `DR`(2026-11-10)이 2절 값을 바꿨다. 이미 적용된 DB 에는 버전 18 이 기록돼 있어 다시 돌지 않으므로
-- **새 설치에만** 닿는다. 기존 설치의 사용자 매핑을 바꾸지 않는 유일한 경로다(조건부 새 마이그레이션은
-- `AU` 동기화의 pull 로 로컬 매핑을 덮는다). 1절의 옛 이름은 `0036` 이 바꾼다.
-- 단수 3키는 각 배열의 첫 원소다(폐기 유예 필드 · 데몬은 배열만 읽는다 · ④ §3.4).
--
-- 신규 설치도 이 경로를 탄다 — `0006:119~123` 이 `default-*` 를 가리키는 settings 행을 먼저
-- 심고, 여기서 새 키로 덮인다. 행이 없으면 0행 UPDATE 로 no-op 이다.
-- ---------------------------------------------------------------------------
update public.settings set
  uptrend_strategy_key     = 'chaikin-ad-line',
  sideways_strategy_key    = 'bollinger-lower-reversion',
  correction_strategy_key  = 'bollinger-lower-reversion',
  uptrend_strategy_keys    = array['chaikin-ad-line', 'macd-cross', 'turtle-20d-breakout', 'volatility-breakout-lw'],
  sideways_strategy_keys   = array['bollinger-lower-reversion'],
  correction_strategy_keys = array['bollinger-lower-reversion'],
  updated_at               = now()
where id = 1;

-- ---------------------------------------------------------------------------
-- 3절 — 옛 기본 전략 3행 삭제 (§9.1 3절 · §10 · 2026-09-04 사용자 결정)
--
-- 끄는 것(`active=false`)이 아니라 **지운다.** 실체가 남아 있으면 사용자가 GUI 에서 다시 켤 수
-- 있고, 그 전략들은 진입 조건이 없어(⑤ 이전 축) `matchesCandidate` fail-open 으로 아무 종목이나
-- 통과시킨다.
-- ⛔ `core-monthly-factor` 는 지우지 않는다 — ③ 소유 상수이고, 없으면 `apply-plan` §8.2 FK 가
--    코어 후보를 거부해 그 달 코어 편성이 전부 exit 1 이다(`Z-2`).
-- ⚠️ `positions.strategy_key` FK 가 남아 있으면 여기서 실패한다(S6 착수 시 참조 0건 실측).
--    그때는 이 마이그레이션 전체가 롤백되고 `schema_version` 도 안 남아 다음 기동에 재시도된다.
-- ---------------------------------------------------------------------------
delete from public.strategies
where strategy_key in ('default-uptrend', 'default-sideways', 'default-correction');

-- schema_version 기록 (§9.1 4절 · 0016·0017 선례). **미기록이면 미러가 매 기동 재적용한다.**
-- `VITE_APP_MIN_SCHEMA_VERSION` 은 `6` 그대로다 — 올리면 배포 안 한 사용자에게 헛배너가 뜨고
-- STOP 버튼이 잠긴다(CLAUDE.md 확정).
insert into public.schema_version (version) values (18) on conflict do nothing;

-- PostgREST 스키마 캐시 갱신 (마이그레이션 공통 규약 · test-supabase-mirror [7] 이 잠근다).
notify pgrst, 'reload schema';
