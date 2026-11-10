# 스펙: DN-8 — 주도주 L1 모의 편성 (결정론 스펙)

> 상태: **구현·커밋 완료(`049e292` · 2026-11-10) · main 반영(PR #7 병합 `7ce3bae`) · 운영 PC 새 빌드 갱신 2026-11-10 — ⛔ GUI 매핑 미추가 유지(편입 0 · 매매 영향 없음)**(Q9 ⓐ · Q10 ⓐ · Q11 승인 · §2) · ⚠️ **배포가 parity 재대조(§9.3)보다 먼저 났다** — 원래 "배포 전 필수" 였던 §9.3 은 이제 **GUI 매핑 추가 전 필수**로 남는다(설명 안 되는 불일치 1건 = 매핑 차단). 새 빌드의 첫 장후 패스가 KRX 316거래일 백필(632호출 · §9 순서)을 스스로 시작할 수 있다 — 장후 로그로 확인. ✅ mini_pc 새 빌드 갱신 2026-11-10(사용자 확인 · 두 PC 동일 빌드). ✅ **mini_pc parity 재대조 통과 2026-11-10**(§9.3 기록 · `floatTie` 6 · 경계 교차 3 · 설명 안 됨 0). ✅ 리뷰 권고 ② R8-3 구현·main 반영 2026-11-10(`9cb3c55` · PR #10 `095acd8`). 2026-11-10 첫 장후 패스 정상 완료(L1 단계 실패 없음 · 비판정일). ✅ **GUI 매핑 저장 2026-11-10(운영 PC · 사용자 판정)** — 상승·횡보·조정 각 매핑 맨 끝 · 상승 상한 6 유지 + LW 정원 2→1 · 횡보·조정 상한 1→4. 다음 = 백필 완료 확인 · 데몬 확인 · 첫 판정 11-13(금) 장후 · 첫 편입 가능 11-16(월) → 모의 관찰(DN-4 월별 비교) · 리뷰 권고 ①·③ 백로그.
> 요구사항: [DN-8 요구사항](WORK-2026-11-09-dn8-leader-paper.md)(Q1~Q8 확정) · 근거: [DN-6(아카이브)](archive/WORK-2026-11-09-dn6-leader-pead-hypotheses.md) §4·§7-1 · [DN-7(아카이브)](archive/WORK-2026-11-09-dn7-leader-seal.md) §4-1 · [DN-5(아카이브)](archive/WORK-2026-11-08-dn5-swing-hypotheses.md) §4-1(체결·주간 판정 정의).
> 범위: `TRADING_MODE=paper` 전용 · `live` 무관(운영규칙 5) · ⚠️ **이 편성은 근거가 아니라 전방 검증이다**(DN-7 §1 정직성 선언). 투자 자문 아님 · 모의 성과는 실거래를 보장하지 않는다.

---

## 0. 실측으로 확인한 전제 (원 문서와 다른 것 포함)

| # | 원 문서 전제 | 실측 | 영향 |
|---|---|---|---|
| P1 | 장후 패스(15:50~22:00)가 **그 주 마지막 거래일 종가**로 판정 파일을 쓴다(§3 "신호 시점") | ❌ KRX 일별매매는 **익일 07:40~08:21 게시**(관측 1일 · `docs/ARCHITECTURE.md:922` · 백로그 DK ①: 11-02 자료가 당일 18:31·익일 07:40 까지 0행). 금요일 장후에는 **목요일 자료까지만** 있다 · `core-monthly` 도 같은 이유로 "실행일 직전 거래일" 을 쓴다 | 신호일을 직전 거래일로 당긴다 → **Q10 ⓐ 확정** |
| P2 | KOSDAQ 서비스 경로 **확인 필요** | ✅ `sto/ksq_bydd_trd` — `scripts/analysis/l-backtest.mjs:47` 이 백테스트 원천 전체를 이 경로로 받았다(DN-5·6·7 의 KOSDAQ 행이 전부 여기서 왔다) | `engine/krx.mjs` 에 상수 1개 추가로 끝 |
| P3 | 초기 백필 ~510호출 | ❌ `LEAD_ON` 은 63일 업종 수익률 × 직전 252개 `D` 라 KOSPI **316 거래일**이 필요하다(`D` 는 63+1 스냅샷 · 중앙값은 252개 · `dn6-leader-pead.mjs:72-91`). 두 시장 같은 창이면 **632호출**(1회 · 하루 한도 10,000 안 · 무료) | 수치만 정정 · 비용 판단 불변 |
| P4 | KIS 호출 증가 0 | ❌ 편입일 2단계가 L1 후보마다 시세를 묻는다 — `build-plan` 시세 ≤5 + `apply-plan` 가격 sanity ≤5(`apply-plan.mjs:890`) + 재무 캐시 미스 시 종목당 6(≤30) = **주 1회 최대 +40건** · 데몬 가동 중 KIS 임대(guest) 안 | 제0원칙 승인 대상 → **Q11 승인** |
| P5 | 업종 원천 `scripts/sectorCode.mjs` 1벌을 쓴다 | ⚠️ 그 모듈 헤더와 `G-DK8b`(`test-gate.mjs:31644`)가 **매매 판정 경로의 import 를 금지**한다("섹터는 표시 전용 축") | 계약 개정 필요 — 소비자 1곳(R3 스크립트)만 화이트리스트(R12-3 · 기획자 결정 D3) |
| P6 | 익절 필수는 `apply-plan.mjs:265` | ✅ 그리고 **둘 더** 있다: `riskReward > 0` 필수(`:295`) · 단기 몫 계획 함수 `planCandidate` 가 tp1·tp2·트레일링·R:R ≥ 1.5 를 요구(`build-plan.mjs:329-371`) · `strategyEligible` 이 `take_profit_2_pct > 0` 요구(`:1084`) · 계약 3곳 동시 보유(`apply-plan` · `trade-strategist` 프롬프트 · ARCHITECTURE §4.2) | L1 은 `planCandidate` 를 쓰지 않는 전용 함수로 간다(R7-4·R7-5) · 다섯 지점의 L1 처리는 §2.1 Q9 확정 조항 |
| P7 | 규칙 없는 전략 키는 후보 조건 없음 | ✅ `matchesCandidate` fail-open(`strategyRules.mjs:273` · `G-D13`) — L1 키를 규칙 없이 두면 **1단계 후보 전부가 L1 에 배정**되고, 1단계 정렬(`screen-candidates.mjs:731-741`)도 오염된다 | L1 규칙 1건을 둔다(R7-1) |
| P8 | rollover 의 손절 상향만 면제하면 된다(Q8) | ⚠️ rollover 는 손실 구간에서 **1차 익절을 다시 쓴다**(`rollover-lines.mjs:420-447` — 국면 익절% 재계산 · −2% 이하 "탈출가 평단+2%"). Q9 ⓐ 로 L1 은 익절이 없어 지금은 no-op 이지만, 익절이 실수로 실리면 평단 근처로 끌려 내려온다 | L1 분기는 **라인 재배치 전부**를 건너뛴다(R6 · 방어) |
| P9 | 체결가 − 2×ATR | ✅ 백테스트 손절 = **시가** − 2×ATR(20 · 신호일 t 기준)(`dn5-swing.mjs:229`) · 시가 = 그날 체결가 | 운영 기준가 = 당일 시가(`CU` 결)라 손절선이 백테스트와 **같은 값**이 된다(R7-5) |

---

## 1. 목적

DN-6 L1(52주 고가 근접 상위 5 · 주간 교체 · `LEAD_ON` 일 때만 편입 · 2×ATR(20) 고정 손절)을 단기 매매 몫 정원 3 × 10% 로 모의계좌에서 돌려 전방 관찰한다.

---

## 2. 판정 — 사용자 판정(확정) · 기획자 결정

### 2.1 사용자 판정 (2026-11-09 확정)

**Q9 — ⓐ 익절 없음** (사용자 *"ⓐ 익절 없음으로 진행해줘"* · ⚠️ 예외 확장 — 사용자 승인 사항으로 승인됨)

L1 키(`LEADER_L1_KEY`) ∧ 단기 몫(`capitalBucket === 'satellite'`) 후보에 한해 **빈 `takeProfit: []` · `riskReward` 없음 · 트레일링 없음**을 허용한다. 손절선 필수는 그대로이고, `apply-plan` 의 판정 파일 대조(R8-2)를 통과한 후보만 예외를 얻는다. 익절 필수를 강제하는 다섯 지점의 L1 처리(확정):

| 지점 | L1 처리 |
|---|---|
| `apply-plan.mjs:265` 익절 최소 1개 | R8-1 — 빈 배열 허용 술어를 `noTakeProfitAllowed(c)` 로 넓힌다(코어 ∨ L1·단기 몫). 배열 **누락**은 거부 그대로 |
| `apply-plan.mjs:295` `riskReward > 0` 필수 | R8-1 — 같은 술어로 면제 |
| `build-plan.mjs::planCandidate` 익절 2단·트레일링·R:R ≥ 1.5 | L1 은 `planCandidate` 를 **부르지 않는다** — 전용 `planLeaderCandidate`(R7-5)가 익절·트레일링·R:R 없이 만든다. `planCandidate` 본문 0줄 변경 |
| `build-plan.mjs::strategyEligible` `take_profit_2_pct > 0` | 코드 0줄 변경 — L1 행의 자리표시값(`0.02`)이 통과시킨다(R10 · 값은 판정에 쓰이지 않는다) |
| 계약 3곳(코드 · `trade-strategist` 프롬프트 · ARCHITECTURE §4.2) | R13 — 세 곳을 같은 커밋에서 "빈 `takeProfit` 은 core 와 L1 단기 몫 후보만" 으로 고친다 |

**Q9 의 대가 (사용자가 설명을 듣고 수용한 위험 — 지우지 마라).** 사용자는 *"주도주에서 벗어나면 꺾인 뒤 팔아 손해로 이어지지 않나"* 를 물었고, 아래 설명을 들은 뒤 ⓐ 를 택했다.
- 이익 실현은 익절선이 아니라 **주간 교체 매도**(상위 5 밖 → 다음 거래일 시가)가 맡는다. 그래서 오른 종목도 **꺾여서 순위 밖으로 밀린 뒤에야** 판다 — 고점 대비 되돌림만큼 이익을 반납하고, 진입가 아래로 꺾였으면 **손실로 끝난다.**
- 백테스트 승률은 **32~49%** 다(봉인 2011~15 는 32.5%). 거래 대다수가 고정 손절(진입가 − 2×ATR) 또는 교체 매도로 끝나고, 수익은 소수의 큰 상승 거래에서 나온다. 박스권(2016~19 · 2011~15)에서는 계좌가 잃었다(−12.4% · −17.1%).
- 손실 상한은 종목당 **2×ATR(20) × 비중 10%** 로 묶인다(손절 필수 유지) · 판정 사이(최대 1주) 손절선은 움직이지 않는다(Q8).
- 이 위험을 관찰로 잰다 — 중단 기준(R11: L1 배정 자금 −15% · 3개월 연속 월간 손실)은 자동 중단 없이 텔레그램 1건 후 사용자 판정이다.

**Q10 — ⓐ 직전 거래일 종가로 판정** (P1 · DN-6 사전 고정 규칙의 신호일을 바꾸는 운영 적응 — 사용자 승인됨). 판정 종가일 J = 주 마지막 거래일 F 의 직전 거래일. F 장후 패스가 J 자료로 판정 → 교체 매도 = 다음 거래일 시가(기존 `eodExit`) · 편입 = 다음 거래일 2단계. 백테스트보다 신호가 1거래일 이르고, 그 효과는 측정하지 않았다(원하면 세 기간 1회 재측정 · 호출 0 · 별도 판정).

**Q11 — KIS 호출 증가 승인 (제0원칙 승인 기록 · 2026-11-09).** L1 편입일(주 1회) 2단계 **최대 +40건**(시세 ≤10 · 재무 캐시 미스 ≤30) · 데몬 가동 중 KIS 임대(guest) 칸 안 · 그 밖의 날 +0. 이 상한을 넘기는 변경(재시도 확대·편입일 추가·종목 수 증가)은 다시 승인 대상이다.

### 2.2 기획자 결정 (근거 · 사용자 판정 불필요)

| # | 결정 | 근거 |
|---|---|---|
| D1 | 원천 = KRX 일별 스냅샷(두 시장 · 316 거래일 창)을 `cache/krx-daily/` 에 누적 · 행 형식 = 백테스트 `raw-ext` 와 **같은 12필드 배열** | Q3 확정 · 같은 형식이라 백테스트 원천으로 운영 함수를 그대로 대조할 수 있다(§9.3 parity) |
| D2 | 판정 순수 함수 원천 = 신규 `engine/leaderL1.mjs` 1벌. 분석 도구(`dn5-swing`·`dn6-leader-pead`)는 **고치지 않고**, mini_pc 에서 1회 parity 대조로 동치를 증명한다 | 요구사항은 "분석 도구가 import" 였으나 두 도구는 봉인까지 끝난 종결 기록이다 — 고치면 기록을 재현할 수 없게 되고 얻는 것은 parity 와 같다 |
| D3 | `krxSectorCode` 의 매매 경로 소비자를 **`scripts/leader-l1.mjs` 1곳**으로 연다(`G-DK8b` 화이트리스트 1건) · `engine/` 은 업종 코드를 **인자로만** 받는다 | P5 · DK 격리의 목적은 표시용 지도 실패가 매매를 흔들지 않게 하는 것 — 마스터 판독 실패는 `LEAD_ON=false`(신규 0)라 보수 방향이다 |
| D4 | 진입 = `LIMIT_ON_DIP` · 기준가 ref = 당일 시가 · 지정가 = `maxPrice = ceilToTick(ref × 1.01)` · `minPrice = floorToTick(ref − 1×ATR)` · 손절 = `floorToTick(ref − 2×ATR)` | 백테스트는 시가 시장가 체결 — 시가 +1% 이내 지정가가 가장 가까운 유계 대응이다(지정가 = 시가면 되돌림이 와야만 사서 강한 종목을 덜 산다) · 손절 = 백테스트와 같은 값(P9) · 하한 = 손절폭 절반(기존 `minPrice` 규칙과 같은 결) |
| D5 | 미체결 재시도 없음 — 편입은 판정 파일의 `effectiveDate` 하루뿐 | 백테스트 "그 주 첫 거래일 체결" · 미체결은 관찰 지표로 센다 |
| D6 | 편입 후보 = 상위 5 중 미보유를 **순위순**으로 정원(3)까지 · 유지 = 상위 5 안 | 요구사항 Q4 "1~3 을 채우고 · 유지는 상위 5" 와 게이트 탈락이 없으면 같고, 탈락(공시·재무)이 있으면 다음 순위로 채운다(백테스트에서 상위 5 는 전부 보유 가능 집합) |
| D7 | L1 과 기존 단기 전략의 순서 = **그 국면 매핑 배열에서 L1 이 첫 원소면 L1 먼저, 아니면 나중** | 입력 흐름이 서로 겹치지 않아(R7-1) 배열 순서를 그대로 적용할 수 없다 — 새 설정 없이 기존 "배열 순서 = 우선순위" 계약 안에서 사용자가 고른다 · 끝에 붙이면 기존 전략 동작 0 변화 |
| D8 | 교체 매도 직후 정원 해제 경합(09:00 매도 체결 확인 전에 09:03 편성이 보유를 읽는 경우)은 **수용** — 그 주 편입이 줄 뿐(초과 매수는 정원·국면 게이트가 막는다) | 정원 계수 함수(`CL`)를 고치지 않는 쪽이 안전 · 실패 방향이 보수 |
| D9 | `apply-plan` 이 L1 후보를 판정 파일과 대조한다(R8-2) | 예외(빈 익절·고정 손절)를 붙인 키라 손 초안이 키만 달아 예외를 얻는 길을 닫는다(`Y-6` 결) |
| D10 | 상장 이벤트 가드 — `|q.previousClose ÷ 판정 종가 J − 1| > 0.30` 이면 그 후보 제외 | ATR 은 J 기준 원 단위라 J 이후 분할·병합이 있으면 손절선이 엉뚱해진다 · 30% = 일간 가격제한폭(ⓐ 는 J→F 1거래일) |

---

## 3. 변경 대상

| 파일 | 변경 |
|---|---|
| `engine/krx.mjs` | `KRX_KOSDAQ_STOCK_PATH = 'sto/ksq_bydd_trd'` 상수 1개 |
| `engine/leaderL1.mjs` (신규) | 상수·키·순수 함수(수정 연결·순위·`LEAD_ON`·ATR·판정·편입선·포지션 술어) · I/O 0 |
| `scripts/leader-l1.mjs` (신규) | 스냅샷 수집(갭 채우기) · 마스터 업종 판독 · 주간 판정 · 판정 파일 쓰기 · Q6 감시 · stdout 마커 |
| `scripts/sectorCode.mjs` | `masterSectorMap(text)` 순수 함수 추가(마스터 본문 → `Map<ticker, code>` · `dn5-swing.mjs::loadSectors` 본문을 옮긴 것 · dn5 는 그것을 부른다) · 헤더 계약 개정(R12-3) |
| `scripts/rollover-lines.mjs` | L1 분기 1곳(R6) |
| `scripts/build-plan.mjs` | L1 입력 흐름 · `tryPlan` L1 갈래(R7) |
| `scripts/apply-plan.mjs` | L1 대조(R8-2) · L1 빈 익절·R:R 면제(R8-1 · Q9 ⓐ) |
| `engine/strategyRules.mjs` | L1 규칙 1건(R7-1) |
| `engine/daemon.mjs` | `eodExitLabel` 1줄(R9) |
| `scripts/seed-strategies.mjs` | `STRATEGIES` 에 L1 행(R10) — 기본 매핑 불변 |
| `gui/main/postmarket.ts` | 장후 패스 단계 1개 추가(R5) |
| `gui/renderer` · `frontend` | 전략 표시 L1 분기(R11) |
| `docs/ARCHITECTURE.md` · `docs/COMMANDS.md` · `.claude/agents/trade-strategist.md` · `CLAUDE.md` | R13 |
| `scripts/test-gate.mjs` | §9.1 게이트 |
| `scripts/analysis/dn8-l1-parity.mjs` (신규 · mini_pc 1회 · `test-gate` 미등록) | §9.3 |

**상태 파일 영향:** `state/positions.json` 스키마 불변(`eodExit.reason` 값 1개 추가 — 옛 빌드는 기본 라벨로 폴백 · `evaluateEodExit` 는 사유와 무관하게 판다) · `state/strategies.json` 키 1개 추가(시딩 `fillMissing` 가 채운다 · 마이그레이션 불필요) · `state/settings.json` 불변 · 신규 `state/leader-l1-alerts.json`(없으면 빈 것으로 본다) · DB 마이그레이션 0.

---

## 4. 규칙

### R1. 상수 (`engine/leaderL1.mjs` 1벌 · ⛔ 사본 금지)

| 상수 | 값 | 출처 |
|---|---|---|
| `LEADER_L1_KEY` | `'leader-52w-weekly'` | 신규 |
| `TOP_N` | 5 | DN-6 L1 |
| `UNIVERSE_N` | 200 (KOSPI+KOSDAQ 합산 시총) | DN-6 §3 |
| `HIGH_WIN` | 252 (봉) | DN-5 §4-1 |
| `ATR_N` · `STOP_K` · `MIN_K` | 20 · 2 · 1 | DN-6 L1 · D4 |
| `LEAD_WIN` · `LEAD_LOOK` · `LEAD_MIN_MEMBERS` · `LEAD_UNIVERSE_N` | 63 · 252 · 3 · 200(KOSPI) | DN-6 §7-1 |
| `SNAPSHOT_DAYS` | 316 (= 252 + 63 + 1) | P3 |
| `MAX_PRICE_MULT` | 1.01 | 기존 `maxPrice` 규칙 |
| `BASIS_GAP_MAX` | 0.30 | D10 |
| `KRX_MIN_ROWS_KOSDAQ` | 착수 시 1일 실측 행 수 × 0.75(내림) — 실측값을 주석에 남긴다(`core-monthly.mjs:67` 결) | KOSPI 는 기존 `KRX_MIN_ROWS = 700` 재사용 |

### R2. 스냅샷 수집 (`scripts/leader-l1.mjs` 1단계)

1. 키: `process.env.KRX_API_KEY`(trim). 비면 수집·판정 전부 생략 → stdout `LEADER_L1_LINE ⚪ 주도주 L1 — KRX_API_KEY 미설정 · 이번 판정 생략` · exit 0. ⛔ 기동·1단계 게이트로 승격 금지.
2. 대상 날짜: `previousTradingDay(오늘)` 부터 거꾸로 달력 거래일을 훑어 **비어 있지 않은 스냅샷 316일**이 모일 때까지. ⛔ 오늘(KST) 자료는 요청하지 않는다(미게시).
3. 날짜 d 의 파일 `cache/krx-daily/{KOSPI|KOSDAQ}-YYYYMMDD.json` 이 있으면 건너뛴다. 없으면 `krxGet(fetch, key, path, d)` 1회 · 실패(`FETCH_FAILED`)면 60초 뒤 1회 재시도.
4. 검증(하나라도 어기면 **쓰지 않는다**): 모든 행 `BAS_DD === d` · 행 수 ≥ 하한(KOSPI 700 · KOSDAQ R1) — 단 **0행**은 아래 5.
5. 0행: d === `previousTradingDay(오늘)` 이면 미게시로 보고 쓰지 않는다(이번 판정 불가). 그보다 이전이면 **KRX 휴장으로 `[]` 저장**(달력이 모르는 임시공휴일 · 이후 거래일 수열에서 제외).
6. 저장 행 = `[ISU_CD, ISU_NM, TDD_OPNPRC, TDD_HGPRC, TDD_LWPRC, TDD_CLSPRC, ACC_TRDVOL, ACC_TRDVAL, MKTCAP, LIST_SHRS, FLUC_RT, CMPPREVDD_PRC]` · 숫자는 `krxNum`(⛔ `|| 0` 세탁 금지 · 판독 불가 = `null`) · 원자적 쓰기(tmp → rename).
7. 예산: 한 실행 최대 700호출 · 연속 실패 5회면 중단 · 수집 경과 25분이면 중단. 중단·미완이면 판정하지 않는다(부분 원천 판정 금지) → stdout `LEADER_L1_LINE ⏳ 주도주 L1 — 원천 수집 중 N/316 · 이번 판정 생략`(판정일일 때만 줄을 낸다).
8. 정리: 창(316일)보다 20 거래일 넘게 오래된 스냅샷 파일은 지운다.
9. ⚠️ 키는 헤더로만(`krxGet` 이 소유) · ⛔ URL·응답 본문·키를 로그·예외·파일에 싣지 않는다(`e.name`·HTTP 상태까지만) · KRX 약관: 원천 커밋·원격 업로드 금지(`cache/` 는 gitignore · 미러 대상 아님).

### R3. 주간 판정

1. **판정일 F** = 오늘(KST)이 거래일이고 `weekKey(nextTradingDay(F)) ≠ weekKey(F)`(주 = 월~일 · 키 = 그 주 월요일 날짜 · `dn5-swing.mjs:61` 정의). 판정일이 아니면 수집만 하고 끝(줄 없음 · R11 감시는 돈다).
2. **기준일 J** = `previousTradingDay(F)`(Q10 ⓐ 확정)(R2-5 의 휴장 `[]` 은 건너뛴 KRX 거래일 수열 기준) · **체결일 E** = `nextTradingDay(F)`.
3. 거래일 수열 `days` = J 를 끝으로 하는 비어 있지 않은 스냅샷 316일(두 시장 모두 있어야 한 날 · 하나라도 없으면 판정 불가).
4. **수정 연결(종목별)** — 수열 순서대로 그 종목 행(6자리 숫자 티커 · 종가 > 0)만 봉으로 쓴다. 일간 수익률 r = `CMPPREVDD` 가 유한하고 `종가 − CMPPREVDD > 0` 이면 `종가 ÷ (종가 − CMPPREVDD) − 1`, 아니면 `FLUC_RT` 유한이면 `FLUC_RT/100`, 둘 다 없으면 0(건수를 센다). **후방 고정**: J 의 수정 종가 = J 원 종가, 과거 봉은 누적 수익률로 역산 · 시·고·저는 그 봉의 (수정 종가 ÷ 원 종가) 배율을 곱한다(`dn-h5b.mjs:56-64` 와 배율만 다르고 비율·ATR/가격은 같다).
5. **종목군 U(J)** = J 행 중 `!isProductLike(name)` · 원 종가 ≥ `MIN_PRICE`(3,000) · 거래량 > 0 · 시총 > 0 인 두 시장 행을 시총 내림차순 상위 200(`engine/universe.mjs` · `dn5-swing.mjs::topByMcap` 과 같은 필터).
6. **순위** — U 에서 수정 봉이 252개 이상인 종목만 · `ratio = 수정종가(J) ÷ max(마지막 252봉 수정종가)` · 정렬 = ratio 내림차순, 같으면 티커 오름차순 · 상위 5 = `top`. 5개 미만이면 판정 불가.
7. **ATR** = `engine/indicators.mjs::atr(마지막 21봉(수정), 20)` · 유한 양수가 아니면 그 종목 `atr20: null`(R7 이 제외).
8. **LEAD_ON** — 업종 맵 = 마스터 `cache/master/kospi_code.mst.zip`(읽기만 · 없거나 판독 실패 = `LEAD_ON=false` + 사유)을 `masterSectorMap` 으로 판독. 각 거래일 t(수열 2번째부터): 업종 일간 수익률 = 전일 y 의 KOSPI 시총 상위 200(R3-5 필터) 중 업종 있는 종목으로, t·y 봉이 모두 있는 종목의 (수정종가 t ÷ y − 1) 을 **y 시총 가중** 평균. `D(t)` = t 의 KOSPI 상위 200 중 업종 있는 종목으로 구성 3개 이상 업종마다 직전 63 거래일(t 포함) 업종 수익률 연결 수준(결측일은 곱하지 않되 일수는 센다) − 1 의 **모집단 표준편차**(업종 2개 미만 = 없음). `LEAD_ON(J)` = 직전 252개 `D` 가 **전부** 있고 `D(J) ≥ 그 중앙값`(짝수 = 가운데 둘 평균). (`dn6-leader-pead.mjs:60-92` · `dn5-swing.mjs:103-153` 과 같은 식 — §9.3 이 동치를 잰다)
9. 판정 실패 사유(원천 미완·`top` < 5·마스터 없음 등)는 판정 파일을 쓰지 않거나(`top` 불가) `leadOn: false` 로 쓴다(마스터만 없음). 어느 쪽이든 stdout 줄 1개.

### R4. 판정 파일 — `cache/leader-l1/judgment-<E>.json` (E = 체결일 · 시장 사실 · 드라이런 축 없음)

```json
{
  "version": 1,
  "rule": "DN6_L1",
  "judgedOn": "2026-11-13",
  "basisDate": "2026-11-12",
  "effectiveDate": "2026-11-16",
  "leadOn": true,
  "lead": { "D": 0.1234, "median": 0.1101, "sectors": 14, "reason": null },
  "top": [
    { "rank": 1, "ticker": "005930", "name": "삼성전자", "market": "KOSPI", "ratio": 0.9987, "closeJ": 98000, "atr20": 2450.5 }
  ],
  "universeSize": 200,
  "missingBase": 0,
  "generatedAt": "2026-11-13T07:05:00.000Z"
}
```

- `top` 은 정확히 5개(R3-6). `closeJ` = J **원** 종가. `atr20` = R3-7(원 단위 · null 허용).
- 같은 날 재실행은 같은 값으로 덮는다(결정론 · 원자적 쓰기). 옛 파일은 지우지 않는다(관찰 원천 — `LEAD_ON` 비율). ⛔ 미러·`sync-state` 대상 아님.

### R5. 장후 패스 배선 (`gui/main/postmarket.ts`)

1. 단계 순서: 정산(`settle-day`) → **주도주 L1(`leader-l1.mjs` · 신규)** → 재배치 → 월간 보유 → 상태 동기화. ⛔ 재배치 뒤로 두지 마라(교체 예약이 판정 파일을 읽는다).
2. 인자: `--env-file` 만(드라이런 축 없음 — `core-monthly` 와 같다) · 타임아웃 `LEADER_TIMEOUT_MS = 1_800_000`(첫 백필 632호출 · 스크립트 내부 상한 25분보다 길게).
3. 마커 `steps.leader`: exit 0 → `'ok'` · 그 밖·예외 → `'failed'`. 옛 마커(필드 없음)는 `'skipped'` 로 읽는다. 실패는 뒤 단계를 막지 않는다(`core` 와 같은 취급).
4. 요약 텔레그램: stdout 의 `LEADER_L1_LINE ` 접두 줄이 있으면 그 본문을 `· 주도주 L1: …` 1줄로 싣는다(발송 +0 · 줄이 없으면 생략).
5. ⛔ 자동 경로는 이 스크립트에 플래그를 붙이지 않는다 · 데몬을 STOP 시키지 않는다(KIS 0 · limiter 무관).

### R6. 재배치 — L1 분기 (`scripts/rollover-lines.mjs::rollover`)

1. 술어 `isLeaderL1Position(p)` = `positionBucket(p) === 'satellite' && p.strategy_key === LEADER_L1_KEY`(`engine/leaderL1.mjs` 1벌). ⛔ `stopLossExempt` 와 합치거나 그것을 고치지 마라 — L1 은 손절선이 **있고 움직이지 않는** 축이다.
2. **위치 = `STOP_BELOW_CLOSE` 분기 바로 뒤 · 보유일 룰(`staleDue`·`maxHoldDue`) 바로 앞.** (코어 분기 → 종가 ≤ 손절 → **L1** → 보유일 → 라인 재배치 4분기 → 파생)
3. L1 분기 동작(순서대로):
   - ① 판정 파일 `judgment-<nextTradingDay(오늘)>.json` 을 읽는다(실행당 1회 · 판독 실패·형식 위반·`effectiveDate` 불일치 = **없음** + stderr 경고 · ⛔ exit code 를 바꾸지 마라).
   - ② 파일이 있고 `p.ticker ∉ top[].ticker` 이고 `p.pendingOrder` 가 없으면 → `eodExit: { reason: 'L1_ROTATION_OUT', scheduledAt: 'NEXT_OPEN' }` · 변경 `주간 교체 — 상위 5 밖 → 익일 시초가 청산`. `pendingOrder` 가 있으면 예약하지 않고 경고 1줄.
   - ③ 그 밖은 **아무 필드도 바꾸지 않고** 돌려보낸다 · 변경 `주도주 L1 — 고정 손절 · 라인 재배치 없음`.
   - `LEAD_ON` 과 무관하다(교체 매도는 항상).
4. 결과: L1 포지션에는 손절 상향(본전·국면%·파생) · 익절 재계산·탈출가 · 트레일링 활성 · `STALE_POSITION` · `MAX_HOLDING_DAYS` 가 **닿지 않는다**(Q5·Q8). `STOP_BELOW_CLOSE` 는 그대로 앞선다(손절 우선).
5. 그대로 두는 것: `holdingDays` +1 · 후보 F 무감시 예약 패스(L1 도 대상 — 손절선이 비면 `UNARMED_STOPLOSS`) · `unarmed` exit 2 계수. ⛔ F 패스를 고치지 마라.

### R7. 계획 편성 (`build-plan.mjs` · 2단계)

1. **L1 규칙** (`strategyRules`): `requiredIndicators: ['leaderRank']` · `test: ind => Number.isInteger(ind.leaderRank) && 1 <= ind.leaderRank && ind.leaderRank <= TOP_N` · `entryMode: 'LIMIT_ON_DIP'` · `deriveLines`·`maxHoldingDays`·`entryCutoffHhmm` 없음. → 1단계 후보(이 지표가 없다)는 L1 에 배정되지 않고 1단계 정렬에서도 L1 부합으로 세지 않는다.
2. **L1 입력** — 활성 전략 목록에 `LEADER_L1_KEY` 가 있고, `cache/leader-l1/judgment-<오늘>.json` 이 형식을 지키고 `effectiveDate === 오늘`·`leadOn === true` 일 때만. 입력 = `top` 순위순 `{ ticker, name, market, indicators: { leaderRank, highRatio: ratio, atr20, closeJ } }`. 그 밖(파일 없음·손상·`leadOn` 거짓)은 L1 입력 0 + stderr 1줄(계획을 막지 않는다).
3. **흐름** — L1 입력은 `fillSatellites(L1입력, [L1 항목만], …)`, 1단계 입력은 `fillSatellites(1단계입력, L1 을 뺀 목록, …)`. 순서는 D7(L1 이 매핑 첫 원소면 L1 먼저). 두 번째 흐름의 `slots` = `satSlots − 첫 흐름 채택 수`. 보유·같은 계획 중복 제외는 기존 `satelliteInputsOf` 를 두 입력에 각각 쓴다. ⛔ L1 입력을 다른 전략(규칙 없는 사용자 정의 전략 포함)과 같은 목록으로 돌리지 마라 — fail-open 이 L1 종목을 가져간다.
4. **`tryPlan` L1 갈래** — `c.strategyKey === LEADER_L1_KEY` 이면 공시(K) → 세션 → 시세 → `quoteIsLive` → `priceIsSane` → 상태 게이트까지는 **기존 그대로**, 그 뒤 `resolveEntryRef`·`planCandidate`·`applyDerivedLines`·`resolveIntradayTrigger` 대신 `planLeaderCandidate`(아래) → `quoteLineViolations` → 재무 D 게이트 → 계획 후보(`indicators` 동봉).
5. **`planLeaderCandidate`** (`engine/leaderL1.mjs` · 순수) — 입력 `{ ticker, name, market, open(=q.open), previousClose, atr20, closeJ, rank, ratio, baseEquityKRW, positionSizePct, regime }`:
   - 거부(`{ ok:false, reason }` → 기존 `PLAN_REJECTED` 로 기록): `atr20` 유한 양수 아님 · `closeJ` 양수 아님 · `|previousClose ÷ closeJ − 1| > BASIS_GAP_MAX` · 아래 부등식 위반 · 1주 불가(`code: 'BUDGET_BELOW_ONE_SHARE'`).
   - `ref = open` · `stop = floorToTick(ref − 2×atr20)` · `minPrice = floorToTick(ref − 1×atr20)` · `maxPrice = ceilToTick(ref × 1.01)` · 요구 `0 < stop < minPrice ≤ ref < maxPrice`.
   - 예산 = `oneShareBudget(baseEquityKRW, positionSizePct, maxPrice)`(⛔ 산식 사본 금지 · 가격은 지정가).
   - 산출: `capitalBucket: 'satellite'` · `strategyKey: LEADER_L1_KEY` · `conviction: 'MEDIUM'` · `financialGrade: null` · `entry: { mode: 'LIMIT_ON_DIP', minPrice, maxPrice, splits: [{ seq: 1, pctOfBudget: 100, price: maxPrice }] }` · `stopLoss: { price: stop, pct: round2((stop − ref)/ref×100) }` · `leader: { rank, ratio, atr20, closeJ, basisDate, ref }` · `strategyTag: '<국면> · 주도주 L1 <rank>위 · 52주고가비 <ratio×100 소수1>%'` · `rationale: '주도주 L1(DN-6) · 52주 고가 근접 <rank>위 · LEAD_ON · 손절 2×ATR(20) 고정 <pct>% · <익절 문구>'`.
   - 익절·트레일링·R:R(Q9 ⓐ 확정): `takeProfit: []` · `trailingStop`·`riskReward` 키를 **두지 않는다** · 익절 문구 `익절 없음(주간 교체)`. ⛔ 익절·트레일링을 지어 넣지 마라 · ⛔ `planCandidate` 를 거쳐 만들지 마라(익절 2단·R:R ≥ 1.5 가 L1 을 전부 거부한다).
6. 정원·슬롯은 기존 그대로: 전략 정원 = `strategyCapacity(L1 행)`·`strategyHeldCount`(⛔ 사본 금지 · D8) · 국면 단기 슬롯 = `freeSlots` · 예산 = `allocateCandidates`. DOWNTREND 는 기존 게이트가 막는다(L1 은 허용 목록 밖 · `allowed_regimes` 3국면).

### R8. 마지막 게이트 (`apply-plan.mjs`)

1. **빈 익절 예외(Q9 ⓐ 확정)** — 빈 익절 허용 술어를 `coreNoTakeProfit` 에서 `noTakeProfitAllowed(c)` = (`capitalBucket === 'core'` ∧ `takeProfit` 빈 배열) ∨ (`capitalBucket === 'satellite'` ∧ `strategyKey === LEADER_L1_KEY` ∧ `takeProfit` 빈 배열) 로 넓히고, `riskReward` 면제에 같은 술어를 쓴다. 배열 **누락**은 여전히 거부 · 손절 필수 검사는 한 줄도 바꾸지 않는다. ⛔ 다른 키·몫 미상(`null`)으로 넓히지 마라.
2. **L1 대조** — `strategyKey === LEADER_L1_KEY` 인 후보가 하나라도 있으면 `cache/leader-l1/judgment-<plan.asOfDate>.json` 을 읽어(판독 실패 = 계획 전체 거부) 후보마다: `effectiveDate === asOfDate` · `leadOn === true` · `ticker ∈ top` · `leader.rank`·`leader.atr20` 이 파일 값과 같다 · `capitalBucket === 'satellite'` · `entry.mode === 'LIMIT_ON_DIP'` · `splits.length === 1 ∧ splits[0].price === maxPrice` · `stopLoss.price`·`minPrice`·`maxPrice` 가 `leader.ref`(당일 시가)·`leader.atr20` 으로 R7-5 식을 다시 낸 값과 비트 일치(`ref` 자체의 KIS 대조는 R8-3 — ⚠️ 2026-11-10 개정: 옛 문구 *"기존 가격 sanity 가 잰다"* 는 틀렸다. sanity 는 현재가 `q.price` 와만 잰다 — `quoteLineViolations`(손절 < 현재가)·`splits[0]` ±30% — 그래서 지어낸 `ref` 와 그 `ref` 로 다시 낸 손절·하한·상한은 서로 맞고 현재가 근처면 전부 통과했다) · `takeProfit` 이 정확히 `[]` 이고 `trailingStop`·`riskReward` 가 없다. 하나라도 어기면 **계획 전체 exit 1**(기존 손 초안 거부와 같은 축).
3. **L1 기준가 대조 (리뷰 권고 ② · 2026-11-10 개정)** — 가격 sanity 블록(`apply-plan.mjs` `// ---------- 가격 sanity` · `!skipPriceCheck` 경로)의 후보 루프에서, **`quoteIsLive(q)` 통과 직후 · `priceIsSane` 앞**에 `strategyKey === LEADER_L1_KEY` 후보만:
   - 판정 = `leaderRefViolation(c, q)`(`engine/leaderL1.mjs` · 순수 · ⛔ 사본 금지) — `c.leader?.ref === q.open` 이면 `null`, 아니면 위반 문구 `주도주 L1 기준가 ≠ 당일 시가 (ref=<c.leader?.ref> · open=<q.open>)`. **정확 일치**(`===` · 허용오차 0) — `q.open` 은 KIS `stck_oprc` 를 `num()` 으로 읽은 정수 체결가이고 build-plan 이 같은 함수(`getPriceRetryOnce`)의 `q.open` 을 그대로 `ref` 에 넣는다(R7-5 · `leaderL1.mjs:375` `ref = open`). 시가는 시가 단일가 체결로 한 번 정해지면 그날 바뀌지 않으므로 09:03 build-plan 조회와 수 초 뒤 apply-plan 조회 사이에 정상 경로는 늘 같다. 문자열 `"70000"`·`null`·누락은 전부 위반(세탁 금지).
   - 위반 → `push('candidates[i].leader.ref', 문구, 'LEADER_REF_MISMATCH')` = **계획 전체 exit 1**. 근거: apply-plan 은 후보 단위로 빼지 않는다 — 같은 루프의 `QUOTE_NOT_LIVE`·`PRICE_INSANE`·`QUOTE_OUTSIDE_LINES`·`PRICE_DRIFT` 와 R8-2 판정 파일 대조가 전부 계획 전체 거부이고(*"여기 오는 초안은 사람이 만들었을 수 있다"* 축), 룰 경로에서 이 위반은 발생하지 않는다(발생 = 손 초안 또는 결함).
   - `q.open` 미확보·`quoteIsLive` 실패는 **이 규칙이 따로 다루지 않는다** — 바로 앞 기존 `QUOTE_NOT_LIVE` 가 이미 계획 전체 거부 + `continue` 한다(조회 실패는 기존 `QUOTE_FETCH_FAILED`). 그래서 위치가 `quoteIsLive` **뒤**다.
   - `--no-price-check` → **대조 생략**(시세 조회 자체가 없다 · 기존 가격 sanity·상태·재무와 같은 축). 2단계 자동 경로(`premarket.mjs` → `apply-plan`)는 이 플래그를 넘기지 않는다(실측 · grep 0건)라 정례 경로에서는 항상 돈다.
   - KIS 호출 **+0** — 같은 루프가 이미 받은 `q`(`getPriceRetryOnce(c.ticker)`)를 재사용한다. ⛔ L1 전용 시세 조회를 새로 만들지 마라.
4. 그 밖의 기존 검사(FK·국면 허용·AC 20%·후보 수·가격 sanity·`quoteLineViolations`·재무)는 L1 에도 그대로.

### R9. 데몬

- `eodExitLabel('L1_ROTATION_OUT')` = `'🔵 주도주 주간 교체 청산'`. 매매 경로·`REASON`(`EOD_LIQUIDATE`) 불변(⛔ `REASON` 값 신설 금지 · `AB`). ⛔ `CORE_REBALANCE_OUT` 를 재사용·부활하지 마라(대상·키가 다르다).
- 그 밖 0줄: 진입(`evaluateEntry` · `LIMIT_ON_DIP`)·손절(`evaluateHolding` — 빈 익절·트레일링 없음은 이미 안전)·일일 손실 한도·15:15 진입 마감 그대로.

### R10. 시딩 (`seed-strategies.mjs::STRATEGIES`)

```
'leader-52w-weekly': {
  strategy_key: 'leader-52w-weekly',
  display_name: '주도주 52주 고가 근접 (주간 교체 · L1)',
  max_positions: 3, position_size_pct: 10,          // Q4
  stop_loss_pct: -99, take_profit_1_pct: 0.01, take_profit_2_pct: 0.02,
  trailing_stop_pct: 0.01, max_daily_loss_pct: -5.0,
  allow_new_entry: true, allowed_regimes: ['UPTREND', 'SIDEWAYS', 'CORRECTION'], active: true,
}
```

- 이 행의 손절·익절·트레일링 %는 **판정에 쓰이지 않는다**(L1 선은 `planLeaderCandidate` 가 ATR 로 만든다 · 데몬은 embedded 값만 본다). 값은 DB CHECK(`0006`: 손절 < 0 · 익절1 > 0 · 트레일링 > 0)·GUI `validateStrategy`·`strategyEligible`(tp2 > 0)를 통과하고, **잘못 소비돼도 무해한 방향**으로 고른 것이다(−99% 는 rollover 가 잘못 써도 상향이 일어나지 않고 `planCandidate` 가 잘못 써도 R:R 로 후보를 버린다). `take_profit_2_pct = 0.02` 는 `strategyEligible`·GUI 의 2차 익절 필수 검사를 코드 변경 없이 통과시키는 자리표시다(Q9 ⓐ 확정 조항) — ⛔ null 로 바꾸지 마라(L1 이 배정 0 이 된다).
- ⛔ 출하 기본 매핑(`DEFAULT_STRATEGY_KEYS`)에 넣지 마라 — 사용자가 GUI 매핑에서 3국면에 넣는다(Q2). ⛔ 빈 매핑을 이 키로 채우지 마라.
- 반영 경로: `ensureLocalSeed` 의 누락 키 채움(파일 있는 설치) · 미러 `strategyRows`(사용자 정의 전략과 같은 경로 · 마이그레이션 0).

### R11. 중단 기준 감시 (Q6 · `scripts/leader-l1.mjs` 2단계 · 매 실행)

1. 대상 = 실거래 파티션(모의계좌) 고정 — `positionsPath(false)` · `trades.jsonl` 의 `!dryRun` 행.
2. 실현 = `FILL_CONFIRMED` · `side === 'sell'` · `filledQty > 0` 행을 같은 `orderId`+`ticker` 주문 행과 조인해 주문 행 `strategyKey === LEADER_L1_KEY` 인 것의 `realizedPnl` 합(`null` 은 빼고 건수만 센다). 판독은 `readJSONL`(⛔ 관대화 금지 · 던지면 감시 생략 + 줄 1개).
3. 평가 = L1 포지션 `(lastPrice − avgPrice) × qty` 합(하나라도 `lastPrice` 없으면 감시 생략).
4. 배정 자금 A = `strategyCapacity(L1 행) × position_size_pct / 100 × B` · B = `state/daily-risk.json` 의 `baseEquityKRW`(그 파일 `date === 오늘` ∧ `dryRun === false` ∧ 양수일 때만 · 아니면 감시 생략).
5. 알림(요약 줄 `LEADER_L1_LINE ⚠️ …` · 래치 `state/leader-l1-alerts.json`):
   - ① 누적(실현+평가) ≤ −0.15 × A → 1회(`cumLossAlertedOn` 이 있으면 다시 내지 않는다).
   - ② 직전 완료 3개월(KST 체결월)의 L1 실현 합이 **세 달 모두 < 0** → 1회(`monthlyAlertedFor` = 마지막 달 키 · 같은 키면 다시 내지 않는다). 실현 0건인 달은 손실이 아니다(연속이 끊긴다).
   - 문구: `중단 기준 도달 — <사유> · 자동 중단 없음 · 사용자 판정(GUI 매핑에서 L1 을 빼면 신규 편입 중단 · 보유는 고정 손절·주간 교체로 정리)`.
   - ⛔ 자동 중단·매도·설정 변경 금지(요구사항 §5 "자동 아님").

### R12. 문서·계약 개정

1. `scripts/sectorCode.mjs` 헤더: "매매 판정 소비자는 `scripts/leader-l1.mjs` 1곳(DN-8 `LEAD_ON` · 실패 = 신규 0)" 로 개정 · `G-DK8b` 의 매매 경로 판정에서 그 파일만 예외(목록 리터럴 1건).
2. `engine/` 은 `sectorCode.mjs`·`sector-map.mjs` 를 import 하지 않는다(업종 맵은 인자) — `G-DK8`·`G-DK8b` 그대로.

### R13. 문서 (구현 커밋에 함께)

- `ARCHITECTURE.md`: §4.2 `capitalBucket` 절의 "빈 `takeProfit` 은 core 에서만" → "core 와 L1 단기 몫 후보(`apply-plan` 판정 파일 대조 통과분)만" (Q9 ⓐ) · 신규 §4.11(`cache/krx-daily/` · `cache/leader-l1/` · `state/leader-l1-alerts.json`) · §6.4 표에 "주도주 L1(`isLeaderL1Position`) — 종가 ≤ 손절 다음 · 교체 예약 또는 무변경" 1행 · §10 KRX 줄에 L1 매매 입력 추가(옛 "섹터 지도 전용" 문구는 DN-3 부터 이미 거짓 — 함께 고친다).
- `.claude/agents/trade-strategist.md`: 빈 익절 예외 문장을 위와 같은 문구로 동기화(계약 3곳 · 한 곳만 고치면 LLM 경로가 거부된다).
- `docs/COMMANDS.md`: 장후 수동 순서 `settle-day → leader-l1 → rollover-lines → core-monthly` · 첫 백필 안내.
- `CLAUDE.md` 재발 방지 조항 1줄(`DN-8`): L1 분기 위치(STOP_BELOW_CLOSE 뒤·보유일 앞) · 손절 예외 아님 · L1 입력 별도 흐름 · `apply-plan` 대조 · 신호일 규칙.

---

## 5. 불변식

1. **손절 우선**: L1 포지션의 손절선은 필수·고정(상향·하향 모두 없음 · Q8) · `STOP_BELOW_CLOSE` 가 교체 예약보다 앞 · 장중 손절 판정 순서(§6.1) 불변.
2. `stopLossExempt` 는 월간 보유만 — L1 은 손절 예외가 아니다(`G-DN17` 그대로 초록).
3. 교체 매도는 새 매도 경로가 아니다 — 기존 `eodExit: NEXT_OPEN` 뿐 · `REASON` 신설 0.
4. L1 신규 편입은 판정 파일 `effectiveDate` 하루 · `leadOn === true` · 그날 국면이 DOWNTREND 가 아닐 때뿐(기존 게이트).
5. 원천 부분 판정 금지 — 316일 중 하루라도 없으면 그 주 판정 없음(보유 유지 · 신규 0).
6. 가격 원천 = KRX(판정)·KIS(기준가·가드) — 지어낸 가격 0(운영규칙 1) · 호가 정렬 = 손절·하한 내림 · 상한·지정가 올림(`G-D23b`).
7. 종목당 20%(`AC`) · 현금 현물(운영규칙 4) · 정원 판독 1벌(`CL`) · 국면 상한에 코어 미계수(`BY`) · 임대 없는 KIS 0(`BG-2` — 장후 L1 스크립트는 KIS 0).
8. `KRX_API_KEY` 미설정·KRX 장애·마스터 부재는 **신규 편입만** 멈춘다 — 기동·손절·교체 매도 경로·1단계를 막지 않는다.
9. 빈 익절 예외(Q9 ⓐ)는 `LEADER_L1_KEY` ∧ 단기 몫 ∧ 판정 파일 대조 통과 후보뿐.

## 6. 토큰·비용 영향

- LLM: **+0회/일**(전부 룰).
- KRX(무료): 첫 실행 632호출 1회 · 이후 거래일당 2호출(하루 한도 10,000 안 · 기존 `core-monthly`·섹터 지도·백테스트 수집과 합쳐도 여유).
- KIS: 편입일(주 1회) 최대 +40건(Q11 · 2026-11-09 제0원칙 승인) · 그 밖 +0. R8-3(2026-11-10 개정)은 가격 sanity 루프의 기존 `q` 재사용이라 **+0**.
- 유료 인프라·DB·Vercel 변경 0.

## 7. 마이그레이션 · 배포

- 기존 포지션: L1 키 보유가 없으므로 이행 대상 0. `eodExit.reason` 새 값은 옛 빌드 데몬도 판다(라벨만 기본 문구).
- ⚠️ **선결: 2027 KRX 휴장일 등록 필요(같은 커밋)** — `engine/calendar.mjs`(DN-8 범위 밖 · 엔지니어가 함께 넣는다 · 판정일·J·E 계산이 달력에 의존한다).
- ⚠️ **두 PC 같은 날 갱신** — 옛 빌드 `rollover-lines` 는 L1 포지션에 손절 상향·STALE 를 건다(Q5·Q8 위반) · 교체 예약을 안 한다.
- 순서: 배포 → 첫 장후 패스가 632호출 백필(또는 `node --env-file=.env scripts/leader-l1.mjs` 수동 1회) → 사용자가 GUI 매핑 3국면에 L1 추가 → 다음 판정일부터 편입.

## 8. 배정

| 작업 | 담당 |
|---|---|
| R1~R4·R6~R10·R11·R12 엔진·스크립트 · `gui/main/postmarket.ts`(R5) · 게이트 | `trading-engineer` |
| 전략 탭 L1 표시(손절 `2×ATR(20) 고정` · 익절 `없음 · 주간 교체` · 트레일링 `없음` · 편집기에서 L1 의 % 4필드 숨김) — `StrategiesView.tsx` 행·편집기 · `OperatingRulesCard` 2벌(GUI·웹) · 키 리터럴 사본은 `DOWNTREND_ELIGIBLE_KEYS` 사본 관례 + 게이트 동치 · 요약 텔레그램 줄은 R5 | `dashboard-designer` |
| parity 대조(§9.3 · mini_pc · 배포 전 필수) | `trading-engineer` |
| R8-3 L1 기준가 대조(`leaderL1.mjs::leaderRefViolation` + `apply-plan.mjs` 가격 sanity 루프 배선 · R8-2 괄호 문구 정정은 이 스펙이 이미 반영) · G-L1-17 | `trading-engineer` |
| R8-3 리뷰(`guess:`·`money:` 중점 · 정확 일치·위치·+0 확인) | `code-reviewer` |
| 리뷰(`stoploss:`·`order:`·`money:`·`guess:`·`secret:` 중점) | `code-reviewer` |
| 커밋·배포(사용자 요청 시) | `git-release-manager` |

## 9. 검증

### 9.1 게이트 (`test-gate.mjs` · ⛔ 판정은 exit code · 값 단언 + 배선 grep 함께 · 역주입으로 빨개지는지 확인)

| ID | 성질 | 역주입 |
|---|---|---|
| G-L1-1 | 수정 연결(대비 → 등락률 → 0% 계수) · 후방 고정 · 순위(ratio desc · 티커 asc · 252봉 미만 제외 · 종목군 필터 4종) — 합성 스냅샷 값 단언 | 동률 정렬 뒤집기 · 252→251 |
| G-L1-2 | `LEAD_ON` — 모집단 표준편차 · 구성 3 미만 업종 제외 · 업종 2 미만 = 없음 · 직전 252개 전부 있을 때만 · `≥` 중앙값(짝수 평균) | `≥`→`>` · 252개 중 1개 결측 허용 |
| G-L1-3 | 판정일·J·E(연휴 주 · 금요일 휴장 주 · 달력 밖 KRX 휴장 `[]`) · 오늘 자료 미요청 | J = F 로 바꾸기 |
| G-L1-4 | 원천 미완(315/316 · 두 시장 중 하나 결측 · BAS_DD 불일치 · 행 수 하한 미달)이면 판정 파일 미작성 | 부분 원천 허용 |
| G-L1-5 | rollover L1 분기: +7% 포지션 손절 불변 · 0~6% 불변 · −3% 익절 불변(익절이 실린 방어 픽스처) · 보유 9일 수익 0% 에 `STALE_POSITION` 없음 · 상위 5 밖 → `L1_ROTATION_OUT` · 종가 ≤ 손절이면 `STOP_BELOW_CLOSE` 우선 · 판정 파일 없음 → 무변경 · 손절선 null 이면 F 가 `UNARMED_STOPLOSS` · 코어·타 전략 포지션 결과 불변 · 소스 순서(코어 → STOP_BELOW_CLOSE → L1 → `staleDue`) | L1 분기를 STOP_BELOW_CLOSE 앞으로 · L1 키를 다른 키로 |
| G-L1-6 | `stopLossExempt` 원문 불변 · L1 포지션에 false | 술어에 L1 추가 |
| G-L1-7 | build-plan: L1 입력은 `effectiveDate === 오늘 ∧ leadOn` 일 때만 · 1단계 후보는 L1 에 배정 0(규칙) · L1 입력은 규칙 없는 사용자 정의 전략이 앞에 있어도 그 전략에 배정 0 · D7 순서 · 정원 3·슬롯 공유 · R7-5 가격선 값(KOSPI·KOSDAQ 호가) · D10 가드 · 공시 맨 앞 | L1 입력을 한 목록으로 합치기 · 규칙 삭제 |
| G-L1-8 | apply-plan R8-2 대조: 판정 밖 티커 · `leadOn` 거짓 · 손절 1틱 다름 · 날짜 다름 → exit 1 / 정상 → 통과(`STOCK_ROOT` 임시) | 대조 생략 |
| G-L1-9 | 빈 익절(Q9 ⓐ): L1 단기 → 통과 · 다른 단기 키 빈 익절 → exit 1 · `capitalBucket: null` + L1 키 → exit 1 · 배열 누락 → exit 1 · 손절 누락 → exit 1 | 술어를 키 무관으로 |
| G-L1-10 | `eodExitLabel` 새 라벨 · `REASON` 키 집합 불변 | — |
| G-L1-11 | KRX: 헤더 키 · URL·본문 비기록(예외 문자열에 키·`basDd` 없음) · 타임아웃(`httpTimeoutMs`) · `sto/ksq_bydd_trd` 상수 1벌 | URL 을 예외에 싣기 |
| G-L1-12 | `G-DK8b` 개정 — 매매 경로 `sectorCode` 소비자 = `scripts/leader-l1.mjs` 정확히 1 · `engine/` 0 | engine 에서 import |
| G-L1-13 | 시딩: L1 행 존재 · 기본 매핑 3배열에 L1 없음 · DB CHECK 통과(`test-supabase-mirror` 스텁) · `validateStrategy` 통과 · `strategyEligible` 참 | 기본 매핑에 추가 |
| G-L1-14 | 장후 패스 단계 순서 settle → leader → rollover → core → sync · 옛 마커 `leader` 부재 = skipped · 요약 줄 접두 | 순서 뒤집기 |
| G-L1-17 | R8-3 기준가 대조: 값 단언 `leaderRefViolation` — `ref === open` → `null` · 1원 다름 · 문자열 `"<open>"` · `ref` 누락 · `leader` 누락 → 위반 문자열. 배선 grep — `apply-plan.mjs` 가격 sanity 블록 안에서 `leaderRefViolation(` 호출이 `quoteIsLive(q)` 뒤 · `priceIsSane(` 앞 · `LEADER_L1_KEY` 조건 아래 정확히 1회 · 같은 블록의 `getPriceRetryOnce(` 호출 수 불변(1 · +0 잠금) · 사유 코드 `LEADER_REF_MISMATCH`. 판정 = 게이트 자식 exit code | ⓐ 비교를 `return null` 로 ⓑ 호출 줄 삭제 ⓒ `==`/허용오차로 완화 — 셋 다 exit ≠ 0 |
| G-L1-15 | Q6 감시: −15% 경계(−14.99 무알림 · −15.00 알림) · 래치 재발송 0 · 3개월 연속(0건 달이 끊음) · `readJSONL` 실패 = 생략(throw 전파 0) | 래치 제거 |

기준선: Linux 에서 O-3 1건만 ❌(환경 차이) — 그 밖 ❌ 0.

### 9.2 드라이런·실물

- `STOCK_ROOT=<임시> node scripts/leader-l1.mjs` 에 주입 fetch 로 316일 합성 원천 → 판정 파일 1개 · 재실행 동일 바이트.
- `node scripts/rollover-lines.mjs --dry-run --preview` 로 L1 픽스처 포지션의 교체 예약·무변경 확인.
- 실물 1회(클라우드 세션 가능 · `NODE_USE_ENV_PROXY=1` 필요): KRX `sto/ksq_bydd_trd` 1일 행 수 측정 → R1 하한 상수 확정.
- 운영 첫 주: 판정 요약 줄 · 월요일 계획에 L1 후보·`screening.reasons` · 매수 알림 손절 문구 확인.

### 9.3 parity (mini_pc · 1회 · 호출 0 · `scripts/analysis/dn8-l1-parity.mjs`)

백테스트 `raw-ext`(같은 12필드 형식 · D1)를 운영 함수에 그대로 넣어, p2020·p2023 의 **모든 주간 판정일 t** 에서 ① 상위 5(순서 포함) ② `LEAD_ON(t)` 를 참조값(`dn6-leader-pead.mjs::leadOnSeries` · 순위는 `dn5-swing.mjs:287-299` 식)과 대조한다(판정 함수는 기준일을 인자로 받으므로 parity 는 t 그대로 잰다 — 운영 J = F 직전 거래일은 R3-2 가 고른다). 합격 = 불일치 0, 또는 불일치 전부가 아래 허용 범주로 설명되고 범주별 건수를 이 스펙에 기록. 설명 안 되는 불일치 1건이면 **배포 차단**.

| 허용 범주 | 조건 |
|---|---|
| `shortHistory` | 316일 창 안 봉 수 < 252(장기 거래정지) |
| `leadTie` | `|D − 중앙값|` < 1e-12 |
| `floatTie` (2026-11-10 사용자 승인 · "권고안대로") | 순위가 엇갈린 두 종목의 `ratio` 차이가 **양쪽 계산(운영·참조) 모두에서** `|Δ| < 1e-12` 이고, 그 차이 외에 판정·순위 근거(종목군 소속·252봉 자격·티커 동률 규칙 입력)가 같다. 원인 = 수정주가 연결 시작 봉 차이(참조는 전체 이력 · 운영은 316일 창)가 만드는 부동소수 잡음 — 코드로 없앨 수 없다(⛔ 그래서 반올림·epsilon 비교를 운영 순위 함수에 넣지 마라 — parity 판정에만 쓴다) |

- `floatTie` 는 **상위 5 경계(5위/6위)를 가로지르는 경우에도 허용**한다(잡음 크기의 동률은 어느 쪽이 들어가도 규칙상 정당하다). 단 parity 출력은 `floatTie` 건수와 그중 **경계 교차 건수를 따로** 집계·표시한다.
- 출력 형식: 범주별 건수 · `floatTie` 각 건의 (판정일 t · 두 티커 · 양쪽 Δ · 경계 교차 여부).
- 2026-11-10 실행 기록(엔지니어 구현 후): 판정일 329건 · `LEAD_ON` 불일치 0 · 순위 불일치 6건 — 전부 `ratio = 1` 동률 종목끼리 순서 교환 · 양쪽 ratio 차이 최대 7.8e-16 → `floatTie` 6. ⚠️ **배포 전 mini_pc 재대조 요구는 그대로다**(이 범주 정의로 다시 돌려 경계 교차 건수까지 기록한 뒤 배포).
- ✅ **2026-11-10 mini_pc 재대조 — 통과(허용 차이만).** 원천 `backtest-data/`(리포) · 업종 마스터 908종목. p2020 누적 판정일 186 · 순위 불일치 5 · `LEAD_ON` 불일치 0 → p2023 누적 판정일 329 · 순위 불일치 6 · `LEAD_ON` 불일치 0. **범주별: `floatTie` 6(그중 5위/6위 경계 교차 3) · `shortHistory` 0 · `leadTie` 0 · 설명 안 됨 0.** `floatTie` 6건(판정일 · 엇갈린 쌍 · 참조 Δ / 운영 Δ · 경계):
  - 20201120 · 039200·240810 ↔ 030190 · 7.8e-16 / 0 · 아님
  - 20210402 · 009240 ↔ 014680·017670·039030·042700·051600 · 0 / −2.2e-16 · **경계 교차**(009240 ↔ 051600)
  - 20211217 · 016360 ↔ 017670 · 0 / −5.6e-16 · 아님
  - 20221125 · 032830 ↔ 033780 · 0 / −6.7e-16 · **경계 교차**
  - 20230310 · 003550 ↔ 016710·028050 · 0 / −5.6e-16 · 아님
  - 20250829 · 002380 ↔ 007660·012330·012750·017960·071970 · 0 / −1.1e-16 · **경계 교차**(002380 ↔ 071970)
  - 클라우드 실행(같은 날)과 결과가 같다. ⇒ §9.3 차단 해소 — GUI 매핑 추가의 남은 선결은 KRX 백필 확인 · 데몬 드라이런(또는 평소 데몬 로그) · 리뷰 권고 ②(백로그) · 사용자 승인.

## 10. 비범위

- 익절선·트레일링(Q9 ⓐ) · 금요일 종가 판정·장중 교체 매도 경로(Q10 ⓐ).
- 미체결 다음 날 재시도 · 주중 빈자리 채우기 · 정원 해제 경합 해소(D5·D8).
- L2·P1·P2 · 파라미터 변경(52주·5·2×ATR·63/252) · UPTREND 전용 변형.
- DN-4 관찰 지표 집계 도구(승률·보유일·슬리피지·미체결·`LEAD_ON` 비율은 기존 `trades.jsonl`·계획 파일·판정 파일에서 사람이 월별로 읽는다).
- 분석 도구(`dn5-swing`·`dn6-leader-pead`) 리팩터(D2 · 단 `loadSectors` 본문 이동은 R3 공유를 위해 한다).
- 웹 START·`live` 전환.

※ 정보 제공 목적이며 투자 자문이 아닙니다. 모의 성과는 실거래를 보장하지 않습니다.
