# 스펙: DU — GUI 백테스트 탭 (전략 조합 선택 · 기간 · KRX 원천 재수집 · 결과 누적 표)

> 상태: **스펙 1회차 2026-11-12 · Q1~Q5·Q7~Q10 판정 대기**(권고 ★ ⓐ) · 착수 전. **확정(2026-11-12 사용자 판정):** 원천은 로컬에서만 관리(git 업로드 안 함 · Q6) · KRX 재수집은 고른 기간 + 선행 구간 안의 누락 날짜만 · 실행 전 누락 일수·예상 호출·한도 대비 표시 · 중단·재개(R5-2).
> 후보 ID: **`DU`**(2026-11-12 확정 — 백로그·`docs/archive/`·`.git/logs` 에서 `DU` 0건 · `DUE_CALENDAR_DAYS` 는 무관한 상수명).
> 범위: **GUI 전용**(웹 0 · GUI ⊇ 웹 원칙에 어긋나지 않는다) · 분석 도구 확장 + GUI 탭 1개. **매매 경로 0줄**(`engine/`·`build-plan`·`apply-plan`·`rollover-lines`·데몬 · 자동 START·장후 패스의 판정 무접촉) · 상태 스키마 변경 0 · 마이그레이션 0 · LLM 0 · KIS 0 · 운영 `state/` 쓰기 0.
> 선행: `DS`(러너 `ds-account-run.mjs` + 시뮬레이터 `dn-account-sim.mjs` · 구현·리뷰·실행 완료 — [스펙](WORK-2026-11-11-integrated-account-backtest-spec.md)).
> 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다. 모의투자 성과는 실거래를 보장하지 않는다.

---

## 목적

GUI 에서 국면별 전략 조합(가상)·기간·시작 자금을 골라 `DS` 통합 계좌 백테스트를 돌리고, 원천이 비면 KRX 에서 메우고, 결과를 **집계 수치만** 파일로 쌓아 표로 본다.

---

## 0. 실측 전제 (현행 브랜치 · 2026-11-12)

