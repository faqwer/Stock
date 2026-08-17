#!/usr/bin/env node
/**
 * 로컬 전략·설정 SSOT 시딩 (docs/WORK-2026-08-17-stage-4-strategies.md §④ S1)
 *
 *   node --env-file=.env scripts/seed-strategies.mjs
 *
 * **`state/strategies.json` · `state/settings.json` 을 초기값으로 만든다.**
 *
 *   - **이미 파일이 있으면 덮어쓰지 않는다** (멱등). 사용자가 편집한 값을 뭉개면 안 된다.
 *   - `writeJSON()` (tmp → rename) 을 그대로 쓴다 — 원자성 규약은 §4.5 한 곳이 소유.
 *   - 값은 마이그레이션 v6 시딩과 **완전히 같다** (§③-1 표). 두 곳이 갈라지면 로컬 SSOT 와
 *     Supabase 미러가 다른 값을 갖는다.
 *
 * S2 부터 데몬이 부팅 시 `ensureLocalSeed()` 를 호출한다 — 사용자가 이 스크립트를
 * 수동으로 돌리는 것을 잊어도 매매 파일이 없어 fail-closed 되지 않게. 여기 로직이
 * 멱등해서(존재 확인) 데몬 부팅 시 매번 불러도 안전하다.
 */

import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { statePath } from '../engine/paths.mjs'
import { writeJSON } from '../engine/state.mjs'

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
}

// §③-4 표. DOWNTREND 컬럼 없음 (C-3).
export const SETTINGS = {
  id: 1,
  uptrend_strategy_key: 'default-uptrend',
  sideways_strategy_key: 'default-sideways',
  correction_strategy_key: 'default-correction',
}

/**
 * 로컬 SSOT 파일을 필요 시 시딩한다. **이미 존재하면 건드리지 않는다** — 사용자가
 * 편집한 값을 뭉개지 않는 것이 이 함수의 유일한 불변식이다.
 *
 * 데몬 부팅 경로(engine/daemon.mjs main)에서 호출된다. 조용히 동작하고 log 로 사실만
 * 남긴다 — 시딩이 매매의 전제라 여기서 던지면 데몬이 죽는다. 파일 시스템 오류는
 * 그대로 위로 던져서 호출부(main)가 catch 로 데몬을 중단시키게 한다 — 상태 파일을
 * 못 만드는 환경은 정상 매매가 불가능하다.
 *
 * @param {(msg: string) => void} log 로그 채널 (기본 noop — CLI 는 자체 console.log 를 씀)
 * @returns {{ wrote: number, kept: number, paths: string[] }} 시딩 결과
 */
export function ensureLocalSeed(log = () => {}) {
  const stratPath = statePath('strategies.json')
  const setPath = statePath('settings.json')
  let wrote = 0
  let kept = 0

  if (existsSync(stratPath)) {
    kept += 1
  } else {
    writeJSON(stratPath, { updatedAt: new Date().toISOString(), strategies: STRATEGIES })
    log(`로컬 SSOT 시딩 — ${stratPath}`)
    wrote += 1
  }

  if (existsSync(setPath)) {
    kept += 1
  } else {
    writeJSON(setPath, { updatedAt: new Date().toISOString(), settings: SETTINGS })
    log(`로컬 SSOT 시딩 — ${setPath}`)
    wrote += 1
  }

  return { wrote, kept, paths: [stratPath, setPath] }
}

// CLI 진입점. 데몬이 import 만 할 때는 이 블록이 실행되지 않는다.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { wrote, kept } = ensureLocalSeed((m) => console.log(`  ✓ ${m}`))
  if (kept > 0 && wrote < 2) {
    console.log(`  (건너뜀 ${kept}건 — 이미 존재하는 파일은 보존)`)
  }
  console.log(`\n완료: 새로 만든 파일 ${wrote}건 · 기존 파일 보존 ${kept}건`)
}
