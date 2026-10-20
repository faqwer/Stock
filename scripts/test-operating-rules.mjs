#!/usr/bin/env node
/**
 * 운용 원칙 카드(T-2) 행 조립 회귀 테스트 — 스펙 §4 · `Z-1` 배열화.
 *
 *   node scripts/test-operating-rules.mjs
 *
 * 네트워크·계좌·Supabase 불필요(완전 오프라인). 선행 빌드도 없다.
 *
 * ★ **실물 `.ts` 소스를 그대로 실행한다**(`test-track-record.mjs` 와 같은 방식).
 *   로직을 이 파일에 복사해 두면 원본을 망가뜨려도 전건 통과라 회귀 가치가 0이다.
 *   Node v20 은 `--experimental-strip-types` 가 없으므로 esbuild(vite 의 전이 의존이라
 *   `frontend/node_modules` 에 이미 있다 · 새 의존성 0)로 타입만 벗겨 메모리에서 import 한다.
 *
 * ★★ **두 트리를 함께 태운다** (`Z-1` §8.3 · 축 6). `buildRuleRows` 는 웹과 GUI 에 **사본 2벌**로
 *   존재하고 그 분리는 의도된 것이다(두 트리는 컴포넌트를 공유하지 않는다). 사본을 없애는 대신
 *   **갈라짐을 기계로 잡는다** — 아래 모든 케이스가 양쪽에 같은 입력을 흘리고 `deepEqual` 한다.
 *   한쪽만 고치면 그 순간 빨개진다.
 *
 * ⛔ **이 하네스를 `test-gate.mjs` 로 합치지 마라** — esbuild(`frontend/node_modules`) 선행조건이
 *   주 게이트에 붙는다.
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

const web = await loadTs('frontend/src/lib/operatingRules.ts')
// GUI 사본의 import 는 `import type` 뿐이라 타입 제거만으로 로드된다(런타임 의존 0).
const gui = await loadTs('gui/renderer/src/shared/lib/operatingRules.ts')

/**
 * 두 트리에 같은 입력을 흘리고 **출력이 완전히 같은지** 단언한 뒤 그 결과를 돌려준다.
 * 이하 모든 케이스가 이 함수를 거친다 — 한쪽 트리만 고치면 여기서 잡힌다.
 */
function run(settings, list, activeKey, stale) {
  const a = web.buildRuleRows(settings, list, activeKey, stale)
  const b = gui.buildRuleRows(settings, list, activeKey, stale)
  assert.deepEqual(b, a, '웹과 GUI 의 buildRuleRows 결과가 갈라졌다 — 사본 2벌이 어긋났다')
  return a
}

// ---------------------------------------------------------------------------
// 픽스처 — `Z-1` 이후의 **배열** shape.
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
  // 기본은 3국면 전부 허용 — `isExcluded` 를 재는 케이스만 좁힌다.
  allowed_regimes: ['UPTREND', 'SIDEWAYS', 'CORRECTION'],
  active: true,
  updated_at: '2026-08-24T00:00:00Z',
  ...over,
})

/** ⑤ 출하 기본과 같은 모양 — UPTREND 3전략 · SIDEWAYS 2전략 · CORRECTION 1전략. */
const SETTINGS = {
  id: 1,
  uptrend_strategy_keys: ['turtle-20d-breakout', 'volatility-breakout-lw', 'golden-cross-align'],
  sideways_strategy_keys: ['rsi2-pullback', 'bollinger-lower-reversion'],
  correction_strategy_keys: ['rsi2-pullback'],
  // `Z-8` — 국면 **동시보유 상한**(0017 컬럼 · 미러가 v17+ 에서 push). 전략 정원과 다른 축이다.
  uptrend_max_positions: 5,
  sideways_max_positions: 3,
  correction_max_positions: 2,
  updated_at: '2026-08-24T00:00:00Z',
}
const LIST = [
  strategy('turtle-20d-breakout'),
  strategy('volatility-breakout-lw'),
  strategy('golden-cross-align'),
  strategy('rsi2-pullback'),
  strategy('bollinger-lower-reversion'),
]

