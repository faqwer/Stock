# 스펙: 후보 DC — 종목별 과거 재생 (청산선 적중 통계 · **섀도 · 계획 무반영**)

> 상태: ⏸ **보류 · 아카이브 2026-10-29(사용자 판정 Q0 = A)** · 구현 0줄 — 사유: ① 재생 가능 전략이 평균회귀 2종뿐(추세추종 6전략 `ret250` 0일 · 하락장 전략 지수 봉 부재 · UPTREND·DOWNTREND 날 전원 "재생 안 됨") ② 표본이 작다(재생 창 bollinger 약 230일 · rsi2 약 50일 · `N_MIN` 미달 빈발) ③ 결과를 쓰는 곳이 없다(섀도 · 자동 계획 · 손절 경보와 같은 채널에 소음만 더한다) ④ 일봉 근사(같은 봉 양쪽 닿음 = 손절)가 작은 표본을 한쪽으로 기울인다. ⛔ 같은 아이디어를 다시 꺼내면 §0·§1 실측부터 읽는다 — 살리는 길(DC-2 이력 누적 + KIS 백필)은 제0원칙 대상이고 ③④ 는 그대로 남는다. 아래 본문은 판정 대기 당시 원문이다.
> (원 상태: 📝 1회차 작성 2026-10-29 — 사용자 판정 대기(Q0~Q6))
> 등록: 2026-10-29(백로그 "후보 DC·DD" 절 · 외부 참고 `day-trader-skill` Time Machine) → **2026-10-29 사용자 착수 지시**
> 근거: [백로그 후보 DC·DD 절](../WORK-NEXT-backlog.md) · [M 스펙](../WORK-2026-10-19-m-llm-exclusion.md) R7-S(섀도 줄 자리 규약) · [K 스펙](../WORK-2026-10-29-k-dart-disclosure-exclusion.md) R5(2단계 알림 줄 배선) · `scripts/analysis/entry-fill-study.mjs`(같은 재생 방식의 선례 · 한계 ②③)
> 크기: **S**(Q0-B 기준 · Q0-C 는 DC-2 가 별도 S~M) · 리스크 축: **없음** — 계획·주문·손절·데몬 무접촉 · 2단계 알림 1건에 줄을 더할 뿐
> 토큰: **LLM +0회/일 · KIS +0회/일 · 텔레그램 +0건/일**(기존 2단계 완료 알림 1건에 실린다) · 제0원칙 무관(Q0-C 의 1회 백필만 승인 대상)
> 면책: 재생 결과는 일봉 근사이며 과거 성과가 미래를 보장하지 않는다. 모의투자 성과는 실거래를 보장하지 않으며 투자 자문이 아니다. ⛔ **결과를 전략의 절대 성과로 인용하지 마라**(§6 한계 · ⑤ §8.4 와 같은 표본 한계).

---

## §0 요약 — 먼저 읽는다

**실측 결과 원안의 핵심 전제 하나가 반박됐다(§1 P5).** 캐시 D봉은 **251봉 고정 롤링 창**이라, 추세추종 6전략의 공통 모멘텀 조건(`ret250` = 251봉 필요)은 **과거 어느 날에도 성립할 수 없다** — 지표가 서는 날은 "오늘" 뿐이고 오늘은 결과 봉이 없다. 하락장 전략(`downtrend-rs-breakout`)은 지수 이력이 저장되지 않아 `rs20·rs60` 을 과거에 만들 수 없다.

| 전략 | 과거 재생 | 지표가 서는 과거일 (251봉 기준) | 출하 기본 매핑 |
|------|-----------|-------------------------------|----------------|
| `bollinger-lower-reversion` | ✅ | 약 230일 (`bbLower` 20봉) | SIDEWAYS |
| `rsi2-pullback` | ✅ | 약 50일 (`sma200` 200봉) | SIDEWAYS · CORRECTION |
| `turtle-20d-breakout` · `volatility-breakout-lw` · `golden-cross-align` · `bollinger-squeeze-breakout` · `macd-cross` · `chaikin-ad-line` | ⛔ **0일** | `ret250` 이 251봉을 요구 | UPTREND 3종 |
| `downtrend-rs-breakout` | ⛔ **0일** | 지수 수익률 이력 없음(`market-indicators` 가 지수 봉을 저장하지 않는다) | DOWNTREND(매핑 시) |
| `core-monthly-factor` · 사용자 정의 | 대상 아님 | 규칙 없음(`matchesCandidate` fail-open → 매일 "발동") | — |

→ **출하 기본 매핑에서 DC 가 값을 내는 날은 SIDEWAYS·CORRECTION 뿐**이다. UPTREND·DOWNTREND 날은 전 후보가 "재생 안 됨" 이다. 이 사실 때문에 착수 범위를 사용자가 고른다(**Q0**).

---

## §1 전제 실측 (2026-10-29 · 코드 대조)

> 클라우드 세션에는 `state/` 가 없다(gitignore) — 아래는 **코드·주석 실측**이다. 실데이터 확인은 §9 S-1~S-3(사용자 PC).

