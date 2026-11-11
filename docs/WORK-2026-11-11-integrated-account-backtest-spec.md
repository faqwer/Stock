# 스펙: DS — 통합 계좌 백테스트 시뮬레이터 (월간 보유 + 주도주 L1 + 단기 매매 · 결정론 스펙)

> 상태: **Q1~Q14 전부 권고안(★ ⓐ) 확정 · 구현 착수**(사용자 판정 2026-11-11) · **§Q-개정-DT**(같은 날 사용자 판정 — 일일 손실 축: V-A = 현행 `DT` 산식 · V-C = `DT` 이전 산식(가상)) · 착수 승인 2026-11-11(사용자 · 분석 도구).
> 후보 ID: **`DS`**(2026-11-11 확정 — 백로그·`docs/archive/`·`git log`(reflog 제목 줄) 전수에서 `DS` 0건).
> 범위: **분석 도구만** — `scripts/analysis/` 의 시뮬레이터 확장 + 러너 1개. 매매 경로 코드 수정 0줄 · 상태 스키마 변경 0 · 마이그레이션 0 · LLM 0 · KIS 0 · `state/` 읽기 전용. ⛔ `test-gate` 미등록 · 원천·산출물 커밋 금지(KRX 약관 §11②) — 문서에는 집계 수치만.
> 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다. 모의투자 성과는 실거래를 보장하지 않는다.

---

## 0. 실측으로 확인한 전제 (요청서 서술과 다른 것 포함)

| # | 전제 | 실측 (현행 `main` · 2026-11-11) | 영향 |
|---|---|---|---|
| P1 | 단기 시뮬 계약 | `dn-account-sim.mjs:51` `simulate({ tradingDays, idx, from, to, picksByDay, mode, settings, strategies, startEquity })` · `:325` `preparePeriod(P, { settings, strategies, regimeMode, liquidN })` — 둘 다 **설정 객체**를 받는다(파일 경로 아님) · 머리 `:19` 미재현 목록에 코어·일일손실·DE 가 이미 적혀 있다 | 확장 지점이 이미 있다(Q1) |
| P2 | 단기 시뮬의 기준자산 | ❗ `:132` = 현금 + Σ 보유×**전일 종가**(시가평가). 운영 `build-plan.mjs:278-280` `baseEquityOf` = 주문가능현금 + Σ 수량×**평단**(취득원가) | 운영과 다르다 — Q3 |
| P3 | 단기 시뮬의 빈 슬롯 | ❗ `:136-141` 빈 슬롯 = 국면 상한 − **전체** 보유 수(주석 *"이 시뮬레이터에 코어 없음"*). 운영 `build-plan.mjs:582-594` `freeSlots` 는 **단기 매매 몫만** 센다 | 코어가 들어오면 운영 함수로 바꿔야 한다 |
| P4 | 단기 시뮬의 예산 상한 | ❗ `allocateCandidates`(`build-plan.mjs:1008-1054` · 새틀라이트 상한 `regimeSatelliteCapKRW` = min(기준자산×`satellite_pct`, 기준자산×`<regime>_exposure_pct`) `:735-736`)를 **부르지 않는다** — 현금만 본다(`:160`) | `satellite_pct < 100` 이면 운영보다 많이 산다 |
| P5 | 2단계 재현 | `l-plan-replay.mjs:87-113` `planDay` 는 `fillSatellites`(`:95`)를 부른다. 운영은 `fillSatelliteFlows`(`build-plan.mjs:1186-1203` · L1 흐름과 1단계 흐름 분리 · 슬롯 공유 · D7 순서) | L1 을 넣으려면 흐름 함수로 바꾼다(운영 함수 import) |
| P6 | 1단계 재현 | `l-backtest-run.mjs:181` `run()` 의 `onDay` 는 활성 전략이 있는 날만 불린다(`:204`) → `picksByDay` 에 **국면이 없는 날이 있다**(`dn-account-sim.mjs:330-331`). 코어는 매일 국면이 필요하다 | 국면은 별도 1패스(`regimeFor('default')` · `dn3-s0.mjs:32-39` 와 같은 방식) + `run()` 과 동치 단언 |
| P7 | 원천 범위 | 클라우드 사본 `cache/l-backtest/MANIFEST*.txt`: `raw/` 17,568파일 **2010-01-01~2026-11-02** · `raw-ext/`(시총·대비) 5,806파일 **2015-01-02~2026-11-02** · `minute/` 940파일(첫 2025-10-30). 장후 수집기 `collect-backtest-data.mjs:97-119` 는 **`raw/` 만** 잇는다(`raw-ext` 미갱신) | 코어·L1 원천 끝 = `raw-ext` 마지막 날(2026-11-02) — mini_pc 값은 M-3 |
| P8 | `raw` ↔ `raw-ext` | 같은 KRX 서비스(`sto/stk_bydd_trd`·`ksq_bydd_trd` · `l-backtest.mjs:45-50`) · `raw-ext` 행 = `raw` 앞 7필드 + 시총·상장주식수·등락률·대비(`l-backtest.mjs:100` · `dn-h5b.mjs:30`). 지수 파일 `IDX_*` 는 `raw/` 에만 있다(`l-backtest-run.mjs:68-72`) | 단기 = `raw/` · 코어·L1 = `raw-ext/` 그대로 쓰고 같은 날 o/h/l/c 동치를 표본 단언(M-7) |
| P9 | 코어 단독 도구 | `dn-h6.mjs:29-136`(월초 1일차 재조정 · 분수 주식) · `dn3-s0.mjs:30-214`(A0~A4 · F2~F4). ❗ `dn3-s0.mjs` 는 **최상위에서 실행된다**(isMain 가드 없음 · `:216-261`) → import 불가 · A3·A4(손절 −8%·국면 축소)는 C-3 로 **운영에서 제거됨**. 둘 다 `loadExt` = **수정주가·분수 주식**(`dn-h5b.mjs:31-70`) · 시총 기준일 = 첫 거래일 **전날**(`dn-h6.mjs:70`) · 재조정 금액 = **시가평가 전체 자산** × 비중(`dn-h6.mjs:79-89`) | 운영 규칙에 가장 가까운 대조군은 `dn3-s0 --full` 의 **F2**(1~5거래일 첫 비-하락장 · ±5% 창 · 손절·축소 없음) |
| P10 | 운영 코어 상한 | `computeCapitalPlan` `build-plan.mjs:729-731` 코어 상한 = floor(**기준자산(취득원가)** × `core_pct`/100 × 국면 배율) · 배율 `state.mjs:231` 하락장 0.5 · 그 밖 1.0 · 목표 수량 `coreIndex.mjs:74-78` = floor(상한 × 비중 ÷ 당일 시가) · 호출부 `build-plan.mjs:1628` | ❗ 아래 §0.2 F2 |
| P11 | 운영 재조정일 | `loadCoreSnapshot` `core-monthly.mjs:547-624`(그 달 스냅샷 · 미소비 · 그 달 1~5번째 거래일) **그리고** `build-plan` 앞 게이트를 모두 지난 날: 하락장 예외 아닌 하락장 → 빈 계획(`:1440-1444`) · 활성 전략 0 → 빈 계획(`:1449-1452`) · 하락장 예외일 → 월간 트랙 안 들어감(`:1486-1488`). 소비 = 코어 항목 ≥ 1 인 계획이 통과한 날(`:1745` → apply-plan) | 재조정일 = "1~5번째 거래일 중 **계획이 열리는** 첫 날" |
| P12 | 운영 시총 스냅샷 | 장후 `core-monthly` 가 **전월 마지막 거래일** 장후에 돌고 기준 = 그 **직전 거래일** KOSPI(`ARCHITECTURE.md` §4.3 · `sto/stk_bydd_trd`) · 선발 `selectMcapTop` `core-monthly.mjs:211-240`(KRX 원 필드 **문자열** 입력 · `engine/krx.mjs:23-29` `krxNum` 은 문자열만 받는다 · 동률 = 티커 오름차순) | 대조군(`dn-h6`)과 기준일이 1거래일 다르다 · 어댑터 필요 |
| P13 | 코어 매수 창 | `planCoreCandidate` `core-monthly.mjs:683-700` = 전일 종가 ±5%(`:75-76`) 밖이면 `CORE_GAP` · 매도는 게이트 없음(`build-plan.mjs:1562-1563`) · 매수 게이트 중 공시·상태·재무 D 는 원천 없음(§7) | import 가능(`:793` CLI 가드) |
| P14 | L1 판정 | `judgeL1` `leaderL1.mjs:242-291`(316거래일 창 · 두 시장 · `sectors` **인자 필수** — LEAD_ON 업종 원천 = KIS 마스터 `cache/master/kospi_code.mst.zip` · 클라우드에 **없음**) · 일정: 판정일 F(주 마지막 거래일) 장후 · 기준 J = F 직전 거래일 · 체결일 E = 다음 거래일(`:62-66` · Q10 ⓐ) · 편입은 `leadOn` 일 때만(`:331-345`) · 교체 매도는 LEAD_ON 무관(`rollover-lines.mjs:366-387`) | L1 실행은 mini_pc(M-5) |
| P15 | L1 단독 도구 | `dn5-swing.mjs:152` `simulate` S3c(`:279-291`) — 신호 = **F 종가** · 체결 F+1 시가 · 수정주가 · 15%·5종목(`:27-28`) · 손절 = 시가 − 2×ATR. `dn8-l1-parity.mjs:62-67` 은 `judgeL1` 순위·LEAD_ON 동치만 잰다(수익 아님) | 운영(J = F−1)과 대조군(F)의 일정이 다르다 — 수익 대조는 참고(§6) |
| P16 | L1 계획 | `planLeaderCandidate` `leaderL1.mjs:366-405` — 진입 `LIMIT_ON_DIP` · 지정가 = **상한 = 시가×1.01**(`:397`) · 하한 = 시가 − 1×ATR · 손절 = 시가 − 2×ATR 고정 · 익절 없음 · 예산 `oneShareBudget`(`build-plan.mjs:286-289`) 주입. `fillOf`(`l-plan-replay.mjs:46-52`)를 그대로 쓰면 체결가 = 상한(시가+1%) | Q5 |
| P17 | 매핑 실물 | 백로그 DN-8 절: 운영 PC 2026-11-10 GUI 매핑 저장 — 상승 끝·횡보·조정 끝에 **L1** · 상승 상한 6 · 횡보·조정 상한 1→4 · LW 정원 2→1. `core_pct`·`satellite_pct` 값은 문서에 없다(출하 기본 0·0 = 미설정 = 전액 단기 · `seed-strategies.mjs:304-305` · `state.mjs:515-533`) | 현재 설정의 코어 몫은 M-1 실측 전까지 모른다 |
| P18 | 일일 손실 산식 | `daemon.mjs:2079-2095` 손익률 = (당일 실현 + Σ(현재가 − **평단**)×수량) ÷ 당일 시작 자산 · 분모 `:2146-2148` = 현금 + Σ **취득원가** · 한도 `computeDailyLossLimit` `:2484-2521`(활성 전략 중 가장 엄격 · env 와 엄격한 쪽 · 하락장 −2 바닥 `:2499-2506` · 하락장 매핑이 비면 `paramsFor('DOWNTREND')` = −2 `decide-regime.mjs:52`) · 청산 대상 = **코어 포함 전 보유**(`risk.mjs:375-387`) · `daemon.mjs` 는 CLI 가드(`:2904`) | ❗ 아래 §0.2 F1 |
| P19 | DE | `strategyEntryBlock` `strategyRules.mjs:300-311`(`entryCutoffHhmm` · `lossReentryBlock` · 이력 미지 = 차단) · 손실 판정 `isLossExit` `risk.mjs:394-396` | 순수 · import 가능 |
| P20 | 재배치 | `rollover-lines.mjs` 는 최상위 부작용 → import 불가. 코어 맨 앞 반환(`:343-350`) · `STOP_BELOW_CLOSE`(`:353-359`) · L1(`:366-387` · 손절 뒤·보유일 룰 앞) · STALE/보유 상한(`:406-431`) · 파생 사영(`:511-`). 기존 사본(`dn-account-sim.mjs:199-241`)에는 **코어·L1 분기가 없다** · 파생 사영도 빠져 있다(`:18` 명시) | 사본에 두 분기 추가 + 드리프트 탐지(R13) |
| P21 | 2025 연구 실행기 | `PERIODS`(`l-plan-replay.mjs:29-34`·`dn-h5.mjs:22-26`)에 2025 구간이 **없다** — `cache/l-backtest/result-dn-sel2025-*.json` 만 남고 계좌 단위 실행 코드는 리포에 없다 | 이번 러너가 그 기록을 대신한다(P1b 참고 대조) |

