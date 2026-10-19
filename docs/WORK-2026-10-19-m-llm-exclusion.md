# 스펙: 후보 M — 장전 후보 LLM 뉴스 점검(**빼기 전용** 선택적 증강)

> 상태: 📝 **스펙 1회차 작성 2026-10-19 · 사용자 판정 대기(Q1~Q8)** · ⛔ 판정 전 구현 착수 금지 · ⛔ **M0(재개 조건 실측) 결과 전 M1 착수 금지**(Q3)
> 근거: 백로그 "후보 M"(2026-08-06 사용자 요청 · 2026-10-14 사용자 판정으로 LLM 트랙 보류에서 분리 · 2026-10-19 스펙 작성 지시)
> 크기: S(M1) · 리스크 축: **신규 진입 후보를 줄이기만 한다** — 손절·익절·보유·주문 코드 무접촉
> ⚠️ **제0원칙(비용)·제1원칙(장전 LLM 0회) 변경 대상** — Q1·Q2 가 승인되지 않으면 이 스펙은 구현하지 않는다.
> 면책: 이 스펙이 만드는 제외 판정은 LLM 의 뉴스 판독이며 사실 확인을 보장하지 않는다. 모의투자 성과는 실거래를 보장하지 않으며 투자 자문이 아니다.

## 목적

룰(`screen-candidates`)이 뽑은 장전 후보 중 **지정·공시 플래그보다 먼저 나온 악재 뉴스**(사고·리콜·소송·수사 등)가 있는 종목을 LLM 이 **빼기만** 하게 하고, LLM 이 없거나 실패하면 룰 결과를 그대로 쓴다.

---

## 사용자 판정 질문 (권고안 포함)

| # | 질문 | 선택지 | 권고 | 이유 |
|---|------|--------|------|------|
| **Q1** | **제1원칙 변경** — 장전 LLM 호출 0회 → **0~1회/일**을 승인하는가 | (A) 승인 · (B) 거부(M 보류 유지) | **(A) 단, Q3 의 M0 결과가 기준을 넘을 때만** | 맥락 해석(뉴스) · 틀리면 손실이 크다(손절폭만큼 확정 손실) · 하루 1회 이하 — 기획자 규약의 LLM 허용 3조건을 모두 충족한다. 단 *"걸렀을 종목이 실제로 나오는가"* 를 보기 전에는 근거가 없다 |
| **Q2** | **제0원칙 — 과금 경로** | (a) **Claude 구독**(Pro/Max · `claude auth login`) 한도 안에서 · (b) **Console API 키 종량제** · (c) 둘 다 허용(설치자 인증 방식을 따른다) | **(a) 기본 · (b)면 `--max-budget-usd` 상한 필수** | (a)는 추가 과금 0(구독 사용량만 소모). (b)는 §4 추정 **월 약 $2~$20**(모델·검색 수에 따라) · 무료 대안은 §4.3 에서 기각됨 |
| **Q3** | **재개 조건 실측(M0)을 먼저 하는가** | (A) M0 → 판정 → M1 · (B) 바로 M1 | **(A)** | 백로그 재개 조건 그 자체다. `state/` 는 이 리포에 없어(2026-10-19 확인 · Glob 0건) 기획자가 대신 볼 수 없다. M0 는 **코드 0줄**이다(§7) |
| **Q4** | **삽입 위치** | (A) 1단계 꼬리에서 계산 → 2단계 `build-plan` 직전에 적용 · (B) 2단계 맨 앞에서 계산·적용 · (C) 1단계 산출물 자체를 거른다 | **(A)** | §2. 아침 시각 예산(08:55 자동 START·09:03 2단계·09:20 상한)에 **0초**를 더한다. (B)는 매일 계획을 최대 3분 늦춘다. (C)는 1단계 산출물 = `screen-candidates` stdout 그대로 계약을 깨고 원본 기록을 잃는다 |
| **Q5** | **켜는 방식** | (A) `.env` 옵트인(`PREMARKET_LLM_EXCLUDE=1`) · 기본 꺼짐 · (B) 항상 시도(CLI 없으면 실패 = 룰 그대로) | **(A)** | 이 도구는 여러 명이 복제해 쓴다 — 설치자 PC 에 API 키 인증 `claude` 가 있으면 **그 사람이 승인하지 않은 과금**이 자동으로 시작된다(제0원칙). 꺼져 있으면 spawn 0 · 알림 줄 0 |
| **Q6** | **전부 제외** 응답 | (A) 수용(그날 신규 0) + 2단계 알림에 명시 · (B) 폐기(룰 그대로) | **(A)** | 안전 방향(신규 진입 0)이고 손절·보유 무영향. 매일 알림 줄에 남아 사용자가 이상을 본다. (B)는 "전부 위험한 날" 을 놓친다 |
| **Q7** | **제외 문턱** | (A) **구체 사건 + 출처·날짜** 가 있을 때만 · (B) 의심이면 제외 | **(A)** | 재현성·감사 가능성. (B)는 LLM 이 매일 다수를 빼 룰 성과 측정이 무의미해진다. 사유 문자열에 출처를 강제한다(§3 R3-5) |
| **Q8** | **범위** — 월간 보유(`capitalBucket: core`) 후보도 거르는가 | (A) 단기 매매 후보(1단계 산출물)만 · (B) 월간 보유 포함 | **(A)** | 월간 보유 후보는 1단계 산출물이 아니라 팩터 스냅샷에서 오고(`build-plan.mjs:1376`), 빼면 `consumedOnDate`·`CA` 세대·재시도 창과 얽힌다. 월 1회 편성이라 이득도 작다 |

