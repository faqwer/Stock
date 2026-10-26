#!/usr/bin/env node
/**
 * 신호 레이더 집계 회귀 테스트 — T-3 S3 (frontend/src/lib/signalRadar.ts).
 *
 *   node scripts/test-signal-radar.mjs
 *
 * 네트워크·계좌·Supabase 불필요(완전 오프라인). 선행 빌드도 없다.
 *
 * ★ **실물 `.ts` 소스를 그대로 실행한다**(`test-track-record.mjs` 와 같은 방식).
 *   로직을 이 파일에 복사해 두면 원본을 망가뜨려도 전건 통과라 회귀 가치가 0이다.
 *   Node v20 은 `--experimental-strip-types` 가 없으므로 esbuild(vite 의 전이 의존이라
 *   `frontend/node_modules` 에 이미 있다 · 새 의존성 0)로 타입만 벗겨 메모리에서 import 한다.
 *
 * 이 파일이 지키는 것: **모르는 값을 0으로 접지 않는다.** 채점 전·채점 실패·진입 판정
 * 불가가 집계에 섞이면 "사지 않은 후보의 성과" 라는 이 카드의 주장 자체가 거짓이 된다.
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

// 묶어서 싣는다(후보 CY) — signalRadar.ts 가 ./strategyGroup 을 import 한다. data: URL 은 상대 경로를 못 푼다.
async function loadTs(rel) {
  const out = esbuild.buildSync({
    entryPoints: [join(ROOT, rel)],
    bundle: true,
    write: false,
    format: 'esm',
    target: 'es2022',
    platform: 'node',
    logLevel: 'silent',
  })
  const b64 = Buffer.from(out.outputFiles[0].text, 'utf8').toString('base64')
  return import(`data:text/javascript;base64,${b64}`)
}

const {
  isScored,
  returnPct,
  sortSignals,
  summarize,
  strategyTabs,
  filterBySelection,
  listedSignals,
  sameSelection,
  selectionKey,
  ALL_SIGNALS,
  filterByOutcome,
  sortListed,
  groupByDate,
} = await loadTs('frontend/src/lib/signalRadar.ts')
const { plainTagDetail, groupKeyOf, namesByTicker } = await loadTs('frontend/src/lib/strategyGroup.ts')

// ---------------------------------------------------------------------------
// 픽스처 — v12 signals 행 모양 그대로.
// ---------------------------------------------------------------------------
const sig = (over = {}) => ({
  ticker: '035720',
  capture_date: '2026-07-01',
  dry_run: false,
  name: '카카오',
  market: 'KOSPI',
  source: 'screener',
  strategy_tag: 'UPTREND',
  rationale: null,
  regime: 'UPTREND',
  captured_price: 50000,
  trigger_price: 50000,
  stop_loss: 48500,
  take_profit_1: 53000,
  captured_at: '2026-07-01T09:05:00Z',
  tracking_status: 'done',
  bars_observed: 20,
  horizon_close: 55000, // +10%
  max_high: 56000,
  min_low: 49000,
  hit_stop: false,
  hit_target: true,
  entered: false,
  outcome_at: '2026-08-05T15:45:00Z',
  ...over,
})

/**
 * 근사 비교. 수익률은 `close / captured - 1` 이라 부동소수점 오차가 남는다
 * (55000/50000 - 1 = 0.10000000000000009). 화면은 소수 2자리로 자르므로 그 아래는
 * 의미가 없다 — 여기서 엄격 비교를 고집하면 테스트만 깨지고 잡히는 결함은 없다.
 */
const near = (actual, expected, eps = 1e-9) => {
  if (expected === null || actual === null) {
    assert.equal(actual, expected)
    return
  }
  assert.ok(Math.abs(actual - expected) < eps, `기대 ${expected} / 실제 ${actual}`)
}

let n = 0
const check = (name, fn) => {
  fn()
  n += 1
  console.log(`  ✓ ${name}`)
}

console.log('T-3 신호 레이더 — signalRadar.ts')

// ── 수익률 ─────────────────────────────────────────────────────
check('A 포착가 대비 종가 수익률', () => {
  near(returnPct(sig()), 10)
  near(returnPct(sig({ horizon_close: 45000 })), -10)
})

check('A2 채점 전 신호는 수익률이 없다 (0%가 아니다)', () => {
  assert.equal(returnPct(sig({ tracking_status: 'tracking', horizon_close: null })), null)
  assert.equal(isScored(sig({ tracking_status: 'tracking', horizon_close: null })), false)
})

check('A3 채점 불가(failed)도 수익률이 없다', () => {
  assert.equal(returnPct(sig({ tracking_status: 'failed', horizon_close: null, bars_observed: 0 })), null)
})

check('A4 종가가 없으면 done 이어도 계산하지 않는다', () => {
  assert.equal(returnPct(sig({ horizon_close: null })), null)
})

