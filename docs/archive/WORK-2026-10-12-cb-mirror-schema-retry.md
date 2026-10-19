# 스펙: 후보 CB — 부팅 때 미러 스키마 확인이 **일시 장애**로 실패해도 그 세션 안에서 다시 붙는다

> **상태:** 스펙 확정 2026-10-12 (사용자 착수 결정 · Q1 ⓐ 판정 2026-10-12) · ✅ **구현·커밋 `43f2484`(2026-10-12)** · ✅ **실물 확인 2026-10-19(mini_pc 자연 발생 · §9.1) → 종결·아카이브** · 크기 S · 원격 가시성 축(매매 판정 무변경)
> **배경:** [백로그 후보 CB 절](../WORK-NEXT-backlog.md) — 2026-10-12 mini_pc, PostgREST 장애(타임아웃 → `503 PGRST002`) 중
> 08:55:26 부팅 → `[mirror] 스키마 준비 실패 — 미러 비활성` → Supabase 가 09:19 에 복구됐어도 그 데몬은 **종일 push 0**
> (웹 정지 · v7/v8 오경보 가능 · 웹 STOP 불통). 09:22 수동 재기동으로 복구.

---

## 0. 목적

미러 스키마 확인의 **일시** 실패(네트워크·타임아웃·5xx·408·429)를 세션 영구 비활성이 아니라 **60초 간격 재시도**로 바꾸고,
늦게 켜진 미러가 **부팅 때 놓친 push 와 원격 STOP 폴러**를 되살린다. 영구 실패(부트스트랩 미적용·인증 4xx·설정 오류)는 현행대로 끈다.

## 1. 실측 사실 (스펙의 전제 · 2026-10-12 코드 판독)

| # | 위치 | 사실 | 설계 귀결 |
|---|------|------|-----------|
| F1 | `engine/mirror/index.mjs:138-144` | `ensureSchema` 실패 → `state.cfg = null` · `giveUp()` · 재시도 없음. 파일 머리 주석(10행)은 *"다음 주기에 재시도"* 라고 말한다 | 본 스펙의 대상 |
| F2 | `engine/mirror/schema.mjs:105-114` | `ok:false` 는 세 갈래 — ① `currentVersion` 예외(*"스키마 버전 조회 실패"* — **10/12 은 여기**: 타임아웃 = `status null`, PGRST002 = `503`) ② 대장 부재(*부트스트랩 미적용* + `hint`) ③ v0 에서 마이그레이션 실패. 상태 코드는 문자열 `reason` 으로 뭉개져 호출부가 못 가른다 | 분류를 `ensureSchema` 가 결과에 싣는다(R1) |
| F3 | `index.mjs:262-269 guard` | `markPositions·markWatchlist·markRegime·markDailyRisk·markStrategies·markSettings·markHeartbeat·markTrades` 는 `!state.enabled` 면 **버린다**. `markLog` 만 `!disabled` 동안 버퍼링(상한 200) | 미활성 구간의 mark 는 유실 → 재발행 필요(R9) |
| F4 | `daemon.mjs:1796-1829` | `markPlanAndRegime`·`markDailyRiskIfChanged` 는 **mark 호출 전에 메모 키(`lastRegimeKey`·`lastPlanKey`·`lastDailyRiskKey`)를 전진**시킨다 | 미활성 중 버려진 push 는 메모 때문에 **다시는 안 나간다** → 늦은 활성 시 메모 리셋 필수(R9-d) |
| F5 | `daemon.mjs:780·2470` | 매 tick `markHeartbeat({activeStrategyKey,isTradingDay})` · 정상 완료 시 `markHeartbeat({tickAt})`. `hostId` 는 부팅 1회(2392)뿐 | 하트비트 슬롯은 스키마 무관 병합이라 **재시도 중에도 받아도 안전**(R5) — 받지 않으면 활성 직후 `tickAt` 이 비어 map 이 드레인 시각으로 폴백 = *tick hang 이 살아 보이는* 2026-08-25 결함 재현 |
| F6 | `daemon.mjs:2409-2440` | 명령 폴러는 `mirrorResult?.enabled` 일 때만 시작 · `bootServerMs: hostGuard.serverDateMs ?? null` | 늦은 활성 경로에서도 시작해야 웹 STOP 이 산다(R9-h) |
| F7 | `hostGuard.mjs:203-205` | 가드 SELECT 가 던지면 `READ_FAILED` · `onDate` 미호출 → `serverDateMs = null`. **10/12 이 정확히 이 경우** | 늦게 켜진 폴러가 기준 없음(=기동 전 STOP 도 실행)으로 돈다 → AZ 사고 경로가 장애일에 열린다(R10 · Q1) |
| F8 | `hostGuard.mjs:221-231` | 가드 CLAIM 은 하트비트 행에 `running:true`·`last_seen_at` 을 직접 쓴다 | 가드 성공 + 스키마 실패면 v7 이 5분 뒤 단절 경보 — 현행 동작(무변경) |
| F9 | `commands.mjs:60-90` | `startCommandPoller` 는 `readConfig` 를 스스로 읽고 재귀 타이머로 돈다 · 데몬 호출 1곳(`G-AZ5`) | 시작 함수를 데몬 `main` 안 내부 함수 1곳으로 감싸 두 경로가 공유(R9) |
| F10 | `state.mjs:39 readJSON` | 부재 = `null` · 파싱 실패 = **던짐** | 늦은 재발행의 파일 판독은 try 로 감싼다 · 미지를 빈 배열로 접지 않는다(R9-c) |

