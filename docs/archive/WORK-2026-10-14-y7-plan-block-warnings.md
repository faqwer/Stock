# 스펙: 후보 Y-7 — 계획 경고(`plan.warnings[]` severity `block`)를 텔레그램·GUI 배너로 알린다

> 상태: ✅ **종결 2026-10-19 — 정상일 회귀 실물 확인(사용자: 2단계 완료 텔레그램 기존대로 수신) · 커밋 `e8496ce`** · 이전: 구현·리뷰 완료(차단 0) · 커밋 — §Q 7건 전부 ★ 수용(사용자 2026-10-14) · ⏳ 다음 거래일 정상일 회귀(§7) → 아카이브
> ⚠️ 리뷰 반영: G-AH3 의 제외는 **`readTodayPlanBlocks` 함수 본문 경계**다(⛔ 주석 표식 제외 금지 — 표식 하나로 `collectGateInput` 안 판독이 통과했다 · 역주입 확인).
> 근거 절: [백로그 Y-7](WORK-NEXT-backlog.md) · [스펙 ③ §4.3](archive/WORK-2026-08-30-strategy-engine-03-monthly-track.md) (`block` = 알림 축 · apply-plan 게이트 아님) · [BK 텔레그램 규약](archive/WORK-2026-10-13-bk-telegram-readability.md) §4
> **표시 축 전용이다.** 매매 판정·계획 내용·경고 생산자·스키마·미러 변경 0.

### 목적
오늘 계획 파일에 실린 `severity: 'block'` 경고를 **기존 2단계 완료 텔레그램 1건 안에** 싣고, GUI 고정 헤더 배너로 그날 내내 보인다.

---

## 0. 사용자 판정 (2026-10-14 · 재추론 금지)

1. **Y-7 을 장전 브리핑 재개(보류)에서 분리해 지금 착수한다.** 백로그 Y-7 절의 *"남은 Y-7 은 … 장전 브리핑 재개(보류)와 같은 자리에서 정한다"*(2026-09-14 판정 9 부기)를 **이 결정이 뒤집는다.** 근거: 경고 생산자는 **룰 경로**(`build-plan`)이고 룰 파이프라인은 보류 대상이 아니다(CLAUDE.md) — LLM 경로 재개와 무관하게 오늘도 `block` 이 생긴다.
2. **소비자는 텔레그램 + GUI 배너 둘 다.**

⚠️ Y-5 비결합 판정(판정 9 본문 — *"Y-5 와 묶지 않는다"*)은 **그대로다.** 이 스펙은 장후 경로를 건드리지 않는다.

---

## 1. 사실 (착수 실측 2026-10-14 · 코드 판독)

### 1.1 `block` 생산자 — 백로그 전제를 고친다

| 생산자 | 시점 | 계획 파일 도달 | 현재 사용자 도달 |
|---|---|---|---|
| `scripts/build-plan.mjs:654-662` `CORE_CYCLE_SKIPPED`(코어 보유 시세 실패) | 장전 2단계 | ✅ `warnings` 첫 원소(`:1194`) · DOWNTREND·빈 슬롯 게이트 **앞**이라 빈 계획에도 실린다 | ❌ |
| `scripts/core-monthly.mjs:764-772` `CORE_FACTOR_STALE`(스냅샷 달 불일치 · 재시도 창 밖이면 block) | 장전 2단계 — `loadCoreSnapshot` 을 `build-plan.mjs:1311-1312` 가 부른다 | ✅ (DOWNTREND·활성 전략 0·빈 슬롯 0 이면 그 전에 반환 → 미도달) | ❌ |
| `scripts/core-monthly.mjs:796-805` `CORE_FACTOR_STALE`(미소비인 채 재시도 창 초과) | 〃 | ✅ 〃 | ❌ |
| `scripts/core-monthly.mjs:637-639` `CORE_MASTER_STALE` block · `:695-701` `CORE_FACTOR_STALE` block(커버리지 미달) | **장후** 단계 A(`maybeMonthlyCoreRefresh`) | ❌ **계획에 안 간다** — `main()` 의 stdout + 실패 텔레그램(`:972-988`)이 유일한 관측 지점 | ✅ 이미 해소(백로그 판정 9) |
| LLM 경로(`trade-strategist`) | 보류 | 화이트리스트 code 에 임의 severity 가능 | — |

