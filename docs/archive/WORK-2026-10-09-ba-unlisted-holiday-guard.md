# 스펙: 후보 `BA` ③ — 달력에 없는 임시공휴일에 **옛 시세로 계획이 만들어지지 않게** (2단계 세션 날짜 확인)

- **상태:** ✅ **종결 (2026-10-21)** — 구현·리뷰(차단 0)·커밋 `932e2df`(2026-10-09) · 실측 `M1` 통과(10/09 휴장) · **`M2` 통과(10/21 mini_pc · §7 결과)** · 사용자 판정 §8 Q1~Q4 완료(전부 권고안).
- **출처:** 백로그 `## 후보 BA` ① 판정(2026-10-09 · 1단계는 막지 못한다) · [`AW` 스펙](WORK-2026-09-25-aw-holiday-misjudge.md) §1.1·§1.2-1·§9 첫 항.
- **토큰 영향:** LLM 호출 **+0회/일** (날짜 문자열 비교 1회가 판정 전부다).
- **비용 영향 (제0원칙 · ⚠️ 승인 필요 — Q1):** KIS **+2건/일**(`build-plan` 1 · `apply-plan` 1) · 일시 오류 재시도 시 **최대 +4건/일** · 시세를 조회할 후보가 0건인 날(DOWNTREND 등)은 **+0**. 전부 2단계 안이라 데몬 가동 중 **KIS 임대 guest 칸**으로 나간다(`BG-2`). 유료 인프라·의존성 0.

---

## §0. 목적

달력이 개장이라는데 실제로는 휴장인 날, 2단계가 **동결된 직전 거래일 시세**로 가격선을 긋고 계획을 저장하는 경로를 막는다 — 차단 대상은 **계획 생성(신규 진입)뿐**이다.

---

## §1. 사실관계

| # | 사실 | 근거 |
|---|------|------|
| 1 | 휴장일 `inquire-price` 는 직전 거래일 값이 **전 필드 동결** — `open > 0` 이라 `quoteIsLive` 를 통과한다 | `AW` §1.1 (2026-09-25 실측) |
| 2 | 휴장일 `inquire-index-price` = 직전 거래일 종가·`acml_vol` 그대로 · `inquire-index-daily-price`(기준일 오늘) 최신 `stck_bsop_date` = **직전 거래일**(오늘 봉 없음) | 백로그 `BA` ① (2026-10-09 10:59 실측) |
| 3 | `market-indicators.mjs:197` 의 `asOfDate` 는 **PC 시계** → `premarket.mjs:383` 의 *"오늘 판정인가"* 는 휴장일에도 참 | 코드 |
| 4 | 응답 데이터를 보는 1단계 검사는 `assertCandlesFresh`(`MAX_CANDLE_STALE_DAYS = 7`)뿐 — 하루 묵은 봉은 통과 | `market-indicators.mjs:145-158` |
| 5 | **거래일 종목 일봉에는 08:30 에 이미 오늘 날짜 봉이 붙고, 장중에는 부분 봉이다** | CLAUDE.md `BD` 조항 (2026-09-28 관측) |
| 6 | `getCandles(ticker, { from, to })` 는 이미 `engine/kis/quote.mjs` 에 export 돼 있고 limiter·타임아웃(15초)을 통과한다 · 실패는 throw(`transient` 표시 없음) | `engine/kis/quote.mjs:142-192` |
| 7 | 가격이 계획으로 흘러가는 지점은 `build-plan`(코어 루프 `:1265` · 새틀라이트 루프 `:1364`)과 `apply-plan`(가격 sanity 블록 `:668`) — `quoteIsLive` 도 이 세 곳에 선다(`G-AG10`) | 코드 |
| 8 | `apply-plan` 가격 sanity 블록은 `!skipPriceCheck && errors.length === 0 && plan.candidates?.length` 일 때만 돈다 · 오류는 **계획 전체 exit 1** | `apply-plan.mjs:668` |
| 9 | 2단계에서 후보가 있는데 전부 빠지면 `premarket` 이 `formatScreeningFailure` 로 **사유 코드별 집계**를 텔레그램에 싣고 실패한다 · 후보 0건이면 빈 계획(정상) | `premarket.mjs:130-148` · `:495-499` |
| 10 | `apply-plan` 실패의 텔레그램은 *"계획 검증 — 종료 코드 1"* 뿐이다(사유는 stderr → GUI) · 2단계 알림 문구는 `AV` 소유 | `premarket.mjs:307-309` |
| 11 | `AW-2`(데몬 반대 방향 경보)는 보유·관심 **3종목 이상**의 두 시점 거래량이 있어야 판정한다 → 보유 < 3 이고 계획이 없으면 **침묵** | `engine/sessionWatch.mjs` · `AW` §2.7 |
| 12 | `AW` §6 승계: *"⛔ 반대 방향 판정으로 매매를 막지 마라"* — `AW-2` 의 `observe` 결과는 어떤 분기도 바꾸지 않는다 | `AW` §6 · `daemon.mjs:336-349` |

