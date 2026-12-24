# 스펙: GN — 첫 개장일 지연 개장(2027-01-04 10:00) 대응

> 상태: **✅ 구현·리뷰(차단 0)·커밋 `757b488` 2026-12-22 (Q1~Q4 권고안 확정 — 사용자 "권고대로 구현") · ✅ mini_pc 배포 같은 날(`5a7d50f`) · ⏳ 2027-01-04 실물 확인 → 아카이브** · 이전: 기획 확정 대기 · 등록 2026-12-22 · 백로그 🗓 `3-0` · 후보 `GN` 절
> 사용자 결정(2026-12-22): *"코드로 대응해"* — 수용(무변경) 안 ⓑ 는 **기각**. 이 스펙은 백로그 선택지 ⓒ(달력 표)에 ⓐ(2단계 시각 이동)를 **파생**으로 얹은 것이다.
> ⏰ **배포 기한: 2027-01-04 07:50 전 두 PC**(권장 2026-12-30 장후 패스 뒤 — 12-31·01-01 휴장 · 01-02·03 주말).
> 면책: 모의투자 운영 도구의 설계 문서이며 투자 자문이 아니다.

### 목적
KRX 가 공고한 지연 개장일에 정규장 시작(09:00 → 10:00)과 2단계 자동 트리거(09:03 → 10:03)를 **달력 표 1곳에서 파생**시켜, 그날 신규 진입 0 을 막고 개장 전 주문을 내지 않게 한다.

---

## 0. 사실과 전제

| # | 내용 | 근거 | 상태 |
|---|---|---|---|
| F1 | 2027-01-04(월) 증권 정규장 **10:00 개장 · 15:30 종료 그대로** · 파생 09:45 | KRX 발표 보도(2026-12-17 · SBS Biz·비즈워치·MTN) | 확인 |
| F2 | 그날 시간외도 1시간 순연 — 장개시전 종가매매 08:30→**09:30**(10분) · 대량바스켓 08:00→09:00 · 넥스트레이드 프리마켓 없음(메인 10:00:30) | 같은 보도 | 확인 |
| F3 | 장전 동시호가 시간은 보도에 **명시 없음**. 2026-01-02(같은 관례일)에는 *"09:30~10:00 접수"* 보도가 있다 → 2027 도 **08:30~09:00 → 09:30~10:00 순연**으로 추정 | 2026 보도 1건 | **추정 — 이 스펙은 이 값에 의존하지 않는다**(§1 규칙 3 참고) |
| F4 | 매년 첫 개장일 1시간 지연은 **관례이지 규정이 아니다** — 매년 12월 공고로 확정된다 | 2026-01-02·2027-01-04 연속 | 확인 |
| F5 | 현재 코드는 지연 개장 개념 0 — `sessionPhaseByClock` 이 매일 09:00 을 `REGULAR` 시작으로 본다 | `engine/calendar.mjs:129-137` | 확인 |
| F6 | 1월 4일 09:03 2단계 → `quoteIsLive`(`q.open > 0`) 전 종목 거부 → 빈 계획 저장 → `TODAY_PLAN` 이 그날 재실행 차단 → **신규 진입 0** | 오케스트레이터 확인 · `AG` T2 | 확인(코드 경로) |
| F7 | 1월 4일 09:00~10:00 에 데몬이 `REGULAR` 로 판정하면 `eodExit`(NEXT_OPEN) **시장가 매도가 동시호가 중에 나간다** — KIS 모의가 접수하는지·10:00 단일가로 체결되는지·그 사이 미확정 타임아웃(`ORDER_UNCONFIRMED_MAX_SEC` 60~900초)이 먼저 도는지 **전부 미측정** | `daemon.mjs:1260` · `executor.mjs:25-39` | **미측정 — 이 스펙은 그 경로를 아예 닫는다**(PRE_AUCTION 이면 주문 0) |

