# 후보 CV — 소액 계좌 대비: 1단계 15건 컷이 **1주도 못 사는 종목**으로 채워진다

> 상태: ✅ **구현·리뷰(차단 0)·커밋 완료 `329dee0` · ✅ 실물 통과 2026-10-27(mini_pc) → 종결** · 사용자 판정 Q1~Q4 확정(아래 Q 절) · `G-CV1~5` ✅ · 역주입 6종 확인
> 원천: 사용자 계획 — `live` 전환을 **소액(예수금 10만 원 수준)** 으로 시작 · ⚠️ **`live` 전환 자체는 승인 없음** — 이 스펙은 그 대비다.
> 선례: [`CL`](../WORK-2026-10-14-cl-strategy-capacity-holdings.md) R8(1단계 *"빼지 말고 뒤로 미루기"*) · [`CQ`](WORK-2026-10-21-cq-satellite-quota-after-checks.md)(2단계 `fillSatellites`) · [`CU`](../WORK-2026-10-21-cu-lw-open-based-plan.md)(LW 기준가 = 당일 시가)
> 🚨 리스크 로직 인접(진입 후보 순서) · 손실 방향 변화 0(진입 0 → 진입 가능 방향만)

## 스펙: 1단계 컷 앞 정렬에 "1주 매수 가능" 축을 더한다

### 목적
소액 계좌에서 1단계 상위 15건이 전부 1주 예산 초과여서 16위 이하의 살 수 있는 적격 종목이 2단계에 도달하지 못하는 구멍을, **제외 없이 정렬만으로** 닫는다.

### 0. 확인된 사실 (2026-10-21 코드 실측 · 추정 0)

| # | 사실 | 위치 |
|---|------|------|
| F1 | 종목당 예산 = `floor(기준자산 × position_size_pct / 100)` · 기준자산 = 주문가능현금 + Σ(`qty × avgPrice`) | `build-plan.mjs:354` · `:1309-1310` |
| F2 | `floor(budget / ref) < 1` 이면 후보 제외 — **사유 코드는 `PLAN_REJECTED`(`가격선 산출 거부`)** 로 집계된다(1주 불가가 원인으로 안 보인다) | `build-plan.mjs:356` · `:1696` · 코어 `core-monthly.mjs:902` → `build-plan.mjs:1592` |
| F3 | 2단계 `fillSatellites` 는 검사를 통과한 후보만 정원을 소비한다 → **받은 15건 안에서는** 비싼 종목이 떨어지고 다음으로 넘어간다 | `build-plan.mjs:1145` (`CQ`) |
| F4 | 1단계 `assembleCandidates` 는 `rankCandidates`(open → late → rest) 정렬 뒤 `slice(0, 15)` — **가격을 보지 않는다** | `screen-candidates.mjs:568-620` |
| F5 | 1단계는 현재 주문가능현금을 조회하지 않는다. `positions.json`(`positionsPath(false)`)은 이미 읽는다(`CL` R8-1) | `screen-candidates.mjs:529-557` |
| F6 | 1단계 행의 `indicators.prevClose` = 마지막 D봉 종가(t-1 · `BD` 이후 오늘 봉 없음) — **거래량 풀·캐시 풀 공통**. 행의 `price` 는 캐시 풀에서 `null` 이다 | `screen-candidates.mjs:255` · `:372` · `:489` |
| F7 | 룰 전략은 전부 `BREAKOUT`·`LIMIT_ON_DIP` → 데몬 주문 수량 = `floor(budget / splits[0].price)` 이고 `splits[0].price = ref` 라 계획 통과 = 데몬 qty ≥ 1(`MARKET_OPEN` 은 코어뿐 · 코어는 `maxPrice` 로 이미 잰다) | `strategyRules.mjs` `entryMode` · `risk.mjs:379-381` · `core-monthly.mjs:902` |
| F8 | `getOrderableCash` 는 `acquire()`(limiter · guest 칸 포함) + `KIS_BALANCE_TIMEOUT_MS` 타임아웃을 이미 갖는다 | `engine/kis/balance.mjs:190-210` |
| F9 | `BH` 실패 시도 상한 7건의 근거 = *"캔들 루프 뒤 스텝은 일시 실패로 끝나지 않는다"* | `BH` 스펙 KIS 절 |
| F10 | 현 모의 계좌(1억)에서 비중 8% = 800만 원 > 거래량 순위 상한 `MAX_PRICE` 100만 원 → **이 스펙의 정렬 변화는 현 계좌에서 구조적으로 0건** · 🔄 **2026-10-25 정정: 모의 계좌가 1천만 원으로 바뀌었다(사용자)** — 비중 8% = 80만 원 < `MAX_PRICE` 100만 원이라 **주가 80만~100만 원 종목은 이제 실제로 뒤로 밀릴 수 있다**(구조적 0 아님 · 10-22·23 실측 `deprioritizedByBudget` 0 · 비중이 다른 전략은 그 비중으로 다시 계산) | `screen-candidates.mjs:87` |