// ── 요약 ───────────────────────────────────────────────────────
check('B 상태별 건수를 센다', () => {
  const s = summarize([
    sig(),
    sig({ ticker: '000660', tracking_status: 'tracking', horizon_close: null }),
    sig({ ticker: '005930', tracking_status: 'failed', horizon_close: null, bars_observed: 0 }),
  ])
  assert.deepEqual([s.total, s.scored, s.tracking, s.failed], [3, 1, 1, 1])
})

check('B2 평균은 채점된 것만 센다 (추적 중이 분모에 안 들어간다)', () => {
  const s = summarize([
    sig({ horizon_close: 55000 }), // +10
    sig({ ticker: '000660', horizon_close: 45000 }), // -10
    sig({ ticker: '005930', tracking_status: 'tracking', horizon_close: null }),
  ])
  near(s.avgReturnPct, 0)
  assert.equal(s.scored, 2)
})

// ★ 이 카드의 핵심 숫자다. 산 종목이 섞이면 스크리너만의 성적이 아니게 된다.
check('C ★ 미진입 평균은 entered === false 만 센다', () => {
  const s = summarize([
    sig({ entered: false, horizon_close: 55000 }), // +10 · 미진입
    sig({ ticker: '000660', entered: true, horizon_close: 60000 }), // +20 · 진입 → 제외
    sig({ ticker: '005930', entered: null, horizon_close: 40000 }), // -20 · 판정불가 → 제외
  ])
  near(s.avgReturnNotEntered, 10)
  assert.equal(s.notEnteredCount, 1)
  // 전체 평균에는 셋 다 들어간다(+10, +20, -20 → 10/3)
  near(s.avgReturnPct, 10 / 3)
})

check('C2 ★ entered null 을 "안 샀다" 로 접지 않는다', () => {
  const s = summarize([sig({ entered: null })])
  assert.equal(s.notEnteredCount, 0)
  assert.equal(s.avgReturnNotEntered, null)
})

check('D 승률은 채점된 것 중 수익률 > 0 의 비율', () => {
  const s = summarize([
    sig({ horizon_close: 55000 }),
    sig({ ticker: '000660', horizon_close: 45000 }),
    sig({ ticker: '005930', horizon_close: 50000 }), // 0% → 승이 아니다
  ])
  near(s.winRate, 100 / 3)
})

// ★ 기준선이 없어 판정하지 못한 신호를 분모에 넣으면 비율이 조용히 낮아진다.
check('E ★ hit 판정 불가(null)는 분모에서 빠진다', () => {
  const s = summarize([
    sig({ hit_stop: true, hit_target: null }),
    sig({ ticker: '000660', hit_stop: false, hit_target: null }),
    sig({ ticker: '005930', hit_stop: null, hit_target: null }),
  ])
  near(s.hitStopRate, 50) // 2건 중 1건
  assert.equal(s.hitTargetRate, null) // 판정된 것이 하나도 없다
})

check('E2 hit 비율은 채점된 신호만 본다', () => {
  const s = summarize([
    sig({ hit_stop: true }),
    sig({ ticker: '000660', tracking_status: 'tracking', horizon_close: null, hit_stop: false }),
  ])
  near(s.hitStopRate, 100)
})

check('F 빈 목록에서 0으로 단정하지 않는다', () => {
  const s = summarize([])
  assert.deepEqual([s.total, s.scored, s.tracking, s.failed, s.notEnteredCount], [0, 0, 0, 0, 0])
  assert.deepEqual(
    [s.avgReturnPct, s.avgReturnNotEntered, s.winRate, s.hitStopRate, s.hitTargetRate],
    [null, null, null, null, null],
  )
})

// ── 정렬 ───────────────────────────────────────────────────────
check('G 포착일 최신순 · 같은 날은 티커순', () => {
  const rows = sortSignals([
    sig({ ticker: '000660', capture_date: '2026-07-01' }),
    sig({ ticker: '005930', capture_date: '2026-08-01' }),
    sig({ ticker: '000100', capture_date: '2026-07-01' }),
  ])
  assert.deepEqual(
    rows.map((r) => `${r.capture_date}/${r.ticker}`),
    ['2026-08-01/005930', '2026-07-01/000100', '2026-07-01/000660'],
  )
})

check('G2 원본 배열을 건드리지 않는다', () => {
  const input = [sig({ ticker: 'B', capture_date: '2026-07-01' }), sig({ ticker: 'A', capture_date: '2026-08-01' })]
  const before = input.map((r) => r.ticker).join(',')
  sortSignals(input)
  assert.equal(input.map((r) => r.ticker).join(','), before)
})

