# 후보 CT — 데몬이 그날 버릴 LW 계열 후보는 **build-plan 이 후보 단위로** 뺀다

상태: ✅ 종결 2026-10-21 — 구현·리뷰 통과·커밋 `6196996` · 실물 확인은 **대상 소멸**(CU 커밋으로 룰 경로 계획 트리거 = 당일 시가 기준이 되어 INTRADAY_TRIGGER_SKIP 이 구조적으로 나지 않는다 · 검사는 안전망으로 유지) · 옛 조건(다음 LW 계열 2단계에서 INTRADAY_TRIGGER_SKIP 제외 → 다음 후보 채택 · 데몬 maxPrice 초과 제외 0) · 등록 2026-10-21 · 크기 S · 🚨 리스크 로직(`build-plan` 2단계 검사 체인) · 진행 승인: 사용자 2026-10-21 *"진행해"* · 선행: `CQ`(`fillSatellites`) · `CS-1`(`35ae3ef` · `quoteLineViolations`) — 그 커밋 위에 얹는다

## 1. 관측 (2026-10-21 mini_pc · DOWNTREND · 하락장 매핑 `["downtrend-rs-breakout"]` · 보유 0)

- 11:45 수동 2단계(CS-1 반영): 1단계 15종목 → `build-plan` 이 우선순위 순으로 검사하다 2자리(`DOWNTREND_MAX_POSITIONS`)가 차자 멈춤 — `010580`(`QUOTE_OUTSIDE_LINES`)·`088280`(시총) 제외 · `396300`·`425040` 채택 · 나머지 11건 미검사. `apply-plan` 통과 · 계획 저장.
- 데몬 다음 tick: 둘 다 `engine/intradayTrigger.mjs::resolveIntradayTrigger` 규칙 4 *"유효 트리거가 maxPrice 초과 — 그날 제외"* → **진입 0**. 자리 2개가 데몬이 버릴 후보로 찼다.

## 2. 원인

LW 계열(`LW_TRIGGER_KEYS` = `volatility-breakout-lw`·`downtrend-rs-breakout`)의 계획 트리거는 **전일 기준 추정치**(`strategyRules.mjs` LW 추정식 `prevClose + (prevHigh−prevLow)×LW_K`)이고, `maxPrice = 추정 트리거 × 1.01`(올림)이다. 데몬은 장중에 실제 트리거 `tReal = q.open + (prevHigh−prevLow)×LW_K` 로 올리고(`max(planned, tReal)`) 그것이 `maxPrice` 를 넘으면 그날 제외한다 — 즉 **시가가 전일 종가보다 약 1% 넘게 높으면** 그 후보는 진입 불가로 확정된다.

옛 설계는 계획이 08:30(시가 전)이었기 때문에 이 판정을 데몬에 미뤘다. 지금 2단계는 09:03 이고 `build-plan` 은 `quoteIsLive(q) = q.open > 0` 을 통과한 시세만 쓰므로 **계획 시점에 이미 같은 `q.open` 을 안다**. `q.open` 은 하루 불변이고 `prevHigh`·`prevLow` 는 계획에 실린 캐시값이라(함수 머리 주석 · 무상태 · G-D31b), **build-plan 이 같은 입력으로 같은 함수를 부르면 데몬의 판정과 정확히 같다**.

## 3. 판정 규칙 (결정론)

- **R1 함수 재사용 — 사본 0.** `scripts/build-plan.mjs` 가 `import { resolveIntradayTrigger } from '../engine/intradayTrigger.mjs'` 를 1줄 더한다. ⛔ `tReal` 식·`LW_K`·`LW_TRIGGER_KEYS` 판정을 build-plan 에 옮겨 쓰지 마라(데몬과 갈라지는 순간 이 스펙의 근거 — "같은 입력 · 같은 출력" — 가 사라진다).
- **R2 입력 = 데몬이 받을 객체 그대로.** 현행 `tryPlan` 의 반환식 `{ ...dl.candidate, indicators: c.indicators }` 를 **검사 앞에서 한 번** 만들어(`const planned = …`) 검사에 넣고, 통과하면 **그 객체를 그대로** 반환한다. 호출은 `resolveIntradayTrigger(planned, q, planned.strategyKey)` — `q` 는 같은 콜백이 이미 받은 시세(`getPriceRetryOnce` · `quoteIsLive`·`priceIsSane` 통과분), `strategyKey` 는 `planCandidate` 가 실은 값(= `c.strategyKey`).
  - 근거: 데몬은 계획 파일의 후보 객체 `c` 와 `c.strategyKey` 로 부른다(`daemon.mjs:982`). `entry.mode`·`triggerPrice`·`maxPrice` 는 `planCandidate` 가, `indicators.prevHigh`·`prevLow` 는 `c.indicators` 가 싣는다 — `applyDerivedLines` 는 손절·익절만 바꾸고 `entry` 는 건드리지 않는다. ⛔ 1단계 후보 `c`(가격선 없음)나 `r.candidate`(`indicators` 없음 → 규칙 2 에서 *"목표가 산출 불가"* 로 **전 LW 후보가 제외**된다)를 넣지 마라.
