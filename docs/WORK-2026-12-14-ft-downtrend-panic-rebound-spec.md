# 스펙 초안: 하락장 허용 전략 추가 — 투매일 반등 (후보 `FT-E`)

> **상태: 구현·리뷰 통과·커밋 (2026-12-14 · 리뷰 차단 0 · 투매 폭 정의 = 엔진 `adjustedSeries` 사용자 확정 · ⑦ 덤프 대조 8일 차 · 2024~ 1일) · 배포·관측 대기(마이그레이션 0039 미적용)** — 이전: 허용 목록 확대 사용자 승인 (2026-12-14 *"승인, 스펙 확정"* · `FT-3` 통과 뒤) · 구현 스펙 확정(§12 · `trading-planner` 2026-12-14) · 구현 대기(`trading-engineer`)** — ⚠️ **§1~§3 과 §12 가 어긋나면 §12 가 이긴다.** 이전 상태: 사용자 판정 완료(Q1~Q6 기본값 ⓐ · 2026-12-14 *"기본값으로 진행"*) · `FT-3` 대기** — ⚠️ 이 판정은 **Q 의 선택**이다. §0 확대 자체의 승인은 `FT-3` 통과 뒤 구현 커밋에서 다시 받는다.
> **초안 작성 (2026-12-14)** — 사용자 *"DOWNTREND 예외 확대 스펙 짜봐"*. 근거 = 백로그 3-41(단타 신호 창별 측정) · 3-42 `FT` · 3-43 `FT-2`(계좌 시뮬레이터 통과 · **사후 탐색**).
> ⛔ **운영규칙 3 의 예외를 넓히는 변경이다 — 사용자 승인 커밋 없이 구현하지 않는다**(`docs/guardrails/strategies.md` CN 조항 · G-CN18). 이 문서는 무엇을 넓히는지·무엇은 그대로인지·구현 전에 무엇을 더 재야 하는지를 정한다.
> 선례: [`EI` 스펙](WORK-2026-11-18-ei-downtrend-second-pullback-paper-spec.md) §12 — 같은 종류(허용 목록 +1 · 별도 흐름 · KRX 캐시 신호 · 빈 익절 대조). **이 스펙은 EI 의 장치를 최대한 재사용하고, 다른 점만 적는다.**
> 분석이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.

## 0. 무엇을 바꾸나

| 축 | 지금 | 바꾼 뒤 |
|---|---|---|
| 하락장 허용 목록 `DOWNTREND_ELIGIBLE_KEYS` | `downtrend-rs-breakout` · `downtrend-second-pullback`(EI) | **+ `downtrend-panic-rebound`** (3개) |
| 하락장 합계 상한 | 2종목 · 노출 20% · 일일 손실 −2% 바닥 | **그대로** (⛔ 넓히지 않는다 — 세 전략이 나눠 쓴다) |
| 그 밖 전략의 하락장 진입 | 금지 | **그대로** |
| 매핑 | GUI 하락장 칸에서 사용자가 고른다 · 출하 `[]` | **그대로** (새 전략은 `active:false` 로 출하 · 사용자가 GUI 에서 켠다) |

**넓히는 것은 "허용 목록에 키 1개" 뿐이다.** 상한·바닥·다른 전략의 금지·현금 현물·손절 우선은 한 줄도 바뀌지 않는다.

## 1. 전략 규칙 (3-42·3-43 에서 시험한 것)

1. **투매 폭 B(J)** = J(직전 거래일)의 시총 상위 200 중 **수정 종가가 볼린저(20일 · 2σ · 모표준편차) 하단 아래인 종목 비율**.
2. **신호** = `B(J) ≥ 20%`. 신호가 없으면 그날 이 전략의 입력은 0.
3. **종목** = 하단 아래 종목 중 **z 점수(= (종가 − 20일 평균) ÷ 표준편차)가 가장 낮은 순**으로 후보 목록.
4. **진입** = E(오늘) 09:03 계획 → 시가 직후 상한 지정가(EI·L1 과 같은 진입 창 · §2 차이 ②).
5. **비중** = 종목당 기준 자산의 10%.
6. **손절** = 진입 기준가 × 0.93 (**고정 · 장후 재배치가 움직이지 않는다** · 상향도 없다 — 시험한 규칙 그대로).
7. **익절 없음.**
8. **청산** = 진입일 장후를 1일째로 **5일째 장후 → 다음 날 시가**(기존 `MAX_HOLDING_DAYS` → `eodExit NEXT_OPEN` 경로 그대로).
9. **이 전략 포지션을 들고 있는 동안 새 신호는 무시**(겹침 없음 — 시험 조건).

## 2. 시험과 운영의 차이 (구현 전 확정 — §6 의 `FT-3` 로 잰다)

| # | 시험(3-43 FT-A) | 운영안 | 영향 |
|---|---|---|---|
| ① | **국면 무관** — 모든 국면에서 진입 | **DOWNTREND 에서만**(허용 목록 전략은 `allowed_regimes = ['DOWNTREND']` 만 가능 · `0031`/`0038` CHECK) | 참고 FT-B(DOWNTREND 진입일 *제외*) 가 2024~ 투매 1회뿐 → 투매일은 거의 전부 DOWNTREND 판정일이다. DOWNTREND 만 남겨도 대부분 잡힐 것으로 보이지만 **아직 안 쟀다** |
| ② | 다음 날 **시가** 체결 · 3종목 × 10% = 30% · 다른 단기 몫과 별도 | 09:03 상한 지정가(`ref × 1.01`) · **하락장 합계 2종목 · 20% 를 `pb-b1c`(= EI 의 백테스트 짝)와 나눠 쓴다** | 종목 수·노출이 줄고, EI 와 자리를 다툰다. **시험이 이 조건을 재지 않았다** |
| ③ | 시총 상위 200 = 시총만(가격 필터 없음) · `raw-ext` | `engine/leaderL1.mjs::topByMcap`(원 종가 ≥ 3,000 · 거래량 > 0 · 상품류 제외) · `cache/krx-daily/` | 종목군이 조금 다르다 — 신호 parity 를 게이트로 잰다 |
| ④ | 신호 = J 종가 → E 시가 | 같다 — KRX 일별 자료는 **익일 07:40~08:21 게시**라 판정은 **2단계 머리(09:03)** 에서 J 로 한다(EI P4 와 같은 이유 · ⛔ 장후 F−1 로 당기지 마라 — 미검증 변형) | KRX 미게시 날은 입력 0(fail-closed) |
| ⑤ | 일일 손실 한도 −5%(env) | DOWNTREND −2% 바닥 | 트립이 더 잦을 수 있다 |
| ⑥ | `DE`(11:00 진입 마감 · 손실 재진입 차단) 없음 | Q3 | 09:03 진입이라 마감은 무관 · 재진입 차단은 투매 직후 같은 종목을 다시 사는 경우만 걸린다 |

## 3. 변경 지점 (초안 · ⚠️ §12 가 대체한다 — 창 30일·`panicBreadth` 별도 함수·손절 `× 0.93` 부동소수 식·보유 중 무시 위치 미정·백테스트 탭·1단계 조기 반환·게이트 갱신 지점 누락은 §12 에서 고쳤다)

