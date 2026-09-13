# 후보 AC — `position_size_pct` 상한 스펙

> **상태:** **구현·리뷰 완료 · 커밋 대기** (기획 1회차 → 구현 1회차 → 리뷰 1회차 차단 1건 해소 · 2026-09-13)
> **크기:** S · **⚠️ 리스크 로직**(`money:`) · **LLM 호출 증감 0**
> **출처:** [`docs/WORK-NEXT-backlog.md`](WORK-NEXT-backlog.md) §후보 AC
> **면책:** 이 문서는 시스템 설계 문서이며 투자 자문이 아니다.

---

## 1. 목적

**종목당 비중(`position_size_pct`)에 상한 20%를 건다 — 입력 시점(GUI)과 마지막 게이트(`apply-plan`) 두 곳에서 거부하고, 어디서도 값을 고치지 않는다.**

---

## 2. 판정 — 만들 것인가 (ponytail 사다리 1번)

**만든다.** 근거는 아래 셋이고, 후보 AA(착수하지 않음으로 닫힘)와 갈리는 지점이 2번이다.

1. **오늘 자금 손실은 0이다.** 실사용 값은 전부 안전하다 — `state/strategies.json` 15/10/8/0 · `seed-strategies.mjs` ⑤ 8전략 8~12 · 코어 0. **예방적 조치다.**
2. **그런데 상한이 없는 축은 *구조적으로* 열려 있다.** `position_size_pct = 100` 인 전략 하나면 `allocateCandidates` 의 첫 후보가 기준자산 전액을 먹고 나머지는 전부 skip 된다. 포트폴리오 상한(`regimeSatelliteCapKRW`)은 미설정 모드에서 `satelliteBudgetKRW === baseEquityKRW` 이고 `exposure_pct` 기본이 100 이라 **아무것도 자르지 않는다.** 후보 AA 는 *"1억 계좌에서는 구조적으로 0건"* 이라는 **실측 하한**이 있었지만, 이 축에는 그런 하한이 없다 — GUI 입력칸 하나가 유일한 관문이고 그 칸은 `0 이상`만 본다.
3. **고침이 3줄짜리다.** 기존 `validateStrategy` 의 범위 거부 5건 옆에 1건, 기존 `validateCapitalBucket` 의 상한 비교 4건 옆에 1건. 새 모듈·새 추상화·새 설정 플래그가 0이다.

> **만들지 않는 판정이 더 나았을 가능성**을 따져봤다: *"상한은 `max_positions`·`exposure_pct` 가 간접적으로 조이니 충분하다."* → **거짓이다.** `max_positions = 1` + `position_size_pct = 100` 은 두 축 모두를 만족하면서 전액 집중이다. 간접 조임은 **분산의 하한을 보장하지 않는다.**

---

## 3. 상한값 — 20%

| 후보값 | 판정 | 근거 |
|--------|------|------|
| 15 | ✗ | 출하된 최댓값(`decide-regime.mjs:49` UPTREND `positionSizePct: 15`)과 **같다.** 여유가 0이라 기존 값이 경계에 딱 붙고, 국면 기본값이 한 칸이라도 움직이면 그날로 상한이 깨진다 |
| **20** | **채택** | ① 출하된 모든 값(⑤ 8~12 · 국면 8~15 · 코어 0)보다 **엄격히 크다** → 기존 설치·시딩에 동작 변화 0 <br> ② `max_positions` 최댓값 5(UPTREND) × 20% = **정확히 100%** → 두 축이 서로 모순되지 않는다. 사용자가 둘 다 최대로 두어도 기준자산을 넘기는 조합이 되지 않는다 <br> ③ 전액 노출 시 **최소 5종목**의 분산을 보장한다 — 출하된 UPTREND 설정이 암묵적으로 뜻하는 분산 수준 그대로다 |
| 25 이상 | ✗ | 4종목 이하 집중을 허용한다. 그 영역은 국면 노출 상한(`exposure_pct`)이 다루는 축이지 종목당 비중이 다룰 축이 아니다 |

**보조 규칙 2건:**

