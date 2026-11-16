# 스펙: 추세(F) + 되돌림 스윙(S2a) 병행 — 통합 계좌 러너 가상 흐름 (후보 `DW`)

> 상태: **진행 — 사전 고정** (2026-11-14) · 분석 도구 전용 · **운영 매매 경로 수정 0** · KIS·KRX·LLM 호출 0
> 근거: [매핑 정리 백테스트](WORK-2026-11-13-mapping-prune-account-backtest.md) §4 F · §9 DV · §10 L · §11-2 · [DN-5](archive/WORK-2026-11-08-dn5-swing-hypotheses.md) S2a(`scripts/analysis/dn5-swing.mjs`) · [DV 스펙](WORK-2026-11-14-regime-downtrend-experiment-spec.md)(가상 주입 패턴) · 사용자 지시 2026-11-14("A 먼저, 그다음 B")
> 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다. 모의 결과는 실거래를 보장하지 않는다.

## 목적
F 매핑 위에 DN-5 S2a(대형주 과매도 되돌림)를 **세 번째 단기 흐름**으로 얹었을 때 계좌 총수익·MDD 가 세 구간 모두 나아지는지 잰다.

## 주입 방식 — (가) L1 식 별도 흐름 (채택)
- (나) DV 식 규칙 등록 + 1단계 풀 확장은 기각한다. S2a 종목군(시총 상위 100)은 1단계 풀(거래량 상위 ∪ KOSPI100)과 다르다. 풀을 넓히려면 `l-backtest-run.mjs::run`·지표 계산을 고쳐야 한다. 게다가 청산(종가 > 5일선 → 익일 시가 · 10일)은 `planCandidate` 의 % 손절·익절 계약과 맞지 않는다.
- (가)는 **운영 함수만 조합**해서 된다. 신호 = `engine/leaderL1.mjs::adjustedSeries`(`loadExt` 와 비트 동일 · 원 종가 `rawClose` 동봉) + `leaderL1.mjs::topByMcap`(dn5 와 같은 필터) + `engine/indicators.mjs::rsi·atr`(DN-5 와 같은 함수). 흐름 = `build-plan.mjs::fillSatellites`·`satelliteInputsOf`·`allocateCandidates`·`oneShareBudget`. 손으로 쓰는 새 코드는 신호 술어와 체결·청산 분기뿐이다.
- DV 패턴 재사용: `strategyRules[VKEY]` 를 프로세스 안에서만 1회 등록한다(**fail-open 차단용** — L1 의 `leaderRank` 규칙과 같은 이유 · `G-D13`). 이렇게 해야 VKEY 가 매핑에 들어가도 1단계 후보가 VKEY 에 배정되지 않는다.

## 변경 대상 (전부 `scripts/` · 그 밖 0)
| 파일 | 변경 | 규모 |
|---|---|---|
| `scripts/analysis/virtual-swing.mjs` | **신규** — `applySwing(S)`(설정 사본·규칙 등록) · `s2aOps({ extDays, tradingDays, from, to })`(신호·계획·청산 판정) · 최상위 부작용 0 | ~100줄 |
| `scripts/analysis/dn-account-sim.mjs` | `opsPlan` 세 번째 흐름 · `tryPlan` S2a 분기 · `enterS2a` · 장후 S2a 분기 · `opsSummary` 에 `s2a` 집계(`ops.s2a` 가 있을 때만) | ~50줄 |
| `scripts/analysis/ds-account-run.mjs` | `--virtual-swing s2a`(`--single` 전용) · `ops.s2a` 배선 · 1단계 배정 단언 · `experiment` 필드 확장 | ~35줄 |
| `scripts/test-gate.mjs` | `G-DW1` | ~70줄 |

⛔ 수정 금지: `engine/**` · `scripts/build-plan.mjs`·`apply-plan.mjs`·`screen-candidates.mjs`·`rollover-lines.mjs`·`seed-strategies.mjs`·`daemon` · `state/**` · `supabase/**` · `gui/**`. 상태 스키마(§4) 변경 0 → 마이그레이션 불필요.

