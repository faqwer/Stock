# 스펙: 후보 BG — 브리핑 중 보유 종목 감시 공백 제거 (KIS 한도 임대 + 데몬 가동 중 브리핑)

> 상태: **사용자 판정 완료(2026-10-07 · Q1~Q6 전부 권고안 — B′ · 1/3 · 08:55 · (a) 1회 무장 · 수용 · 수용·별도 후보) · BG-1 커밋 `1319ae5`(리뷰 차단 1건 수정 후 0건) · 다음 BG-2 — 착수 전 §8.5 R1~R5 기획자 판정** · 2026-10-07 착수 지시("BG작업 시작")
> 크기 L → **3단계(BG-1 → BG-2 → BG-3)** · 🚨 리스크 로직 · 확정 설계 변경 · 리뷰 차단 등급 전부
> 출처: [백로그 후보 BG](WORK-NEXT-backlog.md) · ※ 정보 제공 목적이며 투자 자문이 아닙니다.

## 0. 목적

브리핑(1·2단계)이 도는 동안에도 데몬이 떠 있어 보유 종목 손절 감시가 끊기지 않게 한다 — 두 프로세스가 KIS 한도를 **동적으로 나눠 쓰고**, 브리핑이 끝나거나 죽으면 데몬이 전체 한도로 **반드시** 복귀한다.

## 1. 전제 실측 (코드·로그 근거) — 백로그 전제 중 3건이 뒤집혔다

| # | 백로그 전제 | 실측 | 근거 |
|---|---|---|---|
| P1 | *"데몬은 기동 시 오늘 계획을 읽고 장중 계획 교체 경로가 없다"* | **틀림.** 데몬은 **매 tick** 계획 파일을 다시 읽는다. 계획이 짧아지는 경우의 커서 보정도 이미 있다. 보유 종목은 진입 판정이 건너뛴다 | `engine/daemon.mjs:665`(`loadTodayPlan()` 매 tick) · `:789-790`(커서 보정) · `scripts/premarket.mjs:555-556` · `gui/main/daemonControl.ts:559` 주석 · `engine/risk.mjs:329`(보유 티커 skip) |
| P2 | *"2단계 1.7초"* | **채택 0건인 날의 값.** 실측 1.7초(09-28 · 0건) · 3.8초(09-30 · 0건) · **28.5초(09-29 · 1건)** · 15.2초(10-01 · `BS` 실패). 상한 ≈ 호출 ≤20건 × 1.25초 ≈ 25초 + 재시도 | `logs/premarket-2026-09-28~10-01.log` START/END 줄 · ARCHITECTURE §2.2 |
| P3 | *"B-3: 선발 0.3건/초 · 데몬 나머지로 한도 분할"* | **독립된 두 토큰버킷으로는 성립하지 않는다.** 합계가 0.8건/초여도 **두 프로세스 호출 간 간격은 아무도 보장하지 않는다** — 데몬이 2초마다 부르면 임의 시각의 선발 호출은 항상 1초 이내에 데몬 호출을 만난다. 모의 서버는 간격 1,000ms 에서도 간헐 실패했다 | `engine/kis/limiter.mjs:11-17`(1,000ms 간헐 실패 · 1,250ms 0건) · ARCHITECTURE §5.3 |
| P4 | 선발 ~225초 | 1단계 전체 248~318초 · 지표 계산 구간 203~214초 · 장중 전체 실행 312~415초 | 같은 로그 |
| P5 | limiter | 프로세스 모듈 상태의 **FIFO 토큰버킷 · 용량 1 · 우선순위 없음** · `perSec` 은 import 시 env 로 고정 | `engine/kis/limiter.mjs:20,25,42-65` |
| P6 | 데몬 KIS 호출 패턴 | tick 안에서 **전부 직렬 await** 다(체결 확인 → 보유 패스 → 관심 루프(후보마다 보유 패스 끼워넣기) → Market Pulse). 동시 대기자가 생기지 않는다 | `engine/daemon.mjs:679-769,813,968` |
| P7 | `apply-plan`·`build-plan` 을 데몬에 import | `apply-plan.mjs` 는 최상위 argv·`process.exit` 스크립트(`:39-62,797`) · `build-plan.mjs` 본문에 `process.exit` 9곳(`:1023~1480`). 데몬 프로세스 안에서 돌리면 **계획 거부 1건 = 데몬 종료 = 감시 0** | 같은 파일 |

**P1·P3·P7 이 설계를 바꾼다** — 계획 재적재는 이미 있고(P1), 한도 분할은 "몫"이 아니라 "시간 칸"이어야 하며(P3), 2단계를 데몬 안으로 들이는 것은 비용이 크고 위험하다(P7). → §2.

## 2. 설계 결정 — B 대신 B′ 를 권고한다 (Q1 · 사용자 판정 필요)

사용자 판정은 **B(데몬이 2단계 직접 수행) + B-3(장중 1단계는 한도 나눈 별도 프로세스)** 다. 실제 필요는 *"브리핑 중 감시 공백 0"* 이다.

- B-3 를 하려면 **프로세스 간 한도 공유 장치**가 어차피 필요하다(§3).
- 그 장치가 있으면 2단계도 **별도 프로세스 그대로** 데몬과 동시에 돌 수 있다 — 데몬은 매 tick 계획을 다시 읽으므로(P1) 계획 파일이 생기는 순간 다음 tick 에 싣는다.
- 그러면 **함수 추출 0 · 규칙 사본 0 · `apply-plan` 단일 게이트 유지**(`G-N8b`·`G-Z2` 무접촉)다. B 는 `apply-plan`·`build-plan` 의 `process.exit` 12곳을 반환값 경로로 바꾸는 리팩터를 **검증 게이트 자체에** 가하고, 실패 시 대가가 데몬 사망이다(P7).

