# 후보 CS-2 — 2단계 `apply-plan` 거부 알림에 **거부 사유 집계**를 싣는다

상태: ✅ 구현·리뷰 통과(차단 0 · 2026-10-27) · ⏳ §7 실물(거부가 저절로 나는 날) · 등록 2026-10-21(`CS` §8 에서 분리) · 착수 2026-10-26(사용자 *"진행"*) · 크기 S · 알림 경로만(매매 판정 0줄 · KIS +0 · LLM +0 · 마이그레이션 없음)

## 1. 관측

- 2026-10-21 mini_pc 하락장 첫날, 2단계가 `apply-plan` 에서 계획 전체 거부(exit 1) — 텔레그램은
  *"⚠️ 장전 브리핑 실패 — 2단계 · 신규 진입 0 … 사유: 종료 코드 1 … 단계 계획 검증"* 뿐이었다. 원인(`CS`: 손절가 ≥ 현재가 ·
  1차 익절가 ≤ 현재가)은 mini_pc 로그를 열어서야 알았다.
- `CS` R7 이 남긴 잔여 위험(1·2단계 시세 드리프트로 경계 후보가 `apply-plan` 에서 전체 거부)의 **빈도를 재는 수단이 없다**.

## 2. 사실 (코드 확인 2026-10-26)

| # | 사실 | 근거 |
|---|------|------|
| 1 | `apply-plan` 은 위반을 **문자열 배열** `errors` 에 모으고 실패 시 stderr 에만 `❌ 검증 실패:` + 줄별 출력 · exit 1 | `scripts/apply-plan.mjs` `push` · 결과 절 |
| 2 | `push(` 호출은 124곳 — 절 5개: 스키마 · candidate 별 · 자금 구조 · 가격 sanity(KIS) · 예수금(KIS) | 같은 파일 `// ----------` 머리 |
| 3 | 위반 문구에 **금액·계좌 수치가 섞인다** — 예: `주문가능현금(<원>)이 필요액(…)` | 예수금 절 |
| 4 | `runStage` 는 자식 stderr 를 `inherit`(GUI 파이프가 화면·로그를 소유) · `capture` 면 stdout 만 pipe | `scripts/premarket.mjs::runStage` |
| 5 | 실패 알림 `사유:` = `e.message` = `종료 코드 1` · 같은 문자열이 `PREMARKET_RESULT.reason` 으로 GUI 화면에 간다 | `premarket.mjs::main` catch |
| 6 | 선례 `AV`: stderr 사후 파싱 금지 · 원천은 push 지점 · 알림은 **상수 라벨 + 건수 · 티커·경로 0건** · 0 이 아닌 사유 전부 · 집계 손상이면 수치만(던지지 않는다) | [AV(아카이브)](archive/WORK-2026-09-23-av-premarket-failure-reasons.md) §2.1 · R4 |

## 3. 규칙

- **R1 원천 = `apply-plan` 의 `push`.** `push(path, msg, code = section)` — 세 번째 인자가 사유 코드다. 텍스트·stderr 출력은 불변.
  - 스키마·candidate 별·자금 구조 절(KIS 이전 · 구조 검사 ~110곳)은 **절 단위 기본 코드**(`section` 변수를 절 머리에서 바꾼다):
    `PLAN_SCHEMA` · `PLAN_CANDIDATE` · `PLAN_CAPITAL`. 개별 지점에 코드를 붙이지 않는다 — 룰 경로에서 이 절의 위반은
    `build-plan` 결함이고 사람이 할 행동은 *"로그를 연다"* 하나라 더 쪼갤 이득이 없다(ponytail).
  - 가격 sanity·예수금 절(KIS 대조 · 시장이 원인일 수 있는 거부)은 **지점마다 명시 코드**(아래 표). 기본값에 기대지 않는다(`G-RJ3`).
