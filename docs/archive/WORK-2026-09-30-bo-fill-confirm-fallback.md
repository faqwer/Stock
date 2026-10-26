# 스펙: 후보 BO — 체결 조회 상세 행이 없을 때의 체결 확정 대체 경로

> 상태: ✅ **종결 · 아카이브 2026-10-26(`BU` 실물 통과와 동반)** · ✅ **커밋 (2026-09-30 · 2회차)** — 리뷰 2회(1회차 차단 1 `guess:` 규칙 2 `O==Q` 누락 → 수정 · 단계 2 `f==0` 동일 구멍 개발자 발견·수정 → 2회차 차단 0) · `G-BO1~11` · test-gate 731 · **live 선결 해제** · ⏳ pending 이 생기는 모의 거래일 1일 관찰 후 아카이브 → ✅ **아카이브 조건(pending 발생일)은 10/06 desktop 003160 에서 충족 — `BU` 와 함께 아카이브한다**([BU 스펙](WORK-2026-10-06-bu-canceled-zero-isolation.md) §11 · 실측 대장 ④ `BO` 행 삭제 2026-10-14) · 사용자 판정 §13 Q1~Q4 수용
> 1회차 사용자 판정 중 **Q1(유령 수용)은 폐기**, **Q2(부분체결·두 번째 주문은 해제로만)는 이 회차가 흡수 → 재질문(§13)**. 연속조회 부재 = 별도 후보 `BQ`(유지).
> 등록: [백로그 후보 BO](../WORK-NEXT-backlog.md) · 실운영 전 선결 과제 `### BO`

## 1. 목적

체결 조회 `output1` 에 행이 없어도 **KIS 값 두 원천(체결 요약 · 잔고 증분)으로 체결을 확정한다.** 확정하지 못한 잔여 경우에는 **포지션을 지어내지도 지우지도 않고** 가드를 유지한 채 경보·재시도한다.

## 2. 사실 (실측 · 코드 확인 2026-09-30)

| # | 사실 | 출처 |
|---|------|------|
| F1 | 13:26:57 `028050` 166주 지정가 매수 즉시 전량 체결. `inquire-daily-ccld` `rt_cd 0` · `msg_cd 70070000` · **`output1` 0건** · `output2 = {tot_ord_qty 166, tot_ccld_qty 166, tot_ccld_amt 7943100, pchs_avg_pric 47850}` | 오케스트레이터 실측 |
| F2 | `resolvePendingOrders` 는 `output1` 의 `orderId` 로만 매칭 → 행이 없으면 영구 pending | `executor.mjs:363` |
| F3 | pending 종목은 보유 판정 루프에서 건너뛴다(`daemon.mjs:996`) · 일일손실 청산도 제외(`risk.mjs:313`) | 코드 |
| F4 | 주문번호 있는 pending 은 시간 상한이 없다(미확정만 180초) | `executor.mjs:429` |
| F5 | `cancelStalePendings` 는 *"정정/취소할 수량이 없습니다"* 를 실패로 세고 3회 뒤 **거짓** *"잔량이 감시 밖"* 경보 · 시장가는 취소 대상 아님 | `daemon.mjs:1298~1354` |
| F6 | 미확정 **매수** 만료는 포지션을 **제거**한다(체결됐다면 보유가 로컬에서 사라짐 · 재매수 후보가 됨) | `executor.mjs:457` |
| F7 | 취소 예외는 `msg1` 만 싣는다 — ⓐ 의 `msg_cd` 미측정 | `order.mjs:175` |
| F8 | 매도 수량 원장 `heldQtyByTicker`: 기동 잔고 `hldg_qty` 스냅샷 + 확정 체결 · `null` = 미지 · **없던 키를 만들지 않는다**(→ 오늘 새로 산 종목은 키가 없다) | `daemon.mjs:433~469` |
| F9 | **`dailyPnlPct` 는 모든 포지션의 `(lastPrice − avgPrice) × qty` 를 더한다** — pending 매수의 **낙관 수량**도 포함된다(오늘도 pending 수 초 동안은 그렇다 · 1회차 유령은 그것을 **영구화**했다) | `daemon.mjs:1554` |
| F10 | 슬롯 판정은 `positions.length` · 다음 날 `rollover`·`settle-day`·`apply-plan` 이 `positions.json` 을 읽는다 | `daemon.mjs:779` · 워크플로우 C |