| # | 전제 | 실측 | 영향 |
|---|---|---|---|
| P1 | 러너 CLI | `ds-account-run.mjs:51-53` 옵션 = `--seed`·`--parity`·`--settings-patch`·`--tag`·`--env-daily-loss`(+ parity 전용 `--p0-*`). ❗ **기간·자금 인자 없음** — `EVAL_FROM='20240102'`·`LOAD_FROM='20220801'` 상수(`:42-43`) · 끝 = min(`raw`,`raw-ext` 마지막)(`:466`) · 자금 1,000만·1억 고정(`:491`) · 한 번에 **21회**(V-A~V-D × 보수/낙관 × 2자금 = 16 + 누적표 5)(`:484-513`) | 러너 최소 변경 필요(§3 R1) |
| P2 | 러너 출력 | `<BT_DIR>/ds-account-<태그>.json` 1개(`:519-520`) — `runs[*]` 에 **`tradeList`(종목별 거래)** 포함(`slim` `:264-268` 이 남긴다) · `l1Judge`·`core.rebalances` 등 | ⛔ 그대로 git 에 못 올린다(약관) — 화이트리스트 요약 필요(R4) |
| P3 | 러너의 `state/` | `loadSettings()`·`loadStrategies()` 읽기만(`:195-197`) · 시딩 호출 0 · 패치는 메모리 얕은 병합(`:187-192`) · 쓰기는 `BT_DIR` 아래 산출 JSON 1개뿐 | 운영 `state/` 쓰기 0 이 이미 성립 — 게이트로 잠근다 |
| P4 | 러너의 KIS | company_pc 실행이 `--env-file` **없이** 돌았다(DS 결과 절 실행 명령) · `daemon.mjs` import 부작용 = stderr limiter 1줄뿐(DS 발견 10) | GUI 가 `--env-file` 없이 띄우면 **구조적으로 KIS 0**(키가 자식 env 에 없다) |
| P5 | 설치본 동봉 | `gui/electron-builder.yml:27-37` `extraResources` 가 `scripts/` 전체를 싣는다(제외 `test-*.mjs` 뿐) → `scripts/analysis/*` **설치본에 있다** · 코드 루트 = `process.resourcesPath`(`config.ts:262-263` · 쓰기 대상 아님) | 러너는 설치본에서 그대로 돈다 · `drift()` 가 읽는 `rollover-lines.mjs`·`build-plan.mjs` 도 동봉 |
| P6 | 원천 폴더 | `bt-paths.mjs:17-27` = env `BACKTEST_DATA_DIR` → `<코드 루트>/backtest-data/` → `<데이터 루트>/cache/l-backtest/`. ❗ **설치본은 코드 루트가 `resources/` 라 2순위가 없다** → 데이터 루트 `cache/l-backtest/`. 리포 개발 모드는 데이터 루트 = 리포(`config.ts:337`)라 `backtest-data/` | mini_pc 의 정본(리포 `backtest-data/`)을 설치본 GUI 는 **못 본다** — `BACKTEST_DATA_DIR` 주입 규칙 필요(R2-4) · 장후 수집기(`backtestCollect.ts:77`)는 `--env-file` 로 띄워 `.env` 의 `BACKTEST_DATA_DIR` 를 이미 본다 |
| P7 | KRX 수집기 | `l-backtest.mjs --fetch [--ext] --from --to --max --conc` — 없는 파일만 받는다(`:110-124`) · 1회 재시도 · `--ext` 는 raw `[]`(휴장) 날을 건너뛴다(`:117-119`). ❗ **`backfill` 은 `refuseEmpty` 를 안 켠다**(`:138`) + `--to` 기본 = **오늘**(`:168`) → 아직 미게시인 최근 거래일이 `[]`(휴장)로 **영구 캐시**되고, 러너는 그날을 거래일 수열에서 **조용히 뺀다**(갭) | 잠재 결함 — 버튼이 이 경로를 쓰므로 DU-1 에서 고친다(R5-3) |
| P8 | `EXT` 전역 | `l-backtest.mjs:43` `EXT = process.argv.includes('--ext')` 모듈 전역 → `fetchOne` 이 이것으로 폴더·필드를 고른다 | raw·ext 는 **자식 2회**(raw → ext 순)로 나눠 띄운다(리팩터 불필요) |
| P9 | 장후 수집기 | `collect-backtest-data.mjs:97-119` 는 `raw/` 최근 10거래일만 잇는다(`refuseEmpty: true`) · `raw-ext` 미갱신 · company_pc `raw` 끝 11-09 vs `raw-ext` 끝 11-02(DS M-3) | "누락" 의 주원인 = `raw-ext` 꼬리 · 메우는 비용 거래일당 2호출 |
| P10 | 달력 | `engine/calendar.mjs:17-` 휴장일 표가 **2026년부터**만 있다 | 과거 결측 판정을 달력으로 못 한다 — **파일 유무**로 판정(R5-1) |
| P11 | 자식 실행 | `childProc.ts::run` 은 **취소 수단 없음**(타임아웃만) · **스트리밍 없음**(종료 시 반환) · `tail()`·로그는 `scrub` 이 **8자리 이상 숫자**를 가린다(`:99`) → `20240102`·`10000000` 이 `[숫자 마스킹됨]` 이 된다 | `run()` 에 선택 인자 2개(`signal`·`onStdout`) · 화면 문구·마커는 ISO 날짜(`2024-01-02`) 로 |
| P12 | 차단 판정 재료 | `daemonControl.ts` `daemonRunning(dataRoot)`·`premarketRunning()`·`postmarketRunning()`·`AUTO_START_DEFER_DEADLINE_MIN` · `premarket.ts` `STAGE_TIMES` · `postmarket.ts` `POSTMARKET_START_MIN`·`POSTMARKET_DEADLINE_MIN`·`readPostmarketMarker` · `backtestCollect.ts` 모듈 플래그 `collecting`(export 없음) | 새 시각 리터럴 없이 파생 가능 · `collecting` getter 1줄 export 필요 |
| P13 | 전략 선택 재료 | `strategyFile.ts` `readStrategies`·`readSettings`·`DOWNTREND_ELIGIBLE_KEYS` · 운영 `validateMapping`(`:424-518`)은 국면당 ≥1 강제 · 데몬 `resolveActiveStrategies`(`state.mjs:451-472`)는 맵 없음·`active:false`·`allowed_regimes` 미포함 키를 **경고와 함께 조용히 뺀다** | 탭 선택은 가상 패치 · 러너가 패치 키를 **사전 검사**해 조용한 탈락을 막는다(R3-3) |
| P14 | L1 의존 | 러너는 매핑에 L1 이 있으면 업종 마스터 `cachePath('master','kospi_code.mst.zip')` 필요 · 없으면 exit 1(`:469-472`) | 데이터 루트 기준 — 운영 PC 는 섹터 지도가 이미 쓰므로 있다 |
| P15 | 탭 구조 | `App.tsx:194-` `tabs: TabDef[]`(제어·현황·보유·전략 성과·손익 달력·신호 레이더·섹터·운용 원칙·전략 관리) | 끝에 `백테스트` 1개 추가 |
| P16 | 기존 게이트 | `test-gate.mjs:3032` *"gui/main 의 fetch 는 Supabase REST 뿐이다 — KIS 직접 호출 금지(P)"* | 새 `gui/main` 파일에도 자동 적용 — 유지 확인만 |
| P17 | 같은 행 원천 | 운영 L1 의 `cache/krx-daily/`(§4.11)가 `raw-ext` 와 **같은 12필드**를 최근 316일 갖고 있다 | KRX 호출 없이 ext 꼬리를 메울 수 있으나 소유자가 다른 파일 — **쓰지 않는다**(YAGNI · 비용 차이 거래일당 2호출) |

### 0.1 착수 시 실측 (결과는 이 절에 적는다)

| # | 무엇 | 왜 |
|---|---|---|
| U-1 | Electron `ELECTRON_RUN_AS_NODE=1` 로 `--max-old-space-size=8192` 를 CLI 인자로 받는가(안 받으면 `NODE_OPTIONS` 로) | 8GB 힙 전제 |
| U-2 | 🖧 company_pc: 단일 실행(R1 `--single` · 2024-01-02~끝 · L1 매핑 포함) 소요 시간·최대 RSS | 타임아웃(R6-6)·메모리 안내 |
| U-3 | 🖧 두 PC: GUI 형태(설치본/리포) · 원천 실제 위치 · `.env` 의 `BACKTEST_DATA_DIR` 유무(그 키 1줄만) | R2-4 · mini_pc 정본을 설치본이 보게 할지 |
| U-4 | `engine/calendar.mjs` 가 휴장일 표의 첫 연도를 판독할 수단(없으면 상수 1개 export) | R5-1 ③ |
| U-5 | 러너를 `KIS_APP_KEY=''`·`KIS_APP_SECRET=''` + `--env-file` 없이 띄워 exit 0 · `STOCK_ROOT/state/` 전 파일 sha256 전후 동일 | KIS 0 · `state/` 쓰기 0 실물 |

---

## 1. 설계 쟁점 — Q1~Q10 (권고 ★ ⓐ)