- **R3 위치 — CS 검사 뒤 · 재무 앞.** 새틀라이트 `tryPlan` 순서: … → `planCandidate` → `applyDerivedLines` → CS(`quoteLineViolations`) → **CT** → 재무 → return `planned`.
  - 재무 앞: 순수 산술(KIS 0)로 떨어질 후보에 재무(캐시 미스 시 KIS 6건)를 쓰지 않는다(재무 마지막 원칙 · 기존 주석 유지).
  - CS 뒤: ① CS 는 `apply-plan` 마지막 게이트와 같은 술어(위반 시 계획 **전체** 거부 축)라 두 사유가 겹치면 그쪽 사유로 기록하는 것이 진단상 정확하다 ② 기존 `G-CS2` 픽스처의 ②(현재가 66000 = 시가 66000 → tReal 67000 > maxPrice 61700)가 **두 검사 모두에 걸린다** — CT 를 앞에 두면 `QUOTE_OUTSIDE_LINES` 2건 단언이 깨진다. 결과(제외)는 순서와 무관하고 사유 집계만 다르다.
- **R4 판정.** `trig.skip === true` 면 `pushSkip(skipped, reasons, 'INTRADAY_TRIGGER_SKIP', \`${ticker} ${trig.reason} (시가 ${q.open} · 유효 트리거 ${trig.triggerPrice} · 상한 ${planned.entry?.maxPrice})\`)` → `return null`. `skip === false` 면 **아무것도 바꾸지 않고** 다음 검사로.
  - `return null` = `fillSatellites` 가 정원을 차감하지 않고 다음 후보로 넘어간다(`CQ` · `occupied.set` 은 `await tryPlan` 뒤 · `satSlots` 는 채택분만 센다). ⛔ 검사를 `fillSatellites` 본문(배정 단계)으로 옮기지 마라 — 검사 체인 소유자는 `tryPlan` 1곳이다(`CS` R3 와 같다).
- **R5 세 가지 skip 사유 전부 같은 제외.** 함수의 skip 은 *"LW 계획 트리거 없음"*·*"LW 목표가 산출 불가"*·*"유효 트리거가 maxPrice 초과"* 셋이다. 셋 다 `trig.skip` 하나로 같은 코드에 담는다(사유 문자열은 detail 에 함수 값 그대로).
  - 근거: 데몬은 셋 모두를 그날 제외로 처리한다 — 앞 둘만 통과시키면 **데몬이 확정적으로 버릴 후보가 정원을 차지하는** 오늘 결함이 그 두 갈래로 남는다. 분기 0 이 단순하기도 하다.
  - 도달성: ⓐ *트리거 없음* — 룰 경로 LW 는 `resolveEntryRef` 가 BREAKOUT·추정 트리거를 내고 `planCandidate` 가 그 값을 심으므로 구조상 거의 도달 불가(방어 분기). ⓑ *산출 불가* — `q.open > 0` 은 앞의 `quoteIsLive` 가 보장하고 `prevHigh`·`prevLow` 는 두 LW 규칙의 `requiredIndicators` 라 `matchesCandidate` 배정 단계에서 걸러진다. 남는 경로는 `q.open` 이 숫자가 아닌 응답(함수의 `pos` 는 `typeof number` 를 요구)뿐이고 그때도 데몬과 같이 제외하는 것이 맞다. ⓒ *상한 초과* — 오늘 관측된 실제 경로.
- **R6 no-op 축 확인(코드 분기 추가 0).**
  - 비-LW 전략(돌파형 5·눌림목 2·사용자 정의): 함수 규칙 1 이 `quote` 를 읽지 않고 `skip:false` 를 반환한다(`G-D25`). 
  - LW + `LIMIT_ON_DIP`: 함수의 모드 가드가 `skip:false`. 룰 경로는 LW 를 항상 BREAKOUT 으로 내므로 도달하지 않는다.
  - 결과적으로 CT 는 **LW 계열 2키 + BREAKOUT** 에만 효과가 있다. ⛔ 전략·모드 분기를 build-plan 에 따로 쓰지 마라(함수가 소유한다).
