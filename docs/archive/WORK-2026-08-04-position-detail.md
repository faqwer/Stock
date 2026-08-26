# 스펙: 종목 상세 뷰 — 전략 근거 + 캔들 + 손절·익절선

**상태:** 구현 완료 · 리뷰 통과(차단 0건) · **브라우저 육안 검증만 남음** · **확정:** 2026-08-04 · **기획:** trading-planner
**의사결정 근거(반려된 안·비용 비교):** [`WORK-2026-08-04-position-detail-decision.md`](WORK-2026-08-04-position-detail-decision.md)

> **문서를 왜 나눴나** — 결정 문서는 "왜 장전 배치를 버렸나"의 증거라 동결해야 재논의를 막는다. 이 스펙은 착수 문서라 체크리스트가 계속 갱신된다. 한 파일에 두면 스펙 갱신이 결정 근거를 덮어쓴다.

---

## 목적

보유 포지션·관심종목을 클릭하면 **왜 그 종목을 샀는지/보고 있는지**를 텍스트로, **손절·익절선이 현재가와 어디에 있는지**를 일봉 캔들 위에서 보여준다.

## 확정된 결정

1. **캔들은 온디맨드.** 기존 `frontend/api/quote.ts`를 재사용한다. 저장소 증가 0B. 장전 배치·`state/candles/` 캐시는 **채택하지 않는다.**
2. **KIS 앱키는 하나로 간다.** 조회 전용 앱키를 분리하지 않는다 — 실전 전환 시 한도가 초당 약 20건이 되어(§5.3) 잠식 문제가 소멸하고, 지금도 캐시 덕에 실사용 잠식이 예산의 수 % 수준이다.
3. **후보 C(장중 스냅샷 갱신)는 착수하지 않는다.** `api/quote`가 현재가를 함께 주므로 "클릭한 종목의 장중 반영"은 이미 충족된다. 목록 카드 요약이 장후 기준으로 남는 것은 받아들이고, 써 본 뒤 재판단한다.

## 변경 대상

| 파일 | 변경 | 담당 |
|---|---|---|
| `engine/daemon.mjs` (`newPos`, 약 253~266행) | `rationale: c.rationale ?? null` **1줄 추가** | trading-engineer |
| `scripts/settle-day.mjs` `positionSummary()` (약 198~212행) | `rationale`·`entryDate`·`peakPrice`·`trailPct` 매핑 추가 | trading-engineer |
| `scripts/settle-day.mjs` watchlist 매핑 (약 268~273행) | plan 후보 → 8필드로 확장 | trading-engineer |
| `frontend/api/quote.ts` (약 410~412행) | 캐시 TTL 조정 + `fetchedAt` 1줄 | trading-engineer |
| `frontend/api/quote.ts` — **스펙 밖, 실측으로 추가** | 현재가↔차트 호출 사이 `sleep(1100)`. 아래 A-7 | trading-engineer |
| `frontend/vite.config.ts` — **스펙 밖, 검증 5를 위해 추가** | 리포 루트 `.env`의 `KIS_*`를 `process.env`에 주입 | trading-engineer |
| `frontend/src/types/snapshot.ts` | optional 필드 추가 (마이그레이션 **불필요**) | trading-engineer |
| `frontend/src/components/StockDetail.tsx` + `.module.css` | **신규** — 상세 패널(포지션/관심종목 공용) | dashboard-designer |
| `frontend/src/components/CandleChart.tsx` + `.module.css` | **신규** — 캔들 + 라인 오버레이 | dashboard-designer |
| `frontend/src/hooks/useQuote.ts` | **신규** — 시세 fetch + 중복요청 병합 | dashboard-designer |
| `frontend/src/App.tsx` · `PositionCard.tsx` · `WatchlistPanel.tsx` | 클릭 핸들러 + 선택 상태 | dashboard-designer |

**신규 파일은 위 5개가 전부다.** 라우터·상태관리 라이브러리·추상 레이어를 새로 들이지 않는다. 새 npm 의존성 **0개**(`lightweight-charts@5.2.0` 이미 설치됨).

---

## A. KIS limiter 미공유 리스크와 완화책

### 리스크

