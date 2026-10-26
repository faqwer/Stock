# 스펙: 후보 BG — 브리핑 중 보유 종목 감시 공백 제거 (KIS 한도 임대 + 데몬 가동 중 브리핑)

> 상태: **BG-1 커밋 `1319ae5` · BG-2 커밋 `0a4577b` · BG-3 커밋 `3e0e2d1` · 실물 확인 중 (M1~M6 · 첫 적용일 2026-10-08)** · M5 선행 조건은 2026-10-07 사용자 결정으로 생략 · BG-3 적용 첫 거래일이 M5 실측을 겸한다 (§8.5 — R1·R2·R3·R4 는 BG-2 에 포함 = 규칙 40~43 · G-BG18~20 · R5 는 `live` 전환 스펙으로 이관 · §4·§8 의 줄 번호·위치 전제를 2026-10-07 코드로 재실측) · 2026-10-07 착수 지시("BG작업 시작")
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
12. guest 는 **첫 `acquire()` 에서** 임대를 쓰고(데몬 생존 여부와 무관하게 항상), `LEASE_RENEW_MS = 5_000` 주기 `setInterval(...).unref()` 로 `renewedAt` 을 갱신하며, `process.on('exit')` 에서 **자기 pid 일 때만** 지운다. → **BG-2 규칙 41 이 개정**: `setInterval` 삭제 · 갱신은 `acquire()` 안에서만(진행 기반).
13. guest 의 임대 쓰기 직후 첫 호출은 **`SETTLE_SLOTS = 2` 칸 뒤** 이후다(owner 가 임대를 보기 전의 칸을 쓰지 않게).
14. guest 는 **매 `acquire()`** 마다 `runningDaemonPid()`(소유자 `engine/daemonPid.mjs` — ⛔ 사본 금지)로 데몬 생존을 다시 잰다 — 생존이면 공유 모드(guest 칸만), 아니면 비공유(전체 한도). 아침 08:30 1단계가 오늘처럼 전체 속도로 도는 근거다.
15. **guest fail-closed**: 임대 쓰기·갱신 실패, 또는 파일이 **다른 살아 있는 pid** 의 신선한 임대를 담고 있으면 `acquire()` 가 던진다(호출 0 · 일시 장애 표식 없음 = 영구). 브리핑이 실패할 뿐 데몬은 무영향이다. ⛔ 실패를 삼키고 호출하지 마라. → **BG-2 규칙 42 가 개정**: 갱신 실패는 안전 창(`LEASE_SAFE_MS`) 안에서만 견딘다 · 쓰기 실패 `fail` 은 sticky 아님.
16. owner 의 **유효 임대** 판정(매 `acquire()` 마다 파일을 읽는다 — 최대 0.8회/초):
    - 파싱 성공 ∧ `pid !== process.pid` ∧ `livePid` 생존 ∧ `now − renewedAt ≤ LEASE_TTL_MS(30_000)` → 유효
    - 파싱 실패 ∧ 파일 mtime 이 `LEASE_TTL_MS` 이내 → **유효로 본다**(양보 쪽 · 30초 상한)
    - 그 밖(부재 · pid 사망 · 갱신 정지 30초 초과 · mtime 30초 초과) → 무효 = **전체 한도 복귀**
    - → **BG-2 규칙 43 이 보강**: 판독 실패 분기가 연속 30초를 넘으면 무효.
17. owner 는 `setLimiterRole('owner')` 이후 첫 호출을 `SETTLE_SLOTS` 칸 뒤로 미룬다(guest 가 데몬 pid 를 볼 시간).

### 3.4 복귀 규칙 — 필수 (사용자 요구 1·2)
18. **정상 종료**: guest 의 exit 훅이 파일을 지운다 → owner 의 다음 `acquire()` 가 전체 한도.
19. **비정상 사망**(kill · 크래시 · exit 훅 미실행): pid 사망 → owner 의 **다음 `acquire()`** 가 전체 한도(`livePid` 즉시 판정 · TTL 을 기다리지 않는다).
20. **hang**(pid 생존 · 갱신 정지): `LEASE_TTL_MS` 경과 후 전체 한도.
21. **pid 재사용**: `renewedAt` 이 갱신되지 않으므로 20 과 같이 30초 상한.
22. ⛔ 위 18~21 중 **어느 판정도 지우지 마라** — 각 판정이 막는 경로가 다르다(G-BG3 역주입 3종이 잠근다).

### 3.5 우선순위 (사용자 요구 3) — 기존 구조가 소유한다
23. **보유(10초) 우선은 이미 코드로 강제돼 있다** — tick 이 보유 패스를 관심 루프 **앞**에, 그리고 **후보마다** 끼워 부른다(`daemon.mjs:807,851` · BG-1 커밋 후 재실측 — 옛 `:769,813`). 데몬 안의 KIS 호출은 전부 직렬이라 동시 대기자가 없으므로(P6) **limiter 우선순위 큐는 만들지 않는다**(YAGNI · 효과 0).
24. 게다가 공유 구간에는 **오늘 계획이 없다**(§4 규칙 30의 귀결) — 관심 루프가 비어 데몬 몫은 보유 감시·체결 확인·Market Pulse 만 쓴다.
25. **가설(추정 · 실측 M1 대상):** 공유 중 데몬 칸 = 3칸 중 2칸 → 데몬 실효 간격 평균 1.875초. 보유 N종목의 보유 패스 간격 ≈ `10초 + N × 1.875초`(오늘 `10 + N × 1.25`) — N=5 에서 약 19.4초 vs 16.3초(**+3초 내외**). *"손절 감시 주기가 거의 유지된다"* 는 이 추정이고 아직 사실이 아니다.
26. 측정 장치(최소): 데몬은 임대 **시작·종료 전이**에 로그 1줄씩, 종료 시 `임대 구간 N초 · 보유 패스 M회 · 간격 평균 x초 · 최대 y초` 1줄을 남긴다. 집계는 순수 함수(`summarizeHoldingIntervals(startsMs[])`). ⛔ 텔레그램 금지(손절 채널).

### 3.6 BG-1 단독 커밋 시점의 안전성
BG-1 만 커밋되면 **동작 변화 0** 이다 — 기존 가드(`premarket.mjs` 데몬 가드 · `acquireBuildPlanLock` 데몬 거부 · AH `DAEMON*`)가 그대로라 guest 와 owner 가 **동시에 살아 있는 경우가 생기지 않고**, 혼자일 때는 둘 다 비공유(현행 버킷)다. 추가되는 것은 guest 의 임대 파일 쓰기와 2칸(2.5초) 정착 대기뿐이다.

## 4. 규칙 — BG-2: 데몬 가동 중 브리핑 허용 (B-3 · 장중 공백 제거)

> **위치 표기는 2026-10-07 BG-1 커밋(`1319ae5`) 직후 재실측이다**(CLAUDE.md 워크플로우 D 착수 시 전제 실측). 줄 번호는 착수 시 다시 grep 으로 확인하고, 어긋나면 **함수명이 원천**이다.