---

## §2. 판별 축 비교

오판 방향의 대가부터 고정한다:

| 오판 | 무슨 일 | 대가 |
|------|--------|------|
| **거짓 차단**(거래일인데 휴장으로 판정) | 그날 계획 0 = **신규 진입 0** · 손절 감시 무영향 | 판별자가 체계적으로 틀리면 **매 거래일 신규 진입 영구 0** — 그래서 **거래일 쪽 성질이 실측으로 닫혀 있어야** 한다 |
| **거짓 통과**(휴장인데 개장으로 판정) | 동결 시세로 진입 창이 그어진 계획 저장 → 데몬이 그 창 안의 동결가로 매수 주문 → 시장 닫힘 거부 반복 · **코어 후보가 있으면 `consumedOnDate` 가 찍혀 그 달 코어 소실** | 드묾(연 0~1일) · 하지만 조용하다 |

| 축 | 원리 | KIS | 거래일 쪽 실측 | 휴장일 쪽 실측 | 판정 |
|----|------|-----|---------------|---------------|------|
| **(a1) 종목 일봉에 오늘 봉이 있는가** (기준 종목 1건 · `from=to=오늘`) | 정규장 세션이 있으면 **오늘 날짜의 일봉 행**이 있다 | +1/검사 | ✅ **닫힘**(`BD` — 08:30 부터 존재 · 장중 부분 봉) · 범위 형태(`from=to`)만 `M2` | ⏳ `M1`(오늘 가능) | ✅ **권장** |
| (a2) 지수 일봉에 오늘 봉이 있는가 (KOSPI) | 같음 · 거래정지가 없다 | +1/검사 | ⏳ 미측정(10/12 09:03 이후) | ✅ 닫힘(사실 2) | 차선 — `getIndexCandles` 가 CLI 파일 안 비공개 함수라 **이동 리팩터가 1단계 경로를 건드린다**(BH 게이트 영향). (a1) 의 `M1` 이 실패하면 이쪽으로 개정 |
| (b1) 2단계 안에서 `volumeVerdict` 2회 조회 | 두 시점 거래량 변화 | +2/검사 | 미측정(`AW` §10-5 미충족) | ✅ | ❌ 2단계를 **2분 늦춘다**(09:03 → 09:05+ · 진입 창 지연) · 거래일 증가 실측이 아직 없다 |
| (b2) 데몬 `AW-2` 판정을 파일로 받아 2단계가 읽는다 | 데몬은 이미 시세를 받는다 | 0 | — | — | ❌ 보유 < 3 이면 판정 불가(사실 11 · **보유 0 인 날이 가장 흔하다**) → 미판정을 어느 쪽으로 접든 틀린다 · 데몬→스크립트 새 파일 계약 · `AW` §6 ⛔ 와 정면 충돌(사실 12) |
| (c) 동결 스냅샷 동등성 (`q.volume === 직전 D봉 거래량` · 0건) | 휴장일 시세 = 직전 세션 최종값 | 0 | 동등 우연 ≈ 0 | ⏳ 종목 `acml_vol` 과 수정주가 일봉 거래량의 동일성 미측정 | ❌ **코어 후보에는 직전 D봉 참조가 없다**(팩터 스냅샷 경로) → 코어가 뚫리면 사실 7 의 "한 곳만 막으면 코어가 뚫린다" 재현 · 액면분할일 수정 거래량 불일치 |
| (d) `asOfDate` 를 응답 날짜로 | — | 0 | — | — | ⛔ 금지(백로그 ③ 주의 · 1단계는 막을 대상이 아니다 — §3) |
| (e) `assertCandlesFresh` 를 "최신 봉 = 어제 거래일" 로 | 달력 기준 | 0 | — | — | ⛔ 금지 — 원천이 달력이라 **임시공휴일을 못 잡는 같은 축** |

