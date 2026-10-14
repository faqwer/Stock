# 스펙: 후보 CI — 손익 달력 탭 (날짜별 매도 실현 손익 · 웹 + GUI)

> 상태: **스펙 확정** — §Q 1~5 **전부 ★ 권장안 수용(2026-10-14 사용자 판정)** · ✅ **구현·리뷰(1회차 차단 `guess:` 조회 상한 2000 > PostgREST max_rows 1000 → 1000 으로 · 2회차 차단 0)·커밋** · ⏳ GUI 육안·월 합계 대조(백로그 🔬 ②) → 아카이브 · 2026-10-14 · ✅ **종결 2026-10-14 — GUI 육안 통과(사용자 확인 · 열 폭 고정 `4502f00` 포함)**
> 근거 절: [백로그 후보 CI](../WORK-NEXT-backlog.md) — 사용자 판정 Q1~Q5(2026-10-14)는 **재추론 금지**이고 이 스펙은 그 위에서만 정한다.
> 표시 축 전용이다. 엔진·미러·스키마 변경 0.

### 목적
실거래 파티션(`dry_run=false`)의 매도 실현 손익을 KST 날짜 칸에 원·% 로 보이고, 칸을 누르면 그날 매도 종목을 펼친다.

---

## 1. 원천 — 결론: **종목·일 합계 모두 `fills` 하나가 정본**, `daily_risk` 는 % 분모와 대조 신호로만

### 1.1 판독 근거
| 원천 | 무엇을 담나 | 근거 |
|---|---|---|
| `fills` | 주문 종료 1건 = 1행. `side`·`qty`(이번 확정 수량)·`price`(평균 체결가)·`avg_buy_price`·**`pnl`(null = 체결가 불명 → 집계 제외)**·`dry_run`·`filled_at` | `supabase/migrations/0001_init.sql:108-121` |
| ↑ 생성 | `trades.jsonl` 의 `FILL_CONFIRMED` 를 커서 이후분만 그대로 옮긴다 · `pnl: num(r.realizedPnl)`(null 보존) · `dry_run: !!r.dryRun` | `engine/mirror/map.mjs:257-305`(fills 매핑 268-282) · `engine/mirror/index.mjs:881-905` |
| ↑ 원값 | 실현손익은 데몬이 체결 확정 시 계산해 `FILL_CONFIRMED.realizedPnl` 에 싣는다(매수 0 · 취소 `filledQty 0`) | `engine/executor.mjs:808-824` · `docs/ARCHITECTURE.md` §4.4(459·461) |
| `daily_risk` | 일 1행(`trade_date`,`dry_run` PK) · `realized_pnl` · `base_equity_krw` | `0001_init.sql:124-136` |
| ↑ 생성 | 데몬 tick 이 **키 변화 시에만** `markDailyRisk` → 드레인 upsert. `realized_pnl` = `realizedPnlToday`(기동 시 `restoreRealizedToday` 로 trades.jsonl 재생 + 이후 체결 누적) | `engine/daemon.mjs:1842-1862` · `daemon.mjs:2082-2092` · `engine/mirror/index.mjs:480-485, 754-757` · `map.mjs:311-325` |
| `orders` | `reason`·`strategy_tag` — **이 화면은 쓰지 않는다**(아래 1.3) | `0001_init.sql:91-105` |

**같은 레코드에서 나온 두 값이다** — `daily_risk.realized_pnl` 은 그날 KST 의 `FILL_CONFIRMED.realizedPnl`(유한값) 합이고, `fills.pnl` 은 같은 레코드의 행별 사본이다. 정상이면 일치한다.

