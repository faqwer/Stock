# 스펙: 장전 1단계 KIS 일시 장애 재시도 — 마감 시각까지 61초 간격 (후보 `BH`)

> 상태: ✅ **종결 2026-10-29 — 실물 통과**(10-29 08:00 자동 1단계: KIS 일시 장애 → 재시도 성공 · 텔레그램 *"KIS 일시 장애로 2회 시도 후 완료"* · 지수 오류 HTTP 상태(§8.4 Q1 재료)는 미기록) · 옛 상태: ✅ **구현·리뷰·커밋 완료 (2026-09-30)** · ⏳ **실물 확인 대기 — KIS 장애일 08:00 자동 1단계**(`BG-3` 이후 1단계 발화는 08:00 · 본문의 08:30 은 작성 당시 시각이고 마감·kill 은 `STAGE_TIMES` 파생이라 따라 움직인다)(재시도 후 성공 또는 마감 실패 알림의 `원인:`·`시도:` 줄) · 확인 뒤 아카이브 · 리뷰 1회차 차단 0 · 권고 5건 반영 · `test-gate` 762건
> 원천: [백로그 `BH`](WORK-NEXT-backlog.md) · 선례 [`BE`](archive/WORK-2026-09-28-stage2-quote-retry.md)(`transient` 표식 규약)
> ⛔ 구현·리뷰·커밋 전에 아카이브로 옮기지 마라(2026-08-31 실패 사례).

## 1. 목적

08:30 자동 1단계가 KIS 일시 장애(무응답·5xx·토큰 발급 1분 제한) 한 번으로 그날 계획을 통째로 잃지 않도록, **일시 오류일 때만** 1단계를 61초 간격으로 **마감 시각까지** 다시 돌린다.

## 2. 착수 전 확인 (코드·로그로 닫음 · 재추론 금지)