규모 예: 기준자산 100,000원 × 12% = 12,000원 → 12,000원 초과 종목은 1주도 못 산다. KOSPI100 캐시 풀(`W`)은 대부분 이 대역 밖이다.

### 변경 대상
- `scripts/build-plan.mjs` — 예산 산식·1주 판정을 **export 1벌**로 뽑고 `planCandidate` 가 그것을 쓴다(동작 동치) · 기준자산 산식(`:1309-1310`)도 export 1벌 · `PLAN_SKIP_REASON` 에 코드 1개 추가 · 두 `pushSkip(... 'PLAN_REJECTED' ...)` 호출부가 `r.code` 를 따른다
- `scripts/core-monthly.mjs` — `planCoreCandidate` 의 1주 분기(`:902-903`) 반환에 `code` 필드 1개
- `scripts/screen-candidates.mjs` — 락 안쪽에서 주문가능현금 1회 조회 · `rankCandidates` 에 `poor` 묶음 · 출력 필드 `deprioritizedByBudget`
- `docs/ARCHITECTURE.md` §2.2 — 1단계 KIS 건수 182 → 183 (Q1 = A 일 때)
- `state/` 스키마 변경 **없음** · 마이그레이션 불필요 · `premarket-stage1-<날짜>.json` 에 관측 필드 1개 추가(옛 파일·옛 소비자는 부재로 읽는다 — 2단계는 이 필드를 읽지 않는다)

### 규칙 (결정론)

**R1. 1단계 기준자산 (`budgetCtx`)**
1. `screen-candidates.mjs::main` 에서 **`acquireBuildPlanLock` 뒤 · 거래량 풀 `enrich` 루프 뒤 · `assembleCandidates` 앞**에 `getOrderableCash()` 를 **정확히 1회** 부른다(재시도 없음).
2. `holdings` = `capacityFullKeys` 와 **같은 판독**(`readJSON(positionsPath(false)).positions`). 한 번 읽어 두 곳이 공유해도 되고, 판독 실패 의미는 같아야 한다.
3. `baseEquityKRW` = R5-1 의 export 함수(`build-plan.mjs:1309-1310` 과 같은 함수 · 사본 금지)로 계산.
4. 다음 중 하나면 `budgetCtx = null` → stderr 1줄 `기준자산 판독 불가 — 예산 재정렬 생략, 현행 순서 (<사유>)` → **정렬은 현행과 바이트 동일**:
   - `getOrderableCash` 가 던짐(일시·영구 구분 없이 전부)
   - `positions.json` 판독 실패·부재·`positions` 비배열
   - `baseEquityKRW` 가 유한 양수가 아님
5. ⛔ 이 조회의 실패가 `screen-candidates` 의 exit code 를 바꾸지 않는다(특히 `EXIT_TRANSIENT` 75 금지) — 1단계 실패·`BH` 재시도·알림 사유가 아니다.
6. 성공 시 `budgetCtx = { baseEquityKRW, strategies }`(`strategies` = 이미 읽는 `loadStrategies()` 결과) · stderr 1줄 `예산 재정렬: 기준자산 <N>원`.

