# 스펙: DU — GUI 백테스트 탭 (전략 조합 선택 · 기간 · KRX 원천 재수집 · 결과 Supabase 누적 표)

> 상태: **✅ 종결 2026-11-13** — 구현·리뷰(3회 · 차단 1건 해소)·main 반영(`720d9f1`)·사용자 실물 확인(company_pc 화면·실행·KRX 실수집·폴더 지정·끌어서 순서 · 두 PC 누적 표 · mini_pc 장후 수집 완료 줄 · `0037` 적용). 이하 본문은 진행 당시 기록이다. · ➕ **§12 원천 폴더 지정 · R5 KRX 가용분 개정(2026-11-13 사용자 요청 — 설치본 대비 폴더 선택 · *"기존 하루에 호출하는 건수는 제외하고"* · 구현·게이트 `G-DU12` 완료 · 리뷰·커밋 전)** · ➕ **§11 메모리 추가(2026-11-12 사용자 판정 — 4GB 고정 대신 여유를 보고 상한 결정 · 실행 중 여유 바닥 = 자동 중단 · 구현 완료 · 커밋 전)** · **Q 확정 · 구현 착수**(2026-11-12 사용자 판정 — Q1·Q3·Q5·Q7~Q10 권고안 확정 · **Q2 뒤집힘**(실행 시간 차단 없음 · 안내 1줄) · **Q4 뒤집힘**(결과 누적 = Supabase · "git" 은 정정됨) · Q6 확정(원천은 로컬 전용) · 재수집 = 고른 기간 + 선행 구간의 누락 날짜만 · 실행 전 누락 일수·예상 호출·한도 대비 표시 · 중단·재개).
> 후보 ID: **`DU`**(2026-11-12 확정 — 백로그·`docs/archive/`·`.git/logs` 에서 `DU` 0건 · `DUE_CALENDAR_DAYS` 는 이름만 비슷한 상수).
> 범위: **GUI 전용**(웹 화면 0 · GUI ⊇ 웹 원칙에 어긋나지 않는다) · 분석 도구 확장 + GUI 탭 1개 + Supabase 테이블 1개(GUI 단독 소유). **매매 경로 0줄**(`engine/`·`build-plan`·`apply-plan`·`rollover-lines`·데몬·미러 쓰기 경로 · 자동 START·장후 패스 판정 무접촉) · 로컬 상태 스키마 변경 0 · LLM 0 · KIS 0 · 운영 `state/` 쓰기 0.
> ⚠️ **Supabase 스키마 변경(새 테이블 1 · `0037`)** — 적용 주체는 데몬 미러의 `ensureSchema`(새 빌드 데몬 첫 기동). 웹은 읽지 않는다 · `VITE_APP_MIN_SCHEMA_VERSION` 6 유지.
> 선행: `DS`(러너 `ds-account-run.mjs` + 시뮬레이터 `dn-account-sim.mjs` — [스펙](WORK-2026-11-11-integrated-account-backtest-spec.md)).
> 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다. 모의투자 성과는 실거래를 보장하지 않는다.

---

## 목적

GUI 에서 국면별 전략 조합(가상)·기간·시작 자금을 골라 `DS` 통합 계좌 백테스트를 돌리고, 원천이 비면 그 기간에 필요한 날짜만 KRX 에서 메우고, 결과를 **집계 수치만** Supabase 에 1실행 = 1행으로 쌓아 두 PC 의 결과를 한 표로 본다.

---

## 0. 실측 전제 (현행 브랜치 · 2026-11-12)

| # | 전제 | 실측 | 영향 |
|---|---|---|---|
| P1 | 러너 CLI | `ds-account-run.mjs:51-53` 옵션 = `--seed`·`--parity`·`--settings-patch`·`--tag`·`--env-daily-loss`(+ parity 전용). ❗ **기간·자금 인자 없음** — `EVAL_FROM='20240102'`·`LOAD_FROM='20220801'` 상수(`:42-43`) · 끝 = min(`raw`,`raw-ext` 마지막)(`:466`) · 자금 1,000만·1억 고정(`:491`) · 한 번에 **21회**(`:484-513`) | 러너 최소 변경(R1) |
| P2 | 러너 출력 | `<BT_DIR>/ds-account-<태그>.json` 1개(`:519-520`) — `runs[*]` 에 **`tradeList`(종목별 거래)** 포함(`slim` `:264-268`) | ⛔ 그대로 Supabase 에 못 올린다(KRX 약관 §11② · 집계만) — 화이트리스트 요약(R4) |
| P3 | 러너의 `state/` | `loadSettings()`·`loadStrategies()` 읽기만(`:195-197`) · 시딩 0 · 패치는 메모리 얕은 병합(`:187-192`) | 운영 `state/` 쓰기 0 이 이미 성립 — 게이트로 잠근다 |
| P4 | 러너의 KIS | company_pc 실행이 `--env-file` **없이** 돌았다(DS 결과 절) · `daemon.mjs` import 부작용 = stderr limiter 1줄(DS 발견 10) | 키 없이 띄우면 **구조적으로 KIS 0** · 러너는 Supabase 키도 안 받는다 → **쓰기는 GUI main**(R8) |
| P5 | 설치본 동봉 | `gui/electron-builder.yml:27-37` 이 `scripts/` 전체를 싣는다(제외 `test-*.mjs`) · `supabase/` 도 싣는다 | 러너·마이그레이션 모두 설치본에 간다 |
| P6 | 원천 폴더 | `bt-paths.mjs:17-27` = env `BACKTEST_DATA_DIR` → `<코드 루트>/backtest-data/` → `<데이터 루트>/cache/l-backtest/`. ❗ 설치본은 코드 루트 = `resources/` 라 2순위가 없다 | mini_pc 리포 `backtest-data/` 를 설치본 GUI 가 못 본다 → `BACKTEST_DATA_DIR` 주입(R2-4) |
| P7 | KRX 수집기 | `l-backtest.mjs --fetch [--ext] --from --to --max --conc` — 없는 파일만(`:110-124`) · 1회 재시도. ❗ **`backfill` 이 `refuseEmpty` 를 안 켠다**(`:138`) + `--to` 기본 = 오늘(`:168`) → 미게시 최근 거래일이 `[]`(휴장)로 **영구 캐시** → 러너가 그날을 **조용히 뺀다** | 잠재 결함 — DU-1 에서 고친다(R5-3) |
| P8 | `EXT` 전역 | `l-backtest.mjs:43` 모듈 전역 | raw·ext 는 자식 2회(raw → ext) |
| P9 | 장후 수집기 | `collect-backtest-data.mjs:97-119` 는 `raw/` 최근 10거래일만(`refuseEmpty: true`) · `raw-ext` 미갱신 · company_pc `raw` 끝 11-09 vs `raw-ext` 끝 11-02 | "누락" 주원인 = `raw-ext` 꼬리 |
| P10 | 달력 | `engine/calendar.mjs:17-` 휴장일 표가 2026년부터 | 과거 결측은 **파일 유무**로 판정(R5-1) |
| P11 | 자식 실행 | `childProc.ts::run` — 취소·스트리밍 없음 · `tail()`·로그의 `scrub` 이 8자리 이상 숫자를 가린다(`:99`) | `run()` 선택 인자 2개 · 마커·문구는 ISO 날짜 |
| P12 | GUI 의 Supabase | 읽기 `supabaseRead.ts::selectRows`(GET · `.env` 의 `SUPABASE_URL`+`SUPABASE_SERVICE_ROLE_KEY` · 10초 타임아웃 · `scrubKey` · 던지지 않음) — 머리 주석 *"읽기 전용 · 쓰기는 미러 소유(두 프로세스가 같은 테이블에 쓰면 최신을 모른다)"*. 쓰기 선례 1곳: `daemonControl.ts:823-848` `daemon_commands` POST(`prefer: return=minimal,resolution=ignore-duplicates` · 멱등 키 · 8초 타임아웃) | 새 테이블은 **GUI 단독 소유**(미러·데몬 쓰기 0)라 주석의 원칙(한 테이블 한 작성자)과 맞다 · 쓰기는 선례와 같은 모양 |
| P13 | 스키마 적용 | `engine/mirror/schema.mjs:113-153` `ensureSchema` — 데몬 기동 시 `schema_version` 보다 큰 파일을 순서대로 `exec_sql` · **첫 실패에서 멈춘다**(뒤 마이그레이션 전부 대기) · 최대 번호 현재 **0036** | `0037` 은 새 빌드 데몬 첫 기동 때 적용 · 그 전 GUI 쓰기는 테이블 없음 → 폴백(R8-5) · SQL 결함은 뒤 마이그레이션까지 막는다 → 최소 DDL |
| P14 | RLS·GRANT 규약 | `0035_sector_map.sql` — RLS enable · 정책은 `select to authenticated` 만 · 쓰기 정책 0(서비스 롤만) · `0033` 규약 `G-CP1`(`test-gate.mjs:30535`) = 새 테이블 같은 파일 명시 GRANT · default·트리거·FK 금지(PostgREST upsert 의 Z-8 함정 회피) | 웹이 안 읽으므로 **정책 0개**(anon·authenticated 0행) · GRANT 줄은 규약대로 |
| P15 | 얽힘 점검 | `supabase-selftest.mjs:137-190` 은 Realtime publication(positions·watchlist 유출)만 잰다 · `sync-state` 는 명시 목록(settings·strategies·포지션 문서 · `engine/sync/decide.mjs`)만 다룬다 · 드라이런 파티션은 `dry_run` 컬럼이 있는 테이블만의 축 | 새 테이블은 publication 0 · sync 목록 밖 · `dry_run` 없음(백테스트는 모드 축이 없다) → **셋 다 얽힘 없음** |
| P16 | PC 식별 | `engine/hostGuard.mjs:47-55` host-id = `%LOCALAPPDATA%/StockDaemonHost/host-id` UUID(데몬 하트비트 `host_id` · `0021`) | GUI 가 **읽기만**(없으면 `null` · ⛔ 생성 금지 — 소유자는 hostGuard) · 화면은 "이 PC / 다른 PC(앞 8자)" — 호스트명 저장 0 |
| P17 | 전략 선택 재료 | `strategyFile.ts` `readStrategies`·`readSettings`·`DOWNTREND_ELIGIBLE_KEYS` · 데몬 `resolveActiveStrategies`(`state.mjs:451-472`)는 맵 없음·`active:false`·국면 미허용 키를 **경고 후 조용히 뺀다** | 러너가 패치를 사전 검사(R3-3) |
| P18 | L1 의존 | 매핑에 L1 → 업종 마스터 `cachePath('master','kospi_code.mst.zip')` 필요(`:469-472`) | 운영 PC 에는 있다(섹터 지도) |
| P19 | 탭 · 게이트 | `App.tsx:194-` `tabs` 9개 · `test-gate.mjs:3032` gui/main KIS 금지 | 탭 1개 추가 · 기존 게이트 유지 |

