# 스펙: 후보 `AW` — 폐장일 오판을 **스스로 잡는다** (달력 휴장 평일에 개장 확인 · 오판 시 그날만 개장 취급 + 자동 기동 · 반대 방향 0건 경보)

- **상태:** 📝 **스펙 확정 대기** — 구현 0줄. ⛔ **§1.1 전제 `P1` 실측 전에는 구현에 들어가지 않는다**(go/no-go).
- **출처:** 백로그 `## 후보 AW`(2026-09-23 사용자 제기 · `2026-09-28` 달력 오류 `70f0490` 직후) — ⛔ 조항은 §6 이 승계한다.
- **사용자 판정 (2026-09-25 · 재추론 금지):**
  1. **제0원칙 승인** — 달력이 휴장이라는 평일에 KIS 시세 조회 증가를 승인. 호출 수는 아래 "비용 영향".
  2. **오판 발견 시 자동 기동까지 연다** — 실제 개장이 확인되면 텔레그램 경보 + 그날 브리핑(1·2단계) + 데몬 자동 START.
     🔄 **판정 이력:** 백로그는 *"⛔ 이 후보에서 자동 진입까지 열지 마라"* 였다(`WORK-NEXT-backlog.md` `## 후보 AW` · *"오판을 발견한 날 무엇을 할 것인가"* 항). **2026-09-25 사용자가 뒤집었다.** 인간 관문 조항과의 관계는 §2.4 가 판정한다.
  3. **반대 방향(달력=개장 · 실제=휴장)도 포함** — 추가 호출 0건 · 기록·알림만.
     🔄 **판정 이력:** 백로그는 *"반대 방향은 범위 밖"* 이었다. 같은 날 사용자가 뒤집었다.
  4. **일정: 9/27(일)까지 커밋 시도** — 못 끝나면 커밋하지 않고 `AG` 관측 뒤. → §8 이 분할과 함께 판정한다(**관측 뒤로 밀려도 보호 손실 0** — 다음 달력 휴장 평일은 **10/5** 이다).
- **분할 (§8):** **`AW-1`** 정방향 전부(달력 오버라이드 · 확인 CLI · GUI 확인 타이머 · 경보 · 자동 기동) → **`AW-2`** 반대 방향(데몬 · 0건 경보). **커밋은 따로.** ⚠️ 사용자 예시(반대 방향 먼저)와 **순서가 반대**다 — 근거는 §8.
- **토큰 영향:** LLM 호출 증감 **+0회/일** (전부 결정론적 룰 — `q.open > 0` 한 줄이 판정 전부다).
- **비용 영향 (제0원칙 · 승인됨):**
  - `AW-1`: **달력 휴장 평일 1일당 `inquire-price` 1건 + 토큰 발급 0~1건**(토큰 캐시가 만료됐을 때만 · `engine/kis/auth.mjs` 파일 캐시). 조건: 그날 09:03 에 GUI 가 떠 있고 데몬이 꺼져 있을 때만. **2026 목록 기준 연 15일 → 연 최대 15건(+토큰 ≤15건)** · 2026 잔여는 **10/5 · 10/9 · 12/25 · 12/31 = 4건**. 주말은 **0건**(확인 자체를 안 한다).
  - 오판이 확인된 날에 도는 브리핑(~200~290건)·데몬 호출은 **그날이 실제 거래일이므로 정상 거래일 예산**이지 증가분이 아니다.
  - `AW-2`: **0건**(데몬이 이미 받은 응답을 읽을 뿐).
  - 유료 인프라·의존성 **0**.

---

## §0. 목적

`engine/calendar.mjs` 의 `HOLIDAYS` 가 틀린 날을 **사람이 우연히 발견하기 전에** 시스템이 발견한다 — 달력이 휴장이라는 평일에는 시세 1건으로 개장 여부를 확인해, 열렸으면 **그날 하루만** 개장일로 취급하고 기존 아침 자동화 문으로 브리핑·데몬을 깨운다(`AW-1`). 달력이 개장이라는 날에 시장이 닫혀 있으면 추가 호출 없이 1회 알린다(`AW-2`).

---

## §1. 사실관계 (코드 확인 · 2026-09-25)

| # | 사실 | 위치 |
|---|------|------|
| 1 | `HOLIDAYS` 는 로컬 상수(2026년 15일 · **전부 평일**). `isTradingDay` = 주말 → false · `HOLIDAYS` → false · 그 밖 true | `engine/calendar.mjs:17-42` · `:69-74` |
| 2 | `marketPhase` 는 `isTradingDay` 를 **맨 앞**에 둔다 → 달력 휴장이면 무조건 `'HOLIDAY'`. 09:00·15:20 등 시각 경계 리터럴은 이 함수 안에만 있다 | `engine/calendar.mjs:77-86` |
| 3 | 🚨 **데몬 tick 은 `HOLIDAY` 면 즉시 return** — 기동해도 손절 감시 0. 15:40 자기 종료도 `isTradingDay()` 일 때만 | `engine/daemon.mjs:584-587` · `:1821-1827` |
| 4 | 데몬 하트비트의 `is_trading_day` 는 **데몬 자신의 `isTradingDay()`** (기동 시 1회 + 매 tick) | `engine/daemon.mjs:600` · `:1730` · `engine/mirror/map.mjs:523-525` |
| 5 | GUI 아침·저녁 트리거 **4개 전부** 달력을 먼저 본다 — `dueTrigger`(`schedule.ts:33` `if (!cal.isTradingDay(now)) return null`)를 브리핑(`premarket.ts:581`)·자동 START(`daemonControl.ts:1063`)가 쓰고, 장후 패스는 직접 본다(`postmarket.ts:478`) | 좌동 |
| 6 | GUI 의 달력은 `engine/calendar.mjs` 를 **동적 import** 한 것 하나다(모듈 인스턴스 1개 · 사본 없음) | `gui/main/schedule.ts:41-49` · `premarket.ts:655` · `daemonControl.ts:1204` |
| 7 | 🔑 **GUI 가 띄우는 자식은 전부 GUI 의 `process.env` 를 상속한다** — 배치 `run()` 은 `{ ...process.env, …, ...extraEnv }`, 데몬 `startDaemon` 도 `{ ...process.env, … }` | `gui/main/childProc.ts:137-139` · `gui/main/daemonControl.ts:615-628` |
| 8 | `premarket.mjs` 첫머리 = 데몬 가드(`runningDaemonPid`) · 인자 없는 전체 실행 = **같은 프로세스에서 1단계 → 2단계 순차** · 1단계는 `regime.json.asOfDate === 오늘` 을 요구한다 | `scripts/premarket.mjs:397-400` · `:404-409` · `:224-227` |
| 9 | `runPremarket(roots, cal, stage)` — AH 게이트 재판정 후 **첫 `await` 전에 동기적으로** `running = true`. `stage = null` 은 전체 실행(현재 호출자는 수동 버튼뿐) · 타임아웃 10분 = `PREMARKET_MAX_MINUTES` | `gui/main/premarket.ts:447-465` · `:39-41` |
| 10 | `STAGE_TIMES = ['08:30','09:03']`(**export 안 됨**) · `AUTO_TRIGGER_ENABLED = true`(export 안 됨) | `gui/main/premarket.ts:52` · `:79` |
| 11 | 자동 START: `AUTO_START_TIMES = ['09:05']` · `premarketRunning()` 이면 **지연**(20초 재시도) · 상한 `AUTO_START_DEFER_DEADLINE_MIN = 9*60+20`(**둘 다 export 안 됨**) | `gui/main/daemonControl.ts:114` · `:142` · `:1095-1107` |
| 12 | `quoteIsLive(q) = q?.open > 0` — 주석이 **"휴장일의 시가 값은 미측정"** 을 명시. `AG` 스펙은 *"⛔ 휴장일·지연개장 판정으로 전용하지 마라(휴장일의 `stck_oprc` 값은 미측정이다)"* | `scripts/build-plan.mjs:116-124` · `docs/WORK-2026-08-12-premarket-two-stage-trigger.md:199-201` |
| 13 | `getPrice` 는 `stck_oprc` → `open`(결측 → `null`) · limiter 통과 · 타임아웃 5초 · 실패는 throw | `engine/kis/quote.mjs:77-116` |
| 14 | `getCandles` 는 `stck_bsop_date` 를 `date` 로 준다(§1.1 대안 판별자의 원천) | `engine/kis/quote.mjs:133-182` |
| 15 | `scripts/get-price.mjs` 는 `engine/kis` 를 쓰지 않는 **별도 구현**이고 `open` 을 출력하지 않는다 → 확인 경로로 쓸 수 없다 | `scripts/get-price.mjs:21-23` · `:41-56` |
| 16 | `gui/main` 은 `engine/kis` import·KIS fetch 금지(후보 P 게이트) | `scripts/test-gate.mjs:2445-2470` |
| 17 | `G-AH7` 은 **`premarket.ts` 안의** `setInterval(` 개수 = 1 과 `premarket.mjs` 의 `marketPhase(` 0건을 잰다 | `scripts/test-gate.mjs:11399-11418` |
| 18 | 감시자 v8 은 요일을 SQL 이 직접 보고(`dow 1~5`), 공휴일은 **하트비트에 남은 `is_trading_day`** 에 맡긴다 | `supabase/migrations/0008_watchdog_not_started.sql:138-146` |
| 19 | 텔레그램 발송 훅 `sendAutoStartNotification(roots, text)` 재사용 전례(브리핑 차단 알림) | `gui/main/premarket.ts:7-10` · `:616` |
| 20 | GUI 등록 순서: `registerDaemonControl` → `registerPremarket` → `registerRollover` → `registerPostmarket` → … | `gui/main/index.ts:205-217` |
| 21 | 장후 패스는 달력 `skipped` 를 **래치 전에** 반환한다(재시도 가능) | `gui/main/postmarket.ts:478-483` |
| 22 | `run()` 의 `timeout` 은 **직계 자식만** 죽인다 — 손자(`build-plan`)가 살아 있으면 편성 락이 남아 자동 START 가 상한까지 지연될 수 있다(모든 날 공통의 기존 잔여) | `gui/main/childProc.ts:137-142` |

