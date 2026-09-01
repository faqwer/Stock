# 스펙 ④ — 다전략 구조 (`settings` 복수화 · 후보당 전략 배정 · 진입 당시 전략 유지 · GUI 전략 편집 · **rollover 전략 보존**)

**상태:** `5회차 리뷰 반환 · 6회차 개정 대기` — 5회차 리뷰 결과 (2026-09-01 · `code-reviewer`): **차단 3건 · 권고 5건 · 승인 불가**. 차단 수렴 처음으로 감소 방향 (4회차 14 → 5회차 3). 남은 3건은 전부 스펙 문서만 손보면 되는 얇은 개정. 5회차 리뷰 원문은 §19 · 4회차 리뷰 원문은 §18 (둘 다 보존). ②·③ 은 구현·리뷰·아카이브 완료 상태에서 착수.
**담당:** `trading-planner` (스펙) · `trading-engineer` (엔진 + rollover) · `dashboard-designer` (GUI) · `code-reviewer` (리뷰)
**성격:** 스키마 + 리스크 로직 + GUI + **rollover 재배치 규약** (워크플로우 D)
**5단계 트랙:** ①=지표 · ②=자금 · ③=월간 · **④=다전략 구조 + rollover 전략 보존** · ⑤=일간

## 개정 규율 (4회차 신설)

**인용 함수·라인번호·상수값은 grep 매치 후에 심는다.** 3회차가 `sendKakao` (실제 `sendText`) · `L286` (실제 `L319`) · `take_profit_1_pct=0` (실제 CHECK `>0`) 등을 실측 없이 심어 파생 결함 6건이 남았다. 이번 개정부터는 스펙에 등장하는 모든 코드 인용을 개정 착수 시 grep 으로 확증한다 (근거 로그: 각 D 항목 실측 인용문).

## 개정 이력

- **5회차 (2026-09-01 · planner)** — `code-reviewer` 4회차 반환 (차단 14건 · 권고 6건 · 승인 불가) 반영. 이번 개정은 **② · ③ 구현 완료 후 실측** 상태에서 착수 (`grep -rn "capitalPlan" engine/ scripts/` 매치 존재 · `rollover-lines.mjs:207` 코어 선행 가드 실존 확인). **사용자 결정 (2026-08-31): rollover 전략 보존을 ④ 범위에 편입** (R-3).
  - **X1** — §7.2 **전면 재작성** (D4 순환 해소). 3회차·4회차가 "종목 단위 순회 → 첫 통과 전략" 을 반복 지시했으나 `evaluateEntry` 가 요구하는 `entry.splits[0]`·`minPrice`·`maxPrice`·`budgetKRW` 자체가 "배정된 전략 파라미터로 계산" 되는 순환이라 실행 불가. 5회차는 **전략 배정을 `evaluateEntry` 에서 분리** — 배정은 순수 술어 `matchesStrategy(candidate, strategy)` (전략 사전 필터: `allowed_regimes` · 코어 상수 배제만) 로 하고, embedded 값 계산 (§7.2 절차 5) 은 배정 확정 후 `planCandidate` 가 소유한다. **`evaluateEntry` 는 tick 시점 진입 게이트 (전략 무관)** 로 그대로 두고 시그니처 확장 (§6.5) 을 취소한다. B-1·B-2·B-3 (포트폴리오 게이트 이중) 이 함께 해소.
  - **X2** — §7.2 호가단위 방향 정정 (B-4). 스펙 `round()` → 실측 `build-plan.mjs:237~239` `floorToTick(손절) · ceilToTick(익절)` 로 통일. `round` 로 쓰면 손절이 한 틱 위·익절이 한 틱 아래에 놓여 진입 즉시 체결 방향으로 밀린다.
  - **X3** — §7.2 `take_profit_2_pct` null 처리 (B-5). 코어 상수 `take_profit_2_pct = null` 이 apply-plan (`sellPctOfPosition` 합계 100 요구) 을 거부시키는 문제. **tp2 는 새틀라이트 전략에서 필수 · 코어 후보는 tp2 자체가 없다** (기존 `build-plan.mjs::planCoreCandidate` 흐름 유지 · 코어는 `takeProfit` 배열이 비어 있음). ④ 시딩 상수도 `take_profit_2_pct: 0.01` 로 잠근다 (실질 미소비 · 스키마 CHECK 통과용).
  - **X4** — §7.2 정렬 규약 정정 (B-6). "conviction 순서 정렬" 이 실측 `build-plan.mjs:291` `conviction: 'MEDIUM'` 하드코딩과 어긋난다. **"입력 순서 = 배정 순서"** 로 다시 쓰고 §6.2 초과 처리 절차도 통일 (스크리너 입력 순서 · 재정렬 없음).
  - **X5** — §8.3 D6 **fail-closed 정정** (B-10). `?? 0` fail-open 을 제거. ② 구현이 이미 있으므로 `plan.capitalPlan.coreBudgetKRW`·`satelliteBudgetKRW` 를 **필수 필드로 잠근다** — 부재 시 exit 1. 값을 조작해야만 검증이 도달하는 vacuous 상태를 해소.
  - **X6** — §3.3 CHECK 정정 (B-14). `array_length(x, 1) >= 1` 은 빈 배열에서 NULL → CHECK 통과. **`coalesce(array_length(x, 1), 0) >= 1`** 로 잠근다 (3벌 전부).
  - **X7** — §7 시딩 조항 (B-8). `core-monthly-factor` 를 `0016` 마이그레이션에만 시딩하면 `apply-plan.mjs §8.2` FK 가 읽는 **로컬 `state/strategies.json`** 은 비어 있다. 실측 (`engine/mirror/index.mjs` · `map.mjs`) 미러는 push 전용 · `.select(` 0건. **`scripts/seed-strategies.mjs::STRATEGIES` 상수에도 시딩** 조항 신설 (§14 배정표에 명시).
  - **X8** — §11 (신설) **rollover 전략 보존 규약** (B-9 · R-3 · 사용자 결정으로 ④ 범위 편입). 실측 (`scripts/rollover-lines.mjs:207~215`) 코어 선행 가드는 ③ 이 이미 넣었음 · **새틀라이트 쪽만 ④ 소유**. `positions[].strategy_key` 로 `strategies[key]` 조회 → 그 전략의 `stop_loss_pct`·`take_profit_1_pct`·`trailing_stop_pct` 로 재계산. 손절선 **상향만 허용·하향 금지** (운영규칙 2) 그대로. `strategy_key` 부재 (옛 포지션) · strategies 조회 실패 시 fail-safe 승계 (기존 국면값 유지 + 경고 로그).
  - **X9** — §12 불변식 18 신설 — **rollover 재배치는 진입 당시 `strategy_key` 를 원천으로 삼는다** (SystemDesign §5.2.1 의 rollover 축 실현 메커니즘). 이 축이 없으면 §5.2.1 이 하루 만에 깨진다 (B-9 재발 방지).
  - **X10** — §6.5 `evaluateEntry` 시그니처 확장 **취소** (X1 부수 · 순환 원인). 4회차 §6.5 의 5번째 인자 `candidateStrategyParams` 는 §7.2 순환의 발단이었다. `evaluateEntry` 는 §7.2 배정 결과 (`c.stopLoss`·`c.takeProfit`·`c.budgetKRW` embedded 값) 만 소비하며 시그니처 4인자 그대로 유지. 이렇게 하면 §6.5 는 삭제 대신 "시그니처 변경 없음" 으로 남고, `daemon.mjs:622` (§7.4) 도 `resolveParamsForCandidate` 를 부르지 않는다. §7.4 도 함께 취소.
  - **B-7·B-11·B-12·B-13 실측 결과** — 스펙 표현만 어긋난 조항으로 확인 (§18.2 인용 지점에 코드 실측 주석 추가):
    - **B-7** (`plan.capitalPlan` 부재로 TypeError) → ② 구현 완료로 자동 해소 · 스펙 인용 표현 유지
    - **B-11·B-12** (fallback try/catch·`maxPositions:0` 부재) → 실측 `engine/daemon.mjs:428~432` 이미 try/catch · `paramsFor('DOWNTREND')` = `{ maxPositions: 0, allowNewEntry: false, ...}` 정합. 스펙은 이 두 정합을 인용 정확도 축 (개정 규율 1) 으로 명시만 강화.
    - **B-13** (apply-plan `plan.candidates.reduce` 무가드) → 실측 `apply-plan.mjs:80·588·643` 이미 `plan.candidates?.length ?? 0` 옵셔널 가드. 스펙 §8.3 예시 코드도 이 패턴을 따라 개정.
  - **권고 6건 처리** — R-1 (P3 wrapper warning 승계 되돌림 · 소비자 0건 실측) · R-2 (§10.4 D5 정당화 근거만 정정) · R-3 (§11 신설 · X8) · R-4 (§4.1 실재하지 않는 필드 예시 삭제) · R-5 (§3.1 default 통일) · R-6 (§9.1 라벨 문구 고정 · 총계 정정)
- **4회차 (2026-08-30 · planner)** — `code-reviewer` 3회차 반환 (차단 6건 · 권고 4건 · 승인 불가) 반영. 개정 규율 (인용 = grep 매치) 신설. 3회차가 방향은 옳게 잡았으나 실측 부재로 파생 결함이 남았다:
  - **D1** — §3.3 §7 (L322~324) 코어 상수 시딩 CHECK 위반 정정. 실측 (`0006_strategies_and_settings.sql:48·50`): `take_profit_1_pct > 0` · `trailing_stop_pct > 0` CHECK 존재 → 시딩값 `0` 은 마이그레이션 실행 즉시 exit → apply-plan §8.2 FK 검증에서 코어 후보 전부 exit 1. **(a) 안 채택** — 극소 양수 `0.01` 시딩 (스키마 안정 · 코어는 embedded 값 우선이라 실질 소비 없음 · §1.5 §3.3 주석에 실질 미소비 명시). (b) 안 (0006 CHECK 완화) 반려 사유: 규모 크고 다른 소비자 위험.
  - **D2** — §12 불변식 5 잔재 정정. 3회차 D3 가 `plan.baseEquityKRW` (탑레벨) → `plan.capitalPlan.baseEquityKRW` 로 §6.2 §8.3 §14 통일했으나 §12 불변식 5 (L1146) 한 곳만 놓침. **한 줄 정정** — 불변식 5 를 `plan.capitalPlan.baseEquityKRW` 로 통일.
  - **D3** — §6.1 (L570) `sendKakao` 미존재 정정. 실측 (`engine/notify/kakao.mjs`): `sendKakao` export **없음** · `sendText` 만 export (L123). 데몬 실측 (`engine/daemon.mjs:175`): `const notifySafe = (msg) => sendText(msg).catch(...)`. **정정:** `notifyKakaoBlock` wrapper 가 감싸는 대상 함수를 `sendText` 로 정정 · `notifySafe` 패턴과 정합 표기.
  - **D4** — §7.2 (L730~737) 우선순위 배타 절차 embedded 계산 순서 모호 정정. 전략별 파라미터 (`stop_loss_pct` 등) 가 다르면 후보 embedded 값 (`stopLoss`·`takeProfit`) 도 전략마다 달라져야 하는데 어느 전략 파라미터로 embedded 를 심을지 3회차 스펙이 정의 안 함. **절차 재작성** (§7.2): 종목당 순회 · 우선순위 순서로 각 전략 시도 (`evaluateEntry(candidate, strategy)`) · 첫 통과 전략의 파라미터로 embedded 값 계산 (`stopLoss = entryPrice × (1 - strategy.stop_loss_pct/100)` 등) · 그 전략의 `strategyKey` 를 `candidate.strategyKey` 에 심음. `build-plan.mjs::planCandidate` 확장 대상 · §14 배정표 명시.
  - **D5** — §5.2 (L500~508) `resolveActiveStrategies` 절차 6 코어 상수 필터 부재 정정. `validateMapping` 뚫리거나 수동 SQL 로 새틀라이트 배열에 `core-monthly-factor` 상수 유입 시 새틀라이트 후보가 코어 상수 (stop -8%) 로 태그돼 진입 → SystemDesign §5.2.1 유지 규약 회복 어려움. **절차 6 에 코어 상수 필터 추가:** `if (key === 'core-monthly-factor') { warnings.push('새틀라이트 배열에 코어 상수 유입 · 제외'); continue }` — 이중 방어 축 (`validateMapping` + `resolveActiveStrategies` 필터).
  - **D6** — §8.3 (L606~616) ② §647 · §684 부등식 검증 미배정 정정. ② 잠근 부등식 (`coreBudgetKRW + satelliteBudgetKRW ≤ baseEquityKRW ± 1` · `Σ candidates[].budgetKRW ≤ baseEquityKRW ± 1`) 이 ② 아카이브 §620 에서 "실구현 없음" 명시. ④ 가 `baseEquityKRW` 실구현 이행하는 이상 부등식 검증도 함께 이행해야 정합 (② 재개정 아님 · ② 잠근 계약의 ④ 실구현). `push('capitalPlan.baseEquityKRW', 'coreBudgetKRW + satelliteBudgetKRW > baseEquityKRW ± 1')` 등 apply-plan §8.3 신설 조항 · G-N 표에 검증 시나리오 추가.
  - **P1** — §6.1 (L572) 라인번호 오기 정정. 실측 (`engine/risk.mjs`): `evaluateEntry` 정의 **L318** · `!allowNewEntry` 검사 **L319**. 3회차 스펙 `L286` 오기 → **`L319`** 로 정정. 문서 정확성 축 (개정 규율 신설 근거).
  - **P2** — §6.2 5% 임계 관측 축 실효 부족 정정. 로그만 있어 사용자 도달 축 없음 · 임계값 자의적. **(b) 안 채택** — 카톡 rate limit 하루 1회로 승격 (build-plan 계산 오류를 데몬 기동 시 catch 할 유일한 축이다). (a) 안 (삭제) 반려 사유: 관측 축 자체 취소 시 세 원천 확산 감지 경로 없음.
  - **P3** — §5.1 (L485) 옛 `resolveActiveStrategy` wrapper `warning` 손실 정정. `list[0]` 만 감싸고 배제된 전략들의 warning 을 잃음. 소비자 daemon L419·L1412·L1444 가 warning 로그 축 사용 중 → 정보 손실. **정정:** `warnings` 배열 첫 원소를 wrapper 반환에 승계 (`warning: r.warnings[0] ?? null`).
  - **P4** — §6.1 (L549) `_list` 필드 소비자 0건 삭제. 실측 grep: 스펙 문서 안에서만 매치 (`engine/`·`scripts/`·`gui/` 매치 0). "하위호환 필드" 주석뿐 어떤 옛 코드 대상인지 미명시 · 소비자 없으면 삭제 (안전장치 아니므로 shrink 대상). §6.1 fallback 반환 객체에서 `_list: []` 제거 · G-N6b 시나리오에서 `_list === []` 검증 제거.
- **3회차 (2026-08-30 · planner)** — `code-reviewer` 2회차 반환 (차단 7건 · 권고 2건 · 승인 불가) 반영. 이번 개정은 **② · ③ 아카이브 계약과의 정합 회복**이 핵심. 사용자와 방향 결정 완료 — **(a) ④ 가 ③ 계약을 수용** 채택:
  - **D1** — §6.1·§12 불변식 7 fallback 안전 방향 정정. `regimeMaxPositions: Infinity`·`regimeExposurePct: 100` → **`regimeMaxPositions: 0`·`regimeExposurePct: 0`** (fail-closed 정합). §5.3 · §6.1 카톡 경보 · fallback 원인 로그 명시. 2회차 C4 반영 방향 오답 정정.
  - **D2** — §6.2·§8.3 `baseEquityKRW` 세 원천 (build-plan · apply-plan · daemon) 확산 해소. 실측 (2026-08-30 · `engine/daemon.mjs:1305~1336` `establishBaseEquity`) 확인: 데몬이 이미 `orderableCash + Σ 보유가치` 를 계산해 `state/daily-risk-YYYY-MM-DD.json` 에 저장한다. **원천은 `build-plan.mjs::planCandidate` 지역변수 하나** — 계획 파일 저장 필드 이름은 D3 로 정정 · apply-plan 재계산 축은 **비교가 아니라 재산정** 으로 축소 (5% 괴리 검증 → **필드 존재·값 sanity 만**).
  - **D3** — §6.2·§8.3·§12 불변식 5·§14 배정표 **필드 이름 정정**. ② 아카이브 §354 (`docs/WORK-2026-08-26-strategy-engine-02-capital-structure.md:354`) 가 `plan.capitalPlan.baseEquityKRW` 를 잠갔음 — 2회차 C5 가 신설한 `plan.baseEquityKRW` (탑레벨) 는 명명 충돌. **탑레벨 신설 취소 · ② 잠금 필드 `plan.capitalPlan.baseEquityKRW` 그대로 채움** (② 는 문서로만 잠갔고 실구현이 없다 · ④ 가 실구현 이행).
  - **D4** — §8.3 예시 코드 미존재 함수 인용 정정. 실측 (`scripts/apply-plan.mjs`): `sumHoldingsValue`·`orderableCashFromKIS` 함수 없음. `engine/state.mjs::loadPositions` 도 없음 (`positionsPath` 만 존재). `getOrderableCash()` 만 실존. 예시 코드를 실존 함수명으로 정정 · **미존재 함수는 신설 조항으로 명시**.
  - **D5·D6** — **§1.5·§7.2·§7.3·§10.3·§12 불변식 17 재작성.** ③ 아카이브 §229·§232·§293·§315·§1023 이 `strategyKey === 'core-monthly-factor'` 상수 고정 계약을 잠갔음. 2회차 스펙은 GUI 에서 코어 전략을 사용자가 지정하고 ③ 이 배열 첫 원소를 심는다고 재정의 — **③ 계약 정면 위반**. (a) 안 채택: `settings.<regime>_strategy_keys` 배열을 **새틀라이트 후보 전략 우선순위 목록** 으로 재정의 · 코어 후보 `strategyKey` 는 ③ 소유 상수 `'core-monthly-factor'` 로 고정 · ④ 는 통과만. **④ 마이그레이션 `0016` (원래 `0015` · ② 가 점유해 밀림) 에 `core-monthly-factor` strategies 테이블 시딩 추가** (실측: 0006 이 시딩한 3전략에 이 상수 없음 · ④ 가 안 넣으면 apply-plan §8.2 FK 검증에서 코어 후보 전부 차단). GUI 는 새틀라이트 배열 편집 UI 만 제공 · 코어 지정 UI 는 만들지 않는다.
  - **D7** — §6.2·§8.3 국면 노출 상한 검증 순서 명시. 실측 (`apply-plan.mjs:277` `for c of plan.candidates c.budgetKRW = floor(c.budgetKRW × factor)`): 주문가능현금 부족 시 예산 비례 축소가 있다. **축소 전 검증 채택** — 원 계획이 상한 안이어야 하는 것이 사용자 의도의 계획 자체를 검증하는 자연 규약. 축소 후는 항상 더 작으므로 재검증 불필요.
  - **P1** — §6.1 fallback 주석 축소 (D1 이 0 채택으로 정정하면 Infinity 정당화 주석 20줄이 통째로 무의미해짐).
  - **P2** — §10.4 배열 요소 검증 3중 경로 유지 (2회차 답변 그대로 · GUI 저장 시점 축이 없으면 사용자 경험이 깨진다).
- **2회차 (2026-08-30 · planner)** — `code-reviewer` 1회차 반환 (차단 6건 · 권고 5건) 반영:
  - **C1** — 마이그레이션 번호 `0012` → **`0015`** (실측 재확인: `0014_market_pulse_intraday.sql` 까지 존재)
  - **C2** — §10.4 `validateMapping` 시그니처 복원 (`input, strategies` 2인자 유지 · 배열 원소별 `strategies[k]` 존재 검증)
  - **C3** — §8.2 `strategies` 로드 실패 fail-open 을 **fail-closed** 로 변경 (`apply-plan` exit 1 · 저장 안 함)
  - **C4** — §6.1 `paramsFor` fallback shape 에 `regimeMaxPositions` · `regimeExposurePct` 강제 주입 (fallback 시 상한 없음 = `Infinity` · `100`)
  - **C5** — §6.2 `baseEquityKRW` 원천을 **④ 가 계산** ((b) 안 채택 · `orderableCash + Σ 보유가치` · `plan.cashKRW` 폴백 제거) · 계획 파일에 `plan.baseEquityKRW` 필드 신설
  - **C6** — §6.4 `strictestOf` 경로 불변식 명시 · §7.5 `c.strategyKey === undefined` 도달 불가 근거 명시
  - **R1** — §7.3 코어 `strategyKey` 소유권을 **③ ↔ ④ 인터페이스 조항** 으로 신설 (§1.5)
  - **R2** — §9.1 하트비트 `activeStrategyKey = list[0]?.key` 의 해석 축 명시
  - **R5** — §15.1 G-N1~G-N15 표에 검증 방식 열 (unit/scenario/sql) 추가
  - R3 · R4 는 지적 아님 (현행 유지)
- **1회차 (2026-08-30 · planner)** — 초안 작성 · 리뷰 반환 (차단 6건 · 권고 5건 · 승인 불가)

## 근거 · 선행 스펙

- [`WORK-2026-08-26-strategy-catalog-review.md`](WORK-2026-08-26-strategy-catalog-review.md) §6 (5단계 트랙 분해) · §B-3 (다전략 병행 확정 · 국면당 사용자 복수 선택)
- [`docs/WORK-2026-08-26-strategy-engine-02-capital-structure.md`](archive/WORK-2026-08-26-strategy-engine-02-capital-structure.md) — ② 승인 완료 · **인터페이스 계약 6조항** (§11-D-1·§11-D-2·§11-D-3·§11-D-4·§11-D-0·§12)
- [`docs/WORK-2026-08-30-strategy-engine-03-monthly-track.md`](archive/WORK-2026-08-30-strategy-engine-03-monthly-track.md) — ③ 승인 완료 · **④가 잠글 대상**: 트리거·warnings·`holdingDays` 코어 예외의 다전략 확장 지점
- [`docs/SystemDesign.md`](SystemDesign.md) **§5.2.1** — 진입 당시 전략 유지 (2026-08-10 사용자 결정 · 재추론 금지)
- `CLAUDE.md` 확정 결정 — **"GUI 는 웹의 상위집합"** (2026-08-25) · **전략 선택·편집은 GUI 전용** (2026-08-18 재확인)

## 이번 스펙의 범위 (§6 표 · 성격: 스키마 + GUI)

1. `settings` 스키마 복수화 (`<regime>_strategy_key` 3벌 → **배열 컬럼 3벌 + 국면 상한 컬럼 3벌 + 국면 노출 상한 컬럼 3벌**)
2. `resolveActiveStrategy` 복수화 (단일 반환 → 활성 전략 목록)
3. 후보당 전략 배정 규약 (`plan.candidates[].strategyKey` — ④ 가 새로 정의) · `apply-plan.mjs` 검증 확장
4. `positions[].strategy_key` 소비 규약 (진입 시점 확정 · 이후 불변 · SystemDesign §5.2.1 실현 메커니즘)
5. GUI 전용 전략 복수 선택 화면 (`운용 원칙 · 전략 관리` 탭 안 · 웹에 만들지 않음)
6. `currentRegimeParams` 원천 변경 (`paramsFor` fallback → `settings.<regime>_strategy_keys` 목록)

## 이번 스펙이 손대지 않는 것 (배정 없음)

- `capitalPlan.forcedRebalance` — **③ 월간 축 소유.** ④ 가 건드리지 않는다.
- 트리거 판정 로직 (`isMonthlyTriggerDay`) — ③ 소유
- 팩터 스코어링·마스터 파일·아카이빙 — ③ 소유
- `capitalBucket` 컬럼 자체 — ② 소유 · ③ 이 소비 (④ 는 `strategyKey` 배정 후 `capitalBucket` 을 **참고**하지만 컬럼을 정의하지 않는다)
- ⑤ 일간 전략의 진입·청산 로직 — ⑤ 소유
- LLM 호출 증가 — 0 (모든 배정은 결정론적 룰)

---

## 0. 결정 사다리 (기획자 판단)

**Q1: 이게 만들어질 필요가 있나?** — YES.
- 원문 카탈로그 §4-2단계가 "다전략 병행" 을 명시하고 사용자가 2026-08-26 에 채택했다.
- 다전략 없이 ⑤ 일간 전략을 착수하면 국면당 전략 1개 강제라 일간 전략 8종 중 1종만 태울 수 있다.
- 아카이빙 (③) 은 이미 시작됐고, 다전략 활성 없이는 팩터가 뽑은 종목이 코어 밖 전략으로 배정될 자리가 없다.

**Q2: 왜 지금인가?** — ② (자금 구조) · ③ (월간 축) 이 인터페이스를 잠갔다. ④ 가 그 위에 얹는다:
- ② §11-D-4 `warnings[]` code 화이트리스트 — ④ 가 새 code 를 추가하면 스펙 개정 대상
- ③ §7 트리거 판정 · ③ §8 `holdingDays` 코어 예외 — ④ 가 다전략 확장 시 준수
- ⑤ 일간 전략은 다전략 구조 위에서만 의미가 있다 (한 국면에 8종을 동시 태우는 것이 원문의 목적)

**Q3: 하지 않을 것은?** (사다리 1번 YAGNI)
- ~~전략 순위·점수 시스템~~ → 배제. 사용자가 GUI 에서 **순서** 를 정한다 (배열 순서 = 우선순위). 점수는 관측 후 도입.
- ~~전략 자동 선택 (국면 자동 매핑)~~ → 배제. `settings` 는 사용자가 명시 편집. 자동 매핑은 사용자 편집을 덮는 위험.
- ~~전략별 슬리피지·수수료 파라미터~~ → 배제. 현재 엔진에 슬리피지 파라미터 자리가 없다.
- ~~웹 편집 화면~~ → 배제. CLAUDE.md 확정 결정 (2026-08-18 재확인).