| # | 질문 | 확인 결과 (근거) |
|---|---|---|
| 1 | 부모는 어느 자식이 실패했는지 무엇으로 아나 | `scripts/premarket.mjs::runStage` 가 `spawnSync` 로 자식을 실행하고 **stderr 는 `inherit`** 한다. 부모가 아는 것은 **`r.status`(종료 코드)·`r.error`·단계명 문자열**뿐이다. 자식은 모든 예외를 `main().catch → exit 1` 로 접는다(`market-indicators.mjs:178-181` · `screen-candidates.mjs:515-518`). 그래서 지금 텔레그램 사유가 *"종료 코드 1"* 이다(`logs/premarket-2026-09-29.log` 8·19·30·41행). |
| 1′ | 1단계 스텝 순서 | `runSyncStep()`(결과 무시 · 던지지 않음) → `market-indicators` → `decide-regime`(KIS 0건 · `regime.json` 원자 쓰기 1개) → `screen-candidates`(`acquireBuildPlanLock` · 토큰 · 거래량 순위 2건 · 캔들 ~180건 · 캔들 캐시 · 재무 워밍) → 부모가 `premarket-stage1-<날짜>.json` 원자 쓰기 → 성공 텔레그램 1건. |
| 2 | 토큰 경로 오류 형태 | `engine/kis/auth.mjs::getToken` 은 **속성 없는 `new Error(문자열)`** 만 던진다. ⓐ `fetch` reject → `KIS 토큰 발급 실패: 타임아웃 8000ms` ⓑ `!res.ok` → `KIS 토큰 발급 실패 (<status>): <본문>` — **`EGW00133` 은 HTTP 403 + JSON `{"error_code":"EGW00133",…}`**(09-29 로그 29행 실물) ⓒ `access_token` 부재. |
| 2′ | 지수 조회 경로 오류 형태 | 🚨 **`market-indicators.mjs` 의 `fetch` 2곳(46·80행)에 타임아웃이 없고 `res.ok` 검사도 없다.** 서버가 TCP 만 붙고 무응답이면(09-29 관측 형태) **자식이 무한 대기**하고 부모 `spawnSync` 도 무한 대기 → GUI 10분 kill 까지 간다. 5xx 비-JSON 본문이면 `res.json()` 이 `SyntaxError` 를 던진다(분류 불가). `rt_cd !== '0'` → `지수 … 조회 실패: <msg1>`. |
| 2″ | 같은 결함의 다른 1단계 fetch | `screen-candidates.mjs:111`(거래량 순위) · `financial-snapshot.mjs:80·99`(재무 워밍 — 2단계 `build-plan` 도 쓴다) **타임아웃 없음**. 캔들(`quote.mjs::getCandles` 15초)·토큰(8초)은 있다. CLAUDE.md 함정 *"새 아웃바운드 fetch 에는 반드시 타임아웃"* 위반이 1단계 경로에 5곳 남아 있다. **타임아웃 없이는 재시도 루프가 제어권을 되찾지 못한다** — 이 스펙의 선결 조건이다. |
| 2‴ | 토큰 캐시 read-modify-write 경합 (`BE-2` 리뷰 지적) | `writeCached` 는 비원자 RMW(`writeFileSync` 직접). **1단계 창에서 동시 기록자는 없다** — 데몬은 `premarket.mjs` 첫머리 가드 + `acquireBuildPlanLock` 으로 배제, 자식은 `spawnSync` 로 **순차**, GUI main 은 KIS 무접촉(후보 P 게이트). 찢긴 파일은 `readCached` 가 파싱 실패 → 재발급으로 흡수(최악 `EGW00133` → 이 스펙에서 일시 오류로 재시도). **이 스펙에서 고치지 않는다**(§9 비범위). |
| 3 | 재실행 소유자 | GUI `runPremarket` 은 `premarket.mjs` 를 **`PREMARKET_TIMEOUT_MS`(10분) 벽시계 kill** 로 spawn 한다(`premarket.ts:467-475`). 08:30 에서 23분 루프를 돌면 **08:40 에 죽는다** → 벽시계 상한을 1단계 자동 실행에 한해 바꿔야 한다. 실패 텔레그램은 **자식(`premarket.mjs` catch)이 보낸다** — GUI 가 재spawn 을 소유하면 시도마다 알림이 나간다. `premarketRunning()` 은 GUI `running` 플래그 하나다(`registerPremarket` 의 `setPremarketProbe`). |
| 3′ | 시각 원천 | `STAGE_TIMES = ['08:30','09:03']` · `PREMARKET_MAX_MINUTES = PREMARKET_TIMEOUT_MS/60_000 = 10` · `TRIGGER_POLL_MS = 20_000` — 전부 `gui/main/premarket.ts`(TS). `premarket.mjs` 는 이것을 import 할 수 없다 → **GUI 가 계산해 넘겨야** 리터럴 사본이 안 생긴다. 1단계 실경로 최대 7분 25초(재무 캐시 콜드 · `AG` 아카이브 §V.1) — 당시엔 `sync-state` 스텝(AU-4 · 상한 90초)이 없었다. |
| 4 | 재시도 멱등성 | `market-indicators` 읽기 전용(stdout) · `decide-regime` 은 `regime.json` 원자 덮어쓰기(텔레그램·append 0 · grep 확인) — 실패 시도가 남긴 `regime.json` 은 다음 시도가 같은 날짜로 덮고, stage1 파일은 **성공한 시도에서만** 같은 `regime` 으로 쓰인다(2단계 `regime-mismatch` 검사와 정합). `screen-candidates` 락은 `process.on('exit')` 해제 + 죽은 pid 는 stale 무시(`daemonPid.mjs`) · 캔들 캐시 `unchanged` 판정 · 재무 캐시 TTL — 전부 재실행 무해. **`sync-state` 는 재실행 시 충돌·실패마다 텔레그램 1건을 스스로 보낸다** → 재시도 대상에서 뺀다. |
| 5 | 수동·CLI 경로 | 수동 버튼 = `stage=null` 전체 실행(`runPremarket` 주석) · 장중(`AH`)에는 마감이 이미 지났다. CLI 는 사람이 앞에 있다. |
| 6 | `AV` 사유 규약 | `build-plan` 제외 사유는 **push 지점에서 코드로** 붙이고 알림은 `label`·건수만 싣는다(`formatScreeningFailure`). ⛔ 사후 문자열 파싱 · ⛔ `stderrTail` · 경로를 텔레그램에 금지(`redactPaths` 는 사본만 치환). |

## 3. 변경 대상

