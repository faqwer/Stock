# 스펙: 후보 `AW` — 폐장일 오판을 **스스로 잡는다** (달력 휴장 평일에 거래량 변화로 개장 확인 · 오판 시 그날만 개장 취급 + 자동 기동 · 반대 방향 0건 경보)

- **상태:** ✅ **종결 (2026-10-14 · 사용자 판정 ③-1)** — 마지막 남은 §10-5(개장일 `volume` 증가)는 **`AW-2` 데몬 로그 증거로 갈음**했다: 10/1~10/8 개장 6거래일 데몬 로그 `[AW]` 0건 = 데몬의 `engine/sessionWatch.mjs` 가 **같은 `volumeVerdict`·같은 120초**(`VOLUME_CHANGE_INTERVAL_MS`)로 첫 2분 쌍에서 거래량 증가(LIVE)를 확인했다는 뜻이다(`scripts/market-open-probe.mjs` 가 같은 함수·상수를 import). 아래는 종결 전 기록이다. / 🟡 **`AW-1` 완료 (`0a191f1` · 2026-09-25) · `AW-2` 구현 (`f691f23` · 2026-09-29)** — ✅ **§10-6 통과**(10/5 `CLOSED` · 2026-10-08 desktop 확인) · ✅ **§10-9 통과**(데몬 로그 10/1~10/8 `[AW]` 0건) · ⏳ 남은 확인: **§10-5 개장일 `volume` 증가 실측 — 미측정**(9/30~10/2 창을 놓쳤다 · ⚠️ `BG-3` 이후 자동 START 가 08:55 라 *"09:00~09:02 · 데몬 자동 START 전"* 조건이 성립하지 않는다 — 시점 재판정 필요) (2회차 개정 · 2026-09-25) 전제 `P1` 은 **실측으로 닫혔다(거짓)** → 판별자를 **거래량 변화**로 교체했다(§1.1 · 사용자 판정 1′).
- **출처:** 백로그 `## 후보 AW`(2026-09-23 사용자 제기 · `2026-09-28` 달력 오류 `70f0490` 직후) — ⛔ 조항은 §6 이 승계한다.
- **사용자 판정 (2026-09-25 · 재추론 금지):**
  1. ~~**제0원칙 승인** — 달력 휴장 평일 시세 조회 증가(1건/일 · `open > 0`)~~ → **1′. (같은 날 개정) 판별 방식 A — 거래량 변화.** 확인 시각에 대표 종목 1건 조회 → 일정 간격 뒤 재조회 → `volume` 이 **증가**하면 OPEN · **같으면** CLOSED · 어느 한 번이라도 실패·결측이면 **조회 실패(= 조용히 · 기동 안 함)**. **제0원칙 승인 범위를 하루 2건(+토큰) · 연 ~30건으로 갱신한다.**
     🔄 **판정 이력:** 1회차 판별자 `open > 0` 은 §1.1 실측(휴장일 `open` = 직전 거래일 시가)으로 **폐기**됐다.
  2. **오판 발견 시 자동 기동까지 연다** — 실제 개장이 확인되면 텔레그램 경보 + 그날 브리핑(1·2단계) + 데몬 자동 START.
     🔄 **판정 이력:** 백로그는 *"⛔ 이 후보에서 자동 진입까지 열지 마라"* 였다. **2026-09-25 사용자가 뒤집었다.** 인간 관문과의 관계는 §2.4.
  3. **반대 방향(달력=개장 · 실제=휴장)도 포함** — 추가 호출 0건 · 기록·알림만. 🔄 백로그의 *"반대 방향은 범위 밖"* 을 뒤집었다. 판정 축은 1′ 과 같은 **거래량 불변**이다(§4B).
  4. **일정: 9/27(일)까지 커밋 시도** — 못 끝나면 관측 뒤. → §8(**관측 뒤로 밀려도 보호 손실 0** — 다음 달력 휴장 평일은 **10/5**).
- **분할 (§8):** **`AW-1`** 정방향 전부 → **`AW-2`** 반대 방향(데몬). **커밋은 따로.** 사용자 예시와 순서가 반대인 근거는 §8.
- **토큰 영향:** LLM 호출 증감 **+0회/일** (두 거래량 값의 대소 비교가 판정 전부다).
- **비용 영향 (제0원칙 · 승인됨 · 1′ 로 갱신):**
  - `AW-1`: **달력 휴장 평일 1일당 `inquire-price` 2건 + 토큰 발급 0~1건.** 조건: 확인 창(§2.3)에 GUI 가 떠 있고 데몬이 꺼져 있을 때만. 첫 조회가 실패하면 **1건에서 멈춘다.** **2026 목록 기준 연 15일 → 연 최대 30건(+토큰 ≤15건)** · 2026 잔여 **10/5 · 10/9 · 12/25 · 12/31 → 최대 8건**. 주말 0건. (예외: 두 조회 사이에 GUI 를 재시작하면 기록이 없어 창 안에서 한 번 더 확인할 수 있다 — 그날 최대 4건.)
  - 오판이 확인된 날의 브리핑·데몬 호출은 **그날이 실제 거래일이므로 정상 거래일 예산**이다.
  - `AW-2`: **0건**.
  - 유료 인프라·의존성 **0**.

---

## §0. 목적

`engine/calendar.mjs` 의 `HOLIDAYS` 가 틀린 날을 **사람이 우연히 발견하기 전에** 시스템이 발견한다 — 달력이 휴장이라는 평일에는 대표 종목 거래량이 **움직이는지** 2건으로 확인해, 움직이면 **그날 하루만** 개장일로 취급하고 기존 아침 자동화 문으로 브리핑·데몬을 깨운다(`AW-1`). 달력이 개장이라는 날에 거래량이 움직이지 않으면 추가 호출 없이 1회 알린다(`AW-2`).

---

## §1. 사실관계 (코드 확인 · 2026-09-25)

| # | 사실 | 위치 |
|---|------|------|
| 1 | `HOLIDAYS` 는 로컬 상수(2026년 15일 · **전부 평일**). `isTradingDay` = 주말 → false · `HOLIDAYS` → false · 그 밖 true | `engine/calendar.mjs:17-42` · `:69-74` |
| 2 | `marketPhase` 는 `isTradingDay` 를 **맨 앞**에 둔다 → 달력 휴장이면 무조건 `'HOLIDAY'`. 09:00·15:20 등 시각 경계 리터럴은 이 함수 안에만 있다 | `engine/calendar.mjs:77-86` |
| 3 | 🚨 **데몬 tick 은 `HOLIDAY` 면 즉시 return** — 기동해도 손절 감시 0. 15:40 자기 종료도 `isTradingDay()` 일 때만 | `engine/daemon.mjs:584-587` · `:1821-1827` |
| 4 | 데몬 하트비트의 `is_trading_day` 는 **데몬 자신의 `isTradingDay()`**(기동 시 1회 + 매 tick) | `engine/daemon.mjs:600` · `:1730` · `engine/mirror/map.mjs:523-525` |
| 5 | GUI 아침·저녁 트리거 **4개 전부** 달력을 먼저 본다 — `dueTrigger`(`schedule.ts:33`)를 브리핑(`premarket.ts:581`)·자동 START(`daemonControl.ts:1063`)가 쓰고, 장후 패스는 직접 본다(`postmarket.ts:478`) | 좌동 |
| 6 | GUI 의 달력은 `engine/calendar.mjs` 를 **동적 import** 한 것 하나다 | `gui/main/schedule.ts:41-49` · `premarket.ts:655` · `daemonControl.ts:1204` |
| 7 | 🔑 **GUI 가 띄우는 자식은 전부 GUI 의 `process.env` 를 상속한다** — `run()` 은 `{ ...process.env, …, ...extraEnv }`, `startDaemon` 도 `{ ...process.env, … }` | `gui/main/childProc.ts:137-139` · `gui/main/daemonControl.ts:615-628` |
| 8 | `premarket.mjs` 첫머리 = 데몬 가드 · 인자 없는 전체 실행 = **같은 프로세스에서 1단계 → 2단계 순차** · 1단계는 `regime.json.asOfDate === 오늘` 을 요구한다 | `scripts/premarket.mjs:397-400` · `:404-409` · `:224-227` |
| 9 | `runPremarket(roots, cal, stage)` — AH 게이트 재판정 후 **첫 `await` 전에 동기적으로** `running = true`. `stage = null` = 전체 실행 · 타임아웃 10분 = `PREMARKET_MAX_MINUTES` | `gui/main/premarket.ts:447-465` · `:39-41` |
| 10 | `STAGE_TIMES = ['08:30','09:03']` · `AUTO_TRIGGER_ENABLED = true` · `timePassed(cal, now, hhmm)` — **셋 다 export 안 됨** | `gui/main/premarket.ts:52` · `:79` · `:340-344` |
| 11 | 자동 START: `AUTO_START_TIMES = ['09:05']` · `premarketRunning()` 이면 **지연**(20초 재시도) · 상한 `AUTO_START_DEFER_DEADLINE_MIN = 9*60+20`(**둘 다 export 안 됨**) | `gui/main/daemonControl.ts:114` · `:142` · `:1095-1107` |
| 12 | `quoteIsLive(q) = q?.open > 0` — 주석 *"휴장일의 시가 값은 미측정"* · `AG` 스펙 *"⛔ 휴장일·지연개장 판정으로 전용하지 마라(… 미측정이다)"* | `scripts/build-plan.mjs:116-124` · `docs/archive/WORK-2026-08-12-premarket-two-stage-trigger.md:199-201`(작성 당시 줄 번호 · 2026-09-29 아카이브) |
| 13 | `getPrice` 는 `acml_vol` → `volume`, `stck_oprc` → `open`(결측·빈 문자열 → `null` · 문자열은 `Number` 변환) · limiter 통과 · 타임아웃 5초 · 실패는 throw | `engine/kis/quote.mjs:14-18` · `:77-116` |
| 14 | `scripts/get-price.mjs` 는 `engine/kis` 를 쓰지 않는 **별도 구현**이고 `volume` 을 출력하지 않는다 → 확인 경로로 쓸 수 없다 | `scripts/get-price.mjs:21-23` |
| 15 | `gui/main` 은 `engine/kis` import·KIS fetch 금지(후보 P 게이트) | `scripts/test-gate.mjs:2445-2470` |
| 16 | `G-AH7` 은 **`premarket.ts` 안의** `setInterval(` 개수 = 1 과 `premarket.mjs` 의 `marketPhase(` 0건을 잰다 | `scripts/test-gate.mjs:11399-11418` |
| 17 | 감시자 v8 은 요일을 SQL 이 직접 보고, 공휴일은 **하트비트에 남은 `is_trading_day`** 에 맡긴다 | `supabase/migrations/0008_watchdog_not_started.sql:138-146` |
| 18 | 텔레그램 발송 훅 `sendAutoStartNotification(roots, text)` 재사용 전례 | `gui/main/premarket.ts:7-10` · `:616` |
| 19 | GUI 등록 순서: `registerDaemonControl` → `registerPremarket` → `registerRollover` → `registerPostmarket` → … | `gui/main/index.ts:205-217` |
| 20 | 장후 패스는 달력 `skipped` 를 **래치 전에** 반환한다 | `gui/main/postmarket.ts:478-483` |
| 21 | `run()` 의 `timeout` 은 **직계 자식만** 죽인다 — 손자(`build-plan`)가 살면 편성 락이 남아 자동 START 가 상한까지 지연될 수 있다(모든 날 공통의 기존 잔여) | `gui/main/childProc.ts:137-142` |
| 22 | 데몬 폴링: 보유 10초 · 관심 60초(`POLL_HOLDING_SEC`·`POLL_WATCH_SEC`) — 같은 종목의 두 응답이 수십 초~수 분 간격으로 쌓인다 | `docs/ARCHITECTURE.md` §5.3 · `engine/daemon.mjs:330` `fetchPriceSafe` |