/** 국면별 행만 뽑는다. 배열화 이후 한 국면이 여러 행을 낸다. */
const of = (rows, regime) => rows.filter((r) => r.regime === regime)

let n = 0
const check = (name, fn) => {
  fn()
  n += 1
  console.log(`  ✓ ${name}`)
}

console.log('T-2 운용 원칙 — buildRuleRows (웹 ↔ GUI 동형 단언 포함)')

// A. 행 순서는 데이터와 무관하게 고정. DOWNTREND 는 매핑이 없어도 반드시 나온다.
check('A 국면 순서가 고정이고 국면당 배열 길이만큼 행이 나온다 (DOWNTREND 포함)', () => {
  const rows = run(SETTINGS, LIST, null, false)
  assert.deepEqual(
    rows.map((r) => r.regime),
    ['UPTREND', 'UPTREND', 'UPTREND', 'SIDEWAYS', 'SIDEWAYS', 'CORRECTION', 'DOWNTREND'],
  )
  assert.equal(rows.at(-1).body.kind, 'no-entry')
})

check('A2 데이터가 아예 없어도 국면 4행 · 하락장은 여전히 no-entry', () => {
  const rows = run(null, null, null, false)
  assert.equal(rows.length, 4)
  assert.deepEqual(rows.slice(0, 3).map((r) => r.body.kind), ['unmapped', 'unmapped', 'unmapped'])
  assert.equal(rows[3].body.kind, 'no-entry')
})

check('A2b ★ CN-4 — 하락장은 매핑(settings.downtrend_strategy_keys) ∩ (허용 행 ∧ active !== false) 로 켜짐·꺼짐·모름 3상태 · 매핑 순서 보존 · 두 트리 동형', () => {
  const dt = (over = {}) => strategy('downtrend-rs-breakout', { allowed_regimes: ['DOWNTREND'], max_positions: 2, ...over })
  const dtRow = (settings, list) => of(run(settings, list, null, false), 'DOWNTREND')[0]
  const withMap = (v) => ({ ...SETTINGS, downtrend_strategy_keys: v })
  // 켜짐 — 매핑에 있고 활성.
  const on = dtRow(withMap(['downtrend-rs-breakout']), [...LIST, dt()])
  assert.equal(on.body.kind, 'no-entry')
  assert.equal(on.body.state, 'on')
  assert.deepEqual(on.body.mapped.map((x) => x.strategy_key), ['downtrend-rs-breakout'])
  // 꺼짐 — 빈 배열(정상 opt-out) · 매핑에 있으나 active:false(어긋남 = 꺼짐 쪽) · 매핑에 없고 active:true(원천은 매핑).
  assert.equal(dtRow(withMap([]), [...LIST, dt()]).body.state, 'off', '[] 가 꺼짐이 아니다')
  assert.equal(dtRow(withMap(['downtrend-rs-breakout']), [...LIST, dt({ active: false })]).body.state, 'off', '매핑 ∧ active:false 가 꺼짐이 아니다')
  assert.equal(dtRow(withMap([]), [...LIST, dt({ active: true })]).body.state, 'off', 'active 만으로 켜졌다 — 원천은 매핑이다')
  // 모름 — 컬럼 부재(v32 미만) · 원격 null · 손상 · 전략 목록 판독 실패. 꺼짐으로 접지 않는다.
  for (const v of [undefined, null, 'x', {}]) {
    assert.equal(dtRow(withMap(v), [...LIST, dt()]).body.state, null, `모름이 접혔다: ${JSON.stringify(v)}`)
  }
  assert.equal(dtRow(null, [...LIST, dt()]).body.state, null)
  assert.equal(dtRow(withMap(['downtrend-rs-breakout']), null).body.state, null)
  // 허용 행 자체가 없다.
  assert.equal(dtRow(withMap([]), LIST).body.state, 'none')
  // 순서 보존 · 중복 1회 · 허용 밖 원소(다른 국면 전략) 제외.
  const second = dt({ strategy_key: 'second-dt' })
  const ordered = dtRow(withMap(['second-dt', 'downtrend-rs-breakout', 'second-dt', 'turtle-20d-breakout']), [...LIST, dt(), second])
  assert.deepEqual(ordered.body.mapped.map((x) => x.strategy_key), ['second-dt', 'downtrend-rs-breakout'])
  // 다른 국면 행은 하락장 행의 영향을 받지 않는다(하락장 행은 매핑 배열에 끼지 않는다).
  assert.equal(of(run(withMap(['downtrend-rs-breakout']), [...LIST, dt()], null, false), 'UPTREND').length, 3)
})

