# 스펙: 섹터 히트맵 탭 (후보 `DH`)

> ⚠️ **`DK` 가 원천·시각을 교체했다(2026-11-03)** — 섹터 지도는 KRX 전 거래일 지도 하루 1장이다([DK 스펙](WORK-2026-11-03-dk-krx-sector-map.md) §4 · §8.2 게이트 개정표). 이 문서의 KIS 산출 규칙(장후 `runSectorMap`·장중 `runSectorMapIntraday`)은 기록이다.
> 상태: **✅ 구현·리뷰·커밋 완료 (2026-10-30 · `ca9ec47` 산출+탭 · `9a51a1d` UI 2·3차 · `b7bc7ea` 돌아가기 버튼 · main 반영)** · ⏳ **실물 확인 대기** — 백로그 실측 대장 ② `DH` 행(첫 장후 자동 패스일 색 칠해진 지도). 확인되면 이 스펙을 `archive/` 로 옮긴다(⛔ 그 전에 옮기지 마라 · 워크플로우 D 5).
> 2026-10-30 첫 실데이터(16:09 재정산): 지도·업종 띠 22칸·드릴다운 정상 · 종목 칸은 16시 이후 재수집이라 전부 회색(BR-2 · Q4 수용 · 정상).
> 계기: 사용자 요청 *"미국 finviz 류 트리맵 히트맵을 국내주식으로"* (2026-10-30)
> 근거 실측: 백로그 [`DG`](WORK-NEXT-backlog.md) 절 · `scripts/analysis/sector-flow-probe.mjs` · `scripts/analysis/sector-master-probe.mjs` (mini_pc · 모의 계좌)
> ⚠️ **표시 전용이다.** 매매 판정 축(엔진·계획·게이트)은 이 데이터를 0줄 읽는다 — `DG` 검증이 섹터 흐름 신호를 *근거 없음* 으로 판정했다.

---

## 목적

GUI 에 **"섹터" 탭**을 신설해 KOSPI100 종목을 **업종별 트리맵**(칸 크기 = 시가총액 · 색 = 당일 등락률)과 **KOSPI 업종 지수 띠**로 장후 하루 1회 보여 준다.

---

## §0. 사용자 결정 (2026-10-30 · 재추론 금지)

| # | 결정 | 비고 |
|---|------|------|
| U1 | **GUI 단독**으로 "섹터" 탭을 만든다(`TabShell` 의 `tabs` 배열 · `gui/renderer/src/App.tsx:188`) | 웹(`frontend/`)은 범위 밖. *GUI ⊇ 웹* 규칙상 GUI 단독은 허용된다. 웹은 후속 후보로만 남긴다(§11) |
| U2 | 범위 = **KOSPI100** | 보유·1단계 후보 포함 여부는 Q2 |
| U3 | 갱신 = **장후 하루 1회 · 종가 기준** · ⛔ 장중 실시간 금지 | `gui/main` 은 KIS 직접 호출 금지(후보 P · `test-gate` 가 지킨다) · 데몬 limiter 공유 불가 |
| U4 | **KOSPI 업종 띠 포함** — KIS `FHPUP02140000` **1건/일** 추가 | **제0원칙 승인 기록:** 2026-10-30 사용자 *"진행하자"* — 장후 KIS 조회 +1건/일(무료 한도 내 · 유료 인프라 0). ⛔ 이 승인은 **1건/일**에 한한다 — 호출 수를 늘리는 변경은 별도 승인 |
| U5 | KOSDAQ 업종 띠는 **범위 밖** | `FHPUP02140000` 이 KOSDAQ 업종 목록을 주지 않는다(DG 실측 — `MRKT_CLS_CODE` 무시 · 파생·해외 지수 혼입) |
| U6 | 색 = **빨강 상승 · 파랑 하락**(국내 관례) | 토큰 `--color-up`/`--color-down`(`gui/renderer/src/shared/index.css` 3테마). 참고 이미지의 초록/빨강은 **따르지 않는다** |

---

## §1. 실측으로 확정된 사실 (재추론 금지 · 원천 = 백로그 DG 절 + 두 probe 스크립트)

### 1.1 분류 원천 — KIS 공개 마스터(앱키 불요 · KIS API 아님)

- `kospi_code.mst` 는 **`core-monthly` 가 이미 매월 받는다**(`scripts/core-monthly.mjs::MASTER_URL` → `cache/master/kospi_code.mst.zip` · 자기검증 통과 시에만 교체). 압축 해제 `unzipFirstEntry`, part2 길이 **227**(`parseMasterFile` 주석 — 228 이면 전 필드가 한 칸 밀린다).
- part2(끝 227자) 칸: 그룹 `[0,2)` · 규모 `[2]` · 지수업종 **대분류 `[3,7)`** · **중분류 `[7,11)`** · 소분류 `[11,15)` · **KOSPI200 섹터 `[18]`** · KOSPI100 `[19]` · KOSPI50 `[20]`.
- 소분류는 전 종목 `0000`(무용). 중분류는 **제조업에만** 채워진다(KOSPI ST 912 중 `0000` 323). KOSPI100 중 중분류 `0000` = **43종**.
- **분류 규칙(확정):** 중분류가 `0000` 이 아니면 중분류, 아니면 대분류 → KOSPI 약 24업종.
- 샘플: `005930`·`000660` 대0027 제조/중0013 전기·전자/K200 `5` · `005380` 중0015 운송장비·부품/K200 `8` · `051910` 중0008 화학/K200 `4` · `035420`·`035720` 대0029 IT 서비스/K200 `B` · `105560` 대0021 금융/K200 `6`.
- KOSPI200 섹터 코드는 `1`~`9`·`A`·`B` 11종 — **코드→이름 대응표는 미확정**(샘플 정황뿐 · 2026-10-30 웹 검색으로도 공식 표 미확인). → **R0-1 로 확정한다. ⛔ 추정 이름을 코드에 박지 마라.**
- 업종 코드와 업종 지수 코드(`bstp_cls_code`)는 **같은 코드 공간**이다(probe 의 `idxcode` 이름 대조 · `0013` = 전기·전자).
- 분류 이상 사례(에코프로(지주)=금융 · 알테오젠=일반서비스)는 **원천 그대로 쓴다** — ⛔ 고치지 마라. 화면이 출처를 밝힌다(R-G9).
- `theme_code.mst`(302 테마 · 종목당 최대 16 겹침)는 묶음으로 부적합 → **범위 밖**.

### 1.2 업종 지수 시세 — `FHPUP02140000` (`inquire-index-category-price`)

