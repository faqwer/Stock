# 스펙 ② — 자금 구조 (코어/새틀라이트 분리 + 국면 단위 노출 상한)

**상태:** 대기(리뷰 2회차) · **코드 변경 없음** — 결정론적 스펙만
**작성:** 2026-08-26 (1회차) · **개정:** 2026-08-26 (리뷰어 차단 10건 + 권고 3건 반영) · **결정 반영:** 2026-08-26 (사용자 §11-B 안-2 시가 기준 확정)
**계열:** 전략 엔진 트랙 5단계 스펙 중 **②** (①=지표 계층 · ②=자금 구조 · ③=월간 트랙 · ④=다전략 구조 · ⑤=일간 전략)
**입력 문서:**
- [`WORK-2026-08-26-strategy-catalog-review.md`](WORK-2026-08-26-strategy-catalog-review.md) §2.6-4 · §6-② · B-3
- [`TradingStrategy.md`](TradingStrategy.md) §1 · §4-2
- [`SystemDesign.md`](SystemDesign.md) §4.3 (거래 범위 제한) · §5.2 (전략 스키마)
- [`ARCHITECTURE.md`](ARCHITECTURE.md) §4.1 (국면 파라미터) · §6 (리스크)
- `CLAUDE.md` 확정 결정 (`positions`·`watchlist` postgres_changes 금지, 계획의 `entry.minPrice`·`maxPrice` 필수, `BREAKOUT` 기준가는 `triggerPrice`, 진입 당시 전략 유지)

**리뷰어:** `code-reviewer` (**리스크 로직 커밋 게이트 — 필수**).
**리뷰 시 특별히 봐 달라고 표시한 지점:** §0(경계 결정), §5-A(국면 상한 산식), §5-C(초과 배분 처리 순서), §7-A·B(예약·정합), §8(불변식 3·4·5).

**개정 요약 (리뷰 1회차 대비):**
- **최상위 순환 지적 해소** — §0에 옵션 A 명시 (스키마·필드만 잠그고 다전략 로직은 ④와 함께 활성). §3.4·§6.3·§6.4·§7 재작성
- **차단 10건 전부 반영** — §11-B 노출 산식은 **안-2 시가 기준 확정 (2026-08-26 사용자)**, 나머지 9건은 스펙 안에서 판정
- **권고 3건 반영** — §9-A 노출 컬럼과 §3.3 `regime_max_positions` 컬럼 신설을 ④로 이관. §10-A G-12 코드 지점 명시
- **불변식 4 완전화** — 부등식 체인의 마지막 고리(`≤ baseEquityKRW`) 추가

> **면책:** 이 문서는 투자 자문이 아니다. 어떤 구성도 수익을 보장하지 않으며,
> 모의투자 성과는 실거래를 보장하지 않는다.

---

## 0. 이 스펙의 자리 — **경계 결정 (개정 최상위)**

전략 엔진 트랙 착수 시 사용자는 다음을 확정했다 (2026-08-26):

1. 다전략 병행 — 국면당 전략은 사용자가 GUI에서 **복수 선택**
2. **월간 코어 우선** · 자금이 위에서 아래로 흐른다
3. 검증은 `paper` 에서

②는 ③④⑤ 세 스펙 모두의 공통 기반이다 — 자금 배분을 먼저 정하지 않으면 뒤 스펙들이
같은 결정을 두 번 한다. 그래서 ②를 먼저 잠근다.

### 0.1 순환 지적과 그 해소 (리뷰 1회차 최상위)

리뷰어의 최상위 지적: *"②는 ③④⑤의 공통 기반인데 다전략 활성화 조항(§6.3·§6.4·§3.4)들이
④에 의존 → 순환."*

**결정: 옵션 A — ②는 스키마·필드·초기값·인터페이스만 잠근다. 다전략 로직은 전부 ④와 함께 활성화한다.**

옵션 후보:
- **(A) 스키마 잠금 + 로직은 ④와 함께 열기** ← **채택**
- (B) ④의 일부(strategyKey 조회 규약·다전략 활성화 게이트)를 ② 스펙에 흡수 → ② 두꺼워짐
- (C) 하이브리드 — 스키마는 다전략 대비, 로직 활성 게이트는 별도 플래그로 잠금

**채택 근거:**
- ②의 존재 이유는 *"뒤에서 두 번 설계하는 것을 막는 것"* 이다. 스키마·인터페이스만 잠그면
  뒤(③④⑤)가 같은 필드를 안전하게 참조할 수 있고 두 번 설계될 여지가 사라진다.
- 다전략 로직은 ④의 GUI(복수 선택 UI)와 짝이 필수다. 여기서 로직만 짜면 **UI 없는 코드가
  현재 시스템에 들어와 있게 되고**, 사용자가 켜지 않아도 존재만으로 오작동을 유발할 수 있다.
- (B)는 ②가 두꺼워지면 리뷰가 늦어지고 ③(월간 트랙 · 사용자 우선순위) 착수를 지연시킨다.
- (C)는 "잠긴 코드" 라는 상태를 하나 더 만든다. 잠금 플래그가 실수로 켜질 수 있고, 잠긴
  코드는 테스트되지 않아 활성 시점에 버그가 발견된다.

### 0.2 ②가 오늘 만드는 것

**이 스펙이 다루는 것:**
- 코어(월간) vs 새틀라이트(일간)의 자금 몫을 정하는 **계산 규칙**과 **저장 스키마**
- ③(월간 트랙)이 자금을 예약·해제하는 **인터페이스**
- 계획 편성(`build-plan`) · 계획 검증(`apply-plan`)의 **정합 검증 블록**
- 노출 산식은 **시가 기준으로 확정 (2026-08-26 사용자 결정, §11-B)** — `Σ (qty × currentPrice)`

**이 스펙이 다루지 않는 것 (다른 스펙으로 이관):**
- **다전략 활성화 로직** (`resolveActiveStrategy` 복수화 · 후보별 전략 배정) → **④**
- **`settings.<regime>_max_positions` 컬럼 신설** → **④** (권고 지적 반영 · §3.3 개정)
- **`settings.<regime>_exposure_pct` 컬럼 신설** → **④** (권고 지적 반영 · §3.4 개정)
- **GUI 편집 화면** (자금 배분 · 국면 상한) → **④**
- **월간 리밸런싱 로직 · 팩터 스코어링 · 유니버스 조달** → **③**
- **일간 진입·청산 룰(터틀·LW·ORB…)** → **⑤**

### 0.3 이 결정의 부작용 관리

옵션 A를 채택하면 **②만 완료된 상태에서는 다전략이 켜지지 않는다** — 현행 단수 전략
동작이 그대로 유지된다. 이것은 안전 방향이다.

- `settings.core_pct` · `satellite_pct` 두 컬럼만 신설된다 (§4.1)
- `positions.capital_bucket` · `candidates[i].capitalBucket` 두 필드가 신설된다 (§4.3·§4.4)
- 국면 상한 컬럼(`<regime>_max_positions`·`<regime>_exposure_pct`)은 **④에서 신설**한다
- 다전략 로직(`resolveActiveStrategy` 복수화)은 **④에서 활성**한다
- **② 완료 후 ~ ④ 완료 전 기간**에는 코어/새틀라이트 몫이 분리되되, 전략은 단수로 돈다
  → ③(월간 트랙)이 코어 예산을 소비하고, ⑤(일간 전략)까지 열리기 전에는 새틀라이트가
  현행 단수 전략을 그대로 쓴다

---

## 1. 결정된 것 (재추론 금지)

이 절의 값은 스펙을 마감할 때 리뷰·사용자가 확정해야 한다. **여기서는 형태와 근거만
잠근다** — 파라미터 숫자값은 §9에 표로 뽑아 두었다.