**권장: (a1).** 근거 — ① 거래일 쪽 성질(오늘 봉 존재)이 **이미 실측된 유일한 축**이라 거짓 차단의 체계적 위험이 닫혀 있다. ② 양의 증거(오늘 세션의 데이터 행)를 본다 — 수준·동등 비교가 아니다. ③ 기존 export 함수 1개 재사용 · 1단계 무접촉. ④ 코어·새틀라이트를 **하루 단위 1회 판정**으로 함께 막는다.

⚠️ **(a1) 은 `quoteIsLive` 와 다른 축이다** — `quoteIsLive` 는 *"현재 세션의 시가가 형성됐나"*(장전 08:30 에는 거짓), (a1) 은 *"오늘 세션이 있나"*(거래일 08:30 에도 참). 둘 다 서야 한다. ⛔ (a1) 을 `quoteIsLive` 안에 넣지 마라(`G-AG9` 함수 본문 단언 유지).

---

## §3. 차단 범위

| 대상 | 판정 | 근거 |
|------|------|------|
| **2단계 계획 생성** (`build-plan`·`apply-plan`) | ✅ 막는다 | 동결 시세가 **돈이 되는 유일한 자리**(`premarket.mjs::runStage2` 주석 *"여기서만 가격이 돈이 된다"*) |
| 1단계 국면 판정 (`market-indicators`·`decide-regime`·`screen-candidates`) | ❌ 막지 않는다 | 휴장일 지표 = **직전 거래일 종가 기준**이고 그 사이 세션이 없었으므로 **다음 거래일 아침의 지표와 같은 정보**다 — 국면이 틀린 것이 아니다. 막으면 `regime.json` 이 어제 날짜로 남아 데몬 기동 시 손실 한도 고정(`BG-3`)의 입력을 흔든다 |
| 데몬 자동 START · 손절·익절·EOD | ❌ 막지 않는다 | CLAUDE.md 전반 원칙(대가가 손절 감시) · `AW` §6 승계 |
| `AW-2` 경보 | 무변경 | 별개 축(증상 알림) — BA 는 그 판정을 **읽지 않는다** |

---

## §4. 변경 대상

- `engine/sessionWatch.mjs` — 순수 함수 `sessionBarVerdict(bars, todayYmd)` 추가(**import 0 유지**).
- `scripts/build-plan.mjs` — `export const SESSION_REF_TICKER = '005930'` · `export async function confirmSessionToday()`(조회 + 재시도 1회 + 판정) · 첫 시세 조회 전 1회 호출 · 사유 코드 `SESSION_NOT_CONFIRMED` 1건(기존 사유 라벨 소유처에 라벨 추가).
- `scripts/apply-plan.mjs` — 가격 sanity 블록 첫머리에서 `confirmSessionToday` import 호출(사본 금지 · `getPriceRetryOnce` 와 같은 import 패턴).
- `scripts/test-gate.mjs` — `G-BA1`~`G-BA4`.
- `docs/ARCHITECTURE.md` §2.2 KIS 집계 문장 — 2단계 `≤20건` → `≤22건(+세션 확인 2 · 재시도 시 +2)`.
- **마이그레이션: 불필요** — 상태 파일·스키마 변경 0.
- ⛔ 무변경: `quoteIsLive`(본문) · `market-indicators.mjs`(`asOfDate`·`assertCandlesFresh`·`MAX_CANDLE_STALE_DAYS`) · `decide-regime.mjs` · `premarket.mjs` · `engine/calendar.mjs` · `engine/daemon.mjs` · `engine/kis/*` · `gui/*` · Supabase.

