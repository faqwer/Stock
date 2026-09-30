# 스펙: 2단계 `build-plan` 시세 조회 — 일시 오류 1회 재시도 (후보 `BE`)

> 상태: ✅ **종결** — §BE-1(`build-plan`) 커밋 `da46966` · §BE-2(`apply-plan`) 커밋 `9a0d341` · ✅ **실발동 확인(2026-09-29 `AG` 관측 3일차 · 기록은 `AG` 스펙 §8-3)** · 2026-09-30 아카이브
> ⛔ §BE-2 커밋 전까지 아카이브 금지(2026-08-31 실패 사례). `AG` §8-3 기준 코드 문장 갱신은 **오케스트레이터 소유**(§BE-2.7).

## 1. 목적

2단계 `build-plan` 이 시세 조회 **일시 오류 1회**로 그날의 후보를 잃지 않게, 일시 오류에 한해 **1회만** 다시 묻는다.

## 2. 실측 사실 (2026-09-28 · 재추론 금지)

- 장중 전체 실행(10:57~11:04 · `cb48658`): 모멘텀 6조건 통과 **1/15(036540)** → `build-plan.mjs` 새틀라이트 루프 `getPrice` 가 `KIS 현재가 조회 실패: 타임아웃 5000ms` → `QUOTE_FETCH_FAILED` → **채택 0**.
- `build-plan` 은 종목당 `getPrice` 1회 · 실패 = 즉시 skip(코어 루프 · 새틀라이트 루프 두 곳). 재시도 0.
- 2026-09-25 휴장일: 모의서버 첫 호출 3건 전부 5초 타임아웃 → 90초 뒤 정상(일시 불안정 전례).
- `engine/kis/quote.mjs::getPrice` 가 던지는 오류는 **4형태**이고 전부 `new Error(문자열)` 이다(속성 없음):
  | 형태 | 발생 지점 | 성격 |
  |---|---|---|
  | `KIS 현재가 조회 실패: 타임아웃 Nms` / `…: <네트워크 메시지>` | `fetch` reject(catch 블록) | **일시** |
  | `KIS 현재가 조회 실패 (<status>): …` | `!res.ok` | 5xx = **일시** · 4xx = 영구 |
  | `KIS 응답 오류: <msg1>` | `rt_cd !== '0'` | **영구**(종목 없음 등) |
  | `국내 ticker는 6자리…` · `getToken` 예외 · `res.json()` 파싱 예외 | 그 밖 | **영구로 취급** |

## 3. 변경 대상

- `engine/kis/quote.mjs::getPrice` — 일시 오류 2형태(`fetch` reject · `res.status >= 500`)의 Error 객체에 **`transient = true` 속성만** 단다. 메시지·시그니처·반환값·타임아웃 **무변경**. 파일 주석 *"재시도하지 않는다"* 는 유지하고 한 줄 추가: *"`getPrice` 자신은 재시도하지 않는다 — 유일한 호출부 재시도는 `build-plan` 2단계(`BE`)이고 데몬은 다음 tick 이 재시도다."*
- `scripts/build-plan.mjs` — 모듈 수준 헬퍼 1개 `getPriceRetryOnce` 추가(export · 테스트용 주입) + 호출부 **2곳**(코어 루프 · 새틀라이트 루프)의 `await getPrice(ticker)` 를 헬퍼로 교체.
- `docs/ARCHITECTURE.md` §2.2 ⚠️ 문단 — *"2단계 ≤20건"* 에 *"(일시 오류 재시도 시 실패 종목당 +1)"* 추가.
- `test-gate.mjs` — `G-BE1`~`G-BE3`.
- 상태 파일 스키마 **무변경** · 마이그레이션 **불필요** · `reasons` 코드 **신설 없음**(`QUOTE_FETCH_FAILED` 유지 · 판정 축 무변경).

## 4. 규칙 (결정론)

