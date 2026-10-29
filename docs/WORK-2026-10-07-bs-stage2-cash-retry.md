# 스펙: 2단계 주문가능현금 조회: 일시 오류 1회 재시도 (후보 `BS`)

> 상태: 📝 **작성 2026-10-07 · 사용자 판정 Q1~Q4 전부 권고안 수용(2026-10-07 · apply-plan 포함 · 대기 10초 · 알림 무변경 · 긴 장애일 진입 0 수용) · ✅ 구현·리뷰(차단 0)·커밋 2026-10-07 · ⏳ 장애일 실물 확인 → 아카이브** · 크기 **XS 상단** · 🚨 신규 진입 축(리스크 판정 무변경)
> 근거: 백로그 "후보 BS" 절(관측 2026-10-01) · 선행 규약 `BE`([아카이브](archive/WORK-2026-09-28-stage2-quote-retry.md)) · `BH`([스펙](archive/WORK-2026-09-30-bh-stage1-transient-retry.md)) · `BM`([스펙](WORK-2026-09-30-bm-base-equity-retry.md))

> ⚠️ **사용자 판정 2026-10-14 — 그대로 둔다.** §5.2 의 "재시도 1회" 근거(*09:05 자동 START 가 밀린다*)는 `BG-3`(자동 START 08:55 · 2단계는 데몬 가동 중 guest)로 사라졌지만 재시도 횟수·대기는 바꾸지 않는다.

## 1. 목적

09:03 2단계에서 **주문가능현금 조회가 일시 오류로 1번 실패**해도 그날 계획이 사라지지 않게 한다. 일시 오류일 때만 **1회** 다시 조회한다.

## 2. 실측 사실 (재추론 금지)

| # | 사실 | 출처 |
|---|------|------|
| 1 | 2026-10-01: 2단계가 09:03:19 에 시작해 `build-plan` 이 `KIS 주문가능현금 조회 실패: 타임아웃 8000ms` 로 exit 1 → 09:03:34 에 끝남(**15.15초**) → `plan-2026-10-01.json` 이 없어 그날 신규 진입 0. 1단계는 정상 완주(후보 15) | `logs/premarket-2026-10-01.log` 71~81행 |
| 2 | **9/30 2단계 실패(3.8초)는 별개 사유다.** 기준 자산 조회는 **성공했고**(`기준자산 99,500,000원`), 후보 12종목이 전부 *"전략 조건 불충족(§7)"* 으로 빠져 `premarket.mjs::runStage2` 의 `accepted === 0` 판정에 걸렸다. 현금 조회와 무관하고 desktop 로그는 필요 없다 | `logs/premarket-2026-09-30.log` 27~52행 |
| 3 | 정상 2단계 소요: 9/29 **28.5초**(09:03:14→09:03:42). `BE` 시세 재시도 1건(5초 타임아웃 ×2 + 2초 대기)이 포함된 값이다 | `logs/premarket-2026-09-29.log` 45~81행 |
| 4 | `scripts/build-plan.mjs` 1055~1061행: `getOrderableCash()` 가 실패하면 바로 `process.exit(1)` 한다. 재시도 0회 | 코드 |
| 5 | **같은 구멍이 `apply-plan` 에도 있다.** `scripts/apply-plan.mjs` 748~788행의 현금 검증이 `getOrderableCash()` 1회이고, 실패하면 `push('cashCheck', …)` → 계획 전체 exit 1(신규 진입 0). 후보가 있고 `--no-cash-check` 가 없을 때만 호출된다 | 코드 |
| 6 | `engine/kis/balance.mjs::getOrderableCash` 가 던지는 오류는 전부 속성 없는 `new Error(문자열)` 이다. 형태: ⓐ `fetch` reject(타임아웃·네트워크) ⓑ `!res.ok \|\| rt_cd !== '0'` 결합 분기 ⓒ `ord_psbl_cash` 필드 부재/비정상 ⓓ 안에서 부르는 `getToken` 예외. `getToken` 은 **`BH` 이후 이미 `transient` 표식을 단다**(fetch reject · 5xx · 403+`EGW00133`) — `getOrderableCash` 는 그 예외를 잡지 않으므로 표식이 **그대로 전파된다** | 코드 · `auth.mjs` 128~147행 |
| 7 | `getOrderableCash` 호출부는 5곳이다: `build-plan`(1) · `apply-plan`(1) · `engine/daemon.mjs`(2 · `BM` 기동/지연 재시도) · `engine/executor.mjs`(1 · 매수 현금 게이트). `engine/` 안에서 `transient` 를 읽는 곳은 `kis/` 밖에 **0곳**이고, 오류 객체를 직렬화(`JSON.stringify(e)`·스프레드)하는 곳도 0곳이다 | grep |
| 8 | 자동 START 는 `AUTO_START_TIMES = ['09:05']`(20초 폴링)에 발화하고, 2단계가 아직 돌고 있으면 `AUTO_START_PREMARKET_DEFER_REASON`·편성 락 사유로 **지연**한다(상한 `AUTO_START_DEFER_DEADLINE_MIN` = 09:20). 2단계 프로세스의 kill 상한은 `PREMARKET_TIMEOUT_MS` = 600초다 | `gui/main/daemonControl.ts` · `gui/main/premarket.ts` |
| 9 | `test-gate` 의 `G-BM` 계열 하나가 데몬 기동을 **`500` → 정상** 스텁으로 돌리고 `psbl === 2`(기동 1 + 지연 성공 1)를 단언한다(18734~18800행). 데몬 경로가 바뀌지 않았다는 회귀 가드로 그대로 쓴다 | 코드 |

