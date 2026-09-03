-- 스펙 ④ (다전략 구조) §3.3 — settings 복수화 · 국면 상한 · FK 트리거 · core 상수 시딩.
--
-- 파일명 정정 (2026-09-02): 스펙 §3.2·§14 는 `0016_multi_strategy_settings.sql` 로 지시하지만
--   실측상 `0016_monthly_track.sql` 이 ③ 구현으로 이미 점유(그 위 최고 번호). §3.2 가 착수 시
--   재실측을 명시(라인 372)했으므로 다음 번호 0017 로 신설한다.
--
-- schema_version 은 기록한다 (15회차 P5 · 0016 선례). **기록과 `VITE_APP_MIN_SCHEMA_VERSION` 상향은
-- 다른 축이다** — 미러(`engine/mirror/schema.mjs`)가 원격 `schema_version` 을 읽어 미적용분만 고르므로,
-- 기록하지 않으면 원격이 16 에 머물러 **매 기동마다 0017 을 재적용**하고 버전 장부가 영구히 갈린다.
-- `VITE_APP_MIN_SCHEMA_VERSION` 은 **6 그대로**다 — 올리면 배포하지 않은 사용자에게 헛배너가 뜨고
-- STOP 버튼이 잠긴다. ④ 가 더하는 것은 데몬·GUI 가 읽는 값이라 웹 화면이 요구하지 않는다.

-- 1. 신규 컬럼 추가 (nullable · default 없이 시작 — 기존 행 승계 UPDATE 를 명시적으로 제어)
alter table public.settings
  add column if not exists uptrend_strategy_keys     text[],
  add column if not exists sideways_strategy_keys    text[],
  add column if not exists correction_strategy_keys  text[],
  add column if not exists uptrend_max_positions     int,
  add column if not exists sideways_max_positions    int,
  add column if not exists correction_max_positions  int,
  add column if not exists uptrend_exposure_pct      int,     -- 7회차 Z3: numeric → int
  add column if not exists sideways_exposure_pct     int,
  add column if not exists correction_exposure_pct   int;

-- 2. 기존 단일 값을 배열로 승계 (id=1 단일 행 · 무손실 · coalesce 로 재실행 안전)
update public.settings
set
  uptrend_strategy_keys    = coalesce(uptrend_strategy_keys,    array[uptrend_strategy_key]),
  sideways_strategy_keys   = coalesce(sideways_strategy_keys,   array[sideways_strategy_key]),
  correction_strategy_keys = coalesce(correction_strategy_keys, array[correction_strategy_key]),
  uptrend_max_positions    = coalesce(uptrend_max_positions,    5),
  sideways_max_positions   = coalesce(sideways_max_positions,   3),
  correction_max_positions = coalesce(correction_max_positions, 2),
  uptrend_exposure_pct     = coalesce(uptrend_exposure_pct,     100),
  sideways_exposure_pct    = coalesce(sideways_exposure_pct,    100),
  correction_exposure_pct  = coalesce(correction_exposure_pct,  100)
where id = 1;

-- 3. NOT NULL · default 부여 (5회차 R-5).
--    default 는 신규 INSERT 경로에서 필요 (기존 행은 절차 2 UPDATE 로 이미 채워짐).
--    ⚠️ `strategy_keys` 배열에는 default 를 주지 않는다 — 사용자가 명시적으로 편집해야 하는 필드.
--       배열 default 를 두면 정책 변경이 조용히 감춰진다.
alter table public.settings
  alter column uptrend_strategy_keys    set not null,
  alter column sideways_strategy_keys   set not null,
  alter column correction_strategy_keys set not null,
  alter column uptrend_max_positions    set not null,
  alter column uptrend_max_positions    set default 5,
  alter column sideways_max_positions   set not null,
  alter column sideways_max_positions   set default 3,
  alter column correction_max_positions set not null,
  alter column correction_max_positions set default 2,
  alter column uptrend_exposure_pct     set not null,
  alter column uptrend_exposure_pct     set default 100,
  alter column sideways_exposure_pct    set not null,
  alter column sideways_exposure_pct    set default 100,
  alter column correction_exposure_pct  set not null,
  alter column correction_exposure_pct  set default 100;