| # | 전제 (백로그·지시) | 실측 | 판정 |
|---|-------------------|------|------|
| P1 | 2단계 경로 | `scripts/premarket.mjs::runStage2` — `build-plan`(stdout 캡처 → `lineFromStdout` 공시 줄) → `apply-plan` → `plan-<오늘>.json` 판독(`:778`) → `stage2DoneLines(...)` → `notify` 1건(`:798`) → `emitResult`. 섀도 줄은 `readShadowEnrich`→`shadowLine`(`:796`) · 둘 다 던지지 않는다 | ✅ 삽입점 = 계획 판독 뒤 · `notify` 앞 |
| P2 | 알림 줄 자리 | `stage2DoneLines` `:221` — `sh = [shadow, disclosure]` 를 `next` 바로 뒤에 펼친다 · `null` 이면 옛 출력과 바이트 동일(`G-Y7b ⓐ`) · ⛔ 자르지 않는다(4096 은 `sendText` 소유 · `AK`: 앞을 남기고 `…(N자 잘림)`) | ✅ 새 인자 1개로 같은 규약 · ⚠️ 경고 분기에서는 자리를 바꾼다(§4 R6-2) |
| P3 | 전략 판정을 과거 날짜에 재적용 가능한가 | `engine/strategyRules.mjs::matchesCandidate(candidate, key)` 는 **`candidate.indicators` 만** 읽는 순수 함수 · 지표는 `scripts/screen-candidates.mjs::computeIndicators(candles, asOf)`(export 됨 · 순수 · **"마지막 원소 = t-1, 자르는 주체는 소비자"**) · 선례 `entry-fill-study.mjs:159-163` 이 `bars.slice(0, t)` 로 같은 일을 한다 | ✅ 사본 없이 재사용 가능 |
| P4 | 지표 창 길이 | 실운영 1단계는 정확히 `PERIOD_PLAN.D.want`(251)봉을 넣는다(`readCachePool` `D.slice(-251)` · `fetchSeries` want 251). EMA 계열(`macd`·`chaikinOsc`)은 **입력 길이에 따라 값이 달라진다** | ✅ 재생도 **t-1 에서 끝나는 최대 251봉 창**을 넣어야 실운영과 같은 값이 된다(R2-2) |
| P5 | "KOSPI100 251봉이면 과거 재생이 된다" | `fetch-candles.mjs` — 장후 경로 `mergeSeries(…, PERIOD_PLAN[period].want)`(`:363`) · 유니버스 패스 `want = max(기존, 251)`(`:501`) · 1단계 `cacheDailyCandles` 같은 max(`:268`) → 기존이 251 이면 **영원히 251 롤링**. `periodReturn(closes, 250)` 은 251봉 필요(`:55-58`) → 판정일 t 의 입력 `bars[0..t-1]` 이 251봉이 되려면 t = 251 = 배열 밖 | ⛔ **반박** — 추세추종 6전략 재생 0일(§0 표). 선례 `entry-fill-study` 도 *"한계 ② §7.9 공통 모멘텀 6조건 미적용"* 으로 같은 벽을 만났다 |
| P6 | 하락장 전략 | `rs20`·`rs60` 은 `computeIndicators` 가 `null` 로 두고 `applyRelativeStrength` 가 **그날 `market-indicators` 출력**(지수 ret20·ret60 1점)으로만 채운다 · 지수 봉은 파일에 남지 않는다 | ⛔ 재생 불가 |
| P7 | 손절·익절 필드 형태 | 계획 후보 `stopLoss: {price, pct}` · `takeProfit: [{seq:1, price, pct}, {seq:2, …}]` · `trailingStop: {activateAtPct, trailPct}`. `pct` 는 기준가 `ref`(= `entry.splits[0].price`) 대비 %. 청산선 파생(§6.3 · `applyDerivedLines`)이 채택되면 **가격과 `pct` 를 함께 고친다**(`build-plan.mjs:536-543` · 소수 2자리) → `pct` 가 곧 "계획의 최종 폭" | ✅ `pct` 를 쓴다(Q4) |
| P8 | 기준가 `ref` | `build-plan.mjs::resolveEntryRef(key, ind, quotePrice, market, open)` — `BREAKOUT` = `ceilToTick(triggerFrom(ind, open))` (LW·하락장 = 당일 시가 + 전일 레인지×0.5 · `CU`) · `LIMIT_ON_DIP`·규칙 없음 = `quotePrice`(2단계 09:03 라이브 시세) | ✅ 재사용 · LIMIT_ON_DIP 과거 대응값은 Q3 |
| P9 | 진입 체결 | `risk.mjs:361-389` — 창 `[minPrice, maxPrice]` 안에서 `LIMIT_ON_DIP`: `price ≤ splits[0].price` · `BREAKOUT`: `price ≥ triggerPrice` → **지정가 = `splits[0].price`(= ref)** 로 낸다. 돌파 지정가는 ref 에서만 체결된다(시세가 ref 위에 있으면 대기) | ✅ R3 체결 규칙 |
| P10 | 보유 상한 | `rollover-lines.mjs:350-375` — ① 종가 ≤ 손절 → 익일 시가(`STOP_BELOW_CLOSE`) ② **증가 전** `holdingDays > 5 && 수익 < +2%` → 익일 시가(`STALE_POSITION`) ③ `maxHoldingDays`(LW·하락장 = 1) **증가 후** `≥ M` → 익일 시가(`MAX_HOLDING_DAYS`) · 코어 제외. 진입 시 `holdingDays: 0`(`daemon.mjs:1040`) | ✅ R4 가 그대로 옮긴다(Q6) · `eodExit: NEXT_OPEN` = "그 다음 봉 시가에 나간다" |
| P11 | 캔들 파일 | `state/candles/<ticker>.json` = `{ ticker, name, updatedAt, periods: { D:[{date:'YYYYMMDD', open, high, low, close, volume}], W, M } }` · **오름차순** · 경로는 `fetch-candles.mjs::candleFilePath` | ✅ |
| P12 | 4096자 | `sendText` 소유 — 넘으면 **앞을 남기고** 잘린다 → 뒤에 붙은 줄이 먼저 잘린다 | ✅ R6-2 가 경고 본문을 DC 줄보다 앞에 둔다 |