**실측(사전 · KIS 0 · 착수 시 개발자가 먼저 한다):** 백테스트 1분봉 폴더(`scripts/analysis/minute-bars.mjs::minuteSource` 가 읽는 `minute/<티커>/<날짜>.json`)에서 `2026-01-02` 파일의 **첫 봉 시각**을 본다. `100000`(또는 그 직후)이면 F1·"10:00 전 체결 0" 이 지난해 관례일 실물로 확인된다. 파일이 없으면 "확인 불가" 로 기록하고 진행한다(01-04 당일 실물 확인 §9 가 대신한다). ⛔ 그날 2단계 결과를 예측해 수치를 지어내지 마라.

---

## 1. 설계 요지 (최소 변경)

**원천 1곳:** `engine/calendar.mjs` 에 지연 개장일 표(날짜 → 지연 분)를 둔다. 세션 경계·2단계 트리거는 전부 여기서 파생한다.

### 변경 대상
- `engine/calendar.mjs` — 표 `LATE_OPEN_MINUTES`(비공개 상수) + `export function lateOpenMinutes(date)` 추가 · `sessionPhaseByClock` 의 `PRE_AUCTION → REGULAR` 경계를 `09:00 + lateOpenMinutes(date)` 로
- `gui/main/schedule.ts` — `loadCalendar` 가 `lateOpenMinutes` 를 **필수**로 싣는다(없으면 기존 함수들처럼 throw)
- `gui/main/premarket.ts` — "오늘의 스테이지 시각" 파생 함수 1개 추가 · 자동 트리거·`stageOfKey`·`staleToday`·`stageTimes`(IPC) 가 그것을 쓴다 · **1단계 재시도 마감·kill 상한은 바꾸지 않는다**
- `scripts/test-gate.mjs` — `G-GN1`~`G-GN6`
- 문서 — `docs/guardrails/morning.md` 조항 1줄 · `docs/ARCHITECTURE.md` 세션 시간 서술(있는 절) 1줄 · 백로그 `Y-3` 절차 1줄(§6)
- 상태 파일(`state/`) 변경 **없음** · Supabase 마이그레이션 **없음** · 렌더러 코드 변경 **없음**(§5)

### 규칙 (결정론)

**R1. 표 (`engine/calendar.mjs`)**
1. `LATE_OPEN_MINUTES` = `Map` 또는 객체 — 키 `YYYY-MM-DD`(KST) · 값 지연 **분**(양의 정수). 지금 내용은 **`'2027-01-04' → 60` 한 줄**이고 출처 주석(보도 2026-12-17 · KRX 발표)을 단다.
2. `lateOpenMinutes(date = new Date())` = `kstParts(date).isoDate` 가 표에 있으면 그 값, 없으면 `0`. **파일·환경변수를 보지 않는다**(`HOLIDAYS` 와 같은 이유 — 판독 실패가 세션 판정을 흔들면 안 된다).
3. `sessionPhaseByClock(date)` 의 판정은 **분(minutes-of-day) 산수**로 바꾼다:
   - `< 08:30` → `PRE_MARKET` (**무변경** · Q3)
   - `< 09:00 + lateOpenMinutes(date)` → `PRE_AUCTION`
   - `< 15:20` → `REGULAR` · `< 15:30` → `POST_AUCTION` · 그 외 `CLOSED` (무변경)
   - ⛔ `HHMM` 정수에 분을 더하지 마라(`900 + 90 = 990` = 존재하지 않는 시각). 기존 경계 리터럴 4개(08:30·09:00·15:20·15:30)는 **그대로 이 함수가 소유**하고 새 시각 리터럴은 0 이다(지연 분 `60` 은 시각이 아니라 표의 값).
   - 함수 주석 "달력을 보지 않는다" 를 "휴장 달력은 보지 않는다 · 지연 개장 표는 본다" 로 고친다.
4. `marketPhase`·`isRegularSession`·`canOpenNewPosition`·`isTradingDay`·`isListedHoliday` 는 **코드 무변경** — `sessionPhaseByClock` 을 통해 자동으로 따라간다.
5. 표의 불변식(게이트 `G-GN2` 가 잰다): 키는 형식 정확 · **평일 · `HOLIDAYS` 에 없음**(지연 개장일은 거래일이다) · 값은 정수 `1 ≤ v` 이고 `09:00 + v < 15:15`(신규 진입 마감 `canOpenNewPosition` 보다 앞).