### 0.1 착수 시 mini_pc 실측 (읽기 전용 · 결과는 이 절에 적는다)

| # | 무엇 | 왜 |
|---|---|---|
| M-1 | `state/settings.json` — `core_pct`·`satellite_pct`·`core_max_positions`·`<regime>_strategy_keys`·`_max_positions`·`_exposure_pct`·`downtrend_strategy_keys` · `state/strategies.json` 의 L1·LW 행(`max_positions`·`position_size_pct`·`active`) | 현재 설정 실행(V-A)의 입력 · 코어 몫 유무 |
| M-2 | `.env` 의 `MAX_DAILY_LOSS_PCT` 존재·값(그 키 1줄만 · 다른 키 출력 금지) | 일일 손실 한도 env 축 |
| M-3 | `backtest-data/` `raw`·`raw-ext` 의 KOSPI/KOSDAQ 첫·마지막 날짜 · `raw-ext` 2022-08~ 결측일 | 기간 끝(Q13) · L1 316일 창 |
| M-4 | `minute/` 날짜 범위 · 종목·일 수 | 분봉 적용 범위 |
| M-5 | `cache/master/kospi_code.mst.zip` 존재 | LEAD_ON |
| M-6 | `cache/fundamentals/` 파일 수 · 대표 1개의 `history.period` 깊이 | 재무 D 미재현 판단 근거(Q14) |
| M-7 | 무작위 50행: 같은 날 `raw` ↔ `raw-ext` o/h/l/c/v 동치 | 두 원천 혼용의 전제 |
| M-8 | 운영 계좌 기준자산 규모(GUI 표시값 · 대략) | 시작 자금 민감도(Q12) |

### 0.2 실측이 드러낸 운영 동작 2건 — 이 스펙은 **재현·정량화만** 한다 (고치지 않는다 · 별도 후보 판단 요청)

