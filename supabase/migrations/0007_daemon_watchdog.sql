-- ===========================================================================
-- 0007 — 클라우드 감시자 (능동 경보)
--        docs/WORK-2026-08-17-stage-5-failure-defense.md §④ S2 · §③-4
--        docs/SystemDesign.md §9.1 (PC 가 꺼지면 손절이 안 걸린다) · §11-4
--
-- **무엇을 하는가.**
--   `pg_cron` 이 1분마다 `check_daemon_alive()` 를 돌린다. `daemon_heartbeat.last_seen_at`
--   이 5분 넘게 멈춰 있고 데몬이 **정상 종료가 아니면**(running = true) `pg_net` 으로
--   Edge Function 을 때리고, Edge Function 이 카카오톡으로 알린다.
--
--   데몬이 죽었는데 데몬이 알릴 수는 없다 — 그래서 감시자는 DB 안에 있다. 외부 인프라·유료
--   티어 없음(제0원칙).
--
-- **왜 Edge Function 을 경유하나 (§③-4 · S1 ⑧-4 실측).**
--   `net.http_post` 는 body 를 jsonb 로만 받고 Content-Type 을 application/json 으로 강제한다.
--   카카오 send API 는 application/x-www-form-urlencoded + `template_object=<url-encoded JSON>`
--   을 요구한다. 두 요구가 정합하지 않아 form-encoded 변환 계층이 필수다.
--
-- **경보 폭주 방지 (§0 불변식 4).**
--   `stale_alerted_at` 이 상태 기계다. stale 사이클당 정확히 1회 발송하고, 하트비트가
--   돌아오거나 데몬이 정상 종료로 표시되면 null 로 리셋해 다음 사고에 다시 울린다.
--   claim 은 `where ... and stale_alerted_at is null` 단일 UPDATE 라 동시 실행(수동 호출 +
--   크론)에도 이중 경보가 나지 않는다.
--
--   ★ **발송 실패 재시도는 하지 않는다.** `net.http_post` 는 요청을 큐에 넣고 즉시 돌아오므로
--     감시 함수는 그 자리에서 성공·실패를 알 수 없다. 실패를 추적해 되돌리려면 request_id 를
--     보관하고 다음 주기에 `net._http_response` 를 조회해야 하는데, 그 경로는 카톡 API 가 계속
--     실패할 때 매 분 재발송하는 폭주로 이어진다(불변식 4 위반). 한 사이클 1회로 고정한다 —
--     실패 흔적은 `net._http_response` 에 남고 `watchdog_status()` 가 확인 지점을 가리킨다.
--
-- **정상 종료를 경보하지 않는 이유 (스펙에 없던 추가 방어).**
--   데몬은 15:40 에 스스로 멈추고 `running = false` 하트비트를 마지막으로 찍는다. running 을
--   안 보면 **매일 장 마감 5분 뒤 카톡이 온다** — 오경보 하나로 채널 전체가 무시된다.
--   크래시·정전은 running = true 인 채로 멈추므로 이 가드는 진짜 사고를 가리지 않는다.
--
-- **시크릿.**
--   카톡 자격·호출 키는 Vault 에 있다(§0 불변식 11). 이 파일에는 값이 없다 — 값은 데몬이
--   `.env`(SSOT)에서 읽어 `watchdog_set_secret()` 으로 채운다. 그래서 이 파일은 모든
--   사용자에게 동일하다.
--
-- **롤백 (감시자만 끄기 · 스키마는 그대로 둬도 무해).**
--   select cron.unschedule('daemon-alive-check');
--   drop function if exists public.check_daemon_alive();
--
-- **멱등.** 재실행 안전 — add column if not exists · create or replace · cron.schedule 은
--   같은 jobname 을 갱신한다.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. 상태 기계 컬럼
-- ---------------------------------------------------------------------------
--
-- ★ 데몬은 이 두 컬럼을 **읽지도 쓰지도 않는다.** `engine/mirror/map.mjs` 의 heartbeatRow 가
--   화이트리스트라 upsert payload 에 들어가지 않는다 — 들어가면 매 30초 stale_alerted_at 이
--   지워져 상태 기계가 무력화되고 경보가 매 분 나간다(scripts/test-supabase-mirror.mjs 가
--   이 축을 회귀로 잡는다).
alter table public.daemon_heartbeat
  add column if not exists stale_alerted_at    timestamptz,  -- 이번 stale 사이클의 경보 발송 시각
  add column if not exists last_alive_check_at timestamptz;  -- 감시자가 마지막으로 살펴본 시각(관측용)

