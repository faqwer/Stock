# 스펙: 후보 CL — 전략 정원을 **보유 포함**으로 지킨다

> 상태: ✅ **커밋 `6d7c88a`(2026-10-14 · 리뷰 차단 0) · mini_pc 배포 2026-10-14 19:45** · ⏳ 실물 확인(백로그 🔬 ② `CL` 행 · 아래 "실물(다음 거래일)" 2건) → 아카이브 (§Q 판정 완료 2026-10-14) · 🚨 리스크 로직(진입 게이트) · 크기 S
> 사용자 판정(2026-10-14 · ⛔ 재추론 금지): **전략별 정원(`strategies.<key>.max_positions`)은 지켜야 한다 — 정원보다 많이 매수하면 정원의 의미가 없다.** 정원 = **그 전략으로 동시에 보유하는 단기 매매 종목 수 상한.**
> §Q 판정(2026-10-14 · ⛔ 재추론 금지): Q1 권고안(귀속 불명 = 모든 전략 +1) · Q2 **새 안 (C) 빼지 말고 뒤로 미루기**(R8) · Q3 권고안(초과 보유는 팔지 않는다).

## 목적

전략 X 의 단기 매매 보유 수 + 오늘 X 로 새로 사는 수 ≤ X 의 정원 — 계획(2단계)과 데몬(매수 시점) 두 곳에서 같은 계수로 지키고, 1단계 15건 컷은 정원이 찬 전략에만 맞는 행을 **버리지 않고 뒤로** 민다.

## 0. 실측으로 확인한 현재 (2026-10-14 코드 판독 · 착수 시 행 번호 재확인)

| # | 사실 | 위치 |
|---|------|------|
| F1 | `assignByPriority` 가 `left = Number(max_positions) \|\| 0` 으로 시작해 그날 배정마다 −1. **보유 차감 없음** | `scripts/build-plan.mjs:1056~1094` |
| F2 | 데몬 `evaluateEntry` 는 몫별(core/satellite) 보유 수 대 국면 상한만 센다. 전략별 검사 없음 · 데몬은 전략별 `allow_new_entry === false` 만 본다 | `engine/risk.mjs:329~339` · `engine/daemon.mjs:962` |
| F3 | ⚠️ **포지션의 전략 귀속 필드는 `strategy_key`(snake_case)다** — `strategyKey` 는 **계획 후보**의 필드. 데몬이 진입 시 `strategy_key: c.strategyKey` 로 심는다(진입 당시 확정 · 이후 불변) | `engine/daemon.mjs:1039` |
| F4 | 포지션의 출처는 둘뿐 — 데몬 진입(`newPos`) · `sync-state` 원격 이월(`strategy_key` 컬럼 그대로 · 옛 행은 `null` 또는 ② 이전 사람 문자열). UNTRACKED(KIS 에만 있는 보유)는 `positions.json` 에 들어오지 않는다 | `engine/mirror/map.mjs:106~112` · `engine/sync/decide.mjs:674` · `scripts/rollover-lines.mjs:219~227` |
| F5 | **전략 배정이 시세 조회보다 앞이다**(`assignByPriority` → 그 뒤 루프가 KIS 시세). 정원이 찬 전략은 시세 조회 대상 자체가 줄어든다 → **KIS 호출 증가 0**(감소 방향) | `scripts/build-plan.mjs:1518~1530` |
| F6 | `apply-plan` 은 포지션을 읽지 않는다(후보 수 대 국면 상한만 · BY R3) | `scripts/apply-plan.mjs:429~444` |
| F7 | 월간 보유 전략(`core-monthly-factor`)의 `max_positions` 는 **자리표시값 0** 이다(후보 CF). 월간 보유 수는 `settings.core_max_positions` 가 소유 | `gui/renderer/src/components/StrategiesView.tsx:923` |
| F8 | 두 화면의 운영 규칙 카드 각주가 *"전략 정원은 그 전략 하나에 **배정되는** 종목 수"* — CL 이후 거짓이 된다. `G-Z11 ⓑ·ⓒ` 가 이 문장을 **바이트 동일**로 잠근다 | `*/OperatingRulesCard.tsx` 2벌 · `scripts/test-gate.mjs:10718` |
| F9 | GUI 저장 검증은 `max_positions` 를 0 이상 정수로만 받는다 — 손상값(`"3"`·`1.5`)은 손편집에서만 온다 | `gui/main/strategyFile.ts:255` |
| F10 | **1단계에는 모드(드라이런) 축이 없다.** `premarket.mjs` 는 `--stage` 외 인자를 거부하고, 1단계 `screen-candidates`·2단계 `build-plan` 을 **둘 다 `--dry-run` 없이** spawn 한다 → 2단계 R3 가 읽는 보유는 언제나 `positionsPath(false)` = `state/positions.json` | `scripts/premarket.mjs:83~88·450·544` · `scripts/build-plan.mjs:1136·1190` |
| F11 | 1단계 15건 컷 정렬 = 점수 정렬 → **안정 분할** `[부합 \| 비부합]`(W §4). 부합 = `activeKeys.some((k) => matchesCandidate(c, k))` · `activeKeys` = `strategyEligible` 로 거른 활성 전략 키(`activeStrategyKeys`) · 판독 실패면 `null` → 분할 생략(현행 점수 순). `G-W5` 가 이 grep 문자열과 `main` 의 `assembleCandidates(...)` 호출 문자열을 **리터럴로** 잡는다 | `scripts/screen-candidates.mjs:445~502·637` · `scripts/test-gate.mjs:11229~11298` |
| F12 | 1단계 첫 스텝이 `sync-state --sync` 다(AU-4) → `screen-candidates` 가 읽는 `positions.json` 은 동기화 뒤의 로컬 보유. `readJSON` 은 부재·빈 파일 `null` · 파싱 실패 **throw** | `scripts/premarket.mjs:8·228` · `engine/state.mjs:39~44` |