### 1.1 🚨 전제 `P1` — **미측정 · 착수 첫 작업 · go/no-go**

**`P1`: 달력 휴장 평일에 KIS `inquire-price` 의 `stck_oprc` 는 0(또는 결측)이다.**

- 근거가 **하나도 없다**(사실 12 — T0 의 "죽은 시각 24관측" 은 전부 **거래일 개장 전** 관측). KIS 가 비영업일에 시세를 초기화하지 않고 **직전 거래일 값(시가 > 0)** 을 그대로 준다면:
  - `AW-1` 은 **모든 휴장 평일에 거짓 OPEN** → 휴장일에 브리핑·데몬이 뜨고 장후 패스가 돌아 **`rollover-lines` 가 `holdingDays` 를 +1 한다**(ARCHITECTURE §6.4 — 시간 상한 청산을 하루 앞당긴다). **자금 축 결함이다.**
  - `AW-2` 는 영원히 침묵한다(무해하지만 무의미).
- **측정 (필수 · 커밋 전):** **오늘 2026-09-25(금 · 추석 · 달력 휴장 평일)** 에 데몬이 꺼진 상태로 `engine/kis/quote.mjs::getPrice('005930')` 를 **1회** 호출해 `open`·`price`·`previousClose`·`volume` 을 기록한다(모의 서버 · `.env` 그대로 · 호출 1건). 가능하면 같은 호출에서 `getCandles('005930', { from: 오늘KST, to: 오늘KST })` 결과 길이도 기록한다(1건 · 대안 판별자 증거). ⚠️ 오늘을 놓치면 다음 달력 휴장 평일은 **10/5** 이고 그날이 곧 첫 실발동일이다 — **측정 없이 10/5 를 맞지 마라.** (보조: 9/26 토요일 측정은 참고값일 뿐 대체하지 않는다.)
- **판정표:**

| 측정 결과 | 판정 | 조치 |
|-----------|------|------|
| `open === 0` 또는 `null` | `P1` 참 | 착수. §2.2 판별자 그대로 |
| 조회 자체 실패(`rt_cd≠0`·HTTP 오류) | `P1` 참과 동치(휴장일 확인은 항상 `UNKNOWN` = 조용히) | 착수. 단 **오판일(실제 개장일)에는 API 가 정상**이라 발견력은 유지된다 |
| `open > 0` | 🚨 `P1` **거짓** | **구현 중단 → 기획자·사용자 복귀.** 대안 판별자 = **오늘 날짜 D봉 존재**(`getCandles` 1건 · `date === 오늘`) — 사용자 판정 1(`open > 0`)을 바꾸는 것이라 **사용자 판정 사항**이다. `AW-2` 도 같은 이유로 재설계 |

- 측정 결과는 이 절에 표로 남기고, `P1` 참이면 사실 12 의 `AG` 문장(*"⛔ 휴장일·지연개장 판정으로 전용하지 마라(… 미측정이다)"*)에 *"휴장일 값은 2026-09-25 실측으로 0 — `AW` 가 이 조건에서만 전용한다"* 를 **별도 docs 커밋**으로 붙인다(⛔ 조항 자체를 지우지 마라 — 지연개장 축은 여전히 미측정이다).

### 1.2 백로그와 달라진 사실 (정정 후보)

1. ⚠️ **"감시자 v8 도 같은 달력을 보므로 아무도 알리지 않는다"(백로그 · `calendar.mjs:36-37` 주석)는 코드상 성립하지 않을 가능성이 크다.** v8 이 읽는 `is_trading_day` 는 **데몬이 마지막으로 심은 값**이다(사실 4·18). 달력 휴장일에는 데몬이 안 뜨므로 그 값은 **직전 거래일의 `true`** 로 남는다 → 평일 · 09:15 이후 · 실보유 > 0 이면 v8 은 **모든 달력 휴장 평일에 "데몬 미기동" 을 보낸다**(오판일에도, 정상 휴장일에도 — 둘을 가를 수 없는 같은 문구). **실물 확인 필요**(§12 열린 질문 2) — 확인되면 이 스펙은 v8 을 고치지 않고 백로그 신규 후보로 등록한다(§9).
2. 백로그의 *"깨어나는 경로 — 클라우드 감시자가 구조적으로 맞을 수 있다"* → **기각**(§2.1).
3. 백로그의 *"브리핑 전체를 휴장일에 돌려본다"* 는 판별력이 없다는 백로그 자신의 결론을 승계한다 — 확인은 시세 1건이고 브리핑은 **OPEN 확인 뒤에만** 돈다.

---

## §2. 판정

### 2.1 깨어나는 경로 — **GUI 타이머 (달력 우회)**

| 후보 | 판정 | 이유 |
|------|------|------|
| **클라우드 감시자**(`pg_net` · 달력 밖에서 도는 유일한 계층) | ❌ 기각 | **KIS 앱키는 로컬 `.env` 를 벗어나지 않는다**(확정 설계 · 재설계 요지 2026-08-10). 감시자는 시세를 조회할 수 없고 *"평일인가"* 만 안다 — 개장 여부는 모른다. 제3자 시세 소스는 외부 의존 + 비용(제0원칙) + 판별자 신규 실측이 필요하다 |
| 데몬 | ❌ 기각 | 그날 데몬은 안 뜬다(자동 START 가 달력에 막힌다 · 사실 5) |
| **GUI 타이머** | ✅ 채택 | 아침 타이머의 주인이 이미 GUI 다. 자식 env 상속(사실 7)으로 **오버라이드를 브리핑·데몬·장후 패스에 한 번에 전달**할 수 있는 유일한 자리다 |

- ⚠️ **한계: GUI 가 꺼져 있으면 아무것도 돌지 않는다**(아침 자동화 전체와 같은 한계). 완화는 `AS`(로그인 시 GUI 자동 실행 · 종결) · `AY`(절전 방지 · 미착수).
- ⚠️ **확인 시각(아래 2.3)에 GUI 가 없었으면 그날은 확인하지 않는다**(소급 없음 — `dueTrigger` 계약 승계). §12 열린 질문 3.

### 2.2 판별자 — **대표 종목 1건 · `open > 0` 단독 · `quoteIsLive` 재사용**

