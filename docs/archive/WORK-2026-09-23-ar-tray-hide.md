# 스펙: 후보 `AR` 축 ⓐ — GUI 창 닫기(X)를 **트레이 숨김**으로

- **상태:** ✅ **종결** — 구현·리뷰·커밋 `2728701` · 실물 확인 2026-09-23 사용자(§13) · 축 ⓑ 는 백로그 `AR` 절에 남는다
- **출처:** 백로그 `## 후보 AR` 축 ⓐ(2026-09-23 사용자 요청) · 같은 날 사용자 확정 사항 반영
- **크기:** S (`gui/main/index.ts` 1파일 중심 + `gui/main/config.ts` 플래그 1개 + 게이트 1건)
- **토큰 영향:** LLM 호출 증감 **+0회/일** · KIS 호출 증감 **+0건/일** (창 수명 주기만 바뀐다)
- **비용 영향:** **0** (Electron 내장 `Tray` · 새 의존성 0 · 새 리소스 파일 0 — §3 R3) · 제0원칙 대상 아님
- **순서:** **`AR` ⓐ(이 스펙) → `AS`(부팅 자동 실행)** → `AR` ⓑ(데몬 동반 종료 · 별도 스펙). `AY`(절전 방지)는 `AG` 관측 종료 뒤. **커밋은 전부 따로.**

---

## §0. 목적

X 버튼이 **앱 종료가 아니라 창 숨김**이 되게 해서, 창을 정리하려던 사용자가 **그날 08:30·09:03·09:05 아침 자동화를 통째로 끄는 일**을 없앤다.

---

## §1. 사실관계 (코드 확인 · 2026-09-23)

| # | 사실 | 위치 |
|---|------|------|
| 1 | `Tray` · `before-quit` · `session-end` 사용 **0건** | `gui/` 전역 grep |
| 2 | `app.on('window-all-closed', () => app.quit())` — **창을 닫으면 앱이 끝난다**. ⚠️ 백로그의 `:129` 는 옛 줄 번호다(현재 `:137`) | `gui/main/index.ts:137` |
| 3 | `second-instance` 핸들러가 `isMinimized()→restore()` + `focus()` **뿐** — `hide()` 된 창은 최소화 상태가 아니라서 `restore` 가 안 불리고 `focus` 만으로는 **보이지 않는다** | `gui/main/index.ts:58-63` |
| 4 | 데몬은 `detached: true` 로 뜬다 — GUI 가 죽어도 산다 | `gui/main/daemonControl.ts` (백로그 기준 `:616`) |
| 5 | 아침 타이머(브리핑 2슬롯·자동 START·장후 패스)는 **전부 main 프로세스**가 소유한다 — 창이 숨어도 돈다. 렌더러 폴링은 숨김 중 스로틀될 수 있으나 **판정 경로가 아니다** | `registerPremarket`·`registerDaemonControl`·`registerPostmarket` |
| 6 | 앱 아이콘 리소스 **없음**(`gui/build/`·`icon` 설정 0건) — 설치본은 Electron 기본 아이콘 | `gui/electron-builder.yml` |
| 7 | GUI 로컬 설정 파일이 이미 있다 — `app.getPath('userData')/config.json` · tmp→rename · **다른 키 보존** 쓰기 | `gui/main/config.ts:95-135` |

⚠️ **착수 시 재확인(전제 실측):** 사실 3 — 숨긴 창에 두 번째 인스턴스를 띄워 **지금 코드로는 창이 안 뜨는 것**을 먼저 재현한다. 재현되지 않으면 R4 의 `show()` 추가 근거를 스펙에 되돌려 보고한다(추가 자체는 무해하므로 유지).

---

## §2. 변경 대상

- `gui/main/index.ts` — 트레이 생성 · `close` 가로채기 · `before-quit`/`session-end` 플래그 · `showMainWindow()` · `second-instance` · `window-all-closed` 교체
- `gui/main/config.ts` — `StoredConfig` 에 `trayHintShown` 키 + 읽기/쓰기 함수 2개(기존 tmp→rename·키 보존 쓰기 재사용)
- `scripts/test-gate.mjs` — `G-AR1`
- ⛔ `state/` 무변경 · 렌더러 무변경 · `daemonControl.ts`·`premarket.ts`·`postmarket.ts` 무변경

