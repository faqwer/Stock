/**
 * 상태 파일 read/write — 원자성 보장 (docs/ARCHITECTURE.md §4.5)
 *
 * 데몬이 중간에 죽어도 파일이 반쪽으로 남지 않도록 tmp → rename 패턴을 쓴다.
 * renameSync는 같은 볼륨 내에서 원자적이다(POSIX·NTFS 모두).
 *
 * trades.jsonl만 append 허용. 나머지는 전체 덮어쓰기.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync, appendFileSync, existsSync } from 'node:fs'
import { dirname } from 'node:path'

import { statePath } from './paths.mjs'

// 데이터 루트 계산은 paths.mjs 한 곳이다(docs/SystemDesign.md §3.5). 여기서 다시 계산하면
// 설치본에서 state/가 두 폴더로 갈린다. 기존 호출부를 위해 그대로 다시 내보낸다.
export { statePath }

/**
 * 보유 포지션 파일 경로. **드라이런과 실거래는 절대 같은 파일을 쓰지 않는다.**
 *
 * 공유하면 드라이런 테스트 한 번이 실보유 종목의 손절선·pending 주문을 덮어쓴다.
 * daily-risk가 같은 이유로 이미 분리돼 있다(daemon.mjs). positions는 소비처가
 * daemon·rollover-lines·settle-day 셋이라, 각자 경로를 계산하면 한 곳을 빠뜨렸을 때
 * 조용히 실거래 파일을 건드린다 — 규칙을 여기 한 곳에 고정한다.
 *
 * 기본값을 두지 않는다. 인자를 빠뜨린 미래의 호출이 조용히 실거래 파일을 건드리는 것이
 * 이 함수가 막으려는 사고이므로, 누락은 즉시 실패해야 한다.
 *
 * @param dryRun 호출자의 --dry-run 플래그 (boolean 필수)
 */
export function positionsPath(dryRun) {
  if (typeof dryRun !== 'boolean') {
    throw new TypeError(`positionsPath(dryRun): boolean이 필요하다 (받은 값: ${dryRun})`)
  }
  return statePath(dryRun ? 'positions.dryrun.json' : 'positions.json')
}

export function readJSON(path) {
  if (!existsSync(path)) return null
  const raw = readFileSync(path, 'utf8')
  if (!raw.trim()) return null
  return JSON.parse(raw)
}

export function writeJSON(path, data) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
  renameSync(tmp, path)
}

export function appendJSONL(path, obj) {
  mkdirSync(dirname(path), { recursive: true })
  appendFileSync(path, JSON.stringify(obj) + '\n', { mode: 0o600 })
}

export function readJSONL(path) {
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line))
}

// ---------- 전략·설정 로더 (WORK-2026-08-17-stage-4-strategies §④ S2) ----------
//
// 로컬 SSOT 는 `state/strategies.json` · `state/settings.json` 이다(SystemDesign §11-1 C안).
// 두 로더 모두 **드라이런/실거래 파일을 가르지 않는다** — 전략 정의는 매매 모드와 독립이고,
// 국면 파라미터를 dryRun 파일로 분리하면 사용자가 GUI에서 편집한 값이 두 벌로 갈라져 어느 쪽이
// 매매에 쓰이는지 모호해진다(daily-risk 는 반대로 분리하는 게 맞다 — 그건 당일 앵커라 dry 오염이
// 실거래 트립 기준을 흔든다).
//
// **fail-open 하지 않는다.** 파일이 없거나 파싱 실패면 `null` 반환 — 호출자(daemon.mjs)가
// fail-closed(paramsFor fallback + 경고)를 결정한다. 이 함수가 기본값을 반환하면 사용자가
// 편집한 전략 파일이 사라진 사실이 조용히 묻힌다.

/**
 * `state/strategies.json` 로드.
 * @returns {object|null} `strategy_key → strategy` 매핑 객체 (예: `{'default-uptrend': {...}}`).
 *                        파일 없거나 파싱 실패면 null. 스키마가 어긋나면 null(호출자가 경고).
 */
export function loadStrategies() {
  try {
    const data = readJSON(statePath('strategies.json'))
    if (!data || typeof data !== 'object') return null
    const strategies = data.strategies
    if (!strategies || typeof strategies !== 'object') return null
    return strategies
  } catch {
    // 손상된 JSON 하나가 데몬을 죽이지 않는다. 호출자가 null 을 받아 fallback 을 태운다.
    return null
  }
}

/**
 * `state/settings.json` 로드.
 * @returns {object|null} 매핑 객체 (예: `{id: 1, uptrend_strategy_key: 'default-uptrend', ...}`).
 *                        파일 없거나 파싱 실패면 null.
 */
export function loadSettings() {
  try {
    const data = readJSON(statePath('settings.json'))
    if (!data || typeof data !== 'object') return null
    const settings = data.settings
    if (!settings || typeof settings !== 'object') return null
    return settings
  } catch {
    return null
  }
}

/**
 * 전략 객체(snake_case)를 `regime.params` shape(camelCase)로 변환한다.
 * `evaluateEntry`·`resolveDailyLossLimit` 이 이 shape 을 기대하므로 여기서 한 번만 변환한다 —
 * 매핑 두 벌을 만들면 한쪽만 고쳤을 때 조용히 갈라진다.
 *
 * `engine/daemon.mjs` 에서 이관됨(스펙 ④ §14 · 6회차 Y1). `build-plan.mjs`·`rollover-lines.mjs`
 * 가 같은 매핑을 필요로 하는데 이 모듈이 이미 관련 함수 4종을 소유하므로 여기로 모은다.
 * 판독 사본을 만들지 마라(daemonPid.mjs 3벌 사례).
 */