## 변경 대상

- `engine/state.mjs` — 순수 함수 2개 신설(`positionBucket` 옆 · 판정 원천 1벌): `strategyCapacity` · `strategyHeldCount`
- `scripts/build-plan.mjs` — `assignByPriority` 의 `left` 초기값 = 정원 − 그 전략 보유 · 호출부가 보유 계수 전달 · stderr 진단 줄
- `engine/risk.mjs` — `evaluateEntry` 에 전략 정원 검사(단기 매매 후보만)
- `engine/daemon.mjs` — `portfolio` 객체에 메모리 `strategies` 맵을 싣는다(:956 한 줄)
- `scripts/screen-candidates.mjs` — **R8**: `capacityFullKeys` 신설 · `rankCandidates`·`assembleCandidates` 에 선택 인자 `fullKeys` · `main` 배선 1곳 · 출력 최상위 관측 필드 `deprioritizedByCapacity` · stderr 1줄
- `frontend/src/components/OperatingRulesCard.tsx` · `gui/renderer/src/shared/components/OperatingRulesCard.tsx` — 각주 1문장(두 트리 바이트 동일)
- 주석 정정(거짓이 되는 문장): `gui/main/operatingRules.ts:50` · `frontend/src/lib/types.ts:243` · `gui/renderer/src/types/daemon.d.ts:415` — *"이쪽이 데몬의 진입을 실제로 막는 값"* → 둘 다 막는다
- `docs/ARCHITECTURE.md` §4.3 — `strategy_key` 한 줄(전략 정원 계수의 원천 · 진입 당시 확정)
- `state/positions*.json` — **스키마 변경 없음 · 마이그레이션 불필요**(F3 필드를 읽기만 한다)
- `state/premarket-stage1-<날짜>.json` — 최상위 필드 1개 추가(`deprioritizedByCapacity`) · **추가 전용**이라 옛 파일 판독 영향 없음(소비자는 `.candidates`·`.regime` 만 읽는다 — 착수 시 grep 으로 재확인)
- `scripts/test-gate.mjs` — `G-CL1~6` 신설 · `G-Z11` 의 `FOOTNOTE` 상수 갱신 · `G-W5` 의 `main` 배선 리터럴 갱신 · `G-W4` 의 KIS 무호출 본문 목록에 `function capacityFullKeys(` 추가

**하지 않는 곳(명시):** `apply-plan`(F6 — 보유를 모르고, 전략 하나 초과로 계획 **전체**를 거부하면 월간 보유까지 죽는다 · 데몬 검사가 모든 경로를 덮는다) · `allocateCandidates`·`freeSlots`(국면 축 · 무변경) · **`strategyEligible`(⛔ 보유를 넣지 마라 — 1단계·2단계 공용 적격성 축이다. 1단계의 정원 반영은 R8 의 별도 정렬 키로만)** · `activeStrategyKeys`(무변경 — `G-W5` 값 단언 유지) · `premarket.mjs`(무변경 — 인자·텔레그램 문구 불변) · 손절·익절·트레일링·EOD·일일손실·rollover·sync·미러 전부 무접촉.

## 규칙 (결정론)

### R1. 정원 판독 — `strategyCapacity(strategy)`
1. `Number.isInteger(strategy?.max_positions) && strategy.max_positions >= 0` → 그 값
2. 그 밖(부재·문자열 `"3"`·소수·음수·`strategy` 부재) → `null`
3. 소비자는 `null` 을 **0 자리**로 쓴다(그 전략 신규 0 · fail-closed). ⛔ `Number(v) || 0` 세탁 금지 — 현행 F1 의 `"3"` → 3 을 **의도적으로** 0 으로 바꾼다(F9 · 손편집 손상만 해당 · CLAUDE.md "설정값을 안전하게 고치면" 함정).