## 3. 변경 대상

- `engine/kis/balance.mjs::getOrderableCash` — 일시 오류 2가지 형태에만 Error 에 `transient = true` 를 단다. 메시지·시그니처·반환값·타임아웃(8초)은 **바꾸지 않는다**. `getBalance`·`inquireDailyCcld` 는 **바꾸지 않는다**(재시도하는 호출부가 없다 · YAGNI).
- `scripts/build-plan.mjs` — `getPriceRetryOnce` 옆에 형제 헬퍼 `getOrderableCashRetryOnce` 를 둔다(export · 테스트 주입용) + 상수 `CASH_RETRY_DELAY_MS`. 1057행 호출을 헬퍼로 바꾼다.
- `scripts/apply-plan.mjs` — 기존 `./build-plan.mjs` import 목록에 `getOrderableCashRetryOnce` 를 더하고 749행 호출을 바꾼다(`BE-2.3` 위치 판정을 승계 — 새 import 간선 0 · 새 파일 0).
- `docs/ARCHITECTURE.md` §2.2 ⚠️ 문단 — `2단계 ≤20건(…)` 뒤에 *"· 주문가능현금 일시 오류 시 `build-plan`·`apply-plan` 각 +1"* 를 더한다.
- `scripts/test-gate.mjs` — `G-BS1`~`G-BS4` · `agStubKis` 확장.
- 상태 파일 스키마 **변경 없음** · 마이그레이션 **불필요** · 텔레그램 문구 **변경 없음** · GUI **변경 없음**.

## 4. 규칙 (결정론)

### 4.1 분류 — `balance.mjs::getOrderableCash` (`BE` §4.1 승계)
1. `fetch` reject(catch 블록)에서 만든 Error → `transient = true`.
2. 기존 결합 분기 `!res.ok || j?.rt_cd !== '0'` 에서 만든 Error → **`res.status >= 500` 일 때만** `transient = true`. 2xx/4xx 의 `rt_cd !== '0'`(계좌·권한·파라미터 거부) → 표식 없음 = 영구.
3. `ord_psbl_cash` 부재/비정상(응답은 2xx · `rt_cd '0'`) → 표식 없음 = 영구.
4. `getToken` 예외 → **손대지 않는다**(사실 6 — 표식은 `auth.mjs` 가 이미 소유한다).
5. ⛔ 메시지 파싱(`includes('타임아웃')`·정규식)으로 분류하지 않는다. 판정은 `e?.transient === true` 엄격 비교 하나다.

