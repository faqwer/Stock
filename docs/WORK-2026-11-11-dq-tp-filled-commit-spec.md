# 스펙: DQ — 익절 `filled` 를 전송 수락 뒤에만 기록 (결정론 스펙)

> 상태: **구현·리뷰·커밋 완료 2026-11-11 — 배포 대기**(리뷰 1차 차단 `idem:` 접수 불명 throw → Q4-보완(사용자 ⓐ) 으로 해소 · 재리뷰 차단 0 · test-gate ✅1168 · ❌1 Linux O-3 기준선 · G-DQ1~7 ✅ · 남은 것 = §7-1 배포 전 운영 PC 집계 · 배포 · §7-3 운영 관측(백로그 대장 ② `DQ` 행)) · 이력: **✅ 스펙 확정 2026-11-11 · 구현 착수**(Q1~Q7 전부 권고안 ★ — 사용자 판정 2026-11-11 · Q2 승인은 제0원칙 KIS 호출 증가 승인을 겸한다 · §2) · 착수 승인 2026-11-11(사용자).
> 후보 ID: **`DQ`**(2026-11-10 확정 · `DP` [스펙](archive/WORK-2026-11-10-order-tick-align-spec.md) Q5 ⓐ 에서 분리).
> 범위: `engine/risk.mjs` 순수 함수(반환 형태 1곳 + 순수 헬퍼 2개) · `engine/daemon.mjs` 보유 패스·매도 실패 기록 배선 · 게이트. 상태 스키마 변경 없음 · 마이그레이션 없음 · LLM 0 · KIS 정상일 +0(실패일 상한 §8). `paper`·`live` 공통 코드지만 `live` 전환 승인과 무관(운영규칙 5). 투자 자문 아님 — 모의투자 성과는 실거래를 보장하지 않는다.

---

## 0. 실측으로 확인한 전제 (백로그 서술과 다른 것 포함)

| # | 백로그의 전제 | 코드 실측 (현행 `main`) | 영향 |
|---|---|---|---|
| P1 | 익절 patch 를 주문 전에 반영·저장 | ✅ `daemon.mjs:1308` `evaluateHolding` → `:1320-1322` patch 를 메모리 포지션에 병합 · `changed = true` → `:1326-1331` `executeSellSignal` → `:1354-1356` 패스 끝 `savePositions`. 반환값(`sent`)은 **읽지 않는다**(eodExit 경로 `:1285-1296` 은 `sent` 일 때만 상태를 바꾼다 — 같은 파일 안의 반대 관례) | 커밋 시점을 `sent` 뒤로 옮기면 된다 |
| P2 | 익절 patch 형태 | ✅ 2차 `risk.mjs:228-232` = `takeProfit[1].filled:true` · 1차 `:235-244` = `takeProfit[0].filled:true` + 트레일링 비활성이면 `trailingStop:{active:true, peakPrice:price}`(`:241`) · 헬퍼 `withTakeProfitFilled` `:511-514`. 손절 `:206-208`·트레일링 `:211-222` 이 **먼저** 반환하고 patch 는 `null` | §6.1 순서는 이 스펙이 건드리지 않는다 |
| P3 | (백로그에 없음) | ❗ **KIS 0회인데도 단계가 소비된다.** `executeSellSignal` 첫 줄 `isSellBlocked` 억제(`:1566-1569`)와 `NO_SELLABLE_QTY` 미전송(`executor.mjs:133` → `daemon.mjs:1576-1589`)도 `false` 를 반환하지만 patch 는 이미 병합돼 있다 — **주문 시도조차 없이 "1차 익절 완료"** 가 된다 | 피해 범위가 "거부"보다 넓다 — 억제·미전송 포함 |
| P4 | 실패 결과 분류 | ✅ `executeSignal`(`executor.mjs:116-245`): ① 즉시 거부·네트워크 외 오류 = `throw`(`:208` · `trades.jsonl` 기록 **없음** — 주문 레코드는 성공 시 `:229` 에서만) ② POST 타임아웃 = 미확정 pending 반환(`:171-206` · `event:'ORDER_TIMEOUT'` 기록 · `timedOut:true`) ③ 수락 = pending + 주문 레코드. 데몬은 ①·미전송 = `false`, ②·③ = `true`(`:1615-1622`·`:1646`) | **엔진은 "나갔는가"를 안다** — `true` = 수락 또는 접수 불명(미확정) |
| P5 | (백로그에 없음) | ❗ **현행 `filled:true` 는 "체결"도 "접수"도 아닌 "발동"이다.** 수락된 지정가 익절이 90초 미체결이면 취소된다(`cancelStalePendings` `daemon.mjs:1665-1740` · `PENDING_STALE_SEC=90` `:732`) → `applyPendingFill` 이 체결분만 `qty` 에서 빼고 `takeProfit` 은 그대로 둔다(`executor.mjs:307-314`) — 체결 0 취소여도 그 단계는 소비 상태로 남는다. 미확정 매도가 180초 매칭 실패하면 `RELEASED`(`executor.mjs:754-760·798-801`) — 미접수 증명(`NOT_ACCEPTED`)이어도 단계는 소비 | 이 스펙의 정의: `filled:true` = **수락 또는 미확정 등록** · 그 뒤 체결 0 종료의 재무장은 §2 Q7 |
| P6 | 손절 억제 문턱 | ✅ 스트릭 `sellFailStreak`(`:766`) · `SELL_FAIL_MAX=3`(`:800`) · `SELL_FAIL_COOLDOWN_SEC=60`(`:803`) · 증가 `noteSellFailure`(`:1753-1771` · 3회째 텔레그램 1건/티커) · 소거는 **수락 성공 시에만**(`:1595`) · 시간 감쇠 없음 · 판정 `isSellBlocked`(`:1746-1750`). 일일손실 청산은 같은 스트릭으로 포기 판정(`givenUpOf` `:1447-1452`) | 익절 실패를 이 스트릭 밖으로 빼면 문턱이 3 으로 돌아온다 |
| P7 | 재배치가 2차 익절을 다시 쓰지 않아 소비 상태가 남는다 | ⚠️ **재배치는 `filled` 를 어느 단계도 쓰지 않는다.** `rollover-lines.mjs:471·485·524` 는 `!takeProfit[0].filled` 일 때 1차 **가격만** 고친다 · 2차는 손대지 않는다. 비적합 가격 쪽은 DP 가 전송 시점 정렬로 해소 | 재배치는 DQ 와 무관 → **무변경** |
| P8 | (백로그에 없음) | ✅ "트레일링 활성 ∧ 1차 미소비" 는 **이미 정상 상태다** — 재배치가 수익 +6% 이상이면 1차 익절과 무관하게 트레일링을 켠다(`rollover-lines.mjs:448-450`) | §2 Q1 권고의 근거 |
| P9 | (백로그에 없음) | ✅ 트레일링이 활성이고 `price > peakPrice` 면 `evaluateHolding` 이 peak 갱신 patch 로 **익절 판정 전에** 반환한다(`risk.mjs:219-221`) — 트레일링이 켜진 뒤의 1차 익절 재시도는 `trigger < price ≤ peak` 인 tick 에서만 일어난다 | 재시도 빈도가 자연히 줄어든다(문제 아님 · 게이트 픽스처가 이 분기를 피해야 한다) |
| P10 | `msg_cd` 가 로그에 없어 구분 근거가 없다 | ⚠️ **로그에는 이미 있다.** `kis/order.mjs:102-106` 이 `msg_cd` 를 오류 메시지 본문과 `err.msgCd` 에 싣고, 데몬이 `e.message` 를 그대로 로그한다(`daemon.mjs:1648`). 빠진 것은 **계측이 아니라 관측 표본**이다(운영 로그 열람) | 스펙은 사유 구분 없이 성립하게 설계(§2 Q4) |
| P11 | 소비자 | ✅ `evaluateHolding(` 호출부는 `daemon.mjs:1308` **1곳** · `takeProfit[].filled` 판독은 `risk.mjs`·`rollover-lines.mjs`·`engine/sync/decide.mjs:501`(동기화 충돌 판정 — 미소비 단계만 잰다) · GUI·웹 판독 0. 기존 게이트 `test-gate.mjs:33664` 가 `patch.takeProfit[0].filled === true` 를 단언 | 반환 형태 변경의 파급 = 데몬 1곳 + 게이트 1줄 |
| P12 | 월간 보유·L1 | ✅ 월간 보유 진입은 `takeProfit: []`(`core-monthly.mjs:728`) · L1 은 빈 익절(DN-8 Q9 ⓐ) → 익절 신호가 생기지 않는다 · `stopLossExempt` 는 `:206` 손절 분기만 본다 | 대상 밖 · 무접촉 |

