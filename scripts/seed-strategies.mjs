#!/usr/bin/env node
/**
 * 로컬 전략·설정 SSOT 시딩 (docs/WORK-2026-08-17-stage-4-strategies.md §④ S1)
 *
 *   node --env-file=.env scripts/seed-strategies.mjs
 *
 * **`state/strategies.json` · `state/settings.json` 을 초기값으로 만들고, 이미 있으면
 * 누락 키만 채운다** (스펙 ④ 리뷰 반환 · 2026-09-03).
 *
 *   - **존재하는 키는 값이 무엇이든 건드리지 않는다.** 사용자가 편집한 값을 뭉개면 안 된다.
 *   - **없는 키는 채운다.** 존재 확인만 하던 예전 판은 새 필드가 기존 설치에 영원히
 *     도달하지 못했다 — 미러는 push 전용이라 마이그레이션의 DB 승계도 데몬에 닿지 않는다.
 *   - `writeJSON()` (tmp → rename) 을 그대로 쓴다 — 원자성 규약은 §4.5 한 곳이 소유.
 *   - 값은 마이그레이션 시딩(`0006`·`0017`)과 **완전히 같다** (§③-1 표 · ④ §4.1). 두 곳이
 *     갈라지면 로컬 SSOT 와 Supabase 미러가 다른 값을 갖는다.
 *
 * S2 부터 데몬이 부팅 시 `ensureLocalSeed()` 를 호출한다 — 사용자가 이 스크립트를
 * 수동으로 돌리는 것을 잊어도 매매 파일이 없어 fail-closed 되지 않게. 채울 것이 없으면
 * 쓰기 자체를 하지 않으므로 데몬 부팅 시 매번 불러도 안전하다.
 */

import { fileURLToPath } from 'node:url'

import { statePath } from '../engine/paths.mjs'
import {
  EXPOSURE_PCT_DEFAULT,
  MAX_POSITIONS_DEFAULT,
  readJSON,
  writeJSON,
} from '../engine/state.mjs'