**R2. 1주 판정 술어 `affordable(row)`**
1. `p = row.indicators?.prevClose`. `p` 가 유한 양수가 아니면 → `true`(미지로 순위를 흔들지 않는다).
2. `matched = activeKeys.filter((k) => matchesCandidate(row, k))` (정원 무관 · ⛔ 술어 사본 금지 — `matchesCandidate` 하나).
3. `matched` 중 **하나라도** 다음을 만족하면 `true`: `pct = strategies[k]?.position_size_pct` 가 `typeof number` · 유한 · `> 0` 이고, R5-1 의 export 판정(`floor(floor(base × pct / 100) / p) ≥ 1`)이 참.
4. 그 밖은 `false`. pct 손상 키는 *"그 키로는 못 산다"* — 2단계 `planCandidate` 의 `params.positionSizePct 없음/비수치` 거부와 같은 결론이다. ⛔ `Number(v) || 0` 세탁 금지 · ⛔ 20% 상한으로 clamp 금지(`AC`).

**R3. 정렬 (`rankCandidates`)**
1. 분류 순서(먼저 걸리는 쪽): 비부합 → `rest` · `budgetCtx` 있고 `!affordable(row)` → `poor` · (현행 `CL`) 정원 찬 전략에만 부합 → `late` · 그 밖 → `open`.
2. 출력 순서: `[...open, ...late, ...poor, ...rest]`. 그룹 안은 `scoreForRegime` 순서 그대로(안정 분할).
3. ⛔ 어떤 행도 버리지 않는다 · ⛔ `limit`(15) 불변 · `budgetCtx === null` 이면 `poor` 는 항상 비고 출력은 현행과 동일.
4. `matchedSize` = `open + late + poor`(의미 불변 — "부합 행 수"). `deprioritizedSize`(`CL`) = `late` 길이(정원 때문**만**으로 밀린 행). `poorSize` = `poor` 길이 · `budgetCtx === null` 이면 `null`.

**R4. 출력**
1. stage1 JSON 에 `deprioritizedByBudget: poorSize`(`null` = 재정렬 생략 · `0` = 판독 성공·밀린 행 0). 위치는 `deprioritizedByCapacity` 옆.
2. ⛔ 후보 행에 플래그·가격 필드 추가 금지(계획으로 전파돼 `apply-plan` 스키마에 닿는다 — `CL` R8-5 와 같은 이유).
3. stderr 기존 요약 줄(`:769-772`)에 ` · 예산 뒤로 <poorSize ?? '생략'>` 덧붙임. 텔레그램 변경 0.

**R5. 산식 1벌 + 2단계 진단 코드**
1. `build-plan.mjs` 에 순수 함수 export 2개(이름은 구현자 재량):
   - 기준자산: `(orderableCash, holdings) → orderableCash + Σ(qty × avgPrice)` — `:1309-1310` 의 식을 **그대로** 옮긴다(현행 변환 포함 · 동작 동치 · 이 스펙에서 의미를 바꾸지 않는다).
   - 1주 판정: `(baseEquityKRW, positionSizePct, price) → { budgetKRW: floor(base × pct / 100), oneShare: floor(budgetKRW / price) ≥ 1 }`.
   - `planCandidate`(`:354-358`)가 이 함수를 쓰고 기존 `예산 이상`·`1주도 못 산다` 문구·순서를 유지한다.
2. `PLAN_SKIP_REASON` **맨 끝**(`SESSION_NOT_CONFIRMED` 뒤)에 `BUDGET_BELOW_ONE_SHARE: '예산으로 1주 불가'`. ⚠️ 맨 끝인 이유: 선언 순서 = 동률 정렬 순서이고 `G-CS` R6 가 `PLAN_REJECTED` 바로 뒤 = `QUOTE_OUTSIDE_LINES` 를 잠근다.
3. `planCandidate` 의 1주 분기 반환에 `code: 'BUDGET_BELOW_ONE_SHARE'` · `planCoreCandidate` 의 1주 분기(`core-monthly.mjs:902-903`)도 같은 `code`. 그 밖 `ok:false` 는 `code` 없음.
4. 호출부 2곳(`:1592` 코어 · `:1696` 새틀라이트)은 `pushSkip(skipped, reasons, r.code ?? 'PLAN_REJECTED', <기존 문구>)`. 제외 문구(`text`) 불변.
5. 결과: 후보 전부 제외 실패 텔레그램(`formatScreeningFailure`)·계획 `screening.reasons` 에 `예산으로 1주 불가 N` 이 자동으로 실린다(발송 +0).