### 4.2 헬퍼 `getOrderableCashRetryOnce({ getCash = getOrderableCash, sleep = <setTimeout 프라미스>, delayMs = CASH_RETRY_DELAY_MS } = {})`
1. `try { return await getCash() }` — **인자 없이** 부른다(`balance.mjs` 주석 §5.2 규약).
2. catch `e1`: `e1?.transient !== true` → **그대로 throw**(호출 1회).
3. `transient === true` → `console.log` 1줄 `[cash-retry] 주문가능현금 조회 일시 오류 — <delayMs>ms 뒤 1회 재시도 (<e1.message>)` → `await sleep(delayMs)` → 2번째 호출.
   - 로그 접두사는 `[cash-retry]` 고정 문자열로 한다(헬퍼를 두 스크립트가 공유하므로 `[build-plan]` 이라 적으면 `apply-plan` 실행에서 거짓이 된다).
4. 2번째 호출이 던지면(분류와 무관 · 3번째 호출 없음) `new Error('재시도 후 ' + e2.message)` 를 던진다. **`transient` 는 옮기지 않는다**(상위 이중 재시도 방지 · `BE` §4.2-4).
5. `CASH_RETRY_DELAY_MS = 10_000`. ⛔ env 플래그 금지. 근거는 §5.3(시간 예산) — `BE` 의 2초보다 긴 이유: 실패가 8초 무응답 뒤에 확정되므로 서버 회복에 더 긴 틈을 주되, 09:05 전 여유(약 34초) 안에서 2곳 모두 1회씩 재시도해도 넘치지 않는 값이다. (2초로 맞출지는 Q2.)
6. 헬퍼 정의는 리포 전체에서 `build-plan.mjs` **1곳**. ⛔ `apply-plan` 사본·인라인 재시도 루프 금지 · ⛔ `engine/kis/` 에 두지 않는다(데몬이 가져다 쓰기 쉬운 자리 — `BE-2.3` 기각 사유와 같다).
7. `getPriceRetryOnce` 를 일반화 함수로 합치지 않는다 — 이미 커밋된 `BE` 의 함수와 게이트(`G-BE1`·`G-BE3 ⓒ`·`G-BE5 ⓑ`)를 다시 여는 대가가 형제 헬퍼 15줄보다 크다.

### 4.3 호출부
| 경로 | 적용 | 실패 시 (재시도 후에도) |
|---|---|---|
| `build-plan.mjs` 기준 자산 산출(1057행) | ✅ | **지금과 같다** — stderr `주문가능현금 조회 실패 — 계획을 만들지 않는다: 재시도 후 …` → `process.exit(1)`. ⛔ `exitCodeFor` 로 바꾸지 않는다(2단계에는 부모 재시도 루프가 없다 · 2단계 실패 알림은 `AV` 소유) |
| `apply-plan.mjs` 현금 검증(749행) | ✅ (Q1) | **지금과 같다** — `push('cashCheck', '주문가능현금 조회 실패: 재시도 후 …')` → 계획 전체 exit 1. 축소 계수·10% 부족률·1주 미만 거부 규칙은 **바꾸지 않는다** |
| `engine/daemon.mjs`(`BM` 2곳) · `engine/executor.mjs`(현금 게이트) | ⛔ | 무변경. 데몬은 `BM` 의 지연 재시도와 다음 tick 이 재시도다 |
| `apply-plan --no-cash-check` · 후보 0건 | — | 호출 자체가 없다(무변경) |

### 4.4 실패 처리 (운영규칙 1)
- 재시도도 실패하면 **계획을 만들지 않는다.** ⛔ 현금 추정 · ⛔ 0 으로 채우기 · ⛔ 어제 `plan.cashKRW`·`daily-risk.json`·`summary.cash`(`getBalance`) 대체 — 전부 금지. 계획이 없으면 진입 0 이고, 그것이 안전한 쪽이다(1049~1054행 주석이 이미 그렇게 판정했다).

### 4.5 알림 (`BH` 승계 판정)
- **승계한다.** 시도마다 텔레그램을 보내지 않는다 — 재시도는 `console.log` 1줄(GUI 장전 로그에 남는다)뿐이다.
- 최종 실패는 지금처럼 `premarket.mjs` 의 2단계 실패 알림 **1건**이다(문구 변경 없음 · 사유에 `재시도 후` 가 앞에 붙을 뿐).
- 재시도로 성공한 날은 2단계 완료 알림 문구를 **바꾸지 않는다**(`BE` 와 같다 · 발동 기록은 로그가 갖는다). 바꿀지는 Q3.