27. **`premarket.mjs` 데몬 가드 대체.** 가드는 **두 곳**이다 — ⓐ `main` 첫머리(`scripts/premarket.mjs:563-566` · `stage` 와 무관한 0번 단계 · 어떤 파일도 쓰기 전) ⓑ 1단계 재시도 본문 첫머리(`runStage1` 안 `retryStage1` 콜백 · `:363-366` · BH 의 시도마다 재확인). 두 곳의 `runningDaemonPid()` 거부를 같은 술어로 바꾼다: **데몬 생존 ∧ `statePath(\`plan-${today}.json\`)` 존재 → `fail('사전 점검', …, 'DAEMON_PLAN_EXISTS')`**(영구 · transient 아님). 데몬 생존 ∧ 계획 없음 → 진행(guest). 계획 파일 경로는 같은 파일의 2단계 판독(`:503`)과 같은 식 — ⛔ 경로 사본을 새로 만들지 말고 한 헬퍼(예: `todayPlanFile(today)`)로 두 가드와 `:503` 이 함께 쓴다.
    - 라벨: `STAGE1_REASON_LABELS`(`:192-197`)의 `DAEMON_RUNNING` 키를 **`DAEMON_PLAN_EXISTS: '데몬 가동 중 · 오늘 계획 이미 있음'`** 으로 교체한다(옛 키 삭제 — 남기면 쓰이지 않는 코드가 라벨 전수성을 흐린다). 경로·pid 는 라벨에 넣지 않는다(본문 `detail` 에만).
    - 거부 문구에 *"정지한 뒤 다시 실행"* 을 넣지 마라(§6 표 6 승계 — 정지 지시 0건).
    - 근거: 가드가 막던 위험은 *"가동 중 계획·국면 교체"* 다. 계획이 **없을 때만** 돌게 하면 교체는 *없음 → 생성* 한 방향뿐이다(P1 의 재적재는 이미 안전). 국면(`regime.json`)은 교체되지만 tick 에서 `regimeParams` 의 소비자는 **진입 판정 하나**(`daemon.mjs:707` → `:898 evaluateEntry`)이고 계획이 없으면 진입이 0이다 — 보유 감시는 국면을 읽지 않는다(재실측). 손실 한도 쪽은 규칙 31 이 소유한다.
    - 동기화 스텝(`runSyncStep` → `sync-state.mjs`)은 데몬 생존 시 스스로 `SYNC_BUSY` · exit 0 으로 건너뛴다(`sync-state.mjs:139-149`) — 1단계를 멈추지 않는다(`AU-4` 무변경 · 추가 작업 0).
28. **`acquireBuildPlanLock` 데몬 거부 대체**(`engine/daemonPid.mjs:175` · 데몬 거부 `:194-198`). 시그니처를 `acquireBuildPlanLock({ allowDaemon = false } = {})` 로 바꾸고 `allowDaemon === true` 일 때만 `:194-198` 의 데몬 거부를 건너뛴다(락 쓰기·편성 중복 거부·재배치 거부·touch 는 그대로).
    - 호출부: `scripts/screen-candidates.mjs:447` · `scripts/build-plan.mjs:1038` 만 `{ allowDaemon: limiterRole() === 'guest' }` 를 넘긴다. `scripts/core-monthly.mjs:800` 은 **인자 없음 그대로**(= 오늘처럼 거부).
    - `limiterRole()` 은 `engine/kis/limiter.mjs` 가 새로 export 하는 함수 하나(현재 모듈 상태 `role` 을 돌려준다 · 잘못된 env 면 `null` = guest 아님). ⛔ env 문자열 사본 금지.
    - ⛔ **`daemonPid.mjs` 가 limiter 를 import 하지 마라** — limiter 가 이미 `daemonPid.mjs` 를 import 한다(`limiter.mjs:20`). 역방향 import 는 순환이고, `daemonPid.mjs` 의 모든 소비자(`sync-state`·GUI 아닌 스크립트 전부)가 limiter 의 기동 로그·env 판독을 떠안는다. 그래서 역할은 **호출부가 판독해 넘긴다**.
29. **AH 게이트 순서 대체**(`gui/main/premarket.ts::evaluatePremarketGate` · `:244-275`): `BUSY → TODAY_PLAN → UNKNOWN_POSITIONS → DEADLINE → 허용`. **`DAEMON_HOLDINGS`·`DAEMON` 코드 삭제** — 삭제 위치: 분기 `:265-273` · `GateCode` 유니온 `:196-202` · `BLOCKED_CAUSE` `:591-597`(`Record<GateCode,…>` 전수성이 남은 키를 강제한다) · `preload.ts:78` 주석 · 렌더러 `hooks/usePremarket.ts:58-59` 타입 유니온(렌더러에 `DAEMON*` 값 분기는 **없다** — 재실측 · 타입만 지운다). 판정 순서 주석(`:230-239`)의 `DAEMON_HOLDINGS`·`DAEMON` 문단도 지운다. `TODAY_PLAN` 은 계속 2번이다.
    - ⚠️ `GateInput.daemonRunning` 필드는 **지우지 않는다** — `watchGapRisk`(`:289-296`)와 규칙 32 의 타임아웃 선택이 쓴다.
30. **계획 생성 전용(재적재 규약).** 데몬 가동 중 계획 파일은 *없음 → 생성* 만 일어난다(27·29 의 `TODAY_PLAN`). 시점 = 파일이 생긴 뒤 **다음 tick(≤5초)**(`daemon.mjs:703` `loadTodayPlan()` 매 tick · 정의 `:313`) · 원자성 = `writeJSON` tmp→rename(부분 파일 판독 불가) · 보유/주문 중 종목 = `evaluateEntry` 가 보유 티커를 건너뛴다(`risk.mjs:329` · 낙관적 pending 포지션 포함) · 계획이 짧아지는 경우의 커서 보정은 이미 있다(`daemon.mjs:827-828`) · 하루 1회 = `TODAY_PLAN`. ⛔ 데몬에 계획 적재 코드·이벤트를 새로 만들지 마라(이미 매 tick 읽는다).
31. **일일 손실 한도 1회 강화.** 위치 재실측: 기동 시 계산은 함수가 아니라 **`main` 안 인라인 블록**이다(`daemon.mjs:2085-2118` — `regimeStale` 판정 `:2086` · 전략/`paramsFor` 분기 `:2097-2116` · `resolveDailyLossLimit` `:2117` · 유일 대입 `:2118`). 그래서:
    - ① `:2097-2117` 을 순수 함수 하나로 추출한다(예: `computeDailyLossLimit({ regimeRaw, today, settings, strategies }) → { pct, source, strategyLossPct, regimeSource, warnings }` · 내부는 기존 `resolveActiveStrategies`·`strictestOf`·`paramsFor`·`resolveDailyLossLimit` 그대로). 기동(`:2117-2118`)과 tick 재검사가 **이 함수 하나**를 부른다(⛔ 사본 금지).
    - ② 모듈 상태 2개: `bootRegimeStale`(= `:2086` 의 값 · 기동 시 1회 대입) · `lossLimitRechecked`(래치 · 초기 `false`).
    - ③ tick 의 `regime` 판독 직후(`:702` 다음 · 보유 패스·일일 손실 판정보다 앞): `bootRegimeStale ∧ !lossLimitRechecked ∧ regime.asOfDate === kstDate()` 이면 래치를 `true` 로 세우고 ①을 부른다 → `next.pct > maxDailyLossPct`(음수라 **0 에 더 가까운 쪽이 더 엄격** · `strictestOf` 와 같은 방향)일 때만 `maxDailyLossPct = next.pct` + 로그 1줄(옛 값 → 새 값 · 원천). 같거나 느슨하면 무접촉 + 로그 1줄(유지).
    - ⛔ 완화 방향 금지 · ⛔ 두 번째 변경 금지(래치는 판정 **전에** 세운다 — ①이 던져도 재시도하지 않는다 · 던지면 로그 1줄 + 기존 값 유지 · 데몬은 죽지 않는다) · ⛔ 기동 시 국면이 오늘 것이었던 날은 무접촉.
    - `:2118` 주석 *"대입은 여기 한 곳뿐 — 장중에 바꾸지 않는다"* 를 *"기동 1곳 + 규칙 31 의 1회 강화 1곳뿐"* 으로 고친다(§6 표 7).
    - 귀결(수용): 강화된 한도를 이미 넘은 상태면 그 tick 의 일일 손실 판정이 청산을 발동한다 — 오늘의 STOP→START 재기동과 같은 결과다(Q5).
    - (오늘은 장중 브리핑 = STOP→START 라 재기동이 이 일을 했다 — BG 가 재기동을 없애므로 대체가 필요하다.)