---

## 1. 인터페이스 계약 (③ 이 잠근 조항 · ④ 가 준수)

### 1.1 `capitalPlan.forcedRebalance` — ④ 는 읽지도 쓰지도 않는다

③ §4.1 · §7.4 가 소유한다. ④ 는 이 필드의 **존재를 알 뿐** 값에 반응하지 않는다.
- `build-plan.mjs` 의 `maybeMonthlyCoreRefresh()` (③ §7.2) 는 ④ 이전에 실행된다.
- ④ 가 소비하는 시점의 `plan.capitalPlan` 은 이미 확정 상태 — ④ 는 `candidates[]` 배열만 편집한다.

### 1.2 `warnings[]` code 화이트리스트 — ④ 가 신규 추가 시 스펙 개정 (② §11-D-4 준수)

④ 가 추가하는 code 는 **없다** (초안 시점).
- 다전략 로직이 발생시키는 실패는 기존 `SETTINGS_UNSET` (② 소유) 로 커버된다.
- 새 code 필요 시 이 스펙을 개정하고 ② §4.3-D 화이트리스트를 확장한다.

### 1.3 `holdingDays > 5` 룰 코어 예외 — ④ 는 확장하지 않는다

③ §8 이 소유한다. ④ 는 `capitalBucket === 'core'` 예외를 그대로 유지한다.
- 다전략에서 **새틀라이트 안에서 여러 전략이 공존해도** `holdingDays > 5` 룰은 새틀라이트 전 포지션에 그대로 적용된다.
- 전략별 `holdingDays` 예외를 도입하려면 별도 스펙 (리스크 로직 변경).

### 1.4 `pricePerTicker` 조회 규약 — ④ 는 확장 대상이 아니다

② §11-B-1 이 소유한다. ④ 는 `apply-plan` 검증에 이 규약을 준수하는 신규 필드를 요구하지 않는다.

### 1.5 코어 후보의 `strategyKey` 소유권 — ③ ↔ ④ 인터페이스 조항 (3회차 D5·D6 정정 · (a) 안 채택)

**③ 이 상수를 심는다 · ④ 는 통과시킨다 · ④ 는 상수를 `strategies` 테이블에 시딩한다.**

**③ 아카이브 잠금 계약 (실측):**
- [`docs/WORK-2026-08-30-strategy-engine-03-monthly-track.md:229`](archive/WORK-2026-08-30-strategy-engine-03-monthly-track.md) *"③ 마감 시점 코어는 **단일 로직** (팩터 상위 N) 이라 전략 키가 필요 없다. 계획의 `candidates[i].strategyKey` 에는 별도 상수 `'core-monthly-factor'` 를 채워 두면 ④ 가 그 자리를 다전략으로 확장할 수 있다."*
- 같은 문서 §232 *"계약: ③ 이 만드는 계획의 코어 후보는 `strategyKey === 'core-monthly-factor'` 로 고정 (§4.3)."*
- 같은 문서 §293 예시 JSON — `"strategyKey": "core-monthly-factor"` 명시
- 같은 문서 §315 *"`strategyKey === 'core-monthly-factor'` 고정. ④ 가 다전략을 열면 이 상수의 소비 규약이 바뀐다."*
- 같은 문서 §1023 *"④ 를 기다려 다전략으로 만들면 되지 않나?" 에 답: ② §4.3 이 `strategyKey` 를 필수로 요구한다 · ③ 마감 시점에도 값이 있어야 한다.*

**규약:**
- 코어 편성 (`capitalBucket === 'core'`) 은 ③ `maybeMonthlyCoreRefresh()` (③ §7.2) 안에서 팩터 스코어링 결과에 대해 실행된다. 이 시점에 각 코어 후보에 **`strategyKey === 'core-monthly-factor'` 고정 상수** 가 심긴다 (③ 소유 상수 · 사용자 GUI 편집 대상 아님).
- ④ 가 소비하는 시점 (`build-plan.mjs` 후보 편성 · §7.2) 의 `capitalBucket === 'core'` 인 후보는 이미 이 상수가 채워져 있다 — ④ 는 **재배정하지 않고 그대로 통과시킨다** (우선순위 배타 규약이 코어를 건드리지 않도록 §7.2 절차 1 앞에서 `capitalBucket === 'core'` 후보를 분리).
- 검증 축 (`apply-plan` §8.2) 은 코어/새틀라이트 구분 없이 모든 후보의 `strategyKey` FK 를 검증한다 — ③ 이 잘못된 상수를 심으면 ④ 의 apply-plan 이 잡는다.

**④ 가 `strategies` 테이블에 상수 시딩 (D5·D6 신설 · 실측 근거):**

실측 (`supabase/migrations/0006_strategies_and_settings.sql:104~117`): 0006 이 시딩한 3전략은 `default-uptrend`·`default-sideways`·`default-correction` 뿐이다. `core-monthly-factor` 상수는 **어느 마이그레이션에도 시딩되지 않았다.** ④ apply-plan §8.2 가 FK 검증을 하는데 상수가 `strategies` 테이블에 없으면 코어 후보가 매번 exit 1 — ③ 이 못 잡은 회로다.

**④ 마이그레이션 `0016` 에 시딩 조항 추가 (§3.2 참조):**

```sql
-- 3-B. core-monthly-factor 전략 시딩 (③ 소유 상수 · ④ 가 FK 통과 위해 실체를 만든다)
--
-- ⚠️ 4회차 D1 정정 — 0006 CHECK 제약 정합.
-- 실측 (supabase/migrations/0006_strategies_and_settings.sql:48·50):
--     take_profit_1_pct numeric not null check (take_profit_1_pct > 0)
--     trailing_stop_pct numeric not null check (trailing_stop_pct > 0)
-- 3회차 시딩값 0 은 CHECK 위반 → 마이그레이션 실행 즉시 exit → apply-plan §8.2 FK
-- 검증에서 코어 후보 전부 exit 1. 극소 양수 0.01 로 시딩해 CHECK 통과.
-- 코어는 embedded 값 (positions[].stopLoss · takeProfit) 이 우선이라 이 파라미터가
-- 실질 소비되지 않음 — 실체가 있으면 FK 검증 통과가 목적. (b) 안 (0006 CHECK 완화)
-- 반려: 규모 크고 다른 소비자 위험.
--
insert into public.strategies (
  strategy_key, display_name,
  max_positions, position_size_pct,
  stop_loss_pct, take_profit_1_pct, take_profit_2_pct,
  trailing_stop_pct, max_daily_loss_pct,
  allow_new_entry, allowed_regimes
) values
  ('core-monthly-factor', '월간 팩터 코어 (③ 소유 · GUI 편집 대상 아님)',
     0,      -- max_positions: ④ 새틀라이트 규약과 무관 · 코어는 별도 상한 (② coreExposureCapKRW)
     0,      -- position_size_pct: ④ 새틀라이트 규약과 무관 · 코어는 별도 예산 (② coreBudgetKRW)
     -8.0,   -- stop_loss_pct: 코어용 넓은 폭 손절 (③ §4.5 예시) · CHECK (<0) 통과
     0.01,   -- take_profit_1_pct: 극소 양수 (CHECK >0 정합 · 실질 미소비 · 4회차 D1)
     null,   -- take_profit_2_pct: null 허용 (0006 스키마)
     0.01,   -- trailing_stop_pct: 극소 양수 (CHECK >0 정합 · 실질 미소비 · 4회차 D1)
     -5.0,   -- max_daily_loss_pct: 새틀라이트와 동일 (포트폴리오 단위 지표) · CHECK (<0) 통과
     true,   -- allow_new_entry
     array['UPTREND', 'SIDEWAYS', 'CORRECTION']  -- 모든 국면 허용 (코어는 국면 필터 축이 다름)
  )
on conflict (strategy_key) do nothing;
```

**주의 (4회차 D1 정정):** `take_profit_1_pct` 와 `trailing_stop_pct` 값은 0006 CHECK (`> 0`) 통과 목적 극소 양수 (`0.01`) 이며 **실질 소비되지 않는다.** 근거:
- 코어 후보는 `evaluateEntry` 호출 대상이 아니다 (팩터 스코어 결과 · 진입 조건 판정 없음).
- 매도 판정은 `positions[].stopLoss` · `positions[].takeProfit` embedded 값을 사용 (③ 이 진입 시점에 심음).
- `strategies['core-monthly-factor']` 조회는 apply-plan §8.2 FK 검증 통과가 목적이다.

`stop_loss_pct = -8.0` 은 ③ 아카이브 §4.5 예시 기반 초기값이고 이 값이 실제 사용되는 자리는 없다 — 만약 향후 소비 경로가 생기면 그 시점에 별도 스펙으로 값을 재검토한다.

**GUI UI 규약 (§10.3 재작성 근거):** `core-monthly-factor` 는 사용자가 편집하지 않는다. GUI 는 새틀라이트 배열 (`settings.<regime>_strategy_keys`) 편집 UI 만 제공하고 코어 지정 UI 는 만들지 않는다. `strategies` 테이블 조회 화면에서 `core-monthly-factor` 는 "③ 소유 · GUI 편집 대상 아님" 라벨과 함께 표시 (편집 불가).

**이 조항이 없으면:**
1. ③ 이 심은 후보의 `strategyKey` 를 ④ 가 우선순위 순서로 재배정할 위험 — 사용자가 코어 전용으로 지정한 전략이 아닌 다른 전략으로 태그돼 SystemDesign §5.2.1 (진입 당시 전략 유지) 이 국면 전환 시 깨진다.
2. ④ 가 상수를 `strategies` 테이블에 시딩하지 않으면 apply-plan §8.2 FK 검증이 코어 후보 전부를 exit 1 — 브리핑 재개일에 계획이 통째로 거부된다 (CLAUDE.md 함정 항목의 "리뷰어 전제가 룰 경로에서만 참" 사례와 동일 구조).

---

## 2. 실측 결과 (착수 전 전제 확인 · CLAUDE.md 함정 항목)

**5회차 착수 시점 재확인 (2026-09-01 · ②·③ 구현·아카이브 완료 상태):**

| 지점 | 실측 결과 (5회차 재확인) | ④ 에 미치는 영향 |
|---|---|---|
| `engine/state.mjs::resolveActiveStrategy` | 단일 `{strategy, key, warning}` 반환 · 국면당 `<regime>_strategy_key` 1개 조회 | **§3 복수화 대상** |
| `engine/daemon.mjs:418~433` `currentRegimeParams` | 이미 `try/catch` 로 `paramsFor` throw 를 잡음 · `paramsFor('DOWNTREND')` = `{ maxPositions: 0, allowNewEntry: false, ... }` 정합 | **B-11·B-12 는 스펙 표현 오류 · 코드는 정합** |
| `engine/daemon.mjs:666` `strategy_key: activeStrategyKey` | **모든 진입 포지션이 tick 시점 활성 전략 1개로 태그** · 코드 주석 (L658~665) 이 "④ 가 전략 시딩과 함께 여는 지점" 임을 명시 | **§7.5 후보 배정 규약 대상 (핵심)** |
| `engine/risk.mjs:318~348` `evaluateEntry` | 6개 게이트 (allowNewEntry · maxPositions · 중복보유 · price 유한 · min/max 창 · mode 트리거) · **전부 전략 무관** · `entry.splits[0]`·`entry.minPrice`·`entry.maxPrice`·`budgetKRW` 를 embedded 값으로 소비 | **X1: `evaluateEntry` 를 배정에 쓰지 않는다 (순환 원인)** · §6.5 시그니처 확장 취소 |
| `scripts/build-plan.mjs::planCandidate` (L196~) | 이미 `strategyKey`·`capitalBucket` 을 인자로 받음 · `capitalBucket` default `'satellite'` · 호가 `floorToTick(손절)` / `ceilToTick(익절)` 사용 (L237~239) · `strategyKey` 필수 필드 검증 (L211~213) | **§7.1 후보 스키마 확장은 완료 · §7.2 는 배정 알고리즘 신설** |
| `scripts/build-plan.mjs:291` `conviction: 'MEDIUM'` 하드코딩 | 전 후보에 동일값 · **"conviction 순서 정렬" 근거 없음** | **X4: §6.2·§7.2 "입력 순서 = 배정 순서"** |
| `scripts/build-plan.mjs:769` `held = new Set(...)` | 이미 중복보유 검사가 있음 · `evaluateEntry` 의 중복보유 게이트와 이중 | **§7.2 배정 술어에서 포트폴리오 게이트 전체 제외 (build-plan 안에서 이미 잡힘)** |
| `scripts/apply-plan.mjs:80·588·643` `plan.candidates?.length ?? 0` | 이미 옵셔널 가드 패턴 사용 중 | **B-13 은 스펙 표현 오류 · 코드는 정합. §8.3 예시도 이 패턴으로 정정** |
| `scripts/apply-plan.mjs:277` `factor` 축소 | `for c of plan.candidates { c.budgetKRW = floor(c.budgetKRW × factor) }` | **§6.2 검증 순서 (D7) 그대로 유지** |
| `scripts/rollover-lines.mjs:213~215` 코어 선행 가드 | `if (pos.capitalBucket === 'core') return { ...pos, rolloverChanges: ['코어 — 라인 재배치 없음'] }` · **③ §4.5.1 로 이미 코드에 존재** | **§11 (신설): 새틀라이트 쪽만 ④ 소유** |
| `scripts/rollover-lines.mjs:131·239·252` `params = regime.params` | 새틀라이트 재배치가 **국면 파라미터** 로 손절·익절 재계산 · `strategy_key` 조회 0건 (`grep "strategy"` = 0) | **X8: §11 새틀라이트 재배치를 진입 당시 `strategy_key` 원천으로 전환** |
| `scripts/seed-strategies.mjs::STRATEGIES` (L26~69) | 3전략 (`default-uptrend`·`default-sideways`·`default-correction`) 만 시딩 · **`core-monthly-factor` 없음** | **X7: ④ 가 이 상수에 시딩 추가 · §14 배정표 명시** |
| `scripts/seed-strategies.mjs::SETTINGS` (L72~83) | 이미 `core_pct: 0`·`satellite_pct: 0` 포함 (② 구현 완료) · `<regime>_strategy_keys` 배열 필드는 **없음** | **§4.2 fail-safe 승계 대상** |
| ② 자금 구조 (`capitalPlan`·`coreBudgetKRW`·`satelliteBudgetKRW`) | grep 매치 존재 (`engine/mirror/map.mjs`·`engine/daemon.mjs`·`scripts/build-plan.mjs`·`apply-plan.mjs`·`core-monthly.mjs`·`settle-day.mjs`) | **B-7 자동 해소** · §8.3 fail-closed 잠금 가능 (X5) |
| `gui/renderer/src/App.tsx` "운용 원칙 · 전략 관리" 탭 | 이미 존재 · `StrategiesView` 컴포넌트 · GUI 전용 | **§10 이 탭 안에서 확장** |
| `gui/renderer/src/hooks/useStrategies.ts::Mapping` | `<regime>_strategy_key: string` 3개 필드 | **§10.2 shape 확장 대상** |
| `gui/main/strategyFile.ts::validateMapping` | 단일 key 검증 | **§10.4 검증 로직 확장 대상** |
| `engine/notify/kakao.mjs:123` `export async function sendText(...)` | `sendKakao` export 없음 (4회차 D3 정정 유지) | §6.1 `notifyKakaoBlock` wrapper 가 감쌀 대상 |
| `engine/daemon.mjs:175` `notifySafe` 패턴 | `const notifySafe = (msg) => sendText(msg).catch(() => ({ ok: false }))` | wrapper 도 이 패턴 준수 |

**전제 확증 결과 (5회차):**
- 후보 스키마 (`strategyKey`·`capitalBucket`) 는 이미 존재 · **④ 는 배정 알고리즘 (§7.2) 신설**
- 진입 시점 `strategy_key` 결정 지점은 `daemon.mjs:666` 한 곳 · 이미 tick 활성값을 심고 있음 · **④ 는 후보 배정값 (`c.strategyKey`) 을 심도록 정정**
- `evaluateEntry` 는 **전략 무관 tick 게이트** · 배정에 쓰지 않는다 (X1 순환 해소의 핵심)
- **rollover 새틀라이트 재배치가 국면값을 그대로 씀** — SystemDesign §5.2.1 이 하루 만에 깨진다 (§11 신설로 해소)
- ② 는 이미 코드로 존재 · §8.3 을 fail-closed 로 잠글 수 있는 상태

---

## 3. `settings` 스키마 복수화

### 3.1 신구 대조

**② 승인 시점 (0006 마이그레이션):**
```sql
create table public.settings (
  id                       int primary key check (id = 1),
  uptrend_strategy_key     text not null references strategies(strategy_key),
  sideways_strategy_key    text not null references strategies(strategy_key),
  correction_strategy_key  text not null references strategies(strategy_key),
  updated_at               timestamptz not null default now()
);
```

**④ 후 (신설 컬럼 3벌 × 3국면 = 9벌 + 폐기 유예 3벌):**
```sql
-- 3벌: 활성 전략 배열 (신설)
uptrend_strategy_keys     text[]                              -- 우선순위 순서
sideways_strategy_keys    text[]
correction_strategy_keys  text[]

-- 3벌: 국면 단위 최대 포지션 상한 (신설 · ② §12 이관 · B-3 안전장치)
uptrend_max_positions     int  not null default 5             -- 초기값: 옛 UPTREND 국면값
sideways_max_positions    int  not null default 3
correction_max_positions  int  not null default 2

-- 3벌: 국면 단위 노출 상한 % (신설 · ② §12 이관 · B-3 안전장치)
uptrend_exposure_pct      numeric not null default 100        -- 초기값 100 = 예산 전체 허용
sideways_exposure_pct     numeric not null default 100
correction_exposure_pct   numeric not null default 100
```

### 3.2 마이그레이션 파일

**신규 파일:** `supabase/migrations/0016_multi_strategy_settings.sql`

- 실측 (2026-08-30): 최신은 `0014_market_pulse_intraday.sql` 이라 다음 번호가 **`0015`** 였다. **2026-08-31 정정: 스펙 ② 구현이 `0015_capital_structure.sql` 을 점유했다 — ④ 는 `0016` 이다.** 착수 시 `supabase/migrations/` 를 다시 실측하라 (③ 이 ④ 보다 먼저 구현되면 또 밀린다).
- 스키마 버전 (`schema_version`) 은 미러 소비자·프론트 `VITE_APP_MIN_SCHEMA_VERSION` (CLAUDE.md 확정: `6` 유지) 과 독립이며, ⑤ 완료 후 사용자가 UI 개편을 승인할 때 함께 올린다. **④ 는 `schema_version` 을 올리지 않는다** — 배포 안 한 사용자에게 헛배너가 뜨고 STOP 이 잠긴다.

### 3.3 마이그레이션 순서 (기존 데이터 보전)

**§3.1 `not null default` 표기와 이 절 순서의 관계 (5회차 R-5 정정):** §3.1 은 **마이그레이션 완료 후 최종 스키마 shape** · 이 절은 **적용 절차** 다. 절차 1 은 default 없이 add 하고 (기존 행이 이미 있으므로 default 적용 시점을 UPDATE 로 명시적 제어) · 절차 2 가 승계 UPDATE · 절차 3 이 set not null. **적용 후 최종 상태에서 default 는 §3.1 표기값 (5·3·2·100·100·100)** 이 살아 있어야 한다 — 신규 INSERT 경로에서 default 가 없으면 애플리케이션이 값을 명시해야 하는데 그것을 강제할 곳이 없다. 절차 3 이후 절차 4 CHECK 앞에 default 부여를 명시적으로 추가한다.

```sql
-- 1. 신규 컬럼 추가 (nullable · default 없이 시작)
alter table public.settings
  add column if not exists uptrend_strategy_keys     text[],
  add column if not exists sideways_strategy_keys    text[],
  add column if not exists correction_strategy_keys  text[],
  add column if not exists uptrend_max_positions     int,
  add column if not exists sideways_max_positions    int,
  add column if not exists correction_max_positions  int,
  add column if not exists uptrend_exposure_pct      numeric,
  add column if not exists sideways_exposure_pct     numeric,
  add column if not exists correction_exposure_pct   numeric;

-- 2. 기존 단일 값을 배열로 승계 (id=1 단일 행 · 무손실)
update public.settings
set
  uptrend_strategy_keys    = coalesce(uptrend_strategy_keys,    array[uptrend_strategy_key]),
  sideways_strategy_keys   = coalesce(sideways_strategy_keys,   array[sideways_strategy_key]),
  correction_strategy_keys = coalesce(correction_strategy_keys, array[correction_strategy_key]),
  uptrend_max_positions    = coalesce(uptrend_max_positions,    5),
  sideways_max_positions   = coalesce(sideways_max_positions,   3),
  correction_max_positions = coalesce(correction_max_positions, 2),
  uptrend_exposure_pct     = coalesce(uptrend_exposure_pct,     100),
  sideways_exposure_pct    = coalesce(sideways_exposure_pct,    100),
  correction_exposure_pct  = coalesce(correction_exposure_pct,  100)
where id = 1;

-- 3. NOT NULL · default 부여 (승계 완료 후 · 5회차 R-5)
--    default 는 신규 INSERT 경로에서 필요 (기존 행은 절차 2 UPDATE 로 이미 채워짐).
--    ⚠️ `strategy_keys` 배열에는 default 를 주지 않는다 — 사용자가 명시적으로 편집해야 하는 필드.
--       배열 default 를 두면 정책 변경이 조용히 감춰진다.
alter table public.settings
  alter column uptrend_strategy_keys    set not null,
  alter column sideways_strategy_keys   set not null,
  alter column correction_strategy_keys set not null,
  alter column uptrend_max_positions    set not null,
  alter column uptrend_max_positions    set default 5,
  alter column sideways_max_positions   set not null,
  alter column sideways_max_positions   set default 3,
  alter column correction_max_positions set not null,
  alter column correction_max_positions set default 2,
  alter column uptrend_exposure_pct     set not null,
  alter column uptrend_exposure_pct     set default 100,
  alter column sideways_exposure_pct    set not null,
  alter column sideways_exposure_pct    set default 100,
  alter column correction_exposure_pct  set not null,
  alter column correction_exposure_pct  set default 100;

-- 4. CHECK: 배열 원소는 최소 1개 · max_positions 는 0 이상 · exposure_pct 는 0~100
--
-- ⚠️ 5회차 X6 (B-14): `array_length('{}', 1)` 는 **NULL** 을 반환하고 CHECK 는 NULL 을 FALSE 로
--    보지 않아 통과시킨다. 4회차까지의 `>= 1` 만으로는 빈 배열이 통과했다. `coalesce(..., 0)`
--    로 NULL 을 0 으로 정규화해 진짜 잠근다. 3벌 전부 동일.
alter table public.settings
  add constraint uptrend_strategy_keys_nonempty
    check (coalesce(array_length(uptrend_strategy_keys, 1), 0) >= 1),
  add constraint sideways_strategy_keys_nonempty
    check (coalesce(array_length(sideways_strategy_keys, 1), 0) >= 1),
  add constraint correction_strategy_keys_nonempty
    check (coalesce(array_length(correction_strategy_keys, 1), 0) >= 1),
  add constraint uptrend_max_positions_nonneg    check (uptrend_max_positions    >= 0),
  add constraint sideways_max_positions_nonneg   check (sideways_max_positions   >= 0),
  add constraint correction_max_positions_nonneg check (correction_max_positions >= 0),
  add constraint uptrend_exposure_pct_range      check (uptrend_exposure_pct     between 0 and 100),
  add constraint sideways_exposure_pct_range     check (sideways_exposure_pct    between 0 and 100),
  add constraint correction_exposure_pct_range   check (correction_exposure_pct  between 0 and 100);

-- 5. 옛 단일 컬럼 폐기 유예 (⑤ 완료 후 별도 마이그레이션에서 drop)
--    §3.4 하위호환 규약 참조.

-- 6. FK 배열 검증 — 배열 원소 각각이 strategies.strategy_key 에 존재하는지
--    PostgreSQL 은 배열 원소 FK 를 기본 지원하지 않으므로 트리거로 강제한다.
create or replace function public.check_strategy_keys_exist() returns trigger
language plpgsql as $$
declare k text;
begin
  foreach k in array new.uptrend_strategy_keys loop
    if not exists (select 1 from public.strategies where strategy_key = k) then
      raise exception 'uptrend_strategy_keys 원소 % 가 strategies 에 없음', k;
    end if;
  end loop;
  foreach k in array new.sideways_strategy_keys loop
    if not exists (select 1 from public.strategies where strategy_key = k) then
      raise exception 'sideways_strategy_keys 원소 % 가 strategies 에 없음', k;
    end if;
  end loop;
  foreach k in array new.correction_strategy_keys loop
    if not exists (select 1 from public.strategies where strategy_key = k) then
      raise exception 'correction_strategy_keys 원소 % 가 strategies 에 없음', k;
    end if;
  end loop;
  return new;
end $$;

drop trigger if exists settings_strategy_keys_fk on public.settings;
create trigger settings_strategy_keys_fk
  before insert or update on public.settings
  for each row execute function public.check_strategy_keys_exist();

-- 7. core-monthly-factor 상수 시딩 (§1.5 · 3회차 D5·D6 신설 · 4회차 D1 CHECK 정정)
--    ③ 소유 상수이지만 실체가 있어야 apply-plan §8.2 FK 검증이 코어 후보를 통과시킨다.
--    실측 (2026-08-30): 0006 이 시딩한 3전략에 이 상수 없음 · ④ 가 안 넣으면 코어 편성 전부 exit 1.
--    ⚠️ 4회차 D1: take_profit_1_pct · trailing_stop_pct 는 CHECK (>0) → 극소 양수 0.01
--       (0006:48·50 실측 · 코어는 embedded 값 우선 · 실질 미소비 · §1.5 상세 근거).
insert into public.strategies (
  strategy_key, display_name,
  max_positions, position_size_pct,
  stop_loss_pct, take_profit_1_pct, take_profit_2_pct,
  trailing_stop_pct, max_daily_loss_pct,
  allow_new_entry, allowed_regimes
) values
  ('core-monthly-factor', '월간 팩터 코어 (③ 소유 · GUI 편집 대상 아님)',
     0, 0, -8.0, 0.01, null, 0.01, -5.0, true,
     array['UPTREND', 'SIDEWAYS', 'CORRECTION'])
on conflict (strategy_key) do nothing;

-- schema_version: 이 마이그레이션은 올리지 않는다 (개정 이력 C1 참조 · frontend 헛배너 방지)
notify pgrst, 'reload schema';
```