- **F1 🚨 일일 손실 지표가 "당일 손익" 이 아니라 "진입 이후 누적 미실현" 이다.** 분자의 미실현 기준이 평단(P18)이라, 며칠 이상 보유한 포지션의 **과거 평가손이 매일 한도에 그대로 들어간다**. 손절선이 있는 단기 매매는 손실이 손절폭 × 비중으로 묶여 작지만, **월간 보유(손절 없음 · 장기 보유 · 몫이 크다)** 는 다르다 — 예: `core_pct` 40 · 코어 평가손 −5% ⇒ 지표 ≈ −2% ⇒ **하락장 날(한도 −2%) 장 시작 첫 판정에서 코어 포함 전량 시장가 청산 + 그날 신규 0**, 코어는 다음 달 재조정일까지 비어 있다. DN-3 C-3(*"월간 보유 청산 = 재조정·일일 손실 두 가지"*)이 의도한 범위인지 문서에 판단 기록이 없다. → DS 가 트립 횟수·몫별 원인을 낸다(진단 변형 V-C). **결과와 무관하게 리스크 로직 후보로 기획자 판단이 필요하다**(이 스펙 범위 밖).
- **F2 코어 목표 수량이 취득원가 기준자산에서 나온다.** 상승 뒤 재조정은 평가익분을 팔아 노출이 `core_pct` 보다 낮아지고, 하락 뒤에는 평가손만큼 더 산다(P10). DN-3 근거 백테스트(`dn-h6`·`dn3-s0`)는 **시가평가 전체 자산**으로 비중을 맞췄다(P9) — 운영과 근거 실험의 축이 다르다. → DS 가 차이를 낸다(진단 변형 V-D).

---

## 1. 목적

현재 GUI 설정(mini_pc `state/`)으로 2024-01-02 ~ 원천 마지막 거래일의 **계좌 전체**(월간 보유 + 주도주 L1 + 단기 매매 · 현금 공유 · 일일 손실 한도 · DE)를 운영 함수로 재현해, 몫별·연도별·국면별·전략별 성과와 운영 동작 F1·F2 의 영향을 수치로 낸다.

---

## 2. 설계 쟁점 — Q1~Q14 (✅ 전부 ★ ⓐ 확정 · 2026-11-11 사용자 판정)

### §Q-개정-DT — 일일 손실 축 (2026-11-11 사용자 판정 · 아래 P18·F1·Q4·R8-5·Q11 의 해당 서술보다 **이 절이 이긴다**)
스펙 작성 뒤 같은 날 후보 `DT` 가 구현·커밋됐다(`1d6522f`·`8eaaf27`) — 운영 지표는 이제 (실현 + 미실현 − **장 시작 보유 이월분**) ÷ 당일 시작 자산이다(`daemon.mjs::dailyPnlPct` · 이월분 = `risk.mjs::openingCarryKRW` = Σ(기준가 − 평단)×장 시작 수량 · 기준가 = 전일 기준가 `stck_sdpr`).
- **V-A·V-B·V-D(운영 재현) = `DT` 산식.** 장 시작 장부 = R4-1 시점(권리 이벤트 R10 뒤 · 09:00 예약 매도 **전**) 보유의 {티커, 수량, 평단, 기준가}. 기준가 = 단기는 전일 종가(`raw`) · 코어·L1 은 `raw-ext` 기준가(종가 − 대비 · R10 조정 뒤 값 · 모르면 전일 종가). `openingCarryKRW(book, new Set())` 를 **import** 해 지표에서 뺀다(체결가 불명 매도·기준가 미지·지연 확정(§Q-보완 A~D)은 시뮬레이터에 해당 상태가 없다 — 미재현 · §7 에 1줄).
- **V-C(진단 · 가상) = `DT` 이전 산식**(이월분 0 = 평단 기준 누적). V-A ↔ V-C 의 트립 차이가 곧 `DT` 의 이력상 효과다(DT 스펙 §"요지" 가 미뤄 둔 수치).
- 한도(`computeDailyLossLimit`)·판정 2회·보수/낙관·트립 뒤 처리(R8-2~4)는 그대로.

### Q1 — 시뮬레이터 구조
- **ⓐ ★ `dn-account-sim.mjs::simulate` 확장 + 얇은 러너 `scripts/analysis/ds-account-run.mjs`.** 새 기능(코어·L1·일일 손실·DE·운영 기준자산·흐름 함수)은 전부 `mode` 플래그 · **기본 꺼짐 = 기존 출력 바이트 동일**(P0). 시뮬레이터 1벌 유지.
- ⓑ 새 시뮬레이터 파일. 반려: 장중 판정·재배치 사본이 두 벌이 된다.

### Q2 — 하루 처리 순서
- **ⓐ ★ 운영 순서 그대로**(R4): 09:00 예약 매도 → 시가 일일 손실 판정 → 09:03 계획(코어 재조정 먼저 · 단기 흐름) → 코어 매도 → 코어 매수 → 단기 진입 → 장중(손절 우선) → 장중 일일 손실 판정 → 장후(L1 판정 → 재배치 → 코어 스냅샷) → 평가. 같은 날 현금 경합은 **계획 순서**(코어 → 단기)로 소진.
- ⓑ 몫별 독립 계좌 합산. 반려: 현금 공유·일일 손실이 사라진다(목적 위반).

### Q3 — 기준자산·코어 예산
- **ⓐ ★ 운영 그대로**(`baseEquityOf` 취득원가 · `capitalPcts` · `computeCapitalPlan` · `regimeMultiplierFor` import) + **진단 변형 V-D 1개**(기준자산만 시가평가로 — "가상" 표기). F2 정량화.
- ⓑ 시가평가만. 반려: 운영과 다른 계좌를 재현한다.

### Q4 — 일일 손실 한도의 일봉 근사
- **ⓐ ★ 운영 산식(P18) 그대로 + 판정 2회**: ① 시가(모든 보유를 시가로) ② 장중 — **보수** = 남은 보유 전부 그날 **저가** 동시 가정 · 트립 시 저가 청산 / **낙관** = **종가**로 판정 · 트립 시 종가 청산. 트립 뒤 그날 신규 진입 0. 분봉은 일일 손실 판정에 **쓰지 않는다**(보유 전 종목의 분 단위 동기화가 필요 — YAGNI · 한계 명시). 진단 변형 **V-C**: 미실현 기준만 전일 종가로(가상) — F1 정량화.
- ⓑ 일일 손실 미재현. 반려: 요청 범위 3 · F1 을 못 잰다.

### Q5 — 체결가
- **ⓐ ★** 코어 = 매도·매수 모두 **당일 시가**(시장가 · 매도 먼저). L1 = **당일 시가**(일봉) · 분봉이 있으면 **09:03 이후 첫 분봉 시가** — 지정가(시가×1.01)가 시장가 위라 시장가로 체결되는 지정가다. 단기 매매 = 기존 `fillOf`·`minuteFill` 그대로(P0 보존).
- ⓑ L1 도 `fillOf`(체결가 = 상한). 반려: 매 편입 +1% 의 체계적 비관.

### Q6 — L1 판정 일정·업종 원천
- **ⓐ ★ 운영 일정**(F 장후 · 기준 J = F 직전 거래일 · E 시가 편입·교체 매도) · `judgeL1` import · 업종 = 현재 KIS 마스터(과거 업종 원천 없음 — 사후 정보 한계 명시).
- ⓑ 대조군 일정(F 종가 기준). 반려: 운영이 아니다(parity 참고 대조에서만 차이로 보고).