32. **브리핑 타임아웃(guest 인지).** 위치: `gui/main/premarket.ts::runPremarket` `:491-545`. 판정 입력을 **한 번** 모은다 — `:500` 의 `collectGateInput(roots, cal)` 결과를 변수로 받아 게이트(`evaluatePremarketGate`)와 타임아웃 선택이 **같은 값**을 쓴다(⛔ `daemonRunning()` 재판독 금지 — 게이트와 타임아웃이 다른 시각의 사실을 보게 된다). `input.daemonRunning` 이면 `PREMARKET_TIMEOUT_MS × GUEST_SLOT_EVERY`(30분), 아니면 `PREMARKET_TIMEOUT_MS`(`:39` · 10분).
    - `GUEST_SLOT_EVERY` 는 TS 가 `.mjs` 를 import 하지 않으므로 `premarket.ts` 에 **리터럴 사본 + 대조 게이트**(`G-M33` 선례 · 원천 `engine/kis/limiter.mjs:61`).
    - `BH` 파생: `stage1RetryDeadlineMs(cal, now)`(`:393-395`)·`stage1RunTimeoutMs(cal, now)`(`:404-406`)의 `PREMARKET_TIMEOUT_MS` 자리를 **세 번째 인자 `timeoutMs`** 로 받는다(기본값 두지 않는다 — 호출부 `:517-518` 이 선택값을 넘긴다). 2단계·전체 실행의 kill 상한(`:518` 의 `: PREMARKET_TIMEOUT_MS`)도 선택값으로.
    - `PREMARKET_MAX_MINUTES`(`:41`)를 쓰는 곳(`watchGapRisk` `:294` · AW `marketOpenProbe.ts:270` `premarketMaxMin`)은 **데몬 미가동 경로의 값**이라 무변경.
    - `DEADLINE` 문구(`:262`)의 *"편성 소요(최대 10분)"* 에서 **괄호 숫자를 지운다** — 데몬 가동 시 30분이라 거짓이 된다(리터럴 `10` 을 파생으로 바꾸지 말고 지운다 · 문구에 새 숫자 0). `INTRADAY_DEADLINE_MIN` 주석(`:186-189`)의 근거도 갱신: 최악 14:00 + 30분 = 14:30 → 15:15 까지 진입 창 45분.
33. **2단계 완료 알림 문구**(`scripts/premarket.mjs` `runStage2` 완료 알림 · `:508-525`, 문구 `:522`): 완료 시점에 데몬이 살아 있으면 *"가동 중인 데몬이 다음 tick 에 계획을 싣습니다"* · 아니면 현행 문구. 판정은 `runningDaemonPid()` 1회. ⛔ 시각 리터럴 금지.
34. **T4 경고 삭제** — 위치: 술어 `gui/main/premarket.ts:346-362` · status 타입 필드 `:170-177` · status 송출 `:750` · 렌더러 경고 `components/DaemonControl.tsx:307-317`(주석 `:68` 의 언급 포함) · 훅 타입 `hooks/usePremarket.ts:80`(주석)·`:102`. `startBlocksStage2` 는 `preload.ts` 에는 **없다**(재실측). BG-2 이후 수동 조기 START 는 2단계를 막지 않는다 — 남기면 거짓 경고.
35. **확인 대화 C-2 문구**(데몬 미가동 + 보유 + 개장 뒤 종료 · 렌더러 `components/DaemonControl.tsx:338` 분기): 사실 문장에 *"데몬을 먼저 기동한 뒤 실행하면 감시가 끊기지 않습니다"* 를 더한다. 술어(`watchGapRisk` · main `:289-296`)는 무변경.
36. **무변경으로 남기는 것(명시)**: `startDaemon`(`gui/main/daemonControl.ts:571`)의 `premarketBusy()` 409(`:575`) · 자동 START 지연 사유 `premarketRunning()`(`:196`) · `AUTO_START_TIMES` · `STAGE_TIMES` · `quoteIsLive` · `apply-plan` 전 게이트(AC 20% 포함) · `TICK_BUDGET_MS` · 양방향 pid 락(재배치↔데몬) · `BE`·`BS` 재시도 규약 · `core-monthly` 의 편성 락 데몬 거부(규칙 28).

### 4.1 BG-1 보강 — §8.5 판정 R1·R2·R3·R4 (BG-2 에 포함 · `engine/kis/` 단독)

> BG-1 리뷰 권고 5건 중 4건을 BG-2 범위로 넣는다. 공유 모드가 **실제로 켜지는 것은 BG-2 부터**라(§3.6 — BG-1 단독은 동시 생존 0) 이 4건은 BG-2 와 같은 커밋이어야 의미가 있고, 그 전에는 동작 변화 0 이다. 판정 근거는 §8.5.

40. **(R1) 토큰은 칸을 받기 전에 확보한다.** `engine/kis/` 의 `acquire()` 호출 8곳 전부에서 `const token = await getToken(…)` 을 `await acquire()` **앞**으로 옮긴다 — `quote.mjs:83-84`(`getPrice`) · `:152-153`(`getCandles`) · `order.mjs:63-64`(`placeOrder`) · `:135-136`(`cancel`) · `orderResv.mjs:59-60`(`call`) · `balance.mjs:87-88`(`getBalance` 페이지 루프 안 — **루프 안에 둔 채** 순서만) · `:195-196`(`getOrderableCash`) · `:259-260`(`inquireDailyCcld`).
    - `acquire()` 반환과 `fetch` 사이에는 **동기 코드만** 둔다(URL·헤더·본문 조립). ⛔ 그 사이에 `await` 를 새로 넣지 마라 — 칸 보장은 `acquire()` 반환 시각 기준이다(§3.2 규칙 7).
    - 근거: `getToken`(`auth.mjs:110`)은 캐시 적중이면 동기 파일 판독뿐이지만, 만료 시 `POST /oauth2/tokenP`(타임아웃 8초 · `:80`)를 **칸을 받은 뒤** 보내 실제 요청이 상대 역할의 칸으로 밀린다. 앞으로 옮겨도 토큰이 대기 중 만료되지 않는다 — 캐시 적중 조건이 만료 60초 전까지이고(`auth.mjs:48`), 대기 상한은 정착 2칸 + 칸 3개 ≈ 6.25초다(데몬·브리핑 자식 모두 KIS 호출이 직렬 — P6 · 브리핑 스크립트 `Promise.all` 0건 재실측).
    - `scripts/`(`market-indicators`·`screen-candidates`·`financial-snapshot`·`fetch-market-pulse`·분석 스크립트)는 이미 토큰을 인자로 받아 `acquire()` 뒤에 `getToken` 을 부르지 않는다 — 무변경.
    - 콜드 TLS(브리핑 자식의 첫 연결)는 코드로 다루지 않는다 — M2(§8.4)가 판정한다. M2 실패 시 원인 분해 후 별도 후보.