| # | 결정 | 근거 |
|---|---|---|
| D-1 | 자금을 **두 몫**으로 나눈다: **코어(월간)** + **새틀라이트(일간)** | TradingStrategy §1·§2 역할 분담 · 검수 §2.6 |
| D-2 | 코어/새틀라이트 **비율은 국면과 무관한 사용자 파라미터** (GUI로 편집 · **GUI는 ④의 몫**) | 코어의 존재 이유는 대세 하락 방어인데 국면별로 바꾸면 취지가 흔들린다 |
| D-3 | 국면 배율(§2.6 하락장 0.5)은 **코어 몫 안에서만** 적용한다 | 새틀라이트는 국면 파라미터(`allowNewEntry`·`maxPositions`)로 이미 조여진다 |
| D-4 | **국면 단위 총 노출 상한을 신설한다는 결정은 ②가 내리고, 스키마·로직은 ④에서 만든다** | B-3 — 없으면 전략 수에 비례해 노출 증가. **개정: ②가 컬럼을 만들지 않는다** |
| D-5 | 상한 강제는 **`build-plan.mjs` 계획 생성 단계**에서 한다. `evaluateEntry`·`cashGate`는 그대로 둔다 | 3층 주문 가드(SystemDesign §4.3)와 겹치지 않게, "먼저 체결이 굶긴다" 문제의 원천에서 자른다 |
| D-6 | **자금 예약 상태는 별도 파일에 두지 않는다** — `plan.candidates[i].budgetKRW`의 합계가 곧 예약이다 | 예약을 별도 상태로 두면 계획과 갈라져 진실이 둘이 된다 |
| D-7 | 계획 생성 시 **코어 예산 → 새틀라이트 예산 → 후보별 배분** 순서로 결정한다 | D-2와 정합 · 코어가 부족해도 새틀라이트는 남는 만큼 편성한다 |
| D-8 | **월간 코어 후보는 새틀라이트 예산에서 배제된다** — 후보별 배분은 배타적이다 | 같은 종목이 두 몫에서 예산을 받으면 노출이 이중 계상된다 |
| D-9 | **② 마감 시점 계획의 `capitalBucket` 기본값은 `'satellite'`** (개정 신설) | ④가 `strategyKey` 를 채우기 전까지 룰·LLM 경로 모두 이 기본값으로 채운다. `null` 을 남기면 §7-B 검증이 튕긴다 |
| D-10 | **노출 산식은 시가 기준** — `coreReservedByHoldings = Σ (qty × currentPrice)` (2026-08-26 사용자 결정) | 국면 배율의 취지(*"현재 노출 통제"*)에 정합 · 원금 기준은 평가익 큰 코어가 상한 초과인데도 새 코어 편성. `currentPrice` 조회 규약은 §11-B |

**결정하지 않은 것 (다음 스펙의 몫):**
- 국면 배율값 (§2.6이 "스펙에서 확정"으로 남겼다 — ③에서 확정)
- 배율 적용 시 축소를 **어느 종목부터** 하는가 (§2.6 스펙 판단 — ③)
- `CORRECTION`에서도 배율을 낮출 것인가 (§2.6 — ③)
- `<regime>_max_positions` · `<regime>_exposure_pct` 컬럼 스키마 (④)
- `regimeMaxPositions` 데몬 참조 로직 (④)

---

## 2. 자금 두 몫의 정의

### 2.1 기준자산 (base equity)

현행 `build-plan.mjs:371`이 이미 계산한다:

```
baseEquityKRW = orderableCash + Σ(보유 qty × 보유 avgPrice)
```

**이 정의는 그대로 쓴다.** 코어/새틀라이트 분리는 이 값의 **분할**이지 재정의가 아니다.

### 2.2 코어 몫 · 새틀라이트 몫

사용자가 GUI에서 편집하는 **한 쌍의 백분율**을 도입한다 (**GUI 편집 화면은 ④의 몫**):

| 파라미터 | 의미 | 제약 |
|---|---|---|
| `corePct` | 기준자산 중 코어에 배정 | 0~100 · 정수 |
| `satellitePct` | 새틀라이트에 배정 | `corePct + satellitePct ≤ 100` |

**"≤ 100"이 등호가 아닌 이유는 현금 여유(unallocated) 자리를 남기기 위해서다.** 남은 몫은
어느 쪽도 쓰지 않고 다음 리밸런싱까지 대기한다. 강제로 100을 채우면 코어 부족 시
그 몫이 새틀라이트로 쏠린다 — D-2를 위반한다.

계산:

```
coreBudgetKRW      = floor(baseEquityKRW × corePct / 100)
satelliteBudgetKRW = floor(baseEquityKRW × satellitePct / 100)
```

이 두 값이 **각 몫의 상한**이다. 계획 편성이 상한을 초과할 수 없다.

**미설정(`corePct + satellitePct === 0`) 예외는 §6.1에서 정의한다** — 정합식 §7-A에서
명시적으로 우회한다(예외를 넣지 않으면 `floor(X × 0 / 100) = 0` 저장 vs
`satelliteBudgetKRW = baseEquityKRW` 대체값이 어긋난다).

### 2.3 국면 배율의 자리 (D-3 · ③이 확정할 것)

**코어 몫에만** 적용된다:

```
coreExposureCap = coreBudgetKRW × regimeMultiplier
```

- `UPTREND` · `SIDEWAYS` · `CORRECTION`: `regimeMultiplier` 기본 1.0 (③에서 확정)
- `DOWNTREND`: `regimeMultiplier` 0.5 (§2.6 명시값, ③에서 확정)

새틀라이트는 국면 파라미터(현행 `maxPositions`·`positionSizePct`·`allowNewEntry`)가 이미
조이므로 배율을 걸지 않는다. `DOWNTREND`면 새틀라이트 `allowNewEntry=false` → 새 후보 0건.

**이 배율은 ②가 상한을 계산하는 데만 쓰고 ②가 값을 정하지 않는다.** ③이 값과 대상 종목
축소 규칙(팩터 하위? 균등 비례?)을 함께 확정한다.

---

## 3. 국면 단위 총 노출 상한 (B-3 해소 — **④와 함께 활성**)

### 3.1 왜 필요한가 (반복해 두는 것 — 실행부가 이 자리에서 흔들리기 쉽다)

`strategies` 테이블은 `max_positions`·`position_size_pct`를 **전략별 컬럼**으로 갖는다
(`0006_strategies_and_settings.sql:45-46`). 국면에 전략 3개를 넣고 각각 5종목·15%면
**최대 15포지션 × 15% = 225%.** 4층 방어(주문가능현금)가 실제 초과 매수는 막지만:

- **계획 단계에서 이미 거짓인 계획**이 만들어진다
- **먼저 체결된 전략이 현금을 먹고 뒤 전략은 굶는다.** 순서는 라운드로빈·tick 예산·시장가
  진행에 좌우돼 **날마다 다르다** — 사용자가 의도하지 않은 편향

### 3.2 상한 두 축

| 상한 | 의미 | 산식 |
|---|---|---|
| `regimeMaxPositions` | 국면에서 동시 보유할 수 있는 **총 포지션 수** | 국면 전체가 갖는 하나의 값 (전략별 값의 합이나 최댓값이 아니다) |
| `regimeMaxExposurePct` | 국면에서 신규 진입 예산의 **총 상한 (%)** — 새틀라이트 몫 대비 | 국면에 배정된 전략들의 `position_size_pct × max_positions` 합계가 이 값을 넘지 못하도록 계획 편성 |

### 3.3 `regimeMaxPositions`의 원천 — **④로 이관**

**개정 (리뷰어 권고 반영):** 이 컬럼(및 `settings.<regime>_max_positions` 3벌)의 신설은
**④와 함께**한다. ②는 컬럼을 만들지 않는다.

이유:
- ④가 `settings` 를 다전략 대응으로 확장하며(`<regime>_strategy_keys` 배열/조인) 같은
  마이그레이션 안에서 처리하는 것이 자연스럽다
- ② 완료 후 ~ ④ 완료 전 기간에는 현행 단수 전략의 `strategy.max_positions` 가 그대로
  `regimeParams.maxPositions` 로 흐른다 (§6.3 · 로직 변경 없음)
- ②가 이 컬럼을 만들어 두어도 데몬 로직이 참조를 바꾸지 않으면 미사용 필드가 된다 — YAGNI