// ── 전략별 갈래 (2026-08-24 사용자 요청) ──────────────────────
check('H 갈래는 전체 → 국면(전략 기록 없음) 오름차순 → 미분류 순서로 고정', () => {
  const tabs = strategyTabs([
    sig({ ticker: 'A', strategy_tag: 'SIDEWAYS' }),
    sig({ ticker: 'B', strategy_tag: 'UPTREND' }),
    sig({ ticker: 'C', strategy_tag: null }),
  ])
  assert.deepEqual(tabs.map((t) => t.label), ['전체', '상승장 · 전략 기록 없음', '횡보장 · 전략 기록 없음', '미분류'])
})

check('H2 미분류 갈래는 태그 없는 신호가 있을 때만 생긴다', () => {
  const tabs = strategyTabs([sig({ strategy_tag: 'UPTREND' })])
  assert.deepEqual(tabs.map((t) => t.label), ['전체', '상승장 · 전략 기록 없음'])
})

check('H3 갈래마다 승률이 따로 나온다', () => {
  const tabs = strategyTabs([
    sig({ ticker: 'A', strategy_tag: 'UPTREND', horizon_close: 55000 }), // +10
    sig({ ticker: 'B', strategy_tag: 'UPTREND', horizon_close: 60000 }), // +20
    sig({ ticker: 'C', strategy_tag: 'CORRECTION', horizon_close: 45000 }), // -10
  ])
  const by = Object.fromEntries(tabs.map((t) => [t.label, t]))
  near(by['상승장 · 전략 기록 없음'].winRate, 100)
  near(by['조정장 · 전략 기록 없음'].winRate, 0)
  near(by['전체'].winRate, 100 * (2 / 3))
})

check('H4 채점 전 갈래의 승률은 null 이다 (0%가 아니다)', () => {
  const tabs = strategyTabs([
    sig({ strategy_tag: 'UPTREND', tracking_status: 'tracking', horizon_close: null }),
  ])
  assert.equal(tabs[1].winRate, null)
  // 표본을 함께 보여야 한다 — 채점 0 / 전체 1.
  assert.deepEqual([tabs[1].scored, tabs[1].count], [0, 1])
})

check('H5 선택으로 거른다 (미분류는 태그 없는 것만)', () => {
  const rows = [
    sig({ ticker: 'A', strategy_tag: 'UPTREND' }),
    sig({ ticker: 'B', strategy_tag: null }),
  ]
  assert.equal(filterBySelection(rows, ALL_SIGNALS).length, 2)
  assert.equal(filterBySelection(rows, { kind: 'tag', tag: 'regime:UPTREND' })[0].ticker, 'A')
  assert.equal(filterBySelection(rows, { kind: 'untagged' })[0].ticker, 'B')
})

check('H6 선택 키는 실제 태그와 충돌하지 않는다', () => {
  assert.notEqual(selectionKey({ kind: 'tag', tag: 'all' }), selectionKey(ALL_SIGNALS))
  assert.ok(sameSelection({ kind: 'tag', tag: 'UPTREND' }, { kind: 'tag', tag: 'UPTREND' }))
  assert.ok(!sameSelection(ALL_SIGNALS, { kind: 'untagged' }))
})

// ★ 추적 중은 전략 포착 종목 패널이 이미 보여준다 — 같은 줄을 두 카드가 그리지 않는다.
check('I ★ 목록에서 추적 중을 뺀다 (요약에는 남는다)', () => {
  const rows = [
    sig({ ticker: 'A' }),
    sig({ ticker: 'B', tracking_status: 'tracking', horizon_close: null }),
    sig({ ticker: 'C', tracking_status: 'failed', horizon_close: null, bars_observed: 0 }),
  ]
  assert.deepEqual(listedSignals(rows).map((r) => r.ticker), ['A', 'C'])
  // 요약은 전체를 센다 — 추적 중 건수가 화면에서 사라지면 안 된다.
  assert.equal(summarize(rows).tracking, 1)
})

check('I2 채점 불가는 목록에 남는다 (표본에서 빠진 이유를 보여야 한다)', () => {
  const rows = [sig({ ticker: 'C', tracking_status: 'failed', horizon_close: null })]
  assert.equal(listedSignals(rows).length, 1)
})

// ── 후보 CY — 전략 키 묶음 · 근거 풀어쓰기 · 필터·정렬·날짜 묶음 ──────
const STRATS = [
  { strategy_key: 'rsi2-pullback', display_name: 'RSI(2) 눌림목' },
  { strategy_key: 'lw-volatility-breakout', display_name: '변동성 돌파' },
]

