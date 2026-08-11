-- ===========================================================================
-- 0003 — Realtime publication 에서 `positions`·`watchlist` 제거
--        (docs/WORK-2026-08-11-mobile-web-viewer.md §10 · S1 리뷰 차단 2)
--
-- **왜 0002 수정만으로 끝내지 않았나.**
--   engine/mirror/schema.mjs 는 `version > 현재값` 인 파일만 적용한다. 초판 0002 를
--   이미 적용한 프로젝트는 v2 이므로 0002 를 다시 읽지 않는다 — 파일만 고치면 그 프로젝트의
--   publication 에는 두 테이블이 영원히 남는다. 마이그레이션은 앞으로만 간다.
--   그래서 0002 는 신규 설치가 애초에 등록하지 않도록 고치고(등록되는 순간이 없다),
--   이미 등록된 프로젝트는 이 0003 이 되돌린다. 두 경로가 같은 상태로 수렴한다.
--
-- **무엇을 막는가.**
--   Supabase Realtime(`postgres_changes`)은 DELETE 이벤트에 RLS 를 적용하지 않는다.
--   데몬은 청산·후보 탈락 시 `positions`·`watchlist` 의 행을 실제로 지운다
--   (engine/mirror/index.mjs 의 remove()). 두 테이블이 publication 에 있으면 anon 키만
--   가진 제3자가 로그인 없이 "언제 어느 종목이 빠졌는가"를 실시간으로 받는다.
--   fail-closed 로 뺀다. 웹은 60초 백업 폴링으로 같은 정보를 얻는다(§3.4) — 즉시성만 잃는다.
--
--   소프트 삭제(deleted_at UPDATE)로 바꾸면 실시간성을 되찾을 수 있으나, 매매 인접 코드와
--   스키마를 함께 건드려야 한다. 이번 범위가 아니다.
-- ===========================================================================

do $$
declare
  t text;
begin
  foreach t in array array['positions', 'watchlist']
  loop
    -- `drop table` 은 등록돼 있지 않으면 던진다. 신규 설치(0002 가 애초에 안 넣음)와
    -- 기존 설치(초판 0002 가 넣음)를 같은 코드로 통과시키려면 조건부여야 한다.
    -- publication 자체가 없는 경우도 이 조회가 0행을 내므로 함께 접힌다.
    if exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = t
    ) then
      execute format('alter publication supabase_realtime drop table public.%I', t);
    end if;
  end loop;
end $$;

insert into public.schema_version (version) values (3) on conflict do nothing;

notify pgrst, 'reload schema';
