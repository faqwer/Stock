# 스펙: 후보 BR-2 — 장후 "종가" 원천 재판정 (F11 기각 후속)

> 상태: ✅ **종결 2026-10-27 — §12-4 실물 통과(mini_pc)** · ✅ **사용자 판정 2026-10-26 — Q1~Q5 전부 권장안 수용**(Q1 (d) · Q2 (A) · Q3 쓰지 않음 · Q4 V2 승인 · Q5 무조건 경고) · ✅ **구현·리뷰(차단 0 · 권고 5 반영)·커밋 2026-10-26** · 게이트 1050 ✅(❌ O-3 기준선 1) · 역주입 7 · ⏳ 보유가 있는 거래일 실물(§12-4) + V4 → 아카이브 · **구현 추가 결정(오케스트레이터 · 리뷰 통과):** 신뢰 창 하한 15:35(`CANDLE_CLOSE_TRUST_FROM_HHMM` — 장중 수동 수집 부분 봉 차단 · 창 = 15:35 ≤ `updatedAt` < 16:00) · `closeOf` 반환 `reason` · `priceIsSane` 을 말단 모듈 `engine/priceSanity.mjs` 로 이동(GUI 기동 경로 보호 · `G-BR2-4`) · 실물 때 KOSPI100 보유의 유니버스 재수집 16:00 초과 → `COLLECTED_LATE` 빈도 확인 · 착수 선결 = 실측 V2(§1.2 · 보유 불필요) · 크기 **S** · 🚨 **리스크 로직**(재배치 손절선 축의 입력 원천 변경) · 원천: [`BR`](WORK-2026-10-08-BR-holding-price-mirror.md) Q1·F11·R2·R3·§검증 ③ 실측 2건 · 백로그 🔬 ③ `BR` 행

---

## 목적

장후 재배치·정산이 "종가" 로 쓰는 값이 **실제 당일 종가**이거나, 아니면 **반드시 경고가 남게** 한다 — KIS 호출 증가 0으로.

## 1. 전제

### 1.1 실측·코드로 확인한 사실