### 불변식
- 1단계는 **정렬만** 한다 — 제외 0 · 15건 컷 불변 · 최종 판정은 2단계 `planCandidate`(1단계 가격 = 전일 종가 ≠ 2단계 기준가: LW 는 당일 시가 기준 `CU` · 돌파형은 `triggerPrice`).
- 기준자산·보유·가격을 모르면 현행 순서(바이트 동일). ⛔ 미지를 0·어제 값·추정으로 메우지 않는다.
- `strategyEligible`(1·2단계 공용 적격성)에 가격·예산을 넣지 않는다(`CL`).
- 비중 20% 상한·clamp 무접촉(`AC`) · `position_size_pct` 를 1단계에서 고치지 않는다.
- 비용 모델을 판정에 넣지 않는다(`CK`) — 1주 판정은 수수료·세금 없이 2단계와 같은 산식이다.
- 유동성·가격 **절대 임계를 만들지 않는다**(`E-7`) — 예산은 계좌 함수이고 컷이 아니라 순서다 · `MIN_PRICE`·`MAX_PRICE` 불변.
- KIS 호출은 편성 락 안쪽 · limiter 경유(`getOrderableCash` 그대로 · 새 HTTP 경로 0 · `BG-2`).
- 1단계 exit code·재시도 분류 불변(`BH`) · 데몬·`apply-plan`·`evaluateEntry` 무변경.
- 손절·익절 우선순위(§6.1) 무관.

### 토큰 영향
LLM 호출 증감: **+0회/일** (룰).
KIS: **+1건/일**(1단계가 캔들 루프를 완주한 시도에서만 · 정상일 1회) — 1단계 약 182 → 183건. `BH` 실패 시도 상한 7건 불변(이 조회는 캔들 루프 뒤이고 실패해도 일시 실패로 끝나지 않는다 — R1-5). 하락장 매핑 꺼진 DOWNTREND 조기 반환일 0건. ⚠️ **제0원칙 대상 — Q1 승인 필요.**

### 배정
| 작업 | 담당 에이전트 |
|------|---------------|
| R1~R5 구현 + 게이트 | trading-engineer |
| 대시보드 표시 | — (변경 없음) |
| 구현 리뷰(리스크 인접 · 차단 등급 전부) | code-reviewer |
| 커밋·배포(사용자 요청 시) | git-release-manager |

### 게이트 (`G-CV*` · 소스 grep + 값 단언 + 역주입)

| ID | 종류 | 내용 |
|----|------|------|
| `G-CV1` | 값 | `assembleCandidates`/`rankCandidates` 픽스처 — 기준자산 100,000 · 전략 A pct 12(예산 12,000) · **상위 15행 전부 `prevClose` 12,001 이상 + 16위 `prevClose` 9,000** → ⓐ 16위가 `top` 1번 ⓑ 15건 유지 · 입력 행 수 = 출력 그룹 합(버린 행 0) ⓒ `poor` 는 `late` 뒤·`rest` 앞 ⓓ `budgetCtx: null` → 옛 호출(인자 생략)과 `deepEqual` ⓔ `prevClose: null` 행은 `poor` 아님 ⓕ 부합 키 2개(pct 8·12) · 가격 10,000 → `poor` 아님(하나라도) ⓖ pct `"12"`(문자열)·`25`·`NaN` 키만 부합 → 문자열·NaN 은 못 삼(→ `poor`), 25 는 그대로 계산(clamp 없음) ⓗ `matchedSize` = open+late+poor |
| `G-CV2` | grep+값 | ⓐ `Math.floor((baseEquityKRW * positionSizePct) / 100)` 형태의 예산 산식이 `scripts/`·`engine/` 에서 export 함수 본문 1곳 ⓑ `screen-candidates.mjs` 가 그 export 를 import ⓒ `planCandidate` base 100,000 · pct 12 · ref 12,001 → `ok:false` · `code === 'BUDGET_BELOW_ONE_SHARE'` · 문구 `/1주/` ⓓ ref 12,000 → 예산 검사 통과 ⓔ 기준자산 export 가 `build-plan` 본문(`:1310` 자리)에서 쓰인다 |
| `G-CV3` | 통합+grep | 1단계 스텁 하네스(`agStubEnv` 계열)에서 주문가능현금 엔드포인트가 ⓐ 일시 오류(타임아웃) ⓑ 4xx 를 낼 때 → exit 0(≠ 75) · stdout 후보 순서 = 현금 조회를 없앤 실행과 동일 · `deprioritizedByBudget === null` · stderr `기준자산 판독 불가` 1줄 ⓒ 정상 응답 → `deprioritizedByBudget` 정수 ⓓ grep: 소스에서 `getOrderableCash(` 위치 > `acquireBuildPlanLock(` 위치 · `try` 안 |
| `G-CV4` | 값+grep | ⓐ `Object.keys(PLAN_SKIP_REASON).at(-1) === 'BUDGET_BELOW_ONE_SHARE'` ⓑ `G-CS` R6 순서 단언 유지 ⓒ 2단계 픽스처에서 새틀라이트 후보 1건이 1주 불가 → `screening.reasons` 에 그 코드 1 · `PLAN_REJECTED` 0 ⓓ 코어 후보 1주 불가(`maxPrice` 초과) → 같은 코드 ⓔ 다른 `planCandidate` 거부(R:R 미달)는 여전히 `PLAN_REJECTED` |
| `G-CV5` | 통합 | 1단계 스텁의 잔고 엔드포인트 호출 수 = 정상 실행 1 · 하락장 매핑 꺼진 DOWNTREND 조기 반환 0 |

