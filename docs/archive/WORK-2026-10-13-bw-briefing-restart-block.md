# 스펙: 후보 BW — 장중 브리핑 도중 데몬이 죽으면 재START 가 막히는 문제

> 상태: **✅ 종결 2026-10-13** — 판정 Q1~Q5 전부 권고안 · 구현·리뷰(차단 0) · 실물 확인 요구 없음(§11-3)
> 크기 **S**(GUI main 2파일 · 엔진 0줄) · 🚨 리스크 축(감시 공백) · 확정 설계 변경 1건(CLAUDE.md `AG` 조항 문구 — Q5)
> 출처: [백로그 후보 BW](../WORK-NEXT-backlog.md) ← [`BG` 스펙](../WORK-2026-10-07-bg-briefing-watch-gap.md) §9 Q6(사용자 판정 *"수용 · 별도 후보로 등록"*) · ※ 정보 제공 목적이며 투자 자문이 아닙니다.

## 0. 목적

**데몬과 함께 시작된 브리핑**(KIS 한도를 칸으로 나눠 쓰는 브리핑)이 도는 도중에 데몬이 죽으면, 브리핑이 끝나기를 기다리지 않고 곧바로 수동 START 할 수 있게 한다. 이 상태는 `BG-2` 가 이미 승인한 조합(데몬 + guest 브리핑)이다.

## 1. 전제 실측 (2026-10-13 코드 기준) — 백로그 전제 3건이 뒤집혔다

| # | 백로그·`BG` Q6 전제 | 실측 | 근거 |
|---|---|---|---|
| P1 | *"`startDaemon` 이 `premarketBusy()` 면 409"* — 막는 장치가 하나라는 전제 | **장치는 둘이다.** ① `premarketBusy()` 409(브리핑 전체 구간). ② `checkStartBlocked` 의 **편성 락**(`build-plan.pid`) 사유 `계획 편성 실행 중` — `screen-candidates`(1단계에서 가장 긴 구간 · 재무 워밍 포함)와 `build-plan`(2단계) 동안 참이다. ②는 `buildStatus.startBlocked` 로 화면에 실려서 **START 버튼 자체가 비활성**이 된다(`canStart = … && !status.startBlocked`). ①만 풀면 가장 긴 구간은 그대로 막힌다 | `gui/main/daemonControl.ts:597-603`(①) · `:375-381`(②) · `:514`(배너) · `gui/renderer/src/hooks/useDaemon.ts:194` · `scripts/screen-candidates.mjs:454` · `scripts/build-plan.mjs:1132` |
| P2 | *"브리핑 종료까지 최대 ~18분 무감시"* | **틀렸다 — 데몬이 죽으면 브리핑은 단독 속도로 돌아간다.** guest 는 `acquire()` 를 **부를 때마다** `runningDaemonPid() > 0` 으로 칸 공유 여부를 다시 판정한다. 데몬이 죽은 다음 호출부터는 칸을 나누지 않고 현행 버킷(0.8건/초)으로 돈다. 그래서 409 로 막히는 시간은 *"남은 브리핑의 단독 소요"* 이고, 최악(데몬이 브리핑 첫머리에 죽은 경우)에도 **장중 전체 실행의 단독 실측 312~415초 ≈ 7분 이하**다. ~18분은 데몬이 **살아 있을 때**의 1/3 속도 소요이고, 30분은 GUI kill 상한이다 | `engine/kis/limiter.mjs:337` · `BG` 스펙 §1 P4(장중 전체 312~415초) · `gui/main/premarket.ts:343-345`(상한 ×3) |
| P3 | *"409 는 1단계 국면 판정과 손실 한도 고정의 짝이라, 풀려면 축이 하나 더 열린다"*(`BG` Q6 근거) | **그 축은 `BG-2` 규칙 31 이 이미 열었다.** ⓐ `regime.json` 은 원자적 rename 으로 써지므로(`writeJSON`) 반쯤 쓰인 파일을 읽는 일이 없다. ⓑ 기동할 때 국면이 어제 것이면 env 한도로 시작하고, 오늘 국면이 처음 보이는 tick 에 **강화 방향으로 1회만** 다시 계산한다 — 결과는 *"국면이 써진 뒤 기동"* 했을 때의 값 `stricter(env, 전략)` 과 **같다**. ⓒ 계획은 `apply-plan` 이 원자적으로 쓰고, 데몬은 tick 마다 다시 읽으며, 데몬과 계획이 함께 있으면 브리핑 자신이 거부한다(`DAEMON_PLAN_EXISTS`). 그래서 409 문구의 *"반쪽 계획을 읽습니다"* 는 이제 **사실이 아니다** | `engine/state.mjs:46-51` · `engine/daemon.mjs:2375-2386`(기동 1회 고정) · `:777-789`(규칙 31) · `:2283-2296` · `scripts/apply-plan.mjs:852` · `scripts/premarket.mjs:369-371,575-578` |

