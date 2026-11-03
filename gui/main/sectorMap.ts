/**
 * 섹터 히트맵 IPC 핸들러 (후보 DH).
 *
 * `dataRoot/state/sector-map.json` 을 통째로 읽어 반환한다. 파일이 없거나 파싱 실패·`schema !== 1` 이면
 * `null` — 표시용 지도라 없으면 탭 본문 자리만 빈다(`marketPulse.ts` 와 같은 꼴).
 *
 * **읽기 전용.** 파일은 `scripts/sector-map.mjs`(KRX 전 거래일 지도 · GUI 아침 트리거 `sectorDaily.ts` 가 spawn · `DK`)가 쓰고 여기는 읽기만 한다.
 * **인자가 없다** — 파일 하나 고정이라 렌더러가 지정할 수 있는 경로·값이 없다.
 * **하트비트·미러·KIS 를 건드리지 않는다**(데몬 생존 거짓 신호 · limiter 공유 불가 — 후보 P).
 * **드라이런 파일 분기 없음** — 시장 사실이라 파티션이 갈리지 않는다.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { ipcMain } from 'electron'

import type { Roots } from './config'

/** 통째로 통과시킨다 — 단 렌더러가 배열·문자열로 가정하는 칸의 **모양**은 여기서 본다. */
type SectorMapFile = { schema: 1; stocks: unknown[] } & Record<string, unknown>

/**
 * 렌더러에는 ErrorBoundary 가 없다 — 모양이 어긋난 파일(손편집 · `warnings: {}` 등)이 그대로 가면
 * 섹터 탭을 여는 순간 TypeError 로 App 전체가 언마운트되고 **START 버튼까지 사라진다**(리뷰 권고 · 2026-10-30).
 * 어긋나면 "지도 없음"(`null`)으로 접는다 — 표시용이라 없음이 안전한 쪽이다.
 */
function shapeOk(j: Record<string, unknown>): boolean {
  const arr = (k: string) => Array.isArray(j[k])
  const src = j.source as Record<string, unknown> | null | undefined
  return (
    arr('stocks') &&
    arr('k200Sectors') &&
    arr('krxSectors') &&
    arr('warnings') &&
    (j.band === null || arr('band')) &&
    typeof j.asOfDate === 'string' &&
    (src == null || (typeof src === 'object' && (src.masterMTime == null || typeof src.masterMTime === 'string')))
  )
}

export function readSectorMap(roots: Roots): SectorMapFile | null {
  try {
    const raw = readFileSync(join(roots.data, 'state', 'sector-map.json'), 'utf8')
    if (!raw.trim()) return null
    const j = JSON.parse(raw) as SectorMapFile | null
    if (!j || typeof j !== 'object' || j.schema !== 1 || !shapeOk(j)) return null
    return j
  } catch {
    return null
  }
}

/** `sector-map:read` 핸들러 등록. 호출 파라미터: 없음. 반환: 파일 객체 또는 `null`. */
export function registerSectorMap(roots: Roots): void {
  ipcMain.handle('sector-map:read', (): SectorMapFile | null => readSectorMap(roots))
}