**마이그레이션:** 불필요. `config.json` 에 `trayHintShown` 이 **없으면 "아직 안 보여 줌"** 으로 읽는다(부재 = `false` 는 여기서 안전하다 — 대가는 안내 1회 재표시뿐).

---

## §3. 규칙 (결정론적)

**R1 — 모듈 상태 2개 (`index.ts` 최상위).**
- `let tray: Tray | null = null` — ⚠️ 모듈 스코프에 붙잡는다(지역 변수면 GC 로 아이콘이 사라진다).
- `let quitting = false`

**R2 — 종료 의도 플래그.**
1. `app.on('before-quit', () => { quitting = true })`
2. 창 생성 시 `win.on('session-end', () => { quitting = true })` — Windows 로그오프·재시작·**업데이트 재부팅**에서 숨김 가로채기가 종료를 막지 않게 한다.

**R3 — 트레이 생성 (`whenReady` 안 · `createWindow()` 직전).**
1. 아이콘: `await app.getFileIcon(process.execPath, { size: 'small' })` — **실행 파일 아이콘을 그대로 쓴다**(새 리소스 0 · 설치본이 나중에 앱 아이콘을 얻으면 자동으로 따라간다). ⛔ 빈 `nativeImage` 금지(Windows 에서 보이지 않는 트레이가 된다).
2. `tray = new Tray(icon)` · `setToolTip('Stock Daemon GUI')` · 좌클릭(`click`) → `showMainWindow()`.
3. 컨텍스트 메뉴 **정확히 2항목**: `창 열기` → `showMainWindow()` · `종료` → `app.quit()`.
4. **생성이 예외를 던지면** `tray = null` 로 두고 `console.error('[gui] 트레이 생성 실패 — X 는 종료로 동작합니다:', …)` 를 남긴다. ⛔ 삼키고 숨김을 켜지 마라 — **트레이 없이 숨기면 창도 종료 경로도 없는 유령 프로세스**가 된다(R5 의 폴백이 이것을 막는다).

**R4 — `showMainWindow()` (창을 앞으로 내는 유일한 함수).**
```
const [win] = BrowserWindow.getAllWindows(); if (!win) return
if (win.isMinimized()) win.restore()
win.show()
win.focus()
```
- `second-instance` 핸들러와 트레이 `창 열기`·좌클릭이 **모두 이 함수를 부른다**(⛔ 사본 금지).

**R5 — X 버튼 (`win.on('close', e => …)`).**
1. `quitting === true` 또는 `tray === null` → **아무것도 안 한다**(기본 동작 = 닫힘).
2. 그 밖 → `e.preventDefault()` · `win.hide()`.
3. 이어서 `readTrayHintShown() !== true` 이면 `tray.displayBalloon({ title: 'Stock Daemon GUI', content: '트레이로 숨겼습니다 — 자동화는 계속 돕니다' })` 를 부르고 `markTrayHintShown()` 을 호출한다.
   - **문구 확정**(사용자 판정) — ⛔ 바꾸지 마라.
   - **1회 영속 위치 = `userData/config.json` 의 `trayHintShown: true`.** 근거: 매매 상태가 아니라 **GUI 로컬 UI 기억**이다 — ⛔ `state/`(데이터 루트 · 미러·데몬 영역)에 두지 마라 · ⛔ 새 `*.json` 을 만들지 마라(사실 7 이 이미 있다).
   - 쓰기 실패 → `console.error` 1줄(기존 `saveRoot` 와 같은 규약). 대가는 **다음 숨김에 안내가 한 번 더 뜨는 것**뿐이라 fail-safe 방향이다.

**R6 — `window-all-closed` 교체 (같은 커밋).**
```
app.on('window-all-closed', () => { if (!tray) app.quit() })
```
- 근거: Electron 은 `app.quit()` 이 시작한 종료에서는 이 이벤트를 **내지 않는다** — 그래서 트레이 `종료`는 이 핸들러와 무관하게 끝난다. 이 핸들러가 불리는 것은 **트레이 없이 창이 닫힌 경우(R3-4 폴백)** 뿐이고, 그때는 지금처럼 끝나야 한다.
- ⛔ 핸들러를 **지우지 마라**(구독이 없으면 기본 동작이 종료라 결과는 같아 보이지만, 의도가 코드에서 사라지고 게이트가 잴 대상이 없어진다).
- ⚠️ 착수 시 실측: 트레이 `종료` 에서 창이 닫히고 프로세스가 실제로 끝나는지(작업 관리자에서 `Stock Daemon GUI`/`electron.exe` 소멸 확인).