### 3.4 하위호환 (옛 단일 컬럼)

**폐기 유예.** ⑤ 완료 · 데몬 24시간 실운영 통과까지 다음을 유지한다:

- `uptrend_strategy_key` 3벌 컬럼: **NOT NULL 유지** · 값은 `<regime>_strategy_keys[1]` (첫 번째) 과 항상 일치
- 데몬 · GUI · 웹은 배열 컬럼만 읽는다 (옛 컬럼 참조 코드 전부 제거)
- 배열 편집 시 트리거로 `[1]` 값을 옛 컬럼에 동기화 (하위호환 축)

```sql
-- 배열 → 옛 컬럼 동기화 트리거 (폐기 전까지)
create or replace function public.sync_legacy_strategy_key() returns trigger
language plpgsql as $$
begin
  new.uptrend_strategy_key    := new.uptrend_strategy_keys[1];
  new.sideways_strategy_key   := new.sideways_strategy_keys[1];
  new.correction_strategy_key := new.correction_strategy_keys[1];
  return new;
end $$;

drop trigger if exists settings_sync_legacy on public.settings;
create trigger settings_sync_legacy
  before insert or update on public.settings
  for each row execute function public.sync_legacy_strategy_key();
```

**폐기 시점:** ⑤ 완료 후 별도 마이그레이션 (0016+) 에서:
```sql
alter table public.settings drop column uptrend_strategy_key;
-- ... 3벌 전부 drop
drop function public.sync_legacy_strategy_key();
drop trigger settings_sync_legacy on public.settings;
```

### 3.5 RLS 정책 (변경 없음)

`settings` 테이블은 이미 `authenticated: SELECT` 만 허용 (0006). ④ 는 RLS 를 건드리지 않는다.
- 편집은 여전히 `service_role` (GUI main 프로세스) 만 · 웹은 조회만.

---

## 4. `state/settings.json` 로컬 파일 shape 확장

`engine/state.mjs::loadSettings` 가 읽는 파일. GUI 편집이 저장하고, 데몬이 로드한다.

### 4.1 신구 대조

**② 승인 시점 (실측 `scripts/seed-strategies.mjs:72~83` 반영 · 5회차 R-4 정정):**
```json
{
  "settings": {
    "id": 1,
    "uptrend_strategy_key": "default-uptrend",
    "sideways_strategy_key": "default-sideways",
    "correction_strategy_key": "default-correction",
    "core_pct": 0,
    "satellite_pct": 0,
    "updated_at": "2026-08-30T00:00:00.000Z"
  }
}
```

**⚠️ `core_pct: 0`·`satellite_pct: 0` 이 초깃값 (2026-09-01 실측):** 시딩이 자동으로 자금 배분을 바꾸지 않기 위한 ② 안전장치 · 사용자가 GUI 편집 화면 (④ 소유) 에서 설정한다. 4회차까지 예시에 있던 `40/60` 은 실재하지 않는 값이었다 (R-4 정정).

**④ 후:**
```json
{
  "settings": {
    "id": 1,
    "uptrend_strategy_keys":    ["default-uptrend"],
    "sideways_strategy_keys":   ["default-sideways"],
    "correction_strategy_keys": ["default-correction"],
    "uptrend_max_positions":    5,
    "sideways_max_positions":   3,
    "correction_max_positions": 2,
    "uptrend_exposure_pct":     100,
    "sideways_exposure_pct":    100,
    "correction_exposure_pct":  100,
    "core_pct": 0,
    "satellite_pct": 0,
    "updated_at": "2026-08-30T00:00:00.000Z",
    "_legacy": {
      "uptrend_strategy_key":    "default-uptrend",
      "sideways_strategy_key":   "default-sideways",
      "correction_strategy_key": "default-correction"
    }
  }
}
```

- `_legacy` 는 폐기 유예 기간 동안 하위호환 · ⑤ 완료 후 제거.
- `loadSettings` 는 배열 없으면 옛 단일 값에서 배열 승계 (fail-safe · 부팅 초 파일 이월).

### 4.2 fail-safe 승계 로직

```javascript
// engine/state.mjs::loadSettings 확장
export function loadSettings() {
  const data = readJSON(statePath('settings.json'))
  if (!data?.settings) return null
  const s = data.settings

  // 배열 컬럼이 없으면 옛 단일 값에서 승계 (마이그레이션 미실행 파일 대비)
  if (!Array.isArray(s.uptrend_strategy_keys)) {
    if (typeof s.uptrend_strategy_key === 'string') {
      s.uptrend_strategy_keys = [s.uptrend_strategy_key]
    } else {
      return null // fail-closed
    }
  }
  // sideways / correction 동일 처리

  // max_positions 없으면 옛 국면 기본값 (paramsFor) 사용
  if (typeof s.uptrend_max_positions !== 'number')    s.uptrend_max_positions    = 5
  if (typeof s.sideways_max_positions !== 'number')   s.sideways_max_positions   = 3
  if (typeof s.correction_max_positions !== 'number') s.correction_max_positions = 2

  // exposure_pct 없으면 100 (전액 허용) — 별도 상한이 없다는 뜻
  if (typeof s.uptrend_exposure_pct !== 'number')    s.uptrend_exposure_pct    = 100
  if (typeof s.sideways_exposure_pct !== 'number')   s.sideways_exposure_pct   = 100
  if (typeof s.correction_exposure_pct !== 'number') s.correction_exposure_pct = 100

  return s
}
```

---

## 5. `resolveActiveStrategy` 복수화

### 5.1 신구 시그니처

**② 승인 시점 (`engine/state.mjs:135`):**
```javascript
resolveActiveStrategy(regime, settings, strategies)
  → { strategy: object|null, key: string|null, warning: string|null }
```

**④ 후:**
```javascript
resolveActiveStrategies(regime, settings, strategies)
  → {
      list: Array<{ strategy: object, key: string }>,   // 우선순위 순서 · 배열 순서 유지
      warnings: string[],                                // 배제된 key 마다 이유 1건
      regimeMaxPositions: number,                        // settings.<regime>_max_positions
      regimeExposurePct: number,                         // settings.<regime>_exposure_pct
    }
```

**옛 `resolveActiveStrategy` 는 유지한다** — 폐기 유예 기간 · 하트비트 표시 (§9) · `paramsFor` fallback 경로가 여전히 참조한다. 옛 함수는 신규 함수의 `list[0]` 을 감싼다.

```javascript
// 5회차 R-1 정정: 4회차 P3 (warnings 첫 원소 승계) 되돌림.
//   실측 (2026-09-01 · engine/daemon.mjs) 소비자 3곳 (:419 fallback 분기만 로그 ·
//   :1412 `const { key }` · :1444 `const { strategy, key }`) 이 wrapper 반환에서
//   warning 필드를 destructure 하지 않는다 · 정상 경로 (list.length > 0) 에서
//   승계할 필요 없음. warnings 는 신규 함수 소비자에게만 유효.
//   ⑤ 완료 시 wrapper 자체가 삭제 대상이므로 형태를 단순하게 유지.
export function resolveActiveStrategy(regime, settings, strategies) {
  const r = resolveActiveStrategies(regime, settings, strategies)
  if (r.list.length === 0) {
    return { strategy: null, key: null, warning: r.warnings[0] ?? null }
  }
  return {
    strategy: r.list[0].strategy,
    key: r.list[0].key,
    warning: null,  // 5회차 R-1: 정상 경로 승계 없음 (소비자 0건 실측)
  }
}
```

### 5.2 `resolveActiveStrategies` 결정론적 규칙

**입력:** `regime`(state/regime.json 의 `{ regime }`) · `settings`(§4 shape) · `strategies`(strategy_key → strategy)

**출력 순서:** `settings.<regime>_strategy_keys` 배열 순서 그대로 (사용자 GUI 편집 순서 = 우선순위)

**절차:**
1. `regime.regime` 이 없거나 `DOWNTREND` 면 → `{ list: [], warnings: [], regimeMaxPositions: 0, regimeExposurePct: 0 }` 반환 (`DOWNTREND` 자연 스킵 · SystemDesign §5.2.1 · CLAUDE.md 운영규칙 3)
2. `settings` 없으면 → `{ list: [], warnings: ['settings 없음'], regimeMaxPositions: 0, regimeExposurePct: 0 }` (fail-closed)
3. `strategies` 없으면 → `{ list: [], warnings: ['strategies 없음'], ... }` (fail-closed)
4. `keys = settings[<regime>_strategy_keys]` (배열)
5. `list = []` · `warnings = []`
6. `keys` 를 순서대로 순회:
   - **`key === 'core-monthly-factor'` 이면** → `warnings.push('새틀라이트 배열에 코어 상수 유입: ${key} 제외')` · **다음 key 로** (4회차 D5 · 이중 방어 축 · §1.5 코어 소유권 위반 방지)
   - `strategies[key]` 존재하지 않으면 → `warnings.push('strategy_key=... 가 strategies 에 없음')` · **다음 key 로**
   - `strategy.active === false` 면 → `warnings.push('strategy_key=... 비활성')` · **다음 key 로**
   - `strategy.allowed_regimes` 에 `regime.regime` 미포함이면 → `warnings.push('strategy_key=... 국면 미허용')` · **다음 key 로**
   - 그 외 → `list.push({ strategy, key })`
7. `regimeMaxPositions = settings[<regime>_max_positions]` · `regimeExposurePct = settings[<regime>_exposure_pct]`

**중복 제거:** 같은 `key` 가 두 번 나오면 첫 등장만 유지 (사용자 실수 방어).

**코어 상수 필터 (4회차 D5 · 이중 방어 축):** 절차 6 첫 검사가 `key === 'core-monthly-factor'` 배제다. `validateMapping` (§10.4) 이 GUI 저장 시점에서 이 상수를 거부하지만, 다른 경로 (수동 SQL · 미러 재적용 · 옛 파일 이월) 로 새틀라이트 배열에 유입될 수 있다. 이 필터가 없으면 새틀라이트 후보가 코어 상수 파라미터 (`stop_loss_pct=-8.0`) 로 태그돼 진입 → SystemDesign §5.2.1 (진입 당시 전략 유지) 이 잘못된 방향으로 잠긴다.

### 5.3 배제 후에도 유지되는 불변식

- `list` 가 비면 → `activeStrategyKey = null` · 하트비트 fail-safe · 신규 진입 자연 스킵
- `regimeMaxPositions === 0` 이면 → 신규 진입 0 (fail-closed)
- **⚠️ `regimeExposurePct` 는 별도 산식 대상이다** — `positionSizePct` 합계 상한 아니고 **원금 대비 예산 상한**. §6.2 산식 참조.

---

## 6. `currentRegimeParams` · `evaluateEntry` 시그니처 확장

### 6.1 `currentRegimeParams` 원천 변경 (`engine/daemon.mjs:418`)

**② 승인 시점:** 단일 `regimeParams` 반환 (`resolveActiveStrategy` → `paramsFor` fallback).

**④ 후:** **후보별 `regimeParams` 를 반환하는 것이 아니다** — `daemon.mjs` 는 후보 루프에서 `resolveParamsForCandidate(c)` 를 부른다 (§7.4). `currentRegimeParams` 는 **포트폴리오 단위 파라미터** (§6.3) 만 반환하도록 축소:

```javascript
function currentRegimeParams(regime) {
  const r = resolveActiveStrategies(regime, settings, strategies)
  activeStrategyKey = r.list[0]?.key ?? null  // 하트비트 표시용 첫 번째 (§9)

  // list 가 비면 fallback — settings 로드 실패 · 다전략 판정 실패 · 활성 전략 0 상황.
  // fallback 규약: regimeMaxPositions=0 · regimeExposurePct=0 (fail-closed 정합).
  //   §5.3 · §12 불변식 7 · CLAUDE.md 운영규칙 2 (손절 우선 · 보수적) 정합.
  //   신규 진입 0 이 안전 방향이다. 원인 은폐 방지는 카톡 경보 축이 담당한다.
  if (r.list.length === 0) {
    const cause = r.warnings.length > 0 ? r.warnings.join(' · ') : '활성 전략 없음'
    log(`⚠️ 활성 전략 결정 실패 — ${cause} · fail-closed (신규 진입 0)`)
    notifyKakaoBlock({
      title: '활성 전략 결정 실패',
      cause,
      guide: '`state/settings.json` · `state/strategies.json` 확인 · GUI 전략 관리 탭에서 재설정',
    })  // 카톡 경보 축 (사용자가 원인을 알아야 GUI 로 복구 가능 · fail-closed 은폐 방지)
    const base = paramsFor(regime?.regime ?? 'DOWNTREND')
    return {
      ...base,
      regimeMaxPositions: 0,       // fallback: 신규 진입 0 (fail-closed)
      regimeExposurePct:  0,       // fallback: 노출 0 (fail-closed)
      allowNewEntry:      false,   // 명시적 차단
      // 4회차 P4: `_list` 필드 삭제 — 스펙 안 매치만 있고 코드 소비자 0건 (grep 실측).
    }
  }

  // 포트폴리오 단위 파라미터 = 국면 상한 (§6.3 합산 규칙) + 국면 노출 상한
  return {
    // §6.3 합산 규칙 (④ 신설)
    maxPositions:       r.regimeMaxPositions,      // settings.<regime>_max_positions (④ 신설)
    regimeMaxPositions: r.regimeMaxPositions,      // 위와 동일 · 명시적 이름 (build-plan 검사용)
    regimeExposurePct:  r.regimeExposurePct,       // settings.<regime>_exposure_pct  (④ 신설)
    // 포트폴리오 단위 (전략 무관)
    maxDailyLossPct:   strictestOf(r.list, 'max_daily_loss_pct'),  // §6.4
    allowNewEntry:     r.list.some((x) => x.strategy.allow_new_entry), // 하나라도 true 면 true
    // 4회차 P4: `_list` 필드 삭제 — 코드 소비자 0건 (grep 실측 · 스펙 문서 안에서만 매치).
  }
}
```

**`paramsFor()` 반환 shape (실측):** `{ maxPositions, positionSizePct, stopLossPct, takeProfit1Pct, takeProfit2Pct, maxDailyLossPct, allowNewEntry, trailingStopPct }` — `regimeMaxPositions` · `regimeExposurePct` 필드는 **존재하지 않는다** (`scripts/decide-regime.mjs::REGIME_TABLE` 실측). ④ 는 fallback 시 이 두 필드를 강제 주입 (`0`) — 주입 없이 반환하면 `build-plan` 이 `undefined / 100 === NaN` 을 만나 후보 편성이 통째로 fail 하는데, 그 fail 이 관측 노이즈로 이어져 원인 추적이 늦어진다. 값을 명시하는 것이 fail-closed 명시 축이다. 정상 경로 (list.length > 0) 는 `resolveActiveStrategies` 원천을 그대로 사용한다.

**카톡 경보 축 (D1 반영 · 4회차 D3 함수명 정정):** `notifyKakaoBlock` 은 신규 헬퍼가 아니다 — `engine/notify/kakao.mjs::sendText` 를 감싸는 이번 스펙 신설 wrapper (경보 severity 라벨링 목적). 실측 (`engine/notify/kakao.mjs:123`): 실제 export 는 `sendText` 만 존재 (3회차 스펙 `sendKakao` 오기 정정). 데몬 실측 (`engine/daemon.mjs:175`): `const notifySafe = (msg) => sendText(msg).catch(() => ({ ok: false }))` — `notifyKakaoBlock` 도 이 `notifySafe` 패턴을 따라 catch 를 붙여 매매 경로를 막지 않는다. 부팅 초 `settings.json` 파일 부재 상태에서 fallback 이 뜨는 정상 시나리오도 있으므로 하루 1회 (`state/notif-strategy-fallback-<date>.json` 마커) 로 rate limit. 하루 첫 발화만 카톡 · 이후는 로그만.

**`allowNewEntry=false` 이중 방어 (4회차 P1 라인번호 정정):** `regimeMaxPositions=0` 만으로도 `risk.mjs:320` 게이트가 잡지만, `allowNewEntry=false` 를 함께 심어 `evaluateEntry` 내부 checks (`risk.mjs::evaluateEntry` **L319** `if (!regimeParams?.allowNewEntry) return null`) 도 잡힌다. 실측 (`engine/risk.mjs`): 함수 정의 L318 · `!allowNewEntry` 검사 L319 (3회차 스펙 L286 오기 정정). 이 두 축이 서로 다른 이유로 잡혀야 정상 경로에서 상한 값을 실수로 0 으로 심었을 때 진짜 fallback 과 구분 가능.

### 6.2 `regimeExposurePct` 산식 (신설 · B-3 안전장치)

**목적:** 국면 총 노출을 원금 대비 % 로 제한 · 전략 수에 비례한 노출 증가 차단.

**적용 지점:** `build-plan.mjs` 후보 편성 단계 · 계획 확정 전.

**`baseEquityKRW` 원천 — ② 잠금 필드에 build-plan 이 심는다 · 세 원천 확산 해소 (D2·D3):**

**실측 (2026-08-30 · 3회차 개정 착수 전):**
| 지점 | 실측 결과 |
|---|---|
| `scripts/build-plan.mjs:371` | `const baseEquityKRW = orderableCash + holdingsValue` (지역변수) |
| `scripts/build-plan.mjs:447~458` | 계획 파일에 저장 **안 됨** (`cashKRW: orderableCash` 만 저장) |
| `scripts/apply-plan.mjs` | `baseEquityKRW` 참조 **0건** (grep 매치 없음) |
| `engine/daemon.mjs:1305~1336` `establishBaseEquity` | 기동 시 1회 · `orderableCash + Σ(avgPrice × qty)` 계산 · `state/daily-risk-YYYY-MM-DD.json` 에 저장 |
| ② 아카이브 `WORK-2026-08-26-strategy-engine-02-capital-structure.md:354` | `plan.capitalPlan.baseEquityKRW` 필드 잠금 (문서로만 · 실구현 없음) |
| ② 아카이브 §152 | 산식 `baseEquityKRW = orderableCash + Σ(보유 qty × 보유 avgPrice)` 명시 (`daemon.mjs::establishBaseEquity` 와 동일) |

**결론 — 원천 하나로 통일:** 계산 로직은 이미 두 곳 (`build-plan.mjs:371` · `daemon.mjs:1305~1336`) 에 있고 산식이 정확히 같다 · 사라진 것은 계획 파일 저장 뿐. **④ 는 계산 로직을 신설하지 않고**, `build-plan.mjs` 지역변수를 **② 가 잠근 `plan.capitalPlan.baseEquityKRW` 필드에 심어서 저장한다**. 데몬은 기동 시 `establishBaseEquity` 로 별개 계산 (이월 재기동 대비 · 원천 정합은 시각적으로 확인 가능).

**④ 가 저장하는 필드:** `plan.capitalPlan.baseEquityKRW` (② §354 잠금 필드 · 탑레벨 신설 없음 · 3회차 D3 정정)

**계산식 (build-plan.mjs · 기존 §371 표현식 재사용):**
```javascript
// build-plan.mjs 마지막 단계 · plan 객체 조립 시
// capitalPlan 은 ② 가 이미 조립하는 객체 · ④ 는 baseEquityKRW 필드만 심는다
plan.capitalPlan.baseEquityKRW = baseEquityKRW  // 기존 지역변수 (§371) 를 그대로 저장
//   baseEquityKRW = orderableCash + holdingsValue (§371 표현식 유지)
//   orderableCash = KIS `ord_psbl_cash` (기존 로직)
//   holdingsValue = Σ (position.qty × position.avgPrice) (기존 로직)
```

**apply-plan.mjs 검증 축 (재계산 아님 · 필드 존재·값 sanity):** apply-plan 이 별개 원천을 만들면 세 원천 (build-plan · apply-plan · daemon) 확산이라 D2 지적이 정확. **재계산 대신 필드 검증만** 수행 — build-plan 이 심은 값이 finite/양수인지 · ② 가 잠근 다른 `capitalPlan` 필드와 산술 정합 (`coreBudgetKRW + satelliteBudgetKRW ≤ baseEquityKRW`) 인지. ② §647 · §684 가 이미 이 부등식을 요구.

```javascript
// apply-plan.mjs §8.3 검증 절 (D2·D3 · D4 정정)
const baseEquityKRW = plan.capitalPlan?.baseEquityKRW
if (typeof baseEquityKRW !== 'number' || !Number.isFinite(baseEquityKRW) || baseEquityKRW <= 0) {
  push('capitalPlan.baseEquityKRW', `숫자 · 양수 · finite 필수 (현재: ${baseEquityKRW})`)
}
// ② §647 마지막 고리 유지 (② 소유 · ④ 는 소비만)
// ② §684 Σ 전체 budgetKRW ≤ baseEquityKRW ± 1 유지 (② 소유 · ④ 는 소비만)
```

**세 원천 시각 정합 (관측 축 · 4회차 P2 카톡 하루 1회 승격):** 데몬 기동 시 `establishBaseEquity` 가 계산한 값과 계획 파일의 `capitalPlan.baseEquityKRW` 가 5% 이상 벌어지면:
- **로그 경고** (`⚠️ baseEquityKRW 괴리 감지 · 계획 <A>KRW · 데몬 계산 <B>KRW · 괴리율 <X>%`)
- **카톡 경보 하루 1회** (`notifyKakaoBlock` · 마커 `state/notif-base-equity-diverge-<date>.json`)
- **exit 하지 않음** — 데몬 기동 시각과 build-plan 실행 시각이 다르면 이월 보유·현금 변동으로 5% 이내 자연 괴리는 흔하다.

**5% 임계·카톡 승격 근거 (4회차 P2 반영):** 3회차는 로그만이라 사용자 도달 축이 없었다 (관측 후 대응 불가). build-plan 계산 오류를 데몬 기동 시 catch 할 유일한 축이라 카톡으로 승격 — 하루 1회 rate limit 은 fallback 경보와 동일 패턴. 5% 임계는 자연 괴리를 걸러내는 첫 값이며, 관측 후 데이터로 조정 대상. (a) 안 (관측 축 삭제) 반려: 세 원천 확산 감지 경로가 남지 않음.

**② 소유권과의 조율 (D3 정정):** ② 아카이브 §354 가 `plan.capitalPlan.baseEquityKRW` 를 잠갔다 (실구현 부재 · 문서 잠금). ④ 는 이 필드를 **그대로 채우는 실구현** 을 담당 — ② 재개정 아님. 2회차 스펙이 탑레벨 `plan.baseEquityKRW` 로 신설한 것은 명명 충돌이라 정정.

**산식:**
```
regimeExposureCap = plan.capitalPlan.baseEquityKRW × (regimeExposurePct / 100)
sum(candidates[].budgetKRW) ≤ regimeExposureCap
```

**초과 처리 (② §5-A 옵션 A 경계와 정합):**
1. 후보를 `strategyKey` 우선순위 · 그 안에서 `conviction` 순서로 정렬
2. 누적 `budgetKRW` 가 `regimeExposureCap` 을 초과하는 후보부터 **제외** (비례 축소가 아니라 후보 제외 · R:R 파괴 방지)
3. 로그: `국면 노출 상한 도달 · <ticker> 제외 (누적 <A>KRW > 상한 <B>KRW)`

**apply-plan 검증 (§8.3):**
```
sum(plan.candidates[].budgetKRW) ≤ plan.capitalPlan.baseEquityKRW × (settings.<regime>_exposure_pct / 100)
```
초과 시 exit 1 · `계획 편성 오류: 국면 <regime> 노출 상한 <B>KRW 초과 <A>KRW`

**검증 순서 (D7 반영):** 이 검증은 `apply-plan.mjs:277` 의 `factor` 축소 **이전** 에 수행한다. 근거:
- 축소는 주문가능현금 부족 상황에서 예산 비례 축소 (`c.budgetKRW = floor(c.budgetKRW × factor)`) 이므로, 축소 후 합계는 항상 축소 전 합계 이하다.
- 원 계획이 상한 안이어야 사용자 의도의 계획 자체가 검증된다. 축소 후 검사만 하면 "축소 덕에 통과한 것" 을 못 잡는다.
- 축소 후 상한 초과는 산술적으로 발생 불가 (`factor ≤ 1`) — 재검증 불필요.

### 6.3 `regimeMaxPositions` 합산 규칙 (② §12 이관 · B-3 안전장치)

**② 승인 시점:** `regimeParams.maxPositions` 원천 = `paramsFor(regime)` (코드 상수).
**④ 후:** 원천 = `settings.<regime>_max_positions` (사용자 GUI 편집값).

