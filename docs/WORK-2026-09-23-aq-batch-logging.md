# 스펙: 후보 `AQ` — GUI 가 spawn 하는 **배치의 출력을 파일로 보관한다**

- **상태:** 승인 대기 → 구현 대기 (⚠️ **착수 시점 제약 있음** · §7)
- **출처:** 백로그 `## 후보 AQ`(2026-09-23 등록) · 2026-09-23 `AG` 관측 1일차 실패 원인 복원 불가
- **크기:** S (공용 껍데기 1곳 + 호출부 3곳 + 보존 정리 + 게이트 2건)
- **토큰 영향:** LLM 호출 증감 **+0회/일** · KIS 호출 증감 **+0건/일** (전부 로컬 파일 I/O)
- **비용 영향:** **0** (제0원칙 대상 아님 — 유료 인프라·의존성 추가 0)

---

## §0. 한 문장

**GUI 가 spawn 하는 배치 3종(`premarket` · `settle-day`/`core-monthly` · `rollover-lines`)의 stdout·stderr 를
`<STOCK_ROOT>/logs/<이름>-<KST 날짜>.log` 에 `scrub()` 를 통과시켜 append 한다. 보존 30일.**

⚠️ **"로그를 더 찍자" 가 아니다.** 자식들은 이미 충분히 적는다 — **아무도 보관하지 않는 것**이 결함이다.
그래서 이 스펙은 `scripts/` 에 **한 줄도 넣지 않는다**(§8).

---

## §1. 판정 — **결함이다 · 범위는 공용 껍데기까지 넓힌다**

### 1.1 사실관계 (전부 코드로 확인 · 2026-09-23)

| 사실 | 근거 |
|------|------|
| `logs/` 에 데몬 로그만 있다 | `daemonControl.ts:582-586` — `logs/daemon-<KST날짜>.log` · `stdio: ['ignore', logFd, logFd]` |
| `gui/main/childProc.ts` 에 **파일 쓰기 0건** | 전 파일 확인 — `run()` 은 stdout/stderr 를 버퍼에 모아 **반환만** 한다(`:114-125`) |
| 버퍼는 **16KB 에서 앞이 잘린다** | `CAPTURE_MAX = 16_000` · `capTail()` 이 앞을 버린다(`:87-90`) |
| 결과는 메모리 변수에만 산다 | `premarket.ts:303` · `:487-509` — GUI 를 껐다 켜면 사라진다(`:128` 주석이 이미 인정) |
| `stderrTail` 은 화면 전용 | `premarket.ts:506` · `:634` 가 텔레그램에서 **명시적으로 제외**(경로·환경 문자열 유출 방지) |

### 1.2 범위 판정 — **`childProc.run` (공용) · 단 로깅은 옵트인**

> ⚠️ **백로그·의뢰문의 "소비자 6개" 는 과대집계다 (이 스펙이 정정한다).**
> `run` 을 실제로 부르는 모듈은 **4개**다 — `premarket.ts` · `postmarket.ts` · `rollover.ts` · `daemonControl.ts`.
> `settings.ts:22` 와 `index.ts:19` 는 **`loadMaskTargets` 만** import 한다(자식을 돌리지 않는다).

| 소비자 | 무엇을 돌리나 | 로깅 | 근거 |
|--------|--------------|------|------|
| `premarket.ts:467` | `scripts/premarket.mjs` (최대 10분 · 하루 2회 무인) | ✅ `premarket` | 실패하면 **그날 신규 진입 0** · 이 후보의 출처 |
| `postmarket.ts:140` (`defaultRunner.exec`) | `settle-day.mjs`(~5분) · `core-monthly.mjs`(~35분) | ✅ `settle-day` · `core-monthly` | 월 1회 35분 KIS 배치가 실패하면 **다음 달까지 모른다** |
| `rollover.ts:173` | `scripts/rollover-lines.mjs` | ✅ `rollover` | 실패 시 **익일 손절선이 어제 값으로 남는다**(CLAUDE.md `Y-5` 조항) |
| `daemonControl.ts:833` | `scripts/telegram-test.mjs` (알림 1건) | ⛔ **제외** | §1.3 |

**넓히는 것이 크기를 키우지 않는다.** 껍데기 한 곳(`run`)에 옵션 1개를 더하고 호출부 3곳이 이름을 준다.
⛔ **소비자별 로깅 구현을 따로 만들지 마라** — 마스킹 규칙이 두 벌이 되는 순간 한쪽만 갱신되어 조용히 샌다
(`childProc.ts:8` 주석이 이미 그 이유를 갖는다).

### 1.3 `daemonControl.ts` 의 텔레그램 자식을 **제외하는 이유** (⛔ 나중에 더하지 마라)

1. **봇 토큰이 URL 경로에 있다**(`G-TG5`). `scrub()` 의 `\d{8,}` 은 토큰의 **숫자 접두부만** 지우고
   `:AAH…` 뒷부분 35자는 **영숫자라 남는다**. 화면(휘발)과 달리 **파일은 영속**이다.
