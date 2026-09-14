# 후보 E-6 — 3층 주문 가드 잔여 2건 (미수 동결 · 매도 수량)

> **상태: 스펙 확정 — 구현 대기** (2026-09-14 작성)
> **정본:** [`SystemDesign.md`](SystemDesign.md) §4.3 3층. 이 스펙은 그 절의 ❌ 1건 · △ 1건만 닫는다.
> **구현:** `trading-engineer` · **리뷰:** `code-reviewer` · **커밋:** `git-release-manager`(사용자 요청 시)
> ⚠️ **`live` 전환 선결 과제다**([`WORK-NEXT-backlog.md`](WORK-NEXT-backlog.md) 🚨 절). 전환 자체는 이 스펙의 범위가 아니다.

---

## §1. 목적

주문 직전 하드 가드 2건을 닫는다 — **미수 상태(`ord_psbl_cash < 0`)면 당일 신규 매수를 전면 동결하고 1회 알린다**, **매도 수량이 증권사 보유 수량을 넘지 않게 한다**. 두 가드 모두 **KIS 호출을 1회도 늘리지 않고**, **매도를 막는 방향으로는 절대 작동하지 않는다**(모르면 통과).

---

## §2. 범위

| 항목 | 상태 |
|------|------|
| 미수 상태 신규 매수 전면 중단 + 카톡 | **이 스펙** |
| 매도 수량 주문 직전 가드 | **이 스펙** |
| 주문가능현금 초과 매수 차단(`cashGate`) | ✅ 이미 구현 — **건드리지 않는다**(판정 순서만 앞에 1건 추가) |
| TR·`ORD_DVSN` 화이트리스트(`order.mjs::TR_ID`) | ✅ 이미 구현 — **범위 밖** |

### 비범위 — 하지 않는 것

- ⛔ **`TRADING_MODE=live` 전환** · 그 스펙(F·H-2·UNTRACKED 소액 실측 묶음).
- ⛔ **후보 F(무감시 포지션 시간 제한)** — 별개 축이다.
- ⛔ **2층(계좌상품코드 화이트리스트)·4층(수동 추가 종목 필터)** — §4.3 의 다른 층이다.
- ⛔ **`reconcilePositions` 의 판정·자동 수정.** 그 함수는 지금도 **판정만 하고 아무것도 고치지 않는다**(E-3 결정). 이 스펙은 그 반환값을 소비만 하고 성질을 바꾸지 않는다.
- ⛔ **`positions.json` 의 `qty` 를 추론으로 고치는 일.** 클램프는 **주문 1건에만** 적용되고 파일 수량은 체결 반영 경로(`applyPendingFill`)만 바꾼다.
- ⛔ **`state/daily-risk.json`·DB·미러·GUI 에 동결 플래그를 노출하는 일**(근거 §5.3).
- ⛔ **`REASON` 상수 신설**(후보 AB 조항). 여기서 만드는 문자열은 전부 **주문 전 skip 사유**이고 `trades.jsonl` 의 `reason` 축이 아니다.
- ⛔ **`orders.reason` CHECK 제약**(0018 유지).

---

## §3. 착수 실측 (2026-09-14 확인 · **재확인 금지 — 같은 grep 을 반복하지 마라**)