- **신규 모듈 `engine/panicRebound.mjs`**(I/O 0 · 순수 · 1벌): 상수 `POOL_N = 200` · `B_MIN = 0.20` · `BB_N = 20` · `BB_K = 2` · `STOP_PCT = 0.07` · `MAX_HOLD = 5` · `WINDOW_DAYS = 30` · `PICK_N = 5`(후보 목록 길이 · 실제 진입 수는 하락장 슬롯이 정한다). `panicBreadth(days)` · `judgePanic({ days })`(`adjustedSeries`·`topByMcap` 은 `leaderL1.mjs` 에서 import · 부분 원천 판정 금지 = `ok:false`) · `checkPanicSignal` · `planPanicCandidate`(선: `stop = floorToTick(ref × 0.93)` · `minPrice = floorToTick(ref × 0.97)` · `maxPrice = ceilToTick(ref × 1.01)` · `takeProfit: []`) · `panicCandidateViolations` · `panicRefViolation` · `isPanicPosition`.
- **신호 스크립트 `scripts/panic-signal.mjs`** — EI 의 `ei-signal.mjs` 와 같은 자리(`premarket.mjs::runStage2` · `build-plan` 앞) · 같은 KRX 캐시 헬퍼(`fetchSnapshotDay`·`readSnapshotWindow`) · J 를 EI 가 이미 받았으면 KRX 0호출 · 산출 `cache/panic-signal/signal-<E>.json` · 마커 `PANIC_SIGNAL_LINE`(예 `🟣 투매일 — 기준 MM-DD · 하단 이탈 34% · 후보 n건`) · 조건 = `regime === 'DOWNTREND'` ∧ 매핑에 이 키.
- **`build-plan`** — `fillSatelliteFlows` 별도 흐름 표에 키 1개 추가(EI 가 이미 일반화했다) · `tryPlan` 갈래(EI 갈래 옆 · 같은 선행 게이트 · 재무 D 제외 포함).
- **`apply-plan`** — 빈 익절 면제 술어에 `(단기 ∧ 이 키 ∧ 신호 파일 대조 통과)` 1항 · 대조 블록 · `PANIC_REF_MISMATCH` · DOWNTREND 4축 **코드 무변경**(허용 목록 판정이라 키만 늘면 된다).
- **`engine/strategyRules.mjs`** — `defineRule({ requiredIndicators: ['panicRank'], test: …, entryMode: 'LIMIT_ON_DIP', maxHoldingDays: 5 })` · 1단계 후보는 `panicRank` 가 없어 배정 0(fail-open 차단).
- **`rollover-lines.mjs`** — 이 키 분기: `STOP_BELOW_CLOSE` 뒤 · 라인 재배치 앞(L1·EI 분기와 나란히) — **손절선 고정**(재배치 4분기·본전 상향·STALE 무접촉) · `holdingDays + 1 >= 5` → `MAX_HOLDING_DAYS` 예약. ⛔ 15:00 매도 경로(EI 전용)를 쓰지 않는다.
- **데몬** — 변경 0 을 목표로 한다(손절·`eodExit NEXT_OPEN` 은 기존 경로). 리뷰가 확인.
- **G-CN18 7지점** — ① CLAUDE.md 운영규칙 3 · CN 조항(§7) ② `state.mjs` 키·목록 3원소 + `gui/main/strategyFile.ts` 사본 ③ 마이그레이션 **`0039`**(CHECK 리터럴 3키 · `schema_version 39` · default·트리거·FK 0) ④ `mirror/map.mjs::downtrendKeyPushable` 에 `(key === 새 키 && v >= 39)` ⑤ 규칙 ⑥ `seed-strategies` 행(`active:false` · `allowed_regimes:['DOWNTREND']` · `max_daily_loss_pct: -2.0` · % 자리표시는 EI 와 같은 이유) ⑦ 공급량 실측(KRX 캐시 위 일별 B ≥ 20% 일수 · 하락장 판정일 중 비율).
- **화면** — `operatingRules.ts` 2벌 표시 상수(손절 `'−7% 고정'` · 익절 `'없음 · 5일째 다음 날 시가'`) · `glossary.json`("투매일 반등" · "투매 폭") · GUI 빌드 2종.

## 4. 불변식 (리뷰 차단 대상)

- 하락장 합계 2종목 · 20% · −2% **불변** · 단기 몫만 · 다른 전략·사용자 정의 전략의 하락장 진입 0 · `downtrend-rs-breakout`·EI 동작 비트 불변.
- 손절 우선 · 이 전략의 손절선은 진입 뒤 **움직이지 않는다**(하향 0 · 상향 0) · 가격 추측 0 · 현금 현물만.
- 빈 익절 면제 = 코어 ∨ (단기 ∧ L1 판정 파일) ∨ (단기 ∧ EI 신호 파일) ∨ (단기 ∧ 투매 신호 파일) — 그 밖 0.
- KIS 순증 0 · LLM 0 · KRX 평시 순증 0(EI 와 같은 J 하루 · 이미 받았으면 0).

## 5. 토큰·비용 (제0원칙)

KIS·KRX 호출 순증 없음(§4) · LLM 0 · 유료 인프라 0 · 마이그레이션 1개(무료 티어 안) — **비용 승인 대상 아님**.

## 6. 구현 전 확인 백테스트 `FT-3` (사전 고정은 승인 뒤 · 결과로 진행 여부를 정한다)

시험(FT-A)과 운영안의 차이 §2 ①②⑤ 가 결과를 바꿀 수 있으므로, **운영 조건 그대로** 한 번 더 잰다(EI-B2 선례 — *"똑같은 환경에서 테스트해야 한다"*).

- **조건**: V0 그대로 + 이 전략을 **DOWNTREND 매핑에 `pb-b1c` 와 함께**(순서 Q2) · 하락장 합계 2종목·20% 공유 · 일일 손실 DOWNTREND −2% · 종목군 `topByMcap` 200 · 진입 = 시가(상한 지정가 근사) · 손절 −7% 고정 · 5일.
- **구간**: P3(판정) · 최근 6개월(`byMonth` 2026-06~11 · 판정) · 참고 P1·P2·S1·S2.
- **판정(안)**: ① P3 총수익 > V0(보수·낙관) ② P3 MDD 악화 ≤ 3%p ③ 최근 6개월 > V0. 하나라도 ❌ 면 **구현하지 않는다**(허용 목록을 넓힐 근거가 사라진다).
- 시뮬레이터는 `--virtual-swing` 이 흐름 하나만 받는다 → 두 흐름(pb-b1c + 투매)을 같은 하락장 슬롯에 태우는 임시 줄이 필요하다(매매 경로 0줄 · 실행 뒤 되돌림).

## 7. 열린 질문 (기본값 ⓐ)

- **Q1 국면** — ⓐ DOWNTREND 만(허용 목록 +1 · CHECK 가 강제) · ⓑ CORRECTION·SIDEWAYS 에도(별도 비-하락장 전략 행 1개 추가 · 하락장 예외와 무관한 일반 전략 · 시험 FT-A 에 더 가깝다 · 변경 지점 증가).
- **Q2 하락장 슬롯 우선순위** — ⓐ 매핑 순서 `[EI, 투매]`(EI 먼저 · 투매일에는 EI 신호가 드물 것으로 예상) · ⓑ `[투매, EI]`. `FT-3` 에서 둘 다 재고 고른다.
- **Q3 `DE`** — ⓐ 비적용(EI 와 같음 · 09:03 진입이라 11:00 마감은 무관) · ⓑ 손실 재진입 차단만 적용.
- **Q4 키·표시명** — ⓐ `downtrend-panic-rebound` · "하락장 투매일 반등".
- **Q5 관측 종료** — ⓐ 거래 20건 또는 6개월(투매일은 드물다 — 2024~ 약 3년에 14회).
- **Q6 문턱** — ⓐ 20%(판정 대상이었던 값) · ⓑ 30%(참고 FT-C · 2011~16 에서 덜 나았지만 2017~23 은 더 견고). ⛔ `FT-3` 결과를 보고 고르지 않는다 — 지금 정한다.

## 7.1 사용자 판정 (2026-12-14)

Q1 ⓐ DOWNTREND 만 · Q2 ⓐ 매핑 `[EI, 투매]` · Q3 ⓐ `DE` 비적용 · Q4 ⓐ `downtrend-panic-rebound`·"하락장 투매일 반등" · Q5 ⓐ 거래 20건 또는 6개월 · Q6 ⓐ 문턱 20%. Q2 가 확정됐으므로 §6 의 *"둘 다 재고 고른다"* 는 철회한다 — `FT-3` 는 ⓐ 순서만 잰다.

## 6.1 `FT-3` 결과 (2026-12-14 · 통과)

| 구간 | V0 보수 / 낙관 | FT-3 보수 / 낙관 | 투매 |
|---|---|---|---|
| P3 2024~ (판정) | +30.2 (−10.2) / +32.6 (−9.3) | **+46.9 (−10.3) / +46.9 (−9.3)** | 13회 · 20~22건 · 승률 68~70% |
| 최근 6개월 (판정) | −4.2 / −4.2 | **+0.6 / +0.6** | |
| P1 2017~19 | +7.3 / +7.1 | +10.0 / +9.6 | 15건 · 53% |
| P2 2020~23 | +22.3 / +26.4 | +28.5 / +36.8 | 45건 · 47~49% |
| S2 2014~16 | −18.3 / −14.1 | −14.8 / −10.3 | 13건 · 2015-11~ 만 |
| S1 2011~13 | — | 측정 불가 | 운영 종목군 원천 부족 |