---

## §5. 규칙

**R1 — `sessionBarVerdict(bars, todayYmd)` → `'LIVE' | 'STALE' | 'UNKNOWN'`** (⛔ 순서 고정)
1. `typeof todayYmd !== 'string'` 이거나 `/^\d{8}$/` 불일치 → `'UNKNOWN'`.
2. `!Array.isArray(bars)` → `'UNKNOWN'`.
3. `bars.some((b) => b?.date === todayYmd)` → `'LIVE'`. (문자열 **정확 일치** · ⛔ `>=`·`Number()` 변환·`startsWith` 금지)
4. 그 밖(빈 배열 · 과거 날짜만) → `'STALE'`.

**R2 — `confirmSessionToday()`** (build-plan.mjs · export)
1. `todayYmd = kstParts().isoDate` 에서 `-` 제거. ⛔ `new Date().getFullYear()` 류 로컬 시각 금지(PC TZ 의존).
2. `bars = await getCandles(SESSION_REF_TICKER, { period: 'D', from: todayYmd, to: todayYmd })`.
3. 예외 → **2초 뒤 1회 재시도**(분류 없음 — `getCandles` 는 `transient` 를 달지 않는다 · `BE-2` 의 2초와 같은 값 · 상수 재사용). 재실패 → `{ verdict: 'UNKNOWN', error: 메시지 앞 200자 }`.
4. 성공 → `{ verdict: sessionBarVerdict(bars, todayYmd), barDates: bars.map(b => b?.date ?? null).slice(0, 5) }`.
5. ⛔ 달력(`isTradingDay`·`marketPhase`)을 보지 마라 — 판정 원천이 달력이면 같은 축이다. ⛔ 시각 리터럴 금지. ⛔ `quoteIsLive`·`open`·`volume` 을 보지 마라.

**R3 — `build-plan` 배선**
1. 이번 실행에서 **시세를 조회할 후보(코어 + 새틀라이트)가 1건 이상일 때만**, **첫 `getPriceRetryOnce` 호출 전에 1회** `confirmSessionToday()` 를 부른다. 0건이면 부르지 않는다(KIS +0 · 빈 계획 경로 무변경).
2. `verdict !== 'LIVE'`(= `STALE`·`UNKNOWN` 둘 다) → 남은 **모든** 후보(코어·새틀라이트)를 `SESSION_NOT_CONFIRMED` 로 skip · **시세 조회 0건**으로 루프를 건너뛴다. 사유 본문: `STALE` = `오늘(<YYYY-MM-DD>) 정규장 세션 미확인 — <ticker> 일봉에 오늘 봉 없음 (최신 <barDates[0] ?? '없음'>) · 달력에 없는 휴장일일 수 있다` · `UNKNOWN` = `오늘 정규장 세션 확인 조회 실패 (<error>)`.
3. 라벨(텔레그램 집계에 실림 — 사실 9): `정규장 미확인(휴장 의심·조회 실패)`. ⛔ 정지 지시·HOLIDAYS 자동 수정 문구 금지.
4. 결과: 후보 > 0 이면 `accepted === 0` → 기존 `formatScreeningFailure` 경로로 2단계 실패 + 텔레그램 1건(**새 알림 경로 0**).

**R4 — `apply-plan` 배선** (마지막 게이트 · 사람·LLM 초안 방어)
1. 가격 sanity 블록(사실 8 의 조건) **첫머리, 후보 루프 전**에 1회 `confirmSessionToday()`.
2. `verdict !== 'LIVE'` → `push('session', <R3-2 와 같은 본문>)` 후 **후보 루프를 돌지 않는다**(시세 조회 0) → 기존 오류 경로로 **계획 전체 exit 1** · 계획 파일·`consumedOnDate` 무기록.
3. `--no-price-check` 면 검사하지 않는다(그 플래그의 기존 의미 = KIS 를 건너뛴다 · 검증·테스트 전용).

