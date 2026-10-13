# 후보 BL — 매수 체결 반영 시 평단 가중평균

> 상태: ✅ **종결 2026-10-13** — 구현·리뷰(차단 0)·커밋 `de9a514` · 실물 확인 없음(오늘 미도달 경로 · 게이트 `G-BL1`·`G-BL2` 가 소유) · 크기 XS · 🚨 자금 축 · 출처: [백로그 후보 BL](../WORK-NEXT-backlog.md) (2026-09-29 `AU-3` 4차 리뷰 권고)
>
> ⚠️ 면책: 이 시스템은 모의투자용이며 투자 자문이 아니다. 모의투자 성과는 실거래 성과를 보장하지 않는다.

## 스펙: 매수 체결 시 기보유분과 체결분의 가중평균으로 평단을 갱신

### 목적
`applyPendingFill` 이 매수 체결을 반영할 때, 기보유분이 있으면 평단을 체결평균 하나로 덮지 않고 가중평균한다.

### 사실 확인 (코드 · 2026-10-13)
- `engine/executor.mjs:279` 수량 = `max(0, position.qty − ordered) + filled` (기보유 유지) · `:288` 평단 = `isBuy && avgFill > 0 ? { avgPrice: avgFill }` (덮어쓰기).
- **오늘 매수 pending 이 붙는 경로는 신규 진입 1곳뿐이다** — `engine/daemon.mjs:1000-1046` 이 새 포지션을 `qty: sig.qty`(낙관 기록) · `avgPrice: 주문가(시장가면 q.price)` · `pendingOrder` 로 **새로 만든다**. `attachPending` 은 매도(`daemon.mjs:1518`)에서만 부른다. 보유 종목은 `risk.mjs::evaluateEntry` 가 걸러 2차 매수 경로가 없다 → 오늘은 기보유 = `qty − ordered` = 0 이고 그때 `position.avgPrice` 는 기보유 평단이 아니라 **낙관 주문가**다(가중치 0 이라 결과에 들어가지 않는다).
- 따라서 전제 *"`position.avgPrice` = 기보유 평단"* 은 **기보유 > 0 일 때만 필요하고, 그 경우를 만드는 경로가 아직 없다.** 미래의 2차 매수 경로가 지켜야 할 계약을 아래 규칙 1 로 고정한다. 기존 게이트 픽스처(`test-gate.mjs:426-438` · qty 30 = 1차 20 + 주문 10 · `avgPrice` 100000 = 1차 평단)가 이미 이 계약 모양이다.

### 변경 대상
- `engine/executor.mjs::applyPendingFill` — 평단 갱신 1식 교체 + JSDoc 에 규칙 1 계약 1문단
- `engine/sync/decide.mjs:444` — 주석의 *"executor.mjs 가 매수 체결 시 avgFill 로 덮는다"* 를 *"가중평균한다(BL)"* 로 고친다 (주석만 · 판정 무변경)
- `scripts/test-gate.mjs` — `G-BL1`(값) · `G-BL2`(소스)
- `state/positions.json` — **스키마 무변경 · 마이그레이션 불필요**(기존 필드 `avgPrice` 의 값 산식만 바뀐다 · 기존 파일은 그대로 읽힌다)

### 규칙

**용어** — `ordered = pendingOrder.qty` · `filled`(기존 클램프 그대로) · `prevQty = max(0, position.qty − ordered)` · `oldAvg = position.avgPrice` · `avgFill = Number(fill?.avgFillPrice)` · `qty = prevQty + filled`(기존식 그대로).

