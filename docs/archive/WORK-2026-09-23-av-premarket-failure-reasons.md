# 스펙: 후보 `AV` — 장전 브리핑 **실패 알림이 제외 사유를 구분한다**

- **상태:** ✅ **종결** — 커밋 `371fb16`(2026-09-23 · 리뷰 차단 0 · 게이트 569) · **실물 확인 2026-09-28**(§9-3 · `AG` 관측 2일차 실패 텔레그램: *"사유: 후보 15종목이 전부 제외됐다 — 제외 15건: 전략 조건 불충족(§7) 15"* · 경로 문자열 없음 · 사용자 텔레그램 화면)
- **출처:** 백로그 `## 후보 AV`(2026-09-23 등록) · `AG` 관측 1일차 텔레그램 원본(08:37 · 09:03 실패 문구가 한 글자도 같았다)
- **크기:** S (`build-plan.mjs` 제외 지점 23곳에 사유 코드 부착 + `premarket.mjs` 문구 1곳 + **텔레그램 `사유:` 경로 치환 1곳(R6)** + 게이트 1건 + 기존 게이트 1줄 보강)
- **범위 확대 (2026-09-23 사용자 판정):** 실패 텔레그램 `사유:` 줄의 **절대 경로 유출**을 이 후보에 포함한다(§2.4 · R6 · 게이트 ⓘⓙⓚ).
- **토큰 영향:** LLM 호출 증감 **+0회/일** · KIS 호출 증감 **+0건/일** (이미 내린 판정을 세기만 한다)
- **비용 영향:** **0** (제0원칙 대상 아님)
- **순서:** `AP`([`WORK-2026-09-23-ap-auto-start-badge-phase.md`](WORK-2026-09-23-ap-auto-start-badge-phase.md)) 다음 · **커밋은 후보별로 분리**

---

## §0. 목적

2단계가 *"후보 전부 제외"* 로 실패했을 때 알림이 **거부한 게이트별 건수**를 싣게 해서, *"정규장 체결 전에 돌렸다"* 와
*"오늘 조건에 맞는 종목이 없다"* 를 **텔레그램 한 통만으로** 구분할 수 있게 한다.

---

## §1. 사실관계 — 전부 코드로 확인 (2026-09-23)

| # | 사실 | 근거 (파일:줄) |
|---|------|---------------|
| 1 | 제외 사유는 **문자열 배열**로만 모인다 · 집계 없음 | `scripts/build-plan.mjs:1120` (`const skipped = []`) |
| 2 | 초안에는 **수치 3개만** 실린다 `{ inputs, accepted, skipped }` | `build-plan.mjs:1341` |
| 3 | 사유 문자열은 **stderr 로만** 나간다 (`  제외: <티커> <사유>`) | `build-plan.mjs:1345` |
| 4 | 실패 문구는 그 수치로만 만들어지고 **"위 stderr 의 "제외:" 줄"** 을 가리킨다 | `scripts/premarket.mjs:277-283` |
| 5 | 그 문구가 `e.message` 로 **텔레그램**(`:360-369`)과 **`PREMARKET_RESULT.reason`**(`:370-376` → GUI 화면 `DaemonControl.tsx:508`) 양쪽에 간다 | `premarket.mjs:358-377` |
| 6 | `screening` 의 소비자는 **`premarket.mjs` 하나**(+ `test-gate`) · `apply-plan` 은 초안을 통째로 읽어 계획 파일에 **그대로 싣지만 읽지 않는다** · 미러는 `candidates` 만 본다 | grep `screening` → 3파일 · `apply-plan.mjs:58`·`:823` · `engine/mirror/map.mjs:112-188` |
| 7 | 제외 지점(`skipped.push`)은 **23곳** — `main()` 20 · `allocateCandidates` 3 (`assignByPriority` 1곳은 `main` 20 에 포함 · 호출부 배열을 받아 직접 push) | §3 표 |
| 8 | **배정(§7 조건)이 시세 조회보다 먼저다** — `assignByPriority` 가 `:1233`, `getPrice`·`quoteIsLive` 는 `:1241-1255` | `build-plan.mjs:1233-1255` |
| 9 | `assignByPriority` 는 전략별 **조건 불충족 수(`condFail`)를 이미 센다** — 문구에 *"정원 소진/미적격 N개 · 후보 조건 불충족 M개"* 로 싣는다 | `build-plan.mjs:827` · `:837-849` |
| 10 | `G-AG10` 이 시세 지점마다 `quoteIsLive(` ~ `priceIsSane(` 구간에 **`/skipped\.push\(/`** 를 요구한다 | `scripts/test-gate.mjs:11937` |
| 11 | `G-AG11` 이 KIS 스텁으로 `premarket.mjs --stage 2` 를 **끝까지 돌리는** 하네스를 이미 갖는다(`agRun`·`agStubEnv`) | `test-gate.mjs:11846` · `:11965-12050` |
| 12 | 1단계 실패 알림은 **단계명 + 종료 코드**뿐이다(`runStage` 가 자식 stderr 를 `inherit`) | `premarket.mjs:101-114` · `:361-363` |
| 13 | `AQ` 이후 GUI 로 돌린 브리핑의 stdout·stderr 전문은 `logs/premarket-<KST날짜>.log` 에 남는다(명령줄 실행은 제외) | `gui/main/premarket.ts:486-487` · [AQ 아카이브](archive/WORK-2026-09-23-aq-batch-logging.md) §0 |
| 14 | 실패 텔레그램의 `사유:` 는 `e.message` **원문**이다 — 경로를 품는 분기가 **12곳**(§2.4 표) | `premarket.mjs:363` |
| 15 | 리포에 **경로 마스킹은 0건**이다. 있는 것은 전부 **비밀값** 마스킹 — `gui/main/childProc.ts::scrub`(자격증명·8자리+ 숫자) · `engine/notify/telegram.mjs::mask`(요청 URL·봇 토큰) · `engine/mirror/rest.mjs::scrubKey` · `engine/mirror/watchdog.mjs::scrubValues` · `engine/kis/auth.mjs::scrubSecrets` · `engine/accountLock.mjs::maskAccount`. **공통 패턴은 "알려진 값의 `split/join` 치환"** 이다 | grep `mask|scrub|redact` |
| 16 | 경로 루트의 소유자는 `engine/paths.mjs` — `DATA_ROOT`(`:69`)·`REPO_ROOT`(`:28`) export | `engine/paths.mjs` |