- **R2 코드 표**(선언 순서 = 동률 정렬 순서 · 라벨은 텔레그램·GUI 에 그대로 나간다 · 상수 문자열만):

| 코드 | 라벨 |
|------|------|
| `PLAN_SCHEMA` | 계획 형식 오류 |
| `PLAN_CANDIDATE` | 후보 규칙 위반 |
| `PLAN_CAPITAL` | 자금 구조 위반 |
| `SESSION_NOT_CONFIRMED` | 정규장 세션 미확인 |
| `QUOTE_FETCH_FAILED` | 시세 조회 실패 |
| `QUOTE_NOT_LIVE` | 시가 미형성 |
| `PRICE_INSANE` | 현재가 이상치 |
| `QUOTE_OUTSIDE_LINES` | 현재가가 손절·익절선 밖 |
| `PRICE_DRIFT` | 진입가가 현재가와 30% 넘게 차이 |
| `LEADER_REF_MISMATCH` | 주도주 기준가가 당일 시가와 다름 (DN-8 R8-3 · 2026-11-10 추가) |
| `STATUS` | 종목 상태 게이트 |
| `FINANCIAL` | 재무 게이트 |
| `FINANCIAL_FETCH_FAILED` | 재무 수집 실패 |
| `CASH_SHORT` | 주문가능현금 부족 |
| `CASH_FETCH_FAILED` | 주문가능현금 조회 실패 |
| `SCALED_BELOW_ONE_SHARE` | 현금 축소 뒤 1주도 매수 불가 |

  예수금 절의 *"cashKRW < 예산 합계"*(내부 불일치)는 `PLAN_CAPITAL`.
- **R3 출력 채널 = stdout 마커 1줄.** 실패 시 stderr 출력 뒤 `APPLY_PLAN_REJECT {"total":N,"reasons":[{code,label,count}]}` 를
  `fs.writeSync(1, …)` 로 쓰고 exit 1(⛔ `process.stdout.write` 뒤 `exit` — 파이프가 비동기인 플랫폼에서 유실).
  `reasons` 는 0 이 아닌 코드 전부 · 건수 내림차순 · 동률은 R2 선언 순서 · `Σcount === total === errors.length`.
  마커에는 **코드·라벨·건수만** — ⛔ 위반 문구·티커·금액을 싣지 마라(사실 3 · `secret:`).
  - 기각한 대안: ① stderr pipe + `❌ 검증 실패:` 블록 파싱 — AV 가 금지한 사후 파싱 · GUI 실시간 스트리밍 상실 · 문구가 금액을 품는다.
    ② 상태 파일(`state/plan-reject-*.json`) — stale 판정·정리 축이 새로 생긴다. 마커는 프로세스 수명과 같다.
- **R4 소비 = `premarket.mjs` 1곳.** 2단계 `계획 검증` 만 `capture: true` 로 돌리고, 받은 stdout 은 **그대로 `process.stdout` 에 다시 쓴다**
  (`✅ 계획 저장` 줄이 GUI 로그에서 사라지지 않게 — 성공·실패 둘 다). `runStage` 는 capture 실행이 실패하면 예외에 `stdout` 을 붙인다(그 밖 동작 불변).
  실패 시 순수 함수 `formatApplyRejection(stdout, fallback)` 이 `e.message` 를 바꾼다:
  `계획 검증이 계획 전체를 거부했다 — 위반 N건: <라벨> <건수> · …`.
  마커 부재(exit 2 사용법·draft 로드 실패 · 신호 종료)·JSON 손상·`Σ` 불일치·원소 손상이면 `<원래 문구> (거부 사유 집계를 읽지 못했다)` —
  ⛔ 던지지 않는다(진단 필드 하나로 실패 알림을 잃지 않는다 · AV R4 와 같은 결).