- 대표 종목 **`005930` 고정 1건**(상수 1곳 · CLI 파일). ⛔ 후보 목록에서 고르지 마라(그날 후보가 없다).
- 판정 = `quoteIsLive(q)` **import 재사용**(`scripts/build-plan.mjs` · ⛔ 사본 금지 — CLAUDE.md `AG` 조항: 판별자는 `q.open > 0` 단독 · ⛔ `volume` 축 금지).
- **정방향이 1건으로 충분한 이유(반대 방향과의 비대칭):** 거짓 OPEN 은 *"닫힌 날에 시가 > 0 인 종목"* 이 있어야 생기는데 `P1` 이 참이면 **어느 종목으로도 불가능**하다. 1건이 틀리는 방향은 *"열린 날 그 종목만 거래정지 → 시가 0"* = **거짓 CLOSED = 조용히 안 깨움**이고, 그 대가는 **오늘의 상태(오판을 모름)와 같다**(악화 0). 반대 방향은 종목 1건 거래정지가 **거짓 경보**를 만들므로 집합 판정이 필요하다(§4B).
- **조회 실패 = 정상 휴장으로 조용히**(사용자 판정 · 알림 금지). 이 fail-closed 는 자동 기동 쪽에서 **"안 깨움"** 방향이다 — 깨우지 않은 날의 결과는 오늘의 동작과 같으므로 **새 위험을 만들지 않는다**(확인).

### 2.3 확인 시각 — **`STAGE_TIMES[1]`(09:03) 파생 · 새 리터럴 0**

- `q.open > 0` 은 **09:00 단일가 체결 이후에만** 의미가 있다(08:35·08:50 `stck_prpr` 은 전일 종가 · CLAUDE.md `quoteIsLive` 조항). 코드가 이미 *"개장 뒤 가격 확정 시각"* 으로 정한 값이 `STAGE_TIMES[1]` 이다(AG 가 09:00 이후 여유를 두고 고른 값) → **확인 시각 = `STAGE_TIMES[1]`**. ⛔ 새 시각 리터럴 금지.
- CLI 는 자기 방어로 **시계상 정규장**(`sessionPhaseByClock(now) === 'REGULAR'` · §4 R1-4 · 경계 리터럴은 `calendar.mjs` 한 곳)이 아니면 **KIS 를 부르지 않는다**.
- 달력 휴장 평일에는 브리핑 2단계 슬롯이 발화하지 않으므로(사실 5) 같은 분을 써도 **실행이 겹치지 않는다** — 겹칠 수 있는 유일한 경우(오버라이드 설정 직후 같은 분의 2단계 슬롯)는 R3-6 이 `busy` 로 닫는다.

### 2.4 인간 관문과의 관계 — **"같은 문" 논리는 성립한다 (조건부)**

CLAUDE.md 헤더: *"`CLAUDE.md` 의 인간 관문 조항은 `AI` 가 종결될 때 함께 고친다 — 지금 미리 풀지 마라."* 와 본문 *"데몬 자동 START 는 열렸다(GUI 가 떠 있으면 09:05 · `checkStartBlocked` 게이트 통과 필수 · 성공/실패 텔레그램) … 브리핑 자동 트리거도 열렸다"*.

**판정: 성립. 이 스펙은 `CLAUDE.md` 의 인간 관문 문구를 고치지 않는다.** 근거:

1. **데몬 기동 호출이 새로 생기지 않는다.** `AW-1` 코드는 `startDaemon`·`tickAutoStart` 를 **부르지 않는다**(`G-AW1 ⓗ`). 데몬은 **기존 09:05 슬롯**(`dueTrigger` → `checkStartBlocked` → 지연·상한 09:20 → 성공/실패 텔레그램)으로만 뜬다. 조항의 문장(*"09:05 · checkStartBlocked 필수 · 텔레그램"*)이 **글자 그대로 참**으로 남는다.
2. **브리핑도 기존 문이다.** `runPremarket` 을 그대로 부르고 AH 게이트(`evaluatePremarketGate`)가 실행 직전에 재판정한다. 인자 없는 전체 실행은 CLAUDE.md 워크플로우 A 가 *"09:00 이후에 쓴다"* 로 이미 인정한 경로다.
3. **바뀌는 것은 문이 아니라 문의 입력 하나 — *"오늘이 거래일인가"*** 이고, **양의 증거(시가 > 0)가 있을 때만 · 휴장 → 개장 한 방향으로만 · 오늘 하루만** 바뀐다(§2.5). 문이 열리는 날의 **정의**가 *"달력"* 에서 *"달력, 단 실측이 반박하면 실측"* 으로 좁게 보정될 뿐이다.
4. ⚠️ **조건:** 이것은 *"문이 열리는 날이 하나 늘어나는"* 정책 확장이기도 하다 — 그래서 사용자 판정 2 가 필요했고 판정 이력에 남겼다. `live` 는 `checkStartBlocked` 가 그대로 막는다(변경 0). **`AI` 종결 시 인간 관문 조항을 고칠 때 이 한 줄을 함께 반영한다**: *"달력 오판이 실측으로 확인된 날도 같은 문으로 연다(`AW`)"*. ⛔ 지금 넣지 마라.

### 2.5 오버라이드 — **환경변수 1개 · 날짜 값 · 휴장 → 개장 단방향 · 자정 자연 소멸**

| 후보 | 판정 | 이유 |
|------|------|------|
| `calendar.mjs` 가 판정 기록 파일을 읽는다 | ❌ | 달력이 파일 I/O·데이터 루트에 의존하게 된다(GUI 는 `STOCK_ROOT` 없이 달력을 import 한다 · 사실 6). 판독 실패가 매매일 판정을 흔든다 |
| 호출부마다 오버라이드를 OR 한다 | ❌ | 호출부가 20곳 이상(데몬·`canOpenNewPosition`·`tradingDayOrdinalInMonth`·장후·GUI 4개)이고 한 곳만 빠져도 **기동했는데 감시 0**(사실 3) |
| **`calendar.mjs::isTradingDay` 가 `process.env.STOCK_MARKET_OPEN_OVERRIDE` 를 본다** | ✅ | 원천 1곳. `marketPhase`·`canOpenNewPosition`·월 서수·15:40 종료·하트비트가 **전부 자동으로 따라온다**(데몬이 `HOLIDAY` 로 판단해 감시를 안 하는 문제 — CLAUDE.md `AH` 조항 — 가 구조적으로 사라진다). 네트워크 0 · 파일 0 → ⛔ *"calendar.mjs 를 외부 의존으로 바꾸지 마라"* 준수 |

- **값 = `YYYY-MM-DD`(KST).** `isTradingDay(date)` 는 **그 날짜가 값과 같을 때만** `HOLIDAYS` 를 무시한다 → **수명 = 그날 하루**이고 **자정 소멸은 비교식이 한다**(타이머·삭제 불필요). 다음 날 GUI 프로세스에 값이 남아 있어도 무해하다.
- **단방향:** 주말 검사가 오버라이드보다 **앞**이다(⛔ 순서 바꾸지 마라) · 오버라이드는 휴장을 **만들 수 없다**.
- **저장 위치:** ① **GUI main 의 `process.env`**(자식 전달 수단 · 사실 7) ② **판정 기록 파일** `state/market-open-probe-<날짜>.json`(GUI 재시작 시 재수화 · 감사 기록 · R3-0). 데몬은 기동 시 상속한 env 를 계속 가진다(GUI 가 재시작해도 무관).
- ⚠️ **명령줄 수동 실행은 오버라이드를 모른다**(GUI 밖 경로). 오판일의 명령줄 복구는 `calendar.mjs` 수정이 정답이고, 경보 문구가 그것을 말한다(R4). ⛔ 명령줄용 플래그·설정 키를 만들지 마라.

### 2.6 자동 기동 시퀀스 (오판일 · 1단계 슬롯이 이미 지난 상태)