→ **백로그의 *"`core-monthly.mjs:638` `CORE_MASTER_STALE` block 은 계획 경고"* 는 틀렸다** — 장후 산출물이고 이미 알린다. 장전 소비자가 다룰 `block` 은 **`CORE_CYCLE_SKIPPED` · `CORE_FACTOR_STALE`(장전 2분기)** 이고, 소비자는 code 가 아니라 **severity 로** 고른다(LLM 경로·미래 code 자동 포함).

### 1.2 검증·형식
- `apply-plan.mjs:277-302` — `warnings` 는 배열 필수 · 원소 `{ code(화이트리스트 VALID_WARNING_CODES), severity ∈ block/warn/info, message 비어 있지 않은 문자열, at ISO UTC, tickers? }`. `block` 이어도 계획을 막지 않는다(ARCH §4.2 `warnings` 절). 저장은 초안 그대로 → **계획 파일의 `warnings` 는 검증 통과본이다.**
- ARCH §4.2 예시 `"warnings": []`.

### 1.3 런타임 소비자 0건 — 재확인
`engine/`·`gui/main`·`gui/renderer/src`·`frontend/src` 에서 `warnings`/`severity` 일치는 전부 **다른 축**(`risk.mjs` 손실한도 문자열 · `state.mjs` 전략 해석 · `gui/main/settings.ts`·`envFile.ts` 설정 저장 경고). `plan.warnings` 판독 0건. `scripts/premarket.mjs` 도 `plan.warnings` 를 읽지 않는다(`:508-534` 는 `candidates`·`screening` 만).

### 1.4 텔레그램 경로
- `scripts/premarket.mjs:334-345` `notify(lines)` — best-effort(실패·예외는 stderr 1줄 · 결과 무변경). `sendText`(`engine/notify/telegram.mjs`)가 **parse_mode 없음 · 4096자 초과는 앞을 남기고 `…(N자 잘림)`**(`:37 · :135-150`)을 이미 소유한다.
- `notify(` 호출부는 3곳: 1단계 완료 `:411` · **2단계 완료 `:523`** · 실패 `:592`.
- 2단계 완료 알림은 **2단계 성공 1회당 1건**이다. 같은 날 2단계 재실행은 ① GUI 게이트 `TODAY_PLAN`(`gui/main/premarket.ts:245`) ② 데몬 가동 중 `DAEMON_PLAN_EXISTS`(`premarket.mjs:576-578`)로 막히고, 남는 것은 데몬 미가동 중 CLI 수동 재실행뿐(그때도 기존 동작상 완료 알림 1건/실행).

### 1.5 GUI 경로
- 배너 자리: `TabShell` 의 `banners` 슬롯(`gui/renderer/src/App.tsx:396-412`) — 고정 헤더라 **어느 탭에서도 보인다**. 비면 접힌다. (`SafetyBanners` 는 웹 쪽 이름 · GUI `App.tsx` 는 인라인 배너를 이 슬롯에 둔다.)
- 원천 IPC: `premarket:status`(`gui/main/premarket.ts:732-765`) · 렌더러 `usePremarket` 15초 폴링(`hooks/usePremarket.ts:114`) · 타입 사본 `usePremarket.ts:65` `PremarketStatus`.
- main 은 이미 오늘 계획 경로를 안다(`todayPlanPath` `:309-311` · 날짜 판정 main 소유). 판독 문자열은 `scrub`(`./childProc`)을 거친다(`:408` 전례).
- ⚠️ AH 불변식 9(*"`todayPlanExists` 는 존재 검사뿐"* · `archive/WORK-2026-09-15-ah-intraday-briefing.md:576`)는 **게이트 입력**에 대한 규약이다 → 새 판독은 **게이트 입력 밖**에 둔다(규칙 G3).