### R2. 보유 계수 — `strategyHeldCount(holdings, strategyKey, strategies)`
1. 대상은 `positionBucket(p) === 'satellite'` 인 포지션만. 월간 보유는 세지 않는다(F7 · BY 몫 정의 1벌).
2. `pendingOrder` 가 있는 포지션(미확정 매수·매도 대기)도 **센다** — 낙관적 포지션이 곧 보유다. 익일 시가 청산 예약(`eodExit`)이 걸린 포지션도 체결로 사라지기 전까지 센다(국면 상한 `freeSlots` 와 같은 규약).
3. `p.strategy_key === strategyKey` 면 +1.
4. **귀속 불명** = `typeof p.strategy_key !== 'string'` 또는 `!Object.hasOwn(strategies, p.strategy_key)` (null · 빈 문자열 · ② 이전 사람 문자열 · 삭제된 전략 키) → ✅ **모든 전략의 계수에 +1**(Q1 판정). 3번과 중복 가산 없음(귀속 불명이면 3번은 성립하지 않는다).
5. `strategies` 가 객체가 아니면 호출하지 않는다(호출자 책임 · R4-2 · R8-1).
6. 드라이런 파티션: 별도 판정 없음 — 호출자가 이미 자기 파티션의 포지션을 넘긴다(`build-plan` 은 `positionsPath(dryRun)` · 데몬은 자기 `positionsData` · 1단계는 R8-1 고정). ⛔ 두 파티션을 합산하지 마라.

### R3. 계획 — `build-plan`
1. 호출부(7-E)에서 활성 전략마다 `heldByKey.set(x.key, strategyHeldCount(holdings, x.key, strategies))` 를 만들어 `assignByPriority` 의 **6번째 인자**로 넘긴다.
2. `assignByPriority` 의 `left` 초기값 = `Math.max(0, (strategyCapacity(x.strategy) ?? 0) − (heldByKey?.get(x.key) ?? 0))`.
   - 6번째 인자 부재는 기존 4·5인자 호출 호환용(=보유 0)이다. **운영 호출부는 반드시 넘긴다** — `G-CL4` 가 소스로 잠근다.
3. 소진 시 동작은 현행 그대로 — 다음 전략으로 넘어가고, 어느 전략에도 못 들어가면 기존 `STRATEGY_UNASSIGNED`(라벨 *"전략 배정 실패(정원·미적격)"*). **새 사유 코드 없음**(R6).
4. stderr 진단(계획 파일·텔레그램 아님): 보유가 1 이상인 활성 전략마다 1줄 `전략 <key> 정원 <cap> · 보유 <h> → 오늘 잔여 <left>` · 귀속 불명 ≥1 이면 `⚠️ 전략 귀속 불명 단기 보유 <n>건(<티커들>) — 모든 전략 정원에서 <n>씩 차감` 1줄.
5. 정원이 모두 찬 날에도 조기 종료(`emptyPlan`)를 **추가하지 않는다** — 배정 0 → 시세 조회 0 으로 자연히 끝난다(F5).

### R4. 매수 시점 — `evaluateEntry` (이중 방어 · 채택)
필요한 이유: 계획이 정원을 맞춰도 **계획 밖 경로**가 남는다 — ① 장전 브리핑 재개 시 LLM 계획(`apply-plan` 은 보유를 모른다 · F6) ② 손편집 계획 ③ 장중 GUI 에서 정원을 줄이고 데몬을 재기동한 경우. 같은 tick 연속 진입은 데몬이 `newPos` 를 즉시 `positions` 에 push(:1052)하므로 다음 후보 판정이 이미 본다.
1. daemon `:956` — `const portfolio = { holdings: positionsData.positions, strategies }` (기동 시 로드된 메모리 맵 · KIS·파일 I/O 0).
2. `evaluateEntry` 에서 몫 상한 검사 직후:
   - `bucket === 'satellite'` 이고 `portfolio.strategies` 가 객체일 때만 검사한다.
   - `cap = strategyCapacity(portfolio.strategies[candidate.strategyKey])` · `cap === null` → `return null`.
   - `strategyHeldCount(portfolio.holdings, candidate.strategyKey, portfolio.strategies) >= cap` → `return null`.
   - `portfolio.strategies` 가 `null`(로드 실패) → **검사 생략** — `:962` 의 `allow_new_entry` 와 같은 규약(모르는 상태에서 막으면 파일 손상 하나가 그날 진입을 통째로 없앤다 · 그 날 계획 자체가 같은 파일로 이미 정원을 맞췄다).
3. 월간 보유 후보(`capitalBucket: 'core'`)는 **절대 검사하지 않는다** — `core-monthly-factor` 정원은 자리표시 0 이라 검사하면 월간 보유 진입이 전멸한다(F7).
4. 부작용: 데몬 기동 **뒤** 새로 만든 전략에 배정된 계획 후보는 데몬 맵에 키가 없어 진입하지 않는다(재기동하면 풀린다 · GUI 카드가 이미 *"재기동해야 반영"* 이라 말한다). 수용.

