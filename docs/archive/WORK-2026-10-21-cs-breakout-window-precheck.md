# 후보 CS — 현재가가 손절·익절선 밖인 후보는 **build-plan 이 후보 단위로** 뺀다

상태: ✅ CS-1 종결 2026-10-21 — 커밋 `35ae3ef` · 실물 확인 완료(10-21 11:45 mini_pc 2단계: 010580 손절가 ≥ 현재가로 후보 단위 제외 → apply-plan 통과 · 계획 저장 · exit 0) · CS-2 는 백로그 별도 후보 · 옛 조건(다음 2단계에서 BREAKOUT 위반 후보가 후보 단위 제외되고 계획이 저장되는지) · 등록 2026-10-21 · 크기 S · 🚨 리스크 로직(`build-plan` 2단계 · `apply-plan` 술어 소유 이전) · 진행 승인: 사용자 2026-10-21 *"권고대로 후보 등록하고 수정하자"* · 선행: `CQ`(`5e3123c` · `fillSatellites`) — 커밋 위에 얹는다

## 1. 관측 (2026-10-21 mini_pc · DOWNTREND · 하락장 매핑 `["downtrend-rs-breakout"]` · 보유 0)

- 10:30·10:50 수동 브리핑 2단계: `build-plan` 채택 2/15(`396300`·`010580` · 둘 다 `downtrend-rs-breakout` · `entry.mode BREAKOUT` · `derived:none`)
  → `apply-plan` 가격 sanity(`scripts/apply-plan.mjs:741-748`)가 **계획 전체 exit 1**.
  - `010580`: trigger 4100 · min 4015 / max 4145 · SL 3935(−4%) · TP 4390/4675 · 현재가 3780 → *"손절가(3935) ≥ 현재가(3780) — 진입 즉시 청산 위험"*
  - `396300`: trigger 10710 · min 10490 / max 10820 · SL 10280 · TP1 11460 · 현재가 11520 → *"1차 익절가(11460) ≤ 현재가(11520) — 즉시 익절 발동"*
- `010580` 은 1단계(08:04) 가격도 3790 — 09:03 정상 경로에서도 같은 거부가 났을 가능성이 크다(그날 정상 경로는 `CQ` 결함으로 그 전에 멈췄다).
- 텔레그램은 *"❌ 장전 브리핑 실패 (2단계 · 계획 검증): 종료 코드 1"* 뿐 — 거부 사유 미표시(→ §8 `CS-2`).

## 2. 원인

`BREAKOUT` 계열의 손절·익절은 **`triggerPrice` 기준**이다(CLAUDE.md 확정 조항 · `build-plan.mjs::resolveEntryRef`·`planCandidate`). 그런데
마지막 게이트(`apply-plan`)는 SL·TP1 을 **현재가**와 비교하고, `build-plan` 은 그 조건을 후보 단위로 미리 거르지 않는다 → 후보 1건이
계획 전체를 거부시킨다. 돌파형 6전략 + `downtrend-rs-breakout` 공통 구조이고, 하락장 전략은 trigger 가 현재가에서 멀어 처음 드러났다.

`applyDerivedLines` 는 이미 L4 ④(`stop < 현재가 < tp`)를 갖지만 **파생 채택 여부만** 가르고 `%` 선 자체는 검사하지 않는다(`build-plan.mjs:454-459`) — 이번 두 건은 `derived:none`(=`%` 선)이었다.

## 3. 판정 규칙 (결정론)