---

## 2. 변경 대상

- `engine/mirror/rest.mjs` — `MirrorError` 에 `get isTransient()` 추가
- `engine/mirror/schema.mjs` — `ensureSchema(cfg, { log, onDate })` · `ok:false` 결과에 `transient` 필드
- `engine/mirror/index.mjs` — 활성화 시퀀스를 내부 함수 `activate()` 하나로 · 재시도 타이머 · 재시도 중 수용 규칙 · `stopMirror` 경합 · `consumeLateMirrorActivation()` · `mirrorStatus()` 필드 2개 · 머리 주석 정정
- `engine/commands.mjs` — 순수 함수 `deriveBootServerMs()` export (**Q1 승인 시**)
- `engine/daemon.mjs` — `bootPerfMs` 채집 · 부팅 실패 알림 · 폴러 시작 내부 함수 · 루프의 늦은 활성 블록 · 주석(2380-2383) 정정
- `scripts/test-supabase-mirror.mjs` · `scripts/test-gate.mjs` — §6 게이트
- `docs/SystemDesign.md:761` — 한 문장 추가(일시 장애는 재시도 · 영구는 현행)
- `CLAUDE.md` 재발 방지 조항 1줄(커밋 시 · §8) · `docs/WORK-NEXT-backlog.md` 🔬 ⑤ 행(커밋 시)
- **상태 파일·스키마 변경 없음** — 마이그레이션 불필요. 새 상태는 프로세스 메모리뿐.

---

## 3. 규칙 (결정론)

### R1. 실패 분류 — 소유자는 `MirrorError.isTransient` 하나

1. `MirrorError.isTransient` = `status === null || status >= 500 || status === 408 || status === 429`.
   (`status null` = 타임아웃·연결 실패 — `request()` 가 그렇게 정규화한다.)
2. `ensureSchema` 의 `ok:false` 결과에 `transient: boolean` 을 싣는다.
   - ① `currentVersion` 예외 → `transient = !(e instanceof MirrorError) || e.isTransient`
   - ② 대장 부재(부트스트랩 미적용) → `false`
   - ③ v0 마이그레이션 실패 → `isMissingSchema` 면 `false`(hint 경로) · 아니면 ①과 같은 식
   - `ok:true`(부분 실패 포함)에는 싣지 않는다.
3. **판단 근거:** 비-`MirrorError`(예: 200 본문 JSON 파싱 실패)는 일시로 본다 — 틀리면 대가가 60초당 GET 1건이고, 반대로 틀리면 종일 원격 0이다.
4. `readConfig` 예외·미설정은 `ensureSchema` 에 도달하지 않는다 → 현행 `giveUp` 그대로(재시도 없음 · 반환 모양 무변경).
5. `ensureSchema(cfg, { log, onDate })` — `onDate` 는 **`currentVersion` 의 select 하나에만** 넘긴다(다른 호출자 `candles`·`market-pulse`·`selftest` 는 안 넘기므로 무변경).

### R2. `initMirror` — 호출은 여전히 데몬 1곳 · 첫 시도는 지금처럼 await

1. 머리(기존): `log`·`dryRun`·`stopped=false`·`disabled=false`·`positionTickersSeen = new Set()` (⛔ 이 줄을 `activate` 로 옮기지 마라 — `BT` R1 · 세션 = 프로세스 1회).
   추가: 남은 재시도 타이머 해제 · `retrying=false` · `retryAttempts=0` · `lateActivated=false` · `activatedServerMs=activatedPerfMs=null` · **`startedAt = new Date().toISOString()`**(부팅 시각 · 늦은 활성도 이 값을 쓴다).
2. `readConfig` · 플러시/하트비트 주기 파싱 — 무변경.
3. `const r = await activate(cfg, mode, { late: false })`.
4. 결과 분기:
   - 활성 → `{ enabled: true, version }` (무변경)
   - `r.transient !== true` (영구) → 현행 로그 2종(`스키마 준비 실패 — 미러 비활성: …` + hint 줄) → `giveUp(reason)` → `{ enabled: false, reason }` (**반환 모양 무변경**)
   - `r.transient === true` → `retrying = true` · 재시도 예약(R4) · 로그 1줄 `스키마 준비 실패 — ${MIRROR_SCHEMA_RETRY_MS/1000}초마다 재시도 (매매 영향 없음): ${reason}` → `{ enabled: false, reason, retrying: true }`
5. 재시도 중 `state.cfg` 는 **null 로 둔다**(드레인·`stopMirror` 의 활성 판정이 흔들리지 않게). 재시도는 R2-2 에서 읽은 `cfg` 를 클로저로 쥔다 — ⛔ 재시도마다 `readConfig` 를 다시 부르지 않는다.
6. 시험용 인자 `schemaRetryMs`(기본 `MIRROR_SCHEMA_RETRY_MS`)를 받는다 — **데몬은 넘기지 않는다**(게이트가 잰다). 환경변수로 만들지 않는다.