- `engine/kis/auth.mjs` — 토큰 오류 태깅 · 종료 코드 규약 상수·헬퍼 export(아래 R1·R2).
- `scripts/market-indicators.mjs` — `fetch` 2곳 타임아웃 · `res.ok` 검사 · 태깅 · `catch` 종료 코드.
- `scripts/screen-candidates.mjs` — `volumeRank` `fetch` 타임아웃 · 태깅 · `main().catch` 종료 코드.
- `scripts/financial-snapshot.mjs` — `fetch` 2곳 타임아웃만(태깅 없음 — 워밍은 실패를 삼킨다).
- `scripts/premarket.mjs` — 1단계 재시도 루프 · 실패 사유 코드 · 알림 문구 · 파일 머리 주석(*"자동 재시도는 없다"* 정정).
- `gui/main/premarket.ts` — 자동 1단계에 한해 마감 env 전달 · 벽시계 상한 파생.
- `docs/ARCHITECTURE.md` §2.2 ⚠️ 문단 — KIS 건수 한 줄.
- `scripts/test-gate.mjs` — `G-BH1`~`G-BH9`.
- 상태 파일 스키마 **무변경** · 마이그레이션 **불필요** · `PREMARKET_RESULT` 에 선택 필드 `reasonCode`·`attempts` 추가(GUI `parseResult` 는 모르는 키를 버린다 — 파서 회귀 0).

## 4. 규칙 (결정론)

### R1. 일시 오류 분류 — 발생 지점에서 속성으로 (⛔ 메시지 파싱 금지)

`e.transient = true` 를 **아래 지점에서 만든 Error 에만** 단다. 그 밖은 전부 영구.

| 지점 | 일시(`transient`) | 영구 |
|---|---|---|
| `auth.mjs::getToken` | `fetch` reject(타임아웃·네트워크) · `res.status >= 500` · **`res.status === 403` 이고 본문 JSON 의 `error_code === 'EGW00133'`** | 그 밖 4xx(앱키·권한) · `access_token` 부재 |
| `market-indicators` 지수 2종 | `fetch` reject · `res.status >= 500` · **`rt_cd !== '0'`(Q1 권고안 A)** | 4xx · JSON 파싱 실패(200) · 캔들 비었음/낡음(`assertCandlesFresh`) |
| `screen-candidates::volumeRank` | `fetch` reject · `res.status >= 500` · **`rt_cd !== '0'`(Q1 권고안 A)** | 4xx · JSON 파싱 실패(200 · 빈 본문 포함) |
| 공통(두 조회) | — | **200 인데 JSON 아님(빈 본문 포함) = 영구** — 지수·순위가 같은 분류다(리뷰 권고 4) |

1. `EGW00133` 판정은 **서버 오류 코드 필드**(JSON `error_code`) 동등 비교다 — 사람용 문구가 아니다. 기존 `hint` 의 `text.includes('EGW00133')` 도 같은 파싱 결과를 쓰도록 **술어 1벌**로 합친다(두 벌 금지). 본문 JSON 파싱 실패 = `EGW00133` 아님.
2. 판정자는 어디서든 `e?.transient === true` **엄격 비교 하나**(`BE` §4.1 규약 승계).
3. 메시지·시그니처·반환값·기존 타임아웃 값(`KIS_AUTH_TIMEOUT_MS` 8초) **무변경**. `scrubSecrets` 경로 무변경.
4. 부수 효과(수용): `getPrice` 가 부르는 `getToken` 의 오류도 이제 `transient` 를 가질 수 있어 `BE` 의 `getPriceRetryOnce` 가 토큰 일시 오류에도 2초 뒤 1회 재시도한다. 데몬은 `transient` 를 읽지 않는다(`G-BE3 ⓑ` 유지) → 데몬 동작 무변경.

### R2. 프로세스 경계 전달 — 종료 코드 `75`

1. `engine/kis/auth.mjs` 에 `export const EXIT_TRANSIENT = 75` 와 `export function exitCodeFor(e) { return e?.transient === true ? EXIT_TRANSIENT : 1 }`.
2. `market-indicators.mjs`·`screen-candidates.mjs` 의 최상위 `catch` 는 `process.exit(exitCodeFor(e))`. ⛔ 두 파일에 판정 사본 금지.
3. `screen-candidates` 의 락 획득 실패(`acquireBuildPlanLock`)는 **그대로 `exit 1`**(영구).
4. `decide-regime`·`sync-state` 무변경.
5. 부모 `premarket.mjs::runStage` 는 `r.status === EXIT_TRANSIENT` 이면 `fail(...)` 로 만든 Error 에 `transient = true` 를 단다. 그 외 비0·`r.error`·신호 종료는 영구.

