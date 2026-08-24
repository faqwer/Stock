-- ===========================================================================
-- 0012 — 신호 이력 (`signals`) · 후보 T-3 세션 1
--        docs/WORK-2026-08-24-candidate-t3-signal-radar.md §3
--
-- **왜 별도 테이블인가.**
--   `watchlist` 는 "지금 감시 중" 이라 미러가 매일
--   `remove(watchlist, staleTickerFilter(...))` 로 오늘 계획에 없는 행을 **지운다**.
--   그 동작이 옳다 — 감시하지 않는 종목이 목록에 남으면 화면이 거짓말을 한다.
--   그래서 "그 뒤 어떻게 됐나" 를 채점하려면 지워지지 않는 기록이 따로 있어야 한다(§2-2).
--
-- **이 테이블이 답하는 질문:** 스크리너가 고른 후보 중 **사지 않은 것들**이 그 뒤 올랐나.
--   산 종목의 성과는 `fills` 가 이미 안다(T-1) — 여기는 그 반대편이다.
--
-- **결정 (§2 불변식 · 재추론 금지)**
--   · `captured_price` 는 한 번 정해지면 안 바뀐다. 포착가가 움직이면 "포착 후 성과" 라는
--     말 자체가 무의미해진다(v9 가 watchlist 에 세운 규약을 잇는다).
--   · `dry_run` 이 PK 의 일부다. 섞이면 채점이 거짓이 된다.
--   · 등락률·승률은 저장하지 않는다(화면이 계산). 단 구간 집계값(horizon_close·max_high·
--     min_low)은 **관측 결과**라 저장한다 — 원천 캔들이 나중에 정리돼도 채점은 남아야 한다.
--   · 채점 구간은 달력이 아니라 **실제 봉**을 세서 자른다. 임시공휴일에 어긋나지 않는다.
--
-- **Realtime publication 에 넣지 않는다.** 하루 몇 건이고 웹은 폴링으로 읽는다
--   (구독 3종은 daemon_heartbeat·orders·fills 그대로 · CLAUDE.md 확정 결정).
--
-- 멱등: `create table if not exists` + `drop policy if exists`. 재실행 안전.
-- ===========================================================================

create table if not exists public.signals (
  -- ── 포착 시점에 확정되는 값 (이후 UPDATE 대상이 아니다) ──────────────
  ticker          text not null,
  -- 계획의 `asOfDate`. 같은 종목이 며칠 뒤 다시 포착되면 **별개 신호**다.
  capture_date    date not null,
  dry_run         boolean not null,

  name            text,
  market          text,
  source          text,
  strategy_tag    text,
  rationale       text,
  -- 포착 당시 국면. 나중에 "어느 국면의 선발이 잘 맞았나" 를 가를 수 있다.
  regime          text,

  -- 데몬이 그 종목을 처음 조회한 시점의 가격. **불변**(§2-1).
  -- null 이면 신호를 만들지 않는다 — 채점 기준이 없는 기록은 만들 이유가 없다.
  captured_price  numeric not null check (captured_price > 0),
  -- 계획이 정한 라인들. 채점의 기준선이다.
  trigger_price   numeric,
  stop_loss       numeric,
  take_profit_1   numeric,

  captured_at     timestamptz not null default now(),

  -- ── 채점(추적 종료) 시점에 채워지는 값 ─────────────────────────────
  -- 'tracking' → 'done' | 'failed'. 실패는 재시도하지 않는다(호출량이 조용히 는다).
  tracking_status text not null default 'tracking'
    check (tracking_status in ('tracking', 'done', 'failed')),
  -- 실제로 센 봉 수(최대 20). 상장폐지·거래정지면 20 미만으로 끝난다 — 사실을 남긴다.
  bars_observed   int,
  horizon_close   numeric,
  max_high        numeric,
  min_low         numeric,
  -- ★ 이 둘이 알맹이다. 수익률만으로는 20일 뒤 +3% 인 종목이 도중에 -8% 를 찍었는지
  --   알 수 없다 — "샀다면 손절이었나 익절이었나" 에 답하는 유일한 값이다.
  hit_stop        boolean,
  hit_target      boolean,
  -- 그 신호로 실제 진입했나. **포착 시점에는 모른다** — 채점 때 orders 를 대조해 채운다.
  -- 지어내지 않기 위해 nullable 이고 기본값이 없다.
  entered         boolean,
  outcome_at      timestamptz,

  primary key (ticker, capture_date, dry_run)
);

-- 채점 대상 조회(`tracking_status='tracking' AND capture_date <= ...`)와 화면의 최신순
-- 목록이 유일한 조회 형태다. PK 의 선두가 ticker 라 둘 다 못 덮는다.
create index if not exists signals_status_date_idx
  on public.signals (tracking_status, capture_date);
create index if not exists signals_date_idx
  on public.signals (capture_date desc);

alter table public.signals enable row level security;

-- authenticated: SELECT 만. INSERT/UPDATE/DELETE 정책 없음 = 차단.
-- service_role 은 RLS 우회 — 데몬·채점 스크립트만 쓴다.
drop policy if exists signals_read on public.signals;
create policy signals_read on public.signals
  for select to authenticated using (true);

comment on table public.signals is
  '스크리너 포착 이력. watchlist 와 달리 지워지지 않는다 — 사지 않은 후보의 사후 성과를 채점한다.';
comment on column public.signals.captured_price is
  '포착 당시 가격. 한 번 정해지면 안 바뀐다(T-3 §2-1).';
comment on column public.signals.bars_observed is
  '채점에 실제로 쓴 봉 수(최대 20). 20 미만이면 그 종목의 봉이 그만큼밖에 없었다는 뜻이다.';

insert into public.schema_version (version) values (12) on conflict do nothing;

notify pgrst, 'reload schema';