### 1.1 전제 `P1` — ✅ **닫힘: 거짓 (2026-09-25 추석 · 실측)**

**`P1`(1회차): "달력 휴장 평일에 `stck_oprc` 는 0이다" → 거짓.** `engine/kis/quote.mjs::getPrice` 원시 필드(모의 서버):

| 시각 (KST) | 005930 | 000660 | 035420 |
|-----------|--------|--------|--------|
| 01:16:19 | open 284500 · price 286500 · volume 20864376 | open 1899000 · volume 2947714 | open 201000 · volume 1148820 |
| 10:01:46 | **타임아웃 5000ms** | **타임아웃** | **타임아웃** |
| 10:03:31 (정규장 시각) | **01:16 과 전 필드 동일**(open·price·high·low·volume) | 동일 | 동일 |

- **해석:** 휴장일 시세는 **마지막 거래일(9/23) 값이 종일 유지된다.** 거래일은 장전(08:35·08:50)에 `open=0` 으로 초기화되고(`AG` T0 24관측) 휴장일은 초기화되지 않는 것으로 보인다(휴장일 08:35 는 미측정).
- **결론 1 — `open > 0` 은 휴장일을 개장으로 오판한다.** 1회차 판별자 폐기.
- **결론 2 — 휴장일 쪽 등식은 실측됐다.** 9시간 간격에서 `volume` 이 **한 자리도 변하지 않았다** → *"같으면 CLOSED"* 의 근거(사용자 판정 1′).
- **결론 3 — 조회 실패 경로가 실제로 난다.** 휴장일 모의 서버는 응답이 불안정하다(3종목 전부 5초 타임아웃). 실패 = 조용히 · 기동 안 함이 **평상시 결과**가 될 수 있다 — 설계가 이미 그 방향이다.
- **남은 미측정 (비차단):** **개장일 정규장에서 모의 서버의 `volume` 이 간격 안에 증가하는가.** 틀리면 오판일에 **거짓 CLOSED = 조용히 안 깨움**이고, 이는 **지금 동작과 같다**(악화 0). 그래서 커밋을 막지 않고 §10-4 실물로 채운다.
- **`AG` 문장 보강(별도 docs 커밋):** 사실 12 의 `AG` ⛔ 뒤에 *"2026-09-25 실측: 휴장일 `stck_oprc` = 직전 거래일 시가(>0) — 휴장일 판정에 쓰면 **개장으로 오판한다**"* 를 붙인다. ⛔ 조항은 지우지 않는다(지연개장 축은 여전히 미측정이다).

### 1.2 백로그와 달라진 사실 (정정)

1. 🚨 **백로그 *"`quoteIsLive` 가 휴장일 시세를 전부 거부한다 — 안전 축에서는 사용자 전제가 맞다"*(`## 후보 AW` · *판별력* 절)는 거짓이다(§1.1).** 달력에 없는 **임시공휴일**(반대 방향)에 2단계가 돌면 **9/23 시세가 라이브로 통과한다.** 지금 그날의 계획을 막는 것은 `quoteIsLive` 가 아니라 **1단계의 `regime.asOfDate === 오늘` 검사**(사실 8) — 지수 지표도 초기화되지 않는다면 그 검사가 막겠지만 **휴장일 지수 API 의 `asOf` 는 미측정**이다. 이 스펙은 이 축을 고치지 않는다(`AW-2` 는 알림만) — **백로그 신규 후보로 등록**한다(§9 · §12-4). ⛔ 그 수정을 `quoteIsLive` 에 거래량 축을 더해서 하지 마라(CLAUDE.md `AG` 조항 · 다른 축이다).
2. ⚠️ **"감시자 v8 도 같은 달력을 보므로 아무도 알리지 않는다"(백로그 · `calendar.mjs:36-37`)는 코드상 성립하지 않을 가능성이 크다.** v8 이 읽는 `is_trading_day` 는 **데몬이 마지막으로 심은 값**(사실 4·17)이라 달력 휴장일에는 **직전 거래일의 `true`** 로 남는다 → 평일 · 09:15 이후 · 실보유 > 0 이면 **모든 달력 휴장 평일에** "데몬 미기동" 이 나간다(오판일·정상 휴장일 구분 불가). **실물 확인 필요**(§12-2).
3. 백로그의 *"깨어나는 경로 — 클라우드 감시자가 구조적으로 맞을 수 있다"* → **기각**(§2.1).

---

## §2. 판정

### 2.1 깨어나는 경로 — **GUI 타이머 (달력 우회)**

| 후보 | 판정 | 이유 |
|------|------|------|
| **클라우드 감시자** | ❌ 기각 | **KIS 앱키는 로컬 `.env` 를 벗어나지 않는다**(확정 설계 · 2026-08-10). 감시자는 시세를 조회할 수 없고 *"평일인가"* 만 안다. 제3자 시세 소스는 외부 의존 + 비용(제0원칙) + 판별자 신규 실측 |
| 데몬 | ❌ 기각 | 그날 데몬은 안 뜬다(사실 5) |
| **GUI 타이머** | ✅ 채택 | 아침 타이머의 주인이 이미 GUI 다. 자식 env 상속(사실 7)으로 오버라이드를 브리핑·데몬·장후 패스에 **한 번에** 전달하는 유일한 자리다 |

- ⚠️ **GUI 가 꺼져 있으면 아무것도 돌지 않는다.** 완화: `AS`(로그인 자동 실행 · 종결) · `AY`(절전 방지 · 미착수).
- ⚠️ **확인 창(§2.3) 뒤에 GUI 를 켰으면 그날은 확인하지 않는다**(소급 없음 · §12-3).

### 2.2 판별자 — **대표 종목 1건 · 누적거래량 변화 · 간격 2분**

- 대표 종목 **`005930` 고정 1건**(상수 1곳 · CLI). ⛔ 후보 목록에서 고르지 마라.
- 판정 함수 **`volumeVerdict(v1, v2)`** — `engine/sessionWatch.mjs` 에 두고 **CLI(`AW-1`)와 데몬(`AW-2`)이 같은 함수를 import** 한다(원천 1곳):
  1. `v1`·`v2` 중 하나라도 `typeof !== 'number'` · 비유한 · 음수 → **`'UNKNOWN'`**
  2. `v2 > v1` → **`'OPEN'`**
  3. `v2 === v1` → **`'CLOSED'`**
  4. `v2 < v1` → **`'UNKNOWN'`**(누적값이 줄 수 없다 — 이상 응답을 어느 쪽으로도 접지 않는다)
  - ⛔ `|| 0`·`Number(v) || 0`·`?? 0` 세탁 금지 — `(null, 100)` 이 OPEN 이 되면 **실패가 기동을 만든다**.
- **간격 `VOLUME_CHANGE_INTERVAL_MS = 120_000`(2분)** — `engine/sessionWatch.mjs` 상수 1곳(시각이 아니라 **기간**이다).
  - **왜 2분인가:** ① 휴장일 등식은 **9시간 간격**에서 실측됐으므로 간격 길이는 CLOSED 판정의 신뢰도에 무관하다. ② 개장일 `005930` 은 정규장에서 초 단위로 체결되므로 짧아도 되지만, **모의 서버 시세의 갱신 지연은 미측정**이다(§1.1 잔여) — 1분보다 2분이 거짓 CLOSED 에 대한 여유가 크다. ③ 상한 쪽 제약은 §2.6 이 계산한다(2분이면 09:03 전에 판정이 끝나 **09:05 슬롯과 경합이 없다**; 3분이면 창 끝에서 09:05 를 넘을 수 있다).