### R3. `activate(cfg, mode, { late })` — 부팅·재시도가 공유하는 **유일한** 활성화 시퀀스

순서가 규칙이다(현행 `initMirror` 본문 순서를 그대로 옮긴다 — `AU-2` R2-7 · `G-AU2 ⓘ`):

| 단계 | 동작 | 비고 |
|------|------|------|
| a | `r = await ensureSchema(cfg, { log: mlog, onDate: ms => { srv = ms; perf = performance.now() } })` | `index.mjs` 안 `ensureSchema(` 호출은 **이 1곳** |
| b | `if (state.stopped) return { stopped: true }` | `stopMirror` 경합(R6) |
| c | `if (!r.ok) return r` | 분류는 호출자(R2-4 · R4) |
| d | `state.cfg = cfg` · `schemaVersion = r.version` · `activatedServerMs = srv ?? null` · `activatedPerfMs = Number.isFinite(srv) ? perf : null` · `retrying = false` · `enabled = true` | |
| e | `configPushAllowed = await configPushGate(cfg)` | **`markStrategies`·`markSettings` 보다 먼저**(R2-7). 뒤에서 `stopped` 면 return |
| f | 부분 실패 경고(`r.reason`) markLog — 현행 | |
| g | `initCursorIfMissing()` — 현행 | |
| h | `configureWatchdog` + 경고 분기 — 현행(⛔ `/미설정/` 분기 문구 무변경). 뒤에서 `stopped` 면 return | |
| i | `mlog('활성화 — …')` (late 면 `· 부팅 후 재시도 ${retryAttempts}회 뒤` 덧붙임) | |
| j | `markHeartbeat({ mode, running: true, startedAt: state.startedAt, pid: process.pid })` | ⛔ `new Date()` 금지 — 늦은 활성이 데몬 시작 시각을 거짓으로 늦춘다 |
| k | `schedule()` | |
| l | `late` 면: `lateActivated = true` · `markLog('warn','mirror', '미러 지연 활성 — 부팅 때 Supabase 스키마 확인 실패 · 재시도 N회 뒤 연결 · 그 사이 원격 기록(하트비트·포지션·명령) 없음 · 매매 무영향')` | `[mirror]` 로그는 원격에 안 가므로 따로 1건 |

### R4. 재시도 루프

1. 간격 **`MIRROR_SCHEMA_RETRY_MS = 60_000` 고정**(export · 백오프 없음 · 설정 플래그 없음). 재귀 `setTimeout` + `unref()` — 겹침 원리적 0.
2. 한 번의 시도: `if (state.stopped || !state.retrying) return` → `retryAttempts += 1` → `r = await activate(cfg, mode, { late: true })`.
   - 활성 → 끝(타이머 재예약 없음).
   - `r.stopped` → 끝.
   - `r.transient !== true` → **영구로 확정**: 현행 실패 로그 2종 → `retrying = false` · `disabled = true` · `logQueue` 비움 · 하트비트 슬롯 비움 · 끝.
   - 그 밖(일시) → `retryAttempts % 10 === 0` 일 때만 로그 `스키마 재시도 ${n}회째 실패 (계속): ${reason}` → 재예약.
3. **시도 횟수 상한 없음** — 세션이 상한이다(거래일 08:55~15:40 = 405분 → 최대 405 GET). 상한을 두면 그 뒤가 오늘의 결함 그대로다.
4. 실패한 시도 1회의 비용 = **`GET schema_version` 1건**(타임아웃 8초 · tick 밖 타이머). 성공한 시도는 부팅 활성화와 같은 호출 수(1회).

### R5. 재시도 중(`retrying === true`) mark 수용 규칙

| 함수 | 재시도 중 | 이유 |
|------|-----------|------|
| `markHeartbeat` | **슬롯에 병합한다** | 스키마 무관 병합(매핑은 드레인 시점) · F5 — 활성 직후 `tickAt` 이 "마지막 정상 tick" 을 말해야 한다 |
| `markTrades` | **플래그를 세운다** | 커서 기반이라 스키마 무관 |
| `markPositions` | **슬롯은 버리고 `positionTickersSeen` 에만 기록**(`positionRows` 와 같은 `p?.ticker` 필터) | `BT` 집합의 정의 = *"이 세션에 로컬에 가졌던 티커"*. 공백 중 청산된 종목이 집합에 없으면 원격 행이 영영 남는다(유령 → `AU` 동기화 입력) |
| `markLog` | 현행(버퍼 · 상한 200) | |
| 나머지(`markWatchlist`·`markWatchPrice`·`markRegime`·`markDailyRisk`·`markStrategies`·`markSettings`) | 현행대로 버린다 | 매핑이 `schemaVersion`·`configPushAllowed` 에 의존 — 활성 전에는 모른다. 데몬이 R9 에서 재발행 |

- 초기화 **전**(`initMirror` 미호출) 과 영구 비활성(`disabled`) 에서는 전부 현행(버림) — 기존 단언 *"초기화 전 mark 는 무동작"* 유지.

### R6. `stopMirror` 경합

1. `!state.enabled` 이면: `stopped = true` · 재시도 타이머 해제 · `retrying = false` · **네트워크 0** · return.
2. 활성이면 현행.
3. 진행 중인 시도는 R3-b·e·h 의 `stopped` 검사로 활성화·드레인 예약 없이 끝난다(`schedule()` 도 `stopped` 를 본다).