-- ---------------------------------------------------------------------------
-- 2. 임계값 SSOT
-- ---------------------------------------------------------------------------
--
-- N = 5분 (§0 불변식 9). 웹 배너는 60초(즉시 반응), 카톡은 5분(화면을 안 볼 때의 백업).
-- 판정 함수와 상태 조회가 같은 값을 봐야 하므로 상수를 함수 하나로 둔다.
create or replace function public.watchdog_stale_threshold_sec()
returns int language sql immutable set search_path = pg_temp as $fn$ select 300 $fn$;

-- ---------------------------------------------------------------------------
-- 3. Vault 접근 — 허용 목록으로 좁힌 통로
-- ---------------------------------------------------------------------------
--
-- 이름을 자유롭게 받으면 이 함수가 "아무 시크릿이나 꺼내는 통로"가 된다. 감시자가 실제로
-- 필요한 세 개만 허용한다. **어느 롤에도 EXECUTE 를 주지 않는다** — 내부 호출 전용이며,
-- security definer 함수 안에서는 소유자 권한으로 해석되므로 grant 없이 동작한다.
create or replace function public.watchdog_secret(p_name text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare v_value text;
begin
  if p_name not in ('WATCHDOG_FUNCTION_URL', 'WATCHDOG_INVOKE_KEY', 'KAKAO_ACCESS_TOKEN') then
    raise exception 'watchdog_secret: 허용되지 않은 이름';
  end if;
  select decrypted_secret into v_value from vault.decrypted_secrets where name = p_name limit 1;
  return v_value;
end;
$fn$;

revoke all on function public.watchdog_secret(text) from public;
revoke all on function public.watchdog_secret(text) from anon;
revoke all on function public.watchdog_secret(text) from authenticated;
revoke all on function public.watchdog_secret(text) from service_role;

-- 데몬이 `.env` 값을 Vault 로 밀어넣는 통로 (engine/mirror/watchdog.mjs).
-- 사람이 SQL Editor 에서 손으로 시크릿을 만들 필요가 없다 — `.env` 가 SSOT 로 남는다.
create or replace function public.watchdog_set_secret(p_name text, p_value text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare v_id uuid;
begin
  if p_name not in ('WATCHDOG_FUNCTION_URL', 'WATCHDOG_INVOKE_KEY', 'KAKAO_ACCESS_TOKEN') then
    raise exception 'watchdog_set_secret: 허용되지 않은 이름';
  end if;
  if p_value is null or length(p_value) = 0 then
    raise exception 'watchdog_set_secret: 빈 값은 저장하지 않는다';
  end if;

  -- select → create 사이가 비원자다. 데몬 부팅과 selftest 절 [8] 이 겹치면 둘 다 v_id=null
  -- 을 보고 vault.secrets 의 이름 UNIQUE 에서 한쪽이 실패한다. 다음 부팅에 자가 복구되지만
  -- selftest 는 ✗ 로 뜬다 — 잡아서 update 로 접는다.
  select id into v_id from vault.secrets where name = p_name limit 1;
  if v_id is null then
    begin
      perform vault.create_secret(p_value, p_name, 'stock watchdog (단계 5)');
    exception when unique_violation then
      select id into v_id from vault.secrets where name = p_name limit 1;
      if v_id is not null then perform vault.update_secret(v_id, p_value); end if;
    end;
  else
    perform vault.update_secret(v_id, p_value);
  end if;
end;
$fn$;

revoke all on function public.watchdog_set_secret(text, text) from public;
revoke all on function public.watchdog_set_secret(text, text) from anon;
revoke all on function public.watchdog_set_secret(text, text) from authenticated;
grant execute on function public.watchdog_set_secret(text, text) to service_role;

-- Edge Function 이 카톡 access_token 을 꺼내는 통로. **이 하나만** 노출한다 —
-- URL·호출 키는 Edge Function 이 알 이유가 없다(그쪽에서 오는 값이다).
create or replace function public.watchdog_kakao_token()
returns text
language sql
security definer
set search_path = public, pg_temp
as $fn$ select public.watchdog_secret('KAKAO_ACCESS_TOKEN') $fn$;

revoke all on function public.watchdog_kakao_token() from public;
revoke all on function public.watchdog_kakao_token() from anon;
revoke all on function public.watchdog_kakao_token() from authenticated;
grant execute on function public.watchdog_kakao_token() to service_role;

-- ---------------------------------------------------------------------------
-- 4. 감시 함수
-- ---------------------------------------------------------------------------
--
-- ★ **어느 롤에도 EXECUTE 를 주지 않는다.** `pg_cron` 은 잡 소유자(postgres) 권한으로
--   실행하므로 grant 가 필요 없고, grant 하는 순간 "카톡을 발송시키는 RPC"가 생긴다.
create or replace function public.check_daemon_alive()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_last_seen timestamptz;
  v_running   boolean;
  v_dry_run   boolean;
  v_alerted   timestamptz;
  v_url       text;
  v_key       text;
  v_minutes   int;
begin
  -- 관측 흔적을 먼저 남긴다 — 아래 어느 경로로 빠져나가도 "감시자가 돌고 있다"는 사실은
  -- 기록된다. 행이 없으면(데몬을 한 번도 안 띄운 프로젝트) 여기서 끝난다.
  update public.daemon_heartbeat
     set last_alive_check_at = now()
   where id = 1
  returning last_seen_at, running, dry_run, stale_alerted_at
    into v_last_seen, v_running, v_dry_run, v_alerted;

  if not found or v_last_seen is null then return; end if;

  -- 다음 중 하나면 경보 대상이 아니다 — 경보 상태를 해제하고 끝낸다.
  --   1) 정상 종료 (running = false)
  --   2) 하트비트가 아직 살아 있음
  --   3) **드라이런 데몬** — 주문을 내지 않으므로 죽어도 손절이 멈출 포지션이 없다.
  --      이걸 안 보면 개발 중 드라이런을 띄웠다 끌 때마다 "손절·익절 감시가 멈춰 있을 수
  --      있습니다" 가 나간다(실거래와 하트비트 행 id=1 을 공유한다).
  if v_running is not true
     or v_dry_run is true
     or now() - v_last_seen <= make_interval(secs => public.watchdog_stale_threshold_sec())
  then
    if v_alerted is not null then
      update public.daemon_heartbeat set stale_alerted_at = null where id = 1;
    end if;
    return;
  end if;

  -- 여기부터 stale. **claim 이 곧 중복 방지다** — 두 세션이 동시에 들어와도 UPDATE 는
  -- 하나만 1행을 잡는다.
  update public.daemon_heartbeat
     set stale_alerted_at = now()
   where id = 1 and stale_alerted_at is null;
  if not found then return; end if;

  v_url := public.watchdog_secret('WATCHDOG_FUNCTION_URL');
  v_key := public.watchdog_secret('WATCHDOG_INVOKE_KEY');
  if v_url is null or v_key is null then
    -- 감시자는 켜졌는데 발송 채널이 아직 설정되지 않았다(데몬을 v7 이후 한 번도 안 띄웠거나
    -- WATCHDOG_INVOKE_KEY 미설정). claim 을 되돌려 설정이 끝난 뒤 첫 주기에 울리게 한다.
    update public.daemon_heartbeat set stale_alerted_at = null where id = 1;
    return;
  end if;

  v_minutes := floor(extract(epoch from (now() - v_last_seen)) / 60);
  perform net.http_post(
    url     := v_url,
    body    := jsonb_build_object(
                 'text', format(
                   '[자동매매] 데몬 응답 없음 — 마지막 신호 %s분 전%s손절·익절 감시가 멈춰 있을 수 있습니다. PC 를 확인하세요.',
                   v_minutes, chr(10))),
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'Authorization', 'Bearer ' || v_key)
  );