**B′ = "브리핑은 항상 별도 프로세스 · 데몬이 떠 있으면 임대(lease)로 한도의 시간 칸 일부를 빌려 쓴다."** 2단계(≤20건)는 빌린 칸으로 약 75초, 장중 전체 실행은 약 13분(최악 ~18분)이 걸린다.

> Q1 에서 사용자가 B 를 유지하면 **BG-0(함수 추출)** 이 BG-1 앞에 붙는다 — `apply-plan` 의 검증·저장을 `validatePlan(draft) → {errors, plan}` + `savePlan()` 으로, `build-plan` 본문을 `buildDraft()` 로 추출하고 **모든 `process.exit` 를 CLI 블록으로만** 옮기는 것이 선행 조건이다. 이 스펙의 BG-1(임대)은 B 에서도 B-3 때문에 그대로 필요하다.

## 3. 규칙 — BG-1: KIS 한도 임대 (`engine/kis/limiter.mjs` 단독 소유)

### 3.1 역할
1. limiter 는 역할 셋 중 하나로 동작한다 — `exclusive`(기본 · **오늘 동작 그대로**) · `owner`(데몬) · `guest`(브리핑 자식).
2. `owner` 는 `daemon.mjs::main` 이 `acquireLock()` **직후**(첫 KIS 호출보다 앞) `setLimiterRole('owner')` 로 선언한다.
3. `guest` 는 env `KIS_LIMITER_ROLE=guest` 로만 켜진다(이름 상수 소유자 limiter). `scripts/premarket.mjs` 가 `main` 첫머리에서 자기 `process.env` 에 심어 **자식이 상속**한다(`market-indicators`·`screen-candidates`(+재무 워밍)·`build-plan`·`apply-plan`·`sync-state`). ⛔ GUI(`gui/main`)는 이 env 를 심지 않는다(후보 P 무변경 — GUI 는 KIS 에 닿지 않는다).
4. 그 밖의 스크립트(`fetch-candles`·`core-monthly`·`settle-day` 등)는 `exclusive` 그대로 — 각자의 *"데몬 가동 중이면 건너뜀/거부"* 가드가 유지된다.

### 3.2 시간 칸(slot)
5. `SLOT_MS = CALL_GAP_MS`(현행 1,250ms · 파생 · ⛔ 리터럴 금지). 칸 번호 `k = floor(Date.now() / SLOT_MS)`.
6. `GUEST_SLOT_EVERY = 3`(Q2) — **`k % 3 === 0` 칸은 guest 전용, 나머지는 owner 전용**. 한 칸을 두 역할이 쓰는 경우는 정의상 없다.
7. **공유 모드**(owner: 유효 임대 있음 · guest: 데몬 생존)에서 `acquire()` 는 다음 둘을 **모두** 만족하는 가장 이른 자기 칸의 시작 시각까지 기다렸다가 반환한다 — ⓐ 칸 시작 ≥ 자기 직전 호출 + `SLOT_MS` ⓑ 자기 역할의 칸.
8. **늦은 기상 금지**: 깨어난 시각이 칸 시작 + `LATE_TOLERANCE_MS`(= `floor(SLOT_MS/10)` = 125ms)를 넘으면 그 칸을 버리고 다음 자기 칸을 기다린다. → 두 프로세스의 임의 두 호출 간격 ≥ `SLOT_MS − LATE_TOLERANCE_MS`(1,125ms > 실측 경계 1,000ms).
9. **비공유 모드**는 **현행 토큰버킷 코드 경로 그대로**다(`exclusive` 와 동일). ⛔ 칸 정렬을 비공유에도 적용하지 마라(오늘 처리량을 깎는다).
10. ⛔ **정적 분할 금지** — 몫을 env·설정으로 받는 경로를 만들지 마라(사용자 요구 1 기각안). 데몬이 줄어든 몫으로 도는 조건은 **유효 임대가 있는 동안**뿐이다.

### 3.3 임대 파일 `state/kis-lease.json` (신규 · 마이그레이션 불필요 — 부재 = 임대 없음)
```json
{ "pid": 12345, "renewedAt": 1791234567890, "every": 3 }
```
11. 쓰기 주체는 **guest 하나**(원자적 쓰기 `writeJSON` · tmp→rename). 단일 보유자다.
12. guest 는 **첫 `acquire()` 에서** 임대를 쓰고(데몬 생존 여부와 무관하게 항상), `LEASE_RENEW_MS = 5_000` 주기 `setInterval(...).unref()` 로 `renewedAt` 을 갱신하며, `process.on('exit')` 에서 **자기 pid 일 때만** 지운다.
13. guest 의 임대 쓰기 직후 첫 호출은 **`SETTLE_SLOTS = 2` 칸 뒤** 이후다(owner 가 임대를 보기 전의 칸을 쓰지 않게).
14. guest 는 **매 `acquire()`** 마다 `runningDaemonPid()`(소유자 `engine/daemonPid.mjs` — ⛔ 사본 금지)로 데몬 생존을 다시 잰다 — 생존이면 공유 모드(guest 칸만), 아니면 비공유(전체 한도). 아침 08:30 1단계가 오늘처럼 전체 속도로 도는 근거다.
15. **guest fail-closed**: 임대 쓰기·갱신 실패, 또는 파일이 **다른 살아 있는 pid** 의 신선한 임대를 담고 있으면 `acquire()` 가 던진다(호출 0 · 일시 장애 표식 없음 = 영구). 브리핑이 실패할 뿐 데몬은 무영향이다. ⛔ 실패를 삼키고 호출하지 마라.
16. owner 의 **유효 임대** 판정(매 `acquire()` 마다 파일을 읽는다 — 최대 0.8회/초):
    - 파싱 성공 ∧ `pid !== process.pid` ∧ `livePid` 생존 ∧ `now − renewedAt ≤ LEASE_TTL_MS(30_000)` → 유효
    - 파싱 실패 ∧ 파일 mtime 이 `LEASE_TTL_MS` 이내 → **유효로 본다**(양보 쪽 · 30초 상한)
    - 그 밖(부재 · pid 사망 · 갱신 정지 30초 초과 · mtime 30초 초과) → 무효 = **전체 한도 복귀**