**R5 — fail 방향: `UNKNOWN` = 차단(fail-closed)** (Q2 · 기획 권고)
- 근거 ① **휴장일 모의 서버는 타임아웃이 평상시다**(`AW` §1.1 결론 3) — fail-open 이면 바로 그날 조회가 실패해 **가드가 무력화**된다. `M1` 에서 휴장일 응답이 빈 배열이 아니라 `rt_cd` 오류로 오면 fail-open 은 **가드 전체를 0으로** 만든다(⛔ 메시지 파싱으로 "자료 없음" 을 가르지 마라).
- ② 대가가 **신규 진입 0** 뿐이다(손절 감시 무영향) — `apply-plan` 은 이미 시세·현금 조회 실패에 fail-closed 다(같은 결).
- ③ 복구 경로가 있다 — 거래일 거짓 차단이면 사용자가 2단계를 수동 재실행(`AH` 게이트: 오늘 계획 없음 → `DEADLINE` 전까지 허용).
- ⚠️ `BB`(가드 판독 실패 ≠ 거부)와 방향이 반대인 이유: `BB` 가 막는 것은 **데몬 기동 = 손절 감시**이고 이것은 **계획 생성**이다.

---

## §6. 불변식

1. **손절·익절·트레일링·일일손실·EOD·데몬 기동은 이 판정에 영향받지 않는다**(`engine/` 무변경).
2. **1단계 산출물(`regime.json`·`premarket-stage1-*`)은 무변경.**
3. **`quoteIsLive` 는 시가 단독 판정 그대로**(`G-AG9`·`G-AG10` 초록).
4. **판정 원천은 KIS 일봉 행의 날짜 하나** — 달력·시각·거래량·시가를 섞지 않는다.
5. **KIS 추가: 2단계 실행 1회당 build-plan ≤2 · apply-plan ≤2 · 후보 0건이면 0.**
6. **`LIVE` 가 아니면 계획 파일은 생기지 않는다**(후보 ≥1 일 때).
7. 시각 리터럴 신설 0 · 상태 스키마 변경 0.

---

## §7. 실측 — 착수·커밋 조건

| ID | 언제 | 무엇을 | 통과 조건 | 실패 시 |
|----|------|--------|----------|--------|
| **`M1`** ⏰ **착수 전** | **2026-10-09(금 · 휴장) 자정 전** — 놓치면 **12/25** | `STOCK_ROOT=<임시>` 로 `getCandles('005930', { period:'D', from:'20261009', to:'20261009' })` 원시 응답 1건(`rt_cd`·`msg1`·`output2` 길이·날짜) + 대조로 기본 범위 1건(최신 `stck_bsop_date`) | 오늘(`20261009`) 날짜 행 **0건**(빈 배열이든 `rt_cd` 오류든 — R5 로 둘 다 차단) | 오늘 날짜 행이 있으면 (a1) 폐기 → (a2) 로 개정(기획자 복귀) |
| **`M2`** 커밋 전 | **10/12(월) 09:03 ~ 09:20** (데몬 가동 중이면 2단계 브리핑 로그로 대신 · ⛔ 별도 KIS 수동 호출을 데몬과 겹쳐 돌리지 마라 — 가동 중이면 장후에 같은 범위로 조회해 오늘 행 존재만 확인) | 같은 호출(`from=to=20261012`) | `20261012` 행 **1건 이상** | `from=to` 범위가 오류면 `from = 오늘 − 10일` 로 개정 |
| (부수 · 비차단) | 10/12 08:00 1단계 직후 | 지수 일봉(기준일 오늘)에 `20261012` 행이 붙는가 | 기록만 | 붙으면 `market-indicators` 의 이평이 자리표시 봉을 먹는 `BD` 유사 결함 → **새 후보로 등록**(이 스펙 범위 밖) |

**실측 대장 행 초안** (커밋 시 백로그 대장 ① 에 함께 더한다):