### 4.1 분류 — 문자열 파싱 금지
1. 분류는 **발생 지점에서** 한다: `quote.mjs` catch 블록(`fetch` reject)과 `!res.ok && res.status >= 500` 에서 만든 Error 에 `e.transient = true`.
2. 그 밖의 모든 예외는 `transient` 가 없다 = **영구**.
3. 헬퍼 판정은 `e?.transient === true` **엄격 비교 하나**. ⛔ `e.message` 정규식·`includes('타임아웃')` 금지(메시지는 사람용이고 `timeoutMessage` 가 바뀌면 조용히 재시도가 죽는다).

### 4.2 헬퍼 `getPriceRetryOnce(ticker, { getQuote = getPrice, sleep = <setTimeout 프라미스>, delayMs = QUOTE_RETRY_DELAY_MS } = {})`
1. `try { return await getQuote(ticker) }`
2. catch `e1`: `e1?.transient !== true` → **그대로 throw**(재시도 0 · 호출 1회).
3. `transient === true` → `console.log` 1줄(`[build-plan] <ticker> 시세 조회 일시 오류 — <delayMs>ms 뒤 1회 재시도 (<e1.message>)`) → `await sleep(delayMs)` → `return await getQuote(ticker)`.
4. 두 번째 호출이 던지면(분류 무관 · 3번째 호출 없음) 헬퍼는 `new Error('재시도 후 ' + e2.message)` 를 던진다 — `transient` 는 옮기지 않는다(상위에서 이중 재시도 방지). 호출부 2곳의 `pushSkip` 문구는 무변경(`e.message` 가 사유를 싣는다).
5. `QUOTE_RETRY_DELAY_MS = 2000` 상수. ⛔ env 플래그 만들지 마라(YAGNI). 근거: limiter 간격(0.8건/초 ≈ 1.25초)은 `getPrice` 안의 `acquire()` 가 이미 지키므로 대기는 limiter 용이 아니라 **서버 회복용**이고, 5초 타임아웃 뒤라 총 추가 시간을 한 자릿수 초로 묶는다.

### 4.3 적용 범위 (최소)
| 경로 | 적용 | 근거 |
|---|---|---|
| `build-plan` 새틀라이트 루프 | ✅ | 관측된 손실 경로 |
| `build-plan` 코어 루프 | ✅ | 같은 함수·같은 손실 유형 · 한 줄 교체 · 비대칭을 만들 이유가 없다 |
| `computeCoreReservedByHoldings` | ❌ | 이미 `getQuote` 주입 · *"한 종목 실패 = 사이클 skip"* 규약 — 값을 매길 뿐 후보를 잃지 않는다 · 관측 손실 없음 |
| `daemon.mjs`(`fetchPriceSafe` 등) · `screen-candidates` · `apply-plan` · 기타 `getPrice` 호출부 | ⛔ | 데몬은 다음 tick 이 재시도(`quote.mjs` 주석 · tick 예산 조항). 나머지는 요청 밖 |

### 4.4 실패 처리 (운영규칙 1)
재시도도 실패하면 **지금과 똑같이** `QUOTE_FETCH_FAILED` skip. 추측 가격 0 · 캐시 가격 대체 0.

## 5. 불변식

- ⛔ `KIS_QUOTE_TIMEOUT_MS`(기본 5000) 변경 금지(데몬 손절 tick 과 공유).
- ⛔ 재시도는 **최대 1회**(종목당 호출 ≤ 2).
- ⛔ 영구 오류(`rt_cd`·4xx·기타)는 재시도하지 않는다.
- ⛔ 재시도 헬퍼·`transient` 판정 사본을 데몬 경로에 만들지 않는다. `quote.mjs` 의 `transient` 속성은 데몬에 **무해한 추가**다(데몬은 읽지 않는다).
- 재시도 성공 시 이후 판정(`quoteIsLive`·`priceIsSane`·`screenStatus`…)은 **두 번째 응답**으로 한다 — 첫 응답은 없으므로 섞일 것이 없다.

## 6. 토큰·비용·시간 영향

