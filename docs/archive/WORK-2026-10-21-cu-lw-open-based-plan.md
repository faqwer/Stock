# 후보 CU — LW 계열의 계획 기준가를 **2단계 당일 시가 기준 목표가**로 잡는다

상태: ✅ **종결 2026-10-28 — 실물 통과**(DOWNTREND `downtrend-rs-breakout` 2건 · `028050` trigger 64,900 = ceilToTick(KRX 시가 63,000 + (63,900−60,100)×0.5) · `000100` trigger 81,200 = ceilToTick(KRX 시가 80,100 + (81,800−79,700)×0.5) · `INTRADAY_TRIGGER_SKIP` 0 · 데몬 *maxPrice 초과* 0 · `000100` 진입 도달(09:34 12주 @81,200) · ⚠️ 대조 시가는 **KRX 단독**이어야 한다 — 네이버 시세 화면은 KRX+NXT 통합이라 `000100` 시가가 79,600 으로 보였다(NXT 프리마켓) · KIS `stck_oprc` 는 KRX) · 구현·리뷰 통과(차단 0) · 커밋 · 등록 2026-10-21 · 크기 S · 🚨 리스크 로직(`build-plan` 기준가 축 · `strategyRules` 진입가 산식) · 진행 승인: 사용자 2026-10-21 *"래리 윌리엄스 원래 공식도 당일 시가 기준이니까 수정하는게 맞는거 같아 진행해줘"* · 선행: `CT`(`6196996`) 커밋 위에 얹는다

## 1. 관측 · 원인

- 2026-10-21 mini_pc · DOWNTREND · `396300`·`425040`(`downtrend-rs-breakout`)이 갭상승으로 데몬 `tReal > maxPrice` → 진입 0. `CT` 는 그런 후보를 `build-plan` 에서 미리 빼기만 했다(계획 값 불변).
- 근본 원인: LW 계열(`LW_TRIGGER_KEYS` = `volatility-breakout-lw`·`downtrend-rs-breakout`)의 계획 기준가가 **08:30 설계 시절의 추정식** `prevClose + (prevHigh−prevLow)×LW_K` 다(`strategyRules.mjs::lwTriggerFrom`). 래리 윌리엄스 원전 목표가는 `당일 시가 + 전일 레인지×K` 이고, 데몬은 장중에 그 값(`tReal`)으로 올린다. 그래서 계획의 `maxPrice = 추정치×1.01` 이 **원전 목표가가 아닌 값**을 기준으로 그어져, 시가가 전일 종가보다 약 1% 넘게 높으면 원전 목표가가 창 밖에 놓인다.
- 지금 2단계는 09:03 이고 `build-plan` 은 `quoteIsLive(q) = q.open > 0` 을 통과한 시세만 쓴다. **계획 시점에 당일 시가를 안다** — 추정할 이유가 사라졌다.

## 2. 목적

LW 계열의 `ref`(= `entry.triggerPrice` = `entry.splits[0].price`)를 2단계에서 **`ceilToTick(시가 + 전일 레인지×LW_K)`** 로 잡는다. `planCandidate` 의 손절·익절·`minPrice`·`maxPrice`(=`ref×1.01`)·R:R 이 그 `ref` 로 함께 그어진다(본문 산식 0줄 변경).

## 3. 판정 규칙 (결정론)

- **R1 산식 1벌 — `engine/strategyRules.mjs` 에 순수 함수 `export function lwTriggerAtOpen(ind, open)`.**
  - `open`·`ind.prevHigh`·`ind.prevLow` 가 **셋 다 유한 양수 number**(`typeof === 'number'` · `Number.isFinite` · `> 0` — 현 `intradayTrigger.mjs` 의 `pos` 와 같은 의미)면 `open + (ind.prevHigh − ind.prevLow) × LW_K`, 아니면 `null`.
  - 위치 근거: `LW_K`·`triggerFrom` 의 소유자가 `strategyRules` 이고, `intradayTrigger.mjs` 는 이미 `strategyRules` 를 import 한다. 함수를 `intradayTrigger` 에 두면 `strategyRules`(LW 규칙의 `triggerFrom`)가 `intradayTrigger` 를 import 해야 해서 **순환 import** 가 생긴다.
  - ⛔ 이 식을 다른 파일에 쓰지 마라. 옛 `lwTriggerFrom`(prevClose 추정식)은 **삭제**한다(소비자 0이 된다 — §3 R6).