| 언제 | 후보 | 무엇을 본다 | 정본 |
|------|------|-------------|------|
| **10/12(월) 09:03 이후** | `BA` | 거래일 같은 호출에 오늘 날짜 행 존재(`M2`) · 08:00 지수 일봉 오늘 행 유무(부수) | [`BA`](WORK-2026-10-09-ba-unlisted-holiday-guard.md) §7 |

✅ **`M1` 결과 (2026-10-09 11:09 KST · 휴장 · 회사 PC · 읽기 전용 직접 호출 · 상태 파일 무접촉) — 통과.**
- `from=to=20261009` → HTTP 200 · `rt_cd 0` · `MCA00000 정상처리` · **`output2` 1건 = `20261008`**(종가 263000 · 시가 269500 · 거래량 21259056) · `output1.stck_prpr` 263000.
- 대조 `from=20260929 to=20261009` → 7건 · 최신 `20261008`.
- 🚨 **범위 밖 직전 거래일 행이 온다 — 빈 배열이 아니다.** 그래서 판정은 **행 존재·길이가 아니라 날짜 정확 일치**여야 하고 R1-3 이 이미 그렇다. ⛔ `bars.length > 0` 으로 줄이지 마라(이 응답이 그대로 `LIVE` 가 된다). **`G-BA1` 픽스처에 이 원시 형태(`[{date:'20261008'}]` · today `20261009` → `STALE`)를 넣는다.**
- 오류 응답(`rt_cd≠0`) 경로는 이날 관측되지 않았다(R5 는 그대로 유효).

✅ **`M2` 결과 (2026-10-21 수 · DOWNTREND · 하락장 매핑 켜진 mini_pc · 데몬 가동 중이라 2단계 로그로 갈음 · 수동 KIS 호출 0) — 통과.**
- 10/12 이후 첫 관측일이다 — 그 사이 거래일은 하락장 매핑 도입(`CN-4` · 10/20 장후) 전 DOWNTREND 라 2단계가 세션 확인 **전에** 빈 계획으로 끝났다.
- 09:03 2단계에서 새틀라이트 배정 루프가 돌았고 `000650` 이 `STATUS_EXCLUDED`(투자경고)까지 갔다. 그 검사는 `sessionLive()`(= `confirmSessionToday()` → `005930` `from=to=20261021`) **뒤**이고 비-LIVE 면 시세 조회 없이 `SESSION_NOT_CONFIRMED` 로 끝나므로 → **verdict `LIVE` = 오늘(`20261021`) 행 1건 이상**. 2단계 로그 `SESSION_NOT_CONFIRMED` **0건**(§11-4 거짓 차단 0).
- ⚠️ 판정은 **추론**이다 — LIVE 경로는 로그 줄을 남기지 않는다(R2 설계대로 · 원시 `barDates` 미기록). 실패 방향(STALE·UNKNOWN)은 사유 본문을 남기므로 0건이 곧 증거다.
- 부수(지수 일봉 오늘 행) — 미관측(1단계 로그에 해당 줄 없음 · 비차단 · 기록만).
- 그날 2단계는 다른 이유로 실패했다(정원이 뒤에서 제외될 후보에 먼저 소진 · 후보 `CQ`) — 이 스펙과 무관.

⚠️ **검증 불가 전제 `P-BA0`:** *"달력에 없는 임시공휴일에도 KIS 는 등재 휴장일과 같은 응답을 준다"* — KIS 는 실제 거래소 일정을 안다(우리 달력이 모를 뿐)는 가정이다. 실발생 전에는 재현 불가 · `AW` §1.1 이 추석으로 같은 가정을 썼다.

---

## §8. 사용자 판정 필요 (구현 전)

> ✅ **사용자 판정 완료 (2026-10-09) — Q1~Q4 전부 기획 권고안.** Q1 승인(KIS +2/일 · 재시도 최대 +4) · Q2 `UNKNOWN` = **차단** · Q3 BA 계획 생성 차단은 `AW` §6 조항 **범위 밖** · Q4 **두 곳**(build-plan + apply-plan). ⛔ 재추론 금지.