### 1.2 어긋나는 경우와 정본 판정
| 경우 | `daily_risk` | `fills` | 비고 |
|---|---|---|---|
| 부분 체결 | 각 `FILL_CONFIRMED` 합 | 같은 레코드 행별 | **일치** (부분 체결도 종료 레코드 단위) |
| 일일손실 청산(`DAILY_LOSS_LIQUIDATE`) | 같은 체결 경로 | 같은 체결 경로 | **일치** |
| 장후 정산 보정 | `settle-day` 는 원격에 쓰지 않는다(`scripts/settle-day.mjs` 에 mirror·daily_risk 참조 0건) | — | **보정 경로 없음** — 두 값 모두 데몬 체결 시점 값 |
| 데몬이 마지막 체결 뒤 드레인 전에 죽음 | 그날 행이 옛 값으로 **영구 정지**(다음 기동은 다음 날 키) | 다음 기동 시 커서로 **뒤늦게 도착** | `fills` 가 맞다 |
| `trades.jsonl` 손상(`BN`) | 데몬은 관대 판독으로 계속 갱신 | `readTrades()` 가 null → **fills push 정지**(`index.mjs:888`) | `daily_risk` 가 맞다 — 그러나 종목 내역이 없다 |
| 같은 날 두 PC 순차 기동 | 뒤 PC 의 자기 로컬 합으로 **덮어씀** | 두 PC 체결 전부 | `fills` 가 맞다 |
| `pnl` null 매도(`balance-delta` 확정 등) | 합에서 제외 | 행은 있고 `pnl` null | 둘 다 제외 — **건수로 표시** |

**판정.**
1. 칸의 원 금액 = **그날 KST `fills` 유효 매도의 `pnl` 합**. 펼친 목록의 합과 **항상 같다**(같은 배열에서 나온다).
2. `daily_risk.realized_pnl` 은 **숫자로 칸에 쓰지 않는다**. 대조 신호(§3 규칙 9 · Q3)로만 쓴다.
3. ⛔ 두 원천의 값을 더하거나, 한쪽이 비면 다른 쪽으로 메우지 마라(거짓 합계).

### 1.3 종목 행 컬럼 — `orders` 조인 없음
`TrackRecordTable` 이 이미 *"사유(`reason`)는 넣지 않는다 — 한글 매핑이 엔진(`REASON_KO`)에만 있어 사본이 생긴다"* 로 잠갔다(`frontend/src/components/TrackRecordTable.tsx:10-13`). 이 화면도 따른다 → `orders` 를 읽지 않는다. 종목명은 원격 어디에도 없다(`fills`·`orders` 에 name 컬럼 0 · 청산된 종목은 `positions` 에서 사라진다) → **티커만**(기존 표와 같음).

---

## 2. 변경 대상

**두 트리 사본 규약**: 뷰 컴포넌트는 트리별로 소유한다(`frontend/src` · `gui/renderer/src/shared/` — `docs/STATUS.md:34-35` · alias 차용 금지). 리포 루트 `shared/` 는 `glossary.json` 전용이다 → 통화 파생 지점은 **트리당 한 곳(`format.ts`)** 이다.

| 파일 | 변경 |
|---|---|
| `frontend/src/lib/format.ts` · `gui/renderer/src/shared/lib/format.ts` | `BASE_CURRENCY = 'KRW'` 상수 + `money(v, currency = BASE_CURRENCY, opts?)` · `moneySigned(...)` 신설. 기존 `krw`/`krwSigned` 는 이 두 함수의 위임으로 바꾼다 → **`원` 리터럴이 트리당 정확히 1곳**(웹 `format.ts:15,22` · GUI `format.ts:18,25` 의 두 사본이 하나로 합쳐진다) |
| `frontend/src/lib/trackRecord.ts` · GUI 사본 | `isValidSell`·`hasUsablePnl` 을 **export 만** 한다(로직 무변경 · `trackRecord.ts:55-81`) |
| `frontend/src/lib/pnlCalendar.ts` · `gui/renderer/src/shared/lib/pnlCalendar.ts` (신규 · 순수) | 일별 그룹핑·월 격자·% ·대조 판정(§3) |
| `frontend/src/lib/pnlCalendarQuery.ts` (신규) | 웹 조회 3건(§4.1) — React 비의존(`fillsQuery.ts` 와 같은 이유: 스텁 클라이언트로 필터를 검증) |
| `gui/main/pnlCalendar.ts` (신규) · `gui/main/preload.ts` · 등록부 · `gui/renderer/src/types/daemon.d.ts` | IPC `pnl-calendar:read` `{ year }` — `selectRows` 로 같은 3건(§4.1) |
| `frontend/src/components/PnlCalendar.tsx`(+`.module.css`) · `gui/renderer/src/shared/components/PnlCalendar.tsx`(+css) (신규) | 탭 본문 |
| `frontend/src/routes/Main.tsx` · `gui/renderer/src/App.tsx` | `tabs` 배열에 `calendar` 1항목 |
| `scripts/test-pnl-calendar.mjs`(신규 · `loadTs` 로 두 트리 사본 값 단언 — `test-track-record.mjs:53` 방식) · `scripts/test-gate.mjs`(`G-CI*` 소스 grep) · `docs/COMMANDS.md` 등록 | 게이트 §7 |