// §③-1 표. 마이그레이션 0006 시딩과 동일. `trailing_stop_pct` 는 시딩 시점 계산된 명시값.
export const STRATEGIES = {
  'default-uptrend': {
    strategy_key: 'default-uptrend',
    display_name: '기본 상승장 전략',
    max_positions: 5,
    position_size_pct: 15,
    stop_loss_pct: -4.0,
    take_profit_1_pct: 6.0,
    take_profit_2_pct: 12.0,
    trailing_stop_pct: 3.0,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND'],
    active: true,
  },
  'default-sideways': {
    strategy_key: 'default-sideways',
    display_name: '기본 횡보장 전략',
    max_positions: 3,
    position_size_pct: 10,
    stop_loss_pct: -3.0,
    take_profit_1_pct: 4.0,
    take_profit_2_pct: 8.0,
    trailing_stop_pct: 2.25,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['SIDEWAYS'],
    active: true,
  },
  'default-correction': {
    strategy_key: 'default-correction',
    display_name: '기본 조정장 전략',
    max_positions: 2,
    position_size_pct: 8,
    stop_loss_pct: -2.5,
    take_profit_1_pct: 3.0,
    take_profit_2_pct: 6.0,
    trailing_stop_pct: 1.875,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['CORRECTION'],
    active: true,
  },
  // ③ 소유 상수 — GUI 편집 대상 아님. `apply-plan` §8.2 FK 검증이 코어 후보를 통과시키려면
  // 이 상수의 실체가 반드시 있어야 한다(없으면 코어 편성 전부 exit 1).
  // 값은 마이그레이션 0017 시딩과 정확히 일치해야 한다 — 갈라지면 로컬 SSOT 와 Supabase 미러가
  // 다른 값을 갖는다. `take_profit_1_pct`·`trailing_stop_pct` 는 CHECK(>0) 통과용 극소 양수
  // (0006:48·50 · 코어는 embedded 값 우선이라 실질 미소비).
  'core-monthly-factor': {
    strategy_key: 'core-monthly-factor',
    display_name: '월간 팩터 코어 (③ 소유 · GUI 편집 대상 아님)',
    max_positions: 0,
    position_size_pct: 0,
    stop_loss_pct: -8.0,
    take_profit_1_pct: 0.01,
    take_profit_2_pct: null,
    trailing_stop_pct: 0.01,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND', 'SIDEWAYS', 'CORRECTION'],
    active: true,
  },
  // ---------------------------------------------------------------------------
  // ⑤ 일간 전략 8행 (스펙 ⑤ §10.1 표 · S3). 값은 마이그레이션 0018 시딩과 **정확히 일치**해야
  // 한다 (G-D22) — 갈라지면 로컬 SSOT 와 Supabase 미러가 다른 값을 갖는다.
  //
  //  · `stop_loss_pct` — 국면 기본값 축 그대로 (UPTREND -4.0 · SIDEWAYS -3.0 · CORRECTION -2.5).
  //  · `take_profit_1_pct` — |stop| × 1.75~2.0. ⚠️ **1.5 배(= MIN_RISK_REWARD)로 낮추지 마라** —
  //    호가 반올림만으로 후보의 44~47% 가 R:R 탈락한다(§10.1 4회차 차단 3 · G-D57 이 잠근다).
  //  · `take_profit_2_pct = tp1 × 2` · `trailing_stop_pct = |stop| × 0.75`.
  //  · `max_daily_loss_pct` 는 포트폴리오 단위 지표라 전 전략 동일하다.
  //
  // ⛔ `orb-opening-range` 는 만들지 않는다 (§4.3 사용자 판정) — 실체가 있으면 GUI 에서 켤 수 있다.
  // ⛔ `default-*` 3종 삭제는 S6 이 소유한다. 여기서 지우지 마라.
  // ---------------------------------------------------------------------------
  'turtle-20d-breakout': {
    strategy_key: 'turtle-20d-breakout',
    display_name: '터틀 20일 신고가 돌파',
    max_positions: 2,
    position_size_pct: 12,
    stop_loss_pct: -4.0,
    take_profit_1_pct: 7.0,
    take_profit_2_pct: 14.0,
    trailing_stop_pct: 3.0,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND'],
    active: true,
  },
  'volatility-breakout-lw': {
    strategy_key: 'volatility-breakout-lw',
    display_name: '변동성 돌파 (래리 윌리엄스 · k=0.5)',
    max_positions: 2,
    position_size_pct: 12,
    stop_loss_pct: -4.0,
    take_profit_1_pct: 7.0,
    take_profit_2_pct: 14.0,
    trailing_stop_pct: 3.0,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND'],
    active: true,
  },
  'bollinger-squeeze-breakout': {
    strategy_key: 'bollinger-squeeze-breakout',
    display_name: '볼린저 스퀴즈 돌파',
    max_positions: 2,
    position_size_pct: 10,
    stop_loss_pct: -4.0,
    take_profit_1_pct: 7.0,
    take_profit_2_pct: 14.0,
    trailing_stop_pct: 3.0,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND', 'SIDEWAYS'],
    active: true,
  },
  'bollinger-lower-reversion': {
    strategy_key: 'bollinger-lower-reversion',
    display_name: '볼린저 하단 이탈 후 복귀',
    max_positions: 1,
    position_size_pct: 8,
    stop_loss_pct: -3.0,
    take_profit_1_pct: 5.5,
    take_profit_2_pct: 11.0,
    trailing_stop_pct: 2.25,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['SIDEWAYS', 'CORRECTION'],
    active: true,
  },
  'rsi2-pullback': {
    strategy_key: 'rsi2-pullback',
    display_name: 'RSI(2) 눌림목',
    max_positions: 2,
    position_size_pct: 8,
    stop_loss_pct: -2.5,
    take_profit_1_pct: 5.0,
    take_profit_2_pct: 10.0,
    trailing_stop_pct: 1.875,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['SIDEWAYS', 'CORRECTION'],
    active: true,
  },
  'macd-cross': {
    strategy_key: 'macd-cross',
    display_name: 'MACD 시그널 교차 · 0선 위',
    max_positions: 1,
    position_size_pct: 10,
    stop_loss_pct: -4.0,
    take_profit_1_pct: 7.0,
    take_profit_2_pct: 14.0,
    trailing_stop_pct: 3.0,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND'],
    active: true,
  },
  'golden-cross-align': {
    strategy_key: 'golden-cross-align',
    display_name: '골든크로스 · 정배열',
    max_positions: 1,
    position_size_pct: 10,
    stop_loss_pct: -4.0,
    take_profit_1_pct: 7.0,
    take_profit_2_pct: 14.0,
    trailing_stop_pct: 3.0,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND'],
    active: true,
  },
  'chaikin-ad-line': {
    strategy_key: 'chaikin-ad-line',
    display_name: '차이킨 A/D Line 매집',
    max_positions: 1,
    position_size_pct: 10,
    stop_loss_pct: -4.0,
    take_profit_1_pct: 7.0,
    take_profit_2_pct: 14.0,
    trailing_stop_pct: 3.0,
    max_daily_loss_pct: -5.0,
    allow_new_entry: true,
    allowed_regimes: ['UPTREND', 'SIDEWAYS'],
    active: true,
  },
}

