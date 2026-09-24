# 스펙: 후보 `AR` 축 ⓑ — 트레이 `종료` 시 **데몬 동반 종료**

- **상태:** ✅ **종결** — 구현·리뷰 3회·커밋 `3beb4fd` · 실측 2026-09-24(§11 · 하네스 + 사용자)
- **출처:** 백로그 `## 후보 AR` 축 ⓑ · 2026-09-23 사용자 확정 사항(§0-1)
- **선행:** 축 ⓐ `2728701`([아카이브 스펙](archive/WORK-2026-09-23-ar-tray-hide.md) — 트레이 메뉴·`quitting`·`before-quit`·`session-end` 의 소유자)
- **크기:** S — 코드 수십 줄(`gui/main/index.ts` + `gui/main/daemonControl.ts`) + 게이트 1건
- **토큰 영향:** LLM **+0회/일** · KIS **+0건/일**(정지는 기존 `stopDaemon` 재사용 — GUI STOP 버튼과 같은 경로)
- **비용 영향:** 0

---

## §0. 목적

트레이 `종료` 한 번으로 GUI 와 **이 GUI 가 띄운 데몬**을 함께 내리고, 그 밖의 종료(크래시·Windows 종료·설치 프로그램·기동 실패)는 오늘처럼 데몬을 건드리지 않는다.

### §0-1. 사용자 확정 사항 (2026-09-23 · ⛔ 재판단 금지)

1. 트레이 `종료` → 보유·시각과 무관하게 **항상** 확인 창 1회. 취소 = 아무것도 안 함.
2. 확인 문구는 **데몬 상태 3가지(`gui`·`none`·`external`)로 나눈다.** `gui` 문구에 *"데몬도 함께 종료되어 손절 감시가 멈춘다"* 를 싣는다.
3. 확인하면 **`stopDaemon`** 으로 데몬을 내린 뒤 앱을 끈다.
4. **`external` 데몬은 종료하지 않고 GUI 만 끈다.** (창을 숨겼다 다시 열어도 같은 프로세스의 같은 `child` 라 `gui` 로 남는다 — `external` 은 GUI **프로세스가 바뀐 뒤**에만 생긴다.)
5. 확인 **뒤 상태를 한 번 다시 읽고** 그 상태로 처리한다. 대화 상자 중 상태 변화를 다시 묻지 않는다 — 두 방향 모두 안전하다(그사이 데몬이 떴으면 재판독에 잡혀 함께 정지 · 죽었으면 정지할 것이 없다).
6. 정지 실패·지연 → `취소`(기본) / `GUI 만 종료` 두 버튼.

---

## §1. 사실관계 (코드 확인 · 2026-09-23)

| # | 사실 | 위치 |
|---|------|------|
| 1 | 트레이 `종료` 는 지금 `() => app.quit()` — GUI 만 끝난다 | `gui/main/index.ts:185` |
| 2 | 그 밖의 `app.quit()` 5곳(단일 인스턴스 `:34` · 렌더러 로드 실패 `:93` · 경로 실패 `:120`·`:128` · 기동 예외 `:201`) + `window-all-closed` `:210` | `index.ts` |
| 3 | `before-quit`·`session-end` 는 `quitting = true` 만 한다 | `index.ts:42-44` · `:67-69` |
| 4 | 데몬은 `detached: true` (백로그의 `:616` 은 옛 줄 · 현재 `:626`) | `daemonControl.ts:626` |
| 5 | `stopDaemon` 은 자기 `child` 만 정지 · 큐 STOP(8초) → 대기 30초 → `SIGTERM` 후 **종료 확인 없이** 반환(최악 약 38초) · 외부 pid 는 죽이지 않는다(pid 재활용) | `daemonControl.ts:761-777` |
| 6 | 상태 3분기(`child` 생존 → `gui` · `daemon.pid` 생존 → `external` · 없음)는 `buildStatus` 에 인라인이다 — `status.running` 의 원천 | `daemonControl.ts:413-429` |
| 7 | 데몬은 **거래일 15:40 이후에만** 스스로 끝난다 — 휴장일엔 안 끝난다 · **9/24·25 추석 휴장 + 26·27 주말** | `engine/daemon.mjs:1821-1827` · `engine/calendar.mjs:27-28` |

