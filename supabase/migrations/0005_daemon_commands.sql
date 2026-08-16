-- ===========================================================================
-- 0005 — 명령 큐 `daemon_commands` (원격 STOP)
--        docs/SystemDesign.md §4.2 · §5.3 · docs/archive/WORK-2026-08-16-stage-3-command-queue.md
--
-- **왜 이 테이블이 필요한가.**
--   웹은 지금 조회만 한다. 사용자가 밖에서 이상을 감지해도 PC로 돌아가야 데몬을 멈춘다.
--   웹 → DB → 데몬 폴링 경로로 원격 STOP 을 붙인다. START 는 이 경로를 타지 않는다
--   — 로컬 GUI에서만 켠다(§4.2 비대칭).
--
-- **START/STOP 비대칭이 DB 레벨에서 강제되는 지점.**
--   authenticated 의 INSERT 정책이 `command = 'STOP' AND requested_from = 'web'` 을 요구한다.
--   프론트 코드가 실수로도 START 를 넣을 수 없다(check 조건에서 튕긴다). 세션이 탈취돼도
--   최악의 결과는 "매매가 멈춤"뿐이라 이 방향의 리스크는 허용 가능하다.
--
-- **왜 Realtime publication 에 넣지 않는가 — WORK ③-2.**
--   1) DELETE 이벤트는 RLS 를 안 탄다(0003 이 positions·watchlist 를 뺀 이유와 같다).
--      명령 큐도 나중에 GC 로 DELETE 를 붙일 여지가 있어 같은 위험선상이다.
--   2) SystemDesign §6 이 "폴링 권장 — 동시 연결 제한 회피 · 재시작 강건" 이라 명시했다.
--   3) 저비용 — 10초 폴링은 대부분 빈 배열 응답이다.
--   4) 재기동 시 backlog 를 폴링이 첫 tick 에 자동 흡수한다.
--   등록 방지는 이 파일이 아니라 "등록하지 않음" = 코드 부재로 강제한다. supabase-selftest.mjs
--   절 [4] 의 FORBIDDEN 목록에 `daemon_commands` 를 추가해 회귀도 잡는다(0003 과 같은 축).
--
-- **멱등성.** 이 파일은 재실행 안전해야 한다(engine/mirror/schema.mjs 는 version > 현재값 인
--   파일만 적용하므로 실제로 재실행되진 않지만, 부트스트랩 미완 재시도·수동 SQL Editor 실행에
--   대비한다). `create table if not exists`, `drop policy if exists` → `create policy` 패턴.
-- ===========================================================================

create table if not exists public.daemon_commands (
  id              bigserial   primary key,
  command         text        not null check (command in ('START','STOP')),
  idempotency_key text        not null unique,           -- 중복 INSERT 를 서버가 접는 지점
  requested_at    timestamptz not null default now(),
  requested_from  text,                                  -- 'web' | 'gui' | 'cli' 등 (표식일 뿐 신뢰 대상 아님)
  claimed_at      timestamptz,                           -- 데몬이 집어간 시점
  done_at         timestamptz,
  status          text        not null default 'pending'
                    check (status in ('pending','claimed','done','failed')),
  result          text                                    -- 사람이 읽는 짧은 결과 문구
);

-- 데몬 폴링이 `where claimed_at is null` 로 스캔한다. 명령 큐는 평소 몇 행에 불과하지만,
-- 미청소 backlog 가 쌓여도 인덱스가 있으면 폴링이 sub-millisecond 로 끝난다.
create index if not exists daemon_commands_pending_idx
  on public.daemon_commands (requested_at)
  where claimed_at is null;

alter table public.daemon_commands enable row level security;

-- ---------------------------------------------------------------------------
-- RLS 정책. 정책이 없는 (role, action) 조합은 전면 차단된다.
--
-- authenticated:
--   INSERT — STOP + web 만 허용 (§4.2 강제 지점)
--   SELECT — 자기 명령의 진행 상태를 폴링해야 한다. 1인 1프로젝트라 authenticated 전체에
--            열어도 유출될 "타 사용자 데이터" 자체가 없다. 이 이유가 사라지면(다중 사용자
--            도입) 정책을 좁혀야 한다.
--   UPDATE/DELETE — 정책 없음. 데몬(service_role)만 수정한다.
-- anon:
--   정책 없음 = 전면 차단. START 도 STOP 도 조회도 못 한다.
-- service_role:
--   RLS 우회. START 를 넣을 수 있는 유일한 경로 (지금은 사용처 없음, 정책만 열려 있다).
--
-- **`drop policy` 는 이름만 받는다** (for/to/using 절은 create 에서만 유효). 멱등 재실행을
-- 위해 이름으로만 지우고 다시 만든다.
-- ---------------------------------------------------------------------------

drop policy if exists web_stop_only on public.daemon_commands;
create policy web_stop_only on public.daemon_commands
  for insert to authenticated
  with check (command = 'STOP' and requested_from = 'web');

drop policy if exists read_own_commands on public.daemon_commands;
create policy read_own_commands on public.daemon_commands
  for select to authenticated
  using (true);

insert into public.schema_version (version) values (5) on conflict do nothing;

notify pgrst, 'reload schema';
