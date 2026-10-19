# 스펙: 후보 Y-2 — 월간 보유 국면 배율 축소 매도 (③ §9) · **지속 조건부**

> **상태:** ✅ **종결 2026-10-13 — 커밋 `52a2116`(리뷰 차단 0 · test-gate 880)** · 실물(첫 3거래일 연속 DOWNTREND + 월간 보유)·E5 는 백로그 🔬 대장이 소유 · 📝 스펙 2026-10-13 · **1차 개정 2026-10-13(사용자 판정 Q1~Q5 반영 · 지속 조건 추가)** · 🚨 리스크 로직 · 크기 **M**(엔진 약 120줄 + 게이트 약 200줄 + 문서) · ✅ **판정 완료(Q1~Q7 · 2026-10-13) · 착수 실측 E1·E2·E4 완료 · 구현 대기** · 첫 발동 전 확인: E5(mini_pc)
> **근거:** [백로그 Y-2 절](../WORK-NEXT-backlog.md) 미정 7건 · [③ 아카이브](WORK-2026-08-30-strategy-engine-03-monthly-track.md) §9.1~§9.3 · §16.5 신고 1·2 · [CA 스펙](../WORK-2026-10-12-ca-core-rebalance-exit.md) R1·R3·§4.1
> **기한:** 사용자가 11월에 월간 보유 다이얼을 0% 초과로 켜면 11/2 부터 월간 보유가 생긴다 → **10/30(금) 전 배포**가 목표(두 PC 같은 날).

---

## 0. 착수 전제 실측 (2026-10-13 · 기획자 · 코드 판독)

### 0.1 1차 (원안)

| # | 전제 (백로그·③ 이 적은 것) | 결과 | 근거 |
|---|---|---|---|
| P1 | `selectShrinkTargets` 가 있다 | ✅ **있다 · 그대로 쓴다** — `(corePositions, { exposureKRW, capKRW }) → 포지션[]`. **종목 단위(전량)** 로 고르고, 순위 숫자 큰 것(하위)부터, `factorRank` 비유한 = 맨 먼저, 동률은 티커 오름차순, 가치 = `qty × lastPrice`(≤0 이면 건너뜀), 상한·노출 비유한이면 `[]` | `scripts/core-monthly.mjs:290-309` · `G-M14`·`G-M14b` |
| P2 | 배율(0.5)의 산출 위치·원천 | ✅ `build-plan.mjs:545` `REGIME_MULTIPLIER = { UPTREND 1, SIDEWAYS 1, CORRECTION 1, DOWNTREND 0.5 }` · `:548` `regimeMultiplierFor`(모르는 국면 0.5) · `:1216` 에서 오늘 `regime.json` 으로 산출 → `computeCapitalPlan`(`:723` `coreExposureCapKRW = floor(coreBudgetKRW × 배율)`) → **계획 `capitalPlan` 에 저장**. **데몬은 배율을 계산하지 않는다** | 코드 |
| P3 | 진입 시 `factorRank` embed | ✅ 코어 후보만 정수, 아니면 `null`(`daemon.mjs:1012-1014`). ⚠️ **그 값은 *진입 세대* 의 순위다** | 코드 |
| P4 | `kind:'trade'` 로그 분기 | ✅ **분기는 있고 호출자 0건** — 호출은 `build-plan.mjs:1260` 의 `kind:'transition'` 뿐 | `core-monthly.mjs:316-337` |
| P5 | **장중 국면 전환을 데몬만 관측할 수 있다** (③ §16.5 신고 2) | ❌ **뒤집힘.** 자동 경로에 장중 국면 전환은 **없다.** `regime.json` 쓰기 주체는 `decide-regime`(1단계 08:00 · 전일 종가 지표)·`sync-state`·수동 재실행뿐이고, 배율은 하루 1회 생성되는 09:03 계획에 고정된다 | 코드 |
| P6 | CA 의 `eodExit` 경로를 쓸 수 있다 | ✅ 데몬 소비(`daemon.mjs:1191`) 몫 무관 · REGULAR 첫 tick · pending 가드 뒤 · 손절·익절 앞 · 전송 성공 시에만 필드 제거. `evaluateEodExit` 재검사는 `UNARMED_STOPLOSS` 한정(`risk.mjs:57`) → 새 사유는 **전량 시장가 `EOD_LIQUIDATE`**. 재배치는 이미 CA 패스에서 스냅샷을 1회 읽는다 | 코드 |
| P7 | CA `coreGen` 이 필요한가 | **불필요** — 축소는 세대 판정이 아니라 노출 대 상한 판정이다 | 설계 |
| P8 | 손절과 축소 매도가 같은 주문인가 | ✅ **같다** — 손절 `sell(p, p.qty, true, STOP_LOSS)`(`risk.mjs:191`) · `eodExit` `sell(p, p.qty, true, EOD_LIQUIDATE)`(`:58`). 둘 다 전량 시장가 | 코드 |
| P9 | 복귀 시 재매수 경로 | **월중 없음(코드 0줄)** — 코어 편성은 소비 가능한 스냅샷이 있을 때만 · 상한 `max(0, cap − reserved)`(`build-plan.mjs:734`) | 코드 |
| P10 | 재배치가 오늘 계획을 읽는가 | 지금은 안 읽는다 — 새 판독 1건(`statePath('plan-<오늘>.json')` · 파티션 없음 · 데몬과 같은 규약) | 코드 |
| P11 | 지금 월간 보유가 있는가 | **0건**(CA E1 · `core_pct = 0`) → 마이그레이션 불필요 | CA §10 |
| P12 | 장후 순서 | `settle-day` → `rollover-lines` → `core-monthly` → `sync-state` | CA P5 |

### 0.2 2차 (개정 — 지속 조건의 원천 · 2026-10-13)