### R3. 타임아웃 (선결 · 1단계 경로의 무한 대기 제거)

1. `market-indicators` 지수 2종 · `screen-candidates::volumeRank`: `signal: AbortSignal.timeout(httpTimeoutMs('KIS_QUOTE_TIMEOUT_MS', 5_000))` — `getPrice` 와 **같은 env·기본값**(새 env 금지). reject 메시지는 `timeoutMessage(e, ms)` 로 만든다.
2. `market-indicators` 는 `res.json()` **앞에** `!res.ok` 를 검사하고 상태 코드를 메시지에 싣는다(`지수 현재가 조회 실패 (<status>): …`) — Q1 실측 재료다.
3. `financial-snapshot.mjs` 2곳: `AbortSignal.timeout(15_000)`(`quote.mjs::CANDLE_TIMEOUT_MS`·`fetch-market-pulse` 와 같은 값 · 느린 조회 축). 태깅 없음. 그 뒤 처리(오류 → `incomplete`/`{}`) 무변경.

### R4. 재시도 루프 — 소유자는 `premarket.mjs` (GUI 는 마감만 준다)

소유자 판정 근거: 알림 소유자가 자식이고(§2-3), `running`/`premarketRunning()` 이 루프 전 구간 동안 **자연히 참**으로 남으며(시도 사이 61초에 거짓으로 떨어지는 창이 없다), `lastFired`·`dueTrigger` 슬롯 규약을 건드리지 않는다.

1. 재시도는 **`stage === 1` 이고** env `PREMARKET_STAGE1_RETRY_UNTIL_MS` 가 **안전 정수 > 0** 일 때만 켜진다. 부재·비정수·음수·`stage !== 1` → **재시도 0**(오늘과 동일). ⛔ 기본값을 만들지 마라(시각 리터럴이 된다).
2. `runSyncStep()` 은 루프 **밖에서 1회**만 돈다(첫 시도 앞). ⛔ 재시도에 포함하지 마라 — 시도마다 동기화 텔레그램이 나간다.
3. 시도 본문 = 현 `runStage1` 의 `market-indicators` → `decide-regime` → `screen-candidates` → stage1 파일 쓰기 → 성공 알림 → `emitResult`. 임시 디렉터리는 시도마다 만들고 `finally` 로 지운다.
4. 시도가 던지면:
   - `e.transient !== true` → **즉시 최종 실패**(재시도 0).
   - `transient` 이고 `Date.now() + STAGE1_RETRY_INTERVAL_MS > deadline` → **최종 실패**.
   - 그 밖 → stderr 한 줄 `[premarket] 1단계 KIS 일시 장애 (시도 <n> · 단계: <e.stage>) — 61초 뒤 재시도 · 마감 <HH:MM KST>` → `sleep(STAGE1_RETRY_INTERVAL_MS)` → 다음 시도.
5. `STAGE1_RETRY_INTERVAL_MS = 61_000` 상수(사용자 판정 · `EGW00133` 1분 1회 준수). ⛔ env 플래그 금지 · ⛔ 60_000 미만 금지.
6. 시도 수 상한은 두지 않는다 — 마감이 상한이다(최대 약 23회 · §6).
7. 루프 헬퍼는 순수하게 주입 가능하게 export 한다: `retryStage1(attempt, { deadlineMs, now, sleep, intervalMs })` → 성공 값 반환 또는 최종 Error throw(`e.attempts = n` 부착). ⛔ 헬퍼 안에서 `notify`/`sendText`/`runSyncStep` 호출 금지.
8. **알림**: 시도 중 0건. 최종 실패 시 `main` 의 기존 `catch` 가 **1건**. 재시도 끝에 성공하면 성공 알림 1건에 `(KIS 일시 장애로 <n>회 시도 후 완료)` 한 줄을 더한다(`n ≥ 2` 일 때만).

### R5. 마감·벽시계 상한 — GUI 가 `STAGE_TIMES` 에서 파생

`gui/main/premarket.ts` 에 순수 함수 2개(export · 게이트용):

