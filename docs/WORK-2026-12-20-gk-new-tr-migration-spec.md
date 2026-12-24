# 스펙: 후보 GK — KIS 주문·취소·체결조회 TR 을 신 TR 로 이관

> 상태: ✅ **구현·리뷰(차단 0)·실물 확인 1 통과·커밋 2026-12-22** · ✅ mini_pc 배포 2026-12-22(`5a7d50f`) · ⏳ **실물 확인 2(첫 주문일 — L0 의 L-4 가 겸한다) 남음 — 그때 아카이브** · 스펙 1회차 2026-12-20 · 사용자 지시 *"GK 진행"*(2026-12-20) · 등록: [백로그 후보 GK](WORK-NEXT-backlog.md)
> 선행: `BO`(체결 확정 대체 경로 · [아카이브](archive/WORK-2026-09-30-bo-fill-confirm-fallback.md)) · `BQ`(연속조회 · [아카이브](archive/WORK-2026-10-09-bq-executions-pagination.md)) · `BU` · `GJ`(토큰 무효 처리 · 이번 변경과 같은 파일)

## 1. 목적

주문(매수·매도)·취소·일별 체결조회의 `tr_id` 를 KIS 공식 문서가 요구하는 신 TR 로 바꾼다 — **구 TR 이 예고 없이 막히는 날의 주문·손절 전멸을 없애고, 이 모의 계좌에서 죽어 있던 체결 상세 행(`output1`) 경로를 되살린다.**

## 2. 사실 (실측 · 공식 문서 · 코드)

| # | 사실 | 출처 |
|---|------|------|
| F1 | 공식 문서 `tr_id` 설명란: *"구TR은 사전고지 없이 막힐 수 있으므로 반드시 신TR로 변경이용"* — 매수 `V/TTTC0802U→V/TTTC0012U` · 매도 `0801U→0011U` · 정정취소 `0803U→0013U` · 일별주문체결조회(3개월 이내) `V/TTTC8001R→V/TTTC0081R` | KIS Developers 2026-12-20 열람 |
| F2 | 공식 예제(`open-trading-api/examples_llm`): `order_cash` 는 신 TR + `EXCG_ID_DVSN_CD` 를 **필수 검증**(예 `KRX`) · `order_rvsecncl` 도 `EXCG_ID_DVSN_CD` 필수(`KRX`/`NXT`/`SOR`) · `inquire_daily_ccld` 는 신 TR + `EXCG_ID_DVSN_CD` **선택**(값 `KRX/NXT/SOR/ALL` · 예제 기본 `KRX` · `None` 이면 미전송) · `output2` 는 **객체**로 다룬다 · 1회 최대 모의 15·실전 100 | 2026-12-20 열람(raw GitHub) |
| F3 | API 문서: 주문 바디 `EXCG_ID_DVSN_CD` 미입력 = KRX · **모의는 KRX 만** | 같은 문서 |
| F4 | **체결조회 — 구 TR 이 상세 행을 안 준다.** 같은 파라미터(`inquireDailyCcld` 와 동일)로 2026-12-09: 구 `VTTC8001R` → `70070000` · `output1` 0행 / 신 `VTTC0081R` → `20310000` · **14행**(odno·orgn_odno·cncl_yn·tot_ccld_qty·avg_prvs·rmn_qty·ord_tmd·ord_dvsn_cd·excg_id_dvsn_cd=KRX). 9~11월 월 단위: 구 전부 0행 / 신 1·15(`tr_cont F`)·15(`F`) | 2026-12-20 home_pc 실측(일요일 · 데몬 pid 0) |
| F5 | 신 TR `output1` 필드 36개(아래 §4.1 표의 원천). `output2` 는 **이번 실측에서 비교 불가**(프로브가 객체/배열 첫 원소로만 읽어 키가 안 잡혔다) | 같은 실측 |
| F6 | 주문·취소 TR 인식: 일요일 체결 불가가로 구·신 매수·매도 4종 전부 `40100000 모의투자 영업일이 아닙니다` · 취소 구·신 둘 다 `40320000 원주문번호가 존재하지 않습니다` · 없는 TR 대조(`VTTC9999U`)는 HTTP 500 `IGW00009` → **신 TR 은 모의에서 인식된다.** 접수 성공 응답 `output`(ODNO·KRX_FWDG_ORD_ORGNO·ORD_TMD) 동일성은 **미실측**(거래일 장중 필요) | 같은 실측 |
| F7 | TR 리터럴 위치: `engine/kis/order.mjs:45-49`(`TR_ID` 표 · 매수·매도·취소) · `engine/kis/balance.mjs:265`(체결조회 · 상세·요약 공용 `inquireDailyCcld`) · 같은 파일 `:5` 머리 주석 · `scripts/analysis/nxt-probe.mjs:176·188`(분석 도구) · `docs/ARCHITECTURE.md:556-560`. **`test-gate` 에 TR 문자열을 잠그는 게이트 0건**(grep) | 코드 |
| F8 | `getExecutions`·`getExecutionSummary` 의 호출자는 `engine/executor.mjs` 뿐(`sync-state`·`settle-day` 0건) | grep |
| F9 | 코드는 이미 "결함 지속" 을 전제로 쓰여 있다 — `executor.mjs:819-820` BU 주석 *"이 계좌는 output1 결함이 지속이라"* · BQ 상태 헤더 *"모의 계좌는 체결 상세 행이 지속 0건"*(2026-10-14 사용자 판정으로 BQ 실물 확인을 live 로 이관) | 코드·아카이브 |