**②는 인터페이스만 잠근다:** `capitalPlan.regimeMaxPositions` 필드는 계획 파일에 실린다
(§4.3). ② 마감 시점 값은 **현행 `regimeParams.maxPositions` 그대로**(단수 전략 시대 값)다.
④가 신설되면 그 시점부터 이 필드의 원천이 `settings.<regime>_max_positions` 로 바뀐다.

**④가 확정할 것 (이관):**
- `settings.<regime>_max_positions` 3벌 컬럼 신설 · GUI 편집
- `currentRegimeParams()` 가 이 컬럼을 참조하도록 로직 개정
- 계획 편성 시 후보 수 상한 검증(§3.5 절차 4)이 이 값을 참조

### 3.4 `regimeMaxExposurePct`의 원천 — **④로 이관**

**개정 (리뷰어 권고 + 차단 9번 반영):** 이 컬럼 신설도 **④와 함께**한다.

1회차 스펙은 *"새틀라이트 몫의 100%를 초기값으로"* 라고 적었으나 리뷰어 지적대로
**다전략 켠 첫 날 아무것도 안 조여진다** — `regimeMaxPositions`로만 조여지고
`position_size_pct × N`이 새틀라이트 몫을 초과 가능. ④가 다전략을 켜는 순간 이 컬럼이
있어야 안전 초기값을 정할 수 있다.

**② 완료 후 ~ ④ 완료 전 기간의 동작:**
- 현행 단수 전략이라 이 문제 자체가 없다 (`position_size_pct × max_positions` 하나뿐)
- 새틀라이트 몫 = `satelliteBudgetKRW` 를 상한으로 그대로 쓴다 (계획 예산 합이 이 값 이하)

**④가 확정할 것 (이관):**
- `settings.<regime>_exposure_pct` 3벌 컬럼 신설 · GUI 편집
- 안전 초기값 (`100 / 전략 수` 또는 다전략 활성화 시 GUI 강제 확인)
- 계획 편성 시 예산 합 상한 검증(§3.5 절차 3)이 이 값을 참조

### 3.5 종목당 배분

**계획 편성 순서 (D-5 · D-7 · D-8 · D-9 정합):**

```
1. 코어 예산 → 월간 트랙(③)이 후보와 budgetKRW를 채운다
2. 남은 새틀라이트 예산 = satelliteBudgetKRW − Σ(코어 후보 중 새틀라이트에도 걸리는 것)
   ※ D-8: 코어 후보는 새틀라이트 예산에서 배제된다. 이 뺄셈이 그 강제다.
   ※ ④ 이전: 새틀라이트 몫 그대로 상한
   ※ ④ 이후: satelliteBudgetKRW × regimeMaxExposurePct / 100 = regimeSatelliteCapKRW 를 상한
3. 새틀라이트 후보를 훑으며 배정한다
   - ④ 이전 (단수 전략): 후보마다 배정 예산 = min(strategy.position_size_pct × baseEquityKRW / 100,
                                                    남은 새틀라이트 예산,
                                                    남은 슬롯 1개분)
   - ④ 이후 (다전략): 후보마다 배정 예산 = min(strategies[candidate.strategyKey].position_size_pct
                                                × baseEquityKRW / 100, ...) 
     ※ 후보의 strategyKey → strategies[key].position_size_pct 조회 규약 (차단 3번 해소)
   - 배정이 0이 되면 그 후보는 계획에서 제외 (플레이스홀더로 넣지 않는다)
4. 후보 수가 regimeMaxPositions 를 넘으면 우선순위 낮은 순으로 자른다
   ※ ② 마감 시점: regimeMaxPositions = 현행 strategy.max_positions
   ※ ④ 이후: regimeMaxPositions = settings.<regime>_max_positions
5. Σ(budgetKRW) 가 계획의 총 예산이고, apply-plan.mjs 의 cashCheck 가 이 값을 KIS 주문가능
   현금과 대조한다 (현행 그대로)
```

**"우선순위"의 정의는 ④가 확정한다** — ②에서는 현행 룰 경로가 이미 갖는 순서(입력 순서 =
후보 우선순위)를 유지한다.

**모든 후보는 `strategyKey` 를 반드시 갖는다 (D-9 정합 · 차단 3번):**
- **② 마감 시점 (단수 전략):** `candidate.strategyKey = activeStrategyKey`(하트비트 갱신값)
- **④ 이후 (다전략):** 후보별로 배정된 전략 키 (④가 배정 규약 확정)

---

## 4. 상태 스키마 변경

### 4.1 마이그레이션 번호 예약

**`0015_capital_structure.sql`.**

**개정 (권고 반영 · §3.3·§3.4를 ④로 이관):** ② 마이그레이션은 아래 3개 필드만 만든다.
`<regime>_max_positions` · `<regime>_exposure_pct` 6개 컬럼은 ④의 마이그레이션이 담는다.

내용 (개괄만 · 실제 SQL은 개발자가 작성):

```
-- 4-A. settings 확장 (단일 행 유지) — 코어/새틀라이트 몫 2개 컬럼만
alter table public.settings
  add column if not exists core_pct       int  not null default 0 check (core_pct between 0 and 100),
  add column if not exists satellite_pct  int  not null default 0 check (satellite_pct between 0 and 100),
  add constraint settings_pct_sum check (core_pct + satellite_pct <= 100);

-- 4-B. positions 에 자금 몫 태그 (③ 소비용)
alter table public.positions
  add column if not exists capital_bucket text
    check (capital_bucket in ('core','satellite'));

-- 4-C. schema_version → 15
insert into public.schema_version (version) values (15) on conflict do nothing;
notify pgrst, 'reload schema';
```

**중요:**

- `DOWNTREND` 컬럼은 두지 않는다 — 현행 규약(0006)과 정합 · 신규 진입 금지
- `core_pct`·`satellite_pct` **기본값 0**: 마이그레이션이 자동으로 자금 배분을 바꾸지 않는다.
  사용자가 GUI로 채우기 전에는 §6.1의 "미설정 = 전 자금 새틀라이트" 로 동작한다
- `settings_pct_sum` check는 `add constraint if not exists` 처리에 주의 (조건부 DO 블록으로
  감싼다 — 0006의 FK 부여 패턴과 같은 방식)
- `positions.capital_bucket`은 **③이 채운다** — ②가 만드는 컬럼이지만 소비는 ③에서
- **`<regime>_max_positions` · `<regime>_exposure_pct` 6개 컬럼은 ④의 마이그레이션이 담는다**
  (권고 반영 · YAGNI)

### 4.2 웹 미러 영향 (CLAUDE.md 확정 결정)

**`postgres_changes` 3종은 그대로 `daemon_heartbeat`·`orders`·`fills` — 늘리지 않는다.**

- `settings` 편집은 GUI 전용이므로 웹 구독이 필요 없다. **웹은 60초 폴링으로 읽는다.**
- `positions.capital_bucket` 추가는 기존 `positions` 60초 폴링에 실려 온다.
- **`replica identity full`을 걸지 않는다** — CLAUDE.md 확정 결정. `positions`의 DELETE가
  RLS를 우회하는 함정을 다시 열지 않는다.
- `supabase-selftest.mjs`가 매 실행 이 조건을 감시하고 있으므로 실수를 자동 감지한다.

### 4.3 `state/plan-YYYY-MM-DD.json` 확장

계획 파일의 스키마에 두 필드를 더한다. `apply-plan.mjs` 검증 대상이 된다.

```jsonc
{
  "asOfDate": "2026-07-28",
  "regime": "UPTREND",
  "generatedAt": "...",
  "cashKRW": 100000000,
  "capitalPlan": {                     // ← 신설
    "baseEquityKRW":       100000000,
    "corePct":             40,
    "satellitePct":        60,
    "coreBudgetKRW":       40000000,
    "satelliteBudgetKRW":  60000000,
    "regimeMultiplier":    1.0,
    "coreExposureCapKRW":  40000000,
    "regimeSatelliteCapKRW": 60000000,
    "regimeMaxPositions":  5,
    "unsetFallback":       false        // ← 신설 (차단 2번 해소) · true면 §6.1 미설정 모드
  },
  "candidates": [
    {
      "ticker": "005930",
      "capitalBucket": "satellite",   // ← 신설 · 필수 (D-9 기본값)
      "strategyKey": "default-uptrend", // ← ② 마감 시점: activeStrategyKey · ④가 다전략 규약 확정
      "budgetKRW": 15000000,
      /* ... 나머지 현행 유지 ... */
    }
  ],
  "cashCheck": { /* 현행 유지 */ }
}
```