| # | 질문 | 결과 | 근거 |
|---|---|---|---|
| H1 | DOWNTREND 날 계획에 `capitalPlan` 이 실리는가(2단계가 세션 확인 `BA` 전에 빈 계획으로 끝날 때) | ✅ **실린다.** `capitalPlan` 계산(`:1211`)이 DOWNTREND 빈 계획 분기(`:1282` `emptyPlan`)보다 **앞**이고, 세션 확인(`confirmSessionToday` · `:1383`)은 시세를 조회하는 후보 루프 안에서만 돈다. 단 **기준자산용 주문가능현금 조회(`:1193-1198`)가 실패하면 계획 자체가 없다** | 코드 |
| H2 | 계획 파일이 이력으로 충분한가 | ❌ **아니다.** 계획은 2단계가 완주한 날만 생기고 KIS 현금 조회·`BUSY`·`TODAY_PLAN` 등 실패 축이 많다. 이 PC(LHJ2-PC)의 `state/` 에는 `plan-2026-09-29`·`09-30` 두 개뿐이다 | 파일 판독 |
| H3 | `premarket-stage1-<날짜>.json` 에 국면이 있는가 | ✅ **있다** — `{ asOfDate, regime, markets, poolSize, … }`. 1단계(08:00 · KIS 지수·순위)가 성공한 날마다 생기고, 2단계·KIS 현금 조회와 무관하다. 이 PC 에 9/22·23·28·29·30·10/1 이 있다(9/24~26 은 추석 휴장) | `premarket.mjs:51` · 파일 판독 |
| H4 | 이력 파일이 두 PC 사이에 동기화되는가(`AU`) | ❌ **동기화되지 않는다.** `sync-state` 대상은 `settings.json`·`strategies.json`·`regime.json`(최신 1행 · `order=trade_date.desc&limit=1` `:251`)·포지션뿐이다. 계획·1단계 파일은 **그것을 만든 PC 에만** 있다 | `sync-state.mjs:199-251` |
| H5 | 원격에 국면 이력이 있는가 | **있다** — Supabase `regime` 테이블이 `trade_date` PK(`0001_init.sql:139`)라 날짜별 행이 쌓인다(데몬 미러 `markRegime`·`sync-state` push). 그러나 재배치는 지금 원격을 읽지 않고, 원격 문서가 **매도를 일으키는** 입력이 되면 `AU-3` 수준의 가드가 따라와야 한다 → **이 스펙은 쓰지 않는다**(Q7 (C) · §2 비범위) | 코드 |
| H6 | 국면 판정에 이미 지속성 장치가 있는가 | ✅ **있다 — 비대칭이다.** `decide-regime.mjs:136` 히스테리시스는 **악화는 즉시 · 완화는 확인 후 한 단계씩**. 즉 나쁜 하루 하나로 DOWNTREND 에 들어가고, 다음 날 20일선을 2B 넘게 회복하면 CORRECTION(배율 1.0)으로 한 단계 내려온다. → **배율 <1 은 하루짜리 소음일 수 있다는 사용자 우려가 코드에서도 맞다** — 지속 조건이 그 비대칭을 보정한다 | 코드 |
| H7 | 거래일 역순 탐색 함수가 있는가 | ⚠️ **없다** — `calendar.mjs` 에는 `isTradingDay`·`nextTradingDay` 만 있다. 역순 탐색은 `isTradingDay` 를 하루씩 되짚는 루프로 만든다(⛔ 휴장일 판정 사본 금지) | `calendar.mjs:89·181` |
| H8 | 배율 <1 국면 집합 | **`DOWNTREND` 하나**(③ §9.1 · CORRECTION 은 1.0). `regimeMultiplierFor` 는 모르는 문자열도 0.5 로 접지만 **이력에서는 모르는 문자열 = 손상 = 미지**로 다룬다(R1-10) — 손상 파일이 축소를 *켜는* 방향으로 작동하면 안 된다 | `build-plan.mjs:545-552` |

**뒤집힌 전제(2차):** ⓐ *"계획 파일 이력으로 배율 지속을 판정한다"* — 계획은 이력으로 불완전하다(H2). 원천은 **1단계 파일**이다. ⓑ *"이력은 어느 PC 에서나 같다"* — 이력은 **PC 로컬**이다(H4). 운영 PC 를 바꾼 직후 N 거래일 동안은 이력이 비어 축소가 판정되지 않는다(Q7).

---

## 1. 목적

국면 배율이 1 미만인 날이 **N 거래일 연속**이고, 월간 보유 노출이 축소된 상한의 1.2배를 넘으면 **팩터 하위 종목부터 종목 단위로** 기존 `eodExit: NEXT_OPEN` 메커니즘에 예약해 다음 거래일 시가에 전량 매도한다. 새 매도 경로·새 `REASON`·새 상태 파일은 없다.

**YAGNI 판정 (기획자 · 사용자 판정 후):** 만든다. 다만 사용자의 의문(*"월간 보유인데 국면이 바뀐다고 줄이는 게 맞나"*)을 받아들여 **하루짜리 국면에는 반응하지 않는다**(지속 조건). 부분 수량·장중 판정·재매수·별도 멱등 기록·원격 이력은 만들지 않는다.

## 2. 범위 · 비범위

**범위**
1. 순수 판정 함수 `coreShrinkPlan`(R1) · 지속 판정 `regimeShrinkStreak`(R1-10) · 재배치의 축소 예약 패스(R2) · 알림 라벨(R3) · 월간 계측 로그 배선(R4) · 문서(R5) · `REGIME_MULTIPLIER` 위치 이동(R6 · 값 무변경).

**비범위 (만들지 않는다)**
- ⛔ **장중(데몬 tick) 판정·매도**(P5). 데몬에 배율·축소 참조 0줄.
- ⛔ **부분 수량 매도**(Q2 (A) 판정).
- ⛔ **복귀 재매수**(Q4 (A) 판정 · P9).
- ⛔ **새 이력 파일**(`regime-history.json` 등). 1단계 파일이 이미 날짜별 이력이다(H3).
- ⛔ **원격 `regime` 테이블 판독**(H5 · Q7 (C)). 매도를 일으키는 원격 입력은 별도 스펙 대상이다.
- ⛔ **멱등 기록 필드·파일**(§5).
- ⛔ **집행 시점 사유 소멸 재검사**(`F` 조항). 대가는 §4.3.
- ⛔ 새 `REASON`(`AB`) · 새 설정 키 · N·밴드 설정 플래그(상수 2개뿐) · UI 변경.
- ⛔ `REGIME_MULTIPLIER` 값 변경(CORRECTION 0.5화 등) · `decide-regime` 히스테리시스 변경.