### R5. 판정 위치 전부 (BY 유형 "계획은 담는데 데몬이 거부" 회피)

| 위치 | 계수 | 정원 판독 | 성격 |
|------|------|-----------|------|
| `build-plan::assignByPriority` | `strategyHeldCount` | `strategyCapacity` | 주 판정(배정) |
| `risk.mjs::evaluateEntry` | `strategyHeldCount` | `strategyCapacity` | 이중 방어(매수 거부) |
| `screen-candidates::capacityFullKeys` → `rankCandidates` | `strategyHeldCount` | `strategyCapacity` | **정렬만**(R8 · 판정 아님 · 행 제거 0) |
| `apply-plan` · `allocateCandidates` · `freeSlots` · `strategyEligible` · `activeStrategyKeys` | — | — | **무변경**(위 "하지 않는 곳") |

세 위치가 **같은 함수 2개**만 쓴다. "찬 전략" 의 정의는 세 곳에서 동치다 — `strategyHeldCount(...) >= (strategyCapacity(...) ?? 0)` ⇔ R3-2 의 `left === 0` ⇔ R4-2 의 거부. 정상일에는 `계획 후보 수(X) ≤ 정원 − 보유(X)` → 데몬이 j번째 진입 시 `보유 + j < 정원` 이 성립해 거부가 생기지 않는다. 갈라지는 것은 R4 의 ①~③(계획 밖 경로)뿐이고 그때 데몬이 막는 것이 의도다.

### R6. 사유 코드
새 `PLAN_SKIP_REASON` 코드를 **만들지 않는다.** 정원 소진은 기존 `STRATEGY_UNASSIGNED` 라벨(*정원·미적격*)이 이미 말하고, 보유 수치는 R3-4 stderr 가 준다. → `G-AV1` 영향 없음(ⓐ pushSkip 27곳 · ⓑ 코드 집합 · ⓖ 16코드 길이 전부 불변). ⓓ 의 "4인자 호환" 은 6번째 인자가 선택이라 유지.

### R7. 표시
각주 1문장만 바꾼다(라벨 `정원` 은 그대로 — `G-Z11 ⓓ`·후보 `AE` 무접촉):
- 옛: *전략 정원은 그 전략 하나에 배정되는 종목 수이고, 국면 동시보유 상한은 … — 정원의 합이 상한보다 커도 상한에 도달하면 신규 진입이 멈춥니다.*
- 새: *전략 정원은 그 전략으로 동시에 보유하는 단기 매매 종목 수의 상한이고, 국면 동시보유 상한은 그 국면일 때 단기 매매 보유 종목 수의 상한입니다(월간 보유는 따로 셉니다) — 정원이 찬 전략은 그 전략만, 국면 상한에 도달하면 단기 매매 전체의 신규 진입이 멈춥니다.*
- `G-Z11` 의 `FOOTNOTE` 상수를 새 문장으로 · `'배정되는 종목 수'` 0건 단언 1줄 추가. `(월간 보유 제외)`·`CAP_TITLE` 카운트는 무변경(각주에 `(월간 보유는 따로 셉니다)` 는 남고 `(월간 보유 제외)` 는 안 들어간다).

### R8. 1단계 정렬 — 정원 찬 전략 전용 행을 **뒤로 미룬다** (Q2 (C) 판정)

목적: 08:00 보유로 정원이 찬 전략에만 맞는 행이 15건 컷의 앞자리를 차지하지 않게 한다. **제외하지 않는다** — 09:00 시가 청산(`eodExit NEXT_OPEN`·LW·F·CA)으로 09:03 에 자리가 생길 수 있고, 칸이 남으면 뒤로 민 행도 15건에 든다.