## 규칙

### A. S2a 신호 (DN-5 `dn5-swing.mjs:259-268` 을 코드로 확인해 옮김)
1. 진입일 E(거래일)의 신호일 J = E 직전 거래일. `extBy.get(J)` 가 없으면 그날 신호는 0이다.
2. 종목군 = `topByMcap(day_J, ['KOSPI','KOSDAQ'], 100)` 이고 순서는 시총 내림차순이다(필터: 이름 · 원가격 ≥ 3,000 · 거래량 > 0 · 시총 > 0).
3. 수정 봉 = `adjustedSeries(daysFiltered)` 를 1회 호출한다. `daysFiltered` 는 `B.extDays` 의 행을 **평가 기간 중 한 번이라도 종목군에 든 티커**로만 거른 사본이다(티커별 연결이라 결과는 비트 동일하고 메모리만 준다).
4. 술어(전부 J 수정 봉 기준 · DN-5 그대로):
   - 최근 40봉이 다 있다.
   - 200봉 SMA 가 있다.
   - `rsi(최근 40 종가, 2) < 5` 이다.
   - `종가_J > SMA200_J` 이다.
5. ATR = `atr(최근 21봉, 20)` 을 **원 단위로 환산**한다: `× rawClose_J / close_J`. ATR 이 유한 양수가 아니면 신호에서 뺀다.
6. 입력 행 = `{ ticker, name, market, strategyKey: VKEY 미지정, indicators: { s2aRank: 1..100, atr20Raw } }` 이다.

### B. 계좌 규칙 (운영에 올렸을 때와 같은 쪽 · L1 선례)
| 항목 | 선택 | 근거 |
|---|---|---|
| 몫 | 단기 매매(`capitalBucket: 'satellite'` · 시뮬레이터 `bucket: 'short'`) | 운영 `positionBucket` — 새 몫 없음 |
| 현금 | 공유 · 부족하면 건너뜀(수량 조정 없음) | 운영규칙 4 · `E-6` 매수 축 |
| 국면 동시보유 상한(`satSlots`) | **포함** | 운영 `freeSlots` 가 단기 보유를 전부 센다(`BY`) |
| 단기 몫 노출(`regimeSatelliteCapKRW`) | 포함 — 같은 `allocateCandidates` 호출 | 운영 배정 순서 |
| 정원·비중 | **정원 3 × 종목당 10%**(기준자산 대비 · `oneShareBudget`) | L1 과 같은 크기 · DN-5 의 5×15% 는 단독 계좌 값 · `AC` 20% 이내 |
| 일일 손실 한도 | 적용(트립 시 S2a 도 청산 · 트립 뒤 매수 0) | 운영 전 보유 대상 |
| 일일 한도 값 | VKEY 행 `max_daily_loss_pct` = L1 행 값 승계 · 세 국면에서 `computeDailyLossLimit` 결과가 VKEY 유무로 다르면 `BAD_SWING` | 효과 격리 — 한도가 바뀌면 S2a 효과와 섞인다 |
| STALE · 손절 상향 · 익절 재계산 | **면제**(L1 식 분기) · 손절 고정 | S2a 는 자체 청산(5일선·10일)을 가진다 — 운영에 올리면 L1 처럼 전용 분기가 필요하다 · STALE(5일 초과·<2%)이 DN-5 의 10일 청산을 먼저 끊는다 |
| 권리 이벤트 | 단기 몫 `JUMP` 규칙 그대로(±31% → 전일 종가) · E 에 기준가 이벤트(`basisEvents` 에 `티커|E`)가 있으면 진입 제외 | J 원 단위 ATR 이 E 에서 틀린다(L1 `BASIS_GAP` 과 같은 결) |
| DE | 비적용(규칙 `entryCutoffHhmm: null` · `lossReentryBlock: false`) | DE 는 하락장 전략 전용 사용자 승인 |
| 국면 | 상승·횡보·조정에서 허용 · **DOWNTREND 0** | DN-5 `entryOk` = E 국면 ≠ DOWNTREND · 운영규칙 3 · DV 결과 |