17. owner 는 `setLimiterRole('owner')` 이후 첫 호출을 `SETTLE_SLOTS` 칸 뒤로 미룬다(guest 가 데몬 pid 를 볼 시간).

### 3.4 복귀 규칙 — 필수 (사용자 요구 1·2)
18. **정상 종료**: guest 의 exit 훅이 파일을 지운다 → owner 의 다음 `acquire()` 가 전체 한도.
19. **비정상 사망**(kill · 크래시 · exit 훅 미실행): pid 사망 → owner 의 **다음 `acquire()`** 가 전체 한도(`livePid` 즉시 판정 · TTL 을 기다리지 않는다).
20. **hang**(pid 생존 · 갱신 정지): `LEASE_TTL_MS` 경과 후 전체 한도.
21. **pid 재사용**: `renewedAt` 이 갱신되지 않으므로 20 과 같이 30초 상한.
22. ⛔ 위 18~21 중 **어느 판정도 지우지 마라** — 각 판정이 막는 경로가 다르다(G-BG3 역주입 3종이 잠근다).

### 3.5 우선순위 (사용자 요구 3) — 기존 구조가 소유한다
23. **보유(10초) 우선은 이미 코드로 강제돼 있다** — tick 이 보유 패스를 관심 루프 **앞**에, 그리고 **후보마다** 끼워 부른다(`daemon.mjs:769,813`). 데몬 안의 KIS 호출은 전부 직렬이라 동시 대기자가 없으므로(P6) **limiter 우선순위 큐는 만들지 않는다**(YAGNI · 효과 0).
24. 게다가 공유 구간에는 **오늘 계획이 없다**(§4 규칙 30의 귀결) — 관심 루프가 비어 데몬 몫은 보유 감시·체결 확인·Market Pulse 만 쓴다.
25. **가설(추정 · 실측 M1 대상):** 공유 중 데몬 칸 = 3칸 중 2칸 → 데몬 실효 간격 평균 1.875초. 보유 N종목의 보유 패스 간격 ≈ `10초 + N × 1.875초`(오늘 `10 + N × 1.25`) — N=5 에서 약 19.4초 vs 16.3초(**+3초 내외**). *"손절 감시 주기가 거의 유지된다"* 는 이 추정이고 아직 사실이 아니다.
26. 측정 장치(최소): 데몬은 임대 **시작·종료 전이**에 로그 1줄씩, 종료 시 `임대 구간 N초 · 보유 패스 M회 · 간격 평균 x초 · 최대 y초` 1줄을 남긴다. 집계는 순수 함수(`summarizeHoldingIntervals(startsMs[])`). ⛔ 텔레그램 금지(손절 채널).

### 3.6 BG-1 단독 커밋 시점의 안전성
BG-1 만 커밋되면 **동작 변화 0** 이다 — 기존 가드(`premarket.mjs` 데몬 가드 · `acquireBuildPlanLock` 데몬 거부 · AH `DAEMON*`)가 그대로라 guest 와 owner 가 **동시에 살아 있는 경우가 생기지 않고**, 혼자일 때는 둘 다 비공유(현행 버킷)다. 추가되는 것은 guest 의 임대 파일 쓰기와 2칸(2.5초) 정착 대기뿐이다.

## 4. 규칙 — BG-2: 데몬 가동 중 브리핑 허용 (B-3 · 장중 공백 제거)

27. **`premarket.mjs` 데몬 가드 대체.** `main` 첫머리와 1단계 재시도 본문(`:363`)의 `runningDaemonPid()` 거부를 다음으로 바꾼다: **데몬 생존 ∧ `plan-<오늘>.json` 존재 → `fail('사전 점검', …, 'DAEMON_PLAN_EXISTS')`**(영구 · transient 아님 · 라벨 `STAGE1_REASON_LABELS` 에 추가 — 경로·pid 외 정보 금지). 데몬 생존 ∧ 계획 없음 → 진행(guest). 검사 위치는 오늘과 같다(어떤 파일도 쓰기 전).
    - 근거: 가드가 막던 위험은 *"가동 중 계획·국면 교체"* 다. 계획이 **없을 때만** 돌게 하면 교체는 *없음 → 생성* 한 방향뿐이다(P1 의 재적재는 이미 안전).