---

## §2. 판정

- **P1 — 트레이 `종료` 만 동반 종료.** 정지는 `before-quit` 이 아니라 **트레이 핸들러 안에서 `app.quit()` 전에** 끝낸다. `before-quit` 은 모든 종료 경로에서 불리고, 거기서 비동기 정지를 기다리려면 `preventDefault()` = **Windows 종료 차단**이다. 백로그의 *"`before-quit` 에서 `stopDaemon`"* 문장은 이것으로 대체된다. `session-end`·크래시·설치 프로그램·기동 실패 경로는 무변경·확인 창 없음(로그오프·재시작 시 데몬은 OS 가 세션 종료로 끝낸다 — 오늘과 같다).
- **P2 — 정지 실패는 알리고 고르게 한다.** 그냥 끄면 조용한 실패, 끄지 않기만 하면 트레이 종료가 막히는 덫. `GUI 만 종료` 를 골라도 데몬은 살아 **손절 감시가 계속된다**(ⓑ 이전 동작과 같아 자금 위험 없음). 이미 죽은 데몬 = 성공. ⛔ `stopDaemon` 본체의 타임아웃·순서를 바꾸지 마라(STOP 버튼과 공유).

---

## §3. 변경 대상

- `gui/main/daemonControl.ts`
  - `daemonRunState(dataRoot)` export — `buildStatus` `:413-429` 를 옮기고 `buildStatus` 가 부른다(⛔ 인라인 사본 금지)
  - `quitConfirmSpec(state)` export — 순수 함수 · 문구 소유자
  - `stopDaemonForQuit(roots)` export — `stopDaemon` + 종료 확인
  - ⛔ `startDaemon`·`checkStartBlocked`·`tickAutoStart`·`stopDaemon` 본체 diff **0줄**
- `gui/main/index.ts` — `onTrayQuit(roots)` · `종료` click 교체 · `dialog` import
- `scripts/test-gate.mjs` — `G-AR2`
- ⛔ `state/`·렌더러·`engine/`·`premarket.ts`·`postmarket.ts` 무변경 · **마이그레이션 불필요**

---

## §4. 규칙

**R1 — `daemonRunState(dataRoot) → { kind: 'gui'|'external'|'none', pid }`.** `child` 생존 → `gui` · 아니면 `livePidFromFile` → `external` · 아니면 `none`. `buildStatus` 는 `running = kind !== 'none'`, `owner = kind === 'none' ? null : kind`.

**R2 — `quitConfirmSpec(s)` → `{ type:'warning', title:'Stock Daemon GUI 종료', message, detail, buttons, defaultId:0, cancelId:0 }`.** 문구 확정(⛔ 시각 리터럴 금지 · ⛔ 보유·국면·시각으로 분기 금지).

| kind | `message` | `detail` | `buttons` |
|------|-----------|----------|-----------|
| `gui` | `데몬도 함께 종료되어 손절 감시가 멈춥니다.` | `` `데몬(pid ${pid})을 정지한 뒤 GUI 를 끕니다. GUI 가 꺼져 있는 동안에는 장전 브리핑과 데몬 자동 START 도 돌지 않습니다.` `` | `['취소','종료']` |
| `none` | `데몬은 가동 중이 아닙니다 — GUI 만 종료합니다.` | `GUI 가 꺼져 있는 동안에는 장전 브리핑과 데몬 자동 START 가 돌지 않아 손절 감시가 시작되지 않습니다.` | `['취소','종료']` |
| `external` | `` `이 GUI 가 띄우지 않은 데몬(pid ${pid})은 종료하지 않습니다 — GUI 만 종료합니다.` `` | `그 데몬은 계속 돌며 손절 감시도 계속됩니다.` | `['취소','GUI 만 종료']` |