- **정방향이 1건으로 충분한 이유(반대 방향과의 비대칭):** 거짓 OPEN 은 *"닫힌 날에 거래량이 늘어난 종목"* 이 있어야 생기는데 휴장일 응답은 **동결**이다(§1.1 결론 2). 1건이 틀리는 방향은 *"열린 날 그 종목만 거래정지 → 거래량 불변"* = **거짓 CLOSED = 조용히 안 깨움**이고 대가는 **오늘의 동작과 같다**(악화 0). 반대 방향은 한 종목의 거래정지가 **거짓 경보**를 만들므로 집합 판정이 필요하다(§4B).
- **실패(`UNKNOWN`)는 조용히 · 기동 안 함** — 자동 기동 쪽에서 **"안 깨움"** 방향이고, 깨우지 않은 날의 결과는 지금 동작과 같으므로 **새 위험을 만들지 않는다**(확인).
- ⛔ `quoteIsLive`·`open` 을 이 판정에 쓰지 마라(§1.1 결론 1). ⛔ 거꾸로 **`quoteIsLive` 에 `volume` 축을 더하지도 마라** — CLAUDE.md `AG` 조항 그대로다. 그 조항이 금지한 것은 **거래량 수준(08:35 의 `acml_vol` 값)** 으로 라이브를 가르는 것이고, 여기서 쓰는 것은 **같은 세션 안 두 시점의 변화량**이다(날짜가 값을 뒤집는 문제와 무관 — 수준이 아니라 차이를 본다). 함수도 파일도 다르다.

### 2.3 확인 창 — **[정규장 개시, `STAGE_TIMES[1]`) · 날짜당 1회 · 새 리터럴 0**

- **시작 = 달력의 정규장 개시.** GUI 는 `sessionPhaseByClock(now) === 'REGULAR'`(R1-4 · 경계 리터럴은 `calendar.mjs` 한 곳)로 연다. `volume` 의 **변화**는 09:00 단일가 체결 뒤에야 개장의 증거가 된다(동시호가 구간은 체결이 없다 · CLAUDE.md `quoteIsLive` 시각 조항과 같은 근거 — *"09:00 이전 시세는 전일 값"*).
- **끝 = `STAGE_TIMES[1]`(09:03 · 2단계 가격 확정 시각)** — 이 시각 **전에만** 시작한다. 판정은 시작 + 2분 뒤에 나오므로 이 끝을 넘겨 시작하면 판정이 09:05 슬롯 이후가 되어 **기동을 못 한다**(R3-7 이 TOO_LATE 로 접는다). 끝을 기존 원천에서 받아 새 리터럴이 0이다.
- 🔄 **1회차와 달라진 점:** 1회차는 확인 시각 = `STAGE_TIMES[1]` 1분이었다(조회 1건이라 수 초면 끝났다). 조회 2건 + 2분 간격이면 **09:03 시작 → 09:05:xx 판정**이 되어 09:05 슬롯(`dueTrigger` 분 단위 정확 일치 · 사실 5)과 **비결정적으로 경합**한다(판정이 09:05 의 어느 20초 폴링보다 먼저 끝나느냐에 달린다). 그래서 시작을 정규장 개시로 당기고 `STAGE_TIMES[1]` 은 **창의 끝**으로 옮겼다.
- 창 판정은 `dueTrigger` 를 쓰지 않는다(분 단위 정확 일치가 아니라 창 · 날짜 래치). ⛔ 창을 `STAGE_TIMES[1]` 뒤로 넓히지 마라(§12-3).
- CLI 는 자기 방어로 **시계상 정규장이 아니면 KIS 를 부르지 않는다**(R2-2).

### 2.4 인간 관문과의 관계 — **"같은 문" 논리는 성립한다 (조건부)**

CLAUDE.md 헤더: *"`CLAUDE.md` 의 인간 관문 조항은 `AI` 가 종결될 때 함께 고친다 — 지금 미리 풀지 마라."* · 본문: *"데몬 자동 START 는 열렸다(GUI 가 떠 있으면 09:05 · `checkStartBlocked` 게이트 통과 필수 · 성공/실패 텔레그램) … 브리핑 자동 트리거도 열렸다"*.

**판정: 성립. 이 스펙은 `CLAUDE.md` 의 인간 관문 문구를 고치지 않는다.**

1. **데몬 기동 호출이 새로 생기지 않는다.** `AW-1` 코드는 `startDaemon`·`tickAutoStart` 를 **부르지 않는다**(`G-AW1 ⓗ`). 데몬은 **기존 09:05 슬롯**(`dueTrigger` → `checkStartBlocked` → 지연·상한 09:20 → 성공/실패 텔레그램)으로만 뜬다 — 조항의 문장이 **글자 그대로 참**으로 남는다.
2. **브리핑도 기존 문이다.** `runPremarket` 을 그대로 부르고 AH 게이트가 실행 직전에 재판정한다. 인자 없는 전체 실행은 워크플로우 A 가 *"09:00 이후에 쓴다"* 로 이미 인정한 경로다.
3. **바뀌는 것은 문의 입력 하나 — *"오늘이 거래일인가"*** 이고, **양의 증거(거래량 증가)가 있을 때만 · 휴장 → 개장 한 방향 · 오늘 하루만** 바뀐다(§2.5).
4. ⚠️ **조건:** 문이 열리는 **날이 하나 늘어나는** 정책 확장이다 — 그래서 사용자 판정 2 가 필요했고 이력에 남겼다. `live` 는 `checkStartBlocked` 가 그대로 막는다. **`AI` 종결 시 인간 관문 조항에 한 줄을 함께 반영한다**: *"달력 오판이 실측으로 확인된 날도 같은 문으로 연다(`AW`)"*. ✅ **반영 완료(2026-10-14 · `AI` 종결 커밋).**

### 2.5 오버라이드 — **환경변수 1개 · 날짜 값 · 휴장 → 개장 단방향 · 자정 자연 소멸**

| 후보 | 판정 | 이유 |
|------|------|------|
| `calendar.mjs` 가 판정 기록 파일을 읽는다 | ❌ | 달력이 파일 I/O·데이터 루트에 의존하게 된다(GUI 는 `STOCK_ROOT` 없이 달력을 import 한다). 판독 실패가 매매일 판정을 흔든다 |
| 호출부마다 오버라이드를 OR 한다 | ❌ | 호출부가 20곳 이상이고 한 곳만 빠져도 **기동했는데 감시 0**(사실 3) |
| **`isTradingDay` 가 `process.env.STOCK_MARKET_OPEN_OVERRIDE` 를 본다** | ✅ | 원천 1곳. `marketPhase`·`canOpenNewPosition`·월 서수·15:40 종료·하트비트가 **자동으로 따라온다**(데몬이 `HOLIDAY` 로 판단해 감시를 안 하는 문제 — CLAUDE.md `AH` 조항 — 가 구조적으로 사라진다). 네트워크 0 · 파일 0 → ⛔ *"외부 의존 금지"* 준수 |

- **값 = `YYYY-MM-DD`(KST).** 그 날짜와 같을 때만 `HOLIDAYS` 를 무시 → **수명 = 그날 하루 · 자정 소멸은 비교식이 한다**.
- **단방향:** 주말 검사가 오버라이드보다 **앞**(⛔ 순서 바꾸지 마라) · 휴장을 만들 수 없다.
- **저장:** ① GUI main `process.env`(자식 전달) ② `state/market-open-probe-<날짜>.json`(재시작 재수화 · 감사 기록).
- ⚠️ **명령줄 수동 실행은 오버라이드를 모른다.** 오판일 명령줄 복구는 `calendar.mjs` 수정이 정답이고 경보가 그것을 말한다. ⛔ 명령줄용 플래그·설정 키 금지.

### 2.6 자동 기동 시퀀스 (오판일 · 재계산)

```
09:00:00~:20   확인 창 첫 폴링(20초 주기 · 창 = [정규장 개시, STAGE_TIMES[1]))
               GUI: 날짜 래치 → CLI spawn
  +~1~10s      CLI: 시계 REGULAR 확인 → 데몬 pid → getPrice #1 (+토큰 0~1)
  +120s        sleep(VOLUME_CHANGE_INTERVAL_MS) → getPrice #2 → volumeVerdict → 기록 → 마커
≈09:02:05~:40  OPEN → GUI: process.env 설정 ─(await 없음)→ runPremarket(전체 실행) → 경보 1건
09:03          2단계 슬롯 발화(이제 거래일) → runPremarket 'busy'(무알림 · 슬롯 소비)
09:05          자동 START 슬롯 발화 → premarketRunning() → 지연(20초 재시도)
≈09:07~09:10   전체 실행 종료(1단계 ~5~6분 + 2단계) → 다음 폴링에서 checkStartBlocked 통과 → START
```