**실보유 피해 규모**(`filled:true` 인데 그 단계 주문 기록이 없는 포지션 수)는 이 환경에 `state/` 가 없어 **측정 불가** — 운영 PC 읽기 전용 확인(§7-1).

---

## 1. 목적

익절 단계의 소비(`filled:true`)를 그 매도 주문이 KIS 에 **수락(또는 미확정 등록)된 뒤에만** 기록하고, 익절 재시도가 손절 억제 문턱을 낮추지 않도록 익절 실패를 매도 실패 스트릭에서 분리한다.

---

## 2. 확정 조항 — Q1~Q7 전부 권고안 ★ (2026-11-11 사용자 판정 · ⛔ 재추론 금지)

### Q1 — 무엇을 언제 커밋하나

- **ⓐ ★ `filled` 만 전송 수락 뒤 · 1차 익절의 트레일링 활성은 현행대로 신호 시점 즉시.**
  근거: ① 트레일링 활성은 **청산 트리거를 더하기만** 하고 빼지 않는다(손실 회피 쪽) — 지금도 실패 시 트레일링은 켜진 채 저장되므로 트레일링 거동은 **현행과 동일**하다(변화는 `filled` 하나). ② "트레일링 활성 ∧ 1차 미소비" 는 재배치가 이미 만드는 정상 상태다(P8). ③ 1차 익절가 ≥ 평단 × (1 + tp1%) 위에서 켜진 트레일링의 발동가 = peak × (1 − trail%) 라 정례 파라미터(tp1% > trail%)에서는 이익 구간 청산이다.
- ⓑ `filled`·트레일링 모두 수락 뒤. 반려 사유: 지속 실패일(거래정지 해제 직후 급락 등)에 트레일링도 켜지지 않아 보호가 손절선뿐이 된다 — 보수 원칙 역행.
- ⓒ 현행 선반영 + 실패 시 되돌림. 반려 사유: 되돌림 코드가 실패 갈래(throw·미전송·억제)마다 필요하고 하나 빠지면 조용히 소비된다 — 커밋 위치를 옮기는 ⓐ 가 구조적으로 누락이 없다.

### Q2 — 익절 재시도 정책