```
09:03:00~:59  GUI 확인 타이머 발화(20초 폴링 중 그 분의 첫 tick)
      +≤ ~25s  CLI: 시계 정규장 확인 → 데몬 pid 확인 → getPrice 1건 → 기록 → 마커
      OPEN     GUI: process.env 설정 ─(await 없음)→ runPremarket(전체 실행) 호출(running=true 동기)
               GUI: 경보 텔레그램 1건
09:03~09:04    같은 분에 브리핑 2단계 슬롯이 뒤늦게 발화해도 → runPremarket 'busy'(무알림)
09:05          자동 START 슬롯 발화(이제 isTradingDay=true) → premarketRunning() → **지연**
~09:08~09:12   전체 실행 종료(1단계 ~5~6분 + 2단계) → 다음 20초 폴링에서 checkStartBlocked 통과 → START
```

- **09:20 상한과의 관계 (결정론적 보장):** 기동 조건(R3-7)이 *"확인 시각 + `PREMARKET_MAX_MINUTES` ≤ `AUTO_START_DEFER_DEADLINE_MIN`"* 을 요구한다. 전체 실행은 타임아웃(10분)으로 **반드시** 끝나므로, 09:04 이전에 시작하면 **09:14 이전에 `premarketRunning()` 이 풀리고** 자동 START 는 상한 09:20 안에 판정된다. 현 상수에서 R3-7 ⓑ 는 ⓐ 에 함의되지만 **상수가 움직이는 날을 위한 안전 가드로 둔다**. 잔여: 사실 22(손자 프로세스 락) — 모든 날 공통이며 이 스펙이 만들지 않는다.
- **순서 불변(CLAUDE.md `AG` 조항):** 2단계(여기서는 전체 실행의 2단계) → 자동 START → 지연 상한. `AW-1` 은 자동 START 를 **앞당기지 않는다**(슬롯·지연 사유 무변경). ⛔ `premarketRunning()` 을 지연 사유에서 빼지 마라.
- **1단계가 늦게 도는 것의 대가:** 1단계 산출물은 09:0x 시각의 지표·선발이다 — 정상일의 08:30 과 다르지만 **가격선은 여전히 2단계의 정규장 체결가**로만 잡힌다(`quoteIsLive`). 매매 안전 축의 변화 0.

### 2.7 반대 방향 (`AW-2`) 의 자리 — **데몬의 기존 시세 응답**

| 후보 | 판정 | 이유 |
|------|------|------|
| 2단계 `build-plan` 의 `QUOTE_NOT_LIVE` 집계 | ❌ | 실제 휴장일에는 **1단계가 먼저 실패**할 개연성이 크다(`regime.asOfDate` 가 오늘이 아님 · 사실 8) → 2단계에 도달하지 못한다. 또 §7 조건으로 먼저 떨어진 후보는 시세를 안 본다(AV §1.1-4) |
| **데몬 `fetchPriceSafe` 성공 응답** | ✅ | 자동 START 는 달력대로 09:05 에 뜨고(1단계 실패와 무관) **보유·관심 종목 시세를 종일** 받는다. 추가 호출 0 |

- 한계: 보유·관심이 둘 다 0이면 관측이 없다 → **판정 불가 = 침묵**(알림 금지 방향 · 잃을 감시도 없다).
- 감시자 v8 과의 관계: 반대 방향 날에는 데몬이 떠 있어 v8(미기동 경보)은 원래 울리지 않는다. `AW-2` 는 v8 을 대체하지 않고 v8 을 고치지도 않는다.

---

## §3. 변경 대상

### `AW-1`
- `engine/calendar.mjs` — `MARKET_OPEN_OVERRIDE_ENV` export · `isListedHoliday` export · `sessionPhaseByClock` export(= `marketPhase` 의 시각 부분 추출 · 경계 리터럴 이동만) · `isTradingDay` 에 오버라이드 1줄. `HOLIDAYS` 무변경 · 주석 `:36-37` 문장 갱신(v8 서술 · `AW` 안전망 언급).
- `scripts/market-open-probe.mjs` — **신규 CLI**(R2).
- `gui/main/marketOpenProbe.ts` — **신규**(R3) · 타이머 1개.
- `gui/main/schedule.ts` — `loadCalendar` 반환에 `isListedHoliday`·`openOverrideEnv` 추가(**`CalendarApi` 타입은 그대로** · 확장 타입 `ProbeCalendarApi` 신설).
- `gui/main/premarket.ts` — `STAGE_TIMES`·`PREMARKET_MAX_MINUTES`·`AUTO_TRIGGER_ENABLED` 에 **`export` 키워드만**(값·로직 무변경 · `G-AH7` 의 정규식은 부분 문자열이라 그대로 초록).
- `gui/main/daemonControl.ts` — `AUTO_START_TIMES`·`AUTO_START_DEFER_DEADLINE_MIN` 에 **`export` 키워드만**.
- `gui/main/index.ts` — `registerMarketOpenProbe(roots)` 1줄(**`registerDaemonControl` 앞** · R3-9).
- `scripts/test-gate.mjs` — `G-AW1` ⓐ~ⓛ.
- `docs/ARCHITECTURE.md` §4 — `4.7 state/market-open-probe-YYYY-MM-DD.json` 1절.

### `AW-2`
- `engine/sessionWatch.mjs` — **신규 순수 모듈**(import 0).
- `engine/daemon.mjs` — `fetchPriceSafe` 성공 분기에 관측 1곳 + 알림.
- `scripts/test-gate.mjs` — `G-AW2` ⓐ~ⓓ.

- ⛔ 두 단계 모두: `engine/kis/*` 무변경 · `scripts/premarket.mjs`·`build-plan.mjs`·`apply-plan.mjs` 무변경 · `schedule.ts::dueTrigger` 무변경 · 렌더러·웹·Supabase·마이그레이션 무변경 · `CLAUDE.md` 인간 관문 문구 무변경.

**마이그레이션: 불필요.** 새 상태 파일 1종은 **부재 = 오버라이드 없음**(오늘의 동작)이고 기존 파일의 키를 바꾸지 않는다. 드라이런 파티션 없음(시장 사실 — 팩터 스냅샷과 같은 축).

---

## §4. 규칙 — `AW-1`

**R1 — `engine/calendar.mjs`.**
1. `export const MARKET_OPEN_OVERRIDE_ENV = 'STOCK_MARKET_OPEN_OVERRIDE'` — 이 문자열 리터럴은 **리포 코드 전역 1곳**.
2. 내부 `openOverrideDate()`: `typeof process !== 'undefined'` 이고 값이 문자열이며 `/^\d{4}-\d{2}-\d{2}$/` 에 **정확히** 맞으면 그 값, 아니면 `null`. ⛔ trim·정규화 금지(손상은 무효로 둔다).
3. `isTradingDay(date)`: ① 주말 → `false` ② `HOLIDAYS.has(iso) && iso !== openOverrideDate()` → `false` ③ `true`. ⛔ ①과 ②의 순서를 바꾸지 마라.
4. `export function sessionPhaseByClock(date)` — 기존 `marketPhase` 의 `t < 830`… 분기를 그대로 옮긴다. `marketPhase(date) = isTradingDay(date) ? sessionPhaseByClock(date) : 'HOLIDAY'`. 경계 리터럴은 이 함수 **1곳**.
5. `export function isListedHoliday(date)` = 평일 && `HOLIDAYS.has(iso)` — **오버라이드를 보지 않는다**(확인 대상 날짜의 원천).
6. ⛔ `node:fs`·`fetch`·import 추가 금지. `process.env` 참조는 `openOverrideDate` 안 **1곳**.