- **판정 시각 상한 (정상 경로):** 창 첫 폴링 ≤ 09:00:20 + spawn·조회 #1 ≤ ~15초(토큰 포함) + 120초 + 조회 #2 ≤ 5초 ≈ **09:02:40** → **09:03 전·09:05 전**. 창 끝 직전(09:02:59)에 GUI 를 켠 극단에서는 ≈09:05:20 → R3-7 이 `TOO_LATE`(경보만)로 접는다 — **비결정 구간 없음**(판정 시각으로 규칙이 갈린다).
- **09:20 상한과의 관계 (결정론적 보장):** 기동 조건(R3-7)이 *"판정 시각 + `PREMARKET_MAX_MINUTES` ≤ `AUTO_START_DEFER_DEADLINE_MIN`"* 을 요구한다. 전체 실행은 타임아웃(10분)으로 **반드시** 끝나므로 09:05 전에 시작하면 09:15 전에 `premarketRunning()` 이 풀리고 자동 START 는 상한 안에 판정된다. 잔여는 사실 21(모든 날 공통).
- **순서 불변(CLAUDE.md `AG` 조항):** 2단계(전체 실행 안의 2단계) → 자동 START → 지연 상한. `AW-1` 은 자동 START 를 **앞당기지 않는다**. ⛔ `premarketRunning()` 을 지연 사유에서 빼지 마라.
- **`quoteIsLive` 시각 조항과의 관계:** 전체 실행의 2단계는 1단계(~5분) 뒤인 **≈09:07 이후**에 시세를 조회한다 → 가격선은 여전히 **09:00 이후 정규장 체결가**로만 잡힌다. 1단계가 08:30 이 아니라 09:02 에 도는 대가는 지표·선발 시각뿐이고 가격 안전 축 변화는 0이다.
- **09:03 슬롯 경합이 닫히는 이유:** env 대입과 `runPremarket` 호출이 **같은 동기 구간**이라 `running = true` 가 먼저 선다(사실 9) → 뒤늦게 발화한 2단계 슬롯은 `busy`(무알림). 판정이 09:03 뒤에 나오면 2단계 슬롯은 이미 `null`(휴장 판정) 로 지나갔다 — 어느 쪽이든 이중 실행 0.

### 2.7 반대 방향 (`AW-2`) — **데몬의 기존 응답 · 거래량 불변 · 3종목**

| 후보 | 판정 | 이유 |
|------|------|------|
| 1회차: *"정규장 3종목 전부 `open = 0`"* | ❌ **폐기** | §1.1 — 휴장일 `open` 은 **직전 거래일 시가(>0)** 라 달력=개장·실제=휴장 날에 **절대 발동하지 않는다** |
| 2단계 `build-plan` 의 집계 | ❌ | 실제 휴장일에 2단계에 도달하는지부터 미지(§1.2-1) · §7 조건으로 떨어진 후보는 시세를 안 본다 |
| **데몬 `fetchPriceSafe` 성공 응답의 `volume` · `volumeVerdict` 재사용** | ✅ | 자동 START 는 달력대로 09:05 에 뜨고 보유·관심 시세를 종일 받는다(사실 22) → **같은 종목의 두 응답이 간격 이상 벌어지면** 판정 가능. 추가 호출 0 · 판정 함수는 `AW-1` 과 **같은 것** |

- 한계: 보유·관심 합계가 3종목 미만이면 **판정 불가 = 침묵**.
- 감시자 v8: 반대 방향 날에는 데몬이 떠 있어 v8(미기동)은 원래 울리지 않는다. `AW-2` 는 v8 을 대체하지도 고치지도 않는다.

---

## §3. 변경 대상

### `AW-1`
- `engine/calendar.mjs` — `MARKET_OPEN_OVERRIDE_ENV` · `isListedHoliday` · `sessionPhaseByClock`(= `marketPhase` 의 시각 부분 추출 · 경계 리터럴 이동만) export · `isTradingDay` 에 오버라이드 1줄. `HOLIDAYS` 무변경 · 주석 `:36-37` 갱신(v8 서술 · `AW` 안전망).
- `engine/sessionWatch.mjs` — **신규 순수 모듈(import 0)**: `VOLUME_CHANGE_INTERVAL_MS` · `volumeVerdict`. (`AW-2` 가 같은 파일에 `createSessionWatch` 를 더한다.)
- `scripts/market-open-probe.mjs` — **신규 CLI**(R2).
- `gui/main/marketOpenProbe.ts` — **신규**(R3) · 타이머 1개.
- `gui/main/schedule.ts` — `loadCalendar` 반환에 `isListedHoliday`·`sessionPhaseByClock`·`openOverrideEnv` 추가(**`CalendarApi` 타입은 그대로** · 확장 타입 `ProbeCalendarApi` 신설).
- `gui/main/premarket.ts` — `STAGE_TIMES`·`PREMARKET_MAX_MINUTES`·`AUTO_TRIGGER_ENABLED`·`timePassed` 에 **`export` 키워드만**(값·로직 무변경 · `G-AH7` 정규식은 부분 문자열이라 초록 유지).
- `gui/main/daemonControl.ts` — `AUTO_START_TIMES`·`AUTO_START_DEFER_DEADLINE_MIN` 에 **`export` 키워드만**.
- `gui/main/index.ts` — `registerMarketOpenProbe(roots)` 1줄(**`registerDaemonControl` 앞**).
- `scripts/test-gate.mjs` — `G-AW1` ⓐ~ⓛ.
- `docs/ARCHITECTURE.md` §4 — `4.7 state/market-open-probe-YYYY-MM-DD.json`.

### `AW-2`
- `engine/sessionWatch.mjs` — `createSessionWatch` 추가(R5).
- `engine/daemon.mjs` — `fetchPriceSafe` 성공 분기에 관측 1곳 + 알림.
- `scripts/test-gate.mjs` — `G-AW2` ⓐ~ⓓ.

- ⛔ 두 단계 모두: `engine/kis/*` · `scripts/premarket.mjs`·`build-plan.mjs`(`quoteIsLive` 포함)·`apply-plan.mjs` · `schedule.ts::dueTrigger` · 렌더러·웹·Supabase·마이그레이션 · `CLAUDE.md` 인간 관문 문구 **무변경**.

**마이그레이션: 불필요.** 새 상태 파일은 **부재 = 오버라이드 없음**. 드라이런 파티션 없음(시장 사실).

---

## §4. 규칙 — `AW-1`

**R1 — `engine/calendar.mjs`.**
1. `export const MARKET_OPEN_OVERRIDE_ENV = 'STOCK_MARKET_OPEN_OVERRIDE'` — 이 리터럴은 **리포 코드 전역 1곳**.
2. 내부 `openOverrideDate()`: `typeof process !== 'undefined'` 이고 값이 문자열이며 `/^\d{4}-\d{2}-\d{2}$/` 에 **정확히** 맞으면 그 값, 아니면 `null`. ⛔ trim·정규화 금지.
3. `isTradingDay(date)`: ① 주말 → `false` ② `HOLIDAYS.has(iso) && iso !== openOverrideDate()` → `false` ③ `true`. ⛔ ①·② 순서 고정.
4. `export function sessionPhaseByClock(date)` — 기존 `marketPhase` 의 시각 분기를 그대로 옮긴다 · `marketPhase(date) = isTradingDay(date) ? sessionPhaseByClock(date) : 'HOLIDAY'`. 경계 리터럴은 이 함수 **1곳**.
5. `export function isListedHoliday(date)` = 평일 && `HOLIDAYS.has(iso)` — **오버라이드를 보지 않는다**.
6. ⛔ `node:fs`·`fetch`·import 추가 금지 · `process.env` 참조는 `openOverrideDate` 안 **1곳**.

**R1′ — `engine/sessionWatch.mjs` (`AW-1` 분).** `export const VOLUME_CHANGE_INTERVAL_MS = 120_000` · `export function volumeVerdict(v1, v2)` — §2.2 규칙 1~4 그대로(⛔ 순서 고정 · ⛔ 세탁 금지). import 0.

**R2 — `scripts/market-open-probe.mjs` (확인 CLI · 알림 없음 · 락 없음).** 순서(⛔ 바꾸지 마라):
1. `today = kstParts().isoDate`.
2. `sessionPhaseByClock(now) !== 'REGULAR'` → 마커 `{ verdict: 'NOT_IN_SESSION' }` · **KIS 0 · 기록 0** · exit 0.
3. `runningDaemonPid()`(소유자 `engine/daemonPid.mjs`) 살아 있으면 → `{ verdict: 'SKIPPED_DAEMON' }` · KIS 0 · 기록 0 · exit 0.
4. `q1 = getPrice(PROBE_TICKER)`(`const PROBE_TICKER = '005930'` · 이 파일 1곳). 예외 → `verdict: 'UNKNOWN'`, `error` = 메시지 앞 200자 → **6으로(두 번째 조회 없음)**.
5. `await sleep(VOLUME_CHANGE_INTERVAL_MS)` → `q2 = getPrice(PROBE_TICKER)`. 예외 → `UNKNOWN`. 성공 → `verdict = volumeVerdict(q1.volume, q2.volume)`.
6. 기록(4·5 의 경우만): `writeJSON(statePath(\`market-open-probe-${today}.json\`), { date, checkedAt, ticker, verdict, volume1, volume2, intervalMs, error })` — `volume1`·`volume2` 는 받은 값 그대로(없으면 `null`), `checkedAt` = 판정 시각. 쓰기 실패 → stderr 1줄 · `recorded: false`(⛔ 판정을 바꾸지 마라).
7. stdout 마지막 줄 `MARKET_OPEN_PROBE {JSON}` — `{ verdict, date, ticker, volume1, volume2, intervalMs, recorded, checkedAt }`. exit 0.
8. 예상 못 한 예외는 exit 1 · 마커 없음 → GUI 가 `UNKNOWN` 으로 접는다.
- ⛔ `quoteIsLive`·`open` 사용 금지 · ⛔ 텔레그램 금지(알림 소유자는 GUI) · ⛔ `acquireBuildPlanLock` 금지 · ⛔ 조회 재시도 금지(실패 = 그날 UNKNOWN · 사용자 판정) · ⛔ 달력으로 자기 실행을 거부하지 마라(시계만 본다 — 거래일 실물 검증 가능) · ⛔ `--date`·`--ticker`·`--interval` 인자 금지.