// §③-4 표. DOWNTREND 컬럼 없음 (C-3).
const SETTINGS_BASE = {
  id: 1,
  uptrend_strategy_key: 'default-uptrend',
  sideways_strategy_key: 'default-sideways',
  correction_strategy_key: 'default-correction',
  // 스펙 ② §9-A — 코어/새틀라이트 몫. **기본값 0 은 안전장치다**: 0+0 은 "미설정" 이고
  // 계획 편성이 전 자금을 새틀라이트로 돌린다(현행 동작). 시딩이 자동으로 자금 배분을
  // 바꾸지 않는다. GUI 편집 화면은 ④ 의 몫이라, 그전에는 이 파일을 직접 고친다.
  // ★ Supabase 는 **단방향 미러**다 — DB 를 고쳐도 데몬은 이 파일만 읽는다.
  core_pct: 0,
  satellite_pct: 0,
}

/** 국면 접두사 → 배열 승계에 쓸 옛 단수 키의 시딩 기본값. */
const DEFAULT_STRATEGY_KEY = {
  uptrend: 'default-uptrend',
  sideways: 'default-sideways',
  correction: 'default-correction',
}

/**
 * ④ §4.1 복수 shape 의 9필드 기본값 (배열 3 · `_max_positions` 3 · `_exposure_pct` 3).
 *
 *  - **배열은 그 파일의 옛 단수 키를 승계한다** — `0017` 마이그레이션 절차 2
 *    (`coalesce(..., array[<regime>_strategy_key])`) 와 같은 규칙이다. 사용자가 단수 키를
 *    바꿔 놨는데 시딩 기본으로 되돌리면 그 편집이 사라진다.
 *  - **수치 기본값은 `loadSettings::intOrKeep` 의 부재 승계와 같은 상수를 import 해서 쓴다**
 *    (④ §4.2 · 승계 규칙 이중화 금지). 여기는 파일에 **물리적으로 심는** 자리이고
 *    `loadSettings` 는 **읽을 때** 부재를 승계하는 자리다 — 두 값이 갈라지면 안 된다.
 *
 * @param {object} prev 기존 settings (없으면 `{}`)
 */
function multiShapeDefaults(prev) {
  const out = {}
  for (const p of Object.keys(DEFAULT_STRATEGY_KEY)) {
    const legacy = prev[`${p}_strategy_key`]
    out[`${p}_strategy_keys`] = [
      typeof legacy === 'string' && legacy ? legacy : DEFAULT_STRATEGY_KEY[p],
    ]
    out[`${p}_max_positions`] = MAX_POSITIONS_DEFAULT[p]
    out[`${p}_exposure_pct`] = EXPOSURE_PCT_DEFAULT
  }
  return out
}

/** 신규 설치가 처음부터 ④ shape 이 되게 한다 (단수 컬럼 + 자금 몫 + 복수 9필드 · §4.1). */
export const SETTINGS = { ...SETTINGS_BASE, ...multiShapeDefaults(SETTINGS_BASE) }

/**
 * `defaults` 중 `target` 에 **물리적으로 없는 키만** 채운다. 존재하는 키는 값이 무엇이든
 * 건드리지 않는다 — 사용자 편집값 보존이 이 파일의 유일한 불변식이고, 손상값을 여기서
 * "고치면" ④ §4.2 의 세 지점 연쇄(`loadSettings` → `build-plan` → `apply-plan intIn`)가
 * 통째로 무의미해진다. `core_pct`/`satellite_pct` 의 기존 값도 이 규칙으로 보존된다.
 *
 * @returns {string[]} 채운 키 목록 (빈 배열이면 쓸 것이 없다)
 */
function fillMissing(target, defaults) {
  const filled = []
  for (const [k, v] of Object.entries(defaults)) {
    if (target[k] !== undefined) continue
    target[k] = v
    filled.push(k)
  }
  return filled
}