### R7. `consumeLateMirrorActivation()` (export)

`lateActivated` 가 참이면 `false` 로 내리고 `true` 반환 · 아니면 `false`. **늦은 활성 1회당 정확히 1번 참.** 부팅 첫 시도 성공은 `late:false` 라 세우지 않는다.

### R8. `mirrorStatus()`

기존 필드 + `activatedServerMs`·`activatedPerfMs`(활성 전 `null`). 그 밖의 소비자 없음.

### R9. 데몬 배선 (`engine/daemon.mjs::main`)

1. **`const bootPerfMs = performance.now()` 를 `guardRemoteDaemon(` 호출 바로 앞**에 둔다(R10 의 기준점 · 가드 SELECT 이전이라 유도값이 이르게 기운다).
2. `initMirror` 직후: `mirrorResult?.retrying` 이면 `log(…)` + `notifySafe(MIRROR_RETRY_MSG)` **1건**. 부팅 mark 블록(2392-2404)은 무변경.
3. 폴러 시작을 `main` 안 내부 함수 `startRemoteStop()` 하나로 감싼다 — 래치 `remoteStopStarted`(두 번째 호출 no-op) · 본문은 현행 `startCommandPoller({…})` 그대로, `bootServerMs` 만 R10. 부팅: `if (mirrorResult?.enabled) startRemoteStop()`. ⛔ `startCommandPoller(` 리터럴은 데몬에 **1곳**(G-AZ5 유지).
4. **늦은 활성 블록** — `while` 루프에서 `await lateBaseEquityPass()` 바로 뒤:
   `if (!shutdownRequested && consumeLateMirrorActivation()) { … }` — 본문 순서:

   | 단계 | 동작 |
   |------|------|
   | a | `if (strategies) markStrategies(strategies)` |
   | b | `if (settings) markSettings(settings, strategies)` |
   | c | `pos = readJSON(POSITIONS_FILE)` (try) — `pos && Array.isArray(pos.positions)` 일 때만 `markPositions(pos)`. ⛔ `?? { positions: [] }` 로 접지 마라(실거래면 집합 안 티커를 지우는 DELETE 가 된다 · 미지 ≠ 0건) |
   | d | `lastRegimeKey = null` · `lastPlanKey = null` · `lastDailyRiskKey = null` (F4 — 없으면 공백 중 버려진 국면·계획·손익이 영영 안 나간다) |
   | e | `markPlanAndRegime(readJSON(REGIME_FILE), loadTodayPlan())` (try) |
   | f | c 가 유효했으면 `markDailyRiskIfChanged(pos)` |
   | g | `markTrades()` |
   | h | **`startRemoteStop()` — a~g 의 예외와 무관하게 실행**(`finally`) |
   | i | `log` + `notifySafe(MIRROR_RECOVERED_MSG)` 1건 (`finally` 안 · h 뒤) |

   - 위치가 tick 경계인 이유: mark 는 호출 순간 매핑하므로 tick 도중(await 사이)에 부르면 반쯤 갱신된 상태를 올린다. tick 은 유계라 지연 상한이 있다.
   - 하트비트(`hostId`·`isTradingDay`·`tickAt`)·`markTrades` 는 R5 로 이미 슬롯에 있다 — g 는 무해한 중복이다.
5. **문구** — 둘 다 평문 · `parse_mode` 없음 · URL·키·사유 원문 미적재 · *"미설정"* 0 · 간격 숫자는 `MIRROR_SCHEMA_RETRY_MS` 에서 파생(⛔ 리터럴 `60`).
   - `MIRROR_RETRY_MSG`: `⚠️ Supabase 미러 연결 실패 — 웹 화면·원격 STOP·클라우드 감시자가 이 데몬을 보지 못합니다` / `${N}초마다 자동으로 다시 연결합니다 — 데몬을 다시 시작할 필요 없습니다` / `매매·손절 감시는 정상입니다`
   - `MIRROR_RECOVERED_MSG`: `✅ Supabase 미러 연결 복구 — 웹 화면·원격 STOP·클라우드 감시자 재개 (부팅 후 ${분}분)` (분 = `(performance.now() − bootPerfMs)/60000` 반올림)
6. ⛔ **늦은 활성에서 `guardRemoteDaemon` 을 다시 부르지 않는다**(`BB`: 막는 것은 기동뿐 · 가동 중 데몬을 멈출 사유가 없다 · 호출 1곳 `G-BB1 ⓐ`). 잔여는 §7.

### R10. 늦은 폴러의 기동 기준 시각 (**Q1 — 권장안 ⓐ 기준**)

`deriveBootServerMs({ guardServerMs, activatedServerMs, activatedPerfMs, bootPerfMs })` — `engine/commands.mjs` export · 순수 · 던지지 않는다.

1. `Number.isFinite(guardServerMs)` → **`guardServerMs` 그대로**(AZ 현행 · 가드가 읽힌 날은 동작 변화 0).
2. 아니고 세 값이 모두 유한하며 `activatedPerfMs >= bootPerfMs` → `Math.floor((activatedServerMs − (activatedPerfMs − bootPerfMs)) / 1000) * 1000`.
3. 그 밖 → `null`(AZ 현행 = 기준 없음 → 실행).