**R2. 2단계 트리거 파생 (`gui/main/premarket.ts`)**
1. `STAGE_TIMES = ['08:00', '09:03']` **리터럴 무변경**(기존 게이트 `test-gate.mjs:12648` 그대로 초록).
2. 새 순수 함수(이름 예: `stageTimesToday(cal, now)`) — `STAGE_TIMES` 를 복사하되 **인덱스 1(2단계)만** `cal.lateOpenMinutes(now)` 분 뒤로 민 `HH:MM` 을 돌려준다. 지연 0 이면 `STAGE_TIMES` 와 값이 같다. 분↔`HH:MM` 변환은 **기존 헬퍼를 재사용**한다(`daemonControl.ts::hhmmOfMinutes` 등 · ⛔ 사본 신설 금지).
   - 1단계(08:00)는 밀지 않는다 — 전일 데이터로 도는 단계라 개장 시각과 무관하고, 밀면 1단계가 자동 START(08:55) 뒤로 가 `premarketRunning()` 지연을 만든다.
3. `tickPremarketTrigger`: `dueTrigger(cal, now, lastFired, stageTimesToday(cal, now))`. `stageOfKey` 는 **그 목록을 인자로 받아** 키의 `HH:MM` 위치로 스테이지를 정한다(목록에 없으면 여전히 `null` — 추측 금지). 판정 순서(T3: dueTrigger → stageOfKey → 산출물 skip → runPremarket → 알림) **무변경**.
4. `premarketStatus` IPC: `staleToday` 의 기준 시각과 `stageTimes` 필드를 **오늘 목록**으로 바꾼다(그날 화면은 "10:03" 을 보이고, 10:03 전에는 "계획 없음" 경고가 뜨지 않는다).
5. ⛔ **`stage1RetryDeadlineMs`·`stage1RunTimeoutMs` 는 기준 `STAGE_TIMES[1]`(09:03)을 그대로 쓴다.** 밀면 지연일 1단계 재시도가 09:53 까지 이어지고, 그동안 자동 START 가 `premarketRunning()` 으로 지연되다 **09:20 상한을 넘겨 그날 데몬이 안 뜬다**(손절 감시 0). 주석에 이 이유를 남긴다.
6. `marketOpenProbe.ts::probeDue`(`AW`)도 기준 `STAGE_TIMES[1]` 그대로 — 지연 개장일은 R1-5 에 의해 달력 휴장일이 아니라 probe 대상이 될 수 없다(무영향 · 코드 무변경).
7. `AUTO_START_TIMES = ['08:55']`·`AUTO_START_DEFER_DEADLINE_MIN`(09:20)·`INTRADAY_DEADLINE_MIN`(14:00)·`keepAwake` 상수 **무변경**.
8. `schedule.ts::loadCalendar` — `lateOpenMinutes` 가 함수가 아니면 throw(기존 패턴). 반환 타입에 싣는다. ⛔ "없으면 0" 폴백 금지(구 `calendar.mjs` 와 신 GUI 가 섞이면 조용히 09:03 에 돌아 F6 이 재현된다 — 시끄럽게 실패해야 한다). 기존 2함수 스텁 테스트가 깨지지 않게 `CalendarApi` 를 넓힐지 확장 인터페이스를 둘지는 개발자 재량(`ProbeCalendarApi` 전례).

### 불변식
- 손절 우선(§6.1) · 손절선 하향 금지 — **무접촉**
- 자동 START 08:55 · 지연 상한 09:20 — **무변경**(⛔ 09:00 이후로 미루지 마라)
- 아침 순서 *1단계 → 자동 START → 2단계(guest) → 상한* 유지 — 지연일은 2단계만 10:03 으로 뒤에 선다(순서 불변)
- `evaluatePremarketGate` 순서 `BUSY → TODAY_PLAN → UNKNOWN_POSITIONS → DEADLINE` 무변경
- `quoteIsLive` = `q.open > 0` 단독 무변경
- 렌더러에 시각·달력 판정 0 — 시각은 main 이 내려보낸다
- 표에 없는 날의 동작은 **비트 단위로 현행과 같다**

