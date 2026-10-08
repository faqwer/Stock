-- 0025 — daemon_commands.status 에 'expired' 추가 (후보 AZ · docs/WORK-2026-10-08-az-stale-stop-expiry.md)
--
-- **결함.** 0005 는 "재기동 시 backlog 를 첫 tick 에 자동 흡수" 로 설계됐다. 그래서 데몬이 없을 때
--   남은 STOP(대상이 이미 사라진 요청)이 다음 거래일 08:55 자동 START 데몬을 첫 폴링에서 내려
--   그날 손절 감시를 0 으로 만들었다.
--
-- **수정.** 데몬은 자기 기동 시각(가드 SELECT 응답의 서버 `Date`)보다 먼저 요청된 명령을 실행하지
--   않고 `status='expired'` 로 기록한다(`engine/commands.mjs`). 이 파일은 그 값을 CHECK 에 더한다.
--   ⛔ DELETE 로 지우지 않는다(조용한 삭제 금지 · 사용자 판정). ⛔ 0005 파일은 수정하지 않는다
--   (과거 사실 · 0019·0024 규약) — backlog 소비 규칙의 새 소유자는 이 파일과 위 스펙이다.
--
-- **CHECK 를 정의문으로 찾는 이유.** 0005 의 CHECK 는 인라인 무명이라 Postgres 자동 이름
--   (`daemon_commands_status_check`)을 가정할 수 없다. `status` 를 언급하는 CHECK 를 전부 지우고
--   이름 붙은 하나로 다시 만든다(`command` CHECK 는 `status` 를 언급하지 않아 건드리지 않는다).
--   기존 행은 전부 옛 4값 안이라 ADD CONSTRAINT 의 기존 행 검사가 실패하지 않는다.
--
-- **적용.** 데몬 기동 시 미러의 `ensureSchema` 가 자동 적용한다(exec_sql). 웹 최소 스키마 버전은
--   올리지 않는다(6 유지 · 웹은 'expired' 를 몰라도 동작한다).
--
-- **멱등.** 재실행하면 이름 붙은 CHECK 를 지우고 같은 정의로 다시 만든다. `on conflict do nothing`.
-- ===========================================================================

do $$
declare
  c record;
begin
  for c in
    select conname
      from pg_constraint
     where conrelid = 'public.daemon_commands'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%status%'
  loop
    execute format('alter table public.daemon_commands drop constraint %I', c.conname);
  end loop;

  alter table public.daemon_commands
    add constraint daemon_commands_status_check
    check (status in ('pending','claimed','done','failed','expired'));
end $$;

insert into public.schema_version (version) values (25) on conflict do nothing;

notify pgrst, 'reload schema';