### 0.1 착수 시 실측 (결과는 이 절에 적는다)

| # | 무엇 | 왜 |
|---|---|---|
| U-1 | Electron `ELECTRON_RUN_AS_NODE=1` 이 `--max-old-space-size=8192` 를 CLI 인자로 받는가(아니면 `NODE_OPTIONS`) | 8GB 힙 |
| U-2 | 🖧 company_pc: `--single`(2024-01-02~끝 · L1 포함) 소요 시간·최대 RSS · 요약 파일 바이트 수 | 타임아웃(R6-4) · 안내 문구 · 용량 추정(§5) |
| U-3 | 🖧 두 PC: GUI 형태(설치본/리포) · 원천 위치 · `.env` 의 `BACKTEST_DATA_DIR` 유무(그 키 1줄만) | R2-4 |
| U-4 | `engine/calendar.mjs` 휴장일 표 첫 연도를 판독할 수단(없으면 상수 1개 export) | R5-1 ③ |
| U-5 | 러너를 KIS 키 빈 문자열 + `--env-file` 없이 실행 → exit 0 · `STOCK_ROOT/state/` 전 파일 sha256 전후 동일 | KIS 0 · `state/` 쓰기 0 |

**결과 (☁ 클라우드 세션 · 2026-11-12 · DU-1·DU-2 구현 중 측정):**

| # | 결과 |
|---|---|
| U-1 | ⚠️ Electron 33.4.11(`ELECTRON_RUN_AS_NODE=1`)은 `--max-old-space-size=8192` 를 CLI 인자로 **받지만 힙 상한은 4096MB 그대로**다(`NODE_OPTIONS` 도 같다 — 포인터 압축 케이지). 인자는 무해해 그대로 둔다. 시드 설정 `--single` 10년(2016-07-01~2026-11-02)이 Electron 아래서 `BT_RESULT` 로 끝났다(node 기준 57초 · 최대 RSS 4.0GB). 3년(2024-01-02~) 13초 · RSS 1.6GB. → §1 의 "최대 약 8GB" 는 실제로 힙 4GB 상한 + 네이티브 몫이다(안내 문구는 "약 4~8GB"). L1 매핑(업종 마스터)은 이 환경에 마스터가 없어 미측정 — U-2 🖧 몫 |
| U-2 | 🖧 미측정(company_pc). 참고: 클라우드 시드 `--single` 3년 13초 · 요약 파일 9.7~9.8KB(§5 의 행당 10~30KB 추정 하단) |
| U-3 | 🖧 미측정 |
| U-4 | 휴장일 표를 읽을 export 가 없다 — **필요 없어졌다**(③ 을 최근 10거래일로 좁혔다 · "구현 중 발견" 1). `engine/calendar.mjs` 무변경 |
| U-5 | ✅ `STOCK_ROOT=<임시>`(state/ 에 시드 settings·strategies) · `KIS_APP_KEY=''`·`KIS_APP_SECRET=''` · `--env-file` 없음 → exit 0 · `BT_RESULT` · `state/` 전 파일 sha256 전후 동일 · 새 파일은 `<임시>/backtest-results/<run_id>.json` 1개뿐. stderr 의 `[limiter] KIS 호출 한도 …` 1줄은 daemon.mjs import 부작용(P4 · 호출 아님) |
| G-DU1 근거 | ✅ **바이트 동일 CLI 검증**(게이트는 정적 검사로 내렸다 — HEAD 사본 비교는 커밋 직후 영구 초록). 비교 대상 = 변경 전 커밋 `4f1c4b3`(DU 착수 직전 HEAD)의 러너로 뽑은 출력 ↔ 변경 후 출력, `generatedAt` 을 뺀 전체 JSON 의 sha256 앞 16자. 명령 ⓐ `node --max-old-space-size=8192 scripts/analysis/ds-account-run.mjs --seed --tag <태그>` → `62776a01772cd9a2` = `62776a01772cd9a2`(동일 · 인자 없는 21회 + 누적표) ⓑ `… --parity P1,P1b,P2 --tag <태그>` → `ee585b674adcb450` = `ee585b674adcb450`(동일 · exit 0). 변경 후는 DU-1·DU-2 직후와 리뷰 권고 반영 뒤 두 번 쟀다(원천 `cache/l-backtest/` · 2026-11-12) |

---

## 1. 결정 (2026-11-12 사용자 판정 · 전부 확정)

| Q | 결정 |
|---|---|
| Q1 실행 범위 | ✅ 고른 설정 1개 × 보수·낙관 × 시작 자금 1개 = 2회(`--single`). V-B~V-D·누적표·parity 는 CLI 전용 |
| Q2 실행 시간 | ✅ **뒤집힘 — 시각·데몬·브리핑·장후 패스에 따른 차단 없음**(사용자: *"실행 가능한 시간은 따로 지정하지 마 · 내가 판단할게"*). 데몬이 살아 있으면 **차단 없는 안내 1줄**만. 실행 중 데몬·브리핑이 떠도 자동 중단하지 않는다. 남는 기술적 상호 배제는 R6-1 |
| Q3 전략 선택 | ✅ 국면 4칸 매핑만(선택 키 가상 `active:true`) · 정원·상한·노출·`core_pct`·`satellite_pct` 는 운영 값 |
| Q4 결과 누적 | ✅ **뒤집힘 — Supabase 테이블 1개에 1실행 = 1행**(사용자가 "git" 을 Supabase 로 정정). 로컬 요약 파일이 원본 · Supabase 는 사본 · 탭 표는 Supabase 를 읽고 미전송 로컬 행을 합친다(R8) |
| Q5 시작 자금 | ✅ {1,000만, 1억} 택1 · 기본 1억 |
| Q6 원천 보관 | ✅ **원천은 로컬에서만 관리 · git 업로드 안 함**(KRX 약관 §11② · 재추론 대상 아님) |
| Q7 재수집 상한 | ✅ 1클릭 2,000건 · 하루 누적 8,000호출(장부) |
| Q8 빈 국면 | ✅ 허용(그 국면 신규 진입 0) |
| Q9 기간 | ✅ 기본 2024-01-02 ~ 원천 끝 · 하한 = 원천 시작 + 17개월 · 끝 초과 = 거부 · 5년 초과 = 경고만 |
| Q10 수집기 ext | ✅ 범위 밖 |

**사용자 수용 위험 1건(Q2):** 손절 감시 데몬과 같은 PC 에서 백테스트가 메모리를 최대 약 8GB 쓰면 tick 지연(감시 오경보·손절 지연)이 생길 수 있다 — 실행 시점 판단은 사용자 몫으로 수용(2026-11-12).

---

## 2. 변경 대상

- `scripts/analysis/ds-account-run.mjs` — `--from`·`--to`·`--equity`·`--single`·`--summary-out`·`--coverage` · 패치 사전 검사 · 화이트리스트 요약 · 결과 마커 (R1·R3·R4)
- `scripts/analysis/bt-coverage.mjs` **신규** — 결측 판정 1벌(fs 읽기만) (R5-1)
- `scripts/analysis/l-backtest.mjs` — `backfill` 최근 거래일 `refuseEmpty` · 호출 장부 · 종료 마커 (R5-3~5)
- `gui/main/childProc.ts` — `run()` 선택 인자 `signal`·`onStdout`(기존 호출부 무변경) (R6-3)
- `gui/main/backtest.ts` **신규** — 슬롯·IPC(옵션·커버리지·실행·재수집·취소·목록·상세·미전송 보내기) · 안내 판정 (R6·R7)
- `gui/main/backtestStore.ts` **신규** — `backtest_runs` 쓰기·읽기 · 행 변환 순수 함수 (R8)
- `gui/main/supabaseRead.ts` — `readConfig` export + 머리 주석에 예외 1줄(*"`backtest_runs` 는 GUI 단독 소유 — 미러 쓰기 0"*)
- `gui/main/backtestCollect.ts` — 재수집 실행 중이면 `'waiting'` 1줄 + 수집 중 여부 getter export 1줄 (R6-1)
- `gui/main/preload.ts` · `gui/renderer/src/App.tsx`(탭 1개) · 렌더러 탭 컴포넌트·훅 **신규** (R7)
- `supabase/migrations/0037_backtest_runs.sql` **신규** (R9)
- `.gitignore` — `/backtest-results/` 추가(로컬 원본은 커밋 대상 아님 · 리포 모드는 데이터 루트 = 리포)
- `scripts/test-gate.mjs` — `G-DU1`~`G-DU10` (§6)
- 로컬 상태 스키마·마이그레이션: 없음 · 운영 `state/` 새 파일 0

---

## 3. 규칙 (결정론)

### R1 러너 최소 변경 (`ds-account-run.mjs`)
1. **인자 없는 실행은 지금과 출력이 같다**(`generatedAt` 제외 바이트 동일 · `G-DU1`). 새 옵션은 전부 선택.
2. `--from YYYY-MM-DD` · `--to YYYY-MM-DD`(ISO). 없으면 현행.
   - `loadFrom` = `from` 의 달에서 17개월 전 달의 1일(`2024-01-02` → `2022-08-01` = 현행 상수).
   - `loadFrom` < `raw`·`raw-ext` 첫 날 → `BT_FAILED RANGE_START 가능한 첫 시작 <ISO>` · exit 2.
   - `to` > min(`raw`,`raw-ext` 마지막) → `BT_FAILED RANGE_END 원천 끝 <ISO>` · exit 2(⛔ 조용히 자르지 않는다).
   - 원천 로드 끝 = `to` + 30일(`preparePeriod` 와 같은 규칙).
3. `--equity <원>` — `10000000`·`100000000` 만(그 밖 exit 2).
4. `--single` — 설정 1개(state + 패치) × {보수, 낙관} × `--equity` · 일일 손실 축 = `DT`(V-A 의 `ALL`) · V-B~V-D·누적표 없음 · `--equity` 필수.
5. `--coverage` — 시뮬레이션 없이 R5-1 결과를 마지막 줄 `BT_COVERAGE <JSON>` · exit 0.
6. **결측 사전 검사** — `--single` 은 `[loadFrom, to]` 결측 ≥ 1 이면 `BT_MISSING <JSON>` · exit 3(⛔ 갭 원천으로 돌리지 않는다). 인자 없는 현행 실행에는 적용 안 함.
7. 종료 마커 = stdout 마지막 줄 하나: `BT_RESULT <run_id>` · `BT_MISSING …` · `BT_FAILED <코드> <사유>`. 사유에는 ISO 날짜만.