`api/quote.ts`는 Vercel 서버리스(및 로컬 vite 미들웨어)라 `engine/kis/limiter.mjs`의 전역 토큰버킷을 **공유하지 않는다.** 앱키가 하나면 두 프로세스가 서로의 소비를 모른 채 같은 한도를 쓴다. 모의계좌 실효 한도는 **초당 1건**이고 데몬은 이미 0.8건/초를 쓴다(§5.3). 겹치는 순간 `EGW00201`이 나고, 그 순간이 보유 종목 시세 조회와 겹치면 **그 틱의 손절 판정이 통째로 건너뛰어진다.**

**돈 문제가 아니라 안전 예산 문제다.** 아래 완화책은 간결성 대상이 아니다.

### 완화책 (전부 필수)

| # | 규칙 | 근거 |
|---|---|---|
| **A-1** | **자동 폴링 금지.** 상세 패널을 열 때 `/api/quote`를 **정확히 1회** 호출한다. 30초·60초 주기 재조회를 두지 않는다. 갱신은 패널 안의 **수동 새로고침 버튼**으로만 | 상시 잠식(폴링)을 클릭당 이벤트로 바꾼다. 데몬 예산 잠식이 상수에서 0에 수렴 |
| **A-2** | **현재가 별도 폴링을 붙이지 않는다.** 목록 카드의 현재가는 스냅샷 값(장후 기준)을 그대로 둔다 | 확정 결정 3. 별도 폴링은 A-1을 무효화한다 |
| **A-3** | **중복 요청 병합.** 같은 `(ticker, interval, range)` 요청이 진행 중이면 새 요청을 만들지 않고 진행 중 Promise를 재사용한다. 패널을 닫으면 진행 중 요청 결과를 버린다(`cancelled` 플래그 — `useSnapshot.ts`의 기존 패턴을 그대로 쓴다) | 연타·빠른 종목 전환이 호출을 곱하지 않게 한다 |
| **A-4** | **CDN 캐시 TTL을 `s-maxage=60, stale-while-revalidate=60`으로 조정한다** (현재 `300/600`) | 현재 설정은 **최악 15분 낡은 시세**를 준다(300초 + swr 600초). 손절선 근접도를 판단하는 화면에서 15분 지연은 오판을 부른다. 60초로 조이면 최악 2분이고, A-1로 폴링이 없으므로 KIS 호출은 종목당 분당 최대 2건에 그친다 |
| **A-5** | **시세 기준 시각을 반드시 표기한다.** `api/quote` 응답에 `fetchedAt`(unix seconds, 응답 생성 시각)을 추가하고 패널에 `HH:MM:SS 기준`으로 띄운다 | CDN이 캐시된 본문을 주므로 **클라이언트의 fetch 시각을 표시하면 낡음이 숨는다.** 기존 응답의 `marketTime`은 마지막 **봉**의 15:30 KST라 현재가 시각이 아니다 — 이 값을 "현재 시각"으로 표기하면 안 된다 |
| **A-6** | **조회 실패가 화면을 깨뜨리지 않는다.** 캔들 영역만 "시세 조회 실패 — 손절·익절선은 장후 스냅샷 기준" 안내로 대체하고, **근거 텍스트·손절선·익절선·보유일은 그대로 렌더한다.** 현재가는 스냅샷 `lastPrice`로 폴백하고 "장후 기준" 라벨을 붙인다 | 차트가 안 뜬다고 전략 설명까지 사라지면 안 된다. 폴백은 값이 아니라 **출처 라벨까지** 바꾼다 |

### A-7. 실측으로 드러난 것 — `api/quote`는 **자기 자신과 겹친다** (2026-08-04 추가)

스펙 작성 시점에는 "데몬과의 경합"만 상정했다. 검증 절차 1을 실제로 돌려 보니 **데몬이 정지한 상태에서도 조회가 100% 실패했다**(3회 시도 전부 `EGW00201`).

원인은 `getDomestic`이 **현재가 → 기간시세를 간격 없이 연속 호출**하는 구조다. 모의계좌 실효 한도가 초당 1건이라 두 번째 호출이 첫 번째와 같은 1초 창에 들어간다. 즉 이 엔드포인트는 국내 종목에 대해 **모의 환경에서 동작한 적이 없다.** 고치지 않으면 상세 뷰의 캔들은 언제나 A-6 폴백만 뜬다.

**해법: 두 호출 사이에 `sleep(1100)`.** 재시도가 아니라 간격으로 푼다 — **실패한 호출도 한도를 태우므로** 재시도는 데몬의 손절 감시 예산을 두 배로 잠식한다. 해외 경로도 같은 앱키·같은 계정 전역 한도를 쓰므로 동일하게 적용했다.