**R3 — `onTrayQuit(roots)` (`index.ts` · 트레이 `종료` 의 유일한 click 대상 · `{ label:'종료', click: () => void onTrayQuit(roots) }`).**
1. `r = await dialog.showMessageBox(quitConfirmSpec(daemonRunState(roots.data)))` — 부모 창 없이(창이 숨어 있을 수 있다). `r.response !== 1` → return.
2. `s = daemonRunState(roots.data)` (확인 뒤 1회 재판독).
3. `s.kind !== 'gui'` → `app.quit()`.
4. `gui` → `q = await stopDaemonForQuit(roots)`. `q.ok` → `app.quit()`. 아니면 `console.error` 1줄 + `dialog.showMessageBox({ type:'error', title:'Stock Daemon GUI 종료', message:'데몬을 정지하지 못했습니다 — 데몬은 아직 돌고 있을 수 있습니다.', detail:q.reason, buttons:['취소','GUI 만 종료'], defaultId:0, cancelId:0 })` → `response === 1` 이면 `app.quit()`, 아니면 return.

**R4 — `stopDaemonForQuit(roots) → { ok:true } | { ok:false, reason }`.**
```
try {
  const c = child
  if (c && c.exitCode === null) {
    await stopDaemon(roots)
    if (!(await waitForExit(c, 5_000))) return { ok:false, reason:`정지 신호 후 5초 안에 데몬(pid ${c.pid})이 끝나지 않았습니다.` }
  }
  const after = daemonRunState(roots.data)
  return after.kind === 'none' ? { ok:true } : { ok:false, reason:`정지 후에도 데몬이 가동 중입니다(pid ${after.pid}).` }
} catch (e) { return { ok:false, reason:`데몬 정지 중 오류: ${e instanceof Error ? e.message : String(e)}` } }
```
- 재판독 필수 — `stopDaemon` 의 `stopped:true` 만으로 `ok` 를 내지 마라(`SIGTERM` 후 확인이 없다 · 사실 5).
- ⛔ 외부 pid 를 죽이는 경로 금지(`process.kill` 0건).

---

## §5. 불변식 · 승계 ⛔

1. 동반 종료는 **트레이 `종료` 하나** — `stopDaemonForQuit(` 호출은 `onTrayQuit` 안 1곳.
2. 확인 창은 **무조건** — 상태는 문구만 바꾼다. 기본 버튼은 언제나 `취소`.
3. `external` 은 죽이지 않는다.
4. 정지 실패는 조용히 넘기지 않는다 — 대화 상자 + `console.error`.
5. `detached: true` 무접촉 — GUI 크래시에 데몬은 산다.
6. `before-quit`·`session-end` 무변경(`quitting = true` 만) — Windows 종료 비차단.
7. 트레이 메뉴는 `창 열기`·`종료` 둘뿐 · ⛔ START 노출 금지(`G-AR1 ⓓ` 유지) · ⛔ 하트비트 상태 아이콘 금지.

---

## §6. 게이트 — `G-AR2`

> 역주입은 **exit code 로만**. 구간은 시작 앵커부터 **진짜 줄바꿈** 구분자까지 · 앵커·구분자 `-1` 이면 실패(`Z-1` 유형). 값 단언은 `gui/dist/main/daemonControl.js` import(선행 `build:main`) · 임시 dataRoot 는 **진짜 빈 디렉터리** · async 는 `await check(...)`.

| # | 성질 | 단언 | 역주입 |
|---|------|------|--------|
| ⓐ | 트레이 종료만 동반 종료 | 소스: `Menu.buildFromTemplate` 인자 구간에 `app.quit` 0 · `onTrayQuit(` 1 · `index.ts` 전역 `stopDaemonForQuit(` 정확히 1건이고 `onTrayQuit` 구간 안 | `종료` 를 `() => app.quit()` 로 되돌리면 빨강 |
| ⓑ | 확인 창 무조건 | 소스: `onTrayQuit` 구간 첫 `await` 가 `showMessageBox(quitConfirmSpec(` · 구간에 `positions`·`marketPhase`·`isTradingDay` 0 · 값: 3상태 모두 `defaultId===0`·`cancelId===0`·`buttons[0]==='취소'` · `gui.message === '데몬도 함께 종료되어 손절 감시가 멈춥니다.'` | 확인을 `if (positions…)` 로 감싸면 빨강 · `defaultId:1` 이면 빨강 |
| ⓒ | external 은 죽이지 않는다 | 값: 임시 dataRoot `state/daemon.pid = process.pid` → `daemonRunState` 가 `{kind:'external', pid:process.pid}` · `external.message` 에 `종료하지 않습니다` · 소스: `stopDaemonForQuit` 구간에 `process.kill` 0 | `external` 분기를 빼면(→ `none`) 빨강 |
| ⓓ | 정지 실패 비침묵 | 값: 위 dataRoot(`child` 없음)에서 `await stopDaemonForQuit` 가 `ok:false` · `reason` 에 pid 포함 / 빈 dataRoot 는 `ok:true` · 소스: `stopDaemonForQuit` 구간에 `waitForExit(` 1 · `onTrayQuit` 구간에 `.ok` 분기 뒤 `showMessageBox` | 재판독을 지우고 `return {ok:true}` 로 바꾸면 빨강 |
| ⓔ | `detached` 무접촉 | 소스: `daemonControl.ts` 에 `detached: true` 정확히 1 | 지우면 빨강 |
| ⓕ | `session-end`·`before-quit` 무변경 | 소스: 두 핸들러 구간 각각 `quitting = true` 1 · `preventDefault`·`await`·`stopDaemon` 0 | `before-quit` 에 `e.preventDefault()` 를 넣으면 빨강 |