### C. 설정 사본 `applySwing(S)` — `checkPatch → applyPatch → applySwing`
7. 다음이면 throw → `BAD_SWING` exit 2:
   - `downtrend_strategy_keys` 가 `[]` 가 아니다.
   - `leader-52w-weekly` 행이 없다.
   - `VKEY in strategyRules` 이다.
   - 행 `VKEY` 가 이미 있다.
8. `VKEY = 'virtual-swing-s2a'` 로 한다. 구현할 때 리포 grep 0건을 확인한다.
9. 행 = L1 행 사본에 `{ strategy_key: VKEY, allowed_regimes: ['UPTREND','SIDEWAYS','CORRECTION'], active: true, max_positions: 3, position_size_pct: 10 }` 를 얹는다.
10. `uptrend_/sideways_/correction_strategy_keys` 끝에 VKEY 를 붙인다(`structuredClone` 사본 · 원본·파일 무접촉). 해석기는 **운영 `resolveActiveStrategies` 그대로**다(가상 해석기 없음).
11. 규칙 등록(검사가 끝난 뒤 1회): `requiredIndicators: ['s2aRank']` · `test = 정수 1..100` · `entryMode: 'LIMIT_ON_DIP'`(쓰이지 않음) · `deriveLines: null` · `maxHoldingDays: 10`(**장후 분기가 이 값 하나를 읽는다**) · `entryCutoffHhmm: null` · `lossReentryBlock: false`.

### D. 시뮬레이터 (`mode.ops.s2a` 가 없으면 무동작)
12. **흐름 순서**: `fillSatelliteFlows`(운영 · 1단계 → L1) 다음에 세 번째 흐름을 돈다 = `fillSatellites(satelliteInputsOf(신호, held, corePriced, …) − sats 티커, act 중 VKEY 만, regime, …, heldByKey, satSlots − sats.length, tryPlan)`. 그 뒤 `allocateCandidates([...corePriced, ...sats, ...swing])` 를 부른다. 매핑 끝에 붙인 전략이 맨 뒤 흐름이다(DN-8 D7 의 "끝에 붙이면 기존 동작 0 변화").
13. **계획**(`tryPlan` S2a 분기):
    - ref = E **원 주가 시가**다.
    - 손절 = `floorToTick(ref − 2.5 × atr20Raw)` 이다.
    - `budgetKRW, oneShare = oneShareBudget(baseEquityKRW, 10, ref)` 이다.
    - 익절은 `[]` 이다.
    - 다음이면 `null` 이다: `0 < 손절 < ref` 위반 · `!oneShare` · 규칙 B 기준가 이벤트.
14. **체결** `enterS2a`:
    - 체결가 = E 일봉 시가다(분봉 미사용 · DN-5 와 같음). 수량 = `floor(budget / 시가)` 이다.
    - 순서 = `buyGuard` → 현금 차감이다.
    - 진입 봉 손절은 보수 = 저가 ≤ 손절이면 손절가, 낙관 = 종가 ≤ 손절이면 종가다(단기 `tryEnter` 일봉 규약).
    - 포지션 = `{ bucket:'short', key: VKEY, stop, s2aStop: stop, T1/T2: Infinity, trail: 0 }` 이다.