---

## 3. 규칙 (결정론)

### R1. 판정 순수 함수 — `coreShrinkPlan` (`scripts/core-monthly.mjs` · `selectShrinkTargets` 옆)

`export function coreShrinkPlan({ positions, capitalPlan, snap, streak })` → `{ status, targets, exposureKRW, capKRW, tickers?, streak? }`

상수(⛔ 설정 키로 만들지 마라):
- `export const SHRINK_TRIGGER_RATIO = 1.2` — **Q3 (A) 판정.**
- `export const SHRINK_STREAK_DAYS = 3` — **Q6 (A) 판정.**

순서대로 첫 결론을 반환한다:

1. `capitalPlan` 이 객체가 아니거나 `regimeMultiplier` 가 유한 `[0,1]` 이 아니거나 `coreExposureCapKRW` 가 유한 `≥ 0` 이 아니면 → `'NO_PLAN'`.
2. `capitalPlan.regimeMultiplier >= 1` → `'OFF'` (가격 상승으로 노출이 상한을 넘은 것은 축소 사유가 아니다).
3. `capitalPlan.unsetFallback === true` → `'OFF'` — **Q5 (A) 판정의 반쪽:** 비중 설정 자체를 모르면 팔지 않는다.
4. `pool = positions.filter(p => positionBucket(p) === 'core' && !p.eodExit && p.qty > 0)`. 이미 `eodExit` 이 걸린 포지션(손절 `STOP_BELOW_CLOSE`·CA 탈락 등)은 내일 시가에 나가므로 노출에서도 대상에서도 뺀다. `pendingOrder` 는 보지 않는다.
5. `pool` 이 비면 → `'NONE'`.
6. `pool` 중 `lastPrice` 가 유한 양수가 아닌 것이 있으면 → `'UNKNOWN_PRICE'`(`tickers`). 시세를 추측하지 않는다(운영규칙 1). `lastPriceAt` 신선도로 판정을 바꾸지 않는다(`BR`).
7. `exposureKRW = Σ qty × lastPrice` · `capKRW = coreExposureCapKRW`. **Q5 (A) 판정의 나머지 반쪽:** 다이얼 0% 면 `capKRW = 0` 이고 그대로 진행한다(남은 월간 보유 전량 축소 · 분기 0).
8. `exposureKRW <= capKRW × SHRINK_TRIGGER_RATIO` → `'UNDER_BAND'`.
9. **지속 조건(신설):** `streak.status === 'UNKNOWN'` → `'HISTORY_UNKNOWN'`(`streak` 동봉) · `streak.persistent !== true` → `'NOT_PERSISTENT'`. ⚠️ **위치가 규칙의 일부다** — 밴드 판정 **뒤**라서 이력 미지 경보(exit 2)는 *"이력만 있었으면 팔았을 날"* 에만 난다. 앞에 두면 DOWNTREND 날마다 헛경보가 난다.
10. 순위 부여(R1-11) 뒤 `targets = selectShrinkTargets(ranked, { exposureKRW, capKRW })` → `'RESERVE'`. **정리 목표는 밴드가 아니라 `capKRW`** 다(Q3 (A) — 발동 1.2배 · 정리 1.0배).

**R1-10 지속 판정 — `regimeShrinkStreak({ today, planRegime, n, readStage1 })`** (같은 파일 · `readStage1(date) → 객체 | null` 을 주입받는 순수 함수 · I/O 는 호출부가 한다)

1. `dates` = **오늘부터 거슬러 오른 거래일 n개**(오늘 포함). 거래일 판정은 `engine/calendar.mjs::isTradingDay` 로 하루씩 되짚는다(⛔ 휴장일 표 사본 · ⛔ 달력일 n일 금지 — 주말·연휴를 끼면 거짓 연속이 된다).
2. `dates` 를 **새 날짜부터** 순서대로 본다. 각 날짜 `d` 에 대해 `doc = readStage1(d)`.
   - **유효** = `doc` 이 객체 · `doc.asOfDate === d` · `Object.hasOwn(REGIME_MULTIPLIER, doc.regime)`(⛔ `regimeMultiplierFor` 로 판정하지 마라 — 모르는 문자열을 0.5 로 접어 **손상이 축소를 켠다**).
   - 유효하지 않으면 → `{ status: 'UNKNOWN', missing: d }` 로 즉시 끝낸다.
   - `d === today` 이고 `doc.regime !== planRegime` 이면 → `UNKNOWN`(1단계 뒤에 국면을 손으로 다시 판정한 날 · 어느 쪽이 맞는지 모른다).
   - `REGIME_MULTIPLIER[doc.regime] >= 1` 이면 → `{ status: 'OK', persistent: false, brokenAt: d }` 로 즉시 끝낸다(알려진 정상 국면이 연속을 끊었다 — 더 오래된 날의 미지는 결과를 바꾸지 못한다).
3. 끝까지 통과하면 `{ status: 'OK', persistent: true, days: n }`.

- **배율 <1 국면 집합은 `REGIME_MULTIPLIER` 가 소유한다**(H8 · 지금은 `DOWNTREND` 하나). ⛔ `'DOWNTREND'` 리터럴로 판정하지 마라 — ③ §9.1 의 값이 바뀌면 지속 조건이 따라가야 한다.
- `REGIME_MULTIPLIER` 는 **`engine/state.mjs` 로 옮긴 원본**에서 import 한다(⛔ 사본 · E4 확정 — R6).

