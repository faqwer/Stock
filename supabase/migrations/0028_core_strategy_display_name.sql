-- ===========================================================================
-- 0028 — 월간 보유 전략 표시명 교체 (`strategies.display_name`) · 후보 CC (R3)
--        docs/WORK-2026-10-12-cc-core-strategy-display.md
--
-- **왜 필요한가.** 로컬 SSOT 의 `core-monthly-factor` 이름이 새 이름으로 바뀐다(시딩 상수 +
--   `ensureLocalSeed` 규칙 13). 미러는 `ensureSchema` 가 `configPushGate`(AU R2-7)보다 **먼저**
--   돈다(`engine/mirror/index.mjs::activate`). 이 마이그레이션이 없으면 **새 설치**는
--   로컬=새 이름 · DB=0017 옛 이름 · 기준 없음 → `decide3` = `conflict` → 그 설치의 settings·
--   strategies push 가 `--adopt` 전까지 막힌다. 있으면 같은 부팅 안에서 L=R(`agree`)이다.
--
-- **조건부다.** 옛 문자열과 정확히 일치하는 행만 바꾼다 — 누가 손으로 바꾼 DB 값은 무접촉이고
--   재실행해도 no-op 이다. `display_name` 외 컬럼은 건드리지 않는다(0017 의 자리표시값 0.01 유지).
--
-- **0017 SQL 의 옛 이름은 고치지 않는다.** 적용된 마이그레이션이고 `on conflict do nothing` 이라
--   새 설치에서도 이 파일이 뒤이어 바꾼다.
--
-- **적용.** 데몬 기동 시 미러의 `ensureSchema` 가 자동 적용한다(exec_sql). 웹 최소 스키마 버전은
--   올리지 않는다(6 유지).
-- ===========================================================================

update public.strategies
   set display_name = '월간 보유 (월간 팩터)'
 where strategy_key = 'core-monthly-factor'
   and display_name = '월간 팩터 코어 (③ 소유 · GUI 편집 대상 아님)';

insert into public.schema_version (version) values (28) on conflict do nothing;

-- 스키마 변경은 없지만 전 마이그레이션 규약(test-supabase-mirror '각 마이그레이션은 PostgREST 캐시를 갱신한다')을 따른다.
notify pgrst, 'reload schema';