⚠️ 운영 종목군(`topByMcap`) 신호는 KRX 원천상 **2015-11 부터만** 계산된다. 상세·판정: 백로그 3-44.

## 8. 진행 순서

1. **사용자 판정** — §0 의 확대 자체(운영규칙 3) · Q1~Q6.
2. `FT-3` 사전 고정 → 실행 → 판정(백로그). ❌ 면 여기서 끝(스펙을 archive 로 · 미구현 기록).
3. ✅ 면 `trading-planner` 가 §3 을 EI §12 수준의 구현 스펙(파일·줄·게이트 `G-FT*`)으로 확정 → `trading-engineer` → `code-reviewer`(주문·리스크·미러 = 차단 게이트) → 사용자 요청 시 커밋·두 PC 배포 → Supabase v39 확인 → **사용자가 GUI 하락장 칸에서 선택**.

## 9. 알려진 한계

- **사후 탐색** — 3-41 에서 같은 창(2024~)을 보고 고른 축이다. 판정 창 밖 4구간(2011~2023)은 2승 2패(P2·S2 +7~13%p · P1·S1 −1~−3%p)였다.
- **표본이 작다** — 2024~ 약 3년에 투매일 14회 · 42건.
- **최근 6개월의 개선(−4.2 → +1.7~+2.9%)은 투매일 6회가 만든 값이다.**

## 12. 구현 스펙 (확정 · 2026-12-14 · `trading-planner`)

> **우선순위** — §1~§3·§5 와 이 절이 어긋나면 **이 절이 이긴다.** 선례 = [EI 스펙](WORK-2026-11-18-ei-downtrend-second-pullback-paper-spec.md) §12 — 같은 종류(허용 목록 +1 · 별도 흐름 · KRX 캐시 신호 · 빈 익절 대조)이고 **EI 가 만든 장치를 그대로 쓴다.** 이 절은 다른 점만 새로 정의한다.
> **확정된 판정(재논의 금지)** — 허용 목록 확대 사용자 승인 2026-12-14 · Q1~Q6 전부 ⓐ(§7.1) · `FT-3` 통과(§6.1).
> 파일·줄은 2026-12-14 HEAD `8334db9` 실측이다 — 착수 시 다시 연다.

### 12.0 실측으로 확정한 전제 (착수 전에 틀렸으면 이 절 전체를 멈춘다)
| # | 전제 | 실측 근거 |
|---|---|---|
| P1 | KRX 캐시 헬퍼 3개가 export 돼 있다 — `fetchSnapshotDay`(없는 시장만 1회씩 · 대기 없음 · 0행 무저장) · `readSnapshotWindow(endYmd, n)`(휴장 건너뜀 · 하나라도 부재 = `null`) · `writeJudgment`(원자적 · 같은 값 재쓰기 생략). 캐시는 장후 `leader-l1` 이 매핑과 무관하게 매 거래일 채운다 | `scripts/leader-l1.mjs:187·224·345` · `gui/main/postmarket.ts:465` |
| P2 | 종목군·수정 봉·모표준편차 함수가 엔진에 1벌씩 있다 — `topByMcap`(:117) · `adjustedSeries`(:85 · 앞방향 연결 → 창 길이가 달라도 창 안 비율 불변 = z 불변) · `popStd`(:134) · `MAX_PRICE_MULT = 1.01`(:35) · `BASIS_GAP_MAX = 0.3`(:37) | `engine/leaderL1.mjs` |
| P3 | EI 배선 실물 — 모듈 `engine/secondPullback.mjs` · 신호 `scripts/ei-signal.mjs`(마커 `EI_SIGNAL_LINE ` · 사유 표 `REASON_KO` 비공개) · `premarket.mjs:756-800`(`eiSignalWanted`·`eiSignalTimeoutMs`·`runEiSignalStep` · `runStage2` 에서 사전 점검 직후·`build-plan` 앞) · `build-plan.mjs:997-1019`(`fillSatelliteFlows` · 별도 흐름 표 `separate`) · `:1311-1324`(EI 입력) · `:1328`(호출) · `:1419-1459`(EI 갈래) · `apply-plan.mjs:56-74`(REJECT 표) · `:82-85`(`noTakeProfitAllowed`) · `:121-141`(DOWNTREND 4축 · 허용 목록 판정) · `:323-338`(EI 대조) · `:561`(EI_REF) · `rollover-lines.mjs:353`(L1) · `:381-421`(EI) · `:434-456`(STALE·보유 상한) · `:470~`(라인 재배치) · `:615`(`holdingDays + 1`) · `screen-candidates.mjs:878`(조기 반환) · `strategyRules.mjs:279-284` · `state.mjs:308-324` · `mirror/map.mjs:136·408-419·436` · `seed-strategies.mjs:238` · `gui/main/strategyFile.ts:161` | 코드 실측 |
| P4 | ⚠️ **기존 `maxHoldDue` 만으로는 손절 고정이 안 된다** — 보유일 축은 맞다(데몬 진입 `holdingDays: 0` `daemon.mjs:1085` · 재배치마다 +1 `:615` · `maxHoldDue = holdingDays + 1 >= maxHold` `:435-436` → 진입일 장후 = 1일째 · `maxHoldingDays: 5` 면 **5일째 장후 → 다음 날 시가** 로 정확). 그러나 1~4일째는 보유일 룰을 지나 **라인 재배치(`:474` 수익 ≥ 6% 본전 상향 · 국면 손절% 재계산)** 에 닿아 손절선이 올라간다 → §1-6 "상향도 없다" 위반. **이 키 전용 분기가 필요하다**(L1·EI 와 같은 자리) | `rollover-lines.mjs:434-480` |
| P5 | 시험의 보유일·손절 축 = 운영과 같다 — `dn-account-sim.mjs:297`(`STOP_BELOW_CLOSE` 먼저) · `:320·339`(`holdingDays + 1 >= maxHold`) | 분석 도구 실측 |
| P6 | **데몬 변경 0 이 가능하다** — 진입은 `stopLoss`·`takeProfit`·`trailingStop` 을 후보에서 그대로 embed(`daemon.mjs:1097-1099`) · `evaluateHolding` 은 손절 최우선(`risk.mjs:237`) · `trailingStop` 부재 = 트레일링 0 · `takeProfit: []` = 익절 0 · 청산은 기존 `eodExit NEXT_OPEN` · EI 전용 갈래(`daemon.mjs:1335`)는 `isEiPosition` 한정 · DE 는 규칙 필드(`entryCutoffHhmm`·`lossReentryBlock`)가 없으면 무관 | `daemon.mjs` · `risk.mjs` |
| P7 | 마이그레이션 최대 = `0038` → 새 번호 **`0039`**(커밋 시점 최대+1 재확인 · 건너뛰지 않는다 · `BB`). ⚠️ `G-EI12` 가 **"최대 = 0038" 을 등호로 단언**한다(`test-gate.mjs:34896`) → 하한으로 바꿔야 한다. `G-DU9`(:32182) 는 이미 하한 | `supabase/migrations/` · `test-gate.mjs` |
| P8 | ⚠️ GUI 백테스트 탭의 하락장 칸은 허용 목록 키를 자동으로 후보에 올리고 미지원 목록이 **`[]`** 다(`gui/main/backtest.ts:649·663` · `test-gate.mjs:34191` 이 `[]` 를 단언). 러너는 투매 흐름을 만들지 못한다(`FT-3` 은 임시 줄 · 실행 뒤 되돌림) → 고르면 **거래 0건이 표시 없이 결과가 된다** | 코드 실측 |
| P9 | ⚠️ `FT-3` 의 B·후보는 scratchpad `ft-dump.mjs`(리포 밖 · DESKTOP-O3VD5U4)가 만들었다 → **비트 parity 의 원천이 리포에 없다.** 엔진 식은 §1 정의대로 새로 쓰고, 게이트는 독립 참조 구현과 대조한다(`G-FT2`). 덤프와의 대조는 §12.7 ⑦ 1회 분석(덤프가 남아 있을 때만) | 백로그 3-43·3-44 |
| P10 | 게이트에 박힌 현행 문자열(같은 커밋에서 갱신 대상) — `G-CN18` 기대 2(`:27194`) · 허용 목록 2원소(`:26392`) · `fillSatelliteFlows` 호출 정규식 5곳(`:4837·10286·27272·27365·27611`) · 조기 반환 정규식(`:11622`) · `G-EI14` 역주입 원문(`:34981`) · REJECT 키 수 17(`:27482`) · `G-EI12` 등호(`:34896`) · 백테스트 미지원 `[]`(`:34191`) | `scripts/test-gate.mjs` |
| P11 | `screening.inputs` 는 1단계 입력 수만 센다(`build-plan.mjs:1563`) — 별도 흐름 후보 전멸이 2단계 실패(`premarket.mjs:823`)로 번지지 않는다(EI 와 같다 · 변경 0) | 코드 실측 |
| P12 | `apply-plan` 은 포지션 파일을 읽지 않는다(import·판독 0) — "보유 중 새 신호 무시" 를 마지막 게이트에 두면 **새 판독 = 새 실패 경로**다 | `apply-plan.mjs:26-35` |

