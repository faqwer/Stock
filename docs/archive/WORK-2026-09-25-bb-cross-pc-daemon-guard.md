# 스펙: 후보 `BB` — **다른 PC 의 데몬이 떠 있으면 기동하지 않는다** (같은 Supabase·같은 계좌 이중 기동 방지)

- **상태:** ✅ **종결 (2026-09-30)** — 코드 `0152e8b` · 마이그레이션 `0021` · `G-BB1` · 리뷰 차단 0 · §9 ①~⑪ 실물 통과(⑪ 2026-09-30 09:05 자동 START `CLAIMED:NOT_RUNNING` · 거부 0 · 2단계 09:03 뒤 기동). ⑫ 는 두 번째 PC 가 생길 때만(선택). 이 아래 본문의 옛 상태 서술은 기록이다.
- **출처:** 백로그 `## 후보 BB`(2026-09-25 · `AU` Q3 분리) · 사용자(2026-09-25): *"프로그램은 한쪽에서만 쓸 것이다. 하지만 중복 실행은 방지하는 것이 좋을 것 같다."* · `AU` Q2: 개발 리포와 설치본이 **같은 Supabase** 를 쓴다(사용자 수용).
- **크기:** **S+** (새 엔진 모듈 1 · 데몬 부팅 1곳 삽입 · 하트비트 매핑 1필드 · 마이그레이션 1 · 게이트 `G-BB1`).
- **토큰 영향:** LLM **+0회/일** · KIS **+0건/일**.
- **비용 영향:** Supabase REST **기동 1회당 +2건**(GET 1 · PATCH 1 · 거부 경로는 GET 1건뿐) · 컬럼 1개 · 제0원칙 대상 아님(호출량 무시 가능 · 새 인프라 0 · 새 의존성 0).
- **순서 (§7):** `AU-2` 는 이미 커밋됐다(`ab55cd5` · 2026-09-25) → `AG` 관측 종료(✅ 2026-09-29 — **착수 가능**) → **`BB`** → `AU-3`. **9/27 커밋은 안 한다.** ⚠️ §1 의 `daemon.mjs`·`mirror/*` 줄 번호는 `AU-2` 이전 기준이다 — 착수 시 재확인한다(§7).
- **배정 요약:** `trading-engineer`(전부) · `code-reviewer` · `git-release-manager`. **GUI 변경 0줄 → `dashboard-designer` 배정 없음**(§3 판정 2).

---

## §0. 목적

데몬이 부팅할 때 Supabase `daemon_heartbeat` 를 보고, **다른 PC 의 데몬이 살아 있으면 주문 경로에 닿기 전에 스스로 종료한다**. 이렇게 해서 같은 계좌에 같은 신호의 주문이 두 번 나가는 경로를 닫는다.

---

## §1. 사실관계 (코드 확인 · 2026-09-25 · `4537854`)

| # | 사실 | 위치 |
|---|------|------|
| 1 | 계좌 잠금 파일은 **`os.tmpdir()`** 에 있다 → 같은 PC 의 데이터 루트 두 개(설치본·리포)는 막지만 **다른 PC 는 못 본다.** 드라이런도 같은 키로 잠근다(모드만 키에 섞는다) | `engine/accountLock.mjs:18-19` · `:35-38` · `:62-68` |
| 2 | 데몬 부팅 순서: `acquireLock()` → `refuseIfRolloverRunning()` → `acquireAccountLockOrExit()` → `writeHeartbeat()`(로컬 `daemon-status.json`) → `ensureLocalSeed` → … → **KIS 판독**(`establishBaseEquity`·`reconcileWithBroker`) → **`initMirror`** | `engine/daemon.mjs:1622-1626` · `:1633` · `:1703-1716` · `:1722` |
| 3 | 데몬 쪽 기동 거부 선례가 이미 2건 있다. 둘 다 **던지면 `main().catch` → `exit(1)`** 로 끝나고, exit 훅이 pid·계좌 락을 푼다 | `engine/daemon.mjs:262-269` · `:281-293` · `:1842-1845` |
| 4 | `initMirror` 는 **던지지 않는다**(클라우드 문제로 기동을 막지 않는다 · 미설정 = `giveUp('미설정')`). 끝에서 `markHeartbeat({ running: true, … })` 후 드레인을 건다 | `engine/mirror/index.mjs:88-115` · `:158-159` |
| 5 | 하트비트는 **드레인 맨 앞**에 가고 주기는 **30초**(`MIRROR_HEARTBEAT_SEC`)다. **`upsert`(merge-duplicates)** 라서 payload 에 없는 컬럼은 **덮지 않고 남긴다** | `engine/mirror/index.mjs:59` · `:118-120` · `:428-452` · `engine/mirror/rest.mjs:125-133` |
| 6 | `last_seen_at` = **tick 이 정상 완료된 시각**(`tickAt`)이다. 부팅할 때 `:1730` 이 부팅 시각으로 먼저 찍고, 이후 tick 마다 갱신한다 | `engine/mirror/map.mjs:500-514` · `engine/daemon.mjs:1723-1730` · `:1801` |
| 7 | `heartbeatRow` 는 화이트리스트이고 **호스트 식별 필드가 없다**(`pid` 뿐). 감시자 컬럼(`stale_alerted_at`·`last_alive_check_at`)은 **절대 싣지 않는다** | `engine/mirror/map.mjs:473-529` |
| 8 | `daemon_heartbeat` 는 **단일 행**(`id int primary key default 1 check (id = 1)`)이다 → **한 Supabase 에 데몬 둘은 표현조차 안 된다**(두 데몬이 같은 행을 번갈아 덮는다) | `supabase/migrations/0001_init.sql:17-28` |
| 9 | 정상 종료 경로에서만 `running=false` 를 쓴다. 크래시·SIGKILL 이면 `running=true` 가 남는다 | `engine/daemon.mjs:1833-1836` · `engine/mirror/index.mjs:164-176` |
| 10 | 감시자 v7 의 단절 임계는 **300초**다 | `supabase/migrations/0007_daemon_watchdog.sql:67-68` |
| 11 | **원자적 claim 선례:** 명령 큐가 `PATCH … Prefer: return=representation` 의 **0행 반환**으로 claim 을 판정한다. `rest.mjs::patch` 는 필터 없는 UPDATE 를 막는다 | `engine/commands.mjs:155` · `engine/mirror/rest.mjs:159-170` |
| 12 | 마이그레이션은 **현재 버전보다 큰 번호만** 적용한다 → 번호를 건너뛰었다가 **나중에 작은 번호를 커밋하면 이미 앞선 설치에는 영원히 적용되지 않는다** | `engine/mirror/schema.mjs:126` |
| 13 | 최신 마이그레이션은 **`0019_telegram_watchdog.sql`**(실측). `AU` 스펙이 `0020`(`AU-3` R3-1)·`0021`(`AU-5` R5-1)을 적어 뒀지만 **둘 다 구현 0줄**이다 | `supabase/migrations/` · `docs/WORK-2026-09-25-au-bidirectional-sync.md:140` · `:180` |
| 14 | 컬럼별 스키마 버전 가드 선례: `CAPITAL_SCHEMA_VERSION = 15` · `MULTI_STRATEGY_SCHEMA_VERSION = 17` | `engine/mirror/map.mjs:44` · `:53` |
| 15 | `AU-1` `sync-state` 는 원격 하트비트를 **10분 창**으로 읽는다(방향 = "동기화 안 함" · 손실 0). 판독 실패 = exit 1 | `scripts/sync-state.mjs:73-84` |
| 16 | `supabase-selftest.mjs` 는 하트비트 행에 **`running: false` 프로브**를 쓴다 | `scripts/supabase-selftest.mjs:114-127` |
| 17 | GUI `checkStartBlocked` 는 **동기 파일 판정**이고, 상태 폴링(`buildStatus`)마다 불린다. in-process 상태를 섞지 말라는 규약이 있다 | `gui/main/daemonControl.ts:293-361` · `:179-180` · `:474` |
| 18 | GUI 자동 START 는 **spawn 에 성공하면 `'started'`** 다. `lastGuiStartedDate` 가 찍히고 성공 텔레그램이 나간다. 데몬이 나중에 스스로 죽어도 GUI 는 모른다(`c.on('exit')` 는 기록만 한다) — **계좌 잠금 거부(사실 3)도 오늘 이 모양이다** | `gui/main/daemonControl.ts:637-653` · `:1150-1184` · `:400` |
| 19 | 데몬 텔레그램: `notifySafe = (msg) => sendText(msg).catch(…)` — 던지지 않는다 | `engine/daemon.mjs:177` |

