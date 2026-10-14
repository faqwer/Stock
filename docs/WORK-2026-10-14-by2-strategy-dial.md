# 스펙: 후보 BY-2 — 자금 배분 다이얼(월간 보유 ↔ 단기 매매) 파이 차트 재디자인 (~~국면별 전략 비중 다이얼~~ 폐기)

> **상태:** 📝 스펙 초안 2026-10-14 · ✂️ **범위 축소 2026-10-14(사용자 판정 6): 전략별 비중 다이얼(`BY-2a`·`BY-2b-2` · R1~R6·R8 · Q1~Q6·Q8) 폐기 — 남은 범위는 R7(BY 다이얼 파이 재디자인 · UI 전용 · 동작 무변경)뿐** · ⏳ §9 Q7 판정 대기 · 크기 S~M · 리스크 로직 아님(자금 배분 계산·저장 규칙 무변경)
> **근거:** [백로그 후보 BY 절 · BY-2](WORK-NEXT-backlog.md) · 선행 스펙 [BY(아카이브)](archive/WORK-2026-10-11-by-core-dial.md) — BY 판정 1~11 은 **재추론 금지**.
> **커밋 단위:** `BY-2a`(엔진·설정·미러) → `BY-2b`(다이얼 파이 재디자인 + 전략 비중 다이얼 · GUI). ⛔ BY 의 `BY-A`·`BY-B` 와 이름이 겹치지 않게 쓴다.

---

## 0. 확정된 사용자 판정 (재추론 금지)

| # | 날짜 | 판정 |
|---|------|------|
| 1 | 10-08 | 국면마다 다이얼 1개. 칸 = 그 국면에 고른 단기 매매 전략들 + **여유자금 1칸(고정 · 항상 존재)**. 전략 N개 → 시침 N개 · 칸 N+1개 · **합 100 고정** · 시침 드래그 + 칸별 입력칸 |
| 2 | 10-08 | BY 다이얼은 **계좌 전체**(월간 보유 ↔ 단기 매매)를 나누고, BY-2 다이얼은 **단기 매매 몫 안에서** 전략을 나눈다 — 두 다이얼이 같은 돈을 이중으로 나누지 않는다 |
| 3 | 10-08 | 다이얼 부품은 **하나** — BY 와 BY-2 가 같이 쓴다(⛔ 사본) · 전략 선택·편집이라 **GUI 전용** |
| 4 | 10-14 | **다이얼을 파이 차트 모양으로 그린다** — 원판이 칸마다 **서로 다른 색 부채꼴**로 나뉘고, 칸 사이 경계는 **틈(흰 선)** 이다(사용자 예시 이미지: `OPEN 36`·`DEV 17`·`DESIGN 12` 등) |
| 4′ | 10-14 정정 | **라벨은 기본적으로 칸 안에** `이름 값` 으로 넣는다. **칸에 자리가 없을 때만** 바깥 지시선(leader line) 라벨로 뺀다(처음 전달된 *"각 칸 바깥에 지시선 라벨"* 을 대체) |
| 5 | 10-14 | **기존 BY 다이얼(월간 보유 ↔ 단기 매매)도 같은 파이 디자인으로 바꾼다** — 지금의 회색/빨강 시계 시침 디자인을 대체한다. 부품 하나(`Dial.tsx`)를 파이로 바꾸고 BY(칸 2)·BY-2(칸 N+1)가 함께 쓴다. **BY 의 판정(합 100 · 0/0 표시 · 합≠100 빨강·저장 거부 · 상한 초과 거부)은 그대로** |

| **6** | **10-14** | **국면별 전략 비중 다이얼은 만들지 않는다(폐기)** — 단기 매매 예산은 지금처럼 단일 풀 · 우선순위 선착순 · 전략 축은 정원만. **월간 보유 ↔ 단기 매매 자금 배분 다이얼의 디자인만 파이로 바꾼다.** 판정 1·2(칸 N+1 · 여유자금 칸 · 단기 몫 안 분할)는 이 판정으로 소멸 · 판정 3 은 *"다이얼 부품은 하나"* 로만 남는다 · 판정 4·4′·5 유효 · **근거(사용자):** 우선순위 선착순이 맞다 — 퍼센트로 나누면 보유 현금이 적을 때 전략마다 칸이 쪼개져 **어느 전략도 1종목을 못 담아 매매가 아예 안 될 수 있다** |

> ✂️ **읽는 법 (판정 6 이후).** §2 P1~P9 · §4 R1~R6·R8 · §5·§6 · §8 의 `BY-2a`·`BY-2b-2` · §9 Q1~Q6·Q8 · §10 의 엔진·설정 게이트는 **폐기된 설계의 기록**이다 — ⛔ 구현하지 마라. 살아 있는 것은 **R7 · Q7 · `G-BY2-11` · `G-BY15` 갱신**뿐이고 적용 대상은 BY 화면(칸 2)이다. 칸 N개 일반화(`segments[]`)는 현행 `Dial.tsx` API 그대로 두되, N>2 전용 처리(여유자금 회색 예약 등)는 만들지 않는다.

⚠️ 판정 5 는 BY 판정 2 의 **색 규약(빨강 = 월간 보유 · 회색 = 단기 매매)과 시계 원판 모양을 대체**한다. 조작 방식(드래그 + 입력칸 양방향 + 키보드)의 존속은 §9 Q7 이 정한다.

---

## 1. 목적

국면마다 고른 단기 매매 전략들이 단기 매매 몫을 **전략별 예산 상한**으로 나눠 쓰게 하고, 남는 칸을 여유자금으로 보이게 한다 — 그리고 BY·BY-2 다이얼을 같은 파이 차트 부품으로 그린다.

---

## 2. 착수 실측 (2026-10-14 · 코드 판독) — 백로그 전제 대조

