# GUI ↔ 웹 화면 동등화 스펙 (2026-08-25)

**상태:** **완료 (2026-08-25 종결 · 사용자 실화면 확인)** · **크기:** L · **의존:** 없음

**커밋:** `949cd0e`(S1) · `f9beb59`(S2) · `f5a8716`(S3) · `9780801`(S4) · `c00ed93`(더미)

**계기 (2026-08-25 사용자 결정):**

> "웹은 밖에서 읽는 자리이고, gui는 데몬조작과 웹에서 보이는 화면이 다 있어야해"

**T-2 스펙의 "GUI 변경 — `StrategiesView` 는 그대로 둔다" 비범위 결정을 뒤집는다.**
그 결정의 근거는 "GUI 에는 편집 화면이 있으니 읽기 화면은 웹에만 두면 된다" 였는데,
사용자 기준은 **화면의 있고 없음**이지 정보의 도달 가능성이 아니다.

---

## 1. 원칙

| | GUI (Electron) | 웹 (Vercel) |
|---|---|---|
| 역할 | 데몬 **조작** + 웹 화면 **전부** | 밖에서 **읽는** 자리 (읽기 전용) |
| 관계 | **상위집합** | 부분집합 |

- 웹에 새 화면을 만들면 **같은 세션에서 GUI 에도 만든다.** 나중으로 미루면 이 문서가 다시 필요해진다
- 반대 방향은 성립하지 않는다 — GUI 에만 있는 것(START·전략 편집·`.env` 편집·QR)은 **웹에서 원천적으로 불가능**하다(RLS 로 DB 가 막고, 앱키는 로컬을 벗어나지 않는다)
- **컴포넌트를 공유하지 않는다.** `gui/renderer/src/shared/` 가 GUI 뷰를 소유하고 `frontend/src` 를 alias 로 빌려 쓰지 않는다(STATUS 트리별 역할 · 두 트리의 빌드 설정이 얽힌다). 로직은 복제하되 **데이터 경로는 각자**다

---

## 2. 미이식 목록 (2026-08-25 기준 4건)

| 웹 컴포넌트 | 내용 | 데이터 소스(웹·GUI 공통) | 단계 |
|---|---|---|---|
| `OperatingRulesCard` | 국면별 전략·파라미터 8개 | `strategies`+`settings`+`daemon_heartbeat` | **S1 ✅** |
| `DailyRiskCard` | 일일 손실 한도 소진 현황 | `daily_risk` | **S2 ✅** |
| `SignalRadarCard` | 스크리너 후보 사후 채점 | `signals` | **S2 ✅** |
| `TrackRecordCard`(+4) | 전략 성과(차트·월별·전략별·표) | `fills`+`orders` | **S3 ✅** |

### GUI 도 Supabase 를 읽는다 (2026-08-25 사용자 결정)

> "웹에서 supabase을 읽어와서 보여주니까 gui에서도 supabase를 읽어와서 보여주면 어떨까?"

**로컬 파일로 대신하지 않는다.** 세 가지 이유다:

1. **의미가 다른 값이 뜬다.** 로컬 `strategies.json` 은 *다음 기동부터 적용될 값*,
   Supabase 는 *지금 매매에 쓰이는 값*이다(미러 push 가 부팅 시점). 사용자가 원한 것은
   "웹에 있는 그 화면" 이므로 후자라야 한다
2. **경로가 갈라지지 않는다.** `signals`·`fills` 는 누적 이력이라 로컬에 없다 — 일부만
   로컬로 가면 GUI 안에 두 갈래가 생긴다
3. **엔진을 안 건드린다.** 활성 전략 키는 `daemon_heartbeat` 에 이미 있다. 로컬로 가려면
   데몬이 `daemon-status.json` 에 그 값을 더 써야 했다(실제로 넣었다가 이 결정으로 되돌렸다)

**덤:** GUI 에서는 `StrategiesView`(편집 = 다음 값)와 이 카드(= 지금 값)가 한 앱에 나란히
놓여 그 차이가 웹보다 잘 드러난다.