---

## §2. 변경 대상

- **신규 `engine/hostGuard.mjs`** — 호스트 ID 판독·생성 · 순수 판정 `decideRemoteDaemon` · I/O `guardRemoteDaemon`(GET + claim PATCH).
- **`engine/daemon.mjs`** — `main()` 의 `acquireAccountLockOrExit()` **바로 다음**, `writeHeartbeat()` **앞**에 가드 호출 1곳(R4). `:1730` `markHeartbeat` 에 `hostId` 1필드를 더한다.
- **`engine/mirror/map.mjs`** — `HOST_ID_SCHEMA_VERSION` 상수 · `heartbeatRow` 에 `hostId` 인자와 `host_id` 조건부 필드.
- **`engine/mirror/index.mjs`** — `drainOnce` 의 `heartbeatRow({…})` 호출에 `hostId: state.slots.heartbeat.hostId` 1줄(`:431-449`). ⛔ `initMirror` 는 건드리지 않는다(`AU-2` 영역 · §7).
- **신규 `supabase/migrations/00NN_daemon_host_id.sql`** — 번호는 R1-3 규칙으로 정한다. `daemon_heartbeat.host_id text` 컬럼 추가 · 마이그레이션 헤더 관례대로 `schema_version` 기록.
- **`scripts/test-gate.mjs`** — `G-BB1` (§6).
- **문서:** `docs/SystemDesign.md`·`docs/ARCHITECTURE.md` 에서 `daemon_heartbeat` 컬럼을 나열하거나 기동 안전장치를 나열한 곳(grep 으로 찾는다)에 1줄씩 · `AU` 스펙의 예약 번호 정정(R1-3).
- **무접촉:** `gui/` 전부 · `scripts/sync-state.mjs` · `engine/accountLock.mjs` · 감시자 SQL(0007·0008·0019) · 웹(`frontend/`) · `VITE_APP_MIN_SCHEMA_VERSION`.

---

## §3. 판정 (결정 근거)

### 판정 1 — 호스트 식별자: **Windows 사용자 단위 무작위 UUID 파일**(데이터 루트 밖)

| 후보 | 기각·채택 사유 |
|------|---------------|
| `os.hostname()` | 이름이 같은 PC 두 대(사용자가 붙인 `PC`·이미지 복제)가 **같은 호스트로 접혀** 보호가 조용히 꺼진다. 이름을 바꾸면 신원도 바뀐다. **기각** |
| 데이터 루트별 UUID(`state/`) | 같은 PC 에서 리포 데몬이 크래시한 뒤 설치본을 띄우면 "다른 호스트" 로 보여 **최대 5분 거부**된다. 그런데 같은 PC 의 중복은 **계좌 잠금(사실 1)이 이미 막는다** — 축이 겹치면서 비용만 생긴다. **기각** |
| `tmpdir()` 에 UUID | 디스크 정리가 Temp 를 비우면 신원이 바뀐다. **기각** |
| **`%LOCALAPPDATA%` 아래 UUID** | 로밍되지 않는다(다른 PC 로 복제되지 않는다) · 설치본·리포가 같은 사용자라 **같은 PC = 같은 호스트** · 설치 폴더·데이터 루트와 수명이 무관하다. **채택** |

- 결과: **같은 PC(같은 Windows 사용자)의 설치본·리포 = 같은 호스트**다. 그 둘 사이의 중복은 계좌 잠금이 맡고, 이 가드는 **PC 를 가로지르는 축만** 덮는다(계좌 잠금 모듈 헤더의 "대체가 아니라 덧셈" 원칙 승계).
- 덤: 한 PC 의 **서로 다른 Windows 사용자**는 서로 다른 호스트로 본다. 계좌 잠금(`tmpdir` 은 사용자별이다)이 못 보던 축까지 덮는다.

### 판정 2 — 게이트 위치: **데몬 자체**(부팅 초입 · KIS·미러보다 앞)

| 후보 | 판정 |
|------|------|
| ① `checkStartBlocked` 안 | **기각.** 동기 파일 판정 규약(사실 17)이 깨지고, 상태 폴링마다 네트워크를 탄다(비용·지연). |
| ② GUI 비동기 선검사 | **기각(소유자로서).** CLI 기동(`node engine/daemon.mjs` — 두 번째 PC 의 개발 리포가 흔히 이 경로다)을 못 덮는다. GUI 에 호스트 ID 판독 사본도 생긴다. |
| ③ **데몬 부팅** | **채택.** 모든 기동 경로(GUI 수동·자동·CLI·드라이런)를 한 곳이 덮는다. 선례 2건(사실 3)과 같은 자리·같은 종료 방식이다. |

- **자동 START 처리 — 지연이 아니라 "기동하지 않음" 이 맞다.** 거부의 전제는 *"다른 PC 의 데몬이 살아서 감시 중"* 이다. 그 데몬은 15:40 까지 돈다. 09:20 까지 지연해도 얻을 게 없고, **감시 공백도 없다**(다른 PC 가 감시한다). GUI 쪽에서 보면 spawn 은 성공했으므로 슬롯은 `'started'` 로 소비된다. `AG` 의 `premarketRunning()` 지연 조항과 `failed` 슬롯 조항은 **GUI 경로 무변경이라 영향 0** 이다.
- **수용 잔여 (계좌 잠금과 같은 모양 · 사실 18):** GUI 가 "자동 START 성공" 을 보낸 뒤 몇 초 안에 데몬의 거부 텔레그램이 따라온다. 거부 문구가 이를 명시한다(R6). GUI 배지를 바로잡는 일은 **이 스펙 범위 밖**이다(§12 Q2).

### 판정 3 — 판독 실패 방향: **통과 + 텔레그램 1건** (권고 초안 채택)

- 막으면 **Supabase 장애 하나가 그날 손절 감시를 0** 으로 만든다. 이 시스템에서 멈춤은 안전이 아니다(계좌 잠금의 "stale 무시"·"잠금 인프라 실패 = degraded 로 계속"(`accountLock.mjs:147-153`)과 같은 결).
- 통과시키면 이중 기동 창이 열린다. 하지만 이중 기동은 **알림으로 드러난다**(이 1건 + 웹에서 하트비트 행이 번갈아 덮이는 모습). 반면 손절 공백은 드러나지 않는다.
- 사용자 전제(*"한쪽에서만 쓴다"*)에서 이 가드는 **실수 방지 장치**다. 판독 실패와 실수가 **같은 날 겹쳐야** 사고가 된다.
- **미설정 = 통과 · 알림 0**(`AJ` 승계). ⛔ `readConfig()`/`isConfigured()` 를 기동 게이트로 승격하지 마라.

### 판정 4 — 경합 창: **claim 을 원자적 PATCH 로 닫는다**