**R3 — `gui/main/marketOpenProbe.ts`.**
- 상수: `PROBE_POLL_MS = 20_000` · `PROBE_TIMEOUT_MS = VOLUME_CHANGE_INTERVAL_MS + 60_000`(CLI 는 engine 모듈이라 값을 import 할 수 없으면 **같은 값의 파생식 주석 + 게이트 ⓒ′ 동일성 단언**) · 마커 접두 `'MARKET_OPEN_PROBE'`. ⛔ `HH:MM` 리터럴 금지.
- 순수 함수(export · 게이트가 값으로 잰다):
  - `probeDue(cal, now, firedDate)` = `cal.isListedHoliday(now) && cal.sessionPhaseByClock(now) === 'REGULAR' && !timePassed(cal, now, STAGE_TIMES[1]) && firedDate !== cal.kstParts(now).isoDate`. ⛔ `isListedHoliday` 를 `!cal.isTradingDay` 로 바꾸지 마라(주말 발화 · 오버라이드 뒤 재발화).
  - `wakeDecision({ minutesOfDay, autoStartMin, deferDeadlineMin, premarketMaxMin, autoTriggerEnabled })` → ⓪ `!autoTriggerEnabled` → `'AUTO_OFF'` ⓐ `minutesOfDay >= autoStartMin` → `'TOO_LATE'` ⓑ `minutesOfDay + premarketMaxMin > deferDeadlineMin` → `'TOO_LATE'` ⓒ `'WAKE'`. `minutesOfDay` 는 **판정(마커 수신) 시각**, `autoStartMin` 은 `AUTO_START_TIMES[0]` 에서 파생.
  - `overrideFromRecord(rec, today)` → 객체 · `rec.date === today` · `rec.verdict === 'OPEN'` 이면 `today`, 아니면 `null`.
- `tickMarketOpenProbe(roots, cal, now = new Date(), deps = PROD_DEPS)` — `deps = { run, notify: sendAutoStartNotification, runPremarket, clock: () => new Date() }`(인자 주입 · ⛔ 가변 전역 setter 금지). 순서(⛔ 바꾸지 마라):
  0. **재수화:** `overrideFromRecord(기록(today), today)` 가 값이면 `process.env[cal.openOverrideEnv] = today`(멱등 · 판독 실패 = `null`).
  1. `probing`(모듈 in-process 플래그)이 참이면 `'busy'`(CLI 가 2분 도는 동안 다음 폴링).
  2. `!probeDue(cal, now, lastProbeDate)` → `'skipped'`.
  3. `lastProbeDate = today`(**먼저** · idem).
  4. 오늘 기록 파일이 이미 있으면 → `'already-done'`.
  5. `probing = true` · `r = await deps.run(process.execPath, ['--env-file=<data>/.env', '<repo>/scripts/market-open-probe.mjs'], roots.repo, PROBE_TIMEOUT_MS, { ELECTRON_RUN_AS_NODE:'1', STOCK_ROOT: roots.data, TRADING_MODE:'paper', KIS_BASE_URL: BASE_URL_BY_MODE.paper }, { dataRoot: roots.data, name: 'market-open-probe' })` · `finally probing = false` — `runPremarket` 과 **같은 env 규약**.
  6. 마커 파싱(마지막 줄 · JSON 객체 · `verdict` 문자열) 실패 → `'unknown'`. `verdict !== 'OPEN'` → 그 값 반환. **어떤 경우도 알림 0건**(콘솔 1줄 · 사용자 판정).
  7. **OPEN:** `process.env[cal.openOverrideEnv] = today` → `t = deps.clock()` → `d = wakeDecision({ minutesOfDay: t 의 KST 분, … })` → `d === 'WAKE'` 면 `brief = deps.runPremarket(roots, cal, null)`. ⛔ **env 대입과 `runPremarket` 호출 사이에 `await` 금지**.
  8. 경보 1건 `await deps.notify(roots, 경보문(R4-1))`.
  9. `WAKE` 였으면 `res = await brief` — `blocked` · `busy` · (`failed` && `res.resultLineSeen !== true`) 이면 **후속 1건**(R4-2). `done`·마커 있는 `failed` 는 0건(`T3c` 규약 승계).
  10. 반환 `'open-woken' | 'open-too-late' | 'open-auto-off'`.
- `registerMarketOpenProbe(roots)`: `cal = await loadCalendar(roots.repo)` → **재수화 동기 1회** → `setInterval(() => void tickMarketOpenProbe(roots, cal), PROBE_POLL_MS)`. `index.ts` 에서 **`registerDaemonControl` 보다 먼저**.
- ⛔ 이 파일에서 `startDaemon`·`tickAutoStart`·`evaluatePremarketGate`·`dueTrigger` 를 부르지 마라 · ⛔ `engine/kis` import 금지.

**R4 — 알림 문구 (확정 · 시각은 상수·판정값에서 · ⛔ `HH:MM` 리터럴 금지).**
1. 경보(OPEN · 1건):
   ```
   [자동매매] 🚨 달력 오판 — 오늘(<today>)은 달력상 휴장일인데 장이 열렸습니다
   근거: <ticker> 누적거래량 <volume1> → <volume2> (<intervalMs/60000>분 사이 증가 · <checkedAt HH:MM> 판정)
   조치: 오늘 하루를 개장일로 취급합니다(자정에 자동 소멸 · GUI 밖 명령줄 실행에는 적용되지 않습니다).
   <WAKE> 장전 브리핑(1·2단계)을 지금 실행합니다. 데몬 자동 START 는 기존 규칙대로 판정되고 결과는 이어지는 알림으로 옵니다.
   <TOO_LATE> 브리핑 자동 실행 시각이 지나 브리핑은 실행하지 않습니다. 데몬 자동 START 는 기존 규칙대로 판정됩니다 — 데몬이 떠 있지 않으면 보유 종목 손절 감시가 없으니 GUI 에서 데몬 상태를 확인하세요.
   <AUTO_OFF> 브리핑 자동 실행이 꺼져 있어 실행하지 않습니다. 데몬 자동 START 는 기존 규칙대로 판정됩니다.
   engine/calendar.mjs 의 HOLIDAYS 에서 <today> 를 지워야 합니다(다음 실행부터 달력이 바로잡힙니다).
   <recorded=false> ⚠️ 판정 기록을 저장하지 못했습니다 — GUI 를 재시작하면 오늘의 개장 취급이 사라집니다.
   ```
2. 후속(R3-9 · 1건 · 사실만): `[자동매매] 달력 오판일 장전 브리핑 결과: <차단 — BLOCKED_CAUSE 와 같은 사실 문구 | 이미 실행 중 | 스크립트가 결과를 남기지 못하고 종료>` + `오늘 신규 진입은 0건일 수 있습니다. 보유 종목 손절 감시는 데몬 자동 START 결과를 따릅니다.` ⛔ 기동 약속·정지 지시 금지(`premarket.ts:606-613` 규약).

---

## §4B. 규칙 — `AW-2` (반대 방향 · 0건 · 거래량 불변)

**R5 — `engine/sessionWatch.mjs` 에 `createSessionWatch()` 추가.** `observe(ticker, volume, { phase, isoDate, listedHoliday, nowMs })` → `'ALERT' | null`. 규칙(⛔ 순서 고정):
1. `isoDate` 가 내부 날짜와 다르면 리셋(첫 관측 맵·불변 집합 비움 · `resolved=false`).
2. `resolved` → `null`.
3. `phase !== 'REGULAR'` → `null`.
4. `listedHoliday === true` → `resolved = true` · `null`(오버라이드 날 = `AW-1` 이 이미 OPEN 으로 확인).
5. `halted === true`(데몬이 `q.status?.tempStop === 'Y'` 로 넘김) → `null`(관측으로 치지 않는다 · 개장일에도 거래량이 멈춘 종목이라 거짓 경보를 만든다 · 미지는 정지로 접지 않는다 · 2026-09-29 사용자 판정 · 리뷰 권고).
5′. `typeof volume !== 'number'` · 비유한 · 음수 → `null`(관측으로 치지 않는다 · ⛔ 0 으로 세탁 금지).
6. 그 종목 첫 관측이면 `{ volume, atMs: nowMs }` 저장 · `null`.
7. `nowMs − atMs < VOLUME_CHANGE_INTERVAL_MS` → `null`(첫 관측 유지).
8. `v = volumeVerdict(첫.volume, volume)`:
   - `'OPEN'` → `resolved = true`(LIVE 확정 · 그날 관측 종료) · `null`
   - `'CLOSED'` → 불변 집합에 `ticker` 추가 · 크기 `>= CLOSED_SUSPECT_MIN_TICKERS(3)` 면 `resolved = true` · `'ALERT'`, 아니면 `null`
   - `'UNKNOWN'`(감소) → 그 종목 첫 관측을 지금 값으로 교체 · `null`
- ⛔ 종목 1건 단정 금지 · 한 종목이라도 증가하면 그날은 LIVE 다.

**R6 — `engine/daemon.mjs`.**
1. 모듈 수준 `const sessionWatch = createSessionWatch()`.
2. `fetchPriceSafe` **성공 분기(`q.price != null` 확인 뒤)** 에서 `sessionWatch.observe(ticker, q.volume, { phase: marketPhase(), isoDate: kstParts().isoDate, listedHoliday: isListedHoliday(), nowMs: Date.now() })`.
3. `'ALERT'` 면 `log(...)` 1줄(= 기록) + `notifySafe(...)` 1건:
   `⚠️ 달력 점검 — 오늘(<isoDate>)은 달력상 개장일인데 정규장 시간에 조회한 <N>종목의 누적거래량이 <VOLUME_CHANGE_INTERVAL_MS/60000>분 이상 변하지 않았습니다. 임시공휴일·휴장일 누락일 수 있습니다. 매매 판정은 바뀌지 않습니다. 휴장이 맞다면 engine/calendar.mjs 의 HOLIDAYS 에 추가하십시오.`