1. **`capacityFullKeys(activeKeys)`** (`screen-candidates.mjs` 내부 · 로컬 파일 판독만 · KIS 0 · ⛔ `ensureLocalSeed` 금지 · ⛔ 락 획득 금지 — 이미 `main` 이 쥔 build-plan 락 안이다) → `Set<string> | null`:
   1. `activeKeys` 가 `null`·빈 배열 → `null`(판독하지 않는다 · 분할 자체가 생략되는 날이다).
   2. `strategies = loadStrategies()` · 객체가 아니면 → `null`.
   3. `positionsPath(false)` 를 `readJSON` — 예외(파싱 실패) · 반환 `null`(부재·빈 파일) · `!Array.isArray(data.positions)` → `null`.
      - **파티션은 `false` 고정**이다(F10) — 2단계 R3 가 읽는 파티션과 같아야 정렬과 배정이 갈라지지 않는다. ⛔ `screen-candidates` 에 `--dry-run` 인자를 만들지 마라 · ⛔ `positions.dryrun.json` 을 읽지 마라 · ⛔ 두 파일 합산 금지.
   4. 2·3 에서 `null` 이면 stderr 1줄 `보유·전략 판독 불가 — 정원 재정렬 생략, 현행 순서 (<사유>)` 후 `null`.
      - ⛔ **실패를 빈 `Set`(= 보유 0 · 찬 전략 없음)으로 접지 마라** — 실패는 **재정렬 자체를 안 한다**(관측 필드가 `null` 로 남아 "판독 성공·찬 전략 0" 과 갈린다).
   5. 그 밖: `new Set(activeKeys.filter((k) => strategyHeldCount(holdings, k, strategies) >= (strategyCapacity(strategies[k]) ?? 0)))`.
      - 정원 `null`·`0` 인 전략(R1)은 보유 0 이어도 **찬 전략**이다 — 2단계 R3 에서 잔여 0 이라 배정이 0 인 것과 같은 판정이다(R5 동치).
      - 대상은 `activeKeys`(= `strategyEligible` 통과 키)만 — 적격성은 그대로 `activeStrategyKeys` 가 소유한다.
      - 찬 전략이 1개 이상이면 stderr 1줄 `정원 찬 전략(보유 기준): <key> 보유 <h>/정원 <cap> · …` .
2. **`rankCandidates(rows, regime, activeKeys, fullKeys = null)`** — 기존 3인자 호출은 결과 불변(`G-W5` 값 단언 유지).
   1. 국면 필터 → 점수 정렬(현행 그대로).
   2. `activeKeys` 가 없으면 현행 반환 + `deprioritizedSize: null`.
   3. 점수 순서대로 한 번 순회하며 **3분할**(각 묶음 안은 점수 순 유지 = 안정 분할):
      ```
      if (!activeKeys.some((k) => matchesCandidate(c, k)))                                   → rest   (비부합)
      else if (fullKeys && !activeKeys.some((k) => !fullKeys.has(k) && matchesCandidate(c, k))) → late   (찬 전략에만 부합)
      else                                                                                    → open   (자리 있는 전략에 1개 이상 부합)
      ```
      - 첫 줄 문자열은 현행 `G-W5` grep 리터럴 `activeKeys.some((k) => matchesCandidate(c, k))` 을 그대로 남긴다.
   4. `ordered = [...open, ...late, ...rest]` — **W §4 의 `[부합 | 비부합]` 안에서 부합 묶음을 `[open | late]` 로 한 번 더 가른다.** 최종 순서 키 = (자리 있는 부합 → 찬 전략 전용 부합 → 비부합, 그 안에서 `scoreForRegime` desc, 동점은 입력 순서).
   5. `matchedSize = open.length + late.length`(의미 불변 — 부합 행 수) · `deprioritizedSize = fullKeys ? late.length : null` · `filteredSize` 불변 · **행 수 불변**(제거 0).
   6. `fullKeys` 가 빈 `Set` 이면 `ordered` 는 3인자 결과와 같다(`deprioritizedSize: 0`). 모든 활성 키가 찼으면 `open` 이 비고 `late` = 기존 부합 묶음이라 역시 3인자 결과와 같은 순서다.
3. **`assembleCandidates(enriched, { …, fullKeys = null })`** — `rankCandidates` 에 그대로 넘기고 반환에 `deprioritizedSize` 를 싣는다.
4. **`main` 배선**(락 획득 뒤 · enrich 뒤 · 현행 조립 자리 1곳):
   ```
   const activeKeys = activeStrategyKeys(REGIME)
   const a = assembleCandidates(enriched, { regime: REGIME, limit: LIMIT, activeKeys, fullKeys: capacityFullKeys(activeKeys) })
   ```
   - 보유 판독 시점은 enrich(약 225초) **뒤** — 1단계 첫 스텝 `sync-state` 이후의 가장 최신 로컬 보유다(F12).
   - DOWNTREND 조기 반환은 그대로 앞이다(포지션 판독 0).
5. **출력** — 최상위 `deprioritizedByCapacity: a.deprioritizedSize`(`null` = 재정렬 생략 · `0` = 판독 성공·뒤로 민 행 0 · `n` = 찬 전략 전용 부합 행 수 — **컷 전** 기준). 기존 stderr 요약 줄 끝에 ` · 정원 뒤로 ${a.deprioritizedSize ?? '생략'}`.
   - ⛔ 후보 **행**에 플래그를 싣지 마라(W §4-7 `poolSource` 와 같은 이유 — 계획으로 전파돼 `apply-plan` 스키마에 닿는다).
   - 이 필드는 관측용이다 — 🔬 찬 전략 전용 행이 15건을 실제로 밀어내는지(Q2 (A) 시절의 우려)를 매일 stage1 파일로 본다. 텔레그램·GUI 표시 없음.

## 불변식