check('CY1 ★ 지표 숫자가 다른 태그도 같은 전략 키면 한 갈래 · 이름은 전략 목록에서', () => {
  const tabs = strategyTabs([
    sig({ ticker: 'A', strategy_key: 'rsi2-pullback', strategy_tag: 'UPTREND · 20일선 +2.1% · 5일 +1.5%' }),
    sig({ ticker: 'B', strategy_key: 'rsi2-pullback', strategy_tag: 'UPTREND · 20일선 +4.8% · 5일 +3.2%' }),
    sig({ ticker: 'C', strategy_key: 'lw-volatility-breakout', strategy_tag: 'SIDEWAYS · 20일선 −1.2%' }),
    sig({ ticker: 'D', strategy_key: null, strategy_tag: 'UPTREND · 20일선 +6.0%' }),
  ], STRATS)
  // 전략끼리는 한국어 정렬(localeCompare ko — 한글이 라틴보다 앞) · 국면 묶음은 언제나 전략 뒤.
  assert.deepEqual(tabs.map((t) => t.label), ['전체', '변동성 돌파', 'RSI(2) 눌림목', '상승장 · 전략 기록 없음'])
  assert.equal(tabs.find((t) => t.label === 'RSI(2) 눌림목').count, 2)
})

check('CY2 이름을 못 찾으면 키 원문(알 수 없음으로 접지 않는다) · 키 > 국면 > 미분류', () => {
  assert.equal(strategyTabs([sig({ strategy_key: 'user-x' })], STRATS)[1].label, 'user-x')
  assert.equal(groupKeyOf({ strategy_key: 'k', strategy_tag: 'UPTREND' }), 'key:k')
  assert.equal(groupKeyOf({ strategy_key: null, strategy_tag: 'UPTREND · 5일 +1%' }), 'regime:UPTREND')
  assert.equal(groupKeyOf({ strategy_key: '', strategy_tag: null }), 'untagged')
})

check('CY3 근거 풀어쓰기 — 위/아래 · 최근 5일 · 국면 한국어 · 모르는 조각은 원문', () => {
  assert.equal(plainTagDetail('UPTREND · 20일선 +2.1% · 5일 +1.5%'), '상승장 · 20일 평균선보다 2.1% 위 · 최근 5일 +1.5%')
  assert.equal(plainTagDetail('SIDEWAYS · 20일선 −1.2% · 5일 -2.7%'), '횡보장 · 20일 평균선보다 1.2% 아래 · 최근 5일 −2.7%')
  assert.equal(plainTagDetail('월간 코어 · 팩터 3위'), '월간 코어 · 팩터 3위')
  assert.equal(plainTagDetail(null), null)
})

check('CY4 결과 필터 — null(판정 불가)은 어느 필터에도 넣지 않는다', () => {
  const rows = [
    sig({ ticker: 'A', hit_target: true, hit_stop: false, entered: false }),
    sig({ ticker: 'B', hit_target: false, hit_stop: true, entered: null }),
    sig({ ticker: 'C', hit_target: null, hit_stop: null, entered: true }),
  ]
  assert.deepEqual(filterByOutcome(rows, 'target').map((r) => r.ticker), ['A'])
  assert.deepEqual(filterByOutcome(rows, 'stop').map((r) => r.ticker), ['B'])
  assert.deepEqual(filterByOutcome(rows, 'notEntered').map((r) => r.ticker), ['A'])
  assert.equal(filterByOutcome(rows, 'all').length, 3)
})

check('CY5 수익률 정렬 — 채점 불가는 맨 뒤 · 같은 값은 최신순 고정 · 날짜 묶음은 순서 보존', () => {
  const rows = [
    sig({ ticker: 'A', capture_date: '2026-07-01', horizon_close: 55000 }), // +10
    sig({ ticker: 'B', capture_date: '2026-07-02', horizon_close: 45000 }), // -10
    sig({ ticker: 'C', capture_date: '2026-07-02', tracking_status: 'failed', horizon_close: null }),
    sig({ ticker: 'D', capture_date: '2026-07-03', horizon_close: 60000 }), // +20
  ]
  assert.deepEqual(sortListed(rows, 'returnDesc').map((r) => r.ticker), ['D', 'A', 'B', 'C'])
  assert.deepEqual(sortListed(rows, 'returnAsc').map((r) => r.ticker), ['B', 'A', 'D', 'C'])
  const g = groupByDate(sortListed(rows, 'recent'))
  assert.deepEqual(g.map((x) => [x.date, x.signals.map((r) => r.ticker)]), [
    ['2026-07-03', ['D']],
    ['2026-07-02', ['B', 'C']],
    ['2026-07-01', ['A']],
  ])
})

check('CY6 종목명 보조 사전 — 앞 목록 우선 · 이름 없으면 넣지 않는다', () => {
  const m = namesByTicker([{ ticker: 'A', name: '가' }, { ticker: 'B', name: null }], [{ ticker: 'A', name: '나' }, { ticker: 'B', name: '다' }])
  assert.deepEqual(m, { A: '가', B: '다' })
})

console.log(`\n전건 통과 — ${n}건`)
