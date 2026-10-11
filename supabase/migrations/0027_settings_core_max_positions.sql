-- ===========================================================================
-- 0027 — 월간 보유 상한 (`settings.core_max_positions`) · 후보 BY (BY-A R2)
--        docs/WORK-2026-10-11-by-core-dial.md §3-R2
--
-- **왜 필요한가.** 로컬 SSOT 에 `core_max_positions` 가 시딩된다(BY R1-4). 미러 투영이 이 키를
--   싣지 못하면 `AU` 동기화(`engine/sync/decide.mjs::roundTripLoss`)가 settings 묶음을 매번
--   `unsyncable` 로 보고 R2-7 부팅 push 게이트가 settings push 를 막는다 — 웹이 옛 값에서 굳는다.
--
-- **default 10 을 주는 이유.** 정수 단일 컬럼이고 settings push 가 **PATCH**(`Z-8`)라 BEFORE INSERT
--   트리거 경로가 없다 — 0017 이 배열에 default 를 거부한 이유(FK 트리거 22004)가 성립하지 않는다.
--   기존 행은 10 으로 채워져 아래 CHECK 를 통과한다. 값 10 = `scripts/core-monthly.mjs::TOP_N`
--   (= `engine/state.mjs::CORE_MAX_POSITIONS_DEFAULT` · `G-BY10` 이 동치를 잰다).
--
-- **상한 CHECK 는 두지 않는다.** 정책 상한은 코드(`TOP_N`)가 소유하고 DB 는 매매 판정의 원천이
--   아니다. 손편집 15 같은 값도 받아야 동기화가 손실 없이 왕복한다(정책 거부는 `apply-plan` 의 몫).
--
-- **적용.** 데몬 기동 시 미러의 `ensureSchema` 가 자동 적용한다(exec_sql). 웹 최소 스키마 버전은
--   올리지 않는다(6 유지).
--
-- **멱등.** `add column if not exists` + 조건부 `add constraint` (0015 패턴) · `on conflict do nothing`.
-- ===========================================================================

alter table public.settings
  add column if not exists core_max_positions int not null default 10;

-- CHECK 는 컬럼 추가와 분리한다 — `add column if not exists` 는 컬럼이 이미 있으면 인라인 CHECK
-- 까지 통째로 무시된다(0006 §4 · 0015 와 같은 함정).
do $$
begin
  if not exists (
    select 1 from information_schema.table_constraints
    where table_schema = 'public' and table_name = 'settings'
      and constraint_name = 'settings_core_max_positions_min'
  ) then
    alter table public.settings
      add constraint settings_core_max_positions_min check (core_max_positions >= 1);
  end if;
end
$$;

insert into public.schema_version (version) values (27) on conflict do nothing;

-- 새 컬럼이 PostgREST 스키마 캐시에 보여야 PATCH 가 PGRST204 없이 나간다.
notify pgrst, 'reload schema';
