-- ===========================================================================
-- 0029 — 클라우드 감시자 텔레그램 문구 가독성 (후보 BK-3)
--        docs/WORK-2026-10-13-bk-telegram-readability.md §3.6 · §4 · §8 BK-3 · §9 Q2
--
-- **왜.** 데몬 사망(v7)·미기동(v8)은 손절 감시 0 이라 가장 급한 경보인데, BK-1·BK-2 뒤에도 이 두
--   문구만 옛 형식(대괄호 머리말 접두 ·등급 이모지 없음 · 영향·행동이 한 문장에 접힘)으로 남았다.
--   대화방 이름이 이미 봇이라 접두는 정보 0 이고 잠금화면 첫 줄 9자를 먹는다(Q2).
--
-- **무엇을 바꿨나 — 두 `format(...)` 호출(발송 본문)만.** 1줄 🚨 무엇 — 핵심 · 2줄 영향 + 출처
--   `(클라우드 감시자)` · 3줄 → 행동 · 빈 줄 · 꼬리 `MM-DD HH:MM · 모드`. 꼬리 시각은 기존
--   `v_now_kst`(KST 벽시계 — v8 판정과 같은 값) · 모드는 하트비트 행의 `mode`(paper/live 외는
--   `모드 미확인` — 추측으로 모의투자를 적지 않는다 · v8 은 오늘 데몬이 안 뜬 경로라 **마지막 세션의
--   모드**다). `테스트` 는 없다(두 경로 다 dry_run 하트비트를
--   보지 않는다). v8 의 임계 시각은 현행처럼 `v_th` 에서 파생한다(리터럴 사본 0 · G-AN1).
--
-- ⛔ **그 밖은 0026 본문 그대로다** — v7 → v8 평가 순서 · `stale_alerted_at` 조건부 claim 과 시크릿
--   부재 시 되돌리기(AK · G-TG7) · v8 하한(`watchdog_not_started_hhmm()`)·상한 1530(0024 · BV) ·
--   실거래 포지션 조건 · 리셋 경로 · revoke. 임계 함수도 G-AN1(최종 정의 파일 = 임계 함수 파일)을
--   위해 같은 값으로 함께 옮긴다. 비문구 diff 0 은 test-supabase-mirror 축 8 이 잰다.
--   ⛔ **0026 은 수정하지 않는다**(과거 사실). 다음에 이 함수를 고치는 마이그레이션은 **이 파일**에서
--   본문을 옮긴다.
--
-- **적용.** 데몬 기동 시 미러의 `ensureSchema` 가 자동 적용한다(exec_sql). 적용 전까지 감시자는 옛
--   문구로 그대로 돈다(기능 영향 0). 웹 최소 스키마 버전은 올리지 않는다(6 유지).
--
-- **멱등.** `create or replace function` · `on conflict do nothing`. 재실행 안전.
-- ===========================================================================

-- 임계 상수 — v7 의 `watchdog_stale_threshold_sec()`(0007) 과 같은 형식. 원천은 위 TS 상수 · 잠금은 G-AN1.
create or replace function public.watchdog_not_started_hhmm()
returns int language sql immutable set search_path = pg_temp as $fn$ select 925 $fn$;

-- 감시 함수 — 0024 본문 + v8 하한을 임계 함수에서 파생 (후보 AN)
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
  v_th             int;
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
                     '🚨 데몬 응답 없음 — 마지막 신호 %1$s분 전%2$s손절·익절 감시가 멈췄을 수 있습니다 (클라우드 감시자)%2$s→ PC 를 확인하세요%2$s%2$s%3$s · %4$s',
                     v_minutes, chr(10), to_char(v_now_kst, 'MM-DD HH24:MI'),
                     case (select h.mode from public.daemon_heartbeat h where h.id = 1) when 'live' then '⚠️ 실투자' when 'paper' then '모의투자' else '모드 미확인' end)),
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
  --   4) 현재 KST 임계(watchdog_not_started_hhmm · 0026) <= 시각 < 15:30 (하한은 자동 START 지연 상한에서 파생 · 상한은 0024 — 장 마감 뒤 정상 종료를 미기동으로 오인하지 않는다)
  --   5) 실거래 포지션이 있다 (§③-3 — 잃을 것이 없으면 알리지 않는다)
  --   6) stale_alerted_at is null (한 사이클 1회 · v7 과 상태 기계 공유)
  -- =========================================================================
  v_dow  := extract(dow from v_now_kst)::int;
  v_hhmm := (extract(hour from v_now_kst) * 100 + extract(minute from v_now_kst))::int;
  v_th   := public.watchdog_not_started_hhmm();

  if v_running is not true
     and v_dow between 1 and 5
     and v_is_trading_day is true
     and v_dry_run is not true
     and v_hhmm >= v_th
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
                       '🚨 데몬 미기동 — 보유 %1$s종목 무감시%2$s%3$s 이 지났는데 데몬이 꺼져 있어 손절·익절 감시가 없습니다 (클라우드 감시자)%2$s→ GUI 에서 START 하세요%2$s%2$s%4$s · %5$s',
                       v_pos_count, chr(10), to_char(make_time(v_th / 100, v_th % 100, 0), 'HH24:MI'),
                       to_char(v_now_kst, 'MM-DD HH24:MI'),
                       case (select h.mode from public.daemon_heartbeat h where h.id = 1) when 'live' then '⚠️ 실투자' when 'paper' then '모의투자' else '모드 미확인' end)),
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

insert into public.schema_version (version) values (29) on conflict do nothing;

notify pgrst, 'reload schema';
