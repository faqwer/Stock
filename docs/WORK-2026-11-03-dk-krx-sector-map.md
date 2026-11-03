# 스펙: 섹터 지도 원천 KRX 교체 · 하루 1장(아침 · 전 거래일 지도) (후보 `DK`)

> 상태: **✅ DK-0 2026-11-03(§1.3 · 업종 목록 §1.3.1 = KRX 기준 24칸) · ✅ DK-1 구현·리뷰(차단 0 · 권고 3 반영)·커밋 2026-11-03 · ✅ DK-2 구현·리뷰(차단 0 · 권고 3 반영 — fire 경로 배선 grep·`08:` 리터럴·H2 문구)·커밋 2026-11-03** · ⏳ DK-3(DK-1~3 한 배포 묶음 — 배포 전) · **📝 1회차 2026-11-03 · ✅ 사용자 판정 2026-11-03 — Q1~Q8 권고 ⓐ("권고대로") + Q4 문구 개정(`staleAfter` 까지 `전 거래일 종가 기준` · 2상태)** · ⏳ 다음 = DK-0(§1.3 필드 확인) → DK-1
> 계기: 사용자 판정 *"섹터는 KRX로 교체하고 장초반에 한번으로 하자"* → 확인 질문(KRX Open API 는 T-1 까지만)에 **"KRX 1장만 (어제 지도)"** (2026-11-02)
> 입력 정본: 백로그 [`DK`](WORK-NEXT-backlog.md) 절(1차·2차·B·C 실측 · 게시 시각 관측 · ⑤ 약관) · 선행 스펙: [`DH`](WORK-2026-10-30-sector-heatmap.md)(장후 지도 · 화면) · [`DI`](WORK-2026-11-01-di-web-sector-tab.md)(장중 2장 · 웹 전파)
> 실측 프로브: `scripts/analysis/krx-probe.mjs`(⛔ 덤프 커밋 금지 · 약관 §11②)
> ⚠️ **표시 전용이다.** 매매 판정 축(리스크·계획·게이트·주문)은 이 데이터를 0줄 읽는다(`DH` 불변식 1 승계). KRX 데이터를 매매 판정에 넣는 변경은 약관 §6②(비상업적) 재검토 대상이라 이 스펙 범위 밖이다.

---

## 목적

섹터 지도를 **하루 1장**으로 줄이고 원천을 **KRX Open API** 로 바꾼다. 아침에 KRX 가 전 거래일 자료를 게시하면 GUI 가 그 자료로 **전 거래일 지도**를 만든다. `DI` 장중 2장(KIS 멀티종목 시세 + 업종 띠)과 `DH` 장후 15:50 지도(유니버스 D봉 + `closeOf` + KIS 업종 띠)는 **제거**한다.

얻는 것: 섹터 지도의 KIS 호출 **0건**(장중 −~10건/일 · 장후 −1건/일 · 손절 감시와의 limiter 경쟁 0 · guest 임대·`busy` 가드·장중 슬롯 2개 소멸) · `closeOf` 16:00 창에 걸리던 **늦은 실행일 회색 지도** 소멸 · 종가·등락률·시가총액을 거래소 확정값으로 표시.
대가(수용 · 사용자 판정): **오늘 장중 섹터 움직임은 화면에 없다.** 지도는 언제나 전 거래일 것이다.

---

## §0. 사용자 결정 (재추론 금지)

| # | 결정 | 일자 |
|---|------|------|
| U1 | 섹터 지도 **하루 1장 · 원천 KRX Open API · 아침에 전 거래일 지도** | 2026-11-02 *"KRX 1장만 (어제 지도)"* |
| U2 | `DI` 장중 2장(`EARLY`·`JUST_CLOSED`)과 `DH` 장후 15:50 지도를 **제거** · 대가 = 오늘 장중 섹터 움직임 없음 | 2026-11-02 |
| U3 | 약관 제약(백로그 DK ⑤ · 2025-12-26 시행본) — ⛔ KRX 원천·가공 산출물을 **다른 사용자와 공유하는 경로**(공용 DB·리포 커밋·배포본 동봉) 금지 · ⛔ 값을 고치거나 다른 원천 값과 섞어 KRX 값처럼 보이게 하지 않는다 · **화면에 "한국거래소 통계정보" 명시 의무**(GUI·웹 둘 다) · 실패는 표시만 빈다 | 2026-11-02 |
| U4 | 웹 섹터 탭·GUI 섹터 탭 화면 · 미러 `sector_map` 재발행 경로(`DI-2` · `CB` 메모 리셋 포함)는 **유지** | 2026-11-02 (백로그 DK "유지") |

---

## §1. 실측·코드로 확정된 사실 (재추론 금지)

### 1.1 KRX Open API (2026-11-02~03 실측 · 백로그 DK 절)

- 베이스 `https://data-dbg.krx.co.kr/svc/apis/` · 파라미터 `basDd=YYYYMMDD` · 응답 `OutBlock_1` 배열.
- **인증 = 헤더 `AUTH_KEY` 통과** → 키가 URL 에 실리지 않는다. ⛔ 쿼리 폴백을 만들지 마라(프로브의 쿼리 시도는 실측용이었다).
- 쓰는 서비스 2개: `sto/stk_bydd_trd`(유가증권 일별매매정보 · 10-30 939행) · `idx/kospi_dd_trd`(KOSPI 시리즈 일별시세 · 54개). ⛔ `idx/kosdaq_dd_trd`(40개)는 이 스펙에서 쓰지 않는다(KOSDAQ 업종 띠는 요청 밖 · `DG` 후속 후보).
- 일별매매정보의 단축코드는 **`ISU_CD`(6자리)**. 시가총액 `MKTCAP` 은 마스터 상장주수×종가 대비 중앙 1.0042 · 거래대금 `ACC_TRDVAL` 은 **원 단위**(종가×거래량 대비 중앙 0.9968).
- 현행 업종 띠 22칸이 KOSPI 시리즈 이름에 **전부 대응**(포함 관계 매칭 · 정확한 이름 문자열·코드 칸 유무는 §1.3 DK-0 에서 확정).
- **휴장일·주말 = 0행**(직전 거래일 대체 없음) · 연휴 뒤 첫 거래일 정상 · `BAS_DD` 가 요청일과 일치.
- **게시 시각(관측 1일):** 11-02 자료는 당일 18:31 까지 미게시 → 11-03 **07:40 0행 · 08:01 타임아웃 2회(15초) · 08:21 처음 확인**(`stk_bydd_trd` 939행 · `kospi_dd_trd` 54행 동시). 매일 같은지 모른다 → 고정 시각 1회가 아니라 **재시도**로 설계한다.
- 종목기본정보에는 **업종 칸이 없다**(`SECT_TP_NM` = 소속부) → 종목→섹터 분류는 KIS 마스터 KOSPI200 섹터 11종(R0-1) 유지.
  - **재확인 2026-11-03(사용자 질문 *"KRX 종목마스터를 기준으로"*):** KRX Open API 의 종목마스터 = `sto/stk_isu_base_info`(12필드 실측 — 업종·지수 편입 칸 0). **공식 서비스 목록**(`openapi.krx.co.kr` OPPINFO004 · 2026-11-03 판독 · 31종 — 지수 5 · 주식 8(일별매매 3 · 신주인수권 2 · 종목기본정보 3) · 증권상품 3 · 채권 3 · 파생 6 · 일반상품 3 · ESG 3)에 **업종분류·지수 구성종목 서비스가 없다**(래퍼 `pykrx-openapi` 0.1.1 의 31종과 일치). ⇒ KOSPI100 소속·종목→업종 코드·K200 섹터는 KIS 마스터가 계속 맡는다(KRX 는 값·이름만). ⛔ `data.krx.co.kr` 웹 화면(업종분류 현황·지수 구성종목) 수집은 Open API 가 아니다 — 승인·약관 범위 밖이라 쓰지 않는다. KRX 가 Open API 에 그런 서비스를 추가하면 그때 다시 본다.