- **하한은 그대로 0 이다.** 코어 전략(`core-monthly-factor`)이 `position_size_pct = 0` 이고 이 필드를 쓰지 않는다(§6).
- **정수를 요구하지 않는다.** 현행 어느 층도 정수를 요구하지 않고(`validateStrategy` 는 `Number.isFinite`, DB 는 `numeric`), 12.5 같은 값은 정당하다. **정수 강제는 이 스펙의 축이 아니다** — 얹으면 기존 소수 설정을 가진 사용자의 계획이 이유 없이 거부된다.

---

## 4. 어느 층에 거는가 — 판정

### 4.1 만드는 것 (2층)

| 층 | 파일 | 동작 | 왜 필요한가 |
|----|------|------|-------------|
| **입력 차단** | `gui/main/strategyFile.ts::validateStrategy` | 저장 **거부** + 사유 문자열 | GUI 는 전략 편집의 **유일한 정상 경로**다(2026-08-18 확정). 여기서 막으면 사용자는 **고칠 수 있는 시점에** 이유를 본다. 08:30 에 계획이 거부되고 나서 아는 것과 다르다 |
| **마지막 게이트** | `scripts/apply-plan.mjs::validateCapitalBucket` | 계획 **전체** exit 1 | GUI 가 유일한 *정상* 경로이지 유일한 경로가 아니다 — **`state/strategies.json` 손편집**과 **LLM 경로(`trade-strategist`)**가 남는다. 2026-08-26 의 `maxPrice` 사례가 정확히 이 지점이었다(*"build-plan 이 100% 채운다"* 는 룰 경로에서만 참이었다) |

**이중 방어의 근거:** 두 층이 **서로 다른 입력원**을 막는다(사용자 타이핑 / 파일·LLM). 같은 입력을 두 번 거르는 중복이 아니다.

### 4.2 만들지 않는 것

| 안 만드는 것 | 근거 |
|--------------|------|
| **DB CHECK `<= 20` (마이그레이션 0019)** | 아래 §4.3 |
| **`build-plan::planCandidate` 의 후보 단위 기각** | §5.2 |
| **렌더러 `parseDraft`(88~140줄)의 범위 검사** | 현행 분업이 *"렌더러는 형(型)·main 은 범위"* 다(`stop_loss_pct` 부호 검사도 main 에만 있다). 렌더러에 넣으면 상한 숫자의 사본이 **3벌**이 된다. 렌더러는 **힌트 문자열만** 고친다 |
| **`ensureLocalSeed`·`loadSettings` 의 백필·승계·clamp** | §5.3 |
| **상한을 조절하는 설정 플래그** | 켜고 끌 수 있는 상한은 상한이 아니다. 요청되지 않았다 |

### 4.3 ⚠️ DB CHECK 를 걸지 않는 판정 (요청된 축)

`ALTER TABLE ... ADD CONSTRAINT` 는 **기존 행을 전부 검사한다.** 이 리포에서 그 실패는 다음 경로를 탄다:

1. `strategies` 테이블 값은 **데몬이 밀어 넣은 미러 사본**이다(`engine/mirror/map.mjs:300`). 손편집된 `position_size_pct: 100` 이 이미 밀려 있는 설치가 있을 수 있다.
2. 마이그레이션은 **데몬이 자동 적용**한다(`engine/mirror/schema.mjs`). 0019 가 기존 행에 걸려 실패하면 그 설치는 **스키마 버전이 영구히 멈춘다** — 이후 모든 마이그레이션이 뒤에 막힌다.
3. `NOT VALID` 로 우회할 수는 있으나, 그러면 **기존 행을 검사하지 않는 CHECK** 다 = 이번 축에서 얻는 것이 0이다.

그리고 결정적으로 — **DB 는 매매 판정의 원천이 아니다.** 미러는 **push 전용**이고 엔진은 `state/strategies.json` 만 읽는다. DB CHECK 가 막는 대상은 *"웹 화면에 100% 가 표시되는 것"* 뿐인데, 막으면 그 push 가 실패하고(미러 실패는 tick 에 던지지 않는다 = 조용하다) **웹이 옛 값에서 멈춘다.** 진단 가능성이 오히려 나빠진다.

**→ 마이그레이션 0019 를 만들지 않는다. `0006_strategies_and_settings.sql:46` 의 `check (position_size_pct >= 0)` 은 그대로 둔다.**

---

## 5. 규칙 (결정론적 서술)

### 5.1 상수