**필드 규약:**

- `capitalPlan`은 **필수**다. 값들의 합계 정합성은 `apply-plan.mjs`가 검증한다 (§7-A).
- `capitalPlan.unsetFallback` (신설 · 차단 2번): `corePct + satellitePct === 0` 인 미설정
  상태이면 `true`. 이때 §7-A의 정합식 검증이 우회된다.
- `capitalPlan.regimeMaxPositions` (스냅샷 · 차단 4번 해소): **`settings` 참조가 원천이지만
  계획 편성 시점의 값을 스냅샷한다.** 데몬(§6.3)은 매 tick `settings` 를 참조(원천)하고,
  `apply-plan` 검증(§7-A)은 스냅샷 값에 대해 정합만 본다(계획 편성이 실제로 그 값을 반영했는지).
  이유: 계획 편성 후 GUI로 값을 바꾸면 데몬은 새 값을 쓰되, 계획 파일 자체는 편성 시점의
  근거를 보존해야 한다 (감사 · 사후 분석). 
- `candidates[i].capitalBucket`은 **필수**다. 누락은 거부 (§7-B).
  **② 마감 시점 build-plan · trade-strategist는 모든 후보에 `'satellite'` 를 기본으로 채운다**
  (D-9 · 차단 7번 해소). ③이 코어 후보를 담기 시작하면 그때부터 `'core'` 가 섞인다.
  `entry.minPrice`·`maxPrice`와 같은 취급 — CLAUDE.md 확정 결정의 "없으면 조용히 검사 생략"
  함정을 피한다.
- `candidates[i].strategyKey`는 **필수**다 (차단 3번 해소).
  **② 마감 시점 build-plan은 `activeStrategyKey` 를 그대로 채운다** — 현행 단수 전략이라
  모든 후보가 같은 값이다. ④가 다전략을 켜면 후보별로 배정된 전략 키가 들어간다.
  trade-strategist(LLM 경로)도 이 필드를 채워야 한다 → **프롬프트에 명시**한다.

### 4.4 `state/positions.json` 확장

```jsonc
{
  "ticker": "005930",
  "capitalBucket": "core",             // ← 신설 · 진입 시 확정 · 이후 불변
  "strategyTag": "...",
  /* ... 현행 필드 유지 ... */
}
```

**규약:**

- `capitalBucket`은 **진입 당시 확정되고 이후 바뀌지 않는다** — SystemDesign §5.2.1
  "진입 당시 전략 유지"와 같은 원리. 리밸런싱으로 몫이 바뀌어도 기존 포지션의 태그는
  그대로다.
- **마이그레이션 부담 (차단 8번 해소):** 옛 포지션(태그 없음)은 `null`로 남는다.
  **`null` 포지션은 새틀라이트로 취급**한다 (§6.2). 이유는 §7-C.
  - **옛 포지션 중 사용자 의도상 "코어 컨셉" 이던 종목은 자동으로 새틀라이트가 된다** →
    `holdingDays > 5 && pnlPct < 2` 룰 청산 대상이 된다. 
  - **사용자 안내:** ② 배포 시 릴리스 노트에 *"옛 포지션(② 이전에 진입)은 전부 새틀라이트로
    분류됩니다. 코어로 유지하려면 청산 후 코어 예산에서 재진입하세요"* 를 담는다.
  - **자동 재분류 스크립트는 만들지 않는다** — ②는 코어를 골라 낼 근거(팩터 스코어)가 없다.
    자동으로 채우면 실제 코어 취지와 어긋난 종목을 태그해 §11-D의 `holdingDays > 5` 우회
    분기가 잘못된 종목에 걸린다.

---

## 5. 상한 강제의 코드 지점 (D-5)

### 5.1 계획 편성 — `build-plan.mjs`

**이 파일 안에 국면 상한과 코어/새틀라이트 분리 로직을 넣는다.** 다른 파일 아니다.

이유:

- `evaluateEntry`(`engine/risk.mjs:318`)에 넣으면 tick마다 배분 계산이 도는데, 그 자리는
  **가격 스칼라 1개** 기반이라 예산 뷰를 갖지 않는다. 넣으려면 상태를 옮겨야 하고 그건
  D-6(예약 상태 별도 파일 금지)을 위반한다.
- `apply-plan.mjs`에 넣으면 **계획을 만드는 곳과 검증하는 곳이 갈라져** 룰 경로와 LLM 경로
  둘 다 개별로 상한을 알아야 한다. `build-plan.mjs`가 이미 룰 경로 원천이므로 여기서 만들고
  `apply-plan.mjs`는 **검증만** 한다 (§7-A).
- `daemon.mjs`에 넣으면 장중에 상한이 바뀔 여지가 생긴다 — 상한은 계획과 함께 굳어야
  안전하다.

#### 5-A. `regimeMaxExposurePct` × `positionSizePct` 초과 처리 (**리뷰 필수**)

문제: 전략 3개의 `position_size_pct` 합이 `regimeMaxExposurePct`를 초과하면 어떻게 배분?
(④가 다전략을 켠 이후 시나리오 — ② 마감 시점에는 단수라 이 문제 자체가 없다)

**결정 (§3.5 절차 3의 정의):** **후보 단위로 순서대로 소진하고, 그 후보의 배정이 0이 되면
계획에서 제외한다.**

- 후보의 `position_size_pct` 를 **후보 단위로 축소하지 않는다** — 스케일 다운은 계획의
  손절·익절과 얽혀 R:R을 흔든다. 이미 `apply-plan.mjs`가 검증한 R:R이 무의미해진다.
- "남은 새틀라이트 예산"이 후보의 요구액보다 적으면 그 후보는 **통째로 제외한다**.
- 마지막 후보가 자릿수(예: 1주)에 못 맞으면 마찬가지로 제외 — 현행 `build-plan.mjs:236`이
  이미 하는 검사와 정합.

**대안 검토:** 후보별로 예산을 비례 축소하는 안. 채택하지 않는다 — R:R 파괴 + 손절폭이
같은 %인데 원금이 작아 실제 손실 금액이 왜곡된다.

### 5.2 진입 게이트 — `engine/risk.mjs::evaluateEntry`

**② 마감 시점: 현행 게이트 6종을 건드리지 않는다.** 상한은 계획 안에 이미 반영돼 있으므로
`budgetKRW`가 `evaluateEntry`에 도달할 때는 이미 규격에 맞다.

**④가 활성한 이후:** `regimeParams.maxPositions` 의 원천이 `settings.<regime>_max_positions`
로 바뀐다. 시그니처 변경 없음 · 판정 위치(`risk.mjs:320`) 그대로.

### 5.3 주문 게이트 — `engine/executor.mjs::cashGate`

**손대지 않는다.** SystemDesign §4.3의 3층 방어(주문가능현금)는 **4층 방어의 마지막 벽**
이지 배분 도구가 아니다. 상한이 여기까지 새면 이미 §5.1이 실패한 것이고, cashGate가
`INSUFFICIENT_CASH`로 개별 시그널을 튕기더라도 그것은 안전망이지 배분 정책이 아니다.

---

## 6. 데몬 관점의 동작

### 6.1 `settings` 미설정 · 마이그레이션 직후 (차단 2번 해소)

`core_pct=0` · `satellite_pct=0`으로 시딩된 상태에서 데몬이 기동하면:

**정의: `core_pct + satellite_pct === 0` 이면 "미설정" 으로 본다. 이때는 전 자금을
새틀라이트로 배정한다** (즉 `satelliteBudgetKRW = baseEquityKRW`).

