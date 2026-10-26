# WORK — 주문 API 타임아웃

> **상위 설계:** [`ARCHITECTURE.md`](../ARCHITECTURE.md) §5.2 (주문 엔드포인트) · §6.1 (판정 우선순위 — 손절 우선) · §6.2 (멱등성) · [`SystemDesign.md`](../SystemDesign.md) §4.4 (현금 현물만)
> **성격:** POST 3건(`buy`·`sell`·`cancel`)에 타임아웃을 붙인다. 리스크 로직·주문 스키마·`live` 스위치는 건드리지 않는다. 조회 경로(`getExecutions`·`getOrderableCash`·`getBalance` 등)의 타임아웃은 E-5 에서 이미 닫혔다.
> **작성:** 2026-08-25 · **기획자:** trading-planner · **크기:** S (세션 1개)
> **상태:** **스펙 확정 — 구현 대기** (2026-08-25) · **담당:** `trading-engineer` (구현) → `code-reviewer` (리뷰) → `git-release-manager` (사용자 요청 시 커밋)
> **선행:** 없음 (조회 타임아웃 E-5 는 완료) · **후행:** 후보 S(예약주문 백스톱) 동결 해제 시 §⑧에서 예약 POST 를 같은 규약으로 정리

---

## 0. 이 작업의 불변식

1. **손절 판정 우선순위(§6.1)를 흔들지 않는다.** 타임아웃이 어떻게 걸리든 손절 매도가 익절·진입보다 먼저 검사되는 규칙을 유지한다.
2. **중복 주문 금지(§6.2).** POST 가 응답 없이 끊긴 상태를 **"주문 없음"으로 간주해 곧바로 재시도하지 않는다.** `pendingOrder` 가드가 서 있는 동안은 같은 종목의 새 주문이 나가지 않는다.
3. **매도(손절·익절) 실패는 조용히 넘기지 않는다.** 이미 존재하는 `noteSellFailure` 스트릭(§③-3)에 타임아웃도 실패로 계상한다 — 새 억제 경로를 추가하지 않는다.
4. **모든 신규 아웃바운드 `fetch` 는 `httpTimeoutMs()`를 쓴다(CLAUDE.md 함정).** 이 스펙이 유일한 예외였던 POST 3건을 닫는다.
5. **`TRADING_MODE=live` 는 이 스펙으로 열지 않는다.** paper 에서 검증하고 그대로 둔다.
6. **비용 발생 없음(제0원칙).** 신규 인프라·유료 티어·크론·외부 서비스 없음. env 1~3개만 늘어난다.

---

## ① 왜 이 변경인가

`engine/httpTimeout.mjs` 모듈 주석이 명시한다:

> 데몬 메인 루프는 `while (true) { writeHeartbeat(); await tick() }` 라 **직렬**이다. `tick()` 안의 `await fetch` 하나가 응답을 못 받으면 ① 그 뒤 모든 종목의 손절·익절 감시가 정지하고 ② 로컬 하트비트가 갱신되지 않으며 ③ 원격 STOP 도 듣지 않는다. 예외가 아니라 **대기**라 로그 한 줄 남지 않는다.

E-5 는 이 방어를 GET 경로 전부에 붙였지만 **POST 3건(`engine/kis/order.mjs` 의 `buy`·`sell`·`cancel`)은 남겼다** — 멱등성과 얽히기 때문이다. 조회는 실패해도 다음 tick 이 다시 부르면 그만이지만, 주문은 **"보냈는데 응답을 못 받았다"** 가 되면:

- **접수 성공 후 응답 유실** — 서버에 주문이 남아 있는데 우리는 모른다. 재시도하면 중복.
- **네트워크 단절로 미접수** — 서버에 없다. 재시도하면 정확히 한 번 접수.
- **KIS 게이트웨이 지연** — 알 수 없다.

이 셋을 클라이언트가 확실히 구분할 방법은 없다. 그래서 **타임아웃 발생 시 즉시 재시도 금지**가 이 스펙의 핵심이다.

동시에 **타임아웃 없이 두면 이번 tick 은 손절 감시가 정지한 채 KIS 응답이 올 때까지 매달린다** — POST 하나가 손절·하트비트·STOP 을 함께 죽인다. 그러므로 "타임아웃은 반드시 걸되, 발생 시 재시도는 하지 않는다"가 유일한 안전한 조합이다.

### 이 작업이 안 하는 것

- **`order.mjs` 재시도 루프.** 재시도 판정은 호출부(daemon·executor)의 다음 tick 이 한다 — 이 모듈은 그대로 "한 건 보낸다" 만 한다.
- **예약주문(`orderResv.mjs`) 재정비.** 후보 S 는 동결 상태다(§⑧). 타임아웃만 걸고 재시도 정책은 후보 S 재개 시 함께 정한다.
- **`live` 전환·모의/실전 코드 분기 확장.** paper 에서 검증한 값을 그대로 쓴다.
- **잔고 대조로 "미확정 주문" 강제 확정.** 잔고 조회는 다음 정기 pending resolve 사이클에 이미 도는데, 그것 말고 별도 강제 확정 로직을 추가하지 않는다 — 복잡도 대비 이득이 없다.

---

## ② 결정 (사용자 확정 · 2026-08-25)

### ②-1 타임아웃 값 — 조회보다 길다