**비범위**: 엔진·미러·마이그레이션 · `orders` 조인 · 기존 화면의 흩어진 `원` 리터럴 3곳(웹 `BoardDetail.tsx:510-512` · GUI `BoardDetail.tsx:593-595` · `DaemonControl.tsx:59-61`) — Q5.

---

## 3. 규칙 (결정론)

**집계 (`pnlCalendar.ts`)**
1. 입력 행 = `fills` 중 `dry_run=false` · `side='sell'` · `qty>0`. 유효 매도 판정은 `isValidSell`(trackRecord) 재사용 — `filled_at` 파싱 실패 행은 버린다.
2. 날짜 키 = `kstDate(filled_at)`(trackRecord `:32-36` · UTC ISO 를 slice 하지 않는다 — ARCH §4.4:455).
3. 일 버킷 `{ pnlSum, usableCount, nullCount, rows }`. `hasUsablePnl` 참인 행만 `pnlSum` 에 더한다. 거짓(`null`·NaN)은 `nullCount` +1 하고 `rows` 에는 남긴다.
4. `pnlSum` 은 `usableCount ≥ 1` 일 때만 값, 아니면 `null`(⛔ 0 으로 접지 마라 — 불명 매도만 있는 날이 "무손익"이 된다).
5. **일 %** = `pnlSum / base × 100`. `base` = 그날 `daily_risk.base_equity_krw` 를 `finitePositive` 로 판독(`typeof number` 또는 숫자 문자열 → `Number` → 유한 & `> 0` 만 통과). 행 부재·`null`·`''`·0·음수·NaN·`daily_risk` 조회 실패 → **`null`(% 미표시)**. ⛔ `Number(v)||0` · `?? 0` · 다른 날 기준 자산 대체 금지.
6. **종목 행 %** = `tradePctOf(f)`(매수 원가 `avg_buy_price × qty` 대비 · trackRecord `:72-77` 재사용 · 전략 성과 탭과 같은 정의).
7. 행 정렬 = `filled_at` 오름차순.
8. 색 판정 `toneOf(v)`: `v > 0` → `up`(이익 · 빨강) · `v < 0` → `down`(손실 · 파랑) · `0`·`null` → 없음.
9. **대조 판정 `mismatch(day)`** (Q3 ★ 채택 시): 그날 `daily_risk` 행이 있고 `realized_pnl` 이 유한값일 때만 비교 — `Math.round(fills pnlSum ?? 0) !== Math.round(realized_pnl)` 면 참. 행 부재·`realized_pnl` 비유한·`daily_risk` 조회 실패 → `null`(비교 안 함). ※ 여기서 `pnlSum ?? 0` 은 "그날 체결 0건" 의 대조용 0 이지 표시값이 아니다(표시값은 규칙 4).

**통화 (`format.ts`)**
10. `money(v, currency)`: `v == null` 또는 비유한 → `DASH`. `currency === 'KRW'` → `Intl.NumberFormat('ko-KR',{maximumFractionDigits:0})` + `'원'`(기존 표기 유지). 그 밖의 코드 → `Intl.NumberFormat('ko-KR',{style:'currency',currency})`(플랫폼 기능 · 표 추가 없음). `moneySigned` 는 기존 `krwSigned` 규약(양수 `+` · 음수 U+2212 · 0 무부호). `opts.compact` → `notation:'compact', maximumFractionDigits:1`(칸용 · KRW 는 `+12.3만원`).
11. 통화 코드의 원천은 지금 **상수 `BASE_CURRENCY='KRW'` 하나**다 — 매매 테이블(`fills`·`orders`·`daily_risk`·`settings`)·하트비트 어디에도 통화 컬럼이 없다(`0001_init.sql` · `0006` · `0013_market_pulse` 의 currency 는 시장 지표 축이라 무관). 다국가가 실제로 들어오는 날 원천(행 단위 통화 컬럼)은 그 스펙이 정한다. ⛔ 지금 컬럼·설정 플래그를 만들지 마라(YAGNI).

