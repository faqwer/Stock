# 스펙: 웹 섹터 탭 + 하루 3장 지도 (후보 `DI`)

> ⚠️ **`DK` 가 원천·시각을 교체했다(2026-11-03)** — 섹터 지도는 KRX 전 거래일 지도 하루 1장이다([DK 스펙](WORK-2026-11-03-dk-krx-sector-map.md) §4 · §8.2 게이트 개정표). 이 문서의 KIS 산출 규칙(장후 `runSectorMap`·장중 `runSectorMapIntraday`)은 기록이다.
> 상태: **✅ 판정 완료 2026-11-01(§3 Q1~Q3·Q5~Q9 전부 권고 ⓐ · 사용자 *"권고대로"* · Q4 해소) · ✅ DI-1 구현·리뷰(차단 0)·커밋 · ✅ DI-2 구현·리뷰(차단 0 · 권고 5 반영)·커밋(2026-11-02 · 마이그레이션 `0035` · 두 PC 같은 날 배포) · ✅ DI-3 구현·리뷰(차단 1 반영 — 자정 오발화)·커밋(2026-11-02 · H4/G-BG7 = 허용 2파일 · 사용자 "권고대로") · ✅ DI-4 구현·리뷰(차단 0 · 권고 5 반영)·커밋(2026-11-02) · ⏳ **실물 확인(§9 · 실측 대장 ② `DI`) — 통과하면 아카이브**
> 계기: 사용자 지시 *"web 에서도 섹터 탭 추가"*(2026-10-30) + 확장 *"하루 3장 지도"*(2026-10-30) · 착수 지시 *"승인 · 스펙 작성해"*(2026-11-01) · 2회차 판정 *"13:00 장중 지도를 장 마감 직후 · 데몬 종료 직전 지도로 교체"*(2026-11-01)
> 입력 정본: 백로그 [`DI`](WORK-NEXT-backlog.md) 절(데이터 경로 판정 ⓓ · 1·2차 실측 · 원인 확인 · 부수 관측) · 형식 선례: [`DH` 스펙](WORK-2026-10-30-sector-heatmap.md)
> 실측 프로브: `scripts/analysis/market-cap-probe.mjs`(기각 근거) · `scripts/analysis/multprice-probe.mjs`(채택 근거)
> ⚠️ **표시 전용이다.** 매매 판정 축(리스크·계획·게이트·주문)은 이 데이터를 0줄 읽는다(`DG` 가 섹터 신호를 근거 없음으로 판정 · `DH` 불변식 1 승계).

---

## 목적

GUI 섹터 탭(`DH`)을 **하루 3장**(장 초반 · 장 마감 직후 · 장후 종가)으로 갱신하고, 같은 화면을 **웹(`frontend/`)에 탭으로** 둔다.

---

## §0. 사용자 결정 (재추론 금지)

| # | 결정 | 일자 |
|---|------|------|
| U1 | **제0원칙 승인** — 장중 KIS **+~10건/일**(2장 × 멀티종목 시세 4회 + 업종 띠 2회). ⛔ 이 승인은 이 건수에 한한다 — 호출 수를 늘리는 변경(세션 확인 추가·재시도·장 수 추가)은 별도 승인 | 2026-11-01 *"승인 · 스펙 작성해"* |
| U2 | 웹 전파 경로 = **ⓓ 데몬의 "변경 시 재발행"** — `state/sector-map.json` 키가 바뀔 때만 미러 push(mtime 먼저 · 2단계 완료에 묶지 않음) | 2026-10-30 |
| U3 | **하루 3장(2회차)** — ① 장 초반(2단계 자동 슬롯 뒤) ② **장 마감 직후**(15:30 정규장 마감 뒤 ~ 15:40 데몬 종료 전 · 권고 15:31 시작 · 15:37 상한) ③ 장후 15:50 D봉 지도(**현행 그대로** · `closeOf`). **13:00 지도·13:00 GUI 타이머는 없다**(1회차안 폐기) | 2026-11-01 |
| U4 | 장중 시세 원천 = **관심종목(멀티종목) 시세** `FHKST11300006` · 시가총액 순위 `FHPST01740000` **기각**(1회 30행 고정 · KOSPI100 30/99) | 2026-11-01 (2차 실측 통과) |
| U5 | ⛔ 두 장중 API 를 **장후 지도(③) 원천으로 쓰지 않는다** — 장후·주말 "현재가" 가 공식 종가와 다르다(005930 220500 vs 종가 224000) | 2026-11-01 (부수 관측) |
| U6 | ⛔ **② 의 값을 "종가" 라 부르지 않는다** — `BR-2` 에서 15:30:0x 관측값이 D봉 종가와 2/2 달랐다(`engine/daemon.mjs::CLOSING_PASS_START_HHMM` 주석). 라벨 = **"장 마감 직후(15:3x 관측)"** · 공식 종가 지도는 ③ 이 맡고 GUI 는 15:50 에 ③ 으로 교체된다 | 2026-11-01 |
| U7 | 화면 = GUI `DH` 섹터 탭과 같은 구성 + 웹 모바일 축 · 순수 함수 두 사본 + 같은 케이스 잠금(`candleGeometry` 선례) | 2026-10-30 |

---

## §1. 실측·코드로 확정된 사실 (재추론 금지)

### 1.1 장중 시세 — `FHKST11300006` (`intstock-multprice`)

- 경로 `/uapi/domestic-stock/v1/quotations/intstock-multprice` · 파라미터 `FID_COND_MRKT_DIV_CODE_n`=`J` · `FID_INPUT_ISCD_n` (n = 1..30) · 연속조회 없음(`tr_cont=""`) · 모의 TR 분기 없음.
- 2026-11-01 모의 VTS: 4회(30·30·30·9) 전부 HTTP 200 · **응답 99/99 · 요청 순서 = 응답 순서**(`inter_shrn_iscd` 로 대조) · 29필드 실재 · 응답 21~232ms.
- 쓰는 필드: `inter_shrn_iscd`(티커) · `inter2_prpr`(현재가) · `inter2_prdy_clpr`(전일 종가 — D봉 직전 종가와 일치 관측) · `inter2_oprc`(시가 — `quoteIsLive` 판별자).
- **시가총액·상장주수 필드 없음** → 칸 크기 = 마스터 상장주수(`sharesK` × 1000) × 현재가.
- ⚠️ **ⓔ 장중 실시간 여부는 미측정**(일요일 실측) → §9 실물 확인 1번.

### 1.2 기존 자산 재사용

- 마스터 판독·분류·상장주수: `scripts/sector-map.mjs::parseSectorMaster`(R0-2 통과 · 천주).
- 업종 띠: `fetchBandRows` + `normalizeBand`(`FHPUP02140000` · 날짜 인자 없음 = 호출 시점 값).
- `quoteIsLive(q) = q?.open > 0` — 소유자 `scripts/build-plan.mjs:132` 1벌.
- 세션 경계: `engine/calendar.mjs::sessionPhaseByClock`(경계 리터럴의 **유일한** 소유자 · 15:20~15:30 `POST_AUCTION` · 15:30~ `CLOSED`) · `marketPhase`(거래일 축 포함) · `isRegularSession`.
- 데몬 종료 시각: `engine/daemon.mjs::DAEMON_END_HHMM = 1540`(export · 메인 루프 종료와 종가 패스가 같은 값을 본다).
- KIS 임대: `engine/kis/limiter.mjs` — guest 는 env `KIS_LIMITER_ROLE=guest`(모듈 로드 시점에 읽음) · 데몬 가동 중이면 3칸 중 1칸 · **데몬 미가동이면 기존 버킷 그대로** · 임대 파일은 데몬 유무와 무관하게 첫 `acquire()` 에서 씀 → 실행 중 데몬이 떠도 그 데몬이 임대를 보고 공유로 들어간다 · ⚠️ **다른 살아 있는 guest 의 신선한 임대가 있으면 나중에 온 guest 가 던진다**(§6 H6 상호 배제의 근거).
- GUI 달력: `gui/main/schedule.ts::loadCalendar` 가 `isTradingDay`·`kstParts`·**`sessionPhaseByClock`** 을 이미 GUI 에 싣는다(`ProbeCalendarApi`) · `dueTrigger`(분 정확 일치 · 소급 없음).
- 데몬 tick 은 `CLOSED`(15:30~) 에서도 `markPlanAndRegime` 줄(`daemon.mjs:825`)에 도달한다(`HOLIDAY`·`PRE_MARKET` 만 조기 반환 · `:793-794`).
- **데몬 종료 경로(`daemon.mjs:2642-2663`):** 원격 STOP(`shutdownRequested`)과 15:40(`DAEMON_END_HHMM`) **두 `break` 가 같은 줄** `await stopMirror({ mode, running: false })` 로 모인다. `stopMirror` 는 마지막 드레인 1회(`drainOnce`)를 돌리고 실패를 삼킨다. `SIGINT`·`SIGTERM` 핸들러(`:273-278`)는 미러 없이 즉시 `process.exit` 한다.
- 데몬 부팅이 `exec_sql` 로 `supabase/migrations/` 미적용분을 자동 적용한다 → **마이그레이션은 멱등이어야 한다.** 현재 최대 `0034`.