**R2 — `scripts/market-open-probe.mjs` (확인 CLI · 알림 없음 · 락 없음).** 판정 순서(⛔ 바꾸지 마라):
1. `today = kstParts().isoDate`.
2. `sessionPhaseByClock(now) !== 'REGULAR'` → 마커 `{ verdict: 'NOT_IN_SESSION' }` · **KIS 0 · 기록 0** · exit 0.
3. `runningDaemonPid()`(소유자 `engine/daemonPid.mjs`) 가 살아 있으면 → `{ verdict: 'SKIPPED_DAEMON' }` · KIS 0 · 기록 0 · exit 0. (rate limiter 가 프로세스 스코프라 겹치지 않는다 — 캔들 수집과 같은 규약.)
4. `getPrice(PROBE_TICKER)` **1회**(`const PROBE_TICKER = '005930'` · 이 파일 1곳). 예외 → `verdict: 'UNKNOWN'`, `error` = 메시지 앞 200자.
5. 성공 → `export function probeVerdict(q) { return quoteIsLive(q) ? 'OPEN' : 'CLOSED' }`(`quoteIsLive` 는 `./build-plan.mjs` 에서 import).
6. 기록: `writeJSON(statePath(\`market-open-probe-${today}.json\`), { date, checkedAt, ticker, verdict, open, error })`(4·5 의 경우만 · `open` 은 `q?.open ?? null`). 쓰기 실패 → stderr 1줄 · `recorded: false`(⛔ 판정을 바꾸지 마라).
7. stdout 마지막 줄 `MARKET_OPEN_PROBE {JSON}` — `{ verdict, date, ticker, open, recorded, checkedAt }`. exit 0.
8. 예상 못 한 예외(import 실패 등)는 exit 1 · 마커 없음 → GUI 가 `UNKNOWN` 으로 접는다.
- ⛔ 텔레그램 금지(알림의 소유자는 GUI · R3) · ⛔ `acquireBuildPlanLock` 금지(1건 · 자동 START 지연을 만든다) · ⛔ 달력으로 자기 실행을 거부하지 마라(시계 정규장만 본다 — 그래야 거래일에 실물 검증이 가능하다 · §10) · ⛔ `--date`·`--ticker` 인자 금지.

**R3 — `gui/main/marketOpenProbe.ts`.**
- 상수: `PROBE_TIMES = [STAGE_TIMES[1]]`(import 파생) · `PROBE_POLL_MS = 20_000` · `PROBE_TIMEOUT_MS = 60_000` · 마커 접두 `'MARKET_OPEN_PROBE'`. ⛔ `HH:MM` 리터럴 금지.
- 순수 함수(export · 게이트가 값으로 잰다):
  - `probeSlot(cal, now, fired)` = `dueTrigger({ isTradingDay: cal.isListedHoliday, kstParts: cal.kstParts }, now, fired, PROBE_TIMES)` — **`dueTrigger` 재사용 · `schedule.ts` 무변경**. ⛔ `!cal.isTradingDay` 로 대체하지 마라(주말에 발화하고, 오버라이드 뒤에는 발화하지 않는다).
  - `wakeDecision({ minutesOfDay, autoStartMin, deferDeadlineMin, premarketMaxMin, autoTriggerEnabled })` → 순서대로 ⓪ `!autoTriggerEnabled` → `'AUTO_OFF'` ⓐ `minutesOfDay >= autoStartMin` → `'TOO_LATE'` ⓑ `minutesOfDay + premarketMaxMin > deferDeadlineMin` → `'TOO_LATE'` ⓒ `'WAKE'`. `autoStartMin` 은 `AUTO_START_TIMES[0]` 에서 분으로 파생.
  - `overrideFromRecord(rec, today)` → `rec` 가 객체 · `rec.date === today` · `rec.verdict === 'OPEN'` 이면 `today`, 아니면 `null`.
- `tickMarketOpenProbe(roots, cal, now = new Date(), deps = PROD_DEPS)` — `deps = { run, notify: sendAutoStartNotification, runPremarket }`(인자 주입 · ⛔ 가변 전역 setter 금지). 순서(⛔ 바꾸지 마라):
  0. **재수화:** `overrideFromRecord(기록(today), today)` 가 값이면 `process.env[cal.openOverrideEnv] = today`(멱등). 판독 실패 = `null`.
  1. `key = probeSlot(cal, now, lastProbeFired)` · `null` → `'skipped'`.
  2. `lastProbeFired = key`(**먼저** · idem).
  3. 오늘 기록 파일이 이미 있으면 → `'already-done'`(GUI 재시작 같은 분 · 재조회 금지).
  4. `r = await deps.run(process.execPath, ['--env-file=<data>/.env', '<repo>/scripts/market-open-probe.mjs'], roots.repo, PROBE_TIMEOUT_MS, { ELECTRON_RUN_AS_NODE:'1', STOCK_ROOT: roots.data, TRADING_MODE:'paper', KIS_BASE_URL: BASE_URL_BY_MODE.paper }, { dataRoot: roots.data, name: 'market-open-probe' })` — `runPremarket` 과 **같은 env 규약**.
  5. 마커 파싱(마지막 줄 · JSON 객체 · `verdict` 문자열) 실패 → `'unknown'`. `verdict !== 'OPEN'` → 그 값 반환. **4·5 의 어떤 경우도 알림 0건**(콘솔 1줄만 · 사용자 판정).
  6. **OPEN:** `process.env[cal.openOverrideEnv] = today` → 곧바로 `d = wakeDecision(...)` → `d === 'WAKE'` 면 `brief = deps.runPremarket(roots, cal, null)`. ⛔ **env 대입과 `runPremarket` 호출 사이에 `await` 금지**(같은 동기 구간에서 `running = true` 가 서야 같은 분의 2단계 슬롯이 `busy` 로 떨어진다 · 사실 9).
  7. 경보 1건 `await deps.notify(roots, 경보문(R4-1))`.
  8. `WAKE` 였으면 `res = await brief` — `res.result === 'blocked'` 또는 `'busy'` 또는 (`'failed'` && `res.resultLineSeen !== true`) 이면 **후속 알림 1건**(R4-2). `done`·마커 있는 `failed` 는 **0건**(스크립트가 이미 알렸다 · `T3c` 규약 승계).
  9. 반환 `'open-woken' | 'open-too-late' | 'open-auto-off'`.
- `registerMarketOpenProbe(roots)`: `cal = await loadCalendar(roots.repo)` → **R3-0 재수화를 동기 1회** → `setInterval(() => void tickMarketOpenProbe(roots, cal), PROBE_POLL_MS)`. `index.ts` 에서 **`registerDaemonControl` 보다 먼저** 부른다(재시작 직후 수동 START·장후 패스가 오버라이드 없는 env 로 자식을 띄우는 창을 없앤다 · 사실 20·21).
- ⛔ 이 파일에서 `startDaemon`·`tickAutoStart`·`evaluatePremarketGate` 를 부르지 마라(§2.4 — 같은 문) · ⛔ `engine/kis` import 금지(후보 P).

**R4 — 알림 문구 (확정 · 시각은 상수에서 · ⛔ `HH:MM` 리터럴 금지).**
1. 경보(OPEN · 1건):
   ```
   [자동매매] 🚨 달력 오판 — 오늘(<today>)은 달력상 휴장일인데 장이 열렸습니다
   근거: <ticker> 시가 <open>원 (정규장 체결 확인 · <checkedAt HH:MM> 조회)
   조치: 오늘 하루를 개장일로 취급합니다(자정에 자동 소멸 · GUI 밖 명령줄 실행에는 적용되지 않습니다).
   <WAKE> 장전 브리핑(1·2단계)을 지금 실행합니다. 데몬 자동 START 는 기존 규칙대로 판정되고 결과는 이어지는 알림으로 옵니다.
   <TOO_LATE> 브리핑·데몬 자동 기동 시각이 지났습니다. 지금 데몬이 꺼져 있어 보유 종목 손절 감시가 없습니다 — 데몬 START 는 GUI 에서 수동으로 가능합니다.
   <AUTO_OFF> 브리핑 자동 실행이 꺼져 있어 실행하지 않습니다. 데몬 자동 START 는 기존 규칙대로 판정됩니다.
   engine/calendar.mjs 의 HOLIDAYS 에서 <today> 를 지워야 합니다(다음 실행부터 달력이 바로잡힙니다).
   <recorded=false> ⚠️ 판정 기록을 저장하지 못했습니다 — GUI 를 재시작하면 오늘의 개장 취급이 사라집니다.
   ```
2. 후속(R3-8 · 1건 · 사실만): `[자동매매] 달력 오판일 장전 브리핑 결과: <차단 — BLOCKED_CAUSE 와 같은 사실 문구 | 이미 실행 중 | 스크립트가 결과를 남기지 못하고 종료>` + `오늘 신규 진입은 0건일 수 있습니다. 보유 종목 손절 감시는 데몬 자동 START 결과를 따릅니다.` ⛔ 기동 약속·정지 지시 금지(`premarket.ts:606-613` 규약 승계).

---

## §4B. 규칙 — `AW-2` (반대 방향 · 0건)