### Q1 — 탭 1회 실행의 범위
- **ⓐ ★ 선택 설정 1개 × 보수·낙관 × 시작 자금 1개 = 2회**(러너 새 모드 `--single`). V-B·V-C·V-D·누적표·parity 는 CLI 전용으로 남긴다.
- ⓑ DS 본 실행 그대로(21회). 반려: 수십 분 · 진단 변형은 기획자 도구이지 조합 비교 화면의 단위가 아니다.

### Q2 — 실행 중 차단 범위
- **ⓐ ★ 백테스트 실행은 데몬 가동 중·아침 창·장후 패스 대기·수집기 실행 중 거부 + 실행 중 데몬·브리핑 감지 시 중단**(R6). KRX 재수집은 데몬·시각과 무관하게 허용(KIS 0 · 네트워크 I/O 뿐).
- ⓑ 데몬 가동 중에도 허용(낮은 우선순위). 반려: 8GB 힙 프로세스가 같은 PC 의 데몬과 메모리를 다툰다 — tick 지연은 감시 오경보·손절 지연으로 이어진다(손실 회피 우선). 장중 백테스트의 이득은 "기다리지 않음" 뿐이다.

### Q3 — "전략 선택" 의 범위
- **ⓐ ★ 국면 4칸 매핑만**(상승·횡보·조정 `*_strategy_keys` + 하락장 `downtrend_strategy_keys`) — 선택한 키는 패치에서 `active: true`(가상). 정원·국면 상한·노출·`core_pct`·`satellite_pct` 는 **운영 값 그대로**(상세에 표시).
- ⓑ + `core_pct`/`satellite_pct`·국면 상한·노출 입력. 보류: 요청 범위 밖 · 입력 하나마다 검증 규칙(운영 3곳과 같은 계약)이 붙는다 — 필요해지면 2차.

### Q4 — 결과 누적과 커밋 주체
- **ⓐ ★ 러너가 화이트리스트 요약을 `<데이터 루트>/backtest-results/` 에 1실행 = 1파일로 쓴다 · GUI 는 git 을 부르지 않는다 · 커밋은 사용자 요청 시(직접 또는 `git-release-manager`).** 리포 모드 GUI 는 데이터 루트 = 리포라 그 폴더가 리포 안이다(그대로 `git add backtest-results/`) · 설치본은 git 리포가 아니므로 로컬 누적만(탭이 "이 폴더는 git 작업 트리가 아니다" 를 표시 · 폴더 열기 버튼). 파일명이 실행마다 유일해 두 PC 가 같은 파일을 쓰지 않는다(병합 충돌 0).
- ⓑ GUI 가 자동 커밋(푸시 없음). 반려: 운영규칙 6(배포는 사용자 요청 시) 결 · 사용자가 작업 중인 브랜치·스테이징 상태를 GUI 가 모른다.
- ⓒ 자동 커밋 + 푸시. 반려: ⓑ + 자격증명 프롬프트(`GIT_TERMINAL_PROMPT=0` 이면 실패) · 두 PC 동시 푸시 충돌.

### Q5 — 시작 자금
- **ⓐ ★ {1,000만, 1억} 택1 · 기본 1억** — DS 결과와 같은 축이라 누적 결과끼리 비교된다(1,000만은 코어 1주 미만 다수 — DS ④).
- ⓑ 자유 입력. 보류: 누적 표의 비교 가능성이 깨진다.

### ~~Q6~~ — 원천 데이터 보관 → ✅ **확정(2026-11-12 사용자 판정): 원천은 로컬에서만 관리한다 · git 업로드 안 함**
- 근거: KRX 약관 §11②(제3자 서버 업로드 자체가 문제 — private 여부와 무관) · 이력 영구 잔존 · clone 무게. 각 PC 가 자기 원천 폴더(R2-4)를 갖고 부족분은 R5 버튼으로 KRX 에서 받는다. 이 판정은 재추론 대상이 아니다.

### Q7 — KRX 재수집 상한
- **ⓐ ★ 1클릭 작업 상한 2,000건 · 하루 누적 8,000호출(장부)** — KRX 키 한도 10,000회/일(약관 §8④)을 운영(L1 백필·섹터 지도·코어 시총·장후 수집기 ≤ 40/일)과 나눠 쓴다 · 2,000 여유. 남은 건 다음 클릭이 잇는다(이미 받은 파일 건너뜀).
- ⓑ 상한 없음. 반려: 한 번의 큰 백필이 그날 운영 L1 판정·섹터 지도를 KRX 한도 초과로 실패시킬 수 있다.

### Q8 — 빈 국면 선택
- **ⓐ ★ 허용**(그 국면 신규 진입 0 · 표에 "없음") — 백테스트에서는 "그 국면 쉬기" 도 비교 대상이다. 운영 저장(`validateMapping` ≥1)과 무관(가상).
- ⓑ 운영처럼 ≥1 강제.

### Q9 — 기간
- **ⓐ ★ 기본 2024-01-02 ~ 원천 끝(min(`raw`,`raw-ext`) 마지막 날)** · 하한 = 원천 시작 + 17개월(지표 251봉 · L1 316거래일 창 — DS 와 같은 폭) · 상한 = 원천 끝(넘기면 재수집 안내) · 5년 초과 선택 시 "메모리·시간" 경고만(거부 아님).
- ⓑ 고정 기간.

### Q10 — 장후 수집기가 `raw-ext` 도 잇게 하나
- **ⓐ ★ 이번 범위 밖** — 버튼으로 충분(꼬리 거래일당 2호출). `EXT` 가 모듈 전역이라 수집기에 넣으려면 `fetchOne` 시그니처 변경이 필요하다.
- ⓑ 포함.

---

## 2. 변경 대상