## 5. 답해야 할 것 — 위치·횟수·시간

### 5.1 위치
`premarket.mjs` 단계 재시도(`BH` 방식 · 자식 exit 75)가 아니라 **조회 지점의 프로세스 안 재시도**(`BE` 방식)로 한다. 근거: 2단계를 통째로 다시 돌리면 `build-plan` 전체(시세 ≤20건)가 다시 나가고, 편성 락·`plan-draft` 재작성이 끼어든다. 실패한 1건만 다시 묻는 것이 KIS 호출과 부작용이 가장 적다.

### 5.2 횟수 — 1회 (`BH` 식 간격 재시도는 채택하지 않는다)
`BH` 식(61초 간격 · 마감까지)을 2단계에 적용하면 **재시도 1번마다 데몬 기동이 61초씩 밀린다**. 2단계가 끝나야 자동 START 의 지연이 풀리기 때문이다(사실 8). 09:00 부터는 정규장(`REGULAR`)이라 보유 종목 손절 감시가 실제로 비는 시간이다. 상한은 2단계 kill(09:03 발화 + 600초 ≈ **09:13:20**)이고, 그러면 **최대 약 8분 20초**를 더 감시 없이 보낸다(10/1 에는 보유 `028050` 1종목이 있었다). 손실 회피가 신규 진입보다 우선이므로 기각한다. 더 강한 회복이 필요하면 그것은 `BG`(데몬이 2단계를 수행)의 영역이다(Q4).

### 5.3 시간 예산 (수치)
기준선(현행 · 설계상): 09:00:00 → 자동 START 발화(09:05:00~09:05:20) + 기동까지는 **지금도 감시가 없다**(`AG` §2.7.3 이 수용한 구간 · 08:50~09:00 은 `PRE_AUCTION` 이라 감시 이득이 0). BS 가 지켜야 할 것은 **2단계 종료가 09:05:00 을 넘지 않는 것**이다. 넘지 않으면 감시 공백은 1초도 늘지 않는다.

| 항목 | 값 | 근거 |
|---|---|---|
| 2단계 발화 | 09:03:00~09:03:20 | `STAGE_TIMES[1]` + `TRIGGER_POLL_MS` 20초 |
| 정상 2단계 소요(BE 재시도 1건 포함) | 28.5초 | 사실 3 |
| 현금 조회 1곳 최악 증분(1차 실패 → 재시도 성공) | 8초(타임아웃) + 10초(대기) + ≤1초 ≈ **19초** | §4.2-5 |
| 두 곳 모두 1차 실패 후 성공(계획이 살아남는 최악) | 09:03:20 + 28.5초 + 19초 × 2 ≈ **09:04:27** | 합산 |
| 09:05:00 까지 남는 여유 | **약 33초** | |
| `build-plan` 이 재시도까지 실패(계획 없음) | 09:03:20 + 약 7초(기동) + 8 + 10 + 8초 ≈ **09:03:53** 에 종료 | 사실 1 의 15.15초 + 18초 |

- **결론: BS 단독으로는 보유 감시 공백이 0초 늘어난다.**
- BS 가 감시 공백에 더할 수 있는 최대값은 **36초**(두 곳 모두 1차 8초 실패 + 대기 10초)이고, 그것도 같은 날 다른 지연(예: `BE` 시세 재시도가 5건 넘게 겹치는 서버 전면 장애)이 여유 33초를 먼저 다 썼을 때만 생긴다. 전면 장애 때는 데몬 시세 조회도 같이 실패하므로 실제로 잃는 감시는 거의 없다(`BE` §6 과 같은 논리 · 서킷브레이커는 넣지 않는다 — YAGNI).
- 09:20 상한·`premarketRunning()` 지연과의 관계: 2단계가 길어지면 자동 START 는 **차단이 아니라 지연**으로 20초마다 다시 시도한다(무변경). BS 최악 종료 시각(09:04:27)은 상한 09:20 보다 **15분 33초** 앞이다. ⛔ 아침 시각 리터럴을 새로 만들지 않는다 — BS 가 더하는 것은 시간 **간격** 상수(`CASH_RETRY_DELAY_MS`) 하나뿐이다.
- `PREMARKET_TIMEOUT_MS`(600초)·`AUTO_START_*`·`STAGE_TIMES` **무변경**.
- 토큰 경로: 09:03 에는 08:30 1단계가 발급한 토큰이 캐시에 있어 `getToken` 이 네트워크를 타지 않는다. 캐시가 깨진 날 `EGW00133`(1분 1회)에 걸리면 10초 뒤 재시도도 같은 사유로 실패할 수 있다 — **수용한다**(대기를 61초로 늘리면 위 여유 33초를 넘는다).

