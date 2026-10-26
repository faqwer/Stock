# 스펙: 후보 BU — 우리 취소가 수락된 체결 0주 주문을 결론내고, 포기된 격리를 다음 거래일에 끝낸다

> 상태: ✅ **종결 · 아카이브 2026-10-26** — 커밋 `56d48f2`(2026-10-06) · 실물 통과 2026-10-26(mini_pc · §검증 실물 기록) · `BO` 동반 아카이브 — 사용자 판정 §13 Q1~Q4 전부 수용(2026-10-06) · `trading-engineer` 배정
> 등록: [백로그 후보 BU](../WORK-NEXT-backlog.md) · 선행: [BO 스펙](WORK-2026-09-30-bo-fill-confirm-fallback.md)(커밋 · 아카이브 대기) · 관련: [AU 스펙](../WORK-2026-09-25-au-bidirectional-sync.md) R3-8
> 크기: **S 상단**(엔진 3곳 + 템플릿 1 + 문서 1 + 게이트 8). `NO_REMAINING_MSG_CDS` 채우기는 같은 배정의 **별도 커밋**(BO §11).

## 1. 목적

"주문 → 우리 취소 수락 → 체결 0" 인 주문을 KIS 값으로 **0주 확정**하고, 그래도 남은 격리 pending 은 **다음 거래일 첫 점검**에서 결론내 영구 잔존(→ 매일 R3-8 동기화 정지)을 끝낸다.

## 2. 사실 (2026-10-06 · 오케스트레이터 실측 T0 + 코드 확인)

| # | 사실 | 출처 |
|---|------|------|
| U1 | `getExecutionSummary(003160 · buy · 20261006)` → `{ordQty 0, ccldQty 0, ccldAmt 0}` · 같은 날 `output1` 0건 | T0 (17:13 · 읽기 전용 · 같은 계좌 확인 028050 83주) |
| U2 | 대조: `028050 · buy · 20260930`(즉시 전량 체결) → `{166, 166, 7943100}` — 요약은 **체결된** 주문을 본다 | T0 |
| U3 | 추정(표본 1): 전량 취소 주문은 모의 요약에서 `tot_ord_qty` 가 0. → `classifyCcldSummary` 의 `CANCELED_ZERO`(`O===Q && C===0 && ⓐ`)는 전량 취소에 대해 **구조적으로 성립하지 않는다**. 이 스펙의 규칙은 `O` 에 의존하지 않으므로(§3.1) 추정이 틀려도 결과가 같다 | T0 · `executor.mjs:335` |
| U4 | 잔고 증분 `f === 0` 은 사유 `OPEN`/`NOT_SEEN` 으로 **닫지 않는다**(BO 리뷰 차단 승계 · 요약·잔고 동시 지연 방어) | `executor.mjs:362-364` |
| U5 | `cancelStalePendings` 는 `cancelRequestedAt`·`cancelAttempts` 를 **성공·실패 무관하게** 찍는다 → 취소 **수락** 여부가 문서에 없다 | `daemon.mjs:1414-1416` |
| U6 | 사고 로그: `00:07:11 취소 요청`(성공 분기 로그) → `00:08:49 ⓐ (msg_cd 40330000)` — 이 ⓐ 는 "전량 체결" 이 아니라 "이미 우리가 취소함" 이었다. `NO_REMAINING_MSG_CDS` 는 빈 집합이고 msg1 정규식이 인식했다 | desktop 로그 |
| U7 | 점검 상한 12회 도달 뒤 `isolatedGaveUp` 알림만 나고 pending 은 **영구 잔존**(해제 경로 없음 · `checkCount` 는 날짜가 바뀌어도 12 그대로 → 다음 날에도 점검 0) | `executor.mjs:387-395·640-660·719-731` |
| U8 | `getExecutions` 는 **오늘** 범위만 조회 → 전일 주문은 상세 행이 없어 항상 R3(대체 확정) 대상 | `balance.mjs:301` |
| U9 | 기동 잔고 대조 `reconcilePositions` 는 `pendingOrder` 문서를 대조에서 빼지만(`excluded`), **pending 이 사라진 뒤에는** KIS 보유와 로컬을 대조해 `untracked`·`phantom`·`qtyOver/Under` 를 낸다 — 0주 오확정의 사후 탐지 장치 | `risk.mjs:94-148` |
| U10 | `isolatedAlertedAt 00:08:36` vs 로그 `00:08:47` 어긋남은 결함이 아니다 — 시각은 사이클 시작 `now`(제출 + 186초 = 로그의 `186초` 와 일치)이고 로그는 KIS 왕복 뒤 찍힌다 | `executor.mjs:727` |