### 1.1 백로그와 달라진 사실 (정정)

1. 🚨 **백로그의 동기 사례 *"08:37 = 시가 미형성 15건"* 은 측정이 아니라 추정이고, 코드 순서(사실 8)와 맞지 않을 가능성이 크다.**
   `quoteIsLive` 는 **§7 배정을 통과한 후보만** 본다. 같은 1단계 후보가 09:0x 에 14건 조건 불충족이었다면, 08:37 에도
   그 14건은 **시세를 보기 전에** 조건으로 떨어졌을 것이다(지표는 1단계 파일에서 오고 시각에 따라 변하지 않는다) —
   즉 08:37 의 실제 분해는 **"조건 불충족 14 · 시가 미형성 1"** 이었을 개연성이 높다. 다만 확정할 수 없다:
   ① 08:37 의 stderr 는 보존되지 않았고(`AQ` 이전) ② `AG` §8-3 의 제외 사유 분해가 읽은
   `state/premarket-stage1-2026-09-23.json` 은 **④ 수동 전체 실행(~09:05 시작 · 초안 09:09:54)이 1단계를 다시 돌려 덮어쓴 파일**일
   수 있다(전체 실행도 1단계 파일을 쓴다 — `premarket.mjs:189` · `:349-351`). ✅ **확인됨(2026-09-23 · 사용자)** — 그 파일의
   mtime 은 **09:09** 다. 즉 09:03 자동 실행의 입력과 **다른 파일**이고, 분해는 ④ 수동 전체 실행의 것이다(`AG` §8-3 에 출처 정정 기록).
   → **이 스펙의 필요성은 흔들리지 않는다**(문구가 수치만 쓴다는 것은 코드 사실 2·4다). 흔들리는 것은 **문구 설계**다:
   *"시가 미형성"* 은 **1건일 때도 보여야 한다** — 상위 N개만 싣고 나머지를 합치면 바로 그 1건이 *"기타"* 에 묻혀,
   *"시간을 잘못 골랐다"* 신호가 *"살 게 없다"* 로 읽힌다. 그래서 §3 R4 는 **0이 아닌 사유를 전부** 싣는다.
2. **제외 지점 "20곳 이상" → 정확히 23곳**(사실 7).
3. **"`AQ` 가 끝나면 stderr 안내는 유효해진다" 는 GUI 실행에서만 참이다** — 명령줄 실행 로그는 `AQ` 대상이 아니다(사실 13).
   게다가 텔레그램만 받는 사용자에게 *"위 stderr"* 는 여전히 **위치가 없는 지시**다 → R5 가 정한다.
4. ⚠️ **`AW` 의 전제와 관련해 한 줄만 남긴다(이 스펙 범위 밖).** 사실 8 때문에 *"휴장일 → 전 종목 시가 미형성"* 도 성립하지
   않는다 — 조건으로 먼저 떨어진 후보는 시세를 보지 않는다. 또 휴장일 KIS 시세의 `stck_oprc` 는
   ✅ **2026-09-25(추석) 실측으로 닫혔다 — 0 이 아니라 직전 거래일 시가(>0)이고 종일 유지된다**
   ([`AW` 스펙 §1.1](WORK-2026-09-25-aw-holiday-misjudge.md)). 그래서 휴장일에 `open > 0` 은 개장을 뜻하지 않는다.

---

## §2. 판정

### 2.1 집계의 원천 — **`build-plan.mjs` 의 push 지점 하나다** (다른 후보 없음)

| 후보 원천 | 구조화된 사유를 갖는가 | 판정 |
|-----------|----------------------|------|
| `build-plan` stdout | ❌ `console.log` 사람용 3줄(`:1346-1348`) | 원천 아님 |
| `plan-draft-<날짜>.json` `screening` | ❌ 수치 3개(사실 2) | **그릇으로 쓴다** — 여기에 필드를 더한다 |
| `PREMARKET_RESULT` 마커 | ❌ `reason` 문자열 = `e.message` | 원천 아님(소비 쪽) |
| stderr `제외:` 줄 | 문자열 · 사람용 | ⛔ **사후 파싱 금지**(백로그 판정 유지 — 문구가 바뀌는 날 조용히 오분류) |
| **`skipped.push` 23지점** | **각 지점이 곧 "어느 게이트가 거부했는가"** 다 | ✅ **유일한 원천** — 여기서 코드를 붙인다 |

→ **`scripts/` 를 안 고치는 길은 없다.** 사유를 아는 코드는 push 지점뿐이고 그 결과를 구조로 내보내는 곳이 없다.
**최소 변경:** push 지점에 사유 코드를 붙이고(텍스트 불변) 초안 `screening` 에 **필드 1개**를 더한다. 문구는 `premarket.mjs` 1곳.

### 2.2 분류 체계 — **새로 발명하지 않는다: "거부한 게이트" = 이미 있는 분류다**

각 push 지점은 **이름 있는 게이트 함수 하나**(`quoteIsLive`·`priceIsSane`·`screenStatus`·`financialVerdict`·`planCandidate`·
`resolveEntryRef`·`assignByPriority`·`allocateCandidates` …)의 거부 분기다. 코드 = 그 게이트. **지점 → 코드는 1:1(또는 같은
게이트를 코어/새틀라이트 두 경로가 공유)** 이고, 유일한 지점 내부 분기는 `assignByPriority` 가 **이미 세고 있는** `condFail`(사실 9)이다.

⛔ *"시장 탓 / 시간 탓"* 같은 **상위 범주를 만들지 마라** — 그것이 발명이다. 사람은 라벨을 읽고 판단한다.
⛔ **`REASON`(`trades.jsonl` · 청산 발동 메커니즘 축 · 후보 `AB`)과 섞지 마라** — 이것은 **편성 제외** 축이다. 이름부터 가른다(`PLAN_SKIP_REASON`).

### 2.3 1단계 실패 알림은 범위에 드는가 — **안내 한 줄만 든다**

- 1단계 실패의 원인은 **하위 스크립트 3종(`market-indicators`·`decide-regime`·`screen-candidates`)의 stderr** 에 있고
  (사실 12), 그것을 구조로 올리려면 **세 스크립트의 오류 계약**을 새로 만들어야 한다. 1일차 08:30 실패처럼 *"왜 exit 1 인가"*
  는 **알림이 아니라 로그가 답할 몫**이고 `AQ` 가 그 로그를 이미 남긴다(사실 13). → **구조화는 비범위.**
