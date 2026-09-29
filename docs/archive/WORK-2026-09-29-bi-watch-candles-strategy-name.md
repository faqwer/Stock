# 스펙: 후보 `BI` — 포착 종목 캔들 캐시 · 전략 이름 표시

> 상태: **완료** — 구현·리뷰(차단 0)·커밋 `5281c3d`(엔진) + `1edd4fd`(표시) · 실물 확인 2026-09-29(1단계 임시 루트 · GUI·웹 전략 이름) · 사용자 판정 Q1·Q2 확정(2026-09-29) · 2026-09-29 · 원천: [백로그 후보 BI](../WORK-NEXT-backlog.md) · 사용자 지정 다음 작업
> ⛔ 구현·리뷰·커밋이 끝나기 전에 `docs/archive/` 로 옮기지 마라(CLAUDE.md 2026-08-31 실패 사례).

## 1. 목적

① 장전 1단계가 **이미 받은** 최종 후보의 D봉을 로컬 캔들 캐시에 남겨, 포착 종목 상세 차트가 장후 정산을 기다리지 않게 한다(KIS +0).
② 포착 목록·상세와 **보유 상세 배지**에 **전략 이름**(`strategy_key` → `display_name`)을 GUI·웹 둘 다 표시한다(보유 배지는 Q2 확정).

## 2. 실측으로 닫은 전제 (착수 전 확인 완료 · 2026-09-29 코드 확인)

| # | 전제 | 판정 | 근거 |
|---|------|------|------|
| P1 | 1단계가 D봉을 이미 받는다 | **참** — 종목당 `fetchSeries(... { plan: PERIOD_PLAN.D, today: prevDay })` 3회 · 반환은 오름차순 원봉 배열 | `scripts/screen-candidates.mjs:275-296` |
| P2 | 그 봉이 밖으로 나오는가 | **아니다** — `enrich` 가 지표만 남기고 `candles` 를 버린다 | `screen-candidates.mjs:299-329` |
| P3 | 기존 캐시의 원천 | `state/candles/<ticker>.json` = `{ ticker, name, updatedAt, periods: { D, W, M } }` · 봉은 **KIS `getCandles` 원행 그대로**(1단계와 같은 함수 · 같은 shape) · 오름차순 | `scripts/fetch-candles.mjs:223·316-323` |
| P4 | 쓰기 방식 | `engine/state.mjs::writeJSON` = `<path>.tmp` → `renameSync`(원자적). ⚠️ tmp 이름이 **프로세스 공통**(`.tmp` 고정) | `engine/state.mjs:46-51` |
| P5 | D-only 병합 선례 | **있다** — `fetchUniverseCandles` 가 `periods` 스프레드 유지 + `want = max(기존 D 길이, 계획)` + `mergeSeries` | `fetch-candles.mjs:419-429` |
| P6 | `mergeSeries` 는 무엇을 지우나 | 합집합 후 `slice(-want)` — **최신 봉을 지우지 않는다**(가장 오래된 쪽만 자른다) · 같은 날짜는 incoming 이 이긴다 | `fetch-candles.mjs:213-221` |
| P7 | `rollover-lines` 신선도 | `periods.D` 마지막 봉 `date === 오늘(KST)` · `updatedAt` 은 **읽지 않는다** · 파일 판독 실패는 `{}`(파생 건너뜀 · fail-safe) | `scripts/rollover-lines.mjs:268-288` |
| P8 | 캐시 소비자 | GUI 상세 차트 `gui/main/candles.ts::readCandles`(`periods[period]` 만 읽음 · `updatedAt` 미사용) · 웹은 **로컬 파일이 아니라 Supabase `candles`**(`frontend/src/hooks/useCandles.ts`) · `rollover-lines` · 팩터 모멘텀(`periods.D`) | 각 파일 |
| P9 | 이 기능의 존재 이유 | 장후 수집은 **보유 ∪ 그날 계획 후보**만 받는다(`candleTargets`). 오늘 새로 포착된 종목은 보통 캐시가 없거나 **유니버스 패스의 100봉 D 뿐**이라, 장중 상세 차트가 비거나 120일선(화면 밖 119봉 필요)이 깨진다 — 그날 저녁 정산 뒤에야 채워진다 | `fetch-candles.mjs:121-131·383-438` |
| P10 | 포착 = 1단계 top 의 부분집합인가 | **새틀라이트는 참** — 2단계 `build-plan --candidates premarket-stage1-<날짜>.json` · 코어 후보는 팩터 스냅샷 경로(범위 밖 · §8) | `scripts/premarket.mjs:246·325` |
| P11 | 1단계와 장후 수집의 겹침 | **락으로 막히지 않는다** — 1단계는 `acquireBuildPlanLock`, `settle-day`/`fetchCandles` 는 데몬 pid 만 본다. 겹치는 경로는 수동 실행(CLI · 계획 없는 날 저녁 GUI 브리핑)뿐 · GUI `BUSY` 는 브리핑끼리만 막는다 | `gui/main/premarket.ts:246` · `settle-day.mjs:321-360` |
| P12 | 계획 `candidates[].strategyTag` 의 내용 | **전략 이름이 아니다** — `"UPTREND · 20일선 +2.1% · 5일 +3.0%"`(국면 + 지표 조각) | `scripts/build-plan.mjs:352` |
| P13 | `candidates[].strategyKey` | **항상 있다** — `apply-plan` 이 누락·미존재를 계획 전체 exit 1 로 거부 | ARCHITECTURE §4.2 |
| P14 | DB `watchlist` 컬럼 | `strategy_tag` 만 · `strategy_key` **없음** | `0001_init.sql:67-87` · `0009`·`0011` |
| P15 | 이름 원천 | GUI·웹 **둘 다 Supabase `strategies`**(GUI 는 `operating-rules:read` IPC → `supabaseRead`) · 최상위에서 이미 로드 중(`App.tsx:89` · `Main.tsx:68`) | `gui/main/operatingRules.ts:4·70` · `frontend/src/hooks/useOperatingRules.ts:29` |
| P16 | GUI 포착 목록 원천 | 로컬 계획 파일이 아니라 **Supabase `watchlist`**(`gui/main/board.ts:109`) — 마이그레이션 하나가 두 화면을 같이 덮는다 | |
| P17 | 스키마 최대 번호 | `0019` — 다음은 `0020`(⚠️ `AN`·`BB`·`AU-3` 도 노린다) | `supabase/migrations/` |

