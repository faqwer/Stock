# 스펙: 후보 CL — 전략 정원을 **보유 포함**으로 지킨다

> 상태: 📝 **스펙 작성 2026-10-14 · §Q 사용자 판정 대기** · 🚨 리스크 로직(진입 게이트) · 크기 S
> 사용자 판정(2026-10-14 · ⛔ 재추론 금지): **전략별 정원(`strategies.<key>.max_positions`)은 지켜야 한다 — 정원보다 많이 매수하면 정원의 의미가 없다.** 정원 = **그 전략으로 동시에 보유하는 단기 매매 종목 수 상한.**

## 목적

전략 X 의 단기 매매 보유 수 + 오늘 X 로 새로 사는 수 ≤ X 의 정원 — 계획(2단계)과 데몬(매수 시점) 두 곳에서 같은 계수로 지킨다.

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

## 변경 대상

- `engine/state.mjs` — 순수 함수 2개 신설(`positionBucket` 옆 · 판정 원천 1벌): `strategyCapacity` · `strategyHeldCount`
- `scripts/build-plan.mjs` — `assignByPriority` 의 `left` 초기값 = 정원 − 그 전략 보유 · 호출부가 보유 계수 전달 · stderr 진단 줄
- `engine/risk.mjs` — `evaluateEntry` 에 전략 정원 검사(단기 매매 후보만)
- `engine/daemon.mjs` — `portfolio` 객체에 메모리 `strategies` 맵을 싣는다(:956 한 줄)
- `frontend/src/components/OperatingRulesCard.tsx` · `gui/renderer/src/shared/components/OperatingRulesCard.tsx` — 각주 1문장(두 트리 바이트 동일)
- 주석 정정(거짓이 되는 문장): `gui/main/operatingRules.ts:50` · `frontend/src/lib/types.ts:243` · `gui/renderer/src/types/daemon.d.ts:415` — *"이쪽이 데몬의 진입을 실제로 막는 값"* → 둘 다 막는다
- `docs/ARCHITECTURE.md` §4.3 — `strategy_key` 한 줄(전략 정원 계수의 원천 · 진입 당시 확정)
- `state/positions*.json` — **스키마 변경 없음 · 마이그레이션 불필요**(F3 필드를 읽기만 한다)
- `scripts/test-gate.mjs` — `G-CL1~5` 신설 · `G-Z11` 의 `FOOTNOTE` 상수 갱신

**하지 않는 곳(명시):** `apply-plan`(F6 — 보유를 모르고, 전략 하나 초과로 계획 **전체**를 거부하면 월간 보유까지 죽는다 · 데몬 검사가 모든 경로를 덮는다) · `allocateCandidates`·`freeSlots`(국면 축 · 무변경) · `strategyEligible`(⛔ 보유를 넣지 마라 — 1단계 `screen-candidates` 가 같은 함수를 쓰므로 Q2 결정이 몰래 바뀐다) · 손절·익절·트레일링·EOD·일일손실·rollover·sync·미러 전부 무접촉.

## 규칙 (결정론)

### R1. 정원 판독 — `strategyCapacity(strategy)`
1. `Number.isInteger(strategy?.max_positions) && strategy.max_positions >= 0` → 그 값
2. 그 밖(부재·문자열 `"3"`·소수·음수·`strategy` 부재) → `null`
3. 소비자는 `null` 을 **0 자리**로 쓴다(그 전략 신규 0 · fail-closed). ⛔ `Number(v) || 0` 세탁 금지 — 현행 F1 의 `"3"` → 3 을 **의도적으로** 0 으로 바꾼다(F9 · 손편집 손상만 해당 · CLAUDE.md "설정값을 안전하게 고치면" 함정).