2. 진단 가치가 0 에 가깝다 — 출력이 수 줄이고, 발송 성공/실패/미설정은 이미 `##TELEGRAM:SKIPPED##` 마커와
   `console.error` 가 가른다(`daemonControl.ts:845` 부근).
3. 엔진 쪽 텔레그램 로그는 이미 `logs/telegram.log` 가 소유한다(`engine/notify/telegram.mjs:34`).

→ §2 규칙 1 의 옵트인 인자를 **주지 않는다**. `G-AQ1 ⓑ` 가 "0건" 으로 잠근다.

### 1.4 `state/` 산출물 덮어쓰기는 **다른 축이다** (백로그 판정 4 · 이 스펙이 닫는다)

2026-09-23 에 09:09 수동 재실행이 09:03 자동 실행의 증거를 덮었다. **로그 보관이 이것을 얼마나 푸는가** —
`scripts/premarket.mjs:101-114` 의 `runStage` 를 읽어 확정했다:

| 증거 | 어디로 가나 | 로그로 복원되나 |
|------|------------|----------------|
| 단계 진행·실패 스테이지 | `premarket.mjs` stderr (`▶ 단계 — 스크립트`) | ✅ |
| **후보 제외 사유** (`제외:` 줄) | `build-plan.mjs` stderr → `stdio: 'inherit'` 로 상위에 흐른다 | ✅ **복원된다** |
| 원시 후보 수·전일종가 대체 건수 | `screen-candidates.mjs` **stderr** → inherit | ✅ |
| `PREMARKET_RESULT` 마커·요약 | `premarket.mjs` stdout | ✅ |
| **1단계 후보 목록 JSON 전문** | `screen-candidates.mjs` **stdout** → `capture: true` 라 **상위로 안 흐른다** · `state/premarket-stage1-<날짜>.json` 만 갖는다 | ❌ **복원 안 된다** |

**판정:** *"왜 실패했는가"* 는 **로그만으로 복원된다**(이 후보의 목적 전부). *"그때 후보 목록이 무엇이었나"* 는
복원되지 않는다 — 그것을 고치려면 `premarket.mjs` 를 고치거나 산출물 세대 보존을 만들어야 하는데 **둘 다 §8 금지**다.

→ **산출물 세대 보존은 이 스펙의 범위가 아니다.** 필요하면 **별도 후보**로 등록한다(⛔ 여기에 끼워 넣지 마라).
단 **append 규칙(§2 규칙 5)이 같은 유형의 재발을 로그 축에서는 막는다** — 09:09 재실행이 09:03 의 로그를
덮지 않는다. 이것이 append 를 고르는 이유이고 `truncate` 는 **같은 결함의 재생산**이다.

---

## §2. 규칙 (결정론적)

### 규칙 1 — `run()` 에 **옵트인 로그 인자**를 더한다

```
run(cmd, args, cwd, timeoutMs, extraEnv, log?)
    log = { dataRoot: string, name: string }   // 없으면 오늘과 완전히 동일하게 동작한다
```

1. `log` 가 없으면 **파일을 만들지 않는다**(현재 동작 그대로).
2. **반환값은 로깅 유무와 무관하게 같다** — 기존 소비자 코드는 반환 타입을 손대지 않는다.
3. `name` 은 **호출부의 리터럴**이다. ⛔ `args` 에서 스크립트 이름을 **파생시키지 마라** — 파생은 다음에 추가되는
   자식을 **아무도 모르게 로깅 대상으로 만든다**(무엇이 파일에 남는지를 스펙이 답해야 하는 축과 정면으로 어긋난다).
4. 허용 리터럴은 **4개뿐**이다: `premarket` · `settle-day` · `core-monthly` · `rollover`.
   ⛔ `daemon` 을 쓰지 마라(데몬 로그와 같은 파일에 섞인다).
5. `postmarket.ts` 의 `PostmarketStepRunner.exec` 에 **4번째 인자 `logName: string`** 을 더한다.
   호출부가 `'settle-day'` · `'core-monthly'` 를 준다. ⛔ `postmarket.ts` 안에서 파생시키지 마라(규칙 1-3 과 같은 이유).
   ⚠️ 테스트 주입 러너(`_setStepRunnerForTest`)도 시그니처가 바뀐다 — **컴파일이 잡는다**(의도된 것).
   `rollover` 단계는 `runRollover` 를 거치므로 `rollover.ts` 의 호출부 1곳이 이미 덮는다(⛔ 이중 로깅 금지).

### 규칙 2 — 새 모듈 `gui/main/logSink.ts` 가 **경로·날짜·정리**를 소유한다

**왜 새 파일인가.** `kstDate()` 가 지금 `daemonControl.ts:220` 에 **module-private** 로 있다.
`childProc.ts` 가 그것을 import 하면 **순환 import**(daemonControl → childProc → daemonControl)가 되고,
복사하면 **날짜 함수가 두 벌**이 된다(리포가 반복해 막은 유형 — `daemonPid.mjs` 사본 3벌 전례).

`logSink.ts` 의 공개 표면(그 밖에는 만들지 않는다):