---

## §2 범위 · 비범위

**범위 (DC-1)**
- 2단계 계획의 **단기 매매(`capitalBucket !== 'core'`) 후보마다** 그 종목 캐시 D봉으로 재생해 *익절 먼저 / 손절 먼저 / 시간 청산* 을 센다.
- 결과는 **2단계 완료 텔레그램 1건 안의 줄**로만 나간다. 파일·DB·화면 산출물 0.
- 수동 확인용 CLI 1개(`--date`) — 사용자 PC 실측(§9)에 필요하다.

**비범위 (⛔ 이 스펙에서 만들지 마라)**
- 계획·`apply-plan`·`engine/`·데몬·GUI·웹이 결과를 읽는 경로. 판정에 쓰는 것은 **별도 스펙 + 사용자 승인**.
- 1단계 선발·국면·전략 국면 허용·정원·예산·현금·공시 배제의 재생 — DC 는 "**이 종목에서 이 전략의 진입 규칙이 섰던 날**" 만 본다(§6 한계 ②).
- 트레일링·2차 익절·분할 매도·rollover 의 손절선 상향 재배치 — 1차 익절 vs 손절 **선착** 만 센다(§6 한계 ③).
- 몬테카를로·분봉 재표집 — 분봉 원천 0 · 받으면 KIS 호출 증가(제0원칙).
- 캐시 길이 변경·이력 백필 — Q0-C 를 고르면 **DC-2 별도 스펙**(§8).
- 수익률·기대손익 수치 — 개수만 센다(평균 수익률을 싣는 순간 "성과" 로 인용된다).

---

## §3 규칙 — 재생 대상 판정 (후보 1건)

**R1 분류** — 위에서부터 첫 일치 하나. 결과 `kind` 는 줄 형식(R6)을 정한다.

| 순 | 조건 | `kind` | 줄 |
|----|------|--------|----|
| 1 | `capitalBucket === 'core'` | `core` | **줄 없음** |
| 2 | `strategyRules[strategyKey]` 가 없다 | `no-rule` | 묶음 줄 `규칙 없음` |
| 3 | `ticker` 가 `/^[0-9A-Z]{6}$/` 아님 | `bad` | 묶음 줄 `이력 판독 실패` (⛔ 파일 경로로 쓰지 않는다) |
| 4 | 계획 값 판독 실패 — `stopLoss.pct`·`takeProfit[0].pct`·`takeProfit[1].pct`·`trailingStop.trailPct` 중 하나라도 유한 수치 아님, 또는 `market` 문자열 아님 | `bad` | 묶음 줄 `이력 판독 실패` |
| 5 | 캔들 파일 없음(`existsSync` false) | `absent` | 묶음 줄 `이력 없음` |
| 6 | 판독·파싱 실패 · `periods.D` 비배열 · 봉 검증(R2-1) 실패 | `bad` | 묶음 줄 `이력 판독 실패` |
| 7 | 재생 결과 `computableDays === 0` (R2-3) | `unreplayable` | 묶음 줄 `지표 불성립` |
| 8 | 그 밖 | `ok` | 후보 줄(R6-1) |

**R2 봉 준비**
1. **봉 검증** — `D` 에서 `date < 오늘(KST YYYYMMDD)` 인 봉만 남긴다(장중 수동 수집의 부분 봉 차단 · ⛔ `updatedAt` 을 보지 않는다). 남은 각 봉: `date` 는 `/^\d{8}$/` · 앞 봉보다 **엄격히 큼** · `open`·`high`·`low`·`close` 전부 유한 **양수** · `low ≤ min(open, close)` · `high ≥ max(open, close)`. 하나라도 어기면 그 후보 전체 `bad`(⛔ 그 봉만 건너뛰지 마라 — 날짜가 끊긴 창은 `sma`·`ret` 를 조용히 거짓으로 만든다). `volume` 은 검사하지 않는다(`computeIndicators` 가 결측을 `null` 로 다룬다 · ⛔ 0 으로 메우지 마라).
2. **판정일 t 의 지표** — `ind_t = computeIndicators(bars.slice(max(0, t − W), t), bars[t-1].date)` · `W = PERIOD_PLAN.D.want`(import · ⛔ 리터럴 251 금지). **마지막 원소가 t-1** 이다 — ⛔ `bars[t]` 이후를 넣지 마라(미래 봉 누출 · `G-DC2` 가 잰다). ⛔ 결과를 다시 자르지 마라(`high20` 등 자르기는 `computeIndicators` 안이 소유).
3. **`computableDays`** = `t ∈ [1, bars.length − 1]` 중 `strategyRules[key].requiredIndicators` 가 **전부 `typeof === 'number' && Number.isFinite`** 인 날의 수. **진단용 분류일 뿐 판정이 아니다** — 발동 판정은 R3-1 의 `matchesCandidate` 1곳.
4. 판정일 t 의 범위는 `1 … bars.length − 1` (결과를 볼 봉 t 가 있어야 한다).

