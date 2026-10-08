# 스펙: 후보 AZ — 기동 전에 요청된 원격 명령은 실행하지 않고 폐기 기록한다

> 상태: **✅ 종결 2026-10-08** — 구현 `123fa60` · 리뷰 차단 0 · 실물 확인 §10 1~3단계 통과(mini_pc · 같은 날 장중 드라이런) · 시계 실측 통과
> 출처: [백로그 후보 AZ](WORK-NEXT-backlog.md) — 사용자 판정(2026-10-08)·전제 정정·오케스트레이터 권장안(사용자 동의)은 그 절이 소유한다. 판정은 재추론하지 않는다.
> 면책: 이 문서는 모의투자 시스템의 개발 스펙이며 투자 자문이 아니다.

## 0. 목적

데몬은 **자기 기동 시각(서버 시계)보다 먼저 요청된 원격 명령을 실행하지 않고 `status='expired'` 로 기록**한다 — 묵은 STOP 이 다음 거래일 08:55 자동 START 데몬을 첫 폴링에서 내려 그날 손절 감시를 0 으로 만드는 일을 막는다.

## 1. 확인한 전제 (2026-10-08 코드 실측)

| # | 확인 대상 | 실측 결과 | 스펙에 미치는 영향 |
|---|-----------|-----------|-------------------|
| P1 | 폴링 흐름 `engine/commands.mjs` | `startCommandPoller`(:51-74) 가 `schedule()` 로 **10초 뒤** 첫 `run()` → `pollOnce`(:115-140) 가 `claimed_at=is.null&status=eq.pending&order=requested_at.asc&limit=5`(:124) 로 SELECT → 행마다 `claimAndExecute`(:151-171) 의 조건부 PATCH → `execute`(:177-215). `requested_at` 을 어디서도 보지 않는다. `pollOnce` 는 export 되지 않는다 | 비교 지점은 `pollOnce` 의 SELECT 필터 |
| P2 | 코드 비교 vs PostgREST 필터 | **코드 비교는 굶주림을 만든다** — `order=requested_at.asc&limit=5`(`CLAIM_LIMIT`)라 묵은 행이 5건 이상이면 SELECT 결과 5칸을 묵은 행이 다 차지하고, 코드에서 건너뛰어도 **새 STOP 이 결과에 들어오지 못한다** | **필터 방식 확정**(규칙 4·5) |
| P3 | `hostGuard` 가 응답 헤더를 읽을 수 있나 | **못 읽는다.** `engine/mirror/rest.mjs::request`(:68-97) 가 본문만 파싱해 반환하고 `res.headers` 를 버린다. 또 claim PATCH 는 `CLAIM` 판정일 때만 나간다 — `NO_ROW`·`SCHEMA_PENDING`·`UNREADABLE` 은 PATCH 없이 통과한다(`hostGuard.mjs:211-213`) | **권장안 ② 수정** — 기준 시각의 원천을 claim 응답이 아니라 **가드의 하트비트 SELECT 응답**(`hostGuard.mjs:200`)의 `Date` 헤더로 바꾼다(규칙 1·2 · 사유는 §2) |
| P4 | 활성화 순서 | `daemon.mjs` main: 가드(:2112) → … → `initMirror`(:2229 · 마이그레이션 적용 포함) → `startCommandPoller`(:2255) → 첫 폴링은 그 10초 뒤. **기준 시각은 폴러 기동보다 항상 먼저 확정된다**(같은 `main()` 의 직렬 await) | 기준 시각 미확보 상태로 첫 폴링이 도는 경합은 **없다**. 미확보는 "가드가 Date 를 못 받았다" 한 가지 뜻이다(규칙 3) |
| P5 | 웹 `useDaemonCommand.ts` | `status==='done'` → done · `claimed_at!==null` → claimed(:98-103). 그 밖의 값(`failed` 포함 · 오늘도)은 무시하고 3분 뒤 `timeout`("데몬이 응답하지 않습니다… 꺼져 있거나") | `expired` 행은 `claimed_at` 을 **비워 둔다**(채우면 웹이 "데몬 수신 — 현재 tick 마감 후 종료됩니다" 라는 거짓을 띄운다 · 규칙 6). 웹 표시 추가는 비범위(§8 · 질문 Q1) |
| P6 | GUI `stopDaemon`(`daemonControl.ts:746-771` · `requestStopViaQueue`) | STOP 행을 `return=minimal` 로 넣고 **행 상태를 다시 읽지 않는다** | GUI 무변경 |
| P7 | RLS·Realtime·스텁 | `daemon_commands` 는 publication 밖(`0005:15-22` · `supabase-selftest.mjs:150` FORBIDDEN) · authenticated 는 INSERT(STOP+web)·SELECT 만, UPDATE 는 service_role(데몬)만 · `test-supabase-mirror` 스텁은 이 테이블의 CHECK 를 흉내 내지 않는다(`:1212` 는 0001 검사뿐) · 리포에 스키마 최신 버전 상수 없음 | RLS·Realtime·스텁 변경 0 |
| P8 | 마이그레이션 번호 | `supabase/migrations/` 최대 = `0024_watchdog_not_started_close.sql` | 새 파일 **`0025`**(커밋 시점에 다시 최대+1 확인 · ⛔ 건너뛰기 금지 · `BB` 조항) |
| P9 | `0005` CHECK | `:38` 인라인 무명 CHECK — Postgres 자동 이름은 대개 `daemon_commands_status_check` 이나 **이름을 가정하지 않는다** | 마이그레이션은 정의문으로 찾아 지운다(§4) |
| P10 | 정상 경로 | 웹 STOP 버튼은 `hb.running===true` 일 때만 활성(`DaemonStopControl.tsx:29-34`)이고, 이 부팅의 `running:true` 는 가드 claim(SELECT **뒤**) 또는 `initMirror` 가 심는다 | 이 부팅의 데몬을 보고 누른 웹 STOP 의 `requested_at` 은 **구조적으로 기준 시각 뒤**다 → 정상 경로 회귀 없음(규칙 4) |
| P11 | 15:40 종료 | 거래일 15:40 이후엔 첫 tick 직후 루프가 끝난다(`daemon.mjs:2335-2340`) — 첫 폴링(+10초)까지 못 산다 | 실물 확인은 **휴장일·주말에만** 가능(§10) |

