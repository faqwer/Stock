# 스펙 ② — 자금 구조 (코어/새틀라이트 분리 + 국면 단위 노출 상한)

**상태:** `종결` (2026-09-01 아카이브) — 구현 `trading-engineer` · 리뷰 `code-reviewer` (차단 1건 → 수정 → 승인) · **커밋 `2b95af9`.** 검증: `test-gate` 206건 · `test-supabase-mirror` 419건 통과. **③ 이 이어받을 리뷰 권고 4건 + 사후 승인 1건은 §16.3 에 있다 — ③ 착수 시 먼저 읽는다.**
**작성:** 2026-08-26 (1회차) · **개정:** 2026-08-26 (리뷰 1회차 차단 10 + 권고 3 반영 · 사용자 §11-B 안-2 시가 기준 확정) · **개정:** 2026-08-30 (리뷰 2회차 차단 6 + 권고 2 반영 · 3회차) · **개정:** 2026-08-30 (리뷰 3회차 승인 · 권고 5건 문서 정합 반영 · 3.5회차)
**계열:** 전략 엔진 트랙 5단계 스펙 중 **②** (①=지표 계층 · ②=자금 구조 · ③=월간 트랙 · ④=다전략 구조 · ⑤=일간 전략)
**입력 문서:**
- [`WORK-2026-08-26-strategy-catalog-review.md`](WORK-2026-08-26-strategy-catalog-review.md) §2.6-4 · §6-② · B-3
- [`TradingStrategy.md`](../TradingStrategy.md) §1 · §4-2
- [`SystemDesign.md`](../SystemDesign.md) §4.3 (거래 범위 제한) · §5.2 (전략 스키마)
- [`ARCHITECTURE.md`](../ARCHITECTURE.md) §4.1 (국면 파라미터) · §6 (리스크)
- `CLAUDE.md` 확정 결정 (`positions`·`watchlist` postgres_changes 금지, 계획의 `entry.minPrice`·`maxPrice` 필수, `BREAKOUT` 기준가는 `triggerPrice`, 진입 당시 전략 유지, 재배치·데몬 양방향 pid 락, `daemonPid.mjs` 가 pid 판독의 유일 소유자, KIS limiter 는 프로세스 단위)

**리뷰어:** `code-reviewer` (**리스크 로직 커밋 게이트 — 필수**).
**리뷰 시 특별히 봐 달라고 표시한 지점:** §0(경계 결정), §5-A(국면 상한 산식), §5-C(초과 배분 처리 순서), §7-A·B(예약·정합), §8(불변식 3·4·5), **§11-B(종목별 stale · 사이클 fail-closed · pid lock · getPrice 직접 호출) · §11-D(월경계 트리거·강제 리밸런싱 게이트).**

**개정 요약 (리뷰 1회차 대비):**
- **최상위 순환 지적 해소** — §0에 옵션 A 명시 (스키마·필드만 잠그고 다전략 로직은 ④와 함께 활성). §3.4·§6.3·§6.4·§7 재작성
- **차단 10건 전부 반영** — §11-B 노출 산식은 **안-2 시가 기준 확정 (2026-08-26 사용자)**, 나머지 9건은 스펙 안에서 판정
- **권고 3건 반영** — §9-A 노출 컬럼과 §3.3 `regime_max_positions` 컬럼 신설을 ④로 이관. §10-A G-12 코드 지점 명시
- **불변식 4 완전화** — 부등식 체인의 마지막 고리(`≤ baseEquityKRW`) 추가

**개정 요약 (리뷰 2회차 대비 · 3회차 개정 · 2026-08-30):**

리뷰 2회차 판정: **승인 불가 · 차단 6건 · 권고 2건.** 원인은 이전 세션 오케스트레이터가 §11-B 를 직접 편집한 것이었다 (필드명 지어냄 · fail-open 을 fail-closed 라 표기 · `warnings[]` 스키마 미정). 이번 개정은 **§11 트랙 전체를 재정합**하고 §4.3·§5.1·§10-A 를 함께 손댔다.

| # | 판정 | 유형 | 반영 지점 |
|---|---|---|---|
| R2-1 | 필드명 `currentPrice` 지어냄 (실제 `lastPrice`) | 차단 (필드 실체) | §4.3 · §4.4 · §11-B · §11-B-1 전부 정정 · G-17 |
| R2-2 | 종목별 stale 판정이 파일 mtime 으로는 불가 | 차단 (설계 결함) | §11-B-1 재작성 (두 조건 AND: `lastPrice` 존재 · `updatedAt` 나이 — 세 번째 조건 "대상 종목의 사이클 갱신 확증" 은 현행 스키마로 불가하므로 남는 미지로 인정하고 절차 2 로 대비) |
| R2-3 | 원금 fallback 이 실제로는 fail-open (노출 과소평가) | 차단 (안전 방향 위반) | §11-B-1 · §11-B-1-fc 신설 (사이클 통째로 스킵) · G-18 |
| R2-4 | `warnings[]` 필드가 §4.3 계획 스키마에 없음 | 차단 (스키마 결함) | §4.3 · 4-D 스키마 · G-19 |
| R2-5 | §11-D 가 월경계 트리거 조항을 실제로 잠그지 않음 | 차단 (인터페이스 미봉인) | §11-D 재작성 · §11-D-1 (월경계 게이트) |
| R2-6 | 사용자 강제 리밸런싱 경로 미정 | 차단 (누락) | §11-D-2 신설 |
| R2-P1 | pid lock 미확인 → limiter 경합 위험 | 권고 (안전) | §5.1 절차 0 · G-20 |
| R2-P2 | `scripts/get-price.mjs` CLI spawn 은 위험 | 권고 (안전) | §11-B-1 절차 2 정정 (`engine/kis/quote.mjs::getPrice` 직접 호출) |

**개정 요약 (리뷰 3회차 대비 · 3.5차 개정 · 2026-08-30):**

리뷰 3회차 판정: **승인 · 권고 5건.** 리뷰 게이트는 열지 않는다 — 이번 개정은 **문서 정합·명명 
일관성·완화 근거 명시화**만 반영한다. **새 규정은 없다.**

| # | 유형 | 반영 지점 |
|---|---|---|
| P3-1 | 명명 일관성 (`세 조건`→`두 조건 AND`) | 상단 R2-2 요약 표 · §11-B-1 절차 1 · §15 필수 확인 · 3회차 개정 요약 소절 · shrink/yagni 절 |
| P3-2 | 남는 미지 완화 근거 명시화 (17시간+ 갭 시나리오) | §11-B-1 "남는 미지" 절 (최악 시나리오 실측 + 절차 2 최종 대비책 명시) |
| P3-3 | 하드 상수 완화 (`AbortSignal.timeout(5초)`→`KIS_QUOTE_TIMEOUT_MS` override 가능) | §11-B-1 절차 2 |
| P3-4 | 배정 범위 정합 (§13 test-gate 라인 `G-1~G-16`→`G-1~G-22`) | §13 배정표 |
| P3-5 | 배정 리뷰 목록 갱신 (§15 신설 6개 조항이 배정표에도 반영) | §13 배정표 `code-reviewer` 라인 |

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
- 노출 산식은 **시가(mark-to-market) 기준으로 확정 (2026-08-26 사용자 결정, §11-B)** — `Σ (qty × pricePerTicker)` · 종목별 시세는 `positions.lastPrice` 를 1차 소스로, stale/누락 시 `engine/kis/quote.mjs::getPrice` in-process 호출로 확정한다(§11-B-1)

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
| D-10 | **노출 산식은 시가(MTM) 기준** — `coreReservedByHoldings = Σ (qty × pricePerTicker)` (2026-08-26 사용자 결정 · 3회차에서 필드명 `lastPrice` 로 정정) | 국면 배율의 취지(*"현재 노출 통제"*)에 정합 · 원금 기준은 평가익 큰 코어가 상한 초과인데도 새 코어 편성. `pricePerTicker` 조회 규약은 §11-B-1 (positions.lastPrice → getPrice in-process → 사이클 fail-closed) |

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
    "unsetFallback":       false,       // ← 신설 (차단 2번 해소) · true면 §6.1 미설정 모드
    "coreReservedByHoldings": 12500000, // ← 신설 (R2-1 · R2-2) · 시가 기준 · §11-B
    "coreNewEntryCapKRW":     27500000, // ← 신설 · = max(0, coreExposureCapKRW − coreReservedByHoldings)
    "coreCycleSkipped":       false     // ← 신설 (R2-3) · true면 이 사이클에서 신규 코어 편성 전체 건너뜀
  },
  "warnings": [                          // ← 신설 (R2-4) · 스키마는 §4.3-D
    // 예: { "code": "CORE_CYCLE_SKIPPED", "severity": "block", "message": "코어 편성 사이클 시세 실패", "tickers": ["005930"] }
  ],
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
- **신설 (R2-1·R2-2·R2-3):** `capitalPlan.coreReservedByHoldings` · `coreNewEntryCapKRW` ·
  `coreCycleSkipped` 세 필드. §11-B 의 산식 결과를 계획 파일에 **박제한다** — ③(월간 트랙)이
  월경계 트리거에서 이 값을 인용해 신규 편성을 결정한다. 매일 build-plan 이 재계산하되
  값은 파일에 저장돼 감사 대상이 된다. 
  - `coreReservedByHoldings` (원 단위 정수 · ≥0): §11-B 산식으로 계산된 시가 기준 코어 예약. 
  - `coreNewEntryCapKRW` (원 단위 정수 · ≥0): `max(0, coreExposureCapKRW − coreReservedByHoldings)`.
  - `coreCycleSkipped` (boolean): **`true` 이면 신규 코어 후보 편성을 통째로 건너뛰었다는 표시**
    (§11-B-1-fc). 이 값이 `true` 이면 계획의 `candidates[]` 중 `capitalBucket === 'core'` 이 
    **하나도 없어야 한다** — §7-A 검증이 강제한다. 새틀라이트 후보는 정상 편성한다 
    (fail-closed 는 코어 편성 축에만 걸린다).