-- 4. CHECK: 배열 원소는 최소 1개 · max_positions 는 0 이상 · exposure_pct 는 0~100
--
-- ⚠️ 5회차 X6 (B-14): `array_length('{}', 1)` 는 **NULL** 을 반환하고 CHECK 는 NULL 을 FALSE 로
--    보지 않아 통과시킨다. 4회차까지의 `>= 1` 만으로는 빈 배열이 통과했다. `coalesce(..., 0)`
--    로 NULL 을 0 으로 정규화해 진짜 잠근다. 3벌 전부 동일.
alter table public.settings
  add constraint uptrend_strategy_keys_nonempty
    check (coalesce(array_length(uptrend_strategy_keys, 1), 0) >= 1),
  add constraint sideways_strategy_keys_nonempty
    check (coalesce(array_length(sideways_strategy_keys, 1), 0) >= 1),
  add constraint correction_strategy_keys_nonempty
    check (coalesce(array_length(correction_strategy_keys, 1), 0) >= 1),
  add constraint uptrend_max_positions_nonneg    check (uptrend_max_positions    >= 0),
  add constraint sideways_max_positions_nonneg   check (sideways_max_positions   >= 0),
  add constraint correction_max_positions_nonneg check (correction_max_positions >= 0),
  add constraint uptrend_exposure_pct_range      check (uptrend_exposure_pct     between 0 and 100),
  add constraint sideways_exposure_pct_range     check (sideways_exposure_pct    between 0 and 100),
  add constraint correction_exposure_pct_range   check (correction_exposure_pct  between 0 and 100);

-- 5. 옛 단일 컬럼 폐기 유예 — ⑤ 완료 후 별도 마이그레이션에서 drop (§3.4).

-- 6. FK 배열 검증 — 배열 원소 각각이 strategies.strategy_key 에 존재하는지.
--    PostgreSQL 은 배열 원소 FK 를 기본 지원하지 않으므로 트리거로 강제한다.
create or replace function public.check_strategy_keys_exist() returns trigger
language plpgsql as $$
declare k text;
begin
  foreach k in array new.uptrend_strategy_keys loop
    if not exists (select 1 from public.strategies where strategy_key = k) then
      raise exception 'uptrend_strategy_keys 원소 % 가 strategies 에 없음', k;
    end if;
  end loop;
  foreach k in array new.sideways_strategy_keys loop
    if not exists (select 1 from public.strategies where strategy_key = k) then
      raise exception 'sideways_strategy_keys 원소 % 가 strategies 에 없음', k;
    end if;
  end loop;
  foreach k in array new.correction_strategy_keys loop
    if not exists (select 1 from public.strategies where strategy_key = k) then
      raise exception 'correction_strategy_keys 원소 % 가 strategies 에 없음', k;
    end if;
  end loop;
  return new;
end $$;

drop trigger if exists settings_strategy_keys_fk on public.settings;
create trigger settings_strategy_keys_fk
  before insert or update on public.settings
  for each row execute function public.check_strategy_keys_exist();

-- 7. core-monthly-factor 상수 시딩 (§1.5 · 3회차 D5·D6 신설 · 4회차 D1 CHECK 정정).
--    ③ 소유 상수이지만 실체가 있어야 apply-plan §8.2 FK 검증이 코어 후보를 통과시킨다.
--    실측 (2026-08-30): 0006 이 시딩한 3전략에 이 상수 없음 · ④ 가 안 넣으면 코어 편성 전부 exit 1.
--    ⚠️ 4회차 D1: take_profit_1_pct · trailing_stop_pct 는 CHECK (>0) → 극소 양수 0.01
--       (0006:48·50 실측 · 코어는 embedded 값 우선 · 실질 미소비 · §1.5 상세 근거).
--    ⚠️ 값은 scripts/seed-strategies.mjs::STRATEGIES 의 'core-monthly-factor' 와 정확히 일치.
insert into public.strategies (
  strategy_key, display_name,
  max_positions, position_size_pct,
  stop_loss_pct, take_profit_1_pct, take_profit_2_pct,
  trailing_stop_pct, max_daily_loss_pct,
  allow_new_entry, allowed_regimes
) values
  ('core-monthly-factor', '월간 팩터 코어 (③ 소유 · GUI 편집 대상 아님)',
     0, 0, -8.0, 0.01, null, 0.01, -5.0, true,
     array['UPTREND', 'SIDEWAYS', 'CORRECTION'])
on conflict (strategy_key) do nothing;

insert into public.schema_version (version) values (17) on conflict do nothing;

notify pgrst, 'reload schema';