**R5 — `engine/sessionWatch.mjs` (순수 · import 0).**
- `export const CLOSED_SUSPECT_MIN_TICKERS = 3`.
- `export function createSessionWatch()` → `{ observe(ticker, open, { phase, isoDate, listedHoliday }) }` — 반환 `'ALERT' | null`. 규칙(⛔ 순서 바꾸지 마라):
  1. `isoDate` 가 내부 날짜와 다르면 상태 리셋(날짜 갱신 · 관측 집합 비움 · `resolved=false`).
  2. `resolved` → `null`.
  3. `phase !== 'REGULAR'` → `null`(동시호가·장외 시세는 원래 시가 0).
  4. `listedHoliday === true` → `resolved = true` · `null`(오버라이드 날 = 이미 `AW-1` 이 OPEN 으로 확인한 날).
  5. `open > 0` → `resolved = true`(LIVE 확정 · 그날 관측 종료) · `null`.
  6. 그 밖(`0`·`null`·비유한) → 관측 집합에 `ticker` 추가 · 크기 `>= CLOSED_SUSPECT_MIN_TICKERS` 면 `resolved = true` · `'ALERT'`. 아니면 `null`.
- ⛔ 종목 1건으로 단정 금지(집합 · **서로 다른** 종목 3개) · 한 종목이라도 `open > 0` 이면 그날은 LIVE 다.

**R6 — `engine/daemon.mjs`.**
1. 모듈 수준 `const sessionWatch = createSessionWatch()`.
2. `fetchPriceSafe` 의 **성공 분기(`q.price != null` 확인 뒤)** 에서 `sessionWatch.observe(ticker, q.open, { phase: marketPhase(), isoDate: kstParts().isoDate, listedHoliday: isListedHoliday() })`.
3. `'ALERT'` 이면 `log(...)` 1줄(= **기록** · 로컬 데몬 로그) + `notifySafe(...)` 1건:
   `⚠️ 달력 점검 — 오늘(<isoDate>)은 달력상 개장일인데 정규장 시간에 조회한 <N>종목의 시가가 전부 0입니다. 임시공휴일·휴장일 누락일 수 있습니다. 매매 판정은 바뀌지 않습니다(시가가 없으면 신규 진입도 없습니다). 휴장이 맞다면 engine/calendar.mjs 의 HOLIDAYS 에 추가하십시오.`
4. ⛔ **반환값으로 어떤 분기도 바꾸지 마라** — `continue`·`return`·진입 동결·청산 금지(`quoteIsLive`·데이터 부재가 이미 막는다 · 이중 차단 금지). ⛔ 새 KIS 호출 금지.

---

## §5. 불변식

1. **`STOCK_MARKET_OPEN_OVERRIDE` 부재 시 `isTradingDay`·`marketPhase` 의 출력은 오늘과 한 값도 다르지 않다**(`G-AW1 ⓐ` 가 2026 전일을 잰다).
2. **오버라이드는 휴장 → 개장 한 방향 · 오늘 하루 · 평일만.** 휴장을 만들 수 없고 주말을 열 수 없다.
3. **달력의 원천은 `HOLIDAYS` 상수 하나로 남는다** — 오버라이드는 **실측 1건의 결과**만 싣고, 날짜 목록·설정·UI 로 넓어지지 않는다.
4. **KIS 추가 호출: 달력 휴장 평일 1일 최대 1건(`AW-1`) · 그 밖 0건.** 주말·거래일·데몬 가동 중·시계 정규장 밖 = 0건.
5. **CLOSED·UNKNOWN·SKIPPED·NOT_IN_SESSION 은 알림 0건.** OPEN 은 경보 1건 + (기동한 경우) 조건부 후속 최대 1건.
6. **데몬 기동 호출은 기존 09:05 슬롯 하나뿐이다** — `AW` 코드는 `startDaemon` 을 부르지 않는다.
7. **아침 순서 불변:** 2단계 → 자동 START → 지연 상한. 자동 START 를 앞당기지 않는다.
8. **`AW-2` 는 매매 판정을 바꾸지 않는다** — 기록·알림뿐.
9. **`gui/main` 은 KIS 에 닿지 않는다** — 확인은 CLI spawn 으로만.

---

## §6. 백로그 ⛔ 조항 승계 + 이 스펙이 더한 것

**승계:**
- ⛔ `engine/calendar.mjs` 를 외부 API 의존으로 바꾸지 마라 — 오버라이드는 **프로세스 env** 이고 네트워크·파일 0(§2.5).
- ⛔ 연초 갱신 절차를 없애지 마라 — `AW` 는 **사후 안전망**이다. 경보는 `HOLIDAYS` 수정을 요구한다(R4-1).
- ⛔ 반대 방향 판정으로 매매를 막지 마라(이중 차단 금지 · R6-4).
- ⛔ 종목 1건으로 단정하지 마라 — **반대 방향**에 적용(R5). 정방향 1건은 §2.2 비대칭 근거로 사용자 판정 그대로.
- ⛔ 대표 종목을 후보 목록에서 고르지 마라(고정 `005930`).
- ⛔ 지연 개장일 목록을 만들지 마라(`AG` §8-3) — 오버라이드는 **목록이 아니다**(값 1개 · 그날만).
- ⛔ 무의미 알림 금지 — 정상 휴장은 조용히.
- 🔄 뒤집힌 2건(판정 이력 · 헤더): *"자동 진입까지 열지 마라"* · *"반대 방향은 범위 밖"*.

**신규:**
- ⛔ 오버라이드를 날짜 목록·설정 키·화면 토글·명령줄 인자로 넓히지 마라.
- ⛔ `isTradingDay` 에서 주말 검사를 오버라이드 뒤로 옮기지 마라.
- ⛔ `calendar.mjs` 가 판정 기록 파일을 읽게 하지 마라.
- ⛔ 확인 타이머에 창·소급·재시도를 붙이지 마라(`dueTrigger` 계약 · 분 단위 1회).
- ⛔ `probeSlot` 의 휴장 술어를 `!isTradingDay` 로 바꾸지 마라.
- ⛔ `marketOpenProbe.ts` 에서 `startDaemon`·`tickAutoStart` 를 부르지 마라.
- ⛔ OPEN 분기에서 env 대입과 `runPremarket` 사이에 `await` 를 넣지 마라.
- ⛔ `quoteIsLive` 사본 금지(import) · ⛔ CLI 에서 텔레그램 금지 · ⛔ `HH:MM` 리터럴 신설 금지.
- ⛔ 자식 spawn env 에서 `...process.env` 를 빼지 마라(오버라이드 전달 경로 · 빠지면 **기동했는데 감시 0**).

---

## §7. 게이트

> 소스 단언 + 값 단언(CLAUDE.md 게이트 규약) · 역주입은 **exit code 로만** · 함수 경계 구분자는 진짜 줄바꿈 또는 앵커 문자열(CRLF 가능 파일은 정규식 · 메모리 노트).
> 값 단언에서 `process.env` 를 만지는 테스트는 **try/finally 로 원복**한다(다음 테스트로 새면 달력 단언이 헛초록·헛빨강이 된다).

### `G-AW1 ★ 달력 오판은 실측 1건으로만 · 그날만 · 같은 문으로` (ⓐ~ⓛ)

