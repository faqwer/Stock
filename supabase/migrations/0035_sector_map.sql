-- ===========================================================================
-- 0035 — 섹터 지도 웹 전파 (후보 DI-2)
--        docs/WORK-2026-11-01-di-web-sector-tab.md §5 G
--
-- **무엇인가.** `state/sector-map.json`(GUI 섹터 탭의 원천 · 하루 3장) 문서 1장을 통째로 싣는 단일 행 테이블.
--   데몬이 파일 키(asOfDate|generatedAt|phase)가 바뀔 때만 upsert 한다(U2 · 변경 시 재발행).
--   웹은 섹터 탭을 볼 때만 60초 폴링으로 읽는다(⛔ Realtime 구독 없음).
--
-- **표시 전용이다.** 매매 판정 축은 이 테이블을 0줄 읽는다(DH 불변식 1 · DI §7).
--
-- ⛔ `alter publication supabase_realtime add table` · `replica identity full` 금지 — 폴링만.
-- ⛔ default · 트리거 · FK 금지 — 미러가 PostgREST upsert(INSERT ... ON CONFLICT)로 쓴다(Z-8 함정이 생기지 않는 이유).
-- ⛔ 쓰기 정책 0 — 서비스 롤(데몬 미러)만 쓴다. 웹은 select 만.
--
-- **`VITE_APP_MIN_SCHEMA_VERSION` 은 올리지 않는다**(6 유지). 없으면 섹터 탭에 "아직 없습니다" 1줄뿐이다.
-- **적용.** 데몬 기동 시 미러의 `ensureSchema` 가 자동 적용한다(exec_sql).
-- **멱등.** `create table if not exists` · `drop policy if exists` → `create policy` · `on conflict do nothing`.
-- ===========================================================================

create table if not exists public.sector_map (
  id         smallint primary key check (id = 1),
  doc        jsonb not null,
  updated_at timestamptz not null
);

alter table public.sector_map enable row level security;

drop policy if exists sector_map_read on public.sector_map;
create policy sector_map_read on public.sector_map
  for select to authenticated using (true);

-- 0033 규약(G-CP1) — 새 테이블은 같은 파일에서 명시 GRANT. RLS 가 실제 접근을 가른다.
grant select, insert, update, delete on public.sector_map to anon, authenticated, service_role;

comment on table public.sector_map is
  '섹터 지도 최신 1장(state/sector-map.json 통째 · id=1 고정). 데몬이 변경 시에만 upsert · 웹은 폴링 읽기만(후보 DI).';

insert into public.schema_version (version) values (35) on conflict do nothing;

notify pgrst, 'reload schema';
