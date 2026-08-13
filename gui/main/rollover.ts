import { resolve } from 'node:path'

import { ipcMain } from 'electron'

import { run, tail } from './childProc'
import type { Roots } from './config'
import { daemonRunning } from './daemonControl'
import { BASE_URL_BY_MODE } from './envFile'

/**
 * 익일 손절·익절선 재배치 트리거 (IPC `rollover:run`).
 *
 * **왜 GUI에 붙이나 (단계 2.5 S5).** 워크플로우 C-2는 사용자가 CLI로 돌리는 절차였는데,
 * 설치본에서는 코드 루트와 데이터 루트가 갈라져 **사용자가 `STOCK_ROOT`를 직접 걸어야 한다.**
 * 빠뜨리면 코드 루트의 빈 `state/`에 재배치가 돌고 **실보유 포지션의 손절선은 갱신되지
 * 않는다** — 그러고도 스크립트는 성공으로 끝난다. 그 실수를 없애려고 GUI가 spawn을 소유한다.
 *
 * **판정 로직은 여기 없다.** `scripts/rollover-lines.mjs`를 spawn하는 얇은 껍데기다
 * (`premarket.ts`와 같은 방침) — 재배치 규칙이 TypeScript와 Node 양쪽에 생기면 갈라진다.
 *
 * ★★ **데몬 가동 중에는 거부한다.** 데몬은 틱마다 `positions.json`을 read-modify-write
 *    하므로, 재배치가 같은 파일을 쓰면 **재배치 결과가 통째로 유실된다**(백로그 후보 E-1).
 *    손절선 상향이 조용히 사라지는 형태라 다음 날 아침까지 아무도 모른다. `premarket.ts`가
 *    같은 이유로 같은 가드를 쓴다.
 */

// 채널명은 preload가 단일 출처다. 값 import는 금지(main이 preload를 실행하면 크래시).
const CHANNELS: Pick<typeof import('./preload').CHANNELS, 'rolloverRun'> = {
  rolloverRun: 'rollover:run',
}

/** KIS를 부르지 않는 순수 계산이다(포지션·국면 파일만 읽는다). 장전 브리핑의 10분과 다르다. */
const ROLLOVER_TIMEOUT_MS = 60_000

export type RolloverResult = 'done' | 'failed' | 'busy' | 'blocked'

export interface RolloverResponse {
  ok: boolean
  result: RolloverResult
  at?: string
  /** 어느 파티션을 건드렸는지 — 응답에 실어 화면이 되짚어 보여준다. */
  dryRun?: boolean
  preview?: boolean
  reason?: string
  exitCode?: number | null
  /** 재배치 요약(스크립트 stdout). **성공해도 보여준다** — 무엇이 바뀌었는지가 본문이다. */
  output?: string[]
}

let running = false

export async function runRollover(
  roots: Roots,
  { dryRun, preview }: { dryRun: boolean; preview: boolean },
): Promise<RolloverResponse> {
  // 두 가드 모두 첫 await 이전에 동기적으로 돈다 — 사이에 다른 요청이 끼어들 틈이 없다.
  if (running) return { ok: false, result: 'busy' }
  if (daemonRunning(roots.data)) {
    return {
      ok: false,
      result: 'blocked',
      reason:
        '데몬이 가동 중입니다. 정지 후 실행하십시오 — 가동 중에 재배치하면 데몬이 같은 파일을 덮어써 손절선 상향이 유실됩니다.',
    }
  }
  running = true
  try {
    const r = await run(
      process.execPath,
      [
        `--env-file=${resolve(roots.data, '.env')}`,
        resolve(roots.repo, 'scripts', 'rollover-lines.mjs'),
        ...(dryRun ? ['--dry-run'] : []),
        ...(preview ? ['--preview'] : []),
      ],
      roots.repo,
      ROLLOVER_TIMEOUT_MS,
      // `premarket.ts`와 같은 이유로 모드·주소를 못 박는다. 이 스크립트는 주문을 내지 않지만
      // 셸에 실전 값이 export돼 있으면 `.env` 검증 계층이 실전 조합으로 뜬다.
      // STOCK_ROOT를 빠뜨리면 코드 루트의 빈 state/를 재배치한다 — 이 모듈의 존재 이유다.
      {
        ELECTRON_RUN_AS_NODE: '1',
        STOCK_ROOT: roots.data,
        TRADING_MODE: 'paper',
        KIS_BASE_URL: BASE_URL_BY_MODE.paper,
      },
    )
    const at = new Date().toISOString()
    // 스크립트는 손절선 없이 남은 포지션을 **stderr**로 경보하고 exit code는 그대로 0이다.
    // stdout만 보여주면 그 경보가 화면에서 사라진다 — 붙여서 넘긴다.
    const output = tail(`${r.stdout}\n${r.stderr}`)
    return r.code === 0
      ? { ok: true, result: 'done', at, dryRun, preview, output }
      : { ok: false, result: 'failed', at, dryRun, preview, exitCode: r.code, output }
  } finally {
    running = false
  }
}

export function registerRollover(roots: Roots): void {
  ipcMain.handle(CHANNELS.rolloverRun, async (_e, payload: unknown) => {
    // **기본값으로 메우지 않는다.** dryRun을 추측하면 드라이런 테스트가 실보유 포지션의
    // 손절선을 재배치한다(§4.3 워크플로우 C의 짝 맞추기). `daemon:start`와 같은 방침이다.
    const p = (payload ?? {}) as { dryRun?: unknown; preview?: unknown }
    if (typeof p.dryRun !== 'boolean') {
      return { ok: false, result: 'failed' as const, reason: 'dryRun(boolean)이 필요합니다.' }
    }
    return runRollover(roots, { dryRun: p.dryRun, preview: p.preview === true })
  })
}
