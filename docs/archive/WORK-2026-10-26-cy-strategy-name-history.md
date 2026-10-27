# 스펙: 후보 `CY` — 신호 레이더·전략 성과에 **종목명 · 진짜 전략 이름** + 신호 레이더 가독성

- **상태:** 구현·리뷰 차단 0 (2026-10-26 · 사용자 지시 *"둘 다 진행해줘"*) · ✅ `0034` 자동 적용 확인(2026-10-26 15:16 KST · 데몬 로그 `[mirror] 활성화 — 스키마 v34`) · ✅ **실물 통과 2026-10-27 → 종결**(사용자 육안 — 웹·GUI 전략 성과 표 · 신호 레이더 요약 표에 *"하락장 상대강도 돌파"* · mini_pc 로컬 `trades.jsonl` 오늘 행 `strategyKey`·`name` 실림)
- **출처:** 2026-10-26 디자인 평가 후속. 사용자: *"신호레이더와 전략성과에서 종목들이 종목명과 어떤 전략인지를 보여줄수있나? 20일선 +% 5일 +%으로 보여지니까 어떤건지 모르겠다. 신호레이더도 포착이 늘어나면 날수록 보는데 가독성이 안좋은거 같아"*
- **크기:** M (CY-D 데이터 S · CY-U 화면 M)

## 0. 문제 (착수 실측 — 코드 판독)

두 카드의 "전략" 축은 `strategy_tag` 다. 이 값은 전략 이름이 아니라 `build-plan.mjs::planCandidate` 가 후보마다 조립한
**국면 + 지표 조각**(`UPTREND · 20일선 +2.1% · 5일 +1.5%`)이라 종목마다 값이 다르다 → **종목 하나 = 칩 하나**가 되고
전략(`rsi2-pullback` 등)과 연결되지 않는다. `signals`·`orders` 에는 `strategy_key` 가 없다(`positions`·`watchlist` 에만 있음 — BI·④).
체결 표(`fills`+`orders`)에는 종목명도 없다.

## 1. CY-D — 데이터: 신호·주문에 전략 키(+주문에 종목명)를 남긴다

1. **마이그레이션 `0034`** — `signals.strategy_key text` · `orders.strategy_key text` · `orders.name text`.
   ⛔ FK·not null·default·CHECK 금지(0020 BI 와 같은 근거 — 미러 사본 지연 시 23503 으로 drain 정지 · 기존 행 검사로 버전 정지).
   `VITE_APP_MIN_SCHEMA_VERSION` 은 올리지 않는다(6 유지 · 표시 전용).
2. **기록 원천** — 신호 객체에 실어 `trades.jsonl` 로 흘린다. 판정 로직은 건드리지 않는다(필드 추가뿐).
   - `engine/risk.mjs` 매수 신호: `strategyKey: candidate.strategyKey ?? null` · `name: candidate.name ?? null`.
   - `engine/risk.mjs::sell()`: `strategyKey: position.strategy_key ?? null` · `name: position.name ?? null` (포지션 필드명은 snake `strategy_key` — 진입 당시 전략 유지 §5.2.1).
   - `engine/executor.mjs` 주문 레코드·`ORDER_TIMEOUT` 레코드: `strategyKey`·`name` 을 신호에서 그대로(없으면 null).
   - ⛔ 모르는 값을 지어내지 않는다 — 옛 포지션·사용자 정의 경로에서 없으면 `null`.
3. **미러** — `STRATEGY_KEY_HISTORY_SCHEMA_VERSION = 34`. 미만 DB 에는 **키 자체를 싣지 않는다**(PGRST204 → drain 정지 · v9·v20 선례).
   - `signalRow(..., schemaVersion)` → `strategy_key` · `tradeRows(records, schemaVersion)` → orders 의 `strategy_key`·`name`.
4. **읽기** — 웹 `fillsQuery`·GUI `gui/main/fills.ts` 의 orders 조인은 `select=*` 로 바꾼다(v34 미만 DB 에서 없는 컬럼을 이름으로 고르면 400 → 조인 통째 실패). `signals` 는 이미 `select=*`.
5. **소급 없음** — 이미 쌓인 행은 `strategy_key = null` 이다. 채우지 않는다(추측 금지) · 화면이 "전략 기록 없음" 으로 가른다.

## 2. CY-U — 화면 (웹·GUI 두 벌 동형)

### 2.1 묶음 규칙 (두 카드 공통 · `lib/strategyGroup.ts` 1벌 · 두 트리 사본)

행마다 묶음 키를 하나 정한다 — **전략 키가 있으면 전략, 없으면 국면, 그것도 없으면 미분류.**
- `strategy_key` 있음 → 키 `key:<k>` · 라벨 `strategyDisplayName(k, strategies)`(못 찾으면 키 원문 · BI E-1 규약).
- 없음 + `strategy_tag` 첫 조각(`' · '` 앞)이 있음 → 키 `regime:<첫조각>` · 라벨 `상승장 · 전략 기록 없음` 등(국면 4종은 한국어, 그 밖 문자열은 원문).
- 둘 다 없음 → `미분류`.
- 순서 고정: 전체 → 전략 묶음(라벨 오름차순) → 국면 묶음(라벨 오름차순) → 미분류(T-1b §2 불변식 2 승계 — 성과순 정렬 금지).

