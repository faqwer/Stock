# 스펙: 후보 `AP` — 자동 START 배지가 **지연 중을 "놓쳤다" 로 읽는다**

- **상태:** ✅ **구현·리뷰 완료 · 커밋 `1fccf38`** (2026-09-23 · 리뷰 차단 0건 · 게이트 560건) · ⏳ 실물 확인 대기(자동 START 지연이 실제로 나는 거래일 — 백로그 🔬 `AP` 행) → 아카이브
  → ⏳ **남은 것: 자동 START 지연이 실제로 발생하는 날의 아침 실물 확인** — 지연 중 배지가 중립 안내로 뜨는가 · **그때 아카이브**.
  `AG` 관측 3거래일(9/23·9/28·9/29) 중 지연은 1일차(`AP` 커밋 전)에만 났고 2·3일차는 2단계가 09:05 전에 끝나 **미시험**이다.
  `AG` 는 2026-09-29 종결됐지만 **이 스펙은 남는다**(사용자 판정 *"ap 는 남겨둬 — 언젠가 지연이 되겠지"*). ⛔ 지연을 일부러 만들려고 수동 전체 실행·시각 조작을 하지 마라 — 자연 발생일을 기다린다.
- **출처:** 백로그 `## 후보 AP`(2026-09-23 등록) · `AG` 관측 1일차 실물(09:06:56 배지 출현 → 09:09:56 자동 START 성공)
- **크기:** XS~S (main 판정 1곳 + 결과 기록 변수 1개 + 렌더러 배지 3분기 + 게이트 1건)
- **토큰 영향:** LLM 호출 증감 **+0회/일** · KIS 호출 증감 **+0건/일** (GUI 내부 판정만 바뀐다)
- **비용 영향:** **0** (제0원칙 대상 아님)
- **순서:** `AP` 먼저, `AV`([`WORK-2026-09-23-av-premarket-failure-reasons.md`](archive/WORK-2026-09-23-av-premarket-failure-reasons.md)) 다음 · **커밋은 후보별로 분리**

---

## §0. 목적

자동 START 상태 배지가 **main 이 이미 알고 있는 상태**(지연 중 · 기동함 · 기동 못 함 · 놓침)를 그대로 보여 주게 해서,
**화면이 사실이 아닌 것을 말하거나 사용자를 헛된 수동 조작으로 안내하지 않게** 한다.

---

## §1. 사실관계 — 전부 코드로 확인 (2026-09-23)

| # | 사실 | 근거 (파일:줄) |
|---|------|---------------|
| 1 | 배지 판정 = `trading && passed && autoStartFired === null && !guiStartedToday` | `gui/main/daemonControl.ts:384` (`buildAutoStart`) |
| 2 | `passed` 는 `AUTO_START_TIMES[0]` 하나만 본다 (`>=` 비교) | `daemonControl.ts:364-368` |
| 3 | 지연 시 `autoStartFired = null` 로 되돌린다 ("지연은 실패가 아니다") | `daemonControl.ts:1017` |
| 4 | 지연을 아는 변수가 따로 있다 — `autoStartDeferredKey` | `daemonControl.ts:143-147` (선언) · `:1016` (설정) |
| 5 | `buildAutoStart` 는 `autoStartDeferredKey` 를 **읽지 않는다** | `daemonControl.ts:377-386` |
| 6 | 지연 사유 2개 — 편성 락(`'계획 편성 실행 중'`) · 브리핑 in-process(`'장전 브리핑 실행 중'`) | `:126` · `:135` · `:1006-1011` |
| 7 | 지연 상한 `AUTO_START_DEFER_DEADLINE_MIN = 9 * 60 + 20` | `:142` |
| 8 | 상한 도달 · 게이트 차단 · spawn 실패 **모두** `autoStartFired = key` 인 채로 끝난다 | `:980` 에서 먼저 찍고 `:1020-1041` · `:1044-1055` · `:1060-1069` 는 되돌리지 않는다 |
| 9 | 렌더러는 `status.autoStart.staleToday && !status.running` 만 보고 배지를 낸다 | `gui/renderer/src/components/DaemonControl.tsx:397-402` |
| 10 | `firedToday` · `triggerTimePassed` 는 **렌더러가 읽지 않는다**(타입 선언뿐) | `gui/renderer/src/hooks/useDaemon.ts:56-61` · 사용처 grep 0건 |
| 11 | 브리핑 in-process 실행 중에는 `checkStartBlocked` 가 `null` 이다 → **START 버튼이 활성**이고, 누르면 `startDaemon` 이 409 로 거부한다 | `daemonControl.ts:341-354` · `:533-539` · `useDaemon.ts:188` |
| 12 | `dueTrigger` 는 분 단위 정확 일치 · 소급 없음 | `gui/main/schedule.ts:27-39` |
| 13 | `G-AN1`(후보 `AN`)이 `AUTO_START_DEFER_DEADLINE_MIN` 을 **`/=\s*(\d+)\s*\*\s*60\s*\+\s*(\d+)/` 로 판독**할 예정이다 | [`WORK-2026-09-22-an-ao-watchdog-and-banner.md`](archive/WORK-2026-09-22-an-ao-watchdog-and-banner.md) §A-7 ⓐ |