- GET 만 보고 판정하면 **두 PC 의 GUI 가 모두 떠 있는 날 09:05 자동 START 가 같은 분에 발화**한다(20초 폴링 위상 차). 부팅부터 첫 하트비트 push 까지(KIS 판독 → `initMirror` → 드레인 2초)는 **수 초~수십 초**다. 그러면 **두 쪽 모두 "원격 없음"** 을 본다. 이것이 이중 기동이 가장 일어나기 쉬운 시나리오다(수동 실수는 사람이 알아채지만 이 경합은 조용하다) → **수용하지 않는다.**
- 해법: GET 판정이 통과면 곧바로 **조건부 PATCH 1건**으로 행을 claim 한다(사실 11 선례). PostgREST PATCH 는 단일 `UPDATE … WHERE` 다. Postgres 는 같은 행에 대한 동시 UPDATE 를 행 잠금으로 직렬화하고, 뒤에 온 쪽의 `WHERE` 를 **새 행 버전에 대해 다시 평가**한다(READ COMMITTED). 그래서 **정확히 한 쪽만 1행을 받는다.** 0행을 받은 쪽이 거부한다.
- **남는 창 (전부 수용 · 사유 병기):**
  1. **`NO_ROW`** — 하트비트 행이 한 번도 없던 **새 Supabase 의 첫 부팅**. 평생 1회다.
  2. **`SCHEMA_PENDING`** — 새 빌드가 이 Supabase 에서 **처음 부팅**할 때. 컬럼이 아직 없어서 claim 할 수 없다. 업그레이드 날 1회뿐이고, 같은 부팅의 `initMirror` 가 마이그레이션을 적용한다.
  3. **구 빌드 혼재** — 구 빌드 데몬의 upsert 는 `host_id` 를 모른다. merge 규칙(사실 5)상 **앞 호스트의 `host_id` 가 그대로 남아 행을 잘못 귀속**시킨다 → **보호는 두 루트가 모두 이 빌드일 때만 성립한다**(불변식 7 · 배포 절차 §9-⑩).
  4. **selftest 프로브**(사실 16) — 다른 PC 데몬이 도는 중에 selftest 를 돌리면, 그 데몬의 다음 하트비트(≤30초)까지 `running=false` 로 보인다. 설치 점검용 수동 도구라 수용한다.
  5. **시계 차** — 이 PC 시계가 앞서면 원격 신호가 실제보다 늙어 보인다(R2 의 5분 창이 곧 여유다 · Windows 시간 동기화 전제). 원격 시계가 앞서면(미래 시각) **살아 있음**으로 본다(안전 방향).
  6. **원격 데몬 hang·미러 단절 > 5분** — 감시자 v7 이 이미 "죽음" 으로 경보하는 상태다. 여기서 이 PC 의 기동을 허용하는 것은 v7 과 같은 판단이다.

---

## §4. 규칙 (결정론)

### R1. 스키마

1. `alter table public.daemon_heartbeat add column if not exists host_id text;` ⛔ **`default`·`not null`·`check` 금지**(0018 유지 선례 — 기존 행 검사로 스키마 버전이 멈춘다). ⛔ `replica identity full` 금지. ⛔ 인덱스·제약 추가 금지.
2. `map.mjs` 에 `export const HOST_ID_SCHEMA_VERSION = <마이그레이션 번호>` 를 둔다. `heartbeatRow` 는 **`schemaVersion >= HOST_ID_SCHEMA_VERSION` 이고 `hostId` 가 비지 않은 문자열일 때만** `host_id` 키를 싣는다. 그 밖에는 **키 자체를 생략**한다(⛔ `host_id: null` 금지 — upsert 가 남의 식별자를 지운다 · ⛔ 가드 없이 싣기 금지 — 미적용 DB 에서 400 → **하트비트가 드레인 맨 앞이라 드레인 전체가 멈춘다**).
3. **마이그레이션 번호 규칙:** 번호 = **커밋 시점에 리포에 있는 최대 번호 + 1**. ⛔ **다른 스펙의 "예약" 번호를 건너뛰지 마라**(사실 12 — 작은 번호가 나중에 들어오면 앞선 설치에는 영원히 적용되지 않는다). §7 순서대로면 `BB` = **`0020`** 이다. 이때 **같은 커밋 묶음의 docs 커밋**으로 `AU` 스펙의 `AU-3` 을 `0021`, `AU-5` 를 `0022` 로 고친다(`R3-1`·`R5-1`·§7 표·상단 분할 줄). `AU-3` 이 먼저 커밋되면 `BB` 가 그다음 번호를 받는다. 어느 쪽이든 **먼저 커밋하는 쪽이 번호를 갖는다.** ⚠️ [`AN`](WORK-2026-09-22-an-ao-watchdog-and-banner.md) 도 `0020` 을 적어 두었다(`AG` 종결 뒤 커밋) — 같은 규칙을 따른다.

### R2. 호스트 ID

1. 경로: `hostIdPath(env = process.env)` = `join(env.LOCALAPPDATA || os.homedir(), 'StockDaemonHost', 'host-id')`. ⛔ `STOCK_ROOT`·데이터 루트·`tmpdir()` 아래 금지(판정 1). ⛔ 설치 데이터 루트(`%LOCALAPPDATA%\StockDaemon`) 안 금지.
2. 형식: 소문자 UUID v4 한 줄(`crypto.randomUUID()`). 판독 시 앞뒤 공백을 제거하고 `/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/` 로 검사한다.
3. `readOrCreateHostId(path)` 의 반환은 `{ id }` 또는 `{ error }` 다.
   - 파일이 없으면 → `mkdirSync(dirname, { recursive: true })` 후 `writeFileSync(path, id + '\n', { flag: 'wx' })`. `EEXIST` 면(같은 PC 의 두 프로세스가 동시에 생성한 경우) **다시 읽어** 그 값을 쓴다.
   - 형식이 어긋나거나 판독·생성에 실패하면 → `{ error }`. ⛔ **덮어쓰지 마라**(손상은 고치지 않는다 · 조용히 신원이 바뀐다).
4. `{ error }` 이면 가드는 **원격을 읽지 않고 통과**하고 텔레그램 1건을 보낸다(R5 `HOSTID_UNREADABLE`). `hostId = null` 이 되어 하트비트에 `host_id` 가 실리지 않는다(R1-2).

### R3. 판정 — 순수 함수 `decideRemoteDaemon({ row, myHostId, nowMs })`

입력 `row` 는 `GET /rest/v1/daemon_heartbeat?select=*&id=eq.1` 응답의 첫 원소이고, 응답이 빈 배열이면 `null` 이다. 창은 `HOST_LIVE_WINDOW_MS = 300_000` 이다(v7 임계와 같은 값 · 사실 10 · 주석에 `0007:67-68` 을 적는다). **위에서부터 처음 참인 행이 결정이다(순서가 규칙이다):**

| # | 조건 | 코드 | 행동 |
|---|------|------|------|
| 1 | `row === null` | `NO_ROW` | 통과 · claim 안 함 |
| 2 | `!Object.hasOwn(row, 'host_id')` | `SCHEMA_PENDING` | 통과 · claim 안 함 |
| 3 | `row.running !== true` | `NOT_RUNNING` | claim |
| 4 | `t = Date.parse(row.last_seen_at)` 가 유한수가 아님 | `UNREADABLE` | 통과 · claim 안 함 · 경고(R5) |
| 5 | `nowMs - t > HOST_LIVE_WINDOW_MS` | `STALE` | claim |
| 6 | `row.host_id === myHostId` | `SELF` | claim (자기 PC 크래시 후 재기동) |
| 7 | `row.host_id == null` | `LEGACY_LIVE` | claim · 경고(R5) |
| 8 | 그 밖 | `OTHER_HOST_LIVE` | **거부** · claim 안 함 |