### R2 설정·원천 입력
1. 설정 = `STOCK_ROOT` `state/` 읽기만 + 탭 패치(R3).
2. 탭 선택 = 운영 매핑이면 패치를 넘기지 않는다(`virtual: false`).
3. 일일 손실 env = GUI 가 `.env` 의 `MAX_DAILY_LOSS_PCT` **그 키만** 읽어 `--env-daily-loss` 로(없으면 생략 = −5).
4. 원천 폴더 = GUI 가 `.env` 의 `BACKTEST_DATA_DIR` **그 키만** 읽어 있으면 자식 env 로 주입. 탭 머리에 실제 폴더를 늘 표시.

### R3 전략 선택
1. 후보: 상승·횡보·조정 칸 = `allowed_regimes` 에 그 국면이 있는 키 − `core-monthly-factor` − `DOWNTREND_ELIGIBLE_KEYS` · 하락장 칸 = `DOWNTREND_ELIGIBLE_KEYS` ∩ `allowed_regimes` 정확히 `['DOWNTREND']`(⛔ 넓히지 않는다) · `active:false` 키는 "운영에서 꺼짐" 표시와 함께 보인다.
2. 초기값 = 운영 매핑 · 칸마다 순서 있는 다중 선택 · 빈 칸 허용.
3. 패치 = `{ settings: { 4칸 배열 }, strategies: { <선택 키>: { active: true } } }`. **러너가 시작 전에 검사**(키 존재 · 칸 국면 ∈ `allowed_regimes` · 하락장 칸 R3-1 · 중복 0) — 어기면 `BT_FAILED BAD_PATCH <칸·키>` exit 2(⛔ 경고 후 탈락 금지).
4. L1 이 있는데 업종 마스터 없음 → `BT_FAILED NO_SECTOR_MASTER` exit 2.
5. ⛔ `writeMapping*`·`writeStrategy` 호출 0(읽기 함수·상수만 import).

### R4 로컬 요약 파일 (원본)
1. 위치 = `<데이터 루트>/backtest-results/`(러너가 `DATA_ROOT` 로 정함 · ⛔ `state/`·`BT_DIR` 아래 금지) · git 무시(`.gitignore`).
2. `run_id` = `<YYYYMMDD>T<HHmmss>Z-<입력 해시 8>-<무작위 4>`(UTC · 입력 해시 = sha256(설정 sha · 기간 · 자금 · codeHash) 앞 8) · 파일명 = `<run_id>.json` · 원자적 쓰기.
3. 내용 = **화이트리스트**(러너 함수 1곳 · 명시적으로 더한 필드만 나간다):
   ```
   { schema: 1, run_id, generatedAt, codeHash(dn-account-sim·ds-account-run 본문 sha256 앞 12), drift, driftWarning,
     period:[from,to], dataRange:{raw,rawExt,minute}, startEquity, envDailyLossPct,
     settings:{ source, virtual, mapping:{4칸}, sha256, values },
     runs:{ 보수|낙관: { total, cagr, mdd, exposure, bench, byYear, byRegime,
                        byBucket:{core|l1|short:{pnlKRW, contributionPct, trades:stat}},
                        byStrategy:{<key>:stat}, byExit, dailyLoss:{tripDays, trips:[{day,stage,metric,limit}]},
                        de, core:{rebalanceCount, noRebalanceMonths, snapshotFailed, gapBlocked, belowOneShare, cashSkipped},
                        l1:{judgments, judgeFailed, leadOnWeeks, entries, rotations, stops},
                        skippedCash, jumpExits, corpActions } },
     disclaimer }
   ```
   ⛔ `tradeList`·거래 배열·티커·종목명·재조정 종목 목록·L1 `top`·원천 행 파생 값 금지(약관 — Supabase 도 제3자 서버다 · 집계 수치만). `stat` = 건수·승률·평균·t 등 수치만.
4. 상세 산출(`<BT_DIR>/ds-account-<run_id>.json` · 거래 목록 포함)은 로컬에만 남는다 · 탭은 읽지 않는다(1차).
5. GUI 는 로컬 요약을 **읽기만**(⛔ 삭제·수정 0 · 판독 실패 파일은 "판독 불가" 1행).

### R5 원천 결측·KRX 재수집
1. **결측 판정**(`bt-coverage.mjs::coverage({ from, to })` 1벌 · 범위 = `[loadFrom(from), to]` 평일):
   ① `raw/` 4서비스 중 파일이 없는 날 = raw 결측 ② `raw/KOSPI` 가 비어 있지 않은데 `raw-ext/KOSPI`·`KOSDAQ` 중 없는 날 = ext 결측 ③ 달력 휴장일 표가 덮는 연도(U-4)의 거래일인데 `raw/KOSPI` 가 `[]` = raw 결측. 그 밖 `[]` = 휴장(정상). 결과 = `{ raw:{count, first, last}, ext:{count, first, last}, sourceRange }`(ISO).
2. 버튼 **"원천 메우기"** — **고른 테스트 기간 + 선행 구간 안의 누락 날짜만**(사용자 판정): 대상 = `[loadFrom(from), min(to, 직전 거래일(KST))]` · ⛔ 범위 밖·있는 파일은 받지 않는다(스크립트가 없는 파일만 잡는다 — 현행). 결측 ≥ 1 일 때만 활성. 순서 = raw 자식(`--fetch`) → ext 자식(`--fetch --ext`) · `--max` = 남은 1클릭 상한(합계 2,000) · 끝나면 `--coverage` 로 표시 갱신.
   - **실행 전 확인 창**: ① 누락 일수(raw / ext · 첫·마지막 ISO) ② 예상 호출 = raw 결측일 × 4 + ext 결측일 × 2(재시도 최악 ×2 괄호) ③ ~~하루 한도 대비 = 오늘 장부 `calls` + 예상 vs 8,000(Q7)~~ → **§12-B 개정**: *"KRX 하루 한도 10,000 · 운영 예약 N · 오늘 재수집 M · 남은 몫 K"*(main 문구 `krxBudget().text`) ④ 1클릭 몫 = min(결측 호출, 2,000, 남은 몫) · 초과 시 "이번 N건 · 남은 M건은 다음 클릭(또는 내일)". 하루 상한을 넘으면 오늘 몫까지만(`daily-cap` 정지).
   - **중단·재개**: [중단] = R6-3 `signal` · 받은 파일은 원자적이라 온전히 남는다 · **재개 = 같은 버튼** — 결측을 다시 세어 남은 날만(재개 상태 파일 없음 — 파일 유무가 진행 상태). 진행 = `onStdout` 마지막 줄 + 경과 시간.
3. `backfill` 수정: 대상일이 **달력상 직전 10거래일 안**이면 `refuseEmpty: true`(장후 수집기 규칙) · 그 밖 현행 · 직전 10거래일 안의 기존 `[]` 거래일 파일은 다시 받는다.
4. 호출 장부 `<BT_DIR>/krx-fetch-ledger.json` `{ date(KST), calls }` — 쓰기 주체 `l-backtest.mjs` 하나(원자적 · 날짜 바뀌면 0) · 호출마다(재시도 포함) +1 · ~~`calls ≥ 8,000` 이면 정지~~ → **§12-B 개정**: +1 은 `fetchOne` 이 한다(재수집 + **장후 수집기** 공용) · 정지 = `calls ≥ --ledger-cap`(GUI = 한도 − 운영 예약 · CLI 기본 8,000 유지). GUI 는 표시만.
5. 종료 마커 `FETCH_DONE {"ok","failed","calls","stopped":null|"max"|"daily-cap","remaining"}` · 인증키는 헤더 `AUTH_KEY` 만 · 예외는 `e.name` 만(현행 계약).
6. 분봉(`minute/`)은 범위 밖(KIS 원천 · 증가는 제0원칙 승인 사항).

### R6 실행 (`gui/main/backtest.ts`)
1. **기술적 상호 배제만 둔다**(시각·운영 상태 차단 없음 — Q2). 순수 함수 `evaluateBacktestGate(kind, ctx)` · 순서가 규칙의 일부:
   - `run`: `BUSY` → 허용. 데몬이 살아 있으면 허용과 함께 `notice: 'DAEMON_MEMORY'`("데몬 가동 중 — 백테스트가 메모리를 최대 약 8GB 쓴다 · 실행 여부는 사용자 판단" 1줄 · 차단 아님).
   - `fetch`: `BUSY` → `COLLECTING` → `NO_KEY`(`.env` `KRX_API_KEY` 존재만) → `DAILY_CAP` → 허용.
   - 유지하는 배제와 근거:

     | 배제 | 유지 | 근거 |
     |---|---|---|
     | 백테스트 2개 동시 | ✅ (`BUSY`) | 메모리 2 × 8GB — 같은 PC 를 확실히 넘긴다. 시각 규칙 아님 |
     | 재수집 2개 동시 | ✅ (`BUSY`) | 장부 read-modify-write 경합(증분 유실 → 하루 상한 과소 집계) · 같은 날 파일의 `.tmp` 이름 충돌 |
     | 백테스트 ↔ 재수집 | ✅ (`BUSY` · 슬롯 1개) | 실행 중 원천이 바뀌면 사전 결측 검사와 실제 로드가 어긋난다(재현성) · UI 상태 1개로 단순 |
     | 재수집 ↔ 장후 수집기 | ✅ (`COLLECTING` + 수집기 `'waiting'`) | 같은 `raw/` 날짜 파일을 같은 `.tmp` 이름으로 쓴다(rename 경합) · KRX 한도 공유 |
     | 백테스트 ↔ 장후 수집기 | ❌ 배제 없음 | 수집기는 `to` 뒤 날짜(오늘)를 쓰고 쓰기가 원자적 — 영향 없음 |
     | 백테스트·재수집 ↔ 데몬·브리핑·장후 패스 | ❌ 배제 없음(Q2) | 사용자 판단 · KIS 0 이라 rate limit 충돌 없음 · 메모리 위험은 §1 수용 |
2. ⛔ **역방향 결합 금지** — 자동 START(`tickAutoStart`)·장후 자동 패스·장전 트리거의 지연·거부 사유에 백테스트를 넣지 않는다. 유일한 결합 = 장후 **수집기**가 재수집 중이면 `'waiting'`(분석끼리).
3. 자식 env — 러너: `process.execPath` + `--max-old-space-size=8192`(U-1) · **`--env-file` 없음** · `ELECTRON_RUN_AS_NODE=1` · `STOCK_ROOT` · `TRADING_MODE=paper` · `KIS_APP_KEY=''` · `KIS_APP_SECRET=''` · (있으면) `BACKTEST_DATA_DIR`. 재수집: `--env-file=<데이터 루트>/.env`(KRX 키 · `l-backtest.mjs` import 그래프에 KIS 0). `childProc.run()` 확장: `signal?: AbortSignal`(취소 → `code: null`) · `onStdout?: (line) => void`(화면엔 `scrub` 을 지난 문자열만) · 로그 이름 `backtest-run`·`backtest-fetch`.
4. 타임아웃: 러너 60분(U-2 로 조정) · 재수집 자식당 40분. 타임아웃·취소 = 요약·행 없음(러너는 끝에서만 쓴다).
5. 실패 표시 = 종료 마커 코드·사유 → 없으면 `exit <code>` + `tail()` 12줄. 안내: `BT_MISSING` → "원천 메우기" 강조 · `RANGE_*` → 가능한 범위 · `BAD_PATCH` → 칸·키 · `NO_SECTOR_MASTER` → 경로 · `code: null` → 타임아웃/취소.