- **R1 술어 한 벌.** `scripts/build-plan.mjs` 에 순수 함수 `quoteLineViolations(candidate, quotePrice)` 를 export 한다. 반환은 위반 배열 `[{ field, text }]`(순서 고정: 손절 → 1차 익절 · 위반 0 이면 `[]`).
  - 손절: 조건식은 **`candidate?.stopLoss?.price >= quotePrice`** 그대로 · `field: 'stopLoss'` · `text`: `` `손절가(${sl}) ≥ 현재가(${quotePrice}) — 진입 즉시 청산 위험` ``
  - 1차 익절: 조건식은 **`candidate?.takeProfit?.[0]?.price <= quotePrice`** 그대로 · `field: 'takeProfit[0]'` · `text`: `` `1차 익절가(${tp1}) ≤ 현재가(${quotePrice}) — 즉시 익절 발동` ``
  - ⚠️ 조건식을 `Number.isFinite` 가드·`>`·`<` 등으로 **다시 쓰지 마라** — `apply-plan` 의 현행 JS 비교(옵셔널 체이닝 + 관계 연산의 강제 변환 · 빈 `takeProfit` = 위반 아님)와 **바이트 동치**여야 마지막 게이트가 완화되지 않는다. 문구도 현행 `apply-plan` 문자열과 글자 단위로 같다.
- **R2 소유 이전(apply-plan).** `apply-plan.mjs` 의 인라인 두 `if`(741-748)를 `quoteLineViolations(c, q.price)` 순회 + `push(\`candidates[${i}].${v.field}\`, v.text)` 로 바꾼다. import 는 기존 `./build-plan.mjs` 줄에 더한다(방향 기존과 같음 · 순환 없음). ⛔ **판정·문구·위치(시가·이상치 검사 뒤 · ±30% 편차·상태·재무 앞)·`continue` 없음(현행처럼 다음 검사로 진행)을 바꾸지 마라** — 마지막 게이트는 사람·LLM 초안도 막는다. 사본 2벌이 아니라 1벌이므로 드리프트 게이트 대신 R2 배선 게이트(G-CS3)를 둔다.
- **R3 새틀라이트(`fillSatellites` 의 `tryPlan` 콜백) 순서.** 현행 → 변경:
  - 현행: 세션 → 시세 → `PRICE_INVALID` → `QUOTE_NOT_LIVE` → `PRICE_INSANE` → `STATUS_EXCLUDED` → `resolveEntryRef` → `planCandidate` → **재무** → `applyDerivedLines` → return
  - 변경: … → `planCandidate` → **`applyDerivedLines`(+ `derived:` stderr 줄 · 위로 이동)** → **CS 검사** → 재무 → return `{ ...dl.candidate, indicators }`
  - CS 검사 = `const bad = quoteLineViolations(dl.candidate, q.price)` · `bad.length > 0` 이면 `pushSkip(skipped, reasons, 'QUOTE_OUTSIDE_LINES', \`${ticker} ${bad.map((v) => v.text).join(' · ')}\`)` → `return null`.
  - 판정 대상은 **최종 선**(파생 후 `dl.candidate`)이다 — `apply-plan` 이 보는 값과 같다. `applyDerivedLines` 는 순수 함수이고 재무 결과를 입력으로 받지 않으므로 앞으로 옮겨도 산출이 같다. 재무 앞에 두는 이유: 산술로 떨어질 후보에 재무(캐시 미스 시 KIS 6건)를 쓰지 않는다(재무 마지막 원칙 · `build-plan.mjs:1663` 주석 유지).
  - `CQ` 관계: `tryPlan` 이 `null` 을 반환하므로 `fillSatellites` 가 **정원을 차감하지 않고** 다음 후보로 넘어간다(`occupied.set` 은 `await tryPlan` 뒤 · `G-CQ1`). `satSlots` 판정(`out.length`)도 채택 후보만 센다. ⛔ CS 검사를 `fillSatellites` 본문(배정 단계)으로 옮기지 마라 — 검사 체인은 `tryPlan` 1곳이다.
  - ℹ️ 파생은 L4 ④ 때문에 위반을 **만들지도 고치지도 못한다**(손절은 위로·익절은 아래로만 밀고 ④ 를 통과해야 채택) — 따라서 현재 코드에서는 `%` 선 판정과 결과가 같다. 그래도 최종 선으로 재는 것은 L4 가 바뀌는 날에도 `apply-plan` 과 같은 값을 보게 하기 위함이다.
