-- 0009 — 전략 포착 종목의 포착가·현재가 (후보 T-1c)
--
-- "포착한 뒤 그 종목이 어떻게 됐나" 를 화면이 답할 수 있게 두 가격을 남긴다.
-- 등락률은 저장하지 않는다 — 두 값에서 파생되는 값이고, 저장하면 갱신 누락 시
-- 화면이 거짓말을 한다(스펙 §2 불변식 2).
--
-- ★ `captured_price` 는 **한 번 정해지면 안 바뀐다**(불변식 1). 미러의 upsert 가
--   덮어쓰지 않도록 하는 것은 애플리케이션 쪽 책임이다 — 여기서는 자리만 만든다.
--   포착가가 움직이면 "포착 후 성과" 라는 말 자체가 무의미해진다.
--
-- KIS 호출은 늘지 않는다. 데몬이 관심종목 루프에서 이미 60초마다 현재가를
-- 조회하고 있고(`daemon.mjs` fetchPriceSafe), 그 값을 버리지 않고 실어 보낼 뿐이다.

alter table public.watchlist
  add column if not exists captured_price numeric,
  add column if not exists last_price     numeric,
  add column if not exists last_price_at  timestamptz;

comment on column public.watchlist.captured_price is
  '포착 당시 가격. 데몬이 그 종목을 처음 조회한 시점에 확정하고 이후 덮어쓰지 않는다.';
comment on column public.watchlist.last_price is
  '최근 조회가. 60초 폴링마다 갱신된다.';
comment on column public.watchlist.last_price_at is
  'last_price 를 본 시각. 오래됐으면 화면이 그 사실을 함께 표기한다.';

insert into public.schema_version (version) values (9) on conflict do nothing;

notify pgrst, 'reload schema';
