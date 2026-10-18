# 스펙: 후보 CK — 손익 표시에 수수료·거래세를 반영한 **순손익(추정)** 을 병기한다

> 상태: 📝 **초안 — 사용자 판정 대기(§6 Q1~Q6) · 실측 P1 대기(§1.4)** · 표시 축 전용 · 크기 S · 2026-10-18 기획
> 근거: 백로그 "후보 CK"(2026-10-14 사용자 요청). ⛔ 판정 전 구현 착수 금지 — 특히 Q2(원천)·Q3(수수료율 값)은 이 스펙의 숫자를 정한다.
> 면책: 이 스펙이 만드는 순손익은 **요율로 계산한 추정치**이며 증권사 정산액과 다를 수 있다. 모의투자 성과는 실거래를 보장하지 않으며 투자 자문이 아니다.

## 목적

손익 달력·전략 성과 화면에서 총손익 옆에 *"수수료·거래세를 뺀 추정 순손익"* 을 함께 보여, 왕복 비용을 고려한 실적을 읽을 수 있게 한다 — 매매 판정값은 한 바이트도 바꾸지 않는다.

## 0. 경계 (⛔ 이 스펙이 건드리지 않는 것)

- `trades.jsonl`·`fills`·`daily_risk` 의 `realizedPnl`/`pnl`/`realized_pnl` · 일일손실 한도 · 손절·익절·트레일링 · `executor.mjs` · `daemon.mjs` 의 손익 산식 — **전부 무접촉**(바꾸면 리스크 로직 · 별도 스펙).
- `REASON`·`REASON_KO` 에 값 추가 0건(`AB`).
- **추정 순손익으로 색·승패·이익/손실 라벨을 가르지 않는다**(`AB` — 추정치가 거짓 라벨을 만든다). 색(`toneOf`)·승률·손익비·평균 승/패·MDD·누적 곡선·정렬은 **총손익(`fills.pnl`) 그대로**.
- 손익 달력의 대조 판정(`mismatch` — `daily_risk.realized_pnl` 대 체결 합)은 **총손익끼리만** 비교한다(데몬 기록이 총손익이다).
- KIS 호출 증가 0 · LLM 호출 증가 0 · 마이그레이션 0(권장안 기준).

---

## 1. 전제 실측 (2026-10-18 코드·문서 판독)

### 1.1 KIS 응답의 비용 필드 — 현재 받는가, 버리는가

| # | 응답 | 비용 필드 | 리포 현황 | 판정 |
|---|------|-----------|-----------|------|
| K1 | 체결 조회 상세 `inquire-daily-ccld` `output1`(`getExecutions`) | **없음** — KIS 공식 예제 매핑표의 output1 키(`ord_dt`…`stpm_efct_occr_dtmd`)에 수수료·제세금 필드 0건 | `engine/kis/balance.mjs::toExecution` 이 14필드만 취한다 | **건별 비용 원천이 체결 응답에 없다** |
| K2 | 체결 조회 요약 `output2`(`getExecutionSummary`) | `prsm_tlex_smtl` — 이름상 *추정 제비용 합계*. ⚠️ 공식 예제 매핑표의 output2 라벨이 한 칸씩 밀려 있어(`tot_ccld_amt`→"매입평균가격", `prsm_tlex_smtl`→"총체결금액", `pchs_avg_pric`→"추정제비용합계") **의미 실측 필요** | `parseCcldSummary` 가 `tot_ord_qty`·`tot_ccld_qty`·`tot_ccld_amt` 3개만 읽고 **버린다** | 종목·방향·주문일 **합계**(건별 아님). 호출은 BO 대체 확정 경로에서만 나가 **정례 호출이 없다** → 쓰려면 KIS 호출 증가(매도 종목당 +1) |
| K3 | 잔고 `inquire-balance` `output2`(`getBalance`) | `thdt_tlex_amt`(금일제비용금액) · `bfdy_tlex_amt`(전일제비용금액) | `getBalance` 가 `dnca_tot_amt` 등 5필드만 읽고 **버린다** | **계좌·일 합계**(HTS 수동 매매 포함 · 건별·종목별 아님). 정례 호출은 데몬 기동 대조 1회 + `sync-state` 의 `need-broker` 조건부뿐 → 장후 값을 매일 얻으려면 **+1회/일** |
| K4 | 기간별매매손익 `inquire-period-trade-profit` | `fee`(수수료)·`tl_tax`(제세금) **건별** · `tot_fee`·`tot_tltx` 합계 | 리포 미사용 | 공식 예제가 tr_id `TTTC8715R` **실전만 하드코딩**(모의 `V` 계열 없음) → **모의 미지원으로 보임(확인 필요)**. 실전 전환 후의 후보 |

