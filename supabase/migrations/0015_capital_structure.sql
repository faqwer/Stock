-- ===========================================================================
-- 0015 — 자금 구조 (코어/새틀라이트 분리)
--        docs/WORK-2026-08-26-strategy-engine-02-capital-structure.md §4.1
--
-- **이 마이그레이션이 만드는 것은 3개 필드뿐이다.**
--   settings.core_pct · settings.satellite_pct · positions.capital_bucket
--   `<regime>_max_positions` · `<regime>_exposure_pct` 6개 컬럼은 스펙 ④ 의 몫이다(§3.3·§3.4).
--
-- **기본값 0 은 안전장치다** (§6.1 · §9-A). 마이그레이션이 자동으로 자금 배분을 바꾸지 않는다 —
--   `core_pct + satellite_pct = 0` 은 "미설정" 이고, 계획 편성은 전 자금을 새틀라이트로 돌린다
--   (현행 동작 그대로). 사용자가 값을 채우는 순간부터 두 몫이 나뉜다.
--
-- **positions.capital_bucket 은 진입 당시 확정되고 이후 불변이다** (§4.4 · 불변식 3).
--   옛 포지션(② 이전 진입)은 null 로 남고 **새틀라이트로 취급**한다(§6.2) — 자동 재분류
--   스크립트를 만들지 않는다. ② 는 코어를 골라 낼 근거(팩터 스코어)를 갖지 않는다.
--
-- **`replica identity full` 을 걸지 않는다** (§4.2 · CLAUDE.md 확정 결정). positions 의 DELETE 가
--   RLS 를 우회하는 함정을 다시 열지 않는다. `postgres_changes` 3종도 늘리지 않는다.
--
-- **멱등성.** `add column if not exists` + 조건부 `add constraint` (0006 §4-(b) 패턴).
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. settings — 코어/새틀라이트 몫 (단일 행 유지)
-- ---------------------------------------------------------------------------
alter table public.settings
  add column if not exists core_pct      int not null default 0,
  add column if not exists satellite_pct int not null default 0;

-- 범위·합계 CHECK 는 컬럼 추가와 분리한다 — `add column if not exists` 는 컬럼이 이미 있으면
-- 절 전체(인라인 CHECK 포함)가 무시되기 때문이다(0006 §4 와 같은 함정).
do $$
begin
  if not exists (
    select 1 from information_schema.table_constraints
    where table_schema = 'public' and table_name = 'settings'
      and constraint_name = 'settings_core_pct_range'
  ) then
    alter table public.settings
      add constraint settings_core_pct_range check (core_pct between 0 and 100);
  end if;

  if not exists (
    select 1 from information_schema.table_constraints
    where table_schema = 'public' and table_name = 'settings'
      and constraint_name = 'settings_satellite_pct_range'
  ) then
    alter table public.settings
      add constraint settings_satellite_pct_range check (satellite_pct between 0 and 100);
  end if;

  -- 합계 100 초과 금지. **등호가 아닌 이유는 현금 여유(unallocated) 자리를 남기기 위해서다**
  -- (§2.2) — 강제로 100 을 채우면 코어 부족분이 새틀라이트로 쏠려 D-2 를 위반한다.
  if not exists (
    select 1 from information_schema.table_constraints
    where table_schema = 'public' and table_name = 'settings'
      and constraint_name = 'settings_pct_sum'
  ) then
    alter table public.settings
      add constraint settings_pct_sum check (core_pct + satellite_pct <= 100);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. positions — 자금 몫 태그 (③ 소비용)
--
-- ② 가 만들지만 'core' 를 채우는 것은 ③ 이다. ② 마감 시점에는 계획의 모든 후보가
-- 'satellite' (D-9) 이므로 신규 포지션도 전부 'satellite' 로 들어온다.
-- ---------------------------------------------------------------------------
alter table public.positions
  add column if not exists capital_bucket text;

do $$
begin
  if not exists (
    select 1 from information_schema.table_constraints
    where table_schema = 'public' and table_name = 'positions'
      and constraint_name = 'positions_capital_bucket_check'
  ) then
    -- null 허용: 옛 포지션은 태그가 없다(§4.4 · §6.2 에서 새틀라이트로 취급).
    alter table public.positions
      add constraint positions_capital_bucket_check
      check (capital_bucket is null or capital_bucket in ('core','satellite'));
  end if;
end $$;

-- ---------------------------------------------------------------------------

insert into public.schema_version (version) values (15) on conflict do nothing;

notify pgrst, 'reload schema';