남는 상충(리뷰 지적, 되돌리지 않음): 호출 2건이 이제 **두 개의 1초 창**에 나뉘므로, 데몬 가동 중에는 패널 1회 열기가 종전 1개 창 대신 2개 창과 겹친다. 대신 순간 버스트는 2→1로 낮아진다. 데몬 정지 상태에서 100% 실패하던 것을 고치는 쪽이 크다.

### 검토 후 반려한 것

- **티커 화이트리스트(공개 엔드포인트 남용 방지).** 함수가 허용 목록을 알려면 배포된 스냅샷을 역으로 fetch해야 해 콜드스타트마다 왕복이 생긴다. 무엇보다 **이 엔드포인트는 이미 배포돼 있고 이 스펙은 노출을 늘리지 않는다** — 위험은 사전 존재분이며 여기서 처리할 항목이 아니다. `WORK-NEXT-backlog.md`에 별건으로 남긴다.
- **`api/quote`에 데몬 limiter 연결.** 프로세스가 다르고 서버리스는 인스턴스가 여럿이라 토큰버킷을 공유할 수 없다. 공유하려면 외부 저장소가 필요하고 그것은 제0원칙 승인 대상이다.

---

## B. 데이터 파이프

### B-1. `rationale` — 이미 있는 값을 흘려보낸다

`plan-*.json.candidates[].rationale` → **`daemon.mjs`가 이미 `:280`에서 카톡으로 내보내고 있다.** 같은 `c`에서 한 줄만 더 가져간다.

1. `engine/daemon.mjs` `newPos` 객체(`strategyTag: c.strategyTag` 바로 아래)에 `rationale: c.rationale ?? null` 추가
2. `scripts/settle-day.mjs` `positionSummary()` 반환 객체에 `rationale: p.rationale ?? null` 추가

**기존 보유분 소급 적용은 하지 않는다.** `plan-${entryDate}.json` 조인 방식은 계획 파일이 없으면 깨지고, 현재 실계좌 보유가 0건이라 소급 이득이 없다. 옛 포지션은 `null` → UI가 "근거 기록 없음"을 표기한다.

### B-2. 스냅샷 스키마 — 전부 optional, 마이그레이션 불필요

`todayFills`(2026-08-03) 선례를 따른다. 옛 스냅샷·옛 `positions.json`을 그대로 읽고 소비 측이 `?? null`로 방어한다. **읽기 실패 경로를 새로 만들지 않는다.**

```ts
// PositionInfo — 추가
rationale?: string | null   // ← positions.json p.rationale
entryDate?: string | null   // ← p.entryDate ('YYYY-MM-DD', KST). 진입 마커용
peakPrice?: number | null   // ← p.trailingStop?.peakPrice ?? null
trailPct?: number | null    // ← p.trailingStop?.trailPct ?? null

// WatchlistItem — 추가 (전부 plan-*.json candidates[]에서)
rationale?: string | null        // ← c.rationale
financialGrade?: string | null   // ← c.financialGrade
entryMode?: string | null        // ← c.entry?.mode  ('MARKET_OPEN'|'LIMIT_ON_DIP'|'BREAKOUT')
triggerPrice?: number | null     // ← c.entry?.triggerPrice
maxPrice?: number | null         // ← c.entry?.maxPrice
plannedStopLoss?: number | null  // ← c.stopLoss?.price
plannedTp1?: number | null       // ← c.takeProfit?.[0]?.price
plannedTp2?: number | null       // ← c.takeProfit?.[1]?.price
riskReward?: number | null       // ← c.riskReward
```

`peakPrice`·`trailPct`가 필요한 이유: 현재 스냅샷은 `trailingActive` **불리언만** 준다. 트레일링선을 그리려면 기준값이 있어야 한다.

**금액 필드는 넣지 않는다.** `budgetKRW`·`cashKRW`·`orderableCash`는 §11이 금지하는 잔고 절대액이다(스냅샷은 공개 URL로 배포된다). 종목 가격·손절가는 공개 정보라 무방하다. `entry.splits[]`도 넣지 않는다 — 분할 비중은 예산의 %라 금액을 역산할 단서가 되고, 진입 조건 이해에 `triggerPrice`/`maxPrice`면 충분하다.