**리포 안 실응답 샘플:** fixture·로그·문서에 위 비용 필드가 찍힌 KIS 원 응답 **0건**(`tlex`·`fee`·`tl_tax` 리포 전역 grep 0 · `test-gate.mjs:23534` 의 체결 행 픽스처는 손으로 만든 14필드). → **모의 계좌 값이 0 인지 확인 불가 — 실측 필요(§1.4).**

> ⚠️ 현행 각주의 *"실계좌(**모의 포함**)에서는 이보다 낮습니다"* 는 **모의 계좌가 비용을 차감한다는 미검증 주장**이다. P1 결과가 0 이면 이 문구가 거짓이 된다(Q6).

### 1.2 손익을 표시하는 소비자 전부

| # | 소비자 | 위치 (웹 / GUI) | 손익 원천 | 이 스펙 |
|---|--------|-----------------|-----------|---------|
| C1 | **손익 달력**(후보 `CI`) — 칸·월 합계·일 상세 | `frontend/src/components/PnlCalendar.tsx` + `lib/pnlCalendar.ts` · `lib/pnlCalendarQuery.ts` / `gui/renderer/src/shared/components/PnlCalendar.tsx` + `shared/lib/pnlCalendar.ts` · `gui/main/pnlCalendar.ts` | Supabase `fills`(`dry_run=false` · 매도 · `ticker,side,qty,price,avg_buy_price,pnl,filled_at`) + `daily_risk`(% 분모·대조) | ★ 대상 |
| C2 | **전략 성과 탭** — 합계·지표·전략별·월별·표·차트 | `frontend/src/components/TrackRecord{Card,Strategies,Monthly,Table,Chart}.tsx` + `lib/trackRecord.ts` · `lib/fillsQuery.ts` / `gui/renderer/src/shared/...` 동명 · `gui/main/fills.ts` | Supabase `fills`(`select *`) + `orders` 소프트 조인 | ★ 합계 줄만 대상 |
| C3 | 텔레그램 매도 알림 `sellMessage` | `engine/notify/templates.mjs:100` ← `engine/daemon.mjs:823`(미확정→확정) · `:1556`(주문 전송 직후) | `:1547` **`(currentPrice − avgBuyPrice) × sentQty` — 주문 시점 시세 추정치**(체결가 아님) · 미확정 경로는 executor 확정값 | 제외(Q1) |
| C4 | 장후 정산 요약 텔레그램(`Y-5`) | `gui/main/postmarket.ts::readSnapshotLine` | `state/snapshot.json` 의 `portfolio.todayRealizedPnlPct`(% 만 · 분모 = 매도 취득원가 합) ← `scripts/settle-day.mjs::estimateRealized`(`trades.jsonl` `FILL_CONFIRMED.realizedPnl`) | 제외(Q1) |
| C5 | `settle-day` 콘솔 출력 | `scripts/settle-day.mjs:285` | 위와 같음(원·%) | 제외 |
| C6 | `eodSummary` 템플릿 | `engine/notify/templates.mjs:299` | — | **호출부 0건(죽은 템플릿)** · 무접촉 |
| C7 | 일일 리스크 카드(실현손익·손실한도) | `useDailyRisk.ts` / `gui/main/dailyRisk.ts` | `daily_risk.realized_pnl` — **리스크 판정값** | ⛔ 무접촉(판정값 표시) |
| C8 | 보드 상세의 체결 행 손익 | `gui/renderer/src/shared/components/BoardDetail.tsx:507` | `fills.pnl` | 제외(Q1) |