- **R7 월간 보유(코어 루프 7-C) — 넣지 않는다.** 코어 키 `core-monthly-factor` 는 `LW_TRIGGER_KEYS` 밖이라 규칙 1 로 항상 no-op 이다. 효과 0 인 호출을 더하는 것은 YAGNI 다. 코어에 LW 계열 키가 들어오는 날(현재 경로 없음)은 그 변경의 스펙이 다룬다.
- **R8 `apply-plan`(마지막 게이트) — 넣지 않는다.**
  - ① 이 skip 은 **기회 손실이지 자금 위험이 아니다** — 데몬이 그 후보로 주문을 내지 않는다(규칙 4 가 그날 제외). 마지막 게이트가 계획 전체를 거부하는 축(손절가 ≥ 현재가 등)은 *진입하면 손실이 확정되는* 경우이고, CT 는 그 축이 아니다.
  - ② 넣으면 위반 1건이 **계획 전체 exit 1** 이 된다 — 손 초안·LLM 초안에서 LW 후보 하나가 다른 정상 후보까지 그날 0 으로 만든다(`CS` 이전의 오늘 아침과 같은 형태). 데몬이 후보 단위로 이미 처리하는 결과를 전체 거부로 키우는 것은 순손실이다.
  - ③ 룰 경로는 R1~R4 로 이미 걸러지고 `q.open` 이 하루 불변이라 `build-plan`→`apply-plan` 사이 드리프트도 없다(`CS` R7 과 다르다) — 넣어도 룰 경로에서 잡을 것이 없다.
  - 데몬 재계산(`daemon.mjs:982`)은 **안전망으로 그대로** 둔다(손 초안·재기동·옛 계획 파일).
- **R9 사유 코드.** `PLAN_SKIP_REASON` 에 `INTRADAY_TRIGGER_SKIP: '장중 트리거 제외(시가 기준 유효 트리거 > 진입 상한 등)'` 1개를 **`QUOTE_OUTSIDE_LINES` 바로 뒤**에 선언한다(동률 정렬 순서). 라벨은 상수 문자열(티커·수치 금지 · AV R1). `screening.reasons`·`skipped`·실패 알림 집계는 자동 — premarket 변경 0.
- **R10 2단계 전용.** 1단계(08:00 `screen-candidates`)에는 시가가 없고 이 검사도 없다 — 검사는 `build-plan` 의 `tryPlan` 안에만 있고 `tryPlan` 은 `quoteIsLive` 통과 뒤에만 여기 도달한다. 09:00 전 수동 실행은 그 앞에서 `QUOTE_NOT_LIVE` 로 전부 빠진다(현행 설계 그대로). ⛔ 1단계 정렬·`strategyEligible` 에 이 판정을 넣지 마라(전일 종가를 시가로 쓰는 추측이 된다 — 운영규칙 1).
- **R11 주석 1줄.** `engine/intradayTrigger.mjs` 머리 주석의 *"계획 단계(08:30)에 실제 값이 없기 때문"* 뒤에 *"2단계(09:03)는 시가를 알므로 `build-plan` 이 같은 함수로 미리 뺀다(`CT`) — 데몬 호출은 안전망"* 을 더한다. 코드 변경 0(G-D31b 는 주석을 지우고 재므로 무영향).

## 4. 불변식

- ⛔ 계획의 `triggerPrice`·`minPrice`·`maxPrice`·손절·익절을 **하나도 바꾸지 마라** — `trig.triggerPrice` 를 계획에 싣지 않는다. 계획은 추정 트리거, 데몬은 장중 상향 — 현행 그대로(§8.3 규칙 3·4 · `maxPrice = ref×1.01` · §8.4 진입 창 재개방 금지 · 화면·미러는 계획값).
- ⛔ `maxPrice` 를 올려 맞추지 마라(F-2 · 함수 규칙 4 주석).
- ⛔ `engine/intradayTrigger.mjs` 로직 무변경(시그니처 3인자 · 무상태 · G-D31b). 데몬 호출 무변경.
- 정원·국면 상한·하락장 상수(2 · 20%)·`allocateCandidates`·`evaluateEntry`·`apply-plan` 무변경(`BY`·`CL`·`CN`).
- KIS 직접 호출 증가 0 — `q` 재사용.

## 5. 비용 · 토큰 영향