**화면**
12. 탭: 키 `calendar` · 라벨/위치 Q1(★ `손익 달력` · `전략 성과` 바로 다음) · **두 트리 모두**. `StatusBar`·`SafetyBanners` 를 달지 않는다(TabShell 고정 헤더 소유).
13. 기본 위치 = `kstToday()` 의 연·월(두 트리 `format.ts` 에 이미 있다). 탭 상태는 저장하지 않는다(기존 탭·토글 규약 · `Main.tsx:54-57`).
14. 월 이동 = `‹ YYYY년 M월 ›` · 선택 연도 안 1~12월로 제한(1월 `‹`·12월 `›` 비활성). 연도 선택 = `<select>`, 후보 = `earliestYear..올해`(KST) — **2개 이상일 때만** 보인다. `earliestYear` 조회 실패·0건 → 선택 숨김(올해만). 연도를 바꾸면 그 해 같은 월로 간다.
15. 격자: 7열 · **일요일 시작** · 해당 월 1일 앞 빈칸. 주말 열·날짜는 **흐린 텍스트색**(⛔ 한국 달력 관례의 일=빨강·토=파랑 금지 — 손익색과 충돌). 휴장일 표시 없음(웹에 달력 원천이 없다 · 지어내지 않는다). 오늘 칸 = 테두리 강조. 미래 날짜 = 날짜 숫자만.
16. 칸 내용(기록 있는 날): 1줄 `moneySigned(pnlSum, BASE_CURRENCY, {compact:true})` · 2줄 일 % (부호 규약은 `formatPnlPair` 와 같은 U+2212 · 소수 2자리 · `null` 이면 `—`) · 금액·% 모두 `toneOf(pnlSum)` 색. `pnlSum` null(불명만) → `—` + 주의 톤. `nullCount > 0` 또는 `mismatch` 참 → 칸 모서리 점 표시(주의 톤 · 의미는 펼침 패널이 글로 말한다).
17. 기록 있는 칸(유효 매도 ≥1 또는 `mismatch` 참)만 `<button>` 이다. 누르면 격자 **아래** 패널을 펼친다(Q2) · 같은 칸 재클릭·월/연 변경 → 닫힘 · 기본 닫힘.
18. 펼침 패널: 머리 `YYYY-MM-DD` · 일 합계 원(전체 자릿수 `moneySigned`) + 일 % · 표 `시각(KST HH:MM)·종목(티커)·수량·체결가·손익(원+%)` — `TrackRecordTable` 의 가로 스크롤 래퍼 규약. `nullCount>0` → 배지 `체결가 불명 N건 — 합계에서 제외`. `mismatch` → 문구 `데몬 일 기록과 체결 합계가 다릅니다(데몬 기록 ±X) — 체결 기록이 늦게 올라왔거나 빠졌을 수 있습니다.`(X 는 `daily_risk.realized_pnl` 을 **별도 라벨로만** · 합계에 섞지 않는다).
19. 월 합계: Q2.
20. 각주(유효 매도가 1건 이상인 달에만): 전략 성과 탭 문구 **그대로** — *"손익은 (체결가 − 매수 평단) × 수량이며 수수료·거래세를 빼지 않은 값입니다 — 실계좌(모의 포함)에서는 이보다 낮습니다."*(`frontend/src/components/TrackRecordCard.tsx:149-153` · `AB`). **면책 문구는 달지 않는다** — 웹·GUI 모두 `운용 원칙` 탭 1곳 소유(`Main.tsx:144-146` · CH Q2).
21. 상태: 로딩 `불러오는 중…` · `fills` 실패 → `불러오지 못했습니다 — {사유}` 를 보이고 **격자에 금액을 그리지 않는다**(⛔ 실패를 빈 달·0원으로 접지 마라 · 직전 성공 값이 같은 연도면 유지하고 실패 문구를 함께 보인다 — `useFills` 규약) · `daily_risk` 실패 → 금액은 그리고 % 는 `—` + 한 줄 `기준 자산을 읽지 못해 % 를 표시하지 않습니다.` · 상한 도달 → 경고 배지(§4.1) · 유효 매도 0건인 달 → 격자 + `이 달 매도 기록이 없습니다.`
22. 색은 `var(--color-up)`/`var(--color-down)` 만(3테마 모두 정의됨 — 웹 `index.css:49-50,140-141,210-211` · GUI `shared/index.css:52-53,138-139,211-212`). ⛔ hex·rgb 리터럴.
23. 레이아웃: 웹은 `repeat(7, minmax(0,1fr))` · 360px 에서 가로 스크롤 없음(칸은 compact 표기 덕에 들어간다) · 새 고정 요소 없음 → `safe-area` 추가 불필요(TabShell 이 소유). GUI CSS 는 rem 직접 값(⛔ `--space-*` · GUI 에 없다).