- `scripts/analysis/ds-account-run.mjs` — `--from`·`--to`·`--equity`·`--single`·`--summary-out`·`--coverage` · 패치 사전 검사 · 결과 마커 (R1·R3·R4)
- `scripts/analysis/bt-coverage.mjs` **신규** — 결측 판정 1벌(러너·GUI 공용 · fs 읽기만) (R5-1)
- `scripts/analysis/l-backtest.mjs` — `backfill` 의 최근 거래일 `refuseEmpty` · 호출 장부 · 종료 마커 (R5-3~5)
- `gui/main/childProc.ts` — `run()` 선택 인자 `signal`(취소) · `onStdout`(진행 줄) — 기존 호출부 무변경 (R6-5)
- `gui/main/backtest.ts` **신규** — 차단 판정 순수 함수 · 실행/재수집/취소/목록/상세 IPC · 단일 슬롯 (R6)
- `gui/main/backtestCollect.ts` — `collecting` getter export 1줄 + 백테스트 실행 중이면 `'waiting'` 1줄 (R6-3)
- `gui/main/preload.ts` · `gui/renderer/src/App.tsx`(탭 1개) · 렌더러 탭 컴포넌트·훅 **신규** (R7)
- `backtest-results/`(리포 루트) — 요약 파일이 쌓이는 곳 · `.gitignore` 변경 없음(추적 대상) (R4)
- `scripts/test-gate.mjs` — `G-DU1`~`G-DU8` (§6)
- 상태 스키마·마이그레이션: **없음**(운영 `state/` 에 새 파일 0 — 장부·결과는 `BT_DIR`·`backtest-results/`)

---

## 3. 규칙 (결정론)

### R1 러너 최소 변경 (`ds-account-run.mjs`)
1. **인자 없는 실행은 지금과 출력이 같다**(`generatedAt` 제외 바이트 동일 — 회귀 기준 `G-DU1`). 새 옵션은 전부 선택.
2. `--from YYYY-MM-DD` · `--to YYYY-MM-DD`(ISO · 내부에서 압축형으로). 없으면 현행(`2024-01-02` · 원천 끝).
   - `loadFrom` = `from` 의 달에서 17개월 전 달의 1일(`2024-01-02` → `2022-08-01` — 현행 상수와 같다).
   - `loadFrom` < `raw`·`raw-ext` 첫 날 → `BT_FAILED RANGE_START 가능한 첫 시작 <ISO>` · exit 2.
   - `to` > min(`raw`,`raw-ext` 마지막) → `BT_FAILED RANGE_END 원천 끝 <ISO>` · exit 2(⛔ 조용히 자르지 않는다).
   - 원천 로드 끝 = `to` + 30일(`preparePeriod` 와 같은 규칙) — 긴 원천 전체를 메모리에 올리지 않는다.
3. `--equity <원>` — `10000000`·`100000000` 둘만 허용(Q5 ⓐ · 그 밖 exit 2).
4. `--single` — 변형 = **설정 1개**(state + 패치) × {보수, 낙관} × `--equity` 1개 · 일일 손실 축 = `DT`(V-A 와 같은 `ALL` 플래그) · V-B~V-D·누적표 없음. `--equity` 필수.
5. `--coverage` — 시뮬레이션 없이 R5-1 결과를 stdout 마지막 줄 `BT_COVERAGE <JSON>` 으로 내고 exit 0(GUI 의 탭 진입·재수집 전후 표시용 · 수 초).
6. **결측 사전 검사** — `--single` 은 시작 전에 `[loadFrom, to]` 의 R5-1 결측이 1건이라도 있으면 `BT_MISSING <JSON 요약>` · exit 3(⛔ 갭이 있는 원천으로 돌리지 않는다 — 그날이 거래일 수열에서 조용히 빠진다). 인자 없는 현행 실행에는 적용하지 않는다(R1-1).
7. 종료 마커 = stdout **마지막 줄** 하나: `BT_RESULT <요약 파일명>` · `BT_MISSING …` · `BT_FAILED <코드> <사유>`. 사유 문구에는 ISO 날짜만 쓴다(P11 · 8자리 숫자 금지).

### R2 설정·원천 입력
1. 설정 = `STOCK_ROOT`(데이터 루트) `state/` 를 현행 로더로 읽기만(DS R2 그대로) + 탭 패치(R3).
2. 탭 선택이 운영 매핑과 같으면 패치를 넘기지 않는다(출력 `virtual: false` · "운영 설정과 같음").
3. 일일 손실 env = GUI 가 데이터 루트 `.env` 에서 `MAX_DAILY_LOSS_PCT` **그 키 하나만** 읽어(`envFile.ts::valuesOf`) `--env-daily-loss` 로 넘긴다 · 없으면 생략(−5) · ⛔ `.env` 를 자식에 싣지 않는다(R6-4).
4. 원천 폴더 = GUI 가 데이터 루트 `.env` 의 `BACKTEST_DATA_DIR` **그 키 하나만** 읽어 있으면 자식 env 로 주입 · 없으면 `bt-paths` 기본. 탭 머리에 실제 폴더(자식 stderr 첫 줄 `[backtest-data] …` 또는 `--coverage` 결과)를 늘 보인다.

### R3 전략 선택 (Q3 ⓐ · Q8 ⓐ)
1. 후보 목록(GUI · `readStrategies`):
   - 상승·횡보·조정 칸 = `allowed_regimes` 에 그 국면이 있는 키 − `core-monthly-factor` − `DOWNTREND_ELIGIBLE_KEYS`.
   - 하락장 칸 = `DOWNTREND_ELIGIBLE_KEYS` ∩ `allowed_regimes` 가 정확히 `['DOWNTREND']` 인 키(`CN-4` 규칙 그대로 · ⛔ 넓히지 않는다).
   - `active:false` 키도 목록에 보이되 "운영에서 꺼짐" 표시.
