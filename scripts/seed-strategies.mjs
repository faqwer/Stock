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
}

// §③-4 표. DOWNTREND 컬럼 없음 (C-3).
export const SETTINGS = {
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