## 6. 불변식
- ⛔ 재시도는 **최대 1회**(조회 지점마다 호출 ≤ 2).
- ⛔ 영구 오류(2xx/4xx `rt_cd` 거부 · 필드 부재 · 비-일시 토큰 오류)는 재시도하지 않는다.
- ⛔ 실패 시 현금을 추정하거나 0 으로 채우지 않는다(운영규칙 1).
- ⛔ 데몬 경로 무변경 — `engine/daemon.mjs`·`engine/executor.mjs` 에 `transient`·`getOrderableCashRetryOnce` 가 0건이다. `balance.mjs` 의 `transient` 속성은 데몬에 **아무 영향 없는 추가**다(읽는 곳이 없다 · 사실 7).
- ⛔ 시도마다 알림 금지(`BH` R4 승계).
- ⛔ `KIS_BALANCE_TIMEOUT_MS`(기본 8000)를 바꾸지 않는다(데몬 tick 안의 체결·잔고 조회와 공유한다).
- `apply-plan` 의 현금 검증 규칙(축소 계수·부족률 10%·1주 미만 거부·`cashKRW = 실측값`)은 **재시도 성공 시 두 번째 응답으로** 그대로 판정한다 — 게이트를 하나도 완화하지 않는다.

## 7. 토큰·비용 영향
- **LLM: +0회/일**(룰).
- **KIS(제0원칙):** 정상일 **+0**. 일시 오류가 난 날에만 `build-plan` +1 · `apply-plan` +1 → **최악 +2건/일**(+토큰 POST 0 · 캐시 적중). `BH` 의 장애일 최악 +154건과 비교하면 무시할 수준이고, 0.8건/초 limiter(`acquire()`)가 그대로 적용된다. 기획자는 승인 범위 안으로 보지만, 확인은 Q1 에 함께 묻는다.
- Supabase·텔레그램: 0.

## 8. 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| `balance.mjs` 표식 2곳 · `build-plan` 헬퍼·상수·호출부 · `apply-plan` import·호출부 · `G-BS1~4` · 역주입 · §2.2 한 줄 | `trading-engineer` |
| 리뷰(`guess:` `bug:` `ratelimit:` 중점 · 데몬·executor 무접촉 · 게이트 완화 0 · 스텁 거짓 초록) | `code-reviewer` |
| 커밋 · 백로그 `BS` 행·절 상태 갱신 | `git-release-manager`(사용자 요청 시) |

UI 작업 없음(`dashboard-designer` 배정 없음).

## 9. 검증 방법

### 9.1 게이트 (값 단언 + 소스 grep · 판정은 exit code 로만)
- **`G-BS1` 헬퍼 값 단언**(스텁 `getCash` · 스텁 `sleep` 은 바로 resolve 하고 인자를 기록)
  ⓐ 1차 `transient` throw → 2차 성공: 반환 = 2차 값 · 호출 2 · `sleep` 1회(인자 `CASH_RETRY_DELAY_MS` = 10000)
  ⓑ 2회 모두 `transient`: throw · 호출 2 · 던진 Error 에 `transient === true` 아님 · 메시지가 `재시도 후 ` 로 시작
  ⓒ 표식 없는 throw: throw · 호출 **1** · `sleep` 0회
  ⓓ 1차 성공: 호출 1 · `sleep` 0회
  ⓔ `getCash` 가 **인자 없이** 불렸다(`arguments.length === 0`)