### R7 화면 (탭 `백테스트` · GUI 전용)
1. 탭 머리: 원천 폴더 · 원천 범위(raw / raw-ext / 분봉) · 결측 요약 · 결과 저장소 상태(Supabase 연결 / 미설정 / 스키마 미적용 → 로컬만) · 데몬 안내 1줄(있을 때) · **한계·면책 박스(접지 않는다)**.
2. 입력: 국면 4칸(R3) · 기간(Q9) · 자금(Q5) · [실행] [취소] [원천 메우기] · 차단은 `BUSY`·재수집 사유만(한국어 1줄).
3. **실행 목록 표**(R8-4 병합 · 최신순): 실행 시각(KST) · PC(이 PC / 다른 PC 앞 8자) · 기간 · 전략 조합(국면별 약칭 · 운영과 같음/가상) · 자금 · 보수 총/MDD · 낙관 총/MDD · 노출 · 거래(보수) · 트립일 · `driftWarning` · 전송 상태(미전송 행만 표시) · 같은 입력 해시 묶음.
4. **상세**(행 선택 · 원천 = Supabase `summary` 또는 로컬 파일): 보수·낙관 나란히 — 요약(총·연·MDD·몫별 노출·벤치) · 몫별 · 연도별 · 국면별 · 전략별 · 청산 사유 · 트립 · DE · 코어 재조정 · L1 · 설정 값. 표만(차트 없음).
5. 한계·면책 문구: 보수 = 같은 봉 손절 우선·장중 저가 동시 가정 / 낙관 = 종가 판정 — 실제는 대개 그 사이 · 미재현(공시 배제·재무 D·종목 상태·슬리피지·현금배당·KOSPI100 캐시 풀·분봉 밖 장중 순서 — DS §7) · 업종은 현재 마스터를 과거에 적용(L1 낙관 가능) · "분석 도구이며 투자 자문이 아니다 · 과거 재현은 미래 성과를 보장하지 않는다 · 모의투자 성과는 실거래를 보장하지 않는다".
6. 안전 표시는 `TabShell` 고정 헤더 소유 · GUI CSS 는 rem 직접 값.

### R8 Supabase 누적 (`gui/main/backtestStore.ts` · Q4)
1. **작성자 = GUI main 하나**(서비스 롤 키 · `supabaseRead.ts::readConfig` 재사용). 러너는 Supabase 를 모른다 · ⛔ 미러·데몬·`engine/` 이 `backtest_runs` 를 참조하지 않는다.
2. 실행 성공(`BT_RESULT`) 직후 1회: 로컬 요약 파일 → `rowFromSummary(summary, hostId)`(순수) → `POST /rest/v1/backtest_runs?on_conflict=run_id` · `prefer: return=minimal,resolution=ignore-duplicates` · 타임아웃 10초 · 오류 문자열은 `scrubKey`. 같은 `run_id` 재전송 = 무시(멱등).
3. 결과 분류(던지지 않는다): 2xx = 전송됨 · 설정 없음 = `NOT_CONFIGURED` · 404 또는 본문 `PGRST205`/`42P01` = `NO_TABLE`("새 빌드로 데몬을 한 번 기동하면 스키마가 적용된다") · 그 밖(네트워크·5xx·4xx) = `FAILED(사유)`. 자동 재시도 루프 없음 — 로컬 파일이 원본이고 R8-4 가 미전송을 드러낸다.
4. 목록 = 원격 `GET select=<스칼라 컬럼>&order=created_at.desc&limit=500` ∪ 로컬 요약 중 원격에 없는 `run_id`(= **미전송** · 이 PC 의 것만). [미전송 n건 보내기] = R8-2 를 그 파일들에 반복(멱등). 원격 읽기 실패 = 로컬 목록만 + 사유 배너(폴백).
5. 상세 = 원격 행이면 `GET select=summary&run_id=eq.<id>` · 미전송이면 로컬 파일.
6. `host_id` = `hostIdPath()` 파일을 **읽기만**(UUID 형식 아니면·없으면 `null` · ⛔ 생성 금지).
7. 삭제 경로 없음(1차).

### R9 마이그레이션 `0037_backtest_runs.sql`
1. 번호 = **커밋 시점 최대 + 1**(현재 0036 → 0037 · 그 사이 다른 마이그레이션이 먼저 커밋되면 다시 매긴다 · ⛔ 예약으로 건너뛰지 않는다 — `BB`).
2. DDL(멱등 · default·트리거·FK·CHECK 없음 — PostgREST `INSERT … ON CONFLICT` 에서 Z-8 유형 함정이 생기지 않게):
   ```sql
   create table if not exists public.backtest_runs (
     run_id          text primary key,
     created_at      timestamptz not null,
     host_id         text,
     code_hash       text not null,
     period_from     date not null,
     period_to       date not null,
     start_equity    bigint not null,
     settings_sha256 text not null,
     virtual         boolean not null,
     mapping         jsonb not null,
     drift_warning   boolean not null,
     cons_total      double precision,
     cons_mdd        double precision,
     cons_exposure   double precision,
     cons_trades     integer,
     opt_total       double precision,
     opt_mdd         double precision,
     opt_exposure    double precision,
     trip_days       integer,
     summary         jsonb not null
   );
   alter table public.backtest_runs enable row level security;
   -- 정책 0개 — 웹은 읽지 않는다(GUI 전용). anon·authenticated 는 0행 · 서비스 롤(GUI main)만 읽고 쓴다.
   grant select, insert, update, delete on public.backtest_runs to anon, authenticated, service_role;  -- 0033 규약(G-CP1) · RLS 가 실제 접근을 가른다
   comment on table public.backtest_runs is '백테스트 결과 요약(집계만 · 1실행 = 1행). GUI 단독 작성 · 웹·데몬 읽기·쓰기 0 (후보 DU).';
   insert into public.schema_version (version) values (37) on conflict do nothing;
   notify pgrst, 'reload schema';
   ```
   스칼라는 목록 표·정렬용(목록 GET 이 `summary` 를 끌어오지 않게) · 원본은 `summary`(R4 화이트리스트 JSON 그대로).
3. ⛔ Realtime publication 추가 · `replica identity full` 금지 · ⛔ `0000_bootstrap.sql` 에 넣지 않는다 · `VITE_APP_MIN_SCHEMA_VERSION` 6 유지(웹 무관).
4. 얽힘: `supabase-selftest`(publication 검사 대상 아님 — 추가 0) · `sync-state`(명시 목록 밖 — 0) · 미러 `CB` 스키마 확인(다른 마이그레이션과 같은 경로로 적용 · ⚠️ 이 SQL 이 실패하면 뒤 번호도 멈추므로 DDL 을 위 그대로 유지) · 드라이런 파티션(`dry_run` 없음 — 백테스트는 모드 축이 없다 · STATUS 의 드라이런 정리 SQL 무관) · 감시자(`0007` 계열 무관).

---

## 4. 불변식

- 운영 `state/`·`.env` 쓰기 0 — 쓰기는 `BT_DIR`(원천·장부·상세)·`<데이터 루트>/backtest-results/`·Supabase `backtest_runs` 뿐.
- 러너 자식에 KIS·Supabase 자격 없음 · `gui/main` KIS 0 유지.
- 요약 파일·Supabase 행에 티커·종목명·거래 목록 0.
- `backtest_runs` 의 작성자는 GUI main 하나(미러·데몬·`engine/` 참조 0) · 웹 참조 0.
- 백테스트는 자동 START·장후 패스·장전 트리거를 늦추거나 막지 않는다.
- 갭 원천으로 `--single` 을 돌리지 않는다 · 인자 없는 러너 = 현행 출력.

---

## 5. 토큰·비용 영향

- LLM **+0회/일** · KIS **+0**(구조적).
- KRX: 버튼 누를 때만 · 1클릭 ≤ 2,000건 · 하루 ≤ 10,000 − 운영 예약(725 + 수집기 미실행 시 80) − 오늘 장부(§12-B) · 무료. 현재 꼬리(company_pc `raw-ext` 11-03~11-09)는 약 10호출 · 2022-08~ 전체 재구축은 약 6,600건(4클릭 · 이틀).
- Supabase(제0원칙): 행당 약 10~30KB(요약 jsonb 대부분 · U-2 로 확정) × 실행 1,000건 ≈ 10~30MB — 무료 DB 500MB 의 약 2~6% · 요청은 실행 1건당 POST 1 + 탭 조회 GET 몇 건(과금 축 아님). 유료 인프라 0.

---

## 6. 게이트 (`test-gate` 등록 · 역주입은 exit code 로)