- 한도 **인증키당 10,000회/일** · 점검·결함 시 예고 없는 중단 가능 · 지속 제공 보장 없음(약관 §8②④ · §12⑤).
- `.env.example` 에 `KRX_API_KEY` · `KRX_TIMEOUT_MS`(기본 15000) 가 이미 있다.

### 1.2 기존 자산 재사용 · 제거 대상

- **재사용:** `scripts/sector-map.mjs` 의 `K200_SECTOR_NAME` · `krxSectorCode` · `parseSectorMaster` · `readMaster`(KOSPI100 소속 `p2[19]==='Y'` · 분류 `p2[18]` · 읽기만 · 소유자 `core-monthly`) · `writeSectorDoc`(원자적 쓰기 1곳) · `engine/calendar.mjs::previousTradingDay`·`nextTradingDay`·`kstParts` · `engine/httpTimeout.mjs::httpTimeoutMs`.
- **제거(KIS 경로 전부):** `runSectorMap`(장후) · `stockRow` · `normalizeBand` · `fetchBandRows` · `kisGet` · `defaultAuth` · `runSectorMapIntraday` · `intradayStockRow` · `strictNum`(KRX 판독기로 대체) · CLI `--intraday` · 상수 `BAND_TR_ID`·`QUOTE_TR_ID`·`QUOTE_PATH`·`QUOTE_BATCH`·`INTRADAY_PHASES`·`SHARES_*`(크기는 KRX `MKTCAP` · Q6) · import `closeOf`·`candleFilePath`·`runningDaemonPid`·`DAEMON_END_HHMM`·`isRegularSession`·`marketPhase`.
- **settle-day 끝 블록**(`scripts/settle-day.mjs:412-422` · 동적 import 1건) 제거 — 정산은 섹터 지도를 만들지 않는다.
- **GUI:** `gui/main/sectorIntraday.ts` 통째 제거 · `premarket.ts` 의 DI-3 전용 판독 3종(`stage2SlotConsumedToday`·`premarketRunningNow`·`setSectorIntradayProbe`)·`STAGE2_GUEST_END_MIN`·`runPremarket` 첫 가드의 `|| sectorIntradayRunning()` 제거(사용처가 `sectorIntraday.ts` 뿐임을 grep 으로 확인 뒤) · `index.ts` 등록 1줄 교체.
- **유지(엔진):** `engine/daemon.mjs::markSectorMapIfChanged` 와 호출 4곳 · `CB` 메모 리셋 2개 · `engine/mirror/*` `sector_map` 블록 · `0035` — **엔진 diff 0**. 종료 직전 확인(DI E3 ④)은 아침 지도에서는 거의 쓸 일이 없지만 무해하고, 지우면 `engine/` 리뷰만 늘어난다(YAGNI 의 반대 방향 · 유지).
- **유지(표시):** `phaseOf`·`phaseLabel`·`unverifiedText`(전환기에 남은 `EARLY`·`JUST_CLOSED` 문서를 정확히 표기 · 두 사본 diff 0). `engine/calendar.mjs::DAEMON_END_HHMM` 소유 이동(DI-2)도 그대로.

### 1.3 DK-0 — 필드 형식 확인 (✅ 2026-11-03 09:1x KST · 이 클라우드 세션 · KRX 6회 · 대상 2026-11-02 · ⛔ 행 데이터 커밋 금지)

`krx-probe.mjs --fields`(KRX 3회 — `stk_bydd_trd`·`kospi_dd_trd` 각 1 + 틀린 키 1 · 값은 형식 서명(숫자→9)으로만 출력)와 전 행 형식 서명 조회 2회로 쟀다(최초 1회는 Node fetch 가 프록시를 안 타 네트워크 실패 — 클라우드 세션은 `NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt` 필요 · 운영 PC 무관). **구현은 이 표만 근거로 한다**(⛔ 커뮤니티 래퍼의 필드명 추정 금지).

| 확인 항목 | 결과 | 쓰는 곳 |
|-----------|------|---------|
| ⓐ `stk_bydd_trd` 키 | **15키 실재:** `BAS_DD`·`ISU_CD`·`ISU_NM`·`MKT_NM`·`SECT_TP_NM`·`TDD_CLSPRC`·`CMPPREVDD_PRC`·`FLUC_RT`·`TDD_OPNPRC`·`TDD_HGPRC`·`TDD_LWPRC`·`ACC_TRDVOL`·`ACC_TRDVAL`·`MKTCAP`·`LIST_SHRS` · 939행 · `BAS_DD` 불일치 0 · `ISU_CD` 에 영숫자 코드 섞임(`9K`·`9Z9` 형 — 6자리 숫자 티커만 대조하므로 무해) · `SECT_TP_NM` 939/939 `''` · **등락률 정합 939/939**(`FLUC_RT` ≈ `CMPPREVDD_PRC`/(종가−`CMPPREVDD_PRC`)×100 ±0.011) | B5 |
| ⓑ 숫자 형식 | **종목:** 전 칸 쉼표 없음 · 음수 `-` 접두(`CMPPREVDD_PRC`·`FLUC_RT`) · 소수는 `FLUC_RT` 만 · 빈 값 0건. **지수:** `CMPPREVDD_IDX` 에서 **쉼표 천 단위가 관측**(`9,9.9` 형) · 음수 `-` · 빈 값 `''`(가격 칸 1행 · `ACC_TRDVOL`/`ACC_TRDVAL`/`MKTCAP` 2행) · `'-'` 표기 0. ⇒ `krxNum` = `^-?\d{1,3}(,\d{3})*(\.\d+)?$` 또는 `^-?\d+(\.\d+)?$` 만 받아 쉼표 제거 · `''`·그 밖 → `null` | B5·B6 판독기 |
| ⓒ `kospi_dd_trd` 키 | **12키:** `BAS_DD`·`IDX_CLSS`(텍스트 · 분류명)·`IDX_NM`·`CLSPRC_IDX`·`CMPPREVDD_IDX`·`FLUC_RT`·`OPNPRC_IDX`·`HGPRC_IDX`·`LWPRC_IDX`·`ACC_TRDVOL`·`ACC_TRDVAL`·`MKTCAP` · 54행 · **지수 코드 칸 없음**(→ 이름 정확 일치가 유일한 연결) · 등락률 칸 = `FLUC_RT` | B6 |
| ⓓ 업종 이름 | **KRX 측 확정** — 업종 24개 `IDX_NM`: `음식료·담배` `섬유·의류` `종이·목재` `화학` `제약` `비금속` `금속` `기계·장비` `전기전자` `의료·정밀기기` `운송장비·부품` `유통` `전기·가스` `건설` `운송·창고` `통신` `금융` `증권` `보험` `일반서비스` `제조` `오락·문화` `IT 서비스` `부동산` → **띠 24칸 전부**(§1.3.1 · 금융·제조 포함 · 사용자 판정 2026-11-03) · 코드 짝 = §1.3.1(실측 근거 2개 · mini_pc 파일 불필요). 덤으로 `코스피 200 <섹터>` 11종이 K200 섹터 이름(R0-1)과 같은 이름으로 실재 | §1.3.1 `KRX_SECTORS` |
| ⓔ 지수 거래대금 단위 | **원** — `코스피` 지수 `ACC_TRDVAL` ÷ 종목 `ACC_TRDVAL` 합 = **0.99992** ⇒ `tradeValueMillionKRW = krxNum(ACC_TRDVAL) / 1e6` | B6 |

