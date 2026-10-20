-- ===========================================================================
-- 0033 — 테이블 권한 명시 (Data API GRANT) · 후보 CP
--        docs/WORK-2026-10-20-cp-supabase-explicit-grants.md
--
-- **왜 필요한가.** 2026-10-30 부터 Supabase 가 `public` 에 새로 만든 테이블에 Data API 권한을
--   자동 부여하지 않는다(기존 프로젝트 포함 · 새 프로젝트·`db reset` 도 대상). 0001~0032 는 그 자동 부여에
--   기대고 GRANT 를 한 줄도 쓰지 않았다 → 그날 이후 새 프로젝트에 설치하면 미러가 `permission denied` 로 꺼진다.
--
-- **권한은 현행과 동치다.** 기존 설치가 가진 기본 권한과 같게 API 가 쓰는 DML 4종을 세 역할에 준다.
--   접근 판정의 원천은 그대로 RLS 다(전 테이블 RLS on · anon 정책 0건 — 0001 머리말).
--   ⛔ 이 파일에서 anon 을 좁히지 마라 — 새 설치와 기존 설치의 동작이 갈라진다(별도 판단).
--   ⛔ `on all tables in schema public` 금지 — 사용자가 따로 만든 테이블까지 연다(명시 목록).
--   ⛔ `alter default privileges` 금지 — Supabase 가 닫은 기본을 되살리면 다음 테이블이 판단 없이 열린다.
--
-- **앞으로 새 테이블은 그 테이블을 만드는 파일에 같은 GRANT 를 둔다**(test-gate `G-CP1` 이 잰다).
--
-- **멱등.** 기존 설치에서는 이미 가진 권한이라 no-op · 재실행 안전.
-- ===========================================================================

grant select, insert, update, delete on public.schema_version to anon, authenticated, service_role;
grant select, insert, update, delete on public.daemon_heartbeat to anon, authenticated, service_role;
grant select, insert, update, delete on public.daemon_logs to anon, authenticated, service_role;
grant select, insert, update, delete on public.positions to anon, authenticated, service_role;
grant select, insert, update, delete on public.watchlist to anon, authenticated, service_role;
grant select, insert, update, delete on public.orders to anon, authenticated, service_role;
grant select, insert, update, delete on public.fills to anon, authenticated, service_role;
grant select, insert, update, delete on public.daily_risk to anon, authenticated, service_role;
grant select, insert, update, delete on public.regime to anon, authenticated, service_role;
grant select, insert, update, delete on public.daemon_commands to anon, authenticated, service_role;
grant select, insert, update, delete on public.strategies to anon, authenticated, service_role;
grant select, insert, update, delete on public.settings to anon, authenticated, service_role;
grant select, insert, update, delete on public.candles to anon, authenticated, service_role;
grant select, insert, update, delete on public.signals to anon, authenticated, service_role;
grant select, insert, update, delete on public.market_pulse to anon, authenticated, service_role;
grant select, insert, update, delete on public.market_pulse_meta to anon, authenticated, service_role;
grant select, insert, update, delete on public.market_pulse_intraday to anon, authenticated, service_role;
grant select, insert, update, delete on public.market_pulse_intraday_meta to anon, authenticated, service_role;
grant select, insert, update, delete on public.factor_snapshot to anon, authenticated, service_role;

-- bigserial 4개의 INSERT 가 시퀀스를 쓴다. ⛔ `all sequences in schema public` 금지 — 실행자가 권한을 못 가진
-- 시퀀스(확장 등)가 하나라도 있으면 이 파일 전체가 롤백돼 스키마 버전이 영구히 멈춘다(명시 목록).
grant usage, select on sequence public.daemon_logs_id_seq, public.orders_id_seq, public.fills_id_seq, public.daemon_commands_id_seq to anon, authenticated, service_role;

insert into public.schema_version (version) values (33) on conflict do nothing;

notify pgrst, 'reload schema';