| # | 백로그 전제 | 실측 | 근거(파일:줄) |
|---|------|------|------|
| P1 | 전략별 자금 비중 축이 없다 | ✅ **확인.** 전략 축은 정원(`max_positions`)뿐이고 예산은 단일 풀이다. `assignByPriority` 는 정원(`left` Map)만 소진하고, `allocateCandidates` 는 단기 매매 전체 잔액 `satLeft` 하나를 **우선순위 순서 선착순**으로 깎는다 — 앞 전략이 풀을 다 쓰면 뒤 전략은 `BUDGET_SHORT` 로 빠진다 | `scripts/build-plan.mjs:1028-1066`(배정) · `:930-979`(예산) · `:1598-1603`(호출) |
| P2 | 여유자금 = `100 − exposure_pct` 로 같은 값을 볼 수 있다 | ⚠️ **분모가 다르다 — 반박(부분).** `exposure_pct` 는 **계좌 전체(기준자산)** 의 % 이고 상한은 `regimeSatelliteCapKRW = min(단기 매매 몫, floor(기준자산 × exposure/100))` 다. BY-2 다이얼은 판정 2 로 **단기 매매 몫** 안을 나눈다. 두 분모는 `core_pct = 0`(현재 전 설치 · 확인 필요 C1) 일 때만 같다 | `scripts/build-plan.mjs:716-717` · `scripts/apply-plan.mjs:372-374` |
| P3 | (암묵) 노출 상한은 단기 매매 **노출**을 막는다 | ⚠️ **반박.** `regimeSatelliteCapKRW` 는 **그날 신규 편성 예산 합계**의 상한이다 — 기보유 단기 매매 포지션을 차감하지 않는다(코어만 `coreReservedByHoldings` 로 차감). 보유 수는 빈 슬롯(`freeSlots`)이 묶을 뿐 금액은 안 묶는다. → §9 Q3 | `scripts/build-plan.mjs:935`(satLeft = cap 그대로) · `:719-723`(코어만 예약) · `scripts/apply-plan.mjs:556` |
| P4 | `position_size_pct` 와의 관계 | 후보 예산 = `floor(기준자산 × 배정 전략의 position_size_pct / 100)` — **계좌 전체 분모 · 가격 무관**(시세 전에 알 수 있다). 종목당 20%(`AC`)도 같은 분모 | `scripts/build-plan.mjs:347` · `scripts/apply-plan.mjs:540` |
| P5 | 데몬이 예산을 보는가 | **안 본다.** `evaluateEntry` 는 몫별 보유 수·가격 창만 보고 수량은 계획의 `budgetKRW` 로 낸다 → 전략별 예산 상한은 **계획 축(build-plan·apply-plan)만** 바꾸면 된다. 데몬 변경 0 | `engine/risk.mjs:329-366` |
| P6 | 포지션이 전략을 기억하는가 | ✅ 진입 시 `strategy_key` 를 심는다(진입 당시 전략 유지 · §5.2.1) → 기보유 원가를 전략별로 셀 수 있다(KIS 0) | `engine/daemon.mjs:1039` · 원가 합산 선례 `scripts/build-plan.mjs:1189` |
| P7 | 같은 전략이 여러 국면에 있을 수 있다 | ✅ 그래서 비중은 **전략 객체(`strategies.json`)가 아니라 국면별 settings** 에 둬야 한다(한 전략이 상승장 30%·횡보장 50% 일 수 있다) | `engine/state.mjs:328`(국면별 배열) · CLAUDE.md `Z-1`(출하 기본이 한 전략을 두 국면에 담는다) |
| P8 | settings 로컬 SSOT·미러 구조 | 국면 접두사 3족(`_strategy_keys`·`_max_positions`·`_exposure_pct`) · `loadSettings` 3지점 연쇄(부재 승계·손상 유지·apply-plan 거부) · 미러 `settingsRow` 는 **컬럼 단위 생략** · 동기화 `roundTripLoss` 는 **필드 합집합**이라 로컬 키를 투영이 안 실으면 settings 묶음 `unsyncable` | `engine/state.mjs:220-260` · `engine/mirror/map.mjs:377-559` · `engine/sync/decide.mjs:159-165` |
| P9 | GUI 위치 | 전략 탭 `StrategiesView` — 맨 위 `자금 배분` 섹션(BY `Dial`) · `국면별 단기 매매 매핑` 섹션(국면 카드: 우선순위 목록·동시보유 상한·노출 상한 입력) · 저장 검증은 `gui/main/strategyFile.ts::validateMapping`(9필드 · `writeMapping` 병합) | `StrategiesView.tsx:539-622`(자금 배분) · `:686-861`(국면 카드) · `strategyFile.ts:352-409` · `:459-466` |
| P10 | 다이얼 부품 | `gui/renderer/src/shared/components/Dial.tsx` 1벌 — 이미 **구간 N개 · 시침 N−1개** 일반화(`segments[]`·`onChange(values[])` · 이웃 시침 넘기 금지 · `role="slider"` · 키 6종). 그리는 방식은 도넛 링(`circle` + `strokeDasharray`) + 바늘 | `Dial.tsx:17-46` · `:148-211` |
| P11 | 마이그레이션 번호 | 로컬 최대 **`0029`** → 이 스펙은 `0030`(⚠️ 커밋 시점 최대+1로 다시 본다 · 예약 금지) | `supabase/migrations/0029_watchdog_message_readability.sql` |

**발견 (범위 밖 · 기록만).**
- F1 = P3. 국면 노출 상한이 기보유 단기 매매를 차감하지 않는다 — 현행 계약(ARCHITECTURE §4.2 `regimeSatelliteCapKRW` 행)과는 일치하지만 이름("노출")과 어긋난다. BY-2 에서는 §9 Q3 의 범위만 다룬다.
- F2. `assignByPriority` 의 `Number(x.strategy?.max_positions) || 0`(`build-plan.mjs:1030`)은 CLAUDE.md 가 금지하는 세탁 패턴이다(손상 정원 `"3"` → 3). 정원은 GUI `validateStrategy` 가 막아 실해는 손편집뿐 — 별도 후보 판단 대상(BY-2 는 건드리지 않는다).

**확인 필요 (배포 전 · ⛔ 판독만).**
- C1. 두 PC(리포·설치본·mini_pc)의 `state/settings.json` 에서 `core_pct`·`satellite_pct`·`<regime>_exposure_pct` 3값. `core_pct > 0` 이고 `exposure_pct < 100` 인 설치가 있으면 Q1 (A) 가 그날부터 단기 매매 예산을 **조인다**(§4.1 D1). `CA`(10-12) 이후 월간 보유를 켰는지가 관건이다.

---

## 3. 범위 · 비범위

**범위**
1. 새 설정 `settings.<regime>_strategy_pcts`(국면별 `{ 전략키: 정수% }` 맵) — 로컬 SSOT · 미러 컬럼 · 마이그레이션 `0030`(`BY-2a`).
2. 전략별 예산 상한 — `computeCapitalPlan` 스냅샷 · `allocateCandidates` 몫 차감 · `apply-plan` 검증(`BY-2a`).
3. (Q1 (A) 시) 국면 노출 상한의 분모를 **단기 매매 몫**으로(`BY-2a` 같은 커밋).
4. 다이얼 부품 파이 재디자인 + BY 화면 적용(`BY-2b` 첫 커밋 · Q8).
5. 국면 카드 안 전략 비중 다이얼 + 저장 검증(`BY-2b` 둘째 커밋).