1. 상한값은 **20** 이다. 두 곳에 리터럴로 둔다 — 공유 모듈을 새로 만들지 않는다(숫자 하나를 위한 모듈은 ponytail 사다리 1번에서 걸린다). **드리프트는 `G-AC2` 가 잰다.**
   - `gui/main/strategyFile.ts` — `export const MAX_POSITION_SIZE_PCT = 20`
   - `scripts/apply-plan.mjs` — `const MAX_POSITION_SIZE_PCT = 20` (`KRW_TOL` 선언 근처)

### 5.2 `apply-plan` — 마지막 게이트

2. `validateCapitalBucket` 안에서, **`caps.every(Number.isFinite)` 가드를 통과한 뒤**(= `baseEquityKRW` 가 유한함이 보장된 뒤) 후보별로 검사한다. ⛔ **`validateCapitalPlan` 이 먼저 돌 것을 전제하지 마라** — 같은 함수의 기존 주석이 *"두 함수의 실행 순서에 안전을 의존시키지 않는다"* 로 못 박아 뒀다.
3. 상한: `perNameCapKRW = Math.floor(baseEquityKRW * MAX_POSITION_SIZE_PCT / 100)`
4. 판정: 후보 `c` 에 대해 `Number(c.budgetKRW) > perNameCapKRW` 이면 → `push(\`candidates[i].budgetKRW\`, ...)`. 메시지에 **후보 인덱스·티커·예산·상한·상한%**가 전부 들어간다(stderr = GUI 화면. ⚠️ **카톡 본문에는 실리지 않는다** — `premarket.mjs:74` 가 `사유:` 에 싣는 것은 `종료 코드 1` 뿐이다).
   - ⚠️ **`KRW_TOL` 을 붙이지 않는다 (1회차 구현·리뷰 확정).** 이웃 3개 검사는 floor 된 값들의 **합계**라 1원 오차가 자연스럽지만, 이쪽은 **단일 값을 같은 산식의 상한과 잰다** — `budgetKRW`(`build-plan.mjs:316`)도 상한도 `floor(baseEquityKRW × pct / 100)` 이라 비중이 정확히 20 이면 같은 값이 나온다. 근거 없는 허용오차는 상한을 1원 올릴 뿐이다. 코드에 이 비대칭의 근거 주석을 단다.
5. **`capitalBucket` 을 가리지 않는다 — 코어도 함께 본다.** 오늘 동작 변화는 0이다(§6). 코어 산식(`floor(coreBudgetKRW / TOP_N)`, `TOP_N = 10`)이 깨지는 날 공짜로 잡힌다.
6. 위반은 **계획 전체 exit 1** 이고 `state/plan-<오늘>.json` 은 저장되지 않는다. ⛔ **후보만 빼고 나머지를 통과시키지 마라** — `apply-plan` 에는 후보 단위 제외 경로가 없고, 만들면 *"검증기가 계획을 재작성한다"* (`apply-plan.mjs:240` 주석이 금지한 것)가 된다.
7. **현금 스케일다운(`apply-plan.mjs:716`)과의 순서를 바꾸지 마라.** 검증이 먼저이고 스케일다운은 `errors.length === 0` 이후다. 스케일다운은 예산을 **줄이기만** 하므로 재검사가 필요 없다.

> **`build-plan::planCandidate` 에 후보 단위 기각을 넣지 않는 근거.** 넣으면 상한 리터럴이 3벌이 되고, **같은 위반에 두 가지 결과**(후보 조용히 탈락 / 계획 전체 거부)가 생긴다. 그리고 조용한 탈락은 사용자에게 나쁘다 — 위반은 *시장 상황*이 아니라 *설정 오류*이고, 설정 오류는 **본인이 고쳐야 사라진다.** 계획 전체 거부는 이미 충분히 시끄럽다: `premarket.mjs:212` 가 **카톡 1건**을 보내고 문구가 *"오늘 계획은 만들어지지 않았습니다(신규 진입 0). 보유 종목 손절 감시는 영향받지 않습니다."* 다 — 손절은 계속 돌고 사용자는 그날 아침에 안다. 운영규칙 1 과 같은 결이다.

### 5.3 GUI — 입력 차단