2. 초기값 = 운영 매핑(`readSettings`). 칸마다 순서 있는 다중 선택(순서 = 우선순위 · 운영과 같은 뜻) · 빈 칸 허용.
3. 패치 = `{ settings: { uptrend_strategy_keys, sideways_strategy_keys, correction_strategy_keys, downtrend_strategy_keys }, strategies: { <선택 키>: { active: true } … } }`. **러너가 시작 전에 검사**: 모든 키가 맵에 있다 · 칸의 국면이 `allowed_regimes` 에 있다 · 하락장 칸은 R3-1 규칙 · 중복 0 — 어기면 `BT_FAILED BAD_PATCH <키·칸>` exit 2(⛔ 데몬처럼 경고 후 탈락시키지 않는다 — 사용자가 고르지 않은 조합으로 돈 결과가 쌓인다).
4. L1(`leader-52w-weekly`)이 어느 칸에든 있으면 업종 마스터 필요 — 없으면 러너 기존 메시지로 `BT_FAILED NO_SECTOR_MASTER` exit 2.
5. 운영 파일·매핑 저장 경로 무접촉(⛔ `writeMapping*` 호출 0 · 탭은 `strategyFile.ts` 의 읽기 함수·상수만 import).

### R4 결과 요약 파일 (Q4 ⓐ)
1. 위치 = `<데이터 루트>/backtest-results/`(`--summary-out` 미지정 시 러너가 `DATA_ROOT` 로 정한다 · ⛔ `state/` 아래 금지 · ⛔ `BT_DIR` 아래 금지 — 원천 폴더는 커밋 금지 구역).
2. 파일명 = `<YYYY-MM-DD>T<HHmmss>Z-<입력 해시 8>-<무작위 4>.json`(UTC · 입력 해시 = sha256(설정 sha · 기간 · 자금 · codeHash) 앞 8) — 두 PC·같은 입력 재실행이 서로 덮지 않는다. 원자적 쓰기(tmp → rename).
3. 내용 = **화이트리스트**(러너 함수 1곳 · 새 필드는 명시적으로 더하기 전까지 안 나간다):
   ```
   { schema: 1, generatedAt, codeHash(dn-account-sim·ds-account-run 본문 sha256 앞 12), drift, driftWarning,
     period:[from,to], dataRange:{raw,rawExt,minute}, startEquity, envDailyLossPct,
     settings:{ source, virtual, mapping:{4칸}, sha256, values }(values = DS settingsInfo 그대로),
     runs:{ 보수|낙관: { total, cagr, mdd, exposure, bench, byYear, byRegime,
                        byBucket:{core|l1|short:{pnlKRW, contributionPct, trades:stat}},
                        byStrategy:{<key>:stat}, byExit, dailyLoss:{tripDays, trips:[{day,stage,metric,limit}]},
                        de, core:{rebalanceCount, noRebalanceMonths, snapshotFailed, gapBlocked, belowOneShare, cashSkipped},
                        l1:{judgments, judgeFailed, leadOnWeeks, entries, rotations, stops},
                        skippedCash, jumpExits, corpActions } },
     disclaimer }
   ```
   ⛔ `tradeList`·`trades` 배열·티커·종목명·`core.rebalances[].items` 목록·L1 `top`·원천 행 파생 값 금지(KRX 약관 §11② — 집계 수치만). `stat` 은 건수·승률·평균·t 등 수치만.
4. 상세 산출(`<BT_DIR>/ds-account-<입력 해시>.json` · 거래 목록 포함)은 현행대로 로컬에 남긴다(커밋 금지 구역) — 탭은 읽지 않는다(1차).
5. GUI 는 요약 파일을 **읽기만** 한다(목록 = 폴더의 `*.json` 중 `schema === 1` · 판독 실패 파일은 "판독 불가" 1행으로 표시 · ⛔ 지우거나 고치지 않는다).

### R5 원천 결측·KRX 재수집
1. **결측 판정**(`bt-coverage.mjs::coverage({ from, to })` 1벌 · 범위 = `[loadFrom(from), to]` 의 평일):
   ① `raw/` 4서비스(`KOSPI`·`KOSDAQ`·`IDX_KOSPI`·`IDX_KOSDAQ`) 중 파일이 없는 날 = **raw 결측**.
   ② `raw/KOSPI` 가 비어 있지 않은데 `raw-ext/KOSPI`·`raw-ext/KOSDAQ` 중 없는 날 = **ext 결측**.
   ③ 달력 휴장일 표가 덮는 연도(U-4 · 현 2026~)의 거래일인데 `raw/KOSPI` 가 `[]` = **raw 결측**(미게시를 휴장으로 남긴 옛 파일).
   `[]` 파일(③ 제외) = 휴장(정상). 결과 = `{ raw:{count, first, last}, ext:{count, first, last}, sourceRange }`(ISO).