**1회차 결함 확인 (지적 1).** 1회차 R5·R6 은 가드를 푼 매수 포지션을 **주문수량·주문가 그대로** 남겼다 — F9 로 **없는 평가손이 일일 손실 한도를 트립**시켜 실보유 전 종목을 강제 청산할 수 있었고, F10 으로 슬롯·익일 계획·정산을 오염시켰다. 1회차는 이 경로를 **다루지 않았다 = 결함**이다. 이 회차는 가드 해제를 없애 경로 자체를 지운다.

## 3. 판정

### 3.1 확정 원천 — 두 단계 (둘 다 KIS 값)

**단계 1 · 체결 요약(ⓒ · 1회차 규칙 유지).** 종목·방향·주문일 필터 `output2`. 함수 `classifyCcldSummary(s, Q, noRemaining)` · `s={ordQty:O, ccldQty:C, ccldAmt:A}` · `Q = pendingOrder.qty`(E-6 하향 뒤).

| 순서 | 조건 | 결과 |
|------|------|------|
| 1 | `O == Q && C == Q && A > 0` | `FILLED` · `filledQty Q` · `avgFillPrice A/Q` |
| 2 | `O == Q && C == 0 && noRemaining` | `CANCELED_ZERO` · `filledQty 0 · canceled true` — ⚠️ **`O == Q` 필수 (2026-09-30 리뷰 차단 보강)**: ⓐ 는 **전량 체결일 때도** 온다. 요약이 이 주문을 아직 못 보고 `O=0,C=0` 이면 "체결 0" 으로 오확정 → 매도는 판 주식이 남는 유령 · 매수는 실보유 무추적. 요약이 이 주문을 보고 있을 때(`O == Q`)만 확정하고, 그 밖(`O=0` 또는 `O>Q` 합산)은 `UNKNOWN`(격리 · 안전 측) |
| 3 | `O == 0 && C == 0 && !noRemaining` | `NOT_ACCEPTED`(미확정 전용 · 주문번호 pending 에선 `UNKNOWN`) — ⓐ 는 **접수의 증거**라 미접수 증명이 될 수 없다(2026-09-30 리뷰 차단 수정 시 보강) |
| 4 | 그 밖 | `UNKNOWN` → 단계 2 |

**단계 2 · 잔고 증분(ⓑ · 신규 · 지적 2 채택).** 주문 제출 시점에 원장의 "주문 전 브로커 보유" 를 `pendingOrder.baseQty` 로 기록하고, 단계 1 이 `UNKNOWN` 이면 잔고 1회로 증분을 잰다. 함수 `classifyBalanceDelta({ side, Q, B, H, P, localPre, noRemaining, s })`:
`B = baseQty` · `H` = 잔고 `hldg_qty`(목록에 없으면 0 · 조회 성공일 때만) · `P` = 잔고 `pchs_avg_pric` · `localPre` = 주문 전 로컬 수량(매수: `position.qty − Q` · 매도: `position.qty`) · `f = 매수 ? H − B : B − H` · `s` = 같은 사이클 단계 1 요약.

| 순서 | 조건 | 결과 |
|------|------|------|
| 1 | `B` 가 정수 아님 · 잔고 조회 실패 · 요약 `s` 없음 | `UNRESOLVED`(사유 `NO_BASE`·`NO_BALANCE`·`NO_SUMMARY`) |
| 2 | `localPre !== B` | `UNRESOLVED(LOCAL_DRIFT)` — 로컬이 브로커와 이미 어긋나 있으면 증분 결과가 로컬에 맞지 않는다 |
| 3 | `f < 0 \|\| f > Q \|\| f > C` | `UNRESOLVED(INCONSISTENT)` — 수동 매매·다른 주문이 끼었다 |
| 4 | `f == Q` | `FILLED` · `filledQty Q` |
| 4-0 | `f == 0` | **닫지 않는다** — ⓐ 없으면 사유 `OPEN`(미체결) · ⓐ 있으면 `NOT_SEEN`(요약·잔고가 함께 늦었을 수 있다 · 규칙 2 의 `O == Q` 보호를 우회하지 않게 · 2026-09-30 리뷰 차단 수정 시 개발자 발견) |
| 5 | `0 < f < Q && noRemaining && f == C` | `FILLED_CLOSED` · `filledQty f · canceled true`(부분체결 후 잔량 없음 · 두 원천 일치) |
| 6 | `f < Q` 그 밖 | `PARTIAL_OPEN` — 잔량이 살아 있을 수 있다 · pending 유지 |