1. **Q1 — 제0원칙:** KIS **+2건/일**(재시도 시 최대 +4 · 후보 0건이면 0)을 승인하는가.
2. **Q2 — 조회 실패 방향:** `UNKNOWN`(조회 실패)을 **차단**(기획 권고 · R5)으로 하는가, **통과**로 하는가. 통과면 휴장일 서버 타임아웃이 가드를 무력화한다.
3. **Q3 — `AW` §6 ⛔ *"반대 방향 판정으로 매매를 막지 마라"* 의 범위 확인:** 이 조항은 **데몬(`AW-2`)의 판정**에 대한 것이고, BA 의 **2단계 계획 생성 차단(다른 판별자 · 신규 진입만)** 은 그 조항 밖이라고 보는가. (아니라면 BA 는 차단 없이 알림만으로 축소된다 — 그때 거짓 통과의 대가 §2 는 남는다.)
4. **Q4 — 2중 배치:** `build-plan`(알림 사유가 텔레그램에 실림) + `apply-plan`(마지막 게이트) **둘 다**인가(권고 · `quoteIsLive` 와 같은 배치), `apply-plan` 하나인가(KIS +1 · 대신 알림이 *"종료 코드 1"* 로 흐려진다 — 사실 10).

---

## §9. 배정

| 작업 | 담당 |
|------|------|
| `M1`·`M2` 실측 (원시 응답 기록 → 이 스펙 §7 에 결과) | `trading-engineer` (⛔ 실데이터 루트 금지 · `STOCK_ROOT` 임시) |
| `sessionBarVerdict`(R1) · `confirmSessionToday`(R2) · build-plan 배선(R3) · apply-plan 배선(R4) · ARCHITECTURE §2.2 1문장 | `trading-engineer` |
| `G-BA1`~`G-BA4` + 역주입 | `trading-engineer` |
| 리뷰 (`guess:` UNKNOWN 접힘·날짜 비교 · `money:` 코어 경로 누락·`consumedOnDate` · `ratelimit:` guest 임대 · 후보 0건 무호출 · `bug:` KST 날짜 · `stoploss:` engine 무접촉) | `code-reviewer` (`apply-plan` 은 매매 게이트라 필수) |
| 표시 | 없음 — `dashboard-designer` 배정 없음(화면 변경 0) |
| 커밋 1건 + 대장 행 · 종결 시 CLAUDE.md ⛔ 1줄(아래) | `git-release-manager` (사용자 요청 시) |

**종결 시 CLAUDE.md 헤더 후보 조항:** *⛔ 2단계 세션 확인(`sessionBarVerdict`)을 달력·시각·거래량으로 바꾸지 마라 · `quoteIsLive` 안으로 합치지 마라 · `UNKNOWN` 을 통과로 접지 마라 (`BA`).*

---

## §10. 게이트 (`G-BA*`) 초안

> 역주입은 **exit code 로만** 판정 · 함수 경계는 진짜 줄바꿈/앵커(CRLF 주의) · 소스 grep + 값 단언 병행.