### 1.6 웹
계획 파일은 로컬 전용이다 — 미러가 올리는 것은 `watchlist` 행(`engine/mirror/map.mjs:156`)·신호 메타뿐이고 `warnings` 를 담는 테이블·컬럼이 없다. **웹 원천 0** → Q2.

---

## 2. 변경 대상

| 파일 | 변경 |
|---|---|
| `scripts/premarket.mjs` | ① 순수 export `planBlockWarnings(plan)` 신설 ② 2단계 완료 알림 배열을 순수 export `stage2DoneLines({...})` 로 **옮기고**(문구 무변경) block 분기 추가 ③ `runStage2` 는 `notify(stage2DoneLines(...))` 1회 |
| `gui/main/premarket.ts` | export `readTodayPlanBlocks(dataRoot, cal, now)` 신설 · `PremarketStatus` 에 `todayPlanBlocks` 필드 · IPC 응답에 싣는다 |
| `gui/renderer/src/hooks/usePremarket.ts` | `PremarketStatus` 타입 사본에 같은 필드 |
| `gui/renderer/src/App.tsx` | `banners` 슬롯에 계획 경고 배너(기존 배너 클래스 재사용) |
| `scripts/test-gate.mjs` · `docs/COMMANDS.md`(필요 시) | `G-Y7a~h` |
| `docs/ARCHITECTURE.md` §4.2 `warnings` 절 | 1줄 — *"`block` 의 소비자: 2단계 완료 텔레그램(`premarket.mjs::stage2DoneLines`) · GUI 배너(`premarket:status.todayPlanBlocks`)"* |
| `docs/WORK-NEXT-backlog.md` | Y-7 절·표 행 갱신(이 스펙 작성 시 반영함) |

**비범위:** `build-plan`·`apply-plan`·`core-monthly`·`engine/` 전부(경고 생산·검증·code 화이트리스트 무변경) · 미러·마이그레이션 · 웹(Q2) · `warn`/`info` 표시(Q4) · 2단계 **실패** 알림(Q3) · 1단계 알림 · 장후 경로(Y-5) · 배너 닫기 버튼(Q7).

---

## 3. 규칙 (결정론)

### 3.1 공통 술어
1. **block 판정 = `w !== null && typeof w === 'object' && w.severity === 'block'`.** code 로 고르지 않는다. 사본은 2벌(`premarket.mjs::planBlockWarnings` · `gui/main/premarket.ts::readTodayPlanBlocks`) — TS 가 `.mjs` 를 import 하지 않는 계층 경계(`premarket.ts:354-356` 전례)라 사본을 허용하고 게이트 `G-Y7g` 가 두 술어의 리터럴 일치를 잰다.
2. 원소 출력 shape = `{ code: string, message: string }`. `code`·`message` 가 문자열이 아닌 원소는 건너뛴다(apply-plan 이 보장하므로 방어일 뿐 · ⛔ 기본 문구로 메우지 마라).
3. 순서 = 계획 `warnings` 배열 순서 그대로. 중복 제거 없음(같은 code 2건이면 사실 2건이다).