1. `engine/kis/balance.mjs:232` — `getOrderableCash()` 는 **음수를 의도적으로 그대로 반환**한다. 조회 실패·필드 부재는 **예외로 던진다**(EGW00201 응답에 `output` 이 없어 0 둔갑을 막는 주석이 붙어 있다).
2. `engine/executor.mjs::cashGate` — **매수 전용**. 음수여도 `orderableCash < needed` 에 걸려 그 시그널만 `INSUFFICIENT_CASH` 로 skip 된다. **동결도 알림도 없다.** 수량은 절대 조정하지 않는다.
3. 매도 시그널 생성 지점은 `engine/risk.mjs:367` 의 `sell()` 헬퍼 **하나**다. 호출부는 4곳(`evaluateEodExit` · 손절 · 트레일링 · 익절 1·2) + `dailyLossExitSignals`. 전부 `position.qty` 파생.
4. 주문 전송 관문도 **하나**다 — `executor.executeSignal`. `engine/kis/order.mjs` 의 `buy`/`sell` 을 import 하는 곳은 `executor.mjs` 뿐이다(`daemon.mjs` 는 `cancel` 만).
5. `evaluateEntry` 는 **이미 보유 중인 종목의 신규 진입을 차단한다**(`risk.mjs:321`). 즉 포지션이 살아 있는 동안 우리 주문으로 그 종목 보유가 늘어나는 경로는 없다(포지션이 완전 청산돼 제거된 뒤 재진입은 가능).
6. `getBalance().positions` 의 각 행은 `{ ticker, name, qty(=hldg_qty), availableQty(=ord_psbl_qty), avgPrice, ... }` 이고 **`qty > 0` 인 행만 담긴다**(`balance.mjs:130`).
7. `daemon.mjs::reconcileWithBroker` 는 **드라이런이면 즉시 반환**하고, 실거래에서는 기동 시 `getBalance()` 를 1회 부른다(1281행). 실패해도 throw 하지 않는다.
8. `entryFrozen` 은 이미 있는 모듈 전역 플래그다 — 선언 374행, 소비 **2곳**(623행 관심 루프 진입 조건 · 662행 루프 내 break), 설정 1곳(1054행 현금 조회 3연속 실패). 의미는 *"신규 진입만 동결, 손절·익절 감시는 계속"*.
   ⚠️ **623·662 두 줄의 모양을 바꾸지 마라** — `scripts/test-command-queue.mjs:385,388` 이 그 줄을 **정규식으로** 검사한다(줄바꿈 위치까지 본다).
9. `test-gate.mjs` 기준선 **444건**. 마지막 줄이 `${passed}건 통과` 를 찍는다.

---

## §4. 판정 ⓐ — 매도 가드가 볼 수 있는 "실보유"는 무엇인가 (확정)

### 결론: **ⓐ 새 KIS 조회 0회.** 기동 잔고 대조가 이미 받아 온 스냅샷을 원장으로 삼고, 우리 자신의 확정 체결로만 증감한다. **원장이 모르는 종목은 무검사 통과(fail-open)** 한다.

### 4.1 ⓑ(주문 직전 1회 조회)를 고르지 않는 이유

| 축 | ⓑ 의 대가 |
|----|-----------|
| **hot path** | 매도의 대부분이 손절이다. 조회 1회가 limiter 큐 뒤에 서면 그 tick 의 손절 전송이 밀린다 |
| **KIS 한도(제0원칙)** | 매도 건당 +1회. `EGW00201` 이 나면 `daemon.mjs` 의 `if (!q) continue` 계열 경로처럼 **그 tick 판정이 조용히 유실**되는 유형의 위험에 직접 닿는다 |
| **기존 축과 충돌** | `cashGate` 주석이 *"매도는 이 함수를 거치지 않는다 — 손절·익절이 현금 조회 실패로 멈추면 안 된다"* 로 이미 축을 세웠다. 조회 실패에 매도를 걸면 그 결정을 뒤집는 것이다 |
| **fail 방향** | 조회 실패 시 fail-closed 면 **손절을 끄는 것**이고, fail-open 이면 조회가 아무것도 보태지 않는다(비용만 남는다) |

### 4.2 원장(ledger)의 정의 — `heldQtyByTicker`

- **자료형:** `Map<string, number>` 또는 `null`. **`null` 은 "전 종목 미지"** 다.
- **초기화:** `reconcileWithBroker` 가 `getBalance()` 에 성공한 그 배열로 만든다. **드라이런·조회 실패·예외는 `null` 로 남긴다.**
  ⚠️ **조회 실패를 빈 `Map` 으로 두지 마라** — 빈 Map 은 "전 종목 보유 0" 이라 **그날 매도가 전멸한다.**
- **키 추가 금지:** 스냅샷에 없던 티커는 **영원히 미지**다. 키를 새로 만드는 경로는 없다.
  근거: 스냅샷에 없던 티커의 실보유는 우리가 모르는 값이고(UNTRACKED 가능), 추정한 상한으로 매도를 깎으면 손절이 부분 집행된다.
- **증감:** 확정 체결(`FILL_CONFIRMED` 를 만드는 그 지점)에서 **키가 이미 있을 때만** `buy → +filledQty`, `sell → −filledQty`(하한 0).
- **키 삭제(=미지로 되돌림):** ① 미확정 **매수** 상한 만료(`unconfirmedExpired` 의 `side === 'buy'`) — 접수 여부를 모르게 된 순간이다. ② 체결 수량이 손상값(정수 아님·음수·NaN)일 때.
- **수명:** 프로세스 메모리. 파일·DB 에 쓰지 않는다(재기동하면 §4.2 초기화가 다시 실측 스냅샷을 심는다).