2. 버튼 = **"원천 메우기"**(2026-11-12 사용자 판정 — **고른 테스트 기간 + 그 기간이 요구하는 선행 구간 안의 누락 날짜만** 받는다) — 결측이 1건 이상일 때만 활성 · 대상 범위 = `[loadFrom(from), min(to, 직전 거래일(KST))]`(`loadFrom` = R1-2 — 지표 251봉·L1 316거래일 창을 덮는 17개월 선행) · ⛔ 범위 밖 날짜·이미 있는 파일은 받지 않는다(`l-backtest --fetch` 의 `--from`·`--to` 를 이 범위로만 넘기고, 스크립트는 없는 파일만 잡는다 — 현행 동작). 순서 = raw 자식(`--fetch`) → 끝나면 ext 자식(`--fetch --ext`) · 각 `--max` = 남은 1클릭 상한(Q7 · 합계 2,000건) · 끝나면 `--coverage` 재실행으로 표시 갱신.
   - **실행 전 확인 창**(버튼 → 확인 → 시작): `--coverage` 결과로 ① 누락 일수(raw / ext 따로 · 첫·마지막 ISO 날짜) ② 예상 호출 수 = raw 결측일 × 4 + ext 결측일 × 2(재시도 최악 ×2 를 괄호로) ③ 하루 한도 대비 = 오늘 장부 `calls` + 예상 ÷ 8,000(Q7) 과 KRX 키 한도 10,000 ④ 1클릭 상한 2,000건을 넘으면 "이번 클릭 N건 · 남은 M건은 다음 클릭(또는 내일)" 을 보인다. 예상이 하루 상한을 넘으면 오늘 몫까지만 받는다(장부 `daily-cap` 정지).
   - **중단·재개**: [중단] = R6-5 `signal` 로 자식 종료 · 받은 파일은 원자적 쓰기라 온전히 남는다 · 반쪽 `.tmp` 는 다음 실행이 덮는다 · **재개 = 같은 버튼을 다시 누른다** — 결측을 다시 세어(R5-1) 남은 날만 받는다(별도 재개 상태 파일 없음 — 파일 유무가 진행 상태다). 진행 표시 = `onStdout` 마지막 줄(100건마다 `n/N · 실패 k`) + 경과 시간.
3. `backfill` 수정: 대상일이 **달력상 직전 10거래일 안**이면 `fetchOne(..., { refuseEmpty: true })`(장후 수집기 규칙과 같다) · 그 밖은 현행(0행 = `[]` 휴장 저장). 직전 10거래일 안의 기존 `[]` 거래일 파일은 다시 받는다.
4. 호출 장부 = `<BT_DIR>/krx-fetch-ledger.json` `{ date(KST), calls }` — 쓰기 주체 `l-backtest.mjs` 하나(원자적 · 날짜가 바뀌면 0부터) · 매 호출(재시도 포함) +1 · `calls ≥ 8,000` 이면 그 자리에서 멈춘다(`stopped:'daily-cap'`). GUI 는 읽어서 표시만.
5. 종료 마커 = stdout 마지막 줄 `FETCH_DONE {"ok":n,"failed":n,"calls":n,"stopped":null|"max"|"daily-cap","remaining":n}`. 인증키는 기존대로 헤더 `AUTH_KEY` 만 · 예외는 `e.name` 만(⛔ URL·키 로그 금지 — 현행 계약).
6. 분봉(`minute/`)은 **범위 밖**(KIS 원천 · 증가는 제0원칙 승인 사항) — 분봉이 없는 날은 일봉 경로로 돌고 그 비율은 결과 `minuteStats` 가 아니라 화면 한계 문구로만 알린다.

### R6 실행 안전 (`gui/main/backtest.ts`)
1. **단일 슬롯** — 실행·재수집·커버리지 확인 중 하나만(`busy`).
2. **시작 차단 판정**(순수 함수 `evaluateBacktestGate(kind, ctx)` · **순서가 규칙의 일부** · 첫 해당 사유 1개 반환):
   - `kind = 'run'`: `BUSY` → `COLLECTING`(장후 수집기 실행 중) → `DAEMON`(`daemonRunning`) → `MORNING`(`premarketRunning()` ∨ (거래일 ∧ `STAGE_TIMES[0]` − `BACKTEST_RUN_TIMEOUT` ≤ 지금 < `AUTO_START_DEFER_DEADLINE_MIN`)) → `POSTMARKET`(`postmarketRunning()` ∨ (거래일 ∧ `POSTMARKET_START_MIN` ≤ 지금 < `POSTMARKET_DEADLINE_MIN` ∧ 오늘 패스 마커 `finishedAt` 없음)) → 허용.
   - `kind = 'fetch'`: `BUSY` → `COLLECTING` → `NO_KEY`(`.env` 에 `KRX_API_KEY` 없음 · 존재만 판독) → `DAILY_CAP`(장부 `calls ≥ 8,000`) → 허용.
   - ⛔ 시각 리터럴을 새로 만들지 않는다 — 전부 기존 상수 파생(`BACKTEST_RUN_TIMEOUT_MS` 만 새 상수).
3. **역방향 결합 금지** — ⛔ 자동 START(`tickAutoStart`)·장후 자동 패스(`postmarket.ts`)·장전 트리거의 지연·거부 사유에 백테스트를 넣지 않는다(운영이 분석에 밀리면 안 된다). 예외 하나: 장후 **수집기**(`backtestCollect.ts`)는 백테스트 슬롯이 `busy` 면 `'waiting'`(둘 다 분석 · 수집이 `raw/` 를 쓰는 동안 러너가 읽지 않게).
4. **자식 env** — 러너: `process.execPath` + `--max-old-space-size=8192`(U-1) · **`--env-file` 없음** · extraEnv = `ELECTRON_RUN_AS_NODE=1` · `STOCK_ROOT=<데이터 루트>` · `TRADING_MODE=paper` · `KIS_APP_KEY=''` · `KIS_APP_SECRET=''` · (있으면) `BACKTEST_DATA_DIR`. KRX 재수집: `--env-file=<데이터 루트>/.env`(키 필요 · `l-backtest.mjs` import 그래프에 KIS 0 — `G-DU3`).
5. `childProc.run()` 확장: 선택 인자 `signal?: AbortSignal`(spawn `signal` → 취소 시 자식 종료 · 결과 `code: null`) · `onStdout?: (line) => void`(마지막 진행 줄 표시용 · 화면에는 `scrub` 을 지난 문자열만). 기존 호출부 바이트 무변경. 로그 이름 리터럴 `backtest-run`·`backtest-fetch`.
6. 타임아웃: `BACKTEST_RUN_TIMEOUT_MS` = 60분(U-2 로 조정) · 재수집 자식당 40분. 타임아웃·취소 = 요약 파일 없음(러너는 끝에서만 쓴다) · 재수집 취소 = 받은 파일은 남고(원자적) 다음 클릭이 잇는다.
7. **실행 중 감시**(10초): `daemonRunning` 또는 `premarketRunning()` 이 참이 되면 러너를 취소하고 사유 `DAEMON_STARTED`·`PREMARKET_STARTED` 표시(재수집은 감시 대상 아님).
8. 실패 표시 = 종료 마커의 코드·사유 → 없으면 `exit <code>` + `tail()`(scrub) 마지막 12줄. 코드별 안내: `BT_MISSING` → "원천 메우기" 버튼 강조 · `RANGE_*` → 가능한 범위 · `BAD_PATCH` → 칸·키 · `NO_SECTOR_MASTER` → 마스터 경로 · `code: null` → 타임아웃/취소.