### 불변식
- 화면의 모든 원 금액은 `fills.pnl` 에서만 나온다 · `daily_risk` 는 분모와 별도 라벨의 대조값뿐.
- `dry_run=false` 고정 — 인자로 받지 않는다(웹 `DryRunToggle`·GUI `riskDryRun`(`App.tsx:96`)과 **무관**).
- 없는 값은 `—` 이고 0 이 아니다(분모·합계·조회 실패 전부).
- 통화 단위 문자열은 트리당 `format.ts` 1곳에서만 나온다.

---

## 4. 데이터 경로

### 4.1 조회 3건 (웹·GUI 동일 · 연도 단위)
KST 연도 `Y` 의 UTC 경계: `lo = (Y-1)-12-31T15:00:00Z` · `hi = Y-12-31T15:00:00Z`.
1. `fills?select=ticker,side,qty,price,avg_buy_price,pnl,filled_at&dry_run=is.false&side=eq.sell&qty=gt.0&filled_at=gte.<lo>&filled_at=lt.<hi>&order=filled_at.asc&limit=1000` — `CAL_FILL_LIMIT = 1000` · `rows.length >= 1000` 이면 `limitReached` → 배지 `이 해 매도가 1,000건 이상이라 일부가 빠졌을 수 있습니다`(⛔ 배열 길이 판정을 화면에 맡기지 마라 — `fillsQuery.ts:27-33` 규약). 실패 = 전체 실패.
2. `daily_risk?select=trade_date,base_equity_krw,realized_pnl&dry_run=is.false&trade_date=gte.Y-01-01&trade_date=lte.Y-12-31` — 실패는 % ·대조만 끈다.
3. `fills?select=filled_at&dry_run=is.false&side=eq.sell&qty=gt.0&order=filled_at.asc&limit=1` → `earliestYear` — 실패·0건은 연도 선택만 끈다.

- **웹**: `pnlCalendarQuery.ts::fetchPnlCalendar(client, year)` · RLS 는 `authenticated` select 정책이 두 테이블에 이미 있다(`0001_init.sql:154-168`) — 정책 변경 0. Realtime 구독 금지(`fills` 는 publication 대상이지만 이 화면은 폴링만).
- **GUI**: `gui/main/pnlCalendar.ts` 가 `selectRows`(서비스 롤 · main 전용 · `gui/main/supabaseRead.ts:51-106`)로 같은 3건 · 렌더러엔 결과만 · **KIS 무관**(P 종결 규약 유지). Supabase 미설정이면 `selectRows` 의 미설정 문구가 그대로 실패 문구가 된다.

### 4.2 폴링
- 주기 **300초**(웹·GUI `useFills` 와 같음 — GUI `hooks/useFills.ts:14`). 연도 변경 시 즉시 1회. 월 이동은 클라이언트 필터(조회 없음).
- 훅은 **탭 컴포넌트 안**에 둔다 — TabShell 은 활성 탭만 렌더하므로(`TabShell.tsx:52,94`) 탭을 볼 때만 조회한다. `Main.tsx:84-89` 의 "폴러는 탭과 무관하게 전부 돈다" 관례의 예외이고 근거는 비용이다(이 데이터는 배너·헤더가 쓰지 않는다).