### 4.3 이 설계가 실제로 닫는 구멍 · 못 닫는 구멍

| 상황 | 원장 | 결과 |
|------|------|------|
| 기동 시 파일 100주 / 잔고 10주(QTY_OVER) | 10 | **10주로 하향 후 전송** — 전량 거부 대신 있는 만큼 손절된다 |
| 기동 시 파일에 있으나 잔고 없음(PHANTOM) | 미지(스냅샷에 행 없음) | 통과 → KIS 가 거부 → 기존 매도 실패 스트릭이 처리. **기동 시 이미 카톡 경보가 나갔다**(E-3) |
| 장중 신규 진입 종목 | 미지 | 무검사 통과(방금 산 수량이 진실) |
| 장중 사용자의 수동 매도 | 갱신 불가 | **닫지 못한다.** ⓑ 를 골라도 조회 시점 이후는 같다 — §4.1 의 대가를 치를 값이 없다 |
| 원장이 실제보다 큼(미확정 매도가 실제로 체결됨 등) | 과대 | **통과**(permissive) — 안전한 방향 |

> **불변식으로 승격:** 이 가드가 활성화되는 유일한 조건은 **"기동 시 잔고로 확인된 상한 미만"** 이다. 그 밖의 모든 상태는 전과 100% 동일하게 동작한다.

---

## §5. 가드 1 — 미수 상태 신규 매수 전면 동결

### 5.1 판정 (결정론)

`engine/executor.mjs` 에 **순수 함수**를 신설하고 `cashGate` 가 그것만 쓴다.

```
classifyCashBlock(orderableCash, needed) →
  1. orderableCash < 0            → 'MARGIN_DEBT'
  2. orderableCash < needed       → 'INSUFFICIENT_CASH'
  3. 그 외                        → null
```

1. **순서를 바꾸지 마라.** 음수는 항상 `needed` 미만이므로 2번을 먼저 두면 1번에 **영원히 도달하지 않는다**(현재 결함의 정체가 이것이다).
2. `cashGate` 안에 `orderableCash < needed` 리터럴 비교를 **남기지 않는다** — 판정이 두 벌이 되면 한쪽만 고치는 날이 온다.
3. `needed` 산출·`INVALID_ORDER_AMOUNT`·`CASH_CHECK_FAILED` 분기는 **그대로 둔다.**
4. 반환은 기존 규약 그대로 `skip('MARGIN_DEBT', { orderableCash })`. **주문을 보내지 않고 `trades.jsonl` 에도 남기지 않는다.**

### 5.2 동결 (daemon `handleEntrySkip`)

```
if (result.reason === 'MARGIN_DEBT') {
  cashCheckFailStreak = 0            // 조회는 성공했다 — 실패 스트릭과 섞지 않는다
  if (!entryFrozen) { entryFrozen = true; log(...); notifySafe(...) }
  return
}
```

- **`INSUFFICIENT_CASH` 분기보다 앞에 둔다**(§5.1-1 과 같은 이유는 아니지만, 사유 문자열이 다르므로 순서 무관하게 동작한다 — 그래도 *읽는 사람*이 우선순위를 오해하지 않게 앞에 둔다).
- **동결 대상은 신규 진입뿐이다.** `entryFrozen` 의 기존 의미를 그대로 쓴다 — 손절·익절·트레일링·일일손실 청산·EOD 청산은 **전부 계속 돈다**(미수 상태일수록 청산이 필요하다).
- **멱등(카톡 하루 1건)의 근거는 두 겹이다:** ① `if (!entryFrozen)` 가드가 발송을 1회로 막는다. ② 그 tick 이후 진입 루프가 623·662 행에서 `entryFrozen` 으로 **아예 진입 판정에 도달하지 않는다.** 새 `Set` 을 만들지 마라 — 종목 단위가 아니라 계좌 단위 사건이다.
- **해제 조건: 당일 해제 없다.** 데몬 재기동만이 푼다.
  근거: 미수는 D+2 결제 사건이고 사람이 HTS 로 확인해야 한다. **`ord_psbl_cash` 가 양수로 회복됐다고 자동 해제하면 안 된다** — 그 회복이 반대매매 결과일 수 있다.