**그래도 남는 409 사유가 하나 있다 (P4).** 브리핑의 kill 상한은 **spawn 할 때 한 번** 정해진다(`premarketTimeoutMs(input)` — 그때 데몬이 떠 있으면 30분, 없으면 10분). 데몬 **없이** 시작된 브리핑 도중에 데몬이 뜨면 guest 가 1/3 속도로 떨어져 **10분 상한에 잘린다** → 오늘 계획 0(신규 진입 0). 08:00 자동 1단계는 이 상한에서 `BH` 재시도 마감까지 파생한다(`stage1RetryDeadlineMs`). → **409 가 지켜야 할 대상은 "국면"이 아니라 "spawn 할 때 정한 소요 상한"이다.** 이것이 권고안의 술어가 된다(§3). 근거: `gui/main/premarket.ts:504-506`.

**데몬이 함께 있으면 KIS 한도는 이미 안전하다 (P5).** 데몬이 guest 브리핑 **도중에** 기동하는 경우는 `BG-1` 설계 대상이다. guest 임대는 데몬 유무와 상관없이 첫 호출에 쓰이고(규칙 12), owner 는 정착 2칸을 거친다(규칙 13·17). `G-BG5` 시나리오 3(*"owner 가 guest 도중 기동"*)이 실프로세스로 이 경로를 잠근다. 근거: `engine/kis/limiter.mjs:128-135,286-311` · `BG` 스펙 §8 `G-BG5`.

### 1.1 START 가 막히는 구간 (현행 · 2026-10-13 코드)

| 경로 | 구간 | 단독 소요(실측) | ① `premarketBusy` 409 | ② 편성 락(배너 + 버튼 비활성) | 재배치 락 | 자동 START |
|---|---|---|---|---|---|---|
| 08:00 자동 1단계 | `sync-state --sync` | 수 초 | 막힘 | — | 커밋하는 수 초 동안 막힘(데몬 자신도 기동을 거부한다) | 지연 |
| | `market-indicators` → `decide-regime` | 1단계 248~318초 중 일부 | 막힘 | — | — | 지연 |
| | `screen-candidates`(+재무 워밍) | 1단계 대부분 | 막힘 | **막힘** | — | 지연 |
| 09:03 자동 2단계 | `build-plan` | 2단계 1.7~28.5초 | 막힘 | **막힘** | — | 지연(08:55 슬롯은 대개 이미 기동) |
| | `apply-plan` | 수 초 | 막힘 | — | — | 지연 |
| 장중 수동 전체 실행 | 1단계 → 2단계 | 312~415초(단독) · 데몬이 있으면 최대 ×3(상한 30분) | 막힘 | 위 두 구간에서 막힘 | 위와 같음 | 대상 아님 |

**BW 가 실제로 나는 조합.** 데몬이 떠 있을 때 브리핑이 시작된 경우는 두 가지뿐이다. ⓐ **매 거래일 09:03 2단계** — 수십 초~1.5분이라 노출이 짧다. ⓑ 아침 브리핑을 못 돌린 날의 **장중 복구 전체 실행** — 노출이 길다. 이 중에 데몬이 죽으면 ①+② 때문에 남은 단독 소요(≤ 약 7분) 동안 손절 감시가 0 이다.