**R3 진입 (판정일 t · 봉 `b = bars[t]`)**
1. **발동** ⟺ `matchesCandidate({ indicators: ind_t }, key) === true`. (⛔ `matchesCandidate`·`strategyRules` 를 고치지 마라 · fail-open(`G-D13`)은 R1-2 가 앞에서 걸러 낸다.)
2. **기준가** `er = resolveEntryRef(key, ind_t, Q, market, b.open)` · `Q` = Q3 판정값(권고: `b.open`). `er.ref === null` → 그날 미진입.
3. **선** `pc = planCandidate({ ticker, name, market, ref: er.ref, params, baseEquityKRW: REPLAY_EQUITY_KRW, regime: plan.regime, strategyKey: key, capitalBucket: 'satellite', entryMode: er.entryMode })` — `params = { stopLossPct: c.stopLoss.pct, takeProfit1Pct: c.takeProfit[0].pct, takeProfit2Pct: c.takeProfit[1].pct, trailingStopPct: c.trailingStop.trailPct, positionSizePct: 100 }`(Q4 권고) · `REPLAY_EQUITY_KRW = 1e12`(모듈 상수 · **수량을 보지 않는다**는 뜻 — 1주 예산 게이트를 무력화할 뿐 다른 판정에 닿지 않는다). `pc.ok === false` → 그날 미진입(그날 실운영도 계획이 서지 않았을 것이다). `stop = pc.candidate.stopLoss.price` · `tp = pc.candidate.takeProfit[0].price`. ⛔ **`floorToTick`·`ceilToTick`·`ref × (1 + pct/100)` 를 이 모듈에 쓰지 마라** — 산식 소유자는 `planCandidate` 1곳.
4. **체결** (`risk.mjs:361-389` 의 일봉 대응)
   - `LIMIT_ON_DIP`: Q3 권고(`ref = b.open`)에서 **시가 체결** — `fill = b.open`, 체결 시점 = 시가(봉 전체가 체결 뒤).
   - `BREAKOUT`: `b.low ≤ ref ≤ b.high` 일 때만 **`fill = ref`**(지정가 = ref · 시세가 ref 위에 있으면 대기했다가 ref 로 내려올 때 · 아래에 있으면 ref 를 뚫을 때). 아니면 미진입. 체결 시점 = **장중 미상**.
   - 시가가 `maxPrice` 위인 날도 저가가 ref 이하로 내려왔으면 체결로 본다(하락 중 `[ref, maxPrice]` 창을 지난다 · 60초 폴링이 1% 창을 건너뛸 가능성은 무시 — §6 한계 ④).
5. **겹침 금지** — 체결된 거래가 끝난 봉을 `k` 라 하면 다음 판정일은 `k + 1` 부터다(같은 종목 동시 보유 없음). 미진입 날은 `t + 1`.

**R4 청산 (체결 봉 = D0 = `bars[t]` · 그 뒤 Dk = `bars[t+k]`)** — 봉마다 **이 순서**로 첫 일치에서 끝난다.

1. **D0 (체결 봉)**: `low ≤ stop` → **손절** · 아니면 `high ≥ tp` → **익절**. (돌파 체결은 장중 순서를 모른다 — 저가가 체결 전이었어도 손절로 센다 · 보수 방향 · Q2.)
2. **Dk (k ≥ 1)**:
   ① `open ≤ stop` → **손절**(갭하락 · 시가가 먼저다)
   ② `open ≥ tp` → **익절**(갭상승)
   ③ `low ≤ stop` → **손절**(**양쪽 다 닿은 봉 포함** — 일봉은 순서를 모른다 · 보수 방향)
   ④ `high ≥ tp` → **익절**
3. **각 봉 장후(rollover 대응 · 위에서 끝나지 않았을 때)** — `h` = 그 봉의 증가 전 보유일 = `k`:
   ① `close ≤ stop` → **손절**(`STOP_BELOW_CLOSE` · 실제로는 위 ③ 이 이미 잡는다 — 남겨 두는 이유는 rollover 순서와 1:1 대응)
   ② `M = strategyRules[key].maxHoldingDays` 가 정수이고 `h + 1 ≥ M` → **시간**(`MAX_HOLDING_DAYS` · 다음 봉 시가 청산)
   ③ `h > 5` 이고 `(close − fill) / fill × 100 < 2` → **시간**(`STALE_POSITION`)
   ⚠️ ② 는 **증가 후**·③ 은 **증가 전** 값이다(`rollover-lines.mjs:341-343` 과 같다 · ⛔ 통일하지 마라). LW·하락장(M = 1)은 D0 장후에 시간 청산이 예약된다 = 원전 익일 시가 청산.