- **LLM: +0회/일**(룰).
- **KIS(제0원칙):** 일시 오류가 난 종목에만 +1회. 정상일 +0 · 2단계 상한 ≤20건 → 최악 ≤40건/일. 미미 — 승인 범위 내로 판단하나 **사용자 판정이 이미 "재시도안" 이므로 별도 승인 불요**로 본다(아니면 알려 달라 · §9 Q1).
- **시간:** 실패 종목당 추가 = `delayMs 2s + 두 번째 호출 최대 5s` = **최대 +7초**. 2단계 조회 상한 20종목이 전부 일시 오류인 최악(= 서버 전면 장애) +140초 → 09:03 시작 기준 조회 부분 최대 약 09:07(현행 최악 100초 + 140초 = 240초) · 자동 START 지연 상한 09:20 에 **13분 여유**. 전면 장애 시에는 데몬 시세 조회도 같이 실패하므로 지연으로 잃는 감시는 실질 0 — ⛔ 그래서 실행당 재시도 총량 상한(서킷브레이커)은 넣지 않는다(YAGNI).

## 7. 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| `quote.mjs` 태깅 · `build-plan` 헬퍼·호출부 2곳 · `G-BE1~3` · 역주입 · §2.2 한 줄 | `trading-engineer` |
| 구현 리뷰(`ratelimit:` `guess:` `bug:` 중점 · 데몬 경로 무변경 확인) | `code-reviewer` |
| 커밋 + `AG` §8-3 문장 갱신(아래) + 백로그 `BE` 행 상태 갱신 | `git-release-manager` |

**일정:** 2026-09-28 당일 구현 → 리뷰 → 커밋(다음 거래일 08:30 전).

**`AG` §8-3 기준 코드 문장(유일 소유자) 갱신 제안** — `git-release-manager` 가 같은 docs 커밋으로:
- 머리 해시 `cb48658` → **`<BE 커밋 해시>`**
- 괄호 체인 맨 끝 `BD` 항목 뒤에 추가:
  *"→ `BE` `<해시>`(2단계 `build-plan` 시세 조회 일시 오류 1회 재시도 · ⚠️ 아침 2단계 거동이 **실패한 조회에서만** 바뀐다 — 성공 경로·1단계 산출값 무변경 · 3일차 `logs/premarket-<날짜>.log` 에 `시세 조회 일시 오류 — … 재시도` 줄이 있으면 발동 기록 · 2026-09-28 사용자 판정으로 관측 중 착수 · [스펙](WORK-2026-09-28-stage2-quote-retry.md))"*
- 백로그 머리말 22행의 나열에 `BE` 추가.

## 8. 검증 방법

### 8.1 게이트 (값 단언 + 소스 grep · 판정은 exit code 로만)
- **`G-BE1` (헬퍼 값 단언 · 스텁 `getQuote` · 스텁 `sleep` 은 즉시 resolve 하고 인자를 기록)**
  ⓐ 1회차 `transient` throw → 2회차 성공: 반환 = 2회차 값 · 호출 2 · `sleep` 1회(인자 2000)
  ⓑ 2회 모두 `transient` throw: throw · 호출 2 · 던진 Error 의 `transient` 가 `true` 아님 · 메시지가 `재시도 후 ` 로 시작
  ⓒ `transient` 없는 throw(`KIS 응답 오류: …` 모사): throw · 호출 **1** · `sleep` 0회
  ⓓ 1회차 성공: 호출 1 · `sleep` 0회
- **`G-BE2` (`quote.mjs` 태깅 · `globalThis.fetch` 스텁 · 토큰·limiter 는 기존 테스트 방식대로 격리)**
  ⓐ `fetch` 가 `DOMException('…','TimeoutError')` reject → `e.transient === true`
  ⓑ `503` → `true` ⓒ `400` → `transient !== true` ⓓ `200` + `rt_cd:'1'` → `transient !== true`