### 1.1 백로그와 달라진 사실 (정정)

1. **줄 번호.** 백로그의 `:393`(staleToday) → 실제 **`:384`** · `:1027`(null 되돌리기) → 실제 **`:1017`** · `:143` → 선언은 **`:147`**(주석은 `:143`부터).
2. **백로그가 적은 대가(*"따르면 2단계가 `DAEMON` 게이트로 차단되어 신규 진입 0"*)는 지연 구간에서는 코드상 성립하지 않는다.**
   지연 중이라는 것은 2단계(또는 편성)가 **이미 돌고 있다**는 뜻이다. 그 사이 수동 START 는 ① 편성 락이면 버튼이
   비활성(`startBlocked`) ② 브리핑 in-process 면 `startDaemon` 이 **409 로 거부**(`:533`)한다. 브리핑이 끝난 뒤 ≤20초
   사이에 누르면 자동 START 가 `busy` 로 조용히 빠진다(`:985-989`). **자금 축 도달은 확인되지 않는다.**
   → 이 후보가 고치는 결함은 그래도 유효하다: **화면이 거짓 사실("놓쳤다 · 소급 없음")을 말하고 헛된 조작을
   지시한다.** CLAUDE.md 의 *"거짓 경고가 진짜 경고를 죽인다"* 가 이 축의 대가다 — 이 배지를 한 번 무시하게 된
   사용자는 **진짜 놓친 날**의 같은 배지도 무시한다.
3. 🆕 **백로그가 못 본 결함 2건 (같은 함수 · 같은 원인).**
   - **ⓐ 날짜를 넘긴 `autoStartFired` — 거짓 음성.** 판정이 `autoStartFired === null` 이라 **어제 키가 남아 있으면**
     오늘 놓쳐도 배지가 안 뜬다. GUI 상주는 설계된 운영 모드이고(`DaemonControl.tsx:211-213` 주석), PC 절전으로
     09:05 폴링을 건너뛴 날이 정확히 이 경우다. (`firedToday` 는 이미 날짜 접두로 재는데 `staleToday` 만 안 잰다.)
   - **ⓑ 자동 START 가 기동하지 **못한** 날은 GUI 가 침묵한다.** 사실 8 때문에 상한 도달·게이트 차단·spawn 실패
     모두 `staleToday = false` 다. 텔레그램 1건만 남고 **화면에는 아무 표시가 없다** — U-2 배지가 존재하는 이유
     (*"자동으로 켜졌겠지"* 오해 방지)가 가장 필요한 날에 꺼진다.
4. 🆕 **09:05:00 ~ 첫 폴링(≤20초) 사이에도 거짓 배지가 뜬다** — 사실 2 의 `>=` 때문에 슬롯 분이 시작되자마자
   `passed` 가 참인데 아직 발화 전이다.