- **R4 월간 보유(코어 루프 7-C).** `planCoreCandidate` 성공 직후 · `priced.push(r.candidate)` 앞에 같은 검사: `quoteLineViolations(r.candidate, q.price)` 비면 통과 · 아니면 `pushSkip(..., 'QUOTE_OUTSIDE_LINES', \`${ticker} 코어 ${…}\`)` → `continue`.
  - 도달 가능하다: 코어 기준가는 전일 종가 · 손절 −8%(`CORE_STOP_LOSS_PCT`) · `priceIsSane` 은 ±30% — **−8% 이상 갭하락 날** 현재 계획 전체가 거부된다(그날 단기 매매까지 상실). 코어 `takeProfit: []` 은 R1 에 의해 익절 위반 0.
  - 코어 루프는 이미 재무 뒤에 `planCoreCandidate` 를 부른다 — 순서는 바꾸지 않는다(재무는 팩터 단계 캐시 히트 · KIS 0).
- **R5 `LIMIT_ON_DIP`(눌림목 2전략 · 규칙 없는 키) 무영향.** `ref = q.price` 이고 `planCandidate` 가 `stop < ref < tp1` 을 강제하므로 R1 은 구조적으로 위반 0 이다. 모드 분기 없이 전 새틀라이트 후보에 같은 검사를 건다(분기 0 이 단순하다).
- **R6 사유 코드.** `PLAN_SKIP_REASON` 에 `QUOTE_OUTSIDE_LINES: '현재가가 손절·익절선 밖'` 1개를 **`PLAN_REJECTED` 바로 뒤**에 선언한다(동률 정렬 순서). `screening.reasons`·`skipped` 에 자동으로 들어가고 실패 알림(`formatScreeningFailure`)·완료 알림의 `skipped` 수가 그대로 집계한다 — premarket 변경 0.
- **R7 잔여 위험(수용).** `build-plan` 과 `apply-plan` 의 시세 사이 드리프트(`STAGE_GAP_MS` 수 초)로 경계 근처 후보가 `apply-plan` 에서 여전히 전체 거부될 수 있다. ⛔ 여유폭(마진)을 지어내지 마라 — 수치 근거가 없고, 거부는 진입 0 방향이다. 빈도가 보이면 `CS-2`(사유 표시)가 근거를 만든다.

## 4. 불변식

- ⛔ `apply-plan` 가격 sanity 완화 금지 — 술어·문구·위치·전체 거부 동작 그대로(R2).
- ⛔ `BREAKOUT` 기준가(`triggerPrice`)·`minPrice`/`maxPrice = ref×1.01`·진입 창 §8.4 재개방 금지 — CS 는 선을 **하나도** 바꾸지 않고 후보를 뺄 뿐이다.
- ⛔ 파생 실패로 후보를 죽이지 마라(`G-D58`) — CS 의 제외 사유는 파생이 아니라 **최종 선 대 현재가**다.
- 정원·국면 상한·하락장 상수(2 · 20%)·`allocateCandidates`·`evaluateEntry` 무변경(`BY`·`CL`·`CN`).
- KIS 직접 호출 증가 0 — 비교 현재가는 `tryPlan`/코어 루프가 이미 받은 `q.price`(`quoteIsLive`·`priceIsSane` 통과분).

## 5. 비용 · 토큰 영향

- LLM: **+0회/일**(룰).
- KIS: 직접 **+0**. 간접 — 제외된 후보가 정원을 비워 다음 후보가 시세·재무를 타는 몫은 `CQ` 가 승인받은 축(2026-10-21 *"KIS 호출은 무과금이면 승인"*) 안이다. 파생을 재무 앞으로 옮겨 **산술 탈락 후보의 재무 조회는 오히려 준다**.

## 6. 변경 지점