---

## 2. 데몬 영향 전수 (지연일 09:00~10:00 = `PRE_AUCTION`)

| 경로 | 위치 | 지연일 동작 | 바뀌나 |
|---|---|---|---|
| tick 진입 | `daemon.mjs:827-830` | `PRE_AUCTION` 은 조기 반환 대상 아님 → 체결 조회·하트비트·국면/계획 마킹은 돈다(평소 08:55~09:00 과 같다) | 시간만 연장(5분 → 65분) |
| `maybeHoldingPass` (손절·익절·트레일링·일일 손실) | `daemon.mjs:1218-1219` | `REGULAR`/`POST_AUCTION` 만 → **10:00 첫 tick 부터** | 09:00 → 10:00. **감시 손실 없음** — 10:00 전에는 체결이 없어 가격이 움직이지 않는다(F1·F3). 평소 09:00 과 같은 "개장 첫 분부터 감시"(`BG-3`) |
| `eodExit` NEXT_OPEN / `UNARMED_STOPLOSS` / `L1_ROTATION_OUT` 시장가 | `daemon.mjs:1260` | `REGULAR` 첫 tick(10:00:0x) 에 발사 → 연속매매 시장가 | **개선** — 현행이면 09:00 동시호가 중 발사(F7 미측정 경로). 평소일의 "09:00 단일가 직후 연속매매" 와 같은 모양 |
| 일일 손실 트립·청산 | `maybeHoldingPass` 안 | 10:00 부터 | 위와 같음 |
| 신규 진입 `canOpenNewPosition` | `calendar.mjs:154` | `REGULAR` 술어라 10:00~15:15 | 자동 파생(코드 무변경) · 계획은 10:03 이후에야 있다 |
| `DE` 하락장 진입 마감 11:00 | `strategyRules.mjs:181` | 11:00 그대로 → 그날 창 10:0x~11:00(평소 09:0x~11:00) | **변경 없음 — Q1** |
| `EI` 15:00 시장가 · 판정 창 15:00~15:20 | `risk.mjs::evaluateEiAfternoonExit` · `secondPullback.mjs:32` | 종료 시각 무변경 | 없음 |
| 15:15 진입 마감 · 15:20 동시호가 · 15:35~15:40 종가 패스 · 15:40 종료 | `calendar.mjs` · `daemon.mjs:498·3036` | 무변경 | 없음 |
| `maybeMarketPulseIntraday` | `daemon.mjs:1194` | 10:00 부터 | 시작만 이동(표시용) |
| `lateBaseEquityStep` (기준 자산 지연 확정) | `daemon.mjs:2300-2306` | `PRE_AUCTION` = 진행(TRY 가능) — 평소 08:55 와 같다 | 없음 |
| `lastWatchTick` / 관심 루프 예산 | `daemon.mjs:958-1171` | 진입 게이트가 닫혀 관심 루프 자체가 안 돈다(평소 08:55~09:00 과 같다) | 없음 |
| 하트비트 `last_seen_at` (v7 · 5분 단절) | tick 정상 완료 시 | PRE_AUCTION tick 도 정상 완료 → 계속 갱신 | 없음 |
| 감시자 v8 (평일 09:25~15:30 미기동) | `0024`·`0026` | 데몬이 08:55 에 떠 있으므로 침묵 | 없음 · DB 변경 0 |
| KIS 시세 호출 | 보유 패스 | 09:00~10:00 보유 시세 호출 0 | **감소**(보유 N 종목 × 360회) |

**결론:** 지연일 데몬은 평소의 *"08:55~09:00 부팅만 하고 대기"* 를 10:00 까지 연장할 뿐이고, 개장 첫 분부터 감시한다. 무감시 시간은 0 이다(체결이 없는 구간).

### 데몬 밖 엔진·스크립트 소비자