### 3.2 텔레그램 (`scripts/premarket.mjs`)
4. `planBlockWarnings(plan)`: `Array.isArray(plan?.warnings)` 가 아니면 `[]`(이 시점의 계획은 apply-plan 통과본이라 실제로는 도달 불가 · 알림 축이 2단계를 실패시키지 않게 하는 방어).
5. `stage2DoneLines({ regimeLabel, candidateCount, allowNewEntry, totalBudgetKRW, skipped, daemonUp, today, blocks })` — **`blocks.length === 0` 이면 오늘의 `:523-534` 배열과 바이트 동일**(회귀 0 · `G-Y7b` ⓐ).
6. `blocks.length ≥ 1` 이면 (BK §4.1 "같은 빌더가 결과로 등급을 고른다" · §4.2 줄 구조):
   - 1줄: `⚠️ 장전 2단계 경고 ${n}건 — ${regimeLabel} · 후보 ${candidateCount}종목` (Q1)
   - 2줄: `계획의 일부 편성이 막혔습니다. 보유 종목 손절 감시는 영향받지 않습니다.`
   - 3줄: 기존 예산 줄 / 신규 진입 금지 줄 그대로
   - 4줄: 기존 `→ 계획을 확인하세요. …` 줄 그대로(daemonUp 분기 유지)
   - 빈 줄 · 경고마다 `· ${redactPaths(message, PATH_ROOTS)}` 한 줄
   - 빈 줄 · 꼬리 `${today.slice(5)} · 코드 ${고유 code 들을 등장 순 ' · ' 결합}` (BK Q4 — 내부 코드는 꼬리 줄에만)
   - 면책 줄 그대로 맨 끝.
7. **발송은 기존 `notify` 1회뿐이다.** ⛔ 경고용 `notify`/`sendText` 를 새로 부르지 마라 — 손절 경보와 같은 채널이고, 별도 발송은 재실행·실패 경로마다 중복 축을 새로 만든다. 그래서 **래치·마커가 필요 없다**: 중복의 단위가 기존 "2단계 성공 1회 = 알림 1건" 에 그대로 묶인다(§1.4).
8. 4096자 초과는 `sendText` 가 소유한다(앞을 남기고 `…(N자 잘림)` · 분할 금지). ⛔ 여기서 자르거나 줄 수를 제한하지 마라(사본이 생긴다).
9. `stage2DoneLines` 는 순수 함수다 — `runningDaemonPid()`·파일 판독·`Date` 를 부르지 않는다(인자로 받는다). `regimeLabel` 은 호출부가 `regimeKo(ctx.regime)` 로 넘긴다.
10. `planBlockWarnings`·`stage2DoneLines` 가 던지면? 둘 다 순수·방어적이라 던질 경로가 없어야 한다. `notify` 의 try 는 `sendText` 만 감싸므로, **호출 인자 구성은 `runStage2` 의 기존 위치(계획 판독 뒤 · `emitResult` 앞)** 에 둔다 — 여기서 예외가 나면 기존 `main` catch 가 "2단계 실패" 로 접어 **계획이 이미 저장된 날 실패 알림이 나가는 거짓**이 된다. ⇒ 규칙 4·2 의 방어(비배열 → `[]` · 비문자열 원소 건너뜀)가 이 거짓을 막는 장치이고, `G-Y7a` 가 손상 입력 전부에서 **던지지 않음**을 단언한다.

### 3.3 GUI main (`gui/main/premarket.ts`)
11. `readTodayPlanBlocks(dataRoot, cal, now): Array<{code,message}> | null`
    - 경로 = `todayPlanPath(dataRoot, cal, now)`(⛔ 날짜 계산 사본 금지).
    - 파일 없음(`ENOENT`) → `[]`.
    - 그 밖의 읽기 실패 · JSON 파싱 실패 · 객체 아님 · `warnings` 가 배열 아님 → **`null`(미지)**. ⛔ `[]` 로 접지 마라(미지를 "경고 없음" 으로 접는 것은 이 리포가 반복해서 금지한 유형이다).
    - 그 밖 → 규칙 1·2·3 으로 거른 배열 · `code`·`message` 는 `scrub()` 을 거친다.
    - **읽기 전용** — 쓰기·삭제·rename 0.
12. IPC `premarket:status` 응답에 `todayPlanBlocks: readTodayPlanBlocks(roots.data, cal, now)` 를 싣는다(같은 `now`).
13. ⛔ **`collectGateInput`·`GateInput`·`evaluatePremarketGate`·`watchGapRisk` 에 넣지 마라**(AH 불변식 9 · 게이트 순서 `BUSY → TODAY_PLAN → UNKNOWN_POSITIONS → DEADLINE → 허용` 불변). `todayPlanExists` 는 계속 `existsSync` 만이다.
14. 판독 비용: 15초 폴링마다 계획 JSON 1회(수 KB · 로컬 디스크 · KIS·네트워크 0).