- **파일에 쓰지 않는 근거(중요):** 재기동으로 플래그가 풀려도 **매수 주문은 여전히 나가지 않는다.** 음수 현금은 `classifyCashBlock` 1번에 다시 걸리고, 설령 그 분기를 지워도 2번(`< needed`)에 걸린다. 즉 영속화가 사는 것은 "카톡 1건 덜 오는 것" 뿐이고, 대가는 스키마·미러·GUI 3축 확장이다.

### 5.3 문구 (확정)

로그:
```
🚨 미수 상태 감지 (주문가능현금 -1,234,567원) — 당일 신규 매수 전면 중단 (보유 감시는 계속)
```

카톡(`notifySafe` 1건):
```
🚨 미수 상태 감지 — 당일 신규 매수를 전면 중단합니다
주문가능현금 -1,234,567원
손절·익절 감시는 계속 돌아갑니다.
HTS 에서 예수금·미수금을 확인하세요. D+2 까지 미납이면 반대매매가 나갑니다.
```
- 금액은 `Number(orderableCash).toLocaleString('ko-KR')` — 기존 `INSUFFICIENT_CASH` 카톡과 같은 포맷.
- **"신규 매수"** 라고 쓴다. *"매매 중단"* 으로 쓰면 손절도 멈춘 것으로 오독된다.

### 5.4 드라이런

`cashGate` 는 드라이런에서도 돈다(게이트 자체가 검증 대상). 따라서 **드라이런에서도 동결·카톡이 난다.** 이것이 옳다 — 드라이런은 실계좌의 실제 현금을 조회하므로 미수는 드라이런 여부와 무관한 **계좌 사실**이다.

---

## §6. 가드 2 — 매도 수량 주문 직전 가드

### 6.1 판정 (결정론) — `engine/executor.mjs` 순수 함수

```
sellQtyGate(requestedQty, heldQty) →
  heldQty 가 null·undefined·비정수·음수·NaN  → requestedQty   (미지 = 무검사 통과)
  heldQty === 0                              → null           (차단)
  heldQty < requestedQty                     → heldQty        (하향)
  그 외                                      → requestedQty   (통과)
```

**손상값을 미지로 취급하는 것이 이 함수의 fail-open 이다.** 0 으로 세탁하면(운영규칙의 `Number(v) || 0` 함정) 손절이 전멸한다.

### 6.2 `executeSignal` 배선

- 시그니처: `executeSignal(signal, { dryRun = false, heldQty = null } = {})`.
  **기본값 `null` 은 필수다** — 인자를 빠뜨린 호출부가 생겨도 거동이 전과 같다. ⛔ 기본값을 `0` 으로 두지 마라(호출부 누락 하나가 매도 전멸이다).
- 매도 분기(`signal.side === 'sell'`)에서만 게이트를 지난다. **매수는 `sellQtyGate` 를 부르지 않고, 매도는 `cashGate` 를 부르지 않는다**(기존 축 유지).
- `null` 이면 `skip('NO_SELLABLE_QTY', { requested, heldQty })` — **주문도 `trades.jsonl` 도 없다**(`cashGate` 와 같은 규약).
- 하향이면 **그 뒤의 모든 소비처가 하향된 수량을 쓴다**: KIS `args.qty` · `trade.qty` · `pending.qty`.
  ⚠️ **`pending.qty` 를 원래 수량으로 남기면 `applyPendingFill` 의 `ordered` 가 틀려 부분체결로 오판정된다** — 전량 체결이 `closed` 로 안 잡히고 pending 이 영구화되면 **그 종목 손절이 180초 상한까지 멈춘다.**
- 반환에 `clampedFrom`(하향 전 수량 · 하향이 없으면 `undefined`)을 싣는다. 호출부의 알림 판단 근거다.
- **수량 조정이 `cashGate` 규약("수량은 절대 조정하지 않는다")과 충돌하지 않는 이유 — 축이 반대다.**
  매수의 수량 축소는 *사용자가 계획하지 않은 크기의 포지션*을 만든다(손익·비중이 거짓이 된다).
  매도의 수량 축소는 *팔 수 없는 수량을 빼는 것*이다 — 전량 거부되면 **팔 수 있었던 수량까지 못 판다.**
  ⛔ 이 문장을 근거 없이 뒤집어 "전량 거부" 로 바꾸지 마라. 그것은 손절을 끄는 선택이다.

### 6.3 daemon 배선

