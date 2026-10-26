-- ===========================================================================
-- 0034 — 신호·주문 이력의 전략 키 + 주문 종목명 (후보 CY)
--        docs/WORK-2026-10-26-cy-strategy-name-history.md §1
--
-- **왜 필요한가.** 신호 레이더·전략 성과는 지금 `strategy_tag`("UPTREND · 20일선 +2.1% · 5일 +1.5%")로
--   전략을 가른다. 그 값은 후보마다 지표 숫자가 달라 **종목 하나 = 전략 하나**가 되고, 실제 전략
--   (`rsi2-pullback` 등)과 이어지지 않는다. 전략 키는 `positions`·`watchlist`(0020 BI)에만 있었다.
--   체결 표에는 종목명도 없었다(`fills`·`orders` 에 name 없음).
--
-- ⛔ FK(`references strategies`) 금지 — `strategies` 는 데몬이 밀어 넣는 미러 사본이고 push 가 늦을 수 있다.
--   원격에 없는 키가 오면 insert 가 23503 으로 막혀 drain 이 세션 내내 멈춘다(0020 · Z-8 유형).
-- ⛔ not null · default · check 금지 — 기존 행 검사로 스키마 버전이 멈출 수 있다(0018 유지 선례).
--   기존 행은 null 로 남는다 — **소급하지 않는다**(화면이 "전략 기록 없음" 으로 가른다).
--
-- **`VITE_APP_MIN_SCHEMA_VERSION` 은 올리지 않는다**(6 유지). 표시 전용이라 없으면 이름만 빈다.
-- **적용.** 데몬 기동 시 미러의 `ensureSchema` 가 자동 적용한다(exec_sql).
-- **멱등.** `add column if not exists` · `on conflict do nothing`.
-- ===========================================================================

alter table public.signals
  add column if not exists strategy_key text;

alter table public.orders
  add column if not exists strategy_key text;

alter table public.orders
  add column if not exists name text;

comment on column public.signals.strategy_key is
  '포착 전략 키(계획의 candidates[].strategyKey). 화면이 strategies.display_name 으로 이름을 찾는다. FK 없음(미러 사본 지연 허용). 0034 이전 행은 null.';
comment on column public.orders.strategy_key is
  '주문 전략 키 — 매수는 후보의 strategyKey, 매도는 포지션의 진입 당시 strategy_key. FK 없음. 0034 이전 행은 null.';
comment on column public.orders.name is
  '종목명(신호·포지션이 아는 값). 모르면 null — 지어내지 않는다.';

insert into public.schema_version (version) values (34) on conflict do nothing;

-- 새 컬럼이 PostgREST 스키마 캐시에 보여야 insert 가 PGRST204 없이 나간다.
notify pgrst, 'reload schema';