8. `validateStrategy`(`gui/main/strategyFile.ts:190`)의 판정을 넓힌다: `position_size_pct` 가 `0` 미만 **또는** `MAX_POSITION_SIZE_PCT` 초과면 `{ ok: false, error }`. 사유 문자열에 **상한값과 이유**를 담는다(예: 한 종목에 자산이 집중된다 / 최소 분산).
9. 거부는 **저장하지 않는 것**이지 **고치는 것이 아니다.** ⛔ clamp 금지 · ⛔ 기본값 복귀 금지.
10. 렌더러 힌트(`gui/renderer/src/components/StrategiesView.tsx:833`)의 `'0 이상'` 을 상한이 보이는 문구로 고친다. **표시만 고친다** — `parseDraft` 는 손대지 않는다(§4.2).

### 5.4 ⚠️ 읽기 경로는 0줄 고친다 (요청된 명시적 판정)

11. **`engine/state.mjs::loadSettings`·`strategyToParams`·`scripts/seed-strategies.mjs::ensureLocalSeed` 를 건드리지 않는다.**

CLAUDE.md 조항 — *"부재는 승계하되 손상은 고치지 말고 마지막 게이트가 거부하게 둔다"* — 의 **어느 쪽인지 명시한다:**

| 축 | 판정 | 근거 |
|----|------|------|
| **부재 승계** | **해당 없음** | `position_size_pct` 는 전략 행의 **필수 숫자 필드**다(`STRATEGY_NUMBER_FIELDS`). `max_positions`·`exposure_pct` 처럼 *"④ 가 나중에 추가해서 옛 파일에 없을 수 있는 키"* 가 아니다. **`intOrKeep` 같은 승계 함수를 이 필드에 붙이지 마라** — 기본값이 생기는 순간 그 기본값이 가장 느슨한 값이 될 위험이 열린다 |
| **손상 유지** | **채택** | 읽기 경로는 100 을 100 인 채로 읽고 `budgetKRW` 를 그대로 만든다. 그것을 **`apply-plan` 이 거부한다.** 중간에서 20 으로 접으면 *"사용자가 넣지 않은 값으로 매매가 나간다"* 가 되고, 이 리포가 ④ 에서 두 번 뒤집으며 값을 치른 바로 그 결함이다 |
| **입력 거부** | **채택 · 위 두 축과 다른 축이다** | `validateStrategy` 는 **아직 기록되지 않은 값**을 받지 않는 것이다. 이미 `stop_loss_pct >= 0`·`take_profit_1_pct <= 0`·`max_positions` 비정수·DOWNTREND·tp2 누락 **5건을 같은 방식으로 거부하고 있다.** 조항이 금지하는 것은 *기록된 값의 조용한 변환*이지 *새 입력의 거부*가 아니다 |

12. **`ensureLocalSeed` 백필도 필요 없다.** 이 스펙은 **로컬 SSOT 의 키 집합을 바꾸지 않는다**(값 범위만 좁힌다). CLAUDE.md 의 *"키 집합을 바꾸는 스펙은 백필을 같은 배정표에 함께 요구한다"* 조항에 **해당하지 않는다** — 해당한다고 읽고 시딩에 손대면 ⑤ 규칙 10·11(리뷰가 두 번 차단한 축)을 건드리게 된다.

---

## 6. 코어 전략은 걸리지 않는다 (요청된 확인)

두 축 모두에서 확인했다.

| 층 | 코어의 값 | 판정 |
|----|-----------|------|
| GUI `validateStrategy` | `core-monthly-factor` 의 `position_size_pct = 0` (`seed-strategies.mjs:43`) | `0 ≤ 0 ≤ 20` → **통과**. 기존 게이트 `G-N23` 의 `validateStrategy({...SEED_STRATEGIES['core-monthly-factor']}).ok === true` 단언이 그대로 유지된다 |
| `apply-plan` 후보 검사 | 코어 후보 예산은 `perName = Math.floor(coreBudgetKRW / TOP_N)` (`build-plan.mjs:1104` · `TOP_N = 10`). `coreBudgetKRW = floor(base × corePct/100)` 이고 `corePct` 는 `intIn(0,100)` 으로 잠겨 있다 → **`perName ≤ base × 10%`** | 상한 20% 아래로 **구조적으로** 들어간다. 미설정 모드에서는 `coreBudgetKRW = 0` 이라 후보가 `allocateCandidates` 에서 이미 제외된다 |

**→ 코어 경로의 동작 변화 0건.** 그럼에도 §5.2-5 에서 버킷을 가리지 않는 이유는, `TOP_N` 이나 `corePct` 검증이 바뀌는 날 공짜로 잡히게 두기 위해서다.