- 파라미터(probe 실측 값): `FID_COND_MRKT_DIV_CODE=U` · `FID_INPUT_ISCD=0001` · `FID_COND_SCR_DIV_CODE=20214` · `FID_MRKT_CLS_CODE=K` · `FID_BLNG_CLS_CODE=0`.
- `output2` 행 키: `bstp_cls_code, hts_kor_isnm, bstp_nmix_prpr, bstp_nmix_prdy_vrss, prdy_vrss_sign, bstp_nmix_prdy_ctrt, acml_vol, acml_tr_pbmn, acml_vol_rlim, acml_tr_pbmn_rlim`. 38행에 규모·테마 지수가 섞여 있다. 거래대금 단위 **백만원**.
- **날짜 인자가 없다 = 호출 시점 값.** 장후(데몬 종료 뒤)에 불러야 종가다.

### 1.3 등락률·종가 원천 — KIS +0

- 장후 유니버스 패스(`settle-day.mjs` → `fetch-candles.mjs::fetchUniverseCandles` · W §3)가 KOSPI100 D봉 251봉을 매일 `state/candles/<ticker>.json` 에 갱신한다(`{ ticker, name, updatedAt, periods: { D: [...오래된 것부터] } }`).
- 종가 판정의 **유일한** 소유자는 `engine/summary.mjs::closeOf`(BR-2) — 오늘 D봉 + 앞 봉 유효 + ±30% + 캔들 `updatedAt` 이 KST 오늘 [15:35, 16:00). ⛔ 사본 금지.

### 1.4 시가총액 원천 판정 (기획자 판정)

| 후보 | KIS 호출 | 판정 |
|------|---------|------|
| ⓐ 마스터 상장주수 × 종가 | **+0** (마스터는 core-monthly 가 이미 받는다 · 종가는 캔들) | ✅ **채택** |
| ⓑ `getPrice` 의 `hts_avls`(`status.marketCapKRW`) | **+~100/일** (KOSPI100 전부 시세 조회) | ⛔ 기각 — U4 승인(1건/일) 밖 · 제0원칙 |
| ⓒ `cache/fundamentals-raw/*.json` 의 `marketCapKRW` | +0 | ⛔ 기각 — 1단계 후보·월간 편성 대상만 있고 TTL 30일이라 KOSPI100 전부를 보장하지 않는다 |

상장주수 칸의 **오프셋·단위는 미확정** → **R0-2 로 확정한다. ⛔ 추정 오프셋 금지.**

---

## §2. 변경 대상

| 파일 | 변경 |
|------|------|
| `scripts/sector-map.mjs` | **신규.** 순수 함수(분류·등락률·업종 띠 정규화·조립) + 실행 함수 `runSectorMap()` + CLI |
| `scripts/settle-day.mjs` | 끝(종가 대조 블록 **뒤**)에 `runSectorMap()` 호출 블록 1개 추가(try/catch · Market Pulse 와 같은 규약) |
| `scripts/core-monthly.mjs` | `export const MASTER_PART2_LEN = 227` 추가 후 `parseMasterFile` 의 리터럴 227 두 곳을 그 상수로 교체 — **동작 변경 0**(사본 방지용) |
| `state/sector-map.json` | **신규 산출물**(단일 파일 · 매일 덮어씀 · 이력 없음). 기존 상태 파일 스키마 변경 0 → **마이그레이션 불필요** |
| `gui/main/sectorMap.ts` | **신규.** IPC `sector-map:read`(인자 없음 · 읽기 전용) — `gui/main/marketPulse.ts` 와 같은 꼴 |
| `gui/main/index.ts` · `gui/main/preload.ts` | 핸들러 등록 1줄 · `window.sectorMap.read()` 노출 |
| `gui/renderer/src/shared/lib/treemap.ts` | **신규.** squarified 트리맵 순수 함수 |
| `gui/renderer/src/shared/lib/sectorHeatmap.ts` | **신규.** 묶음 조립·색 강도 순수 함수 |
| `gui/renderer/src/shared/components/SectorHeatmap.tsx` + `.module.css` | **신규.** 탭 본문 |
| `gui/renderer/src/hooks/useSectorMap.ts` | **신규.** IPC 판독 훅 |
| `gui/renderer/src/App.tsx` | `tabs` 배열에 `{ key: 'sector', label: '섹터' }` 1개(위치: `radar` 바로 뒤) |
| `scripts/analysis/sector-master-probe.mjs` | R0-1·R0-2 출력 추가(분석 스크립트 · `test-gate` 미등록 계약 유지) |
| `scripts/test-gate.mjs` (+ 필요 시 `scripts/test-sector-heatmap.mjs`) | §8 게이트 |
| `docs/ARCHITECTURE.md` | §4.10 `state/sector-map.json` 스키마 · §5.2 엔드포인트 표에 `FHPUP02140000` 1행 |

⛔ **만들지 않는 것:** Supabase 테이블·마이그레이션·미러 push(웹 범위 밖) · 텔레그램 알림(0건) · 설정 플래그·환경변수 · 이력 파일 · KOSDAQ 처리 · 테마 묶음 · 차트 라이브러리 의존성.

---

## §3. R0 — 착수 전 실측 (KIS 0건 · 결과는 이 스펙 §10 에 기록 · 실패하면 구현하지 말고 기획자로 되돌린다)

**R0-1 KOSPI200 섹터 코드 → 이름표.**
1. `sector-master-probe.mjs --offline` 에 출력 추가: K200 섹터 코드별(`0`·`1`~`9`·`A`·`B`) KOSPI100 **전 종목 이름**과 종목 수.
2. 사용자에게 그 목록을 보이고 각 코드의 이름을 KRX KOSPI200 섹터지수 정의(11종)와 대조해 **승인받는다**(Q1).
3. 승인된 표만 `scripts/sector-map.mjs::K200_SECTOR_NAME`(동결 객체)에 넣고 주석에 *"2026-MM-DD 사용자 승인 · R0-1"* 을 단다. 표에 없는 코드(`0` 포함)는 `미분류`.