### Q7 — 가격 기준·권리 이벤트
- **ⓐ ★ 비수정 원가격**(운영과 같은 호가·정수 주식). 단기 = 기존 JUMP(±31%) 전일 종가 청산 유지(P0). 코어·L1 = `raw-ext` 기준가(종가 − 대비)가 전일 종가와 다르면 **수량·평단을 비율로 조정**(평가액 보존 · 건수 집계). 현금배당 미반영(§7).
- ⓑ 전 몫 수정주가. 반려: 정수 주식·호가·예산이 운영과 어긋나고 P0 가 깨진다.

### Q8 — 코어 시총 스냅샷
- **ⓐ ★ 운영 그대로** — 전월 마지막 거래일 장후 · 기준 = 그 직전 거래일 KOSPI 행 → `selectMcapTop`(어댑터: 압축 행 → KRX 필드 문자열 · `BAS_DD`) → `coreTargetWeights(scored, core_max_positions)`.
- ⓑ `dn-h5b::mcapUniverse` 재사용. 반려: 필터·동률 규칙이 운영 1벌이 아니다.

### Q9 — DE 진입 마감 11:00
- **ⓐ ★ 분봉으로 체결된 진입만 적용**(체결 분 ≥ 11:00 이면 진입 안 함) · 일봉 체결 진입은 **미적용** + `cutoffUnknown` 건수 표시. 손실 재진입 차단은 **전 구간 적용**(오늘 09:00 예약 매도 손실 · 직전 거래일 손실 청산 · `isLossExit`).
- ⓑ 일봉 구간에서 하락장 전략 진입을 전부 빼기. 반려: 11:00 전 진입까지 지운다(비관 왜곡).

### Q10 — 설정 입력
- **ⓐ ★** `STOCK_ROOT` 의 `state/` 를 운영 로더(`loadSettings`·`loadStrategies`)로 **읽기만** 한다(시딩 호출 0) · 출력에 값·해시를 싣는다 · 가상 변형은 `--settings-patch <json>`(출력 `virtual: true`).
- ⓑ 설정 사본 파일을 리포에 둔다. 반려: 사본이 갈라진다.

### Q11 — 실행 변형
- **ⓐ ★** V-A 현재 설정(운영) · V-B 출하 기본 기준선(`seed-strategies.mjs` · `core_pct` 0 → 단기만 · L1 미매핑) · V-C 진단 F1(가상) · V-D 진단 F2(가상) · 각 보수·낙관. + 기능 누적표(V-A 보수 · 단기만 → +코어 → +L1 → +일일 손실 → +DE).
- ⓑ V-A 만. 반려: 기준선이 없으면 몫의 효과를 못 읽는다.

### Q12 — 시작 자금
- **ⓐ ★ 1,000만 원(직전 연구 비교) + 민감도 1억 원(V-A·V-B).** 1,000만 × `core_pct` ÷ 30 종목이면 고가주 상당수가 1주 미만(`BUDGET_BELOW_ONE_SHARE`)이라 코어가 지수를 못 따른다 — 운영 계좌 규모(M-8)에 가까운 쪽을 해석 기준으로 삼는다.
- ⓑ 1,000만 원만.

### Q13 — 기간
- **ⓐ ★ 2024-01-02 ~ min(`raw`, `raw-ext` 마지막 거래일)** · 원천 시작 2022-08-01(지표 251봉 · L1 316일 창) · 추가 수집 없음. (11-02 이후를 넣으려면 `l-backtest.mjs --ext` KRX 백필 — 무료·KIS 0 · 사용자 판단.)
- ⓑ 수집 후 실행.

### Q14 — 재무 D 게이트
- **ⓐ ★ 미적용**(시점 재무 원천 없음 · M-6 결과만 기록).
- ⓑ 현재 캐시로 과거에 적용. 반려: 사후 정보(미래 재무로 과거 후보를 거른다).

---

## 3. 규칙 (결정론)

### R1 원천·기간
1. 단기 = `raw/`(`loadPeriod`) · 코어·L1 = `raw-ext/`(같은 날짜 · 원가격 그대로 — `loadExt` 의 수정 연결은 L1 판정 함수 내부(`adjustedSeries`)만 쓴다).
2. 평가 구간 = 2024-01-02 ~ 끝(Q13) · 원천 시작 2022-08-01.
3. 국면 = `regimeFor('default')` 를 `tradingDays` 전 구간에 1패스(`dn3-s0.mjs:32-39` 방식) → `regimeAt`. `picksByDay` 가 있는 날은 `run()` 의 국면과 같아야 한다(다르면 exit 1).

### R2 설정
1. `loadSettings()`·`loadStrategies()` 결과 그대로(손상값도 고치지 않는다 — 운영과 같은 거부가 일어나게 둔다). `null` 이면 exit 1(추측 금지).
2. 가상 패치는 얕은 병합 · 출력 `virtual: true` + 패치 본문.

### R3 장부
1. 포지션 필드 = 기존 + `bucket`(`'core'`|`'satellite'` · `positionBucket` 과 같은 뜻) + `strategy_key` + L1 `leader:{stop}`.
2. 현금 1벌. 매수 = 수량 × 체결가 ≤ 현금일 때만(모자라면 그 후보 건너뜀 · 수량 조정 없음 · 운영규칙 4).
3. 비용 = 기존 규약(매도 시 매도 수량 × 평단 × 왕복 0.25% 차감 · `dn-account-sim.mjs:69`) 전 몫 공통.
4. 실현손익(DE·일일 손실용) = (체결가 − 평단) × 수량(비용 제외).

### R4 하루 순서 (거래일 t · Q2)
1. 장부 시작: `base_t` = 현금 + Σ 평단×수량(전 몫) · `realized_t` = 0 · `limit_t` = `computeDailyLossLimit({ regimeRaw:{ regime: regimeAt(t), asOfDate: t }, today: t, settings, strategies, envPct })`(M-2 · 미설정 −5).
2. 권리 이벤트(R10).
3. **09:00 예약 매도** — `pendingExit` 가 있는 보유(손절 종가 이탈·STALE·보유 상한·`L1_ROTATION_OUT`)를 시가에 전량 매도. 손실이면 `lossExit_t` 에 티커.
4. **시가 일일 손실 판정**(R8 ①).
5. **09:03 계획**(트립 안 됐을 때) — 운영 게이트 순서: 하락장 예외가 아닌 하락장 → 계획 없음 · 활성 전략 0 → 계획 없음 · `freeSlots` 단기 0 ∧ 코어 예산 0 → 계획 없음. 그 뒤 `capitalPlan` = `computeCapitalPlan({ baseEquityKRW: baseEquityOf(현금, 보유), …capitalPcts(settings), regimeMultiplier: regimeMultiplierFor(regime), regimeMaxPositions, coreMaxPositions, regimeExposurePct, coreReservedByHoldings: Σ 코어 수량×전일 종가 })` → R5 코어 → R7 단기(R6 L1 흐름 포함) → `allocateCandidates(코어 매수 → 단기 순, capitalPlan 상한)`.
6. **체결** — 코어 매도(시가) → 코어 매수(시가 · 현금) → 단기·L1 진입(배정 순 · R11 · R9 · 현금).
7. **장중** — 기존 단기 판정(손절 우선 → 1차 익절 → 트레일링 → 2차 익절 · 분봉 있으면 분 단위) · L1 은 **손절만**(`stopFill` 규약: 시가 ≤ 손절 → 시가 · 저가 ≤ 손절 → 손절가 · 진입 당일은 체결 뒤만) · 코어 **판정 없음**.
8. **장중 일일 손실 판정**(R8 ②).
9. **장후** — ① t 가 판정일 F 면 L1 판정(R6) ② 재배치 사본(R13) ③ t 가 그 달 마지막 거래일이면 다음 달 코어 스냅샷(R5-1) ④ `holdingDays` +1(단기·L1).
10. **평가** — 현금 + Σ 수량×종가(없으면 직전 종가) · 몫별 평가액.