## 2. 설계 근거

- **`0005:20` 의 "재기동 시 backlog 를 첫 tick 에 자동 흡수" 를 뒤집는 이유.** STOP 은 *지금 떠 있는 데몬* 에 대한 의사 표시다. 데몬이 없을 때 남은 STOP 은 대상이 이미 사라진 요청이고, 그것을 다음 데몬에 적용하면 사용자가 원한 적 없는 "내일 손절 감시 0" 이 된다. START 는 원래 no-op 이라 같은 규칙에 함께 넣어도 잃는 것이 없다. ⛔ `0005` 파일 자체는 고치지 않는다(과거 사실 · 0019·0024 규약) — 이 스펙과 `0025` 주석이 새 소유자다.
- **기준 시각 = 가드 SELECT 응답의 HTTP `Date` (권장안 ② 수정).** 비교 상대 `requested_at` 은 DB `now()` 이므로 서버 시계끼리 잰다(로컬 시계 차이 무관). claim 응답 대신 SELECT 응답을 쓰는 이유: ① claim 은 `NO_ROW`·`SCHEMA_PENDING`·`UNREADABLE` 경로에서 나가지 않아 그날 필터가 꺼진다 ② SELECT 는 거부가 아닌 모든 판독 성공 경로에서 나가고, 시각상 claim 보다 앞이라 **"실행" 쪽으로 기운다**(잘못 버리는 쪽보다 안전 — 권장안의 원칙과 같은 방향) ③ 이 부팅의 `running:true` 는 SELECT 뒤에 심어지므로 그것을 보고 누른 웹 STOP 은 반드시 기준 뒤다(P10).
- **`Date` 헤더 1초 해상도의 방향.** 헤더는 초 단위로 버림이라 기준 ≤ 실제 응답 시각이다 → 경계가 **실행 쪽**으로 기운다. 남는 오판 창은 "옛 데몬을 향한 STOP 이 새 데몬 SELECT 와 같은 1초 안에 들어온 경우"(실행됨 = 현행과 같음)뿐이다.
- **판독 실패 = 현행대로 실행**(권장안 ② 원문 유지). 확실히 묵은 것만 버린다 — 잘못 버리면 사용자의 정지 의사가 무시된다.

## 3. 변경 대상