| 항목 | 재는 것 | 역주입 (**exit code**) |
|------|--------|-----------------------|
| **ⓐ 무변경(env 부재)** | env 삭제 상태에서 2026-01-01~12-31 매일 KST 12:00: `isTradingDay(d) === (평일 && !isListedHoliday(d))` · `isListedHoliday(2026-09-28)=false` · `(2026-10-05)=true` · `(2026-10-03 토)=false` · 거래일·휴장일 각 1일의 08:29/08:30/08:59/09:00/15:19/15:20/15:29/15:30 에서 `marketPhase === (isTradingDay ? sessionPhaseByClock : 'HOLIDAY')` | `isListedHoliday` 의 주말 검사 삭제 → 빨강 |
| **ⓑ 오버라이드 값** | env=`2026-10-05`: `isTradingDay(10-05)=true` · `(10-09)=false` · `isListedHoliday(10-05)=true` · `marketPhase(10-05 10:00 KST)='REGULAR'` · env=`2026-10-03` → `isTradingDay(10-03)=false` · env ∈ {`''`,`'true'`,`'2026-10-5'`,`' 2026-10-05'`} → `isTradingDay(10-05)=false` | 주말 검사를 오버라이드 뒤로 → 빨강 · 정규식을 `startsWith` 로 → 빨강 |
| **ⓒ 달력 순수성 · 이름 1곳** | `calendar.mjs` 에 `node:fs`·`fetch(`·`readFileSync` 0건 · `process.env` 1건 · 리터럴 `STOCK_MARKET_OPEN_OVERRIDE` 가 `engine`·`scripts`(test-gate 제외)·`gui/main` 전역 **1건**(calendar.mjs) | `marketOpenProbe.ts` 에 리터럴을 직접 쓰면 빨강 |
| **ⓓ CLI 순서·호출 수** | `market-open-probe.mjs` 에서 `sessionPhaseByClock(` < `runningDaemonPid(` < `getPrice(` 위치 · `getPrice(` 1건 · `quoteIsLive` 가 `./build-plan.mjs` import · `\.open\s*>` 0건(사본) · `sendText`·`notify` 0건 · `acquireBuildPlanLock` 0건 · `PROBE_TICKER = '005930'` 1건 | `getPrice` 를 pid 검사 앞으로 → 빨강 |
| **ⓔ CLI 판정 값** | `probeVerdict({open:71000})='OPEN'` · `{open:0}` · `{open:null}` · `null` · `{open:NaN}` → `'CLOSED'` | `probeVerdict` 를 `q.open >= 0` 사본으로 → 빨강 |
| **ⓕ 확인 슬롯 값** (`gui/dist/main/marketOpenProbe.js`) | 실제 달력으로 `probeSlot`: 10-05 09:03 → `'2026-10-05 09:03'` · 09:02·09:04 → null · 10-06 09:03(거래일) → null · 10-03 09:03(토) → null · 같은 키 fired → null · env=`2026-10-05` 설정 후에도 10-05 09:03 → 키(오버라이드 무관) · 소스에 `/\b\d{1,2}:\d{2}\b/` 0건 · `STAGE_TIMES[1]` 1건 | `cal.isListedHoliday` 를 `(d) => !cal.isTradingDay(d)` 로 → 토요일 발화로 빨강 |
| **ⓖ 기동 판정 값** | `wakeDecision`(실제 상수 주입): 09:03·on → `WAKE` · 09:04·on → `WAKE` · 09:05·on → `TOO_LATE` · 09:03·off → `AUTO_OFF` · `premarketMaxMin` 을 크게 준 합성 입력 → `TOO_LATE` | ⓐ 의 `>=` 를 `>` 로 → 09:05 가 `WAKE` 라 빨강 |
| **ⓗ 같은 문** | `marketOpenProbe.ts` 에 `startDaemon`·`daemon:start`·`tickAutoStart`·`autoStartDeferredKey`·`evaluatePremarketGate`·`engine/kis` 0건 · `runPremarket(` 1건(인자 `null`) · `daemonControl.ts` 의 `startDaemon` spawn env 구간과 `childProc.ts::run` env 에 `...process.env` 각 1건 | `startDaemon` import → 빨강 · 데몬 spawn env 의 `...process.env` 삭제 → 빨강 |
| **ⓘ 동기 구간** | OPEN 분기에서 `process.env[` 대입 위치 < `runPremarket(` 위치 · 두 위치 사이 부분 문자열에 `await` 0건 | 사이에 `await deps.notify(...)` 를 넣으면 빨강 |
| **ⓙ 알림 규약 (값 · deps 주입)** | 임시 데이터 루트 · now=10-05 09:03 · stub `run` 이 마커 `CLOSED`/`UNKNOWN`/깨진 줄/exit 1 을 주면 `notify` 0회·`runPremarket` 0회·env 미설정 · `OPEN` 이면 `notify` 1회·`runPremarket` 1회·env=`2026-10-05` · now=09:05 + `OPEN` 이면 `notify` 1회·`runPremarket` 0회·env 설정 · stub `runPremarket` 이 `done` → 후속 0 · `blocked` → 후속 1 | `CLOSED` 에도 알림 → 빨강 · OPEN 에서 env 대입 삭제 → 빨강 |
| **ⓚ 재수화** | `overrideFromRecord`: (OPEN·today) → today · 날짜 불일치 · `CLOSED` · `null` · 배열 · 문자열 → null · 임시 루트에 OPEN 기록 + now=10-05 14:00 → tick `'skipped'` 이고 env 설정됨 | 날짜 비교 삭제 → 빨강 |
| **ⓛ 등록·타이머** | `index.ts` 에서 `registerMarketOpenProbe(` < `registerDaemonControl(` · `marketOpenProbe.ts` 의 `setInterval(` 1건 · **`G-AH7` 무변경으로 초록**(`premarket.ts` 타이머 1) | 등록을 `registerPostmarket` 뒤로 → 빨강 |

### `G-AW2 ★ 반대 방향은 0건 · 집합 · 알림만` (ⓐ~ⓓ)

| 항목 | 재는 것 | 역주입 |
|------|--------|--------|
| **ⓐ 판정 값** | REGULAR 에서 서로 다른 3종목 `open=0` → 세 번째가 `'ALERT'` · 네 번째 `null` · 같은 종목 3회 → `null` · `0,0,>0` → `null` 이고 이후 0 도 `null` · PRE_AUCTION 3종목 0 → `null` · `listedHoliday:true` → `null` · 날짜 변경 시 리셋 후 다시 `'ALERT'` 가능 · `open:null` 은 0 과 같이 센다 | `CLOSED_SUSPECT_MIN_TICKERS` 를 1로 → 빨강 |
| **ⓑ 순수** | `engine/sessionWatch.mjs` 에 `import` 0건 | — |
| **ⓒ 위치** | `sessionWatch.observe(` 가 `daemon.mjs` 에 1건이고 `async function fetchPriceSafe` 구간 안 · 그 구간의 `q?.price == null` 검사 **뒤** | 관측을 검사 앞으로 → 빨강 |
| **ⓓ 매매 무영향** | `'ALERT'` 분기 블록(다음 `}` 까지)에 `continue`·`return`·`break`·`entryFrozen`·`shutdownRequested`·`sell(`·`buy(` 0건 | 블록에 `return null` → 빨강 |

- 기존 게이트 전건 **그대로 초록**(특히 `G-AH7`·후보 P 2건·`G-AV1`·`quoteIsLive` 계열).

---

## §8. 🚨 분할·착수·커밋 시점

> **`AG` 관측 2·3일차 = 2026-09-28(월)·9/29(화)** · 기준 코드 `a4ba279`(`370df29` 기록 · `AG` 스펙 `:883` 문장).
> 🔑 **달력 휴장 평일의 다음 날짜는 10/5(월)이다**(9/25 이후 2026 목록: 10/5 · 10/9 · 12/25 · 12/31). 관측이 끝난 뒤 **9/30~10/2 에 커밋해도 첫 발동일(10/5)을 잡는다** → **9/27 을 놓쳐도 보호 손실은 0**이다.

**판정: 둘로 쪼갠다 — 순서는 정방향 먼저.**

| 단계 | 범위 | 커밋 시점 |
|------|------|-----------|
| **`AW-1`** | §4 R1~R4 · `G-AW1` ⓐ~ⓛ · ARCHITECTURE §4.7 | **9/27(일)까지 시도 허용** — 조건: ① §1.1 `P1` 실측 참 ② 리뷰 차단 0 ③ `G-AW1 ⓐ` 초록(거래일 무변경 증명). 하나라도 못 채우면 **관측 종료 뒤 9/30~10/2**. ⚠️ **기획자 권고는 후자다** — 서두를 이득이 0 이고(위 🔑), 관측 기준 코드가 한 번 더 바뀐다 |
| **`AW-2`** | §4B R5~R6 · `G-AW2` | **`AG` 관측 종료 뒤.** 관측일에도 매 tick 도는 **데몬 `fetchPriceSafe`** 를 건드린다 |

