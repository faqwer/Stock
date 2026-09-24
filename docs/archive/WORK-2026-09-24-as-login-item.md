# 스펙: 후보 `AS` — PC 로그인 시 **GUI 자동 실행** 옵션 (설치본 전용 · 기본 꺼짐 · 설치 화면 체크박스)

- **상태:** ✅ **종결** — `AS-1` `7bc8283` + 수정 `2f0c8ae` · `AS-2` `a4ba279` · 실물 확인 2026-09-24~25(§13 사용자 · §14 하네스+사용자)
- **출처:** 백로그 `## 후보 AS`(2026-09-23 사용자 요청) · ⓓ 는 같은 날 사용자 확정(부팅 시 **창을 띄운다**) · **2026-09-24 사용자 판정:** *"설치본에만 적용하고 기본값은 꺼짐이고, 설치할 때 자동으로 실행될지 체크하는 화면이 있어야 할 것 같다."*
- **분할 (§7):** **`AS-1`** 설정 화면 토글 + 값 이름 고정(크기 S · **9/27 커밋 목표**) → **`AS-2`** 설치 화면 체크박스 + 제거 시 정리(크기 S+ · **`AG` 관측 종료 뒤**). **커밋은 따로.**
- **토큰 영향:** LLM 호출 증감 **+0회/일** · KIS 호출 증감 **+0건/일** (OS 레지스트리·파일 1개만)
- **비용 영향:** **0** (Electron 내장 `app.setLoginItemSettings` · electron-builder 내장 NSIS 훅 · 새 의존성 0 · NSIS 플러그인 추가 0) · 제0원칙 대상 아님
- 🚨 **설치본 실물 정정 (2026-09-24 · 3회차 · `7bc8283` 실물 확인에서 발견).** 설치본에서 [켜기] 가
  *"설정을 적용하지 못했습니다 — Windows 에 기록된 실제 상태: unknown"* 으로 끝났다. 원인은 Electron 33 이
  **공백이 든 실행 파일 경로를 따옴표 없이** Run 값에 쓰고(`...\Stock Daemon GUI\Stock Daemon GUI.exe`),
  되읽을 때 그 값을 **공백으로 잘라** `launchItems[].path`·`args` 로 돌려주는 것이다(공백 경로 재현으로 실측 ·
  공백 없는 경로는 정상). R5 4번이 `path` 단독을 대조해 설치본에서 **항상 `unknown`** 이었다. 정정: `path` 와
  `args` 를 공백 하나로 다시 이어 `execPath` 와 대조한다(우리는 args 를 쓰지 않는다) · 복원이 어긋나면 `unknown`.
  게이트 ⓖ 에 **실측 형태 그대로의 잘린 픽스처**를 더했다(기존 픽스처는 자르지 않은 비현실 형태라 초록이었다 ·
  역주입 exit 1 확인). ⚠️ 따옴표 없는 Run 값의 **로그인 시 실제 기동 여부**는 실물 확인 ② 가 소유한다.
- **순서:** `AR` ⓐ(`2728701`) → `AR` ⓑ(`3beb4fd`) → **`AS-1`** → (`AG` 관측 종료) → **`AS-2`**.
- 🚨 **구현 리뷰 정정 (2026-09-24 · `bug:` 차단 해소).** §1 문서 기준의 *"`name` 은 일치
  조건이 아니다"* 는 거짓이었다 — `openAtLogin`·`executableWillLaunchAtLogin` 은 AUMID
  이름의 항목만 보고, `setAppUserModelId` 를 안 부르는 이 앱에서 `name` 으로 고정한 값과
  절대 일치하지 않아 **켜도 항상 `off` 로 읽혔다**(가장 나쁜 거짓). 되읽기 판정 원천을
  `launchItems` 로 교체했다(§1 Electron 문서 기준 아래 2회차 정정 · §3 R4·R5·R6·R7 · §6 게이트 ⓑ·ⓖ).

---

## §0. 목적

사용자가 **명시적으로 고른 경우에만**(설치 화면 체크 또는 설정 화면 켜기), 설치본 GUI 가 Windows 로그인 때 창과 함께 떠서 *"GUI 가 꺼져 있으면 아침 자동화가 0"* 의 전제(사람이 GUI 를 띄워 둔다)를 자동화한다.

---

## §1. 사실관계 (코드 확인 · 2026-09-24)

| # | 사실 | 위치 |
|---|------|------|
| 1 | `setLoginItemSettings`·`getLoginItemSettings`·`openAtLogin` 사용 **0건** | `gui/` 전역 grep (node_modules 제외) |
| 2 | 설정 화면은 **탭이 아니다** — 고정 헤더의 `⚙ 설정` 버튼이 여는 오버레이 `SettingsView` 이고(온보딩이면 강제 표시), 안이 `<section>` 카드 단위로 나뉜다(KIS · 텔레그램 · Supabase · 거래 모드 · 고급 · **데이터 폴더**) | `gui/renderer/src/App.tsx:140` · `:364-367` · `gui/renderer/src/components/SettingsView.tsx:314-487` |
| 3 | 설정 화면의 편집 잠금 `env.locked` 는 **`.env` 편집 잠금**이다(데몬·브리핑 가동 중) — 로그인 항목은 데몬이 읽는 값이 아니다 | `gui/main/settings.ts:313-321` · `SettingsView.tsx:205` |
| 4 | `useSettings` 는 **App 레벨**에서 1회 읽는다(설정을 열 때마다 다시 읽지 않는다 · 폴링 없음) | `gui/renderer/src/App.tsx:85` · `gui/renderer/src/hooks/useSettings.ts:85-87` |
| 5 | 렌더러 표면은 preload 의 `CHANNELS` 화이트리스트 + `SettingsApi` — 채널 추가 = 이 파일 + main 의 `Pick<typeof import('./preload').CHANNELS, …>` | `gui/main/preload.ts:16-45` · `:126-129` · `:271-274` · `gui/main/settings.ts:43-53` · `gui/renderer/src/types/daemon.d.ts:71-75` |
| 6 | 개발 실행은 `electron .` — **`process.execPath` 는 `gui/node_modules/electron/dist/electron.exe`** 이고 앱 경로는 **인자**로 들어간다 | `gui/package.json:14` |
| 7 | 설치본 분기의 원천은 `app.isPackaged` 하나다 | `gui/main/config.ts:240` · `:315` · `:318-319` |
| 8 | NSIS: **`oneClick: false`(보조 설치 · 페이지 있음)** · `perMachine: false`(→ `HKCU\…\Run`) · 설치 경로 변경 허용 · `appId: com.stock.daemon-gui` · `include`/`gui/build/` **없음** · `setAppUserModelId` 호출 0건 | `gui/electron-builder.yml:1` · `:45-50` · `gui/` grep |
| 9 | 창은 생성 즉시 보인다(`show: false` 없음) — **ⓓ "창을 띄운다" 는 코드 변경 0줄로 성립** | `gui/main/index.ts:47-57` · `:254` |
| 10 | ⚠️ **(1회차 정정)** `userData` 는 `%APPDATA%\<productName>` 이고 개발 실행도 같은 `gui/package.json` 의 `productName`(`Stock Daemon GUI`)을 쓴다 → **설치본과 개발 실행이 `userData` 를 공유할 수 있다.** `config.ts` 주석이 이미 그것을 전제한다(*"같은 PC의 개발 실행이 저장해 둔 리포 경로가 설치본으로 새면 안 된다"*). 단일 인스턴스 잠금도 `userData` 기준이다. ✅ **실측 확정 (2026-09-24): 공유한다** — `%APPDATA%\Stock Daemon GUI` 폴더 1개뿐이고 `config.json` 에 개발 실행의 `repoRoot` 가 있다. 그래서 개발 실행이 요청 파일을 **보지도 지우지도 않는** R11 가드가 필수다 | `gui/package.json:3` · `gui/main/config.ts:230-231` · `gui/main/index.ts:34` |
| 11 | GUI main 은 `process.cwd()` 에 의존하지 않는다(로그인 기동의 cwd 는 보통 `System32`) — 자식 spawn 은 `cwd: roots.repo` | `gui/main` grep · `gui/main/daemonControl.ts:616` |
| 12 | Electron **33.4.11** 타입에 `LoginItemSettings.executableWillLaunchAtLogin` 이 있다 | `gui/package.json:22` · `gui/node_modules/electron/electron.d.ts:19890` · `:19942` |
| 13 | IPC 예외 → `{ error, code: 500 }` 공용 래퍼 `guard()` | `gui/main/daemonControl.ts:1191-1197` |
| 14 | electron-builder 는 `nsis.include`(기본 `build/installer.nsh`) 를 **설치 스크립트 헤더**에 넣는다 — 페이지 정의보다 앞 | `gui/node_modules/app-builder-lib/out/targets/nsis/NsisTarget.js:552-557` |
| 15 | 보조 설치 페이지 순서: welcome(선택) → license(선택) → 설치 모드 → 디렉터리 → **`customPageAfterChangeDir`** → 설치 → finish(기본 `앱 실행` 체크박스 = `StartApp`) | `…/templates/nsis/assistedInstaller.nsh:9-64` |
| 16 | 설치 섹션 끝에서 `customInstall` 매크로가 돈다 — **finish 페이지보다 앞** | `…/templates/nsis/installSection.nsh:81-83` |
| 17 | 제거 섹션 끝에서 `customUnInstall` 이 돈다. **업그레이드 설치도 구버전 제거기를 `--updated` 로 돌린다** — 템플릿 자신이 `${isUpdated}` 로 갈라 쓴다(앱 데이터 삭제를 업데이트 때 건너뜀) | `…/templates/nsis/uninstaller.nsh:148` · `:205-208` · `:238-240` · `NsisTarget.js:533`(`updated` 플래그) |
| 18 | electron-builder 는 앱 데이터 폴더를 `$APPDATA\${APP_PRODUCT_FILENAME}`(없으면 `${APP_FILENAME}`)로 계산한다 — *"electron uses product file name as app data"* | `NsisTarget.js:467-470` · `uninstaller.nsh:219-222` |