check('A3 ★★ 배열 순서가 그대로 보존된다 — 순서가 곧 우선순위다 (정렬·중복 제거 금지)', () => {
  const reversed = { ...SETTINGS, uptrend_strategy_keys: ['golden-cross-align', 'turtle-20d-breakout'] }
  const rows = of(run(reversed, LIST, null, false), 'UPTREND')
  assert.deepEqual(
    rows.map((r) => r.body.strategy.strategy_key),
    ['golden-cross-align', 'turtle-20d-breakout'],
  )
})

check('A4 rowKey 가 행마다 유일하다 (React key · 한 국면이 여러 행을 낸다)', () => {
  const rows = run(SETTINGS, LIST, null, false)
  const keys = rows.map((r) => r.rowKey)
  assert.equal(new Set(keys).size, keys.length, `rowKey 가 중복이다: ${keys.join(', ')}`)
})

// B. 정상 매핑.
check('B 배열의 각 전략이 파라미터와 함께 붙는다', () => {
  const rows = run(SETTINGS, LIST, null, false)
  assert.deepEqual(
    of(rows, 'UPTREND').map((r) => r.body.strategy.strategy_key),
    ['turtle-20d-breakout', 'volatility-breakout-lw', 'golden-cross-align'],
  )
  assert.deepEqual(
    of(rows, 'SIDEWAYS').map((r) => r.body.strategy.strategy_key),
    ['rsi2-pullback', 'bollinger-lower-reversion'],
  )
})

check('B2 ★★ 단수 키로 폴백하지 않는다 — 배열이 없으면 unmapped 다', () => {
  // 이것이 `Z-1` 이 없앤 거짓말이다. 단수 키의 소유자는 출하 기본값이지 사용자의 선택이 아니다.
  const legacy = {
    id: 1,
    uptrend_strategy_key: 'turtle-20d-breakout',
    sideways_strategy_key: 'rsi2-pullback',
    correction_strategy_key: 'bollinger-lower-reversion',
    updated_at: '2026-08-24T00:00:00Z',
  }
  const rows = run(legacy, LIST, null, false)
  assert.deepEqual(rows.slice(0, 3).map((r) => r.body.kind), ['unmapped', 'unmapped', 'unmapped'])
})

// C. 활성 강조는 **하트비트 키**로만 결정된다(국면에서 유도하지 않는다 · §2).
check('C ★★ 하트비트 키가 배열에 있으면 그 국면 전 행이 isActive (국면 단위 판정)', () => {
  // 하트비트는 목록의 **첫 전략 하나**만 싣는다(④ §9). `===` 로 재면 나머지 행이 거짓으로
  // 꺼진다 — 데몬은 그 목록 전체로 매매 중이다.
  const rows = run(SETTINGS, LIST, 'turtle-20d-breakout', false)
  assert.deepEqual(of(rows, 'UPTREND').map((r) => r.isActive), [true, true, true])
  assert.deepEqual(of(rows, 'SIDEWAYS').map((r) => r.isActive), [false, false])
})