- 모든 화면 원천 `fills.pnl` 은 `engine/mirror/map.mjs::tradeRows` 가 `trades.jsonl` 의 `FILL_CONFIRMED.realizedPnl` 을 그대로 옮긴 값이고, `fills.avg_buy_price` = 그 레코드의 `avgPrice`(매도 시점 포지션 평단)다.
- `fills` 에는 **시장 구분(KOSPI/KOSDAQ) 필드가 없다**(positions·trades 에도 없다). → 시장별 세율이 다르면 표시층에서 구분 불가. 2026년 세율은 두 시장 합계가 같아(§3) 이번에는 필요 없다.
- 선발 풀은 보통주만(`screen-candidates.mjs:120` · ETF/ETN 제외). ETF 거래세 면제 같은 예외는 수동 추가 종목에서만 생길 수 있고, 그 경우 추정 비용이 **과대**(보수 방향)다.

### 1.3 저장안 비교

| 안 | 내용 | KIS | 마이그레이션 | 과거 행 | 정확도 | 비고 |
|----|------|-----|--------------|---------|--------|------|
| **(a) 표시층 요율 상수** ★ | 화면 lib 이 `price·avg_buy_price·qty·filled_at` 으로 비용을 계산 | +0 | 없음 | **전 행에 같은 산식 적용**(적용일 구간 표) | 추정(원 미만 절사·최소수수료 등 증권사 규칙 미반영) | 엔진 무접촉 · 두 트리 lib 사본 1벌씩 |
| (b) `fills`/`trades.jsonl` 에 비용 필드 기록 | executor 가 체결 확정 시 `fee`·`tax` 를 기록 + `0030` 마이그레이션(`fills` 컬럼 추가 · 커밋 시점 최대+1) + 미러 매핑 | +0 | `0030` | **소급 불가**(옛 행 null → 신·구 규약 갈림) | (a) 와 같다 — **K1 에 건별 비용이 없어 결국 엔진이 같은 요율로 계산**할 뿐 | 주문 코드(executor) 변경 → 리뷰 부담 · 이득 없음 |
| (c) KIS 원천값 | K2(종목·일 추정 제비용) 또는 K3(계좌·일 제비용) 또는 K4(건별 · 실전 전용) | K2: 매도 종목당 +1 · K3: +1/일 · K4: +1/일(실전만) | K2·K4 를 저장하면 필요 | 소급 불가(조회 기간 한계) | K3·K4 는 정본. 단 K3 은 **계좌 합계라 거래별·전략별로 못 나눈다** | 제0원칙 승인 대상 · 모의 값 미측정 |

**권장 ★ (a).** 이유: 건별 KIS 원천이 모의에 없고(K1·K4), (b) 는 같은 추정을 엔진에서 할 뿐 과거만 잃으며, (c) 는 호출 증가에 비해 화면 단위(거래·전략)와 맞지 않는다. (c-K3) 는 *"그날 증권사가 실제로 뗀 비용"* 대조값으로만 가치가 있다 — 원하면 별도 후보로(Q2-②).

### 1.4 실측 P1 — 모의 계좌의 비용 차감 여부 (구현 전 1회 · 사람 실행)

- **목적:** ① 모의 계좌가 비용을 떼는가(Q6 분기) ② `prsm_tlex_smtl` 의 의미 ③ (a) 의 추정치가 KIS 값과 얼마나 맞는가.
- **시각:** **매도 체결이 있었던 거래일, 장후 자동 패스의 "📊 장후 정산 완료" 텔레그램을 받은 뒤 ~22:00 전**(데몬 종료 · `settle-day`·`core-monthly` 의 KIS 사용 종료 후 → 임대·limiter 충돌 없음). ⛔ 장중·데몬 가동 중 금지.
- **호출:** 총 **2회 · 1회성**(정례 증가 아님) — ① `inquire-balance` 1페이지 1회 → `output2[0]` 의 `thdt_tlex_amt`·`bfdy_tlex_amt`·`thdt_sll_amt`·`thdt_buy_amt` 원문 ② `inquire-daily-ccld` (그날 · 매도 · 매도 종목 1개) 1회 → `output2` 원문 키·값 전부(`prsm_tlex_smtl` 포함) + `output1` 첫 행의 키 목록.
- **방법:** `trading-engineer` 가 스크래치 디렉터리에 일회용 probe 를 만든다(`engine/kis/auth.mjs` 의 `getToken`·`commonHeaders` + `limiter.acquire` 재사용 · `httpTimeoutMs` 타임아웃 · 응답 원문을 콘솔에 출력 · 계좌번호·토큰은 출력하지 않는다). ⛔ 리포에 커밋하지 않는다 · ⛔ `test-gate` 에 등록하지 않는다(환경 데이터).
- **판정 기록:** 결과(값 · 그날 매수·매도 금액 · (a) 산식의 같은 날 추정 합)를 이 스펙 §1.4 아래에 표로 적는다.
  - `thdt_tlex_amt > 0` → 모의도 비용 차감. 추정과 비교해 Q3 수수료율을 보정할 근거로 쓴다.
  - `thdt_tlex_amt = 0`(매매가 있었던 날) → 모의는 비용 0 → Q6 로.

