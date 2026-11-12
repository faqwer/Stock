-- ===========================================================================
-- 0037 — 백테스트 결과 누적 (후보 DU R9)
--        docs/WORK-2026-11-12-du-gui-backtest-tab-spec.md §3 R8·R9
--
-- **무엇인가.** GUI 백테스트 탭의 실행 1건 = 1행. `summary` 는 러너 화이트리스트 요약(집계 수치만) 그대로이고,
--   스칼라 컬럼은 목록 표·정렬용이다(목록 GET 이 summary 를 끌어오지 않게).
--
-- **작성자는 GUI main 하나다**(서비스 롤 · gui/main/backtestStore.ts). 데몬·미러·engine/·웹은 읽지도 쓰지도 않는다.
--   매매 판정 축과 무관하다(분석 도구).
--
-- ⛔ 티커·종목명·거래 목록을 싣지 마라(KRX 약관 §11② — 집계만).
-- ⛔ default · 트리거 · FK · CHECK 금지 — GUI 가 PostgREST `INSERT ... ON CONFLICT` 로 쓴다(Z-8 함정이 생기지 않는 이유).
--    이 SQL 이 실패하면 ensureSchema 가 뒤 번호까지 멈추므로 DDL 을 최소로 둔다.
-- ⛔ `alter publication supabase_realtime add table` · `replica identity full` 금지.
-- ⛔ 정책 0개 — 웹은 읽지 않는다. anon·authenticated 는 0행 · 서비스 롤만 읽고 쓴다.
--
-- **`VITE_APP_MIN_SCHEMA_VERSION` 은 올리지 않는다**(6 유지 · 웹 무관).
-- **적용.** 데몬 기동 시 미러의 `ensureSchema` 가 자동 적용한다(exec_sql). 그 전 GUI 쓰기는 `NO_TABLE` → 로컬만.
-- **멱등.** `create table if not exists` · `on conflict do nothing`.
-- ===========================================================================

create table if not exists public.backtest_runs (
  run_id          text primary key,
  created_at      timestamptz not null,
  host_id         text,
  code_hash       text not null,
  period_from     date not null,
  period_to       date not null,
  start_equity    bigint not null,
  settings_sha256 text not null,
  virtual         boolean not null,
  mapping         jsonb not null,
  drift_warning   boolean not null,
  cons_total      double precision,
  cons_mdd        double precision,
  cons_exposure   double precision,
  cons_trades     integer,
  opt_total       double precision,
  opt_mdd         double precision,
  opt_exposure    double precision,
  trip_days       integer,
  summary         jsonb not null
);

alter table public.backtest_runs enable row level security;

-- 0033 규약(G-CP1) — 새 테이블은 같은 파일에서 명시 GRANT. RLS(정책 0)가 실제 접근을 가른다.
grant select, insert, update, delete on public.backtest_runs to anon, authenticated, service_role;

comment on table public.backtest_runs is
  '백테스트 결과 요약(집계만 · 1실행 = 1행). GUI 단독 작성 · 웹·데몬 읽기·쓰기 0 (후보 DU).';

insert into public.schema_version (version) values (37) on conflict do nothing;

notify pgrst, 'reload schema';