**비범위 (스펙에 넣지 않는다)**
- ⛔ 데몬(`daemon.mjs`·`risk.mjs`) 변경 — 예산은 계획 축이다(P5).
- ⛔ `assignByPriority` 의 예산 인지(전략 예산이 바닥나면 다음 전략으로 넘기기). 배정은 지금처럼 정원만 본다 — 예산 상한은 `allocateCandidates` 한 곳이 판정한다. 넘김(fall-through)은 요청되지 않았다(§9 Q2 대안 참고).
- ⛔ 전략 비중의 시딩 백필 — 부재가 **정상 상태(미설정 모드)** 다(R1-3 · CLAUDE.md *키 집합 변경 시 백필* 조항의 **명시적 예외**: 채울 값이 없다 — 어떤 값이든 사용자가 고르지 않은 비중이다).
- ⛔ 웹 화면(읽기 전용 표시 포함) — §9 Q6 권장 (A).
- ⛔ 국면 노출 상한의 기보유 차감(F1) — §9 Q3 이 전략 칸만 다룬다.
- ⛔ F2 세탁 수정.
- ⛔ 월간 보유 축(`core_pct`·`core_max_positions`·`REGIME_MULTIPLIER`) — BY 그대로.

---

## 4. 규칙 (결정론)

> 아래는 **권장안(Q1 (A) · Q2 (A) · Q3 (A) · Q4 (A) · Q5 (A))** 기준이다. 판정이 다르면 해당 규칙만 바꾼다.

### R1. 설정 키 `<regime>_strategy_pcts`

1. 위치: `state/settings.json` 의 `settings` 안 · 국면 3개(`uptrend`·`sideways`·`correction`) · DOWNTREND 없음.
2. 형태: `{ "<strategy_key>": <정수 0~100>, ... }` — **배열이 아니라 맵**이다(우선순위 순서는 `_strategy_keys` 가 소유 · 재정렬해도 비중이 따라간다 · 규칙 10 이 배열에서 키를 지워도 맵 정합이 깨지지 않는다).
3. **3분기:**
   - **부재(`undefined`·`null`) = 미설정 모드** — 전략별 상한 없음 = 현행 동작(단일 풀 · 우선순위 선착순). ⛔ 물질화하지 않는다(`SETTINGS_BASE`·`fillMissing` 에 넣지 않는다).
   - **유효** = plain object 이고 모든 값이 0~100 정수.
   - **손상** = 그 밖(배열·문자열·`"30"`·`30.5`·음수·101). `loadSettings` 는 **고치지 않고 원값 유지 + stderr 1줄**(`intOrKeep` 와 같은 결 · ⛔ 걸러 쓰기·clamp·기본값).
4. **맵과 배열의 대응 (유효 맵일 때):**
   - 배열에 있고 맵에 없는 키 → 그 전략 **상한 0**(= 그 전략 신규 0 · 안전 방향) + `build-plan` stderr 경고 1줄. ⛔ 기본값·균등분할로 채우지 마라.
   - 맵에 있고 배열에 없는 키(고아) → **무시**(어떤 예산에도 안 쓰인다 = 여유자금으로 남는다). ⛔ 지우지 않는다(규칙 10 의 키 제거를 맵으로 번지게 하지 마라 · 사용자 데이터).
   - Σ(배열 키의 값) ≠ `exposure_pct` → 엔진은 **거부하지 않는다** — 전략 상한 각각과 국면 노출 상한이 **둘 다** 걸리므로 돈은 작은 쪽으로 묶인다. 막는 것은 GUI **저장**뿐(R6 · BY 판정 3 과 같은 결: 엔진 판독은 관대 · 저장만 엄격).

### R2. 국면 노출 상한의 분모 (Q1 (A))

1. `regimeSatelliteCapKRW = floor(satBase × regimeExposurePct / 100)` — `satBase = unsetFallback ? baseEquityKRW : satelliteBudgetKRW`.
   - 미설정 모드·`core_pct = 0`(0/100): `satBase = baseEquity` → **현행과 같은 값**.
   - `core_pct > 0` 이고 `exposure < 100`: 현행 `min(sat, base×e)` 보다 **항상 작거나 같다**(sat ≤ base 이고 e ≤ 100) — 조임 방향만.
2. `apply-plan.mjs` 의 `expSatCap`(두 분기 공유 식 · `:372-374`)을 **같은 커밋**에서 같은 식으로. 등호·`KRW_TOL` 규약은 현행 그대로.
3. 의미: `exposure_pct` = **단기 매매 몫 중 전략들이 쓸 수 있는 %** · `100 − exposure_pct` = **여유자금 칸**. 새 원천을 만들지 않는다.
4. ARCHITECTURE §4.2 `regimeSatelliteCapKRW` 행 · `exposure_pct` 설명(`engine/state.mjs:165` 주석 · GUI 힌트) 문구를 함께 고친다.

### R3. 전략별 예산 상한 (`computeCapitalPlan` · 순수 함수)

입력에 `strategyPcts`(그 국면 맵 원값) · `activeKeys`(`resolveActiveStrategies(...).list` 의 키 순서) · `strategyHeldKRW`(R3-3) 추가. 출력 스냅샷:

| 필드 | 미설정 모드(맵 부재) | 유효 맵 | 손상 맵 |
|------|------|------|------|
| `strategyPctsMode` | `'unset'` | `'set'` | `'corrupt'` |
| `strategyPcts` | `null` | 활성 키만 `{ key: pct }`(맵에 없는 활성 키는 `0` 으로 **스냅샷에 명시** · R1-4) | 원값 그대로(세탁 금지) |
| `strategyCapKRW` | `null` | `{ key: floor(satBase × pct / 100) }` | `null` |
| `strategyHeldKRW` | `null` | `{ key: 원가 합 }` | `null` |
| `strategyNewEntryCapKRW` | `null` | `{ key: max(0, cap − held) }` | `null` |

