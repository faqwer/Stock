-- 0024 — v8(미기동) 경보에 15:30 상한 (후보 BV · 2026-10-06 사용자 관측)
--
-- **결함.** 0008 의 v8 조건은 `v_hhmm >= 915` 하한만 있었다. 데몬은 15:40 에 스스로 정상 종료
--   (`running=false`)하므로, 실거래 보유가 있는 거래일마다 장 마감 직후 *"09:15 이 지났는데 데몬이
--   안 켜져 있습니다"* 거짓 경보가 1건 나갔다(사용자 확인: 9/30 이후 매 거래일). 같은 날 조건이 한 번
--   풀렸다 다시 서면(원격 positions 정리·동기화) 사이클 리셋으로 **자정까지 반복**된다(10-06 16:39 재발).
--   거짓 경보는 진짜 경보를 죽인다 — v7 원본이 "정상 종료는 경보하지 않는다" 로 설계된 것과 같은 축이다.
--
-- **수정.** v8 조건에 `v_hhmm < 1530` 하나를 더한다. 15:30 은 손절 감시가 도는 마지막 시각이다
--   (`daemon.mjs::maybeHoldingPass` 는 REGULAR·POST_AUCTION 에서만 돈다) — 그 뒤 미기동은 잃는 감시가 0.
--   15:30 이후엔 어느 조건도 서지 않으므로 기존 리셋 경로가 `stale_alerted_at` 을 비워 다음 날 다시 울린다.
--   v7(running=true · stale)은 **무변경**이다 — 장후에 데몬이 뜬 채 죽은 것은 여전히 사고다.
--
-- **이 파일이 `check_daemon_alive()` 의 새 소유자다.** 본문은 0008 의 것을 그대로 옮기고 위 한 줄과
--   주석 4) 만 바꿨다. ⛔ **0008 파일은 수정하지 않는다**(과거 사실 · 0019 와 같은 규약). 다음에 이 함수를
--   고치는 마이그레이션은 0008 이 아니라 **이 파일**에서 본문을 옮긴다.
--
-- **적용.** 데몬 기동 시 미러의 `ensureSchema` 가 자동 적용한다(exec_sql). 웹 최소 스키마 버전은
--   올리지 않는다(6 유지 · 웹은 이 함수를 모른다).
--
-- **멱등.** `create or replace function` · `on conflict do nothing`. 재실행 안전.
-- ===========================================================================

-- 감시 함수 — 0008 본문 + v8 15:30 상한 (후보 BV)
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
  v_last_seen      timestamptz;
  v_running        boolean;
  v_dry_run        boolean;
  v_alerted        timestamptz;
  v_is_trading_day boolean;
  v_url            text;
  v_key            text;
  v_minutes        int;
  v_pos_count      int;
  v_now_kst        timestamptz := now() at time zone 'Asia/Seoul';
  v_dow            int;
  v_hhmm           int;