- `nowMs - t` 가 음수(원격 시계가 앞선 경우)면 5번에 걸리지 않고 **살아 있음**으로 흐른다.
- ⛔ `mode`·`dry_run` 으로 판정을 가르지 마라. 한 Supabase 에는 하트비트 행이 하나뿐이고(사실 8), 드라이런도 같은 계좌를 조회한다(사실 1). `live` 는 미승인이다.
- ⛔ 함수 안에서 `Date.now`·`new Date` 를 쓰지 마라(`nowMs` 주입 · 게이트가 값을 잰다).

### R4. I/O — `guardRemoteDaemon({ hostIdResult, env, nowMs, deps })` 와 데몬 배선

1. **위치:** `main()` 에서 `acquireAccountLockOrExit()` **다음**, `daemonStartedAt = …; writeHeartbeat()` **앞**. 로컬 락(구체적 메시지 · 네트워크 0)이 먼저 걸리게 하고, 거부 시 **로컬 파일·원격 행·KIS 어느 것도 건드리지 않은 채** 끝나게 하려는 배치다. ⛔ `initMirror` 뒤로 옮기지 마라 — `initMirror` 의 `markHeartbeat({ running: true })` + 드레인이 **다른 PC 의 살아 있는 행을 덮는다.** ⛔ KIS 판독(`establishBaseEquity`·`reconcileWithBroker`) 뒤로 옮기지 마라 — 같은 앱키를 쓰는 다른 PC 데몬의 서버측 호출 한도를 깎는다.
2. 설정: `readConfig()`(`engine/mirror/rest.mjs`)가 `null` 이면 → `UNCONFIGURED`(통과 · 로그 1줄 · 알림 0). 던지면 → `CONFIG_ERROR`(통과 · 경고 R5).
3. GET: `select(cfg, 'daemon_heartbeat', 'select=*&id=eq.1')`. ⛔ **`select=` 에 `host_id` 를 명시하지 마라** — 컬럼 미적용 DB 에서 400 → 판독 실패로 흘러 업그레이드 날 **거짓 경고**가 나고 `SCHEMA_PENDING` 판정이 죽는다. 응답이 배열이 아니거나 던지면 → `READ_FAILED`(통과 · 경고).
4. R3 결정이 **claim** 이면 PATCH 1건:
   - 필터: `id=eq.1&or=(running.is.false,last_seen_at.lt.<cutoff>,host_id.eq.<myHostId>,host_id.is.null)` · `cutoff = new Date(nowMs - HOST_LIVE_WINDOW_MS).toISOString()`. 필터 값은 `encodeURIComponent` 로 감싼다(`Z` 형식 ISO 만 쓴다 · ⛔ `+09:00` 오프셋 금지 — `+` 가 공백으로 풀린다).
   - 본문: **정확히** `{ host_id, running: true, last_seen_at: <nowIso>, started_at: <nowIso>, pid: process.pid }`. ⛔ `stale_alerted_at`·`last_alive_check_at` 금지(사실 7 · v7 상태 기계).
   - 응답 배열 길이가 1이면 → `CLAIMED:<R3 코드>`(통과). **0이면 → `LOST_RACE`(거부).** 던지면 → `CLAIM_FAILED`(통과 · 경고).
5. 반환: `{ action: 'START' | 'REFUSE', code, warn: string | null, refuse: string | null }`. 데몬은
   - `warn` 이 있으면 `await notifySafe(warn)` 후 `log`.
   - `REFUSE` 이면 `await notifySafe(refuse)` 후 `throw new Error(refuse 첫 줄)` 로 기존 `main().catch` → `exit(1)` 경로를 탄다. ⛔ `stopMirror` 호출 금지(미러가 뜨지도 않았다 · 원격에 쓰면 안 된다). ⛔ `process.exit` 을 직접 부르지 마라(선례 2건과 같은 종료 경로).
   - 항상 `log(\`원격 데몬 확인 — ${code}\`)` 1줄을 남긴다(실물 확인의 판독 대상).
6. **가드 자체의 예기치 못한 예외**(버그)는 `guardRemoteDaemon` 이 잡아 `GUARD_ERROR`(통과 · 경고)로 접는다. ⛔ **거부로 접지 마라** — 가드의 결함이 매일 09:05 데몬을 죽이는 것이 이 스펙이 만들 수 있는 최악의 회귀다.
7. 하트비트 연결: `:1730` 의 `markHeartbeat({ isTradingDay: …, tickAt: … })` 에 `hostId` 를 더한다(`initMirror` 직후 · 첫 드레인 전 — 기존 주석 `:1723-1726` 이 보장하는 순서). `drainOnce` 가 `hostId: state.slots.heartbeat.hostId` 를 `heartbeatRow` 에 넘긴다.
8. 타임아웃: `readConfig` 가 주는 `cfg.timeoutMs`(기존 미러와 같은 값)를 그대로 쓴다. 최악의 부팅 지연은 GET 과 PATCH 의 타임아웃 합이다. ⛔ 재시도 루프 금지.

### R5. 경고 사유별 알림 (한 부팅당 최대 1건 · `warn` 과 `refuse` 는 동시에 나오지 않는다)

| 코드 | 알림 | 첫 줄 (무엇/왜) |
|------|------|-----------------|
| `UNCONFIGURED` · `NO_ROW` · `SCHEMA_PENDING` · `CLAIMED:*`(단 `LEGACY_LIVE` 제외) | **없음**(로그만) | — |
| `CONFIG_ERROR` · `READ_FAILED` · `CLAIM_FAILED` · `UNREADABLE` · `GUARD_ERROR` · `HOSTID_UNREADABLE` | 1건 | `⚠️ 다른 PC 데몬 확인 불가 — 기동은 계속합니다` |
| `CLAIMED:LEGACY_LIVE` | 1건 | `⚠️ 원격 하트비트에 PC 식별자가 없습니다 — 구버전 데몬이 5분 안에 신호를 보냈습니다 · 기동은 계속합니다` |

- 경고 본문: `사유: <코드> · <scrubKey 로 씻은 오류 요약 120자 이내>` / `두 PC 에서 데몬이 동시에 떠 있지 않은지 확인하십시오.` 끝.
- ⛔ 이 사유 문자열들에 **"미설정"** 을 넣지 마라(`engine/mirror/index.mjs:153` 류의 삼킴 · `G-TG` 계열과 같은 결). `UNCONFIGURED` 로그 1줄에만 쓸 수 있다.
- ⛔ URL·키를 싣지 마라(`scrubKey` · `rest.mjs` 오류는 상대 경로만 싣는다 — 그대로 유지).

### R6. 거부 알림 (`OTHER_HOST_LIVE`·`LOST_RACE`)

```
🚫 데몬 기동 거부 — 다른 PC 의 데몬이 가동 중입니다 (같은 계좌 이중 주문 방지)
원격: pid <pid> · 시작 <started_at KST HH:MM:SS> · 마지막 신호 <last_seen_at KST HH:MM:SS> · PC …<host_id 끝 4자>
이 PC: …<myHostId 끝 4자>
이 PC 의 데몬은 뜨지 않았습니다 — 손절 감시는 다른 PC 의 데몬이 맡고 있습니다.
GUI 의 "자동 START 성공" 알림은 프로세스 생성까지만 뜻합니다.
이 PC 로 옮기려면 다른 PC 의 데몬을 STOP 한 뒤 다시 START 하십시오.
```