- **R5 알림 형식 무변경.** 바뀌는 것은 `사유:` 줄의 내용뿐이다(경로 치환 `redactPaths`·4096 처리 `sendText`·`parse_mode` 미사용 그대로 · `AK`).
  `reasonCode` 는 붙이지 않는다(1단계 축 · `BH` R6-1 — 2단계 알림은 AV 소유).
- **R6 수동 경로 무해.** 에이전트·사람이 `apply-plan` 을 직접 부르면 실패 시 stdout 에 마커 1줄이 더 보일 뿐이다.

- **R7 알려진 한계(수용 · 리뷰 권고 2026-10-27).** 절 기본 코드는 절 위치로 이름을 붙이므로 라벨이 사실과 어긋나는 거부가 있다 —
  스키마 절의 DOWNTREND 허용 목록·상한 위반은 *"계획 형식 오류"*, 자금 구조 절의 팩터 스냅샷 판독 실패·`forcedRebalance` 대조는
  *"자금 구조 위반"* 으로 나간다. 룰 경로에서 이 절의 위반은 `build-plan` 결함이고 사람의 행동은 *"로그를 연다"* 하나라 그대로 둔다.
  빈도가 보이면 그 지점에만 명시 코드를 더한다(R2 표 끝에 · 선언 순서 유지).

## 4. 불변식

- `apply-plan` 의 판정·순서·exit code·stderr 문구·저장 경로 **불변**(검사 하나도 추가·완화하지 않는다).
- 성공 경로 stdout 내용 불변(마커는 실패에서만).
- 1단계 `runStage` 호출 거동 불변(`coded`·transient 판정 무접촉).

## 5. 게이트 (`G-RJ1~5`(⚠️ `G-CS2` 는 CS-1 의 e2e 라 이름을 가른다) · `test-gate.mjs`)

| ID | 무엇 | 역주입 |
|----|------|--------|
| `G-RJ1` 값 | `formatApplyRejection` — 유효 / 마커 부재 / JSON 손상 / `Σ` 불일치 / 원소 손상 · 출력에 `/\b\d{6}\b/`·`stderr` 0 · 길이 < 4096 | 폴백을 던지게 하면 빨강 |
| `G-RJ2` e2e | ① 임시 `STOCK_ROOT` · `--no-price-check --no-cash-check` · asOfDate 불일치 + 손절가 ≥ 분할가 → exit 1 · 마커에 `PLAN_SCHEMA`·`PLAN_CANDIDATE` · `total` = stderr `  - ` 줄 수 = `Σcount` · 마커에 날짜·티커 0 ② `G-CS4` 하네스(KIS 스텁) SL == 현재가 → `[{QUOTE_OUTSIDE_LINES, 1}]` · 마커에 5자리+ 숫자 0 | 마커 생략 시 빨강 |
| `G-RJ3` 배선(소스) | 가격 sanity·예수금 절의 모든 `push(` 에 세 번째 인자(코드 리터럴) · 코드는 R2 표에 있음 | 한 곳 인자 제거 시 빨강 |
| `G-RJ4` 배선(소스) | `premarket.mjs` 의 `계획 검증` 호출이 `capture: true` · catch 가 `formatApplyRejection` · stdout 재출력 | 재출력 제거 시 빨강 |
| `G-RJ5` 성공 무변경 | 정상 draft → exit 0 · stdout 에 마커 0 | — |

## 6. 비범위

- 1단계 실패 사유 구조화(AV §2.3 과 같은 판단 — 로그가 답할 몫).
- 위반 **문구** 원문을 알림에 싣기(금액 노출 · 문구가 길어 4096 위험).
- 후보별(티커) 분해 — 알림 티커 0건 규약(AV).

## 7. 실물

- 다음 2단계 `apply-plan` 거부가 **저절로** 나는 날: 텔레그램 `사유:` 가 라벨·건수로 나오고 GUI 로그의 stderr 위반 줄 수와 `위반 N건` 이 같다.
  ⛔ 일부러 만들지 마라(🔬 대장 ⑤).