**평단(4·5 공통):** `f == C && A > 0` → `A / C` · 아니고 `매수 && B == 0 && H == f && P > 0` → `P`(보유 전량이 이 체결) · 아니고 **매도** → `null`(기존 "체결가 불명 · 실현손익 집계 제외" 경로) · 아니고 **매수** → `UNRESOLVED(NO_PRICE)`(⛔ 주문가를 평단으로 남기지 않는다). 기존 보유가 있는 매수(`B > 0`)의 가중 역산은 **하지 않는다** — 직전 평단의 KIS 원천이 원장에 없다(로컬 `avgPrice` 는 후보 `BL` 결함으로 틀릴 수 있다). 오늘 이 경로는 `evaluateEntry` 보유 필터로 도달 불가이고, 도달해도 `f==C` 이면 `A/C` 로 확정된다. 가중평균 반영은 `BL` 소관(무변경).

**잔고 증분이 성립하는 이유와 한계.** 규칙 2 가 `localPre == B` 를 요구하므로 확정 뒤 로컬 수량은 **항상 `H`(브로커 보유)와 같다** — 즉 틀려도 "지키는 수량 = 실제 보유 수량" 방향으로만 틀린다(없는 주식을 지키거나, 있는 주식을 놓치지 않는다).

| 조건 | 판정 |
|------|------|
| 원장 `null`(드라이런·기동 잔고 실패) | `baseQty = null` → 단계 2 불가 → 잔여(§3.3) |
| 같은 종목 동시 pending 2건 | 발생하지 않는다 — `pendingOrder` 는 포지션당 1개이고 `hasPendingOrder` 가 두 번째 주문을 막는다 |
| **수동 매매가 사이에 낌** | 규칙 3 이 대부분 잡는다(`f > Q`·`f > C`·음수). 못 잡는 경우(예: 수동 매수 10주 + 우리 주문 0주 체결 + ⓐ → `f=10=C`)는 **사용자의 수동분을 우리 체결로 기록**한다 — 로컬 수량 = 실보유라 **감시가 넓어지는 쪽**(손절 시 수동분까지 판다)이고 무감시 쪽이 아니다. 실현손익 기록은 틀린다. ⚠️ 운영 전제: **데몬 가동 중 같은 종목 수동 매매 금지**(§13 Q4) |
| 잔고 조회 실패 | `UNRESOLVED(NO_BALANCE)` · 다음 점검에 재시도 |
| **잔고 반영 지연**(체결 직후 `H` 가 아직 안 늘었음) | 매수 `f` 가 작게 나온다 → 규칙 5 는 `f == C`(요약과 일치)를 요구하므로 요약이 이미 반영됐고 잔고만 늦으면 **불일치 → `PARTIAL_OPEN`** 으로 다음 점검에 넘긴다. 둘 다 같은 방향으로 늦으면 규칙 5 가 오판할 수 있으나 첫 점검이 주문 후 60초라 실측상 해당 없음(F1: 잔고·요약 모두 수 분 내 반영) — **별도 실측 불필요**, 첫 사고일 로그로 확인 |

**E-6 원장 보정(필수 · 지적 2 의 전제).** 오늘 산 종목은 원장 키가 없어(F8) 같은 날의 **매도** `baseQty` 가 `null` 이 된다 — 1차 익절 뒤 손절처럼 요약 규칙 1 이 `O > Q` 로 실패하는 "두 번째 주문" 이 정확히 그 경우다. 그래서 `applyFillToHeldQty` 에 한 분기를 더한다: **키가 없고 `fill.baseQty` 가 정수면 키를 `baseQty ± filledQty` 로 만든다.** 근거가 추정이 아니라 기동 스냅샷(부재 = 0) + KIS 확정 체결이므로 E-6 의 *"추정 상한 금지"* 에 저촉되지 않는다. `baseQty` 없는 체결은 지금처럼 키를 만들지 않는다. 부수 효과: 오늘 산 종목의 매도도 `sellQtyGate` 상한을 받는다(운영규칙 4 강화).

**`baseQty` 산출 (daemon · 주문 제출 직전 · KIS 0회):**
- 원장 `null` → `null`
- 원장에 키 있음 → 그 값
- 키 없음 · 매수 · 로컬에 그 종목 포지션 없음(신규 진입) → `0`(기동 스냅샷에 없었고, 이후 데몬 매수는 위 보정으로 키를 만든다)
- 그 밖 → `null`