/**
 * 파일이 없으면 시딩하고, 있으면 **누락 키만 채운다**.
 *
 * 파싱 실패·shape 이상은 **던지지도 덮어쓰지도 않는다.** 이 함수는 데몬 부팅 경로라 여기서
 * 던지면 그날 손절 감시가 0 이 되고, 손상 파일을 덮으면 복구 가능한 사용자 데이터가 사라진다.
 * 그런 파일은 `loadStrategies`/`loadSettings` 가 null 로 fail-closed 한다. 파일시스템 오류
 * (쓰기 불가 등)는 `writeJSON` 이 그대로 위로 던진다 — 상태 파일을 못 만드는 환경은 정상
 * 매매가 불가능하다.
 *
 * @param {string} path 대상 파일
 * @param {'strategies'|'settings'} field 최상위 필드명
 * @param {(prev: object) => object} defaultsFor 기존 값을 받아 기본값 객체를 만든다
 * @param {(msg: string) => void} log
 */
function ensureFile(path, field, defaultsFor, log) {
  let data
  try {
    data = readJSON(path)
  } catch (e) {
    log(`⚠️  ${path} 파싱 실패 — 시딩·보강을 건너뛴다 (${e.message}) · 로더가 fail-closed 한다`)
    return { wrote: 0, kept: 1, filled: [] }
  }

  if (data === null) {
    writeJSON(path, { updatedAt: new Date().toISOString(), [field]: defaultsFor({}) })
    log(`로컬 SSOT 시딩 — ${path}`)
    return { wrote: 1, kept: 0, filled: [] }
  }

  const current = data[field]
  if (!current || typeof current !== 'object' || Array.isArray(current)) {
    log(`⚠️  ${path} 의 '${field}' 가 객체가 아니다 — 보강을 건너뛴다 · 로더가 fail-closed 한다`)
    return { wrote: 0, kept: 1, filled: [] }
  }

  const filled = fillMissing(current, defaultsFor(current))
  if (filled.length === 0) return { wrote: 0, kept: 1, filled }

  // 원자적 쓰기(tmp → rename)는 writeJSON 이 소유한다. 최상위의 다른 키는 스프레드로 보존한다.
  writeJSON(path, { ...data, updatedAt: new Date().toISOString(), [field]: current })
  log(`로컬 SSOT 보강 — ${path} · 누락 키 ${filled.length}건 추가: ${filled.join(', ')}`)
  return { wrote: 0, kept: 1, filled }
}

/**
 * 로컬 SSOT 파일을 시딩하고 **누락 키를 채운다**.
 *
 * **사용자가 편집한 값은 절대 뭉개지 않는다** — 존재하는 키는 그대로 두고 없는 키만 채운다.
 * 존재 확인만 하던 예전 판은 멱등했지만, 그래서 ④ 가 새로 요구하는 9필드와
 * `core-monthly-factor` 상수가 **기존 설치에 영원히 도달하지 않았다**(미러는 push 전용이라
 * `0017` 의 DB 승계도 데몬에 닿지 않는다 — 로컬 파일이 SSOT다). 그 결과가 셋이었다:
 * GUI 렌더 크래시(배열 부재) · `resolveActiveStrategies` fail-closed 로 신규 진입 0 ·
 * `apply-plan` §8.2 FK 가 `core-monthly-factor` 를 못 찾아 그날 계획 전체 exit 1.
 *
 * 데몬 부팅 경로(engine/daemon.mjs main)에서 호출된다. 채운 내용은 log 로 사실만 남긴다.
 *
 * @param {(msg: string) => void} log 로그 채널 (기본 noop — CLI 는 자체 console.log 를 씀)
 * @returns {{ wrote: number, kept: number, filled: string[], paths: string[] }} 시딩 결과
 */
export function ensureLocalSeed(log = () => {}) {
  const stratPath = statePath('strategies.json')
  const setPath = statePath('settings.json')

  const a = ensureFile(stratPath, 'strategies', () => STRATEGIES, log)
  const b = ensureFile(setPath, 'settings', (prev) => ({ ...SETTINGS, ...multiShapeDefaults(prev) }), log)

  return {
    wrote: a.wrote + b.wrote,
    kept: a.kept + b.kept,
    filled: [...a.filled, ...b.filled],
    paths: [stratPath, setPath],
  }
}

// CLI 진입점. 데몬이 import 만 할 때는 이 블록이 실행되지 않는다.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { wrote, kept, filled } = ensureLocalSeed((m) => console.log(`  ✓ ${m}`))
  if (kept > 0 && wrote < 2 && filled.length === 0) {
    console.log(`  (건너뜀 ${kept}건 — 이미 존재하는 파일은 보존)`)
  }
  console.log(
    `\n완료: 새로 만든 파일 ${wrote}건 · 기존 파일 보존 ${kept}건 · 채운 누락 키 ${filled.length}건`,
  )
}