### R6. `REGIME_MULTIPLIER`·`regimeMultiplierFor` 를 `engine/state.mjs` 로 이동 (E4 확정)

- 이유: `coreShrinkPlan`·`regimeShrinkStreak` 는 `core-monthly.mjs` 에 있고, `build-plan.mjs` 는 이미 `core-monthly.mjs` 를 import 한다(`:49-56`). `core-monthly` 가 `build-plan` 을 import 하면 **순환**이 생긴다.
- 옮길 곳: `engine/state.mjs`(`positionBucket`·`resolveActiveStrategies` 옆 · 이미 `build-plan`·`core-monthly`·`rollover-lines` 가 모두 import 한다). 값·`regimeMultiplierFor` 의 미지 국면 0.5 접기 **무변경**.
- `build-plan.mjs` 는 `export { REGIME_MULTIPLIER, regimeMultiplierFor } from '../engine/state.mjs'` 로 **재수출**한다 — `test-gate.mjs:86` 등 기존 import 경로가 그대로 산다. ⛔ `build-plan` 안에 선언을 남기지 마라(선언은 리포 전역 1벌 · `G-Y2d`).
- ③ §9.1 의 *"세 곳 정합 규약"* 중 코드 위치가 `build-plan.mjs:545` → `engine/state.mjs` 로 바뀐다. ⛔ archive 는 고치지 않는다 — `ARCHITECTURE.md` 에 그 규약을 인용한 곳이 있으면 경로만 고친다(R5).

**R1-11 순위 (미정 4 · 기획자 확정):**
- 스냅샷이 유효하면(`factorDocProblem(snap) === null` · `Array.isArray(snap.scored)`) `snap.scored` 의 `factorRank` 를 쓴다(티커는 `String()` 비교). **스냅샷에 없으면 `null` = 가장 먼저 판다.**
- 스냅샷을 모르면 진입 시 embed 값(`Number.isInteger(p.factorRank) ? p.factorRank : null`).
- 순위는 **메모리 사본에만** 싣는다(⛔ 포지션 `factorRank` 덮어쓰기).
- 스냅샷 `scored` 는 상위 10건이고 원소마다 `factorRank` 가 있다(`core-monthly.mjs:272·601·613` 확인).

### R2. 재배치의 축소 예약 패스 (`scripts/rollover-lines.mjs`)

1. **위치:** CA 탈락 패스 **뒤**, `summary` 조립 앞의 별도 루프. ⛔ `rollover()` 안쪽·앞쪽 · ⛔ F·CA 루프 합치기.
2. **입력:** (⚠️ 날짜 문자열은 `kstParts().isoDate`(`YYYY-MM-DD`)다 — ⛔ 이 파일의 `todayYmd()` 를 쓰지 마라: 하이픈 없는 `YYYYMMDD` 라 계획·1단계 파일을 영원히 못 찾는다 · E1) ① 오늘 계획 `readJSON(statePath('plan-<오늘>.json'))` 의 `capitalPlan`·`regime`(판독 예외 = `NO_PLAN`) ② CA 패스의 `factorSnap`(⛔ 재판독) ③ `rolled` ④ `streak = regimeShrinkStreak({ today, planRegime: plan?.regime, n: SHRINK_STREAK_DAYS, readStage1: d => 안전판독(statePath('premarket-stage1-<d>.json')) })` — 판독 예외·JSON 손상은 `null` 로 접는다(= 그날 미지). **`streak` 은 R1-1~3 이 `NO_PLAN`·`OFF` 로 끝나는 날에도 계산해도 되고 안 해도 된다**(파일 판독뿐 · 결과 무영향 — 개발자 재량).
3. `r = coreShrinkPlan({ positions: rolled, capitalPlan, snap: factorSnap, streak })`.
4. **`RESERVE`:** 대상마다 `rolled[i] = { ...p, eodExit: { reason: 'CORE_REGIME_SHRINK', scheduledAt: 'NEXT_OPEN' } }`(`if (p.eodExit) continue` 방어 1줄 유지).
5. **`HISTORY_UNKNOWN`:** 예약 0 · stderr(`국면 이력 미지(<날짜>) — 배율 <1 · 노출이 밴드를 넘었지만 ${N}거래일 연속을 확인할 수 없어 축소하지 않았다`) + **exit 2**(Q7 (A)).
6. **`UNKNOWN_PRICE`:** 예약 0 · stderr 목록 + **exit 2**.
7. **`NOT_PERSISTENT`:** 예약 0 · stdout 1줄(`배율 <1 · 노출 초과지만 연속 ${k}/${N}거래일 — 축소 보류`) · 무영향. ⛔ 텔레그램 금지(DOWNTREND 첫날마다 울린다).
8. **`NO_PLAN`·`OFF`·`NONE`·`UNDER_BAND`:** stdout 1줄 · 무영향.
9. **알림(`RESERVE` · 저장 뒤 · `--preview` 제외):** `notifyBlock` 1건 · 제목 `${DRY_RUN ? '(드라이런) ' : ''}월간 보유 국면 축소 N건 — 익일 시초가 매도 예약` · 원인 `종목명(티커) 수량` 목록 · 안내 `국면 ${regime}(배율 ${m})이 ${N}거래일 연속이다. 월간 보유 노출 ${exposure}원이 상한 ${cap}원의 ${SHRINK_TRIGGER_RATIO}배를 넘어 팩터 하위 종목부터 상한까지 정리한다. 익일 첫 정규장 tick 에 전량 시장가 매도한다. 국면이 회복돼도 예약은 그대로 발동한다.` · 마커 `rollover-core-shrink${DRY_RUN ? '-dryrun' : ''}` · exit code 무영향(정상 운영).
10. **`--preview`:** 메모리에서만 심고 출력 · 알림 0 · 로그 0.
11. **드라이런:** `positions.dryrun.json` 만 쓴다. 계획·1단계 파일·스냅샷은 공유 파일이다.
12. 헤더 주석 표 1행: `월간 보유 & 배율<1 이 N거래일 연속 & 노출 > 상한×1.2 | eodExit=CORE_REGIME_SHRINK — 팩터 하위부터 종목 단위 (후보 Y-2)`. 종료 코드 주석에 ㈑ *월간 보유 축소 판정 불가(시세 미상 · 국면 이력 미지)* 추가.