---

## §2. 변경 대상

| 파일 | 변경 | 담당 |
|------|------|------|
| `scripts/sector-map.mjs` | 장중 실행 `runSectorMapIntraday({ phase })` + CLI `--intraday EARLY\|JUST_CLOSED` 추가 · 장후 `runSectorMap()` 산출에 `phase: 'CLOSE'` 1필드 추가(그 밖 동작 불변) | trading-engineer |
| `state/sector-map.json` | **스키마 `1` 유지 · 필드 추가만**(`phase`·`priceAt` · `closeReason` 값 `NOT_LIVE` 추가) → **마이그레이션 불필요**(부재 `phase` = `CLOSE` 로 읽는다) | trading-engineer |
| `supabase/migrations/00NN_sector_map.sql` | **신규** · NN = **커밋 시점 최대+1**(지금이면 `0035` · ⛔ 예약 때문에 건너뛰지 마라) | trading-engineer |
| `engine/mirror/map.mjs` | `sectorMapRow(doc, schemaVersion)` 신규 | trading-engineer |
| `engine/mirror/index.mjs` | `markSectorMap(doc)` 신규 + 드레인 **맨 끝** 블록 1개 | trading-engineer |
| `engine/daemon.mjs` | `markSectorMapIfChanged()` 신규 · 호출 **4곳**(부팅 · tick · `CB` 늦은 활성 · **루프 종료 뒤 `stopMirror` 직전**) · `CB` 메모 리셋에 2개 추가 | trading-engineer |
| `gui/main/sectorIntraday.ts` | **신규.** 장중 2장 자동 트리거(자체 20초 폴링 · spawn) | trading-engineer |
| `gui/main/premarket.ts` | ① 2단계 슬롯 소비·실행 중 판독 getter 노출(읽기 전용) ② `runPremarket` 첫 `busy` 가드에 *"섹터 장중 실행 중"* 추가(H6) | trading-engineer |
| `gui/main/index.ts` | `registerSectorIntraday(roots)` 1줄 | trading-engineer |
| `gui/renderer/src/shared/lib/sectorHeatmap.ts` · `SectorHeatmap.tsx` | 기준 줄 시점 표시(W1) · `NOT_LIVE` 툴팁 문구 | dashboard-designer |
| `frontend/src/lib/treemap.ts` · `frontend/src/lib/sectorHeatmap.ts` | **신규 사본**(GUI 와 같은 함수·시그니처) | dashboard-designer |
| `frontend/src/hooks/useSectorMap.ts` | **신규** 60초 폴링(탭 안에서만) | dashboard-designer |
| `frontend/src/components/SectorHeatmap.tsx` + `.module.css` | **신규**(GUI 구성 + 모바일 축) | dashboard-designer |
| `frontend/src/routes/Main.tsx` | `tabs` 에 `{ key: 'sector', label: '섹터' }` — `radar` 바로 뒤 | dashboard-designer |
| `frontend/src/lib/types.ts` | `SectorMap` 타입 | dashboard-designer |
| `scripts/test-gate.mjs` (+ `scripts/test-sector-heatmap-parity.mjs`) | §8.1 게이트 · `G-DH1`·`G-DH5` 개정 | 각 단계 담당 |
| `docs/ARCHITECTURE.md` | §4.10 필드 추가·쓰기 주체 2곳 · §5.2 표에 `FHKST11300006` 1행 · §2.2 KIS 장중 건수 1줄 | trading-engineer |
| `docs/SystemDesign.md` | 웹 데이터 모델 표에 `sector_map` 1행(폴링 · Realtime 없음) | trading-engineer |
| `docs/WORK-2026-10-30-sector-heatmap.md` | §6 불변식 1·3 에 *"`DI` 가 개정 — 본 스펙 §7"* 각주 1줄씩(본문 삭제 금지 · DH 는 실물 확인 대기 중인 살아 있는 스펙) | trading-engineer |

⛔ **만들지 않는 것:** 13:00 지도·타이머 · 텔레그램 알림(0건) · 설정 플래그·환경변수(장 수·시각) · 시점별 이력 파일 · 장중 세션 확인 KIS 호출(U1 밖) · KIS 재시도 · 웹의 KIS 경로 · Realtime 구독 · `sector-map.dryrun.json` · 차트 라이브러리 의존성 · 웹 전용 화면 요소(GUI ⊇ 웹) · 시그널 핸들러(`SIGINT`·`SIGTERM`) 경로의 지도 push(Q9).

---

## §3. 판정 질문 (사용자 판정 · 권고안)