### 12.1 결정
- **D1 — EI 의 판정 시각·원천·흐름을 그대로 쓴다.** 신호 = **2단계 머리(09:03 · `build-plan` 앞)** 에서 J(직전 거래일) KRX 캐시로 판정 → `cache/panic-signal/signal-<E>.json` → `build-plan` 별도 입력 → `apply-plan` 이 같은 파일로 대조. 근거 = EI D1 과 같다(KRX 익일 게시 · 1단계 풀은 종목군이 다르다 · fail-open 차단 · 손 초안 우회 차단). ⛔ 장후 F−1 판정으로 당기지 마라(§2 ④ · 미검증 변형).
- **D2 — 손절 고정의 소유자 = `rollover-lines` 투매 분기 1곳**(P4). 시간 상한(5일째 장후 → 다음 날 시가)도 그 분기가 소유한다(EI 와 같은 결 · 규칙의 `maxHoldingDays: 5` 는 선언).
- **D3 — "이 전략 보유 중 새 신호 무시" = `build-plan` 입력 단계 1곳.** 술어 = 이 계획 파티션의 보유 중 `strategy_key === 투매 키` 인 포지션이 **1건이라도** 있으면(매수 대기 포함 · 몫 무관) 투매 입력 0 + stderr 1줄. ⛔ 전략 정원(`max_positions`)으로 표현하지 마라 — 정원 2 · 보유 1 이면 새 이벤트에 1종목이 더 들어가 시험 조건(겹침 0)과 다르다. ⛔ `apply-plan` 에 넣지 마라(P12 · 상한 2종목·20% 는 4축이 그대로 막는다 — 이 규칙은 리스크 상한이 아니라 전략 규칙이다).
- **D4 — 창 20일 · 날짜 정렬 20봉.** 신호 창 `WINDOW_DAYS = 20`(초안 30 을 대체). 종목의 z 는 그 종목이 **창 20일 전부에 행이 있을 때만** 계산한다(= `adjustedSeries` 의 봉 수 20). 수정 연결은 앞방향이라 창 길이와 무관하게 z 가 같다(P2). 30일 창에서 "마지막 20봉" 을 쓰면 거래정지일이 낀 종목의 20봉이 20거래일 밖으로 늘어나 §1 정의와 달라진다.
- **D5 — 가격선 = 기준가(당일 시가) 정수 비율.** `stop = floorToTick(ref × 93 / 100)` · `minPrice = floorToTick(ref × 97 / 100)` · `maxPrice = ceilToTick(ref × MAX_PRICE_MULT)`. 손절·하한은 정수 곱 뒤 나눗셈(정수 `ref` 에서 `× 0.93` 의 부동소수 오차가 한 호가 아래로 내리는 일을 막는다) · 상한은 EI·L1 과 **같은 식**(`apply-plan` 재산출이 같은 식을 쓴다). 하한 −3% 는 ATR 이 없는 이 전략의 갭하락 창이다(EI·L1 은 `ref − 1×ATR`) — 시험에 없던 보호(시가 대비 −3% 아래면 그날 진입 0 · 손절 −7% 보다 위). 부등식 `0 < stop < minPrice ≤ ref < maxPrice`.
- **D6 — 신호가 없어도 파일을 쓴다.** `triggered:false` 파일은 그날 B 를 남겨 관측 대장(§12.10 U3)의 원천이 되고, 대조는 "`triggered:false` 파일에 후보가 있으면 위반" 으로 닫힌다.
- **D7 — 2단계 머리 순서 = EI 신호 → 투매 신호 → `build-plan`.** EI 가 J 를 받았으면 투매는 캐시만 읽는다(KRX 0). 소요 상한은 기존 `eiSignalTimeoutMs()` 를 **각 자식에** 쓴다(KRX 장애일 최악 2 × 40초 지연 · 2단계 실행 상한 10분/30분 안 · 기준가는 시가라 지연이 선을 바꾸지 않는다 — 리뷰 확인).

### 12.2 신규 모듈 `engine/panicRebound.mjs` (I/O 0 · 순수 · 1벌)
⛔ 엔진이 `scripts/` 를 import 하지 않는다 · ⛔ 상수·식 사본 금지 · 키는 `engine/state.mjs::DOWNTREND_PANIC_REBOUND_KEY` 를 import(순환 회피 · EI 와 같다).
- **상수**: `PANIC_KEY = DOWNTREND_PANIC_REBOUND_KEY` · `POOL_N = 200` · `B_MIN = 0.20` · `BB_N = 20` · `BB_K = 2` · `MIN_COMPUTABLE = 150` · `STOP_RATIO_PCT = 93` · `MIN_RATIO_PCT = 97` · `MAX_HOLD = 5` · `PICK_N = 5` · `WINDOW_DAYS = BB_N`(20) · `SIGNAL_VERSION = 1` · `SIGNAL_RULE = 'FT_PANIC_REBOUND'`. `adjustedSeries`·`topByMcap`·`popStd`·`MAX_PRICE_MULT`·`BASIS_GAP_MAX` 는 `leaderL1.mjs` 에서 import.
- `judgePanic({ days })` — `days` = J 로 끝나는 비어 있지 않은 KRX 일 `WINDOW_DAYS` 개(두 시장 모두 행 · 날짜 오름차순 · `judgeEi` 와 같은 형식 검사 · 하나라도 어기면 `{ ok:false, reason }`). 절차:
  1. `{ series } = adjustedSeries(days)` · `U = topByMcap(days.at(-1), ['KOSPI','KOSDAQ'], POOL_N)`.
  2. U 순서대로 `s = series.get(tk)` · **계산 가능** ⇔ `s.bars.length === BB_N` ∧ `s.at.get(J) === BB_N − 1` ∧ 종가 20개 유한 양수 ∧ `sd = popStd(closes)` 유한 ∧ `sd > 0`. 가능하면 `m = 평균` · `z = (closes[19] − m) / sd`.
  3. `computable < MIN_COMPUTABLE` → `{ ok:false, reason: '계산 가능 n/200' }`(판정 불가 · 시험 조건).
  4. `below` = `z < −BB_K`(**엄격** · 하단 = 평균 − 2σ 아래) · `ratio = below.length / computable` · `triggered = ratio >= B_MIN`.
  5. `picks` = `triggered` 면 `below` 를 z 오름차순 **안정 정렬**(동률 = U 순서) 앞 `PICK_N` 개 `{ rank, ticker, name, market, z, closeJ: rawClose_J }` · 아니면 `[]`.
  6. 반환 `{ ok:true, signalDate: J, universeSize: U.length, computable, below: below.length, ratio, triggered, picks }`.
