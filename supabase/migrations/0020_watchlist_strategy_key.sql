-- 0020 — 포착 종목의 전략 키 (후보 BI)
--
-- 포착 목록·상세에 **전략 이름**을 표시하려면 그 행이 어느 전략으로 뽑혔는지 알아야 한다.
-- `strategy_tag` 는 "UPTREND · 20일선 +2.1%" 같은 국면+지표 조각이라 이름도 키도 아니다.
-- 이름은 화면이 이미 로드한 `strategies.display_name` 에서 찾는다(새 조회 없음).
--
-- ⛔ FK(`references strategies`) 금지 — `strategies` 는 데몬이 밀어 넣는 미러 사본이고 그 push 가
--   건너뛰어질 수 있다. 원격에 없는 키가 오는 날 watchlist upsert 가 23503 으로 막혀 drain 이
--   세션 내내 멈춘다(Z-8 유형).
-- ⛔ not null · default · check 금지 — 기존 행 검사로 스키마 버전이 멈출 수 있다(0018 유지 선례).
--
-- **`VITE_APP_MIN_SCHEMA_VERSION` 은 올리지 않는다**(6 유지). 표시용이라 없으면 이름 배지만 빈다.

alter table public.watchlist
  add column if not exists strategy_key text;

comment on column public.watchlist.strategy_key is
  '포착 전략 키(계획의 candidates[].strategyKey). 화면이 strategies.display_name 으로 이름을 찾는다. FK 없음(미러 사본 지연 허용).';

insert into public.schema_version (version) values (20) on conflict do nothing;

notify pgrst, 'reload schema';