### B-3. `rationale`은 LLM이 쓴 자연어다 — 문자열 취급 규칙

| 항목 | 규칙 | 위치 |
|---|---|---|
| **길이** | 스냅샷에 실을 때 **300자에서 자른다.** 자르면 끝에 `…`를 붙인다 | `settle-day.mjs` (쓰기 측) |
| **줄바꿈** | `\r\n`·`\r`을 `\n`으로 정규화. 3연속 이상 개행은 2개로 축약 | `settle-day.mjs` |
| **비문자열 방어** | `typeof !== 'string'`이면 `null`. 빈 문자열·공백만이면 `null` | `settle-day.mjs` |
| **XSS** | **React 기본 이스케이프에 의존한다.** `dangerouslySetInnerHTML`·`innerHTML`을 쓰지 않는다. 마크다운 렌더러를 도입하지 않는다 | 규약 |
| **표시** | `white-space: pre-wrap`으로 개행 보존. CSS `line-clamp: 3` + "더보기" 토글. **JS로 자르지 않는다**(이미 쓰기 측에서 잘렸다) | `StockDetail` |

길이 제한을 **쓰기 측에 두는 이유**: 스냅샷은 공개 파일이라 LLM이 만든 임의 길이 문자열이 그대로 배포되면 안 되고, 소비처가 늘어도 한 곳에서 잠긴다.

---

## C. UI 스펙

### C-0. `lightweight-charts@5.2.0` 실측 API (추측 금지 — 설치본 `dist/typings.d.ts` 확인함)

v5는 v3/v4와 다르다. **`addCandlestickSeries()`는 쓰지 않는다.**

```ts
import {
  createChart, CandlestickSeries, createSeriesMarkers, LineStyle,
  type IChartApi, type UTCTimestamp,
} from 'lightweight-charts'

const chart = createChart(el, { /* DeepPartial<ChartOptions> */ })       // :212
const series = chart.addSeries(CandlestickSeries, { upColor, downColor }) // :1640, 익스포트 :5036
series.setData(candles.map(c => ({ ...c, time: c.time as UTCTimestamp })))
series.createPriceLine({ price, color, lineWidth, lineStyle: LineStyle.Solid, axisLabelVisible: true, title })  // :2541
createSeriesMarkers(series, [{ time, position: 'belowBar', shape: 'arrowUp', color, text }])  // :294 — v5는 플러그인 함수. series.setMarkers()가 아니다
```

- `LineStyle`: `Solid = 0`, `Dotted = 1`, `Dashed` (enum, `:73`)
- `time`은 unix seconds. `api/quote`가 국내 일봉을 `Date.UTC(y,m,d,6,30)/1000`(=15:30 KST)로 만들고 **오름차순 정렬해 준다** — 프론트에서 다시 정렬하거나 시각을 보정하지 **않는다.**

### C-1. 공통 — 패널 동작

- `App.tsx`가 `selected: { kind: 'position' | 'watch'; ticker: string } | null` 상태를 갖는다. **라우터를 넣지 않는다.**
- `StockDetail`은 오버레이 패널. 닫기: 우상단 × · 배경 클릭 · `Escape`.
- 열릴 때 `useQuote(ticker)`가 `/api/quote?ticker=<6자리>&market=KOSPI&interval=1d&range=3mo`를 **1회** 호출.
  - **`market`은 항상 `KOSPI`로 보낸다.** `api/quote.ts`는 국내 경로에서 `fid_cond_mrkt_div_code='J'` 고정이라 KOSDAQ 종목도 동일하게 조회된다(`:219`). 스냅샷에 시장 구분 필드를 **추가하지 않는다.**
- 상태 3가지: `loading`(스켈레톤) / `ready` / `error`(**A-6** 폴백).
- 하단에 면책 문구(§12).

### C-2. 포지션 상세