5. ⚠️ **미해명 1건 (수정 방향과 무관).** 사용자 스크린샷은 09:06:10 에 배지 **없음** → 09:06:56 에 출현이다.
   코드상 09:05 발화가 지연이었다면 09:06:10 에도 떠 있어야 한다. 그날 09:05 전후의 브리핑 실행 경위(자동 2단계 종료
   시각 · 수동 전체 실행 시작 시각)가 **로그로 남지 않아**(`AQ` 이전) 재구성하지 못한다. ⛔ 이것을 추측으로 메우지
   않는다 — 아래 규칙은 어느 경위든 같은 결론을 낸다.

---

## §2. 상태 목록 — 🔒 **확정 (main 이 판정하고 렌더러는 그리기만 한다)**

`buildAutoStart` 가 **단일 열거값 `phase`** 를 낸다. 상태는 **상호 배타**이고 아래 **순서대로** 판정한다(순서가 규칙의 일부다).

| 순서 | `phase` | 술어 (KST · `cal` 기준) | 뜻 | 배지 |
|------|---------|------------------------|-----|------|
| 1 | `NONE` | `!cal.isTradingDay(now)` | 휴장일 | 없음 |
| 2 | `DEFERRED` | `autoStartDeferredKey` 가 **오늘 날짜로 시작** | 설계대로 지연 중 — 끝나면 자동 기동 | **중립 안내** (§3-R2) |
| 3 | `STARTED` | `guiStartedToday` (= `lastGuiStartedDate === 오늘`) | 오늘 이 GUI 가 데몬을 띄웠다(자동·수동 무관) | 없음 |
| 4 | `NOT_STARTED` | `autoStartOutcome` 가 **오늘 키** | 오늘 슬롯이 발화했으나 기동하지 못했다(상한 도달·게이트 차단·spawn 실패) | **경고** (§3-R2) |
| 5 | `STARTED` | 오늘 발화 기록 있음(`autoStartFired` 가 오늘 날짜로 시작) — `busy` 포함 | 이미 떠 있던 데몬이 있었다 | 없음 |
| 6 | `MISSED` | 현재 분 **>** 트리거 분(`AUTO_START_TIMES[0]`) | 슬롯 분이 끝났는데 발화도 지연도 기동도 없다 = **진짜 놓침** | **경고** (기존 문구 유지) |
| 7 | `NONE` | 그 밖(트리거 분 이전 · 트리거 분 안에서 폴링 대기) | 아직 차례가 아니다 | 없음 |