- 대신 **실패 알림 공통 꼬리에 "전문이 어디 있는가" 한 줄**을 더한다(R5). 1단계·2단계·사전 점검 실패가 **모두** 같은 줄을 받는다.
  이것이 기존 *"위 stderr"* 문구가 이제 가리켜야 할 곳이다.

### 2.4 🔒 실패 텔레그램의 경로 유출 — **12곳 · 치환 지점은 1곳** (2026-09-23 사용자 판정으로 범위 편입)

**전수 (2026-09-23 · `premarket.mjs` 전 분기 · 실패는 전부 `main` 의 `catch` → `사유: ${e.message}`(`:363`) 로 모인다):**

| 구분 | 줄 | 경로 원천 | 경로 종류 |
|------|----|----------|----------|
| **A. 경로를 직접 끼운다** | `:233` | `stage1Path(today)` | 데이터 루트 |
| | `:291` | `statePath(plan-…)` | 데이터 루트 |
| **B. `fail()` 이 예외 문구를 끼운다** | `:109` | `r.error.message`(spawnSync 오류 — `spawnSync <execPath> ENOENT` 류) | 실행 파일(설치본은 사용자 폴더 아래일 수 있다) |
| | `:230` | `readJSON` 예외(fs 오류 `EACCES/EPERM: …, open '<경로>'`) | 데이터 루트 |
| 🆕 **C. `fail()` 없이 fs 예외가 그대로 올라간다**(단계명 *"알 수 없음"*) | `:155` | `mkdtempSync(join(tmpdir(), …))` | **임시 폴더 = 사용자명 직접 포함**(`C:\Users\<이름>\AppData\Local\Temp`) |
| | `:162` | `writeFileSync(indPath)` | 임시 폴더 |
| | `:167` | `readJSON(regime.json)` (1단계) | 데이터 루트 |
| | `:189` | `writeJSON(stage1Path)` — mkdir·write·**rename**(Windows 백신 `EPERM` 유형) | 데이터 루트 |
| | `:214` | `rmSync(tmp)` (`finally` — `force` 는 ENOENT 만 삼킨다) | 임시 폴더 |
| | `:243` | `readJSON(regime.json)` (2단계 사전 점검) | 데이터 루트 |
| | `:275` | `readJSON(plan-draft-…)` | 데이터 루트 |
| | `:289` | `readJSON(plan-…)` | 데이터 루트 |

**경로 없음으로 확인한 분기(참고):** `:111`(종료 코드) · `:122`(`JSON.parse` 오류 — 입력 **발췌**가 실리나 자식 stdout 이라 경로 아님) ·
`:124`·`:169`·`:182-187`·`:235-255`·`:277-283`·`:346`(pid) · `runningDaemonPid()`(던지지 않는다 — `daemonPid.mjs:29-34`) · `notify` 자체의 예외(stderr 로만).

→ **사용자 지목 4곳(A·B)이 전부가 아니다 — C 8곳이 더 있다.** C 는 발생 빈도가 낮지만(fs 오류) **임시 폴더 3곳은 사용자명이 경로에 직접 든다.**

**판정 — 12곳을 각각 고치지 않는다. `사유:` 줄 1곳에서 치환한다.**

| 선택지 | 판정 |
|--------|------|
| 12지점의 문구를 각각 상대 경로로 고친다 | ❌ C 8곳은 **Node 가 만든 문구**라 고칠 자리가 없다(전부 try 로 감싸야 한다) · 다음 fs 호출 1개가 또 샌다 · stderr·GUI 의 **원문 진단**까지 잃는다 |
| 파일명만 남긴다(정규식으로 경로 탐지 후 `basename`) | ❌ 임의 문구에서 경로 경계를 추측한다(`guess:` 축 · 공백 든 경로 · `'a' -> 'b'`) |
| `engine/notify/telegram.mjs::mask` 에 넣는다 | ❌ 그 함수는 **로그·예외·반환값**용이지 본문용이 아니다 · 데몬 알림 전체로 표면이 번진다(`AK` 게이트 소유 파일) · 요청되지 않았다 |
| ✅ **알려진 루트 값을 라벨로 `split/join` 치환**(사실 15 의 기존 패턴) · **텔레그램 `사유:` 줄 1곳에만** | 추측 0 · 지점 수와 무관 · 원문은 stderr·`PREMARKET_RESULT.reason`·AQ 로그에 그대로 남는다 |

- 경로 **꼬리**(`\state\premarket-stage1-2026-09-23.json`)는 남긴다 — 비밀이 아니고 *"어느 파일인가"* 가 진단의 전부다. 결과적으로 **상대 경로화**다.
- `PREMARKET_RESULT.reason` 은 **치환하지 않는다** — 로컬 GUI 화면이 원문을 보여 주는 것이 옳고(`premarket.ts:634` 가 stderr 를 화면에만 둔 것과 같은 판단), GUI 는 그 값을 원격으로 보내지 않는다(`premarket.ts:603` 콘솔 → AQ 로컬 로그뿐).

---

## §3. 규칙 (결정론적)

### R1 — 사유 표 (`scripts/build-plan.mjs` · 새 export 상수 `PLAN_SKIP_REASON`)

선언 순서가 **동률 정렬 순서**다. 라벨은 텔레그램·GUI 에 그대로 나간다(티커·수치 없음 · 상수 문자열만).