| Q | 질문 | 권고 | 근거 |
|---|------|------|------|
| **Q1** | 데몬 미가동 시 장중 실행 주체 | **ⓐ 데몬 유무와 무관하게 항상 guest 로 spawn**(① ② 같은 슬롯) — 데몬 가동 여부로 거부하지 않는다 | guest 는 데몬이 없으면 기존 버킷 그대로 돌고, 실행 중 데몬이 뜨면 임대를 보고 공유로 들어간다(§1.2). *"`runningDaemonPid` 면 거부"* 규약은 장중(데몬 가동이 정상)에 쓸 수 없다. ⚠️ 데몬이 없는 날의 ② 는 파일만 생기고 웹에는 다음 부팅 때 오른다(곧 ① 이 덮는다 · 수용) |
| **Q2** | ① 의 발화 방식 | **ⓐ "2단계 자동 슬롯이 소비된 뒤 + 브리핑이 돌고 있지 않은 첫 폴링"(결과 무관 · 상한 = 2단계 시각 + 브리핑 소요 상한 × guest 배수 = 09:33 파생)** · GUI 를 09:03 이후 켠 날은 ① 없음(소급 없음) | 별도 시각은 **2단계보다 먼저 임대를 잡을 수 있다** — 그러면 2단계 guest 가 던져 **그날 신규 진입 0**(§1.2 ⚠️). 2단계 완료 콜백(`tickPremarketTrigger` 수정)은 `already-done`·`blocked` 조기 반환을 놓치고 `G-AH7` 이 잠근 함수를 건드린다 |
| **Q3** | 지도 파일 — 시점별 분리 vs 한 파일 덮어쓰기 | **ⓐ 한 파일 덮어쓰기 + `phase` 필드 · `schema: 1` 유지**(필드 추가만) | GUI·웹 모두 "최신 1장" 을 보이고 시점은 라벨이 말한다. `schema` 를 올리면 **옛 GUI 의 `sectorMap.ts` 가 `schema !== 1` → `null`** 로 지도를 지운다(설치본·리포 배포 시차). 3장 전환 UI 는 요청에 없다(YAGNI) |
| ~~**Q4**~~ | ~~장후 지도가 웹에 거의 안 보인다~~ | ✅ **해소(2회차 · 2026-11-01)** | ② 가 **데몬이 살아 있는 동안** 생기고, 종료 직전 확인(§5 E3 ④)이 마지막으로 올린다 → **웹의 저녁 화면 = ② 지도**(라벨 `장 마감 직후 15:3x 관측`). ③ 은 다음 날 08:55 데몬 첫 push 로 웹에 오르고 약 10분 뒤 ① 이 덮는다 — **수용**. GUI 는 로컬 파일이라 15:50 부터 ③ 이 보인다 |
| **Q5** | 수동 브리핑 버튼과 섹터 장중 실행이 겹칠 때 | **ⓐ 섹터 실행 중에는 `runPremarket` 이 기존 `busy` · 섹터 ① 은 브리핑 실행 중이면 지연(상한 안)** | 두 guest 가 겹치면 **나중 쪽이 던진다** — 섹터가 먼저면 장중 수동 2단계가 실패한다. 섹터 1회 소요는 데몬 공유 시 약 20~40초. ② 는 장중 편성 마감(14:00) 뒤라 수동 브리핑이 게이트에서 이미 막혀 겹치지 않는다. 새 게이트 코드 0(`AH` 순서 불변) |
| **Q6** | 웹 테이블 형태 | **ⓐ 단일 행 jsonb**(`id = 1` 고정 · `doc jsonb` · `updated_at`) | 화면은 문서 1장을 통째로 읽는다. 행 단위(종목 99행)는 삭제·부분 실패 정합을 새로 설계해야 한다(`BT` 유형 위험) |
| **Q7** | 모바일에서 작은 종목 칸 정보 | **ⓐ v1 수용** — 큰 칸은 이름·등락률이 보이고 작은 칸은 터치로 정보를 볼 수 없다 | 웹에만 정보 패널을 두면 *GUI ⊇ 웹* 위반 → 두 화면 공통 후속 후보로 |
| **Q8** | 달력에 없는 임시공휴일의 동결 시세 | **ⓐ 수용** — 그날 ①② 는 직전 거래일 값이 그 라벨로 보일 수 있다 | 막으려면 `confirmSessionToday` × 2 = **+2건/일**로 U1 밖. 표시 전용 · 드문 날 |
| **Q9 (신규)** | 종료 직전 지도 확인을 **원격 STOP 종료 경로**에도 둘 것인가 | **ⓐ 둔다 — 루프 뒤 `stopMirror` 직전 1곳에 넣어 15:40 경로와 원격 STOP 경로가 같은 줄을 지나게 한다**(추가 코드 0 · 분기 없음). `SIGINT`·`SIGTERM`(즉시 `process.exit`) 경로는 **넣지 않는다** | 두 `break` 가 이미 같은 `stopMirror` 줄로 모인다(§1.2) — 경로별로 나누면 오히려 코드가 는다. 시그널 경로에 드레인을 넣는 것은 종료 의미를 바꾸는 별도 판단(종료 지연·hang 위험)이라 표시 기능이 끌고 들어올 일이 아니다. 대가: 15:31~15:40 사이 시그널로 끝난 날은 ② 가 다음 부팅 때 오른다 |

> ✅ **사용자 판정 2026-11-01: Q1~Q3·Q5~Q9 전부 권고 ⓐ("권고대로").** 열린 질문 0 — §4~§6 규칙 그대로 착수한다.

---

## §4. 규칙 — 장중 산출 (`scripts/sector-map.mjs::runSectorMapIntraday`)

### A. 실행 조건 (앞에서 멈추면 KIS 0건 · 파일 무접촉)

A1. 인자 `phase` ∈ {`EARLY`, `JUST_CLOSED`} — 아니면 exit 1(KIS 0). **스크립트는 시각으로 시점을 고르지 않는다** — 시점은 호출자(GUI 슬롯)가 넘기고, 스크립트는 그 시점이 지금 허용되는지만 잰다(A2).
A2. **시점별 허용 구간**(`now` 주입):
   - `EARLY` — `isRegularSession(now)` 참.
   - `JUST_CLOSED` — `marketPhase(now) === 'CLOSED'` **그리고** KST `hh*100+mm < DAEMON_END_HHMM`(`engine/daemon.mjs` 에서 import · ⛔ `1540` 사본 금지 · 구현자는 import 부작용 0 을 확인 — `test-gate` 가 이미 같은 모듈을 import 한다). → **15:20~15:30 동시호가(`POST_AUCTION`) 값은 스크립트 단에서도 막힌다** · 15:40 이후(장후 시간외 체결이 섞이는 "현재가" · U5)도 막힌다.
   - 아니면 로그 1줄 + exit 1.
A3. **guest 강제:** `limiterRole() !== 'guest'` 이면 거부(exit 1 · KIS 0). 사유 문구에 수동 실행법(`KIS_LIMITER_ROLE=guest`)을 적는다. ⛔ 스크립트 안에서 env 를 심지 마라(limiter 가 모듈 로드 시 읽어 이미 늦다).
A4. ⛔ **`runningDaemonPid()` 로 거부하지 마라**(Q1) · ⛔ 편성 락(`acquireBuildPlanLock`)을 잡지 마라(계획을 쓰지 않는다 · 잡으면 데몬 기동을 막는다).

### B. 판독 순서 (⛔ 바꾸지 마라 — KIS 는 마스터·크기 확인 뒤)

B1. **마스터:** DH B1 그대로(`parseSectorMaster` · 읽기만 · `MASTER_MISSING` 이면 중단 · `MASTER_OLD`·`TICKER_FORMAT` 경고).
B2. **요청 대상:** `sharesK !== null` 인 행만, 티커 오름차순. `sharesK === null` 은 요청하지 않고 `NO_SIZE` 로 센다. 대상 0 → 중단.
B3. **시세(KIS ⌈n/30⌉회 · 직렬):** 30개씩 나눠 호출마다 `getToken` → `acquire()` → 동기 조립 → `fetch(url, { headers, signal: AbortSignal.timeout(httpTimeoutMs('KIS_QUOTE_TIMEOUT_MS', 5_000)) })`(BG-2 규칙 40 순서). **재시도 없음.**
B4. **묶음 검증 — 하나라도 어기면 그 장 전체를 버린다**(파일 무접촉 · 업종 띠 호출 안 함 · exit 1 · 로그 1줄):
   - 네트워크·타임아웃·HTTP ≠ 200 · `rt_cd !== '0'` · `output` 이 배열이 아님
   - `output.length !== 요청 수`
   - 어떤 `i` 에서든 `output[i].inter_shrn_iscd !== 요청[i]`(순서 = 실측 사실이지만 **계약이 아니다** — 어긋나면 남의 등락률이 칸에 칠해진다)
   - 사유 문자열은 `e.name`·HTTP 상태·`msg1` 앞 100자까지 — ⛔ URL·헤더·앱키·토큰을 싣지 마라.
   - ⛔ 실패한 묶음만 빼고 나머지로 지도를 만들지 마라(직전 지도 유지).