- **R2 LW 두 규칙의 `triggerFrom` = `lwTriggerAtOpen`** (같은 함수 참조 1개 · `G-CN3` 의 동일성 단언 유지). `triggerFrom` 의 계약을 `(ind, open)` 으로 넓힌다 — 비-LW 6규칙은 두 번째 인자를 **읽지 않는다**(코드 0줄 · 헤더 주석에 계약 1줄).
- **R3 `resolveEntryRef(strategyKey, indicators, quotePrice, market, open)`** — 5번째 인자 추가 · 본문은 `rule.triggerFrom?.(indicators, open)` 한 군데만 바뀐다. 이후(`!Number.isFinite(trigger) || trigger <= 0` → `ref: null` · `ceilToTick` 올림)는 그대로.
  - `open` 을 안 넘긴 호출은 LW 계열에서 `ref: null`(*돌파 기준가 산출 불가*) → 후보 제외. 비-LW·`LIMIT_ON_DIP`·규칙 없는 키는 결과 불변.
- **R4 호출부 `build-plan.mjs` 7-E `tryPlan`** — `resolveEntryRef(c.strategyKey, c.indicators, q.price, market, q.open)`. `q` 는 같은 콜백이 이미 받은 시세(`quoteIsLive`·`priceIsSane`·`screenStatus` 통과분). KIS 호출 증가 0.
- **R5 폴백 금지 — 시가·지표를 모르면 그 후보는 오늘 안 산다 (`ENTRY_REF_MISSING`).** 추정식으로 되돌아가지 않는다. 근거:
  ① 데몬이 같은 조건(시가·지표 결측)에서 **그날 제외**한다(`resolveIntradayTrigger` *"LW 목표가 산출 불가"*) — 추정치로 계획을 세우면 데몬이 확정적으로 버릴 후보가 정원을 차지한다(= `CT` 가 고친 결함의 재현).
  ② 운영규칙 1(가격 추측 금지) — 시가를 전일 종가로 근사하는 것이 바로 추측이다.
  ③ 도달성: `quoteIsLive` 가 `q.open > 0` 을 앞에서 보장하고 `prevHigh`·`prevLow` 는 두 규칙의 `requiredIndicators` 라 배정 단계에서 걸러진다 → 남는 경로는 `q.open` 이 number 가 아닌 응답뿐이다(방어 분기).
- **R6 다른 호출부 영향.**
  - 월간 보유(코어 7-C): `resolveEntryRef` 를 부르지 않는다(`ref = q.price`) → 무변경.
  - `apply-plan`: `resolveEntryRef`·`triggerFrom` 판독 0 → 무변경. 마지막 게이트의 `triggerPrice ≤ maxPrice`·`splits[0] ≤ maxPrice < tp1`·`stop < minPrice` 는 `planCandidate` 가 같은 `ref` 로 그으므로 구조적으로 통과(현행과 같은 정합).
  - LLM 비상 경로(`trade-strategist` 손 초안): `triggerPrice` 를 에이전트가 직접 쓴다 → 무변경. 데몬 규칙 3·4 가 그 계획을 그대로 처리한다.
  - **1단계(08:00 `screen-candidates`)**: `triggerFrom` 호출 0건(리포 grep 확인 · `strategyEligible`·정렬도 미사용) → **무변경.** ⛔ 1단계에 LW 목표가 계산을 새로 넣지 마라(시가가 없다 — 추측이 된다).
  - `scripts/analysis/entry-fill-study.mjs`(분석 · 게이트 미등록): LW 블록의 `rule.triggerFrom(ind)`·`resolveEntryRef(LW, ind, prevClose, market)` 2곳에 `today.open` 을 넘긴다. 안 고치면 LW 계획이 전부 `null` 이 되어 **분석이 조용히 0건을 낸다**. 터틀 블록은 무변경.