- 왜 AZ 조항(*⛔ 로컬 시계·시간 창 금지*)과 충돌하지 않나: 쓰는 시각은 **서버 `Date`** 이고 로컬은 **단조 경과(`performance.now`)** 만 뺀다 — 벽시계 비교도 고정 창도 아니다. 오차는 전부 **이른 쪽**(응답 수신 시각 기준 경과 · `Date` 초 내림 · `bootPerfMs` 가 가드 SELECT 앞) → 기동 직후 STOP 을 잘못 버리지 않는다.
- 부팅 첫 시도에 미러가 켜졌지만 가드가 `READ_FAILED` 인 날도 같은 함수를 탄다(기준이 `null` 대신 유도값이 된다 — AZ ⓔ *"기준 없음"* 경로는 `commands.mjs` 에 그대로 남는다).
- **Q1 이 ⓑ(현행 유지)로 판정되면** 2번 줄을 지우고 `bootServerMs: hostGuard.serverDateMs ?? null` 을 유지한다(함수도 만들지 않는다).

---

## 4. 불변식

- 미러는 매매를 인질로 잡지 않는다 — 재시도는 tick 밖 타이머 · 모든 요청에 기존 타임아웃(8초) · 어떤 실패도 호출부로 던지지 않는다 · ⛔ `process.exit` 형 워치독 0.
- `initMirror` 호출은 데몬 `main` **1곳** · `ensureSchema(` 는 `index.mjs` 에 **1곳**(`activate`) — 부팅·재시도가 같은 순서를 탄다.
- `configPushGate` 는 늦은 활성에서도 `markStrategies`·`markSettings` 보다 먼저다(R3-e → R9-4a·b).
- `positionTickersSeen` 초기화는 `initMirror` 에만 — 재시도·활성화가 리셋하지 않는다(`BT` R1). 실거래 DELETE 는 여전히 `ownedTickerDeleteFilter` 뿐.
- `last_seen_at` = 마지막 **정상 tick** 시각 — 늦은 활성의 첫 하트비트도 드레인 시각으로 폴백하지 않는다(R5).
- 하트비트 `startedAt` = 데몬 부팅 시각(늦은 활성 시각 아님).
- 영구 실패의 동작·반환 모양·로그는 현행과 같다(재시도 0).
- 원격 STOP 폴러는 세션당 최대 1회 시작. 기동 전 STOP 은 기준을 얻은 한 실행하지 않는다(AZ).
- 데몬 텔레그램은 미러 사유로 **세션당 최대 2건**(실패 1 · 복구 1).

## 5. 토큰·비용 영향

- **LLM +0회/일**(전부 룰).
- **KIS +0.**
- **Supabase:** 증가는 **실패 중에만**. 실패 시도 1회 = `GET /rest/v1/schema_version` 1건(60초당). 거래일 최악(08:55 부팅 ~ 15:40 종료 내내 장애) **≤ 405건/일** · 휴장일 종일 가동 최악 ≤ 1,440건/일. 정상 활성 상태의 하트비트 upsert(30초당 1건 = 2,880건/일)보다 **적다** — 장애일의 총 호출은 정상일 이하. 무료 티어는 요청 수 과금이 없고 송신량은 1건 ~1KB 수준. → 제0원칙 승인 대상 아님(판단 근거를 남긴다).
- **텔레그램:** 장애일 +2건(부팅 실패 1 · 복구 1). 정상일 0.

## 6. 게이트

### 6.1 `scripts/test-supabase-mirror.mjs` (스텁 HTTP 서버 · 행동) — 모든 활성화 시험은 `schemaRetryMs: 200`

스텁에 모드 2종 추가: `pgrst002`(모든 요청 `503` + `{"code":"PGRST002",…}`) · `unauth`(`401`). 기존 `fail`(500)·`hang`·`missing`(404 PGRST205) 재사용. 각 블록 끝에서 `stopMirror` 로 타이머를 끊는다(싱글턴).