B5. **종목 행(순수 함수 `intradayStockRow(m, q)`):**
   - 숫자 판독은 **엄격**: 값이 `/^-?\d+(\.\d+)?$/` 문자열이 아니면 `null`(⛔ `Number('')`=0 세탁 금지 · ⛔ `|| 0`).
   - `price = inter2_prpr` · `prevClose = inter2_prdy_clpr` · `open = inter2_oprc`.
   - **크기:** `price` 가 유한 양수면 `marketCapKRW = round(sharesK × 1000 × price)`, 아니면 그 종목 **제외**(`NO_SIZE`). ⛔ 크기를 균등·추정·다른 날 값으로 메우지 마라.
   - **색:** `quoteIsLive({ open })` **참** 이고 `prevClose` 가 유한 양수면 `close = price` · `changePct = round2((price − prevClose) / prevClose × 100)` · `closeReason = null`. 아니면 `changePct = null` · `close = null` · `closeReason = 'NOT_LIVE'`(경고 `NOT_LIVE` 건수). ① ② 같은 규칙.
   - `quoteIsLive` 는 `scripts/build-plan.mjs` 에서 **import** — ⛔ `open > 0` 사본 금지(import 부작용이 있으면 기획자로 되돌린다).
   - ⛔ `prdy_ctrt`·`prdy_vrss_sign` 을 쓰지 않는다 — 가격 두 개 산식 한 벌.
   - 이름: 응답 `inter_kor_isnm` → 없으면 마스터 이름.
B6. **전 종목 미라이브면 쓰지 않는다:** `changePct !== null` 이 0종목이면 파일 무접촉 + 업종 띠 호출 안 함(수능일 지연 개장 등).
B7. **업종 띠(KIS 1건 · 마지막):** 기존 `fetchBandRows` + `normalizeBand` 그대로. 장중 실행에는 `BAND_TOO_EARLY`·`BAND_SKIPPED_DAEMON` 을 적용하지 않는다(guest 임대가 그 보호를 대신한다). 실패 → `band: null` + `BAND_FAILED`(지도는 쓴다 · DH B5 와 같다). ⚠️ ② 의 업종 띠도 15:3x 관측값이다(공식 종가 아님 · 같은 라벨 아래 표시).
B8. **업종 이름:** DH B6 그대로.
B9. **쓰기:** 같은 `state/sector-map.json` 에 `writeJSON`(원자적) · `asOfDate` = KST 오늘 · `phase` = 인자 · `priceAt` = 첫 시세 호출 직전 시각(ISO).
B10. **종료 코드:** 썼으면 0, 그 밖은 1. stdout 마지막 줄 `SECTOR_MAP_RESULT {"written":bool,"phase":…,"stocks":n,"live":n,"reason":…}`(GUI 로그용 · 알림 없음).
B11. ⛔ **장중 경로의 사람이 읽는 문자열(로그·결과 줄·경고 메시지)에 "종가" 를 쓰지 마라**(U6) — `JUST_CLOSED` 값을 종가로 오인시키는 문구가 이 축의 실패다.

### C. 장후 산출(③) 변경 — 1필드만

C1. `runSectorMap()` 문서에 `phase: 'CLOSE'` 를 넣는다. `priceAt` 은 넣지 않는다. **그 밖 DH 규칙·생략 조건·KIS 게이팅 전부 불변.** ③ 이 15:50 에 ② 를 덮는 것이 정상이다(공식 종가 지도로 교체).
C2. 운영 사실(정상 · 결함 아님): **16:00 이후 settle-day 재실행·늦게 켠 날은 ③ 의 종목 칸이 전부 회색**(`COLLECTED_LATE` · BR-2 · DH Q4 수용) — 그날 ② 를 덮는다. 업종 띠는 장후 값.

### D. 스키마 (`schema: 1` · 추가분만 · 나머지는 DH §4 C)

```jsonc
{
  "schema": 1,
  "phase": "JUST_CLOSED",                 // 'EARLY' | 'JUST_CLOSED' | 'CLOSE' · 부재 = 'CLOSE'(DI 이전 파일)
  "priceAt": "2026-11-02T06:31:05.000Z",  // 장중 2장만 · ③ 은 없음
  "stocks": [{ "…": "…", "close": 74300, "changePct": -0.54, "closeReason": null }]
  // 장중 2장의 close = 그 시각 관측 현재가(필드 이름은 호환 때문에 유지 · 화면은 "종가" 로 부르지 않는다)
  // closeReason 닫힌 집합에 'NOT_LIVE' 추가
}
```

경고 코드 추가: `NOT_LIVE`. (`QUOTE_FAILED`·`ALL_NOT_LIVE` 는 파일을 쓰지 않으므로 로그·결과 줄로만.)

---

## §5. 규칙 — 웹 전파 (데몬 · 미러 · Supabase)

### E. 데몬 (`engine/daemon.mjs`)

E1. 모듈 변수 `lastSectorMapKey = null` · `lastSectorMapMtimeMs = null`.
E2. `markSectorMapIfChanged()`:
   1. `statSync(statePath('sector-map.json'))` — 실패(부재 포함) → 반환(로그 0).
   2. `mtimeMs === lastSectorMapMtimeMs` → 반환(**파일을 읽지 않는다**).
   3. `lastSectorMapMtimeMs = mtimeMs` → `readJSON` · 실패하거나 `schema !== 1`·`asOfDate`/`generatedAt` 비문자열·`stocks` 비배열이면 로그 1줄 후 반환(키 불변 · 같은 mtime 으로 다시 읽지 않는다).
   4. 키 = `` `${asOfDate}|${generatedAt}|${phase ?? 'CLOSE'}` `` · 같으면 반환 · 다르면 `lastSectorMapKey = 키` → `markSectorMap(doc)`.
   5. 함수 전체 try/catch — **어떤 실패도 던지지 않는다**. 동기 함수(파일 1개 stat·최대 1회 판독) — 네트워크 0.
E3. 호출 위치 **정확히 4곳**:
   ① 부팅 push 줄(`markPlanAndRegime(regimeRaw, …)` 바로 뒤)
   ② tick 의 `markPlanAndRegime(regime, plan)` 바로 뒤(`CLOSED` 에서도 도달 — ② 지도는 보통 여기서 15:3x 에 오른다)
   ③ `CB` 늦은 활성 블록의 국면·계획 재발행 뒤
   ④ **메인 루프 뒤 `await stopMirror(…)` 바로 앞 1회**(2회차 신설 · Q9) — 원격 STOP·15:40 두 `break` 가 모두 지난다. 마지막 tick 과 종료 사이에 쓰인 지도(예 15:39 쓰기)가 `stopMirror` 의 마지막 드레인으로 나간다.
   - ④ 의 유계성: `markSectorMapIfChanged` 는 동기·무네트워크이고, 전송은 `stopMirror` 의 기존 드레인 1회(각 요청 타임아웃 · 실패 삼킴)가 한다 — **종료를 늦추는 새 대기·재시도·별도 드레인을 만들지 마라.** ⛔ ④ 를 `try` 없이 두거나 `stopMirror` 뒤로 옮기지 마라(뒤면 드레인이 이미 끝나 있다).
   - ⛔ 2단계 완료·계획 존재에 묶지 마라(U2).
E4. **`CB` 메모 리셋에 `lastSectorMapKey = null` 과 `lastSectorMapMtimeMs = null` 둘 다 추가.** ⚠️ 키만 지우면 mtime 단락(E2-2)이 재발행을 막는다.
E5. 데몬은 `doc` 을 `markSectorMap` 에 넘기는 것 외에 **어디에도 쓰지 않는다**(판정·로그 본문·하트비트 0).
E6. ⛔ 섹터 지도 때문에 데몬 종료 시각(`DAEMON_END_HHMM`)·종료 판정을 바꾸지 마라.

### F. 미러 (`engine/mirror/map.mjs` · `index.mjs`)

F1. `sectorMapRow(doc, schemaVersion)` — `schemaVersion < NN` 이면 `null`. 행 = `{ id: 1, doc, updated_at: <지금 ISO> }`. 드라이런 축 없음(시장 사실 · `regime` 과 같다).
F2. `markSectorMap(doc)` — `guard()` 안에서 행이 있으면 `state.slots.sectorMap = row`(코얼레싱 · 최신 1건).
F3. **드레인 맨 끝**(`watchPrices` 블록 **뒤**)에 블록 1개: `upsert(cfg, 'sector_map', [sent], 'id')` → *보낸 것과 같을 때만* 슬롯 비움(`CD` R1). 블록 전체 try/catch —
   - `MirrorError.isTransient` 참 → 슬롯 유지(다음 드레인 재시도 · 종료 드레인이면 그날은 유실 · 다음 부팅 ① 이 갱신)
   - 그 밖(4xx 등) → 슬롯 폐기 + `markLog('warn', 'mirror', …)` 1건
   - ⛔ **다시 던지지 마라** — 표시용 기능이 `positions`·`orders`·`fills`·`daily_risk` 와 종료 하트비트(`running:false`)를 볼모로 잡지 않는다.