| 소비자 | 지연일 영향 |
|---|---|
| `scripts/screen-candidates.mjs::volumePoolSessionDate` | `PRE_AUCTION`·`REGULAR` 둘 다 `null` → 무영향 |
| `scripts/market-open-probe.mjs` | 달력 휴장일에만 spawn → 지연일 대상 아님 |
| `build-plan`·`apply-plan` (`confirmSessionToday`·`quoteIsLive`) | 코드 무변경 · 10:03 실행이면 정규장 시세를 받는다(§9 실물 확인) |
| `settle-day`·`rollover-lines`·`kis-master` | 무영향(장후) |

---

## 3. 아침 자동화 영향

| 항목 | 지연일 값 | 근거 |
|---|---|---|
| 1단계 08:00 | 그대로 | R2-2 |
| 1단계 재시도 마감 (`BH`) | 그대로 `09:03 − 편성 상한` | R2-5 — 밀면 자동 START 상실 |
| 1단계 kill 상한 | 그대로 `09:03 − 지금 − 20초` | R2-5 · 1단계는 09:03 전에 끝나므로 10:03 슬롯과 `busy` 충돌 0 |
| 자동 START 08:55 · 상한 09:20 | 그대로 | 불변식 |
| 2단계 자동 트리거 | **10:03** (1회 · 소급 없음) | R2-3 |
| `staleToday`("계획 없음" 경고) | 10:03 이후부터 | R2-4 |
| `DEADLINE` 14:00 | 그대로(10:03 착수 → 여유 충분) | — |
| `keepAwake` 창 07:50~22:00 | 그대로 — 10:03 은 창 안이다 | `keepAwake.ts:38·57` |
| 아침 절전 감지(`morningSuspendDate` · ~09:20) | 그대로. 09:20~10:03 사이 절전은 이 알림 범위 밖이지만 절전 방지 창 안이라 발생 조건이 좁다 | 수용 |
| `marketOpenProbe`(`AW`) | 대상 아님 | R2-6 |
| `watchGapRisk`(관심 종목 갭 경고 · `premarket.ts` 09:00 고정) | 지연일엔 1시간 이르게 뜰 수 있다 | **무변경·수용**(경고를 일찍 내는 보수 방향 · 연 1일 · 리뷰 권고 2026-12-22) |

---

## 4. 텔레그램·화면 문구

- 2단계 차단·실패 알림은 발화 키(`2027-01-04 10:03`)를 본문에 싣는다 — 자동으로 맞는다. 새 문구 0.
- 렌더러 `DaemonControl.tsx` 2단계 패널은 이미 main 의 `stageTimes[i]` 만 그린다(`:292-296` · 리터럴 0) → R2-4 로 그날 "10:03" 이 보인다. **렌더러 코드 변경 0**(`G-AG19 ⓓ` 그대로).
- 지연 개장 안내 배너·별도 알림은 **만들지 않는다**(YAGNI — 2단계 완료 알림 시각이 그 사실을 말한다).
- 주석의 `09:03` 리터럴(설명용 · `premarket.ts:55·148`·`daemonControl.ts:126` 등)은 고치지 않아도 된다 — 동작이 아니다. 단 `stageTimes` 필드 JSDoc(`premarket.ts:172-177`)은 "오늘의 시각(지연 개장 반영)" 으로 고친다.

---

## 5. 수정 파일 목록

| 파일 | 변경 |
|---|---|
| `engine/calendar.mjs` | 표 + `lateOpenMinutes` + `sessionPhaseByClock` 경계 파생(분 산수) + 헤더·함수 주석 |
| `gui/main/schedule.ts` | `loadCalendar` 필수 함수 추가 · 타입 |
| `gui/main/premarket.ts` | 오늘 스테이지 시각 함수 · `tickPremarketTrigger`·`stageOfKey`·`staleToday`·`stageTimes` 배선 · 재시도 마감 무변경 주석 |
| `scripts/test-gate.mjs` | `G-GN1`~`G-GN6` (+ 기존 `stageOfKey` 호출 단언이 있으면 새 시그니처로) |
| `docs/guardrails/morning.md` | 1줄: *"⛔ 지연 개장 표의 소유자는 `calendar.mjs` 1곳 · 2단계만 파생 이동 · ⛔ 1단계 재시도 마감·kill·자동 START 를 지연분만큼 밀지 마라 · ⛔ 표에 공고 전 날짜를 넣지 마라(`GN`)"* |
| `docs/ARCHITECTURE.md` | 장 시간 서술 절에 지연 개장 1줄(개발자가 grep 으로 위치 확인) |
| `docs/WORK-NEXT-backlog.md` | `Y-3` 절차에 "첫 개장일 지연 공고 → 표 갱신" 1줄 · `GN` 상태 갱신 |