- **`G-BE3` (배선 grep)** ⓐ `scripts/build-plan.mjs` 에 `await getPrice(` 직접 호출 **0건**(헬퍼 정의 안의 기본값 참조 제외 — 판정은 *"`getPriceRetryOnce(` 호출 ≥2건 ∧ 헬퍼 본문 밖 `await getPrice(` 0건"*) ⓑ `engine/daemon.mjs` 에 `transient`·`getPriceRetryOnce` 0건 ⓒ `build-plan.mjs` 에 `message` 기반 재시도 판정(`/타임아웃|timeout/i` 가 헬퍼 본문에) 0건.
- 함수 본문 경계는 **진짜 줄바꿈** 구분자(CLAUDE.md `Z-1` 조항 · CRLF 주의 — 메모리 *"CRLF 가 test-gate 를 죽인다"*).

### 8.2 역주입 (exit code 로만 판정 · 각각 되돌림)
1. 헬퍼의 재시도 분기 제거(항상 즉시 throw) → `G-BE1 ⓐ` 로 `test-gate` **exit ≠ 0**.
2. 헬퍼 판정을 `true` 로(분류 무시) → `G-BE1 ⓒ` exit ≠ 0.
3. `quote.mjs` 의 5xx 태깅 제거 → `G-BE2 ⓑ` exit ≠ 0.
4. 새틀라이트 호출부를 `getPrice` 로 되돌림 → `G-BE3 ⓐ` exit ≠ 0.

### 8.3 기존 회귀
`node test-gate.mjs` 전부 통과(현 647 + 신규) · `npm --prefix gui run build:renderer`·`build:main` 통과(세션 규약). 실 KIS 호출 검증은 **하지 않는다**(재현 불가 · 3일차 로그가 실물 확인).

### 8.4 실물 확인 (다음 거래일 · `AG` 3일차에 얹는다 · 추가 조작 0)
`logs/premarket-<날짜>.log` 에서 재시도 줄의 유무만 기록. 없으면 *"미발동"* 이 정상 — 종결 요건 아님.

## 9. 열린 질문

- **Q1 (제0원칙):** 최악 KIS +20건/일(실패 종목당 +1)을 "재시도안" 판정에 포함된 것으로 보는가 — 기획자는 포함으로 판단.
- **Q2:** 09-25 전례처럼 90초 단위 장애에는 2초 1회 재시도가 효과 없다. 그 경우 후보를 잃는 것은 **수용**(대안: 장시간 대기는 자동 START 를 늦춰 보유 감시를 깎는다). 이견 있으면 알려 달라.

---

## §BE-2. `apply-plan` 가격 검증에도 같은 재시도 (크기 XS · 2026-09-28 사용자 판정)

### BE-2.1 목적
`build-plan` 이 재시도로 살린 종목이 **바로 다음 단계** `apply-plan` 의 시세 조회 일시 오류 1회로 **계획 전체 거부(exit 1)** 를 만들지 않게 한다.

### BE-2.2 실측 사실 (코드 전수 확인 · `da46966` 기준)
- `scripts/apply-plan.mjs` 의 `getPrice` 호출은 **1곳뿐**이다 — 가격 sanity 루프(`if (!skipPriceCheck && errors.length === 0 && plan.candidates?.length)` 블록)의 `const q = await getPrice(c.ticker)`. 그 `try` 의 `catch` 가 `push(\`candidates[${i}]\`, \`시세 조회 실패: ${e.message}\`)` 로 errors 에 싣고 → 계획 전체 exit 1.
- `apply-plan` 은 **이미 `./build-plan.mjs` 를 import 한다**(`financialVerdict`·`quoteIsLive`·`screenStatus`). 즉 build-plan 모듈 평가는 **오늘 매 실행 이미 일어나고 있다** — 이름 하나를 import 목록에 더해도 모듈 평가·최상위 부작용은 **증가 0**이다.
- `build-plan.mjs` 의 CLI 본체는 `if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)` 가드 안에 있다(`args` 파싱도 함수 내부). `build-plan` 은 `apply-plan` 을 import 하지 않는다(순환 없음 · 공통 의존 `core-monthly.mjs` 는 양쪽이 이미 import).
- 반대로 `apply-plan.mjs` 는 **최상위 스크립트**(`process.argv` 최상위 파싱 · 검증이 최상위 `await`)라 import 대상이 될 수 없다 — 헬퍼를 이쪽에 두는 안은 성립하지 않는다.