**Electron 문서 기준 (확인 · 2026-09-24 · `electronjs.org/docs/latest/api/app`):**

- `setLoginItemSettings` 는 **반환값 없음·예외 없음**이 문서 계약 → **호출 성공이 등록 성공을 말하지 않는다.** 되읽기가 유일한 확인 수단.
- Windows 기본값: `path = process.execPath` · `args = []` · `enabled = true`(StartupApproved 를 켬) · `name = AppUserModelId`.
- 🚨 **`getLoginItemSettings().openAtLogin` 은 `path`·`args` 일치로 판정된다** — *"set 에 path·args 를 줬다면 get 에도 같은 값을 줘야 `openAtLogin` 이 올바르다."* `name` 은 일치 조건이 아니다(값 이름일 뿐).
- `executableWillLaunchAtLogin`(Windows) = *"등록돼 있고 Run 키가 비활성화되지 않았다"* — 작업 관리자 `시작 프로그램` 에서 끈 상태를 구분한다.
- ⚠️ **Run 키는 부팅이 아니라 *Windows 로그인* 에 발동한다.** 화면·설치 문구가 이것을 말해야 한다.
- 🚨🚨 **(2회차 정정 · 구현 리뷰 차단 · 2026-09-24)** 위 두 줄은 **거짓**이었다 — 정확히는
  "`name` 이 일치 조건이 아니다" 가 아니라 **"이 두 값 자체가 애초에 AppUserModelId 이름의
  레지스트리 항목만 본다"** 다(Electron 33.4.11 `electron.d.ts` 실측 —
  `LoginItemSettingsOptions`(get 의 인자)에는 `type`·`serviceName`·`path`·`args` 뿐이고
  `name` 항목이 아예 없다). `setAppUserModelId` 를 부르지 않는 이 앱은 AUMID 가 우리가
  고정한 `LOGIN_ITEM_NAME` 과 다르므로, `openAtLogin`·`executableWillLaunchAtLogin` 은
  **우리가 쓴 값을 절대 보지 못하고 항상 꺼짐(off)으로 읽힌다** — 실제로는 Run 키가
  정상적으로 써졌는데도. 이것이 스펙이 말하던 "가장 나쁜 거짓" 그 자체다. 그래서 되읽기
  원천을 **`launchItems`**(항목별 `name`·`path`·`scope`·`enabled` 배열)로 바꿨다 — 아래
  §3 R4·R5·R7 갱신판 참조.