- `LOST_RACE` 는 첫 줄을 `🚫 데몬 기동 거부 — 같은 순간 다른 PC 의 데몬이 먼저 기동했습니다` 로 하고, `원격:` 줄은 **GET 시점 행**으로 채운다(⛔ 추가 GET 금지).
- KST 변환은 기존 헬퍼를 재사용한다(⛔ 새 오프셋 계산 사본 금지). 값이 없으면 `?` 로 쓴다.

---

## §5. 불변식

1. **거부 경로의 원격 쓰기 0건** — `OTHER_HOST_LIVE` 는 PATCH 0 · `LOST_RACE` 는 0행 PATCH 1건(쓰기 없음) 뒤 추가 요청 0.
2. **거부는 주문·KIS·로컬 상태 파일보다 앞선다** — 가드는 `writeHeartbeat`·`ensureLocalSeed`·KIS 판독·`initMirror` 보다 먼저 돈다.
3. **가드가 기동을 막는 사유는 둘뿐이다** — `OTHER_HOST_LIVE`·`LOST_RACE`. 미설정·판독 실패·가드 버그·호스트 ID 실패는 전부 **통과**다.
4. **같은 PC 의 중복은 계좌 잠금 소유다** — 같은 호스트 ID 는 항상 claim 가능(`SELF`)하고, 계좌 잠금이 가드보다 먼저 걸린다.
5. **하트비트 payload 는 여전히 화이트리스트다** — `host_id` 는 스키마 가드 뒤에서만 실리고, 감시자 컬럼은 claim 본문에도 없다.
6. **판정 창은 v7 과 같은 300초다** — `sync-state` 의 10분(`REMOTE_LIVE_WINDOW_MS`)과 **합치지 마라**. 방향이 반대다: 그쪽은 넓을수록 안전하고(동기화 안 함), 이쪽은 넓을수록 **기동 거부 = 이 PC 감시 공백**이다.
7. **보호는 두 루트가 모두 이 빌드일 때만 성립한다**(§3 판정 4-3). 배포 절차가 이것을 소유한다(§9-⑩).
8. **GUI 무접촉** — 인간 관문·`checkStartBlocked`·자동 START 판정 순서·`AG` 지연 사유 전부 무변경.

---

## §5B. ⛔ 조항 (백로그 승계 + 신규)

- ⛔ 웹 START 경로를 만들지 마라(RLS 유지).
- ⛔ `isConfigured()`/`readConfig()` 를 기동 게이트로 승격 금지(`AJ`).
- ⛔ 판독 실패를 거부로 바꾸지 마라(판정 3) · ⛔ 가드 예외를 거부로 접지 마라(R4-6).
- ⛔ 가드를 `initMirror`·KIS 판독 뒤로 옮기지 마라(R4-1).
- ⛔ GET 만으로 판정을 끝내지 마라 — claim PATCH 가 경합 창을 닫는 본체다(판정 4).
- ⛔ `host_id` 를 `select=` 에 명시하지 마라 · ⛔ `heartbeatRow` 에 가드 없이 싣지 마라 · ⛔ `host_id: null` 을 싣지 마라.
- ⛔ 호스트 ID 를 `hostname` 이나 데이터 루트에서 파생하지 마라 · ⛔ 손상된 ID 파일을 덮어쓰지 마라.
- ⛔ 마이그레이션 번호를 예약 때문에 건너뛰지 마라(R1-3).
- ⛔ `checkStartBlocked` 에 네트워크 판독을 넣지 마라(사실 17).
- ⛔ 원격 행 판정을 주기적으로 다시 하는 장중 루프를 만들지 마라(비범위 · §8).

---

## §6. 게이트 — `G-BB1 ★ 다른 PC 데몬이 살아 있으면 기동하지 않는다 · 판독 실패는 통과 · 경합은 claim 이 닫는다`

> 순수 함수는 **값 단언**, 배선은 **소스 단언**(둘 다 둔다 — ⑤ 게이트 규약). 소스 구간 절단은 **앵커 문자열**로 한다. ⛔ `'\n}\n'` 같은 줄바꿈 구분자 금지(메모리 노트: CRLF 가 test-gate 를 죽인다). 앵커를 못 찾으면(`-1`) 실패. ⛔ 역주입 판정은 **exit code 로만** 한다. async 검사는 `await check(...)` 로 부른다.

| 항목 | 재는 것 | 역주입 (exit code) |
|------|--------|-------------------|
| **ⓐ 부팅 위치** | `engine/daemon.mjs` 의 `async function main(` 구간에서 `acquireAccountLockOrExit()` < `guardRemoteDaemon(` < `writeHeartbeat()` 첫 위치 < `ensureLocalSeed(` < `establishBaseEquity(` < `initMirror(` · `guardRemoteDaemon(` 는 리포 전역 호출 **정확히 1곳** | 가드 호출을 `initMirror(` 다음 줄로 옮기면 빨강 |
| **ⓑ 판정표 값** | `decideRemoteDaemon` 에 R3 8행 각각 1케이스 이상 + 경계: `nowMs - t === 300_000` → **claim 아닌 `SELF`/`OTHER…` 흐름**(엄격 `>`), `300_001` → `STALE` · 미래 시각(`t = now + 60_000`) + 타 호스트 → `OTHER_HOST_LIVE` · `running: 'true'`(문자열) → `NOT_RUNNING` · `HOST_LIVE_WINDOW_MS === 300_000` | 5번 조건을 `>=` 로 바꾸면 빨강 · 6·8번 순서를 뒤집으면(타 호스트 판정 먼저) `SELF` 케이스가 빨강 |
| **ⓒ 판독 실패 = 통과** | 주입 `select` 가 던짐 → `action === 'START'` · `code === 'READ_FAILED'` · `warn` 비지 않음 · `warn` 에 `미설정` 0건 · patch 호출 0 / 주입 cfg `null` → `START` · `warn === null` / `readConfig` 가 던짐 → `START` · `CONFIG_ERROR` / 비배열 응답 → `READ_FAILED` / 가드 내부 강제 예외 → `START` · `GUARD_ERROR` | `READ_FAILED` 를 `REFUSE` 로 바꾸면 빨강 · `UNCONFIGURED` 에 경고를 붙이면 빨강 |
| **ⓓ claim 원자성** | 주입 `patch` 가 `[]` → `REFUSE` · `LOST_RACE` / `[row]` → `START` · `CLAIMED:NOT_RUNNING` / patch 가 던짐 → `START` · `CLAIM_FAILED` · 필터 문자열에 `id=eq.1` · `running.is.false` · `last_seen_at.lt.` · `host_id.eq.<id>` · `host_id.is.null` 각 1건 · 본문 키 집합 **정확히** `{host_id, running, last_seen_at, started_at, pid}` | 필터에서 `host_id.eq.` 절을 빼면 `SELF` claim 케이스가 빨강 · 본문에 `stale_alerted_at: null` 을 넣으면 빨강 · `[]` 를 통과로 접으면 빨강 |
| **ⓔ 거부 경로 무쓰기** | `OTHER_HOST_LIVE` 케이스에서 patch 호출 **0** · `LOST_RACE` 케이스에서 patch 1 이후 select·patch 추가 호출 0 · `hostGuard.mjs` 에 `upsert(`·`remove(`·`rpc(` 0건 | 거부 전에 patch 를 부르게 하면 빨강 |
| **ⓕ select 문자열** | `hostGuard.mjs` 의 heartbeat select 쿼리가 **정확히** `select=*&id=eq.1` · 파일 전역 `select=[^'"\`]*host_id` 0건 | `select=running,last_seen_at,host_id&id=eq.1` 로 바꾸면 빨강 |
| **ⓖ 하트비트 매핑** | `heartbeatRow({ …, schemaVersion: HOST_ID_SCHEMA_VERSION - 1, hostId: 'x' })` 에 `host_id` 키 **없음** · `schemaVersion: HOST_ID_SCHEMA_VERSION, hostId: <uuid>` → `host_id === <uuid>` · `hostId: null`/`''` → 키 **없음**(⛔ `null` 값) · 감시자 컬럼 2종 키 없음(기존 단언 유지) · `index.mjs` `drainOnce` 구간에 `hostId: state.slots.heartbeat.hostId` 1건 · `daemon.mjs` 의 `markHeartbeat({` 중 `isTradingDay` 를 싣는 호출에 `hostId` 1건 | 스키마 가드를 지우면 빨강 · 미지 ID 를 `host_id: null` 로 싣게 하면 빨강 |
| **ⓗ 호스트 ID 파일** | 임시 디렉터리를 `LOCALAPPDATA` 로 주입: 부재 → 생성 · UUID 형식 · 두 번째 호출이 같은 값 / 손상 내용(`not-a-uuid`) → `{ error }` · **파일 바이트 불변** / `hostIdPath({ LOCALAPPDATA: X, STOCK_ROOT: Y })` 가 `Y` 를 포함하지 않음 · `hostGuard.mjs` 에 `hostname(`·`tmpdir(` 0건 | 손상 시 새 UUID 로 덮어쓰게 하면 빨강 · 경로를 `STOCK_ROOT` 기준으로 바꾸면 빨강 |
| **ⓘ 마이그레이션** | `supabase/migrations/` 번호가 `0001` 부터 **빠짐없이 연속**(파일명 접두 정수 집합 = 1..max · 기존 누락이 있으면 그 번호만 명시 예외) · `host_id` 를 추가하는 파일이 정확히 1개이고 그 번호 === `HOST_ID_SCHEMA_VERSION` · 그 파일에 `add column if not exists host_id text` 1건 · 같은 줄/구문에 `not null`·`default`·`check`·`replica identity` 0건 | 파일명을 `0022_…` 로 바꾸면(번호 건너뜀) 빨강 · `host_id text not null default ''` 로 바꾸면 빨강 |
| **ⓙ 축 분리** | `scripts/sync-state.mjs` 의 `REMOTE_LIVE_WINDOW_MS` 가 10분 그대로 · `hostGuard.mjs` 가 그 상수를 import 하지 않음 · `gui/` 전역(`node_modules`·`dist` 제외) `hostGuard`·`host_id` 0건 | `hostGuard` 가 `REMOTE_LIVE_WINDOW_MS` 를 재사용하게 하면 빨강 |
| **ⓚ 문구** | R5·R6 문자열: 경고 계열 전부 `미설정` 0건 · 거부 문구에 `자동 START 성공` 안내 1건 · 첫 줄이 `🚫`/`⚠️` 로 시작 | 경고 사유에 `Supabase 미설정` 을 넣으면 빨강 |