**판정 — 마이그레이션 필요.** `strategy_tag` 에는 전략 키도 이름도 없어서(P12) 마이그레이션 0건 대안은 성립하지 않는다. ⛔ `strategyTag` 에 이름을 끼워 넣는 대안은 **반려** — 그 문자열은 `positions` → `trades.jsonl` → `orders.strategy_tag` → 텔레그램·성과표 태그 탭으로 흐르고, 바꾸면 과거 행과 신규 행의 태그 규약이 갈려 **소급이 불가능하다**(`AB` 와 같은 축).

## 3. 변경 대상

- `scripts/fetch-candles.mjs` — **동기** 헬퍼 `cacheDailyCandles(ticker, name, candles)` 1개 export(아래 규칙 A)
- `scripts/screen-candidates.mjs` — `enrich` 에 선택 인자 `sink`(Map) · `main()` 에서 stdout 출력 뒤 top 후보만 캐시
- `supabase/migrations/00NN_watchlist_strategy_key.sql` — `watchlist.strategy_key text` 1컬럼(규칙 C)
- `engine/mirror/map.mjs` — `WATCHLIST_STRATEGY_KEY_SCHEMA_VERSION` 상수 · `watchlistRows(plan, dryRun, schemaVersion = 0)`
- `engine/mirror/index.mjs::markWatchlist` — `state.schemaVersion` 전달(한 줄)
- `frontend/src/lib/types.ts` · `gui/renderer/src/types/daemon.d.ts` — `WatchlistRow.strategy_key?: string | null`
- 표시: `frontend/src/components/{PortfolioBoard,BoardDetail}.tsx` · `gui/renderer/src/shared/components/{PortfolioBoard,BoardDetail}.tsx` · 두 `App`(`gui/renderer/src/App.tsx` · `frontend/src/routes/Main.tsx`)에서 `strategies` prop 전달
- `scripts/test-gate.mjs` — `G-BI1`~`G-BI6`
- `CLAUDE.md` — *"v7 이후(현재 v19)"* 의 버전 숫자만 갱신(`VITE_APP_MIN_SCHEMA_VERSION` 은 **6 유지**)
- 상태 파일 마이그레이션: **불필요** — 캔들 파일 shape 무변경 · 계획 파일은 이미 `strategyKey` 를 갖는다(옛 계획의 부재는 `null` 로 간다)