### 1.2 데몬이 죽는 경로와 재START 수요

| 경로 | 재START 수요 | 비고 |
|---|---|---|
| 크래시(예외 → `main().catch` → exit 1) | **높음** | GUI 에 자동 재기동 경로 0건(`daemonControl.ts` 확인) · 사람이 알아차리는 경로는 GUI 상태 · 감시자 v7(5분) |
| GUI STOP(사용자) | 중간 | 모드 전환(드라이런↔실거래) 같은 의도적 재기동 · 설정 저장은 브리핑 중 원래 409(`settings.ts:327` — 이 스펙 범위 밖) |
| 원격 STOP(웹) | 낮음~중간 | 재기동은 GUI 에서만 할 수 있다 |
| 기동 직후 자기 거부(계좌 잠금·`hostGuard`) | 해당 없음 | 원인을 해소해야 하는 경우라 409 와 무관 |
| 15:40 정상 종료 | 없음 | 장중 브리핑은 14:00 마감(`DEADLINE`)이라 겹치지 않는다 |

## 2. 해결안 비교

| 안 | 내용 | 무감시(데몬 사망 → 재기동) | 국면·한도 정합 | KIS(EGW00201) | diff |
|---|---|---|---|---|---|
| **A (권고)** | **데몬과 함께 시작된 브리핑**이면 ①·②를 수동 START 에서 면제한다. 자동 START 경로는 바꾸지 않는다 | **사람이 반응하는 시간뿐** | `BG-2` 가 승인한 조합을 그대로 복원한다(P3) | 임대 칸 공유 — `G-BG5` ③이 이미 잠근다(P5) | `premarket.ts` 1필드 · `daemonControl.ts` 술어 1개 + 래퍼 1개 |
| B | 409 는 유지하고, 거부된 START 를 기억했다가 브리핑이 끝나면 곧바로 기동한다 | 남은 단독 소요(≤ 약 7분) + 반응 시간 | 현행과 같음 | 현행과 같음 | 새 상태 + 타이머 연결 + 화면 표시 — A 보다 크면서 공백은 그대로다 |
| C | 브리핑 자식을 죽이고 기동한다 | 반응 시간뿐 | 무관 | 무관 | 작음 · **오늘 계획 0**(신규 진입 0) — A 가 감시와 진입을 둘 다 지키므로 기각 |
| D | ①·②를 전면 해제한다 | 반응 시간뿐 | 같음 | 칸은 안전함 | 데몬 없이 시작된 브리핑이 1/3 속도로 떨어져 **10분 상한에 잘린다**(P4) · 08:00 1단계의 `BH` 마감 파생이 깨진다 — 기각 |

**A 를 고르는 이유.** 면제 조건이 *"spawn 할 때 소요 상한을 데몬과 공존하는 기준(×`GUEST_SLOT_EVERY`)으로 잡았는가"* 하나다. 그렇게 잡힌 브리핑이라면 데몬이 다시 떠도 상한이 깨지지 않는다(P4). 국면·계획·한도 쪽은 이미 `BG-2` 가 같은 상태를 승인했다(P3). 재기동한 데몬은 죽은 데몬이 있던 세계를 그대로 복원할 뿐이고, 새로 여는 축이 없다.

## 3. 규칙 (권고안 A — 결정론)