`engine/daemon.mjs`·`strategyRules.mjs`·`risk.mjs`·`build-plan`·`apply-plan`·`premarket.mjs`·`daemonControl.ts`·`keepAwake.ts`·`marketOpenProbe.ts`·렌더러·`frontend/`·`supabase/` **무변경**.

---

## 6. 표 갱신 절차 (매년 · `Y-3` 와 한 묶음)

1. 매년 12월 KRX 연말 시장운영 일정 공고(휴장일 공고와 같은 시기 · `Y-3` 가 이미 확인하는 자료)에서 **다음 해 첫 개장일의 정규장 개장 시각**을 확인한다.
2. 지연이면 `LATE_OPEN_MINUTES` 에 `'<날짜>' → <분>` 1줄 + 출처 주석. 지연이 없으면 아무것도 넣지 않는다.
3. ⛔ **공고 전에 관례로 선등록하지 마라.** 비대칭이 근거다 — 표에 **없는** 지연일은 현행(그날 신규 진입 0 · 손실 아님)이지만, 표에 **잘못 있는** 정상일은 09:00~10:00 정규장을 `PRE_AUCTION` 으로 보아 **1시간 손절 감시 0** 이다. ("매년 첫 거래일 = +60" 같은 규칙 파생도 같은 이유로 금지.)
4. 지난 날짜 행은 지우지 않아도 된다(무해). 정리하려면 `HOLIDAYS` 와 같은 주기로.
5. 임시 지연 개장(전산 장애·수능일 등 · 수능일은 개장 시각이 10:00 으로 늦춰지는 관례가 있다)도 **같은 표로 처리 가능**하다 — 단 이 스펙의 범위는 첫 개장일이고, 수능일 적용 여부는 Q4.
6. 배포: 엔진 + GUI main 변경이라 **두 PC 같은 날 · 설치본 재생성**.

---

## 7. 게이트

| ID | 종류 | 내용 |
|---|---|---|
| `G-GN1` | 값 | `sessionPhaseByClock`·`marketPhase` @2027-01-04: 08:29 `PRE_MARKET` · 08:30·09:00·09:59 `PRE_AUCTION` · 10:00·15:19 `REGULAR` · 15:20 `POST_AUCTION` · 15:30 `CLOSED`. @2027-01-05·2026-12-30: 09:00 `REGULAR`(현행). `canOpenNewPosition` @01-04 09:30 false · 10:00 true · 15:15 false. `lateOpenMinutes` 01-04 = 60 · 01-05 = 0 |
| `G-GN2` | 값(표 불변식) | 표의 모든 키: 형식 `^\d{4}-\d{2}-\d{2}$` · KST 정오 기준 `isTradingDay` true(평일 ∧ HOLIDAYS 밖) · 값 정수 ≥1 · `09:00+v` 분 < 15:15 분. 표 순회는 테스트용 export 또는 `lateOpenMinutes` 로 후보 날짜 스캔(개발자 재량 · 표를 게이트에 복사하지 마라) |
| `G-GN3` | 값 | 오늘 스테이지 시각 함수: 스텁 cal(지연 60) → `['08:00','10:03']` · 지연 0 → `STAGE_TIMES` 와 값 동일. `dueTrigger`+`stageOfKey`: 지연일 09:03 → 발화 없음 · 10:03 → 키 `…10:03`·스테이지 2 · 08:00 → 스테이지 1. 평일 정상일 09:03 → 스테이지 2(현행) |
| `G-GN4` | 값 | 지연일(스텁 60)에도 `stage1RetryDeadlineMs`·`stage1RunTimeoutMs` = 기준 09:03 산식 값(정상일과 같은 값). `AUTO_START_TIMES` = `['08:55']` |
| `G-GN5` | 소스 grep | `premarket.ts::tickPremarketTrigger` 본문에 `AUTO_TRIGGER_TIMES` 직접 전달 0 · `stageTimes: STAGE_TIMES` 0 · `staleToday` 식에 `STAGE_TIMES[1]` 0 · `gui/main`·`engine/calendar.mjs` 에 `'10:03'`·`'10:00'` 리터럴 0 · `schedule.ts::loadCalendar` 에 `lateOpenMinutes` 필수 검사 존재 · `calendar.mjs::sessionPhaseByClock` 이 `lateOpenMinutes(` 를 호출 |
| `G-GN6` | 값 | `loadCalendar` 에 `lateOpenMinutes` 없는 가짜 모듈(임시 디렉터리 `engine/calendar.mjs`) → throw |