**⚠️ `daily-risk.json` 은 `DailyRiskCard` 의 원천이 아니다 (2026-08-25 확인).** 파일에 든 것은
`baseEquityKRW`·`cashKRW`·`cashSource` 뿐이고, 카드가 보여주는 **실현손익·진입횟수·손실한도·
한도도달**은 데몬 메모리에서 `dailyRiskRow()` 를 거쳐 미러로 바로 나간다(`map.mjs:227` —
인자로 받는 `snapshot` 은 `state/snapshot.json` 이 아니라 데몬이 만든 객체다). 로컬 경로를
검토했다면 여기서 막혔을 것이다.

**단계 기준은 조회 복잡도다:** S1 = 읽기 경로 신설 + 첫 카드, S2 = 단순 조회 둘,
S3 = 2회 조회 + 조인 + 하위 컴포넌트 4개.

---

## 3. Supabase 읽기 경로 (S1 에서 신설 · 완료)

`gui/main/supabaseRead.ts` — PostgREST GET 하나.

- **`@supabase/supabase-js` 를 넣지 않는다.** GUI 런타임 의존성은 0이고(STATUS 트리별 역할)
  필요한 건 GET 뿐이라 `fetch` 로 끝난다
- **`engine/mirror/rest.mjs` 를 import 하지 않는다.** GUI main 은 CJS emit(`module: Node16`),
  engine 은 ESM 이라 dynamic import 가 필요한데 얻는 것이 이 파일 하나 분량이다
- **main 프로세스 전용.** 서비스 롤 키는 이 파일을 벗어나지 않고 렌더러에는 결과만 간다.
  에러 문구도 `scrubKey` 로 씻는다 — PostgREST 는 실패 본문에 요청을 되비추는 경우가 있다
- **읽기 전용(GET).** 쓰기는 데몬의 미러가 소유한다 — 두 프로세스가 같은 테이블에 쓰면
  어느 쪽이 최신인지 알 수 없게 된다
- **던지지 않는다.** `{ rows, error }` 를 돌려주고 카드가 문구를 보인다. **미설정과 "데이터
  없음" 을 구분한다** — 빈 배열로 접으면 화면에서 둘이 같아 보인다
- `.env` 는 데몬과 **같은 파일**을 읽는다(`readEnvText`) — 설정이 두 벌로 갈라지지 않는다

### 3.1 S1 — `OperatingRulesCard` ✅ 완료

- **새 IPC** `operating-rules:read` (`gui/main/operatingRules.ts`) — `strategies`(전체)
  · `settings`(id=1) · `daemon_heartbeat.active_strategy_key` 조회
  - **`strategies`·`settings` 는 하나라도 실패하면 부분 데이터를 내놓지 않는다** — 매핑만 온
    상태는 모든 행이 "전략 없음" 으로 보여 사용자가 설정이 날아갔다고 오해한다(웹과 같은 판단)
  - **하트비트 실패는 카드를 막지 않는다** — 활성 전략 강조만 빠진다
- **새 훅** `useOperatingRules` — 5분 폴링(웹과 같은 주기). 실패해도 마지막 성공 값을 유지한다
- **새 컴포넌트** `shared/components/OperatingRulesCard.tsx` + `.module.css`(rem 직접 값)
  + `shared/lib/operatingRules.ts`(행 조립 순수 함수 · 웹 lib 의 GUI 판)
- 배치: `App.tsx` 맨 아래, `Disclaimer` 위 — 웹과 같은 자리
- **`RegimeBadge` 를 재사용하지 않는다** — GUI 쪽은 신뢰도까지 담는 큰 카드라 행 머리에
  안 들어간다. 라벨 하나짜리 배지를 카드 CSS 에 따로 뒀다
- **"지금 사용 중" 은 데몬이 돌고 하트비트가 신선할 때만** — `daemon.status` 의
  `running`·`heartbeatStale` 로 가른다(웹의 freshness 판정에 대응)