### R5 월간 보유(코어)
1. 스냅샷: 그 달 마지막 거래일 t 장후 · 기준일 = t 의 직전 거래일 · `selectMcapTop(어댑트 행, 기준일, 30)` — `ok:false` 면 그 달 스냅샷 없음(코어 0 · 건수 집계).
2. 재조정일 = 그 달 1~5번째 거래일 중 R4-5 게이트를 지나고 스냅샷 미소비인 첫 날 · `capitalPlan.coreExposureCapKRW > 0`. 하락장 예외일(하락장 매핑 활성)은 월간 트랙 없음.
3. 목표 = `coreTargetWeights(scored, settings.core_max_positions)`(`null` 이면 재조정 없음). 대상 = 목표 ∪ 코어 보유.
4. 종목마다: 단기 보유 중이면 건너뜀(`HELD`) · 당일 봉 없음(거래정지) → 목록 밖 보유로(값 = 수량×직전 종가) · 목표 수량 = `coreTargetQty(상한, 비중, 시가)` · 보유 없음 ∧ 목표 < 1 → 제외(`BUDGET_BELOW_ONE_SHARE`) · 목표 > 보유 → `planCoreCandidate({ ref: 전일 종가, refPrice: 시가, … })` 실패면 보유 있음 = 목표를 보유로(`buyBlocked`) · 보유 없음 = 제외 · 목표 < 보유 → 매도(게이트 없음).
5. 목록 밖 보유가 있으면 `build-plan.mjs:1704-1742` 규칙(매수 후 합 > 상한이면 비중 작은 매수부터 보류) — **사본**(R13 대상).
6. 소비 = 코어 항목 ≥ 1. 재조정 없는 달은 `noRebalanceMonths` 집계.
7. 코어 포지션: 손절·익절·트레일링·보유일 룰·재배치 **전부 없음**. 청산 = 재조정 매도·일일 손실 청산·권리 이벤트 처리(R10)·상장폐지(마지막 종가)뿐.

### R6 주도주 L1
1. 판정일 F = 거래일이고 다음 거래일이 다른 주(`weekKey`). J = F 직전 거래일. `days` = J 로 끝나는 `SNAPSHOT_DAYS`(316) 일의 `raw-ext` 두 시장 행 → `judgeL1({ days, sectors })`. 판정은 **설정과 무관**하므로 1회 계산해 변형 간 재사용.
2. `ok:false` → 그 주 신규 0 · 교체 판단 없음(보유 유지).
3. 장후 재배치: L1 보유가 `top` 에 없으면 `pendingExit = 'L1_ROTATION_OUT'`(기존 발동 예약이 있으면 유지).
4. 체결일 E(F 다음 거래일) 계획에서 `leadOn === true` 일 때만 L1 입력 = `top` 순위순(보유·같은 계획 코어 제외 · `satelliteInputsOf`) → `fillSatelliteFlows` 의 L1 흐름(매핑에서 L1 이 첫 원소면 먼저 · 아니면 나중 · D7).
5. 후보 = `planLeaderCandidate({ open: E 시가, previousClose: F 종가, atr20, closeJ, rank, ratio, basisDate: J, baseEquityKRW, positionSizePct: L1 행, regime, oneShareBudget })` → `quoteLineViolations(c, 시가)` 위반이면 제외.
6. L1 포지션: 손절 = 계획 손절가 **고정**(재배치·트레일링·익절·STALE·보유 상한 없음) · 국면 단기 슬롯과 전략 정원(`strategyCapacity`)을 차지한다.

### R7 단기 매매
1. 1단계 = 기존 `preparePeriod`(같은 설정 · `run()`).
2. 2단계 = `planDay` 의 후보 판정 본문 그대로 · 단 배정은 `fillSatelliteFlows`(R6-4) · 슬롯 = `freeSlots(...).satSlots` · 전략별 보유 = `strategyHeldCount` · 입력에서 보유·같은 계획 코어 제외.
3. 장중·장후 = 기존(P0 동작).

### R8 일일 손실 (Q4)
1. 지표 = (`realized_t` + Σ(가격 − 평단)×수량) ÷ `base_t` × 100 · 트립 = `isDailyLossBreached(지표, limit_t)`.
2. ① 시가 판정: 가격 = 시가(R4-3 뒤) · 트립 → 남은 전 보유(코어 포함) 시가 청산.
3. ② 장중 판정(R4-7 뒤): 보수 = 저가 · 낙관 = 종가 · 트립 → 남은 전 보유를 그 가격에 청산.
4. 트립한 날: 그 뒤 신규 진입·코어 매수 0 · 트립 기록 = {날짜, 단계, 지표, 한도, 몫별 미실현 기여}.
5. 진단 V-C: 가격 차의 기준을 평단 대신 **전일 종가**로(오늘 진입분은 평단) — 그 밖 동일.

### R9 DE
1. 진입 직전 `strategyEntryBlock(key, ticker, { hhmm, lossExitTickers })`.
2. `hhmm` = 분봉 체결이면 그 분 · 일봉 체결이면 `903` + `cutoffUnknown` +1(마감 규칙을 가진 전략만).
3. `lossExitTickers` = 직전 거래일 손실 청산 ∪ 오늘 R4-3 손실 청산(장중 손절은 이미 보유라 같은 날 재진입이 없다).

### R10 권리 이벤트
1. 단기: 기존 JUMP(시가·종가가 전일 종가 대비 ±31% 초과) → 전일 종가 청산(P0).
2. 코어·L1: 그날 `raw-ext` 기준가(종가 − 대비 · 없으면 등락률로 역산)가 전일 종가와 0.5% 넘게 다르면 비율 r = 전일 종가 ÷ 기준가 · 수량 = 수량×r(분수 허용 · 다음 매도에서 내림) · 평단 = 평단 ÷ r · L1 손절 = 손절 ÷ r · `corpActions` +1. 기준가를 모르면 단기와 같은 JUMP 처리.

### R11 체결 (Q5)
- 코어: 시가 · 매도 먼저.
- L1: 일봉 = 시가(하한 ≤ 시가 ≤ 상한일 때 · 아니면 체결 없음) · 분봉 = 09:03 이후 첫 분봉 시가가 [하한, 상한] 안인 분.
- 단기: `fillOf`·`minuteFill` 그대로.

### R12 몫 귀속
- 거래·실현손익·평가 변화를 포지션 `bucket` + (단기) `strategy_key` 로 귀속: `core` · `l1`(키 = `leader-52w-weekly`) · `short`(그 밖 단기). 일별 몫 손익 = 그 몫 실현 + 평가 변화 − 비용.

