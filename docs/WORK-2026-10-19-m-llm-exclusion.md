# 스펙: 후보 M — 장전 후보 LLM 뉴스 점검(**빼기 전용** 선택적 증강)

> 상태: 📝 **스펙 2회차 2026-10-19** · 1회차(`e52d090`) Q1~Q8 사용자 판정 반영 · **새 판정 대기(Q9~Q12)** · ⛔ 판정 전 구현 착수 금지 · ⛔ **M0(재개 조건 실측) 결과 전 M1 착수 금지**(Q3)
> 근거: 백로그 "후보 M"(2026-08-06 사용자 요청 · 2026-10-14 LLM 트랙 보류에서 분리 · 2026-10-19 스펙 작성 지시 · 같은 날 판정 *"권고대로 하되 llm은 chatgpt나 gemini등 무료 플랜으로 할수있는 ai로 선택해서 할수 있을까?"*)
> 크기: S(M1) · 리스크 축: **신규 진입 후보를 줄이기만 한다** — 손절·익절·보유·주문 코드 무접촉
> ⚠️ **제0원칙(비용)·제1원칙(장전 LLM 0회) 변경 대상.** Q1 은 조건부 승인됐고, 비용 경로는 Q2 판정으로 **"무료 등급 제공자를 설정으로 고른다"** 가 됐다. 단 **"무료" 를 코드가 완전히 강제할 수는 없다**(§4.3) — Q10 이 그 잔여 위험의 수용 여부다.
> 면책: 이 스펙이 만드는 제외 판정은 LLM 의 뉴스 판독이며 사실 확인을 보장하지 않는다. 모의투자 성과는 실거래를 보장하지 않으며 투자 자문이 아니다.

## 목적

룰(`screen-candidates`)이 뽑은 장전 후보 중 **지정·공시 플래그보다 먼저 나온 악재 뉴스**가 있는 종목을, 사용자가 `.env` 로 고른 **무료 등급 LLM** 이 **빼기만** 하게 하고, 꺼져 있거나 실패하면 룰 결과를 그대로 쓴다.

---

## 사용자 판정 기록

### 1회차 판정 (2026-10-19 · *"권고대로 하되 …"*)

| # | 질문 | 판정 |
|---|------|------|
| Q1 | 제1원칙 변경 — 장전 LLM 0 → 0~1회/일 | **(A) 승인 — 단 M0 결과가 §7.4 기준을 넘을 때만** |
| Q2 | 과금 경로 | **변경 → "무료 플랜 AI 를 선택해서 쓴다"** — 제공자를 `.env` 로 고른다(§3 R0 · §4). 1회차 (a)·(b)·(c) 는 폐기 |
| Q3 | M0 선행 | **(A) M0 → 판정 → M1** |
| Q4 | 삽입 위치 | **(A) 1단계 꼬리 계산 · 2단계 적용** |
| Q5 | 켜는 방식 | **(A) 옵트인 · 기본 꺼짐** — 2회차에서 형태만 `PREMARKET_LLM_EXCLUDE=1` → `PREMARKET_LLM_PROVIDER=<제공자>`(비움·`off` = 꺼짐)로 바뀐다(변수 1개 · 의미 동일) |
| Q6 | 전부 제외 응답 | **(A) 수용 + 알림 명시** |
| Q7 | 제외 문턱 | **(A) 구체 사건 + 출처·날짜** |
| Q8 | 범위 | **(A) 단기 매매 후보만** |

### 2회차 새 판정 질문 (권고안 포함)

| # | 질문 | 선택지 | 권고 | 이유 |
|---|------|--------|------|------|
| **Q9** | **M1 에 구현할 제공자** | (A) `gemini-api` 1종(+`off`) · (B) (A) + `codex-cli`(ChatGPT 무료 로그인) · (C) (A) + `claude-cli`(1회차 설계 · 구독 필요 = 무료 아님) · (D) 전부 + `agy-cli` | **(A)** | §4 실측: 무료 + 웹 검색 + 비대화 호출이 **공식 문서로 서는 것은 Gemini API 무료 등급뿐**이다. Gemini CLI 무료 로그인은 **2026-06-18 종료**, ChatGPT 무료의 Codex 포함 여부는 공식 문서끼리 어긋나고, 에이전트 CLI(Codex·Antigravity)는 셸 도구가 있어 봉인이 약하다(§4.4). 어댑터 경계(R0)는 지금 만들므로 나중 추가는 **파일 1개 + 그 제공자의 M0-c** 다 |
| **Q10** | **`gemini-api` 의 결제 연결 위험** — 같은 키라도 그 키의 Google Cloud 프로젝트에 결제 계정이 연결되면 **유료 서비스로 과금된다**. 코드는 이를 판별할 수 없다(§4.3) | (A) 수용 — 설치자가 **결제 미연결 프로젝트**의 키를 쓴다 · `.env.example` 경고 · 코드는 호출 수 상한(1회/일)으로 최악 비용만 묶는다 · (B) 무료를 코드로 보장 못 하면 `gemini-api` 도 보류 | **(A)** | 최악(결제 연결된 키) 추정 **월 약 $1~$5**(§4.3 · 단가 확인 필요)이고 상한이 호출 수로 결정론적으로 묶인다. 판별 API 는 결제 계정 OAuth 가 필요해 범위 밖이다 |
| **Q11** | **무료 등급 데이터 이용 약관** — Gemini API 무료(Unpaid Services)는 입력·출력이 **제품 개선에 쓰이고 사람이 검토할 수 있다** | (A) 수용 — 프롬프트는 **티커·종목명·시장** 공개 정보뿐(가격·계좌·키 0) · (B) 거부(M 보류) | **(A)** | 보내는 것이 이미 공개된 종목 목록이다. R2-1 이 프롬프트 입력을 3필드로 못박는다(`G-LX1x` 가 잠근다) |
| **Q12** | **모델 지정** | (A) `PREMARKET_LLM_MODEL` **필수 · 코드 기본값 없음**(없으면 `CONFIG_INVALID`) · (B) 코드에 기본 모델명 | **(A)** | 무료 등급 모델 목록이 2026 년에만 여러 번 바뀌었다(Pro 무료 제외 · Flash RPD 축소 보고 · §4.2). 코드 리터럴은 그 모델이 퇴역한 날부터 **매일 조용히 실패**한다. 설치자가 AI Studio 에서 무료 등급 + 검색 가능을 확인한 모델명을 적는다(M0-c-1) |

**K 와의 관계(1회차 그대로):** M0 에서 잡힌 사례가 **공시형**이면 결정론 후보 `K`(DART)가 먼저다. **뉴스형**이 나와야 M 의 몫이다(§7.2 표의 유형 칸).

---

## 0. 경계 (⛔ 이 스펙이 건드리지 않는 것)