---

## 2. 변경 대상

- `frontend/src/lib/tradeCosts.ts` · `gui/renderer/src/shared/lib/tradeCosts.ts` — **신규 · 바이트 동일 사본 2벌**(기존 `pnlCalendar.ts`·`trackRecord.ts` 와 같은 규약). 요율 표 + 순수 함수 `netPnlOf` 하나.
- `frontend/src/lib/pnlCalendar.ts` · GUI 사본 — `DayBucket`·`MonthSummary` 에 순손익 합 필드 추가(규칙 6·7).
- `frontend/src/lib/trackRecord.ts` · GUI 사본 — `TrackMetrics` 에 `totalNetKrw`·`totalNetPct` 추가(규칙 8). 다른 지표 무변경.
- `PnlCalendar.tsx`·`TrackRecordCard.tsx` (웹·GUI 각 1) — 병기 표시 + 각주 교체(규칙 9·10).
- `scripts/test-gate.mjs` — `G-CI6` 의 `NOTE` 문자열 교체 + `G-CK1~6` 신설(§7).
- `scripts/test-pnl-calendar.mjs` — 두 사본에 순손익 픽스처 추가.
- `CLAUDE.md` `AB` 조항 문구 1곳 — *"수수료·거래세 모델이 리포에 없다"* → *"매매 판정 축에는 비용 모델이 없다(표시 전용 추정 `tradeCosts.ts` 는 `CK` — 판정·라벨에 쓰지 마라)"*.
- 상태 스키마(`state/`)·Supabase 스키마·엔진 **무변경 → 마이그레이션 불필요.** 기존 행은 그대로 읽힌다.

## 3. 요율 상수 (`tradeCosts.ts`)

```
COMMISSION_PCT      = <Q3 판정값>        // 매수·매도 각각 체결금액 대비 %. source·asOf 주석 필수
SELL_TAX_TABLE = [                       // 매도에만 부과 · 적용일 오름차순 · 구간 = [from, 다음 from)
  { from: '2026-01-01', pct: 0.20,
    source: '증권거래세법 시행령 개정 — KOSPI 거래세 0.05% + 농어촌특별세 0.15% · KOSDAQ 거래세 0.20%(농특세 없음) · 2026-01-01 양도분부터. 출처: 언론 보도(세정일보 2025-12 등) — ⚠️ 국가법령정보센터 원문 확인 필요' },
]
```

- **세율 숫자 출처 상태:** KOSPI 0.05%+0.15%·KOSDAQ 0.20%(2026-01-01~)는 보도 기준이며 **시행령 원문·관보 번호는 미확인 — 구현 전 `trading-engineer` 가 국가법령정보센터에서 원문을 확인해 `source` 에 조문을 적는다.** 확인되지 않으면 이 스펙은 구현하지 않는다(추측 세율로 표시하지 않는다).
- 2026-01-01 이전 구간은 **넣지 않는다**(시스템 최초 체결이 2026-07 이후 · 쓰지 않는 표 항목은 YAGNI). 그 이전 `filled_at` 은 순손익 `null`.
- 시장 구분 없이 단일 세율인 근거: 2026 구간에서 두 시장 합계가 같다(0.20%). **시장별 합계가 갈리는 세율 개정이 오면 `fills` 에 시장 필드가 필요하다 — 그때 별도 스펙**(이번에 미리 만들지 않는다).
- 손실 매도 거래세 면제 등 제도 변경이 생기면 표에 새 구간을 더한다(산식 변경은 별도 스펙).

## 4. 규칙 (결정론)

