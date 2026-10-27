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
 * 부모가 `sync-state.mjs` 를 죽이는 합계 상한 — 장전 `scripts/premarket.mjs::SYNC_STEP_TIMEOUT_MS`(이 값을 import) ·
 * 장후 `gui/main/postmarket.ts::SYNC_TIMEOUT_MS`(CJS 라 import 불가 → 리터럴 사본 · `G-AU4 ⓙ` 가 같은 값인지 잰다).
 */
export const SYNC_PARENT_TIMEOUT_MS = 90_000

/**
 * `sync-state.mjs` 가 **첫 쓰기에 들어갈 수 있는** 경과 시간(프로세스 시작부터) 상한. 넘으면 아무것도 쓰지 않고 실패한다.
 * 쓰기 도중 부모 kill 이 떨어지면 로컬만 바뀌고 알림·배지가 없거나(불변식 5) 두 rename 사이에서 끊긴다(불변식 4).
 * 관계: 부모 90초 − 이 값 30초 = 60초 ≥ 커밋 최악(원격 쓰기 최대 6건 × `MIRROR_TIMEOUT_MS` 기본 8초 = 48초 + 로컬 rename ms).
 *   + settings 1건의 스키마 캐시 미스 재시도 대기 ~6초(`CO` · `SCHEMA_CACHE_RETRY` 8×750ms · PGRST204 는 즉시 응답이라는 전제) = 54초.
 * `sync-last.json` 은 알림보다 먼저 쓰므로 kill 이 알림 도중이면 알림만 잃는다.
 * ponytail: `MIRROR_TIMEOUT_MS`·`SCHEMA_CACHE_RETRY` 를 올리면 위 부등식이 깨진다(rest.mjs 에 상한 없음) — 그때는 이 값을 줄인다.
 */
export const SYNC_COMMIT_BUDGET_MS = 30_000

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
