/**
 * 경로 결정 한 곳 — 데이터 루트(`STOCK_ROOT`)와 코드 루트 (docs/SystemDesign.md §3.5)
 *
 * **두 루트는 다를 수 있다.** 설치본에서 코드는 NSIS가 관리하는 설치 폴더 안에 있고,
 * 데이터는 그 **밖**에 있다 — 언인스톨·재설치가 `state/positions.json`을 지우면 보유
 * 포지션의 손절선이 통째로 사라지기 때문이다.
 *
 *   데이터 루트: `.env` · `state/` · `logs/` · `cache/`   ← 여기서 정한다
 *   코드 루트:   `engine/` · `scripts/`                    ← 이 파일의 위치에서 나온다
 *
 * **데이터 루트 결정 순서**
 *   1. 환경변수 `STOCK_ROOT` — GUI가 데몬을 spawn할 때 주입한다
 *   2. 없으면 코드 루트 — 개발 모드. 현행 동작 그대로다(하위 호환)
 *
 * `state.mjs`·`notify/telegram.mjs`·`financial-snapshot.mjs`가 각자 `import.meta.url`로 루트를 계산하던
 * 것을 여기로 모은다. 흩어져 있으면 한쪽만 고쳐졌을 때 상태가 두 폴더로 갈리고, 데몬이 빈
 * `positions.json`을 보고 **보유 종목을 인식하지 못한 채 매매를 시작한다.**
 *
 * KIS 토큰 캐시(`kis/auth.mjs`)는 `os.tmpdir()`에 그대로 둔다 — 재발급 가능한 휘발성 값이라
 * 데이터 루트에 섞을 이유가 없고, 백업·이전 시 딸려가면 오히려 혼란스럽다.
 */

import { accessSync, constants, statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 코드가 사는 곳. `engine/`·`scripts/`의 기준이다. */
export const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

/**
 * 프로세스 수명 동안 한 번만 계산한다. 도중에 `STOCK_ROOT`가 바뀌어도 같은 프로세스가
 * 두 폴더에 나눠 쓰는 일은 없어야 한다.
 */
function resolveDataRoot() {
  const raw = (process.env.STOCK_ROOT ?? '').trim()
  if (!raw) return REPO_ROOT

  // 상대경로는 cwd에 따라 조용히 다른 폴더가 된다. 데몬의 cwd는 spawn한 쪽이 정하므로
  // 이 프로세스가 보장할 수 있는 값이 아니다.
  if (!isAbsolute(raw)) {
    throw new Error(`STOCK_ROOT는 절대경로여야 한다 (받은 값: ${raw})`)
  }
  const root = resolve(raw)

  // 없는 경로를 조용히 만들어 주지 않는다. 오타 하나가 빈 state/로 이어지면 데몬이 보유
  // 종목 없이 뜬다(§3.5). 폴더를 만드는 것은 사용자가 경로를 고르는 GUI의 몫이다.
  let st
  try {
    st = statSync(root)
  } catch {
    throw new Error(`STOCK_ROOT 경로가 존재하지 않는다: ${root}`)
  }
  if (!st.isDirectory()) throw new Error(`STOCK_ROOT가 디렉터리가 아니다: ${root}`)
  try {
    accessSync(root, constants.W_OK)
  } catch {
    throw new Error(`STOCK_ROOT에 쓸 수 없다: ${root}`)
  }
  return root
}

/**
 * 런타임 파일이 사는 곳. 개발 모드에서는 `REPO_ROOT`와 같다.
 *
 * 경로를 조립할 때는 아래 `statePath`·`logsPath`·`cachePath`를 쓴다. 이 값을 직접 export하는
 * 것은 **루트 자체를 사람에게 보여줘야 할 때**를 위한 것이다(계좌 잠금의 거부 메시지 등) —
 * 루트가 갈리는 것이 문제의 원인일 때 그 값이 화면에 없으면 원인을 찾을 수 없다.
 */
export const DATA_ROOT = resolveDataRoot()

export const statePath = (...parts) => join(DATA_ROOT, 'state', ...parts)
export const logsPath = (...parts) => join(DATA_ROOT, 'logs', ...parts)
export const cachePath = (...parts) => join(DATA_ROOT, 'cache', ...parts)

/**
 * 백테스트가 미래에 소비할 월별 보존 자산 (스펙 ③ §10 · 검수 §B-5).
 * **절대 삭제하지 않는다** — 지금 안 쌓으면 1년 뒤에도 백테스트가 불가능하다.
 */
export const archivePath = (...parts) => join(DATA_ROOT, 'archive', ...parts)