## 4. 규칙

### A. `cacheDailyCandles(ticker, name, candles)` — 1단계 전용 D봉 병합 쓰기

**동기 함수다. 던지지 않는다.** 반환 `{ written: boolean, reason: 'written'|'unchanged'|'empty'|'bad-ticker'|'read-failed'|'write-failed' }`.

1. `ticker` 가 `/^\d{6}$/` 가 아니면 → `bad-ticker`(파일 경로가 되는 값이다 · 파일 무접촉).
2. `candles` 가 배열이 아니거나 길이 0 → `empty`(무접촉).
3. 대상 경로 = `candleFilePath(ticker)`(⛔ 경로 사본 금지).
4. **3분기 판독** (`ensureLocalSeed` 와 같은 결):
   - 파일 **부재**(`existsSync` false) → `prev = null` 로 진행
   - 파일이 있는데 읽기·파싱 **실패** → `read-failed` · **파일 무접촉**(⛔ `readCandleFile` 의 `null` 을 그대로 쓰지 마라 — 부재와 실패를 접으면 잠긴 파일(EBUSY) 하나가 **W·M 을 지운 D-only 파일로 덮인다**)
   - 정상 → `prev`
5. `want = Math.max(prev?.periods?.D?.length ?? 0, PERIOD_PLAN.D.want)` · `mergedD = mergeSeries(prev?.periods?.D, candles, want)`.
6. **새 정보가 없으면 쓰지 않는다:** `mergedD` 의 날짜 집합이 `prev.periods.D` 의 날짜 집합과 같으면 → `unchanged`(무접촉). 장후 정산이 그날 이미 받은 종목은 전부 여기로 빠진다 — 쓰기 대상이 **캐시가 없거나 짧은 종목**으로 줄어 P11 경합 면이 거의 사라진다.
7. 쓰는 객체: `{ ticker, name: prev?.name ?? name ?? null, updatedAt: new Date().toISOString(), periods: { ...(prev?.periods ?? {}), D: mergedD } }`.
   - `periods` 스프레드로 **W·M 을 그대로 둔다**(⛔ `periods: { D }` 금지).
   - `updatedAt` 은 다른 두 쓰기 경로와 같은 뜻(*"언제 썼나"*)으로 갱신한다 — 신선도 판정의 입력이 아님을 P7·P8 이 확인했다.
8. 쓰기는 **프로세스 고유 tmp**(`<path>.<process.pid>.tmp`) → `renameSync`. ⛔ 공용 `writeJSON` 의 시그니처를 바꾸지 마라(전역 소비자). 이유: 공용 `.tmp` 는 겹친 장후 수집(`fetchCandles`)의 rename 을 `ENOENT` 로 만들고, 그쪽 루프의 `writeJSON` 은 try 밖이라 **그날 캔들 수집 나머지 전체와 미러 push 가 날아간다**(P11).
9. 쓰기 예외 → `write-failed`(tmp 잔여물은 지우기 시도 · 실패해도 무시).
10. **4~8 사이에 `await` 금지**(읽기와 쓰기 사이 창을 ms 로 묶는다 · 동기 함수인 이유).

### B. `screen-candidates.mjs` 배선

