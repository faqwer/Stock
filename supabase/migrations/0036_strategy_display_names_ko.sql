-- ===========================================================================
-- 0036 — 일간 전략 표시명 한글화 (`strategies.display_name`) · 후보 DR (R8)
--        docs/WORK-2026-11-10-strategy-prune-rename-spec.md
--
-- **왜 필요한가.** 로컬 SSOT 의 8개 전략 이름이 새 이름으로 바뀐다(시딩 상수 `DISPLAY_NAME_RENAMES` +
--   `ensureLocalSeed` 규칙 14). 미러는 `ensureSchema` 가 `configPushGate`(AU R2-7)보다 **먼저** 돈다.
--   이 마이그레이션이 없으면 **새 설치**는 로컬=새 이름 · DB=0018 옛 이름 · 기준 없음 → `decide3` =
--   `conflict` → 그 설치의 strategies push 가 막힌다(0028 과 같은 이유). 있으면 같은 부팅 안에서 L=R(`agree`)이다.
--
-- **조건부다.** 키와 옛 문자열이 둘 다 일치하는 행만 바꾼다 — 누가 손으로 바꾼 DB 값은 무접촉이고 재실행해도
--   no-op 이다. `display_name` 외 컬럼은 건드리지 않는다. 키는 하나도 바뀌지 않는다(FK·이력 불변).
--   `downtrend-rs-breakout`·`leader-52w-weekly` 는 마이그레이션 시딩이 없고 미러가 올린 행이라 없으면 0행이다.
--
-- **0018 1절의 옛 이름은 고치지 않는다**(0028 선례). `on conflict do nothing` 이라 새 설치에서도 이 파일이 뒤이어 바꾼다.
--
-- **적용.** 데몬 기동 시 미러의 `ensureSchema` 가 자동 적용한다(exec_sql). 스키마 변경 없음 ·
--   웹 최소 스키마 버전은 올리지 않는다(6 유지).
-- ===========================================================================

update public.strategies set display_name = '밴드 하단 반등' where strategy_key = 'bollinger-lower-reversion' and display_name = '볼린저 하단 이탈 후 복귀';
update public.strategies set display_name = '거래량 매집 포착' where strategy_key = 'chaikin-ad-line' and display_name = '차이킨 A/D Line 매집';
update public.strategies set display_name = '상승 모멘텀 교차' where strategy_key = 'macd-cross' and display_name = 'MACD 시그널 교차 · 0선 위';
update public.strategies set display_name = '20일 신고가 돌파' where strategy_key = 'turtle-20d-breakout' and display_name = '터틀 20일 신고가 돌파';
update public.strategies set display_name = '변동성 돌파' where strategy_key = 'volatility-breakout-lw' and display_name = '변동성 돌파 (래리 윌리엄스 · k=0.5)';
update public.strategies set display_name = '밴드 수축 후 돌파' where strategy_key = 'bollinger-squeeze-breakout' and display_name = '볼린저 스퀴즈 돌파';
update public.strategies set display_name = '하락장 강세주 돌파' where strategy_key = 'downtrend-rs-breakout' and display_name = '하락장 상대강도 돌파 (하락장 전용 · k=0.5)';
update public.strategies set display_name = '주도주 주간 교체' where strategy_key = 'leader-52w-weekly' and display_name = '주도주 52주 고가 근접 (주간 교체 · L1)';

insert into public.schema_version (version) values (36) on conflict do nothing;

-- 스키마 변경은 없지만 전 마이그레이션 규약(test-supabase-mirror '각 마이그레이션은 PostgREST 캐시를 갱신한다')을 따른다.
notify pgrst, 'reload schema';