15. **장중**: 기존 `intraday()` 그대로 돈다(손절만 · 분봉이 있으면 `walkMinutes`).
16. **장후**: `STOP_BELOW_CLOSE` 뒤 · L1 분기 뒤 · `eodRule`/STALE 앞에 S2a 분기를 둔다.
    - `stop !== s2aStop` 이면 `fail(4)` 이다.
    - 수정 봉 `종가_t > SMA5_t` 이면 `pendingExit = 'S2A_ABOVE_SMA5'` 다.
    - 아니면 `holdingDays + 1 >= strategyRules[VKEY].maxHoldingDays` 일 때 `'MAX_HOLDING_DAYS'` 다.
    - `holdingDays++` · `continue`.
    - 매도는 익일 시가다.
17. **불변식**: 기존 3·5(진입 수 ≤ 빈 슬롯 · 정원 · 하락장 진입 = 허용 목록 ∩ 매핑)가 `entered` 로 S2a 까지 잰다 — S2a 진입을 `entered` 에 넣는다.
18. **집계** `opsSummary.s2a` = `{ signals, heldSkipped, planned, entered }` 다(키는 `ops.s2a` 가 있을 때만 생긴다).

### E. 러너
19. `--virtual-swing s2a` 는 `--single` 에서만 읽는다(`duMain` 안). 다음이면 `BAD_SWING` 이다: 값이 `s2a` 가 아니다 · `--virtual-downtrend` 와 함께 왔다 · `--regime-mode` ≠ `default` 다.
20. F+S 실행에서 `picksByDay` 의 어떤 후보도 `strategyKey === VKEY` 이면 die 한다(1단계 배정 0 단언).
21. 출력은 미지정이면 바이트 구조가 불변이다. 지정하면 `experiment` 에 `virtualSwing: 's2a'|null` · `skey` · `s2a: { 보수, 낙관 }`(규칙 18 집계 · 수치만)를 추가하고 R4-3 화이트리스트도 함께 넓힌다. run_id 해시 입력은 기존 배열 끝에 `virtualSwing` 을 **지정 시에만** 붙인다(DV run_id 불변). `codeHash` 입력에도 지정 시에만 `virtual-swing.mjs` 를 더한다.

### F. 실행 변형 · 판정 (사전 고정 — 결과를 보고 추가·수정 금지)
22. 모든 변형은 F 패치(`22e5471e`) 위에서 돌고 칸은 P1·P2·P3 × 보수/낙관 × 1,000만/1억 = 12칸이다.
    - **F** = 기존 결과 재사용(검증 1 통과 시).
    - **F+S** = `--virtual-swing s2a`.
    - S 단독은 **넣지 않는다**: DN-5 와 기간이 달라 수치 정합 확인이 성립하지 않는다(DN-5 2016~19·2020~23.10·2023.11~ ≠ P1~P3). 흐름이 살아 있는지는 F+S 의 VKEY 거래 통계(n·거래당·보유일 ≈ DN-5 3.8일)로 읽는다.
23. **재현** = 12칸 모두 ① 총수익 F+S > F ② |MDD F+S| ≤ |MDD F| + 1.0%p 다. 하나라도 어긋나면 미재현이다.
24. **표본 부족**: 1,000만 보수에서 구간별 S2a 진입 n < 30 이면 판정을 덮어쓴다.
25. 읽는 지표(판정 밖): 아래는 상세 JSON 의 거래 목록으로 집계한다(추가 코드 0).
    - 구간별 S2a 기여(만 원)
    - S2a ↔ (L1+터틀) 월별 실현손익 상관
    - F 대비 키별 거래 수·손익 변화(슬롯·현금 경합)
    - 일일 손실 트립일 · `DAILY_LOSS` 청산 건수(§10 의 L 이 이것으로 무너졌다)
    - `s2a.heldSkipped`(월간 보유와 겹침)
26. 한계(결과에 그대로 적는다):
    - 세 구간 전부 표본 내다.
    - **DN-5 에서 S2a 결과를 이미 봤다**(선택 편향).
    - 통과해도 운영 반영 근거가 아니라 가설이다.
    - 월간 보유(시총 상위 30)와 종목군이 겹쳐 S2a 실효 종목군이 줄어든다.
    - 1,000만 계좌는 10% 예산으로 1주를 못 사는 고가주가 빠진다.
    - P1·P2 는 일봉 근사다.