| 이름 | 하는 일 |
|------|---------|
| `kstDate(d?)` | `daemonControl.ts:220` 에서 **옮겨 온다**(복사 아님 · 그쪽은 import 로 바꾼다) |
| `logDir(dataRoot)` | `resolve(dataRoot, 'logs')` — 경로 리터럴의 유일한 소유자. `daemonControl.ts:582` 도 이것을 쓴다 |
| `dailyLogPath(dataRoot, name, d?)` | `logDir/<name>-<kstDate>.log` |
| `createLogSink(dataRoot, name, scrubFn)` | 규칙 3. **실패하면 `null`** |
| `pruneLogs(dataRoot, opts?)` | 규칙 6 |

⚠️ `logSink.ts` 는 **`electron` 을 import 하지 않는다**(`node:fs`·`node:path` 만). 게이트가 `require` 로 직접 돌린다.
⛔ `scrub` 을 여기로 옮기지 마라 — 마스킹의 소유자는 `childProc.ts` 하나이고, sink 는 **주입받는다**(순환 방지).

### 규칙 3 — 쓰기는 **줄 단위 스트리밍 append** 다

1. `createLogSink` 는 `mkdir -p logs` 후 `createWriteStream(path, { flags: 'a', mode: 0o600 })` 를 연다.
2. 자식의 `data` 이벤트마다 **디코딩은 1회**(`d.toString('utf8')`)이고, 그 문자열이 **화면 버퍼와 파일 양쪽**으로 간다.
3. **줄 단위 버퍼링** — `pending += s` 후 `\n` 이 나올 때까지 잡고 있다가, **완전한 줄만** `scrubFn(line)` 해서 write 한다.
   - ⚠️ **이것이 마스킹의 정확성 조건이다.** 청크 경계에서 앱키 40자가 쪼개지면 청크 단위 `scrub` 은
     **평문을 파일에 남긴다**(화면은 휘발이지만 파일은 영속이다). 마스킹 대상(앱키·계좌번호·URL)은
     **줄바꿈을 포함하지 않으므로** 줄 경계에서는 안전하다.
   - `pending` 이 **64KB** 를 넘으면 강제로 `scrub` 후 flush 하고 비운다(메모리 상한 · 안전장치).
4. 자식 종료 시 `pending` 이 남았으면 `scrub` 후 **개행을 붙여** flush 하고 `end()` 를 부른다.
   ⛔ **`end()` 의 완료를 기다려 `run()` 의 resolve 를 늦추지 마라**(best-effort).
5. **스트리밍이라 16KB 상한을 우회한다** — 파일은 **전문**을 갖고 타임아웃 강제 종료(`code: null`)에도 그때까지가 남는다.
   ⛔ 그렇다고 `CAPTURE_MAX` 를 올리지 마라(화면 tail·마커 파싱 축은 오늘 그대로가 옳다).

### 규칙 4 — 헤더·푸터 (같은 파일 안에서 실행을 가른다)

```
===== <ISO8601> START <name> =====
args: <scrub(args.join(' '))>
… 자식 출력 …
===== <ISO8601> END <name> code=<n|null> ms=<경과> =====
```

- 헤더·푸터도 **`scrub` 를 통과한다**(예외 0건 · 규칙 7).
- ⛔ **`extraEnv` 를 적지 마라.** 오늘은 무해하지만(`STOCK_ROOT`·`TRADING_MODE`) 다음에 키가 하나 들어오면
  그날부터 조용히 샌다. **기록 대상은 `args` 뿐**이다(`--env-file=<경로>` 는 §5 규칙에 따라 허용).
- `code=null` 은 **타임아웃 강제 종료**다 — 이 한 줄이 "35분 배치가 왜 반토막 났나" 를 가른다.

### 규칙 5 — **append 만 한다**

같은 날 같은 이름의 재실행은 **같은 파일 뒤에 붙는다**(⛔ truncate 금지 · §1.4).
헤더의 ISO 시각이 09:03 자동분과 09:09 수동분을 가른다.

### 규칙 6 — 보존 **30일** · 지우는 주체는 **GUI 기동 시 1회**

1. `pruneLogs(dataRoot, { days = LOG_RETENTION_DAYS, now = new Date() })` — `LOG_RETENTION_DAYS = 30`,
   **리터럴의 소유자는 `logSink.ts` 하나**다.
2. 대상 판정 (**전부 만족해야 삭제**):
   - `logDir` **최상위**의 항목일 것 (`readdirSync(..., { withFileTypes: true })` 의 `isFile()` 만)
   - 이름이 `/^[a-z][a-z0-9-]*-(\d{4})-(\d{2})-(\d{2})\.log$/` 에 맞을 것
   - 그 날짜가 **유효한 달력 날짜**일 것(파싱 후 왕복 일치 · 아니면 **건너뛴다**)
   - 그 날짜가 **오늘(KST) − 30일보다 과거**일 것