### R7 화면 (렌더러 · 탭 `백테스트` · GUI 전용)
1. 상단 고정(탭 안): 원천 폴더 · 원천 범위(raw / raw-ext / 분봉) · 결측 요약 · 결과 폴더 + "git 작업 트리 여부" · **한계·면책 박스(R7-5 · 접지 않는다)**.
2. 입력: 국면 4칸 선택(R3) · 기간(from/to · 기본 Q9) · 시작 자금(Q5) · [실행] [취소] [원천 메우기] · 차단 시 버튼 비활성 + 사유 1줄(R6-2 코드 → 한국어).
3. **실행 목록 표**(최신순 · 요약 파일 전부): 실행 시각(KST) · 기간 · 전략 조합(국면별 키 약칭 · "운영과 같음"/"가상") · 자금 · 보수 총/MDD · 낙관 총/MDD · 노출(전체) · 거래 수(보수) · 일일손실 트립일 · `driftWarning` 표시 · 같은 입력 해시끼리 묶음 표시.
4. **상세**(행 선택): 보수·낙관 나란히 — 요약(총·연·MDD·노출 몫별·벤치 KOSPI/KOSDAQ) · 몫별(코어·L1·단기 손익·기여·거래·승률) · 연도별 · 국면별 · 전략별 · 청산 사유별 · 일일 손실 트립 · DE · 코어 재조정 요약 · L1 요약 · 설정 값(`settings.values`). 표만(차트 없음 · 1차).
5. 한계·면책 고정 문구(요지): 보수 = 같은 봉 손절 우선·장중 저가 동시 가정 / 낙관 = 종가 판정 — **실제는 대개 그 사이** · 미재현: 공시 배제·재무 D·종목 상태·슬리피지·현금배당·KOSPI100 캐시 풀·분봉 밖 장중 순서(DS §7) · 업종은 현재 마스터를 과거에 적용(L1 낙관 가능) · "분석 도구이며 투자 자문이 아니다 · 과거 재현은 미래 성과를 보장하지 않는다 · 모의투자 성과는 실거래를 보장하지 않는다".
6. 안전 표시는 `TabShell` 고정 헤더가 소유 — 탭에 따로 달지 않는다. GUI CSS 는 rem 직접 값(`--space-*` 없음).

---

## 4. 불변식

- 운영 `state/`·`.env`·`cache/`(원천 폴더 밖) 쓰기 0 — 백테스트 경로의 쓰기는 `BT_DIR`(원천·장부·상세 산출)과 `backtest-results/` 뿐.
- 러너 자식에 KIS 자격이 없다(`--env-file` 없음 · 키 빈 문자열) · `gui/main` 의 KIS 0 유지.
- 요약 파일에 티커·종목명·거래 목록 0.
- 백테스트는 자동 START·장후 패스·장전 트리거를 늦추거나 막지 않는다.
- 갭이 있는 원천으로 `--single` 을 돌리지 않는다.
- 인자 없는 러너 실행 = 현행 출력.

---

## 5. 토큰·비용 영향

- LLM 호출 증감: **+0회/일**(GUI 버튼 · 결정론 러너).
- KIS: **+0**(구조적 — 자식에 키 없음).
- KRX: 버튼을 누를 때만 · 1클릭 ≤ 2,000건(재시도 포함 호출 ≤ 약 4,000) · 하루 ≤ 8,000 장부 상한 · 무료. 현재 꼬리 메우기(company_pc `raw-ext` 11-03~11-09 5거래일)는 약 10호출. 전체 재구축(2022-08~ 약 1,100거래일 × 6서비스)은 약 6,600건 = 4클릭(이틀).
- 유료 인프라 0 · 디스크: 요약 파일 1건 수십 KB 이하.

---

## 6. 게이트 (`test-gate` 등록 · 역주입은 exit code 로)