### BE-2.3 헬퍼 위치 판정
**`build-plan.mjs` 에 그대로 둔다 · `apply-plan` 은 기존 `./build-plan.mjs` import 목록에 `getPriceRetryOnce` 를 추가한다.**
- 근거: BE-2.2 의 두 사실(이미 import 중 · CLI 가드) — 새 의존 간선 0 · 새 파일 0.
- ⛔ `engine/kis/quoteRetry.mjs` 신설 안 **기각**: 이득(부작용 격리)이 이미 0인데 파일·import 경로만 늘고, `engine/kis/` 에 두면 **데몬이 가져다 쓰기 쉬운 자리**가 된다(§5 불변식 "데몬 사본 금지" 와 반대 방향).
- ⛔ `apply-plan` 안에 헬퍼 사본·인라인 재시도 루프 금지(정의는 리포 전체 1곳).

### BE-2.4 규칙
1. 그 1곳을 `const q = await getPriceRetryOnce(c.ticker)` 로 교체. 주입 인자 없음(기본값 = 실 `getPrice` · 2000ms).
2. 분류·횟수·대기·두 번째 실패 메시지는 §4.1·§4.2 **그대로**(새 규칙 0).
3. 재시도도 실패 → **지금과 같은** `시세 조회 실패: <메시지>` push → 계획 전체 exit 1(추측 0 · 문구 무변경 · 메시지가 `재시도 후 ` 로 시작할 뿐).
4. 영구 오류(`rt_cd`·4xx 등) → 재시도 없이 즉시 같은 거부.
5. `catch` 블록·그 뒤 게이트(`quoteIsLive`·`priceIsSane`·손절/익절 대 현재가·±30%·상태·재무) 순서·내용 **무변경** — 재시도 성공 시 두 번째 응답으로 판정.

### BE-2.5 경로별 영향 · 시간 예산
| 경로 | 영향 |
|---|---|
| `--no-price-check` | 루프 자체를 건너뛴다 → **무변경**(KIS 0건 그대로) |
| `premarket` 2단계(09:03) · `AH` 장중 전체 실행 | 같은 `apply-plan` 을 spawn → 재시도 적용 |
| LLM 에스컬레이션 산출물 검증 | 같은 루프 → 적용. **게이트를 하나도 완화하지 않는다**(시세 획득만 재시도) |
| `--integration` 실 KIS 테스트 | 호출 규약 무변경 |

- 시간: 후보 N종목(계획 후보 ≤ 국면 동시보유 상한 + 코어 상위 N) × 최대 +7초. `build-plan` 과 합산해도 한 종목의 최악 호출은 **4회**(두 단계 × 2) · 전면 장애 최악 `build-plan` +140초 + `apply-plan` +7N초 → N=10 이어도 +210초 · 09:03 시작 기준 조회 부분 약 09:10 · **09:20 상한 안**.
- KIS: 실패 종목당 +1 · 정상일 +0 · 제0원칙은 §6 판단과 동일(Q1).
- LLM: +0.

