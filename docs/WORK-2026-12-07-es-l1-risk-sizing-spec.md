# 후보 `ES` — 주도주 L1 위험 기준(손절 거리) 사이징 · 스펙

> 상태: **구현 · 리뷰 통과(차단 0 · 3회차) · mini_pc 확인 실행 대기** (2026-12-07 승인 — Q1~Q3 권장안 · 리뷰 차단 1건 → R7 추가) · 근거: [EQ 연구 §17](archive/WORK-2026-12-01-eq-close-bet-study.md) R1l(두 구간 사전 기준 통과)
> 범위: **모의(`paper`)만** · KIS·LLM·DART 호출 증가 0(제0원칙 무관) · 단기 매매 몫·월간 보유 무변경
> 리스크 로직 변경이다 — 승인 전 구현 착수 금지 · 리뷰(`code-reviewer`) 차단 항목은 커밋 게이트

## 1. 무엇을 바꾸나 (한 줄)

L1(`leader-52w-weekly`) 계획 예산을 *기준자산 × 비중* 고정에서 **손절 거리에 반비례**로 바꾼다. 손절이 넓은(ATR 큰) 주도주는 덜 사고, 좁은 종목은 더 산다(종목당 20% 를 넘지 않는다).

## 2. 근거 요약 (EQ §17 · DS 러너 · 1억 · 보수)

| 총수익 / MDD | 2016-01~2023-10 | 2023-12~2026-11 (표본 밖) |
|---|---|---|
| 현행 | 5.75% / −20.22% | 32.71% / −13.37% |
| R1l | 11.73% / −19.70% | 34.48% / −9.75% |

- 평균 L1 노출은 늘지 않았다(2023-12~ 9.37% → 8.48%) — 효과는 손실 꼬리 축소다. 2023-12~ 일일손실 트립 2일 → 0일.
- 단기 몫 같은 변환(R1s)은 기각 — 단기 손절은 이미 명목 % 자리라 사실상 위험 균등이다. **그래서 L1 만 바꾼다.**
- ⚠️ 시뮬레이터는 예산을 **진입 시점**에 바꿨다. 운영은 **계획 단계**에서 바뀐다(아래 R5 가 이 차이를 재는 확인 실행이다).

## 3. 규칙

**R1 산식 (원천 1벌 · `engine/leaderL1.mjs`).**
- `d = (P − S) / P × 100` — `P` = 계획 매수 지정가 `entry.splits[0].price`(= `maxPrice` · 수량 산정 가격과 같다) · `S` = `stopLoss.price`(2×ATR 고정 손절). ⛔ 기준을 `ref`(시가)로 바꾸지 마라 — 백테스트가 잰 정의는 `P` 다.
- `m = min(L1_RISK_REF_PCT / d, MAX_POSITION_SIZE_PCT / positionSizePct)` · `L1_RISK_REF_PCT = 8.3`(상수 · 2016-01~2023-10 실행의 L1 `d` 중앙값 · EQ §17 이 소유).
- `budgetKRW = min(floor(기본 예산 × m), floor(baseEquityKRW × L1_RISK_CAP_PCT / 100))` · 기본 예산 = `oneShareBudget(…, P).budgetKRW`(백테스트 시뮬레이터와 같은 내림 순서) — 두 번째 항은 상한을 1원이라도 넘지 않게 하는 안전항이다.
- 1주 판정은 지금처럼 `floor(budgetKRW / P) ≥ 1` · 못 사면 `BUDGET_BELOW_ONE_SHARE`(기존 사유 · 맨 끝 순서 불변 · `G-CS` R6).

**R2 예산 산식의 원천.** `build-plan.mjs::oneShareBudget` 는 그대로(단기·월간 공용 · `G-CV2`). L1 은 `oneShareBudget` 결과(기본 예산)에 R1 배율을 곱하는 **`leaderRiskBudget(base, psp, P, S)`** 을 `leaderL1.mjs` 에 1벌 둔다 — `planLeaderCandidate`·`apply-plan` 대조·시뮬레이터가 이 함수만 부른다. ⛔ 사본 금지.