## DN-5 와의 차이 (전부 의도 · 결과 문서에 옮긴다)
1. **기간**: P1~P3 이다(DN-5 와 다르다).
2. **계좌**: 단독 1억 · 5×15% 대신 통합 계좌다 — 현금·국면 상한·단기 몫 노출을 공유하고 3×10%이며 1,000만/1억 두 자금으로 돈다.
3. **종목군 제외**: 다른 몫 보유(특히 월간 보유)와 같은 날 다른 흐름 후보를 뺀다(`HELD`·`STRATEGY_UNASSIGNED`).
4. **체결 가격 축**: 체결·손절은 원 주가다. 신호·5일선 판정은 수정 봉으로 DN-5 와 같고, ATR 은 원 단위로 환산한다.
5. **손절가**: 호가 내림이다.
6. **낙관 진입 봉**: 종가로 판정한다(DN-5 는 저가만 = 보수와 같다).
7. **정지 종목**: 이월하지 않고 버린다.
8. **권리 이벤트**: JUMP 청산을 하고 E 기준가 이벤트면 진입을 제외한다.
9. **비용**: 러너 `COST` 를 쓴다.
10. **일일 손실 한도**: 적용한다.
11. **장중 손절**: 분봉이 있으면 분 단위로 판정한다.

## 불변식
- 운영 소스 diff 0(위 금지 목록) · 가상 키는 `state/`·Supabase·`backtest-data/` 원천에 쓰이지 않는다.
- 손절 우선(§6.1) · S2a 손절 고정(하향·상향 0) · 현금 초과 매수 0 · 트립 뒤 매수 0 · 하락장 S2a 진입 0 · 단기 진입 ≤ 빈 슬롯 · 정원(`CL`) · 한 티커 한 몫(불변식 2).
- CLAUDE.md 접점: `G-D13`(규칙 등록으로 fail-open 미사용) · `BY`(상한 계수 = 운영 `freeSlots`) · `AC`(10% ≤ 20) · `CN`(하락장 목록 무접촉) · `DN-8 D7`(끝 흐름).

## 토큰 영향
LLM +0회/일 · KIS 0 · KRX 0(로컬 raw-ext만) · 운영 런타임 영향 0. 실행 = company_pc 6회 × 약 2.5분.

## 배정
| 작업 | 담당 |
|---|---|
| 4파일 구현 + 클라우드 검증(아래 2·3) | trading-engineer |
| 리뷰(운영 diff 0 · 규칙 등록 격리 · 기본 출력 불변 · 흐름 순서 중점) | code-reviewer |
| 커밋 | git-release-manager(사용자 요청 시) |
| company_pc: 검증 1 → F+S 6회 → 이 스펙 §결과에 집계 수치만 | 사용자 실행 · 엔지니어 정리 |