---

## 7. 불변식

1. **어느 층도 값을 고치지 않는다.** clamp·기본값 복귀·`Number(v) || 0` 세탁 전부 금지. 허용되는 동작은 **거부** 둘뿐이다(저장 거부 / 계획 거부).
2. **상한값 사본은 정확히 2벌**(`strategyFile.ts`·`apply-plan.mjs`) + **표시 문자열 1건**(`StrategiesView.tsx`). 세 곳의 숫자가 같다(`G-AC2`).
3. **`position_size_pct = 0` 은 언제나 유효하다** — 코어 전략이 그 값이다.
4. 상한 판정은 **`baseEquityKRW` 기준**이다. `satelliteBudgetKRW` 기준으로 바꾸지 마라 — `budgetKRW` 의 정의(`build-plan.mjs:316`)가 기준자산 백분율이고, 분모가 갈리면 같은 설정이 모드에 따라 다르게 판정된다.
5. **손절·익절 판정 순서(§6.1)에 손대지 않는다.** 이 스펙은 진입 예산 축이다.
6. 마이그레이션 없음 — 최신 번호는 **0018** 로 유지된다.

---

## 8. 변경 대상

| 파일 | 변경 | 비고 |
|------|------|------|
| `scripts/apply-plan.mjs` | 상수 1 + `validateCapitalBucket` 에 후보별 상한 검사 | ⚠️ `money:` |
| `gui/main/strategyFile.ts` | `MAX_POSITION_SIZE_PCT` export + `:190` 판정 확장 | |
| `gui/renderer/src/components/StrategiesView.tsx` | `:833` 힌트 문자열 1건 | 표시만 |
| `.claude/agents/trade-strategist.md` | `:34` 예산 규칙에 상한 1문장 추가 | **트랙 재개가 아니다** — 휴면 경로가 재개일에 거부당하는 계획을 만들지 않게 하는 문서 동기화다(2026-08-26 `maxPrice` 교훈) |
| `docs/ARCHITECTURE.md` | §4.1 국면 파라미터 표 아래에 상한 1문장 | SSOT 기록 |
| `scripts/test-gate.mjs` | 게이트 **5건** 추가 + 기존 `G-11`·`G-N9`·`G-N9f` 픽스처 교체 (432 → **437**) | §9 · §9.1 |
| `docs/WORK-NEXT-backlog.md` | §후보 AC · 178줄 표 행을 종결로 | 커밋 단계 |

**마이그레이션 필요 없음** (§4.3) · **`state/` 스키마 변경 없음** · **기존 `state/strategies.json` 무접촉**(현재 값 15/10/8/0 이 전부 상한 아래).

---

## 9. `test-gate` 설계 (+5 · 432 → **437**)

> ⚠️ **1회차 구현에서 5건이 됐다** — `G-AC1` 을 셋으로 갈랐다(본체 / 코어 무영향 `G-AC1b` / **분모가 `baseEquityKRW` 인지** `G-AC1c` = 불변식 4). 아래 표의 4케이스는 그 셋에 나뉘어 들어갔다.

> 규약: **소스 grep 과 값 단언을 함께 둔다** · 대리 지표 금지 · **역주입으로 실제로 잡는지 확인한다.**

### `G-AC1` ★★ apply-plan 이 종목당 상한 초과 계획을 거부한다 (spawn · `money:`)

기존 **④ 블록의 `runApply`·`nDraft`·`nCand` 픽스처를 재사용한다**(`test-gate.mjs:5206~5291`). `baseEquityKRW = 100,000,000` 이므로 상한은 **20,000,000원**이고, `regimeSatelliteCapKRW = 60,000,000` 이라 **합계 상한에는 걸리지 않는다** — 새 검사만 단독으로 발화한다(대리 지표 회피).

| 케이스 | 입력 | 기대 |
|--------|------|------|
| 경계 통과 | satellite 후보 1건 `budgetKRW: 20_000_000` | `exit 0` · `saved === true` |
| **역주입** | satellite 후보 1건 `budgetKRW: 20_000_001` | `exit ≠ 0` · `saved === false` · 메시지에 티커와 상한이 보인다 |
| 합계 축과의 분리 | 위 실패 메시지에 *"새틀라이트 예산 합계"* 문구가 **없다** | 기존 합계 검사가 대신 잡은 것이 아님을 확정 |
| 코어 무영향 | core 후보 `budgetKRW: 10_000_000`(= base 10%) | `exit 0` (§6) |

