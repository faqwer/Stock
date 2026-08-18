-- ===========================================================================
-- 0008 — 감시자 v8: "미기동 경보"
--        docs/WORK-2026-08-18-watchdog-not-started.md §②-2
--        짝: docs/WORK-2026-08-18-auto-start.md (S1 자동 START 사각지대 보완)
--
-- **무엇을 하는가.**
--   v7 감시자를 확장한다. v7 은 "데몬이 떴다가 죽었다"만 잡는다 — 사용자가 PC 를 아예 안
--   켠 날은 하트비트가 오래 전 값이라도 `running=false` 로 남아 있어 v7 이 조용하다. v8 은
--   그 상태에서 **거래일 09:15 이후 · 보유 포지션이 있으면** 카톡을 한 번 보낸다.
--
-- **왜 함수 하나에 조건을 추가하는가 (§②-1).**
--   Vault 접근·claim·pg_net 발송 코드가 v7 과 100% 겹친다. 별도 함수를 만들면 상태 기계
--   (`stale_alerted_at`) 를 두 함수가 나눠 갖게 돼 이중 발송이 난다. `check_daemon_alive()`
--   본체에 조건 분기로 얹는다.
--
-- **순서 못박기 (§⑦ race).**
--   1) v7 stale 경보 (running=true · not dry_run · 하트비트 오래됨) — 응답 없음이 더 급한 사고
--   2) v7 관례 게이트를 통과한 경로 (=v7 이 경보하지 않는 상태) 에서만 v8 조건 평가
--   3) 어느 쪽도 아니면 stale_alerted_at 을 리셋해 다음 사이클에 다시 울리게 한다
--
-- **주말은 SQL 이 직접 (§③-1-a 하이브리드).**
--   금요일 마지막 하트비트가 남으면 `is_trading_day=true` 가 토요일까지 살아 있다. 하트비트
--   값에만 맡기면 매주 토요일 09:15 에 카톡이 나가고 alert fatigue 로 진짜 경보가 무시된다.
--   요일은 SQL 이 `extract(dow ...)` 로 직접 본다. 공휴일만 하트비트의
--   `is_trading_day` 값에 맡긴다 — 임시공휴일은 여전히 취약하지만 S1 이 이미 수용한 위험.
--
-- **소급 방지 (§②-3).**
--   1분 크론이라 배포 직후 09:15 부터 즉시 판정한다. 어제 정상 종료했으면 오늘 09:15 이후
--   조건이 성립할 수 있고 첫날 1회 울릴 수 있다 — 의도적으로 허용한다(오늘 PC 안 켠 것도
--   경보 대상이다).
--
-- **롤백 (v7 로 되돌리기).**
--   0007 을 다시 실행한다 — `create or replace function public.check_daemon_alive()` 가
--   v7 버전으로 덮인다. is_trading_day 컬럼은 남겨도 무해(v7 은 안 읽는다).
--
-- **멱등.** `create or replace function` · `add column if not exists` · `on conflict do nothing`
--   전부 재실행 안전.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. 하트비트에 거래일 판정 필드 추가
-- ---------------------------------------------------------------------------
--
-- **nullable 이 의도적이다** (§⑥). v8 배포 직후·구 데몬 하트비트에서는 null 이다. SQL 판정은
-- `is is true` 로 쓰므로 null → unknown → 조건 실패 방향으로 접힌다(오경보 방지 우선).
--
-- ★ **데몬은 이 컬럼을 화이트리스트로만 관리한다.** heartbeatRow() 에 필드가 추가돼야 payload
--   에 실린다 — engine/mirror/map.mjs 참조. 화이트리스트가 있는 이유는 v7 감시자 컬럼(2개)
--   과 같다: payload 에 섞이면 데몬이 감시자 상태를 덮어써서 이중 발송이 난다.
alter table public.daemon_heartbeat
  add column if not exists is_trading_day boolean;

-- ---------------------------------------------------------------------------
-- 2. 감시 함수 — v7 을 갈아엎고 v8 조건을 추가한다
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
  --   4) 현재 KST 시각 >= 09:15 (§③-2 — S1 08:50 자동 START + 10분 초기화 + 5분 마진)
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

insert into public.schema_version (version) values (8) on conflict do nothing;

notify pgrst, 'reload schema';