| ID | 잠그는 것 | 방식 |
|---|---|---|
| `G-DU1` | 인자 없는 러너 = 현행 출력 | ☁ 원천 있을 때만 · `--seed` HEAD 사본 ↔ 현재 `runs` 바이트 동일 · 없으면 skip 표시(무거우면 CLI 검증으로 내리고 리뷰 판단) |
| `G-DU2` | 요약 화이트리스트 | 거래 목록·티커가 든 가짜 `runs` → 요약 문자열에 `/\b\d{6}\b/`·`tradeList`·종목명 0 + 요약 함수 소스에 `tradeList` 참조 0 |
| `G-DU3` | KIS 0 | `ds-account-run`·`l-backtest`·`bt-coverage` import 그래프에 `engine/kis/` 주문·시세 모듈 0 + 러너 spawn 인자 `--env-file` 0 · extraEnv `KIS_APP_KEY: ''` |
| `G-DU4` | 배제 판정 | `evaluateBacktestGate` 값 단언 — `run` 은 `BUSY` 외 거부 0(데몬 가동·08:30·16:00 입력에서 허용 + `DAEMON_MEMORY` 안내) · `fetch` 순서 `BUSY → COLLECTING → NO_KEY → DAILY_CAP` · 소스에 시각 리터럴(`'\d\d:\d\d'`)·`premarketRunning`·`postmarketRunning`·`STAGE_TIMES` 참조 0 |
| `G-DU5` | 역방향 결합 금지 | `daemonControl.ts`·`postmarket.ts`·`premarket.ts` 가 `backtest`·`backtestStore` 를 import 하지 않는다 |
| `G-DU6` | 결측 판정 1벌 | `bt-coverage` 픽스처(휴장 `[]` · 파일 없음 · ext 없음 · 2026 거래일 `[]`) 값 단언 + `--single` 결측 픽스처 exit 3 |
| `G-DU7` | 미게시 영구 캐시 방지·장부 | `refuseEmpty` 판정(직전 10거래일) 값 단언 · 장부 `daily-cap` 정지 값 단언(fetch 스텁) |
| `G-DU8` | 위치·운영 쓰기 0 | 요약 경로가 `state/`·`BT_DIR` 아래가 아니다(값) · `backtest*.ts` 가 `writeMapping`·`writeStrategy` import 0 · `.gitignore` 에 `/backtest-results/` |
| `G-DU9` | 마이그레이션 형태 | `0037_backtest_runs.sql` 존재 · 번호 = 최대 · `enable row level security` · `create policy` 0 · GRANT 줄 · `default`·`references`·`trigger`·`check (` 0 · publication·`replica identity` 0 · `schema_version` 37 · bootstrap 미포함 · `frontend/src` 에 `backtest_runs` 0 · `engine/` 에 `backtest_runs` 0 · 기존 `G-CP1` 초록 |
| `G-DU13` | 국면 칸 순위 변경(§12-C) | `moveKey`·`dropTarget` 값(음수·끝 밖 접기 · 범위 밖 from · 원본 불변) · 끌기·↑↓ 가 같은 함수 · ▲ 0 · 후보 부재 방어 grep |
| `G-DU12` | 원천 폴더·KRX 가용분(§12) | 우선순위 3단 값 · 데이터 루트에 설정 파일 1개 외 쓰기 0(`.env`·`state` 리터럴 0) · 수집기·탭 주입 1벌(`BACKTEST_DATA_DIR:` 키 사본 0) · 없는 지정 폴더 = `SOURCE_DIR_MISSING`(자식 미기동) · 대화상자 스텁(취소·상대경로·없는 폴더·정상) · 수집 중 변경 = `BUSY` · 빈 폴더 커버리지 = 전부 누락 · `krxBudget` 경계(9,274→1 · 9,275→0 · 음수 0) · 예약 상수 > 0 · L1 예약 ≥ `leader-l1 MAX_CALLS` · 섹터 예약 ≥ 시도 상한 × 2 · `fetchOne` 직접 호출(수집기 경로) 장부 +2 · 가용분 1건에서 재시도 미전송 `daily-cap` · `engine/krx.mjs` 계수기 0 |
| `G-DU10` | GUI 작성 경로 | `backtestStore.ts` 의 POST 가 `on_conflict=run_id`·`resolution=ignore-duplicates`·`AbortSignal.timeout` 을 갖는다(grep) · `rowFromSummary` 값 단언(스칼라 추출 · `summary` 무변형 · 티커 0) · 응답 분류 값 단언(404/`PGRST205` → `NO_TABLE` · 설정 없음 → `NOT_CONFIGURED`) · `hostId` 판독이 파일을 만들지 않는다(쓰기 함수 import 0) |

기존 `test-gate.mjs:3032`(gui/main KIS 금지) 초록 유지.

---

## 7. 배정·완료 조건

| 단계 | 작업 | 담당 | 완료 조건 |
|---|---|---|---|
| **DU-1** 러너·수집기 | R1·R3-3·R3-4·R4 · `bt-coverage.mjs`(R5-1) · `l-backtest.mjs` R5-3~5 · `.gitignore` · `G-DU1·2·3(그래프)·6·7` · U-1·U-5 | trading-engineer | ① `--seed` 인자 없는 실행 `runs` 바이트 동일 ② ☁ `--seed --single --equity 100000000 --from 2024-01-02 --to 2026-11-02` → 마지막 줄 `BT_RESULT` · 요약 파일 티커 0 ③ `--coverage` 1줄 ④ 결측 픽스처 exit 3 · 잘못된 패치 exit 2 ⑤ fetch 스텁에서 최근 거래일 0행이 `[]` 로 저장되지 않음 · 장부 상한 정지 ⑥ 게이트 ✅ · U-1·U-5 결과 §0.1 기록 |
| **DU-2** gui/main | `childProc.run` 확장 · `backtest.ts`(R6 · IPC) · `backtestStore.ts`(R8) · `supabaseRead.ts` export·주석 · `backtestCollect.ts` 2줄 · preload · `0037`(R9) · `G-DU3(spawn)·4·5·8·9·10` | trading-engineer | ① IPC 8종(옵션·커버리지·실행·재수집·취소·목록·상세·미전송 보내기)이 렌더러 없이 단위 호출로 동작(스텁 자식·스텁 fetch) ② 데몬 가동 입력에서 실행 허용 + 안내 ③ 취소 시 자식 종료·행 0 ④ `NO_TABLE`·`NOT_CONFIGURED` 에서 로컬 목록 폴백 ⑤ 같은 `run_id` 2회 POST = 행 1 ⑥ `build:main` 통과 · 게이트 ✅ |
| **DU-3** 화면 | 렌더러 탭(R3 picker · R5-2 확인 창·진행·중단 · R7 표·상세·면책) · `App.tsx` 탭 1개 | dashboard-designer | ① 탭이 IPC 만 쓴다(Supabase·fs 직접 0) ② 미전송·폴백·차단·안내 상태가 각각 문구로 보인다(빈 화면 0) ③ 면책 박스 항상 표시 ④ `build:renderer` 통과 |
| 리뷰 | DU-1~3 (매매 경로 0줄 · 배제 판정 · 화이트리스트 · KIS 0 · 마이그레이션 형태 · 작성자 1개) | code-reviewer | 차단 0 |
| 실측 | 🖧 U-2·U-3 · 새 빌드 데몬 1회 기동(0037 적용) · 탭 실행 1회 → 두 PC 표에 같은 행 | 사용자(엔지니어가 절차 준비) | §8-5 |
| 커밋 | 요청 시 · ⚠️ 두 PC 같은 날 갱신 권장(옛 빌드 데몬은 0037 을 모른다 — 적용은 새 빌드 쪽 1대로 충분) | git-release-manager | — |

1차에서 뺀 것: V-B~V-D·누적표 탭 실행 · 정원·비중·`core_pct` 입력 · 차트 · 거래 목록 보기 · 결과 삭제 · 자동 재시도 루프 · 수집기 ext 확장 · 분봉 수집 · 웹 화면.

규모: **M~L** — 러너 +약 130줄 · `bt-coverage` 약 60 · `l-backtest` +약 30 · `childProc` +약 10 · `backtest.ts` 약 200 · `backtestStore.ts` 약 120 · 마이그레이션 약 40 · 렌더러 약 400 · 게이트 10건. 엔지니어 2세션 + 디자이너 1세션 + 리뷰 1회.

---

## 8. 검증 방법

1. `node --max-old-space-size=8192 scripts/analysis/ds-account-run.mjs --seed` 이 변경 전과 `runs` 바이트 동일.
2. ☁ `... --seed --single --equity 100000000 --from 2024-01-02 --to 2026-11-02` → `BT_RESULT <run_id>` · `<데이터 루트>/backtest-results/<run_id>.json` 에 티커 0 · `--coverage` 1줄.
3. 결측 픽스처(임시 `BACKTEST_DATA_DIR`)에서 `--single` exit 3 · fetch 스텁에서 최근 거래일 0행이 `[]` 로 저장되지 않음.
4. `node scripts/test-gate.mjs` — `G-DU1~10` ✅ · 기준선(Linux O-3 1건만 ❌) 유지 · `npm --prefix gui run build:main`·`build:renderer` 통과.
5. 🖧 GUI: (a) 0037 적용 전 실행 → 표에 "미전송 · 스키마 미적용" 행 · 로컬 파일 있음 (b) 새 빌드 데몬 1회 기동 후 [미전송 보내기] → Supabase 1행 · 다시 눌러도 1행 (c) 다른 PC GUI 표에 같은 행("다른 PC") (d) 데몬 가동 중에도 실행 가능 + 안내 1줄 (e) 운영 매핑 그대로 1억 실행이 DS 2회차 V-A 1억과 일치(보수 −13.81% · 낙관 +10.49% — 같은 원천·같은 빌드일 때) (f) 실행 중 취소 → 파일·행 0 (g) 운영 `state/` sha256 전후 동일 (h) anon 키로 `backtest_runs` 조회 = 0행.

---

## 10. IPC 계약 (DU-2 확정 · 2026-11-12 — DU-3 화면은 이것만 보고 붙인다)

- **타입 원천**: `gui/main/backtest.ts` 의 "IPC 계약" 절(`OptionsResult`·`CoverageResult`·`RunResult`·`FetchResult`·`ListResult`·`DetailResult`·`SendPendingResult`·`BusyState`·`Coverage`·`FetchEstimate`) · 행 타입 `gui/main/backtestStore.ts::BacktestRow`·`StoreResult`. 렌더러 쪽 좁힌 타입(`gui/renderer/src/types/daemon.d.ts` 의 `window.backtest`)은 DU-3 가 위 타입을 옮겨 적는다(두 tsc 그래프가 분리돼 있어 import 불가 — 기존 관례).
- **노출**: preload `contextBridge.exposeInMainWorld('backtest', …)` · 채널 이름 원천 = `preload.ts::CHANNELS.backtest*`.
- ⛔ 응답에 `error` 키 없음(렌더러 `isIpcError` 오독) — 실패는 `ok:false` + `code`·`message`(·`tail` 12줄 · `scrub` 통과).