### 3.2 확정 못 하는 동안 손절 — **가드 유지 · 가드 해제 경로 없음**

- ⛔ pending 중 손절 평가를 열지 않는다(§6.2 · 1회차와 같음).
- ⛔ **시간 상한으로 가드를 풀지 않는다**(1회차 R5 폐기). 풀면 확인되지 않은 수량이 포지션으로 남는다 = 유령.
- 무감시 시간은 **확정 속도로 줄인다**: 첫 점검 60초 · 이후 60초 간격. 사고일(F1) 재현 기준 첫 점검(단계 1 규칙 1)에서 닫힌다 — **7분 → 약 60~90초.** 지정가는 90초 취소 경로가 ⓐ 를 만들어 부분체결(단계 2 규칙 5)도 150초 안팎에 닫힌다.
- **일일 손실 산식 보정(F9 · 지적 1):** `dailyPnlPct` 의 미실현 합에서 **매수 pending 의 미확정 수량을 뺀다** — 포지션에 `pendingOrder.side === 'buy'` 가 있으면 `qty` 대신 `max(0, qty − pendingOrder.qty)`(= 주문 전 보유분)를 곱한다. 체결 전 수량은 평가손익이 없고, 체결됐는지 모르는 수량으로 **없는 손실이 한도를 트립시키지 않게** 한다. 매도 pending 은 그대로(주식은 체결 확정 전까지 보유로 본다 · 실현손익은 확정 시 들어온다). 상시 규칙이다(정상 pending 수 초에도 적용 · 결과가 더 정확해질 뿐).
- **슬롯(F10):** pending·잔여 포지션은 슬롯을 **계속 차지한다**(보수 측 — 빼면 신규 진입이 늘어난다).

### 3.3 잔여 경우 (`UNRESOLVED` · `PARTIAL_OPEN` 이 오래 감)

**무엇을 하는가 — 유령 대신 "격리":** 가드 유지(그 종목 신규 주문 0) · 포지션 수량·평단 무변경 · 일일손실 산식은 §3.2 보정이 이미 미확정 매수분을 뺀다 · **주문 경과 180초에 텔레그램 1건**(사유 코드 · 잔고 `H` · `baseQty` · "HTS 에서 확인 · 체결됐으면 데몬 재기동 전 pendingOrder 정리") · 점검은 계속하되 180초 뒤부터 **300초 간격 · pending 당 총 12회**(약 50분)에서 자동 확정을 멈추고 1건 더 알린다.

잔여에 들어가는 경우는 **원장 미지 · 로컬-브로커 기존 불일치 · 수동 매매 간섭 · 잔고 조회 지속 실패 · 잔량이 살아 있는 부분체결(시장가 · 취소 실패)** 뿐이다 — 전부 사람이 봐야 하는 상태이고, 기계가 수량을 정하면 1회차 유령이 된다.

⛔ 잔여 중 **실보유 `H` 만큼 손절 대상에 넣는 안은 채택하지 않는다**: 살아 있을 수 있는 매수 잔량 위에 매도 pending 을 겹치면 `attachPending` 이 `orderId` 를 덮어 추적이 끊기고(§6.2), `H` 에는 수동분이 섞일 수 있다. 사용자가 다르게 판정하면 별도 회차(§13 Q1).

### 3.4 미확정(ORDER_TIMEOUT) 만료 변경

만료(180초) 순간 단계 1 → 단계 2. `FILLED`·`FILLED_CLOSED` → 확정(`orderId: null`). `NOT_ACCEPTED` → **기존 동작**(매수 포지션 제거 · 매도 pendingOrder 제거). 그 밖 → **매수는 제거하지 않고 §3.3 격리**(F6 · 모르면 지우지 않는다) · 매도는 **기존 동작 유지**(pendingOrder 제거 · 손절 감시 부활 — 실보유 주식에 대한 기존 설계이며 이 스펙이 넓히지 않는다). 미확정은 `orgNo` 가 없어 취소 불가 → 매수 격리 알림에 *"HTS 에서 주문 취소 확인"* 을 넣는다.

### 3.5 KIS 호출량 (제0원칙)