- **ⓐ ★ 단계(티커·차수)당 프로세스 내 최대 3회 · 시도 간격 ≥ 60초 · 상한 도달 시 그 프로세스 동안 그 단계만 보류(저장 상태 불변 → 다음 데몬 기동 시 재개).**
  근거: 일시 장애(5xx·`EGW00201`)는 수 초~수 분 — 60초 간격 3회가 약 2분을 덮는다. 지속 거부(거래정지 등)는 하루 3회로 상한이 걸린다. 메모리 전용이라 스키마·미러 변경 0. 같은 날 재기동은 카운터를 지운다(재기동은 드물고 상한이 그만큼 늘 뿐 무한이 아니다 — 수용).
- ⓑ 상한 없음(손절과 같은 60초 쿨다운 반복). 반려: 지속 거부 종목에서 포지션·단계당 하루 최대 약 390회 주문 호출(6.5시간 ÷ 60초) — 제0원칙 대상이 될 증가를 이득 없이 만든다.
- ⓒ 1회(실패 즉시 그날 보류). 반려: 일시 장애 1회가 그날 익절을 지운다 — 백로그가 지적한 피해의 대부분이 남는다.

### Q3 — 매도 실패 스트릭과의 관계

- **ⓐ ★ 익절(`TAKE_PROFIT_1`·`_2`) 실패는 `sellFailStreak` 를 소비하지 않고 익절 전용 카운터(Q2)만 올린다 · 익절 전송은 계속 `isSellBlocked` 를 따른다(손절 실패로 억제 중인 종목에 익절도 보내지 않는다 · 억제로 생략된 것은 시도로 세지 않는다) · 익절 수락 성공 시 `sellFailStreak` 소거는 현행 유지(수락 = 경로가 산다는 증거).**
  근거: 손절 경로의 보호 의도(연속 실패 시 KIS 과호출 방지)는 그대로이고 문턱은 손절·트레일링·청산 실패만으로 3 이 된다. 익절의 과호출 방지는 Q2 상한이 소유한다.
- ⓑ 경로별 스트릭 전면 분리(손절·트레일링·일일손실·EOD 각자). 반려: 일일손실 포기 판정(`givenUpOf`)·BP-2 문구(`G-BP2`)의 의미가 바뀐다 — 범위 밖 변경.
- ⓒ 현행 스트릭 + 시간 감쇠. 반려: 감쇠 창 안의 익절 실패는 여전히 문턱을 낮춘다(축이 다르다).

### Q4 — 거부 사유(`msg_cd`) 미실측 상태의 설계

- **ⓐ ★ 사유 무관 단일 정책 — 모든 익절 실패(throw·미전송)를 Q2 상한으로 다룬다. 실측 후 "종목 단위 영구 거부" 코드가 확인되면 그 코드에서 즉시 보류(남은 시도 생략)로 좁히는 별도 커밋을 둔다(이 스펙에서 빈 집합·자리표시 상수를 만들지 않는다 — YAGNI).**
  근거: 사유를 모를 때 가장 나쁜 경우는 "영구 거부를 3회 더 보낸다"(포지션·단계당 하루 +2건)이고 손실이 아니다. 실측 근거는 이미 로그에 있다(P10) — 좁히기는 비용 절감일 뿐 안전 조건이 아니다.
- ⓑ 실측 선행 후 착수. 반려: 선결이 운영 로그 표본(거부 발생일)에 묶여 기약이 없고, 그동안 익절 소멸이 계속된다.

#### Q4-보완 — "접수 불명" throw (2026-11-11 리뷰 차단 `idem:` → 사용자 판정 ⓐ · ⛔ 재추론 금지)

리뷰가 P4 의 *"throw = 접수 안 됨"* 전제가 틀렸음을 잡았다 — KIS 가 주문을 **받은 뒤에도** throw 가 나는 경로가 있다: ① `executor.mjs` 수락 뒤 `appendJSONL(trades.jsonl)` 실패(Windows `EBUSY`·디스크 부족) ② `kis/order.mjs` 응답 헤더 수신 뒤 `await res.text()` 중단(fetch try/catch 밖이라 `OrderTimeout` 아님). 이 경우 재시도하면 같은 차수 익절이 최대 2회 더 나가 1차(50%)가 겹치면 사실상 전량 매도 + 로컬 `qty` ↔ 잔고 불일치가 된다 — DQ 이전에는 선소비라 재전송 0 이었으므로 DQ 가 새로 연 창이다.

- **재시도 대상(Q2 상한)은 둘뿐:** ⓘ **미전송**(`executeSellSignal` 이 주문 없이 false — `NO_SELLABLE_QTY` 등) ⓘⓘ **KIS 확정 거부** — throw 된 오류에 `msgCd` 가 실린 경우(`kis/order.mjs` 거부 분기가 싣는 값 · 이것이 유일한 "확정 거부" 판정 근거).
- **그 밖의 모든 throw = 접수 불명 → ⓐ 단계 소비 + 텔레그램 1건:** `sentPatch` 를 반영해(DQ 이전 거동) 재전송 0 · 익절 실패 카운터 미증가 · `sellFailStreak` 미증가(Q3 그대로) · 텔레그램 1건(종목·차수 · *"접수 여부 불명 — 익절 단계를 소비했다 · KIS 체결 내역을 확인하라"* 취지 · 같은 종목·차수 래치 공유로 중복 0).
- 근거: 중복 매도(최악 전량 청산·수량 불일치)보다 익절 1단계 유실 + 사람 확인이 덜 위험하다. ⓑ(단계 유지 · 그날 중단)는 재기동 시 카운터가 리셋돼 이미 체결된 익절을 다시 보낼 수 있어 반려.
- ⛔ 판정은 데몬 catch 분기 1곳(헬퍼 `recordSellFailure` 축) · `executor.mjs`·`kis/order.mjs` 0줄 유지 · 손절 경로의 같은 창은 기존 문제로 비범위.
- 🔁 **2026-12-24 `GV` 가 위 줄의 "0줄 유지"·"비범위" 를 대체한다(사용자 판정 Q1 ⓐ · [스펙](WORK-2026-12-24-gv-order-unknown-result-spec.md)).** 본문 중단·5xx 비 JSON 은 이제 `order.mjs` 가 접수 불명으로 보내 pending 이 등록된다. 위의 *"`msgCd` 가 실린 오류 = 확정 거부"* 도 `EGW00301`·`EGW00302` 에서는 틀리다(KIS 공식 표). 단계 소비(재전송 0)는 그대로이고, 이 절의 데몬 갈래는 남는 throw 의 안전망으로 유지된다.

