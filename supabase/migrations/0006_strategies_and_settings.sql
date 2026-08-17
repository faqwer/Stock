-- ===========================================================================
-- 0006 — 전략 테이블화 (`strategies` + `settings`)
--        docs/SystemDesign.md §11-1 · docs/WORK-2026-08-17-stage-4-strategies.md §③-1~5
--
-- **왜 이 마이그레이션이 필요한가.**
--   ARCHITECTURE §4.1 표는 문서상 SSOT 라고 되어 있지만 실제로는 `scripts/decide-regime.mjs`
--   의 `REGIME_TABLE` 이 유일한 진실이다(§4.1 표에는 `trailingStopPct`·`maxDailyLossPct` 열이
--   없다). 사용자가 파라미터를 실험적으로 바꾸려면 코드를 편집해야 하는 부채를 스키마화로 해소한다.
--   S1 단계에서는 **스키마와 시딩만 만든다** — 데몬은 아직 소비하지 않는다(S2 에서 통합).
--
-- **결정 (§11-1 확정 · 재추론 금지).**
--   A-1: 초기값은 `REGIME_TABLE` 값 그대로 잠근다.
--   B-1: `trailing_stop_pct` 는 파생식 없이 명시값 (시딩 시점에 `|stop_loss_pct| × 0.75` 계산 후
--        컬럼 값이 유일한 진실).
--   C-3: DOWNTREND 전용 전략은 만들지 않는다 (죽은 행을 만들지 않는다).
--   E-3: DOWNTREND 차단은 스키마 CHECK + 코드 게이트 이중화.
--   G-2: 웹은 조회만 · authenticated 는 SELECT 만 허용. INSERT/UPDATE/DELETE 는 service_role 만.
--
-- **멱등성.** `create table if not exists` + `on conflict do nothing` 로 재실행 안전.
--   engine/mirror/schema.mjs 는 `version > 현재값` 인 파일만 적용하지만, 부트스트랩 미완 재시도·
--   수동 SQL Editor 실행에 대비한다.
--
-- **§4 주의 — positions.strategy_key 는 0001 에 이미 있으나 FK 없이 만들어졌다.**
--   `add column if not exists` 는 컬럼이 이미 있으면 절 전체가 무시된다(FK 참조 포함) —
--   그래서 여기서는 컬럼 추가와 FK 부여를 분리해, FK 만 조건부 add constraint 로 부여한다.
--
-- **§4 추가 주의 — FK 는 `NOT VALID` 로 부여한다.**
--   미러 도입(f0fce28) 이후 `engine/mirror/map.mjs` 가 사람이 읽는 `strategyTag`
--   (예: "UPTREND · 20일선 +2.1%") 를 `positions.strategy_key` 컬럼에 그대로 push 해 왔다.
--   이 값들은 v6 가 시딩하는 `default-uptrend`/`default-sideways`/`default-correction`
--   키와 **완전히 다른 네임스페이스**다. PostgreSQL 기본 `ADD CONSTRAINT ... FOREIGN KEY`
--   는 즉시 기존 행을 검증하므로, 보유 포지션이 있는 프로젝트에서는 v6 적용이 FK 위반으로
--   **전체 롤백** → 스키마가 v5 에 멈춤 → 데몬이 매 기동 재시도 → 미러 push 정지.
--   `NOT VALID` 는 **기존 행 검증만 스킵**하고, 신규 INSERT/UPDATE 는 여전히 강제한다.
--   S2 에서 map.mjs 가 push 하는 값을 시딩 키로 정규화한 뒤
--   `alter table ... validate constraint positions_strategy_key_fk` 로 마무리한다.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. strategies 테이블
-- ---------------------------------------------------------------------------
create table if not exists public.strategies (
  strategy_key         text primary key,
  display_name         text not null,
  max_positions        int  not null check (max_positions >= 0),
  position_size_pct    numeric not null check (position_size_pct >= 0),
  stop_loss_pct        numeric not null check (stop_loss_pct < 0),
  take_profit_1_pct    numeric not null check (take_profit_1_pct > 0),
  take_profit_2_pct    numeric,                        -- null 허용 (일부 전략은 2차 익절 없음)
  trailing_stop_pct    numeric not null check (trailing_stop_pct > 0),
  max_daily_loss_pct   numeric not null check (max_daily_loss_pct < 0),
  allow_new_entry      boolean not null default true,
  allowed_regimes      text[]  not null,
  active               boolean not null default true,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  -- E-3: DOWNTREND 전용 전략 금지. 사용자가 GUI 에서 실수로 'DOWNTREND' 를 추가해도 거부.
  constraint no_downtrend_strategy
    check ('DOWNTREND' <> all(allowed_regimes)),
  -- 유효성: 최소 하나의 국면은 허용 (빈 배열은 어디에서도 안 쓰이는 죽은 전략이 된다).
  constraint at_least_one_regime
    check (array_length(allowed_regimes, 1) >= 1)
);