### R2. 보유 계수 — `strategyHeldCount(holdings, strategyKey, strategies)`
1. 대상은 `positionBucket(p) === 'satellite'` 인 포지션만. 월간 보유는 세지 않는다(F7 · BY 몫 정의 1벌).
2. `pendingOrder` 가 있는 포지션(미확정 매수·매도 대기)도 **센다** — 낙관적 포지션이 곧 보유다. 익일 시가 청산 예약(`eodExit`)이 걸린 포지션도 체결로 사라지기 전까지 센다(국면 상한 `freeSlots` 와 같은 규약).
3. `p.strategy_key === strategyKey` 면 +1.
4. **귀속 불명** = `typeof p.strategy_key !== 'string'` 또는 `!Object.hasOwn(strategies, p.strategy_key)` (null · 빈 문자열 · ② 이전 사람 문자열 · 삭제된 전략 키). 처리는 **§Q1** — 권고 (B): 모든 전략의 계수에 +1.
5. `strategies` 가 객체가 아니면 호출하지 않는다(호출자 책임 · R4-2).
6. 드라이런 파티션: 별도 판정 없음 — 호출자가 이미 자기 파티션의 포지션을 넘긴다(`build-plan` 은 `positionsPath(dryRun)` · 데몬은 자기 `positionsData`). ⛔ 두 파티션을 합산하지 마라.

### R3. 계획 — `build-plan`
1. 호출부(7-E)에서 활성 전략마다 `heldByKey.set(x.key, strategyHeldCount(holdings, x.key, strategies))` 를 만들어 `assignByPriority` 의 **6번째 인자**로 넘긴다.
2. `assignByPriority` 의 `left` 초기값 = `Math.max(0, (strategyCapacity(x.strategy) ?? 0) − (heldByKey?.get(x.key) ?? 0))`.
   - 6번째 인자 부재는 기존 4·5인자 호출 호환용(=보유 0)이다. **운영 호출부는 반드시 넘긴다** — `G-CL4` 가 소스로 잠근다.
3. 소진 시 동작은 현행 그대로 — 다음 전략으로 넘어가고, 어느 전략에도 못 들어가면 기존 `STRATEGY_UNASSIGNED`(라벨 *"전략 배정 실패(정원·미적격)"*). **새 사유 코드 없음**(R6).
4. stderr 진단(계획 파일·텔레그램 아님): 보유가 1 이상인 활성 전략마다 1줄 `전략 <key> 정원 <cap> · 보유 <h> → 오늘 잔여 <left>` · 귀속 불명 ≥1 이면 `⚠️ 전략 귀속 불명 단기 보유 <n>건(<티커들>) — <Q1 처리>` 1줄.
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

| 위치 | 계수 | 정원 판독 | 비고 |
|------|------|-----------|------|
| `build-plan::assignByPriority` | `strategyHeldCount` | `strategyCapacity` | 주 판정 |
| `risk.mjs::evaluateEntry` | `strategyHeldCount` | `strategyCapacity` | 이중 방어 |
| `apply-plan` · `allocateCandidates` · `freeSlots` · `strategyEligible` · `screen-candidates` | — | — | **무변경**(위 "하지 않는 곳") |

두 위치가 **같은 함수 2개**만 쓰므로 정상일에는 `계획 후보 수(X) ≤ 정원 − 보유(X)` → 데몬이 j번째 진입 시 `보유 + j < 정원` 이 성립해 거부가 생기지 않는다. 갈라지는 것은 R4 의 ①~③(계획 밖 경로)뿐이고 그때 데몬이 막는 것이 의도다.

### R6. 사유 코드
새 `PLAN_SKIP_REASON` 코드를 **만들지 않는다.** 정원 소진은 기존 `STRATEGY_UNASSIGNED` 라벨(*정원·미적격*)이 이미 말하고, 보유 수치는 R3-4 stderr 가 준다. → `G-AV1` 영향 없음(ⓐ pushSkip 27곳 · ⓑ 코드 집합 · ⓖ 16코드 길이 전부 불변). ⓓ 의 "4인자 호환" 은 6번째 인자가 선택이라 유지.