1. `enrich(candidate, { fetchFn, today, sink })` — `sink` 가 Map 이면 `candles.length > 0` 일 때 `sink.set(ticker, candles)`. 기본값 없음 → 게이트의 기존 호출(`G-D9`·`G-D10`·`G-BD1`)은 동작·호출 수 무변경.
2. ⛔ `enrich`·`fetchCandlesResilient` 안에서 파일을 쓰지 마라 — 게이트가 이 함수를 직접 부르므로 **테스트가 실제 `state/candles/` 를 덮는다.**
3. ⛔ 반환 객체·stdout JSON·`premarket-stage1-<날짜>.json` 에 봉 배열을 싣지 마라(60종목 × 251봉 · 2단계가 그 파일을 파싱한다).
4. `main()` 에서 **`process.stdout.write(JSON.stringify(out ...))` 뒤, `warmFundamentals` 앞**에 top 후보(`top`, ≤ LIMIT)만 순회해 `cacheDailyCandles(c.ticker, c.name, sink.get(c.ticker))`.
   - 대상은 `top` 뿐이다(⛔ `pools` 60종목으로 넓히지 마라 — 포착 후보는 top 의 부분집합이다 · P10).
   - 블록 전체를 바깥 try 로 감싼다 · 결과는 **stderr 한 줄**(`캔들 캐시 N종목 — 기록 a · 변화없음 b · 실패 c`). ⛔ stdout 금지(premarket 이 JSON 으로 파싱한다).
   - **exit code 를 바꾸지 않는다** — 표시용 캐시 실패가 그날 선발을 죽이면 안 된다(재무 워밍 실패 모드 #19 와 같은 결).
5. KIS 호출 **0건 추가** — 새 `fetchSeries`·`getCandles` 호출이 없다.
6. DOWNTREND 조기 반환 경로는 무변경(봉이 없다).

### C. 마이그레이션 `00NN_watchlist_strategy_key.sql`

1. 번호 = **커밋 시점 `supabase/migrations/` 최대 + 1**(오늘 기준 `0020`). ⛔ 예약 번호 건너뛰기 금지 · `AN`·`BB`·`AU-3` 가 먼저 커밋되면 그 다음 번호를 쓴다.
2. 본문: `alter table public.watchlist add column if not exists strategy_key text;` + `comment on column` + `insert into public.schema_version (version) values (NN) on conflict do nothing;` + `notify pgrst, 'reload schema';`(0011 형식).
3. ⛔ **FK 금지**(`references strategies`) — `strategies` 는 데몬이 밀어 넣는 미러 사본이고 `AU-2` R2-7 게이트가 그 push 를 **건너뛸 수 있다.** 사용자 정의·새 키가 원격에 없는 날 watchlist upsert 가 23503 으로 4xx → 그 슬롯이 안 비워져 **drain 아래가 세션 내내 멈춘다**(`Z-8` 유형).
4. ⛔ `not null`·`default`·`check` 금지(0018 유지 선례 · 기존 행 검사로 스키마가 멈춘다).
5. `VITE_APP_MIN_SCHEMA_VERSION` **올리지 않는다**(표시용 · 없으면 이름 배지만 빈다).

### D. 미러

1. `map.mjs` 에 `export const WATCHLIST_STRATEGY_KEY_SCHEMA_VERSION = NN`(C-1 의 번호와 **같은 값** · `CAPITAL_SCHEMA_VERSION` 과 같은 형태의 주석).
2. `watchlistRows(plan, dryRun, schemaVersion = 0)` — `schemaVersion >= 상수` 일 때만 `strategy_key: str(c.strategyKey)` 를 싣는다. 미만·기본값 0 이면 **키 자체가 없다**(미적용 DB 에 실으면 PGRST204 → 슬롯 미소거 → drain 정지 · v9 선례).
3. `markWatchlist` 가 `state.schemaVersion` 을 넘긴다.
4. ⛔ `strategy_tag` 매핑은 그대로 둔다(성과표·신호 레이더 태그 탭이 그 문자열을 쓴다).
5. `signalRow`·`signals` 테이블은 범위 밖(⛔ 이 스펙에서 컬럼을 더하지 마라).

### E. 표시 (두 트리 동일 규칙)

1. 트리마다 순수 함수 **하나**: `strategyDisplayName(key, strategies)`
   - `key` 가 `null`/빈 문자열 → `null`(표시 안 함)
   - `strategies` 배열에서 `strategy_key === key` 인 행의 `display_name`(비어 있지 않은 문자열) → 그 값
   - 못 찾음·`strategies` 가 `null`(로드 실패) → **`key` 원문**(⛔ *"알 수 없음"*·빈칸으로 접지 마라 — 원격 `strategies` 가 push 게이트로 늦는 날이 정상적으로 있다)
2. 원천은 **이미 로드된** `useOperatingRules` 결과의 `strategies` 를 `PortfolioBoard` → `BoardDetail` 로 prop 전달. ⛔ 새 Supabase 쿼리·폴링·IPC 채널을 만들지 마라.
3. 위치: ① 포착 목록 행의 보조줄(`rowSub`) — `티커 · 전략이름` ② 포착 상세 배지 — 전략 이름 배지를 **기존 `strategy_tag` 배지 앞에** 추가(`strategy_tag` 배지는 유지).
   ③ **보유 상세 배지**(Q2 확정) — 두 `BoardDetail` 의 `p.strategy_key` 원문 배지(GUI `:105` · 웹 `:96`)를 `strategyDisplayName(p.strategy_key, strategies)` 로 바꾼다. `positions.strategy_key` 는 이미 미러에 있다(마이그레이션 무관). 키가 `null` 이면 배지를 그리지 않는다(지금과 같음).
4. 포착 행에 `strategy_key` 가 없으면(v20 미적용 DB · 옛 행) ①② 두 자리 모두 **지금과 같은 화면**이다.
5. ⛔ `settings.<regime>_strategy_key(s)`·`active_strategy_key` 로 포착 종목의 전략을 **유도하지 마라** — 원천은 그 행의 `strategy_key` 하나다(`G-Z9` · 출하 기본이 한 전략을 두 국면에 담는다).
6. GUI CSS 는 rem 직접 값(`--space-*` 없음) · 웹 고정 요소 신설 없음.

## 5. 불변식

- 1단계 캐시 쓰기는 **기존 봉·다른 주기를 지우지 않는다**(합집합 · `periods` 스프레드 · 판독 실패 무접촉).
- 1단계가 쓰는 봉의 마지막 `date` 는 **KST 실행일 미만**이다(`BD` 요청 범위) → `rollover-lines` 의 *"마지막 D봉 = 오늘"* 을 **거짓으로 참이 되게 할 수 없다.** 오늘 봉이 이미 있으면 P6 에 의해 남는다.
- 1단계의 exit code·stdout·산출물 파일은 캐시 결과와 무관하다.
- KIS 호출 수 불변(1단계 종목당 3회 그대로).
- 미러는 스키마 미달 DB 에 새 키를 싣지 않는다.
- 손절 우선·상향 전용·매매 판정 경로 무변경(표시·캐시 축).

**잔여 위험 (수용 · 문서화만):** 수동 1단계가 장후 수집과 **같은 종목을 같은 ms 창**에 쓰면 lost update 로 오늘 봉이 빠질 수 있다. 결과는 그날 `rollover-lines` 파생 건너뜀(= 손절선 유지 · 이미 *"정상적으로 stale 이 되는 날"* 로 규정된 fail-safe)과 차트 하루 지연이다. ⛔ 이것을 막으려고 1단계와 정산 사이에 **새 락을 만들지 마라** — 막는 대상이 ms 창인데 대가가 정산 차단이다.

## 6. 토큰·비용 영향

- LLM **+0회/일** · KIS **+0건/일** · Supabase 쿼리 +0(컬럼 1개 · 기존 upsert 에 실림 · 새 조회 없음) · 로컬 파일 쓰기 ≤ 15건/일
- 제0원칙 대상 아님(Q1 A안 확정 — Supabase 쓰기 증가 없음)

## 7. 배정

| 작업 | 담당 |
|------|------|
| 규칙 A·B(캐시 헬퍼 · 1단계 배선) · C(마이그레이션) · D(미러) · G-BI1~4·6 | `trading-engineer` |
| 규칙 E(두 트리 표시 — 포착 목록·포착 상세·**보유 상세 배지** · 타입 · prop 배선) · G-BI5 | `dashboard-designer` |
| 구현 리뷰(`atomic:`·`race:`·`bug:` 축 — 규칙 A-4·A-8 · D-2 중점) | `code-reviewer` |
| 커밋(엔진·마이그레이션 / 표시 **2커밋** 권장) · 사용자 요청 시 | `git-release-manager` |

순서: 엔진(A~D) → 표시(E). 표시는 D 가 싣는 키를 소비하므로 뒤다.

## 8. 비범위

- 코어 후보(팩터 경로)의 캔들 — 1단계를 지나지 않는다(유니버스 패스 100봉이 그대로)
- W·M 봉 — 1단계는 D 만 받는다. 새 포착 종목의 주·월봉 탭은 장후 정산까지 비어 있다(지금과 같음)
- 웹용 1단계 캔들 push — Q1 에서 **보류된 확장**(§10 · 백로그 후보 `BJ`)
- `fetchUniverseCandles` 를 새 헬퍼로 리팩터 — ⛔ 이 스펙에서 하지 않는다(규칙 A-4·A-6 이 그 경로와 다르다 · 동작 변경 위험)

## 9. 게이트 (`scripts/test-gate.mjs` · 역주입은 **exit code 로만** 판정 · 함수 경계 구분자는 진짜 줄바꿈)

- **G-BI1 ★★ 값 — `cacheDailyCandles` 병합 규약** (`STOCK_ROOT` 임시 디렉터리 · 빈 루트에서 시작 · ⛔ `mkdir -p state` 선행 금지)
  ⓐ 부재 → 파일 생성 · `periods` 키가 `D` 하나 · 봉 수 = 입력 수
  ⓑ 기존 `{ D: [..., 오늘], W: [...], M: [...] }` + 입력(마지막 = 어제 · 기존에 없는 과거 날짜 포함) → `W`·`M` **deep-equal 유지** · D 마지막 `date` = 오늘
  ⓒ 입력 날짜가 기존 D 에 전부 포함 → `reason: 'unchanged'` · 파일 **바이트 동일**
  ⓓ 기존 D 100봉 + 입력 251봉 → 결과 251봉
  ⓔ 손상 JSON 파일 → `read-failed` · 바이트 동일(W·M 보존)
  ⓕ 빈 배열 · `'12345'`·`'../x'` 티커 → 파일 0개 · 예외 0
  ⓖ `state/candles` 자리에 **파일**이 있어 쓰기가 실패 → `write-failed` · 예외 0
- **G-BI2 ★ 소스+값 — 1단계 배선**
  ⓐ `main` 본문에서 캐시 호출 위치가 `process.stdout.write(JSON.stringify(out` **뒤** · `warmFundamentals(` **앞**이고 try 안
  ⓑ `enrich`·`fetchCandlesResilient` 본문에 `cacheDailyCandles`·`writeFileSync`·`writeJSON` 0건
  ⓒ 값: mock `fetchFn` + `sink` 로 `enrich` 호출 → 반환 객체에 봉 배열 키 없음 · `sink.get(ticker).length` = 받은 봉 수 · **mock 호출 수가 `sink` 없는 호출과 같다**(KIS +0)
  ⓓ 캐시 블록 안에 `fetchSeries`·`getCandles` 0건
- **G-BI3 ★★ 값 — 미러 버전 가드**: `watchlistRows(PLAN, false, 상수)` → `strategy_key === PLAN.candidates[0].strategyKey` · `(PLAN, false, 상수-1)` 과 인자 생략 → `'strategy_key' in row === false` · `strategyKey` 없는 후보 → `null`
- **G-BI4 ★ 소스 — 마이그레이션·배선**: `*_watchlist_strategy_key.sql` 이 정확히 1개 · 파일명 번호 === `WATCHLIST_STRATEGY_KEY_SCHEMA_VERSION` · 본문에 `add column if not exists strategy_key text` · `references`·`not null`·`default`·`check` 0건(대소문자 무시) · `markWatchlist` 본문이 `state.schemaVersion` 을 `watchlistRows` 에 넘긴다 · 번호가 기존 최대+1(건너뛰기 없음)
- **G-BI5 ★ 소스 — 표시 2트리**: `frontend/src`·`gui/renderer/src` 각각에 `strategyDisplayName` 정의가 **정확히 1개** · 두 `BoardDetail`·두 `PortfolioBoard` 가 그것을 호출 · 두 `BoardDetail` 의 **보유 배지**가 `strategyDisplayName(p.strategy_key` 로 렌더하고 `>{p.strategy_key}<` 원문 렌더가 0건(Q2) · 정의 본문이 `display_name` 과 키 원문 폴백을 갖는다 · 두 트리 모두 새 `from('strategies')`·새 IPC 채널 0건 증가(기존 개수 고정 단언)
- **G-BI6 역주입 (exit code 로만)** — 사본에 주입 후 해당 게이트가 **비0 종료**해야 한다:
  ① `periods: { ...prev.periods, D }` → `periods: { D }` → G-BI1 ⓑ 빨강
  ② 3분기 판독을 `readCandleFile` 의 `null` 로 접기 → G-BI1 ⓔ 빨강
  ③ `watchlistRows` 버전 가드 제거 → G-BI3 빨강
  ④ 캐시 호출을 `enrich` 안으로 이동 → G-BI2 ⓑ 빨강

**검증 방법**
- `node scripts/test-gate.mjs` · `node scripts/test-supabase-mirror.mjs` 전부 ✅ (명령은 `docs/COMMANDS.md`)
- `npm --prefix gui run build:renderer` · `build:main` 통과 · `npx tsc --noEmit`(frontend)
- 실물 1회: `STOCK_ROOT=<임시>` 로 `node --env-file=.env scripts/screen-candidates.mjs --regime UPTREND` → stderr `캔들 캐시 …` 한 줄 · `<임시>/state/candles/*.json` 의 D 마지막 `date` < 오늘 · stdout JSON 에 봉 배열 없음 · ⚠️ 데몬이 떠 있으면 락으로 거부된다(정상)
- 미러: 드라이런 데몬 1회 기동 → Supabase `watchlist` 드라이런 행에 `strategy_key` 채워짐 · GUI·웹 포착 행(목록·상세)과 **보유 상세 배지**에 전략 이름(원격 `strategies` 에 없는 키는 키 원문) · 끝나면 드라이런 파티션 정리(`docs/STATUS.md` SQL)

## 10. 사용자 판정 — 확정 (2026-09-29)

- **Q1 → A안 확정.** 1단계 캐시는 **GUI 차트만** 아침부터 채운다. 웹 상세 차트(Supabase `candles` · P8)는 지금처럼 장후 정산 뒤에 채워진다. ⛔ 이 스펙에서 1단계에 `pushCandles`·미러 import 를 넣지 마라.
- **Q2 → 포함 확정.** 보유 상세 배지(GUI `BoardDetail.tsx:105` · 웹 `:96`)도 `strategyDisplayName` 으로 바꾼다 — 규칙 E-3 ③ · 배정표 · G-BI5 에 반영했다.

### 보류된 확장 — 1단계 캔들 웹 push (Q1 B안 · [백로그](../WORK-NEXT-backlog.md) 후보 `BJ`)

사용자: *"추후 웹도 채우고 싶을 수 있다."* — 결정이 아니라 **보류**다. 열 때 판단 재료:

- **내용:** 규칙 A 가 `written` 으로 끝난 종목만 `candleRows(ticker, 'D', mergedD)` → `pushCandles` 로 올린다(stdout 뒤 · 워밍 앞 · 실패는 삼킴 · exit code 무변경).
- **비용:** KIS +0 · Supabase upsert ≤ 15×251행/일(대부분 `unchanged` 로 빠져 실제는 그보다 훨씬 적다 · upsert 라 기존 행은 갱신) · 1단계 소요 +수 초. 무료 티어 안이지만 쓰기량 증가라 **제0원칙 확인 대상**이다.
- **대가(보류 이유):** 1단계 프로세스에 **원격 쓰기와 `SUPABASE_*` 자격 판독이 처음 들어온다** — 지금은 KIS 만 닿는다. 타임아웃(`httpTimeoutMs`)·미설정 무시(`AJ` 승계 · ⛔ 미설정을 실패로 만들지 마라)·push 실패의 격리를 새로 설계해야 하고, 그 시간이 build-plan 락 안이라 09:05 자동 START 지연 창과 겹친다.
- **대안(더 싸다):** 웹 화면이 필요한 날이 드물면 지금처럼 장후 push 로 충분하다 — GUI 상위집합 원칙은 **화면** 기준이라 A안으로도 지켜진다.

> 면책: 이 문서는 모의투자 시스템의 개발 스펙이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