| 호출 | 발생 조건 | 상한 |
|------|-----------|------|
| 요약(`getExecutionSummary`) | 주문번호 pending 의 상세 행 없음 · 경과 ≥ 60초 · 점검 간격 도래(60초 · 180초 이후 300초 · ⓐ 관측 직후는 즉시) / 미확정 만료 순간 | pending 당 **12회** |
| 잔고(`getBalance`) | 같은 사이클에 단계 1 `UNKNOWN` 이 1건 이상 | **사이클당 1회**(종목 수 무관) · pending 당 12회 이내 |

**정상일 +0**(상세 행이 제때 오면 두 조회 모두 0). 사고 1건: 대부분 **요약 1회**로 끝(F1). 최악(잔여 · 50분) pending 당 요약 12 + 잔고 12.

### 3.6 기존 게이트·조항 충돌

| 대상 | 판정 |
|------|------|
| `G-E6i`(원장 함수는 키를 만들지 않는다) | **변경 필요** — `baseQty` 없는 체결은 여전히 키 미생성(기존 단언 유지) · `baseQty` 정수 체결은 키 생성(새 단언). 조항 문구 *"없던 키를 만들지 않는다"* 는 `daemon.mjs:444` 주석과 함께 *"추정으로는"* 을 붙여 고친다 |
| `G-E6e/f/g`(sellQtyGate · 하향 관통 · heldQty 기본 null) | 무변경. `Q` 는 하향된 `pendingOrder.qty` |
| `G-E6h` ⑤(미확정 매수 만료 → `forgetHeldQty`) | `NOT_ACCEPTED` 분기에서만 유지 · 격리 분기는 원장 무접촉 · 확정 분기는 `fills` 경유 |
| `test-gate` L429~461 미확정 매도 상한(드라이런) | 무변경(드라이런은 조회 0 · 매도 만료 동작 유지) |
| `G-AU3 ⓙ`(pendingOrder doc 왕복) | 새 필드는 doc 에 실린다 · 무변경 |
| `BM`/`BN` `entryFrozen` | 무접촉 |
| §6.1 · `dailyLossExitSignals` pending 제외 · 보유 루프 pending 스킵 | 무변경 |
| `dailyPnlPct` | 변경(§3.2) · 기존 게이트 0건(grep 확인) → `G-BO8` 신설 |

## 4. 변경 대상

- `engine/kis/balance.mjs` — `getExecutionSummary({ ticker, side, date })`(같은 TR · 필터 · `output2` 엄격 파싱).
- `engine/kis/order.mjs` — 취소 예외에 `msgCd`·`msg1` 속성.
- `engine/executor.mjs` — `classifyCcldSummary`·`classifyBalanceDelta`·`isNoRemainingCancelError` export · `executeSignal` 옵션 `baseQty` → `pending.baseQty`(정상·타임아웃 두 경로) · `resolvePendingOrders` 단계 1·2 · 격리 · 미확정 만료 분기 · 주입 옵션 · `fills` 에 `baseQty` 동봉.
- `engine/daemon.mjs` — `baseQtyOf` · 두 `executeSignal` 호출부에 전달 · `applyFillToHeldQty` 보정 · `dailyPnlPct` 보정 · `cancelStalePendings` ⓐ · 격리 알림.
- `engine/notify/templates.mjs` — 미확정 매수 격리 문구 · 격리 알림 1종.
- `state/positions.json` — `pendingOrder` 선택 필드 `baseQty`(정수|null) · `noRemainingAt` · `checkedAt` · `checkCount` · `isolatedAlertedAt`. **마이그레이션 불필요** — 부재 `baseQty` = `null`(1회차 이전 pending 은 단계 1 만 탄다).
- `state/trades.jsonl` — `FILL_CONFIRMED` 선택 필드 `confirmedBy: "ccld-summary" | "balance-delta"`. 미러는 명시 매핑이라 원격 미전송(수용).
- `docs/ARCHITECTURE.md` §4.4(`confirmedBy`) · §6.2(대체 확정 · 격리 한 단락).

## 5. 규칙 (결정론)

**R1 요약 파서.** `rt_cd !== '0'` → throw. `output2` 배열이면 `[0]` · 객체면 그대로 · 그 밖 throw. 세 필드 `trim()` 후 빈 값·비유한·음수 → throw. ⛔ `num()` 금지(빈 `tot_ord_qty` → 0 → `NOT_ACCEPTED` → 체결된 매수 제거). `msg_cd 70070000` + 숫자 `output2` 는 정상.