**역주입 (전부 `exit code` 로 판정 · 문자열 grep 금지):**
1. 표에서 `2027-01-04` 행 삭제 → `G-GN1` 비0
2. `sessionPhaseByClock` 을 원래 `t < 900` 으로 복원 → `G-GN1` 비0
3. 오늘 시각 함수가 지연을 무시(항상 `STAGE_TIMES`) → `G-GN3` 비0
4. `stage1RetryDeadlineMs` 가 오늘 시각(10:03)을 쓰게 변경 → `G-GN4` 비0
5. 표에 `2026-12-31`(HOLIDAYS) 또는 주말 날짜 추가 → `G-GN2` 비0
6. `loadCalendar` 의 필수 검사 제거(없으면 0 폴백) → `G-GN6` 비0

기존 게이트 영향: `test-gate.mjs:12648`(STAGE_TIMES 리터럴) · `:17272-17290`(AW `marketPhase` 동치 · 대상일 2026-10-05) · `G-AG14`(09:03 발화 · 2026-08-07) — 표에 없는 날이라 **그대로 초록이어야 한다**. 기준선: Linux 에서 O-3 1건 ❌ 외 전부 ✅. `npm --prefix gui run build:main`·`build:renderer` 통과.

---

## 8. 비용

- **KIS:** 정상일 +0. 지연일 2단계 호출 수 동일(시각만 이동) · 09:00~10:00 보유 시세 호출 감소. 사전 실측 0건(1분봉 캐시 판독).
- **LLM:** +0회/일 (룰 기반 · 달력 표).
- 인프라·과금 변화 없음(제0원칙 무관).

### 토큰 영향
LLM 호출 증감: **+0회/일**.

---

## 9. 검증 방법

1. `node scripts/test-gate.mjs` — `G-GN1`~`G-GN6` ✅ · 역주입 6종 비0 확인 후 원복.
2. 드라이런 시뮬레이션 불필요(시각 의존 판정은 전부 순수 함수 값 단언으로 잰다). 데몬 `--dry-run` 기동은 표에 없는 오늘이라 현행과 같음만 확인(부팅 로그 이상 없음).
3. **실물 확인 (2027-01-04 · 스펙 종결 조건):**
   - GUI 데몬 패널 2단계 시각 표시 `10:03`(08:00 이후 열람)
   - 데몬 로그: 10:00 전 보유 패스·주문 0건 · 10:00 이후 첫 보유 패스 시각
   - 10:03 2단계 결과 `done` + 후보 ≥1(또는 0이면 사유가 `quoteIsLive` 가 아님) · 텔레그램 키 `2027-01-04 10:03`
   - `eodExit` 예약이 있었다면 그 매도 주문 시각이 10:00 이후
   - 결과를 백로그 `GN` 에 기록 → 아카이브.
   - ⚠️ 10:03 2단계가 실패·차단되면 수동 버튼(14:00 전)이 복구 경로다. 빈 계획이 저장됐다면 그날은 현행과 같은 결과(신규 진입 0)로 끝나며 손절 감시는 영향받지 않는다.

---

## 10. 배정