1. **브리핑 기록 (`gui/main/premarket.ts::runPremarket`).** `currentRun` 에 `sharesDaemon: boolean` 을 더한다. 값은 **`collectGateInput` 이 모은 `input.daemonRunning` 그 자체**다. 게이트·소요 상한(`premarketTimeoutMs(input)`)과 같은 판독값이어야 한다(`BG-2` 규칙 32 승계). ⛔ `daemonRunning()` 을 다시 재지 마라. 실행이 끝날 때까지 **바뀌지 않는다** — 데몬이 죽어도 `true` 로 남는다. 근거가 *"상한이 ×3 으로 잡혔다"* 는 spawn 시점의 사실이기 때문이다. `finally` 에서 `currentRun = null` 이 되면 함께 사라진다(현행 그대로).
2. **훅 (`daemonControl.ts`).** 공존 여부를 묻는 훅을 하나 더 둔다. `premarketSharesDaemon: () => boolean`, 기본값 `() => false`. `registerPremarket` 이 `() => running && currentRun?.sharesDaemon === true` 를 등록한다. 기존 `setPremarketProbe` 의 시그니처를 넓혀도 되고 setter 를 하나 더 둬도 된다(구현자 선택). 단 **기존 호출 `setPremarketProbe(() => true)`(테스트 `G-AG16` 등)는 고치지 않아도 "공존 아님"으로 읽혀야 한다** — 기본값이 fail-closed 다.
3. **판정 함수 (순수 · export).** `premarketStartVerdict({ busy, sharesDaemon }): 'ALLOW' | 'BLOCK'`
   - `busy !== true` → `ALLOW`
   - `busy === true && sharesDaemon === true` → `ALLOW`
   - 그 밖(`sharesDaemon` 이 `false`·`undefined`·그 밖의 값) → `BLOCK`
   ⛔ `=== true` 를 truthy 로 느슨하게 하지 마라(`G-BG11` 의 `allowDaemon === true` 와 같은 결).
4. **① `startDaemon` 의 브리핑 409.** `premarketBusy()` 단독 조건을 `premarketStartVerdict(...) === 'BLOCK'` 으로 바꾼다. 남는 경우의 문구는 이렇게 바꾼다. *"장전 브리핑이 데몬 없이 시작돼 소요 상한이 단독 속도 기준입니다 — 지금 기동하면 브리핑이 느려져 상한에 잘리고 오늘 계획이 만들어지지 않습니다. 브리핑이 끝나면 기동하십시오."* ⛔ *"반쪽 계획"* 을 남기지 마라(P3 — 거짓). ⛔ 분 단위 리터럴을 넣지 마라(넣고 싶으면 `PREMARKET_MAX_MINUTES` 에서 파생한다). ⛔ 정지 지시 0건.
5. **② 편성 락 면제 — 래퍼 1개.** `checkStartBlocked` 본문은 **바꾸지 않는다**. 이 함수는 파일만 보고 판정하고, in-process 플래그를 섞지 말라는 규약이 `daemonControl.ts:191-192` 에 있다. 대신 `effectiveStartBlocked(dataRoot)` 를 만든다. `const b = checkStartBlocked(dataRoot)` 를 받아서, `b?.reason === AUTO_START_DEFER_REASON` 이고 `premarketStartVerdict({ busy: premarketBusy(), sharesDaemon: premarketSharesDaemon() }) === 'ALLOW'` 이고 `premarketBusy() === true` 이면 `null` 을 돌려주고, 그 밖에는 `b` 를 그대로 돌려준다.
   - 소비자는 **`buildStatus` 의 `startBlocked`**(배너·버튼)와 **`startDaemon` 첫 줄** 두 곳이다.
   - ⛔ **다른 사유는 면제하지 않는다** — 재배치 실행 중(`sync-state` 커밋 포함)·모드·주소 불일치·필수 키 누락·`live` 는 래퍼가 그대로 통과시킨다.
6. **자동 START 경로는 바꾸지 않는다 (`tickAutoStart`).** 원래의 `checkStartBlocked` 와 `premarketRunning()` 지연을 그대로 쓴다. 지연 사유가 수동 409 사유를 **포함하거나 같은** 쪽으로만 갈라지므로 슬롯이 소비되는 결함(`T3`)이 다시 생기지 않는다. 면제되는 경우에도 자동 경로는 브리핑이 끝날 때까지 지연할 뿐이다(Q4).
7. **엔진·limiter·렌더러는 0줄이다.** 렌더러의 `canStart` 는 이미 `startBlocked` 를 보므로 규칙 5 만으로 버튼이 살아난다.

## 4. 불변식

