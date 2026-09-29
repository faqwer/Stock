-- 0023 — 코어 팩터 스냅샷 + 소비 표식 (후보 AU-5 · docs/WORK-2026-09-25-au-bidirectional-sync.md R5-1)
--
-- 월간 코어 편성 스냅샷(로컬 캐시의 팩터 스냅샷 파일)을 PC 간에 옮긴다. 안전을 좌우하는 것은 그 안의
-- 소비 표식 consumedOnDate 하나다 — 다른 PC 가 이 달 코어가 이미 편성된 줄 모르면 같은 달 코어를
-- 다시 편성한다(코어 = 자산의 최대 40% · 이중 매수).
--   month_key — 스냅샷의 monthKey(YYYY-MM). 월당 1행.
--   doc       — 스냅샷 파일 원문 객체 그대로(무손실).
--
-- 쓰는 주체는 동기화 스크립트(scripts/sync-state.mjs) 하나다 — 데몬 미러는 이 테이블을 모른다.
-- 웹·GUI 표시 대상이 아니다 → RLS enable · 정책 0(service_role 만 닿는다).
-- 새 테이블이라 not null 은 기존 행 검사 문제가 없다. Realtime publication 에 넣지 않는다.
-- 웹 최소 스키마 버전은 올리지 않는다(6 유지 · 웹은 이 테이블을 읽지 않는다).

create table if not exists public.factor_snapshot (
  month_key  text primary key,
  doc        jsonb not null,
  updated_at timestamptz
);

alter table public.factor_snapshot enable row level security;

comment on table public.factor_snapshot is
  '코어 팩터 스냅샷 + 소비 표식(월당 1행). 장전·장후 상태 동기화 전용 · service_role 만(후보 AU-5).';

insert into public.schema_version (version) values (23) on conflict do nothing;

notify pgrst, 'reload schema';