28. **`acquireBuildPlanLock` 데몬 거부 대체**: 프로세스 역할이 `guest` 면 데몬 생존을 거부 사유에서 뺀다(락 쓰기·재배치 거부·touch 는 그대로). `guest` 가 아니면(`core-monthly` 등) 오늘처럼 거부. 역할 판독은 limiter 가 export 하는 함수 하나(⛔ env 문자열 사본 금지).
29. **AH 게이트 순서 대체**(`gui/main/premarket.ts::evaluatePremarketGate`): `BUSY → TODAY_PLAN → UNKNOWN_POSITIONS → DEADLINE → 허용`. **`DAEMON_HOLDINGS`·`DAEMON` 코드 삭제**(GateCode 유니온·`BLOCKED_CAUSE`·preload 타입·렌더러 분기). `TODAY_PLAN` 은 계속 2번이다.
30. **계획 생성 전용(재적재 규약).** 데몬 가동 중 계획 파일은 *없음 → 생성* 만 일어난다(27·29 의 `TODAY_PLAN`). 시점 = 파일이 생긴 뒤 **다음 tick(≤5초)** · 원자성 = `writeJSON` tmp→rename(부분 파일 판독 불가) · 보유/주문 중 종목 = `evaluateEntry` 가 보유 티커를 건너뛴다(`risk.mjs:329` · 낙관적 pending 포지션 포함) · 하루 1회 = `TODAY_PLAN`. ⛔ 데몬에 계획 적재 코드·이벤트를 새로 만들지 마라(이미 매 tick 읽는다).
31. **일일 손실 한도 1회 강화.** 기동 시 국면이 stale 이어서 env 한도를 채택한 날(`daemon.mjs:2044`)에 한해, tick 이 `regime.asOfDate === 오늘` 을 **처음** 보면 기동과 **같은 함수**(`resolveActiveStrategies`·`strictestOf`·`resolveDailyLossLimit`)로 다시 계산하고 **더 엄격할 때만** `maxDailyLossPct` 를 바꾼다(1회 · 로그 1줄). ⛔ 완화 방향 금지 · ⛔ 두 번째 변경 금지 · ⛔ 기동 시 국면이 오늘 것이었던 날은 무접촉. (오늘은 장중 브리핑 = STOP→START 라 재기동이 이 일을 했다 — BG 가 재기동을 없애므로 대체가 필요하다.)
32. **브리핑 타임아웃(guest 인지).** GUI 는 spawn 시점에 데몬이 살아 있으면 `PREMARKET_TIMEOUT_MS × GUEST_SLOT_EVERY`(30분)를, 아니면 현행 10분을 쓴다. `GUEST_SLOT_EVERY` 는 TS 가 `.mjs` 를 import 하지 않으므로 **리터럴 사본 + 대조 게이트**(`G-M33` 선례). `PREMARKET_MAX_MINUTES` 를 쓰는 곳(AH `DEADLINE` 문구·`watchGapRisk`·AW `wakeDecision`)은 **데몬 미가동 경로의 값**이라 무변경. `BH` 재시도 마감·kill 상한은 **선택된 타임아웃에서 파생**한다(`stage1RetryDeadlineMs`·`stage1RunTimeoutMs` 의 `PREMARKET_TIMEOUT_MS` 자리를 인자로).
    - `DEADLINE` 14:00 유지 근거 갱신: 최악 14:00 + 30분 = 14:30 → 15:15 까지 진입 창 45분.
33. **2단계 완료 알림 문구**: 완료 시점에 데몬이 살아 있으면 *"가동 중인 데몬이 다음 tick 에 계획을 싣습니다"* · 아니면 현행 문구. 판정은 `runningDaemonPid()` 1회. ⛔ 시각 리터럴 금지.
34. **T4 경고 삭제**: `startBlocksStage2` 술어·status 필드·렌더러 경고를 지운다(BG-2 이후 수동 조기 START 는 2단계를 막지 않는다 — 남기면 거짓 경고).
35. **확인 대화 C-2 문구**(데몬 미가동 + 보유 + 개장 뒤 종료): 사실 문장에 *"데몬을 먼저 기동한 뒤 실행하면 감시가 끊기지 않습니다"* 를 더한다. 술어(`watchGapRisk`)는 무변경.
36. **무변경으로 남기는 것(명시)**: `startDaemon` 의 `premarketBusy()` 409 · 자동 START 지연 사유 `premarketRunning()` · `AUTO_START_TIMES` · `STAGE_TIMES` · `quoteIsLive` · `apply-plan` 전 게이트(AC 20% 포함) · `TICK_BUDGET_MS` · 양방향 pid 락(재배치↔데몬) · `BE`·`BS` 재시도 규약.

**BG-2 단독 커밋 시점의 안전성**: 아침 자동화 순서는 그대로(09:03 2단계 → 09:05 START). 09:03 에 데몬이 없으면 2단계는 비공유(전체 속도)로 오늘과 같다. 바뀌는 것은 *데몬이 떠 있을 때 브리핑이 거부되지 않는다* 하나 — 수동 조기 START·장중 복구 경로만 영향을 받는다.

## 5. 규칙 — BG-3: 아침 순서 재배치 (아침 공백 제거)

37. `AUTO_START_TIMES = ['08:55']`(Q3). 새 순서: **1단계 08:30 < 자동 START 08:55 < 개장 09:00 ≤ 2단계 09:03(guest) < 지연 상한 09:20**.
    - 08:55~09:00 은 `PRE_AUCTION` 이라 보유 패스가 돌지 않고(`maybeHoldingPass` 는 REGULAR·POST_AUCTION 만) 신규 진입도 닫혀 있다(`calendar.mjs:127-131`) — 부팅(잔고 대조·기준 자산)만 개장 전에 끝난다.
    - 1단계가 08:55 에 아직 돌면(BH 재시도일) 기존 지연 경로(`premarketRunning()` · 20초 간격 · 09:20 상한)가 그대로 처리한다 — 그런 날은 KIS 자체가 흔들리는 날이라 데몬이 떠도 감시가 서지 않는다.
    - 기준 자산: 08:55 기동은 계획이 없으므로 기존 "계획 없음" 분기(`daemon.mjs:1658-1682` · 주문가능현금 1콜)를 탄다. 08:55 에는 오늘 주문이 없어 `BM` 포기 조건에 걸리지 않는다.
