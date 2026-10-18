# 후보 CM — 재배치 락(동기화·재배치) 중 08:55 자동 START 를 "차단" 이 아니라 "지연" 으로

> 상태: ✅ **사용자 판정 2026-10-18 — Q1~Q3 전부 ★ 권장안 수용 · 구현 중** · 등록 2026-10-18 · 백로그 `후보 CM`
> 성격: 자동 START 경로(`AG`·`BG-3`·`BW`) 변경 — 아침 순서·09:20 상한·`premarketRunning()` 지연은 **불변**

## 스펙: 재배치 락 보유 중 자동 START 지연화

### 목적
재배치 락(`state/rollover.pid` — `rollover-lines` 와 `sync-state` 포지션 쓰기가 공유) 또는 GUI 재배치 실행 중에 발화한 자동 START 가 그날 슬롯을 소비하지 않고 지연(20초 재시도 · 09:20 상한)되게 한다.

---

### 0. 전제 실측 (코드 판독 · 2026-10-18 HEAD)

| # | 확인 대상 | 결과 |
|---|-----------|------|
| ① | `gui/main/daemonControl.ts` `tickAutoStart`(1160~) | 지연 사유는 **둘뿐**: `checkStartBlocked().reason === AUTO_START_DEFER_REASON`('계획 편성 실행 중') 또는 `!blocked && premarketRunning()`. `checkStartBlocked` 가 `'재배치 실행 중'`(383행 · `liveRolloverPidFromFile`)을 내면 → `if (blocked)` 분기 → 텔레그램 "자동 START 차단" + `return 'blocked'` · `autoStartFired = key` 유지 · `autoStartDeferredKey = null` = **슬롯 소비 확정**. |
| ①' | 같은 함수의 우선순위 | `!blocked && premarketRunning()` 이라 **재배치 사유가 브리핑 지연보다 앞선다** — 브리핑 중이어도 그 틱에 락이 잡혀 있으면 차단으로 끝난다. |
| ①'' | `startDaemon` 409 중 지연 사유에 없는 것 | `rolloverBusy()`(GUI 재배치 — **`--preview` 포함**, `rollover.ts:222` `setRolloverProbe(() => running)`) · `postmarketBusy()`. 자동 경로에서 이 409 는 `'failed'` + 슬롯 소비. → CLAUDE.md 불변식 *"지연 사유 ⊇ startDaemon 409"* 가 **이미 깨져 있다**. |
| ② | `scripts/sync-state.mjs` 락 경로 | adopt·plain `--sync` **같은 코드 경로**(adopt 는 settings/strategies 채택 방향만 바꾼다). `acquireRolloverLock()` 은 **`positionsWrite`(포지션 묶음이 실제로 바뀔 때)만** 잡는다(696행). 보유 구간 = 락 쓰기 → `busyList` 재확인 → 5파일 CAS 판독 → ≤5파일 원자적 쓰기 → `releaseLock()`(734행). **원격 쓰기 전에 푼다** → 보유 시간은 **수~수십 ms**(백로그 "몇 초" 는 과대). settings 만 바뀌는 adopt 는 락을 아예 안 잡는다. |
| ②' | 시작 시 가드 | `busyList`(데몬·재배치·편성) 중 하나라도 살아 있으면 `SYNC_BUSY` exit 0 — **데몬이 뜬 뒤에는 동기화가 무해**. 노출은 데몬 기동 **전**(08:55 슬롯 ~ 09:20 지연 창)뿐. |
| ③ | 1단계 첫 스텝 `sync-state --sync` | 같은 스크립트 → 같은 락. 08:00 1단계 첫 스텝이고 **재실행 금지(`BH`)** 라 08:55 에는 이미 끝나 있다. 1단계가 길어져도 `premarketRunning()` 이 덮지만 ①' 때문에 **락 ms 창과 틱이 겹치면 차단이 이긴다**(확률 극소 · 구조적 결함). |
| ④ | 장후 `rollover-lines` | 같은 락 파일. 자동 경로는 15:50~22:00 이라 08:55 와 겹치지 않는다. 아침 겹침은 **수동**(CLI `rollover-lines` · GUI 재배치/미리보기 버튼)뿐. 진짜 재배치든 동기화든 **"끝나면 기동" 이 둘 다 정답** → 구분 불필요(아래 판단). |
| ⑤ | 재현 경로 | **경로 A**(본 건): 틱이 락 창에 걸림 → `checkStartBlocked` 재배치 → `'blocked'`(라벨은 failed 가 아니라 blocked 지만 **슬롯 소비는 사실**). **경로 B**: GUI 판정 통과 → spawn → 부팅 ~1초 사이 동기화가 락을 먼저 씀 → 데몬 `refuseIfRolloverRunning`(daemon.mjs:292) throw → exit 1 → BC 60초 창 → `'failed'`. **경로 C**: GUI 재배치(미리보기 포함) 실행 중 → `rolloverBusy()` 409 → `'failed'`(수 초 창 · A 보다 넓다). |
| ⑥ | 부수 발견 | GUI `liveRolloverPidFromFile`(586행)은 **나이 상한이 없다** — 엔진 `runningRolloverPid` 는 10분 상한(`ROLLOVER_LOCK_MAX_AGE_MS`). Windows 타임아웃 kill 은 exit 훅을 안 돌려 파일이 남고, pid 재사용 시 GUI 만 영구 차단한다(엔진은 통과). 편성 락 사본(`liveBuildPlanPidFromFile`)은 이미 상한을 갖고 `G-M33` 이 리터럴을 대조한다. |