**R2 조회 날짜** = KST(`submittedAt`) · 판독 불가면 조회 없이 `UNKNOWN`/`UNRESOLVED`.

**R3 대상 정의.** 드라이런 아님 · `status !== 'unconfirmed'` · `orderId` 있음 · `output1` 에 그 `orderId` 행도 `orgn_odno` 취소 행도 없음. 행이 있으면 대상 아님(기존 경로).

**R4 점검 시각.** 경과 ≥ 60초 · (`checkedAt` 부재 · 또는 `checkCount < 3` 이고 60초 경과 · 또는 `checkCount ≥ 3` 이고 300초 경과 · 또는 `noRemainingAt > checkedAt`) · `checkCount < 12`. 점검마다 `checkedAt = now`·`checkCount += 1`.

**R5 점검 본문.** 단계 1 → `FILLED`·`CANCELED_ZERO` 면 확정. `UNKNOWN` 이면 이 사이클의 잔고(없으면 1회 조회 · 사이클 공유) → 단계 2 → `FILLED`·`FILLED_CLOSED` 면 확정. 확정 = **기존 `applyPendingFill` 을 그대로 지난다**(`{filledQty, avgFillPrice, canceled}`) · `FILL_CONFIRMED` 에 `confirmedBy` · `fills` 에 `{ticker, side, filledQty, baseQty}`. 조회 throw 는 로그 1줄 · 다른 종목 처리 계속 · pending 무변경.

**R6 격리 알림.** R3 대상이고 경과 ≥ 180초이고 미확정이면 `isolatedAlertedAt` 부재일 때 1회 반환(`isolated[]` · 사유 코드 포함). `checkCount` 가 12 에 도달하는 점검 뒤 1회 더(`isolatedGaveUp[]`). ⛔ `pendingOrder` 제거 · 포지션 수량/평단 변경 · `FILL_CONFIRMED` 기록 전부 금지.

**R7 미확정 만료** = §3.4. 만료 뒤 격리된 매수는 R4 주기로 계속 점검한다(상태 `unconfirmed` 유지 · 만료 이벤트·알림은 1회).

**R8 ⓐ 인식.** `isNoRemainingCancelError(e)`: `e.msgCd` ∈ 확인된 집합(초기 빈 집합) 또는 `e.msg1` 이 `/정정\/?취소할 수량이 없/`. true → `noRemainingAt = now` · `cancelAttempts` 증가 없음 · 재취소 없음 · 3회 실패 경보 없음 · 로그 1줄(`msg_cd` 포함).

**R9 원장.** `applyFillToHeldQty`: 키 없음 & `Number.isInteger(fill.baseQty)` → `set(baseQty + (buy ? q : −q))`(음수면 키 미생성 · 미지). 그 밖 기존과 동일.

**R10 일일 손실.** `dailyPnlPct` 의 곱하는 수량 = `p.pendingOrder?.side === 'buy' ? Math.max(0, p.qty − p.pendingOrder.qty) : p.qty`.

**R11 드라이런** 은 요약·잔고를 부르지 않는다(R3 불성립).

**R12 주입.** `resolvePendingOrders(positions, { dryRun, now, fetchExecutions, fetchSummary, fetchBalance })` — 기본값 실함수.

## 6. 불변식

- 포지션 수량·평단은 **KIS 값**(`output1` · 요약 · 잔고)으로만 바뀐다. 시간 경과는 어떤 값도 만들지 않는다.
- 확인되지 않은 수량은 포지션으로 **새로 생기지도(유령) 사라지지도(무추적) 않는다** — 미확정 매수 제거는 `NOT_ACCEPTED` 증명일 때만.
- 잔고 증분 확정 뒤 로컬 수량 = 브로커 `hldg_qty`(규칙 2 가 보장).
- 미확정 매수 수량은 일일 손실 산식에 들어가지 않는다.
- 손절선 하향 금지 · §6.1 · §6.2 가드 무변경 · 매도 상한은 `hldg_qty`(⛔ `ord_psbl_qty`).

## 7. 토큰 영향

LLM **+0회/일**. KIS 정상일 +0 · 사고 대부분 +1 · 최악 pending 당 +24(§3.5).

## 8. 선행 실측 (T0) — ✅ 통과(§11). 이 회차 추가 실측 없음.

## 9. 게이트 `G-BO*` (값 단언 + 소스 grep · 역주입은 exit code)

