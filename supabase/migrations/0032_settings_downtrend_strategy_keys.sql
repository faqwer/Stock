-- ===========================================================================
-- 0032 — 하락장 매핑 (`settings.downtrend_strategy_keys`) · 후보 CN-4
--        docs/WORK-2026-10-20-cn4-downtrend-mapping.md R13
--
-- **왜 필요한가.** 하락장 진입 전략의 켜기·끄기·우선순위가 전략 행 `active` 에서 매핑 배열로 옮겨졌다
--   (로컬 SSOT `state/settings.json`). 미러가 이 키를 원격에 올려야 웹 운용 원칙 카드가 켜짐/꺼짐을 말하고
--   두 PC 동기화(`AU`)가 이 값을 주고받는다.
--
-- **nullable · 기본값 없음.** `null` = "모른다"(0032 직후 아직 안 올림)가 진실이다 — 값은 설치마다 다르다
--   (켜 둔 설치는 `[키]`). 빈 배열 기본값을 주면 켜 둔 설치가 첫 대면 충돌이 되고 웹이 그 사이 *꺼짐*을
--   거짓으로 보인다. 배열 기본값 금지(0017·0018)와도 같은 결이다. 첫 대면은 동기화의 제외·승격 규칙
--   (`engine/sync/decide.mjs` CN-4 R11-2)이 소유한다.
--
-- **검사 제약 없음.** DB 는 판정 원천이 아니다 — 허용 목록 판정은 엔진(`resolveActiveStrategies`)과 GUI
--   저장 경계(`validateMapping`)가 소유한다. 제약이 있으면 손편집 원소 1개가 투영 생략 → settings 묶음
--   동기화 불가로 번진다(0030 머리말과 같은 논거).
--
-- **FK 트리거 없음.** settings 는 drain 맨 앞이라 같은 drain 의 strategies 행보다 먼저 나간다 — 트리거가
--   있으면 새 전략 키를 넣은 첫 push 가 4xx 로 버려진다. ⛔ 0017 의 FK 트리거를 이 컬럼으로 넓히지 마라.
--
-- **적용.** 데몬 기동 시 미러의 `ensureSchema` 가 자동 적용한다(exec_sql). 웹 최소 스키마 버전은
--   올리지 않는다(6 유지). 32 미만 DB 에는 미러가 이 컬럼을 싣지 않는다(`DOWNTREND_MAPPING_SCHEMA_VERSION`).
--
-- **멱등.** `add column if not exists` · `on conflict do nothing`.
-- ===========================================================================

alter table public.settings add column if not exists downtrend_strategy_keys text[];

insert into public.schema_version (version) values (32) on conflict do nothing;

-- 새 컬럼이 PostgREST 스키마 캐시에 보여야 PATCH 가 PGRST204 없이 나간다.
notify pgrst, 'reload schema';