- **사용자 예시(반대 방향 0건 먼저)와 순서를 뒤집은 근거:** 반대 방향은 "0건" 이라 싸 보이지만 **관측 대상 경로(데몬)** 를 바꾼다. 정방향은 거래일에 **확인 타이머가 첫 줄에서 `skipped`** 이고 달력은 env 부재 시 동치(`G-AW1 ⓐ`)라 관측일 동작이 바뀌지 않는다. 그리고 첫 적용일이 먼저 오는 쪽(10/5)이 정방향이다.
- `AW-1` 을 9/27 이전에 커밋하면 **별도 docs 커밋**으로 `AG` §8-3 `:883` 문장 체인 끝에 `→ AW-1 <해시>(달력 휴장 평일 09:03 개장 확인 · 거래일 경로 무변경 · 아침 타이머 순서 무변경)` 를 붙인다. 관측 뒤 커밋이면 그 문장을 고치지 않는다.
- 크기: `AW-1` **S+**(CLI 1 · GUI 모듈 1 · 달력 3함수 · 게이트 12) · `AW-2` **XS**.

---

## §9. 비범위 (⛔)

- ⛔ 감시자 v8 수정 — §1.2-1 이 확인되면 **백로그 신규 후보**로 등록한다(이 스펙에서 SQL 을 고치지 않는다 · `AN` 과 같은 파일이라 그쪽과 묶어 판정).
- ⛔ `HOLIDAYS` 자동 수정(파일 쓰기) · 외부 휴장일 API.
- ⛔ 확인 시각 이후에 켠 GUI 의 소급 확인(§12-3).
- ⛔ 지연 개장일(예: 수능일 10:00 개장) 처리 — `AG` §8-3 확정.
- ⛔ 렌더러 표시(배지·배너) — 텔레그램과 기존 자동 START 배지로 충분하다(요청되지 않았다). 웹 무변경.
- ⛔ 명령줄 경로의 오버라이드(§2.5 마지막 항).
- ⛔ 반대 방향 날의 장후 `holdingDays` +1 보정 — 목록 누락 임시공휴일의 기존 동작이고 경보가 원인(목록)을 가리킨다.

---

## §10. 검증 방법

### `AW-1`
1. **§1.1 `P1` 실측(착수 전 · 오늘 9/25)** — 결과를 §1.1 에 기록. 거짓이면 여기서 멈춘다.
2. `npm --prefix gui run build:main` · `build:renderer` · `npx tsc --noEmit`(gui) — 0 오류.
3. `node scripts/test-gate.mjs` — `G-AW1` ⓐ~ⓛ + 기존 전건 초록 · **역주입 12종** exit code 로 빨강 확인 후 원복.
4. **CLI 실물 (KIS 1건 · 거래일 · 관측일 제외 · 9/30~10/2 중 하루 09:00~09:02 · 데몬 자동 START 전):** `STOCK_ROOT=<임시 폴더>` 로 `node --env-file=.env scripts/market-open-probe.mjs` → 마커 `OPEN` · 임시 폴더에 기록 파일 · 텔레그램 0건. (9/27 이전 커밋을 노리면 이 항목은 **9/25 의 휴장일 실행 → `CLOSED` + 기록**으로 대체하고, `OPEN` 실물은 관측 뒤 거래일에 채운다.) ⛔ 실제 데이터 루트로 돌리지 마라(기록 파일은 무해하지만 검증과 운영 기록이 섞인다).
5. **첫 실발동 10/5(월 · 달력 휴장):** GUI 를 09:03 전에 띄워 둔다 → `state/market-open-probe-2026-10-05.json` = `CLOSED`(또는 `UNKNOWN`) · 텔레그램 0건 · 브리핑 로그·데몬 없음 · `logs/market-open-probe-<날짜>.log` 1회분.
6. **OPEN 전 경로(기동 포함) — 실물 미재현, 게이트 ⓙ 로 갈음하고 기록한다.** 실제 오판일 없이 재현하려면 달력을 고치거나 실데이터 루트에서 브리핑을 돌려야 한다(⛔ 둘 다 하지 마라 — `apply-plan` 이 실 계획을 저장한다 · CLAUDE.md 함정).

### `AW-2`
7. `G-AW2` ⓐ~ⓓ + 역주입 3종.
8. 실물: 관측 뒤 첫 거래일 데몬 로그에 `[AW]` 줄 **0건**(LIVE 즉시 확정) · 텔레그램 0건. `ALERT` 경로는 실물 미재현(임시공휴일 필요) — 게이트로 갈음.

---

## §11. 배정

| 작업 | 담당 |
|------|------|
| §1.1 `P1` 실측(KIS 1~2건) · 결과 기록 | `trading-engineer` (착수 첫 작업 · 거짓이면 즉시 기획자 복귀) |
| `AW-1`: `calendar.mjs`(R1) · `market-open-probe.mjs`(R2) · ARCHITECTURE §4.7 | `trading-engineer` |
| `AW-1`: `marketOpenProbe.ts`(R3·R4) · `schedule.ts` 반환 확장 · `export` 키워드 3+2 · `index.ts` 1줄 | `trading-engineer` (기동 판정·동기 구간이 본체라 엔지니어 소유 · 렌더러 변경 0 → `dashboard-designer` 배정 없음) |
| `AW-1`: `G-AW1` ⓐ~ⓛ + 역주입 | `trading-engineer` |
| `AW-2`: `sessionWatch.mjs`(R5) · `daemon.mjs`(R6) · `G-AW2` | `trading-engineer` |
| 리뷰 (`guess:` P1·미지의 긍정 접힘 · `race:` env↔runPremarket 동기 구간 · `idem:` 확인 1회·재수화 · `stoploss:` 기동했는데 HOLIDAY 로 남는 경로 · `ratelimit:` 데몬 가동 중 확인 · `live:` 같은 문 · `bug:` 주말 개방) | `code-reviewer` (단계마다 · `AW-2` 는 `engine/daemon.mjs` 라 필수) |
| 커밋 `AW-1` · `AW-2` 각 1건 · (조건부) `AG` `:883` docs 커밋 · §1.1 결과의 `AG` 사실 12 보강 docs 커밋 | `git-release-manager` (사용자 요청 시) |

---

## §12. 종결 조건 · 열린 질문

**종결:** `AW-1` — `P1` 참 기록 · 구현 · ⓐ~ⓛ · 역주입 · 리뷰 차단 0 · §10-4 · §10-5(10/5 실발동 `CLOSED` 확인) / `AW-2` — 구현 · ⓐ~ⓓ · 역주입 · 리뷰 차단 0 · §10-8. **둘 다 끝난 뒤에만** 백로그 `## 후보 AW` 절 삭제 · 이 파일 `docs/archive/` 이동 · `docs/STATUS.md` 이력. 한쪽만 끝났으면 상태 헤더에 `AW-1 완료 (<해시>) · AW-2 대기` 만 적는다(⛔ 구현 전 아카이브 금지 — 2026-08-31 실패 사례). 종결 시 `CLAUDE.md` 헤더에 ⛔ 1줄 후보: *"오버라이드를 목록·설정으로 넓히지 마라 · 주말 검사를 뒤로 옮기지 마라 · 확인 CLI 를 KIS 직접 호출로 GUI 에 옮기지 마라"* (인간 관문 문구는 `AI` 종결 때 — §2.4-4).

**열린 질문:**
1. 🚨 **(차단) `P1` 실측** — §1.1. 오늘(9/25)이 10/5 이전 마지막 달력 휴장 평일이다.
2. **(비차단 · 사용자)** 9/24(목)·9/25(금) 09:15 이후 **감시자 "데몬 미기동" 텔레그램을 받았는가**(실보유가 있었다면). 받았다면 §1.2-1 확정 → v8 평일 휴장 오경보를 백로그 후보로 등록(`AN` 과 묶음).
3. **(비차단 · 기본값 = 수용)** 확인 시각(09:03) 뒤에 GUI 를 켠 오판일은 확인하지 않는다(소급 없음). 늦게 켠 날도 **알림만** 받고 싶으면 창(예: 09:03~14:00 · 알림만 · 기동 없음)을 별도 판정으로 연다.

> 투자 자문 아님 — 모의투자 도구의 휴장일 판정 안전망 스펙이다. 모의투자 성과는 실거래를 보장하지 않는다.
