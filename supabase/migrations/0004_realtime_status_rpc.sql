-- ===========================================================================
-- 0004 — Realtime publication 상태 조회 RPC (service_role 전용, 읽기 전용)
--        docs/WORK-2026-08-11-mobile-web-viewer.md §10 · S1 재리뷰 차단 1·2
--
-- **왜 필요한가.**
--   `pg_publication_tables` 는 pg_catalog 뷰라 PostgREST 로 직접 못 읽는다. 그래서
--   selftest 는 "스키마 v2 가 적용됐으니 3종이 등록됐을 것"이라고 **추정**했고, 그 추정이
--   틀린 상태 — 초판 0002 가 등록한 positions·watchlist 가 남아 있는데 0003 이 실패한
--   경우 — 에서 "3종 등록"이라고 단언했다(성공 위장). 추정을 조회로 바꾼다.
--
--   1회성 마이그레이션은 재발도 못 잡는다. 사용자가 대시보드의 테이블별 Realtime 토글로
--   positions 를 다시 켜면 0003 은 이미 기록된 버전이라 다시 돌지 않는다. 조회가 있어야
--   그 상태를 볼 수 있다.
--
-- **왜 security definer 가 아닌가.**
--   필요 없다. `pg_publication_tables`·`pg_class` 는 일반 롤도 읽을 수 있는 카탈로그다 —
--   호출자 권한(security invoker, 기본값)으로 충분하고, definer 를 쓰면 권한 상승 경로를
--   새로 만드는 셈이 된다. 그래도 `search_path` 는 고정한다(스키마 탈취 방어의 표준 조치).
--
-- **접근 통제.**
--   함수는 생성 시 PUBLIC 에 EXECUTE 가 붙는다. 회수하지 않으면 anon 키로 스키마 구조를
--   훑을 수 있다 — 이 프로젝트의 1급 원칙("anon 으로는 아무것도 못 읽는다")이 깨진다.
--   0000_bootstrap.sql 의 exec_sql 과 같은 형태로 회수하고 service_role 에만 준다.
--   **부수효과 없음** — stable, select 만 한다.
-- ===========================================================================

create or replace function public.realtime_publication_status()
returns table (table_name text, replica_identity text)
language sql
stable
security invoker
set search_path = pg_catalog, public
as $$
  select
    pt.tablename::text,
    -- 남은 3종이 안전한 이유의 절반은 "DELETE 페이로드에 PK 밖에 안 실린다"는 점이다.
    -- 누가 `replica identity full` 을 걸면(대시보드에서 old_record 수신을 켜면 걸린다)
    -- RLS 를 안 타는 DELETE 이벤트에 종목·가격이 통째로 실려 나간다. 함께 읽는다.
    case c.relreplident
      when 'd' then 'default'
      when 'n' then 'nothing'
      when 'f' then 'full'
      when 'i' then 'index'
      else c.relreplident::text
    end
  from pg_catalog.pg_publication_tables pt
  join pg_catalog.pg_namespace n on n.nspname = pt.schemaname
  join pg_catalog.pg_class c on c.relname = pt.tablename and c.relnamespace = n.oid
  where pt.pubname = 'supabase_realtime'
    and pt.schemaname = 'public'
  order by 1
$$;

revoke all on function public.realtime_publication_status() from public;
revoke all on function public.realtime_publication_status() from anon;
revoke all on function public.realtime_publication_status() from authenticated;
grant execute on function public.realtime_publication_status() to service_role;

insert into public.schema_version (version) values (4) on conflict do nothing;

notify pgrst, 'reload schema';
