# 스펙: 월간 보유(코어) 기능 삭제 — 후보 `EU`

> 상태: **사용자 판정 완료(2026-12-09 · Q1~Q6 전부 권고안) · ① 커밋 `602bbfd`(PR #57 · main `cb80ce2`) · ① 배포: 운용 PC(미니PC) 완료(2026-12-09 17:21 GUI 재시작) · R2-2 잔여 코어 = Supabase 0행 + 미니PC 로컬 0 (2026-12-09 확인) · 남은 ① 종료 조건 = 다음 장후 마커 `master` ok/skipped · 다음 거래일 계획 코어 0 · 다음 = ②** · 2026-12-09 · 기획 `trading-planner` · 후보 ID 는 `EU`(`CR` 은 2026-10-21 종결 항목과 충돌해 바꿨다)
> **③ 구현 (2026-12-10 · 커밋 · 이 커밋과 함께 아카이브)** — GUI 자금 배분·월간 보유 카드·`Dial` 삭제 · 두 트리 손절 표시 예외 삭제 · 백테스트 Q4ⓑ · 로컬 키 R3-3(백필·이행 삭제 · `core-monthly-factor` → `S6_REMOVED_STRATEGY_KEYS`) · **Q5 = 투영을 키가 있을 때만**(옛 파일 3키 보존 · 신규 설치 미투영 → 왕복 손실 0) · 게이트 `G-EU11`·`G-EU12`.
> **② 구현 (2026-12-09 · 커밋 `5b74ab4` · main 반영 · 운용 PC 12-10 배포 · 리뷰 통과 — 차단 0 · 권고 5건 반영)** — 코드 삭제·잔여 코어 F·일일 손실 단일 판정·capitalPlan 4필드·규칙 문서 · 게이트 `G-EU7~G-EU10`(+ `G-EU1`·`G-EU2` 개정). ⚠️ **Q5 는 ⓑ(투영 유지)로 자동 폴백했다** — 실측: `engine/sync/decide.mjs::roundTripLoss` 가 src·row 키의 **합집합**을 비교해, ③ 전까지 로컬 `settings.json` 에 남는 `core_pct`·`satellite_pct`·`core_max_positions` 의 투영을 빼면 매 동기화 settings 묶음이 왕복 손실로 막힌다(R3-3-5 폴백 조건). 투영 제거는 ③ R3-e(로컬 키 제거)와 같은 커밋으로 넘긴다. 배포 선결: 12-10 ① 확인(계획 코어 0 · 장후 `steps.master` ok/skipped).
> ⚠️ **회사 PC 는 운용하지 않는다 (2026-12-09 사용자)** — 이 스펙의 *"두 PC 같은 날 배포"* 는 운용 PC(미니PC) 1대 배포로 충족한다(혼재 위험의 전제가 사라졌다).
> 사용자 결정(2026-12-09 · 확정 · 재검토 대상 아님): *"월간은 지우자 월간매매할바에 직접 사는게 좋겠어"*
> ⚠️ 리스크 로직 변경(손절 예외 · 일일 손실 2단 · 자금 배분)이 들어 있다 — 단계마다 `code-reviewer` 를 거친다.
> 투자 자문 아님. 모의투자 성과는 실거래를 보장하지 않는다.

## 목적

월간 보유 트랙(`capitalBucket:'core'` · `core-monthly` · `coreIndex` · 재조정 매매 · 손절 예외)을 리포에서 걷어내고, **단기 매매 몫 하나만 남긴다.** 남은 코어 포지션이 조용히 손절 감시 없이 남거나, 손절선이 지어지는 일 없이 정리되게 한다.

## 0. 배경 실측 (요청서 · 이 스펙의 전제)

- 운영 PC 2026-12-01~07 계획 5건 전부 코어 0건. `capitalPlan`: baseEquity 9,970,997 · core_pct 10 · coreBudget 997,099 · core_max_positions 10 · coreReservedByHoldings 0. `screening.reasons` = `BUDGET_BELOW_ONE_SHARE` 9 · `FUNDAMENTALS_FETCH_FAILED` 1 → **이 계좌 규모에서는 코어가 1주도 못 산다.**
- 6번째 거래일부터 `CORE_FACTOR_STALE` block 배너("강제 리밸런싱 필요")가 뜬다 — 이 상황에서는 틀린 안내다.
- 운영 PC 코어 보유 0(reserved 0)으로 보인다. **다른 PC·설치본·드라이런 파티션은 확인 안 됨** → §2 가 다룬다.

### 0.1 착수 시 실측으로 확인한 사실 (Grep · 2026-12-09)

| 사실 | 근거 | 스펙에 주는 영향 |
|---|---|---|
| **`cache/master/kospi_code.mst.zip`·`.parsed.json` 을 내려받는 곳은 `core-monthly.mjs` 하나다** | `core-monthly.mjs:183 downloadMasterFile` · `:436~445` (발동일에만) | `core-monthly` 를 그냥 지우면 **종목마스터가 멈춘다** |
| 마스터 소비처 3곳 = 주도주 L1 · 섹터 지도 · 유니버스 캔들(KOSPI100 D봉) | `leader-l1.mjs:40,264` · `sector-map.mjs:24,154` · `fetch-candles.mjs:406~464` | L1 업종 맵 실패 = `LEAD_ON=false`(신규 0) · KOSPI100 목록 고정 → 1단계 캐시 풀 노후. **마스터 갱신은 반드시 살린다**(R1-5) |
| `leader-l1.mjs`·`sector-map.mjs` 가 마스터 헬퍼를 `core-monthly.mjs` 에서 import 한다 | `KRX_MIN_ROWS`·`MASTER_PART2_LEN`·`masterZipPath`·`unzipFirstEntry` | 헬퍼를 먼저 옮기지 않으면 L1·섹터 지도가 import 단계에서 죽는다 |
| `capitalBucket` 필드는 코어 전용이 아니다 — L1·EI 가 `'satellite'` 를 심고 검증한다 | `leaderL1.mjs:436,461,506` · `secondPullback.mjs:245,270,312` | **필드·`positionBucket` 은 남긴다.** 지우는 것은 `'core'` 값의 의미뿐 |
| `positions.strategy_key` → `strategies(strategy_key)` FK (`not valid` · 신규 INSERT/UPDATE 강제) | `0006:164~167` | DB 의 `core-monthly-factor` 행을 지우면 **그 키를 단 포지션 push 가 23503 → 드레인 정지.** DB 행 삭제 금지(R3-4) |
| `capitalPlan` 소비처는 `build-plan`·`apply-plan`·`test-gate` 뿐이다(엔진·GUI·웹 0) | Grep `capitalPlan` | 계약 축소가 화면에 번지지 않는다 · 단 **`trade-strategist` 프롬프트·ARCHITECTURE §4.2 와 3곳 동시 개정**(CLAUDE.md 확정 결정) |
| GUI 저장 경계가 `core_pct + satellite_pct = 100` 을 강제한다 | `strategyFile.ts:212` | 운영 PC 는 core 10 / satellite **90** 이다(추정 · 같은 산식) → 단기 몫 100% 로 가면 상한이 **10%p 넓어진다**(Q1) |
| 원격 `factor_snapshot` 테이블은 `sync-state` 만 쓴다 | `sync-state.mjs:751~753` · `0023` | 테이블은 남기고 쓰기만 멈춘다(R3-4) |
| GUI 백테스트(DU 탭)가 코어를 시뮬레이션한다 — `ds-account-run.mjs` 가 `core-monthly.mjs`, `dn-account-sim.mjs` 가 `engine/coreIndex.mjs` 를 import | `ds-account-run.mjs:50` · `dn-account-sim.mjs:31,39` · `backtest.ts:545~549,730~740` | 엔진 모듈 삭제가 **분석 도구를 깨뜨린다**(Q4) |

---

## 1. 삭제 범위 인벤토리 (Grep 실측 · `node_modules`·`docs/archive` 제외)

> 표기: **D** = 파일 삭제 · **R** = 코어 분기 제거(파일 유지) · **K** = 남긴다(이유 명시) · **M** = 옮긴다
> 단계 = §4 의 ①②③

### 1.1 엔진 (`engine/`)

| 파일 | 대상 | 처리 | 단계 |
|---|---|---|---|
| `engine/coreIndex.mjs` | `cappedWeights`·`coreTargetWeights`·`coreTargetBudgetKRW`·`coreTargetQty`·`coreSellItems`·`coreSellProceedsKRW`·`coreSellsOutstanding`·`coreRebalanceBuysStalled`·`CORE_INDEX_TOP_N`·`CORE_WEIGHT_CAP(_EPS)` | **D** (분석 도구 처리는 Q4) | ② |
| `engine/daemon.mjs` | import `coreIndex`(:35)·`coreGenOf`(:115) · `coreSellReleased`(:566~567,934,2499~2502,2878~2879) · 재조정 매수 대기(:1084) · 재조정 매수 정체 알림(:1232~1235) · 재조정 매도 갈래(:1302,1430) · `coreGen` 심기(:1124~1126) · `stopLossExempt` 진입 손절 분기(:1195) · 국면 파라미터 `coreMaxPositions`·`coreRebalanceAllowed`(:720,731~746) · `realizedShortToday`·`isShortBucket`(:788,903,1553~1574,2458,2859) · `CORE_REBALANCE_OUT` 라벨(:2623) · 무감시 경보 예외(:1986~1989) | **R** | ② |
| `engine/daemon.mjs` | **잔여 코어 포지션 기동 감지 + 텔레그램**(신규 · R2-1) | 추가 | ① |
| `engine/risk.mjs` | `stopLossExempt`(:127~136,251) · `isShortBucket`(:417~420) · `splitDailyLossVerdict`·`dailyLossTripAction`·`dailyLossScope` 2단(:402~435) · 장부 `bucket:'core'`(:498) · `evaluateEntry` 코어 분기(`coreRebalanceAllowed`·`rebalance` 멱등·`coreMaxPositions` 계수 · :574~613) · `evaluateCoreRebalanceSell`(:699~) | **R** (일일 손실은 R2-4 의 단일 판정으로 접는다) | ② |
| `engine/state.mjs` | `CORE_MAX_POSITIONS_DEFAULT`(:169~176) · `core_max_positions` 승계(:292~293) · 국면 배율 표 `REGIME_MULTIPLIER`(:227~) · `CORE_STRATEGY_KEY` 분기(:340,464) · `core_pct`/`satellite_pct` 판독 함수(:522~541) | **R** | ② |
| `engine/state.mjs` | `positionBucket`(:181~186) · `strategyHeldCount` 의 `satellite` 필터(:201~211) | **K** — L1·EI·정원이 쓴다. 의미는 "`'core'` 아니면 단기"로 그대로 둔다(잔여 코어 처리는 R2-3) | — |
| `engine/sync/decide.mjs` | 코어 손절 병합 예외(:683~685) · 코어 push 생략(:747) · `planFactor`(:891~) | **R** | ② |
| `engine/sync/decide.mjs` | 자금 몫 불변 충돌 검사(:675~676) | **K** — 몫 불변은 L1·EI 에도 유효한 일반 규칙 | — |
| `engine/mirror/map.mjs` | `capital_bucket` 투영(:111) | **K** — 컬럼·CHECK(`'core'|'satellite'`) 그대로. 잔여 코어 행 push 가 400 이 나지 않는다 | — |
| `engine/mirror/map.mjs` | `core_pct`·`satellite_pct`·`core_max_positions` 투영(:31,68,609~620,669~670) | Q5 에 따름(권고: **②에서 투영 제거** — PATCH 라 생략 = DB 값 유지) | ② |
| `engine/notify/templates.mjs` | `REASON_KO.CORE_REBALANCE` 등 라벨 | **K** — 과거 `trades.jsonl`·`orders` 행 표시용(`AB`: 라벨 소유자 1곳 · 소급 불가). 새로 내는 경로만 없앤다 | — |
| `engine/executor.mjs` | 체결 레코드의 `capitalBucket`(:851,862) | **K** — 필드 기록은 무해 · 재생 술어(`isShortBucket`)만 ②에서 사라진다 | — |
| `engine/calendar.mjs`·`engine/krx.mjs`·`engine/universe.mjs`·`engine/strategyRules.mjs`·`engine/leaderL1.mjs`·`engine/secondPullback.mjs` | 주석·`stopLossExempt` 언급 | 주석 정리만 · `krx.mjs`·`universe.mjs` 는 L1·섹터 지도가 쓰므로 **K**(개발자가 import 그래프로 확인 · 코어 전용 export 만 R) | ② |

### 1.2 스크립트 (`scripts/`)

| 파일 | 대상 | 처리 | 단계 |
|---|---|---|---|
| `scripts/core-monthly.mjs` | 전부 | **마스터 부분 M → 나머지 D**. ①에서 마스터 헬퍼(`MASTER_URL`·`MASTER_MAX_AGE_MS`·`KRX_MIN_ROWS`·`masterZipPath`·`masterParsedPath`·`unzipFirstEntry`·`MASTER_PART2_LEN`·`downloadMasterFile`·`parseMasterFile`·`previousMasterAge`)를 신규 `scripts/kis-master.mjs` 로 **옮긴다**(사본 금지 · `core-monthly` 는 거기서 import). ②에서 `core-monthly.mjs` 파일 D | ①M · ②D |
| `scripts/kis-master.mjs` (신규) | 마스터 갱신 CLI(R1-5) | 추가 | ① |
| `scripts/build-plan.mjs` | 7-C 재조정 블록 · `loadCoreSnapshot`·`planCoreCandidate`·`coreGenOf` import(:54,61) · `computeCoreReservedByHoldings`(:620~697) · `computeCapitalPlan` 의 core 필드(:706~770) · `coreScoring`·`coreRebalance` 계획 블록 · 코어 루프의 `disclosureFlag`(`K`·`CQ`) · `CORE_*` 경고 · `freeSlots` core 분기 | ①: 비활성(R1-1) · ②: **R** | ①② |
| `scripts/apply-plan.mjs` | import `coreIndex`·`core-monthly`(:33~34) · `validateCapitalPlan` core 필드(:442~) · `validateCapitalBucket` 의 core 허용(:611~) · `validateMonthlyTrigger`·`forcedRebalance`(:714~) · `validateCoreRebalance`(:835~) · 규칙 1 재시도 창 · `markSnapshotConsumed` · `isCoreRebalanceBuy` · `noTakeProfitAllowed` 의 core 항 · 코어 `stopLoss:null` 허용 · `VALID_WARNING_CODES` 의 `CORE_*`·`SETTINGS_UNSET` | ①: core 후보 거부(R1-2) · ②: **R** | ①② |
| `scripts/rollover-lines.mjs` | 맨 앞 `stopLossExempt` 분기(:338~349) · 보유일 룰 `capitalBucket !== 'core'` 항(:439~459) · F 예약 패스의 `stopLossExempt` 제외(:642~654) · `unarmed` 의 `stopLossExempt` 제외(:695~696) · 주석(:18~33,481~510,659~668) | **R** (잔여 코어가 F 대상이 되는 규칙은 R2-3) | ② |
| `scripts/sync-state.mjs` | `{factor}` 섹션 전부(:13~15,51~53,62,207~294,453~,507,608,640,675,690~691,751~753) | **R** | ② |
| `scripts/seed-strategies.mjs` | `core-monthly-factor` 상수 · `renameRetiredCoreDisplayName`(:523) · `migrateCoreMaxPositions`(:675) · `core_pct`/`satellite_pct`/`core_max_positions` 시딩 | **R** · 로컬 전략 맵에서 키 제거는 R3-3 | ③ |
| `scripts/leader-l1.mjs`·`scripts/sector-map.mjs`·`scripts/fetch-candles.mjs` | 마스터 헬퍼 import 원천 | `kis-master.mjs` 로 import 경로만 교체 | ① |
| `scripts/screen-candidates.mjs`·`scripts/sectorCode.mjs` | 주석·언급 | 개발자 확인 후 정리 | ② |
| `scripts/premarket.mjs` | 2단계 알림의 코어 줄·`block` 배너 원천 | 코어 경고가 0 이 되면 자연 소멸 · 코어 전용 문구 있으면 ②에서 R | ② |
| `scripts/analysis/*` (`dn-account-sim`·`ds-account-run`·`dn-h6`·`lowvol-core`·`close-bet`·`dn5-swing`·`sector-master-probe`·`core-consume-diag`·`w-pool-study` 등 14개) | `coreIndex`·`core-monthly` import | Q4 에 따름 | ②③ |
| `scripts/test-gate.mjs` | 코어 관련 623곳(`G-M*`·`G-DN*`·`G-EF*`·`G-BY*`·`G-Y6`·`G-AU5`·`G-CA*`·`G-BX1`·`G-CF1`·`G-CC*`·`G-Z2`(코어 FK 부분)·`G-DH9`(마스터 공유)·`G-AU4 ⓑ`(장후 순서) 등) | 단계별 삭제·개정 + 신규 게이트(§5) | ①②③ |
| `scripts/test-supabase-mirror.mjs` | `core_pct`·`satellite_pct`·`core_max_positions`·`capital_bucket` 20곳 | Q5 결과에 맞춰 개정 · `capital_bucket` 검사는 K | ② |

### 1.3 GUI (`gui/`)

| 파일 | 대상 | 처리 | 단계 |
|---|---|---|---|
| `gui/main/postmarket.ts` | 단계 3 `core-monthly` spawn(:500~511) · 마커 `steps.core`(:100,277,304,417,564,609) · 상단 주석(:16,36,65,364) · `CORE_TIMEOUT_MS` | ①: 단계 3 을 `kis-master.mjs` 로 교체 · 마커 키 `master` · 요약 줄 "종목마스터 갱신"(R1-5) | ① |
| `gui/main/daemonControl.ts` | 기동 거부 사유의 `core-monthly`(:219,416) | 문구·락 대상 정리(`kis-master` 는 KIS 를 쓰지 않으므로 락 대상 아님 — 개발자 확인) | ② |
| `gui/main/index.ts`·`preload.ts` | 주석(:234 · :119) · 백테스트 IPC `corePct`(:393) | 주석 정리 · `corePct` 는 Q4 | ②③ |
| `gui/main/strategies.ts`·`strategyFile.ts` | `validateCapital`(:203~229) · `writeCapital`(:635) · `saveCapital`(:326) · 자금 배분 판독(:162~193) · `CORE_MAX_POSITIONS_LIMIT`·`CORE_WEIGHT_CAP_PCT` 사본 · 장후 중 편집 차단 문구(:93~96) | **R** · 자금 배분 다이얼 IPC 제거 | ③ |
| `gui/renderer/src/components/StrategiesView.tsx`·`hooks/useStrategies.ts` | 자금 배분 파이(BY-2) · 월간 보유 카드(CC·CF) | **R** | ③ |
| `gui/renderer/src/shared/lib/stopProximity.ts` | `isStopLossExempt`·`isStopLossMissing` 의 core 예외 | **R** — ② 이후 잔여 코어는 "손절선 없음" 경고가 **맞는** 표시다 | ③ |
| `gui/renderer/src/hooks/usePostmarket.ts`·`types/daemon.d.ts` | 마커 `core` 필드 | `master` 로 동기 개정 | ① |
| `gui/main/backtest.ts`·`backtestStore.ts`·`renderer/.../BacktestView.tsx`·`types/backtest.ts` | `core_mode`·`corePct`·`capitalPatchOf`·`coreModeOf`·`corePctOf` | Q4 | ③ |
| `gui/renderer/src/shared/index.css` | 긴 키 꺾기 주석 | 정리 | ③ |

### 1.4 웹 (`frontend/`)

| 파일 | 대상 | 처리 | 단계 |
|---|---|---|---|
| `frontend/src/lib/stopProximity.ts` | `isStopLossExempt`(:23~28) · 근접 예외(:10) | **R** (GUI 사본과 같은 커밋) | ③ |
| `frontend/src/components/BoardDetail.tsx` | `'월간 재조정 · 손절 없음'`(:127,203) | **R** | ③ |
| `frontend/src/components/OverviewStrip.tsx` | 손절 공백 개수의 코어 예외(:15,25) | **R** | ③ |
| `frontend/src/components/DailyRiskCard.tsx` | "계좌 전체 한도는 .env(월간 보유까지 청산)"(:57) | 문구 개정(R2-4 반영) | ③ |
| `frontend/src/components/OperatingRulesCard.tsx`·`lib/operatingRules.ts` | "월간 보유 제외/따로 셉니다"(:74,119,144 · :32) | 문구 개정 | ③ |
| `frontend/src/lib/types.ts` | `capital_bucket?: 'core'|'satellite'|null`(:54~56) | **K**(DB 컬럼이 남는다) · 주석만 개정 | ③ |
| `frontend/src/index.css` | 주석(:370) | 정리 | ③ |

### 1.5 DB (`supabase/migrations/`)

| 객체 | 처리 | 근거 |
|---|---|---|
| `settings.core_pct`·`satellite_pct`·`core_max_positions` 컬럼 + CHECK(`0015`·`0027`) | **DROP 하지 않는다**(Q3 권고) | `Z-1` 과 같은 결 — 구 빌드 데몬(다른 PC·설치본)이 이 컬럼을 PATCH 하면 400 · `settings` 는 drain 맨 앞이라 **드레인 전체가 멈춘다** |
| `positions.capital_bucket` + CHECK | **K** | L1·EI 가 `'satellite'` 를 쓴다 · 잔여 코어 행이 400 없이 push 돼야 한다 |
| `factor_snapshot` 테이블(`0023`) | **DROP 하지 않는다** | 구 빌드 `sync-state` 가 upsert → 404/400 · 새 빌드는 읽지도 쓰지도 않는다 |
| `strategies` 의 `core-monthly-factor` 행(`0017`·`0028`) | **DELETE 하지 않는다** | `positions_strategy_key_fk`(`0006:164`) — 잔여 코어 포지션 push 가 23503 으로 드레인을 멈춘다 |
| 새 마이그레이션 | **0건**(권고) · 스키마 버전 그대로 · `VITE_APP_MIN_SCHEMA_VERSION` 6 그대로 | 표시용 정리는 코드만으로 끝난다 |

### 1.6 문서·설정

| 파일 | 대상 | 단계 |
|---|---|---|
| `CLAUDE.md` | 운영규칙 2 의 월간 보유 예외 문장 · 운영규칙 3 의 "월간 보유는 재조정일의 재조정 매매만 국면 무관(`EF`)" · 워크플로우 C 3번(`core-monthly`) · 드라이런 규칙의 "3은 드라이런 축이 없다" · 함정 절의 `apply-plan` 검증 시 `consumedOnDate` 부작용 · ④ 시딩 함정의 "③ 월간 코어 FK" 예시 | ②(규칙 문장) · ③(나머지) |
| `docs/guardrails/strategies.md` | 1행 제목 · 6·7행(월간 보유 2조항 통째) · 9행(BY 의 월간 보유 비계수) · 10행(월간 보유 정원 예외) · 14·26행(`core-monthly` 락 언급) · 17행(`core-monthly-factor` 삭제 금지 → 개정) · 18행(fail-open 근거의 `core-monthly-factor` 예시) | ② |
| `docs/guardrails/risk-orders.md` | 7행(일일 손실 2단 `EF` R4) → 단일 판정 조항으로 교체 | ② |
| `docs/guardrails/postclose.md` | 7행 "⛔ 코어를 대상에 넣지 마라" → 반대로 개정(R2-3) | ② |
| `docs/guardrails/morning.md` | 15행 "`core-monthly` 는 면제 없음" | ② |
| `docs/guardrails/mirror-sync.md` | 12행 "`core_pct` 까지 언다" 예시 | ③ |
| `docs/guardrails/external-io.md` | `K` 판정 지점 "코어 루프 맨 앞" | ② |
| `docs/ARCHITECTURE.md` | §4.1(:260 몫 정의) · §4.2(`capitalPlan` 표·`capitalBucket`·`warnings` 화이트리스트 · :315~392) · §4.3(`coreGen`·월간 보유 블록 :445~452) · §4.4(`CORE_REBALANCE` 사유 — **라벨은 과거 행용으로 남는다고 명시**) · §6.x 손절 예외·일일 손실 | ② |
| `.claude/agents/trade-strategist.md` | 코어 9곳 · `capitalPlan` 계약 | ②(3곳 동시 개정 규칙) |
| `docs/SystemDesign.md`·`docs/OVERVIEW.md`·`docs/COMMANDS.md`·`docs/STATUS.md`·`docs/diagrams/*`·`shared/glossary.json`(2곳)·`.env.example`(`KRX_API_KEY` 설명 — L1·섹터 지도용으로 남는다) | 코어 서술 정리 | ③ |
| `docs/WORK-NEXT-backlog.md` | `EP`(3-6) → **대상 소멸 종결** · 🔬 표 `AU-5` 월초 행(:130) · `EF` 행(:134) · `DS` 남은 해석 중 코어 항 · `DT` 행의 "코어 포함" 문구 | ③ |
| 살아 있는 스펙 → `docs/archive/` | `WORK-2026-11-05-dn3-index-core-spec.md` · `WORK-2026-11-17-ef-core-regime-free-rebalance-spec.md` · `WORK-2026-11-30-ep-core-pct-raise-spec.md` (상태 "대상 소멸 — EU"). `WORK-2026-11-19-small-account-plan.md`·`WORK-2026-11-11-integrated-account-backtest-spec.md`·`WORK-2026-09-25-au-bidirectional-sync.md` 는 코어 외 내용이 있으므로 해당 절에 "EU 로 소멸" 주석만 | ③(이 스펙 종결과 함께) |

---

## 2. 남은 코어 포지션 처리

### 2.1 무엇이 일어나는가 (삭제 빌드가 잔여 코어를 만나면)

잔여 코어 = `capitalBucket:'core'` · `stopLoss:null` · `takeProfit:[]` · `strategy_key:'core-monthly-factor'`.

| 지점 | 현행(예외 있음) | 예외만 지우고 아무 규칙도 안 두면 |
|---|---|---|
| 데몬 손절 판정 | 건너뜀(정상) | 손절선 null → 판정 불가(무감시) |
| 데몬 무감시 경보 `:1986` | 경보 안 함 | **매 기동 경보**(정상 동작) |
| 재배치 F 예약 | 제외 | **`UNARMED_STOPLOSS` 예약 → 익일 시가 전량 시장가 매도** |
| 재배치 보유일 룰 | 제외 | 5일 룰 적용(`STALE_POSITION` 예약 가능) |
| 일일 손실 | 계좌 단계만 청산 | 단일 판정에 포함(단기와 같은 취급) |
| 정원·국면 상한 계수 | 안 셈 | 전략 맵에 키가 남아 있으면 그 키로 · 키를 지우면 **귀속 불명 = 모든 전략 +1**(`CL`) → 모든 전략 정원이 1씩 줄어든다 |
| 화면 | "월간 재조정 · 손절 없음" | "손절선 없음" 경고(정상) |

### 2.2 규칙 (결정론)

**R2-1 (① · 감지).** 데몬 기동 시 자기 파티션의 `positions[]` 에서 `positionBucket(p) === 'core'` 를 센다. 1건 이상이면:
1. 로그 1줄 + 텔레그램 1건 — `⚠️ 월간 보유 기능이 삭제 예정/삭제됨 — 남은 월간 보유 N건: <티커 이름 수량>…  KIS(모의) 앱에서 직접 정리하세요. 엔진은 손절선을 만들지 않습니다.`
2. **같은 KST 날짜에 1회**(날짜 래치 · 메모리 + 같은 날 재기동 시 재발송 허용 1회는 수용 — 새 상태 파일을 만들지 않는다).
3. 판정·주문·매매 동작은 **바꾸지 않는다**(① 에서는 기존 예외가 그대로 산다).
4. 텔레그램 실패는 삼킨다(감시를 막지 않는다 · `AK`·`AJ` 결).

**R2-2 (② 배포 선결 조건).** ② 를 **어느 PC 에든** 배포하기 전에 아래가 전부 0 이어야 한다 — 사람이 확인하고 확인 결과를 커밋 메시지·STATUS 에 남긴다.
- 운영 PC·다른 PC 각각의 `state/positions.json`·`state/positions.dryrun.json` 의 `capitalBucket === 'core'` 건수
- 설치본 데이터 루트(설치 폴더 밖)도 같은 두 파일
- 원격 `positions` 의 `capital_bucket = 'core'` 건수(실거래·드라이런 파티션)
- 확인 수단: ① 빌드 데몬 기동 로그(R2-1) 또는 `node -e` 한 줄 판독(명령은 개발자가 `docs/COMMANDS.md` 에 1줄 추가 — 새 스크립트를 만들지 않는다)

**R2-3 (② · 선결 조건을 못 채운 설치가 ② 빌드를 띄운 경우의 백스톱).** Q2 의 선택에 따른다. **권고 ⓐ:**
1. `stopLossExempt` 를 지운다 → 잔여 코어는 단기 몫과 **똑같이** 취급된다(`positionBucket` 은 `'core'` 를 돌려주지만 그것을 읽는 매매 술어가 0 이 된다 · L1·EI 술어는 `=== 'satellite'` 라 해당 없음).
2. 그 결과 데몬 무감시 경보(기존 경로)가 뜨고, 그날 장후 `rollover-lines` 의 F 패스가 `eodExit: { reason: 'UNARMED_STOPLOSS', scheduledAt: 'NEXT_OPEN' }` 을 예약 → **익일 시가 전량 시장가 매도**(기존 F 경로 · 새 매도 경로 0).
3. ⛔ **손절선을 지어내지 않는다**(F · 운영규칙 1) — 재배치의 4분기(라인 재배치·`STOP_BELOW_CLOSE` 등)가 손절선을 부여할 근거(진입 계획의 `stopLossPct`)가 코어에는 없으므로, 개발자는 **코어 포지션이 4분기에서 손절선을 얻지 않는지** 실측한다. 얻는다면 그 분기에서 `capitalBucket === 'core'` 는 손절선 부여 없이 통과시켜 F 로 떨어지게 한다(지어낸 선보다 시간 상한이 낫다).
4. F 의 기존 조항 *"⛔ 코어를 대상에 넣지 마라"* 의 근거(그 달 재매수 불가 · 코어 예산 고립)는 기능 삭제로 소멸한다 → `postclose.md` 조항을 **"잔여 코어는 F 대상이다(EU)"** 로 바꾼다.
5. 정원 계수 부작용(§2.1 마지막 행)을 피하려고 **로컬 전략 맵의 `core-monthly-factor` 키 제거는 ③ 으로 미룬다**(R3-3) — ② 시점에는 잔여 코어가 자기 키로 세어져 다른 전략 정원을 깎지 않는다(코어 키 정원은 쓰이지 않는다).

**불변식(§2):**
- 잔여 코어에 손절선을 부여하는 코드 경로 0.
- 잔여 코어 때문에 데몬이 기동을 거부하는 경로 0(기동 거부 = 그날 전 종목 손절 감시 0 · 이 축의 fail-closed 는 오답).
- 잔여 코어 처리용 새 매도 사유·새 매도 경로 0(`AB` · F 재사용).

---

## 3. 자금 배분

### 3.1 현재

`settings.core_pct`(10) · `satellite_pct`(90 · GUI 가 합 100 강제) · `core_max_positions`(10). 단기 몫 상한 `regimeSatelliteCapKRW = min(floor(base × satellite_pct/100), floor(base × regimeExposurePct/100))`. 코어 예산 997,099원은 **1주도 못 사서 사실상 놀고 있는 현금**이다.

### 3.2 삭제 후 — 이것은 위험 축 완화인가

- **형식상 완화다.** 단기 몫 포트폴리오 상한이 기준자산 90% → 100% 로 넓어진다(+10%p · 현재 약 99만원).
- **실효는 대개 0 이다.** 단기 몫 실제 노출은 `Σ budgetKRW ≤ 국면 동시보유 상한 × 종목당 비중`(종목당 ≤ 20% · `AC`)이 먼저 묶는다 — 예: UPTREND 5 × 15% = 75% < 90%. 90% 상한이 실제로 묶는 것은 `max_positions × position_size_pct > 90` 인 설정뿐이다. **운영 PC 의 실제 국면별 값으로 묶임 여부를 개발자가 ① 착수 시 실측해 Q1 회신 전에 사용자에게 보고한다.**
- **대체 수단이 이미 있다.** 국면별 `exposure_pct`(GUI 편집 · ④ §6.2)를 90 으로 두면 지금과 같은 상한이 된다 — 새 설정 키가 필요 없다.
- 그러므로 Q1 은 사용자 승인 사항으로 올린다(제0원칙의 위험 축 완화 · CLAUDE.md "설정값을 안전하게 고치면 완화가 된다").

### 3.3 규칙

**R3-1 (①).** ①에서는 **단기 몫 상한을 바꾸지 않는다.** `build-plan` 은 `capitalPlan.corePct = 0` · `coreBudgetKRW = 0` · `coreExposureCapKRW = 0` · `coreReservedByHoldings = 0`(KIS 조회 생략) · `coreNewEntryCapKRW = 0` · `coreCycleSkipped = false` · `satellitePct = settings.satellite_pct`(그대로) · `unsetFallback` 은 현행 판정 그대로로 싣는다. → apply-plan 현행 `validateCapitalPlan` 을 그대로 통과(합 ≤ 100 · 산식 일치)하고 단기 상한은 오늘과 같다.
- 미설정 모드(`unsetFallback:true`)인 설치는 원래 단기 100% 였으므로 변화 없음.

**R3-2 (②).** Q1 판정을 반영한다.
- Q1 ⓐ(권고): `capitalPlan` 을 `{ baseEquityKRW, regimeExposurePct, regimeSatelliteCapKRW = floor(base × regimeExposurePct/100), regimeMaxPositions }` 로 축소. `satellite_pct` 판독 0. (`corePct`·`satellitePct`·`unsetFallback`·`coreCycleSkipped`·`coreBudgetKRW`·`satelliteBudgetKRW`·`coreExposureCapKRW`·`coreReservedByHoldings`·`coreNewEntryCapKRW`·`regimeMultiplier`·`coreMaxPositions`·`forcedRebalance` 삭제.) apply-plan 은 축소된 필드만 검증하고 **모르는 옛 필드가 있으면 무시가 아니라 거부**한다(손 초안이 옛 계약을 믿고 쓰는 것을 막는다 — 개발자가 거부/무시 중 기존 `validateCapitalPlan` 관례에 맞춰 택하고 리뷰에서 확인).
- Q1 ⓑ: 위와 같되 `regimeSatelliteCapKRW = min(floor(base × satellite_pct/100), …)` 로 `satellite_pct` 판독을 남긴다(부재 = 100 · 손상 = 계획 거부 · 세탁 금지).
- 둘 다 `trade-strategist.md`·ARCHITECTURE §4.2·`apply-plan` **3곳 동시 개정**.

**R3-3 (③ · 로컬 SSOT 키 이행 — ④ §4B 의 반대 방향).**
1. **기존 키는 파일에서 지우지 않는다.** `state/settings.json` 의 `core_pct`·`satellite_pct`·`core_max_positions` 는 새 빌드가 **읽지도 쓰지도 않는** 죽은 키로 남는다. 이유: (a) "손상은 고치지 않는다"와 같은 결 — 파일 rewrite 는 그 자체가 위험(동시 쓰기) (b) 구 빌드가 같은 원격·같은 파일을 볼 수 있다 (c) 남겨도 매매 영향 0. Q1 ⓑ 이면 `satellite_pct` 만 계속 읽는다.
2. `ensureLocalSeed`·`seed-strategies` 는 **이 세 키를 더 이상 백필하지 않는다**(신규 설치에 생기지 않게) · `migrateCoreMaxPositions` 삭제.
3. 로컬 전략 맵의 `core-monthly-factor` 는 ③ 에서 `S6_REMOVED_STRATEGY_KEYS`(리터럴 목록 · ⛔ 술어 일반화 금지)에 **추가해 제거**한다 — 단 R2-2 확인(잔여 코어 0)이 끝난 뒤여야 한다(§2.1 정원 부작용). `sync-state` pull 이 원격 행으로 이 키를 되살리지 않는지(규칙 11 부활 차단이 덮는지) 개발자가 실측한다.
4. ⛔ `ensureLocalSeed` 3분기(`Z-3`)·`apply-plan` 무시딩(`Z-2`) 조항은 그대로다.
5. **동기화 해시 영향 — 확인 필요.** `engine/sync/decide.mjs` 의 settings 비교가 문서 전체 해시인지 키 목록인지 개발자가 ② 착수 시 확인한다. 미러 투영에서 세 컬럼을 빼는 것(Q5 권고)이 **두 PC 혼재 기간에 settings 묶음 충돌(SYNC_BLOCKED)을 만들면** 투영 제거를 보류하고 Q5 ⓑ(투영 유지)로 간다.

---

## 4. 단계 분할

> 각 단계 = 스펙 구현 1 세션 · 리뷰 1 회 이상 · 커밋 1(이상). **단계 사이에 운영 1거래일 이상**을 두고 장후 자동 패스 마커가 전부 `ok` 인지 본다.
> **두 PC 배포 규칙(`BT`·`BB` 와 같은 결):** 각 단계는 **두 PC 모두 같은 날 장후 패스가 끝난 뒤(22:00 이후) 또는 다음 거래일 08:00 전**에 배포하고 GUI 를 재시작한다(`build:main`·`build:renderer` 통과 필수). 한 PC 만 새 빌드인 채로 다음 장전을 맞지 않는다 — 구 빌드 PC 가 장전을 돌리면 코어 계획을 만든다(①) · 혼재 settings 동기화(②·R3-3-5).
> **⓪ 즉시 조치(코드 0 · 선택 · Q6):** 오늘 GUI 전략 탭에서 월간 보유 비중을 0 으로 저장하면(`core_pct 0 / satellite 100`) `BX` 가드로 코어 루프가 돌지 않는다. 단 단기 몫 +10%p 완화를 동반하고 `CORE_FACTOR_STALE` 배너가 사라지는지는 미확인 — 그래서 권고는 ⓪ 생략 · ① 를 바로 진행.

### ① 월간 트랙 비활성화 (매매 동작: 코어 신규 0 · 나머지 불변)

| 항목 | 규칙 |
|---|---|
| R1-1 `build-plan` | 7-C 재조정 블록·`loadCoreSnapshot`·코어 후보 루프·`computeCoreReservedByHoldings` 를 **호출하지 않는다**(코드 삭제는 ②) · `CORE_*`·`SETTINGS_UNSET` 경고 0 · `coreScoring`·`coreRebalance` 블록 미기록 · `capitalPlan` 은 R3-1 |
| R1-2 `apply-plan` | `capitalBucket === 'core'` 후보가 1건이라도 있으면 **계획 전체 exit 1**(사유: `월간 보유 기능 삭제(EU) — core 후보 거부`) · `capitalPlan.forcedRebalance === true` 면 exit 1 · `markSnapshotConsumed` 호출 0(코어 후보가 없으니 자연히 0 — 단언으로 확인) |
| R1-3 데몬 | R2-1 감지만 추가. 재조정 매도·매수 코드는 **남기되 계획에 `coreRebalance` 가 없어 발동 0**. 손절 예외·일일 손실 2단 **불변**(잔여 코어 보호 유지) |
| R1-4 `core-monthly.mjs` | 장후 자동 패스에서 **빠진다**(R1-5). 파일은 남는다(②에서 삭제 · 수동 실행 시 스냅샷을 만들어도 build-plan 이 읽지 않으므로 무해) |
| R1-5 종목마스터 갱신 | 신규 `scripts/kis-master.mjs` — 마스터 헬퍼의 **유일한 소유자**(core-monthly 에서 옮긴다 · 사본 금지). CLI 동작: ① 다음 거래일이 그 달 1~5번째 거래일 **이고** ② `cache/master/kospi_code.mst.zip` 의 mtime(KST) 월 ≠ 다음 거래일의 월 **또는** 파일 부재 → 다운로드·자기검증·원자적 교체(현행 `:436~446` 그대로) · 아니면 즉시 no-op(exit 0). 실패: 직전 파일 유지 + 텔레그램 1건(현행 `CORE_MASTER_STALE` 문구를 "종목마스터 갱신 실패 — 섹터 지도·유니버스 캔들·주도주 L1 은 직전 파일 사용" 으로) + exit 1(장후 마커 `failed` → 다음 장후 재시도 · 창 1~5번째 동안). KIS 호출 0 · KRX 0 · pid 락 불필요(데몬 KIS limiter 와 무관 — 개발자 확인). `archive/master/<월>.mst.zip` 보관은 **하지 않는다**(재현 대상이던 팩터 스냅샷이 사라진다 · 분석 스크립트가 쓰면 Q4 에서 함께 판단) |
| R1-6 장후 자동 패스 | `postmarket.ts` 단계 3 = `kis-master.mjs` · 마커 키 `core` → `master` · 요약 줄 `· 종목마스터 갱신: <결과>(해당 없는 날 포함)` · 단계 4(`sync-state`)는 그대로 단계 3 뒤 · 타임아웃은 다운로드 1건 기준으로 축소(개발자 산정 · 현행 `CORE_TIMEOUT_MS` 재사용 금지 사유 없으면 재사용 허용) |
| R1-7 import 이전 | `leader-l1.mjs`·`sector-map.mjs`·`fetch-candles.mjs`(경로 상수만이면 그대로 둘 수 있음 — 개발자 판단)·`core-monthly.mjs` 가 `kis-master.mjs` 에서 import |
| 배정 | 엔진·스크립트·`postmarket.ts`: `trading-engineer` · 리뷰: `code-reviewer` |

**① 종료 조건:** test-gate(§5) 통과 ✅ · 두 PC 배포(→ 운용 PC 1대 ✅ 2026-12-09) · 다음 거래일 2단계 계획 `capitalPlan.coreBudgetKRW = 0`·코어 후보 0·`CORE_*` 경고 0·GUI block 배너 0 · 그날 장후 마커 `master` 가 `ok`/no-op · 기동 텔레그램(R2-1)으로 각 PC 잔여 코어 건수 확인.

### ② 엔진·스크립트 코드 삭제 + 잔여 포지션 규칙 + 규칙 문서

| 항목 | 규칙 |
|---|---|
| 선결 | **R2-2 전부 0 확인**(못 채우면 Q2 에 따라 ② 진행 여부 결정 · 권고 ⓐ 는 진행 허용) |
| R2-a 삭제 | §1.1·§1.2 의 ② 행 전부 · `core-monthly.mjs`·`engine/coreIndex.mjs` 파일 D(분석 도구는 Q4) |
| R2-3 잔여 코어 | §2.2 R2-3 |
| R2-4 일일 손실 단일화 | 2단을 **단일 판정**으로 접는다: 지표 = 현행 계좌 지표(`metricAll` · 실현+미실현−이월 · 전 포지션) · **트립 = `metric ≤ shortLimitPct` 또는 `metric ≤ accountLimitPct`**(둘 중 먼저 닿는 쪽 = 더 엄격한 쪽 · 하락장 −2 바닥은 `shortLimitPct` 에 그대로 산다) · 트립 시 **전 포지션 청산** + 그날 신규 매수 0. 근거: 코어가 없으면 `metricShort === metricAll` 이라 현행 2단의 결과와 **비트 동일**하다 — 완화 0. `realizedShortToday`·`isShortBucket`·`dailyLossScope`·`dailyLossTripAction` 의 2래치 → 1래치. ⛔ `isSaneLossPct`·−2 바닥 위치·`BM`·`BN` 동결·`DT` 이월분 산식은 건드리지 않는다 |
| R2-5 `capitalPlan` | R3-2(Q1) · 3곳 동시 개정 |
| R2-6 진입 판정 | `evaluateEntry` 에서 `coreRebalanceAllowed`·`rebalance` 멱등·`coreMaxPositions` 계수 제거 → 단기 몫 판정 하나. 국면 동시보유 상한·전략 정원·DOWNTREND 예외(`CN`)·노출 상한 **불변** |
| R2-7 동기화 | `sync-state` `{factor}` 섹션·`planFactor` 삭제 · `decide.mjs` 코어 손절 병합 예외 삭제(잔여 코어도 일반 병합) · 몫 불변 검사 K · Q5 |
| R2-8 규칙 문서 | 이 단계가 바꾼 규칙을 **같은 커밋**에서: CLAUDE.md 운영규칙 2(월간 보유 예외 문장 삭제)·3(`EF` 문장 삭제) · guardrails `strategies.md` 6·7·9·10·14·17·18·26 · `risk-orders.md` 7 · `postclose.md` 7 · `morning.md` 15 · `external-io.md` K · ARCHITECTURE §4·§6 · `trade-strategist.md` |
| 배정 | `trading-engineer` · 리뷰 `code-reviewer`(차단 태그 `stoploss:`·`money:`·`order:`·`guess:` 중점) |

**② 종료 조건:** §5 ② 게이트 · 두 PC 배포 · 다음 거래일 계획이 새 `capitalPlan` 으로 apply-plan 통과 · 장후 마커 전부 `ok` · `sync-state` conflict 0.

### ③ GUI·웹·백테스트·로컬 키·잔여 문서

| 항목 | 규칙 |
|---|---|
| R3-a GUI 전략 탭 | 자금 배분 파이·다이얼·`validateCapital`·`saveCapital`·`writeCapital`·IPC 채널·월간 보유 카드 제거 · 장후 중 편집 차단 문구에서 "월간 보유 편성" 삭제 |
| R3-b 손절 표시 | 두 트리 `stopProximity.ts` 의 `isStopLossExempt` 삭제 → `isStopLossMissing = 손절선 없음`(예외 0) · `BoardDetail`·`OverviewStrip` 동기. **GUI·웹 같은 커밋**(상위집합 규칙) |
| R3-c 문구 | `DailyRiskCard`(R2-4 반영: "일일 손실 한도 — 닿으면 전 종목 청산") · `OperatingRulesCard`·`operatingRules.ts` 의 "월간 보유 제외" 삭제 · ⛔ `정원`·`국면 동시보유 상한` 용어 유지(`AE`·`G-Z11 ⓓ`) |
| R3-d 백테스트 | Q4 |
| R3-e 로컬 키 | R3-3 (2·3) |
| R3-f DB | 마이그레이션 0건(§1.5) |
| R3-g 문서 | §1.6 ③ 행 · 백로그 · STATUS · 아카이브 이동(이 스펙 포함 — 구현·리뷰·커밋 끝난 뒤) |
| 배정 | GUI·웹: `dashboard-designer` · 백테스트 `gui/main`·`scripts/analysis`: `trading-engineer` · 리뷰 `code-reviewer` · 커밋(사용자 요청 시) `git-release-manager` |

---

## 5. 검증 — test-gate 게이트 · 역주입

> 규약: 소스 grep + 값 단언 **둘 다** · 역주입은 **exit code** 로 판정(`gates.md`) · async 는 `await check`. 기준선: 각 단계 착수 전 `test-gate` ❌ 목록을 기록한다(Linux 기준선 = O-3 1건뿐).
> 게이트 이름은 `G-EU<n>` · 삭제하는 기존 게이트는 **커밋 메시지에 ID 목록**을 남긴다(무엇을 잃었는지 리뷰가 볼 수 있게).

| 게이트 | 단계 | 성질 | 역주입(빨개져야 한다) |
|---|---|---|---|
| G-EU1 | ① | `core_pct 10`·유효한 v2 스냅샷·코어 후보가 될 종목이 있는 픽스처로 `build-plan` → 코어 후보 0 · `CORE_*` 경고 0 · 코어 예약 KIS 조회 0회 · `capitalPlan` 이 R3-1 값 · 단기 상한 = 현행 산식 | 7-C 호출 1줄 복원 |
| G-EU2 | ① | `apply-plan`(임시 `STOCK_ROOT`)에 `capitalBucket:'core'` 후보 1건 → exit 1 · `forcedRebalance:true` → exit 1 · `cache/factors/latest.json` 의 `consumedOnDate` 미변경 | core 거부 조건 제거 |
| G-EU3 | ① | `kis-master.mjs` 발동 판정 순수 함수: (1~5번째 ∧ 월 불일치) 만 다운로드 · 나머지 no-op · 실패 시 직전 파일 보존(원자적 교체) · 쓰기 대상 `cache/master/` 1곳 · fetch 타임아웃 존재(`httpTimeoutMs`) | 자기검증 전 덮어쓰기로 순서 바꿈 |
| G-EU4 | ① | `runPostmarketPass` 순서 `settle → leader → rollover → kis-master → sync-state` · `'core-monthly.mjs'` 리터럴 0 (기존 `G-AU4 ⓑ` 개정) | `core-monthly` spawn 복원 |
| G-EU5 | ① | 마스터 헬퍼 선언 리포 1벌(`kis-master.mjs`) · `leader-l1`·`sector-map` 의 import 원천 = `kis-master.mjs` (기존 `G-DH9` 의 공유 단언 개정) | `core-monthly.mjs` 에 `MASTER_PART2_LEN` 재선언 |
| G-EU6 | ① | 데몬 기동 감지: 코어 1건 픽스처 → 텔레그램 1회 · 같은 날 두 번째 감지 패스 0회 · 코어 0건 → 0회 · 발송 실패가 기동을 막지 않음 | 날짜 래치 제거 |
| G-EU7 | ② | 리포 grep 0: `engine/`·`scripts/`(analysis 제외 — Q4 따라 범위 확정)·`gui/main`·`gui/renderer/src`·`frontend/src` 에 `coreIndex`·`core-monthly.mjs`·`stopLossExempt`·`coreRebalance`·`coreSellsOutstanding`·`markSnapshotConsumed`·`validateMonthlyTrigger`·`isShortBucket`·`splitDailyLossVerdict` | 아무 파일에 `stopLossExempt` 1줄 |
| G-EU8 | ② | 잔여 코어 픽스처(`capitalBucket:'core'`·`stopLoss:null`)로 `rollover-lines --dry-run`(임시 루트) → `eodExit.reason === 'UNARMED_STOPLOSS'` · `stopLoss` 여전히 null(지어낸 선 0) · 데몬 `evaluateHolding` 은 손절 시그널 없음 + 무감시 경보 1회 | rollover 에 `capitalBucket==='core'` 조기 return 복원 |
| G-EU9 | ② | 일일 손실 단일 판정 동치: (지표 × shortLimit × accountLimit) 격자(하락장 −2 포함 · 경계값 포함)에서 새 트립 여부 == 옛 `splitDailyLossVerdict`(metricShort=metricAll) 의 `short || all` · 트립 시 청산 대상 = 전 포지션 | 트립 조건을 `accountLimit` 단독으로 |
| G-EU10 | ② | 새 `capitalPlan` 계약: build-plan 산출이 apply-plan 통과 · 옛 코어 필드가 실린 손 초안 처리(R3-2 결정대로) · Q1 결과 산식 · `trade-strategist.md`·ARCHITECTURE §4.2 필드 목록 = apply-plan 검증 목록(드리프트 단언) | ARCHITECTURE 표에서 필드 1개 삭제 |
| G-EU11 | ③ | 두 트리 `isStopLossMissing({stop_loss:null, capital_bucket:'core'}) === true` · 두 사본 소스 동치 | 한 트리에만 core 예외 복원 |
| G-EU12 | ③ | `ensureLocalSeed` 가 빈 루트에서 `core_pct`·`satellite_pct`·`core_max_positions` 를 만들지 않음 · 기존 파일의 세 키는 **바이트 그대로**(rewrite 시 값 보존) · `core-monthly-factor` 가 `S6_REMOVED_STRATEGY_KEYS` 리터럴에 있음 | 시딩에 `core_pct` 백필 복원 |

**드라이런·실행 확인(개발자 · `docs/COMMANDS.md` 의 명령 사용):**
- `npm --prefix gui run build:main` · `build:renderer` 통과(매 단계).
- ①: 임시 `STOCK_ROOT` 에서 `build-plan`→`apply-plan` (계획 파일 생성 확인 · 실데이터 루트 금지 — CLAUDE.md 함정).
- ①: `node --env-file=.env scripts/kis-master.mjs` 를 발동일 아닌 날 실행 → no-op exit 0 · 임시 루트·조작한 달력으로 발동 경로 1회.
- ②: 임시 루트에 잔여 코어 픽스처 → `rollover-lines --dry-run` 결과 확인(G-EU8 과 같음).
- ②: `node engine/daemon.mjs --dry-run` 장외 기동 → 기동 로그에 R2-1 줄(픽스처 있을 때) · 크래시 0.

---

## 6. 불변식 (전 단계)

- 손절선은 하향 금지 · 손절 판정이 익절보다 먼저(§6.1) — 이 스펙은 순서를 건드리지 않는다.
- 어떤 경로도 손절선을 지어내지 않는다(잔여 코어 포함).
- 일일 손실 한도는 어느 단계에서도 현행보다 느슨해지지 않는다(R2-4 동치 · −2 바닥 유지).
- 단기 몫 포트폴리오 상한은 ①에서 불변 · ②에서 Q1 승인값으로만 바뀐다.
- DOWNTREND 예외(`CN`·`EI`) 범위 불변 · 종목당 20% 상한(`AC`) 불변 · 현금 현물만(운영규칙 4) 불변.
- 마스터 갱신 주기·소비처 동작 불변(L1·섹터 지도·유니버스 캔들).
- DB 객체 DROP·DELETE 0 · 스키마 버전 불변 · Realtime·RLS 무관.
- 데몬 기동 거부 조건 추가 0.

## 7. 토큰·호출 영향

- **LLM 호출: +0회/일**(룰 · 코드 삭제). 장후 `trade-strategist` 조건 중 "룰 처리 불가 포지션" 후보였던 코어 예외가 사라져 오히려 줄어든다.
- **KIS:** 코어 예약 시세 조회(코어 보유 수 × 매 2단계) −, 코어 30종목 재무 캐시 워밍(월 ≤ 30 · 미스만) −. 증가 0.
- **KRX:** 월 1건(`sto/stk_bydd_trd`) − . L1·섹터 지도 호출 불변.
- **마스터 다운로드:** 월 1건 그대로.
- 비용(제0원칙): 증가 0.

## 8. 사용자 판정 질문

| Q | 질문 | 선택지 | 기획 권고 |
|---|---|---|---|
| **Q1** | 코어 삭제 후 단기 매매 몫 상한을 기준자산 **100%** 로 넓혀도 되나? (현재 90% · 형식상 완화 · 실효는 국면 설정에 따라 0일 수 있음 — ① 착수 시 운영 값으로 묶임 여부 보고) | ⓐ 100% (필요하면 국면별 `노출 상한 %` 를 90 으로 두어 지금과 같게) · ⓑ 기존 `satellite_pct` 값을 단기 몫 상한으로 계속 읽는다 | **ⓐ** — 키 하나를 더 살리지 않고, 같은 효과의 국면 노출 상한이 이미 있다 |
| **Q2** | ② 배포 시점에 어딘가 코어 포지션이 남아 있으면? | ⓐ 손절 예외만 지우고 기존 F 경로로 **익일 시가 전량 시장가 매도**(손절선 미부여 · 텔레그램 안내) · ⓑ ② 배포를 잔여 0 확인될 때까지 **보류**(사용자가 KIS 앱에서 직접 정리) · ⓒ 잔여 코어용 예외 코드를 영구 유지 | **ⓑ 를 원칙으로 하고 ⓐ 를 백스톱으로 둔다**(R2-2 + R2-3). ⓒ 는 비권고(지우려는 코드가 남는다) |
| **Q3** | DB 의 코어 컬럼(`settings.core_pct`·`satellite_pct`·`core_max_positions`)·`factor_snapshot` 테이블·`strategies` 의 `core-monthly-factor` 행을 지울까? | ⓐ 남긴다(마이그레이션 0) · ⓑ 두 PC·설치본 전부 새 빌드 확인 후 별도 스펙으로 DROP | **ⓐ** — 구 빌드 push 400 → 드레인 정지(`Z-1`) · 행 삭제는 positions FK(`0006`)로 23503 |
| **Q4** | 백테스트(GUI DU 탭 · `ds-account-run`/`dn-account-sim`)와 `scripts/analysis` 의 코어 시뮬레이션도 지울까? | ⓐ DU 탭의 월간 보유 비중 입력 제거 + 시뮬레이터 코어 분기 삭제 + 코어 전용 분석 스크립트(`dn-h6`·`lowvol-core`·`core-consume-diag`·`dn-account-sim` 의 코어 부분 등) 삭제 · ⓑ DU 탭 입력만 제거(항상 코어 0) · 시뮬레이터가 쓰는 순수 함수(`cappedWeights` 등)는 `scripts/analysis/` 로 **옮겨** 분석 전용으로 보존 · ⓒ 전부 그대로 두고 엔진 모듈만 분석용으로 남긴다 | **ⓑ** — 매매 경로에서 코어를 지우되 "직접 사는 지수 몫"과 비교할 분석 수단은 싸게 남는다 · ⓒ 는 엔진 디렉터리에 죽은 모듈이 남아 비권고 |
| **Q5** | 미러가 `settings` 의 세 코어 컬럼을 계속 올릴까? | ⓐ ②에서 투영 제거(PATCH 생략 → DB 는 마지막 값 유지) · ⓑ 투영 유지(무해한 죽은 데이터) | **ⓐ** — 단 R3-3-5 실측에서 혼재 기간 settings 충돌이 생기면 자동으로 ⓑ |
| **Q6** | ① 배포 전 오늘 당장 GUI 에서 월간 보유 비중을 0 으로 저장할까? (코드 0 · 단기 +10%p 동반) | ⓐ 한다 · ⓑ 안 한다(① 를 바로 진행) | **ⓑ** — 이 계좌에서는 어차피 코어가 1주도 못 사고, 오늘 바꾸면 Q1 을 앞당겨 승인하는 셈이다 |

## 9. 위험 (상위)

1. **종목마스터 고아화** — `core-monthly` 를 지우면서 마스터 다운로드를 놓치면 게이트는 초록인 채(직전 파일이 남아 있다) 15일 뒤부터 L1 업종 맵·KOSPI100 목록이 낡는다. → R1-5 를 ① 에 넣고 G-EU3·G-EU5 로 잠근다.
2. **잔여 코어의 무감시·강제 매도** — 다른 PC·설치본·드라이런 파티션의 잔여 코어가 ② 이후 F 경로로 익일 시가에 매도된다. 예상 못 한 매도로 보이지 않게 R2-1(①부터 매일 1회 안내) + R2-2(배포 선결 확인) + 손절선 미부여(G-EU8).
3. **두 PC 혼재 기간** — 한 PC 만 새 빌드일 때 구 빌드 PC 가 코어 계획을 만들거나(①), settings 동기화 묶음이 갈라진다(②). → 단계마다 두 PC 같은 날 장외 배포 · DB DROP/DELETE 0 · Q5 자동 후퇴 규칙.

## 배정 요약

| 작업 | 담당 에이전트 |
|---|---|
| ① 비활성화 + 마스터 분리 + 기동 감지 + 장후 패스 교체 | `trading-engineer` |
| ② 엔진·스크립트 삭제 + 일일 손실 단일화 + `capitalPlan` 축소 + 규칙 문서 + `trade-strategist.md` | `trading-engineer` |
| ③ GUI 전략 탭·손절 표시·웹 문구 | `dashboard-designer` |
| ③ 백테스트·분석 스크립트·로컬 키 이행·잔여 문서 | `trading-engineer` |
| 각 단계 리뷰(차단 시 구현으로 회귀) | `code-reviewer` |
| 커밋·배포(사용자 요청 시) · 스펙 아카이브 | `git-release-manager` |