### 3.4 GUI 렌더러
15. 배너 위치 = `App.tsx` `banners` 슬롯(고정 헤더 · 모든 탭). 새 탭·카드 아님.
16. 표시 조건(렌더러는 **값만 본다** — 날짜·시각·달력·severity 판정 0):
    - `premarket.status` 가 없음(로딩·IPC 오류) → 표시 없음.
    - `todayPlanBlocks === null` → `⚠️ 오늘 계획 파일을 읽지 못해 계획 경고를 확인할 수 없습니다.` (Q6)
    - `todayPlanBlocks.length ≥ 1` → 머리 `⚠️ 오늘 계획에 차단 경고 ${n}건 — 보유 종목 손절 감시는 영향받지 않습니다.` + 경고마다 `message` 한 줄. code 는 `title` 속성(툴팁)으로만.
    - `[]` → 표시 없음.
17. 스타일은 기존 배너 클래스(`sharedStyles.dryRunBanner` 또는 `stateError` 중 디자이너 선택) 재사용 · ⛔ hex/rgb 리터럴 · ⛔ `--space-*`(GUI 에 없다).
18. 배너는 행동 버튼을 갖지 않는다(START/STOP·브리핑 실행 유도 0 · 정지 지시 문구 0).

### 불변식
- 계획 파일·경고 생산·apply-plan 검증·데몬 판정 **변경 0**. 경고는 무엇도 막거나 바꾸지 않는다.
- 텔레그램 발송 횟수 **+0**(기존 2단계 완료 1건에 줄을 더할 뿐). block 0건인 날의 알림은 바이트 동일.
- 알림 실패·판독 실패는 2단계 결과(`emitResult`·exit code)를 바꾸지 않는다.
- 날짜 판정은 main 소유 · 렌더러는 표시만.
- 아침 순서·`STAGE_TIMES`·`evaluatePremarketGate` 순서 무변경 · 새 시각 리터럴 0.
- 미지(`null`)를 `[]` 로 접지 않는다.

---

## 4. 토큰·비용 영향
- LLM **+0회/일** · KIS **+0** · Supabase **+0** · 텔레그램 발송 **+0건/일** · 마이그레이션 **불필요**(계획 파일 스키마 무변경 · 기존 파일 그대로 읽힌다).

---

## 5. 배정

| 작업 | 담당 |
|---|---|
| `premarket.mjs` `planBlockWarnings`·`stage2DoneLines` 추출·분기 · `G-Y7a~d` | `trading-engineer` |
| `gui/main/premarket.ts` `readTodayPlanBlocks` + IPC 필드 · 렌더러 타입 · `App.tsx` 배너 · `G-Y7e~h` · `build:main`·`build:renderer`·`npx tsc --noEmit` | `dashboard-designer` |
| ARCH §4.2 1줄 | `trading-engineer` |
| 리뷰(역주입 재현 포함) | `code-reviewer` |
| 커밋 | `git-release-manager`(사용자 요청 시) |

두 작업은 독립이다(공유 파일 0 · 술어 일치는 `G-Y7g` 가 잰다).

---

## 6. 게이트 초안 (`G-Y7*` · 판정은 exit code 만)

소스 grep 은 주석 제거 후 · 함수 본문 경계는 **진짜 줄바꿈** 구분자(CLAUDE.md `Z-1`). GUI 값 단언은 `gui/dist/main/premarket.js`(기존 `test-gate.mjs:11810` 방식 · `build:main` 선행).