**K 와의 관계(판정 참고):** M0 에서 잡힌 사례가 **공시형**(유상증자·감사의견·횡령배임 공시)이면 결정론으로 잡을 수 있는 후보 `K`(DART · 제0원칙 대상 · 키 발급 필요)가 먼저다 — 기획자 규약 *"룰로 표현할 수 있으면 LLM 에 맡기지 않는다"*. **뉴스형**(공시 전 보도 · 사고·리콜·수사)이 나와야 M 의 몫이다. M0 기록표(§7.2)가 이 구분 칸을 갖는다.

---

## 0. 경계 (⛔ 이 스펙이 건드리지 않는 것)

- 데몬·`risk.mjs`·`executor.mjs`·주문·손절·익절·트레일링·EOD·`rollover-lines`·`settle-day`·`core-monthly` — **무접촉**. 보유 종목은 대상이 아니다(**팔지 않는다**).
- `screen-candidates.mjs` 무접촉 · `premarket-stage1-<날짜>.json` 은 **그대로 남는다**(룰 원본 기록).
- `apply-plan.mjs` 검증 무접촉 · `VALID_WARNING_CODES` 추가 0건(경고 코드가 아니라 진단 블록이다).
- `evaluatePremarketGate` 판정 순서 · `STAGE_TIMES` · `AUTO_START_TIMES` · `PREMARKET_TIMEOUT_MS` · `BH` 재시도(간격·마감·알림) — **무변경**. 시각 리터럴 신설 0건.
- KIS 호출 **+0**. Supabase 스키마·마이그레이션 **0건**. 웹·GUI 화면 변경 **0건**. 텔레그램 **발송 +0**(기존 2단계 완료 1건에 줄만 싣는다).
- LLM 에게 **추가·순서 변경·가격·비중·전략 배정 권한 0**. LLM 출력이 계획에 들어가는 길은 `enrichment` 진단 블록(티커·사유 문자열) 하나뿐이다.

---

## 1. 전제 실측 (2026-10-19 코드 판독)