| 메서드 (`window.backtest.*`) | 채널 | 요청 | 응답 |
|---|---|---|---|
| `options()` | `backtest:options` | — | `OptionsResult` — 칸별 후보(R3-1 · `{key, displayName, opsInactive}`) · `opsMapping`(판독 실패 = null → 실행 막기) · 기본값 `{from:'2024-01-02', equity:1억}` · `equities` · `krxKeySet` · `daemonNotice`(`'DAEMON_MEMORY'`\|null) · `daemonNoticeText`(안내 문구 · main 원천 · 렌더러 사본 0) · `busy` · 상한 `{clickCap 2000, keyDailyLimit 10000, opsReserve 725}`(§12-B · 옛 `dailyCap` 삭제) · `hostId` · `sourceDir: SourceDirInfo`·`sourceNotice`(§12-A) |
| `status()` | `backtest:status` | — | `StatusResult` = `{ sourceDir, budget: KrxBudget\|null, busy: BusyState\|null, daemonNotice, daemonNoticeText, ledger: {date, calls}\|null }` — 실행·재수집 중 진행 폴링(1초 권장 · `busy.lastLine` = 자식 stdout 마지막 줄 · `elapsedMs`) |
| `coverage(from, to)` | `backtest:coverage` | ISO 2개 | `CoverageResult` = `{ok:true, coverage, estimate}` \| `{ok:false, code, message}`(러너 응답 모양이 어긋나면 `BAD_COVERAGE` — `isCoverage`) — `coverage.dir`(탭 머리의 실제 원천 폴더) · `sourceRange.raw/rawExt` · `raw/ext {count, first, last}` · `range[0]`=loadFrom · `checkedTo`=min(to, 직전 거래일) · `estimate`(R5-2 확인 창: 결측일·예상 호출·최악 ×2·오늘 장부·이번 클릭 몫·남는 몫) |
| `run({mapping, from, to, equity})` | `backtest:run` | 4칸 배열(빈 칸 허용) · ISO · 1,000만\|1억 | `RunResult` — 성공 `{ok:true, runId, notice, store:{status:'SENT'\|'NOT_CONFIGURED'\|'NO_TABLE'\|'FAILED', detail}}` · 실패 `code` ∈ `BUSY`·`BAD_INPUT`·`BT_MISSING`(+`missing`)·`RANGE_START`·`RANGE_END`·`BAD_PATCH`·`NO_SECTOR_MASTER`·`BAD_EQUITY`·`BAD_RANGE`·`NO_SOURCE`·`ERROR`·`CANCELLED`·`TIMEOUT`·`EXIT`. **끝날 때까지 기다린다**(최대 60분) — 진행은 `status()` |
| `fillSource(from, to)` | `backtest:fetch` | ISO 2개(테스트 기간 그대로 — 선행 구간은 main 이 붙인다) | `FetchResult` — 성공 `{ok:true, raw:FetchDone, ext:FetchDone\|null, coverage(갱신)}` · `FetchDone={ok, failed, calls, stopped:null\|'max'\|'daily-cap', remaining}` · 실패 `code` ∈ `BUSY`·`COLLECTING`·`NO_KEY`·`DAILY_CAP`·`BAD_INPUT`·`NOTHING_MISSING`·`CANCELLED`·`TIMEOUT`·`EXIT`·`COVERAGE_FAILED`. 메서드 이름이 `fetch` 가 아닌 이유: 후보 P 정적 검사가 gui/main 의 `fetch(` 를 전부 Supabase REST 로 본다 |
| `pickSourceDir()` | `backtest:pick-source-dir` | — (⛔ 렌더러가 경로를 넘기지 않는다 — main 의 `dialog.showOpenDialog(openDirectory)`) | `SourceDirResult` = `{ok:true, sourceDir}` \| `{ok:false, code ∈ BUSY·CANCELLED·BAD_DIR·WRITE_FAILED, message}` (§12-A) |
| `resetSourceDir()` | `backtest:reset-source-dir` | — | `SourceDirResult` — 지정 해제(→ `.env` → 기본값) |
| `cancel()` | `backtest:cancel` | — | `{cancelled: boolean}` — 슬롯(실행·재수집 공용) 자식 종료 |
| `list()` | `backtest:list` | — | `ListResult` — `items[]`(최신순 · `{runId, source:'remote'\|'local', pending:true\|false\|null(원격 판독 실패), thisPc, inputHash(run_id 해시 8자 = 같은 입력 묶음), row:BacktestRow(summary 제외)}`) · `unreadable[]`(판독 불가 파일명) · `remote:StoreResult`(목록 문맥에서 `SENT` = 원격 읽음) · `pendingCount` |
| `detail(runId, source)` | `backtest:detail` | run_id · `'remote'`\|`'local'` | `{ok:true, source, summary}`(R4-3 화이트리스트 JSON) \| `{ok:false, code, message}` |
| `sendPending()` | `backtest:send-pending` | — | `{sent, total, stoppedAt: StoreResult\|null}` — 첫 실패에서 멈춤(멱등 POST) |

- **§11 메모리 추가분**: `options()`·`status()` 에 `memory: MemoryInfo` · `run({…, force?: boolean})` — 실패 `code` 에 `LOW_MEMORY`(+`memory` · 확인 창 → `force:true` 재호출)·`MEMORY_ABORT`(+`memory`) · 요약에 `runtime`.
- 버튼 이름은 양쪽 모두 **[KRX 에서 받기]**(사용자 요구 표현 · 스펙 본문의 "원천 메우기" 와 같은 기능).
- 화면 문구 원천: 배제 사유 문구 = `evaluateBacktestGate` 의 `message` · 안내 = 응답의 `daemonNoticeText`(원천 `NOTICE_TEXT` · `noticeOf`) · 저장소 상태 문구 = `StoreResult.detail`(`NOT_CONFIGURED_TEXT`·`NO_TABLE_TEXT`).
- **§12 리뷰 반영분(화면은 디자이너 작업 뒤 붙인다 · 타입 원천 `gui/main/backtest.ts`·`backtestCollect.ts::CollectLast`)**: ① `KrxBudget.ledgerOk: boolean`(false = 장부 손상 · `available` 0 · `text` 가 사유) · `status().budget` 은 이제 항상 객체 ② `ledger` = `{date, calls}` \| `null`(**null = 장부 손상** — 옛 "폴더 미지" 의미는 없어졌다 · 장부는 데이터 루트 고정) ③ `options()`·`status()` 에 `collectLast: { date, ok, reason: null\|'SOURCE_DIR_MISSING'\|'EXIT'\|'ERROR'\|'UNFINISHED', text } \| null` — 장후 원천 수집기의 마지막 결과(시작 기록 `state/backtest-collect-run.json` 에서 · GUI 재시작 뒤에도 남는다 · `text` main 원천).
- **§12 추가분**: `coverage().estimate.budget: KrxBudget\|null` = `{limit, reserve, used, available, text}` · `run`·`coverage` 실패 `code` 에 `SOURCE_DIR_MISSING`(지정 폴더가 사라짐 · 자식 미기동) · 채널 +2(`pick-source-dir`·`reset-source-dir` → 11개).
- 채널은 9개다(스펙 §7 DU-2 ① 의 8종 + `status`) — 진행 표시(R5-2 "경과 시간 + 마지막 줄")를 위한 폴링 채널 1개를 더했다.

## 11. 메모리 (2026-11-12 사용자 판정 — *"4GB 로 묶지 말고 여유 메모리를 보고 정한다 + 실행 중 바닥나면 자동 중단"*)

원천 = `gui/main/backtest.ts` 의 `MEM`·`MIN_NODE_MAJOR`·`planMemory`·`pickRunner`·`memoryInfo` 1벌. ⛔ 시각·데몬 상태로 막지 않는다(Q2 유지) — `LOW_MEMORY` 는 확인이지 차단이 아니다. 게이트 `G-DU11`.

| 규칙 | 결정 |
|---|---|
| M-1 실행기 | `--single` 러너는 PATH 의 **일반 Node**(`spawnSync('node', ['-p', …execPath·버전])` · 셸 없음 · 5초 · GUI 세션 1회 캐시 — Windows 는 libuv 가 `node.exe` 를 찾는다)가 **절대경로 + 메이저 ≥ 20** 이면 그 경로로 띄운다. 탐색 실패·버전 미달 = Electron 내장 Node(`process.execPath` + `ELECTRON_RUN_AS_NODE` · 힙 4,096MB)로 폴백하고 `memory.runner = 'electron'`·문구에 그 사실. 최소 20 = Electron 33 내장 Node(20.18)와 같은 줄(리포에 `engines` 선언 없음 — 러너가 검증된 가장 낮은 런타임). 인자·env 는 실행기와 무관하게 **한 벌**(자격 빈 값 · env 파일 인자 없음 · G-DU3·G-DU11). `--coverage`·재수집 자식은 그대로(Electron 내장) |
| M-2 상한 | `--max-old-space-size` = clamp(여유 − **예비 2,048MB**, **하한 2,048MB**, **총 메모리 × 0.75**) · 폴백이면 min(…, **4,096**). 여유 = `os.freemem()` |
| M-3 확인 | 여유 − 예비 < 하한 **또는** 여유 < **필요 추정 6,144MB** 이면 `run` 이 실행하지 않고 `ok:false` + `code:'LOW_MEMORY'` + `memory`(수치) → 렌더러 확인 창("여유 X GB / 필요 약 Y GB — 그래도 실행?") → `force:true` 재호출. 지금 상수에서는 예비 + 하한 = 필요 추정이라 두 조건의 경계가 같다(상수가 갈리면 갈린다 — 게이트가 식을 잰다) |
| M-4 자동 중단 | 실행 중 **2초**마다 `os.freemem()` · **500MB 미만이 연속 3회**(약 6초 · 회복 1회면 0부터)면 기존 취소 경로(`AbortSignal`)로 자식 종료 → `ok:false` + `code:'MEMORY_ABORT'` + 그때 여유. 타이머는 성공·실패·취소·예외 모두 `finally` 의 `clearInterval` + `unref`. 재수집에는 걸지 않는다 |
| M-5 표시 | `options()`·`status()` 에 `memory: { freeMB, totalMB, limitMB, runner, nodeVersion, low, needMB, text }`(`text` = main 원천 문구 *"여유 X GB → 이번 실행 상한 Y GB(일반 Node v / 내장 Node — 상한 4.0GB)"*). 실행 중 `limitMB` = 그 실행에 쓴 값 · 진행 줄에 현재 여유. 렌더러는 `memory` 부재(옛 main)에도 "데이터 없음" 으로 렌더 |
| M-6 기록 | 요약(·`backtest_runs.summary` jsonb · 0037 무변경)에 `runtime: { runner, limitMB(= V8 `heap_size_limit` 실제값), peakRssMB(= `process.resourceUsage().maxRSS` KB ÷ 1024) }` — 필요 추정을 실측으로 고쳐 가는 재료 |
| M-7 문구 | 옛 고정 안내 "약 4~8GB" → `NOTICE_TEXT.DAEMON_MEMORY(memory)` = *"…최대 약 {상한} 쓸 수 있다(지금 여유 {여유})…"* |

**리뷰 권고 반영(2026-11-12):** ① 탐색은 **비동기 `execFile`**(동기 자식 API 0 — main 이벤트 루프·자동 START tick·START IPC 를 막지 않는다 · 등록 시 미리 1회 fire-and-forget) · 확정 전 표시는 내장 Node 임시("일반 Node 확인 중") · **`run` 은 탐색 완료를 기다린 뒤 실행기를 정한다** · 시간 초과는 확정하지 않고(문구 "확인 시간 초과") 다음 `run` 때 한 번 더 탐색(표시 폴링은 재탐색 0) ② `planMemory` 입력이 유한수가 아니면 `{ limitMB: 4096, low: true }`(확인 창).