- **R7 데몬 무변경(안전망 유지).** `resolveIntradayTrigger` 의 로직·시그니처·규칙 3(`max(planned, tReal)` · 올리기만)·규칙 4(`maxPrice` 초과 skip · ⛔ `maxPrice` 를 올려 맞추지 마라) 그대로. 바뀌는 것은 `tReal` 계산을 R1 함수 호출로 바꾸는 것뿐이다(`const tReal = lwTriggerAtOpen(candidate?.indicators, quote?.open)` · `null` 이면 기존 *"LW 목표가 산출 불가 — 그날 제외"* · 바이트 동치 판정). 미사용이 되는 `LW_K` import 는 지운다.
  - **같은 시가면 no-op 임의 증명:** `ref = ceilToTick(tReal) ≥ tReal` → `max(ref, tReal) = ref`(트리거 불변 → 데몬은 사본을 만들지 않는다) · `maxPrice = ceilToTick(ref×1.01) ≥ ref` → 규칙 4 skip 0. `q.open` 은 하루 불변이라 재기동에도 같다(G-D31b).
- **R8 `CT` 검사 유지 · 순서 유지.** `tryPlan` 순서 `planCandidate → applyDerivedLines → CS(quoteLineViolations) → CT(resolveIntradayTrigger) → 재무` 그대로. CU 이후 룰 경로에서 CT 는 R7 증명대로 **구조적 no-op**(시가가 number 가 아닌 응답에서만 발동)이지만 안전망으로 남긴다 — 계획과 데몬이 갈라지는 미래 변경을 잡는 자리다.
- **R9 청산선 파생(§6.3) 정합.** LW 두 규칙은 `deriveLines: null` → `applyDerivedLines` 는 % 선 그대로 통과(파생 0). 파생 층이 받는 기준은 `r.candidate`(새 `ref` 로 그어진 선)이므로 축이 하나다. `rollover-lines`(§6.3.2)는 보유 포지션 축이라 무관.
- **R10 CS 는 새 `ref` 의 선으로 잰다.** 09:03 이후 현재가가 새 손절선 이하·새 1차 익절선 이상이면 `QUOTE_OUTSIDE_LINES` 로 후보 단위 제외 — 현행 술어 그대로(코드 0줄).

## 4. 불변식

- §8.2.1 판정 ⓐ(주문가 = 트리거가 · 되돌림 지정가) **그대로** — `splits[0].price = triggerPrice = ref`. 오히려 옛 *"LW 한 겹 더"*(트리거만 `T_real` 로 오르고 주문가는 `T_plan` 에 남던 괴리)가 룰 경로에서 사라진다.
- §8.3 규칙 3·4 · `maxPrice = ceilToTick(ref × 1.01)` · `minPrice = floorToTick(ref × (1 + stopLossPct/200))` · R:R 하한 1.5 **계수 무변경**. CU 가 여는 것은 **LW 계열 `ref` 의 원천 하나**뿐이다(사용자 승인). ⛔ 이 변경을 근거로 `maxPrice` 계수·규칙 4·주문가 축을 다시 열지 마라.
- 손절 우선(§6.1)·손절 상향만(§6.4)·하락장 상수(2 · 20%)·정원(`CL`)·국면 상한(`BY`)·`evaluateEntry` 무변경.
- 호가 정렬: 기준가 `ceilToTick` **올림**(G-D23b) — 반틱 산출(레인지 홀수 틱)도 그대로 정렬된다.
- 상태 스키마 무변경 → **마이그레이션 불필요.** 기존 `plan-<날짜>.json`(추정치 기준)은 데몬 규칙 3·4 가 지금처럼 처리한다. 배포 당일 이미 저장된 계획은 그대로 돈다(재생성하지 않는다 · `TODAY_PLAN` 게이트).
- KIS +0 · LLM +0.