**이 예외를 정합식 검증(§7-A)이 어떻게 처리하는가:**
- `capitalPlan.unsetFallback === true` 로 표기 (§4.3)
- §7-A 검증은 `unsetFallback === true` 이면 `satelliteBudgetKRW == floor(baseEquityKRW ×
  satellitePct / 100)` 검사를 **우회**한다 (satellitePct=0인데 satelliteBudgetKRW=baseEquityKRW인 대체 규약 때문)
- 나머지 검증(부등식·필드 필수·정수 범위)은 그대로

이유:
- 마이그레이션이 자동으로 매매 정책을 바꾸지 않는다 — 사용자가 GUI로 값을 채울 때까지
  현행 동작(전 자금이 일간 룰에 흐르는 상태)을 유지한다.
- **월간 트랙이 아직 소비자가 없으므로** 코어 몫이 0이라도 손해가 없다.
- 사용자가 GUI에서 값을 채우는 순간 새 계획부터 두 몫이 나뉜다.

### 6.2 옛 포지션 (`capitalBucket = null`)

**새틀라이트로 취급한다.**

- 국면 파라미터(현행 `maxPositions`·`positionSizePct`)로 관리
- 리밸런싱 대상 아님
- 청산 규칙: 현행 `holdingDays > 5 && pnlPct < 2` 그대로 적용 (③이 코어에는 예외를
  둘 것이지만 새틀라이트에는 유지)
- 옛 포지션 처리 규약과 사용자 안내는 §4.4에 명시

### 6.3 `regimeParams.maxPositions`의 원천 — **② 마감 시점 변경 없음**

**개정 (권고 · 차단 3번·9번 반영):** ②는 이 함수를 손대지 않는다. ④가 활성될 때 함께
개정한다.

**② 마감 시점 (현행 그대로):**
- `currentRegimeParams()` (`daemon.mjs:418`)가 활성 전략 하나의 `max_positions` 를 반환
- 이 값이 `evaluateEntry` 의 두 번째 게이트(`risk.mjs:320`) 원천

**④가 활성한 이후 (이관):**
- 원천을 `settings.<regime>_max_positions` 로 대체
- fail-closed: `settings` 로드 실패 시 0 (신규 진입 없음)

### 6.4 하트비트 — **② 마감 시점 변경 없음** (차단 10번 해소)

`daemon_heartbeat.active_strategy_key`는 그대로 유지한다.

**② 마감 시점:** 현행 단수 전략이라 이 필드가 그대로 표시된다. 사용자·감시자에게 혼동
없음.

**④가 활성한 이후:** 여러 전략이 동시에 활성이라 1행으로 표시할 수 없다 — 이 표기의
갱신은 ④의 몫이다.

**리뷰어의 우려 (*"② 활성 순간부터 사용자는 활성 전략 하나만 본다 — 실제는 여러 전략"*)
해소:** ②는 다전략을 활성하지 않는다 (옵션 A · §0.1). ② 완료 후 ~ ④ 완료 전 기간에는
현행 단수 전략이 그대로 돌므로 하트비트 1행과 실제가 일치한다.

---

## 7. `apply-plan.mjs` 검증 확장

### 7-A. `capitalPlan` 정합성 (신규 검증 블록)

```
- capitalPlan 존재 필수
- baseEquityKRW > 0
- 0 ≤ corePct, satellitePct  ·  corePct + satellitePct ≤ 100
- unsetFallback 필드 존재 (boolean)
- unsetFallback === true 이면:
    · corePct + satellitePct === 0 이어야 함
    · coreBudgetKRW === 0
    · satelliteBudgetKRW === baseEquityKRW (미설정 모드 대체값)
    · coreExposureCapKRW === 0
    · regimeSatelliteCapKRW === baseEquityKRW
- unsetFallback === false 이면 (정상 모드):
    · coreBudgetKRW == floor(baseEquityKRW × corePct / 100)  ± 1 (내림 오차)
    · satelliteBudgetKRW == floor(baseEquityKRW × satellitePct / 100)  ± 1
- regimeMultiplier ∈ [0, 1]
- coreExposureCapKRW == floor(coreBudgetKRW × regimeMultiplier)  ± 1
- regimeSatelliteCapKRW ≤ satelliteBudgetKRW
- regimeMaxPositions ≥ 0
- candidates.length ≤ regimeMaxPositions      (차단 6번 해소)
- coreBudgetKRW + satelliteBudgetKRW ≤ baseEquityKRW  ± 1  (차단 5번 · 불변식 4 마지막 고리)
- DOWNTREND 이면 candidates 는 여전히 0건 (현행 규약)
```

**정합성 검증의 존재 이유:** LLM(`trade-strategist`) 경로가 계획을 만들 때 이 값을 임의로
채울 수 있다. 계산식과 어긋나면 거부한다 — 근거 없는 배분을 통과시키지 않는다.

**차단 6번 해소:** `candidates.length ≤ regimeMaxPositions` 검증을 `apply-plan` 에 명시로
넣는다. build-plan은 절차 4로 자르지만 LLM 경로(`trade-strategist`)는 그 알고리즘을 안
돌리므로 검증기에서 잡아야 한다.

### 7-B. `capitalBucket` 정합성 (**리뷰 필수**)

```
- 각 candidate 에 capitalBucket 필수 · 'core' | 'satellite'
- 각 candidate 에 strategyKey 필수 · non-empty string
- Σ (capitalBucket=='core' 인 budgetKRW) ≤ coreExposureCapKRW  ± 1
- Σ (capitalBucket=='satellite' 인 budgetKRW) ≤ regimeSatelliteCapKRW  ± 1
- Σ 전체 budgetKRW ≤ coreExposureCapKRW + regimeSatelliteCapKRW  ± 1
- Σ 전체 budgetKRW ≤ baseEquityKRW  ± 1     (차단 5번 · 부등식 마지막 고리)
- core 후보와 satellite 후보의 ticker 교집합이 비어 있어야 한다 (D-8)
```

**"± 1"의 이유:** 예산은 원 단위 정수, 백분율 나눗셈에 `floor`가 있어 1원 이내 오차가 자연스럽게
발생한다. 절대값 등호를 강제하면 정상 계획이 거부된다.

**초과 시 처리:** exit 1 (계획 거부). 자동 축소하지 않는다 — 축소는 계획을 만드는 자
(build-plan 또는 LLM)의 책임이지 검증기가 재작성하지 않는다.

### 7-C. `capitalBucket=null` 후보 금지

옛 계획(마이그레이션 이전에 저장된)이 apply-plan을 다시 통과하는 경로는 없다 (파일명이
날짜 단위) — 그래서 apply-plan은 무조건 새 필드를 요구한다.

**포지션 파일의 `null` 은 다르다** (§6.2에서 새틀라이트로 취급). 옛 포지션은 리밸런싱을
지나서까지 살 수 있고, 이를 계획이 재상정하지 않는다.

---

## 8. 불변식 (violated 되면 리스크 결함)

1. **손절 우선.** ②의 어떤 변경도 §6.1 판정 우선순위를 흔들지 않는다. `evaluateHolding`
   호출부 변경 금지 (§5.2·5.3).
2. **손절선 하향 금지.** ②는 `stopLoss.price`에 손대지 않는다. `capitalBucket` 태그가
   손절선 계산에 영향을 주지 않도록 리뷰에서 확인.
3. **진입 당시 태그 유지.** `positions.capital_bucket`은 진입 시 확정 · 이후 불변
   (§5.2.1 정합).
4. **부등식 체인 완결 (차단 5번 해소):**

   ```
   계획 총 예산 ≤ (코어 상한 + 새틀라이트 상한) ≤ (코어 몫 + 새틀라이트 몫) ≤ 기준자산
   ```

   **4단계 부등식이 `apply-plan.mjs`에서 강제된다** (§7-A·7-B).
   1회차 스펙은 마지막 고리(`≤ baseEquityKRW`)를 빠뜨렸다 — DB `settings_pct_sum` check는
   `settings` 편집만 잡을 뿐 계획 파일 자체는 안 잡는다. 어느 한 지점에서라도 검사가
   사라지면 전 체인이 무너진다.