begin
  -- 관측 흔적을 먼저 남긴다 — 아래 어느 경로로 빠져나가도 "감시자가 돌고 있다"는 사실은
  -- 기록된다. 행이 없으면(데몬을 한 번도 안 띄운 프로젝트) 여기서 끝난다.
  update public.daemon_heartbeat
     set last_alive_check_at = now()
   where id = 1
  returning last_seen_at, running, dry_run, stale_alerted_at, is_trading_day
    into v_last_seen, v_running, v_dry_run, v_alerted, v_is_trading_day;

  if not found or v_last_seen is null then return; end if;

  -- =========================================================================
  -- v7 경로: 응답 없음 (running=true · not dry_run · 하트비트 stale)
  --
  -- 여기가 가장 급한 사고다 — 데몬은 뜬 채로 죽었고 손절 감시가 진행 중 멈춘 상태다.
  -- =========================================================================
  if v_running is true
     and v_dry_run is not true
     and now() - v_last_seen > make_interval(secs => public.watchdog_stale_threshold_sec())
  then
    -- claim 이 곧 중복 방지다 — 두 세션이 동시에 들어와도 UPDATE 는 하나만 1행을 잡는다.
    update public.daemon_heartbeat
       set stale_alerted_at = now()
     where id = 1 and stale_alerted_at is null;
    if not found then return; end if;

    v_url := public.watchdog_secret('WATCHDOG_FUNCTION_URL');
    v_key := public.watchdog_secret('WATCHDOG_INVOKE_KEY');
    if v_url is null or v_key is null then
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
    return;
  end if;

  -- =========================================================================
  -- v8 경로: 미기동 (v7 관례 게이트를 통과한 경로에서만 평가)
  --
  -- v7 이 경보하지 않는 상태 (running=false · dry_run · 신선한 하트비트) 에서, 다음이 모두
  -- 참이면 "PC 를 안 켰다" 로 판정한다:
  --
  --   1) 주말이 아니다 (SQL 이 직접 판정 — §③-1-a alert fatigue 방어)
  --   2) 하트비트의 is_trading_day = true (공휴일 판정 — 하트비트에 실려 온 값)
  --   3) 드라이런 하트비트가 아니다 (§③-4 v7 과 통일)
  --   4) 현재 KST 09:15 <= 시각 < 15:30 (§③-2 하한 · 상한은 0024 — 장 마감 뒤 정상 종료를 미기동으로 오인하지 않는다)
  --   5) 실거래 포지션이 있다 (§③-3 — 잃을 것이 없으면 알리지 않는다)
  --   6) stale_alerted_at is null (한 사이클 1회 · v7 과 상태 기계 공유)
  -- =========================================================================
  v_dow  := extract(dow from v_now_kst)::int;
  v_hhmm := (extract(hour from v_now_kst) * 100 + extract(minute from v_now_kst))::int;

  if v_running is not true
     and v_dow between 1 and 5
     and v_is_trading_day is true
     and v_dry_run is not true
     and v_hhmm >= 915
     and v_hhmm < 1530 -- 0024 · 정규장 종료 뒤 미기동은 잃는 감시가 0 이다
  then
    -- 포지션 조회는 조건 뒤에 둔다 — 위 4개가 하나라도 실패하면 count(*) 자체를 안 돈다.
    select count(*) into v_pos_count from public.positions where dry_run = false;
    if v_pos_count > 0 then
      -- claim (v7 과 같은 단일 UPDATE — 동시 실행에서도 한 번만 잡힌다)
      update public.daemon_heartbeat
         set stale_alerted_at = now()
       where id = 1 and stale_alerted_at is null;
      if not found then return; end if;

      v_url := public.watchdog_secret('WATCHDOG_FUNCTION_URL');
      v_key := public.watchdog_secret('WATCHDOG_INVOKE_KEY');
      if v_url is null or v_key is null then
        update public.daemon_heartbeat set stale_alerted_at = null where id = 1;
        return;
      end if;

      perform net.http_post(
        url     := v_url,
        body    := jsonb_build_object(
                     'text', format(
                       '[자동매매] 데몬 미기동 — 보유 포지션 %s종%s09:15 이 지났는데 데몬이 안 켜져 있습니다. 손절·익절 감시가 없습니다.',
                       v_pos_count, chr(10))),
        headers := jsonb_build_object(
                     'Content-Type', 'application/json',
                     'Authorization', 'Bearer ' || v_key)
      );
      return;
    end if;
  end if;

  -- =========================================================================
  -- 어느 경보 조건에도 해당하지 않는다 — 리셋해 다음 사고에 다시 울리게 한다.
  -- =========================================================================
  if v_alerted is not null then
    update public.daemon_heartbeat set stale_alerted_at = null where id = 1;
  end if;
end;
$fn$;

revoke all on function public.check_daemon_alive() from public;
revoke all on function public.check_daemon_alive() from anon;
revoke all on function public.check_daemon_alive() from authenticated;
revoke all on function public.check_daemon_alive() from service_role;

insert into public.schema_version (version) values (24) on conflict do nothing;

notify pgrst, 'reload schema';
