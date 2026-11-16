# 스펙: 국면 변형 R1·R2 · 하락장 가상 전략 D1·D2 — 통합 계좌 러너 실험 (후보 `DV`)

> 상태: **진행 — 사전 고정** (2026-11-14) · 분석 도구 전용 · **운영 매매 경로 수정 0** · KIS·KRX·LLM 호출 0
> 근거: [매핑 정리 백테스트](WORK-2026-11-13-mapping-prune-account-backtest.md)(F 기준선 · §5 하락장 상대강도 돌파 = 세 구간 최대 손실원) · [DN-1 H2](archive/WORK-2026-11-04-dn1-h2-exit-structure.md) V4(ATR 청산) · 사용자 판정 2026-11-14(D1·D2 둘 다 · R1·R2 먼저 · R3 뒤로)
> 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다. 모의 결과는 실거래를 보장하지 않는다.

## 목적
F 매핑 위에서 국면 판정 변형(R1·R2)과 하락장 가상 전략(D1·D2)의 단독 효과를 같은 러너·같은 판정 규칙으로 잰다.

## 변경 대상 (전부 `scripts/analysis/` · 그 밖 0)
| 파일 | 변경 |
|---|---|
| `scripts/analysis/l-backtest-run.mjs` | `regimeFor` 에 `'no-hysteresis'` 분기 1개 · `run()` 에 `resolveActive` 주입 인자(기본 = 운영 `resolveActiveStrategies`) |
| `scripts/analysis/dn-account-sim.mjs` | `preparePeriod` 가 `resolveActive` 를 `run()` 에 넘긴다 · `opsPlan` 이 `ops.resolveActive`·`ops.downtrendEligible`·`ops.exitOf` 를 쓴다(없으면 현행) |
| `scripts/analysis/virtual-downtrend.mjs` | **신규** — 가상 설정·전략 사본·가상 해석기·D2 규칙 등록(함수 1개 · 최상위 부작용 0) |
| `scripts/analysis/ds-account-run.mjs` | `--single` 전용 옵션 2개 · `regimePass` 모드 인자 · 출력 `experiment` 필드 · 검증 |
| `scripts/test-gate.mjs` | `G-DV1`(아래 §검증) |

⛔ 수정 금지(운영): `engine/**` · `scripts/build-plan.mjs` · `apply-plan.mjs` · `screen-candidates.mjs` · `decide-regime.mjs` · `seed-strategies.mjs` · `state/**` · `supabase/**` · `gui/**`. 상태 스키마(§4) 변경 0 → 마이그레이션 불필요.

## 규칙

### A. 국면 변형 `--regime-mode <default|kospi|no-hysteresis>`
1. `--single` 에서만 읽는다(인자 없는 실행·`--parity`·`--coverage` 는 무시 — G-DU1). 미지정 = `default`. 그 밖의 값(`optimistic`·`always-up`·`down-as-correction` 포함) → `BT_FAILED BAD_REGIME_MODE` exit 2.
2. `kospi` = 기존 `regimeFor('kospi')` 그대로(KOSPI 단독 · 히스테리시스 유지).
3. `no-hysteresis` = `regimeFor` 에 분기 추가: `return decideRegime(ind, null)` — 상태(`st`) 읽기·쓰기 0. 두 지수 중 보수적인 쪽은 `decideRegime` 이 그대로 한다. `decide-regime.mjs` 무수정.
4. **한 모드 원칙** — 같은 모드 문자열 하나가 두 경로에 간다: ① `picksFor` → `preparePeriod(P, { regimeMode })` → `run()`(단기 몫 선발 국면) ② `base()` → `regimePass(days, closeOf, mode)`(코어 재조정·L1 편입·일일 손실 한도·시뮬레이터 `regimeAt`).
   - 메모 키: `base` 의 `wk`·`picksFor` 의 `key` 는 **`default` 일 때 현행 문자열 그대로**, 아니면 끝에 `|<mode>` 를 붙인다(G-DU1 "base() 기본 경로 키 불변").
   - 단언: `runOne` 이 `prep.regimeMode !== B.regimeMode` 면 die(두 객체에 모드를 싣는다) + 기존 불변식 8(선발일마다 `pk.regime === B.regimeAt.get(t)` · 시뮬레이터 매일 재검사)이 값 일치를 잰다.
