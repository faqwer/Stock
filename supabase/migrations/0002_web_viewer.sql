-- ===========================================================================
-- 0002 — 단계 2 모바일 웹 조회 (docs/WORK-2026-08-11-mobile-web-viewer.md §10)
--
-- 데몬이 기동 시 exec_sql RPC 로 자동 적용한다. 손으로 실행할 필요 없다.
--
-- 이 마이그레이션이 하는 일은 하나뿐이다:
--   → 웹이 Supabase Realtime 으로 구독할 테이블 5종을 `supabase_realtime`
--     publication 에 등록한다.
--
-- 인덱스·정책·컬럼은 0001 에서 이미 완비돼 있다(§10 표). 여기서는 publication 만.
--
-- **웹은 Realtime 실패 시 폴링으로 자동 폴백한다**(§3.4) — 이 마이그레이션이 실패해도
-- 화면은 돌지만 UX 가 저하되고, 사용자마다 자기 프로젝트에서 원인 추적을 해야 한다.
-- 그래서 여기서 확실히 붙여 둔다.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Supabase Realtime publication 준비
-- ---------------------------------------------------------------------------
--
-- Supabase 프로젝트는 생성 시 `supabase_realtime` publication 을 만든다. 다만
-- 이 함수 실행 순간에 반드시 존재한다고 단정할 근거는 없으므로(사용자가 손으로 지운
-- 사고 이력이 있을 수 있다), **없으면 만든다.** `create publication ... for tables`
-- 대신 빈 publication 을 만들고 뒤에서 테이블별로 조건부 추가하는 편이,
-- 이미 있을 때·비어 있을 때·일부 테이블만 등록돼 있을 때가 모두 한 형태로 처리된다.

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 테이블 5종 등록 (§3.4 · §10 결론)
-- ---------------------------------------------------------------------------
--
-- 각 테이블을 별도 블록으로 감싼다. `alter publication ... add table X` 가 X 가
-- 이미 등록돼 있으면 SQLSTATE 42710 (duplicate_object) 로 던지기 때문에, 다섯
-- 테이블을 한 번에 나열하면 하나라도 겹치는 순간 나머지가 안 붙는다.
--
-- `pg_publication_tables` 조회로 존재 여부를 먼저 본다 — exception 삼키기보다
-- 명시적이고, 이 파일이 어떤 상태에서든 예측 가능하게 끝난다.

do $$
declare
  t text;
  missing text[];
begin
  foreach t in array array['daemon_heartbeat', 'positions', 'watchlist', 'orders', 'fills']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;

  -- 등록 직후 자기 검증. exec_sql 은 결과를 반환하지 않으므로(returns void), selftest 가
  -- 원격에서 이 상태를 조회하려면 pg_catalog 노출 여부에 의존해야 한다. 그 대신 여기서
  -- 확인하고 실패 시 트랜잭션째로 롤백한다 — 스키마 v2 적용 성공 자체가 등록 완료의 증거가 된다.
  select array_agg(t2) into missing
  from unnest(array['daemon_heartbeat', 'positions', 'watchlist', 'orders', 'fills']) as t2
  where not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = t2
  );
  if array_length(missing, 1) > 0 then
    raise exception 'supabase_realtime publication 등록 실패: %', array_to_string(missing, ', ');
  end if;
end $$;

-- ---------------------------------------------------------------------------

insert into public.schema_version (version) values (2) on conflict do nothing;

notify pgrst, 'reload schema';