---

## 5. 토큰·비용 영향
- LLM **+0회/일** · KIS **+0** · 새 인프라 0 · 마이그레이션 **불필요**(기존 컬럼만 판독).
- Supabase: 탭이 열려 있는 동안 5분당 GET 3건(화면당). 무료 티어 내 판독 · 폴링 주기 단축 없음(제0원칙 무저촉).

---

## 6. 배정
| 작업 | 담당 |
|---|---|
| `format.ts` 통화 파생 · `pnlCalendar.ts` · 조회(웹 lib + GUI main IPC·preload·타입) · 탭 컴포넌트 2벌 · `tabs` 배선 · `build:renderer`·`build:main`·`npx tsc --noEmit` | `dashboard-designer` (엔진 변경 0 → `trading-engineer` 불필요) |
| 게이트 `G-CI*` + 역주입 | `dashboard-designer`(작성) → `code-reviewer`(역주입 재현 확인) |
| 리뷰 | `code-reviewer` |
| 커밋·배포 | `git-release-manager`(사용자 요청 시) |

---

## 7. 게이트 초안 (`G-CI*` · 판정은 exit code 만)
값 단언은 `scripts/test-pnl-calendar.mjs` 가 **두 트리 사본 각각**에 같은 픽스처를 돌린다. 소스 grep 은 주석 제거 후(`stripComments`).

| ID | 성질 | 소스 grep | 값 단언 |
|---|---|---|---|
| G-CI1 | 실거래 고정 | 웹 query·`gui/main/pnlCalendar.ts` 에 fills·daily_risk 각각 `dry_run` false 필터 존재 · 두 함수 시그니처에 `dryRun` 인자 0 | 스텁 클라이언트가 받은 필터 = 조회 1·2·3 전부 `dry_run=false` |
| G-CI2 | 통화 리터럴 1곳 | 트리별 `format.ts` 에 `'원'` 정확히 1회 · 캘린더 4파일(컴포넌트 2 · lib 2)에 `/₩\|\d원\|\}원\|원['"\`<]/` 0건 | `money(1234567)`=`1,234,567원` · `moneySigned(-1000)`=`−1,000원` · `money(null)`=`—` · `money(NaN)`=`—` · `money(1.5,'USD')` = 같은 옵션의 `Intl` 결과(기대값을 테스트에서 Intl 로 계산 · 리터럴 금지) · `krw`/`krwSigned` 출력이 개편 전과 동일 |
| G-CI3 | 색 변수 | 캘린더 css 2벌에 `var(--color-up)`·`var(--color-down)` 존재 · `#[0-9a-fA-F]{3,8}\b`·`rgb(` 0건 | `toneOf(1)`=up · `toneOf(-1)`=down · `toneOf(0)`·`toneOf(null)`=없음 |
| G-CI4 | 집계 정의 | — | KST 경계(`…T15:30:00Z` 는 다음 날) · 매수·`qty 0` 제외 · `pnl null`/NaN 은 합 제외·`nullCount` 계상 · 불명만 있는 날 `pnlSum=null` · 일 합 = 펼침 행 유효 pnl 합 |
| G-CI5 | % 분모 | 캘린더 lib 에 `\|\| 0` · `?? 0`(규칙 9 의 대조 1곳 제외 — 주석 마커로 한정) 0건 | `base` ∈ {부재, null, '', 0, -1, 'abc', NaN} → `null` · `1e8`·`1e6` → `1.00` |
| G-CI6 | 탭 배선 · GUI ⊇ 웹 | `Main.tsx`·`App.tsx` 의 `tabs` 에 `key: 'calendar'` 각 1회 · 캘린더 컴포넌트에 `StatusBar`·`SafetyBanners`·`Disclaimer` import 0 · 각주 문구가 `TrackRecordCard` 와 바이트 동일 | — |
| G-CI7 | 실패 비접기 | — | fills 조회 실패 스텁 → 결과 `data=null`·`error≠null`(빈 배열 아님) · daily_risk 실패 → 금액 유지·% 전부 `null`·`mismatch` 전부 `null` |
| G-CI8 | 대조 | — | realized 5000 vs fills 3000 → true · 같음 → false · 행 부재/realized null → null · fills 0건·realized 7000 → true(칸이 버튼이 된다) |
| G-CI9 | 폴링·구독 | 캘린더 훅 주기 상수 `>= 300_000` · `postgres_changes`·`.channel(` 0건 | — |