| ⓕ 틀린 키 | **HTTP 401** · 본문 키 `respMsg`·`respCode`(`OutBlock_1` 없음) ⇒ `KEY_REJECTED` = 401(403 은 미관측 — 함께 둔다) | B9 |
> ⛔ §1.3.1 표는 **리포에 들어가는 유일한 KRX 유래 문자열**이다 — 지수 이름(공개 명칭)만 · 값 0.

#### 1.3.1 `KRX_SECTORS` — 업종 목록 (KRX 기준 · 사용자 판정 2026-11-03 *"제조도 넣자 · 섹터도 KRX 기준으로 목록을 새로"*)

업종 띠 **24칸 전부**(금융·제조 포함) · 이름은 **KRX `IDX_NM` 그대로**(KIS 표기 `전기·전자` 등은 버린다). 코드는 종목마스터의 업종 분류 칸(`krxSectorCode` · DH R0)과 같은 코드 공간이고 지도 안에서 종목을 업종에 묶는 열쇠로만 쓴다(KRX 지수 응답에는 코드 칸이 없다 · §1.3 ⓒ).
짝의 근거(기억·추정 0): ① 이름 = DK-0 ⓓ 실측 목록 ② 코드 = `scripts/analysis/sector-flow-study.mjs::SECTORS`(KIS 업종 지수 2회차 실측 22개) + DH 스펙 R0(`0021` 금융 · `0027` 제조) ③ 둘의 이름은 `전기·전자`↔`전기전자` 1건만 표기가 다르고 나머지는 문자 그대로 같다.

| code | `IDX_NM` | code | `IDX_NM` | code | `IDX_NM` |
|------|----------|------|----------|------|----------|
| 0005 | 음식료·담배 | 0013 | 전기전자 | 0021 | 금융 |
| 0006 | 섬유·의류 | 0014 | 의료·정밀기기 | 0024 | 증권 |
| 0007 | 종이·목재 | 0015 | 운송장비·부품 | 0025 | 보험 |
| 0008 | 화학 | 0016 | 유통 | 0026 | 일반서비스 |
| 0009 | 제약 | 0017 | 전기·가스 | 0027 | 제조 |
| 0010 | 비금속 | 0018 | 건설 | 0028 | 부동산 |
| 0011 | 금속 | 0019 | 운송·창고 | 0029 | IT 서비스 |
| 0012 | 기계·장비 | 0020 | 통신 | 0030 | 오락·문화 |

- `금융`·`제조` 는 상위 집계다(금융 ⊃ 증권·보험 · 제조 ⊃ 제조 계열 업종) — 띠는 등락률 나열이라 값이 틀리지는 않고, KRX 에 **은행 지수가 없어** `금융` 이 은행·금융지주의 유일한 칸이다. DH 의 "상위 집계 제외" 는 KIS 시절 규칙이고 DK 가 띠에서 개정한다(⛔ `DG` 분석 스크립트의 제외 규칙은 건드리지 않는다 — 수급 합산에서 같은 돈을 두 번 세지 않으려는 다른 목적이다).
- **K200 섹터 카드 11종은 이미 KRX 기준이다** — `K200_SECTOR_NAME`(R0-1) 11개가 DK-0 목록의 `코스피 200 <섹터>` 11종과 이름이 전부 같다 → 변경 0. 종목→섹터 소속은 KRX API 에 칸이 없어 마스터가 계속 맡는다(§1.1).
- ⛔ 이 표에 없는 이름을 더하지 마라 · ⛔ 포함 관계·정규화 매칭 금지(정확 일치만).


---

## §2. 변경 대상

| 파일 | 변경 | 담당 |
|------|------|------|
| `scripts/analysis/krx-probe.mjs` | `--fields` 모드(§1.3 · KRX 2회 · 형식·이름만 출력) | trading-engineer (DK-0) |
| `scripts/sector-map.mjs` | §4 **`runSectorMapKrx()` 로 전면 교체**(KIS 경로 전부 제거 · §1.2) · CLI 는 인자 없이 이것만 | trading-engineer |
| `scripts/settle-day.mjs` | 섹터 지도 블록 제거(주석 포함) | trading-engineer |
| `gui/main/sectorIntraday.ts` | **삭제** | trading-engineer |
| `gui/main/sectorDaily.ts` | **신규.** 아침 1장 트리거(§5 H) | trading-engineer |
| `gui/main/premarket.ts` · `gui/main/index.ts` | §1.2 제거 · 등록 1줄 교체 | trading-engineer |
| `gui/main/sectorMap.ts` | 머리 주석의 쓰기 주체 문구만(GUI 아침 트리거) | trading-engineer |
| `gui/renderer/src/shared/lib/sectorHeatmap.ts` · `SectorHeatmap.tsx` | `staleOf`·`providerOf`·출처 표기·빈 화면 문구·`closeReasonText` 1항목(§5 W) | dashboard-designer |
| `frontend/src/lib/sectorHeatmap.ts` · `frontend/src/components/SectorHeatmap.tsx` | 같은 변경(사본 · 원문 동일 규약) | dashboard-designer |
| `scripts/test-gate.mjs` · `scripts/test-sector-heatmap.mjs` · `scripts/test-sector-heatmap-parity.mjs` | §8.1 · DH/DI 게이트 개정표 | 각 단계 담당 |
| `docs/ARCHITECTURE.md` | §4.10 쓰기 주체·필드 · §5.2 섹터 지도용 KIS 행 제거(`FHKST11300006`·`FHPUP02140000` — 다른 사용처가 없을 때만) · §2.2 KIS 장중 건수 · 외부 API 절에 KRX 1행 | trading-engineer |
| `docs/COMMANDS.md` · `docs/OVERVIEW.md` | 섹터 지도 명령·시각 서술(grep `sector-map`·`섹터 지도`) | trading-engineer |
| `docs/WORK-2026-10-30-sector-heatmap.md` · `docs/WORK-2026-11-01-di-web-sector-tab.md` | 머리에 *"`DK` 가 원천·시각을 교체 — 본 스펙 §…"* 각주 1줄씩(본문 삭제 금지) | trading-engineer |

