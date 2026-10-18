-- ===========================================================================
-- 0030 — 수수료율 (`settings.commission_pct`) · 후보 CK
--        docs/WORK-2026-10-18-ck-net-pnl-costs.md §2.2
--
-- **왜 필요한가.** 로컬 SSOT 에 `commission_pct` 가 시딩된다(CK §2.3). 미러 투영이 이 키를
--   싣지 못하면 `AU` 동기화(`engine/sync/decide.mjs::roundTripLoss`)가 settings 묶음을 매번
--   `unsyncable` 로 본다 — 웹·두 PC 의 settings 가 굳는다(0027 BY 와 같은 교훈).
--   값은 **표시 전용**이다 — 손익 달력·전략 성과의 순(추정) 계산에만 쓰이고 엔진 소비자는 0 이다.
--
-- **타입 double precision (numeric 금지).** PostgREST 는 numeric 을 문자열로 돌려줄 수 있고, 그러면
--   `sync-state` pull 이 로컬에 문자열을 심어 손상값이 된다. float8 은 JSON 숫자로 온다.
--
-- **default 0.0140527 을 주는 이유.** 기존 행이 시딩 기본값과 같은 값으로 채워져 배포 후 첫
--   `sync-state` 에서 로컬·원격 settings 해시가 같아진다(거짓 충돌 없음). 값 =
--   `scripts/seed-strategies.mjs::COMMISSION_PCT_DEFAULT` = `gui/main/strategyFile.ts` 사본
--   (`G-CK6` 이 3곳 동치를 잰다).
--   `Z-8` 의 "배열 default 금지" 와 충돌하지 않는다 — 이 컬럼은 배열도 FK 대상도 아닌 스칼라이고
--   트리거가 없으며, settings push 는 PATCH 라 INSERT 경로가 없다(0027 과 같은 논거).
--   ⛔ 이 근거를 "배열에도 default 를 줘도 된다" 로 일반화하지 마라(0017·0018 유지).
--
-- **CHECK 제약은 두지 않는다.** 범위 정책은 GUI 저장 검증(`validateCommission`)과 표시층 판독
--   (`readCommissionPct`)이 소유하고 DB 는 판정 원천이 아니다. CHECK 가 있으면 손편집 값이 밀린
--   설치에서 투영이 컬럼을 생략해 settings 가 `unsyncable` 로 번진다.
--
-- **적용.** 데몬 기동 시 미러의 `ensureSchema` 가 자동 적용한다(exec_sql). 웹 최소 스키마 버전은
--   올리지 않는다(6 유지).
--
-- **멱등.** `add column if not exists` · `on conflict do nothing`.
-- ===========================================================================

alter table public.settings
  add column if not exists commission_pct double precision not null default 0.0140527;

insert into public.schema_version (version) values (30) on conflict do nothing;

-- 새 컬럼이 PostgREST 스키마 캐시에 보여야 PATCH 가 PGRST204 없이 나간다.
notify pgrst, 'reload schema';