end;
$fn$;

revoke all on function public.check_daemon_alive() from public;
revoke all on function public.check_daemon_alive() from anon;
revoke all on function public.check_daemon_alive() from authenticated;
revoke all on function public.check_daemon_alive() from service_role;

-- ---------------------------------------------------------------------------
-- 5. 상태 조회 (scripts/supabase-selftest.mjs 절 [8] 전용)
-- ---------------------------------------------------------------------------
--
-- **값은 절대 반환하지 않는다** — 시크릿은 이름 목록만 준다. 0004 의
-- realtime_publication_status() 와 같은 자리의 함수다: "추정을 조회로 바꾼다".
create or replace function public.watchdog_status()
returns json
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_cron     boolean := exists (select 1 from pg_extension where extname = 'pg_cron');
  v_net      boolean := exists (select 1 from pg_extension where extname = 'pg_net');
  v_job      boolean := false;
  v_schedule text;
  v_active   boolean;
begin
  if v_cron then
    -- cron 스키마 접근이 막힌 경우까지 "확인 불가"로 접지 않고 false 로 답한다.
    begin
      select true, schedule, active into v_job, v_schedule, v_active
        from cron.job where jobname = 'daemon-alive-check' limit 1;
    exception when others then
      v_job := false;
    end;
  end if;

  return json_build_object(
    'pg_cron', v_cron,
    'pg_net', v_net,
    'job_scheduled', coalesce(v_job, false),
    'job_schedule', v_schedule,
    'job_active', v_active,
    'stale_threshold_sec', public.watchdog_stale_threshold_sec(),
    -- 이름만. `vault.secrets` 를 읽어 복호화조차 하지 않는다.
    'secret_names', (
      select coalesce(json_agg(name order by name), '[]'::json)
        from vault.secrets
       where name in ('WATCHDOG_FUNCTION_URL', 'WATCHDOG_INVOKE_KEY', 'KAKAO_ACCESS_TOKEN')),
    'last_alive_check_at', (select last_alive_check_at from public.daemon_heartbeat where id = 1),
    'stale_alerted_at',    (select stale_alerted_at    from public.daemon_heartbeat where id = 1),
    'last_seen_at',        (select last_seen_at        from public.daemon_heartbeat where id = 1),
    'running',             (select running             from public.daemon_heartbeat where id = 1)
  );