**R0-2 상장주수 칸 오프셋·단위.**
1. 오프셋은 KIS 공식 `koreainvestment/open-trading-api` 의 `stocks_info/kis_kospi_code_mst.py` `field_specs` **누적합**에서 `상장주수`·`기준가`·`시가총액` 3칸을 구한다(part2 시작 기준 · 줄바꿈 1자 보정은 `MASTER_PART2_LEN` 근거와 같다). → **2026-10-30 계산: 70칸 · 폭 합계 227(= part2 길이 일치) · 기준가 [41,50) · 상장주수 [113,128) · 시가총액 [212,221)** — `sector-master-probe.mjs::r0` 가 이 값으로 출력한다(단위 판정은 아래 2·3).
2. probe 로 KOSPI100 전부에 대해 `상장주수 × 기준가` 와 `시가총액(억원) × 1e8` 의 비를 출력한다.
3. **통과 조건:** 단위 계수 `k ∈ {1, 1000}` 중 하나에서 비의 중앙값 ∈ [0.98, 1.02] **이고** 100종 중 ≥ 95종이 ±3% 이내. 그 `k` 가 단위다(천주 여부).
4. 불통과 → 구현 중단 · 기획자 보고(ⓒ 등 대안 재판정).

**R0-3 업종 띠 부호.** mini_pc 의 기존 덤프 `cache/sector-flow/sector-flow-*.json`(KIS 재호출 0)에서 `prdy_vrss_sign` ∈ {4,5} 행의 `bstp_nmix_prdy_ctrt` 가 음수 문자열인지 확인 · 기록. (규칙 B4 의 부호 정합 검사는 결과와 무관하게 넣는다.)

**R0-4 규모 확인.** KOSPI100 중 6자리 숫자 티커 수(`/^\d{6}$/` · `fetch-candles.mjs::universeTickers` 와 같은 필터) · 중분류 `0000` 수(43 재확인) · 분류 후 업종 수를 기록.

---

## §4. 규칙 — 산출 (`scripts/sector-map.mjs`)

### A. 실행 위치·조건

A1. **호출 위치는 `settle-day.mjs` 끝 1곳이다** — 종가 대조 블록(BR-2 R4) **뒤**, `--no-candles` 분기 **밖**. 동적 import + try/catch, 실패는 경고 1줄(`⚠️ 섹터 지도 실패 (정산 결과에는 영향 없음): …`) · **settle-day exit code 불변**. 수동 복구용 CLI `node --env-file=.env scripts/sector-map.mjs` 도 같은 `runSectorMap()` 을 부른다.
   - 근거: Market Pulse(후보 X)·신호 채점(T-3)과 같은 *"표시용 장후 수집"* 자리이고, 장후 자동 패스(Y-5)·수동 정산 버튼·명령줄 정산이 **모두** 이 경로를 지난다. `gui/main/postmarket.ts` 는 **변경 0**(마커 스키마·래치·단계 표·텔레그램 요약 불변).
   - ⚠️ Y-5 조항 *"엔진 스크립트 3종을 자동화 때문에 고치지 마라"* 와 충돌하지 않는다 — 이 변경은 자동화 목적이 아니고 멱등·모드·락 판정을 건드리지 않는다. ⛔ 이 블록에서 settle-day 의 기존 변수(`positionsData`·`DRY_RUN` 등)를 바꾸거나 early return 하지 마라.
A2. **날짜 조건:** `targetDate`(settle-day 의 정산일) ≠ KST 오늘 **또는** `isTradingDay(오늘)` 거짓 → **전부 생략**(파일 무접촉 · 로그 1줄). 업종 띠는 날짜 인자가 없어 과거일 정산에 오늘 값이 섞이기 때문이다.
A3. **드라이런 축 없음.** 시장 사실이라 파티션을 가르지 않는다(`core-monthly` 와 같은 결) — `--dry-run` 정산도 같은 `state/sector-map.json` 을 쓴다. ⛔ `sector-map.dryrun.json` 을 만들지 마라.

### B. 판독 순서 (⛔ 순서를 바꾸지 마라 — KIS 호출은 맨 마지막이다)

B1. **마스터:** `cache/master/kospi_code.mst.zip` 을 **읽기만** 한다(`unzipFirstEntry` · euc-kr · `MASTER_PART2_LEN`). 없음·해제 실패 → `MASTER_MISSING` 으로 **전부 생략**(파일 무접촉). ⛔ 마스터를 새로 다운로드하지 마라 · ⛔ `cache/master/` 에 쓰지 마라(소유자 core-monthly · `fetch-candles.mjs` 규칙 7 과 같은 결). 근거: 같은 마스터가 없으면 유니버스 캔들도 없어 지도가 어차피 불가능하다.
   - zip `mtime` 이 45일보다 오래면 경고 `MASTER_OLD`(계속 진행).
   - 행 선택: part2 `[19] === 'Y'`(KOSPI100) **이고** 티커가 `/^\d{6}$/`. 아닌 KOSPI100 행은 `TICKER_FORMAT` 경고 건수로만 센다.
B2. **분류(순수 함수 `krxSectorCode(big, mid)`):** `mid` 가 `/^\d{4}$/` 이고 `'0000'` 이 아니면 `mid`, 아니면 `big` 이 `/^\d{4}$/` 이고 `'0000'` 이 아니면 `big`, 아니면 `null`(=`미분류`). K200 섹터 = part2 `[18]` 그대로(이름은 R0-1 표 · 없으면 `미분류`).
B3. **종목 행:** 각 종목의 캔들 파일을 읽는다(손상 = 부재).
   - **등락률:** `closeOf({ lastPrice: null, avgPrice: null }, D, 오늘YYYYMMDD, updatedAt)` 를 **그대로** 부른다. `source === 'CANDLE'` 일 때만 `close = 결과.price` · `prevClose = D[D.length-2].close` · `changePct = round2((close − prevClose) / prevClose × 100)`. 아니면 `changePct = null`, `closeReason = 결과.reason`(경고 `CLOSE_UNVERIFIED` 건수). ⛔ `1535`·`1600`·`±30%` 를 이 파일에 다시 쓰지 마라.
   - **크기:** `marketCapKRW = 상장주수 × k × sizePrice`, `sizePrice` = D 마지막 봉 `close`(날짜 무관 · `typeof === 'number'` 유한 양수). 상장주수가 유한 양의 정수가 아니거나 `sizePrice` 가 없으면 **그 종목 제외**(`NO_SIZE` 건수). ⛔ 크기를 균등·추정값으로 메우지 마라. (크기는 느리게 변하는 규모 표시라 색과 달리 종가 판정을 요구하지 않는다.)
   - 이름: 캔들 파일 `name` → 없으면 마스터 이름.