| 게이트 | 단언 | 역주입 |
|--------|------|--------|
| `G-BO1` 요약 판정 | F1 → `FILLED` avg 47850 · `O=332,C=332,Q=166` → `UNKNOWN` · `O=Q,C<Q` → `UNKNOWN` · `O=Q,C=0`+ⓐ → `CANCELED_ZERO` · `O=0,C=0,A=0`+ⓐ → `UNKNOWN`(리뷰 차단 보강) · `C=0` 무ⓐ → `UNKNOWN` · `O=0,C=0` → `NOT_ACCEPTED` · `A=0` → `UNKNOWN` | `O == Q` 제거 |
| `G-BO2` 요약 파서 | 부재·`null`·`''`·`'abc'`·음수 → throw · F1 원문 정상 · 본문 `num(` 0건 | `num()` 교체 |
| `G-BO3` 잔고 증분 판정 | 매수 `B0,H166,Q166,C166` → `FILLED` · 매도 두 번째 주문(앞 익절 30 확정 뒤) `B70,H20,Q50,C80,localPre70` → `FILLED`(평단 null) · 부분 `B0,H40,Q100,C40`+ⓐ → `FILLED_CLOSED` 40 · 같은 값 무ⓐ → `PARTIAL_OPEN` · `B=null` → `NO_BASE` · `localPre≠B` → `LOCAL_DRIFT` · `f>C` → `INCONSISTENT` · 매수 `B0,H40,C60,P0` → `NO_PRICE` | 규칙 2 제거 · 규칙 3 의 `f > C` 제거 (각각) |
| `G-BO4` 사고 재현 | 주입 executions `[]` · 요약 F1 · 매수 61초 → qty 166 · avg 47850 · pending 없음 · `FILL_CONFIRMED` `confirmedBy 'ccld-summary'` · 잔고 호출 0 | R5 호출 제거 |
| `G-BO5` 증분 확정 | 요약 `UNKNOWN`(O=332) · 잔고 `H` 가 `B+Q` → 확정 `confirmedBy 'balance-delta'` · 잔고 호출이 대상 2건이어도 **1회** | 잔고 호출을 종목 루프 안으로 |
| `G-BO6` 정상일 +0 · 유령 없음 | 행 있음(200초) → 요약·잔고 0회 · 59초 → 0회 · 잔여(`NO_BASE`) 181초·1000초 → **`pendingOrder` 유지 · qty/avg 불변 · `FILL_CONFIRMED` 0 · `isolated` 정확히 1회** · `checkCount` 12 뒤 조회 0 | 181초에 `pendingOrder` 제거 추가(1회차 R5 부활) |
| `G-BO7` 미확정 만료 | 매수: `FILLED` 확정 · `NOT_ACCEPTED` 제거 · 그 밖/throw **유지(격리)** · 매도: 그 밖 → 기존(pending 제거·포지션 유지) | 매수 그 밖 → 제거 |
| `G-BO8` 일일 손실 | 매수 pending(qty 166 · pending.qty 166 · lastPrice −10%) → 미실현 0 · 기보유 10 + pending 5 → 10 만 · 매도 pending → 전량 | 보정 제거 |
| `G-BO9` 원장 보정 | 키 없음 + `baseQty 0` 매수 166 → 166 · `baseQty` 없음 → 미생성(기존 `G-E6i` 단언 유지) · 매도 `baseQty 10`·q 10 → 0 | 분기 제거 |
| `G-BO10` ⓐ 인식 | 모의 문구 true · *"주문 불가"* false · 소스: ⓐ 분기가 `cancelAttempts` 증가 **앞** | 분기 삭제 |
| `G-BO11` 배선 · 가드 불변 | 소스: 두 `executeSignal` 호출부에 `baseQty:` · 보유 루프 `if (hasPendingOrder(p)) continue` · `dailyLossExitSignals` 의 `!p.pendingOrder` · `executor.mjs` 에 `PENDING_BLIND` 0건 | 보유 루프 가드 삭제 |

`G-BO4~7` 은 `STOCK_ROOT` 임시 디렉터리 · `await check(...)`.

## 10. 배정

| 작업 | 담당 |
|------|------|
| 엔진·템플릿·ARCHITECTURE §4.4/§6.2·게이트 | `trading-engineer` |
| 리뷰(`order:` `stoploss:` `guess:` `idem:` `ratelimit:` `money:` 전 등급) | `code-reviewer` |
| 커밋 | `git-release-manager`(사용자 요청 시) |

