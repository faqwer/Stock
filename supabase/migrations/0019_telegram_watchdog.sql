-- ===========================================================================
-- 0019 — 감시자 경보 채널을 카카오톡 → 텔레그램으로 교체 (후보 `AK` TG2)
--        docs/WORK-2026-09-21-ak-telegram-notify.md §5.3
--
-- **무엇을 바꾸나.**
--   Vault 허용 목록에서 `KAKAO_ACCESS_TOKEN` 을 빼고 `TELEGRAM_BOT_TOKEN`·`TELEGRAM_CHAT_ID`
--   를 넣는다. Edge Function 이 꺼내 쓰던 `watchdog_kakao_token()` 은 사라지고
--   `watchdog_telegram_config()` 가 그 자리를 대신한다.
--
-- **왜 바꾸나 (이 전환의 핵심 근거).**
--   카카오 access_token 은 **6시간짜리**였고 **갱신 주체가 데몬**이었다. 즉 데몬이 6시간 넘게
--   죽어 있으면 Vault 토큰이 만료돼 **감시자까지 벙어리**가 된다 — 경보 장치의 유효 시간이
--   사고 지속 시간에 반비례했다(밤사이 PC 가 꺼졌다면 아침에는 이미 침묵). 텔레그램 봇
--   토큰은 **만료가 없어** 그 결함이 통째로 사라진다.
--
-- ⛔ **`check_daemon_alive()` 를 건드리지 않는다.** 그 함수의 소유자는 `0008` 이고, 그것이 쓰는
--    이름 둘(`WATCHDOG_FUNCTION_URL`·`WATCHDOG_INVOKE_KEY`)은 그대로 살아 있다.
--    본문을 여기 복사하면 두 벌이 되는 순간 드리프트가 시작된다.
--
-- ⛔ **`0007`·`0008` 파일 자체는 수정하지 않는다** — 기존 마이그레이션은 과거 사실이다.
--    이 파일이 `create or replace` 로 얹는다.
--
-- **멱등.** `create or replace function` · `drop function if exists` ·
--   `delete ... where name in` · `on conflict do nothing`. 재실행 안전.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. Vault 접근 — 허용 목록 교체
-- ---------------------------------------------------------------------------
--
-- 이름을 자유롭게 받으면 이 함수가 "아무 시크릿이나 꺼내는 통로"가 된다. 감시자가 실제로
-- 필요한 네 개만 허용한다. **어느 롤에도 EXECUTE 를 주지 않는다** — 내부 호출 전용이며,
-- security definer 함수 안에서는 소유자 권한으로 해석되므로 grant 없이 동작한다.
create or replace function public.watchdog_secret(p_name text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare v_value text;
begin
  if p_name not in ('WATCHDOG_FUNCTION_URL', 'WATCHDOG_INVOKE_KEY', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID') then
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

-- ---------------------------------------------------------------------------
-- 2. 데몬이 `.env` 값을 밀어넣는 통로 — 같은 허용 목록
-- ---------------------------------------------------------------------------
--
-- ★ 이름 집합이 `engine/mirror/watchdog.mjs` 가 push 하는 4종과 **정확히 같아야 한다.**
--   갈라지면 여기서 예외가 나고 감시자가 **조용히** 죽는다(`G-TG9` 가 그 드리프트를 잰다).
create or replace function public.watchdog_set_secret(p_name text, p_value text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare v_id uuid;
begin
  if p_name not in ('WATCHDOG_FUNCTION_URL', 'WATCHDOG_INVOKE_KEY', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID') then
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

-- ---------------------------------------------------------------------------
-- 3. Edge Function 이 텔레그램 자격을 꺼내는 통로
-- ---------------------------------------------------------------------------
--
-- **이 둘만** 노출한다 — 함수 주소·호출 키는 Edge Function 이 알 이유가 없다(그쪽에서 오는
-- 값이다 · `0007` 의 판단 유지). 봇 토큰과 chat_id 는 **한 번에** 준다: 둘 중 하나만 있으면
-- 발송이 불가능하므로 호출을 쪼갤 이유가 없다.
create or replace function public.watchdog_telegram_config()
returns json
language sql
security definer
set search_path = public, pg_temp
as $fn$
  select json_build_object(
    'bot_token', public.watchdog_secret('TELEGRAM_BOT_TOKEN'),
    'chat_id',   public.watchdog_secret('TELEGRAM_CHAT_ID'))
$fn$;

revoke all on function public.watchdog_telegram_config() from public;
revoke all on function public.watchdog_telegram_config() from anon;
revoke all on function public.watchdog_telegram_config() from authenticated;
grant execute on function public.watchdog_telegram_config() to service_role;

-- 카카오 통로는 사라진다. 남겨 두면 다음 세션이 그것을 살아 있는 경로로 읽는다.
drop function if exists public.watchdog_kakao_token();

-- ---------------------------------------------------------------------------
-- 4. 상태 조회 — 시크릿 이름 목록 교체
-- ---------------------------------------------------------------------------
--
-- **값은 절대 반환하지 않는다** — 시크릿은 이름 목록만 준다(`scripts/supabase-selftest.mjs`
-- 절 [8] 이 4종 등록 여부를 이걸로 잰다).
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
       where name in ('WATCHDOG_FUNCTION_URL', 'WATCHDOG_INVOKE_KEY', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID')),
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
-- 5. Vault 정리
-- ---------------------------------------------------------------------------
--
-- · `KAKAO_ACCESS_TOKEN` 은 **죽은 자격증명**이다(최대 6시간짜리 + refresh 불가). 남겨 두면
--   selftest·상태 조회가 못 보는 유령 행으로 남는다.
-- · 나머지 둘은 **같은 부팅의 `configureWatchdog` 가 즉시 다시 채운다** —
--   `engine/mirror/index.mjs` 에서 `ensureSchema` 가 `configureWatchdog` 보다 **앞에서** 돈다
--   (2026-09-21 실측). 텔레그램 자격이 없으면 다시 채워지지 않는 것이 **의도한 fail-closed**
--   다: URL·KEY 만 살아 있으면 `check_daemon_alive()` 가 stale 을 claim 한 뒤 발송에 실패해
--   **그 사이클 경보가 영영 유실된다**(`0007:207-212` 의 claim 되돌리기가 정답 경로다).
--
-- ★ **던지면 안 된다.** Vault 권한이 없는 프로젝트에서 여기가 예외를 내면 0019 전체가
--   롤백되고 `engine/mirror/schema.mjs` 가 매 부팅 같은 실패를 반복한다 —
--   **스키마 버전이 영구히 멈춘다.** `0007` 의 크론 등록 블록과 같은 패턴으로 notice 에 접는다.
do $mig$
begin
  delete from vault.secrets
   where name in ('KAKAO_ACCESS_TOKEN', 'WATCHDOG_FUNCTION_URL', 'WATCHDOG_INVOKE_KEY');
  raise notice 'Vault 감시자 시크릿 정리 완료 — 데몬이 이번 부팅에서 4종을 다시 채웁니다.';
exception when others then
  raise notice 'Vault 정리 실패 — 마이그레이션은 계속합니다: %', sqlerrm;
end;
$mig$;

insert into public.schema_version (version) values (19) on conflict do nothing;

notify pgrst, 'reload schema';
