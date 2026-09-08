#!/usr/bin/env node
/**
 * 운용 원칙 카드(T-2) 행 조립 회귀 테스트 — 스펙 §4.
 *
 *   node scripts/test-operating-rules.mjs
 *
 * 네트워크·계좌·Supabase 불필요(완전 오프라인). 선행 빌드도 없다.
 *
 * ★ **실물 `.ts` 소스를 그대로 실행한다**(`test-track-record.mjs` 와 같은 방식).
 *   로직을 이 파일에 복사해 두면 원본을 망가뜨려도 전건 통과라 회귀 가치가 0이다.
 *   Node v20 은 `--experimental-strip-types` 가 없으므로 esbuild(vite 의 전이 의존이라
 *   `frontend/node_modules` 에 이미 있다 · 새 의존성 0)로 타입만 벗겨 메모리에서 import 한다.
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

let esbuild
try {
  esbuild = require(join(ROOT, 'frontend', 'node_modules', 'esbuild'))
} catch {
  console.error('esbuild 를 찾지 못했습니다 — 선행: npm --prefix frontend install')
  process.exit(1)
}

async function loadTs(rel) {
  const src = readFileSync(join(ROOT, rel), 'utf8')
  const { code } = esbuild.transformSync(src, { loader: 'ts', format: 'esm', target: 'es2022' })
  const b64 = Buffer.from(code, 'utf8').toString('base64')
  return import(`data:text/javascript;base64,${b64}`)
}

const { buildRuleRows } = await loadTs('frontend/src/lib/operatingRules.ts')

// ---------------------------------------------------------------------------
// 픽스처 — 마이그레이션 v6 시딩값 그대로.
// ---------------------------------------------------------------------------
const strategy = (key, over = {}) => ({
  strategy_key: key,
  display_name: `전략 ${key}`,
  max_positions: 5,
  position_size_pct: 15,
  stop_loss_pct: -4,
  take_profit_1_pct: 6,
  take_profit_2_pct: 12,
  trailing_stop_pct: 3,
  max_daily_loss_pct: -5,
  allow_new_entry: true,
  allowed_regimes: ['UPTREND'],
  active: true,
  updated_at: '2026-08-24T00:00:00Z',
  ...over,
})

const SETTINGS = {
  id: 1,
  uptrend_strategy_key: 'turtle-20d-breakout',
  sideways_strategy_key: 'rsi2-pullback',
  correction_strategy_key: 'bollinger-lower-reversion',
  updated_at: '2026-08-24T00:00:00Z',
}
const LIST = [strategy('turtle-20d-breakout'), strategy('rsi2-pullback'), strategy('bollinger-lower-reversion')]

let n = 0
const check = (name, fn) => {
  fn()
  n += 1
  console.log(`  ✓ ${name}`)
}

console.log('T-2 운용 원칙 — buildRuleRows')

// A. 행 순서와 개수는 데이터와 무관하게 고정. DOWNTREND 는 매핑 컬럼이 없어도 반드시 나온다.
check('A 국면 4행이 고정 순서로 나온다 (DOWNTREND 포함)', () => {
  const rows = buildRuleRows(SETTINGS, LIST, null, false)
  assert.deepEqual(
    rows.map((r) => r.regime),
    ['UPTREND', 'SIDEWAYS', 'CORRECTION', 'DOWNTREND'],
  )
  assert.equal(rows[3].body.kind, 'no-entry')
})

check('A2 데이터가 아예 없어도 4행 · 하락장은 여전히 no-entry', () => {
  const rows = buildRuleRows(null, null, null, false)
  assert.equal(rows.length, 4)
  assert.deepEqual(rows.slice(0, 3).map((r) => r.body.kind), ['unmapped', 'unmapped', 'unmapped'])
  assert.equal(rows[3].body.kind, 'no-entry')
})

// B. 정상 매핑.
check('B 매핑된 전략이 파라미터와 함께 붙는다', () => {
  const rows = buildRuleRows(SETTINGS, LIST, null, false)
  assert.equal(rows[0].body.kind, 'strategy')
  assert.equal(rows[0].body.strategy.strategy_key, 'turtle-20d-breakout')
  assert.equal(rows[1].body.strategy.strategy_key, 'rsi2-pullback')
  assert.equal(rows[2].body.strategy.strategy_key, 'bollinger-lower-reversion')
})

// C. 활성 강조는 **하트비트 키**로만 결정된다(국면에서 유도하지 않는다 · §2).
check('C 하트비트 키와 같은 행만 isActive', () => {
  const rows = buildRuleRows(SETTINGS, LIST, 'rsi2-pullback', false)
  assert.deepEqual(rows.map((r) => r.isActive), [false, true, false, false])
})

check('C2 stale 하트비트면 강조를 전부 접는다', () => {
  const rows = buildRuleRows(SETTINGS, LIST, 'rsi2-pullback', true)
  assert.deepEqual(rows.map((r) => r.isActive), [false, false, false, false])
})

check('C3 활성 키가 null 이면(하락장·매핑 실패) 아무 행도 강조하지 않는다', () => {
  const rows = buildRuleRows(SETTINGS, LIST, null, false)
  assert.deepEqual(rows.map((r) => r.isActive), [false, false, false, false])
})

check('C4 두 국면이 같은 전략을 가리키면 두 행 모두 강조된다', () => {
  const shared = { ...SETTINGS, sideways_strategy_key: 'turtle-20d-breakout' }
  const rows = buildRuleRows(shared, LIST, 'turtle-20d-breakout', false)
  assert.deepEqual(rows.map((r) => r.isActive), [true, true, false, false])
})

check('C5 하락장 행은 어떤 키가 와도 강조되지 않는다', () => {
  const rows = buildRuleRows(SETTINGS, LIST, 'DOWNTREND', false)
  assert.equal(rows[3].isActive, false)
  assert.equal(rows[3].isDisabled, false)
})

// D. 결함 상태 — 화면이 그대로 말한다.
check('D 매핑 키가 strategies 에 없으면 missing + 키를 보존한다', () => {
  const rows = buildRuleRows(SETTINGS, [strategy('turtle-20d-breakout')], null, false)
  assert.equal(rows[1].body.kind, 'missing')
  assert.equal(rows[1].body.key, 'rsi2-pullback')
})

check('D2 missing 이어도 하트비트가 그 키를 가리키면 강조는 유지된다', () => {
  // 데몬은 그 키를 쓰고 있다고 말하는데 전략 행이 없는 상태다 — 강조를 지우면
  // "지금 쓰이는 전략이 사라졌다"는 사실이 화면에서 약해진다.
  const rows = buildRuleRows(SETTINGS, [strategy('turtle-20d-breakout')], 'rsi2-pullback', false)
  assert.equal(rows[1].body.kind, 'missing')
  assert.equal(rows[1].isActive, true)
})

check('D3 매핑 컬럼이 빈 문자열이면 unmapped', () => {
  const rows = buildRuleRows({ ...SETTINGS, correction_strategy_key: '' }, LIST, null, false)
  assert.equal(rows[2].body.kind, 'unmapped')
})

check('D4 매핑 컬럼이 null 이어도 unmapped (missing 으로 새지 않는다)', () => {
  const rows = buildRuleRows({ ...SETTINGS, correction_strategy_key: null }, LIST, null, false)
  assert.equal(rows[2].body.kind, 'unmapped')
})

check('E active=false 전략은 isDisabled 로 표기하되 파라미터는 그대로 편다', () => {
  const list = [strategy('turtle-20d-breakout', { active: false }), ...LIST.slice(1)]
  const rows = buildRuleRows(SETTINGS, list, null, false)
  assert.equal(rows[0].isDisabled, true)
  assert.equal(rows[0].body.kind, 'strategy')
  assert.equal(rows[1].isDisabled, false)
})

check('F take_profit_2_pct = null 이 0 으로 접히지 않는다', () => {
  const list = [strategy('turtle-20d-breakout', { take_profit_2_pct: null }), ...LIST.slice(1)]
  const rows = buildRuleRows(SETTINGS, list, null, false)
  assert.equal(rows[0].body.strategy.take_profit_2_pct, null)
})

console.log(`\n전건 통과 — ${n}건`)