B4. **포함 종목이 0 이면 파일을 쓰지 않는다**(옛 파일 유지 · `fetch-market-pulse` 의 *"전 소스 실패 → 덮지 않는다"* 와 같은 결). 이 경우 KIS 호출도 하지 않는다.
B5. **업종 띠(KIS 1건 · 마지막):**
   - 생략 조건(→ `band: null` + 경고): `runningDaemonPid()` 가 값을 반환(`BAND_SKIPPED_DAEMON` · fetch-candles·Market Pulse 와 같은 규약) · KST 현재 < 15:40(`BAND_TOO_EARLY`).
   - 호출: `engine/kis/limiter.mjs::acquire()` → `fetch(..., { signal: AbortSignal.timeout(httpTimeoutMs('KIS_QUOTE_TIMEOUT_MS', 5_000)) })`. 재시도 없음. 실패(네트워크·타임아웃·HTTP≠200·`rt_cd≠'0'`·`output2` 비배열) → `band: null` + `BAND_FAILED`(사유는 `e.name`/HTTP 상태/`msg1` 까지 · 헤더·앱키를 싣지 않는다).
   - 행 필터: `bstp_cls_code` 가 `0005`~`0030` 이고 `0021`(금융 상위 집계)·`0027`(제조 상위 집계)이 **아닌** 행 → KOSPI 산업 22업종(DG 검증 설계와 같은 집합).
   - 행 정규화: `changePct = Number(bstp_nmix_prdy_ctrt)`(유한하지 않으면 `null`) · **부호 정합:** `prdy_vrss_sign` ∈ {`4`,`5`} 인데 `changePct > 0`, 또는 ∈ {`1`,`2`} 인데 `changePct < 0` 이면 그 행 `changePct = null` + `BAND_SIGN_MISMATCH`. `tradeValueMillionKRW = Number(acml_tr_pbmn)`(유한·≥0 아니면 `null`).
B6. **업종 이름:** 업종 코드 → 이름은 ① 오늘 업종 띠 응답 `output2` 전체(38행 · 필터 전)의 `hts_kor_isnm` ② 없으면 **직전 `state/sector-map.json` 의 `krxSectors[].name`** ③ 없으면 `업종 <코드>`. (⛔ `idxcode.mst` 다운로드 경로를 새로 만들지 않는다 — 이름 하나에 새 아웃바운드·캐시 관리가 붙는 것보다 기존 응답·직전 파일이 싸다.)
B7. **쓰기:** `engine/state.mjs::writeJSON(statePath('sector-map.json'), …)`(mkdir → tmp → rename · 원자적).

### C. 산출물 스키마 — `state/sector-map.json` (`schema: 1`)

```jsonc
{
  "schema": 1,
  "asOfDate": "2026-10-30",              // KST 정산일 = 오늘
  "generatedAt": "2026-10-30T07:01:12.000Z",
  "source": {
    "masterMTime": "2026-10-02T07:40:00.000Z",  // cache/master/kospi_code.mst.zip mtime
    "bandAt": "2026-10-30T07:01:11.000Z"        // 업종 띠 호출 시각 · band null 이면 null
  },
  "k200Sectors": [{ "code": "5", "name": "…R0-1 승인 이름…" }],   // 등장한 코드만 · 미승인/0 은 name "미분류"
  "krxSectors":  [{ "code": "0013", "name": "전기·전자" }],        // 등장한 업종만
  "stocks": [{
    "ticker": "005930", "name": "삼성전자",
    "k200": "5", "krx": "0013",            // krx null = 미분류
    "marketCapKRW": 0,                     // 정수(원)
    "close": 0, "changePct": 1.23,          // closeOf 가 CANDLE 일 때만 · 아니면 둘 다 null
    "closeReason": null                     // null | 'NO_TODAY_BAR' | 'COLLECTED_EARLY' | 'COLLECTED_LATE'
  }],
  "band": null | [{ "code": "0013", "name": "전기·전자", "changePct": -0.42, "tradeValueMillionKRW": 1234567 }],
  "warnings": [{ "code": "CLOSE_UNVERIFIED", "count": 3, "message": "종가 미검증 3종목 — 회색 표시" }]
}
```

경고 코드(닫힌 집합): `MASTER_OLD` · `TICKER_FORMAT` · `NO_SIZE` · `CLOSE_UNVERIFIED` · `BAND_SKIPPED_DAEMON` · `BAND_TOO_EARLY` · `BAND_FAILED` · `BAND_SIGN_MISMATCH`. (`MASTER_MISSING`·날짜 조건은 파일을 쓰지 않으므로 로그로만.)

---

## §5. 규칙 — GUI