⛔ **만들지 않는 것:** KIS 폴백(KRX 실패 시 KIS 로 메우기 — U3 원천 혼합) · KRX 응답 원천 캐시·덤프(운영 경로) · KOSDAQ 업종 띠 · 시점별 이력 파일 · 텔레그램 알림 · 설정 플래그·환경변수(시각·재시도) · 장중 지도 · 데몬 안 KRX 호출 · 웹의 KRX 경로 · 새 마이그레이션 · 엔진 변경.

---

## §3. 판정 질문 (사용자 판정 · 권고안)

| Q | 질문 | 권고 | 근거 |
|---|------|------|------|
| **Q1** | 발화 주체·시각 | **ⓐ GUI 자체 폴링 모듈(`sectorDaily.ts`) · 시작 = `STAGE_TIMES[0]`(1단계 시각 · 새 리터럴 0) · 결과가 "아직 없음·일시 실패" 면 `SECTOR_KRX_RETRY_MS`(10분) 뒤 재시도 · 최종 결과면 그날 끝 · **하루 시도 상한 `SECTOR_KRX_MAX_ATTEMPTS` = 12회**(그날 첫 시도부터 셈 · 다 쓰면 그날 중단 · 사용자 판정 2026-11-03 — 게시 관측 08:21 · 하루 종일 재시도할 이유 없음)** | 게시가 07:40~08:21 사이(관측 1일)라 고정 1회는 빈 응답을 맞을 수 있다. ⓑ 1단계 꼬리는 08:00~08:06 에 끝나 게시 전일 확률이 높고, 재시도를 넣으면 `BH` 마감·kill 예산(09:03 전 종료)을 잡아먹는다. ⓒ 데몬 안은 표시 기능이 메인 루프에 외부 fetch 를 싣는다(직렬 루프 · 손절 감시 지연 위험). KRX 는 KIS limiter 밖이라 1단계·데몬과 겹쳐도 경쟁 0 — 임대·`busy`·지연 사유 모두 불필요 |
| **Q2** | 실행 요일 | **ⓐ 매일(휴장일·주말 포함)** — 대상일 = KST 오늘 **이전** 마지막 거래일(`previousTradingDay`) · 이미 그 날짜의 KRX 지도가 있으면 KRX 0건 | 거래일만 돌리면 금요일 자료가 **월요일 아침**에야 지도가 되어 주말 내내 목요일 지도를 본다. 매일 돌려도 대상일 지도가 있으면 0건이라 추가 호출은 토요일 아침 1~2회뿐. ⚠️ 데몬이 없는 주말엔 웹 반영이 월요일 08:55 부팅 push(수용 · GUI 는 즉시) |
| **Q3** | GUI 를 늦게 켠 날 | **ⓐ 켜는 즉시(시작 시각 이후면) 시도** | *"늦게 켠 날은 소급하지 않는다"* 는 매매·브리핑 경로 조항이다 — 그 축의 위험(늦은 시세로 계획)은 여기 없다. 대상일이 고정(전 거래일 확정값)이라 언제 만들어도 같은 지도다 · 멱등 |
| **Q4** | 기준 줄 상태 문구 · 오래됨 배지 | **ⓐ (판정 2026-11-03 · 2상태로 단순화)** 생산자가 `staleAfter` 를 싣고 화면은 문자열 비교만 — `오늘 ≤ staleAfter` → **`전 거래일 종가 기준`**(사용자 지정 문구) · `오늘 > staleAfter` → `종가 기준` + 배지 `최신 자료 아님` · `staleAfter` = `nextTradingDay(asOfDate)` 의 다음 날 · 필드 없는 옛 문서는 현행 규칙(`asOfDate ≠ 오늘` → 배지) | 현행 `asOfDate !== kstToday()` 는 전 거래일 지도에서 **매일 켜진다**(거짓 경고가 진짜 경고를 죽인다). 사용자 판정: 다음 거래일 자료는 **그다음 날 개장 전**(관측 08:21)에 교체되므로 문구를 하루 내내 `전 거래일` 로 둔다. ⚠️ 수용한 잔여(기록): 교체 전 새벽~게시 시각, 그리고 그날 GUI 가 꺼져 있었거나 KRX 게시가 늦은 날은 하루 동안 한 거래일 앞선 지도에 이 문구가 붙고, 배지는 그다음 날부터 선다. 달력 판정은 생산자(`engine/calendar.mjs`)만 · 화면은 날짜 문자열 비교만 |
| **Q5** | KRX 키가 없는 설치(다른 복제 사용자 · 키 만료) | **ⓐ 지도 없음 수용 · 폴백 없음** — 빈 화면 문구가 *".env 의 KRX_API_KEY 가 있어야 생깁니다"* 를 말한다 · 결과 `NO_KEY` 는 그날 최종(로그 1줄) | 약관상 키는 각자 발급(§7⑤ 양도 금지 · §11② 제3자 제공 금지) — 남의 지도를 나눠 줄 길이 없다. KIS 폴백은 U1·U3(원천 혼합) 위반. 키 만료 경고는 후보 `DL` 이 맡는다 |
| **Q6** | 칸 크기 원천 | **ⓐ KRX `MKTCAP` 그대로** | 마스터 상장주수 × KRX 종가는 두 원천을 섞은 값이다(U3 · 약관 §6③). 실측 비 중앙 1.0042 라 화면 차이도 없다. 마스터는 **소속(KOSPI100)·분류(K200 섹터)** 축만 맡는다 |
| **Q7** | KRX 응답 보관 | **ⓐ 저장하지 않는다** — 산출물은 `state/sector-map.json` 1개(KOSPI100 소속 종목의 표시 칸 + 업종 24칸)뿐 | 원천 939행을 남길 이유가 화면에 없다. 약관 §11③(계약 종료 뒤 사용 불가) 때 지울 것도 이 파일 하나다. `L`(과거 거래량)의 캐시는 그 스펙에서 따로 판정 |
| **Q8** | 웹 전파와 재배포 약관 | **ⓐ 현행 `sector_map` 단일 행 그대로 — 지도 문서(가공 산출물)만 · 원천 행 0** · 자기 Supabase · 로그인 사용자 읽기 · 가입 차단(설계 결정 승계) | 같은 사람의 PC→자기 DB→자기 화면은 제3자 제공이 아니다. ⛔ 공용 DB·리포 커밋·배포본 동봉 경로를 만들지 않는다(U3). 테스트 픽스처도 **합성값**만(⛔ 실측 행 복사 금지) |


> ✅ **사용자 판정 2026-11-03: Q1~Q8 전부 권고 ⓐ("권고대로") · Q4 는 정상 상태 문구를 `전 거래일 종가 기준` 으로 지정** → 위 Q4 행이 개정안이다(2상태 · 다음 자료가 개장 전에 교체되므로 하루 내내 `전 거래일` · 사용자 판정). 열린 질문 0.

---

## §4. 규칙 — 산출 (`scripts/sector-map.mjs::runSectorMapKrx`)

### A. 실행 조건 (앞에서 멈추면 KRX 0건 · 파일 무접촉)

