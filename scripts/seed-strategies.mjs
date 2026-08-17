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
 * S1 종료 시점에서 이 파일들은 만들어지지만 데몬은 **아직 소비하지 않는다** (S2 에서 통합).
 * 즉 이 스크립트를 지금 돌려도 매매 동작은 변하지 않는다.
 */

import { existsSync } from 'node:fs'

import { statePath } from '../engine/paths.mjs'
import { writeJSON } from '../engine/state.mjs'

// §③-1 표. 마이그레이션 0006 시딩과 동일. `trailing_stop_pct` 는 시딩 시점 계산된 명시값.
const STRATEGIES = {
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
const SETTINGS = {
  id: 1,
  uptrend_strategy_key: 'default-uptrend',
  sideways_strategy_key: 'default-sideways',
  correction_strategy_key: 'default-correction',
}

const stratPath = statePath('strategies.json')
const setPath = statePath('settings.json')

let wrote = 0
let kept = 0

if (existsSync(stratPath)) {
  console.log(`  건너뜀 (이미 존재) — ${stratPath}`)
  kept += 1
} else {
  writeJSON(stratPath, { updatedAt: new Date().toISOString(), strategies: STRATEGIES })
  console.log(`  ✓ 시딩 — ${stratPath}`)
  wrote += 1
}

if (existsSync(setPath)) {
  console.log(`  건너뜀 (이미 존재) — ${setPath}`)
  kept += 1
} else {
  writeJSON(setPath, { updatedAt: new Date().toISOString(), settings: SETTINGS })
  console.log(`  ✓ 시딩 — ${setPath}`)
  wrote += 1
}

console.log(`\n완료: 새로 만든 파일 ${wrote}건 · 기존 파일 보존 ${kept}건`)