**적용:**
- `risk.mjs:320` `if (portfolio.positionsCount >= regimeParams.maxPositions) return null` — 그대로 (매 tick 게이트)
- `build-plan.mjs` 후보 편성 시: `plan.candidates.length ≤ regimeMaxPositions` (초과 시 우선순위 하위 후보 제외)

**전략별 `max_positions` 는 어떻게 되는가?** 개별 전략의 `max_positions` 는 **참고값** 이 된다 · 국면 단위 상한 안에서 각 전략이 원하는 자리 수 제한. 산식:
```
전략 j 의 실제 후보 수 = min(전략 j 의 후보 수, strategies[key_j].max_positions)
국면 총 후보 수 = min(sum(전략별 실제 수), regimeMaxPositions)
```

**로그:** `국면 <regime> 상한 <N> · 전략 <key> 상한 <M> · 실제 편성 <X>`

### 6.4 `maxDailyLossPct` — 가장 엄격한 값 채택 (전략 수와 무관)

포트폴리오 단위 지표 · 다전략에서 하나의 값만 유효.
```javascript
function strictestOf(list, field) {
  // max_daily_loss_pct 는 음수. -5 < -3 이므로 min 이 가장 엄격.
  return Math.min(...list.map((x) => x.strategy[field]))
}
```

**경로 불변식 (C6 반영):** `strictestOf` 는 **`list.length > 0` 이 보장된 지점에서만** 호출된다. 호출 지점은 `currentRegimeParams` §6.1 의 "정상 경로" 분기 (`if (r.list.length === 0) return fallback` 이후) 한 곳뿐이다. 빈 배열에서 `Math.min()` 은 `+Infinity` 를 반환해 손실 한도가 사실상 무한이 되지만, 이 경로는 실행 도달 불가능하다.

**보수 축:** 향후 `strictestOf` 호출 지점을 신설할 경우 반드시 호출 직전에 `list.length > 0` 을 확인한다 (§16 리뷰 지침 항목).

`resolveDailyLossLimit` (`daemon.mjs:1439~1452`) 은 이 원천을 그대로 소비 · 로직 변경 없음.

### 6.5 `evaluateEntry` 시그니처 변경 **취소** (5회차 X10)

**5회차 결정:** 4회차의 5번째 인자 (`candidateStrategyParams`) 를 취소 · **시그니처 4인자 그대로 유지**.

```javascript
evaluateEntry(candidate, price, portfolio, regimeParams)  // ② 승인 시점 그대로
```

**근거 (X10):**
- **`evaluateEntry` 는 tick 시점 진입 게이트** — 손절·익절·수량은 이미 후보의 embedded 값 (`entry.splits[0]`·`stopLoss`·`takeProfit`·`budgetKRW`) 에 있고, `evaluateEntry` 는 그것을 **소비** 만 한다 (`risk.mjs:324~348` 실측).
- 배정된 전략의 파라미터는 §7.2 절차 5 에서 **embedded 값으로 이미 변환** 됐다 · tick 시점에 다시 조회할 필요 없음.
- 4회차가 `candidateStrategyParams` 를 도입한 것은 §7.2 순환의 발단이었다 (X1 참조). 시그니처를 원상복구하면 순환이 자연 해소된다.

**§7.4 (`resolveParamsForCandidate`) 도 취소:** 후보 루프에서 `strategies[c.strategyKey]` 를 재조회하지 않는다. tick 판정 원천은 embedded 값 · SystemDesign §5.2.1 (진입 당시 전략 유지) 도 그것으로 실현된다 (매 tick strategies 조회는 이중 진실).

**⚠️ 유일한 예외 — rollover (§11):** 익일 재배치는 embedded 값이 아니라 `positions[].strategy_key` 로 `strategies[key]` 를 조회한다. tick 게이트가 아니라 EOD 배치라 성능 문제 없음.

**Fail-closed:** `candidateStrategyParams === null` 이면 `evaluateEntry` 는 후보 스킵 · `null` 반환 (신규 진입 없음).

---

## 7. 후보당 전략 배정 규약 (`plan.candidates[].strategyKey`)

### 7.1 후보 스키마 확장

**② 승인 시점:** 후보에 `strategyTag`(사람 문자열) 만 있음 · `strategyKey`(FK) 는 없음.

**④ 후:**
```json
{
  "ticker": "005930",
  "name": "삼성전자",
  "market": "KOSPI",
  "capitalBucket": "satellite",     // ② 소유
  "strategyKey": "default-uptrend", // ④ 신설 (필수 · strategies FK)
  "strategyTag": "UPTREND · 20일선 +2.1%", // 사람 표시 · 자유 문자열
  "budgetKRW": 1000000,
  "entry": { ... },
  "stopLoss": { ... },
  "takeProfit": [ ... ],
  ...
}
```

- `strategyKey` 는 `apply-plan` 이 검증한다 (§8.2)
- `strategyTag` 는 검증 대상이 아니다 (사람 표시)

### 7.2 배정 규약 (build-plan.mjs · trade-strategist · 5회차 X1·X2·X3·X4 재작성)

**`settings.<regime>_strategy_keys` 배열의 재정의:**

이 배열은 **새틀라이트 후보 전략 우선순위 목록** 이다. 코어 후보는 이 배열의 영향을 받지 않는다 (§1.5 참조). 배열 순서 = 우선순위 (사용자 GUI 편집 순서).

**Q: 새틀라이트 종목이 여러 전략 조건을 만족하면 어느 전략에 배정하나?**

**결정론적 규칙 — 우선순위 순서 배타 · 종목 단위 순회 (`capitalBucket !== 'core'` 후보만):**

**5회차 X1 순환 해소:** 3·4회차 스펙은 배정 술어로 `evaluateEntry(candidate, price, portfolio, regimeParams, strategy)` 를 지목했으나 `evaluateEntry` 는 `entry.splits[0]`·`entry.minPrice`·`entry.maxPrice`·`budgetKRW` 를 요구하고, 이 값들은 배정 확정 후 embedded 계산 (아래 절차 5) 대상이라 순환이었다. 또한 `evaluateEntry` 게이트 6종 (`allowNewEntry` · `maxPositions` · 중복보유 · price 유한 · min/max 창 · mode 트리거 · `qty>0`) 은 전부 **전략 무관** 이라 실제로는 모든 후보가 우선순위 1번 전략으로 배정되어 다전략이 no-op 이었다. 5회차는 **`evaluateEntry` 를 배정에 쓰지 않는다** — 배정은 순수 술어 `matchesStrategy(candidate, strategy)` 로 하고, 배정 확정 후 embedded 값을 계산한다.

**배정 술어 (`matchesStrategy` · 신설 · 전략별 사전 필터):**

```javascript
// build-plan.mjs 내부 순수 함수 · 후보와 전략을 받아 배정 가능한지 판정
// ⚠️ 포트폴리오 게이트 (positionsCount·중복보유·allowNewEntry) 는 검사하지 않는다.
//    · positionsCount·중복보유 는 build-plan.mjs:769 held Set 이 이미 잡음 · 이중 X
//    · allowNewEntry 는 tick 시점 게이트 (risk.mjs:319) 이지 배정 단계 게이트가 아님
//      배정 시점에 false 여도 사용자가 GUI 로 켤 수 있고, 계획 파일은 데몬 재기동 후 소비됨
function matchesStrategy(candidate, strategy, regimeName) {
  // 1. 전략 자체가 활성이고 이 국면을 허용해야 한다 (resolveActiveStrategies §5.2 가 이미 걸러내지만
  //    이중 방어 — 국면 전환 사이 창에서 통과할 수 있음)
  if (strategy.active === false) return false
  if (!Array.isArray(strategy.allowed_regimes) || !strategy.allowed_regimes.includes(regimeName)) return false

  // 2. 코어 상수는 새틀라이트 배정에 쓰지 않는다 (§1.5 코어 소유권 위반 방지 · §5.2 필터와 이중)
  if (strategy.strategy_key === 'core-monthly-factor') return false

  // 3. ⑤ 이 도입할 전략별 진입 조건 (팩터·기술적 지표 등) 은 이 지점에서 확장한다.
  //    ④ 시점은 활성·국면 허용·코어 배제 3종만 · ⑤ 가 확장 · 확장 지점 명시 (백로그 W-2 연결).
  return true
}
```

**절차 (종목 단위 순회):**

1. **입력 순서 = 배정 순서** (X4 정정). `build-plan.mjs:768` 주석 *"입력 순서를 우선순위로 본다 — 재정렬하지 않는다"* 와 정합. `conviction` 은 실측 (`build-plan.mjs:291`) 전 후보 `'MEDIUM'` 하드코딩이라 정렬 키로 쓸 수 없다. 스크리너 (`stock-screener`) 출력 순서가 이미 우선순위.
2. `assigned = []` · `assignedTickers = new Set()`
3. `activeStrategies = resolveActiveStrategies(regime, settings, strategies).list` (우선순위 순서)
4. `satelliteCandidates` 를 입력 순서로 순회:
   - `activeStrategies` 를 우선순위 순서로 순회:
     - `matchesStrategy(candidate, strategy, regime.regime)` 가 `true` 면:
       - `candidate.strategyKey = strategy.strategy_key`
       - `assigned.push(candidate)` · `assignedTickers.add(candidate.ticker)`
       - **첫 통과 전략에서 확정 · 다음 후보로 이동** (같은 종목이 다른 전략으로 재시도되지 않음)
       - **break** (내부 루프)
   - 어떤 전략도 통과 못하면 후보 탈락 (`assigned` 에 안 들어감 · 계획에 포함되지 않음 · 로그: `국면 <regime> 활성 전략 <N>개 중 통과 0 · <ticker> 배정 실패`)
5. **embedded 값 계산 (`planCandidate` 확장 · 배정 확정 후):** 각 배정된 후보에 대해 `strategies[c.strategyKey]` 로 파라미터 조회 · 그 값으로 다음을 계산한다.
   - `params = strategyToParams(strategies[c.strategyKey])` (기존 `daemon.mjs:395~407` 순수 매핑 재사용 · snake→camel)
   - **호가단위 방향 (X2 정정 · 실측 `build-plan.mjs:237~239` 그대로):**
     - `candidate.stopLoss.price = floorToTick(entryPrice × (1 + params.stopLossPct/100), market)` — 손절은 **아래** 로 반올림
     - `candidate.takeProfit[0].price = ceilToTick(entryPrice × (1 + params.takeProfit1Pct/100), market)` — 익절은 **위** 로 반올림
     - `candidate.takeProfit[1].price = ceilToTick(entryPrice × (1 + params.takeProfit2Pct/100), market)` (X3: tp2 는 새틀라이트 전략에서 필수 · null 불가)
   - `candidate.trailingStop.pct = params.trailingStopPct`
   - `candidate.budgetKRW = Math.floor(baseEquityKRW × params.positionSizePct / 100)`
   - **부등호 검사 (기존 `planCandidate` 규약 재사용):** `stopPrice < ref < tp1 < tp2` 위반 시 후보 탈락. R:R < `MIN_RISK_REWARD` 도 동일.

**X3 tp2 null 처리:** ④ 시딩 상수 `core-monthly-factor.take_profit_2_pct` 는 스키마 CHECK (`> 0`) 통과용으로 극소 양수 `0.01` 을 유지 · 실질 미소비 (코어는 `planCoreCandidate` 로 별도 편성 · `takeProfit` 배열이 비어 있어 `apply-plan` `sellPctOfPosition` 합계 검증 대상이 아님). **새틀라이트 전략은 tp2 필수** — `null` 이면 apply-plan §8.2 FK 통과해도 `sellPctOfPosition` 합계 100 이 안 맞아 계획 거부. 사용자 GUI 편집 시점 `validateStrategy` (§10.4) 가 새틀라이트 전략에 대해 `take_profit_2_pct > 0` 을 요구한다 (신설 조항).

**X4 정렬 규약:** 스크리너 입력 순서 그대로. `conviction` 은 전 후보 `'MEDIUM'` 이라 정렬 키가 아니다. §6.2 초과 처리도 같은 순서 (누적 `budgetKRW` 가 상한 초과하는 후보부터 제외).

**§7.2 절차 앞 필터 (§1.5 코어 통과 규약 실현):**

```javascript
// build-plan.mjs 후보 편성 단계 · 코어/새틀라이트 분리
const coreCandidates      = allCandidates.filter((c) => c.capitalBucket === 'core')
const satelliteCandidates = allCandidates.filter((c) => c.capitalBucket !== 'core')

// 코어 후보의 strategyKey 는 ③ 이 이미 심었다 (§1.5 · 'core-monthly-factor' 상수)
// ④ 는 재배정하지 않고 그대로 통과 · 상수 검증만 수행 (fail-closed 축)
for (const c of coreCandidates) {
  if (c.strategyKey !== 'core-monthly-factor') {
    // ③ 이 잘못된 상수를 심은 경우 · fail-closed 로 편성 중단
    throw new Error(`코어 후보 ${c.ticker} strategyKey 이상 (${c.strategyKey}) · 기대 'core-monthly-factor'`)
  }
}

// §7.2 우선순위 배타는 satelliteCandidates 에만 적용
const activeStrategies = resolveActiveStrategies(regime, settings, strategies).list
const assignedSatellites = assignByPriority(satelliteCandidates, activeStrategies, regime.regime)
const finalCandidates = [...coreCandidates, ...assignedSatellites]
```

**근거:**
- SystemDesign §5.2.1 (진입 당시 전략 유지) — 종목당 1전략이 자연 요구
- `positions[].stopLoss` · `takeProfit` · `trailingStop` 이 embedded 값이라 한 종목이 두 전략일 수 없음
- 사용자가 GUI 에서 정한 순서가 우선순위 (자동 점수 시스템 미도입)
- ③ 아카이브 §315 계약 준수 — 코어 상수는 ④ 가 재배정하지 않는다
- **`evaluateEntry` 는 tick 시점 게이트 (전략 무관)** · 배정에는 참여하지 않음 (X1 순환 해소)
- **포트폴리오 게이트 (positionsCount·중복보유·allowNewEntry) 는 배정 술어에 없다** — build-plan 의 `held` Set 과 tick 시점 `evaluateEntry` 가 소유 (이중 방지 · B-3 해소)

### 7.3 `capitalBucket` 과의 관계 (3회차 D5·D6 재작성)

② 가 정의한 `capitalBucket` 은 코어/새틀라이트 자금 축이고, ④ 가 정의한 `strategyKey` 는 **판정 규칙 축** · 두 축은 독립.

- **코어 (`capitalBucket === 'core'`):** ③ 팩터 스코어링이 뽑은 종목 · **`strategyKey === 'core-monthly-factor'` 고정 상수** (③ §315 잠금 계약) · `settings.<regime>_strategy_keys` 배열의 영향 없음 · ③ 이 심는다 · **④ 는 상수 검증만 · 재배정 불가.**
- **새틀라이트 (`capitalBucket === 'satellite'`):** 일간 선발이 뽑은 종목 · **`strategyKey` 는 `settings.<regime>_strategy_keys` 배열 원소 중 하나** · 후보별 배정 (§7.2 우선순위 배타).

**⚠️ 코어 예외 (§1.5 인터페이스 조항):** 코어 편성은 ③ 이 소유하며 ③ 이 코어 후보의 `strategyKey` 를 `'core-monthly-factor'` 상수로 심는다. ④ 는 §7.2 의 우선순위 배타 절차를 **`capitalBucket !== 'core'` 후보에만** 적용하고, 코어 후보의 `strategyKey` 는 상수 검증만 하고 그대로 통과시킨다.

**사용자 GUI 편집 대상 명확화 (D5·D6):**
- ✅ 편집 가능: `settings.<regime>_strategy_keys` 배열 (새틀라이트 전략 우선순위 · 국면별 3벌)
- ✅ 편집 가능: `settings.<regime>_max_positions` (국면 상한 · 국면별 3벌)
- ✅ 편집 가능: `settings.<regime>_exposure_pct` (국면 노출 상한 · 국면별 3벌)
- ❌ 편집 불가: 코어 상수 `'core-monthly-factor'` (③ 소유)
- ❌ 편집 불가: 코어 자금 배분 `core_pct`·`satellite_pct` (② 소유 · § 별도)

### 7.4 데몬의 후보 루프 (`daemon.mjs:622` 지점) **취소** (5회차 X10)

**5회차 결정:** ④ 는 `daemon.mjs` 후보 루프를 개정하지 않는다. § 6.5 시그니처 변경이 취소된 이상 후보별 `strategies` 재조회도 취소.

**② 승인 시점 그대로 유지:**
```javascript
const regimeParams = currentRegimeParams(regime)
for (const c of candidates) {
  const sig = evaluateEntry(c, q.price, portfolio, regimeParams)
}
```

**근거:** 후보의 embedded 값 (`c.stopLoss`·`c.takeProfit`·`c.trailingStop`·`c.budgetKRW`) 이 §7.2 절차 5 에서 이미 배정된 전략 파라미터로 계산됐다 · tick 시점에 `strategies[c.strategyKey]` 를 다시 조회할 필요 없다. 이중 진실 회피.

**⚠️ 하지만 §7.5 (`positions[].strategy_key`) 는 여전히 개정 대상** — 진입 시점 `strategy_key` 를 후보 배정값으로 심어야 SystemDesign §5.2.1 이 실현된다. embedded 값은 tick 판정 원천이고, `strategy_key` 는 rollover (§11) · 감사·표시 원천.

### 7.5 데몬 진입 시점 태그 (`daemon.mjs:655` 지점)

**② 승인 시점:**
```javascript
strategy_key: activeStrategyKey,  // tick 시점 국면 활성 전략 (단일)
```

**④ 후:**
```javascript
strategy_key: c.strategyKey,  // 후보에 배정된 전략 (§7.2 결과) · 진입 당시 확정 · 이후 불변
```

**이 한 줄이 SystemDesign §5.2.1 의 실제 실현 메커니즘이다** (개정 근거 반드시 명시).

**경로 불변식 (C6 반영 · `c.strategyKey === undefined` 도달 불가 근거):**

이 대입 지점에 도달한 후보 `c` 는 다음 두 게이트를 순서대로 통과했다:
1. **§7.4 후보 루프 fail-closed** — `resolveParamsForCandidate(c)` 가 `null` 인 경우 (즉 `typeof c.strategyKey !== 'string'` 또는 `strategies[c.strategyKey]` 미존재) `continue` 로 진입 판정 자체를 건너뛴다. 이 지점을 통과한 후보는 반드시 `typeof c.strategyKey === 'string' && strategies[c.strategyKey] != null`.
2. **§8.1·§8.2 apply-plan 필수 필드 검증** — `strategyKey` 가 문자열 아니거나 strategies FK 위반이면 계획 파일이 저장되지 않는다. 데몬이 로드한 계획의 모든 후보는 두 조건을 만족.

**결론:** `c.strategyKey === undefined` 는 도달 불가 · defensive assert 불필요. §7.4 fail-closed 게이트가 유일한 방어이고 그것으로 충분하다.

**만일 이 불변식이 깨지면:** `positions[].strategy_key = undefined` 가 저장돼 rollover-lines · settle-day 가 전략 조회에서 `strategies[undefined]` 를 만난다. 매도 판정은 embedded 값이라 위험 없지만 로그·미러가 `active_strategy_key = null` 로 조용히 채워진다. 이 경로가 관측되면 §7.4 게이트가 뚫린 것 · 즉시 스펙 개정 대상.

---

## 8. `apply-plan.mjs` 검증 확장

### 8.1 신규 필수 필드 검증

`scripts/apply-plan.mjs` 후보 검증 절 (§78~) 에 추가:

```javascript
// strategyKey — ④ 신설 · 필수 필드
if (typeof c.strategyKey !== 'string' || c.strategyKey.length === 0) {
  push(at('strategyKey'), '문자열 필수 (strategies FK)')
}
```

### 8.2 `strategyKey` FK 검증 (strategies 조회 · fail-closed)

`apply-plan` 은 로컬 `state/strategies.json` 을 로드해 검증:
```javascript
const strategies = loadStrategies()  // engine/state.mjs 재사용

// ⚠️ fail-closed: strategies 로드 실패는 exit 1 · 계획 저장 금지
//   근거: strategies 없이 계획을 통과시키면 데몬이 후보를 전부 스킵하고
//   (§7.4 resolveParamsForCandidate → null → continue) 사용자는 "계획 확정"
//   카톡을 받은 뒤 장이 열려도 진입 0건이 된다. ②③ fail-closed 축과 정면 충돌.
if (!strategies) {
  push('root', 'strategies 로드 실패 · 계획 검증 불가 (`state/strategies.json` 확인 필요)')
  // apply-plan.mjs 는 errors.length > 0 이면 exit 1 · 계획 파일 저장 안 함
}

if (typeof c.strategyKey === 'string' && strategies) {
  const s = strategies[c.strategyKey]
  if (!s) push(at('strategyKey'), `strategies 에 없음: ${c.strategyKey}`)
  else if (s.active === false) push(at('strategyKey'), `비활성 전략: ${c.strategyKey}`)
  else if (!s.allowed_regimes.includes(plan.regime)) {
    push(at('strategyKey'), `국면 ${plan.regime} 미허용: ${c.strategyKey}`)
  }
}
```

**부팅 초·마이그레이션 직후 대비:** `strategies.json` 은 `0006_strategies_and_settings.sql` 이 시딩 · 미러가 첫 tick 에 로컬로 복제한다. `state/strategies.json` 이 비어 있는 상태는 최초 설치 직후 데몬이 한 번도 안 돌아본 순간뿐 — 이 상태에서 `build-plan` 을 돌리는 것 자체가 오류이므로 fail-closed 가 맞다. 사용자에게 명확한 exit 문구로 안내한다.

### 8.3 국면 노출 상한 검증 (§6.2)

**`baseEquityKRW` 원천:** `plan.capitalPlan.baseEquityKRW` (② 아카이브 §354 잠금 필드 · ④ 가 build-plan 에서 실구현). 폴백 없음 — 필드가 없거나 이상값이면 exit 1 (fail-closed).

**실측 함수명 (2026-08-30 · D4 정정):**
- `getOrderableCash` — 실존 (`engine/kis/balance.mjs:179`). 이미 `apply-plan.mjs:24` 에서 임포트.
- ~~`orderableCashFromKIS`~~ — **함수 없음** (2회차 스펙 오기). 위 실존 함수 사용.
- ~~`sumHoldingsValue`~~ — **함수 없음** (신설 필요 없음 — 재계산 축을 삭제하므로 · D2 반영).
- ~~`loadPositions`~~ — `engine/state.mjs` 에 **없음** (`positionsPath` 만 존재). 필요 시 `readJSON(positionsPath())` 로 직접 로드.

**검증 순서 (D7 반영):** `factor` 축소 (`apply-plan.mjs:277`) **이전** 에 수행. 근거는 §6.2 마지막 절 참조.

```javascript
// 국면 노출 상한 검증 (④ 신설 · B-3 안전장치 · D7: factor 축소 이전 수행)
const settings = loadSettings()

// capitalPlan.baseEquityKRW 필수 검증 (④ 신설 · §6.2 소유 · D3 필드명 정정)
const baseEquityKRW = plan.capitalPlan?.baseEquityKRW
if (typeof baseEquityKRW !== 'number' || !Number.isFinite(baseEquityKRW) || baseEquityKRW <= 0) {
  push('capitalPlan.baseEquityKRW', `숫자 · 양수 · finite 필수 (현재: ${baseEquityKRW})`)
  // ⚠️ plan.cashKRW 폴백 금지 — 주문가능현금은 이월 보유가 있으면 원금보다 작아 국면
  //   노출 상한이 사용자 의도보다 좁게 걸린다. build-plan 이 계산 안 했으면 exit 1.
}

// D2 반영: 세 원천 확산 회피 위해 apply-plan 재계산 축은 삭제.
// build-plan · daemon 이 이미 동일 산식 (② §152 · daemon.mjs:1326) 을 갖고 있고,
// apply-plan 이 세 번째 원천을 만들면 확산이라 리뷰어 D2 지적이 정확.
// 관측 축 (경고 로그) 은 데몬 establishBaseEquity 시각에 별도로 심는다 (§6.2 마지막 절).

// 노출 상한 검증 (검증 순서: factor 축소 이전 · D7)
if (settings && Number.isFinite(baseEquityKRW) && baseEquityKRW > 0) {
  const exposurePct = settings[`${plan.regime.toLowerCase()}_exposure_pct`]
  if (typeof exposurePct === 'number') {
    const cap = baseEquityKRW * (exposurePct / 100)
    const sum = plan.candidates.reduce((s, c) => s + (c.budgetKRW ?? 0), 0)
    if (sum > cap) {
      push('candidates', `국면 ${plan.regime} 노출 상한 ${cap}KRW 초과 (합계 ${sum}KRW)`)
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────
// 4회차 D6 → 5회차 X5: fail-closed 정정
//
// ② 아카이브가 잠근 두 부등식:
//   §647: coreBudgetKRW + satelliteBudgetKRW ≤ baseEquityKRW ± 1
//   §684: Σ candidates[].budgetKRW ≤ baseEquityKRW ± 1
//
// 5회차 X5: ② 구현이 완료됐다 (`engine/mirror/map.mjs` · `scripts/build-plan.mjs`
// · `apply-plan.mjs` · `core-monthly.mjs` · `settle-day.mjs` grep 매치 존재).
// 4회차 D6 이 `?? 0` fail-open 으로 두 필드 부재를 통과시켜 부등식이
// vacuous (0 + 0 ≤ baseEquityKRW 항상 참) 였다. 5회차는 두 필드를 **필수** 로
// 잠근다 — 부재 시 exit 1.
//
// ± 1 이유 (② §688): 예산은 원 단위 정수 · floor 로 인한 자연 오차 허용.
// ─────────────────────────────────────────────────────────────────────────
if (Number.isFinite(baseEquityKRW) && baseEquityKRW > 0) {
  // 5회차 X5: 필수 필드 잠금 (fail-closed). 부재·이상값 → exit 1.
  const coreBudgetKRW      = plan.capitalPlan?.coreBudgetKRW
  const satelliteBudgetKRW = plan.capitalPlan?.satelliteBudgetKRW

  if (typeof coreBudgetKRW !== 'number' || !Number.isFinite(coreBudgetKRW) || coreBudgetKRW < 0) {
    push('capitalPlan.coreBudgetKRW', `숫자 · 0 이상 · finite 필수 (현재: ${coreBudgetKRW}) · ② §647 계약`)
  }
  if (typeof satelliteBudgetKRW !== 'number' || !Number.isFinite(satelliteBudgetKRW) || satelliteBudgetKRW < 0) {
    push('capitalPlan.satelliteBudgetKRW', `숫자 · 0 이상 · finite 필수 (현재: ${satelliteBudgetKRW}) · ② §647 계약`)
  }

  // 위 검증이 통과한 경우에만 부등식 검사 (fail-open 회피 · X5)
  if (
    typeof coreBudgetKRW === 'number' && Number.isFinite(coreBudgetKRW) && coreBudgetKRW >= 0 &&
    typeof satelliteBudgetKRW === 'number' && Number.isFinite(satelliteBudgetKRW) && satelliteBudgetKRW >= 0
  ) {
    // § 647: coreBudgetKRW + satelliteBudgetKRW ≤ baseEquityKRW ± 1
    if (coreBudgetKRW + satelliteBudgetKRW > baseEquityKRW + 1) {
      push(
        'capitalPlan.baseEquityKRW',
        `coreBudgetKRW + satelliteBudgetKRW (${coreBudgetKRW + satelliteBudgetKRW}) > baseEquityKRW (${baseEquityKRW}) + 1 · ② §647 위반`,
      )
    }
  }

  // § 684: Σ candidates[].budgetKRW ≤ baseEquityKRW ± 1
  // (실측 apply-plan.mjs:80·588·643 옵셔널 가드 패턴을 따른다 · B-13 정정)
  const sumBudget = (plan.candidates ?? []).reduce((s, c) => s + (c.budgetKRW ?? 0), 0)
  if (sumBudget > baseEquityKRW + 1) {
    push(
      'candidates',
      `Σ candidates[].budgetKRW (${sumBudget}) > baseEquityKRW (${baseEquityKRW}) + 1 · ② §684 위반`,
    )
  }
}
```