| POST | env | 기본값 | 근거 |
|---|---|---|---|
| `buy` / `sell` | `KIS_ORDER_TIMEOUT_MS` | **10000ms (10초)** | 조회(5초 기본)의 2배. 주문 확정은 KIS 라우팅·거래소 접수까지 가야 응답이 오므로 조회보다 느리다. E-5 가 GET 5초로 정한 뒤 실측에서 조회 응답이 300~800ms 대인 것을 확인했다. 주문은 실측 데이터가 없으므로 **여유를 3~4배 잡는다.** 손절 감시 관점에서는 10초도 길지만 **오탐(정상 접수를 타임아웃으로 오인)이 재시도를 유발하지 않는 설계**라 짧게 잡을 이유가 없다. |
| `cancel` | `KIS_CANCEL_TIMEOUT_MS` | **10000ms (10초)** | 같은 endpoint(`order-rvsecncl`)라 특성이 같다. 별도 env 로 나눈 이유는 §⑦-3 — 취소가 안 걸리는 상황에서만 조정하도록. |

**상·하한은 `httpTimeoutMs()` 규약대로 1000~60000ms.** 범위 밖·비수치는 조용히 기본값으로 되돌린다.

### ②-2 타임아웃 발생 시 상태 전이 — 선택지 (a)+(b) 혼합

세 선택지 중 **"(b) 미확정 상태를 두고 다음 resolve 사이클에서 확정한다"** 를 채택한다. 이유:

- **(a) 발주 실패로 간주 + `pendingOrder` 지우기** — 접수 성공한 주문이 있으면 다음 tick 에 같은 조건으로 재발주해 중복. 불변식 2 위반.
- **(b) 미확정 pending 을 두고 resolve 가 확정** — `getExecutions({ filled: 'all' })` 로 orderId 없이도 **당일 · 종목 · 우리가 보낸 수량/가격/side · 대략 시각** 조합으로 매칭 가능. 접수됐으면 다음 사이클에 orderId 를 회수하고, 접수 안 됐으면 계속 미확정으로 남는다.
- **(c) 카톡 알림 + 감시 정지** — 사람이 판단하는 편이 가장 안전하지만, 손절 매도 타임아웃이 종목당 감시를 완전히 껐다가 사람이 놓치면 손실 확대. **매도는 (b) 로 처리하되 미확정 상태가 일정 시간 이상 유지되면 (c) 카톡으로 알린다** — 이것이 §③-4 의 미확정 상한.

즉 (b) 를 기본으로 하고 미확정이 오래 남으면 (c) 로 승격.

#### ②-2-a 미확정 pending 스키마 확장

`positions[i].pendingOrder` 에 필드 3개 추가:

```jsonc
{
  "orderId": null,               // ← 타임아웃 발생 시 null. 지금까지는 항상 string.
  "orgNo": null,                 // ← 함께 null
  "side": "sell",
  "qty": 100,
  "price": 75400,
  "market": false,
  "reason": "STOP_LOSS_HIT",
  "submittedAt": "2026-08-25T09:03:11.000Z",
  "attempts": 1,

  // 신규 3필드 (타임아웃 경로에서만 채운다)
  "status": "unconfirmed",       // 기본 "sent". 타임아웃 시 "unconfirmed"
  "unconfirmedSince": "2026-08-25T09:03:21.000Z",  // 타임아웃 발생 시각
  "unconfirmedReason": "timeout" // 지금은 "timeout" 만. 향후 다른 사유 확장 여지
}
```

- **`status` 필드는 없어도(=`undefined`) `"sent"` 로 취급.** 이월 포지션(기존 pendingOrder)을 마이그레이션하지 않는다 — 없는 필드는 정상 접수로 본다.
- **`unconfirmedSince` 는 별도 필드다** — `submittedAt` 은 주문을 보낸 시각, `unconfirmedSince` 는 타임아웃을 만난 시각. 데몬 재시작 후에도 이 시각을 기준으로 상한을 판정한다.

#### ②-2-b `resolvePendingOrders` 확장

`engine/executor.mjs` 의 `resolvePendingOrders` 가 미확정 pending 을 다룰 수 있어야 한다. 지금은 `p.pendingOrder.orderId` 로 KIS 응답 map 을 조회하는데, 미확정은 `orderId` 가 없다.

**두 경로가 있다:**

1. **orderId 존재** — 기존 로직 그대로.
2. **`status === 'unconfirmed'`** — KIS `getExecutions` 결과 중 **당일 · 같은 ticker · 같은 side · 같은 qty · 같은 price(지정가) · `submittedAt` ± 60초** 로 매칭. 매칭되면 pending 을 정상 상태(`orderId` 회수)로 되돌리고 다음 사이클에 일반 경로로 확정. 매칭 안 되면 미확정 유지.

**매칭 실패는 "접수 안 됨"이 아니라 "아직 모름"이다** — KIS 조회가 늦게 반영되는 경우가 있으므로 몇 사이클 동안 매칭을 시도한다. §③-4 상한 안에서 매칭되지 않으면 그때 미접수로 확정한다.

### ②-3 `cancel` POST 는 재시도해도 안전한가 — **확인 필요**

**현재 스펙에서는 재시도하지 않는다.** `daemon.mjs` 의 `cancelStalePendings` 가 이미:

- `PENDING_CANCEL_RETRY_SEC` 간격으로 재시도
- `PENDING_CANCEL_MAX` 회 초과 시 카톡