### R7. 표시
각주 1문장만 바꾼다(라벨 `정원` 은 그대로 — `G-Z11 ⓓ`·후보 `AE` 무접촉):
- 옛: *전략 정원은 그 전략 하나에 배정되는 종목 수이고, 국면 동시보유 상한은 … — 정원의 합이 상한보다 커도 상한에 도달하면 신규 진입이 멈춥니다.*
- 새: *전략 정원은 그 전략으로 동시에 보유하는 단기 매매 종목 수의 상한이고, 국면 동시보유 상한은 그 국면일 때 단기 매매 보유 종목 수의 상한입니다(월간 보유는 따로 셉니다) — 정원이 찬 전략은 그 전략만, 국면 상한에 도달하면 단기 매매 전체의 신규 진입이 멈춥니다.*
- `G-Z11` 의 `FOOTNOTE` 상수를 새 문장으로 · `'배정되는 종목 수'` 0건 단언 1줄 추가. `(월간 보유 제외)`·`CAP_TITLE` 카운트는 무변경(각주에 `(월간 보유는 따로 셉니다)` 는 남고 `(월간 보유 제외)` 는 안 들어간다).

## 불변식

- 정원은 **매수 게이트**다 — 이미 정원을 넘긴 보유(정원을 줄인 경우 · CL 이전 누적)를 **팔지 않는다**(§Q3).
- 손절·익절·트레일링·일일손실·EOD·rollover 경로 무접촉. `evaluateEntry` 는 매수 전용이다.
- 월간 보유는 전략 정원 계수·판정 양쪽에서 제외(R2-1 · R4-3).
- 귀속 불명을 **조용히 0 으로 접지 않는다** — Q1 결과대로 세고 stderr 로 드러낸다.
- 정원 손상은 0 자리(fail-closed) · `strategies` 맵 자체 부재(데몬)는 검사 생략(`:962` 규약).
- 계수·정원 판독의 소유자는 `engine/state.mjs` 의 두 함수 하나씩 — ⛔ 사본 금지.

## 토큰 영향

LLM 호출 증감: **+0회/일**(룰 기반). KIS: **+0**(F5 — 정원이 찬 날은 오히려 시세 조회가 준다). 텔레그램: +0. Supabase: +0. **제0원칙 해당 없음.**

## 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| R1~R6 · 주석 정정 · ARCHITECTURE §4.3 · `G-CL1~5` | trading-engineer |
| R7 각주 2벌 · `G-Z11` 상수 | dashboard-designer (engineer 가 함께 해도 된다 — 문자열 2곳) |
| 리뷰(`order:` `stoploss:` `guess:` `bug:` 축 — 특히 월간 보유 면제·드라이런 파티션) | code-reviewer |
| 커밋·배포(사용자 요청 시 · **두 PC 같은 날 배포** — 옛 빌드 데몬은 R4 를 모른다) | git-release-manager |

## 검증 방법 (게이트 · 역주입은 `exit code` 로만)