## 3. 판정

### 3.1 0주 확정 증거 — "정착(settled)" 개념 하나를 더한다

BO 가 `f === 0` 을 닫지 않은 이유는 **"체결됐는데 요약·잔고가 아직 못 봤다"** 를 배제할 수 없어서다. 그 가능성을 닫는 사실은 두 가지뿐이다.

**정착 ① — 같은 날: 우리 취소 수락 + ⓐ + 10분 경과.**
- **취소 수락**(`cancelAcceptedAt` · 신설 · `cancel()` 이 `rt_cd 0` 으로 돌아온 분기에서만 기록) 이후에는 이 주문에 **새 체결이 생길 수 없다**(잔량 전부 취소 `QTY_ALL_ORD_YN=Y`). 즉 체결 상태는 수락 시각에 **동결**되고, 남는 위험은 "수락 이전 체결의 반영 지연" 하나다.
- **ⓐ**(`noRemainingAt`)는 그 뒤 **살아 있는 잔량이 없다**는 KIS 응답이다(수락은 됐으나 거래소에서 취소가 안 먹은 경우를 배제).
- **수락 후 600초 경과 시점의 관측**: 반영은 단조(한 번 보이면 계속 보인다)라 **마지막 관측 하나**만 의미가 있다 — 반복 관측 필드를 두지 않는다. 오확정에는 **요약과 잔고 두 원천이 모두 10분 넘게** 지연돼야 한다.
- ⚠️ 경합 잔여 위험: 취소가 증권사에 수락됐지만 거래소 도달 전 원주문이 전량 체결된 경우(취소 거부). 이때도 요약 `C`·잔고 `H` 가 반영되면 정상 `FILLED` 로 닫히고, `H ≠ B` 이면 0주로는 **절대** 닫히지 않는다(아래 조건 `f === 0`). 두 원천이 10분 넘게 동시 지연될 때만 오확정되며, 그 경우 **다음 기동 잔고 대조(U9)가 `untracked`(매수)·`phantom`/`qtyOver`(매도)로 탐지**한다. → §13 Q1.

**정착 ② — 전일 주문: 주문일 < 오늘(KST).**
- 우리 주문은 정규장 지정가·시장가(당일 유효)이므로 **주문일이 지나면 잔량은 반드시 소멸**했다 → `noRemaining` 이 구조적으로 참이고, 하룻밤이 지나 반영 지연 위험도 없다.
- 이 경우는 0주뿐 아니라 **체결(`FILLED`·`FILLED_CLOSED`)도** 기존 규칙으로 결론난다(체결됐는데 포기된 매수 → 다음 날 아침 포지션 확정 → 손절 감시 복귀).

**0주 확정 조건(공통)** = 정착 · 요약 `C === 0` · 잔고 증분 규칙 1~3 통과(`B` 정수 · `H` 조회 성공 · `localPre === B` · `f` 범위) · `f === 0`.
- `O` 는 보지 않는다 — `C === 0` 은 "그 종목·방향·주문일의 체결이 0" 이라 **같은 날 다른 주문이 섞여도(`O > Q`) 참**이다(BO §11 ⚠️ 의 0주 케이스도 함께 닫힌다).
- ⛔ 체결을 지어내지 않는다 · ⛔ 시간만으로 닫지 않는다 — 시간은 **KIS 값의 신뢰 조건**일 뿐이고, 닫는 근거는 언제나 `C === 0 && H === B`(KIS 값)다.

### 3.2 매도 대칭 — **포함**

- 같은 함수·같은 조건이라 코드 추가 0. 지정가 익절(90초 취소 경로)이 정확히 같은 경로를 탄다.
- 위험 방향: 매도 0주 확정 = pending 제거 = **손절 감시 부활**. 오확정(실제로는 팔렸음)의 결과는 다음 매도가 E-6 수량 가드·KIS 거부에 막히는 노이즈 + 다음 기동 `phantom` 탐지다. 반대로 지금(포기 후 영구 잔존)은 **실보유 주식이 무감시로 남는다** — 대칭을 넣는 쪽이 보수 측이다.