1. `stage1RetryDeadlineMs(cal, now)` = **오늘(KST) `STAGE_TIMES[1]` 의 epoch ms − `PREMARKET_TIMEOUT_MS`** (= 09:03 − 10분 = **08:53**). 의미: 마지막 시도가 1회 편성 상한(10분)을 다 써도 2단계 전에 끝난다.
2. `stage1RunTimeoutMs(cal, now)` = `max(PREMARKET_TIMEOUT_MS, (오늘 STAGE_TIMES[1] epoch) − now − TRIGGER_POLL_MS)` (08:30 발화 시 약 32분 40초 → **09:02:40 에 kill**). 의미: 1단계 프로세스는 2단계 발화 폴링 **전에** 반드시 끝나 `running` 이 풀린다(겹치면 09:03 슬롯이 `busy` 로 소비되어 **알림 없이** 2단계가 사라진다).
3. `runPremarket(roots, cal, stage)` 는 **`stage === 1` 일 때만** `extraEnv.PREMARKET_STAGE1_RETRY_UNTIL_MS = String(stage1RetryDeadlineMs(...))` 를 넣고 `timeoutMs = stage1RunTimeoutMs(...)` 를 쓴다. 마감 ≤ now 면 env 를 넣지 않는다. `stage === null`·`2` 는 **오늘과 동일**(10분 · env 없음).
4. ⛔ `08:53`·`09:02` 등 시각 리터럴 신설 금지 · ⛔ `PREMARKET_MAX_MINUTES`·`PREMARKET_TIMEOUT_MS` 값 변경 금지(`AH` `watchGapRisk`·`AW` 프로브가 *"1회 편성 상한"* 으로 쓴다 — 전체 실행·2단계의 상한은 그대로다).
5. 벽시계 kill 로 끝나면 기존 `T3c` 분기(마커 부재 → GUI 대리 알림 1건)가 그대로 처리한다 — 새 분기 0.

### R6. 1단계 실패 사유 코드 (`AV` 규약 · push 지점 분류)

`fail(stage, detail, code)` 로 **호출 지점에서** 코드를 붙인다. 알림은 코드→라벨 상수표에서 라벨만 싣는다.

| 코드 | 붙는 지점 | 라벨 (텔레그램 `원인:` 줄) |
|---|---|---|
| `KIS_TRANSIENT` | `runStage` 자식 `exit 75` | KIS 서버 일시 장애 (응답 없음 · 서버 오류 · 토큰 발급 제한) |
| `STEP_FAILED` | `runStage` 의 그 밖 비0 종료 · `r.error` · 신호 | 하위 단계 오류 (일시 장애 아님) |
| `OUTPUT_INVALID` | `parseStdout` 실패 · `candidates` 부재 · `asOfDate`/`regime` 불일치 · `regime.json` 이 오늘 것 아님 | 하위 단계 산출물 이상 |
| `DAEMON_RUNNING` | `main` 첫머리 데몬 가드 | 데몬 가동 중 |

1. 코드는 **1단계 경로 + 데몬 가드**에만 붙인다. 2단계 `fail` 은 무변경(`AV` 가 소유 · 코드 없음 → `원인:` 줄 생략).
2. 최종 실패 텔레그램(기존 `catch` 문구에 줄만 추가 · 순서): `⚠️ 장전 브리핑 실패 — …`(무변경) → **`원인: <라벨>`**(코드 있을 때) → **`시도: <n>회 (61초 간격 · 마감 <HH:MM> 까지 회복되지 않음)`**(마감이 있고 **마지막 오류가 `transient`** 일 때만 — 영구로 끝나면 `n ≥ 2` 여도 `원인:` 줄만 · 리뷰 권고 1) → `사유:`(무변경 · `redactPaths`) → 이하 무변경. `<HH:MM>` 은 **넘겨받은 마감 epoch 를 KST 로 표시**한 값이다(새 리터럴 아님).
3. 사유 문구: `KIS_TRANSIENT` 의 `detail` 은 `KIS 일시 장애 (종료 코드 75)`.
4. `PREMARKET_RESULT` 에 `reasonCode`(있을 때)·`attempts`(재시도 켜졌을 때) 추가.
5. ⛔ 자식 stderr 파싱으로 토큰/지수를 가르지 마라(Q4) · ⛔ 라벨에 경로·env·URL 금지 · ⛔ `parse_mode` 금지(`AK`) · 라벨은 상수라 4096자 영향 0.