- **G-CL1** 순수 값: `strategyCapacity` — `3→3 · 0→0 · "3"→null · 1.5→null · -1→null · undefined→null` / `strategyHeldCount` — 월간 보유 제외 · 정확 키 일치 · `pendingOrder` 포함 · 귀속 불명 5종(null·''·숫자·사람 문자열·삭제 키)이 Q1 결과대로.
- **G-CL2** `assignByPriority`: 정원 2·보유 2 → 그 전략 배정 0 · 다음 전략이 받는다 / 정원 3·보유 1 → 2건 / 정원 `"3"` → 0건 / 6번째 인자 부재 → 현행과 동일.
- **G-CL3** `evaluateEntry`: 단기 후보 보유=정원 → `null` · 보유<정원 → 시그널 / **월간 보유 후보는 `core-monthly-factor` 정원 0 이어도 시그널**(F7) / `strategies: null` → 현행과 동일 / 맵에 없는 키 → `null`.
- **G-CL4** 배선 소스 grep + 값 단언 동반: `build-plan` 운영 호출부의 `assignByPriority(` 가 6인자 · `assignByPriority` 본문에 `|| 0` 세탁 0건 · `daemon.mjs` 의 `portfolio` 리터럴에 `strategies` 포함 · `risk.mjs` 의 검사가 `bucket === 'satellite'` 조건 안.
- **G-CL5** 표시: 두 `OperatingRulesCard` 에 `배정되는 종목 수` 0건(`G-Z11` 갱신과 함께).
- **역주입**(각각 해당 게이트 exit ≠ 0 확인 후 원복): ① R3-2 보유 차감 제거 ② R4-2 검사 제거 ③ R4-3 월간 보유 면제 제거 ④ Q1 규칙 뒤집기 ⑤ 운영 호출부 6번째 인자 제거.
- 전체: `node scripts/test-gate.mjs` 초록 · `npm --prefix gui run build:renderer`·`build:main` 통과 · `npx tsc --noEmit`(frontend).
- 실물(다음 거래일 2단계): 보유가 있는 전략이 있으면 stderr `전략 <key> 정원 … 보유 … 잔여` 줄과 계획의 전략별 후보 수 ≤ 잔여를 대조 → 아카이브.

## §Q — 사용자 판정 필요

- **Q1. 귀속 불명 단기 보유(`strategy_key` 가 없거나 현재 전략 맵에 없는 키)를 어떻게 세나?**
  - (A) 어느 전략에도 세지 않는다(국면 상한만 센다) — 그 포지션만큼 정원을 넘을 수 있다.
  - **(B) ★ 권고: 모든 전략의 보유 계수에 +1** — 보수적. 대가는 그 포지션이 청산될 때까지 각 전략 자리가 1씩 준다. 발생원은 ② 이전 옛 원격 행·손편집·삭제된 전략(F4)뿐이라 빈도는 낮고, stderr 로 드러난다.
- **Q2. 1단계(`screen-candidates` 15건 정렬)도 정원이 찬 전략을 "부합"에서 빼나?** (W-3 `strategyEligible` 과 같은 축)
  - **(A) ★ 권고: 이번에는 다루지 않는다.** 이유 ① 08:00 보유는 09:03 보유와 다르다 — 09:00 시가 청산(`eodExit NEXT_OPEN`·LW·F·CA)으로 자리가 생길 수 있어 08:00 에 빼면 생길 자리의 후보를 미리 버린다 ② 정렬은 판정이 아니고, 찬 전략에만 맞는 행은 2단계에서 다른 전략에 맞으면 그대로 배정된다 ③ 1단계에 포지션 판독(실패 분기)을 새로 붙인다. 관측(🔬)에서 찬 전략 전용 행이 15건을 실제로 잠식하면 별도 후보로 연다.
  - (B) `screen-candidates` 가 포지션을 읽어 정원 찬 전략을 부합 키에서 뺀다(⛔ `strategyEligible` 에 넣지 않고 별도 필터).
- **Q3. 이미 정원을 넘긴 보유(정원을 줄였거나 CL 이전 누적)는?**
  - **(A) ★ 권고: 팔지 않는다 — 신규 매수만 막는다.** 판정 문구("정원보다 많이 **매수**하면")와 같은 축이고, 청산 경로를 새로 만들면 리스크 로직(손절선 무관 매도)이 하나 더 생긴다.
  - (B) 초과분 익일 시가 청산 예약 — 별도 스펙 필요(CA·Y-2 수준).

## 비범위 관측(이번에 고치지 않는다)

- 배정이 시세 조회보다 앞이라(F5) **시세·가격선 단계에서 버려진 후보도 그 전략의 잔여를 소진한다** — 계획에 담기는 수가 잔여보다 적을 수 있다(안전 방향 · 현행 동작). 손대려면 별도 후보.

> 면책: 본 문서는 모의투자 시스템의 설계 문서이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