**해석(가설 · 이 스펙의 긴급도 근거).** BO(2026-09-30)의 `output1` 공백은 일시 현상이 아니라 **구 TR 이 이 모의 계좌에 상세 행을 주지 않는 지속 상태**일 가능성이 높다(F4·F9). 그렇다면 현행 데몬의 체결 확정은 **매 주문 BO 대체 확정**(요약 → 잔고 증분)에 기대고 있고, 그 대가는 ① 주문마다 첫 점검까지 **≥60초 pending = 그 종목 손절 판정 정지**(§6.2 가드) ② 미확정(타임아웃) 주문의 orderId 회수(`executor.mjs:572-607`)가 **영구 불발** ③ BQ 연속조회가 구조적으로 미동작이다. §8 T0-b 로 확인한다.

## 3. 판정

### 3.1 바꾸는 것 — TR 리터럴 4쌍 + 주문 바디 1필드

| API | 현행 | 신(모의 / 실전) |
|---|---|---|
| 매수 `order-cash` | `VTTC0802U`/`TTTC0802U` | `VTTC0012U` / `TTTC0012U` |
| 매도 `order-cash` | `VTTC0801U`/`TTTC0801U` | `VTTC0011U` / `TTTC0011U` |
| 취소 `order-rvsecncl` | `VTTC0803U`/`TTTC0803U` | `VTTC0013U` / `TTTC0013U` |
| 일별 체결조회 `inquire-daily-ccld` | `VTTC8001R`/`TTTC8001R` | `VTTC0081R` / `TTTC0081R` |

- 경로(URL)·나머지 요청 필드·응답 판독 코드는 **무변경**(§4 대조가 통과하는 한).
- **3개월 이전 TR(`CTSC9215R`·`VTSC9215R`)은 만들지 않는다** — 우리 조회일은 언제나 오늘(`getExecutions`) 또는 pending 제출일(`getExecutionSummary` · 최대 수십 분 전)이다(YAGNI).

### 3.2 구 TR 폴백 — **만들지 않는다**

- **주문·취소:** 신 TR 실패 시 구 TR 로 재전송하면 **같은 주문이 두 번 나갈 수 있다**(타임아웃·5xx 는 접수 여부 불명). `order.mjs` 의 *"재시도하지 않는다 · §6.2"* 와 GJ 의 *"⛔ 주문 POST 재전송 금지"* 와 같은 결이다. ⛔ 금지.
- **체결조회(GET · 멱등):** 폴백이 기술적으로 안전하긴 하나 ① 구 TR 은 이 계좌에서 상세 행 0 이라 폴백해서 얻는 것이 없고 ② 실패는 이미 기존 경로(다음 tick 재시도 · BO 대체 확정 · 격리)가 받는다 ③ 두 TR 공존은 TR 표 두 벌이다. ⛔ 만들지 않는다.
- **되돌림 경로 = 커밋 revert**(별도 커밋 · 두 PC 재배포). 런타임 스위치·환경변수는 만들지 않는다(요청되지 않은 설정 플래그).

### 3.3 `EXCG_ID_DVSN_CD`

| 요청 | 판정 | 근거 |
|---|---|---|
| 매수·매도 바디 | **`'KRX'` 명시** | 공식 예제가 필수로 검증한다(F2) · 미입력 기본값 의존보다 명시가 안전 · 모의는 KRX 만(F3) · `FX` 와 같은 축(거래소 = KRX 고정) |
| 취소 바디 | **`'KRX'` 명시** | 공식 예제 필수(F2) · 원주문과 같은 거래소 |
| 체결조회 쿼리 | **넣지 않는다(현행 파라미터 그대로)** | F4 의 14행은 **이 파라미터 없이** 얻은 실측값이다 · 넣을 때의 `KRX` 와 `ALL` 의미 차이·서버 기본값은 미실측(**확인 필요** · Q3) · 우리 주문은 전부 KRX 라 넣어도 결과 차이가 없어야 하지만 실측 없이 바꿀 이유가 없다 |

⛔ 값 상수를 설정·환경변수로 빼지 마라(`NXT`·`SOR` 주문은 이 스펙 범위 밖 · 넓히는 것은 별도 스펙).

### 3.4 이관 뒤 바뀌는 동작 — BO 경로는 **유지**(⛔ 지우지 마라)

상세 행이 돌아오면 `resolvePendingOrders` 의 **정상 경로가 다시 산다.** 판정 로직은 한 줄도 바꾸지 않는다 — 입력(`output1`)이 비어 있던 것이 채워질 뿐이다.