의 구조를 갖고 있어, 취소 POST 가 타임아웃을 만나면:

1. 예외로 던지고 `cancelStalePendings` 의 `catch (e) { log }` 가 잡는다.
2. `po.cancelAttempts` 가 +1 되고 `po.cancelRequestedAt` 이 지금으로 찍힌다.
3. `PENDING_CANCEL_RETRY_SEC` 뒤 다시 시도.

**여기서 위험 지점** — 이미 KIS 서버에 취소가 접수되었는데 응답만 유실된 경우, 다음 시도는 "이미 취소된 주문의 재취소" 다. KIS 가:

- (α) 오류로 답한다 → 카톡으로 실패 알림. 사용자가 미체결 조회로 확인하면 실제로는 취소됐음을 볼 수 있다. **알림 문구가 이 가능성을 언급해야 한다.**
- (β) 정상으로 답한다 → 무해.

**KIS 공식 응답 규약이 우리 리포에 실측된 적 없다.** 스펙 §미결에 남기고 `trading-engineer` 가 구현 후 mock 테스트 or `paper` 재현으로 확인한다. **어느 쪽이든 이 스펙 자체는 안전하다** — (α) 여도 손실은 없고 알림만 온다.

### ②-4 예약주문(`orderResv.mjs`)은 타임아웃만 건다 — 재시도 정책은 후보 S 재개 시

`orderResv.mjs` 의 `placeSellReservation`·`cancelReservation` 도 POST 다. 후보 S 는 모의 미지원(`EGW02006`) 으로 동결 상태이지만 **`live` 전환과 함께 깨어난다.** 그때까지 이 파일은 실행되지 않는다.

**이번 스펙에서 처리:**

- 두 함수의 `fetch` 에 `AbortSignal.timeout` + `httpTimeoutMs('KIS_ORDER_TIMEOUT_MS', 10000)` 을 붙인다. **같은 env 를 공유** — 예약주문 전용 env 를 새로 만들지 않는다(현재는 실행 경로 없음, 후보 S 재개 시 필요하면 분리).
- **상태 전이(미확정 pending)는 만들지 않는다.** 후보 S 는 자체 상태 파일(`state/backstop.json`)을 쓰고 데몬 tick 밖에서 도는데, 미확정 로직을 지금 미리 넣으면 검증 못 하는 코드가 손절 백스톱 경로에 생긴다(불변식 6 재개 스펙에서 정한 원칙과 어긋난다).
- **타임아웃 시 예외를 그대로 던진다.** 호출부(장후 스크립트)가 사람이 보는 자리에서 실행되므로 사용자가 로그로 알아챈다.

`orderResv.mjs` 의 §⑧-3 문구는 후보 S 재개 스펙에서 확정한다 — **이 스펙에서는 타임아웃만 건다.**

### ②-5 로그·카톡

**로그는 반드시 남긴다** — 매매 로그가 유일한 실패 근거다.

| 사건 | 로그 문구 (`engine.log`) | 카톡 |
|---|---|---|
| 매수 POST 타임아웃 | `[${ticker}] 진입 주문 타임아웃 (${timeoutMs}ms) — 미확정` | 없음(다음 tick 이 처리) |
| 매도 POST 타임아웃 | `[${ticker}] 매도 주문 타임아웃 (${timeoutMs}ms) — 미확정 (${reason})` | 없음(§③-4 상한에서 승격) |
| 취소 POST 타임아웃 | `[${ticker}] 취소 요청 타임아웃 (${timeoutMs}ms) — 재시도 예정` | 없음(기존 카톡이 3회 실패 시 발송) |
| 미확정 매칭 성공 | `[${ticker}] 미확정 주문 매칭 성공 (orderId=${odno})` | 없음 |
| 미확정 상한 초과(§③-4) | `⚠️ [${ticker}] 주문 미확정 ${상한}초 — 수동 확인 필요` | 발송(문구 §③-4-b) |

**카톡 규약(§7.3)에 맞춘다** — 매수·매도 체결 메시지와 섞이지 않는 별도 경보. `notifySafe()` 를 통과한다(실패해도 매매를 막지 않는다).

---

## ③ 세부 스펙

### ③-1 `engine/kis/order.mjs` 수정

**세 함수 모두 같은 패턴으로 바꾼다:**

```javascript
// 상단에 import 추가
import { httpTimeoutMs, timeoutMessage } from '../httpTimeout.mjs'

// 기본값 상수 (파일 상단)
const DEFAULT_ORDER_TIMEOUT_MS = 10_000
const DEFAULT_CANCEL_TIMEOUT_MS = 10_000

// placeOrder 안
const timeoutMs = httpTimeoutMs('KIS_ORDER_TIMEOUT_MS', DEFAULT_ORDER_TIMEOUT_MS)
let res
try {
  res = await fetch(`${kis.baseUrl}/uapi/domestic-stock/v1/trading/order-cash`, {
    method: 'POST',
    headers: commonHeaders(kis, token, trId),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  })
} catch (e) {
  // 원본 예외 문구에 body(앱키·시크릿 없음이지만 계좌·수량이 있다)가 섞이지 않게 한 층 감싼다.
  const err = new Error(`KIS ${side} 주문 타임아웃 or 통신 오류: ${timeoutMessage(e, timeoutMs)}`)
  err.name = 'OrderTimeout'
  err.timeoutMs = timeoutMs
  err.side = side
  throw err
}
```