**판정: 전제 성립**(단, 라벨은 A=`blocked`·B/C=`failed` · 락 보유는 "몇 초" 가 아니라 ms 단위). 노출 확률은 낮지만(사람이 08:55~09:20 에 버튼을 누를 때만) 맞으면 그날 데몬 미기동이고, 수정이 ≤10줄이며 경로 C(미리보기 수 초)까지 함께 닫혀 **만든다**.

### 판단 — 진짜 재배치와 동기화를 구분해야 하나 → **아니다**
- 두 경우 모두 "데몬이 지금 뜨면 포지션 파일 경합 → 락이 풀린 뒤 기동" 이 정답이다. 지연(≤20초 뒤 재시도)은 둘 다에 옳다.
- 구분하려면 락 파일에 출처 태그를 넣거나 새 락 파일이 필요 → **새 락 파일 금지·판독 소유자 `daemonPid.mjs` 하나** 원칙과 충돌. 얻는 것 0.

---

### 변경 대상
- `gui/main/daemonControl.ts` — `tickAutoStart` 지연 사유 확장 · `'재배치 실행 중'` 리터럴 상수화 · `liveRolloverPidFromFile` 나이 상한 정렬
- `scripts/test-gate.mjs` — 게이트 `G-CM1`~`G-CM4`
- `state/` 스키마 — **변경 없음**(마이그레이션 불필요)
- `engine/`·`scripts/sync-state.mjs`·`rollover.ts`·`sync.ts` — **변경 없음**