G1. **IPC:** `gui/main/sectorMap.ts` 가 `dataRoot/state/sector-map.json` 을 읽어 그대로 반환. 없음·파싱 실패·`schema !== 1` → `null`. 인자 없음(경로 주입 표면 0) · ⛔ 쓰기·mkdir·rename 0 · ⛔ KIS·`engine/kis` import 0 · ⛔ `initMirror`·하트비트 접촉 0(`marketPulse.ts` 주석과 같은 이유) · ⛔ 드라이런 파일 분기 없음(애초에 없다).
G2. **훅:** `useSectorMap()` — 섹터 탭이 마운트될 때 1회 + 마운트 중 60초 간격으로 IPC 재판독(네트워크 0). 재빌드 없이 장후 결과가 반영된다.
G3. **탭:** `App.tsx` `tabs` 에 `{ key: 'sector', label: '섹터' }` — `radar` 바로 뒤. 안전 표시(`StatusBar`·`SafetyBanners`)는 `TabShell` 고정 헤더가 소유하므로 **탭에 달지 않는다.**
G4. **배치(위→아래) — 2026-10-30 사용자 요청 2차로 고침:** ① 기준일 줄 ② 업종 띠 ③ 트리맵. 범례·출처 줄·경고 목록·`Disclaimer` 는 화면에서 **제거**(면책은 운용 원칙 탭에 한 번만 — 2026-08-25 지시 · App.tsx rules 탭 주석). `SectorHeatmap` 은 `disclaimer` prop 이 없다. **3차:** 업종 띠 제목 줄·섹터 화면 하단 힌트 줄 제거. **바깥 카드 없음(3차):** 업종 띠와 트리맵 모두 감싸는 카드 상자(패딩·테두리·배경·블러) 없이 탭 배경 위에 바로 놓인다 — 줌 틀(`mapFrame`)은 `overflow:hidden` 투명 틀뿐이고 블러·유리 페이드 규칙도 이 화면에는 없다. 데이터 없음 문구(G5)는 카드 없이 여백만 준다.
G5. **기준일 줄:** `기준일 YYYY-MM-DD (장후 종가)`. `asOfDate !== kstToday()`(`shared/lib/format.ts`) 이면 배지 `오늘 자료 아님`. ⛔ 거래일·장 국면 판정을 렌더러에 넣지 마라(AH 조항 — 렌더러 달력 판정 금지). 데이터 `null` 이면 본문 대신 `섹터 지도가 아직 없습니다 — 장후 정산이 끝나면 생깁니다` 1줄.
G6. **업종 띠 (2026-10-30 사용자 요청 2차 — 1줄 마키):** `band` 를 `changePct` 내림차순(null 은 끝 · 동률은 코드 오름차순)으로 **1줄 얇은 칸** `제약 +4.90%`(업종명 + 등락률 한 줄). 내용을 두 벌 이어 붙여 왼쪽으로 무한 루프(한 바퀴 = 칸 수 × 1.5초, 40~60초 clamp · 호버 시 정지(키보드 사용자의 정지 수단은 OS 동작 줄이기 = reduce · 띠 안에 포커스 요소가 없어 `:focus-within` 정지는 두지 않는다)) · 양 끝은 `mask-image` 투명 그라데이션(`-webkit-` 동반) · 복제본은 `aria-hidden="true"`. 색 = G8 · `title` 툴팁에 거래대금. `prefers-reduced-motion: reduce` → `animation: none` + 복제본 숨김 + 가로 스크롤. `band === null` → `업종 지수 없음 — <경고 메시지>` 1줄. 모션 선언은 `SectorHeatmap.module.css` 의 keyframes 3종(`sectorZoomIn`·`sectorZoomOut`·`sectorMarquee`)뿐이며 G-AT2 ⓑ 가 그 파일 하나에 한해 좁게 허용한다(번지면 빨강). **2026-10-30 사용자 요청 3차:** 띠를 감싼 카드 상자(패딩·테두리)는 없애고 옅은 토큰 배경의 얇은 띠 한 줄만 둔다 · 제목 줄은 없고 `role="region"`+`aria-label`(`KOSPI 업종 지수 (등락률 순)`)이 대신한다.
G7. **트리맵 — 두 화면(드릴다운 · 2026-10-30 사용자 요청 *"대분류 영역을 클릭시 중분류로 된 화면으로 · 다시 대분류로 돌아갈 수도"*):**
   - **전체 화면(기본):** 큰 묶음 = K200 섹터 11종(`stocks[].k200` · 이름은 `k200Sectors`) · 그 안에 **종목 칸을 바로** 배치(KRX 업종 소묶음 없음 — 칸이 작아지는 것을 막는다). 섹터 머리 띠 = `섹터명 · 시총가중 등락률`. **3차(2026-10-30 사용자 요청):** 섹터 사각형은 squarify 배치 뒤 사방 `0.4rem/2` 씩 안쪽으로 줄여 **간격을 둔 둥근 카드**(`--radius-card`)로 그린다(면적 왜곡 = 간격 크기만큼만) · 카드 안 여백 3px · 종목 칸 `--radius-sm`·1px 틈. 섹터 화면의 업종 소묶음도 같은 카드 스타일. 호버·줌 원점(= 카드 중심)은 그대로. 바깥 카드 상자는 없다(3차).
   - **섹터 화면(드릴다운):** 전체 화면에서 **섹터 영역(머리 띠·안쪽 종목 칸 어디든) 클릭** → 그 섹터가 트리맵 영역 전체를 차지하고, 안쪽을 KRX 업종(`krx` · null 은 `미분류`) 소묶음 → 종목 칸으로 다시 배치. 소묶음 머리 띠 = `업종명 · 시총가중 등락률`.
   - **돌아가기 (2026-10-30 사용자 요청 2차):** 경로 줄 `전체 › <섹터명>` 과 `← 전체` 버튼은 **없앤다.** 섹터 화면에서만 트리맵 **우상단** 안쪽에 떠 있는 오버레이 버튼 `← <섹터명>`(`position:absolute` · 반투명 토큰 배경 · 블러 없음 · `aria-label="전체 섹터로 돌아가기"` · 진입 시 포커스 이동) — 클릭·Enter/Space·`Esc` 모두 전체 화면으로. 전체 화면에는 버튼 없음. 소묶음·섹터 머리 띠는 `이름 +등락률` 을 **이름 바로 옆**에 붙인다(말줄임은 이름 쪽). 전체 화면의 머리 줄("전체" · 안내 문구)도 제거. 전환은 줌 애니메이션(클릭한 섹터 중심에서 확대 · 복귀는 반대 · `--motion-tab-ms` · transform/opacity 만 · reduce 시 즉시). 호버: 전체 화면은 섹터 영역 전체, 섹터 화면은 종목 칸이 `brightness(1.12)`. **3차:** 전체로 복귀하면 진입했던 섹터 카드(`role=button`)로 포커스를 돌려준다(`preventScroll`) · `Esc` 는 `e.defaultPrevented` 이거나 `[aria-modal="true"]`·`dialog[open]` 이 있으면 무시한다.
   - 상태는 렌더러 로컬(`useState` 의 선택 섹터 코드 · 저장 안 함). 60초 재판독 뒤 선택 섹터가 데이터에 없으면 전체 화면으로 되돌린다. 업종 띠(G6)는 두 화면 모두 그대로 보인다(드릴다운 대상 아님).
   - 접근성: 섹터 영역은 `role="button"` · `tabIndex=0` · `Enter`/`Space` 로도 진입 · `aria-label="<섹터명> 섹터 자세히 보기"`.
   - 시총가중 등락률 = 순수 함수 `weightedChangePct(stocks)` = Σ(`marketCapKRW`·`changePct`) ÷ Σ`marketCapKRW` (**`changePct` null 종목은 분자·분모 모두 제외** · 남는 종목 0이면 `null` → 머리 띠에 `—`). 화면 계산 · 산출물 스키마 변경 없음.
   - 가중치 = `marketCapKRW`. 묶음 가중치 = 자식 합. 각 단계 입력은 가중치 내림차순(동률은 코드/티커 오름차순)으로 정렬 — 결정론.
   - 배치 = **squarified**(Bruls·Huizing·van Wijk 2000) 순수 함수 `squarify(items, rect)` 를 단계마다 재귀 적용. 컨테이너 폭은 `ResizeObserver` · 높이 `max(28rem, 60vh)`. 큰 묶음 머리에 이름 띠(높이 1.25rem)를 떼고 안쪽을 배치.
   - **의존성 추가 0** — 사다리 3~6번: `gui/package.json` 에 차트·트리맵 라이브러리가 없고 squarify 는 수십 줄짜리 순수 함수다.
   - 칸 표시: 폭 ≥ 4.5rem **이고** 높이 ≥ 2.2rem 이면 종목명 + 등락률, 아니면 글자 없음. 모든 칸에 `title` 툴팁: `이름(티커) · K200 섹터 · KRX 업종 · 등락률 · 시총 N조 M억원` (등락률 null 이면 `종가 미검증(<CLOSE_REASON 사유>)` — 사유 문구는 `closeReason` 코드별 짧은 한국어 3종을 화면이 갖는다 · ⛔ 엔진 `CLOSE_REASON_KO` 를 렌더러로 import 하지 마라(번들 경계)).
   - **종목 칸** 클릭 동작: 전체 화면에서는 위 섹터 진입(섹터 영역의 일부) · 섹터 화면에서는 **없음**(v1 · Q3 — 툴팁만).