### 3.3 포기(12회) 이후 경로 — **일자 경계 재점검**

- `checkCount` 상한 12 는 **주문일 기준이 아니라 점검일 기준**으로 센다: 마지막 점검(`checkedAt`)의 KST 날짜가 오늘이 아니면 카운트를 0 으로 보고 새로 센다. → 포기된 pending 은 다음 거래일 데몬 기동 직후 첫 사이클에서 다시 점검되고, 정착 ② 로 대부분 결론난다.
- 그래도 결론나지 않는 잔여(`LOCAL_DRIFT`·`INCONSISTENT`·`NO_BASE`·`NO_PRICE`·조회 지속 실패)는 **사람 영역**이다(BO §3.3 승계 · 수동 매매·원장 미지). 하루 12회 후 `isolatedGaveUp` 알림이 **하루 1건** 다시 나간다 — 매일 동기화를 막는 상태라 매일 상기시키는 것이 맞다.
- ⛔ 사람용 해제 CLI 는 만들지 않는다(YAGNI) — 잔여는 드물고, 수동 절차(이번에 사용자가 한 3단계)를 문서·알림에 적는 것으로 충분하다. 사람이 수량을 입력하는 도구는 그 자체가 "지어낸 체결" 경로가 된다.

### 3.4 격리 알림 — 정착 대기 중에는 보류

- 이 계좌는 `output1` 결함이 지속이라(BO §11) **미체결 취소된 지정가 매수마다** 180초 격리 알림(*"손절 감시가 꺼져 있습니다"*)이 나가고 13분 뒤 조용히 닫히게 된다 — 거짓 경보가 진짜 경보를 죽인다.
- 그래서 `cancelAcceptedAt` 이 있고 수락 후 600초 미만이고 사유가 `OPEN`·`NOT_SEEN`(= `f === 0` 관측)이면 **180초 격리 알림을 보류**한다. 600초가 지나 닫히지 않으면 다음 점검에서 기존 규칙대로 1회 나간다. → §13 Q2.

### 3.5 R3-8 — **무변경**

- AU R3-8 *"로컬·원격 어느 문서든 `pendingOrder` 가 있으면 포지션 그룹 무변경 · 충돌(체결 수렴은 데몬의 `resolvePendingOrders` 소유)"* 은 옳다 — pending 문서의 `qty` 는 미확정 수량이고, 동기화가 그것을 밀거나 당기면 미확정이 다른 PC 로 번진다.
- BU 가 고치는 것은 R3-8 이 기대하는 **"데몬의 수렴"** 쪽이다: 같은 날 사고 유형은 약 13분 안에 닫혀 그날 장후 동기화가 돈다. 포기된 잔여는 다음 날 08:30 동기화까지 막고, 09:05 기동 직후 결론 → 그날 장후 동기화부터 정상.
- 알림에 *"이 pending 이 남아 있는 동안 이 PC 의 포지션 동기화가 멈춘다"* 를 적는다(§5 R7).

### 3.6 부수 결함 — 범위 판정

| 결함 | 판정 | 근거 |
|------|------|------|
| 유령 문서에 `rollover-lines` 손절선 부여 | **제외** | pending 이 13분(같은 날)·다음 날 아침(잔여)에 닫히면 유령이 장후까지 살지 않는다. 손절선 상향은 실보유였을 경우 옳은 동작이고, pending 문서를 재배치에서 빼면 체결됐는데 확정 지연된 실보유의 손절선이 어제 값에 머문다(운영규칙 2 역행) |
| 체결 0 종목 시세 폴링 계속 | **제외** | 같은 원인(영구 pending)의 증상 — 닫히면 사라진다. 별도 가드는 YAGNI |
| `isolatedAlertedAt` 시각 어긋남 | **결함 아님** | U10 |
| `NO_REMAINING_MSG_CDS` 에 `40330000` | **보류 (2026-10-06 리뷰 권고)** — 표본 1 이라 이 코드가 "정정/취소할 수량 없음" 전용인지 미확인 · 다른 거절에 쓰이면 수락 없는 pending 에 ⓐ 가 찍혀 BO 단계 1 의 0주 확정이 열린다 · msg1 정규식이 이미 인식하므로 얻는 것 0 · 의미 확인(live 실측 목록) 뒤 별도 커밋 | BO §11 이 첫 관측 시 채우라고 했다. 모의 관측값임을 주석에 적는다(live 미측정 유지) |