**`--no-price-check` · `--no-cash-check` 와의 관계:** 두 플래그는 KIS 조회만 건너뛴다. `capitalPlan.baseEquityKRW` 검증은 로컬 계획 파일만 필요하므로 어떤 플래그와도 무관하게 수행한다. 재계산 축을 삭제해 KIS 조회 실패가 회피 경로가 되지 않는다 (D2 반영 · 2회차 지적 해소).

### 8.4 국면 상한 검증 (§6.3)

```javascript
if (settings) {
  const maxPos = settings[`${plan.regime.toLowerCase()}_max_positions`]
  if (typeof maxPos === 'number' && plan.candidates.length > maxPos) {
    push('candidates', `국면 ${plan.regime} 후보 수 상한 ${maxPos} 초과 (${plan.candidates.length})`)
  }
}
```

### 8.5 `DOWNTREND` 게이트 유지 (변경 없음)

`apply-plan.mjs:72` 의 `plan.regime === 'DOWNTREND' && candidates.length > 0` 거부는 그대로. `strategyKey` 필드 여부와 무관.

---

## 9. 하트비트 표시 (`activeStrategyKey`)

### 9.1 다전략 상황에서 하트비트가 뭐를 보여주나

**② 승인 시점:** `daemon_heartbeat.active_strategy_key` = 국면 활성 전략 1개.
**④ 후:** 여전히 **첫 번째 전략 1개** 를 심는다 (`resolveActiveStrategies(...).list[0]?.key`).

**해석 축 명시 (R2 반영):** 이 필드가 심는 값은 **"사용자가 우선순위로 지정한 첫 번째 활성 전략"** 이다. 국면에 활성 전략이 3개면 그 중 첫 번째만 하트비트에 뜬다. 이 값은:
- **하트비트 관측용 로그** — 데몬이 어느 국면에서 뭘 우선순위로 두고 있는지 요약.
- **진입 판정 원천이 아니다** — 실제 진입은 `plan.candidates[].strategyKey` 별로 결정 (§7.2).
- **매도 판정 원천이 아니다** — 매도는 `positions[].strategy_key` 진입 당시 값 (SystemDesign §5.2.1).
- **`list.length === 0` 이면 `null`** — 하트비트는 null 을 그대로 미러 push · 웹은 "활성 전략 없음" 뱃지 표시.

**"활성 전략 목록 전체" 는 어디에?** `settings.<regime>_strategy_keys` 배열이 소유. 웹·GUI 는 이 배열을 별도로 조회해서 목록 표시 (§9.1 웹 표시 절 참조 · §10.3 GUI 화면).

**이유 (하트비트를 배열로 안 바꾸는 이유):**
- 하트비트는 로그성 표시 · 진짜 진입 규칙 원천이 아님 (SystemDesign §5.2.1)
- 다전략 전체를 하트비트에 심으면 스키마가 `text[]` 로 바뀌고 mirror · 웹 · GUI 전 소비자가 개정 대상
- 사용자가 GUI 에서 국면별 활성 전략 목록을 언제든 볼 수 있음 (§10 화면)

**웹 표시 (`shared/components/OperatingRulesCard.tsx` · 5회차 R-6 라벨 정정):**
- **라벨: "우선순위 첫 번째"** (기존 "지금 사용 중" 은 단수 전략 시대 표현이라 다전략에서 오독) = `activeStrategyKey` 1개 표시
- 이 국면의 전체 활성 목록 = `settings.<regime>_strategy_keys` 배열 표시 (신설 · 조회만) · 라벨: "활성 전략 (우선순위 순)"

### 9.2 mirror push (변경 없음)

`engine/mirror/map.mjs:346` `active_strategy_key: str(activeStrategyKey)` 그대로.
- 배열 push 하지 않음 (스키마 변경 회피)

---

## 10. GUI 전략 편집 화면 확장

### 10.1 화면 위치 (신설 탭 없음)

`gui/renderer/src/App.tsx:278` 의 `운용 원칙 · 전략 관리` 탭 안 · 기존 `<StrategiesView />` 컴포넌트를 개정.

**신설 탭을 만들지 않는 이유:**
- CLAUDE.md 확정: **"새 화면은 카드가 아니라 탭으로 더한다"** — 이 규약은 **웹·GUI 대칭이 있는 화면에 대해서만** 성립. 전략 편집은 GUI 전용이므로 탭 신설이 대칭 강제를 위반.
- 옛 `StrategiesView` 가 이미 이 탭 안에 있음 · 확장이 자연.

### 10.2 GUI 화면 shape 확장

**② 승인 시점 (`gui/renderer/src/hooks/useStrategies.ts:33`):**
```typescript
export interface Mapping {
  id: 1
  uptrend_strategy_key: string
  sideways_strategy_key: string
  correction_strategy_key: string
}
```

**④ 후:**
```typescript
export interface Mapping {
  id: 1
  uptrend_strategy_keys:    string[]
  sideways_strategy_keys:   string[]
  correction_strategy_keys: string[]
  uptrend_max_positions:    number
  sideways_max_positions:   number
  correction_max_positions: number
  uptrend_exposure_pct:     number
  sideways_exposure_pct:    number
  correction_exposure_pct:  number
}
```

### 10.3 화면 UX (StrategiesView 확장 · 3회차 D5·D6 재작성)

**국면별 새틀라이트 전략 편집 카드 3벌 (UPTREND · SIDEWAYS · CORRECTION):**

각 카드는 **새틀라이트 전략만** 편집한다 (`settings.<regime>_strategy_keys` 배열). 코어 전략은 편집 UI 대상이 아니다 (§1.5 · §7.3 GUI 편집 대상 명확화).

각 카드는:
1. **활성 새틀라이트 전략 목록** (우선순위 순서 · 드래그로 순서 변경 · 각 행에 삭제 버튼)
2. **전략 추가 셀렉트** — 다음 조건을 모두 만족하는 `strategies` 원소:
   - `allowed_regimes` 에 해당 국면 포함
   - `active === true` (또는 필드 미존재)
   - `strategy_key !== 'core-monthly-factor'` (**코어 상수는 배열 편집 대상 아님** · D5·D6)
   - 이미 목록에 없음
3. **국면 상한** (숫자 입력 · `<regime>_max_positions`)
4. **국면 노출 상한 %** (숫자 입력 · 0~100 · `<regime>_exposure_pct`)

**저장 버튼 = 4개 필드 (배열 · 상한 2벌) 한 번에 커밋.**

**코어 전략 표시 영역 (별도 · 편집 불가):**
- `strategies` 테이블 조회 화면에 `core-monthly-factor` 를 별도 카드로 표시
- 배지: "③ 월간 팩터 코어 · GUI 편집 대상 아님"
- 파라미터 (stop_loss_pct 등) 는 read-only 표시
- 이 카드는 어느 국면 카드에도 속하지 않는다 (모든 국면 공통 · `allowed_regimes: ['UPTREND', 'SIDEWAYS', 'CORRECTION']`)

**DOWNTREND 는 편집 카드에서 제외** (0006 `no_downtrend_strategy` check 정합).

### 10.4 GUI main 검증 (`gui/main/strategyFile.ts::validateMapping` 확장)

**시그니처 유지 (실측 · `gui/main/strategyFile.ts:244~278`):** 옛 함수는 `(input: unknown, strategies: Record<string, Strategy>)` 2인자를 받고 `{ ok: true; value: Mapping } | { ok: false; error: string }` 를 반환한다. L264 에서 `if (!strategies[trimmed])` 로 배열 원소가 실재 strategies 에 있는지 검증 — GUI 저장 시점에 잘못된 key 를 잡아 데몬 재기동 후 fail-closed 로 늦게 관측되는 것을 막는다. ④ 는 이 시그니처를 유지하고 배열 컬럼 · 상한 컬럼 검증만 추가한다.

```typescript
export function validateMapping(
  input: unknown,
  strategies: Record<string, Strategy>,
): { ok: true; value: Mapping } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: '매핑 객체가 필요합니다.' }
  }
  const mm = input as Record<string, unknown>
  if (mm.id !== 1) return { ok: false, error: 'mapping.id 는 1 이어야 합니다.' }

  const out: Record<string, unknown> = { id: 1 }

  for (const regime of ['uptrend', 'sideways', 'correction'] as const) {
    // 배열 컬럼
    const arr = mm[`${regime}_strategy_keys`]
    if (!Array.isArray(arr) || arr.length === 0) {
      return { ok: false, error: `${regime}_strategy_keys: 원소 1개 이상 배열이 필요합니다.` }
    }
    const trimmedArr: string[] = []
    for (const k of arr) {
      if (typeof k !== 'string' || k.trim() === '') {
        return { ok: false, error: `${regime}_strategy_keys: 비어있지 않은 문자열이 필요합니다.` }
      }
      const trimmed = k.trim()
      // 코어 상수는 새틀라이트 배열에 넣을 수 없음 (3회차 D5·D6 · §1.5 · §7.3)
      // 코어는 ③ 이 심는 상수 · 사용자 GUI 편집 대상 아님
      if (trimmed === 'core-monthly-factor') {
        return { ok: false, error: `${regime}_strategy_keys: 'core-monthly-factor' 는 코어 상수 · 새틀라이트 배열에 넣을 수 없음` }
      }
      // 실측 시그니처 유지: 배열 원소 각각이 strategies 에 실재하는지 검증
      // (기존 함수 L264 규약 · GUI 저장 시점에 잡아야 데몬 재기동 후 fail-closed 를 피한다)
      if (!strategies[trimmed]) {
        return { ok: false, error: `${regime}_strategy_keys: '${trimmed}' 전략이 존재하지 않습니다.` }
      }
      trimmedArr.push(trimmed)
    }
    // 중복 검사 (trim 후)
    if (new Set(trimmedArr).size !== trimmedArr.length) {
      return { ok: false, error: `${regime}_strategy_keys: 중복된 전략 키가 있습니다.` }
    }
    out[`${regime}_strategy_keys`] = trimmedArr

    // 국면 상한 (정수 · 0 이상)
    const maxP = mm[`${regime}_max_positions`]
    if (typeof maxP !== 'number' || !Number.isInteger(maxP) || maxP < 0) {
      return { ok: false, error: `${regime}_max_positions: 0 이상 정수가 필요합니다.` }
    }
    out[`${regime}_max_positions`] = maxP

    // 국면 노출 상한 (0~100)
    const expP = mm[`${regime}_exposure_pct`]
    if (typeof expP !== 'number' || !Number.isFinite(expP) || expP < 0 || expP > 100) {
      return { ok: false, error: `${regime}_exposure_pct: 0~100 숫자가 필요합니다.` }
    }
    out[`${regime}_exposure_pct`] = expP
  }

  return { ok: true, value: out as Mapping }
}
```

**두 축 방어 (GUI + DB · 5회차 R-2 정당화 근거 정정):**
- **GUI main (`validateMapping`)** — 저장 시점 축 · shape · `strategies[k]` 존재 · 중복 · 상한 범위를 모두 잡는다. **매매 경로의 유일한 방어축** — 데몬은 로컬 `state/strategies.json`·`state/settings.json` 만 읽고 Supabase 를 조회하지 않으며 (`engine/mirror/` 는 push 전용 · `.select(` 0건 실측), GUI 저장 실패가 곧 로컬 파일 저장 실패다. 사용자가 UI 에서 저장 성공 응답을 받고도 데몬 재기동 시 fail-closed 로 잡히는 최악 시나리오 방지.
- **DB 트리거 (`check_strategy_keys_exist`)** — **웹 표시본 보호축** · 매매 경로가 아니다. 데몬은 이 트리거를 통과하지 않는다 · 하지만 웹 조회 (다른 사용자 화면·미러 push 후 재조회) 가 잘못된 배열을 보면 안 되므로 필요. 수동 SQL·미러 재적용 등 GUI 를 우회하는 경로도 이 축이 잡는다.
- 두 축은 중복이 아니라 **경로 분리** — GUI 저장 시점 축이 없으면 매매가 깨지고, DB 트리거가 없으면 웹 표시본이 오염된다. **D5 (§5.2 코어 상수 필터) 도 마찬가지 근거** — GUI 저장을 우회한 경로 (수동 SQL · 옛 파일 이월) 로 새틀라이트 배열에 코어 상수가 들어와도 `resolveActiveStrategies` 절차 6 첫 검사가 잡는다.

### 10.5 데몬 가동 중 잠금 유지

`StrategiesView.tsx` 헤더 주석: **"데몬 가동 중 잠금 (§⑦ `race:` 방어)"** — ④ 도 그대로 유지.
- 데몬이 부팅 시점 캐시 (`strategies` · `settings`) 를 사용하므로 편집 즉시 반영되지 않음 · 재기동 유도.

### 10.6 웹에는 만들지 않는다 (변경 없음)

`frontend/` 에는 다전략 편집 UI 를 신설하지 않는다. 웹은 다음만 조회:
- 국면별 활성 전략 배열 (읽기 전용 표시)
- 국면 상한 · 노출 상한 (읽기 전용 표시)

**웹 shape 확장:**
`frontend/` 의 settings 소비 지점 (있다면) 은 배열 shape 로 개정 · 편집 UI 는 만들지 않음.

---

## 11. Rollover 전략 보존 규약 (5회차 X8·R-3 · 사용자 결정으로 ④ 범위 편입)

**목적:** SystemDesign §5.2.1 "진입 당시 전략 유지" 의 **rollover 축 실현 메커니즘**. `scripts/rollover-lines.mjs` 가 새틀라이트 포지션의 익일 손절·익절선을 재배치할 때, `regime.params` (국면값) 이 아니라 **진입 당시 `positions[].strategy_key`** 로 조회한 전략 파라미터를 원천으로 삼는다.

**해결 대상 (B-9):** 실측 (`scripts/rollover-lines.mjs:131`) `params = regime.params` · L239 `newStop = closingPrice × (1 + params.stopLossPct/100)` · L252 `newTp1 = avgPrice × (1 + params.takeProfit1Pct/100)`. 서로 다른 전략으로 진입한 새틀라이트 포지션의 embedded 손절·익절이 익일 전부 **국면값으로 덮인다** — ④ 가 §5.2.1 의 "실현 메커니즘" 이라 선언한 축이 하루 만에 깨진다. 시나리오 E (§15.2) 는 현행 코드에서 실패.

**⚠️ 코어는 ③ 이 이미 소유:** 실측 (`rollover-lines.mjs:213~215`) `if (pos.capitalBucket === 'core') return { ...pos, rolloverChanges: [...] }` 선행 가드 존재 · **④ 는 새틀라이트 쪽만 개정**.

### 11.1 새 원천 규약

```javascript
// scripts/rollover-lines.mjs — rollover() 함수 안 · 코어 가드 (:213) 통과 후
// 기존: const params = regime.params (파일 상단 :131 에서 로드)
// ④ 후: 진입 당시 전략 파라미터로 대체

function rolloverParamsFor(pos, regime, strategies, log) {
  // 층 1: 정상 경로 — 진입 당시 strategy_key 로 조회
  const key = pos.strategy_key
  if (typeof key === 'string' && key.length > 0 && strategies?.[key]) {
    const s = strategies[key]
    // 실측 (engine/daemon.mjs:395~407) strategyToParams 순수 매핑 재사용
    return {
      source: `strategy:${key}`,
      stopLossPct:     s.stop_loss_pct,
      takeProfit1Pct:  s.take_profit_1_pct,
      trailingStopPct: s.trailing_stop_pct,
    }
  }

  // 층 2: fail-safe 승계 — strategy_key 없음 · strategies 조회 실패 → 국면값
  //   옛 포지션 (② 이전 · strategy_key 문자열/null) · 미러 이월 등에서 발생.
  //   기존 params 을 유지하는 것이 안전 방향 — 리스크 로직을 급변시키지 않고
  //   경고만 남긴다. eodExit 로 이 포지션은 자연 청산되거나 다음 tick 손절이 잡음.
  log(`⚠️ ${pos.ticker} rollover: strategy_key=${key} 조회 실패 · 국면값으로 fallback`)
  return {
    source: `regime-fallback:${regime.regime}`,
    stopLossPct:     regime.params.stopLossPct,
    takeProfit1Pct:  regime.params.takeProfit1Pct,
    trailingStopPct: regime.params.trailingStopPct,
  }
}
```

### 11.2 손절·익절선 재배치 (기존 계산식은 그대로 · 원천만 교체)

**손절선 (기존 `rollover-lines.mjs:239·246` 계산식 유지):**
```javascript
const params = rolloverParamsFor(pos, regime, strategies, log)  // ④ 신설
// ... 기존 로직 그대로 ...
const newStop = closingPrice * (1 + params.stopLossPct / 100)
if (!isValidStop(newStop, closingPrice)) { /* 층 2 유지 */ }
else if (!pos.stopLoss?.price || newStop > pos.stopLoss.price) {
  //  ★ 손절선 상향만 허용 · 하향 금지 (운영규칙 2 · ARCHITECTURE §6.4) — 유지
  patch.stopLoss = { price: floorToTick(newStop, pos.market), pct: params.stopLossPct, rolledOver: true }
}
```

**익절선 (기존 `rollover-lines.mjs:252` 계산식 유지):**
```javascript
// pnlPct -2~0 분기 — 익절만 재계산
if (pos.takeProfit?.[0] && !pos.takeProfit[0].filled) {
  const newTp1 = pos.avgPrice * (1 + params.takeProfit1Pct / 100)  // strategy params 원천
  if (!isValidTp(newTp1, pos.avgPrice)) { /* 층 2 유지 */ }
  else {
    patch.takeProfit = pos.takeProfit.map((t, i) =>
      i === 0 ? { ...t, price: ceilToTick(newTp1, pos.market), pct: params.takeProfit1Pct, rolledOver: true } : t,
    )
  }
}
```

**트레일링 (활성 상태에서만 · 기존 로직 유지):** 활성 시 `params.trailingStopPct` 를 그대로 승계 (기존 코드 그대로).

### 11.3 국면 변경 처리

**Q: 국면이 UPTREND → SIDEWAYS 로 바뀌면 새틀라이트 포지션의 손절·익절은?**

- **A (④ 확정):** 진입 당시 전략 (`positions[].strategy_key`) 파라미터로 계속 재배치. 국면 변경은 **신규 진입** 게이트에만 영향 (§6.1 `currentRegimeParams`) · 이미 잡힌 포지션은 SystemDesign §5.2.1 로 보호.
- **손절선 상향 규약은 국면 무관:** 국면이 바뀌어 새 전략의 손절폭이 좁아졌더라도 (예: UPTREND -4% → SIDEWAYS -3%) 이미 진입한 포지션의 손절선은 **기존 전략 -4%** 로 재계산하고 상향만 허용. 좁힌 값이 기존 값보다 위면 (더 엄격) 상향 적용 · 아래면 (더 느슨) 유지.

### 11.4 fail-safe 층별 정의

| 층 | 조건 | 동작 | 로그 |
|---|---|---|---|
| 층 1 | `strategy_key` 유효 · `strategies[key]` 존재 | 그 전략 파라미터로 재계산 | `strategy:<key>` |
| 층 2 | `strategy_key` 부재/null · 또는 조회 실패 | 국면 파라미터 (`regime.params`) 로 재계산 · 경고 로그 | `regime-fallback:<regime>` |
| 층 3 | 재계산 결과가 `isValidStop`/`isValidTp` 실패 (기존 규약) | 기존 값 유지 · 경고 | `기존 값 유지` |

**층 2 정당화:** 옛 포지션 (② 마이그레이션 이전 · `strategy_key = null` 또는 사람 문자열) 은 강제 청산 없이 자연 청산 (`holdingDays > 5 && pnlPct < 2`) 으로 회수된다. 국면값 fallback 은 **급변 아닌 유지 방향** — 4회차까지 이 코드가 이미 국면값을 썼기 때문에 옛 포지션 입장에서는 동작 변화 0. 신규 포지션만 층 1 이 우선한다.

### 11.5 `strategies` 로드 실패 시

**규약:** `rollover-lines.mjs` 는 `strategies` 로드 실패 시 **exit 하지 않고** 전 포지션이 층 2 (국면값) 로 재배치. 근거:
- rollover 는 EOD 배치 · 실패 시 다음 날 매매가 조용히 국면값으로 돌아가면 진입 당시 전략 유지가 깨지는데, exit 하면 손절선 재배치 자체가 안 되어 더 위험 (전일 값 그대로 남으면 갭 상황 대응 불가).
- 경고 카톡 하루 1회 (`state/notif-rollover-strategies-fail-<date>.json` 마커).

### 11.6 코드 지점

**개정 대상:** `scripts/rollover-lines.mjs`
- **파일 상단 로드 확장:** 기존 `regime = readJSON(statePath('regime.json'))` 에 이어 `strategies = readJSON(statePath('strategies.json'))?.strategies ?? null` 로드 추가.
- **`rollover()` 함수 시그니처:** `rollover(pos, regime, strategies, log)` 로 확장 (기존 `pos, regime` 만 받던 것).
- **계산 원천:** L131 `const params = regime.params` 를 **삭제** · 함수 안에서 `rolloverParamsFor(pos, regime, strategies, log)` 호출로 대체.
- **매개변수 검증:** 기존 `PARAM_RULES` (L140~156) 는 층 2 fallback 원천 검증용이라 그대로 유지. 층 1 은 strategies FK 로 이미 CHECK 통과 (마이그레이션 `0006` · `0016`).

---

## 11B. 옛 포지션 시나리오 (마이그레이션 직후)

**① `positions[].strategy_key` 가 `default-uptrend` (② 승인 후 값):**
- ④ 마이그레이션 후에도 `default-uptrend` 는 여전히 `strategies` 에 존재 (0006 시딩)
- 매도 판정 파라미터는 embedded 값 (`positions[].stopLoss` · `takeProfit`) 이므로 영향 없음
- `holdingDays > 5` 룰 · ③ 코어 예외 그대로 적용
- **§11 rollover:** 층 1 (`strategy:default-uptrend`) 로 재배치 — 정상 경로

**② `positions[].strategy_key` 가 사람 문자열 (예: `"UPTREND · 20일선 +2.1%"` · 미러 도입 이전 값):**
- ② 마이그레이션에서 이미 정규화 대상 · ④ 는 추가 처리 없음
- 정규화 미완 포지션은 옛 규약대로 `holdingDays > 5` 룰로 자연 청산 (③ §8 코어 예외 미해당)
- **§11 rollover:** `strategies[key]` 조회 실패 → 층 2 (`regime-fallback`) · 4회차까지 동작과 동일 · 경고 로그만 추가

**③ `positions[].strategy_key` 가 `null` (0001 시절 · FK 부재):**
- FK NOT VALID 로 부여됨 (0006) · 새로 INSERT 되는 값만 강제
- 매도 판정은 embedded 값 사용 → 영향 없음
- **§11 rollover:** `typeof key === 'string'` 검사 실패 → 층 2 (`regime-fallback`) · 4회차까지 동작과 동일

---

## 12. 불변식

**진입 규약:**
1. 후보 `strategyKey` 는 계획 편성 시점에 확정 · `apply-plan` 이 검증 · 데몬은 그대로 소비 (임의 재배정 금지)
2. `positions[].strategy_key` 는 진입 시점 확정 · 이후 어떤 코드도 UPDATE 하지 않음 (SystemDesign §5.2.1)
3. 종목당 1전략 (같은 종목이 두 후보로 나오지 않음 · §7.2 우선순위 순서 배타)