5. 국면 일수는 기존 `runs.*.byRegime.<국면>.days` 가 이미 싣는다(추가 0).

### B. 하락장 가상 전략 `--virtual-downtrend <d1|d2>`
6. `--single` 에서만. 값 밖 → `BAD_VIRTUAL` exit 2. `--regime-mode` 가 `default` 가 아니면 `BAD_VIRTUAL`(R×D 조합 금지 — 단독 효과부터).
7. 순서: `checkPatch(patch)`(무수정 · 운영 가드 그대로) → `applyPatch` → `applyVirtual(S, kind)`. 패치 뒤 `downtrend_strategy_keys` 가 `[]` 가 아니면 `BAD_VIRTUAL`(실제 하락장 전략과 섞지 않는다).
8. `applyVirtual` 은 **사본만** 만든다(`structuredClone` · 원본·파일 무접촉) — `virtual: true` · `settings.downtrend_strategy_keys = [VKEY]`.
   - **D1** `VKEY = 'bollinger-lower-reversion'` · 전략 행 = 현행 행 + `allowed_regimes` 끝에 `'DOWNTREND'`(중복 제거). 손절·익절·비중·정원 = 현행 값. 규칙 = 운영 `strategyRules` 그대로(등록 0).
   - **D2** `VKEY = 'virtual-dt-rs-high20'`(리포에 없는 문자열 · 구현 시 grep 0 확인) · 전략 행 = 현행 `downtrend-rs-breakout` 행 사본에 `strategy_key: VKEY` · `allowed_regimes: ['DOWNTREND']` · `active: true` · `max_positions: 2` · `position_size_pct: 5`(리터럴 고정).
9. **가상 해석기** `resolveActive(regimeData, settings, strategies)`: 국면 ≠ DOWNTREND → 운영 `resolveActiveStrategies` 결과 그대로 반환. DOWNTREND → 운영 DOWNTREND 분기와 같은 순서로 매핑을 돌되 허용 목록 = `[VKEY]` · 조건 = 행 존재 ∧ `active !== false` ∧ `allowed_regimes` 가 `'DOWNTREND'` 포함 · 반환 상한 = 운영 상수 `DOWNTREND_MAX_POSITIONS`·`DOWNTREND_EXPOSURE_PCT`(import · 리터럴 금지).
10. 주입: `preparePeriod(..., { resolveActive })` → `run()` 의 `resolveActiveStrategies` 호출 1곳 · `ops.resolveActive` → `opsPlan` 호출 1곳 · `ops.downtrendEligible = [VKEY]` → 불변식 5(`dn-account-sim.mjs:673`) 판정. 셋 다 미지정이면 운영 함수·`DOWNTREND_ELIGIBLE_KEYS` 그대로.
11. **D2 규칙 주입점(코드 확인 결과)** — 선발 정렬(`rankCandidates`→`matchesCandidate`)·배정(`assignByPriority`)·기준가(`resolveEntryRef`)·파생선(`applyDerivedLines`)·보유 상한(`strategyRules[key].maxHoldingDays`)·DE(`strategyEntryBlock`)가 전부 `engine/strategyRules.mjs::strategyRules[key]` 를 조회한다. 그 객체는 동결돼 있지 않다(`DOWNTREND_ELIGIBLE_KEYS` 는 동결). ⇒ `applyVirtual('d2')` 가 **프로세스 안에서만** `strategyRules[VKEY] = VRULE` 을 1회 등록한다(소스 0줄). 등록 전 `VKEY in strategyRules` 면 die · 모듈 import 만으로는 등록 0 · 러너는 1회성 자식 프로세스라 다른 경로에 새지 않는다.
   - `VRULE` 필드(`defineRule` 반환 모양과 같은 키 — 미export 라 분석 쪽에 모양 사본): `requiredIndicators: ['rs20','rs60','prevClose','sma20','high20','atr20']` · `test = rs20 > 0 && rs60 > 0 && prevClose > sma20`(하락장 상대강도 돌파 조건 그대로 — `prevHigh > prevLow` 는 LW 레인지 전용이라 뺀다) · `entryMode: 'BREAKOUT'` · `triggerFrom = high20`(터틀과 같은 함수식·같은 지표 · 장중 돌파) · `deriveLines: null` · `maxHoldingDays: null` · `entryCutoffHhmm: null` · `lossReentryBlock: false` · `matchesCandidate` = 운영과 같은 "지표 전부 유한 ∧ test === true".
   - 드리프트: 운영 `'downtrend-rs-breakout': defineRule({` ~ 다음 `}),` 본문 sha256 을 상수로 두고 다르면 stderr 경고 + `experiment.driftWarning: true`(기존 `drift()` 와 같은 방식 · 진행은 한다).
