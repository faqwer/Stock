-- ===========================================================================
-- 0038 — 하락장 허용 전략 2개 (`strategies.no_downtrend_strategy` 교체) · 후보 EI
--        docs/WORK-2026-11-18-ei-downtrend-second-pullback-paper-spec.md §12.7 ③
--
-- **왜 필요한가.** 운영 규칙 3 의 하락장 허용 목록이 1 → 2 로 넓어졌다(2026-11-18 사용자 승인 ·
--   `downtrend-second-pullback` = 하락장 신고가 뒤 재눌림). 0031 의 CHECK 는 `downtrend-rs-breakout` 한 키만
--   DOWNTREND 를 허용해, 로컬에 시딩된 새 행을 미러가 push 하면 23514(4xx) 로 던진다 — strategies 는 drain 앞쪽이라
--   슬롯이 안 비고 그 아래 settings·positions 가 세션 내내 멈춘다(`Z-8` 유형). 그래서 미러
--   (`map.mjs::downtrendKeyPushable`)는 원격 v38 미만이면 이 행을 **행 단위로 생략**하고 이 마이그레이션 뒤에만 올린다.
--
-- **키 한정이다.** 예외는 정확히 두 키이고 `allowed_regimes` 가 정확히 `array['DOWNTREND']` 일 때뿐이다.
--   ⛔ 이 예외를 키 리터럴 밖으로 넓히지 마라(넓히는 변경은 사용자 재승인 사항).
--
-- **기존 행 검사.** 기존 행은 전부 0031 CHECK 를 만족한다(그 조건 ⊂ 이 조건) — 영구 정지 위험 없음.
--   default·트리거·FK·GRANT 변화 0. 웹 최소 스키마 버전은 올리지 않는다(6 유지). 0031 파일은 고치지 않는다.
--
-- **멱등.** `drop constraint if exists` → `add constraint` · `on conflict do nothing`.
-- ===========================================================================

alter table public.strategies drop constraint if exists no_downtrend_strategy;

alter table public.strategies add constraint no_downtrend_strategy
  check (
    'DOWNTREND' <> all(allowed_regimes)
    or (strategy_key in ('downtrend-rs-breakout', 'downtrend-second-pullback') and allowed_regimes = array['DOWNTREND']::text[])
  );

insert into public.schema_version (version) values (38) on conflict do nothing;

notify pgrst, 'reload schema';