4. 마지막 봉까지 끝나지 않으면 **진행 중** — `n` 에서 뺀다(별도 개수로만 센다).
5. 시간 청산의 다음 봉 시가가 손절선 아래여도 **시간**이다(실운영도 시가 시장가 매도 1건 · ⛔ 새 분류를 만들지 마라).

**R5 집계** — `{ signals, filled, tp, sl, time, open, computableDays, bars: bars.length }` · `n = tp + sl + time`. 결정론: 같은 입력 → 같은 출력(⛔ `Date.now`·난수 금지 · 오늘 날짜는 인자로 받는다).

---

## §4 출력 — 텔레그램 줄

**R6-1 후보 줄 (`kind === 'ok'`)** — 접두어 `🧪 과거 재생(미반영): ` 로 시작한다("미반영" 이 맨 앞 · M1-S 와 같은 이유 — *"이 종목을 뺐다/넣었다"* 로 읽히지 않게).

```
🧪 과거 재생(미반영): 한화에어로스페이스 012450 · 볼린저 하단 복귀 · 손절 -3% · 익절 +4% — 251봉 · 체결 14: 익절 6 · 손절 7 · 시간 1
🧪 과거 재생(미반영): 삼성전기 009150 · RSI2 눌림목 · 손절 -2.5% · 익절 +3.12% — 251봉 · 체결 3 (표본 부족 · 기준 10)
```
- 전략 이름 = `loadStrategies()?.[key]?.display_name`(비어 있지 않은 문자열) · 아니면 키 그대로(`premarket.mjs::downtrendNames` 와 같은 규약 · 판독 실패는 키).
- 손절·익절 % = 계획 후보 `stopLoss.pct`·`takeProfit[0].pct` 원값(`String(n)` · 익절은 `+` 접두).
- `n < N_MIN`(Q1) → 내역 없이 `체결 n (표본 부족 · 기준 N_MIN)`.
- `open > 0` → 끝에 ` (진행 중 k 제외)`.

**R6-1b 묶음 줄 (그 밖 `kind` · 0건이면 줄 없음)** — Q5 권고안. 1줄:
```
🧪 과거 재생(미반영): 재생 안 됨 — 지표 불성립 SK하이닉스·현대차 · 이력 없음 에코프로
```
- 그룹 순서 고정: `지표 불성립` → `이력 없음` → `이력 판독 실패` → `규칙 없음` · 각 그룹 안은 계획 순서 · 이름 없으면 티커.
- 원안(후보마다 1줄)을 고르면 같은 문구를 후보마다 `🧪 과거 재생(미반영): <이름> <티커> — <그룹>` 로 낸다.

**R6-2 자리 (`stage2DoneLines` 새 인자 `replay = []`)**
- 경고 없음: `[head, budget, next, ...sh, ...replay, '', date, DISCLAIMER]` — 섀도·공시 줄 바로 뒤.
- 경고 있음(`blocks.length > 0`): `[…, next, ...sh, '', ...blocks, ...(replay.length ? ['', ...replay] : []), '', date·code, DISCLAIMER]` — **경고 본문 뒤**. 이유: 4096 초과 시 `sendText` 가 **뒤를 자른다**(P12) — 참고용 줄이 경고 본문을 밀어내면 안 된다.
- `replay` 가 빈 배열·비배열이면 두 분기 모두 **옛 출력과 바이트 동일**(`G-Y7b ⓐ`).
- ⛔ DC 쪽에서 자르거나 줄 수를 제한하지 마라(4096 은 `sendText` 소유 · `AK`) · ⛔ 별도 발송을 만들지 마라(손절 경보와 같은 채널).

**R6-3 stdout** — `[replay] 대상 N · 후보줄 a · 묶음 b · Xms` 1줄(`premarket` 이 쓴다 · 실측 S-3 용). ⛔ `PREMARKET_RESULT` 줄·`emitResult` 페이로드를 바꾸지 마라.

---

## §5 실패 처리 · 격리

1. **2단계 exit code·계획·`emitResult` 불변이 최상위 불변식이다.** DC 의 어떤 실패도 그날 2단계 결과를 바꾸지 않는다.
2. `premarket.mjs::replayTail(plan, today, { importImpl })` — 모듈을 **동적 import** 하고(로드 실패가 2단계를 죽이지 않게 · `enrichTail` 과 같은 규약) `replayLines(...)` 를 부른다. **던지지 않는다** — 어떤 예외든 `[]` 를 돌려주고 stderr 1줄 `[replay] 생략 — ${e?.name}`(⛔ `e.message`·스택 금지 — 경로가 섞인다).
3. 모듈의 `replayLines(plan, { today, readCandleFile, strategyName })` 도 **던지지 않는다** — 후보 1건의 예외는 그 후보를 `bad` 로 접고 다음 후보로 간다(R1-6). `plan`·`plan.candidates` 가 비정상이면 `[]`.
4. **쓰기 0** — 모듈은 파일·DB·네트워크에 쓰지 않는다(`G-DC5`). 읽기는 캔들 파일·전략 파일(이름)뿐.
5. **KIS 0 · LLM 0 · 네트워크 0** — 모듈과 그 호출 경로에서 `fetch`·`spawn`·`engine/kis/*` 직접 import 0(`G-DC6`). (`screen-candidates`·`build-plan` 을 import 하면 KIS 모듈이 **로드**되지만 호출은 0 — 선례 `entry-fill-study` · premarket 은 이미 limiter 를 로드한 프로세스다.)
6. 시간: 후보 ≤ 15 × 251봉 × 판정일당 `computeIndicators`(창 ≤ 251 고정 → 판정일 수에 선형). 상한 규정은 두지 않는다(유계 루프 · 네트워크 0) — S-3 로 잰다.