| # | 동작 | 현행(구 TR · 가설) | 이관 뒤 | 판단 |
|---|------|-------------------|---------|------|
| B1 | 체결 확정 경로 | BO 대체 확정(`confirmedBy: 'ccld-summary'`/`'balance-delta'`) | 상세 행(`fillOf`) · **`confirmedBy` 없음** | 의도된 복귀 |
| B2 | 확정 시점 | 제출 후 ≥60초(BO R4) | 다음 resolve(pending 있으면 30초 주기) — 체결이 행에 반영되는 즉시 | 무감시 시간 단축(손절 측 이득) |
| B3 | 미확정(타임아웃) orderId 회수 | 불발(행 없음) → 180초 만료 → BO §3.4 | `executor.mjs:572-607` 매칭이 작동(ticker·side·`ord_qty`·`ord_unpr`·`ord_dt`+`ord_tmd` ±60초) → `status:'sent'`·**`orgNo: null`** | 기존 설계 복귀. `orgNo` 없으면 `cancelStalePendings` 가 취소 대신 알림으로 승격(기존 동작) |
| B4 | 주문당 KIS 호출 | 요약 ≥1 + (UNKNOWN 이면) 잔고 1 | 요약·잔고 **0**(`hasRow` true → R3 불성립) | 감소 |
| B5 | BQ 연속조회 | 구조적 미동작(행 0) | **처음으로 실동작** — 그날 행 >15 이면 페이지 2~5 | BQ Q1 승인 범위 안(§6) |
| B6 | BU 정착 대기(`ZERO_SETTLE_MS`) | 미체결 취소마다 발동 | 취소 행이 보이면 R3 불성립 → 도달 드묾 | 유지(행이 늦는 날의 안전망) |
| B7 | 격리 알림(BO R6) | 행 없는 pending 의 180초 알림 | 행이 오는 한 도달 드묾 | 유지 |

**이중 처리 없음 — 근거(구현자가 재확인한다).**
- 한 사이클 안: 대체 확정은 `!hasRow(po.orderId)` 일 때만 돈다(`executor.mjs:810`) → 상세 행 경로와 **배타적**이다.
- 사이클 사이: 어느 경로든 확정되면 `pendingOrder` 가 제거된다 → 다음 사이클에 행이 나타나도 대상이 없다. `fills`(E-6 원장)는 확정 1회에만 실린다.
- 남는 비대칭 1건: 사이클 N 에 행이 없어 대체 확정이 **부분 수량**으로 닫고(`FILLED_CLOSED`), 사이클 N+1 에 행이 더 큰 수량을 보여도 반영되지 않는다 — **현행과 동일**(이관이 만든 경로가 아니다 · BO 규칙 5 가 `noRemaining` + 요약 일치를 요구해 실발생은 잔량 없음이 확인된 경우뿐).

**새로 드러나는 잔여 위험(관측만 · 이번 범위 밖).** 행이 있는데 `tot_ccld_qty = 0` · `cncl_yn ≠ Y` 로 남는 주문(예: 접수 뒤 거부 `rjct_qty > 0`)은 `hasRow` true 라 대체 확정에도 안 가고 **시간 상한 없이 pending**(BO F4)이다. 지정가는 90초 취소 경로가 닫고, 시장가는 취소 대상이 아니다. 이것은 **`live`(구 `TTTC8001R` 이 행을 주는 계좌)에서 원래부터 있던 경로**이고 모의가 그 상태로 돌아갈 뿐이다. 실측으로 `rjct_qty>0` 행이 관측되면 별도 후보로 연다(Q4).

## 4. 응답 대조 — executor·BO·BQ 가 읽는 필드

### 4.1 `output1`(상세 행 · `balance.mjs::toExecution`)

| 우리 필드 | KIS 키 | 신 TR(F5 · 36개 중) | 소비자 |
|---|---|---|---|
| `orderDate` | `ord_dt` | ✅ | B3 매칭 |
| `orderId` | `odno` | ✅ | `byOrderId`·`hasRow`·BQ 고아 판정 |
| `orgOrderId` | `orgn_odno` | ✅ | `canceledByOrigin`·BQ 고아 판정 |
| `ticker` | `pdno` | ✅ | B3 |
| `name` | `prdt_name` | ✅ | 표시 |
| `side` | `sll_buy_dvsn_cd`(`'02'`=매수) | ✅ | B3 |
| `ordType` | `ord_dvsn_name` | ✅ | 표시 |
| `orderQty` | `ord_qty` | ✅ | B3 |
| `orderPrice` | `ord_unpr` | ✅ | B3(지정가) |
| `filledQty` | `tot_ccld_qty` | ✅ | `fillOf`(누적 max) |
| `avgFillPrice` | `avg_prvs` | ✅ | 실현손익·평단 |
| `filledAmount` | `tot_ccld_amt` | ✅ | — |
| `orderTime` | `ord_tmd` | ✅ | B3 |
| `canceled` | `cncl_yn === 'Y'` | ✅ | `fillOf`·`canceledByOrigin` |