| 파일 | 함수·위치 | 변경 |
|---|---|---|
| `scripts/build-plan.mjs` | 새 export `quoteLineViolations` | R1 |
| `scripts/build-plan.mjs` | `PLAN_SKIP_REASON` | R6 (`PLAN_REJECTED` 뒤) |
| `scripts/build-plan.mjs` | main 7-E `fillSatellites(...)` 의 `tryPlan` 콜백 | R3 (`applyDerivedLines` 이동 + CS 검사) |
| `scripts/build-plan.mjs` | main 7-C 코어 루프 | R4 |
| `scripts/apply-plan.mjs` | 가격 sanity 루프(741-748) · import 줄 | R2 |
| `scripts/test-gate.mjs` | 새 게이트 + 기존 계수 갱신 | §7 |
| `docs/ARCHITECTURE.md` | §4.2 `screening` 문단 끝 1문장 | *"룰 경로는 `apply-plan` 가격 sanity 와 같은 술어(`quoteLineViolations`)로 후보 단위 제외한다(`QUOTE_OUTSIDE_LINES` · `CS`) — 손으로 쓴 초안은 여전히 계획 전체 거부"* |

`trade-strategist` 프롬프트는 무변경(계획 계약 불변 · 마지막 게이트 동작 불변).

## 7. 게이트 (판정은 exit code 로만)

- **G-CS1 ★★ 값 — 술어 경계·문구.** ⓐ 관측 픽스처 2건: `010580`(SL 3935 · price 3780) → `[stopLoss]` 1건 · `396300`(TP1 11460 · price 11520) → `[takeProfit[0]]` 1건 ⓑ 경계: SL == price → 위반 · SL = price − 1틱 → 0 · TP1 == price → 위반 · TP1 = price + 1틱 → 0 ⓒ `takeProfit: []`(코어) → 익절 위반 0 ⓓ 둘 다 위반 → 2건 · 순서 `stopLoss` → `takeProfit[0]` ⓔ `text` 가 옛 `apply-plan` 문자열 리터럴과 **완전 일치**(게이트에 옛 문구를 리터럴로 둔다).
- **G-CS2 ★★ 값(e2e) — 후보 1건이 계획 전체를 죽이지 않는다.** `G-AV1 ⓕ` 의 fetch 스텁 하네스 재사용 · `STOCK_ROOT` 임시 · 전략 1개(BREAKOUT · 정원 2 · 국면 상한 2) · 후보 3건: ① 현재가 < SL(010580 형) ② 현재가 > TP1(396300 형) ③ 정상 → 초안 `candidates` = [③] · `screening.reasons` 에 `QUOTE_OUTSIDE_LINES` 2 · `STRATEGY_UNASSIGNED` 0 · 같은 스텁 시세로 `apply-plan --no-cash-check` **exit 0**. 대조군: ①·② 없이 ③만 → 같은 결과(정원 차감 누수 없음 · `CQ` 연동).
- **G-CS3 ★ 배선(소스).** ⓐ `fillSatellites(satelliteInputs` 콜백 본문에서 `applyDerivedLines(r.candidate` < `quoteLineViolations(dl.candidate, q.price)` < `getFundamentals(ticker)` 순서(구분자는 진짜 줄바꿈) ⓑ 코어 루프에 `quoteLineViolations(r.candidate, q.price)` 가 `planCoreCandidate(` 뒤 · `priced.push(r.candidate)` 앞 ⓒ `apply-plan.mjs` 가 `quoteLineViolations` 를 `./build-plan.mjs` 에서 import 하고 인라인 `stopLoss?.price >= q.price`·`takeProfit?.[0]?.price <= q.price` 가 0건 ⓓ `build-plan.mjs` 에서 같은 비교식이 `quoteLineViolations` 본문 밖에 0건.
- **G-CS4 ★★ 값 — 마지막 게이트 불변.** `STOCK_ROOT` 임시 · 손으로 쓴 초안(SL == 스텁 현재가 · 다른 후보 1건 정상) → `apply-plan` **exit 1** · stderr 에 `진입 즉시 청산 위험` · `plan-<오늘>.json` 미생성 · `consumedOnDate` 무기록. TP1 == 현재가 대칭 1건.
- **기존 게이트 갱신(성질 동일).** `G-AV1 ⓐ` pushSkip 호출 27 → **29** · `G-AV1 ⓑ` 키 19 → **20**(설명 문자열 포함) · `G-AV1 ⓖ` 코드 수 단언이 있으면 같이 · `derived:none` 을 재는 `G-D58` 계열 e2e(9877·9883·9901 부근)가 줄 순서에 의존하면 확인.
- **역주입(각각 exit 1 확인).** ① 새틀라이트 CS 검사 삭제 → G-CS2 · G-CS3ⓐ ② CS 검사를 `applyDerivedLines` 앞(`r.candidate`)으로 이동 → G-CS3ⓐ(ℹ️ 값 게이트는 못 잡는다 — R3 ℹ️ 의 동치 때문이며, 그래서 소스 순서 게이트가 소유한다) ③ 술어 `>=` → `>` → G-CS1ⓑ · G-CS4 ④ `apply-plan` 을 인라인으로 되돌리거나 문구 변경 → G-CS3ⓒ · G-CS1ⓔ ⑤ 코어 검사 삭제 → G-CS3ⓑ.
- 회귀: `node scripts/test-gate.mjs` — Linux 에서 ❌ 는 O-3 1건만 허용(CLAUDE.md 함정 절).