| 파일 | 위치 | 변경 |
|------|------|------|
| `engine/mirror/rest.mjs` | `request`(:68-97) · `select`(:117-119) | `request` 옵션에 `onDate` 추가 · `select` 에 4번째 인자 `opts`(`{ onDate }`)를 받아 전달. 다른 export 무변경 |
| `engine/hostGuard.mjs` | `guardRemoteDaemon`(:172-241) · select 호출(:200) | select 에 `{ onDate }` 를 넘겨 서버 시각을 받고, **반환 객체에 `serverDateMs`(number\|null) 필드만 추가**. 판정·코드·경고·claim 본문·위치 전부 무변경 |
| `engine/daemon.mjs` | `startCommandPoller` 호출(:2255) | `bootServerMs: hostGuard.serverDateMs ?? null` 전달(가드 호출 :2112 의 결과를 그대로) |
| `engine/commands.mjs` | `startCommandPoller`(:51) · `pollOnce`(:115) · 신규 순수 함수 | 기준 시각 보관 · 1회 만료 패스 · SELECT 필터 · 텔레그램 문구 함수. `pollOnce` export(게이트용) |
| `supabase/migrations/0025_daemon_commands_expired.sql` | 신규 | `status` CHECK 에 `'expired'` 추가 · `schema_version` 25 |
| `scripts/test-gate.mjs` | 신규 `G-AZ1~5` · 기존 `G-BB1 ⓕ`(:18721) | §7 |
| `docs/SystemDesign.md` | §5.3(:364 status 주석 · :380 소비 규칙) | `expired` 값과 "기동 전 요청은 실행하지 않는다" 1문장 |
| `CLAUDE.md` | 확정 결정 `VITE_APP_MIN_SCHEMA_VERSION` 항목 *"현재 v24"* | *"현재 v25"* (값 6 은 **올리지 않는다**) |

`state/` 스키마 변경 없음 → 로컬 마이그레이션·`ensureLocalSeed` 백필 불필요.

## 4. 규칙

**R1. 서버 시각 수집 (`rest.mjs`).**
1. `request(cfg, path, { …, onDate })` — `res.ok` 확인 **뒤**, 본문 파싱 **앞**에서 `typeof onDate === 'function'` 이면 `Date.parse(res.headers.get('date') ?? '')` 를 계산해 **유한값일 때만** `onDate(ms)` 를 부른다.
2. 이 호출 전체를 `try {} catch {}` 로 감싼다 — `onDate` 의 어떤 예외도 요청 결과(반환값·던짐)를 바꾸지 않는다.
3. `select(cfg, table, query = '', opts = {})` 는 `opts.onDate` 만 `request` 로 넘긴다. `opts` 생략 시 동작은 바이트 단위로 현행과 같다.

**R2. 가드 반환에 서버 시각 (`hostGuard.mjs`).**
1. `let serverDateMs = null` 을 두고, :200 의 select 를 `d.select(cfg, 'daemon_heartbeat', HEARTBEAT_QUERY, { onDate: (ms) => { serverDateMs = ms } })` 로 부른다.
2. **모든 반환 객체**(START·REFUSE · 모든 code)에 `serverDateMs` 를 싣는다(미수집이면 `null`). `action`·`code`·`warn`·`refuse` 의 값은 이 변경 전과 **같아야 한다**.
3. ⛔ 가드에 요청을 더하지 않는다 · ⛔ claim 응답에서 따로 받지 않는다 · ⛔ 서버 시각 미수집을 경고·거부 사유로 만들지 않는다.

**R3. 기준 시각 전달 (`daemon.mjs` → `commands.mjs`).**
1. `startCommandPoller({ onStop, log, notify, bootServerMs })` — `Number.isFinite(bootServerMs)` 이면 `state.bootIso = new Date(bootServerMs).toISOString()`(`Z` 형식), 아니면 `null`.
2. 활성화 로그 1줄을 더한다: 있으면 `기동 기준 시각 <bootIso> — 이보다 먼저 요청된 명령은 실행하지 않는다`, 없으면 `기동 기준 시각 없음 — 기동 전 명령 필터 비활성(현행 동작)`.
3. `bootIso === null` 이면 R4·R5 는 전부 건너뛰고 **현행과 같은 SELECT 문자열**로 돈다.

**R4. 정규 SELECT 필터 (본체 — 실행 차단은 여기가 소유한다).**
1. 순수 함수 `pendingQuery(bootIso)` 를 export 한다.
   - `bootIso === null` → 현행 문자열 그대로: `select=id,command,idempotency_key,requested_from&claimed_at=is.null&status=eq.pending&order=requested_at.asc&limit=${CLAIM_LIMIT}`
   - 아니면 위에 `&requested_at=gte.${encodeURIComponent(bootIso)}` 를 더한다.
2. `pollOnce` 의 SELECT 는 이 함수만 쓴다. → 기준 이전 행은 만료 기록의 성패와 **무관하게** 이 데몬에서 실행되지 않는다.

**R5. 1회 만료 패스 (기록 — 폐기 사실을 남기고 알린다).**
1. 순수 함수 `staleFilter(bootIso)` 를 export 한다: `claimed_at=is.null&status=eq.pending&requested_at=lt.${encodeURIComponent(bootIso)}`. **R4 의 `gte` 와 같은 `bootIso` 로 만든다**(두 필터가 pending 행을 빈틈·겹침 없이 가른다).
2. `state.expireDone`(초기 `false`) 이 `false` 이고 `bootIso !== null` 이면, `pollOnce` 는 SELECT **앞에서** 만료 패스를 1회 시도한다:
   `patch(cfg, 'daemon_commands', staleFilter(bootIso), { status: 'expired', done_at: <now ISO>, result: '데몬 기동(서버 <bootIso>) 전에 요청된 명령 — 실행하지 않고 폐기 (AZ)' })` — `prefer` 는 기본값(`return=representation`).