1. **입력:** 매도 체결 행 `f`(`side='sell'`, `qty>0`, 기존 `isValidSell` 통과). 매수 행은 비용 계산 대상이 아니다 — 매수 수수료는 **그 수량이 팔릴 때** 매도 행에 귀속한다.
2. `netPnlOf(f)` 는 아래가 **모두** 참일 때만 수치, 하나라도 거짓이면 `null`:
   `hasUsablePnl(f)` · `Number(f.price)` 유한 & > 0 · `Number(f.avg_buy_price)` 유한 & > 0 · `kstDate(f.filled_at)` 에 해당하는 `SELL_TAX_TABLE` 구간이 있음.
   ⛔ `|| 0`·`?? 0` 금지(없는 값을 0 으로 접으면 비용 0 = 총손익과 같은 거짓 순손익).
3. **산식:**
   `buyAmt = avg_buy_price × qty` · `sellAmt = price × qty`
   `cost = buyAmt × C/100 + sellAmt × C/100 + sellAmt × T/100` (`C` = `COMMISSION_PCT`, `T` = 그 날짜 구간의 `pct`)
   `net = pnl − cost`. 원 미만 반올림·절사를 하지 않는다(표시는 기존 `money()`/`krw` 포맷이 맡는다).
4. 날짜는 `kstDate(filled_at)`(KST). ⛔ `filled_at.slice` 금지.
5. 비용 계산은 `tradeCosts.ts::netPnlOf` **한 곳**이다 — 컴포넌트·다른 lib 에 요율·산식 사본 금지.
6. **달력 일 합계:** `DayBucket.netSum` = 그날 `hasUsablePnl` 행 전부의 `netPnlOf` 합. **그중 하나라도 `null` 이면 `netSum = null`**(일부만 더한 합을 순손익으로 보이지 않는다). `pnlSum` 이 `null` 이면 `netSum` 도 `null`.
7. **달력 월 합계:** `MonthSummary.netSum` = 그 달 칸들의 `netSum` 합 · 하나라도 `null`(단 `pnlSum` 도 `null` 인 칸은 건너뜀)이면 `null`.
8. **전략 성과:** `totalNetKrw` = 유효 거래 전부의 `netPnlOf` 합(하나라도 `null` 이면 `null`) · `totalNetPct` = `totalNetKrw / Σ(avg_buy_price × qty) × 100`(분모는 기존 `totalPnlPct` 와 같은 분모 · 분모 ≤ 0 또는 `totalNetKrw=null` 이면 `null`). **나머지 지표(승률·평균·손익비·MDD·곡선·전략별·월별·표)는 총손익 그대로.**
9. **표시(★ Q4):** 총손익 숫자 옆에 `순(추정) ±N원` 을 병기한다 — 달력은 **월 합계 줄 + 일 상세 패널**(칸 안에는 넣지 않는다 · 칸 폭 부족), 전략 성과는 **합계 줄**. 순손익 텍스트는 **색을 입히지 않는다**(중립 색 · 규칙 경계 §0). `null` 이면 `순(추정) —`.
10. **각주:** 4개 파일(웹·GUI × 달력·전략 성과)의 각주를 아래 문장으로 **바이트 동일 교체**하고, 그 아래 한 줄에 요율을 **상수에서 렌더**한다(`수수료 매수·매도 각 {C}% · 거래세·농특세 매도 {T}%(2026-01-01~)`) — 숫자를 문장에 박지 않는다.
    > `손익은 (체결가 − 매수 평단) × 수량입니다. 순(추정)은 여기서 수수료와 거래세·농특세를 요율로 추정해 뺀 값이며 실제 정산액과 다를 수 있습니다.`
    (Q6 결과에 따라 모의 계좌 문구를 덧붙일 수 있다 — 판정 후 확정.)

## 5. 불변식

- `fills.pnl`·`realizedPnl`·`daily_risk.realized_pnl` 값과 그 산식 무변경 · 엔진(`engine/`)·`scripts/settle-day.mjs`·미러 매핑 무변경.
- 색·승패·손익비·MDD·대조(`mismatch`) 판정 입력은 총손익뿐 — 순손익(추정)은 **금액 병기 외 어떤 판정에도 들어가지 않는다.**
- 요율·산식 원천은 `tradeCosts.ts` 한 벌(두 트리 바이트 동일). 각 요율 항목은 `source`·적용일을 갖는다.
- 없는 값은 `null` 로 전파된다 — 0 으로 접지 않는다 · 부분 합을 순손익으로 내지 않는다.
- GUI ⊇ 웹: 웹에 보이는 순손익은 GUI 의 같은 화면에도 보인다.