### `G-AC2` 상한값 사본 3곳이 일치한다 (소스 grep + 값 단언)

- `gui/dist/main/strategyFile.js` 를 `createRequire` 로 로드해 **`sf.MAX_POSITION_SIZE_PCT` 를 값으로 읽는다**(기존 GUI 블록 `test-gate.mjs:5657~5659` 와 같은 방식 — 컴파일 산출물을 보므로 `build:main` 반영까지 함께 잠근다).
- **리포 전역**에서 선언을 센다 — `git grep -nI --untracked -E '(const|let|var)[[:space:]]+MAX_POSITION_SIZE_PCT...'` (⚠️ 1회차 리뷰 권고로 한 파일 grep 에서 넓혔다). `--untracked` 라 **미추적 신규 파일**까지 보고, `.gitignore` 대상은 자동으로 빠진다(후보 AD 가 `G-D5 ⓒ` 에서 지불한 축). 적중 경로가 **정확히 `['gui/main/strategyFile.ts', 'scripts/apply-plan.mjs']`** 임을 단언한다 = 불변식 2 를 성질로 직접 잰다.
- `StrategiesView.tsx` 힌트 문자열이 같은 숫자를 갖는다. **`includes('20')` 으로 재지 마라** — `'0 이상 200 이하'` 도 통과한다. `20` 경계로 잰다(1회차 리뷰 권고).
- **`.claude/agents/trade-strategist.md` 의 상한 문구도 함께 잰다** (1회차 리뷰 권고). 프롬프트는 4번째 사본이라, 어긋나면 브리핑 트랙 재개일에 LLM 만 옛 값으로 계획을 만들고 그날 계획이 통째로 거부된다.
- 세 값이 같고 **`20` 임**을 단언한다. ⛔ *"세 값이 서로 같다"* 만 재지 마라 — 셋이 함께 50 으로 바뀌어도 초록이 된다(대리 지표).

### `G-AC3` GUI 저장 게이트가 상한 초과를 거부한다 (값 단언)

기존 `G-N23` 과 같은 블록·같은 `sf` 핸들.

| 입력 | 기대 |
|------|------|
| `position_size_pct: 20` | `ok === true` (경계 포함) |
| **역주입** `position_size_pct: 20.1` | `ok === false` · `error` 에 상한 숫자 |
| `position_size_pct: 100` | `ok === false` |
| `position_size_pct: 0` (코어 전략 그대로) | `ok === true` (§6 · 하한 무변경) |
| `position_size_pct: -1` | `ok === false` (기존 동작 유지) |

### 9.1 ⚠️ 기존 게이트 픽스처 교체 3건 (1회차 리뷰 차단 1 + 권고 1)

새 상한은 **기존 게이트의 픽스처를 불법으로 만든다** — 후보 1~3건에 큰 예산을 실어 *합계* 축을 재던 게이트들이 이제 **종목당 상한으로 먼저 거부**된다. 그대로 두면 그 게이트들이 원래 재던 축을 못 재게 된다(CLAUDE.md: *"본문을 고치면 그 조항을 검증하는 테스트를 함께 본다"*).

| 게이트 | 옛 픽스처 | 새 픽스처 | 왜 |
|--------|-----------|-----------|-----|
| **`G-11`** ⚠️ **리뷰 차단** | 2건 × 40,000,000 · 단언 `/상한\|넘음/` | **4건 × 16,000,000** + `regimeMaxPositions: 4` · 단언 `/새틀라이트 예산 합계\|두 상한의 합/` | 옛 단언이 새 메시지(`… 종목당 상한 …`)에 그대로 매치돼 **합계 검사 3종을 전부 지워도 초록**이었다 |
| `G-N9` (권고) | 3건 × 25,000,000 | **4건 × 16,000,000** | 단독 발화 회복(단언은 원래부터 구체적이라 축은 살아 있었다) |
| `G-N9f` | 1건 × 기준자산 전액 | **6건 × 1,666,667** + `regimeMaxPositions: 6` | ±1 허용오차 경계 측정을 그대로 보존 |