- **`G-BS2` `balance.mjs` 표식**(`globalThis.fetch` 스텁 · 토큰 캐시는 TEMP/TMP 임시 루트 · `G-BE2` 규약)
  ⓐ `DOMException(…,'TimeoutError')` reject → `transient === true` ⓑ `503` → `true` ⓒ `400` + `rt_cd:'1'` → `!== true` ⓓ `200` + `rt_cd:'1'` → `!== true` ⓔ `200` + `rt_cd:'0'` + `ord_psbl_cash` 없음 → `!== true` ⓕ 정상 응답 → 반환값 무변경(`orderableCash` 숫자) ⓖ 토큰 캐시 없음 + 토큰 `fetch` reject → 전파된 Error 의 `transient === true`(사실 6 의 전파 확인)
- **`G-BS3` 배선 grep**(주석 제거 코드 기준 · 함수 경계는 **진짜 줄바꿈** 구분자 · CRLF 주의)
  ⓐ `build-plan.mjs`: 헬퍼 본문 밖 `await getOrderableCash(` **0건** ∧ `getOrderableCashRetryOnce(` 호출 ≥1 ∧ 현금 실패 catch 블록이 `process.exit(1)`(`exitCodeFor` 0건)
  ⓑ `apply-plan.mjs`: `await getOrderableCash(` **0건** ∧ `getOrderableCashRetryOnce(` **1건** ∧ import 원천이 `'./build-plan.mjs'`
  ⓒ `function getOrderableCashRetryOnce` 정의가 `scripts/`·`engine/` 전체에서 **정확히 1건**
  ⓓ `engine/daemon.mjs`·`engine/executor.mjs` 에 `transient`·`getOrderableCashRetryOnce` **0건**(`G-BE3 ⓑ`·`G-BH8` 확장)
  ⓔ 헬퍼 본문에 메시지 기반 판정(`/타임아웃|timeout/i`·`.message.includes`) 0건
- **`G-BS4` `apply-plan` spawn**(`agStubKis` 확장 — 두 번째 인자 `{ cashOf(n) }` 를 받아 n번째 `inquire-psbl-order` 요청에 `{ __httpStatus }` 면 그 상태로 응답 · `cashHits` 노출 · 생략 시 오늘과 같은 정상 응답이라 기존 호출부 무변경. ⛔ 새 스텁 서버 사본 금지). 실행 규약은 `G-AG12 runApply` 그대로(`STOCK_ROOT` = 임시 디렉터리 · `agStubEnv` · 새틀라이트만 → `consumedOnDate` 무접촉), 단 플래그는 **`--no-price-check` 만**(가격·상태·재무 루프를 건너뛰어 현금 검증에 바로 도달한다 · 668행 블록)
  ⓐ 1번째 503 → 2번째 정상: exit 0 · 임시 루트에 `plan-<오늘>.json` 생성 · `cashHits === 2` · 출력에 `주문가능현금 조회 일시 오류` 있음 (실제 10초 대기 포함)
  ⓑ 1번째 `400` + `rt_cd:'1'`: exit 1 · `주문가능현금 조회 실패` 있음 · `재시도 후` 없음 · `cashHits === 1` · plan 미생성
  (2회 모두 실패 경로는 `G-BS1 ⓑ` 가 소유한다 — 게이트 실행 시간을 10초 더 늘리지 않는다)
- **회귀 가드:** 사실 9 의 `G-BM` 데몬 기동 테스트(`500` → 정상 · `psbl === 2`)가 **수정 없이** 초록이어야 한다 — 데몬이 `transient` 를 보고 거동을 바꾸면 이 숫자가 달라진다.