A1. **대상일** `target = previousTradingDay(now)`(KST 오늘 이전 마지막 거래일 · `now` 주입). 요일 제한 없음(Q2). `previousTradingDay` 가 던지면(달력 표 문제) 결과 `ERROR` · 파일 무접촉.
A2. **키:** `process.env.KRX_API_KEY` 가 비면 결과 `NO_KEY`(최종) · KRX 0건. ⛔ 키 값을 로그·결과·예외·파일 어디에도 싣지 않는다(존재 여부만).
A3. **이미 있음:** 기존 `state/sector-map.json` 이 `source.provider === 'KRX'` **이고** `asOfDate === target` 이면 결과 `ALREADY`(최종) · KRX 0건 · 파일 무접촉. 손상·부재·KIS 시절 문서는 "없음".
A4. **마스터:** DH B1 그대로(`readMaster` · `MASTER_MISSING` 이면 최종 · `MASTER_OLD`·`TICKER_FORMAT` 경고). KOSPI100 행 0 → `NO_STOCKS`(최종).
A5. ⛔ KIS 를 부르지 않는다 — `sector-map.mjs` 소스에 `engine/kis/**` import 0 · `acquire`·`getToken`·`limiter` 0(G-DK7). ⓘ `core-monthly.mjs`(마스터 경로·압축 해제 재사용 · §1.2)를 거친 **전이 로드**는 DH 때부터 있던 상태로 수용한다 — limiter 모듈 로드(stderr 1줄)뿐 KIS 호출 0(DK-1 리뷰 권고 기록 · 분리는 필요해지면 별도). ⛔ `runningDaemonPid`·편성 락으로 거부하지 않는다(KRX 는 데몬과 경쟁하지 않는다).

### B. 판독 순서 (⛔ 바꾸지 마라)

B1. **KRX 요청 1건 함수 `krxGet(path, basDd)`** — `fetchImpl(url, { headers: { AUTH_KEY: key, Accept: 'application/json' }, signal: AbortSignal.timeout(httpTimeoutMs('KRX_TIMEOUT_MS', 15_000)) })` · 재시도 없음(재시도는 GUI 의 다음 시도). 실패 사유 문자열은 `e.name` · HTTP 상태까지만 — ⛔ URL·헤더·응답 본문을 싣지 마라(본문이 키를 메아리칠 수 있다 · 프로브 `errorBody` 마스킹 선례). 비 JSON·`OutBlock_1` 비배열 → `BAD_RESPONSE`.
B2. **종목(`sto/stk_bydd_trd` · 1건):** 0행 → 결과 `NOT_PUBLISHED`(재시도 대상) · **지수 호출 안 함** · 파일 무접촉. 네트워크·타임아웃·HTTP≠200 → `FETCH_FAILED`(재시도 대상).
B3. **날짜 검증:** 모든 행의 `BAS_DD === target(YYYYMMDD)` — 하나라도 어긋나면 `BAD_RESPONSE`(재시도 대상 · 파일 무접촉 · 지수 호출 안 함). ⛔ 어긋난 행만 빼고 쓰지 마라.
B4. **지수(`idx/kospi_dd_trd` · 1건):** 0행·실패·`BAS_DD` 불일치 → 같은 사유(`NOT_PUBLISHED`·`FETCH_FAILED`·`BAD_RESPONSE`)로 **전체 미작성**(all-or-nothing · 두 서비스가 같은 시각에 게시됨이 관측됐다 · 띠 없는 지도를 쓰면 `ALREADY` 로 그날 띠가 영영 비어 남는다).
B5. **종목 행(순수 함수 `krxStockRow(m, r)`):** KOSPI100 마스터 행 `m` 을 `ISU_CD === m.ticker` 로 찾는다. 없으면 제외 + 경고 `NOT_IN_KRX`(건수·티커).
   - 숫자 판독은 **엄격**(순수 함수 `krxNum(v)` 1벌): DK-0 ⓑ 형식만 받는다(쉼표 천 단위 구분이 관측되면 그 형식만 허용) · 그 밖·`''`·`'-'`·`null` → `null`. ⛔ `Number('')`=0 · `|| 0` 세탁 금지.
   - **크기:** `marketCapKRW = krxNum(MKTCAP)` 가 유한 양수면 그 값(Q6) · 아니면 제외 + `NO_SIZE`. ⛔ 상장주수×종가로 메우지 마라.
   - **색:** `close = krxNum(TDD_CLSPRC)` · `changePct = krxNum(FLUC_RT)` **그대로**(⛔ 재계산·반올림 금지 · 약관 §6③). 둘 중 하나라도 `null` 이면 `close = changePct = null` · `closeReason = 'KRX_NO_VALUE'`(회색 · 경고 `KRX_NO_VALUE` 건수).
   - 이름: `ISU_NM`(DK-0 ⓐ 확인 칸) → 없으면 마스터 이름.
   - 출력 행 모양은 현행 그대로(`ticker`·`name`·`k200`·`krx`·`marketCapKRW`·`close`·`changePct`·`closeReason`) — 옛 GUI·웹이 그대로 그린다.
   - 포함 종목 0 → `NO_STOCKS`(최종 · 파일 무접촉).
B6. **업종 띠(순수 함수 `krxBand(rows)`):** 고정 표 `KRX_SECTORS`(§1.3.1 · `Object.freeze` · 24항목 `{ code, idxName }`)의 각 항목을 `IDX_NM === idxName` **정확 일치**로 찾는다(⛔ 포함 관계·정규화 매칭 금지). 없으면 그 칸 생략 + 경고 `BAND_MISSING`(건수·이름). 행 = `{ code, name: idxName, changePct: krxNum(FLUC_RT), tradeValueMillionKRW: krxNum(ACC_TRDVAL) / 1e6 }`(빈 값 → `null`).
B7. **업종 이름(`krxSectors`):** 마스터 `krx` 코드 → `KRX_SECTORS` 의 `idxName` → 없으면 `업종 <코드>`. ⛔ 직전 파일 이름 승계(DH B6 의 2순위)를 쓰지 마라 — 옛 파일의 KIS 표기가 KRX 목록에 섞인다(U3 원천 혼합).
B8. **쓰기:** `writeSectorDoc` 1곳(원자적) · §4 C 스키마.
B9. **결과:** 썼으면 exit 0, 그 밖 1. stdout 마지막 줄 `SECTOR_MAP_RESULT {"written":bool,"reason":<null|사유>,"asOfDate":"YYYY-MM-DD"|null,"stocks":n}`. 사유 닫힌 집합: 최종 = `ALREADY`·`NO_KEY`·`MASTER_MISSING`·`NO_STOCKS` · 재시도 = `NOT_PUBLISHED`·`FETCH_FAILED`·`BAD_RESPONSE`·`ERROR`. **KRX 가 거부한 인증(HTTP 401 관측 · 403 함께)** 은 `KEY_REJECTED`(최종 · 후보 `DL` 연결점 · 로그 1줄).

### C. 스키마 (`schema: 1` 유지 · 옛 GUI 의 `sectorMap.ts::shapeOk` 통과 모양)

```jsonc
{
  "schema": 1,
  "phase": "CLOSE",                       // 옛 화면이 '장후 종가' 로 그린다(거래소 확정 종가라 참이다)
  "asOfDate": "2026-11-02",               // = 대상일(전 거래일) — ⛔ 만든 날이 아니다
  "staleAfter": "2026-11-04",             // Q4 · nextTradingDay(asOfDate) 의 다음 날 — 이 날까지 `전 거래일 종가 기준` · 뒤엔 배지
  "generatedAt": "2026-11-03T00:21:40.000Z",
  "source": { "provider": "KRX", "masterMTime": "…", "bandAt": "<지수 응답 시각 ISO>" },
  "k200Sectors": [], "krxSectors": [], "stocks": [], "band": [], "warnings": []
}
```

