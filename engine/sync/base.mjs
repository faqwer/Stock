/**
 * 동기화 기준 파일 `state/sync-base.json` 판독 (스펙 `AU` R0-9 · docs/WORK-2026-09-25-au-bidirectional-sync.md)
 *
 * **읽기만 한다.** 쓰는 주체는 `scripts/sync-state.mjs` 의 커밋 구간 하나다(동기화 성공 뒤에만).
 * 데몬 부팅 push 게이트(R2-7 · 미러 초기화의 `configPushGate`)도 이 판독을 쓴다 — 두 곳이 기준을
 * 다르게 읽으면 한쪽은 `push`, 다른 쪽은 `conflict` 를 낸다.
 */

import { isHash } from './decide.mjs'
import { readJSON, statePath } from '../state.mjs'

export const SYNC_BASE_FILE = 'sync-base.json'

/**
 * 투영 규약 버전. **투영(`map.mjs` 의 settingsRow·strategyRows)이나 해시 규칙이 바뀌면 올린다** —
 * 옛 해시는 새 투영과 같은 내용에도 다르게 나와, 기준이 있는 채로 `pull`/`push` 오판을 낸다.
 * 다르면 기준 부재로 취급한다(→ 차이가 있으면 충돌 · 첫 대면 절차).
 */
export const PROJECTION_VERSION = 1

/**
 * @returns {{ base: { settings: string|null, strategies: Record<string,string> }|null, note: string|null }}
 *          `base` 가 null 이면 기준 부재다. `note` 는 부재 사유(파일 없음은 null).
 *
 * ★ **판독 실패(손상 JSON · 모양 위반)는 기준 부재다 — 빈 객체로 접지 마라.** 빈 기준은
 *   "모든 키의 기준이 없다" 가 아니라 "기준이 있고 비었다" 로 읽혀, 전략 키가 `deleted-local`
 *   분기를 못 타고 settings 는 첫 대면이 아닌 것처럼 보고된다. 부재는 충돌로 간다(R0-9).
 */
export function readSyncBase() {
  let raw
  try {
    raw = readJSON(statePath(SYNC_BASE_FILE))
  } catch (e) {
    return { base: null, note: `기준 파일 손상 — 기준 없음으로 본다: ${e.message}` }
  }
  if (raw === null) return { base: null, note: null }
  if (raw?.projectionVersion !== PROJECTION_VERSION) {
    return { base: null, note: `기준 파일 투영 버전 ${JSON.stringify(raw?.projectionVersion)} ≠ ${PROJECTION_VERSION} — 기준 없음으로 본다` }
  }
  const s = raw.strategies
  const okSettings = raw.settings === null || isHash(raw.settings)
  const okStrategies = s && typeof s === 'object' && !Array.isArray(s) && Object.values(s).every(isHash)
  if (!okSettings || !okStrategies) return { base: null, note: '기준 파일 모양 위반 — 기준 없음으로 본다' }
  return { base: { settings: raw.settings, strategies: { ...s } }, note: null }
}