#### 4.3-D. `warnings[]` 스키마 (R2-4 신설)

계획 파일 최상위에 `warnings[]` 배열을 둔다. 편성 중 관측된 이상·fail-closed 발동을 
사용자·감시자·리뷰어가 읽을 자리다. 미러가 이 필드를 웹에 push 한다 (§4.2 · 60초 폴링).

```jsonc
{
  "code":     "CORE_CYCLE_SKIPPED",         // 필수 · 대문자 스네이크 · 아래 표
  "severity": "block",                       // 필수 · 'block' | 'warn' | 'info'
  "message":  "코어 편성 사이클 시세 실패로 신규 편성 건너뜀 (2건)",  // 필수 · 사용자 표시용 한글
  "tickers":  ["005930", "000660"],          // 선택 · 관련 티커 (있으면 배열 · 없으면 생략)
  "at":       "2026-07-28T08:35:12.123Z"     // 필수 · ISO 8601 UTC
}
```

**정의된 code (② 시점):**

| code | severity | 발생 조건 |
|---|---|---|
| `CORE_CYCLE_SKIPPED` | `block` | §11-B-1-fc 발동 · 코어 편성 사이클에 시세 실패 종목 하나라도 존재 |
| `CORE_QUOTE_STALE` | `warn` | 코어 편성 중 특정 종목의 `positions.lastPrice` 가 stale 이라 KIS 로 실시간 조회한 사례 · 사이클은 skip 하지 않았지만 관측 사실을 남김 |
| `CORE_NEW_ENTRY_BLOCKED` | `warn` | **`coreCycleSkipped === false` && `coreExposureCapKRW > 0` && `coreNewEntryCapKRW === 0`** (코어 예약이 상한을 채움) — 편성 여유 없음. ③ 월경계 트리거가 실행돼도 새 코어 없음 |
| `SETTINGS_UNSET` | `info` | `unsetFallback === true` · 사용자에게 GUI 채움 유도 표시용 |

**apply-plan 검증 (§7-A 확장):**
- `warnings` 는 배열이어야 한다 (없으면 `[]`).
- 각 원소는 위 4 필드 필수. `code` 는 화이트리스트 검증 (스펙에 정의된 값만 허용).
- `code === 'CORE_CYCLE_SKIPPED'` 이면 `capitalPlan.coreCycleSkipped === true` 이어야 한다 
  (양방향 정합). `tickers` 필드 필수.
- `code === 'CORE_QUOTE_STALE'` 이면 `tickers` 필드 필수.

> **③ 4회차 문서 정합 (2026-08-31 · §16.3 ③-4-(a) 처리 완료).** `CORE_NEW_ENTRY_BLOCKED` 조건에
> 두 항을 더했다 — 실측 `scripts/build-plan.mjs:671~674` 이 `!coreCycleSkipped && coreExposureCapKRW > 0 &&
> coreNewEntryCapKRW === 0` 를 쓴다. **코드가 옳다:** 미설정 모드(`coreExposureCapKRW === 0`)에서
> 원래 조건만 쓰면 **매일 무의미한 경고**가 나고, 사이클 skip 일 때는 여유 0 의 원인이 예약이 아니라
> 시세 실패라 `CORE_CYCLE_SKIPPED` 가 이미 그 사실을 말한다. 코드 변경 없음 · 이 표만 고쳤다.

**미래 확장:** ③·④·⑤ 가 필요한 `code` 를 추가할 수 있다. 화이트리스트는 스펙 개정 대상 
(스키마 항목이므로).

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

#### 5.1-0. 진입점 pid lock 확인 (R2-P1 · 권고 반영 · 신규)

`build-plan.mjs` 는 시세 조회를 KIS 로 하므로 **데몬과 같은 프로세스가 아니면 limiter 를 
공유하지 못한다** (CLAUDE.md 함정: *"limiter 가 프로세스 단위"*). 데몬이 살아 있는 시각에 
`build-plan.mjs` 가 KIS 를 두드리면 각자의 limiter 예산이 합쳐져 KIS 실호출은 예산 초과 → 
`EGW00201` → **데몬의 그 tick 손절 감시가 조용히 유실**된다.

**규칙:** `build-plan.mjs` 의 진입점(argv 파싱 직후 · 실제 편성 이전) 에서 다음을 검사한다.

```
import { runningDaemonPid, runningRolloverPid } from 'engine/daemonPid.mjs'

const daemonPid = runningDaemonPid()
if (daemonPid) {
  // 데몬 tick 손절 감시를 다치게 하지 않는다 — 즉시 exit 1, 사용자에게 안내
  console.error(`데몬(pid=${daemonPid})이 실행 중이다. build-plan 은 데몬 종료 후 실행하라.`)
  process.exit(1)
}

const rolloverPid = runningRolloverPid()
if (rolloverPid) {
  console.error(`재배치(pid=${rolloverPid})가 실행 중이다. 완료 후 다시 실행하라.`)
  process.exit(1)
}
```

**주의:**

- **`engine/daemonPid.mjs` 가 pid 판독의 유일 소유자다** — CLAUDE.md 확정 결정. 사본을 
  `scripts/` 에 두지 않는다.
- **stale 은 자동 무시** — `daemonPid.mjs` 가 이미 처리한다(pid 생존 확인 + 재배치는 나이 10분 상한).
- **이 축의 fail-closed 는 오답이다** — CLAUDE.md 확정 결정: *"막는 대상이 수초짜리 작업인데 
  대가가 하루치 손절 감시다."* 그래서 pid 존재 시 exit 1 은 정당한 실패다(추측이 아니라 
  실제 pid 생존 확인 후에만 걸린다).
- **재배치 자체가 build-plan 을 부를 수도 있다** — 그 경로는 `--from-rollover` 등의 별도 
  플래그로 진입해 lock 검사를 건너뛰는 것이 필요할 수 있다. **③ 스펙 착수 시 확정**(② 는 
  현행 build-plan 이 rollover 안에서 불리지 않으므로 대비만 명시).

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

# 3회차 신설 (R2-1·R2-2·R2-3·R2-4):
- capitalPlan.coreCycleSkipped 필드 존재 (boolean)
- capitalPlan.coreCycleSkipped === true 이면:
    · coreReservedByHoldings === null
    · coreNewEntryCapKRW === 0
    · warnings[] 중 code === 'CORE_CYCLE_SKIPPED' 인 원소가 정확히 1건 존재 · severity === 'block' · tickers.length ≥ 1
    · candidates 중 capitalBucket === 'core' 인 원소는 0건
- capitalPlan.coreCycleSkipped === false 이면:
    · coreReservedByHoldings 는 정수(≥0)
    · coreNewEntryCapKRW == max(0, coreExposureCapKRW − coreReservedByHoldings)
    · warnings[] 에 code === 'CORE_CYCLE_SKIPPED' 원소 없음

- warnings 필드 존재 (배열 · 없으면 [])
- 각 원소는 { code, severity, message, at } 필수 · tickers 는 조건부(§4.3-D)
- code 는 §4.3-D 화이트리스트에 속해야 함 (미등록 code 거부)
- severity ∈ {'block', 'warn', 'info'}
- at 은 ISO 8601 UTC 형식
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