### R13 사본·드리프트
- 사본은 세 곳: ① 재배치 4분기 + 코어·L1 분기(`rollover-lines.mjs::rollover`) ② 목록 밖 코어 보유 노출 규칙(`build-plan.mjs:1704-1742` · `main` 안 인라인이라 import 불가) ③ 단기 후보 판정 본문(분석 코드 `l-plan-replay.mjs` `planDay` 의 tryPlan · 구현 중 추가 — 결과 절 발견 3). 각 사본 머리에 원천 파일:행 · 세 곳 모두 sha256 드리프트 탐지.
- 실행 시 원천 파일에서 `function rollover(` 본문과 7-C 블록 텍스트의 sha256 을 계산해 출력에 싣고, 러너 상수(작성 시점 값)와 다르면 **stderr 경고 1줄**(분석은 진행 · 결과에 `driftWarning: true`).
- 그 밖은 전부 운영 함수 import: `computeCapitalPlan`·`baseEquityOf`·`oneShareBudget`·`freeSlots`·`allocateCandidates`·`fillSatelliteFlows`·`satelliteInputsOf`·`quoteLineViolations`(build-plan) · `capitalPcts`·`positionBucket`·`strategyCapacity`·`strategyHeldCount`·`regimeMultiplierFor`·`loadSettings`·`loadStrategies`(state) · `coreTargetWeights`·`coreTargetQty`(coreIndex) · `selectMcapTop`·`planCoreCandidate`(core-monthly) · `judgeL1`·`planLeaderCandidate`·`weekKey`(leaderL1) · `strategyEntryBlock`(strategyRules) · `isLossExit`·`isDailyLossBreached`(risk) · `computeDailyLossLimit`(daemon).
- ⚠️ `daemon.mjs` import 시 최상위 부작용(파일·네트워크·타이머)을 착수 때 확인 — 있으면 `computeDailyLossLimit` 만 사본 + 값 동치 단언 1줄(엔지니어 판단 · 리뷰 확인).

---

## 4. 불변식 (매 실행 단언 · 위반 = exit 1)

1. 현금 ≥ 0(모든 시점).
2. 같은 티커가 두 몫에 동시에 없다.
3. 단기 진입 시점 단기 보유 수 ≤ 국면 상한 · 전략 보유 수 ≤ 정원.
4. 코어 포지션은 손절선을 갖지 않는다 · L1 손절은 진입 뒤 바뀌지 않는다(권리 조정 제외) · 단기 손절선은 내려가지 않는다.
5. 하락장 날 진입 = 하락장 허용 목록 ∩ 하락장 매핑 키뿐 · 코어 매수 0. (코어 쪽은 매수 실행 입구 단언)
6. 트립한 날 트립 뒤 매수 0 · 코어 매수는 같은 날 코어 매도 뒤에만. (매수 실행 입구 — 현금이 빠지기 직전 — 에서 트립 플래그·코어 매도 미완 건수를 단언 · 역주입 2종으로 exit 1 확인)
7. 손절 판정이 익절보다 먼저(같은 봉 = 손절). (일봉 장중·진입 봉: 손절선 터치 봉의 결과가 전량 손절인지 분기 밖에서 단언 · 역주입으로 exit 1 확인. **분봉 경로는 `walkMinutes`(분석 공용 코드)의 순서가 보장 · 단언 없음**)
8. `picksByDay` 국면 = `regimeAt`(R1-3).

---

## 5. 출력 형식

`<BT_DIR>/ds-account-<태그>.json`(⛔ 커밋 금지) + 콘솔 요약 1변형 1줄.

```
{
  generatedAt, dataRange:{ raw:[first,last], rawExt:[first,last], minute:[first,last] }, period:[from,to],
  settings:{ source:'state'|'seed', virtual, patch, sha256, values:{core_pct, satellite_pct, core_max_positions, 매핑·상한·노출, L1·LW 행} },
  envDailyLossPct, driftWarning, drift:{ rollover, coreBlock },
  runs: { "<변형>|<보수|낙관>|<시작자금>": {
    total, cagr, mdd, exposure:{ all, core, l1, short }, bench:{ KOSPI, KOSDAQ },
    byYear:{ 2024, 2025, 2026 }, byRegime:{ <국면>:{ days, pnlKRW, pnlPct } },
    byBucket:{ core|l1|short:{ pnlKRW, contributionPct, trades:stat, turnover } },
    byStrategy:{ <key>:stat }, byExit:{ <사유>:n },
    dailyLoss:{ trips:[{ day, stage, metric, limit, unrealByBucket }], tripDays },
    de:{ cutoffApplied, cutoffBlocked, cutoffUnknown, lossReentryBlocked },
    core:{ rebalances:[{ month, day, items, sells, buys, gapBlocked, belowOneShare, cashSkipped }], noRebalanceMonths, snapshotFailed },
    l1:{ judgments, judgeFailed, leadOnWeeks, entries, rotations, stops },
    skippedCash:{ core, l1, short }, jumpExits, corpActions, minuteStats, tradeList } },
  ablation: [ { step, total, mdd } ],      // V-A 보수 · 단기만 → +코어 → +L1 → +일일 손실 → +DE
  parity: { P0, P1, P1b, P2, P3 }          // §6 결과
}
```

문서(이 스펙 끝 "결과" 절)에는 표 4개만: ① 변형 × 보수/낙관 × 자금(총·연·MDD·노출) ② V-A 몫별·연도별 ③ 일일 손실 트립(V-A vs V-C) ④ 코어 노출(V-A vs V-D).

---

## 6. parity 검증 (구현 리뷰 전 필수)

| 단계 | 무엇 | 합격 | 차단 여부 |
|---|---|---|---|
| **P0** 회귀 | 확장 전·후 `node scripts/analysis/dn-account-sim.mjs --only p2023` 의 `runs` | 바이트 동일(`generatedAt` 제외) | 차단 |
| **P1** 러너 배선 | 러너 단기 단독(새 플래그 전부 끔 · 시드 설정 · p2023 구간 · 1억) ↔ 같은 입력의 `simulate` 직접 호출 | 총수익·거래 수 비트 동일 | 차단 |
| **P1b** 2025 연구 | 러너 단기 단독 · 옛 출하 매핑 패치(상승 turtle·LW·golden / 횡보 rsi2·bollinger-lower / 조정 rsi2) · 2025-01-02~2026-11-02 · 1,000만 | 연구 §3.1(보수 −25.2% · 낙관 −2.2% · 거래 327/325)과 ±0.5%p · 거래 ±2% | 참고(실행기가 리포에 없다 · 불일치는 원인 기록) |
| **P2** 코어 | 러너 코어 단독(패치 `core_pct` 100 · `satellite_pct` 0 · 일일 손실 끔 · **V-D 시가평가** · 1억) ↔ `dn3-s0 --full` F2(0.25%) · 2023-11-01~2026-11-02 | ⓘ 재조정일 목록 **완전 일치**(차단) ⓘⓘ 월별 목표 집합 겹침 평균 ≥ 28/30(참고 · 기준일 1일 차) ⓘⓘⓘ 총수익 \|Δ\| ≤ 10%p(차단 — 배선 사고 탐지) · ≤ 3%p 가 아니면 원인 분해(정수 주식·비수정·기준일·동률) 기록 | 일부 차단 |
| **P3** L1 | 러너 L1 단독(패치: 3국면 매핑 = L1 만 · 상한 5 · L1 정원 5 · 비중 15 · `satellite_pct` 100 · 일일 손실 끔) | ⓘ 모든 L1 편입이 E 일 · 그 주 `top` 안 · `leadOn` 참(차단) ⓘⓘ 모든 교체 매도가 E 시가(차단) ⓘⓘⓘ `dn6-leader-pead` L1(0.25%) 대비 총수익·거래 수 차이를 **일정 효과**로 보고(참고) | 일부 차단 |