**R7 — 종료의 의미는 지금과 같다.** 트레이 `종료` = 오늘의 X = **GUI 만 끝나고 데몬은 산다**(`detached`). 데몬 동반 종료는 **`AR` ⓑ** 이고 이 스펙 범위 밖이다.

---

## §4. 불변식

1. **X 는 절대 앱을 끝내지 않는다 — 단, 트레이가 없을 때만 예외**(그때는 오늘과 같은 종료).
2. **숨긴 창은 항상 다시 띄울 수 있다** — 경로 3개(두 번째 인스턴스 실행 · 트레이 좌클릭 · 트레이 `창 열기`)가 **한 함수**로 수렴한다.
3. **트레이 메뉴는 `창 열기`·`종료` 둘뿐이다.** ⛔ START 노출 금지(`checkStartBlocked` 게이트 · 인간 관문 조항) · STOP·상태 표시도 이 스펙에서는 넣지 않는다(YAGNI · 필요해지면 ⓑ 스펙에서 판정).
4. **트레이 아이콘·툴팁은 정적이다.** ⛔ 하트비트로 상태 아이콘을 만들지 마라 — 데몬 생존 판정의 소유자는 `status.running`(후보 `AO` §B-5 와 같은 판정).
5. **Windows 종료·재시작을 막지 않는다**(R2-2).
6. **데몬 수명은 무변경** — `detached: true` 유지 · ⛔ 이 스펙에서 `stopDaemon` 을 부르지 마라.
7. **아침 타이머 경로 무변경** — `premarket.ts`·`daemonControl.ts`·`postmarket.ts` diff 0줄.

---

## §5. 백로그 ⛔ 조항 승계 (전부 유효)

- ⛔ `detached: true` 를 지우는 방식으로 종료를 구현하지 마라(크래시에도 데몬이 죽는다).
- ⛔ ⓐ 와 ⓑ 를 한 커밋으로 묶지 마라.
- ⛔ 트레이 메뉴에서 데몬 START 를 노출하지 마라.
- ⛔ `window-all-closed` → `app.quit()` 을 그냥 지우지 마라 — **ⓐ 와 같은 커밋에서 교체**한다(R6).
- ⛔ 트레이 상태 아이콘을 하트비트로 만들지 마라.

---

## §6. 게이트 — `G-AR1 ★ X 는 숨김이고 숨긴 창은 다시 뜬다`

> Electron main 은 `node` 로 돌릴 수 없으므로 **소스 단언**이다(값 단언 대상 순수 함수가 없다 — 대신 §9 실물 확인이 동작을 소유한다).
> 대상 파일 `gui/main/index.ts`(LF · `.gitattributes` 의 `*.ts`). 함수·핸들러 구간은 **시작 앵커부터 다음 `\n})` 또는 `\n}` (진짜 줄바꿈)** 까지로 자른다 — 앵커·구분자가 `-1` 이면 **실패로 판정**(전 파일이 검사 대상이 되는 `Z-1` 유형 방지).

| 항목 | 재는 것 | 역주입 (**exit code 로만 판정**) |
|------|--------|--------------------------------|
| **ⓐ 무조건 종료 없음** | `/window-all-closed['"]\s*,\s*\(\)\s*=>\s*app\.quit\(\)/` **0건** · `'window-all-closed'` 핸들러 **정확히 1건**이고 구간에 `tray` 참조 1건 이상 | 원래 한 줄(`() => app.quit()`)로 되돌리면 빨강 · 핸들러를 지우면 빨강 |
| **ⓑ 다시 띄우기** | `function showMainWindow` 구간에 `.show()`·`.focus()` 각 1건 · `'second-instance'` 핸들러 구간에 `showMainWindow(` 1건 | `showMainWindow` 에서 `.show()` 를 지우면 빨강 · `second-instance` 를 옛 본문으로 되돌리면 빨강 |
| **ⓒ 숨김 가로채기** | `'close'` 핸들러 구간에 `preventDefault`·`.hide()`·`quitting` 각 1건 이상 · `'before-quit'` 구간에 `quitting = true` · `'session-end'` 구간에 `quitting = true` | `session-end` 의 플래그 대입을 지우면 빨강 |
| **ⓓ 트레이 메뉴 범위** | `Menu.buildFromTemplate` 인자 구간에 `label` **정확히 2건**(`창 열기`·`종료`) · 파일 전역 `startDaemon`·`daemon:start` **0건** | 메뉴에 `startDaemon` 항목을 넣으면 빨강 |
| **ⓔ 정적 아이콘** | 파일 전역 `daemon-status`·`heartbeat`·`setImage(` **0건** | `setImage(` 를 넣으면 빨강 |
| **ⓕ 문구·1회 영속** | `'트레이로 숨겼습니다 — 자동화는 계속 돕니다'` **정확히 1건**(`index.ts`) · `config.ts` 에 `trayHintShown` 1건 이상 · `index.ts` 에 `state` 경로 조립(`'state'`) **0건** | 문구 한 글자를 바꾸면 빨강 |