### 3.7 KIS 호출량 (제0원칙)

정상일 **+0**(상세 행이 오거나 pending 이 없으면 대체 점검 자체가 없다). 같은 날 사고 1건: 지금 12회(요약 12 + 잔고 12) → **약 6회에서 종료**(감소). 포기 잔여: 잔존하는 날마다 pending 당 요약 ≤12 + 잔고 ≤12(사이클 공유) — 잔여가 있는 날만. 신규 TR 0.

## 4. 변경 대상

- `engine/daemon.mjs::cancelStalePendings` — `await cancel(...)` **성공 직후**(같은 `try` 안 · 로그 줄 옆) `po.cancelAcceptedAt = 현재 ISO` (최초 1회만 · 이미 있으면 유지). ⛔ 실패 분기·공통 꼬리에 두지 마라.
- `engine/executor.mjs`
  - `classifyBalanceDelta` 에 입력 `settled`(boolean) 추가 — `f === 0` 분기 앞에서 `settled === true && C === 0` 이면 `CANCELED_ZERO`.
  - 순수 함수 `isSettled(po, now)` export(§5 R2).
  - `fallbackDue`·`fallbackCheck` 의 점검 카운트 일자 경계(§5 R4).
  - `fallbackCheck` — 정착 ② 면 `noRemaining = true` 로 두 단계에 전달 · `settled` 를 단계 2 에 전달.
  - 격리 알림 보류(§5 R6).
  - `NO_REMAINING_MSG_CDS` 에 `'40330000'`(별도 커밋).
- `engine/notify/templates.mjs::isolatedPendingMessage` — 행동 문구 교체(§5 R7).
- `state/positions.json` — `pendingOrder.cancelAcceptedAt`(선택 · ISO). **마이그레이션 불필요**: 부재 = 수락 미기록 → 정착 ① 불성립(현행 동작) · 정착 ②·일자 경계는 기존 문서에도 그대로 적용. 미러는 `pendingOrder` 문서를 통째로 왕복(`G-AU3 ⓙ`) — 무변경.
- `docs/ARCHITECTURE.md` §6.2 BO 단락 뒤 — 정착 2종 · 일자 경계 · **수동 정리 절차**(R7 의 3단계) 한 단락.

## 5. 규칙 (결정론)

**R1 취소 수락 기록.** `cancel()` 이 예외 없이 반환 → `if (!po.cancelAcceptedAt) po.cancelAcceptedAt = now ISO`. 예외(ⓐ 포함)·드라이런·`orgNo` 없음 → 기록 안 함.

**R2 정착 판정** `isSettled(po, now)`:
1. `kstYmd(po.submittedAt)` 판독 불가 → `false`.
2. `kstYmd(po.submittedAt) < kstYmd(now)` → `true`(정착 ②).
3. `po.cancelAcceptedAt` 판독 가능 · `po.noRemainingAt` 판독 가능 · `now − cancelAcceptedAt ≥ ZERO_SETTLE_MS(600_000)` → `true`(정착 ①).
4. 그 밖 `false`. ⛔ `cancelRequestedAt` 을 대신 쓰지 마라(실패도 찍힌다 · U5).

**R3 단계 2 확장.** `classifyBalanceDelta` 규칙 순서는 BO 그대로(1 `NO_BASE`/`NO_BALANCE`/`NO_SUMMARY` → 2 `LOCAL_DRIFT` → 3 `INCONSISTENT`) 뒤, `f === 0` 분기에서: `settled === true && C === 0` → `{ kind:'CANCELED_ZERO', filledQty:0, avgFillPrice:null, canceled:true }` · 그 밖은 BO 그대로(`OPEN`/`NOT_SEEN`). `fallbackCheck` 는 `CANCELED_ZERO` 도 확정으로 반환(`by: 'balance-delta'` · ⛔ `confirmedBy` 새 값 금지 — §4.4 열거 유지).

**R4 점검 카운트 일자 경계.** `effCount(po, now) = kstYmd(po.checkedAt) === kstYmd(now) ? (po.checkCount ?? 0) : 0`. `fallbackDue` 의 상한·간격 판정과 `fallbackCheck` 의 증가(`po.checkCount = effCount + 1`)가 이 값을 쓴다. `checkedAt` 부재는 기존대로 즉시 점검.