| 지점 | 동작 |
|------|------|
| `reconcileWithBroker` 조회 성공 | `heldQtyByTicker = initHeldQty(broker)` |
| 드라이런 / 조회 실패 / 예외 | `heldQtyByTicker` 를 **`null` 로 둔다**(건드리지 않는다) |
| `executeSellSignal` | `executeSignal(sig, { dryRun: DRY_RUN, heldQty: heldQtyOf(sig.ticker) })` |
| 진입(매수) 경로 | **넘기지 않는다** — 기존 호출 그대로 |
| `resolvePendingOrders` 반환의 확정 체결 | `applyFillToHeldQty(map, { ticker, side, filledQty })` |
| `unconfirmedExpired` 중 `side === 'buy'` | `forgetHeldQty(map, ticker)` |

- `heldQtyOf(ticker) = heldQtyByTicker?.get(String(ticker)) ?? null`.
- `resolvePendingOrders` 는 지금 티커 목록만 돌려준다. **반환에 `fills: [{ ticker, side, filledQty }]` 를 추가한다**(확정된 건만 · `FILL_CONFIRMED` 를 append 하는 바로 그 자리에서 모은다). 새 배열 하나이고 기존 필드는 건드리지 않는다.
- 순수 함수 3종(`initHeldQty` · `applyFillToHeldQty` · `forgetHeldQty`)은 **export** 한다(§9 값 단언용). `daemon.mjs` 가 이미 `parseTickBudgetMs` 등을 export 하는 것과 같은 규약이다.
  - `initHeldQty(brokerPositions)` → `Map`. 각 행에서 **`qty`(=`hldg_qty`)** 를 쓴다. ⛔ `availableQty`(`ord_psbl_qty`)를 쓰지 마라 — 그 값은 미체결 매도 주문에 따라 줄어들어 **우리 자신의 pending 이 다음 매도를 깎는다.** 키는 `String(ticker)`(⛔ `Number()` 금지 — `'005930'` 앞 0 이 사라진다). `qty` 가 비정수·0 이하면 **그 행의 키를 만들지 않는다.**
  - `applyFillToHeldQty(map, fill)` → `map` 이 `null` 이거나 **키가 없으면 아무것도 하지 않는다.** `filledQty` 가 비정수·음수면 **그 키를 삭제한다**(모르게 됐다).
  - `forgetHeldQty(map, ticker)` → 키 삭제. `map` 이 `null` 이면 no-op.

### 6.4 문구 (확정)

**하향(clamp):** 로그 1건 + 카톡 **종목당 하루 1회**(새 `Set` — `sellClampNotified`).
```
⚠️ [005930] 매도 수량 하향 10주 → 4주 (기동 잔고 기준) reason=STOP_LOSS
```
```
⚠️ 삼성전자(005930) 매도 수량을 10주 → 4주 로 줄여 전송했습니다
기동 시 잔고 대조 기준 보유가 계획보다 적습니다(사유 STOP_LOSS).
HTS 에서 실제 보유 수량을 확인하세요.
```

**차단(`NO_SELLABLE_QTY`):** 기존 `result.skipped` 분기를 그대로 지난다(로그 + `noteSellFailure`). 여기에 카톡 **종목당 하루 1회**만 더한다(`noSellableQtyNotified`).
```
⚠️ 삼성전자(005930) 매도 미전송 — 기동 잔고 기준 보유 0주
요청 10주. positions.json 과 실잔고가 어긋났습니다(사유 STOP_LOSS).
HTS 에서 보유 수량을 확인하세요.
```
- **새 실패 분기를 만들지 않는다.** 기존 스트릭(`SELL_FAIL_MAX` 3 · `SELL_FAIL_COOLDOWN_SEC` 60)이 반복을 억제한다. 이 차단 경로는 **KIS 를 1회도 부르지 않으므로** 스트릭을 소비해도 예산상 손해가 없다.
- **수렴 거동(의도된 것):** 100주 요청이 4주로 하향돼 체결되면 파일에는 96주가 남고, 다음 tick 에 같은 손절이 다시 참이 되며 원장은 0 이라 `NO_SELLABLE_QTY` 로 막힌다 → 카톡 1건 + 3회 후 억제. **잔여 포지션을 코드가 지우지 않는다**(추론으로 포지션을 없애는 것은 이 스펙의 범위가 아니고, E-3 가 같은 이유로 판정만 한다).

### 6.5 드라이런