- `cancel` 도 같은 패턴, env 는 `KIS_CANCEL_TIMEOUT_MS`.
- **`err.name = 'OrderTimeout'` 이 executor·daemon 이 타임아웃 vs 일반 실패를 구분하는 유일한 신호다.** KIS 가 응답을 준 실패(`rt_cd !== '0'`)는 예전대로 그냥 `Error` 로 던진다.

### ③-2 `engine/executor.mjs` — `executeSignal` 확장

기존 `try { orderResult = await buy(args) }` 를 이렇게 바꾼다:

```javascript
try {
  orderResult = await buy(args)
} catch (e) {
  if (e?.name === 'OrderTimeout') {
    // 미확정 pending 을 만들어 반환 — 상위(daemon)가 attachPending 한다.
    const pending = {
      orderId: null,
      orgNo: null,
      side: signal.side,
      qty: signal.qty,
      price: signal.market ? null : signal.price,
      market: !!signal.market,
      reason: signal.reason,
      submittedAt: new Date().toISOString(),
      attempts: 1,
      status: 'unconfirmed',
      unconfirmedSince: new Date().toISOString(),
      unconfirmedReason: 'timeout',
    }
    // trades.jsonl 에도 남긴다 — 나중에 감사할 때 orderId 없이도 이 사건이 있었음을 안다.
    appendJSONL(statePath('trades.jsonl'), {
      ts: new Date().toISOString(),
      ticker: signal.ticker,
      side: signal.side,
      qty: signal.qty,
      price: signal.market ? null : signal.price,
      market: !!signal.market,
      reason: signal.reason,
      strategyTag: signal.strategyTag ?? null,
      orderId: null,
      orgNo: null,
      dryRun,
      notified: false,
      event: 'ORDER_TIMEOUT',
    })
    return { pending, trade: null, orderResult: null, timedOut: true }
  }
  throw e
}
```

매도(`sell`)도 같은 패턴. `dryRun` 경로에는 타임아웃이 발생하지 않으므로 손대지 않는다.

### ③-3 `engine/daemon.mjs` — 타임아웃 응답 처리

#### ③-3-a 매수 진입 경로 (line ~492)

```javascript
try {
  const result = await executeSignal(sig, { dryRun: DRY_RUN })
  if (result.skipped) {
    handleEntrySkip(c, result)
    continue
  }
  cashCheckFailStreak = 0
  const { pending, timedOut } = result

  if (timedOut) {
    log(`[${c.ticker}] 진입 주문 타임아웃 — 미확정 상태로 pending 등록`)
    // 포지션은 낙관적으로 만든다 — 접수됐으면 매칭으로 확정, 아니면 §③-4 상한 뒤 정리.
    // 이 낙관적 생성이 없으면 미확정 접수 성공을 확인할 때 avgPrice·strategy_key 같은
    // 근거 데이터가 사라져 실현손익 산정 근거가 없어진다.
    const newPos = { /* 기존과 동일한 스키마, pendingOrder: pending */ }
    positionsData.positions.push(newPos)
    positionsData.updatedAt = new Date().toISOString()
    savePositions(positionsData)
    markTrades()
    // 카톡은 이 지점에서 보내지 않는다 — 접수 여부 불명이라 "매수 체결" 문구는 오독을 부른다.
    continue
  }

  // 기존 정상 경로 (pending 이 orderId 를 가진 경우)
  ...
}
```

**중요 판단:** 미확정 매수 pending 이 있는 상태로 데몬을 재시작하면 이 포지션이 남아 있다 — 다음 pending resolve 사이클(30초)에서 매칭이 돈다. 매칭되면 `avgPrice` 는 낙관 값(진입가) 그대로 두고, 실제 체결가는 `applyPendingFill` 이 KIS 응답의 `avgFillPrice` 로 정정한다(기존 로직).

**만약 매칭 안 되고 상한 초과 → §③-4 로 포지션 제거.**

#### ③-3-b 매도 (손절·익절) 경로

`executeSellSignal`(line ~818 부근)에서:

```javascript
try {
  const result = await executeSignal(sig, { dryRun: DRY_RUN })
  ...
  if (result.timedOut) {
    log(`[${sig.ticker}] 매도 주문 타임아웃 — 미확정 pending 등록 (${sig.reason})`)
    positionsData.positions = attachPending(positionsData.positions, sig.ticker, result.pending)
    savePositions(positionsData)
    markTrades()
    // noteSellFailure 는 부르지 않는다 — 실패 상한은 §③-4 미확정 상한이 담당한다.
    // (§7.3 매도 카톡도 안 보낸다 — 미체결이므로.)
    return true  // pending 등록 성공. 다음 tick 이 판정 스킵.
  }
  ...
}
```

**주의:** 매도 미확정 pending 이 등록되면 `hasPendingOrder(position)` 가드가 그 종목의 다음 손절 판정을 스킵한다. **매도가 실제로 접수되지 않았다면 손절 감시가 꺼진 채 방치된다** — 이걸 방어하는 것이 §③-4 미확정 상한이다.

#### ③-3-c `resolvePendingOrders` 미확정 매칭

`engine/executor.mjs` 의 `resolvePendingOrders` 를 다음처럼 확장:

```javascript
// dryRun 이 아닐 때만 매칭한다 — dryRun 경로는 타임아웃이 없다.
if (!dryRun) {
  const unconfirmed = positions.filter(p => p.pendingOrder?.status === 'unconfirmed')
  if (unconfirmed.length > 0) {
    // 오늘 체결 조회를 한 번 더 부른다 (기존 조회와 같은 filter 로).
    // 이미 위에서 부른 결과를 재사용해도 좋다 — 구현 판단.
    for (const p of unconfirmed) {
      const po = p.pendingOrder
      const match = executions.find(e =>
        e.ticker === p.ticker &&
        e.side === po.side &&
        e.orderQty === po.qty &&
        (po.market || e.orderPrice === po.price) &&
        // submittedAt ± 60초 매칭
        Math.abs(Date.parse(e.orderDate + 'T' + (e.orderTime ?? '000000')) - Date.parse(po.submittedAt)) < 60_000
      )
      if (match) {
        // orderId 회수. 다음 사이클에 일반 경로로 확정 진행.
        p.pendingOrder = { ...po, orderId: match.orderId, orgNo: null /* orgNo 는 회수 불가 */, status: 'sent' }
        log(`[${p.ticker}] 미확정 주문 매칭 성공 (orderId=${match.orderId})`)
      }
    }
  }
}
```

**한계 — 스펙에 명시:**

- `orgNo` 는 체결 조회 응답에 없다(응답 필드는 `odno` 만). 미확정에서 회수된 pending 은 `orgNo=null` 이라 **취소 API 를 부를 수 없다.** 만약 취소가 필요한 상황(오래 미체결)이면 `cancelStalePendings` 가 `orgNo` 없음을 감지하고 시도 자체를 스킵한다 — 이 경우 `PENDING_CANCEL_MAX` 도달 시 카톡으로 승격되어 사용자가 KIS HTS 로 수동 취소한다. **이 경로는 로그로 명시.**
- 시각 매칭 60초는 KIS 체결 조회의 `ord_tmd` 정밀도가 초 단위인 데서 온다. 데몬-KIS 서버 시계 편차 여유 포함.

#### ③-3-d 매도 매칭 성공 처리

매도 미확정이 매칭되면 `applyPendingFill` 이 정상 경로로 처리한다 — **이때 매도 체결 카톡이 여기서 나가야 한다**(§7.3). 지금 매도 카톡은 `executeSellSignal` 에서 주문 전송 직후 나가는데, 미확정 경로에서는 그때 안 나갔으므로 **`resolvePendingOrders` 가 성공 처리한 매도에 대해 카톡을 대신 보낸다.**

이 규약을 지키려면 `resolvePendingOrders` 가 사이드 이펙트로 카톡을 부르든지, `daemon` 에 반환값을 넘겨 부르든지 해야 한다. **후자를 택한다** — 반환 필드 `sellFillsToNotify` 를 추가하고 daemon 이 순회하면서 `notifySafe(sellMessage(...))` 를 부른다.

**세부 데이터 필요 — 판매 근거(strategyTag·rationale·stopLoss)는 포지션에 남아 있어 정상 카톡과 같은 문구가 가능하다.** 실현손익도 `applyPendingFill` 이 이미 계산한다.

### ③-4 미확정 상한 — (b) → (c) 승격

| 상황 | 상한 |
|---|---|
| 매수 미확정 | **`ORDER_UNCONFIRMED_MAX_SEC=180`** (3분) — 이 시간 안에 매칭 못 하면 미접수로 확정. 포지션 제거, `trades.jsonl` 에 `ORDER_UNCONFIRMED_TIMEOUT` append, 카톡. |
| 매도 미확정 | **`ORDER_UNCONFIRMED_MAX_SEC=180`** (같은 값) — 이 시간 안에 매칭 못 하면 카톡으로 승격. **포지션은 두고 `pendingOrder` 만 제거해 손절 감시를 되살린다** — 이 편이 미체결을 방치하는 것보다 안전하다. 재판정에서 매도 조건이 여전히 참이면 새 주문이 나간다(중복 방지 가드가 해제됐으므로). |

**왜 180초인가:** KIS 체결 조회 반영 지연이 실측 없이는 확언하기 어렵다. 조회를 30초 주기로 부르므로 3분이면 6회 시도 — 그 동안 매칭 못 하면 서버에 없다고 봐도 합리적이다. **env 로 조정 가능(1000~60000ms 규약 대신 이 값은 초 단위)**. 하한 60초 · 상한 900초(15분) 로 검증한다.

#### ③-4-a 매수 미확정 상한 도달 — 포지션 제거