| ID | 재는 것 | 역주입 → 빨강 |
|----|--------|--------------|
| **G-BA1 판정 값** | `sessionBarVerdict`: (`[{date:'20261012'}]`,`'20261012'`)=`LIVE` · (`[{date:'20261008'},{date:'20261012'}]`)=`LIVE` · `[]`=`STALE` · **휴장 실측 픽스처** `[{date:'20261008'}]`/`'20261009'`=`STALE` · `null`·`undefined`·`{}`·`'x'`=`UNKNOWN` · today `'2026-10-12'`·`20261012`(숫자)·`''`=`UNKNOWN` · `[{date:20261012}]`(숫자 날짜)=`STALE` · `[null]`=`STALE` · `sessionWatch.mjs` import 0 유지 | `===` → `>=` 비교 ⇒ `[{date:'20261013'}]` 이 LIVE · 빈 배열 → LIVE · 배열 검사 삭제 ⇒ `null` 이 던짐 |
| **G-BA2 build-plan 배선(소스)** | `confirmSessionToday(` 호출 1건 · 코어 루프의 첫 `getPriceRetryOnce(` **앞** · 새틀라이트 루프 첫 `getPriceRetryOnce(` **앞** · `verdict !== 'LIVE'` 분기에서 두 루프 모두 skip(`SESSION_NOT_CONFIRMED`) · `confirmSessionToday` 본문에 `isTradingDay`·`marketPhase`·`quoteIsLive`·`\.open\b`·`volume`·`/\b\d{1,2}:\d{2}\b/` 0건 · `kstParts` 1건 · `getCandles(` 정확히 2건(최초+재시도) · `SESSION_REF_TICKER = '005930'` 1건 | 호출을 새틀라이트 루프 뒤로 → 빨강(코어가 뚫린다) · `isTradingDay` 추가 → 빨강 |
| **G-BA3 apply-plan 배선(소스)** | `confirmSessionToday` 를 `./build-plan.mjs` 에서 import(사본 `function confirmSessionToday` 0) · 호출이 `if (!skipPriceCheck && errors.length === 0 && plan.candidates?.length)` 블록 안 · 첫 `getPriceRetryOnce(` 앞 · 비-LIVE 분기에 `push(` | 호출을 블록 밖(무조건)으로 → 빨강 · `push` 를 `console.warn` 으로 → 빨강 |
| **G-BA4 범위 금지** | `quoteIsLive` 본문 무변경(`G-AG9` 초록) · `market-indicators.mjs` 의 `MAX_CANDLE_STALE_DAYS = 7`·`kstParts()` 기반 `asOfDate` 그대로 · `engine/daemon.mjs`·`engine/calendar.mjs`·`scripts/premarket.mjs`·`gui/` 에 `sessionBarVerdict`·`confirmSessionToday` 0건 · `engine/calendar.mjs` 에 `fetch(` 0 | `daemon.mjs` 에 `confirmSessionToday` import → 빨강 · `MAX_CANDLE_STALE_DAYS` 를 2로 → 빨강 |

- **값 단언의 한계(정직하게):** `confirmSessionToday` 의 재시도·조회 형태는 KIS stub 없이 값으로 재기 어렵다 — 엔지니어가 `getCandles` 주입 인자(`deps = { getCandles, sleep }` · 기본값 = 실함수)를 두면 **재시도 1회·재실패 UNKNOWN·성공 LIVE/STALE** 을 값으로 잰다(⛔ 가변 전역 setter 금지 · `AW` R3 규약). 주입을 두지 않으면 소스 grep 만 남으니 **주입을 요구한다.**
- 기존 게이트 전건 초록 — 특히 `G-AG9`·`G-AG10`·`G-AW1`·`G-AW2`·`G-N8b`·`G-Z2`·BH 계열.

---

## §11. 검증 방법

1. `M1`(착수 전) · `M2`(커밋 전) — §7.
2. `node scripts/test-gate.mjs` — `G-BA1`~`G-BA4` + 기존 전건 초록 · 역주입 7종 exit code 빨강 확인 후 원복.
3. 픽스처 드라이 실행: `STOCK_ROOT=<임시>` 에서 `apply-plan --no-price-check --no-cash-check` 기존 동작 무변경(검사 미발동) 확인. ⛔ 실데이터 루트 금지(`consumedOnDate` 부작용).
4. 실발동은 재현 불가(`P-BA0`) — `G-BA1` 휴장 실측 픽스처로 갈음. 첫 거래일(10/12 이후) 2단계 정상 완료 = 거짓 차단 0 의 실물 증거(2단계 로그에 `SESSION_NOT_CONFIRMED` 0건).

---

## §12. 크기 · 비범위

- **크기: S** (순수 함수 ~10줄 · 조회 래퍼 ~20줄 · 배선 2곳 · 사유 라벨 1 · 게이트 4).
- ⛔ 비범위: 1단계 차단 · `AW-2` 승격 · 달력 자동 수정 · 지수 일봉 자리표시 봉(부수 관측 결과에 따라 새 후보) · 화면 표시 · 장중 재판정.

> 투자 자문 아님 — 모의투자 도구의 휴장일 방어 스펙이다. 모의투자 성과는 실거래를 보장하지 않는다.