### Q5 — 알림

- **ⓐ ★ 상한(3회) 도달 시 텔레그램 1건 · (티커·차수)당 프로세스 1회(래치) · 시도마다 알림 0(로그만).**
  근거: 지금의 결함은 "조용한 소멸"이다 — 보류는 사람에게 닿아야 한다. 손절 경보와 같은 채널이므로 포지션당 최대 2건/일로 묶는다. `NO_SELLABLE_QTY` 의 기존 알림(`noSellableQtyNotified`)은 그대로 둔다(다른 사실 · 이미 래치).
- ⓑ 첫 실패 즉시 1건. 반려: 일시 장애 1회 뒤 2차 시도에 성공하는 정상 회복까지 알림이 된다(거짓 경고가 진짜 경고를 죽인다).
- ⓒ 알림 없음. 반려: 조용한 보류 = 결함의 재생산.

### Q6 — 이미 소비된 기존 포지션(이행)

- **ⓐ ★ 소급 없음 · 스키마 불변이라 마이그레이션 없음 · 배포 전 운영 PC 읽기 전용 집계(§7-1)로 피해 규모만 기록 · ≥1 이면 그 포지션은 사용자가 판단(되살리려면 데몬 종료 뒤 `positions.json` 손편집 — §6.2 "격리 해제" 와 같은 사람 절차).**
  근거: 자동 복원은 판정 근거가 약하다 — ① 다른 PC 에서 동기화된 포지션은 주문 기록이 그 PC 의 `trades.jsonl` 에 있다(AU) ② 수락됐지만 체결 0 으로 취소된 단계(P5)는 주문 기록이 있어 구분은 되나 "되살릴지" 는 Q7 판정 사항 ③ 되살린 순간 현재가 ≥ 익절가면 다음 tick 에 바로 주문이 나간다 — 사람 판단 없이 매도를 만드는 경로가 된다.
- ⓑ 데몬 기동 시 자동 복원. 반려: 위 ③ · 매 기동 `trades.jsonl` 전체 조인(BN 판독 규약과 얽힌다).
- ⓒ 일회성 복원 스크립트. 반려: 사람이 고칠 대상 수가 아직 0일 수 있다 — 집계 뒤에 필요하면 그때 판단.

### Q7 — 수락 뒤 체결 0 으로 끝난 단계의 재무장(P5)

- **ⓐ ★ 비범위(현행 유지) — 이 스펙의 `filled` 정의는 "수락 또는 미확정 등록" 이다. 지정가 90초 취소·미확정 `RELEASED` 는 단계를 되살리지 않는다.**
  근거: ① 신호 시점 현재가 ≥ 익절가의 지정가 매도는 즉시 체결 가능한 호가라(DP Q2 격자 성질) 체결 0 취소는 드물다 ② 재무장은 `resolvePendingOrders`(executor) 에 익절 전용 분기를 넣는 별도 설계이고 재무장된 단계의 재주문이 Q2 상한과 다시 얽힌다 ③ 부분체결 후 취소는 "얼마나 팔았나" 로 남은 단계를 다시 정의해야 해 결정론 규칙이 이 스펙보다 크다. 집계(§7-1)에 "주문 기록은 있으나 체결 0" 건수를 함께 세어 필요성을 실측으로 판단한다.
- ⓑ 포함. 반려: 위 ②·③ — 크기가 S~M 를 넘는다.

---

## 3. 변경 대상

- `engine/risk.mjs` — `evaluateHolding` 반환에 `sentPatch` 추가(익절 `filled` 이동) · 순수 헬퍼 `takeProfitRetryGate`·`sellFailureKind` 와 상수 `TP_RETRY_MAX`·`TP_RETRY_GAP_SEC` export.
- `engine/daemon.mjs` — `maybeHoldingPass` 의 익절 커밋 순서·재시도 게이트 · `executeSellSignal` 의 실패 기록 분기 · 익절 실패 카운터 Map·알림 래치 Set · 익절 보류 텔레그램 1종.
- `scripts/test-gate.mjs` — G-DQ1~G-DQ6 · 기존 `:33664` 단언의 대상을 `sentPatch` 로 이동(완화 금지).
- `docs/ARCHITECTURE.md` — §4.3 `takeProfit[].filled` 의미 1줄 · §6.1 4번(1차 익절)·3번(2차) 에 "전송 수락 뒤 기록 · 실패는 단계당 3회" 1줄.
- 무변경: `engine/executor.mjs` · `engine/kis/order.mjs` · `scripts/rollover-lines.mjs`(P7) · `engine/sync/*` · `state/*` 스키마 · 미러 · GUI · 웹.