- `checkPanicSignal(doc, effectiveDate)` — 형식 검사 1벌(build-plan·apply-plan 공용 · ⛔ 고치거나 채우지 않는다): version/rule · `signalDate`·`effectiveDate` ISO · `effectiveDate === 인자` · `universeSize` 정수 ≤ 200 · `computable` 정수 `MIN_COMPUTABLE ≤ computable ≤ universeSize` · `below` 정수 `0..computable` · `ratio === below / computable` · `triggered === (ratio >= B_MIN)` · `picks` 길이 = `triggered ? min(PICK_N, below) : 0` · 각 `rank === i+1` · 6자리 티커 중복 0 · name · market ∈ 두 시장 · `z` 유한 ∧ `z < −BB_K` · z 비내림차순 · `closeJ` 유한 양수.
- `panicInputsFrom(doc, today)` — 통과 ∧ `triggered` 인 것만 `{ ticker, name, market, indicators: { panicRank, z, closeJ }, signalDate, ratio }`(`ratio` 는 근거 문구용 · 판정에 쓰지 않는다) · `triggered:false` 는 `{ inputs: [], reason: '투매 아님 (하단 이탈 x%)' }`.
- `panicLines(ref, market)` = D5 식.
- `planPanicCandidate({ ticker, name, market, open, previousClose, closeJ, z, rank, signalDate, ratio, baseEquityKRW, positionSizePct, regime, oneShareBudget })` — `planEiCandidate` 와 같은 순서·같은 거부(종가·시가·전일 종가 유한 양수 · `|previousClose/closeJ − 1| ≤ BASIS_GAP_MAX` · D5 부등식 · `oneShareBudget(base, pct, maxPrice)` 1주 불가 = `BUDGET_BELOW_ONE_SHARE`). `ref = open`. 후보: `capitalBucket:'satellite'` · `strategyKey: PANIC_KEY` · `conviction:'MEDIUM'` · `entry: { mode:'LIMIT_ON_DIP', minPrice, maxPrice, splits:[{ seq:1, pctOfBudget:100, price:maxPrice }] }` · `budgetKRW` · `stopLoss:{ price: stop, pct }` · **`takeProfit: []`** · `trailingStop`·`riskReward` 키 없음 · `panic: { rank, z, closeJ, signalDate, ref }` · `strategyTag: \`${regime} · 투매일 반등 ${rank}위\`` · `rationale`(하단 이탈 비율 · 손절 −7% 고정 · 익절 없음 · 보유 5일째 장후 → 다음 날 시가).
- `panicCandidateViolations(c, doc, asOfDate)` — `eiCandidateViolations` 와 같은 축(effectiveDate · 파일 안 티커 · satellite · `LIMIT_ON_DIP` · splits 1개 = maxPrice · `takeProfit` 정확히 `[]` · `trailingStop`·`riskReward` 부재) + **`doc.triggered === true`** · `panic.rank`·`panic.z`·`panic.closeJ` 가 파일 값과 `===` · `panic.signalDate === doc.signalDate` · `panic.ref` 양수 · 선 3개를 `panicLines(panic.ref, c.market)` 로 재산출 대조.
- `panicRefViolation(c, q)` — `typeof q.open === 'number' && c.panic.ref === q.open` 아니면 위반(허용오차 0 · `eiRefViolation` 과 같다).
- `isPanicPosition(p) = positionBucket(p) === 'satellite' && p?.strategy_key === PANIC_KEY` — ⛔ `isEiPosition`·`isLeaderL1Position` 과 합치지 마라.
- **포지션 필드 신설 0** — 데몬이 후보의 `panic` 블록을 포지션에 싣지 않는다(손절·청산 판정에 필요한 값이 없다) → `state/positions*.json` 스키마·마이그레이션·`ARCHITECTURE §4.3` 변경 0.

### 12.3 신호 스크립트 `scripts/panic-signal.mjs`
- `ei-signal.mjs` 와 같은 모양(인자 없음 · 드라이런 축 없음 = 시장 사실): E = 오늘 · J = `previousTradingDay` · `fetchSnapshotDay(J)` → `readSnapshotWindow(J, WINDOW_DAYS)` → 마지막 날 = J 확인 → `judgePanic` → `writeJudgment(cachePath('panic-signal', \`signal-${E}.json\`), doc)`(doc = 판정 결과 + `version`·`rule`·`signalDate`(ISO)·`effectiveDate`·`generatedAt` · `triggered:false` 도 쓴다 · D6). 판정 불가·KRX 실패 = 파일 미작성 = 그날 입력 0(fail-closed · 재시도·폴백 없음).
- stdout 마커 `PANIC_SIGNAL_LINE <본문>` 1줄: `🟣 투매일 — 기준 MM-DD · 하단 이탈 34% · 후보 n건: 이름·이름` / `⚪ 투매 아님 — 기준 MM-DD · 하단 이탈 12%` / `⚠️ 투매 판정 — 기준 MM-DD · <사유> · 오늘 입력 0`. **exit 0 = 처리 끝(입력 0 포함) · 1 = 예외.**
- KRX 사유 문구 표는 `ei-signal.mjs` 의 `REASON_KO` 를 **export 해서 import**(⛔ 사본 금지). ⛔ KRX 키·URL·응답 본문 로그 금지 · 원천·신호 파일 커밋·미러 금지(`cache/` · KRX 약관).
- **호출**(`premarket.mjs`) — `eiSignalWanted` 옆에 `panicSignalWanted(regime, regimeData, settings, strategies)`(하락장 ∧ 활성 목록에 투매 키) · `spawnPanicSignal`(타임아웃 `eiSignalTimeoutMs()` 재사용 · 이름 유지 — `G-EI15` 정규식) · `runPanicSignalStep`(`runEiSignalStep` 과 같은 계약: **던지지 않는다** · exit≠0·예외 = stderr 1줄 + 입력 0 · 마커 줄 반환). 공통 본문을 사설 헬퍼로 뽑아도 되나 **`runEiSignalStep` export 이름·시그니처는 유지**(`G-EI15`). `runStage2` 에서 `const eiLine = runEiSignalStep(...)` **바로 뒤** `const panicLine = runPanicSignalStep(...)` · 2단계 완료 알림에 1줄(발송 +0 · `eiLine` 과 같은 자리 규약).

### 12.4 1단계 · `build-plan` · `apply-plan` · 규칙
1. **`screen-candidates.mjs:878`** — 술어를 `.list.filter((x) => x.key !== DOWNTREND_SECOND_PULLBACK_KEY && x.key !== DOWNTREND_PANIC_REBOUND_KEY).length === 0` 로(별도 흐름 키 2개를 뺀 목록이 빔 → 조기 반환 · 그날은 `reason` 없음 · EI 와 같은 이유). ⛔ 그 밖 DOWNTREND 분기 무변경.
2. **`build-plan` 입력** — EI 블록(:1311-1324) 바로 뒤 같은 모양의 투매 블록: `activeStrategies.some((x) => x.key === PANIC_KEY)` 일 때만 · **D3 술어 먼저**(`holdings.some((p) => p?.strategy_key === PANIC_KEY)` 참 → 입력 0 + `ℹ️ 투매일 반등 입력 0 — 이 전략 보유 중(새 신호 무시)` · 파일 판독 생략) · 아니면 `readJSON(cachePath('panic-signal', \`signal-${today}.json\`))` → `null` = "오늘 신호 파일 없음" · 예외·형식 위반 = 입력 0 + stderr 1줄(계획을 막지 않는다) → `panicInputs = satelliteInputsOf(raw, held, priced, skipped, reasons)`.
3. **`fillSatelliteFlows`** — 인자 `panicInputs` 추가 · `separate` 표에 `[PANIC_KEY]: panicInputs ?? []` **1항만** 추가(나머지 본문 무변경 → 흐름 순서 = 매핑 순서 · 슬롯 공유 · 앞 흐름 티커 제외 그대로). 매핑 `[EI, 투매]` 면 EI 가 먼저 슬롯을 쓰고 투매는 `slots − EI 채택 수` 만 받는다(= `FT-3` 조건). **투매 부재 시 현행과 비트 동일.** 호출(:1328)에 `panicInputs` 를 넘긴다(P10 정규식 5곳 갱신).
4. **`tryPlan` 투매 갈래** — EI 갈래(:1419-1459) 바로 뒤, 같은 선행 게이트(공시 K · 세션 · 시세 · `quoteIsLive` · 이상치 · 상태) 뒤: `planPanicCandidate({ …, open: q.open, previousClose: q.previousClose, closeJ: ind.closeJ, z: ind.z, rank: ind.panicRank, signalDate: c.signalDate, ratio: c.ratio, positionSizePct: strategyToParams(strategies?.[PANIC_KEY])?.positionSizePct })` → 실패 `pushSkip(r.code ?? 'PLAN_REJECTED')` → `quoteLineViolations` → 재무 D(EI 와 같다) → `{ ...r.candidate, indicators: c.indicators }`. ⛔ `resolveEntryRef`·`planCandidate`·`applyDerivedLines`·`resolveIntradayTrigger` 를 거치지 마라.
5. **`apply-plan`** — (a) `noTakeProfitAllowed`(:82) 술어에 `|| c.strategyKey === PANIC_KEY` 를 **같은 satellite 괄호 안에** 추가(⛔ 그 밖 키·몫 미상으로 넓히지 마라). (b) EI 대조 블록(:323-338) 뒤에 같은 모양의 투매 블록(`cache/panic-signal/signal-<todayIso>.json` · 판독 실패·`checkPanicSignal` 실패·`panicCandidateViolations` 위반 하나라도 = 계획 **전체** 거부 exit 1 · 경로 `candidates[i].panic`). (c) KIS 대조 루프(:561 옆) `panicRefViolation` → 새 코드 **`PANIC_REF_MISMATCH`**(라벨 `'투매 기준가가 당일 시가와 다름'` · REJECT 표 `EI_REF_MISMATCH` 바로 뒤). (d) DOWNTREND 4축(:121-141) **코드 무변경**(허용 목록 판정 · 합계 ≤ 2·≤ 20% 그대로).
6. **`engine/strategyRules.mjs`** — EI 규칙 뒤 `[PANIC_KEY]: defineRule({ requiredIndicators: ['panicRank'], test: (ind) => Number.isInteger(ind.panicRank) && ind.panicRank >= 1 && ind.panicRank <= PICK_N, entryMode: 'LIMIT_ON_DIP', maxHoldingDays: MAX_HOLD })` — 목적 = fail-open 차단(1단계 후보는 `panicRank` 가 없어 배정 0). `entryCutoffHhmm`·`lossReentryBlock` **없음**(Q3 ⓐ) · `intradayTrigger` 비대상. `maxHoldingDays` 는 선언(소유자는 재배치 분기 · D2).