- LLM: **+0회/일**(룰).
- KIS: 직접 **+0**. 간접 — 제외된 후보가 정원을 비워 다음 후보가 시세·재무를 타는 몫(오늘 미검사 11건 중 일부)은 `CQ` 가 승인받은 축(*"KIS 호출은 무과금이면 승인"*) 안이다. 상한은 1단계 출력 15건.

## 6. 변경 지점

| 파일 | 함수·위치 | 변경 |
|---|---|---|
| `scripts/build-plan.mjs` | import 블록 | R1 (1줄) |
| `scripts/build-plan.mjs` | `PLAN_SKIP_REASON` | R9 (`QUOTE_OUTSIDE_LINES` 뒤) |
| `scripts/build-plan.mjs` | main 7-E `fillSatellites(...)` 의 `tryPlan` 콜백 | R2·R3·R4 (`planned` 선계산 · CS 뒤 · 재무 앞 · 끝의 return 을 `planned` 로) |
| `engine/intradayTrigger.mjs` | 머리 주석 | R11 (주석만) |
| `scripts/test-gate.mjs` | 새 게이트 + 기존 계수 갱신 | §7 |
| `docs/ARCHITECTURE.md` | §4.2 `candidates[].indicators` 의 *장중 트리거* 항목 끝 1문장 | *"2단계 `build-plan` 도 같은 함수·같은 시세로 skip 후보를 미리 뺀다(`INTRADAY_TRIGGER_SKIP` · `CT`) — 계획 값은 바꾸지 않고 데몬 호출은 안전망"* |

`apply-plan`·`daemon.mjs`·`premarket.mjs`·`trade-strategist` 프롬프트 무변경.

## 7. 게이트 (판정은 exit code 로만)

- **G-CT1 ★★ 값(e2e) — 오늘 관측 재현: skip 후보는 빠지고 다음 후보가 자리를 채운다.** `G-CS2` 하네스(`agStubKis`·`agRun`·`STOCK_ROOT` 임시 · DOWNTREND · 매핑 `[DT]` · `csInd` 지표: 추정 트리거 61000 · `maxPrice` = `ceilToTick(61610)` = 61700(KOSPI 호가 100 — 엔지니어가 실행값으로 확인 후 단언) · SL 58500 · TP1 65300) 재사용. 시세는 **시가와 현재가를 따로** 준다. 후보 4건(우선순위 순):
  ①② 시가 61000 · 현재가 61500(CS 통과 · tReal 62000 > 61700) ③④ 시가 60000 · 현재가 60500(tReal 61000 ≤ 61700).
  단언: 초안 `candidates` = [③, ④] · `screening.reasons` 에 `INTRADAY_TRIGGER_SKIP` 2 · `STRATEGY_UNASSIGNED` 0 · `QUOTE_OUTSIDE_LINES` 0 · ③④ 의 `entry.triggerPrice === 61000`·`maxPrice === 61700`(계획 값 불변 — 올려 싣지 않았다) · 채택 후보 각각을 `resolveIntradayTrigger(cand, { open: 60000 }, cand.strategyKey).skip === false`(데몬과 같은 판정) · 같은 시세로 `apply-plan --no-cash-check` **exit 0** · 계획 저장.
  대조군: ③④ 만 → 같은 초안 후보(정원 차감 누수 없음 · `CQ` 연동).