### 규칙
1. `checkStartBlocked` 의 재배치 사유 문자열을 상수 `AUTO_START_ROLLOVER_DEFER_REASON = '재배치 실행 중'` 으로 뽑고 383행이 이것을 쓴다(문구 불변 — 배너·수동 START 차단 동작 불변).
2. `tickAutoStart` 의 `deferReason` 을 다음 **순서**로 판정한다(분기는 한 벌 유지 · 상한·알림·재시도 공유):
   1. `blocked?.reason === AUTO_START_DEFER_REASON` → 그 사유
   2. `blocked?.reason === AUTO_START_ROLLOVER_DEFER_REASON` → 그 사유
   3. `!blocked && rolloverBusy()` → `AUTO_START_ROLLOVER_DEFER_REASON`
   4. (Q2 ★채택 시) `!blocked && postmarketBusy()` → `'장후 정산 실행 중'`
   5. `!blocked && premarketRunning()` → `AUTO_START_PREMARKET_DEFER_REASON`
   6. 그 외 `null`
   - 2번이 `premarketRunning()` 과 동시에 참이면 2번이 이긴다 — **어느 쪽이든 지연**이므로 결과 동일(①' 해소).
   - 그 밖의 `blocked` 사유(.env·live·모드·필수 키)는 지금처럼 **즉시 차단**.
3. 09:20 상한 도달 알림의 `pending` 라벨: 재배치 사유 → `'익일 라인 재배치 또는 상태 동기화 작업'`(사용자가 찾을 대상이 둘이라 둘 다 적는다) · 정산 사유 → `'장후 정산'`. 기존 두 라벨 불변. 상한 도달 시 `detail` 은 `blocked?.detail ?? <사유별 고정 문구>`(in-process 사유는 `blocked` 가 null 이므로 사유별 고정 문구가 필요 — "자동 기동하지 않습니다. 수동 START 가 필요합니다." 결 유지).
4. `liveRolloverPidFromFile` 에 엔진과 같은 **10분 나이 상한**을 둔다(`ROLLOVER_LOCK_MAX_AGE_MS = 10 * 60 * 1000` 사본 · `liveBuildPlanPidFromFile` 과 같은 형태 · `statSync` 실패 = null). 이유: 규칙 2 이후 stale 락(pid 재사용)이 08:55 즉시 차단 알림이 아니라 **09:20 상한 알림**으로 늦어진다 — 엔진이 이미 무시하는 락을 GUI 만 보며 25분을 버리지 않게 한다.
5. `effectiveStartBlocked`·`checkStartBlocked` 본문의 판정 축은 건드리지 않는다(`rolloverBusy`·`postmarketBusy` 를 `checkStartBlocked` 에 넣지 않는다 — `G-BW6` 축: 파일만 본다).

### 불변식
- 아침 순서 08:00 → 08:55 → 09:03 → 09:20 상한 불변 · 시각 리터럴 신규 0건(`AUTO_START_DEFER_DEADLINE_MIN` 재사용).
- `premarketRunning()` 지연 사유 유지 · `tickAutoStart` 에 면제 술어(`effectiveStartBlocked`·`premarketStartVerdict`·`premarketSharesDaemon`) 0건(`BW` · `G-BW4`).
- 지연 사유 ⊇ `startDaemon` 409(진행 중 작업 계열: 편성·브리핑·재배치·[정산]). `starting`·"이미 가동" 409 는 `daemonRunning` 선판정·동시 수동 START 라 대상 아님.
- 재배치·데몬 상호배제(write-then-check) 불변 — 이 스펙은 **GUI 판정 시점만** 바꾸고 데몬의 `refuseIfRolloverRunning`·`acquireRolloverLock` 은 무접촉.
- 지연 중 슬롯 미소비(`autoStartFired = null`) · 상한 도달은 "기동하지 않는다" 문구(기존 계약).
- 수동 START 는 지금처럼 재배치 중 거부(배너 사유 동일).

### 잔여 (수용 · Q3)
- **경로 B**: GUI 판정 통과 ~ 데몬 `acquireLock` 사이(~1초)에 동기화가 ms 락을 먼저 쓰는 경우 → 데몬 exit 1 → BC `'failed'` 알림. 두 ms 창의 교차라 극소 확률이고, 그 순간 **사람이 GUI 앞에서 버튼을 누른 직후**라 즉시 수동 START 로 복구된다(알림·v8 이 이중으로 알린다). 닫으려면 대안 2 참조.
- CLI 로 직접 친 `sync-state`·`rollover-lines` 는 파일 락 ms~수 초 창만 보인다 — 규칙 2-2 가 덮는다.

### 토큰 영향
LLM 호출 +0회/일(룰). KIS 호출 +0. 비용 0(제0원칙 무관).

### 배정
| 작업 | 담당 에이전트 |
|------|---------------|
| `daemonControl.ts` 규칙 1~5 · 게이트 G-CM1~4 | trading-engineer |
| 표시(배지 라벨은 `autoStartOutcome.label` = 사유 문자열이라 자동 반영 — 렌더러 변경 없음 예상 · 확인만) | dashboard-designer 불필요(엔지니어가 확인) |
| 구현 리뷰(자동 START 경로 · `race:`) | code-reviewer |
| 커밋·배포(GUI 빌드 · 설치본 동일일 배포) | git-release-manager |

### 검증 방법 (게이트 — 판정은 exit code 만 · 역주입 필수)
- **G-CM1 ⓐ** `state/rollover.pid` 에 `process.pid`(살아 있는 pid) + 방금 mtime → `atFixedTime('…T08:55:00+09:00')` `tickAutoStart` = `'deferred'` · 알림 0건 · `logs/` 미생성. **ⓑ** 같은 상태 09:20 → `'blocked'` · 알림 1건 · 본문에 `재배치 실행 중` 과 `익일 라인 재배치 또는 상태 동기화`. **ⓒ** 락 제거 후 다음 틱 → `withNoSpawn` 스텁 도달(지연 키로 재진입).
- **G-CM2** `setRolloverProbe(() => true)` → 08:55 `'deferred'`(경로 C). (Q2 ★채택 시) `setPostmarketProbe(() => true)` 동일.
- **G-CM3** 락 + `premarketRunning()` 동시 참 → `'deferred'`(①' 회귀).
- **G-CM4** 소스 grep + 값: `liveRolloverPidFromFile` 본문에 `statSync` 나이 판정 존재 · GUI `ROLLOVER_LOCK_MAX_AGE_MS` 리터럴 == `engine/daemonPid.mjs` 리터럴(`G-M33` 형식) · 11분 전 mtime + 살아 있는 pid → `checkStartBlocked` null.
- **기존 회귀**: `G-BW4`(면제 술어 0건 · `premarketRunning()` 존재) · `G-BW6` · `G-AP1` · `G-AX1` 전부 초록 유지.
- **역주입**(각각 게이트 exit ≠ 0 확인 후 원복): ① 규칙 2-2 제거 → G-CM1ⓐ·G-CM3 빨강 ② 규칙 2-3 제거 → G-CM2 빨강 ③ 나이 상한 제거 → G-CM4 빨강 ④ GUI 상한을 9분으로 → G-CM4 리터럴 대조 빨강.
- 빌드: `npm --prefix gui run build:main`·`build:renderer` 통과 · `npx tsc --noEmit`.

---

### 대안 (비권장)
1. **아무것도 안 함(YAGNI)** — 노출은 사람이 08:55~09:20 에 동기화/재배치를 누를 때뿐이고 즉시 알림이 간다. 반려 사유: 수정이 ≤10줄인데 경로 C(미리보기 수 초 창)는 사람이 "아침 점검" 으로 누를 만한 버튼이고, 맞으면 그날 감시 0 이 알림 확인 시점까지 지속된다.
2. **GUI 동기화 in-process 플래그를 지연 사유로 추가**(`sync.ts` 의 `running` 을 probe 로 노출) — 동기화 전 구간(≤90초)을 덮어 경로 B 까지 닫힌다. 반려 사유: `sync.ts` 헤더 R4-4 *"START(수동·자동) 경로에 이 모듈을 엮지 마라"* 와 긴장 · 얻는 것은 극소 확률 잔여뿐.
3. **데몬 부팅의 재배치 거부를 짧게 대기 후 재확인**(경로 B 해소) — `engine/` 부팅 계약(거부 = exit 1 · `G-BC1`) 변경이라 범위 대비 위험이 크다.
4. **동기화 버튼을 자동 START 창(슬롯~09:20)에 잠금** — 시각 판정을 새로 만들고 사용자 조작을 막는다. 반려.

### 사용자 판정 질문
- **Q1.** 재배치 락 지연에서 "진짜 재배치" 와 "동기화" 를 구분하지 않는다(둘 다 지연). — **★ 구분 안 함**(새 락 파일·출처 태그 불필요 · 둘 다 "끝나면 기동" 이 정답)
- **Q2.** `postmarketBusy()`(장후 정산 수동 실행) 409 도 지연 사유에 넣어 불변식 *"지연 사유 ⊇ 409"* 를 문자 그대로 회복할까? 아침 도달은 "오늘 하트비트가 있는 날" 뿐이라 거의 없다. — **★ 넣는다**(한 항 · 불변식이 게이트로 열거 가능해진다) / 빼면 G-CM2 의 정산 항만 삭제
- **Q3.** 경로 B(ms 창 교차 → 데몬 exit 1 → `'failed'` 알림)를 잔여로 수용할까? — **★ 수용**(극소 확률 · 사람이 GUI 앞 · 알림 2중) / 거부 시 대안 2 로 확장

> 면책: 모의투자 시스템의 운영 스펙이며 투자 자문이 아니다.
