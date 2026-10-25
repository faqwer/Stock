# 후보 CQ — 새틀라이트 전략 정원은 **검사를 통과한 후보만** 차지한다

상태: ✅ **종결 2026-10-25** (§6 실물 통과 — 10-22 mini_pc) · 등록 2026-10-21 · 크기 S · 🚨 리스크 로직(`build-plan` 2단계) · 근거 실측: 백로그 대장 `CN` 행(10-21 mini_pc)

## 1. 문제

`scripts/build-plan.mjs` 7-E 는 `assignByPriority(satelliteInputs, …)` 로 **전 후보를 먼저 배정**하고 그 뒤 루프에서
세션 → 시세 → 상태 → 진입 기준가 → `planCandidate` → 재무 순으로 거른다. 정원(`left`)은 배정 시점에 차감되고
검사 탈락 후보가 돌려주지 않는다. 10-21(DOWNTREND · 전략 1개 · 정원 2): 1·2번이 `STATUS_EXCLUDED`·`FINANCIAL`
로 빠진 뒤 나머지 13건이 `STRATEGY_UNASSIGNED` → 계획 0 → 2단계 실패. 손실 위험은 0(진입 0 방향)이지만 ④ 이후
모든 국면에서 정원이 찬 전략에 같은 낭비가 있다.

## 2. 규칙 (방향 ⓐ 확정)

- **R1** 배정과 검사를 한 바퀴로 돈다 — 후보마다 `assignByPriority([c], …, occupied)` 로 그 순간의 잔여 정원으로 배정 →
  기존 검사 → **통과했을 때만** `occupied[strategyKey] += 1`. 탈락은 정원을 차지하지 않고 다음 후보로 넘어간다.
  입력 순서 = 우선순위는 그대로다.
- **R2** `occupied` 의 초깃값은 `heldByKey`(CL R3 보유 계수 · 귀속 불명 포함) 사본이다 — 정원 = 보유 포함 동시 보유
  상한(`CL`)은 그대로다. ⛔ 정원 검사를 빼지 마라 · ⛔ 국면 상한(`satSlots`)과 합치지 마라 — 상한은 여전히 별도 `break`.
- **R3** 배정·사유 코드의 소유자는 `assignByPriority` 그대로다(새 코드 0 · `pushSkip` 지점 수 불변 · `G-AV1`).
- **R4** 루프는 순수 헬퍼 `fillSatellites(inputs, activeStrategies, regimeName, skipped, reasons, heldByKey, slots, tryPlan)`
  가 소유한다 — `tryPlan(c)` 는 기존 검사 본문(계획 후보 또는 `null`). 값 단언이 배선을 잴 수 있게 하기 위함이다.
- **R5** 하락장 상수(2 · 20%)·`allocateCandidates`·`apply-plan`·`evaluateEntry` 무변경(`BY` 다섯 곳 축 불변 —
  `priced` 의 단기 수 ≤ `satSlots` 그대로).

## 3. 비용 (제0원칙)

KIS 호출은 **정원이 남아 있는 동안 탈락한 후보 수만큼만** 는다(탈락 1건당 시세 1~2(재시도) · 재무 캐시 미스면 +6 — 1단계가
재무 캐시를 워밍한다). 전 전략 정원이 차면 `assignByPriority` 가 빈 배열을 돌려 조회 0 이다. **최악**(시가 미형성·재무 캐시
미스가 전 후보에 겹친 날)은 후보 15건 전부가 시세·재무를 타 **약 +120건/일**(KIS 임대 guest 칸 · 하루 1회 2단계)이다 —
다만 정원 합이 후보 수 이상인 국면(출하 기본)에서는 옛 코드도 같은 15건을 조회했으므로 증가분은 정원이 작은 날(하락장 등)에
한정된다. ✅ **사용자 승인 2026-10-21** — "KIS 호출은 무과금이면 승인" (KIS Open API 는 건당 과금이 없고 초당 한도만 있다 · 한도는 limiter 임대가 소유).

## 4. 비범위

- 전략 의존 탈락(`ENTRY_REF_MISSING`·`PLAN_REJECTED`) 후보를 **다음 전략**으로 재시도하지 않는다(현행과 같다).
- `allocateCandidates` 의 예산 탈락은 정원과 무관한 축이다(8단계).
- `satSlots` 를 채운 뒤 남은 후보는 **집계되지 않는다**(옛 코드는 일괄 배정이 먼저 돌아 정원 초과분을 `STRATEGY_*` 로 셌다 · `satSlots=0` 인 코어 전용 날도 단기 사유 0건). 진단만의 차이다 — `premarket.mjs` 실패 알림은 `accepted===0` 일 때만이고 Σcount===skipped 정합은 둘 다 `pushSkip` 에서 와서 유지된다.

## 5. 게이트

- **G-CQ1 ★★ 값** — 정원 2 · 전략 1 · 후보 4 · `tryPlan` 이 1·2번을 `null` → 결과 3·4번 · `STRATEGY_UNASSIGNED` 0 ·
  대조군: 4건 전부 통과면 1·2번만 · 정원 2. 보유 계수 승계(보유 1 → 1건) · `slots` 상한 · 전 전략 찬 날 `tryPlan` 호출 0.
- **G-CQ2 ★ 배선** — main 이 `fillSatellites(satelliteInputs, activeStrategies, regime, skipped, reasons, heldByKey, satSlots,` 로 부르고
  `assignByPriority(satelliteInputs` 일괄 호출이 0 · 헬퍼 안에서 `occupied.set` 이 `await tryPlan` **뒤**.
- **역주입** — 헬퍼에서 차감을 `tryPlan` 앞으로 옮기면 G-CQ1 이 exit 1.
- 기존 배선 게이트(`G-W` D-8 ⓒ · `G-N11b` · `G-CL4`)의 호출 리터럴을 새 호출로 갱신한다(성질은 같다).

## 6. 실물 확인

다음 DOWNTREND(하락장 매핑 켬) 거래일 09:03 — 상위 후보가 상태·재무로 빠져도 계획 후보 ≥ 1 이면 `CN` ③ 재관측과 함께 닫는다.

✅ **통과 2026-10-22 (mini_pc · DOWNTREND · 하락장 매핑 켬 · 2단계 09:03:00→09:03:55 exit 0).** 15건 중 상위 4건이 빠졌다 — `000650` 시장경고(투자경고) · `000520` 재무(영업이익 2분기 연속 적자) · `096770`·`373220` 손절가 ≥ 현재가(`CS-1`) — 그래도 정원 2 가 뒤의 `000250`·`000100` 으로 채워져 계획 후보 2(전부 `downtrend-rs-breakout`). 10-23 도 후보 2(`000650` 제외 1건). 10-21 의 *13건 `STRATEGY_UNASSIGNED` · 후보 0* 재발 없음.