### 12.5 데몬 — **변경 0**
P6 대로 진입·손절·청산이 전부 기존 경로다. 손절 = `evaluateHolding` 1) · 장후 `STOP_BELOW_CLOSE`·시간 상한 = `eodExit NEXT_OPEN`(사유 `MAX_HOLDING_DAYS` · 라벨 기존) · 일일 손실 청산 = 기존(단기 몫 대상). ⛔ 새 `REASON`·새 매도 경로·`AFTERNOON_EXIT` 사용 금지(EI 전용) · ⛔ 데몬에 투매 키 분기를 넣지 마라(`G-FT9` 가 grep 0 으로 잠근다).

### 12.6 `rollover-lines.mjs` 투매 분기 (손절 고정·시간 상한의 유일한 소유자)
- **위치** — `rollover()` 의 `STOP_BELOW_CLOSE`(:340) **뒤** · EI 분기(:381-421) **바로 뒤**(L1·EI 와 대상 서로소) · 보유일 룰(:434) **앞**. 그래서 STALE·라인 재배치 4분기·파생·본전 상향·익절 재계산이 닿지 않는다(손절선 하향 0 · 상향 0).
- **술어**(`after = (pos.holdingDays ?? 0) + 1`):
  1. `pos.pendingOrder?.side === 'buy'` → 예약 없음 + `rolloverChanges` `'투매일 반등 — 매수 대기 중 보류'`(EI 와 같은 이유).
  2. `after >= MAX_HOLD` → 이미 **발동하는** 예약(`pos.eodExit && !eodExitDormant(pos)`)이 있으면 덮지 않고 `'… 기존 청산 예약(<사유>) 유지'` · 아니면 `eodExit: { reason: 'MAX_HOLDING_DAYS', scheduledAt: 'NEXT_OPEN' }` + `'투매일 반등 — 보유 5일째 → 익일 시초가 청산'`.
  3. 그 밖 → `{ ...pos, rolloverChanges: ['투매일 반등 — 고정 손절 · 라인 재배치 없음'] }`.
- `holdingDays` +1 은 기존 공통 경로(:615) · 후보 F(무감시 예약)는 대상(손절선이 있으므로 정상 시 무접촉).
- **시험 대응**(P4·P5) — 진입일 장후 = 1일째 · 5일째 장후 예약 → 6일째 시가 매도 · `STOP_BELOW_CLOSE` 가 먼저(시험과 같다).

### 12.7 DOWNTREND 축 · 스키마 · 미러 · 시딩 (G-CN18 7지점)
| G-CN18 # | 변경 |
|---|---|
| ① | CLAUDE.md·가드레일(§12.9) |
| ② | `engine/state.mjs` — `export const DOWNTREND_PANIC_REBOUND_KEY = 'downtrend-panic-rebound'` · `DOWNTREND_ELIGIBLE_KEYS = Object.freeze([DOWNTREND_STRATEGY_KEY, DOWNTREND_SECOND_PULLBACK_KEY, DOWNTREND_PANIC_REBOUND_KEY])`. `gui/main/strategyFile.ts:161` 사본 같은 3원소. **상한 상수 2·20 불변.** |
| ③ | `supabase/migrations/0039_downtrend_panic_rebound_check.sql` — 0038 과 같은 형태: `drop constraint if exists no_downtrend_strategy` → `add constraint … strategy_key in ('downtrend-rs-breakout', 'downtrend-second-pullback', 'downtrend-panic-rebound') and allowed_regimes = array['DOWNTREND']::text[]` · `insert into public.schema_version (version) values (39) on conflict do nothing` · `notify pgrst, 'reload schema'`. 기존 행은 0038 조건 ⊂ 새 조건 → 영구 정지 없음. default·트리거·FK·GRANT 0 · `VITE_APP_MIN_SCHEMA_VERSION` 6 유지 · 0031·0038 파일 무변경. |
| ④ | `engine/mirror/map.mjs` — `export const DOWNTREND_PANIC_REBOUND_SCHEMA_VERSION = 39` · `downtrendKeyPushable` 에 `\|\| (key === DOWNTREND_PANIC_REBOUND_KEY && schemaVersion >= DOWNTREND_PANIC_REBOUND_SCHEMA_VERSION)` 1항(호출 지점 2곳 무변경 — `G-EI11` 의 호출 수 3 유지). `test-supabase-mirror` 스텁 CHECK 흉내를 v39 키 3개로. |
| ⑤ | `strategyRules.mjs` 규칙(§12.4-6) · `intradayTrigger` 비대상 |
| ⑥ | `scripts/seed-strategies.mjs` `STRATEGIES` 행(EI 행 뒤): `{ strategy_key: 'downtrend-panic-rebound', display_name: '하락장 투매일 반등', max_positions: 2, position_size_pct: 10, stop_loss_pct: -99, take_profit_1_pct: 0.01, take_profit_2_pct: 0.02, trailing_stop_pct: 0.01, max_daily_loss_pct: -2.0, allow_new_entry: true, allowed_regimes: ['DOWNTREND'], active: false }` — % 는 EI 와 같은 이유의 **자리표시**(손절 원천 = `panicRebound.mjs::STOP_RATIO_PCT` 1벌 · 데몬은 embedded 값만 본다 · ⛔ −7 을 여기 적어 원천을 둘로 만들지 마라). `DISPLAY_NAME_RENAMES` 대상 아님 · 출하 매핑 `downtrend_strategy_keys: []` 유지 · 새 행은 `active:false` 라 물질화가 매핑을 바꾸지 않는다(게이트로 확인). |
| ⑦ | 공급량 실측 — KRX 캐시(로컬 ~330일) 위 `judgePanic` 일별 B · `triggered` 일수 · 계산 가능 수 최소값(150 하한 여유)을 1회 분석 스크립트로(KRX·KIS 0 · 집계 수치만 · 출력 커밋 금지). `FT-3` 덤프(P9)가 남아 있으면 같은 날짜의 B·후보 상위 5 를 대조해 불일치 일수를 기록(**0 이 아니면 §12.10 U1 로 사용자에게 되돌린다**). |
| α | **`gui/main/backtest.ts:649`** — `BACKTEST_UNSUPPORTED_KEYS = ['downtrend-panic-rebound']`(주석: 러너가 투매 흐름을 만들지 못한다 · `FT-3` 은 임시 줄) — 하락장 칸 후보에서 빠진다(P8). ⛔ 러너에 투매 흐름을 넣는 것은 이 스펙 범위 밖(요청 시 별도 스펙). |