41. **(R3 · 규칙 12 개정) 임대 갱신은 진행 기반이다.** guest 의 `setInterval` 갱신(`limiter.mjs:239-245`)을 **삭제**한다. 갱신은 `acquire()` 안(`guestLeaseStep`)에서만 일어난다 — `now − leaseWrittenAt ≥ LEASE_RENEW_MS` 이면 갱신.
    - 귀결: 프로세스가 살아 있어도 KIS 호출이 멈추면(무한 대기·긴 비KIS 구간) 임대는 `LEASE_TTL_MS`(30초) 뒤 자연 만료되고 owner 가 전체 한도로 복귀한다. hang 의 상한이 **GUI 타임아웃(최대 30분) → 30초**로 준다.
    - 만료 뒤 guest 의 다음 `acquire()` 는 기존 stale 경로(`renewLease` 의 `stale` 판정 `:206` → 정착 `SETTLE_SLOTS` 칸 · `:214`)로 다시 잡는다. 이 **재기록 시에도 첫 기록과 같은 검사**(다른 살아 있는 pid 의 신선한 임대면 던진다 · `:233-236`)를 한다.
    - exit 훅(`releaseLease`)은 그대로다.
42. **(R2 · 규칙 15 개정) 갱신 쓰기 실패는 임대가 살아 있는 동안 견딘다.** 안전 창 `LEASE_SAFE_MS = LEASE_TTL_MS − SETTLE_SLOTS × SLOT_MS`(파생 · 기본 27,500ms · ⛔ 리터럴 금지). 판정은 순수 함수 하나(예: `renewVerdict({ now, leaseWrittenAt, writeOk }) → 'ok' | 'tolerate' | 'fail'`):
    - 쓰기 성공 → `ok`(`leaseWrittenAt = now`).
    - 쓰기 실패 ∧ `leaseWrittenAt > 0` ∧ `now − leaseWrittenAt ≤ LEASE_SAFE_MS` → `tolerate` — 이번 `acquire()` 는 **진행**(owner 는 아직 직전 임대를 유효로 본다) · stderr 1줄 · 다음 `acquire()` 가 다시 쓴다.
    - **안전 창은 칸 시작 기준으로 다시 잰다**(BG-2 리뷰 차단 `ratelimit:`) — 공유 모드 guest 는 `waitOwnSlot` 이 고른 칸 시작 `start` 에서 `start − leaseWrittenAt > LEASE_SAFE_MS` 이면 호출하지 않고 던진다(순수 함수 `slotWithinLease` · sticky 아님). 진입 시각 기준이면 대기한 칸만큼 owner 의 만료 판정을 넘어 전체 버킷 호출과 붙는다. 재기록 전 임대 판독 실패는 *"남의 임대"* sticky 가 아니라 이번 갱신의 쓰기 실패로 판정한다(권고 3).
    - 그 밖(첫 기록 실패 · 안전 창 초과 후 실패) → `fail` — 그 `acquire()` 가 던진다(호출 0 · `transient` 표식 없음 = 규칙 15 승계).
    - `fail` 은 **sticky 가 아니다** — 다음 `acquire()` 가 다시 쓰기를 시도한다(G-BG6 ① 의 "쓰기 실패 → 2회 throw" 와 정합 · 메시지 `KIS 임대 파일 쓰기 실패` 유지). *"다른 살아 있는 guest 의 신선한 임대"* 거부는 **sticky 유지**(`:233-236`).
    - 안전 창 근거: guest 의 마지막 허용 호출은 `renewedAt + 27.5초` 칸 시작이고 owner 는 `renewedAt + 30초` 뒤의 판정부터 전체 한도로 간다 — 그 사이 2칸이 owner 판정 지연(≤1칸)을 덮는다.
    - ⛔ 동기 sleep 재시도 루프를 만들지 마라(이벤트 루프를 막는다) — 재시도 주체는 다음 `acquire()` 다.
43. **(R4 · 규칙 16 보강) 판독 불능 연속에 30초 상한.** owner 는 모듈 상태 `unreadableSince`(number|null)를 둔다. 매 판정에서 임대가 `judgeLease` 의 **판독 실패 분기**(`limiter.mjs:142-145` — 파싱 실패·필드 결손)로 가면 `unreadableSince ??= now`, 그 밖의 분기면 `unreadableSince = null`. 판독 실패 분기의 결과는 `기존 mtime 규칙 ∧ now − unreadableSince ≤ LEASE_TTL_MS` 다.
    - 근거: `readLeaseFile` 은 읽기 실패(EACCES 등)를 `text: ''` + stat 실패 시 `mtimeMs = Date.now()`(`:161,169`)로 접는다 — 판독·stat 이 **지속** 실패하면 mtime 이 매번 "지금" 이라 양보가 **영구**가 된다(§7 의 *"판독 실패는 양보 쪽 · 30초 상한"* 위반). 이 상한이 §7 문언을 회복한다.
    - 순수성: `judgeLease` 에 입력 `unreadableSince` 를 더하거나(값 단언 용이) 판정 분기를 돌려주는 방식 중 개발자 선택 — 단 **상태 갱신은 `ownerShared` 한 곳**이고 G-BG2·G-BG2b 의 기존 값 단언은 그대로 초록이어야 한다(첫 실패 시점에는 결과가 오늘과 같다).
    - ⛔ 이 상태를 guest 쪽에 두지 마라(guest 판정은 규칙 15·42 가 소유한다).

**BG-2 단독 커밋 시점의 안전성**: 아침 자동화 순서는 그대로(09:03 2단계 → 09:05 START). 09:03 에 데몬이 없으면 2단계는 비공유(전체 속도)로 오늘과 같다. 바뀌는 것은 *데몬이 떠 있을 때 브리핑이 거부되지 않는다* 하나 — 수동 조기 START·장중 복구 경로만 영향을 받는다.

## 5. 규칙 — BG-3: 아침 순서 재배치 (아침 공백 제거)

37. `AUTO_START_TIMES = ['08:55']`(Q3). 새 순서: **1단계 08:30 < 자동 START 08:55 < 개장 09:00 ≤ 2단계 09:03(guest) < 지연 상한 09:20**.
    - 08:55~09:00 은 `PRE_AUCTION` 이라 보유 패스가 돌지 않고(`maybeHoldingPass` 는 REGULAR·POST_AUCTION 만) 신규 진입도 닫혀 있다(`calendar.mjs:127-131`) — 부팅(잔고 대조·기준 자산)만 개장 전에 끝난다.
    - 1단계가 08:55 에 아직 돌면(BH 재시도일) 기존 지연 경로(`premarketRunning()` · 20초 간격 · 09:20 상한)가 그대로 처리한다 — 그런 날은 KIS 자체가 흔들리는 날이라 데몬이 떠도 감시가 서지 않는다.
    - 기준 자산: 08:55 기동은 계획이 없으므로 기존 "계획 없음" 분기(`daemon.mjs:1658-1682` · 주문가능현금 1콜)를 탄다. 08:55 에는 오늘 주문이 없어 `BM` 포기 조건에 걸리지 않는다.