---

## 4. 규칙

**R1 — `evaluateHolding` 반환 형태 (`risk.mjs` · 순수).**
1. 반환은 언제나 `{ signal, patch, sentPatch }` 3키다(없으면 `null` · 키 생략 금지).
2. 손절(`:206`)·트레일링 발동(`:215-217`)·트레일링 peak 갱신(`:219-221`)·무신호 반환은 `sentPatch: null` 이고 `signal`·`patch` 는 현행 값 그대로.
3. 2차 익절 신호가 나면 → `patch: null` · `sentPatch: withTakeProfitFilled(position, 1)`.
4. 1차 익절 신호가 나면 → `sentPatch: withTakeProfitFilled(position, 0)` · 트레일링이 있고 비활성이면 `patch: { trailingStop: { ...ts, active: true, peakPrice: price } }`, 아니면 `patch: null`(빈 객체 금지).
5. 익절 지정가가 정렬 불가라 `sell()` 이 `null` 이면(DP R2-3) → 3키 모두 `null` 로 다음 분기 진행(현행 유지 · 트레일링 미활성).
6. 판정 순서 `손절 → 트레일링 → 2차 → 1차` 와 각 조건식은 **한 글자도 바꾸지 않는다**. 입력 `position` 을 변형하지 않는다.

**R2 — 익절 재시도 게이트 (`risk.mjs` · 순수).**
1. `export const TP_RETRY_MAX = 3` · `export const TP_RETRY_GAP_SEC = 60`.
2. `takeProfitRetryGate(rec, nowMs)` — `rec` 는 `{ count, lastAt }`(ms) 또는 `undefined`:
   - `rec` 가 없으면 → `'ALLOW'`.
   - `rec.count >= TP_RETRY_MAX` → `'GAVE_UP'`.
   - `nowMs - rec.lastAt < TP_RETRY_GAP_SEC * 1000` → `'WAIT'`.
   - 그 밖 → `'ALLOW'`.
3. `sellFailureKind(reason)` — `reason === REASON.TAKE_PROFIT_1 || reason === REASON.TAKE_PROFIT_2` 면 `'TAKE_PROFIT'`, 그 밖의 **모든 값**(미지·`undefined` 포함) → `'SELL'`. ⛔ 목록을 넓히지 마라 — 손절·트레일링·일일손실·EOD·재조정·eodExit 사유가 `'TAKE_PROFIT'` 로 새면 손절 억제 문턱이 꺼진다.

**R3 — 보유 패스 배선 (`daemon.mjs::maybeHoldingPass`).** `evaluateHolding` 호출 뒤:
1. `patch` 는 현행대로 즉시 병합한다(`{ ...p, ...patch, lastPrice, lastPriceAt }` · `changed = true`). 이제 `patch` 에는 `takeProfit` 이 없다(R1).
2. `signal` 이 익절(`sellFailureKind(signal.reason) === 'TAKE_PROFIT'`)이면 키 `` `${ticker}|${idx}` ``(`idx` = 2차 1 · 1차 0)로 `takeProfitRetryGate(tpFailStreak.get(key), Date.now())` 를 본다. `'ALLOW'` 가 아니면 → 이번 tick 은 `signal = null` · `sentPatch = null` 로 취급한다(주문 0 · 상태 변경은 R3-1 의 `patch` 만 · 아래 `else if` 월간 보유 재조정 분기는 현행 규칙대로 평가된다).
3. `signal` 이 있으면 `const sent = await executeSellSignal(...)`(현행 인자) · `changed = true`(현행).
4. `sent === true` 이고 `sentPatch` 가 있으면 → `positionsData.positions` 에서 **같은 티커** 원소에 `sentPatch` 를 병합한다(`attachPending` 이 배열을 새로 만들었으므로 인덱스가 아니라 티커로 찾는다 · `pendingOrder` 보존). `sent === false` 면 `sentPatch` 는 버린다.
5. 순서 고정: R3-2 게이트 → R3-3 전송 → R3-4 커밋. ⛔ `sentPatch` 병합을 `executeSellSignal(` 앞으로 옮기지 마라.

**R4 — 실패 기록 분기 (`daemon.mjs::executeSellSignal`).**
1. 첫 줄 `isSellBlocked(sig.ticker)` 억제는 현행 유지 — 익절도 따른다. 이 갈래는 어떤 카운터도 올리지 않는다(KIS 0회 · 시도 아님).
2. 현행 `noteSellFailure(sig.ticker, ctx.name)` 2곳(미전송 `:1588` · `catch` `:1649`)을 `sellFailureKind(sig.reason)` 로 가른다: `'SELL'` → `noteSellFailure`(현행 그대로) · `'TAKE_PROFIT'` → `noteTakeProfitFailure(sig, ctx.name, detail)`(`detail` = `catch` 면 `e.message` · 미전송이면 `result.reason ?? 'pending 없음'`).
3. `noteTakeProfitFailure` — 키 `` `${sig.ticker}|${sig.reason === REASON.TAKE_PROFIT_2 ? 1 : 0}` `` 의 `{ count: n + 1, lastAt: Date.now() }` 를 `tpFailStreak` 에 쓴다 · 로그 1줄(차수·회차·`detail`) · `count === TP_RETRY_MAX` 이고 래치 `tpGaveUpAlerted` 에 키가 없으면 키를 넣고 텔레그램 1건(R5).
4. 수락 성공 경로(`:1595` `sellFailStreak.delete`)는 현행 유지 · `tpFailStreak` 은 지우지 않는다(수락 뒤 그 단계는 `filled` 라 다시 신호가 나지 않는다).
5. `executeSellSignal` 의 반환 계약(boolean)·`NO_SELLABLE_QTY` 알림·수량 하향 알림·`attachPending`·`markTrades` 는 무변경. `executeSignal` 호출 인자(`heldQty: heldQtyOf(...)` · `baseQty`)도 무변경(E-6).

