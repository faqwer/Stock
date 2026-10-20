-- ===========================================================================
-- 0031 — 하락장 전용 전략 1개만 DOWNTREND 허용 (`strategies.no_downtrend_strategy` 교체) · 후보 CN
--        docs/WORK-2026-10-20-cn-downtrend-rs-breakout.md §2 R12
--
-- **왜 필요한가.** 운영 규칙 3 의 예외(2026-10-20 사용자 승인 Q1)가 전략 키 **하나**
--   (`downtrend-rs-breakout`)에 한해 DOWNTREND 진입을 연다. 0006 의 CHECK 는 어떤 행도
--   `allowed_regimes` 에 DOWNTREND 를 담지 못하게 해, 로컬에 시딩된 그 행을 미러가 push 하면
--   23514(4xx) 로 던진다 — strategies 는 drain 앞쪽이라 슬롯이 안 비고 그 아래 settings·positions 가
--   세션 내내 멈춘다(`Z-8` 유형). 그래서 미러(`map.mjs::strategyRows`)는 원격 v31 미만이면 이 행을
--   **행 단위로 생략**하고, 이 마이그레이션이 적용된 뒤에만 올린다.
--
-- **키 한정이다.** 예외는 정확히 `strategy_key = 'downtrend-rs-breakout'` 이고 `allowed_regimes` 가
--   정확히 `array['DOWNTREND']` 일 때뿐이다. 사용자 정의 전략·기존 전략에 DOWNTREND 를 담는 행은
--   계속 거부된다(이중 방어 P6 — GUI 저장 경계 `strategyFile.ts` 와 짝).
--   ⛔ 이 예외를 키 리터럴 밖으로 넓히지 마라(넓히는 변경은 사용자 재승인 사항).
--
-- **기존 행 검사.** `ADD CONSTRAINT` 는 기존 행을 검사하지만 기존 행은 전부 첫 항
--   (`'DOWNTREND' <> all(...)`)을 이미 만족한다(옛 CHECK 아래에서 들어온 행이다) — 영구 정지 위험 없음.
--
-- **적용.** 데몬 기동 시 미러의 `ensureSchema` 가 자동 적용한다(exec_sql). 웹 최소 스키마 버전은
--   올리지 않는다(6 유지).
--
-- **멱등.** `drop constraint if exists` → `add constraint` · `on conflict do nothing`.
-- ===========================================================================

alter table public.strategies drop constraint if exists no_downtrend_strategy;

alter table public.strategies add constraint no_downtrend_strategy
  check (
    'DOWNTREND' <> all(allowed_regimes)
    or (strategy_key = 'downtrend-rs-breakout' and allowed_regimes = array['DOWNTREND']::text[])
  );

insert into public.schema_version (version) values (31) on conflict do nothing;

notify pgrst, 'reload schema';