5. **cashCheck는 그대로 총 예산 대조를 한다.** ②의 두 몫으로 나뉘어도 KIS 주문가능현금과
   대조하는 값은 여전히 Σ budgetKRW다 — 실제로 나가는 돈이 그것이기 때문. cashCheck를
   두 몫으로 나누지 마라 (현금은 나눠져 있지 않다).
6. **`DOWNTREND` 신규 진입 금지 3중 게이트 유지.** ②가 만든 상한은 이 게이트를 우회하지
   않는다. 현행 게이트 + `regimeMultiplier=0.5` (③이 확정) 둘 다 유효.
7. **미설정 예외의 산식 우회 (차단 2번):** §7-A의 `unsetFallback === true` 분기 외에
   다른 우회 경로를 만들지 않는다. 미설정과 정상 모드는 계획 파일의 `unsetFallback` 필드로
   완전히 갈린다.

---

## 9. 시딩 초기값 표 (스펙 마감 전에 사용자·리뷰 확인)

**모두 잠정치.** 값은 리뷰·사용자 승인 후 확정 · 근거를 함께 남긴다 (CLAUDE.md 파라미터 원칙).

### 9-A. `settings` 신규 컬럼 (② 마감 시점)

**개정 (권고 반영 · §3.3·§3.4를 ④로 이관):** ②는 아래 2개 컬럼만 만든다.
`<regime>_max_positions` 3벌 · `<regime>_exposure_pct` 3벌은 **④의 마이그레이션에서**
신설한다.

| 컬럼 | 초기값 | 잠정 근거 |
|---|---|---|
| `core_pct` | **0** | 자동으로 배분을 바꾸지 않는다 (§6.1). 사용자가 GUI로 채운다. |
| `satellite_pct` | **0** | 같음. `0+0=0` = "미설정" 취급 (`unsetFallback=true`) |

**사용자가 GUI로 첫 채움을 할 때 권장되는 값:** ③이 확정한다 (예: `core_pct=40` ·
`satellite_pct=60` — 원문 §1의 "핵심(Core)" 어의에 맞춤). ②는 값을 정하지 않는다.

**GUI 편집 화면은 ④의 몫이다** — ② 완료 후 ~ ④ 완료 전 기간에는 SQL 로 직접 편집한다
(또는 사용자가 ④를 기다린다). ③이 이 기간에 코어 예산을 소비하려면 개발자가 SQL 로
값을 넣어 주는 임시 경로로 운영한다.

### 9-B. 국면 배율 (③이 확정 — ②는 형태만 잠근다)

| 국면 | 잠정 배율 | 근거 (검수 §2.6) |
|---|---|---|
| UPTREND | 1.0 | 코어 그대로 |
| SIDEWAYS | 1.0 | 같음 |
| CORRECTION | 1.0 | 검수 §2.6이 "CORRECTION 에서도 배율을 낮출 것인가"를 스펙 판단으로 남김 → ③ |
| DOWNTREND | 0.5 | 검수 §2.6 명시 예시 · **③이 확정** |

---

## 10. 검증 시나리오

### 10-A. `test-gate.mjs` 신규 케이스

**모든 테스트는 `await check(...)`로 부른다** — CLAUDE.md 함정 (async 테스트가 실행 전에
✅로 찍히는 결함).

**개정 (권고 반영 · G-12 코드 지점 명시):**

| # | 케이스 | 잠글 코드 지점 | 기대 |
|---|---|---|---|
| G-1 | `planCandidate`가 새 필드(`capitalBucket`·`strategyKey`)를 반환 | `build-plan.mjs::planCandidate` | 반환값에 두 필드 존재 · capitalBucket이 'satellite' (② 기본값) |
| G-2 | 코어 예산이 후보 요구액보다 적으면 후보 제외 | `build-plan.mjs` 후보 배정 루프 | 계획에서 해당 후보 빠짐 · 다른 후보가 대체 채우지 않음 |
| G-3 | 새틀라이트 예산이 마지막 후보 요구액에 못 미치면 그 후보 제외 (§5-A 결정) | `build-plan.mjs` 후보 배정 루프 | 앞 후보들의 예산은 축소되지 않음 |
| G-4 | 코어 후보와 새틀라이트 후보의 티커 교집합 없음 (D-8) | `apply-plan.mjs::validateCapitalBucket` | 정합 검증이 위반을 잡음 |
| G-5 | `regimeMaxPositions` 초과 후보는 우선순위 낮은 순으로 제외 | `build-plan.mjs` 절차 4 | 최상위 우선순위 후보들만 남음 |
| G-6 | `regimeMultiplier=0.5` 일 때 `coreExposureCapKRW`가 절반 | `build-plan.mjs::computeCapitalPlan` (순수 함수) | 계산 정합 |
| G-7 | `core_pct + satellite_pct > 100` 인 settings는 데몬 로드가 거부 | `engine/state.mjs::loadSettings` (또는 apply-plan) | 로드 실패 · fail-closed |
| G-8 | `core_pct + satellite_pct == 0` 이면 전 자금이 새틀라이트로 (§6.1) | `build-plan.mjs::computeCapitalPlan` | `unsetFallback=true` · `satelliteBudgetKRW == baseEquityKRW` |
| G-9 | `apply-plan`이 `capitalPlan` 누락된 계획을 거부 | `apply-plan.mjs::validateCapitalPlan` | exit 1 |
| G-10 | `apply-plan`이 `capitalBucket` 누락된 candidate를 거부 | `apply-plan.mjs::validateCapitalBucket` | exit 1 |
| G-11 | 계획의 `Σ budgetKRW`가 `coreExposureCap + regimeSatelliteCap`을 초과하면 거부 | `apply-plan.mjs::validateCapitalBucket` | exit 1 |
| G-12 | 옛 포지션(`capitalBucket=null`)은 새틀라이트로 취급 (§6.2) | `daemon.mjs` 보유 판정 (`getPositionBucket(pos)` 헬퍼 신설 검토) · `rollover-lines.mjs:178` `holdingDays > 5` 분기 | 리밸런싱 대상 아님 · 국면 파라미터로 관리 · `rollover-lines`의 `holdingDays > 5` 룰이 그대로 적용 |
| G-13 | `apply-plan`이 `candidates.length > regimeMaxPositions` 계획을 거부 (차단 6번) | `apply-plan.mjs::validateCapitalPlan` | exit 1 |
| G-14 | `apply-plan`이 `coreBudgetKRW + satelliteBudgetKRW > baseEquityKRW` 계획을 거부 (차단 5번) | `apply-plan.mjs::validateCapitalPlan` | exit 1 |
| G-15 | `apply-plan`이 `unsetFallback=true` 계획에서 대체값 정합 검증 통과 (`satelliteBudgetKRW===baseEquityKRW`) | `apply-plan.mjs::validateCapitalPlan` | 통과 |
| G-16 | `apply-plan`이 candidate `strategyKey` 누락을 거부 (차단 3번) | `apply-plan.mjs::validateCapitalBucket` | exit 1 |

### 10-B. 드라이런 회귀

**`STOCK_ROOT`를 임시 디렉터리로 돌린다** — CLAUDE.md 함정 (`apply-plan.mjs`가 실제
`state/plan-<오늘>.json` 을 저장한다).

```
1. 빈 데이터 루트에서 데몬 기동
   → 초기값 시딩 확인 (0015 마이그레이션 · core_pct=0 · satellite_pct=0)
   → 데몬 기동 성공 (미설정 시나리오)

2. build-plan.mjs 실행
   → capitalPlan 존재 · unsetFallback=true · satelliteBudgetKRW==baseEquityKRW
   → 모든 후보에 capitalBucket='satellite' · strategyKey=activeStrategyKey

3. apply-plan.mjs 실행
   → 정합성 검증 통과 (unsetFallback 분기) · state/plan-<오늘>.json 저장

4. SQL로 core_pct=40 · satellite_pct=60 저장 (④ 이전이므로 GUI 없음)
   → 재기동 후 다시 계획 편성 → capitalPlan 값 반영 · unsetFallback=false

5. 국면을 DOWNTREND로 강제 (regime.json 편집)
   → build-plan.mjs가 candidates 0건으로 계획 파일 저장 (기존 규약)
   → 미러가 웹에 전파 (60초 폴링으로 확인)

6. 옛 포지션 시나리오
   → state/positions.json에 capitalBucket 없는 포지션을 넣고 rollover-lines 드라이런
   → holdingDays > 5 룰이 그대로 적용됨 (§6.2 · G-12)
```