3. ⛔ **`mtime` 으로 판정하지 마라** — 백업·복사가 값을 바꾼다. **이름이 사실이다.**
4. 🚨 **지우면 안 되는 것이 같은 디렉터리에 있다 — 이것이 이 규칙의 가장 날카로운 지점이다:**
   - `logs/telegram.log` — **날짜 없는 누적 파일**(`engine/notify/telegram.mjs:34`). 이름 규약에 안 맞아 제외된다.
     ⛔ 정규식을 `\.log$` 로 넓히면 **발송 이력이 통째로 사라진다**.
   - `logs/monthly-track/YYYY-MM.json` — **디렉터리**(`scripts/core-monthly.mjs:317` · 월간 트랙 원장).
     ⛔ 재귀 삭제·`rmSync(recursive)` 금지.
5. **데몬 로그도 같은 대상이다**(`daemon-<날짜>.log` 가 규약에 맞는다 — 백로그의 *"같이 판정하는 것이 자연스럽다"* 를 이렇게 닫는다).
   ⚠️ **오늘 파일은 30일 조건이 자연히 배제한다**(열려 있는 fd 를 지우는 일이 없다).
6. 호출 시점: `index.ts` 의 앱 ready 직후 **1회**, `try/catch` 로 감싸고 실패는 `console.error` 1줄.
   ⛔ 주기 타이머·배치 경로에서 부르지 마라(35분 배치 도중에 도는 삭제는 만들 이유가 없다 · YAGNI).

### 규칙 7 — **파일에 들어가는 모든 문자열은 `scrub()` 를 통과한다** (예외 0건)

**무엇이 들어올 수 있는가 — 스펙의 답:**

| 들어올 수 있는 것 | 지워지나 | 근거 |
|-------------------|---------|------|
| KIS 앱키·시크릿 (예외·스택트레이스) | ✅ | `maskTargets` 값 대조(`childProc.ts:46-51`) |
| 계좌번호(`KIS_CANO`)·주문번호 | ✅ | `/\d{8,}/` — ⚠️ 종목코드 6자리는 **남는다**(의도 — 진단에 필요하다) |
| URL 내 자격증명 `//user:token@` | ✅ | `scrub` 1번 규칙 |
| **텔레그램 봇 토큰** | ⚠️ **규칙 8 로 막는다** | 오늘의 `scrub` 은 숫자 접두부만 지운다 |
| **Supabase service role key** | ⚠️ **규칙 8 로 막는다** | 오늘은 대상이 아니다 |
| 파일 경로·환경 문자열 | ❌ **허용** | §5 |

### 규칙 8 — `loadMaskTargets` 의 키 집합을 **4종**으로 넓힌다

```
KIS_APP_KEY · KIS_APP_SECRET · TELEGRAM_BOT_TOKEN · SUPABASE_SERVICE_ROLE_KEY
```

- **`.env` 의 값 대조**라는 원리는 그대로다(배열 리터럴 1줄). 길이 8 미만은 오늘처럼 제외한다.
- ⛔ **정규식으로 토큰 "형태" 를 추정해 지우지 마라** — 오탐이 진단 문구를 뭉개고, 실패하면 아무도 모른다.
- ⛔ `SUPABASE_ANON_KEY` 는 넣지 마라 — **공개값**이다(웹 번들에 들어간다). 마스킹하면 진단만 어려워진다.
- ⚠️ **부수 효과가 안전 방향이다** — 지금 화면 `stderrTail` 과 `rollover` 텔레그램 요약에도 같은 `scrub` 이 걸리므로,
  이 1줄이 **로그 이전에 화면·알림에서 토큰이 새는 경로를 함께 닫는다**.

### 규칙 9 — **로그 쓰기 실패가 배치를 막지 않는다** (`AJ` 승계)

1. `createLogSink` 가 던질 수 있는 지점(`mkdir` · `open` · 권한 · `logs` 가 파일로 존재)은 **전부 `null` 반환**으로 접는다.
2. `run()` 은 `sink === null` 이어도 **자식을 그대로 spawn 하고 같은 값을 반환한다**.
3. 스트림의 `'error'` 이벤트는 sink 를 버리고 이후 write 를 무시한다. **자식은 계속 돈다.**
4. 실패는 `console.error` 1줄로만 남긴다(⛔ 텔레그램 금지 — 알림 채널은 손절 경보의 자리다).

> *"브리핑이 안 도는 것이 로그가 없는 것보다 나쁘다."* — 알림 설정 하나가 그날 손절 감시를 0으로 만드는
> 것이 더 나쁘다는 `AJ` 판정과 **같은 축**이다.

---

## §3. 불변식