12. **D2 청산** = DN-1 H2 V4 그대로 — 기존 `dn-account-sim.mjs::atrExit`(사본 금지): 손절 = 기준가 − 2×ATR20(내림) · 1차 익절 +3×ATR20 · 2차 +6×ATR20(올림) · 트레일링 1.5×ATR20 ÷ 기준가. 적용 위치 = `opsPlan` 의 `tryPlan` 분석 사본에서 `applyDerivedLines` 뒤 · `quoteLineViolations` 앞(`ops.exitOf[c.strategyKey]` · 결과 `null` = 그 후보 버림). 보유 상한 없음 · STALE 은 러너 전역값(켬)을 따른다(V4 는 STALE 끔 — 차이로 기록) · 장후 % 재계산은 행의 `stop_loss_pct`(−4)를 쓰고 손절선은 상향만(시뮬레이터 불변식 4 그대로).
13. **DE 를 D2 에 걸지 않는 근거**: ① DE 는 `downtrend-rs-breakout` 한 전략에 대한 사용자 승인(늦은 LW 돌파의 하룻밤 갭)이고 그 전략은 하루 보유다 — D2 는 다일 보유라 근거가 옮겨지지 않는다 ② 11:00 마감은 P1·P2 에 분봉이 없어 일봉 경로에서 측정 불가(`cutoffUnknown`). 운영 DE(`strategyEntryBlock`)는 무수정.
14. **일일 손실 한도**: 가상 DOWNTREND 날 운영 `computeDailyLossLimit` 은 가상 키를 못 보고 `paramsFor('DOWNTREND')` 폴백(−2)을 낸다. 가상 행의 `max_daily_loss_pct` 가 `isSaneLossPct` 범위이고 ≤ −2 이면 운영이 냈을 값(−2 바닥과의 엄격한 쪽)과 같다 → 그렇지 않으면 `BAD_VIRTUAL`(값을 고치지 않는다).

### C. 실행 변형 (사전 고정 · 결과를 보고 추가·수정 금지)
15. 전부 F 패치(sha `22e5471e`) 위 · P1·P2·P3 × 보수/낙관 × 1,000만/1억 = 변형당 12칸.

| 변형 | 옵션 |
|---|---|
| F | 없음(기준선 · 아래 §검증 1 통과 시 기존 6개 상세 파일 재사용) |
| F+R1 | `--regime-mode kospi` |
| F+R2 | `--regime-mode no-hysteresis` |
| F+D1 | `--virtual-downtrend d1` |
| F+D2 | `--virtual-downtrend d2` |