alter table public.strategies enable row level security;

-- authenticated: SELECT 만 (웹은 조회 · G-2). INSERT/UPDATE/DELETE 정책 없음 = 차단.
-- service_role 은 RLS 우회 — 데몬만 쓴다.
drop policy if exists strategies_read on public.strategies;
create policy strategies_read on public.strategies
  for select to authenticated using (true);

-- ---------------------------------------------------------------------------
-- 2. settings 테이블 (단일 행 · 국면 → 전략 매핑)
--
-- **DOWNTREND 컬럼이 없다** (C-3). 데몬은 `regime.regime === 'DOWNTREND'` 면 매핑 조회 자체를
-- 하지 않고, 코드 게이트(`engine/risk.mjs:319`)가 신규 진입을 스킵한다.
--
-- **단일 행 강제 (`id = 1`)**: 여러 행이 존재하면 어느 것이 활성인지 모호해진다.
-- ---------------------------------------------------------------------------
create table if not exists public.settings (
  id                       int primary key check (id = 1),
  uptrend_strategy_key     text not null references public.strategies(strategy_key),
  sideways_strategy_key    text not null references public.strategies(strategy_key),
  correction_strategy_key  text not null references public.strategies(strategy_key),
  updated_at               timestamptz not null default now()
);

alter table public.settings enable row level security;

drop policy if exists settings_read on public.settings;
create policy settings_read on public.settings
  for select to authenticated using (true);

-- ---------------------------------------------------------------------------
-- 3. 시딩 (§③-1 표 — A-1 잠금 · B-1 파생값 명시)
--
-- `trailing_stop_pct` 는 시딩 시점에 `|stop_loss_pct| × 0.75` 로 계산된 명시값이다.
-- UPTREND    3.0    = 4.0 × 0.75
-- SIDEWAYS   2.25   = 3.0 × 0.75
-- CORRECTION 1.875  = 2.5 × 0.75
-- 이 공식은 여기서 한 번만 쓰이고 소멸한다. 이후 컬럼 값이 유일한 진실이다.
-- ---------------------------------------------------------------------------
insert into public.strategies (
  strategy_key, display_name,
  max_positions, position_size_pct,
  stop_loss_pct, take_profit_1_pct, take_profit_2_pct,
  trailing_stop_pct, max_daily_loss_pct,
  allow_new_entry, allowed_regimes
) values
  ('default-uptrend',    '기본 상승장 전략',
     5, 15,  -4.0, 6.0, 12.0,  3.0,   -5.0, true, array['UPTREND']),
  ('default-sideways',   '기본 횡보장 전략',
     3, 10,  -3.0, 4.0,  8.0,  2.25,  -5.0, true, array['SIDEWAYS']),
  ('default-correction', '기본 조정장 전략',
     2,  8,  -2.5, 3.0,  6.0,  1.875, -5.0, true, array['CORRECTION'])
on conflict (strategy_key) do nothing;