드라이런은 `reconcileWithBroker` 가 즉시 반환하므로 원장이 **항상 `null`** 이고, 게이트는 **실행되지만 언제나 통과**한다. 즉 드라이런 거동은 이 스펙 전후가 동일하다.
**따라서 이 가드의 검증 주체는 드라이런이 아니라 §9 의 주입 테스트다.** 이것을 구현자가 오해하지 않도록 주석에 남긴다.

---

## §7. 변경 대상

| 파일 | 변경 |
|------|------|
| `engine/executor.mjs` | `classifyCashBlock`·`sellQtyGate` 신설(export) · `cashGate` 가 전자만 사용 · `executeSignal` 에 `heldQty` 옵션과 매도 분기 · `clampedFrom` 반환 · `resolvePendingOrders` 반환에 `fills` |
| `engine/daemon.mjs` | 원장 전역 1개 + 순수 함수 3개(export) · `reconcileWithBroker` 성공 시 초기화 · `executeSellSignal` 이 `heldQty` 전달 + 하향/차단 알림 · `handleEntrySkip` 에 `MARGIN_DEBT` 분기 · 체결/미확정 만료에서 원장 갱신 · 알림 `Set` 2개 |
| `scripts/test-gate.mjs` | 게이트 9건 신설 (§9) |
| `docs/SystemDesign.md` §4.3 3층 | ❌·△ 2항목을 ✅ 로 · 남은 2건 문구 정리 (**구현·리뷰 통과 후**) |
| `docs/WORK-NEXT-backlog.md` · `docs/STATUS.md` · `CLAUDE.md` | 종결 절차에서만 (§12) |

**마이그레이션: 0건.** `state/*.json` 스키마 불변 · Supabase 마이그레이션 불변(0018 유지) · 미러 매핑 불변. 하향된 매도는 `orders` 행에 **실제로 나간 수량**이 실려 사실과 일치한다.

---

## §8. 불변식

1. **모르면 통과한다.** 원장이 `null` 이거나 키가 없으면 매도 거동은 이 스펙 이전과 **바이트 단위로 동일**하다.
2. **매도를 늘리지 않는다.** 가드는 수량을 **줄이거나 막을** 뿐, 새 매도를 만들거나 키우지 않는다.
3. **손절 우선(§6.1) 판정 순서는 건드리지 않는다.** 가드는 시그널 **생성 뒤 · 전송 앞**의 한 지점에만 있다.
4. **미수 동결은 매수만 막는다.** 매도 경로에서 `classifyCashBlock` 이 호출되는 일은 없다.
5. **KIS 호출 증감 0회.** 두 가드 어디에도 새 `fetch` 가 없다.
6. **원장은 파일·DB 에 없다.** 프로세스 메모리 전용.
7. **`pending.qty` 는 언제나 실제 전송 수량이다.**
8. `entryFrozen` 의 의미(*"신규 진입만 동결"*)를 확장하지 않는다.

---

## §9. 게이트 — `scripts/test-gate.mjs` 9건 (444 → **453**)

> 규약: **소스 grep 과 값 단언을 함께 둔다.** 성질을 재고 대리 지표를 재지 않는다.
> 함수 경계를 잘라낼 때 구분자는 **진짜 줄바꿈**이다 — 이스케이프하면 `indexOf` 가 -1 이라 검사 대상이 파일 전체가 되고 **단언이 초록인 채로 죽는다**(`Z-1` 에서 이 유형 3건).