### R3. 알림 라벨

`engine/daemon.mjs::eodExitLabel` 1줄: `CORE_REGIME_SHRINK` → `'🔵 월간 보유 국면 축소 청산'`. `REASON`·`REASON_KO` 무변경(`AB`).

### R4. 월간 계측 로그 배선 (③ §9.2 · 백로그 P5)

- 저장 성공 뒤 · `!DRY_RUN && !PREVIEW` · 예약 종목마다 `appendMonthlyTrackLog({ kind: 'trade', trade: { ticker, side: 'SELL', qty, krw: qty × lastPrice, reason: 'CORE_REGIME_SHRINK' } })`.
- 의미(주석 1줄): **장후 예약 기록**이고 `krw` 는 종가 추정치다. 매도가 만료돼 재예약되면 행이 하나 더 생긴다(수용 — 과대 쪽 오차).
- 드라이런은 기록하지 않는다(로그는 파티션이 없다). 실패는 삼킨다(기존 계약). 사유 문자열은 `CORE_REGIME_SHRINK` 한 벌(⛔ ③ §9.2 예시의 `MULTIPLIER_REDUCE`).

### R5. 문서 (구현 커밋에 포함)

- `docs/ARCHITECTURE.md` §6.4 재배치 표 1행(R2-12) · 종료 코드 줄 ㈑.
- `CLAUDE.md`: "②·③ 이 남긴 미완 2건" 에서 `Y-2` 삭제(→ `Y-6` 1건) + 재발 방지 1줄(§7).
- 백로그 Y-2 종결 표기 · `STATUS.md` 이력.

---

## 4. 불변식 · 순서 증명

- **손절선 무접촉** — `G-M42` 유지 · 추가되는 것은 `eodExit` 뿐.
- **판정은 하루 1회 · 장후 1곳** — 데몬에 배율·축소·지속 판정 0줄.
- **모르면 팔지 않는다:** 계획 · 비중 설정(`unsetFallback`) · 시세 · **국면 이력**. 스냅샷 미지는 팔 수 있다(순서만 정하므로 · R1-11 폴백).
- **손상은 축소를 켜지 않는다:** 이력의 모르는 국면 문자열은 미지다(⛔ 0.5 로 접기).
- 몫 = `positionBucket` · 배율 <1 집합 = `REGIME_MULTIPLIER` · 거래일 = `isTradingDay` · 대상 선정 = `selectShrinkTargets` · 사유 = `CORE_REGIME_SHRINK` — 각각 한 벌.
- `BY` 무접촉.

### 4.1 손절과의 순서 (미정 5) — 지속 조건이 붙어도 성립하는가

지속 조건은 **예약을 더 적게 만들 뿐**(발동 집합의 부분집합) 예약의 위치·형태·집행 경로를 바꾸지 않는다. 그래서 원안 증명이 그대로 성립한다.

1. **장후:** `rollover()` 가 먼저 `STOP_BELOW_CLOSE` 를 심는다(`rollover-lines.mjs:316` · 코어 조기 return `:387` 보다 앞). 축소 패스는 R1-4 로 `eodExit` 보유를 제외하므로 손절 예약을 덮지 않는다.
2. **익일 시가:** 데몬 순서 `hasPendingOrder` → `eodExit` → 손절·익절(`daemon.mjs:1186-1226`). 축소 예약 종목이 갭하락해도 나가는 주문은 손절과 **같은 전량 시장가**다(P8). 다른 것은 `reason` 라벨뿐이고, 이 자리는 `STOP_BELOW_CLOSE`·F·LW·CA 가 이미 쓰는 기존 자리다.
3. **장중 손절 pending · 일일손실 청산:** `hasPendingOrder` 가드가 `eodExit` 평가보다 앞이라 중첩 매도 0.
4. **수량:** `position.qty` 전량 · 데몬 `E-6` 가드 그대로.
5. **지속 대기 기간(N−1 거래일):** 그동안 월간 보유는 **−8% 손절·일일손실 한도의 보호를 그대로 받는다**(축소 보류는 매도를 늦출 뿐 어떤 손절 경로도 막지 않는다).

### 4.2 정상 타임라인 (N=3 예시)

D1 08:00 DOWNTREND(배율 0.5) → D1 장후 `NOT_PERSISTENT`(1/3) → D2 DOWNTREND → 장후 `NOT_PERSISTENT`(2/3) → D3 DOWNTREND → **D3 장후 `RESERVE`** · 텔레그램 1건 → **D4 09:00** 첫 REGULAR tick 전량 시장가 → D4 장후 `UNDER_BAND`.
D2 에 CORRECTION 으로 완화(H6 히스테리시스)되면 → D2 계획 배율 1.0 → `OFF` · 연속은 D2 에서 끊긴다 → 다시 DOWNTREND 가 돼도 1/3 부터.

### 4.3 수용한 대가

- **지연:** 국면 악화 첫날(D1 08:00)부터 매도(D_N+1 09:00)까지 N 거래일. 그 사이 손실은 −8% 손절·일일 한도가 막는다.
- **회복일 매도:** D_N+1 08:00 국면이 회복돼도 D_N 장후 예약은 그대로 발동한다(⛔ 재검사 · `F` 조항). 대가는 불필요한 매도 1회 · 그 달 재매수 없음.
- **오버슈트:** 종목 단위라 상한보다 최대 1종목만큼 더 판다(축소 방향).
- **PC 전환 직후:** 이력이 PC 로컬이라(H4) 운영 PC 를 바꾼 뒤 N 거래일 동안은 `HISTORY_UNKNOWN`(exit 2 · 팔지 않음). Q7.

### 4.4 경합 표