38. **AW 결합 대체**(`gui/main/marketOpenProbe.ts`): `wakeDecision` ⓐ(`minutesOfDay >= autoStartMin → TOO_LATE`)를 지운다 — 08:55 슬롯은 확인 창(09:00~09:03)보다 항상 앞이라 남기면 **늘 TOO_LATE** 가 된다. 대신 `OPEN ∧ WAKE` 이면 브리핑(전체 실행)과 함께 **오늘 자동 START 를 1회 무장**한다 — 기존 지연 키(`autoStartDeferredKey`)에 오늘 키를 넣어 `tickAutoStart` 의 지연 경로(게이트 `checkStartBlocked` · `premarketRunning()` 지연 · 09:20 상한 · BC 60초 확인)를 그대로 탄다(Q4). ⛔ AW 가 `startDaemon` 을 직접 부르지 마라(같은 문 규약 `G-AW1 ⓗ` 승계). ⓑ(브리핑 상한 + 타임아웃 ≤ 지연 상한)는 유지.
39. CLAUDE.md 헤더·`AG` 조항·인간 관문 절의 `09:05`·*"09:03 이전 수동 START 금지"*·*"08:50 으로 되돌리지 마라"* 를 새 순서로 고친다(같은 커밋 · §6 표).

**BG-3 단독 커밋 시점의 안전성**: BG-2 가 이미 *"데몬 가동 중 2단계 허용"* 을 실물로 확인한 뒤에만 커밋한다(§8 M5 선행). BG-2 없이 BG-3 만 들어가면 **2단계가 매 거래일 차단 = 신규 진입 영구 0** 이다 — 순서 역전 금지(G-BG17 이 BG-2 의 게이트 결과를 전제로 잰다).

## 6. 깨지는 확정 규약 → 대체 규칙 표

| # | 확정 규약 (현행) | 대체 규칙 | 단계 | 근거 조항 갱신 |
|---|---|---|---|---|
| 1 | KIS limiter 는 프로세스 단위 · 겹치면 손절 시세 유실 → 데몬 가동 중 KIS 프로세스 금지 | 임대 + 시간 칸(§3). 공유 시 임의 두 호출 간격 ≥ 1,125ms | BG-1 | ARCHITECTURE §5.3 · CLAUDE.md "캔들 수집" 조항은 무변경(exclusive) |
| 2 | `premarket.mjs` 데몬 가드(`DAEMON_RUNNING`) | `DAEMON_PLAN_EXISTS`(데몬 ∧ 오늘 계획) — 규칙 27 | BG-2 | `G-AH7`·`G-BH10` 개정 |
| 3 | `AG` *"⛔ 그것을 근거로 데몬 가드를 풀지 마라(rate limit + 장중 계획 교체)"* | rate limit = 임대(1) · 계획 교체 = 생성 전용(30). ⛔ **임대 없이 데몬 가동 중 KIS 를 부르는 경로를 만들지 마라** 로 치환 | BG-2 | CLAUDE.md `AG` 조항 |
| 4 | `S2` `acquireBuildPlanLock` 의 데몬 거부 | guest 역할만 면제 · 락 자체는 유지(GUI 지연 사유 유지) — 규칙 28 | BG-2 | CLAUDE.md `S2` 조항 *"⛔ 이 락 배선을 지우지 마라"* 유지 + 면제 1줄 |
| 5 | `AH` 순서 `BUSY→TODAY_PLAN→UNKNOWN→DEADLINE→DAEMON_HOLDINGS→DAEMON` | `BUSY→TODAY_PLAN→UNKNOWN→DEADLINE→허용` — 규칙 29 | BG-2 | CLAUDE.md `AH` 조항 · `G-AH1`·`G-AH5` 개정 |
| 6 | `DAEMON_HOLDINGS` 문구에 *"정지 후"* 금지 | 코드 삭제. 승계 규약: ⛔ **데몬 가동을 브리핑 거부 사유로 되살리지 마라** · 자동 경로 알림에 정지 지시 0건 유지 | BG-2 | CLAUDE.md `AH` 조항 |
| 7 | 일일 손실 한도 *"대입은 여기 한 곳뿐 — 장중에 바꾸지 않는다"*(`daemon.mjs:2076`) | 기동 시 국면 stale 이었던 날만 · 오늘 국면 첫 관측 시 1회 · 강화만 — 규칙 31 | BG-2 | 코드 주석 |
| 8 | 브리핑 상한 10분(`PREMARKET_TIMEOUT_MS`) · `BH` 마감 파생 | 데몬 가동 시 ×`GUEST_SLOT_EVERY` · BH 파생은 선택된 값에서 — 규칙 32 | BG-2 | `G-BH6` 개정 |
| 9 | T4 경고 `startBlocksStage2` · CLAUDE.md *"⛔ 09:03 이전 수동 START 금지"* | 삭제 — 규칙 34 | BG-2 | CLAUDE.md 헤더 · `G-AG19` 개정/삭제 |
| 10 | `AG` 순서 *2단계 09:03 → START 09:05 → 상한 09:20* · *"⛔ 08:50 으로 되돌리지 마라"* | *1단계 08:30 → START 08:55 → 2단계 09:03(guest) → 상한 09:20*. 승계 규약: ⛔ **자동 START 를 09:00 이후로 미루지 마라**(정규장 무감시) · ⛔ **BG-2 없이 이 순서를 쓰지 마라** | BG-3 | CLAUDE.md 헤더·`AG`·인간 관문 절 · `G-AG13` 개정 |
| 11 | `premarketRunning()` 지연 사유 | **유지**(무변경). 의미 갱신: 1단계(국면 판정) 중 기동 금지 — 기동 시 국면으로 손실 한도를 고정하기 때문 · `startDaemon` 409 와 짝 | — | CLAUDE.md `AG` 조항 문장만 |
| 12 | AW `wakeDecision` ⓐ(자동 START 슬롯 결합) | ⓐ 삭제 · OPEN∧WAKE → 자동 START 1회 무장(지연 경로) — 규칙 38 | BG-3 | `G-AW1 ⓖ·ⓗ·ⓙ` 개정 |
| 13 | 양방향 pid 락(재배치↔데몬) | 무변경 | — | — |
| 14 | `quoteIsLive` · 진입 창 · `AC` 20% · 호가 정렬 · `apply-plan` 게이트 | 무변경(2단계 = 같은 스크립트 · 같은 시각) | — | — |
| 15 | tick 예산 `TICK_BUDGET_MS` | 무변경. 공유 구간에는 계획이 없어 관심 루프가 비므로 이월 증가 없음(규칙 24) | — | — |
| 16 | 후보 P *"gui/main 은 KIS 에 닿지 않는다"* | 무변경. guest 역할은 `premarket.mjs` 자식만(규칙 3) | — | `G-BG7` 이 함께 잰다 |