- 데몬·`risk.mjs`·`executor.mjs`·주문·손절·익절·트레일링·EOD·`rollover-lines`·`settle-day`·`core-monthly` — **무접촉**. 보유 종목은 대상이 아니다(**팔지 않는다**).
- `screen-candidates.mjs` 무접촉 · `premarket-stage1-<날짜>.json` 은 **그대로 남는다**(룰 원본 기록).
- `apply-plan.mjs` 검증 무접촉 · `VALID_WARNING_CODES` 추가 0건.
- `evaluatePremarketGate` 판정 순서 · `STAGE_TIMES` · `AUTO_START_TIMES` · `PREMARKET_TIMEOUT_MS` · `BH` 재시도 — **무변경**. 시각 리터럴 신설 0건.
- `engine/httpTimeout.mjs` **무변경** — ⛔ `MAX_MS`(60초)를 이 스펙 때문에 올리지 마라(데몬 경로의 상한이다 · P14).
- KIS 호출 **+0**. Supabase 스키마·마이그레이션 **0건**. 웹·GUI 화면 변경 **0건**. 텔레그램 **발송 +0**(기존 2단계 완료 1건에 줄만 싣는다).
- LLM 에게 **추가·순서 변경·가격·비중·전략 배정 권한 0**. LLM 출력이 계획에 들어가는 길은 `enrichment` 진단 블록(티커·사유 문자열) 하나뿐이다.
- ⛔ **웹 UI 자동화·스크래핑 제공자 0건**(ChatGPT·Gemini 웹 앱 등 · §4.1 근거).

---

## 1. 전제 실측 (2026-10-19 코드 판독 · 1회차 승계 + 2회차 추가)

| # | 사실 | 근거 |
|---|------|------|
| P1 | 1단계 = `sync-state` → 지표 → 국면 → 선발 · 산출물 `state/premarket-stage1-<날짜>.json` = `screen-candidates` stdout 그대로 · **성공한 시도에서만** 쓴다 | `scripts/premarket.mjs:406-492` |
| P2 | `retryStage1` 은 시도 본문을 감싼다 — 안쪽에 넣은 것은 **시도마다** 다시 돈다 | `premarket.mjs:292-306` |
| P3 | `ctx.retryUntilMs` 는 **자동 1단계에서만** 값이 있다. 값 = 오늘 `STAGE_TIMES[1]`(09:03) − 선택된 소요 상한(데몬 없음 → **08:53** · 가동 중 → 08:33) | `premarket.mjs:269-275` · `gui/main/premarket.ts:39·58·388` |
| P4 | 1단계 정상 종료 ~08:06 · 자동 START 08:55 는 브리핑이 돌고 있으면 **지연**(상한 09:20) | CLAUDE.md 워크플로우 A · `gui/main/daemonControl.ts:178` |
| P5 | 2단계는 `build-plan --candidates <stage1 경로>` → `apply-plan` · 후보 순서 = 우선순위 | `premarket.mjs:537-605` · `build-plan.mjs:1319-1419` |
| P6 | `apply-plan` 은 미검증 최상위 진단 필드를 그대로 저장한다(`screening` 전례) | `apply-plan.mjs:851-852` |
| P7 | 미러는 계획에서 `candidates` 만 `watchlist` 로 올린다 | `engine/mirror/map.mjs:164` |
| P8 | `sync-state` 는 계획 파일을 동기화하지 않는다 | `scripts/sync-state.mjs` |
| P9 | 후보 ≤ 15종목 · 각 후보에 `ticker`·`name`·`market` | `screen-candidates.mjs:74·165` |
| P10 | 리포 안 `state/` 0건 — 기획자가 과거 산출물을 볼 수 없다 | Glob |
| P13 | 게이트 접두사 **`G-LX`**(리포 0건) | `scripts/test-gate.mjs` |
| **P14** | `httpTimeoutMs(envName, defaultMs)` 는 **1~60초로 clamp** 한다(범위 밖 = 기본값) — LLM HTTP 호출 1건의 상한은 60초다 | `engine/httpTimeout.mjs:31-44` |

(1회차 P11·P12 — `claude -p` 플래그·Anthropic 검색 단가 — 는 부록 A 로 옮겼다. M1 범위가 Q9 (A) 면 쓰이지 않는다.)

---

## 2. 삽입 위치 (Q4 (A) 확정 · 1회차와 같다)

```
08:00 1단계 ─ sync → 지표 → 국면 → 선발 → stage1 파일 → 📊 1단계 텔레그램 ─┐ (retryStage1 안)
                                                                         │
      [M] 1단계 꼬리 ─ 조건 충족 시 enrich-candidates 1회(≤ ENRICH_TIMEOUT_MS) → premarket-enrich-<날짜>.json   (retryStage1 밖)
          조건: 제공자 설정 ∧ 자동 1단계(retryUntilMs ≠ null) ∧ now + ENRICH_TIMEOUT_MS ≤ retryUntilMs ∧ 후보 ≥ 1
08:55 자동 START (꼬리는 retryUntilMs(≤08:53) 전에 끝난다 → 지연 사유 0)
09:03 2단계 ─ [M] enrich 파일 판독·검증 → 제외 적용한 임시 후보 파일 → build-plan → apply-plan → 2단계 텔레그램(+1줄)
```

수동 실행·장중 브리핑(`AH`)·전체 실행에서는 꼬리가 돌지 않는다(`retryUntilMs === null`). 그날 자동 꼬리가 만든 유효한 enrich 파일이 있으면 수동 2단계도 적용한다(파일 판독일 뿐).

---

## 3. 규칙 (결정론)

### R0. 제공자 어댑터 경계 (2회차 신설)

1. **설정** — `.env` 3키:
   - `PREMARKET_LLM_PROVIDER` — `''`(미설정)·`off` = 꺼짐(기본). 구현된 값: **Q9 (A) 면 `gemini-api` 하나.** 그 밖의 값(`gemini-cli`·`codex-cli`·오타 등) → `CONFIG_INVALID`(호출 0 · 알림 줄에 보인다).
     - ⛔ 대소문자·공백 정규화 금지(`'Gemini-API'` 는 `CONFIG_INVALID`) — 설정 오류를 조용히 고치지 않는다.
   - `PREMARKET_LLM_MODEL` — **필수 · 기본값 없음**(Q12 (A)). 비면 `CONFIG_INVALID`. 값은 URL 경로에 들어가므로 `^[A-Za-z0-9._-]+$` 가 아니면 `CONFIG_INVALID`(경로 주입 차단).
   - `GEMINI_API_KEY` — `gemini-api` 전용. 비면 `CONFIG_INVALID`.
2. **어댑터 계약** — 제공자마다 함수 1개. **"프롬프트 → 원시 텍스트" 만** 책임진다.
   ```
   adapter({ system, user }, { timeoutMs, model, fetchImpl }) →
     { ok: true,  text: string, meta: { searchCount: number|null, costUsd: number|null } }
   | { ok: false, status: 'TIMEOUT'|'RATE_LIMITED'|'AUTH_FAILED'|'CLI_NOT_FOUND'|'FAILED', httpStatus: number|null }
   ```
   - 어댑터는 **던지지 않는다**(공통 계층이 그래도 `try` 로 감싸 `FAILED` 로 접는다).
   - ⛔ 어댑터가 `exclude`·`reason`·1단계 티커 집합을 알지 마라 — 응답 의미 해석 0.
   - 어댑터의 실패 결과에 **응답 본문 문자열·예외 메시지·URL 을 싣지 마라** — `status` 와 `httpStatus` 숫자뿐이다(`secret:` · 키·쿼리 노출 축을 원천 차단).