| ID | 성질 | 소스 grep | 값 단언 |
|---|---|---|---|
| G-Y7a | 술어·방어 | — | `planBlockWarnings`: block/warn/info 혼합 → block 만 순서 유지 · `warnings` 부재/`null`/객체/문자열 → `[]` · 원소 `null`·숫자·message 비문자열 → 건너뜀 · **모든 손상 입력에서 던지지 않음** · 같은 code 2건 → 2건 |
| G-Y7b | 회귀 0 · 등급 분기 | — | ⓐ `blocks: []` → 오늘 문구 배열과 **동일**(daemonUp 참/거짓 · allowNewEntry 참/거짓 4조합 · 기대값은 현행 `:523-534` 에서 옮긴 리터럴) ⓑ blocks 1건 → 1줄 첫 글자 `⚠️` · 1줄에 `경고 1건` · 본문에 message · 꼬리 줄 `코드 CORE_FACTOR_STALE` · **1·2줄에 code 0** · 면책이 마지막 줄 ⓒ 같은 code 2건 → 꼬리 code 1회 |
| G-Y7c | 발송 +0 | `premarket.mjs` 의 `notify(` 호출 정확히 3 · `sendText(` 정확히 1(`notify` 본문) · `runStage2` 본문에 `stage2DoneLines(` 1회 · `planBlockWarnings(` 1회 | — |
| G-Y7d | 경로 비노출 | `stage2DoneLines` 본문에 `redactPaths(` 존재 | `PATH_ROOTS` 의 루트 경로가 든 message → 결과 줄에 그 경로 0 |
| G-Y7e | main 판독 | `readTodayPlanBlocks` 본문에 `todayPlanPath(` · `scrub(` 존재 · `writeFileSync`·`renameSync`·`unlinkSync`·`rmSync` 0 | 임시 dataRoot: 파일 없음 → `[]` · 깨진 JSON → `null` · `warnings` 비배열 → `null` · 혼합 → block 만 · 어제 날짜 파일만 있음 → `[]` |
| G-Y7f | 게이트 독립(AH) | `evaluatePremarketGate`·`collectGateInput`·`watchGapRisk` 본문과 `GateInput` 선언에 `readTodayPlanBlocks`·`warnings`·`todayPlanBlocks` 0 · `todayPlanExists:` 값이 `existsSync(` | 기존 AH 게이트 그대로 초록 |
| G-Y7g | 술어 사본 일치 | 두 사본 본문에서 `severity === 'block'` 각 정확히 1 · 다른 severity 리터럴(`'warn'`·`'info'`) 0 | — |
| G-Y7h | 렌더러 표시 전용 | `App.tsx` `banners=` 블록에 `todayPlanBlocks` 존재 · `gui/renderer/src` 전역 `severity` 0 · 배너 블록에 `kstParts`·`isTradingDay`·`new Date`·`Date.now` 0 · 렌더러 타입 사본에 `todayPlanBlocks` 필드 | — |

**역주입**(각각 해당 게이트만 빨강 · exit≠0 확인 후 원복): ① 술어를 `severity !== 'info'` → Y7a·Y7g ② blocks 0건에도 2줄 삽입 → Y7b ③ 경고 전용 `await notify([...])` 1회 추가 → Y7c ④ `redactPaths` 제거 → Y7d ⑤ 깨진 JSON 을 `[]` 로 → Y7e ⑥ `collectGateInput` 에 `todayPlanBlocks` 추가 → Y7f ⑦ 렌더러에서 `w.severity === 'block'` 재필터 → Y7h ⑧ `planBlockWarnings` 에서 `Array.isArray` 방어 제거 → Y7a(던짐).

## 7. 검증 방법
- `npm --prefix gui run build:main` · `build:renderer` · `npx tsc --noEmit`(gui) · `node scripts/test-gate.mjs`(G-Y7 전건 ✅) · 역주입 ①~⑧.
- ⛔ **실물 확인 목적으로 실제 `state/plan-<오늘>.json` 에 가짜 경고를 넣지 마라** — 데몬이 매 tick 계획을 다시 읽는다. block 표시는 게이트(값 단언)로 갈음한다.
- 실물(다음 거래일 · 정상일 회귀만): 2단계 완료 텔레그램이 기존과 같은 문구(`📊` 머리) · GUI 헤더에 계획 경고 배너 없음. block 이 실제로 실린 날이 오면 텔레그램 `⚠️` 머리 + GUI 배너를 대조(🔬 대장에는 등록하지 않는다 — 발생일을 정할 수 없고 강제로 만들지 않는다).