⛔ 가드는 대체 설계가 커밋되는 **같은 변경**에서만 바뀐다 — 1은 BG-1, 2~9는 BG-2, 10·12는 BG-3. 각 행의 CLAUDE.md·게이트 개정도 같은 커밋이다.

## 7. 불변식

- 손절 판정이 익절보다 먼저(§6.1) · 손절선 하향 금지 — 무접촉.
- **임대가 무효면 데몬은 현행 버킷과 비트 단위로 같은 경로**를 탄다.
- 데몬 쪽 판독 실패는 **양보 쪽**(30초 상한), guest 쪽 실패는 **브리핑 실패 쪽**이다 — 어떤 실패도 데몬 기동·tick 을 막지 않는다(예외를 던지지 않는다 · `BB` 와 같은 결).
- 데몬 가동 중 오늘 계획은 생성만, 교체 없음.
- 일일 손실 한도는 장중에 완화되지 않는다.
- GUI 는 KIS 를 부르지 않는다.

## 8. 작업 분해 · 배정 · 게이트 · 실측

### 8.1 배정
| 단계 | 작업 | 담당 |
|---|---|---|
| BG-1 | `limiter.mjs` 역할·칸·임대·복귀(§3) · `daemon.mjs` owner 선언·정착·전이 로그·간격 요약(규칙 2·17·26) · `premarket.mjs` guest env(규칙 3) · ARCHITECTURE §5.3 갱신 · G-BG1~9 | trading-engineer |
| BG-1 | 리뷰(`ratelimit:` `race:` `stoploss:` 집중) | code-reviewer |
| BG-2 | `premarket.mjs` 가드 대체·라벨·알림 문구(27·33) · `daemonPid.mjs` 면제(28) · `daemon.mjs` 손실 한도 강화(31) · `gui/main/premarket.ts` 게이트·타임아웃·`startBlocksStage2` 삭제(29·32·34) · 기존 게이트 개정 · G-BG10~15 · CLAUDE.md 조항(§6 표 2~9) | trading-engineer |
| BG-2 | 렌더러: `DAEMON*` 분기·T4 경고 제거 · C-2 문구(35) · `npm --prefix gui run build:renderer`·`build:main` | dashboard-designer |
| BG-2 | 리뷰 | code-reviewer |
| BG-3 | `AUTO_START_TIMES` · AW 대체(37·38) · `G-AG13` 개정 · G-BG16~17 · CLAUDE.md(§6 표 10~12) | trading-engineer |
| BG-3 | 리뷰 | code-reviewer |
| 각 단계 | 사용자 요청 시 커밋 | git-release-manager |

### 8.2 게이트 (신규 G-BG* · 판정은 전부 `exit code` · async 는 `await check`)
**BG-1**
- **G-BG1** 칸 판정 값 — 연속 3,000칸에서 guest·owner 칸이 서로소이고 합집합이 전체 · `SLOT_MS === CALL_GAP_MS`(파생 · 리터럴 0).
- **G-BG2** 임대 유효성 값 — 유효 / 자기 pid / 사망 pid / `renewedAt` 30초 초과 / 파싱 실패+신선 mtime(유효) / 파싱 실패+묵은 mtime / 부재.
- **G-BG2b** (BG-1 리뷰 추가) 임대 판독 — stat 이 ENOENT 아닌 오류면 판독 시각을 mtime 으로(양보) · ENOENT → 무효 · 부재 → `text:null`.
- **G-BG3 복귀 (필수 · 실프로세스 · `STOCK_ROOT` 임시)** — ⓐ guest 자식 정상 종료 → 파일 삭제 · owner 다음 판정 비공유 ⓑ guest 자식 강제 종료(Windows `taskkill /F` · exit 훅 미실행) → 파일 잔존이어도 owner **다음 판정** 비공유(TTL 대기 없음) ⓒ 갱신 정지(가짜 pid=살아 있는 무관 프로세스) → TTL 이전 공유 · 이후 비공유.
  **역주입 3종(각각 게이트가 exit≠0 이어야 한다):** ① pid 생존 판정 제거 → ⓑ 가 빨강 ② TTL 판정 제거 → ⓒ 가 빨강 ③ owner 가 임대 대신 고정 몫으로 도는 사본 주입 → G-BG4 가 빨강. 리뷰어는 역주입 결과(exit code)를 리뷰 기록에 남긴다.
