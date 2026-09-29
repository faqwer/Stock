-- 0022 — 포지션·국면 무손실 문서 (후보 AU-3 · docs/WORK-2026-09-25-au-bidirectional-sync.md R3-1)
--
-- 동기화(scripts/sync-state.mjs)가 원격 → 로컬 방향으로 포지션·국면을 받으려면 원격이 로컬을
-- **무손실로** 표현해야 한다. 행 컬럼은 손실 투영이다(stopLoss.pct · eodExit · pendingOrder 객체 등을
-- 버린다 · 스펙 §1 #4·#5). 그래서 로컬 객체 전체를 그대로 싣는 컬럼 둘을 더한다.
--   positions.doc          — 로컬 포지션 객체 전체(jsonb). 비어 있는 행 = 구 빌드 데몬이 push → 동기화 불가.
--   regime.hysteresis_base — decide-regime 의 다음 날 판정 입력. 비어 있으면 그 행은 받지 않는다.
--
-- 제약·기본값·인덱스를 두지 않는다(0018 유지 선례 — 기존 행 검사로 스키마 버전이 멈출 수 있다).
-- Realtime 복제 설정도 건드리지 않는다(positions 삭제 유출 조항).
-- 웹 최소 스키마 버전은 올리지 않는다(6 유지 · 웹은 두 컬럼을 읽지 않는다).

alter table public.positions
  add column if not exists doc jsonb;

alter table public.regime
  add column if not exists hysteresis_base text;

comment on column public.positions.doc is
  '로컬 포지션 객체 전체(무손실). 장전·장후 상태 동기화의 원격→로컬 원천(후보 AU-3).';
comment on column public.regime.hysteresis_base is
  '국면 판정의 히스테리시스 기준(로컬 hysteresisBase). 동기화 무손실 조건(후보 AU-3).';

insert into public.schema_version (version) values (22) on conflict do nothing;

notify pgrst, 'reload schema';