- ⓘ 의 "빠짐없이 연속" 단언을 넣기 전에 **현재 `0001..0019` 가 연속인지 실측**한다(`0001`·`0002`·… 파일 목록상 연속이다 · 착수 시 재확인).
- 기존 게이트 **전건 그대로 초록**(특히 `test-supabase-mirror` 의 하트비트 화이트리스트 단언 · `G-AU1`).
- ⚠️ 데몬을 spawn 하는 기존 테스트가 **실제 `.env` 의 Supabase 를 보는지** 착수 시 실측한다. 본다면 가드가 실제 행을 claim 한다(같은 PC 라 `SELF` · 무해하지만 테스트가 원격에 쓰게 된다). 그 테스트들이 Supabase env 를 비우는지 확인하고 기록한다.

---

## §7. 🚨 순서·착수·커밋 시점

> ✅ **`AG` 관측은 2026-09-29 에 종료됐다 — 이 절의 *"관측 뒤"* 조건은 해제됐다(착수 가능).** 아래는 판정 당시 기록이다. 기준 코드 문장은 [`AG` 스펙](archive/WORK-2026-08-12-premarket-two-stage-trigger.md) §8-3 에 기록으로 남아 있다.

**9/27 커밋 판정: 하지 않는다 → `AG` 관측 종료 뒤.**

- 크기(S+)만 보면 이틀 안에 된다. 그래도 미루는 이유:
  1. **09:05 데몬 부팅 경로에 네트워크 판정 분기가 새로 생긴다.** R4-6 이 fail-open 으로 접지만, **`LOST_RACE` 는 fail-closed 분기**다. claim 필터 인코딩 결함 하나(예: `+` 가 공백으로 풀림)가 **매일 0행 → 매일 거부 → 감시 0** 을 만든다. 관측일에 이 위험을 들일 이유가 없다.
  2. 사용자 전제(*"한쪽에서만 쓴다"*)상 **관측 기간의 이중 기동 위험은 사실상 0** 이다. 지금 커밋해서 얻는 게 없다.
  3. `AU-2` 가 **같은 파일**(`daemon.mjs` 부팅 · `mirror/index.mjs` · `map.mjs` · `test-gate.mjs`)을 지금 편집 중이다. 같은 작업 트리에서 병행하면 리뷰 단위가 섞인다.
  4. 백로그 원문이 *"`AG` 관측 중 착수 금지(START 경로 변경)"* 로 적었다.

**`AU-2` 와의 충돌 지점과 순서.**

| 파일 | `BB` 가 건드리는 곳 | `AU-2` 가 건드리는 곳 | 충돌 |
|------|--------------------|---------------------|------|
| `engine/daemon.mjs` | `main()` `:1624` 직후 삽입 · `:1730` 1필드 | 부팅 settings·strategies push 게이트 R2-7(`:1731-1736` 부근 또는 `initMirror`) | 서로 다른 hunk · **의미 충돌 0**(`BB` 거부 시 `AU-2` 게이트에 도달하지 않는다) |
| `engine/mirror/index.mjs` | `drainOnce` 하트비트 인자 1줄(`:431-449`) | `pushSettings` export(`:377`) · R2-7 게이트(`initMirror` 또는 settings 슬롯 `:460`) | 인접할 수 있으나 텍스트 수준 · `BB` 는 **`initMirror` 무접촉**(R4-7) |
| `engine/mirror/map.mjs` | `heartbeatRow`(`:486-528`) · 상수 1 | `settingsRow` exposure(`:413-449` 부근) | 인접 함수 · 별 hunk |
| `scripts/test-gate.mjs` | `G-BB1` 추가 | `G-AU2` 추가 | 파일 끝 추가 충돌(기계적) |
| `supabase/migrations/` | `0020` (R1-3) | 없음(`AU-3` 이 `0020` 예약) | **번호 — R1-3 이 해소**하고 `AU` 스펙 docs 정정을 동반한다 |

- **판정: `AU-2` 가 먼저 커밋되고, `BB` 는 그 커밋 뒤에 착수한다** (✅ `AU-2` 커밋됨 · `ab55cd5`). 이유: `AU-2` 가 이미 진행 중이다. 두 작업이 같은 파일을 동시에 편집하면 안 된다. `BB` 쪽 재조정 비용은 **§1 줄 번호 재확인뿐**이다(의미 충돌 0 · 위 표).
- **`BB` 는 `AU-3` 보다 먼저 커밋한다(필수).** ① `AU-3` 이 포지션을 두 PC 사이에 옮기기 시작하는 순간 두 PC 운용이 일상이 되고, 이중 기동의 대가가 커진다. ② 이 순서여야 번호가 `BB 0020 → AU-3 0021 → AU-5 0022` 로 정리된다.
- `AU` 스펙 R0-2 ③(`sync-state` 의 원격 하트비트 판정)은 **바꾸지 않는다**. `host_id` 로 "자기 PC 는 면제" 를 만들 수 있지만 요청되지 않았다. 로컬 데몬은 이미 R0-2 ② 가 먼저 잡는다.

