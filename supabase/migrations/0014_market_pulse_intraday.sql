-- 0014 — Market Pulse 장중 일중 곡선 (후보 X 확장 · 2026-08-25 사용자 요청)
--
-- EOD 20영업일 종가(0013)와 **축이 다르다.** 저쪽은 하루 1행/소스, 이쪽은 5분봉 78행/소스다.
-- 테이블을 나누면 EOD 경로가 장중 갱신에 흔들리지 않는다 — 0013 을 재사용하면 date PK 가
-- 겹쳐 오늘 종가 행이 5분마다 덮인다.
--
-- QQQ 는 없다. 우리 장중에 미국장이 닫혀 있어 일중 곡선이 존재하지 않는다(EOD 유지).

create table if not exists public.market_pulse_intraday (
  source text not null check (source in ('KOSPI','KOSDAQ')),
  date   text not null check (date ~ '^[0-9]{8}$'),
  hhmm   text not null check (hhmm ~ '^[0-9]{4}$'),
  close  numeric not null,
  primary key (source, date, hhmm)
);

-- 카드 헤더용(장중 현재값·등락률). 항상 2행 · UPSERT.
create table if not exists public.market_pulse_intraday_meta (
  source     text primary key check (source in ('KOSPI','KOSDAQ')),
  date       text not null check (date ~ '^[0-9]{8}$'),
  last_value numeric,
  change_pct numeric,
  as_of      text not null check (as_of ~ '^[0-9]{4}$'),
  updated_at timestamptz not null default now()
);

-- RLS: authenticated SELECT 만 (market_pulse·candles·regime 규약과 동형).
alter table public.market_pulse_intraday enable row level security;
alter table public.market_pulse_intraday_meta enable row level security;
drop policy if exists market_pulse_intraday_read on public.market_pulse_intraday;
drop policy if exists market_pulse_intraday_meta_read on public.market_pulse_intraday_meta;
create policy market_pulse_intraday_read on public.market_pulse_intraday
  for select to authenticated using (true);
create policy market_pulse_intraday_meta_read on public.market_pulse_intraday_meta
  for select to authenticated using (true);

insert into public.schema_version (version) values (14) on conflict do nothing;
notify pgrst, 'reload schema';