- **G-BG4 정적 분할 금지** — limiter 소스에 몫을 받는 env 판독 0건(허용 env 는 `KIS_RATE_LIMIT_PER_SEC`·`KIS_LIMITER_ROLE` 둘) · 임대 없는 owner 의 연속 5회 `acquire()` 간격이 현행 버킷과 같음(값 단언).
- **G-BG4b** (BG-1 리뷰 차단 수정) `KIS_RATE_LIMIT_PER_SEC` 비숫자 → 0.8 + 경고 · 공유 모드 owner 가 15초 안에 `acquire()` 2회 완료(실프로세스 · 무한루프 회귀 잠금).
- **G-BG5 교차 프로세스 간격(실프로세스)** — `KIS_RATE_LIMIT_PER_SEC=4`(칸 250ms)로 owner·guest 두 프로세스가 각 N회 `acquire()` 시각을 기록 → 병합 정렬 최소 간격 ≥ `SLOT_MS − LATE_TOLERANCE_MS`. 시나리오 3: 동시 시작 · guest 가 owner 도중 진입 · owner 가 guest 도중 기동(정착 규칙 13·17 검증).
- **G-BG6 guest fail-closed** — 임대 쓰기 실패 주입 → `acquire()` throw·호출 0 · 다른 살아 있는 guest 의 신선한 임대 → throw.
- **G-BG7 배선** — `daemon.mjs::main` 순서 `acquireLock() < setLimiterRole('owner') < 첫 KIS 판독` · `premarket.mjs` 가 guest env 를 첫 `runStage`/`runSyncStep` 앞에서 심음 · `gui/` 전역에 `KIS_LIMITER_ROLE` 0건.
- **G-BG8 보유 우선 구조 보존** — tick 안 `maybeHoldingPass` 가 관심 루프 앞 1회 + 루프 안 `fetchPriceSafe` 앞 1회(소스 순서 단언 · 기존 게이트가 있으면 재사용).
- **G-BG9 간격 요약 값** — `summarizeHoldingIntervals` 의 평균·최대·횟수 · 빈 입력 · 1건.

**BG-2**
- **G-BG10** `premarket.mjs` 가드 — 데몬∧계획 → `DAEMON_PLAN_EXISTS`(영구) · 데몬∧무계획 → 통과 · 재시도 본문 같은 술어 · 가드가 첫 파일 쓰기 앞(소스 순서).
- **G-BG11** `acquireBuildPlanLock` — guest+데몬 → 획득 · exclusive+데몬 → throw(실프로세스 2종).
- **G-BG12** AH 게이트 — 새 순서 값 단언 · 데몬O·보유3 → 허용 · `GateCode` 에 `DAEMON` 문자열 0건 · 게이트 문구·`BLOCKED_CAUSE` 에 *"정지"* 0건.
- **G-BG13** 손실 한도 강화 순수 함수 — stale 기동+더 엄격 → 채택 · 더 느슨 → 유지 · 신선 기동 → 무접촉 · 2회차 → 무접촉.
- **G-BG14** 타임아웃 파생 — GUI `GUEST_SLOT_EVERY` 리터럴 = limiter 값 · 데몬 가동 시 30분 · BH 파생이 선택값을 씀.
- **G-BG15** T4 잔재 0 — `startBlocksStage2` 0건(main·preload·renderer).

**BG-3**
- **G-BG16** AW — `wakeDecision` 에 `autoStartMin` 0건 · OPEN∧WAKE → 무장 1 · `startDaemon` 직접 호출 0.
- **G-BG17** 아침 순서 값 — `STAGE_TIMES[0] < AUTO_START < 09:00 ≤ STAGE_TIMES[1] < 지연 상한` · 그리고 G-BG10·G-BG12 가 같은 실행에서 초록(BG-2 선행 전제).

**개정 대상 기존 게이트**: `G-AG13` · `G-AG16`(지연 의미 문장) · `G-AG19 ⓐ~ⓖ`(T4) · `G-AH1` · `G-AH5`(순서 배열 `test-gate.mjs:11610`) · `G-AH7` · `G-AW1 ⓖ·ⓗ·ⓙ` · `G-BH6` · `G-BH10`. ⚠️ 본문을 고치면 그 조항을 검증하는 테스트를 함께 본다 — 개정 게이트가 **옛 결함을 요구하지 않는지** 리뷰어가 확인한다.

### 8.3 검증 방법
- 각 단계: `node scripts/test-gate.mjs` 전부 초록 + GUI 빌드 2종. 명령은 `docs/COMMANDS.md`.
- BG-1: `KIS_RATE_LIMIT_PER_SEC=4` 로 `node --env-file=.env engine/daemon.mjs --dry-run` 기동 상태에서 `node scripts/premarket.mjs --stage 1` 을 **가드 우회 없이 돌릴 수 없음**을 확인(BG-1 단독은 동작 변화 0 이어야 한다).
- BG-2: 드라이런 데몬 가동 중 GUI 수동 브리핑 → 거부 없음 · 데몬 로그에 임대 시작/종료/간격 요약 · 계획 생성 후 다음 tick 에 관심 루프 시작.

### 8.4 실측 확인 항목
| # | 항목 | 통과 조건 | 시점 |
|---|---|---|---|
| M1 | **보유 감시 간격 가설(규칙 25)** | 임대 구간 요약의 간격 평균이 `10 + N×1.875 + 2초` 이내 · 최대가 비공유 날 최대 + 5초 이내 | BG-2 후 2단계 공유 1회 + 장중 전체 실행 공유 1회 |
| M2 | 공유 구간 `EGW00201` | 데몬·브리핑 로그 합계 0건 | M1 과 같은 실행 |
| M3 | 장중 전체 실행(guest) 소요 | 추정 ~13분 · 30분 타임아웃 안 | BG-2 후 1회 |
| M4 | 비정상 사망 복귀 실물 | 장중 guest 실행 중 브리핑 자식 강제 종료 → 데몬 로그 "임대 종료" 가 다음 보유 패스 이전 | BG-2 후 1회(드라이런 가능) |
| M5 | 아침 공유 실경로 | 수동 08:55 START(BG-2 상태) → 09:03 자동 2단계 성공 → 계획 적재 → 진입 판정. **BG-3 착수 선결** | BG-2 후 거래일 1회 |
| M6 | 늦은 기상 skip 빈도 | 임대 구간당 skip ≤ 5% (초과면 `LATE_TOLERANCE_MS` 재검토) | M1 과 같은 실행 |