```javascript
// resolvePendingOrders 안, 매칭 실패 후
const unconfirmedAgeMs = Date.now() - Date.parse(po.unconfirmedSince)
if (unconfirmedAgeMs > ORDER_UNCONFIRMED_MAX_SEC * 1000) {
  if (po.side === 'buy') {
    // 매수 미확정 상한 → 포지션 제거
    removed.push(p.ticker)
    appendJSONL(statePath('trades.jsonl'), {
      ts: new Date().toISOString(),
      ticker: p.ticker,
      event: 'ORDER_UNCONFIRMED_TIMEOUT',
      side: 'buy',
      qty: po.qty,
      // (알림 문구용) 접수됐을 가능성 있음
    })
    notifySafe(unconfirmedBuyTimeoutMessage({ ticker: p.ticker, name: p.name, qty: po.qty, unconfirmedSec: Math.round(unconfirmedAgeMs / 1000) }))
    continue  // next.push 하지 않음 → 배열에서 제거
  } else {
    // 매도 미확정 상한 → pendingOrder 만 제거, 포지션 유지
    const { pendingOrder, ...rest } = p
    next.push(rest)
    appendJSONL(statePath('trades.jsonl'), { ts: new Date().toISOString(), ticker: p.ticker, event: 'ORDER_UNCONFIRMED_TIMEOUT', side: 'sell', qty: po.qty })
    notifySafe(unconfirmedSellTimeoutMessage({ ticker: p.ticker, name: p.name, qty: po.qty, reason: po.reason, unconfirmedSec: Math.round(unconfirmedAgeMs / 1000) }))
    continue
  }
}
```

#### ③-4-b 카톡 문구 (§7.3 규약)

**매수 미확정 상한:**

```
⚠️ 진입 주문 미확정 — 삼성전자(005930)

주문  75,400원 × 19주 = 1,432,600원 (매수)
경과  3분 12초 미확정

KIS 응답 유실 가능 — HTS 로 확인 필요.
- 접수됐다면 수동 청산 후 데몬 재기동.
- 접수 안 됐으면 조치 없음.

포지션 등록 취소함(중복 매수 방지).
09:06:23 · 모의투자
```

**매도 미확정 상한:**

```
⚠️ 매도 주문 미확정 — 삼성전자(005930)

주문  손절 · 75,400원 × 100주
경과  3분 12초 미확정

접수 여부 불명. 손절 감시를 재개합니다
(조건이 여전히 참이면 새 주문이 나갑니다).

HTS 에서 미체결 주문 유무를 확인하세요.
09:06:23 · 모의투자
```

---

## ④ 상태 파일 마이그레이션

**필요 없다** — `pendingOrder` 스키마의 `status`·`unconfirmedSince`·`unconfirmedReason` 세 필드는 **없으면 `"sent"` 로 취급.** 이월 포지션도 정상 동작한다.

`state/positions.json` 스키마 문서(§4.3 부근)에 필드 3개 설명을 추가한다 — ARCHITECTURE.md 갱신 항목.

---

## ⑤ ARCHITECTURE.md 변경 지점

| 절 | 변경 | 이유 |
|---|---|---|
| §5.2 (엔드포인트 표) | 각주 추가 — "주문 POST 는 10초 타임아웃(env `KIS_ORDER_TIMEOUT_MS`), 타임아웃 시 미확정 pending 으로 남긴다(§6.2)" | 조회 5초와 값이 다른 이유를 명시 |
| §6.2 (멱등성) | 미확정 pending 규약 절 추가 — `status='unconfirmed'` 정의, 매칭 규약(§③-3-c), 상한 180초(§③-4), 매수/매도 상한 도달 시 처리 차이 | 스펙의 핵심 |
| §4.3 (state/positions.json 스키마) | `pendingOrder` 필드 3개 추가 | 이월 호환 명시 |

**추가하지 않는 것:** §5.3 rate limit(변경 없음), §6.1 판정 우선순위(변경 없음), §6.4 rollover(변경 없음).

---

## ⑥ 새 env 요약

`.env.example` 에 다음 3개 추가 (기본값 · 범위):

```
# 주문 POST 타임아웃 (ms). 범위 밖은 기본값으로 되돌림.
KIS_ORDER_TIMEOUT_MS=10000   # 1000 ~ 60000
KIS_CANCEL_TIMEOUT_MS=10000  # 1000 ~ 60000

# 미확정 pending 상한 (초). 초과 시 매수는 포지션 제거·카톡, 매도는 pending 해제·카톡.
ORDER_UNCONFIRMED_MAX_SEC=180  # 60 ~ 900
```

`docs/COMMANDS.md` 는 **변경 없음** — 새 명령이 필요하지 않다. 데몬 기동은 그대로.

---

## ⑦ 리뷰 체크리스트 (`code-reviewer` 게이트)

**차단 태그가 걸리면 커밋 금지.**

### idem: 멱등성

- [ ] 매수·매도 POST 타임아웃 후 같은 tick 안에서 재시도가 없다.
- [ ] 미확정 pending 이 있는 종목은 `hasPendingOrder` 가 `true` 를 반환해 다음 tick 진입·매도가 스킵된다.
- [ ] 미확정 매수가 매칭 성공 시 포지션 스키마가 훼손되지 않는다 (`avgPrice`·`strategy_key` 유지, `applyPendingFill` 이 실체결가로 정정).
- [ ] `pendingOrder.status` 필드가 없는 이월 포지션이 예전과 동일하게 동작한다.

### order: 주문 정확성

- [ ] `AbortSignal.timeout` 이 `buy`·`sell`·`cancel` 세 함수 모두에 붙었다.
- [ ] `httpTimeoutMs()` 범위(1~60초)와 상수 이름(`KIS_ORDER_TIMEOUT_MS`·`KIS_CANCEL_TIMEOUT_MS`)이 스펙과 일치한다.
- [ ] 타임아웃 예외의 `name === 'OrderTimeout'` 이 유일한 분기 신호로 쓰인다 — 문구 매칭·`instanceof` 로 갈리는 곳이 없다.
- [ ] `orderResv.mjs` 두 함수에도 같은 타임아웃 env(`KIS_ORDER_TIMEOUT_MS`)가 걸렸다 · 미확정 상태 확장은 넣지 않았다.