**국면 상한:**
4. `plan.candidates.length ≤ settings.<regime>_max_positions` (`apply-plan` §8.4)
5. `sum(plan.candidates[].budgetKRW) ≤ plan.capitalPlan.baseEquityKRW × settings.<regime>_exposure_pct / 100` (`apply-plan` §8.3 · 4회차 D2 필드명 정정 · ② §354 잠금 필드)
6. `DOWNTREND` 게이트 유지 (`plan.regime === 'DOWNTREND'` → candidates 비어야 함 · CLAUDE.md 운영규칙 3)

**Fail-closed:**
7. `resolveActiveStrategies(...).list` 가 비면 → 신규 진입 0 · `activeStrategyKey === null` · `currentRegimeParams` 는 `paramsFor()` + **`regimeMaxPositions=0` + `regimeExposurePct=0` + `allowNewEntry=false`** 주입 (4회차 P4: `_list` 필드 제거 · 소비자 0건) · **카톡 경보 하루 1회** (3회차 D1 정정 · 2회차 C4 방향 오답 · fail-closed 정합)
8. ~~`resolveParamsForCandidate(c)` 가 null 이면 → 후보 스킵~~ **삭제 (5회차 X10 · §7.4 취소)** — 후보 루프에서 strategies 재조회 없음. 대신 §7.2 배정 단계에서 이미 걸러진다 (`matchesStrategy` false 인 후보는 계획에 포함되지 않음).
9. `strategies` 로드 실패 → `apply-plan` exit 1 · 계획 파일 저장 안 함 (C3 반영 · fail-open 폐기)
10. `plan.capitalPlan.baseEquityKRW` 필드 부재 · 이상값 · finite/양수 위반 → `apply-plan` exit 1 (3회차 D3 정정 · 2회차 C5 필드명 오답 · ② §354 잠금 필드 준수)
10b. **5회차 X5 신설:** `plan.capitalPlan.coreBudgetKRW`·`satelliteBudgetKRW` 필드 부재 · 이상값 · finite/음수 위반 → `apply-plan` exit 1 (② §647 계약의 실구현 · fail-open `?? 0` 제거)

**경로 불변식 (C6 반영):**
11. `strictestOf(list, field)` 는 `list.length > 0` 이 보장된 지점에서만 호출된다 (§6.4)
12. `positions[].strategy_key = c.strategyKey` 대입 지점에서 `c.strategyKey === undefined` 는 §7.2 배정 결과 (`matchesStrategy` 통과한 후보만 assigned 에 들어감) + apply-plan §8.1 필수 필드 검증으로 도달 불가 (§7.5 · 5회차 X10 후 근거 변경)

**하위호환:**
13. `settings._legacy` 는 폐기 유예 기간 유지 · ⑤ 완료 후 별도 마이그레이션에서 제거
14. 옛 `resolveActiveStrategy` 함수는 `resolveActiveStrategies(...).list[0]` 을 감싸는 wrapper 로 유지 (⑤ 후 삭제)

**독립성:**
15. `capitalPlan.forcedRebalance` 는 ④ 가 읽지도 쓰지도 않음 (③ 소유)
16. `warnings[]` code 화이트리스트는 ④ 가 확장하지 않음 (② 소유 · 필요 시 스펙 개정)
17. **코어 후보의 `strategyKey` 는 ③ 이 `'core-monthly-factor'` 고정 상수로 심고 ④ 는 상수 검증만 후 통과시킨다** (§1.5 · §7.2·§7.3 · 3회차 D5·D6 · ③ §315 잠금 계약 준수). ④ 는 이 상수를 마이그레이션 `0016` 에서 `strategies` 테이블에 시딩한다. 사용자 GUI 편집 대상이 아니다.

**Rollover 축 (5회차 X9 신설):**
18. **`rollover-lines.mjs` 새틀라이트 재배치는 `positions[].strategy_key` 를 원천으로 삼는다** (§11 · SystemDesign §5.2.1 의 rollover 축 실현). 층 1 (`strategies[key]`) → 층 2 (국면값 fallback + 경고) → 층 3 (기존 값 유지). 코어는 ③ §4.5.1 선행 가드로 재배치 없음.
19. **손절선 상향만 허용·하향 금지 (운영규칙 2 · ARCHITECTURE §6.4) 는 rollover 원천 변경과 무관하게 유지** — 국면 변경으로 새 전략의 손절폭이 좁아졌더라도 (더 엄격) 상향 · 넓어졌더라도 (더 느슨) 유지.
20. **`rollover-lines.mjs` 는 `strategies` 로드 실패 시 exit 하지 않는다** — 전 포지션이 층 2 (국면값) 로 재배치 · 카톡 경보 하루 1회. 근거는 §11.5.

---

## 13. 토큰 영향

**LLM 호출 증감:** **0회/일** (룰 기반)

- `resolveActiveStrategies` 순수 함수
- `apply-plan` 검증 확장 결정론적
- 후보 배정 규약 (§7.2) 결정론적 — `matchesStrategy` 순수 술어 · 사용자 GUI 편집 순서 = 우선순위
- **rollover 전략 보존 (§11 · 5회차 신설)** 결정론적 — `positions[].strategy_key` 로 조회 + fail-safe 층 2 국면값 fallback · LLM 호출 없음
- `trade-strategist` 프롬프트 개정 필요 (**후보에 `strategyKey` 필드를 채우도록 지시** · 채우는 규칙: "국면 활성 전략 목록 중 우선순위 순서로 각 후보 조건 만족하는 첫 전략") · 호출 횟수 증가 없음

---

## 14. 배정

| 작업 | 담당 에이전트 | 세부 |
|------|---------------|------|
| 스펙 확정·개정 (리뷰 반영) | `trading-planner` | 리뷰어 차단·권고 반영 후 재작성 |
| DB 마이그레이션 `0016_multi_strategy_settings.sql` | `trading-engineer` | §3.3 마이그레이션 스크립트 · FK 트리거 · 하위호환 컬럼 유지 · **`core-monthly-factor` 상수 시딩 (§3.3 §7 · 3회차 D5·D6)** · **`coalesce(array_length, 0) >= 1` CHECK (5회차 X6)** · **default 부여 순서 (5회차 R-5)** · `schema_version` 은 올리지 않음 (C1) |
| **`scripts/seed-strategies.mjs::STRATEGIES` 상수에 `core-monthly-factor` 시딩 (5회차 X7 · B-8)** | `trading-engineer` | **로컬 SSOT · 미러는 push 전용이라 이 상수가 없으면 apply-plan §8.2 FK 검증에서 코어 후보 전부 exit 1** · 마이그레이션 시딩값과 정확히 같은 값 유지 · `ensureLocalSeed` 는 기존대로 파일 존재 시 유지 (사용자 편집 보호) |
| `engine/state.mjs::loadSettings` 확장 | `trading-engineer` | §4.2 fail-safe 승계 로직 |
| `engine/state.mjs::resolveActiveStrategies` 신설 | `trading-engineer` | §5 · 옛 함수 wrapper 유지 (5회차 R-1: 정상 경로 warning 승계 없음) |
| `engine/daemon.mjs::currentRegimeParams` 개정 | `trading-engineer` | §6.1 · §6.3 · §6.4 · **fallback 시 `regimeMaxPositions=0`·`regimeExposurePct=0`·`allowNewEntry=false` + 카톡 경보 하루 1회 (3회차 D1)** |
| ~~`engine/daemon.mjs` 후보 루프 개정~~ ~~§7.4 `resolveParamsForCandidate`~~ **취소 (5회차 X10)** | — | ~~후보별 strategies 재조회~~ · **§7.5 `strategy_key: c.strategyKey` 만 개정** (진입 시점 후보 배정값을 심는다 — SystemDesign §5.2.1 rollover 축 실현의 원천) |
| ~~`engine/risk.mjs::evaluateEntry` 시그니처 확장~~ **취소 (5회차 X10)** | — | ~~§6.5 `candidateStrategyParams` 인자 추가~~ · **4인자 그대로 유지** · embedded 값이 tick 판정 원천 |
| `scripts/build-plan.mjs` `plan.capitalPlan.baseEquityKRW` 필드 심기 (3회차 D3) | `trading-engineer` | §6.2 · 기존 지역변수 (`orderableCash + holdingsValue`) 를 ② §354 잠금 필드에 저장 (탑레벨 신설 없음 · 3회차 D3) |
| `scripts/build-plan.mjs` 후보 편성 개정 (5회차 X1·X2·X3·X4 재작성) | `trading-engineer` | §7.1 후보에 `strategyKey` 필드는 이미 존재 (실측 · `planCandidate` 인자) · **§7.2 `matchesStrategy` 배정 술어 신설 (`evaluateEntry` 사용 안 함 · X1 순환 해소) · 첫 통과 전략의 파라미터로 embedded 값 (`stopLoss`·`takeProfit`·`positionSizePct`) 계산 · 호가는 `floorToTick(손절)`·`ceilToTick(익절)` (X2 · 실측 `:237~239` 유지) · 새틀라이트 tp2 필수 (X3) · 입력 순서 = 배정 순서 (X4)** · `capitalBucket !== 'core'` 만 · 코어 후보는 `'core-monthly-factor'` 상수 검증 후 통과 (3회차 D5·D6) · §6.2·§6.3 상한 검사 (factor 축소 이전 · 3회차 D7) |
| `scripts/apply-plan.mjs` 검증 확장 | `trading-engineer` | §8.1~§8.4 · `strategies` 로드 실패 fail-closed (§8.2 · C3) · **`plan.capitalPlan.baseEquityKRW`·`coreBudgetKRW`·`satelliteBudgetKRW` 필드 필수 잠금 (5회차 X5 · 4회차 D6 fail-open 정정)** · ② §647·§684 부등식 실구현 · 옵셔널 가드 (`plan.candidates?.length`) 패턴 준수 (B-13 · 실측 :80·588·643) |
| **`scripts/rollover-lines.mjs` 전략 보존 재배치 (5회차 X8 · §11)** | `trading-engineer` | **새틀라이트 재배치 원천을 `positions[].strategy_key` 로 전환 · `rolloverParamsFor` 함수 신설 · 코어 선행 가드 (`:213~215`) 는 ③ 이 이미 심었음 · 손절선 상향만 허용·하향 금지 유지 · `strategies` 로드 실패 fail-safe (층 2 국면값 fallback + 카톡 하루 1회 경보 · exit 없음)** |
| `engine/notify/kakao.mjs::notifyKakaoBlock` wrapper 신설 (3회차 D1) | `trading-engineer` | §6.1 fallback 경보 · 하루 1회 rate limit (`state/notif-strategy-fallback-<date>.json` 마커) · **rollover strategies 로드 실패 경보도 이 wrapper 재사용 (`state/notif-rollover-strategies-fail-<date>.json`)** |
| `trade-strategist` 프롬프트 개정 | `trading-planner` (프롬프트만) | 후보에 `strategyKey` 채우는 규칙 명시 (**새틀라이트만 · 코어는 ③ 이 상수 심음 · 3회차 D5·D6**) · tp2 필수 (X3) |
| `gui/main/strategyFile.ts::validateMapping` 확장 | `trading-engineer` | §10.4 · **코어 상수 `'core-monthly-factor'` 는 배열 원소로 거부 (§10.3 · 3회차 D5·D6)** · **`validateStrategy` 신설 (5회차 X3): 새틀라이트 전략의 `take_profit_2_pct > 0` 요구** |
| `gui/renderer/src/hooks/useStrategies.ts` shape | `trading-engineer` (타입만) | §10.2 `Mapping` interface |
| `gui/renderer/src/components/StrategiesView.tsx` 다전략 UI | `dashboard-designer` | §10.3 국면별 새틀라이트 편집 카드 · 코어 별도 표시 카드 (편집 불가 · 3회차 D5·D6) |
| `frontend/` settings 표시 확장 (배열 shape) | `dashboard-designer` | §10.6 조회 전용 |
| `engine/mirror/map.mjs` — 다전략 필드 push 여부 확인 | `trading-engineer` | 하트비트는 첫 번째 1개만 push (§9.2) · 배열 push 하지 않음 |
| 테스트 (test-gate.mjs G-N1~G-N15) | `trading-engineer` | §15 |
| 구현 리뷰 | `code-reviewer` | §16 |
| 커밋·배포 | `git-release-manager` | 사용자 요청 시 |

---

## 15. 검증 방법 (스펙 종결 요건)

### 15.1 `test-gate.mjs` 신설 케이스

**검증 방식 열 (R5 반영):**
- **unit** — `test-gate.mjs` 안에서 순수 함수 · 순수 상태 테스트로 완결. mock 설정만 있으면 됨.
- **scenario** — 드라이런 파일 시스템 준비 필요 (temp `STOCK_ROOT` · positions·plan·strategies 파일 조립). §15.2 시나리오 세트와 연동 가능.
- **sql** — `supabase/tests/` 또는 `supabase-selftest.mjs` · 실제 마이그레이션 실행 + INSERT/UPDATE 관측.

| ID | 검증 대상 | 코드 지점 | 성공 조건 | 방식 |
|---|---|---|---|---|
| G-N1 | `resolveActiveStrategies` 배열 순서 유지 | `engine/state.mjs` | `settings.uptrend_strategy_keys = ['a', 'b']` → `list[0].key === 'a'` | unit |
| G-N2 | 비활성 전략 배제 | 같음 | `strategies.a.active = false` → `list` 에서 제외 + warning | unit |
| G-N3 | 국면 미허용 전략 배제 | 같음 | `strategies.a.allowed_regimes = ['SIDEWAYS']` 인데 regime=UPTREND → 제외 | unit |
| G-N4 | 중복 key 제거 | 같음 | `['a', 'a', 'b']` → `list[0].key === 'a'` · `list.length === 2` | unit |
| G-N5 | DOWNTREND 자연 스킵 | 같음 | `regime.regime = 'DOWNTREND'` → `list.length === 0` · warnings 없음 · `regimeMaxPositions === 0` · `regimeExposurePct === 0` | unit |
| G-N6 | `settings` 로드 실패 fail-closed | 같음 | `settings = null` → `list.length === 0` · warnings 1건 (`'settings 없음'`) | unit |
| G-N6b | `currentRegimeParams` fallback shape (3회차 D1 · 2회차 C4 정정 · 4회차 P4 `_list` 삭제) | `engine/daemon.mjs` | `list.length === 0` 상태 → 반환값에 `regimeMaxPositions === 0` · `regimeExposurePct === 0` · `allowNewEntry === false` · **`_list` 필드 부재** (4회차 P4 · shrink) · **카톡 wrapper 1회 호출** (fake spy) | unit |
| G-N6c | fallback 카톡 rate limit (3회차 D1) | 같음 | 하루 첫 fallback → 카톡 1건 · 두 번째 fallback → 카톡 0건 (로그만) · 마커 파일 존재 확인 | scenario |
| G-N7 | `resolveParamsForCandidate` fail-closed | `engine/daemon.mjs` | `c.strategyKey` 없음 → null · 후보 스킵 | unit |
| G-N8 | `apply-plan` `strategyKey` 필수 | `scripts/apply-plan.mjs` | 후보에 `strategyKey` 없으면 exit 1 | scenario |
| G-N8b | `apply-plan` `strategies` 로드 실패 fail-closed (C3) | 같음 | `state/strategies.json` 파일 없음 → exit 1 · 계획 파일 저장 안 됨 | scenario |
| G-N9 | `apply-plan` 국면 노출 상한 초과 거부 (3회차 D3 필드명 · D7 검증 순서) | 같음 | `sum(budgetKRW) > plan.capitalPlan.baseEquityKRW × exposurePct/100` → exit 1 · **factor 축소 이전에 검증됨 확인** (축소 후 통과하는 케이스도 검증 실패로 잡아야 함) | scenario |
| G-N9b | `apply-plan` `plan.capitalPlan.baseEquityKRW` 필드 검증 (3회차 D3) | 같음 | 필드 없음 · 음수 · Infinity → exit 1 (`plan.cashKRW` 폴백 없음 · 탑레벨 `plan.baseEquityKRW` 도 폴백 아님) | scenario |
| G-N9c | ~~apply-plan 재계산 괴리 (2회차 C5)~~ **삭제됨 (3회차 D2)** | — | 재계산 축 제거 · 세 원천 확산 회피 · 대신 관측 축 (데몬 로그 경고) 은 G-N9d 로 이관 | — |
| G-N9d | 데몬 `establishBaseEquity` 관측 (3회차 D2 · 4회차 P2 카톡 승격) | `engine/daemon.mjs:1305` | 계획 파일 값과 데몬 계산 값이 5% 이상 벌어지면 **로그 경고 + 카톡 하루 1회** (exit 없음 · 마커 `state/notif-base-equity-diverge-<date>.json` 생성 · 두 번째 tick 은 카톡 0건) | scenario |
| G-N9e | ② §647 부등식 실구현 (4회차 D6) | `scripts/apply-plan.mjs` | `coreBudgetKRW + satelliteBudgetKRW = baseEquityKRW + 2` 로 조작 → exit 1 · 에러 메시지에 `② §647 위반` 포함 · `± 1` 오차 내는 통과 | scenario |
| G-N9f | ② §684 부등식 실구현 (4회차 D6) | 같음 | `Σ candidates[].budgetKRW = baseEquityKRW + 2` → exit 1 · `② §684 위반` 포함 · `± 1` 통과 | scenario |
| G-N10 | `apply-plan` 국면 상한 초과 거부 | 같음 | `candidates.length > <regime>_max_positions` → exit 1 | scenario |
| G-N10b | `resolveActiveStrategies` 코어 상수 필터 (4회차 D5) | `engine/state.mjs` | `settings.uptrend_strategy_keys = ['core-monthly-factor', 'default-uptrend']` (수동 SQL 우회 시나리오) → `list` 에 코어 상수 미포함 · warnings 1건 (`'새틀라이트 배열에 코어 상수 유입'`) · `default-uptrend` 만 통과 | unit |
| G-N11 | `positions[].strategy_key = c.strategyKey` | `engine/daemon.mjs:655` | 진입 시점 후보 배정값이 그대로 태그됨 (`c.strategyKey === 'aggressive-momentum'` → `positions[0].strategy_key === 'aggressive-momentum'`) | scenario |
| G-N11e | `build-plan` 종목 단위 배정 embedded 계산 (4회차 D4) | `scripts/build-plan.mjs::planCandidate` | `settings.uptrend_strategy_keys = ['strat-a', 'strat-b']` · `strat-a.stop_loss_pct = -4` · `strat-b.stop_loss_pct = -2` · 후보 X 가 두 전략 조건 모두 만족 → `X.strategyKey === 'strat-a'` (우선순위 첫 통과) · `X.stopLoss.price ≈ entry × 0.96` (strat-a 파라미터로 embedded) · `X.strategyKey` 로 다른 전략 파라미터 조회 시 다른 값 확인 | scenario |
| G-N11b | 코어 후보 통과 (§7.3 · R1 · 3회차 D5·D6) | `scripts/build-plan.mjs` | `capitalBucket === 'core'` 후보의 `strategyKey === 'core-monthly-factor'` 상수를 우선순위 배타가 재배정하지 않음 · **상수 아니면 throw** (fail-closed) | scenario |
| G-N11c | 코어 상수 시딩 확인 (3회차 D5·D6) | `0016_multi_strategy_settings.sql` | 마이그레이션 실행 후 `select * from strategies where strategy_key = 'core-monthly-factor'` 가 1행 반환 | sql |
| G-N11d | 새틀라이트 배정에서 코어 상수 제외 (3회차 D5·D6) | `scripts/build-plan.mjs` | `settings.uptrend_strategy_keys` 에 `'core-monthly-factor'` 가 실수로 들어가도 새틀라이트 후보 배정에서는 이 키가 사용되지 않음 (validateMapping 에서 거부되는 것이 정상 · 우회 진입 시 로그만) | unit |
| G-N12 | 옛 `resolveActiveStrategy` wrapper 정합 | `engine/state.mjs` | `list[0]` 이 있으면 `{ strategy, key }` · 없으면 warning | unit |
| G-N13 | GUI `validateMapping` 배열 형식 거부 | `gui/main/strategyFile.ts` | 빈 배열 · 중복 · 잘못된 상한 값 전부 error 반환 | unit |
| G-N13b | GUI `validateMapping` `strategies[k]` 존재 검증 (C2) | 같음 | `uptrend_strategy_keys = ['nonexistent']` + `strategies = { default: ... }` → `ok: false` · 에러 메시지에 `'nonexistent'` 포함 | unit |
| G-N13c | GUI `validateMapping` 코어 상수 거부 (3회차 D5·D6) | 같음 | `uptrend_strategy_keys = ['core-monthly-factor', 'default-uptrend']` → `ok: false` · 에러 메시지: `'core-monthly-factor 는 코어 상수 · 새틀라이트 배열에 넣을 수 없음'` | unit |
| G-N14 | 마이그레이션 승계 로직 | `0016_multi_strategy_settings.sql` | 실행 후 배열 컬럼에 옛 단일 값이 승계됨 (`uptrend_strategy_keys === [uptrend_strategy_key]`) | sql |
| G-N15 | FK 트리거 위반 시 저장 거부 | 같음 | `uptrend_strategy_keys = ['nonexistent']` → INSERT 실패 · `strategies` 에 실재하는 key 3개면 통과 | sql |
| G-N15b | **빈 배열 CHECK (5회차 X6 · B-14)** | 같음 | `uptrend_strategy_keys = '{}'::text[]` → `coalesce(array_length,0) >= 1` FALSE → INSERT 실패 (4회차 이전 규칙은 통과했음) | sql |
| G-N16 | **rollover 층 1 (5회차 X8 · §11)** | `scripts/rollover-lines.mjs` | 새틀라이트 `pos.strategy_key = 'default-uptrend'` · 국면 `SIDEWAYS` · 종료가격 계산 시 `strategies['default-uptrend'].stop_loss_pct = -4` 사용 (SIDEWAYS 국면값 -3 이 아님) · `rolloverChanges` 에 `strategy:default-uptrend` 명시 | scenario |
| G-N16b | **rollover 층 2 fallback (5회차 X8 · §11.4)** | 같음 | `pos.strategy_key = null` (옛 포지션) 또는 `strategies` 에 없는 key → 국면값 재계산 · 경고 로그 `regime-fallback:<regime>` · 4회차까지 동작과 동일 | scenario |
| G-N16c | **rollover 손절선 상향만 (5회차 X9 · 운영규칙 2)** | 같음 | 국면 UPTREND (-4) → 익일 SIDEWAYS (-3) 전환 · 진입 당시 전략 `default-uptrend` 유지 · 새 손절선 = `종가 × (1-4/100)` · 기존 손절선보다 낮으면 **기존 유지** · 위면 상향 | scenario |
| G-N16d | **rollover strategies 로드 실패 (5회차 §11.5)** | 같음 | `state/strategies.json` 파일 없음 · rollover **exit 0** (실패 아님) · 전 포지션 층 2 fallback · 카톡 wrapper 1건 호출 (spy) · 마커 파일 존재 확인 | scenario |
| G-N16e | **rollover 코어 선행 가드 유지 (③ §4.5.1)** | 같음 | `pos.capitalBucket = 'core'` · `pos.strategy_key = 'core-monthly-factor'` → `rolloverChanges: ['코어 — 라인 재배치 없음']` · 손절·익절 unchanged (④ 가 이 축을 건드리지 않았음 검증) | scenario |
| G-N17 | **§7.2 X1 순환 해소 (matchesStrategy 순수 술어)** | `scripts/build-plan.mjs` | `matchesStrategy` 가 `entry.splits[0]`·`minPrice`·`budgetKRW` 를 참조하지 않음을 코드 인용 확인 (grep) · 전략 사전 필터만 (`active`·`allowed_regimes`·코어 상수 배제) | unit |
| G-N17b | **§7.2 X2 호가 방향 (loss=floor · profit=ceil)** | 같음 | 배정된 후보의 `stopLoss.price` 가 KOSDAQ 종목에서 `floorToTick` 방향 (틱 아래) · `takeProfit[0].price` 가 `ceilToTick` (틱 위) 확인 · `round` 로 계산 시 실패해야 함 | unit |
| G-N17c | **§7.2 X3 새틀라이트 tp2 필수** | 같음 | 새틀라이트 전략 `take_profit_2_pct = null` → `matchesStrategy` false 아니라 `planCandidate` 에서 `tp2 nullable` 로 거부 · 계획에 포함 안 됨 | unit |
| G-N17d | **§7.2 X4 입력 순서 = 배정 순서** | 같음 | 스크리너 출력 순서 (`inputs` 배열) 를 유지 · `conviction` 기반 재정렬 없음 · `build-plan.mjs:769·855` 실측 순서 그대로 배정 확인 | unit |
| G-N18 | **§8.3 X5 fail-closed** | `scripts/apply-plan.mjs` | `plan.capitalPlan.coreBudgetKRW` 부재 → exit 1 · `plan.capitalPlan.satelliteBudgetKRW` 부재 → exit 1 · 두 필드가 있고 합계가 `baseEquityKRW ± 1` 안이면 통과 · 4회차 이전 `?? 0` fail-open 경로는 이 케이스에서 통과했음 | scenario |
| G-N19 | **§6.5 X10 시그니처 유지** | `engine/risk.mjs` | `evaluateEntry` 시그니처가 4인자 (`candidate, price, portfolio, regimeParams`) 그대로 유지 · 5인자 호출은 코드에 없음 (grep) | unit |

### 15.2 드라이런 시나리오