- `priceAt` 없음. `closeReason` 닫힌 집합에 `KRX_NO_VALUE` 추가. 경고 코드 추가: `NOT_IN_KRX`·`KRX_NO_VALUE`·`BAND_MISSING` (`CLOSE_UNVERIFIED`·`BAND_*` KIS 계열 코드는 더 이상 생기지 않는다).
- ⛔ `schema` 를 올리지 마라(옛 GUI 가 지도를 지운다 · DI Q3).
- ⛔ KRX 응답의 다른 필드(시가·고가·저가·거래량·소속부 등)를 문서에 싣지 마라(Q7 · 화면이 쓰지 않는다).

---

## §5. 규칙 — GUI 트리거 · 화면

### H. 아침 트리거 (`gui/main/sectorDaily.ts`)

H1. 자체 `setInterval` 60초(⛔ `premarket.ts` 에 타이머를 더하지 마라 — `G-AH7`) + 등록 직후 1회. GUI 가 꺼져 있으면 안 돈다.
H2. **순수 함수 `decideSectorDaily(cal, now, st)`** → `'fire' | 'cap' | null`(`cap` = 오늘 상한 도달 → 호출부가 로그 1줄 뒤 그날 끝), 전부 참일 때 `fire`:
   - `st.running` 거짓 · `st.doneDate !== 오늘(KST)`
   - KST 분 ≥ `STAGE_TIMES[0]` 의 분 환산(`premarket.ts` import · ⛔ `08:00`·`0800`·`480` 리터럴 금지)
   - `st.lastAttemptMs === null` 또는 `now − st.lastAttemptMs ≥ SECTOR_KRX_RETRY_MS`(= 10분 · 간격 상수이지 시각 리터럴이 아니다)
   - `st.attempts < SECTOR_KRX_MAX_ATTEMPTS`(= 12 · 오늘 시도 수 · 횟수 상한이라 시각 리터럴이 생기지 않는다 · 늦게 켠 날은 첫 시도에 끝난다) — 상한에 닿으면 그날 `null`(로그 1줄 `오늘 시도 상한 12회 — 내일 다시`)
   - 요일 제한 없음(Q2) · 늦게 켠 날도 즉시(Q3).
H3. **spawn:** `childProc.ts::run` 으로 `node --env-file=<data>/.env scripts/sector-map.mjs` · env `{ ELECTRON_RUN_AS_NODE: '1', STOCK_ROOT: roots.data }` · kill 상한 `SECTOR_DAILY_TIMEOUT_MS`(60초 · KRX 2건 × 15초 + 마스터 판독). ⛔ `KIS_LIMITER_ROLE`·`TRADING_MODE`·`KIS_BASE_URL` 을 넣지 마라(KIS 경로가 아니다 · `G-BG7` 허용 목록이 limiter 1파일로 돌아간다).
H4. **결과 처리:** 시도 직전 `lastAttemptMs = now` · `attempts += 1`(실행이 길어도 다음 폴링이 겹쳐 쏘지 않는다) · `running` 은 첫 await 이전에 동기적으로 세운다. 결과 줄 `written === true` 또는 사유 ∈ 최종 집합 → `doneDate = 오늘`. 결과 줄 없음·깨짐·재시도 사유 → 다음 간격에 재시도. 날짜가 바뀌면 `attempts = 0` 으로 다시 연다(상태 = `doneDate`·`attemptsDate`·`attempts` · 날짜 비교로 리셋).
H5. 결과는 콘솔 로그 1줄(`[gui] 섹터 지도(KRX) → <작성|사유> · 기준일 … · 종목 n`)뿐 — **텔레그램 0건.** 사유 `NOT_PUBLISHED` 는 아침마다 몇 줄 나는 정상이다.
H6. ⛔ 데몬을 켜거나 끄지 않는다 · ⛔ 자동 START 지연 사유·브리핑 `busy` 사유가 아니다 · ⛔ `evaluatePremarketGate` 무접촉(`AH`).
H7. 웹 반영: 파일이 08:55 부팅 전에 생기면 부팅 push(① 줄), 뒤에 생기면 다음 tick(② 줄) — 데몬 `markSectorMapIfChanged` 그대로(엔진 diff 0).

### W. 화면 (GUI · 웹 공통 · 순수 함수 두 사본 + parity)

W1. **`providerOf(doc)`** = `doc.source?.provider === 'KRX' ? 'KRX' : null`.
W2. **기준 줄:** `providerOf === 'KRX'` 이면 `기준일 YYYY-MM-DD · <상태 문구> · 한국거래소 통계정보` — 상태 문구는 W3 `staleOf` 로 고른다(거짓 → `전 거래일 종가 기준` · 참 → `종가 기준` + 배지). **출처 문구 정확히 `한국거래소 통계정보`**(약관 §10③ · U3). 그 밖(전환기 옛 문서)은 현행 `phaseLabel` 그대로(⛔ 옛 KIS 문서에 거래소 출처·`전 거래일` 문구를 붙이지 마라 — 출처 오표기).
W3. **`staleOf(doc, todayIso)`**(Q4) = `typeof doc.staleAfter === 'string'` 이면 `todayIso > doc.staleAfter`, 아니면(옛 문서) `doc.asOfDate !== todayIso`(현행). 배지 문구 `최신 자료 아님` · title `더 새 거래일 자료가 게시됐을 시각이 지났습니다`. ⛔ `전 거래일` 문구를 배지 상태·옛 문서에서 쓰지 마라 · ⛔ 렌더러에서 거래일 판정(휴장일 표·요일 계산·날짜 더하기) 0 — 문자열 비교만.
W4. **빈 화면 문구:** `섹터 지도가 아직 없습니다 — 매일 아침 한국거래소 자료가 게시되면 만들어집니다(.env 의 KRX_API_KEY 필요)`. ⛔ "장 초반"·"장후 정산" 문구 제거(G-DI 문구 게이트 개정 동반).
W5. `closeReasonText` 에 `KRX_NO_VALUE: '거래소 값 없음'` · KRX 문서의 회색 칸 툴팁 접두는 `값 없음(…)`(`unverifiedText` 에 provider 축을 더하지 말고 W2 처럼 호출부가 provider 로 고른다 — 두 사본 같은 규칙).
W6. 그 밖 화면 구성·모바일 축·모션은 DH/DI 그대로. ⛔ 웹 쓰기·구독 0 · 최소 스키마 버전 6 불변.

---

## §6. 불변식