insert into public.settings (
  id, uptrend_strategy_key, sideways_strategy_key, correction_strategy_key
) values (
  1, 'default-uptrend', 'default-sideways', 'default-correction'
) on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 4. positions.strategy_key FK 부여 (S2 에서 활용) — NOT VALID
--
-- 컬럼 자체는 0001 에서 이미 만들어졌으나 그때는 strategies 테이블이 없어 FK 를 걸 수
-- 없었다. `add column if not exists` 는 컬럼이 있으면 무동작이라 FK 참조가 함께 무시되므로
-- (PostgreSQL 표준 동작), 컬럼 보장과 FK 부여를 분리한다.
--
-- **`NOT VALID` 로 부여하는 이유.**
-- 미러 도입(f0fce28) 이후 `engine/mirror/map.mjs` 가 사람이 읽는 `strategyTag`
-- (예: "UPTREND · 20일선 +2.1%") 를 `positions.strategy_key` 컬럼에 그대로 push 해 왔다.
-- 이 값들은 v6 가 시딩하는 `default-uptrend`/`default-sideways`/`default-correction` 키와
-- 다른 네임스페이스라 기본 FK 검증(즉시 전 행 검사) 을 붙이면 보유 포지션이 있는 프로젝트
-- 에서 v6 가 롤백된다.
--
-- **NOT VALID 의 의미.** 기존 행 검증만 스킵한다. **신규 INSERT/UPDATE 는 여전히 강제**
-- 되므로 잘못된 키를 새로 넣는 경로는 그대로 막힌다(23503). S2 에서 map.mjs 가 push 하는
-- 값을 시딩 키로 정규화한 뒤 `alter table ... validate constraint
-- positions_strategy_key_fk` 로 기존 행까지 검증한다 — **S1 스코프 밖.**
--
-- **§③-1 "삭제 없이 비활성만" 규약을 지키는 근거가 이 FK 다** — 활성 전략을 참조하는
-- 포지션이 있는 채로 전략 행이 삭제되면 매도 판정이 무너진다.
-- ---------------------------------------------------------------------------

-- (a) 컬럼 보장 — 0001 에 이미 있으므로 신규 설치·기존 설치 모두 no-op 이지만, 0001 이
-- 언젠가 이 컬럼을 뺐다가 재도입하는 경로가 생겨도 v6 이 자립하도록 방어적으로 둔다.
alter table public.positions
  add column if not exists strategy_key text;

-- (b) FK 를 조건부로 부여. 0002·0003 의 조건부 DDL 스타일과 통일.
--   재실행 안전: selftest 를 두 번 돌려도 이미 존재하면 스킵.
--   NOT VALID: 기존 행 검증 스킵 (사유는 절 [4] 헤더 참조). 신규 INSERT/UPDATE 는 강제.
do $$
begin
  if not exists (
    select 1 from information_schema.table_constraints
    where table_schema = 'public'
      and table_name = 'positions'
      and constraint_name = 'positions_strategy_key_fk'
  ) then
    alter table public.positions
      add constraint positions_strategy_key_fk
      foreign key (strategy_key) references public.strategies(strategy_key)
      not valid;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 5. daemon_heartbeat.active_strategy_key 컬럼 추가
--
-- 국면 전환 시 매 하트비트에 함께 push. **FK 는 걸지 않는다** — 하트비트는 로그성이라
-- 전략이 나중에 비활성화(active=false)돼도 옛 하트비트가 참조 무결성으로 막히면 안 된다.
-- 컬럼 자체는 0001 에 이미 있으므로 (`add column if not exists` 는 존재 시 무동작) 이
-- 절은 실질적으로 no-op 이지만, 스키마 v6 의 의도를 파일로 문서화하기 위해 남긴다.
-- ---------------------------------------------------------------------------
alter table public.daemon_heartbeat
  add column if not exists active_strategy_key text;

-- ---------------------------------------------------------------------------

insert into public.schema_version (version) values (6) on conflict do nothing;

notify pgrst, 'reload schema';