## 5. 불변식

- ⛔ **`AG` 순서 불변** — 1단계 프로세스는 `STAGE_TIMES[1] − TRIGGER_POLL_MS` 전에 끝난다(R5-2) → 09:03 2단계 → 09:05 자동 START → 09:20 상한 무접촉. `premarketRunning()` 규약 무변경.
- ⛔ 재시도 간격 ≥ 61초 · ⛔ 재시도마다 알림 금지(같은 채널이 손절 경보) · ⛔ 영구 오류 재시도 금지.
- ⛔ `sync-state` 는 1회만 · 결과로 1단계를 멈추지 않는다(AU-4 · `runSyncStep` 계약 무변경).
- ⛔ 2단계 재시도 없음(`BE` 의 시세 1회만) · ⛔ 데몬 경로 무변경(`daemon.mjs` 에 `transient`·`EXIT_TRANSIENT`·`retryStage1` 0건).
- ⛔ 시각 리터럴 신설 금지 — 마감·상한은 `STAGE_TIMES`·`PREMARKET_TIMEOUT_MS`·`TRIGGER_POLL_MS` 에서만.
- ⛔ `KIS_QUOTE_TIMEOUT_MS`·`KIS_AUTH_TIMEOUT_MS` 기본값 변경 금지.
- 추측 0 — 재시도가 다 실패하면 오늘과 똑같이 그날 신규 진입 0(운영규칙 1).

## 6. 토큰·비용 영향

- **LLM: +0회/일**(룰).
- **KIS(제0원칙):** 정상일 **+0**. 장애일에만: 실패한 시도 1회 ≤ **7건**(토큰 POST 1 + 지수 4 + 거래량 순위 2 — 캔들 루프는 순위 조회 **뒤**이고 그 뒤 스텝은 일시 실패로 끝나지 않으므로 실패 시도가 캔들 180건을 태우지 않는다). 시도 창 08:30~08:53(23분) ÷ 61초 → 재시도 최대 **22회** → **최악 +154건/일**(장애일 한정) + 성공 시도 1회분(평소와 동일). 토큰 POST 는 61초 간격이라 `EGW00133` 한도 안.
- **시간:** 성공 경로 무변경. 장애일 최악 1단계 종료 09:02:40(kill) — 2단계·자동 START 시각 무변경.

## 7. 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| R1·R2·R3(auth·market-indicators·screen-candidates·financial-snapshot) · R4·R6(`premarket.mjs`) · `G-BH1`~`G-BH5`·`G-BH7`~`G-BH9` · 역주입 · ARCHITECTURE §2.2 한 줄 · `premarket.mjs` 머리 주석 정정 | `trading-engineer` |
| R5(`gui/main/premarket.ts` 마감·상한 함수 + `runPremarket` 배선) · `G-BH6` · `build:main`·`build:renderer` 통과 | `dashboard-designer` (엔진 쪽 env 계약 확정 뒤) |
| 구현 리뷰 — `ratelimit:`(61초·토큰 1분) `guess:`(분류) `bug:`(무한 대기·kill 시각) `idem:`(재실행) · 데몬 무변경 · 게이트 거짓 초록 | `code-reviewer` |
| 커밋 · 백로그 `BH` 행 갱신 · CLAUDE.md 헤더 재발 방지 한 줄(아래) | `git-release-manager`(CLAUDE.md 문구는 오케스트레이터 확인) |

CLAUDE.md 헤더 제안 한 줄: *"⛔ 장전 1단계 재시도(`BH`)는 `premarket.mjs` 가 소유한다 — 간격 61초 미만 금지 · 시도마다 알림 금지 · `sync-state` 재실행 금지 · 마감·kill 시각은 `STAGE_TIMES`·`PREMARKET_TIMEOUT_MS`·`TRIGGER_POLL_MS` 파생(1단계 프로세스는 09:03 폴링 전에 끝나야 2단계 슬롯이 `busy` 로 소비되지 않는다)."*

## 8. 검증 방법

### 8.1 게이트 (값 단언 + 소스 grep · 판정은 exit code 로만 · 함수 경계 구분자는 진짜 줄바꿈 · CRLF 주의)