> **③ 4회차 개정 (§16.3 ③-1 처리 완료 · 2026-08-31).** 위 3·5번째 줄의 `coreExposureCapKRW` 는
> **③ 이 `coreNewEntryCapKRW` 로 좁힌다** (③ §7.3.1). ② 는 코어 보유가 0 이라 두 값이 같아 무해했지만,
> ③ 이 코어 후보를 담는 순간 이 상한은 `기보유 코어 + 신규 코어 > 상한` 계획을 통과시킨다(이중 계상).
> 코드 지점은 `scripts/apply-plan.mjs:429`·`:435` 이고 배정은 ③ §12 에 있다.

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

### 9-B. 국면 배율 (**③ 4회차에서 확정 완료 — 2026-08-31**)

| 국면 | 배율 (확정) | 근거 |
|---|---|---|
| UPTREND | 1.0 | 코어 그대로 (③ D-8) |
| SIDEWAYS | 1.0 | 같음 |
| CORRECTION | 1.0 | 60일선 지지가 확인된 눌림목 · 코어 손절 -8% (③ §4.5) 가 이미 안전 여백 (③ §9.1) |
| DOWNTREND | 0.5 | 검수 §2.6 명시 예시 |
| 그 밖 (미지 국면) | 0.5 | `regimeMultiplierFor` 가 **가장 좁은 쪽으로 접는다** — 상한을 넓히는 방향으로 추측하지 않는다 |

> **③ 4회차 문서 정합 (§16.3 ③-4-(b) 처리 완료).** 실측 `scripts/build-plan.mjs:327` 의
> `REGIME_MULTIPLIER = { UPTREND: 1.0, SIDEWAYS: 1.0, CORRECTION: 1.0, DOWNTREND: 0.5 }` 과
> 미지 국면 fold (`build-plan.mjs:330~333` → `0.5`) 가 위 표와 **값이 일치한다**.
> **코드 변경 없음** — "잠정" 딱지만 뗐다. 값의 소유는 ③ §9.1 이고, 앞으로 이 표를 고치려면
> ③ §9.1 · `build-plan.mjs:327` 을 **함께** 고친다 (세 곳 정합).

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
| G-17 | 코어 편성 시 `positions.lastPrice` (실 필드명 · R2-1) 을 1차 소스로 씀 | `build-plan.mjs::computeCoreReservedByHoldings` (순수 함수) | `positions.lastPrice` 유효 시 KIS 호출 0 · 결과 정합 |
| G-18 | 코어 종목 하나라도 시세 실패 시 사이클 통째로 skip (R2-3 · §11-B-1-fc) | `build-plan.mjs::computeCoreReservedByHoldings` · `apply-plan.mjs::validateCapitalPlan` | `coreCycleSkipped=true` · `coreNewEntryCapKRW=0` · 코어 후보 0건 · `warnings[]` 에 `CORE_CYCLE_SKIPPED` 1건 · apply-plan 통과(정상 계획으로 인정) |
| G-19 | `apply-plan`이 `warnings[]` 화이트리스트 위반 code 를 거부 (R2-4 · §4.3-D) | `apply-plan.mjs::validateWarnings` | exit 1 |
| G-20 | `build-plan` 이 데몬·재배치 pid lock 감지 시 exit 1 (R2-P1 · §5.1-0) | `build-plan.mjs` 진입점 · `engine/daemonPid.mjs::runningDaemonPid`·`runningRolloverPid` | 데몬 pid mock 시 exit 1 · 없으면 정상 진행 |
| G-21 | `positions.lastPrice` stale 시 `getPrice` in-process 호출 (R2-P2 · §11-B-1 절차 2) | `build-plan.mjs::computeCoreReservedByHoldings` | `scripts/get-price.mjs` CLI spawn 미사용 확인 · `engine/kis/quote.mjs::getPrice` 직접 호출 · `warnings[]` 에 `CORE_QUOTE_STALE` 실림 |
| G-22 | `capitalPlan.coreCycleSkipped=true` 계획에 코어 후보가 담기면 `apply-plan` 거부 (양방향 정합) | `apply-plan.mjs::validateCapitalPlan` | exit 1 |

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

7. pid lock 시나리오 (R2-P1 · §5.1-0)
   → 데몬 pid 파일을 살아 있는 pid 로 심고 build-plan 실행 → exit 1
   → 재배치 pid 파일도 같은 방식으로 검증
   → stale pid (죽은 pid) 심으면 build-plan 이 정상 진행 (fail-open 정합)

8. 종목별 stale · 사이클 fail-closed 시나리오 (R2-1·R2-2·R2-3 · §11-B-1·§11-B-1-fc)
   → positions.json 에 코어 포지션 3건 삽입 (2건은 lastPrice 유효, 1건은 lastPrice=null)
   → 데몬은 죽여 두고 (§5.1-0 통과) build-plan 실행
   → 유효 2건은 lastPrice 사용 · 무효 1건은 getPrice in-process 호출 시도 (모의 mock 성공/실패 2케이스)
     · 성공 케이스: warnings[] 에 CORE_QUOTE_STALE 실리고 사이클 정상 진행 · coreCycleSkipped=false
     · 실패 케이스: coreCycleSkipped=true · coreNewEntryCapKRW=0 · CORE_CYCLE_SKIPPED · 코어 후보 0건
   → 새틀라이트 후보는 두 케이스 모두 정상 편성 (fail-closed 는 코어 축만)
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

### 11-B. 예약·해제 (D-6 정합) — **✅ 안-2 시가 기준 확정 · 3회차 개정 (2026-08-30)**

**별도의 예약 상태 파일을 만들지 않는다.** 편성 시점에 `positions.json` 을 훑어
`coreReservedByHoldings` 를 **시가(mark-to-market) 기준으로** 계산한다:

```
편성 (매일 build-plan · pid lock 통과 후):
  1. coreReservedByHoldings = Σ (qty × pricePerTicker)
       — positions.json 에서 capitalBucket='core' 인 보유 대상
       — pricePerTicker 조회 규약은 §11-B-1
       — 사이클 fail-closed 는 §11-B-1-fc
  2. coreNewEntryCapKRW = max(0, coreExposureCapKRW − coreReservedByHoldings)
  3. ③이 이 값을 상한으로 신규 코어 후보를 편성
       ※ coreCycleSkipped === true 이면 이 단계 자체를 건너뛴다 (§11-B-1-fc)

해제:
  코어 포지션이 청산되면 positions.json 에서 사라진다 → 다음 날 build-plan 이 자동으로
  coreReservedByHoldings 감소 → 신규 편성 여유가 늘어난다
```

#### 산식 확정 근거 (참고 · 리뷰 1회차 차단 1번)

원금 기준(`Σ qty × avgPrice`)은 계산이 간단하지만 **국면 배율의 취지 자체를 배반한다**
— 평가익이 큰 코어가 이미 상한 초과인데도 새 코어 편성 · 평가손이 크면 실제 노출이
줄었는데도 편성 억제. 국면 배율은 *"현재 노출 통제"* 를 겨냥하므로 산식도 시가여야
정합이다. 안전 방향(노출 과대 방지)과도 일치한다.

#### 11-B-1. `pricePerTicker` 조회 규약 (R2-1·R2-2·R2-P2 · 3회차 개정)

**실 스키마 실측 (2026-08-30):**
- `state/positions.json` = `{ updatedAt: ISO8601, positions: [ { ticker, qty, avgPrice, lastPrice, ... } ] }`
- **각 포지션은 `lastPrice` 필드만 갖는다** — 종목별 asOf 필드는 없다.
- 파일 전체의 `updatedAt` 하나가 존재하지만, **한 tick 에 여러 종목이 저장되므로 한 종목의 
  갱신 시각을 알려주지 않는다** (다른 종목이 갱신되면 mtime 이 새로 찍힌다).
- 데몬 `daemon.mjs:834~838`: `positionsData.positions[i] = { ...p, lastPrice: q.price }` — 
  시세 조회 성공 시에만 갱신, 실패 시 이전 값 유지.

**따라서 종목별 stale 판정은 파일 단위가 아니라 다음 두 조건의 AND 로 한다 (구현 게이트):**

1. **`p.lastPrice` 가 존재하고 유효한 양수인가?** (`null`/`undefined`/`≤0` 이면 stale · 
   `Number.isFinite(p.lastPrice) && p.lastPrice > 0`)
2. **`positionsData.updatedAt` 이 오늘 08:30 KST 이후인가?** 
   (`positionsData.updatedAt` 이 `null`/누락/과거이면 파일 전체가 stale)

**남는 미지 (구현 못 하는 조건):** *"대상 종목이 데몬의 최근 사이클에서 실제로 갱신됐는가?"* — 
현행 스키마로는 종목별로 확증할 수 없다 (다른 종목만 갱신돼도 `updatedAt` 이 새로 찍힌다). 
**그래서 이 조건은 게이트에서 뺀다.** 대신:

- 두 조건이 모두 참인 종목의 `lastPrice` 는 "최근 tick 중 어느 시점의 시세" 다. 
  15분 전일 수도 있고 5초 전일 수도 있다.
- **최악 시나리오 — 17시간+ 갭 (실측 가능):** 어제 정산(15:40) 이후 A 종목의 `lastPrice` 가 
  갱신된 뒤, 오늘 첫 build-plan 이 데몬의 첫 A 갱신 tick **이전**에 도는 경우가 있다. 예를 들어 
  **오늘 08:50 데몬이 첫 tick 을 돌지만 그 tick 이 다른 종목만 갱신**하고, 08:55 build-plan 이 
  돌 때 A 는 여전히 어제 15:40 값을 들고 있다. 이때 `positionsData.updatedAt` 은 오늘 08:50~08:55 
  구간의 값이라 **조건 2 (오늘 08:30 이후) 는 참**이지만 A 의 `lastPrice` 자체는 **최대 17시간+ 
  오래된 시세**다. 조건 2 는 파일 전체의 mtime 만 확인하므로 A 를 stale 로 걸러내지 못한다.
- 이 오차가 코어 편성에 미치는 영향은 제한적이다 — 코어 편성 후 자산이 즉시 매매되는 게 
  아니라 **다음 tick 부터 데몬이 손절선을 걸고 감시**한다. 다만 ③ 월경계 트리거일이 하필 
  이 갭이 열린 그 날이면 (§11-B-2 mitigation 이 무너지는 유일한 축) 17시간+ 오래된 시세로 
  코어 배분이 확정된다.
- 완전한 판정에는 종목별 `lastPriceAt` 필드가 필요하지만, 이는 **데몬 코드 변경 대상**이고 
  ② 비범위다. **③ 스펙 착수 시 필요하면 그 스펙에서 신설한다** — 그때는 데몬 daemon.mjs:834~838 
  세 줄을 함께 개정하는 스펙이 된다. 이관 항목은 §12 에 잠겨 있다.
- **이 미지 때문에 절차 2 (KIS 강제 실시간 조회) 가 최종 대비책이다.** 절차 2 는 조건 만족 
  여부와 무관하게 원격 KIS 값을 확정 소스로 삼는 옵션이며, 위 17시간+ 갭 시나리오도 여기서 
  덮인다. 3회차 스펙은 절차 1 이 통과해도 KIS 를 재호출하도록 강제하지 않는다 (rate 예산 
  절감) — 이는 종목별 `lastPriceAt` 이관 후 다시 판단한다.

**절차 (코어 종목 전부에 대해):**

1. **`positions.lastPrice` 를 1차 소스로 시도** — 위 두 조건 AND 를 만족하면 이 값을 쓴다.
2. **stale 이거나 없으면 `engine/kis/quote.mjs::getPrice(ticker)` 를 in-process 로 부른다.** 
   - **`scripts/get-price.mjs` CLI spawn 을 쓰지 마라 (R2-P2)** — CLI spawn 은 별 프로세스라 
     `engine/kis/limiter.mjs` in-memory limiter 를 공유하지 못한다. CLAUDE.md 함정: 
     *"limiter 가 모듈 in-memory 라 데몬과 공유가 불가능하고, 별도 limiter 는 예산(0.8건/초)을 
     넘겨 `EGW00201` → 손절 판정을 조용히 유실."* build-plan 은 §5.1-0 에서 데몬 부재를 
     확인하므로 이 경합은 build-plan 실행 시점에는 없지만, **spawn 이 별 프로세스인 이상 
     rate 예산 이력이 갈라져 다음 실행에 영향을 준다.** 
   - `getPrice` 는 `httpTimeoutMs('KIS_QUOTE_TIMEOUT_MS', 5_000)` 이 이미 걸려 있어 무한 hang 
     위험 없음. **기본 5초 · `KIS_QUOTE_TIMEOUT_MS` 로 조정 가능** (하한 1초 · 상한 60초, 
     범위 밖은 기본값으로 되돌린다 — `engine/httpTimeout.mjs`).
   - 코어 종목 수(통상 3~10건) × 기본 5초 상한 = build-plan 소요 +최대 ~50초. KIS rate 
     예산(0.8건/초) 안쪽. env 상향 시 소요도 비례 증가.
3. **`getPrice` 성공 시 반환값의 `price` 를 `pricePerTicker` 로 사용.** `warnings[]` 에 
   `CORE_QUOTE_STALE` 을 실어 관측 사실을 남긴다 (사이클 자체는 정상 진행 · 4.3-D 표).
4. **`getPrice` 실패 시**(에러 던짐) 그 종목을 시세 실패로 표시하고 §11-B-1-fc 를 적용한다.

**운영 부작용 (예상 · 실측으로 검증):**
- 데몬이 살아 있으면 build-plan 이 §5.1-0 에서 exit 하므로 이 경로 자체가 실행되지 않는다.
- 데몬 부재 상태(장전 브리핑·수동 실행)에서만 절차 2 가 발동. rate limiter 프로세스 단위 
  경합 대상 없음.

#### 11-B-1-fc. **사이클 fail-closed** (R2-3 · 3회차 신설 — 방향 재설계)

**정의:** 코어 편성 사이클 중 **한 종목이라도 `pricePerTicker` 확정에 실패**(절차 1·2 둘 다 
실패)하면 **그 사이클의 신규 코어 편성을 통째로 건너뛴다.**

```
if (coreQuoteFailures.length > 0) {
  capitalPlan.coreCycleSkipped = true
  capitalPlan.coreReservedByHoldings = null   // 값 확정 불가라 명시
  capitalPlan.coreNewEntryCapKRW    = 0       // 신규 편성 억제
  warnings.push({
    code: 'CORE_CYCLE_SKIPPED',
    severity: 'block',
    message: `코어 편성 사이클 시세 실패로 신규 편성 건너뜀 (${coreQuoteFailures.length}건)`,
    tickers: coreQuoteFailures,
    at: new Date().toISOString(),
  })
  // 코어 후보(candidates 중 capitalBucket === 'core')를 계획에서 제외
  // 새틀라이트 후보는 정상 편성 (fail-closed 는 코어 축에만 걸린다)
}
```

**왜 방향이 이것인가 (리뷰 2회차 R2-3 판정 반영):**

1. **fail-open 이 진짜 문제였다.** 리뷰 2회차 이전 안(원금 fallback)은 실패 종목을 
   `qty × avgPrice` 로 계상했다. 평가익이 큰 코어에서 원금이 시가보다 **낮게** 나오면 
   `coreReservedByHoldings` 가 실제보다 작게 잡히고 → `coreNewEntryCapKRW` 가 실제보다 크게 
   나오고 → **새 코어를 상한 초과로 편성**한다. D-10 안-2 시가 취지(**"현재 노출 통제"**)와 
   정면 충돌.
2. **부분 편성은 계획 스키마를 오염시킨다.** 실패 종목만 skip 하고 나머지로 편성하면 
   `coreReservedByHoldings` 는 "일부 종목만 시가 반영된 혼합 값" 이 된다. ③이 월경계 
   트리거에서 이 값을 인용하면 근거 없는 상태에서 신규 편성이 나간다. 계획 파일은 감사 
   대상이라 되돌리기 어렵다.
3. **새틀라이트는 왜 skip 하지 않나?** 새틀라이트는 국면 파라미터(`positionSizePct` 등)로 
   개별 종목 단위 예산이 결정되고 코어와 예산 축이 분리돼 있다(D-8). 새틀라이트 편성은 
   `satelliteBudgetKRW` 를 상한으로 이미 조여 있어 시세 실패가 한 종목에만 있으면 그 
   종목을 제외해도 총 노출이 튀지 않는다.
4. **차단 vs 편성 지연 트레이드오프.** 코어는 월 1회 편성이므로 하루 skip 해도 손실 없음 
   (다음 날 자동 재시도). ③ 월경계 트리거가 이 날 발동 대상이었다면 **트리거를 다음 build-plan 
   실행일로 미룬다** (§11-D-1).

**apply-plan 검증 (§7-A 확장):**
- `capitalPlan.coreCycleSkipped === true` ⇔ (`warnings[]` 에 `CORE_CYCLE_SKIPPED` 존재 
  AND `candidates[]` 중 `capitalBucket === 'core'` 인 원소 0건).
- `coreCycleSkipped === true` 이면 `coreReservedByHoldings === null` · `coreNewEntryCapKRW === 0`.
- `coreCycleSkipped === false` 이면 `coreReservedByHoldings` 는 유한 정수(≥0) · 
  `coreNewEntryCapKRW === max(0, coreExposureCapKRW − coreReservedByHoldings)`.