16. **판정**: 변형 X "재현" = 12칸 모두 ① 총수익 X > F ② |MDD X| ≤ |MDD F| + **1.0%p**. 하나라도 어긋나면 "미재현".
17. D1·D2 추가 조건: 가상 키의 **DOWNTREND 진입 거래**가 1,000만 보수에서 구간마다 n ≥ 30 이 아니면 판정을 "표본 부족" 으로 덮어쓴다(재현이어도).
18. 읽는 지표(전부 출력 · 판정에는 16·17 만 쓴다): 국면 일수(`byRegime.days`) · 노출(전체·코어·L1·단기) · 일일 손실 트립일 · 재조정 수·미재조정 월 · L1 편입 수 · 국면×전략 거래 n·승률·거래당 평균(`experiment.byRegimeStrategy` — 아래 19).
19. 출력 — **기본 실행은 요약·상세 바이트 구조 불변**(옵션 미지정이면 `experiment` 키 자체가 없다 · run_id 해시 입력도 현행 5개 그대로). 옵션이 있으면 요약·상세 최상위에 `experiment: { regimeMode, virtualDowntrend: 'd1'|'d2'|null, vkey, driftWarning, byRegimeStrategy }`(수치·키 문자열만 · 티커 0 — R4-3 화이트리스트에 이 필드만 추가) · run_id 해시 입력 끝에 `regimeMode|virtualDowntrend` 추가 · `settings.virtual: true`(D 변형).
20. 한계(결과 문서에 그대로 적는다): 세 구간 모두 F 선택에 쓰인 **표본 내**다 — 독립 검증 아님 · 다섯 변형 중 어느 것이 통과해도 운영 반영 근거가 아니라 가설이다(과적합 경고) · R 변형은 단기·코어 재조정·L1·일일 한도 국면이 함께 바뀌어 효과가 섞인다 · D1 은 DOWNTREND 1단계 정렬(상대강도 순)을 그대로 받는다 · P1·P2 일봉 근사 · 업종 마스터 1장(L1).

## 불변식
- 운영 소스 diff 0(위 금지 목록) — `DOWNTREND_ELIGIBLE_KEYS`·`resolveActiveStrategies`·`checkPatch`·`strategyEntryBlock`·`computeDailyLossLimit` 무수정 · 가상 키는 `state/`·Supabase·`backtest-data/` 원천에 쓰이지 않는다(요약 `byStrategy` 키 문자열로만 남는다).
- 시뮬레이터 불변식 그대로: 손절 우선(§6.1) · 손절선 하향 금지 · 현금 초과 매수 0 · 트립 뒤 매수 0 · 하락장 코어 매수 0 · 단기 진입 ≤ 빈 슬롯 · 전략 정원(`strategyCapacity`·`strategyHeldCount` — `CL`) · 하락장 상한 2종·20%·−2(운영 상수).
- CLAUDE.md 접점: `CN`(허용 목록·4축 무수정 — 가상 목록은 분석 프로세스 안에만) · `DE`(운영 무수정 · D2 비적용 근거 13) · `BY`(국면 상한에 코어 불계 — 운영 `freeSlots`) · `AC`(비중 5%·현행 ≤ 20) · `DN`(코어 손절 없음 — 시뮬레이터 그대로) · `G-D13`(D2 는 규칙을 등록하므로 fail-open 경로 미사용).

## 토큰 영향
LLM +0회/일 · KIS 0 · KRX 0(로컬 원천만) · 운영 런타임 영향 0. 실행 비용 = company_pc 4변형 × 6회 × 약 2.2분.

## 배정
| 작업 | 담당 |
|---|---|
| 러너·시뮬레이터·가상 모듈·G-DV1 구현 + 클라우드 검증(§검증 2) | trading-engineer |
| 리뷰(운영 diff 0 · `strategyRules` 등록 격리 · G-DU1 불변 중점) | code-reviewer |
| 커밋 | git-release-manager(사용자 요청 시) |
| company_pc pull → §검증 1 → 변형 24회 실행 → 결과를 이 스펙 §결과에 집계 수치만 | 사용자(company_pc) · 결과 정리는 엔지니어 |

