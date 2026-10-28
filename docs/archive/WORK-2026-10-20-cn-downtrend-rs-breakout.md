# 스펙: 후보 CN — 하락장 전용 상대강도 변동성 돌파 (`downtrend-rs-breakout`)

> **상태:** ✅ **종결 2026-10-28** — §10 ①②③⑤ 실물 통과 · ④ 대상 소멸(`CU`) · ⑥ **발생 시 확인**으로 전환(사용자 판정 2026-10-28 — 로직은 `G-N5` 등 게이트가 덮는다 · 일부러 끄면 M1-S 관측이 멈춘다) · ✅ **CN-1 커밋 `2f7b066`(리뷰 차단 1 해소 후 재리뷰 차단 0) · CN-2 커밋 `e198bae`(리뷰 차단 1 해소) · CN-3 문서는 CN-1 에 포함** · ✅ mini_pc 배포(2026-10-20) · 🔬 **10-21 첫 하락장 관측: §10 ①② 통과 · ③ 실패(계획 후보 0 — 정원 2가 뒤에서 제외될 후보에 먼저 소진 · 후보 `CQ`)** · ⏳ `CQ` 뒤 ③~⑥ 재관측(백로그 대장 `CN` 행) → 아카이브 · (2026-10-28: ①②③⑤ 통과 · ④ 대상 소멸(`CU`) · **남은 것 ⑥ 하나**) · CN-0 분석(선택 · 병행) · 🚨 리스크 로직 · 확정 설계 변경(운영 규칙 3 · 2026-10-20 사용자 승인) · 판정 완료 Q1~Q10 · 크기 **M**
>
> 📝 **후속 `CN-4` 하락장 매핑** — 켜기/끄기·우선순위를 `settings.downtrend_strategy_keys` 로 옮긴다(허용 목록 ∩ 매핑 · 상한 상수 불변 · Q8 의 저장 위치만 변경): [§14](#14-후속--cn-4-하락장-매핑) · [스펙](WORK-2026-10-20-cn4-downtrend-mapping.md)
>
> **사용자 요청(2026-10-20 원문):** *"하락장 상대강도 변동성 돌파로 스펙 잡아줘. 당일에 매도 안 해도 되니 익절·손절에서 매도하게 하자. 매수는 1~2종목."*
>
> **Q1 판정(2026-10-20 · 사용자 원문 · ⛔ 재추론 금지):** *"규칙 3을 이 하락장 전용 전략만 예외로 열자."*
>
> **Q2~Q10 판정(2026-10-20 · 사용자 원문 · ⛔ 재추론 금지):** *"Q4에서 래리 윌리엄스식으로 하루만 보유하는것으로 해줘"* · *"너가 한 권장 LW식 값을 그대로 써볼까"* · *"나머지는 권고대로"* → Q2 = LW 값(−4 / +7 / +14 / 3) · Q4 = 하루 보유(`maxHoldingDays: 1`) · Q3·Q5·Q6·Q7·Q8·Q9·Q10 = ★ 권장안. 상세는 §6.
>
> ⚠️ **Q4 의 결과로 사용자 요청 원문의 "당일에 매도 안 해도 되니 익절·손절에서 매도" 는 "당일 강제 청산 없음 · 장중은 익절·손절 · 남으면 익일 시가 청산" 으로 확정됐다**(원문보다 판정이 우선 · 사용자에게 대가를 설명한 뒤의 판정 — §2 R10-4).

---

## 목적

`DOWNTREND` 국면에서 **전략 키 하나(`downtrend-rs-breakout`)만** 지수 대비 강한 종목을 변동성 돌파로 최대 2종목 사고, 장중엔 손절·익절선으로 · 남으면 익일 시가(래리 윌리엄스 원전 하루 보유)에 판다.

---

## 0. 충돌 조사 — 지금 `DOWNTREND` 신규 진입을 막는 지점 전수 (2026-10-20 실측)

| # | 층 | 위치 | 현재 동작 | 이 스펙의 변경 |
|---|----|------|-----------|----------------|
| C1 | 규칙 | `CLAUDE.md` 운영 규칙 3 | *"DOWNTREND 에서 신규 진입 금지. 어떤 에이전트도 우회하지 않는다"* | **개정**(§7 문안 · 구현 커밋에서) |
| C2 | 국면 파라미터 | `scripts/decide-regime.mjs:52` `REGIME_TABLE.DOWNTREND` (`allowNewEntry:false`·`maxPositions:0`·`maxDailyLossPct:-2`) → `state/regime.json.params` | 국면 표 상수 | **불변.** 예외는 국면 표가 아니라 전략 축에서 연다(§2 R1). `-2` 일일 한도는 계속 쓴다(R9) |
| C3 | 1단계 선발 | `scripts/screen-candidates.mjs:646` `main()` 첫 분기 조기 반환(락·KIS·캐시 풀·전략 판독 **전**) | KIS 0건 · 빈 후보 | **조건부 개방** — 이 전략이 활성일 때만 통과(R4) |
| C4 | 1단계 필터·점수 | `screen-candidates.mjs:571 filterByRegime`(DOWNTREND = `default` true) · `:627 scoreForRegime`(DOWNTREND 분기 없음 → SIDEWAYS 식) | 도달 불가 | DOWNTREND 분기 신설(R5) |
| C5 | 활성 전략 | `engine/state.mjs:324 REGIME_PREFIX`(DOWNTREND 없음) → `resolveActiveStrategies:354` 빈 목록·**무경고** | 자연 스킵 | DOWNTREND 전용 분기(R1) — `REGIME_PREFIX` 에는 **넣지 않는다** |
| C6 | 2단계 편성 | `scripts/build-plan.mjs:1336` `regime === 'DOWNTREND' \|\| params.allowNewEntry !== true` → 빈 계획 | 빈 계획 | DOWNTREND 분기로 교체(R6) |
| C7 | 마지막 게이트 | `scripts/apply-plan.mjs:75` DOWNTREND 면 `candidates.length === 0` 강제 | 계획 거부 | **좁혀서 유지**(R7 — 키·몫·수·노출 4축) |
| C8 | 데몬 진입 | `engine/daemon.mjs:634 currentRegimeParams` → 빈 목록이면 `allowNewEntry:false`·`maxPositions:0` → `risk.mjs:330 evaluateEntry` 첫 줄 거부 | 진입 0 | DOWNTREND 분기 + 전략 키 화이트리스트(R8) |
| C9 | GUI 저장 | `gui/main/strategyFile.ts:348` `allowed_regimes` 에 DOWNTREND 거부 · `strategies.ts:45` · 렌더러 `StrategiesView.tsx:1205` 선택지 제외 | 저장 거부 | **이 키에 한해** 정확히 `['DOWNTREND']` 만 허용(R11) |
| C10 | DB | `0006` `constraint no_downtrend_strategy check ('DOWNTREND' <> all(allowed_regimes))` | 미러 push 거부 | `0031` 로 키 한정 CHECK 교체(R12) |
| C11 | 일일 손실 | `daemon.mjs:2246 computeDailyLossLimit` — 활성 전략이 있으면 **전략값**, 없으면 `paramsFor(DOWNTREND)` `-2` | DOWNTREND = `-2` | 활성 전략이 생겨도 `-2` 가 살아 있게(R9) |
| C12 | 표시·알림 | `premarket.mjs:589`(*"신규 진입 금지 국면입니다 — 오늘 신규 진입 0."*) · `gui/main/premarket.ts:440` 확인 대화 · `operatingRules.ts`(GUI·웹 2벌) · `OperatingRulesCard` · `StrategiesView.tsx:796` · `RegimeBadge`·`StatusBar`·`SignalRadarCard`·`GlossaryDialog`·`shared/glossary.json` | "진입 금지" | 활성 여부에 따라 문구 분기(R13) |
| C13 | 문서·프롬프트 | ARCHITECTURE §4.1 표·`:263` · SystemDesign §726 · `docs/TradingStrategy.md` 제약 #2·§3.4 · `.claude/agents/{market-regime-analyst,stock-screener,trade-strategist}.md` | "금지" | 개정(§작업 CN-3) |

**함께 발견한 문서 드리프트 (코드 변경 아님):** ARCHITECTURE §6.3 `:704` *"`DOWNTREND` 국면이거나 일일 손실 한도를 넘겼으면 15:20에 전량 청산한다"* — **DOWNTREND 15:20 청산 코드는 없다**(`REASON.REGIME_EXIT` 은 `risk.mjs:33`·`templates.mjs:18` 에 선언만 있고 발신처 0건 · 장마감 청산은 `eodExit` 예약뿐). 즉 사용자의 *"당일 매도 안 해도 된다"* 는 **현행 동작과 이미 같다.** 문장은 CN-3 에서 사실대로 고친다(⛔ 이 기회에 15:20 청산을 새로 만들지 마라 — 요청과 반대다 · 하루 보유는 익일 시가 `eodExit` 로만 한다).

**바뀌지 않는 것:** 다른 모든 전략의 DOWNTREND 진입 금지 · 월간 보유(코어)의 DOWNTREND 신규 0 · `Y-2` 축소 매도 · 손절 우선(§6.1) · 손절 상향만 · 현금 4층 · 15:15 진입 마감 · `quoteIsLive` · `BG-2` 임대.

---

## 1. 예외의 정의 (Q1 승인 범위 — 이 밖으로 넓히는 변경은 사용자 재승인 사항)

1. **전략 키 하나.** `DOWNTREND_STRATEGY_KEY = 'downtrend-rs-breakout'`(`engine/state.mjs` 1벌 · 사본 금지). 사용자 정의 전략·기존 8전략·`core-monthly-factor` 는 DOWNTREND 에서 **계속 금지**.
2. **DOWNTREND 에서만.** 이 전략의 `allowed_regimes` 는 **정확히 `['DOWNTREND']`**(R11) — 다른 국면 배열에 들어가지 않는다(기존 `validateMapping`·`resolveActiveStrategies` 의 국면 허용 검사가 막는다).
3. **동시 보유 상한 2.** 국면 상한 `DOWNTREND_MAX_POSITIONS = 2`(상수 · 설정 아님) · 전략 정원 `max_positions` 는 1~2 정수만 저장 가능(R11). 둘 중 작은 쪽이 실효.
4. **노출 상한 20%.** `DOWNTREND_EXPOSURE_PCT = 20`(상수) — 계획 `capitalPlan.regimeExposurePct`.
5. **단기 매매 몫만.** `capitalBucket: 'satellite'` · DOWNTREND 월간 보유 신규 0 유지.

### 예외가 번지지 않게 막는 판정 지점 (6곳 · 하나만 남아도 이중 방어가 깨진다)

| 지점 | 판정 | 게이트 |
|------|------|--------|
| P1 `resolveActiveStrategies` | DOWNTREND 면 **키 리터럴 1개만** 조회(설정 배열을 읽지 않는다) | G-CN1 |
| P2 `screen-candidates` 조기 반환 | P1 목록이 비면 지금처럼 KIS 0건 반환 | G-CN4 |
| P3 `build-plan` | DOWNTREND 후보는 `strategyKey === DOWNTREND_STRATEGY_KEY` 만 · 월간 트랙 진입 0 | G-CN5 |
| P4 `apply-plan` | DOWNTREND 계획에 다른 키·코어·3건 이상·노출 20% 초과가 있으면 **계획 전체 exit 1** | G-CN6 |
| P5 데몬 `evaluateEntry` | DOWNTREND 면 `regimeParams.entryStrategyKeys` 밖 후보 거부 · 코어 상한 0 | G-CN7 |
| P6 GUI·DB | `allowed_regimes` 에 DOWNTREND 를 담을 수 있는 키는 이것 하나(strategyFile.ts · 0031 CHECK) | G-CN10·G-CN11 |

---

## 변경 대상

- `engine/state.mjs` — 상수 3개 · `resolveActiveStrategies` DOWNTREND 분기
- `engine/strategyRules.mjs` — 규칙 1건 추가
- `engine/intradayTrigger.mjs` — LW 단일 키 → LW 계열 키 집합
- `engine/risk.mjs` — `evaluateEntry` 키 화이트리스트 1줄
- `engine/daemon.mjs` — `currentRegimeParams` DOWNTREND 분기 · `computeDailyLossLimit` DOWNTREND 바닥
- `engine/mirror/map.mjs` — `strategyRows` 스키마 버전 가드
- `scripts/market-indicators.mjs` — 지수 `ret20`·`ret60` 필드(기존 응답에서 계산 · KIS +0)
- `scripts/premarket.mjs` — `screen-candidates` 에 `--indicators` 전달 · 1단계 문구
- `scripts/screen-candidates.mjs` — 조기 반환 조건화 · `ret20`·`ret60`·`rs20`·`rs60` · DOWNTREND 필터/점수
- `scripts/build-plan.mjs` · `scripts/apply-plan.mjs` — DOWNTREND 분기
- `scripts/seed-strategies.mjs` — 전략 행 1건
- `supabase/migrations/0031_downtrend_strategy_check.sql` — CHECK 교체(번호는 **커밋 시점 최대+1** · `BB` 조항)
- `gui/main/strategyFile.ts`·`strategies.ts` · 렌더러·웹 표시 문구
- `state/strategies.json` — 키 1개 추가(**`ensureLocalSeed` 가 부재만 물질화 — 마이그레이션 불필요** · 기존 키 무접촉)
- `state/settings.json`·`state/positions.json`·`state/regime.json` — **스키마 변경 없음**

---

## 2. 규칙 (결정론)

### 전략 정의

**R1 활성 판정 (`resolveActiveStrategies`).**
1. `regime === 'DOWNTREND'` →
   ⓐ `strategies` 가 객체가 아니면 `empty([])`(무경고 — 현행 DOWNTREND 와 같은 침묵 · 손상 판정은 다른 국면이 소유).
   ⓑ `s = strategies[DOWNTREND_STRATEGY_KEY]`. `s` 없음 · `s.active === false` · `allowed_regimes` 가 정확히 `['DOWNTREND']` 가 아님 → `empty([])` **무경고**(opt-out 은 정상 상태 · 매일 울리면 ④ 14회차 R2 의 경보 피로).
   ⓒ 그 밖 → `{ list: [{strategy: s, key}], warnings: [], regimeMaxPositions: DOWNTREND_MAX_POSITIONS, regimeExposurePct: DOWNTREND_EXPOSURE_PCT }`.
2. ⛔ `REGIME_PREFIX` 에 DOWNTREND 를 넣지 마라 — `loadSettings:261-266` 의 승계 루프가 `downtrend_strategy_keys` 부재 파일에서 `null` 을 내 **전 국면 활성 전략 결정이 실패**한다.
3. ⛔ `settings.downtrend_*` 키를 만들지 마라(Q8 ★) — 설정·미러·동기화·0017 FK 트리거 4곳이 함께 바뀐다. on/off 는 전략 `active`·`allow_new_entry` 가 이미 소유한다.
   > ⚠️ **CN-4 로 대체됨(2026-10-20)** — R1-1 ⓑ·R1-3 의 on/off 원천은 하락장 매핑 `settings.downtrend_strategy_keys`(허용 목록 `DOWNTREND_ELIGIBLE_KEYS` ∩ 매핑 · `active` 는 거울 · 엔진은 AND)로 옮겨졌다. 상한·노출 설정 키(`downtrend_max_positions`·`_exposure_pct`)를 만들지 않는다는 절반은 유지. 상세는 [CN-4 스펙](WORK-2026-10-20-cn4-downtrend-mapping.md) R1·§4.1.

**R2 진입 조건 (`strategyRules['downtrend-rs-breakout']`).**
- `requiredIndicators: ['rs20', 'rs60', 'prevClose', 'sma20', 'prevHigh', 'prevLow']`
- `test: rs20 > 0 && rs60 > 0 && prevClose > sma20 && prevHigh > prevLow`
- `entryMode: 'BREAKOUT'` · `triggerFrom` = LW 와 **같은 식**(`prevClose + (prevHigh − prevLow) × LW_K` · 상수 재사용 · 사본 금지) — ⚠️ 2026-10-21 `CU` 이후 LW 계열 공용 `lwTriggerAtOpen`(당일 시가 + 레인지 × LW_K)으로 바뀌었다
- `deriveLines: null`(Q5) · **`maxHoldingDays: 1`**(Q4 — LW 원전 하루 보유 · `volatility-breakout-lw` 와 같은 값 · `rollover-lines.mjs:350` 이 `strategyRules[pos.strategy_key]` 로 읽으므로 **rollover 코드 변경 0**)
- ⛔ `MOMENTUM_INDICATORS`·`momentumOk` 를 걸지 마라 — `ret250 > 0`·`sma200` 위·`ma200Slope > 0` 은 하락장에서 대부분 거짓이라 후보가 구조적 0 이 된다(실측 필요 · CN-0 이 잰다).
- 임계는 전부 **부호(0)** 뿐이다 — 근거 없는 수치를 발명하지 않는다.

**R3 상대강도 지표.**
1. `market-indicators.mjs::analyze` 가 이미 받은 지수 일봉(최신순 100건)에서 `idxRet20`·`idxRet60` 를 낸다: **날짜 `=== 오늘(KST)` 인 봉을 먼저 버린 뒤**(`BD` 와 같은 축 — 08:00 지수 일봉에 오늘 자리표시 봉이 오는지 **확인 필요** · 버리는 규칙이 있으면 어느 쪽이든 안전) 오름차순으로 뒤집어 `engine/indicators.mjs::periodReturn(closes, 20|60)`. 출력 필드 `KOSPI.ret20`·`ret60`·`KOSDAQ.ret20`·`ret60`(값 없으면 `null` · ⛔ 0 세탁 금지). **KIS +0**(새 요청 없음).
2. `premarket.mjs` 1단계가 이미 쓰는 `indPath` 를 `screen-candidates.mjs` 에 `--indicators <path>` 로 넘긴다. 인자 부재·판독 실패 → 지수 수익률 `null`.
3. `screen-candidates::computeIndicators` 에 `ret20 = periodReturn(closes, 20)`·`ret60 = periodReturn(closes, 60)`(**이미 오늘 봉이 빠진 `closes`** · `BD` 요청 범위 유지).
4. `rs20 = ret20 − idx[row.market].ret20` · `rs60` 같은 식. `row.market` 이 `KOSPI`/`KOSDAQ` 가 아니거나 어느 항이든 비유한 → `null`(→ R2 fail-closed). 단위는 비율(0.05 = 5%p).
5. 캐시 풀(KOSPI100 · `W` §2) 행도 같은 `computeIndicators` 를 지나므로 같은 필드를 갖는다(별도 경로 금지).

### 선발·편성

**R4 1단계 조기 반환 (`screen-candidates` `main()`).**
1. `REGIME === 'DOWNTREND'` 이면 **락·KIS 전에** 로컬 `strategies.json` 을 읽어 R1 을 판정한다.
2. 목록이 비면 현행 JSON 그대로 반환(`reason: 'DOWNTREND 국면 — 신규 진입 금지'` · KIS 0).
3. 목록이 있으면 다른 국면과 **같은 경로**(락 → 거래량 풀 → 캐시 풀 → 정렬 → 15건 컷 → 재무 워밍)로 진행하고 출력 `regime: 'DOWNTREND'`.
4. ⛔ 판독 실패를 "활성" 으로 접지 마라 — 실패 = 목록 빔 = 현행 반환.

**R5 DOWNTREND 필터·점수.** `filterByRegime` DOWNTREND: `rs20 != null && rs60 != null && priceVsMA20Pct != null` · `scoreForRegime` DOWNTREND: `rs60 + rs20`(내림차순). `rankCandidates` 의 부합 분할(`matchesCandidate`)·정원 재정렬(`CL`)은 그대로 적용된다.

**R6 2단계 (`build-plan`).** `:1336` 게이트를 다음으로 바꾼다:
1. `regime === 'DOWNTREND'` 이고 R1 목록이 비면 → 현행 `emptyPlan`.
2. `regime === 'DOWNTREND'` 이고 목록이 있으면 → `params.allowNewEntry` 를 보지 않고 진행하되 ⓐ `activeStrategies` = R1 목록(1개) ⓑ `capitalPlan.regimeMaxPositions = DOWNTREND_MAX_POSITIONS`·`regimeExposurePct = DOWNTREND_EXPOSURE_PCT` ⓒ **6.5 월간 트랙에 들어가지 않는다**(코어 후보 0 · `consumedOnDate` 미기록 — `:1374` 주석의 근거 그대로) ⓓ 진입 기준가·`minPrice`·`maxPrice`·호가 정렬·R:R 은 **LW 와 같은 BREAKOUT 경로**(`ceilToTick` 올림 · `maxPrice = ref × 1.01` 올림 · `minPrice = ref × (1 + stopLossPct/200)` 내림).
3. 비-DOWNTREND 경로는 한 줄도 바뀌지 않는다(`params.allowNewEntry !== true` 검사 포함).

**R7 마지막 게이트 (`apply-plan:75`).** `plan.regime === 'DOWNTREND'` 이면 후보 각각 `strategyKey === DOWNTREND_STRATEGY_KEY` **且** `capitalBucket === 'satellite'` · 후보 수 `≤ DOWNTREND_MAX_POSITIONS` · `capitalPlan.regimeMaxPositions ≤ DOWNTREND_MAX_POSITIONS` · `capitalPlan.regimeExposurePct ≤ DOWNTREND_EXPOSURE_PCT`. 하나라도 위반 → `push` → **계획 전체 exit 1**. 0건 계획은 현행대로 통과. 기존 FK(`strategyKey` 가 전략 맵에 있고 활성이고 그 국면 허용)·종목당 20%(`AC`)·`minPrice`/`maxPrice` 필수 검사는 그대로 먼저/함께 돈다.

### 집행

**R8 데몬.**
1. `currentRegimeParams`: DOWNTREND 이고 R1 목록이 있으면 `{ maxPositions: DOWNTREND_MAX_POSITIONS, coreMaxPositions: 0, allowNewEntry: list.some(allow_new_entry), entryStrategyKeys: [DOWNTREND_STRATEGY_KEY] }`. 비-DOWNTREND 반환에는 `entryStrategyKeys` 를 **싣지 않는다**(현행 동작 불변).
2. `evaluateEntry`: `Array.isArray(regimeParams.entryStrategyKeys) && !regimeParams.entryStrategyKeys.includes(candidate.strategyKey)` → `null`. 위치는 `allowNewEntry` 검사 바로 뒤.
   - 효과: 장중 국면이 DOWNTREND 로 바뀐 날(`BG-2` 규칙 31) 아침 계획의 다른 전략 후보는 진입하지 못한다.
   - 반대 방향(DOWNTREND 계획 후보 + 장중 완화)은 막지 않는다(현행 다른 전략과 같은 규약 · 위험 축소 방향).
3. `intradayTrigger.mjs`: `LW_STRATEGY_KEY` 단일 비교 → `LW_TRIGGER_KEYS = new Set(['volatility-breakout-lw', 'downtrend-rs-breakout'])`. 규칙 2~4(시가 기준 실제 목표가 · 올리기만 · `maxPrice` 초과면 그날 제외) **그대로** · ⛔ `maxPrice` 를 올려 맞추지 마라.

**R9 일일 손실 한도.** `computeDailyLossLimit`: 국면이 오늘 것이고 `regime === 'DOWNTREND'` 이면 전략값과 `paramsFor('DOWNTREND').maxDailyLossPct`(−2) 중 **더 엄격한 쪽**을 `strategyLossPct` 로 쓴다(`strictestOf` 방향). 전략 행을 `-5` 로 편집해도 하락장 −2 가 풀리지 않는다. 비-DOWNTREND 무변경.

### 청산

**R10 청산 = 장중 손절·트레일링·익절·일일손실 → 남으면 익일 시가 (LW 경로 그대로).**
1. 새 매도 경로 0 · 새 `REASON` 0(`AB` · 익일 청산 체결은 기존 `EOD_LIQUIDATE` + `eodExit.reason` 라벨) · 당일 강제 청산 0(현행에도 없음 — §0 드리프트). ⛔ **새 시장가 매도 경로를 만들지 마라**(CLAUDE.md ⑤ 판정 ② — LW 원전 청산은 이미 `eodExit: NEXT_OPEN` 이다).
2. **진입일(D):** 장중 §6.1 순서 그대로 — 손절(−4%) → 트레일링(1차 익절 뒤 활성 · 3%) → 2차 익절(+14%) → 1차 익절(+7% · 50%) → 일일손실. **장중에 먼저 닿은 쪽이 이긴다.** 15:15 이후 신규 진입 없음(§6.3).
3. **D 장후 `rollover-lines`** (`rollover():317~375` 의 순서가 규칙이다 — 코드 무변경):
   ⓐ 종가 ≤ 손절선 → `STOP_BELOW_CLOSE` 예약(먼저 · 같은 익일 시가).
   ⓑ 아니면 `holdingDaysAfter = holdingDays + 1 = 1 ≥ maxHoldingDays(1)` → **`MAX_HOLDING_DAYS` 예약**(`eodExit: { scheduledAt: 'NEXT_OPEN' }`) 후 **즉시 return** — 그래서 **L1·L2 재배치·손절 상향은 이 전략에 사실상 돌지 않는다**(돌아도 하룻밤 뒤 시가에 팔 포지션이라 의미가 없다). 손절선은 진입 당시 값 그대로 다음 날 시가 전까지 서 있다.
   ⓒ 예외: 장 마감 시 매수가 `pendingOrder` 로 남아 있으면 예약하지 않는다(`:347-349` · 산 즉시 파는 사고 방지) — 체결되면 다음 장후가 다시 본다.
4. **D+1 첫 REGULAR tick:** `evaluateEodExit` 가 손절·익절보다 **먼저** 전량 시장가(`daemon.mjs:1201` · 현행 LW 와 동일). 갭상승으로 익절선 위에서 열려도 시가에 판다(원전 규칙).
   **사용자에게 설명한 대가(2026-10-20 · 판정의 근거로 남긴다):** ㈀ 익일 시가가 갭하락하면 손절선(−4%)보다 **더 큰 손실**로 팔릴 수 있다(시가 시장가라 손절선이 하한이 아니다) · ㈁ +14% 2차 익절은 하루 안에 닿는 일이 드물어 사실상 1차 +7% 와 익일 시가 사이에서 끝난다 · ㈂ 손절 기준 계좌 위험은 종목당 비중 10% × 4% = **−0.4%**(2종목 −0.8%) — 갭하락은 이 값을 넘을 수 있다.
5. **`STALE_POSITION`(보유 5일 초과 & 수익 < 2%) 과의 관계:** 정상 경로에서는 D 장후에 3-ⓑ 가 먼저 예약하므로 **도달하지 않는다.** 남는 역할은 **백스톱** 하나 — 장후 재배치가 며칠 못 돈 경우(GUI 꺼짐 · `Y-5` 창 15:50~22:00 미실행)에도 다음 재배치 첫날 3-ⓑ 가 예약하고(`holdingDaysAfter ≥ 1` 은 계속 참), 그 사이 손절·익절·일일손실은 데몬이 계속 감시한다. `STALE` 항은 무변경(⛔ 지우지 마라 — `rollover-lines.mjs:340` 조항).
6. **일일 손실 한도 −2% 바닥(R9)과의 관계:** 2종목 × 10% 가 동시에 손절(−4%)이면 계좌 −0.8% 라 정상 경로에서는 트립하지 않는다. 트립은 두 종목이 동시에 약 −10% 수준(혹은 다른 보유와 합산)일 때이고, 그때는 전량 청산 + 당일 신규 중단이 하루 보유보다 먼저 집행된다. 익일 시가 매도는 일일손실 판정과 별개로 첫 tick 에 나가므로 둘이 겹쳐도 `pendingOrder` 가드가 중복 주문을 막는다(§6.2).
7. 국면이 DOWNTREND 에서 풀린 뒤에도 보유분은 진입 당시 전략으로 관리된다(§5.2.1 · 현행) — 즉 익일 시가 청산은 국면과 무관하게 집행된다.

### 저장 경계

**R11 GUI 검증 (`strategyFile.ts::validateStrategy`).** `allowed_regimes` 에 `'DOWNTREND'` 가 있으면: 키가 `DOWNTREND_STRATEGY_KEY` 가 아니면 현행 거부 문구 그대로 · 이 키면 배열이 정확히 `['DOWNTREND']` 여야 하고 `max_positions` 는 1~2 정수(밖이면 거부 · ⛔ clamp 금지). 이 키에서 `DOWNTREND` 를 빼는 저장도 거부(`allowed_regimes` 빈 국면 = 죽은 행). 렌더러 선택지: 이 키 편집 시 DOWNTREND 고정 표시 · 다른 키는 현행대로 제외. 상수의 GUI 사본은 `strategyFile.ts` 1곳(`MAX_POSITION_SIZE_PCT` 와 같은 규약 · 엔진 import 불가 사유 주석).

**R12 DB (`0031`).** `alter table strategies drop constraint no_downtrend_strategy; add constraint no_downtrend_strategy check ('DOWNTREND' <> all(allowed_regimes) or (strategy_key = 'downtrend-rs-breakout' and allowed_regimes = array['DOWNTREND']))` · `schema_version` 31. 기존 행은 전부 첫 항을 만족하므로 `ADD CONSTRAINT` 검사 통과(`AC` 의 영구 정지 위험 없음 — 이 행은 아직 원격에 없다). `engine/mirror/map.mjs::strategyRows(strategies, schemaVersion)`: `schemaVersion < 31` 이면 `allowed_regimes` 에 DOWNTREND 가 든 행을 **행 단위 생략**(새 행이라 생략의 대가 = 웹에 그 전략이 안 보임뿐). ⚠️ **확인 필요(엔지니어 착수 실측):** 현행 strategies push 가 CHECK 위반(23514 · 4xx)을 만나면 드레인이 멈추는가 — 멈춘다면 이 가드가 `settings`·`positions` 0건 사태(`Z-8` 유형)를 막는 본체다. `planConfig`·`configHashes` 가 같은 투영을 쓰므로 호출부 2곳에 버전을 함께 넘긴다 — `planConfig` 는 버전 때문에 생략된 로컬 행을 동기화 대상 밖으로 뺀다(unsyncable·push 아님 · 로컬 보존). `engine/sync/base.mjs` 투영 버전은 **올리지 않는다**(기존 행 투영·해시 불변 — 올리면 전 설치의 기준이 무효가 되어 대기 편집이 첫 대면 충돌로 바뀐다 · §12.2-1). 행 필터 술어는 `0031` CHECK 와 같다(손편집 위반 행은 어느 버전에서도 생략).

**R13 표시·알림 문구.** 판정 원천은 문구 생성자가 아니라 **이미 있는 값**이다: 1단계 알림은 `screen` 출력(`reason` 유무)·2단계는 계획 후보 수 · 화면은 전략 맵의 이 키 `active` + 국면. 문안:
- 1단계(활성): `하락장 — 하락장 전용 전략(상대강도 돌파)만 최대 2종목 · 다른 전략 신규 진입 0.` / (비활성): 현행 문구 유지.
- GUI 확인 대화 C-3·운용 원칙 카드(2벌)·전략 탭 각주: *"하락장에서는 하락장 전용 전략 1개만 최대 2종목 진입합니다(그 전략을 끄면 신규 진입 0)"*. ⛔ 렌더러에 시각·달력 판정 복원 금지(`AH`) · `G-Z11 ⓓ` 의 `정원`·`국면 동시보유 상한` 용어 유지.
- 용어 사전(`shared/glossary.json`) `DOWNTREND` 항목 설명 1문장 갱신(`aka` 유지).

---

## 3. 불변식

- 손절이 익절보다 먼저(§6.1) · 손절선 하향 금지 · 이 전략의 시간 청산은 `maxHoldingDays: 1`(익일 시가 · 기존 `eodExit` 경로) — `STALE_POSITION` 은 백스톱으로 남는다.
- DOWNTREND 진입 가능 키는 정확히 1개 · 동시 보유 ≤ 2 · 노출 ≤ 20% · 코어 신규 0.
- 이 전략의 일일 손실 한도는 −2% 보다 느슨해질 수 없다.
- 이 전략이 꺼져 있으면 DOWNTREND 날 KIS·계획·데몬 동작이 **현행과 바이트 단위로 같다**(1단계 KIS 0 · 빈 계획 · 무경고).
- `regime.json.params.allowNewEntry` 는 DOWNTREND 에서 계속 `false`(국면 표 불변 · 예외는 전략 축).
- `apply-plan` 은 거부만 한다(clamp·자동 축소 금지 — 현금 비례 축소 `cashCheck` 는 기존 규약).

---

## 4. 토큰·비용 영향

- **LLM: +0회/일** (전부 룰).
- **KIS (⚠️ 제0원칙 대상 · Q7):** 이 전략이 활성인 DOWNTREND 거래일에 1단계 **약 +182건**(비-DOWNTREND 날과 같은 선발 경로 · 새 최댓값이 아니라 DOWNTREND 날의 0 이 평일 수준으로 돌아오는 것) + 재무 워밍 0~90 + 2단계 ≤22 + 장중 주문·체결 조회(최대 2종목). 지수 수익률은 +0. 비활성이면 +0.
- 인프라·과금 추가 없음 · Supabase 마이그레이션 1건(무료 범위).

---

## 5. 백테스트 가능성 (`L` 제약과의 관계)

- **불가능한 것:** 실제 운영 경로 재현 — 거래량 상위 풀은 과거 순위를 주지 않는다(`L`). 장중 체결(시가 확정 후 목표가 도달 시각·호가)도 일봉으로는 모른다.
- **가능한 것 (CN-0 · 분석 전용 · ⛔ `test-gate` 등록 금지 — `state/candles/` 는 환경 데이터):** `scripts/analysis/downtrend-rs-study.mjs` — KOSPI100 유니버스 D봉 251봉 × 지수 일봉 100봉(`market-indicators` 응답 형식으로 1회 저장) × 국면 이력(`premarket-stage1-<날짜>.json` 의 `regime`)으로 **DOWNTREND 날**마다 R2 부합 수·RS 상위 2종목·`high ≥ open + range×k` 진입 여부 · 진입일 봉 안에서 손절(−4)/1차 익절(+7) 도달(같은 봉에서 둘 다 닿으면 **손절 먼저** — 보수 가정) · 둘 다 아니면 **D+1 시가 청산**(Q4 하루 보유) · 갭하락으로 −4% 를 넘긴 청산 빈도를 따로 센다(R10-4 ㈀ 의 실측).
- **한계(인용 시 반드시 함께):** 생존 편향(현재 KOSPI100) · KOSDAQ·거래량 풀 부재 · DOWNTREND 표본 일수 적음(국면 이력 파일이 생긴 이후만) · 비용 미반영. ⛔ 결과를 성과 근거로 인용하지 마라 — **후보 공급량·발동 빈도 확인용**이다. 손절·익절 % 등 **모든 수치는 실측 근거 없음**이고 사용자 판정값이다.

---

## 6. 사용자 판정 — ✅ 전부 완료 (2026-10-20 · ⛔ 재추론 금지)

| Q | 질문 | 판정 | 근거·비고 |
|---|------|------|-----------|
| **Q1** | 운영 규칙 3 예외 | ✅ **승인** — *"규칙 3을 이 하락장 전용 전략만 예외로 열자."* | 범위는 §1 |
| **Q2** | 청산 % (전략 행 시딩값 · GUI 편집 가능) | ✅ **LW 값 그대로** — 손절 **−4** / 1차 **+7**(50%) / 2차 **+14** / 트레일링 **3** · 일일 손실 `max_daily_loss_pct` **−2.0**(R9 바닥과 같은 값) — *"너가 한 권장 LW식 값을 그대로 써볼까"* | `seed-strategies.mjs:106-119` `volatility-breakout-lw` 와 동일(일일 손실만 −2). **R:R 하한 확인:** `G-D22` 는 `tp1 ≥ |stop| × 1.5` → 7 ≥ 4 × 1.5 = 6 ✅ · `tp2 > 0` ✅. 하루 보유라 +14 는 거의 닿지 않는다(R10-4 ㈁). 실측 근거 없음 |
| **Q3** | 종목당 비중·전략 정원 | ✅ ★ **10% × 정원 2 = 최대 20%** | 노출 상한 상수 20 과 일치 · 1종목은 GUI 정원 1 |
| **Q4** | 시간 청산 | ✅ **래리 윌리엄스식 하루 보유 — `maxHoldingDays: 1`** — *"Q4에서 래리 윌리엄스식으로 하루만 보유하는것으로 해줘"* | 익일 시가 `eodExit NEXT_OPEN`(기존 LW 경로) · 장중 SL/TP 우선 · `STALE` 은 백스톱 · 대가 설명 R10-4 |
| **Q5** | 손절선 파생 | ✅ ★ 없음 · % 손절만 | |
| **Q6** | 돌파 계수 k | ✅ ★ `LW_K = 0.5` 재사용 | 사본 금지 |
| **Q7** | KIS 증가(**제0원칙**) | ✅ ★ **승인** — 이 전략이 활성인 DOWNTREND 거래일 1단계 약 **+182건**(+재무 워밍 0~90 · 2단계 ≤22) | 평일 수준 · 새 최댓값 아님 · 비활성이면 +0 |
| **Q8** | 켜고 끄는 자리 | ✅ ★ 전략 행 `active`·`allow_new_entry`(GUI 기존 토글) · `settings` 무변경 | |
| **Q9** | 배포 직후 기본 상태 | ✅ ★ **`active: false`** — GUI 에서 켜야 시작 | 시딩값 `active: false` · `ensureLocalSeed` 는 부재만 물질화하므로 사용자가 켠 값을 덮지 않는다 |
| **Q10** | CN-0 분석 | ✅ ★ 구현과 병행 · 착수 조건 아님 | 분석은 하루 보유 규칙(D+1 시가 청산)으로 잰다 |

"나머지는 권고대로" = Q3·Q5·Q6·Q7·Q8·Q9·Q10 ★.

---

## 7. CLAUDE.md 운영 규칙 3 개정 문안 (후보 · 실제 수정은 CN-1 구현 커밋에서)

현행:
> 3. **`DOWNTREND`에서 신규 진입 금지.** 어떤 에이전트도 이 규칙을 우회하지 않는다.

개정안:
> 3. **`DOWNTREND`에서 신규 진입 금지 — 예외는 하락장 전용 전략 `downtrend-rs-breakout` 하나뿐이다 (`CN` · 2026-10-20 사용자 승인).** 그 전략만 · 단기 매매 몫만 · 동시 보유 ≤ 2(`DOWNTREND_MAX_POSITIONS`) · 노출 ≤ 20%(`DOWNTREND_EXPOSURE_PCT`) · 일일 손실 한도 −2% 보다 느슨해질 수 없다. 다른 전략·월간 보유·사용자 정의 전략은 DOWNTREND 진입 금지 그대로이고, 어떤 에이전트도 이 규칙을 우회하거나 예외를 넓히지 않는다(넓히는 변경은 사용자 승인 사항).

헤더 재발 방지 조항 1줄(후보):
> - ⛔ **DOWNTREND 예외를 키 리터럴 밖으로 넓히지 마라 (`CN`)** — 판정 지점은 `resolveActiveStrategies` DOWNTREND 분기 · `screen-candidates` 조기 반환 · `build-plan` · `apply-plan` 4축 · `evaluateEntry` `entryStrategyKeys` · `strategyFile.ts`·`0031` CHECK 여섯이고 하나만 풀어도 이중 방어가 깨진다 · ⛔ `REGIME_PREFIX` 에 DOWNTREND 를 넣지 마라(`loadSettings` 승계 루프가 전 국면을 null 로 만든다) · ⛔ DOWNTREND 일일 한도 −2 바닥을 빼지 마라 · ⛔ 이 전략의 `maxHoldingDays: 1`(익일 시가 청산)을 빼거나 새 시장가 매도 경로로 바꾸지 마라 · ⛔ 당일 강제 청산을 붙이지 마라(2026-10-20 사용자 판정).

---

## 8. 배정 (작업 분해)

| 작업 | 내용 | 담당 |
|------|------|------|
| **CN-0** (선택 · 병행) | `scripts/analysis/downtrend-rs-study.mjs` · 결과 보고(§5 한계 동봉) | trading-engineer |
| **CN-1** 엔진·스크립트 | R1~R10 · R12 · 시딩 행(Q2·Q3·Q9 값) · 0031 · 게이트 G-CN1~12 · 기존 게이트 의도적 갱신(아래) · CLAUDE.md 규칙 3·헤더 조항 | trading-engineer |
| **CN-2** 표시 | R11(렌더러 부분) · R13 문구(GUI·웹 2벌 · 용어 사전) · `npm --prefix gui run build:renderer`·`build:main` · 웹 `npx tsc --noEmit` | dashboard-designer |
| **CN-3** 문서 | ARCHITECTURE §4.1 표·`:263` · §6.3 `:704` 드리프트 정정 · SystemDesign §726 · TradingStrategy #2·§3.4 · 에이전트 프롬프트 3종(비상용 · "현행 코드가 이긴다" 경고 유지) | trading-engineer (CN-1 커밋에 포함) |
| 구현 리뷰 | CN-1·CN-2 — 차단 항목은 커밋 게이트 | code-reviewer |
| 커밋·배포 | 사용자 요청 시 · **개발 리포·설치본 같은 날**(0031 · 미러 가드) | git-release-manager |

**의도적으로 바뀌는 기존 게이트(목록을 먼저 고치고 구현한다):** ④ `G-N5`(DOWNTREND → 빈 목록 · 무경고 — 이제 *"전략 비활성/부재일 때"* 로 조건부) · ⑤ `G-D22`(8행 시딩 정합 · DOWNTREND 미포함 → 9행 · 이 키만 예외) · `apply-plan` DOWNTREND 0건 단언 · `strategyFile.ts` DOWNTREND 거부 단언 · `test-supabase-mirror` DOWNTREND 무경고 단언 · `G-Z11 ⓓ` 문구 축(용어 유지 확인). ⚠️ 엔지니어는 `rg DOWNTREND scripts/test-*.mjs`(약 87건) 전수를 보고 **바뀌는 것·그대로인 것**을 리뷰 요청에 표로 첨부한다.

---

## 9. 게이트 계획 (값 단언 + 소스 grep 병행 · 역주입은 exit code 로만)

| ID | 성질 | 역주입 |
|----|------|--------|
| G-CN1 | `resolveActiveStrategies`: DOWNTREND + 키 활성 → list 1(이 키) · cap 2 · 노출 20 / 키 부재·`active:false`·`allowed_regimes` ≠ `['DOWNTREND']` → 빈 목록 **warnings 0** / 사용자 정의 키에 `allowed_regimes:['DOWNTREND']` → 빈 목록 | 분기 제거 → 빨강 |
| G-CN2 | `REGIME_PREFIX` 키 집합 = 3개(DOWNTREND 없음) · `loadSettings` 가 `downtrend_*` 부재 파일에서 non-null | DOWNTREND 추가 → 빨강 |
| G-CN3 | 규칙 `matchesCandidate`: 부호 경계(0 은 false) · 지표 하나 `null` → false · `MOMENTUM_INDICATORS` 미포함 · `triggerFrom` 이 `LW_K` 를 import(리터럴 0.5 grep 0) | |
| G-CN4 | `screen-candidates` DOWNTREND: 비활성이면 KIS mock 호출 0 · 출력 동일 JSON / 활성이면 락 획득 · `rs*` 필드 존재 · 지수 오늘 봉 제외(픽스처에 오늘 날짜 봉 → 결과 불변) | |
| G-CN5 | `build-plan` DOWNTREND: 후보 키 전부 이 키 · 코어 후보 0 · `coreScoring` 미기록 · `regimeMaxPositions` 2 · `maxPrice = ceilToTick(ref×1.01)` | 월간 트랙 진입 → 빨강 |
| G-CN6 | `apply-plan` DOWNTREND 4축 각각 위반 → exit 1(다른 키 · 코어 · 3건 · 노출 21) / 정상 2건 → exit 0 · `STOCK_ROOT` 임시 디렉터리 | |
| G-CN7 | `evaluateEntry`: `entryStrategyKeys` 밖 후보 → null · 비-DOWNTREND 반환 객체에 `entryStrategyKeys` 키 부재(grep + 값) | |
| G-CN8 | `resolveIntradayTrigger`: 이 키도 시가 기준 상향 · `maxPrice` 초과 skip · LW 계열 밖 전략 no-op 유지 | |
| G-CN9 | `computeDailyLossLimit`: DOWNTREND + 전략 `-5` → `-2` · UPTREND 무변경 | 바닥 제거 → 빨강 |
| G-CN10 | `validateStrategy`: 사용자 키 + DOWNTREND 거부 · 이 키 + `['DOWNTREND','UPTREND']` 거부 · 이 키 + `max_positions 3` 거부(clamp 없음) | |
| G-CN11 | `0031` 문자열 grep(키 한정 CHECK) · `strategyRows(…, 30)` 이 이 행 생략 · `(…, 31)` 포함 · 스텁이 CHECK 흉내(`Z-8` 교훈 — 반환값만 재지 않는다) | |
| G-CN12 | 하루 보유: `strategyRules['downtrend-rs-breakout'].maxHoldingDays === 1` · `rollover-lines` 가 진입일(`holdingDays 0`) 포지션에 `eodExit {reason:'MAX_HOLDING_DAYS', scheduledAt:'NEXT_OPEN'}` 예약 · 종가 ≤ 손절선이면 `STOP_BELOW_CLOSE` 가 우선 · `pendingOrder` 매수면 예약 0 · `evaluateEodExit` 가 시장가 전량 시그널(reason `EOD_LIQUIDATE`) · 새 `REASON` 0 | `maxHoldingDays` 를 `null` 로 → 빨강 |

---

## 10. 검증 방법

1. `node scripts/test-gate.mjs` 전부 ✅ + G-CN 역주입 각 1회(exit code).
2. **드라이런 실물(DOWNTREND 날 · 전략 `active:true`):** 08:00 1단계 stage1 파일에 후보·`rs20`/`rs60` · 1단계 알림 새 문구 · 09:03 계획 후보 ≤ 2 · 전부 이 키 · `node --env-file=.env engine/daemon.mjs --dry-run` 로그에 다른 전략 후보 진입 0 · 트리거 상향 로그 · `positions.dryrun.json` 에 `strategy_key` · 장후 `rollover-lines --dry-run` 이 그 포지션에 `MAX_HOLDING_DAYS` 익일 시가 예약을 심음 · 다음 거래일 첫 REGULAR tick 에 시장가 전량 매도 로그.
3. **비활성 회귀:** `active:false` 인 DOWNTREND 날 1단계 KIS 0 · 빈 계획 · 텔레그램 현행 문구 — 현행과 동일.
4. 비-DOWNTREND 날 계획·데몬 로그가 배포 전과 같은 형태(`entryStrategyKeys` 없음).
5. GUI: 전략 탭에서 이 키 켜기/끄기 · 다른 키에 DOWNTREND 넣기 거부 문구 · 웹 운용 원칙 카드 문구.
6. 원격: 스키마 v31 적용 후 `strategies` 에 이 행 · v30 원격에서 드레인 정상(`settings`·`positions` 반영 지속).
7. 실물 확인 항목은 백로그 🔬 대장에 `CN` 행으로 넘긴다(첫 DOWNTREND + 활성일).

---

## 12. 구현 기록 — CN-1 (2026-10-20 · trading-engineer · 리뷰 대기 · 커밋 전)

**범위:** R1~R10 · R12 · 시딩 행 · `0031` · G-CN1~12 · 의도적 게이트 갱신 · CLAUDE.md 규칙 3·헤더 조항 · R11 은 **main 저장 경계만**(렌더러·R13 표시 문구는 CN-2) · 1단계 텔레그램 문구(R13 첫 항목)는 `premarket.mjs` 소관이라 여기서 했다. CN-3(문서·프롬프트)은 리뷰 1회차 뒤 반영했다(§12.2b).

### 12.1 미러 실측 (R12 "확인 필요")
- **결론: 멈춘다.** `engine/mirror/index.mjs::drainOnce` 의 strategies 슬롯은 `upsert` 예외를 삼키지 않는다(settings 의 `pushSettings` 만 4xx 를 삼킨다) → `run()` 이 `failStreak` 만 올리고 슬롯을 비우지 않아 **매 주기 strategies 에서 멈추고** 그 아래 settings·positions·trades 가 0건 · 하트비트는 앞서 나가 웹·감시자는 초록(`Z-8` 유형).
- **재현:** `test-supabase-mirror` 스텁이 0006/0031 CHECK 를 흉내낸다. 가드(`strategyRows` 의 v31 미만 행 생략)를 역주입으로 지우면 v30 DB 에서 positions POST 0건 · `failStreak` 6 (6초) — 가드가 본체다.
- 그래서 `strategyRows(strategies, schemaVersion = 0)` — **버전 부재 = 생략**(모르면 드레인을 멈출 수 있는 행을 보내지 않는다).

### 12.2 스펙과 다른 점
1. **`PROJECTION_VERSION` 을 올리지 않았다**(R12 원문 · 리뷰 후 R12 를 구현과 맞게 정정). 기존 행의 투영·해시는 바이트 단위로 같고(DOWNTREND 행만 버전에 따라 생략), 올리면 전 설치의 동기화 기준이 무효가 되어 **대기 중인 편집이 전부 첫 대면 충돌**로 바뀐다(부팅 push 차단 + 텔레그램). 대신 `planConfig` 가 **버전 때문에 생략된 로컬 행을 동기화 대상 밖으로** 뺀다(unsyncable 로 세면 v30 원격에서 settings·strategies 묶음 전체가 막힌다 · push 도 안 한다 · 로컬 보존). v31 이 되면 로컬 전용 키 → `push`(기준 무관). G-CN11 이 둘 다 잰다.
2. **`validateMapping` 은 고치지 않았다.** 스펙 §1-2 는 *"기존 validateMapping·resolveActiveStrategies 의 국면 허용 검사가 막는다"* 고 적었지만 `validateMapping` 에는 국면 허용 검사가 **없다**(존재·코어·중복만). 이 키를 UPTREND 배열에 넣는 저장은 통과하고, 매매 경로는 `resolveActiveStrategies` 가 *"국면 미허용"* 경고와 함께 제외한다(G-CN1 끝 단언) · 렌더러 picker 는 `allowed_regimes.includes(regime)` 로 애초에 보여 주지 않는다. 저장 시점 차단이 필요하면 CN-2 범위로 판단한다.
3. **R4 판정은 R1 목록 그대로**(`active`·`allowed_regimes`). `allow_new_entry:false` 인 활성 행이면 1단계는 돌고(KIS ≈+182) 2단계 `strategyEligible` 이 후보 0 으로 접는다 — Q7 의 *"이 전략이 활성인 날"* 범위 안이다.
4. **rs 계산 위치.** `computeIndicators` 는 `ret20`·`ret60` 과 `rs20:null`·`rs60:null`(키만 · G-D60 키 집합)을 싣고, 지수 대비 차이는 `applyRelativeStrength` 가 **두 풀 합집합에 1회** 채운다(R3-5 · 경로별 사본 0). 지수 수익률 판독은 `loadIndexReturns(--indicators)` · 비유한·부재 → `null`.
5. **`market-indicators.mjs` 에 CLI 진입점 가드**를 더했다(게이트가 `indexReturns` 를 import 할 때 KIS 를 부르지 않게). CLI 동작은 같다(exit code 규약 75/1 유지 · G-BH2 초록).
6. **1단계 문구의 "2종목"** 은 리터럴이 아니라 `DOWNTREND_MAX_POSITIONS` 를 받아 쓴다.
7. **positions FK 도 같은 가드를 받았다(스펙에 없음).** `positions.strategy_key` 는 0006 `positions_strategy_key_fk` 라, 원격 v31 미만(=`0031` 적용 실패)에서 이 전략 포지션이 생기면 23503 으로 positions upsert 가 던져 **같은 드레인 정지**가 난다. `positionRows` 가 그 경우에만 `strategy_key: null`(FK nullable · 원본은 `doc` 에 남는다 · `map.mjs` 는 키를 `state.mjs` 에서 import). watchlist 는 FK 가 없다(0020). G-CN11 이 잰다.
8. **`intradayTrigger.mjs`** 는 `new Set` 대신 `Object.freeze([...])` + `includes`(G-D31b 무상태 게이트가 `new Set` 을 금지) · 키는 `state.mjs` 에서 import(사본 0).

### 12.2b 리뷰 1회차 반영 (2026-10-20)
- **차단 `money:` 해소** — R9 바닥 비교를 `isSaneLossPct`(risk.mjs export 재사용) 안으로. 범위 밖(−0.3·−0.1·−30·비수치)은 바닥 −2 로 접는다(옛 식은 −0.3 을 그대로 넘겨 env −5 로 풀렸다). G-CN9 값 단언 추가 · 옛 식 역주입 → 빨강.
- 권고 ① `strategyRows` 술어를 `0031` CHECK 와 동일하게(v31 이상 · 이 키 · 정확히 `['DOWNTREND']` 만 · 손편집 위반 행은 어느 버전에서도 생략) · G-CN11 단언 · 옛 술어 역주입 → 빨강.
- 권고 ② CLAUDE.md CN 조항에 상수 상한(Q8)·`isSaneLossPct` 순서 추가 · ③ CN-3 문서(ARCHITECTURE §4.1·§6.3 드리프트 정정 · SystemDesign §726 · TradingStrategy #2·§3.4 · 에이전트 3종) · ④ R12 문장을 구현과 맞게 정정.

### 12.3 의도적으로 바뀐 기존 게이트
| 게이트 | 변경 |
|--------|------|
| G-N5 | *"DOWNTREND → 빈 목록·무경고"* 를 *"하락장 전용 전략 부재·비활성일 때"* 로 조건부 + 비활성 행 단언 추가 |
| G-D60 · G-D25 | 전략 수 8 → 9 · G-D25 는 `LW_TRIGGER_KEYS` 를 건너뛴다(G-CN8 이 잰다) |
| G-D62 | `gInd` 가 실운영 경로(`computeIndicators → applyRelativeStrength` · 지수 0%)를 지난다 · 통과/실패 픽스처에 이 키 추가 |
| G-W5 · G-CL6 · G-AH8 | `main` 배선 문자열(조기 반환 조건 · `assembleCandidates(..., indexReturns)`) 갱신 |
| G-BY3 | `currentRegimeParams` return 2 → 3(하락장 예외 · 코어 0 명시 단언 추가) |
| `test-supabase-mirror` | strategies POST 에 0006/0031 CHECK 스텁 + CN 절 12건 |
| 그대로인 것 | G-D22(8행 · 0018 · DOWNTREND 0 — 이 키는 마이그레이션 시딩이 없다 · 시딩 값·유일성은 G-CN3) · G-N23(기존 키 + DOWNTREND 거부) · G-AG8(비활성 = 시드 상태라 현행 그대로 통과) · `test-supabase-mirror` 의 0006 CHECK 단언 · `test-operating-rules`·`test-glossary`(CN-2) · `rg DOWNTREND` 총 97건(gate 78 · mirror 8 · rules 9 · glossary 2) 중 위 표 외는 무변경 |

### 12.4 검증
- `node scripts/test-gate.mjs` — **1007건 통과 · 실패 1건(O-3 기존 FAIL 뿐)** · `test-supabase-mirror` 593/0 · `test-operating-rules`·`test-env-config`·`test-glossary`·`test-eodexit-settle`·`test-account-lock`·`test-cashfield`·`test-sell-message` 통과 · `test-command-queue` 44/4(배포 전과 같은 기존 4건) · `npm --prefix gui run build:main`·`build:renderer`(renderer tsc 포함) 통과.
- G-CN 역주입 17종(exit code) 전부 빨강: positionRows 가드 · P1 분기 · REGIME_PREFIX+DOWNTREND · 모멘텀 조건 · P2 조기 반환 · 지수 오늘 봉 · P3 월간 우회 · P4 키 축 · P4 노출 축 · P4 블록 · P5 화이트리스트 · LW 계열 제외 · R9 바닥 · R12 미러 가드 · planConfig 생략 스킵 · `maxHoldingDays: null` · `strategyFile.ts` 키 한정(빌드 후). 전부 원복.
- ⚠️ G-CN6 의 *코어*·*3건* 축은 기존 검사(코어 상한·`coreScoring`·국면 후보 수·예산 합계)도 함께 잡아 **단독 역주입으로는 격리되지 않는다**(이중 방어). 키·노출 축은 격리해 쟀다.
- 드라이런 실물(§10-2)은 KIS·장중이 필요해 이번에 못 했다 — 오프라인 대역: G-CN4(1단계 · 스텁 KIS) · G-CN5(2단계 build-plan · 스텁 KIS · 임시 STOCK_ROOT) · G-CN6(apply-plan) · G-CN12(`rollover-lines --dry-run --preview`). 실물 확인은 백로그 🔬 대장(첫 DOWNTREND + 활성일).

---

> **면책:** 이 문서는 모의투자 자동매매 시스템의 설계 스펙이며 투자 자문이 아니다. 하락장 역추세성 매수는 손실 위험이 크고, 모든 수치(손절·익절·비중·k)는 실측 근거가 없는 사용자 판정값이다. 모의투자 성과는 실거래 성과를 보장하지 않는다.

---

## 13. 구현 기록 — CN-2 (2026-10-20 · dashboard-designer · 리뷰 대기 · 커밋 전)

**범위:** R11 렌더러 부분 · R13 화면 문구(웹·GUI 동형) · 용어 사전. 새 의존성 0 · CSS 변경 0(기존 `.plain`·`.code`·`badgeCore` 재사용).

- **판정 원천 = 이미 받는 전략 행**(`allowed_regimes` 에 DOWNTREND 가 든 행 · `active`). 시각·달력·국면 재판정 0(`AH`) · **렌더러에 전략 키 리터럴 0**(저장 경계가 DOWNTREND 를 이 키 하나에만 허용하므로 행 판별에 키가 필요 없다 · G-CN13 이 잰다) · 옛 단수 키 읽기 0(`Z-1`).
- **순수 함수 2벌**(`frontend/src/lib/operatingRules.ts` · `gui/renderer/src/shared/lib/operatingRules.ts`): `body: {kind:'no-entry', exception}` · `downtrendExceptionOf` · 표시용 상수 `DOWNTREND_EXCEPTION_MAX_POSITIONS`(2)·`_EXPOSURE_PCT`(20)(엔진 사본 · G-CN13 이 값 일치). 꺼진 행은 `isDisabled` 로 비활성 배지(없음과 꺼짐을 가른다).
- **운용 원칙 카드 2벌**: 활성이면 예외 문구(*"하락장에서는 하락장 전용 전략 1개만 최대 2종목 진입합니다(그 전략을 끄면 신규 진입 0)"* + 노출 20%·하루 보유·일일손실 −2%) + 전략 파라미터(기존 `전략 정원` 라벨 1벌을 `StrategyParams` 로 재사용 → G-Z11 ⓓ 5축 불변) / 꺼짐 = 현행 문구 + *"하락장 전용 전략이 꺼져 있습니다"* / 행 없음 = 현행 문구 + *"하락장 전용 전략 상태를 확인할 수 없습니다(GUI 전략 관리 탭에서 확인)"*(2026-10-20 리뷰 판정으로 정정 — 원격 행 없음은 대개 0031 미적용·미푸시 = **모름**이지 "없음" 이 아니다 · 켜짐·꺼짐·모름 3상태).
- **GUI 제어 탭 확인 대화(C-3)** `DaemonControl.tsx` — 로컬 전략 파일의 켜짐(`App.tsx` → prop `downtrendStrategyOn`: true·false·null=모름) 3분기. "후보 0건" 단정은 꺼짐·모름에만 남는다.
- **전략 탭** `StrategiesView.tsx` — DOWNTREND 전용 행: `하락장 전용` 배지 · 편집창 허용 국면 **`DOWNTREND (고정)` 표시(체크박스 없음)** · 정원 힌트 `1~2` · 각주 문구 갱신 · 활성 토글은 기존 `활성(active)` 체크박스(저장 경계 = CN-1). 다른 행은 현행(DOWNTREND 선택 불가 · 문구만 정정).
- **용어 사전** `shared/glossary.json` `downtrend` short·body·`gate` 본문 갱신(`aka` 유지). 웹 `RegimeBadge` 주석 1줄.

### 13.1 스펙과 다른 점 · 확인
1. **§12.2-2(validateMapping 이 이 키를 UPTREND 배열에 넣는 저장을 통과)** — 렌더러 picker 는 `allowed_regimes.includes(국면)` 으로 거르고 이 행의 허용 국면은 `['DOWNTREND']` 고정이며 `REGIMES` 는 3국면뿐이라 **절대 제시되지 않는다**(G-CN13 이 `REGIMES` 3개를 잰다). 따라서 UI 로는 도달 불가 → 숨기는 추가 코드 없음 · 저장 경계 차단은 **하지 않았다**(손편집 파일 경로만 남고, 매매는 `resolveActiveStrategies` 가 경고와 함께 제외). 차단이 필요하면 엔진(`validateMapping`) 소관.
2. 스펙 R13 의 *"GUI 확인 대화 C-3"* 는 main(`premarket.ts`)이 아니라 렌더러 `DaemonControl` 의 문구다 — main 은 주석 1줄만 갱신.
3. 웹에는 C-3 확인 대화·전략 편집이 없어(읽기 전용) 웹 쪽 변경은 운용 원칙 카드·순수 함수·주석뿐이다(GUI ⊇ 웹 유지).
4. 하락장 행의 `isActive`("지금 사용 중")는 켜지 않았다 — 하트비트 `active_strategy_key` 가 DOWNTREND 날 무엇을 싣는지 미측정(백로그 🔬 `CN` ⑥ 실물 확인에 합친다).

### 13.2 검증
`node scripts/test-gate.mjs` 1008건 통과 · 실패 1건(O-3 기존) · `test-operating-rules` 29/29(A2b 신규 · 웹↔GUI deepEqual) · `test-glossary` 통과 · `build:renderer`·`build:main` 통과 · 웹 `tsc --noEmit` · GUI renderer tsc 통과. **G-CN13 신규**(소스 grep + 값 단언) · 역주입 5종(`ex?.active` 제거 · 웹 상수 2→3 · C-3 분기 · glossary 문구 · 전략 탭 옛 단정) 전부 exit 1 → 원복 후 통과.

### 13.3 리뷰 반영 (2026-10-20)
- **차단 bug** — 용어 사전 `downtrend` 의 *"15:20 전량 청산"*(코드에 없는 드리프트 · 당일 강제 청산 금지 판정)을 *"시간 청산은 하락장 전용 전략의 익일 시가 청산(하루 보유)뿐 · 당일 강제 청산 없음"* 으로 교체. G-CN13 에 `15:20|전량 청산한다` 0건 단언.
- **차단 후보** — 카드 2벌의 행 없음 = 모름 문구(위 §13 정정). 
- 권고 ① `App.tsx` 4상태(`on`·`off`·`none`·`null`) · 판정 `active !== false`(엔진과 동일) · C-3 `none` = "하락장 전용 전략 없음" ② 키 리터럴 0 단언을 추적 `.ts/.tsx` 전체로 ③ 표시 상수(정원 2·노출 20%·일일손실 −2%)를 `operatingRules.ts` 상수 import 로(StrategiesView·카드) · 용어 사전은 게이트가 엔진 상수와 동기 잠금(`paramsFor('DOWNTREND')` 포함) ④ C-3 분기 3종 + 모름 문구 값 단언. 역주입 5종 exit 1 → 원복.

---

## 14. 후속 — CN-4 하락장 매핑

분량 때문에 별도 파일: [`WORK-2026-10-20-cn4-downtrend-mapping.md`](WORK-2026-10-20-cn4-downtrend-mapping.md). 이 스펙에 닿는 변경만 요약한다(⛔ Q1~Q10 판정은 그대로):
- **R1-1 ⓑ·R1-3·Q8 의 "켜고 끄는 자리 = 전략 행 `active`"** → `settings.downtrend_strategy_keys`(하락장 매핑 · 허용 목록 `DOWNTREND_ELIGIBLE_KEYS` ∩ 매핑). `active` 는 매핑의 거울이 되고 엔진은 둘의 AND 로 판정한다. 상한·노출은 계속 상수(`settings.downtrend_max_positions`·`_exposure_pct` 는 만들지 않는다).
- §1 판정 지점 P1~P6 이 "키 리터럴 1개" → "허용 목록 ∩ 매핑" 으로 바뀐다(CN-4 §1 표). `0031` CHECK 는 무변경 · 새 마이그레이션 `0032`(settings 컬럼 1개).
- 이행은 배포된 이 스펙의 켜짐/꺼짐(`active`)을 그대로 매핑으로 옮긴다(CN-4 §4.1).

## 실측 기록 — 2026-10-26 (§10 ⑤)

- ✅ **⑤ 익일 시가 청산 실물 통과 (mini_pc 데몬 로그·`trades.jsonl`):** 10-23 진입 `028050` 16주 @59,300 → 10-23 장후 `MAX_HOLDING_DAYS`·`NEXT_OPEN` 예약 → **10-26 09:00:07 첫 REGULAR tick 에 16주 시장가 매도**(`reason EOD_LIQUIDATE` · 텔레그램 라벨 *"보유 상한 도달 청산"* · 새 매도 경로 0) → 09:01:11 `FILL_CONFIRMED` 16주 @59,400 · 실현 +1,600원(`confirmedBy ccld-summary`). ⚠️ 매도 텔레그램의 체결가·손익(59,800원 · +8,000원)은 주문 시점 시세 추정이고 실체결은 59,400원 · +1,600원이다(시장가 매도 알림은 주문 시점에 나간다 — 기존 동작 · 별건).
- ⏳ ④ 트리거 상향 로그 · ⑥ `active:false` DOWNTREND 날 미관측.

## 실측 기록 — 2026-10-28 (§10 ④)

- ✅ **④ 트리거 상향 로그 → 대상 소멸(`CU` · 사용자 판정 2026-10-28).** `CU` 이후 2단계 계획의 LW 계열 기준가가 `ceilToTick(당일 시가 + 전일 레인지×0.5)` 라, 데몬의 장중 재판정(`resolveIntradayTrigger`)이 같은 시가에서 같은 값을 낸다 → `engine/daemon.mjs` 의 *"장중 트리거 상향"* 줄(`cc !== c` 일 때만)은 구조적으로 나오지 않는다(`CT` 실물이 `CU` 로 닫힌 것과 같은 이유). 10-28 하락장 진입일 관측: `000100` 계획 trigger 81,200 그대로 진입(09:03·09:17 주문 미체결 0주 확정 → 09:32 재주문 → 09:34 12주 @81,200 체결) · 데몬 로그 "트리거"·"상향" 0건 · `INTRADAY_TRIGGER_SKIP` 0 · *maxPrice 초과* 0.
- ⏳ 남은 것: ⑥ `active:false` DOWNTREND 날 현행과 동일.
- ✅ **⑥ `active:false` DOWNTREND 날 → 발생 시 확인 (사용자 판정 2026-10-28).** 일부러 끄지 않는다 — 끄면 그날 1단계 후보 0 이라 `M` M1-S 섀도 관측이 멈추고 이 전략 표본도 끊긴다. 회귀 로직은 게이트(`G-N5` 비활성·부재 → 빈 목록·무경고)가 덮는다. 사용자가 실제로 매핑에서 뺀 하락장 날이 오면 1단계 KIS 0 · 빈 계획 · 현행 문구를 본다(백로그 대장 ⑤). → **CN 종결·아카이브.**
