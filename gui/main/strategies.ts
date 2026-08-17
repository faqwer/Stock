import { ipcMain } from 'electron'

import type { Roots } from './config'
import { daemonRunning, guard, premarketRunning } from './daemonControl'
import {
  readSettings,
  readStrategies,
  validateMapping,
  validateStrategy,
  writeMapping,
  writeStrategy,
  type Mapping,
  type Strategy,
} from './strategyFile'

/**
 * 전략 관리 UI 의 main 쪽 (IPC `strategies:read` / `strategies:save` / `strategies:mapping`).
 * WORK-2026-08-17-stage-4-strategies §④ S3.
 *
 * **쓰기 단방향 · 화이트리스트 · 데몬 가동 중 잠금.** `settings.ts`(단계 0.5) 와 같은 규약이다:
 *
 *   - 데몬 또는 장전 브리핑이 도는 중이면 저장을 거부한다(409). 데몬은 부팅 시점의 파일을
 *     읽어 캐시하므로 지금 바꿔봐야 화면과 실동작이 갈라진다. **데몬 재기동을 유도**한다.
 *   - 저장은 사용자가 실제로 편집한 항목만 온다. 부분 갱신은 파일 원자성(§4.6) 을 유지한다 —
 *     같은 파일 안의 다른 전략은 그대로 남는다.
 *   - 화이트리스트: 편집 가능한 필드는 `strategyFile.validateStrategy` 가 소유한다.
 *
 * **`strategy_key` 는 편집 대상이 아니다.** 이미 열린 포지션이 `strategy_key` 를 참조하므로
 * (감사·매도 판정 앵커, §④ S2 스펙) 키를 바꾸면 히스토리와 라이브 포지션이 끊긴다.
 * 이름을 바꾸려면 신규 전략을 추가하고 매핑을 옮긴 뒤 옛 전략을 `active: false` 로 감춘다.
 *
 * **DOWNTREND 이중 방어**(E-3): `validateStrategy` 가 `allowed_regimes` 에 `DOWNTREND` 가
 * 들어가는 저장을 400 으로 거부한다. 마이그레이션 v6 의 CHECK 제약이 짝이다.
 */

const CHANNELS: Pick<
  typeof import('./preload').CHANNELS,
  'strategiesRead' | 'strategiesSave' | 'strategiesMapping'
> = {
  strategiesRead: 'strategies:read',
  strategiesSave: 'strategies:save',
  strategiesMapping: 'strategies:mapping',
}

type IpcFail = { error: string; code: 400 | 409 | 500 }

// ---------------------------------------------------------------------------
// 잠금
// ---------------------------------------------------------------------------

function lockReason(roots: Roots): string | null {
  if (daemonRunning(roots.data)) {
    return '데몬이 가동 중입니다. 전략·매핑 변경은 정지 후에만 가능합니다 — 데몬은 부팅 시점의 파일을 읽어 캐시하므로, 지금 바꾸면 화면과 실동작이 갈라집니다. 저장 후 데몬을 재기동하세요.'
  }
  if (premarketRunning()) {
    return '장전 브리핑이 실행 중입니다. 완료 후 변경하세요 — 파이프라인이 활성 전략의 파라미터를 읽는 중일 수 있습니다.'
  }
  return null
}

function blockedNow(roots: Roots): IpcFail | null {
  const reason = lockReason(roots)
  return reason ? { error: reason, code: 409 } : null
}

// ---------------------------------------------------------------------------
// 읽기
// ---------------------------------------------------------------------------

export interface StrategiesState {
  locked: boolean
  lockReason: string | null
  /** null = 파일 부재. 데몬을 한 번이라도 기동하면 시딩된다 — 화면은 안내 문구를 띄운다. */
  strategies: Record<string, Strategy> | null
  strategiesUpdatedAt: string | null
  mapping: Mapping | null
  mappingUpdatedAt: string | null
}

function buildState(roots: Roots): StrategiesState {
  const lock = lockReason(roots)
  const strat = readStrategies(roots.data)
  const set = readSettings(roots.data)
  return {
    locked: lock !== null,
    lockReason: lock,
    strategies: strat?.strategies ?? null,
    strategiesUpdatedAt: strat?.updatedAt ?? null,
    mapping: set?.settings ?? null,
    mappingUpdatedAt: set?.updatedAt ?? null,
  }
}

// ---------------------------------------------------------------------------
// 저장 — 전략
// ---------------------------------------------------------------------------

interface SaveResult {
  ok: true
  saved: string
}

function saveStrategy(roots: Roots, payload: unknown): SaveResult | IpcFail {
  const blocked = blockedNow(roots)
  if (blocked) return blocked

  const strategy = (payload as { strategy?: unknown } | null)?.strategy
  const check = validateStrategy(strategy)
  if (!check.ok) return { error: check.error, code: 400 }

  // 기존에 있던 키만 수정을 허용한다 — 신규 전략 추가는 이번 단계 UI 에서 지원하지 않는다.
  // 미래에 지원하면 이 게이트를 풀되, `strategy_key` 슬러그화 규약(부록의 URL-safe 소문자·하이픈)을
  // 함께 넣는다. 지금은 시딩된 3종만 편집 가능.
  const current = readStrategies(roots.data)
  if (!current) {
    return {
      error: 'state/strategies.json 이 없습니다. 데몬을 한 번 기동해 시딩을 촉발하세요.',
      code: 409,
    }
  }
  if (!current.strategies[check.value.strategy_key]) {
    return {
      error: `전략 '${check.value.strategy_key}' 이(가) 존재하지 않습니다. 이번 단계 UI 는 기존 전략의 편집만 지원합니다.`,
      code: 400,
    }
  }

  try {
    writeStrategy(roots.data, check.value)
  } catch (e) {
    return { error: `저장 실패: ${e instanceof Error ? e.message : String(e)}`, code: 500 }
  }
  return { ok: true, saved: check.value.strategy_key }
}

// ---------------------------------------------------------------------------
// 저장 — 활성 매핑
// ---------------------------------------------------------------------------

function saveMapping(roots: Roots, payload: unknown): SaveResult | IpcFail {
  const blocked = blockedNow(roots)
  if (blocked) return blocked

  const current = readStrategies(roots.data)
  if (!current) {
    return {
      error: 'state/strategies.json 이 없습니다. 매핑을 저장하려면 전략 파일이 먼저 있어야 합니다.',
      code: 409,
    }
  }

  const mapping = (payload as { mapping?: unknown } | null)?.mapping
  const check = validateMapping(mapping, current.strategies)
  if (!check.ok) return { error: check.error, code: 400 }

  try {
    writeMapping(roots.data, check.value)
  } catch (e) {
    return { error: `저장 실패: ${e instanceof Error ? e.message : String(e)}`, code: 500 }
  }
  return { ok: true, saved: 'mapping' }
}

// ---------------------------------------------------------------------------
// 등록
// ---------------------------------------------------------------------------

export function registerStrategies(roots: Roots): void {
  ipcMain.handle(CHANNELS.strategiesRead, () => guard(() => buildState(roots)))
  ipcMain.handle(CHANNELS.strategiesSave, (_e, payload: unknown) =>
    guard(() => saveStrategy(roots, payload)),
  )
  ipcMain.handle(CHANNELS.strategiesMapping, (_e, payload: unknown) =>
    guard(() => saveMapping(roots, payload)),
  )
}