**R3 20% 상한(`AC`)과의 관계 — 변경 없음을 명시한다.**
- `position_size_pct > 20` 거부(`strategyFile.ts`·`apply-plan`)는 그대로다. 접지 않는다.
- 상한 20 은 `leaderL1.mjs::L1_RISK_CAP_PCT`(사이징 설계값 · Q1)로 둔다 — engine 은 scripts 를 import 하지 않고 `apply-plan` 은 최상위 CLI 라 import 할 수 없다. `AC` 상수의 사본이 아니며(이름이 다르고 `G-AC2` 의 2벌 계수에 들지 않는다) `G-ES1` 이 *L1_RISK_CAP_PCT ≤ apply-plan 상한* 을 잰다.
- R1 의 `min(…, 20/psp)` 는 **사용자 입력을 접는 것이 아니라 파생 배율의 정의역**이다(입력 비중은 그대로 저장·검증된다). 산식이 20% 를 넘는 값을 **만들지 않으므로** apply-plan 의 종목당 상한 검사(`perNameCapKRW`)는 계속 마지막 게이트로 남고, 그 검사에 걸리면 산식 버그다.
- ⛔ `perNameCapKRW` 검사를 L1 에서 면제하지 마라.

**R4 apply-plan 대조 (`leaderCandidateViolations` 확장).** L1 후보의 `budgetKRW` 를 `leaderRiskBudget(cp.baseEquityKRW, L1 비중, maxPrice, 재산출 손절)` 와 **정확 일치**로 잰다(⛔ 허용오차 · `Number()` 세탁 금지 — 손 초안이 L1 키로 20% 예산을 얻는 길을 닫는다 · `Y-6` 결). 현금 부족 축소(`apply-plan` 1049행 계열 `factor`)는 지금처럼 대조 **뒤**에 적용된다 — 대조는 축소 전 원본에 대해서만.

**R5 표시.** `rationale` 에 `· 위험 기준 ×{m 소수 2자리}(손절 거리 {d}%)` 를 덧붙인다. 텔레그램·GUI 는 계획 문구를 그대로 쓰므로 별도 변경 0. ⛔ 새 상태 필드를 만들지 마라(미러·DB 스키마 무변경).

**R7 계획 단계 현금 상한 (리뷰 차단 → 2026-12-07 사용자 결정).** `build-plan.mjs::allocateCandidates` 가 후보 합계를 **주문가능현금 × (1 − `CASH_RESERVE_RATIO`)** 로도 자른다(시장가 진입은 `MARKET_SLIPPAGE_RATIO` 여유를 얹어 센다 · apply-plan 현금 검증과 같은 식). 넘는 후보는 **통째로 제외**(`BUDGET_SHORT` · 축소 0) · 뒤의 작은 후보는 남은 현금으로 채택 · 재조정 매수(`rebalance`)는 apply-plan 순액 규칙 그대로 *max(0, Σ재조정 × 시장가 여유 − 매도 대금)* 을 **입력 순서와 무관하게 먼저** 예약하고 제외하지 않는다(부분 재조정 금지 · 그 순액만으로 현금을 넘는 날은 단기·L1 이 전부 빠지고, 남는 거부는 ES 이전부터 있던 재조정 축 경로다). 매도 대금 원천은 `engine/coreIndex.mjs::coreSellProceedsKRW` 1벌로 옮겼다(apply-plan 로컬 사본 제거). 미지정 = 상한 없음(옛 호출) · 비수치 = 0(fail-closed).
- 이유: 새틀라이트 상한(`regimeSatelliteCapKRW`)은 기준자산 기준이라 보유분·현금을 모른다 — L1 예산이 최대 2배가 되면 *합계 > 현금* 인 날 apply-plan 이 계획 **전체**를 거부(`PLAN_CAPITAL`·`CASH_SHORT`)해 그날 모든 전략의 신규 진입이 0 이 된다(경로는 ES 전에도 있었고 ES 가 빈도를 올린다).
- **모든 전략에 적용된다**(L1 한정 아님) — 효과는 "그날 전체 거부" 를 "우선순위 하위 후보 제외" 로 바꾸는 것뿐이다. 시뮬레이터도 같은 함수에 시가 전 현금을 넘긴다(운영과 같은 판정 · 확인 백테스트가 R7 을 포함해 잰다).
- 게이트 `G-ES5`(값·경계·시장가 여유·재조정 순액 예약(순서 무관)·리뷰 검산 사례·매도 대금 원천 1벌·미지정·비수치·배선·역주입 2종) · `G-AV1` pushSkip 계수 47 → 48.