| ID | 잠그는 것 | 방식 |
|---|---|---|
| `G-DU1` | 인자 없는 러너 = 현행 출력 | ☁ `cache/l-backtest/` 있을 때만 · `--seed` 로 HEAD 사본 ↔ 현재 `runs` 바이트 동일(`generatedAt` 제외) · 원천 없으면 skip 표시(⚠️ 환경 데이터 — 무거우면 CLI 검증으로 내리고 리뷰가 판단) |
| `G-DU2` | 요약 화이트리스트 | 순수 함수 값 단언: 거래 목록·티커가 든 가짜 `runs` 입력 → 출력 문자열에 `/\b\d{6}\b/`·`tradeList`·종목명 0 + 소스 grep(요약 함수가 `tradeList` 를 참조하지 않는다) |
| `G-DU3` | KIS 0 | `ds-account-run`·`l-backtest`·`bt-coverage` 의 정적 import 그래프에 `engine/kis/` 의 주문·시세 모듈 0(limiter 는 `daemon.mjs` 경유 허용 — 호출 0) + `backtest.ts` 러너 spawn 인자에 `--env-file` 0 · extraEnv 에 `KIS_APP_KEY: ''` |
| `G-DU4` | 차단 판정 순서·값 | `evaluateBacktestGate` 값 단언(사유별 1케이스 + 겹친 경우 첫 사유) + 시각 리터럴 0(소스 grep `'\d\d:\d\d'`) |
| `G-DU5` | 역방향 결합 금지 | `daemonControl.ts`·`postmarket.ts`·`premarket.ts` 가 `backtest` 모듈을 import 하지 않는다(소스 grep) |
| `G-DU6` | 결측 판정 1벌 | `bt-coverage` 를 임시 폴더 픽스처(휴장 `[]` · 파일 없음 · ext 없음 · 2026 거래일 `[]`)로 값 단언 + 러너 `--single` 이 결측 픽스처에서 exit 3 |
| `G-DU7` | 최근 미게시 영구 캐시 방지 | `backfill` 의 `refuseEmpty` 판정 함수(직전 10거래일) 값 단언 · 장부 `daily-cap` 정지 값 단언(fetch 스텁) |
| `G-DU8` | 결과·장부 위치 | 요약 경로 함수가 `state/`·`BT_DIR` 아래를 반환하지 않는다(값) · `backtest.ts` 가 `writeMapping`·`writeStrategy` 를 import 하지 않는다(grep) |

기존 `test-gate.mjs:3032`(gui/main KIS 금지)는 새 파일에 자동 적용 — 초록 유지 확인.

---

## 7. 배정·단계

| 단계 | 작업 | 담당 에이전트 |
|---|---|---|
| DU-1 | 러너 R1·R3-3·R4 · `bt-coverage.mjs` · `l-backtest.mjs` R5-3~5 · `G-DU1·2·3·6·7` · U-1·U-5 | trading-engineer |
| DU-2 | `childProc.run` 확장 · `gui/main/backtest.ts`(R6 · IPC · 슬롯 · 감시) · `backtestCollect.ts` 2줄 · preload · `G-DU3(spawn)·4·5·8` | trading-engineer |
| DU-3 | 렌더러 탭(R3 picker · R7 표·상세·면책) · `App.tsx` 탭 1개 | dashboard-designer |
| 리뷰 | DU-1~3 (매매 경로 0줄 · 차단 순서 · 화이트리스트 · KIS 0) | code-reviewer |
| 실측 | 🖧 U-2·U-3 · 탭에서 1회 실행 → 요약 파일 1건 | 사용자(엔지니어가 절차 준비) |
| 커밋 | 요청 시 | git-release-manager |

**1차 최소 범위 = DU-1~3 전부**(사용자 요구 1~5 를 다 덮는 최소). 1차에서 뺀 것: V-B~V-D·누적표 탭 실행 · 정원·비중·`core_pct` 입력 · 차트 · 거래 목록 보기 · 결과 삭제 · 자동 커밋 · 수집기 ext 확장 · 분봉 수집.

규모: **M~L** — 러너 +약 120줄 · `bt-coverage` 약 60줄 · `l-backtest` +약 30줄 · `childProc` +약 10줄 · `backtest.ts` 약 250줄 · 렌더러 약 400줄 · 게이트 8건. 엔지니어 2세션 + 디자이너 1세션 + 리뷰 1회.

---

## 8. 검증 방법

1. `node --max-old-space-size=8192 scripts/analysis/ds-account-run.mjs --seed` 출력이 변경 전과 `runs` 바이트 동일(R1-1).
2. ☁ `... ds-account-run.mjs --seed --single --equity 100000000 --from 2024-01-02 --to 2026-11-02` → 마지막 줄 `BT_RESULT …` · 요약 파일에 티커 0(`G-DU2`) · `--coverage` 가 `BT_COVERAGE` 1줄.
3. 결측 픽스처(임시 `BACKTEST_DATA_DIR`)에서 `--single` exit 3 · `l-backtest --fetch` 스텁으로 최근 거래일 0행이 `[]` 로 저장되지 않음.
4. `node scripts/test-gate.mjs` — `G-DU1~8` ✅ · 기존 기준선(Linux O-3 1건만 ❌) 유지 · `npm --prefix gui run build:main`·`build:renderer` 통과.
5. 🖧 GUI(데몬 정지 · 장후 패스 끝난 뒤 또는 휴장일): 탭에서 운영 매핑 그대로 1회 → 목록 1행 · 같은 입력의 DS 2회차 V-A(1억) 총수익과 일치(보수 −13.81% · 낙관 +10.49% — 같은 원천·같은 빌드일 때) · 데몬 기동 시 실행 버튼 비활성 · 실행 중 취소 → 요약 파일 0 · 운영 `state/` sha256 전후 동일.

---

## 9. 사용자 판정이 꼭 필요한 것

- **Q2**(실행 중 데몬 차단 — 장중 백테스트 불가가 되는 대가) · **Q4**(GUI 가 git 을 부르지 않는다 — 설치본 PC 결과는 손으로 옮겨야 git 에 쌓인다). (Q6 은 2026-11-12 확정 — 원천 로컬 전용.)
- 나머지는 권고 ★ 로 진행 가능.

---

면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다. 모의투자 성과는 실거래를 보장하지 않는다.