## 검증
1. **parity (company_pc · 차단)** — F 를 새 코드로 `--single` 6회(옵션 없음) 실행 → 기존 F 상세 파일 6개(`backtest-data/ds-account-<run_id>.json` · sha `22e5471e`)와 `runs.보수`·`runs.낙관` 하위 트리가 JSON 문자열 동일(run_id·generatedAt·codeHash·drift·runtime 제외). 하나라도 다르면 실험 실행 금지. (P3 1,000만 보수 +21.55% 는 육안 확인용일 뿐 판정은 트리 동일.)
2. **클라우드(원천 없음)** — `node --check` 4파일 · `test-gate` 기준선(실패 = O-3 1건뿐) · `G-DU1~13` 초록 · `G-DV1`:
   ⓐ `virtual-downtrend.mjs` 를 import 하는 파일이 `scripts/analysis/` 밖에 0(engine·scripts 최상위·gui grep) ⓑ 모듈 import 직후 `Object.keys(strategyRules)` 불변 · `applyVirtual('d1')` 뒤에도 불변 · `'d2'` 뒤 정확히 +1(`VKEY`) · 두 번째 `'d2'` 는 throw ⓒ 가상 해석기 = 비-DOWNTREND 4국면에서 운영 결과와 `deepStrictEqual` · DOWNTREND 에서 `[VKEY]` 목록·상한 = 운영 상수 ⓓ `regimeFor('no-hysteresis', ind, st)` = `decideRegime(ind, null)` 이고 `st` 무변경 ⓔ `summaryOf` 기본 인자 결과에 `experiment` 키 0 ⓕ 소스 grep: `--regime-mode`·`--virtual-downtrend` 판독이 `duMain` 안에만 ⓖ 역주입 — ⓑ의 가드 제거·ⓔ에 필드 강제 시 exit code ≠ 0 확인.
3. **GUI 무영향** — `gui/main/backtest.ts` 가 넘기는 인자(`--single --equity --from --to --settings-patch`)에 새 옵션 0 · 요약 판독기(`backtestStore`·`rowFromSummary`)가 미지 최상위 키 `experiment` 를 거부하지 않는지 코드로 확인(옵션 실행 요약도 같은 폴더에 떨어진다 — 거부하면 그 파일만 "판독 불가" 로 보이는 것을 허용하되 결과에 기록).

## 열린 질문 (구현 전 사용자 확인)
- Q1. D2 진입 조건에 터틀의 `prevClose >= high20`(전일 이미 돌파)을 **넣지 않고** 장중 20일 고가 돌파만 쓴다(규칙 11). 터틀과 진입 조건까지 같게 하려면 ⓑ 로 답한다. 기본 ⓐ(넣지 않음).
- Q2. MDD 허용폭 1.0%p(규칙 16) · 표본 하한 n ≥ 30(규칙 17) — 기획자 고정값이다. 바꾸려면 **실행 전**에만.

## 결과
(실행 후 집계 수치만 · 원천 행·산출 JSON 커밋 금지 — KRX 약관 §11②)

## 리뷰 권고 처리 (2026-11-16)

- **코드** — codeHash 범위: DV 옵션(`--regime-mode`·`--virtual-downtrend`) 지정 실행이면 `virtual-downtrend.mjs`·`l-backtest-run.mjs`(국면 판정 `regimeFor`·선발 원천)를 해시 입력에 더한다(`ds-account-run.mjs` `hashFiles`). 옵션 미지정 실행의 입력 구성은 그대로(G-DU 계약). 결과 수치 불변 — 신호·체결·판정 코드는 바꾸지 않았다(합성 시나리오로 HEAD 사본과 결과 JSON 바이트 동일 확인). codeHash 값은 바뀐다(분석 파일 수정 · 실험 옵션의 해시 입력 확대).
- **문서(코드 변경 없음)** — ① GUI 백테스트 탭·요약 행에서 R 변형(국면 변형)이 F 와 구분되지 않는다(`experiment.regimeMode` 는 요약 JSON 에만 있다) ② D2 의 ATR 청산 교체 뒤 축 ②③ 재검사를 하지 않았다 ③ 가상 해석기는 `allowed_regimes` **포함** 판정이다(운영 DOWNTREND 분기는 정확 일치) — D 변형 수치를 운영 동작으로 읽지 않는다.