- **면제는 "데몬과 함께 시작된 브리핑"에만 적용된다.** 데몬 없이 시작된 브리핑(08:00 자동 1단계 대부분 · `AH` C-2 경고를 받고 사용자가 고른 장중 실행)은 현행 409 그대로다.
- 자동 START 지연 사유 ⊇ 수동 START 409 사유. 거꾸로 되면 자동 경로가 `'failed'` 로 슬롯을 소비한다.
- `checkStartBlocked` 는 파일만 보고 판정한다(배너가 거짓을 말하지 않는다).
- 재배치 락·`sync-state` 커밋 중 기동 금지는 면제하지 않는다(손절선 상향 유실 축).
- 손실 한도 대입은 지금처럼 **기동 1곳 + 규칙 31 의 1회 강화 1곳뿐**이다. 이 스펙은 엔진을 바꾸지 않는다.
- 손절 우선(§6.1)·손절선 하향 금지는 이 스펙과 무관하며 그대로다.

## 5. 남는 위험 (수용 여부는 §9)

| # | 위험 | 확률·대가 |
|---|---|---|
| RS1 | 면제 중 편성 락을 쥔 프로세스가 브리핑 자식이 **아닐** 수 있다. 데몬이 죽은 사이에 사용자가 CLI 로 `core-monthly`·`build-plan` 을 직접 띄우면 그 프로세스는 `exclusive` 역할이고, 데몬과 같이 돌면 칸 공유가 깨진다 | 그 순간 브리핑 자식은 락을 못 얻어 곧 죽는다. 사람이 장중 복구 도중 CLI 를 따로 쳐야만 생긴다. 대가는 일부 tick 의 시세가 `EGW00201` 로 빠지는 것이고, 감시 0 보다는 낫다(Q3) |
| RS2 | 데몬 없이 시작된 장중 브리핑 도중의 START 는 여전히 ≤ 10분 409 다 | `AH` C-2(`watchGapRisk`)가 실행 전에 경고한 구간이고, 사용자가 고른 것이다(Q2) |
| RS3 | 아침 1단계는 성공하고 2단계가 실패한 날 장중에 다시 돌리면, 재기동한 데몬이 `decide-regime` 의 rename **전에** 부팅해 아침 국면으로 한도가 고정될 수 있다 | 죽은 데몬이 갖고 있던 값과 같다 — 회귀가 아니다 |

## 6. CLAUDE.md 재발 방지 조항 점검

| 조항 | 충돌 | 판단 |
|---|---|---|
| `AG`·`BG-3` 아침 순서(08:00 → 08:55 → 09:03 → 09:20) · 09:00 이후 미루기 금지 · 시각 리터럴 금지 | 없음 | 자동 경로를 바꾸지 않는다 · 리터럴 0 |
| `AG` *"⛔ `premarketRunning()` 을 자동 START 의 지연 사유에서 빼지 마라 … `startDaemon` 409 와 짝"* | **문구만** | 지연 사유는 그대로다. "짝" 관계가 *"지연 ⊇ 409"* 로 좁아지고, 의미 서술(*"1단계 중 기동 금지 — 국면으로 손실 한도를 고정한다"*)은 P3·P4 로 근거가 바뀐다 → **Q5** |
| `AG` 달력 오판일 무장(`armAutoStartToday`) · `startDaemon` 직접 호출 금지 | 없음 | 손대지 않는다 |
| `BG-2` 임대 없이 데몬 가동 중 KIS 경로 금지 · 데몬 가동을 브리핑 거부 사유로 되살리지 마라 | 없음 | 데몬은 owner 다 · 브리핑 게이트는 손대지 않는다 |
| `BC` 자동 START 성공은 60초 생존 확인 뒤 | 없음 | 수동 경로라 해당 없음 · 자동 경로 무변경 |
| `BH` 1단계 재시도는 `premarket.mjs` 소유 · 마감은 선택된 상한에서 파생 | 없음 | 면제되는 브리핑은 상한이 이미 ×3 이다(P4) — 마감 파생이 그대로 성립한다 |
| `AH` 게이트 순서 `BUSY → TODAY_PLAN → UNKNOWN_POSITIONS → DEADLINE` | 없음 | `evaluatePremarketGate` 0줄 |
| `AU-4` 상태 동기화는 START 경로에 넣지 마라 | 없음 | 재배치 락 면제 0 |
| `BB` 다른 PC 가드 위치·사유 | 없음 | 데몬 부팅 0줄 |
| 확정 결정 *"재배치와 데몬은 동시에 뜨지 않는다"* | 없음 | 재배치 락 면제 0 |
| `S2` *"screen-candidates 락 배선을 지우지 마라 · 데몬 거부의 면제는 guest 뿐"* | 없음 | 배선은 그대로다. GUI 면제도 guest 브리핑일 때만 적용된다(RS1 이 그 경계) |
| `daemonPid.mjs` *"편성 락으로 데몬 기동을 fail-closed 하지 마라"* | 없음 | 같은 방향(완화)이다 |