4. ⛔ 반환값으로 어떤 분기도 바꾸지 마라(`continue`·`return`·진입 동결·청산 금지 · 이중 차단 금지). ⛔ 새 KIS 호출 금지.
- ⚠️ 이 경보는 **증상 알림**이다 — 휴장일 시세가 라이브로 통과하는 축(§1.2-1)은 고치지 않는다.

---

## §5. 불변식

1. **`STOCK_MARKET_OPEN_OVERRIDE` 부재 시 `isTradingDay`·`marketPhase` 출력은 오늘과 한 값도 다르지 않다**(`G-AW1 ⓐ`).
2. **오버라이드는 휴장 → 개장 한 방향 · 오늘 하루 · 평일만.**
3. **달력의 원천은 `HOLIDAYS` 하나로 남는다** — 오버라이드는 실측 결과만 싣고 목록·설정·UI 로 넓어지지 않는다.
4. **개장 판정의 원천은 `volumeVerdict` 하나다** — CLI 와 데몬이 같은 함수·같은 간격 상수를 쓴다. `open`·`quoteIsLive` 는 개장 판정에 쓰지 않는다.
5. **KIS 추가 호출: 달력 휴장 평일 1일 최대 2건(`AW-1`) · 그 밖 0건.**
6. **UNKNOWN·CLOSED·SKIPPED·NOT_IN_SESSION 은 알림 0건 · 기동 0.** OPEN 은 경보 1건 + 조건부 후속 최대 1건.
7. **데몬 기동 호출은 기존 09:05 슬롯 하나뿐이다.**
8. **아침 순서 불변:** 2단계 → 자동 START → 지연 상한.
9. **`AW-2` 는 매매 판정을 바꾸지 않는다.**
10. **`gui/main` 은 KIS 에 닿지 않는다.**

---

## §6. 백로그 ⛔ 조항 승계 + 이 스펙이 더한 것

**승계:** ⛔ `calendar.mjs` 외부 API 의존 금지 · ⛔ 연초 갱신 절차 폐지 금지(경보가 `HOLIDAYS` 수정을 요구한다) · ⛔ 반대 방향 판정으로 매매를 막지 마라 · ⛔ 반대 방향에서 종목 1건 단정 금지 · ⛔ 대표 종목을 후보 목록에서 고르지 마라 · ⛔ 지연 개장일 목록 금지 · ⛔ 정상 휴장 무알림. 🔄 뒤집힌 2건(헤더).

**신규:**
- ⛔ 오버라이드를 목록·설정 키·화면 토글·명령줄 인자로 넓히지 마라 · ⛔ 주말 검사를 오버라이드 뒤로 옮기지 마라 · ⛔ `calendar.mjs` 가 기록 파일을 읽게 하지 마라.
- ⛔ **개장 판정에 `open`·`quoteIsLive` 를 쓰지 마라**(휴장일 `open` = 직전 거래일 시가 · §1.1).
- ⛔ **`quoteIsLive` 에 거래량 축을 더하지 마라**(CLAUDE.md `AG` 조항 유지 · 이 스펙은 수준이 아니라 변화량을 별도 함수로 본다).
- ⛔ `volumeVerdict` 에 `|| 0`·`?? 0` 세탁 금지 · ⛔ 감소를 OPEN/CLOSED 로 접지 마라 · ⛔ 조회 재시도 금지.
- ⛔ 확인 창을 `STAGE_TIMES[1]` 뒤로 넓히지 마라 · ⛔ `probeDue` 의 휴장 술어를 `!isTradingDay` 로 바꾸지 마라.
- ⛔ `marketOpenProbe.ts` 에서 `startDaemon`·`tickAutoStart` 호출 금지 · ⛔ env 대입과 `runPremarket` 사이 `await` 금지.
- ⛔ CLI 텔레그램 금지 · ⛔ `HH:MM` 리터럴 신설 금지 · ⛔ 자식 spawn env 에서 `...process.env` 를 빼지 마라.

---

## §7. 게이트

> 소스 단언 + 값 단언 · 역주입은 **exit code 로만** · 함수 경계 구분자는 진짜 줄바꿈 또는 앵커(CRLF 가능 파일은 정규식).
> `process.env` 를 만지는 테스트는 **try/finally 로 원복**한다.

### `G-AW1 ★ 달력 오판은 거래량 변화 실측으로만 · 그날만 · 같은 문으로` (ⓐ~ⓛ)

| 항목 | 재는 것 | 역주입 (**exit code**) |
|------|--------|-----------------------|
| **ⓐ 무변경(env 부재)** | env 삭제 상태 2026-01-01~12-31 매일 KST 12:00: `isTradingDay(d) === (평일 && !isListedHoliday(d))` · `isListedHoliday(09-28)=false` · `(10-05)=true` · `(10-03 토)=false` · 거래일·휴장일 각 1일의 08:29/08:30/08:59/09:00/15:19/15:20/15:29/15:30 에서 `marketPhase === (isTradingDay ? sessionPhaseByClock : 'HOLIDAY')` | `isListedHoliday` 주말 검사 삭제 → 빨강 |
| **ⓑ 오버라이드 값** | env=`2026-10-05`: `isTradingDay(10-05)=true` · `(10-09)=false` · `isListedHoliday(10-05)=true` · `marketPhase(10-05 10:00)='REGULAR'` · env=`2026-10-03` → `isTradingDay(10-03)=false` · env ∈ {`''`,`'true'`,`'2026-10-5'`,`' 2026-10-05'`} → `isTradingDay(10-05)=false` | 주말 검사를 뒤로 → 빨강 · 정규식을 `startsWith` 로 → 빨강 |
| **ⓒ 달력 순수성 · 이름 1곳** | `calendar.mjs` 에 `node:fs`·`fetch(`·`readFileSync` 0 · `process.env` 1 · 리터럴 `STOCK_MARKET_OPEN_OVERRIDE` 가 `engine`·`scripts`(test-gate 제외)·`gui/main` 전역 **1건** | `marketOpenProbe.ts` 에 리터럴 → 빨강 |
| **ⓒ′ 간격 원천 1곳** | `VOLUME_CHANGE_INTERVAL_MS` 정의는 `engine/sessionWatch.mjs` 1건 · CLI 는 import · `marketOpenProbe.ts` 의 `PROBE_TIMEOUT_MS` 가 간격 + 60초임을 값으로(dist require) 단언 · `sessionWatch.mjs` 에 `import` 0 | CLI 에 `120_000` 을 직접 쓰면 빨강 |
| **ⓓ CLI 순서·호출 수** | `market-open-probe.mjs` 에서 `sessionPhaseByClock(` < `runningDaemonPid(` < 첫 `getPrice(` < `sleep(` < 둘째 `getPrice(` · `getPrice(` **정확히 2건** · `volumeVerdict` 가 `../engine/sessionWatch.mjs` import · `quoteIsLive`·`\.open\b` **0건** · `\|\|\s*0`·`\?\?\s*0` 0건 · `sendText`·`notify` 0 · `acquireBuildPlanLock` 0 · `PROBE_TICKER = '005930'` 1 | 첫 `getPrice` 를 pid 검사 앞으로 → 빨강 · `quoteIsLive` import 추가 → 빨강 |
| **ⓔ 판정 값** | `volumeVerdict`: (100,150)=`OPEN` · (100,100)=`CLOSED` · (0,0)=`CLOSED` · (150,100)=`UNKNOWN` · (null,100)·(100,null)·(undefined,100)·(NaN,100)·(100,Infinity)·('100',150)·(-1,5) = `UNKNOWN` · **휴장 실측 픽스처**(20864376, 20864376)=`CLOSED` | `(v2 ?? 0) > (v1 ?? 0)` 세탁 → (null,100) 이 OPEN 이라 빨강 · `>` 를 `>=` 로 → (100,100) 이 OPEN 이라 빨강 |
| **ⓕ 확인 창 값** (`gui/dist/main/marketOpenProbe.js`) | 실제 달력으로 `probeDue`: 10-05 08:59 → false · 09:00 → true · 09:02 → true · 09:03 → false · 10-06 09:00(거래일) → false · 10-03 09:00(토) → false · `firedDate='2026-10-05'` → false · env=`2026-10-05` 설정 후에도 10-05 09:01 → true · 소스에 `/\b\d{1,2}:\d{2}\b/` 0건 · `STAGE_TIMES[1]` 1건 · `dueTrigger` 0건 | `isListedHoliday` 를 `(d) => !cal.isTradingDay(d)` 로 → 토요일 true 라 빨강 · `timePassed` 검사 삭제 → 09:03 true 라 빨강 |
| **ⓖ 기동 판정 값** | `wakeDecision`(실제 상수): 09:02·on → `WAKE` · 09:04·on → `WAKE` · 09:05·on → `TOO_LATE` · 09:02·off → `AUTO_OFF` · `premarketMaxMin` 을 크게 준 합성 입력 → `TOO_LATE` | ⓐ 의 `>=` 를 `>` 로 → 09:05 `WAKE` 라 빨강 |
| **ⓗ 같은 문** | `marketOpenProbe.ts` 에 `startDaemon`·`daemon:start`·`tickAutoStart`·`autoStartDeferredKey`·`evaluatePremarketGate`·`engine/kis` 0 · `runPremarket(` 1(인자 `null`) · `daemonControl.ts` 의 `startDaemon` spawn env 와 `childProc.ts::run` env 에 `...process.env` 각 1 | `startDaemon` import → 빨강 · 데몬 spawn env 의 `...process.env` 삭제 → 빨강 |
| **ⓘ 동기 구간** | OPEN 분기에서 `process.env[` 대입 < `runPremarket(` · 사이 부분 문자열에 `await` 0 | 사이에 `await deps.notify(...)` → 빨강 |
| **ⓙ 알림·기동 규약 (값 · deps 주입)** | 임시 데이터 루트 · now=10-05 09:00 · stub `run` 이 마커 `CLOSED`/`UNKNOWN`/`SKIPPED_DAEMON`/깨진 줄/exit 1 → `notify` 0·`runPremarket` 0·env 미설정 · `OPEN` + clock 09:02 → `notify` 1·`runPremarket` 1·env=`2026-10-05` · `OPEN` + clock 09:05 → `notify` 1·`runPremarket` 0·env 설정 · stub `runPremarket` `done` → 후속 0 · `blocked` → 후속 1 · stub `run` 이 도는 동안 두 번째 tick → `'busy'`(run 1회) | `CLOSED` 에도 알림 → 빨강 · OPEN 에서 env 대입 삭제 → 빨강 · `probing` 가드 삭제 → run 2회라 빨강 |
| **ⓚ 재수화** | `overrideFromRecord`: (OPEN·today)→today · 날짜 불일치·`CLOSED`·`UNKNOWN`·`null`·배열·문자열 → null · 임시 루트에 OPEN 기록 + now=10-05 14:00 → tick `'skipped'` 이고 env 설정됨 | 날짜 비교 삭제 → 빨강 |
| **ⓛ 등록·타이머** | `index.ts` 에서 `registerMarketOpenProbe(` < `registerDaemonControl(` · `marketOpenProbe.ts` `setInterval(` 1 · **`G-AH7` 무변경 초록** | 등록을 `registerPostmarket` 뒤로 → 빨강 |