| ID | 시나리오 | 단언 |
|----|----------|------|
| **G-CB1** ⓐ | `pgrst002` 로 `initMirror` | `{enabled:false, retrying:true}` · `enabled false` · 실패 중 `POST daemon_heartbeat`·`positions` **0건** |
| ⓑ | 이어서 재시도 중 `markHeartbeat({tickAt:T0, hostId:'H', isTradingDay:true})`·`markLog(…'공백 중 경보')`·`markTrades()` → 모드 `ok` | `waitFor(enabled)` · `consumeLateMirrorActivation()` 첫 호출 `true` · 둘째 `false` · 첫 하트비트 행 `last_seen_at === T0`(★ 드레인 시각 아님) · `host_id === 'H'` · `running true` · `started_at` = `initMirror` 호출 시각(활성 시각보다 ≥200ms 이름) · `daemon_logs` 에 *'공백 중 경보'* 와 *'미러 지연 활성'* 둘 다 |
| ⓒ | `hang` 로 시작 → `ok` | ⓐ·ⓑ 의 활성 단언 재사용(타임아웃 = 일시) |
| ⓓ | `missing` 으로 `initMirror` | 반환이 `{ enabled:false, reason:'부트스트랩 미적용' }` 와 **deepEqual**(`retrying` 키 없음) · 3×간격 뒤 추가 요청 **0건** |
| ⓔ | `unauth` 로 `initMirror` | ⓓ 와 같다(영구) |
| ⓕ | `fail` 로 시작 → 2회 실패 뒤 `missing` | 영구 확정 → 이후 요청 0 · `markLog` 가 쌓이지 않는다(기존 *"비활성 확정 후"* 단언과 같은 방식) |
| ⓖ | `fail` 로 시작 → `stopMirror()` → `ok` → 3×간격 대기 | 요청 **0건** · `enabled false` · `consume…()` `false` |
| ⓗ | `fail` 로 시작해 2,100ms 관찰 | `GET /rest/v1/schema_version` 수 = 1 + ⌊2100/200⌋ ±1 · 그 밖의 경로 요청 **0** (실패 시도 1회 = GET 1건) |
| ⓘ | `dryRun:false` · `fail` 로 시작 · 재시도 중 `markPositions({X,Y})` → `markPositions({X})` → `ok` → 활성 후 `markPositions({X})` | positions DELETE **정확히 1건**이고 필터가 `ownedTickerDeleteFilter(['Y'])` · `not.in` 0 |
| ⓙ | `fail` 로 시작 → `ok` · 활성 후 `markStrategies`·`markSettings` | 원격 `select settings`·`select strategies`(게이트)가 settings·strategies push **보다 먼저** · push 가 나간다(`AU-2` R2-7 이 늦은 경로에서도 산다) |

### 6.2 `scripts/test-gate.mjs` (소스 grep + 순수 함수 값)

| ID | 단언 |
|----|------|
| **G-CB2** 분류 값 | `new MirrorError('',{status})` 의 `isTransient`: `null·500·503·408·429` → true · `400·401·403·404` → false. `ensureSchema` 결과(스텁 deps 또는 mirror 테스트에서 export 된 값으로): 503 → `{ok:false, transient:true}` · 404 PGRST205 → `transient:false` + `hint` |
| **G-CB3** 활성화 단일 소유 | `index.mjs` 의 `ensureSchema(` 호출 **1건**이고 `async function activate(` 본문 안 · `activate` 본문 순서 `ensureSchema(` < `state.stopped` < `state.schemaVersion = r.version` < `state.enabled = true` < `configPushGate(cfg)` < `initCursorIfMissing()` < `configureWatchdog(` < `markHeartbeat(` < `schedule()` < `lateActivated = true` · `markHeartbeat(` 인자에 `startedAt: state.startedAt` · `new Date()` 를 `startedAt` 에 넣는 줄 0 |
| **G-CB4** 재시도 | `MIRROR_SCHEMA_RETRY_MS === 60_000` · 재시도 타이머에 `.unref` · `initMirror` 본문에 `positionTickersSeen = new Set()` 1건 · `activate`·재시도 함수 본문에 0건 · 재시도 함수에 `readConfig(` 0건 · `stopMirror` 의 비활성 분기가 재시도 타이머를 해제 |
| **G-CB5** 데몬 배선 | `main` 안 `initMirror(` **1건**·인자에 `schemaRetryMs` 0 · 리포 전역(engine·scripts 비테스트) `initMirror(` 호출 1곳 · `bootPerfMs = performance.now()` 가 `guardRemoteDaemon(` **앞** · `consumeLateMirrorActivation()` 이 `lateBaseEquityPass()` **뒤** · 늦은 블록에서 `lastRegimeKey = null`·`lastPlanKey = null`·`lastDailyRiskKey = null` 이 `markPlanAndRegime(` 앞 · `markStrategies(` < `markSettings(` · 늦은 블록에 `?? { positions: [] }` 0 · `startRemoteStop()` 이 `finally` 안 · 두 문구에 `미설정`·`parse_mode`·`http` 0 · 숫자 `60` 리터럴 0 |
| **G-CB6** 기준 유도 (Q1 ⓐ 일 때) | `deriveBootServerMs` 값: 가드 유한 → 가드값(다른 인자 무시) · 가드 null + (srv=1_000_500, actPerf=5_000, bootPerf=1_000) → `996_000`(내림) · `activatedPerfMs < bootPerfMs` → null · srv null → null · 결과 ≤ `srv − (actPerf − bootPerf)` 항상 |
| **기존 게이트 갱신** | `G-AU2 ⓘ` — 잴 범위를 `initMirror` 대신 `activate` 본문으로(단언 의미 무변경) · `G-BT1 ⓖ` — *"markPositions(guard 안)"* 를 *"활성 = 슬롯+집합 · 재시도 중 = 집합만"* 으로 · `G-AZ5` — `bootServerMs: hostGuard.serverDateMs` 리터럴 대신 `deriveBootServerMs({ guardServerMs: hostGuard.serverDateMs` (Q1 ⓑ 면 무변경) |

### 6.3 역주입 (판정은 **exit code 만** · 각 1회 되돌려 빨강 확인 후 원복)