### 12.8 불변식 (리뷰 차단 대상)
- 하락장 합계 상한 2종목·20%·일일 손실 −2% 바닥 **불변** · 단기 몫만 · 그 밖 전략·사용자 정의 전략의 하락장 진입 0 · `downtrend-rs-breakout`(DE 포함)·EI(15:00 경로 포함) 동작 비트 불변.
- 손절 우선 · 이 전략의 손절선은 진입 뒤 **움직이지 않는다**(하향 0 · 상향 0 · 소유자 = 재배치 분기) · 가격 추측 0(시가 모르면 제외 · 신호 판정 불가면 입력 0) · 현금 현물만.
- 빈 익절 면제 = (단기 ∧ L1 판정 파일) ∨ (단기 ∧ EI 신호 파일) ∨ (단기 ∧ 투매 신호 파일 `triggered:true`) — 그 밖 0.
- 이 전략 포지션 보유 중 투매 입력 0(D3) · 데몬 변경 0 · 새 REASON 0 · 새 매도 경로 0 · 포지션 필드 신설 0.
- KIS 순증 0(평시) · LLM 0 · KRX 평시 순증 0(J 하루치는 EI·투매 중 먼저 부른 쪽만 · 같은 날 장후 `leader-l1` 은 캐시를 읽는다).

### 12.9 CLAUDE.md · 가드레일 갱신 문구 (같은 커밋)
1. **루트 `CLAUDE.md` 운영규칙 3** — "현재 `downtrend-rs-breakout`·`downtrend-second-pullback` 2개(EI · 2026-11-18 사용자 승인)" → "현재 `downtrend-rs-breakout`·`downtrend-second-pullback`·`downtrend-panic-rebound` 3개(EI 2026-11-18 · FT-E 2026-12-14 사용자 승인)". 같은 파일 "v7 이후(현재 v36)" → "(현재 v39)".
2. **`docs/guardrails/strategies.md` CN 조항** — "(현재 2개 …)" → "(현재 3개 …)" · DB 리터럴 "`0031`·`0038`" → "`0031`·`0038`·`0039`" · 조기 반환 술어 "별도 흐름 키 `downtrend-second-pullback`" → "별도 흐름 키 2개(`downtrend-second-pullback`·`downtrend-panic-rebound`)" · "`downtrendKeyPushable` 를 키별 버전(rs v31 · EI v38) 밖으로" → "(rs v31 · EI v38 · 투매 v39) 밖으로".
3. **같은 파일 DN-8 조항** — "build-plan 의 L1 입력은 별도 흐름(EI 신호 입력도 같다" → "(EI·투매 신호 입력도 같다" · 빈 익절 예외 "L1 판정 파일 또는 EI 신호 파일(`cache/ei-signal/`)" → "… EI 신호 파일(`cache/ei-signal/`) 또는 투매 신호 파일(`cache/panic-signal/` · `triggered:true` 만)".
4. **같은 파일 신규 1줄(CN 조항 끝)** — "⛔ 투매일 반등(`FT-E`)의 손절선을 움직이지 마라(재배치 분기가 소유 · 본전 상향·국면 % 재계산 금지) · ⛔ '보유 중 새 신호 무시' 를 정원(`max_positions`)으로 바꾸지 마라 · ⛔ 신호를 장후 F−1 로 당기지 마라."
5. `docs/ARCHITECTURE.md` — §4.12 뒤 **§4.13 투매 신호 파일**(`cache/panic-signal/signal-<체결일>.json` · 쓰기 주체 · 필드 · `triggered:false` 도 기록 · 대조 소비자 2) · §4.3 변경 0(포지션 필드 없음).

### 12.10 사용자 확인 필요
- **U1 (확인 필요 · 시험 정의)** B 의 **분모 = 계산 가능 종목 수**(상위 200 중 20봉 전부 있고 σ > 0) · 하단 이탈 = **엄격 부등**(z < −2) · 20봉은 **창 20거래일 전부에 행이 있는 종목만**(D4). 시험 덤프(`ft-dump.mjs` · 리포 밖)의 정의가 이와 다르면 신호가 갈린다 — §12.7 ⑦ 대조 결과가 0 이 아니면 구현 커밋 전에 사용자에게 되돌린다. 덤프가 없으면 이 정의로 확정(기본값). **→ 정의 대조 완료(2026-12-14 · 메인 세션)**: `FT-3` 덤프(scratchpad `ft-dump2.mjs`)도 분모 = z 계산 가능 수(σ > 0) · `z < −2` 엄격 · 수정 연쇄가 거래일 공백에서 끊겨 20봉 연속인 종목만 · 계산 가능 < 150 = 판정 불가 — **위 정의와 같다.** 남는 차이는 수정 주가 산식(덤프 = 등락률 연쇄 · 엔진 = `adjustedSeries`)뿐이라 ⑦ 날짜 대조로 확인한다.
- **U2 (확인 필요 · 실측)** KRX J 자료 09:03 전 게시 — EI A2 관측 대장을 공유한다(같은 원천·같은 시각).
- **U3 (확인 필요 · 관측 종료 뒤 처리)** Q5 는 관측 **종료 시점**(거래 20건 또는 6개월)만 정했다. 종료 시 평가 축(제안: `FT-3` 판정 축 ①~③ 을 모의 계좌 실적에 그대로) · 중간 되돌림 조건(제안: 없음 — 합계 상한·−2% 바닥이 손실을 묶는다)을 사용자가 정한다. 대장 첫 행 = §12.7 ⑦. **→ 사용자 확정 2026-12-14(*"확정하고 커밋"*)**: 종료 평가 = `FT-3` 판정 축 ①~③ 을 모의 계좌 실적에 그대로 · 중간 되돌림 조건 없음.
- **정보 (시험 대비 운영 차이 · 결과 해석용)** ① 진입 = 09:03 계획 → 시가 직후 상한 지정가(`ref × 1.01`) — 반등이 시가 +1% 위로 먼저 가면 미체결(시험은 항상 시가 체결) ② 하한 `ref × 0.97`(시험에 없던 갭하락 보호) ③ 재무 D·공시 K 제외(EI·L1 과 같음) ④ 6일째 아침 시가 매도가 09:03 에 아직 포지션 파일에 남아 있으면 그날 새 신호도 무시(D3 · 보수 방향) ⑤ 손절 기준 = 시가(시험 = 체결가).
- **비용(제0원칙)** — LLM 0 · 유료 인프라 0 · 마이그레이션 1개(무료 티어 안). KRX 평시 순증 0. KIS: 평시 0 · 투매 신호일(`FT-3` P3 기준 연 ~4~5일)만 2단계에서 후보당 시세 1~2건·재무 캐시 미스분(≤ 5종목 · 기존 2단계 guest 임대 안) · 투매만 매핑한 하락장 날은 1단계 조기 반환으로 오히려 −~183. **승인 대상 아님.**

### 12.11 배정
| 작업 | 담당 |
|---|---|
| `engine/panicRebound.mjs` · `state.mjs` 키·목록 · `strategyRules` 규칙 · `scripts/panic-signal.mjs` · `ei-signal.mjs` `REASON_KO` export · `premarket.mjs` 배선(`panicSignalWanted`·`runPanicSignalStep` · 알림 1줄) · `screen-candidates` 술어 · `build-plan`(D3·입력·`separate` 1항·갈래) · `apply-plan`(면제·대조·`PANIC_REF_MISMATCH`) · `rollover-lines` 투매 분기 · `mirror/map.mjs` · `0039` · `seed-strategies` · `gui/main/strategyFile.ts` 사본 · `gui/main/backtest.ts` 미지원 목록 · test-gate(§12.12 신규·갱신)·`test-supabase-mirror` 스텁 · `ARCHITECTURE` §4.13 · CLAUDE.md·`guardrails/strategies.md`(§12.9) · §12.7 ⑦ 1회 분석 | `trading-engineer`(1회분) |
| `operatingRules.ts` **2벌**(`gui/renderer/src/shared/lib`·`frontend/src/lib`) — `DOWNTREND_PANIC_REBOUND_KEY` 표시 사본 + 문구 상수(손절 `'−7% 고정'` · 익절 `'없음 · 5일째 다음 날 시가'` · 트레일링 `'없음'`) · `fixedLineTexts` 1갈래(없으면 카드가 자리표시 −99%·0.01% 를 사실처럼 편다) · `shared/glossary.json` 항목 2개("하락장 투매일 반등" · "투매 폭" — `aka` 필수) · GUI 빌드 2종 · `npx tsc --noEmit`(frontend) | `dashboard-designer` |
| 리뷰(주문·리스크·미러 = 차단 게이트) — 특히 재배치 분기 위치 · D3 · 면제 술어 · 데몬 무변경 · D7 지연 | `code-reviewer` |
| 커밋·두 PC 같은 날 배포 → Supabase v39 확인 → 사용자가 GUI 하락장 칸에서 선택(순서 `[EI, 투매]`) | `git-release-manager`(사용자 요청 시) |