- 기존 게이트 전건(`G-AR1` · `AG` 자동 START 계열) 그대로 초록.

---

## §7. 🚨 커밋 시점 제약 (`AG` 관측)

- `AG` 관측 2·3일차는 **9/28(월)부터** · 기준 코드 **`2728701`**. `daemonControl.ts` 는 자동 START 소유 파일이라 **자동 START 경로 diff 0줄이 리뷰 필수 확인 항목**이다.
- ⚠️ **9/27(일)까지 커밋 못 하면 관측 종료 뒤로 미룬다.** ⛔ 관측일 사이에 반쯤 들어가지 마라.
- 커밋 1개(`index.ts`+`daemonControl.ts`+`G-AR2`). 직후 **별도 docs 커밋**:
  1. `docs/WORK-2026-08-12-premarket-two-stage-trigger.md:883` — 기준 해시 `2728701` → 새 해시 · 괄호 체인 끝에 `→ AR ⓑ <새 해시>(트레이 종료 시 데몬 동반 종료 · 자동 START 경로 무변경)`.
  2. `docs/STATUS.md:91` — 같은 체인·굵은 해시를 새 해시로.
- 관측 기록에 **트레이 `종료` 사용 여부**를 적는다(이제 데몬도 내려간다).

---

## §8. 검증 방법

1. `npm --prefix gui run build:main` · `build:renderer` · gui `npx tsc --noEmit` — 0 오류.
2. `node scripts/test-gate.mjs` — `G-AR2` ⓐ~ⓕ + 기존 전건 초록 · §6 역주입 8종을 **exit code** 로 빨강 확인.
3. **실물 — 개발 실행 · 드라이런 · 9/24~27 중 하루**(사실 7: 휴장일엔 데몬이 스스로 안 끝나 생존·종료를 볼 수 있다 · 놓치면 거래일 09:05~15:40 뿐이고 `AG` 관측과 겹친다). 사전: **설치본 GUI 종료**(같은 KIS 계좌).
   - ① 드라이런 START → `종료` → `gui` 문구 → `취소` → 둘 다 생존 → 다시 `종료` → `종료` → 데몬 pid 소멸 → GUI 종료. (`SIGTERM` 경로로 끝났으면 감시자 단절 경보가 올 수 있다 — STOP 버튼과 같은 기존 동작.)
   - ② 데몬 없음 → `none` 문구 → GUI 종료.
   - ③ 드라이런 START → 작업 관리자로 **GUI 만 강제 종료** → 데몬 생존(불변식 5) → GUI 재실행 → `종료` → `external` 문구 → `GUI 만 종료` → 데몬 계속 생존 → 웹 STOP 으로 정리.
   - ④ 창을 X 로 숨긴 상태에서 `종료` → 확인 창이 **앞으로** 뜨는가(부모 창 없음). 뒤에 숨으면 기록하고 스펙으로 되돌린다.
4. **Windows 종료 비차단:** 숨김 + 드라이런 데몬 가동 중 로그오프 또는 재시작 → 차단 화면·확인 창 없음. ⚠️ **확인 필요:** 트레이 확인 창을 띄워 둔 채 로그오프 → 막히는지 기록(코드로 판정 불가). 막히면 우회를 넣지 말고 스펙으로 되돌린다.
5. NSIS 설치본으로 ①·② 1회.