---

## §8. 비범위 (⛔)

- ⛔ 장중 주기적 재확인(가동 중 다른 PC 가 행을 덮는지 감시). 부팅 claim 이 경합을 닫으므로, 남는 것은 §3 판정 4 의 수용 창뿐이다. 필요해지면 별도 후보로 올린다(tick 당 Supabase GET = 제0원칙 대상).
- ⛔ GUI 가 "자동 START 성공" 뒤 조기 종료를 감지해 배지·알림을 고치는 일(§12 Q2 · 계좌 잠금 거부와 같은 기존 잔여).
- ⛔ 웹·GUI 에 호스트 ID 를 표시하는 일 · `VITE_APP_MIN_SCHEMA_VERSION` 상향.
- ⛔ 감시자 SQL 변경 · `sync-state` 변경 · 계좌 잠금 변경.
- ⛔ 호스트 이름(사람이 읽는 라벨) 컬럼 — 두 PC 사용자에게는 `pid`·시작 시각·끝 4자로 충분하다.
- ⛔ 강제 인수(`--takeover` 류) 플래그 — 복구 경로는 "다른 PC 데몬 STOP" 또는 "5분 경과" 다.

---

## §9. 검증 방법

**자동:**
1. `node scripts/test-gate.mjs` — `G-BB1` ⓐ~ⓚ + 기존 전건 초록 · **역주입 11종 이상**을 exit code 로 빨강 확인한 뒤 원복.
2. `node scripts/test-supabase-mirror.mjs` — 초록(하트비트 화이트리스트·스텁).
3. `npm --prefix gui run build:main` · `build:renderer` — GUI 무변경이지만 매 세션 필수(CLAUDE.md).

**실물 (개발 PC · 휴장일 또는 장후 · 설치본 GUI 종료 · 드라이런 · `AG` 관측 종료 뒤 — ✅ 2026-09-29 충족):**
⚠️ **순서를 지킨다** — ①이 이 Supabase 에서 새 빌드의 첫 부팅이어야 `SCHEMA_PENDING` 을 볼 수 있다.
🚨 ②~⑤ 는 SQL 로 가짜 `running=true` 행을 만든다. 그대로 두면 **v7 감시자가 5분 뒤 단절 경보를 보낸다** → 각 단계가 끝나면 **즉시** `update public.daemon_heartbeat set running = false where id = 1;` 를 실행한다.

| # | 조작 | 기대 |
|---|------|------|
| ① | `node --env-file=.env engine/daemon.mjs --dry-run --once` | 로그 `원격 데몬 확인 — SCHEMA_PENDING` · 미러가 `0020` 적용 · 텔레그램 추가 0 · 종료 후 행 `host_id` = `%LOCALAPPDATA%\StockDaemonHost\host-id` 값 |
| ② | 같은 명령 재실행 | `CLAIMED:NOT_RUNNING` · 추가 알림 0 |
| ③ | SQL `update … set host_id='00000000-0000-4000-8000-000000000000', running=true, last_seen_at=now() where id=1` → 즉시 ① 명령 | **exit 1** · 로그 `OTHER_HOST_LIVE` · 텔레그램 🚫 1건(R6 형식) · **행 불변**(`host_id`·`last_seen_at`·`pid` 가 SQL 값 그대로 = 무쓰기 확인) · `state/daemon-status.json` 갱신 없음 |
| ④ | ③ 에서 `last_seen_at = now() - interval '6 minutes'` | `CLAIMED:STALE` |
| ⑤ | `host_id` = 자기 ID · `running=true` · `now()` | `CLAIMED:SELF` |
| ⑥ | `host_id = null` · `running=true` · `now()` | `CLAIMED:LEGACY_LIVE` · ⚠️ 1건 |
| ⑦ | 임시 `STOCK_ROOT` 에 `.env` 복사 후 `SUPABASE_URL=https://invalid.invalid` 로 바꿔 실행 | 기동 계속 · `READ_FAILED` · ⚠️ 1건 · 본문에 `미설정`·키 0 |
| ⑧ | 임시 `STOCK_ROOT` 에 Supabase 키 없는 `.env` | 기동 계속 · `UNCONFIGURED` · 알림 0 |
| ⑨ | `host-id` 파일 내용을 `x` 로 바꾸고 실행 → 원복 | 기동 계속 · `HOSTID_UNREADABLE` · ⚠️ 1건 · 파일 내용 `x` 그대로 |
| ⑩ | **배포 절차 확인** — 개발 리포와 설치본을 **같은 날** 이 빌드로 올린다(불변식 7). 설치본 GUI 로 1회 기동 | 설치본 데몬 로그 `CLAIMED:*` · 행 `host_id` 가 개발 리포와 **같은 값**(같은 PC = 같은 호스트 · 판정 1 실측) |
| ⑪ | 커밋 후 첫 거래일 09:05 자동 START | 로그 `CLAIMED:*` · 거부·경고 알림 0 · 이후 `AG` 흐름 무변화 |
| ⑫ | (두 번째 PC 가 있을 때만) PC-A 데몬 가동 중에 PC-B 에서 GUI START | PC-B 거부 · 🚫 1건 · PC-A 무영향. 두 PC 동시 기동 경합은 **재현하지 않아도 된다** — 게이트 ⓓ + Postgres UPDATE 의미론 + `commands.mjs` 선례로 갈음하고 "실물 미재현" 으로 기록한다 |

**실물 기록 (2026-09-29 장후 15:50 · 장후 자동 패스 완료 뒤 · 리포 `state/` 복사본을 `STOCK_ROOT` 로 · 원격 행 조작은 SQL 대신 service-role PATCH):**
- ① `CLAIMED:NOT_RUNNING` — ⚠️ **`SCHEMA_PENDING` 은 관측 불가였다.** `0021` 이 **15:10 KST 에 이미 적용**돼 있었다(`schema_version.applied_at`). 그 시각에 돌던 것은 09:05 에 뜬 장중 데몬뿐이고, 장중 Market Pulse 수집(`engine/mirror/market-pulse.mjs:64`)이 `ensureSchema` 로 **작업 트리의 미커밋 마이그레이션 파일**을 읽어 적용한 것으로 보인다(원인 추정 · 부가 컬럼이라 무해). `SCHEMA_PENDING` 분기는 `G-BB1 ⓑ` 값 단언이 소유한다. 행 `host_id` = `host-id` 파일 값 ✅.
- ② `CLAIMED:NOT_RUNNING` ✅ · ③ **exit 1** · `OTHER_HOST_LIVE` · 행 `host_id`·`last_seen_at`·`pid` 불변(무쓰기) ✅ · 임시 루트 `daemon-status.json` 미갱신 ✅ · ④ `CLAIMED:STALE` ✅ · ⑤ `CLAIMED:SELF` ✅ · ⑥ `CLAIMED:LEGACY_LIVE` + ⚠️ ✅ · ⑦ `READ_FAILED` + ⚠️ · 기동 계속 ✅ · ⑧ `UNCONFIGURED` · 알림 0 ✅ · ⑨ `HOSTID_UNREADABLE` + ⚠️ · 손상 파일 불변 ✅ · **행 `host_id=null`**(Q3 ⓑ 실물 확인 ✅).
- 종료 후 행을 `running=false · dry_run=false · mode=paper · host_id=<이 PC>` 로 되돌렸다(드라이런 흔적이 남으면 v8 이 다음 날 침묵한다).
- 텔레그램 육안 확인 ✅(사용자 · 🚫 1 · ⚠️ 3 도착 · 문구 가독성은 알림 전반 문제로 후보 `BK` 등록).
- ⑩ ✅ 2026-09-29 16:01 설치본 빌드(`0152e8b` 기준 · NSIS 82MB) → 무인 설치(`/S` · exit 0) → **설치본 코드**(`resources/engine`)로 설치본 데이터 루트 복사본에서 `--dry-run --once` → `CLAIMED:NOT_RUNNING` · 행 `host_id` 가 개발 리포와 **같은 값**(같은 PC = 같은 호스트 · 판정 1 실측). 행은 `dry_run=false · running=false` 로 되돌렸다.
- ⑪ ✅ 2026-09-30 09:05:07 리포 GUI 자동 START(2단계 09:03 종료 뒤 · 그날 계획 0건) → 데몬 로그 `원격 데몬 확인 — CLAIMED:NOT_RUNNING` · `OTHER_HOST_LIVE`·`LOST_RACE` 0건 · 미러 스키마 v23. 같은 부팅에 무관한 경고 1건(KIS 주문가능현금 조회 타임아웃 8000ms → 기준 자산 0 · 일일 손실 한도 비활성 · 계획·보유 0이라 무영향) — `BB` 축 아님.

