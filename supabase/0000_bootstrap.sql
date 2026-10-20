-- ===========================================================================
-- 부트스트랩 — Supabase 대시보드 → SQL Editor 에 붙여넣고 **1회** 실행한다.
--
--   docs/SystemDesign.md §8.1 · docs/WORK-2026-08-10-supabase-mirror.md §1.2
--
-- 왜 손으로 한 번 해야 하나:
--   데몬은 service_role 키로 PostgREST(REST API)에만 접근한다. PostgREST는 DDL을
--   실행하지 않으므로, DDL을 실행할 통로(exec_sql)를 먼저 만들어 줘야 한다.
--   그 첫 함수를 만들 API가 없다 — 그래서 이 한 번만 사람이 붙여넣는다.
--   **이후의 모든 스키마 변경은 데몬이 자동 적용한다.**
--
-- 여러 번 실행해도 안전하다(멱등).
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. 스키마 버전 대장
-- ---------------------------------------------------------------------------

create table if not exists public.schema_version (
  version    int primary key,
  applied_at timestamptz not null default now()
);

alter table public.schema_version enable row level security;

-- 웹(§8.2 버전 스큐 배너)이 읽어야 한다. anon 은 어떤 정책도 받지 않으므로 거부된다.
drop policy if exists schema_version_read on public.schema_version;
create policy schema_version_read on public.schema_version
  for select to authenticated using (true);

-- 데몬이 마이그레이션 루프 **전에** 이 표를 읽는다(service_role). 2026-10-30 부터 Supabase 가 새 테이블에
-- Data API 권한을 자동 부여하지 않으므로 여기서 명시한다(후보 CP · 접근 판정은 위 RLS 그대로).
grant select, insert, update, delete on public.schema_version to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. 데몬 전용 DDL 통로
-- ---------------------------------------------------------------------------
--
-- security definer 이므로 함수 소유자(postgres) 권한으로 실행된다.
-- **권한 상승이 아니다** — 호출을 허용받는 service_role 은 이미 RLS 를 우회하는
-- DB 전권 키다. 다만 아래 REVOKE 가 빠지면 이야기가 완전히 달라진다.

create or replace function public.exec_sql(sql text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  execute sql;
end;
$$;

-- ★★ 이 네 줄이 이 파일에서 가장 중요하다 ★★
--
-- Postgres 는 함수를 만들 때 EXECUTE 를 **PUBLIC 에 기본 부여**한다. 그대로 두면
-- 브라우저에 노출되는 anon 키를 아는 사람이 rpc/exec_sql 로 임의 SQL 을 돌릴 수 있다
-- — RLS 를 아무리 잘 걸어도 DB 전체가 열린다.
revoke all on function public.exec_sql(text) from public;
revoke all on function public.exec_sql(text) from anon;
revoke all on function public.exec_sql(text) from authenticated;
grant execute on function public.exec_sql(text) to service_role;

-- PostgREST 는 스키마를 캐시한다. DDL 뒤에 이걸 보내지 않으면 새 테이블·함수가
-- 잠시 404 로 보인다.
notify pgrst, 'reload schema';