## 5. 위험 · 해석

- **갭상승일 — 더 높은 가격에서 진입한다.** 옛 설계에서 그날 제외되던 날(§8.4.1 표본 판정일의 36.0%)이 진입 가능해진다. 손절·익절·상한이 전부 새 `ref` 기준이고 주문가 = `ref` 라 **계획 R:R = 실현 R:R** 이 보존된다(익절폭이 깎인 자리에서 시작하는 것이 아니다 — `maxPrice` 가 막는 위험은 그대로 막힌다). 수량은 `budget/ref` 라 % 위험도 같다.
  - 참고 근거(아카이브 ⑤ §8.4.1 · `exitMode = next-open` · 표본 한계 §8.4.3): 반사실 A(옛 skip 일에 `T_real` 로 진입했다면 · 99건) **−0.128%** vs B(실제 진입일 · 151건) **−0.115%** — 차이 +0.013%p 로 노이즈 수준. 즉 **CU 가 새로 여는 날들이 기존 진입일보다 나빴다는 증거는 그 표본에 없다**. ⛔ 이 수치를 LW 절대 성과로 인용하지 마라 · `same-day-close` 수치는 인용 금지(§8.4.3).
- **갭하락일 — 트리거가 낮아진다.** 옛 설계는 데몬이 `max(추정치, tReal) = 추정치` 로 **원전보다 높은** 트리거를 썼다(원전 위반 방향의 보수). CU 는 원전 그대로 `시가 + 레인지×K` 다. 손절선도 새 `ref` 기준으로 내려가므로 `minPrice`·`stop < minPrice ≤ ref` 정합이 유지되고 "진입 즉시 손절" 경로는 열리지 않는다. 대가: 하락 출발일 진입 빈도가 늘 수 있다 — 원전 공식이 의도한 동작이다(사용자 승인 원문).
- **§8.4 실측의 해석.** 그 표본은 `ref = 추정치` 설계에서 잰 것이다. CU 이후 `entry-fill-study` 를 다시 돌리면 LW 갭 skip 은 구조적으로 ≈0 이 된다(정의가 바뀌었다 — 성과 변화가 아니다). 아카이브 ⑤ 스펙은 **고치지 않는다**(옛 설계의 사실 기록). 재실행·기록은 비범위(필요해지면 `exitMode=next-open` 으로).
- **장중 늦은 수동 2단계(예: 11:45).** `ref` 는 여전히 시가 기준이고, 현재가가 이미 `maxPrice` 위면 데몬이 되돌림 전까지 진입하지 않는다(다른 BREAKOUT 전략과 같은 동작). 선 밖이면 CS 가 뺀다.
- **`CT` 의 실물 확인 대상이 사라진다.** CU 이후 룰 경로에서 `INTRADAY_TRIGGER_SKIP` 은 나오지 않는 것이 정상이다 → `CT` 의 실물 확인 조건(*"INTRADAY_TRIGGER_SKIP 제외 → 다음 후보 채택"*)은 관측 불가. **CU 커밋 시 `CT` 실물 확인을 "대상 소멸(CU 가 원인 제거)" 로 닫고 아카이브**한다.

## 6. 변경 지점