1. 손상 맵 → `build-plan` 은 그 국면 **단기 매매 신규 0**(빈 슬롯 계산 전 `satSlots = 0` 과 같은 효과 · KIS 0)이고 스냅샷에 원값이 실려 `apply-plan` 이 **계획 전체를 거부**한다(R5-1 · 3지점 연쇄).
2. 불변식 체인: `Σ strategyNewEntryCapKRW ≤ Σ strategyCapKRW ≤ satBase` (pct ≤ 100 · 단, Σpct > 100 손편집이면 두 번째 고리는 성립 안 하고 `regimeSatelliteCapKRW` 가 묶는다).
3. **기보유 원가 (Q3 (A))** — `strategyHeldKRW[key] = Σ qty × avgPrice` over 보유 중 `positionBucket(p) === 'satellite'` 이고 `p.strategy_key === key` 인 포지션. KIS 0 · 원가 기준(`build-plan.mjs:1189` 과 같은 산식). ⛔ `Number(v) || 0` 세탁 금지 — `qty`·`avgPrice` 가 유한 양수가 아닌 포지션이 **그 전략에** 하나라도 있으면 그 전략 `strategyNewEntryCapKRW = 0`(모르면 안 산다 · stderr 1줄).
   - `strategy_key` 가 활성 키가 아닌 단기 매매 보유(다른 국면 전략·옛 null)는 어느 전략 칸에도 차감하지 않는다(§4.2 잔여 E2).
4. `regimeSatelliteCapKRW`(R2)와 전략 상한은 **둘 다** 유지한다 — 국면 상한은 Σ 손편집 초과·미설정 모드의 방어선이다(⛔ 하나로 합치지 마라).

### R4. `allocateCandidates` — 전략 몫 차감

1. 인자에 `strategyNewEntryCapKRW`(null 이면 미설정 모드) 추가.
2. 단기 매매 후보마다 기존 검사(보유 수 → 예산 이상 → 전체 잔액 `satLeft`) **뒤에**: 맵이 있으면 `stratLeft[c.strategyKey]`(없는 키 = 0) `< need` → 제외 · 사유 코드 **`STRATEGY_BUDGET`**(라벨 `'전략 비중 한도'` · `PLAN_SKIP_REASON` 의 `BUDGET_SHORT` 바로 뒤에 선언). 통과면 `satLeft`·`stratLeft` 둘 다 차감.
3. 축소 없음(현행 *"통째로 제외 · 비례 축소하지 않는다"* 그대로) · 입력 순서 = 우선순위 그대로 · 넘김(다음 전략 재배정) 없음.
4. 월간 보유 후보는 이 검사를 받지 않는다(BY 몫).

### R5. `apply-plan` 검증 (마지막 게이트)

1. `capitalPlan.strategyPctsMode`: 필드 **부재 = `'unset'`** 으로 본다(휴면 LLM 경로·옛 계획 호환). `'corrupt'` → **exit 1**(*"국면 전략 비중이 손상됐다 — GUI 전략 탭에서 고쳐라"*). 그 밖 값 → exit 1.
2. `'set'` 이면: `strategyPcts` 각 값 0~100 정수 · `strategyCapKRW[k] === floor(satBase × pct / 100)`(허용오차 없음 — 단일 값 · 같은 산식) · `strategyNewEntryCapKRW[k] === max(0, cap − held)`(`held` 는 스냅샷 신뢰 · `coreReservedByHoldings` 와 같은 규약) · 단기 매매 후보의 전략별 `budgetKRW` 합 `≤ strategyNewEntryCapKRW[k] + KRW_TOL`(합계라 `KRW_TOL`) · **맵에 없는 `strategyKey` 의 단기 매매 후보가 있으면 거부**.
3. ⛔ `caps.every(Number.isFinite)` 가드 앞에 두지 마라(`AC` 조항) — 전략 검증은 그 가드 뒤.
4. `trade-strategist.md`·ARCHITECTURE §4.2 표에 새 필드 행 추가(세 곳 규약 · LLM 경로 휴면이지만 문구가 거짓이 된다 — 휴면 경로는 필드 부재 = 미설정 모드로 통과).

### R6. GUI 저장 (`BY-2b` · `gui/main`)

1. 비중은 **매핑과 한 번에** 저장한다 — 전략 추가·삭제가 칸 수를 바꾸므로 따로 저장하면 중간 상태가 생긴다. `Mapping` 에 `<regime>_strategy_pcts?: Record<string, number>` 3필드 추가 · `validateMapping` 확장 · `writeMapping` 병합 그대로.
2. `validateMapping` 추가 규칙(국면마다 · 기존 검사 뒤 · 첫 실패 하나):
   - 필드 부재 → **부재로 저장**(미설정 유지 · 순서·전략만 바꾼 저장이 비중을 지어내지 않는다).
   - 있으면 plain object · 키 집합 **=** 그 국면 `_strategy_keys` 집합(초과·누락 둘 다 거부: *"`<국면>`: 전략 비중 칸이 전략 목록과 다릅니다"*) · 값 0~100 정수 · **Σ 값 === `exposure_pct`**(거부 문구: *"`<국면>`: 전략 비중 합(N) + 여유자금(M) = K — 합이 100 이 아닙니다"*).
3. ⛔ 저장 시 고치지 않는다(clamp·반올림·남는 % 를 여유자금으로 몰기 금지 — 사용자가 다이얼을 만지는 순간 값이 맞춰지는 것은 사용자 행위다 · BY R7-5 결).
4. 잠금: 데몬·브리핑 가동 중 409(`blockedNow` · 매핑 저장과 같음).
5. 렌더러 산식 사본 금지 — 빨강 판정은 main 검증 IPC 결과로(BY R5-5 결 · 기존 `strategies:capital-validate` 와 같은 방식의 매핑 검증 IPC 1개).

### R7. 다이얼 부품 파이 재디자인 (`BY-2b` 첫 커밋 · 판정 4·5)