- **반올림하지 않는다** — 실측 확인: 트레일링이 실제로 `1.875%` 다. `toFixed(1)` 이면
  `1.9%` 로 보이고 전략 편집칸과 대조가 안 된다

**검증(2026-08-25):** IPC 실호출 — 전략 3종·매핑 3건 정상 · `build:main`·`build:renderer` 통과.

---

## 4. 남은 단계

`selectRows()` 는 이미 있다 — 각 단계는 IPC·훅·컴포넌트만 더한다.

**공유 유틸(S2 에서 신설):** `shared/lib/format.ts` — `krw`·`krwSigned`·`pct`·`num`·
`signedReturnPct`·`kstToday`·`tradeDate`. GUI 는 컴포넌트마다 로컬 포맷 함수를 두는
관행이었지만, 카드 둘 이상이 함께 쓰는 값은 **규약(부호 글리프·null 표기)이 어긋나면 한
화면에서 마이너스 모양이 갈린다**. S3 도 이것을 쓴다.

### 4.1 S2-a — `DailyRiskCard` ✅ 완료

- 새 IPC `daily-risk:read` → `daily_risk` 조회(`dry_run` 필터 + `trade_date` 내림차순 1건)
- **`dry_run` 필터를 빠뜨리지 않는다** — PK 의 일부라 빠뜨리면 드라이런 행과 실거래 행이 섞여
  어느 쪽 숫자인지 알 수 없게 된다(웹 훅 주석의 경고 그대로). GUI 는 `daemon:status` 의
  `dryRun` 을 그 필터에 쓴다 — 웹의 `DryRunToggle` 에 해당하는 것이 GUI 에는 없고,
  **지금 도는 데몬의 모드가 곧 답**이다
- **`loss_limit_hit` 이 이 카드에서 가장 중요한 값이다** — 참이면 그날 신규 진입이 막힌
  상태이고, 사용자가 "왜 아무것도 안 사지" 를 묻기 전에 화면이 먼저 말해야 한다
- **오늘 행이 아닐 수 있다** — 한도는 일 단위로 리셋되므로 어제의 `loss_limit_hit` 을 오늘
  상태로 주장하면 화면이 거짓말을 한다. 웹처럼 `trade_date` 를 함께 보이고 과거면 경고한다
- **리스크 값을 반올림하지 않는다** — `toFixed(1)` 이면 트레일링 `1.875%` 가 `1.9%` 로 보이고
  GUI 입력칸과 대조가 안 된다(STATUS 기존 지적)

**GUI 의 `dryRun` 결정:** `daemon.status.dryRun` → 없으면 `todayHeartbeat.dryRun` → 둘 다
모르면 **실거래(false)**. 드라이런 파티션에는 화면 확인용 더미가 남아 있어, 모를 때 그쪽을
보이면 거짓이 더 커진다. 카드 머리에 `드라이런 ·` 을 붙여 어느 파티션인지 밝힌다.

**검증(2026-08-25):** IPC 실호출 — 드라이런 `2026-08-25` 행 · 실거래 `2026-08-19` 행 정상.

### 4.2 S2-b — `SignalRadarCard` ✅ 완료

- 새 IPC `signals:read` → `signals` 조회 후 웹의 `signalRadar.ts` 와 **같은 집계**를 적용
- 집계 로직은 웹 `frontend/src/lib/signalRadar.ts` 를 GUI 트리에 복제한다(§1 — 공유 금지)
- **미진입 평균을 따로 낸다** · **추적 중 신호는 목록에서 빼고 요약 숫자로만** — 웹의 개정
  결과를 그대로 따른다(T-3 사용자 지적 반영본)
- 집계는 **렌더러의 순수 함수**가 한다 — main 은 행만 넘긴다
- `SIGNAL_LIMIT` 은 웹과 같은 **100** 이어야 한다. 두 화면이 다른 표본을 보면 숫자가 어긋난다
- 국면 라벨도 `RegimeBadge` 대신 행 안에 두는 작은 배지다(§3.1 과 같은 이유)