| ID | 성질 | 방식 |
|----|------|------|
| **G-E6a ★★** | `classifyCashBlock` 의 우선순위: 음수는 **`MARGIN_DEBT`**, 부족은 `INSUFFICIENT_CASH`, 충분은 `null` | 값 단언 — `(-1, 1000)→'MARGIN_DEBT'` · `(-1, 1)→'MARGIN_DEBT'` · `(0, 1000)→'INSUFFICIENT_CASH'` · `(999,1000)→'INSUFFICIENT_CASH'` · `(1000,1000)→null` · `(1001,1000)→null` |
| **G-E6b ★★** | `cashGate` 가 그 판정만 쓴다 | 소스 — `executor.mjs` 의 `cashGate` **함수 본문**에 `classifyCashBlock(` 호출이 있고 `orderableCash < needed` 리터럴 비교가 **0건** |
| **G-E6c ★★** | daemon 이 `MARGIN_DEBT` 에서 **동결한다** | 소스 — `handleEntrySkip` 본문에 `MARGIN_DEBT` 분기가 있고 그 블록 안에 `entryFrozen = true` 가 있으며 **`INSUFFICIENT_CASH` 분기보다 앞**(인덱스 비교) |
| **G-E6d ★★** | 미수 카톡은 **하루 1건** · 문구가 "신규 매수" 를 명시 | 소스 — 발송이 `!entryFrozen` 가드 안에 있다 + 문자열에 `신규 매수` 포함 · `매매 중단` **불포함** |
| **G-E6e ★★** | `sellQtyGate` 표 (§6.1) | 값 단언 — `(10,null)→10` · `(10,undefined)→10` · `(10,NaN)→10` · `(10,'4')→10` · `(10,-1)→10` · `(10,1.5)→10` · `(10,10)→10` · `(10,25)→10` · `(10,4)→4` · `(10,0)→null` |
| **G-E6f ★★** | 하향이 **주문·로그·pending 전부**에 관통한다 · 차단은 **`trades.jsonl` 을 남기지 않는다** | 값 단언 — 임시 `STOCK_ROOT` + `executeSignal({side:'sell',qty:10,...},{dryRun:true,heldQty:4})` → `pending.qty===4 && trade.qty===4 && clampedFrom===10` · 같은 시그널 `heldQty:0` → `skipped && reason==='NO_SELLABLE_QTY'` **이고 `trades.jsonl` 행 수 증가 0** |
| **G-E6g ★★** | 두 가드가 서로의 축을 침범하지 않는다 · `heldQty` 기본값이 `null` | 소스 — `executeSignal` 본문에서 `cashGate(` 는 `side === 'buy'` 블록 안에만, `sellQtyGate(` 는 `side === 'sell'` 블록 안에만 · 시그니처에 `heldQty = null` |
| **G-E6h ★★** | daemon 배선 5축 (§6.3 표) | 소스 — ① `executeSellSignal` 본문에 `heldQty:` 전달 ② 진입 경로 `executeSignal(sig, { dryRun: DRY_RUN })` 에는 `heldQty` **없음** ③ `reconcileWithBroker` 성공 경로에 `initHeldQty(` ④ `unconfirmedExpired` 루프에 `forgetHeldQty(` ⑤ 체결 반영 경로에 `applyFillToHeldQty(` |
| **G-E6i ★★** | 원장 순수 함수 3종의 규칙 | 값 단언 — `initHeldQty([{ticker:5930,qty:10}])` 의 키가 `'5930'` 문자열 · `qty:'10'`·`qty:0`·`qty:-1` 행은 **키 없음** · `applyFillToHeldQty` 가 **없는 키를 만들지 않음** · 있는 키에 `buy 5 → +5` / `sell 4 → −4` / 하한 0 · `filledQty:-1` → **키 삭제** · `forgetHeldQty(null,'x')` no-op |

### 역주입 검증 (구현자 필수 · **`exit code` 로만 판정한다**)

테스트 **이름·출력 문자열 grep 으로 판정하지 마라** — 이름에 그 문구가 들어 있어 거짓 양성이 난다.

| # | 주입 | 빨개져야 하는 게이트 |
|---|------|----------------------|
| ⓐ | `classifyCashBlock` 에서 음수 분기를 `needed` 비교 **뒤로** 옮긴다 | G-E6a |
| ⓑ | `sellQtyGate` 의 하향을 `requestedQty` 그대로 반환으로 바꾼다 | G-E6e · G-E6f |
| ⓒ | `executeSignal` 의 `heldQty` 기본값을 `0` 으로 바꾼다 | G-E6g (실운영에서는 **매도 전멸**) |
| ⓓ | `handleEntrySkip` 의 `entryFrozen = true` 를 지운다 | G-E6c |
| ⓔ | `applyFillToHeldQty` 가 없는 키를 생성하게 한다 | G-E6i |
| ⓕ | 하향 시 `pending.qty` 만 원래 수량으로 되돌린다 | G-E6f |

판정:
```powershell
node scripts/test-gate.mjs; $LASTEXITCODE   # 주입 중 → 1 이어야 한다
# 주입 되돌린 뒤
node scripts/test-gate.mjs; $LASTEXITCODE   # → 0 · "453건 통과"
```

---

## §10. 토큰 · KIS · 비용