check('C1b ★★ 하트비트 키가 배열의 두 번째 원소여도 그 국면 전 행이 isActive', () => {
  // 이 스펙의 핵심 회귀다 — `===` 로 되돌리면 즉시 빨개진다.
  const rows = run(SETTINGS, LIST, 'bollinger-lower-reversion', false)
  assert.deepEqual(of(rows, 'SIDEWAYS').map((r) => r.isActive), [true, true])
  assert.deepEqual(of(rows, 'UPTREND').map((r) => r.isActive), [false, false, false])
})

check('C2 stale 하트비트면 강조를 전부 접는다', () => {
  const rows = run(SETTINGS, LIST, 'rsi2-pullback', true)
  assert.ok(rows.every((r) => r.isActive === false))
})

check('C3 활성 키가 null 이면(하락장·매핑 실패) 아무 행도 강조하지 않는다', () => {
  const rows = run(SETTINGS, LIST, null, false)
  assert.ok(rows.every((r) => r.isActive === false))
})

check('C4 ★★ 두 국면이 같은 전략을 담으면 양쪽 국면이 모두 강조된다 (배지 문구가 국면을 주장하면 안 되는 이유)', () => {
  // ⚠️ **출하 기본이 바로 이 상태다** — `rsi2-pullback` 이 sideways·correction 양쪽에 담긴다
  //    (`seed-strategies.mjs`). 데몬이 SIDEWAYS 로 매매 중이어도 CORRECTION 행이 함께 켜진다.
  //
  // ⛔ **그래서 배지 문구를 "지금 이 국면으로 매매 중" 으로 바꾸지 마라** — CORRECTION 행에서
  //    거짓이 된다(1회차 리뷰 차단). `isActive` 는 **현재 국면을 모른다**(카드가 국면을 받지
  //    않는다). 문구는 "지금 사용 중" = *그 전략이 쓰이고 있다* 여야 어느 행에서도 참이다.
  //    ⛔ 국면을 주입해 고치려 하지도 마라 — 카드의 입력 계약이 바뀐다.
  const shared = SETTINGS.sideways_strategy_keys.filter((k) => SETTINGS.correction_strategy_keys.includes(k))
  assert.deepEqual(shared, ['rsi2-pullback'], '픽스처 전제 무효 — 두 국면이 공유하는 키가 있어야 한다')
  const rows = run(SETTINGS, LIST, 'rsi2-pullback', false)
  assert.deepEqual(of(rows, 'SIDEWAYS').map((r) => r.isActive), [true, true])
  assert.deepEqual(of(rows, 'CORRECTION').map((r) => r.isActive), [true])
})

check('C4b ★ 배지 문구는 국면을 주장하지 않는다 (두 트리 대칭 · C4 의 모호성이 거짓이 되지 않게)', () => {
  // 문구 축은 순수 함수가 아니라 **카드**에 있다. C4 가 값만 재고 문구를 안 재서
  // 1회차에 거짓 표시가 통과했다 — 그 구멍을 여기서 막는다.
  const cards = [
    'frontend/src/components/OperatingRulesCard.tsx',
    'gui/renderer/src/shared/components/OperatingRulesCard.tsx',
  ]
  for (const rel of cards) {
    const src = readFileSync(join(ROOT, rel), 'utf8')
    // ⚠️ **앵커는 배지 JSX 다 — 문자열 `'지금 사용 중'` 로 잡지 마라.** 그 문자열의 첫 히트는
    //    파일 위쪽 prop docblock 이고(웹 L31 · GUI L35) 배지는 훨씬 아래(L84 · L97)라,
    //    그 주변을 보면 **배지에 닿지 못해 단언이 초록인 채로 죽는다**(2회차 리뷰가 잡았다 ·
    //    같은 유형이 이 작업에서 두 번째다).
    const at = src.indexOf('row.isActive &&')
    assert.ok(at > 0, `${rel}: isActive 배지 JSX 앵커를 찾지 못했다 — 카드 구조가 바뀌었다`)
    const title = /title="([^"]*)"/.exec(src.slice(at))
    assert.ok(title, `${rel}: isActive 배지에 title 이 없다`)
    assert.ok(
      !title[1].includes('이 국면'),
      `${rel}: 배지 title 이 국면을 주장한다 — 두 국면이 같은 전략을 담으면 거짓이 된다: ${title[1]}`,
    )
  }
})