**검증(2026-08-25):** 집계 lib 을 esbuild 로 실행해 실데이터 10건에 적용 —
추적중 3 · 채점 6 · 실패 1, **미진입 평균 1.40%(4건) vs 전체 평균 2.31%**,
전략 탭 5개(전체·CORRECTION·SIDEWAYS·UPTREND·미분류), 목록 7건(= 10 − 추적중 3).

### 4.3 S3 — `TrackRecordCard` (+ Chart·Monthly·Strategies·Table) ✅ 완료

- 가장 크다. 웹은 `fillsQuery.ts` 가 `fills` 와 `orders` 를 **두 번 조회해 조인**한다
  (PostgREST embedded relationship 을 못 쓰는 이유가 그 파일 주석에 있다)
- 새 IPC `fills:read` — 같은 2회 조회 + 조인을 main 에서 하고 결과만 넘긴다
- 하위 4개 컴포넌트를 순서대로 옮긴다. **드라이런 토글은 GUI 에 없다** — `DryRunToggle` 은
  웹 전용이고, GUI 는 데몬이 실제로 도는 모드를 그대로 본다
- **파티션이 바뀌면 `key` 로 재마운트한다** — 드라이런에서 고른 전략이 실거래 화면에 남으면
  없는 전략을 고른 상태가 된다(웹 `Main.tsx` 와 같은 규약)
- **`in.(...)` 은 URL 길이 상한에 걸린다** — `ORD_CHUNK=200` 으로 자른다. 1000건을 한 번에
  보내면 414 로 죽고 그 실패가 조용히 삼켜져 **전 건의 사유·전략이 빈다**
- **`FILL_LIMIT` 은 main·렌더러 양쪽에 있다** — 배지 문구의 분모가 실제 상한과 어긋나지
  않게 같은 값(1000)을 유지한다
- **CSS 는 `panels.module.css` 의존을 걷어내고 한 벌로 합쳤다.** GUI 에는 공용 시트가 없다.
  복제한 CSS 의 `--space-*` 26곳을 rem 으로 바꿨다 — 안 바꾸면 padding·gap 이 전부 0 이 된다

**검증(2026-08-25):** IPC 실호출 — 드라이런 17건 · **조인 성공 17/17**(reason·strategy_tag) ·
`ordersJoinFailed` false. 집계: 16거래 · 승률 62.5% · 실현손익 +853,000원(+2.45%) ·
손익비 1.56 · MDD −377,000 · **pnl 불명 1건이 지표 모수(16)에서 빠지고 표 모수(17)에는 남는
규약 확인** · 곡선 16점(2026-06-03 → 08-18) · 전략 4갈래 · 월별 3개월.

---

## 5. S4 — 통합 보드로 기존 4개 섹션 대체 ✅ 완료 (2026-08-25)

> "gui에서도 웹처럼 보유 종목, 전략 포착 종목, 종목 정보보는 창을 만들수있나?
>  그럼 보유 포지션·오늘 체결·오늘 주문·전략 포착 종목을 대체할수있잖아"

S1~S3 이 **웹에만 있던 화면을 더한 것**이라면, S4 는 **GUI 에 이미 있는 화면을 웹 것으로
바꾼다.** 대상은 스냅샷 기반 4개 섹션이다.

### 5.1 지금 무엇이 문제인가

| GUI 현재 섹션 | 원천 | 신선도 |
|---|---|---|
| 보유 포지션 | `daemon.status.positions` 오버레이 | 장중 실시간 ✅ |
| 오늘 체결 | `snapshot.json` | **장후 기준** — 정산 전에는 어제 것 |
| 오늘 주문 | `snapshot.json` | **장후 기준** |
| 전략 포착 종목 | `snapshot.json` (계획의 candidates) | **정적** — 포착가·현재가가 안 움직인다 |