## 6. 사용자 판정 질문

| # | 질문 | 선택지 | 권장 |
|---|------|--------|------|
| **Q1** | 범위 — 어느 화면까지 순손익을 보이나 | ① 손익 달력 + 전략 성과 **합계 줄**(웹+GUI) ② ① + 텔레그램 매도 알림 ③ ② + 장후 요약 텔레그램 ④ ① + 전략 성과 전 지표(승률·평균 등 순손익 기준 재계산) | ★ ① — ② 는 알림 손익이 이미 주문 시점 **시세 추정치**라 추정 위의 추정이고 엔진(`.mjs`)에 요율 **세 번째 사본**이 생긴다 · ③ 은 % 만 싣는 줄이라 이득이 작다 · ④ 는 추정치로 승패를 가르는 것이라 `AB` 위반 |
| **Q2** | 원천 | ① (a) 표시층 요율 상수 ② (a) + K3 `thdt_tlex_amt` 를 일 단위 "증권사 실제 비용" 대조값으로 표시(+1 KIS/일 · 제0원칙 승인 · 별도 후보) ③ (b) 체결 기록 + `0030` ④ (c) KIS 원천만 | ★ ① — ② 는 원하면 후속 후보로 분리 |
| **Q3** | 수수료율 `COMMISSION_PCT` 값 | ① 사용자의 KIS 계좌 실제 수수료율(유관기관 수수료 포함 · 사용자가 값과 출처를 준다) ② P1 실측에서 역산한 값 | ★ ① — 리포는 수수료율을 추측하지 않는다. P1 이 0 이 아니면 ② 로 교차 확인만 |
| **Q4** | 표시 형식 | ① 총손익 유지 + `순(추정)` 병기 ② 순손익을 주값, 총손익을 보조 ③ 토글 | ★ ① — 총손익이 판정·대조의 정본이고 ② 는 추정치가 주인이 된다 · ③ 은 상태 하나를 더 만든다 |
| **Q5** | 과거 행 | ① 같은 산식으로 전 행 적용(적용일 구간 표 · 2026-01-01 이전은 `null`) ② CK 배포일 이후 체결만 | ★ ① — (a) 는 행의 기존 필드로 계산하므로 소급 문제가 없다 · ② 는 같은 화면에 두 규약을 만든다 |
| **Q6** | P1 이 *"모의 계좌 비용 0"* 으로 나오면 | ① 순(추정)을 그대로 보이고 각주에 *"모의 계좌는 실제로 비용이 차감되지 않습니다 — 실계좌 기준 추정"* 을 덧붙인다(옛 각주의 "모의 포함" 은 삭제) ② `paper` 모드에서는 순손익 숨김 | ★ ① — `live` 전환 판단에 쓸 정보이고, 모드별로 화면이 달라지면 분기가 늘어난다 |

## 7. 게이트 계획 (`scripts/test-gate.mjs` · 판정은 **exit code** 로만)

| ID | 무엇을 잰다 | 종류 |
|----|-------------|------|
| G-CK1 | `netPnlOf` 값 — 고정 픽스처(매도 10주 @10,000 · 평단 9,500 · 2026-10-15)의 정확한 순손익 · `pnl=null`/`price=null`/`avg_buy_price=null`/`filled_at=2025-12-31(KST)` 각각 `null` · KST 경계(2025-12-31T15:00:00Z = 2026-01-01 KST → 수치) | 값 |
| G-CK2 | `tradeCosts.ts` 두 사본 sha256 동일 · `SELL_TAX_TABLE` 각 항목 `from` 이 `YYYY-MM-DD` · 오름차순 · `source` 비어 있지 않음 · `COMMISSION_PCT` 유한 ≥ 0 | 값 + 소스 |
| G-CK3 | **판정 입력은 총손익** — 총 +100 · 순 −50 픽스처에서 `toneOf(cell 총합)='up'` · 승률이 승 1건으로 셈 · `mismatch` 가 총합과 비교(`realized_pnl=100` → `false`) | 값 |
| G-CK4 | 부분 합 금지 — 하루 2행 중 1행 `avg_buy_price=null` → `netSum=null` · `pnlSum` 은 유지 · 월 합계 전파 | 값 |
| G-CK5 | 경계 무접촉 — `engine/`·`scripts/settle-day.mjs`·`engine/mirror/` 에서 `tradeCosts`·`netPnlOf`·`COMMISSION_PCT` 참조 0건 · `tradeRows` 출력 `fills` 키 집합 스냅샷 동일 · `REASON_KO` 키 집합 스냅샷 동일 · 요율 리터럴은 `tradeCosts.ts` 밖 컴포넌트·lib 에 0건(컴포넌트가 `tradeCosts` 를 import 하는지 grep) | 소스 + 값 |
| G-CI6 (수정) | `NOTE` 를 규칙 10 문장으로 교체 · 4파일 바이트 동일 · **옛 문장(`수수료·거래세를 빼지 않은 값입니다`) 0건** | 소스 |