**R5 — 익절 보류 텔레그램 (1종 · plain text · `parse_mode` 없음).** 첫 줄이 무엇/왜:
```
⚠️ 익절 주문 3회 실패 — <이름>(<티커>) <1|2>차
오늘은 이 익절을 더 보내지 않습니다. 익절선은 그대로 남아 데몬이 다시 기동되면 다시 시도합니다.
손절·트레일링 감시는 계속됩니다.
→ HTS 에서 종목 상태(거래정지·VI)와 주문을 확인하세요
마지막 오류: <detail>
```
`3` 은 `TP_RETRY_MAX` 에서 받는다(리터럴 금지). `detail` 은 KIS 오류 문구(`status`·`msg_cd`·`msg1`)이고 URL·토큰을 담지 않는다.

**R6 — 메모리 전용.** `tpFailStreak`(Map)·`tpGaveUpAlerted`(Set)는 프로세스 수명이다 — 파일·미러·`daemon-status.json`·하트비트에 싣지 않는다. clear 지점 없음(같은 파일의 `sellFailStreak`·`sellFailAlerted` 관례 · 데몬은 매 거래일 재기동).

---

## 5. 불변식

- **I1 손절 우선(§6.1 · 운영규칙 2).** `evaluateHolding` 의 손절·트레일링 분기와 순서는 무변경이고 익절 보류·재시도 게이트는 그 **뒤**의 일이다 — 익절 신호를 `null` 로 접어도 손절·트레일링 판정은 이미 끝난 뒤다.
- **I2 손절 억제 문턱.** `sellFailStreak` 는 `sellFailureKind === 'SELL'` 인 매도 실패로만 증가한다 — 익절 실패 0건이 문턱에 들어간다. `isSellBlocked` 는 익절에도 적용된다(우회 0).
- **I3 `filled:true` 의 의미(데몬 경로).** 그 단계 매도가 `executeSellSignal` 에서 `true`(KIS 수락 또는 미확정 pending 등록)를 반환한 뒤에만 기록된다. 억제·미전송·throw 는 단계를 소비하지 않는다.
- **I4 상한.** 같은 (티커·차수)의 익절 주문 시도는 프로세스당 `TP_RETRY_MAX`(3)회 이하 · 시도 간격 ≥ `TP_RETRY_GAP_SEC`(60초).
- **I5 E-6 축 무변경.** `executeSignal` 의 `heldQty` 기본값 `null` · `sellQtyGate` · 하향 시 `pending.qty` = 실제 전송 수량 · 원장 `null` = 미지 — 전부 그대로(이 스펙은 `executor.mjs` 를 0줄 고친다).
- **I6 tick 유계.** 보유 패스에 예산·대기·재시도 루프를 넣지 않는다 — 재시도는 다음 보유 패스의 정상 판정으로만 일어난다.
- **I7 라인 소유자.** 데몬은 익절선 **가격**을 쓰지 않는다(DP Q4) · 재배치 무변경 · 저장 스키마·키 집합 불변(`ensureLocalSeed` 백필 불요).
- **I8 대상 밖.** 월간 보유(`takeProfit: []`)·L1(빈 익절)은 익절 신호가 없어 무접촉 · `stopLossExempt`·`isLeaderL1Position` 무접촉.

---

## 6. 게이트 (exit code 판정 · 값 단언 + 소스 grep 병행)

**G-DQ1 값 — `evaluateHolding`.** 픽스처 KOSPI 포지션(평단 80,000 · 손절 77,000 · 익절1 84,800 `sellPctOfPosition` 50 · 익절2 88,000 · qty 10 · 트레일링 `{active:false, trailPct:3, peakPrice:null}`):
- ⓐ 현재가 84,800 → `signal.reason === TAKE_PROFIT_1` · `patch` 의 키 집합 = `['trailingStop']`(`active:true` · `peakPrice:84_800`) · `sentPatch.takeProfit[0].filled === true` · `sentPatch.takeProfit[1].filled === false` · `'takeProfit' in patch === false`.
- ⓑ 트레일링 이미 활성(`peakPrice` 85,000) · 현재가 84,900(peak 아래 · 발동가 82,450 위 — P9 분기 회피) → `TAKE_PROFIT_1` · `patch === null` · `sentPatch.takeProfit[0].filled === true`.
- ⓒ 1차 소비 · 현재가 88,000 → `TAKE_PROFIT_2` · `patch === null` · `sentPatch.takeProfit[1].filled === true`.
- ⓓ 현재가 77,000 → `STOP_LOSS` · `patch === null` · `sentPatch === null`.
- ⓔ 트레일링 활성 peak 90,000 · 현재가 87,000 → `TRAILING_STOP` · `sentPatch === null`.
- ⓕ 트레일링 활성 peak 85,000 · 현재가 86,000 → `signal === null` · `patch.trailingStop.peakPrice === 86_000` · `sentPatch === null`.
- ⓖ 무신호(현재가 80,500) → 3키 모두 `null` 이고 `Object.keys(r)` 가 정확히 `['signal','patch','sentPatch']`.
- ⓗ 입력 포지션 `structuredClone` 대비 deepEqual(변형 0).
- 기존 G-DP1ⓓ(정렬 불가 익절가 → 시그널·patch `null`)에 `sentPatch === null` 단언을 **추가**한다.