| 상황 | 결과 |
|---|---|
| 같은 종목 `STOP_BELOW_CLOSE` | R1-4 제외 → 손절 사유로 매도 |
| 같은 날 CA 탈락 예약 | CA 가 먼저 → 제외 → 탈락분 뺀 노출로 판정 |
| 매도 만료·거부 | 포지션 잔존 · `eodExit` 없음 → 다음 장후 재판정. 연속이 이어지면 이제 N+1 일째라 재예약 · 끊겼으면 팔지 않는다 |
| 월초 편성일 DOWNTREND | 신규 상한이 이미 반감 → 산 직후 노출 ≤ 상한 → 밴드 덕에 되팔기 0 |
| 다이얼 0% + 잔여 보유 + DOWNTREND N일 | 상한 0 → 전량 축소(Q5 (A)) |
| 1단계 실패일(1단계 파일 없음) | 그날 = 미지 → 그날부터 N 거래일 동안 연속 판정 불가(경보는 밴드 초과일에만) |
| 1단계 뒤 국면 수동 재판정 | 1단계 파일 ≠ 계획 국면 → 그날 미지 |

---

## 5. 멱등 · 재시작 · 크래시 복구 (미정 3) — 지속 조건이 붙어도 그대로인가

**규약: 상태 기반. 새 기록 0.** 지속 조건의 입력(과거 1단계 파일)은 **이미 지난 날의 파일이라 재배치가 쓰지 않고**, 같은 날 몇 번 판정해도 같은 값이 나온다. 그래서 멱등 분석이 원안과 같다.

| 층 | 무엇이 중복을 막는가 |
|---|---|
| 하루 1회 | 기존 `rolledOverAt` 가드 · 자동 장후 패스는 `--force` 없음(`Y-5`) |
| `--force` 재실행 | 첫 실행의 예약분은 `eodExit` 보유 → 노출·대상 제외 → 남은 노출 ≤ 상한 ≤ 상한×1.2 → `UNDER_BAND` → 추가 0. 지속 판정은 같은 입력이라 같은 결과 |
| 재배치 크래시 | `writeJSON` 1회(tmp→rename) · 저장 전 크래시면 예약 0 · `rolledOverAt` 미기록 → 재실행 허용 · 알림·로그는 저장 뒤 |
| 데몬 tick | 데몬은 배율·이력을 보지 않는다 · `eodExit` 전송 성공 시 제거 · pending 가드 |
| 매도 실패 후 다음 날 | 연속 일수가 하나 늘 뿐이라(N+1) 재예약 — 복구 경로가 지속 조건에 막히지 않는다 |
| 다른 PC · 동기화 | `eodExit` 은 포지션 `doc` 사본으로 원격에 간다(마이그레이션 0). 1단계 파일은 동기화되지 않는다(H4 → §4.3). ⚠️ 두 PC 같은 날 배포 |

---

## 6. 토큰 · 비용 영향 (제0원칙)

- **LLM: +0회/일.**
- **KIS:** 판정 0건(로컬 파일 판독 N+2건). 매도 1건당 시세 1 + 주문 1 + 체결 조회 수 건 — **지속 DOWNTREND 1회당 최대 `core_max_positions`(≤10)건**.
- 텔레그램: 축소 예약일에만 +1건.
- Supabase: 0. **승인 대상 아님.**

## 7. `CLAUDE.md` 재발 방지 1줄 (구현 커밋에 포함)

`⛔ 월간 보유 국면 축소(eodExit CORE_REGIME_SHRINK)를 데몬 tick 으로 옮기지 마라 — 판정은 장후 재배치 1곳 · CA 패스 뒤다 (Y-2) · 지속 조건(배율<1 이 N거래일 연속)의 원천은 premarket-stage1-<날짜>.json 이고 거래일은 isTradingDay 로 센다(달력일 금지) · 이력의 모르는 국면 문자열을 0.5 로 접지 마라(손상이 매도를 켠다) · 이력·계획·비중 설정·시세를 모르면 팔지 마라 · 지속 판정을 밴드 판정 앞으로 옮기지 마라(DOWNTREND 날마다 헛경보) · 정리 목표는 상한이지 밴드가 아니다 · 포지션 factorRank 를 덮어쓰지 마라.`

---

## 8. 배정

| 작업 | 담당 |
|---|---|
| R1~R5 · 게이트 `G-Y2*` · 역주입 확인 | `trading-engineer` |
| 구현 리뷰 — 특히 `stoploss:` `order:` `idem:` `money:` `guess:` | `code-reviewer` |
| 커밋·배포(사용자 요청 시 · 두 PC 같은 날 · 10/30 전) | `git-release-manager` |

### 8.1 게이트 (`G-Y2*` · ⛔ 판정은 exit code 로만 · 함수 경계는 진짜 줄바꿈 · 역주입으로 확인)