### 12.12 게이트 (`G-FT*` · 역주입은 exit code 로만 판정)
| ID | 단언 | 역주입(빨개져야 한다) |
|---|---|---|
| G-FT1 | 상수 값(200·0.20·20·2·150·93·97·5·5·20) · `WINDOW_DAYS === BB_N` · `MAX_PRICE_MULT`·`BASIS_GAP_MAX`·`popStd`·`topByMcap`·`adjustedSeries` 가 leaderL1 import(리터럴 사본 0) | `B_MIN = 0.3` |
| G-FT2 ★★ | 신호 식 — 게이트 안 **독립 참조 구현**(창 20일 · 날짜 정렬 20봉 · 모표준편차 · 엄격 `<`)과 `judgePanic` 이 합성·난수 ≥ 300 케이스에서 `computable`·`below`·`ratio`·`triggered`·`picks`(순서·z) 전부 `===` · 분할(대비) 픽스처에서 z 불변 · 정지일 결측 종목 = 분모 제외 · σ 0 = 제외 · z 동률 = U 순서 | 엔진 `z < -BB_K` → `z <= -BB_K` |
| G-FT3 | `judgePanic` 경계 — 창 19일·한 시장 빈 날·날짜 역순 = ok:false · 계산 가능 149 = ok:false · 150 = ok · `ratio === 0.20` = triggered · picks ≤ 5 · rank 1.. · 비트리거 picks `[]` | `ratio >= B_MIN` → `>` |
| G-FT4 | `checkPanicSignal`·`panicCandidateViolations`·`panicRefViolation` — 각 축 위반 1건씩 거부(ratio 불일치 · triggered 불일치 · z ≥ −2 · z 역순 · picks 길이 · `triggered:false` 파일의 후보 · 선 재산출 · `takeProfit` 누락·`[{}]`) · 정상 통과 | `panic.z` 대조 삭제 |
| G-FT5 ★ | `fillSatelliteFlows` — 투매 부재 시 기존 결과 비트 동일(기존 `G-EI5`·G-DN8 흐름 단언 그대로 초록) · 매핑 `[EI, 투매]` = EI 먼저 슬롯 소비 · `[투매, EI]` = 역순 · 슬롯 2 에 EI 2건이면 투매 0 · 사용자 정의 fail-open 전략이 투매 입력을 못 가져감 · 앞 흐름 티커 제외 | 투매 입력을 1단계 목록에 concat |
| G-FT6 | build-plan 하락장 픽스처(임시 `STOCK_ROOT` · triggered 신호 2건) → 후보 = 투매·satellite·`takeProfit:[]`·손절 `floorToTick(open×93/100)`·하한 `floorToTick(open×97/100)`·상한 `ceilToTick(open×1.01)` · `triggered:false`/파일 없음/손상 = 투매 0·exit 0 · **투매 키 보유 1건(매수 대기 포함) = 투매 0 + stderr** | D3 술어 제거 |
| G-FT7 ★ | apply-plan(임시 `STOCK_ROOT`) — 대조 통과분 빈 익절 통과 · 파일 밖 티커·`panic.z` 변조·`triggered:false` 파일 = exit 1 · 다른 단기 키 빈 익절 = exit 1 · `PANIC_REF_MISMATCH` 코드·라벨 · DOWNTREND 후보 3건 = exit 1(4축 그대로) | 면제 술어에서 투매 대조 블록 제거 |
| G-FT8 ★★ | rollover 투매 분기 — 위치(소스 순서: `STOP_BELOW_CLOSE` < EI 분기 < 투매 분기 < `const maxHold =`) · **수익 +10% 픽스처에서 손절선 불변**(본전 상향 0) · `holdingDays` 0~3 = 예약 0 · 4 = `MAX_HOLDING_DAYS NEXT_OPEN` · 매수 대기 = 보류 · 발동 예약 유지 · 잠든 예약 덮음 · 종가 ≤ 손절 = `STOP_BELOW_CLOSE` 우선 | 투매 분기 삭제(→ 본전 상향 발생) |
| G-FT9 ★ | 데몬 무변경 — `engine/daemon.mjs`·`engine/risk.mjs` 에 `panicRebound`·`PANIC_KEY`·`isPanicPosition` 0건 · 투매 포지션 픽스처 `evaluateHolding`: 손절가 이하 = `STOP_LOSS` 전량 · 그 위 = 시그널 0(익절·트레일링 0) | 데몬에 `isPanicPosition` import 추가 |
| G-FT10 | 미러 — `strategyRows`: v38 투매 행 생략 · v39 포함 · rs(v31)·EI(v38) 규칙 그대로 · `positionRow` v38 투매 `strategy_key` null · v39 키 · 스텁 CHECK v39 흉내 | 버전 39 → 38 |
| G-FT11 | 0039 형태(키 3개 리터럴 · 정확히 `['DOWNTREND']` · 버전 39 · default·trigger·FK·GRANT 0) · 0031·0038 무변경 · 최대 번호 ≥ 0039 · 0038 건너뜀 0 | 0039 에 네 번째 키 |
| G-FT12 | 시딩·규칙 — 행 값·`active:false`·매핑 `[]` 유지 · 기존 설치 부팅 후 `downtrend_strategy_keys` 불변 · 규칙 `[requiredIndicators, entryMode, maxHoldingDays, entryCutoffHhmm, lossReentryBlock] = [['panicRank'], 'LIMIT_ON_DIP', 5, null, false]` · `LW_TRIGGER_KEYS` 비포함 | `active: true` |
| G-FT13 | `screen-candidates` — 투매만·`[EI, 투매]` 매핑 하락장 = 조기 반환(빈 1단계 · reason 없음 · KIS mock 0) · rs 포함 = 현행(락까지) | 술어에서 투매 항 제거 |
| G-FT14 | premarket — 비하락장·투매 비활성 = `panic-signal` 미호출 · exit 1·예외에도 던지지 않음(2단계 계속) · 마커 줄 1줄 · 배선 순서(사전 점검 < EI 단계 < 투매 단계 < `build-plan`) · 자식 타임아웃 존재 | 예외 rethrow |
| G-FT15 | `panic-signal` — J 0행 = 입력 0·파일 0·캐시 무저장 · J 캐시 있음 = KRX 호출 0 · 키 미설정 = 호출 0 · 예외 문자열에 키 없음 · `triggered:false` 도 파일 작성 · 같은 값 재실행 = 재쓰기 0 | `triggered:false` 일 때 파일 미작성 |
| G-FT16 | 백테스트 탭 — `BACKTEST_UNSUPPORTED_KEYS` 에 투매 키 · 하락장 칸 후보에서 빠짐 · EI 는 그대로 후보 | 목록 `[]` |
| G-FT17 | 화면(`dashboard-designer`) — `operatingRules.ts` 2벌 투매 상수·`fixedLineTexts` 동치 · 키 = 엔진 키 · glossary 2항목 `aka` 존재 | 한 벌 문구 변경 |
| 갱신 | `G-CN18` 기대 2 → 3(메시지 그대로) · `:26392` 3원소 · `G-CN10` GUI 사본 동치 그대로 · `fillSatelliteFlows` 호출 정규식 5곳(P10) · `:11622` 조기 반환 정규식 · `G-EI14` 역주입 원문(`:34981`) · REJECT 키 수 17 → 18(`:27482`) · `G-EI12` 최대 번호 등호 → 하한(≥ 0038 · `:34896`) · 백테스트 미지원 `[]` 단언(`:34191`) → `G-FT16` 로 대체 | — |

**검증** — `node scripts/test-gate.mjs`(Linux 기준선: O-3 1건 외 ❌ 0) · `npm --prefix gui run build:renderer`·`build:main` · `npx tsc --noEmit`(frontend) · 하락장 드라이런은 `STOCK_ROOT` 임시 루트 + 픽스처 신호 파일로 `build-plan` → `apply-plan` 왕복(실 `state/` 무접촉 · CLAUDE.md 함정) · 재배치는 임시 루트 픽스처 5일 연속 실행으로 손절선 불변·6일째 예약 확인.

분석이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