---

## Q — 사용자 확인 · ✅ 2026-10-14 아래 7건 전부 ★ 수용

- **Q1 block 이 있는 날 2단계 완료 알림의 첫 글자.** ★ `⚠️`(BK §4.1 3번 "이상이지만 매매·감시는 계속" · 장후 정산 "일부 실패 ⚠️" 전례 — 새틀라이트 편성·손절 감시는 정상이고 월간 보유 편성만 빠진다). 대안 ⓑ `🚫`(규칙이 일부 작업을 막았다 — 단 2단계 자체는 성공이라 "차단" 머리는 브리핑 실패로 오독될 수 있다) · ⓒ `📊` 유지 + 본문에만(잠금화면 미리보기에서 경고가 안 보인다 — 이 스펙의 목적과 어긋남).
- **Q2 웹 표시.** ★ **GUI 만 · 웹 비범위.** 계획 파일은 로컬 전용이고 원격 원천이 없다(§1.6) — 웹에 띄우려면 미러 push + 새 컬럼/테이블 마이그레이션(스키마 v27)이 필요해 범위·리뷰 축이 커진다. "GUI ⊇ 웹" 규약은 웹에 있는 것이 GUI 에 있어야 한다는 방향이라 GUI 전용 표시는 규약을 어기지 않는다. 텔레그램이 밖에서 받는 경로를 이미 덮는다. 대안: 웹까지(별건 스펙 · 미러·마이그레이션 동반).
- **Q3 2단계 실패 알림에도 실을까**(build-plan 은 초안을 썼으나 apply-plan 거부 · 전원 제외 실패). ★ **싣지 않는다.** 그날은 계획이 없어 이미 `⚠️ 장전 브리핑 실패 — 신규 진입 0` 이 나가고, `CORE_FACTOR_STALE`·`CORE_CYCLE_SKIPPED` 는 상태 조건이라 다음 성공일에 다시 실린다. 실으려면 초안 판독 경로가 하나 더 생긴다.
- **Q4 표시 대상 severity.** ★ **`block` 만.** `warn` 에는 재시도 창 안의 `CORE_FACTOR_STALE`(장후 `core-monthly` 가 이미 알림) · `CORE_QUOTE_STALE`(자가 회복) 등 운영상 정상인 것이 섞여 매일 소음이 된다 — 거짓 경고가 진짜 경고를 죽인다. 대안: `warn` 도 GUI 배너에만(텔레그램 제외).
- **Q5 같은 block 의 날마다 반복.** 재시도 창을 넘긴 `CORE_FACTOR_STALE` 은 그 달 남은 거래일마다 계획에 실린다(강제 리밸런싱 전까지). ★ **매일 그대로 싣는다** — 발송 +0(기존 일일 알림의 줄)이고, 상태가 지속되는 동안(코어 예산 미사용) 계속 보이는 것이 맞다. 대안: 월 1회 래치(새 상태 파일 필요 · 숨김 위험 · YAGNI 로 비권장).
- **Q6 GUI 가 오늘 계획 파일을 못 읽을 때.** ★ 배너 한 줄 `오늘 계획 파일을 읽지 못해 계획 경고를 확인할 수 없습니다`(미지를 "경고 없음" 으로 접지 않는다 · 원자적 쓰기라 정상일엔 나지 않는다). 대안: 표시 없음(계획 유효성은 데몬·apply-plan 축이라 범위 밖으로 보는 입장).
- **Q7 배너 닫기(dismiss).** ★ **없음** — 수명이 그날 하루(내일은 다른 파일)이고 닫힘 상태를 저장할 자리를 만들지 않는다.

> 투자 자문 아님 · 모의투자 성과는 실거래를 보장하지 않는다(운영규칙 9).