1. 부품은 `Dial.tsx` **그대로 1벌**(파일명·API 유지 · ⛔ `PieDial.tsx` 같은 새 부품 금지 — 그러면 사본 2벌). API: `segments: { value, color, label }[]` · `onChange(values[])` · `title`. BY-2 를 위해 `label` 외 추가 prop 은 Q7 판정 범위에서만.
2. 그림: 부채꼴(`path` arc) · 칸 사이 틈은 **배경색 stroke**(테마 변수 · ⛔ `#fff` 리터럴 — 다크 테마에서 흰 줄이 된다).
3. **라벨 배치(판정 4′ · 결정론 · 세부는 Q7 ⓑ):** 라벨 문자열 `이름 N%`. 칸마다 **칸 안 우선** → 자리가 없으면 그 칸만 **바깥 지시선**.
   - "자리가 있다" 판정(권장): 칸 중앙각 방향 반지름 `r_l = 0.62R` 지점에 라벨 상자를 놓고, ① 칸 각도 `≥ θ_min`(권장 30° ≈ 8.3%) **그리고** ② 그 반지름의 호 길이 `r_l × θ(rad)` `≥` 라벨 폭(실측 `getComputedTextLength()` · 실측 전 첫 렌더는 문자 수 × 글꼴 크기 × 0.6 추정) + 여백 4px **그리고** ③ 상자 높이(글꼴 크기 × 1.2)가 `r_l` 위치의 칸 두께(`R − 0`, 파이는 꽉 찬 원이라 사실상 ①②가 결정)를 넘지 않을 것. 셋 중 하나라도 실패 → 바깥.
   - 칸 안 2줄(`이름` / `N%`) 허용 여부는 Q7 ⓑ — 권장: 1줄이 안 들어가면 2줄을 한 번 더 재고, 그래도 안 되면 바깥.
   - 바깥 라벨: 칸 중앙각에서 `R` → `1.15R` 꺾은선 → 수평 짧은 선 → 라벨. 좌/우 반원별로 y 순 정렬 후 **겹치면 아래로 민다**(최소 간격 = 글꼴 크기 × 1.2 · 같은 입력이면 같은 배치) · 밀린 결과가 다이얼 상자를 넘으면 그 반원의 라벨 전체를 위로 끌어올려 맞춘다(그래도 넘치면 viewBox 를 세로로 늘린다 — ⛔ 라벨을 숨기지 않는다).
   - 칸 안 글자 대비: 팔레트 색마다 3테마별 **전경색 짝 변수**(`--dial-1-ink` … `--dial-free-ink`)를 함께 정의하고 대비 4.5:1 이상(WCAG AA)을 테마 정의 시점에 확인한다 · 바깥 라벨은 일반 본문색.
4. 0% 칸: 부채꼴 없음 · 라벨은 다이얼 아래 목록에 `이름 0%` 로 남긴다(사라지면 *"그 전략이 있다"* 는 사실이 안 보인다).
4. 합 ≠ 100(손편집)·비정수: BY R7-5 표시 규칙 그대로(원값 · 남는 부분 빈 배경 · 비정수면 빈 원 · 빨강은 호출 화면).
5. 접근성·조작: Q7 판정. 권장 (A) = 현행 유지 — 시침 = **칸 경계선**(경계에 잡는 손잡이) · `role="slider"` 시침마다 · 키 6종 · 이웃 경계 넘기 금지 · 입력칸 양방향.
6. 색: Q7 판정. 권장 = 팔레트 변수 `--dial-1`…`--dial-6` + `--dial-free` 를 **세 테마(라이트·다크·엑셀) 모두에** 정의(`gui/renderer/src/shared/index.css` · 3테마 원문 소유자) · 칸 i 의 색 = `--dial-((i mod 6)+1)` · **여유자금 칸은 항상 `--dial-free`(중립 회색) · 다른 칸은 회색 계열 금지**.
7. BY 화면 적용: 칸 2 = `[월간 보유, 단기 매매]` 색은 팔레트 1·2(⚠️ 회색은 BY-2 의 여유자금 의미로 예약 — Q7 ⓒ) · 그 밖 BY R7(문구·잠금·빨강·저장) 무변경.

### R8. 전략 비중 다이얼 UI (`BY-2b` 둘째 커밋)

1. 자리: `국면별 단기 매매 매핑` 섹션의 **국면 카드 안**(새 탭·카드 금지 · BY R7-1 결). 우선순위 목록 아래.
2. 칸 = `[전략1, …, 전략N, 여유자금]`(12시부터 시계 방향 · 전략 순서 = 우선순위 배열 순서 · 여유자금은 **항상 마지막** · 판정 1 고정 칸).
3. 입력칸: 전략마다 1칸(정수 0~100) + 여유자금 칸. 여유자금 입력 = 기존 `노출 상한(%)` 입력을 **대체**하고 `exposure_pct = 100 − 여유자금` 으로 저장(같은 원천 · 라벨 `여유자금(%)` · 힌트 *"전략들이 쓰지 않는 단기 매매 몫입니다 · 노출 상한 = 100 − 이 값"*). ⚠️ 라벨에 `최대 종목 수`·`국면 상한` 부분문자열 금지(`G-Z11 ⓓ`).
4. 편집 동작(사용자 행위 · 조용한 보정 아님):
   - 전략 **추가** → 새 칸 0%(⚠️ 경고 줄 *"이 전략은 비중 0% — 신규 진입이 나가지 않습니다"*).
   - 전략 **삭제** → 그 칸의 % 가 여유자금으로 간다(돈을 다른 전략에 지어 주지 않는 방향).
   - 순서 변경 → 비중은 키를 따라간다(맵).
5. 표시 규칙(판독값 → 화면):
   - **미설정(맵 부재)** — Q4 판정. 권장 (A): 전략 1개면 `[전략 = exposure, 여유자금 = 100 − exposure]`(현행과 같은 숫자 · 빨강 없음) · 2개 이상이면 전략 칸을 **하나의 `공유(우선순위 순)` 칸**으로 그리고 안내 *"전략별 비중 미설정 — 활성 전략이 우선순위 순서로 노출 상한을 함께 씁니다. 다이얼을 조작하면 전략별로 나뉩니다."* · 조작하는 순간 전략 N칸으로 펼치되 **첫 칸에 공유분 전부 · 나머지 0**(사용자가 옮겨야 나뉜다 · 균등분할 금지).
   - 유효·합 100 → 정상.
   - 손상·키 불일치·합 ≠ 100 → 원값 + 해당 입력칸 빨강 + main 에러 문구 1줄 · 저장 거부.
   - 전략 0개(빈 배열) → 다이얼 대신 기존 `emptyRegimes` 경고만(⑤ 규칙 10 · ⛔ 칸을 지어내지 않는다).
6. 칸 경고(차단 아님 · Q5 (A)): 전략 칸의 금액 `satBase×pct/100` 이 그 전략 1종목 예산(`기준자산 × position_size_pct/100`)보다 작으면 *"이 비중으로는 1종목도 담지 못합니다(종목당 X%)"* — 화면 계산은 % 만으로(`pct × satellite_pct / 100 < position_size_pct` · 미설정 BY 이면 `satellite_pct = 100`) · 판정식은 main 1벌.

---

## 5. 불변식

- 손절 우선(§6.1) · 손절선 하향 금지 — 청산 경로 무접촉.
- **미설정 모드(맵 부재) = 현행 매매 동작**(R2 가 `core_pct = 0` 에서 같은 값임은 R2-1).
- 어느 층도 비중을 고치지 않는다(⛔ clamp·균등분할·기본값·`Number(v)||0`). 부재만 미설정으로 읽는다.
- 전략 상한·국면 노출 상한·종목당 20%(`AC`)·주문가능현금 — **전부 독립적으로 유지**(하나로 합치지 않는다).
- 데몬 무변경 · settings push PATCH 그대로(`Z-8`) · 새 컬럼은 컬럼 단위 생략.
- DOWNTREND 신규 진입 금지 · 빈 전략 배열 = 진입 정지(⑤ 규칙 10) 그대로.
- 다이얼 부품 1벌.