3. ⛔ 본문에 `claimed_at` 을 넣지 않는다(P5). ⛔ DELETE 를 쓰지 않는다(조용한 삭제 금지 · 사용자 판정).
4. 결과 분기 — **만료 패스는 어떤 경우에도 던지지 않고, 같은 `pollOnce` 의 SELECT·실행을 막지 않는다**:
   | 결과 | `expireDone` | 텔레그램 | 로그 |
   |------|-------------|----------|------|
   | 배열 · 길이 ≥1 | `true` | **성공 문구 1건**(R7) | `기동 전 명령 N건 폐기(expired)` |
   | 배열 · 길이 0 | `true` | 없음 | 없음 |
   | `MirrorError.isMissingSchema` | `true` | 없음 | 기존 v5 대기 문구와 같은 결 |
   | `MirrorError` · `status` 400~499 | `true` | **실패 문구 1건**(R7) | `기동 전 명령 폐기 기록 실패(HTTP <status>) — 실행하지 않음` |
   | 그 밖(네트워크·타임아웃·5xx·비배열) | `false`(다음 폴링에 재시도) | 없음 | `기동 전 명령 폐기 기록 재시도 예정: <scrubKey 요약>` |
   - 4xx 를 재시도하지 않는 이유: 0행 PATCH 는 CHECK 를 평가하지 않으므로 4xx 는 "묵은 행이 있는데 DB 가 `expired` 를 거부"(= `0025` 미적용) 같은 **영구 사유**다. 재시도는 10초마다 같은 실패를 반복할 뿐이다.
5. **텔레그램은 기동당 최대 1건이다** — 위 표에서 알림을 내는 두 행은 모두 `expireDone=true` 로 래치한다. 래치는 프로세스 메모리이고 재기동 시 초기화된다(새 기동 = 새 기준 = 새 판정).
6. 이미 claimed·done 인 행은 `staleFilter` 에 걸리지 않는다(필터가 `claimed_at=is.null&status=eq.pending`).

**R6. 실행 경로 무변경.** 기준 이후 행의 claim(`claimAndExecute`)·`execute`·`onStop`·결과 UPDATE 는 한 글자도 바꾸지 않는다.

**R7. 텔레그램 문구** — 순수 함수 `expiredCommandsMessage({ rows, bootIso })` · `expireFailedMessage({ status, bootIso })` 로 둔다. 발송은 기존 `state.notify`(= `daemon.mjs::notifySafe`)만 쓴다. ⛔ `parse_mode` 금지 · ⛔ URL·필터 문자열·키를 싣지 않는다 · 시각은 KST `MM-DD HH:MM:SS`.

성공(행 ≥1):
```
⚠️ 데몬 기동 전에 요청된 원격 명령 N건을 실행하지 않았습니다 (STOP S건) — 이전 데몬을 향한 요청입니다
데몬 기동 기준(서버 시각): 10-09 08:55:03
· STOP · 요청 10-08 15:39:12 · gui
· STOP · 요청 10-08 15:41:40 · web
(… 외 K건)            ← 6건 이상일 때만, 앞 5건만 나열
데몬은 계속 가동합니다 — 손절 감시 유지. 지금 멈추려면 STOP 을 다시 누르십시오.
```
실패(4xx):
```
⚠️ 데몬 기동 전에 요청된 원격 명령이 있으나 폐기 기록에 실패했습니다 — 실행하지 않았습니다
사유: HTTP 400 (스키마 v25 미적용 가능성)
데몬 기동 기준(서버 시각): 10-09 08:55:03
원격 기록은 pending 으로 남고 다음 기동에서 다시 폐기를 시도합니다. 데몬은 계속 가동합니다.
```
`requested_from` 이 비면 `?` · `rows` 순서는 `requested_at` 오름차순으로 정렬해 나열한다.

## 5. 불변식

- 기준 시각 이후에 요청된 STOP 은 지금과 같은 경로·같은 지연으로 실행된다(R4 `gte` · R6).
- 기준 시각을 모르면 동작은 현행과 같다(R3-3) — 이 변경이 STOP 을 **더 실행되게** 만드는 경로는 없다.
- 만료 패스의 어떤 실패도 STOP 실행·tick·가드를 막지 않는다(R5-4).
- 폐기는 기록으로만 한다 — DELETE 0 · `claimed_at` 미기입.
- 가드(`BB`)의 판정·위치·claim 본문·실패=통과 의미는 무변경(R2-2·R2-3).
- 손절·익절 판정, §6.1 우선순위, 주문 경로 무접촉.