#### 11-B-2. 시가 변동에 따른 편성 요동 — ③의 월경계 트리거가 흡수한다

원안의 우려: *"국면 배율이 시가 변동에 매일 반응해 편성이 요동친다."* — 그러나 **③이
신규 코어를 여는 것은 월경계 트리거에만 일어난다**(월 1회). 월 중간의 daily build-plan
에서는 `coreReservedByHoldings` 값이 매일 시가로 흔들려도 **신규 코어 편성 대상이 없어
그 값을 소비하지 않는다.** 따라서 매일 값 갱신은 관측(계획 파일 기록)에 그치고 회전을
유발하지 않는다.

**③에 넘기는 인터페이스 조건 (§11-D 에서 게이트 조항으로 잠근다 — R2-5):** ③은 
월경계 트리거 로직을 반드시 갖는다 — daily 편성이 매일 새 코어를 여는 형태로 짜면 
이 mitigation 이 무너진다.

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

### 11-D. ③(월간 트랙)에 넘기는 **인터페이스 게이트 조항** (3회차 재작성 · R2-5·R2-6)

**②는 로직을 만들지 않는다** — ③이 지켜야 할 계약만 여기에 잠근다. ③ 스펙 착수 시 
`trading-planner` 는 이 절을 인터페이스 계약으로 인용해야 한다. ③ 스펙이 어느 항목이라도 
어기면 `code-reviewer` 가 차단한다.

#### 11-D-0. `holdingDays > 5` 룰 (검수 §2.6 · 차단 8번 정합 — 기존 조항)

- `rollover-lines.mjs:178`의 `if ((pos.holdingDays ?? 0) > 5 && pnlPct < 2)` 분기 앞에
  `pos.capitalBucket === 'core'` 이면 스킵하도록 조건 추가
- **⚠️ 리스크 로직 변경**이므로 ③이 반드시 `code-reviewer`를 거친다

②는 인터페이스만 넘긴다: `positions.capital_bucket` 컬럼이 이 분기의 조건이 된다.

**옛 포지션(`capital_bucket=null`)은 새틀라이트로 취급 (§6.2)** — `holdingDays > 5` 룰이
그대로 적용된다. 사용자 안내는 §4.4에 명시.

#### 11-D-1. **월경계 트리거 게이트** (R2-5 신설 · 3회차 · 이전에 서술만 있고 잠금이 없었다)

**계약:** ③이 신규 코어 편성을 여는 것은 **월경계 트리거에서만** 이뤄져야 한다.

**정의:**
- ③은 `state/plan-YYYY-MM-DD.json` 을 매일 만든다 (build-plan 이 매일 실행되므로).
- 그러나 계획에 담긴 **`candidates` 중 `capitalBucket === 'core'` 인 신규 항목**은 
  **월경계 트리거일에만** 채워진다.
- 월경계 트리거일이 아닌 날의 계획은 `capitalBucket === 'core'` 신규 후보를 **0건** 담는다 
  (이미 보유 중인 코어는 `positions.json` 에 있고 계획의 후보 대상이 아니다).

**월경계 트리거의 정의는 ③이 확정한다** — ②는 다음 중 하나여야 한다는 것만 잠근다:
- (A) 매월 첫 영업일
- (B) 매월 첫 영업일 + 사용자 GUI 강제 트리거 (§11-D-2)
- (C) 팩터 스코어 재계산 주기 기반 (③이 확정)

**게이트 (② 마감 시 apply-plan 이 검증 · R2-5):**
- 계획의 `capitalPlan.coreCycleSkipped === true` 이면 코어 후보 0건 (이미 §7-A 에서 강제).
- 계획의 `asOfDate` 가 월경계 트리거일이 **아닌** 날인데 신규 코어 후보가 담기면 거부.
  → **② 는 이 검증을 apply-plan 에 넣지 않는다** (③ 이 월경계 트리거 판정 로직을 
  구현하기 전에는 판별 불가). **③ 스펙이 이 검증을 함께 만든다.**
- ② 마감 시점에는 코어 후보 자체가 편성되지 않으므로(현행 룰이 코어 개념 없음) 이 게이트는 
  ③ 가 활성될 때 처음 발동한다.

**정합 자기검증 (③ 착수 시):**
- ③ 스펙에 §11-D-1 게이트 검증이 apply-plan 에 반영됐는가?
- daily build-plan 이 매일 새 코어를 열지 않는가 (§11-B-2 mitigation 근거)?
- 이 조항이 없이 ③ 를 착수하면 **§11-B-2 요동 완화 근거 자체가 무너진다** — ② 스펙 
  전체가 사후로 거짓이 된다.

#### 11-D-2. **사용자 강제 리밸런싱 경로** (R2-6 신설 · 3회차)

**계약:** 사용자가 월경계 아닌 시점에 코어를 재편성하고 싶은 경우의 경로는 다음 중 하나여야 
한다. ③ 스펙이 이 중 어느 안을 채택할지 확정한다.

**후보 안:**

- **(A) 없음 (강제 리밸런싱 미허용).** 사용자는 다음 월경계까지 기다린다. 
  - 장점: 인터페이스 최소 · 오작동 여지 없음
  - 단점: 국면 급변 시 사용자 조치 불가 · GUI 에서 요청이 들어올 여지 큼
- **(B) GUI 에서 "이번 build-plan 을 월경계로 취급" 플래그 (일회성).** 
  - `state/rebalance-request.json` = `{ triggerNextBuildPlan: true, requestedAt: ISO8601 }` 
    같은 파일로 자기검증 · 다음 build-plan 이 이 파일을 읽고 소비 후 삭제
  - 장점: 명시적 · 오남용 여지 낮음
  - 단점: 파일 하나 신설 · GUI 변경 필요 (④ 와 겹칠 수 있음)
- **(C) build-plan `--force-core-rebalance` CLI 플래그.**
  - 장점: 파일 신설 없음
  - 단점: GUI 에서 부르는 경로가 없다 (개발자만 씀 · 사용자 무관)

**②는 안을 채택하지 않는다** — ③ 스펙 착수 시 `trading-planner` 가 확정한다. ②는 
다음만 잠근다:

- 강제 리밸런싱 경로는 **§11-B-1-fc 사이클 fail-closed 를 우회하지 못한다** — 강제 
  플래그가 있어도 시세 실패 종목이 있으면 사이클은 skip 된다. 강제 리밸런싱과 
  안전 방향은 별개 축이다.
- 강제 리밸런싱 발동 시 `warnings[]` 에 `code === 'CORE_FORCED_REBALANCE'` 를 남긴다 
  (사후 감사 대상). **② 시점에는 이 code 를 화이트리스트에 추가하지 않는다** — ③ 스펙에서 
  안 확정 후 `warnings[]` 화이트리스트에 함께 추가한다(§4.3-D 미래 확장).

#### 11-D-3. `pricePerTicker` 조회 규약 준수

- ③은 `coreReservedByHoldings` 를 자체 계산하지 않는다 — build-plan 이 §11-B-1 을 따라 
  계산한 값을 `capitalPlan.coreReservedByHoldings` 에서 읽는다.
- ③이 별도 시세 조회 경로를 만들면 KIS limiter 예산이 갈라진다. 
- `pricePerTicker` 조회 규약(§11-B-1)의 어느 경로도 우회하지 않는다.

#### 11-D-4. `warnings[]` code 확장은 스펙 개정 대상

- ③이 새 `code` 를 도입할 때 `warnings[]` 화이트리스트(§4.3-D)에 명시 추가한다.
- 임의로 새 code 를 추가하면 apply-plan 이 거부 (§7-A 확장).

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
- **종목별 `positions.lastPriceAt` 필드 신설** — ③ (3회차 개정 · §11-B-1 "남는 미지" 참조)
- **강제 리밸런싱 경로 안 확정 (A·B·C 중)** — ③ (3회차 개정 · §11-D-2)
- **월경계 트리거 판정 로직** (매월 첫 영업일? 팩터 재계산 주기?) — ③ (3회차 개정 · §11-D-1)
- **강제 리밸런싱 발동 시 `CORE_FORCED_REBALANCE` code 화이트리스트 추가** — ③ (3회차 
  개정 · §11-D-2·§11-D-4)

---

## 13. 배정