### 5.1 현행과 달라지는 지점

| # | 지점 | 언제 | 판단 |
|---|------|------|------|
| D1 | (Q1 (A)) `core_pct > 0` · `exposure < 100` 설치의 단기 매매 상한이 작아진다 | 배포 다음 2단계 | 조임 방향 · C1 로 해당 설치 유무 보고 |
| D2 | 사용자가 비중을 저장한 국면은 앞 전략이 풀을 다 못 쓴다(전략 칸만큼) · 남는 칸은 여유자금 | 첫 저장 이후 | 요청 그 자체 |
| D3 | (Q3 (A)) 기보유가 많은 전략은 그날 신규 예산이 줄거나 0 | 저장 이후 | 조임 방향 |
| D4 | 다이얼 디자인이 바뀐다(BY 화면 포함) | `BY-2b` 첫 커밋 | 판정 5 |
| D5 | 배포 첫날 08:00 동기화 settings 묶음 `unsyncable` 가능 — **로컬에 키가 있을 때만**(부재면 투영도 생략이라 무손실) | 원격 v29 인 첫 아침에 이미 비중을 저장한 설치 | 수용 · BY R2-4 와 같은 유형 |

### 5.2 수용된 잔여

- E1. 전략 예산이 바닥난 전략에 배정된 후보는 다음 전략으로 넘어가지 않고 빠진다(비범위 · 정원 소진과 같은 결).
- E2. 활성 키가 아닌 전략의 단기 매매 보유(다른 국면에서 산 종목)는 어느 칸에서도 차감되지 않는다 — 국면 노출 상한도 기보유를 차감하지 않으므로(F1) 여유자금 칸이 그만큼 실제로는 쓰여 있을 수 있다.

---

## 6. 미러 · 마이그레이션 (`BY-2a`)

1. `supabase/migrations/0030_settings_strategy_pcts.sql`(⚠️ 커밋 시점 최대+1): `alter table public.settings add column if not exists <regime>_strategy_pcts jsonb;` ×3 — **nullable · default 없음 · CHECK 없음**.
   - default 없음: `null` = 미설정이 정답이라 채울 값이 없다. PATCH(`Z-8`)라 INSERT 트리거 경로 없음.
   - CHECK 없음: DB 는 매매 판정 원천이 아니다(`AC`·BY R2 결) · `ADD CONSTRAINT` 가 기존 행 검사로 스키마 버전을 멈출 위험을 만들지 않는다.
2. `engine/mirror/map.mjs`: `STRATEGY_PCTS_SCHEMA_VERSION = 30` · `settingsRow` 는 `schemaVersion >= 30` **이고 로컬에 키가 있을 때만** 싣는다. 부재 → **생략**(⛔ `null` 로 싣지 마라 — 로컬 부재와 투영 `null` 이 합집합 비교에서 갈린다) · plain object 아님 → 생략 + 로그 1줄(*"표시 축 · 매매 무관 · GUI 전략 탭에서 고치면 해소"*) · plain object 면 **값 검사 없이 그대로**(DB 가 받는가 = jsonb 는 받는다 · 정책 거부는 `apply-plan` · 그래야 왕복 무손실).
3. 동기화 pull(원격 → 로컬): 원격 `null` 은 로컬 **부재**로 쓴다(키를 만들지 않는다). `engine/sync/*` 코드 변경 0 이 기대값이고, 아니면 최소 수정 — 게이트 `G-BY2-9` 가 판정한다.
4. ⛔ `VITE_APP_MIN_SCHEMA_VERSION` 올리지 마라 · ⛔ `pushSettings` upsert 금지 · `test-supabase-mirror` 스텁에 jsonb 컬럼 반영.

---

## 7. 토큰 · 비용 영향 (제0원칙)

- **LLM: +0회/일**(룰·설정·UI).
- **KIS: +0** — 기보유 원가는 파일 판독 · 전략 예산은 기존 시세 루프 뒤 판정이라 호출 수 불변(비중이 작으면 `STRATEGY_BUDGET` 제외가 늘 뿐 · 시세 조회 수는 빈 슬롯이 이미 정한다).
- **Supabase:** `settings` 1행에 jsonb 3컬럼 — 비용 0. 제0원칙 승인 대상 아님.

---

## 8. 배정 · 커밋 분할

| 커밋 | 작업 | 담당 |
|------|------|------|
| **`BY-2a`**(리스크 · 먼저) | R1 `loadSettings` 3분기 · R2 분모(Q1) + `apply-plan` 같은 식 · R3 `computeCapitalPlan` 스냅샷 · 원가 차감 · R4 `allocateCandidates`·`PLAN_SKIP_REASON` · R5 `apply-plan` · §6 마이그레이션·`settingsRow`·스키마 상수 · ARCHITECTURE §4.2 표·`capitalPlan` 예시 · `trade-strategist.md` · 기존 게이트 픽스처 갱신 · `G-BY2-1~10` · `CLAUDE.md` 재발 방지 1줄(아래) | `trading-engineer` |
| | 리뷰(차단 등급 전부 · 특히 `money:` `guess:` `order:`) | `code-reviewer` |
| **`BY-2b-1`**(UI · 동작 무변경) | R7 `Dial.tsx` 파이 재디자인 · 팔레트 변수 3테마 · BY 자금 배분 섹션 색 교체 · `G-BY15` 갱신 · `G-BY2-11` | `dashboard-designer` |
| **`BY-2b-2`** | R6 `validateMapping`·타입·검증 IPC·preload | `trading-engineer` |
| | R8 국면 카드 다이얼·입력칸·표시 규칙 · `G-BY2-12~14` · `build:renderer`·`build:main` 통과 | `dashboard-designer` |
| | 리뷰(`BY-2b-1`·`BY-2b-2` 각각) | `code-reviewer` |
| 사용자 요청 시 | 커밋·배포(두 PC 같은 날) | `git-release-manager` |

**`CLAUDE.md` 재발 방지 1줄(`BY-2a` 커밋에 포함):**
`⛔ 국면 전략 비중(<regime>_strategy_pcts) 부재를 값으로 채우지 마라(시딩·균등분할·기본값 금지 — 부재 = 미설정 = 우선순위 공유 풀) · 배열에 있고 맵에 없는 전략은 상한 0 · 전략 상한과 국면 노출 상한을 하나로 합치지 마라 · 판정은 allocateCandidates 1곳 + apply-plan 마지막 게이트 · 데몬은 예산을 보지 않는다 (BY-2).`