- **헤더**: 종목명(코드) · 현재가(+`fetchedAt` 기준 시각, 실패 시 "장후 기준") · 미실현% (부호색)
- **차트**: 일봉 3개월 캔들 + 수평선 4개
  | 선 | 값 | 색 | 스타일 | 라벨 |
  |---|---|---|---|---|
  | 손절 | `stopLoss` | `--tone-danger-border` | Solid, 굵게 | `손절 75,400` |
  | 평단 | `avgPrice` | `--chart-baseline` | Dashed | `평단 78,500` |
  | 익절1 | `tp1` | `--tone-good-border`(없으면 `--chart-down` 계열 중립 강조색) | Solid | `익절1 83,200` |
  | 익절2 | `tp2` | 익절1과 같은 색 | Dotted | `익절2 87,900` |
  | 트레일링 | `trailingActive && peakPrice && trailPct` → `peakPrice × (1 - trailPct/100)` | `--tone-caution-border` | Dashed | `트레일 …` |
  - **`null`인 선은 그리지 않는다.** 특히 `stopLoss`가 `null`이면 선을 생략하고 **"손절 감시 불가" 경고 배지**를 띄운다(§6.1 — 무감시 포지션은 조용히 넘기지 않는다).
  - **진입 마커**: `entryDate`를 `Date.UTC(y, m-1, d, 6, 30)/1000`으로 변환해 **정확히 일치하는 봉이 있을 때만** `position: 'belowBar', shape: 'arrowUp'`으로 표시한다. 일치하는 봉이 없으면(휴장일·범위 밖) **마커를 생략한다.** 없는 시각에 마커를 꽂지 않는다.
- **텍스트**: 전략(`strategyTag`) · **근거(`rationale`)** · 진입일 · 보유일 · 수량 · 트레일링 상태(활성/비활성) · `eodExit`가 있으면 **"익일 시초가 청산 예약" 배지**(사유 함께)
- `rationale`이 `null`이면 "근거 기록 없음(진입 시점에 기록되지 않음)".

### C-3. 관심종목 상세 — 축이 다르다

진입 **전**이므로 두 질문에만 답한다.

- **왜 보고 있나**: `strategyTag` · `rationale` · `conviction`(높음/중간/낮음) · `financialGrade`
- **어떤 조건이면 사나**: `entryMode` 한글 라벨(`MARKET_OPEN`→시초가 / `LIMIT_ON_DIP`→지정가 눌림목 / `BREAKOUT`→돌파 추격) · `triggerPrice` · `maxPrice`
- **사면 어디서 자르나**: `plannedStopLoss` · `plannedTp1` · `plannedTp2` · `riskReward`
- **차트**: 같은 캔들 + 수평선
  | 선 | 값 | 스타일 |
  |---|---|---|
  | 진입 트리거 | `triggerPrice` | Dashed, 강조색 |
  | 최대 매수가 | `maxPrice` | Dotted |
  | 예정 손절 | `plannedStopLoss` | Solid, `--tone-danger-border` |
  | 예정 익절1·2 | `plannedTp1` / `plannedTp2` | Solid / Dotted |
  - 진입 마커 **없음**(아직 안 샀다). 평단선 **없음**.

### C-4. 테마·반응형

- **3테마(라이트·다크·엑셀) 필수.** 색은 전부 `index.css`의 기존 변수에서 `getComputedStyle`로 읽는다 — `--chart-bg` `--chart-text` `--chart-grid` `--chart-scale-border` `--chart-up` `--chart-down` `--chart-baseline` `--chart-overlay-bg`가 이미 정의돼 있다(`:79~87`). **새 색상 하드코딩·새 변수 추가 금지.**
  - `--chart-up`이 빨강, `--chart-down`이 파랑이다(국내 관행). 뒤집지 않는다.
  - 테마 전환 시 차트 옵션을 다시 적용한다(`theme` 값을 chart effect의 의존성에 넣는다).
- **차트는 컨테이너 폭에 맞춘다.** `ResizeObserver`로 `chart.applyOptions({ width })`. 고정 px 폭 금지 — **좁은 화면에서 가로 스크롤을 유발하면 안 된다.**
- 좁은 화면에서 패널은 전체 화면을 덮고, 텍스트 블록이 차트 아래로 세로 배치된다.
- 언마운트 시 `chart.remove()`로 정리(누수 방지).

---

## 불변식

- **리스크 판정 로직에 손대지 않는다.** `engine/risk.mjs`·`executor.mjs` 변경 0. §6.1 우선순위 무변경. 이 스펙은 전부 **읽기 전용 표시 계층**이다.
- 스냅샷 신규 필드는 **전부 optional**. 옛 스냅샷·옛 `positions.json`이 그대로 로드된다.
- **스냅샷에 잔고 절대액을 넣지 않는다**(§11).
- **자동 폴링을 추가하지 않는다**(A-1). 새 주기 호출은 KIS 한도 증가라 제0원칙 승인 대상이다.
- 시세 조회 실패가 **전략 근거·손절선 표시를 막지 않는다**(A-6).
- `stopLoss`가 `null`인 포지션은 선을 그리지 않고 **경고를 띄운다**(무감시를 조용히 숨기지 않는다).