check('C5 하락장 행은 어떤 키가 와도 강조되지 않는다', () => {
  const rows = run(SETTINGS, LIST, 'DOWNTREND', false)
  const down = of(rows, 'DOWNTREND')[0]
  assert.equal(down.isActive, false)
  assert.equal(down.isDisabled, false)
  assert.equal(down.isExcluded, false)
})

// D. 결함 상태 — 화면이 그대로 말한다.
check('D ★ 원소 하나가 strategies 에 없으면 그 행만 missing (나머지는 그대로 편다)', () => {
  const partial = LIST.filter((s) => s.strategy_key !== 'volatility-breakout-lw')
  const rows = of(run(SETTINGS, partial, null, false), 'UPTREND')
  assert.deepEqual(rows.map((r) => r.body.kind), ['strategy', 'missing', 'strategy'])
  assert.equal(rows[1].body.key, 'volatility-breakout-lw')
})

check('D2 missing 이어도 그 국면이 활성이면 강조는 유지된다', () => {
  // 데몬은 그 목록을 쓰고 있다고 말하는데 전략 행이 없는 상태다 — 강조를 지우면
  // "지금 쓰이는 전략이 사라졌다" 는 사실이 화면에서 약해진다.
  const partial = LIST.filter((s) => s.strategy_key !== 'rsi2-pullback')
  const rows = of(run(SETTINGS, partial, 'bollinger-lower-reversion', false), 'SIDEWAYS')
  assert.equal(rows[0].body.kind, 'missing')
  assert.equal(rows[0].isActive, true)
})

check('D3 빈 배열이면 unmapped (missing 으로 새지 않는다)', () => {
  const rows = run({ ...SETTINGS, correction_strategy_keys: [] }, LIST, null, false)
  const c = of(rows, 'CORRECTION')
  assert.equal(c.length, 1)
  assert.equal(c[0].body.kind, 'unmapped')
})

check('D4 배열 필드가 부재·null·비배열이어도 unmapped 다', () => {
  for (const bad of [undefined, null, 'rsi2-pullback', {}]) {
    const rows = run({ ...SETTINGS, correction_strategy_keys: bad }, LIST, null, false)
    const c = of(rows, 'CORRECTION')
    assert.equal(c.length, 1, `${JSON.stringify(bad)} 에서 행이 ${c.length}개다`)
    assert.equal(c[0].body.kind, 'unmapped', `${JSON.stringify(bad)} 가 unmapped 가 아니다`)
  }
})

check('D5 빈 문자열 원소는 버린다 — missing 행으로 만들지 않는다', () => {
  const rows = of(run({ ...SETTINGS, uptrend_strategy_keys: ['', 'turtle-20d-breakout'] }, LIST, null, false), 'UPTREND')
  assert.deepEqual(rows.map((r) => r.body.strategy.strategy_key), ['turtle-20d-breakout'])
})

check('E active=false 전략은 isDisabled 로 표기하되 파라미터는 그대로 편다', () => {
  const list = LIST.map((s) => (s.strategy_key === 'turtle-20d-breakout' ? { ...s, active: false } : s))
  const rows = of(run(SETTINGS, list, null, false), 'UPTREND')
  assert.equal(rows[0].isDisabled, true)
  assert.equal(rows[0].body.kind, 'strategy')
  assert.equal(rows[1].isDisabled, false)
})