**착수 실측(구현 전):** ① C1 · ② `supabase/migrations/` 최대 번호 · ③ `G-BY2-9` 의 동기화 왕복을 먼저 돌려 `engine/sync` 수정 필요 여부 확정 · ④ `test-gate` 에서 `regimeSatelliteCapKRW` 를 `min(sat, base×e)` 로 단언한 픽스처 목록(Q1 (A) 시 같은 커밋에서 갱신 · ⛔ 약화 금지 — core 0 픽스처는 값 불변이어야 한다).

---

## 9. 사용자 판정 질문 (권장안 ★)

**Q1. 여유자금 칸의 원천 — ⓐ**
- ★ **(A) `100 − exposure_pct` 를 재사용하고, `exposure_pct` 의 분모를 기준자산 → 단기 매매 몫으로 바꾼다(R2).** 새 원천 0 · `core_pct = 0`(현재 대부분)이면 값 불변 · 다르면 **조임만** · 다이얼이 *"단기 매매 몫 안"*(판정 2)을 거짓 없이 그린다.
- (B) `exposure_pct` 는 기준자산 분모 그대로 두고 다이얼만 단기 매매 몫으로 그린다 — 월간 보유를 켜면 여유자금 칸이 **실제와 다른 숫자**가 된다(예: 월간 30 · 노출 70 → 실제 상한 min(70%, 70%) = 단기 몫 100%인데 다이얼은 여유자금 30%).
- (C) 여유자금용 새 키 — 노출 상한과 두 원천이 겹친다. 비권장.

**Q2. 전략 칸의 의미 — ⓑ**
- ★ **(A) 전략별 예산 상한**(R3·R4) — 돈을 묶는 축이라 보수적 · 판정 1곳 · 마지막 게이트가 검증 가능.
- (B) 배정 가중치(후보를 비율로 섞어 배정) — 돈을 묶지 않아 여유자금 칸이 거짓이 되고, 가중 배정은 결정론이지만 설명이 어렵다.
- (A′) (A) + 예산이 바닥난 전략의 후보를 다음 전략으로 넘김 — 요청되지 않음 · 후속 후보로만.

**Q3. 전략 칸이 기보유를 차감하는가**
- ★ **(A) 원가(`qty × avgPrice`) 차감 · 전략 칸에만**(R3-3) — *"이 전략 30%"* 가 보유를 포함한 비중이 된다 · KIS 0 · 미설정 모드 동작 불변.
- (B) 차감 없음 — 현행 노출 상한과 같은 *"그날 신규 예산"* 축. 연일 진입이면 한 전략이 칸의 몇 배를 쥘 수 있다.
- (C) (A) + 국면 노출 상한도 차감(F1 해소) — 미설정 사용자 동작까지 바뀐다(조임). 별도 후보 권장.

**Q4. 미설정(기존 설치 · 맵 부재) 표시** — ★ (A) R8-5(1개면 현행 숫자 그대로 · 2개 이상은 `공유` 1칸 · 빨강 없음 · 조작 시 첫 칸에 몰아 펼침) / (B) 열자마자 균등분할 표시 — 저장 전이라도 사용자가 고르지 않은 숫자가 사실처럼 보인다. 비권장.

**Q5. ⓒ `position_size_pct`·종목당 20% 와의 관계** — ★ (A) 전략 칸 0% 와 *"1종목도 못 담는 비중"* 은 **저장 허용 + 경고**(조임 방향이라 차단 사유가 아니다 · 0% 는 그 전략 일시 정지로 쓸 수 있다) · 종목당 20%(`AC`)는 계좌 분모 그대로 **무변경**(전략 칸은 합계 상한이고 종목당 상한이 아니다) / (B) 둘 다 저장 거부.

**Q6. 웹** — ★ (A) 변경 없음(BY 와 같은 결 · 웹은 GUI 의 부분집합) / (B) 운용 원칙 카드에 국면별 전략 비중을 읽기 전용으로 표시(웹·GUI 두 트리 · `0030` 컬럼 판독).

**Q7. 파이 다이얼 세부 (판정 4·5 의 남은 것)**
- ⓐ 조작 — ★ 유지: 칸 **경계**를 끌어 옮긴다(경계 손잡이 = 시침) · 입력칸 양방향 · 키보드 6키 · 경계마다 `role="slider"`(BY 판정 2 의 접근성은 파이에서도 산다).
- ⓑ 라벨 (판정 4′ 의 남은 것) — ★ `이름 N%`(% 표기 · 예시 이미지의 맨 숫자 대신) · **"자리가 없다" 기준** = R7-3 의 3조건(칸 각도 ≥ 30° · 호 길이 ≥ 실측 라벨 폭 + 여백 · 높이) 중 하나라도 실패(대안: 각도 임계 하나만 — 단순하지만 긴 전략 이름이 칸을 넘친다) · 칸 안 2줄 재시도 ★ 허용 · **칸 안 글자 대비** ★ 색마다 3테마별 전경색 짝 변수 + AA 4.5:1 · **바깥 라벨끼리 겹침** ★ 좌/우 반원별 세로 정렬 후 아래로 밀기(결정론 · 숨김 금지) · 0% 칸은 원판 밖 목록에만.
- ⓒ 색 — ★ 팔레트 6색 + 중립 회색 1색을 3테마 각각 정의 · **회색은 여유자금 전용** → BY 화면의 `단기 매매` 는 회색이 아니라 팔레트 색(BY 판정 2 의 *회색 = 단기 매매* 를 뒤집는 것 — 판정 5 가 디자인 대체를 허용했으나 색 의미는 확인 필요). 대안: BY 화면은 빨강·회색 유지.
- ⓓ 틈 — ★ 배경색 테마 변수의 stroke(다크 테마에서 흰 줄이 아니라 배경색).

**Q8. BY 다이얼 재디자인 단계** — ★ (A) **`BY-2b` 의 첫 커밋(`BY-2b-1`)으로 분리** — 동작 무변경 UI 교체라 엔진(`BY-2a`)과 독립이고, BY 화면에서 파이를 먼저 검증한 뒤 N칸 화면(`BY-2b-2`)이 얹힌다(리뷰가 *"디자인 변경"* 과 *"새 자금 축 UI"* 를 따로 본다) / (B) `BY-2a` 보다 먼저 독립 커밋(엔진 판정 대기와 무관하게 바로 착수 가능) / (C) `BY-2b` 한 커밋.