## 11. 검증 방법 · 종결 조건

- ✅ **T0 통과 (2026-09-30 13:4x KST · 오케스트레이터 · 읽기 전용 4회):** ① `028050`·`02` → `tot_ord_qty 166 · tot_ccld_qty 166 · tot_ccld_amt 7,943,100 · pchs_avg_pric 47850` ② `028050`·`01` → 0·0 ③ `005930`·`00` → 0·0 ④ (참고) 전체·`00` → 166·166. 네 건 모두 `msg_cd 70070000` · **`output1` 0건** — 체결 후 약 20분 경과에도 상세 행 없음(반영 지연보다 지속 결함 쪽 · 익일 재확인 권장). 필터가 `output2` 에 먹는다 → 규칙 1 전제 성립.
- `node scripts/test-gate.mjs` 전체 초록 + `G-BO1~11` 역주입 각 exit≠0.
- `node engine/daemon.mjs --dry-run` → 체결 반영 로그 무변경 · 요약·잔고 조회 0(R11).
- **live 선결 해제 = 커밋 시점**(§13 사용자 판정 · 리뷰 차단 0 · 게이트 초록).
- **아카이브 = 커밋 뒤 pending 이 생긴 모의 거래일 1일**(정상일 +0 확인). `output1` 결함이 지속되는 계좌면 그날 `confirmedBy` 행으로 실발동까지 확인된다. ⓐ `msg_cd` 첫 관측 시 R8 집합을 채운다(별도 커밋).
- ⚠️ **같은 날 같은 종목·같은 방향 주문이 요약에 섞이면(`O > Q`)** 진짜 0주 취소도 단계 1 `UNKNOWN` · 단계 2 `NOT_SEEN` 이 되어 **약 48분 격리 뒤 사람에게 넘어간다**(2회차 재리뷰 권고 · 안전 측 · 알림 2건). 상세 행이 정상인 날에는 기존 경로가 닫으므로 도달하지 않는다.
- ⚠️ ⓐ live 문구·`msg_cd` 미측정 — 인식 실패 시 결과는 부분체결 확정 지연(규칙 5 불성립 → 격리)과 거짓 3회 경보뿐. live 전환 스펙 소액 실측 목록에 올린다.

## 12. 범위 밖

- `getExecutions` 연속조회 = 후보 `BQ`.
- `getExecutions` 자체가 계속 throw 하는 장애 중에는 R4 도 돌지 않는다(기존 catch · 시세도 같이 죽는 구간).
- 기존 보유 위 매수의 평단 가중 = 후보 `BL`.
- 미확정 **매도** 만료의 기존 가드 해제 동작(§3.4) 재설계.

## 13. 사용자 판정 (2회차)

- **Q1.** 잔여 경우(원장 미지 · 로컬-브로커 기존 불일치 · 수동 매매 간섭 · 잔고 조회 지속 실패 · 잔량 살아 있는 부분체결)는 **유령 없이 가드 유지 + 180초 경보 + 최대 약 50분 자동 재점검**이다 — 그 동안 그 종목 손절은 꺼져 있고 사람이 처리한다. 수용하는가? (대안: 실보유 `H` 만큼 손절 대상 포함 — §3.3 사유로 비권장)
- **Q2.** `dailyPnlPct` 에서 **매수 pending 수량을 상시 제외**한다 — 체결됐지만 확정 전인 수량의 평가손도 확정 시점까지 한도 계산에서 빠진다(확정은 대개 30~90초). 수용하는가?
- **Q3.** 원장 보정으로 **오늘 산 종목의 매도도 `sellQtyGate` 상한을 받는다**(E-6 조항 문구 수정 포함). 수용하는가?
- **Q4.** **데몬 가동 중 같은 종목 수동 매매 금지**를 운영 전제로 둔다 — 어기면 잔고 증분이 수동분을 우리 체결로 기록할 수 있다(감시가 넓어지는 방향 · 손절 시 수동분까지 매도).
- **(재질문) 1회차 Q2** *"부분체결·같은 종목·방향 두 번째 주문은 180초 해제로만"* — 해제 경로가 없어졌고 두 경우 모두 단계 2 가 확정한다(부분체결은 ⓐ + 요약 일치 · 두 번째 주문은 원장 보정). 1회차 답은 **무효**로 본다.

---
*투자 자문 아님 · 모의투자 성과는 실거래를 보장하지 않는다.*