- ⛔ 역주입 판정은 **`exit code`** 로만(테스트 이름·출력 grep 금지 — 이름에 문구가 들어가 거짓 양성).
- 기존 게이트 전건 **그대로 초록**.

---

## §7. 🚨 착수·커밋 시점 제약

> **`AG` 관측 2·3일차는 2026-09-28(월)부터이고, 현재 기준 코드는 `371fb16` 이다**(`AG` 스펙 §8-3).
> 이 변경은 **아침 타이머 경로를 건드리지 않지만**(불변식 7) **GUI main 이라 관측 기준 코드가 바뀐다.**
> ⚠️ **`AP`·`AV` 선례대로 — 9/27(일)까지 커밋이 끝나지 않으면 커밋하지 않고 `AG` 관측 종료 뒤로 미룬다.**
> ⛔ **관측일 사이(9/28 이후)에 반쯤 들어가는 것이 가장 나쁘다.**

- **커밋 1개** — `index.ts` + `config.ts` + `G-AR1`. ⛔ R6(`window-all-closed` 교체)을 따로 커밋하지 마라(트레이 없이 교체되면 X 가 종료 경로를 잃거나, 교체 없이 트레이만 들어가면 X 가 여전히 종료한다).
- 커밋 직후 **`AG` 스펙 §8-3 의 *"관측 2·3일차의 기준 코드는 `371fb16` 이다(…)"* 문장**(`docs/WORK-2026-08-12-premarket-two-stage-trigger.md:883`)을 **새 해시로 고친다** — 괄호 안 체인에 `AR` ⓐ 를 덧붙인다(별도 docs 커밋).
- 관측 절차(⛔ 수동 START 금지 · GUI 를 끄지 마라)는 **무변경**. ⚠️ 관측 중 사용자는 X 를 눌러도 GUI 가 살아 있음을 트레이로 확인할 수 있다 — 관측 기록에 X 사용 여부를 적는다.

---

## §8. 비범위 (⛔)

- ⛔ **`AR` ⓑ(종료 시 데몬 동반 종료 · 장중 보유 확인 대화)** — 별도 스펙·별도 커밋.
- ⛔ **`AS`(부팅 자동 실행)** — 다음 순서. (ⓓ 확정: 부팅 시 **창을 띄운다** — 이 스펙에 "트레이로 시작" 옵션을 만들지 마라.)
- ⛔ **`AY`(절전 방지·Windows 업데이트 사용 시간)** — `AG` 관측 종료 뒤.
- ⛔ 앱 아이콘 디자인·`.ico` 리소스 추가(R3-1 이 실행 파일 아이콘으로 대체 · 아이콘이 필요해지면 별도 판정).
- ⛔ 창 최소화(`_`)를 트레이로 보내기 — 요청되지 않았다.
- ⛔ 렌더러·웹 변경.

---

## §9. 검증 방법

1. `npm --prefix gui run build:main` · `npm --prefix gui run build:renderer` · `npx tsc --noEmit`(gui) — 0 오류.
2. `node scripts/test-gate.mjs` — `G-AR1` ⓐ~ⓕ 통과 + 기존 전건 초록. **역주입 7종**(표의 역주입 열)을 실제로 돌려 **exit code** 로 빨강 확인.
3. **실물 — 개발 실행 (휴장일 · 자금 영향 0 · 데몬 STOP 상태에서):**
   - ① 착수 전 사실 3 재현(옛 코드 · 숨김 → 두 번째 실행 → 창 안 뜸) → 기록.
   - ② X → 창 사라짐 · 트레이 아이콘 존재 · **풍선 안내 1회** · 프로세스 생존.
   - ③ 다시 X → **안내 없음** · `userData/config.json` 에 `trayHintShown: true` 와 기존 `repoRoot`·`dataRoot` **보존** 확인.
   - ④ 두 번째 인스턴스 실행 → 숨긴 창이 뜬다 · 트레이 좌클릭 → 뜬다 · `창 열기` → 뜬다.
   - ⑤ 트레이 `종료` → 프로세스 소멸(R6 실측).
   - ⑥ ⚠️ 풍선이 **집중 지원(방해 금지)** 에서 억제되는지 · 개발 실행에서 표시되는지 확인 — 억제돼도 결함이 아니다(안내일 뿐 · 1회 플래그는 이미 찍힌다). 결과만 기록한다.
