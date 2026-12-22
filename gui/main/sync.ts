import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { ipcMain } from 'electron'

import { run, tail } from './childProc'
import type { Roots } from './config'
import { premarketRunning, postmarketRunning } from './daemonControl'
import { kisChildEnv, setSyncProbe } from './daemonControl'

/**
 * 상태 동기화 배지·수동 채택 (후보 AU R4-3·R4-4·R4-5 ·
 * `docs/WORK-2026-09-25-au-bidirectional-sync.md`).
 *
 * **판정은 전부 `scripts/sync-state.mjs` 가 갖는다.** 이 모듈은 두 가지만 한다:
 *   1. 그 스크립트가 쓰는 `state/sync-last.json` 을 읽어 배지 문구 재료로 내려준다(판독 전용).
 *   2. 사용자가 충돌 배지의 두 버튼 중 하나를 누르면 `--sync --adopt remote|local` 을 spawn 한다.
 *
 * ⛔ **여기서 Supabase 에 쓰거나 `state/` 를 직접 쓰지 않는다**(R0-1 · gui/main 은 spawn 만).
 * ⛔ **START(수동·자동) 경로에 이 모듈을 엮지 마라**(R4-4 · 08:55 자동 START 순서(`AG`·`BG-3`)를 흔든다).
 * ⛔ **`--force` 를 붙이지 마라** — 채택 방향은 사람이 고른다(R2-9). 인자는 `buildAdoptArgs` 가
 *    유일하게 조립하고, 렌더러가 무엇을 보내든 `'remote'|'local'` 외에는 spawn 하지 않는다.
 */

// 채널명은 preload가 단일 출처다. 값 import는 금지(main이 preload를 실행하면 크래시).
const CHANNELS: Pick<typeof import('./preload').CHANNELS, 'syncStatus' | 'syncAdopt' | 'syncNow'> = {
  syncStatus: 'sync:status',
  syncAdopt: 'sync:adopt',
  syncNow: 'sync:now',
}

/** 장전·장후 자동 스텝과 같은 합계 상한(R4-1·R4-2 의 `SYNC_STEP_TIMEOUT_MS`·`SYNC_TIMEOUT_MS`). */
const SYNC_ADOPT_TIMEOUT_MS = 90_000

/** 배지가 보일 필드 차이·사유 줄 수 — 재배치 출력과 같은 상한(rollover.ts::OUTPUT_LINES). */
const OUTPUT_LINES = 60

/**
 * `sync-state.mjs --sync` 가 **돌지 않은** exit 0 (미설정·로컬 가동 중·다른 PC 데몬 생존).
 * `gui/main/postmarket.ts::SYNC_NOT_RUN` 과 같은 판단이다(문자열 사본은 무해 — 소유자는
 * 그 스크립트의 stdout 마커이고, 여기는 그것을 읽을 뿐 만들지 않는다).
 */
const SYNC_NOT_RUN = /^SYNC_(UNCONFIGURED|BUSY|REMOTE_DAEMON_LIVE)\b/m

// ---------------------------------------------------------------------------
// state/sync-last.json 판독 (R4-3 — 관측 전용, 판정 입력이 아니다)
// ---------------------------------------------------------------------------

export type SyncResult = 'synced' | 'unchanged' | 'conflict' | 'unconfigured' | 'remote-live' | 'failed'

/** `scripts/sync-state.mjs::recordLast` 의 스키마 그대로 — 소유자는 그 함수 하나다. */
export interface SyncLastFile {
  date: string
  at: string
  result: SyncResult
  summary: string
  conflicts: string[]
  adoptable: boolean
}

/** 판독 실패(부재·손상)는 "오늘 동기화 없음" 과 같게 접는다 — 배지가 사실 아닌 것을 말하지 않는다. */
export function readSyncLast(dataRoot: string): SyncLastFile | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(resolve(dataRoot, 'state', 'sync-last.json'), 'utf8'))
    if (!parsed || typeof parsed !== 'object') return null
    const m = parsed as Partial<SyncLastFile>
    return typeof m.date === 'string' && typeof m.result === 'string' ? (m as SyncLastFile) : null
  } catch {
    return null
  }
}

export interface SyncStatus {
  last: SyncLastFile | null
}

// ---------------------------------------------------------------------------
// 채택 실행 (R4-3·R4-5)
// ---------------------------------------------------------------------------

export type SyncAdoptDirection = 'remote' | 'local'
export type SyncAdoptResult = 'done' | 'alert' | 'skipped' | 'failed' | 'busy'

export interface SyncAdoptResponse {
  ok: boolean
  result: SyncAdoptResult
  reason?: string
  exitCode?: number | null
  output?: string[]
}

/**
 * 렌더러가 보낸 값을 spawn 인자로 조립하는 **유일한 자리**. `'remote'|'local'` 이 아니면
 * `null` 을 돌려주고 아무것도 spawn 하지 않는다 — 렌더러가 임의 문자열을 보내도 실행되지 않는다.
 */