- **`G-BH1` 토큰 태깅** (`globalThis.fetch` 스텁 · 토큰 캐시는 TEMP/TMP 임시 루트 — `G-BE2` 규약) ⓐ reject(`TimeoutError`) → `transient === true` ⓑ 503 → `true` ⓒ 403 + `{"error_code":"EGW00133"}` → `true` ⓓ 403 + 다른 `error_code` → `!== true` ⓔ 403 + 비-JSON 본문 → `!== true` ⓕ 200 + `access_token` 없음 → `!== true`.
- **`G-BH2` 자식 종료 코드** (기존 `agStubKis` 확장 · `KIS_BASE_URL` 강제 · spawn) ⓐ `market-indicators` 지수 503 → **exit 75** ⓑ 토큰 403 비-133 → **exit 1** ⓒ `screen-candidates` 순위 503 → exit 75 ⓓ 스텁 무응답(응답 안 함) → `KIS_QUOTE_TIMEOUT_MS=1000` 에서 **유한 시간 내 exit 75**(무한 대기 회귀를 잡는 핵심 케이스) ⓔ Q1 확정안대로 `rt_cd:'1'` 케이스.
- **`G-BH3` 루프 헬퍼 값 단언** (`retryStage1` · 스텁 `now`·`sleep`) ⓐ transient → 성공: 시도 2 · `sleep(61000)` 1회 · 반환값 = 2회차 ⓑ 영구: 시도 1 · sleep 0 ⓒ 계속 transient: `now + 61000 > deadline` 에서 멈춤 · 던진 Error 의 `attempts` = 기대값 · 마지막 sleep 뒤 시도가 마감을 넘지 않음 ⓓ `deadlineMs` 없음 → 시도 1 ⓔ `STAGE1_RETRY_INTERVAL_MS >= 60_000`.
- **`G-BH4` env 파싱** — 부재·`''`·`'abc'`·`'-1'`·`'1.5'` → 재시도 0 · `stage !== 1` → 재시도 0.
- **`G-BH5` 배선 grep** ⓐ `retryStage1` 본문에 `notify(`·`sendText`·`runSyncStep` 0건 ⓑ `runSyncStep(` 호출이 `premarket.mjs` 에 정확히 1건이고 재시도 루프 밖 ⓒ `EXIT_TRANSIENT`/`exitCodeFor` 정의가 `engine/`·`scripts/` 전체에서 `auth.mjs` 1곳 ⓓ `transient` 판정이 `message`·정규식 기반인 곳 0건(`/타임아웃|timeout/i` 가 분류 코드에 없음).
- **`G-BH6` GUI 파생 값** (빌드된 main import) ⓐ 거래일 08:30 KST 기준 `stage1RetryDeadlineMs` = 같은 날 08:53 KST epoch ⓑ `stage1RunTimeoutMs` 결과 + now < 09:03 − 20초 ⓒ `runPremarket` 에서 env 키가 `stage === 1` 분기에만 ⓓ `gui/main`·`scripts/premarket.mjs` 에 `'08:53'`·`'09:02'` 리터럴 0건.
- **`G-BH7` 사유 코드** ⓐ `premarket.mjs` 의 1단계 `fail(` 호출 전부가 코드 인자를 가짐 ⓑ 사용된 코드 ⊆ 라벨표 키(전수) ⓒ 최종 알림 본문 생성 함수(export) 값 단언: 코드 있으면 `원인:` 줄 · `attempts ≥ 2` 면 `시도:` 줄 · 경로 루트 문자열 0건.
- **`G-BH8` 데몬 무변경** — `engine/daemon.mjs` 에 `transient`·`EXIT_TRANSIENT`·`retryStage1` 0건(`G-BE3 ⓑ` 확장).
- **`G-BH9` 타임아웃 존재** — `market-indicators.mjs`·`screen-candidates.mjs`·`financial-snapshot.mjs` 의 모든 `fetch(` 호출 인자(200자 창)에 `AbortSignal.timeout` 포함.

### 8.2 역주입 (각각 되돌림 · exit code 로만)
1. `auth.mjs` 의 `EGW00133` 태깅 제거 → `G-BH1 ⓒ` 빨강.
2. `market-indicators` 지수 `fetch` 의 `signal` 제거 → `G-BH2 ⓓ`·`G-BH9` 빨강.
3. `exitCodeFor` 를 항상 1 → `G-BH2 ⓐ` 빨강.
4. 루프 판정을 `true` 로(분류 무시) → `G-BH3 ⓑ` 빨강.
5. 간격을 `20_000` → `G-BH3 ⓐ`·`ⓔ` 빨강.
6. `runSyncStep()` 을 루프 안으로 → `G-BH5 ⓑ` 빨강.
7. GUI 에서 stage 조건 없이 env 주입 → `G-BH6 ⓒ` 빨강.