1. **로그 쓰기 실패는 배치를 막지 않는다** — spawn 은 무조건 돈다. `run()` 의 반환값은 로깅 유무와 무관하다.
2. **파일에 들어가는 모든 문자열은 `scrub()` 를 통과한다** — 헤더·푸터·잔여 flush 포함, 예외 0건.
3. **마스킹 규칙의 소유자는 `scrub()` 하나다** — 로그 전용 마스킹 규칙을 만들지 않는다.
4. **append 만 한다** — 같은 날 재실행이 앞 실행의 로그를 덮지 않는다.
5. **로그는 로컬 파일에만 간다** — 텔레그램·Supabase·원격 어디에도 싣지 않는다(`premarket.ts:634` 판단 유지).
6. **코드 루트(`roots.repo`)에는 쓰지 않는다** — 쓰기 대상은 `STOCK_ROOT`(데이터 루트) 뿐이다.
7. **삭제 대상은 "이름 규약 일치 + 최상위 파일 + 30일 초과"** 셋을 모두 만족하는 것뿐이다.
8. **`state/` 에는 한 바이트도 쓰지 않는다** — 이 스펙이 만드는 쓰기는 `logs/` 뿐이다.
9. **`scripts/`·`engine/` 는 한 줄도 바뀌지 않는다**(§8).

---

## §4. 변경 대상

| 파일 | 변경 | 비고 |
|------|------|------|
| `gui/main/logSink.ts` | **신규** — 규칙 2·3·6 | `electron` import 0건 |
| `gui/main/childProc.ts` | `run()` 6번째 인자 · sink 배선 · `loadMaskTargets` 키 4종(규칙 8) · 모듈 주석 갱신 | 마스킹 소유권은 그대로 |
| `gui/main/premarket.ts` | `run(...)` 에 `{ dataRoot: roots.data, name: 'premarket' }` | 1줄 |
| `gui/main/rollover.ts` | 같은 형태 · `name: 'rollover'` | 1줄 |
| `gui/main/postmarket.ts` | `exec` 에 `logName` 인자 추가 + 호출부 2곳 | 주입 러너 시그니처 변경(컴파일이 잡는다) |
| `gui/main/daemonControl.ts` | `kstDate` 정의 **삭제** → `logSink` import · 로그 경로를 `logDir()` 로 · ⛔ `runChild` 에는 인자 **주지 않는다** | 사본 제거 |
| `gui/main/index.ts` | ready 직후 `pruneLogs(roots.data)` 1회 | try/catch |
| `scripts/test-gate.mjs` | `G-AQ1` · `G-AQ2` 신규 | §6 |
| `docs/COMMANDS.md` | "로그 보는 법" 에 배치 로그 4종 추가 | 문서 1줄 |

**마이그레이션: 불필요.** 상태 스키마(ARCHITECTURE §4) 변경 0건 · `state/` 파일 형식 변경 0건 ·
DB 스키마 변경 0건. 기존 `logs/` 는 그대로 읽히고, 정리 규칙은 **기존 데몬 로그에도 그대로 적용된다**
(⚠️ 첫 실행에서 30일 넘은 데몬 로그가 지워진다 — **의도된 동작**이고 규칙 6-4 의 예외 2종은 보호된다).

---

## §5. 왜 경로·환경 문자열은 **로그에 허용**하는가 (텔레그램과 다른 판정)

`premarket.ts:634` 가 텔레그램에서 `stderrTail` 을 뺀 이유는 *"제3자 채널로 나간다"* 이다.
**텔레그램 메시지는 봇·서버·다른 기기 화면을 지나지만, 로그 파일은 사용자 PC 의 데이터 루트에 남는다**
(그 PC 에는 `.env` 원본이 이미 있다). 경로를 지우면 *"어느 폴더의 `state/` 를 봤는가"* — **`STOCK_ROOT` 미주입
사고의 유일한 단서**가 사라진다.

⛔ 그러므로 **로그 파일을 텔레그램·Supabase·원격 로그에 싣는 기능을 만들지 마라**(불변식 5).
이 판정의 전제가 *"로컬에만 남는다"* 이기 때문이다.

---

## §6. 게이트 — `G-AQ1` · `G-AQ2` (신규 2건)

> 전제: `npm --prefix gui run build:main` 이 선행한다. 두 게이트 모두 **`gui/dist/main/*.js` 를 `createRequire` 로
> 돌린다** — `G-M34`·자동 START 게이트가 쓰는 **기존 규약 그대로**이고(`test-gate.mjs:1486-1494`),
> ⛔ **esbuild·TS 트랜스파일 의존성을 test-gate 에 들이지 마라**. 산출물이 없으면 **skip 이 아니라 실패**다.

### `G-AQ1 ★ GUI 배치의 자식 출력이 마스킹을 거쳐 파일에 보관된다 (후보 AQ · 배선 + 유출 + 실패 격리)`