| 작업 | 담당 에이전트 | 비고 |
|---|---|---|
| 마이그레이션 SQL (`0015_capital_structure.sql`) | `trading-engineer` | `core_pct`·`satellite_pct`·`positions.capital_bucket` 3개 필드만 · 조건부 `add constraint` 패턴 · 0006 참조 |
| `build-plan.mjs` — capitalPlan 계산 · 후보별 배분 · `strategyKey`·`capitalBucket` 채움 (§3.5·§4.3) | `trading-engineer` | 순수 함수화 (`computeCapitalPlan`) · `test-gate`가 잠글 수 있게 |
| `apply-plan.mjs` — capitalPlan·capitalBucket·warnings 정합 검증 (§7 · §4.3-D) | `trading-engineer` | 새 검증 블록 · exit 1 · `unsetFallback` 분기 · `candidates.length ≤ regimeMaxPositions` 명시 · `≤ baseEquityKRW` 마지막 고리 명시 · **3회차:** `coreCycleSkipped` 양방향 정합 · `warnings[]` 화이트리스트 |
| `build-plan.mjs` — pid lock 확인 (§5.1-0) · `pricePerTicker` 조회 (§11-B-1) · 사이클 fail-closed (§11-B-1-fc) | `trading-engineer` | **3회차 신설.** `runningDaemonPid`·`runningRolloverPid` 확인 후 exit 1 분기 · `engine/kis/quote.mjs::getPrice` 직접 호출 (CLI spawn 금지) · 실패 종목 하나라도 있으면 `coreCycleSkipped=true` · `warnings[]` 채움 |
| `engine/state.mjs` — `settings` 신규 컬럼 로드 (`core_pct`·`satellite_pct`) | `trading-engineer` | 로드 실패 fail-closed (미설정 모드로 대체) |
| `engine/mirror/map.mjs` — `positions.capital_bucket`·`settings.core_pct`·`satellite_pct` push | `trading-engineer` | `postgres_changes` 3종 유지 확인 |
| `trade-strategist` 프롬프트 — capitalPlan · capitalBucket · strategyKey 채움 규약 (§4.3) | `trading-planner` (프롬프트만) | ② 마감 시점 기본값 명시: capitalBucket='satellite' · strategyKey=activeStrategyKey |
| `test-gate.mjs` — G-1~G-22 (§10-A) | `trading-engineer` | 전부 `await check(...)` · 코드 지점 §10-A 표에 명시 · **3회차:** G-17~G-22 신설 (R2-1·R2-3·R2-4·R2-P1·R2-P2 검증) |
| 구현 리뷰 | `code-reviewer` | **§0.1 옵션 A 경계 · §5-A 초과 처리 · §7-A·B 정합 · §8 불변식 3·4·7 필수 확인 · 3회차 신설 6개: §5.1-0 (pid lock) · §11-B-1 (pricePerTicker 조회) · §11-B-1-fc (사이클 fail-closed) · §11-D-1 (월경계 트리거 게이트) · §11-D-2 (강제 리밸런싱 경로) · §4.3-D (`warnings[]` 스키마 화이트리스트)** |
| 커밋·배포 | `git-release-manager` | 사용자 요청 시 |

### 이번 스펙이 손대지 않는 것 (배정 없음)

- GUI 편집 화면 → ④
- `settings.<regime>_max_positions` · `<regime>_exposure_pct` 컬럼 → ④
- `currentRegimeParams()` 원천 변경 → ④
- `resolveActiveStrategy` 복수화 → ④
- 사용자 승인 없이 `core_pct`·`satellite_pct` 기본값 채우지 않음 (§6.1)

---

## 14. 검증 방법 (스펙 종결 요건)

1. `test-gate.mjs`가 G-1~G-22 전부 ✅ (**3회차:** G-17~G-22 신설)
2. `node scripts/build-plan.mjs --dry-run --candidates <임시>` 로 §10-B 시나리오 **8단계** 통과 (**3회차:** 7·8단계 신설 · pid lock + 종목별 stale/사이클 skip)
3. `apply-plan.mjs`가 §7 정합 검증을 통과·거부 케이스 모두 확인 (**3회차:** `coreCycleSkipped` 양방향 정합 · `warnings[]` 화이트리스트 포함)
4. `supabase-selftest.mjs` — `postgres_changes` 3종 · `replica identity full` 미부여 · 신규
   컬럼 접근 정상
5. 데몬 24시간 드라이런 (사용자 파티션) — 계획 편성이 하루 넘어가도 상한이 안정적
6. 옛 포지션 시나리오 — `capitalBucket=null` 인 포지션이 `rollover-lines`의 `holdingDays > 5`
   룰로 정상 청산됨 (G-12 · §4.4 사용자 안내 확인)
7. **3회차 신설 — pid lock 정합**: 데몬 살아 있는 상태에서 `build-plan` 실행 시 exit 1 · 
   `daemonPid.mjs` 판독이 유일 경로임을 코드 그렙으로 확인 (§5.1-0)
8. **3회차 신설 — 사이클 fail-closed**: 코어 시세 실패 시 사이클 skip · `coreCycleSkipped=true` 
   · `warnings[]` 에 `CORE_CYCLE_SKIPPED` · 코어 후보 0건 · 새틀라이트 후보는 정상 (§11-B-1-fc · G-18)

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
- **§11-B-1 `pricePerTicker` 조회 규약 (3회차 재작성 · R2-1·R2-2·R2-P2)** — 필드명 `lastPrice` 
  정정 · 종목별 stale 판정의 두 조건 AND (`lastPrice` 존재 · `updatedAt` 나이) 와 남는 미지 
  (사이클 갱신 확증 불가) 대비 경로가 안전한가? `getPrice` in-process 호출이 CLI spawn 대비 
  안전한가? build-plan 이 §5.1-0 에서 데몬 부재를 확인하므로 이 경로가 rate limiter 프로세스 
  단위 함정에 걸리지 않는가?
- **§11-B-1-fc 사이클 fail-closed (3회차 신설 · R2-3)** — 부분 편성이 아니라 사이클 통째로 
  skip 이 안전 방향인가? 새틀라이트 편성은 계속하는 결정이 정합인가? 원금 fallback 안이 
  fail-open 이었다는 판정이 맞나?
- **§11-D-1 월경계 트리거 게이트 (3회차 신설 · R2-5)** — ② 는 apply-plan 검증을 이 조항에 
  넣지 않았다 (③ 없이 판별 불가). ③ 착수 시 이 게이트가 apply-plan 에 반드시 반영돼야 하는데 
  ② 스펙만으로 강제할 수 있는가? 아니면 ③ 스펙에 `code-reviewer` 가 재확인해야 하는가?
- **§11-D-2 강제 리밸런싱 경로 (3회차 신설 · R2-6)** — ② 가 안을 채택하지 않고 인터페이스만 
  잠근 것이 정합인가? ③ 착수 시 세 안 중 하나를 반드시 확정해야 하는가?
- **§4.3-D `warnings[]` 스키마 (3회차 신설 · R2-4)** — 화이트리스트 4종(`CORE_CYCLE_SKIPPED`·
  `CORE_QUOTE_STALE`·`CORE_NEW_ENTRY_BLOCKED`·`SETTINGS_UNSET`) 이 ② 시점에 충분한가? 
  ③·④·⑤ 가 새 code 를 추가할 때 스펙 개정 대상으로 잠그는 것(§11-D-4)이 정합인가?
- **§5.1-0 pid lock 진입점 (3회차 신설 · R2-P1)** — `daemonPid.mjs` 를 유일 소유자로 두는 
  것이 정합인가? build-plan 이 rollover 안에서 불릴 미래 확장이 있으면 이 게이트가 
  방해가 되지 않는가?

### 개정에서 삭제·이관한 조항 목록 (참고)

**2회차 개정 (2026-08-26):**
- §3.3 `settings.<regime>_max_positions` 3벌 컬럼 신설 → **④로 이관** (권고 반영)
- §3.4 `settings.<regime>_exposure_pct` 3벌 컬럼 신설 · 100% 초기값 → **④로 이관**
  (권고 · 차단 9번 반영)
- §6.3 `currentRegimeParams()` 로직 변경 → **④로 이관** (권고 · 차단 3번 반영)
- §6.4 다전략 하트비트 표시 이슈 → **④로 이관** (차단 10번 반영)
- 계획 편성 절차 3의 `position_size_pct` 다전략 조회 규약 명시 → **§3.5 절차 3에 흡수**
  (차단 3번 부분 반영, 나머지는 ④)
- G-12 코드 지점 명시 → **§10-A 표 추가** (권고 반영)

**3회차 개정 (2026-08-30):**
- **§11-B-1 `pricePerTicker` 조회 규약 재작성** — 필드명 `currentPrice`→`lastPrice` · 
  종목별 stale 판정의 두 조건 AND (`lastPrice` 존재 · `updatedAt` 나이 · 세 번째는 남는 
  미지로 인정) · `getPrice` in-process 호출(CLI spawn 금지)