check('E2 ★ allowed_regimes 에 이 국면이 없으면 isExcluded — body 는 strategy 그대로다', () => {
  // 데몬은 이런 전략을 resolveActiveStrategies 에서 조용히 거른다. 사실만 표기하고
  // "안 돌아간다" 고 단정하지 않는다 — 파라미터는 계속 편다.
  const list = LIST.map((s) =>
    s.strategy_key === 'volatility-breakout-lw' ? { ...s, allowed_regimes: ['SIDEWAYS'] } : s,
  )
  const rows = of(run(SETTINGS, list, null, false), 'UPTREND')
  assert.deepEqual(rows.map((r) => r.isExcluded), [false, true, false])
  assert.equal(rows[1].body.kind, 'strategy')
})

check('E3 allowed_regimes 가 부재여도 던지지 않는다 (옛 행 이월 · 제외로 표기)', () => {
  const list = LIST.map((s) => {
    if (s.strategy_key !== 'turtle-20d-breakout') return s
    const { allowed_regimes: _drop, ...rest } = s
    return rest
  })
  const rows = of(run(SETTINGS, list, null, false), 'UPTREND')
  assert.equal(rows[0].isExcluded, true)
  assert.equal(rows[0].body.kind, 'strategy')
})

check('F take_profit_2_pct = null 이 0 으로 접히지 않는다', () => {
  const list = LIST.map((s) => (s.strategy_key === 'turtle-20d-breakout' ? { ...s, take_profit_2_pct: null } : s))
  const rows = of(run(SETTINGS, list, null, false), 'UPTREND')
  assert.equal(rows[0].body.strategy.take_profit_2_pct, null)
})

// ---------------------------------------------------------------------------
// G. `Z-8` — 국면 동시보유 상한(`settings.<regime>_max_positions`).
//
// 전략 정원(`strategy.max_positions`)과 **다른 축이다.** 정원은 후보를 전략에 배정할 때의
// 몫이고, 이쪽이 데몬의 진입을 실제로 막는 값이다(피제수는 단기 매매 보유 수 · 월간 보유 제외 · BY).
// ---------------------------------------------------------------------------
check('G1 ★★ 국면 상한이 그 국면의 모든 행에 실린다 (행마다 다른 값이 아니다)', () => {
  const rows = run(SETTINGS, LIST, null, false)
  assert.deepEqual(of(rows, 'UPTREND').map((r) => r.regimeCap), [5, 5, 5])
  assert.deepEqual(of(rows, 'SIDEWAYS').map((r) => r.regimeCap), [3, 3])
  assert.deepEqual(of(rows, 'CORRECTION').map((r) => r.regimeCap), [2])
})

check('G2 DOWNTREND 행은 regimeCap 이 null 이다 (그 국면에는 컬럼 자체가 없다)', () => {
  const rows = run(SETTINGS, LIST, null, false)
  assert.equal(of(rows, 'DOWNTREND')[0].regimeCap, null)
})

check('G3 ★★ 손상·부재는 null 이다 — 기본값(5/3/2)으로 대체하지 않는다', () => {
  // ⛔ 여기서 대체값을 넣으면 **사용자가 넣지 않은 숫자를 화면이 사실처럼 말한다.**
  //    미러도 같은 축에서 손상 컬럼을 생략한다(`G-Z10`) — 값이 화면에 안 오는 것이 정상 경로다.
  for (const bad of ['5', 3.5, -1, NaN, null, true, [], {}, undefined]) {
    const rows = of(run({ ...SETTINGS, correction_max_positions: bad }, LIST, null, false), 'CORRECTION')
    assert.equal(rows[0].regimeCap, null, `${JSON.stringify(bad)} 가 null 로 접히지 않았다`)
  }
  // 필드 자체가 없는 행(0017 미적용 DB · 미러가 컬럼을 생략한 경우)
  const { correction_max_positions: _drop, ...noField } = SETTINGS
  assert.equal(of(run(noField, LIST, null, false), 'CORRECTION')[0].regimeCap, null)
  // settings 자체가 없으면 전 행 null
  assert.ok(run(null, LIST, null, false).every((r) => r.regimeCap === null))
})