→ **키 이름은 전부 존재한다.** 남은 확인(T0-a): ⓐ 취소가 **별도 odno 행 + `orgn_odno` = 원주문 + `cncl_yn 'Y'`** 로 오는가(현행 설계 가정 · BQ P3) ⓑ 원주문 행의 `cncl_yn`·`rmn_qty`·`cncl_cfrm_qty` 값 ⓒ odno 당 1행인가 ⓓ `ord_tmd` 가 6자리 `HHMMSS` 인가 ⓔ `sll_buy_dvsn_cd` 가 `'01'`/`'02'` 인가. 하나라도 어긋나면 **구현 전에 멈추고 기획자에게 되돌린다**(판정 로직이 바뀌는 문제다).

### 4.2 `output2`(요약 · `parseCcldSummary` · BO 단계 1)

| 키 | 소비 | 신 TR |
|---|---|---|
| `tot_ord_qty` | `O` | **미실측** |
| `tot_ccld_qty` | `C` | **미실측** |
| `tot_ccld_amt` | `A` | **미실측** |
| (`pchs_avg_pric`) | 참고(파서 미사용) | 미실측 |
| 형태 | 배열이면 `[0]` · 객체면 그대로 | 공식 예제는 **객체**(F2) — 파서가 이미 둘 다 받는다 |

→ **T0-a 가 선결이다.** 세 키가 없거나 이름이 다르면 `parseCcldSummary` 가 throw → BO 단계 1 전멸 → 행이 늦는 날 전부 격리로 간다. 그 경우 이 스펙은 **구현 전에 2회차**로 돌아온다(파서 키 매핑 결정 필요 · ⛔ 구현자가 키를 추측해 바꾸지 마라). 덧붙여 BQ D3 의 미결(*"`output2` 가 전 페이지 합계인지"*)도 T0-a 에서 월 단위(11월 · `tr_cont F`) 1·2페이지 `output2` 를 비교해 기록한다(판정 무변경 · 기록만).

## 5. 변경 대상

- `engine/kis/order.mjs` — `TR_ID` 표 6값 교체(§3.1) · `placeOrder` 바디·`cancel` 바디에 `EXCG_ID_DVSN_CD: 'KRX'` 1필드씩.
- `engine/kis/balance.mjs` — `:265` 체결조회 TR 교체 · `:5` 머리 주석 TR 표기 갱신. 파라미터 무변경.
- `engine/executor.mjs` — **주석만**: `:819-820` *"이 계좌는 output1 결함이 지속이라"* → 구 TR 원인(가설)·GK 이관 사실로 고친다(판정 코드 0줄).
- `scripts/analysis/nxt-probe.mjs` — `:176`·`:188` TR 리터럴 2개를 신 TR 로(구 TR 이 막히면 분석 도구도 죽는다 · 2줄 · 동작 무변경).
- `scripts/test-gate.mjs` — `G-GK1~4`(§10).
- `docs/ARCHITECTURE.md` §5.2 표 4행(`:556-558`·`:560`) 교체 + 표 아래 1문장: *"구 TR(`0802U`·`0801U`·`0803U`·`8001R`)은 공식 문서상 사전고지 없이 막힐 수 있어 2026-12 GK 로 이관했다 · 구 TR 폴백 없음 · 주문·취소 바디 `EXCG_ID_DVSN_CD='KRX'`"*.
- `docs/WORK-NEXT-backlog.md` — 종결 시 GK 행 상태 · **"`live` 전환 스펙의 소액 실측 목록"** 에 *"실전 `TTTC0081R` 상세 행·`output2` 키"* 1줄(구 `TTTC8001R` 표기가 있으면 신 TR 로).
- `state/` 스키마 **무변경 · 마이그레이션 불필요** — 이미 저장된 `pendingOrder`(`orderId`·`orgNo`)는 TR 과 무관한 KIS 주문번호라 신 TR 취소·조회에 그대로 쓰인다(F6 의 취소 `40320000` 이 *"원주문번호"* 를 판정한다는 것 = 같은 주문번호 체계). 배포 시점에 pending 이 남아 있으면 **장후·장전 배포**(§9)로 피한다.
- GUI 소스 무변경(`gui/main` 은 KIS 무접촉 · P 종결).
- **미확정 매칭에서 취소 행 제외 1줄 (리뷰 권고 반영 · 2026-12-20 사용자 지시).** `engine/executor.mjs` 1단계 미확정 매칭(`executions.find`) 맨 앞에 `if (e.canceled) return false`. 신 TR 은 취소를 같은 종목·같은 `ord_qty`·`ord_unpr 0` 의 별도 odno 행으로 준다(T0-a) — 시장가 미확정은 가격 검사를 생략하므로 ±60초 안의 그 행에 매칭되면 `orderId` 가 취소 행 번호가 되고 `fillOf` 가 체결 0·취소로 거짓 종료한다(구 TR 은 행 0 이라 도달 불가 · 이관이 처음 연다). ⛔ `!e.orgOrderId` 로 쓰지 않는다 — 원주문 행의 `orgn_odno` 도 `'0000000000'`(truthy)라 원주문까지 걸러진다. 게이트 `G-GK4` ④: 시장가 미확정 매도 + 취소 행만 → 매칭 0 · `unconfirmed` 유지 / 대조 원주문 행(`cncl_yn N` · `orgn_odno '0000000000'`) → 매칭. 역주입 = 그 1줄 삭제 → exit 1.