| 항목 | 무엇을 재는가 | 판독 방법 | 역주입(빨강 확인) |
|------|--------------|-----------|------------------|
| **ⓐ 성질: 전문이 파일에 남는다** | 실제로 자식을 돌려 **파일 내용**을 본다(⛔ 대리 지표 금지) | `childProc.js` 를 require → 임시 `dataRoot` 에 `.env`(가짜 KIS 키 40자 · 가짜 봇 토큰) 작성 → `loadMaskTargets(dataRoot)` → `run(process.execPath, ['-e', <stdout/stderr 여러 줄 + 20KB 출력>], cwd, 10_000, {}, { dataRoot, name: 'gate-probe' })`. 파일 `logs/gate-probe-<오늘KST>.log` 가 존재하고 ① `/^===== .+ START gate-probe =====$/m` 1건 ② `/ END gate-probe code=0 /` 1건 ③ **16KB 를 넘는 본문 전체**가 남아 있다(`CAPTURE_MAX` 우회 확인) | `sink` 배선을 지우면 파일 부재로 빨강 · `flags:'a'` 를 `'w'` 로 바꾸면 ⓑ 가 빨강 |
| **ⓑ append** | 재실행이 앞 실행을 덮지 않는다 | 같은 `name` 으로 **2회** 돌린 뒤 `START` 헤더가 **정확히 2건** | `'w'` 로 바꾸면 1건 → 빨강 |
| **ⓒ 유출 0건 — 줄 경계 분할 포함** | **마스킹이 청크 경계에서 새지 않는다** | 자식이 앱키를 **여러 write 로 쪼개** 내보내고(`process.stdout.write(k.slice(0,7)); …`) 파일에 **평문 0건** · `[KIS 키 마스킹됨]` ≥1건. 같은 방식으로 **봇 토큰**·**8자리 이상 숫자**도 평문 0건 | 줄 버퍼링을 지우고 청크 단위 `scrub` 으로 되돌리면 **빨강**(← **이 게이트의 존재 이유**) · 규칙 8 의 `TELEGRAM_BOT_TOKEN` 을 빼면 빨강 |
| **ⓓ 실패 격리** | **로그를 못 써도 자식은 돈다** | `logs` 경로에 **파일**을 미리 만들어 `mkdir` 을 실패시킨 뒤 `run(...)` → 반환 `code === 0` 이고 `stdout` 이 정상 · 예외 0건. 함께 `createLogSink(...)` 가 `null` 을 돌려주는지 값 단언 | `createLogSink` 실패를 `throw` 로 바꾸면 빨강 |
| **ⓔ 배선 · 호출부 리터럴** | **어느 자식이 로깅되는가가 소스에 고정돼 있다** | 소스 grep — `premarket.ts` 에 `name: 'premarket'` 1건 · `rollover.ts` 에 `name: 'rollover'` 1건 · `postmarket.ts` 에 `'settle-day'`·`'core-monthly'` 각 1건 · **`daemonControl.ts` 의 `runChild(` 호출 인자에 `name:` 0건**(§1.3) | 텔레그램 호출에 로깅을 붙이면 빨강 |
| **ⓕ 사본 0건** | `kstDate` 정의가 **한 곳**이다 | `gui/main/**/*.ts` 에서 `/function kstDate\s*\(/` **정확히 1건**(= `logSink.ts`) · `daemonControl.ts` 가 `from './logSink'` 를 import | `daemonControl.ts` 에 정의를 되살리면 빨강 |

### `G-AQ2 ★ 로그 보존 정리가 대상만 지운다 (후보 AQ · 삭제 안전)`

| 항목 | 무엇을 재는가 | 판독 방법 | 역주입(빨강 확인) |
|------|--------------|-----------|------------------|
| **ⓐ 보존 리터럴 1곳** | 일수의 소유자가 하나다 | `logSink.ts` 에 `/LOG_RETENTION_DAYS\s*=\s*30/` 1건 · `gui/main` 나머지에서 `LOG_RETENTION_DAYS =` **0건** | 사본을 만들면 빨강 |
| **ⓑ 성질: 지울 것만 지운다** | **픽스처 전수**로 잰다 | 임시 `logs/` 에 ① `daemon-<오늘>.log` ② `premarket-<29일 전>.log` ③ `premarket-<31일 전>.log` ④ `daemon-<400일 전>.log` ⑤ `telegram.log` ⑥ `monthly-track/2026-09.json`(디렉터리 안) ⑦ `daemon-2026-13-45.log`(불가능한 날짜) ⑧ `메모.txt` 를 만들고 `pruneLogs(dataRoot, { now: 고정시각 })` → **③④만 삭제** · 나머지 6종 **전부 생존**(존재 단언) | 정규식을 `/\.log$/` 로 넓히면 ⑤ 가 사라져 빨강 · `recursive: true` 로 바꾸면 ⑥ 이 사라져 빨강 · 날짜 왕복 검사를 빼면 ⑦ 이 사라져 빨강 · `mtime` 판정으로 바꾸면 ②가 사라져 빨강(픽스처가 방금 만든 파일이다) |
| **ⓒ 기동 배선** | 정리가 **실제로 불린다** | `index.ts` 소스에 `pruneLogs(` 1건 · `try` 블록 안 · `gui/main` 다른 파일에서 `pruneLogs(` **0건**(배치 경로 호출 금지) | 호출을 지우면 빨강 |

- **ⓐ·ⓔ·ⓕ·ⓒ 는 소스 판독, ⓐ(G-AQ1)·ⓑ·ⓒ(G-AQ1)·ⓓ·ⓑ(G-AQ2) 는 값 단언**이다 — CLAUDE.md 규약대로 **함께** 둔다.
- ⛔ **역주입 판정은 `exit code` 로만 한다** — 테스트 이름·출력 문자열 grep 금지(`Z-1` 이 값을 치렀다).
- ⛔ **함수 경계를 자르는 판독은 쓰지 않는다**(전부 개수·값 단언). 만약 쓰게 되면 `/\r?\n\}(\r?\n|$)/` 를 쓴다
  (⚠️ `.gitattributes` 의 `*.ts text eol=lf` — `.ts` 는 LF · `.tsx` 는 CRLF).