- **순서 3 이 4 보다 앞인 이유:** 기존 계약 승계다(`daemonControl.ts:71-76` — *"`child` 가 이후 종료돼도 지운다면 배지가
  되살아나 잘못된 안내가 뜬다"*). 자동이 실패한 뒤 사용자가 수동으로 띄웠다면 그날의 경고 목적은 달성됐다.
- **순서 2 가 3 보다 앞인 이유:** 지연 중에는 `startDaemon` 이 아직 불리지 않았으므로 3 이 참일 수 없다(방어적 순서일 뿐 충돌 없음).
- **순서 6 의 비교는 엄격한 `>`** 다 — 트리거 분 안(09:05:00~09:05:59)은 `dueTrigger` 가 아직 발화할 수 있는 구간이다(§1.1-4).
- 렌더러는 기존대로 **`!status.running` 일 때만** 배지를 그린다.

---

## §3. 규칙 (결정론적)

### R1 — main (`gui/main/daemonControl.ts`)

1. 모듈 변수 1개 추가: `autoStartOutcome: { key: string; label: string } | null = null`.
   - **쓰는 곳 3곳:** 상한 도달 분기(`label = deferReason`) · 게이트 차단 분기(`label = blocked.reason`) ·
     spawn 실패 분기(`label = '기동 실패'` **고정 문자열**).
   - ⛔ **`result.error`·`blocked.detail` 을 `label` 에 넣지 마라** — 상세 문구·pid·경로가 섞일 수 있고, 배지는
     짧은 사유 라벨만 필요하다(상세는 이미 텔레그램과 `startBlocked` 배너가 소유한다).
   - **지우는 곳:** `started` 분기 · `busy` 분기 · `_resetAutoStartFiredForTest()`.
2. `buildAutoStart` 를 §2 표 그대로 다시 쓴다. 반환 모양:
   ```ts
   { triggerTime: string        // AUTO_START_TIMES[0] (기존)
     deferDeadline: string      // hhmmOfMinutes(AUTO_START_DEFER_DEADLINE_MIN)
     phase: 'NONE' | 'DEFERRED' | 'STARTED' | 'NOT_STARTED' | 'MISSED'
     notStartedReason: string | null }  // phase === 'NOT_STARTED' 일 때만 값
   ```
   - `staleToday` · `firedToday` · `triggerTimePassed` 는 **삭제한다**(유일 소비자가 렌더러이고 사실 10 — 같은 뜻의 필드가 두 벌이면 다음에 한쪽만 고쳐진다).
   - "오늘" 판정은 전부 **키의 날짜 접두**(`cal.kstParts(now).isoDate`)로 한다 — ⛔ `=== null` 비교 금지(§1.1-3ⓐ).
3. 테스트용으로 `buildAutoStart` 를 **export** 한다(순수 판정 · 부작용 없음). ⛔ 새 test-only setter 를 만들지 마라 —
   상태는 `tickAutoStart` 실경로 + 기존 `_resetAutoStartFiredForTest` 로 만든다.

### R2 — 렌더러 (`DaemonControl.tsx` · `useDaemon.ts`)

1. `useDaemon.ts` 의 `autoStart` 타입을 R1-2 모양으로 바꾼다.
2. 배지 3분기 (`!status.running` 일 때만):
   - `DEFERRED` — **중립 톤**(경고 색 금지): *"데몬 자동 START 대기 중 — 장전 브리핑·계획 편성이 끝나면 자동으로 기동합니다
     (상한 `{deferDeadline}`). 수동 기동이 필요하지 않습니다."*
     (⚠️ 원문 *"수동으로 기동할 필요가 없습니다"* 는 게이트 ⓗ-5 의 금지 부분 문자열을 품어 **자기 모순**이었다 — 구현 시 이 표현으로 정정 · 2026-09-23 리뷰 확인)
   - `NOT_STARTED` — 경고 톤: *"오늘 데몬 자동 START(`{triggerTime}`)가 기동하지 못했습니다 — `{notStartedReason}`. 지금 손절
     감시가 돌지 않습니다. 수동 START 가 필요합니다."* (텔레그램 상한 알림 `:1036-1039` 과 같은 사실 · 같은 지시)
   - `MISSED` — **기존 문구 그대로**(`:399-400`).
3. `phase` 가 없거나 모르는 값이면 **아무 배지도 그리지 않는다**(구 main 과의 desync · 거짓 배지가 이 후보가 고치는 결함이다).
4. ⛔ 시각 리터럴 금지 — `triggerTime`·`deferDeadline` 은 status 값을 렌더링만 한다(주석 포함 · CLAUDE.md `AG` 조항).
5. ⛔ 렌더러에서 `new Date()`·달력으로 `phase` 를 되짚지 마라(CLAUDE.md `AH` — 판정 소유자는 main).

---

## §4. 불변식

1. **화면이 사용자를 해로운·헛된 행동으로 안내하지 않는다.** "수동으로 기동" 지시는 **`MISSED`·`NOT_STARTED` 에서만** 나온다 —
   둘 다 자동 경로가 **그날 더 이상 기동하지 않는** 상태다. `DEFERRED` 문구에는 수동 기동 지시가 **0건**이다.
2. **지연은 실패가 아니다** — `autoStartFired = null` 되돌리기(`:1017`)를 지우지 않는다(CLAUDE.md `AG` T3 조항 · 지우면 그날 데몬이 안 뜬다).
3. **소급 실행을 만들지 않는다** — 고치는 것은 판정 시점과 표시뿐이다(U-2). `tickAutoStart` 의 분기·반환값·알림 문구는 **무변경**.
4. `premarketRunning()` 을 지연 사유에서 빼지 않는다(CLAUDE.md `AG` 조항).
5. `AUTO_START_DEFER_DEADLINE_MIN` 의 **선언 형태(`9 * 60 + 20`)를 바꾸지 않는다** — `G-AN1` ⓐ 가 그 모양으로 판독한다(사실 13).
6. 새 아침 시각 리터럴 0건(`STAGE_TIMES`·`AUTO_START_TIMES`·`AUTO_START_DEFER_DEADLINE_MIN` 이 원천).
7. `phase` 판정의 소유자는 main 하나다.

---

## §5. 변경 대상

| 파일 | 변경 | 담당 |
|------|------|------|
| `gui/main/daemonControl.ts` | `autoStartOutcome` 변수 · 3분기 기록/2분기 해제 · `buildAutoStart` 재작성 + export | `trading-engineer` |
| `gui/renderer/src/hooks/useDaemon.ts` | `autoStart` 타입 교체 | `dashboard-designer` |
| `gui/renderer/src/components/DaemonControl.tsx` | 배지 3분기 (`:392-402` 자리) | `dashboard-designer` |
| `scripts/test-gate.mjs` | `G-AP1` | `trading-engineer` |

**상태 파일·DB·웹 변경 0건** (`autoStart` 는 GUI IPC 전용 · 웹에 대응 화면 없음 — GUI 상위집합 규칙과 충돌 없음).
**마이그레이션 불필요** — 모듈 메모리 변수만 추가된다(앱 재시작 시 초기화 = 기존 `autoStartFired` 와 같은 수명).

---

## §6. 게이트 — `G-AP1 ★ 자동 START 배지 상태는 main 이 판정하고 지연을 놓침으로 읽지 않는다`

> 전제: `npm --prefix gui run build:main` 선행 · `gui/dist/main/daemonControl.js` 를 `createRequire` 로 돌린다(`G-M35`·`G-M36` 과 같은 규약 ·
> `atFixedTime`·`withNoSpawn`·`writeBuildPlanLock` 재사용). 산출물이 없으면 **skip 이 아니라 실패**다.

| 항목 | 재는 것 (값 단언) | 역주입 (빨강 확인 · **exit code 로만 판정**) |
|------|------------------|-----------------------------------------------|
| **ⓐ 9/23 재현** | 편성 락 + `tickAutoStart`@2026-08-07 09:05:00 → `'deferred'` → `buildAutoStart`@09:06:56 → `phase === 'DEFERRED'` · `deferDeadline === '09:20'`(값은 상수에서 파생되는지 ⓖ 가 잰다) | `buildAutoStart` 에서 지연 분기를 지우면 `MISSED` → 빨강 |
| **ⓑ 진짜 놓침 경계** | 리셋 후 발화 없이: 09:04:59 → `NONE` · **09:05:30 → `NONE`** · 09:06:00 → `MISSED` | `>` 를 `>=` 로 되돌리면 09:05:30 이 `MISSED` → 빨강 |
| **ⓒ 날짜를 넘긴 키** | 2026-08-06 09:05 에 데몬 가동 상태(`busy`)로 발화시켜 어제 키를 남긴 뒤, 2026-08-07 09:06:00 → `MISSED` | 판정을 `autoStartFired === null` 로 되돌리면 `NONE` → 빨강 |
| **ⓓ 기동 못 함 — 상한** | `G-M36` 경로(09:05 지연 → 09:20 상한) 후 09:20:20 → `NOT_STARTED` · `notStartedReason === '계획 편성 실행 중'` | 상한 분기의 기록을 지우면 `STARTED`/`NONE` → 빨강 |
| **ⓔ 기동 못 함 — 게이트** | `rollover.pid` 로 09:05 차단 → `NOT_STARTED` · 사유 `'재배치 실행 중'` | 게이트 분기 기록을 지우면 빨강 |
| **ⓕ 휴장일·busy** | 토요일 → `NONE` · 09:05 `busy` 후 → `STARTED` | — |
| **ⓖ 소스: 원천 파생** | `daemonControl.ts` 의 `buildAutoStart` 본문에 `hhmmOfMinutes(AUTO_START_DEFER_DEADLINE_MIN)` 1건 · `AUTO_START_TIMES[0]` 1건 이상 · `/'0?9:\d\d'/` **0건** · `AUTO_START_DEFER_DEADLINE_MIN\s*=\s*9\s*\*\s*60\s*\+\s*20` 1건(불변식 5) | 리터럴 `'09:20'` 을 넣으면 빨강 |
| **ⓗ 소스: 렌더러** | `DaemonControl.tsx`·`useDaemon.ts` 에서 `staleToday` 가 **`autoStart` 문맥으로 0건**(`autoStart\.staleToday` · 타입 블록) · `'MISSED'`·`'DEFERRED'`·`'NOT_STARTED'` 각 1건 이상 · `{status.autoStart.deferDeadline}` 1건 · 시각 리터럴 `/\b0?9:\d\d\b/` 0건(기존 `08:50` 금지 grep 과 같은 축) · **"수동으로 기동" 문구가 `'DEFERRED'` 분기 안에 0건** | `DEFERRED` 문구에 "수동으로 기동하세요" 를 넣으면 빨강 |

- **소스 grep 과 값 단언을 함께 둔다**(ⓐ~ⓕ 값 · ⓖⓗ 소스).
- ⚠️ **CRLF:** `.tsx` 는 `.gitattributes` 에 없어 체크아웃 시 **CRLF** 다(`*.ts`·`*.mjs` 는 LF). ⓗ 에서 분기 경계를 자를 때
  `'\n}'` 같은 LF 전제 구분자를 쓰지 마라 — `/\r?\n/` 을 쓰거나 **`'DEFERRED'` 와 다음 `phase ===` 사이의 인덱스 구간**으로 자른다.
  구분자가 `-1` 을 내면 **실패로 판정**한다(전 파일이 검사 대상이 되어 초록인 채로 죽는 `Z-1` 유형).
- ⛔ 역주입 판정은 **`exit code`** 로만 한다(테스트 이름·출력 문자열 grep 금지).
- 기존 `G-M35`·`G-M36`·`12623` 행(`{status.autoStart.triggerTime}` 렌더링) 은 **그대로 초록**이어야 한다.

---

## §7. 🚨 착수·커밋 시점 제약

> 🔄 **2026-09-23 사용자 판정 — 백로그의 *"착수는 `AG` 관측이 끝난 뒤"* 는 해제됐다. 휴장(9/24~9/27) 중에 착수한다.**
> 선례: `AQ`([아카이브 §7](archive/WORK-2026-09-23-aq-batch-logging.md) 맨 앞 인용문).
> 대가: `AG` 관측 2·3일차(9/28~)의 **기준 코드가 이 커밋으로 옮겨진다**(1일차 기록은 `0a54ca6` · 2일차 이후는 `c2b203a` → 이 커밋).
> ⚠️ **9/27 까지 커밋이 끝나지 않으면 커밋하지 않는다** — 관측은 직전 기준(`c2b203a` 또는 `AP`/`AV` 중 먼저 들어간 쪽)으로 진행한다.
> ⛔ **관측일 사이(9/28 이후)에 반쯤 들어가는 것이 가장 나쁘다.**

- **순서:** `AP` 먼저 · `AV` 다음. **커밋은 후보별로 분리**한다(되돌릴 때 하나만 되돌린다). ⛔ `AN`(SQL · `AG` 종결 뒤)과 묶지 마라.
- **커밋 1개** — main + 렌더러 + `G-AP1` 이 한 커밋이다(main 의 필드 삭제와 렌더러의 소비가 갈라지면 배지가 사라지거나 렌더 크래시 → **START 경로 상실**).
- 커밋 직후 `AG` 스펙 §8-3 의 *"관측 2·3일차의 기준 코드는 …"* 문장을 새 해시로 고친다(별도 docs 커밋).
- 관측 절차(⛔ 수동 START 금지 · GUI 를 끄지 마라)는 **무변경**이다.

---

## §8. 비범위 (⛔)

- ⛔ **`tickAutoStart` 의 동작(지연·상한·차단·알림)을 바꾸지 마라** — 표시 축만 고친다.
- ⛔ **지연 중 START 버튼 비활성화(사실 11)를 여기서 하지 마라.** 누르면 409 로 안전하게 거부되고, `DEFERRED` 배지가
  "필요 없다" 를 말한다. 버튼 활성 규칙은 `checkStartBlocked` 축이고 수동 START 경로 전체에 걸린다 — 별도 판단 대상.
- ⛔ 브리핑 `premarket:status.staleToday`(계획 없음 배지 · `premarket.ts:681`)는 **사실을 말할 뿐 행동을 지시하지 않는다** — 건드리지 않는다.
- ⛔ 감시자 v8 의 09:15(`AN` · 현행 09:25 · `0026`)은 SQL 축이다 — 같은 산식이지만 커밋을 가른다.
- ⛔ 웹 화면에 자동 START 배지를 만들지 마라(웹은 START 권한이 없다).

---

## §9. 검증 방법

1. `npm --prefix gui run build:main` · `npm --prefix gui run build:renderer` · `npx tsc --noEmit`(gui) — 0 오류.
2. `node scripts/test-gate.mjs` — `G-AP1` ⓐ~ⓗ 통과 + 기존 전건 초록. **역주입 7종**(ⓐⓑⓒⓓⓔⓖⓗ 표의 역주입 열)을 실제로 돌려 **exit code** 로 빨강 확인.
3. **육안 (휴장일 · 자금 영향 0):** `dashboard-designer` 가 **임시 스텁**(커밋 금지)으로 `phase` 4값을 주입해 3테마에서 배지
   3종 + 무배지를 확인한다. 휴장일에는 `dueTrigger` 가 발화하지 않아 실경로 재현이 불가능하다 — 실경로는 게이트 ⓐ~ⓕ 가 소유한다.
4. **실물 (비차단 · 관측 2·3일차에 자연 발생 시):** 지연이 발생한 날 09:05~기동 사이 스크린샷에 `DEFERRED` 안내가 보이는지.
   ⚠️ 2단계가 09:05 전에 끝나는 정상일에는 지연이 없어 **관측되지 않는 것이 정상**이다 — 종결 조건에 넣지 않는다.

---

## §10. 배정

| 작업 | 담당 |
|------|------|
| `daemonControl.ts` — `autoStartOutcome` · `buildAutoStart` 재작성·export | `trading-engineer` |
| `useDaemon.ts` 타입 · `DaemonControl.tsx` 배지 3분기 · 3테마 육안 | `dashboard-designer` |
| `G-AP1` + 역주입 | `trading-engineer` |
| 구현 리뷰 (`guess:`·`bug:` 축 — 상태 순서·날짜 접두) | `code-reviewer` |
| 커밋 1건 · `AG` §8-3 기준 해시 docs 커밋 | `git-release-manager` (사용자 요청 시) |

---

## §11. 종결 조건

- 구현 · `G-AP1` 통과 · 역주입 빨강 확인 · 리뷰 차단 0건 · 육안 확인 · **9/27 이전 커밋**.
- 그 시점에 백로그 `## 후보 AP` 절을 지우고, 이 파일을 `docs/archive/` 로 옮기고 `docs/STATUS.md` 이력에 해시를 남긴다
  (⛔ 구현 전에 옮기지 마라 — 2026-08-31 실패 사례).

---

## §12. 열린 질문 — ✅ 전부 닫힘

1. ✅ **사용자 판정 (2026-09-23): 포함 — 그대로 확정.** §2 순서 4 · R1-1 · R2 `NOT_STARTED` 분기 · 게이트 ⓓⓔ 를 유지한다.
   (아래는 판정 전 원문 — 근거 보존용)
   **`NOT_STARTED` 배지를 이 후보에 포함했다 (범위 확대 1건).** 백로그는 *"지연을 놓침으로 읽는다"* 만 적었지만, 같은 함수의
   같은 원인(사실 8)으로 **기동 실패한 날 GUI 가 침묵**한다(§1.1-3ⓑ). 비용은 변수 1개 + 배지 1분기다.
   **빼기를 원하면** §2 순서 4 와 R1-1 을 지우면 되고 나머지는 그대로 성립한다(그 경우 상한 도달 날은 오늘처럼 무표시).