- **§11-B-1-fc 사이클 fail-closed 신설** — 실패 시 원금 fallback 이 아니라 **사이클 통째로 skip**
- **§4.3 계획 스키마 확장** — `coreReservedByHoldings`·`coreNewEntryCapKRW`·`coreCycleSkipped`·`warnings[]` 신설
- **§4.3-D `warnings[]` 스키마 신설** — 화이트리스트 4종 · code·severity·message·tickers·at
- **§5.1-0 pid lock 진입점 신설** — `runningDaemonPid`·`runningRolloverPid` 확인 후 exit 1
- **§7-A `apply-plan` 검증 확장** — `coreCycleSkipped` 양방향 정합 · `warnings[]` 화이트리스트
- **§11-D 재작성** — 인터페이스 게이트 조항으로 재정합
- **§11-D-1 월경계 트리거 게이트 신설** — ③이 준수해야 할 계약
- **§11-D-2 강제 리밸런싱 경로 신설** — 안 채택은 ③, ②는 인터페이스만 잠금
- **§11-D-3·§11-D-4 신설** — `pricePerTicker` 규약 준수 · `warnings[]` code 확장 게이트
- **§10-A 테스트 케이스 G-17~G-22 신설** — R2-1·R2-3·R2-4·R2-P1·R2-P2 검증
- **§10-B 드라이런 시나리오 7·8단계 신설** — pid lock · 종목별 stale/사이클 skip
- **§13 배정 표에 `build-plan.mjs` 별도 배정 추가** — pid lock · pricePerTicker · fail-closed 
  로직 별도 담당 명시

### 과잉 설계로 지적할 자리

- ⚠️ **`core_pct`·`satellite_pct` 기본값 0** — "왜 자동으로 40/60 시딩하지 않았나?"에
  답이 §6.1에 있다. 이것은 안전장치 (자동으로 매매 정책이 바뀌지 않게).
- ⚠️ **`positions.capital_bucket` 컬럼** — "월간 여부를 `strategy_key`로 파생 못 하나?"에
  답: ④가 확정되기 전에는 `strategy_key`가 코어/새틀라이트를 구분하지 않는다. ③이 이 컬럼을
  소비하므로 ②에서 미리 만들어 둔다.
- ⚠️ **`unsetFallback` 필드** — "미설정을 값으로 판정하면 되지 않나?" 에 답: §7-A 검증에서
  미설정과 정상 모드의 정합식이 다르다. 필드로 분기해야 검증이 명확하고 감사가 쉽다.
- ⚠️ **`coreCycleSkipped` 필드 (3회차 신설)** — "실패 종목만 빼고 나머지로 편성하면 되지 
  않나?" 에 답: §11-B-1-fc 에 있다. 부분 편성은 `coreReservedByHoldings` 를 "일부 시가 
  반영된 혼합값" 으로 오염시켜 D-10(시가 취지) 자체를 배반한다. 사이클 skip 이 안전 방향이다.

### shrink/yagni로 잘못 지적하면 안 되는 자리