| 코드 | 라벨 | 게이트 | push 지점 (현재 줄) |
|------|------|--------|---------------------|
| `QUOTE_NOT_LIVE` | 시가 미형성(정규장 체결 전 시세) | `quoteIsLive` | `:1157`(코어) · `:1253` |
| `STRATEGY_CONDITION` | 전략 조건 불충족(§7) | `assignByPriority` — `list.length > 0 && condFail === list.length` | `:846` |
| `STRATEGY_UNASSIGNED` | 전략 배정 실패(정원·미적격) | `assignByPriority` — 그 밖 | `:846` |
| `FINANCIAL` | 재무 게이트 | `financialVerdict` | `:1182`(코어) · `:1309` |
| `FUNDAMENTALS_FETCH_FAILED` | 재무 수집 실패 | `getFundamentals` 예외 | `:1177`(코어) · `:1304` |
| `QUOTE_FETCH_FAILED` | 시세 조회 실패 | `getPrice` 예외 | `:1144`(코어) · `:1243` |
| `PREV_CLOSE_MISSING` | 전일 종가 없음 | 코어 기준가 검사 | `:1151` |
| `PRICE_INVALID` | 현재가 이상 | 새틀라이트 현재가 검사 | `:1247` |
| `PRICE_INSANE` | 가격 이상치 | `priceIsSane` | `:1161`(코어) · `:1257` |
| `STATUS_EXCLUDED` | 종목 상태·규모 배제 | `screenStatus` | `:1168`(코어) · `:1264` |
| `ENTRY_REF_MISSING` | 진입 기준가 없음 | `resolveEntryRef` | `:1273` |
| `PLAN_REJECTED` | 가격선 산출 거부 | `planCandidate` · `planCoreCandidate` | `:1197`(코어) · `:1294` |
| `HELD` | 보유 중 | `held` 집합 | `:1137`(코어) · `:1228` |
| `REGIME_MAX_POSITIONS` | 국면 포지션 상한 | `allocateCandidates` | `:751` |
| `BUDGET_INVALID` | 예산 이상 | `allocateCandidates` | `:756` |
| `BUDGET_SHORT` | 예산 잔액 부족 | `allocateCandidates` | `:762` |

- **`STRATEGY_CONDITION` 의 `list.length > 0`** 은 필수다 — 활성 전략 0개면 `condFail === list.length === 0` 이 참이 되어
  *"조건 불충족"* 이라는 **거짓 라벨**이 붙는다(그 날의 진짜 사유는 "배정할 전략이 없다" 다).
- 코어와 새틀라이트가 같은 게이트면 **같은 코드**다(문자열의 `코어` 접두가 이미 구분하고, 알림에서 가를 이유가 없다).

### R2 — 부착 방식 (텍스트 불변 · 판정 불변)

1. 모듈 함수 1개: `export function pushSkip(skipped, reasons, code, text)` — `skipped.push(text)` 하고 `reasons` 가 객체면 `reasons[code] = (reasons[code] ?? 0) + 1`.
2. `main()` 의 20지점은 `pushSkip(skipped, reasons, '<코드>', <기존 텍스트 그대로>)` 로 바꾼다. **텍스트 인자는 한 글자도 바꾸지 않는다**(stderr·로그·기존 게이트가 그 문자열을 읽는다).
3. `assignByPriority(satelliteCandidates, activeStrategies, regimeName, skipped, reasons)` — **5번째 인자 선택**(기존 호출 12곳 이상의 테스트가 4인자로 부른다 · 없으면 세지 않는다).
4. `allocateCandidates` 반환에 `reasons` 를 더한다(`{ accepted, skipped, reasons }`) · `main` 이 `skipped.push(...alloc.skipped)` 옆에서 `reasons` 를 합친다.
5. ⛔ **어느 게이트의 거부 조건·순서도 바꾸지 마라** — 같은 입력에 대해 `accepted`·`skipped`(문자열 배열)가 변경 전후 **동일**해야 한다.

### R3 — 초안 스키마 (`plan-draft-<날짜>.json` · 계획 파일에도 그대로 실린다)

```json
"screening": {
  "inputs": 15, "accepted": 0, "skipped": 15,
  "reasons": [
    { "code": "STRATEGY_CONDITION", "label": "전략 조건 불충족(§7)", "count": 14 },
    { "code": "FINANCIAL", "label": "재무 게이트", "count": 1 }
  ]
}
```

- `count > 0` 만 · **`count` 내림차순, 동률은 R1 선언 순서.** 정렬의 소유자는 `build-plan` 하나다(소비자는 순서대로 쓴다).
- 불변식 `Σcount === skipped` — **`build-plan` 은 위반해도 던지지 않는다**(진단 필드 하나 때문에 그날 계획을 잃지 않는다 · 잡는 것은 게이트와 R4 의 폴백이다).
- **마이그레이션 불필요** — 추가 필드이고, 유일한 소비자 `premarket.mjs` 는 **같은 실행에서 방금 쓴 초안**만 읽는다. 옛 초안·계획 파일은 이 필드를 읽히지 않는다. 부재는 R4 폴백.

### R4 — 실패 문구 (`scripts/premarket.mjs` · 새 export 순수 함수 `formatScreeningFailure(screening)`)

`:277-283` 의 `fail('계획 초안', …)` 인자를 이 함수의 반환값으로 바꾼다.

- **유효 조건:** `reasons` 가 배열 · 원소마다 `code`·`label` 이 비어 있지 않은 문자열이고 `count` 가 양의 정수 · `Σcount === screening.skipped`.
- **유효:** `후보 {inputs}종목이 전부 제외됐다 — 제외 {skipped}건: {label count · label count · …}` (배열 순서 그대로 · **0이 아닌 사유 전부**)
- **무효·부재:** `후보 {inputs}종목이 전부 제외됐다 (제외 {skipped}건 · 사유 집계를 읽지 못했다)`
- ⛔ `stderr` 라는 낱말 0건 · ⛔ 티커 0건 · ⛔ `parse_mode` 전제 문법(`*`·`_` 강조) 금지(`AK` `G-TG4`).
- 길이 상한: 16코드 전부 0이 아니어도 약 500자 — **4096자와 거리가 멀어 자르기 규칙이 필요 없다**(게이트 ⓖ 가 잰다).

### R5 — 실패 알림 공통 꼬리 한 줄 (`premarket.mjs:360-369`)

`사유:` 줄 **다음에** 한 줄을 더한다(텔레그램 `notify` 에만 · `emitResult.reason` 에는 넣지 않는다 — GUI 는 이미 `stderrTail` 을 보여 준다):

> `상세: GUI 로 실행했다면 데이터 폴더 logs/ 의 오늘 장전 브리핑 로그에 전문이 남습니다(명령줄 실행이면 그 터미널).`

- ⛔ **로그 파일명(`premarket-<날짜>.log`)을 여기 복사하지 마라** — 이름의 소유자는 GUI `logSink.ts` + `premarket.ts:487` 이다(사본이 되면 갈라진다).
- ⛔ **절대 경로·`STOCK_ROOT` 값을 싣지 마라**(`premarket.ts:634` 판단과 같은 축).
- ⛔ 행동 지시·기동 약속 금지 — 위치만 말한다.

### R6 — 텔레그램 `사유:` 줄의 경로 치환 (`scripts/premarket.mjs` · 새 export 순수 함수 `redactPaths(text, roots)`)