### 2.2 근거 문구 풀어쓰기 (`plainTagDetail`)

`strategy_tag` 의 지표 조각만 사람 말로: `20일선 +2.1%` → `20일 평균선보다 2.1% 위` · `−1.2%` → `… 1.2% 아래` · `5일 +1.5%` → `최근 5일 +1.5%`.
모르는 조각은 원문 그대로(⛔ 버리지 않는다). 국면 조각은 한국어 라벨.

### 2.3 신호 레이더

- 전략 칩 줄 → **전략별 요약 표**(묶음 · 건수 · 승률 · 미진입 평균). 줄을 누르면 목록이 그 묶음만.
- 목록 위 **결과 필터**(전체 / 익절 도달 / 손절 터치 / 미진입만) + **정렬**(최신순 / 수익률 높은순 / 낮은순).
- 목록은 **날짜 머리줄**(`10-24 (금) · 3건`)로 묶는다(최신순일 때만 · 수익률순은 평평한 목록).
- 행: **종목명**(없으면 티커) + 티커·시장 · 전략 이름 + 풀어 쓴 근거 · 포착가 · 20일 뒤 수익률 · 결과 배지.
- **더 보기** — 처음 20건, 누를 때마다 +20. 필터·정렬·묶음을 바꾸면 20으로 되돌린다.
- 추적 중 제외·채점 불가 표시·요약 지표 계산은 현행 그대로(`signalRadar.ts` 의 집계 함수 무변경).

### 2.4 전략 성과

- 전략 카드 묶음을 2.1 규칙으로.
- 체결 표: 종목 칸 = `orders.name`(없으면 같은 화면이 이미 읽은 신호·보유·포착의 이름 · 그래도 없으면 티커) + 티커 작게 · 전략 칸 = 묶음 라벨(+근거 문구 작게).
- 손익 계산·집계는 무변경(묶음 키만 바뀐다).

## 3. 비범위

- `strategy_tag` 생성(`build-plan`)·알림 문구는 그대로(텔레그램 사용자 습관 · 별도 판단).
- 옛 행 소급 채우기 · `fills` 테이블 컬럼 추가(조인으로 충분).

## 4. 게이트

- `G-CY1` 미러 — v33 이면 orders·signals 에 `strategy_key`·`name` 키 0 · v34 면 값 그대로 · null 은 null.
- `G-CY2` 엔진 — 매수·매도 신호와 주문 레코드에 `strategyKey`·`name` 이 실린다(포지션 snake 키 원천) · 판정 결과 불변.
- `G-CY3` 묶음 — 키 > 국면 > 미분류 · 순서 고정 · 풀어쓰기(위/아래/모르는 조각 원문).
- `G-CY4` 읽기 — 두 fills 조인이 orders 를 `*` 로 읽는다(컬럼 이름 나열 0).
- `G-CY5` 두 트리 동형 — `strategyGroup.ts` 바이트 동일.

면책: 화면·기록 변경이며 투자 자문이 아니다.

## 실측 기록 — 실측 대장에서 이관 (2026-10-27)

> 대장 행에 쌓였던 관측 기록 원문이다. **남은 조건은 대장 행이 갖는다** — 여기는 기록이다.

> | `CY` | ✅ ① 스키마 v34 적용 확인 2026-10-26(사용자 · 데몬 로그 `15:16:45 KST [mirror] 활성화 — 스키마 v34`) · ⏳ **남은 것:** 그날 첫 포착(signals)·첫 주문(orders) 행에 `strategy_key`·`name` 이 실린다 → 웹·GUI 신호 레이더 요약 표·전략 성과 표에 **전략 이름**이 보인다(옛 행은 "전략 기록 없음") · 10-26 v34(15:16:43) 이후 새 signals·orders 행 0 → 미관측(다음 거래일) · ⚠️ 두 PC 는 같은 날 갱신(옛 빌드는 키를 안 싣는다 · 깨지지는 않는다) · 10-27 mini_pc: 주문 발생 · 로컬 `trades.jsonl` 오늘 행 전부 `strategyKey=downtrend-rs-breakout`·`name`·`strategyTag` 실림 · ⏳ 원격 orders 행·웹/GUI 전략 성과 표 **전략 이름 표시 육안** 남음(signals 는 로컬 파일 없음) · ✅ 10-27 사용자 육안: **웹·GUI 전략 성과 표에 전략 이름 표시**(orders 축 통과) · ⏳ **남은 것: 신호 레이더 요약 표의 전략 이름(signals 축) 1회** | [`CY`](WORK-2026-10-26-cy-strategy-name-history.md) |