---

## §9. 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| `index.ts`·`daemonControl.ts` 구현 · `G-AR2` + 역주입 · 실물 확인 §8-3~5 | `dashboard-designer` |
| 구현 리뷰(`bug:` 종료 경로 · `stoploss:` 조용한 정지 실패 · 자동 START 경로 diff 0줄) | `code-reviewer` |
| 커밋 1건 · 기준 해시 docs 커밋 | `git-release-manager` (사용자 요청 시) |

## §10. 종결 조건

구현 · `G-AR2` 통과 · 역주입 확인 · 리뷰 차단 0건 · §8-3~5 실물 확인 · 9/27 이전 커밋(못 하면 `AG` 관측 뒤). 그때 백로그 `## 후보 AR` 절을 통째로 지우고 이 파일을 `docs/archive/` 로 옮기고 `STATUS.md` 이력에 해시를 남긴다(⛔ 구현 전 이동 금지).

## §11. 실측 결과 (2026-09-24 · 휴장 · 개발 GUI `3beb4fd` · 드라이런 데몬)

**방법 — 리포 무수정 하네스.** scratchpad 의 진입 스크립트가 `Tray.prototype.setContextMenu`·`dialog.showMessageBox` 를 가로챈 뒤
`gui/dist/main/index.js` 를 그대로 `require` 한다(같은 `userData` · dataRoot = 리포). 트레이 메뉴 `click()` 과 대화 상자 응답을
파일 명령으로 넣고, 이벤트는 jsonl 로 남겼다. **네이티브 대화 상자는 화면에 뜨지 않는다**(스텁) — 그래서 시각 항목은 아래 "사람 확인" 으로 남는다.

| 시나리오 | 결과 |
|---------|------|
| `none` — 데몬 없음 → `종료` | ✅ 문구 *"데몬은 가동 중이 아닙니다 — GUI 만 종료합니다."* · 버튼 `취소`/`종료` · `defaultId`·`cancelId` 0 |
| 재클릭 — 확인 창이 열린 채 `종료` 다시 | ✅ **두 번째 대화 상자 없음**(열린 창 1개 유지) · 창만 보임 |
| `gui` — 드라이런 START → X(숨김) → `종료` → `취소` | ✅ 문구 *"데몬도 함께 종료되어 손절 감시가 멈춥니다."* · 취소 뒤 데몬 생존(`owner:gui`) |
| `gui` — `종료` → 확인 → **정지 중 재클릭** | ✅ 재클릭은 대화 상자 없이 창만 보임 · 데몬 **~7초 만에 정상 종료** · 이어서 `app.quit` → GUI 종료 |
| `external` — 드라이런 START → GUI 만 `taskkill /F` → 재실행 → `종료` → `GUI 만 종료` | ✅ 상태 `owner:external` · 문구 *"이 GUI 가 띄우지 않은 데몬(pid …)은 종료하지 않습니다"* · GUI 만 종료 · **데몬 생존 확인** |
| 명령 큐 잔여 | ✅ 시험 전후 `daemon_commands` 에 **pending 0건**(STOP 전부 `done`) — external 데몬은 살아 있는 동안 STOP 1건을 넣어 정리(9초) · `AZ` 경로 미발생 |

**사람 확인 (2026-09-24 사용자).**
- ① 숨긴 상태에서 네이티브 확인 창이 **화면 앞**에 뜬다 — ✅ 통과.
- ② 확인 창이 열린 채 `종료` 재클릭 — **메인 창이 뜨지 않는다**(확인 창이 그대로 앞에 남는다) · 확인 창에서 `종료` 를 누르면 **그대로 정상 종료**. 리뷰어가 우려한 *"메인 창이 확인 창을 가린다"* 는 **발생하지 않았다.** `showMainWindow()` 의 목적(재클릭이 먹통으로 보이지 않게)은 **확인 창이 이미 떠 있어서** 충족된다 → **수용**(코드 변경 없음). 하네스에서 `visible:true` 가 찍힌 것은 창이 이미 보이던 상태였기 때문이다.
- ③ 드라이런·숨김 상태에서 **로그오프 비차단** — ✅ 통과.

> 투자 자문 아님 — 모의투자 도구의 GUI 변경 스펙이다.