---

## §6 한계 — 줄을 읽는 법 (모듈 헤더·CLI 첫 줄에 그대로 싣는다)

1. **표본** — 종목 1개의 최근 약 1년 일봉. 체결 수는 대개 한 자릿수다. 전략 성과가 아니다.
2. **조건부** — 1단계 선발·국면·정원·공시 배제를 재생하지 않는다. "이 종목에서 이 진입 규칙이 섰던 날" 만 본다.
3. **청산 단순화** — 고정 손절 vs 1차 익절 선착 · 트레일링·2차 익절·손절선 상향 재배치 미반영.
4. **일봉 근사** — 장중 순서 미상. 같은 봉 양쪽 도달·돌파 체결일 저가는 **손절로 접었다**(보수 방향 · 익절 비율을 낮게 보이게 한다). 60초 폴링·호가 공백 미반영.
5. **추세추종·하락장 전략은 재생되지 않는다**(§0) — Q0-C 가 아니면 영구.

---

## §7 게이트 (`G-DC*` 초안 · `test-gate.mjs`)

> 규약: 값 단언 + 소스 grep 을 함께 둔다 · 역주입은 **exit code** 로만 판정 · 함수 경계 구분자는 진짜 줄바꿈 · async 는 `await check(...)`.

| ID | 무엇 | 방법 |
|----|------|------|
| G-DC1 | 체결·청산 순서 (R3-4·R4) | 합성 봉 값 단언 — ⓐ BREAKOUT `low ≤ ref ≤ high` 체결 · 범위 밖 미진입 · 시가 > maxPrice 이고 저가 ≤ ref 이면 체결 ⓑ LIMIT 시가 체결 ⓒ D0 양쪽 → 손절 ⓓ Dk 시가 ≤ 손절 → 손절(고가가 익절 위여도) ⓔ Dk 시가 ≥ 익절 → 익절(저가가 손절 아래여도) ⓕ Dk 양쪽 → 손절 ⓖ M=1 전략 D0 미도달 → 시간 ⓗ 무규칙 M 전략 `h=6` 수익 < 2 → 시간 · ≥ 2 → 계속 ⓘ 끝까지 미도달 → 진행 중(`n` 제외) ⓙ 겹침 금지(거래 중 발동일 무시) |
| G-DC2 | **미래 봉 누출 0** | 성질 단언 — 판정일 t 의 발동·ref 가 `bars[t..]` 를 임의로 바꿔도 불변(스파이로 `computeIndicators` 입력의 마지막 `date === bars[t-1].date` · 길이 ≤ `PERIOD_PLAN.D.want`) |
| G-DC3 | 분류·줄 (R1·R6) | 픽스처 — 코어 → 줄 없음 · 무규칙 키 → `규칙 없음` · 파일 부재 → `이력 없음` · 손상 JSON·날짜 역순·`low > open` → `이력 판독 실패` · `../x` 티커 → 파일 접근 0 + `이력 판독 실패` · 251봉 + 추세 전략 → `지표 불성립` · `n < N_MIN` → `표본 부족` 문구 · 정상 → R6-1 문자열 정확 일치 |
| G-DC4 | 격리 (§5) | ⓐ `replayTail` 에 던지는 `importImpl`·던지는 `replayLines` → `[]` + 예외 0 ⓑ grep: `runStage2` 안 `replayTail(` 호출이 `todayPlanFile` 판독 **뒤** · `notify(` **앞** · `try` 안 동적 `import(` ⓒ `replayTail` 이 `fail(`·`throw` 0 |
| G-DC5 | **섀도 — 판독 0 · 쓰기 0** | grep: `replay-history` 문자열이 `scripts/build-plan.mjs`·`scripts/apply-plan.mjs`·`engine/**`·`gui/**`·`frontend/**` 에 0회 · `premarket.mjs` 안 1함수(`replayTail`)뿐 · 모듈에 `writeFile`·`writeJSON`·`rename`·`appendFile`·`mkdir` 0 · 값: 임시 `STOCK_ROOT` 에서 `replayLines` 전후 계획 파일·캔들 파일 바이트 해시 동일 |
| G-DC6 | KIS 0 · LLM 0 | grep: 모듈에 `engine/kis/`·`fetch(`·`spawn`·`claude` 0 · 값: `globalThis.fetch` 를 호출 카운터로 바꾼 뒤 `replayLines` → 0회 |
| G-DC7 | 알림 배치 (R6-2) | `replay` 미전달·`[]` → 경고 유/무 두 분기 옛 출력 바이트 동일 · 전달 → 경고 없음은 `sh` 바로 뒤 · 경고 있음은 마지막 경고 본문 뒤 |
| G-DC8 | 산식 사본 0 | grep: 모듈에 `floorToTick(`·`ceilToTick(`·`* (1 +`·`251` 리터럴 0 · import 에 `planCandidate`·`resolveEntryRef`·`computeIndicators`·`matchesCandidate`·`PERIOD_PLAN` 존재 |
| G-DC9 | 판정 함수 무변경 | `G-D13`(fail-open) 초록 유지 · grep: `engine/strategyRules.mjs`·`screen-candidates.mjs::computeIndicators` 본문 diff 0 은 **재지 않는다**(대리 지표) — 대신 무규칙 키 후보에서 `matchesCandidate` 가 **호출되지 않음**을 스파이로 단언 |