### 9.2 역주입 (exit code 로만 판정 · 각각 되돌림)
1. 헬퍼 재시도 분기 제거(항상 바로 throw) → `G-BS1 ⓐ` · `G-BS4 ⓐ` 로 `test-gate` **exit ≠ 0**.
2. 헬퍼 판정을 항상 참으로(분류 무시) → `G-BS1 ⓒ` · `G-BS4 ⓑ` exit ≠ 0.
3. `balance.mjs` fetch reject 표식 제거 → `G-BS2 ⓐ` exit ≠ 0 / 5xx 표식 제거 → `G-BS2 ⓑ` exit ≠ 0.
4. 결합 분기 전체에 표식(`rt_cd` 거부까지 일시로) → `G-BS2 ⓓ` exit ≠ 0.
5. `apply-plan` 호출을 `getOrderableCash` 로 되돌림 → `G-BS3 ⓑ` · `G-BS4 ⓐ` exit ≠ 0.
6. `build-plan` 호출을 되돌림 → `G-BS3 ⓐ` exit ≠ 0.
7. 스텁 확장 무시(`cashOf` 를 읽지 않고 항상 200) → `G-BS4 ⓐ` 의 `cashHits === 2` 단언이 잡는지(스텁 거짓 초록 방지).
8. `daemon.mjs` 에 `e?.transient` 판독 1줄 삽입 → `G-BS3 ⓓ` exit ≠ 0.

### 9.3 기존 회귀
`node scripts/test-gate.mjs` 전부 통과(기존 + 신규) · `test-cashfield.mjs` 무변경 통과(메시지 무변경) · `npm --prefix gui run build:renderer`·`build:main` 통과(세션 규약 · GUI 무변경이지만 매 세션 요구). 실 KIS 호출 검증은 **하지 않는다**(재현할 수 없다).

### 9.4 실물 확인 (종결 요건 아님)
장애일 `logs/premarket-<날짜>.log` 에 `주문가능현금 조회 일시 오류 — 10000ms 뒤 1회 재시도` 줄이 있으면 발동 기록이다. 없으면 *"미발동"* 이 정상이다. 커밋 + 리뷰 통과로 아카이브할 수 있다(`BE` 와 같다).

## 10. 비범위
- 2단계 실패 텔레그램의 사유 구분(10/1 에는 *"종료 코드 1"* 만 실렸다) — `AV` 소유.
- `getBalance`·`getExecutions` 표식 — 재시도하는 호출부가 없다.
- 장애가 길어진 날 2단계를 데몬 기동 뒤에 다시 돌리는 경로 — `premarket.mjs` 데몬 가드(완화 금지 · `AG`)에 막힌다. `BG` 영역.

## 11. 사용자 판정 (Q)

> ✅ **사용자 판정 (2026-10-07): Q1 포함(장애일 KIS 최악 +2건/일 승인) · Q2 10초 · Q3 적지 않는다 · Q4 받아들인다.**

- **Q1 — 범위에 `apply-plan` 현금 검증을 포함하는가.** 백로그 관측은 `build-plan` 1곳이지만, 같은 날 같은 오류가 몇십 초 뒤 `apply-plan` 에서 나면 결과가 똑같다(사실 5 · 계획 전체 exit 1). 기획자 권고: **포함**(`BE-2` 선례 · 1줄 교체 · 증분 KIS +1). 제0원칙: 장애일 최악 +2건/일 — 승인 범위로 보는가.
- **Q2 — 재시도 대기 10초 vs 2초(`BE` 와 통일).** 10초: 서버 회복 틈이 길고 09:05 전 여유(약 33초) 안에 들어온다 · 게이트 spawn 1건이 10초 걸린다. 2초: `BE` 와 같은 숫자이고 BS 최대 증분이 36초 → 20초로 줄지만, 8초 무응답 직후라 회복 가능성이 낮다. 10/1 장애는 데몬 시세 타임아웃이 09:07 이후까지 이어졌으므로 **어느 쪽이든 그날을 살렸다고 보장할 수 없다**. 기획자 권고: **10초**.
- **Q3 — 재시도로 성공한 날 2단계 완료 텔레그램에 *"(일시 장애 재시도 후 완료)"* 를 붙이는가.** 기획자 권고: **붙이지 않는다**(`BE` 동일 · 로그가 기록을 갖는다 · 문구 변경은 `BK` 가독성 정비와 겹친다).
- **Q4 — 1회 재시도로 부족한 긴 장애일(10/1 유형)을 수용하는가.** `BH` 식 간격 재시도는 보유 감시를 최대 약 8분 20초 더 비우므로 기각했다(§5.2). 긴 장애일에도 진입을 살리려면 `BG`(데몬이 2단계를 수행)가 답이다. 기획자 권고: **수용**(그날 진입 0 = 안전한 쪽).

---
면책: 모의투자용 시스템 설계 문서이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