38. **AW 결합 대체**(`gui/main/marketOpenProbe.ts`): `wakeDecision` ⓐ(`minutesOfDay >= autoStartMin → TOO_LATE`)를 지운다 — 08:55 슬롯은 확인 창(09:00~09:03)보다 항상 앞이라 남기면 **늘 TOO_LATE** 가 된다. 대신 `OPEN ∧ WAKE` 이면 브리핑(전체 실행)과 함께 **오늘 자동 START 를 1회 무장**한다 — 기존 지연 키(`autoStartDeferredKey`)에 오늘 키를 넣어 `tickAutoStart` 의 지연 경로(게이트 `checkStartBlocked` · `premarketRunning()` 지연 · 09:20 상한 · BC 60초 확인)를 그대로 탄다(Q4). ⛔ AW 가 `startDaemon` 을 직접 부르지 마라(같은 문 규약 `G-AW1 ⓗ` 승계). ⓑ(브리핑 상한 + 타임아웃 ≤ 지연 상한)는 유지.
39. CLAUDE.md 헤더·`AG` 조항·인간 관문 절의 `09:05`·*"09:03 이전 수동 START 금지"*·*"08:50 으로 되돌리지 마라"* 를 새 순서로 고친다(같은 커밋 · §6 표).

> **BG-3 착수 시 기획자 확인 (BG-2 리뷰 권고 1 · 미수정 메모)**: 08:30 1단계 시점에 데몬이 없어야 BH 불변식(1단계는 09:03 폴링 전에 끝난다)이 유지된다 — 08:55 START 는 이를 만족한다. 데몬 가동 중 자동 1단계는 kill 하한이 30분(`premarketTimeoutMs`)이라 kill 시각이 09:03 을 넘는 창이 있다.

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
| 7 | 일일 손실 한도 *"대입은 여기 한 곳뿐 — 장중에 바꾸지 않는다"*(`daemon.mjs:2118` · 옛 표기 `:2076`) | 기동 시 국면 stale 이었던 날만 · 오늘 국면 첫 관측 시 1회 · 강화만 — 규칙 31 | BG-2 | 코드 주석 |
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
| BG-2 | `premarket.mjs` 가드 2곳 대체·라벨·계획 경로 헬퍼·알림 문구(27·33) · `daemonPid.mjs` `allowDaemon` + 호출부 2곳(`screen-candidates`·`build-plan`) + `limiter.mjs::limiterRole` export(28) · `daemon.mjs` 손실 한도 함수 추출·1회 강화(31) · `gui/main/premarket.ts` 게이트·`BLOCKED_CAUSE`·타임아웃·BH 파생 인자·`DEADLINE` 문구·`startBlocksStage2` 삭제(29·32·34) · `preload.ts:78` 주석 · 기존 게이트 개정(§8.2 목록 전부) · G-BG10~15 · CLAUDE.md 조항(§6 표 2~9) | trading-engineer |
| BG-2 | **BG-1 보강(§4.1 · 40~43)**: `engine/kis/{quote,order,orderResv,balance}.mjs` 의 `getToken` 순서 8곳 · `limiter.mjs` 진행 기반 갱신·`renewVerdict`·`LEASE_SAFE_MS`·`unreadableSince` · ARCHITECTURE §5.3 의 임대 갱신 서술 갱신 · G-BG18~20 | trading-engineer |
| BG-2 | 렌더러: `usePremarket.ts` `GateCode` 의 `DAEMON*` 타입·`startBlocksStage2` 필드 제거 · `DaemonControl.tsx` T4 경고 제거(34) · C-2 문구(35) · `npm --prefix gui run build:renderer`·`build:main` | dashboard-designer |
| BG-2 | 리뷰(`ratelimit:` `race:` `stoploss:` `money:` 집중 — 41~43 은 역주입 결과를 리뷰 기록에 남긴다) | code-reviewer |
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
- **G-BG10** `premarket.mjs` 가드 — 데몬∧계획 → `DAEMON_PLAN_EXISTS`(영구 · `transient` 없음) · 데몬∧무계획 → 통과 · 재시도 본문(`retryStage1` 콜백)이 같은 술어 · `main` 가드가 첫 `runSyncStep`/`runStage` 앞(소스 순서) · `STAGE1_REASON_LABELS` 에 `DAEMON_RUNNING` 0건 · 거부 문구에 *"정지"* 0건 · 계획 경로 식 `plan-${today}.json` 이 파일 안에 **1벌**(헬퍼).
- **G-BG11** `acquireBuildPlanLock` — `{allowDaemon:true}`+살아 있는 데몬 → 획득 · 인자 없음+데몬 → throw(실프로세스 2종) · 호출부 소스: `screen-candidates`·`build-plan` 은 `allowDaemon: limiterRole() === 'guest'` 정확히 · `core-monthly` 는 인자 0 · 리포 전역 `allowDaemon:` 2건 · `engine/daemonPid.mjs` 에 `limiter` import 0건.
- **G-BG12** AH 게이트 — 새 순서 값 단언 · 데몬O·보유3 → 허용 · `GateCode`(main·renderer)에 `DAEMON` 문자열 0건 · 게이트 문구·`BLOCKED_CAUSE` 에 *"정지"* 0건 · `GateInput` 에 `daemonRunning` 유지 · `DEADLINE` 문구에 숫자+`분` 0건.
- **G-BG13** 손실 한도 강화 — 순수 함수 값: stale 기동+더 엄격 → 채택 · 더 느슨 → 유지 · 같음 → 유지 · 신선 기동 → 무접촉 · 2회차 → 무접촉 · 재계산 throw → 유지(래치 선행). 배선: `computeDailyLossLimit(` 호출이 `daemon.mjs` 에 정확히 2곳(기동·tick) · `maxDailyLossPct =` 대입 2곳 · tick 재검사가 `readJSON(REGIME_FILE)` 뒤 · `maybeHoldingPass(` 첫 호출 앞(소스 순서).
- **G-BG14** 타임아웃 파생 — GUI `GUEST_SLOT_EVERY` 리터럴 = limiter 값 · 데몬 가동 입력 → 30분 · 미가동 → 10분 · `stage1RetryDeadlineMs`·`stage1RunTimeoutMs` 가 세 번째 인자 값을 쓴다(값 단언 2종) · `runPremarket` 안 `collectGateInput(` 1회.
- **G-BG15** T4 잔재 0 — `startBlocksStage2` 0건(`gui/main`·`gui/renderer/src`).
- **G-BG18 (R1 · 규칙 40)** `engine/kis/` 의 `await acquire()` 호출이 정확히 8곳 · 각 함수 본문(진짜 줄바꿈 경계)에서 `getToken(` < `acquire()` · `acquire()` 와 그 뒤 첫 `fetch(` 사이 `await` 0건. **역주입**: 한 곳을 옛 순서로 되돌리면 exit≠0.
- **G-BG19 (R2·R3 · 규칙 41·42)** ⓐ `limiter.mjs` 에 `setInterval(` 0건 ⓑ `renewVerdict` 값: 성공 → ok · 실패+경과 0/27,500ms → tolerate · 실패+27,501ms → fail · 첫 기록 실패 → fail · `LEASE_SAFE_MS === LEASE_TTL_MS − SETTLE_SLOTS × SLOT_MS`(파생 · 리터럴 0) ⓒ 실프로세스(`STOCK_ROOT` 임시): guest 첫 `acquire()` 성공 → `kis-lease.json.tmp` 를 디렉터리로 막음 → `LEASE_RENEW_MS` 뒤 `acquire()` 가 **호출한다**(tolerate) ⓓ 기존 G-BG6 ① 은 그대로 초록. **역주입**: tolerate 를 throw 로 바꾸면 ⓒ 빨강 · 안전 창 비교를 제거하면 ⓑ 빨강.
- **G-BG20 (R4 · 규칙 43)** 판독 실패 연속 값: 첫 실패(신선 mtime) → 유효 · `unreadableSince + 30,000` → 유효 · `+30,001` → 무효 · 중간에 정상 판독 1회 → 리셋 후 다시 유효. 기존 G-BG2·G-BG2b 초록. **역주입**: 상한 제거 → exit≠0.