### 10-C. `supabase-selftest.mjs`

`postgres_changes` 3종이 여전히 `daemon_heartbeat`·`orders`·`fills`뿐인지 확인
(§4.2 · CLAUDE.md 확정 결정). 이 스펙에서 신규 구독을 추가하지 않는다.

---

## 11. ③(월간 트랙)에 넘기는 인터페이스

### 11-A. 코어 예산의 소비자

③이 소비할 값:

```
capitalPlan.coreBudgetKRW       — 코어 몫의 절대 상한
capitalPlan.coreExposureCapKRW  — 코어 몫 × 국면 배율 (실제로 편성 가능한 상한)
```

③은 이 두 값을 받아 팩터 상위 N종목의 `budgetKRW`를 편성한다. 어떻게 나눌지 (균등?
팩터 점수 비례? 섹터 분산?) 는 ③의 몫이다.

### 11-B. 예약·해제 (D-6 정합) — **✅ 안-2 시가 기준 확정** (2026-08-26 사용자 결정 · 차단 1번 해소)

**별도의 예약 상태 파일을 만들지 않는다.** 편성 시점에 `positions.json` 을 훑어
`coreReservedByHoldings` 를 **시가 기준으로** 계산한다:

```
편성 (매일 build-plan):
  1. coreReservedByHoldings = Σ (qty × currentPrice)
       — positions.json 에서 capitalBucket='core' 인 보유 대상
       — currentPrice 조회 규약은 §11-B-1
  2. 오늘 편성 가능한 코어 예산 = max(0, coreExposureCapKRW − coreReservedByHoldings)
  3. ③이 이 값을 상한으로 신규 코어 후보를 편성

해제:
  코어 포지션이 청산되면 positions.json 에서 사라진다 → 다음 날 build-plan 이 자동으로
  coreReservedByHoldings 감소 → 신규 편성 여유가 늘어난다
```

#### 산식 확정 근거 (참고 · 리뷰 1회차 차단 1번)

원금 기준(`Σ qty × avgPrice`)은 계산이 간단하지만 **국면 배율의 취지 자체를 배반한다**
— 평가익이 큰 코어가 이미 상한 초과인데도 새 코어 편성 · 평가손이 크면 실제 노출이
줄었는데도 편성 억제. 국면 배율은 *"현재 노출 통제"* 를 겨냥하므로 산식도 시가여야
정합이다. 안전 방향(노출 과대 방지)과도 일치한다.

#### 11-B-1. `currentPrice` 조회 규약 (안-2 채택으로 신설)

**우선순위:**

1. **`positions.json` 의 `currentPrice` 필드** — 데몬이 tick 마다 갱신한다(보유 폴링 10초 주기).
   `state/positions.json` 의 mtime 이 오늘 08:30 이후이고 각 포지션에 `currentPrice` 가
   실려 있으면 이 값을 쓴다.
2. **KIS 시세 조회** — 위 조건이 깨지면(전날 마감 후 데몬이 꺼져 있어 `currentPrice`가
   stale, 또는 새 포지션이라 값이 없음) build-plan 이 코어 종목에 한해 `get-price.mjs` 를
   호출한다. **rate limiter 예산 소비는 코어 종목 수 만큼만** (통상 3~10건).
3. **조회 실패 시 fail-closed** — 종목이 하나라도 실패하면 그 종목의 원금 값
   (`qty × avgPrice`)을 fallback 으로 쓰고, `warnings[]` 에 `CORE_QUOTE_FALLBACK` 을
   실어 계획 파일에 저장한다. **fallback 은 노출을 과소평가하는 방향이므로 신규 코어를
   더 열 수 있다** — 이 위험을 감시자·리뷰어가 인지할 수 있어야 한다.

**운영 부작용 (예상 · 실측으로 검증):**

- build-plan 소요 +수 초 (코어 5종목 × 조회 시간). KIS rate limit 예산(초당 0.8건) 안쪽.
- 데몬이 살아 있으면 (통상) 우선순위 1 로 흡수돼 KIS 호출 0.

#### 11-B-2. 시가 변동에 따른 편성 요동 — ③의 월경계 트리거가 흡수한다

원안의 우려: *"국면 배율이 시가 변동에 매일 반응해 편성이 요동친다."* — 그러나 **③이
신규 코어를 여는 것은 월경계 트리거에만 일어난다**(월 1회). 월 중간의 daily build-plan
에서는 `coreReservedByHoldings` 값이 매일 시가로 흔들려도 **신규 코어 편성 대상이 없어
그 값을 소비하지 않는다.** 따라서 매일 값 갱신은 관측(계획 파일 기록)에 그치고 회전을
유발하지 않는다.

**③에 넘기는 인터페이스 조건:** ③은 월경계 트리거 로직을 반드시 갖는다 — daily 편성이
매일 새 코어를 여는 형태로 짜면 이 mitigation 이 무너진다. 이 조건은 §11-D 에도 반영.

**리밸런싱 (월 1회):**
- ③이 코어 종목을 교체할 때 매도·매수를 같은 날에 낸다.
- 매도가 D+2 결제 전이라도 KIS `orderableCash`가 예약 반영해 준다 (현행 cashGate 동작).
- 이 스펙은 리밸런싱 자체를 다루지 않는다 (③).

### 11-C. `capitalBucket` 컬럼의 소비 규칙

**③이 코어 후보를 계획에 담을 때:**
- `candidates[i].capitalBucket = 'core'` 로 표기
- 진입이 체결되면 `positions.capital_bucket = 'core'` 로 확정 (진입 시 확정 · 불변)

**⑤가 일간 후보를 담을 때:**
- `candidates[i].capitalBucket = 'satellite'` 로 표기
- ③의 코어 후보 티커와 겹치지 않도록 계획 편성 시 배제 (D-8)

**② 마감 시점 (③·⑤ 이전):**
- build-plan · trade-strategist 모두 **기본값 `'satellite'`** 로 채운다 (D-9)

### 11-D. `holdingDays > 5` 룰 (검수 §2.6 § "월간 보유를 막는 구체적 장치") — 차단 8번 정합

**②는 이 룰을 건드리지 않는다.** ③이 스펙 안에서 다음을 정한다:

- `rollover-lines.mjs:178`의 `if ((pos.holdingDays ?? 0) > 5 && pnlPct < 2)` 분기 앞에
  `pos.capitalBucket === 'core'` 이면 스킵하도록 조건 추가
- **⚠️ 리스크 로직 변경**이므로 ③이 반드시 `code-reviewer`를 거친다

②는 인터페이스만 넘긴다: `positions.capital_bucket` 컬럼이 이 분기의 조건이 된다.

**옛 포지션(`capital_bucket=null`)은 새틀라이트로 취급 (§6.2)** — `holdingDays > 5` 룰이
그대로 적용된다. 사용자 안내는 §4.4에 명시.

---

## 12. 이 스펙이 만들지 않는 것

- **GUI 화면** — 자금 배분·국면 상한 편집 UI. ④가 함께 다룬다 (같은 `settings` 화면이 될
  것이므로 두 스펙을 나누면 두 번 만든다). ②는 스키마와 계산 규칙만 담는다.