G8. **색 척도(고정):** `HEATMAP_SCALE_PCT = 3`. `changePct === null` → 중립 회색(`--color-flat` 저채도 혼합). `changePct === 0` → 중립. 그 밖은 `t = min(|changePct|, 3) / 3`, 기준색 = 양수 `--color-up` · 음수 `--color-down`, 배경 = `color-mix(in srgb, 기준색 (20% + 80%·t), var(--color-surface))`. 글자색 대비 4.5:1 은 3테마(라이트·다크·그 밖 테마 토큰 블록 전부)에서 디자이너가 확인한다. ⛔ 초록 계열·hex 리터럴 금지(토큰만).
G9. **범례·출처·경고 (2026-10-30 사용자 요청 2차로 화면에서 제거):** 범례·출처 줄·경고 목록 모두 화면에 없다. 산출물의 `warnings`·`source` 필드는 **유지**(스키마·`sector-map.mjs` 불변) — 회색 칸의 사유는 각 칸 툴팁 `종가 미검증(<사유>)` 이 말하고, 업종 띠 부재 사유는 `BAND_*` 경고를 G6 의 1줄이 읽는다.
G10. CSS 는 rem 직접 값 — ⛔ `--space-*` 토큰 없음(GUI 함정). 모바일 대응 불필요(GUI).

---

## §6. 불변식

1. **매매 경로 격리:** `engine/**` · `scripts/{build-plan,apply-plan,premarket,screen-candidates,decide-regime,market-indicators,rollover-lines,core-monthly}.mjs` 는 `sector-map` 문자열·`state/sector-map.json` 판독 **0**. `sector-map.mjs` 를 import 하는 리포 파일은 `settle-day.mjs` **하나**.
   > ⓘ `DI` 가 개정 — [`DI` 스펙](WORK-2026-11-01-di-web-sector-tab.md) §7 불변식 1(`engine/` 허용 파일 3개 · 웹 전파).
2. **실패는 정산을 막지 않는다:** settle-day exit code·스냅샷·캔들·유니버스·채점·종가 대조 결과 불변. 지도 실패 = 그날 지도 없음(옛 파일 + `오늘 자료 아님` 배지) + 로그 경고.
3. **KIS 는 하루 최대 1건**(업종 띠) · 데몬 생존 시 0건 · 마스터/종목 0 이면 0건(테스트 격리 — 임시 데이터 루트에서 settle-day 를 돌리는 기존 게이트가 네트워크를 타지 않는다).
   > ⓘ `DI` 가 개정 — [`DI` 스펙](WORK-2026-11-01-di-web-sector-tab.md) §7 불변식 2(장후 ≤ 1건 불변 + 장중 ≤ 10건/일 · guest 임대).
4. **종가 판정은 `closeOf` 하나** — 사본 0.
5. **`cache/master/` 쓰기 0** · 마스터 다운로드 0.
6. **`gui/main` 의 KIS 접촉 0 · state 쓰기 0.**
7. **추정 금지:** K200 섹터 이름은 R0-1 승인 표만 · 상장주수 오프셋·단위는 R0-2 통과값만 · 크기 없는 종목은 제외(메우지 않는다) · 미검증 종가는 회색(다른 날 봉으로 메우지 않는다).
8. **알림 0건** — 손절 경보와 같은 채널을 표시 기능이 쓰지 않는다.

---

## §7. 토큰·비용 영향

- **LLM 호출: +0회/일** (전부 결정론 Node 코드).
- **KIS: +1회/일**(장후 · `FHPUP02140000`) — U4 사용자 승인(2026-10-30).
  - ⚠️ 토큰 발급(`/oauth2/tokenP`)은 이 1건에 포함하지 않는다 — 자동 패스에서는 앞선 캔들 수집이 받은 캐시 토큰을 쓰므로 추가 0. 토큰 캐시가 없는 날(`--no-candles` 수동 정산 · 첫 실행)에만 발급 POST 1건이 업종 띠 앞에 더 나간다(리뷰 권고 · 2026-10-30).
- 비 KIS 다운로드 +0(기존 마스터 재사용) · Supabase·Vercel 변경 0 · 유료 의존성 0.

---

## §8. 테스트 게이트 (`test-gate` · 성질 단언 + 배선 grep 병행 · 역주입 확인 필수)