check('G4 ★★ 0 은 유효값이다 — falsy 로 떨구지 않는다 (그 국면 신규 진입 정지)', () => {
  const rows = of(run({ ...SETTINGS, uptrend_max_positions: 0 }, LIST, null, false), 'UPTREND')
  assert.deepEqual(rows.map((r) => r.regimeCap), [0, 0, 0])
})

check('G5 ★★ isRegimeHead 는 국면당 정확히 1건이고 그 국면의 첫 행이다', () => {
  // 같은 값을 3행에 반복하면 그것이 다시 *행 단위 숫자*로 읽힌다 — `Z-8` 이 없애는 오독이다.
  // `unmapped`·`no-entry` 행도 그 국면의 첫 행이면 true 다.
  const rows = run({ ...SETTINGS, correction_strategy_keys: [] }, LIST, null, false)
  for (const regime of ['UPTREND', 'SIDEWAYS', 'CORRECTION', 'DOWNTREND']) {
    const flags = of(rows, regime).map((r) => r.isRegimeHead)
    assert.equal(flags.filter(Boolean).length, 1, `${regime} 의 head 가 ${flags.filter(Boolean).length}건이다`)
    assert.equal(flags[0], true, `${regime} 의 첫 행이 head 가 아니다`)
  }
  assert.equal(of(rows, 'CORRECTION')[0].body.kind, 'unmapped', '픽스처 전제 무효 — unmapped 행이어야 한다')
  assert.equal(of(rows, 'DOWNTREND')[0].body.kind, 'no-entry', '픽스처 전제 무효 — no-entry 행이어야 한다')
})

check('G6 ★ 두 카드가 상한 줄을 isRegimeHead 게이트 아래에서만 그린다 (문구는 두 트리 동일)', () => {
  // 문구·게이트 축은 순수 함수가 아니라 **카드**에 있다(C4b 와 같은 이유).
  // ⚠️ 앵커는 **JSX 조건식**이다 — 문자열 `'국면 동시보유 상한'` 으로 잡으면 각주 문장이
  //    먼저 히트해 게이트에 닿지 못한 채 단언이 초록으로 죽는다(`Z-1` 이 이 유형으로 값을 치렀다).
  const CAP_TITLE = '이 국면일 때 단기 매매 보유 종목 수가 이 값에 도달하면 단기 매매 신규 진입이 멈춥니다 (월간 보유 제외)'
  const seen = []
  for (const rel of [
    'frontend/src/components/OperatingRulesCard.tsx',
    'gui/renderer/src/shared/components/OperatingRulesCard.tsx',
  ]) {
    const src = readFileSync(join(ROOT, rel), 'utf8')
    const at = src.indexOf('row.isRegimeHead')
    assert.ok(at > 0, `${rel}: 상한 줄의 isRegimeHead 게이트를 찾지 못했다`)
    // `regimeCap != null` 까지 함께 봐야 한다 — 없으면 0017 미적용 DB 에서 빈 줄이 뜬다.
    assert.match(
      src.slice(at, at + 60),
      /row\.isRegimeHead && row\.regimeCap != null/,
      `${rel}: 상한 줄이 regimeCap null 검사를 함께 하지 않는다`,
    )
    const block = src.slice(at, at + 500)
    assert.ok(
      block.includes('국면 동시보유 상한 {row.regimeCap}종목'),
      `${rel}: 상한 본문이 게이트 안에 없다`,
    )
    const title = /title="([^"]*)"/.exec(block)
    assert.ok(title, `${rel}: 상한 줄에 title 이 없다`)
    seen.push(title[1])
  }
  assert.equal(seen[0], CAP_TITLE, `웹 카드의 상한 title 이 스펙 문구와 다르다: ${seen[0]}`)
  assert.equal(seen[1], seen[0], `두 트리의 상한 title 이 갈라졌다: ${seen[1]}`)
})

console.log(`\n전건 통과 — ${n}건 (웹 ↔ GUI 동형 포함)`)
