-- 0016 — 월간 트랙 (스펙 ③ §3.1)
--   docs/WORK-2026-08-30-strategy-engine-03-monthly-track.md
--
-- **컬럼 신설이 없다.** ③ 은 전부 파일 기반이다 — 마스터 파일(`cache/master/`) · 팩터 스냅샷
-- (`cache/factors/latest.json`) · 아카이브(`archive/`) · 강제 리밸런싱 요청
-- (`state/rebalance-request.json`). 미러가 push 할 새 필드가 하나도 없다.
--
--   · settings          — 그대로 (`core_pct`·`satellite_pct` 는 0015 가 채웠다)
--   · positions         — 그대로 (`capital_bucket` 은 0015 가 채웠다).
--                          `lastPriceAt`·`factorRank` 는 **로컬 상태 파일에만** 있고
--                          웹은 소비하지 않는다(③ §3.2 — 미러 대상 아님).
--   · strategies        — 그대로 (`horizon` 은 ④ 의 몫)
--
-- `postgres_changes` 3종(`daemon_heartbeat`·`orders`·`fills`)을 늘리지 않는다.
-- `replica identity full` 은 어느 테이블에도 부여하지 않는다 — 걸면 RLS 를 우회하는
-- DELETE 유출이 되살아난다(`supabase-selftest.mjs` 가 매 실행 감지).
--
-- `VITE_APP_MIN_SCHEMA_VERSION` 은 **6 그대로**다. 올리면 배포하지 않은 사용자에게 헛배너가
-- 뜨고 STOP 버튼이 잠긴다 — ③ 이 더하는 것은 전부 로컬 파일이라 웹 화면이 요구하지 않는다.

insert into public.schema_version (version) values (16) on conflict do nothing;

notify pgrst, 'reload schema';
