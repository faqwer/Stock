-- ===========================================================================
-- 0001 — 단계 1 미러 스키마 (docs/SystemDesign.md §5)
--
-- 데몬이 기동 시 exec_sql RPC 로 자동 적용한다. 손으로 실행할 필요 없다.
-- §5.4 에서 벗어난 부분은 전부 WORK-2026-08-10-supabase-mirror.md §1.6 에 표로 정리돼 있다.
--
-- 규칙:
--   - 전 테이블 RLS 켜기. authenticated = SELECT 만. anon = 정책 없음 = 전면 거부.
--   - 데몬은 service_role 이라 RLS 를 우회해 쓴다.
--   - 이 파일은 멱등해야 한다(재실행 안전).
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 운영 메타 (§5.1)
-- ---------------------------------------------------------------------------

create table if not exists public.daemon_heartbeat (
  id                  int primary key default 1 check (id = 1),
  last_seen_at        timestamptz not null,
  daemon_version      text not null,
  schema_version      int  not null,
  mode                text not null,          -- 'paper' | 'live'
  dry_run             boolean not null,
  running             boolean not null,       -- 매매 루프 가동 여부
  active_strategy_key text,                   -- 단계 4까지 null
  started_at          timestamptz,
  pid                 int
);

create table if not exists public.daemon_logs (
  id      bigserial primary key,
  at      timestamptz not null default now(),
  level   text not null,                      -- 'error' | 'warn' | 'info'
  scope   text,                               -- 'kis' | 'order' | 'notify' | 'mirror' ...
  message text not null,
  detail  jsonb
);
create index if not exists daemon_logs_at_idx on public.daemon_logs (at desc);

-- ---------------------------------------------------------------------------
-- 매매 상태 (§5.4)
-- ---------------------------------------------------------------------------

-- dry_run 이 PK 에 들어간다. 없으면 드라이런 세션 한 번이 실보유 미러를 덮어쓴다
-- — 로컬에서 positionsPath() 가 파일을 가르는 바로 그 사고다.
create table if not exists public.positions (
  ticker        text    not null,
  dry_run       boolean not null default false,
  name          text,
  market        text,                          -- 로컬 포지션에 없는 값이라 nullable (지어내지 않는다)
  qty           int     not null,
  avg_price     numeric not null,
  last_price    numeric,
  entry_date    date,
  holding_days  int,
  stop_loss     numeric,                       -- null = 손절 감시 없음. 화면이 크게 알려야 한다
  take_profit_1 numeric,
  take_profit_2 numeric,
  trailing_stop jsonb,                         -- {activateAtPct, trailPct, active, peakPrice}
  pending       boolean not null default false,-- 미체결 주문 부착 = 손절·익절 판정 스킵 상태
  strategy_key  text,
  rationale     text,
  updated_at    timestamptz not null default now(),
  primary key (ticker, dry_run)
);

create table if not exists public.watchlist (
  ticker          text    not null,
  dry_run         boolean not null default false,
  name            text,
  market          text,
  added_at        timestamptz not null default now(),
  source          text,                        -- 'screener' | 'manual'
  rationale       text,
  strategy_tag    text,
  entry_min_price numeric,
  entry_max_price numeric,
  stop_loss       numeric,
  take_profit_1   numeric,
  take_profit_2   numeric,
  risk_reward     numeric,
  budget_krw      numeric,
  -- 게이트 판정 결과 (§7.3). 단계 4에서 채운다 — 지금은 자리만 잡는다.
  gate_status     text,
  gate_reason     text,
  gate_checked_at timestamptz,
  primary key (ticker, dry_run)
);

-- client_key = `${orderId}|${ts}`. 재전송·재기동·커서 유실에도 중복이 생기지 않는다.
create table if not exists public.orders (
  id           bigserial primary key,
  client_key   text not null unique,
  ticker       text not null,
  side         text not null,                  -- 'buy' | 'sell'
  qty          int  not null,
  price        numeric,                        -- 시장가면 null
  market_order boolean not null default false,
  ord_no       text,                           -- KIS 주문번호
  org_no       text,
  reason       text,                           -- 'STOP_LOSS' | 'TAKE_PROFIT_1' | 'ENTRY' ...
  strategy_tag text,
  dry_run      boolean not null,
  placed_at    timestamptz not null
);
create index if not exists orders_placed_at_idx on public.orders (placed_at desc);

create table if not exists public.fills (
  id            bigserial primary key,
  client_key    text not null unique,
  ord_no        text,                          -- orders.ord_no 와 조인 (FK 대신 — §1.6)
  ticker        text not null,
  side          text not null,
  qty           int  not null,                 -- 이번에 확정된 체결 수량
  price         numeric,                       -- 평균 체결가. 불명이면 null
  avg_buy_price numeric,                       -- 실현손익의 근거
  remaining_qty int,
  pnl           numeric,                       -- null = 체결가 불명이라 집계 제외
  dry_run       boolean not null,
  filled_at     timestamptz not null
);
create index if not exists fills_filled_at_idx on public.fills (filled_at desc);

create table if not exists public.daily_risk (
  trade_date       date    not null,
  dry_run          boolean not null default false,
  base_equity_krw  numeric,
  cash_krw         numeric,
  cash_source      text,
  realized_pnl     numeric,
  max_daily_loss_pct numeric,
  loss_limit_hit   boolean,
  entries_count    int,
  updated_at       timestamptz not null default now(),
  primary key (trade_date, dry_run)
);

-- 국면은 시장 사실이지 매매 산출물이 아니다 → dry_run 축 없음.
create table if not exists public.regime (
  trade_date date primary key,
  regime     text not null,                    -- UPTREND | SIDEWAYS | CORRECTION | DOWNTREND
  confidence numeric,
  params     jsonb,
  evidence   jsonb,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- RLS (§4.4) — 켜는 것 자체가 요구사항이다.
--
-- anon 에는 어떤 정책도 만들지 않는다. RLS 가 켜진 테이블에 정책이 없으면 거부다.
-- ---------------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array[
    'daemon_heartbeat','daemon_logs','positions','watchlist',
    'orders','fills','daily_risk','regime'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (true)',
      t || '_read', t
    );
  end loop;
end $$;

-- ---------------------------------------------------------------------------

insert into public.schema_version (version) values (1) on conflict do nothing;

notify pgrst, 'reload schema';