**역주입(전부 exit code 로 판정 · 테스트 이름 grep 금지):** ① `poor` 묶음 제거 → `G-CV1 ⓐ` 빨강 ② 현금 조회를 락 앞으로 → `G-CV3 ⓓ` ③ `catch` 제거(예외 전파) → `G-CV3 ⓐⓑ` ④ 호출부를 `'PLAN_REJECTED'` 고정으로 되돌림 → `G-CV4 ⓒ` ⑤ `planCandidate` 에 예산 산식 사본 → `G-CV2 ⓐ` ⑥ 술어에 `Number(pct) || 0` → `G-CV1 ⓖ`.

### 검증 방법
- `npm --prefix gui run build:main` → `node scripts/test-gate.mjs` — Linux 기준선 *"실패 = O-3 1건뿐"* + `G-CV1~5` ✅.
- 🔬 실물(대장 ② 등록 · 작성 시 모의 1억 → 2026-10-25 현재 1천만 원) · 🔄 2026-10-25: stderr `예산 재정렬: 기준자산 …원` 을 쉼표 표기로 바꿨다(GUI 로그가 8자리 이상 숫자를 `[숫자 마스킹됨]` 으로 가려 10-22·23 실물에서 판정 불가였다 · `G-CV3` 단언 `100,000원`): 1단계가 실제로 돈 날 `state/premarket-stage1-<날짜>.json` 의 `deprioritizedByBudget === 0`(F10 — 동작 변화 0 확인) · stderr `예산 재정렬: 기준자산 …원` 이 GUI 표시 기준자산과 같은 자릿수 · 1단계 소요 +1초 이내.
- ✅ **실물 통과 2026-10-27(mini_pc · 1단계 정상 실행 · `reason` 없음 · DOWNTREND):** `deprioritizedByBudget` 0 · stderr `예산 재정렬: 기준자산 10,043,053원`(쉼표 · 8자리 = 1천만 원 모의 계좌) · 1단계 222.4초(전일 224.7초 · +1초 이내) · 로그 `KOSPI100 캐시 풀 채택 90 · 부합 13 · 정원 뒤로 0 · 예산 뒤로 0`.
- `live` 소액 운용 효과(밀린 행 수 · 2단계 `예산으로 1주 불가` 건수)는 `live` 전환 스펙의 소액 실측 목록이 소유한다.

### 재발 방지 조항 후보 (커밋 시 `CLAUDE.md` 1줄)
> ⛔ **1단계 예산 정렬(`CV`)을 제외로 바꾸지 마라 · 기준자산 판독 실패를 0·어제 값으로 메우지 마라 · 그 조회 실패로 1단계 exit code 를 바꾸지 마라(`BH`) · 예산 산식 사본을 만들지 마라** — 1단계 가격은 전일 종가라 2단계 기준가(LW = 당일 시가 · `CU`)와 다르고 최종 판정은 `planCandidate` 다. `PLAN_SKIP_REASON.BUDGET_BELOW_ONE_SHARE` 는 맨 끝(`G-CS` R6).