---

## §10. 배정

| 작업 | 담당 |
|------|------|
| `engine/hostGuard.mjs`(R2~R6) · `daemon.mjs` 배선(R4) · `map.mjs`·`index.mjs`(R1-2 · R4-7) · 마이그레이션(R1) · `G-BB1` + 역주입 · §9 ①~⑩ | `trading-engineer` |
| 문서 1줄씩(SystemDesign·ARCHITECTURE 의 하트비트 컬럼·기동 안전장치 목록) · `AU` 스펙 번호 정정(R1-3) | `trading-engineer`(같은 작업 안 · docs 는 별도 커밋) |
| 리뷰 — 중점: `guess:`(미지를 통과/거부 중 어디로 접는가 · R3·R4-6) · `race:`(claim 원자성 · 필터 인코딩) · `bug:`(스키마 가드 누락 = 드레인 정지) · `secret:`(오류 문자열) · `idem:`(거부 경로 무쓰기) | `code-reviewer` |
| 커밋(코드 1 · docs 1) · 커밋 후 CLAUDE.md 헤더 재발 방지 조항 1줄(⛔ 판독 실패를 거부로 바꾸지 마라 · ⛔ 가드를 `initMirror` 뒤로 옮기지 마라 · ⛔ 예약 번호 건너뛰기 금지) | `git-release-manager` (사용자 요청 시) |
| GUI | **없음**(판정 2 · 불변식 8) |

---

## §11. 종결 조건

- 구현 · `G-BB1` 초록 · 역주입 확인 · 리뷰 차단 0 · §9 ①~⑩ 실물 · 커밋 · ⑪ 첫 거래일 확인.
- 그 뒤에만 백로그 `## 후보 BB` 절을 지우고, 이 파일을 `docs/archive/` 로 옮기고, `docs/STATUS.md` 에 해시를 남긴다(직전 2건 규칙).

---

## §12. 열린 질문

- **차단 항목 없음.**
- **Q1 (비차단 · 사용자):** 두 번째 PC 가 실제로 있는가? 없으면 §9-⑫ 를 생략하고 ③ 의 SQL 모사로 갈음한다. → **답 (2026-09-25 사용자): 두 번째 PC 는 있지만 가짜 원격 기록(SQL 모사 · §9-③)으로 확인한다.** §9-⑫ 는 생략 · ②~⑤ 뒤 `running=false` 원복 필수(v7 단절 경보 방지).
- **Q2 (비차단 · 사용자):** 거부 시 GUI 가 먼저 보내는 *"자동 START 성공"* 알림과 `STARTED` 배지는 **이 스펙에서 고치지 않는다**(계좌 잠금 거부와 같은 기존 잔여 · 거부 알림이 바로잡는다). 조기 종료 감지를 GUI 에 넣기를 원하면 **별도 후보**로 등록한다 — `AG`·`AP` 판정 경로를 건드리므로 관측 뒤 · `dashboard-designer`. → **답 (2026-09-25 사용자): 별도 후보로 등록** — 백로그 `## 후보 BC`.
- **Q3 (리뷰 2026-09-29 · 사용자 판정 대기):** host-id 판독 실패(`HOSTID_UNREADABLE`)와 R1-2(*`host_id: null` 싣기 금지*)가 겹치면 **조용한 이중 기동**이 된다 — 행에 `host_id=A` 가 남은 채 PC-B 가 hostId 없이 돌면 하트비트가 `host_id` 를 생략해 A 가 남고, 뒤이어 PC-A 가 기동하면 `SELF` 로 claim 해 **경고 없이** 둘 다 돈다. 선택지: ⓐ 수용하고 §3 판정 4 "남는 창" 에 기재(두 조건 겹침 · 확률 낮음 · PC-B 쪽에는 경고 1건이 이미 나간다) ⓑ hostId 가 **null 일 때만** `host_id: null` 을 싣도록 R1-2 를 좁혀 PC-A 를 `LEGACY_LIVE`(경고) 로 보낸다. → **답 (2026-09-29 사용자): ⓑ.** `heartbeatRow` 는 `hostId` 가 문자열이면 그 값, **`null` 이면 `host_id: null`**, `undefined` 이면 키 생략이다(R1-2 를 이렇게 좁힌다 · ⛔ `undefined` 를 null 로 접지 마라 — 자기 식별자를 매 하트비트 지워 다음 부팅의 `SELF` 가 죽는다). 게이트 `G-BB1 ⓖ` 가 세 갈래를 값으로 잰다.
- **Q4 (리뷰 2026-09-29 · 사용자 판정 대기):** claim 이 KIS 판독·`initMirror` **앞**에서 원격 행에 `running=true`·`last_seen_at=부팅 시각` 을 쓴다. 부팅이 그 뒤에서 죽거나(시딩·KIS 판독 예외) `ensureSchema` 실패로 미러가 꺼지면 행이 그 값으로 굳어 **5분 뒤 v7 단절 경보**가 난다(미러만 꺼진 경우는 데몬이 살아 있어 거짓 경보). claim 본문에 `mode`·`dry_run` 이 없어 첫 드레인까지 이전 세션 값이 보인다. 자금 손실 경로 아님 — 수용 여부. → **답 (2026-09-29 사용자): 수용 — 단 조건 1개를 보완했다.** 확인 결과 v7 은 `running=true ∧ dry_run≠true`, v8 은 `running≠true` 일 때만 울린다(`0008:94-95` · `:141-144`). claim 이 `running=true` 만 쓰고 `dry_run` 을 남기면, **이전 세션이 드라이런이었던 날 이 부팅이 `initMirror` 전에 죽으면 v7·v8 둘 다 침묵**한다(BB 이전에는 `running=false` 가 남아 v8 이 09:15 에 잡던 경로). 그래서 claim 본문에 **이 부팅의 `mode`·`dry_run`** 을 싣는다(R4-4 의 본문 키가 7개가 된다). 남는 것은 *"미러만 꺼진 채 데몬은 살아 있을 때 v7 거짓 경보 1건"* 뿐이고, 이는 BB 이전의 v8 09:15 거짓 경보와 같은 무게다(사이클당 1건 · `stale_alerted_at` 공유) → 수용.
- **권고 반영:** host-id 생성을 임시 파일 + `linkSync` 로 원자화했다(`wx` 직접 쓰기는 중간 크래시 시 빈 파일 → 덮어쓰기 금지 때문에 매 부팅 `HOSTID_UNREADABLE`). `kstTime` 은 `Intl`(`timeZone: Asia/Seoul`)을 쓴다 — 오프셋 계산 사본이 아니고 `kstParts` 에 초가 없어서다.