1. **2차 매수 pending 부착 계약 (미래 경로용 · 이번에 경로는 만들지 않는다)** — 기보유 포지션에 매수 pending 을 붙이는 경로는 `qty` 에 주문 수량을 **더하고**(`qty = 기보유 + ordered`) `avgPrice` 를 **건드리지 않는다**(기보유 평단 유지). 이 계약이 깨지면 `prevQty`·`oldAvg` 가 둘 다 틀린다. 그 경로를 여는 스펙(분할 매수 재개)이 이 계약을 승계하고 게이트를 단다.
2. 매도 · 미종료(`!closed`) · `qty === 0`(포지션 제거) 경로는 **무변경**.
3. 매수 · `prevQty === 0` → **오늘 식 그대로** `avgFill > 0 ? avgFill : 평단 불변`. ⛔ 이 분기를 가중평균 식으로 합치지 마라 — `(0·oldAvg + f·a)/f` 는 부동소수 오차로 `a` 와 비트 단위로 다를 수 있다(비회귀 조건 위반).
4. 매수 · `prevQty > 0` · `filled > 0` · `avgFill` 이 유한 양수 · `oldAvg` 가 유한 양수 → `avgPrice = (prevQty * oldAvg + filled * avgFill) / qty` (**연산 순서 고정** — 게이트가 같은 식으로 등가 단언한다).
5. 매수 · `prevQty > 0` · `filled === 0`(0체결 취소) → **평단 불변**(`avgFillPrice` 가 양수로 와도 쓰지 않는다 — 오늘 식은 이 경우 덮었다).
6. 매수 · `prevQty > 0` · `filled > 0` · `avgFill` 불명(없음·0·음수·NaN·Infinity) → **평단 불변**. ⛔ 주문가·`lastPrice`·잔고 평단으로 메우지 않는다(BO `classifyBalanceDelta` 의 *"매수 평단을 주문가로 메우지 않는다"* 와 같은 결). 결과 평단은 기보유 평단이라 KIS 와 어긋나고 `AU-3` 동기화가 충돌로 드러낸다 — 조용히 맞춰진 거짓보다 드러난 어긋남이 낫다.
7. 매수 · `prevQty > 0` · `oldAvg` 가 유한 양수가 아님(손상) → **평단 불변**(손상을 고치지 않는다 · CLAUDE.md "손상은 고치지 말고 게이트가 거부하게 둔다"). ⛔ `avgFill` 로 덮지 않는다(그것이 이 결함이다).
8. 부분체결 후 취소(`0 < filled < ordered` · `canceled`) → 규칙 3·4 에서 `filled` 를 그대로 쓴다(별도 분기 없음).
9. **반올림 안 함.** 근거: KIS `pchs_avg_pric` 의 소수 처리 규칙은 미측정이고, R3-6 상한 허용 `+0.5원` 은 이미 *"KIS 소수 자리 반올림 흡수"* 용으로 존재한다(`decide.mjs:442-444`). 오늘 `avgFill = A/Q` 도 반올림하지 않는다 — 같은 규약.

### 비회귀 조건
- `prevQty === 0` 인 모든 입력에서 반환 객체가 **오늘 코드와 깊은 동등**이어야 한다(평단 값 비트 단위 포함). 오늘 운영 경로 전부가 여기에 해당한다.
- 매도 경로 · `realizedPnl` · `appliedQty` · `closed` · `qty` · 기준선(stopLoss·takeProfit·trailingStop·entryDate) 무변경.

### 다른 평단 소비처 (확인만 · 수정 없음)
| 경로 | 영향 |
|------|------|
| `executor.mjs:502-509` 드라이런 `fillOf` | 무변경. 2차 시장가 매수가 생기면 `avgFillPrice` 가 `lastPrice` 로 가정된다 — 드라이런 축이라 수용 |
| `executor.mjs:388-393` BO `classifyBalanceDelta` | 무변경. 매수 `B > 0` 이면 잔고 평단 `P` 를 체결가로 쓰지 않고 `A/C` 또는 `NO_PRICE` — 규칙 6 과 정합 |
| `executor.mjs:806` `FILL_CONFIRMED.avgPrice` | 무변경(체결 **전** 평단을 남긴다 · 매도 손익 재구성용 의미 유지) |
| `settle-day.mjs:114-130` 취득원가 | 무변경. SELL 행만 쓰고 그 `avgPrice` 는 매도 시점 평단 = 이 스펙 이후 가중평균 → 자동으로 맞아진다 |
| `sync/decide.mjs::remoteDocTrigger` R3-6 대조 | 판정 무변경 · 주석 1줄만(변경 대상 참조). 가중평균이 KIS `pchs_avg_pric`(=총매입/보유)과 같은 정의라 충돌이 사라지는 쪽 |
| `daemon.mjs::dailyPnlPct`·`establishBaseEquity` | 무변경. `avgPrice × qty` 를 쓰므로 입력이 맞아질 뿐 |

### 불변식
- 손절선·익절선·트레일링 기준선은 체결 반영으로 바뀌지 않는다(평단만 바뀐다 · 본전 재계산은 장후 `rollover-lines` 의 몫).
- 체결가를 모르면 평단을 지어내지 않는다.
- 매도는 평단을 바꾸지 않는다.

### 토큰 영향
LLM 호출 +0회/일 · KIS 호출 +0 (순수 함수 산식 변경).