### BE-2.6 게이트 · 역주입
기존 `agStubKis` 를 확장한다: `outputOf(ticker, n)` 에 **그 종목의 n번째 시세 요청 번호**를 넘기고, 반환이 `{ __httpStatus: 503 }` 면 그 상태로 응답 · 스텁이 종목별 시세 요청 횟수를 노출. ⛔ 새 스텁 서버 사본 금지. 실행 규약은 `G-AG12 runApply` 그대로 — **`STOCK_ROOT` = 임시 디렉터리 · `agStubEnv`(KIS_BASE_URL 강제 덮어쓰기) · `--no-cash-check` · 후보는 새틀라이트만(코어 없음 → `cache/factors` `consumedOnDate` 무접촉)**. 통과 판정은 G-AG12 ⓑ 방식(시가 형성 + `mang_issu_cls_code: 'Y'` → *"가드 뒤 상태 게이트 도달"* = 관리종목 사유 · 재무 게이트·plan 저장까지 가지 않는다).
- **`G-BE4` (apply-plan 값 단언 · spawn · 각 케이스 실 대기 2초 포함)**
  ⓐ 1번째 503 → 2번째 정상(관리종목 시세): 출력에 `시세 조회 실패` **없음** · `관리종목` 있음 · 시세 요청 **2회**
  ⓑ 2번 모두 503: exit 1 · 출력에 `시세 조회 실패: 재시도 후` · 시세 요청 **2회** · plan 파일 미생성
  ⓒ `rt_cd:'1'`(스텁 미등록 = 영구): exit 1 · `시세 조회 실패` 있음 · `재시도 후` 없음 · 시세 요청 **1회**
- **`G-BE5` (배선 grep · 주석 제거 후 코드 기준)** ⓐ `apply-plan.mjs` 에 `await getPrice(` **0건** ∧ `getPriceRetryOnce(` **1건** ∧ import 원천이 `'./build-plan.mjs'` ⓑ `function getPriceRetryOnce` 정의가 `scripts/`·`engine/` 전체에서 **정확히 1건**(build-plan) ⓒ 기존 `G-BE3` 의 데몬 0건 단언 유지.
- ⚠️ `agQuoteSegments` 는 이미 `getPrice(?:RetryOnce)?` 를 센다 — AG 계열 apply-plan 세그먼트 단언이 교체 뒤에도 같은 지점을 잡는지 개발자가 확인(`indexOf > 0` 선행 단언 규약).
- **역주입(exit code 로만)**: ① apply-plan 호출부를 `getPrice` 로 되돌림 → `G-BE4 ⓐ`·`G-BE5 ⓐ` exit ≠ 0 ② apply-plan 에 헬퍼 사본 정의 → `G-BE5 ⓑ` exit ≠ 0 ③ 스텁 확장을 무시(항상 200) → `G-BE4 ⓐ` 의 요청 2회 단언이 잡는지(스텁 자체의 거짓 초록 방지).
- ⛔ 게이트 밖에서 `apply-plan` 을 검증 목적으로 손으로 돌릴 때도 **`STOCK_ROOT` 를 임시 디렉터리로**(CLAUDE.md 함정 — 정상 케이스가 실제 `state/plan-<오늘>.json` 을 저장하고 코어가 담기면 `consumedOnDate` 로 그 달 코어가 소비된다).

### BE-2.7 배정 · 일정
| 작업 | 담당 에이전트 |
|------|---------------|
| apply-plan 호출부 1곳 · import 1이름 · 스텁 확장 · `G-BE4`·`G-BE5` · 역주입 | `trading-engineer` |
| 리뷰(`guess:` `bug:` · 게이트 완화 0 · 데몬 무접촉 · 스텁 거짓 초록) | `code-reviewer` |
| 커밋 · 백로그 `BE` 행 상태 갱신 | `git-release-manager` |

- **`AG` §8-3 기준 코드 문장 갱신은 오케스트레이터가 한다** — 대기 중인 정정 수정과 같은 커밋. 기획자 제안 문구(체인 끝 추가): *"→ `BE-2` `<해시>`(`apply-plan` 가격 검증 시세 조회 일시 오류 1회 재시도 · 실패한 조회에서만 거동 변경 · 거부 규칙 무변경)"*.
- 일정: 2026-09-28 당일 커밋 → 그 뒤 스펙 전체 아카이브 가능(§8.4 실물 확인은 종결 요건 아님).

---
면책: 모의투자용 시스템 설계 문서이며 투자 자문이 아니다.