F4. ⛔ 이 테이블에 트리거를 만들지 마라(`Z-8` 함정이 생기지 않는 이유).

### G. 마이그레이션 (`supabase/migrations/00NN_sector_map.sql`)

G1. `create table if not exists public.sector_map (id smallint primary key check (id = 1), doc jsonb not null, updated_at timestamptz not null)` · 멱등.
G2. RLS enable · `drop policy if exists sector_map_read …` → `create policy sector_map_read on public.sector_map for select to authenticated using (true)` · 쓰기 정책 0(서비스 롤만).
G3. `grant select, insert, update, delete on public.sector_map to anon, authenticated, service_role;` 를 **이 파일 안에**(`0033` 규약 · `G-CP1`).
G4. ⛔ `alter publication supabase_realtime add table` · `replica identity full` · default·트리거·FK 금지.
G5. `insert into public.schema_version (version) values (NN) on conflict do nothing;` + `notify pgrst, 'reload schema';`.
G6. ⛔ `VITE_APP_MIN_SCHEMA_VERSION` 을 올리지 마라(6 유지).

---

## §6. 규칙 — GUI 트리거 · 화면

### H. 장중 트리거 (`gui/main/sectorIntraday.ts`)

H1. 폴링 = 자체 `setInterval` 20초(`marketOpenProbe.ts`·`postmarket.ts` 선례 · ⛔ `premarket.ts` 에 타이머를 더하지 마라 — `G-AH7`). GUI 가 꺼져 있으면 안 돈다 · 늦게 켠 날 소급 없음. 두 슬롯 모두 거래일(`cal.isTradingDay`)만 · 하루 1회씩(발화 기록을 **먼저** 남긴다).
H2. **① EARLY 발화 술어(전부 참):** 오늘 ① 미발화 · **premarket 의 2단계 자동 슬롯이 오늘 소비됨**(`premarket.ts` getter — 발화 기록이 `` `${오늘} ${STAGE_TIMES[1]}` ``) · **브리핑 실행 중 아님** · 현재 < 상한 `STAGE_TIMES[1]` + `PREMARKET_MAX_MINUTES × GUEST_SLOT_EVERY` 분(둘 다 `premarket.ts` 기존 상수 · ⛔ 리터럴 금지 · = 09:33). 상한을 넘기면 오늘 ① 생략(로그 1줄). 2단계 결과는 묻지 않는다.
H3. **② JUST_CLOSED 발화 술어(전부 참) — 시각 파생식:**
   - **시작:** `cal.sessionPhaseByClock(now) === 'CLOSED'` **∧** `cal.sessionPhaseByClock(new Date(now − SECTOR_CLOSE_LAG_MS)) === 'CLOSED'`(앞 항 = DI-3 리뷰 차단 반영 2026-11-02 — 뒤 항만이면 00:00:xx 에 `now − LAG` 가 전날 23:59 라 발화해 그날 ② 가 소비된다) — 즉 **`CLOSED` 경계(=15:30, 소유자 `calendar.mjs::sessionPhaseByClock`) + `SECTOR_CLOSE_LAG_MS`(= 60_000 · 1분)** = **15:31**. ⛔ `1530`·`15:30`·`15:31` 리터럴 금지 — 경계는 달력 함수가 소유하고 GUI 는 이미 그것을 싣는다.
   - **상한(배타):** KST 분 < `DAEMON_END_MIN − SECTOR_CLOSE_PUSH_MARGIN_MIN`, `DAEMON_END_MIN` = `DAEMON_END_HHMM` 의 분 환산(1540 → 15×60+40) · `SECTOR_CLOSE_PUSH_MARGIN_MIN = 3` → **15:37**. 여유 3분 = 섹터 1회 소요(데몬 공유 시 ~20~40초) + 데몬의 다음 tick 이 그 파일을 집어 push 할 시간. `DAEMON_END_HHMM` 은 TS 가 `.mjs` 를 정적 import 하지 않으므로 **계층 경계 리터럴 사본 1개**(`sectorIntraday.ts::DAEMON_END_HHMM = 1540`)를 두고 게이트가 `engine/daemon.mjs` 의 export 값과 대조한다(`G-BG14` 선례). 종료 직전 확인(§5 E3 ④)이 있어 상한 직전 실행분도 웹에 오른다.
   - 오늘 ② 미발화 · 섹터 실행 중 아님. 그 밖의 지연 사유 없음(수동 브리핑은 14:00 편성 마감 게이트로 이 시각에 돌지 않는다).
   - 상한을 넘긴 첫 폴링에서 오늘 ② 생략(로그 1줄 · GUI 를 15:37 이후 켠 날 포함).
   - 데몬 미가동 날도 같은 슬롯으로 돈다(Q1).
H4. **spawn:** `childProc.ts::run` 으로 `node --env-file=<data>/.env scripts/sector-map.mjs --intraday <EARLY|JUST_CLOSED>` · env `{ ELECTRON_RUN_AS_NODE: '1', STOCK_ROOT, TRADING_MODE: 'paper', KIS_BASE_URL: BASE_URL_BY_MODE.paper, KIS_LIMITER_ROLE: 'guest' }`(브리핑 spawn 규약 + guest). env 이름은 TS 리터럴 사본 — 원천 `engine/kis/limiter.mjs::LIMITER_ROLE_ENV`(게이트 대조). 벽시계 kill 상한 = 상수 `SECTOR_INTRADAY_TIMEOUT_MS`(소요 · 120초 권장).
H5. 결과는 콘솔 로그 1줄(`[gui] 섹터 지도 <phase> → <결과>`)뿐 — **텔레그램 0건**.
H6. **상호 배제(Q5):** 모듈 변수 `running` — ⓐ 섹터 실행 중 새 섹터 실행 안 함 ⓑ `premarket.ts::runPremarket` 첫 줄 가드가 `running || sectorIntradayRunning()` 이면 기존 `{ ok:false, result:'busy' }`(새 결과·게이트 코드 0 · 순환 import 를 피하려면 `setPremarketProbe` 와 같은 주입 setter). ⛔ `evaluatePremarketGate` 를 건드리지 마라(`AH`).
H7. ⛔ 데몬을 켜거나 끄지 않는다 · ⛔ 데몬 종료를 섹터 실행 때문에 늦추지 마라 · ⛔ 자동 START 지연 사유에 섹터 실행을 넣지 마라.
H8. ⛔ **GUI 의 이 모듈 문자열(로그 포함)에 "종가" 를 쓰지 마라**(U6).

### W. 화면 (GUI · 웹 공통)

W1. **기준 줄:** 순수 함수 `phaseOf(doc)` = `doc.phase` ∈ {EARLY, JUST_CLOSED, CLOSE} 이면 그 값, 부재·그 밖이면 `CLOSE`. 문구 함수 `phaseLabel(phase, priceAtKstHHMM)`:
   - `EARLY` → `장 초반 HH:MM`
   - `JUST_CLOSED` → `장 마감 직후(HH:MM 관측)` — ⛔ **"종가" 0자**(U6)
   - `CLOSE` → `장후 종가`(기존 DH 문구)
   - 기준 줄 = `기준일 YYYY-MM-DD · <라벨>`. HH:MM 은 `priceAt` 의 KST 표기(형식 변환일 뿐 달력 판정 아님 · `priceAt` 없으면 시각 생략 → `장 마감 직후(관측)`). `오늘 자료 아님` 배지는 DH G5 그대로. ⛔ 시점을 렌더러가 시각으로 추론하지 마라.