**R6 비범위.** 단기 매매 몫 · 월간 보유 · `settings`·`strategies` 키 집합 · DB·미러 · 데몬 진입 판정(`evaluateEntry`) · 손절선 산식(2×ATR) · L1 선발·교체 규칙. 상수를 설정값으로 올리는 것은 이 스펙이 하지 않는다(올리면 GUI·DB·시딩·`ensureLocalSeed` 백필이 따라온다).

## 4. 검증 (커밋 조건)

- ✅ **값 게이트(`G-ES1`)** — `leaderRiskBudget`: `d = 8.3` → 기본 예산 그대로 · `d = 16.6` → 절반 · `d = 2` → 20% 상한 · 상한 값 = `floor(base×20/100)` 을 넘지 않음(내림 경계 픽스처) · `P ≤ S`·비유한값 → 후보 거부(지어내지 않는다).
- ✅ **배선 게이트(`G-ES2`)** — `planLeaderCandidate`·`apply-plan` L1 대조가 `leaderRiskBudget`(·`leaderBudgetViolation`) 1벌만 · 대조가 현금 축소 factor 앞 · `oneShareBudget` 본문 무변경. 시뮬레이터는 `planLeaderCandidate` 를 그대로 부르므로 별도 배선이 없다(그래서 DS 러너 `--sizing r1·r1l` 은 이중 배율이라 폐지했다 · 재현은 `1975e88`).
- ✅ **역주입** — `G-ES1` 안: ① 배율 제거 ② 배율 상한 제거 ③ 1주 판정을 기본 예산으로 · `G-ES4` 안: apply-plan 대조 push 생략 → 각각 잡는다(대조군 먼저 · exit code).
- ✅ **apply-plan 임시 `STOCK_ROOT`(`G-ES4`)** — 정상 L1 계획 통과 · `budgetKRW` ±1원 · 현행 산식 예산 = exit 1. 기존 `G-L1-7` 의 L1 예산 기대값은 위험 기준 값(16,225,161)으로 바꿨다.
- **확인 백테스트(🖧 mini_pc · 구현 후)** — 구현이 시뮬레이터의 `planLeaderCandidate`·`allocateCandidates` 로 들어가므로 `--sizing` 없는 현행 실행이 곧 "계획 단계 사이징" 이다. 두 구간 실행이 **R1l 과 같은 방향**(두 구간 보수 *총수익 ≥ 구현 전 현행 ∧ MDD 악화 ≤ 1%p*)이어야 종결한다. 아니면 계획 단계 차이(노출·현금 축소)가 효과를 지운 것 → 되돌린다.
- `npm --prefix gui run build:main`·`build:renderer` · test-gate 기준선(Linux O-3 1건만 ❌).

## 5. 배정

| 단계 | 담당 | 산출 |
|---|---|---|
| 승인 | 사용자 | 아래 Q1~Q3 |
| 구현 | `trading-engineer` | `leaderL1.mjs`(산식·대조) · `build-plan.mjs` 배선 · 시뮬레이터 배선 · 게이트 4건 |
| 리뷰 | `code-reviewer` | `money:`·`guess:`·`bug:` 축 중점(예산 상한·내림·대조 정확 일치) |
| 확인 | 사용자(mini_pc) | 두 구간 DS 실행 → EQ §17 에 결과 |
| 종결 | — | 스펙 → `archive/` · STATUS 이력 |

## 6. 사용자 판단 (Q) — 2026-12-07 권장안 승인

- **Q1 상한 → 종목당 20%** — 배율 상한을 종목당 20%(현재 안 · 백테스트 그대로)로 둘지, 더 보수적으로 *기본 예산의 1.5배*로 둘지. 백테스트는 20% 상한(L1 비중 10% → 최대 2배 · 상한 도달 2~3건)으로 쟀다. 1.5배는 미검증 변형이다.
- **Q2 상수 vs 설정 → 코드 상수** — `L1_RISK_REF_PCT = 8.3` 을 코드 상수로 둔다(권장 · 스키마 변경 0). 설정값으로 올리면 GUI·DB·시딩이 따라온다.
- **Q3 재보정 → 120거래일 재판단에 포함** — 상수는 2016~23 표본에서 정했다. 120거래일 재판단(EQ §5 ⏰)에 L1 `d` 중앙값 재측정을 함께 넣을지(넣어도 상수 변경은 별도 커밋 · 사용자 승인).

*투자 자문 아님 · 모의투자·백테스트 성과는 실거래를 보장하지 않는다.*