- 정원은 **매수 게이트**다 — 이미 정원을 넘긴 보유(정원을 줄인 경우 · CL 이전 누적)를 **팔지 않는다**(Q3 판정). 청산 경로 신설 없음.
- 손절·익절·트레일링·일일손실·EOD·rollover 경로 무접촉. `evaluateEntry` 는 매수 전용이다.
- 월간 보유는 전략 정원 계수·판정 양쪽에서 제외(R2-1 · R4-3).
- 귀속 불명을 **조용히 0 으로 접지 않는다** — 모든 전략에 +1 로 세고 stderr 로 드러낸다(Q1).
- 정원 손상은 0 자리(fail-closed) · `strategies` 맵 자체 부재(데몬)는 검사 생략(`:962` 규약).
- 계수·정원 판독의 소유자는 `engine/state.mjs` 의 두 함수 하나씩 — ⛔ 사본 금지(`screen-candidates` 포함).
- **1단계 R8 은 정렬만 한다** — 행 제거 0 · `filteredSize`·`matchedSize`·후보 수 불변 · 같은 입력 → 같은 순서.
- **1단계 보유·전략 판독 실패 = 재정렬 생략**(현행 순서) — fail-open 이 맞는 축이다(정렬은 매수를 막지 않고, 최종 정원 판정은 R3·R4 가 소유한다). ⛔ 실패를 보유 0 으로 접어 "자리 있음" 으로 재정렬하지 마라.
- `strategyEligible` 에 보유·정원을 넣지 않는다 — 1단계·2단계 공용 적격성 축이다.

## 토큰 영향

LLM 호출 증감: **+0회/일**(룰 기반). KIS: **+0**(F5 — 정원이 찬 날은 오히려 2단계 시세 조회가 준다 · R8 은 로컬 파일 2개 판독뿐 · `G-W4` 가 잠근다). 텔레그램: +0. Supabase: +0. 1단계 소요 증가는 파일 판독 수 ms(무시). **제0원칙 해당 없음.**

## 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| R1~R6 · R8 · 주석 정정 · ARCHITECTURE §4.3 · `G-CL1~6` · `G-W4`·`G-W5` 리터럴 갱신 | trading-engineer |
| R7 각주 2벌 · `G-Z11` 상수 | dashboard-designer (engineer 가 함께 해도 된다 — 문자열 2곳) |
| 리뷰(`order:` `stoploss:` `guess:` `bug:` 축 — 특히 월간 보유 면제·드라이런 파티션·R8 실패 분기가 빈 Set 으로 접히지 않는지) | code-reviewer |
| 커밋·배포(사용자 요청 시 · **두 PC 같은 날 배포** — 옛 빌드 데몬은 R4 를 모른다) | git-release-manager |

## 검증 방법 (게이트 · 역주입은 `exit code` 로만)

- **G-CL1** 순수 값: `strategyCapacity` — `3→3 · 0→0 · "3"→null · 1.5→null · -1→null · undefined→null` / `strategyHeldCount` — 월간 보유 제외 · 정확 키 일치 · `pendingOrder` 포함 · 귀속 불명 5종(null·''·숫자·사람 문자열·삭제 키)이 **모든 전략에 +1**.
- **G-CL2** `assignByPriority`: 정원 2·보유 2 → 그 전략 배정 0 · 다음 전략이 받는다 / 정원 3·보유 1 → 2건 / 정원 `"3"` → 0건 / 6번째 인자 부재 → 현행과 동일.
- **G-CL3** `evaluateEntry`: 단기 후보 보유=정원 → `null` · 보유<정원 → 시그널 / **월간 보유 후보는 `core-monthly-factor` 정원 0 이어도 시그널**(F7) / `strategies: null` → 현행과 동일 / 맵에 없는 키 → `null`.
- **G-CL4** 배선 소스 grep + 값 단언 동반: `build-plan` 운영 호출부의 `assignByPriority(` 가 6인자 · `assignByPriority` 본문에 `|| 0` 세탁 0건 · `daemon.mjs` 의 `portfolio` 리터럴에 `strategies` 포함 · `risk.mjs` 의 검사가 `bucket === 'satellite'` 조건 안.
- **G-CL5** 표시: 두 `OperatingRulesCard` 에 `배정되는 종목 수` 0건(`G-Z11` 갱신과 함께).
- **G-CL6** ★★ 1단계 뒤로 미루기(R8) — 값 단언 + 소스 grep:
  - ⓐ `rankCandidates(rows, r, keys, null)` 의 `ordered`·`matchedSize` 가 3인자 호출과 `deepEqual` · `deprioritizedSize === null`.
  - ⓑ `fullKeys = new Set()` → 순서 3인자와 동일 · `deprioritizedSize === 0`.
  - ⓒ 활성 2전략 K1(자리 있음)·K2(찬 전략), 픽스처 행 P(K2 만 부합 · 점수 최고) · Q(K1 만 · 중) · R(K1·K2 둘 다 · 저) · S(비부합 · 점수 P 보다 높음) → `ordered = [Q, R, P, S]` · `matchedSize 3` · `deprioritizedSize 1` · 길이 4(제거 0). (규칙 있는 ⑤ 전략 2개를 지표로 가른다 — 규칙 없는 키는 fail-open 이라 전 행 부합이 되어 P/R 을 못 가른다.)
  - ⓓ 모든 활성 키가 찬 경우 → 순서 3인자와 동일 · `deprioritizedSize === matchedSize`.
  - ⓔ 안정성: 찬 전략 전용 행 2개의 상대 순서가 점수 순 · 동점은 입력 순.
  - ⓕ `capacityFullKeys` 파일 케이스(`G-W5` 의 `wRoot`·`wRun` 방식 · 실제 `state/` 무접촉): `positions.json` 부재 → `null` + stderr `정원 재정렬 생략` · 파싱 실패 → `null` · `positions` 비배열 → `null` · `strategies.json` 손상 → `null` · `activeKeys` null → `null` · 정상(K2 정원 1 · `strategy_key: K2` 보유 1) → `Set{K2}` · 같은 보유가 `capitalBucket: 'core'` → 빈 `Set` · 귀속 불명 보유 1 + K1·K2 정원 1 → `Set{K1,K2}` · K1 정원 `"3"` + 보유 0 → `K1` 포함 · **`positions.dryrun.json` 만 있고 `positions.json` 부재 → `null`**(파티션 고정) · 판독 뒤 `state/` 에 새 파일 0(시딩 없음).
  - ⓖ 소스: `screen-candidates.mjs` 가 `strategyCapacity`·`strategyHeldCount` 를 `../engine/state.mjs` 에서 import · 주석 제거 코드에 `max_positions`·`strategy_key`·`positions.dryrun`·`ensureLocalSeed` 0건 · `positionsPath(false)` 1건 · `main` 의 조립 호출 리터럴이 R8-4 형태 · `build-plan.mjs` 의 `strategyEligible` 본문에 `strategyHeldCount`·`holdings`·`positions` 0건 · `G-W4` 의 KIS 무호출 본문 목록에 `function capacityFullKeys(` 포함.