## 토큰 영향

**LLM 호출 증감: +0회/일.** 전부 결정론적 매핑과 렌더링이다. `rationale`은 이미 생성돼 있는 값을 옮길 뿐이다.

## 배정

| 작업 | 담당 |
|------|------|
| `rationale` 파이프(daemon 1줄 + settle-day 매핑) · 스냅샷 타입 · `api/quote` 캐시 TTL·`fetchedAt` | **trading-engineer** |
| 상세 패널·캔들 차트·훅·클릭 연결·3테마·반응형 | **dashboard-designer** |
| 구현 리뷰 (아래 관점) | **code-reviewer** |
| 커밋·배포 (**사용자 요청 시에만**) | **git-release-manager** |

`api/quote.ts`는 `frontend/`에 있지만 **KIS 호출·한도에 직접 닿으므로 engineer가 맡는다.**

---

## 검증 결과 (2026-08-04 실행)

| # | 항목 | 결과 |
|---|---|---|
| 1 | `api/quote` 실호출 | ✅ **단, A-7 결함을 발견해 수정 후 통과.** 63봉 · 오름차순 · unix seconds · `price` 채워짐 · `fetchedAt` 존재. `marketTime`(15:30)이 `fetchedAt`(15:22)보다 **미래**로 나와 A-5의 지적이 실증됐다 |
| 2 | `settle-day.mjs --dry-run` 파일 실측 | ✅ rationale 300자+`…` 절단 · CR/3연속개행 정규화 · 공백만→`null` · 옛 포지션 전 필드 `null` · watchlist 9필드 정상. 드라이런 fixture는 검증 후 원복 |
| 3 | `node scripts/test-gate.mjs` | ✅ 55건 전건 통과(회귀 없음) |
| 4 | `tsc -p frontend --noEmit` | ✅ 오류 0 |
| 5 | 브라우저 육안 확인 | ⏸ **보류 — 다음 계획 수립일로 미룸(사용자 결정, 2026-08-04)** |

**검증 5를 미룬 이유와 재개 조건:** 배포 스냅샷의 포지션·관심종목이 **둘 다 0건**이라 클릭할 카드가 없다. 임시 fixture로 덮는 방법은 `frontend/public/state/snapshot.json`이 **배포 대상 파일**이라 원복 전에 커밋하면 가짜 데이터가 배포된다 — 그 위험을 지지 않기로 했다.

**재개 조건: 워크플로우 A(장전 브리핑)가 돌아 `state/plan-YYYY-MM-DD.json`이 생기고 `settle-day.mjs`가 그 계획을 스냅샷에 실은 날.** watchlist가 채워지면 관심종목 상세는 바로 확인되고, 진입이 일어나면 포지션 상세도 확인된다. 그날 `npm run dev`로 아래를 본다(스펙 §검증 절차 5의 항목 그대로):

- 관심종목 클릭 → 캔들 + 트리거/예정 손절선 + 선발 근거
- 포지션 클릭 → 캔들 + 손절/평단/익절1/익절2 + 진입 마커 + 근거 텍스트
- **3테마 각각** 전환 후 차트 색이 따라오는지
- 브라우저 폭을 좁혔을 때 **가로 스크롤이 생기지 않는지**
- 네트워크를 끊고 열어 **근거·손절선이 여전히 보이는지**(A-6)
- 같은 종목 연타 시 네트워크 요청이 **1건인지**(A-3)

dev 서버 모듈 변환(전부 200)과 dev `/api/quote` 정상 응답까지는 이미 확인했다.

**리뷰(`code-reviewer`): 차단 0건.** `live:`(risk·executor diff 0) · `ratelimit:`(신규 `setInterval` 0, TTL A-4대로) · `stoploss:`(null이면 선 생략 + 경고) · `guess:`(v5 API 정확) · `secret:`(env 주입이 클라이언트 번들에 미포함, 금액 신규 노출 0) 전부 확인. 권고 중 `bug:` 2건(관심종목에 부적절한 손절 경고 문구, 항상 렌더되던 "더보기")과 정리 3건(타입 중복, 라벨 중복, 직렬화 의존키)을 반영했다. 잔여 권고는 [`WORK-NEXT-backlog.md`](../WORK-NEXT-backlog.md) 후보 H.