- **G-Y2a `coreShrinkPlan` 값**: ⓐ 계획 `null`·배율 `NaN`·상한 음수 → `NO_PLAN` ⓑ 배율 1.0 + 노출 3×상한 → `OFF` ⓒ `unsetFallback` → `OFF` ⓓ 새틀라이트만 → `NONE` ⓔ 코어 `lastPrice` 부재 → `UNKNOWN_PRICE` ⓕ 노출 = 상한×1.15 → `UNDER_BAND` ⓖ 10종목 균등 · 노출 2×상한 · 연속 OK → 하위 5종목 `RESERVE` ⓗ `eodExit` 보유 코어 제외 ⓘ 스냅샷 순위가 embed 순위를 이긴다 ⓙ 스냅샷 밖 코어가 맨 먼저 ⓚ 스냅샷 부재 → embed 순위 ⓛ 입력 `factorRank` 불변 ⓜ `corePct 0`(상한 0) + 연속 OK → 전량 ⓝ 노출 초과 + `streak UNKNOWN` → `HISTORY_UNKNOWN` · `persistent:false` → `NOT_PERSISTENT` ⓞ **노출 ≤ 밴드 + `streak UNKNOWN` → `UNDER_BAND`**(헛경보 0). 역주입: R1-2 제거 → ⓑ 빨강 · R1-4 `!p.eodExit` 제거 → ⓗ 빨강 · 비율 1 → ⓕ 빨강 · R1-9 를 R1-8 앞으로 → ⓞ 빨강.
- **G-Y2b `regimeShrinkStreak` 값**(주입 판독기): ⓐ 3거래일 DOWNTREND → persistent ⓑ 오늘·어제 DOWNTREND + 그제 CORRECTION → `persistent:false` ⓒ **주말을 낀 3거래일**(월·금·목) DOWNTREND → persistent · 토·일 파일은 읽지 않는다 ⓓ 그제 파일 없음 → `UNKNOWN` ⓔ 어제 정상 국면 + 그제 없음 → `persistent:false`(끊김이 미지보다 먼저) ⓕ `asOfDate` 불일치·JSON 손상·`regime: 'WAT'` → `UNKNOWN`(⛔ 0.5 로 접힘) ⓖ 오늘 파일 국면 ≠ `planRegime` → `UNKNOWN`. 역주입: 달력일 되짚기로 → ⓒ 빨강 · 유효성 검사를 `regimeMultiplierFor(r) < 1` 로 → ⓕ 빨강.
- **G-Y2c 재배치 통합**(`STOCK_ROOT` 임시 루트 · 실거래·`--dry-run` 각각 · 오늘 계획 DOWNTREND + 1단계 파일 N개): 하위 종목 `CORE_REGIME_SHRINK` · `STOP_BELOW_CLOSE` 유지 · CA 탈락 유지 · 잔류 코어 라인 바이트 동일(`G-M42`) · 새틀라이트 무접촉 · exit 0 · 1단계 파일 N−1개 → 예약 0 · exit 0 · 하나 누락 + 노출 초과 → exit 2 · 계획 없음 → exit 0 · 드라이런 시 실거래 파일 무변경 · `--force` 재실행 추가 예약 0. 역주입: 패스를 CA 앞으로 → CA 탈락 케이스 빨강.
- **G-Y2d 소스**: 축소 루프가 CA 루프 뒤 · `coreShrinkPlan`·`regimeShrinkStreak` import 사용 · **`engine/daemon.mjs` 에 `selectShrinkTargets`·`coreShrinkPlan`·`regimeShrinkStreak`·`regimeMultiplier` 0건** · `REASON` 키 9개 유지 · `eodExitLabel('CORE_REGIME_SHRINK')` 문자열 · `SHRINK_TRIGGER_RATIO`·`SHRINK_STREAK_DAYS`·`REGIME_MULTIPLIER` 선언 각 1벌(리포 전역 · `REGIME_MULTIPLIER` 는 `engine/state.mjs`) · `core-monthly.mjs` 에 `build-plan.mjs` import 0건(순환 차단) · 축소 패스 구간에 `todayYmd(` 0건 · `rollover-lines.mjs` 에 `'DOWNTREND'` 리터럴 신설 0. 역주입: 데몬에 import 1줄 → 빨강 · 축소 패스의 날짜를 `todayYmd()` 로 → G-Y2c 의 RESERVE 케이스가 `NO_PLAN` 으로 빨강.
- **G-Y2e 발동**: `evaluateEodExit` + 손절선 있는 코어 + `CORE_REGIME_SHRINK` → 전량 `EOD_LIQUIDATE`.
- **G-Y2f 계측**: 실거래 예약 → `trades[]` +N · 드라이런·`--preview` → +0.
- 기존 `G-M14`·`G-M14b`·`G-M42`·`G-M44`·`G-F7`·`G-CA*`·`test-supabase-mirror` 초록 유지.

## 9. 사용자 판정 (Q)

### 9.1 판정 완료 (2026-10-13)

| Q | 판정 | 반영 |
|---|---|---|
| **Q1** 시점·발동 | **원안 (A) + 지속 조건** — 장후 예약 → 다음 거래일 시가 `eodExit`. 단 국면 악화(배율<1)가 **N 거래일 연속**일 때만. 근거(오케스트레이터 제시 · 사용자 수용): 국면이 빨리 바뀐다(이 PC 기록 9/22~29 UPTREND · 9/30~10/1 SIDEWAYS · 10/12~13 DOWNTREND) · 하루 판정에 팔고 재매수가 없으면 그 달 나머지가 현금 · 월간 보유 전제와 어긋남 · −8% 손절·일일 한도·월초 배율·CA 탈락 매도가 이미 있음 · 백테스트 근거 없음 | R1-9·R1-10·R2 |
| **Q2** 수량 | **(A)** 종목 단위 전량 | R1-10 · `selectShrinkTargets` |
| **Q3** 밴드 | **(A)** 노출 > 상한×1.2 일 때 상한까지 | R1-8·R1-10 |
| **Q4** 복귀 재매수 | **(A)** 하지 않는다 | §2 비범위 · P9 |
| **Q5** 다이얼 0% | **(A)** 상한 0 → 전량 축소 · 비중 설정을 모르면(`unsetFallback`) 팔지 않는다 | R1-3·R1-7 |
| **Q6** N | **(A) 3 거래일** | `SHRINK_STREAK_DAYS = 3` |
| **Q7** 이력 미지 | **(A)** 팔지 않는다 · 노출이 밴드를 넘은 날에만 exit 2 | R1-9 위치 · R2-5 |

### 9.2 판정 당시 선택지 (기록)