4. **실물 — NSIS 설치본 (필수):** `electron:build` 설치본으로 ②~⑤ 반복 + **트레이 아이콘이 보이는가**(R3-1 의 `getFileIcon` 이 설치본 exe 에서 아이콘을 얻는가) + 설치본·리포 GUI 가 **서로 다른 `userData`** 를 쓰는지 확인.
   ⚠️ Electron 빌드 실패 시 코드보다 **electron-builder 캐시**를 먼저 의심한다(메모리 노트).
5. **실물 — Windows 종료 비차단 (R2-2):** GUI 를 숨긴 상태에서 **로그오프 또는 재시작** → *"이 앱이 종료를 막고 있습니다"* 화면이 **뜨지 않는다**. 뜨면 R2-2 를 재설계 대상으로 되돌린다(⛔ 강제 종료 우회를 임의로 넣지 마라).
6. **데몬 무영향:** 드라이런 데몬 START 후 X → 데몬 하트비트 계속 · 트레이 `종료` → 데몬 계속(R7).

---

## §10. 배정

| 작업 | 담당 |
|------|------|
| `index.ts` 트레이·창 수명 주기 · `config.ts` 플래그 · 실물 확인 §9-3~6 | `dashboard-designer` (GUI 셸 · 매매 로직 무접촉) |
| `G-AR1` + 역주입 | `dashboard-designer` (소스 단언만 · `test-gate` 규약 준수) |
| 구현 리뷰 (`bug:`·`guess:` — 종료 경로 누락·유령 프로세스·종료 차단) | `code-reviewer` |
| 커밋 1건 · `AG` §8-3 기준 해시 docs 커밋 | `git-release-manager` (사용자 요청 시) |

---

## §11. 종결 조건

- 구현 · `G-AR1` 통과 · 역주입 빨강 확인 · 리뷰 차단 0건 · §9-3~6 실물 확인 · **9/27 이전 커밋**(못 하면 `AG` 관측 종료 뒤 재개).
- 그때 백로그 `## 후보 AR` 절에서 **축 ⓐ 부분만** 지우고(ⓑ 는 남긴다), 이 파일을 `docs/archive/` 로 옮기고 `docs/STATUS.md` 이력에 해시를 남긴다
  (⛔ 구현 전에 옮기지 마라 — 2026-08-31 실패 사례).

---

## §12. 열린 질문

- 없음. (사실 3 재현 결과만 착수 시 보고 · §1)

## §13. 실물 확인 결과 (2026-09-23 사용자 · 다른 PC · `1df310f` pull 후)

| 항목 | 결과 |
|------|------|
| X → 트레이 숨김 · 안내 **1회만** (§9-3 ②③) | ✅ 통과 |
| 두 번째 실행 · 트레이 클릭 · `창 열기` → 창 복귀 (§9-3 ④) | ✅ 통과 |
| 트레이 `종료` → 앱 종료 (§9-3 ⑤) | ✅ 통과 |
| Windows 로그오프·재시작 비차단 (§9-5) | ✅ 통과 |
| NSIS 설치본 트레이 아이콘 (§9-4) | ✅ 통과 |
| 트레이 `종료` 후 **데몬 생존** (§9-6 · R7) | ⚠️ **실물 미확인** — 장외라 데몬이 스스로 종료해 있었다. **코드로 판정**: `daemonControl.ts` diff 0줄 · `detached: true` 무접촉(리뷰 확인). 이 동작은 축 ⓑ 가 **의도적으로 바꾼다**. |

미기록: §9-3 ① 옛 코드 재현(실행 수단 없음 · 소스 근거로 대체) · ③ 의 `config.json` 키 보존 육안 확인 · ⑥ 집중 지원 억제 여부.

> 투자 자문 아님 — 모의투자 도구의 GUI 변경 스펙이다.