3. **공통 계층**(`scripts/enrich-candidates.mjs` **한 곳**이 소유 · 제공자별 사본 금지):
   - 설정 판독(R0-1) → 프롬프트 조립(R2-1·R2-3) → `PROVIDERS[provider]` 호출 → **`parseExclusion(text, stage1Tickers)`**(R3) → 기록(R4).
   - JSON 추출은 제공자 무관 한 벌이다 — 구조화 출력이 있는 제공자도 **텍스트로 넘기고** 같은 추출·검증을 탄다.
4. **어댑터 등록** — `scripts/llm-providers.mjs` 의 `PROVIDERS` 객체 하나. 제공자 추가 = 함수 1개 + 키 1개 + 그 제공자의 M0-c + 게이트 행. ⛔ 공통 계층에 `if (provider === …)` 분기를 두지 마라(설정 필수 키 판정 표 1개는 예외 — R0-1 을 표로 둔다).

### R1. 실행 조건 — 1단계 꼬리 (`premarket.mjs::runStage1` 이 `retryStage1(...)` 반환 **뒤**)

1. `PREMARKET_LLM_PROVIDER` 가 `''`·미설정·`'off'` → **아무것도 하지 않는다**(spawn 0 · 파일 0 · 로그 0).
2. `ctx.retryUntilMs === null` → 하지 않는다(파일 0).
3. `screen.candidates.length === 0` → 하지 않는다(파일 0).
4. `Date.now() + ENRICH_TIMEOUT_MS > ctx.retryUntilMs` → 호출하지 않고 enrich 파일에 `SKIPPED_NO_TIME` 기록.
5. 오늘 enrich 파일이 이미 있고 `status === 'OK'` 이며 `stage1Tickers` 가 현재 1단계 후보와 같다 → 다시 부르지 않는다(1일 1회).
6. 그 밖 → `scripts/enrich-candidates.mjs --stage1 <stage1 경로>` 를 `spawnSync(timeout: ENRICH_TIMEOUT_MS + 15_000, env: <정제 env>)` 로 1회 실행. **결과와 무관하게 1단계는 성공으로 끝난다** — ⛔ `runStage`·`fail()` 로 부르지 마라 · ⛔ `retryStage1` 시도 본문 안에 넣지 마라.
   - **정제 env(공통 · 전 제공자)** = 부모 env 에서 `KIS_`·`SUPABASE_`·`TELEGRAM_`·`WATCHDOG_` 접두사 키와 `WEB_APP_URL` 을 지운 사본. `PREMARKET_LLM_*`·`GEMINI_API_KEY`·OS 변수(`PATH`·`HOME`·`USERPROFILE`·`APPDATA` 등)는 남긴다.
7. `ENRICH_TIMEOUT_MS = 180_000`(지속시간 상수). `emitResult` 를 다시 부르지 않는다.

### R2. 호출 — `scripts/enrich-candidates.mjs`(신규 · KIS·텔레그램·미러 import 0)

1. 입력: stage1 `candidates[]` 에서 **`ticker`·`name`·`market` 만**(Q11 — 가격·지표·계좌·키 0).
2. 제공자 호출 — **Q9 (A) 의 `gemini-api` 어댑터**:
   - `POST https://generativelanguage.googleapis.com/v1beta/models/<PREMARKET_LLM_MODEL>:generateContent`
   - 헤더: `Content-Type: application/json` · **`x-goog-api-key: <GEMINI_API_KEY>`**. ⛔ **키를 쿼리스트링(`?key=`)에 싣지 마라** — URL 은 예외·프록시·로그에 남는다(`AK` 의 텔레그램 URL 토큰 조항과 같은 결).
   - 본문: `systemInstruction`(프롬프트 파일) · `contents`(사용자 프롬프트) · `tools: [{ google_search: {} }]` · `generationConfig: { temperature: 0, maxOutputTokens: 4096 }`. ⛔ `responseJsonSchema`·`responseMimeType` 은 M1 에서 **보내지 않는다**(검색 도구와의 동시 지원이 모델 세대마다 다르다 · §4.2 · 경로 한 벌 유지 — M0-b 형식 위반율이 높으면 그때 재판정).
   - `signal: AbortSignal.timeout(httpTimeoutMs('PREMARKET_LLM_HTTP_TIMEOUT_MS', 60_000))` — 상한 60초(P14).
   - 응답 매핑(어댑터):
     | 결과 | `status` |
     |------|----------|
     | 200 · `candidates[0].content.parts[].text` 를 이어 붙인 문자열이 비지 않음 | `ok: true` · `meta.searchCount` = `candidates[0].groundingMetadata.webSearchQueries` 길이(없으면 `null`) · `costUsd: null` |
     | 200 · 텍스트 없음(차단·`finishReason` 이상) | `FAILED` |
     | 429 | **`RATE_LIMITED`** · **재시도 0회** |
     | 400(키 무효 포함)·401·403 | `AUTH_FAILED` — 400 은 요청 형식 오류일 수도 있으나 구분하지 않는다(어느 쪽이든 그날 룰 그대로 · 본문 미기록 원칙) |
     | 그 밖 4xx·5xx | `FAILED` |
     | `TimeoutError`·`AbortError` | `TIMEOUT` |
     | 그 밖 예외(네트워크) | `FAILED` |
   - **재시도 0회의 이유:** 무료 한도 초과는 몇 초 뒤 풀리지 않고(분·일 단위), 5xx 재시도는 꼬리 시간 예산(R1-4)을 갉는다. 실패 = 그날 룰 그대로이므로 재시도의 이득이 작다.
3. 프롬프트 요지(프롬프트 파일 1벌 · 제공자 공통):
   - 각 종목에 대해 **직전 거래일 장 마감 이후** 보도·공시 중 **구체 사건**이 있으면 제외: 횡령·배임·압수수색·기소 · 대규모 리콜·생산 중단·대형 사고 · 감사의견 비적정·상장폐지 사유 · 거래정지·관리종목·투자경고 지정 예고 · 대규모 유상증자·전환사채 · 최대주주 대량 매도 · 중대 소송 패소.
   - **제외하지 않는다**: 주가 등락 · 증권사 의견 · 업종 일반 뉴스 · 출처 없는 루머 · 판단 불가(Q7 (A)).
   - 출력: **`{"exclude":[...],"reason":{...}}` JSON 객체 하나만 · 다른 글자 0** · 사유에 출처·날짜.
4. `CLI_NOT_FOUND` 는 CLI 어댑터 전용(M1 에서 도달 경로 0 — Q9 (B)~(D) 대비로 열거만 둔다).

### R3. 응답 검증 — `parseExclusion(text, stage1Tickers)` (공통 · 하나라도 어기면 **통째 폐기** · 제외 0)

1. **JSON 추출(결정론 한 벌):** ① 앞뒤 공백 제거 ② 전체가 ```` ``` ```` 펜스 하나로 감싸여 있으면(첫 줄 ```` ``` ```` 또는 ```` ```json ````, 끝 줄 ```` ``` ````) 펜스만 벗긴다 ③ 결과에서 **첫 `{` 부터 마지막 `}` 까지**를 잘라 `JSON.parse` → 실패 또는 `{`/`}` 부재 → `INVALID_RESPONSE`. ⛔ 여러 후보 객체를 찾아 고르지 마라 · ⛔ 관대한 JSON 파서·주석 제거·따옴표 교정 금지(`BN` 과 같은 결 — 관대화가 판독을 조용히 바꾼다).
2. 최상위가 객체 · 키 집합이 **정확히** `{ exclude, reason }` → 아니면 `INVALID_RESPONSE`.
3. `exclude` 는 문자열 배열 · 중복 0 · ⛔ 대소문자·공백 정규화 금지.
4. **`exclude` ⊆ 1단계 후보 티커 집합** — 하나라도 밖이면 `OUT_OF_SET`.
5. `reason` 은 객체 · 키 집합 === `exclude` 집합 · 값은 공백 아닌 문자열 · 길이 ≤ 200자. 출처·날짜 유무는 검사하지 않는다(의미 검사 = 비결정적).
6. `exclude: []` → `OK` · 제외 0. 전 후보 제외 → `OK`(Q6 (A)).