**역주입 계획 (각 1회 · 원복 · exit code ≠ 0 확인)**

| 주입 | 잡아야 할 게이트 |
|------|------------------|
| R4-2 ③ 을 `high ≥ tp` 뒤로 옮김(양쪽 = 익절) | G-DC1 ⓕ |
| R4-2 ①② 삭제(갭 무시) | G-DC1 ⓓⓔ |
| 지표 창을 `bars.slice(0, t + 1)` | G-DC2 |
| R4-3 ② 를 증가 전 값으로 | G-DC1 ⓖ |
| `replayTail` 의 `catch` 제거 | G-DC4 ⓐ |
| `build-plan.mjs` 에 `import './replay-history.mjs'` 1줄 | G-DC5 |
| 모듈에 `ceilToTick(ref * 1.04)` 로 익절 직접 계산 | G-DC8 |
| `stage2DoneLines` 경고 분기에서 `replay` 를 `sh` 옆으로 | G-DC7 |

---

## §8 사용자 판정 항목 (권고안 포함)

| Q | 질문 | 선택지 | 권고 |
|---|------|--------|------|
| **Q0** | **착수 범위** (§0 반박 때문에) | **A** 보류 — 지금 데이터로는 기본 매핑 UPTREND·DOWNTREND 날 정보 0 · 백로그에 사유 기록 · **B** DC-1 만 — 평균회귀 2종 즉시 값 · 나머지 "재생 안 됨" 묶음 1줄 · **C** DC-1 + **DC-2**(DC 전용 이력 파일 `state/candles-history/<ticker>.json` 을 장후에 누적 · 다른 소비자 0 + **1회 백필**로 KOSPI100 과거 D봉 추가 수집 — KIS 1회성 호출 수백 건 · **제0원칙 승인 대상** · 정확한 건수는 DC-2 스펙에서 실측) | **B** — 재생 엔진은 입력 길이와 무관하게 같은 코드라 DC-2 를 나중에 얹어도 DC-1 은 0줄 바뀐다. DC-1 섀도 몇 주로 평균회귀 줄이 실제로 읽을 만한지 먼저 본다. ⛔ **추세 전략을 모멘텀 조건을 뺀 규칙으로 재생하는 안은 반려**(규칙이 아닌 것을 규칙 이름으로 보고하게 된다 · 지표를 위조해 `matchesCandidate` 를 통과시키는 구현도 반려) |
| Q1 | 표본 하한 `N_MIN` | 5 · **10** · 20 | **10** — 비율의 95% 근사 구간 폭이 n=10 에서 ±31%p(`1.96·√(0.25/10)`) · 그 아래는 숫자를 싣지 않는다(읽는 사람이 3건을 비율로 읽는다) |
| Q2 | 돌파 체결일(D0) 저가 처리 | **ⓐ 저가 ≤ 손절이면 손절(보수)** · ⓑ D0 은 익절만 판정 · ⓒ D0 제외(다음 봉부터) | **ⓐ** — 원안 ① *"모르면 손절"* 과 같은 결 · 한계 ④ 로 표기 |
| Q3 | LIMIT_ON_DIP 과거 기준가 `Q` | **ⓐ 그날 시가** · ⓑ 전일 종가 | **ⓐ** — 실운영 `ref` 는 09:03 라이브 시세라 시가가 가장 가깝다(`CU` 가 LW 에 같은 선택을 했다) · 전일 종가는 08:35 거짓 시세(`quoteIsLive`)와 같은 값이라 실운영과 멀다 |
| Q4 | 과거 날짜의 청산선 | **ⓐ 오늘 계획의 최종 `pct` 고정** · ⓑ 날마다 `deriveLines` 재사영(`applyDerivedLines` 재사용 · 현재가 대리값 필요) | **ⓐ** — 실제 필요는 *"오늘 이 계획의 손절·익절 폭이 이 종목 변동성에 맞나"* 이고 백로그 원문도 *"계획과 같은 손절%·익절%"* 다 · ⓑ 는 현재가 대리값이라는 추정이 하나 더 든다 |
| Q5 | 재생 안 된 후보 표기 | 원안 후보마다 1줄 · **묶음 1줄** | **묶음** — 기본 매핑 UPTREND 날이면 후보 전원이 같은 문구 5줄이 된다(경고 채널의 소음) |
| Q6 | 보유 상한 모델 | **ⓐ rollover 규칙 그대로(R4-3)** · ⓑ 고정 N봉 | **ⓐ** — 발명값이 0 이다(⑤ `maxHoldingDays`·`STALE_POSITION` 원값) · ⓑ 의 N 은 근거 없는 수치 |