## 6. CLAUDE.md 재발 방지 조항 대조

| 조항 | 이 변경과의 관계 |
|------|-----------------|
| `BB` 가드 위치 · 실패=통과 · claim 본문 `mode`/`dry_run` · `host_id` 3갈래 · 번호 건너뛰기 금지 | 위치(:2112)·판정·본문 무변경. 추가는 반환 필드 1개와 select 의 수동 옵션 1개. 서버 시각 실패는 경고·거부 사유가 아니다. 마이그레이션은 0025(커밋 시점 최대+1 재확인). ⚠️ 설치본·리포 **같은 날 배포** 조항 승계 — 옛 빌드 데몬은 여전히 묵은 STOP 을 실행한다 |
| `BC` 자동 START 성공은 60초 생존 뒤 | 무접촉. 오히려 묵은 STOP 때문에 BC 가 "기동 직후 종료" 로 실패를 내던 경로가 사라진다 |
| `AK` 텔레그램 | 새 발송 경로 없음(기존 `notifySafe`). `parse_mode` 0 · URL 0 · 문구 4096자 한참 미만 |
| 원격 STOP · 웹 STOP 유지 · START 는 GUI 전용 | 웹 버튼·RLS·START 비대칭 무변경 |
| 새 아웃바운드 fetch 타임아웃 | 새 fetch 없음 — 만료 PATCH 는 `rest.mjs::request` 의 `AbortSignal.timeout` 을 그대로 탄다 |
| Realtime 구독 금지 · `replica identity full` 금지 | `daemon_commands` publication 미등록 유지 |
| `VITE_APP_MIN_SCHEMA_VERSION` = 6 | 올리지 않는다(웹은 `expired` 를 몰라도 동작) |

## 7. 게이트 (`scripts/test-gate.mjs`)

값 단언 + 소스 grep 을 함께 둔다. 역주입은 **exit code 로만** 판정한다. ⚠️ CRLF: 함수 경계 단언은 `.replace(/\r\n/g, '\n')` 후 진짜 줄바꿈으로.

- **G-AZ1 `rest.mjs` onDate** — 로컬 HTTP 스텁(`Date` 헤더 지정)으로 ⓐ `select(…, { onDate })` 가 `Date.parse` 값으로 1회 호출 ⓑ 헤더 없음·`garbage` → 미호출 ⓒ `onDate` 가 던져도 `select` 가 같은 행을 반환 ⓓ 4xx 응답이면 미호출(던짐은 현행대로) ⓔ `opts` 생략 시 요청 경로·헤더가 현행과 같다.
- **G-AZ2 가드 반환** — G-BB1 의 `run` 주입으로 select 목이 `a[3].onDate(MS)` 를 부르게 해 ⓐ `CLAIMED:*`·`NO_ROW`·`OTHER_HOST_LIVE`(REFUSE)·`LOST_RACE` 각각 `serverDateMs===MS` 이고 `action/code/warn/refuse` 가 onDate 미호출 실행과 **동일** ⓑ select 가 던지면(`READ_FAILED`) onDate 를 이미 불렀어도 `action==='START'` 유지 ⓒ onDate 미호출 → `serverDateMs===null` ⓓ 소스: `hostGuard.mjs` 에 새 `select(`/`patch(` 호출 0(기존 1+1 유지).
  - **기존 `G-BB1 ⓕ`(:18721) 수정**: `r.calls[0].slice(2)` → `slice(2, 4)` 로 쿼리 단언을 유지하고, `typeof r.calls[0][4]?.onDate === 'function'` 단언을 더한다. ⛔ 쿼리 문자열 단언 자체를 약화하지 마라.