| # | 사실 | 근거 |
|---|------|------|
| P1 | 1단계 = `sync-state` → 지표 → 국면 → 선발 · 산출물 `state/premarket-stage1-<날짜>.json` = `screen-candidates` stdout 그대로 · **성공한 시도에서만** 쓴다 · 완료 텔레그램은 시도 본문 안 | `scripts/premarket.mjs:406-492` |
| P2 | `retryStage1` 은 시도 본문을 감싼다 — 안쪽에 넣은 것은 **시도마다** 다시 돈다 | `premarket.mjs:292-306` |
| P3 | 재시도 마감 `ctx.retryUntilMs` 는 **자동 1단계에서만** 값이 있다(GUI 가 env 로 넘김 · 수동·전체 실행·2단계는 `null`). 값 = 오늘 `STAGE_TIMES[1]`(09:03) − 선택된 소요 상한(데몬 없음 10분 → **08:53** · 가동 중 30분 → 08:33) | `premarket.mjs:269-275` · `gui/main/premarket.ts:39·58·388` |
| P4 | 1단계 정상 종료 ~08:06 · 자동 START 08:55 는 브리핑이 돌고 있으면 **지연**(20초 · 상한 09:20) | CLAUDE.md 워크플로우 A · `gui/main/daemonControl.ts:178` |
| P5 | 2단계는 `build-plan --candidates <stage1 경로>` → `apply-plan`. `build-plan` 은 후보 파일의 `candidates` 순서를 우선순위로 쓴다 · 국면·전략·빈 슬롯 조기 반환은 후보 파일 판독(`:1409`) **앞** | `premarket.mjs:537-605` · `build-plan.mjs:1319-1419` |
| P6 | `apply-plan` 은 계획 객체를 **그대로** 저장한다 — 미검증 최상위 필드(`screening`)가 통과한 전례 | `apply-plan.mjs:851-852` · ARCHITECTURE §4.2 `screening` 절 |
| P7 | 미러는 계획에서 `candidates` 만 `watchlist` 행으로 올린다 — 최상위 새 필드·제외 종목은 **Supabase 에 닿지 않는다** | `engine/mirror/map.mjs:164` |
| P8 | `sync-state` 는 계획 파일을 동기화하지 않는다 | `scripts/sync-state.mjs` `plan-` 0건 |
| P9 | 후보는 최대 15종목(`LIMIT` 기본 15) · 각 후보에 `ticker`·`name`·`market` 이 있다 | `screen-candidates.mjs:74·165` |
| P10 | 리포 안 `state/` **0건** — 과거 1단계 산출물·체결 기록을 기획자가 볼 수 없다 | Glob `state/*` 0건 |
| P11 | `claude -p` 가 지원하는 플래그: `--tools`(내장 도구 제한) · `--json-schema`(검증된 JSON 출력) · `--max-turns` · `--max-budget-usd`(클라이언트 추정치 · 초과 가능) · `--no-session-persistence` · `--permission-prompts none`(v2.1.259+) · `--system-prompt-file` · `--model` · `--output-format json` · `--strict-mcp-config` | [CLI reference](https://code.claude.com/docs/en/cli-reference) |
| P12 | Anthropic API 웹 검색 = **1,000회당 $10** + 결과는 입력 토큰으로 과금 · 실패한 검색은 미과금 | [가격 문서](https://docs.anthropic.com/en/docs/about-claude/pricing) |
| P13 | `G-M1`~`G-M46` 이 이미 쓰인다 → 이 스펙의 게이트 접두사는 **`G-LX`**(LLM eXclusion · 리포 0건 확인) | `scripts/test-gate.mjs` |

---

## 2. 삽입 위치 판정 (Q4 권고 (A))

```
08:00 1단계 ─ sync → 지표 → 국면 → 선발 → stage1 파일 → 📊 1단계 텔레그램 ─┐ (retryStage1 안)
                                                                         │
      [M] 1단계 꼬리 ─ 조건 충족 시 LLM 1회(≤ ENRICH_TIMEOUT_MS) → premarket-enrich-<날짜>.json   (retryStage1 밖 · 1회)
          조건: 옵트인 ∧ 자동 1단계(retryUntilMs ≠ null) ∧ now + ENRICH_TIMEOUT_MS ≤ retryUntilMs ∧ 후보 ≥ 1
08:55 자동 START (브리핑은 늦어도 retryUntilMs(≤08:53) 전에 끝나 있다 → 지연 사유 0)
09:03 2단계 ─ [M] enrich 파일 판독·검증 → 제외 적용한 임시 후보 파일 → build-plan → apply-plan → 2단계 텔레그램(+1줄)
```

| 안 | 아침 시각 예산 영향 | 기각 사유 |
|----|---------------------|-----------|
| **(A) 1단계 꼬리 계산 · 2단계 적용** ✅ | 꼬리는 `retryUntilMs` 안쪽에서만 돈다 → 08:55 START 지연 0 · 2단계 kill(09:02:40) 무관 · 2단계 추가 시간 = 파일 1개 판독(밀리초) | — |
| (B) 2단계 맨 앞 계산 | 매일 계획 생성이 최대 `ENRICH_TIMEOUT_MS` 늦는다(개장 직후 진입 지연) | 매일 치르는 비용 |
| (C) 1단계 산출물 필터 | 동일(A) | stage1 파일 = 선발 stdout 계약 위반 · 룰 원본 소실 → "LLM 이 나았는가" 비교 불가(원칙 4 위반) |
| (D) 새 GUI 타이머(예: 08:15) | 새 시각 리터럴 · 새 슬롯 | ⛔ CLAUDE.md `AG` 조항(아침 시각 리터럴 신설 금지) |

**수동 실행·장중 브리핑(`AH`)·전체 실행에서는 꼬리가 돌지 않는다**(`retryUntilMs === null`) — 그날은 룰 그대로다. 소요 상한이 10분인 전체 실행에 3분을 얹으면 kill 위험이 생기기 때문이다(1단계 최악 ~9분 = sync 90초 + 7분 25초). 단, 그날 자동 꼬리가 이미 만든 enrich 파일이 있고 §3 R4 검증을 통과하면 수동 2단계도 그것을 적용한다(파일 판독일 뿐이다).

---

## 3. 규칙 (결정론)

### R1. 실행 조건 — 1단계 꼬리 (`premarket.mjs::runStage1` 이 `retryStage1(...)` 반환 **뒤**)

1. `process.env.PREMARKET_LLM_EXCLUDE !== '1'` → **아무것도 하지 않는다**(spawn 0 · 파일 0 · 로그 0).
2. `ctx.retryUntilMs === null`(자동 1단계가 아님) → 하지 않는다(파일 0).
3. `screen.candidates.length === 0`(DOWNTREND 등) → 하지 않는다(파일 0).
4. `Date.now() + ENRICH_TIMEOUT_MS > ctx.retryUntilMs` → 호출하지 않고 enrich 파일에 `status: 'SKIPPED_NO_TIME'` 기록.
5. 오늘 enrich 파일이 이미 있고 `status === 'OK'` 이며 `stage1Tickers` 가 현재 1단계 후보와 같다 → 다시 부르지 않는다(1일 1회 · 카운터 파일 불필요).
6. 그 밖 → `scripts/enrich-candidates.mjs --stage1 <stage1 경로>` 를 `spawnSync(timeout: ENRICH_TIMEOUT_MS + 15_000)` 로 1회 실행. **결과·종료 코드와 무관하게 1단계는 성공으로 끝난다** — ⛔ `runStage`·`fail()` 로 부르지 마라(실패가 1단계 실패가 된다 = 원칙 2 위반). ⛔ `retryStage1` 의 시도 본문 안에 넣지 마라(시도마다 LLM 호출).
7. `ENRICH_TIMEOUT_MS = 180_000`(지속시간 상수 · 시각 아님). `emitResult` 를 다시 부르지 않는다(GUI 는 마지막 결과 줄을 읽는다 — 이미 1단계 성공 줄이 나갔다).

### R2. LLM 호출 — `scripts/enrich-candidates.mjs`(신규 · KIS import 0 · 텔레그램 0)

1. 입력: stage1 파일의 `candidates[]` 에서 **`ticker`·`name`·`market` 만** 뽑아 프롬프트에 싣는다(가격·지표·계좌 정보 0).
2. 실행: `spawnSync('claude', args, { cwd: <mkdtemp 임시 디렉터리>, timeout: ENRICH_TIMEOUT_MS, env: <정제 env>, encoding: 'utf8' })`
   - `args` = `-p <사용자 프롬프트>` · `--system-prompt-file <리포 내 프롬프트 파일>` · `--tools WebSearch` · `--json-schema <R3 스키마>` · `--output-format json` · `--max-turns 20` · `--no-session-persistence` · `--permission-prompts none` · `--strict-mcp-config` · `--model <Q2 판정값>` · (API 키 인증일 때) `--max-budget-usd 0.50`
   - ⛔ `Bash`·`Read`·`Edit`·`Write`·`WebFetch`·MCP 금지 · ⛔ `--dangerously-skip-permissions` 금지 · ⛔ `cwd` 를 `REPO_ROOT`·`DATA_ROOT` 로 두지 마라(CLAUDE.md 가 로드되어 호출마다 수만 토큰 · 상태 파일 접근면).
   - **정제 env** — 부모 env 에서 `KIS_`·`SUPABASE_`·`TELEGRAM_`·`WATCHDOG_` 접두사 키와 `WEB_APP_URL` 을 **지운** 사본(`secret:`). 인증에 필요한 OS 변수(`PATH`·`HOME`·`USERPROFILE`·`APPDATA` 등)·`ANTHROPIC_*`·`CLAUDE_*` 는 남긴다.
3. 프롬프트 요지(프롬프트 파일 1벌이 소유):
   - 각 종목에 대해 **직전 거래일 장 마감 이후** 보도·공시 중 아래에 해당하는 **구체 사건**이 있으면 제외: 횡령·배임·압수수색·기소 · 대규모 리콜·생산 중단·대형 사고 · 감사의견 비적정·상장폐지 사유 · 거래정지·관리종목·투자경고 지정 예고 · 대규모 유상증자·전환사채 발행 · 최대주주 대량 매도 · 중대 소송 패소.
   - **제외하지 않는다**: 주가 등락 자체 · 증권사 의견 · 업종 일반 뉴스 · 출처 없는 루머 · 판단 불가(Q7 (A)).
   - 검색은 종목당 최대 1회. 출력은 스키마 JSON 만.
4. `ENRICH_TIMEOUT_MS` 초과 → `TIMEOUT` · spawn 오류(`ENOENT` 등) → `CLI_NOT_FOUND` · 종료 코드 ≠ 0 → `FAILED`.

### R3. 응답 검증 (하나라도 어기면 **응답 통째 폐기** → `status` 기록 · 제외 0)

1. stdout 을 JSON 파싱 → 실패 `INVALID_RESPONSE`. 봉투의 오류 표시(`is_error === true` 등) → `FAILED`. 구조화 출력 위치는 M0-c 실측으로 확정한다(**확인 필요** — `structured_output` 필드로 문서화되어 있으나 CLI 버전별 차이 미측정).
2. 페이로드 키 집합이 **정확히** `{ exclude, reason }` → 아니면 `INVALID_RESPONSE`(추가 키 금지).
3. `exclude` 는 문자열 배열 · 중복 0 · 형식 정규식은 두지 않는다(영문 포함 신형 종목코드가 있을 수 있다 — 형식 검사는 다음 4번의 **정확 일치 집합 소속**이 겸한다 · ⛔ 대소문자·공백 정규화 금지).
4. **`exclude` 의 모든 원소 ∈ 1단계 후보 티커 집합** — 하나라도 밖이면 `OUT_OF_SET`(원칙 3).
5. `reason` 은 객체 · 키 집합 === `exclude` 집합(누락·여분 0) · 값은 공백 아닌 문자열 · 길이 ≤ 200자. 사유에 출처·날짜가 없는지는 **검사하지 않는다**(문자열 의미 검사 = 비결정적 · 프롬프트 몫).
6. `exclude: []` → `OK` · 제외 0(정상). `exclude` = 전 후보 → `OK`(Q6 (A)).

### R4. 기록 — `state/premarket-enrich-<날짜>.json`(신규 · `writeJSON` 원자 쓰기 · R1-4·R2·R3 의 모든 결말에서 쓴다)

```json
{
  "asOfDate": "2026-10-20",
  "generatedAt": "2026-10-20T08:07:41+09:00",
  "stage1Tickers": ["005930", "000660"],
  "enrichedBy": "llm",
  "status": "OK",
  "exclude": ["000660"],
  "reason": { "000660": "공장 화재로 일부 라인 가동 중단 (연합뉴스 10/19)" },
  "model": "sonnet",
  "durationMs": 74210,
  "costUsd": null
}
```

- `enrichedBy`: `status === 'OK'` 일 때만 `"llm"`, 그 밖은 `null`. `exclude`·`reason` 은 `OK` 가 아니면 `[]`·`{}`.
- `status` 열거: `OK` · `TIMEOUT` · `CLI_NOT_FOUND` · `FAILED` · `INVALID_RESPONSE` · `OUT_OF_SET` · `SKIPPED_NO_TIME`.
- `costUsd`: 봉투가 비용 추정치를 주면 그 값, 아니면 `null`(구독 인증이면 의미 없음 · 추측 금지).
- `stage1Tickers` 는 1단계 후보 순서 그대로.
- 마이그레이션 불필요 — 새 파일이고 **부재 = 미실행**이다.

### R5. 적용 — 2단계 (`premarket.mjs::runStage2`, `checkStage2Preconditions` 뒤 · `build-plan` 앞)

1. enrich 파일을 읽는다. 아래가 **모두** 참일 때만 적용: 판독 성공 · `asOfDate === today` · `status === 'OK'` · `enrichedBy === 'llm'` · `stage1Tickers` 가 현재 stage1 후보 티커 배열과 **순서까지 동일** · `exclude ⊆ stage1Tickers`(**파일을 믿지 않고 다시 잰다**).
2. 적용 시 `kept = screen.candidates.filter(c => !excludeSet.has(c.ticker))` — **순서 보존 · 원소 객체 무변형 · 새 원소 0**(원칙 1을 구조로 강제).
3. 임시 디렉터리에 `{ ...screen, candidates: kept, enrichment }` 를 쓰고 그 경로를 `build-plan --candidates` 로 넘긴다. **적용하지 않는 날도 같은 경로**로 넘긴다(`candidates` = 원본 · 분기 한 벌).
4. `enrichment` 블록(검증된 필드로 **새로 조립** · ⛔ LLM 페이로드 spread 금지):
   `{ enrichedBy: 'llm'|null, status: <파일 status | 'NOT_RUN'(파일 없음) | 'STALE'(1번 조건 불충족)>, inputCount, excluded: [{ ticker, name, reason }] }`
   옵트인이 꺼져 있으면 블록을 싣지 않는다.
5. 판독 예외는 삼키고 `STALE` 로 접는다 — ⛔ 2단계를 실패시키지 마라(원칙 2).

### R6. 계획 기록 — `build-plan.mjs`

1. 후보 파일에 `enrichment` 객체가 있으면 초안 최상위에 `enrichment` 로 **그 키 하나만** 복사한다(정상 편성·후보 0건 채택 경로). 국면·전략·빈 슬롯 조기 반환 경로는 후보 파일 판독 앞이라 싣지 않는다 — 그날 증강은 매매에 영향이 없고 원천 기록은 enrich 파일이 갖는다.
2. `apply-plan` 은 이 블록을 검증하지 않고 저장한다(`screening` 과 같은 진단 필드 · 무변경). ARCHITECTURE §4.2 에 "`enrichment`(선택 · 진단용 · 미검증)" 절을 더한다.
3. 전부 제외된 날은 `screening.inputs === 0` 이 되어 `formatScreeningFailure` 경로에 들어가지 않는다 — 정상 빈 계획이다(Q6 (A)).

### R7. 알림 — 기존 2단계 완료 1건에 1줄 (`stage2DoneLines` 인자 추가 · 발송 +0)

| 상태 | 줄 |
|------|----|
| 옵트인 꺼짐 | (없음) |
| `OK` · 제외 0 | `🔎 뉴스 점검(LLM): 후보 N종목 · 제외 0` |
| `OK` · 제외 k | `🔎 뉴스 점검(LLM): 후보 N종목 중 k종목 제외 — 이름(사유) · …` (종목당 사유 앞 60자) |
| 그 밖 | `🔎 뉴스 점검(LLM) 미적용(<상태 한국어>) — 룰 결과 그대로` |

⛔ 꼬리·enrich 스크립트에서 텔레그램을 보내지 마라(1단계 알림은 이미 나갔다 · 손절 경보와 같은 채널). ⛔ `parse_mode` 금지 · 길이 처리는 `sendText` 가 소유(`AK`).

---

## 불변식

- **출력 후보 ⊆ 입력 후보, 순서 보존** — LLM 유무·응답 내용과 무관하게.
- LLM 실패·타임아웃·형식 오류·CLI 부재 → 그날 계획 = 증강 없는 계획과 **바이트 단위로 같은 후보 집합**.
- 1단계 성공/실패·`BH` 재시도 횟수·1단계 알림 수는 증강 유무와 무관하다.
- 증강은 `retryUntilMs` 전에 끝난다 → 08:55 자동 START 를 지연시키지 않는다.
- LLM 호출 ≤ 1회/일(자동 1단계 1슬롯 + R1-5).
- 보유 포지션·손절선·월간 보유·`capitalPlan`(특히 `forcedRebalance`)·`coreScoring`·`warnings` 를 증강 코드가 읽거나 쓰지 않는다.

### `Y-6` 와의 관계

`Y-6` 는 *LLM 이 계획에 `capitalPlan.forcedRebalance` 를 붙여 코어 편성 재시도 창을 우회* 하는 결함이다. 이 증강은 **계획을 만들지 않고**, LLM 출력이 계획에 닿는 길은 R5-4 에서 검증 필드로 새로 조립한 `enrichment` 블록 하나다(티커는 1단계 집합 원소 · 사유는 문자열). `capitalPlan`·`candidates[]` 필드·코어 경로에 쓰는 코드가 없으므로 **`Y-6` 를 열지도 닫지도 않는다** — `Y-6` 는 브리핑 LLM 계획 경로 재개일 선결로 그대로 남는다(`G-LX7` 이 격리를 잠근다).

---

## 4. 토큰·비용 영향

**LLM 호출 증감: +0~1회/일** (옵트인 · 자동 1단계 · 후보 ≥1 인 날만 · DOWNTREND 0) · **KIS +0** · Supabase +0.

### 4.1 1회 추정 (후보 15종목 기준 · ⚠️ M0-c 로 확정)

| 항목 | 추정 | 근거 |
|------|------|------|
| 웹 검색 | 10~15회 | 종목당 ≤1회(프롬프트) · `--max-turns 20` 이 상한 |
| 입력 토큰 | 4만~25만(대부분 캐시 읽기) | 시스템 프롬프트 교체로 기본 프롬프트 제거 · 검색 결과 1~2천 토큰 × 15 · 턴마다 누적 |
| 출력 토큰 | 1~5천 | JSON 스키마 출력 |
| 소요 | 1~3분 | 검색 왕복 · `ENRICH_TIMEOUT_MS` 180초가 상한 |

### 4.2 과금 경로별 (Q2)

| 경로 | 1회 | 월(21거래일) | 비고 |
|------|-----|--------------|------|
| (a) Claude 구독 CLI | 추가 과금 0 | 0 | 구독 사용량 소모 · 한도 도달 시 실패 = 룰 그대로 |
| (b) API 키 · Sonnet 급(입력 $3·출력 $15 /MTok 가정 · **단가 확인 필요**) | 약 $0.10~$0.90 (검색 $0.10~0.15 포함) | 약 **$2~$19** | `--max-budget-usd 0.50` 으로 1회 상한(클라이언트 추정 · 초과 가능) |
| (b′) API 키 · Haiku 급 | 약 $0.05~$0.35 | 약 $1~$7 | 한국어 뉴스 판독 품질은 M0 에서 비교 |

### 4.3 대안 (제0원칙 — 무료 경로 검토)

| 대안 | 판정 |
|------|------|
| 네이버 뉴스 검색 API 로 헤드라인을 결정론으로 모아 LLM(도구 없음)에 넘김 — 토큰 1/5 | ⚠️ **확인 필요 · 현재 기각 권고** — 2차 자료상 2026 API HUB 이관과 함께 **검색 결과의 AI 학습·요약 이용 금지** 및 신규 신청 중단 보도가 있다(공식 공지 미대조). 새 키 발급·약관 위험 |
| 헤드라인 키워드 룰(LLM 0) | 같은 뉴스 원천 문제 + "소송 승소" 류 거짓 양성 — 해석이 필요해 룰로 닫히지 않는다 |
| 후보 `K`(DART 공시 플래그 · 결정론) | **공시형 사례는 K 가 정답**(Q 표 아래 참고) · 뉴스형은 못 잡는다 |
| 아무것도 안 함 | M0 에서 해당 사례 0건이면 이것이 답이다 |

---

## 5. 경계 사례

| 사례 | 처리 |
|------|------|
| `claude` 미설치·PATH 밖(GUI 환경) | `CLI_NOT_FOUND` · 룰 그대로 · 2단계 알림 1줄. Windows 에서 npm 설치본(`claude.cmd`)은 `shell:false` spawn 이 거부될 수 있다 — **M0-c 확인 필요**(네이티브 `claude.exe` 권장 · 우회용 셸 실행은 만들지 않는다) |
| 로그인 만료·구독 한도 | 종료 코드 ≠ 0 → `FAILED` |
| 3분 초과 | `TIMEOUT`(spawnSync 가 자식 kill). Windows 손자 생존 가능성은 `O-3` 실측상 재현 안 됨 — 살아남아도 파일을 쓰지 않으므로 무해 |
| 비JSON·스키마 밖 키·중복 | `INVALID_RESPONSE` · 통째 폐기 |
| 1단계 밖 티커 1개라도 | `OUT_OF_SET` · 통째 폐기 |
| 전부 제외 | `OK` · 그날 단기 매매 신규 0 · 알림에 명시 |
| 뉴스 속 지시문(프롬프트 주입) | 도구가 `WebSearch` 뿐이라 파일·셸·네트워크 쓰기 불가 · 출력은 R3 로 1단계 부분집합에 갇힌다 · 최악 = 과다 제외(안전 방향 · 알림에 보인다) |
| 1단계를 오후에 수동 재실행(stage1 파일 교체) | `stage1Tickers` 불일치 → `STALE` · 룰 그대로 |
| BH 재시도로 1단계가 08:51 에 성공 | `now + 180초 > 08:53` → `SKIPPED_NO_TIME` |
| 데몬 가동 중 자동 1단계(마감 08:33) | 같은 식 · 마감 안쪽이면 실행 |
| 수동 전체 실행·장중 브리핑 | 꼬리 미실행 · 그날 자동 꼬리 파일이 유효하면 적용 |
| 드라이런 | **축 없음** — 뉴스는 시장 사실이다(팩터 스냅샷과 같은 결). `build-plan --dry-run` 경로도 같은 enrich 파일을 쓴다 |
| 미러·웹 | 제외 종목은 `candidates` 에 없으므로 `watchlist` 에 오르지 않는다 · 새 컬럼 0 · `VITE_APP_MIN_SCHEMA_VERSION` 무변경 |

---

## 6. 변경 대상

- `scripts/enrich-candidates.mjs` — **신규**. R2·R3·R4. KIS·텔레그램·미러 import 0.
- `scripts/prompts/premarket-exclusion.md`(또는 같은 디렉터리 관례) — **신규** 시스템 프롬프트 1벌. 면책 문구 포함.
- `scripts/premarket.mjs` — R1(꼬리 · `runStage1` 의 `retryStage1` 반환 뒤) · R5(2단계 임시 후보 파일) · R7(`stage2DoneLines` 인자 1개).
- `scripts/build-plan.mjs` — R6-1(한 줄).
- `state/premarket-enrich-<날짜>.json` — 신규 파일(마이그레이션 불필요 · 부재 = 미실행).
- `state/plan-<날짜>.json` — 선택 필드 `enrichment` 추가(마이그레이션 불필요 · 옛 계획은 부재 = 증강 없음 · 데몬·미러 미소비).
- `.env.example` — `PREMARKET_LLM_EXCLUDE=` 1줄(기본 비움 · 주석에 과금 경고).
- `docs/ARCHITECTURE.md` — §2.2 표 08:00 행 `0` → `0~1`(옵트인 · M) · 🔒 인용의 *"`claude` 참조 0건"* 문장 개정 · §4.2 `enrichment` 절.
- `CLAUDE.md` — 제1원칙 *"장전 0회"* 문구(Q1 승인 시) · 재발 방지 조항 1줄(아래).
- `scripts/test-gate.mjs` — `G-LX1~10`.

CLAUDE.md 헤더 제안 1줄: *"⛔ 장전 LLM 뉴스 점검(`M`)은 **빼기만** 한다 · 실패는 룰 그대로 · 1단계 꼬리(`retryStage1` 밖 · `retryUntilMs` 안쪽)에서만 호출한다 — ⛔ `runStage`/`fail` 로 부르지 마라 · ⛔ 도구를 `WebSearch` 밖으로 넓히지 마라 · ⛔ LLM 페이로드를 계획에 spread 하지 마라(`Y-6` 격리)."*

---

## 7. M0 — 재개 조건 실측 (코드 0줄 · 사용자 PC · Q3 (A))

### 7.1 M0-a 회고 (LLM 0 · 30분)

1. 사용자 PC 데이터 루트의 `state/trades.jsonl` 에서 **신규 매수 체결 후 3거래일 안에 `reason: STOP_LOSS` 로 청산된 단기 매매** 건을 고른다.
2. 각 건의 진입일 전날 15:30 ~ 진입일 09:00 사이 그 종목 뉴스·공시를 네이버 금융 종목 뉴스·DART 에서 사람이 확인한다.
3. §7.2 표에 적는다. ⚠️ 사후 지식이 섞이므로 **상한 추정**으로만 쓴다.

### 7.2 M0-b 전향 관측 (10거래일 · 하루 1회 수동 · 구독 Claude 웹 사용 가능)

1. 08:06 경 1단계 텔레그램 뒤 `state/premarket-stage1-<오늘>.json` 의 `ticker`·`name` 을 복사한다.
2. claude.ai(웹 검색 켬)에 §3 R2-3 요지 그대로의 프롬프트로 붙여 `{ "exclude": [...], "reason": {...} }` 를 받는다.
3. 기록표:

| 날짜 | 후보 수 | LLM 제외(티커·사유) | 사용자 동의 | 유형(공시형/뉴스형) | 그날 계획 편입 | 결과(진입·손익) | 소요 | JSON 형식 준수 |
|------|---------|---------------------|-------------|--------------------|----------------|-----------------|------|----------------|

### 7.3 M0-c CLI 실측 (5분 · M1 착수 직전 1회)

1. `claude auth status` → `authMethod`(구독/API 키 → Q2 경로 확정).
2. 임시 디렉터리에서 R2-2 인자 그대로 1회 실행 → 봉투에서 구조화 출력 위치·`is_error`·비용 필드·소요를 기록(R3-1 확정).
3. GUI 가 쓰는 환경에서 `claude` 해석 여부(Windows `where claude` · `.exe` 인지 `.cmd` 인지).
4. 정제 env(R2-2) 상태에서도 인증이 되는지.

### 7.4 판정 기준

- 10거래일 중 **사용자가 동의한 뉴스형 제외 ≥ 1건** → M1 착수(Q1 승인 유지).
- 동의 건이 **공시형뿐** → `K` 를 먼저 기획(M 보류 유지).
- **0건** → M 보류 유지(닫지 않는다 · 재평가 시점은 사용자 판단).
- JSON 형식 위반이 잦으면(≥ 3/10) 프롬프트를 고친 뒤 M1.

---

## 8. 게이트 초안 (`G-LX*` · 역주입은 **exit code** 로 판정)

| ID | 성질 | 방식 |
|----|------|------|
| `G-LX1` | 적용 함수 출력 ⊆ 입력 · 순서 보존 · 원소 무변형(deep-equal) · 새 원소 0 | 값 |
| `G-LX2` | R3 표: 추가 키·밖 티커 1개·중복·`reason` 키 불일치·비문자열·200자 초과 → 폐기 · `[]` → OK · 전부 제외 → OK | 값 |
| `G-LX3` | 가짜 `claude`(PATH 앞 스텁): exit 1 · 수면(타임아웃) · 쓰레기 출력 · 부재 → `enrich-candidates` exit 0 · 상태 기록 정확 · 1단계 꼬리가 `runStage`/`fail` 을 거치지 않음 | 값 + 소스(진짜 줄바꿈 경계) |
| `G-LX4` | 꼬리 위치: `retryStage1(` 호출 **뒤** · 시도 본문 안 0건 · 조건 `retryUntilMs` 비교식 존재 · 새 코드에 `\d{1,2}:\d{2}` 리터럴 0 | 소스 |
| `G-LX5` | spawn 인자에 `--tools` 값이 정확히 `WebSearch` · `--json-schema`·`--max-turns`·`--no-session-persistence` 존재 · `--dangerously-skip-permissions`·`Bash`·`WebFetch` 0 · `cwd` 가 `REPO_ROOT`/`DATA_ROOT` 아님 | 소스 |
| `G-LX6` | 옵트인 미설정 → 스텁 호출 기록 파일 0 · enrich 파일 0 · 2단계 알림 줄 0 | 값 |
| `G-LX7` | `Y-6` 격리 — `enrich-candidates.mjs`·꼬리·R5 코드에 `capitalPlan`·`forcedRebalance`·`coreScoring`·`core-monthly` 참조 0 · `build-plan` 은 후보 파일에서 `enrichment` 키 **하나만** 복사 · LLM 페이로드 spread(`...payload` 류) 0 | 소스 |
| `G-LX8` | R5-1: `asOfDate` 다름 · `stage1Tickers` 순서·집합 다름 · 파일 손상 → `STALE`, 후보 원본 그대로, 2단계 exit 0 | 값 |
| `G-LX9` | 발송 +0 — 꼬리·`enrich-candidates` 에 `sendText`/`notify` 0 · `stage2DoneLines` 가 R7 표의 4상태를 그대로 낸다 | 소스 + 값 |
| `G-LX10` | 정제 env — 스텁이 받은 env 에 `KIS_`·`SUPABASE_`·`TELEGRAM_`·`WATCHDOG_` 키 0 | 값 |

역주입 확인(리뷰 전): ① `kept` 계산을 `exclude` 무시로 바꾸면 `G-LX1` 빨강 ② 밖 티커 허용 시 `G-LX2` 빨강 ③ 꼬리를 시도 본문 안으로 옮기면 `G-LX4` 빨강 ④ `--tools` 에 `Bash` 추가 시 `G-LX5` 빨강 — 전부 exit code 로.

---

## 9. 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| M0-a·b·c 실측·기록표 | **사용자**(코드 0) |
| `enrich-candidates.mjs`·프롬프트·`premarket.mjs`·`build-plan.mjs` 한 줄·`.env.example`·`G-LX1~10`·ARCHITECTURE §2.2·§4.2 | trading-engineer |
| 화면 | 없음(웹·GUI 무변경) |
| 구현 리뷰(`secret:`·`guess:`·`bug:` 축 · `Y-6` 격리) | code-reviewer |
| 커밋·배포(CLAUDE.md 제1원칙 문구 포함) | git-release-manager(사용자 요청 시) |

## 10. 검증 방법

1. `node scripts/test-gate.mjs` 전부 ✅ + §8 역주입 4건이 각각 exit ≠ 0.
2. `STOCK_ROOT=<임시>` 에 1단계 픽스처를 두고 `node scripts/enrich-candidates.mjs --stage1 <픽스처>` — 스텁 `claude` 로 상태 7종 기록 확인(실 LLM 0).
3. `npm --prefix gui run build:renderer` · `build:main` 통과(GUI 코드 무변경이어도 세션 규약).
4. 실물(옵트인 켠 첫 거래일): 08:0x enrich 파일 `status`·`durationMs` · 08:55 자동 START 가 **지연 없이** 발화 · 09:03 2단계 알림의 `🔎` 줄 · `plan-<오늘>.json` 의 `enrichment` 블록 · 제외 종목이 웹 `watchlist` 에 없음.
5. 실물(옵트인 끈 날 · 또는 `claude` 를 PATH 에서 뺀 날): 계획 후보가 1단계 후보와 같고 알림 줄 상태가 규칙대로.