| # | 주입 | 잡아야 하는 게이트 |
|---|------|-------------------|
| 1 | 일시 분기를 `giveUp` 으로 | G-CB1 ⓐ·ⓑ |
| 2 | R3-b 의 `stopped` 검사 삭제 | G-CB1 ⓖ |
| 3 | `positionTickersSeen = new Set()` 을 `activate` 로 이동 | G-CB4 · G-CB1 ⓘ |
| 4 | `markHeartbeat` 재시도 수용 제거(guard 로 복귀) | G-CB1 ⓑ(`last_seen_at ≠ T0`) |
| 5 | `startedAt: new Date().toISOString()` | G-CB1 ⓑ · G-CB3 |
| 6 | `isTransient` 에 `>= 400` | G-CB2 · G-CB1 ⓓ·ⓔ |
| 7 | 늦은 블록의 메모 리셋 삭제 | G-CB5 |
| 8 | `deriveBootServerMs` 를 `Math.ceil` 로 | G-CB6 |
| 9 | 재시도 함수가 `readConfig()` 재호출 | G-CB4 |

## 7. 비범위 · 수용 잔여

- **늦은 활성에서 다른 PC 가드 재실행 없음** — 가드가 `READ_FAILED` 였던 부팅은 지금도 기동을 계속하고(`BB`), 첫 시도에 미러가 켜졌다면 지금도 `running:true` 를 올린다. 늦은 활성은 그 상태를 **시간만 늦춰** 재현할 뿐이다.
- **세션 중 마이그레이션 재시도 없음** — `ensureSchema` 가 `ok:true` 부분 실패(v>0)로 돌아오면 그 세션은 그 버전에 머문다(현행).
- **`configPushGate` 판독 실패** → 그 세션 settings·strategies push 생략(현행 · 다음 `sync-state` 가 맞춘다).
- **로그 큐 상한 200** — 긴 장애에서 오래된 줄부터 밀린다(활성 후 오프라인과 같은 현행 정책).
- **늦게 실행되는 STOP** — 부팅 뒤·활성 전에 눌린 STOP(로컬 네트워크만 끊긴 경우)은 활성 시점에 실행된다. AZ 정책(기준 뒤 STOP 은 실행 · 시간 창 금지) 그대로이고 `🛑 원격 STOP 수신` 텔레그램이 나간다.
- **v7/v8 오경보** — Supabase 자체 장애면 감시자도 같이 멈추고, 복구 후 늦은 활성까지 ≤ 60초 + tick 1회 사이에 v8 이 울릴 수 있다(수용).
- **포착가(`captured_price`)** — 공백 중 시세는 올라가지 않으므로 그 세션 첫 포착가가 활성 뒤 가격이 될 수 있다(표시 축).
- 설치본 반영은 재설치(빌드) 때 — 두 PC 같은 날 배포 권장(동작은 PC 단위라 섞여도 해는 없다).

## 8. 배정

| 작업 | 담당 |
|------|------|
| R1~R10 구현 · §6 게이트 · 역주입 9건 · `SystemDesign.md:761` 1문장 · `index.mjs` 머리 주석·`daemon.mjs:2380-2383` 주석 정정 | `trading-engineer` |
| 리뷰 (차단 태그 `race:`(R6·R9 위치) · `stoploss:`(STOP 기준 R10) · `bug:`(메모 리셋·BT 집합) 중점) | `code-reviewer` |
| 커밋 — **같은 커밋에** `CLAUDE.md` 재발 방지 1줄 + 백로그 🔬 ⑤ 행 + CB 표 행 갱신 · 사용자 요청 시 | `git-release-manager` |

`CLAUDE.md` 재발 방지 조항(초안 · 커밋 시 추가):
> ⛔ **미러 스키마 확인의 일시 실패를 세션 영구 비활성으로 되돌리지 마라 (`CB`).** 2026-10-12 PostgREST 장애 1회가 그날 웹·하트비트·원격 STOP 을 0 으로 만들었다. 분류 소유자는 `MirrorError.isTransient` 하나 · 활성화 시퀀스는 `activate()` 1곳(부팅·재시도 공유) · ⛔ 재시도가 `positionTickersSeen` 을 리셋하지 마라 · ⛔ 늦은 활성의 재발행에서 메모 리셋(`lastRegimeKey`·`lastPlanKey`·`lastDailyRiskKey`)을 빼지 마라 · ⛔ 재시도 중 `markHeartbeat` 수용을 지우지 마라(활성 직후 `last_seen_at` 이 드레인 시각이 된다).

## 9. 검증

1. `docs/COMMANDS.md` 의 회귀 명령으로 `test-supabase-mirror` · `test-gate` 전부 ✅ + §6.3 역주입 9건 각각 exit ≠ 0 확인.
2. `npm --prefix gui run build:renderer` · `build:main` 통과(GUI 무변경이지만 세션 규약).
3. 정상 경로 무변경 스모크 — 설치본 데몬이 꺼져 있을 때(계좌 잠금) `node --env-file=.env engine/daemon.mjs --dry-run --once`: 로그에 `[mirror] 활성화` · `[commands] 기동 기준 시각 <iso>`(가드 값) · 재시도·복구 문구 **0**.
4. **🔬 실물 확인 — 실측 대장 ⑤(장애가 저절로 나는 날 · ⛔ 일부러 만들지 마라)** 에 커밋 시 행 추가:
   `CB` | 부팅 시 Supabase 장애 → `[mirror] 스키마 준비 실패 — 60초마다 재시도` + 텔레그램 1건 → 복구 후 ≤ 60초 + tick 1회 안에 `미러 지연 활성`(웹 `daemon_logs`) · 텔레그램 복구 1건 · 웹 하트비트 신선 · `[commands] 활성화` + 기준 시각(가드 실패였다면 유도값) | 이 스펙 §9
   - **스텁으로 대체되는 것:** 분류·재시도 간격·요청 수·경합·BT 집합·하트비트 `tickAt`·R2-7 순서(§6.1 전부).
   - **실물에서만 보이는 것:** 실제 PGRST002/타임아웃이 `isTransient` 로 분류되는지(응답 모양) · 늦은 활성 뒤 웹 화면 복귀 · 텔레그램 2건 수신 · v8 오경보 여부.