- **LLM 호출 증감: +0회/일.** 두 가드 모두 결정론적 룰이다.
- **KIS 호출 증감: +0회/일.** 새 조회 없음(§4.1).
- **카톡:** 미수 시 +1건/일(계좌 단위) · 수량 이상 시 +1건/종목/일. 정상일에는 **0건**.
- **유료 인프라·의존성 추가 0.** 제0원칙 승인 대상 아님.

---

## §11. 확인 필요 — 되돌려 묻는다

- ⚠️ **`paper`(모의) 계좌에서 `ord_psbl_cash` 가 음수가 되는가.** 모의는 증거금 100%라 미수 자체가 발생하지 않을 가능성이 크다([`SystemDesign.md`](SystemDesign.md) §4.3 말미에도 *"실측 확인 필요"* 로 남아 있다).
  **결과와 무관하게 가드는 넣는다** — `live` 전환 시 그대로 위험이 되기 때문이다. 다만 **그렇다면 이 경로는 `live` 전까지 실측이 불가능하고**, 검증은 §9 의 값 단언(`classifyCashBlock` 주입)이 **유일한 근거**가 된다. 스펙은 그 사실을 명시하고 넘어간다. ⛔ **실계좌에서 일부러 미수를 내는 검증을 하지 마라.**

---

## §12. 배정

| 작업 | 담당 |
|------|------|
| 엔진 구현(`executor.mjs`·`daemon.mjs`) + 게이트 9건 + 역주입 6건 | **`trading-engineer`** |
| 리뷰 (`order:` `stoploss:` `money:` `idem:` `race:` 축 필수) | **`code-reviewer`** |
| 커밋·배포 | `git-release-manager` (**사용자 요청 시에만**) |
| 대시보드 | **없음** — 화면 변경 0 (비범위 §2) |

---

## §13. 검증 절차

1. **오프라인 회귀** (KIS·계좌 불필요)
   ```powershell
   node scripts/test-gate.mjs            # 453건 통과
   node scripts/test-command-queue.mjs   # 623·662 행 정규식이 살아 있는지
   ```
2. **역주입 6건** — §9 표대로. `$LASTEXITCODE` 로만 판정.
3. **드라이런 1회** — 거동이 **변하지 않았음**을 확인한다(원장 `null` · 가드 no-op).
   ```powershell
   node --env-file=.env engine/daemon.mjs --dry-run --once
   ```
   확인할 것: 기동 로그에 원장 초기화가 **찍히지 않는다**(드라이런은 잔고 대조를 건너뛴다) · 기존 진입·매도 로그 형태가 동일 · 예외 0건.
4. **실거래 드라이런 아님 경로는 실행하지 않는다.** 데몬 실기동 검증은 다음 장중 정상 운영으로 대체한다(추가 KIS 호출이 0이므로 별도 실물 실행이 필요 없다).

---

## §14. 종결 절차 (구현·리뷰·커밋이 **전부** 끝난 뒤)

⛔ **승인 시점에 아카이브로 옮기지 마라**(2026-08-31 실패 사례 — 구현 0줄인 채로 아카이브된 전례).

1. `docs/SystemDesign.md` §4.3 3층의 ❌·△ → ✅ + 근거 파일·행 갱신 · *"남은 2건은 백로그 후보 E-6"* 문장 제거.
2. `docs/WORK-NEXT-backlog.md` — 🚨 선결 과제 절의 **E-6 항목 삭제** · "다음에 할 수 있는 것" 표의 E-6 행 제거 · 후보 E 절 6번을 닫힌 항목으로 정리.
3. `docs/STATUS.md` 최근 작업 이력에 커밋 해시와 함께 1건 추가(**직전 2건만 유지**).
4. `CLAUDE.md` 최상단 — 살아 있는 스펙 포인터 교체 + **재발 방지 조항 2줄**:
   - ⛔ `executeSignal` 의 `heldQty` 기본값을 `0` 으로 바꾸지 마라(호출부 누락 1건이 매도 전멸).
   - ⛔ 매도 가드를 "전량 거부" 로 바꾸지 마라 · ⛔ 매도 상한에 `availableQty` 를 쓰지 마라(우리 pending 이 다음 매도를 깎는다).
5. 이 파일을 `docs/archive/WORK-2026-09-14-e6-order-guards.md` 로 이동 · 참조 링크에 `archive/` 경로 부여.

---

## 면책

이 문서는 자동매매(모의) 시스템의 내부 설계 스펙이며 **투자 자문이 아니다.** 모의투자 성과는 실거래를 보장하지 않는다.
