# 스펙: DP — 데몬 지정가 주문 직전 호가 재정렬 (결정론 스펙)

> 상태: **완료 — 2026-11-11 종결·아카이브**(§7-1 mini_pc 0건 · 다른 PC 대상 소멸 · §7-2 는 게이트 `G-DP1~5` 로 갈음 — 사용자 판정 · §7.1) · 이력: **구현·리뷰·커밋 완료 · 배포 완료 — 운영 확인 대기**(2026-11-10 · `0b73bc2`·`e637f6b`·`5ef380e` · 선행 `783a011` · main 반영 = 배포(PR #7 병합 `7ce3bae`) · 운영 PC 갱신 2026-11-10 · Q1~Q5 확정 · §2) · 남은 것 = §7-1 운영 두 PC positions 확인(옛 100원 단위 익절가 건수 · ✅ mini_pc 0건 11-11 · 다른 PC 는 미운영이라 대상 소멸 — 사용자 판정 11-11) · §7-2 장중 데몬 로그 1회(⚠️ 11-11 mini_pc 드라이런은 정렬 대상 주문 0 이라 판정 불가 · §7.1)(백로그 대장 ② `DP` 행) → 아카이브 + `STATUS.md`. ⚠️ §7-1 은 원래 "배포 전" 확인이었으나 배포가 먼저 났다 — 새 빌드에서는 비적합 익절가도 주문 직전에 정렬되므로 건수 기록의 의미는 "예방이었나 · 실제로 정렬될 보유가 있나" 로 바뀐다.
> 후보 ID: **`DP`**(2026-11-10 확정 · 백로그·archive·git log 충돌 없음 · `DO` 는 KRX 키 배너가 썼다).
> 선행: `783a011` — `engine/pricing.mjs::tickSize` 를 2023-01-25 KRX 통일 표로 교정(KOSDAQ 20만+ 500원 · 50만+ 1,000원).
> 범위: `engine/risk.mjs` 순수 함수 2곳 + 게이트. 상태 스키마 변경 없음 · 마이그레이션 없음 · KIS 호출 증가 0 · LLM 0. `paper`·`live` 공통 코드지만 `live` 전환 승인과 무관(운영규칙 5). 투자 자문 아님.

---

## 0. 실측으로 확인한 전제 (요청 배경과 다른 것 포함)

| # | 배경의 전제 | 코드 실측 | 영향 |
|---|---|---|---|
| P1 | 지정가 전송 직전 정렬 0회 | ✅ `risk.mjs:226·236`(익절 `tp.price` 그대로) · `:420·430`(진입 `split1.price` 그대로) → `executor.mjs:140-145` `args.price = signal.price` → `kis/order.mjs:71` `ORD_UNPR: String(price)`. `engine/` 의 `pricing.mjs` import 는 `leaderL1.mjs:15` 하나 | 정렬 지점 신설 필요 |
| P2 | 지정가 = 익절·진입뿐 | ✅ `sell()` 헬퍼(`risk.mjs:462`)를 `market:false` 로 부르는 곳은 익절 2곳뿐 · 손절·트레일링·일일손실·EOD·재조정 매도는 `market:true`. `executeSignal` 호출부는 `daemon.mjs:1047`(진입)·`:1571`(매도) 둘뿐 · `scripts/`·`gui/main` 의 주문 경로 0 | 정렬 대상 = 신호 3종(익절 1·2차 · 진입 지정가) |
| P3 | **비적합 익절가 3회 거부 → `isSellBlocked` 가 손절까지 억제** | ⚠️ **부분적으로만 참.** 익절 시그널은 `patch`(`filled:true`)를 **주문 전에** 저장한다(`daemon.mjs:1319-1330` — patch 적용 후 `executeSellSignal`). 거부돼도 그 단계는 소비돼 재시도되지 않는다 → **익절 거부만으로는 포지션당 최대 2회**(1차·2차)만 스트릭에 쌓인다. 스트릭은 성공 시에만 지워지고 시간 감쇠가 없으므로(`:1594`·`:1752`) **그 뒤 손절 시장가가 일시 장애로 1회만 실패해도 3회 → 60초 억제**다(익절 거부가 없었다면 3회 실패가 필요). 손절을 **직접** 막지는 않고 **억제 문턱을 3 → 1 로 낮춘다** | 위험은 실재하나 1차 위험이 아니다 |
| P4 | (배경에 없음) | ❗ **진짜 1차 피해는 익절의 조용한 소멸이다.** 1차 익절 거부 시 `filled:true` + 트레일링 **활성화**(`risk.mjs:235`)까지 저장 → 실제로는 1주도 안 팔았는데 포지션은 "1차 익절 완료" 상태로 남는다. 2차도 같다 → 익절선 0 · 텔레그램 0(경보는 3회째부터 · `daemon.mjs:1755`) | 이 스펙이 원인(비적합가)을 제거한다 · 선반영 구조 자체는 비범위 → 후보 `DQ`(§2 Q5) |
| P5 | (배경에 없음) | ❗ **진입 거부는 상한 없이 반복된다.** 진입 `catch`(`daemon.mjs:1154-1170`)는 계좌 단위 거부만 래치하고, 포지션을 만들지 않으므로 트리거가 유지되는 동안 **관심 tick(약 60초)마다 같은 비적합가로 재주문**한다 — 백로그 `BP` 의 *"약 40건"* 과 같은 패턴. 매수라 손실 위험은 없고 KIS 주문 호출을 태운다 | 정렬이 이 루프의 원인도 지운다 → KIS 호출은 오히려 **감소** |
| P6 | 재배치가 익절을 일부만 재정렬 | ✅ `rollover-lines.mjs:471-497·524-` — **1차 익절만**, 그것도 미체결·유효 분기에서만 `ceilToTick` 으로 다시 쓴다. **2차 익절은 재배치가 한 번도 쓰지 않는다** → 옛 빌드가 만든 KOSDAQ 20만+ 포지션의 2차 익절은 **영원히 옛 100원 단위**로 남는다 | 저장값 교정에 기대지 말고 전송 시점 정렬이 필요하다 |
| P7 | `market` 미상 처리 필요 | ✅ **대상 소멸.** `783a011` 이후 `tickSize` 는 `market` 인자를 판정에 쓰지 않는다(`pricing.mjs:19-20`). 시장 미상·오라벨이 정렬값을 바꾸지 않는다 | 미상 분기 불필요 |
| P8 | `apply-plan` 호가 미검사 | ✅ `scripts/apply-plan.mjs` 에 호가 판정 0건. 단 정례 계획은 `build-plan.mjs:270·348-354` 가 이미 전부 정렬해 낸다(같은 날 같은 빌드면 비적합가가 생기지 않는다) | 비적합 계획의 원천 = 옛 빌드·LLM 수동 계획·손편집뿐 → §2 Q3 |
| P9 | KIS 가 비적합가를 거부한다 | ⚠️ **미실측** — `pricing.mjs:15` 주석의 서술. 이 스펙은 거부·자동보정 어느 쪽이든 무해하다(정렬된 가격은 둘 다에서 같은 결과) — 전제가 틀려도 스펙이 틀리지 않는다 | 실측 선행 불필요 |
| P10 | 미확정 매칭 | ❗ `executor.mjs:581` — 타임아웃 pending 의 KIS 체결 매칭이 **`e.orderPrice !== po.price` 면 실패**한다. `po.price` = `signal.price`(`:178`). 즉 **신호의 가격 = KIS 로 나간 가격**이 깨지면 미확정 주문이 매칭되지 않아 180초 상한까지 그 종목 손절이 멈춘다 | 정렬 위치 결정의 핵심 근거(§2 Q1) |

실보유 영향 건수(옛 빌드가 만든 KOSDAQ 20만+ 보유)는 이 환경에 `state/` 가 없어 **측정 불가** — 운영 PC 에서 배포 전 확인(§7-1).

---

## 1. 목적

데몬이 KIS 로 보내는 지정가(익절·진입)를 `engine/pricing.mjs` 1벌로 호가 단위에 맞춰, 비적합가 거부로 인한 익절 소멸·진입 재주문 루프·매도 실패 스트릭 선적재를 없앤다.

---

## 2. 확정 조항 (2026-11-10 사용자 판정 · Q1~Q5 전부 ⓐ) — ⛔ 재추론 금지

**Q1 — 정렬 위치 = 신호 생성부.** `risk.mjs` 의 `sell()` 헬퍼와 `evaluateEntry` 의 `orderPrice` 에서 정렬한다. 근거: 신호 `price` 가 처음부터 정렬값이라 수량 산정·현금 게이트·`trades.jsonl`·pending·미확정 매칭(P10)·낙관 `avgPrice`·텔레그램이 전부 같은 값이 된다. ⛔ `executor.mjs`·`kis/order.mjs` 에서 정렬하지 마라 — `order.mjs` 에서 정렬하면 `pending.price ≠ KIS orderPrice` 로 미확정 매칭이 실패해 그 종목 손절이 최대 180초 멈춘다. `risk.mjs` → `pricing.mjs` 는 순수 → 순수 import 라 `risk.mjs:4` 계약을 깨지 않는다.

**Q2 — 방향 = 트리거 보장 방향: 익절 매도 올림 · `BREAKOUT` 매수 올림 · `LIMIT_ON_DIP` 매수 내림.** 근거: 시장 현재가는 언제나 호가 격자 위에 있어 `현재가 ≥ tp ⇒ 현재가 ≥ ceil(tp)` · `현재가 ≥ trigger ⇒ 현재가 ≥ ceil(split)` · `현재가 ≤ split ⇒ 현재가 ≤ floor(split)` — 세 경우 모두 정렬가가 즉시 체결 가능하고 불리한 가격이 0이다(G-DP2 가 잰다 · 돌파는 정례 계획의 `triggerPrice === split1.price` 전제 — 그 밖의 계획 형태는 R3-4 진입 창 가드가 받는다). 돌파 올림은 ⑤ §8.2 "진입 기준가는 올림"과 같은 결이다. 밴드 경계는 상위 밴드 단위의 배수라 경계를 넘는 정렬도 적합가다(`783a011` 게이트).

**Q3 — `apply-plan` 에 호가 검사를 넣지 않는다.** 근거: 데몬 정렬이 전송 지점의 소유자이고, 정례 계획은 `build-plan` 이 이미 정렬한다(P8). 거부로 두면 L4 규약상 계획 전체 exit 1 = 결정론적으로 고칠 수 있는 결함에 그날 신규 진입 전부를 지불한다. 손절선 비적합은 시장가라 무해.

**Q4 — 전송값만 정렬 · 저장값 무접촉.** 근거: 트리거 비교 `현재가 ≥ tp.price` 는 격자 성질로 `현재가 ≥ ceil(tp)` 와 동치라 저장값이 비적합이어도 판정이 같다. ⛔ 데몬에 익절선 쓰기 경로를 만들지 마라(라인 변경 소유자는 재배치 하나). 표시 익절가가 주문가와 최대 1틱 다를 수 있음은 수용(텔레그램 주문 알림은 실제 전송가를 싣는다).

**Q5 — 익절 `filled` 선반영(P4)은 비범위 → 백로그 후보 `DQ`.** 근거: 되돌림은 익절 재시도를 만들고 재시도는 매도 실패 스트릭을 다시 채워 손절 억제 문턱(P3)을 건드린다 — 따로 설계할 트레이드오프다. `msg_cd` 미실측(백로그 `BP` 와 같은 선결). 이 스펙은 거부 원인 중 비적합 호가만 제거한다.

---

## 3. 변경 대상

- `engine/risk.mjs` — `import { ceilToTick, floorToTick } from './pricing.mjs'` · `sell()` 헬퍼의 지정가 정렬 · `evaluateEntry` 의 `orderPrice` 정렬 · 신호에 기록 전용 필드 1개.
- `engine/daemon.mjs` — 주문 로그 4곳(전송 `:1128`·`:1624` · 타임아웃 `:1124`·`:1619`)에 정렬 전 가격 병기(값이 다를 때만). **판정·제어 흐름 변경 0.**
- `scripts/test-gate.mjs` — G-DP1~G-DP5.
- 무변경: `engine/executor.mjs` · `engine/kis/order.mjs` · `engine/pricing.mjs` · `scripts/apply-plan.mjs` · `scripts/rollover-lines.mjs` · `state/*` 스키마 · 미러 · GUI · 웹.

---

## 4. 규칙 (§2 확정 조항 Q1~Q4 의 구현)

**R1 — 원천.** 호가 단위·올림·내림은 `engine/pricing.mjs` 의 `tickSize`·`ceilToTick`·`floorToTick` 만 쓴다. ⛔ `risk.mjs`·`executor.mjs`·`order.mjs` 에 호가 표·밴드 리터럴 사본 금지. `market` 인자는 포지션·후보의 `market` 을 그대로 넘긴다(판정 무관 · 시그니처 유지).

**R2 — 익절 매도(`sell()` 헬퍼, `market === false`).**
1. `aligned = ceilToTick(price, position.market)`.
2. `aligned` 가 유한한 양수가 아니면 → `sell()` 은 `null` 을 반환한다.
3. `evaluateHolding` 의 익절 분기(2차·1차)는 `sell()` 이 `null` 이면 **시그널과 patch 모두 `null`** 로 다음 분기로 진행한다(=그 익절 단계를 소비하지 않는다 · 트레일링 활성화도 하지 않는다).
4. 시그널 `price = aligned`.
5. `market === true` 경로(손절·트레일링·일일손실·EOD·재조정)는 **무접촉** — `price: null` 그대로 · 정렬 함수 호출 0.

**R3 — 진입 매수(`evaluateEntry`, `mode !== 'MARKET_OPEN'`).** 트리거 판정(`:414-418`)은 **원래 값**(`split1.price`·`triggerPrice`)으로 현행 그대로 한 뒤:
1. `BREAKOUT` → `orderPrice = ceilToTick(split1.price, candidate.market)`.
2. `LIMIT_ON_DIP` → `orderPrice = floorToTick(split1.price, candidate.market)`.
3. `orderPrice` 가 유한한 양수가 아니면 → `null`(진입 없음).
4. **진입 창 가드 (2026-11-10 사용자 승인 · 리뷰 지적).** `entry.minPrice` 가 유한하고 `orderPrice < minPrice` 이거나, `entry.maxPrice` 가 유한하고 `orderPrice > maxPrice` 면 → `null`(그 tick 진입 없음 · R3-3 정렬 불가와 같은 처리 · 상태 변경·래치·알림 없음 — 다음 tick 에 다시 판정). **새 규칙이 아니라 기존 진입 창 규칙(`:405·412`)을 정렬 후 가격에도 유지하는 것이다.**
   - 전제와 반례: 정례 룰 계획은 `triggerPrice === splits[0].price` 이고 `build-plan` 이 이미 정렬해 내므로(`build-plan.mjs:270·413-414`) 정렬값 = 원래 값이라 이 가드는 발동하지 않는다. 그러나 **손편집·LLM 계획**은 `split1 ≠ trigger` 이고 비적합가일 수 있다 — 예: `BREAKOUT` trigger 49,000 · split1 50,020 · maxPrice 50,050 · 현재가 49,500 → 트리거·현재가 창 검사는 통과하지만 올림 50,100 > maxPrice(한 호가 초과). 하한 쪽도 같은 결(split1 이 minPrice 근처에서 비적합이면 정렬값이 하한 아래로 갈 수 있다 — 격자 위 현재가에서 `LIMIT_ON_DIP` 는 구조적으로 도달하지 않지만 가드는 모드 무관하게 둔다).
5. 수량은 **정렬된** `orderPrice` 로 계산한다(`:421` — 재조정 매수 `rebalanceQty` 는 현행 그대로 수량 불변).
6. 시그널 `price = orderPrice`. `MARKET_OPEN` 은 무접촉(`price: null` · `refPrice` 현행).

**R4 — 기록.** 정렬값 ≠ 원래 값이면 시그널에 기록 전용 `unalignedPrice: <원래 값>` 를 싣는다(같으면 키 없음). 판정·`executor`·`trades.jsonl` 스키마는 이 필드를 읽지 않는다. 데몬은 주문 로그 **4곳** — 진입 전송(`daemon.mjs:1128`)·진입 타임아웃(`:1124`)·매도 전송(`:1624`)·매도 타임아웃(`:1619`) — 에 `(호가 정렬 <원래>→<정렬>)` 를 덧붙인다(리뷰 권고 · 타임아웃 = 미확정 매칭 대상이라 정렬가가 로그에 있어야 HTS 대조가 된다) — **주문 1건당 1줄**이라 폭주가 없다. ⛔ 텔레그램 신규 발송 금지(손절 경보와 같은 채널 · 기존 주문 알림이 이미 실제 전송가를 싣는다).

**R5 — 저장값 무접촉.** 데몬은 `stopLoss`·`takeProfit[].price`·`entry.*` 를 정렬 목적으로 쓰지 않는다. 포지션 신규 생성 시 `avgPrice`(낙관값)는 `sig.price`(=정렬값)를 현행대로 쓴다 — 전송가와 같다.

**R6 — 우선순위 불변.** `evaluateHolding` 의 판정 순서 손절 → 트레일링 → 2차 익절 → 1차 익절(§6.1)을 바꾸지 않는다. R2-3 의 `null` 진행은 익절 분기 **안**의 일이라 손절·트레일링보다 뒤다.

---

## 5. 불변식

- I1 손절·트레일링·일일손실·EOD·재조정 매도는 시장가 그대로 — 이 스펙은 그 경로에 0줄이다.
- I2 KIS 로 나가는 지정가 = 신호 `price` = pending `price` = `trades.jsonl` `price` (P10 미확정 매칭 보존).
- I3 익절 지정가 ≤ 트리거 시점 현재가 · 눌림 매수 지정가 ≥ 현재가 · 돌파 매수 지정가 ≤ 현재가 **(돌파는 `triggerPrice === split1.price` 인 정례 계획 전제 — 손편집 계획의 `split1 > trigger` 는 현행과 같이 즉시 체결을 보장하지 않는다)** (=즉시 체결 가능 · §2 Q2 성질).
- I4 **모든 매수 지정가는 `[minPrice, maxPrice]` 안**(유한한 경계만 · 계획 형태 무관 · R3-4 가드가 보장) · 눌림 매수 지정가 ≤ 계획 `split1.price`.
- I5 정렬 불가(비유한·비양수) 익절은 단계를 소비하지 않는다 — 매도 실패 스트릭에 0 기여.
- I6 호가 원천은 `pricing.mjs` 1벌.

---

## 6. 게이트 (exit code 판정 · 값 단언 + 소스 grep 병행)

**G-DP1 값.** 픽스처 KOSDAQ 포지션(평단 205,000 · 손절 198,000 · 익절1 213,400 · 익절2 221,300 — 옛 100원 단위):
- ⓐ 현재가 213,500 → `TAKE_PROFIT_1` · `price === 213_500` · `unalignedPrice === 213_400`.
- ⓑ 현재가 221,500(익절1 filled) → `TAKE_PROFIT_2` · `price === 221_500`.
- ⓒ 이미 적합한 값(KOSPI 익절 83,200 · 현재가 83,200) → `price === 83_200` · `unalignedPrice` 키 없음.
- ⓓ 익절가 `0`·`NaN` · 현재가 > 손절 → `{ signal: null, patch: null }`(트레일링 미활성). 같은 포지션 현재가 ≤ 손절 → `STOP_LOSS` · `market === true` · `price === null`.
- ⓔ 진입 `BREAKOUT` split·trigger 213,400 · maxPrice 215,600 · 현재가 213,500 · budget 21,345,000(pctOfBudget 100) → `price === 213_500` · `qty === 99`(정렬 전 213,400 으로 나누면 100 — 두 값이 갈리도록 고른 예산).
- ⓕ 진입 `LIMIT_ON_DIP` split 213,400 · 현재가 213,000 → `price === 213_000`.
- ⓖ `MARKET_OPEN` → `price === null` · `refPrice === 현재가`(현행).
- ⓗ **반례(상한)** `BREAKOUT` trigger 49,000 · split1 50,020 · maxPrice 50,050 · minPrice 48,000 · 현재가 49,500 → `null`(올림 50,100 > maxPrice).
- ⓘ **반례(하한)** `LIMIT_ON_DIP` split1 50,080 · minPrice 50,050 · 현재가 50,060(격자 밖 값 — 순수 함수 단언용 픽스처) → `null`(내림 50,000 < minPrice).

**G-DP2 성질.** 7개 밴드 전체에서 결정론적 표본(밴드당 경계 ±1틱·중앙·무작위 고정 시드 ≥ 50)으로:
- 익절: 트리거된 모든 경우 `price % tickSize(price) === 0` && `price <= 현재가`.
- 돌파(정례 형태 `triggerPrice === split1.price`): `price % tickSize(price) === 0` && `price <= 현재가` && `price >= split1.price`.
- 눌림: `price % tickSize(price) === 0` && `price >= 현재가` && `price <= split1.price`.
- 진입 창(두 모드 · `split1 ≠ trigger` 를 포함한 무작위 계획 형태): 시그널이 나오면 언제나 `minPrice <= price <= maxPrice`(I4).
(현재가 표본은 격자 위 값만 — `pricing.mjs` 로 생성.)

**G-DP3 배선 grep.**
- `engine/risk.mjs` 에 `from './pricing.mjs'` 1건 · `ceilToTick(` 이 `sell(` 본문과 `evaluateEntry` 본문에 각 ≥1(함수 경계는 진짜 줄바꿈 구분자로 자른다 — CLAUDE.md 게이트 규약).
- `engine/executor.mjs`·`engine/kis/order.mjs` 에 `tickSize`·`ceilToTick`·`floorToTick`·`pricing.mjs` **0건**(정렬 소유자 1곳 · §2 Q1 의 금지 조항 잠금).
- `engine/risk.mjs` 에 밴드 리터럴(`200000`·`200_000`·`500000`·`500_000`) 0건(R1 사본 금지).
- `engine/daemon.mjs` 의 `호가 정렬` 병기 **정확히 4건**(R4 — 전송 2 + 타임아웃 2 · 옛 계획 2건에서 개정).

**G-DP4 I2 일치.** 정렬이 일어난 진입·익절 시그널을 `executeSignal(sig, { dryRun: true })` 에 넣어 `pending.price === sig.price` 및 반환 `trade.price === sig.price`(드라이런 trades 는 임시 `STOCK_ROOT`).

**G-DP5 역주입(subprocess · exit code ≠ 0 이어야 통과).** `risk.mjs` 사본을 임시 디렉터리에 두고(같은 디렉터리에 `pricing.mjs`·`state.mjs` 등 의존 사본) 다음을 각각 주입해 G-DP1·G-DP2 단언 스크립트가 **실패**하는지 확인:
- ⓐ `sell()` 의 정렬 제거(원래 `price` 반환) → G-DP1ⓐ 실패.
- ⓑ 익절 `ceilToTick` → `floorToTick` → G-DP1ⓐ 의 `213_500` 단언 실패(성질 `price <= 현재가` 는 내림도 통과하므로 값 단언이 잡는다).
- ⓒ `LIMIT_ON_DIP` 를 `ceilToTick` 으로 → G-DP2 `price <= split1.price` 실패.
- ⓓ R2-3 의 `null` 진행 제거(무효 익절가로 patch 반환) → G-DP1ⓓ 실패.
- ⓔ (리뷰 권고) 돌파 `ceilToTick` → `floorToTick` → G-DP1ⓔ `213_500` 단언 실패.
- ⓕ (리뷰 권고) 수량을 정렬 전 가격(`split1.price`)으로 계산 → G-DP1ⓔ `qty === 99` 단언 실패.
- ⓖ R3-4 진입 창 가드 제거 → G-DP1ⓗ·ⓘ 실패.
각 주입은 앵커 문자열 존재를 먼저 단언한다(앵커 미발견 = 게이트 실패 · `G-D62` 유형 방지).

**기존 게이트 영향.** 비적합 픽스처로 `sig.price === split1.price`·`=== tp.price` 를 단언하던 곳이 있으면 **픽스처를 적합가로 고친다** — ⛔ 단언을 완화하지 않는다. Linux O-3 1건 외 ❌ 0이 기준선.

---

## 7. 배포·검증

1. 운영 PC 에서 배포 전 확인(읽기 전용): `state/positions.json` 의 보유 중 `takeProfit[].price % tickSize(price) !== 0` 인 건수 — 0이면 이 스펙은 예방, ≥1이면 그 종목은 배포 당일부터 정렬가로 익절된다(§0 P6 의 2차 익절 포함).
2. 검증: `node scripts/test-gate.mjs`(선행 빌드는 `docs/COMMANDS.md`) · `node --env-file=.env engine/daemon.mjs --dry-run` 장중 1회 — 정렬 발생 시 로그 `(호가 정렬 …→…)` 와 `trades`·pending 가격 일치 확인.
3. **두 PC 같은 날 배포 · 장후(15:40 이후) ~ 익일 08:55 전.** 옛 빌드 데몬은 계속 비적합가를 보낸다(설치본·개발 리포 둘 다 이 빌드여야 한다 — 계좌 잠금상 데몬은 하나지만 어느 쪽이 뜰지 모른다).
4. 스키마·마이그레이션·`ensureLocalSeed` 백필 없음(키 집합 불변).

### 7.1 운영 확인 기록

- **2026-11-11 mini_pc**(리포 `main` 64802f2 · DP `7ce3bae` 포함 · 설치본 없음 — 리포 GUI(dev)가 데이터 루트 `C:\wd\Stock` 로 기동):
  - **§7-1 ⓐ** `state/positions.json` **0건(보유 0)** · `takeProfit`·`stopLoss` 비적합 0 · `state/positions.dryrun.json` 부재(보유 0). 판정 기준은 현행 `tickSize`(두 시장 통일 표 · `market` 미사용) — 옛 빌드가 KOSDAQ 20만+ 에 만든 100원 단위가가 여기서 비적합으로 걸린다.
  - **§7-2 ⓑ** 사용자 승인(보유 0 · 그날 계획 후보 전부 탈락)으로 paper 데몬 STOP(09:43:46) → `engine/daemon.mjs --dry-run` 09:44:27 부팅(`hostGuard` `CLAIMED:NOT_RUNNING` · 미러 v36 활성 · 명령 큐 기준 = 서버 Date) · 약 3분 tick · 오류·예외 0 · **`(호가 정렬 …→…)` 0건 = 판정 불가(대상 주문 없음)** · 가짜 계획·포지션 미작성 · paper 데몬 재기동 09:48:46(무감시 공백 약 5분 · 보유 0 이라 영향 0). 드라이런은 프로세스 종료로 멈춰 `daemon.pid` 에 죽은 pid 가 남았고 stale 로 무시됐다(설계대로).
- **다른 PC 의 §7-1 ⓐ — 대상 소멸(2026-11-11 사용자 판정):** 그 PC 는 현재 운영하지 않고 마지막 테스트가 오래돼 `state/` 가 참고 가치가 없다. ⚠️ 다시 쓰게 되면 **기동 전에 새 빌드로 갱신**하고 그 PC `positions.json` 을 같은 기준으로 한 번 센다(옛 빌드 데몬은 비적합가를 그대로 보낸다 · §7-3).
- **§7-2 — 게이트로 갈음(2026-11-11 사용자 판정):** 정렬 발생일 실데몬 로그를 기다리지 않고 `G-DP1~5`(I2 = 신호·pending·trade·`trades.jsonl` 가격 일치 · 역주입 포함)로 닫는다. 11-11 클라우드 `test-gate` 재실행 G-DP1~5 전부 ✅(전체 실패는 Linux O-3 1건뿐 = 기준선). → **종결.**

---

## 8. 토큰·비용 영향

- LLM 호출: **+0회/일**(순수 산술).
- KIS 호출: **+0** — 정렬은 메모리 연산이고 시세·주문 횟수를 늘리지 않는다. 오히려 비적합 진입가의 관심 tick 재주문 루프(P5)가 사라져 **감소**.
- 인프라·의존성 추가 0. 제0원칙 승인 대상 아님.

---

## 9. 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| R1~R6 구현 · G-DP1~5 · 기존 게이트 픽스처 정리 · 드라이런 | trading-engineer |
| 구현 리뷰(`order:`·`stoploss:`·`money:` 축 · I2 일치) | code-reviewer |
| 커밋·배포(사용자 요청 시 · 두 PC 같은 날) | git-release-manager |
| 대시보드 | 해당 없음(§2 Q4 — 표시 변경 0) |

---

## 10. 비범위

- 익절 `filled` 선반영 · 전송 실패 시 되돌림(§2 Q5 → 백로그 후보 `DQ`).
- 매도 실패 스트릭의 거부 사유 구분·시간 감쇠(`msg_cd` 미실측 · 백로그 `BP` 와 같은 선결).
- 저장된 익절·손절가의 교정(§2 Q4) · 재배치의 2차 익절 재정렬.
- `apply-plan` 호가 검사(§2 Q3).
- 진입 거부 재주문 루프의 일반 상한(종목 단위 거부 래치) — 원인 하나(비적합가)만 제거한다.
- KIS 의 비적합가 응답 실측(P9 — 결과와 무관).
- 손절선 정렬(시장가라 무해).

---

> 면책: 이 문서는 모의투자 시스템의 기술 스펙이며 투자 자문이 아니다. 모의 성과는 실거래를 보장하지 않는다.