⚠️ **착수 시 재확인(전제 실측 · 몇 분):**
- `AS-1`: 설치본에서 ① 켜기 → `reg query HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 에 **값 이름 `com.stock.daemon-gui`** · 설치본 exe 경로 1건 · ② 작업 관리자에서 끄기 → 되읽기 `blocked` · ③ 끄기 → Run 값 소멸 · ④ 사실 10: 설치본·개발 실행의 `app.getPath('userData')` 를 각각 찍어 **같은지 기록**.
- `AS-2`: ⑤ 설치 스크립트가 계산한 `$APPDATA\${APP_PRODUCT_FILENAME}` 과 설치본 `app.getPath('userData')` 가 **같은 폴더**인지.
- **하나라도 다르면 구현을 멈추고 기획자에게 되돌린다.**

---

## §2. 변경 대상

### `AS-1` (설정 화면 토글)
- `gui/main/loginItem.ts` — **신규.** 상수 `LOGIN_ITEM_NAME` · 순수 함수 `classifyLoginItem` · `applyLoginItem(openAtLogin)`(쓰기+되읽기 · 유일한 쓰기 지점) · `registerLoginItem()`(IPC 2개).
- `gui/main/index.ts` — `registerSettings(roots)` 바로 뒤 `registerLoginItem()` **1줄**.
- `gui/main/preload.ts` — `CHANNELS` 에 `loginItemRead: 'login-item:read'` · `loginItemSet: 'login-item:set'` · `SettingsApi` 에 `loginItem()`·`setLoginItem(openAtLogin: boolean)`.
- `gui/renderer/src/types/daemon.d.ts` · `hooks/useSettings.ts` · `components/SettingsView.tsx`.
- `scripts/test-gate.mjs` — `G-AS1` ⓐ~ⓖ.

### `AS-2` (설치 화면 체크박스 · 제거 정리)
- `gui/build/installer.nsh` — **신규.** `customPageAfterChangeDir`(체크박스 페이지) · `customInstall`(요청 파일 쓰기) · `customUnInstall`(제거 시 정리).
- `gui/electron-builder.yml` — `nsis.include: build/installer.nsh` 1줄(기본 경로라도 **명시** — 암묵 탐색은 파일 하나 지우면 조용히 사라진다).
- `gui/main/loginItem.ts` — `consumeInstallRequest()` 추가 · `gui/main/index.ts` — `createWindow()` 직후 호출 1줄.
- `scripts/test-gate.mjs` — `G-AS1` ⓗ~ⓛ.

- ⛔ 두 단계 모두: `gui/main/config.ts` 무변경(사본 없음 · R1) · `state/` 무변경 · `daemonControl.ts`·`premarket.ts`·`postmarket.ts` 무변경 · 웹 무변경(R9).

**마이그레이션:** 불필요. 저장하는 상태 키 0개(R1). `AS-2` 의 요청 파일은 **1회용 명령**이고 소비 즉시 지운다(R11).

---

## §3. 규칙 — `AS-1`

**R1 — 원천은 OS 하나다.**
- 등록 상태를 읽는 유일한 방법은 `app.getLoginItemSettings()`, 쓰는 유일한 방법은 `applyLoginItem()` 안의 `app.setLoginItemSettings()` 다.
- ⛔ `StoredConfig` 에 `openAtLogin`·`loginItem`·`autoLaunch` 류 키를 만들지 마라. 사용자는 작업 관리자·설정 앱으로 **우리 모르게** 상태를 바꿀 수 있고, 사본은 그 순간 거짓이 된다.

**R2 — 부재 = 무접촉 (판정 ⓐ).**
- `setLoginItemSettings` 호출은 **`applyLoginItem` 안 정확히 1곳**이고, `applyLoginItem` 의 호출자는 **① `login-item:set` 핸들러(`AS-1`) ② `consumeInstallRequest`(`AS-2`) 둘뿐**이다. 둘 다 **사용자의 명시적 선택**(설정 화면 버튼 · 설치 화면 체크)에서만 출발한다.
- 기동·창 생성·설정 화면 마운트는 읽기만 한다.

**R3 — 설치본 전용 (판정 ⓒ · 사용자 확정).**
- `login-item:read`: `!app.isPackaged` → **OS 를 읽지 않고** `{ state: 'unsupported', reason: null }`.
- `login-item:set`: `!app.isPackaged` → **`applyLoginItem` 을 부르지 않고** `{ error: '개발 실행에서는 PC 시작 시 실행을 설정할 수 없습니다 — 설치본에서 켜세요.', code: 409 }`.
- 근거: ① 개발 실행의 기본 인자 등록은 GUI 가 아니라 **빈 Electron** 을 띄운다(§1 사실 6) · ② 리포 경로가 Run 키에 박혀 리포 이동·미빌드 시 깨진/구버전 GUI 가 뜬다 · ③ 두 GUI 가 등록되면 로그인 때 **어느 GUI 가 뜨는지가 기동 순서에 달린다**(사실 10 — `userData` 를 공유하면 잠금을 먼저 쥔 쪽이 이기고, 공유하지 않으면 **둘 다 떠서** 각자 브리핑·자동 START 를 돌려 KIS 호출 한도·계좌 잠금이 충돌한다). 어느 쪽이든 결함이다.
- ⛔ 개발 실행용 우회 플래그 금지.

**R4 — 호출 인자 규약.**
- 쓰기: `app.setLoginItemSettings({ openAtLogin, name: LOGIN_ITEM_NAME })` — **두 키만.** ⛔ `path`·`args`·`enabled`·`openAsHidden` 금지.
- 읽기: `app.getLoginItemSettings()` — **인자 없음.**
- `LOGIN_ITEM_NAME = 'com.stock.daemon-gui'`(= `appId`). **(1회차에서 바뀐 점)** 값 이름을 기본값(AppUserModelId)에 맡기지 않고 **고정한다** — `AS-2` 제거기가 그 이름으로 Run 값을 지워야 하고, 기본값은 `setAppUserModelId` 호출 하나로 조용히 바뀐다.
- 🚨 **(2회차 정정)** *"`name` 은 되읽기 일치 조건이 아니므로 R4 의 path/args 기본값 통일은
  그대로 성립한다"* 는 **삭제한다 — 거짓이었다.** `name` 은 쓰기 전용 값이고 되읽기
  (`openAtLogin`·`executableWillLaunchAtLogin`)는 그 값을 아예 보지 않는다(§1 2회차
  정정). 되읽기 판정은 R5 로 바뀐 `launchItems` 기반이다.
- ⛔ `args` 에 `--hidden`·`--tray` 금지 — ⓓ(창을 띄운다) 확정.

**R5 — 상태 분류 (순수 함수 · 값 단언 대상). (2회차 정정 · launchItems 판정으로 교체)**
```
export type LoginItemState = 'unsupported' | 'on' | 'off' | 'blocked' | 'unknown'
export function classifyLoginItem(packaged: boolean, s: unknown, execPath: string): LoginItemState
```
`s` 는 `app.getLoginItemSettings()` 의 반환값, `execPath` 는 `process.execPath`(순수 함수로
두기 위해 인자로 받는다 — 함수 안에서 `process` 를 직접 읽지 않는다).

판정 순서(⛔ 바꾸지 마라):
1. `packaged !== true` → `'unsupported'`
2. `s` 가 객체가 아니거나 `s.launchItems` 가 배열이 아니면 → `'unknown'`
3. `launchItems` 에서 `name === LOGIN_ITEM_NAME && scope === 'user'` 인 항목을 찾는다.
   - 0건 → `'off'`(등록된 적 없거나 완전히 지워짐 — scope 가 `'machine'` 인 동명 항목이
     있어도 `'off'` 다. 우리가 쓰는 것은 언제나 `HKCU`(사용자) 뿐이다)
   - 2건 이상 → `'unknown'`(중복은 미지 — 어느 것이 유효한지 임의로 고르지 않는다)
4. 그 항목의 `path` 가 문자열이 아니거나 `execPath` 와 **대소문자 무시**로 다르면 →
   `'unknown'`(옛 설치 경로를 가리키는 고아 항목일 수 있다)
5. `enabled === true` → `'on'`
6. `enabled === false` → `'blocked'`
7. 그 밖(필드 결측 등) → `'unknown'` · ⛔ **`'on'` 으로 접지 마라**(미지를 긍정으로 접지 않는다).

**R6 — `login-item:read`.**
1. `!app.isPackaged` → `{ state: 'unsupported', reason: null }`.
2. `try { s = app.getLoginItemSettings() } catch (e) { return { state: 'unknown', reason: e.message } }`
3. `{ state: classifyLoginItem(true, s, process.execPath), reason: null }`.
- 읽기 실패는 설정 화면 전체의 `loadError` 로 번지지 않는다.

**R7 — `applyLoginItem(openAtLogin: boolean)` (유일한 쓰기 · 백로그 ⛔ "조용히 삼키지 마라" 의 본체).**
1. `app.setLoginItemSettings({ openAtLogin, name: LOGIN_ITEM_NAME })`.
2. **즉시 되읽는다:** `actual = classifyLoginItem(true, app.getLoginItemSettings(), process.execPath)`.
3. `expected = openAtLogin ? 'on' : 'off'` · `actual !== expected` → `{ ok: false, error: \`설정을 적용하지 못했습니다 — Windows 에 기록된 실제 상태: ${actual}\` }`.
4. 그 밖 → `{ ok: true, state: actual }`.
- 예외는 호출자에게 던진다(`login-item:set` 은 `guard()` 가 500 으로 · `consumeInstallRequest` 는 R11-5).

**R7' — `login-item:set` 핸들러.**
1. `typeof payload?.openAtLogin !== 'boolean'` → `{ error: 'openAtLogin(boolean)이 필요합니다.', code: 400 }` · ⛔ 기본값으로 메우지 마라.
2. `!app.isPackaged` → R3 의 409.
3. `r = applyLoginItem(openAtLogin)` · `!r.ok` → `{ error: r.error, code: 500 }` · 그 밖 `{ ok: true, state: r.state }`.
- 데몬·브리핑 가동 중에도 **허용** — ⛔ `lockReason`·`blockedNow` 를 걸지 마라.

**R8 — 렌더러.**
1. `useSettings` 에 `loginItem: { state; reason } | null` · `refreshLoginItem()` · `setLoginItem(on)`(기존 `run()` 사용 · 끝나면 **반드시** `refreshLoginItem()`).
2. `SettingsView` 마운트 시 `refreshLoginItem()` 1회 · ⛔ 폴링 금지.
3. 섹션 위치: **`데이터 폴더` 섹션 바로 뒤, `저장` 버튼 줄 앞** · 제목 `PC 시작 시 실행` · 딥링크 키 추가 없음.
4. 버튼은 `env.locked` 와 무관 — `disabled={busy}` 만.
5. 상태별 표시(문구 확정):

| state | 상태 줄 | 버튼 |
|-------|---------|------|
| `on` | `켜짐 — Windows 에 로그인하면 GUI 창이 자동으로 뜹니다.` | `끄기` |
| `off` | `꺼짐` | `켜기` |
| `blocked` | `▲ 등록돼 있지만 Windows 시작 프로그램에서 꺼져 있어 실행되지 않습니다. [켜기]를 누르면 다시 허용합니다.` (`styles.warn`) | `켜기` |
| `unsupported` | `개발 실행에서는 설정할 수 없습니다 — 설치본(Stock Daemon GUI)에서 켜세요.` | 없음 |
| `unknown` | `✕ 등록 상태를 읽지 못했습니다{reason ? ' — ' + reason : ''}` (`styles.alert`) | 없음 |
| `null` | `확인 중…` | 없음 |

6. 섹션 하단 고정 안내(문구 확정): `이 설정은 GUI 창을 띄우는 것까지입니다. 데몬 기동은 기존 자동 START 규칙과 기동 게이트가 정합니다. PC 를 켠 뒤 Windows 에 로그인해야 실행됩니다.`
   - ⛔ 시각 리터럴(`09:05` 등) 금지 — CLAUDE.md `AG` 조항.

**R9 — 웹 패리티: 해당 없음.** 로컬 OS 상태라 웹이 읽을 수도 쓸 수도 없다 · ⛔ 미러로 올리지 마라.

---

## §3B. 규칙 — `AS-2` (설치 화면 체크박스)

### 판정 1 — 체크박스를 어디에 넣는가: **`customPageAfterChangeDir` 의 nsDialogs 페이지 1장**

| 후보 | 판정 | 이유 |
|------|------|------|
| **finish 페이지 두 번째 체크박스**(`MUI_FINISHPAGE_SHOWREADME` 재활용) | ❌ 기각 | 코드는 가장 짧지만 **finish 의 `앱 실행`(`StartApp`)이 먼저 돌고 체크박스 처리가 뒤에 돈다** → 요청 파일이 GUI 기동과 **경합**한다(비결정적). 또 체크박스 처리가 "Finish 를 눌렀을 때" 에만 돌아 창을 X 로 닫으면 유실된다. |
| `customFinishPage` 로 finish 교체 | ❌ 기각 | electron-builder 의 `StartApp`(`--updated` 분기·`ExecShellAsUser`)을 **사본**으로 다시 써야 한다. |
| **`customPageAfterChangeDir` 커스텀 페이지** | ✅ **채택** | 디렉터리 선택 뒤·설치 **전**에 체크 상태를 확정 → 파일 쓰기는 `customInstall`(설치 섹션 · finish **앞** · §1 사실 16)에서 → **GUI 기동 전에 파일이 이미 있다**(경합 0). nsDialogs 는 NSIS 기본 포함(플러그인 추가 0). |
| `oneClick: true` 전환 | ⛔ 금지 | 페이지가 **하나도 없다** — 체크박스를 둘 자리가 사라지고 설치 경로 선택도 잃는다. 현재 `oneClick: false` 가 이미 맞다(§1 사실 8) → **전환 불필요.** |

**R10 — 설치 스크립트 (`gui/build/installer.nsh`).**
1. 전역 변수 `Var AsLoginItem` · 초기값 **`0`**(`customInit` 또는 페이지 `Pre` 에서 `StrCpy $AsLoginItem 0`).
2. `customPageAfterChangeDir` → `Page custom AsLoginItemShow AsLoginItemLeave`.
   - `Show`: `${isUpdated}` 면 `Abort`(페이지 건너뜀). 아니면 nsDialogs 체크박스 1개 · **체크 해제 상태로 생성**(`${NSD_Uncheck}` 명시 — 기본값에 기대지 않는다) · 문구 확정:
     - 체크박스: `Windows 에 로그인하면 Stock Daemon GUI 를 자동으로 실행`
     - 설명: `GUI 창만 띄웁니다 — 데몬 기동은 앱의 기존 규칙이 정합니다. 설치 후에도 앱의 ⚙ 설정 › PC 시작 시 실행 에서 바꿀 수 있습니다. 해제해 두어도 이미 켜 둔 설정은 그대로 유지됩니다.`
   - `Leave`: 체크 상태를 `$AsLoginItem`(`1`/`0`)에 저장.
3. `customInstall`: `$AsLoginItem == 1` **일 때만** `$APPDATA\<앱 데이터 폴더>\login-item-request` 를 만든다(내용 무관 · 존재가 요청). 앱 데이터 폴더 이름은 **electron-builder 가 쓰는 규칙 그대로**(`!ifdef APP_PRODUCT_FILENAME` → 그것, 아니면 `${APP_FILENAME}` · §1 사실 18). `CreateDirectory` 선행.
   - `$AsLoginItem == 0` → **아무것도 하지 않는다**(파일 생성 0 · 기존 파일 삭제도 0 · Run 키 접촉 0).
4. ⛔ **설치 스크립트는 Run 키·StartupApproved 에 쓰지 않는다**(`WriteReg*` 0건) — 판정 2.

### 판정 2 — 쓰기 주체가 둘이 되는 문제: **(가) 채택 · 설치기는 요청만 남기고 등록은 GUI 가 한다**

| | (가) 요청 파일 → GUI 가 `applyLoginItem` | (나) NSIS 가 Run 키 직접 기록 |
|--|--|--|
| 쓰기 지점 | **1곳 유지**(`applyLoginItem`) | **2곳** — Electron 내부 형식(따옴표·값 이름·StartupApproved 이진값)을 NSIS 가 흉내 |
| 되읽기 일치 | Electron 이 쓰고 Electron 이 읽으니 **구조적으로 참** | 형식이 한 글자만 달라도 `openAtLogin=false` → 화면 "꺼짐" 인데 실제로는 뜬다(가장 나쁜 거짓) |
| 실패 표시 | R7 되읽기 + R11-5 대화상자 | 설치기가 실패를 알 방법 없음 |
| 등록 시점 | 설치 후 **첫 GUI 기동** 때(finish 의 `앱 실행` 기본 체크라 대개 즉시) | 설치 즉시 |
| 대가 | 설치만 하고 GUI 를 한 번도 안 띄우면 미등록 — **다음 기동 때 처리**(요청은 남아 있다) | — |

→ **(가).** 대가(첫 기동까지 지연)는 *"조용한 거짓"* 이 아니라 *"아직 안 됨"* 이고, finish 페이지의 `앱 실행` 으로 대부분 즉시 해소된다.

**R11 — `consumeInstallRequest()` (`loginItem.ts` · `index.ts` 에서 `createWindow()` 직후 1회).**
1. `!app.isPackaged` → **즉시 return**(파일을 보지도 지우지도 않는다 — 사실 10: 개발 실행이 `userData` 를 공유해도 설치본의 요청을 훔치지 않는다).
2. `file = join(app.getPath('userData'), 'login-item-request')` · 존재하지 않으면(`ENOENT`) return.
3. **먼저 지운다**(`unlinkSync`). 실패하면 → `applyLoginItem` 을 **부르지 않고** 경고 대화상자(5번 문구에 사유) 후 return.
   - 근거(idem): 지우지 못한 채 적용하면 **매 기동마다 다시 켠다** → 사용자가 설정 화면에서 `끄기` 해도 다음 로그인에 되살아난다(사용자 모르게 바꾸는 것 = 이 스펙이 막는 유형). 요청 1건 = 적용 최대 1회.
4. `r = applyLoginItem(true)` (예외는 잡아서 `r = { ok: false, error: e.message }`).
5. `!r.ok` → `dialog.showMessageBox({ type: 'warning', title: 'Stock Daemon GUI', message: '설치 때 선택한 "PC 시작 시 자동 실행" 을 켜지 못했습니다.', detail: \`${사유}\n\n⚙ 설정 › PC 시작 시 실행 에서 다시 켤 수 있습니다.\`, buttons: ['확인'] })` — **`await` 하지 않는다**(기동 경로를 막지 않는다).
6. `r.ok` → 대화상자 없음(상태는 설정 화면이 되읽어 보여준다) · `console.log` 1줄.
- ⛔ 요청 파일을 `state/`·데이터 루트에 두지 마라(매매 영역 아님 · 데이터 루트는 설치기가 모른다).
- ⛔ 요청을 "끄기" 로 해석하는 분기를 만들지 마라 — 요청은 **켜기 한 방향뿐**이다(판정 3).

### 판정 3 — 재설치·업그레이드에서 체크 해제는 **"새로 켜지 않는다"** 이지 **"끈다"** 가 아니다

- 해제 = 요청 파일을 만들지 않음 = **기존 등록 무접촉.** 설정 화면에서 켜 둔 사용자가 재설치하며 기본값(해제)을 그대로 넘겨도 **꺼지지 않는다.** 체크박스 설명문이 이것을 말한다(R10-2).
- 근거: 기본값이 해제인 체크박스를 "끄기" 로 읽으면 **사용자가 고르지 않은 변경**(켜 둔 것을 끄기)이 기본 동작이 된다 — ⛔ *"사용자가 고르지 않은 동작을 기본으로 만들지 않는다"*(백로그 ⛔ 2 와 같은 결).
- `${isUpdated}`(자동 업데이트 경로 · 현재 없음)에서는 페이지 자체를 건너뛴다 → 요청 0 → 무접촉.
- **사일런트 설치 `/S`:** 페이지가 돌지 않아 `$AsLoginItem` 은 초기값 `0` → 요청 0 → **꺼짐 유지**(기본 꺼짐 확정과 일치). ⛔ `/S` 용 켜기 옵션(명령줄 스위치)을 만들지 마라 — 요청되지 않았다.
- 설치 경로를 바꿔 재설치: 옛 Run 값은 옛 exe 를 가리켜 되읽기가 `off` 로 보인다(경로 불일치 · 거짓 "켜짐" 이 아니라 참인 "안 뜸"). 체크하면 R11 이 **같은 값 이름**으로 덮어 복구되고, 해제하면 설정 화면 `켜기` 로 복구된다.

### 판정 4 — 제거 시 Run 키 정리: **포함한다 (단 업그레이드 제거에서는 하지 않는다)**

**R12 — `customUnInstall`.**
1. `${isUpdated}` 면 **아무것도 하지 않는다** — 업그레이드 설치가 구버전 제거기를 `--updated` 로 돌린다(§1 사실 17). 여기서 지우면 **업데이트 한 번이 사용자가 켠 자동 실행을 끈다**(판정 3 위반).
2. 그 밖(진짜 제거): `DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.stock.daemon-gui"` · `DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "com.stock.daemon-gui"` · 요청 파일 `Delete`.
3. 값이 없으면 무해(NSIS `DeleteRegValue` 는 없는 값에 오류를 내지 않고 흐름을 끊지 않는다 — ⚠️ §9 에서 실측).
- 근거: 남은 값은 매 로그인마다 없는 exe 를 가리킨다. Windows 가 조용히 건너뛰어 자금 영향은 0 이지만, 작업 관리자 `시작 프로그램` 에 유령 항목이 남고 **재설치 후 되읽기 판단을 흐린다.** 비용은 3줄.
- ⛔ 값 이름 리터럴은 **`loginItem.ts::LOGIN_ITEM_NAME` 과 `installer.nsh` 2벌**이다(계층이 달라 공유 불가) — 게이트가 문자 단위 동일성을 잰다(`G-TG6` 과 같은 규약). ⛔ 한쪽만 고치지 마라.
- ⛔ 경로 일치 검사로 "우리 값만" 지우려 하지 마라 — 값 이름이 `appId` 라 충돌 대상이 없고, 경로 비교는 판정 2 가 피한 형식 결합을 되살린다.

---

## §4. 불변식

1. **사용자가 고르지 않으면 레지스트리 쓰기 0회** — 기본 꺼짐 · 설치 해제·`/S`·업데이트 모두 요청 0.
2. **Run 키 쓰기 지점은 `applyLoginItem` 1곳** — 설치기는 요청 파일만, 제거기는 **삭제만**(진짜 제거일 때).
3. **등록 상태의 원천은 OS 하나다** — 사본 0. 요청 파일은 상태가 아니라 1회용 명령이다.
4. **화면이 말하는 상태는 언제나 되읽은 값이다.**
5. **개발 실행은 등록하지 않고 요청을 소비하지도 않는다.**
6. **자동 실행은 GUI 창을 띄우는 것까지다** — `loginItem.ts`·`installer.nsh` 는 데몬·브리핑을 모르며, 로그인 기동을 판별하는 분기(`wasOpenedAtLogin`·특수 인자)를 만들지 않는다. 데몬 START 는 기존 자동 START 트리거 + `checkStartBlocked` 가 소유한다(인간 관문).
7. **업그레이드는 자동 실행 설정을 바꾸지 않는다**(판정 3·4).
8. **창 수명 주기(`AR` ⓐ/ⓑ) 무변경** — `index.ts` diff 는 `AS-1` 1줄 · `AS-2` 1줄.

---

## §5. 백로그 ⛔ 조항 승계 + 이 스펙이 더한 것

- ⛔ 자동 실행을 데몬 자동 START 와 섞지 마라(불변식 6).
- ⛔ 기본값을 켜짐으로 두지 마라(R2 · R10-1 · 판정 3).
- ⛔ `setLoginItemSettings` 실패를 조용히 삼키지 마라(R7 · R11-5).
- ✅ ⓓ 확정: 로그인 시 **창을 띄운다** · ⛔ 트레이 시작·`--hidden` 금지.
- (신규) ⛔ `config.json` 사본 금지 · ⛔ 개발 실행 등록·요청 소비 금지 · ⛔ `executableWillLaunchAtLogin` 부재를 `on` 으로 접지 마라 · ⛔ 섹션 문구 시각 리터럴 금지.
- (신규 · `AS-2`) ⛔ 설치기의 Run 키 직접 쓰기 금지 · ⛔ `oneClick: true` 전환 금지 · ⛔ 체크 해제를 "끄기" 로 해석 금지 · ⛔ 업그레이드 제거에서 Run 값 삭제 금지 · ⛔ 요청 파일을 지우기 전에 적용하지 마라 · ⛔ finish 페이지 체크박스로 옮기지 마라(경합).

---

## §6. 게이트 — `G-AS1 ★ 로그인 자동 실행은 사용자가 고를 때만 · 설치본만 · 되읽은 상태만`

> 소스 단언 + 순수 함수 값 단언(`G-AR1` 관례) · 구간 절단은 `G-AR1` 의 `arRegion` **재사용**(사본 금지 · 앵커/짝 `-1` = 실패).
> ⚠️ `SettingsView.tsx`·`installer.nsh` 는 `.gitattributes` 상 `text=auto` 라 작업 트리 CRLF 가능 — **줄바꿈 구분자 금지**, 정규식·앵커 문자열로만 자른다.

### `AS-1` (ⓐ~ⓖ)

| 항목 | 재는 것 | 역주입 (**exit code 로만**) |
|------|--------|---------------------------|
| **ⓐ 쓰기 1곳** | `gui/main/*.ts` 전역 `setLoginItemSettings(` **정확히 1건**이고 `function applyLoginItem` 구간 안 · `index.ts` 의 `setLoginItemSettings`·`applyLoginItem` **0건** | `whenReady` 안에 `app.setLoginItemSettings({ openAtLogin: false })` 를 넣으면 빨강 |
| **ⓑ 인자 규약 · 창 숨김 없음** | `setLoginItemSettings(` 인자 구간(그 호출의 괄호 안으로 좁힌다)에 `\bpath\b`·`\bargs\b`·`\benabled\b`·`\bopenAsHidden\b` **0건**(콜론 요구 없음 — ES2015 축약 속성 `{ path }` 도 잡는다), `name: LOGIN_ITEM_NAME` 1건 · `getLoginItemSettings()` 는 전부 빈 괄호 · `gui/main` 전역 `wasOpenedAtLogin`·`openAsHidden`·`--hidden` **0건** | 인자에 `args: ['--hidden']` 을 넣으면 빨강 · (2회차 정정) 인자에 축약 속성 `path` 를 넣어도(`{ openAtLogin, path, name }`) 빨강 |
| **ⓒ 설치본 전용** | `login-item:set`·`login-item:read` 구간 각각 `isPackaged` 첫 위치 < `applyLoginItem(`/`getLoginItemSettings(` 위치 | set 핸들러의 `isPackaged` 검사를 지우면 빨강 |
| **ⓓ 되읽기** | `applyLoginItem` 구간에서 `getLoginItemSettings(` 위치 > `setLoginItemSettings(` 위치 · `classifyLoginItem(` 1건 · `ok: false` 1건 · `login-item:set` 구간에 `/typeof\s+[\w.?]+\s*!==\s*['"]boolean['"]/` 1건 | 되읽기를 지우고 `{ ok: true }` 만 돌려주면 빨강 |
| **ⓔ 사본 없음** | `config.ts` 에 `openAtLogin`·`loginItem`·`autoLaunch` **0건** · `loginItem.ts` 에 `writeFileSync`·`writeConfig` **0건** | `StoredConfig` 에 `openAtLogin?: unknown` 을 넣으면 빨강 |
| **ⓕ 인간 관문** | `loginItem.ts` 에 `daemonControl`·`premarket`·`startDaemon`·`daemon:start` **0건** · `SettingsView.tsx` 의 `PC 시작 시 실행` 앵커부터 다음 `</section>` 까지 `/\d{1,2}:\d{2}/` **0건** · R8-6 문구 정확히 1건 | 안내 문구에 `09:05` 를 넣으면 빨강 |
| **ⓖ 분류 값 단언** (`gui/dist/main/loginItem.js` require · **2회차 정정 — launchItems 픽스처로 교체**) | `item = { name: LOGIN_ITEM_NAME, path: EXEC, scope: 'user', enabled: true }` 기준 · `(false, { launchItems: [item] }, EXEC)` = `unsupported` · `(true, null, EXEC)` = `unknown` · `(true, { launchItems: 'nope' }, EXEC)` = `unknown`(비배열) · 이름 불일치 항목만 있으면 `off` · `scope: 'machine'` 동명 항목만 있으면 `off` · `path` 불일치(다른 경로) 항목은 `unknown` · 동일 이름 항목 2건은 `unknown`(중복) · `path` 대소문자만 다른 항목은 `on`(Windows 경로 대소문자 무시) · `enabled: false` 는 `blocked` · `enabled` 결측은 `unknown` · `LOGIN_ITEM_NAME === 'com.stock.daemon-gui'` | 중복 항목을 `off`/`on`으로 접거나 `enabled` 결측을 `on` 으로 접으면 빨강 |

### `AS-2` (ⓗ~ⓛ)

| 항목 | 재는 것 | 역주입 (**exit code 로만**) |
|------|--------|---------------------------|
| **ⓗ 기본 해제** | `installer.nsh` 에 `StrCpy $AsLoginItem 0` 1건 이상 · `NSD_Uncheck` 1건 · `NSD_Check`(`/NSD_Check\b/`) **0건** · `electron-builder.yml` 에 `oneClick: false` 1건 · `include: build/installer.nsh` 1건 | `${NSD_Check}` 로 바꾸면 빨강 · `oneClick: true` 로 바꾸면 빨강 |
| **ⓘ 설치기는 Run 에 안 쓴다** | `installer.nsh` 전역 `WriteReg` **0건** · `customInstall` 구간에 `$AsLoginItem` 조건 1건 · `MUI_FINISHPAGE_SHOWREADME` **0건** | `WriteRegStr HKCU "…\Run"` 를 넣으면 빨강 |
| **ⓙ 업그레이드 무접촉** | `customUnInstall` 구간에서 `isUpdated` 첫 위치 < `DeleteRegValue` 첫 위치 · `DeleteRegValue` 정확히 2건(Run · StartupApproved\Run) · 페이지 `Show` 함수 구간에 `isUpdated` 1건 | `customUnInstall` 의 `isUpdated` 가드를 지우면 빨강 |
| **ⓚ 리터럴 2벌 동일** | `installer.nsh` 의 `DeleteRegValue` 값 이름 2건 == `LOGIN_ITEM_NAME` · 요청 파일 이름 `login-item-request` 가 `installer.nsh`(쓰기·삭제)와 `loginItem.ts` 양쪽에 존재 | 한쪽 이름을 `com.stock.daemon` 으로 바꾸면 빨강 |
| **ⓛ 소비 순서(idem)** | `function consumeInstallRequest` 구간에서 `isPackaged` 위치 < `unlinkSync` 위치 < `applyLoginItem(` 위치 · 구간에 `await dialog` **0건** · `index.ts` 에 `consumeInstallRequest(` 1건이고 `createWindow()` 뒤 · `applyLoginItem(` 호출자 전역 **정확히 2곳**(`login-item:set` · `consumeInstallRequest`) | `unlinkSync` 를 `applyLoginItem` 뒤로 옮기면 빨강 |

- dist 부재 시 기존 `check('gui 컴파일 산출물 존재 …')` 관례를 따른다.
- ⛔ 역주입 판정은 **`exit code`** 로만.
- 기존 게이트 전건 **그대로 초록**(특히 `G-AR1`·`G-AR2`).

---

## §7. 🚨 분할·착수·커밋 시점 제약

> **`AG` 관측 2·3일차는 2026-09-28(월)부터이고, 현재 기준 코드는 `3beb4fd` 이다**(`AG` 스펙 §8-3 · `docs/WORK-2026-08-12-premarket-two-stage-trigger.md:883`).
> ⚠️ **`AP`·`AV`·`AR` 선례 — 9/27(일)까지 커밋이 끝나지 않으면 `AG` 관측 종료 뒤로 미룬다.** ⛔ 관측일 사이(9/28 이후)에 반쯤 들어가는 것이 가장 나쁘다.

**크기 재평가.** 1회차 `AS` 는 S 였다. 설치 체크박스가 더하는 것은 NSIS 스크립트 1파일(nsDialogs 페이지 · 설치·제거 훅)과 GUI 소비 함수, 그리고 **실물 확인이 설치→로그오프/로그인→재설치→제거 사이클**로 늘어나는 것이다. 코드는 작지만 **검증 사이클이 NSIS 빌드(캐시 함정 이력)·로그인 반복**이라 합계는 **M 에 가깝다** → 9/27 안에 한 커밋으로 끝낸다는 전제가 약하다.

**판정: 둘로 쪼갠다.**

| 단계 | 범위 | 커밋 시점 |
|------|------|-----------|
| **`AS-1`** | §3 R1~R9 · `G-AS1` ⓐ~ⓖ · **값 이름 고정(`LOGIN_ITEM_NAME`)** 포함 | **9/27(일)까지.** 못 하면 `AS-2` 와 함께 관측 뒤로. |
| **`AS-2`** | §3B R10~R12 · `G-AS1` ⓗ~ⓛ · `electron-builder.yml` `include` | **`AG` 관측 종료 뒤**(관측 3일차 다음 날 이후). 관측 전 끼워 넣지 않는다 — `consumeInstallRequest` 가 GUI main 기동 경로를 바꾼다. |

- ⚠️ **`LOGIN_ITEM_NAME` 은 `AS-1` 에 반드시 들어간다** — `AS-1` 이 기본 이름(AppUserModelId)으로 등록을 만들어 두면 `AS-2` 제거기가 그 값을 지울 수 없다(고아 Run 값).
- `AS-1` 과 `AS-2` 사이 기간의 제거는 Run 값을 남긴다(판정 4 이전 상태) — 무해(없는 exe 는 건너뛴다)하고 `AS-2` 뒤 재설치·제거로 정리된다. 허용.
- 각 커밋 직후 **`AG` §8-3 `:883` 문장**을 새 해시로 고친다(**별도 docs 커밋**) — `AS-1`: 괄호 안 체인 끝에 `→ AS-1 <해시>(설정 화면 로그인 자동 실행 토글 · 기본 꺼짐 · 아침 타이머 경로 무변경)`. `AS-2` 는 관측 종료 뒤라 그 문장을 고치지 않는다.
- ⚠️ 관측 기간 중 사용자가 토글을 **켜면** 관측 조건(GUI 기동 주체)이 바뀐다 — 켰다면 관측 기록에 적는다. ⛔ 이 스펙이 관측 절차 문구를 고치지 않는다.

---

## §8. 비범위 (⛔)

- ⛔ 트레이 시작 / 창 숨김 시작(ⓓ 기각).
- ⛔ 로그인 기동 시 데몬 즉시 START(인간 관문).
- ⛔ 개발 실행 등록 지원(R3).
- ⛔ `/S` 사일런트 설치용 켜기 스위치 · 설치기에서 "끄기" 선택지.
- ⛔ 설치 경로가 바뀐 옛 Run 값을 설치기가 추적·수정하는 로직(판정 3 마지막 항이 사용자 경로로 복구한다).
- ⛔ 로그인 시각이 첫 브리핑 슬롯 뒤일 때의 소급 여부 — `AG` 트리거 규칙 소유.
- ⛔ 절전·Windows 업데이트 재부팅 — 후보 `AY`.
- ⛔ 제어 탭 배지 표시 · 웹·미러(R9).

---

## §9. 검증 방법

### `AS-1`
1. `npm --prefix gui run build:main` · `build:renderer` · `npx tsc --noEmit`(gui · renderer) — 0 오류.
2. `node scripts/test-gate.mjs` — `G-AS1` ⓐ~ⓖ + 기존 전건 초록 · **역주입 7종** exit code 로 빨강 확인 후 원복.
3. **개발 실행:** `unsupported` 문구 · 버튼 없음 · `reg query …\Run` 에 electron.exe 항목 0건 · `userData` 경로 기록(§1 재확인 ④).
4. **NSIS 설치본(필수 · 휴장일 또는 데몬 STOP):** ① 첫 실행 → `꺼짐` · Run 항목 0(**R2**) · 🚨 **② `켜기` → 화면이 `켜짐`(되읽기 `on`)으로 바뀌는지가 이 스펙의 핵심 확인이다** — launchItems 판정으로 바꾼 이유가 정확히 이 순간의 거짓(2회차 정정 전에는 실제로는 켜졌는데 화면이 `꺼짐`을 보여주고 500 오류가 났다)을 없애는 것이다. `reg query HKCU\Software\Microsoft\Windows\CurrentVersion\Run`에도 값 이름 `com.stock.daemon-gui`가 실행 파일 경로로 보이는지 함께 확인한다 · ③ 로그오프→로그인 → GUI **창이 보이는 상태로** 뜬다 · 데몬은 뜨지 않는다(가능하면 거래일 자동 START 시각 이전 로그인으로 1회 — 데몬이 기존 규칙대로만 뜨는지) · ④ 작업 관리자에서 끄기 → 설정 다시 열기 → `blocked` → `켜기` → `켜짐` · ⑤ `끄기` → Run 값 소멸 · 로그인 시 안 뜸 · ⑥ R7-3 불일치는 정상 환경에서 재현 불가면 게이트 ⓓ 로 갈음하고 "실물 미재현" 기록(⛔ 레지스트리 권한을 망가뜨려 재현하지 마라).
   ⚠️ Electron 빌드 실패 시 코드보다 electron-builder 캐시를 먼저 의심(메모리 노트).

### `AS-2`
5. `G-AS1` ⓗ~ⓛ + **역주입 5종**.
6. **설치 화면:** 새 설치 → 디렉터리 페이지 다음에 체크박스 페이지 · **해제 상태로 뜬다** · 문구 확인.
7. **체크 설치:** 설치 직후(`앱 실행` 전) `%APPDATA%\<앱 데이터>\login-item-request` 존재(§1 재확인 ⑤) → GUI 기동 → 파일 소멸 · 설정 화면 `켜짐` · Run 값 1건 · 로그인 시 창이 뜬다.
8. **해제 설치 · `/S` 설치:** 요청 파일 0 · Run 항목 0.
9. **재설치 무접촉(판정 3):** `켜짐` 상태에서 체크 **해제**로 재설치 → 여전히 `켜짐`.
10. **제거(판정 4):** `켜짐` 상태에서 제어판 제거 → Run·StartupApproved 값 소멸 · 요청 파일 없음. `꺼짐` 상태 제거 → 오류 없이 끝난다(`DeleteRegValue` 없는 값).
11. **소비 실패(R11-3·5):** 요청 파일을 읽기 전용+삭제 거부 ACL 로 만들어 기동 → 경고 대화상자 · Run 항목 0 · **기동은 계속된다.** 재현이 번거로우면 게이트 ⓛ 로 갈음하고 기록.
12. **개발 실행 비소비(R11-1):** 요청 파일을 둔 채 개발 GUI 기동 → 파일 **남아 있다.**

---

## §10. 배정

| 작업 | 담당 |
|------|------|
| `AS-1`: `loginItem.ts`(R1~R7') · `index.ts` 1줄 · preload·타입 · `useSettings`·`SettingsView`(R8) · §9-3·4 실물 | `dashboard-designer` |
| `AS-1`: `G-AS1` ⓐ~ⓖ + 역주입 | `dashboard-designer` (`arRegion` 재사용) |
| `AS-2`: `installer.nsh`(R10·R12) · `electron-builder.yml` · `consumeInstallRequest`(R11) · §9-6~12 실물 | `dashboard-designer` (GUI 셸·패키징 · 매매 로직 무접촉) |
| `AS-2`: `G-AS1` ⓗ~ⓛ + 역주입 | `dashboard-designer` |
| 리뷰 (`bug:`·`guess:`·`idem:` — 미지의 긍정 접힘 · 되읽기 누락 · 기동 경로 쓰기 · 요청 재적용 · 업그레이드가 설정을 끔 · 인간 관문 혼입) | `code-reviewer` (단계마다) |
| 커밋 `AS-1` · `AS-2` 각 1건 · `AG` §8-3 해시 docs 커밋(`AS-1` 만) | `git-release-manager` (사용자 요청 시) |

---

## §11. 종결 조건

- `AS-1`: 구현 · ⓐ~ⓖ 통과 · 역주입 확인 · 리뷰 차단 0 · §9-3·4 · **9/27 이전 커밋**(못 하면 관측 뒤).
- `AS-2`: 구현 · ⓗ~ⓛ 통과 · 역주입 확인 · 리뷰 차단 0 · §9-6~12 · 관측 종료 뒤 커밋.
- **둘 다 끝난 뒤에만** 백로그 `## 후보 AS` 절을 지우고 이 파일을 `docs/archive/` 로 옮기고 `docs/STATUS.md` 에 두 해시를 남긴다. `AS-1` 만 끝났을 때는 이 파일 상태 헤더에 `AS-1 완료 (<해시>) · AS-2 대기` 만 적는다(⛔ 구현 전에 옮기지 마라 — 2026-08-31 실패 사례).

---

## §12. 열린 질문

- **차단 항목 없음.**
- **확인 사항 1건 (비차단 · 사용자):** 아침 자동화를 돌리는 PC 의 일상 GUI 가 설치본인가 개발 리포인가. 개발 GUI 운영 PC 는 `AS` 의 이득이 0 이다(R3 · 사용자 확정). `AG` §8-3 의 *"개발 GUI 첫 기동 시…"* 문구가 개발 GUI 운영을 시사한다.
- **착수 실측 2건(§1 끝 ④⑤):** `userData` 공유 여부 · 설치기 계산 경로와 `userData` 일치. 틀리면 R3 근거 3의 서술과 R10-3 경로가 바뀌므로 되돌린다.

## §13. `AS-1` 실물 확인 결과 (2026-09-24 사용자 · 설치본 · `2f0c8ae`)

| 항목 | 결과 |
|------|------|
| ① [켜기] → 화면 `켜짐` · Run 에 `com.stock.daemon-gui` | ✅ 통과 (`7bc8283` 에서는 `unknown` — 공백 경로 결함 · 3회차 정정 `2f0c8ae` 로 해소) |
| ② 로그오프→로그인 → GUI 창이 뜬다 · 데몬은 안 뜬다 | ✅ 통과 — **따옴표 없는 공백 경로 Run 값으로도 실제 기동됨** |
| ③ 작업 관리자 `사용 안 함` → 설정 화면 경고(`blocked`) → [켜기] → `켜짐` | ✅ 통과. ⚠️ 작업 관리자 시작 프로그램 탭은 **스스로 새로고침하지 않아** [켜기] 뒤에도 `사용 안 함` 으로 남아 보였다 — 닫았다 다시 열면 `사용`. 결함 아님(개발 PC 재현: [켜기] 가 `StartupApproved` 값을 지우고 되읽기 `enabled:true`) |
| ④ [끄기] → Run 값 소멸 · 로그인해도 안 뜬다 | ✅ 통과 |
| ⑤ 개발 실행 `unsupported` 표시 | 게이트 ⓒ·ⓖ 로 갈음(화면 미확인) |

- **남은 기록(비차단 · 리뷰 권고):** Run 값이 따옴표 없는 공백 경로라 `...\Programs\Stock.exe` 같은 파일이 있으면 그것이 대신 실행될 수 있다(같은 사용자 권한 · 권한 상승 없음). 따옴표를 넣으려면 R4 가 금지한 `path` 인자가 필요하다 — `AS-2` 착수 때 기획자가 판정한다. → ✅ **판정: 유지 (2026-09-24 오케스트레이터).** `path` 인자로 따옴표를 넣으면 R4 금지와 충돌하고 `launchItems` 되읽기 규약이 다시 바뀐다 · 같은 사용자 권한이라 상승 위험 없음 · 로그인 기동은 ② 로 실측 통과.
- **착수 실측 ⑤ (2026-09-24):** 설치기 계산 `$APPDATA\${APP_PRODUCT_FILENAME}` = `Stock Daemon GUI` = `userData` 폴더명 일치(`gui/package.json:3` · `electron-builder.yml:2` 의 `productName` 동일).

## §14. `AS-2` 실물 확인 결과 (2026-09-25 00:00~ · 개발 PC · `a4ba279` 설치 파일 재빌드)

장후 자동 창(15:50~22:00)이 닫힌 뒤 설치본 GUI 를 띄우면 **22:00 이후 `missed` 텔레그램 1건**이 나가므로(마커 부재) **자정 이후** 진행했다. 로그인 기동·설치 화면 체크박스 클릭은 하네스로 불가 — 다른 PC 사용자 확인으로 갈음.

| # | 항목 | 결과 |
|---|------|------|
| A | `/S` 업그레이드 설치(9/9 설치본 위) | ✅ exit 0 · asar 에 AS-2·3회차 정정 코드 포함 · Run 값 0 · 요청 파일 0 · GUI 미기동 |
| B | 요청 파일(체크 설치가 남기는 것과 동일) + 설치본 GUI 기동 | ✅ 파일 소멸 · Run 에 설치 exe 경로 등록 · StartupApproved 부재(=사용) · 실패 경고창 없음(되읽기 `on`) |
| C | 켜진 상태에서 `/S` 재설치(업그레이드 제거기 `--updated`) | ✅ Run 값 **유지** |
| D | `사용 안 함`(StartupApproved `03…`) + 요청 파일 상태에서 `/S` 제거 | ✅ Run·StartupApproved·요청 파일 **전부 소멸** · 설치 폴더 소멸 · `userData/config.json` 보존 |
| E | `/S` 새 설치 | ✅ Run 값 0 · 요청 파일 0(사일런트 = 기본 꺼짐) |
| F | 요청 파일을 둔 채 **개발 GUI** 기동 | ✅ 파일 **그대로 남음** · Run 값 0(`userData` 공유 환경에서 개발 실행 무접촉) |
| — | 설치 화면 체크박스(기본 해제)·체크 설치→첫 기동 `켜짐`·로그인 기동 | ✅ 사용자 확인(2026-09-24 · 다른 PC) |

- 이 PC 의 설치본은 새 빌드로 **꺼짐 상태**로 남겼다(테스트 흔적 0 — Run·StartupApproved·요청 파일 없음).

> 투자 자문 아님 — 모의투자 도구의 GUI·설치 프로그램 변경 스펙이다.