- **G-AZ3 순수 함수** — ⓐ `pendingQuery(null)` 이 현행 문자열과 **정확히 같다**(리터럴 대조) ⓑ `pendingQuery(iso)` 끝이 `&requested_at=gte.${encodeURIComponent(iso)}` ⓒ `staleFilter(iso)` 가 같은 `iso` 의 `lt.` · `claimed_at=is.null&status=eq.pending` 포함 · `+` 문자 0 ⓓ `expiredCommandsMessage` 첫 줄에 건수·"실행하지 않았습니다" · 6건 입력 시 나열 5줄 + `외 1건` · 문구에 `http`·`parse_mode`·`rest/v1` 0 ⓔ `expireFailedMessage` 에 `HTTP 400`·"실행하지 않았습니다".
- **G-AZ4 `pollOnce` 행동 (스텁 · export 된 `pollOnce` 직접 호출)** — 스텁은 **`requested_at=gte./lt.` 와 `claimed_at=is.null`·`status=eq.pending` 필터를 실제로 해석**해 행을 고른다(⛔ 필터를 무시하는 스텁이면 이 게이트는 죽은 단언이다).
  - ⓐ 기준 있음 · 묵은 STOP 1 + 새 STOP 0: 만료 PATCH 1회(본문 `status:'expired'` · `claimed_at` 키 없음) · `onStop` 0회 · notify 1회. 두 번째 `pollOnce`: 만료 PATCH 0 · notify 0.
  - ⓑ 묵은 STOP 6 + 새 STOP 1(limit 5 굶주림 재현): 첫 `pollOnce` 에서 새 STOP 의 `onStop` 1회.
  - ⓒ 만료 PATCH 500: 같은 `pollOnce` 안에서 SELECT 가 나가고 새 STOP 실행 · notify 0 · 다음 `pollOnce` 에서 만료 PATCH 재시도.
  - ⓓ 만료 PATCH 400: notify(실패 문구) 1회 · 다음 `pollOnce` 만료 PATCH 0 · 묵은 STOP `onStop` 0.
  - ⓔ 기준 없음(`bootServerMs` 미전달): 만료 PATCH 0 · SELECT URL 이 현행과 같다 · 묵은 STOP `onStop` 1회(현행 유지).
  - ⓕ 회귀: 기준 이후 STOP → claim PATCH(`claimed_at=is.null`) → `onStop` 1회 → 결과 PATCH `status:'done'`.
- **G-AZ5 배선·마이그레이션 (소스)** — ⓐ `daemon.mjs` main 구간에서 `startCommandPoller(` 인자에 `bootServerMs: hostGuard.serverDateMs` ⓑ `commands.mjs` 에 `remove(`·`DELETE` 0 · `parse_mode` 0 ⓒ `supabase/migrations/` 번호 집합이 1..N 연속이고 `0025_*.sql` 존재 · 그 파일에 `'expired'` 와 기존 4값 전부 · `values (25)` ⓓ `0005_daemon_commands.sql:38` 의 원래 CHECK 줄이 그대로(옛 파일 무수정).
- **역주입 (각각 exit code ≠ 0 확인 후 원복)**: ① `pendingQuery` 에서 `gte` 절 삭제 → G-AZ4 ⓐ·ⓑ ② `expireDone=true` 래치 삭제 → G-AZ4 ⓐ(notify 2) ③ R1-2 의 `try` 제거 → G-AZ1 ⓒ ④ 만료 패스 예외를 `pollOnce` 밖으로 던지게 → G-AZ4 ⓒ ⑤ 만료 본문에 `claimed_at` 추가 → G-AZ4 ⓐ ⑥ 스텁의 필터 해석 제거 → G-AZ4 ⓑ 가 **빨개져야** 한다(스텁 자체의 유효성 확인).
- 기존 `scripts/test-command-queue.mjs` 도 통과해야 한다(`:192` 의 SELECT 문자열은 직접 호출이라 무영향 · `:223` claim early-return 정규식 무영향 예상).

## 8. 비범위

- 웹 STOP 제거(사용자 판정: 유지).
- 시간 창(N분) 방식 — 시계 차이에 약하다(백로그 ⓐ).
- `stopDaemon` SIGTERM 폴백 뒤 자기 STOP 행 정리(백로그 ⓒ) — 데몬 쪽 필터가 모든 경로를 덮으므로 불필요.
- 웹 `useDaemonCommand` 의 `expired` 표시 — 도달 조건이 "running 으로 보이던 죽은 데몬에 웹 STOP → 3분 안에 새 데몬 기동" 뿐이고, 그때 웹은 3분 뒤 timeout(*"데몬이 꺼져 있거나…"*)으로 끝나며 사실은 텔레그램이 알린다. `failed` 도 오늘 같은 처리다(질문 Q1).
- 감시자 v7·v8 의 "떴다 내려간 데몬" 경보 축 — 이 변경으로 원인 경로가 사라진다. 별도 확인은 하지 않는다.
- `daemon_commands` GC(오래된 행 삭제).

- **GUI STOP 이 데몬 spawn 직후·가드 응답 전(수 초)에 들어오는 경우** (리뷰 권고 · 2026-10-08) — 이제 그 행은 `expired` 가 되고 텔레그램은 *"데몬은 계속 가동합니다"* 를 보내지만, GUI `stopDaemon` 은 30초 뒤 SIGTERM 으로 끊는다(`gui/main/daemonControl.ts` · 결과는 정지로 같다). 알림 문구가 실제와 반대가 되고 강제 종료로 v7 오경보가 날 수 있다. 드문 경로라 이번 범위에서 고치지 않는다.
- **Supabase 엣지 `Date` 와 Postgres `now()` 는 다른 시계다** (리뷰 권고) — 엣지가 1초 넘게 앞서면 기동 직후 1초 안의 GUI STOP 이 버려질 수 있다(웹은 `running:true` 를 본 뒤라 해당 없음). §10 1단계에서 차이를 기록한다.