**BG-3**
- **G-BG16** AW — `wakeDecision` 에 `autoStartMin` 0건 · OPEN∧WAKE → 무장 1 · `startDaemon` 직접 호출 0.
- **G-BG17** 아침 순서 값 — `STAGE_TIMES[0] < AUTO_START < 09:00 ≤ STAGE_TIMES[1] < 지연 상한` · 그리고 G-BG10·G-BG12 가 같은 실행에서 초록(BG-2 선행 전제).

**개정 대상 기존 게이트** — 위치는 `scripts/test-gate.mjs` 2026-10-07 재실측(착수 시 `check('G-…` 로 다시 찾는다):

| 게이트 | 위치 | 단계 | 개정 내용 |
|---|---|---|---|
| `G-AH1` | `:11463` | BG-2 | `DAEMON`·`DAEMON_HOLDINGS` 기대 → 데몬O·보유0/1 둘 다 허용(G-BG12 와 중복이면 흡수) · `:11476` 의 `daemonRunning` < `DAEMON_HOLDINGS` 순서 단언 삭제 |
| `G-AH1` 계열 값 단언 | `:11580` | BG-2 | `ahGate(i).code === 'DAEMON_HOLDINGS'` 기대 갱신 |
| `G-AH5` | `:11592` (순서 배열 `:11610`) | BG-2 | 배열 `['BUSY','TODAY_PLAN','UNKNOWN_POSITIONS','DEADLINE']` · ⓑ*"DEADLINE 이 데몬 검사 앞"* 은 대상 소멸 → 삭제 |
| `G-AH7` | `:11638` | BG-2 | ⓐ `runningDaemonPid()` 2건 → **3건**(가드 2 + 규칙 33 완료 문구 1) · 주석의 *"데몬 가드 유지"* 를 *"`DAEMON_PLAN_EXISTS` 가드 2곳"* 으로 |
| `G-AG19 ⓐ~ⓖ` | `:12955`·`:12982`·`:13010`·`:13055`·`:13073`·`:13100`·`:13110` | BG-2 | ⓐ·ⓑ(`startBlocksStage2` 값·배선 `:12956-13003`)·ⓒ의 경고 구간(`:13048-13049`)·ⓔ의 훅 타입(`:13093`)·ⓕ 목록의 `'startBlocksStage2'`(`:13104`) 삭제 · 나머지 ⓓ(시각 리터럴 0)·ⓖ 는 유지 — **삭제한 단언이 지키던 성질이 G-BG15 로 옮겨졌는지** 리뷰어 확인 |
| `G-AW1 ⓙ` | `:17582` (사례 `:17615`) | **BG-2**(옛 표기 BG-3 에서 당김) | `brief.gateCode: 'DAEMON'` + `'데몬이 가동 중입니다'` 기대 → 남는 코드(`DEADLINE` 등)와 그 `BLOCKED_CAUSE` 문구로. 안 고치면 BG-2 에서 `BLOCKED_CAUSE.DAEMON` 이 없어 빨강 |
| `G-BH6` | `:20093` (소스 정규식 `:20133`·`:20138`) | BG-2 | `stage1RetryDeadlineMs(cal, now)`·`stage1RunTimeoutMs(cal, now)`·`: PREMARKET_TIMEOUT_MS` 정규식 → 세 번째 인자 선택값 형태로 · 값 단언(08:53·09:02:40)은 **데몬 미가동 입력**에서 그대로 |
| `G-BH10` | `:20267` (`:20276`) | BG-2 | `'DAEMON_RUNNING'` → `'DAEMON_PLAN_EXISTS'`(영구) · 술어가 계획 존재를 함께 보는지 |
| `G-Z2` | `:6605` (`:6621`) | BG-2 | build-plan 의 `indexOf('acquireBuildPlanLock()')` → `indexOf('acquireBuildPlanLock(')`(인자가 생기면 -1 → 부재 가드로 빨강) · core-monthly(`:6611`)는 인자 0 이라 그대로 |
| `G-D59` | `:7644` | BG-2 | 무개정 확인만 — ⓐ 는 env 에 `KIS_LIMITER_ROLE` 이 없는 exclusive 경로라 계속 "데몬" 거부여야 한다(spawn env 에서 그 키를 명시적으로 지운다) |
| `G-AG13` | `:12593` | BG-3 | 아침 순서(§5) |
| `G-AG16 ⓒ` | `:1839` | — | 지연 **동작**은 무변경(§6 표 11) — 개정은 의미 문장(주석·CLAUDE.md)뿐 · 값 단언 무접촉 |
| `G-AW1 ⓖ·ⓗ` | `:17497`·`:17513` | BG-3 | AW 대체(규칙 38) |

⚠️ 본문을 고치면 그 조항을 검증하는 테스트를 함께 본다 — 개정 게이트가 **옛 결함을 요구하지 않는지** 리뷰어가 확인한다.

### 8.3 검증 방법
- 각 단계: `node scripts/test-gate.mjs` 전부 초록 + GUI 빌드 2종. 명령은 `docs/COMMANDS.md`.
- BG-1: `KIS_RATE_LIMIT_PER_SEC=4` 로 `node --env-file=.env engine/daemon.mjs --dry-run` 기동 상태에서 `node scripts/premarket.mjs --stage 1` 을 **가드 우회 없이 돌릴 수 없음**을 확인(BG-1 단독은 동작 변화 0 이어야 한다).
- BG-2: 드라이런 데몬 가동 중 GUI 수동 브리핑 → 거부 없음 · 데몬 로그에 임대 시작/종료/간격 요약 · 계획 생성 후 다음 tick 에 관심 루프 시작.