### race: 상태 경합

- [ ] `resolvePendingOrders` 가 미확정 매칭·상한 판정·정상 확정을 같은 사이클에서 처리할 때 배열 mutation 순서로 종목이 두 번 처리되지 않는다.
- [ ] 미확정 매수 낙관적 포지션이 매칭되기 전에 `settle-day` 가 도는 경계(15:40) 에서 정상 종료된다 — settle-day 는 pending 남은 포지션을 어떻게 다루는지 확인.
- [ ] `resolvePendingOrders` 반환에 `sellFillsToNotify` 를 추가했다면, daemon 이 이걸 순회하며 `notifySafe` 를 부르는 지점에서 예외가 다음 종목 알림을 막지 않는다.

### stoploss: 손절 안전

- [ ] 매도 미확정 상한 도달 시 `pendingOrder` 만 지우고 포지션은 남긴다(§③-4-a) — 손절 감시 부활.
- [ ] 미확정 pending 이 있는 동안 `evaluateHolding` 이 손절 판정을 스킵하는 것은 `hasPendingOrder` 경유가 유일하고, 우회 경로가 없다.
- [ ] 매수 미확정 상한 도달 시 포지션이 제거되어 유령 감시 대상이 남지 않는다.

### bug: 논리 결함

- [ ] `ORDER_TIMEOUT` `trades.jsonl` 레코드가 `dryRun` 표식을 포함해 실거래 집계에 섞이지 않는다.
- [ ] 미확정 매칭 조건(§③-3-c)이 지정가·시장가를 올바르게 구분(`po.market || e.orderPrice === po.price`).
- [ ] 카톡 실패가 pending 상태 변경을 되돌리지 않는다(카톡은 best-effort · §7.2).
- [ ] `timeoutMessage()` 결과가 로그·에러 메시지 어디에도 앱키·시크릿을 노출하지 않는다.

### shrink: 과잉 설계 없는가

- [ ] "미확정 상한" 이 유일한 상한이다 — 별도 재시도 카운터·backoff 를 추가하지 않았다.
- [ ] `unconfirmedReason` 이 `"timeout"` 만 쓰인다 — 다른 사유를 미리 만들지 않았다.
- [ ] 예약주문 `orderResv.mjs` 에 미확정 로직을 넣지 않았다.

---

## ⑧ 검증 방법

### ⑧-1 로컬 회귀 테스트 (필수)

```bash
node scripts/test-gate.mjs
```

기존 테스트 그대로 통과. 새 테스트 추가 대상(모두 mock KIS 로):

1. `applyPendingFill` 은 스펙 변경 없음 — 기존 테스트 그대로.
2. `resolvePendingOrders` 미확정 매칭 시나리오:
   - (a) 매수 미확정 + 매칭 있음 → `orderId` 회수 + `status` 지워짐 (다음 사이클에서 정상 확정).
   - (b) 매수 미확정 + 매칭 없음 + 상한 미도달 → 유지.
   - (c) 매수 미확정 + 매칭 없음 + 상한 도달 → 포지션 제거, `removed` 리턴에 포함, `ORDER_UNCONFIRMED_TIMEOUT` jsonl.
   - (d) 매도 미확정 + 매칭 없음 + 상한 도달 → 포지션 유지, `pendingOrder` 만 제거.
3. `executeSignal` 이 `OrderTimeout` 예외를 받으면 미확정 pending 반환.

**`await check(...)` 필수** — CLAUDE.md 함정: async 테스트에 `await` 없이 `check` 를 부르면 성공으로 찍힌다.

### ⑧-2 데몬 dry-run (필수)

```bash
node engine/daemon.mjs --dry-run
```

`dryRun=true` 경로는 타임아웃이 발생하지 않으므로 새 로직이 도는지는 여기서 확인 불가. **드라이런에서 회귀만 확인** — 미확정 필드가 없는 기존 pending 이 정상 확정되는지.

### ⑧-3 mock KIS 로 실제 타임아웃 재현

**로컬 mock 서버 필요 — 이 스펙에서 만드는 대상이 아니라, `trading-engineer` 가 test-gate 안에서 `fetch` 를 stub 하는 방식으로 충분하다.**

- 시나리오 A: `buy` 호출이 타임아웃 → `OrderTimeout` 예외 → 미확정 pending 등록 → 다음 resolve 사이클에서 mock 체결 조회에 매칭 데이터 심음 → `orderId` 회수.
- 시나리오 B: 같은 조건에서 매칭 데이터 없음 + 시간 경과 시뮬레이션(`Date.now` stub) → 상한 도달 → 포지션 제거 + 카톡 stub 호출 확인.
- 시나리오 C: `cancel` 타임아웃 → `cancelStalePendings` 의 `attempts` 가 +1 되는지.

### ⑧-4 실계정 검증

**paper 계좌에서 실제 타임아웃을 재현하기 어렵다** — 인위적으로 하려면 방화벽 차단 등 위험이 크다. **회귀·mock 로 충분하다** 는 판단이며 실계정 검증은 회귀 통과 후 사용자와 상의해 결정한다.

`live` 로 전환하기 전 이 스펙의 검증 상태를 [`docs/WORK-NEXT-backlog.md`](../WORK-NEXT-backlog.md) "실운영 전 선결 과제"에 반영할지 사용자 판단.