- **역주입**(각각 해당 게이트 exit ≠ 0 확인 후 원복): ① R3-2 보유 차감 제거 ② R4-2 검사 제거 ③ R4-3 월간 보유 면제 제거 ④ Q1 규칙 뒤집기(귀속 불명 0) ⑤ 운영 호출부 6번째 인자 제거 ⑥ R8 `late` 를 `ordered` 에서 버림(→ ⓒ) ⑦ `late` 를 `rest` 뒤로(→ ⓒ) ⑧ 판독 실패 시 빈 `Set` 반환(→ ⓕ) ⑨ `positionsPath(true)` 또는 두 파티션 합산(→ ⓕ) ⑩ `strategyEligible` 에 보유 판정 추가(→ ⓖ) ⑪ `main` 이 `fullKeys` 를 넘기지 않음(→ ⓖ).
- 전체: `node scripts/test-gate.mjs` 초록(`G-W4`·`G-W5` 포함) · `npm --prefix gui run build:renderer`·`build:main` 통과 · `npx tsc --noEmit`(frontend).
- 실물(다음 거래일):
  - 1단계: `state/premarket-stage1-<날짜>.json` 의 `deprioritizedByCapacity` 가 `null` 이 아님 · 찬 전략이 있으면 stderr `정원 찬 전략(보유 기준)` 줄과 대조.
  - 2단계: 보유가 있는 전략이 있으면 stderr `전략 <key> 정원 … 보유 … 잔여` 줄과 계획의 전략별 후보 수 ≤ 잔여를 대조 → 아카이브.

## §Q — ✅ 판정 완료 (2026-10-14 · ⛔ 재추론 금지)

- **Q1. 귀속 불명 단기 보유 계수 → ✅ 권고안 수용: 모든 전략의 보유 계수에 +1**(R2-4). 대가(청산까지 각 전략 자리 1 감소)는 수용 · 발생원은 옛 원격 행·손편집·삭제된 전략뿐이고 R3-4 stderr 로 드러난다. (판정 메시지의 선택지 표기는 "(A)" 였고 이 문서의 옛 표기로는 (B) 였다 — 내용은 "모든 전략에 +1" 로 동일하다.)
- **Q2. 1단계 정렬 반영 → ✅ 새 안 (C) "빼지 말고 뒤로 미루기"**(R8). 옛 권고 (A) "다루지 않음" 은 사용자가 **후보 자리 낭비**로 기각했다. 옛 (B) "부합 키에서 뺀다" 의 08:00≠09:03 문제(시가 청산으로 생길 자리의 후보를 버림)는 (C) 가 행을 남기는 것으로 풀린다. 판독 실패는 재정렬 생략(fail-open) · `strategyEligible` 무접촉.
- **Q3. 이미 정원을 넘긴 보유 → ✅ 권고안 수용: 팔지 않는다 — 신규 매수만 막는다.** 초과분 청산 예약(옛 (B))은 만들지 않는다.