### 배정
| 작업 | 담당 에이전트 |
|------|---------------|
| `applyPendingFill` 수정 · `decide.mjs` 주석 · 게이트 `G-BL1`·`G-BL2` · 역주입 확인 | trading-engineer |
| 구현 리뷰 (`money:` 축) | code-reviewer |
| 커밋 (사용자 요청 시) | git-release-manager |

대시보드 변경 없음.

### 검증 방법 — 게이트

**`G-BL1` (값 단언 · 순수 함수)** — 기존 `withPending` 픽스처 재사용.
- ⓐ 가중평균: `qty 30 · avgPrice 100000 · buy ordered 10` + `{ filledQty: 10, avgFillPrice: 98000 }` → `qty 30` · `avgPrice === (20*100000 + 10*98000)/30`.
- ⓑ 부분체결 취소: 같은 포지션 + `{ filledQty: 3, avgFillPrice: 98000, canceled: true }` → `qty 23` · `avgPrice === (20*100000 + 3*98000)/23`.
- ⓒ 기보유 0 비회귀: `qty 10 · buy ordered 10` + `avgFillPrice: a` → `avgPrice === a` **이고** 이때 `a` 는 `(f*a)/f !== a` 를 만족하는 실수 쌍(f, a)이어야 한다 — 엔지니어가 탐색으로 찾아 **리터럴로 고정**하고 픽스처 옆에 `assert.notEqual((f*a)/f, a)` 를 함께 둔다(규칙 3 분기를 실제로 잠그는 유일한 단언이다 · 못 찾으면 그 사실을 보고하고 ⓒ 는 정수가로 둔다). 반환 객체 전체를 수정 전 식으로 만든 기대값과 `deepStrictEqual`.
- ⓓ 체결가 불명: 기보유 20 · `{ filledQty: 10 }` / `avgFillPrice: 0` / `NaN` / `Infinity` 각각 → `avgPrice === 100000` · `qty 30`.
- ⓔ 0체결 취소: 기보유 20 · `{ filledQty: 0, avgFillPrice: 98000, canceled: true }` → `qty 20` · `avgPrice === 100000`.
- ⓕ 기존 평단 손상: 기보유 20 · `avgPrice: 0` 및 `avgPrice: 'abc'` · `{ filledQty: 10, avgFillPrice: 98000 }` → `avgPrice` 가 입력값 그대로(98000 이 **아님**).
- ⓖ 매도 무변경: 기존 매도 테스트(`test-gate.mjs:331-424`)가 그대로 초록.

**`G-BL2` (소스 grep)** — `engine/executor.mjs` 를 읽어 **CRLF 를 `\n` 으로 정규화한 뒤**, `export function applyPendingFill(` 부터 첫 `'\n}\n'`(진짜 줄바꿈 · ⛔ 이스케이프 문자열 금지) 까지를 본문으로 자른다. 경계를 못 찾으면(`indexOf === -1`) **실패**로 처리한다(파일 전체로 넘어가지 않는다).
- ⓐ 부재: `/isBuy\s*&&\s*avgFill\s*>\s*0\s*\?\s*\{\s*avgPrice:\s*avgFill\s*\}/` — 기보유를 보지 않는 무조건 덮어쓰기.
- ⓑ 존재: `prevQty`(또는 엔지니어가 정한 기보유 변수명) `*` … `+` `filled *` 형태의 가중평균 식 1건.

**역주입 (판정은 `node scripts/test-gate.mjs` 의 exit code 로만 · ⛔ 출력 문자열 grep 금지)**
1. 288행을 원래 식으로 되돌림 → exit ≠ 0 (ⓐ·ⓑ·`G-BL2 ⓐ`).
2. 규칙 3 분기를 지우고 모든 매수를 가중평균 식으로 → exit ≠ 0 (ⓒ).
3. 규칙 5 를 빼고 `filled === 0` 에서도 `avgFill` 을 쓰게 → exit ≠ 0 (ⓔ).
4. 각 주입 후 원복 → exit 0. 결과(주입별 exit code)를 리뷰 요청에 첨부한다.

추가: `node engine/daemon.mjs --dry-run` 1회 기동 · 진입 체결이 있는 날이면 신규 포지션 평단이 오늘과 같은 값(`pendingOrder.price ?? lastPrice`)으로 남는지 확인(없으면 생략 — 게이트 ⓒ 가 소유).