export function buildAdoptArgs(direction: unknown): ['--sync', '--adopt', SyncAdoptDirection] | null {
  if (direction !== 'remote' && direction !== 'local') return null
  return ['--sync', '--adopt', direction]
}

let running = false

/** 수동 "지금 동기화"(BT-2) 의 인자 — 고정 `['--sync']`. 렌더러 값은 받지 않는다. */
export function buildSyncNowArgs(): ['--sync'] {
  return ['--sync']
}

export async function runSyncAdopt(roots: Roots, direction: unknown): Promise<SyncAdoptResponse> {
  const tailArgs = buildAdoptArgs(direction)
  if (!tailArgs) {
    return { ok: false, result: 'failed', reason: "direction 은 'remote' 또는 'local' 이어야 합니다." }
  }
  return runSyncState(roots, tailArgs, 'sync-adopt')
}

export function runSyncNow(roots: Roots): Promise<SyncAdoptResponse> {
  return runSyncState(roots, buildSyncNowArgs(), 'sync-now')
}

/** adopt·now 가 공유하는 실행부 — 같은 `running` 플래그·같은 가드·같은 env. */
async function runSyncState(roots: Roots, tailArgs: string[], logName: string): Promise<SyncAdoptResponse> {
  // 아래 세 가드는 전부 첫 await 이전에 동기적으로 돈다 — 사이에 다른 요청이 끼어들 틈이 없다.
  if (running) return { ok: false, result: 'busy', reason: '이미 실행 중입니다.' }
  // 장전 브리핑·장후 정산과 겹치면 이 spawn 이 같은 파일(settings·strategies·positions·regime)을
  // 동시에 건드린다 — `premarket.ts`·`postmarket.ts` 가 이미 등록해 둔 실행 중 판정을 그대로
  // 재사용한다(사본 금지). ⛔ `sync-state.mjs` 자신의 `SYNC_BUSY`(pid 락 기반)만으로는 충분하지
  // 않다 — 락을 아직 쥐지 않은 초반 구간(예: decide-regime 이 `state/regime.json` 을 쓰는 동안)은
  // 그 가드가 못 본다.
  if (premarketRunning()) {
    return { ok: false, result: 'busy', reason: '장전 브리핑이 실행 중입니다 — 끝난 뒤 다시 시도하십시오.' }
  }
  if (postmarketRunning()) {
    return { ok: false, result: 'busy', reason: '장후 정산이 실행 중입니다 — 끝난 뒤 다시 시도하십시오.' }
  }
  // L0 C4-3·4 — 모드·주소는 `.env` 파생 정합 쌍 + 당일 모드 일관성. 실패면 spawn 0 · 기존 `failed` 응답(사유 표시).
  const trading = kisChildEnv(roots.data)
  if (!trading.ok) return { ok: false, result: 'failed', reason: `${trading.reason} — ${trading.detail}` }
  running = true
  try {
    const r = await run(
      process.execPath,
      [
        `--env-file=${resolve(roots.data, '.env')}`,
        resolve(roots.repo, 'scripts', 'sync-state.mjs'),
        ...tailArgs,
      ],
      roots.repo,
      SYNC_ADOPT_TIMEOUT_MS,
      // `postmarket.ts`·`rollover.ts` 와 같은 원천(`kisChildEnv`)의 env — 사본이 갈라지면 한쪽만 늦게 고쳐진다.
      {
        ELECTRON_RUN_AS_NODE: '1',
        STOCK_ROOT: roots.data,
        ...trading.env,
      },
      { dataRoot: roots.data, name: logName },
    )
    const output = tail(`${r.stdout}\n${r.stderr}`, OUTPUT_LINES)
    if (r.code === 0) {
      return { ok: true, result: SYNC_NOT_RUN.test(r.stdout) ? 'skipped' : 'done', exitCode: r.code, output }
    }
    // exit 2 — {settings+strategies} 는 채택됐을 수 있으나 다른 묶음(포지션·국면·팩터)이 아직
    // 막혀 있다. 실패가 아니다(R0-3 ② 그 묶음만 무변경) — 배지가 다시 읽으면 갱신된 사유가 보인다.
    if (r.code === 2) return { ok: true, result: 'alert', exitCode: r.code, output }
    return { ok: false, result: 'failed', exitCode: r.code, reason: output.at(-1) ?? '동기화 실패', output }
  } finally {
    running = false
  }
}

export function registerSync(roots: Roots): void {
  // 후보 CN-4c R2 — 전략 탭 저장 잠금이 이 실행 중 플래그를 본다.
  setSyncProbe(() => running)
  ipcMain.handle(CHANNELS.syncStatus, (): SyncStatus => ({ last: readSyncLast(roots.data) }))

  ipcMain.handle(
    CHANNELS.syncAdopt,
    (_e, payload: unknown): Promise<SyncAdoptResponse> => {
      const p = (payload ?? {}) as { direction?: unknown }
      return runSyncAdopt(roots, p.direction)
    },
  )

  // 인자 0 — 렌더러가 무엇을 보내든 받지 않는다(BT-2).
  ipcMain.handle(CHANNELS.syncNow, (): Promise<SyncAdoptResponse> => runSyncNow(roots))
}