## 9. 토큰·비용 영향

- LLM 호출: **+0회/일**(룰 기반).
- KIS: +0.
- Supabase: 기동당 PATCH **+1회**(일시 장애 시 10초 간격 재시도 · 성공·4xx 에서 멈춤). 응답 헤더 판독은 기존 요청 재사용 — 요청 증가 0. 제0원칙 대상 아님(무료 티어 요청 수 과금 없음 · 증가 미미).

## 10. 실물 확인 절차

> ✅ **시계 차이 실측 완료 (2026-10-08 11:30 KST · 회사 PC)** — `daemon_commands` 에 처음부터 `status='failed'` 인 START 행 5개(id 77~81 · 실행 대상 아님 · pending 상태를 거치지 않음)를 `Prefer: return=representation` 으로 넣어 응답 `Date` 헤더와 DB `requested_at` 을 비교했다. **DB − Date = +936·+301·+642·+977·+303 ms** — 5회 모두 [0, 1000) · 초 일치 = 엣지 `Date` 는 DB 시계의 초 절삭이다(어긋남 없음). 기준 시각은 실제보다 최대 1초 이르게 잡히므로 경계의 STOP 은 **실행되는 쪽**으로 간다(안전 방향). 측정 후 pending 0건 확인. → 1단계의 Date 헤더 측정은 생략 가능.

⚠️ 거래일 15:40 이후엔 데몬이 첫 tick 뒤 종료해 첫 폴링(+10초)에 도달하지 못한다(P11) — **휴장일·주말에만** 한다. 1차 = 2026-10-09(한글날 휴장 · 구현 전 재현), 2차 = 구현 후 첫 휴장일·주말.

**공통 사전 점검**
1. mini_pc 데몬이 꺼져 있다(원격 하트비트 `running=false` 또는 5분 이상 stale) — 켜져 있으면 가드가 `OTHER_HOST_LIVE` 로 거부한다.
2. 이 PC 의 설치본 데몬도 꺼져 있다(계좌 잠금 · CLAUDE.md 함정).
3. `select id, command, status, requested_at from daemon_commands where status = 'pending';` → **0건**에서 시작한다.

**1차 — 구현 전 빌드로 재현 (2026-10-09)**
1. SQL Editor 에서 묵은 STOP 1행을 넣고 응답을 남긴다: `insert into daemon_commands (command, idempotency_key, requested_from) values ('STOP', 'az-repro-' || extract(epoch from now())::bigint, 'cli') returning id, requested_at;`
2. 1분 이상 기다린다(기동 시각과 확실히 가르기 위해).
3. `node --env-file=.env engine/daemon.mjs --dry-run` (⛔ `--once` 금지 — 첫 폴링 전에 끝난다).
4. 기대(결함 재현): 기동 약 10초+ 뒤 `🛑 원격 STOP 수신` 로그 · 텔레그램 1건 · 데몬 정상 종료 · 해당 행 `status='done'`, `result='수신 · 종료 예약'`.
5. **재현되지 않으면**(데몬이 계속 돈다) Ctrl+C 로 끄고 그 행을 직접 정리한다: `update daemon_commands set status = 'failed', done_at = now(), result = 'AZ 재현 정리(미재현)' where status = 'pending' and idempotency_key like 'az-repro-%';` → 결과를 스펙에 기록하고 오케스트레이터에 보고(전제가 틀렸으면 스펙 재검토).
6. **시계 실측(같은 날 함께)**: 아무 Supabase REST 요청 1건의 응답 `Date` 헤더와, 같은 순간 INSERT 한 행의 `requested_at` 차이를 기록한다 — 1초 미만이어야 §2 의 전제가 선다. 1초 이상이면 구현 전에 오케스트레이터로 되돌린다.

**2차 — 구현 후 (휴장일·주말)**
1. 리포 빌드에 `0025` 가 적용되는지: 데몬 기동 로그 `미러 스키마 적용: 0025_… → v25`.
2. 1차 1~3 과 같은 절차.
3. 기대: 활성화 로그에 `기동 기준 시각 <iso>` · 첫 폴링에 `기동 전 명령 1건 폐기(expired)` · 텔레그램 성공 문구 1건 · 데몬 **계속 가동** · 행 `status='expired'`, `claimed_at is null`, `result` 에 `(AZ)`.
4. 정상 경로 회귀: 데몬이 도는 상태에서 웹 STOP(또는 GUI STOP) → 10초 안팎에 `원격 STOP 수신` → 정상 종료 · 그 행 `status='done'`.
5. 같은 기동에서 텔레그램이 2건 이상 나가지 않았는지 확인.