- §7-A·B의 여러 부등식 정합 검증 — 하나가 빠지면 상한이 뚫린다 (안전장치)
- §5-A의 후보 제외 규칙 (R:R 파괴 방지)
- §8 불변식 4의 마지막 고리(`≤ baseEquityKRW`) — DB check가 계획 파일을 안 잡는다 (차단 5번)
- `unsetFallback` 필드 — 미설정 예외의 산식 우회 지점을 명확화 (차단 2번 · 불변식 7)
- **§5.1-0 pid lock 진입점 (3회차 · R2-P1)** — CLAUDE.md 확정 결정("재배치와 데몬은 동시에 
  뜨지 않는다") 의 build-plan 축 확장. limiter 프로세스 단위 함정을 원천에서 자른다.
- **§11-B-1 종목별 stale 판정 두 조건 AND (3회차 · R2-2)** — 파일 mtime 하나로 대체하면 다른 
  종목 갱신이 mtime 을 새로 찍는 함정으로 되돌아간다. 세 번째 조건("사이클 갱신 확증") 은 
  현행 스키마로 불가라 남는 미지로 인정하고 절차 2 (KIS 실시간 조회) 로 대비한다.
- **§11-B-1-fc 사이클 fail-closed (3회차 · R2-3)** — 원금 fallback 안이 fail-open 이었다는 
  판정이 리뷰 2회차 R2-3 판정이다. 부분 편성 안으로 되돌리면 D-10 시가 취지가 무너진다.
- **§4.3-D `warnings[]` 스키마 (3회차 · R2-4)** — 스키마가 없으면 미러가 웹에 이상 신호를 
  실을 자리가 없다. 화이트리스트가 없으면 임의 code 가 통과해 감사가 무의미해진다.

---

---

## 16. 구현 완료 · 리뷰 승인 (2026-08-31)

**구현:** `trading-engineer` · **리뷰:** `code-reviewer` (차단 1건 → 수정 → 승인) · **커밋 안 됨** (사용자 요청 시).

### 16.1 구현 지점

| 파일 | 변경 |
|---|---|
| `supabase/migrations/0015_capital_structure.sql` | 신설 — `settings.core_pct`·`satellite_pct` · `positions.capital_bucket` · `schema_version=15`. 조건부 `add constraint` DO 블록 (0006 §4-(b) 패턴 · 멱등). **`replica identity full` 미부여** |
| `scripts/build-plan.mjs` | `computeCapitalPlan` · `computeCoreReservedByHoldings` · `allocateCandidates` · `positionBucket` · `regimeMultiplierFor` · pid lock 진입점 (§5.1-0) |
| `scripts/apply-plan.mjs` | `validateCapitalPlan` · `validateCapitalBucket` · `validateWarnings` + 후보 배열 null 원소 가드 |
| `engine/state.mjs` | `capitalPcts(settings)` — 범위 위반·누락이면 **미설정 모드로 접고 경고** |
| `engine/mirror/map.mjs` | `capital_bucket`·`core_pct`·`satellite_pct` push + **`CAPITAL_SCHEMA_VERSION = 15` 가드** |
| `engine/mirror/index.mjs` | `markPositions`·`markSettings` 가 `state.schemaVersion` 전달 |
| `engine/daemon.mjs` | `newPos.capitalBucket` (진입 당시 확정 · 이후 불변) |
| `scripts/seed-strategies.mjs` | `SETTINGS` 에 `core_pct: 0`·`satellite_pct: 0` |
| `.claude/agents/trade-strategist.md` | LLM 경로 `capitalPlan`·`warnings` 규약 — **§13 상 `trading-planner` 배정인데 개발자가 수정했다 — ③ 착수 시 기획자가 사후 승인 (§16.3 ③-5)** (내용은 리뷰에서 정합 확인) |
| `scripts/test-gate.mjs` · `scripts/test-supabase-mirror.mjs` | G-1~G-22 (26 케이스) + 미러 회귀 15 케이스 |

**검증 (오케스트레이터 독립 실행):** `test-gate` **206건** · `test-supabase-mirror` **419건** 통과. 변이 테스트 3종으로 신규 테스트가 동어반복이 아님을 확인 (가드 제거 → 5건 실패 · 배선 제거 → 3건 실패 · 원복 → 0건 실패).

### 16.2 리뷰 차단 1건 — 수정 완료

**`bug:` `engine/mirror/map.mjs` 신규 컬럼 3개에 `schemaVersion` 가드 부재.** 0015 미적용 DB 에서 `drainOnce` (`index.mjs:383`) 의 settings upsert 가 PGRST204 로 던지면 **`state.slots.settings = null` (L384) 에 도달하지 못해** 슬롯이 영원히 안 비워지고, 그 아래 `positions`·`watchlist`·`orders`·`fills`·`daemon_logs` 가 세션 내내 멈춘다. **하트비트는 L373 에서 이미 나간 뒤**라 감시자 v7·v8 이 안 울고 웹은 "데몬 정상" 을 띄운다. 매매(손절 감시·주문)는 무사하고 **잃는 것은 원격 감시의 진실성**이다.

v9 (`watchlist.last_price`) 에서 이미 밟고 `index.mjs:424` 에 `schemaVersion >= 9` 가드를 넣으며 *"표시용 기능이 자금 데이터를 볼모로 잡으면 안 된다"* 고 못 박은 축을, 이번엔 자금 데이터 쪽이 밟았다. **같은 형태의 가드**(`CAPITAL_SCHEMA_VERSION = 15`)로 수정했고, 기본값 `0` 이라 호출자가 인자를 빠뜨려도 필드가 빠지는 쪽(미러 생존)으로 틀린다.

### 16.3 ③ 이 반드시 이어받을 것 — 리뷰 권고 4건 + 사후 승인 1건 (미착수)

> **이 4건은 ② 가 끝난 것이 아니라 ③ 이 스펙으로 닫아야 하는 잠재 구멍이다.** ③ `trading-planner` 는 착수 시 이 절을 먼저 읽는다.
>
> **처리 상태 (2026-08-31 · ③ 4회차 표적 개정):** 5건 전부 **스펙으로 닫혔다.** ③-1 → ③ §7.3.1 (구현 대기) · ③-2 → ③ §4.6 (프롬프트 개정 문구 확정 · 구현 대기) · ③-3 → ③ §0.4 (3회차에 이미 닫힘 · 4회차 재확인) · ③-4 → **이 문서에서 개정 완료** (§4.3-D · §9-B) · ③-5 → **사후 승인** (③ §4.6). **③-1·③-2 는 코드가 아직 0줄이다** — ③ 구현 세션이 실행한다.

| # | 지점 | 내용 |
|---|---|---|
| **③-1** | `scripts/apply-plan.mjs:429` ↔ `build-plan.mjs:814` | **검증기와 배정기가 서로 다른 상한을 본다.** apply-plan 은 `Σ(core budgetKRW) ≤ coreExposureCapKRW`, build-plan 은 더 좁은 `coreNewEntryCapKRW` 로 배정한다. **② 시점엔 코어 보유가 0 이라 두 값이 같아 무해하다.** ③ 이 코어 후보를 담기 시작하면 **LLM 경로가 `기보유 코어 + 신규 코어 > 상한` 계획을 통과시킨다** (D-10 이중 계상). 스펙 §7-B 자체가 `coreExposureCapKRW` 로 적혀 있다 — **③ 스펙에서 §7-B 를 `coreNewEntryCapKRW` 로 좁혀야 한다.** ✅ **③ 4회차에서 처리 완료 — ③ §7.3.1** (`apply-plan.mjs:429`·`:435` 를 좁히고 `caps` 유한성 배열에 `coreNewEntryCapKRW` 추가 · 코드는 ③ 구현 세션이 쓴다) |
| **③-2** | `.claude/agents/trade-strategist.md:41` | 미설정 fallback 의 `coreReservedByHoldings: 0` 은 **② 시점(코어 보유 0)에만 참이다.** ③ 이후 코어 보유가 생기면 이 `0` 이 노출 과소 계상 → **fail-open.** ③ 착수 시 *"초안 없으면 계획을 만들지 않는다"* 로 바꾼다. ✅ **③ 4회차에서 처리 완료 — ③ §4.6.** 무조건 거부는 채택하지 않았다 (브리핑 재개일에 계획이 통째로 막힌다) — **fallback 이 참인 전제 두 개를 명시 조건으로 승격**했다: 코어 보유 0건 **AND** `settings` 미설정. 하나라도 거짓이면 계획을 만들지 않는다. 개정 문구는 ③ §4.6 에 원문으로 확정 |
| **③-3** | `scripts/build-plan.mjs:578` | **`race:` pid lock 이 read-only 다** — build-plan 은 자기 락을 쓰지 않고 `daemon.mjs::acquireLock` 도 build-plan 을 확인하지 않는다. 08:30 build-plan 실행 중 **08:50 데몬 자동 START** 가 겹치면 limiter 예산이 갈라진다 (막으려던 그 창). 스펙 §5.1-0 이 read-only 로 규정했으므로 **구현은 스펙 준수** — 다만 데몬 기동을 fail-closed 로 막는 것은 오답이라 안이 자명하지 않다. **기획자 판단 필요.** ✅ **③ 3회차 §0.4 (안 A) 가 이미 닫았고 4회차가 재확인했다** — build-plan 만 자기 락을 쓰고 **데몬·재배치는 build-plan 을 확인하지 않는다** (비대칭 유지). 그래서 데몬 기동은 어떤 경우에도 막히지 않는다 = 이 우려를 만족 |
| **③-5** | `.claude/agents/trade-strategist.md` | **개발자가 고친 프롬프트의 사후 승인.** §13 은 이 행을 `trading-planner` 에 배정했는데 `trading-engineer` 가 수정했다 (절차상 월권). **되돌리지 않는다** — 리뷰어가 내용을 검증해 LLM 경로를 실제로 지킨다고 확인했고 (미설정 fallback 이 apply-plan 13개 검증을 전부 통과), 안 고쳤으면 `capitalPlan`·`warnings` 필수 승격이 **브리핑 재개일에 계획을 통째로 거부**시켰을 자리다. **사용자 결정 (2026-08-31): ③ 착수 시 `trading-planner` 가 함께 검토·사후 승인한다.** ③-2 가 같은 파일의 fallback 을 고치므로 한 번에 본다. ✅ **③ 4회차에서 사후 승인 — ③ §4.6.1.** `trading-planner` 가 §9 절 전문을 ② §4.3·§7-A·§7-B 계약과 대조해 **정합 확인** (fallback 13개 필드가 `validateCapitalPlan` 을 전부 통과 · warnings 화이트리스트 4종 일치). **결함 2건은 ③-2 개정으로 함께 닫는다** (fail-open 전제 · warnings 재구성) |
| **③-4** | 이 문서 §4.3-D · §9-B | **문서 정합 개정 2건.** (a) `CORE_NEW_ENTRY_BLOCKED` 발생 조건 — 스펙은 `coreNewEntryCapKRW === 0`, 코드는 `coreExposureCapKRW > 0 && !coreCycleSkipped` 를 더한다. **코드가 옳다** (스펙대로면 미설정 모드에서 매일 무의미한 경고가 난다) → §4.3-D 표를 코드에 맞춘다. (b) `regimeMultiplier` 값이 `build-plan.mjs:327` 에 박혔다 (§9-B 잠정표 · 모르는 국면은 0.5 로 접는 안전 방향). **③ 이 값을 확정할 때 코드·스펙 두 곳을 함께 고쳐야 한다** — §12 이관 목록에 남긴다. ✅ **③ 4회차에서 이 문서 개정 완료.** (a) §4.3-D 표를 코드에 맞췄다 (조건 3항). (b) §9-B 를 확정표로 바꿨다 — **③ §9.1 값과 `build-plan.mjs:327` 실측값이 일치해 코드 변경이 없다.** 미지 국면 fold(0.5) 행도 문서화 |

### 16.4 ③·④ 로 넘어간 것 (② 가 의도적으로 안 만든 것)

- **§11-D-1 월경계 트리거 게이트** — 스펙이 "②는 이 검증을 apply-plan 에 넣지 않는다" 고 명시. `asOfDate` 가 트리거일인지 판별하는 로직이 없다. **③ 이 반드시 만든다.**
- **§11-D-2 강제 리밸런싱 경로** — `CORE_FORCED_REBALANCE` code 는 **화이트리스트에 없다.** ③ 이 추가하기 전에 그 code 를 쓰면 apply-plan 이 거부한다 (의도된 게이트).
- **§11-D-4 code 확장** — 구조만. `VALID_WARNING_CODES` 에 한 줄 추가가 ③·④ 의 몫.
- **종목별 `lastPriceAt`** — §11-B-1 "남는 미지". 최악 17시간+ 갭이 남아 있고 절차 2 (KIS 실시간) 가 최종 대비책이다. ③ 이 신설하면 `daemon.mjs:834~838` 을 함께 고치는 스펙이 된다.
- **④ 이관분** — `<regime>_max_positions`·`<regime>_exposure_pct` 6컬럼 · `currentRegimeParams()` 원천 · `resolveActiveStrategy` 복수화 · GUI 편집 화면 · 다전략 하트비트.

### 16.5 운영 메모

- **`core_pct`/`satellite_pct` 를 사용자가 손으로 넣을 필요는 없다.** `capitalPcts` (`engine/state.mjs:180`) 가 두 키 모두 없으면 **경고 없이 미설정 모드로 접어** ② 이전과 동일하게 돈다. 값 설정은 **④ GUI 의 몫**이다.
- **Supabase 는 단방향 미러다** — SQL 로 `settings` 를 고쳐도 데몬에 닿지 않는다. 데몬이 읽는 SSOT 는 `state/settings.json` 이다 (§9-A 서술이 이 축에서 부정확하다).
- **마이그레이션 `0015` 를 ② 가 점유했다** → **④ 는 `0016`** (④ 스펙 반영 완료). `VITE_APP_MIN_SCHEMA_VERSION` 은 **`6` 그대로**다.
- `gui/release/win-unpacked/` 의 엔진 사본은 gitignore 된 **설치본 빌드 산출물**이라 옛 코드가 남아 있다 — 재빌드가 갱신한다. 설치본을 쓸 일이 있으면 먼저 다시 만든다.

## 면책

이 문서는 투자 자문이 아니다. 여기 실린 규칙·상한·비율의 어떤 값도 수익을 보장하지 않으며,
모의투자 성과는 실거래를 보장하지 않는다.