end;
$fn$;

revoke all on function public.watchdog_status() from public;
revoke all on function public.watchdog_status() from anon;
revoke all on function public.watchdog_status() from authenticated;
grant execute on function public.watchdog_status() to service_role;

-- ---------------------------------------------------------------------------
-- 6. 크론 등록
-- ---------------------------------------------------------------------------
--
-- ★ **확장이 없어도 마이그레이션은 통과해야 한다.** 이 파일은 모든 사용자에게 적용된다 —
--   감시자를 안 쓰는 프로젝트(pg_cron 미활성)에서 여기가 던지면 v7 전체가 롤백되고,
--   `engine/mirror/schema.mjs` 가 매 부팅마다 같은 실패를 반복한다. 확장 활성화는 사용자가
--   대시보드에서 하는 일이고(Database → Extensions), 안 했으면 감시자만 조용히 꺼진다.
do $mig$
begin
  -- ★ **둘 다** 봐야 한다. pg_cron 만 켜고 pg_net 이 꺼진 프로젝트에 크론을 걸면
  --   check_daemon_alive() 가 매 분 `schema "net" does not exist` 로 예외→롤백을 반복하고,
  --   last_alive_check_at 도 전진하지 않아 selftest 가 "아직 한 번도 돌지 않았습니다" 로 오진한다.
  if not exists (select 1 from pg_extension where extname = 'pg_cron')
     or not exists (select 1 from pg_extension where extname = 'pg_net') then
    raise notice 'pg_cron·pg_net 중 하나가 미활성 — 감시자를 등록하지 않았습니다. 대시보드 → Database → Extensions 에서 둘 다 켜고 데몬을 다시 띄우세요.';
    return;
  end if;
  -- 같은 jobname 이면 갱신된다(멱등).
  perform cron.schedule('daemon-alive-check', '* * * * *', 'select public.check_daemon_alive()');
  raise notice 'daemon-alive-check 크론 등록 완료 (1분 주기)';
exception when others then
  raise notice '크론 등록 실패 — 감시자 비활성 (마이그레이션은 계속): %', sqlerrm;
end;
$mig$;

insert into public.schema_version (version) values (7) on conflict do nothing;

notify pgrst, 'reload schema';