**시나리오 A: 다전략 활성 (2개) · 정상 편성**
1. `settings.uptrend_strategy_keys = ['default-uptrend', 'aggressive-momentum']` (테스트용 전략 추가 시딩)
2. `regime = UPTREND` · 후보 6종목 (aggressive 조건 3종 · default 조건 3종)
3. `build-plan --dry-run` 실행 → 배정: 처음 3종은 `aggressive-momentum` · 나머지 3종은 `default-uptrend`
4. `apply-plan --dry-run` 통과 · `plan.candidates[].strategyKey` 검증

**시나리오 B: 국면 상한 초과**
1. `settings.uptrend_max_positions = 3`
2. 후보 5종목 편성 시 → build-plan 이 후순위 2종 제외
3. `apply-plan` 이 5종을 억지로 넣으면 → exit 1

**시나리오 C: 국면 노출 상한 초과 (3회차 D3 필드명 정정)**
1. `settings.uptrend_exposure_pct = 50` · `plan.capitalPlan.baseEquityKRW = 10M`
2. 후보 3종 각 4M · 합계 12M → 상한 5M 초과
3. `apply-plan` → exit 1 · 로그: `국면 UPTREND 노출 상한 5M 초과 12M`

**시나리오 C': `plan.capitalPlan.baseEquityKRW` 필드 부재 (3회차 D3)**
1. `build-plan` 이 `plan.capitalPlan.baseEquityKRW` 필드를 누락한 계획 파일 (수동 조립)
2. `apply-plan` → exit 1 · `plan.cashKRW` 도 탑레벨 `plan.baseEquityKRW` 도 폴백 아님 (② §354 잠금 필드 준수)

**시나리오 F: 활성 전략 결정 실패 fallback (3회차 D1)**
1. `state/settings.json` 삭제 or `<regime>_strategy_keys = []`
2. 데몬 기동 → `currentRegimeParams` fallback 경로 진입
3. 반환값: `regimeMaxPositions === 0` · `regimeExposurePct === 0` · `allowNewEntry === false`
4. 카톡 wrapper 1건 호출 (spy) · `state/notif-strategy-fallback-<date>.json` 마커 생성
5. 두 번째 tick 에서 다시 fallback 발생해도 카톡 0건 (rate limit) · 로그만
6. 신규 진입 0 확인 (다른 게이트도 걸리지만 이 fallback 이 첫 게이트)

**시나리오 G: 코어 상수 시딩 부재 (3회차 D5·D6 회귀 방지)**
1. `0016` 마이그레이션에서 `core-monthly-factor` 시딩 조항을 임시 제거 (수동 실험)
2. ③ 이 코어 후보에 상수 심음 · `apply-plan` §8.2 FK 검증
3. → exit 1 · 에러: `strategies 에 없음: core-monthly-factor`
4. 이 시나리오가 통과해서는 안 됨을 확인하고 시딩 조항 복원 · 재실행 시 통과

**시나리오 D: `strategyKey` 미존재 fail-closed**
1. 후보에 `strategyKey: 'nonexistent'`
2. `apply-plan` → exit 1 (`strategies 에 없음: nonexistent`)
3. 데몬 소비 시나리오: `apply-plan` 이 잡음 · 데몬은 못 받음

**시나리오 E: 진입 당시 전략 유지 — tick + rollover (SystemDesign §5.2.1 · 5회차 X8 강화)**
1. `default-uptrend` 로 진입 · `positions[0].strategy_key === 'default-uptrend'`
2. `settings.uptrend_strategy_keys = ['aggressive-momentum']` 로 변경 · 데몬 재기동
3. **tick 축:** 매 tick 손절 판정이 `positions[0].stopLoss` embedded 값 사용 (전략 조회 없음)
4. **rollover 축 (5회차 신설):** 익일 `rollover-lines.mjs` 가 `strategies['default-uptrend']` 로 재계산 (aggressive-momentum 이 아님) · `patch.stopLoss.pct === -4` (default-uptrend 값) · **`SIDEWAYS` 국면값 -3 도 아님** (진입 당시 전략의 국면 파라미터 유지)
5. 청산까지 `default-uptrend` 규칙으로 관리됨 확인 · tick 축·rollover 축 **둘 다** 진입 당시 전략을 원천으로 삼음

**시나리오 H (신설 · 5회차 X8): rollover 층 2 fallback (옛 포지션)**
1. `positions[0].strategy_key = null` (② 이전 진입)
2. `state/strategies.json` 정상 로드 · 그 안에 조회할 키가 없음
3. rollover 실행 → 층 2 (`regime-fallback:UPTREND`) 진입 · 국면값 (`regime.params.stopLossPct = -4`) 로 재계산
4. 경고 로그 `⚠️ <ticker> rollover: strategy_key=null 조회 실패 · 국면값으로 fallback` · exit 0
5. 4회차까지 (전 포지션이 국면값 대상) 와 동작 동일 · 신규 포지션만 층 1 우선

**시나리오 I (신설 · 5회차 §11.5): rollover strategies 로드 실패**
1. `state/strategies.json` 삭제
2. `rollover-lines.mjs` 실행 → 전 포지션 층 2 fallback · exit 0 · 카톡 1건
3. 다시 실행 → 층 2 fallback · 카톡 0건 (rate limit · 마커 `state/notif-rollover-strategies-fail-<date>.json`)

### 15.3 실운영 통과 조건

- ⑤ 착수 전 데몬 24시간 드라이런 정상 (사용자 파티션)
- G-N1~G-N19 (하위 항목 포함 · **5회차 확장 후 총 34개** — G-N15b·G-N16~G-N19 rollover·X 계열 신설 · R-6 총계 정정) 전부 ✅
- `supabase-selftest.mjs` 통과 · **`schema_version` 은 올리지 않음** (개정 이력 C1 참조 · `postgres_changes` 3종 유지)
- 옛 포지션 시나리오 (§11B) 3종 전부 정상 · **rollover 시나리오 (G-N16~G-N16e) 전부 정상**

---

## 16. 리뷰어에게

### 5회차 필수 확인 (이번 개정 초점)

**개정 규율 준수 (2026-09-01 실측):**
- `engine/risk.mjs:318~348` `evaluateEntry` = 게이트 6종 전부 전략 무관 · X1 근거
- `scripts/build-plan.mjs:196~348` `planCandidate` = 이미 `strategyKey`·`capitalBucket` 인자 · 호가 `floorToTick(:237)`/`ceilToTick(:238~239)` · X2 근거
- `scripts/build-plan.mjs:769` `held = new Set(...)` · `:855~861` 중복보유 검사 · B-3 (배정 술어에서 포트폴리오 게이트 제외) 근거
- `scripts/build-plan.mjs:291` `conviction: 'MEDIUM'` 하드코딩 · X4 근거
- `scripts/rollover-lines.mjs:213~215` 코어 선행 가드 · ④ 는 새틀라이트만 소유 · §11 범위 확정
- `scripts/rollover-lines.mjs:131·239·252` `params = regime.params` · `newStop`·`newTp1` 국면값 원천 · X8 근거
- `scripts/seed-strategies.mjs:26~69` `STRATEGIES` 에 `core-monthly-factor` 없음 · X7 근거
- `scripts/seed-strategies.mjs:72~83` `SETTINGS` 에 `core_pct: 0`·`satellite_pct: 0` · R-4 근거
- `engine/daemon.mjs:428~432` 이미 try/catch · `paramsFor('DOWNTREND')` 실측 `{ maxPositions: 0, allowNewEntry: false, ... }` · B-11·B-12 는 스펙 표현 오류로 확정 (코드 정합)
- `scripts/apply-plan.mjs:80·588·643` 이미 옵셔널 가드 · B-13 은 스펙 표현 오류로 확정 (코드 정합)

**차단 14건 반영 확인 지점:**
- **X1** (§7.2 순환 해소) — `matchesStrategy` 순수 술어가 `evaluateEntry` 를 부르지 않는가? · `entry.splits[0]`·`minPrice`·`maxPrice`·`budgetKRW` 를 참조하지 않는가? · G-N17 이 이것을 grep 으로 잡는가?
- **X2** (§7.2 호가 방향) — `round()` 인용이 스펙에서 완전히 사라졌는가? `floorToTick(손절)`·`ceilToTick(익절)` 만 남았는가? · G-N17b 가 KOSDAQ 종목 케이스로 잡는가?
- **X3** (§7.2 tp2 필수) — 새틀라이트 전략의 `take_profit_2_pct = null` 은 `planCandidate` 에서 거부되는가? 코어는 `takeProfit` 배열 없이 편성돼 `sellPctOfPosition` 합계 검증 대상이 아닌 것이 확실한가?
- **X4** (§7.2 정렬) — "conviction 순서 정렬" 인용이 완전히 사라졌는가? "입력 순서 = 배정 순서" 로 §7.2·§6.2 두 곳이 통일됐는가?
- **X5** (§8.3 fail-closed) — `?? 0` fail-open 이 완전히 사라졌는가? `plan.capitalPlan.coreBudgetKRW`·`satelliteBudgetKRW` 두 필드가 필수 필드로 잠겼는가? G-N18 이 4회차 통과 케이스에서 실패하는가?
- **X6** (§3.3 CHECK) — `coalesce(array_length(x, 1), 0) >= 1` 이 3벌 전부에 적용됐는가? G-N15b 가 빈 배열 INSERT 를 잡는가?
- **X7** (seed-strategies 시딩) — §14 배정표에 `scripts/seed-strategies.mjs::STRATEGIES` 추가가 명시됐는가? 로컬 SSOT 와 마이그레이션 시딩값이 정확히 같은가?
- **X8** (§11 rollover) — `rolloverParamsFor` 층 1·층 2 규약이 명확한가? 코어 선행 가드가 그대로 유지되는가? `strategies` 로드 실패 시 exit 하지 않는 것이 옳은가 (§11.5 근거)?
- **X9** (§12 불변식 18·19·20) — 손절선 상향만 허용·하향 금지가 rollover 원천 변경과 무관하게 유지되는가? 국면 변경으로 좁아진 새 손절폭이 기존 값보다 위면 상향·아래면 유지 규약이 명확한가?
- **X10** (§6.5 시그니처 유지) — 4회차의 5인자 확장이 취소됐는가? `resolveParamsForCandidate` 도 취소됐는가? tick 판정 원천이 embedded 값임이 명시됐는가?

**권고 6건 처리 확인 지점:**
- **R-1** (§5.1 wrapper) — 정상 경로 warning 승계 되돌림 (`warning: null`) · 소비자 3곳 destructure 실측 확인 반영됐는가?
- **R-2** (§10.4 두 축 방어) — "DB 트리거 = 최종 축" 정정 → "웹 표시본 보호축" · 매매 경로에는 도달하지 않음 명시됐는가?
- **R-3** — §11 rollover 스펙 신설 (X8 과 통합)
- **R-4** (§4.1 예시 정정) — `core_pct: 40/60` → `0/0` 실측 반영 · 주석에 R-4 명시됐는가?
- **R-5** (§3.3 default) — 절차 3 에 `set default` 조항 추가됐는가? 배열 컬럼에 default 없는 이유가 명시됐는가?
- **R-6** (§9.1 라벨) — "지금 사용 중" → "우선순위 첫 번째" 정정됐는가? §15.3 총계 정정됐는가?

**⚠️ ②·③ 구현이 존재하는 시점에서의 첫 리뷰:**
- 리뷰어는 `grep` 으로 모든 인용을 확증할 수 있다 · 4회차 이전과 달리 존재하지 않는 코드를 인용하고 있는 조항이 없어야 한다
- ② 구현 (`engine/mirror/map.mjs`·`daemon.mjs` `capitalBucket` 필드 등) 실측 후 §7.5 `positions[].strategy_key` 개정이 실제로 필요한 지점인지 확인
- ③ 구현 (`rollover-lines.mjs:213~215` 코어 선행 가드) 실측 후 §11 이 새틀라이트만 다루는 것이 옳은지 확인

### 4회차 필수 확인 (이번 개정 초점 · 개정 규율 준수)

**이번 개정 착수 시 실측한 grep 결과 (인용 = grep 매치 규율):**
- `supabase/migrations/0006_strategies_and_settings.sql:48·50` — `take_profit_1_pct > 0` · `trailing_stop_pct > 0` CHECK 존재 → D1 근거
- `engine/notify/kakao.mjs:123` — `export async function sendText(text, { link } = {})` · `sendKakao` export 없음 → D3 근거
- `engine/daemon.mjs:175` — `const notifySafe = (msg) => sendText(msg).catch(() => ({ ok: false }))` → D3 근거
- `engine/risk.mjs:318·319` — `function evaluateEntry(...)` L318 · `if (!regimeParams?.allowNewEntry) return null` L319 → P1 근거
- `engine/state.mjs` — `loadPositions` export 없음 · `positionsPath` 만 존재 → 스펙 §8.3 실측 인용 유지
- `scripts/apply-plan.mjs:267~277` — `factor` 축소 지점 · `for c of plan.candidates c.budgetKRW = floor(c.budgetKRW × factor)` → D7 근거 유지
- `docs/WORK-2026-08-26-strategy-engine-02-capital-structure.md:647·684` — ② 부등식 원문 그대로 확인 → D6 근거