- **G-CT2 ★★ 값 — no-op 축.** ⓐ 비-LW BREAKOUT 전략(예: `macd-cross`) 후보에 같은 갭상승 시세(시가가 LW 식이라면 상한을 넘었을 값) → 채택 · `INTRADAY_TRIGGER_SKIP` 0 ⓑ `volatility-breakout-lw`(UPTREND) 갭상승 후보 → 제외 · 코드 `INTRADAY_TRIGGER_SKIP`(LW 계열 2키 모두 적용). 하네스는 G-CT1 과 공유.
- **G-CT3 ★ 배선(소스).** ⓐ `build-plan.mjs` 에 `import { resolveIntradayTrigger } from '../engine/intradayTrigger.mjs'` 1건 ⓑ `fillSatellites(satelliteInputs` 콜백 구간에서 `applyDerivedLines(r.candidate` < `quoteLineViolations(dl.candidate, q.price)` < `resolveIntradayTrigger(planned, q, planned.strategyKey)` < `getFundamentals(ticker)` 순서(구분자는 진짜 줄바꿈) · CT 구간에 `pushSkip(skipped, reasons, 'INTRADAY_TRIGGER_SKIP'` … `return null` ⓒ 콜백의 마지막 반환이 `return planned` 이고 `planned` 의 정의가 `{ ...dl.candidate, indicators: c.indicators }` ⓓ 사본 0 — `build-plan.mjs` 주석 제거본에서 `LW_K`·`LW_TRIGGER_KEYS`·`q.open +` 0건 ⓔ `apply-plan.mjs` 의 `resolveIntradayTrigger` 0건(R8 결정 잠금) ⓕ 콜백 구간에 `trig.triggerPrice` 가 pushSkip detail 밖에서 0건(계획에 싣지 않는다).
- **G-CT4 ★ 사유 코드.** `PLAN_SKIP_REASON.INTRADAY_TRIGGER_SKIP` 라벨 일치 · 선언 위치가 `QUOTE_OUTSIDE_LINES` 바로 뒤.
- **기존 게이트 갱신(성질 동일).** `G-AV1 ⓐ` pushSkip 호출 29 → **30**(메시지에 `CT INTRADAY_TRIGGER_SKIP 1지점` 추가) · `G-AV1 ⓑ` 키 20 → **21** · `G-CS3 ⓐ` 의 `cb.slice(iC, iF)` 정규식이 CT 삽입 후에도 통과하는지 확인(비탐욕이라 통과 예상) · `G-CS2` 는 R3 순서 덕분에 무변경이어야 한다(②가 CS 로 먼저 잡힌다 — 바뀌면 순서 위반 신호) · 기존 `daemon.mjs` 배선 게이트(`resolveIntradayTrigger(c, q, c.strategyKey)` · 9311 부근)·`G-D31b`·`G-CN8` 무변경.
- **역주입(각각 exit 1 확인).** ① CT 검사 삭제 → G-CT1 · G-CT3ⓑ ② 입력을 `r.candidate`(indicators 없음)로 → G-CT1(③④ 까지 *산출 불가* 제외) · G-CT3ⓑ ③ 입력을 1단계 `c` 로 → G-CT1 · G-CT3ⓑ ④ tReal 식을 build-plan 에 인라인 사본 → G-CT3ⓓ ⑤ `trig.triggerPrice` 를 반환 객체에 싣기 → G-CT1(triggerPrice ≠ 61000) · G-CT3ⓕ ⑥ CT 를 CS 앞으로 이동 → G-CT3ⓑ · G-CS2 ⑦ skip 시 `return null` 대신 통과 → G-CT1 ⑧ `apply-plan` 에 같은 검사 추가 → G-CT3ⓔ.
- 회귀: `node scripts/test-gate.mjs` — Linux 에서 ❌ 는 O-3 1건만 허용(CLAUDE.md 함정 절).

## 8. 비범위

- 계획 트리거를 시가 기준으로 다시 산정해 싣는 것 — 진입 창(§8.4)·`maxPrice` 재개방이라 열지 않는다(사용자 방향 2). 대가 수용: 시가 갭상승 LW 후보는 그날 담지 않는다 — 현재도 데몬이 버리고 있으므로 CT 는 순수 개선이다.
- `apply-plan`·코어 루프 적용(R7·R8).
- 탈락 후보를 다른 전략으로 재배정하지 않는다(`CQ` §4 와 같다).
- 데몬 쪽 로그·미러 표시 변경 없음.

## 9. 배정

| 작업 | 담당 |
|---|---|
| R1~R4·R9·R11 구현 · G-CT1~4 · 기존 계수 갱신 · ARCHITECTURE 1문장 | `trading-engineer` |
| 리뷰(`order:`·`guess:`·`money:` 축 · 입력 객체가 데몬과 같은지 · 계획 값 불변) | `code-reviewer` |
| 커밋(사용자 요청 시) · 🔬 실측 대장 ② 행 추가 | `git-release-manager` |

## 10. 검증 · 실물 확인

- 개발: `node scripts/test-gate.mjs`(G-CT1~4 ✅ · 역주입 8건 exit 1 기록) · 수동 `build-plan` 은 `STOCK_ROOT` 임시로(실제 계획 저장 금지 — CLAUDE.md 함정 절).
- 실물(🔬 대장 ② 아무 거래일 · LW 계열이 활성인 날): 2단계 `screening.reasons` 에 `INTRADAY_TRIGGER_SKIP` 이 나온 날 → 그날 데몬 로그에 계획 후보의 *"유효 트리거가 maxPrice 초과"* 0건 · 계획 후보 수 = 정원(또는 후보 소진) · `CN` ③ 재관측과 함께 본다.

> 면책: 본 문서는 모의투자 시스템의 설계 문서이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