### 8.4 실측 확인 항목
| # | 항목 | 통과 조건 | 시점 |
|---|---|---|---|
| M1 | **보유 감시 간격 가설(규칙 25)** | 임대 구간 요약의 간격 평균이 `10 + N×1.875 + 2초` 이내 · 최대가 비공유 날 최대 + 5초 이내 | BG-2 후 2단계 공유 1회 + 장중 전체 실행 공유 1회 |
| M2 | 공유 구간 `EGW00201` | 데몬·브리핑 로그 합계 0건 | M1 과 같은 실행 |
| M3 | 장중 전체 실행(guest) 소요 | 추정 ~13분 · 30분 타임아웃 안 · 같은 실행에서 후보 `BF` 실물(브리핑 패널이 1단계 재실행 중을 *"2단계 실행 중"* 으로 표시하지 않음)도 함께 본다 | BG-2 후 1회 |
| M4 | 비정상 사망 복귀 실물 | 장중 guest 실행 중 브리핑 자식 강제 종료 → 데몬 로그 "임대 종료" 가 다음 보유 패스 이전 | BG-2 후 1회(드라이런 가능) |
| M5 | 아침 공유 실경로 | 08:55 자동 START(BG-3 · 옛 문구: 수동 08:55 START · BG-3 착수 선결 — 선결은 2026-10-07 사용자 결정으로 생략) → 09:03 자동 2단계 성공 → 계획 적재 → 진입 판정. ⚠️ **10/8 부분 통과**(2단계 차단 0 · §8.4.1) — 남은 것은 *계획 적재 → 진입 판정* 하나 | 계획(`plan-<날짜>.json`)이 생기는 거래일 1회 |
| M6 | 늦은 기상 skip 빈도 | 임대 구간당 skip ≤ 5% (초과면 `LATE_TOLERANCE_MS` 재검토) | M1 과 같은 실행 |

#### 8.4.1 첫 적용일 기록 — 2026-10-08 (desktop · 보유 0 · CORRECTION)
- ✅ **아침 순서**: 1단계 08:00:18 START → 08:04:50 종료(code 0 · 271초 · `attempts` 1 · 첫 스텝 `sync-state` 종료 코드 0) · 자동 START **08:55:00 정각**(지연 0 · `CLAIMED:NOT_RUNNING` · 스키마 v24) · 2단계 09:03:00 START(데몬 가동 중 · 거부 줄 0건) → 09:03:47 종료.
- ⚠️ **M5 부분 통과**: 2단계가 데몬 가동 중 차단 없이 `build-plan` 까지 갔다. 다만 **후보 0채택으로 `plan-2026-10-08.json` 이 없어** *"계획 적재 → 진입 판정"* 은 미관측이다(사유: 전략 조건 불충족 15 · 코어 `예산 이상 (0)` 9 · 재무 1 — 코어 9건은 `SETTINGS_UNSET` 으로 `coreBudgetKRW` 0인 상태에서 편성 루프가 돈 것 · 별건).
- ✅ **M2**: `EGW00201` 0건(데몬·브리핑 로그 모두).
- ➖ **M1·M6 측정 불가**: 보유 0 · 계획 0이라 09:03~09:04 사이 데몬의 KIS 호출이 없었다. owner 는 **`acquire()` 시점에만** 임대 파일을 읽으므로(`limiter.mjs::ownerShared`) 데몬 로그의 *"KIS 임대 시작/종료"* 도 0건이다(결함 아님 · 보유가 있는 날 재측정).
- ➖ **M3·M4**: 미실행 — **2026-10-15 사용자 판정: 일부러 날을 잡지 않고 발생 시 확인**(백로그 🔬 ⑤ · 게이트 `G-BG*`·`G-BF1` 이 로직을 덮는다).
- ✅ **텔레그램(사용자 폰 확인)**: 08:04 1단계 완료(CORRECTION · 15종목) · 08:56 자동 START 성공 *"기동 확인: 60초 생존"* · 09:03 2단계 실패(계획 초안 · 사유 집계 · *"보유 종목 손절 감시는 영향받지 않습니다"*). ⚠️ START 알림에 *"오늘 계획: 없음"* 줄이 남아 있다 — desktop 리포 HEAD 가 `eb27795` 라 `66c057a` 미배포(배포 뒤 재확인).

#### 8.4.2 M5 통과 — 2026-10-26 (mini_pc · DOWNTREND · 하락장 매핑)

- ✅ **M5 아침 공유 실경로 완주**: 08:55:12 자동 START(텔레그램 *"60초 생존"*) → 09:03 자동 2단계 성공(후보 2 · 데몬 가동 중 guest) → `plan-2026-10-26.json` 적재 → **09:04:03 데몬 진입 판정·주문**(`000100` BREAKOUT 84,300 × 11). 10/8 의 남은 조건 *"계획 적재 → 진입 판정"* 이 충족됐다.
- ➖ M1·M2·M6: 09:03 임대 구간에 보유 0(`028050` 은 09:01 청산 확정) — 이날도 보유 감시 간격은 측정 불가. `EGW00201` 은 10:36 까지 2건(`021240` 관심 시세 · 임대 구간 밖).

### 8.5 BG-2 착수 전 기획자 판정 — ✅ 2026-10-07 판정 완료 (BG-1 리뷰 권고 R1~R5)

| # | 권고 | 판정 | 근거 (파일:줄) | 반영 |
|---|---|---|---|---|
| R1 | `acquire()` 뒤 `getToken` 지연이 전송 간격을 깎는다 | **(a) BG-2 포함** — 토큰 순서만. 콜드 TLS 는 코드 대상 아님(M2 판정) | `engine/kis/` 8곳 전부 `acquire()` → `getToken()` 순(`quote.mjs:83-84,152-153` · `order.mjs:63-64,135-136` · `orderResv.mjs:59-60` · `balance.mjs:87-88,195-196,259-260`). 만료 시 `getToken` 은 칸 안에서 최대 8초 POST(`auth.mjs:80,110-118`) → 요청이 상대 칸으로 밀린다. 캐시 판독은 동기라 앞으로 옮겨도 정상일 비용 0 · 만료 여유 60초(`auth.mjs:48`) > 대기 상한 ~6.25초. `scripts/` 는 토큰을 이미 앞에서 받는다(`market-indicators.mjs:74-75` 등) | 규칙 40 · G-BG18 |
| R2 | 갱신 `renameSync` EPERM 1회 = 브리핑 전체 실패 | **(a) BG-2 포함** — 단, *"짧은 재시도"* 가 아니라 **"임대가 owner 눈에 살아 있는 동안 견딘다"**(안전 창). 동기 sleep 재시도는 이벤트 루프를 막아 기각 | `writeJSON` 은 tmp→`renameSync` 단발(`engine/state.mjs:46-51` · 재시도 0) · 갱신 실패가 `leaseError` 를 sticky 로 세워 이후 전부 throw(`limiter.mjs:201,209-211,227`). 갱신 1회 실패 시점에 직전 임대는 owner 에게 아직 유효(TTL 30초 · `:74,148`)라 진행해도 칸 보장이 깨지지 않는다 | 규칙 42 · G-BG19 |
| R3 | 진행 정체에도 `setInterval` 이 임대를 살린다 | **(a) BG-2 포함** — 갱신을 `acquire()` 안으로만. 타이머 삭제 = 코드가 **준다** | 타이머 `limiter.mjs:239-245`. 이것이 없으면 hang 상한이 GUI 타임아웃(규칙 32 의 30분)이고, 그동안 데몬이 2/3 로 돈다. 비KIS 구간 뒤의 재진입은 이미 있는 stale 경로(`:204-206,214`)가 정착 칸으로 처리한다 — 새 메커니즘 0 | 규칙 41 · G-BG19 |
| R4 | 판독+stat 지속 실패 시 30초 상한 부재 | **(a) BG-2 포함** — §7 *"판독 실패는 양보 쪽 · 30초 상한"* 의 구현 누락을 메운다 | `readLeaseFile` 이 읽기 실패를 `text:''`, stat 실패를 `mtimeMs = Date.now()` 로 접어(`limiter.mjs:159-161,166-169`) `judgeLease` 의 mtime 상한(`:144`)이 매번 통과 = 영구 양보 | 규칙 43 · G-BG20 |
| R5 | 두 프로세스 `KIS_RATE_LIMIT_PER_SEC` 불일치 | **(b) 비범위 → `live` 전환 스펙**(§11 의 칸 규칙 재검증과 묶는다) | paper 정례 경로는 데몬·브리핑 모두 같은 `.env` 를 `--env-file` 로 읽고(`gui/main/daemonControl.ts:622` · `gui/main/premarket.ts:526`), GUI 는 데몬·브리핑 가동 중 `.env` 편집을 막는다(`gui/main/settings.ts:35-37`) — 불일치 경로는 손편집·셸 override 뿐이고 그 결과는 M2(`EGW00201`)가 드러낸다. 실제로 값이 갈리는 정상 경로는 **live 데몬(CLI) + paper 브리핑(GUI 고정 · `premarket.ts:539-540`)** 하나이고 그날은 서버·앱키가 달라 공유가 불필요하다(§11). 로그만 남기는 `slotMs` 는 그 live 날 매번 거짓 경보가 된다 | §11 |