세 섹션이 "장후 기준" 이라 장중에는 오늘을 말하지 못한다. 포착 종목은 특히 나쁘다 —
**현재가는 로컬 파일에 아예 없다.** 데몬이 `markWatchPrice()` 로 미러에만 밀어 올린다.

**상세 창은 이미 있다** — `StockDetail`(403줄)이 웹 `BoardDetail` 과 같은 역할을 한다
(가격·수량·라인·근거·캔들차트). 차이는 표시 방식(오버레이 모달 vs 인라인 패널)과 원천이다.

### 5.2 사용자 확정 사항 (2026-08-25)

1. **오늘 체결·주문은 상세 창 안으로** — 종목을 고르면 그 종목의 오늘 체결·주문을 보인다.
   지금은 종목과 무관한 전체 목록이라 "이 종목이 왜 팔렸나" 를 눈으로 맞춰야 한다.
   전체 이력은 전략 성과 카드가 이미 최근 20건 매도를 보여준다
2. **보유·포착 둘 다 Supabase** — 웹과 정확히 같은 화면이 되고 경로가 하나로 통일된다.
   보유는 로컬 오버레이가 미러보다 빠르지만(파일 먼저, push 나중), 그 차이를 감수한다

### 5.3 구성

- **새 IPC** `positions:read` · `watchlist:read` · `orders:read`(오늘 주문 · 종목별)
  — `fills` 는 S3 의 `fills:read` 를 재사용한다
- **새 컴포넌트** `PortfolioBoard`(좌: 보유/포착 리스트 · 우: 상세) + `BoardDetail`
  — 웹 복제. 캔들은 GUI 의 기존 `useCandles` IPC 에 연결한다
- **제거** — `PositionList`·`FillLog`·`TradeLog`·`WatchlistPanel` 섹션 4개
- **오버레이를 걷어낸다 (2026-08-25 사용자 지시)** — `StockDetail` 은 `position: fixed` 모달로
  떴다. 웹처럼 **리스트 옆에 나란히** 두는 인라인 패널로 바꾼다. 모달은 열고 닫는 동작이
  하나 더 붙고, 리스트와 상세를 **동시에** 볼 수 없어 종목을 옮겨 다니며 비교하기 어렵다
- **반응형**: ≥1024px 좌우 2단 · <1024px 세로 스택(웹과 같은 분기)
- **정렬은 재추론 금지**: 보유 `entry_date` 오름차순 · 포착 `added_at` 오름차순, 동률이면
  티커순. **등락률로 정렬하지 않는다** — 폴링마다 순위가 바뀌면 방금 누른 종목이 자리를 옮긴다
- **등락률 기준이 둘로 갈린다**: 보유 `(last−avg)/avg` · 포착 `(last−captured)/captured`.
  **한 식으로 합치지 마라**
- **드라이런 배너는 유지한다** — 가짜 보유를 실보유로 오독하면 안 된다(기존 불변식)

### 5.4 주의

- **`postgres_changes` 를 쓰지 않는다.** GUI 는 main 의 REST 조회라 애초에 구독이 아니지만,
  `positions`·`watchlist` 는 Realtime 금지 대상이라는 사실을 여기에도 적어 둔다
  (DELETE 가 RLS 를 우회하고 데몬은 이 두 테이블의 행을 실제로 지운다)
- **`dry_run` 파티션** — S2·S3 과 같은 규약. `riskDryRun` 을 그대로 쓴다

### 5.5 구현 메모 (2026-08-25)

- **`useDragScroll` 을 옮기지 않았다.** 웹에 그것이 있는 이유는 모바일 터치이고, GUI 는
  데스크톱이라 휠·스크롤바로 충분하다. 옮겼다면 `data-no-drag-scroll` 함정(네이티브 리스너라
  React 의 `stopPropagation()` 으로 못 막는다)까지 따라왔을 것이다