| 파일 | 위치 | 변경 |
|---|---|---|
| `engine/strategyRules.mjs` | `LW_K` 아래 | R1 `export function lwTriggerAtOpen(ind, open)` 신설 · `lwTriggerFrom` 삭제 · 헤더 `triggerFrom` 계약 `(ind, open)` 1줄 · LW 규칙 주석 *"추정치"* → *"2단계 당일 시가 기준(CU)"* |
| `engine/strategyRules.mjs` | `volatility-breakout-lw`·`downtrend-rs-breakout` | R2 `triggerFrom: lwTriggerAtOpen` |
| `engine/intradayTrigger.mjs` | `resolveIntradayTrigger` 규칙 2 · import · 머리 주석 | R7 `tReal` 을 R1 호출로 · `LW_K` import 제거 · 주석: *"2단계 `build-plan` 이 같은 산식으로 `ref` 를 잡는다(`CU`) — 데몬 재판정·`CT` 검사는 안전망"* · `LW_TRIGGER_KEYS` 주석의 *"LW 추정식"* 정정 |
| `scripts/build-plan.mjs` | `resolveEntryRef` 선언·본문·JSDoc | R3 · 257~262 주석의 *"LW 추정치 `prevClose + range×0.5`"* → *"LW 목표가 `open + range×0.5`"* |
| `scripts/build-plan.mjs` | `tryPlan` 호출부 | R4 |
| `scripts/analysis/entry-fill-study.mjs` | LW 블록 2곳 | R6 `today.open` 전달 · 220행 주석 *"T_plan 고정"* 정정 |
| `scripts/test-gate.mjs` | §7 | 신규·갱신 |
| `docs/ARCHITECTURE.md` | §4.2 `candidates[].indicators` 의 *장중 트리거* 항목(397행 부근) | *"LW 계열의 계획 기준가는 2단계 `build-plan` 이 같은 산식(`strategyRules.mjs::lwTriggerAtOpen`)으로 당일 시가 기준 목표가를 잡는다(`CU`). 데몬 재판정과 `CT` 검사는 안전망이고 같은 시가에서 no-op 이다."* 로 끝 문장 교체 |
| `CLAUDE.md` | ⑤ 계약 절 *호가 정렬* · *진입 창* 2줄 | *"LW 추정치"* → *"LW 목표가"* · 진입 창 항목 끝에 *"LW 계열 `ref` 원천은 2단계 당일 시가 기준이다(`CU` · 2026-10-21 사용자 승인) — ⛔ 전일 종가 추정식으로 되돌리지 마라 · 시가를 모르면 제외(폴백 금지)"* (재발 방지 조항 · 1줄) |

무변경: `apply-plan.mjs` · `daemon.mjs` · `risk.mjs` · `screen-candidates.mjs` · `premarket.mjs` · `.claude/agents/trade-strategist.md`(LW 고유 산식 서술 0건 · *BREAKOUT 은 triggerPrice 기준* 일반 규칙만 있어 그대로 참) · 아카이브 ⑤ 스펙 · `CN` 스펙(104행 서술은 `CN` 아카이브 시 그대로 둔다 — 역사 기록).

## 7. 게이트 (판정은 exit code 로만 · 소스 grep 은 주석 제거본)

**신규**