판정 원칙: 4건 모두 **칸 보장(§3.2 규칙 8)이나 복귀(§3.4)의 문언을 코드가 실제로 지키게 하는 것**이라 YAGNI 대상이 아니다(안전장치 · CLAUDE.md *"안전장치는 간결성의 대상이 아니다"*). R3 은 오히려 코드를 줄인다. LLM·KIS 호출 증감 0.

## 9. 사용자 판정 — ✅ 2026-10-07 전부 권고안 채택("권고대로")

| # | 질문 | 선택지 | 권고 |
|---|---|---|---|
| **Q1** | 2단계를 데몬 **안**(B)에서 돌릴 것인가, 임대 받은 **별도 프로세스**(B′)로 돌릴 것인가 | B: 함수 추출(BG-0) 선행 · `process.exit` 12곳 리팩터 · 실패 시 데몬 사망 위험 / **B′**: 추출 0 · 규칙 사본 0 · 공백 동일(≈0) · 2단계 ~75초 | **B′** — 데몬이 이미 매 tick 계획을 다시 읽어(P1) B 가 더 얻는 것이 없다 |
| **Q2** | 브리핑 몫(guest 칸 비율) | 1/2(0.4건/초 · 장중 전체 ~9분 · 보유5 주기 ~22초) / **1/3**(0.27 · ~13분 · ~19초) / 1/4(0.2 · ~17분 · ~18초) | **1/3** — 손절 우선(사용자 요구 3)과 장중 편성 마감(14:00) 사이의 균형 |
| **Q3** | 아침 자동 START 시각 | **08:55** / 09:00 | **08:55** — 부팅(잔고 대조·기준 자산)이 개장 전에 끝난다 · PRE_AUCTION 이라 잃는 것 0 |
| **Q4** | 달력 오판일(AW OPEN) 자동 START | **(a) 1회 무장**(지연 경로 재사용) / (b) 알림만 · 수동 START | **(a)** — 오늘 동작(09:05 슬롯이 띄움)을 보존한다 |
| **Q5** | 기동 시 국면 stale 이었던 날, 장중 1단계 뒤 일일 손실 한도를 **강화 방향 1회** 갱신 | **수용** / 거부(그날은 env 한도로 끝까지) | **수용** — 오늘은 STOP→START 재기동이 하던 일이다. 거부하면 장중 복구일의 한도가 오늘보다 느슨해진다 |
| **Q6** | 잔여 공백 수용: 장중 브리핑 **도중 데몬이 죽으면** `startDaemon` 이 브리핑 종료까지 409(최대 ~18분) | **수용 · 별도 후보로 등록** / BG 에 포함 | **수용** — 409 는 1단계 국면 판정과 손실 한도 고정의 짝이라 풀려면 축이 하나 더 열린다 · → **`BW` 로 해소**(2026-10-13 · [아카이브](archive/WORK-2026-10-13-bw-briefing-restart-block.md)) |

## 10. 토큰 · 비용 영향 (제0원칙)

- LLM 호출: **+0회/일**(전부 결정론적 룰).
- KIS 호출: BG-1 **+0** · BG-2 **+0**(장중 복구일은 STOP→START 재기동의 부팅 조회 ~3건이 오히려 준다) · BG-3 **+1건/일**(08:55 기동이 계획보다 앞서 기준 자산을 주문가능현금 1콜로 확정 · `daemon.mjs:1681`). 총 호출 속도는 **늘지 않는다** — 같은 0.8건/초를 시간 칸으로 나눌 뿐이다. 유료 인프라·의존성 0.
- 새 상태 파일 1개(`state/kis-lease.json` · gitignore 대상 `state/` 안).

## 11. `live` 영향

- 칸 길이·허용 지연이 `CALL_GAP_MS` 파생이라 `KIS_RATE_LIMIT_PER_SEC` 를 올리면 자동으로 줄어든다. 단 실전 ~20건/초면 칸 50ms · 허용 지연 5ms 로 **Windows 타이머 해상도(~15.6ms) 아래**다 — 늦은 기상 skip 이 폭증할 수 있다. **`live` 전환 스펙에서 칸 규칙을 재검증한다**(실운영 전 선결 과제에 1줄 추가 — ✅ 2026-10-07 사용자 승인 · 백로그 반영 완료). 그 재검증에 **§8.5 R5(두 프로세스의 `SLOT_MS` 불일치 — 임대 파일에 `slotMs` 를 싣고 owner 가 대조할지, live 날 guest 를 비공유로 둘지)** 를 함께 묶는다.
- GUI 브리핑은 `TRADING_MODE=paper`·모의 주소로 고정 spawn 되고 live 데몬은 CLI 전용이다 — live 날에는 두 프로세스가 **다른 서버·앱키**를 쓸 수 있어 공유가 불필요한데도 guest 가 양보한다(손해는 브리핑 소요뿐 · 안전 방향).
- 다른 PC(같은 앱키)와의 교차 충돌은 **오늘과 같다**(임대는 로컬 파일) — BG 는 악화시키지 않는다.

## 12. 하지 않는 것 (YAGNI)

- limiter 우선순위 큐(규칙 23 — 동시 대기자 0).
- 작업 보존형(work-conserving) 공유 · 교차 프로세스 토큰 파일 락(크래시가 남긴 락이 데몬을 막는 fail-closed 경로가 생긴다).
- 데몬 내부 계획 적재 이벤트·IPC(이미 매 tick 판독).
- 임대 상태 GUI·웹 표시 · 몫 설정 UI · env 노출.