**종료 필수 (1차·2차 공통 · 매번)**
- `select count(*) from daemon_commands where status = 'pending';` → **0 이어야 한다.** 남으면 **다음 거래일 08:55 실데몬이 꺼진다**(구현이 아직 배포되지 않은 설치본은 특히). 남았으면 위 5번 SQL 로 정리.
- 드라이런 파티션 잔여물 정리 — [`docs/STATUS.md`](STATUS.md) 의 드라이런 정리 SQL.
- 원격 하트비트가 `running=false` 로 끝났는지(정상 종료 경로).

## 11. 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| 1차 재현 실측(§10 1차 · 시계 실측 포함) | trading-engineer (사용자 SQL Editor 접근 필요 시 사용자와 함께) |
| R1~R7 구현 · `0025` · 게이트 G-AZ1~5 · `G-BB1 ⓕ` 수정 · 문서 2곳 | trading-engineer |
| 구현 리뷰 (`idem:` 래치 · `stoploss:` STOP 경로 회귀 · `race:` 필터 경계 · `secret:` 문구) | code-reviewer |
| 2차 실물 확인 | trading-engineer |
| 커밋 · 설치본·리포 같은 날 배포 | git-release-manager (사용자 요청 시) |
| 웹 표시 | 배정 없음(비범위 · Q1) |

## 12. 검증 방법

- `node scripts/test-gate.mjs` 전부 통과 + 역주입 6건 exit code 확인.
- `node scripts/test-command-queue.mjs` 통과.
- `npm --prefix gui run build:renderer` · `build:main` 통과(GUI 무변경이어도 세션 규약).
- §10 2차 절차.

## 13. 사용자 판정이 필요한 항목

- **Q1. 웹 STOP 카드에 `expired` 상태를 표시할까?** 권장: **하지 않는다.** 도달 조건이 매우 좁고(§8), 그때도 웹은 3분 timeout 으로 끝나며 사실은 텔레그램이 알린다. 붙이면 dashboard-designer 작업 1건(`CommandStage` 에 `expired` · 배너 1개)이 더해진다.

(그 밖의 결정 — 기준 시각 원천을 claim 응답에서 가드 SELECT 응답으로 옮긴 것, START 도 같은 규칙으로 만료하는 것, 4xx 무재시도 — 은 §2·R5 에 근거를 적고 기획자가 확정했다.)

## 11. 실물 확인 결과 (2026-10-08 · mini_pc · 드라이런)

- **1단계 — 옛 빌드 `eb27795` 결함 재현 ✅**: 데몬 미가동에서 STOP id 82 삽입(02:32:38.314Z) → 드라이런 기동 → `[commands] 활성화` +10.1초 첫 폴링에서 *"🛑 원격 STOP 수신"* → exit 0 · 행 82 `done`. 기동 전 STOP 이 새 데몬을 끈다는 것이 실물로 확인됐다.
- **2단계 — pull·재빌드 ✅**: `eb27795 → 0295865`(`123fa60` 포함) · `build:main`·`build:renderer` exit 0 · GUI 재실행.
- **3단계 — 고친 빌드 ✅**: STOP id 83 삽입(02:34:29.660Z) → 65초 뒤 드라이런 기동. 로그: `미러 스키마 적용: 0025 → v25` · `기동 기준 시각 2026-10-08T02:35:45.000Z` · 첫 폴링 `기동 전 명령 1건 폐기(expired)` · 이후 80초 이상 가동. 행 83 `status=expired` · `claimed_at=null` · `done_at` 기록 · result *"데몬 기동(서버 …) 전에 요청된 명령 — 실행하지 않고 폐기 (AZ)"*. 텔레그램 1건 사용자 폰 수신 확인(*"⚠️ 데몬 기동 전에 요청된 원격 명령 1건을 실행하지 않았습니다 (STOP 1건) — 이전 데몬을 향한 요청입니다"*).
- **회귀 ✅**: 가동 중 큐 STOP(id 84 · GUI `requestStopViaQueue` 와 같은 본문 · GUI 는 외부 기동 데몬을 STOP 하지 않아 직접 삽입) → 약 2초 뒤 *"원격 STOP 수신"* → 정상 종료 exit 0.
- **마무리 ✅**: pending 0 · daemon.pid 없음 · 하트비트 `running=false` · 드라이런 positions·watchlist 0행.
- 시계: 회사 PC 5회(+301~977ms) · mini_pc 2회(+314·+660ms) — 전부 같은 초.