---

## §9 변경 대상 · 배정 · 검증

### 변경 대상
- `scripts/replay-history.mjs` — **신규**. `replayCandidate(candidate, bars, {...})`(순수 · R2~R5) · `replayLines(plan, { today, readCandleFile, strategyName })`(R1·R6 · 던지지 않음) · CLI `--date YYYY-MM-DD`(그날 `plan-<날짜>.json` 을 읽어 §6 한계 4줄 + 줄 출력 · `--date` 없으면 KST 오늘) · main 가드(`entry-fill-study`·`screen-candidates` 와 같은 `import.meta.url` 비교). 상수 `N_MIN`(Q1) · `REPLAY_EQUITY_KRW`.
- `scripts/premarket.mjs` — `replayTail`(§5-2) 신설 · `runStage2` 계획 판독 뒤·`notify` 앞 1회 호출 · `stage2DoneLines` 에 `replay = []` 인자(R6-2) · stdout 1줄(R6-3).
- `scripts/test-gate.mjs` — `G-DC1`~`G-DC9`.
- `docs/COMMANDS.md` — CLI 1줄 · test-gate 건수 갱신.
- `docs/ARCHITECTURE.md` — **변경 없음**(상태 파일 0 · LLM 0 · §2.2 표 불변). §7.3 2단계 템플릿 서술이 있으면 `🧪` 줄 1문장.
- `CLAUDE.md` — 커밋 시 재발 방지 1줄(⛔ DC 결과를 계획·`apply-plan`·`engine/` 에 넣지 마라 · ⛔ 추세 전략을 조건 뺀 규칙으로 재생하지 마라 · ⛔ 산식 사본 금지 · `G-DC5`·`G-DC8`).
- `state/` 스키마 — **변경 없음 · 마이그레이션 불필요**(읽기만).

### 불변식
- 계획·`apply-plan`·`engine/`·데몬이 DC 출력을 읽지 않는다(섀도).
- 2단계 exit code·계획 파일·`emitResult`·발송 건수 불변.
- KIS +0 · LLM +0 · 쓰기 0.
- 판정 술어(`matchesCandidate`)·산식(`planCandidate`·`resolveEntryRef`·`computeIndicators`) 사본 0 · 수정 0.

### 토큰 영향
LLM 호출 증감: **+0회/일**(결정론 룰) · KIS **+0** · 텔레그램 **+0건**.

### 배정
| 작업 | 담당 에이전트 |
|------|---------------|
| Q0~Q6 판정 | **사용자** |
| 모듈·premarket 배선·게이트·역주입 | trading-engineer |
| 구현 리뷰(섀도 경계·격리·산식 사본) | code-reviewer |
| 커밋·배포(요청 시) | git-release-manager |
| 화면 | 없음(GUI·웹 무변경) |

### 검증 방법
1. `npm --prefix gui run build:main` → `node scripts/test-gate.mjs` — 신규 `G-DC*` 전부 ✅ · Linux 기준선(O-3 1건 ❌)과 다른 ❌ 0.
2. 역주입 표(§7) 8건 각각 exit code ≠ 0 확인 후 원복.
3. 사용자 PC 실측(구현 커밋 뒤 · 🔬 대장 ② 에 행 추가):
   - **S-1** `node scripts/replay-history.mjs --date <최근 SIDEWAYS·CORRECTION 날>` — 평균회귀 후보에 R6-1 줄 · 체결 수가 0 이 아닌 종목 1건 이상(없으면 Q1·Q2 재판단).
   - **S-2** 다음 2단계 텔레그램에 `🧪` 줄 · 계획 후보 수·총 예산이 DC 배선 전과 같은 형식.
   - **S-3** 2단계 stdout `[replay] … Xms` — 체감 지연 없음(수 초 이상이면 리뷰로 돌아온다).

---

## §10 DC-2 스케치 (Q0-C 일 때만 · 별도 스펙)

- 이력 파일 `state/candles-history/<ticker>.json`(D 만 · 오름차순 · 상한 없이 누적 또는 상한은 DC-2 판정) — **쓰는 곳 1곳**(장후 유니버스 패스 직후 1스텝 · KIS 0 · 캐시 파일을 병합만) · **읽는 곳 1곳**(`replay-history.mjs`). ⛔ `state/candles/` 의 251봉 롤링을 늘리는 안은 반려 — GUI 차트·웹 push(`BJ`·`BJ-2`)·`readCachePool` 이 함께 움직인다.
- 1회 백필: 과거 D봉 창 추가 조회 — **KIS 호출 수·소요·데몬 미가동 시각 실행 조건을 DC-2 스펙에서 실측해 제0원칙 승인**을 받는다. 지금 이 스펙은 수치를 적지 않는다(**확인 필요**).
- 하락장 전략은 DC-2 로도 열리지 않는다(지수 이력 저장 = 별도 축).