**상수 근거:** 예비 2GB = 데몬(수백 MB)·GUI·OS 몫. 하한 2GB = 클라우드 3년 `--single` 최대 RSS 1.6GB(힙은 그보다 작다). 총 × 75% = 여유가 넉넉해도 PC 를 통째로 쓰지 않는다. 필요 추정 4GB = 클라우드 10년 실행 최대 RSS 4.0GB(U-1). 바닥 500MB × 연속 3회 × 2초 = 스왑 직전에 끊되 순간 요동에는 반응하지 않는다.

**실측 (☁ Linux · 2026-11-12):** ⓐ GUI 경로와 같은 인자·env(`runnerArgs`·`runnerEnv`·`memoryInfo`)로 시드 state 3년(2024-01-02~2026-11-02) `--single` → 여유 15.1GB · 총 15.7GB → 상한 12,064MB(총 × 75% 쪽) · 일반 Node 22.22.0 → exit 0 · `BT_RESULT` · 요약 `runtime = {"runner":"node","limitMB":12112,"peakRssMB":1625}` — **일반 Node 에서 인자가 실제로 먹는다**(Electron 내장은 4,096 고정 — U-1). ⚠️ 이 실행 뒤 세션 환경이 초기화돼 원천(`cache/l-backtest/`)이 사라졌다 — 재적용한 최종 코드로는 전체 실행을 다시 못 쟀고(같은 변경 내용), ⓑ 최종 코드의 `runnerArgs` 첫 인자로 일반 Node 를 띄워 `heap_size_limit` 이 인자를 따르는 것만 다시 확인했다.

**🖥 PC 실측 필요:** ① Windows `os.freemem()` 이 작업 관리자 "사용 가능" 과 맞는가 ② `node.exe` 탐색 — 설치본 GUI 의 PATH 에서 일반 Node 를 찾는가(시작 메뉴로 띄운 GUI 의 PATH 는 셸과 다를 수 있다 · 못 찾으면 내장 4GB 폴백이 정상 동작) ③ Windows `peakRssMB` 가 작업 관리자 최대 작업 집합과 맞는가 ④ L1 포함 실행의 `peakRssMB`(U-2) — 필요 추정 4,096 을 고칠 근거 ⑤ 최종 코드로 `--single` 1회(요약 `runtime` 확인).
**🖥 PC 실측 결과 (company_pc · 2026-11-13 · 사용자):** 일반 Node 20.19.6 탐색 ✅ · 여유 16.7GB → 상한 14.7GB 표시 ✅ · L1 포함 운영 조합 · 2024-01-02 ~ 2026-11-06 · 1억 실행의 `runtime` = 최대 RSS **5.7GB** · 상한 14.3GB · 일반 Node → **필요 추정 4,096 → 6,144MB 로 올렸다**(옛 값은 L1 없는 시드 실행 4.0GB). ⚠️ 내장 Node 폴백(상한 4GB)에서는 L1 포함 실행이 메모리 부족으로 끝날 수 있다 — 이제 폴백이면 항상 실행 전 확인이 뜬다. · "KRX 에서 받기" 실수집 ✅(1일 삭제 → 1건 받기 · 장부 0→1 · 남은 몫 9,195→9,194) · 두 PC 누적 표(다른 PC 표시) ✅ · 끌어서 순서·폴더 지정·결과 줄 클릭 ✅.

## 12. 원천 폴더 지정 · KRX 가용분 (2026-11-13 사용자 요청 · 구현 완료 · 리뷰 전)

### 12-A 원천 폴더 지정 (설치본 대비 — 코드 루트가 `resources/` 라 리포 `backtest-data/` 를 못 본다)
1. 탭 "원천과 저장소" 의 원천 폴더 줄: 경로 · 출처 `(지정 / .env / 기본값)` · [폴더 변경] · [기본값으로](지정일 때만) · 안내 1줄 *"원천은 이 PC 에서만 관리한다(KRX 약관) — 클라우드 동기화 폴더(OneDrive 등)·공유 폴더는 고르지 않는다."*(차단 아님 · 문구 `SOURCE_NOTICE` main 원천).
2. **우선순위: GUI 지정 > `.env` `BACKTEST_DATA_DIR` > 기본값**(기본값 = 러너 `bt-paths.mjs` 가 정한다 · 그때는 env 를 넣지 않는다). 원천 1벌 = `gui/main/backtestSourceDir.ts::resolveSourceDir`·`dataDirEnv` — 러너·커버리지·KRX 받기 자식(`backtest.ts`)과 **장후 수집기**(`backtestCollect.ts`)가 같은 함수로 주입한다. 수집기의 다른 동작·실패 처리·장후 순서 불변(`G-DU5`).
3. **저장 = `<데이터 루트>/backtest-settings.json` `{ sourceDir }`**(설치 폴더 밖 · tmp→rename). 근거: GUI 설정 저장 관행이 `.env`(사용자 키 파일)·`state/`(엔진 상태 · 미러 대상)뿐이고 둘 다 금지라 GUI 소유 파일을 새로 둔다 — 데이터 루트 바로 아래는 `backtest-results/` 와 같은 자리(NSIS 가 지우지 않는다). 손상·형식 오류 = 지정 없음(추측으로 메우지 않는다).
4. 저장 전 main 이 **절대경로 + 존재하는 디렉터리** 확인(아니면 `BAD_DIR` + 값). 빈 폴더 허용(커버리지 = 전부 누락 → KRX 에서 받기 · 러너 `--coverage` 가 빈 원천에서도 답하도록 고쳤다 — `--single` 의 `NO_SOURCE` 는 그대로).
5. (리뷰 권고 2) 그날 장후 수집기는 GUI 가 사유를 판정해 시작 기록에 `reason:'SOURCE_DIR_MISSING'`·`dir` 을 남기고 `collectLast` 로 싣는다 — 수집기 계약 주석에 "실패해도 exit 0" 의 예외(import 시점 실패 · `collect-status.json` 미작성 · 그날 재시도 없음 · 1분봉은 다음 거래일 4거래일 메우기 범위에서만 회복)를 명시했다.
6. 저장된 지정 폴더가 나중에 사라졌으면 **조용히 다른 폴더로 돌리지 않는다** — 출처 문구 *"지정 · 지정 폴더 없음 — 다시 고르거나 기본값으로"* · `coverage`·`run` 은 자식을 띄우지 않고 `ok:false` `SOURCE_DIR_MISSING`. 장후 수집기는 그 경로를 그대로 주입한다(러너 `bt-paths` 가 던지고 수집기는 exit≠0 로 끝난다 — 다른 폴더에 쌓이는 것보다 낫다).
7. **실행·KRX 받기·장후 수집 중 변경 = `BUSY` 거부**(대화상자가 떠 있는 동안 시작된 실행도 다시 본다).

### 12-B KRX 재수집 한도에서 운영 호출분 제외 (*"기존 하루에 호출하는 건수는 제외하고"*)
**같은 `KRX_API_KEY` 호출자 실측 (코드 · 2026-11-13):**

| 호출자 | 시점 | 하루 최악 | 근거 · 처리 |
|---|---|---|---|
| `leader-l1.mjs`(DN-8) | 매 거래일 장후 패스 1.5단계 | **700** | 없는 날만 받는다 · 평소 2~4건 · 최초·공백 백필 316거래일 × 2시장 = 632 + 재시도 → 실행당 상한 `MAX_CALLS = 700`. 매매 경로 → **예약 상수** |
| `sector-map.mjs`(DK-2) | 매 거래일 아침(`sectorDaily.ts`) · 10분 간격 재시도 | **24** | 시도당 2건(종목·지수) × 시도 상한 12. 매매 경로 밖이지만 GUI 계수 경로가 없다 → **예약 상수** |
| `core-monthly.mjs`(DN-3) | 장후 패스 3단계 · 발동일(월 1~5번째 거래일)만 | **1** | 시총 1건(재시도 없음) → **예약 상수** |
| `collect-backtest-data.mjs`(장후 수집기 · GUI 가 띄움) | 매 거래일 15:50~ 1회 | **80** | 최근 10거래일 × 4서비스 × (1 + 재시도 1) · 평소 4~8. **실제 건수가 장부에 실린다**(`fetchOne` 이 센다 · 수집기 코드 무수정) + 오늘 아직 안 돌았으면(시작 기록 `state/backtest-collect-run.json` 날짜 ≠ 오늘) 80 을 예약 |
| `l-backtest.mjs --fetch`(탭 재수집) | 버튼 | 가용분 | 장부 |
| `settle-day`·`premarket` 1·2단계·`build-plan` | — | **0** | KRX 호출 없음(grep 0 · 거래량 풀은 KIS 스냅샷) |
| `scripts/analysis/*-probe.mjs` | 수동 개발 도구 | — | 예약하지 않는다(사람이 직접 돌릴 때만) |

1. **가용분 = 10,000 − 운영 예약 − 오늘 장부.** 운영 예약 = `KRX_OPS_RESERVE`(leaderL1 700 · sectorMap 24 · coreMonthly 1 = **725**) + 수집기 미실행 시 `COLLECT_KRX_RESERVE` **80**. 원천 1벌 = `gui/main/backtest.ts::krxBudget`. ⛔ `engine/krx.mjs`·매매 경로 스크립트에 계수기 금지(무수정 · `G-DU12` 가 grep).
   - **L1 최초 백필 632(상한 700)를 넣은 근거:** 빼면 그 드문 날 재수집이 키 한도를 먼저 써서 L1 원천 수집이 KRX 거부로 끊기고 **그 주 판정이 생략**된다(매매 영향). 넣는 대가는 재수집이 하루 최대 700건 덜 받는 것뿐이고, 가용분(최대 9,275)은 옛 고정 상한 8,000 보다 여전히 크다.
