import { existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

import { app, dialog, ipcMain } from 'electron'

/**
 * PC 로그인 시 GUI 자동 실행 (후보 `AS-1` · 설정 화면 토글).
 *
 * **원천은 OS 하나다(R1).** 등록 상태를 읽는 유일한 방법은 Electron 의 `getLoginItemSettings`
 * 이고, 쓰는 유일한 방법은 이 파일 안의 `applyLoginItem`(내부에서 `setLoginItemSettings` 를
 * 정확히 1곳만 부른다)뿐이다. `StoredConfig`(`config.ts`)에 사본을 두지 않는다 — 사용자는 작업 관리자·
 * Windows 설정 앱으로 우리 모르게 이 값을 바꿀 수 있고, 사본은 그 순간 거짓이 된다.
 *
 * **설치본 전용이다(R3).** 개발 실행(`electron .`)의 기본 인자 등록은 GUI 가 아니라
 * `gui/node_modules/electron/dist/electron.exe` 를 그대로 등록한다 — 로그인 때 뜨는 것은
 * 지금 짠 코드가 아니라 빈 Electron 이다. 또한 개발 실행과 설치본이 동시에 등록되면 어느
 * GUI 가 로그인 때 뜨는지가 기동 순서·`userData` 공유 여부에 달린 비결정적 상태가 된다
 * (스펙 §1 사실 6·10). `!app.isPackaged` 는 OS 를 읽지도 쓰지도 않고 즉시 접는다.
 *
 * **자동 실행은 GUI 창을 띄우는 것까지다(불변식 6).** 이 파일은 데몬·브리핑 제어 모듈을
 * import 하지 않고 그 존재도 모른다 — 데몬 기동은 기존 자동 기동 트리거와 시작 차단 게이트가
 * 그대로 소유한다(인간 관문 무변경).
 */

/**
 * Run 키 값 이름(= `appId`). **기본값(AppUserModelId)에 맡기지 않고 고정한다** — 이름을
 * 고정해야 `AS-2` 제거기가 같은 이름으로 Run 값을 지울 수 있다.
 *
 * ⚠️ **(2회차 정정 · 리뷰 차단)** `name` 은 쓰기(`Settings.name`)에는 있지만 읽기
 * (`getLoginItemSettings()` 의 `openAtLogin`·`executableWillLaunchAtLogin`)에는 대응하는
 * 옵션이 없다 — 그 두 값은 **AppUserModelId 이름의 항목**만 본다(Electron 33.4.11
 * `electron.d.ts` 확인). 이 앱은 `setAppUserModelId` 를 호출하지 않으므로 AUMID 가 이
 * 고정 이름과 다르고, 되읽기는 항상 `off` 로 보인다 — 실제로는 켜졌는데 화면은 "꺼짐" 을
 * 보여주는 가장 나쁜 거짓이다. 그래서 되읽기의 원천은 `launchItems`(이름·경로·활성화
 * 여부를 항목별로 담는 배열)로 바꿨다 — 아래 `classifyLoginItem` 참조. `name` 은 여전히
 * **쓰기** 값 이름을 고정하는 데 쓰고(`AS-2` 제거기가 지울 대상), 읽기 판정에는 쓰지 않는다.
 *
 * ⛔ **`gui/build/installer.nsh` 의 같은 리터럴과 짝이다 — 한쪽만 고치지 마라**
 *   (`G-AS1` ⓚ 가 `AS-2` 에서 문자 단위 동일성을 잰다).
 */
export const LOGIN_ITEM_NAME = 'com.stock.daemon-gui'

/**
 * 설치 화면 체크박스 요청을 담는 1회용 파일 이름(`AS-2`). 값 자체는 무관하고 **존재**가
 * 요청이다 — `consumeInstallRequest` 가 기동 시 1회 소비한다(§3B 판정 2 · R11).
 *
 * ⛔ **`gui/build/installer.nsh` 의 같은 리터럴과 짝이다(쓰기·삭제 양쪽) — 한쪽만 고치지
 *   마라**(`G-AS1` ⓚ).
 */
const INSTALL_REQUEST_FILENAME = 'login-item-request'

export type LoginItemState = 'unsupported' | 'on' | 'off' | 'blocked' | 'unknown'

/**
 * OS 되읽기 결과를 화면 상태로 분류한다 (R5 · 순수 함수 · `G-AS1` ⓖ 값 단언 대상).
 *
 * **판정 원천은 `launchItems` 다(2회차 정정).** `openAtLogin`·`executableWillLaunchAtLogin`
 * 은 AUMID 이름의 항목만 보므로 우리가 고정한 이름으로 쓴 값과 어긋난다(위 `LOGIN_ITEM_NAME`
 * 주석). `execPath` 는 되읽은 항목의 `path` 가 지금 실행 파일과 같은지 대조하는 값이다 —
 * 순수 함수로 두기 위해 인자로 받는다(`process.execPath` 를 직접 참조하지 않는다).
 *
 * 판정 순서(⛔ 바꾸지 마라 — 미지를 긍정으로 접지 않는다):
 * 1. `packaged !== true` → `'unsupported'`
 * 2. `s` 가 객체가 아니거나 `launchItems` 가 배열이 아니면 → `'unknown'`
 * 3. `name === LOGIN_ITEM_NAME && scope === 'user'` 인 항목을 찾는다.
 *    - 0건 → `'off'`(등록된 적 없거나 완전히 지워짐)
 *    - 2건 이상 → `'unknown'`(중복은 미지 — 어느 것이 유효한지 고르지 않는다)
 * 4. 그 항목의 `path`(+ 공백으로 이은 `args` — 아래 3회차 정정)가 `execPath` 와 대소문자
 *    무시로 다르면(또는 문자열이 아니면) →
 *    `'unknown'`(방어 분기 — Electron 은 실행 파일이 지금 exe 와 다른 Run 값을 `launchItems`
 *    에서 이미 걸러 내므로 옛 설치 경로의 고아 항목은 여기 오지 않고 3 의 0건 → `'off'` 가
 *    된다. 그 규약이 바뀌는 날에도 off·on 으로 접지 않도록 남긴다)
 * 5. `enabled === true` → `'on'` · `enabled === false` → `'blocked'` · 그 밖(필드 결측 등)
 *    → `'unknown'`
 */
export function classifyLoginItem(packaged: boolean, s: unknown, execPath: string): LoginItemState {
  if (packaged !== true) return 'unsupported'
  if (typeof s !== 'object' || s === null || !Array.isArray((s as { launchItems?: unknown }).launchItems)) {
    return 'unknown'
  }
  const items = (s as { launchItems: unknown[] }).launchItems
  const matches = items.filter(
    (it) =>
      typeof it === 'object' &&
      it !== null &&
      (it as { name?: unknown }).name === LOGIN_ITEM_NAME &&
      (it as { scope?: unknown }).scope === 'user',
  ) as Array<{ path?: unknown; args?: unknown; enabled?: unknown }>
  if (matches.length === 0) return 'off'
  if (matches.length > 1) return 'unknown'
  const item = matches[0]
  // 3회차 정정(설치본 실물 · 2026-09-24) — Electron 33 은 공백이 든 실행 파일 경로를 **따옴표
  // 없이** Run 값에 쓰고, 되읽을 때 그 값을 공백으로 잘라 path·args 로 나눈다
  // (`...\Stock` + [`Daemon`, `GUI\Stock`, ...]). 우리는 args 를 쓰지 않으므로 path 와 args 를
  // 공백 하나로 다시 이으면 원래 Run 값 = execPath 가 된다. 잇지 않고 path 만 대조하면 설치본에서
  // 항상 unknown 이다. 연속 공백 등으로 복원이 어긋나면 unknown(미지를 접지 않는다).
  if (typeof item.path !== 'string') return 'unknown'
  const args = item.args === undefined ? [] : item.args
  if (!Array.isArray(args) || !args.every((a) => typeof a === 'string')) return 'unknown'
  const cmd = [item.path, ...args].join(' ')
  if (cmd.toLowerCase() !== execPath.toLowerCase()) return 'unknown'
  if (item.enabled === true) return 'on'
  if (item.enabled === false) return 'blocked'
  return 'unknown'
}

export type ApplyLoginItemResult = { ok: true; state: LoginItemState } | { ok: false; error: string }

/** `login-item:read` 응답 — 이름 있는 타입으로 둔다(핸들러 시그니처에 인라인 `{ ... }` 를
 *  섞지 않는다 — 인라인이면 소스 게이트가 반환 타입의 중괄호를 함수 본문으로 오판한다). */
export interface LoginItemReadResponse {
  state: LoginItemState
  reason: string | null
}

/** `login-item:set` 응답 — 위와 같은 이유로 이름 있는 타입. */
export type LoginItemSetResponse = { ok: true; state: LoginItemState } | { error: string; code: 400 | 409 | 500 }

/**
 * 유일한 쓰기 지점 (R1·R2·R7). 호출자는 `login-item:set` 핸들러(`AS-1`)와
 * `consumeInstallRequest`(`AS-2`) 둘뿐이다 — 둘 다 사용자의 명시적 선택(설정 화면 버튼 ·
 * 설치 화면 체크)에서만 출발한다. 기동·창 생성·설정 화면 마운트는 읽기만 한다(R2).
 *
 * `setLoginItemSettings` 는 **반환값도 예외도 없다**(Electron 문서 계약) — 호출 성공이
 * 등록 성공을 말하지 않는다. 그래서 즉시 되읽어 확인한다(idem 이 아니라 진실성 확인).
 */
export function applyLoginItem(openAtLogin: boolean): ApplyLoginItemResult {
  app.setLoginItemSettings({ openAtLogin, name: LOGIN_ITEM_NAME })
  const actual = classifyLoginItem(true, app.getLoginItemSettings(), process.execPath)
  const expected: LoginItemState = openAtLogin ? 'on' : 'off'
  if (actual !== expected) {
    return { ok: false, error: `설정을 적용하지 못했습니다 — Windows 에 기록된 실제 상태: ${actual}` }
  }
  return { ok: true, state: actual }
}

/**
 * IPC 등록 (`login-item:read`·`login-item:set`). **인자 없음** — roots 를 받지 않는다
 * (원천이 OS 하나라 파일 경로가 필요 없다). `index.ts` 의 `registerSettings(roots)` 바로
 * 뒤에서 1줄로 부른다.
 */
export function registerLoginItem(): void {
  ipcMain.handle('login-item:read', (): LoginItemReadResponse => {
    if (!app.isPackaged) return { state: 'unsupported', reason: null }
    try {
      return { state: classifyLoginItem(true, app.getLoginItemSettings(), process.execPath), reason: null }
    } catch (e) {
      // 읽기 실패는 설정 화면 전체의 loadError 로 번지지 않는다 — 이 채널 하나만 unknown.
      return { state: 'unknown', reason: e instanceof Error ? e.message : String(e) }
    }
  })

  ipcMain.handle('login-item:set', (_e, payload: unknown): LoginItemSetResponse => {
    const openAtLoginRaw = (payload as { openAtLogin?: unknown } | null)?.openAtLogin
    if (typeof openAtLoginRaw !== 'boolean') {
      return { error: 'openAtLogin(boolean)이 필요합니다.', code: 400 }
    }
    if (!app.isPackaged) {
      return {
        error: '개발 실행에서는 PC 시작 시 실행을 설정할 수 없습니다 — 설치본에서 켜세요.',
        code: 409,
      }
    }
    // 데몬·브리핑 가동 중에도 허용한다 — lockReason·blockedNow 를 걸지 않는다(R7').
    // 로그인 자동 실행은 창을 띄우는 것뿐이라 `.env` 편집 잠금과 같은 위험이 없다.
    const r = applyLoginItem(openAtLoginRaw)
    if (!r.ok) return { error: r.error, code: 500 }
    return { ok: true, state: r.state }
  })
}

/** 소비 실패·적용 실패를 알리는 경고 대화상자(R11-5). **`await` 하지 않는다** — 기동
 *  경로(창 생성)를 막지 않는다. */
function showInstallRequestFailure(reason: string): void {
  void dialog.showMessageBox({
    type: 'warning',
    title: 'Stock Daemon GUI',
    message: '설치 때 선택한 "PC 시작 시 자동 실행" 을 켜지 못했습니다.',
    detail: `${reason}\n\n⚙ 설정 › PC 시작 시 실행 에서 다시 켤 수 있습니다.`,
    buttons: ['확인'],
  })
}

/**
 * 설치 화면 체크박스 요청을 소비한다(`AS-2` · R11). `index.ts` 의 `createWindow()` 직후
 * 1회 호출한다. 개발 실행은 요청 파일을 보지도 지우지도 않는다(R11-1 — 사실 10: `userData`
 * 를 공유해도 설치본의 요청을 훔치지 않는다).
 *
 * **먼저 지운다(idem).** 지우지 못한 채 적용하면 다음 기동마다 다시 켜져, 사용자가 설정
 * 화면에서 끄기를 눌러도 다음 로그인에 되살아난다 — 요청 1건 = 적용 최대 1회(R11-3).
 */
export function consumeInstallRequest(): void {
  if (!app.isPackaged) return
  const file = join(app.getPath('userData'), INSTALL_REQUEST_FILENAME)
  if (!existsSync(file)) return

  try {
    unlinkSync(file)
  } catch (e) {
    showInstallRequestFailure(e instanceof Error ? e.message : String(e))
    return
  }

  let r: ApplyLoginItemResult
  try {
    r = applyLoginItem(true)
  } catch (e) {
    r = { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
  if (!r.ok) {
    showInstallRequestFailure(r.error)
    return
  }
  console.log('[gui] 설치 시 선택한 "PC 시작 시 자동 실행" 요청을 적용했습니다.')
}