| 작업 | 담당 에이전트 |
|---|---|
| 사전 실측(2026-01-02 1분봉 첫 봉) · 엔진(`calendar.mjs`) · GUI main(`schedule.ts`·`premarket.ts`) · 게이트 · 문서 3곳 | trading-engineer |
| 대시보드 표시 | 없음(렌더러 무변경 — main 이 내려보내는 값이 바뀔 뿐) |
| 구현 리뷰(`stoploss:`·`race:`·`guess:` 축 — 특히 R2-5 무변경, R1-3 분 산수) | code-reviewer |
| 커밋 · 두 PC 배포(설치본 재생성 · 2026-12-30 장후 ~ 2027-01-04 07:50 전) | git-release-manager |

---

## 11. 사용자 판정 질문

- **Q1. `DE` 하락장 진입 마감 11:00 을 지연일에 12:00 으로 같이 밀 것인가?**
  밀면 그날 진입 창이 평소 길이(2시간)를 유지하지만 `DE` 는 사용자 승인 규칙이라 시각을 늦추는 것은 **완화**다. **권고: ⓐ 밀지 않는다(11:00 유지)** — 1년에 하루 · 그날 국면이 DOWNTREND 일 때만 의미가 있고 · 줄어드는 쪽이 보수적이다.
- **Q2. 지연일 09:00~10:03 에 사람이 2단계 수동 버튼을 누르면 빈 계획이 저장돼 10:03 자동이 막힌다(`TODAY_PLAN`). 막을 것인가?**
  ⓐ 막지 않는다(현행 · 평일 08:55 수동 실행과 같은 성질 · 그날 화면은 10:03 까지 "계획 없음" 경고를 띄우지 않아 누를 동기가 적다) ⓑ `premarket.mjs` 2단계 머리에 *"`sessionPhaseByClock` ≠ REGULAR 면 계획을 저장하지 않고 실패"* 가드 추가(정상일 09:00 전 수동 실행도 함께 막힌다 · 게이트 +1). **권고: ⓐ** — 자동 경로는 이 스펙으로 닫히고, ⓑ 는 지연일과 무관한 새 동작이라 별도 후보가 맞다.
- **Q3. 08:30 경계(`PRE_MARKET`→`PRE_AUCTION`)도 지연분만큼 밀 것인가?**
  F2·F3 대로면 그날 장전 동시호가는 09:30~ 로 추정된다. 밀면 08:55~09:30 데몬 tick 이 `PRE_MARKET` 조기 반환(체결 조회·하트비트 `isTradingDay` 마킹·기준 자산 지연 확정이 안 돈다)이 되어 **평소 08:55 부팅과 다른 경로**를 탄다. **권고: ⓐ 밀지 않는다** — 데몬에게 `PRE_AUCTION` 은 "주문하지 않고 대기" 라는 내부 구간이고, 밀어서 얻는 것이 없다.
- **Q4. 수능일(통상 11월 · 정규장 10:00 개장 관례)도 이 표로 처리할 것인가?**
  수능일은 개장 1시간 지연 + **종료도 1시간 연장(16:30)** 인 해가 많다 — 종료 연장은 이 스펙의 표(개장 지연 분)로 표현되지 않는다(15:20·15:30·15:40 경계가 함께 움직여야 한다). **권고: 이번 범위 밖 · 별도 후보로 등록**(2027-11 전 기획). 이 스펙의 표 이름·주석은 "개장 지연 전용 — 종료 시각은 바꾸지 않는다" 로 못박는다.

---

## 12. 비범위

- 수능일·장애성 임시 지연(Q4) · 장 종료 시각 변경
- 감시자 SQL(v8 09:25) · Supabase 스키마
- 지연 개장 안내 전용 알림·배너
- 2단계 수동 실행 가드(Q2 ⓑ)

출처: [SBS Biz](https://biz.sbs.co.kr/amp/article/20000353397) · [비즈워치](https://news.bizwatch.co.kr/article/market/2026/12/17/0004) · [MTN](https://news.mtn.co.kr/article/2026121710063167746) · [Digital Today](https://www.digitaltoday.co.kr/en/view/140655/south-korean-stock-market-to-close-dec-30-reopen-jan-4-at-10-a-m) · 2026-01-02 동시호가 보도 [EBC](https://www.ebc.com/kr/forex/281016.html)
