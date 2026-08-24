/**
 * Market Pulse IPC 핸들러 (후보 X).
 *
 * `dataRoot/state/market-pulse.json` 을 통째로 읽어 반환한다. 파일이 없거나 파싱 실패면
 * `null` — Market Pulse 는 표시용 참고 지표라 없으면 카드 자리만 빈다(스펙 §3.7 · GUI
 * 카드 규약).
 *
 * **읽기 전용 · 쓰기 없음.** 파일은 fetch-market-pulse.mjs 가 쓰고 여기는 읽기만 한다.
 *
 * **하트비트를 건드리지 않는다.** 읽기 전용 핸들러가 initMirror 를 부르면 감시자에게
 * "데몬이 살아 있다" 는 거짓 신호를 보낸다 (candles.ts 와 같은 이유).
 *
 * **인자가 없다** (candles:read 와 대비된다). 파일 하나 고정이라 ticker path traversal
 * 방어가 필요 없고, 렌더러가 지정할 수 있는 값이 없으면 표면이 더 좁아진다(스펙 §3.7).
 *
 * **드라이런 파일을 열지 않는다.** GUI 는 실보유 데몬의 산출물을 본다 — snapshot·candles 와
 * 같은 규약. 드라이런 산출물은 개발자가 로컬 파일을 직접 확인한다.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { ipcMain } from 'electron'

import type { Roots } from './config'

/**
 * 로컬 Market Pulse 파일 shape — fetch-market-pulse.mjs 가 저장하는 형태.
 * 여기서는 통째로 통과시키므로 상세 shape 검증을 하지 않는다 — 소비처(렌더러 카드)가
 * 필드 존재를 개별 확인한다. 실패한 소스는 sources 에서 통째로 빠져 있다(§3.5).
 */
interface MarketPulseFile {
  updatedAt: string
  asOfDateKst: string
  sources: Record<string, unknown>
}

export function readMarketPulse(roots: Roots): MarketPulseFile | null {
  const filePath = join(roots.data, 'state', 'market-pulse.json')
  try {
    const raw = readFileSync(filePath, 'utf8')
    if (!raw.trim()) return null
    return JSON.parse(raw) as MarketPulseFile
  } catch {
    // 파일 없음 또는 파싱 실패 → null. 카드만 빈다.
    return null
  }
}

/**
 * `market-pulse:read` 핸들러를 ipcMain 에 등록한다.
 *
 * 호출 파라미터: 없음. 반환: 파일 전체 객체 또는 `null`.
 */
export function registerMarketPulse(roots: Roots): void {
  ipcMain.handle('market-pulse:read', (): MarketPulseFile | null => {
    return readMarketPulse(roots)
  })
}