| ID | 성질 | 형태 |
|----|------|------|
| G-DH1 | 매매 경로 격리(불변식 1) — 대상 파일의 `sector-map`/`sectorMap` 0건 · import 하는 파일 = `settle-day.mjs` 하나 | grep · **역주입:** 임시 사본의 `build-plan.mjs` 에 판독 1줄 → exit ≠ 0 확인 |
| G-DH2 | `krxSectorCode` 값: (`0027`,`0013`)→`0013` · (`0021`,`0000`)→`0021` · (`0021`,`    `)→`0021` · (`0000`,`0000`)→`null` · (`abcd`,`0000`)→`null` | 값 |
| G-DH3 | 등락률이 `closeOf` 를 탄다 — 픽스처 오늘 봉 + `updatedAt` 15:45 → `changePct` 계산값 · 16:10 → `null`+`COLLECTED_LATE` · 오늘 봉 없음 → `null`. 소스: `closeOf(` 정확히 1회 · `1535`/`1600`/`CANDLE_CLOSE_TRUST` 리터럴 0 | 값 + grep |
| G-DH4 | 업종 띠 정규화: 필터 결과 코드 집합에 `0021`·`0027`·범위 밖 코드 없음 · 부호 불일치 행 `changePct null` + 경고 · 비수치 → `null` | 값 |
| G-DH5 | KIS 게이팅: ① 데몬 pid 생존 → fetch 주입 호출 0 + `BAND_SKIPPED_DAEMON` ② 마스터 없음 → fetch 0 + 파일 무접촉 ③ `targetDate ≠ 오늘` → 파일 무접촉 ④ 15:40 전 → fetch 0 | 값(주입 `fetchImpl`·`now`·`daemonPid`) |
| G-DH6 | 종목 0 이면 기존 `sector-map.json` 바이트 불변 · 크기 없는 종목은 `stocks` 에 없다(균등 크기로 메우지 않는다) | 값 |
| G-DH7 | 타임아웃·limiter 배선: `sector-map.mjs` 의 KIS fetch 에 `AbortSignal.timeout(httpTimeoutMs(` · 앞에 `acquire()` | grep |
| G-DH8 | settle-day 배선: `sector-map.mjs` 동적 import 1건 · 종가 대조 블록 **뒤** · `--no-candles` 분기 밖 · try/catch 안 | grep(함수 경계 = 진짜 줄바꿈 · `indexOf` −1 이면 실패로 단언) |
| G-DH9 | `cache/master` 쓰기 0 · 다운로드 0: `sector-map.mjs` 에 `MASTER_URL`·`downloadMasterFile`·`cache/master` 쓰기 호출 0 · `MASTER_PART2_LEN` 사용 · `core-monthly.mjs` 의 `slice(-227)`/`> 227` 리터럴 0 | grep |
| G-DH10 | GUI main 읽기 전용: `gui/main/sectorMap.ts` 에 `writeFileSync`·`renameSync`·`mkdirSync`·`kis` 0 · 채널 `sector-map:read` 인자 0 (후보 P 게이트가 이미 `gui/main` 전역 KIS 를 잰다) | grep |
| G-DH11 | `squarify` 값: 면적 합 = 컨테이너 면적(±1e-6) · 전 사각형이 경계 안 · 쌍별 겹침 0 · 같은 입력 → 같은 출력 · 가중치 ≤0/비유한 항목 제외 | 값(`scripts/test-pnl-calendar.mjs` 의 TS 값 테스트 패턴 승계) |
| G-DH13 | 드릴다운: `weightedChangePct` 값 — 시총가중 평균 · `changePct` null 종목은 분자·분모 모두 제외(역주입: 분모에만 넣으면 단언이 빨개지는지) · 전부 null → `null` · 빈 배열 → `null`. 배선 grep — `SectorHeatmap` 에 `Escape` 처리 · 오버레이 돌아가기 버튼(경로 줄 없음) · 섹터 영역 `role="button"` | 값 + grep |
| G-DH14 | 사용자 요청 2·3차 — 범례·머리 줄·출처·경고·면책·`styles.hint`·`styles.cardTitle` 부재 · 마키 복제본 `aria-hidden` · 띠 `role=region`+`aria-label` · reduce 의 `animation: none` · 호버 `brightness` 규칙 · 마스크 · `.groupBtn` 블록 1개 · 섹터 카드 `--radius-card` · 오버레이 버튼 블러 0 · `:focus-within` 정지 0. 모션 선언은 G-AT2 ⓑ 가 `SectorHeatmap.module.css` 한 파일에 한해 허용 목록(keyframes 3종의 속성 ⊂ {opacity, transform} · animation 규칙 4곳 · longhand 는 호버 정지 1건)으로 잰다 | grep · **역주입:** 키프레임에 `min-width`/`inset`·longhand 추가 → G-AT2 ⓑ 빨강 확인 |
| G-DH12 | 색 규칙: `SectorHeatmap.module.css`·`sectorHeatmap.ts` 에 `--color-up`·`--color-down` 사용 · hex 색 리터럴 0 · `--space-` 0 · `HEATMAP_SCALE_PCT = 3` | grep |

게이트 판정은 **exit code** 로만 한다(`Z-1` 조항). async 테스트는 `await check(...)`.

---

## §9. 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| R0-1~R0-4 실측(probe 출력 추가 · 결과 §10 기록 · R0-1 표를 사용자 승인으로 가져오기) | trading-engineer |
| `scripts/sector-map.mjs` · settle-day 호출 블록 · `MASTER_PART2_LEN` · ARCHITECTURE §4.10/§5.2 · G-DH1~DH9 | trading-engineer |
| `gui/main/sectorMap.ts`·preload·index · 훅 · `treemap.ts`·`sectorHeatmap.ts` · `SectorHeatmap` · 탭 등록 · 드릴다운(G7) · 3테마 대비 확인 · G-DH10~DH13 | dashboard-designer |
| 구현 리뷰(`atomic:`·`ratelimit:`·`guess:`·`bug:` 축 중심 · 매매 경로 격리 역주입 확인) | code-reviewer |
| 커밋·배포(사용자 요청 시) · 커밋 때 실측 대장 ② 에 `DH` 행 추가(§9.1) | git-release-manager |

### 9.1 실측 대장에 커밋 시 더할 행 (② 아무 거래일)

- `DH` — 배포 뒤 첫 장후 자동 패스일 · settle-day 로그 `섹터 지도` 줄(종목 수·경고) · GUI 섹터 탭 기준일 = 오늘 · 업종 띠 22칸 · 업종 띠의 전기·전자 등락률이 같은 날 HTS 업종 지수 종가 등락률과 일치(장후 15:50~16:00 실행분) · **늦은 실행일**(GUI 를 18시 이후 켠 날)에 업종 띠 값이 그날 종가 그대로인지(날짜 인자 없는 API 의 저녁 값 확인) · 그날 종목 칸이 `COLLECTED_LATE` 로 회색인 것은 **정상**(BR-2 규칙 승계).

---

## 검증 방법

1. `node scripts/test-gate.mjs` — G-DH1~12 ✅ · 기준선 외 ❌ 0(Linux 의 O-3 1건만 예외).
2. 임시 데이터 루트(`STOCK_ROOT=<tmp>`)에 마스터 zip·KOSPI100 캔들 픽스처를 두고 `node scripts/sector-map.mjs` → `state/sector-map.json` 스키마 확인 · 데몬 pid 파일을 두면 `band: null` + `BAND_SKIPPED_DAEMON`.
3. 임시 루트에서 `node scripts/settle-day.mjs --dry-run --no-candles` → 마스터 없음 로그 1줄 · exit code 기존과 동일 · KIS 0건.
4. `npm --prefix gui run build:main` · `build:renderer` 통과 → GUI 섹터 탭에서 3테마 육안(빨강=상승·파랑=하락 · 회색=미검증 · `오늘 자료 아님` 배지 · `null` 문구).
5. 실물: 장후 자동 패스 1회(§9.1).