**G-DQ2 값 — 재시도 게이트·분류.**
- `TP_RETRY_MAX === 3` · `TP_RETRY_GAP_SEC === 60`.
- `takeProfitRetryGate(undefined, T) === 'ALLOW'` · `({count:1,lastAt:T-59_999}, T) === 'WAIT'` · `({count:1,lastAt:T-60_000}, T) === 'ALLOW'` · `({count:2,lastAt:T-60_000}, T) === 'ALLOW'` · `({count:3,lastAt:T-10_000_000}, T) === 'GAVE_UP'` · `({count:4,lastAt:T}, T) === 'GAVE_UP'`.
- `sellFailureKind` — `Object.values(REASON)` 전수: `TAKE_PROFIT_1`·`TAKE_PROFIT_2` 만 `'TAKE_PROFIT'` · 나머지 전부 `'SELL'` · `undefined`·`'CORE_REBALANCE'`·`'X'` → `'SELL'`.

**G-DQ3 배선 grep — `maybeHoldingPass` 본문**(함수 경계 = 진짜 줄바꿈 `'\n}\n'` · CLAUDE.md 게이트 규약):
- `evaluateHolding(` 의 구조 분해에 `sentPatch` 가 있다.
- `takeProfitRetryGate(` 가 본문에 1회 이상이고 그 첫 위치 < `executeSellSignal(signal` 위치.
- `sentPatch` 를 병합하는 식(`...sentPatch`)이 정확히 1곳이고 그 위치 > `executeSellSignal(signal` 위치이며, 그 사이 텍스트에 `sent` 조건(`if (sent`)이 있다.
- `executeSellSignal(signal` 의 반환을 변수에 받는다(`= await executeSellSignal(signal`).

**G-DQ4 배선 grep — `executeSellSignal` 본문.**
- 첫 문장이 `if (isSellBlocked(sig.ticker))`(현행 · 익절 우회 0).
- `noteSellFailure(` 직접 호출 0건 · `sellFailureKind(` ≥ 1(분기는 헬퍼 1곳 또는 본문 두 갈래 — 어느 쪽이든 `noteSellFailure`·`noteTakeProfitFailure` 호출은 `sellFailureKind` 판정 뒤에만).
- `noteTakeProfitFailure` 본문: `tpGaveUpAlerted` 래치 판독·추가가 있고, `TP_RETRY_MAX` 를 참조하며, 텔레그램 문구에 `손절·트레일링 감시는 계속` 이 있다 · 숫자 리터럴 `3회` 0건.
- `engine/executor.mjs` 에 `sentPatch`·`TAKE_PROFIT`·`tpFailStreak` 0건(I5 · executor 0줄).

**G-DQ5 기존 게이트 이동.** `test-gate.mjs:33664` 의 `a.patch?.takeProfit?.[0]?.filled === true` → `a.sentPatch?.takeProfit?.[0]?.filled === true` 로 대상만 옮기고 `'takeProfit' in (a.patch ?? {}) === false` 를 더한다. ⛔ 단언 삭제·완화 금지. Linux O-3 1건 외 ❌ 0 이 기준선.

**G-DQ6 역주입(subprocess · exit code ≠ 0 이어야 통과).** 각 주입 전에 앵커 문자열 존재를 먼저 단언한다(앵커 미발견 = 게이트 실패 · `G-D62` 유형 방지).
- ⓐ `risk.mjs` 사본: 1차 익절 분기에서 `takeProfit` 을 `patch` 에 다시 병합 → G-DQ1ⓐ 실패.
- ⓑ `risk.mjs` 사본: `sellFailureKind` 가 `STOP_LOSS` 도 `'TAKE_PROFIT'` 으로 반환 → G-DQ2 실패.
- ⓒ `risk.mjs` 사본: `TP_RETRY_GAP_SEC = 0` · 별도로 `count >= TP_RETRY_MAX` → `count > TP_RETRY_MAX` → G-DQ2 실패(각각).
- ⓓ `daemon.mjs` 텍스트 사본: `...sentPatch` 병합 블록을 `executeSellSignal(signal` 앞으로 이동 → G-DQ3 단언 스크립트 실패.
- ⓔ `daemon.mjs` 텍스트 사본: `executeSellSignal` 의 `catch` 를 `noteSellFailure(sig.ticker, ctx.name)` 직접 호출로 되돌림 → G-DQ4 실패.

---

## 7. 배포·검증