### 9.1 실물 확인 결과 — 2026-10-19 mini_pc (자연 발생 · ✅ 통과)

**장애:** Supabase PostgREST 가 DB 연결 풀 타임아웃(`PGRST003` *"Timed out acquiring connection from connection pool"*) → 스키마 캐시 적재 실패 → 전 요청 `503 PGRST002`(08:00 이전 ~ 09:57 KST · 대시보드 PostgREST `Unhealthy` · DB 는 `Healthy`). 사용자가 대시보드에서 복구 확인 09:57.

| 항목 | 결과 |
|------|------|
| 부팅 시 장애 → 재시도 + 텔레그램 1건 | ✅ 08:55 `웹 연결 끊김 — 매매·손절 감시는 정상 … 60초마다 자동 재연결` · 데몬 기동 08:55:28 · 자동 START 성공 08:56 |
| 실제 오류의 분류 | ✅ 데몬 쪽 `타임아웃 8000ms`(`status null`) · 서버 쪽 `503 PGRST002` — 둘 다 `isTransient` · `isMissingSchema`(404 + PGRST205/202) 오분류 없음 |
| 복구 후 ≤ 60초 + tick 1회 | ✅ 09:57:14 60회째 시도 타임아웃 → **09:58:14 61회째 `활성화 — 스키마 v30 … 부팅 후 재시도 61회 뒤`** (같은 활성화에서 `0030` 적용 → v30) |
| 웹 `daemon_logs` 1건 | ✅ id 81 `미러 지연 활성 … 재시도 61회 뒤 연결` (09:58:14) |
| 텔레그램 복구 1건 | ✅ `✅ 웹 연결 복구 — 부팅 후 63분` (사용자 수신 확인) |
| 웹 하트비트 | ✅ `last_seen_at` 09:58:42 · `started_at` 08:55:28 유지(활성화 시각으로 덮이지 않음) · 웹 화면 정상(사용자) |
| `[commands]` 기준 시각 (가드 `READ_FAILED` → 유도값 · R10) | ✅ `2026-10-18T23:55:17.000Z` — 부팅 로그 23:55:17.868Z 보다 이른 쪽(초 올림 없음) · 기동 전 STOP 없음(최신 명령 10/16 `done`) → `expired` 대상 0 |
| 재발행·드레인 | ✅ 재발행 실패 3종 0건 · 활성화 뒤 `[mirror]` 오류 0건 |
| v8 오경보 | ✅ 0건 |

**부수 관측:** Supabase PostgREST 로그에 같은 요청이 **1.5초 안에 정확히 6건씩** 찍혔다(`schema_version`·GUI 폴링 `positions` 등 전부 · 출발지 `127.0.0.1`). 데몬 재시도는 1회 = GET 1건(코드·같은 시각 node 프로세스 확인)이라 **우리 쪽 요청 증폭이 아니다** — Supabase 앞단 게이트웨이의 upstream 재시도로 추정(미확인 · 조치 없음).

## 10. 사용자 판정 질문

**Q1. 가드가 `READ_FAILED` 인 날, 늦게 켜진 원격 STOP 폴러의 "기동 기준 시각"을 어떻게 잡을까요?** (10/12 이 바로 이 경우였습니다)
- **ⓐ (권장) 유도한다** — 미러가 붙은 순간의 **서버 시각**에서 부팅 이후 **경과 시간**을 빼서 기준을 만든다(R10). 기동 전에 남아 있던 STOP 은 지금처럼 버리고 텔레그램으로 알립니다. 오차는 전부 "더 이른 기준" 쪽이라 부팅 직후에 누른 STOP 을 잘못 버리지 않습니다. AZ 조항의 *"로컬 시계 금지"* 와는 다른 방식(서버 시각 + 단조 경과)이라 `CLAUDE.md` AZ 조항에 한 줄 보충합니다.
- **ⓑ 현행 유지** — 기준 없음 → 폴러가 **기동 전 STOP 도 실행**합니다. 장애일에 전날 밤 눌러 둔 STOP 이 남아 있으면 미러가 붙는 순간 데몬이 꺼지고 그날 손절 감시가 0 이 됩니다(AZ 사고와 같은 경로 · 확률은 낮음).

> ✅ **판정 2026-10-12 — ⓐ (사용자).** R10 2번 줄 · `deriveBootServerMs` · `G-CB6` · `G-AZ5` 갱신을 그대로 구현한다.

---
면책: 본 문서는 모의투자 시스템의 내부 설계 문서이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