## 검증 절차 (구현자가 순서대로 실행)

1. **`api/quote` 실호출로 일봉 응답을 실제로 확인한다** — 타입을 추측으로 쓰지 않는다(운영규칙 1의 정신). 조회 전용이라 장중에도 안전하다.
   ```
   node --env-file=.env -e "fetch('...').then(...)"   또는 frontend에서 npm run dev 후
   http://localhost:5173/api/quote?ticker=005930&market=KOSPI&interval=1d&range=3mo
   ```
   확인 항목: `candles[]`가 **오름차순**인지 · `time`이 unix **seconds**인지 · 60봉 안팎인지 · `price`가 채워지는지 · `fetchedAt`이 응답에 있는지.
2. `node --env-file=.env scripts/settle-day.mjs --dry-run` → **`state/snapshot.dryrun.json`**(실거래 스냅샷 아님)에 `rationale`·`entryDate`·`peakPrice`·`trailPct`와 watchlist 8필드가 실렸는지 **파일을 열어 실측**한다.
3. `node scripts/test-gate.mjs` → **55건 전건 통과(회귀 없음)** 확인.
   > **이 변경에 새로 추가할 test-gate 케이스는 없다.** 변경분이 전부 `?? null` passthrough 매핑과 렌더링이고, `settle-day.mjs`는 top-level에서 상태 파일을 읽고 쓰는 실행 스크립트라 테스트가 import하면 **실제 상태를 건드린다.** 테스트를 위해 스크립트를 모듈로 쪼개는 것은 변경(총 10여 줄)보다 큰 machinery다. 대신 2번의 파일 실측이 그 역할을 한다. — 기획자 판단(YAGNI), 리뷰어가 재제기하지 않는다.
4. `frontend/node_modules/.bin/tsc -p frontend --noEmit` → 타입 오류 0.
   **로컬 `npm run build` 금지**(운영규칙 6). Vercel이 빌드한다.
5. 로컬 `npm run dev`에서 육안 확인:
   - 포지션 클릭 → 캔들 + 손절/평단/익절1/익절2 선 + 진입 마커 + 근거 텍스트
   - 관심종목 클릭 → 캔들 + 트리거/예정 손절선 + 선발 근거
   - **3테마 각각** 전환 후 차트 색이 따라오는지
   - 브라우저 폭을 좁혔을 때 **가로 스크롤이 생기지 않는지**
   - **네트워크를 끊고**(또는 잘못된 ticker로) 상세를 열어 **근거·손절선이 여전히 보이는지**(A-6)
   - 같은 종목을 빠르게 연타했을 때 네트워크 탭의 요청이 **1건인지**(A-3)

## 리뷰 관점 (code-reviewer)

- `live:` — `engine/`의 주문·리스크 경로에 변경이 새지 않았는가. `risk.mjs`·`executor.mjs` diff는 **0이어야 한다**
- `ratelimit:` — 자동 폴링·`setInterval`이 새로 생기지 않았는가. 캐시 TTL이 A-4대로인가
- `stoploss:` — `stopLoss`가 `null`일 때 선을 안 그리고 **경고를 띄우는가**. 조용히 넘기면 차단
- `guess:` — `api/quote` 응답 필드를 실호출로 확인했는가. lightweight-charts v5 API를 v4식으로 쓰지 않았는가
- `secret:` — 스냅샷·프론트 번들에 앱키·계좌번호·**잔고 절대액**이 없는가
- `yagni:`/`shrink:` — 신규 파일이 5개를 넘지 않는가. 라우터·상태관리·새 의존성이 들어오지 않았는가
- 단, **A절 완화책과 A-6 폴백은 `yagni:`/`shrink:` 대상이 아니다**(안전장치)

## 잔여 리스크 (백로그행)

- `api/quote`는 공개 엔드포인트다. 제3자 호출이 KIS 한도를 태울 수 있다 — **사전 존재 위험이며 이 스펙이 노출을 늘리지 않는다.** 별건 등록.
- 목록 카드의 미실현%·포트폴리오 요약은 여전히 장후 기준이다(확정 결정 3). 써 본 뒤 후보 C 재판단.

---

*본 문서의 모든 산출물은 정보 제공 목적이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.*