- **`settings.<regime>_max_positions` 3벌 컬럼** — ④의 마이그레이션이 담는다 (권고 반영)
- **`settings.<regime>_exposure_pct` 3벌 컬럼** — ④의 마이그레이션이 담는다 (권고 반영)
- **`currentRegimeParams()` 의 원천 변경** — ④가 담는다 (권고 반영)
- **다전략 활성화 로직** (`resolveActiveStrategy` 복수화) — ④
- **하트비트의 다전략 표시** — ④
- **월간 리밸런싱 로직** — ③
- **팩터 스코어링·유니버스 조달** — ③
- **`positions.strategy_key` 소비 확장** — ④
- **일간 진입·청산 룰(터틀·LW·ORB…)** — ⑤

---

## 13. 배정

| 작업 | 담당 에이전트 | 비고 |
|---|---|---|
| 마이그레이션 SQL (`0015_capital_structure.sql`) | `trading-engineer` | `core_pct`·`satellite_pct`·`positions.capital_bucket` 3개 필드만 · 조건부 `add constraint` 패턴 · 0006 참조 |
| `build-plan.mjs` — capitalPlan 계산 · 후보별 배분 · `strategyKey`·`capitalBucket` 채움 (§3.5·§4.3) | `trading-engineer` | 순수 함수화 (`computeCapitalPlan`) · `test-gate`가 잠글 수 있게 |
| `apply-plan.mjs` — capitalPlan·capitalBucket 정합 검증 (§7) | `trading-engineer` | 새 검증 블록 · exit 1 · `unsetFallback` 분기 · `candidates.length ≤ regimeMaxPositions` 명시 · `≤ baseEquityKRW` 마지막 고리 명시 |
| `engine/state.mjs` — `settings` 신규 컬럼 로드 (`core_pct`·`satellite_pct`) | `trading-engineer` | 로드 실패 fail-closed (미설정 모드로 대체) |
| `engine/mirror/map.mjs` — `positions.capital_bucket`·`settings.core_pct`·`satellite_pct` push | `trading-engineer` | `postgres_changes` 3종 유지 확인 |
| `trade-strategist` 프롬프트 — capitalPlan · capitalBucket · strategyKey 채움 규약 (§4.3) | `trading-planner` (프롬프트만) | ② 마감 시점 기본값 명시: capitalBucket='satellite' · strategyKey=activeStrategyKey |
| `test-gate.mjs` — G-1~G-16 (§10-A) | `trading-engineer` | 전부 `await check(...)` · 코드 지점 §10-A 표에 명시 |
| 구현 리뷰 | `code-reviewer` | **§0.1 옵션 A 경계 · §5-A 초과 처리 · §7-A·B 정합 · §8 불변식 3·4·7 필수 확인** |
| 커밋·배포 | `git-release-manager` | 사용자 요청 시 |

### 이번 스펙이 손대지 않는 것 (배정 없음)

- GUI 편집 화면 → ④
- `settings.<regime>_max_positions` · `<regime>_exposure_pct` 컬럼 → ④
- `currentRegimeParams()` 원천 변경 → ④
- `resolveActiveStrategy` 복수화 → ④
- 사용자 승인 없이 `core_pct`·`satellite_pct` 기본값 채우지 않음 (§6.1)

---

## 14. 검증 방법 (스펙 종결 요건)

1. `test-gate.mjs`가 G-1~G-16 전부 ✅
2. `node scripts/build-plan.mjs --dry-run --candidates <임시>` 로 §10-B 시나리오 6단계 통과
3. `apply-plan.mjs`가 §7 정합 검증을 통과·거부 케이스 모두 확인
4. `supabase-selftest.mjs` — `postgres_changes` 3종 · `replica identity full` 미부여 · 신규
   컬럼 접근 정상
5. 데몬 24시간 드라이런 (사용자 파티션) — 계획 편성이 하루 넘어가도 상한이 안정적
6. 옛 포지션 시나리오 — `capitalBucket=null` 인 포지션이 `rollover-lines`의 `holdingDays > 5`
   룰로 정상 청산됨 (G-12 · §4.4 사용자 안내 확인)

---

## 15. 리뷰어에게

### 필수 확인

- **§0.1 옵션 A** — 스키마·인터페이스만 잠그고 다전략 로직을 ④로 이관한 결정. ② 완료 후 ~ ④
  완료 전 기간에 안전한가? 이 기간에 생길 수 있는 오작동 시나리오가 있는가?
- **§5-A** — 초과 시 후보 제외 vs 비례 축소의 판단이 R:R 정합과 맞나?
- **§7-A** — `unsetFallback` 분기의 대체값 검증이 정확한가? 정상 모드 검증에서 예외가
  새는 경로가 있나?
- **§7-B** — apply-plan 정합 검증이 코어·새틀라이트 배타를 확실히 잡나? `strategyKey` 필수
  검증이 ② 마감 시점의 build-plan · trade-strategist 산출물을 통과하는가?
- **§8 불변식 3·4·7** — 진입 당시 태그 유지 · 부등식 4단계 완결 · 미설정 예외의 산식 우회가
  어느 지점에서든 뚫리지 않나?
- **§11-B-1 `currentPrice` 조회 규약** — 우선순위 3단(positions.json → KIS → 원금 fallback)이
  안전한가? fail-closed fallback 이 노출을 과소평가하는 방향인데 `warnings[]` 만으로 감시가
  충분한가? 데몬이 꺼진 상태에서 build-plan 을 수동 실행하면 우선순위 2 가 발동하는데
  코어 종목 수만큼 KIS 호출을 앞당기는 것이 rate limiter 예산과 정합인가?
- **§11-B-2 요동 완화** — ③의 월경계 트리거가 실제로 daily 편성을 흡수하는가?
  ③ 스펙 착수 시 이 조건을 다시 확인해야 한다

### 개정에서 삭제·이관한 조항 목록 (참고)

- §3.3 `settings.<regime>_max_positions` 3벌 컬럼 신설 → **④로 이관** (권고 반영)
- §3.4 `settings.<regime>_exposure_pct` 3벌 컬럼 신설 · 100% 초기값 → **④로 이관**
  (권고 · 차단 9번 반영)
- §6.3 `currentRegimeParams()` 로직 변경 → **④로 이관** (권고 · 차단 3번 반영)
- §6.4 다전략 하트비트 표시 이슈 → **④로 이관** (차단 10번 반영)
- 계획 편성 절차 3의 `position_size_pct` 다전략 조회 규약 명시 → **§3.5 절차 3에 흡수**
  (차단 3번 부분 반영, 나머지는 ④)
- G-12 코드 지점 명시 → **§10-A 표 추가** (권고 반영)

### 과잉 설계로 지적할 자리

- ⚠️ **`core_pct`·`satellite_pct` 기본값 0** — "왜 자동으로 40/60 시딩하지 않았나?"에
  답이 §6.1에 있다. 이것은 안전장치 (자동으로 매매 정책이 바뀌지 않게).
- ⚠️ **`positions.capital_bucket` 컬럼** — "월간 여부를 `strategy_key`로 파생 못 하나?"에
  답: ④가 확정되기 전에는 `strategy_key`가 코어/새틀라이트를 구분하지 않는다. ③이 이 컬럼을
  소비하므로 ②에서 미리 만들어 둔다.
- ⚠️ **`unsetFallback` 필드** — "미설정을 값으로 판정하면 되지 않나?" 에 답: §7-A 검증에서
  미설정과 정상 모드의 정합식이 다르다. 필드로 분기해야 검증이 명확하고 감사가 쉽다.

### shrink/yagni로 잘못 지적하면 안 되는 자리

- §7-A·B의 여러 부등식 정합 검증 — 하나가 빠지면 상한이 뚫린다 (안전장치)
- §5-A의 후보 제외 규칙 (R:R 파괴 방지)
- §8 불변식 4의 마지막 고리(`≤ baseEquityKRW`) — DB check가 계획 파일을 안 잡는다 (차단 5번)
- `unsetFallback` 필드 — 미설정 예외의 산식 우회 지점을 명확화 (차단 2번 · 불변식 7)

---

## 면책

이 문서는 투자 자문이 아니다. 여기 실린 규칙·상한·비율의 어떤 값도 수익을 보장하지 않으며,
모의투자 성과는 실거래를 보장하지 않는다.