### `G-AW2 ★ 반대 방향은 0건 · 거래량 불변 · 3종목 · 알림만` (ⓐ~ⓓ)

| 항목 | 재는 것 | 역주입 |
|------|--------|--------|
| **ⓐ 판정 값** | REGULAR · 서로 다른 3종목이 각각 간격 이상 벌어진 두 관측에서 거래량 동일 → 세 번째 종목 판정 시 `'ALERT'` · 이후 `null` · 간격 미만 쌍만 → `null` · 같은 종목 반복 → `null` · 한 종목 증가 → 이후 동일 3종목이어도 `null` · PRE_AUCTION → `null` · `listedHoliday:true` → `null` · `volume:null`·`NaN`·`'100'` → 관측 무시 · `halted:true` → 관측 무시 · `halted:undefined` → 관측 · 감소 → 재기준(그 뒤 동일이면 그때부터 간격 재계산) · 날짜 변경 리셋 · **휴장 실측 픽스처 3종목**(§1.1 값) → `'ALERT'` | `CLOSED_SUSPECT_MIN_TICKERS` 를 1로 → 빨강 · 간격 검사 삭제 → 즉시 `ALERT` 라 빨강 |
| **ⓑ 공유 원천** | `createSessionWatch` 가 `volumeVerdict`·`VOLUME_CHANGE_INTERVAL_MS` 를 같은 파일에서 쓴다(사본 비교식 `>\s*first` 류 0) · `sessionWatch.mjs` import 0 | 내부에 `v2 > v1` 사본 → 빨강 |
| **ⓒ 위치** | `sessionWatch.observe(` 가 `daemon.mjs` 1건 · `async function fetchPriceSafe` 구간 안 · `q?.price == null` 검사 **뒤** · 인자에 `q.volume` · `halted: q.status?.tempStop === 'Y'` | 관측을 검사 앞으로 → 빨강 |
| **ⓓ 매매 무영향** | `'ALERT'` 분기 블록에 `continue`·`return`·`break`·`entryFrozen`·`shutdownRequested`·`sell(`·`buy(` 0 | 블록에 `return null` → 빨강 |

- 기존 게이트 전건 **그대로 초록**(특히 `G-AH7`·후보 P 2건·`G-AV1`·`quoteIsLive` 계열 — `quoteIsLive` 는 무변경).

---

## §8. 🚨 분할·착수·커밋 시점

> ✅ **`AG` 관측(2·3일차 = 2026-09-28(월)·9/29(화))은 2026-09-29 에 종료됐다 — 아래 *"관측 종료 뒤"* 조건은 충족됐다(`AW-2` 착수 가능).** 기준 코드 문장은 [`AG` 스펙](WORK-2026-08-12-premarket-two-stage-trigger.md) §8-3 에 기록으로 남는다.
> 🔑 **다음 달력 휴장 평일은 10/5(월)**(9/25 이후 2026: 10/5 · 10/9 · 12/25 · 12/31). 관측 뒤 **9/30~10/2 커밋도 첫 발동일을 잡는다 → 9/27 을 놓쳐도 보호 손실 0.**

**판정: 둘로 쪼갠다 — 정방향 먼저.**

| 단계 | 범위 | 커밋 시점 |
|------|------|-----------|
| **`AW-1`** | §4 R1·R1′·R2~R4 · `G-AW1` ⓐ~ⓛ(ⓒ′ 포함) · ARCHITECTURE §4.7 · `AG` 사실 12 보강 docs | **9/27(일)까지 시도 허용** — 조건 4개(아래) 전부. 하나라도 못 채우면 **관측 종료 뒤 9/30~10/2**. ⚠️ **기획자 권고는 후자** — 서두를 이득이 0 이고 관측 기준 코드가 한 번 더 바뀐다 |
| **`AW-2`** | §4B R5·R6 · `G-AW2` | **관측 종료 뒤**(✅ 2026-09-29 충족 — 착수 가능). 관측일에도 매 tick 도는 데몬 `fetchPriceSafe` 를 건드린다 |

**`AW-1` 9/27 커밋 조건 (개정):**
1. ✅ **휴장 쪽 전제 — 충족됨.** 휴장일 응답이 동결(§1.1 결론 2)이라 휴장일에 OPEN 이 나올 수 없다. 1회차의 go/no-go 는 이것으로 닫혔다.
2. **리뷰 차단 0**(`code-reviewer`) · `G-AW1` 전건 + 역주입 13종(ⓐ~ⓛ + ⓒ′) 빨강 확인 · 기존 게이트 전건 초록.
3. **거래일 무변경 증명** — `G-AW1 ⓐ` 초록 + 거래일 GUI 에서 확인 타이머가 첫 줄에서 `skipped`(렌더러·브리핑·자동 START 로그 무변화).
4. **§10-4 휴장일 CLI 실물 1회(9/26~27 주말은 NOT_IN_SESSION 이 아니라 달력 무관 시계 판정이므로 가능하다 — 단 주말 시세 동결도 휴장과 같다고 **가정하지 말고**, 이 실물은 CLI 경로(마커·기록·exit)의 동작 확인일 뿐 판정 근거가 아니다).**
- ❌ **9/27 조건에 넣지 않는 것:** 개장일 `volume` 증가 실측(§1.1 잔여). 틀리면 **거짓 CLOSED = 오늘과 같은 동작**이라 커밋을 막을 이유가 없다 — 관측 뒤 첫 비관측 거래일(9/30~10/2)에 §10-5 로 채우고, **10/5 전에** 결과를 이 스펙에 기록한다. 증가가 관측되지 않으면 간격을 늘리는 개정(기획자)을 10/5 전에 한다.
- `AW-1` 을 9/27 이전에 커밋하면 **별도 docs 커밋**으로 `AG` `:883` 체인 끝에 `→ AW-1 <해시>(달력 휴장 평일 09:00~09:03 거래량 변화 확인 · 거래일 경로 무변경 · 아침 타이머 순서 무변경)` 를 붙인다. 관측 뒤 커밋이면 그 문장을 고치지 않는다.
- **사용자 예시(반대 방향 먼저)와 순서를 뒤집은 근거:** 반대 방향은 **관측 대상 경로(데몬)** 를 바꾸고, 정방향은 거래일에 첫 줄 `skipped` · 달력 env 부재 시 동치(`ⓐ`)라 관측일 동작이 바뀌지 않는다. 첫 적용일도 정방향(10/5)이 먼저다.
- 크기: `AW-1` **S+** · `AW-2` **XS**.

---

## §9. 비범위 (⛔)

- ⛔ **휴장일 시세가 `quoteIsLive` 를 통과하는 축(§1.2-1)** — 백로그 신규 후보로 등록한다(실측 선행: 휴장일 지수 API `asOf` · 1단계가 실제로 막는지). ⛔ 이 스펙에서 `build-plan`·`quoteIsLive` 를 고치지 마라.
- ⛔ 감시자 v8 수정 — §1.2-2 가 확인되면 백로그 후보(`AN` 과 묶음).
- ⛔ `HOLIDAYS` 자동 수정 · 외부 휴장일 API · ⛔ 확인 창 뒤 소급 확인(§12-3) · ⛔ 지연 개장일 · ⛔ 렌더러·웹 표시 · ⛔ 명령줄 오버라이드 · ⛔ 반대 방향 날의 장후 `holdingDays` 보정.

---

## §10. 검증 방법