- P0·P1 은 ☁ 클라우드 가능(`cache/l-backtest/` 원천 있음) · P2 도 ☁(마스터 불필요) · P3·V-A 는 🖧 mini_pc(M-5 마스터 · M-1 설정).
- 기능 누적표(§5 `ablation`)는 parity 통과 뒤에만 낸다.

---

## 7. 재현하지 않는 것 — 영향 방향

| 항목 | 이유 | 결과에 미치는 방향 |
|---|---|---|
| 공시 배제(`K`) | 과거 위험 공시 43종 원천 없음 | 배제될 종목을 산다 → 손실 꼬리 포함 쪽(대체로 **비관**) · 크기 미상 |
| 재무 D 게이트 | 시점 재무 원천 없음(Q14) | 적자·고부채 종목 포함 → 방향 불명 · 변동성 ↑ |
| 상태 게이트(관리·정지 등) | KRX 일봉에 상태 없음 | 위와 같음 |
| KOSPI100 캐시 풀 | 과거 구성 원천 없음(생존 편향 회피) | 단기 후보 수 ↓ → 단기 거래 **과소** |
| 슬리피지 | 체결가 = 지정가·시가 | **낙관**(거래당 수 bp~수십 bp · 소형주 클수록) |
| 현금배당 | 비수정가·배당 입금 없음 | 코어 **비관**(KOSPI 상위 30 연 약 1.5~2.5%p) |
| 분봉 밖 장중 순서 | 2025-10-30 이전·대상 밖 날은 일봉 | 보수·낙관 범위로만 · 단기 연구 §5: 보수는 크게 과소 |
| 일일 손실 분 단위 | 보유 전 종목 동기화 필요(Q4) | 보수(저가 동시)는 트립 **과다** · 낙관(종가)은 **과소** |
| 파생 청산선 사영(L1·L2) | 기존 사본에 없음(P20) | 손절이 덜 조여진다 → 방향 불명(작음) |
| DE 11:00 · 일봉 구간 | 체결 시각 미상(Q9) | 하락장 전략 거래 **과다**(2025-10-30 이전) |
| 업종 원천(LEAD_ON) | 현재 마스터를 과거에 적용(Q6) | 사후 정보 → L1 **낙관** 가능 |
| 2단계 시세 = 시가 근사 | 09:03 실시간가 미상 | 기존 연구와 같음 |
| 계획 실패일(1단계 KIS 장애·KRX 미게시) | 매일 성공 가정 | 거래 **과다**(작음) |
| 매도대금 결제 | 당일 재매수 가능 가정(국내 주문가능현금 관행) | 영향 작음 |

---

## 8. 실행 절차

1. ☁ 엔지니어: 구현 → P0·P1·P1b·P2 (클라우드 `cache/l-backtest/`) → 리뷰.
2. 🖧 mini_pc(사용자 · 새 빌드 pull 뒤 · 장후 또는 휴장일 · 데몬과 무관 — KIS 0):
   1. M-1~M-8 확인(읽기 전용) → 이 스펙 §0.1 에 기록.
   2. `node --max-old-space-size=8192 scripts/analysis/ds-account-run.mjs --parity P3`
   3. `node --max-old-space-size=8192 scripts/analysis/ds-account-run.mjs`(V-A~V-D · 보수·낙관 · 1,000만·1억 · 누적표)
   4. stderr 첫 줄 `[backtest-data] … (리포 backtest-data/)` 확인 · `driftWarning` 확인.
3. 결과 집계를 이 스펙 "결과" 절에 적고(수치만) 백로그 `DS` 행 갱신. F1·F2 결과는 사용자 판단 자료로 함께 보고.

---

## 9. 비용·토큰

- LLM 호출 증감: **+0회/일**(분석 도구 · 개발 세션만).
- KIS: **0** · KRX: **0**(Q13 ⓑ 를 고르면 백필 수십 회 · 무료) · 유료 인프라 0.
- 실행 시간: 1단계 재현(`run()`)이 설정당 1회 · L1 판정 약 150주 1회 — 직전 연구 규모(수 분~수십 분) 안 예상.

---

## 10. 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| 시뮬레이터 확장 · 러너 · parity P0~P2 | trading-engineer |
| 구현 리뷰(매매 경로 수정 0줄 확인 · 사본 2곳 · 단언) | code-reviewer |
| mini_pc 실측·실행(P3 · V-A~V-D) | 사용자(엔지니어가 명령 준비) |
| 결과 해석 · F1·F2 후속 후보 판단 | trading-planner |
| 커밋(요청 시) | git-release-manager |

화면 작업 없음(dashboard-designer 배정 없음).

## 11. 구현 규모

**M~L** — `dn-account-sim.mjs` +약 250줄(플래그 뒤 분기 · 코어·L1·일일 손실·DE·몫 귀속·단언) · 러너 신규 약 250줄(설정 로드·변형·어댑터·L1 판정 캐시·parity·출력) · 매매 경로 0줄. 엔지니어 2세션(구현 + parity) + 리뷰 1회 + mini_pc 실행 1회.

## 검증 방법

`node scripts/analysis/dn-account-sim.mjs --only p2023` 결과가 확장 전과 바이트 동일(P0) · `node --max-old-space-size=8192 scripts/analysis/ds-account-run.mjs --parity P0,P1,P2` 가 exit 0 · §4 불변식 위반 0.

---

## 결과

### ☁ parity (클라우드 `cache/l-backtest/` · 2026-11-11 · 집계 수치만)

| 단계 | 판정 | 수치 |
|---|---|---|
| **P0** 회귀(차단) | ✅ 합격 | `--only p2023` 의 산출 JSON(`generatedAt` 제외 · 291,598바이트) 확장 전·후 바이트 동일 — 확장 직후 손 대조 + 러너 `--parity P0`(HEAD 사본 실행) 둘 다 · 콘솔 출력도 동일 |
| **P1** 러너 배선(차단) | ✅ 합격 | 시드 · p2023 · 1억 — 보수 총 −26.72% · 거래 364 / 낙관 +16.41% · 361 · 러너 ↔ `simulate` 직접 호출 비트 동일 |
| **P1b** 2025 연구(참고) | ✅ 합격 | 보수 −25.19% · 거래 327(연구 −25.2% · 327) / 낙관 −2.19% · 325(연구 −2.2% · 325) · 원천 시작 2023-11-01 가정 · ops 없음(연구 실행기와 같은 경로) |
| **P2** 코어(일부 차단) | ✅ 합격 | ⓘ 재조정일 **20/20 완전 일치**(F2 도 20 · 37개월 중 17개월 재조정 없음 = 1~5거래일 전부 하락장) · ⓘⓘ 목표 겹침 평균 29.55/30(최소 29) · ⓘⓘⓘ 총수익 +147.12% vs F2 +149.87%(Δ −2.75%p · ≤ 3%p) · MDD −41.15% vs −42.69% · 코어 노출 93.9% vs 96.9% · 국면 raw↔raw-ext 차이 0일 · 권리 조정 8건 · `CORE_GAP` 5 · 1주 미만 2 · F2 참조 = 기존 `dn3-s0-full.json`(2026-11-05 생성 · 재실행 안 함) |
| **P3** L1(일부 차단) | 🖧 미실행 | mini_pc 몫(업종 마스터). ☁ 에서는 **가짜 업종 맵**(티커 % 17 · 수치 무의미)으로 경로만 연기 시험 — 편입 252 · 교체 197 · ⓘ·ⓘⓘ 위반 0 · 불변식 위반 0 · 약 4분(판정 계산이 대부분) |