## 7. 토큰·비용 영향

- LLM 호출: **+0회/일**(GUI main 룰 · 제1원칙 무영향).
- KIS: **+0**. 재기동 부팅 호출은 어떤 수동 START 와도 같고, 칸 공유는 `BG-1` 규칙 그대로다.
- 제0원칙: 비용 변화 없음.

## 8. 게이트 (`scripts/test-gate.mjs` · ID `G-BW1~`)

규약: 값 단언 + 소스 grep 을 함께 둔다 · async 는 `await check(...)` · **역주입은 exit code 로만 판정한다** · 함수 경계 구분자는 진짜 줄바꿈이다.

| ID | 내용 |
|---|---|
| **G-BW1** 판정표 | `premarketStartVerdict` 진리표 — `{false,*}`→ALLOW · `{true,true}`→ALLOW · `{true,false}`·`{true,undefined}`·`{true,'yes'}`·`{true,1}`→BLOCK |
| **G-BW2** `startDaemon` 실경로 | 기존 `withNoSpawn` 하네스를 쓴다. ⓐ busy=true · 공존 훅 미등록(기본값) → 409 이고 문구에 `반쪽 계획` 0건 · `logs/` 미생성. ⓑ busy=true · 공존=true → 브리핑 409 가 아니다(spawn 스텁에 도달한다) |
| **G-BW3** 편성 락 래퍼 | `state/build-plan.pid` = 살아 있는 pid(`process.pid`). ⓐ busy+공존 → `buildStatus().startBlocked === null` 이고 `startDaemon` 이 편성 사유로 409 를 내지 않는다. ⓑ 공존 아님 → `startBlocked.reason === '계획 편성 실행 중'`(현행). ⓒ busy+공존이어도 `rollover.pid` 가 살아 있으면 `'재배치 실행 중'` 409 — 면제가 다른 사유로 번지지 않는다 |
| **G-BW4** 자동 경로 무변경 | busy+공존 훅을 등록한 채 08:55 `tickAutoStart` → `'deferred'`. 소스 grep: `tickAutoStart` 본문에 `effectiveStartBlocked`·`premarketStartVerdict` 0건 · `checkStartBlocked(`·`premarketRunning()` 그대로 |
| **G-BW5** 원천 단일 | `runPremarket` 본문에서 `sharesDaemon` 대입의 오른쪽이 `input.daemonRunning` 이다 · 본문에 `daemonRunning(` 호출 0건(`collectGateInput` 만 잰다) |
| **G-BW6** 파일 판정 순수성 | `checkStartBlocked` 본문에 `premarketBusy`·`premarketRunning`·`premarketSharesDaemon` 0건 |
| **G-BW7** 역주입(exit code) | ① 술어를 `ALLOW` 고정 → G-BW1·G-BW2ⓐ 빨강 ② `=== true` → truthy → G-BW1 빨강 ③ 래퍼가 모든 사유를 면제 → G-BW3ⓒ 빨강 ④ `tickAutoStart` 를 새 술어로 교체 → G-BW4 빨강 ⑤ `sharesDaemon` 을 `daemonRunning(roots.data)` 재판독으로 교체 → G-BW5 빨강. 다섯 개 모두 `test-gate` exit ≠ 0 을 확인한다 |

