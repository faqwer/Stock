-- 0011 — 전략 포착 종목의 진입 트리거가 (차트 개정 6)
--
-- 상세 창 차트의 **기준선**을 웹과 GUI가 같은 값으로 그리게 한다.
-- GUI는 스냅샷(`settle-day.mjs`)이 `entry.triggerPrice` 를 그대로 실어 보내 이미 갖고
-- 있었지만, 웹 미러는 `entry.minPrice`/`maxPrice`(진입 허용 범위)만 올리고 있었다.
-- 두 화면이 다른 선을 "기준"이라 부르면 같은 종목을 두 기기에서 볼 때 어긋난다.
--
-- ★ `trigger_price` 는 `entry_min_price` 와 다른 값이다. minPrice 는 갭하락 진입을
--   막는 **하한선**이고(§2.1.1 · apply-plan 이 필수 검증한다), triggerPrice 는 그 종목을
--   "여기서 산다" 고 정한 **기준가**다. 둘을 겸용하지 않는다.
--
-- KIS 호출도 데몬 작업도 늘지 않는다 — 계획 파일에 이미 있는 값을 버리지 않고 실을 뿐이다.
--
-- **`VITE_APP_MIN_SCHEMA_VERSION` 은 올리지 않는다**(6 유지). 이 컬럼은 표시용이라
-- 배포 안 한 사용자에게는 기준선이 포착가로 fallback 될 뿐, STOP 버튼을 잠글 이유가 없다.
-- (v7~v10 을 올리지 않은 것과 같은 판단 — CLAUDE.md 확정 결정)

alter table public.watchlist
  add column if not exists trigger_price numeric;

comment on column public.watchlist.trigger_price is
  '진입 트리거가(계획의 entry.triggerPrice). 상세 차트의 기준선. entry_min_price(갭하락 하한선)와 다른 값이다.';

insert into public.schema_version (version) values (11) on conflict do nothing;

notify pgrst, 'reload schema';
