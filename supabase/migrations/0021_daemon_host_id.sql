-- 0021 — 하트비트의 PC 식별자 (후보 BB · docs/WORK-2026-09-25-bb-cross-pc-daemon-guard.md)
--
-- 계좌 잠금은 PC 로컬 임시 폴더라 **다른 PC** 의 데몬을 못 본다. 데몬이 부팅할 때 이 컬럼으로
-- "살아 있는 원격 데몬이 다른 PC 것인가" 를 판정하고, 조건부 PATCH 로 행을 claim 한다.
-- 값은 `%LOCALAPPDATA%\StockDaemonHost\host-id` 의 UUID(같은 PC 의 설치본·리포 = 같은 값).
--
-- ⛔ not null · default · check 금지 — 기존 행 검사로 스키마 버전이 멈출 수 있다(0018 유지 선례).
-- ⛔ replica identity full · 인덱스·제약 추가 금지.
-- **`VITE_APP_MIN_SCHEMA_VERSION` 은 올리지 않는다**(6 유지 · 웹은 이 컬럼을 읽지 않는다).

alter table public.daemon_heartbeat
  add column if not exists host_id text;

comment on column public.daemon_heartbeat.host_id is
  '데몬을 띄운 PC(Windows 사용자)의 무작위 UUID. 다른 PC 데몬 기동 차단 판정용(후보 BB).';

insert into public.schema_version (version) values (21) on conflict do nothing;

notify pgrst, 'reload schema';