- ⚠️ **ⓒ(G-AQ1) 는 반드시 직접 역주입해 본다** — 청크 단위 `scrub` 은 **대부분의 실행에서 초록**이다
  (앱키가 청크 경계에 걸리는 날에만 샌다). 초록인 채로 결함이 사는 전형적 유형이다.

---

## §7. 🚨 착수·커밋 시점 제약 — **다음 세션이 이것을 모르고 커밋하면 관측이 오염된다**

- ⛔ **`AG` 관측 3거래일이 끝나고 `AG` 가 종결되기 전까지 `gui/main/**` 을 건드리지 마라.**
  관측 전제가 *"`0a54ca6` 이후 무변경"* 이고, **이 스펙의 변경은 전부 `gui/main/` 이다**(§4) —
  그중 `premarket.ts`·`daemonControl.ts` 는 **아침 경로 그 자체**다.
- ⛔ **게이트 `G-AQ1`·`G-AQ2` 도 함께 미룬다** — 구현 없이 넣으면 소스 grep 이 **즉시 빨강**이다.
- ⚠️ **역설 인정.** 이 결함 때문에 `AG` 관측의 증거력이 떨어진다(2026-09-23 이 그 실례다).
  그래도 **관측 중 변경이 더 나쁘다** — 관측이 측정하는 것이 *"무변경 상태에서 무인 실행이 도는가"* 이기 때문이다.
  관측 기간의 실패는 **사용자가 화면 스크린샷으로** 남긴다(⛔ 이것을 근거로 앞당기지 마라).
- **커밋은 2개로 가른다** (⛔ 한 커밋으로 묶지 마라 — 축이 다르다):
  1. **① 로깅(tee)** — `logSink.ts`(정리 제외) + `childProc.ts` + 호출부 3곳 + `daemonControl` 사본 제거 + `G-AQ1`
  2. **② 보존 정리** — `pruneLogs` + `index.ts` 배선 + `G-AQ2`
     (②는 **파일을 지우는** 동작이라 되돌리는 결정이 ①과 독립이어야 한다)
- 이 스펙은 그때까지 `docs/` 에 **진행 중**으로 남는다(⛔ 구현 전 아카이브 금지 — 2026-08-31 실패 사례).

---

## §8. 비범위 (⛔)

- ⛔ **`scripts/premarket.mjs` 와 하위 5스크립트에 로깅을 심지 마라** — 그쪽은 이미 stdout·stderr 를 낸다.
  **보관은 호출자(GUI)의 책임**이고, 아침 경로 코드 변경은 `AG` 관측 전제를 깬다.
- ⛔ **`stderrTail` 을 텔레그램에 싣지 마라**(`premarket.ts:634` 판단 유지).
- ⛔ **로그 파일을 원격(Supabase·텔레그램)으로 보내지 마라** — §5 판정의 전제가 무너진다.
- ⛔ **`state/` 산출물 세대 보존을 여기에 끼워 넣지 마라**(§1.4 — 별도 후보).
- ⛔ **GUI 에 로그 뷰어 화면을 만들지 마라** — 요청되지 않았다. 파일은 탐색기로 연다(YAGNI).
- ⛔ **실패 텔레그램의 *문구* 를 고치지 마라 — 그것은 후보 `AV` 다**(2026-09-23 등록). 이 스펙은
  *"`stderr` 를 보관해 **안내가 가리키는 곳을 실재하게** 만든다"* 까지이고, **두 상황이 같은 문장인 것**
  (08:37 시가 미형성 ↔ 09:03 조건 불충족이 한 글자도 다르지 않았다)은 `AV` 가 `screening.reasons`
  집계로 푼다. **`AQ` 가 끝나도 그 문제는 남는다 — 축이 다르다.**
- ⛔ **`logs/telegram.log` 의 회전을 만들지 마라** — 이름 규약 밖이고 발송 이력 축이다(§9 열린 질문 2).
- ⛔ **로그 레벨·포맷 설정 플래그를 만들지 마라**(`.env`·설정 탭 모두) — 요청되지 않은 확장점.
- ⛔ **`daemonControl.ts` 의 데몬 로그 방식(`stdio: [..., logFd, logFd]`)을 파이프로 바꾸지 마라** —
  `§A-6` 그대로다(앱이 죽는 순간 자식 stdout 이 EPIPE 로 터져 **손절 감시 데몬이 뷰어와 함께 죽는다**).
- ⛔ **`CAPTURE_MAX`(16KB)·`TAIL_LINES` 를 손대지 마라** — 화면·마커 파싱 축은 오늘 그대로가 옳다.
- ⛔ **멀티바이트 청크 경계 깨짐을 이 스펙에서 고치지 마라** — 오늘의 `capTail` 이 이미 가진 성질이고(주석이 인정),
  증상은 화면·파일 모두 **글자 하나**다. 안전 축이 아니다.