export function strategyToParams(strategy) {
  if (!strategy) return null
  return {
    maxPositions: strategy.max_positions,
    positionSizePct: strategy.position_size_pct,
    stopLossPct: strategy.stop_loss_pct,
    takeProfit1Pct: strategy.take_profit_1_pct,
    takeProfit2Pct: strategy.take_profit_2_pct,
    trailingStopPct: strategy.trailing_stop_pct,
    maxDailyLossPct: strategy.max_daily_loss_pct,
    allowNewEntry: strategy.allow_new_entry,
  }
}

/**
 * 국면 → 전략 매핑 컬럼 이름 (settings 테이블 shape 와 정합, §③-4).
 * **DOWNTREND 는 없다** (C-3) — 매핑을 하지 않는 것으로 신규 진입을 자연 스킵한다.
 */
const REGIME_TO_STRATEGY_COLUMN = {
  UPTREND: 'uptrend_strategy_key',
  SIDEWAYS: 'sideways_strategy_key',
  CORRECTION: 'correction_strategy_key',
}

/**
 * 활성 전략 결정 — **순수 함수**.
 *
 * 국면 → settings 매핑 → strategies 조회. DOWNTREND 는 매핑이 없어 자연 null.
 * 매핑된 key 가 strategies 에 없으면(사용자가 GUI 에서 실수로 지웠거나 파일이 갈라졌음)
 * null + warning 을 반환한다 — 호출자(daemon)가 로그·경보를 결정한다.
 *
 * @param {{regime?: string}|null} regime state/regime.json (regime 필드만 본다)
 * @param {object|null} settings loadSettings() 반환값
 * @param {object|null} strategies loadStrategies() 반환값 (strategy_key → strategy)
 * @returns {{ strategy: object|null, key: string|null, warning: string|null }}
 */
export function resolveActiveStrategy(regime, settings, strategies) {
  const regimeName = regime?.regime
  if (!regimeName) return { strategy: null, key: null, warning: null }
  // DOWNTREND: 매핑 자체가 없다 (C-3) — 신규 진입 스킵의 자연 경로. 경고 대상 아니다.
  const column = REGIME_TO_STRATEGY_COLUMN[regimeName]
  if (!column) return { strategy: null, key: null, warning: null }

  if (!settings || typeof settings !== 'object') {
    return { strategy: null, key: null, warning: `settings 없음 — ${regimeName} 활성 전략 결정 불가` }
  }
  const key = settings[column]
  if (typeof key !== 'string' || key.length === 0) {
    return { strategy: null, key: null, warning: `settings.${column} 비어 있음 — ${regimeName} 활성 전략 없음` }
  }
  if (!strategies || typeof strategies !== 'object') {
    return { strategy: null, key, warning: `strategies 없음 — key=${key} 조회 불가` }
  }
  const strategy = strategies[key]
  if (!strategy) {
    return { strategy: null, key, warning: `strategy_key=${key} 가 strategies 에 없음 (${regimeName})` }
  }
  return { strategy, key, warning: null }
}

/**
 * `settings` 의 코어/새틀라이트 몫 판독 — **순수 함수** (스펙 ② §2.2 · §6.1 · G-7).
 *
 * **fail-closed 의 방향은 "미설정 모드" 다.** 값이 없거나 이상하면 두 몫을 0 으로 두고
 * `unsetFallback` 을 세운다 — 계획 편성은 전 자금을 새틀라이트로 돌린다(§6.1). 이것이
 * 안전한 이유는 코어 예산이 0 이면 ③(월간 트랙)이 신규 코어를 **한 건도 열 수 없기** 때문이다.
 * 반대로 이상값을 그대로 믿으면(예: 합계 140) 계획이 기준자산을 넘는 예산을 편성한다.
 *
 * DB 는 `settings_pct_sum` CHECK 로 같은 조건을 막지만, 로컬 SSOT 는 `state/settings.json`
 * 파일이라 사용자가 손으로 편집할 수 있다 — 그래서 코드 쪽에도 같은 가드를 둔다.
 *
 * @param {object|null} settings loadSettings() 반환값
 * @returns {{corePct: number, satellitePct: number, unsetFallback: boolean, warning: string|null}}
 */
export function capitalPcts(settings) {
  const unset = (warning) => ({ corePct: 0, satellitePct: 0, unsetFallback: true, warning })
  if (!settings || typeof settings !== 'object') return unset(null)

  const core = settings.core_pct
  const sat = settings.satellite_pct
  // 둘 다 없는 것은 이상이 아니라 마이그레이션 직후의 정상 상태다 — 경고를 내지 않는다.
  if (core === undefined && sat === undefined) return unset(null)

  const ok = (v) => Number.isInteger(v) && v >= 0 && v <= 100
  if (!ok(core) || !ok(sat)) {
    return unset(`settings.core_pct/satellite_pct 가 0~100 정수가 아니다 (core=${core}, satellite=${sat}) — 미설정 모드로 대체`)
  }
  if (core + sat > 100) {
    return unset(`settings.core_pct + satellite_pct = ${core + sat} > 100 — 미설정 모드로 대체`)
  }
  if (core + sat === 0) return unset(null)
  return { corePct: core, satellitePct: sat, unsetFallback: false, warning: null }
}