| # | 사실 | 근거 |
|---|---|---|
| E1 | 종가 패스(BR R2)는 `CLOSED`(15:30~) 진입 직후 1회 성공하면 끝난다 · 2/2 표본에서 그 값 < 오늘 D봉 종가(59,700≠59,800 · 81,400≠81,700) · 실패·재시도 0 · 장후 스크립트가 덮지 않음 | BR 스펙 §검증 ③ 실측 2건 |
| E2 | `closingPassDue` 의 시작 조건은 `phase === 'CLOSED'` 하나다(시각 하한 없음) → 실질 발화 15:30:0x | `engine/daemon.mjs:474-482` |
| E3 | `getPrice` 는 `stck_prpr`·`stck_prdy_clpr`/`stck_sdpr`·`stck_oprc`·고저·`acml_vol`·`prdy_ctrt`·상태 플래그만 읽는다. **"종가 확정" 표지를 읽는 코드는 없다** · `new_mkop_cls_code` 는 응답에 없다(CLAUDE.md `AG`) · `fid_cond_mrkt_div_code='J'` | `engine/kis/quote.mjs:81-125` |
| E4 | `settle-day` 순서: 스냅샷 저장(`:264`) → R3 경고(`:268`) → Market Pulse → **캔들 수집**(`:331` · 보유 ∪ 포착 · D/W/M) → 유니버스 → 채점. 캔들 수집은 데몬 생존 시 건너뛴다(`fetch-candles.mjs:321`) · `--no-candles` 면 생략 | `scripts/settle-day.mjs:199-390` |
| E5 | 캔들 파일 `state/candles/<티커>.json` 은 파티션 공용(시장 사실) · D봉 `date` 는 `YYYYMMDD`(`stck_bsop_date`) · `close` 는 `stck_clpr` · 부분 실패 시 옛 D봉이 남고 `updatedAt` 만 전진한다 | `scripts/fetch-candles.mjs:184-191,350-383` |
| E6 | **`rollover-lines` 는 이미 같은 캔들 파일을 읽는다** — `derivedCandidatesFor` 가 "마지막 D봉 `date` = 오늘(KST)" 일 때만 지표를 쓰고 아니면 건너뛴다(⑤ §6.3.2) | `scripts/rollover-lines.mjs:282-315` |
| E7 | `rollover()` 의 `closingPrice = pos.lastPrice ?? pos.avgPrice` 가 `STOP_BELOW_CLOSE`·`pnlPct` 분기·국면 손절 재계산(`close×(1+pct)`)·`isValidStop`·트레일링 `peakPrice` 의 입력이다. 하향 금지는 `newStop > pos.stopLoss.price` 비교가 소유 | `scripts/rollover-lines.mjs:317-516` |
| E8 | R3 `staleCloseTickers` 는 `lastPriceAt` 의 **날짜·시각만** 본다(값은 안 본다) → 15:30 이후에 찍힌 비종가는 구조적으로 통과 | `engine/summary.mjs:89-104` |
| E9 | `sync-state` 는 원격 채택 문서의 `lastPrice` 를 **KIS 잔고 `prpr`** 로 대체한다(비교 아님 · `lastPriceAt` 은 건드리지 않음) · 장후 자동 패스에서 `rollover-lines` **뒤**에 돈다 | `engine/sync/decide.mjs:545-548,693,705` · `scripts/sync-state.mjs:571` |
| E10 | 장후 자동 패스: 15:50~22:00 · `settle-day → rollover-lines → core-monthly → sync-state` · 데몬은 15:40 자가 종료 | CLAUDE.md 워크플로우 C |
| E11 | KRX 애프터마켓(접속매매)이 **2026-09-14 부터 16:00~20:00** 에 열린다(옛 시간외 단일가 폐지) — 보도 기준 | [한국경제](https://www.hankyung.com/article/2026091442517) · [SBS Biz](https://biz.sbs.co.kr/amp/article/20000334035) |

### 1.2 확인 필요 (추측 금지)

| # | 질문 | 왜 중요한가 | 확인 방법 |
|---|---|---|---|
| V1 | 15:35 의 `inquire-price` `stck_prpr`(`J`) = 당일 종가인가 | R1 이 표시값·`--no-candles` 날 재배치 폴백을 맞추는가 | 구현 뒤 첫 보유일 실물(§9-②) — 보유 불필요한 선행 측정도 가능(15:31·15:35 에 `get-price` 1건씩 · 데몬 `CLOSED` 구간이라 감시 경합 없음) |
| V2 | **16:00 이후** 수집한 오늘 D봉 `close` 와 `stck_prpr` 이 애프터마켓 체결로 바뀌는가(E11) | GUI 를 늦게 켠 날 `settle-day` 가 16:00 이후 캔들을 받는다 — D봉이 오염되면 R2 의 원천이 틀린다 | **착수 선결.** 아무 거래일 · 아무 종목 · 16:30 이후 `get-price` 1건 + `fetch-candles --ticker <티커>` 1회 → 15:5x 에 같은 방법으로 받은 값(또는 HTS 종가)과 대조 · 수동 KIS 약 6건 1회성 |
| V3 | KRX 종가 단일가의 랜덤엔드(최대 약 30초) 규정 원문 | E1 의 해석 근거(공개 규정 원문 미확인 · 관측 2/2 와 정합) | 설계는 이 값에 기대지 않는다(15:35 = 5분 여유 + D봉 검증) — 참고용 |

> **V2 실측 결과 — 2026-10-26 22:16 KST (mini_pc · 데몬 미가동 · KIS 6건 · 모의 서버 시세 · 시장코드 `J`): ❌ 오염 있음 → 분기 "있음" 확정.**
>
> | 종목 | 15:50 수집 D봉 close | 22:16 D봉 close | 22:16 `stck_prpr` |
> |---|---|---|---|
> | 000100 | 81,700 | 81,500 | 81,500 |
> | 028050 | 59,800 | 60,100 | 60,100 |
> | 005930 | 213,000 | 213,500 | 213,500 |
>
> 거래량도 늘었고(000100 +4,195 · 028050 +262,646 · 005930 +488,284) 000100 저가가 81,300→81,100 으로 갱신됐다(시가·고가 불변) — 16:00 이후 체결이 오늘 봉·현재가에 합산된다. 응답에 종가 전용·시간외 가격 필드 없음(`ovtm_vi_cls_code` 만). KRX 시간외 단일가인지 NXT 애프터마켓인지·실전 서버 동작이 같은지는 미확인. → R2 신선도 조건에 **캔들 파일 `updatedAt` 의 KST 날짜 = 오늘 그리고 KST 시각 < 16:00**(`CANDLE_CLOSE_TRUST_BEFORE_HHMM`)을 더한다.
>
> ✅ **V4 실측 결과 — 2026-10-27 07:30:51 KST (mini_pc · 데몬 미가동 · KIS 3건): 공식 종가로 복원.** 10-26 D봉 close 000100 **81,700** · 028050 **59,800** · 005930 **213,000** = 15:50 수집값(22:16 오염값 81,500·60,100·213,500 아님) · 000100 low 81,300 으로 복원. ⚠️ 단 **vol 은 장후 체결 포함값으로 남았다**(000100 165,207 = 22:16 값 · 15:50 은 161,012). → **전일 이전 봉의 OHLC 는 정규장 값**이라 1단계 지표(`BD` 전일까지 요청)·재배치 파생선은 오염 없음 · BR-2 설계(당일 봉만 15:35~16:00 창) 그대로 유효 · 거래량은 장후분이 섞인 값(Chaikin·AD 의 거래량 가중에 소폭 영향 — 결함으로 보지 않는다 · 별도 후보 없음). 07:30 응답 맨 위 행은 20261027 자리표시 봉(OHLC=전일 종가 · vol 0) — `BD` 전제와 일치. 아래 V4 항목은 이로써 닫는다.
> ✅ **V4 재확인 — 2026-11-09 07:38 KST (mini_pc · 데몬 미가동 · KIS 3건 · 쓰기 0): 같은 결과.** 10-26 D봉 close 000100 81,700 · 028050 59,800 · 005930 213,000 = 15:50 정규장 값 · vol 은 여전히 장후분 포함(000100 165,207). 2주 뒤에도 봉이 바뀌지 않았다 — 복원 시점은 위 10-27 07:30 실측이 이미 "다음 날 아침 전" 으로 답했다.
> ⚠️ **새 확인 항목 V4(후속 · 이 스펙 비범위):** 다음 날 조회하는 **전일 D봉** close 가 공식 종가(81,700)로 돌아오는가, 오염값(81,500)으로 남는가. 남는다면 KIS 일봉 close 자체가 "정규장 종가" 가 아니라 장후 체결 포함 값이고, 1단계 지표·`rollover-lines` 파생선·유니버스 캔들(늦은 정산일)에 같은 오염이 들어간다. 확인: 2026-10-27 아무 때나 `000100` 일봉 1건(10-26 행). 결과에 따라 별도 후보로 판정. 같은 이유로 16:00 이후 실행된 `sync-state` 의 원격 채택 문서 `lastPrice` 대체(AU-3 · `prpr`)도 오염값을 싣는다 — 관측값 축이라 이 스펙에서는 무변경(§6) · 후속 후보에서 함께 본다.

> **V2 결과에 따른 분기(스펙에 미리 고정 · 플래그 아님):** 오염 **없음** → R2 그대로. 오염 **있음** → R2-2 의 "신선한 D봉" 조건에 *캔들 파일 `updatedAt` 의 KST 날짜 = 오늘 **그리고** KST 시각 < 16:00* 을 더한다(그 외는 미검증 경로). V2 결과는 이 스펙 §1.2 에 기록한 뒤 구현에 들어간다.

## 2. 판정 — 종가 원천 (Q1)

| 안 | 내용 | KIS | 판정 |
|---|---|---|---|
| (a) 시각 지연 + 안정 확인 | 15:3x 이후 2회 연속 동일하면 확정 | **+N/일**(최대 ~4N · 승인 범위 *최대 3N* 초과) | 기각 권고 — 비용이 들고, 여전히 "현재가 ≈ 종가" 라는 같은 종류의 미확인 가정(V1·`J` 범위)에 선다 |
| (b) D봉 종가 (옛 B안) | 재배치가 오늘 D봉 `close` 사용 | **+0**(`settle-day` 가 이미 받는다) | 채택(주 원천). 옛 기각 사유 재검토 ↓ |
| (c) 응답의 다른 필드 | 종가 확정 표지·`stck_clpr` 류 | — | 기각 — 현재가 API 에 그런 필드를 읽는 코드 0 · 존재 미확인(E3) · 실측 비용 대비 (b) 가 이미 확정값 |
| **(d) 조합 — 권장** | **(b) 를 재배치의 주 원천** + 종가 패스를 **15:35 로 지연(1회 · 비용 그대로)** + **값 대조 경고** | **±0** | **권장** |

**옛 B안 기각 사유 재검토 (BR Q1):**
1. *"`settle-day` 스냅샷·요약이 그대로 틀린다"* — 여전히 참. 그래서 (d) 는 스냅샷을 고치지 않고 **경고**로 드러내고(Q2), 15:35 지연으로 틀릴 확률 자체를 줄인다.
2. *"`--no-candles` 날 폴백"* — 폴백은 `lastPrice`(15:35 값) + **무조건 경고**(R2-3). 조용한 폴백이 아니다.
3. *"재배치 위험 로직의 입력 원천 변경이라 리뷰 부담"* — 약해졌다. 재배치는 **이미** 같은 파일·같은 신선도 규칙으로 손절선 파생을 한다(E6). 바뀌는 것은 `closingPrice` 한 줄의 원천이고 하향 금지·`isValidStop`·분기 순서는 0줄이다. 그리고 F11 기각으로 **현행 원천이 틀렸다는 실측**이 생겼다 — 리뷰 부담보다 틀린 손절선을 매일 긋는 비용이 크다.

## 3. 변경 대상

- `engine/daemon.mjs` — `CLOSING_PASS_START_HHMM = 1535` export · `closingPassDue` 에 하한 조건 1개(R1)
- `engine/summary.mjs` — 순수 함수 `closeOf` 신설(R2) · `staleCloseTickers` **삭제**(소유자 1개 유지)
- `scripts/rollover-lines.mjs` — `closingPrice` 원천을 `closeOf` 로 · 경고 교체(R3)
- `scripts/settle-day.mjs` — 경고를 캔들 수집 **뒤**로 옮기고 `closeOf` 로 교체(R4)
- `scripts/test-gate.mjs` — `G-BR4` 갱신 · `G-BR7` → `G-BR2-*` 대체
- `docs/ARCHITECTURE.md` §4.3(저장 시점 ③ 15:35) · §6.4(재배치 종가 원천 1줄)
- `state/` — **필드 추가 없음 · 마이그레이션 불필요**(기존 `lastPrice`·`lastPriceAt`·캔들 파일 그대로 읽는다) · Supabase 무변경

## 4. 규칙

### R1. 종가 패스 시각 (`engine/daemon.mjs`)

1. `export const CLOSING_PASS_START_HHMM = 1535`(환경변수 아님).
2. `closingPassDue` = 현행 조건 **AND** `hhmm >= CLOSING_PASS_START_HHMM`. 나머지(`CLOSED` · `< DAEMON_END_HHMM` · 3회 · 30초 · `shutdownRequested` 건너뜀 · 판정·주문 0건 · `fetchPriceSafe({countFailure:false})`) **무변경**.
   - 결과: 시도 15:35:0x · 15:35:3x · 15:36:0x(최대 3회) — 15:40 종료 전 여유 4분.
3. ⛔ 시도 횟수·간격·안정 확인(연속 동일)을 더하지 마라 — KIS 증가(제0원칙 · Q1).

### R2. 종가 판정 함수 `closeOf` (`engine/summary.mjs` · 순수 · I/O 0)

시그니처: `closeOf(pos, dailyBars, todayYmd)` → `{ price, source: 'CANDLE' | 'OBSERVED', mismatch: boolean, observed }`
- `dailyBars` = 캔들 파일의 `periods.D`(오래된 것부터) · 판독 실패·부재는 호출부가 `null` 로 넘긴다.
- `observed` = `pos.lastPrice ?? pos.avgPrice`(현행 `closingPrice` 식 그대로 · 이 함수 안으로 옮긴다).

1. **신선한 D봉** = `dailyBars` 가 배열이고 마지막 원소의 `String(date) === todayYmd` 이고 그 `close` 가 유한 양수이고, 바로 앞 원소의 `close` 가 유한 양수이며 `priceIsSane(close, prevClose)`(`engine/risk.mjs` 재사용 · ±30%) 가 참.
   - (V2 오염 시) + §1.2 분기 조건 — 그 경우 시그니처에 `candleUpdatedAt` 인자를 더한다.
2. 신선한 D봉이면 → `price = close` · `source = 'CANDLE'` · `mismatch = (observed !== close)`.
3. 아니면 → `price = observed` · `source = 'OBSERVED'` · `mismatch = false`.
4. ⛔ 두 값을 평균·최댓값·최솟값으로 섞지 마라 · ⛔ D봉이 신선하지 않을 때 다른 날 봉의 `close` 를 쓰지 마라 · ⛔ 지어내지 마라(운영규칙 1).

### R3. `rollover-lines`

1. 포지션마다 캔들 파일을 1회 읽어(`readJSON(candleFilePath(ticker))` · 예외 → `null` · E6 과 같은 처리) `closeOf(pos, D, todayYmd())` 를 구한다. `derivedCandidatesFor` 의 판독은 **무변경**(합치지 않는다 — 리스크 로직 diff 최소화).
2. `rollover()` 의 `const closingPrice = pos.lastPrice ?? pos.avgPrice` → `closeOf(...).price`. **그 아래 본문 0줄 변경**(`STOP_BELOW_CLOSE` 위치·코어 가드·4분기·파생 사영·하향 금지 비교 전부 그대로).
3. 경고(stderr · 각 1줄 · 해당 티커가 있을 때만) — 기존 `staleCloseTickers` 경고를 대체:
   - `source === 'OBSERVED'` → `⚠️ 종가 미검증 — 장중 관측값으로 재배치한다: <티커>(lastPriceAt <KST 시각|없음>) …` (오늘 D봉 없음 · `--no-candles`·수집 실패·데몬 생존일)
   - `mismatch` → `ℹ️ 관측값 ≠ 종가 — 종가로 재배치한다: <티커> 관측 <observed> · 종가 <price> …` (재배치는 맞는 값을 썼으므로 정보성)
4. ⛔ 경고를 근거로 재배치를 건너뛰거나 exit code 를 바꾸지 마라(현행 R3-4 승계 · 어제 손절선 잔존이 더 나쁘다).
5. ⛔ `pos.lastPrice`·`lastPriceAt` 을 고쳐 쓰지 마라(Q3) — 둘은 데몬의 "관측값·관측 시각" 짝이다.
6. F 패스·CA 패스·Y-2 축소 패스(`p.lastPrice` 로 노출 계산)는 **무변경**(§2 비범위).

### R4. `settle-day`

1. 스냅샷 생성·저장 위치와 내용 **무변경**(Q2).
2. 기존 R3 경고 블록(`:267-271`)을 지우고, **캔들·유니버스·채점 블록이 끝난 뒤**(`--no-candles` 분기 밖 · 파일 맨 끝) 포지션마다 `closeOf` 를 계산해 콘솔 1줄씩:
   - `mismatch` → `⚠️ 스냅샷 미실현은 종가 기준이 아니다 — <티커> 관측 <observed> · 종가 <price>`
   - `OBSERVED` → `⚠️ 스냅샷 미실현 종가 미검증 — <티커>(오늘 D봉 없음)`
3. 이 블록의 예외는 삼키고 1줄 로그(정산은 이미 저장됐다 · 캔들 블록과 같은 규약). exit code 무변경.

### R5. 문서

- `ARCHITECTURE.md` §4.3 BR 문단: ③ 을 *"15:35~15:40 종가 패스(관측값 · 표시·폴백용)"* 로 · *"장후 재배치의 종가는 오늘 D봉 `close`(없으면 `lastPrice` + 경고)"* 1문장 · ⚠️ F11 문장 삭제.
- `ARCHITECTURE.md` §6.4: 표 아래 1줄 *"종가 = `engine/summary.mjs::closeOf`(BR-2)"*.
- `CLAUDE.md` `BR` 서술(확정 설계 결정 · P 항목 끝 "15:30~15:40 종가 패스 1회")은 **종결 커밋에서** 교체(⛔ 구현 전 고치지 마라).

## 5. 불변식

- 손절 우선(§6.1)·손절선 하향 금지(`newStop > pos.stopLoss.price`)·`isValidStop`·`STOP_BELOW_CLOSE` 가 다른 분기보다 앞 — **0줄 변경**. 바뀌는 것은 입력값 하나뿐이다.
- `closeOf` 는 재배치·정산이 공유하는 **유일한** 종가 판정이다(사본 금지 · `staleCloseTickers` 삭제).
- 종가 패스는 판정·주문 0건 · KIS 최대 3N/일(승인 범위 그대로).
- `AU-3`: `withKisLastPrice` 의 **대체**를 비교로 되돌리지 않는다 · `G-AU3 ⓒ-2` 무수정 초록 · 이 스펙은 `engine/sync/` 를 건드리지 않는다.
- `gui/main` 은 KIS 에 닿지 않는다(이 스펙은 GUI 코드 0줄).
- 데몬 종료 15:40·tick 예산·limiter·`savePositions` 단일 경로 무변경.
- 캔들 파일은 읽기만 한다(재배치·정산이 캔들을 쓰지 않는다).

## 6. 영향 정리 (요청 3)

| 소비자 | 지금 | BR-2 후 |
|---|---|---|
| `rollover-lines` 손절·익절 재배치 | 15:30:0x 관측값(2/2 종가 아님 · 경고 0) | **오늘 D봉 종가**(정상 자동 패스는 `settle-day` 가 먼저 수집) · 없으면 15:35 관측값 + 경고 |
| `settle-day` 스냅샷 미실현 · 장후 요약 | 15:30:0x 관측값 · 경고 0 | 15:35 관측값(V1 이 맞으면 종가) · 다르면 **경고** · 스냅샷 자체는 무수정(Q2) |
| GUI·웹 장후 보유 현재가 | 15:30:0x 관측값 | 15:35 관측값 · 다음 날 첫 보유 패스가 덮음 |
| `sync-state` 원격 채택 문서 | KIS 잔고 `prpr` 로 대체 | **무변경**(대체 유지). ⚠️ V2 가 애프터마켓 반영을 보이면 16:00 이후 동기화가 그 값을 싣는다 — 관측값 축이고 `lastPriceAt` 을 안 바꿔 `build-plan` 이 재조회하므로 매매 판정 영향 없음 · 별도 후보 판단은 V2 결과 뒤 |
| 일일 손실(`BZ`) · `build-plan` 코어 예약 | 장중 신선 시세 · `lastPriceAt` ≥ 08:30 검사 | 무변경 |

**손절선 방향:** 종가가 관측값보다 높으면 국면 재계산 손절선이 더 높아질 수 있다(상향 — 허용 방향). 낮으면 재계산이 기존 값을 못 넘어 유지(하향 금지가 막음)되고, 종가 ≤ 손절선이면 `STOP_BELOW_CLOSE` 가 **맞게** 발동한다 — 지금은 관측값이 손절선 위에 있다는 이유로 이 예약이 빠질 수 있다(안전 방향 교정).

## 7. 비용 · 토큰 영향 (제0원칙)

- **KIS: ±0/일.** R1 은 시각만 옮긴다(N회 · 최대 3N — 2026-10-08 승인 범위 그대로). R2~R4 는 `settle-day` 가 이미 받은 캔들 파일을 읽는다.
- 실측 V2: **1회성 수동 약 6건**(Q4).
- **LLM: +0회/일**(전부 룰).
- Supabase·파일 쓰기: 증감 없음(종가 패스 저장 1회 그대로 · 재배치·정산은 기존 쓰기만).
- 기각한 (a) 를 고르면 **+N/일(최대 ~4N) — 그 경우 별도 승인 필요.**

## 8. 범위 / 비범위

**비범위(⛔ 이 스펙으로 하지 마라):** 스냅샷 재계산·재저장 · 재배치가 `lastPrice` 쓰기 · 텔레그램 경고 신설(콘솔·stderr 만 — 재배치가 맞는 값을 쓰므로 경보 가치 낮음) · Y-2 축소 패스의 가격 원천(노출 밴드 ×1.2 판정이라 1% 미만 차이는 무의미 · CLAUDE.md Y-2 조항) · `sync-state` 대체 로직 · 특수 거래일(수능 등 장 시간 변경일) 달력 — 기존 고정 시각 달력의 한계 그대로 · 종가 패스 폐지(표시값 축이 남는다).

## 9. 사용자 판정 (Q) — ✅ 2026-10-26 전부 권장안(사용자: "권장대로 가도 문제 없는지 체크하고 문제없으면 진행해")

| Q | 질문 | 선택지 | 권장 |
|---|---|---|---|
| **Q1** | 종가 원천 | (a) 지연+안정 확인(+N/일 · 승인) · (b) D봉만 · (c) 응답 필드 · **(d) D봉 주 원천 + 15:35 지연 + 대조 경고** | **(d)** — KIS ±0 · 재배치가 이미 쓰는 파일·규칙 재사용 |
| **Q2** | `settle-day` 스냅샷이 종가와 다를 때 | **(A) 경고만** · (B) 스냅샷을 캔들 뒤로 이동(옛 B안 기각 사유 1·2 재발) · (C) 캔들 뒤 스냅샷 재저장 | **(A)** — 표시 축 · 15:35 지연으로 드물어진다. V1 이 15:35 도 틀리다고 보이면 (C) 로 재판정 |
| **Q3** | 재배치가 `lastPrice` 를 D봉 종가로 고쳐 쓸 것인가 | 쓴다 · **쓰지 않는다** | **쓰지 않는다** — 관측값·관측 시각 짝을 깨지 않는다 · 다음 날 첫 보유 패스가 덮는다 |
| **Q4** | 착수 선결 실측 V2(16:30 이후 수동 KIS 약 6건 1회) | **승인** · 생략(오염 가정으로 16:00 조건을 무조건 넣음) | **승인** — 실측 몇 분이 규칙 하나를 결정한다 |
| **Q5** | D봉이 없는 날(미검증) 경고 | **무조건 경고** · 15:35 이후 관측이면 침묵 | **무조건** — "15:30 이후 = 종가" 가정이 이번에 틀렸다 · 그 날은 드물다(`--no-candles`·수집 실패) |

## 10. 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| V2 실측 수행·기록(§1.2) | 사용자(명령은 `docs/COMMANDS.md` · trading-engineer 가 명령 준비) |
| R1~R5 구현 + `G-BR2-*` + 역주입 | trading-engineer |
| 화면 | **불필요**(값만 바뀐다) |
| 구현 리뷰 — 재배치 입력 원천 · 🚨 예외 없이 | code-reviewer |
| 커밋 · BR/BR-2 아카이브 · CLAUDE.md BR 서술 교체 | git-release-manager (사용자 요청 시) |

## 11. 게이트 (`scripts/test-gate.mjs` · async 는 `await check` · 역주입은 **exit code 로만** · 함수 경계는 진짜 줄바꿈)

| ID | 종류 | 단언 | 역주입(빨개져야 한다) |
|---|---|---|---|
| G-BR4 (갱신) | 값 | `closingPassDue`: CLOSED·1534→false · 1535→true · 1539→true · 1540→false · 나머지 현행 단언 유지 · `CLOSING_PASS_START_HHMM === 1535` | 하한 조건 삭제 |
| G-BR2-1 | 값 | `closeOf`: 오늘 D봉 81700(앞 봉 80000)·관측 81400 → `{price 81700, CANDLE, mismatch true}` · 관측 81700 → mismatch false · 마지막 봉 어제 → `{81400, OBSERVED}` · `null`·`[]` → OBSERVED · close `0`·`NaN`·문자열 → OBSERVED · 앞 봉 대비 +40% → OBSERVED · 봉 1개뿐 → OBSERVED · `lastPrice` 부재+D봉 없음 → `avgPrice` | 신선도(`date === todayYmd`) 조건 삭제 |
| G-BR2-2 | 값(임시 `STOCK_ROOT` · `G-F7` 하네스 방식) | `rollover-lines` 실행: 평단 80000·손절 77000·관측 77500·오늘 D봉 76900 → `eodExit.reason === 'STOP_BELOW_CLOSE'` · 관측 81400·D봉 81700(수익 0~6% 분기) → 새 손절 = `floorToTick(81700×(1+pct))` · D봉 없음 → 관측값 기준 + stderr `종가 미검증` · 모든 경우 새 손절 ≥ 기존 손절 · `positions.json` 의 `lastPrice` 불변 | `closingPrice` 를 `pos.lastPrice ?? pos.avgPrice` 로 원복 |
| G-BR2-3 | 배선 grep | `rollover()` 본문에 `closeOf(`(또는 그 결과 변수) 로 `closingPrice` 대입 1건 · `pos.lastPrice ?? pos.avgPrice` 0건 · 리포 전역 `staleCloseTickers` 0건 · `settle-day.mjs` 의 `closeOf(` 위치 > `fetchUniverseCandles` 위치 · 그 호출이 `--no-candles` `if` 블록 밖 · `rollover-lines`·`settle-day` 에 `writeJSON(candleFilePath` 0건 | `settle-day` 의 `closeOf` 호출을 스냅샷 저장 앞으로 이동 |
| (기존) | — | `G-BR1~3·5·6` · `G-AU3 ⓒ-2` · `G-F7` · `G-M4b` · `G-M44` · `G-CA*` · `G-Y2*` · `test-supabase-mirror` **무수정 초록** | — |

Linux 기준선: O-3 1건 ❌ 외 전부 초록(CLAUDE.md 함정 절).

## 12. 검증 방법

명령은 [`docs/COMMANDS.md`](../COMMANDS.md) 를 실행 직전에 연다.

1. **착수 전 V2**(§1.2) — 결과를 §1.2 에 기록하고 분기 확정.
2. `node scripts/test-gate.mjs` — 위 게이트 초록 · 역주입 4건 exit code 빨강 · 결과를 리뷰에 첨부.
3. `rollover-lines --preview`(임시 `STOCK_ROOT` 아님 — preview 는 저장하지 않는다)를 `settle-day` **전**에 돌려 `종가 미검증` 경고가 나는지(오늘 D봉 없음 경로).
4. **보유가 있는 거래일 실물(paper):** ① 데몬 로그 `종가 패스 1회차` 시각이 15:35:0x ② 장후 자동 패스 뒤 `rollover-<날짜>.log` 의 변경 문구 `종가=` 값과 `state/candles/<티커>.json` 오늘 D봉 `close` 일치 ③ `lastPrice`(15:35 값) = D봉 종가면 경고 0 · 다르면 `관측값 ≠ 종가` 1줄 + `settle-day` 경고 1줄(**V1 판독** — 2회 이상 불일치면 Q2 (C) 재판정) ④ 15:40 정상 종료.
5. 실물 1회 통과 + V1 판독 기록 → BR·BR-2 함께 아카이브 · 백로그 🔬 ③ `BR` 행 삭제.

✅ **BR-2 §12-4 실물 통과 2026-10-27(mini_pc · 보유 `028050` 16주):** ① 데몬 `15:35:00 종가 패스 1회차 — 갱신 1건` ② `state/candles/028050.json` 오늘 D봉(updatedAt 15:50:30 · 251봉) close **62,200** = `positions.json` `lastPrice` **62,200**(15:35:00) ③ 일치 → `관측값 ≠ 종가` 0 · settle-day 경고 0(V1 불일치 0회 · Q2 (C) 재판정 불요) ④ `15:40 도달 — 데몬 종료` · KOSPI100 보유(`kospi100:true`)의 `COLLECTED_LATE` 0. ⓘ ② 의 *"rollover 로그 `종가=` 문구"* 는 손절 갱신 **실패** 줄에만 찍힌다(`rollover-lines.mjs` 412·433·480) — 이날은 `MAX_HOLDING_DAYS` 예약만이라 없음이 정상이고 대조는 D봉 파일로 했다. V4 는 같은 날 07:30 통과. → BR·BR-2 함께 종결.

## 13. 리스크

- **재배치 결과가 바뀐다**(의도 · 손절선 축). 리뷰어는 `rollover()` 본문 diff 가 `closingPrice` 한 줄인지, 하향 금지 비교가 그대로인지 본다.
- **수동 재배치를 `settle-day` 전에 누르면** D봉이 없어 관측값 + 경고로 돈다(현행과 같은 값 · 하루 1회 가드 때문에 다시 못 돈다). 경고가 그 사실을 드러낸다.
- **V2 오염 + 늦은 정산**은 §1.2 분기가 막는다 — V2 를 건너뛰면 이 구멍이 열린 채 출하될 수 있어 착수 선결로 둔다.
- 수정주가(`FID_ORG_ADJ_PRC=0`): 오늘 봉은 당일 실제 가격이라 영향 없음 · 권리락일 과거 봉 재조정은 `priceIsSane` 앞 봉 대비 ±30% 안이면 통과(정상) · 넘으면 미검증 경로(경고).

> 본 문서는 자동매매(모의) 시스템의 개발 스펙이며 투자 자문이 아니다.