- **G-CU1 ★★ 값 — 산식 1벌.** `lwTriggerAtOpen({prevHigh:61000, prevLow:59000}, open)`: open 61000 → 62000 · 59000 → 60000 · 60000 → 61000. `open` ∈ {0, −1, NaN, null, undefined, `'61000'`} → `null` · `prevHigh`/`prevLow` 각각 같은 결측 → `null`. LW 두 규칙 `triggerFrom === lwTriggerAtOpen`(참조 동일) · `triggerFrom(ind)`(시가 미전달) → `null`.
- **G-CU2 ★★ 값 — `resolveEntryRef`.** LW 두 키 × {갭상승 · 갭하락 · 동일} × KOSPI: `ref === ceilToTick(lwTriggerAtOpen(ind, open), market)` · `ref ≥ raw` · `ref − raw < tickSize` · 반틱 케이스(레인지 50 · 3만원대 · 50원 호가) 포함. 5번째 인자 누락 → `{ ref: null, reason: /산출 불가/ }`. 비-LW BREAKOUT 5키: `open` 을 1 과 99999 로 바꿔도 `ref` 동일(시가 비의존). `LIMIT_ON_DIP`·규칙 없는 키: `ref === quotePrice`.
- **G-CU3 ★★ 값 — 선 정합 + 데몬 재판정 no-op.** G-CU2 의 각 픽스처로 `planCandidate` → `triggerPrice === splits[0].price === ref` · 손절·익절·`minPrice`·`maxPrice`·R:R 이 `ref` 산식과 일치 · `resolveIntradayTrigger({...cand, indicators}, {open}, key)` 가 `{ triggerPrice: ref, skip: false, reason: null }`(같은 시가에서 트리거 불변 · skip 0). 호가대 경계 1건 포함(`tReal` 49,975 KOSPI → `ref` 50,000 · `maxPrice` 50,500).
- **G-CU4 ★★ e2e — 오늘 관측 반전.** `CT` 하네스(`ctRun` · DOWNTREND · 매핑 `[DT]` · `ctDtInd`) 재사용. ⓐ `GAP`(시가 61000 · 현재가 61500) 2건 → **채택** · `triggerPrice 62000` · `maxPrice`·SL·TP1 은 `ref 62000` 산식값(엔지니어가 실행값 확인 후 단언 — 예상 62700·59500·66400) · `INTRADAY_TRIGGER_SKIP` 0 · `ENTRY_REF_MISSING` 0 · `apply-plan --no-cash-check` exit 0 · 계획 저장 ⓑ 갭하락(시가 59000 · 현재가 59500) → 채택 · `triggerPrice 60000`(옛 추정 61000 보다 낮다 — 원전) ⓒ 채택 후보 각각 데몬 재판정 skip false.
- **G-CU5 ★ 배선(소스).** ⓐ `build-plan.mjs` 에 `resolveEntryRef(c.strategyKey, c.indicators, q.price, market, q.open)` 1건 ⓑ 선언 `export function resolveEntryRef(strategyKey, indicators, quotePrice, market, open)` 1건 · 본문 `rule.triggerFrom?.(indicators, open)` 1건 ⓒ `engine/`·`scripts/`(test-gate·analysis 제외)에서 `(… prevHigh - … prevLow) * LW_K` 형 산식 정확히 1건(위치 = `strategyRules.mjs::lwTriggerAtOpen`) ⓓ `intradayTrigger.mjs` 에 `lwTriggerAtOpen(` 호출 1건 · `LW_K`·`open +` 0건 ⓔ `strategyRules.mjs` 에 `lwTriggerFrom`·`prevClose +` 0건.

**기존 갱신 (성질 유지)**

| 게이트 | 갱신 |
|---|---|
| `G-AH6` | 선언 정규식을 5인자로 · 메시지 *"기준가 축은 CU(LW 원천)만 열렸다"* · `maxPrice` 계수 단언은 **그대로** |
| `G-D23` | 8전략 루프에 `open` 전달 · `rule.triggerFrom(dEntryInd, open)` · 호출부 정규식에 `, q\.open` |
| `G-D23b` | LW 케이스에 `open` 전달(30,450 · 반틱 유지) · 주석 정정 |
| `G-CN3` | 값 단언을 `triggerFrom({prevHigh:110, prevLow:90}, 100) === 100 + 20×LW_K` 로 · 시가 미전달 `null` 1줄 추가 · `0.5` 리터럴 1건 단언 유지 |
| `G-CS2` | `csLive` 의 시가를 **전일 종가 60000 고정**(현재가와 분리)으로 → `ref 61000` 이 유지되어 단언 무변경. ⚠️ 이 수정 없이는 시가 = 현재가라 ①② 의 `ref` 가 따라 움직여 CS 위반이 사라진다(픽스처 의도 = *현재가가 선 밖*) |
| `G-CT1` | **삭제 → `G-CU4` 로 대체**(관측 시나리오가 CU 이후 채택이 정답이다 · 주석에 이관 표기). CT 검사는 룰 e2e 로 도달 불가(R8)라 값 잠금은 `G-D26~28`·`G-CN8`, 배선 잠금은 `G-CT3` 이 소유 |
| `G-CT2` | ⓐ 무변경 · ⓑ 반전 — `volatility-breakout-lw` 갭상승 → **채택** · `triggerPrice 10550`(= `ceilToTick(10200 + 700×0.5)`) · `INTRADAY_TRIGGER_SKIP` 0 |
| `G-CT3`·`G-CT4`·`G-AV1` | 무변경이어야 한다(pushSkip·사유 코드 증감 0 · CT 배선 유지) |
| `G-D25`·`G-D25b`·`G-D26`·`G-D27`·`G-D28`·`G-D31b`·`G-CN8`·`G-CS1`·`G-CS3`·`G-CS4` | **무변경이어야 한다** — 바뀌면 데몬 동작 드리프트 신호 |