W2. **툴팁:** `closeReasonText` 에 `NOT_LIVE: '시가 미형성'` 추가 · 장중 2장의 회색 칸 접두 `시세 미확인(…)` · ③ 은 기존 `종가 미검증(…)` · 장중 2장의 칸 등락률 툴팁에 "종가" 0자.
W3. **웹 데이터:** `useSectorMap(client)` = `usePolled(client, 60_000, c => c.from('sector_map').select('doc').eq('id', 1).maybeSingle())` — **훅은 탭 컴포넌트 안**(`PnlCalendar` 선례). 행 없음·테이블 없음·`schema !== 1` → `섹터 지도가 아직 없습니다 — 데몬이 다음에 올리면 생깁니다` 1줄. ⛔ `postgres_changes`·`channel(` 구독 금지 · ⛔ 웹 쓰기 0.
W4. **웹 화면 구성:** DH G4·G6~G9 와 같다(업종 띠 마키 · K200 섹터 카드 트리맵 · 드릴다운 줌 · 우상단 아이콘 돌아가기 · `Esc` · 빨강 상승/파랑 하락 · reduce 시 정지 · 범례·출처·경고·면책 없음). 안전 표시는 `TabShell` 고정 헤더 소유.
W5. **웹 모바일 축:**
   - 트리맵 높이 `height: max(28rem, 60vh); height: max(28rem, 60dvh);`(폴백을 앞에).
   - 호버 `brightness` 규칙은 `@media (hover: hover)` 안에만.
   - 터치 = 탭으로 섹터 진입 · 섹터 화면 종목 칸은 동작 없음(Q7 v1).
   - 트리맵·마키 루트에 `data-no-drag-scroll`.
   - `position: fixed` 요소 신설 없음(돌아가기 버튼은 트리맵 안 `absolute` · 고정 요소를 둔다면 `env(safe-area-inset-*, 0px)` 동반).
   - 색은 `--color-up`/`--color-down`·`--color-surface` · hex 0.
W6. **순수 함수 두 사본:** `treemap.ts`(`squarify`) · `sectorHeatmap.ts`(`weightedChangePct`·색 함수·`closeReasonText`·`phaseOf`·`phaseLabel`)를 `frontend/src/lib/` 에 GUI 와 **같은 시그니처**로. `scripts/test-sector-heatmap-parity.mjs` 가 같은 케이스 배열을 두 사본에 돌린다(`test-candle-geometry.mjs` 의 `loadTs` 패턴). ⛔ 한쪽만 고치지 마라.

---

## §7. 불변식

1. **매매 경로 격리(DH 불변식 1 개정):** `engine/` 에서 `sector-map`·`sectorMap`·`sector_map` 문자열을 갖는 파일 = `daemon.mjs`(E2 함수와 호출 4곳) · `mirror/map.mjs` · `mirror/index.mjs` **뿐**. `risk.mjs`·`kis/**`·`state.mjs`·주문 경로 · 매매 스크립트 8종은 0. `sector-map.mjs` 를 import 하는 파일은 여전히 `settle-day.mjs` 하나(GUI 는 spawn).
2. **KIS(DH 불변식 3 개정):** 장후 ≤ 1건(불변) + 장중 ≤ 2장 × (⌈대상/30⌉ + 1) = **≤ 10건/일**(대상 99 기준) · 장중 호출은 전부 guest 임대 · 재시도 0.
3. **실패는 아무것도 막지 않는다:** 2단계·정산·데몬 tick·부팅·**종료**·미러의 다른 테이블 불변. 지도 실패 = 직전 지도 유지.
4. **추정 금지:** 라이브 아닌 시세는 회색 · 크기 없는 종목 제외 · 부분 응답이면 그 장 전체 폐기 · **② 를 종가라 부르지 않는다.**
5. **알림 0건.**
6. **웹은 읽기만 · Realtime 0 · 최소 스키마 버전 불변.**
7. **guest 아닌 장중 실행 0 · 동시호가(15:20~15:30)·데몬 종료 뒤 장중 실행 0** — 스크립트가 스스로 거부한다(A2·A3).

---

## §8. 토큰·비용 영향

- **LLM: +0회/일.**
- **KIS: 장중 +~10건/일 — 2회차에도 불변**(① 4회 + 띠 1 · ② 4회 + 띠 1 · U1 승인 범위). ② 는 데몬 종가 패스(15:35~15:40 · 데몬 자체 호출)와 같은 구간이지만 임대 칸으로 나뉘어 데몬 호출 수는 그대로다. 장후 불변(1건). 토큰 발급은 캐시 공유라 정상일 +0.
- **Supabase:** 테이블 1 · 행 1 · upsert 하루 약 2~3회(① · ② · 다음 날 부팅 때 ③ · 문서 수십 KB jsonb) · 웹 읽기는 섹터 탭을 볼 때만 60초 폴링 — 무료 티어 안 예상.
- Vercel 설정 변경 0 · 유료 의존성 0.

---

## §8.1 테스트 게이트 (`test-gate` · 값 단언 + 소스 grep 병행 · 판정은 exit code · async 는 `await check`)