### `AW-1`
1. §1.1 — ✅ 완료(2026-09-25 · 휴장 동결 실측).
2. `npm --prefix gui run build:main` · `build:renderer` · `npx tsc --noEmit`(gui) — 0 오류.
3. `node scripts/test-gate.mjs` — `G-AW1` ⓐ~ⓛ·ⓒ′ + 기존 전건 초록 · **역주입 13종** exit code 로 빨강 확인 후 원복.
4. **CLI 경로 실물(휴장·주말 · KIS 2건 · 정규장 시계 시각):** `STOCK_ROOT=<임시 폴더>` 로 `node --env-file=.env scripts/market-open-probe.mjs` → 마커 `CLOSED`(또는 타임아웃이면 `UNKNOWN`) · 임시 폴더에 기록 · 텔레그램 0 · 약 2분 소요. ⛔ 실제 데이터 루트로 돌리지 마라.
5. **개장일 증가 실물(KIS 2건 · 비관측 거래일 9/30~10/2 중 하루 · 09:00~09:02 · 데몬 자동 START 전):** 같은 명령 → 마커 **`OPEN`** · `volume2 > volume1` 기록. 결과(두 값·간격)를 §1.1 에 추가한다. `CLOSED` 가 나오면 **10/5 전에 기획자 복귀**(간격 개정).
   - ✅ **갈음 (사용자 판정 2026-10-14 · ③-1):** 9/30~10/2 창을 놓쳤고 `BG-3` 이후 08:55 자동 START 로 *"데몬 자동 START 전"* 조건이 성립하지 않는다 → **§10-9 의 데몬 로그 증거로 갈음**한다(10/1·02·05·06·07·08 `[AW]` 0건 — 데몬 `sessionWatch.mjs` 가 같은 `volumeVerdict`·같은 120초로 개장일 거래량 증가를 확인). → **`AW` 종결.**
6. **첫 실발동 10/5(월 · 달력 휴장):** GUI 를 09:00 전에 띄워 둔다 → `state/market-open-probe-2026-10-05.json` = `CLOSED`/`UNKNOWN` · 텔레그램 0 · 브리핑 로그·데몬 없음.
   - ✅ **2026-10-05 결과(desktop · 2026-10-08 확인):** `verdict: CLOSED` · `volume1 = volume2 = 11,501,250`(005930) · `intervalMs 120000` · `checkedAt 09:02:10` · probe 로그 09:00:09 START → code 0 · premarket 로그 없음 · 데몬 자동 기동 없음(그날 첫 기동은 22:33 사용자 수동). ✅ 텔레그램(사용자 폰 확인): 그날 아침 0건 — 첫 메시지는 22:04(사용자 수동 상태 동기화 · 이어 22:05 v8 미기동 경보 1건은 `BV`(`0024`) 배포 전 · 22:33 수동 기동 잔고 대조)로 §10-6 와 무관.
7. **OPEN 전 경로(기동 포함) — 실물 미재현, 게이트 ⓙ 로 갈음**(⛔ 달력을 고치거나 실데이터 루트에서 브리핑을 돌려 재현하지 마라 — `apply-plan` 이 실 계획을 저장한다).

### `AW-2`
8. `G-AW2` ⓐ~ⓓ + 역주입 4종.
9. 실물: 관측 뒤 첫 거래일 데몬 로그 `[AW]` **0건**(첫 2분 쌍에서 LIVE 확정) · 텔레그램 0. `ALERT` 는 실물 미재현 — ⓐ 의 휴장 실측 픽스처로 갈음.
   - ✅ **2026-10-08 확인(desktop):** `daemon-2026-10-01·02·05·06·07·08.log` 전부 `[AW]` 0건.

---

## §11. 배정

| 작업 | 담당 |
|------|------|
| `AW-1`: `calendar.mjs`(R1) · `sessionWatch.mjs`(R1′) · `market-open-probe.mjs`(R2) · ARCHITECTURE §4.7 · §10-4·5 실물 | `trading-engineer` |
| `AW-1`: `marketOpenProbe.ts`(R3·R4) · `schedule.ts` 반환 확장 · `export` 키워드 4+2 · `index.ts` 1줄 | `trading-engineer` (창·기동 판정·동기 구간이 본체 · 렌더러 변경 0 → `dashboard-designer` 배정 없음) |
| `AW-1`: `G-AW1` + 역주입 | `trading-engineer` |
| `AW-2`: `createSessionWatch`(R5) · `daemon.mjs`(R6) · `G-AW2` | `trading-engineer` |
| 리뷰 (`guess:` 결측·감소의 접힘 · `race:` env↔runPremarket 동기 구간 · CLI 2분 중 재발화 · `idem:` 날짜 래치·재수화 · `stoploss:` 기동했는데 HOLIDAY 로 남는 경로 · `ratelimit:` 데몬 가동 중 확인 · `live:` 같은 문 · `bug:` 주말 개방) | `code-reviewer` (단계마다 · `AW-2` 는 `engine/daemon.mjs` 라 필수) |
| 커밋 `AW-1` · `AW-2` 각 1건 · (조건부) `AG` `:883` docs · `AG` 사실 12 보강 docs | `git-release-manager` (사용자 요청 시) |

---

## §12. 종결 조건 · 열린 질문

**종결:** `AW-1` — 구현 · 게이트 · 역주입 · 리뷰 차단 0 · §10-4 · **§10-5(개장일 증가 기록)** · §10-6(10/5 `CLOSED`/`UNKNOWN`) / `AW-2` — 구현 · 게이트 · 역주입 · 리뷰 차단 0 · §10-9. **둘 다 끝난 뒤에만** 백로그 `## 후보 AW` 삭제 · `docs/archive/` 이동 · `docs/STATUS.md` 이력. 한쪽만 끝났으면 상태 헤더에 `AW-1 완료 (<해시>) · AW-2 대기` 만 적는다(⛔ 구현 전 아카이브 금지). 종결 시 `CLAUDE.md` 헤더 ⛔ 후보: *"개장 판정에 `open` 을 쓰지 마라(휴장일 = 직전 거래일 시가) · 오버라이드를 목록·설정으로 넓히지 마라 · 주말 검사를 뒤로 옮기지 마라"* (인간 관문 문구는 `AI` 종결 때 — §2.4-4).

**열린 질문:**
1. ~~**(비차단 · 10/5 전 필수) 개장일 정규장 모의 서버 `volume` 이 2분 안에 증가하는가** — §10-5.~~ → **답: 증가한다 (§10-9 데몬 로그로 갈음 · 사용자 판정 2026-10-14).**
2. ~~**(비차단 · 사용자)** 9/24·9/25 09:15 이후 감시자 "데몬 미기동" 텔레그램을 받았는가(실보유가 있었다면) → §1.2-2 확정.~~ → **답: 받지 않았다 (2026-09-25 사용자).** "v8 이 모든 달력 휴장 평일에 오경보한다" 는 의심은 이 이틀에 대해 **재현되지 않았다** — 감시자 미설정(`WATCHDOG_INVOKE_KEY` 공란 → no-op)·실보유 0 등 다른 이유로 침묵했을 수 있어 **코드 경로의 참·거짓은 미확정**으로 둔다. v8 수정은 여전히 이 스펙 범위 밖(`AN` 소관).
3. **(비차단 · 기본 = 수용)** 확인 창(09:00~09:03) 뒤에 GUI 를 켠 오판일은 확인하지 않는다. 늦게 켠 날도 알림만 받으려면 별도 판정.
4. **(비차단 · 백로그 등록 대상)** §1.2-1 — 달력에 없는 임시공휴일에 2단계가 돌면 9/23 시세가 `quoteIsLive` 를 통과한다. 지금 막고 있는 것이 1단계 `asOfDate` 검사뿐인지(휴장일 지수 API 실측) 확인이 필요하다.
5. **(✅ 판정: 경보 안 함 · 2026-09-29 사용자 — 수용 · CLI 주석의 틀린 전제만 정정)** ~~**(비차단 · `AW-1` 리뷰 권고 · 수동 START 금지 규약 밖)** 달력 휴장 평일에 **수동 START 한 데몬**은 `HOLIDAY` 로 대기만 하는데(`daemon.mjs:586`), CLI 는 데몬 생존을 보고 `SKIPPED_DAEMON` 으로 빠져 GUI 알림이 0건이다 — 그날 실제로 장이 열리면 손절 감시 0 이 조용히 이어지고, 이미 떠 있는 데몬은 나중에 심은 env 를 받지 못한다. 달력 휴장 평일의 `SKIPPED_DAEMON` 을 경보 1건으로 올릴지 `AW-2` 착수 때 판정. (CLI 주석의 *"데몬이 떠 있으면 이미 거래일로 돈다"* 전제도 그때 고친다.)~~ 근거: 달력 휴장 평일 수동 START × 달력 오판(실제 개장)이 겹쳐야 도달하는 이중 희귀 경로이고, 수동 START 는 규약 밖이다.
6. **(수용 · `AW-1` 리뷰 권고)** CLI 는 build-plan 락을 잡지 않는다 — 휴장일 09:00~09:02 에 사용자가 브리핑을 수동 실행하면 두 프로세스가 각자 limiter 로 KIS 를 부른다. CLI 호출은 2건뿐이고 그 시각에 데몬이 없어 손절 감시 영향 0 이다.
7. **(해소 · `AW-1` 리뷰 권고)** `TOO_LATE` 판정이 09:05 분 안에 나오면 같은 분의 자동 START 슬롯이 오버라이드 뒤에 발화할 수 있어, 옛 문구(*"지금 데몬이 꺼져 있어…"*)가 거짓이 될 수 있었다 → 사실형 문구로 교체(R4-2 `<TOO_LATE>`).

> 투자 자문 아님 — 모의투자 도구의 휴장일 판정 안전망 스펙이다. 모의투자 성과는 실거래를 보장하지 않는다.