## 6. 규칙 (결정론)

1. `TR_ID = { buy: { paper: 'VTTC0012U', live: 'TTTC0012U' }, sell: { paper: 'VTTC0011U', live: 'TTTC0011U' }, cancel: { paper: 'VTTC0013U', live: 'TTTC0013U' } }`.
2. `inquireDailyCcld` 의 `trId = trading.isPaper ? 'VTTC0081R' : 'TTTC0081R'`. 상세·요약 공용(한 곳).
3. `placeOrder` 바디 = 현행 6필드 + `EXCG_ID_DVSN_CD: 'KRX'`. `cancel` 바디 = 현행 9필드 + `EXCG_ID_DVSN_CD: 'KRX'`. 그 밖 필드(`SLL_TYPE`·`CNDT_PRIC`)는 **넣지 않는다**(공식 예제 선택 · 빈 값 기본).
4. 체결조회 쿼리에 `EXCG_ID_DVSN_CD` 를 넣지 않는다(§3.3).
5. 신 TR 실패의 처리 = 현행 실패 처리 그대로(주문: `msgCd`·`msg1` 예외 · GJ `noteTokenFailure` · `OrderTimeout` / 조회: throw · `transient`). ⛔ 같은 요청을 다른 TR 로 다시 보내는 코드 0줄.
6. `engine/`·`scripts/`(test-gate 자신 제외) 어디에도 구 TR 리터럴이 남지 않는다.

## 7. 불변식

- 주문 POST 는 요청당 정확히 1회 전송(재전송·TR 폴백 없음 · §6.2 · GJ).
- 체결 확정 판정 로직(`fillOf`·`hasRow`·BO 단계 1·2·격리·BU·BQ 고아 제거) **무변경** — 바뀌는 것은 TR 문자열과 바디 1필드뿐.
- BO 대체 확정 경로는 유지된다(행이 늦거나 사라지는 날의 안전망).
- 손절 우선(§6.1)·손절선 하향 금지·매도 상한 `hldg_qty`(E-6)·현금 상한(`classifyCashBlock`) 무접촉.
- 모든 KIS 요청은 limiter 경유 · 타임아웃 유지.
- 거래소는 KRX 고정(NXT·SOR 주문 경로 없음).

## 8. 선행·실물 확인

### T0-a — 구현 착수 전 · 읽기 전용(주말·장후 가능 · KIS 약 3건)
데몬·재배치·편성 pid 0 확인 후 scratchpad 스크립트로(리포 파일 추가 없음) `VTTC0081R` 을 현행 파라미터로:
① `20261209` 하루 → `output1` **원문 전 행**(odno·orgn_odno·cncl_yn·ord_qty·tot_ccld_qty·rmn_qty·cncl_cfrm_qty·rjct_qty·ord_tmd·sll_buy_dvsn_cd)과 **`output2` 원문 전체**(`JSON.stringify` · 배열/객체 형태 그대로) 기록
② `20261101~20261130` 1·2페이지 → 페이지별 `output2` 비교(BQ D3 기록용).
**판정:** §4.1 ⓐ~ⓔ · §4.2 세 키가 모두 성립 → 구현 진행. 하나라도 어긋남 → 기획자에게 되돌림(2회차).

**T0-a 결과 (2026-12-20 일 · home_pc · 데몬 pid 0 · KIS 3건 · `VTTC0081R` 현행 파라미터) — ✅ 전부 성립 → 구현 진행.**
- ① `20261209`: `20310000` 조회 완료 · 14행 · `tr_cont E`. 행 = 원주문 7 + 취소 7. **취소 = 별도 odno 행**(`orgn_odno` = 원주문 odno · `cncl_yn 'Y'` · `ord_qty 1` · `ord_unpr 0` · `tot_ccld_qty 0`) · **원주문 행은 `cncl_yn 'N'` 그대로** · `rmn_qty 0` · `cncl_cfrm_qty 1` · `rjct_qty 0` → 원주문의 닫힘은 `orgn_odno` 로 찾는 취소 행(`canceledByOrigin`)이 소유한다(ⓐ ✅ · ⓑ 기록). odno 중복 0(ⓒ ✅) · `ord_tmd` 6자리 `122739` 꼴(ⓓ ✅) · `sll_buy_dvsn_cd '02'`(매수 · ⓔ ✅) · `excg_id_dvsn_cd 'KRX'`. `output2` 원문 = 객체 `{"tot_ord_qty":"0","tot_ccld_qty":"0","tot_ccld_amt":"0","prsm_tlex_smtl":"0","pchs_avg_pric":"0.0000"}` — §4.2 세 키 존재 ✅(체결 0 인 날이라 값 0).
- ② `20261101~20261130`: p1 `20312000` 15행 `tr_cont F` · p2 15행 `tr_cont M` · 페이지 간 odno 중복 0 · 정렬 = 최신 주문일 먼저(p1 11-16→11-06 · p2 11-06…). **`output2` 는 두 페이지가 같은 값**(`tot_ord_qty 172 · tot_ccld_qty 172 · tot_ccld_amt 7,241,975 · prsm_tlex_smtl 8,188 · pchs_avg_pric 42,104.5058`) → **페이지 합계가 아니라 조회 전체 합계**(BQ D3 기록 · 판정 무변경). 참고: 행 `ord_qty` 합(p1 244·p2 62)과 `tot_ord_qty 172` 가 다르다 — `tot_ord_qty` 는 취소·미체결 몫을 빼고 센 값으로 보인다(BO 단계 1 은 종목·방향 필터 요약과 주문 수량을 대조하므로 리뷰에서 그 비교식이 이 의미와 맞는지 본다 · 구 TR 의 같은 필드 의미와 다른지는 구 TR 이 0행이라 대조 불가).

