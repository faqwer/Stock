-- ===========================================================================
-- 0018 — ⑤ 일간 전략 8행 시딩 (스펙 ⑤ §9.1 1절 · §10.1 표 · S3)
--
-- **이 마이그레이션은 1절(INSERT)과 4절(schema_version)만 담는다.**
--   · 2절 `settings` 배열 UPDATE · 3절 `default-*` 3행 DELETE 는 **S6 이 소유한다**
--     (§10 · 순서 제약: 새 전략 → settings 교체 → 삭제. FK 가 그 순서를 강제한다).
--   · 그래서 이 파일을 적용해도 **매매 동작은 0줄 바뀌지 않는다** — `settings` 가 여전히
--     `default-*` 를 가리키므로 새 8행은 실체로만 존재한다.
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

-- schema_version 기록 (§9.1 4절 · 0016·0017 선례). **미기록이면 미러가 매 기동 재적용한다.**
-- `VITE_APP_MIN_SCHEMA_VERSION` 은 `6` 그대로다 — 올리면 배포 안 한 사용자에게 헛배너가 뜨고
-- STOP 버튼이 잠긴다(CLAUDE.md 확정).
insert into public.schema_version (version) values (18) on conflict do nothing;

-- PostgREST 스키마 캐시 갱신 (마이그레이션 공통 규약 · test-supabase-mirror [7] 이 잠근다).
notify pgrst, 'reload schema';