2. **1클릭 몫 = min(2,000, 가용분)**(작업 건수 `--max`) · 가용분 ≤ 0 이면 `DAILY_CAP` + 사유(문구에 네 수치). 자식에는 `--ledger-cap = 10,000 − 예약` — 재시도 포함 호출마다 장부를 보고 **닿는 그 자리에서 멈춘다**(`stopped:'daily-cap'` · 재시도도 보내지 않는다). 상한 판정은 시작 장부 + 실행 내 계수(메모리)라 장부 쓰기 실패로 풀리지 않는다.
3. 확인 창·장부 줄 문구 = `krxBudget().text` *"KRX 하루 한도 10,000 · 운영 예약 805 · 오늘 재수집 12 · 남은 몫 9,183"*(main 원천). "오늘 재수집" 은 장부 값이라 **장후 수집기 실제 호출을 포함**한다.
4. 장후 수집기가 장부에 실리면서 수집기의 KRX 쓰기가 실패해도 경고 1줄뿐(수집기 "실패해도 exit 0" 계약 유지).
5. **(리뷰 차단 반영) 장부 위치 = 데이터 루트 고정 `cache/krx-fetch-ledger.json`**(쓰기 `l-backtest.mjs::LEDGER_PATH = cachePath(…)` · GUI 판독 `backtest.ts::ledgerPath(roots.data)`). 근거: 한도는 인증키 단위인데 장부가 원천 폴더(`BT_DIR`)마다 있으면 12-A 로 폴더를 바꾸는 순간 오늘 장부가 0 부터 다시 열려 합계가 한도를 넘는다(그날 장후 `leader-l1`·`core-monthly` 거부 = 매매 영향). 재수집 자식·수집기는 이미 `STOCK_ROOT` 를 받는다 · CLI 단독(`STOCK_ROOT` 없음)은 `engine/paths` 기본 데이터 루트(= 리포) 규약.
   - **이행:** 새 위치가 **부재**일 때만 옛 위치(`<현재 원천 폴더>/krx-fetch-ledger.json`)의 오늘 값을 이어받는다(쓰는 쪽은 자기 `BT_DIR` · GUI 는 마지막 커버리지 폴더). 근거: 과대 집계 쪽이 안전하다 — 대가는 그날 재수집 몫이 줄어드는 것뿐이고, 버리면 배포 당일 이미 쓴 몫만큼 한도를 넘을 수 있다. 다른 옛 폴더의 장부는 보지 않는다(배포 당일 하루만의 한계).
   - **손상(권고 1):** 파싱 불가·형식 위반은 0 으로 접지 않는다 — 파일이 **오늘**(KST mtime) 쓰였으면 몫 미지 → GUI `ledgerOk:false`·가용 0 → `DAILY_CAP`(문구 *"KRX 호출 장부 판독 실패 … 받지 않는다"*) · 쓰는 쪽은 `backfill` 이 호출 0 으로 `daily-cap` 종료, 수집기 계수(`countCall`)는 손상 파일을 덮지 않는다(미지 세탁 금지). 어제 이전에 쓰인 손상 파일은 지난 장부라 0(다음 날 자동 회복). **부재 = 0**(오늘 첫 호출).
6. ⚠️ **두 PC 가 같은 `KRX_API_KEY` 를 쓰면 예약·장부가 PC 마다 따로라 합산 초과가 가능하다** — 옛 고정 상한(8,000) 때부터의 구조 · **사용자 수용(2026-11-13 — *"그대로 둬"*) · 같은 날 두 PC 에서 재수집하면 합산 초과 가능**.

### 12-C 국면 칸 전략 선택 UI (2026-11-13 사용자 화면 피드백)
- 행 = `[순위]` | `[전략 박스]` — 순위 칸 고정 폭(선택 안 됨 = `-`) · 박스는 칸 폭·같은 높이(2rem · 긴 이름은 말줄임 + `title`) · 선택 순위 순 위 → 미선택 아래.
- 순위 변경 = HTML5 끌어서 놓기(놓일 자리 삽입선 · 새 의존성 0 · 끌기 뒤 click 은 브라우저가 내지 않는다) + 포커스된 박스에서 ↑·↓(안내 1줄 · `aria-describedby`). ▲ 버튼 제거. 순수 함수 `gui/renderer/src/components/backtestOrder.ts::moveKey`·`dropTarget`(`G-DU13`).
- 값 구조 불변 — `mapping[cell]` 은 여전히 순서 있는 키 배열(`run` 입력 무변경). GUI 렌더러에는 `useDragScroll` 이 없다(웹 전용) — 목록에 `data-no-drag-scroll` 만 달아 둔다.

**🖥 PC 실측으로 남긴 것:** ⓪ (12-C) Electron 에서 끌어서 놓기·삽입선·↑↓·3테마 가독 ① Windows 폴더 선택 대화상자(새 폴더 만들기 포함)·설치본에서 원천 폴더 지정 후 커버리지·실행 ② 지정 폴더에서 장후 수집기가 같은 폴더에 쌓는지(다음 거래일 장후 로그 · `krx-fetch-ledger.json` 증가) ③ 3테마에서 원천 폴더 줄 버튼 배치.

## 구현 중 발견 (DU-1·DU-2 · 2026-11-12)

1. **R5-1 ③ 을 "최근 10거래일" 로 좁혔다(스펙 원안과 다름).** 원안 = "달력 휴장일 표가 덮는 연도의 거래일인데 `raw/KOSPI` `[]` = 결측". 실측: 원천 `raw/KOSPI-20260603.json`·`20260717.json` 이 `[]`(KRX 0행 = 실제 휴장 — 2026-06-03 제9회 지방선거 · 2026-07-17 제헌절)인데 **`engine/calendar.mjs` 의 `HOLIDAYS` 에 두 날이 없다** → 원안대로면 두 날이 영구 결측이 되어 2026-06 이후를 포함한 모든 `--single` 이 `BT_MISSING`(다시 받아도 0행)으로 막힌다. 그래서 `emptyIsGap` = 최근 10거래일(R5-3 창 · 미게시 캐시가 생길 수 있는 곳)만. 창 밖의 묵은 미게시 `[]`(장후 수집기가 안 돈 날)는 휴장으로 보인다 — `// ponytail:` 주석에 한계·업그레이드 경로를 남겼다.
   ⚠️ **별건(매매 경로 · 이 스펙 범위 밖)**: 달력에 두 휴장일이 없었다면 그날 자동 START·브리핑이 섰을 것이다(지나간 날이라 지금 영향 없음 · `AW` 는 반대 방향 — 휴장 표시된 날의 개장 — 만 덮는다). 2026년 남은 날·2027 표에 같은 누락(선거일·제헌절)이 없는지 기획자 확인 필요. `engine/calendar.mjs` 는 무변경.
2. **결측 판정 상한 = min(to, 직전 거래일 KST).** 원안 범위는 `[loadFrom, to]` 였으나, 아직 게시되지 않은 날(오늘·미래)을 결측으로 세면 [원천 메우기] 가 받을 수 없는 날 때문에 `BT_MISSING` 이 풀리지 않는다(R5-2 의 수집 상한과 같은 축으로 맞췄다). 그 날들은 `RANGE_END` 가 말한다. 순서: `RANGE_START` → 결측(`BT_MISSING`) → `RANGE_END`.
3. **G-DU3 전제가 러너에는 성립하지 않는다.** `ds-account-run.mjs` 는 `engine/daemon.mjs`(`computeDailyLossLimit`)를 거쳐 `engine/kis/{quote,order,balance,limiter}.mjs` 를 **적재**한다(P4 의 limiter 1줄이 그 증거). 그래서 그래프 0 은 `l-backtest`·`bt-coverage` 에만 걸고, 러너는 ⓐ `engine/kis` 직접 import 0 ⓑ daemon.mjs 에서 판정 함수 1개만 ⓒ spawn 이 `--env-file` 없이 KIS·Supabase·텔레그램·KRX·DART 자격을 **빈 문자열로 덮어** 띄운다(셸에서 내보낸 값의 상속까지 차단)로 잠갔다.
4. **기존 게이트 2건이 이 스펙과 충돌해 허용 목록을 1개씩 늘렸다**(리뷰 판단 대상): ⓐ `G-AU4 ⓔ`("gui/main 쓰기 fetch = daemon_commands 1곳뿐") → `backtestStore.ts` 의 `backtest_runs` POST 를 둘째 예외로(테이블명 단언 포함) ⓑ `G-BB1 ⓙ`("gui/ 에 hostGuard·host_id 0건") → `backtest.ts`·`backtestStore.ts` 만 면제 + 그 두 파일에 `readOrCreateHostId`·`guardRemoteDaemon`·`daemon_heartbeat`·`claim` 0 을 잰다(R8-6 host-id 읽기만).
5. **`--summary-out` 은 만들지 않았다**(§2 변경 대상에는 있으나 R4-1 이 "러너가 `DATA_ROOT` 로 정함" · 테스트는 `STOCK_ROOT` 로 데이터 루트를 돌린다 · GUI 가 넘길 이유 0). 필요하면 `summaryDir()` 검사를 그대로 거쳐 더한다.
6. **요약에 `days`·`trades:stat`(전체 거래 통계) 를 더했다** — R4-3 목록에는 없지만 R8 의 `cons_trades`·목록 표의 "거래(보수)" 가 이 값을 쓴다(수치만 · 티커 0).
7. **G-DU2 의 `/\b\d{6}\b/` 는 실제 요약에서 오탐한다** — `pnlKRW: 943810.32…` 같은 수치의 정수부가 맞는다(소수점이 단어 경계). 게이트는 티커 모양 = **따옴표 친 6자리 문자열**(`/"\d{6}"/`)로 잰다.
8. **장부 쓰기는 백필(`backfill`)만 센다** — 장후 수집기(`collect-backtest-data.mjs`)는 `fetchOne` 을 직접 불러 장부에 안 잡힌다(그쪽은 자기 상한 2,000·`COLLECTING` 배제로 겹치지 않는다). 수집기까지 세려면 `fetchOne` 래퍼를 옮기는 별건.
9. **`process.exit` 앞 마커는 `writeSync(1, …)`** — Windows 파이프에서 `console.log` 가 비동기라 마커가 잘리거나 앞뒤가 바뀔 수 있다. GUI 는 "마지막 줄" 이 아니라 **마지막 마커 줄**을 찾는다(`lastMarker`).
10. **원천 메우기의 `--max` = 작업 건수**(raw 자식 2,000 · ext 자식 = 2,000 − raw 실제 호출 수). 재시도가 호출을 늘리므로 1클릭 호출 합계는 최악 약 4,000 이 될 수 있다(하루 장부 8,000 이 최종 상한).
11. **(리뷰 지적) 달력에 없는 임시공휴일이 최근 10거래일 안에 있으면** 그 날 `raw/KOSPI` `[]` 가 ③ 으로 결측이 되어, 그 날을 포함한 기간의 `--single` 이 최대 10거래일 동안 `BT_MISSING` 이다(KRX 에서 받아도 0행 · 창을 벗어나면 풀린다). 분석 전용이라 매매 영향 0 · 원인은 달력 누락(1번의 별건).
12. **(리뷰 권고 반영)** `backtest.ts` ↔ `backtestCollect.ts` 순환 import 를 `gui/main/analysisBusy.ts`(import 0 · 플래그 2개)로 끊었다 · `index.ts` 는 `backtest` 를 **try 안의 `require`** 로만 연다(모듈 로드 예외도 GUI 기동·START 경로를 막지 않는다 · G-DU5 가 잠근다) · 안내 문구 사본 제거(`daemonNoticeText`) · `BT_COVERAGE` 모양 검증(`isCoverage`) · host-id 경로 ↔ `hostGuard.mjs::hostIdPath` 동치 단언(G-DU10).

---

면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다. 모의투자 성과는 실거래를 보장하지 않는다.