### 비범위 (기획자 판정 · YAGNI)
1. **1주 단위 거칠기(실제 비중 < 설정 비중)** — 하지 않는다. `floor` 는 언제나 덜 사는 쪽(보수적)이고 초과 배분은 불가능하다. 남는 예산 재배분은 비중을 사용자 설정 밖으로 넓히는 일이다.
2. **왕복 비용** — 하지 않는다. 판정 축에 비용을 넣지 않는다(`CK`). 비율 비용은 금액과 무관하므로 소액이 비용 비율을 키우지 않는다 — **단 최소 수수료 유무는 확인 필요**(→ 소액 실측 목록).
3. **`qty = 1` 의 1차 익절 불가(`AA`)** — 10만 원 계좌에서는 거의 모든 진입이 1~3주다. `AA` 재개 조건 2(*`live` 전환 스펙*)가 이미 이 판단을 소유한다 → 소액 실측 목록에 재판정 항목으로만 건다.
4. **월간 보유 소액 무력** — 종목당 = 코어 예산 ÷ `core_max_positions`(`build-plan.mjs:581`)라 10만 원 · 다이얼 10% · 10종목이면 1,000원 = 매수 0. **설정 축**(다이얼·종목 수)이고 R5 코드가 원인을 보이게 한다. 코드 변경 없음.
5. **`apply-plan` 축소 후 1주 불가 → 계획 전체 거부**(`apply-plan.mjs:813-819`) — 손대지 않는다. 축소는 `Σ예산 > 주문가능현금 × 0.995` 일 때만이고 출하값(정원 × 비중 ≤ 60%)에서는 구조적으로 드물다. 관측되면 별도 후보.
6. **2단계에서 비중이 큰 전략으로 갈아 배정** — 기각. 가격이 전략을 고르게 되면 사용자의 전략 우선순위가 무너진다.
7. **1단계 `limit` 증설(15 → N)** — 기각. 2단계 KIS 가 늘고 상위가 전부 비싼 날의 구멍은 그대로다.
8. **1단계 텔레그램 문구** — 변경 없음(관측은 stage1 파일·stderr).

### 사용자 판정 (Q)
> **사용자 판정 (2026-10-21):** **Q1 = ⓐ** KIS 주문가능현금 조회 하루 +1건(제0원칙 승인) · **Q2 = ⓐ** 지금 착수 · **Q3 = 걸지 않음**(`live` 선결 과제 아님) · **Q4 = 묶음**(진단 코드 `BUDGET_BELOW_ONE_SHARE` · R5 를 이 스펙에 포함).

- **Q1 기준자산 원천 (제0원칙).** ⓐ **권장** — KIS 주문가능현금 +1건/일(1단계 · 락 안 · limiter 경유) · 현재 값이라 계좌 전환 첫날(= 소액 `live` 첫날)에도 맞다. ⓑ 0건 대안 — 전 거래일 데몬의 `state/daily-risk.json` `baseEquityKRW` 재사용: KIS +0 이지만 **paper → live 전환 첫날 1억 값을 읽어 아무것도 밀지 않는다**(파일에 모드·계좌 축이 없다) · 데몬이 안 뜬 다음 날은 부재 → 생략. 정확히 목표일에 무력이라 권장하지 않는다.
- **Q2 착수 시점.** ⓐ **권장** — 지금(현 1억 모의에서 동작 변화 0 · 게이트로 검증 · 소액 첫날 바로 필요) ⓑ `live` 전환 스펙과 함께.
- **Q3 `live` 선결 과제로 걸 것인가.** **권장: 걸지 않는다** — 손실 축이 아니다(없으면 그날 신규 진입 0 = 안전 방향). 대신 소액 실측 목록에 *"CV 커밋 여부 확인"* 1줄을 둔다.
- **Q4 R5(진단 코드)를 이 스펙에 묶을 것인가.** **권장: 묶는다** — 소액에서는 1주 불가가 지배적 제외 사유가 되는데 지금은 `가격선 산출 거부` 로 보여 원인 오판을 부른다(문구 불변 · 코드 1개 · 발송 +0).

> 투자 자문 아님. 모의투자 성과는 실거래를 보장하지 않는다.