- 기존 `G-AG16` 은 **고치지 않고 초록이어야 한다**(규칙 2 의 fail-closed 기본값이 그것을 보장한다).
- limiter 칸 공유는 새 게이트를 만들지 않는다 — `G-BG5` 시나리오 3 이 이미 잠근다.

## 9. 사용자 판정 (Q1~Q5)

| # | 질문 | 선택지 | 권고 |
|---|---|---|---|
| **Q1** | 해결안 | **A**(데몬과 함께 시작된 브리핑만 면제) / B(대기 기동 예약) / A+B / 현행 유지 | **A** — 공백이 반응 시간으로 줄고 새 축을 열지 않는다. B 는 A 보다 크면서 ≤7분 공백이 남는다 |
| **Q2** | 면제 범위 | **데몬과 함께 시작된 브리핑만** / 정규장(REGULAR) 중 모든 브리핑 | **함께 시작된 브리핑만** — 데몬 없이 시작된 브리핑은 10분 상한이 깨져 오늘 계획을 잃는다. 그 구간은 `AH` C-2 가 미리 경고한다(RS2) |
| **Q3** | RS1(CLI 편성이 락을 쥔 경우) | **수용** / 락 파일에 역할 기록(`daemonPid.mjs`·GUI 사본·`G-M33` 확장) | **수용** — 사람이 장중 복구 도중 CLI 를 따로 쳐야만 생기고, 대가도 감시 0 보다 작다 |
| **Q4** | 자동 START 경로 | **무변경**(브리핑 동안 지연) / 같은 술어로 통일 | **무변경** — 지연 ⊇ 409 라 안전한 방향이다. `AG` 조항의 금지문이 그대로 성립한다. 면제되는 경우가 자동 경로에 오는 일은 드물다(08:00 이전에 수동 기동한 데몬이 1단계 도중에 죽은 경우) |
| **Q5** | CLAUDE.md `AG` 조항 문구(BW **종결 커밋**에서 고친다 · 지금 고치지 않는다) | 갱신 / 유지 | **갱신** — `… · startDaemon 409 와 짝` 을 `… · 지연 사유 ⊇ startDaemon 409(BW — 데몬과 함께 시작된 브리핑 도중의 수동 START 는 409·편성 락 면제 · 면제 근거는 국면이 아니라 spawn 시점의 소요 상한)` 로 바꾸고, *"기동 시 국면으로 손실 한도를 고정한다"* 는 `BG-2` 규칙 31 로 해소됐다고 적는다 |

**판정 (2026-10-13 사용자):** Q1 **A** · Q2 **데몬과 함께 시작된 브리핑만** · Q3 **수용** · Q4 **무변경** · Q5 **갱신**(종결 커밋에서) — 전부 권고안.

## 10. 배정

| 작업 | 담당 |
|---|---|
| `gui/main/premarket.ts`(규칙 1·2 등록) · `gui/main/daemonControl.ts`(규칙 2~5) · `test-gate` `G-BW1~7` | `trading-engineer` |
| 화면 | 없음(렌더러 0줄 — 규칙 7) |
| 리뷰(`race:`·`stoploss:`·`ratelimit:` 축) | `code-reviewer` |
| 종결 시 CLAUDE.md `AG` 조항(Q5) · `BG` 스펙 §9 Q6 행에 *"→ BW 로 해소"* 1줄 · 백로그 · STATUS · 아카이브 | 종결 세션(구현자) — 커밋은 사용자가 요청할 때 `git-release-manager` |

## 11. 검증

1. `node scripts/test-gate.mjs` — `G-BW1~7` 초록 · 역주입 5건이 exit ≠ 0 · 기존 `G-AG16`·`G-BG5`·`G-BG11` 초록.
2. `npm --prefix gui run build:main` · `build:renderer` 통과.
3. 실물 확인은 **요구하지 않는다** — 엔진·limiter 는 0줄이고, 데몬이 guest 도중에 기동하는 경로는 `G-BG5` ③이 실프로세스로 잰다. 재현이 필요하면 `STOCK_ROOT` 를 임시 디렉터리로 돌린 드라이런에서 한다(실제 `plan-<오늘>.json` 을 쓰는 함정 — CLAUDE.md).