| ID | 성질 | 형태 · 역주입 |
|----|------|---------------|
| G-DI1 | `intradayStockRow` 값: 라이브 → 산식 등락률 · `open` `'0'` → `null`+`NOT_LIVE` · `prevClose` `'0'` → `null` · `price` `''` → **제외**(0 이 아니다) · `sharesK` null → 요청 대상 아님 | 값 |
| G-DI2 | 묶음 검증: 행 수 불일치 · 2번째 행 티커 뒤바뀜 · `rt_cd≠'0'` · HTTP 500 · 타임아웃 각각 → `sector-map.json` **바이트 불변** + 업종 띠 fetch 0회 | 값(주입 `fetchImpl`) · **역주입:** 티커 순서 검사 제거 → 빨강 |
| G-DI3 | 전 종목 미라이브 → 파일 바이트 불변 + 업종 띠 0회 · 일부 미라이브 → 쓰고 회색 칸 | 값 |
| G-DI4 | guest 강제: role ≠ guest → exit ≠ 0 + fetch 0 · `sectorIntraday.ts` 의 env 이름 리터럴 = `LIMITER_ROLE_ENV` 값 · 값 `'guest'` | 값 + grep(교차 대조) |
| G-DI5 | `quoteIsLive` 사본 0: `sector-map.mjs` 가 `build-plan.mjs` 에서 import · `open\s*>\s*0`·`oprc\)?\s*>\s*0` 류 비교 0 | grep · **역주입:** `open > 0` 인라인 → 빨강 |
| G-DI6 | KIS 배선: 장중 fetch 앞 `acquire()` · 그 앞 `getToken` · `AbortSignal.timeout(httpTimeoutMs(` · 묶음 크기 상수 ≤ 30 · 예외·로그 문자열에 `url`·`headers` 0 · 장중 함수가 `runningDaemonPid`·`acquireBuildPlanLock` 을 부르지 않음 | grep(함수 경계 = 진짜 줄바꿈 · `indexOf` −1 이면 실패) |
| G-DI7 | 실행 조건(A2): `EARLY` — 15:25·휴장일 → fetch 0 · `JUST_CLOSED` — **15:25(동시호가)·15:40·18:00·휴장일 → fetch 0 + 파일 무접촉** · 15:32 → 진행 · 잘못된 `phase` → exit 1 · `sector-map.mjs` 에 `1540` 리터럴 0(`DAEMON_END_HHMM` import) | 값(주입 `now`) + grep · **역주입:** `marketPhase === 'CLOSED'` 를 `!== 'REGULAR'` 로 → 15:25 케이스 빨강 |
| G-DI8 | 장후 문서에 `phase: 'CLOSE'` · DH 게이팅(`BAND_TOO_EARLY`·`BAND_SKIPPED_DAEMON`) 장후 경로 그대로 · `phaseOf` — 부재·모르는 값 → `CLOSE` | 값 + grep(`G-DH5` 개정 동반) |
| G-DI9 | 데몬: 같은 mtime → `readJSON` 0회 · 키 변경 → `markSectorMap` 1회 · 같은 키(다른 mtime) → 0회 · 손상 → 던지지 않음 · 호출 정확히 4곳 · 늦은 활성 블록에 `lastSectorMapKey = null` **과** `lastSectorMapMtimeMs = null` | 값 + grep · **역주입:** mtime 리셋 줄 제거 → 빨강 |
| G-DI10 | 미러: 블록이 `watchPrices` 블록 **뒤** · `schemaVersion` 게이트 · transient → 슬롯 유지 · 4xx → 슬롯 폐기 + `markLog` · 다시 던지지 않음 · 스텁에서 `sector_map` 4xx 가 같은 드레인의 `positions`·`regime` push 와 종료 하트비트를 막지 않음 | 값(`test-supabase-mirror` 스텁) + grep · **역주입:** 블록을 `positions` 앞으로 + `throw` → 빨강 |
| G-DI11 | 격리(불변식 1 · `G-DH1` 개정): 허용 파일 목록 밖 `engine/` 0 · 매매 스크립트 0 · `daemon.mjs` 의 `doc` 이 `markSectorMap(` 인자 외 미사용 | grep · **역주입:** 임시 사본 `risk.mjs` 에 판독 1줄 → 빨강 |
| G-DI12 | 마이그레이션: 번호 = 디렉터리 최대(연속 · 빈 번호 없음) · `create table if not exists` · RLS on · select-authenticated 정책 · GRANT(`G-CP1`) · `publication`·`replica identity`·`trigger`·`default` 0 · `schema_version` insert · `VITE_APP_MIN_SCHEMA_VERSION` 6 | grep |
| G-DI13 | GUI ① 트리거: 2단계 슬롯 미소비면 0 · 브리핑 실행 중이면 0 · 09:33 이후 생략 · GUI 를 09:40 에 켠 날 0 · 섹터 실행 중 `runPremarket` = `busy` · 모듈에 알림 발송 호출 0 · `premarket.ts` `setInterval` 여전히 1개 · `sectorIntraday.ts` 에 `13:00` 0 | 값(주입 `cal`·`now`·probe) + grep · **역주입:** 2단계 소비 술어 제거 → 빨강 |
| G-DI14 | 두 사본 동치: 같은 케이스로 `squarify`(면적 합·경계·겹침 0·결정론) · `weightedChangePct`(null 분자·분모 제외) · `phaseOf` · `phaseLabel` · `closeReasonText`(`NOT_LIVE` 포함)가 웹·GUI 에서 같은 출력 | 값 · **역주입:** 웹 사본 하나만 분모 규칙 바꿈 → 빨강 |
| G-DI15 | 웹 화면: `Main.tsx` `tabs` 에 `sector` 가 `radar` 바로 뒤 · 훅이 탭 컴포넌트 안 · `sector_map` 에 `channel(`·`postgres_changes`·`insert(`·`update(`·`upsert(` 0 · `data-no-drag-scroll` · `60vh` 다음 `60dvh` · 호버 규칙 `@media (hover: hover)` 안 · `--color-up`/`--color-down` · hex 0 · reduce 시 `animation: none` | grep |
| G-DI16 | **② 슬롯 파생(H3):** 주입 시각 15:29:50·15:30:30 → 0(LAG 미달) · 15:31:00 → 발화 · 15:36:59 → 발화 · 15:37:00 → 생략 · 휴장일 0 · GUI 를 15:38 에 켠 날 0 · 하루 1회 · `sectorIntraday.ts` 에 `1530`·`15:30`·`15:31`·`15:37` 리터럴 0 · `sessionPhaseByClock(` 사용 · TS `DAEMON_END_HHMM` 값 = `engine/daemon.mjs` export 값 | 값 + grep(교차 대조) · **역주입:** ① LAG 를 0 으로 → 15:30:30 케이스 빨강 ② TS 사본을 1545 로 → 대조 빨강 |
| G-DI17 | **종료 직전 확인(E3 ④):** `main()` 안에서 메인 `while` 루프 종료 뒤 · `await stopMirror(` 앞에 `markSectorMapIfChanged()` 정확히 1회 · 그 사이 다른 `await` 0(종료 지연 대기 신설 금지) · 두 `break`(원격 STOP·`DAEMON_END_HHMM`)와 `stopMirror` 사이에 다른 종료 경로 없음 · `markSectorMapIfChanged` 본문에 `await`·`fetch` 0 | grep(함수 경계 = 진짜 줄바꿈) · **역주입:** ④ 호출을 `stopMirror` 뒤로 옮김 → 빨강 |
| G-DI18 | **"종가" 0건(U6):** 두 사본 `phaseLabel('JUST_CLOSED', '15:32')` 출력에 `종가` 0 · `장 마감 직후` 포함 · `phaseLabel('CLOSE')` 는 `장후 종가`(③ 문구 불변) · `sectorIntraday.ts` 와 `sector-map.mjs` 의 `runSectorMapIntraday` 함수 본문(진짜 줄바꿈 경계)에 `종가` 0 | 값 + grep · **역주입:** `JUST_CLOSED` 라벨을 `장 마감 종가` 로 → 빨강 |

---

## §9. 실물 확인 (구현 커밋 때 실측 대장 ② 에 `DI` 행 추가 — ⛔ 지금 대장에 넣지 마라)

배포 뒤 첫 거래일(GUI 08:00 전 기동 · 데몬 자동 START):

1. **ⓔ 장중 실시간 여부(1차 목표):** ① 지도의 `inter2_prpr` 이 전일 종가와 다름(종목 대다수) · 같은 시각 HTS 현재가와 대조(5종목) · 등락률 부호 일치.
2. ① GUI 로그 `[gui] 섹터 지도 EARLY → …` 가 2단계 결과 줄 **뒤** · 2단계가 임대 충돌 없이 끝남(브리핑 로그에 임대 예외 0).
3. ② GUI 로그 `[gui] 섹터 지도 JUST_CLOSED → …` 가 15:31~15:37 · 데몬 로그에 그 구간 임대 시작·종료 줄 · `EGW00201` 0 · 데몬 종가 패스(15:35~) 정상.
4. **② 가 그날 저녁 웹에 보인다** — 웹 라벨 `장 마감 직후(15:3x 관측)` · Supabase `sector_map.doc.phase = 'JUST_CLOSED'` · `updated_at` 이 15:40 이전(또는 종료 직전 드레인 시각). GUI 는 15:50 이후 `장후 종가` 로 교체.
5. **② 값 대 공식 종가 차이 관측(기록만 · 판정 아님):** 같은 날 ② `stocks[].close` 와 ③ `stocks[].close`(CANDLE 검증분)의 일치 종목 수·최대 차이(%)를 §10.1 에 적는다 — U6 의 근거 보강용. ⛔ 결과로 라벨을 "종가" 로 바꾸지 마라(바꾸려면 별도 판정).
6. 다음 날 08:55 부팅 직후 웹 라벨 `장후 종가`(전날 ③) → ① 뒤 `장 초반` 으로 교체(수용 확인).
7. 웹 섹터 탭 휴대폰 실물(드릴다운·돌아가기·마키·회색 칸) · Supabase `schema_version` 에 NN · `sector_map` 1행 · Realtime publication 에 없음(`supabase-selftest`).

---

## §10. 단계 분해 · 배정

