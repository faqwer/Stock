-- ===========================================================================
-- 0013 — Market Pulse (KOSPI · KOSDAQ · QQQ) · 후보 X
--        docs/WORK-2026-08-24-t-x-market-pulse.md §3.3
--
-- **판정에 쓰지 않는다.** 이 데이터는 "지금 시장이 어느 쪽인지" 를 사용자에게 눈으로
-- 보여주는 참고 지표다. 국면 판정은 `decide-regime.mjs` 의 KOSPI/KOSDAQ 이평 규칙이
-- 소유한다 — 여기에 QQQ 를 넣지 마라(§4 불변식 1).
--
-- **두 테이블로 나누는 이유 (§3.3).**
--   · `market_pulse`      : 스파크라인 원본. 3소스 × 20일 = 60행/일 · UPSERT
--   · `market_pulse_meta` : 카드 헤더용(이름·통화·changePct·lastCloseAt). 항상 3행 · UPSERT
--   축이 달라 한 테이블에 접으면 매 upsert 마다 meta 값이 20 번 복사된다.
--
-- **결정 (§3.3 확정 · 재추론 금지)**
--   · `dry_run` 축이 없다 — 지수·ETF 는 시장 사실이다(candles 와 같은 규약).
--   · `date` 는 KIS 원문 'YYYYMMDD' 문자열 그대로(candles 와 같은 규약).
--   · `last_close_at` 은 KIS 응답의 실제 종가 날짜(YYYY-MM-DD). QQQ 는 우리 장 시간과
--     어긋나 어제 날짜가 정상이다 — 화면이 `밤새 값` 배지로 그 사실을 보여준다.
--   · 이평선·연속일수는 저장하지 않는다 — 스파크라인은 종가 폴리라인 하나이며, 화면이
--     계산할 필요가 없다(§4 불변식 2 — 캔들 차트를 넣지 않는다).
--
-- **Realtime publication 에 등록하지 않는다.** EOD 하루 1회 갱신이라 60초 폴링으로 충분.
--   구독 3종은 `daemon_heartbeat`·`orders`·`fills` 그대로(0002 헤더 · CLAUDE.md 확정 결정).
--
-- **`VITE_APP_MIN_SCHEMA_VERSION` 을 올리지 않는다** (스펙 §3.3). v7~v11 도 안 올렸다.
--   이 패널은 표시용이라 없으면 카드 자리만 빈다 — STOP 을 잠글 이유가 아니다.
--
-- **인덱스를 따로 만들지 않는다.** 웹·GUI 의 유일한 조회 형태가
-- `source=eq.X&order=date.desc&limit=20` 인데, PK (source, date) 의 B-tree 가 그 접두사를
-- 그대로 덮는다.
--
-- 멱등: `create table if not exists` + `drop policy if exists`. 재실행 안전.
-- ===========================================================================

create table if not exists public.market_pulse (
  source text not null check (source in ('KOSPI', 'KOSDAQ', 'QQQ')),
  date   text not null check (date ~ '^[0-9]{8}$'),
  close  numeric not null,
  primary key (source, date)
);

comment on table public.market_pulse is
  '3지수(KOSPI·KOSDAQ·QQQ) 종가 20일. 장후 정산이 하루 1회 KIS 에서 수집해 upsert 한다. dry_run 축이 없다 — 시장 사실이다.';
comment on column public.market_pulse.date is
  'KIS 원문 YYYYMMDD. QQQ 는 미국 거래일이라 우리 장과 어긋난 날짜가 정상.';

create table if not exists public.market_pulse_meta (
  source        text primary key check (source in ('KOSPI', 'KOSDAQ', 'QQQ')),
  name          text not null,
  market        text not null,
  currency      text not null,
  prev_close    numeric,
  last_close    numeric,
  last_close_at text not null check (last_close_at ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  change_pct    numeric,
  updated_at    timestamptz not null default now()
);

comment on table public.market_pulse_meta is
  '카드 헤더용 메타(이름·통화·최근 종가·등락률). 항상 3행 · UPSERT.';
comment on column public.market_pulse_meta.last_close_at is
  'KIS 응답의 실제 종가 날짜(YYYY-MM-DD). QQQ 는 우리 장 시간과 어긋나 어제 날짜가 정상.';

alter table public.market_pulse enable row level security;
alter table public.market_pulse_meta enable row level security;

-- authenticated: SELECT 만 (웹은 조회 전용). INSERT/UPDATE/DELETE 정책 없음 = 차단.
-- service_role 은 RLS 를 우회 — 수집기(scripts/fetch-market-pulse.mjs)만 쓴다.
-- anon 은 어떤 정책도 받지 않으므로 거부된다.
drop policy if exists market_pulse_read on public.market_pulse;
create policy market_pulse_read on public.market_pulse
  for select to authenticated using (true);

drop policy if exists market_pulse_meta_read on public.market_pulse_meta;
create policy market_pulse_meta_read on public.market_pulse_meta
  for select to authenticated using (true);

insert into public.schema_version (version) values (13) on conflict do nothing;

notify pgrst, 'reload schema';