- **역주입(필수 · exit code 로 확인):** ① `toneOf` 입력을 `netSum` 으로 바꾸기 → CK3 빨강 ② `netPnlOf` 에 `?? 0` 넣기 → CK1 빨강 ③ `netSum` 을 부분 합으로 → CK4 빨강 ④ GUI 사본 1바이트 변경 → CK2 빨강 ⑤ `source: ''` → CK2 빨강 ⑥ `engine/notify/templates.mjs` 에 `netPnlOf` import 추가 → CK5 빨강 ⑦ 각주 한 파일만 옛 문장 → CI6 빨강. 각 역주입 뒤 원복 · 결과(exit code)를 리뷰 보고에 표로 남긴다.
- 함수 경계 구분자는 진짜 줄바꿈 · async 면 `await check(...)`.

## 8. 토큰·비용 영향

- LLM 호출: **+0회/일**(룰 기반 · 표시 계산).
- KIS 호출: **+0회/일**(권장안). P1 실측 2회는 1회성(사람이 실행 · 정례 아님).
- 인프라·의존성 추가 없음.

## 9. 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| P1 실측 probe(스크래치 · 미커밋) + 세율 시행령 원문 확인 → §1.4·§3 기록 | trading-engineer (실행은 사용자 PC · §1.4 시각) |
| `tradeCosts.ts` 2벌 · `pnlCalendar.ts`·`trackRecord.ts` 2벌 · 달력·전략 성과 컴포넌트 웹+GUI · 각주 | dashboard-designer |
| `G-CK1~5`·`G-CI6` 수정 · `test-pnl-calendar` 픽스처 · 역주입 7건 | dashboard-designer |
| 구현 리뷰(특히 §0 경계·`AB`·부분 합·사본 드리프트) | code-reviewer |
| `CLAUDE.md` `AB` 문구 · 백로그 CK 상태 · 종결 시 아카이브 | 같은 커밋에 dashboard-designer 가 문서 수정 · 커밋·배포는 git-release-manager(사용자 요청 시) |

착수 순서: **사용자 판정(Q1~Q6) → P1 실측 + 세율 원문 확인 → 구현.** P1 이 Q3·Q6 의 답을 바꿀 수 있으므로 구현은 P1 뒤다.

## 10. 검증 방법

1. `node scripts/test-gate.mjs` exit 0 · `node scripts/test-pnl-calendar.mjs` exit 0(두 사본).
2. `npx tsc --noEmit`(`frontend`·`gui`) · `npm --prefix gui run build:renderer` · `npm --prefix gui run build:main` 통과.
3. 역주입 7건 각각 exit ≠ 0 확인 후 원복.
4. 화면 확인(웹·GUI 둘 다): 실거래 파티션 매도 1건을 손으로 계산한 순손익과 월 합계·일 상세·전략 성과 합계의 `순(추정)` 이 일치 · 색·승률·대조 배지가 배포 전과 같다.
5. 엔진 무변경 확인: `git diff --stat` 에 `engine/`·`scripts/settle-day.mjs`·`supabase/` 0건.

---
면책: 순손익(추정)은 요율 상수로 계산한 참고값이며 증권사 정산액·세금 신고액과 다를 수 있다. 모의투자 성과는 실거래 성과를 보장하지 않으며, 이 문서는 투자 자문이 아니다.