## 8. 비범위 · 분리

- **`CS-2`(분리 · 별도 후보) — 2단계 `apply-plan` 실패 알림에 거부 사유 요약.** 분리 사유: `runStage` 의 stderr 는 `inherit`(GUI 파이프가 화면 표시를 소유)라 사유를 받으려면 전 단계 공용 `runStage` 의 stdio 를 바꾸거나 `apply-plan` 에 새 출력 채널(stdout 마커)을 만들어야 하고, 2단계 알림은 `AV`·`BK`(본문 등급·`redactPaths`·`G-AV1 ⓚ`) 게이트 묶음이 소유한다 — S 크기 리스크 수정에 얹을 일이 아니다. CS-1 이 관측된 원인을 없애면 남는 것은 R7 드리프트·손 초안뿐이라 긴급도도 낮다. 착수 시 별도 스펙(텔레그램 4096 앞 남김·URL 비노출·`parse_mode` 금지 · `AK` 준수).
- `apply-plan` 이 `BREAKOUT` 을 현재가 대신 `triggerPrice` 로 재게 하는 변경 — **마지막 게이트 완화**라 열지 않는다(사용자 판정 2026-10-21 방향 2). 대가는 수용: 장중에 돌파 레벨에 도달했을 수도 있는 후보(010580 형)·창 안으로 되돌아올 수도 있는 후보(396300 형)를 그날 담지 않는다 — 단 현재도 이 후보들은 계획 전체와 함께 거부되고 있으므로 CS 는 순수 개선이다.
- 탈락 후보를 다른 전략으로 재배정하지 않는다(`CQ` §4 와 같다).
- 마진·허용오차 도입 없음(R7).

## 9. 배정

| 작업 | 담당 |
|---|---|
| R1~R6 구현 · G-CS1~4 · 기존 계수 갱신 · ARCHITECTURE 1문장 | `trading-engineer` |
| 리뷰(`money:`·`stoploss:`·`guess:` 축 · R2 바이트 동치 확인) | `code-reviewer` |
| 커밋(사용자 요청 시) | `git-release-manager` |

## 10. 검증 · 실물 확인

- 개발: `node scripts/test-gate.mjs`(G-CS1~4 ✅ · 역주입 5건 exit 1 기록) · 수동 `build-plan` 은 `STOCK_ROOT` 임시로(실제 계획 저장 금지 — CLAUDE.md 함정 절).
- 실물: 다음 거래일 2단계에서 `screening.reasons` 에 `QUOTE_OUTSIDE_LINES` 가 나온 날 → 그날 `apply-plan` exit 0 · 계획 후보 ≥ 1(또는 전부 제외면 실패 알림에 라벨 `현재가가 손절·익절선 밖`). 커밋할 때 🔬 실측 대장 ②(아무 거래일)에 행을 더한다 — `CN` ③ 재관측과 함께 본다.

> 면책: 본 문서는 모의투자 시스템의 설계 문서이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