---

## §10. 실측 기록 (R0 결과 — 구현자가 채운다)

| 항목 | 결과 | 일자 |
|------|------|------|
| R0-1 K200 섹터 이름표(사용자 승인) | ✅ **승인 2026-10-30**(사용자 *"일단 공식이름으로 진행해"* — 제안 이름표 그대로 · 약칭 없음) — 코드별 KOSPI100 구성(코드 `0`·예상 밖 코드 0건): `1` 현대건설·삼성E&A·삼성물산(3) · `2` 두산·HD한국조선해양·삼성중공업·두산에너빌리티·한화오션 등(11) · `3` 현대제철·POSCO홀딩스·고려아연(3) · `4` LG화학·S-Oil·SK이노베이션·SK·GS·HD현대 등(9) · `5` 삼성전자·SK하이닉스·삼성SDI·LG전자·LG·SK스퀘어 등(13) · `6` KB금융·신한지주·삼성화재·미래에셋증권 등(17) · `7` KT&G·오리온·삼양식품·한국전력·한국가스공사 등(8) · `8` 현대차·기아·현대모비스·코웨이·강원랜드 등(7) · `9` 대한항공·HMM·한화에어로스페이스·LG에너지솔루션 등(13) · `A` 셀트리온·삼성바이오로직스·유한양행 등(7) · `B` NAVER·카카오·SK텔레콤·크래프톤·하이브 등(9). **승인 이름표**(KRX KOSPI200 섹터지수 11종 대조): 1 건설 · 2 중공업 · 3 철강/소재 · 4 에너지/화학 · 5 정보기술 · 6 금융 · 7 생활소비재 · 8 경기소비재 · 9 산업재 · A 헬스케어 · B 커뮤니케이션서비스. ⚠️ 지주사는 자회사 업종으로 분류된다(LG·SK스퀘어 → 5 · SK·GS·HD현대 → 4) — 원천 그대로 둔다 | 2026-10-30 mini_pc `--offline` |
| R0-2 상장주수 오프셋·단위 `k`·통과 비율 | ✅ **통과 · k = 1000** — 상장주수 = **천주** · 시가총액 칸 = **억원** · 유효 100/100 · 비 중앙값 1.0000 · ±3% 이내 **100/100**(k=1 은 중앙값 0.0010 · 0종). 오프셋 기준가 [41,50) · 상장주수 [113,128) · 시가총액 [212,221) | 2026-10-30 mini_pc `--offline` |
| R0-3 `bstp_nmix_prdy_ctrt` 부호 | ✅ **음수 문자열로 온다** — 0013 전기·전자 행 `prdy_vrss_sign` `"5"` · `bstp_nmix_prdy_ctrt` `"-7.03"`(12:08) · `"-5.86"`(12:43) · `bstp_nmix_prdy_vrss` `"-6809.15"` | mini_pc `cache/sector-flow/sector-flow-20261030-1208-vts.json`·`-1243-vts.json` (`--analyze` 출력 · KIS 재호출 0) |
| R0-4 6자리 티커 수 · 중분류 `0000` 수 · 업종 수 | ✅ KOSPI100 100종 · 6자리 숫자 티커 **99** · 중분류 `0000` 43(재확인) · 분류 후 업종 **18개** · 미분류 0. ⚠️ 숫자 아닌 티커 1건 = `0126Z0` 삼성에피스홀딩스(영문 섞인 신규 단축코드) — `/^\d{6}$/` 필터(`fetch-candles.mjs::universeTickers` 와 같음)로 **캔들도 지도도 없이 빠진다**. 지도는 캔들 원천과 같은 필터를 유지하고 제외 1건을 산출물 경고로 남긴다(필터 확장은 캔들 수집 축 변경이라 이 스펙 범위 밖 · 후속 후보) | 2026-10-30 mini_pc `--offline` |

---

## §11. 범위 밖 · 후속 후보

- **웹 섹터 탭** — 미러 테이블·RLS·마이그레이션이 필요하다 → 백로그 **후보 `DI`** 로 등록(2026-10-30 사용자 지시).
- (판정 · 2026-10-30) 섹터 화면에서 좁은 카드가 우상단에 오면 돌아가기 버튼이 그 머리 글자를 가린다(실물 확인) — 사용자 *"그대로 두자"* · 고치지 않는다.
- **KOSDAQ 업종 띠·KOSDAQ 종목** — 업종 코드 원천 미확정(DG).
- **테마 묶음** — 종목당 최대 16 테마 겹침.
- **매매 활용(섹터 강도 신호)** — DG 가 보류·기각. ⛔ 이 파일을 근거로 매매 축에 넣지 마라(재개는 DG 재개 조건만).

---

## §12. 열린 질문 (사용자 판정)

> ✅ **Q2~Q5 판정 (2026-10-30 사용자 *"일단 권장대로 해줘"*):** Q2 = KOSPI100 **만**(보유 테두리 강조 v1 제외) · Q3 = 칸 클릭 **없음**(툴팁만) · Q4 = 늦은 정산일 회색 **수용** · Q5 = 업종 띠 **균등 폭**. 남은 것은 Q1 뿐이다.

- ~~**Q1 (착수 차단)** K200 섹터 코드 → 이름표~~ → ✅ **승인 2026-10-30** — KRX 공식 이름 그대로(§10 R0-1 행). 약칭(예 "IT")은 쓰지 않는다.
- **Q2** 범위를 KOSPI100 **만**으로 둘지(권장) — 보유·1단계 후보 중 KOSPI100 밖 종목은 분류(KOSDAQ 마스터 미보유)·캔들 신선도가 보장되지 않아 넣으려면 원천이 늘어난다. 보유 종목 테두리 강조(KOSPI100 안만)도 v1 에서 빼는 것이 권장.
- **Q3** 칸 클릭 = 없음(툴팁만 · 권장) vs 기존 `CandleChart`(로컬 `candles:read`)를 재사용한 작은 상세 패널.
- **Q4** 늦게 정산한 날(캔들 수집이 16:00 이후)은 BR-2 규칙대로 **종목 칸 전부 회색**이 된다 — 수용(권장 · 애프터마켓 오염 값을 표시하지 않는다) 여부.
- **Q5** 업종 띠 칸 폭 = 균등(권장 · 작은 업종이 사라지지 않는다) vs 거래대금 비례.

> 면책: 본 문서는 표시 기능 설계이며 투자 자문이 아닙니다. 모의투자 성과는 실거래를 보장하지 않습니다.