### 8.5 BG-2 착수 전 기획자 판정 대상 (BG-1 리뷰 권고 · 2026-10-07)
- R1 `acquire()` 뒤 `getToken`·콜드 TLS 지연이 실제 전송 간격을 깎는다(칸 보장은 acquire 반환 시각 기준) — `getToken` 을 `acquire` 앞으로(quote·order·balance 호출부) · M2 가 판정.
- R2 guest 갱신 `renameSync` 가 owner 판독과 겹치면 EPERM → 규칙 15 로 브리핑 전체 실패(장중 ~0.5% 추정) — 짧은 재시도 후 fail-closed 여부(규칙 15 문언).
- R3 루프 생존·진행 정체 시 `setInterval` 갱신이 임대를 계속 살린다 — 진행 기반 갱신으로(규칙 12 변경).
- R4 판독+stat 지속 실패 시 30초 상한 부재(G-BG2b 갈래) — 최초 실패 시각 + `LEASE_TTL_MS` 상한 1줄.
- R5 두 프로세스 `KIS_RATE_LIMIT_PER_SEC` 불일치 — 임대 파일 `slotMs` + owner 1회 로그(비용 0).

## 9. 사용자 판정 — ✅ 2026-10-07 전부 권고안 채택("권고대로")

| # | 질문 | 선택지 | 권고 |
|---|---|---|---|
| **Q1** | 2단계를 데몬 **안**(B)에서 돌릴 것인가, 임대 받은 **별도 프로세스**(B′)로 돌릴 것인가 | B: 함수 추출(BG-0) 선행 · `process.exit` 12곳 리팩터 · 실패 시 데몬 사망 위험 / **B′**: 추출 0 · 규칙 사본 0 · 공백 동일(≈0) · 2단계 ~75초 | **B′** — 데몬이 이미 매 tick 계획을 다시 읽어(P1) B 가 더 얻는 것이 없다 |
| **Q2** | 브리핑 몫(guest 칸 비율) | 1/2(0.4건/초 · 장중 전체 ~9분 · 보유5 주기 ~22초) / **1/3**(0.27 · ~13분 · ~19초) / 1/4(0.2 · ~17분 · ~18초) | **1/3** — 손절 우선(사용자 요구 3)과 장중 편성 마감(14:00) 사이의 균형 |
| **Q3** | 아침 자동 START 시각 | **08:55** / 09:00 | **08:55** — 부팅(잔고 대조·기준 자산)이 개장 전에 끝난다 · PRE_AUCTION 이라 잃는 것 0 |
| **Q4** | 달력 오판일(AW OPEN) 자동 START | **(a) 1회 무장**(지연 경로 재사용) / (b) 알림만 · 수동 START | **(a)** — 오늘 동작(09:05 슬롯이 띄움)을 보존한다 |
| **Q5** | 기동 시 국면 stale 이었던 날, 장중 1단계 뒤 일일 손실 한도를 **강화 방향 1회** 갱신 | **수용** / 거부(그날은 env 한도로 끝까지) | **수용** — 오늘은 STOP→START 재기동이 하던 일이다. 거부하면 장중 복구일의 한도가 오늘보다 느슨해진다 |
| **Q6** | 잔여 공백 수용: 장중 브리핑 **도중 데몬이 죽으면** `startDaemon` 이 브리핑 종료까지 409(최대 ~18분) | **수용 · 별도 후보로 등록** / BG 에 포함 | **수용** — 409 는 1단계 국면 판정과 손실 한도 고정의 짝이라 풀려면 축이 하나 더 열린다 |

## 10. 토큰 · 비용 영향 (제0원칙)

- LLM 호출: **+0회/일**(전부 결정론적 룰).
- KIS 호출: BG-1 **+0** · BG-2 **+0**(장중 복구일은 STOP→START 재기동의 부팅 조회 ~3건이 오히려 준다) · BG-3 **+1건/일**(08:55 기동이 계획보다 앞서 기준 자산을 주문가능현금 1콜로 확정 · `daemon.mjs:1681`). 총 호출 속도는 **늘지 않는다** — 같은 0.8건/초를 시간 칸으로 나눌 뿐이다. 유료 인프라·의존성 0.
- 새 상태 파일 1개(`state/kis-lease.json` · gitignore 대상 `state/` 안).

## 11. `live` 영향

- 칸 길이·허용 지연이 `CALL_GAP_MS` 파생이라 `KIS_RATE_LIMIT_PER_SEC` 를 올리면 자동으로 줄어든다. 단 실전 ~20건/초면 칸 50ms · 허용 지연 5ms 로 **Windows 타이머 해상도(~15.6ms) 아래**다 — 늦은 기상 skip 이 폭증할 수 있다. **`live` 전환 스펙에서 칸 규칙을 재검증한다**(실운영 전 선결 과제에 1줄 추가 권고 — 사용자 승인 시 백로그 갱신).
- GUI 브리핑은 `TRADING_MODE=paper`·모의 주소로 고정 spawn 되고 live 데몬은 CLI 전용이다 — live 날에는 두 프로세스가 **다른 서버·앱키**를 쓸 수 있어 공유가 불필요한데도 guest 가 양보한다(손해는 브리핑 소요뿐 · 안전 방향).
- 다른 PC(같은 앱키)와의 교차 충돌은 **오늘과 같다**(임대는 로컬 파일) — BG 는 악화시키지 않는다.

## 12. 하지 않는 것 (YAGNI)

- limiter 우선순위 큐(규칙 23 — 동시 대기자 0).
- 작업 보존형(work-conserving) 공유 · 교차 프로세스 토큰 파일 락(크래시가 남긴 락이 데몬을 막는 fail-closed 경로가 생긴다).
- 데몬 내부 계획 적재 이벤트·IPC(이미 매 tick 판독).
- 임대 상태 GUI·웹 표시 · 몫 설정 UI · env 노출.