### T0-b — 가설 확인 · mini_pc · KIS 0건(아무 때나)
mini_pc 데이터 루트의 `state/trades.jsonl` 에서 `event === 'FILL_CONFIRMED'` 행을 `dryRun` 제외로 세어 **`confirmedBy` 유무 분포**(없음 / `ccld-summary` / `balance-delta`)를 BO 커밋일(2026-09-30) 이후로 낸다. 읽기 전용(`readJSONLTolerant` 결 · 파일 무쓰기). **판정:** `confirmedBy` 있음이 거의 전부 → 가설 확인(긴급도 §11 상향 근거) · 없음이 다수 → 구 TR 이 장중엔 행을 줬다는 뜻 → 가설 철회 · 이 스펙은 "예방 이관" 으로만 진행(내용 무변경).

### 실물 확인 1 — 커밋 전 · 거래일 장중 · KIS 약 5건 · 모의 전용
**이관된 리포 코드 자체**(`engine/kis/order.mjs::buy`·`cancel` · `balance.mjs::getExecutions`)를 scratchpad 스크립트에서 import 해 부른다(리포에 새 도구를 만들지 않는다):
1. `buy` — `005930` 1주 지정가 = 전일 종가 ×0.75 `floorToTick`(체결 불가 · nxt-probe 방식) → `orderId`·`orgNo`·`orderTime` **셋 다 비어 있지 않음** 확인(F6 미실측분).
2. `getExecutions({ filled: 'all' })` → 그 `orderId` 행 존재 · `filledQty 0` · `canceled false`.
2-b. (리뷰 권고 · KIS +1) 미체결 지정가가 **살아 있는 동안** `getExecutionSummary({ ticker: '005930', side: 'buy', date })` 1회 → `tot_ord_qty`·`tot_ccld_qty` 기록. **`0` 이면** BO 단계 1 `NOT_ACCEPTED`(O===0&&C===0) 거짓 거부가 실재(미확정 매수 180초 만료 시 살아 있는 주문의 포지션 제거) → 별도 후보로 연다(GK 범위 밖 · 기존 결함). **`1`(=Q) 이면** 그 경로 불성립 · 거짓 `FILLED`(같은 날·종목·방향·Q 앞 주문 체결) 만 남는다.
3. `cancel({ ticker, orderId, orgNo })` → 성공.
4. `getExecutions` 재조회 → 취소 표현(§4.1 ⓐ) 확인 · `executor` 의 `canceledByOrigin`/`cncl_yn` 중 어느 쪽으로 닫히는지 기록.
5. 실패·타임아웃이면 **HTS/MTS 에서 직접 취소**하고 결과를 기록(원장 밖 주문이다 · `state/` 무접촉).
- **시간 조율:** mini_pc 운영 데몬과 **같은 앱키**다. 기본안 = **보유 0 인 거래일에 mini_pc 데몬을 1~2분 STOP → 실행 → GUI 수동 START**(Q2). ⛔ 보유가 있는 날 STOP 하지 않는다(무감시).

**실물 확인 1 결과 (2026-12-22 화 11:51 KST · home_pc · 모의 · KIS 7건 · 이 PC 데몬 pid 0 · mini_pc 하트비트 `running:false`(마지막 12-15) · 원격·로컬 보유 0) — ✅ 통과.**
- 1 `buy` → 신 TR `VTTC0012U` · `005930` 1주 139,200(전일 종가 185,600 ×0.75) · `orderId 0000021847` · `orgNo` 있음 · `orderTime 115103` — 셋 다 비어 있지 않음 ✅(F6 실측).
- 2 `getExecutions({ filled: 'all' })` → 1행 · 그 주문 `filledQty 0` · `canceled false` ✅ — **이 계좌에서 0행이던 상세 행 경로가 신 TR 로 살아났다**(F9 의 "결함 지속" 전제가 구 TR 몫이었다).
- 2-b 살아 있는 미체결 중 `getExecutionSummary` → `ordQty 1 · ccldQty 0 · ccldAmt 0` → **`tot_ord_qty` = Q** — BO 단계 1 `NOT_ACCEPTED` 거짓 거부 경로 **불성립**(별도 후보 열지 않음) · 남는 위험은 거짓 `FILLED`(같은 날·종목·방향 앞 주문 체결) 쪽뿐(기존 · GK 범위 밖).
- 3 `cancel` → 성공(`orgNo 00950`).
- 4 재조회 → 원주문 행 `canceled false` 그대로 + **별도 취소 행**(`orderId 0000021854` · `orgOrderId 0000021847` · `orderPrice 0` · `canceled true`) — T0-a 와 같은 표현 · 닫힘은 `canceledByOrigin`(취소 행) 쪽 ✅. 4-b 취소 뒤 요약 `ordQty 0`(취소 몫을 뺀 값 — T0-a 참고 관측과 같은 의미).
- 원장 밖 주문 잔존 0(취소 확인) · `state/` 무접촉. 게이트: 1차 1169 ✅ + `G-AZ4 ⓑ` 1건 ❌(명령 큐 · GK 무관) → 재실행 **1170 전부 ✅**(간헐 실패 · 기록만) · `build:main`·`build:renderer` 통과.