**세 곳 모두 `assert.doesNotMatch(/종목당 상한/)` 를 붙였다** — 새 검사가 대신 잡은 것이 아님을 확정한다(대리 지표 회피).

---

## 10. 토큰 영향

**LLM 호출 증감: +0회/일.** 전부 결정론적 룰이다. 장중 루프 무접촉 · KIS 호출 증감 0 · 인프라 비용 0(제0원칙 해당 없음).

---

## 11. 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| `apply-plan.mjs` 상한 검사 + `test-gate` 3건 | `trading-engineer` |
| `gui/main/strategyFile.ts` 입력 거부 | `trading-engineer` |
| `StrategiesView.tsx:833` 힌트 문구 | `dashboard-designer` |
| `trade-strategist.md` · `ARCHITECTURE.md` §4.1 문서 동기화 | `trading-engineer` |
| 구현 리뷰 (`money:` 축 필수) | `code-reviewer` |
| 커밋 · 백로그 종결 · 아카이브 이관 | `git-release-manager` |

**리뷰어가 반드시 볼 축 3건:**
1. 어느 경로에도 **clamp 가 없는가**(불변식 1)
2. 상한 검사가 **`caps.every(Number.isFinite)` 이후**에 있는가(§5.2-2 — `baseEquityKRW` 가 NaN 이면 비교가 항상 false 라 **조용히 통과한다**. `coreNewEntryCapKRW` 에서 이미 한 번 지불한 유형이다)
3. 상한 리터럴이 **정확히 2벌 + 표시 1건**인가

---

## 12. 검증 방법

```
npm --prefix gui run build:main          # G-AC2·G-AC3 가 컴파일 산출물을 읽는다
npm --prefix gui run build:renderer      # 힌트 문구 반영
node scripts/test-gate.mjs               # 437건 전부 초록
npx tsc --noEmit                         # 웹 타입 (운영규칙 7 — 로컬 build 금지)
```

**역주입 확인 — 1회차에 아래 7건을 전부 실행해 빨강을 확인했다**(게이트가 초록인 채로 결함이 사는 것을 막는다 · `G-D62` 전례):

| # | 주입 | 빨개진 게이트 |
|---|------|----------------|
| 1 | `apply-plan` 의 상한 비교 무력화 | `G-AC1` · `G-AC1b` · `G-AC1c` |
| 2 | `strategyFile` 의 조건을 `< 0` 으로 되돌림(재빌드) | `G-AC3` |
| 3 | `apply-plan` 의 상수만 `25` | `G-AC2` · `G-AC1` · `G-AC1c` |
| 4 | **새틀라이트 합계 검사 무력화** | `G-11` · `G-N9` ← **차단 수정이 실제로 축을 회복시켰는지** |
| 5 | 힌트를 `'0 이상 200 이하'` 로 | `G-AC2` (`` 경계가 실제로 동작한다) |
| 6 | **미추적** 신규 파일에 3번째 선언 추가 | `G-AC2` (`--untracked` 가 실제로 본다) |
| 7 | `trade-strategist.md` 만 `30%` 로 | `G-AC2` (4번째 사본 드리프트) |

**수동 확인(선택):** `STOCK_ROOT` 를 임시 디렉터리로 돌린 뒤 `node scripts/apply-plan.mjs <draft> --no-price-check --no-cash-check`. ⚠️ **`STOCK_ROOT` 를 반드시 돌린다** — 통과하는 계획은 실제 `state/plan-<오늘>.json` 을 저장하고 `cache/factors/latest.json` 의 `consumedOnDate` 까지 찍는다(CLAUDE.md 함정).

---

## 13. 비범위 (⛔ 이 스펙에서 하지 않는다)

- 마이그레이션 0019 · DB CHECK 변경 (§4.3)
- `build-plan::planCandidate` 후보 단위 기각 (§5.2 인용 블록)
- `max_positions`·`exposure_pct`·`corePct`/`satellitePct` 의 범위 재조정 — ④ §8.3·§8.4 가 이미 소유한다
- 전략 **합계** 비중 검증(활성 전략들의 `position_size_pct` 합) — 요청되지 않았고, 포트폴리오 축은 `regimeSatelliteCapKRW` 가 이미 잠근다
- 상한 초과 시 카톡 별도 알림 — `premarket.mjs:212` 의 기존 실패 카톡이 사유를 싣는다
- `position_size_pct` 정수 강제 (§3)
