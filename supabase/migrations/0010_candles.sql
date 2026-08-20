-- ===========================================================================
-- 0010 — 캔들 (일/주/월봉) · 후보 T-1d 세션 1
--        docs/WORK-2026-08-19-detail-chart.md §1.3
--
-- 상세 창이 숫자만 보여준다. 손절선이 현재가에서 얼마나 떨어져 있는지, 이 종목이
-- 이평선 위에 있는지를 눈으로 볼 수 없다 — 그 맥락을 화면에 올리기 위한 원천 데이터다.
--
-- **웹은 Supabase 만 읽는다**(SystemDesign §4.2 — KIS 앱키는 로컬 `.env` 를 벗어나지
-- 않는다). 그래서 캔들을 여기 올려야 웹에서 볼 수 있다. GUI 는 같은 수집 결과의 로컬
-- 파일(`state/candles/<ticker>.json`)을 읽는다.
--
-- **결정 (§1.3 확정 · 재추론 금지)**
--   · `dry_run` 축이 없다 — 캔들은 시장 사실이다. `regime` 과 같은 성격이고,
--     드라이런 화면도 같은 캔들을 본다.
--   · 이평선·등락률은 저장하지 않는다(§2 불변식 1). 캔들에서 파생되는 값이고,
--     저장하면 갱신 누락 시 화면이 거짓말을 한다.
--   · `date` 는 KIS 원문 'YYYYMMDD' 문자열 그대로다. 주봉·월봉의 date 는 그 구간의
--     기준일이라 date 타입으로 바꿔도 얻는 게 없고, 변환이 한 겹 늘면 어긋날 곳만 는다.
--   · 수정주가 기준으로 수집한다(§2 불변식 4 — 액면분할이 섞이면 이평선이 튄다).
--     기준 자체는 컬럼에 남기지 않는다. 수집기가 `adjusted=true` 하나만 쓰기 때문이다.
--
-- **Realtime publication 에 등록하지 않는다.** 캔들은 하루 1회 장후에만 갱신되므로
-- 실시간 구독의 대상이 아니다. 구독 3종은 `daemon_heartbeat`·`orders`·`fills` 그대로다
-- (0002 헤더 · CLAUDE.md 확정 결정).
--
-- **인덱스를 따로 만들지 않는다.** 웹·GUI 의 유일한 조회 형태가
-- `ticker=eq.X&period=eq.D&order=date.desc` 인데, PK (ticker, period, date) 의
-- B-tree 가 그 접두사를 그대로 덮는다. 없는 부하에 인덱스를 붙이지 않는다.
--
-- **행 수 재판단 트리거 (§1.3).** 종목이 바뀌면 옛 캔들이 쌓인다. **5만 행 도달 시
-- 정리 규칙을 스펙으로 연다**(현재 추정 9,000행 — 종목 15개 기준). 지금 지우지 않는
-- 이유는 재포착 시 그대로 재사용되기 때문이다.
--
-- 멱등: `create table if not exists` + `drop policy if exists`. 재실행 안전.
-- ===========================================================================

create table if not exists public.candles (
  ticker text not null,
  -- 'D' | 'W' | 'M'. KIS 는 'Y'(연봉)도 주지만 화면이 쓰지 않는다 — 스키마가 먼저
  -- 좁혀 두면 오타로 들어온 값이 조용히 쌓이지 않는다.
  period text not null check (period in ('D', 'W', 'M')),
  date   text not null check (date ~ '^[0-9]{8}$'),
  open   numeric,
  high   numeric,
  low    numeric,
  close  numeric,
  volume numeric,
  primary key (ticker, period, date)
);

comment on table public.candles is
  '일/주/월봉. 장후 정산이 하루 1회 KIS 에서 수집해 upsert 한다. dry_run 축이 없다 — 시장 사실이다.';
comment on column public.candles.date is
  'KIS 원문 YYYYMMDD. 주봉·월봉은 그 구간의 기준일.';
comment on column public.candles.volume is
  '누적 거래량(acml_vol). 화면 하단 막대의 원천.';

alter table public.candles enable row level security;

-- authenticated: SELECT 만 (웹은 조회 전용). INSERT/UPDATE/DELETE 정책 없음 = 차단.
-- service_role 은 RLS 를 우회 — 수집기(scripts/fetch-candles.mjs)만 쓴다.
-- anon 은 어떤 정책도 받지 않으므로 거부된다.
drop policy if exists candles_read on public.candles;
create policy candles_read on public.candles
  for select to authenticated using (true);

insert into public.schema_version (version) values (10) on conflict do nothing;

notify pgrst, 'reload schema';