| Q | 질문 | 선택지 | 권장 |
|---|---|---|---|
| **Q6** | **N(연속 거래일 수)** | **(A) 3** · (B) 5 · (C) 2 | **(A) 3.** 근거 ① `decide-regime` 히스테리시스가 **악화는 즉시** 반영하므로(H6) 나쁜 하루 하나로 DOWNTREND 에 들어간다. 2 는 그런 날이 이틀 이어지면(10/12~13 이 정확히 이 모양) 바로 판다. ② 완화는 한 단계씩 확인 후라 진짜 하락 국면은 자연히 길게 남는다. 3 이면 *"사흘째도 DOWNTREND"* 만 걸린다. ③ 5(한 주)면 매도가 6거래일째 시가라, 약한 종목은 그 전에 −8% 손절이 먼저 나가 축소의 몫이 거의 남지 않는다(축소가 장식이 된다). ④ **백테스트 근거는 없다** — 국면 이력이 PC 별로 띄엄띄엄이라(H2·H3) 지금 리포 데이터로 N 을 검증할 수 없다. 3 은 *기본값*이고, 첫 실제 발동의 `logs/monthly-track` 기록이 재판단 근거다 |
| **Q7** | **국면 이력을 모를 때**(1단계 파일 누락·손상 · PC 전환 직후) | **(A)** 팔지 않는다 + **노출이 밴드를 넘은 날에만** exit 2(사람이 볼 것) · (B) 팔지 않는다 · 경보 없음(stdout 만) · (C) 원격 `regime` 테이블(H5)로 빈 날을 메운다 | **(A).** 축소는 *지속* 이 확인될 때만 하는 매도이므로, 지속을 모르면 안 파는 것이 판정 Q1 의 취지와 같다. 그 사이에도 −8% 손절·일일 한도는 그대로 돈다(§4.1-5). (B)는 *"조용한 누락"* 이다 — 이력 공백 하나가 축소를 영원히 끌 수 있는데 아무도 모른다. (C)는 원격 문서가 **매도를 일으키는 입력**이 되어 `AU-3` 수준 가드(원격발 문서 검증)·네트워크 타임아웃·서비스 키 부재 분기가 따라온다 — 크기가 두 배다. PC 전환은 드물고 그 대가는 *최대 N 거래일 축소 보류*뿐이다 |

## 10. 착수 실측 (2026-10-13 · 기획자 · LHJ2-PC 코드 판독)

| # | 질문 | 결과 | 결정 |
|---|---|---|---|
| **E1** | `rollover-lines.mjs::todayYmd()` 형식 = 계획·1단계 파일명 날짜? | ❌ **불일치.** `todayYmd()` = `kstParts().isoDate.replaceAll('-', '')` → **`YYYYMMDD`**(`rollover-lines.mjs:244-246` · 캔들 신선도 비교용). 파일명은 `YYYY-MM-DD`(`premarket.mjs:51` `stage1Path(date)` · `:555` `kstParts().isoDate` · 데몬 `plan-${date}`) | 축소 패스는 **`kstParts().isoDate`** 를 쓴다(R2-2 명시). 그대로 쓰면 `NO_PLAN`·`HISTORY_UNKNOWN` 이 **영구**가 된다 — 축소가 조용히 0. `G-Y2d` 소스 단언 + 역주입으로 잠근다. `regimeShrinkStreak` 가 만드는 과거 날짜도 같은 `isoDate` 형식 |
| **E2** | `factorDocProblem` export? | ✅ `engine/sync/decide.mjs:783` `export function factorDocProblem` · `:795` `factorGenCmp` 도 export | 그대로 import |
| ~~E3~~ | 스냅샷 `scored[].factorRank` | ✅ 상위 10건 · `factorRank` 있음 | — |
| **E4** | `build-plan.mjs` import 부작용 | **CLI 는 가드 안**(`:1642` `import.meta.url` 비교 · 락 획득도 `main()` 안) · 최상위 import 는 KIS 모듈(`balance`·`quote`·`limiter`) — 호출 0 · 부수 효과는 limiter stderr 1줄(이미 `core-monthly` 전이 import 로 나는 것과 같다) · `apply-plan.mjs:32` 가 이미 라이브러리로 import 한 선례. **그러나 순환이 있다** — 판정 함수가 있는 `core-monthly.mjs` 를 `build-plan.mjs:49-56` 이 import 하므로, `core-monthly` 가 `build-plan` 을 import 하면 순환 | **이동 확정 (R6):** `REGIME_MULTIPLIER`·`regimeMultiplierFor` → `engine/state.mjs` · `build-plan` 은 재수출 |
| **E5** | mini_pc `state/premarket-stage1-*.json` 이 거래일마다 있는가 | ✅ **통과 2026-10-19(mini_pc 판독)** — 운영 호스트가 된 10/02 이후 거래일 10/02·06·07·08·12~16·19 전부 존재(공백 0 · `isTradingDay` 기준 · 10/05·10/09 휴장). 09/23~10/01 은 운영 이전이라 LHJ2-PC 에 있다(위). 이전 기록: LHJ2-PC 는 9/22·23·28·29·30·10/1 만 있다(운영 PC 가 아님) | **구현 착수 조건 아님 — 첫 발동 전 확인 항목.** 공백이 잦으면 Q7 (A) 의 exit 2 가 DOWNTREND·노출 초과 날마다 날 수 있다 → 그때 기획자에게 되돌린다. 백로그 실측 대장에 등록 |

## 11. 검증 방법 · 실물 확인

1. `node scripts/test-gate.mjs`(신규 `G-Y2*` · 기존 전부 ✅ · 역주입 각 1회 exit code) · `test-supabase-mirror` — 명령줄은 [`COMMANDS.md`](COMMANDS.md).
2. 임시 루트에서 `node scripts/rollover-lines.mjs --preview --dry-run` — DOWNTREND 계획 + 1단계 파일 3개(주말 포함) + 코어 10건 픽스처.
3. **실물:** 첫 **N 거래일 연속 DOWNTREND + 월간 보유 보유 중** 에만 가능 → 종결 시 백로그 실측 대장으로(관측: D_N 장후 텔레그램 1건 → D_N+1 09:00 `🔵 월간 보유 국면 축소 청산` → 그날 장후 `UNDER_BAND`).
4. **종결 요건:** 구현·리뷰·커밋 + 1·2 통과.

---

**면책:** 이 문서는 자동매매(모의) 시스템의 설계 스펙이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