---

## 10. 게이트 초안 (`G-BY2-*` · ⛔ 판정은 exit code 로만 · 역주입으로 실제로 잡는지 확인)

**BY-2a**
- **G-BY2-1** `loadSettings` 3분기 — 부재 → `undefined` 유지(물질화 0) · 유효 맵 그대로 · `[]`·`"x"`·`{a:"30"}`·`{a:30.5}`·`{a:101}` → 원값 + stderr. 시딩 후 파일에 키 0건. 역주입: `SETTINGS_BASE` 에 `{}` 추가 → 빨강.
- **G-BY2-2** `computeCapitalPlan` 분모(Q1) — ⓐ unset · base 1e7 · e 70 → cap 7e6(현행과 같음) ⓑ 0/100 · e 70 → 7e6 ⓒ 30/70 · e 50 → `floor(7e6×0.5)=3.5e6`(현행식이면 5e6) ⓓ 소스: `apply-plan` 의 `expSatCap` 이 같은 식. 역주입: `min(sat, base×e)` 복원 → ⓒ 빨강.
- **G-BY2-3** 전략 스냅샷 — 맵 `{A:40,B:30}` · e 70 · sat 1e7 · 보유 A 원가 1.5e6 → cap `{A:4e6,B:3e6}` · newCap `{A:2.5e6,B:3e6}` · 활성 키 C 가 맵에 없음 → `C:0` 명시 · 손상 맵 → mode `corrupt` + 원값 · A 보유 중 `avgPrice` NaN → `A` newCap 0. 역주입: 보유 차감 제거 → 빨강.
- **G-BY2-4** `allocateCandidates` — `[A 3e6, A 2e6, B 2e6]` · newCap `{A:4e6,B:3e6}` · satLeft 충분 → A1·B 채택 · A2 `STRATEGY_BUDGET` 1 · 맵 null → 3건 채택(현행) · 맵 없는 키 후보 → 제외. 역주입: 전략 차감 제거 → 빨강.
- **G-BY2-5** 손상 맵 날 `build-plan`(`STOCK_ROOT` 임시) → 단기 매매 시세 조회 0 · 스냅샷 `corrupt`.
- **G-BY2-6** `apply-plan`(⚠️ `STOCK_ROOT` 임시) — ⓐ set · 합 ≤ newCap 통과 ⓑ 전략 합 초과 exit 1 ⓒ `corrupt` exit 1 ⓓ 필드 부재 통과(LLM 호환) ⓔ cap 산식 불일치 exit 1 ⓕ 맵 없는 키 후보 exit 1 ⓖ 전략 검증이 `caps.every` 가드 뒤(소스 순서 grep).
- **G-BY2-7** 마이그레이션 — 번호 = `STRATEGY_PCTS_SCHEMA_VERSION` · `jsonb` 3컬럼 · `default`·`check`·`not null` 0건.
- **G-BY2-8** `settingsRow` — v29 키 없음 · v30 부재 → 키 없음(⛔ null 아님) · 맵 → 그대로 · `[]`·`"x"` → 그 컬럼만 생략 + 로그 · 다른 컬럼 생존.
- **G-BY2-9** ★ 동기화 왕복 — ⓐ 로컬 부재 + 원격 null → `planConfig` status `ok` ⓑ 로컬 맵 + 원격 같은 맵 → `ok` ⓒ 원격 맵 pull → 로컬 맵 · 원격 null pull → 로컬 키 없음. 역주입: `settingsRow` 가 부재를 `null` 로 실음 → ⓐ 빨강.
- **G-BY2-10** 데몬 무변경 — `engine/daemon.mjs`·`engine/risk.mjs` 에 `strategy_pcts`·`strategyCap` 0건.

**BY-2b** (`gui/dist/main` 산출물 — `build:main` 선행)
- **G-BY2-11** 다이얼 1벌 — `gui/renderer/src` 전역 `role="slider"` 가 `Dial.tsx` 에만 · `Dial` import 가 `StrategiesView` 에 2용도 · `Dial.tsx` 에 `#fff`·`white` 리터럴 0건 · 3테마 각각 `--dial-free` 정의. (`G-BY15` 갱신)
- **G-BY2-12** `validateMapping` — 부재 저장 시 파일에 키 0건 · 키 불일치·합 ≠ exposure·`30.5` 거부 · 거부 시 파일 무변경 · 성공 시 `core_pct`·`core_max_positions` 보존.
- **G-BY2-13** 렌더러 부재 안전 — 맵 부재·`null`·손상 settings 로 `StrategiesView` 렌더가 던지지 않는다(④ *for…of undefined* 크래시 결 · START 경로 보호).
- **G-BY2-14** 문구 — 국면 카드에 `여유자금(%)` 3건 · `노출 상한(%)` 입력 라벨 0건 · `G-Z11 ⓓ` 그대로 초록.

---

## 11. 검증 방법

1. `node scripts/test-gate.mjs`(신규 `G-BY2-*` · 갱신 `G-BY15` 전부 ✅ · 역주입 각 1회 exit code) · `node scripts/test-supabase-mirror.mjs` — 명령줄은 [`COMMANDS.md`](COMMANDS.md).
2. `STOCK_ROOT=<임시> node --env-file=.env scripts/build-plan.mjs --candidates <픽스처> --dry-run` — 맵 부재 settings 와 BY-2 이전 빌드의 `capitalPlan` 숫자 동일(신규 필드 제외) · 맵 `{A:40,B:30}` 으로 `STRATEGY_BUDGET` 사유 집계.
3. `node engine/daemon.mjs --dry-run` 장외 부팅 — 미러 push 에 `_strategy_pcts` **0건**(부재) · 마이그레이션 `0030` 적용 로그.
4. GUI(빌드 2종 → 기존 Electron 종료 → 재실행): BY 자금 배분이 파이로 그려지고 BY 판정 동작 전부 동일 · 국면 카드 미설정 표시(Q4) · 전략 추가 시 0% 칸 + 경고 · 삭제 시 여유자금 증가 · 합 ≠ 100 빨강·저장 거부 · 키보드만으로 경계 이동 · 3테마 색 구분.

**실측 대장 행 초안(커밋 시 🔬 에 추가):** `BY-2a` — 새 빌드 첫 부팅 뒤 원격 v30 · 다음 1단계 동기화 settings 묶음 `ok` · 비중 저장 다음 2단계 계획의 `strategyNewEntryCapKRW` 가 설정과 일치.

> 투자 자문 아님. 모의투자 성과는 실거래를 보장하지 않는다.
