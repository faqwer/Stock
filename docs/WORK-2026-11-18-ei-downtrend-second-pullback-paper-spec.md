# 스펙 초안: 하락장 허용 전략 추가 — 신고가 뒤 재눌림(EH ①) 모의 계좌 실매매 관측 (후보 `EI`)

> 상태: **관측 중(2026-11-19~)** — 구현·리뷰 차단 0 · main `d27858e`(PR #38) · 두 PC 배포 · 원격 v38 · 하락장 매핑 선택·두 PC 동기화 완료 · 백테스트 EI-B·EI-B2(운영 조건) 재현 12/12 · 관측 대장 ⑥ `EI` 행 · 운영 관측 메모: rollover EI 분기가 매수 미체결 포지션의 20일선 기준을 롤포워드하지 않는다(그 포지션은 손절·시간 상한만 · 리뷰 권고 1 · 드묾) · 공급량 실측(§12.7 ⑦)은 company_pc 에서 · 종결 = 관측 종료 보고 뒤 아카이브
> 성격: 🚨 **운영규칙 3 확대(하락장 허용 목록 1 → 2) = 사용자 승인 사항** · 엔진·DB 제약·GUI·미러 동시 변경 · `code-reviewer` 필수 · **모드는 `paper`(KIS 모의) 한정** — `live` 전환과 무관
> 사용자 결정: 2026-11-18 *"B로 진행"* — 섀도(주문 없음) 대신 모의 계좌에서 실제로 사게 해 **지금 장**에서 관측한다. 근거: *"2011~15 장과 지금 장은 동일하지 않다 · 지금 장에 맞는 전략이 있어야 한다"*.
> ⚠️ **근거의 무게(정직하게 먼저)** — [EH](archive/WORK-2026-11-18-eh-second-pullback-spec.md) ① 은 표본 내 2017~26 에서 12/12 였지만 **사후 탐색(하락장 진입 9번째 변형)** 이었고, [봉인 확인](archive/WORK-2026-11-18-eh-seal-check.md)(2011-07~2015-12)에서 **실패**했다(4칸 전부 F 열위 · 거래당 −1.4% · 승률 24%). 지금 장에 가장 가까운 2024~26 에서도 여유가 얇았다(낙관 +0.1~0.4%p · 트립일 증가). 이 스펙은 "통한다" 의 근거가 아니라 **"지금 장에서 통하는지 모의 계좌로 확인한다"** 의 설계다 — 그래서 §8 되돌림 조건을 사전에 고정한다.
> 면책: 투자 자문이 아니다. 모의 결과는 실거래를 보장하지 않는다.

## 0. 무엇을 바꾸나
| 축 | 현행 | EI 이후 |
|---|---|---|
| 하락장 허용 목록(`DOWNTREND_ELIGIBLE_KEYS`) | `downtrend-rs-breakout` 1개(매핑에서는 빠져 있음) | + **`downtrend-second-pullback`**(가칭 · 리포에 없는 문자열) = 2개 |
| 하락장 매핑 | `[]`(opt-out) | 사용자가 GUI 하락장 칸에서 고르면 켜진다(켜는 곳은 매핑 저장 1곳 · CN-4 규약 그대로) |
| 하락장 상한 | 동시 보유 ≤ 2 · 노출 ≤ 20% · 일일 손실 −2 바닥 | **불변**(합계 상한 · 운영 상수) |
| 그 밖 국면·월간 보유·L1 | — | 불변 |

## 1. 전략 규칙 (EH ① 를 운영 경로에 옮긴 것 · 차이는 §2)
1. **종목 상승 추세 U(J)** — `close_J > SMA60_J` ∧ `SMA20_J > SMA60_J` ∧ `SMA20_J > SMA20_{J−5}` ∧ `SMA60_J > SMA60_{J−5}`(J = 직전 거래일 · D봉 J 까지).
2. **20일선 지지 B(J)** — `low_J ≤ SMA20_J × 1.01` ∧ `close_J ≥ SMA20_J` ∧ `close_J > open_J` ∧ J−3~J−1 평균 거래량 < J−23~J−4 평균 × 0.8.
3. **두 번째 눌림 ①(J)** — J−60~J−2 중 가장 최근 20일 종가 신고가일 h · h 앞(J−60~h−1)에 20일선 터치 · h+1~J−1 터치 없음.
4. **진입** — 2단계(09:03) 계획 · 기준가 = **당일 시가**(`quoteIsLive` 통과 시세만 · 주도주 L1 과 같은 방식 · 시가를 모르면 제외 · 폴백 금지) · 진입 창 ±(L1 과 같은 산식).
5. **손절** = 기준가 − 2.5×ATR20(원 단위 · 호가 내림 · **고정** — 상향·하향 재배치 없음).
6. **청산** — 먼저 오는 것: 손절 · **장후 종가 < SMA20 → 익일 시가**(`rollover-lines` 가 `eodExit` 예약 · 새 사유 라벨) · 보유 **10거래일째** 장후 → 익일 시가(`maxHoldingDays: 10`).
7. 비중 = 종목당 10%(전략 행 `position_size_pct` · 20% 상한 안) · 하락장 상한(2종목·20%·−2%)은 전략 수와 무관한 합계.

## 2. 백테스트와 운영의 차이 (구현 전 확정 · Q 로 묻는다)
- **종목군** — 백테스트 = 신호일 시총 상위 100 · 운영 1단계 풀 = 전 거래일 거래량 상위 30/시장 ∪ KOSPI100. → Q1.
- **익절** — 백테스트 = 익절 없음(20일선 이탈·시간 청산) · 운영 `apply-plan` 은 단기 매매 몫의 빈 익절을 **주도주 L1 판정 파일 대조 통과분만** 허용한다(CLAUDE.md `DN-8` 조항 — ⛔ 다른 키로 넓히지 마라). → Q2.
- **진입 시각** — 백테스트 = 익일 시가 체결 가정 · 운영 = 09:03 계획 → 데몬 MARKET_OPEN(시가 직후 현재가). 차이는 기록만.
- **DE(11:00 마감·손실 청산 재진입 차단)** — 현재 `downtrend-rs-breakout` 전용 · CLAUDE.md `DE` 조항이 다른 전략으로 넓히는 것을 막는다 → 새 전략은 **DE 비적용**(백테스트와 같음). → Q3 확인.

## 3. 변경 지점 (G-CN18 트립와이어 7개 + α)
| # | 파일·대상 | 변경 |
|---|---|---|
| ① | `CLAUDE.md` 운영규칙 3 · 재발 방지 `CN` 조항 | 허용 목록 2개 · 사용자 승인 기록(2026-11-18) |
| ② | `engine/state.mjs::DOWNTREND_ELIGIBLE_KEYS` · GUI 사본 `gui/main/strategyFile.ts` | 키 추가 |
| ③ | 새 마이그레이션 `0038_*`(커밋 시점 최대+1) | `0031` CHECK 의 키 리터럴 확장(같은 방식) · `MIN_SCHEMA` 등 버전 축 확인 |
| ④ | `engine/mirror/map.mjs` `strategyRows`·`positionRow` 버전 술어 | 새 키는 v38 이상 원격에만(옛 DB 23514 로 드레인 정지 방지 · CN 규약) |
| ⑤ | `engine/strategyRules.mjs` | 규칙 등록(`requiredIndicators` · `matchesCandidate` = U∧B∧① · `entryMode` MARKET_OPEN · `maxHoldingDays: 10` · DE 비적용) · `intradayTrigger` 대상 아님 |
| ⑥ | `scripts/seed-strategies.mjs` | 시딩 행(`allowed_regimes: ['DOWNTREND']` · `active: false` · 매핑 `[]` 유지 — 켜는 것은 사용자 GUI 저장) |
| ⑦ | 공급량 실측(CN-0 처럼) | 운영 1단계 풀에서 하락장 날 신호 수를 장후 캔들로 셈(KIS 0) — 구간당 신호일이 너무 적으면 관측이 안 된다 |
| α1 | `engine/indicators.mjs`·`screen-candidates.mjs` | U·B·① 판정에 필요한 지표(SMA20/60 의 5일 전 값 · 거래량 창 · 60일 신고가·터치 이력) — 기존 251봉 D 캔들로 계산(KIS +0) · ⛔ `ema()`·지표 사본 금지 |
| α2 | `scripts/build-plan.mjs` | 하락장 예외일 이 키 후보의 계획(시가 기준가 · 2.5×ATR 손절 · 익절 = Q2) |
| α3 | `scripts/apply-plan.mjs` | DOWNTREND 4축은 허용 목록으로 자동 확장 · 익절 규칙 = Q2 |
| α4 | `scripts/rollover-lines.mjs` | 이 키 분기(라인 재배치 없음 · 종가 < SMA20 → `eodExit` 예약 · 시간 상한) — 위치는 L1 분기와 같은 규약(`STOP_BELOW_CLOSE` 뒤 · 보유일 룰 앞) |
| α5 | `engine/notify/templates.mjs` `REASON_KO`·eodExit 라벨 · GUI·웹 표시 · 용어 사전 | 새 청산 사유 라벨 1개 |
| α6 | `scripts/test-gate.mjs` | G-CN18 기대값 1 → 2 · CN 단일 키 가정 단언 갱신 · 새 G-EI* |

## 4. 불변식
- 하락장 합계 상한(2·20%·−2) · 단기 몫만 · 월간 보유·사용자 정의 전략 하락장 진입 0 · `downtrend-rs-breakout` 동작 불변.
- 손절 우선 · 손절선 고정(하향 0) · 가격 추측 0(시가 모르면 제외) · 현금 현물만.
- KIS 호출 증가 0(장후 캔들·기존 시세로 계산) · LLM 0.

## 5. 배포·관측
- 구현 → `test-gate`·GUI 빌드 → 리뷰 → main → **두 PC 같은 날** 배포(옛 빌드 데몬은 새 키 계획을 `entryStrategyKeys` 로 거부한다 — 안전 방향) → Supabase 마이그레이션 적용 확인 → 사용자가 GUI 하락장 칸에서 선택.
- 관측: 매 하락장 날 신호 수·진입·청산 사유 · 거래별 손익(텔레그램·`trades.jsonl`) — 대장에 행 추가.

## 6. 토큰·비용
LLM 0 · KIS +0(계획 단계는 기존 2단계 시세 호출 안에서 후보 수만큼 · 하락장 정원 2 라 최대 수 건) · 인프라 0.

## 7. 열린 질문 (기본값 ⓐ)
- **Q1 종목군** — ⓐ 운영 1단계 풀 그대로(거래량 상위 ∪ KOSPI100 · 코드 최소 · 백테스트와 다름을 기록) · ⓑ 시총 상위 100(백테스트와 같음 · KRX 시총 원천을 1단계에 새로 연결 — 코드·호출 증가).
- **Q2 익절** — ⓐ 익절 없음(백테스트와 같음 · CLAUDE.md `DN-8` 빈 익절 예외를 이 키로 넓히는 **사용자 승인** 필요 · apply-plan 대조 원천을 새로 정해야 한다) · ⓑ 먼 익절선(예: 기준가 + 5×ATR · 백테스트와 다름 · 규칙 변경 0).
- **Q3 DE** — ⓐ 비적용(백테스트와 같음 · CLAUDE.md DE 조항 그대로) · ⓑ 적용(11:00 마감·손실 재진입 차단 — DE 확대 = 사용자 승인).
- **Q4 키 이름** — ⓐ `downtrend-second-pullback`(표시명 "하락장 신고가 뒤 재눌림").
- **Q5 관측 기간** — ⓐ 거래 30건 또는 3개월 중 먼저 오는 것.
- **Q6 되돌림 조건(사전 고정)** — ⓐ 관측 종료 시 거래당 평균(체결가 기준) < 0 이거나, 관측 중 이 전략 진입이 낀 날의 단기 단계 일일 손실 트립이 3회 이상이면 하락장 매핑에서 뺀다(코드는 남기고 매핑만 · 사용자 보고 뒤).

## 8. 배정
`trading-planner`(Q 확정 반영) → `trading-engineer`(엔진·스크립트·마이그레이션·게이트) + `dashboard-designer`(라벨·표시) → `code-reviewer` → 사용자 요청 시 커밋·배포.

## 9. 사용자 판정 (2026-11-18) · 설계 변경
- **Q1 종목군 = ⓑ 시가총액 상위 100**(백테스트와 같음) — 주도주 L1 이 매일 받는 KRX 전 종목 일별 데이터(시가총액 `MKTCAP`)에서 같은 함수(`topByMcap`)로 뽑는다 · KRX·KIS 추가 호출 0(착수 시 데이터 경로 실측 확인).
- **Q2 익절 = ⓐ 없음** — 단, 빈 익절 면제는 주도주 L1 과 같은 결의 안전장치(`apply-plan` 이 후보가 그날 1단계 신호 파일에 이 전략 신호로 있었는지 대조 · 통과분만)를 둔다. CLAUDE.md `DN-8` 빈 익절 조항을 이 키에 한해 넓힌다(사용자 승인 2026-11-18).
- **진입 시각 = 기본안**(09:03 계획 → 데몬 MARKET_OPEN).
- **청산 변경(사용자 판정)** — 20일선 이탈·시간 상한(10거래일째)은 **다음 날 시가가 아니라 그날 15:00(장 종료 30분 전) 시장가 매도**. 판정식 = 15:00 현재가 < 20일선(오늘 가격을 오늘 종가로 넣은 SMA20) · 매도가 체결되지 않으면(거래정지·VI 등) 다음 날 시가 매도로 넘긴다. 손절은 장중 그대로.
- **CLAUDE.md 충돌 조항 — 확정(2026-11-18 사용자 *"이 전략만 예외로 기록해줘"*)** — *"당일 강제 청산을 붙이지 마라"*(`CN` · 2026-10-20 — `downtrend-rs-breakout` 에 대해 사용자가 고른 하루 보유 방식) · *"새 시장가 매도 경로를 만들지 마라"*(⑤ 2026-09-04 — LW 장 마감 청산이 오기였고 기존 `eodExit: NEXT_OPEN` 으로 충분했다)는 **지우지 않고 이 전략만 예외**로 CLAUDE.md 에 기록했다. 15:00 시장가 매도 경로는 이 전략 전용 1곳 · ⛔ 다른 전략 사용 금지.
- **새 매도 경로의 안전장치(구현·리뷰 필수)** — ⓐ 같은 포지션에 미체결 매도(손절 등)가 있으면 15:00 매도를 내지 않는다(이중 매도 0) ⓑ 일일 손실 청산과 겹치면 한쪽만 ⓒ 거래정지·VI·주문 실패·미체결 = 다음 날 시가 매도(`eodExit` 예약)로 넘긴다 ⓓ KIS 호출은 기존 limiter 안 · 15:00 판정에 쓰는 시세는 보유 감시 패스가 이미 받은 값 ⓔ 판정은 15:00 1회(재시도는 ⓒ 의 넘김뿐).

## 10. 운영 설계 확인 백테스트 `EI-B` (사전 고정 · 결과를 보고 바꾸지 않는다)
- **변형** — `pb-b1c` = EH ① 와 같은 신호·종목군(시총 상위 100)·상한·손절 · **20일선 이탈·시간 상한을 판정일 당일 종가 체결**(운영 15:00 시장가 매도의 일봉 근사 — 15:00 가격은 일봉에 없다 · 판정도 종가로 근사). 시뮬레이터 `closeExit` 경로(이 흐름 전용 · 미지정 흐름 무변화 · `G-EIB1`).
- **실행** — EG·EH 와 같은 조건(F 패치 · `--env-daily-loss -5` · 같은 기준 루트) · P1·P2·P3 × 보수/낙관 × 1,000만/1억 = 12칸 · F parity 6회 재확인(시뮬레이터 파일이 바뀌었다) · **참고 구간 P0 2011-07-01~2015-12-30**(봉인은 이미 소비 — 표본 외 아님 · 판정에 쓰지 않는다 · ① 와 비교만).
- **판정** — ⓐ EH 와 같은 문턱(12칸 모두 총수익 > F ∧ |MDD| ≤ |MDD F| + 1.0%p ∧ 1천만 보수 진입 n ≥ 30) ⓑ **청산 방식 효과** = 같은 칸 `pb-b1`(다음 날 시가 · EH 결과) 대비 거래당 평균·MDD 가 나빠지지 않았는가(보조).
- **청산 사유 집계** — `pb-b1c` 의 당일 종가 청산은 사유 뒤에 `@CLOSE` 가 붙는다(`PB_BELOW_SMA20@CLOSE` · `MAX_HOLDING_DAYS@CLOSE`). 결과 절의 청산 사유 비율은 `@CLOSE` 를 떼고 같은 분류(이탈 / 시간 / 손절)로 묶는다.
- **결과가 정하는 것** — 운영은 사용자 판정대로 15:00 매도로 간다(이 백테스트는 거부권이 아니라 확인). 단 ⓐ 가 크게 깨지면(EH ① 대비 6칸 이상 실패) 구현 전에 사용자에게 보고한다.

## 11. EI-B 결과 (🖧 company_pc · 2026-11-18 · worktree detached `caec550` · 14회 전부 exit 0 · 호출 0)

(집계 수치만 · 원천 행·산출 JSON 커밋 금지 — KRX 약관 §11②)

**검증** — **F parity 합격**(시뮬레이터 변경 뒤에도 2026-11-13 F 상세 6개와 `runs` 12/12 동일 · sha `22e5471e`) · `pb-b1c` sha `94cb0a73` · `experiment.driftWarning` false · 불변식 위반 0 · 최대 RSS 5,182MB · 조건 = EG·EH 와 같다. 신호는 EH ① 와 동일(신호일·행 수 일치).

**판정 ⓐ: 재현 12/12** — 12칸 모두 총수익 > F · MDD 허용 안 · 1,000만 보수 진입 42·53·38(전 구간 n ≥ 30).

| 구간·자금 | F 보수/낙관 · MDD 보수/낙관 | `pb-b1c` 보수/낙관 · MDD 보수/낙관 · 트립 | (참고) EH ① 다음 날 시가 · 보수 |
|---|---|---|---|
| P1 1천만 | −0.7/+0.2 · −11.8/−11.8 | +7.9/+9.0 · −12.3/−12.4 · 1/1 | +8.1 |
| P1 1억 | −5.2/−4.4 · −15.1/−14.1 | +2.2/+3.0 · −11.2/−11.2 · 1/1 | +2.2 |
| P2 1천만 | +6.0/+7.6 · −13.9/−12.8 | +13.9/+15.4 · −13.1/−12.8 · 2/2 | +14.6 |
| P2 1억 | +9.6/+10.5 · −15.6/−15.1 | +13.7/+14.4 · −15.1/−14.5 · 2/2 | +14.7 |
| P3 1천만 | +21.6/+24.8 · −11.9/−11.7 | +25.5/+26.2 · −11.5/−11.5 · 2/2 | +24.3 |
| P3 1억 | +23.8/+30.9 · −14.2/−14.1 | +25.9/+32.3 · −14.1/−14.2 · 4/3 | +24.7 |

**보조 ⓑ 청산 방식 효과(당일 종가 vs 다음 날 시가)** — **중립에 가깝다.** 총수익 P1 거의 같음 · P2 −0.7~−1.0%p · **P3(지금 장에 가장 가까운 구간) +1.2%p** · MDD 비슷. 거래당 평균(1천만 보수) P1 +1.95 vs +1.93 · P2 +1.43 vs +1.58 · P3 +1.17 vs +0.94. 평균 보유 4.0~5.6일(다음 날 시가 대비 약 1일 짧다). 청산 사유 — 20일선 이탈 62~76% · 시간 상한 16~38% · P3 일일 손실 청산 3건(8~9%) · 손절 0~2건.

**참고 구간 P0 2011-07~2015-12(판정 미사용)** — 1천만 −27.2/−26.3%(MDD −32.5/−32.1) · 1억 −33.4/−31.3%(−37.3/−35.8) · 거래당 −1.5% · 승률 22~23% — 봉인 확인(다음 날 시가)과 같은 결 · 당일 매도로 바꿔도 그 구간의 실패는 그대로다.
⚠️ **문서 정합** — 봉인 확인 사전 등록의 "1회 원칙"(4회 뒤 이 구간 다른 변형 금지)은 **봉인 확인 판정의 보호**였다. 봉인은 그 4회로 소비됐고 판정은 이미 "실패" 로 고정됐으므로, 이 P0 2회는 판정을 다시 열지 않는 **참고 실행**이다(§10 사전 고정 · 사용자 지시 EI-B 실행). 봉인 확인 문서에도 같은 주석을 달았다.

**읽는 법** — 15:00 매도 설계는 표본 내 성과를 해치지 않았고 지금 장에 가까운 P3 에서는 조금 나았다 → 운영 설계(§9) 그대로 구현한다. 단, 이 전략의 근거는 여전히 표본 내(2017~26) 재현 + 봉인 구간 실패다 — 모의 계좌 관측(§5 · Q5·Q6 되돌림 조건)이 진짜 시험이다.

## 12. 구현 스펙 (확정 · 2026-11-18 · `trading-planner`)

> **우선순위** — §1·§3·§6 과 이 절이 어긋나면 **이 절이 이긴다**. 특히 §1-4(MARKET_OPEN) · §1-6(장후 판정 → 익일 시가) · §3⑦(1단계 풀 공급량 실측) · §3 α1(screen-candidates 지표) · §3 α4(종가 < SMA20 → `eodExit`) 는 §9 판정(종목군 시총 상위 100 · 익절 없음 + 신호 파일 대조 · 15:00 시장가 매도 · 미체결 시 익일 시가 넘김 · CLAUDE.md 두 조항 이 전략만 예외)으로 **대체됐다**.
> **사용자 확정(2026-11-18)** — Q1 ⓑ · Q2 ⓐ · **Q3 DE 비적용** · **Q4 키 `downtrend-second-pullback`(표시명 "하락장 신고가 뒤 재눌림")** · **Q5 거래 30건 또는 3개월** · **Q6 §7 ⓐ 그대로**.
> 이 절의 전제는 2026-11-18 코드 실측(파일·줄은 착수 시점 HEAD 기준 — 착수 시 다시 연다).

### 12.0 실측으로 확정한 전제 (착수 전에 틀렸으면 이 절 전체를 멈춘다)
| # | 전제 | 실측 근거 |
|---|---|---|
| P1 | KRX 전 종목 일별 원천이 **이미 매일** 로컬에 쌓인다 — `cache/krx-daily/{KOSPI\|KOSDAQ}-YYYYMMDD.json`(12필드: 코드·이름·시·고·저·종·거래량·거래대금·**시총**·상장주식수·등락률·대비) · 직전 거래일부터 비어 있지 않은 **316일** · 갭만 채움(평시 거래일당 KRX 2호출) | `scripts/leader-l1.mjs::collectSnapshots`(쓰기 1곳) · GUI 장후 패스가 **L1 매핑과 무관하게** 매 거래일 spawn(`gui/main/postmarket.ts:462`) · `KRX_API_KEY` 없으면 생략 |
| P2 | 시총 상위 N 함수가 운영 엔진에 1벌 있다 — `engine/leaderL1.mjs::topByMcap(day, markets, n)`(이름 필터 · 원 종가 ≥ 3,000 · 거래량 > 0 · 시총 > 0 · 시총 내림차순) — 백테스트 `virtual-swing.mjs` 가 **이 함수를 import** 한다(:15) → 종목군 정의는 백테스트와 비트 동일 | `leaderL1.mjs:117` |
| P3 | 수정 봉도 같은 함수 — `adjustedSeries(days)`(백테스트 `pbOps` 가 같은 함수) · 원 단위 환산 = `× rawClose_J / close_J` | `leaderL1.mjs:85` · `virtual-swing.mjs:195 atrRawAt` |
| P4 | ⚠️ **KRX 일별매매는 익일 07:40~08:21 게시(관측 1일)** → 장후 F 에는 F−1 자료까지만 있다. L1 은 이 때문에 신호를 1거래일 당겼다(Q10 ⓐ). EI 신호 B(J) 는 "J 의 지지 양봉 → J+1 시가 진입" 이라 하루 당기면 **백테스트가 검증하지 않은 다른 전략**이 된다 | DN-8 스펙 P1·Q10 |
| P5 | 백테스트 신호 = `pullbackSignalAt('B1', bars, j)` = U(`stockUptrendAt`) ∧ B ∧ ①(`secondPullbackAfterHigh`) · 종목군 `PB_POOL=100` · 시총 순 상위 `PB_PICK=5` 에 `pbRank` · 손절 `STOP_K=2.5` · `PB_MAX_HOLD=10` · 비중 `SIZE_PCT=10` · 필요 봉 ≥ 80(① 의 `j−60 ≥ 19`) | `virtual-swing.mjs:37-50,372-420,444-466,494-525` |
| P6 | 백테스트 보유일 = 진입일 장후가 1일째(`holdingDays + 1 >= maxHold`) · `pb-b1c` 는 `STOP_BELOW_CLOSE` 먼저, 그다음 eod(종가 < SMA20) → 없으면 보유 상한 → 당일 종가 매도 | `dn-account-sim.mjs:289-321` |
| P7 | 운영 보유일 = 데몬 진입 시 `holdingDays: 0`(`daemon.mjs:1128`) · 재배치마다 +1 → **N일째 15:00 의 `holdingDays` = N−1** · `holdingDays + 1 >= 10` = 10일째(백테스트와 같다) | `rollover-lines.mjs:406-409` |
| P8 | 원격 `positions.strategy_key` 만 `strategies` FK(0006:166) · watchlist(0020)·이력(0034)은 FK 없음 | `supabase/migrations` grep |
| P9 | 마이그레이션 최대 = `0037_backtest_runs.sql` → 새 번호 **0038**(커밋 시점 최대+1 재확인 · 건너뛰지 않는다) · `G-DU9` 가 "최대 번호 = 0037" 을 단언한다(→ 하한으로 바꿔야 한다) | `test-gate.mjs:35521` |

### 12.1 결정 D1 — 신호는 **별도 흐름**, 판정 시각은 **2단계 머리(09:03)**, 원천은 **KRX 캐시**
- **신호 판정 위치 = 별도 흐름**(L1 과 같은 결): 신호 스크립트 → 신호 파일 → `build-plan` 별도 입력 → `apply-plan` 이 같은 파일로 대조. 근거 ① `screen-candidates`·`matchesCandidate` 경로로 가면 1단계 풀(거래량 상위 ∪ KOSPI100)이 종목군이 되어 Q1 ⓑ 위반 ② 1단계 목록에 섞으면 규칙 없는 사용자 정의 전략(fail-open `G-D13`)이 EI 종목을 가져간다(CLAUDE.md DN-8 조항과 같은 이유) ③ 빈 익절 면제의 대조 원천이 "계획이 받지 않은 독립 파일" 이어야 손 초안 우회가 닫힌다.
- **판정 시각 = 2단계 머리**(P4 때문). §9 문구의 *"1단계 신호 파일"* 은 **"2단계 머리 신호 파일"** 로 읽는다 — 안전장치의 성질(계획 밖 결정론 파일 대조)은 같고 시각만 다르다. 사용자 승인 2026-11-18(§12.10 A1).
- **원천 = `cache/krx-daily/`**(P1~P3) — KIS D 캔들(`state/candles/`)은 쓰지 않는다. 백테스트와 같은 원천·같은 함수라 신호 parity 가 산다.
- **호출량** — 2단계 머리에서 J(= 오늘의 직전 거래일) 스냅샷이 캐시에 없으면 그 하루 2시장만 KRX 로 받아 **캐시에 저장**한다(2호출). 그날 장후 `leader-l1` 은 J 를 캐시에서 읽고 다시 받지 않는다 → **평시 KRX 순증 0 · KIS 순증 0**(하락장 ∧ EI 활성인 날만 시각이 당겨질 뿐). 미게시(0행)·실패 = **그날 EI 입력 0**(fail-closed · 텔레그램 2단계 알림 1줄) — 재시도·폴백 없음.
- **기각한 대안**(기록) ⓐ L1 식 장후 판정 = 신호 J = 진입일 −2(미검증 변형) ⓑ KIS D 캔들로 상위 100 = KOSPI100 밖 종목(코스닥 상위 등 추정 20~30종목)의 D봉 251 백필 +60~90건 1회 + 매 장후 +20~30건/일 — **제0원칙 승인 사항**이라 채택하지 않았다.

### 12.2 신규 모듈 `engine/secondPullback.mjs` (I/O 0 · 순수 · 1벌)
⛔ 분석 도구(`virtual-swing.mjs`)는 고치지 않는다 — 동치는 `G-EI2` parity 로 잰다(DN-8 D2 선례). 엔진이 `scripts/` 를 import 하지 않는다.
- **상수**(⛔ 사본 금지): `POOL_N = 100` · `PICK_N = 5` · `STOP_K = 2.5` · `TOUCH = 1.01` · `VOL_RATIO = 0.8` · `LOOK = 60` · `U_BARS = 65` · `MAX_HOLD = 10` · `WINDOW_DAYS = 90`(신호 창 · ≥ 80 + 여유) · `EXIT_FROM_HHMM = 1500` · `EXIT_TO_HHMM = 1520`(REGULAR 끝 · `calendar.mjs:134`) · `SIGNAL_VERSION = 1` · `SIGNAL_RULE = 'EH1_SECOND_PULLBACK'`. `MIN_K`·`MAX_PRICE_MULT`·`BASIS_GAP_MAX`·`ATR_N` 는 `leaderL1.mjs` 에서 import(진입 창 = L1 산식 · §1-4). 키는 `engine/state.mjs::DOWNTREND_SECOND_PULLBACK_KEY` 를 import(순환 회피 — state 가 이 모듈을 import 하지 않는다).
- `stockUptrendAt(bars, j)` · `supportBounceAt(bars, j)`(= 백테스트 B 분기) · `secondPullbackAfterHigh(bars, j)` — 식·봉 부족 처리(false)·결측 처리 **백테스트와 문자 그대로 같은 술어**. `eiSignalAt(bars, j) = stockUptrendAt ∧ supportBounceAt ∧ secondPullbackAfterHigh`.
- `judgeEi({ days })` — `days` = J 로 끝나는 비어 있지 않은 KRX 일 `WINDOW_DAYS` 개(두 시장 모두 행 있음 · 날짜 오름차순). 하나라도 어기면 `{ ok:false, reason }`(부분 원천 판정 금지). 절차: `series = adjustedSeries(days)` → `U = topByMcap(days.at(-1), ['KOSPI','KOSDAQ'], POOL_N)` → U 순서대로 `j = series.get(tk).at.get(J)` · `eiSignalAt` 참 · `atr20 = atr(bars[j−20..j], 20) × rawClose_j/close_j` 유한 양수인 것만 → 앞에서 `PICK_N` 개 → `rank = 1..` · `closeJ = rawClose_j` · **`closes19 = bars[j−18..j].close × rawClose_j/close_j`**(원 단위 J 축척 · 길이 19). 반환 `{ ok:true, signalDate: J, universeSize: U.length, picks }`(0건도 ok).
- `checkEiSignal(doc, effectiveDate)` — 형식 검사 1벌(build-plan·apply-plan 공용): version/rule · `signalDate`·`effectiveDate` ISO · `effectiveDate === 인자` · `picks` 배열 0~5 · 각 `rank === i+1` · 6자리 티커 중복 0 · name · market ∈ 두 시장 · `atr20`·`closeJ` 유한 양수 · `closes19` 길이 19 전부 유한 양수. ⛔ 고치거나 채우지 않는다.
- `eiInputsFrom(doc, today)` — `checkEiSignal` 통과분만 `{ ticker, name, market, indicators: { eiRank, atr20, closeJ, closes19 }, signalDate }`.
- `eiLines(ref, atr20, market)` = `{ stop: floorToTick(ref − 2.5×atr20), minPrice: floorToTick(ref − 1×atr20), maxPrice: ceilToTick(ref × 1.01) }`.
- `planEiCandidate({ ticker, name, market, open, previousClose, atr20, closeJ, closes19, rank, signalDate, baseEquityKRW, positionSizePct, regime, oneShareBudget })` — `planLeaderCandidate` 와 같은 순서·같은 거부(ATR·종가·시가·전일 종가 유한 양수 · `|previousClose/closeJ − 1| ≤ 0.3` · `0 < stop < minPrice ≤ ref < maxPrice` · `oneShareBudget(base, pct, maxPrice)` 1주 불가 = `BUDGET_BELOW_ONE_SHARE`). `ref = open`. 후보: `capitalBucket:'satellite'` · `strategyKey: EI` · `conviction:'MEDIUM'` · `entry: { mode:'LIMIT_ON_DIP', minPrice, maxPrice, splits:[{ seq:1, pctOfBudget:100, price:maxPrice }] }`(§1-4 "MARKET_OPEN" 을 대체 — 상한 없는 시장가 대신 L1 과 같은 상한 지정가 · apply-plan 대조 재사용) · `budgetKRW` · `stopLoss:{ price: stop, pct }` · **`takeProfit: []`** · `trailingStop`·`riskReward` 키 없음 · `ei: { rank, atr20, closeJ, closes19, signalDate, ref }` · `strategyTag: \`${regime} · 신고가 뒤 재눌림 ${rank}위\`` · `rationale`(손절 2.5×ATR 고정 · 익절 없음 · 15:00 20일선 판정).
- `eiCandidateViolations(c, doc, asOfDate)` — `leaderCandidateViolations` 와 같은 축 + `ei.rank`·`ei.atr20`·`ei.closeJ`·`ei.closes19`(원소별 `===`) 가 파일 값과 같음 · 선 3개를 `eiLines(ei.ref, ei.atr20)` 로 재산출 대조 · `takeProfit` 정확히 `[]`.
- `eiRefViolation(c, q)` — `typeof q.open === 'number' && c.ei.ref === q.open` 아니면 위반(허용오차 0 · `leaderRefViolation` 과 같다).
- `isEiPosition(p) = positionBucket(p) === 'satellite' && p?.strategy_key === EI` — ⛔ `stopLossExempt`·`isLeaderL1Position` 과 합치지 마라.
- `eiSma20(closes19, price) = (Σ closes19 + price) / 20`(입력 검사 실패 = `null`).
- `eiBasisOk(basis, prevTradingIso, refPrice)` = `basis.basisDate === prevTradingIso` ∧ `closes19` 길이 19 전부 유한 양수 ∧ `|refPrice / closes19[18] − 1| ≤ BASIS_GAP_MAX`(분할·병합 가드 — 어기면 기준 없음).

### 12.3 신호 스크립트 `scripts/ei-signal.mjs` + KRX 캐시 헬퍼
- `scripts/leader-l1.mjs` 에 export 2개 추가(**캐시 쓰기 주체는 이 모듈 1곳 유지**): `fetchSnapshotDay({ key, fetchImpl, ymd })` — 두 시장 중 캐시에 없는 쪽만 `krxGet` 1회씩(⛔ `RETRY_DELAY_MS` 대기 없음 · 2단계 시간 예산) → `snapshotRows` 검증 통과분만 `writeJSON` · 결과 `{ ok, reason }`(`EMPTY`=미게시 · `KEY_MISSING` · `FETCH_FAILED` · `PARTIAL` · `BAD_RESPONSE`) · ⛔ 0행을 휴장 `[]` 로 저장하지 않는다(J 는 직전 거래일 = 미게시). `readSnapshotWindow(endYmd, n)` — `previousTradingDay` 로 거슬러 비어 있지 않은 날 n 개(휴장 `[]` 건너뜀 · 하나라도 부재·손상 = `null`).
- `ei-signal.mjs`(인자 없음 · 드라이런 축 없음 = 시장 사실): E = 오늘(KST) · J = `previousTradingDay` · `fetchSnapshotDay(J)` → `readSnapshotWindow(J, WINDOW_DAYS)` → `judgeEi` → `cache/ei-signal/signal-<E>.json` 원자적 쓰기(같은 값이면 재쓰기 생략 · `writeJudgment` 와 같은 결) · stdout 마커 `EI_SIGNAL_LINE <본문>` 1줄(예 `🔵 신고가 뒤 재눌림 — 기준 MM-DD · 신호 n건: 이름·이름` / `⚪ … KRX 미게시 · 오늘 입력 0`). **exit 0 = 처리 끝(입력 0 포함) · 1 = 예외.** ⛔ KRX 키·URL·응답 본문 로그 금지(`krxGet` 소유) · 원천·신호 파일 커밋·미러 금지(KRX 약관 · `cache/`).
- **호출 위치** — `scripts/premarket.mjs::runStage2` 의 `checkStage2Preconditions` 직후 · `build-plan` spawn **앞**. 조건 = `regime === 'DOWNTREND'` ∧ `resolveActiveStrategies(regimeData, loadSettings(), loadStrategies()).list` 에 EI 키 있음. 아니면 부르지 않는다(KRX 0). **예외·exit 1 은 삼키고 계속**(stderr 1줄 · 2단계 exit code·계획 생성 불변 — EI 입력 0 이 될 뿐). 마커 줄은 2단계 완료 알림에 1줄로 싣는다(`lineFromStdout` 같은 규약 · 발송 +0). 소요 상한 = `httpTimeoutMs()` × 2(시도 2) — `BH` 의 2단계 시각 파생에 영향 없음을 리뷰가 확인.

### 12.4 1단계·`build-plan`·`apply-plan`
1. **`screen-candidates.mjs:874` 조기 반환 술어** — `resolveActiveStrategies(...).list.length === 0` → `.list.filter((x) => x.key !== DOWNTREND_SECOND_PULLBACK_KEY).length === 0`. EI 만 매핑한 하락장 날 1단계 KIS ~183건을 아낀다(빈 1단계 파일 · 2단계 정상 진행). ⛔ 그 밖 DOWNTREND 분기 무변경.
2. **`build-plan.mjs` 7-E** — L1 입력 블록(:1780) 옆에 EI 블록: `!coreOnly && activeStrategies.some((x) => x.key === EI)` 일 때만 `readJSON(cachePath('ei-signal', \`signal-${today}.json\`))` → `null` = "오늘 신호 파일 없음" · 판독 예외·형식 위반 = 입력 0 + stderr 1줄(계획을 막지 않는다) → `eiInputs = satelliteInputsOf(raw, held, priced, skipped, reasons)`.
3. **`fillSatelliteFlows` 일반화** — 별도 흐름 표 `{ [LEADER_L1_KEY]: leaderInputs, [EI]: eiInputs }` · 나머지 키 = 1단계 입력. 흐름 순서 = 각 흐름 키(나머지 흐름은 별도 흐름 키가 아닌 첫 원소)가 `activeStrategies` 에서 처음 나오는 인덱스 오름차순. 흐름별 전략 목록은 자기 키만. 슬롯 공유·앞 흐름 티커 제외·정원 소진 규약 그대로. ⛔ 한 목록으로 합치지 마라. **EI 부재 시 현행과 비트 동일**(기존 G-DN8 흐름 단언이 그대로 초록).
4. **`tryPlan` EI 갈래** — L1 갈래(:1843) 바로 뒤, 같은 위치·같은 선행 게이트(공시 K · 세션 · 시세 · `quoteIsLive` · 이상치 · 상태)를 지난 뒤: `planEiCandidate({ …, open: q.open, previousClose: q.previousClose, positionSizePct: strategyToParams(strategies?.[EI])?.positionSizePct })` → 실패 `pushSkip(r.code ?? 'PLAN_REJECTED')` → `quoteLineViolations` → 재무 D(`getFundamentals`·`financialVerdict` · L1 과 같다 — 백테스트에 없던 안전 제외 · 캐시 TTL 30일 · 후보 ≤ 5) → `{ ...r.candidate, indicators: c.indicators }`. ⛔ `resolveEntryRef`·`planCandidate`·`applyDerivedLines`·`resolveIntradayTrigger` 를 거치지 마라.
5. **`apply-plan.mjs`** — (a) `noTakeProfitAllowed`(:80) 술어에 `|| (c.capitalBucket === 'satellite' && c.strategyKey === DOWNTREND_SECOND_PULLBACK_KEY)` 추가(⛔ 그 밖 키·몫 미상으로 넓히지 마라). (b) L1 대조 블록(:319~333) 뒤에 같은 모양의 EI 블록 — `cache/ei-signal/signal-<todayIso>.json` 판독 실패·`checkEiSignal` 실패·`eiCandidateViolations` 위반 하나라도 = 계획 **전체** 거부(exit 1 · 경로 `candidates[i].ei`). (c) KIS 대조 루프(:936) L1 옆에 `eiRefViolation` → 새 코드 `EI_REF_MISMATCH`(라벨 `'재눌림 기준가가 당일 시가와 다름'` · REJECT 표 :64 옆). (d) DOWNTREND 4축(:122~141)은 허용 목록 판정이라 **코드 무변경**(후보 ≤ 2 · 노출 ≤ 20% 합계 그대로).
6. **`engine/strategyRules.mjs`** — `[DOWNTREND_SECOND_PULLBACK_KEY]: defineRule({ requiredIndicators: ['eiRank'], test: (ind) => Number.isInteger(ind.eiRank) && ind.eiRank >= 1 && ind.eiRank <= PICK_N, entryMode: 'LIMIT_ON_DIP', maxHoldingDays: 10 })` — 목적은 fail-open 차단(1단계 후보는 `eiRank` 가 없어 배정 0). `entryCutoffHhmm`·`lossReentryBlock` **없음**(Q3 DE 비적용). `intradayTrigger.mjs::LW_TRIGGER_KEYS` 에 넣지 않는다.

### 12.5 데몬 — 진입 기록 · 15:00 시장가 매도 경로(이 전략 전용 1곳)
1. **진입**(`daemon.mjs:1107` `newPos`) — `c.strategyKey === EI` 이고 `c.ei.closes19`·`c.ei.signalDate` 가 형식을 지키면 `eiBasis: { basisDate: c.ei.signalDate, closes19: [...c.ei.closes19] }`, 아니면 `null`(⛔ 지어내지 않는다). 다른 키는 필드를 싣지 않는다. 진입 당시 확정 · 이후 바꾸는 곳은 재배치(§12.6) 하나.
2. **순수 판정** `engine/risk.mjs::evaluateEiAfternoonExit(p, { price, previousClose, hhmm, today, prevTradingIso })` → `null` | `{ verdict, sma20, signal }`:
   - `null` 조건: `!isEiPosition(p)` · `!(EXIT_FROM_HHMM <= hhmm < EXIT_TO_HHMM)` · `p.eiExitCheck?.date === today`(래치) · `!(p.qty > 0)`.
   - `basisOk = eiBasisOk(p.eiBasis, prevTradingIso, previousClose)` · `sma20 = basisOk ? eiSma20(p.eiBasis.closes19, price) : null`.
   - `verdict` = `sma20 !== null && price < sma20` → `'SELL_SMA20'` · 아니면 `(p.holdingDays ?? 0) + 1 >= 10` → `'SELL_MAX_HOLD'` · 아니면 `basisOk ? 'HOLD' : 'NO_BASIS'`(백테스트처럼 이탈이 시간 상한보다 먼저).
   - `signal` = SELL 이면 `sell(p, p.qty, true, REASON.AFTERNOON_EXIT)`(시장가 · 전량) · 아니면 `null`.
3. **배선**(`maybeHoldingPass` 루프 · :1389) — `if (signal) {…}` 와 `else if (… coreSellBy …)` 사이에 `else if (phase === 'REGULAR' && !dailyLossTripped && isEiPosition(p))` 갈래. 그 안에서 위 함수를 **이번 패스가 받은 `q`**(ⓓ — KIS 추가 0)로 부르고, 결과가 있으면 `positionsData.positions[i] = { ...현재, eiExitCheck: { date, verdict, price, sma20 } }` · `changed = true` → `signal` 이면 `executeSellSignal(signal, positionsData, { name, avgBuyPrice, reasonLabel: afternoonExitLabel(verdict) })`. **반환값과 무관하게 재시도 0**(래치는 주문 전에 메모리에 선다 → 같은 패스 끝 `savePositions` 로 파일·미러).
   - 안전장치 대응: ⓐ 미체결 주문 있는 포지션은 루프 앞 `hasPendingOrder` → `continue`(:1321)라 판정 자체가 없다(래치 없음 → 창 안 다음 패스가 다시 본다 · 창 끝까지 계속이면 판정 없음 → §12.6 대체 판정) ⓑ `!dailyLossTripped` — 트립이면 일일 손실 청산이 소유(EI 는 단기 몫이라 대상) ⓒ 실패·거부·미체결·거래정지 = 장후 재배치가 `eodExit NEXT_OPEN` 으로 넘긴다(§12.6 · **데몬은 `eodExit` 을 쓰지 않는다** — 쓰면 REGULAR 의 eodExit 분기(:1326)가 같은 날 즉시 재매도 = ⓔ 위반) ⓓ 시세 = 이번 패스의 `q` · 주문은 `executeSellSignal`(limiter·`hldg_qty` 상한·pendingOrder) ⓔ 래치 `eiExitCheck.date === today` — 재기동해도 파일에서 승계(15:00 대에는 `sync-state` 가 돌지 않는다).
   - **손절 우선** — 같은 패스에서 `evaluateHolding` 이 손절 시그널을 내면 `if (signal)` 갈래가 먼저 먹고 EI 갈래에 도달하지 않는다(§6.1 불변).
4. **REASON** — `risk.mjs::REASON.AFTERNOON_EXIT = 'AFTERNOON_EXIT'`(발동 메커니즘 = "15시 판정 매도" · AB: 손익 축 아님) · `templates.mjs::REASON_KO.AFTERNOON_EXIT = '🔵 15시 판정 청산'` · 하위 라벨 `daemon.mjs::afternoonExitLabel(verdict)`(eodExitLabel 옆 · `SELL_SMA20` → `'🔵 20일선 이탈 15시 청산'` · `SELL_MAX_HOLD` → `'🔵 보유 상한 15시 청산'` · 그 밖 `null`). ⛔ `orders.reason` CHECK 금지(0018 유지). `docs/ARCHITECTURE.md` §4.4 `reason` 값 목록에 추가.
5. **eodExit 라벨** — `eodExitLabel` 에 `'BELOW_SMA20'` → `'🔵 20일선 이탈 청산'`(REASON 은 `EOD_LIQUIDATE` 그대로 · AB).

### 12.6 `rollover-lines.mjs` EI 분기 (넘김의 유일한 소유자)
- **위치** — `rollover()` 의 `STOP_BELOW_CLOSE`(:353) **뒤** · L1 분기(:366)와 나란히(대상이 서로소) · 보유일 룰(:406 `staleDue`·`maxHoldDue`) **앞**. 그래서 라인 재배치 4분기·파생·STALE·본전 상향·익절 재계산이 전부 닿지 않는다(손절선 고정 · 하향 0 · 상향 0).
- **술어**(`today` = KST 오늘 · `prev` = 직전 거래일 ISO · `close` = 기존 `closeByPos.get(pos).price`(오늘 D봉 또는 관측값 · `closeOf`) · `after = (pos.holdingDays ?? 0) + 1`):
  1. `pos.pendingOrder?.side === 'buy'` → 예약 없음 + `rolloverChanges` "매수 대기 중 보류"(기존 `maxHoldDue` 의 `!pendingOrder` 와 같은 이유). 매도 pending 은 장후엔 죽은 주문이라 막지 않는다(다음 날 데몬 `hasPendingOrder` 가 해소 전 매도를 막는다).
  2. `chk = pos.eiExitCheck?.date === today ? pos.eiExitCheck : null` · `basisOk = eiBasisOk(pos.eiBasis, prev, close)` · `sma = basisOk ? eiSma20(pos.eiBasis.closes19, close) : null`.
  3. 예약 사유 = `chk?.verdict === 'SELL_SMA20'` → `'BELOW_SMA20'` · `chk?.verdict === 'SELL_MAX_HOLD'` → `'MAX_HOLDING_DAYS'` · (`chk === null || chk.verdict === 'NO_BASIS'`) ∧ `sma !== null` ∧ `close < sma` → `'BELOW_SMA20'`(데몬이 15:00 판정을 못 한 날의 대체 판정 = §1-6 원래 규칙) · `after >= 10` → `'MAX_HOLDING_DAYS'` · 아니면 없음. **`chk.verdict === 'HOLD'` 인 날은 종가 이탈로 예약하지 않는다**(판정 1회 존중).
  4. 사유가 있으면 `eodExit: { reason, scheduledAt: 'NEXT_OPEN' }` — 단 이미 **발동하는** 예약이 있으면(`pos.eodExit && !eodExitDormant(pos)`) 덮지 않는다(L1 규약).
  5. **기준 롤포워드** — `basisOk` 면 `eiBasis = { basisDate: today, closes19: [...closes19.slice(1), close] }` · 아니면 `eiBasis: null` + stderr 경고 1줄(이후 15:00 은 시간 상한만 · 손절은 그대로). `closeOf` 가 관측값(`OBSERVED`)이면 기존 경고 문구를 그대로 낸다.
- `holdingDays` +1 은 기존 공통 경로(:584)가 그대로 한다 · 후보 F(무감시 예약)는 EI 도 대상(손절선이 있으므로 정상 시 무접촉).
- **백테스트 대응**(P6·P7) — 판정일 = 진입일 포함 N일째 · 10일째 15:00 매도 · 15:00 미체결은 다음 날 시가(백테스트 `@CLOSE` 근사의 운영 차이 · 관측 대장에 기록).

### 12.7 DOWNTREND 축 · 스키마 · 미러 · 시딩 (G-CN18 7지점)
| G-CN18 # | 변경 |
|---|---|
| ① | CLAUDE.md(§12.9) |
| ② | `engine/state.mjs` — `export const DOWNTREND_SECOND_PULLBACK_KEY = 'downtrend-second-pullback'` · `DOWNTREND_ELIGIBLE_KEYS = Object.freeze([DOWNTREND_STRATEGY_KEY, DOWNTREND_SECOND_PULLBACK_KEY])`(순서 = 정의 순 · 매핑 순서가 우선순위). `gui/main/strategyFile.ts:168` 사본 같은 2원소. 상한 상수 2·20 불변. |
| ③ | `supabase/migrations/0038_downtrend_second_pullback_check.sql` — `drop constraint if exists no_downtrend_strategy` → `add constraint no_downtrend_strategy check ('DOWNTREND' <> all(allowed_regimes) or (strategy_key in ('downtrend-rs-breakout', 'downtrend-second-pullback') and allowed_regimes = array['DOWNTREND']::text[]))` · `insert into public.schema_version (version) values (38) on conflict do nothing` · `notify pgrst, 'reload schema'`. 기존 행은 옛 CHECK 를 만족 → 영구 정지 없음. default·트리거·FK·GRANT 변화 0. `VITE_APP_MIN_SCHEMA_VERSION` 6 유지. 0031 파일 무변경(G-CN11 그대로). |
| ④ | `engine/mirror/map.mjs` — `export const DOWNTREND_SECOND_PULLBACK_SCHEMA_VERSION = 38` · 술어 1벌 `downtrendKeyPushable(key, v) = (key === DOWNTREND_STRATEGY_KEY && v >= 31) \|\| (key === DOWNTREND_SECOND_PULLBACK_KEY && v >= 38)` — `strategyRows` 필터(:424 `return pushable && ar.length === 1`) · `positionRow`(:135 `DOWNTREND_ELIGIBLE_KEYS.includes(k) && !downtrendKeyPushable(k, v) ? null : str(k)`) 두 곳이 이것만 쓴다. `eiBasis`·`eiExitCheck` 는 `doc`(v22+)에만 실린다(컬럼 0). `test-supabase-mirror` 스텁의 CHECK 흉내를 버전별(v31 키 1개 · v38 키 2개)로. |
| ⑤ | `strategyRules.mjs` 규칙(§12.4-6) · `intradayTrigger` 비대상 |
| ⑥ | `scripts/seed-strategies.mjs` `STRATEGIES` 행: `{ strategy_key, display_name: '하락장 신고가 뒤 재눌림', max_positions: 2, position_size_pct: 10, stop_loss_pct: -99, take_profit_1_pct: 0.01, take_profit_2_pct: 0.02, trailing_stop_pct: 0.01, max_daily_loss_pct: -2.0, allow_new_entry: true, allowed_regimes: ['DOWNTREND'], active: false }`(% 자리표시는 L1 과 같은 이유 — 선은 ATR 로 만들고 데몬은 embedded 값만 본다 · −2 = 하락장 바닥). `DISPLAY_NAME_RENAMES` 대상 아님. 출하 매핑 `downtrend_strategy_keys: []` 유지 · `downtrendMappingDefault` 무변경(새 행은 이번 부팅에 채워져 물질화 대상 아님 — 게이트로 확인). |
| ⑦ | 공급량 실측 — §3⑦ 의 "1단계 풀" 대신 **KRX 캐시 316일 위 `judgeEi` 일별 신호 수**(KRX·KIS 0 · 1회 분석 스크립트 출력 · 커밋 금지 수치는 집계만). 하락장 판정일의 신호일 비율을 §5 관측 대장 첫 행으로. |

### 12.8 불변식 (리뷰 차단 대상)
- 하락장 합계 상한 2종목·20%·−2% 불변 · 단기 몫만 · 월간 보유·사용자 정의 전략 하락장 진입 0 · `downtrend-rs-breakout` 동작 비트 불변(DE 포함).
- 손절 우선 · EI 손절선 고정(재배치 0) · 가격 추측 0(시가·기준 모르면 제외/판정 없음) · 현금 현물만.
- 15:00 매도는 **EI 포지션 · REGULAR · 15:00~15:20 · 하루 1판정 · 재시도 0** · ⛔ 다른 전략이 `AFTERNOON_EXIT` 경로를 쓰게 하지 마라 · 데몬은 EI 에 `eodExit` 을 쓰지 않는다.
- 빈 익절 면제 = 코어 ∨ (단기 ∧ L1 판정 파일 대조) ∨ (단기 ∧ EI 신호 파일 대조) — 그 밖 0.
- KIS 순증 0 · LLM 0 · KRX 평시 순증 0(하락장 ∧ EI 활성일에 J 수집 시각만 당겨짐).

### 12.9 CLAUDE.md 갱신 문구 (같은 커밋)
1. **운영규칙 3** — "현재 `downtrend-rs-breakout` 1개" → "현재 `downtrend-rs-breakout`·`downtrend-second-pullback` 2개(EI · 2026-11-18 사용자 승인)".
2. **CN 조항** — 허용 목록 2개 · 판정 지점에 `screen-candidates` 조기 반환 술어(별도 흐름 키 제외) 명시 · `0031` 리터럴 → "`0031`·`0038` 리터럴" · ⛔ `downtrendKeyPushable` 를 키별 버전 밖으로 넓히지 마라.
3. **DN-8 조항** — "빈 익절 예외는 `apply-plan` 판정 파일 대조 통과분만" → "… L1 판정 파일 또는 EI 신호 파일(`cache/ei-signal/`) 대조 통과분만(⛔ 다른 키·몫 미상으로 넓히지 마라)" · "build-plan 의 L1 입력은 별도 흐름" 에 EI 를 병기.
4. **EI 15:00 경로** — CN 조항·⑤ 재추론 금지 ②의 기존 예외 주석(*"유일한 예외 = 후보 `EI` … 15:00 시장가 매도 · 구현 전"*)에서 **"구현 전" 삭제**하고 위치를 적는다: `risk.mjs::evaluateEiAfternoonExit` + `maybeHoldingPass` 1갈래 · 넘김 = `rollover-lines` EI 분기 · ⛔ 데몬이 EI `eodExit` 을 쓰게 하지 마라(같은 날 재매도) · ⛔ 신호를 장후 F−1 판정으로 옮기지 마라(P4 — 미검증 변형).

### 12.10 사용자 승인·확인 필요
- **A1 (사용자 승인 2026-11-18 — "09:03 직전 판정")** §9 *"1단계 신호 파일"* → **2단계 머리(09:03) 신호 파일**로 바꾼다(KRX 익일 게시 때문 · 안전장치 성질 동일). 기각한 대안: ⓐ(신호 J−1 · 미검증) · ⓑ(KIS +20~30건/일 · 승인 필요).
- **A2 (확인 필요 · 실측)** KRX J 자료가 **09:03 전에 게시되는가** — 관측 1일(07:40~08:21). 첫 2주 `EI_SIGNAL_LINE` 의 `KRX 미게시` 빈도를 대장에 기록 · 잦으면 재기획.
- **A3 (정보)** 백테스트 대비 운영 차이: 재무 D 제외(L1 과 같음) · 진입 = 시가 직후 상한 지정가(ref×1.01) · 15:00 가격 판정(백테스트는 종가 근사) · 미체결 넘김.
- KIS 호출 증가 **없음**(오히려 EI 단독 하락장일 1단계 −~183) — 제0원칙 승인 불요.

### 12.11 배정
| 작업 | 담당 |
|---|---|
| `engine/secondPullback.mjs` · `state.mjs` 키·목록 · `strategyRules` · `risk.mjs`(REASON·`evaluateEiAfternoonExit`) · `daemon.mjs`(진입 `eiBasis` · 15:00 갈래 · 라벨 2) · `templates.mjs` REASON_KO · `leader-l1.mjs` export 2 · `scripts/ei-signal.mjs` · `premarket.mjs` 배선 · `screen-candidates` 술어 · `build-plan`(입력·흐름 일반화·갈래) · `apply-plan`(면제·대조·REF) · `rollover-lines` EI 분기 · `mirror/map.mjs` · 마이그레이션 0038 · `seed-strategies` · `strategyFile.ts` 사본 · test-gate·test-supabase-mirror · ARCHITECTURE §4.3(`eiBasis`·`eiExitCheck`)·§4.4·§4.11 옆 새 §(신호 파일) · CLAUDE.md §12.9 | `trading-engineer`(1회분) |
| `operatingRules.ts` **2벌**(`gui/renderer/src/shared/lib`·`frontend/src/lib`)에 EI 표시 상수(손절 `'2.5×ATR(20) 고정'` · 익절 `'없음 · 15시 20일선 판정'` · 트레일링 `'없음'` — 없으면 카드가 자리표시 −99%·0.01% 를 사실처럼 편다) · `shared/glossary.json` 항목("하락장 신고가 뒤 재눌림" · "15시 판정 청산" · `aka` 필수) · GUI 빌드 2종 | `dashboard-designer` |
| 리뷰(주문·리스크·미러 = 차단 게이트) | `code-reviewer` |
| 커밋·두 PC 같은 날 배포 → Supabase v38 확인 → 사용자가 GUI 하락장 칸에서 선택 | `git-release-manager`(사용자 요청 시) |

### 12.12 게이트 (`G-EI*` · 역주입은 exit code 로만 판정)
| ID | 단언 | 역주입(빨개져야 한다) |
|---|---|---|
| G-EI1 | 상수 값(100·5·2.5·1.01·0.8·60·65·10·90·1500·1520) · `MIN_K`·`MAX_PRICE_MULT`·`BASIS_GAP_MAX` 가 leaderL1 import(리터럴 사본 0) | `STOP_K = 2` |
| G-EI2 ★★ | parity — 합성·난수 봉 ≥ 500 케이스에서 `eiSignalAt(bars,j) === !!pullbackSignalAt('B1',bars,j)` · `stockUptrendAt`·`secondPullbackAfterHigh` 각각 동치 · 봉 부족·결측 = false | 엔진 ① 의 `t < j` → `t <= j` |
| G-EI3 | `judgeEi` — 창 89일·한 시장 빈 날 = ok:false · U 순서·상위 5·rank · `closes19` 길이 19·원 단위(분할 픽스처에서 J 축척) · `atr20` = `atrRawAt` 식 | `closes19` 를 `bars[j−19..j−1]` |
| G-EI4 | `checkEiSignal`·`eiCandidateViolations`·`eiRefViolation` — 각 축 위반 1건씩 거부 · 정상 통과 · `takeProfit` 누락·`[{}]` 거부 | `closes19` 대조 삭제 |
| G-EI5 ★ | `fillSatelliteFlows` — EI 부재 시 기존 L1 흐름 결과 비트 동일 · 사용자 정의 fail-open 전략이 EI 입력을 못 가져감 · 매핑 순서대로 흐름 순서 | EI 입력을 1단계 목록에 concat |
| G-EI6 | build-plan 하락장 픽스처(신호 파일 2건) → 후보 = EI·satellite·`takeProfit:[]`·`entry.maxPrice = ceil(open×1.01)`·손절 = floor(open−2.5ATR) · 신호 파일 없음/손상 = EI 0 · exit 0 | 손절 내림 → 올림 |
| G-EI7 ★ | apply-plan(임시 `STOCK_ROOT`) — EI 빈 익절 통과(대조 통과분) · 신호 파일 밖 티커·`ei.atr20` 변조 = exit 1 · 다른 단기 키의 빈 익절 = exit 1 | 면제 술어에서 대조 블록 제거 |
| G-EI8 ★★ | `evaluateEiAfternoonExit` — 14:59·15:20 null · 래치 날 null · 손절 시그널 있는 패스에서 미호출(배선 grep: `else if` 체인 순서 `signal` → EI → core) · SMA 우선 · 10일째 MAX · 기준 날짜 불일치·괴리 >30% = NO_BASIS(매도 없음) · `dailyLossTripped` 시 미호출 · 비-EI 키 null | 래치 비교 삭제(같은 날 두 번째 호출이 SELL) |
| G-EI9 ★ | 데몬 배선 — 주문 실패(`executeSellSignal` false)에도 래치 저장·재시도 0 · 데몬 소스에 EI `eodExit` 쓰기 0건 | 실패 시 `eodExit` 기록 |
| G-EI10 ★★ | rollover EI 분기 — 위치(`STOP_BELOW_CLOSE` 뒤·보유일 룰 앞 · 소스 순서) · 손절선 불변(수익 +10% 픽스처에서도 상향 0) · SELL_SMA20 미체결 → `BELOW_SMA20` · HOLD 날 종가 이탈 = 예약 0 · 판정 없음 + 종가 이탈 = `BELOW_SMA20` · after=10 = `MAX_HOLDING_DAYS` · 롤포워드 길이 19·basisDate=today · 매수 대기 보류 | EI 분기를 `STOP_BELOW_CLOSE` 앞으로 이동 |
| G-EI11 | 미러 — `strategyRows`: v37 EI 행 생략 · v38 포함 · rs 행은 v31 규칙 그대로 · `positionRow` v37 EI `strategy_key` null · 스텁 CHECK v38 흉내 | 버전 38 → 31 |
| G-EI12 | 0038 형태(키 2개 리터럴 · 버전 38 · default·trigger·FK 0) · **G-DU9 의 "최대 = 0037" 을 하한(≥ 37)으로** · G-CN11 그대로 | 0038 에 세 번째 키 |
| G-EI13 | 시딩 — 행 값·`active:false`·매핑 `[]` 유지 · 기존 설치 부팅 후 `downtrend_strategy_keys` 불변 | `active: true` |
| G-EI14 | `screen-candidates` — EI 만 매핑한 하락장 = 조기 반환(빈 1단계 · KIS mock 호출 0) · rs 포함이면 현행 | 술어에서 필터 제거 |
| G-EI15 | premarket — EI 비활성·비하락장 = `ei-signal` 미호출 · `ei-signal` exit 1 에도 2단계 exit 0·계획 생성 | 예외 rethrow |
| 갱신 | G-CN18 기대값 1→2(메시지 그대로) · `:29794` 허용 목록 단언 2원소 · G-CN10 GUI 사본 동치 그대로 통과 | — |

**검증** — `node scripts/test-gate.mjs`(Linux 기준선: O-3 1건 외 ❌ 0) · `npm --prefix gui run build:renderer`·`build:main` · `npx tsc --noEmit`(frontend) · 하락장 드라이런은 `STOCK_ROOT` 임시 루트 + 픽스처 신호 파일로 `build-plan`→`apply-plan` 왕복(실 `state/` 무접촉).

## 13. 백테스트를 운영 조건에 맞춘다 (사용자 지시 2026-11-19 *"똑같은 환경에서 테스트해야 한다"*)
**문제** — EI-B(§11)는 월간 보유 규칙을 **"하락장엔 재조정 미룸"(DN-3)** 으로 돌렸다. 운영은 2026-11-17 부터 **"매월 재조정(국면 무관) + 일일 손실 한도 2단"(EF · 러너 `--core-mode v2`)** 이다. 러너가 `--core-mode` 와 `--virtual-swing` 의 조합을 거부해서(`ds-account-run.mjs` BAD_CORE_MODE) 운영 조건 그대로의 EI 결과가 없다. GUI 백테스트 탭은 EI 를 고를 수 없다(`BACKTEST_UNSUPPORTED_KEYS`).

**바꾸는 것**
1. **러너** — `--core-mode v2` + `--virtual-swing pb-b1c` 조합을 허용한다(다른 swing 종류·`v1`·`v3` 조합은 거부 유지). 두 플래그가 각자 하던 일을 그대로 합친다: EF 의 국면 무관 재조정·2단 일일 손실 + EI 흐름(하락장 날 · 상한 2·20%·−2 합계). ⛔ 미지정·단독 실행 출력 불변(F parity · `--core-mode v2` 단독 parity · `pb-b1c` 단독 parity).
2. **GUI 탭** — 하락장 칸에서 "하락장 신고가 뒤 재눌림" 을 고르면 러너 인자 = 그 키를 매핑 패치에서 빼고 `--virtual-swing pb-b1c`(이 전략의 신호·종목군·손절·청산 = 운영과 같은 규칙의 일봉 구현). 하락장 칸은 **이 전략 단독**만 허용(`downtrend-rs-breakout` 과 동시 선택 = 입력 거부 · 문구로 안내 — 두 흐름의 합계 상한 공유는 미검증). 규칙 선택(재조정 미룸/매월 재조정)과는 자유 조합. 결과 화면 실험 표기에 이 전략 포함 여부.
3. **재실행(🖧 company_pc)** — EI-B 와 같은 12칸 + 같은 판정 문턱을 **`--core-mode v2` 를 더해** 다시 돈다(`EI-B2`). 비교 기준 F 도 `--core-mode v2` 로(운영 기준선). 판정 ⓐ 문턱은 §10 과 같다. 결과는 이 절 아래에 기록.

**일봉으로는 똑같이 만들 수 없는 것(데이터 한계 · 기록만)**
- 15:00 가격 — KRX·캔들 원천이 일봉뿐이라 **당일 종가로 근사**한다(15:00~15:30 움직임만큼 차이). 분봉 과거 자료는 KIS 대량 호출이 필요해 제0원칙 대상 — 하지 않는다.
- 진입 — 운영은 09:03 계획 → 시가 직후 상한 지정가(시가×1.01) · 백테스트는 시가 체결.
- 체결 실패(VI·거래정지)·미체결 넘김 — 백테스트는 항상 체결.

**게이트** — G-EIB2: 조합 허용·다른 조합 거부 · 세 parity · GUI 매핑(키 → 인자 · 패치에서 키 제거 · rs 동시 선택 거부 · 미지원 목록에서 EI 제거) · 역주입.

### 13.1 EI-B2 결과 (🖧 company_pc · 2026-11-19 · worktree `67a5278` · 24회 exit 0 · 최대 RSS 5,179MB · 불변식 위반 0)
(집계 수치만 · 원천 행·산출 JSON 커밋 금지 — KRX 약관 §11②)

**parity 합격** — F 단독 = 2026-11-13 F 상세 6개와 `runs` 12/12 동일(sha `22e5471e`) · `pb-b1c` 단독 = EI-B(`caec550`) 6개와 `runs`+`experiment.pb` 12/12 동일(sha `94cb0a73`) — 러너 변경이 기존 경로를 바꾸지 않았다(리뷰 권고 2 실측 종결).

**판정 ⓐ(운영 조건 = EF 규칙): 재현 12/12** — 총수익 > F(EF) 12/12(최소 차 P3 낙관 +1.3·+1.6%p · 최대 P1 +7~8%p) · MDD 허용 12/12(최대 악화 P1 1천만 +0.5~0.6%p) · 1천만 보수 진입 41·53·38.

| 구간·자금 | F(EF) 보수/낙관 · MDD 보수/낙관 · 트립 | EI-B2 보수/낙관 · MDD 보수/낙관 · 트립 | (참고) EI-B 보수/낙관 |
|---|---|---|---|
| P1 1천만 | −0.5/+0.3 · −11.8/−11.8 · 1/1 | +7.3/+8.5 · −12.3/−12.4 · 1/1 | +7.9/+9.0 |
| P1 1억 | −5.4/−4.5 · −15.0/−13.8 · 1/1 | +1.6/+2.6 · −11.3/−11.3 · 1/1 | +2.2/+3.0 |
| P2 1천만 | +6.1/+7.6 · −13.9/−12.8 · 2/2 | +14.3/+15.5 · −13.0/−12.7 · 2/2 | +13.9/+15.4 |
| P2 1억 | +9.9/+11.2 · −15.5/−14.7 · 2/2 | +14.3/+15.5 · −15.0/−14.4 · 2/2 | +13.7/+14.4 |
| P3 1천만 | +22.0/+25.5 · −11.9/−11.7 · 0/0 | +25.9/+26.8 · −11.6/−11.5 · 2/2 | +25.5/+26.2 |
| P3 1억 | +27.5/+35.1 · −13.5/−13.4 · 1/0 | +30.3/+36.7 · −13.5/−13.7 · 3/2 | +25.9/+32.3 |

**EI 몫** — n·승률·거래당 평균·평균 보유(보수): P1 1천만 41·39%·+1.83%·5.4일 · 1억 37·38%·+1.71% · P2 1천만 53·42%·+1.43% · 1억 51·37%·+0.85% · P3 1천만 38·26%·+1.17%·4.0일 · 1억 31·29%·+1.92%. 청산 사유 — 20일선 이탈 63~76% · 시간 상한 16~37% · 손절 0~2건 · P3 일일 손실 청산 3건. 하락장 날 월간 재조정 매수 **발생**(EF 설계대로).
**주의** — P3 트립일이 늘었다(1천만 0→2 · 1억 1→3 · 낙관 0→2). 승률은 26~42% 로 낮고 수익은 소수의 큰 이익에서 온다. 1천만 계좌는 코어가 재조정마다 26~29종목이 1주 미만이라 거의 잡히지 않는다(코어 평균 노출 1.5~1.8%). Q6 되돌림 조건의 "트립 3회" 는 이 관측과 같은 축이다.
**읽는 법** — 운영 규칙(EF)으로 돌려도 결론은 같다. 근거의 한계(표본 내 재현 + 봉인 구간 실패 · 일봉 근사)는 그대로이고, 모의 계좌 관측이 진짜 시험이다.