**R5 정착 ② 의 `noRemaining`.** `fallbackCheck` 에서 `noRemaining = !!po.noRemainingAt || 정착②`. 단계 1·2 모두 이 값을 받는다(전일 주문의 `O===Q && C===0` → 단계 1 `CANCELED_ZERO` · `0<f<Q && f===C` → `FILLED_CLOSED` 도 성립). 미확정(`unconfirmed`) 격리 매수도 같은 경로를 탄다(취소 불가라 정착 ① 은 없고 ② 만).

**R6 격리 알림 보류.** BO R6 의 첫 격리 알림 조건에 추가: `!(po.cancelAcceptedAt && now − cancelAcceptedAt < ZERO_SETTLE_MS && r.reason ∈ {'OPEN','NOT_SEEN'})`. 보류 중에는 `isolatedAlertedAt` 를 찍지 않는다 → 600초 뒤 미확정이면 다음 점검에서 1회. `isolatedGaveUp` 조건은 `effCount` 기준 12 도달(하루 1회).

**R7 알림 문구**(`isolatedPendingMessage` · 평문 · `parse_mode` 금지 · 4096자 규칙 유지):
- 기존 `- 체결됐으면 데몬 재기동 전 pendingOrder 정리.` 삭제(틀린 안내 — 재기동은 pending 을 정리하지 않는다).
- 공통 추가: `이 주문이 남아 있는 동안 이 PC 의 포지션 동기화가 멈춥니다.`
- `gaveUp` 일 때: `오늘 자동 재점검을 멈췄습니다 — 다음 거래일 데몬 기동 직후 다시 결론을 시도합니다.` + `그래도 남으면 수동 정리: ARCHITECTURE §6.2 "격리 해제".`
- §6.2 "격리 해제" 절차(문서에만): ① HTS 로 체결·보유 확인 ② 데몬 종료 뒤 `positions.json` 에서 그 종목 문서를 실보유대로 고치거나(미보유면 삭제) ③ 원격 `positions` 의 그 행 삭제 → `sync-state --sync`(원격 문서의 `pendingOrder` 가 R3-8 을 다시 건다).

## 6. 불변식

- 포지션 수량·평단은 KIS 값으로만 바뀐다 — 0주 확정의 근거는 `C === 0 && H === B`, 시간은 신뢰 조건일 뿐이다.
- `H ≠ B`(잔고가 움직였음)이면 어떤 정착 조건에서도 0주로 닫지 않는다.
- 정착 ① 은 **우리 취소의 수락**이 문서에 있을 때만 — ⓐ 단독·`cancelRequestedAt` 은 증거가 아니다.
- BO 불변식 전부 유지: 시간 상한으로 가드 해제 금지 · 같은 날 정착 전 `f === 0` 은 닫지 않음 · `classifyCcldSummary` 의 `O === Q` 보호 무변경.
- §6.1 · 보유 루프 pending 스킵 · `dailyLossExitSignals` pending 제외 · 손절선 하향 금지 · 매도 상한 `hldg_qty` 무변경.
- R3-8 무변경.

## 7. 토큰 영향

LLM **+0회/일** (전부 룰). KIS: §3.7.

## 8. 선행 실측

- ✅ T0 (2026-10-06 · 오케스트레이터) — U1·U2.
- **T1 (착수 시 · 읽기 전용 · 수 분):** `state/trades.jsonl` 의 `confirmedBy` 행(2026-09-30 이후)에서 주문 제출 → `FILL_CONFIRMED` 경과를 뽑아 **요약·잔고 반영 지연의 상한**을 잰다. 첫 점검(60초)에서 닫힌 행이 있으면 600초는 그 10배 여유다. 600초에 근접하는 지연이 보이면 **구현을 멈추고** 기획자에게 되돌린다(`ZERO_SETTLE_MS` 재판정).
- **확인 필요(미측정 · 수용):** 취소 수락 후 거래소 거부(체결 경합)의 모의 응답 형태. 이 스펙은 그 형태에 의존하지 않는다(§3.1 ⚠️) — 사후 탐지는 U9.

## 9. 게이트 `G-BU*` (값 단언 + 소스 grep · 역주입은 exit code)