### 실물 확인 2 — 배포 뒤 첫 데몬 운영일 · KIS 0 추가
그날 `trades.jsonl` 의 `FILL_CONFIRMED` 이 **`confirmedBy` 없이**(상세 행 경로) 기록되는지 · 주문 실패 로그에 신 TR 거부(`msg_cd`)가 없는지 · pending 이 30~60초 안에 닫히는지 관측. 주문이 없던 날은 다음 주문일로 넘긴다.

**종결 = 리뷰 차단 0 · 게이트 초록 · 실물 확인 1·2 통과 · 커밋 → 아카이브.**

## 9. 배포

- **두 PC 같은 날 갱신**(`BB`·`BT` 결) — 한 PC 만 신 TR 이면 실해는 없지만(같은 계좌 · 주문번호 체계 공유) 구 TR 차단일에 옛 빌드 PC 가 주문 전멸이다.
- **엔진 코드가 설치본 `resources/` 에 번들된다 → 설치본 패키지 재생성·재설치 필요**(GUI 소스 변경은 0 이지만 데몬이 그 사본으로 돈다). 매 세션 규약대로 `build:renderer`·`build:main` 통과 확인.
- 배포 시각: **장후(15:50 장후 패스 뒤) 또는 08:55 전** — pending 이 걸린 채 교체하지 않는다.

## 10. 게이트 `G-GK*` (소스 grep + 값 단언 · 역주입은 exit code)

| 게이트 | 단언 | 역주입(각각 exit≠0) |
|---|---|---|
| `G-GK1` TR 값 | `fetch` 스텁으로 `buy`·`sell`·`cancel`·`getExecutions`·`getExecutionSummary` 를 paper·live 두 `trading` 으로 호출 → 요청 헤더 `tr_id` 가 §3.1 신 값 8종과 정확히 일치 | `TR_ID.sell.paper` 를 `'VTTC0801U'` 로 · `balance.mjs` 체결 TR 을 `'VTTC8001R'` 로 |
| `G-GK2` 바디 | `buy`·`sell`·`cancel` 바디 `EXCG_ID_DVSN_CD === 'KRX'` · `getExecutions` 쿼리에 `EXCG_ID_DVSN_CD` **없음** | 주문 바디에서 필드 삭제 |
| `G-GK3` 잔재·폴백 0 | `engine/`·`scripts/`(test-gate 제외 · `.gitignore` 판독은 `G-D5 ⓒ` 결) 전 `.mjs` 에서 정규식 `TTC08\d\dU\|TTC8001R` 0건(패턴은 문자열 결합으로 써 자기 매치 방지) · `placeOrder`·`cancel` 본문에 `fetch(` **정확히 1회** | `order.mjs` 에 구 TR 문자열 1개 재삽입 · `placeOrder` 에 두 번째 `fetch` 추가 |
| `G-GK4` 상세 행 경로 | T0-a 원문 행(계좌번호 등 식별값은 더미로 치환)을 `toExecution` 결로 만든 executions 를 `resolvePendingOrders` 에 주입: ① 체결 행(`tot_ccld_qty = Q`) → `FILL_CONFIRMED` 에 `confirmedBy` **없음** · `fetchSummary`·`fetchBalance` 호출 0 ② 취소 행(T0-a 실제 표현) → 체결 0 으로 닫힘 ③ 행 있음·체결 0·미취소 200초 → pending 유지 · 대체 확정 호출 0 | ③ 에서 `hasRow` 를 `() => false` 로 주입 |

- 기존 `G-BO1~11`·`G-BQ1~7`·BU 게이트는 **무수정 초록**이어야 한다(판정 로직 무변경의 증거). 하나라도 고쳐야 하면 멈추고 보고.
- async 는 `await check(...)` · `STOCK_ROOT` 임시 디렉터리.
- Linux 세션의 O-3 1건 ❌ 은 기준선(그 외 ❌ = 실패).

## 11. 토큰·비용 영향

- **LLM +0회/일.**
- **KIS:** 주문·취소 호출 수 무변경. 체결 확정의 요약·잔고 조회는 주문당 1~2건 → **0**(B4). 체결조회 연속조회는 행 >15 인 날 resolve 당 +1~4(B5) — **BQ Q1 승인 범위(최악 +3,120건/일) 안**이라 새 제0원칙 승인 불요. 정상일 순증감은 감소~보합으로 본다. 실측 비용 = T0-a 3건 + 실물 확인 1 약 5건(1회성).