---

## ⑨ 미결 (사용자·구현 시 확정)

1. **KIS `order-rvsecncl` 이 이미 취소된 주문의 재취소 요청에 어떤 코드를 돌려주는가.** 문서·리포에 실측이 없다. **구현 후 `paper` 에서 재현 시도**(주문 접수 → 즉시 취소 → 즉시 재취소)해서 결과를 이 스펙 §⑨ 하단에 기록. 오류 응답이면 §③-3(취소 재시도) 문구를 "이미 취소됐을 수 있음"으로 강화.
   - ✅ **실측 2026-10-26 (paper · mini_pc · 자연 발생 · `000100` 주문 `0000005060`):** 09:05:37 취소가 **수락**된 뒤 60초 재시도 취소(09:07:09)에 **`msg_cd=40330000`** 오류 응답 — `isNoRemainingCancelError` 의 `msg1` 정규식(*"정정/취소할 수량이 없"*)에 걸려 "취소할 잔량 없음" 으로 처리됐다(재시도·3회 실패 경보 없음 · `BO` R8). 즉 **이미 취소된 주문의 재취소 = 전량 체결 주문의 취소와 같은 응답**이다 — 이 응답만으로 체결/취소를 가를 수 없고, 확정은 요약·잔고(`BU` 정착)가 한다. `rt_cd` 는 로그에 남지 않았다(오류 경로라 ≠ `0`). `NO_REMAINING_MSG_CDS` 에 `40330000` 을 채우는 것은 `executor.mjs` 주석대로 별도 커밋 대상(현재도 `msg1` 로 인식되므로 거동 차이 0).

   → **구현 시점 답변 없음(2026-08-25).** paper 실측이 아직이다. 실측하려면 KIS 계좌·데몬 기동이 필요한데 그 자체가 후속 작업(§⑧-4). 리뷰 뒤 사용자가 paper 로 재현할 때 이 자리를 채운다. 재취소 응답이 오류든 정상이든 스펙 §③-3 은 이미 "재시도해도 안전" 을 전제로 하므로 현재 구현이 잘못될 위험은 없다 — 카톡 문구만 이후 다듬는다.

2. **`orgNo` 없는 미확정 매수/매도의 취소 필요성.** 미확정이 매칭되면 `orderId` 는 회수되지만 `orgNo` 는 회수 불가. `cancelStalePendings` 가 `orgNo` 없음을 감지해 스킵하고 카톡으로 승격시키는 것이 §③-3-c 의 결론이지만, **`cancelStalePendings` 코드에 `orgNo` 검사가 명시적으로 있는지 구현자가 확인**하고 없으면 추가한다.

   → **구현자 답변(2026-08-25):** `cancelStalePendings` 에 `orgNo` 검사가 **없었다.** `order.mjs::cancel` 이 `orgNo` 없으면 assert 로 던지고 그 예외가 catch 로 떨어져 `cancelAttempts` 만 오르는 동작이었다 → 3회 후 카톡. 스펙 §③-3-c 대로 명시적 스킵 + 종목당 1회 카톡 승격을 `daemon.mjs` 에 추가했다. 문구: "주문접수번호(orgNo) 가 없어 API 취소가 불가합니다 — HTS 에서 수동 취소하세요."

3. **매도 매칭 카톡을 `resolvePendingOrders` 반환으로 넘길지, 사이드 이펙트로 직접 부를지.** §③-3-d 는 반환 방식을 택했지만 구현 편의에 따라 `notifySafe` 를 executor 에서 부를 수도 있다 — 리뷰 시 결정.

   → **구현자 답변(2026-08-25):** 반환 방식(`sellFillsToNotify: []`)을 그대로 채택했다. 이유:
   - executor 는 순수한 실행 계층이라 카톡 의존성을 두지 않는 것이 결이 맞는다(순수성).
   - daemon 이 이미 다른 매도 카톡 발송처(§executeSellSignal) 를 소유해 발송 정책이 한 곳에서 통일된다.
   - 테스트 시 executor 를 kakao 없이 검증할 수 있다.

4. **`ORDER_UNCONFIRMED_MAX_SEC` 기본값.** 180초는 KIS 체결 조회 반영 지연 실측 없이 추정한 값이다. 검증에서 매칭 성공에 몇 초가 걸리는지 관찰해 조정 근거 확보.

   → **구현 시점 답변 없음(2026-08-25).** paper 실측 대기.

---

## ⑩ 살아 있는 문서 링크 갱신

**스펙 확정 후:**

- [`docs/WORK-NEXT-backlog.md`](../WORK-NEXT-backlog.md) 후보 "주문 API 타임아웃" 줄에 이 파일 링크 추가, 상태를 "스펙 확정" 으로.
- `CLAUDE.md` 최상단 "다음 작업" 링크를 이 파일로 교체 (**사용자 승인 후 수행**).

**스펙 완료 후:**

- ARCHITECTURE.md §5.2·§6.2·§4.3 갱신 (§⑤).
- `.env.example` env 3개 추가 (§⑥).
- [`docs/STATUS.md`](../STATUS.md) "최근 작업 이력" 에 커밋 해시와 함께 등록 (직전 2건만 유지 규약).
- 이 파일을 [`docs/archive/`]() 로 이동.