**차단 6건 반영 확인 지점:**
- **D1** (§1.5·§3.3 §7 시딩값) — `take_profit_1_pct = 0.01` · `trailing_stop_pct = 0.01` 로 CHECK 통과 · 코어 embedded 값 우선 · 실질 미소비 근거가 명확한가? `take_profit_2_pct = null` 이 0006 스키마 (`take_profit_2_pct numeric` · not null 없음) 정합인가 · 다시 확인.
- **D2** (§12 불변식 5 필드명) — 스펙 전체에서 `plan.baseEquityKRW` (탑레벨) 참조가 완전히 사라졌는가? (§6.2·§8.3·§14·§15.2 시나리오 C'·§12 불변식 5 · 6곳 정합) 4회차 재검증에서 최종 grep 확인.
- **D3** (§6.1 카톡 함수명) — `sendKakao` 인용이 스펙에서 완전히 사라졌는가? `notifyKakaoBlock` wrapper 가 `sendText` 를 `notifySafe` 패턴 (catch) 으로 감싸는 것이 명시됐는가? 매매 경로를 막지 않는가?
- **D4** (§7.2 종목 단위 순회 · embedded 계산) — 종목 단위 순회로 재작성한 절차가 build-plan 실제 흐름 (기존 정렬 · 후보 편성 지점) 과 정합하는가? 첫 통과 전략의 파라미터로 embedded 값을 계산하는 것이 SystemDesign §5.2.1 (진입 당시 전략 유지) 을 자연스럽게 실현하는가? G-N11e 시나리오가 이 계약을 잡는가?
- **D5** (§5.2 절차 6 코어 상수 필터) — `key === 'core-monthly-factor'` 절이 절차 6 **첫** 검사인 것이 이중 방어 축인지 확인. `validateMapping` (§10.4) 이 첫 방어이고 이 필터가 두 번째 방어. `strategies[key]` 존재 검사보다 먼저 와야 하는 이유: 코어 상수는 실제로 strategies 에 존재 (§1.5 시딩) 하므로 다른 검사가 먼저 오면 통과함.
- **D6** (§8.3 부등식 실구현) — ② §647 (`coreBudgetKRW + satelliteBudgetKRW ≤ baseEquityKRW ± 1`) · ② §684 (`Σ budgetKRW ≤ baseEquityKRW ± 1`) 두 부등식이 모두 apply-plan §8.3 에 신설됐는가? ② 재개정이 아니라 ② 잠근 계약의 ④ 실구현임이 명시됐는가? G-N9e · G-N9f 가 이 검증을 잡는가?

**권고 4건 처리 확인 지점:**
- **P1** (§6.1 라인번호) — `risk.mjs:319` 인용이 정확한가? `L286` 오기는 스펙에서 사라졌는가?
- **P2** (§6.2 5% 임계 카톡 승격) — 하루 1회 rate limit 마커 (`state/notif-base-equity-diverge-<date>.json`) 규약이 fallback 경보 (`state/notif-strategy-fallback-<date>.json`) 와 동일 패턴인가? build-plan 계산 오류가 관측 축 없이 은폐되는 경로가 남아 있지 않은가?
- **P3** (§5.1 wrapper warning 승계) — `resolveActiveStrategy` (단수 wrapper) 가 `list[0]` 이 있어도 `warnings[0]` 를 승계하는 것이 daemon L419·L1412·L1444 소비자와 정합하는가? 배제된 전략 사유가 하트비트·로그에 남는가?
- **P4** (§6.1 `_list` 삭제) — `_list` 참조가 스펙 전체에서 사라졌는가? G-N6b 검증에서 "부재" 확인이 명시됐는가? 하위호환 필드 삭제로 인한 회귀 위험 (미공개 소비자) 은 없는가?

### 3회차 필수 확인 (이전 개정 유지)

- **§1.5·§7.2·§7.3·§12 불변식 17 (3회차 D5·D6 · (a) 안 채택)** — `settings.<regime>_strategy_keys` 배열을 새틀라이트 전용 우선순위 목록으로 재정의 · 코어는 `'core-monthly-factor'` 상수 · ④ 는 통과만 · ④ 가 상수를 마이그레이션에서 시딩. ③ 아카이브 §229·§232·§293·§315·§1023 잠금 계약과 정합하는가? build-plan 이 코어 상수 검증에서 throw 하는 것이 fail-closed 방향으로 맞는가? (throw 대신 skip 하면 사용자 알림 없이 계획이 축소돼 원인 추적이 늦어짐)
- **§3.3 §7 (3회차 D5·D6 시딩 조항)** — `core-monthly-factor` 파라미터 값 (특히 stop_loss_pct=-8.0 · max_daily_loss_pct=-5.0) 이 ③ 아카이브 §4.5 예시와 정합하는가? `evaluateEntry` 가 코어 후보에 대해 호출되지 않는다는 전제가 build-plan 실제 흐름과 정합하는가? (참고: 코어는 `MARKET_OPEN` 진입 · 조건 판정 없이 시가 진입)
- **§6.1 fallback shape (3회차 D1 · 2회차 C4 방향 오답 정정)** — `regimeMaxPositions=0`·`regimeExposurePct=0`·`allowNewEntry=false` 가 fail-closed 정합인지 · 카톡 wrapper `notifyKakaoBlock` 이 fallback 경로에서만 호출되는지 · rate limit 마커 파일이 KST 자정 경계에서 안전한지 (`state/notif-strategy-fallback-<date>.json` 의 `<date>` 는 KST `kstDate()`).
- **§6.2·§8.3 (3회차 D2·D3 · 필드명·재계산 축)** — `plan.capitalPlan.baseEquityKRW` (② §354 잠금 필드) 를 ④ 가 build-plan 에서 심는 것이 ② 재개정 아닌 실구현 이행인가? apply-plan 재계산 축 삭제로 세 원천 확산은 해소됐지만, build-plan 이 실수로 잘못 계산한 값을 apply-plan 이 못 잡는 위험은? (관측 축: 데몬 `establishBaseEquity` 로그 경고 · exit 없음)
- **§6.2 마지막 절 (3회차 D7 · 검증 순서)** — factor 축소 이전 검증이 `apply-plan.mjs:277` 코드 흐름상 정말 이전에 삽입 가능한지 실측 · 축소 후 재검증 불필요 근거 (factor ≤ 1) 가 자명한가?

### 유지 확인 (2회차에서 승인된 조항)

- **§5.2 결정론적 규칙** — `list` 순서가 사용자 GUI 편집 순서와 정확히 정합하는가? 중복 제거 후에도 첫 등장 순서가 유지되는가?
- **§6.3 합산 규칙** — 전략별 `max_positions` 를 참고값으로 두는 결정이 사용자 의도와 맞나? 국면 상한과 전략별 상한의 상호작용이 명확한가?
- **§6.4 `maxDailyLossPct` 가장 엄격 + 경로 불변식 (C6 반영)** — `Math.min` 이 음수 값의 최솟값을 취하는데 (-5 vs -3 → -5), 이것이 "가장 엄격" 인가? · `list.length > 0` 보장 지점에서만 호출된다는 불변식이 실제 호출 그래프와 정합하는가?
- **§7.5 `daemon.mjs:655` 개정 (C6 반영)** — `c.strategyKey === undefined` 도달 불가 근거가 §7.4 fail-closed 하나에 의존. 이 게이트가 뚫리는 시나리오가 있는가? apply-plan §8.1 필수 필드 검증이 두 번째 방어 축인지 확인.
- **§8.2 fail-closed (C3 반영)** — `strategies` 로드 실패 시 exit 1 이 부팅 초 첫 실행에서 사용자 경험을 어떻게 깨는가? `state/strategies.json` 이 미러로 채워지는 시점이 build-plan 호출 이전인지 실측.
- **§10 GUI** — `StrategiesView` 확장이 웹 대칭 규약 (CLAUDE.md "GUI 는 웹의 상위집합") 을 위반하지 않는가? 편집 UI 는 GUI 전용이지만 조회는 웹에도 필요.
- **§10.4 `validateMapping` (C2·3회차 D5·D6 반영)** — 코어 상수 거부 조항 (`trimmed === 'core-monthly-factor'` → error) 이 GUI 저장 시점에 사용자에게 명확한 에러를 주는가? DB 트리거와 이중 방어 규약이 성능·유지보수 부담을 크게 만들지 않는가?
- **§11 옛 포지션 시나리오** — 시나리오 ② (사람 문자열) 가 ② 마이그레이션에서 정말 정규화되는지 실측 확인 필요.
- **§3.3 마이그레이션 순서** — `update` 후 `set not null` 이 안전한가? 트랜잭션 단위 확인.
- **§3.3 FK 트리거** — PostgreSQL 배열 원소 FK 를 트리거로 강제하는 방식이 성능·재실행 안전에 문제 없나?
- **§4.2 fail-safe 승계** — 배열 없을 때 옛 단일 값에서 승계하는 것이 부팅 초 파일 이월에 충분한가? 이 승계가 마이그레이션 미실행 상태를 조용히 감추지 않나?

### 과잉 설계로 지적할 자리

- ⚠️ **국면 노출 상한 (`<regime>_exposure_pct`) 3벌 컬럼** — "왜 코어/새틀라이트 축과 분리하나? `core_pct + satellite_pct` 로 이미 노출 상한이 있지 않나?" 에 답: **국면 단위 상한이 없으면 전략 수에 비례해 노출이 늘어난다** (원문 §B-3). 코어/새틀라이트는 자금 배분 축이고 국면 상한은 위험 축 · 두 개가 독립적으로 필요.
- ⚠️ **`resolveActiveStrategy` wrapper 유지** — "왜 옛 함수를 남기나?" 에 답: 하트비트 (§9) 와 `paramsFor` fallback 경로가 여전히 참조 · ⑤ 완료 후 정리.
- ⚠️ **`_legacy` 필드** — "왜 폐기 유예를 두나?" 에 답: ⑤ 완료까지 데몬 24시간 통과 관측 필요 · 즉시 삭제하면 롤백 경로 없음.

### shrink/yagni 로 잘못 지적하면 안 되는 자리

- §6.2·§6.3·§6.4 국면 단위 상한 3벌 — B-3 안전장치 · 없으면 다전략이 노출 증가로 이어진다
- §7.4 `resolveParamsForCandidate` fail-closed — 후보에 잘못된 `strategyKey` 가 들어가면 신규 진입이 조용히 잘못된 파라미터를 사용
- §8.2 `strategyKey` FK 검증 — DB FK 는 이미 있지만 `apply-plan` 이 계획 파일을 파일 시스템에 쓰기 전에 잡아야 부팅 못 하는 상태 회피
- §3.3 FK 트리거 — 배열 원소 FK 를 트리거로 강제하지 않으면 잘못된 key 가 조용히 저장됨

### 개정 · 삭제한 조항 (2회차 · 리뷰 1회차 반영)

- **C1** — §3.2·§3.3·§3.4 마이그레이션 번호 `0012` → `0015` 정정. `schema_version` INSERT 조항 삭제 (frontend 헛배너 방지 · CLAUDE.md 확정).
- **C2** — §10.4 `validateMapping` 시그니처를 실측 (`gui/main/strategyFile.ts:244~278`) 대로 복원. 배열 원소마다 `strategies[k]` 존재 검증 유지 (초안이 지웠던 조항).
- **C3** — §8.2 `strategies` 로드 실패 fail-safe 를 fail-closed 로 변경 (`apply-plan` exit 1). 초안의 "경고만 · 검증 스킵" 문구 삭제.
- **C4** — §6.1 `currentRegimeParams` fallback 경로에 `regimeMaxPositions=Infinity` · `regimeExposurePct=100` 강제 주입 추가. `paramsFor()` 실측 shape 를 스펙에 명시.
- **C5** — §6.2 `baseEquityKRW` 원천을 ④ 가 `plan.baseEquityKRW` (탑레벨) 로 신설. `plan.cashKRW` 폴백 조항 완전 삭제. `apply-plan` 재계산 축 (§8.3) 추가.
- **C6** — §6.4 `strictestOf` 경로 불변식 · §7.5 `c.strategyKey === undefined` 도달 불가 근거 추가. 불변식 §12 에 조항 11·12 신설.
- **R1** — §1.5 인터페이스 조항 신설 · §7.3 코어 필터 절차 추가 · 배정표 · 불변식 §12-17 · G-N11b 시나리오 신설.
- **R2** — §9.1 하트비트 해석 축 명시 절 추가 ("첫 번째 활성 전략" 정의 · 무엇의 원천이 아닌지 명시).
- **R5** — §15.1 표에 검증 방식 열 (unit/scenario/sql) 추가 · 하위 항목 (G-N6b · G-N8b · G-N9b · G-N9c · G-N11b · G-N13b) 5건 신설.

### 유지한 조항 (지적 아님 · 정당화)

- **R3** — §3.4 `_legacy` 유예 조항 유지 (지적 아님).
- **R4** — `warnings[]` code 개수 상한 없음 유지 (YAGNI 방어).

---

## 17. 다음 단계

1. `code-reviewer` 5회차 리뷰 → 차단·권고 목록 산출 (**②·③ 구현 완료 후 첫 리뷰** — grep 확증 가능)
2. 차단이 있으면 `trading-planner` 가 6회차 개정
3. 승인되면 `trading-engineer` 가 §14 배정대로 구현:
   - DB 마이그레이션 `0016` (X6 CHECK · R-5 default 포함)
   - `scripts/seed-strategies.mjs::STRATEGIES` 에 `core-monthly-factor` 시딩 (X7 · 로컬 SSOT 축)
   - `engine/state.mjs::resolveActiveStrategies` 신설 (§5 · 5회차 R-1 wrapper 정정)
   - `engine/daemon.mjs::currentRegimeParams` 개정 (§6.1 fallback 카톡)
   - `scripts/build-plan.mjs` §7.2 `matchesStrategy` 배정 + embedded 계산 (X1~X4)
   - `scripts/apply-plan.mjs` §8.3 fail-closed (X5)
   - **`scripts/rollover-lines.mjs` §11 전략 보존 재배치 (X8) — 새틀라이트만**
4. `dashboard-designer` 가 GUI `StrategiesView` 확장 · 웹 조회 shape 확장 · R-6 라벨 반영
5. `test-gate.mjs` G-N1~G-N19 (하위 포함 34개) 전부 통과 · 드라이런 시나리오 9종 (A~I) 전부 통과
6. 데몬 24시간 드라이런 (사용자 파티션) → **rollover 회귀 시나리오 (§15.2 E·H·I) 실측 확인** → 통과 시 사용자 승인 → ⑤ 착수

**⑤ 착수 전제:** ④ 승인 · 데몬 24시간 통과 · GUI 편집 정상 실측 · 옛 포지션 시나리오 (§11B) 3종 모두 통과 · **rollover 층 1·층 2·손절 상향 규약 전부 정상**.

---

## 18. 4회차 리뷰 결과 — 반환 (2026-08-31 · `code-reviewer`)

**결론: 차단 14건 · 권고 6건 · 승인 불가.** `trading-engineer` 로 넘기지 않는다.

### 18.0 이번 회차가 바꾼 것 — 진행 순서

차단 건수 추이가 **1회차 6 → 2회차 7 → 3회차 6 → 4회차 14** 로 **수렴하지 않았다.** 원인이 이번 실측에서 확정됐다 — **② 자금 구조와 ③ 월간 트랙은 승인만 됐고 구현이 0줄이다.**

```
grep -rn "capitalPlan|capitalBucket|coreBudgetKRW|satelliteBudgetKRW|forcedRebalance" engine/ scripts/ gui/  → 0건
grep -rn "core-monthly-factor|isMonthlyTriggerDay|maybeMonthlyCoreRefresh"            engine/ scripts/ gui/  → 0건
grep -c  "strategy"                                                                   scripts/rollover-lines.mjs → 0
```

④ 는 존재하지 않는 토대 위에 얹혀 있었고, 매 회차 개정이 문서 정합성만 올린 채 실측 때마다 새 균열을 냈다. **사용자 결정 (2026-08-31): ② → ③ → ④ 순서로 간다.** ④ 5회차 개정은 ②·③ 구현이 코드로 존재하는 시점에 착수한다 — 그래야 인용이 grep 으로 확증 가능해진다 (4회차가 헤더에 잠근 개정 규율의 전제).

**함께 결정된 것: `rollover-lines.mjs` 확장은 ④ 범위에 포함한다** (§18.3 R-3). §5.2.1 "진입 당시 전략 유지" 의 실현 메커니즘을 ④ 가 선언한 이상, 익일 재배치까지 잠그지 않으면 그 선언이 성립하지 않는다.

### 18.1 4회차 반영 검증표

| 항목 | 반영 | 실측 근거 |
|---|---|---|
| **D1** 코어 상수 `0.01` 시딩 | ✅ | `0006:47~50` CHECK 4종 전부 통과. 단 "실질 미소비" 는 §6.5 가 5번째 인자 용도를 정의하지 않아 **보증되지 않음** |
| **D2** `plan.capitalPlan.baseEquityKRW` 통일 | ✅ | 잔여 탑레벨 `plan.baseEquityKRW` 는 개정이력·부정문 5곳뿐 · 규범 조항 0건 |
| **D3** `sendText` 정정 | ✅ | `kakao.mjs:123` 유일 export · `daemon.mjs:175` `notifySafe` 패턴 일치 |
| **D4** §7.2 종목 단위 배정 | ❌ | **실행 불가** — 차단 6건 (§18.2 B-1~B-6) |
| **D5** 코어 상수 필터 | ✅ | 절차 6 첫 검사로 삽입 확인 · 이중 방어 존재. 정당화 전제만 부정확 (§18.3 R-2) |
| **D6** ② §647·§684 실구현 | ❌ | ② 원문 인용은 정확하나 `?? 0` fail-open 으로 vacuous (§18.2 B-10) |
| **P1** `risk.mjs:319` | ✅ | `:318` 정의 · `:319` `!allowNewEntry` · `:320` maxPositions |
| **P2** 5% 괴리 카톡 하루 1회 | ✅ | 마커 규약이 fallback 경보와 동일 패턴 |
| **P3** wrapper warning 승계 | ⚠️ | 반영됐으나 전제 오류 — 소비자 3곳 모두 warning 미사용 (§18.3 R-1) |
| **P4** `_list` 삭제 | ✅ | 규범 조항 0건 · 코드 매치 0건 |

### 18.2 차단 14건

**D4 축 — §7.2 배정 절차가 현행 코드에서 실행 불가 (6건)**

| # | 태그 | 지점 | 결함 · 개정 지시 |
|---|---|---|---|
| B-1 | `bug:` | §7.2 L790 | **`evaluateEntry` 로 전략 배정이 순환한다.** `risk.mjs:326~348` 이 `candidate.entry.splits[0]`·`entry.minPrice`·`entry.maxPrice`·`budgetKRW` 를 요구하는데, 이 값들은 §7.2 L791~796 이 "배정된 전략 파라미터로" 계산하는 대상이다. **배정 판정을 `evaluateEntry` 가 아닌 별도 술어로 정의하라.** |
| B-2 | `bug:` | §7.2 L790 | **`evaluateEntry` 에 전략별 진입 조건이 없다.** `risk.mjs:318~348` 검사 전부 = `allowNewEntry` · `maxPositions` · 중복보유 · price 유한 · min/max 창 · mode 트리거 · `qty>0` — **전략 무관.** 모든 후보가 우선순위 1번 전략으로 배정되고 **다전략이 no-op** 이 된다. 원인은 §6.5 가 5번째 인자 `candidateStrategyParams` 를 **어느 검사에 쓰는지 정의하지 않은 것** — 검사 목록을 명시하라. **→ 백로그 W-2 (2026-08-31 사용자 요청) 와 같은 구멍이다** — *"전략별로 필터를 걸고 싶다 · 지금 필터가 안 맞는 전략이 있다"*. 전략별 판정 술어가 없으면 W-2 도 ④ 도 성립하지 않는다. 술어 정의는 ⑤ 소유 · GUI 편집 화면은 ④ 소유 ([`WORK-NEXT-backlog.md`](WORK-NEXT-backlog.md) 후보 W · W-2). |
| B-3 | `bug:` | §7.2 L790 | **build-plan 시점에 tick 게이트를 부른다.** `risk.mjs:320` `portfolio.positionsCount >= regimeParams.maxPositions` 가 참이면 (아침에 이미 만석) 전 후보가 null → **계획이 통째로 빈다.** `risk.mjs:321` 중복보유 검사도 `build-plan.mjs:380` `held` Set 과 이중. **배정 술어에서 포트폴리오 게이트를 제외하라.** |
| B-4 | `money:` | §7.2 L792 | **호가단위 방향이 뒤집힌다.** 스펙은 손절·익절 모두 `round()`. 실구현은 `build-plan.mjs:207` `floorToTick`(손절) · `L208·209` `ceilToTick`(익절). `round` 로 쓰면 **손절이 한 틱 위·익절이 한 틱 아래** = 즉시 체결 방향. `floorToTick`/`ceilToTick` 으로 고정하라. |
| B-5 | `bug:` | §7.2 L794 | **`take_profit_2_pct` null 분기가 계획을 통째로 거부시킨다.** 스펙 `: null` → `apply-plan.mjs:165` (price 양수 요구) + `L171` (`sellPctOfPosition` 합계 100 요구, 현재 50). `0006:49` 가 tp2 nullable 이고 **④ 가 시딩하는 코어 상수 자체가 null** 이라 도달 가능. tp2 없는 전략의 `sellPctOfPosition` 재분배 규약을 정의하거나 **tp2 를 필수로 잠가라.** |
| B-6 | `bug:` | §7.2 L783 | **"기존 build-plan 정렬 그대로" 라는 전제가 없다.** `build-plan.mjs:379` 주석 *"입력 순서를 우선순위로 본다 — 재정렬하지 않는다"* · `conviction` 은 `planCandidate` 가 전 후보에 `'MEDIUM'` 하드코딩 (`L243`). 정렬을 지시하면 기존 불변식과 충돌하고 §6.2 L676 "conviction 순서로 정렬" 도 근거를 잃는다. **"입력 순서 = 배정 순서" 로 다시 쓰라.** |

**실측 전제 파손 — 3회차까지 아무도 확인하지 않은 것 (3건)**

| # | 태그 | 지점 | 결함 · 개정 지시 |
|---|---|---|---|
| B-7 | `bug:` | §6.2 L642 | **`plan.capitalPlan` 객체가 코드에 없다** (② 미구현). `plan.capitalPlan.baseEquityKRW = baseEquityKRW` 는 **TypeError → build-plan 사망.** ② 구현이 선행되면 자동 해소 · 그렇지 않으면 ④ 가 객체를 생성한다고 명시하라 (`plan.capitalPlan = { ...(plan.capitalPlan ?? {}), baseEquityKRW }`). |
| B-8 | `guess:` | §3.3 L348 | **`core-monthly-factor` 를 Supabase 마이그레이션에만 시딩해 §1.5 가 막으려던 사고가 그대로 난다.** apply-plan §8.2 FK 가 읽는 것은 **로컬 `state/strategies.json`** 이고, 그 파일은 `scripts/seed-strategies.mjs:26~66` `STRATEGIES` 상수를 `daemon.mjs:1400` `ensureLocalSeed` 가 쓴 것이다. **미러는 push 전용** — `engine/mirror/map.mjs:263` `strategyRows` 는 로컬→DB 이고 `mirror/` 에 `.select(` **0건**. §8.2 L944 *"미러가 첫 tick 에 로컬로 복제한다"* 는 **실측과 반대다.** `seed-strategies.mjs::STRATEGIES` 에도 상수를 넣고 §14 배정표에 추가하라. |
| B-9 | `stoploss:` | §12 L1398 | **진입 당시 전략 유지가 rollover 에서 성립하지 않는다.** `scripts/rollover-lines.mjs` 에 `"strategy"` 문자열 **0건** · `L131` `const params = regime.params` · `L214` `newStop = closingPrice × (1 + params.stopLossPct/100)` · `L217` `newTp1 = avgPrice × (1 + params.takeProfit1Pct/100)`. **서로 다른 전략으로 진입한 포지션의 embedded 손절·익절이 익일 전부 국면값으로 덮인다** — ④ 가 §5.2.1 의 "실현 메커니즘" 이라 선언한 축이 **하루 만에 깨진다.** 시나리오 E 는 현행 코드에서 실패한다. **→ R-3: 사용자 결정으로 ④ 범위에 포함** (`positions[].strategy_key` 기준 재배치로 확장 · §14 배정표·§15 테스트 신설). |

**fail-closed / fail-open 방향 (5건)**

| # | 태그 | 지점 | 결함 · 개정 지시 |
|---|---|---|---|
| B-10 | `bug:` | §8.3 L1001 | **② §647 검증이 fail-open 이라 거짓 보증을 만든다.** `plan.capitalPlan?.coreBudgetKRW ?? 0` — ② 미구현이라 두 필드가 없고 `0+0 ≤ baseEquityKRW` 는 **항상 참.** G-N9e 는 필드를 수동 조작해야만 통과한다. ② 구현 후 필수 필드로 잠그거나, 부재를 push 대상으로 올려라. |
| B-11 | `bug:` | §6.1 L586 | **fallback 이 try/catch 없이 `paramsFor` 를 부른다.** `decide-regime.mjs:57` 은 미지 국면에 **throw.** 현행 `daemon.mjs:426~431` 은 try/catch 로 DOWNTREND 폴백한다 — **스펙대로 구현하면 오염된 `regime.json` 하나가 tick 전체를 죽인다 (손절 감시 정지).** 기존 try/catch 를 스펙에 되살려라. |
| B-12 | `bug:` | §6.1 L589 | **fallback 의 "이중 방어" 두 번째 축이 실재하지 않는다.** `risk.mjs:320` 이 읽는 필드는 **`maxPositions`** 이고, fallback 은 `...base` (paramsFor) 에서 UPTREND=5 를 그대로 물려받는다 — **`regimeMaxPositions: 0` 은 그 게이트를 막지 못한다.** 실제 방어는 `allowNewEntry: false` 하나뿐. fallback 에 **`maxPositions: 0` 도 명시**하고 L614 서술을 정정하라. |
| B-13 | `bug:` | §8.3 L977 | **검증 실패가 exit 1 이 아니라 크래시가 된다.** `apply-plan.mjs:68` 은 잘못된 regime 을 push 만 하고 계속 진행 · `L71` 은 candidates 비배열도 통과 (`L78` 이 `plan.candidates?.length ?? 0` 로 가드하는 이유). 스펙 `L977` `plan.regime.toLowerCase()` · `L980·L1013` `plan.candidates.reduce` · `L1030` `plan.candidates.length` 는 **무가드 → TypeError.** 기존 옵셔널 가드 패턴을 따르라. |
| B-14 | `bug:` | §3.1 L299 | **빈 배열 CHECK 가 동작하지 않는다.** `array_length('{}',1)` 은 **NULL** 이고 CHECK 는 NULL 을 FALSE 로 보지 않아 **통과시킨다** (3벌 전부). G-N15 가 "원소 1개 이상" 을 잠근다고 적었지만 실제로는 안 잠긴다. **`coalesce(array_length(x,1),0) >= 1`** 로 고쳐라. |

### 18.3 권고 6건

| # | 태그 | 지점 | 내용 |
|---|---|---|---|
| R-1 | `yagni:` | §5.1 L524 | **P3 의 전제가 실측과 다르다.** wrapper warning 승계의 소비자 3곳 전부 warning 을 읽지 않는다 — `daemon.mjs:419` 는 fallback 분기에서만 로그 · `L1412` 는 `const { key }` · `L1444` 는 `const { strategy, key }` 로 destructure. ⑤ 후 삭제 예정 wrapper 이므로 정상 경로 승계는 불필요. 되돌려도 무해. |
| R-2 | `guess:` | §10.4 L1205 | **"DB 트리거 = 최종 축" 이 매매 경로를 지키지 않는다.** 데몬은 Supabase 를 읽지 않고 로컬 파일만 읽는다 (미러 push 전용). 트리거가 지키는 것은 **웹 표시본뿐**이고, D5 정당화 근거 "수동 SQL 유입" 도 로컬 경로에는 해당 없다. **D5 필터 자체는 유지** (안전장치) · 근거 문장만 정정. |
| R-3 | — | §5.2.1 축 | **`rollover-lines.mjs` 전략별 재배치 확장을 ④ 범위에 편입** (2026-08-31 사용자 결정 · B-9 대응). `positions[].strategy_key` 로 전략 파라미터를 조회해 `newStop`·`newTp1` 을 계산한다. 손절선 **상향만 허용·하향 금지** (운영규칙 2) 는 그대로 유지 · 재배치 하루 1회 규약 (ARCHITECTURE §6.4) 도 불변. |
| R-4 | `guess:` | §4.1 L439 | **"② 승인 시점" `settings.json` 예시의 `core_pct`·`satellite_pct` 는 실재하지 않는다.** 실측 `seed-strategies.mjs:72~76` `SETTINGS` 는 3키뿐. 미구현 필드를 현행 상태로 제시하면 다음 세션이 또 밟는다. |
| R-5 | `bug?:` | §3.1 L238 / §3.3 | **default 불일치.** §3.1 은 `not null default 5`, §3.3 은 nullable 추가 후 `set not null` (default 없음). 한쪽으로 통일하라 — default 유무는 신규 INSERT 경로에서 갈린다. |
| R-6 | `guess:` | §9.1 L1063 | **하트비트 `activeStrategyKey` 가 "우선순위 1번" 인데 웹 라벨은 "지금 사용 중" 그대로다.** 다전략에서 오독을 부른다 — 표시 문구를 스펙에 고정하라. 부수: §15.3 "총 20개" 는 실제 28건 (주 14 + 하위 14) 과 불일치. |

### 18.4 정합 검증 결과 (리뷰어 실측)

- **③ 잠금 계약** — `:229` `:232` `:293` `:315` `:1023` 전부 원문 일치 ✅. 단 ③ **미구현**이라 ④ §7.2 코어 분기는 `capitalBucket` 부재로 **항상 빈 배열**이며 throw 게이트가 발동하지 않는다.
- **② 인터페이스 계약** — `:354` `:152` `:647` `:684` `:688` 확인 ✅. **다만 ② §7 체크리스트는 12조항이고 ④ 는 2개만 이행** — "② 계약 이행" 표현은 과장.
- **마이그레이션 `0015`** — 리뷰 시점(2026-08-31 오전)에는 `0014_market_pulse_intraday.sql` 까지 존재 · `0015` 비어 있음 ✅. **같은 날 오후 스펙 ② 구현이 `0015_capital_structure.sql` 로 점유했다 — ④ 는 `0016` 으로 밀렸다** (문서 전체 반영 완료). `schema_version` 은 ④ 가 올리지 않는다는 조항이 그대로라 값 변경은 없다.
- **`schema_version` 미상향 · `VITE_APP_MIN_SCHEMA_VERSION` 6 유지 · positions/watchlist 폴링 불변 · GUI 전용 편집 · GUI ⊇ 웹** — 전부 정합 ✅
- **§4.4 현금 현물만 · DOWNTREND 게이트** — `apply-plan.mjs:72` 유지 ✅ · ④ 가 완화하는 지점 없음

---

## 19. 5회차 리뷰 결과 — 반환 (2026-09-01 · `code-reviewer`)

**등급 총계:** 차단 3 · 권고 5 · 승인 불가 · 6회차 개정 대상.

**차단 수렴 추이:** 1회차 6 → 2회차 6 → 3회차 7 → 4회차 14 → **5회차 3**. 처음으로 감소 방향. 5회차의 3건은 전부 스펙 문서만 손보면 되는 소규모 개정이다 (구조 변경 없음).

### 19.1 인정된 개선점 (리뷰어 실측)

- **D4 순환 해소** — `matchesStrategy(candidate, strategy, regimeName)` 순수 술어 도입으로 깔끔히 풀렸다. `evaluateEntry` 4인자 시그니처가 그대로 유지된 것이 옳은 방향.
- **D6 fail-closed** — `?? 0` 제거 방향 정확. 다만 구현 위치가 이미 있음 (C3 참조).
- **§11 rollover 3층 fallback** — 코어 선행 가드 존중 정확. `strategies` 로드 실패 시 exit 하지 않고 fallback + 하루 1회 카톡 판단도 옳다 (exit 하면 손절선 재배치 자체가 멈춰 갭 대응 불가).
- **4회차 14건 차단 중 스펙 결함으로 남은 것은 아래 3건뿐** — 나머지는 5회차 개정으로 해소되거나 ②·③ 구현 존재로 자연 해소됨.

### 19.2 차단 3건 (6회차 개정 대상)

| # | 등급 | 위치 | 리뷰어 지적 · 요구 조치 |
|---|---|---|---|
| C1 | `bug:` | L866 · L1322 | **`strategyToParams` 재사용 지시 실행 불가.** `engine/daemon.mjs:395` 함수 정의 (grep 매치 정의 1 + 내부 사용 1) 지만 **미export**. `build-plan.mjs`·`rollover-lines.mjs` 에서 import 시 SyntaxError. §14 배정표에 `engine/state.mjs` (또는 헬퍼) 이관·export 조항 추가하고 `daemon.mjs` 소비자도 import 로 전환. |
| C2 | `bug:` | L722 vs L877 | **conviction 정렬 상충.** §6.2 L722 절차 1 "conviction 순서 정렬" 이 §7.2 X4 "conviction 은 정렬 키가 아님 (전 후보 `MEDIUM` 하드코딩)" 과 정면 상충. §6.2 절차 1 을 "입력 순서 그대로 (§7.2 X4 참조)" 로 정정. |
| C3 | `bug?:` | L1019~1099 | **§8.3 X5 "신설" 이 실측 강한 검증을 덮어씀.** `apply-plan.mjs:274~368` `validateCapitalPlan` + L342~355 산술 정합 재계산 + L362·L467 부등식이 이미 있다. 스펙대로 구현하면 `unsetFallback` 분기·산술 정합 검증이 **유실 위험**. "신설" 대신 "실측 함수의 어느 라인이 `?? 0` fail-open 대상인지 지목" 으로 재작성. |

### 19.3 권고 5건

| # | 등급 | 위치 | 지적 |
|---|---|---|---|
| P1 | `doc:` | L1317~1343 | `rolloverParamsFor` 예시가 `rollover()` 4분기 구조 (`pnlPct >= 6 · >= 0 · >= -2 · < -2`) 를 반영하지 않음. 본전 상향과 탈출가는 params 무관임을 §11.2 에 명시. |
| P2 | `doc:` | L1373 | "`params.trailingStopPct` 승계" 가 실측 `rollover-lines.mjs:229~232` (기존 `pos.trailingStop` 스프레드) 와 다름. "기존 코드 그대로" 면 params 참조 문구 제거. |
| P3 | `bug?:` | L829~849 | `matchesStrategy` 에 새틀라이트 `tp2>0` 사전 필터 없음. 후보가 배정된 뒤 `planCandidate` 부등호 검사에서 "가격 계산 유한하지 않음" 로그로 탈락 — **원인 추적 불가**. 사전 필터 추가로 로그 명확화. |
| P4 | `naming:` | L868~870 | `entryPrice` 명명이 실측 `planCandidate` ref (`build-plan.mjs:237~239`) 와 다름. ref 로 통일. |
| P5 | `doc:` | L1394~1396 | 층 2 fallback 이 loose 국면값을 심어 손절선 상향 규약과 상호작용할 때 옛 포지션이 갑자기 엄격해질 수 있음. §11.4 "층 2 정당화" 에 상향 규약 확인 문장 추가 (안전 방향은 지켜지지만 옛 포지션 사용자 관측에 놀랄 여지). |

### 19.4 6회차 개정 시 유의사항 (리뷰어 관찰)

- **C1 은 소유권 다툼 여지가 있다** — 구현 착수 시 즉시 발견되지만, 스펙이 이관 방식을 지시하지 않으면 구현자가 자체 판단해 위치를 정한다. 스펙에서 이관 위치 (`engine/state.mjs` 유력) 를 명시하라.
- **C3 은 스펙과 실측의 이중 검증 마찰** — ② 구현이 이미 fail-closed 검증을 넣었음을 5회차가 놓쳤다. 6회차는 "무엇을 신설" 이 아니라 "실측의 어느 지점이 아직 `?? 0` fail-open 인지" 를 지목해야 한다.
- **P3 은 로그 추적성 축** — 매매 안전에는 영향 없으나, 6회차에서 함께 처리하면 향후 진단 비용을 줄인다.

### 19.5 정합 검증 결과 (리뷰어 실측 · 5회차)

- **grep 확증 완료** — L588 `plan.candidates?.length` · L643 `(plan.candidates ?? [])` · L1091 스펙 예시 코드 실측 패턴 준수 ✅
- **`risk.mjs:318~348` `evaluateEntry` 게이트 6종** — 전략 무관 실측 확인 · X1·X10 순환 해소 방향 정확
- **`build-plan.mjs:769` `held` Set · `apply-plan.mjs:80·588·643` 옵셔널 가드** — 이미 존재 실측 확인 · 5회차 스펙의 "이미 있음" 표현 정확
- **`rollover-lines.mjs:213~215` 코어 선행 가드** — ③ 이 이미 심음 실측 확인 · ④ 는 새틀라이트만 다루면 됨 ✅
- **`seed-strategies.mjs::STRATEGIES` · `SETTINGS`** — `core-monthly-factor` 미시딩 · `core_pct:0`·`satellite_pct:0` 실측 확인 · X7·R-4 정정 정확
- **③ 잠금 계약 · ② 인터페이스 계약 · 마이그레이션 `0016` · GUI ⊇ 웹** — 전부 정합 ✅ · ④ 가 완화하는 지점 없음

---

## 면책 (CLAUDE.md 운영규칙 9)

본 스펙은 모의투자 시스템의 내부 설계 문서이다. 여기 기술된 전략 선택·배정 규약은 투자 자문이 아니며, 모의 파티션 (`TRADING_MODE=paper`) 에서의 검증만을 대상으로 한다. 실운영 (`TRADING_MODE=live`) 전환은 별도 사용자 승인 대상 (CLAUDE.md 운영규칙 5).