**역주입 계획**(각각 해당 게이트만 빨강 · exit≠0 확인 후 원복): ① 조회 1 의 `dry_run` 필터 삭제 → CI1 · ② 컴포넌트에 `` `${n}원` `` 삽입 → CI2 · ③ css 에 `#dc2626` → CI3 · ④ `kstDate` 대신 `filled_at.slice(0,10)` → CI4 · ⑤ `finitePositive` 를 `Number(v)||0` 로 → CI5 · ⑥ GUI `tabs` 에서 `calendar` 삭제 → CI6 · ⑦ 실패를 `{ data: [] }` 로 → CI7 · ⑧ 대조를 `realized ?? pnlSum` 비교로 → CI8 · ⑨ 주기 60_000 → CI9. 함수 경계 구분자는 진짜 줄바꿈(CLAUDE.md `Z-1` 조항).

## 8. 검증 방법
- `node scripts/test-pnl-calendar.mjs` · `node scripts/test-gate.mjs`(G-CI 전건 ✅) · 역주입 ①~⑨ 각 exit≠0.
- `npm --prefix gui run build:renderer` · `build:main` · `npx tsc --noEmit`(frontend · gui).
- 실물: GUI 를 켜고(기존 Electron 종료 후) 달력 탭 → 오늘 연·월 · 매도 있던 날 칸 클릭 → 목록 합 = 칸 금액 · 전략 성과 탭 월별 표의 같은 달 원 합계와 일치 · 웹 360px 폭에서 가로 스크롤 없음 · 3테마 전환 시 색 유지.

---

## Q — 사용자 확인 (Q1~Q5 판정은 다시 묻지 않는다) · ✅ 2026-10-14 아래 5건 전부 ★ 수용
- **Q1 탭 라벨·위치.** ★ `손익 달력` · 두 트리 모두 `전략 성과` 바로 다음.
- **Q2 월 합계.** ★ 월 머리에 **원 합계 + 매도 건수만**(일 % 는 날마다 분모가 달라 월 % 정의가 없다 — 지어내지 않는다 · 월 % 는 `전략 성과` 탭 월별 표가 원가 대비로 이미 낸다) · 연 합계는 표시 안 함.
- **Q3 대조 신호(`daily_risk.realized_pnl` ≠ 체결 합).** ★ 표시(칸 점 + 펼침 문구 · 규칙 9·16·18). 근거: `trades.jsonl` 손상(`BN`) 날 fills push 가 멈추면 달력이 그날을 "거래 없음" 으로 거짓 표시한다 — 대조가 그것을 드러내는 유일한 값이고 추가 조회 0. 빼면 규칙 9·G-CI8 삭제.
- **Q4 칸 금액 표기.** ★ 칸은 축약(`+12.3만원`) · 전체 자릿수는 펼침 패널. 대안: 칸은 % 만, 원은 패널에서만(모바일 여유↑ · 단 Q1 "둘 다" 를 칸 수준에서 약하게 만족).
- **Q5 기존 `원` 리터럴 3곳(BoardDetail 2벌·DaemonControl).** ★ 이번 범위 밖(별건으로 백로그 1줄) — 이번 스펙은 `format.ts` 단일화와 새 화면만.

> 투자 자문 아님 · 모의투자 성과는 실거래를 보장하지 않는다(운영규칙 9 — 화면의 면책은 `운용 원칙` 탭 소유).

---

## 실물 결과 (2026-10-14 · 종결)

커밋 `7a7960b`(탭) · `4502f00`(펼친 표 열 폭 고정 — 사용자 피드백: 날짜마다 열이 내용 길이에 따라 틀어짐). 사용자 GUI 확인 후 종결. 비차단 잔여: 칸 축약 표기에서 1000원 미만 소수·`천원` 표기(리뷰 권고) · 수량 5자리↑/손익 천만 원대에서 마지막 열이 표 안 스크롤로 넘침.