## 검증
1. **parity (company_pc · 차단)**: 새 코드로 F 를 옵션 없이 `--single` 6회 돌린다. 기존 F 상세 6개와 `runs.보수`·`runs.낙관` 하위 트리가 JSON 문자열로 같아야 한다(run_id·generatedAt·codeHash·drift·runtime 은 비교에서 뺀다). 다르면 F+S 실행 금지.
2. **클라우드**: `node --check` 4파일 · `test-gate` 기준선(실패 = O-3 1건뿐) · `G-DU1~13`·`G-DV1` 초록 · **`G-DW1`**:
   - ⓐ `virtual-swing.mjs` 를 import 하는 파일이 `scripts/analysis/`·`test-gate.mjs` 밖에 0건이다.
   - ⓑ import 직후 `strategyRules` 키는 불변이다. `applySwing` 뒤에는 정확히 +1(VKEY)이고, 두 번째 호출은 throw · `downtrend_strategy_keys` ≠ `[]` 도 throw 다.
   - ⓒ 규칙 `matchesCandidate` 는 1단계형 지표 객체(`rsi2`·`sma200`·`high20` 등 · `s2aRank` 없음)에 false, `{ s2aRank: 1 }` 에 true 다.
   - ⓓ `s2aOps` 합성 픽스처(티커 101개 · 205일): 상승 뒤 2일 급락 종목은 신호 1건 · 종가 < SMA200 이면 0건 · 시총 101위는 제외 · 분할 이벤트(대비) 뒤 `atr20Raw = atr_adj × rawClose/close` 다.
   - ⓔ `summaryOf` 기본 인자 결과에 `experiment` 키가 0이다.
   - ⓕ `--virtual-swing` 판독이 `duMain` 안에만 있다(소스 grep).
   - ⓖ **역주입 + 무변조 대조군**: 모듈 사본의 상대 import 를 절대 `file://` URL 로 바꿔 임시 디렉터리에 둔다. **무변조 사본으로 ⓑ·ⓒ 자식 실행 exit 0 을 먼저 확인**한다(ENOENT 거짓 양성 차단 · DV 리뷰). 그 뒤 ① 이중 등록 가드 제거 ② `s2aRank` 검사 제거 사본이 각각 exit ≠ 0 이어야 한다. 판정은 exit code 로만 한다.
3. **GUI 무영향**: `gui/main/backtest.ts` 인자에 새 옵션 0 · 요약 판독기가 확장된 `experiment` 를 거부하지 않는다(DV 에서 확인한 경로 재확인).

## 열린 질문 (구현 전 사용자 확인 · 기본안으로 진행 가능)
- Q1. S2a 를 STALE·손절 상향에서 **면제**(L1 식 · 기본)한다. ⓑ = 적용이며, 이 경우 DN-5 의 10일 청산이 7일차 STALE 로 잘린다.
- Q2. 정원 3 × 10%(기본 · L1 과 같음)로 간다. 다른 크기는 실행 전에만 바꿀 수 있다.
- Q3. MDD 허용 1.0%p · 표본 n ≥ 30(DV 와 같음) — 실행 전에만 바꿀 수 있다.
- Q4. 엔진에 이미 `rsi2-pullback`(RSI2 ≤ 10 · 전일 종가 > SMA200 · 1단계 풀 · % 손절 · 익절 = 5일선)이 있다. 매핑 패치만으로(코드 0) "운영 되돌림 전략" 변형을 잴 수 있지만, 변형 집합이 고정이라 **넣지 않는다**(기본). 원하면 별도 지시.

## 결과
(실행 후 집계 수치만 · 원천 행·산출 JSON 커밋 금지 — KRX 약관 §11②)

## 리뷰 권고 처리 (2026-11-16)

- **코드** — ① 규칙 20 죽은 단언 삭제: `runOne` 의 `picksByDay` 검사는 `pk.top` 에 `strategyKey` 가 없어 언제나 통과했다 → 지우고 "실제 방어선은 시뮬레이터 fail(9)" 주석으로 바꿨다. ② G-DW1 ⓖ① 역주입을 문구가 아니라 성질로: 이중 등록을 막는 유일한 검사(접두사 검사)를 지우는 변조로 옮겼고(겹치던 s2a 자기 키 검사는 접두사 검사가 덮어서 삭제), 빨개지는 이유는 "두 번째 `applySwing` 이 throw 하지 않는다" 다. 무변조 대조군 그대로. 결과 수치 불변 — 신호·체결·판정 코드는 바꾸지 않았다(합성 시나리오로 HEAD 사본과 결과 JSON 바이트 동일 확인). codeHash 값은 바뀐다(분석 파일 수정 · 실험 옵션의 해시 입력 확대).
- **문서(코드 변경 없음)** — 기준가 이벤트 판정은 부동소수 엄격 비교다(러너 공용 · 고치면 F 기준선이 바뀌어 손대지 않는다).