## CLAUDE.md 재발 방지 1줄 — 초안 (구현 커밋에서 넣는다)

> - ⛔ 전략 정원(`max_positions`)의 보유 계수·정원 판독을 `engine/state.mjs::strategyHeldCount`·`strategyCapacity` 밖에 사본으로 만들지 마라 · 월간 보유 후보에 전략 정원 검사를 걸지 마라(자리표시 0 → 월간 보유 진입 전멸) · 정원 초과 보유를 팔지 마라 · 1단계 정원 반영을 제외로 바꾸거나 `strategyEligible` 에 보유를 넣지 마라(뒤로 미루기만 · 1·2단계 공용 적격성 축) · 1단계 보유 판독 실패를 보유 0 으로 접지 마라(재정렬 생략) (`CL`).

## 비범위 관측(이번에 고치지 않는다)

- 배정이 시세 조회보다 앞이라(F5) **시세·가격선 단계에서 버려진 후보도 그 전략의 잔여를 소진한다** — 계획에 담기는 수가 잔여보다 적을 수 있다(안전 방향 · 현행 동작). 손대려면 별도 후보.
- 1단계(08:00)와 2단계(09:03) 사이 보유 변화(09:00 시가 청산)는 R8 이 예측하지 않는다 — 뒤로 민 행이 컷 안에 남아 있으면 2단계 R3 가 그 시점 보유로 다시 판정한다. 컷 밖으로 밀린 행은 그날 돌아오지 않는다(수용 · `deprioritizedByCapacity` 로 빈도 관측).

> 면책: 본 문서는 모의투자 시스템의 설계 문서이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.

## 구현 기록 (2026-10-14 · 커밋 `6d7c88a` · main 반영 · mini_pc 배포 19:45 — pull `56508ce`→`6d7c88a` · 빌드 2종 통과 · GUI 재기동)

- 스펙대로 R1~R8 · G-CL1~4·6 신설(G-CL5 는 `G-Z11` 안 1줄) · test-gate 937 통과(O-3 환경 실패 1 — 기존 · Linux 컨테이너의 손자 프로세스 관측) · GUI `build:renderer`·`build:main` · frontend `tsc --noEmit` 통과 · 역주입 ①~⑪ 전부 exit ≠ 0.
- 스펙 밖 조정 3건(리뷰 확인 · 의도 약화 없음):
  - `G-D32` — risk.mjs 의 `strategies` 0건 단언을 **`evaluateEntry` 본문(R4) 밖**으로 좁혔다(청산 판정 잠금은 그대로 · 주석 제거 후 판정).
  - `G-N11b`·`G-BY2`·`G-BY3` — 배선 리터럴에 6번째 인자·import·`strategies` 를 반영.
  - `G-BY17 ⓔ` — 픽스처 보유 5건이 `strategy_key` 없는 **귀속 불명**이라 이제 전략 정원에서 5가 빠진다(Q1 의도대로) → 국면 빈 슬롯이 묶는 조건이 되도록 프로브 전략 정원을 5 → 10.
- 리뷰 권고 반영: 귀속 불명 판정을 `engine/state.mjs::isUnattributed` 1벌로(build-plan stderr 진단이 공유) · `strategyHeldByKey` 비공개.

## 실측 기록 — 실측 대장에서 이관 (2026-10-27)

> 대장 행에 쌓였던 관측 기록 원문이다. **남은 조건은 대장 행이 갖는다** — 여기는 기록이다.

> | `CL` | ⚠️ **1단계 선발이 실제로 돈 날만**(stage1 파일에 `reason` 없음 · 하락장 매핑 켜진 DOWNTREND 포함 — 매핑 꺼지면 1단계가 정렬 전·2단계가 배정 전에 반환) · ① 1단계 `state/premarket-stage1-<날짜>.json` 의 `deprioritizedByCapacity` 가 `null` 이 아님 · 찬 전략이 있으면 stderr `정원 찬 전략(보유 기준)` 줄과 대조 ② **그 국면 활성 전략**의 보유가 있는 날(DOWNTREND 날은 `downtrend-rs-breakout` 보유) 2단계 stderr `전략 <key> 정원 … 보유 … 잔여` 줄 ↔ 계획의 전략별 후보 수 ≤ 잔여 · ✅ **① 통과 10-21**(mini_pc · `deprioritizedByCapacity: 0` · 찬 전략 줄 없음 = 보유 0 과 일치) · ⏳ ② 남음(보유 0 이라 미관측) · 10-27 mini_pc: ① 재확인(`deprioritizedByCapacity: 0` · 찬 전략 줄 없음) · ② 미관측(DOWNTREND · `000100` 09:01 청산 뒤 2단계 시점 보유 0) | [`CL`](WORK-2026-10-14-cl-strategy-capacity-holdings.md) 검증 "실물" |