| 단계 | 작업 | 담당 에이전트 |
|------|------|---------------|
| DI-1 | §4 장중 산출(① ② 시점 허용 구간 포함) + 장후 `phase` · ARCHITECTURE §2.2/§4.10/§5.2 · DH 스펙 각주 · G-DI1~8 · G-DI18(스크립트 쪽) | trading-engineer |
| DI-2 | §5 마이그레이션 · 미러 · 데몬(E·F·G · 종료 직전 확인 포함) · SystemDesign 1행 · G-DI9~12 · G-DI17 · `G-DH1` 개정 · **DI-1 리뷰 권고: `DAEMON_END_HHMM` 리터럴을 `engine/calendar.mjs` 로 이동 · `daemon.mjs` 는 import·재export**(리터럴 이동만 · settle-day/장중 자식이 daemon 그래프를 끌지 않게 · `sector-map.mjs` 의 동적 import 2곳을 calendar 정적 import 로 교체 · 그 문자열을 grep 하는 기존 게이트 확인) | trading-engineer |
| DI-3 | §6 H 트리거 ① ②·상호 배제(`sectorIntraday.ts`·`premarket.ts` getter/가드·`index.ts`) · G-DI13 · G-DI16 · G-DI18(GUI main 쪽) · **DI-1 이연분: G-DI4 의 `sectorIntraday.ts` 리터럴 대조** · ⚠️ **착수 전 기획 확정: H4 `'KIS_LIMITER_ROLE'` TS 사본 대 기존 `G-BG7`(리터럴은 `limiter.mjs` 하나) 충돌** — DI-1 리뷰 권고 = G-BG7 허용 목록을 정확히 2개(`engine/kis/limiter.mjs`·`gui/main/sectorIntraday.ts`)로 · `deepEqual` 형태와 `test-*` 제외 유지 · G-DI4 가 TS 값 = `LIMITER_ROLE_ENV` 대조(G-BG14 선례) | trading-engineer |
| DI-4 | §6 W — GUI 렌더러 시점 표시·툴팁 · 웹 사본·훅·컴포넌트·탭·모바일 · 3테마 대비 · G-DI14~15 · G-DI18(라벨 값) · **DI-1 이연분: G-DI8 의 렌더러 `phaseOf`** | dashboard-designer |
| DI-2 기록 | ✅ 2026-11-02 · 리뷰 차단 0 · 권고 반영: ① 테이블 캐시 미반영 404(PGRST205)는 `SCHEMA_CACHE_RETRY.tries` 회까지 슬롯 유지(다음 드레인 재전송 · sleep 0 · 0035 를 막 적용한 날의 정상 상태) ② 종료 드레인 4xx 경고는 원격 미전송(수용 · 주석) ③ G-DI10 소스 단언(블록 위치·맨 끝·schemaVersion 배선) 추가 ④ 일시 실패 로그 스로틀(1회·10회마다) ⑤ `w-pool-study` 주석 정정. ⓘ `DAEMON_END_HHMM` 리터럴 소유 = `engine/calendar.mjs`(daemon.mjs 재export). 역주입 확인: G-DI9(CB mtime 리셋 제거) · G-DI10(rethrow · 캐시 미스 분기 제거) · G-DI17(④ 를 stopMirror 뒤로) 전부 빨강 | — |
| DI-3 기록 | ✅ 2026-11-02 · H4/G-BG7 확정 = G-BG7 허용 목록 정확히 2파일(`engine/kis/limiter.mjs`·`gui/main/sectorIntraday.ts` · 사용자 "권고대로") · G-DI4 가 TS 사본 = `LIMITER_ROLE_ENV` 대조 · `DAEMON_END_HHMM` TS 사본은 `engine/calendar.mjs` 값과 대조(DI-2 이동 반영). ① 상한 = `premarket.ts::STAGE2_GUEST_END_MIN`(파생 09:33). 리뷰 차단 1: ② 술어가 `now − LAG` 만 보면 매 거래일 00:00:xx 에 발화해 그날 ② 를 소비(스크립트 거부 · 15:31 실행 유실) → `sessionPhaseByClock(now) === 'CLOSED'` 동반(H3 개정) + G-DI16 자정 케이스. 권고(기록): 섹터 ① 이 도는 20~40초 동안 수동 브리핑 버튼 = 기존 `busy`(상태 `running` 은 false · H6 의도 · 매매 무관). 역주입: 2단계 소비 술어 제거·LAG 0 → G-DI13·G-DI16 빨강 · TS 사본 1545 → G-DI16 빨강 | — |
| DI-4 기록 | ✅ 2026-11-02 · GUI 렌더러 `phaseOf`·`phaseLabel`·`kstHHMM`·`unverifiedText`·`NOT_LIVE` · 웹 사본 `frontend/src/lib/{treemap,sectorHeatmap}.ts`(머리 주석·import·사본 안내 줄 외 바이트 동일 — `test-sector-heatmap-parity` 가 원문 동일 + 값 동치를 함께 잰다) · `useSectorMap`(60초 · 탭 안 · 테이블 없음 = PGRST205·42P01 만 "아직 없음") · 웹 `SectorHeatmap` + 모바일 축 · `Main.tsx` `sector` 탭(radar 뒤). G-AT2 ⓑ 섹터 모션 허용 = GUI·웹 정확히 2파일(규칙 동일). 리뷰 권고 반영: 원문 동일 단언 · 렌더러 시각 판독 0 grep(G-DI15) · 갱신 실패 줄(두 화면 공통 · 옛 지도 유지) · 테이블 부재 판정을 코드로만 · GUI 문구(장중 2장 반영). 역주입: 웹 사본 분모 규칙만 변경 → DI14 빨강 · JUST_CLOSED 라벨 "장 마감 종가" → DI18 exit 1 | — |
| 리뷰 | 단계마다. **DI-2 는 `engine/` 변경(종료 경로 포함)이라 차단 등급 전부**(`race:` CB 리셋·코얼레싱·종료 드레인 · `atomic:` · `ratelimit:` · `secret:` URL 노출 · `bug:` 드레인 볼모·종료 지연) · DI-1·3 은 `ratelimit:`·`guess:`(종가 오표기)·`race:`(임대 상호 배제) 중심 | code-reviewer |
| 커밋 | 사용자 요청 시 · 커밋 때 실측 대장 ② 에 `DI` 행(§9) 추가 · DI-2 커밋은 **두 PC 같은 날 배포**(데몬이 마이그레이션을 적용한다) | git-release-manager |

순서: DI-1 → DI-2 → DI-3 (DI-4 는 §4 D 스키마가 확정되면 DI-1 과 병행 가능). ⛔ 판정(§3) 전 착수 금지.

---

## 검증 방법

1. `node scripts/test-gate.mjs` — G-DI1~18 ✅ · 개정된 `G-DH1`·`G-DH5` ✅ · 기준선 외 ❌ 0(Linux 의 O-3 1건만 예외).
2. 임시 데이터 루트(`STOCK_ROOT=<tmp>`)에 마스터 zip 픽스처 + 주입 fetch·`now` 로 `runSectorMapIntraday({ phase: 'JUST_CLOSED' })` → 15:32 는 `phase`·`priceAt`·`NOT_LIVE` 회색 확인 · 15:25·15:40 은 fetch 0 · 실패 주입 시 파일 바이트 불변.
3. `KIS_LIMITER_ROLE` 없이 `node scripts/sector-map.mjs --intraday JUST_CLOSED` → exit 1 · KIS 0건.
4. `npm --prefix gui run build:main` · `build:renderer` 통과 · 웹 `npx tsc --noEmit`(⛔ 로컬 `npm run build` 금지).
5. 실물: §9.

---

## §10.1 실측 기록 (구현·실물 확인 때 채운다)

| 항목 | 결과 | 일자 |
|------|------|------|
| ⓔ 장중 실시간 여부 | — | — |
| ② 대 ③ 차이(일치 종목 수 · 최대 차이 %) | — | — |

> 면책: 본 문서는 표시 기능 설계이며 투자 자문이 아닙니다. 모의투자 성과는 실거래를 보장하지 않습니다.