**역주입 (각각 exit 1 확인 · 기록)**

① 호출부에서 `q.open` 누락 → G-CU4(LW 후보 `ENTRY_REF_MISSING`) · G-CU5ⓐ ② LW `triggerFrom` 을 prevClose 추정식으로 복원 → G-CU1·2·4 · G-CN3 ③ `intradayTrigger` 에 산식 인라인 사본 → G-CU5ⓒⓓ ④ 시가 결측 시 추정식/현재가로 폴백 → G-CU2(누락 `null`) ⑤ `ceilToTick` → `floorToTick` → G-CU2 · G-D23b ⑥ `maxPrice` 를 추정치 기준으로 계산하거나 올려 맞춤 → G-CU3 · G-AH6 ⑦ 비-LW 규칙이 `open` 을 읽게 변경 → G-CU2(시가 비의존) ⑧ 데몬 규칙 3 `Math.max` 제거 → G-D27 ⑨ CT 검사 삭제 → G-CT3ⓑ(**e2e 로는 안 잡힌다** — R8 명시) ⑩ G-CS2 픽스처 시가 분리를 되돌림 → G-CS2.

회귀: `node scripts/test-gate.mjs` — Linux ❌ 는 O-3 1건만 허용.

## 8. 비범위

- `maxPrice` 계수·규칙 4·주문가 축(§8.2.1) 재판정 · `entry-fill-study` 재실행·수치 갱신 · 아카이브 ⑤ 스펙 수정.
- 1단계 정렬·적격성에 LW 목표가 반영.
- `apply-plan` 에 시가 기준 재검사 추가(룰 경로는 R7 로 정합 · 손 초안은 데몬 안전망).
- 비-LW 돌파 전략의 시가 반영(원전이 전일 캔들 기준이다).

## 9. 토큰 · 비용 영향

LLM 호출 증감 **+0회/일**(룰). KIS **+0**(같은 `q` 재사용). 간접 — 옛 skip 후보가 채택되면 정원이 빨리 차 오히려 시세·재무 조회가 줄 수 있다.

## 10. 배정

| 작업 | 담당 |
|---|---|
| R1~R7 구현 · 주석 정정 · `entry-fill-study` 2곳 · G-CU1~5 · 기존 게이트 갱신 · ARCHITECTURE 1문장 · CLAUDE.md 2줄 | `trading-engineer` |
| 리뷰(`money:` 호가 올림 · `guess:` 폴백 부재 · `stoploss:` 선이 같은 `ref` 기준 · `order:` 주문가 = 트리거 · 산식 사본 0) | `code-reviewer` |
| 커밋(사용자 요청 시) · `CT` 실물 확인 "대상 소멸" 처리·아카이브 · 🔬 대장 ② 에 `CU` 행 추가 | `git-release-manager` |

## 11. 검증

- 개발: `node scripts/test-gate.mjs`(G-CU1~5 ✅ · 역주입 10건 exit 1 기록) · 수동 `build-plan` 은 `STOCK_ROOT` 임시(실제 계획 저장 금지 — CLAUDE.md 함정 절).
- 실물(🔬 대장 ② · LW 계열이 활성인 아무 거래일 2단계): 계획의 LW 후보마다 `entry.triggerPrice === ceilToTick(그날 시가 + (prevHigh − prevLow) × 0.5)`(시가는 KIS 일봉/HTS 대조) · `screening.reasons` 에 `INTRADAY_TRIGGER_SKIP` 0 · 그날 데몬 로그에 계획 후보의 *"유효 트리거가 maxPrice 초과"* 0건 · 갭상승 LW 후보가 있었다면 채택·진입 판정까지 도달.

> 면책: 본 문서는 모의투자 시스템의 설계 문서이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