1. **루트 표 (모듈 상수 `PATH_ROOTS` · 4쌍 · 값은 원천에서 받는다):**

   | 값 | 라벨 |
   |----|------|
   | `DATA_ROOT` (`engine/paths.mjs` import) | `<데이터 폴더>` |
   | `REPO_ROOT` (이미 import 중) | `<앱 폴더>` |
   | `os.tmpdir()` | `<임시 폴더>` |
   | `os.homedir()` | `<사용자 폴더>` |

   - ⛔ **루트를 다시 계산하지 마라**(`STOCK_ROOT`·`resolve(` 사본 금지 — 소유자는 `paths.mjs` · CLAUDE.md *"데이터 루트 계산은 한 곳"*).
   - 라벨 `<데이터 폴더>` 는 R5 꼬리의 *"데이터 폴더 logs/"* 와 같은 낱말이다(사용자가 두 줄을 이어 읽는다).
2. **`redactPaths(text, roots)`** — `roots` 는 `[값, 라벨]` 쌍의 배열(테스트가 가짜 루트를 주입한다):
   1. `text` 를 `String(text ?? '')` 로 받는다.
   2. **건너뛰는 루트:** 값이 문자열이 아니거나 빈 문자열이거나 **파일시스템 루트 자체**(`path.parse(v).root === v` — `C:\`·`/`)면 그 쌍을 버린다
      (그대로 치환하면 본문의 모든 `C:\`·`/` 가 라벨로 뭉개진다).
   3. 남은 쌍을 **값 길이 내림차순**으로 정렬한다 — 데이터 루트·임시 폴더는 대개 사용자 폴더 **아래**라, 짧은 쪽이 먼저 돌면
      `<사용자 폴더>\AppData\…` 가 되어 **어느 폴더인지가 사라진다**.
   4. 각 값을 `split(v).join(라벨)` 로 **전부** 치환한다(`rename 'a' -> 'b'` 는 경로가 둘이다). 대소문자 그대로 비교한다 —
      12곳 모두 경로가 **같은 값에서 `join` 으로 만들어져** 원문 그대로 되돌아온다(8.3 단축명 `LHJ2-P~1` 도 `tmpdir()` 값에 이미 든 채로 일치한다).
   5. ⛔ 정규식으로 경로를 **탐지**하지 마라 · ⛔ 자르지 마라(4096자 처리는 `sendText` 가 소유한다 — `AK`).
3. **적용 지점은 1곳:** `main` 의 실패 `notify` 배열에서 `` `사유: ${e.message}` `` → `` `사유: ${redactPaths(e.message, PATH_ROOTS)}` ``.
   - ⛔ `emitResult({ reason })` 에 적용하지 마라 · ⛔ stderr `❌` 줄에 적용하지 마라 · ⛔ **12지점의 `fail()` 문구를 고치지 마라**(원문 진단·기존 게이트).
   - R4 의 `formatScreeningFailure` 출력도 같은 `사유:` 줄로 나가므로 **자동으로 통과한다**(경로 0건이라 무변화).
4. `AK` 준수 — 라벨의 `<`·`>` 는 `parse_mode` 가 꺼져 있으므로 평문이다(⛔ 그렇다고 `parse_mode` 를 켜지 마라 · 켜면 HTML 태그로 읽혀 400).

---

## §4. 불변식

1. **판정 불변** — 모든 게이트의 거부 조건·순서·`accepted`·`skipped` 텍스트가 변경 전후 동일하다.
2. **`skipped` 의 모든 원소는 정확히 하나의 코드로 세어진다**(`Σcount === skipped`).
3. **분류는 push 지점에서 코드로 붙인다** — 문자열 사후 파싱 0건.
4. **R4 문구(스크리닝 실패)에 티커·경로 0건**(상수 라벨과 건수뿐) · 텔레그램·`PREMARKET_RESULT` 어디에도 `stderrTail` 0건.
5. `PLAN_SKIP_REASON` 과 `REASON`(`trades.jsonl`)은 별개 열거형이다.
6. `e.message` **원문**은 무변경이다 — stderr·`PREMARKET_RESULT.reason`(→ GUI 화면·AQ 로컬 로그)은 경로를 포함한 원문을 그대로 갖는다. 텔레그램 사본만 R6 치환과 R5 꼬리를 받는다.
7. 🔒 **실패 텔레그램 본문에 `PATH_ROOTS` 4값(데이터 루트·앱 루트·임시 폴더·사용자 폴더) 문자열 0건** — 파일시스템 루트 자체(`C:\`·`/`)는 대상이 아니다.
8. 🔒 **`premarket.mjs` 의 모든 `notify` 배열에서 `e.message`·경로 생성식(`statePath(`·`stage1Path(`·`DATA_ROOT`·`REPO_ROOT`·`tmpdir(`·`homedir(`)은 `redactPaths(` 인자 안에서만 나타난다** — 다음에 알림 줄을 더하는 사람이 경로를 새로 싣지 못하게 한다.

---

## §5. 변경 대상

| 파일 | 변경 | 담당 |
|------|------|------|
| `scripts/build-plan.mjs` | `PLAN_SKIP_REASON` · `pushSkip` · 23지점 부착 · `assignByPriority` 5번째 인자 · `allocateCandidates` 반환 · `screening.reasons` | `trading-engineer` |
| `scripts/premarket.mjs` | `formatScreeningFailure` export · `:277-283` 교체 · 실패 `notify` 꼬리 1줄 · **`PATH_ROOTS` + `redactPaths` export · `사유:` 줄 1곳 치환**(`DATA_ROOT` import 추가 · `node:os` 의 `homedir` import 추가) | `trading-engineer` |
| `scripts/test-gate.mjs` | `G-AV1` 신설(ⓐ~ⓚ) · **`G-AG10` `:11937` 보강**(아래 ⓒ) · `G-AG11` 확장 | `trading-engineer` |
| `docs/ARCHITECTURE.md` §4.2 | `screening`(선택 · 진단용 · `apply-plan` 미검증) 1~2줄 — **지금 문서에 없다** | `trading-engineer` |

**화면 변경 0건** — GUI 는 `reason` 을 그대로 렌더링한다(`DaemonControl.tsx:508`). `dashboard-designer` 배정 없음.

---

## §6. 게이트 — `G-AV1 ★ 2단계 실패 알림이 제외 사유를 게이트별로 싣는다` (+ `G-AG10` 보강)

> `G-AG11` 하네스(`agRun`·`agStubEnv`·KIS 스텁) 재사용. ⛔ 실 KIS·실 텔레그램 호출 금지.

| 항목 | 재는 것 | 역주입 (빨강 · **exit code 로만 판정**) |
|------|--------|----------------------------------------|
| **ⓐ 소스: 우회 push 0건** | `build-plan.mjs` 의 `skipped.push(` 가 **`pushSkip` 본문 1건 + `alloc` 병합 1건 = 정확히 2건** | 한 지점을 `skipped.push(` 로 되돌리면 빨강 |
| **ⓑ 소스↔값: 코드 집합 일치** | `pushSkip(…, '<CODE>', …)` 리터럴 집합(소스) + `assignByPriority` 의 두 코드 == `Object.keys(PLAN_SKIP_REASON)`(값 · import) — **양방향** | 쓰지 않는 키를 추가하거나 표에 없는 코드를 쓰면 빨강 |
| **ⓒ `G-AG10` 보강** | `:11937` 의 `/skipped\.push\(/` → **`/pushSkip\([^)]*'QUOTE_NOT_LIVE'/`** (시세 지점마다 · 가드 구간 안) | 코어 지점 코드를 `'PRICE_INSANE'` 로 바꾸면 빨강 |
| **ⓓ 값: 순수 함수** | `allocateCandidates` 3코드 각 1건 · `assignByPriority` ① 6전략 전부 조건 거부 → `STRATEGY_CONDITION` ② 정원 0 → `STRATEGY_UNASSIGNED` ③ **활성 전략 0개 → `STRATEGY_UNASSIGNED`** ④ 5번째 인자 없이 호출 → 예외 없음·`skipped` 동일 · 전부 `Σcount === skipped.length` · **`skipped` 텍스트가 기존 문구와 정확히 일치**(샘플 2건 리터럴 대조) | 코드 분기를 항상 `UNASSIGNED` 로 → ① 빨강 · `list.length > 0` 삭제 → ③ 빨강 |
| **ⓔ e2e: 시가 미형성** | `G-AG11` 픽스처(죽은 시세) → 초안 `reasons` 가 **`QUOTE_NOT_LIVE` 단독** · `Σ === skipped` · `PREMARKET_RESULT.reason` 이 `시가 미형성` 포함 · `/stderr/` 불포함 · exit 1 | `formatScreeningFailure` 를 옛 문장으로 되돌리면 빨강 |
| **ⓕ e2e: 대조 (이 후보의 존재 이유)** | 같은 하네스 · **라이브 시세**(`open > 0`) · 코어 스냅샷 없음 · 규칙 있는 전략 + §7 조건을 **어기는 지표** 후보 → `reasons` 에 `STRATEGY_CONDITION` · `QUOTE_NOT_LIVE` 없음 · **`reason` 문자열이 ⓔ 와 다르다**(값 단언) | 배정 코드를 `QUOTE_NOT_LIVE` 로 잘못 달면 빨강 |
| **ⓖ 값: 문구 함수** | 유효 / `reasons` 부재 / `Σ` 불일치 / 원소 손상 4경우 · 16코드 전부 0이 아닌 입력의 길이 `< 4096` · 어느 출력에도 `stderr`·`/\b\d{6}\b/`(티커) 없음 | 폴백을 지우고 부재 시 던지게 하면 빨강 |
| **ⓗ 소스: 꼬리 한 줄** | `premarket.mjs` 실패 `notify` 배열에 `logs/` 1건 · `premarket-` 로그 파일명 리터럴 **0건** · `emitResult` 의 `reason` 에는 꼬리 없음 | 파일명을 박으면 빨강 |
| 🆕 **ⓘ 값: `redactPaths`** | 가짜 루트 주입(`H=<가짜 홈>` · `D=H+'\\stock-data'` · `T=H+'\\AppData\\Local\\Temp'` · `A=<가짜 앱>`) · ① 중첩: `open 'D\\state\\x.json'` → `open '<데이터 폴더>\\state\\x.json'` 이고 결과에 `H` **0건** ② 두 경로: `rename 'D\\a.tmp' -> 'D\\a'` → 라벨 **2회** ③ 임시: `T\\premarket-abc` → `<임시 폴더>\\premarket-abc` ④ 홈 직하(실행 파일): `H\\App\\x.exe` → `<사용자 폴더>\\App\\x.exe` ⑤ 루트 가드: 홈이 `C:\\`·`/`·`''`·`undefined` 인 표에서 경로 없는 문장·`C:\\x` 문장이 **바이트 동일** ⑥ 경로 없는 문장은 모든 표에서 바이트 동일 ⑦ POSIX 형(`/home/u/…`)도 같은 결과 | 길이 정렬 삭제 → ① 이 `<사용자 폴더>\\stock-data…` → 빨강 · 루트 가드 삭제 → ⑤ 빨강 |
| 🆕 **ⓙ e2e: 실제 알림 본문** | 자식 `premarket.mjs --stage 2` · `STOCK_ROOT=<임시 디렉터리>`(1단계 파일 **없음** → `:233` 분기 · KIS 도달 전 종료) · 텔레그램은 **가짜 자격(`CONFIGURED_ENV`) + `globalThis.fetch` 스텁 preload**(`G-TG` 규약 · `test-gate.mjs:12983` 부근 · 요청 body 의 `text` 를 파일로 기록 · ⛔ 실발송 금지) → exit 1 · 기록된 본문 **1건** · `사유:` 줄에 `<데이터 폴더>` 포함 · 본문에 **임시 `STOCK_ROOT` 문자열·`os.homedir()`·`os.tmpdir()` 0건** · 그리고 **`PREMARKET_RESULT.reason` 에는 임시 `STOCK_ROOT` 가 그대로 있다**(원문 보존의 값 단언 — 없으면 치환이 GUI 진단까지 먹은 것) | `사유:` 줄을 `e.message` 원문으로 되돌리면 빨강 · `emitResult` 에도 치환을 걸면 빨강 |
| 🆕 **ⓚ 소스: 알림 배열 전수** | `premarket.mjs` 의 **모든** `notify([` ~ 짝 `])` 구간(3건 — 1단계 완료·2단계 완료·실패)에서 `.message`·`statePath(`·`stage1Path(`·`DATA_ROOT`·`REPO_ROOT`·`tmpdir(`·`homedir(` 가 `redactPaths(` **인자 밖에 0건** · 실패 배열의 `redactPaths(` **1건** · `PATH_ROOTS` 선언에 `DATA_ROOT`·`REPO_ROOT`·`tmpdir()`·`homedir()` 각 1건 · `DATA_ROOT` 는 `engine/paths.mjs` 에서 import(파일에 `STOCK_ROOT` 리터럴·`resolve(` **0건**) · `emitResult` 실패 호출의 `reason: e.message` **1건**(원문 유지) · `notify([` 개수가 3이 아니면 **실패**(배열이 늘면 이 게이트를 먼저 고친다) | 성공 알림에 `` `파일: ${statePath('x')}` `` 한 줄을 더하면 빨강 |

- 소스 판독(ⓐⓑⓒⓗⓚ)과 값 단언(ⓑⓓⓔⓕⓖⓘⓙ)을 **함께** 둔다.
- ⓚ 의 구간 경계는 **괄호 짝 세기**로 자른다(`notify([` 다음 첫 `])` 는 템플릿 안 `])` 에 속을 수 있다 — 짝을 못 찾거나 `-1` 이면 **실패**).
- ⓙ 는 **성질**(실제 발송 본문)을 재고 ⓚ 는 **배선**(다음 알림 줄)을 잰다 — 어느 하나로 다른 하나를 대신하지 마라(값 단언은 호출부 배선을 못 잡는다).
- ⚠️ **CRLF:** `*.mjs` 는 `.gitattributes` 로 **LF** 다. 그래도 함수 경계 구분자는 `/\r?\n\}(\r?\n|$)/` 를 쓰고, **`-1` 은 실패로 판정**한다(`Z-1` 유형 — 초록인 채로 죽는 단언).
- ⛔ 역주입 판정은 **`exit code`** 로만 한다(테스트 이름·출력 grep 은 이름에 그 문구가 있어 거짓 양성).
- **`G-AG10` 을 고치는 것은 필수다** — 그대로 두면 `pushSkip` 전환 순간 빨강이고, *"그 단언을 지우는"* 쪽으로 풀면 **가드의 집계 요구가 사라진다**(CLAUDE.md *"본문을 고치면 그 조항을 검증하는 테스트를 함께 본다"*).

---

## §7. 🚨 착수·커밋 시점 제약

> 🔄 **2026-09-23 사용자 판정 — 백로그의 *"착수 시점 — `AG` 관측 종료 뒤"* 는 해제됐다. 휴장(9/24~9/27) 중에 착수한다.**
> 선례: `AQ`([아카이브 §7](archive/WORK-2026-09-23-aq-batch-logging.md) 맨 앞 인용문).
> 대가: `AG` 관측 2·3일차(9/28~)의 **기준 코드가 이 커밋으로 옮겨진다**(1일차 `0a54ca6` · 2일차 이후 `c2b203a` → `AP` → 이 커밋).
> ⚠️ **9/27 까지 커밋이 끝나지 않으면 커밋하지 않는다** — 관측은 직전 기준(`c2b203a` 또는 `AP`/`AV` 중 먼저 들어간 쪽)으로 진행한다.
> ⛔ **관측일 사이(9/28 이후)에 반쯤 들어가는 것이 가장 나쁘다.**

- 🚨 **이 후보는 아침 경로 그 자체를 고친다**(`build-plan.mjs`·`premarket.mjs`). 결함이 들어가면 **2단계가 예외로 죽어 그날 신규 진입 0** 이다.
  그래서 **`G-AG11`·`G-AG12` 와 test-gate 전건 초록 + 리뷰 차단 0건** 없이는 커밋하지 않는다(관측 전 마지막 휴장일에 서두르지 마라 — 못 끝나면 안 넣는 것이 규칙이다).
- **순서:** `AP` 다음. **커밋은 후보별 1개**(되돌릴 때 하나만). ⛔ `AQ`·`AW` 와 묶지 마라.
- 커밋 직후 `AG` 스펙 §8-3 의 *"관측 2·3일차의 기준 코드는 …"* 문장을 새 해시로 고친다(별도 docs 커밋).

---

## §8. 비범위 (⛔)

- ⛔ **1단계 하위 스크립트 3종의 실패 사유를 구조화하지 마라**(§2.3 — 로그가 소유한다).
- ⛔ **성공 알림(`:301-311` *"후보 N종목 (제외 M건)"*)에 사유를 붙이지 마라** — 일부 제외는 정상 운영이다. 요청되지 않았다.
- ⛔ **`stderrTail`·로그 본문을 텔레그램에 싣지 마라**(`premarket.ts:634` 유지 · `AQ` §5).
- ⛔ **달력 대조(*"달력은 개장인데 전 종목 시가 0"*)를 여기서 하지 마라** — `AW` 다. `AW` 가 나중에 `screening.reasons` 를 **읽는 것**은 자유다.
- ⛔ **GUI 화면에 사유 표를 만들지 마라** — `reason` 문자열이 이미 화면에 뜬다(YAGNI).
- ⛔ **stderr `제외:` 줄 형식을 바꾸지 마라**(로그·기존 게이트·사람이 읽는다).
- ⛔ `apply-plan` 에 `screening` 검증을 넣지 마라(진단 필드 · 계획 거부 사유가 되면 안 된다).
- ⛔ **경로 치환을 `engine/notify/telegram.mjs` 로 올리지 마라**(§2.4 — 데몬 알림 전체로 번진다 · `AK` 게이트 소유 파일).
- ⛔ **C 8곳을 `try`/`fail()` 로 감싸 단계명을 붙이지 마라** — 원하면 별도 후보다(요청되지 않았다 · 치환은 R6 1곳이 이미 덮는다).
- ⛔ **`gui/main/daemonControl.ts` 의 자동 START 텔레그램(`:1090` `사유: ${result.error}` · `:1075` `상세: ${blocked.detail}`)은 이 후보가 아니다** — 같은 축의 유출 **후보지**이나 파일이 다르고 **`AP` 가 지금 그 파일을 고치는 중**이다(§12-2).

---

## §9. 검증 방법

1. `node scripts/test-gate.mjs` — `G-AV1` ⓐ~ⓗ · 보강된 `G-AG10` · `G-AG11`·`G-AG12` 포함 **전건** 초록.
   **역주입 12종**(ⓐⓑⓒⓓ×2ⓔⓗ · ⓘ×2 · ⓙ×2 · ⓚ)을 실제로 돌려 **exit code** 로 빨강 확인.
2. **판정 불변 대조 (자금 영향 0):** 변경 전 커밋과 후 커밋에서 **같은 픽스처**(`G-AG11` 두 종)로 초안을 만들어 `candidates`·stderr `제외:` 줄이 **바이트 동일**함을 확인(차이는 `screening.reasons` 뿐).
   ⚠️ `STOCK_ROOT` 는 **임시 디렉터리**(CLAUDE.md 함정 — 실제 `state/plan-<오늘>.json`·`consumedOnDate` 를 건드린다).
3. **경로 치환 수동 확인 (자금 영향 0 · 휴장일 가능):** `STOCK_ROOT=<임시 디렉터리>` 로 `node --env-file=.env scripts/premarket.mjs --stage 2`
   (1단계 파일 없음 → `사전 점검` 실패 · KIS 호출 0) → 실제 텔레그램에 `사유: stage1-missing: … (<데이터 폴더>\state\premarket-stage1-<오늘>.json)`
   이 오고 사용자명이 없는지 · 같은 실행의 stderr `❌` 줄에는 **원문 경로**가 있는지. (데몬 가드는 임시 루트의 pid 파일을 보므로 이 확인을 막지 않는다 ·
   ⛔ `--stage 1`·인자 없음으로 돌리지 마라 — KIS 를 태운다.)
4. **실물 (비차단):** 관측 2·3일차에 2단계가 *"전부 제외"* 로 실패하면 텔레그램 원본에 사유 분해가 실리는지 확인해 `AG` §8-3 에 남긴다.
   통과한 날에는 이 경로가 발화하지 않는다 — 종결 조건에 넣지 않는다.

---

## §10. 배정

| 작업 | 담당 |
|------|------|
| `build-plan.mjs` 부착 · `premarket.mjs` 문구·꼬리·**`redactPaths` 치환** · `ARCHITECTURE.md` §4.2 1~2줄 | `trading-engineer` |
| `G-AV1`(ⓐ~ⓚ) · `G-AG10` 보강 · `G-AG11` 확장 · 역주입 | `trading-engineer` |
| 구현 리뷰 (`bug:`·`guess:` — 판정 불변 · `secret:` — 알림에 경로 루트 4값 0건 · R4 문구 티커 0건 · 원문 진단 보존) | `code-reviewer` |
| 커밋 1건 · `AG` §8-3 기준 해시 docs 커밋 | `git-release-manager` (사용자 요청 시) |

---

## §11. 종결 조건

- 구현 · `G-AV1`·`G-AG10`·`G-AG11` 통과 · 역주입 빨강 확인 · 판정 불변 대조 · 리뷰 차단 0건 · **9/27 이전 커밋**.
- 그 시점에 백로그 `## 후보 AV` 절을 지우고, 이 파일을 `docs/archive/` 로 옮기고 `docs/STATUS.md` 이력에 해시를 남긴다
  (⛔ 구현 전에 옮기지 마라 — 2026-08-31 실패 사례).

---

## §12. 열린 질문

**닫힌 것 (2026-09-23 사용자 판정):**

- ✅ **옛 1번 — 경로 유출은 이 후보에 포함한다.** §2.4 · R6 · 불변식 7·8 · 게이트 ⓘⓙⓚ 로 반영했다. 전수 결과 **4곳이 아니라 12곳**이다(§2.4 표 C 8곳 추가) — 치환 지점은 1곳이라 크기는 그대로 S.
- ✅ **옛 2번 — mtime 확인됨(09:09).** `AG` §8-3 1일차 기록에 출처 정정을 남겼다. 이 스펙의 구현은 달라지지 않는다.

**남은 것 (⚠️ 사용자 판정 · 전부 비차단 — AV 구현을 막지 않는다):**

1. **`gui/main/daemonControl.ts` 자동 START 텔레그램의 같은 축 유출 후보지.** `:1090` `사유: ${result.error}`(spawn 실패 — 실행 파일 경로가 실릴 수 있다) ·
   `:1075` `상세: ${blocked.detail}`(내용 미확인). **`AP` 가 지금 그 파일을 고치는 중**이라 AV 에 섞지 않는다.
   기획자 권고: `AP` 커밋 뒤 **별도 XS 후보**로 등록하고, 그때 `redactPaths` 를 **어디서 공유할지**(스크립트 ↔ `gui/main` 은 import 경계가 다르다)를 함께 정한다.
2. **`:214` `finally` 의 `rmSync` 예외가 원래 예외를 덮는다**(진단 유실 · 경로 유출은 R6 가 덮는다). 발생 조건이 임시 폴더 삭제 실패뿐이라 **기획자 권고: 등록하지 않음**(YAGNI) — 실제로 관측되면 연다.

---

**판정 전 원문 (근거 보존):**

1. **🔒 실패 알림에 절대 경로가 이미 실린다 — 이 후보에 넣을 것인가, 따로 둘 것인가.** 실패 알림의 `사유:` 는 `e.message`
   그대로이고(`premarket.mjs:363`), 그 안에 **데이터 루트 절대 경로**가 들어가는 분기가 있다 — `:233`(`stage1Path(today)`) ·
   `:230`(`readJSON` 예외 메시지) · `:291`(`statePath(plan-…)`) · `:109`(spawn 오류 메시지). 경로에는 **Windows 사용자명**이
   섞일 수 있다(설치본 데이터 루트). `premarket.ts:634` 가 `stderrTail` 을 뺀 것과 **같은 축**인데 스크립트 쪽 알림에는 그 판단이
   적용되지 않았다. 사유 구분과는 축이 달라 **기획자 권고는 별도 후보(XS)** 이고, 넣는다면 R5 와 같은 위치(`notify` 의 `사유:` 줄)만
   고치면 된다(`emitResult.reason` 은 로컬 GUI 라 그대로 둔다).
2. **§1.1-1 의 확인 필요 1건 (비차단).** `state/premarket-stage1-2026-09-23.json` 의 mtime 이 09:0x 인지 — 그렇다면 `AG` §8-3 의
   *"ⓒ 제외 사유 분해"* 는 09:03 자동 실행이 아니라 **④ 수동 전체 실행의 입력**을 분해한 것이다. 기록 정정만 필요하고 이 스펙의 구현은 달라지지 않는다.