### 8.3 기존 회귀
`node scripts/test-gate.mjs` 전부 통과(`G-BE*`·`G-AG*`·`G-AV*`·`G-AH7` 포함) · `npm --prefix gui run build:renderer`·`build:main` 통과. 실 KIS 호출 검증 없음(장애 재현 불가).

### 8.4 실물 확인 (종결 요건 아님)
장애가 난 날 `logs/premarket-<날짜>.log` 에 `1단계 KIS 일시 장애 (시도 n …) — 61초 뒤 재시도` 줄 · 텔레그램 1건. Q1 판단 재료로 지수 오류의 HTTP 상태를 기록한다.

## 9. 비범위

- 2단계 전체 재시도 · 자동 START 재시도 — 2단계 토큰은 08:30 캐시(24h)를 쓰고 시세는 `BE` 가 덮는다. 2단계를 늘리면 `premarketRunning()` 지연으로 **보유 감시 공백**이 늘어난다(Q3).
- 캔들 루프 중 부분 장애(`fetchCandlesResilient` 가 삼켜 **지표가 빈 채 성공**하는 경로) — 실패가 아니라 품질 저하 축이다. 관측되면 별도 후보.
- 토큰 캐시 원자 쓰기(`BE-2` 지적) — 1단계 창에 경합 없음(§2-2‴). 데몬·장후 경로 축으로 별도 후보.
- GUI 화면에 재시도 진행/`reasonCode` 표시 — `BF`(단계 표시)와 함께 볼 일.
- `scripts/get-price.mjs`(수동 CLI) 타임아웃.

## 10. 사용자 판정 Q

> ✅ **사용자 판정 (2026-09-30):** Q1 = **A(일시 · 재시도)** · Q2 = **자동 08:30 경로만** · Q3 = **넣지 않는다** · Q4 = 권고안(쪼개지 않는다 · 사용자 미질의 — 기본값) · Q5 = **승인**(장애일 한정 최악 KIS +154건/일). 아래 권고안이 전부 확정이다.

- **Q1. 지수·거래량 순위의 `rt_cd !== '0'`(HTTP 200) 을 일시로 볼 것인가.** 09-29 4회차 *"조회 처리 중 오류"* 가 HTTP 5xx 였는지 200+`rt_cd` 였는지 **기록이 없다**(수동 터미널 실행).
  - **A (권고):** 두 엔드포인트의 `rt_cd !== '0'` 은 일시. 근거: 이 두 조회는 종목별 데이터 조건이 없고(파라미터 고정), 앱키·권한 오류는 **토큰 단계에서 403 으로 영구 판정**된다. 오분류 대가 = 코드 결함일 때 실패 알림이 최대 23분 늦고 KIS 최대 +154건 · 반대 오분류 대가 = **09-29 유형의 날을 통째로 잃는다.**
  - B: HTTP 5xx 만 일시(`BE` 와 동일) · 다음 장애에서 상태 코드 실측 후 재판정.
- **Q2. 수동 버튼(전체 실행)·CLI 에도 재시도를 걸 것인가.** 권고: **걸지 않는다**(사람이 앞에 있고, 장중 `AH` 실행은 마감이 이미 지나 효과 0 · CLI 는 env 를 손으로 주면 동작).
- **Q3. 2단계·자동 START 에 같은 축이 필요한가.** 권고: **아니다**(§9 첫 항목).
- **Q4. 원인을 토큰/지수로 더 쪼갤 것인가.** 권고: **아니다** — 사용자 행동이 같다(기다린다/KIS 상태 확인). 쪼개려면 종료 코드를 늘리거나 stderr 를 파싱해야 한다.
- **Q5 (제0원칙).** 장애일 한정 최악 KIS +154건/일 — 사용자 요청(*"마감까지 61초 간격"*)에 포함된 것으로 본다. 아니면 알려 달라.

---
면책: 모의투자용 시스템 설계 문서이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