1. **배포 전 운영 PC 읽기 전용 집계(Q6 · Q7 실측 · 실측 대장 행).** 실거래 파티션(`positions.json` · `trades.jsonl` 의 `!dryRun`)과 드라이런 파티션을 따로:
   - ㈎ `takeProfit[k].filled === true` 인 (포지션·k) 수.
   - ㈏ 그중 `trades.jsonl` 에 같은 `ticker` · `side:'sell'` · `reason:'TAKE_PROFIT_<k+1>'` 의 주문 레코드(`event` 없음) 또는 `event:'ORDER_TIMEOUT'` 레코드가 그 포지션 `entryDate`(KST) 이후에 **없는** 수 = 전송 없이 소비된 단계(현행 결함 피해 · 다른 PC 동기화 포지션은 거짓 양성일 수 있음 — 사람이 대조).
   - ㈐ 주문 레코드는 있으나 그 `orderId` 의 `FILL_CONFIRMED.filledQty` 합이 0 인 수(Q7 판단 자료).
   - 판독은 `readJSONLTolerant` 규약(깨진 줄은 건너뛰고 건수만 표기 · 파일 무접촉). 새 스크립트를 커밋하지 않는다(일회성 node 한 줄).
   - **기록 2026-11-11 mini_pc**(데이터 루트 `C:\wd\Stock` · `trades.jsonl` 99줄 깨진 줄 0 · `logs/daemon-*.log` 23개 10-12~11-11): 실거래·드라이런 모두 보유 0 → ㈎㈏㈐ **0/0/0**. 참고 — `trades.jsonl` 전체 익절 주문 3건(실거래 · 10-06 028050 TP1 83주 · 11-06 180640 TP1·TP2 각 1주) **전부 `FILL_CONFIRMED` 체결** · 이벤트 종류는 `FILL_CONFIRMED` 뿐(`ORDER_TIMEOUT`·거부 0 — 즉시 거부는 throw 라 기록이 없다 · P4 와 일치) · 로그 `매도 주문 실패`·`억제 중`·`미전송` 전 기간 0줄 · 로그 `msg_cd` 는 `EGW00201` 85(전부 시세 조회)·`40330000` 21(취소할 잔량 없음) — 매도 주문 거부 코드 표본 0 · 한계: 로그는 10-12 부터라 10-06 건은 체결 기록으로만 확인. → **이 PC 의 현행 결함 피해 흔적 0** · 다른 PC 는 미운영이라 대상 소멸(`DP` 와 같은 사용자 판정 2026-11-11). **§7-1 완료.**
2. 검증: `node scripts/test-gate.mjs`(선행 빌드는 `docs/COMMANDS.md`) — G-DQ1~6 ✅ · Linux O-3 1건 외 ❌ 0. 드라이런은 주문 실패를 재현하지 못한다(`executeSignal` 드라이런은 throw 경로가 없다) — **실패 경로의 검증 주체는 게이트**다(E-6 §6.5 와 같은 결). `node --env-file=.env engine/daemon.mjs --dry-run` 장중 1회는 회귀 확인용(익절 발동 시 `filled` 가 주문 로그 뒤에 저장되는지 · 오류 0).
3. 운영 관측(실측 대장 ② 행): 배포 뒤 첫 익절 실패일의 로그 `익절 주문 실패 (k차 n회)` 와 `msg_cd` 를 기록 → Q4 좁히기 판단 자료. 기한 없음(발생일 의존).
4. **두 PC 같은 날 배포 · 장후(15:40 이후) ~ 익일 08:55 전.** 옛 빌드 데몬은 계속 선반영한다(데이터 비호환은 없다 — 스키마 동일). 스키마·마이그레이션·`ensureLocalSeed` 백필 없음.

---

## 8. 토큰·비용 영향

- LLM 호출: **+0회/일**(결정론 룰).
- KIS 호출: **정상일 +0**(익절 첫 시도 수락 = 현행과 같은 1건). **익절 주문이 실패하는 날만** 단계당 최대 +2건(3회 − 현행 1회) → 포지션당 **≤ +4건/일**(2단계 · 프로세스 기준 · 같은 날 재기동 시 그만큼 추가). 한도(0.8건/초 ≈ 48건/분) 대비 무시 가능하고 상한이 결정론적으로 묶인다 — Q2 ⓐ 승인이 이 증가의 승인을 겸한다(제0원칙). 반대로 Q3 로 익절 실패가 손절 억제를 앞당기지 않아 손절 쪽 억제 생략·재시도 분포는 현행보다 나빠지지 않는다.
- 텔레그램: 신규 1종 · 포지션당 ≤ 2건/일(래치). 인프라·의존성 추가 0.

---

## 9. 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| R1~R6 구현 · G-DQ1~6 · G-DQ5 기존 단언 이동 · ARCHITECTURE §4.3·§6.1 각 1줄 · 드라이런 | trading-engineer |
| 구현 리뷰(`stoploss:`·`order:`·`idem:`·`ratelimit:` 축 · I2 문턱 · I3 커밋 순서) | code-reviewer |
| 배포 전 읽기 전용 집계 §7-1 | 사용자(운영 PC) — 결과를 이 스펙 §7.1 에 기록 |
| 커밋·배포(사용자 요청 시 · 두 PC 같은 날) | git-release-manager |
| 대시보드 | 해당 없음(표시 변경 0 · GUI·웹은 `filled` 를 읽지 않는다 — P11) |

---

## 10. 비범위

- 수락 뒤 체결 0 종료(지정가 90초 취소 · 미확정 `RELEASED`)의 단계 재무장 · 부분체결 후 남은 단계 재정의(Q7).
- 거부 사유(`msg_cd`)별 분기 · 영구 거부 즉시 보류(Q4 — 실측 뒤 별도 커밋).
- 매도 실패 스트릭의 경로별 전면 분리 · 시간 감쇠(Q3 ⓑ·ⓒ · 백로그 `BP` 축).
- 기존 소비 포지션의 자동 복원(Q6).
- 재배치의 익절 재작성 범위(P7 — DQ 와 무관).
- 진입 거부 재주문 루프의 일반 상한(DP 비범위 승계).
- 텔레그램 템플릿 모듈화(기존 매도 실패 알림과 같은 인라인 관례).