| 게이트 | 단언 | 역주입 |
|--------|------|--------|
| `G-BU1` 단계 2 정착 | 매수 `B0,H0,Q28,C0,localPre0,settled:true` → `CANCELED_ZERO` 0 · 같은 값 `settled:false`+ⓐ → `OPEN/NOT_SEEN`(BO 유지) · `settled:true,C=5,H=0` → 닫지 않음 · `settled:true,H=28` → `FILLED`(C=28·A>0) / `INCONSISTENT`(C=0) · `settled:true,localPre≠B` → `LOCAL_DRIFT` | `C === 0` 제거 · `settled` 조건 제거 (각각) |
| `G-BU2` 정착 판정 | 같은 날 수락+ⓐ+599초 → false · 600초 → true · `cancelRequestedAt` 만 + ⓐ + 1000초 → false · 수락만(ⓐ 없음) → false · 전일 주문(필드 전무) → true · `submittedAt` 판독 불가 → false | 3번에 `cancelRequestedAt` 대체 · 600초 상수 제거 |
| `G-BU3` 사고 재현 | `STOCK_ROOT` 임시 · executions `[]` · 매수 28@41900 · `baseQty 0` · `cancelAcceptedAt` +101초 · `noRemainingAt` +199초 · 요약 `{0,0,0}` · 잔고 행 없음 → +700초 사이클: pending 유지 · `FILL_CONFIRMED` 0 · `isolated` 0(R6 보류) / +800초 사이클: 포지션 제거 · `FILL_CONFIRMED filledQty 0 · confirmedBy 'balance-delta'` · `fills` `{buy,0,baseQty 0}` | R3 의 정착 분기 제거 |
| `G-BU4` 경합 방어 | G-BU3 과 같되 +800초 요약 `{28,28,1173200}` → `FILLED` 28 · 요약 `{0,0,0}` + 잔고 `H 28` → **pending 유지**(`INCONSISTENT`) | `f === 0` 조건 제거(정착이면 무조건 0주) |
| `G-BU5` 매도 대칭 | 매도 50 · `B50,H50` · 수락+ⓐ+600초 · 요약 `{0,0,0}` → pending 제거 · qty 50 유지 · `realizedPnl` 0 기여 | 매도 분기 배제 추가 |
| `G-BU6` 일자 경계 | 전일 제출 · `checkCount 12` · `checkedAt` 전일 → 오늘 점검 발생 · 매수 `B0,H0,C0` → 제거 / `B0,H28` + 요약 `{56,28,1173200}`(O>Q 혼합 · 단계 1 `UNKNOWN`) → `FILLED` avg 41900 · `confirmedBy 'balance-delta'` / 미확정 격리 매수 동일 · **같은 날** `checkCount 12` → 조회 0(BO `G-BO6` 유지) | `effCount` 를 `checkCount` 로 되돌림 |
| `G-BU7` 취소 수락 배선 | 소스: `cancelStalePendings` 에서 `await cancel(` 과 그 `catch` 사이에 `cancelAcceptedAt` 1건 · `catch` 블록과 공통 꼬리(`cancelAttempts = ` 줄 주변)에 0건 · 함수 경계는 **진짜 줄바꿈** | 대입을 공통 꼬리로 이동 |
| `G-BU8` 문구 | `isolatedPendingMessage({gaveUp:true,...})` 에 *"다음 거래일"* · *"동기화가 멈춥니다"* 포함 · *"데몬 재기동 전 pendingOrder 정리"* 0건 · `parse_mode` 무관(평문) | 옛 문구 복원 |

- 기존 `G-BO1~11` 전부 무변경 통과(특히 `G-BO1` `O=0,C=0,A=0`+ⓐ → `UNKNOWN` · `G-BO6` 같은 날 12회 뒤 조회 0 · 181초 pending 유지).
- `G-BU3~6` 은 `await check(...)`. 픽스처는 CRLF 없이(메모리: autocrlf 함정).

## 10. 배정

| 작업 | 담당 |
|------|------|
| T1 실측 · 엔진(`daemon`·`executor`)·템플릿·ARCHITECTURE §6.2·게이트 `G-BU1~8` | `trading-engineer` |
| `NO_REMAINING_MSG_CDS` `40330000`(별도 커밋 · 모의 관측 주석) | `trading-engineer` |
| 리뷰(`order:` `stoploss:` `guess:` `idem:` `ratelimit:` `money:` 전 등급) | `code-reviewer` |
| 커밋 | `git-release-manager`(사용자 요청 시) |

## 11. 검증 방법 · 종결 조건