---

## §9. 검증 방법

1. `npm --prefix gui run build:main` · `npm --prefix gui run build:renderer` — 컴파일(매 세션 필수).
   **`PostmarketStepRunner.exec` 시그니처 변경의 1차 확인이 이것이다.**
2. `node scripts/test-gate.mjs` — `G-AQ1` ⓐ~ⓕ · `G-AQ2` ⓐ~ⓒ 통과.
   **역주입 9종**(G-AQ1: 5 · G-AQ2: 4)을 실제로 돌려 **`exit code` 로** 빨강을 확인한다.
   ⚠️ **`G-AQ1 ⓒ` 의 "청크 단위 scrub 으로 되돌리기" 는 반드시 직접 역주입한다**(§6 마지막 항).
3. **실물 1건 (드라이런 · 자금 영향 0):** `STOCK_ROOT` 를 **임시 디렉터리**로 돌린 GUI 에서
   재배치 미리보기(`--preview`)를 실행 → `logs/rollover-<오늘>.log` 에 헤더·본문·푸터(`code=0`)가 남는지 확인.
   ⚠️ **실데이터 루트에서 `apply-plan`·`rollover` 를 검증 목적으로 돌리지 마라**(CLAUDE.md 함정 — 실제 상태를 쓴다).
4. **유출 육안 확인 1건:** 위 로그 파일을 열어 **앱키·계좌번호·봇 토큰이 평문으로 없는지** 직접 본다
   (게이트는 가짜 키로 잰다 — 실키 1회 확인이 그 전제를 닫는다).
5. **보존 정리:** 임시 `logs/` 에 40일 전 이름의 더미 파일과 `telegram.log`·`monthly-track/` 을 만들고
   GUI 를 한 번 띄워 **더미만 사라졌는지** 확인.

---

## §10. 배정

| 작업 | 담당 |
|------|------|
| `logSink.ts` 신설 · `childProc.ts` sink 배선 · 규칙 8 키 확대 · 호출부 3곳 · `kstDate` 사본 제거 (**커밋 ①**) | `trading-engineer` |
| `pruneLogs` + `index.ts` 배선 (**커밋 ②**) | `trading-engineer` |
| `G-AQ1`·`G-AQ2` + 역주입 9종 | `trading-engineer` |
| `docs/COMMANDS.md` 로그 항목 1줄 | `trading-engineer` |
| 구현 리뷰 (특히 `secret:`·`atomic:` 축 — **영속 파일에 자식 stderr 를 붓는 설계**다) | `code-reviewer` |
| 실물 확인 3·4·5 | 사용자 |
| 커밋 2건 · 배포 | `git-release-manager` (사용자 요청 시) |

**화면 변경 0건** — `dashboard-designer` 배정 없음.

---

## §11. 종결 조건

- 구현(커밋 ①②) · `G-AQ1`·`G-AQ2` 통과 · 역주입 9종 빨강 확인 · 리뷰 차단 0건 · 실물 확인 3~5 완료.
- 그 시점에 백로그의 `## 후보 AQ` 절을 지우고, 이 파일을 `docs/archive/` 로 옮기고
  `docs/STATUS.md` 이력에 해시를 남긴다(⛔ 구현 전에 옮기지 마라 — 2026-08-31 실패 사례).
- **착수 선결:** `AG` 관측 3거래일 종료 + `AG` 종결(§7).

---

## §12. 열린 질문 (⚠️ **확인 필요** — 추측으로 메우지 않는다)

1. **데몬 로그의 일일 크기가 미실측이다.** 보존 30일의 디스크 상한을 계산할 수 없다.
   → 착수 시 `logs/daemon-*.log` 의 실제 바이트를 1회 확인한다. **수백 MB 를 넘으면 일수를 재판정한다**
   (⛔ 그 전에 용량 기준 회전을 만들지 마라 — 규칙이 둘이 되면 어느 쪽이 지웠는지 알 수 없다).
2. **`logs/telegram.log` 는 날짜 없는 무한 누적이다.** 이 스펙은 **건드리지 않는다**(§8).
   회전이 필요하다고 판단되면 **별도 후보**로 등록한다 — 발송 이력이라 삭제 축이 다르다.
3. **`settle-day`·`core-monthly` 가 `SUPABASE_SERVICE_ROLE_KEY` 를 출력에 실을 수 있는지 미확인.**
   규칙 8 이 값 대조로 선제 방어하지만, 그 방어는 **`.env` 에 그 키가 있을 때만** 동작한다
   (셸 환경변수로만 들어온 경우는 `scrub` 의 `process.env` 경로가 KIS 2종만 본다).
   → 리뷰 시 `process.env` 폴백도 4종으로 넓힐지 함께 판정한다.
4. **산출물 세대 보존(§1.4 ❌ 행)을 별도 후보로 등록할 것인가** — 사용자 판정 대상. 이 스펙은 열어 두기만 한다.

**※ 정보 제공 목적이며 투자 자문이 아닙니다.**