### R4. 기록 — `state/premarket-enrich-<날짜>.json`(신규 · `writeJSON` 원자 쓰기 · R1-4·R0·R2·R3 의 모든 결말에서 쓴다)

```json
{
  "asOfDate": "2026-10-20",
  "generatedAt": "2026-10-20T08:07:41+09:00",
  "stage1Tickers": ["005930", "000660"],
  "provider": "gemini-api",
  "model": "<설치자가 적은 값>",
  "enrichedBy": "llm",
  "status": "OK",
  "httpStatus": null,
  "exclude": ["000660"],
  "reason": { "000660": "공장 화재로 일부 라인 가동 중단 (연합뉴스 10/19)" },
  "searchCount": 12,
  "durationMs": 31210,
  "costUsd": null
}
```

- `enrichedBy`: `OK` 일 때만 `"llm"`, 그 밖은 `null`. `exclude`·`reason` 은 `OK` 가 아니면 `[]`·`{}`.
- `status` 열거: `OK` · `CONFIG_INVALID` · `TIMEOUT` · `RATE_LIMITED` · `AUTH_FAILED` · `CLI_NOT_FOUND` · `FAILED` · `INVALID_RESPONSE` · `OUT_OF_SET` · `SKIPPED_NO_TIME`.
- `provider`·`model` 은 env 원문(`CONFIG_INVALID` 판정 근거 확인용) — ⛔ **`GEMINI_API_KEY` 값은 어떤 필드에도 싣지 마라.**
- `searchCount` — 과금 노출 가시화용(검색 1건당 과금 모델이 있다 · §4.3). 모르면 `null`(추측 금지).
- 마이그레이션 불필요 — 새 파일 · **부재 = 미실행**.

### R5. 적용 — 2단계 (`premarket.mjs::runStage2`, `checkStage2Preconditions` 뒤 · `build-plan` 앞 · 1회차와 같다)

1. 적용 조건(**모두** 참): 판독 성공 · `asOfDate === today` · `status === 'OK'` · `enrichedBy === 'llm'` · `stage1Tickers` 가 현재 stage1 후보 티커 배열과 **순서까지 동일** · `exclude ⊆ stage1Tickers`(다시 잰다).
2. `kept = screen.candidates.filter(c => !excludeSet.has(c.ticker))` — 순서 보존 · 원소 무변형 · 새 원소 0.
3. 임시 디렉터리에 `{ ...screen, candidates: kept, enrichment }` → `build-plan --candidates`. 적용하지 않는 날도 같은 경로(분기 한 벌).
4. `enrichment` 블록(검증 필드로 **새로 조립** · ⛔ 응답 spread 금지): `{ enrichedBy, provider, status: <파일 status | 'NOT_RUN' | 'STALE'>, inputCount, excluded: [{ ticker, name, reason }], searchCount }`. 제공자 꺼짐 → 블록 미탑재.
5. 판독 예외는 삼키고 `STALE` — ⛔ 2단계를 실패시키지 마라.

### R6. 계획 기록 — `build-plan.mjs` (1회차와 같다)

후보 파일의 `enrichment` 키 **하나만** 초안 최상위에 복사 · `apply-plan` 무검증 저장 · ARCHITECTURE §4.2 에 "`enrichment`(선택 · 진단용 · 미검증)" 절.

### R7. 알림 — 기존 2단계 완료 1건에 1줄 (발송 +0)

| 상태 | 줄 |
|------|----|
| 제공자 꺼짐 | (없음) |
| `OK` · 제외 0 | `🔎 뉴스 점검(<provider>): 후보 N종목 · 제외 0 · 검색 S회` |
| `OK` · 제외 k | `🔎 뉴스 점검(<provider>): 후보 N종목 중 k종목 제외 — 이름(사유 앞 60자) · …  · 검색 S회` |
| 그 밖 | `🔎 뉴스 점검(<provider>) 미적용(<상태 한국어>) — 룰 결과 그대로` |

- `검색 S회` 는 `searchCount !== null` 일 때만.
- 상태 한국어(표 1개가 소유): `CONFIG_INVALID` 설정 오류 · `RATE_LIMITED` **무료 한도 초과** · `AUTH_FAILED` 인증 실패 · `TIMEOUT` 시간 초과 · `CLI_NOT_FOUND` 실행 파일 없음 · `FAILED` 호출 실패 · `INVALID_RESPONSE` 응답 형식 오류 · `OUT_OF_SET` 후보 밖 종목 응답 · `SKIPPED_NO_TIME` 시간 부족 · `NOT_RUN` 미실행 · `STALE` 1단계와 불일치.
- ⛔ 꼬리·enrich 에서 텔레그램을 보내지 마라 · ⛔ `parse_mode` 금지(`AK`).

---

## 불변식

- **출력 후보 ⊆ 입력 후보, 순서 보존** — 제공자·응답 내용과 무관하게.
- 제공자 꺼짐·실패·한도 초과·형식 오류 → 그날 계획 후보 = 증강 없는 계획과 **같은 후보 집합**.
- 1단계 성공/실패·`BH` 재시도 횟수·1단계 알림 수는 증강 유무와 무관하다.
- 증강은 `retryUntilMs` 전에 끝난다 → 08:55 자동 START 지연 0.
- LLM 호출 ≤ 1회/일 · HTTP 재시도 0.
- **응답 검증 계층은 1벌**(`parseExclusion`) — 제공자 수와 무관.
- **API 키는 요청 헤더에만 존재한다** — URL·로그·예외·enrich 파일·stdout·stderr 에 0.
- 보유 포지션·손절선·월간 보유·`capitalPlan`(`forcedRebalance`)·`coreScoring`·`warnings` 를 증강 코드가 읽거나 쓰지 않는다(`Y-6` 격리 · 1회차 절 그대로 — 계획을 만들지 않으므로 `Y-6` 를 열지도 닫지도 않는다).

---

## 4. 제공자 실측 (2026-10-19 · 공식 문서 우선)

### 4.1 가능/불가 표