1. **매매 경로 격리(DH 1 · DI 1 개정):** `sector-map.mjs` 를 **import 하는 파일 0**(GUI 는 spawn · settle-day 블록 제거). `engine/` 의 허용 3파일(daemon·mirror map·index)은 불변 · 그 밖 0.
2. **KIS 0:** 섹터 지도 경로의 KIS 호출 = **0건/일**(DH 장후 1 · DI 장중 ~10 반납). `sector-map.mjs`·`sectorDaily.ts` 에 KIS·limiter·guest 흔적 0.
3. **KRX ≤ 2건/성공 · 빈 응답 1건/시도** · 시도 간격 ≥ 10분 · **하루 시도 ≤ 12회(KRX ≤ 13건/일)** · 대상일 지도가 있으면 0건. 정상일 ≈ 2~5건(게시 전 시도 포함).
4. **실패는 아무것도 막지 않는다:** 1단계·브리핑·START·정산·데몬·미러 불변 · 실패 = 직전 지도 유지.
5. **원천 무변형·무혼합:** 종가·등락률·시가총액은 KRX 값 그대로 · 마스터는 소속·분류만 · KIS 값 0 · 부분 응답이면 그 회차 전체 폐기.
6. **키 비노출:** 헤더만 · URL·로그·예외·결과 줄·파일에 키·응답 본문 0.
7. **공유 경로 0(약관 §11②):** KRX 유래 값의 리포 커밋·공용 저장 0 · 테스트 픽스처는 합성값 · 리포의 KRX 유래 문자열은 `KRX_SECTORS` 지수 이름뿐(§1.3.1).
8. **출처 표기:** KRX 문서를 그리는 두 화면 모두 `한국거래소 통계정보`.
9. **알림 0건.**

---

## §7. 토큰·비용 영향 (제0원칙)

- **LLM +0.** **KIS −~11건/일**(DI 승인분 반납 + DH 장후 띠 1). **KRX +2~5건/일**(무료 · 한도 10,000의 0.05% · 하루 시도 상한 12회라 최악 ≈ 13건/일 · 게시 지연·미등재 임시공휴일 포함). Supabase 변화 0(같은 단일 행 · 하루 upsert 1회로 감소). Vercel 0 · 유료 의존성 0.
- ⇒ 비용 증가 없음(감소) — 별도 승인 불요로 판단하나, KRX 는 새 외부 의존이라 판정(§3) 때 함께 확인한다.

---

## §8. 테스트 게이트 (`test-gate` · 값 단언 + 소스 grep 병행 · 판정은 exit code · async 는 `await check`)

### 8.1 신규

| ID | 성질 | 형태 · 역주입 |
|----|------|---------------|
| G-DK1 | 대상일: 화 → 월 · 월 → 직전 금 · 토·일 → 금 · 연휴 뒤 첫 거래일 → 연휴 전 거래일 · 응답 행 하나라도 `BAS_DD ≠ 대상일` → 파일 바이트 불변 + 지수 호출 0 | 값(주입 `now`·`fetchImpl`) · **역주입:** `BAS_DD` 검사 제거 → 빨강 |
| G-DK2 | 0건 경로: 키 없음 → fetch 0 · `NO_KEY` · 대상일 KRX 문서 있음 → fetch 0 + 바이트 불변 · `ALREADY` · KIS 시절 같은 날짜 문서 → 진행 · 마스터 없음 → fetch 0 · 종목 0행 → 지수 fetch 0 + `NOT_PUBLISHED` | 값 · **역주입:** `provider` 조건 제거 → KIS 문서 케이스 빨강 |
| G-DK3 | all-or-nothing: 지수 0행·HTTP 500·타임아웃·비 JSON 각각 → 파일 바이트 불변 + 재시도 사유 | 값 |
| G-DK4 | 키 비노출: 주입 키 `KRX-SECRET-XYZ` 가 요청 URL·포착된 로그 전부·결과 줄·산출 파일에 0회 · 헤더 `AUTH_KEY` 로만 전달 · 오류 본문에 키를 메아리치는 스텁에서도 0 | 값 · **역주입:** 쿼리 `AUTH_KEY` 로 → 빨강 |
| G-DK5 | 값 무변형: `changePct` = `FLUC_RT` 판독값 그대로(재계산·반올림 0) · `marketCapKRW` = `MKTCAP` · 소스에 `sharesK`×가격 산식 0 · `krxNum('')`·`('-')`·`(null)` = null · 하나라도 null → 회색 `KRX_NO_VALUE` · KRX 에 없는 티커 → 제외 + `NOT_IN_KRX` | 값 + grep · **역주입:** `changePct` 를 종가 두 개로 재계산 → 빨강 |
| G-DK6 | 업종 목록: `KRX_SECTORS` 24항목·frozen · 코드 유일 · `금융`·`제조` 포함 · 정확 일치만(이름에 공백 하나 더한 행 → 그 칸 생략 + `BAND_MISSING`) · `includes(`·정규화 매칭 0 · `krxSectors` 이름이 표 밖 코드 → `업종 <코드>`(직전 파일 이름 무시) · `K200_SECTOR_NAME` 11개 = 픽스처의 `코스피 200 <섹터>` 이름 · 거래대금 원→백만원 · 빈 값 → null · `krxNum('1,234.5')` = 1234.5 · `krxNum('12,34')` = null | 값 + grep · **역주입:** B7 에 직전 파일 이름 승계 복원 → 빨강 |
| G-DK7 | KIS 0: `sector-map.mjs`·`sectorDaily.ts` 에 `engine/kis`·`acquire(`·`getToken`·`limiter`·`KIS_LIMITER_ROLE`·`FHKST11300006`·`FHPUP02140000`·`intstock-multprice` 0 · `settle-day.mjs` 에 `sector-map` 0 · `--intraday`·`runSectorMapIntraday` 리포 전역 0(`scripts/analysis/` 제외) · 새 fetch 에 `AbortSignal.timeout(httpTimeoutMs('KRX_TIMEOUT_MS'` | grep(함수 경계 = 진짜 줄바꿈) |
| G-DK8 | 격리(불변식 1): `sector-map.mjs` import 0(리포 전역 · `test-*` 제외) · `engine/` 허용 3파일 불변 | grep(`G-DH1` 개정) · **역주입:** settle-day 에 동적 import 1줄 → 빨강 |
| G-DK9 | GUI 트리거: 시작 시각 1분 전 0 · 시각 정각 fire · 직후 재시도 간격 안 0 · 간격 뒤 fire · 최종 사유(4종 + `KEY_REJECTED`)·작성 → 그날 0 · **12번째 시도 뒤(전부 재시도 사유) 그날 0 · 다음 날 시도 수 리셋 후 fire** · 다음 날 다시 fire · 재시도 사유·결과 줄 없음 → 간격 뒤 fire · 주말 fire(Q2) · 모듈에 `08:`·`0800`·`480` 리터럴 0 · `STAGE_TIMES` import · 알림 호출 0 · `premarket.ts` `setInterval` 여전히 1개 · `runPremarket` 첫 가드 = `running` 단독 | 값(주입 `cal`·`now`·상태) + grep · **역주입:** ① 간격 조건 제거 ② 상한 조건 제거 → 각각 빨강 |
| G-DK10 | 화면 두 사본 동치: `providerOf`·`staleOf`(staleAfter 11-04 에서 11-03·11-04 → false(`전 거래일 종가 기준`) · 11-05 → true(배지) / 필드 없음: 현행 규칙)·상태 문구·`closeReasonText('KRX_NO_VALUE')` · 두 `SectorHeatmap.tsx` 에 `한국거래소 통계정보` 각 1회 이상 · KRX 아닌 문서 렌더 경로에 출처·`전 거래일` 문구 0 · 렌더러 `isTradingDay`·`HOLIDAYS`·`getDay(` 0 | 값(parity) + grep · **역주입:** 웹 사본만 `>` 를 `>=` 로 → 빨강 |
| G-DK11 | 생산자 `staleAfter` 값: 금요일 자료 → 다음 주 화요일 · 연휴 직전 거래일 자료 → 연휴 뒤 첫 거래일 다음 날 | 값 |
| G-DK12 | 산출 파일 외 쓰기 0: `sector-map.mjs` 의 쓰기 호출이 `writeSectorDoc` 1곳뿐 · `cache/` 쓰기 0 | grep |