- M-7(☁ 사본): 2022-11-01~2026-11-02 `raw-ext` 2,634,910행 전수가 같은 날 `raw` 와 o/h/l/c/v 동치(불일치 0). 러너는 매 실행 결정론 표본 50행을 단언한다(어긋나면 exit 1).
- 연기 시험(시드 + 가상 패치 · **해석 대상 아님** · V-A 의 자리에 시드를 넣은 것): `core_pct 40 · satellite_pct 60` 으로 V-A~V-D × 보수/낙관 × 1,000만/1억 + 누적표 21회 · 불변식 위반 0 · 31초. 하락장 매핑(`downtrend-rs-breakout`)을 더하면 DE 경로가 돈다(마감 적용 78~79 · 차단 10~11 · 일봉 미상 194~196 · 손실 재진입 차단 15).

### 구현 중 발견 (스펙과 다르게 한 것 · 스펙 전제 점검 — 기획자 판단 요청)

1. **R10 "분수 수량 허용" → 내림 + 단주 현금(기준가)으로 구현.** 분수 수량을 남기면 운영 함수가 다르게 반응한다 — build-plan 7-C 는 비정수 수량을 `CORE_REBALANCE_SKIP` 으로 빼고 그 보유를 값 미상(`valueKRW: null`)으로 세어 **그 달 코어 매수를 전부 보류**하고, `openingCarryKRW` 는 비정수 원소를 기준가 미지(이월분 0)로 본다. 실계좌의 분할·무상증자도 단주는 현금으로 받는다. 평가액은 보존된다.
2. **가격 봉은 코어·L1 도 `raw/` 시계열 객체를 쓴다**(R1-1 은 `raw-ext`). `raw-ext` 는 기준가 이벤트(R10)·시총 스냅샷(R5-1)·L1 판정(R6)에만 쓴다. 근거 = M-7 전수 동치(위). 메모리 1벌.
3. **R13 "사본은 두 곳뿐" — 셋째 사본(분석 코드)이 있다**: 단기 후보 판정 본문(`l-plan-replay.mjs:94-112` `planDay` 의 tryPlan). `planDay` 가 `fillSatellites` 를 고정 호출해 `fillSatelliteFlows`(R7-2)로 바꿀 수 없고, tryPlan 을 export 하려면 범위 밖 파일을 고쳐야 한다. 매매 경로 사본은 `rollover` · 7-C 목록 밖 규칙 두 곳이고, R13 문구를 "세 곳" 으로 고쳤다 — 드리프트 해시가 셋 다 잰다.
4. **L1 수량 = 예산 ÷ 계획 지정가(상한 = 시가×1.01) · 체결가 = 시가(또는 분봉 시가).** R11 은 체결가만 정했다 — 데몬은 계획 지정가로 주문 수량을 낸다고 보고 그쪽을 택했다.
5. **`priceIsSane`(±30%) 게이트 미재현**(운영 7-C·2단계 tryPlan 은 건다 · 스펙 R5-4·R6-5 목록에 없다). 영향: 권리락·급등락일 코어 매도 1건이 운영에서는 목록 밖 보유로 빠질 수 있다(작음).
6. **DT 의 트립 효과는 양방향이다** — 누적 평가손이 이월돼 생기던 트립은 줄고, 누적 평가익이 가리던 당일 급락의 트립은 늘어난다(연기 시험 관측 · 시드+core40 · 1억 보수: DT 6일 vs PRE_DT 3일). F1 서술은 앞쪽만 다룬다 — 실제 설정(V-A·V-C)에서 순효과를 확인할 것.
   - ⚠️ 해석 주의: 일일 손실 트립 때 코어도 청산되고 **다음 재조정일까지 재편입이 없다**(R5-7) — V-A 의 코어 노출이 `core_pct` 상한보다 낮게 나오는 원인 중 하나다(다른 원인: 1~5거래일이 전부 하락장인 달 · 1주 미만).
7. 누적표 "단기만" 단계의 현재 정의 = **코어 트랙만 끔 · `core_pct` 예약 유지**(단기 예산 상한이 `satellite_pct` 에 묶인 채). "코어 몫까지 단기에 준다" 로 볼지는 **사용자 판정 대기**(변형 추가 안 함).
8. P1 은 러너와 직접 호출이 같은 `preparePeriod` 를 지나 구조적으로 동치다(인자 배선 시험 이상의 의미 없음).
9. 당일 시작 자산(R4-1)은 R10 **뒤**에 잰다(평가액 보존이라 차이는 단주 현금뿐). 스냅샷 실패 재시도(운영 `core-monthly` 는 다음 장후 재시도)는 R5-1 대로 미재현 — ☁ 원천에서 실패 0건.
10. §0 P18 의 `daemon.mjs` 행 번호는 `DT` 커밋으로 밀렸다(`computeDailyLossLimit` :2581 · `dailyPnlPct` :2108). `daemon.mjs` import 는 부작용 없음(파일 0 · 타이머 없이 종료 · stderr limiter 1줄) → 사본 없이 import(러너가 주입).
11. **DE 손실 티커에 코어 재조정 매도 손실도 들어간다 — 운영과 같다.** 운영 원천(`daemon.mjs::lossExitTickersFrom` · 체결 시 `isLossExit(f)`)은 사유를 보지 않고 실현손익이 0 이상으로 확인되지 않은 **모든 매도 체결**을 넣는다.
12. 권리 이벤트 날의 기준가: 코어 진입 창(`planCoreCandidate` ref)·L1 `previousClose`·V-D 기준자산·`coreReservedByHoldings`·목록 밖 보유 값은 그날 raw-ext 기준가(운영 `stck_sdpr` 축 · R10 조정 뒤 수량과 같은 축)를 쓴다. 기준가 미상 JUMP 청산은 **당일** 장부에 기록된다(다음 날 DE 의 "직전 거래일 손실" · 이월분은 기준가 = 전일 종가로 넣어 실현 − 이월분 = 0).

### 🖧 mini_pc 실행 명령 (새 빌드 pull 뒤 · 장후 또는 휴장일 · KIS 0)

```
node --max-old-space-size=8192 scripts/analysis/ds-account-run.mjs --parity P3            # (선택) P1,P1b,P2 도 붙일 수 있다 · P0 는 커밋 뒤 HEAD 가 같아져 무의미(☁ 에서 커밋 전 측정 완료)
node --max-old-space-size=8192 scripts/analysis/ds-account-run.mjs --env-daily-loss <M-2 값>  # V-A~V-D × 보수/낙관 × 1,000만/1억 + 누적표 · M-2 키가 없으면 옵션 생략(−5)
```
(`.env` 를 통째로 싣지 않으려고 일일 손실 env 값만 옵션으로 받는다.)
stderr 첫 줄 `[backtest-data] … (리포 backtest-data/)` · `driftWarning` 확인. 산출 `<backtest-data>/ds-account-{parity,main}.json`(⛔ 커밋 금지) → 이 절에 §5 표 4개(집계만).

---

면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다. 모의투자 성과는 실거래를 보장하지 않는다.