- `node scripts/test-gate.mjs` 전체 초록 + `G-BU1~8` 역주입 각 exit ≠ 0.
- `node engine/daemon.mjs --dry-run` → 체결 반영 로그 무변경 · 요약·잔고 조회 0(BO R11 · 드라이런은 R3 불성립).
- **실물:** 커밋 뒤 미체결 취소된 지정가가 생긴 모의 거래일 1일 — 로그에 격리 알림 없이 약 13분 내 `FILL_CONFIRMED filledQty 0 · confirmedBy balance-delta` · 그날 장후 `sync-state` 가 R3-8 없이 통과. 그 뒤 BO·BU 함께 아카이브.
  - **2026-10-26 실물 (mini_pc · `000100` 지정가 84,300 × 11 · 주문 `0000005060`):** ✅ 09:04:03 주문 → 09:05:37 취소 요청 수락 → 09:07:09 재취소에 *"취소할 잔량 없음"*(`40330000` · ⓐ) → **09:17:40 `FILL_CONFIRMED filledQty 0 · confirmedBy balance-delta`**(주문 후 13분 37초 · 수락 + 600초 정착 뒤 첫 점검) · 격리·미확정 로그 0건 · 텔레그램 격리 알림 0건. 독립 증거: 같은 날 재주문 `0000012146` 이 요약 `O=Q=C=11` 로 확정 = 그날 매수 체결 합계 11 = 첫 주문 체결 0. ✅ **그날 장후 `sync-state` R3-8 없이 통과**(장후 자동 패스 `trigger:auto` 15:50:09~15:52:30 KST · `settle ok · rollover ok · core ok · sync ok` · sync `code=0` · `SYNC_DONE — 원격→로컬 0 · 로컬→원격 1`(000100 `holding_days` 로컬 1 · 원격 0 = 재배치 결과) · sync 로그 전문에 `미체결 주문이 있다 … (R3-8)` 0건 · `conflicts: []`). → **실물 통과 · BO 와 함께 아카이브.**
- ⚠️ 두 PC 같은 날 배포(옛 빌드는 `cancelAcceptedAt` 을 안 찍어 정착 ① 이 없다 — 정착 ② 로 다음 날 닫힌다 · 안전 측).

## 12. 범위 밖

- `getExecutions` 연속조회 = `BQ` · 평단 가중 = `BL` · 미확정 매도 만료 재설계(BO §12).
- R3-8 완화 · 사람용 해제 CLI · `rollover-lines` pending 제외 · pending 종목 시세 폴링 억제.

## 13. 사용자 판정

> ✅ **사용자 판정 (2026-10-06): Q1 수용 · Q2 수용 · Q3 적용(매도 대칭) · Q4 수용.** 아래 원문은 질문 기록으로 남긴다.

- **Q1.** 같은 날 0주 확정을 **우리 취소 수락 + ⓐ + 수락 후 10분 시점 요약 `C=0` · 잔고 불변**으로 인정한다. 잔여 위험은 "취소 경합으로 실제 체결 + 요약·잔고 두 원천이 10분 넘게 동시 지연" 이고, 그때 매수는 다음 기동까지 실보유 무감시(기동 대조가 `untracked` 로 알림), 매도는 유령 수량(기동 대조 `phantom`)이 된다. 수용하는가? (대안: 같은 날은 닫지 않고 정착 ②(다음 날)만 — 사고 유형이 매번 장후 동기화를 막고 하루 슬롯·기준 자산을 부풀린다)
- **Q2.** 정착 대기(수락 후 10분) 동안 **180초 격리 알림을 보류**한다 — 경합 잔여 위험의 경우 알림이 최대 약 10분 늦어진다. 수용하는가? (대안: 보류 없음 — 미체결 취소마다 거짓 *"손절 감시 꺼짐"* 알림 1건)
- **Q3.** **매도에도 같은 규칙**을 적용한다(§3.2 — 지금은 포기된 매도 pending 이 실보유를 무감시로 남긴다). 수용하는가?
- **Q4.** 포기된 격리는 **다음 거래일 첫 점검에서 자동 결론**(0주·체결 모두)하고, 결론나지 않으면 하루 1건 알림 + 수동 정리이며, **R3-8 은 그대로** 둔다(그 사이 08:30 동기화 1회가 막힌다). 수용하는가?

---
*투자 자문 아님 · 모의투자 성과는 실거래를 보장하지 않는다.*