### 8.2 기존 게이트 개정표 (⛔ 지워서 초록 만들지 마라 — 새 성질로 바꾼다)

| 기존 | 처리 |
|------|------|
| G-DH1 | → G-DK8 로 개정(import 0) |
| G-DH2 · G-DH9 | 유지(분류·마스터 읽기 전용 불변) |
| G-DH3(`closeOf`) · G-DH4(`normalizeBand`) · G-DH6(종목 0) · G-DH7(KIS 배선) | → G-DK5 · G-DK6 · G-DK2(`NO_STOCKS` 바이트 불변) · G-DK7 |
| G-DH5(KIS 게이팅) · G-DH8(settle-day 배선) | → G-DK7(KIS 0 · settle-day 0) |
| G-DI1~3 · G-DI5~7 (장중 산출) | → G-DK2·3·5·7 (대상 소멸 성질은 G-DK7 의 "흔적 0" 이 잠근다) |
| G-DI4 · G-BG7 허용 목록 | 허용 목록 = `engine/kis/limiter.mjs` **1파일**로 복귀 |
| G-DI8 | 렌더러 `phaseOf` 부분 유지 · 장후 문서 `phase: 'CLOSE'` 단언은 KRX 문서로 |
| G-DI9~12 · G-DI17 · G-DI2-cal | 유지(엔진·미러·마이그레이션 불변) |
| G-DI13 · G-DI16 | → G-DK9 |
| G-DI14 · G-DI15 | 유지 + G-DK10 케이스 추가 |
| G-DI18 | 라벨 값(`phaseLabel('JUST_CLOSED')` 에 종가 0) 유지 · 스크립트·GUI main 쪽 grep 은 대상 파일 삭제로 → G-DK7 |

---

## §9. 실물 확인 (구현 커밋 때 실측 대장 ② 에 `DK` 행 추가 · 같은 커밋에서 `DI` 행의 장중 항목 ①②③⑤ 는 **대상 소멸**로 닫는다)

배포 뒤 첫 거래일(GUI 08:00 전 기동):

1. GUI 로그 `[gui] 섹터 지도(KRX) → …` 가 08:00 이후 `NOT_PUBLISHED` 0~n줄 → `작성` 1줄 · **작성 시각 기록**(게시 시각 관측 2일차~ · §10.1).
2. GUI 섹터 탭: 기준일 = 전 거래일 · `전 거래일 종가 기준 · 한국거래소 통계정보` · 배지 없음 · 회색 칸 0 근처 · 종목 수 ≈ 99.
3. 웹 섹터 탭: 데몬 부팅(08:55) 또는 그 뒤 tick 이후 같은 문서 · 출처 문구 · Supabase `sector_map.doc.source.provider = 'KRX'`.
4. 표본 5종목 종가·등락률을 HTS(전일 종가) 와 육안 대조.
5. 그날 15:50 장후 자동 패스 로그에 섹터 지도 줄 **0** · 데몬 로그 장중에 섹터 guest 임대 줄 **0**.
6. 다음 날(또는 토요일) 아침: `ALREADY` 없이 새 기준일로 교체 · 주말엔 토요일 아침 금요일 지도(Q2).

---

## §10. 단계 분해 · 배정

| 단계 | 작업 | 담당 에이전트 |
|------|------|---------------|
| DK-0 | ✅ 2026-11-03 — §1.3 표 · §1.3.1 업종 목록(코드 짝 확정) | — |
| DK-1 | §4 산출 전면 교체(`KRX_SECTORS` = §1.3.1 표 그대로) · settle-day 블록 제거 · G-DK1~8·11·12 · DH/DI 산출 게이트 개정(§8.2) · ARCHITECTURE·COMMANDS·OVERVIEW · DH/DI 스펙 각주 | trading-engineer |
| DK-2 | §5 H 트리거 · `sectorIntraday.ts` 삭제 · `premarket.ts` 정리 · `index.ts` · G-DK9 · G-BG7 복귀 · G-DI13/16 개정 | trading-engineer |
| DK-3 | §5 W 두 사본 · 두 화면 · G-DK10 · parity 케이스 | dashboard-designer |
| 리뷰 | 단계마다. 차단 중심 = `secret:`(키 비노출 — URL·본문) · `guess:`(값 재계산·단위 추정·포함 매칭) · `bug:`(all-or-nothing · 최종/재시도 분류 · 배지 오경보) · `race:`(GUI 중복 발화) | code-reviewer |
| 커밋·배포 | **DK-1~3 한 배포 묶음**(같은 날 · 두 PC) — 화면(DK-3) 없이 산출만 나가면 출처 표기 의무(U3)를 어기고 배지가 매일 켜진다 · 웹은 Vercel 배포가 같은 날 | git-release-manager |

순서: DK-0 → DK-1 → DK-2 · DK-3(DK-1 의 §4 C 스키마 확정 뒤 병행). 판정(§3) 완료 2026-11-03.

---

## 검증 방법

1. `node scripts/test-gate.mjs` — G-DK1~12 ✅ · 개정 게이트 ✅ · 기준선 외 ❌ 0(Linux O-3 1건만 예외).
2. 임시 데이터 루트(`STOCK_ROOT=<tmp>`)에 마스터 zip 픽스처 + 주입 `fetchImpl`(합성 KRX 응답)·`now` 로 `runSectorMapKrx()` → 작성·`ALREADY`·`NOT_PUBLISHED`·`BAS_DD` 불일치 각각 확인 · 키 문자열이 tmp 전체에 0회(`grep -r`).
3. `KRX_API_KEY` 없이 `node scripts/sector-map.mjs` → `SECTOR_MAP_RESULT {…"reason":"NO_KEY"…}` · exit 1 · 외부 요청 0.
4. `npm --prefix gui run build:main` · `build:renderer` 통과 · 웹 `npx tsc --noEmit`(⛔ 로컬 `npm run build` 금지).
5. 실물: §9.

---

## §10.1 실측 기록 (DK-0·실물 확인 때 채운다)

| 항목 | 결과 | 일자 |
|------|------|------|
| 게시 시각(작성 시각) | 11-02 자료 → 11-03 07:40~08:21 사이(사전 관측) | 2026-11-03 |
| 첫 배포일 작성 시각 | — | — |
| HTS 대조 5종목 | — | — |

> 면책: 본 문서는 표시 기능 설계이며 투자 자문이 아닙니다. 모의투자 성과는 실거래를 보장하지 않습니다. 섹터 지도의 종가·등락률·시가총액은 한국거래소 통계정보입니다.