## 12. 긴급도 권고

**우선순위 상향을 권고한다 — 백로그 🗓 다음 착수 1순위(현재 진행 중 작업 바로 뒤).** 근거:
1. 구 TR 차단 = **예고 없는 그날 주문·손절 전멸**(대안 경로 없음 · 매도 = 손절).
2. F4 가 맞다면 지금 이 순간에도 **주문마다 ≥60초 손절 정지**(pending 가드)와 미확정 매칭 불발을 치르고 있다 — 이관이 곧 수정이다.
3. 크기가 작다(리터럴 6+2 · 바디 2필드 · 판정 코드 0줄).
단, **긴급(당일 중단) 등급은 아니다** — BO·BU 가 안전 측으로 받고 있어 자금 손실 경로는 관측되지 않았다. T0-b 가 가설을 부정하면 "예방 이관" 으로 같은 순서를 유지한다.

## 13. 배정

| 작업 | 담당 |
|---|---|
| T0-a(읽기 전용) · T0-b(mini_pc 원장 집계) | 오케스트레이터(사용자 PC 접근) — 결과를 이 스펙 §8 에 적는다 |
| 엔진(`order.mjs`·`balance.mjs`·executor 주석)·`nxt-probe` 2줄·`G-GK1~4`·ARCHITECTURE §5.2 | `trading-engineer` |
| 리뷰(`order:` `idem:` `guess:` `live:` `stoploss:` `ratelimit:` `bug:` 전 등급) | `code-reviewer` |
| 실물 확인 1(장중 · Q2 시간 조율) · 2(첫 운영일 관측) | 오케스트레이터 + 사용자 |
| 커밋·두 PC 배포 | `git-release-manager`(사용자 요청 시) |

## 14. 검증 방법

- `node scripts/test-gate.mjs` 전체 초록 + `G-GK1~4` 역주입 각 exit≠0.
- `node engine/daemon.mjs --dry-run` → 드라이런은 체결조회·주문을 부르지 않으므로 로그 무변경(R11) 확인.
- §8 실물 확인 1·2.

## 15. 범위 밖

- NXT·SOR 주문 · 체결조회 `EXCG_ID_DVSN_CD` 사용(별도 후보 · `FX` 축).
- 정정취소가능주문조회(`psbl_qty`) 선확인 — 실전 전용 TR 이라 모의 대조 불가 · 현행 거부 문구 판정(BO R8) 유지 · `live` 전환 스펙 소액 실측 목록 소관.
- 현금매수 TR 의 미수 가능성(증거금 40% 계좌) — 방어는 `classifyCashBlock` 소유 · `live` 전 증거금률 100% 계좌 확인 목록.
- 3개월 이전 체결조회 TR.
- B3 의 `orgNo: null` 개선(신 TR `output1` 의 `ord_gno_brno`·`ord_orgno` 로 취소 조직번호를 회수할 수 있는지) — 실측 없이 쓰지 않는다 · 필요 시 별도 후보.
- 접수 뒤 거부 행(`rjct_qty > 0`)의 무기한 pending(§3.4 잔여 위험 · Q4).

## 16. 사용자 판정 (Q)

- **Q1. 구 TR 폴백을 두지 않는다**(주문·취소·조회 모두 · 되돌림은 revert 커밋). — **권고 · 기본값: 폴백 없음.** 이유: 주문 재전송 = 중복 주문 위험 · 조회 폴백은 이 계좌에서 얻는 것 0.
- **Q2. 실물 확인 1의 시간 조율.** ⓐ 보유 0 인 거래일 장중에 mini_pc 데몬 1~2분 STOP → 실행 → 수동 START(**권고 · 기본값**) ⓑ 데몬 가동 중 실행(호출 간격 3초 · 같은 앱키라 `EGW00201` 로 데몬 1 tick 손절 판정 유실 가능 — 비권장) ⓒ 실물 확인 1 생략 · 배포 첫날 데몬 주문으로 확인(신 TR 접수 실패 시 그날 주문 전멸 — 비권장). → ✅ **판정 ⓐ (2026-12-20 사용자 "그렇게 진행")** · 스크립트 = scratchpad `gk-live.mjs`(리포 파일 아님 · KIS 약 7건 · 2-b 요약 실측 포함).
- **Q3. 체결조회에 `EXCG_ID_DVSN_CD` 를 넣지 않는다**(실측된 파라미터 유지). — **권고 · 기본값: 넣지 않음.** `KRX`/`ALL` 차이는 확인 필요로 남긴다.
- **Q4. 접수 뒤 거부 행의 무기한 pending**(§3.4 · `live` 에서 원래 있던 경로)을 이번 범위 밖으로 둔다. — **권고 · 기본값: 범위 밖 · 관측 시 별도 후보.**
- **Q5. 우선순위 상향**(§12 · 🗓 다음 1순위). — **권고 · 기본값: 상향.**

---
*투자 자문 아님 · 모의투자 성과는 실거래를 보장하지 않는다.*