- **`trailing_stop` jsonb 는 camelCase 다** — 컬럼명은 snake_case 지만 **값은 엔진이 쓴 객체가
  그대로 들어간다**(`activateAtPct`·`trailPct`·`active`·`peakPrice`). 처음에 snake_case 로
  추측했다가 타입 오류로 잡혔다
- **오늘 주문 필터는 KST 자정을 UTC 로 환산해 넘긴다** — `placed_at` 이 timestamptz 라 UTC 로
  비교된다. 로컬 날짜 문자열을 그대로 쓰면 00:00~09:00 KST 주문이 어제로 밀린다
  (실측 확인: 오늘 KST 자정 = `2026-08-24T15:00:00Z`)
- **`useNow` 를 새로 만들었다** — 보드가 포착 시세의 신선도("N분 전")를 표시하는 데 쓴다.
  네트워크 호출이 아니라 폴링 주기(60초)에 영향이 없다
- **죽은 컴포넌트 6종을 지웠다** — `PositionList`·`PositionCard`·`FillLog`·`TradeLog`·
  `WatchlistPanel`·`StockDetail`. 서로만 참조하고 있어 통째로 도달 불가였다

**검증(2026-08-25):** IPC 3종 실호출 정상(쿼리·필터 경계 확인). 실보유가 없어 보드가 빈 채로만
보였기에 **드라이런 파티션에 더미 6행**을 넣어 레이아웃·분기를 확인했다
(`scripts/seed-board-dummy.mjs` · 정리 SQL 은 STATUS.md). **사용자 실화면 확인 완료.**

**⚠️ 더미는 실테스트 전에 지운다** — 티커가 실보유와 겹치므로 `rationale` 접두사와
`source='DUMMY'` 로 지운다(티커로 지우면 진짜 보유까지 날아간다).

---

## 6. 불변식

1. **`frontend/src` 를 GUI 가 alias 로 빌려 쓰지 않는다** (STATUS 트리별 역할)
2. **GUI 런타임 의존성 0 을 유지한다** — Supabase 조회는 `fetch` 로
3. **서비스 롤 키는 main 프로세스를 벗어나지 않는다**
4. **읽기 전용** — 이 4개 화면 어디에도 주문·편집 버튼이 없다
5. **`--space-*` 토큰을 쓰지 않는다** — GUI CSS 는 rem 직접 값(CLAUDE.md 함정)
6. **KIS 호출 0 · LLM 0** — 전부 이미 있는 데이터를 읽는다
7. **제0원칙** — 유료 인프라 0 · 새 의존성 0. Supabase 조회 증가는 free tier 안

---

## 7. 검증

각 단계 공통:

- `npm --prefix gui run build:renderer` · `build:main`
- GUI 실행 후 해당 카드가 뜨는지 · 웹과 값이 같은지 대조
- 3테마(라이트·다크·엑셀) — GUI 테마 토글로 확인
- 데이터 부재 시(파일 없음 / Supabase 미설정) 카드가 **조용히 사라지지 않고** 상태를 말하는지

S2·S3 추가:

- `.env` 에서 `SUPABASE_SERVICE_ROLE_KEY` 를 비우고 "미설정" 표시 확인
- 서비스 롤 키가 렌더러 번들·DevTools 에 노출되지 않는지 (`grep` 으로 확인)

---

## 8. 완료 조건

- [x] **S1 — `OperatingRulesCard` GUI 표시 + Supabase 읽기 경로 신설 (2026-08-25)**
- [x] **S2 — `DailyRiskCard`·`SignalRadarCard` GUI 표시 (2026-08-25)**
- [x] **S3 — `TrackRecordCard` + 하위 4개 GUI 표시 (2026-08-25)**
- [x] **S4 — 통합 보드로 기존 4개 섹션 대체 (2026-08-25)**
- [x] STATUS.md 트리별 역할 문구 갱신
- [x] 스펙을 `docs/archive/` 로 이동 · STATUS 이력 추가

---

## 9. 면책

본 문서는 시스템 설계 기록이며 투자 자문이 아니다.