| 제공자 | 무료 경로 | 비대화 호출 | 웹 검색 | 구조화 출력 | 판정 | 근거 |
|--------|-----------|-------------|---------|-------------|------|------|
| **Gemini API**(AI Studio 키 · 무료 등급) | ✅ 무료 등급 존재 · 결제 미연결 프로젝트면 무료 | ✅ REST `generateContent` · 헤더 `x-goog-api-key` | ⚠️ `google_search` 도구 · **무료 등급 허용량이 모델 세대마다 다르다** — 2.5 Flash/Flash-Lite "무료 500 RPD(공유)" 표기 · Gemini 3 이후 "월 5,000건(공유) 뒤 $14/1,000" 표기 · 포럼에 "3.x 무료 등급은 검색 불가" 보고 → **확인 필요(M0-c-1)** | Gemini 3 가이드에 검색+스키마 동시 예시 · 2.5 는 미확인 → M1 은 텍스트 추출 | **✅ 1순위** | [가격](https://ai.google.dev/gemini-api/docs/pricing) · [검색 grounding](https://ai.google.dev/gemini-api/docs/google-search) · [rate limits](https://ai.google.dev/gemini-api/docs/rate-limits) · [API 키 헤더](https://ai.google.dev/api) · [Gemini 3 가이드](https://ai.google.dev/gemini-api/docs/gemini-3) · [포럼: 3.x 무료 검색](https://discuss.ai.google.dev/t/search-grounding-rpd-limit-for-gemini-3-x/187033) |
| **Gemini CLI**(구글 계정 로그인) | ❌ **2026-06-18 무료·Google AI Pro/Ultra 서비스 종료** · 유료 API 키·Code Assist Standard/Enterprise 만 유지 · 무료 API 키 유지 여부 미명시 | (`-p` · `--output-format json` · exit 0/1/42/53 — 문서상 존재) | (`google_web_search`) | 스키마 플래그 없음 | **❌ 제외** — 무료 경로 소멸 | [전환 공지 #27274](https://github.com/google-gemini/gemini-cli/discussions/27274) · [README](https://github.com/google-gemini/gemini-cli/blob/main/README.md) · [headless](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/headless.md) · [quota](https://github.com/google-gemini/gemini-cli/blob/main/docs/resources/quota-and-pricing.md) |
| **Antigravity CLI**(`agy` · Gemini CLI 후속) | ⚠️ 개인 무료 등급이 있다는 보도 · **주간 한도 수치 미공개** | ⚠️ `-p` · `--output-format json` · `--json-schema`(1.1.8+) — **공식 문서 미대조(도메인 접근 불가) · 2차 자료** · non-TTY stdout 유실 버그는 1.1.1 에서 수정 처리(2026-07-12) | 미확인 | 2차 자료상 `structured_output` | **보류** — 비공개 소스 · 한도 미공개 · 기본값으로 상호작용 데이터 수집(opt-out) · 도구 봉인 방법 미확인 | [README](https://github.com/google-antigravity/antigravity-cli) · [issue #76](https://github.com/google-antigravity/antigravity-cli/issues/76) · [1.1.8 릴리스](https://newreleases.io/project/github/google-antigravity/antigravity-cli/release/1.1.8) |
| **ChatGPT 무료 — 공식 API** | ❌ OpenAI API 는 ChatGPT 요금제와 별개 종량제 · 무료 등급 근거 미발견 | — | — | — | **❌ 제외** | [Business Terms](https://openai.com/policies/nov-2023-business-terms/) · [API 가격](https://developers.openai.com/api/docs/pricing) |
| **ChatGPT 무료 — Codex CLI 로그인** | ⚠️ 요금제 페이지는 Free 에 Codex "Limited" · 도움말 문서끼리 서술이 어긋남 · **Free 한도 수치 미공개** → **확인 필요** | ✅ `codex exec` · `--json`(JSONL) · `--output-schema`(문서) | ⚠️ 기본 **`cached`**(사전 색인 — 오늘 아침 뉴스에 부적합) · `--search` 로 live | ✅ `--output-schema` | **보류(Q9 (B) 시 2차)** — Free 포함 여부 미확정 · 셸 도구가 있는 에이전트라 `--tools WebSearch` 급 봉인이 없음(§4.4) | [Codex 요금](https://developers.openai.com/codex/pricing) · [ChatGPT 요금제](https://openai.com/chatgpt/pricing/) · [도움말](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan) · [non-interactive](https://developers.openai.com/codex/noninteractive) · [CLI reference](https://developers.openai.com/codex/cli/reference) |
| **ChatGPT·Gemini 웹 UI 자동화** | — | — | — | — | **⛔ 제외** — OpenAI 이용약관이 *"Automatically or programmatically extract data or Output"* 를 금지(2026-01-01 시행본). 웹 UI 는 사람의 수동 사용만 허용 범위 — M0-b(사람이 붙여넣기)는 이 범위다 | [Terms of Use](https://openai.com/policies/row-terms-of-use/) |
| **Claude CLI**(1회차 설계) | ❌ Claude 무료 플랜에 Claude Code 미포함(Pro 이상 또는 API) — **무료 아님** · 단 Pro/Max 보유자에게 추가 과금 0 | ✅ | ✅ `--tools WebSearch` 로 봉인 가능(가장 강함) | ✅ `--json-schema` | **보류(Q9 (C) 시 2차)** — Q2 판정("무료") 밖 · 설계는 부록 A 에 보존 | [CLI reference](https://code.claude.com/docs/en/cli-reference) · 무료 플랜 미포함은 2차 자료([예](https://claudelog.com/claude-code-pricing)) — **확인 필요** |

**그 밖 무료 대안(짧게):** 확인 범위에서 *무료 + 웹 검색 + 비대화 호출* 을 공식 문서로 함께 보장하는 다른 제공자는 찾지 못했다. 검색 없는 무료 LLM(로컬 모델 등)은 뉴스 원천이 없어 목적을 못 채운다 — 원천을 따로 모으려면 1회차 §4.3 의 뉴스 API 약관 문제(네이버 · 확인 필요)로 돌아간다.

### 4.2 Gemini API 무료 등급 — 확인된 것 / 확인 필요

| 항목 | 내용 | 상태 |
|------|------|------|
| 등급 결정 | 한도는 **키가 아니라 프로젝트 단위** · 결제 계정 연결 시 Tier 1(즉시 전환) · 등급은 결제 계정 단위로 상속 | 공식([rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)) |
| 무료 모델 | 2026-04-01 Pro 계열 무료 제외 · Flash 계열만 | 2차 자료 복수 일치 — **확인 필요** |
| 무료 RPD | Flash 무료 RPD 축소 보고(250 → 20 등) · 우리는 **1회/일**이라 어느 값이어도 충분 | 포럼 보고 |
| 무료 검색 grounding | 위 4.1 표 — 모델 세대별 상이 | **확인 필요(M0-c-1)** — **M 의 성립 조건이다**: 고른 무료 모델에서 검색이 안 되면 `gemini-api` 는 목적을 못 채운다 |
| 데이터 이용 | 무료(Unpaid Services) = 입력·출력이 제품 개선에 쓰이고 사람이 검토할 수 있음(계정·키·프로젝트에서 분리 후) · 결제 연결 = Paid Services(개선 미사용) | 공식([약관](https://ai.google.dev/gemini-api/terms) · [로그 정책](https://ai.google.dev/gemini-api/docs/logs-policy)) → Q11 |
| API 수명 | 문서에 `generateContent` 계열이 "Legacy" 로 표기되고 Interactions API 가 신설됨 | **확인 필요** — 퇴역 일정 미확인 · 어댑터 1개 교체로 흡수된다 |
| 한도 초과 응답 | 429 | 공식(rate limits) · 본문 형태는 M0-c 에서 관측 |

### 4.3 "무료" 의 보장 — 코드가 할 수 있는 것 / 없는 것 (정직하게)

| 축 | 코드가 강제 | 방식 |
|----|-------------|------|
| 호출 수 | **✅** | 1회/일(R1-5) · HTTP 재시도 0 · 자동 1단계에서만 · `maxOutputTokens: 4096` |
| 무료 한도 초과 시 거동 | **✅** | 429 → `RATE_LIMITED` → 그날 룰 그대로 · 알림 줄 *"무료 한도 초과"* |
| **유료 등급으로 과금되지 않음** | **❌ 불가** | 같은 키가 프로젝트의 결제 연결 여부에 따라 무료/유료가 된다. 응답에 등급 표시가 없고(M0-c-5 로 재확인), 판별에는 Cloud Billing API + OAuth 가 필요하다(범위 밖) |
| 검색 과금 노출 가시화 | **△** | `searchCount` 를 enrich 파일·알림에 남긴다 — 막지는 못하고 보이게만 한다 |

**결제 연결된 키일 때 최악 추정(Q10):** 하루 1호출 · 검색 과금이 *프롬프트당*($35/1,000 · 2.5 계열 표기)이면 약 $0.04/일, *검색 질의당*($14/1,000 · Gemini 3 표기)×~15건이면 약 $0.21/일 + Flash 토큰 소액 → **월(21거래일) 약 $1~$5**. ⚠️ 단가는 [가격 페이지](https://ai.google.dev/gemini-api/docs/pricing) 표기의 2차 요약이며 **확인 필요**.

**사용자 경고 문구(`.env.example` 주석 · 원문 그대로 넣는다):**
```
# 후보 M — 장전 뉴스 점검(빼기 전용). 비우거나 off 면 꺼짐(기본).
# ⚠️ GEMINI_API_KEY 는 반드시 "결제 계정이 연결되지 않은" Google Cloud 프로젝트에서 발급한 키를 쓴다.
#    같은 키라도 그 프로젝트에 결제가 연결되면 무료가 아니라 유료로 과금된다. 이 프로그램은 그것을 판별하지 못한다.
# ⚠️ 무료 등급에서는 보낸 내용(종목코드·종목명·시장)과 응답이 Google 제품 개선에 쓰이고 사람이 검토할 수 있다.
# PREMARKET_LLM_MODEL 은 AI Studio 에서 "무료 등급 + Google 검색 가능" 을 확인한 모델명을 적는다(기본값 없음).
PREMARKET_LLM_PROVIDER=
PREMARKET_LLM_MODEL=
GEMINI_API_KEY=
```

### 4.4 에이전트 CLI 제공자를 M1 에서 빼는 이유 (Q9 근거)

- `claude -p --tools WebSearch` 는 내장 도구를 **검색 하나로** 잘라 프롬프트 주입이 와도 파일·셸 접근이 0 이었다(1회차 근거). Codex·Antigravity 는 셸 실행 도구를 가진 에이전트이고, 같은 수준의 "검색 외 도구 0" 봉인 수단을 공식 문서로 확인하지 못했다 — 읽기 전용 샌드박스도 **읽기**는 허용할 수 있어, 뉴스 속 지시문이 `.env`(KIS 앱키) 판독을 유도하는 경로가 남는다(**확인 필요** · `secret:` 축).
- `gemini-api` 는 **로컬 도구가 0** 이다 — 검색은 서버 측에서 돌고 프로세스가 하는 일은 HTTP 1건이다. 봉인 축에서 가장 강하다.
- CLI 어댑터를 Q9 로 추가할 때의 공통 조건(부록 A): 임시 `cwd` · R1-6 정제 env **+ 그 CLI 가 종량제 키로 전환되는 변수 제거**(`codex-cli` → `OPENAI_API_KEY`·`CODEX_API_KEY` · `claude-cli` → `ANTHROPIC_API_KEY` — 남아 있으면 CLI 가 무료 로그인 대신 종량제로 돈다. **이 축은 코드가 강제할 수 있다**) · `ENRICH_TIMEOUT_MS` · 그 제공자의 M0-c.

---

## 5. 토큰·비용 영향

**LLM 호출 증감: +0~1회/일** (옵트인 · 자동 1단계 · 후보 ≥1 인 날만 · DOWNTREND 0) · **KIS +0** · Supabase +0 · HTTP +0~1건/일(`gemini-api`).
비용: 무료 등급 키면 **0** · 결제 연결 키면 §4.3 최악 추정(월 약 $1~$5 · 확인 필요). Claude 토큰 0(Q9 (A)).

---

## 6. 경계 사례

| 사례 | 처리 |
|------|------|
| 제공자 미설정·`off` | 아무것도 안 함 · 알림 줄 0 |
| 미구현 제공자 값·오타·모델 비움·키 비움·모델명 형식 위반 | `CONFIG_INVALID` · 네트워크 0 · 알림 줄 "설정 오류" |
| 무료 한도 초과 | `RATE_LIMITED` · 재시도 0 · 룰 그대로 |
| 키 무효·권한 없음 | `AUTH_FAILED` |
| 60초 초과 | `TIMEOUT`(HTTP) — 꼬리 180초 안에서 끝난다 |
| 고른 무료 모델에 검색 도구가 없음 | 400 → `AUTH_FAILED`(구분 안 함) 또는 검색 없이 답함 → `searchCount: 0`·`null` 로 보인다 · **M0-c-1 이 사전에 거른다** |
| 펜스·설명문이 섞인 응답 | R3-1 추출 한 벌 · 객체가 둘 이상이면 첫 `{`~마지막 `}` 가 파싱 실패 → `INVALID_RESPONSE` |
| 1단계 밖 티커 | `OUT_OF_SET` · 통째 폐기 |
| 전부 제외 | `OK` · 그날 단기 신규 0 · 알림 명시 |
| 뉴스 속 지시문 | 로컬 도구 0(`gemini-api`) · 출력은 R3 로 1단계 부분집합에 갇힌다 · 최악 = 과다 제외(알림에 보인다) |
| BH 재시도로 1단계 08:51 성공 | `SKIPPED_NO_TIME` |
| 수동·장중 브리핑 | 꼬리 미실행 · 유효 파일이면 적용 |
| 드라이런 | 축 없음(뉴스는 시장 사실) |
| 미러·웹 | 제외 종목은 `watchlist` 에 없음 · 새 컬럼 0 |

---

## 7. M0 — 재개 조건 실측 (코드 0줄 · 사용자 PC · Q3 (A))

### 7.1 M0-a 회고 (LLM 0 · 30분 · 1회차와 같다)

`state/trades.jsonl` 에서 신규 매수 후 3거래일 안 `STOP_LOSS` 청산된 단기 매매를 골라 진입 전날 15:30~진입일 09:00 뉴스·공시를 사람이 확인 → §7.2 표(상한 추정).

### 7.2 M0-b 전향 관측 (10거래일 · 하루 1회 수동)

1. 08:06 경 `state/premarket-stage1-<오늘>.json` 의 `ticker`·`name` 을 복사한다.
2. **Gemini 웹 앱(무료 · 사람이 직접)** 에 §3 R2-3 요지 그대로 붙여 JSON 을 받는다(M1 1순위 제공자와 같은 모델 계열 · ChatGPT 무료 웹도 가능 — 사람의 수동 사용은 §4.1 약관 범위 안).
3. 기록표:

| 날짜 | 후보 수 | LLM 제외(티커·사유) | 사용자 동의 | 유형(공시형/뉴스형) | 그날 계획 편입 | 결과(진입·손익) | 소요 | JSON 형식 준수 |
|------|---------|---------------------|-------------|--------------------|----------------|-----------------|------|----------------|

### 7.3 M0-c 제공자 실측 (M1 착수 직전 · **`gemini-api` 1순위** · 15분)

1. **AI Studio 에서 결제 미연결 프로젝트로 키 발급** → 프로젝트 등급이 *Free* 인지 확인. 그 프로젝트의 rate limit 화면에서 **후보 모델의 무료 RPD 와 "Google 검색 grounding" 무료 허용량**을 적는다. → **허용량 0 이면 `gemini-api` 는 M 에 쓸 수 없다**(M 보류 유지 또는 Q9 재판정).
2. 1회 실호출(키는 셸 기록에 남지 않게 환경변수로 · Windows 는 `curl.exe`):
   `POST .../v1beta/models/<모델>:generateContent` · 헤더 `x-goog-api-key` · R2-2 본문(`google_search` · 스키마 없음) · 15종목 실 프롬프트 → **소요(60초 안인가)** · `finishReason` · `groundingMetadata.webSearchQueries` 개수 · 텍스트가 JSON 객체 하나인지(펜스 유무).
3. 같은 호출을 키 없이/틀린 키로 1회 → 상태 코드(400/401/403 중 무엇) 기록(R2-2 매핑 확정).
4. 429 본문 형태 — 유발하지 않는다(문서로 갈음 · 실물에서 처음 나면 enrich 파일 `httpStatus` 로 확인).
5. 응답 헤더·본문에 등급(무료/유료) 표시가 있는지 — 있으면 §4.3 "❌ 불가" 를 재판정한다(예상: 없음).
6. 60초를 넘기면 → 구현 전 재판정(⛔ `httpTimeout.mjs` 상한 상향 금지 · 후보 수를 줄이는 쪽이 먼저다).

(Q9 (B)~(D) 승인 시 해당 CLI 의 M0-c 는 부록 A 체크리스트로 따로 한다.)

### 7.4 판정 기준 (1회차와 같다 + 1줄)

- 10거래일 중 **사용자가 동의한 뉴스형 제외 ≥ 1건** → M1 착수.
- 동의 건이 **공시형뿐** → `K` 먼저(M 보류 유지).
- **0건** → M 보류 유지.
- JSON 형식 위반 ≥ 3/10 → 프롬프트 수정 후 M1(그래도 잦으면 스키마 전송 재판정).
- **M0-c-1 에서 무료 검색 허용량 0** → M 보류 유지(Q9 재판정).

---

## 8. 변경 대상

- `scripts/enrich-candidates.mjs` — **신규**. R0-1·R0-3·R2-1·R2-3·R3·R4. 공통 계층의 유일한 소유자.
- `scripts/llm-providers.mjs` — **신규**. `PROVIDERS = { 'gemini-api': … }` · R2-2. 응답 의미 해석 0.
- `scripts/prompts/premarket-exclusion.md` — **신규** 시스템 프롬프트 1벌(제공자 공통 · 면책 포함).
- `scripts/premarket.mjs` — R1(꼬리 · 정제 env spawn) · R5 · R7.
- `scripts/build-plan.mjs` — R6(한 줄).
- `state/premarket-enrich-<날짜>.json` — 신규(부재 = 미실행).
- `state/plan-<날짜>.json` — 선택 필드 `enrichment`(마이그레이션 불필요).
- `.env.example` — §4.3 경고 블록 그대로.
- `docs/ARCHITECTURE.md` — §2.2 08:00 행 `0` → `0~1`(옵트인 · M · 제공자 `.env`) · 🔒 인용의 *"`claude`·`anthropic`·`agent` 참조 0건"* 문장 개정(정례 5스크립트는 여전히 0 · 꼬리가 별도 스크립트를 옵트인으로 부른다) · §4.2 `enrichment` 절 · §8 환경변수 4키(`PREMARKET_LLM_PROVIDER`·`PREMARKET_LLM_MODEL`·`GEMINI_API_KEY`·`PREMARKET_LLM_HTTP_TIMEOUT_MS`).
- `CLAUDE.md` — 제1원칙 *"장전 0회"* 문구 · 재발 방지 조항 1줄(아래).
- `scripts/test-gate.mjs` — `G-LX1~15`.

CLAUDE.md 헤더 제안 1줄: *"⛔ 장전 LLM 뉴스 점검(`M`)은 **빼기만** 한다 · 실패는 룰 그대로 · 1단계 꼬리(`retryStage1` 밖 · `retryUntilMs` 안쪽)에서만 호출한다 — ⛔ `runStage`/`fail` 로 부르지 마라 · ⛔ 응답 검증(`parseExclusion`)을 제공자별로 복사하지 마라 · ⛔ API 키를 URL 에 싣지 마라(`x-goog-api-key` 헤더만) · ⛔ 응답을 계획에 spread 하지 마라(`Y-6` 격리) · ⛔ 웹 UI 자동화 제공자 금지(약관)."*

---

## 9. 게이트 초안 (`G-LX*` · 역주입은 **exit code** 로 판정)

| ID | 성질 | 방식 |
|----|------|------|
| `G-LX1` | 적용 함수 출력 ⊆ 입력 · 순서 보존 · 원소 무변형(deep-equal) · 새 원소 0 | 값 |
| `G-LX2` | R3 표: 추가 키·밖 티커·중복·`reason` 키 불일치·비문자열·200자 초과 → 폐기 · `[]` → OK · 전부 제외 → OK · **R3-1 추출**: 펜스 감싼 JSON → OK · 앞뒤 설명문 + 객체 1개 → OK · 객체 2개 → `INVALID_RESPONSE` · `{` 없음 → `INVALID_RESPONSE` | 값 |
| `G-LX3` | 가짜 어댑터(`fetchImpl` 주입): 200 정상 · 200 텍스트 없음 · 429 · 400 · 403 · 500 · 타임아웃 · 네트워크 예외 → R2-2 매핑표 그대로 · `enrich-candidates` exit 0 · 1단계 꼬리가 `runStage`/`fail` 을 거치지 않음 | 값 + 소스(진짜 줄바꿈 경계) |
| `G-LX4` | 꼬리 위치: `retryStage1(` 호출 **뒤** · 시도 본문 안 0건 · `retryUntilMs` 비교식 존재 · 새 코드에 `\d{1,2}:\d{2}` 리터럴 0 | 소스 |
| `G-LX5` | (Q9 (C) 승인 시에만) `claude-cli` 인자 — 부록 A | 소스 |
| `G-LX6` | 제공자 미설정·`off` → 어댑터·spawn 호출 기록 0 · enrich 파일 0 · 알림 줄 0 | 값 |
| `G-LX7` | `Y-6` 격리 — 신규 2파일·꼬리·R5 에 `capitalPlan`·`forcedRebalance`·`coreScoring`·`core-monthly` 참조 0 · `build-plan` 은 `enrichment` 키 하나만 복사 · 응답 spread 0 | 소스 |
| `G-LX8` | R5-1: `asOfDate` 다름 · `stage1Tickers` 순서·집합 다름 · 파일 손상 → `STALE`, 후보 원본 그대로, 2단계 exit 0 | 값 |
| `G-LX9` | 발송 +0 — 꼬리·신규 2파일에 `sendText`/`notify` 0 · `stage2DoneLines` 가 R7 표 4상태 + 상태 한국어 표를 그대로 낸다 | 소스 + 값 |
| `G-LX10` | 정제 env — `enrich-candidates` 자식이 받은 env 에 `KIS_`·`SUPABASE_`·`TELEGRAM_`·`WATCHDOG_`·`WEB_APP_URL` 0 | 값 |
| **`G-LX11`** | **공통 검증 단일성** — `function parseExclusion` 정의가 리포 전역 **정확히 1곳**(`enrich-candidates.mjs`) · `llm-providers.mjs` 에 `exclude`·`reason`·`stage1` 문자열 0 · `enrich-candidates.mjs` 에 `provider ===` 분기 0(R0-1 설정 표 제외) · 값: 같은 원시 텍스트를 서로 다른 가짜 어댑터 2개로 넣으면 enrich 결과의 `status`·`exclude`·`reason` 이 동일 | 소스 + 값 |
| **`G-LX12`** | **키 URL 미탑재** — `llm-providers.mjs` 에 `key=` 0 · `x-goog-api-key` ≥ 1 · 값: 키 `LXSECRET_<난수>` 로 G-LX3 의 8결말을 돌려 ① 가짜 `fetchImpl` 이 받은 URL 에 키 0 · 헤더에 키 존재 ② stdout·stderr·enrich 파일 바이트에 키 0 ③ 어댑터 실패 결과 객체의 키가 `{ok,status,httpStatus}` 뿐 | 소스 + 값 |
| **`G-LX13`** | **타임아웃·재시도** — `gemini-api` fetch 에 `AbortSignal.timeout(httpTimeoutMs(` 존재 · 429·500 각 1회 → 가짜 `fetchImpl` 호출 횟수 === 1 | 소스 + 값 |
| **`G-LX14`** | **설정 판정** — 미구현 제공자(`gemini-cli`·`codex-cli`)·`'Gemini-API'`·모델 비움·모델 `a/b`·키 비움 → `CONFIG_INVALID` · `fetchImpl` 호출 0 · spawn 0 | 값 |
| **`G-LX15`** | **프롬프트 입력 3필드** — 후보 객체에 `price`·`budgetKRW`·지표 필드를 심어도 `fetchImpl` 이 받은 본문에 그 값 0 · `ticker`·`name`·`market` 만 존재 | 값 |

역주입 확인(리뷰 전 · 전부 exit code): ① `kept` 가 `exclude` 무시 → `G-LX1` ② 밖 티커 허용 → `G-LX2` ③ 꼬리를 시도 본문 안으로 → `G-LX4` ④ 어댑터가 `?key=` 로 전송 → `G-LX12` ⑤ `parseExclusion` 사본을 `llm-providers.mjs` 에 추가 → `G-LX11` ⑥ 429 에 재시도 1회 추가 → `G-LX13`.

---

## 10. 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| M0-a·b·c 실측·기록표 | **사용자**(코드 0) |
| `enrich-candidates.mjs`·`llm-providers.mjs`·프롬프트·`premarket.mjs`·`build-plan.mjs` 한 줄·`.env.example`·`G-LX1~15`·ARCHITECTURE §2.2·§4.2·§8 | trading-engineer |
| 화면 | 없음(웹·GUI 무변경) |
| 구현 리뷰(`secret:`·`guess:`·`bug:` 축 · 키 URL 미탑재 · 검증 단일성 · `Y-6` 격리) | code-reviewer |
| 커밋·배포(CLAUDE.md 제1원칙 문구 포함) | git-release-manager(사용자 요청 시) |

## 11. 검증 방법

1. `node scripts/test-gate.mjs` 전부 ✅ + §9 역주입 6건이 각각 exit ≠ 0.
2. `STOCK_ROOT=<임시>` 에 1단계 픽스처를 두고 `node scripts/enrich-candidates.mjs --stage1 <픽스처>` — 제공자 미설정·`CONFIG_INVALID` 경로 확인(실 네트워크 0 · 나머지 상태는 G-LX3 의 주입 테스트가 맡는다).
3. `npm --prefix gui run build:renderer` · `build:main` 통과(세션 규약).
4. 실물(제공자 켠 첫 거래일): 08:0x enrich 파일 `status`·`durationMs`·`searchCount` · 08:55 자동 START 지연 없음 · 09:03 알림 `🔎` 줄 · `plan-<오늘>.json` `enrichment` · 제외 종목이 웹 `watchlist` 에 없음 · **AI Studio 사용량 화면에서 그날 요청 1건·과금 0 확인**.
5. 실물(제공자 끈 날 · 또는 키를 틀리게 둔 날): 계획 후보 = 1단계 후보 · 알림 줄 규칙대로.

---

## 부록 A — 2차 제공자 설계 메모 (Q9 (B)·(C) 승인 시에만 · M1 범위 아님)

**공통:** `spawnSync(<cli>, args, { cwd: mkdtemp, timeout: ENRICH_TIMEOUT_MS, env: <R1-6 정제 env − 종량제 키 변수>, encoding: 'utf8', stdin: 'ignore' })` · 어댑터는 봉투에서 **최종 텍스트만** 꺼내 `{ ok, text }` 로 넘긴다(검증은 R3 공통) · `ENOENT` → `CLI_NOT_FOUND` · 종료 코드 ≠ 0 → `FAILED` · Windows `.cmd` 셸 우회 금지.

**`claude-cli`(1회차 R2-2 보존):** `-p` · `--system-prompt-file` · `--tools WebSearch` · `--output-format json` · `--max-turns 20` · `--no-session-persistence` · `--permission-prompts none` · `--strict-mcp-config` · `--model` · env 에서 `ANTHROPIC_API_KEY` 제거(구독 인증 강제) · ⛔ `Bash`·`Read`·`Edit`·`Write`·`WebFetch`·MCP · ⛔ `--dangerously-skip-permissions`. 근거: [CLI reference](https://code.claude.com/docs/en/cli-reference) · 검색 단가(종량제일 때) [가격](https://docs.anthropic.com/en/docs/about-claude/pricing). M0-c: `claude auth status`(구독인가) · 봉투의 결과 위치 · `where claude`.

**`codex-cli`:** `codex exec` · `--search`(live · 기본 `cached` 는 사전 색인이라 부적합) · `--json` 또는 `--output-schema <임시 파일>` · 읽기 전용 샌드박스 · env 에서 `OPENAI_API_KEY`·`CODEX_API_KEY` 제거(ChatGPT 로그인 강제) · `--skip-git-repo-check`(임시 cwd). **선결 확인 필요:** ① Free 플랜에 Codex CLI 가 실제로 포함되는가(문서 상충) ② 셸 도구를 끄거나 파일 읽기를 cwd 밖에서 막는 공식 수단 ③ Free 한도. 근거: [non-interactive](https://developers.openai.com/codex/noninteractive) · [CLI reference](https://developers.openai.com/codex/cli/reference) · [요금](https://developers.openai.com/codex/pricing).

**`agy-cli`:** 공식 headless 문서([링크](https://antigravity.google/docs/cli/headless/))를 이번에 대조하지 못했다 — 착수 시 1순위 확인 · 상호작용 데이터 수집 opt-out 설정 필수 · 무료 주간 한도 수치 확인.
