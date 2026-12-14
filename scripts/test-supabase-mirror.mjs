#!/usr/bin/env node
/**
 * Supabase 미러 회귀 테스트 — **오프라인**. Supabase 계정 없이 돈다.
 *
 *   node scripts/test-supabase-mirror.mjs
 *
 * 검증 대상:
 *   1) map.mjs 순수 매핑 — 특히 "없는 값을 지어내지 않는다"(stop_loss null 보존)
 *   2) dry_run 파티션 격리 — 드라이런이 실거래 미러를 지우지 못한다
 *   3) rest.mjs — 타임아웃·에러 정규화·시크릿 마스킹, 로컬 스텁 HTTP 서버 상대
 *   4) 드레인 루프 — 코얼레싱 · 실패 시 슬롯 유지 · 커서는 성공해야 전진
 *   5) 실패 격리 — 미러가 죽어도 mark*()는 던지지 않는다
 *
 * 실연결 점검은 scripts/supabase-selftest.mjs 가 따로 한다.
 */

import { createServer } from 'node:http'
import { mkdtempSync, readFileSync as readSrc, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let pass = 0
let fail = 0

function ok(name, cond, detail = '') {
  if (cond) {
    pass += 1
    console.log(`  ✓ ${name}`)
  } else {
    fail += 1
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

function eq(name, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  ok(name, a === e, `기대 ${e} / 실제 ${a}`)
}

// ---------------------------------------------------------------------------
// 데이터 루트를 임시 폴더로 격리한다. **실제 state/를 건드리면 안 된다.**
// paths.mjs는 프로세스 수명 동안 1회만 루트를 계산하므로 import보다 먼저 세팅한다.
// ---------------------------------------------------------------------------
const ROOT = mkdtempSync(join(tmpdir(), 'mirror-test-'))
mkdirSync(join(ROOT, 'state'), { recursive: true })
process.env.STOCK_ROOT = ROOT

const { STRATEGIES: SEED_STRATEGIES, SETTINGS: SEED_SETTINGS, S6_REMOVED_STRATEGY_KEYS } = await import('./seed-strategies.mjs')
// ⑤ S6 잔재 픽스처 — 옛 키 리터럴을 쓰지 않는다(G-D46) · 목록 첫 원소(코어 아님)
const S6_STALE_KEY = S6_REMOVED_STRATEGY_KEYS.find((k) => k !== 'core-monthly-factor')
const map = await import('../engine/mirror/map.mjs')
// DN-3 C-1 — 월간 보유 상한 기본값의 원천(10 → 30). 리터럴로 적으면 기본값이 바뀌는 날 단언이 거짓이 된다.
// EU ③ — 옛 설치 파일의 자금 배분 3키(죽은 키)를 재현하는 픽스처 값. 시딩 상수에는 더 이상 없다.
const OLD_CAPITAL_KEYS = { core_pct: 0, satellite_pct: 0, core_max_positions: 30 }
const rest = await import('../engine/mirror/rest.mjs')

// ===========================================================================
console.log('\n[1] map.mjs — 매핑')
// ===========================================================================

const POS = {
  updatedAt: '2026-08-10T01:00:00.000Z',
  positions: [
    {
      ticker: '005930',
      name: '삼성전자',
      qty: 10,
      avgPrice: 208500,
      lastPrice: 210000,
      entryDate: '2026-08-07',
      holdingDays: 1,
      strategyTag: 'UPTREND · 20일선 +2.1%',
      // §④ S2 — 진입 시점 활성 전략의 시딩 키. 이 값이 FK 참조 대상이다.
      strategy_key: 'turtle-20d-breakout',
      rationale: '국면 UPTREND',
      stopLoss: { price: 190000 },
      takeProfit: [{ seq: 1, price: 220000 }, { seq: 2, price: 230000 }],
      trailingStop: { activateAtPct: 4, trailPct: 1.5 },
      pendingOrder: { orderId: 'A1' },
    },
    // 손절선 무효 — risk.mjs의 손절 분기가 조용히 건너뛰는 상태. 이 null은 정보다.
    // strategy_key 미기록: S1 이전 열린 포지션. FK 는 nullable 이라 허용된다.
    { ticker: '000660', qty: 5, avgPrice: 100000, stopLoss: null, takeProfit: [] },
  ],
}

const rows = map.positionRows(POS, false)
eq('행 수', rows.length, 2)
eq('stop_loss 추출', rows[0].stop_loss, 190000)
eq('take_profit_1/2', [rows[0].take_profit_1, rows[0].take_profit_2], [220000, 230000])
eq('trailing_stop jsonb 원형 보존', rows[0].trailing_stop, { activateAtPct: 4, trailPct: 1.5 })
ok('pending = 미체결 주문 부착 여부', rows[0].pending === true && rows[1].pending === false)
eq('updated_at은 파일의 값', rows[0].updated_at, '2026-08-10T01:00:00.000Z')
eq('market은 없으면 null (지어내지 않는다)', rows[0].market, null)
eq('★ 손절선 무효는 null로 보존 — 0·평단으로 메우지 않는다', rows[1].stop_loss, null)
eq('take_profit 빈 배열 → null', rows[1].take_profit_1, null)
eq('dry_run 반영', map.positionRows(POS, true)[0].dry_run, true)
ok('ticker 없는 행은 버린다', map.positionRows({ positions: [{ qty: 1 }] }, false).length === 0)
// §④ S2 리뷰 차단 — strategy_key 소스 교체가 회귀되지 않게 잠근다.
eq('★★ strategy_key 는 시딩 키 (사람이 읽는 strategyTag 를 push 하지 않는다 — FK 위반)',
  rows[0].strategy_key, 'turtle-20d-breakout')
eq('★ strategy_key 미기록 포지션은 null (FK 는 nullable — 옛 포지션 호환)',
  rows[1].strategy_key, null)

// §④ S2 — strategyRows·settingsRow 매핑 (부팅 시 부팅 1회 push)
const STRATS = {
  'turtle-20d-breakout': {
    strategy_key: 'turtle-20d-breakout',
    display_name: '기본 상승장 전략',
    max_positions: 5, position_size_pct: 15,
    stop_loss_pct: -4, take_profit_1_pct: 6, take_profit_2_pct: 12,
    trailing_stop_pct: 3, max_daily_loss_pct: -5,
    allow_new_entry: true, allowed_regimes: ['UPTREND'], active: true,
  },
  'rsi2-pullback': {
    strategy_key: 'rsi2-pullback',
    display_name: '기본 횡보장 전략',
    max_positions: 3, position_size_pct: 10,
    stop_loss_pct: -3, take_profit_1_pct: 4, take_profit_2_pct: 8,
    trailing_stop_pct: 2.25, max_daily_loss_pct: -5,
    allow_new_entry: true, allowed_regimes: ['SIDEWAYS'], active: true,
  },
}
const sRows = map.strategyRows(STRATS)
eq('strategyRows 는 값 배열을 낸다', sRows.length, 2)
eq('★ take_profit_2_pct nullable 보존', sRows[0].take_profit_2_pct, 12)
eq('★ allowed_regimes 는 배열 그대로', sRows[0].allowed_regimes, ['UPTREND'])
eq('null/빈 입력이면 빈 배열', map.strategyRows(null), [])

const setRow = map.settingsRow({
  id: 1,
  uptrend_strategy_key: 'turtle-20d-breakout',
  sideways_strategy_key: 'rsi2-pullback',
  correction_strategy_key: 'bollinger-lower-reversion',
})
eq('settingsRow shape', setRow.uptrend_strategy_key, 'turtle-20d-breakout')
eq('★ id != 1 은 무시한다 (단일 행 강제 — C-3 정합)', map.settingsRow({ id: 2 }), null)
eq('null 입력 → null', map.settingsRow(null), null)

// ---------------------------------------------------------------------------
// 스펙 ② — 자금 구조 신규 컬럼의 schemaVersion 가드 (리뷰 차단)
//
// **0015 미적용 DB 에 이 세 필드를 실으면 upsert 가 PGRST204 로 던진다.** ensureSchema 는
// 마이그레이션이 실패해도 미러를 살려 두므로 그 상태가 실제로 존재하고, drainOnce 의
// settings/positions 단계에서 던지면 슬롯이 안 비워져 **그 뒤 orders·fills·daemon_logs 가
// 세션 내내 멈춘다.** 하트비트는 이미 나간 뒤라 감시자도 안 울고 웹은 "정상" 을 띄운다.
// v9(watchlist.last_price)에서 이미 밟은 축이다 — 아래 케이스가 가드를 잠근다.
// ---------------------------------------------------------------------------
{
  const P = { ticker: '005930', qty: 1, avgPrice: 100, capitalBucket: 'core' }
  const oldRow = map.positionRow(P, false, '2026-08-10T01:00:00.000Z', 14)
  const newRow = map.positionRow(P, false, '2026-08-10T01:00:00.000Z', 15)
  ok('★★ v14 이하에는 capital_bucket 키 자체가 없다 (PGRST204 → drain 전면 정지 차단)',
    !('capital_bucket' in oldRow))
  ok('★ 인자를 빠뜨려도 싣지 않는다 (기본값 0 = 스키마 버전 모름 → 안전 방향)',
    !('capital_bucket' in map.positionRow(P, false, '2026-08-10T01:00:00.000Z')))
  ok('v15 이상에서는 실린다', 'capital_bucket' in newRow)
  eq('v15 값은 진입 당시 태그 그대로', newRow.capital_bucket, 'core')
  eq('옛 포지션(태그 없음)은 null — "null = 새틀라이트" 는 소비 쪽 규약이다',
    map.positionRow({ ticker: '000660', qty: 1 }, false, 'x', 15).capital_bucket, null)
  eq('알 수 없는 값은 null 로 접는다 (DB CHECK 위반 차단)',
    map.positionRow({ ticker: '000660', qty: 1, capitalBucket: 'monthly' }, false, 'x', 15).capital_bucket, null)
  ok('positionRows 도 버전을 그대로 넘긴다',
    !('capital_bucket' in map.positionRows(POS, false, 14)[0]) &&
      'capital_bucket' in map.positionRows(POS, false, 15)[0])

  const S = { id: 1, uptrend_strategy_key: 'turtle-20d-breakout', sideways_strategy_key: 'rsi2-pullback',
    correction_strategy_key: 'bollinger-lower-reversion', core_pct: 40, satellite_pct: 60 }
  const oldSet = map.settingsRow(S, 14)
  const newSet = map.settingsRow(S, 15)
  ok('★★ v14 이하에는 core_pct·satellite_pct 키가 없다 (settings 는 drain 순서상 맨 앞이다)',
    !('core_pct' in oldSet) && !('satellite_pct' in oldSet))
  ok('★ settingsRow 도 인자 누락 시 싣지 않는다',
    !('core_pct' in map.settingsRow(S)))
  eq('v15 이상에서는 실린다', [newSet.core_pct, newSet.satellite_pct], [40, 60])
  eq('★ 로컬 SSOT 에 없으면 0 (미설정) — 비율을 지어내지 않는다',
    [map.settingsRow({ ...S, core_pct: undefined, satellite_pct: undefined }, 15).core_pct,
     map.settingsRow({ ...S, core_pct: 'x', satellite_pct: null }, 15).satellite_pct], [0, 0])
  eq('가드 상수는 0015 마이그레이션과 같은 번호다', map.CAPITAL_SCHEMA_VERSION, 15)

  // `Z-1` — 배열 3컬럼도 같은 형태의 버전 가드를 탄다(0017). v16 이하에 실으면 PGRST204 다.
  const SA = { ...S,
    uptrend_strategy_keys: ['turtle-20d-breakout', 'rsi2-pullback'],
    sideways_strategy_keys: ['rsi2-pullback'],
    correction_strategy_keys: ['bollinger-lower-reversion'] }
  // ⚠️ 값 객체에 `strategy_key` 를 반드시 담는다 — 가드가 **`strategyRows` 가 DB 로 보내는 것**
  //    과 같은 기준으로 보기 때문이다(그 함수는 `s?.strategy_key` 로 거른다). 빈 객체로 두면
  //    실제 운영에서 DB 에 없을 키를 픽스처가 "있다" 고 우겨 게이트가 거짓 초록이 된다.
  const MAP = Object.fromEntries(
    ['turtle-20d-breakout', 'rsi2-pullback', 'bollinger-lower-reversion'].map((k) => [k, { strategy_key: k }]),
  )
  const v16 = map.settingsRow(SA, 16, MAP)
  const v17 = map.settingsRow(SA, 17, MAP)
  ok('★★ v16 이하에는 배열 3컬럼 키가 없다 (0017 미적용 DB · drain 맨 앞이다)',
    !('uptrend_strategy_keys' in v16) && !('sideways_strategy_keys' in v16) &&
      !('correction_strategy_keys' in v16))
  eq('v17 이상에서는 배열이 원소·순서 그대로 실린다',
    v17.uptrend_strategy_keys, ['turtle-20d-breakout', 'rsi2-pullback'])
  eq('가드 상수는 0017 마이그레이션과 같은 번호다', map.MULTI_STRATEGY_SCHEMA_VERSION, 17)
}

const PLAN = {
  asOfDate: '2026-08-10',
  generatedAt: '2026-08-10T08:40:00+09:00',
  candidates: [
    {
      ticker: '035720',
      name: '카카오',
      market: 'KOSPI',
      strategyTag: 'UPTREND',
      rationale: '국면 UPTREND · 손절 -3%',
      entry: { minPrice: 49000, maxPrice: 51000, triggerPrice: 50000 },
      stopLoss: { price: 48500, pct: -3 },
      takeProfit: [{ price: 53000 }, { price: 56000 }],
      riskReward: 1.62,
      budgetKRW: 3_000_000,
    },
  ],
}
const wl = map.watchlistRows(PLAN, false)
eq('watchlist 진입 범위', [wl[0].entry_min_price, wl[0].entry_max_price], [49000, 51000])
eq('watchlist R:R', wl[0].risk_reward, 1.62)
eq('★ gate_status는 채우지 않는다 (§7.3은 단계 4)', wl[0].gate_status, undefined)
eq('후보 0건 → 빈 배열', map.watchlistRows({ candidates: [] }, false), [])

// ---------------------------------------------------------------------------
console.log('\n[1b] state.mjs — resolveActiveStrategy 순수 함수 (§④ S2)')
// ---------------------------------------------------------------------------
// 활성 전략 결정의 모든 분기를 오프라인으로 실증한다. 이 함수가 국면별 파라미터·손실 한도·
// 하트비트 active_strategy_key 세 경로의 원천이라, 한 분기라도 갈리면 매매 게이트가 흔들린다.
const stateM = await import('../engine/state.mjs')
// ④ shape — 원천은 복수 배열(`<regime>_strategy_keys`) 이다. 단수 컬럼은 하위호환 축이라
// 남겨두되, **단수 → 배열 승계의 소유자는 `loadSettings` 한 곳**이고(④ §4.2) 이 픽스처는
// 그 함수를 거치지 않는다 — 그래서 배열을 직접 넣는다.
const S_SETTINGS = {
  id: 1,
  uptrend_strategy_key: 'turtle-20d-breakout',
  sideways_strategy_key: 'rsi2-pullback',
  correction_strategy_key: 'bollinger-lower-reversion',
  uptrend_strategy_keys: ['turtle-20d-breakout'],
  sideways_strategy_keys: ['rsi2-pullback'],
  correction_strategy_keys: ['bollinger-lower-reversion'],
}
// `allowed_regimes` 가 없으면 §5.2 국면 필터가 전 전략을 배제한다 — 픽스처에도 필수다.
const S_STRATS = {
  'turtle-20d-breakout': { strategy_key: 'turtle-20d-breakout', max_positions: 5, allow_new_entry: true, allowed_regimes: ['UPTREND'] },
  'rsi2-pullback': { strategy_key: 'rsi2-pullback', max_positions: 3, allow_new_entry: true, allowed_regimes: ['SIDEWAYS'] },
  'bollinger-lower-reversion': { strategy_key: 'bollinger-lower-reversion', max_positions: 2, allow_new_entry: true, allowed_regimes: ['CORRECTION'] },
}
eq('UPTREND → turtle-20d-breakout',
  stateM.resolveActiveStrategy({ regime: 'UPTREND' }, S_SETTINGS, S_STRATS).key, 'turtle-20d-breakout')
eq('SIDEWAYS → rsi2-pullback',
  stateM.resolveActiveStrategy({ regime: 'SIDEWAYS' }, S_SETTINGS, S_STRATS).key, 'rsi2-pullback')
eq('CORRECTION → bollinger-lower-reversion',
  stateM.resolveActiveStrategy({ regime: 'CORRECTION' }, S_SETTINGS, S_STRATS).key, 'bollinger-lower-reversion')
eq('★ DOWNTREND → null (C-3: 매핑 자체가 없다)',
  stateM.resolveActiveStrategy({ regime: 'DOWNTREND' }, S_SETTINGS, S_STRATS).key, null)
// CN-4 — 하락장 매핑 `[]` 는 정상 opt-out 이라 무경고 · 부재(시딩 전)는 경고 1건.
eq('★ DOWNTREND 매핑 [] 은 경고도 없다 (신규 진입 스킵의 자연 경로)',
  stateM.resolveActiveStrategy({ regime: 'DOWNTREND' }, { ...S_SETTINGS, downtrend_strategy_keys: [] }, S_STRATS).warning, null)
ok('★ DOWNTREND 매핑 부재는 경고가 있다 (시딩 전 · CN-4 §2.1)',
  /downtrend_strategy_keys 없음/.test(stateM.resolveActiveStrategy({ regime: 'DOWNTREND' }, S_SETTINGS, S_STRATS).warning ?? ''))
// 매핑된 키가 strategies 에 없음 → null + warning (fail-closed 원천)
const missing = stateM.resolveActiveStrategy(
  { regime: 'UPTREND' }, S_SETTINGS,
  { 'rsi2-pullback': S_STRATS['rsi2-pullback'] }, // uptrend 없음
)
eq('★★ 매핑된 키가 strategies 에 없으면 null', missing.strategy, null)
ok('★ 그리고 warning 이 담긴다 (조용히 접지 않는다)',
  /turtle-20d-breakout/.test(missing.warning ?? ''), missing.warning)
// 파일 없음 = fail-closed 원천
eq('settings 없음 → null + warning',
  stateM.resolveActiveStrategy({ regime: 'UPTREND' }, null, S_STRATS).strategy, null)
eq('regime 없음 → 무경고 null (부팅 초 정상 상태)',
  stateM.resolveActiveStrategy(null, S_SETTINGS, S_STRATS).warning, null)
// 단수 컬럼만 있는 settings 는 승계되지 않는다 — 승계 소유자가 `loadSettings` 한 곳이라는
// 규약(④ §4.2)을 테스트가 잠근다. 여기서 이중 승계를 넣으면 원천이 두 벌이 된다.
ok('★ 단수 컬럼만 있으면 배열 부재로 warning (승계 소유자는 loadSettings 하나)',
  /uptrend_strategy_keys/.test(stateM.resolveActiveStrategy(
    { regime: 'UPTREND' },
    { id: 1, uptrend_strategy_key: 'turtle-20d-breakout' },
    S_STRATS,
  ).warning ?? ''), '경고 없음')
// 빈 배열 = 설정 오류다. 경보 게이트(daemon.mjs `warnings.length > 0`)가 이것을 정상
// DOWNTREND 로 오인하면 매매 정지가 조용히 묻힌다 — §5.2 절차 4 · §15.2 시나리오 F.
ok('★★ 빈 배열도 warning (fail-open 방지 · §15.2 F)',
  /비어 있음/.test(stateM.resolveActiveStrategy(
    { regime: 'UPTREND' }, { ...S_SETTINGS, uptrend_strategy_keys: [] }, S_STRATS,
  ).warning ?? ''), '경고 없음')

// ---------------------------------------------------------------------------
console.log('\n[2] map.mjs — trades.jsonl 파생')
// ---------------------------------------------------------------------------

// 날짜는 **오늘(KST)** 로 만든다. [6]의 커서 초기화가 "오늘 것부터"라 고정 날짜를 박으면
// 그 날 하루만 통과하는 테스트가 된다(실제로 2026-08-11에 깨졌다).
// UTC 00~03시 = KST 09~12시 → 어느 시각에 돌려도 같은 KST 날짜에 떨어진다.
const D = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)
const TRADES = [
  { ts: `${D}T00:10:00.000Z`, ticker: '005930', side: 'buy', qty: 10, price: 208500, market: false, reason: 'ENTRY', strategyTag: 'UP', orderId: 'O1', orgNo: '91', dryRun: false },
  { ts: `${D}T00:20:00.000Z`, ticker: '005930', orderId: 'O1', event: 'FILL_CONFIRMED', side: 'buy', filledQty: 10, remainingQty: 10, avgFillPrice: 208400, avgPrice: 208400, realizedPnl: 0, dryRun: false },
  { ts: `${D}T01:00:00.000Z`, ticker: '005930', orderId: 'O2', event: 'FILL_CONFIRMED', side: 'sell', filledQty: 10, remainingQty: 0, avgFillPrice: null, avgPrice: 208400, realizedPnl: null, dryRun: false },
  { ts: `${D}T02:00:00.000Z`, ticker: 'X', side: 'buy', qty: 1, dryRun: false }, // orderId 없음 → 버린다
  { ts: `${D}T03:00:00.000Z`, ticker: 'Y', orderId: 'O9', event: 'SOMETHING_NEW', dryRun: false }, // 미지 이벤트
]
const t = map.tradeRows(TRADES)
eq('orders 1건', t.orders.length, 1)
eq('fills 2건', t.fills.length, 2)
eq('키 결손·미지 이벤트 2건 제외', t.skipped, 2)
eq('client_key = orderId|ts', t.orders[0].client_key, `O1|${D}T00:10:00.000Z`)
eq('★ 체결가 불명은 null (0으로 접으면 무손실 청산으로 오독된다)', t.fills[1].pnl, null)
eq('체결가 불명 시 price도 null', t.fills[1].price, null)
ok('같은 입력은 같은 키를 낸다(멱등)', map.tradeRows(TRADES).orders[0].client_key === t.orders[0].client_key)

// ---------------------------------------------------------------------------
console.log('\n[3] map.mjs — dry_run 파티션 격리')
// ---------------------------------------------------------------------------

eq('실거래 + 보유 2종목', map.staleTickerFilter(['005930', '000660'], false),
  'dry_run=eq.false&ticker=not.in.(%22005930%22,%22000660%22)')
eq('★ 보유 0건이어도 파티션 필터는 남는다', map.staleTickerFilter([], true), 'dry_run=eq.true')
ok('★ 어떤 경우에도 필터가 비지 않는다 — 빈 필터는 미러 전체 삭제다',
  map.staleTickerFilter([], false).includes('dry_run=eq.false') &&
    map.staleTickerFilter(null, false).length > 0)
ok('드라이런 필터는 실거래 행을 대상에 넣지 않는다',
  map.staleTickerFilter(['005930'], true).startsWith('dry_run=eq.true'))

eq('regimeRow', map.regimeRow({ asOfDate: '2026-08-10', regime: 'UPTREND', confidence: 0.7, params: { a: 1 } }),
  { trade_date: '2026-08-10', regime: 'UPTREND', confidence: 0.7, params: { a: 1 }, evidence: null,
    updated_at: map.regimeRow({ asOfDate: '2026-08-10', regime: 'UPTREND', confidence: 0.7, params: { a: 1 } }).updated_at })
eq('국면 결손이면 행을 만들지 않는다', map.regimeRow({ regime: 'UPTREND' }), null)
eq('daily_risk 날짜 없으면 null', map.dailyRiskRow({}, false), null)

// ===========================================================================
console.log('\n[4] rest.mjs — 설정·마스킹')
// ===========================================================================

eq('미설정이면 null (미러 비활성이 기본)', rest.readConfig({}), null)
eq('키만 있고 URL 없으면 null', rest.readConfig({ SUPABASE_SERVICE_ROLE_KEY: 'k' }), null)
ok('★ http는 거부한다 — service_role 키가 평문으로 흐른다', (() => {
  try {
    rest.readConfig({ SUPABASE_URL: 'http://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' })
    return false
  } catch {
    return true
  }
})())
ok('루프백 http는 허용한다 (Supabase CLI 로컬 인스턴스)',
  rest.readConfig({ SUPABASE_URL: 'http://127.0.0.1:54321', SUPABASE_SERVICE_ROLE_KEY: 'k' })?.url ===
    'http://127.0.0.1:54321')
eq('끝 슬래시 제거',
  rest.readConfig({ SUPABASE_URL: 'https://x.supabase.co/', SUPABASE_SERVICE_ROLE_KEY: 'k' }).url,
  'https://x.supabase.co')
eq('★ 시크릿 마스킹', rest.scrubKey('bearer SECRETKEY123 실패', 'SECRETKEY123'), 'bearer *** 실패')

// ===========================================================================
console.log('\n[5] rest.mjs — 스텁 서버 상대 왕복')
// ===========================================================================

const seen = []
let mode = 'ok'
/**
 * `PATCH /rest/v1/settings` 가 `return=representation` 으로 돌려줄 행. **0행 = id=1 행이
 * 없는 설치**(폴백 경로 검증용). 기본은 1행 — 정상 프로젝트의 모습이다.
 */
let settingsPatchRows = [{ id: 1 }]
/** settings PATCH 응답 코드. 200 이 아니면 그 코드로 실패시킨다(일시/영구 경계 검증). */
let settingsPatchStatus = 200
/**
 * `AU-2` R2-7 — 데몬 부팅 push 게이트가 읽는 원격 settings·strategies. 기본은 **빈 원격**
 * (신규 프로젝트 = 아직 push 안 됨 → push 허용). `configGetStatus` 가 200 이 아니면 두 GET 이
 * 그 코드로 실패한다(판독 실패 → 그 세션 push 건너뜀 검증용).
 */
let remoteSettingsRows = []
let remoteStrategyRows = []
let configGetStatus = 200
// 방금 만든 테이블이 PostgREST 캐시에 아직 없는 상태를 N회 재현한다 ([10] 캔들 push 재시도).
let candleCacheMiss = 0
let selftestVersion = 0
/**
 * `AU-3` G-AU3 — 스텁 DB 의 "실제" 스키마 버전. schema_version 판독이 보고한 값에서 시작해 exec_sql 로
 * 적용된 마이그레이션(`values (N)`)만큼 오른다. 0022 미만인데 `doc`·`hysteresis_base` 를 실으면
 * PGRST204 로 거부한다 — `Z-8` 교훈: map 반환값만 재면 DB 가 그 payload 를 받는지는 안 잰다.
 */
let stubDbVersion = 0
/** 후보 CK — 이 번호 이상의 마이그레이션 exec_sql 을 500 으로 실패시킨다(부분 적용 = 그 직전 버전에서 활성). */
let execSqlFailFrom = Infinity
/** 후보 BT G-BT1 ⓔ — 이 횟수만큼 `DELETE /rest/v1/positions` 를 500 으로 실패시킨다(재시도 검증). */
let positionsDeleteFail = 0
/** 후보 CD G-CD3 — 이 횟수만큼 `POST /rest/v1/orders` 를 500 으로 실패시킨다(플래그 복원 검증). */
let ordersPostFail = 0
/** 후보 DI-2 G-DI10 — `POST /rest/v1/sector_map` 응답 코드(200 이 아니면 그 코드로 실패 · 남은 횟수). */
let sectorMapFail = { status: 200, left: 0 }
/** 후보 CO — 이 횟수만큼 settings PATCH 를 400 PGRST204(컬럼 캐시 미스)로 거부한다. */
let settingsColumnMissLeft = 0
/**
 * 후보 CD — 일치하는 **첫 요청 1건**의 응답을 `release()` 까지 붙든다. 요청은 도착 즉시 `seen` 에
 * 기록되므로 `hit` 로 "전송 중" 을 안다 — 그 사이 `mark*` 가 슬롯을 교체하는 경합을 결정적으로 만든다.
 */
let hold = null
function holdNext(match) {
  let release
  const p = new Promise((r) => (release = r))
  hold = { match, hit: false, p, release }
  return hold
}
/** publication 정상 — 데몬이 지우지 않는 3종만, replica identity 기본값 */
const SAFE_ROWS = [
  { table_name: 'daemon_heartbeat', replica_identity: 'default' },
  { table_name: 'fills', replica_identity: 'default' },
  { table_name: 'orders', replica_identity: 'default' },
]
/**
 * 유출 상태 — positions 가 다시 등록됐고(대시보드 토글), fills 는 replica identity full,
 * daily_risk 는 코드가 아는 목록 어디에도 없는 테이블(하드코딩 목록의 사각지대).
 */
const LEAK_ROWS = [
  { table_name: 'daemon_heartbeat', replica_identity: 'default' },
  { table_name: 'daily_risk', replica_identity: 'default' },
  { table_name: 'fills', replica_identity: 'full' },
  { table_name: 'orders', replica_identity: 'default' },
  { table_name: 'positions', replica_identity: 'default' },
]
const server = createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    seen.push({ method: req.method, url: req.url, prefer: req.headers.prefer, auth: req.headers.authorization, body })
    if (hold && !hold.hit && hold.match({ method: req.method, url: req.url, body })) {
      // 응답 본문 송출(end)만 미룬다 — fetch 는 헤더가 와야 풀리므로 클라이언트 await 가 여기서 멈춘다.
      hold.hit = true
      const end = res.end.bind(res)
      const p = hold.p
      res.end = (...a) => (p.then(() => end(...a)), res)
    }
    if (ordersPostFail > 0 && req.method === 'POST' && req.url.startsWith('/rest/v1/orders')) {
      ordersPostFail -= 1
      res.writeHead(500, { 'content-type': 'application/json' })
      return res.end('{"message":"boom"}')
    }
    if (mode === 'fail') {
      res.writeHead(500, { 'content-type': 'application/json' })
      return res.end('{"message":"boom"}')
    }
    if (mode === 'missing') {
      res.writeHead(404, { 'content-type': 'application/json' })
      return res.end('{"code":"PGRST205","message":"Could not find the table"}')
    }
    if (mode === 'hang') return // 응답하지 않는다 → 타임아웃 검증
    // 후보 `CB` — 2026-10-12 실물 응답 모양(PostgREST 스키마 캐시 장애) · 인증 실패(영구).
    if (mode === 'pgrst002') {
      res.writeHead(503, { 'content-type': 'application/json' })
      return res.end('{"code":"PGRST002","message":"Could not query the database for the schema cache. Retrying."}')
    }
    if (mode === 'unauth') {
      res.writeHead(401, { 'content-type': 'application/json' })
      return res.end('{"message":"Invalid API key"}')
    }
    // 버전 조회만 300ms 늦게 성공한다 — 시도가 진행 중일 때 stopMirror 가 끼어드는 경합(G-CB1 ⓖ-2).
    if (mode === 'slowok' && req.url.startsWith('/rest/v1/schema_version')) {
      return setTimeout(() => {
        stubDbVersion = 1
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('[{"version":1}]')
      }, 300)
    }
    if (positionsDeleteFail > 0 && req.method === 'DELETE' && req.url.startsWith('/rest/v1/positions')) {
      positionsDeleteFail -= 1
      res.writeHead(500, { 'content-type': 'application/json' })
      return res.end('{"message":"boom"}')
    }
    // v10 을 방금 적용한 직후 — notify pgrst 가 비동기라 candles 가 아직 캐시에 없다.
    if (candleCacheMiss > 0 && req.url.startsWith('/rest/v1/candles')) {
      candleCacheMiss -= 1
      res.writeHead(404, { 'content-type': 'application/json' })
      return res.end('{"code":"PGRST205","message":"Could not find the table"}')
    }
    // 스키마는 정상인데 업로드만 실패하는 경로 ([10] — pushCandles 가 던지지 않는지)
    if (mode === 'candlefail' && req.url.startsWith('/rest/v1/candles')) {
      res.writeHead(500, { 'content-type': 'application/json' })
      return res.end('{"message":"boom"}')
    }
    // 마이그레이션만 실패시킨다 — hosted 프로젝트에서 publication 소유자가 exec_sql 소유자와
    // 다르면 `alter publication ... add table`이 이렇게 던진다.
    if (mode.startsWith('sqlfail') && req.url.startsWith('/rest/v1/rpc/exec_sql')) {
      res.writeHead(400, { 'content-type': 'application/json' })
      return res.end('{"message":"must be owner of publication supabase_realtime"}')
    }
    // supabase-selftest.mjs 를 자식 프로세스로 돌릴 때 쓰는 가짜 프로젝트 ([9] 참조).
    if (mode.startsWith('selftest')) {
      const json = (obj) => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(obj))
      }
      // 로컬 최신과 같은 버전 → 밀린 마이그레이션 없음(exec_sql 을 부르지 않는다)
      if (req.url.startsWith('/rest/v1/schema_version')) return json([{ version: selftestVersion }])
      if (req.url.startsWith('/rest/v1/rpc/realtime_publication_status')) {
        if (mode === 'selftest-norpc') {
          res.writeHead(404, { 'content-type': 'application/json' })
          return res.end('{"code":"PGRST202","message":"Could not find the function"}')
        }
        return json(mode === 'selftest-leak' ? LEAK_ROWS : SAFE_ROWS)
      }
      if (req.method === 'GET' && req.url.startsWith('/rest/v1/daemon_heartbeat')) {
        return json([{ id: 1, daemon_version: 'test', schema_version: selftestVersion }])
      }
      // v7 절 [8] — 감시자. 스텁은 "확장·크론이 아직 안 켜진 프로젝트"를 흉내낸다.
      // 자식 프로세스에 WATCHDOG_INVOKE_KEY 를 주지 않으므로(runSelftest) selftest 는 관대
      // 모드로 걸어야 하고, 이 응답으로 ✗ 가 나면 안 된다 — 감시자 미사용 설치에서 selftest 가
      // 실패하지 않는다는 것 자체가 회귀 대상이다.
      if (req.url.startsWith('/rest/v1/rpc/watchdog_status')) {
        return json({
          pg_cron: false,
          pg_net: false,
          job_scheduled: false,
          job_schedule: null,
          job_active: null,
          stale_threshold_sec: 300,
          secret_names: [],
          last_alive_check_at: null,
          stale_alerted_at: null,
          last_seen_at: null,
          running: false,
        })
      }
      // v6 절 [7] — selftest 가 실계정에서 하는 시험을 스텁으로 흉내낸다.
      // 목적은 "selftest 스크립트가 정상 프로젝트 흐름을 끝까지 걸어가는가" 이지, 실제
      // FK/CHECK 검증이 아니다. 그래서 시딩 조회는 **로컬 SSOT 와 같은 키 집합**을 돌려주고,
      // 위반 upsert 는 4xx 로 접어 selftest 의 catch 분기(정상 차단)를 태운다.
      if (req.method === 'GET' && req.url.startsWith('/rest/v1/strategies')) {
        // EU ③ — 실운영 DB 에는 지우지 않은 코어 행이 남는다(selftest-corerow) · ⑤ S6 잔재는 경보 대상(selftest-stale)
        const extra = mode === 'selftest-corerow' ? ['core-monthly-factor'] : mode === 'selftest-stale' ? [S6_STALE_KEY] : []
        return json([...Object.keys(SEED_STRATEGIES), ...extra].map((strategy_key) => ({ strategy_key })))
      }
      if (req.method === 'GET' && req.url.startsWith('/rest/v1/settings')) {
        return json([{
          id: 1,
          uptrend_strategy_key: 'turtle-20d-breakout',
          sideways_strategy_key: 'rsi2-pullback',
          correction_strategy_key: 'bollinger-lower-reversion',
        }])
      }
      if (req.method === 'POST' && req.url.startsWith('/rest/v1/settings')) {
        // FK 위반 흉내 — selftest 는 `foreign key` 문자열을 찾는다
        res.writeHead(409, { 'content-type': 'application/json' })
        return res.end('{"code":"23503","message":"insert or update on table \\"settings\\" violates foreign key constraint"}')
      }
      if (req.method === 'POST' && req.url.startsWith('/rest/v1/strategies')) {
        // CHECK 위반 흉내 — selftest 는 `check constraint` 문자열을 찾는다
        res.writeHead(400, { 'content-type': 'application/json' })
        return res.end('{"code":"23514","message":"new row for relation \\"strategies\\" violates check constraint \\"no_downtrend_strategy\\""}')
      }
      if (req.method === 'DELETE' && req.url.startsWith('/rest/v1/strategies')) {
        // canary 삭제 (위반이 조용히 통과된 경우의 뒷정리 — 정상 시나리오에선 안 옴)
        res.writeHead(204)
        return res.end()
      }
      // §④ S2 FK 신규 강제 실증 케이스. positions 에 존재하지 않는 strategy_key 로 INSERT 시도.
      // FK 위반을 흉내 — selftest 는 body 에서 `positions_strategy_key_fk` 또는 `foreign key` 를 찾는다.
      if (req.method === 'POST' && req.url.startsWith('/rest/v1/positions')) {
        res.writeHead(409, { 'content-type': 'application/json' })
        return res.end('{"code":"23503","message":"insert or update on table \\"positions\\" violates foreign key constraint \\"positions_strategy_key_fk\\""}')
      }
      if (req.method === 'DELETE' && req.url.startsWith('/rest/v1/positions')) {
        // canary 삭제 (뚫린 경우의 뒷정리)
        res.writeHead(204)
        return res.end()
      }
      res.writeHead(204)
      return res.end()
    }
    if (req.method === 'POST' && req.url.startsWith('/rest/v1/rpc/exec_sql')) {
      const m = body.match(/schema_version[^;]*values \((\d+)\)/i)
      if (m && Number(m[1]) >= execSqlFailFrom) {
        res.writeHead(500, { 'content-type': 'application/json' })
        return res.end('{"message":"stub 강제 오류 (execSqlFailFrom)"}')
      }
      if (m) stubDbVersion = Math.max(stubDbVersion, Number(m[1]))
    }
    if (req.method === 'POST' && (req.url.startsWith('/rest/v1/positions') || req.url.startsWith('/rest/v1/regime'))) {
      const rowsX = (() => { try { return JSON.parse(body) } catch { return [] } })()
      const newCol = rowsX.some((r) => 'doc' in r || 'hysteresis_base' in r)
      const badType = rowsX.some((r) => ('doc' in r && r.doc !== null && (typeof r.doc !== 'object' || Array.isArray(r.doc))) ||
        ('hysteresis_base' in r && r.hysteresis_base !== null && typeof r.hysteresis_base !== 'string'))
      if ((newCol && stubDbVersion < 22) || badType) {
        res.writeHead(400, { 'content-type': 'application/json' })
        return res.end('{"code":"PGRST204","message":"Could not find the \'doc\' column in the schema cache"}')
      }
    }
    // ★★ 후보 DI-2 — `0035` sector_map 을 흉내낸다. v35 미만이면 테이블이 없다(404 PGRST205) · 행 모양이
    //    `id = 1` CHECK · `doc jsonb not null` · `updated_at not null` 을 어기면 400. 강제 실패 노브는 그 뒤.
    if (req.method === 'POST' && req.url.startsWith('/rest/v1/sector_map')) {
      if (stubDbVersion < 35) {
        res.writeHead(404, { 'content-type': 'application/json' })
        return res.end('{"code":"PGRST205","message":"Could not find the table \'public.sector_map\'"}')
      }
      const rowsX = (() => { try { return JSON.parse(body) } catch { return null } })()
      const okRow = (r) => r && r.id === 1 && r.doc && typeof r.doc === 'object' && !Array.isArray(r.doc) && typeof r.updated_at === 'string'
      if (!Array.isArray(rowsX) || rowsX.length !== 1 || !okRow(rowsX[0])) {
        res.writeHead(400, { 'content-type': 'application/json' })
        return res.end('{"code":"23514","message":"sector_map row shape"}')
      }
      if (sectorMapFail.left > 0) {
        sectorMapFail.left -= 1
        res.writeHead(sectorMapFail.status, { 'content-type': 'application/json' })
        return res.end(sectorMapFail.body ?? '{"message":"stub sector_map 강제 오류"}')
      }
    }
    // ★★ 후보 CN — strategies `no_downtrend_strategy` CHECK 를 흉내낸다(0006 · 0031 이 키 한정으로 교체).
    //    v31 미만 DB 는 DOWNTREND 를 담은 행을 전부 23514 로 거부하고, v31 이상은 하락장 전용 키 +
    //    정확히 ['DOWNTREND'] 만 받는다. `Z-8` 교훈 — 투영 반환값이 아니라 DB 가 payload 를 받는지를 잰다.
    if (req.method === 'POST' && req.url.startsWith('/rest/v1/strategies')) {
      const rowsX = (() => { try { return JSON.parse(body) } catch { return [] } })()
      // 후보 EI — 0038 이 키 리터럴에 `downtrend-second-pullback` 을 더했다(v31~37 은 rs 1개 · v38 이상 2개).
      // 후보 FT-E — 0039 가 `downtrend-panic-rebound` 를 더했다(v39 이상 3개).
      const okRow = (r) => !(Array.isArray(r.allowed_regimes) && r.allowed_regimes.includes('DOWNTREND')) ||
        ((stubDbVersion >= 31 && r.strategy_key === 'downtrend-rs-breakout' || stubDbVersion >= 38 && r.strategy_key === 'downtrend-second-pullback' ||
          stubDbVersion >= 39 && r.strategy_key === 'downtrend-panic-rebound') &&
          r.allowed_regimes.length === 1 && r.allowed_regimes[0] === 'DOWNTREND')
      if (Array.isArray(rowsX) && !rowsX.every(okRow)) {
        res.writeHead(400, { 'content-type': 'application/json' })
        return res.end('{"code":"23514","message":"new row for relation \\"strategies\\" violates check constraint \\"no_downtrend_strategy\\""}')
      }
    }
    // ★★ 0017 의 `settings_strategy_keys_fk` BEFORE INSERT 트리거를 흉내낸다 (2026-09-13 §13).
    //    `POST ...?on_conflict=id` 는 `INSERT ... ON CONFLICT` 이고 Postgres 는 **충돌 판정보다
    //    먼저** 이 트리거를 돌린다 — NEW 는 제안된 INSERT 튜플이라, 배열 컬럼이 payload 에서
    //    빠져 있으면 default 가 없어 `NULL` 이고 `foreach ... in array NULL` 이 22004 로 던진다.
    //    **이 응답이 없으면 게이트가 초록인 채로 실물이 죽는다** — 실제로 그렇게 441건이 지나갔다.
    if (req.method === 'GET' && (req.url.startsWith('/rest/v1/settings') || req.url.startsWith('/rest/v1/strategies'))) {
      if (configGetStatus !== 200) {
        res.writeHead(configGetStatus, { 'content-type': 'application/json' })
        return res.end('{"message":"stub 강제 오류"}')
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify(req.url.startsWith('/rest/v1/settings') ? remoteSettingsRows : remoteStrategyRows))
    }
    // ★★ `AU-2` G-AU2 ⓚ — 0017 의 `<regime>_exposure_pct` 제약(int4 · between 0 and 100)을 흉내낸다.
    //    `Z-8` 교훈: 반환값(`settingsRow`)만 재면 DB 가 그 payload 를 받는지는 안 잰다. 컬럼 단위
    //    생략 가드가 빠지면 이 응답이 PATCH 를 400 으로 만든다.
    if ((req.method === 'PATCH' || req.method === 'POST') && req.url.startsWith('/rest/v1/settings')) {
      const parsed = (() => { try { return JSON.parse(body) } catch { return null } })()
      const rowsX = Array.isArray(parsed) ? parsed : parsed ? [parsed] : []
      const badExposure = rowsX.some((r) => ['uptrend', 'sideways', 'correction'].some((p) => {
        const k = `${p}_exposure_pct`
        return k in r && !(Number.isInteger(r[k]) && r[k] >= 0 && r[k] <= 100)
      }))
      if (badExposure) {
        res.writeHead(400, { 'content-type': 'application/json' })
        return res.end('{"code":"23514","message":"new row for relation \\"settings\\" violates check constraint \\"uptrend_exposure_pct_range\\""}')
      }
      // ★ 후보 BY — 0027 의 `core_max_positions` 제약(int4 · not null · `>= 1` CHECK)을 흉내낸다.
      //   컬럼 단위 생략 가드가 빠지면 이 응답이 PATCH 를 400 으로 만든다(settings 는 drain 맨 앞).
      const badCoreMax = rowsX.some((r) => 'core_max_positions' in r && !(Number.isInteger(r.core_max_positions) && r.core_max_positions >= 1))
      if (badCoreMax) {
        res.writeHead(400, { 'content-type': 'application/json' })
        return res.end('{"code":"23514","message":"new row for relation \\"settings\\" violates check constraint \\"settings_core_max_positions_min\\""}')
      }
      // ★ 후보 CK — 0030 의 `commission_pct`(float8 · not null · CHECK 없음)를 흉내낸다. 0030 미만 DB 에
      //   실으면 PGRST204(컬럼 부재) · 숫자가 아니면 22P02. 스키마 가드·컬럼 단위 생략이 빠지면 400 이다.
      if (rowsX.some((r) => 'commission_pct' in r) && stubDbVersion < 30) {
        res.writeHead(400, { 'content-type': 'application/json' })
        return res.end('{"code":"PGRST204","message":"Could not find the \'commission_pct\' column of \'settings\' in the schema cache"}')
      }
      if (rowsX.some((r) => 'commission_pct' in r && !(typeof r.commission_pct === 'number' && Number.isFinite(r.commission_pct)))) {
        res.writeHead(400, { 'content-type': 'application/json' })
        return res.end('{"code":"22P02","message":"invalid input syntax for type double precision"}')
      }
      // ★ 후보 CN-4 — 0032 의 `downtrend_strategy_keys`(text[] · nullable · 제약 0)를 흉내낸다. 0032 미만 DB 에
      //   실으면 PGRST204(컬럼 부재) · 문자열 배열이 아니면 22P02. 스키마 가드·컬럼 단위 생략이 빠지면 400 이다.
      if (rowsX.some((r) => 'downtrend_strategy_keys' in r) && stubDbVersion < 32) {
        res.writeHead(400, { 'content-type': 'application/json' })
        return res.end('{"code":"PGRST204","message":"Could not find the \'downtrend_strategy_keys\' column of \'settings\' in the schema cache"}')
      }
      if (rowsX.some((r) => 'downtrend_strategy_keys' in r && r.downtrend_strategy_keys !== null &&
        !(Array.isArray(r.downtrend_strategy_keys) && r.downtrend_strategy_keys.every((k) => typeof k === 'string')))) {
        res.writeHead(400, { 'content-type': 'application/json' })
        return res.end('{"code":"22P02","message":"malformed array literal"}')
      }
    }
    if (req.method === 'POST' && req.url.startsWith('/rest/v1/settings')) {
      const rows = (() => { try { return JSON.parse(body) } catch { return [] } })()
      const nullArray = rows.some((r) =>
        ['uptrend', 'sideways', 'correction'].some((p) => !(`${p}_strategy_keys` in r)))
      if (nullArray) {
        res.writeHead(400, { 'content-type': 'application/json' })
        return res.end('{"code":"22004","message":"FOREACH expression must not be null"}')
      }
    }
    // settings 는 PATCH 로 나간다 (2026-09-13 §13). PostgREST 는 representation 으로
    // **갱신된 행 배열**을 돌려주고, 미러는 그 길이로 "행이 존재하는가" 를 판정한다.
    if (req.method === 'PATCH' && req.url.startsWith('/rest/v1/settings')) {
      if (settingsColumnMissLeft > 0) {
        settingsColumnMissLeft -= 1
        res.writeHead(400, { 'content-type': 'application/json' })
        return res.end('{"code":"PGRST204","message":"Could not find the \'downtrend_strategy_keys\' column of \'settings\' in the schema cache"}')
      }
      // 일시(5xx) / 영구(4xx) 경계를 재기 위한 강제 오류. 200 이면 정상 응답이다.
      if (settingsPatchStatus !== 200) {
        res.writeHead(settingsPatchStatus, { 'content-type': 'application/json' })
        return res.end('{"message":"stub 강제 오류"}')
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify(settingsPatchRows))
    }
    if (req.url.startsWith('/rest/v1/schema_version')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      // sqlfail-v0 = 부트스트랩 대장은 있으나 아무 마이그레이션도 안 붙은 상태
      // v10/candlefail = 캔들 마이그레이션까지 적용된 프로젝트 ([10] 캔들 push 검증용)
      const v10 = mode === 'v10' || mode === 'candlefail'
      stubDbVersion = mode === 'sqlfail-v0' ? 0 : v10 ? 10 : 1
      return res.end(mode === 'sqlfail-v0' ? '[]' : v10 ? '[{"version":10}]' : '[{"version":1}]')
    }
    res.writeHead(204)
    res.end()
  })
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const port = server.address().port
const cfg = { url: `http://127.0.0.1:${port}`, key: 'SERVICEKEY', timeoutMs: 1200 }

await rest.upsert(cfg, 'positions', [{ ticker: '005930', dry_run: false }], 'ticker,dry_run')
ok('upsert는 on_conflict를 붙인다', seen.at(-1).url.includes('on_conflict=ticker%2Cdry_run'))
ok('upsert는 merge-duplicates', seen.at(-1).prefer.includes('resolution=merge-duplicates'))
ok('service_role 키를 Bearer로 보낸다', seen.at(-1).auth === 'Bearer SERVICEKEY')

await rest.insertIgnoreDuplicates(cfg, 'orders', [{ client_key: 'a' }], 'client_key')
ok('★ append는 ignore-duplicates — 재전송이 이력을 부풀리지 않는다',
  seen.at(-1).prefer.includes('resolution=ignore-duplicates'))
ok('G-CE1 ⓐ onConflict 를 넘기면 on_conflict 를 붙인다(충돌 대상 = client_key · PK 아님)',
  seen.at(-1).url.endsWith('/rest/v1/orders?on_conflict=client_key'))
await rest.insertIgnoreDuplicates(cfg, 'daemon_logs', [{ message: 'x' }])
ok('G-CE1 ⓑ onConflict 생략이면 쿼리 없음(daemon_logs·signals)', seen.at(-1).url.endsWith('/rest/v1/daemon_logs'))
{
  // G-CE1 ⓒ 소스 — pushTrades 의 orders·fills 두 호출이 모두 'client_key' 를 넘긴다.
  const src = (await import('node:fs')).readFileSync(new URL('../engine/mirror/index.mjs', import.meta.url), 'utf8')
  const calls = src.match(/insertIgnoreDuplicates\(cfg, '(orders|fills)'[^)]*\)/g) ?? []
  ok('G-CE1 ⓒ pushTrades orders·fills 호출 2건 전부 client_key',
    calls.length === 2 && calls.every((c) => c.endsWith(", 'client_key')")))
}

eq('빈 배열은 요청조차 하지 않는다', await rest.upsert(cfg, 'positions', [], 'ticker'), null)

ok('★ 필터 없는 삭제는 막는다', (() => {
  try {
    rest.remove(cfg, 'positions', '')
    return false
  } catch {
    return true
  }
})())

mode = 'fail'
ok('5xx는 MirrorError로 던진다', await rest
  .select(cfg, 'positions')
  .then(() => false)
  .catch((e) => e instanceof rest.MirrorError && e.status === 500))

mode = 'missing'
const missErr = await rest.select(cfg, 'positions').catch((e) => e)
ok('★ 스키마 부재를 식별한다 (부트스트랩 유도)', missErr.isMissingSchema === true)

mode = 'ok'
const keyErr = await rest
  .rpc({ ...cfg, url: 'https://127.0.0.1:1' }, 'exec_sql', { sql: 'x' })
  .catch((e) => e)
ok('연결 실패 메시지에 키가 없다', !String(keyErr.message).includes('SERVICEKEY'))

mode = 'hang'
const started = Date.now()
const hangErr = await rest.select(cfg, 'positions').catch((e) => e)
const elapsed = Date.now() - started
ok('★ 타임아웃이 실제로 걸린다 — 무응답 서버가 드레인을 점유하지 못한다',
  /타임아웃/.test(hangErr.message) && elapsed < 4000, `${elapsed}ms / ${hangErr.message}`)
mode = 'ok'

// ===========================================================================
console.log('\n[6] index.mjs — 드레인·코얼레싱·커서·실패 격리')
// ===========================================================================

writeFileSync(
  join(ROOT, 'state', 'trades.jsonl'),
  TRADES.map((r) => JSON.stringify(r)).join('\n') + '\n',
  'utf8',
)

process.env.SUPABASE_URL = `http://127.0.0.1:${port}` // 루프백 — 위 [4]에서 허용을 확인했다
process.env.SUPABASE_SERVICE_ROLE_KEY = 'SERVICEKEY'
process.env.MIRROR_FLUSH_SEC = '1'
process.env.MIRROR_HEARTBEAT_SEC = '5'

const mirror = await import('../engine/mirror/index.mjs')

// 미설정 상태에서의 mark*()는 전부 무동작이며 **던지지 않는다**.
ok('★ 초기화 전 mark*()는 던지지 않는다 (미러가 매매를 죽이지 않는다)', (() => {
  try {
    mirror.markPositions(POS)
    mirror.markTrades()
    mirror.markRegime({ asOfDate: '2026-08-10', regime: 'UPTREND' })
    mirror.markLog('error', 'daemon', '테스트')
    mirror.markHeartbeat({ mode: 'paper', running: true })
    return true
  } catch {
    return false
  }
})())
eq('초기화 전에는 비활성', mirror.mirrorStatus().enabled, false)

// ★ 기동 경보는 initMirror **전에** 난다 — 잔고 대조·손절선 점검이 미러 초기화보다 앞이기
// 때문이다(클라우드 왕복이 손절 감시 준비를 지연시키면 안 된다). 그 줄들이 유실되면
// §8.3 원격 지원에서 가장 필요한 정보가 통째로 사라진다.
mirror.markLog('error', 'daemon', '🚨 초기화 전 경보 — 손절 감시 없음')

// `AU-2` R2-7 — 게이트는 데몬과 같은 로더로 로컬 SSOT 를 읽는다. 데몬은 부팅 때 항상 시딩하므로
// 파일이 있는 상태가 실물이다(없으면 게이트가 '동기화 불가' 로 push 를 막는다 — 아래 ⓘ 에서 잰다).
writeFileSync(join(ROOT, 'state', 'strategies.json'), JSON.stringify({ strategies: SEED_STRATEGIES }), 'utf8')
writeFileSync(join(ROOT, 'state', 'settings.json'), JSON.stringify({ settings: SEED_SETTINGS }), 'utf8')

const base = seen.length
const logLines = []
const init = await mirror.initMirror({ dryRun: true, mode: 'paper', log: (m) => logLines.push(m) })
// 아래 [7]절에서도 쓴다. 동적 import 인 것은 스텁 환경을 세운 뒤 로드하기 위해서다.
const schema = await import('../engine/mirror/schema.mjs')
const LATEST = schema.loadMigrations().at(-1).version
eq('스텁 상대로 활성화', init.enabled, true)
// 스텁은 v1을 보고하므로 밀린 마이그레이션이 전부 적용된다(원격 버전 읽기 + 순차 적용).
eq('원격 스키마 버전을 읽고 밀린 마이그레이션을 적용한다', init.version, LATEST)

const since = () => seen.slice(base)
const reqs = (method, table) =>
  since().filter((s) => s.method === method && s.url.startsWith(`/rest/v1/${table}`))
async function waitFor(pred, ms = 6000) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (pred()) return true
    await new Promise((r) => setTimeout(r, 50))
  }
  return false
}

// ── 코얼레싱: 같은 슬롯을 두 번 찍어도 전송은 최신 1건이다.
mirror.markPositions(POS)
mirror.markPositions({ updatedAt: '2026-08-10T02:00:00.000Z', positions: [POS.positions[0]] })
ok('드레인이 돈다', await waitFor(() => reqs('POST', 'positions').length > 0))
eq('★ 코얼레싱 — 두 번 찍어도 upsert는 1건', reqs('POST', 'positions').length, 1)
eq('★ 마지막 값만 전송된다', JSON.parse(reqs('POST', 'positions')[0].body).length, 1)
// 스텁은 exec_sql 을 전부 받아들여 마이그레이션이 "성공" 하므로 ensureSchema 가 로컬 최신
// (=15)을 돌려준다 — 여기는 **0015 적용 프로젝트**의 모습이다. 가드가 map 에만 있고 index 가
// 버전을 안 넘기면(기본값 0) 이 필드가 조용히 사라지므로, 배선의 살아 있음을 실전송으로 잡는다.
ok('★★ 실전송 body 에 capital_bucket 이 실린다 (v15 · schemaVersion 배선이 살아 있는지)',
  'capital_bucket' in JSON.parse(reqs('POST', 'positions')[0].body)[0])
// `AU-3` — 0022 적용 프로젝트(스텁이 exec_sql 로 v22 이상이 됐다)면 doc 이 실리고 **DB 가 받는다**.
{
  const row0 = JSON.parse(reqs('POST', 'positions')[0].body)[0]
  ok('★★ AU-3 — v22 이상이면 positions 실전송 body 에 doc(로컬 객체 전체)이 실린다',
    LATEST >= 22 && row0.doc && row0.doc.ticker === row0.ticker && JSON.stringify(row0.doc) === JSON.stringify(POS.positions[0]),
    `LATEST=${LATEST} doc=${JSON.stringify(row0.doc)?.slice(0, 120)}`)
}
// DELETE 는 upsert **응답을 받은 뒤** 나가므로, 위의 POST 관측만으로는 아직 안 와 있을 수
// 있다(3회 중 1회꼴로 재현). 요청 관측으로 다음 단계를 단언하면 간헐 실패한다 — 직전에
// 잡은 커서 경합과 같은 유형이다. 아래 두 단언도 이 대기에 함께 기댄다.
ok('★ 삭제는 dry_run 파티션 안에서만 — 실거래 미러를 건드리지 않는다',
  (await waitFor(() => reqs('DELETE', 'positions').length > 0)) &&
    reqs('DELETE', 'positions')[0].url.includes('dry_run=eq.true'))
ok('upsert가 delete보다 먼저다 (실패해도 미러가 비지 않는다)',
  since().findIndex((s) => s.method === 'POST' && s.url.startsWith('/rest/v1/positions')) <
    since().findIndex((s) => s.method === 'DELETE'))
ok('하트비트가 포지션보다 먼저 나간다 — 다른 push가 실패해도 생존신호는 전해진다',
  since().findIndex((s) => s.url.startsWith('/rest/v1/daemon_heartbeat')) <
    since().findIndex((s) => s.url.startsWith('/rest/v1/positions')))

// ── 커서: 성공해야 전진한다.
mirror.markTrades()
ok('orders·fills가 올라간다', await waitFor(() => reqs('POST', 'fills').length > 0))
eq('orders 1건 · fills 2건', [
  JSON.parse(reqs('POST', 'orders')[0].body).length,
  JSON.parse(reqs('POST', 'fills')[0].body).length,
], [1, 2])
ok('★ orders가 fills보다 먼저 (조인 대상이 먼저 있어야 한다)',
  since().findIndex((s) => s.url.startsWith('/rest/v1/orders')) <
    since().findIndex((s) => s.url.startsWith('/rest/v1/fills')))
const { readFileSync: rf } = await import('node:fs')
const cursorLine = () => {
  try {
    return JSON.parse(rf(join(ROOT, 'state', 'mirror-cursor.json'), 'utf8')).tradesLine
  } catch {
    return null
  }
}
// ★ 경합 주의: `seen`은 스텁이 요청을 **수신한** 시점이고, writeCursor는 클라이언트가
//   **응답을 받은 뒤**에 돈다. "fills 요청이 보였다"로 "커서가 전진했다"를 단언하면
//   간헐 실패한다(리뷰어 9회 중 2회 재현). 클라이언트 상태는 클라이언트 상태로 기다린다.
ok('커서가 전 레코드 수만큼 전진', await waitFor(() => cursorLine() === TRADES.length), `실제 ${cursorLine()}`)

mirror.markTrades()
const ordersBefore = reqs('POST', 'orders').length
await new Promise((r) => setTimeout(r, 1600))
eq('★ 새 줄이 없으면 재전송하지 않는다', reqs('POST', 'orders').length, ordersBefore)

// ── ★★ settings 는 PATCH 로 나간다 (2026-09-13 실측 22004 · §13) ────────────
// 재현 조건 그대로: ⑤ 시딩이 `default-*` 참조를 지워 **배열 3개가 전부 빈 배열**이고,
// `Z-1` 가드가 세 배열 컬럼을 생략한 payload. 이 payload 를 POST-upsert 로 보내면
// `INSERT ... ON CONFLICT` 의 BEFORE INSERT 트리거가 NULL 배열을 만나 22004 로 던지고,
// settings 는 drain 맨 앞이라 그 아래가 세션 내내 0건이 된다.
//
// ⚠️ **`settingsRow` 의 반환값만 재는 것으로는 이 결함이 안 잡힌다** — 게이트 441건이
//    전부 초록인 채로 실물에서 터졌다. 여기서는 **가로챈 요청 객체**로 잰다.
const SETTINGS_BASE = {
  id: 1,
  uptrend_strategy_key: 'turtle-20d-breakout',
  sideways_strategy_key: 'rsi2-pullback',
  correction_strategy_key: 'bollinger-lower-reversion',
  uptrend_max_positions: 5,
  sideways_max_positions: 3,
  correction_max_positions: 2,
  core_pct: 0,
  satellite_pct: 0,
  // ★ 리포 실측 상태 — 채우지 마라. 이 빈 배열이 재현 조건이다.
  uptrend_strategy_keys: [],
  sideways_strategy_keys: [],
  correction_strategy_keys: [],
}
const SETTINGS_FULL = {
  ...SETTINGS_BASE,
  uptrend_strategy_keys: ['turtle-20d-breakout'],
  sideways_strategy_keys: ['rsi2-pullback'],
  correction_strategy_keys: ['bollinger-lower-reversion'],
}
// GET 은 `AU-2` R2-7 부팅 게이트의 원격 판독이다 — push 단언에서는 뺀다.
const settingsReqs = () => since().filter((s) => s.method !== 'GET' && s.url.startsWith('/rest/v1/settings'))

// 전제 확인 — 스텁은 로컬 최신 스키마(v17 이상)를 보고하므로 배열 축이 살아 있다.
ok('전제: 스텁 프로젝트가 v17 이상이다 (배열 컬럼 축이 있다)', LATEST >= 17, `v${LATEST}`)
ok('전제: 배열이 빈 payload 는 세 배열 컬럼이 생략된다 (Z-1 가드)',
  ['uptrend', 'sideways', 'correction'].every(
    (p) => !(`${p}_strategy_keys` in map.settingsRow(SETTINGS_BASE, LATEST, SEED_STRATEGIES))))

mirror.markSettings(SETTINGS_BASE, SEED_STRATEGIES)
ok('settings 가 올라간다', await waitFor(() => settingsReqs().length > 0))
const firstSettings = settingsReqs()[0]
// ⓐ
eq('★★ settings 슬롯은 PATCH 로 나간다 (upsert 면 22004 로 드레인이 멈춘다)',
  [firstSettings.method, firstSettings.url], ['PATCH', '/rest/v1/settings?id=eq.1'])
// ⓑ
eq('★★ 배열이 생략된 payload 에서 POST 가 나가지 않는다 (22004 의 직접 원인 축)',
  settingsReqs().filter((s) => s.method === 'POST').length, 0)
ok('★ 생략된 배열 컬럼은 본문에도 없다 (DB 의 옛 배열이 그대로 산다)',
  !/strategy_keys/.test(firstSettings.body), firstSettings.body.slice(0, 200))
ok('PATCH 본문에 id 가 실린다 (폴백 INSERT 가 그 값을 필요로 한다 · filter 와 같은 값이라 무동작)',
  JSON.parse(firstSettings.body).id === 1)

// ⓒ — PATCH 0행 + 생략 payload. **던지지 않고 아래 슬롯이 진행한다.**
//     이 결함의 진짜 피해가 거기다: settings 하나가 positions·orders·fills 를 볼모로 잡았다.
settingsPatchRows = []
const posBefore = reqs('POST', 'positions').length
const settingsBefore = settingsReqs().length
mirror.markSettings(SETTINGS_BASE, SEED_STRATEGIES)
mirror.markPositions({ updatedAt: '2026-08-10T03:00:00.000Z', positions: [POS.positions[0]] })
ok('★★ settings PATCH 가 0행이어도 그 아래 positions 가 올라간다 (드레인이 멈추지 않는다)',
  await waitFor(() => reqs('POST', 'positions').length > posBefore),
  `positions POST ${posBefore} → ${reqs('POST', 'positions').length}`)
eq('★★ 0행 + 생략 payload 는 INSERT 를 시도하지 않는다 (만들 수 없는 행이다)',
  settingsReqs().slice(settingsBefore).filter((s) => s.method === 'POST').length, 0)
ok('★ 실패 스트릭이 오르지 않는다 (예외로 새지 않았다)', mirror.mirrorStatus().failStreak === 0)

// ⓓ — PATCH 0행 + 완전 payload → upsert 폴백 1회. 이때는 NULL 이 될 배열이 없어 INSERT 가 안전하다.
const settingsBefore2 = settingsReqs().length
mirror.markSettings(SETTINGS_FULL, SEED_STRATEGIES)
ok('★★ 0행 + 완전 payload 는 upsert 로 1회 폴백한다 (행이 사라진 설치의 복구 경로)',
  await waitFor(() => settingsReqs().slice(settingsBefore2).some((s) => s.method === 'POST')))
const fallback = settingsReqs().slice(settingsBefore2)
eq('폴백은 PATCH → POST 순서 · POST 는 1건', [
  fallback.filter((s) => s.method === 'PATCH').length,
  fallback.filter((s) => s.method === 'POST').length,
], [1, 1])
ok('폴백 POST 는 on_conflict=id upsert 다', fallback.at(-1).url.includes('on_conflict=id'))
settingsPatchRows = [{ id: 1 }]

// ⓔ — DB 계약 회귀 가드. `settings` 에 **not null 인데 default 가 없는** 컬럼이 하나라도
//     있으면 INSERT 튜플을 만들 수 없는 payload 가 존재할 수 있다 → POST-upsert 는 기본
//     경로가 될 수 없다. 다음에 같은 유형의 컬럼이 생겨도 이 축이 잡는다.
{
  const notNull = new Set()
  const hasDefault = new Set()
  const noteClause = (col, rest) => {
    if (/\bnot\s+null\b/i.test(rest)) notNull.add(col)
    if (/\bdefault\b/i.test(rest)) hasDefault.add(col)
  }
  for (const m of schema.loadMigrations()) {
    const sql = m.sql.replace(/--[^\n]*/g, '')
    for (const stmt of sql.split(';')) {
      if (!/public\.settings/i.test(stmt)) continue
      if (/create\s+table[\s\S]*?public\.settings/i.test(stmt)) {
        const body = stmt.slice(stmt.indexOf('(') + 1, stmt.lastIndexOf(')'))
        for (const clause of body.split(',')) {
          const mm = clause.match(/^\s*([a-z_][a-z0-9_]*)\s+(.+)$/is)
          if (mm && !/^(constraint|primary|check|unique|foreign)$/i.test(mm[1])) noteClause(mm[1], mm[2])
        }
        continue
      }
      if (!/alter\s+table[\s\S]*?public\.settings/i.test(stmt)) continue
      for (const clause of stmt.split(',')) {
        const add = clause.match(/add\s+column\s+(?:if\s+not\s+exists\s+)?([a-z_][a-z0-9_]*)\s+(.+)$/is)
        if (add) noteClause(add[1], add[2])
        const sn = clause.match(/alter\s+column\s+([a-z_][a-z0-9_]*)\s+set\s+not\s+null/is)
        if (sn) notNull.add(sn[1])
        const sd = clause.match(/alter\s+column\s+([a-z_][a-z0-9_]*)\s+set\s+default/is)
        if (sd) hasDefault.add(sd[1])
        const dr = clause.match(/drop\s+column\s+(?:if\s+exists\s+)?([a-z_][a-z0-9_]*)/is)
        if (dr) { notNull.delete(dr[1]); hasDefault.delete(dr[1]) }
      }
    }
  }
  const naked = [...notNull].filter((c) => !hasDefault.has(c)).sort()
  // 0017 절차 3 이 배열에 default 를 일부러 안 줬고(⛔ 주지 마라), 0006 의 단수 키도 같은 부류다.
  ok('★ 마이그레이션에서 settings 의 "not null · default 없음" 컬럼을 실제로 뽑았다',
    naked.includes('uptrend_strategy_keys') && naked.includes('uptrend_strategy_key'),
    naked.join(', '))
  ok('★★ 그런 컬럼이 있는 한 settings 는 POST-upsert 를 기본 경로로 쓰지 않는다 (DB 계약 회귀 가드)',
    naked.length === 0 || settingsReqs()[0].method === 'PATCH',
    `naked=[${naked.join(', ')}] 첫 요청=${settingsReqs()[0]?.method}`)
}

// ── 실패 격리: 슬롯을 비우지 않고 다음 주기에 재시도한다.
// 후보 CD — 하트비트가 방금 나간 직후에 실패 모드로 들어간다. 하트비트는 드레인 맨 앞이라 실패 중 주기(5초)가
// 돌아오면 매 드레인이 거기서 던져 regime 에 도달하지 못한다(20회 중 1회 재현). 하트비트 직후면 5초 창이 남는다.
{
  const hb0 = reqs('POST', 'daemon_heartbeat').length
  ok('전제: 실패 격리 직전 하트비트가 나갔다', await waitFor(() => reqs('POST', 'daemon_heartbeat').length > hb0, 7000))
}
const regimeBeforeFail = reqs('POST', 'regime').length
mode = 'fail'
mirror.markRegime({ asOfDate: '2026-08-10', regime: 'UPTREND', confidence: 0.7 })
ok('실패해도 재시도한다', await waitFor(() => reqs('POST', 'regime').length >= regimeBeforeFail + 2))
ok('★ 실패가 누적돼도 던지지 않는다 (프로세스가 살아 있다)', mirror.mirrorStatus().failStreak > 0)
mode = 'ok'
await new Promise((r) => setTimeout(r, 1400)) // 성공 1회 → 슬롯이 비워진다
const afterRecover = reqs('POST', 'regime').length
await new Promise((r) => setTimeout(r, 1600))
eq('★ 복구 후 재전송이 멈춘다 (슬롯이 비워졌다)', reqs('POST', 'regime').length, afterRecover)
eq('실패 스트릭이 리셋된다', mirror.mirrorStatus().failStreak, 0)

// ── settings push 의 일시/영구 경계 (§13).
//    ⚠️ **이 블록을 위의 실패 격리 앞으로 옮기지 마라** — `mode='fail'` 은 모든 요청에 500 을
//    주고 하트비트가 드레인 맨 앞이라(주기 5초), 앞에 초 단위 대기를 끼우면 하트비트가 먼저
//    던져 `regime` 재시도 단언이 영영 성립하지 않는다(실제로 그렇게 한 번 깨졌다).
//
// ⓕ — **영구 오류(4xx)만 삼킨다.** 제약 위반은 재시도해도 영구히 같은 결과라 슬롯을 붙들지
//     않는다. 대신 daemon_logs 에 한 건 남긴다 — `[mirror]` 접두사 로그는 원격 push 대상이
//     아니라(daemon.mjs), 안 남기면 표시 축이 로컬 콘솔에서만 죽고 웹은 옛 값을 사실처럼 편다.
settingsPatchStatus = 400
const posBefore2 = reqs('POST', 'positions').length
const logsBefore = reqs('POST', 'daemon_logs').length
mirror.markSettings(SETTINGS_FULL, SEED_STRATEGIES)
mirror.markPositions({ updatedAt: '2026-08-10T03:05:00.000Z', positions: [POS.positions[0]] })
ok('★★ settings 4xx 는 삼킨다 — 그 아래 positions 가 올라간다',
  await waitFor(() => reqs('POST', 'positions').length > posBefore2),
  `positions POST ${posBefore2} → ${reqs('POST', 'positions').length}`)
ok('★ 4xx 는 실패 스트릭을 올리지 않는다 (예외로 새지 않았다)', mirror.mirrorStatus().failStreak === 0)
ok('★★ 4xx 는 daemon_logs 에 남는다 (mlog 는 원격에 안 간다 — 조용히 죽지 않게)',
  await waitFor(() => reqs('POST', 'daemon_logs')
    .slice(logsBefore).some((r) => /settings push 실패/.test(r.body))))

// ⓖ — **일시 오류(5xx·네트워크·타임아웃)는 다시 던진다.** 삼키면 한 번의 blip 이 웹의 운용
//     원칙을 **다음 부팅까지** 옛 값에 묶고(`markSettings` 는 부팅당 1회다) `mirrorStatus()` 는
//     그동안 정상으로 보고한다. 던져서 잃는 것은 없다 — 그 상황이면 아래 슬롯도 같이 실패한다.
settingsPatchStatus = 500
mirror.markSettings(SETTINGS_FULL, SEED_STRATEGIES)
ok('★★ settings 5xx 는 실패 스트릭에 잡힌다 (일시 오류를 삼키지 않는다)',
  await waitFor(() => mirror.mirrorStatus().failStreak > 0),
  `failStreak=${mirror.mirrorStatus().failStreak}`)
settingsPatchStatus = 200
const nBeforeRecover = settingsReqs().length
ok('★★ 복구되면 markSettings 없이도 같은 settings 가 다시 나간다 (슬롯을 안 비웠다)',
  await waitFor(() => settingsReqs().length > nBeforeRecover))
ok('★ 복구 후 실패 스트릭이 0 으로 돌아온다',
  await waitFor(() => mirror.mirrorStatus().failStreak === 0))

// ── 로그 큐 (§8.3)
mirror.markLog('error', 'daemon', '🚨 손절 감시 없음')
ok('daemon_logs로 올라간다', await waitFor(() => reqs('POST', 'daemon_logs').length > 0))
const loggedAll = reqs('POST', 'daemon_logs').flatMap((s) => JSON.parse(s.body).map((r) => r.message))
ok('★ 초기화 전에 난 경보도 버퍼링됐다가 올라간다 (기동 경보가 유실되지 않는다)',
  loggedAll.some((m) => m.includes('초기화 전 경보')), JSON.stringify(loggedAll))

await mirror.stopMirror({ mode: 'paper', running: false })
const lastHb = reqs('POST', 'daemon_heartbeat').at(-1)
eq('★ 정상 종료는 running=false를 남긴다', JSON.parse(lastHb.body)[0].running, false)
eq('데몬 버전이 실린다 (§8.2 버전 스큐)', typeof JSON.parse(lastHb.body)[0].daemon_version, 'string')

// ── ★ 나중 마이그레이션이 실패해도 미러는 살아야 한다 (S1 리뷰 차단 1).
// Realtime publication 등록은 UX 편의고, 미러는 원격 감시의 본체다. 편의가 본체를
// 인질로 잡으면 포지션·하트비트·경보로그 push가 통째로 멈춘다 — 그것도 매 기동마다.
mode = 'sqlfail'
const degradedLogs = []
const degraded = await mirror.initMirror({
  dryRun: true,
  mode: 'paper',
  log: (m) => degradedLogs.push(m),
})
mode = 'ok'
eq('★★ 마이그레이션이 실패해도 미러는 산다', degraded.enabled, true)
eq('스키마 버전은 마지막으로 성공한 값을 유지한다', degraded.version, 1)
ok('실패 사실을 로그로 남긴다 (조용히 접지 않는다)',
  degradedLogs.some((m) => /마이그레이션.*실패/.test(m)), degradedLogs.join(' | '))
ok('★ 실패를 경보로도 올린다 — 사용자가 Realtime 미적용을 알 수 있다',
  await waitFor(() => reqs('POST', 'daemon_logs').some((s) => s.body.includes('스키마 마이그레이션 미완료'))))
// `AU-3` G-AU3 ⓘ — v1 에 멈춘 프로젝트(0022 미적용)에서도 positions·regime 이 올라간다. doc·hysteresis_base 를
// 실으면 스텁이 PGRST204 로 거부하고 슬롯이 안 비워져 드레인이 멈춘다(v9 선례와 같은 축).
{
  const pFrom = seen.length
  mirror.markPositions({ updatedAt: '2026-09-29T00:00:00.000Z', positions: [POS.positions[0]] })
  mirror.markRegime({ asOfDate: '2026-09-29', regime: 'UPTREND', confidence: 0.6, hysteresisBase: 'SIDEWAYS' })
  const posts = () => seen.slice(pFrom).filter((q) => q.method === 'POST' && /^\/rest\/v1\/(positions|regime)/.test(q.url))
  ok('v1 프로젝트에서 positions·regime push 가 나간다', await waitFor(() => posts().length >= 2), `${posts().length}건`)
  ok('★★ AU-3 — 0022 미적용(v1)이면 doc·hysteresis_base 를 싣지 않는다 (PGRST204 → 드레인 정지 차단)',
    posts().every((q) => JSON.parse(q.body).every((r) => !('doc' in r) && !('hysteresis_base' in r))))
  await new Promise((r) => setTimeout(r, 1200))
  eq('★ 스텁 제약을 통과했다 — 실패 스트릭 0', mirror.mirrorStatus().failStreak, 0)
}
await mirror.stopMirror({ mode: 'paper', running: false })

// ── ★★ `AU-2` R2-7 — 데몬 부팅 settings·strategies push 게이트 (G-AU2 ⓘ) ─────────
// 새 PC 의 출하 기본 설정이 원격을 덮으면 옛 PC 가 다음 동기화에서 그것을 pull 한다(사용자가 고른
// 전략이 사라진다). 게이트는 initMirror 가 원격을 읽고 정한다 — **가로챈 요청으로** 잰다.
{
  const pushesSince = (from) => seen.slice(from).filter((q) =>
    (q.method === 'PATCH' && q.url.startsWith('/rest/v1/settings')) ||
    (q.method === 'POST' && (q.url.startsWith('/rest/v1/settings') || q.url.startsWith('/rest/v1/strategies'))))
  /** initMirror → 두 mark → 표지 슬롯(regime)이 나갈 때까지 기다린 뒤 그 사이 push 요청을 돌려준다. */
  async function bootAndMark(label) {
    const from = seen.length
    await mirror.initMirror({ dryRun: true, mode: 'paper', log: () => {} })
    mirror.markStrategies(SEED_STRATEGIES)
    mirror.markSettings(SEED_SETTINGS, SEED_STRATEGIES)
    mirror.markRegime({ asOfDate: '2026-09-25', regime: 'SIDEWAYS', confidence: 0.5 })
    const drained = await waitFor(() => seen.slice(from).some((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/regime')))
    const pushed = pushesSince(from)
    await mirror.stopMirror({ mode: 'paper', running: false })
    // 후보 CD — 로그는 stopMirror 의 마지막 드레인 **뒤에** 모은다. daemon_logs 는 regime 응답 뒤에 나가므로
    // 표지(regime) 관측 직후에 모으면 폴링 간격 안에 못 들어온 1건을 놓친다(20회 중 1회 재현).
    const logs = seen.slice(from).filter((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/daemon_logs')).map((q) => q.body).join(' | ')
    return { drained, pushed, logs, gets: seen.slice(from).filter((q) => q.method === 'GET' && /\/rest\/v1\/(settings|strategies)/.test(q.url)) }
  }
  const localRow = map.settingsRow(SEED_SETTINGS, LATEST, SEED_STRATEGIES)

  // ⓘ-1 원격 판독 실패 → 그 세션 push 0건 + daemon_logs 1건
  configGetStatus = 500
  const r1 = await bootAndMark('판독 실패')
  configGetStatus = 200
  ok('R2-7 전제: 게이트가 원격 settings·strategies 를 읽었다', r1.gets.length >= 2, `GET ${r1.gets.length}건`)
  ok('R2-7 전제: 드레인은 돌았다 (표지 슬롯이 나갔다)', r1.drained)
  eq('★★ R2-7 원격 판독 실패 → settings·strategies push 0건 (슬롯 null)', r1.pushed.map((q) => `${q.method} ${q.url}`), [])
  ok('★ R2-7 건너뜀을 daemon_logs 에 남긴다 ([mirror] 로그는 원격에 안 간다)', /push 건너뜀/.test(r1.logs))

  // ⓘ-2 첫 대면 — 원격이 로컬과 다르고 기준 파일이 없다 → conflict → 건너뜀
  remoteSettingsRows = [{ ...localRow, uptrend_max_positions: 9 }]
  const r2 = await bootAndMark('첫 대면')
  eq('★★ R2-7 첫 대면(기준 없음 · 로컬≠원격) → push 0건 — 출하 기본이 원격을 덮지 않는다',
    r2.pushed.map((q) => `${q.method} ${q.url}`), [])

  // ⓘ-3 원격 = 로컬(agree) → push 허용 (게이트가 영구히 닫히는 결함이 아닌지)
  remoteSettingsRows = [{ ...localRow }]
  const r3 = await bootAndMark('일치')
  ok('★ R2-7 원격=로컬 → settings PATCH 가 나간다', r3.pushed.some((q) => q.method === 'PATCH'), JSON.stringify(r3.pushed.map((q) => q.method)))
  ok('★ R2-7 원격에 없는 전략 → strategies upsert 가 나간다 (부재 = 아직 안 올림)',
    r3.pushed.some((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/strategies')))
  remoteSettingsRows = []
}

// ── ★★ `AU-2` G-AU2 ⓚ — exposure_pct 는 컬럼 단위 생략이다 (스텁이 0017 range CHECK 를 흉내낸다)
{
  const from = seen.length
  await mirror.initMirror({ dryRun: true, mode: 'paper', log: () => {} })
  mirror.markSettings({ ...SEED_SETTINGS, uptrend_exposure_pct: 150, sideways_exposure_pct: 40 }, SEED_STRATEGIES)
  ok('exposure 픽스처 PATCH 가 나간다', await waitFor(() => seen.slice(from).some((q) => q.method === 'PATCH' && q.url.startsWith('/rest/v1/settings'))))
  const patchReq = seen.slice(from).find((q) => q.method === 'PATCH' && q.url.startsWith('/rest/v1/settings'))
  const body = JSON.parse(patchReq.body)
  ok('★★ 범위 밖 exposure(150)는 PATCH 본문에 없다 — 실으면 23514 로 settings 가 영구 실패한다', !('uptrend_exposure_pct' in body), patchReq.body.slice(0, 200))
  eq('★ 정상 exposure 는 실린다 (push 누락 메우기 · R2-1)', [body.sideways_exposure_pct, body.correction_exposure_pct], [40, 100])
  await new Promise((r) => setTimeout(r, 1200))
  ok('★★ 스텁 제약을 통과했다 — settings push 실패 로그 0건',
    !seen.slice(from).some((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/daemon_logs') && /settings push 실패/.test(q.body)))
  await mirror.stopMirror({ mode: 'paper', running: false })
}

// ── ★★ 후보 BY — core_max_positions 는 컬럼 단위 생략이다 (스텁이 0027 `>= 1` CHECK 를 흉내낸다)
{
  const from = seen.length
  await mirror.initMirror({ dryRun: true, mode: 'paper', log: () => {} })
  ok('BY 전제: 스텁 프로젝트가 0027 이상이다', LATEST >= map.CORE_MAX_SCHEMA_VERSION, `v${LATEST}`)
  mirror.markSettings({ ...SEED_SETTINGS, ...OLD_CAPITAL_KEYS, core_max_positions: 0 }, SEED_STRATEGIES)
  ok('BY 손상 픽스처 PATCH 가 나간다', await waitFor(() => seen.slice(from).some((q) => q.method === 'PATCH' && q.url.startsWith('/rest/v1/settings'))))
  const bad = JSON.parse(seen.slice(from).find((q) => q.method === 'PATCH' && q.url.startsWith('/rest/v1/settings')).body)
  ok('★★ BY 손상 core_max_positions(0)는 PATCH 본문에 없다 — 실으면 23514 로 settings 가 영구 실패한다', !('core_max_positions' in bad))
  ok('★ BY 다른 컬럼은 그대로 실린다 (행 스킵 아님)', bad.core_pct === 0 && 'uptrend_max_positions' in bad)
  await new Promise((r) => setTimeout(r, 1200))
  ok('★★ BY 스텁 제약을 통과했다 — settings push 실패 로그 0건',
    !seen.slice(from).some((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/daemon_logs') && /settings push 실패/.test(q.body)))
  await mirror.stopMirror({ mode: 'paper', running: false })

  const from2 = seen.length
  await mirror.initMirror({ dryRun: true, mode: 'paper', log: () => {} })
  mirror.markSettings({ ...SEED_SETTINGS, ...OLD_CAPITAL_KEYS }, SEED_STRATEGIES)
  ok('BY 정상 픽스처 PATCH 가 나간다', await waitFor(() => seen.slice(from2).some((q) => q.method === 'PATCH' && q.url.startsWith('/rest/v1/settings'))))
  const good = JSON.parse(seen.slice(from2).find((q) => q.method === 'PATCH' && q.url.startsWith('/rest/v1/settings')).body)
  eq('★ BY 옛 파일의 core_max_positions(30)는 PATCH 본문에 실린다 — 빠지면 동기화가 settings 를 unsyncable 로 본다', good.core_max_positions, 30)
  await mirror.stopMirror({ mode: 'paper', running: false })

  // EU ③ Q5 — 신규 설치(시드에 3키 없음)는 3키를 싣지 않는다 — 실으면 동기화 왕복 손실이다.
  const from3 = seen.length
  await mirror.initMirror({ dryRun: true, mode: 'paper', log: () => {} })
  mirror.markSettings({ ...SEED_SETTINGS }, SEED_STRATEGIES)
  ok('EU③ 신규 설치 PATCH 가 나간다', await waitFor(() => seen.slice(from3).some((q) => q.method === 'PATCH' && q.url.startsWith('/rest/v1/settings'))))
  const fresh = JSON.parse(seen.slice(from3).find((q) => q.method === 'PATCH' && q.url.startsWith('/rest/v1/settings')).body)
  ok('★★ EU③ 신규 설치 PATCH 에 core_pct·satellite_pct·core_max_positions 가 없다', !['core_pct', 'satellite_pct', 'core_max_positions'].some((k) => k in fresh))
  await mirror.stopMirror({ mode: 'paper', running: false })
}

// ── ★★ 후보 CK — commission_pct 는 0030 이상에서만 · 숫자면 그대로(범위 밖 포함) · 비숫자는 컬럼 단위 생략
//    스텁이 0030 컬럼(float8 · CHECK 없음)과 0030 미만의 컬럼 부재(PGRST204)를 흉내낸다.
{
  const ckPatch = async (settings, label) => {
    const from = seen.length
    await mirror.initMirror({ dryRun: true, mode: 'paper', log: () => {} })
    mirror.markSettings(settings, SEED_STRATEGIES)
    ok(`CK ${label} PATCH 가 나간다`, await waitFor(() => seen.slice(from).some((q) => q.method === 'PATCH' && q.url.startsWith('/rest/v1/settings'))))
    const body = JSON.parse(seen.slice(from).find((q) => q.method === 'PATCH' && q.url.startsWith('/rest/v1/settings')).body)
    await new Promise((r) => setTimeout(r, 1200))
    const failed = seen.slice(from).some((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/daemon_logs') && /settings push 실패/.test(q.body))
    await mirror.stopMirror({ mode: 'paper', running: false })
    return { body, failed }
  }
  ok('CK 전제: 스텁 프로젝트가 0030 이상이다', LATEST >= map.COMMISSION_SCHEMA_VERSION, `v${LATEST}`)
  const seed = await ckPatch({ ...SEED_SETTINGS }, '시드')
  eq('★ CK 시드 commission_pct(0.0140527)는 PATCH 본문에 그대로 실린다 — 빠지면 동기화가 settings 를 unsyncable 로 본다', seed.body.commission_pct, 0.0140527)
  ok('★★ CK 스텁 제약을 통과했다 — settings push 실패 로그 0건 (시드)', !seed.failed)
  const wide = await ckPatch({ ...SEED_SETTINGS, commission_pct: 5 }, '범위 밖')
  eq('★ CK 범위 밖 유한값(5)도 그대로 싣는다 — clamp 하면 왕복이 손실된다', wide.body.commission_pct, 5)
  const bad = await ckPatch({ ...SEED_SETTINGS, commission_pct: '0.014' }, '문자열')
  ok('★★ CK 문자열 commission_pct 는 PATCH 본문에 없다 — 실으면 22P02 로 settings 가 영구 실패한다', !('commission_pct' in bad.body))
  ok('★ CK 다른 컬럼은 그대로 실린다 (행 스킵 아님)', bad.body.uptrend_max_positions === SEED_SETTINGS.uptrend_max_positions && 'sideways_max_positions' in bad.body)
  ok('★★ CK 스텁 제약을 통과했다 — settings push 실패 로그 0건 (문자열)', !bad.failed)

  // 0030 적용이 실패해 v29 에서 활성인 프로젝트 — 키를 아예 보내지 않는다(실으면 PGRST204 로 drain 맨 앞이 막힌다).
  //   이 상태의 부팅 push 는 R2-4 게이트(시드 키를 투영이 못 실어 unsyncable)가 막을 수 있으므로, 행 투영을
  //   `pushSettings` 로 직접 보내 **스텁 DB(v29)가 그 payload 를 받는지**를 잰다(`Z-8` 교훈).
  execSqlFailFrom = 30
  try {
    const from = seen.length
    await mirror.initMirror({ dryRun: true, mode: 'paper', log: () => {} })
    mirror.markSettings({ ...SEED_SETTINGS }, SEED_STRATEGIES)
    await new Promise((r) => setTimeout(r, 1500))
    await mirror.stopMirror({ mode: 'paper', running: false })
    eq('CK 전제: 0030 실패 → 스텁 DB 가 v29 에서 멈췄다', stubDbVersion, 29)
    ok('★★ CK v29 부팅 경로의 settings PATCH 에 commission_pct 가 없다',
      seen.slice(from).filter((q) => q.method === 'PATCH' && q.url.startsWith('/rest/v1/settings')).every((q) => !('commission_pct' in JSON.parse(q.body))))
    const row29 = map.settingsRow({ ...SEED_SETTINGS }, 29, SEED_STRATEGIES)
    ok('★★ CK settingsRow(v29) 에 commission_pct 키가 없다', !('commission_pct' in row29))
    eq('★★ CK v29 행 투영을 v29 DB 가 받는다 (pushSettings true)', await mirror.pushSettings(cfg, row29, 29), true)
    eq('★ CK 역검증 — v30 행을 v29 DB 에 실으면 스텁이 거부한다 (pushSettings false · 스텁 제약이 살아 있다)',
      await mirror.pushSettings(cfg, map.settingsRow({ ...SEED_SETTINGS }, 30, SEED_STRATEGIES), 29), false)
  } finally {
    execSqlFailFrom = Infinity
  }
}

// ── ★★ 후보 CN G-CN11 — 하락장 전용 전략 행은 원격 v31 이상에서만 · v30 에서도 드레인이 멈추지 않는다
//    2026-10-20 코드 실측: strategies upsert 는 4xx 를 삼키지 않아(`drainOnce` 가 던짐 → 슬롯 미소거)
//    CHECK 위반 행 하나가 매 주기 같은 자리에서 settings·positions 를 막는다. **가로챈 요청**과
//    스텁 CHECK(0006/0031 흉내)로 잰다.
{
  const DT = 'downtrend-rs-breakout'
  const ON = { ...SEED_STRATEGIES, [DT]: { ...SEED_STRATEGIES[DT], active: true } }
  const stratPosts = (from) => seen.slice(from).filter((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/strategies'))
  // ⓐ 0031 적용 실패 → 스텁 DB v30 에서 활성. 로컬엔 하락장 전용 전략이 있다.
  execSqlFailFrom = 31
  try {
    const from = seen.length
    await mirror.initMirror({ dryRun: true, mode: 'paper', log: () => {} })
    eq('CN 전제: 0031 실패 → 스텁 DB 가 v30 에서 멈췄다', stubDbVersion, 30)
    mirror.markStrategies(ON)
    mirror.markPositions({ updatedAt: '2026-10-20T03:00:00.000Z', positions: [POS.positions[0]] })
    ok('★★ CN v30 — strategies 다음 슬롯(positions)이 올라간다 (드레인이 멈추지 않는다)',
      await waitFor(() => seen.slice(from).some((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/positions'))))
    ok('★★ CN v30 — strategies POST 본문에 하락장 전용 행이 없다',
      stratPosts(from).length > 0 && stratPosts(from).every((q) => !JSON.parse(q.body).some((r) => r.strategy_key === DT)))
    eq('★ CN v30 — 실패 스트릭 0 (예외로 새지 않았다)', mirror.mirrorStatus().failStreak, 0)
    await mirror.stopMirror({ mode: 'paper', running: false })
    // 역검증 — v31 투영을 v30 DB 에 올리면 스텁이 거부한다(스텁 제약이 살아 있다 = 가드가 본체다).
    const err = await rest.upsert(cfg, 'strategies', map.strategyRows(ON, 31), 'strategy_key').then(() => null, (e) => e)
    ok('★ CN 역검증 — v31 투영을 v30 DB 에 올리면 23514 4xx (가드가 없으면 드레인이 여기서 멈춘다)',
      err instanceof rest.MirrorError && err.status === 400, String(err?.message).slice(0, 120))
  } finally {
    execSqlFailFrom = Infinity
  }
  // ⓑ 정상(v31 이상) — 행이 실리고 DB 가 받는다.
  {
    const from = seen.length
    await mirror.initMirror({ dryRun: true, mode: 'paper', log: () => {} })
    ok('CN 전제: 스텁 DB 가 v31 이상이다', stubDbVersion >= 31, `v${stubDbVersion}`)
    mirror.markStrategies(ON)
    ok('★★ CN v31 — strategies POST 본문에 하락장 전용 행이 실린다',
      await waitFor(() => stratPosts(from).some((q) => JSON.parse(q.body).some((r) => r.strategy_key === DT))))
    await new Promise((r) => setTimeout(r, 300))
    eq('★ CN v31 — DB 가 받았다 (실패 스트릭 0)', mirror.mirrorStatus().failStreak, 0)
    await mirror.stopMirror({ mode: 'paper', running: false })
  }
  // ⓒ 투영 값 단언 · 기본값(버전 부재 = 0)은 싣지 않는다.
  ok('★★ CN strategyRows(v30) 은 하락장 전용 행을 생략한다', !map.strategyRows(ON, 30).some((r) => r.strategy_key === DT))
  ok('★★ CN strategyRows(v31) 은 하락장 전용 행을 싣는다', map.strategyRows(ON, 31).some((r) => r.strategy_key === DT))
  ok('★ CN strategyRows(버전 부재) 는 생략한다 (모르면 드레인을 멈출 수 있는 행을 보내지 않는다)',
    !map.strategyRows(ON).some((r) => r.strategy_key === DT))
  eq('★ CN 다른 행 수는 버전과 무관하다', map.strategyRows(ON, 30).length, map.strategyRows(ON, 31).length - 1)
}

// ── ★★ 후보 EI G-EI11 — 하락장 신고가 뒤 재눌림 행은 원격 v38 이상에서만 · v37 에서도 드레인이 멈추지 않는다
//    0038 이 0031 CHECK 키 리터럴을 2개로 넓혔다. **가로챈 요청**과 스텁 CHECK(v31 1키 · v38 2키 흉내)로 잰다.
{
  const EI = 'downtrend-second-pullback'
  const DT = 'downtrend-rs-breakout'
  const ON = { ...SEED_STRATEGIES, [DT]: { ...SEED_STRATEGIES[DT], active: true }, [EI]: { ...SEED_STRATEGIES[EI], active: true } }
  const stratPosts = (from) => seen.slice(from).filter((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/strategies'))
  eq('EI DOWNTREND_SECOND_PULLBACK_SCHEMA_VERSION 은 38', map.DOWNTREND_SECOND_PULLBACK_SCHEMA_VERSION, 38)
  ok('EI 전제: 시딩에 EI 행이 있다', !!SEED_STRATEGIES[EI])
  // ⓐ 0038 적용 실패 → 스텁 DB v37 — EI 행 생략 · rs 행은 실림 · 다음 슬롯이 올라간다.
  execSqlFailFrom = 38
  try {
    const from = seen.length
    await mirror.initMirror({ dryRun: true, mode: 'paper', log: () => {} })
    eq('EI 전제: 0038 실패 → 스텁 DB 가 v37 에서 멈췄다', stubDbVersion, 37)
    mirror.markStrategies(ON)
    mirror.markPositions({ updatedAt: '2026-11-18T03:00:00.000Z', positions: [{ ...POS.positions[0], strategy_key: EI }] })
    ok('★★ EI v37 — strategies 다음 슬롯(positions)이 올라간다 (드레인이 멈추지 않는다)',
      await waitFor(() => seen.slice(from).some((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/positions'))))
    ok('★★ EI v37 — strategies POST 본문에 EI 행이 없고 rs 행은 있다',
      stratPosts(from).length > 0 && stratPosts(from).every((q) => !JSON.parse(q.body).some((r) => r.strategy_key === EI)) &&
        stratPosts(from).some((q) => JSON.parse(q.body).some((r) => r.strategy_key === DT)))
    const posPost = seen.slice(from).find((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/positions'))
    ok('★★ EI v37 — positions 의 EI strategy_key 는 null(FK) · doc 에는 원본', (() => { const r = JSON.parse(posPost.body)[0]; return r.strategy_key === null && r.doc?.strategy_key === EI })())
    eq('★ EI v37 — 실패 스트릭 0', mirror.mirrorStatus().failStreak, 0)
    await mirror.stopMirror({ mode: 'paper', running: false })
    const err = await rest.upsert(cfg, 'strategies', map.strategyRows(ON, 38), 'strategy_key').then(() => null, (e) => e)
    ok('★ EI 역검증 — v38 투영을 v37 DB 에 올리면 23514 4xx (스텁 제약이 살아 있다 = 가드가 본체다)',
      err instanceof rest.MirrorError && err.status === 400, String(err?.message).slice(0, 120))
  } finally {
    execSqlFailFrom = Infinity
  }
  // ⓑ 정상(v38 이상) — EI 행이 실리고 DB 가 받는다.
  {
    const from = seen.length
    await mirror.initMirror({ dryRun: true, mode: 'paper', log: () => {} })
    ok('EI 전제: 스텁 DB 가 v38 이상이다', stubDbVersion >= 38, `v${stubDbVersion}`)
    mirror.markStrategies(ON)
    ok('★★ EI v38 — strategies POST 본문에 EI 행이 실린다',
      await waitFor(() => stratPosts(from).some((q) => JSON.parse(q.body).some((r) => r.strategy_key === EI))))
    await new Promise((r) => setTimeout(r, 300))
    eq('★ EI v38 — DB 가 받았다 (실패 스트릭 0)', mirror.mirrorStatus().failStreak, 0)
    await mirror.stopMirror({ mode: 'paper', running: false })
  }
  ok('★★ EI strategyRows(v37) 은 EI 행을 생략 · rs 는 싣는다', !map.strategyRows(ON, 37).some((r) => r.strategy_key === EI) && map.strategyRows(ON, 37).some((r) => r.strategy_key === DT))
  ok('★★ EI strategyRows(v38) 은 두 행을 싣는다', [EI, DT].every((k) => map.strategyRows(ON, 38).some((r) => r.strategy_key === k)))
}

// ── ★★ 후보 FT-E G-FT10 — 하락장 투매일 반등 행은 원격 v39 이상에서만 · v38 에서도 드레인이 멈추지 않는다
//    0039 가 CHECK 키 리터럴을 3개로 넓혔다. 스텁 CHECK(v38 2키 · v39 3키 흉내)로 잰다.
{
  const FT = 'downtrend-panic-rebound'
  const EI = 'downtrend-second-pullback'
  const ON = { ...SEED_STRATEGIES, [FT]: { ...SEED_STRATEGIES[FT], active: true }, [EI]: { ...SEED_STRATEGIES[EI], active: true } }
  const stratPosts = (from) => seen.slice(from).filter((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/strategies'))
  eq('FT DOWNTREND_PANIC_REBOUND_SCHEMA_VERSION 은 39', map.DOWNTREND_PANIC_REBOUND_SCHEMA_VERSION, 39)
  ok('FT 전제: 시딩에 투매 행이 있다', !!SEED_STRATEGIES[FT])
  // ⓐ 0039 적용 실패 → 스텁 DB v38 — 투매 행 생략 · EI 행은 실림 · 다음 슬롯이 올라간다.
  execSqlFailFrom = 39
  try {
    const from = seen.length
    await mirror.initMirror({ dryRun: true, mode: 'paper', log: () => {} })
    eq('FT 전제: 0039 실패 → 스텁 DB 가 v38 에서 멈췄다', stubDbVersion, 38)
    mirror.markStrategies(ON)
    mirror.markPositions({ updatedAt: '2026-12-14T03:00:00.000Z', positions: [{ ...POS.positions[0], strategy_key: FT }] })
    ok('★★ FT v38 — strategies 다음 슬롯(positions)이 올라간다 (드레인이 멈추지 않는다)',
      await waitFor(() => seen.slice(from).some((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/positions'))))
    ok('★★ FT v38 — strategies POST 본문에 투매 행이 없고 EI 행은 있다',
      stratPosts(from).length > 0 && stratPosts(from).every((q) => !JSON.parse(q.body).some((r) => r.strategy_key === FT)) &&
        stratPosts(from).some((q) => JSON.parse(q.body).some((r) => r.strategy_key === EI)))
    const posPost = seen.slice(from).find((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/positions'))
    ok('★★ FT v38 — positions 의 투매 strategy_key 는 null(FK) · doc 에는 원본', (() => { const r = JSON.parse(posPost.body)[0]; return r.strategy_key === null && r.doc?.strategy_key === FT })())
    eq('★ FT v38 — 실패 스트릭 0', mirror.mirrorStatus().failStreak, 0)
    await mirror.stopMirror({ mode: 'paper', running: false })
    const err = await rest.upsert(cfg, 'strategies', map.strategyRows(ON, 39), 'strategy_key').then(() => null, (e) => e)
    ok('★ FT 역검증 — v39 투영을 v38 DB 에 올리면 23514 4xx (스텁 제약이 살아 있다 = 가드가 본체다)',
      err instanceof rest.MirrorError && err.status === 400, String(err?.message).slice(0, 120))
  } finally {
    execSqlFailFrom = Infinity
  }
  // ⓑ 정상(v39 이상) — 투매 행이 실리고 DB 가 받는다.
  {
    const from = seen.length
    await mirror.initMirror({ dryRun: true, mode: 'paper', log: () => {} })
    ok('FT 전제: 스텁 DB 가 v39 이상이다', stubDbVersion >= 39, `v${stubDbVersion}`)
    mirror.markStrategies(ON)
    ok('★★ FT v39 — strategies POST 본문에 투매 행이 실린다',
      await waitFor(() => stratPosts(from).some((q) => JSON.parse(q.body).some((r) => r.strategy_key === FT))))
    await new Promise((r) => setTimeout(r, 300))
    eq('★ FT v39 — DB 가 받았다 (실패 스트릭 0)', mirror.mirrorStatus().failStreak, 0)
    await mirror.stopMirror({ mode: 'paper', running: false })
  }
}

// ── ★★ 후보 CN-4 G-CN11 — 하락장 매핑 컬럼은 원격 v32 이상에서만 · v31 에서도 settings PATCH 가 받아진다
//    스텁이 0032 컬럼(text[] · 제약 0)과 0032 미만의 컬럼 부재(PGRST204)를 흉내낸다(`Z-8` 교훈 — DB 가 payload 를 받는지).
{
  const DT = 'downtrend-rs-breakout'
  const patches = (from) => seen.slice(from).filter((q) => q.method === 'PATCH' && q.url.startsWith('/rest/v1/settings'))
  const failedLog = (from) => seen.slice(from).some((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/daemon_logs') && /settings push 실패/.test(q.body))
  ok('CN-4 전제: 스텁 프로젝트가 0032 이상이다', LATEST >= map.DOWNTREND_MAPPING_SCHEMA_VERSION, `v${LATEST}`)
  eq('CN-4 DOWNTREND_MAPPING_SCHEMA_VERSION 은 32', map.DOWNTREND_MAPPING_SCHEMA_VERSION, 32)
  // ⓐ v32 — [key] 가 그대로(순서 보존) PATCH 본문에 실리고 DB 가 받는다.
  {
    const from = seen.length
    await mirror.initMirror({ dryRun: true, mode: 'paper', log: () => {} })
    mirror.markSettings({ ...SEED_SETTINGS, downtrend_strategy_keys: [DT] }, SEED_STRATEGIES)
    ok('CN-4 v32 PATCH 가 나간다', await waitFor(() => patches(from).length > 0))
    eq('★★ CN-4 v32 PATCH 본문에 하락장 매핑이 그대로 실린다', JSON.parse(patches(from)[0].body).downtrend_strategy_keys, [DT])
    await new Promise((r) => setTimeout(r, 1200))
    ok('★★ CN-4 v32 스텁 제약 통과 — settings push 실패 로그 0건', !failedLog(from))
    await mirror.stopMirror({ mode: 'paper', running: false })
  }
  // ⓑ 0032 적용 실패 → v31 에서 활성 — 컬럼을 아예 보내지 않는다(실으면 PGRST204 로 drain 맨 앞이 막힌다).
  execSqlFailFrom = 32
  try {
    const from = seen.length
    await mirror.initMirror({ dryRun: true, mode: 'paper', log: () => {} })
    eq('CN-4 전제: 0032 실패 → 스텁 DB 가 v31 에서 멈췄다', stubDbVersion, 31)
    const row31 = map.settingsRow({ ...SEED_SETTINGS, downtrend_strategy_keys: [DT] }, 31, SEED_STRATEGIES)
    ok('★★ CN-4 settingsRow(v31) 에 하락장 매핑 키가 없다', !('downtrend_strategy_keys' in row31))
    eq('★★ CN-4 v31 행 투영을 v31 DB 가 받는다 (pushSettings true)', await mirror.pushSettings(cfg, row31, 31), true)
    eq('★ CN-4 역검증 — v32 행을 v31 DB 에 실으면 스텁이 거부한다 (pushSettings false · 스텁 제약이 살아 있다)',
      await mirror.pushSettings(cfg, map.settingsRow({ ...SEED_SETTINGS, downtrend_strategy_keys: [DT] }, 32, SEED_STRATEGIES), 31), false)
    await mirror.stopMirror({ mode: 'paper', running: false })
    ok('CN-4 v31 경로의 settings PATCH 중 성공분에 하락장 매핑이 없다',
      patches(from).slice(0, 1).every((q) => !('downtrend_strategy_keys' in JSON.parse(q.body))))
  } finally {
    execSqlFailFrom = Infinity
  }
  // ⓒ 값 단언 — [] 그대로 · 부재 생략 · 손상 생략+로그 · 순서 보존 · 허용 밖 원소도 그대로(왕복 무손실).
  const logs = []
  const r = (v) => map.settingsRow(v === undefined ? { ...SEED_SETTINGS, downtrend_strategy_keys: undefined } : { ...SEED_SETTINGS, downtrend_strategy_keys: v }, 32, SEED_STRATEGIES, (m) => logs.push(m))
  eq('★ CN-4 [] 그대로', r([]).downtrend_strategy_keys, [])
  eq('★ CN-4 순서 보존 · 필터 없음', r(['b-x', DT]).downtrend_strategy_keys, ['b-x', DT])
  ok('★ CN-4 부재 → 컬럼 없음 (지어내지 않는다)', !('downtrend_strategy_keys' in r(undefined)))
  const before = logs.length
  ok('★ CN-4 손상("x") → 컬럼 없음', !('downtrend_strategy_keys' in r('x')))
  ok('★ CN-4 손상 → 로그 1줄', logs.length === before + 1 && /downtrend_strategy_keys 컬럼 생략/.test(logs.at(-1)))
}

// ── ★★ 후보 BT G-BT1 ⓐ~ⓔ — 실거래 positions 삭제는 이 세션이 가졌던 티커만 ─────────────
// 2026-10-01: 로컬 0건 PC 의 부팅 drain 이 `dry_run=eq.false` 단독 필터로 다른 PC 의 실보유
// 손절선 원천(028050)을 지웠다. **가로챈 DELETE 요청**으로 잰다(필터 함수 반환값만 재면 배선을 못 본다).
{
  const X = '111111'
  const Y = '222222'
  const Z = '999999' // 원격 전용 행(다른 PC 의 포지션) — 이 세션은 한 번도 갖지 않는다
  const P = (t) => ({ ticker: t, qty: 1, avgPrice: 1000, stopLoss: { price: 900 }, takeProfit: [] })
  const posDeletes = (from) => seen.slice(from).filter((q) => q.method === 'DELETE' && q.url.startsWith('/rest/v1/positions'))
  const filterOf = (q) => decodeURIComponent(q.url.slice('/rest/v1/positions?'.length))
  let marker = 0
  /** 표지 슬롯(regime · positions 뒤에 drain)이 나갈 때까지 기다린다 = positions 분기 완주. */
  async function drained(from) {
    const d = `2026-10-${String(++marker).padStart(2, '0')}`
    mirror.markRegime({ asOfDate: d, regime: 'SIDEWAYS', confidence: 0.5 })
    return waitFor(() => seen.slice(from).some((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/regime') && q.body.includes(d)))
  }

  // ⓐ 빈 keep 부팅 — 실거래 세션 · 로컬 0건
  const from = seen.length
  await mirror.initMirror({ dryRun: false, mode: 'paper', log: () => {} })
  mirror.markPositions({ updatedAt: '2026-10-01T00:00:00.000Z', positions: [] })
  ok('G-BT1 ⓐ 전제: drain 이 positions 분기를 지났다', await drained(from))
  eq('★★ G-BT1 ⓐ 실거래 · 로컬 0건 부팅 → positions DELETE 0건 (파티션 단독 필터 = 실거래 전삭제)',
    posDeletes(from).map(filterOf), [])

  // ⓑ 정당 청산 — [X,Y] → drain → [X] → drain → DELETE 정확히 1건 = in.("Y")
  const fromB1 = seen.length
  mirror.markPositions({ updatedAt: '2026-10-01T01:00:00.000Z', positions: [P(X), P(Y)] })
  ok('G-BT1 ⓑ 전제: 첫 drain 이 지났다', await drained(fromB1))
  eq('G-BT1 ⓑ 첫 drain(사라진 티커 없음) → DELETE 0건', posDeletes(fromB1).length, 0)
  const fromB2 = seen.length
  mirror.markPositions({ updatedAt: '2026-10-01T02:00:00.000Z', positions: [P(X)] })
  ok('G-BT1 ⓑ 전제: 둘째 drain 이 지났다', await drained(fromB2))
  eq('★★ G-BT1 ⓑ 이 세션이 가졌다가 사라진 Y 만 지운다 — DELETE 정확히 1건',
    posDeletes(fromB2).map(filterOf), ['dry_run=eq.false&ticker=in.("222222")'])

  // ⓒ 원격 전용 행 Z — 이 세션의 모든 positions DELETE 가 in.( 을 갖고 Z 를 갖지 않는다
  const all = posDeletes(from).map(filterOf)
  ok('★★ G-BT1 ⓒ 원격 전용 행(Z)을 지우는 요청 0건 · 전부 ticker=in.( · not.in 0건',
    all.length > 0 && all.every((f) => f.includes('ticker=in.(') && !f.includes('not.in') && !f.includes(Z)), JSON.stringify(all))

  // ⓔ 실패 재시도 — DELETE 1회 500 → 슬롯 유지 → 다음 drain 이 같은 필터로 재전송 → 성공 후 슬롯 비움
  const fromE = seen.length
  positionsDeleteFail = 1
  mirror.markPositions({ updatedAt: '2026-10-01T03:00:00.000Z', positions: [] })
  ok('G-BT1 ⓔ 재전송이 나간다', await waitFor(() => posDeletes(fromE).length >= 2), `${posDeletes(fromE).length}건`)
  ok('G-BT1 ⓔ 전제: 성공 drain 이 지났다', await drained(fromE))
  // 한 바퀴 더 — 슬롯이 남았다면 이 drain 이 셋째 DELETE 를 낸다.
  ok('G-BT1 ⓔ 전제: 성공 뒤 drain 이 한 번 더 지났다', await drained(seen.length))
  const eF = posDeletes(fromE).map(filterOf)
  eq('★★ G-BT1 ⓔ 500 뒤 같은 필터로 정확히 1회 재전송 · 성공 후 재전송 없음 (슬롯 비움)', eF,
    ['dry_run=eq.false&ticker=in.("111111","222222")', 'dry_run=eq.false&ticker=in.("111111","222222")'])
  eq('G-BT1 ⓔ 복구 — 실패 스트릭 0', mirror.mirrorStatus().failStreak, 0)
  positionsDeleteFail = 0
  await mirror.stopMirror({ mode: 'paper', running: false })

  // ⓓ 드라이런 불변 — 빈 keep → 기존과 같은 파티션 필터
  const fromD = seen.length
  await mirror.initMirror({ dryRun: true, mode: 'paper', log: () => {} })
  mirror.markPositions({ updatedAt: '2026-10-01T04:00:00.000Z', positions: [] })
  ok('G-BT1 ⓓ 전제: drain 이 지났다', await drained(fromD))
  eq('★ G-BT1 ⓓ 드라이런 파티션은 기존 동작(로컬이 진실) — 필터 = dry_run=eq.true', posDeletes(fromD).map(filterOf), ['dry_run=eq.true'])
  await mirror.stopMirror({ mode: 'paper', running: false })
}

// ── ★★ 후보 CD G-CD1~3 — 드레인은 전송 중 들어온 새 값을 지우지 않는다 ─────────────────────
// `mark*()` 는 동기라 drain 의 await 사이에 슬롯을 교체한다. 옛 코드는 응답 뒤 비교 없이 비워 그 새 값을
// 잃었다(G-BT1 ⓔ 간헐 빨강의 본체). 스텁이 응답을 붙든 동안 mark 해 **가로챈 요청**으로 잰다.
{
  const sent = (from, method, table, needle) =>
    seen.slice(from).some((q) => q.method === method && q.url.startsWith(`/rest/v1/${table}`) && !q.url.includes('captured_price') && q.body.includes(needle))
  await mirror.initMirror({ dryRun: true, mode: 'paper', log: () => {} })

  // G-CD1 — 슬롯 R1 (regime · positions · dailyRisk)
  const P = (t) => ({ updatedAt: '2026-12-01T00:00:00.000Z', positions: [{ ticker: t, qty: 1, avgPrice: 1000, stopLoss: { price: 900 }, takeProfit: [] }] })
  const R = (d) => ({ asOfDate: d, regime: 'SIDEWAYS', confidence: 0.5 })
  const K = (d) => ({ tradeDate: d, baseEquityKRW: 1000000, realizedPnlKRW: 0 })
  for (const [name, table, mark, v1, v2, needle2] of [
    ['regime', 'regime', mirror.markRegime, R('2026-12-01'), R('2026-12-02'), '2026-12-02'],
    ['positions', 'positions', mirror.markPositions, P('810001'), P('810002'), '810002'],
    ['dailyRisk', 'daily_risk', mirror.markDailyRisk, K('2026-12-03'), K('2026-12-04'), '2026-12-04'],
  ]) {
    const from = seen.length
    const h = holdNext((q) => q.method === 'POST' && q.url.startsWith(`/rest/v1/${table}`))
    mark(v1)
    ok(`G-CD1 전제: ${name} upsert 가 전송 중이다`, await waitFor(() => h.hit))
    mark(v2)
    h.release()
    ok(`★★ G-CD1 ${name} — 전송 중 mark 한 새 값이 다음 드레인에 나간다 (보낸 것과 같을 때만 비운다)`,
      await waitFor(() => sent(from, 'POST', table, needle2)))
  }

  // G-CD2 — watchPrices R2
  {
    const from = seen.length
    const h = holdNext((q) => q.method === 'PATCH' && q.url.startsWith('/rest/v1/watchlist') && !q.url.includes('captured_price'))
    mirror.markWatchPrice('820001', 1000)
    ok('G-CD2 전제: 최근가 patch 가 전송 중이다', await waitFor(() => h.hit))
    mirror.markWatchPrice('820001', 1100)
    h.release()
    ok('★★ G-CD2 같은 티커 patch 중 mark 한 새 가격(1100)이 다음 드레인에 patch 된다',
      await waitFor(() => sent(from, 'PATCH', 'watchlist', '"last_price":1100')))
  }

  // G-CD3 — tradesDirty R3
  {
    const file = join(ROOT, 'state', 'trades.jsonl')
    const line = (id) => JSON.stringify({ ts: `${D}T05:00:00.000Z`, ticker: '830001', side: 'buy', qty: 1, price: 1000, market: false, reason: 'ENTRY', orderId: id, orgNo: '91', dryRun: true }) + '\n'
    const append = (id) => writeFileSync(file, rf(file, 'utf8') + line(id), 'utf8')
    const from = seen.length
    const h = holdNext((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/orders') && q.body.includes('CDA'))
    append('CDA')
    mirror.markTrades()
    ok('G-CD3 전제: orders insert 가 전송 중이다', await waitFor(() => h.hit))
    append('CDB')
    mirror.markTrades()
    h.release()
    ok('★★ G-CD3 insert 중 붙은 줄(CDB)이 다음 드레인에 나간다 (판독 전에 플래그를 내린다)',
      await waitFor(() => sent(from, 'POST', 'orders', 'CDB')))

    const fromF = seen.length
    ordersPostFail = 1
    append('CDC')
    mirror.markTrades()
    ok('★★ G-CD3 insert 실패 뒤 플래그가 남아 재시도한다 (CDC orders POST ≥ 2)',
      await waitFor(() => seen.slice(fromF).filter((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/orders') && q.body.includes('CDC')).length >= 2))
    ordersPostFail = 0
  }
  hold = null
  await mirror.stopMirror({ mode: 'paper', running: false })
}

// ── ★★ 후보 BR G-BR6 — 가격만 바뀐 저장은 실거래 파티션에 DELETE 를 내지 않는다 ─────────────
// 보유 패스가 ≤60초마다 `savePositions` → `markPositions` 를 부른다. 티커 집합이 그대로면
// `ownedTickerDeleteFilter([])` = null 이어야 한다(BT) — 실거래 갈래가 `not.in` 으로 되돌아가면
// 가격 저장 1회마다 다른 PC 의 원격 행을 지운다. **가로챈 요청**으로 잰다.
{
  const T = '333333'
  const posDeletes = (from) => seen.slice(from).filter((q) => q.method === 'DELETE' && q.url.startsWith('/rest/v1/positions'))
  const posUpserts = (from) => seen.slice(from).filter((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/positions'))
  let marker = 40
  async function drained(from) {
    const d = `2026-10-${String(++marker).padStart(2, '0')}`
    mirror.markRegime({ asOfDate: d, regime: 'SIDEWAYS', confidence: 0.5 })
    return waitFor(() => seen.slice(from).some((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/regime') && q.body.includes(d)))
  }
  const from = seen.length
  await mirror.initMirror({ dryRun: false, mode: 'paper', log: () => {} })
  for (const [i, price] of [1000, 1010, 1020].entries()) {
    mirror.markPositions({
      updatedAt: `2026-10-08T0${i}:00:00.000Z`,
      positions: [{ ticker: T, qty: 1, avgPrice: 1000, lastPrice: price, lastPriceAt: `2026-10-08T0${i}:00:00.000Z`, stopLoss: { price: 900 }, takeProfit: [] }],
    })
    ok(`G-BR6 전제: ${i + 1}번째 drain 이 지났다`, await drained(seen.length))
  }
  eq('★★ G-BR6 같은 티커 집합 · lastPrice 만 다른 markPositions 3회 → 실거래 positions DELETE 0건', posDeletes(from).length, 0)
  const ups = posUpserts(from)
  const lastRows = (() => { try { return JSON.parse(ups.at(-1)?.body ?? '[]') } catch { return [] } })()
  eq('G-BR6 upsert 3회(가격 저장마다 1회)', ups.length, 3)
  eq('G-BR6 마지막 upsert 행의 last_price = 마지막 값', lastRows.find((r) => r.ticker === T)?.last_price, 1020)
  await mirror.stopMirror({ mode: 'paper', running: false })
}

// ── ★★ 후보 `CB` G-CB1 — 부팅 스키마 확인의 일시 실패는 재시도 · 영구 실패는 현행 비활성 ─────────
// 2026-10-12 mini_pc: PostgREST 장애(타임아웃 → 503 PGRST002) 중 부팅 → 미러가 그 세션 영구 비활성 →
// Supabase 가 복구돼도 종일 push 0. **가로챈 요청**으로 잰다(모든 활성화 시험은 schemaRetryMs 200).
{
  const RETRY = 200
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const boot = (over = {}) => mirror.initMirror({ dryRun: true, mode: 'paper', log: () => {}, schemaRetryMs: RETRY, ...over })
  const posts = (from, table) => seen.slice(from).filter((q) => q.method === 'POST' && q.url.startsWith(`/rest/v1/${table}`))
  const svGets = (from) => seen.slice(from).filter((q) => q.method === 'GET' && q.url.startsWith('/rest/v1/schema_version'))
  /** 늦은 활성 래치를 기다려 소비한다 — 데몬도 래치가 선 뒤에야(= activate 완주 뒤) 재발행한다. */
  async function waitLate() {
    let first = false
    await waitFor(() => (first = mirror.consumeLateMirrorActivation()))
    return first
  }
  let marker = 60
  async function drained(from) {
    const d = `2026-11-${String(++marker - 60).padStart(2, '0')}`
    mirror.markRegime({ asOfDate: d, regime: 'SIDEWAYS', confidence: 0.5 })
    return waitFor(() => seen.slice(from).some((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/regime') && q.body.includes(d)))
  }

  // ⓐ·ⓑ PGRST002 로 부팅 → 재시도 중 mark → 복구 → 늦은 활성
  {
    mode = 'pgrst002'
    const from = seen.length
    const bootAt = Date.now()
    const r = await boot()
    ok('★★ G-CB1 ⓐ 503 PGRST002 부팅 → {enabled:false, retrying:true}', r.enabled === false && r.retrying === true, JSON.stringify(r))
    eq('G-CB1 ⓐ 재시도 중 mirrorStatus().enabled = false', mirror.mirrorStatus().enabled, false)
    const T0 = '2026-10-12T00:10:00.000Z'
    mirror.markHeartbeat({ tickAt: T0, hostId: 'H', isTradingDay: true })
    mirror.markLog('warn', 'daemon', '공백 중 경보')
    mirror.markTrades()
    mirror.markPositions({ updatedAt: T0, positions: [{ ticker: '666666', qty: 1, avgPrice: 1000, stopLoss: { price: 900 }, takeProfit: [] }] })
    await sleep(3 * RETRY)
    ok('G-CB1 ⓐ 전제: 재시도가 돌았다 (schema_version GET ≥ 2)', svGets(from).length >= 2, `${svGets(from).length}건`)
    eq('★★ G-CB1 ⓐ 실패 중 POST daemon_heartbeat·positions 0건', [posts(from, 'daemon_heartbeat').length, posts(from, 'positions').length], [0, 0])
    const switchAt = Date.now()
    mode = 'ok'
    ok('G-CB1 ⓑ 복구 후 활성', await waitFor(() => mirror.mirrorStatus().enabled))
    ok('★★ G-CB1 ⓑ consumeLateMirrorActivation 첫 호출 true', await waitLate())
    eq('★ G-CB1 ⓑ 둘째 호출 false (늦은 활성 1회당 1번)', mirror.consumeLateMirrorActivation(), false)
    ok('G-CB1 ⓑ 하트비트가 나간다', await waitFor(() => posts(from, 'daemon_heartbeat').length > 0))
    const hb = JSON.parse(posts(from, 'daemon_heartbeat')[0].body)[0]
    eq('★★ G-CB1 ⓑ 첫 하트비트 last_seen_at = 재시도 중 심은 tickAt (드레인 시각 아님)', hb.last_seen_at, T0)
    eq('G-CB1 ⓑ host_id = 재시도 중 심은 값', hb.host_id, 'H')
    eq('G-CB1 ⓑ running true', hb.running, true)
    const st = Date.parse(hb.started_at)
    ok('★★ G-CB1 ⓑ started_at = initMirror 호출 시각 (활성 시각보다 ≥200ms 이름)',
      Math.abs(st - bootAt) < 1000 && st <= switchAt - RETRY, `started=${hb.started_at} boot=${new Date(bootAt).toISOString()} switch=${new Date(switchAt).toISOString()}`)
    const logsHave = (t) => posts(from, 'daemon_logs').some((q) => q.body.includes(t))
    ok('★ G-CB1 ⓑ 공백 중 markLog 가 올라간다', await waitFor(() => logsHave('공백 중 경보')))
    ok('★ G-CB1 ⓑ "미러 지연 활성" 1건이 daemon_logs 로 간다 ([mirror] 로그는 원격에 안 간다)', await waitFor(() => logsHave('미러 지연 활성')))
    ok('G-CB1 ⓑ 활성 시 서버 시각이 잡혔다 (R10 원천)', Number.isFinite(mirror.mirrorStatus().activatedServerMs) && Number.isFinite(mirror.mirrorStatus().activatedPerfMs))
    await mirror.stopMirror({ mode: 'paper', running: false })
  }

  // ⓒ 타임아웃(무응답)도 일시다
  {
    const prevTimeout = process.env.MIRROR_TIMEOUT_MS
    process.env.MIRROR_TIMEOUT_MS = '1000'
    mode = 'hang'
    const r = await boot()
    ok('★★ G-CB1 ⓒ 타임아웃 부팅 → retrying (status null = 일시)', r.enabled === false && r.retrying === true, JSON.stringify(r))
    mode = 'ok'
    ok('G-CB1 ⓒ 복구 후 활성', await waitFor(() => mirror.mirrorStatus().enabled))
    ok('G-CB1 ⓒ 늦은 활성 래치 1회', (await waitLate()) && mirror.consumeLateMirrorActivation() === false)
    await mirror.stopMirror({ mode: 'paper', running: false })
    if (prevTimeout === undefined) delete process.env.MIRROR_TIMEOUT_MS
    else process.env.MIRROR_TIMEOUT_MS = prevTimeout
  }

  // ⓓ·ⓔ 영구 실패 — 반환 모양 무변경 · 재시도 0
  for (const [label, m] of [['ⓓ 부트스트랩 미적용(404 PGRST205)', 'missing'], ['ⓔ 인증 실패(401)', 'unauth']]) {
    mode = m
    const r = await boot()
    const from = seen.length
    await sleep(3 * RETRY)
    mode = 'ok'
    if (m === 'missing') eq(`★★ G-CB1 ${label} → 현행 반환 그대로 (retrying 키 없음)`, r, { enabled: false, reason: '부트스트랩 미적용' })
    else ok(`★★ G-CB1 ${label} → 영구 · retrying 키 없음`, r.enabled === false && !('retrying' in r) && /401/.test(r.reason ?? ''), JSON.stringify(r))
    eq(`★★ G-CB1 ${label} → 3×간격 뒤 추가 요청 0건`, seen.length - from, 0)
    await mirror.stopMirror({ mode: 'paper', running: false })
  }

  // ⓕ 일시 2회 뒤 영구 → 확정 · 이후 요청 0 · 로그 버퍼 중단
  {
    mode = 'fail'
    const lines = []
    const from = seen.length
    await boot({ log: (x) => lines.push(x) })
    await waitFor(() => svGets(from).length >= 3)
    mode = 'missing'
    ok('G-CB1 ⓕ 영구로 확정된다 (현행 실패 로그)', await waitFor(() => lines.some((x) => x.includes('스키마 준비 실패 — 미러 비활성'))), lines.join(' | '))
    mode = 'ok'
    const after = seen.length
    mirror.markLog('error', 'daemon', 'ⓕ 영구 확정 후 경보')
    mirror.markHeartbeat({ tickAt: '2026-10-12T01:00:00.000Z' })
    await sleep(3 * RETRY)
    eq('★★ G-CB1 ⓕ 영구 확정 후 요청 0건', seen.length - after, 0)
    eq('G-CB1 ⓕ 영구 확정 후 비활성', mirror.mirrorStatus().enabled, false)
    // 버퍼에 남았다면 다음 활성의 첫 드레인이 그것을 올린다 — 그것으로 "쌓이지 않았다" 를 잰다.
    const from2 = seen.length
    await boot()
    mirror.markLog('warn', 'daemon', 'ⓕ 표지')
    ok('G-CB1 ⓕ 전제: 다음 세션 로그 드레인이 돌았다', await waitFor(() => posts(from2, 'daemon_logs').some((q) => q.body.includes('ⓕ 표지'))))
    ok('★ G-CB1 ⓕ 영구 확정 후 markLog 는 쌓이지 않는다', !posts(from2, 'daemon_logs').some((q) => q.body.includes('ⓕ 영구 확정 후 경보')))
    await mirror.stopMirror({ mode: 'paper', running: false })
  }

  // ⓖ 재시도 중 stopMirror → 복구돼도 요청 0 · 활성 0
  {
    mode = 'fail'
    await boot()
    await sleep(RETRY / 2)
    await mirror.stopMirror({ mode: 'paper', running: false })
    const from = seen.length
    mode = 'ok'
    await sleep(3 * RETRY)
    eq('★★ G-CB1 ⓖ 재시도 중 stopMirror → 요청 0건', seen.length - from, 0)
    eq('G-CB1 ⓖ 활성되지 않는다', mirror.mirrorStatus().enabled, false)
    eq('G-CB1 ⓖ 늦은 활성 래치 없음', mirror.consumeLateMirrorActivation(), false)
  }
  // ⓖ-2 시도가 진행 중일 때 stopMirror — 그 시도가 성공해도 활성화·드레인 예약 없이 끝난다 (R3-b)
  {
    mode = 'fail'
    const from0 = seen.length
    await boot()
    mode = 'slowok'
    ok('G-CB1 ⓖ-2 전제: 재시도 GET 이 진행 중이다', await waitFor(() => svGets(from0).length >= 2))
    await mirror.stopMirror({ mode: 'paper', running: false })
    const from = seen.length
    await sleep(300 + 3 * RETRY)
    mode = 'ok'
    // 진행 중인 ensureSchema 는 자기 일(마이그레이션·캐시 대기)을 마친다 — R6-3 이 약속하는 것은 그 뒤
    // **활성화 단계(게이트 판독·감시자·하트비트·로그 드레인)가 하나도 안 나간다** 는 것이다.
    const ensureOwn = (q) => (q.method === 'POST' && q.url.startsWith('/rest/v1/rpc/exec_sql')) ||
      (q.method === 'GET' && q.url.startsWith('/rest/v1/daemon_heartbeat?select=1&limit=1'))
    eq('★★ G-CB1 ⓖ-2 진행 중 시도가 stop 뒤 성공해도 활성화 요청 0건 (ensureSchema 자기 요청 제외)',
      seen.slice(from).filter((q) => !ensureOwn(q)).map((q) => `${q.method} ${q.url}`), [])
    eq('G-CB1 ⓖ-2 활성되지 않는다', mirror.mirrorStatus().enabled, false)
    eq('G-CB1 ⓖ-2 늦은 활성 래치 없음', mirror.consumeLateMirrorActivation(), false)
  }

  // ⓗ 실패 시도 1회 = GET schema_version 1건 · 그 밖의 경로 0
  {
    mode = 'fail'
    const from = seen.length
    await boot()
    await sleep(2100)
    const n = svGets(from).length
    const expected = 1 + Math.floor(2100 / RETRY)
    ok(`★★ G-CB1 ⓗ 2,100ms 동안 schema_version GET = ${expected}±1`, Math.abs(n - expected) <= 1, `${n}건`)
    eq('★ G-CB1 ⓗ 그 밖의 경로 요청 0건', seen.slice(from).length - n, 0)
    await mirror.stopMirror({ mode: 'paper', running: false })
    mode = 'ok'
  }

  // ⓘ BT 집합 — 공백 중 청산된 Y 는 활성 뒤 지워진다 (정확히 1건)
  {
    const X = '444444'
    const Y = '555555'
    const P = (t) => ({ ticker: t, qty: 1, avgPrice: 1000, stopLoss: { price: 900 }, takeProfit: [] })
    mode = 'fail'
    const from = seen.length
    await boot({ dryRun: false })
    mirror.markPositions({ updatedAt: '2026-10-12T00:01:00.000Z', positions: [P(X), P(Y)] })
    mirror.markPositions({ updatedAt: '2026-10-12T00:02:00.000Z', positions: [P(X)] })
    mode = 'ok'
    ok('G-CB1 ⓘ 전제: 늦은 활성', await waitLate())
    mirror.markPositions({ updatedAt: '2026-10-12T00:03:00.000Z', positions: [P(X)] })
    ok('G-CB1 ⓘ 전제: drain 이 positions 분기를 지났다', await drained(from))
    const dels = seen.slice(from).filter((q) => q.method === 'DELETE' && q.url.startsWith('/rest/v1/positions'))
      .map((q) => decodeURIComponent(q.url.slice('/rest/v1/positions?'.length)))
    eq('★★ G-CB1 ⓘ 공백 중 청산된 Y 만 지운다 — DELETE 정확히 1건 = ownedTickerDeleteFilter([Y])',
      dels, [decodeURIComponent(map.ownedTickerDeleteFilter([Y]))])
    ok('G-CB1 ⓘ not.in 0건', dels.every((f) => !f.includes('not.in')))
    await mirror.stopMirror({ mode: 'paper', running: false })
  }

  // ⓙ 늦은 활성에서도 R2-7 — 원격 판독(게이트)이 settings·strategies push 보다 먼저
  {
    mode = 'fail'
    const from = seen.length
    await boot()
    await sleep(RETRY)
    mode = 'ok'
    ok('G-CB1 ⓙ 전제: 늦은 활성', await waitLate())
    mirror.markStrategies(SEED_STRATEGIES)
    mirror.markSettings(SEED_SETTINGS, SEED_STRATEGIES)
    const isPush = (q) => (q.method === 'PATCH' && q.url.startsWith('/rest/v1/settings')) ||
      (q.method === 'POST' && (q.url.startsWith('/rest/v1/settings') || q.url.startsWith('/rest/v1/strategies')))
    const isGate = (q) => q.method === 'GET' && /^\/rest\/v1\/(settings|strategies)/.test(q.url)
    ok('★ G-CB1 ⓙ settings·strategies push 가 나간다 (늦은 경로에서 게이트가 열린다)',
      await waitFor(() => seen.slice(from).some((q) => q.method === 'PATCH' && q.url.startsWith('/rest/v1/settings')) &&
        seen.slice(from).some((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/strategies'))))
    const tail = seen.slice(from)
    const lastGate = tail.map(isGate).lastIndexOf(true)
    const firstPush = tail.findIndex(isPush)
    ok('★★ G-CB1 ⓙ 원격 select settings·strategies(게이트)가 push 보다 먼저 (AU-2 R2-7)',
      lastGate >= 0 && firstPush > lastGate && tail.filter(isGate).length === 2, `gate=${lastGate} push=${firstPush}`)
    await mirror.stopMirror({ mode: 'paper', running: false })
  }
  mode = 'ok'
}

// 설정 자체가 없을 때
delete process.env.SUPABASE_URL
delete process.env.SUPABASE_SERVICE_ROLE_KEY
mirror.markLog('error', 'daemon', '🚨 갈 곳 없는 경보')
const off = await mirror.initMirror({ dryRun: false, mode: 'paper', log: () => {} })
eq('★ 미설정이 기본 상태 — 조용히 꺼진다', off, { enabled: false, reason: '미설정' })
// 버퍼는 유한하지만, 미러를 안 쓰기로 확정된 뒤에도 계속 담으면 하루 종일 쓰레기를 안고 간다.
const beforeDisabled = seen.length
mirror.markLog('error', 'daemon', '🚨 비활성 확정 후 경보')
await new Promise((r) => setTimeout(r, 300))
eq('★ 비활성 확정 후에는 로그를 쌓지 않는다', seen.length, beforeDisabled)

// ---------------------------------------------------------------------------
console.log('\n[7] schema.mjs — 마이그레이션 목록')
// ---------------------------------------------------------------------------

const migrations = schema.loadMigrations()
ok('마이그레이션 파일을 찾는다', migrations.length >= 1, `${migrations.length}건`)
eq('첫 마이그레이션은 v1', migrations[0]?.version, 1)

// ── ensureSchema 부분 실패 정책 (S1 리뷰 차단 1)
mode = 'sqlfail-v0'
const bare = await schema.ensureSchema(cfg, { log: () => {} })
eq('★ v0(부트스트랩만)에서의 실패는 미러를 끈다 — 미러가 성립하지 않는 상태다', bare.ok, false)
mode = 'sqlfail'
const partial = await schema.ensureSchema(cfg, { log: () => {} })
eq('★★ v1 이후의 부분 실패는 ok=true — 편의 기능이 본체를 죽이지 않는다', partial.ok, true)
eq('버전은 마지막으로 성공한 값', partial.version, 1)
ok('실패 사유를 반환한다(호출부가 알린다)', /실패/.test(partial.reason ?? ''), partial.reason)
mode = 'ok'
ok('버전 오름차순', migrations.every((m, i) => i === 0 || m.version > migrations[i - 1].version))

// ── 포착가·현재가 (v9 · 후보 T-1c) ────────────────────────────────────────
// 소스 텍스트를 검사한다. flush 는 실 HTTP 라 단위 테스트가 안 되지만, **이 안전장치를
// 지우면 테스트가 울어야 한다** — 포착가가 덮어써지면 "포착 후 성과" 가 통째로 거짓이 된다.
{
  const mirrorSrc = readSrc(new URL('../engine/mirror/index.mjs', import.meta.url), 'utf8')
  // 가드가 map 에 있어도 호출자가 버전을 안 넘기면 v15 DB 에서도 세 필드가 **영원히 안 실린다**
  // (기본값 0). 조용한 기능 소실이라 로그도 안 남는다 — 배선을 정적으로 잠근다.
  ok('★ markPositions 가 state.schemaVersion 을 map 에 넘긴다 (스펙 ②)',
    mirrorSrc.includes('positionRows(positionsData, state.dryRun, state.schemaVersion)'))
  ok('★ markSettings 가 state.schemaVersion 을 map 에 넘긴다 (스펙 ②)',
    mirrorSrc.includes('settingsRow(settings, state.schemaVersion, strategies, mlog)'))
  const daemonSrc = readSrc(new URL('../engine/daemon.mjs', import.meta.url), 'utf8')
  const v9 = schema.loadMigrations().find((m) => m.version === 9)

  ok('v9 마이그레이션이 있다', v9 != null)
  ok(
    'v9 가 watchlist 에 포착가·현재가 3컬럼을 추가한다',
    v9 != null &&
      ['captured_price', 'last_price', 'last_price_at'].every((c) =>
        v9.sql.includes('add column if not exists ' + c),
      ),
  )
  ok(
    '★ 포착가는 비어 있을 때만 채운다 (captured_price=is.null 필터)',
    mirrorSrc.includes('captured_price=is.null'),
    '이 필터가 사라지면 매 폴링이 포착가를 덮어써 성과가 거짓이 된다',
  )
  ok('★ 등락률은 저장하지 않는다 (두 가격에서 파생)', !/change_pct|pnl_pct/.test(v9?.sql ?? ''))

  // 순서가 규약이다 — markWatchPrice 가 앞으로 가면 동시호가의 전일 종가가 포착가로 굳는다.
  const iSane = daemonSrc.indexOf('priceIsSane(q.price')
  const iMark = daemonSrc.indexOf('markWatchPrice(c.ticker')
  ok('★ 데몬은 priceIsSane 을 통과한 가격만 넘긴다', iSane > 0 && iMark > iSane, `sane=${iSane} mark=${iMark}`)

  // ★ 불변식 1 의 진짜 근거. upsert(merge-duplicates)는 payload 에 있는 컬럼만 SET 하므로,
  //   세 필드가 payload 에 **없어야** 계획 push 마다 포착가가 null 로 덮이지 않는다.
  //   여기에 매핑을 추가하는 순간 "포착 후 성과" 가 통째로 거짓이 된다.
  const wlRow = map.watchlistRows(PLAN, false)[0]
  ok(
    '★ watchlistRows 는 가격 3필드를 매핑하지 않는다 (계획 push 가 포착가를 덮으면 안 된다)',
    !('captured_price' in wlRow) && !('last_price' in wlRow) && !('last_price_at' in wlRow),
    Object.keys(wlRow).filter((k) => k.includes('price')).join(','),
  )

  // 표시용 PATCH 가 자금 데이터를 볼모로 잡지 않게 — 드레인 맨 뒤 + 스키마 가드
  ok(
    '★ 가격 PATCH 에 스키마 가드가 있다 (v9 미적용 DB 에서 드레인을 막지 않는다)',
    mirrorSrc.includes('state.schemaVersion >= 9 && state.slots.watchPrices'),
  )
  ok(
    '★ 포착가 시도 표시는 PATCH 성공 뒤에 한다 (실패 시 재시도가 살아 있어야 한다)',
    mirrorSrc.indexOf('state.capturedTried.add(ticker)') >
      mirrorSrc.indexOf("`${key}&captured_price=is.null`"),
  )
}
ok('★ 각 마이그레이션은 자기 버전을 기록한다 (DDL과 함께 커밋/롤백)',
  migrations.every((m) => new RegExp(`schema_version[\\s\\S]*values \\(${m.version}\\)`).test(m.sql)))
ok('★ 각 마이그레이션은 PostgREST 캐시를 갱신한다',
  migrations.every((m) => /notify pgrst/i.test(m.sql)))

const { readFileSync } = await import('node:fs')
const bootstrap = readFileSync(new URL('../supabase/0000_bootstrap.sql', import.meta.url), 'utf8')
ok('★★ 부트스트랩이 exec_sql의 PUBLIC 권한을 회수한다 — 빠지면 anon 키로 DB 전권이 열린다',
  /revoke all on function public\.exec_sql\(text\) from public/i.test(bootstrap))
ok('★★ anon·authenticated에서도 회수한다',
  /from anon/i.test(bootstrap) && /from authenticated/i.test(bootstrap))
ok('service_role에만 부여한다', /grant execute on function public\.exec_sql\(text\) to service_role/i.test(bootstrap))

const init0001 = migrations[0].sql
ok('★ 전 테이블 RLS를 켠다', /enable row level security/i.test(init0001))
ok('★ anon 정책은 만들지 않는다', !/to anon/i.test(init0001))
ok('positions PK에 dry_run이 들어간다 — 드라이런이 실거래 미러를 덮어쓰지 못한다',
  /primary key \(ticker, dry_run\)/i.test(init0001))
ok('orders·fills에 client_key UNIQUE가 있다',
  (init0001.match(/client_key\s+text not null unique/gi) ?? []).length === 2)
ok('★ 단계 3·4 테이블은 만들지 않는다 (§11-1 미결 — 값을 추측하지 않는다)',
  !/create table if not exists public\.(strategies|settings|daemon_commands)/i.test(init0001))

// ── v6: strategies · settings (docs/WORK-2026-08-17-stage-4-strategies.md §④ S1)
//
// selftest 자식 프로세스(절 [9])가 실계정 상대의 스키마·시딩·FK·CHECK 를 실증한다. 여기서는
// **파일에 무엇이 들어 있는지**를 오프라인 SQL 파싱으로 잡는다 — 값이 §③-1 표에서 벗어나면
// 로컬 SSOT 와 미러가 갈라진다.
const m0006 = migrations.find((m) => m.version === 6)?.sql ?? ''
ok('v6 마이그레이션이 로더에 인식된다', m0006.length > 0, `${m0006.length}자`)
ok('★★ strategies 에 CHECK 제약 2개가 있다 (E-3: DOWNTREND 차단 + 최소 1국면)',
  /constraint no_downtrend_strategy[\s\S]*'DOWNTREND'\s*<>\s*all\(allowed_regimes\)/i.test(m0006) &&
    /constraint at_least_one_regime[\s\S]*array_length\(allowed_regimes,\s*1\)\s*>=\s*1/i.test(m0006))
ok('★ settings.id 는 단일 행 (id = 1) 강제',
  /id\s+int\s+primary key\s+check\s*\(id\s*=\s*1\)/i.test(m0006))
ok('★ settings 매핑 컬럼 3개 (UPTREND · SIDEWAYS · CORRECTION · DOWNTREND 없음 — C-3)',
  /uptrend_strategy_key\s+text[\s\S]*sideways_strategy_key\s+text[\s\S]*correction_strategy_key\s+text/i.test(m0006) &&
    !/downtrend_strategy_key/i.test(m0006))
ok('★ positions.strategy_key 컬럼 추가 (S2 에서 활용)',
  /alter table public\.positions[\s\S]*add column if not exists strategy_key text/i.test(m0006))
ok('★ daemon_heartbeat.active_strategy_key 컬럼 추가',
  /alter table public\.daemon_heartbeat[\s\S]*add column if not exists active_strategy_key text/i.test(m0006))
// ⚠️ v6 가 시딩한 예전 기본 전략 3종의 **값 단언은 ⑤ S6 이 걷어냈다** — 그 3행은 `0018` 3절이
// 삭제하므로 값이 소비되지 않는다. 살아 있는 시딩 계약(⑤ 8행 값·전환 순서·기본 배열)은
// `scripts/test-gate.mjs` 의 `G-D22`·`G-D42`·`G-D43` 이 소유한다.
ok('★ 시딩은 on conflict do nothing (재실행 안전)',
  (m0006.match(/on conflict[^;]*do nothing/gi) ?? []).length >= 2)
ok('★ authenticated 는 SELECT 만 · INSERT/UPDATE/DELETE 정책 없음 (G-2)',
  /policy strategies_read[\s\S]*for select to authenticated/i.test(m0006) &&
    /policy settings_read[\s\S]*for select to authenticated/i.test(m0006) &&
    !/for (insert|update|delete) to authenticated/i.test(m0006))
// §④ S2 리뷰 차단 — FK 는 NOT VALID 로 부여돼야 한다. 즉시 검증하면 기존 무효 행(사람이 읽는
// strategyTag 가 push 돼 있는 프로젝트) 에서 v6 가 통째로 롤백된다. 코드 분리와 함께 SQL 문구도
// 회귀 감지 대상이다 — 누가 나중에 `not valid` 를 지우면 시스템이 조용히 무한 재기동한다.
ok('★★ positions_strategy_key_fk 는 NOT VALID 로 부여 (기존 행 검증 스킵 · 신규는 강제)',
  /add constraint positions_strategy_key_fk[\s\S]*not valid/i.test(m0006))

// ── v7: 클라우드 감시자 (docs/WORK-2026-08-17-stage-5-failure-defense.md §④ S2)
//
// 감시자는 실계정에서만 진짜로 돈다(pg_cron·pg_net·Vault). 여기서 잡는 것은 **파일이 무엇을
// 약속하는가** — 임계값·상태 기계·권한·확장 부재 내성이다. 돈이 아니라 "손절이 멈춘 걸 아무도
// 모르는 상태"가 걸려 있어서, 조용히 무력화되는 변경을 오프라인에서 먼저 막는다.
const m0007 = migrations.find((m) => m.version === 7)?.sql ?? ''
ok('v7 마이그레이션이 로더에 인식된다', m0007.length > 0, `${m0007.length}자`)
ok('★ 감시자 컬럼 2개를 daemon_heartbeat 에 추가한다',
  /add column if not exists stale_alerted_at/i.test(m0007) &&
    /add column if not exists last_alive_check_at/i.test(m0007))
ok('★★ 임계값 SSOT 는 함수 하나 (N = 300초 · §0 불변식 9)',
  /function public\.watchdog_stale_threshold_sec\(\)[\s\S]*select 300/i.test(m0007))
// 상태 기계의 심장. claim 이 `stale_alerted_at is null` 조건부 UPDATE 가 아니면 동시 실행·
// 재진입에서 이중 경보가 난다(§⑦ atomic:·idem:).
ok('★★ 경보 claim 은 조건부 UPDATE 다 — 이중 발송·매분 발송을 막는 유일한 지점',
  /set stale_alerted_at = now\(\)\s*where id = 1 and stale_alerted_at is null/i.test(m0007))
ok('★★ 복구 시 stale_alerted_at 을 null 로 되돌린다 (다음 사고에 다시 울린다)',
  /set stale_alerted_at = null/i.test(m0007))
// 이 가드가 빠지면 매일 장 마감 5분 뒤 알림이 온다 — 오경보 하나로 채널 전체가 무시된다.
ok('★★ 정상 종료(running=false)는 경보하지 않는다',
  /if v_running is not true/i.test(m0007))
// ★ 리뷰 차단 — 드라이런 데몬은 주문을 내지 않으므로 죽어도 멈출 손절이 없다. 개발 중
// 드라이런 기동·중단이 잦아, 안 걸러내면 "손절 감시가 멈췄다" 오경보가 상시화된다.
ok('★★ 드라이런 데몬은 경보하지 않는다 (실거래와 하트비트 행을 공유한다)',
  /or v_dry_run is true/i.test(m0007) && /returning last_seen_at, running, dry_run/i.test(m0007))
// pg_net 만 꺼진 조합에서 크론을 걸면 매 분 예외→롤백이라 last_alive_check_at 도 안 전진한다.
ok('★ 크론 등록 가드가 pg_cron·pg_net 둘 다 본다',
  /extname = 'pg_cron'\)[\s\S]{0,200}extname = 'pg_net'\) then/i.test(m0007))
ok('★ 확장이 없어도 마이그레이션은 통과한다 (크론 등록은 do 블록 + exception)',
  /do \$mig\$[\s\S]*pg_extension where extname = 'pg_cron'[\s\S]*exception when others[\s\S]*\$mig\$/i.test(m0007))
ok('★ 크론은 1분 주기로 등록된다',
  /cron\.schedule\('daemon-alive-check', '\* \* \* \* \*'/i.test(m0007))
// 감시 함수는 알림을 발송시킨다 — RPC 로 열리면 아무나 사용자에게 알림을 쏠 수 있다.
ok('★★ check_daemon_alive 는 어느 롤에도 EXECUTE 를 주지 않는다',
  /revoke all on function public\.check_daemon_alive\(\) from service_role/i.test(m0007) &&
    !/grant execute on function public\.check_daemon_alive/i.test(m0007))
ok('★★ Vault 통로는 허용 목록으로 좁혀져 있다 (임의 시크릿 덤프 차단)',
  /p_name not in \('WATCHDOG_FUNCTION_URL', 'WATCHDOG_INVOKE_KEY', 'KAKAO_ACCESS_TOKEN'\)/i.test(m0007))
ok('★★ watchdog_secret 은 service_role 에도 노출하지 않는다 (내부 호출 전용)',
  /revoke all on function public\.watchdog_secret\(text\) from service_role/i.test(m0007) &&
    !/grant execute on function public\.watchdog_secret\(text\)/i.test(m0007))
// selftest 출력은 사람이 읽고 스크린샷도 찍는다. 상태 조회가 복호화 뷰를 건드리면 값이
// 실려 나갈 경로가 생긴다 — 이름만 읽는지 **함수 본문 범위로 잘라서** 확인한다.
const statusBody = m0007.slice(m0007.indexOf('function public.watchdog_status'))
ok('★ 상태 조회는 시크릿 **이름만** 준다 — 복호화 뷰를 읽지 않는다',
  /'secret_names'[\s\S]*from vault\.secrets/i.test(statusBody) &&
    !/decrypted_secret/i.test(statusBody), statusBody.slice(0, 80))
ok('★ 상태 조회·설정 통로는 service_role 전용',
  /grant execute on function public\.watchdog_status\(\) to service_role/i.test(m0007) &&
    /revoke all on function public\.watchdog_status\(\) from anon/i.test(m0007) &&
    /grant execute on function public\.watchdog_set_secret\(text, text\) to service_role/i.test(m0007))

// ── heartbeatRow 가 감시자 컬럼을 건드리지 않는지 (§⑦ bug: 축 · 0007 §1 주석)
//
// **이 회귀가 없으면 무력화가 조용히 일어난다.** payload 에 컬럼이 섞이면 데몬 upsert 가 매
// 30초 stale_alerted_at 을 지우고, 그때부터 데몬이 죽은 동안 알림이 매 분 나간다. 스키마도
// 화면도 정상으로 보이므로 사람이 알아챌 지점이 여기밖에 없다.
const hbRow = map.heartbeatRow({
  daemonVersion: 'test', schemaVersion: 7, mode: 'paper', dryRun: false,
  running: true, startedAt: null, pid: 1, activeStrategyKey: 'turtle-20d-breakout',
})
ok('★★ heartbeatRow payload 에 감시자 컬럼이 없다 — 있으면 상태 기계가 매 30초 리셋된다',
  !('stale_alerted_at' in hbRow) && !('last_alive_check_at' in hbRow),
  Object.keys(hbRow).join(','))
eq('heartbeatRow 는 여전히 running 을 싣는다 (감시자의 정상 종료 판정 근거)', hbRow.running, true)

// ── watchdog.mjs — URL 파생·활성 판정 (순수 함수)
const watchdog = await import('../engine/mirror/watchdog.mjs')
eq('★ Edge Function URL 은 SUPABASE_URL 에서 파생한다',
  watchdog.functionUrl('https://abc.supabase.co/'),
  'https://abc.supabase.co/functions/v1/notify-daemon-stale')
eq('URL 이 없으면 null (지어내지 않는다)', watchdog.functionUrl(''), null)
eq('★ 짧은 키는 감시자 활성으로 보지 않는다', watchdog.invokeKey({ WATCHDOG_INVOKE_KEY: 'short' }), null)
eq('16자 이상이면 활성', watchdog.invokeKey({ WATCHDOG_INVOKE_KEY: 'k'.repeat(16) }), 'k'.repeat(16))
eq('미설정이면 null — 감시자 미사용이 기본이다', watchdog.invokeKey({}), null)
// ⚠️ 옛 `pushKakaoAccessToken` 단언은 **후보 AK TG2 가 지웠다** — 갱신 훅 자체가 없어졌다
//    (봇 토큰은 만료가 없다). 그 자리의 성질(*"자격이 덜 갖춰지면 rpc 를 한 건도 내지 않는다"*)은
//    이제 `configureWatchdog` 이 소유하고 `test-gate.mjs` 의 `G-TG7` 이 fetch 카운터로 잰다.
// ★ 리뷰 차단 — "안 쓴다"와 "잘못 넣었다"가 같은 값으로 접히면, 짧은 키를 넣은 사용자에게
// 경고가 한 줄도 안 뜨고 사고 때 알림이 안 온다(호출부들이 '미설정'을 정상으로 흘린다).
eq('★★ 짧은 키는 미설정이 아니라 too-short 로 구분된다',
  watchdog.invokeKeyState({ WATCHDOG_INVOKE_KEY: 'short' }), 'too-short')
eq('미설정은 unset', watchdog.invokeKeyState({}), 'unset')
eq('정상 키는 ok', watchdog.invokeKeyState({ WATCHDOG_INVOKE_KEY: 'k'.repeat(16) }), 'ok')

// ===========================================================================
// v8: 감시자 "미기동 경보" (docs/WORK-2026-08-18-watchdog-not-started.md §⑤)
//
// v8 은 SQL 함수 안에서 조건을 평가하므로 실계정에서만 진짜로 돈다. 여기서 잡는 것은
// **파일이 무엇을 약속하는가** + **JS 층이 필요한 값을 실어 주는가** — 하이브리드 요일 판정,
// 상태 기계 공유, 하트비트 payload 화이트리스트 확장이다. 회귀 축은 spec §⑤ 표.
// ===========================================================================

// ── 축 1: heartbeatRow 화이트리스트 확장 (is_trading_day IN · 감시자 컬럼 여전히 OUT)
const hbRowV8True = map.heartbeatRow({
  daemonVersion: 'test', schemaVersion: 8, mode: 'paper', dryRun: false,
  running: true, startedAt: null, pid: 1, activeStrategyKey: 'turtle-20d-breakout',
  isTradingDay: true,
})
eq('★ v8 — heartbeatRow 에 is_trading_day 가 실린다 (감시자가 공휴일 판정에 쓴다)',
  hbRowV8True.is_trading_day, true)
ok('★★ v8 확장 후에도 감시자 컬럼은 여전히 payload 에서 빠진다 (v7 회귀)',
  !('stale_alerted_at' in hbRowV8True) && !('last_alive_check_at' in hbRowV8True),
  Object.keys(hbRowV8True).join(','))

// ── tickAt → last_seen_at (2026-08-25 · 하트비트가 tick 생존을 말한다)
//
// ★ 예전에는 heartbeatRow 가 `new Date()` 를 찍었다. 드레인은 독립 setTimeout 이고
//   slots.heartbeat 은 push 후에도 안 지워지므로, tick 이 hang 이어도 30초마다 새
//   타임스탬프가 올라가 **웹과 감시자(v7)가 "살아 있음" 으로 봤다.** 이 두 케이스가
//   그 회귀를 잡는다.
{
  const base = {
    daemonVersion: 't', schemaVersion: 8, mode: 'paper', dryRun: false,
    running: true, startedAt: null, pid: 1, activeStrategyKey: null, isTradingDay: true,
  }
  const stamped = '2026-08-25T01:23:45.000Z'
  eq('★★ tickAt 이 있으면 그 값이 last_seen_at 이 된다 (드레인 시각이 아니다)',
    map.heartbeatRow({ ...base, tickAt: stamped }).last_seen_at, stamped)

  // 부팅 직후·구버전 호출부 호환. 값이 없으면 종전대로 현재 시각.
  const before = Date.now()
  const fellBack = map.heartbeatRow(base).last_seen_at
  const after = Date.now()
  const ms = Date.parse(fellBack)
  ok('tickAt 이 없으면 현재 시각으로 폴백한다 (호환)',
    Number.isFinite(ms) && ms >= before - 1000 && ms <= after + 1000, fellBack)

  // 빈 문자열·비문자열은 스탬프로 인정하지 않는다 — 잘못된 값이 하트비트를 얼리면
  // 데몬이 살아 있는데 감시자가 오경보를 낸다.
  ok('빈 tickAt 은 폴백한다 (잘못된 값이 하트비트를 얼리지 않는다)',
    Number.isFinite(Date.parse(map.heartbeatRow({ ...base, tickAt: '' }).last_seen_at)))
  ok('숫자 tickAt 도 폴백한다',
    Number.isFinite(Date.parse(map.heartbeatRow({ ...base, tickAt: 12345 }).last_seen_at)))
}

// ── 축 2: isTradingDay 값 전달 (boolean → boolean · undefined/null → null 안전)
eq('isTradingDay:false 도 그대로 실린다 (주말·공휴일 하트비트)',
  map.heartbeatRow({
    daemonVersion: 't', schemaVersion: 8, mode: 'paper', dryRun: false,
    running: true, startedAt: null, pid: 1, activeStrategyKey: null,
    isTradingDay: false,
  }).is_trading_day, false)
// ★ null 처리 (§⑥). undefined 는 boolean 이 아니므로 null 로 접힌다 → SQL `is is true` 가 false.
// 이 방향이 안전한 방향(오경보 방지 우선)이다.
eq('★ isTradingDay 미제공(undefined) → null (감시자는 무경보 방향으로 접는다)',
  map.heartbeatRow({
    daemonVersion: 't', schemaVersion: 8, mode: 'paper', dryRun: false,
    running: true, startedAt: null, pid: 1, activeStrategyKey: null,
  }).is_trading_day, null)
// 실제 데몬 계산값이 그대로 실린다는 것을 붙여 확인 — calendar.mjs 를 함께 검증한다.
const calendar = await import('../engine/calendar.mjs')
// 임의의 평일 정오 (2026-08-18 화요일)
const weekday = new Date('2026-08-18T12:00:00+09:00')
// 임의의 토요일 (2026-08-15 광복절 + 토요일)
const weekend = new Date('2026-08-15T12:00:00+09:00')
eq('★ 데몬 부팅 경로 — 평일이면 true 가 실린다',
  map.heartbeatRow({
    daemonVersion: 't', schemaVersion: 8, mode: 'paper', dryRun: false,
    running: true, startedAt: null, pid: 1, activeStrategyKey: null,
    isTradingDay: calendar.isTradingDay(weekday),
  }).is_trading_day, true)
eq('★ 데몬 부팅 경로 — 토요일이면 false 가 실린다 (주말은 하트비트로도 접힌다 · 이중 방어)',
  map.heartbeatRow({
    daemonVersion: 't', schemaVersion: 8, mode: 'paper', dryRun: false,
    running: true, startedAt: null, pid: 1, activeStrategyKey: null,
    isTradingDay: calendar.isTradingDay(weekend),
  }).is_trading_day, false)

// ── 축 3: 마이그레이션 v8 SQL 문법
const m0008 = migrations.find((m) => m.version === 8)?.sql ?? ''
ok('★ v8 마이그레이션이 로더에 인식된다', m0008.length > 0, `${m0008.length}자`)
ok('★★ v8 은 schema_version 에 8 을 기록한다',
  /insert into public\.schema_version[\s\S]*values \(8\)/i.test(m0008))
ok('★★ v8 은 check_daemon_alive 를 create or replace 로 갈아엎는다 (v7 은 그대로 두면 안 됨)',
  /create or replace function public\.check_daemon_alive\(\)/i.test(m0008))
ok('★ v8 은 is_trading_day 컬럼을 daemon_heartbeat 에 추가한다 (nullable · §⑥)',
  /alter table public\.daemon_heartbeat[\s\S]*add column if not exists is_trading_day boolean/i.test(m0008))
// §⑦ atomic: — 재실행 안전 (create or replace + if not exists 만 쓴다)
ok('★★ v8 은 create/alter 를 멱등 형태로만 쓴다 (재적용 안전)',
  /create or replace function/i.test(m0008) && /add column if not exists/i.test(m0008) &&
    !/create function\s+public/i.test(m0008.replace(/create or replace function/gi, '')))
// §③-1-a — 주말은 SQL 이 직접. 하트비트에 맡기면 alert fatigue 로 진짜 경보가 무시된다.
ok('★★ v8 은 주말을 SQL 이 직접 판정한다 (dow 1~5 · §③-1-a 하이브리드)',
  /extract\(dow from[\s\S]*between 1 and 5/i.test(m0008))
// §⑥ — is_trading_day 판정은 `is is true` 로 null 안전
ok('★ 공휴일 판정은 is_trading_day is true (null 안전 · 무경보 방향으로 접힌다)',
  /v_is_trading_day is true/i.test(m0008))
// §③-2 — 09:15 트리거 (S1 08:50 + 초기화 10분 + 마진 5분)
ok('★ 09:15 트리거 (§③-2 사용자 확정값)',
  />= 915/.test(m0008) && /extract\(hour from/i.test(m0008))
// §③-3 — 실거래 포지션이 있을 때만
ok('★★ 실거래 포지션 존재를 요구한다 (dry_run=false · 잃을 것이 없으면 알리지 않는다)',
  /from public\.positions where dry_run = false/i.test(m0008))
// §⑦ race — v7 이 먼저 · v8 은 v7 관례 게이트를 통과한 경로에서만
ok('★★ v7 stale 경로가 v8 보다 먼저 (§⑦ race · 응답 없음이 더 급한 사고)',
  m0008.indexOf('데몬 응답 없음') < m0008.indexOf('데몬 미기동'),
  `v7=${m0008.indexOf('데몬 응답 없음')} · v8=${m0008.indexOf('데몬 미기동')}`)

// ── 축 4: check_daemon_alive() 전체 시뮬레이션
//
// **재리뷰 차단 3 (`bug:`) 반영.** 이전 헬퍼는 "v7 게이트를 통과한 뒤"를 가정으로 두고
// v8 조건만 판정했다. 스펙 텍스트만 검증하고 SQL 실제 동작은 안 봤다 — 정상 가동(v7 fresh
// return 경로) 에서 v8 이 매일 울리는 버그가 회귀를 통과했다.
//
// 새 헬퍼는 **SQL 의 if/return 순서를 그대로 이행**한다. 인자를 SQL 지역변수와 1:1 매핑해
// 넘긴다: v_running · v_dry_run · v_last_seen · now · is_trading_day · dow · hhmm.
// 반환값은 SQL 이 실제로 무엇을 하는지 그대로: 'v7-alert' · 'v8-alert' · 'reset' · 'noop'.
//
// 값을 지어내지 않는다 — SQL 이 못 하는 판정(포지션 존재·이미 alerted)만 인자로 받는다.
function simulateCheckDaemonAlive({
  vRunning, vDryRun, vLastSeen, now, vAlerted, vIsTradingDay,
  dow, hhmm, staleThresholdSec = 300, notStartedHhmm = 925, hasPositions,
}) {
  // 0007 L180: last_seen 이 null 이면 return
  if (vLastSeen == null) return 'noop'

  // 0007 L188-196: v7 발송 조건 (running=true · not dry_run · stale)
  //   원본: if v_running is true and v_dry_run is not true and now-last_seen > threshold
  const isStale = (now - vLastSeen) / 1000 > staleThresholdSec
  if (vRunning === true && vDryRun !== true && isStale) {
    // claim: alerted 가 이미 있으면 return (한 사이클 1회)
    if (vAlerted != null) return 'noop'
    return 'v7-alert'
  }

  // 0008 L141-174: v8 발송 조건 — **v_running is not true** 가 결함 1 수정으로 추가됨
  //   원본: if v_running is not true and dow between 1 and 5 and is_trading_day is true
  //         and not dry_run and hhmm >= 915 and pos_count > 0
  if (vRunning !== true
      && dow >= 1 && dow <= 5
      && vIsTradingDay === true
      && vDryRun !== true
      && hhmm >= notStartedHhmm // 0026 · 후보 AN — watchdog_not_started_hhmm()
      && hhmm < 1530) { // 0024 · 후보 BV — 장 마감 뒤 정상 종료를 미기동으로 오인하지 않는다
    if (hasPositions) {
      if (vAlerted != null) return 'noop'
      return 'v8-alert'
    }
    // 포지션 0 → fall through to reset check (SQL L173: if 블록 밖으로 나옴)
  }

  // 0008 L179-181: 리셋 경로 — 어느 발송 조건도 못 잡았고 alerted 가 채워져 있으면 리셋
  if (vAlerted != null) return 'reset'
  return 'noop'
}

// 편의: 지금 시각을 stale 여부와 함께 계산
const NOW = new Date('2026-08-18T10:00:00+09:00').getTime()
const FRESH = new Date('2026-08-18T09:59:30+09:00').getTime()   // 30초 전
const STALE = new Date('2026-08-18T09:53:00+09:00').getTime()   // 7분 전
const s = (o) => simulateCheckDaemonAlive({ now: NOW, ...o })

// -- 결함 1 회귀 (running=true fresh 상태에서 v8 이 울리면 안 된다) -----------
// 이 케이스가 회귀에 없어서 결함 1 이 리뷰까지 살아 남았다.
ok('★★★ 결함 1 회귀: 정상 가동(running=true·fresh·평일·거래일·09:15 후·포지션) → v8 발화 금지',
  s({ vRunning: true, vDryRun: false, vLastSeen: FRESH, vAlerted: null,
      vIsTradingDay: true, dow: 2, hhmm: 1000, hasPositions: true }) === 'noop')
ok('★★ 정상 가동 + 이미 alerted 상태(예: 어제 v8 이 잡음) → 리셋 경로로 자연 회복',
  s({ vRunning: true, vDryRun: false, vLastSeen: FRESH, vAlerted: new Date(NOW - 3600e3),
      vIsTradingDay: true, dow: 2, hhmm: 1000, hasPositions: true }) === 'reset')
ok('★★ 정상 가동이지만 dry_run=true 여도 v8 발화 금지 (v7 발송 안 함 + v8 안 함)',
  s({ vRunning: true, vDryRun: true, vLastSeen: FRESH, vAlerted: null,
      vIsTradingDay: true, dow: 2, hhmm: 1000, hasPositions: true }) === 'noop')

// -- v7 경로 (기존 회귀 유지) --------------------------------------------------
ok('★ v7 경로: running=true + stale → v7 발송 (v8 판정 전에 잡힌다)',
  s({ vRunning: true, vDryRun: false, vLastSeen: STALE, vAlerted: null,
      vIsTradingDay: true, dow: 2, hhmm: 1000, hasPositions: true }) === 'v7-alert')
ok('v7 재발송 금지 (이미 alerted)',
  s({ vRunning: true, vDryRun: false, vLastSeen: STALE, vAlerted: new Date(NOW - 60e3),
      vIsTradingDay: true, dow: 2, hhmm: 1000, hasPositions: true }) === 'noop')
ok('v7: dry_run=true 데몬은 stale 이어도 무경보 (§③-4)',
  s({ vRunning: true, vDryRun: true, vLastSeen: STALE, vAlerted: null,
      vIsTradingDay: true, dow: 2, hhmm: 1000, hasPositions: true }) === 'noop')

// -- v8 경로 (running=false 통상 미기동 케이스) --------------------------------
const v8Base = (extra) => s({ vRunning: false, vDryRun: false, vLastSeen: STALE, vAlerted: null,
    vIsTradingDay: true, dow: 2, hhmm: 1000, hasPositions: true, ...extra })
ok('★★ v8: 데몬 정상 종료(running=false)·거래일·09:15 후·포지션 → v8 발송',
  v8Base() === 'v8-alert')
ok('★ 토요일(dow=6) 은 무경보 (§③-1-a SQL 이 직접)',
  v8Base({ dow: 6 }) === 'noop')
ok('★ 일요일(dow=0) 도 무경보',
  v8Base({ dow: 0 }) === 'noop')
ok('★ 공휴일(is_trading_day=false) 은 무경보',
  v8Base({ vIsTradingDay: false }) === 'noop')
ok('★ is_trading_day=null (구 데몬 하트비트) 는 무경보 (§⑥ 무경보 방향)',
  v8Base({ vIsTradingDay: null }) === 'noop')
ok('드라이런 하트비트 → 무경보 (§③-4)',
  v8Base({ vDryRun: true }) === 'noop')
ok('★★ AN: 자동 START 지연 구간(09:15~09:24)은 무경보 — 그 구간의 running=false 는 설계된 상태',
  v8Base({ hhmm: 914 }) === 'noop' && v8Base({ hhmm: 915 }) === 'noop' && v8Base({ hhmm: 920 }) === 'noop' && v8Base({ hhmm: 924 }) === 'noop')
ok('★★ AN: 임계(09:25)부터 v8 발송', v8Base({ hhmm: 925 }) === 'v8-alert')
ok('포지션 0 은 무경보 (§③-3)',
  v8Base({ hasPositions: false }) === 'noop')
ok('★ v8 재발송 금지 (이미 alerted · 한 사이클 1회)',
  v8Base({ vAlerted: new Date(NOW - 60e3) }) === 'noop')
// -- 후보 BV (0024): 15:30 상한 — 15:40 정상 종료 뒤 매 거래일 거짓 경보가 났다(2026-10-06 사용자 관측)
ok('★★ BV: 15:29 미기동은 여전히 v8 발송 (POST_AUCTION 감시 구간)',
  v8Base({ hhmm: 1529 }) === 'v8-alert')
ok('★★★ BV: 15:30 이후 정상 종료(running=false)는 무경보 (장후 거짓 경보 회귀 금지)',
  v8Base({ hhmm: 1530 }) === 'noop' && v8Base({ hhmm: 1541 }) === 'noop' && v8Base({ hhmm: 2359 }) === 'noop')
ok('★★ BV: 장중에 v8 이 claim 했으면 15:30 이후 리셋 경로로 비운다 (다음 거래일에 다시 울린다)',
  v8Base({ hhmm: 1545, vAlerted: new Date(NOW - 3600e3) }) === 'reset')
ok('★★ BV: v7(running=true · stale)은 장후에도 그대로 발송 — 상한은 v8 에만',
  s({ vRunning: true, vDryRun: false, vLastSeen: STALE, vAlerted: null,
      vIsTradingDay: true, dow: 2, hhmm: 1600, hasPositions: true }) === 'v7-alert')

// -- 리셋 경로 도달성 (결함 2 재확인 · 결함 1 수정 후 자연 해소) ---------------
// 시나리오: 어제 v8 이 claim → 오늘 사용자가 데몬 켜 running=true·fresh 로 하트비트가 옴
// → v7 발송 조건 miss(fresh) → v8 발송 조건 miss(running=true) → 리셋 경로 도달
ok('★★ 결함 2 검산: v8 claim 후 데몬 재기동 → 리셋 경로 도달 (다음 사고에 다시 울린다)',
  s({ vRunning: true, vDryRun: false, vLastSeen: FRESH,
      vAlerted: new Date(NOW - 3600e3), vIsTradingDay: true,
      dow: 2, hhmm: 1000, hasPositions: true }) === 'reset')
// 어제 v8 이 claim + 오늘도 사용자가 안 켬 → 같은 사이클 1회 규약 유지 (재발송 없음)
ok('★★ v8 claim 후 다음 사이클도 미기동 → 재발송 없음 (claim 조건 not found)',
  s({ vRunning: false, vDryRun: false, vLastSeen: STALE,
      vAlerted: new Date(NOW - 60e3), vIsTradingDay: true,
      dow: 2, hhmm: 1000, hasPositions: true }) === 'noop')

// -- last_seen null (데몬을 한 번도 안 띄운 프로젝트) --------------------------
ok('last_seen=null (v7 회귀) → 무경보',
  s({ vRunning: null, vDryRun: null, vLastSeen: null, vAlerted: null,
      vIsTradingDay: null, dow: 2, hhmm: 1000, hasPositions: false }) === 'noop')

// ── 축 5: v7·v8 상태 기계 공유 (단일 stale_alerted_at · 한 사이클 1회)
//
// SQL 로 두 사이클을 시뮬레이션할 수는 없으므로 **SQL 조각의 정합성** 을 본다:
//   1) v8 도 v7 과 같은 claim UPDATE 를 쓴다 (조건부 = 이중 발송 방지)
//   2) v8 은 v7 과 같은 stale_alerted_at 컬럼을 잡는다 (컬럼 분리 없음)
//   3) 리셋 경로가 하나다 (양쪽 모두 안 울릴 때 되돌린다)
ok('★★ v8 도 조건부 claim (stale_alerted_at is null) — 이중 발송·매분 발송 방지',
  (m0008.match(/set stale_alerted_at = now\(\)\s*where id = 1 and stale_alerted_at is null/gi) ?? []).length >= 2,
  `${(m0008.match(/where id = 1 and stale_alerted_at is null/gi) ?? []).length}회`)
ok('★ 두 경로가 같은 컬럼(stale_alerted_at)을 잡는다 — 별도 컬럼으로 갈라지지 않는다',
  !/v8_alerted_at|not_started_alerted/i.test(m0008))
// v7 경보·v8 경보 모두 fail-safe 로 시크릿이 없으면 claim 을 되돌린다 (다음 주기에 다시 울린다)
ok('★ 시크릿 미설정 시 claim 을 되돌리는 fail-safe 가 두 경로에 다 있다',
  (m0008.match(/update public\.daemon_heartbeat set stale_alerted_at = null where id = 1/gi) ?? []).length >= 2)

// ── 축 6: 0024(후보 BV) — check_daemon_alive() 의 새 소유자 · 위 시뮬레이션의 15:30 상한이 SQL 에 있다
const m0024 = migrations.find((m) => m.version === 24)?.sql ?? ''
const m0024Code = m0024.split(/\r?\n/).filter((l) => !/^\s*--/.test(l)).join('\n')
ok('★ v24 마이그레이션이 로더에 인식된다 · schema_version 24', m0024.length > 0 && /values \(24\)/.test(m0024Code))
ok('★★★ BV: 0024 코드(주석 제외)에 함수 정의가 정확히 1회 · 백틱 0 · alter table 0 (복사 조각이 맨 SQL 로 섞이면 exec_sql 이 구문 오류로 v23 에 멈춘다 — 리뷰 차단)',
  (m0024Code.match(/create or replace function public\.check_daemon_alive\(\)/gi) ?? []).length === 1 &&
    !m0024Code.includes('`') && !/alter table/i.test(m0024Code))
ok('★★★ BV: 0024 의 v8 조건에 하한 915 와 상한 1530 이 함께 있다 (주석 제외)',
  /v_hhmm >= 915\s*\n\s*and v_hhmm < 1530/.test(m0024Code))
ok('★★ 0024 가 check_daemon_alive 를 create or replace 하고 EXECUTE 를 어느 롤에도 주지 않는다',
  /create or replace function public\.check_daemon_alive\(\)/i.test(m0024Code) &&
    /revoke all on function public\.check_daemon_alive\(\) from service_role/i.test(m0024Code) &&
    !/grant execute/i.test(m0024Code))
ok('★★ 0024 는 v7 이 v8 보다 먼저 · 조건부 claim 2회 · fail-safe 되돌림 2회 (0008 규약 승계)',
  m0024Code.indexOf('데몬 응답 없음') < m0024Code.indexOf('데몬 미기동') &&
    (m0024Code.match(/where id = 1 and stale_alerted_at is null/gi) ?? []).length === 2 &&
    (m0024Code.match(/update public\.daemon_heartbeat set stale_alerted_at = null where id = 1/gi) ?? []).length >= 2)
ok('★★ 0024 뒤 check_daemon_alive 재정의는 0026(후보 AN)·0029(후보 BK-3) 둘뿐이다 (정의가 늘면 소유자 확인)',
  migrations.filter((m) => m.version > 24 && /function public\.check_daemon_alive/i.test(m.sql)).map((m) => m.version).join() === '26,29')

// ── 축 7: 0026(후보 AN) — check_daemon_alive() 의 새 소유자 · v8 하한을 watchdog_not_started_hhmm() 에서 파생
const m0026 = migrations.find((m) => m.version === 26)?.sql ?? ''
const m0026Code = m0026.split(/\r?\n/).filter((l) => !/^\s*--/.test(l)).join('\n')
const fnOf = (code) => code.slice(code.indexOf('create or replace function public.check_daemon_alive()'))
// 0024 → 0026 본문 차이는 변수 1 · 대입 1 · 하한 1 · 문구 2줄 · schema_version 뿐이다 — 그 밖의 줄을 손대면 빨강
const lines = (t) => t.replace(/\s+--.*$/gm, '').split('\n')
const l24 = lines(fnOf(m0024Code))
const l26 = lines(fnOf(m0026Code))
const added = l26.filter((l) => !l24.includes(l))
const removed = l24.filter((l) => !l26.includes(l))
ok('★ v26 마이그레이션이 로더에 인식된다 · schema_version 26', m0026.length > 0 && /values \(26\)/.test(m0026Code))
ok('★★★ AN: 0026 코드(주석 제외)에 함수 정의가 각 1회 · 백틱 0 · alter table 0',
  (m0026Code.match(/create or replace function public\.check_daemon_alive\(\)/gi) ?? []).length === 1 &&
    (m0026Code.match(/create or replace function public\.watchdog_not_started_hhmm\(\)/gi) ?? []).length === 1 &&
    !m0026Code.includes('`') && !/alter table/i.test(m0026Code))
ok('★★★ AN: 0026 의 v8 조건 = 임계 함수 하한 + 1530 상한 (주석 제외)',
  /v_th\s*:=\s*public\.watchdog_not_started_hhmm\(\);/.test(m0026Code) &&
    /v_hhmm >= v_th\s*\n\s*and v_hhmm < 1530/.test(m0026Code))
ok('★★★ AN: 0024 → 0026 본문 변경은 지정된 줄뿐 (v7·claim·리셋·요일·포지션 조건 무접촉)',
  added.length === 6 && removed.length === 4,
  `+${added.length} -${removed.length}\n+ ${added.join('\n+ ')}\n- ${removed.join('\n- ')}`)
ok('★★ 0026 은 EXECUTE 를 어느 롤에도 주지 않는다 · v7 이 v8 보다 먼저',
  /revoke all on function public\.check_daemon_alive\(\) from service_role/i.test(m0026Code) &&
    !/grant execute/i.test(m0026Code) &&
    m0026Code.indexOf('데몬 응답 없음') < m0026Code.indexOf('데몬 미기동'))
ok('★★ 0026 뒤 check_daemon_alive 재정의는 0029(후보 BK-3) 하나뿐이다 (정의가 늘면 소유자 확인)',
  migrations.filter((m) => m.version > 26 && /function public\.check_daemon_alive/i.test(m.sql)).map((m) => m.version).join() === '29')

// ── 축 8: 0029(후보 BK-3) — check_daemon_alive() 의 새 소유자 · 발송 문구 2개만 바꿨다
//
// 비문구 diff 0 의 정의: 주석·schema_version 줄을 뺀 코드에서 두 `'text', format(` ~ `)),` 블록(발송 본문
//   빌더)을 자리표시로 접으면 0026 과 **줄 배열이 바이트 동일**하다. 집합 비교가 아니라 순서까지 잰다 —
//   v7 → v8 평가 순서·claim/되돌리기·임계·상한 중 무엇을 옮기거나 바꿔도 빨강이다.
const m0029 = migrations.find((m) => m.version === 29)?.sql ?? ''
const codeOf = (sql) => sql.replace(/\r\n/g, '\n').split('\n')
  .filter((l) => !/^\s*--/.test(l) && !/insert into public\.schema_version/i.test(l))
  .map((l) => l.replace(/\s+--.*$/, ''))
const foldMsgs = (ls) => {
  const out = []
  const msgs = []
  for (let i = 0; i < ls.length; i++) {
    if (/'text', format\($/.test(ls[i].trim())) {
      const j = ls.findIndex((l, k) => k > i && /\)\),$/.test(l.trim()))
      if (j < 0) return { out: null, msgs }
      msgs.push(ls.slice(i + 1, j + 1).join('\n'))
      out.push('<MSG>')
      i = j
    } else out.push(ls[i])
  }
  return { out, msgs }
}
const f26 = foldMsgs(codeOf(m0026))
const f29 = foldMsgs(codeOf(m0029))
const firstDiff = (a, b) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return `#${i}\n- ${a[i]}\n+ ${b[i]}`
  return ''
}
ok('★ v29 마이그레이션이 로더에 인식된다 · schema_version 29', m0029.length > 0 && /values \(29\) on conflict do nothing/.test(m0029))
ok('★★★ BK-3: 0026 → 0029 비문구 diff 0 (발송 본문 2블록을 접으면 줄 배열 동일 · 순서 포함)',
  !!f26.out && !!f29.out && f26.msgs.length === 2 && f29.msgs.length === 2 && f26.out.join('\n') === f29.out.join('\n'),
  f26.out && f29.out ? firstDiff(f26.out, f29.out) : '블록 경계를 찾지 못했다')
ok('★★★ BK-3: 0029 의 v8 조건 = 임계 함수 하한 + 1530 상한 · 임계 함수 정의 1회 · EXECUTE 0 (0024·0026 승계)',
  /v_th\s*:=\s*public\.watchdog_not_started_hhmm\(\);/.test(m0029) &&
    /v_hhmm >= v_th\s*\n\s*and v_hhmm < 1530/.test(m0029.replace(/\r\n/g, '\n')) &&
    (m0029.match(/create or replace function public\.watchdog_not_started_hhmm\(\)/gi) ?? []).length === 1 &&
    !/grant execute/i.test(m0029))

// 문구 — PG `format()` 의 %N$s 를 그대로 펼쳐 실제 본문을 만들고 형식을 잰다(BK §4.2 · Q2).
//   인자 자리에는 대표값을 넣는다 — 줄 구조만 보는 단언이다(인자 식 자체는 아래 단언이 소스로 잰다).
const fmtOf = (msg) => (msg.match(/^\s*'((?:[^']|'')*)',/) ?? [])[1]?.replace(/''/g, "'") ?? ''
const render = (f, args) => f.replace(/%(\d+)\$s/g, (_, n) => String(args[Number(n) - 1]))
const v7Txt = render(fmtOf(f29.msgs[0] ?? ''), [7, '\n', '10-13 10:05', '모의투자'])
const v8Txt = render(fmtOf(f29.msgs[1] ?? ''), [3, '\n', '09:25', '10-13 09:25', '모의투자'])
const msgShape = (txt, name) => {
  const L = txt.split('\n')
  return [
    [L[0].startsWith(`🚨 데몬 ${name} — `), `1줄이 '🚨 데몬 ${name} — ' 로 시작하지 않는다`],
    [[...L[0]].length <= 30, `1줄 ${[...L[0]].length}자 > 30`],
    [!!L[1]?.includes('손절') && L[1].endsWith('(클라우드 감시자)'), '2줄 = 손절 영향 + 끝 (클라우드 감시자) 아님'],
    [!!L[2]?.startsWith('→ '), '3줄이 → 행동이 아니다'],
    [L[3] === '', '4줄이 빈 줄이 아니다'],
    [/^\d\d-\d\d \d\d:\d\d · 모의투자$/.test(L[4] ?? ''), '꼬리가 MM-DD HH:MM · 모드 가 아니다'],
    [L.length === 5, `줄 수 ${L.length} ≠ 5`],
    [!/\[자동매매\]|https?:|미설정|parse_mode|%s|%\d/.test(txt), '[자동매매]·URL·미설정·parse_mode·미치환 자리 중 하나가 있다'],
  ].filter(([c]) => !c).map(([, why]) => why)
}
const bad7 = msgShape(v7Txt, '응답 없음')
const bad8 = msgShape(v8Txt, '미기동')
ok('★★★ BK-3: v7 문구 형식 (🚨 · 30자 · 영향+(클라우드 감시자) · → · 꼬리)', bad7.length === 0, bad7.join(' · ') + '\n' + v7Txt)
ok('★★★ BK-3: v8 문구 형식 (🚨 · 30자 · 영향+(클라우드 감시자) · → · 꼬리)', bad8.length === 0, bad8.join(' · ') + '\n' + v8Txt)
// 인자 — 최대 자리 번호 = 인자 수(자리 누락·남는 인자 0) · 모드는 하트비트 mode(미지는 추측 대신 '모드 미확인') ·
//   꼬리 시각은 v_now_kst(v8 판정과 같은 KST 벽시계) · v8 임계는 v_th 파생(리터럴 사본 0 · G-AN1).
const argsOf = (msg) => {
  const rest = msg.split('\n').slice(1).join(' ').replace(/\)\),\s*$/, '')
  let depth = 0, n = 1
  for (const ch of rest.replace(/'(?:[^']|'')*'/g, "''")) { if (ch === '(') depth++; else if (ch === ')') depth--; else if (ch === ',' && depth === 0) n++ }
  return n
}
const maxSlot = (msg) => Math.max(...[...fmtOf(msg).matchAll(/%(\d+)\$s/g)].map((m) => Number(m[1])))
const MODE_EXPR = "case (select h.mode from public.daemon_heartbeat h where h.id = 1) when 'live' then '⚠️ 실투자' when 'paper' then '모의투자' else '모드 미확인' end"
ok('★★ BK-3: 자리 수 = 인자 수 (v7 4 · v8 5) · 모드 = 하트비트 mode · 시각 = v_now_kst · v8 임계 = v_th 파생',
  f29.msgs.length === 2 &&
    argsOf(f29.msgs[0]) === 4 && maxSlot(f29.msgs[0]) === 4 &&
    argsOf(f29.msgs[1]) === 5 && maxSlot(f29.msgs[1]) === 5 &&
    f29.msgs.every((m) => m.includes(MODE_EXPR) && m.includes("to_char(v_now_kst, 'MM-DD HH24:MI')")) &&
    f29.msgs[1].includes("to_char(make_time(v_th / 100, v_th % 100, 0), 'HH24:MI')"),
  f29.msgs.map((m) => `args=${argsOf(m)} slots=${maxSlot(m)}`).join(' · '))
ok('★★ BK-3: 0029 에 [자동매매] 0 (주석 포함)', m0029.length > 0 && !m0029.includes('[자동매매]'))
ok('★★ 0029 이후 마이그레이션이 check_daemon_alive 를 다시 정의하지 않는다 (정의가 둘이 되면 소유자 확인)',
  migrations.filter((m) => m.version > 29 && /function public\.check_daemon_alive/i.test(m.sql)).length === 0)

// ---------------------------------------------------------------------------
console.log('\n[8] Realtime publication — DELETE 이벤트 유출 방지 (§10 · S1 리뷰 차단 2)')
//
// Supabase Realtime(postgres_changes)은 **DELETE 이벤트에 RLS를 적용하지 않는다.**
// 데몬이 행을 지우는 테이블을 publication에 넣으면, anon 키 + 프로젝트 URL만 가진 제3자가
// 로그인 없이 "언제 어느 종목이 포지션에서 빠졌는가"를 실시간으로 받는다.
// ---------------------------------------------------------------------------

/** SQL 안의 `array['a', 'b']` 리터럴에서 테이블 이름을 뽑는다. 주석은 걸리지 않는다. */
const tablesInArrays = (sql) =>
  [...sql.matchAll(/array\[([^\]]*)\]/g)].flatMap((m) =>
    [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]),
  )

const m0002 = migrations.find((m) => m.version === 2)?.sql ?? ''
const m0003 = migrations.find((m) => m.version === 3)?.sql ?? ''
const published = tablesInArrays(m0002)
ok('0002는 3종만 등록한다', published.length > 0 && published.every((t) => ['daemon_heartbeat', 'orders', 'fills'].includes(t)),
  published.join(','))
ok('★★ positions·watchlist를 등록하지 않는다 — 청산 시점이 anon으로 샌다',
  !published.includes('positions') && !published.includes('watchlist'))
ok('★ 0003이 이미 등록된 프로젝트에서 둘을 되돌린다 (마이그레이션은 앞으로만 간다)',
  /drop table/i.test(m0003) &&
    ['positions', 'watchlist'].every((t) => tablesInArrays(m0003).includes(t)))
ok('0003도 조건부 — 신규 설치(등록된 적 없음)에서도 던지지 않는다',
  /if exists \(\s*select 1 from pg_publication_tables/i.test(m0003))

// 이 불변식이 진짜 방어선이다: 구독 대상은 데몬이 지우지 않는 테이블이어야 한다.
//
// ★ **이 정적 검사를 "런타임 RPC 조회가 대신하니 중복"이라고 지우지 마라.** 둘은 다른
//   방향을 막는다. selftest 의 실조회는 "publication 에 지우는 테이블이 새로 들어왔나"를
//   본다. 반대로 **이미 구독 중인 orders·fills 에 새 삭제 경로가 생기는** 방향은 조회로
//   못 잡는다 — 그때도 publication 목록은 그대로라 런타임은 정상으로 본다. 그 방향의
//   유일한 방어선이 아래 소스 대조다.
const idxSrc = readFileSync(new URL('../engine/mirror/index.mjs', import.meta.url), 'utf8')
const deletedTables = [...idxSrc.matchAll(/remove\(cfg,\s*'([a-z_]+)'/g)].map((m) => m[1])
ok('데몬이 행을 지우는 테이블을 찾았다(회귀 감지의 전제)', deletedTables.length > 0, deletedTables.join(','))
ok('★★ 구독 대상 테이블은 데몬이 행을 지우지 않는다',
  published.every((t) => !deletedTables.includes(t)),
  `구독=${published.join(',')} / 삭제=${deletedTables.join(',')}`)

// 0004 — 상태 조회 RPC. **anon에 열리면 "anon으로는 아무것도 못 읽는다"가 깨진다.**
const m0004 = migrations.find((m) => m.version === 4)?.sql ?? ''
const FN = 'public\\.realtime_publication_status\\(\\)'
ok('★★ 조회 RPC의 PUBLIC 실행 권한을 회수한다', new RegExp(`revoke all on function ${FN} from public`, 'i').test(m0004))
ok('★★ anon·authenticated에서도 회수한다',
  new RegExp(`revoke all on function ${FN} from anon`, 'i').test(m0004) &&
    new RegExp(`revoke all on function ${FN} from authenticated`, 'i').test(m0004))
ok('service_role에만 부여한다', new RegExp(`grant execute on function ${FN} to service_role`, 'i').test(m0004))
// 주석은 판정에서 뺀다 — 이 파일의 주석은 'DELETE 이벤트'·'security definer' 같은 낱말을
// 설명 목적으로 쓰고 있어서, 원문 그대로 보면 코드가 아니라 설명에 걸린다.
const code0004 = m0004.replace(/--[^\n]*/g, '').replace(/insert into public\.schema_version[^;]*;/i, '')
ok('★ 읽기 전용 — 버전 기록 외에 DML·DDL이 없다',
  !/\b(insert|update|delete|alter|drop|truncate|create\s+table)\b/i.test(code0004), code0004.match(/\b(insert|update|delete|alter|drop|truncate)\b/i)?.[0])
ok('security definer를 쓰지 않는다 (카탈로그는 일반 롤도 읽는다 — 권한 상승 경로를 만들지 않는다)',
  !/security definer/i.test(code0004) && /security invoker/i.test(code0004))
ok('search_path를 고정한다', /set search_path\s*=/i.test(code0004))
ok('★ replica identity도 함께 읽는다 (full이면 DELETE 페이로드에 행 전체가 실린다)',
  /relreplident/i.test(m0004))

// ---------------------------------------------------------------------------
console.log('\n[9] supabase-selftest.mjs — 성공 위장 금지 (재리뷰 차단 1·2)')
//
// 이 스크립트의 유일한 실패 방식은 "확인 못 한 것을 정상으로 적는 것"이다. 실제 프로세스를
// 스텁 프로젝트 상대로 돌려 종료 코드와 출력을 잠근다. (spawnSync는 부모의 이벤트 루프를
// 막아 스텁 서버가 응답하지 못하므로 반드시 비동기 spawn이다.)
// ---------------------------------------------------------------------------

const { spawn } = await import('node:child_process')
const { fileURLToPath } = await import('node:url')
const SELFTEST = fileURLToPath(new URL('./supabase-selftest.mjs', import.meta.url))
selftestVersion = LATEST // 밀린 마이그레이션 없음 → exec_sql을 부르지 않는다

const runSelftest = (stubMode) =>
  new Promise((resolve) => {
    mode = stubMode
    const child = spawn(process.execPath, [SELFTEST], {
      env: {
        ...process.env,
        SUPABASE_URL: `http://127.0.0.1:${port}`,
        SUPABASE_SERVICE_ROLE_KEY: 'SERVICEKEY',
        SUPABASE_ANON_KEY: '', // RLS 절은 건너뛴다 — 여기서 보려는 것은 [4]다
        // 절 [8] 을 관대 모드로 고정한다. 부모 환경에 이 키가 있든 없든 결과가 같아야 한다
        // — 감시자 미사용 설치에서 selftest 가 통과한다는 것이 이 절의 회귀 축이다.
        WATCHDOG_INVOKE_KEY: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    child.stdout.on('data', (c) => (out += c))
    child.stderr.on('data', (c) => (out += c))

    // spawn 자체가 실패하면 Node는 'close'를 내지 않는다 → promise가 영원히 pending 이고
    // 테스트는 실패가 아니라 **행**으로 끝난다(요약도 종료 코드도 없이). 반드시 닫는다.
    let settled = false
    const finish = (code, extra = '') => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      mode = 'ok'
      resolve({ code, out: out + extra })
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      finish(null, '\n[테스트] 30초 안에 끝나지 않아 자식을 종료했다')
    }, 30_000)
    child.on('error', (e) => finish(null, `\n[테스트] spawn 실패: ${e.message}`))
    child.on('close', (code) => finish(code))
  })

const safeRun = await runSelftest('selftest-ok')
eq('정상 프로젝트는 exit 0', safeRun.code, 0)
ok('정상 프로젝트는 ✅로 끝난다', safeRun.out.includes('✅'), safeRun.out)
ok('구독 3종 등록을 확인해 보고한다', /구독 3종 등록 확인/.test(safeRun.out))
ok('positions·watchlist 미등록을 확인해 보고한다', /positions·watchlist 미등록 확인/.test(safeRun.out))
// §④ S2 — 절 [7] 이 v6 스키마·CHECK·FK(settings 두 방향 + positions 신규 강제)를 모두 태우는지 확인.
ok('★ 절 [7] 이 실행돼 v6 실증을 마쳤다', /\[7\] 전략 테이블/.test(safeRun.out))
ok('★ positions FK 신규 강제 케이스가 통과했다',
  /positions FK 신규 강제 확인/.test(safeRun.out), safeRun.out.slice(-500))
// 단계 5 S2 — 절 [8] 이 실행되고, **감시자를 안 쓰는 설치에서 실패로 접지 않는다.**
// 여기가 깨지면 감시자를 안 켠 사용자 전원의 selftest 가 exit 1 이 된다.
ok('★ 절 [8] 이 실행돼 v7 실증을 마쳤다', /\[8\] 클라우드 감시자/.test(safeRun.out))
ok('★★ 감시자 미사용 설치는 안내만 남기고 통과한다',
  /감시자를 쓰지 않는 설치로 봅니다/.test(safeRun.out) && safeRun.code === 0, safeRun.out.slice(-600))
ok('★ 감시자 컬럼 2개를 실조회로 확인한다', /감시자 컬럼 2개 존재/.test(safeRun.out))

// EU ③ 리뷰 차단 — DB 에 남는 코어 행(마이그레이션 없음 · positions FK)은 잔재가 아니다 · S6 잔재는 여전히 잡는다
const coreRowRun = await runSelftest('selftest-corerow')
eq('★★ 원격 core-monthly-factor 행만 남은 프로젝트는 exit 0', coreRowRun.code, 0)
ok('★★ 코어 행을 "삭제됐어야 할 옛 전략" 으로 지목하지 않는다', !/삭제됐어야 할 옛 전략/.test(coreRowRun.out), coreRowRun.out.slice(-600))
const staleRun = await runSelftest('selftest-stale')
eq('★ ⑤ S6 잔재(옛 기본 전략)는 exit 1', staleRun.code, 1)
ok('★ S6 잔재를 지목한다', staleRun.out.includes(`삭제됐어야 할 옛 전략이 남아 있습니다: ${S6_STALE_KEY}`), staleRun.out.slice(-600))

const leakRun = await runSelftest('selftest-leak')
eq('★★ 유출 상태는 exit 1', leakRun.code, 1)
// 문구를 유출 판정에만 걸리게 좁힌다 — 넓게 잡으면 정상 출력의
// "positions·watchlist 미등록 확인"에도 매칭돼 반대 상태를 통과시킨다.
ok('★★ positions 등록을 유출로 지목한다',
  /positions[^\n]*publication 에 등록돼 있습니다/.test(leakRun.out), leakRun.out)
ok('★ replica identity full을 지목한다', /replica identity 가 full/.test(leakRun.out))
ok('★ 목록에 없는 테이블이 구독 중이면 보고한다 (하드코딩 목록의 사각지대)',
  /예상 밖[^\n]*daily_risk/.test(leakRun.out))
ok('유출 상태에서 ✅로 끝나지 않는다', !leakRun.out.includes('✅') && leakRun.out.includes('❌'))

const noRpcRun = await runSelftest('selftest-norpc')
eq('★ RPC 부재는 exit 1 — 확인 못 한 것을 통과로 접지 않는다', noRpcRun.code, 1)
ok('★★ "확인 불가"로 말한다 (성공 위장 금지)', /확인하지 못했습니다/.test(noRpcRun.out), noRpcRun.out)
ok('★★ RPC가 없는데 등록됐다고 단언하지 않는다', !/구독 3종 등록 확인/.test(noRpcRun.out))
ok('스크립트가 예외로 죽지 않는다 (구버전 프로젝트에서도 끝까지 돈다)',
  /\[4\] Realtime publication/.test(noRpcRun.out) && !/Error:/.test(noRpcRun.out))


// ===========================================================================
console.log('\n[10] 캔들 — 수집·매핑·push (후보 T-1d 세션 1)')
// ===========================================================================
//
// 이 절이 지키는 것은 셋이다:
//   1) 캔들에 `dry_run` 축이 없다 (스펙 §2 불변식 6 — 시장 사실이다)
//   2) 이평선을 저장하지 않는다 (불변식 1 — 캔들에서 파생한다)
//   3) 수집이 창을 과거로 밀며 250봉을 실제로 채운다 (불변식 3 이 성립할 전제)

const fc = await import('./fetch-candles.mjs')
const { pushCandles } = await import('../engine/mirror/candles.mjs')

// ---------------------------------------------------------------------------
// 10-1. candleRows — 매핑
// ---------------------------------------------------------------------------

const RAW = [
  { date: '20260819', open: '70000', high: '71000', low: '69500', close: '70500', volume: '1234' },
  { date: '20260818', open: '69000', high: '70000', low: '68800', close: '69800', volume: '0' },
]
const cr = map.candleRows('005930', 'D', RAW)
eq('candleRows 2건', cr.length, 2)
eq('★ 오래된 것부터 정렬한다 (차트는 왼쪽이 과거다)', cr.map((r) => r.date), ['20260818', '20260819'])
eq('숫자 문자열을 수치로 바꾼다', cr[1].close, 70500)
ok('★★ dry_run 컬럼이 없다 — 캔들은 시장 사실이라 파티션 축을 두지 않는다',
  !('dry_run' in cr[0]), JSON.stringify(cr[0]))
ok('★★ 이평선을 저장하지 않는다 (불변식 1 — 캔들에서 파생한다)',
  !Object.keys(cr[0]).some((k) => /^(ma|sma|avg)/i.test(k)), JSON.stringify(Object.keys(cr[0])))
eq('컬럼은 8개 고정', Object.keys(cr[0]).sort(),
  ['close', 'date', 'high', 'low', 'open', 'period', 'ticker', 'volume'])
eq('거래량 0은 0으로 남는다 (거래 없던 날)', cr[0].volume, 0)

const cr2 = map.candleRows('005930', 'D', [
  { date: '20260819', close: '1' },
  { date: '20260819', close: '9' },            // 같은 날짜 재수신 → 마지막이 이긴다
  { date: '2026081', close: '3' },             // 8자리 아님 → 버린다
  { date: '20260817', close: null },           // 종가 없음 → 버린다
  { date: '20260816', close: '', volume: '5' } // 빈 문자열도 종가 없음이다
])
eq('★ 같은 날짜 중복은 하나로 접힌다 (PostgREST 는 한 배치의 PK 중복에 던진다)', cr2.length, 1)
eq('중복은 마지막 값이 남는다', cr2[0].close, 9)
eq('★ 종가 없는 봉은 버린다 — 0으로 메우면 바닥까지 떨어지는 가짜 봉이 생긴다',
  cr2.map((r) => r.date), ['20260819'])
eq('거래량 결손은 null 로 남는다', map.candleRows('X', 'D', [{ date: '20260819', close: '1' }])[0].volume, null)
eq('★ 알 수 없는 주기는 빈 배열 (스키마 CHECK 가 거부할 값을 앞에서 막는다)',
  map.candleRows('005930', 'Y', RAW).length, 0)
eq('티커 없으면 빈 배열', map.candleRows('', 'D', RAW).length, 0)
eq('봉 0개면 빈 배열 (죽지 않는다)', map.candleRows('005930', 'D', []).length, 0)
eq('봉이 null 이어도 죽지 않는다', map.candleRows('005930', 'D', null).length, 0)
eq('스키마 하한은 10', map.CANDLES_MIN_SCHEMA_VERSION, 10)

// ---------------------------------------------------------------------------
// 10-2. candleTargets — 보유 ∪ 포착
// ---------------------------------------------------------------------------

const TGT = fc.candleTargets(
  { positions: [{ ticker: '005930', name: '삼성전자' }, { ticker: '000660', name: 'SK하이닉스' }] },
  { candidates: [{ ticker: '079550', name: 'LIG넥스원' }, { ticker: '005930', name: '중복' }, { ticker: 'BAD' }] },
)
eq('★ 보유 ∪ 포착 — 중복 제거', TGT.map((t) => t.ticker), ['000660', '005930', '079550'])
eq('★ 중복은 보유 쪽 이름이 이긴다', TGT.find((t) => t.ticker === '005930').name, '삼성전자')
eq('6자리가 아닌 티커는 버린다 (KIS 호출 5회를 태우기 전에)',
  TGT.some((t) => t.ticker === 'BAD'), false)
eq('보유만 있어도 된다', fc.candleTargets({ positions: [{ ticker: '005930' }] }, null).length, 1)
eq('둘 다 비면 빈 배열', fc.candleTargets(null, null).length, 0)
eq('컬럼은 ticker·name 둘뿐 (안 쓰는 필드를 만들지 않는다)',
  Object.keys(TGT[0]).sort(), ['name', 'ticker'])

// `--ticker` 경로 — 형식 검사와 중복 제거를 같은 자리에서 한다
eq('★★ CLI 중복 티커를 접는다 — 안 접으면 한 배치에 같은 PK 가 두 번 실려 push 전체가 거부된다',
  fc.cliTargets(['005930', '005930', '000660']).map((t) => t.ticker), ['005930', '000660'])
eq('공백을 다듬는다', fc.cliTargets([' 005930 ']).map((t) => t.ticker), ['005930'])
ok('★ 6자리가 아니면 던진다 (이 값이 파일 경로가 된다 — 경로 조작 차단)', (() => {
  try {
    fc.cliTargets(['../evil'])
    return false
  } catch {
    return true
  }
})())
eq('빈 목록은 빈 배열', fc.cliTargets([]).length, 0)

// ---------------------------------------------------------------------------
// 10-3. fetchSeries — 창을 과거로 밀며 이어 붙인다
// ---------------------------------------------------------------------------
//
// KIS 는 한 창에 100건까지만 준다. 250 일봉을 받으려면 3번 불러야 하고, 창 경계의
// 봉은 양쪽에 걸쳐 중복으로 온다. 여기서 250 을 못 채우면 §2 불변식 3(표시 구간 밖
// 봉으로 이평선을 계산한다)이 **데이터 부족으로 성립하지 못한다**.

/** 2020-01-01 부터 매일 1봉이 있는 가짜 시장. KIS 처럼 최신이 앞이고 100건까지만 준다. */
function fakeKis(counter) {
  return async (ticker, { period, from, to, adjusted }) => {
    counter.calls.push({ ticker, period, from, to, adjusted })
    const out = []
    let d = new Date(Date.UTC(Number(to.slice(0, 4)), Number(to.slice(4, 6)) - 1, Number(to.slice(6, 8))))
    const start = new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(4, 6)) - 1, Number(from.slice(6, 8))))
    while (d >= start && out.length < 100) {
      const s = fc.ymd(d)
      if (s >= '20200101') out.push({ date: s, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 })
      d = new Date(d.getTime() - 86_400_000)
    }
    return out
  }
}

const TODAY = new Date(Date.UTC(2026, 7, 19))
const cD = { calls: [] }
const seriesD = await fc.fetchSeries('005930', 'D', fakeKis(cD), { today: TODAY })
// ⚠️ 봉 수를 리터럴로 적지 마라 — 실운영 공급값(`PERIOD_PLAN.D.want`)을 참조한다.
//    ⑤ S3.1 이 250 → 251 로 올렸을 때(ret250 = period + 1) 이 줄만 낡아 실패했다.
//    호출 수 3 은 리터럴로 남긴다 — 그쪽은 제0원칙(KIS 호출 예산) 축이라 고정이 옳다.
eq(
  `★★ 일봉은 창을 ${fc.PERIOD_PLAN.D.maxCalls}번 나눠 ${fc.PERIOD_PLAN.D.want}봉을 채운다`,
  seriesD.length,
  fc.PERIOD_PLAN.D.want,
)
eq('호출 3회 (§1.2 표 — 종목당 일 3 + 주 1 + 월 1 = 5회)', cD.calls.length, 3)
eq('★ 오래된 것부터 정렬해 반환한다', seriesD[0].date < seriesD[seriesD.length - 1].date, true)
eq('마지막 봉이 오늘이다', seriesD[seriesD.length - 1].date, '20260819')
ok('★ 창이 실제로 과거로 민다 (같은 구간을 다시 부르지 않는다)',
  cD.calls[1].to < cD.calls[0].to && cD.calls[2].to < cD.calls[1].to,
  cD.calls.map((c) => `${c.from}~${c.to}`).join(' / '))
ok('★★ 수정주가로 요청한다 (불변식 4 — 액면분할이 섞이면 이평선이 튄다)',
  cD.calls.every((c) => c.adjusted === true))
ok('날짜가 겹쳐도 중복이 남지 않는다', new Set(seriesD.map((c) => c.date)).size === seriesD.length)

const cW = { calls: [] }
const seriesW = await fc.fetchSeries('005930', 'W', fakeKis(cW), { today: TODAY })
eq('주봉은 한 번에 받는다', cW.calls.length, 1)
eq('주봉 100봉', seriesW.length, 100)
eq('주봉 창은 760일', cW.calls[0].from, '20240720')

const cM = { calls: [] }
eq('월봉도 한 번', (await fc.fetchSeries('005930', 'M', fakeKis(cM), { today: TODAY })).length > 0, true)
eq('월봉 호출 1회', cM.calls.length, 1)

// 빈 응답 — 신규 상장이라 그 구간에 봉이 없다. 더 과거로 가도 나올 게 없다.
const cEmpty = { calls: [] }
const emptySeries = await fc.fetchSeries('005930', 'D', async (t, o) => {
  cEmpty.calls.push(o)
  return []
}, { today: TODAY })
eq('★ 봉 0개여도 죽지 않는다', emptySeries.length, 0)
eq('★ 빈 응답이면 창을 더 밀지 않는다 (헛호출 2회 절약)', cEmpty.calls.length, 1)

const oneSeries = await fc.fetchSeries('005930', 'D', async () => [{ date: '20260819', close: 1 }], { today: TODAY })
eq('★ 봉 1개여도 죽지 않는다', oneSeries.length, 1)

const junkSeries = await fc.fetchSeries('005930', 'D',
  async () => [{ date: null, close: 1 }, { date: '20260819', close: 1 }], { today: TODAY })
eq('날짜 결손 봉은 버린다', junkSeries.map((c) => c.date), ['20260819'])

let threw = false
try {
  await fc.fetchSeries('005930', 'Q', async () => [], { today: TODAY })
} catch {
  threw = true
}
ok('알 수 없는 주기는 던진다 (조용히 빈 배열을 내지 않는다)', threw)

// ---------------------------------------------------------------------------
// 10-4. mergeSeries — 실패가 옛 캔들을 지우지 않는다
// ---------------------------------------------------------------------------

const OLD = [{ date: '20260817', close: 1 }, { date: '20260818', close: 2 }]
const NEW = [{ date: '20260818', close: 22 }, { date: '20260819', close: 3 }]
eq('병합은 날짜 오름차순', fc.mergeSeries(OLD, NEW, 10).map((c) => c.date),
  ['20260817', '20260818', '20260819'])
eq('★ 같은 날짜는 새 값이 이긴다 (수정주가 반영)', fc.mergeSeries(OLD, NEW, 10)[1].close, 22)
eq('★ want 로 자르되 최신을 남긴다', fc.mergeSeries(OLD, NEW, 2).map((c) => c.date),
  ['20260818', '20260819'])
eq('★★ 새 값이 없으면 옛 캔들이 그대로 남는다 — 한 주기 실패가 차트를 비우지 않는다',
  fc.mergeSeries(OLD, [], 10).length, 2)
eq('둘 다 비면 빈 배열', fc.mergeSeries(null, null, 10).length, 0)

// ---------------------------------------------------------------------------
// 10-5. pushCandles — 일회성 push 경로
// ---------------------------------------------------------------------------

eq('빈 배열이면 아무 일도 안 한다', (await pushCandles([])).pushed, 0)

// 미설정 — 미러를 안 쓰는 설치. 실패가 아니라 정상 상태다.
delete process.env.SUPABASE_URL
delete process.env.SUPABASE_SERVICE_ROLE_KEY
const unset = await pushCandles([{ ticker: '005930', period: 'D', date: '20260819', close: 1 }])
eq('★ 미설정은 error 가 아니라 skipped 다', unset.error, undefined)
ok('미설정 사유를 남긴다', /미설정/.test(unset.skipped ?? ''), unset.skipped)

process.env.SUPABASE_URL = `http://127.0.0.1:${port}`
process.env.SUPABASE_SERVICE_ROLE_KEY = 'SERVICEKEY'

// 구스키마(v1) — candles 테이블이 없다. 400 을 맞고 오는 대신 앞에서 접는다.
// exec_sql 이 막힌 프로젝트(hosted 권한 문제)라 ensureSchema 가 v1 에 멈춘다.
mode = 'sqlfail'
const oldSchema = await pushCandles([{ ticker: '005930', period: 'D', date: '20260819', close: 1 }])
eq('★★ 스키마가 v10 미만이면 push 를 시도조차 하지 않는다', oldSchema.pushed, 0)
ok('구스키마 사유를 남긴다', /v10/.test(oldSchema.skipped ?? ''), oldSchema.skipped)

// v10 — 정상 push
mode = 'v10'
const cBase = seen.length
const rows10 = Array.from({ length: 1200 }, (_, i) => ({
  ticker: '005930', period: 'D', date: String(20200101 + i), open: 1, high: 2, low: 1, close: 1, volume: 1,
}))
const pushed = await pushCandles(rows10)
eq('★ 1,200행 전부 올라간다', pushed.pushed, 1200)
eq('push 성공은 error 가 없다', pushed.error, undefined)
const candlePosts = seen.slice(cBase).filter((s) => s.method === 'POST' && s.url.startsWith('/rest/v1/candles'))
eq('★ 500행씩 3번으로 쪼갠다 (한 번에 보내면 700KB POST 가 된다)', candlePosts.length, 3)
ok('★★ on_conflict 는 (ticker,period,date) — 같은 봉을 다시 받아도 덮어쓰면 그만이다',
  candlePosts.every((p) => p.url.includes('on_conflict=ticker%2Cperiod%2Cdate')), candlePosts[0]?.url)
ok('★ merge-duplicates 로 올린다 (재실행 안전)',
  candlePosts.every((p) => /merge-duplicates/.test(p.prefer ?? '')), candlePosts[0]?.prefer)
ok('★★ push 본문에 dry_run 이 없다', !candlePosts.some((p) => /dry_run/.test(p.body)))

// v10 을 **방금 적용한 그 실행** — PostgREST 캐시가 아직 candles 를 모른다.
// 재시도가 없으면 v10 을 받은 바로 그날 저녁 정산만 캔들이 안 올라간다 (S1 리뷰 차단 1).
mode = 'v10'
candleCacheMiss = 2
const afterMigrate = await pushCandles([{ ticker: '005930', period: 'D', date: '20260819', close: 1 }])
eq('★★ 스키마 캐시 지연(404 PGRST205)은 재시도로 넘긴다', afterMigrate.pushed, 1)
eq('그 경우 error 를 남기지 않는다', afterMigrate.error, undefined)
eq('재시도를 다 썼다', candleCacheMiss, 0)

// 실패 — 던지지 않고 error 로 돌려준다. 정산은 이미 끝나 있다.
mode = 'candlefail'
const failed = await pushCandles([{ ticker: '005930', period: 'D', date: '20260819', close: 1 }])
eq('★★ push 실패는 던지지 않는다 — 표시용 데이터가 정산을 볼모로 잡지 않는다', failed.pushed, 0)
ok('실패 사유를 남긴다', /HTTP 500|요청 실패/.test(failed.error ?? ''), failed.error)
mode = 'ok'
delete process.env.SUPABASE_URL
delete process.env.SUPABASE_SERVICE_ROLE_KEY

// ---------------------------------------------------------------------------
// 10-6. 소스 불변식 — 코드가 스펙에서 이탈하면 여기서 잡는다
// ---------------------------------------------------------------------------

const candlesSrc = readSrc(new URL('../engine/mirror/candles.mjs', import.meta.url), 'utf8')
ok('★★ 캔들 push 는 하트비트를 건드리지 않는다 (정산이 "데몬 살아 있음" 을 거짓말하면 단절이 묻힌다)',
  !candlesSrc.includes("from './index.mjs'") && !/markHeartbeat\(|initMirror\(/.test(candlesSrc))
const fcSrc = readSrc(new URL('./fetch-candles.mjs', import.meta.url), 'utf8')
ok('★★ 캔들 파일 경로에 dryrun 접미사가 없다 (파티션 축이 없다)',
  !/dryrun/i.test(fcSrc.replace(/dryRun/g, '')), 'fetch-candles.mjs')
ok('★ KIS 는 동적 import 다 — 회귀 테스트가 이 모듈을 읽는 것만으로 KIS 환경변수를 요구하면 안 된다',
  !/^import .*kis\//m.test(fcSrc))
const settleSrc = readSrc(new URL('./settle-day.mjs', import.meta.url), 'utf8')
ok('★★ 정산은 스냅샷을 저장한 뒤에 캔들을 수집한다 (수집 실패가 하루치 집계를 날리면 안 된다)',
  settleSrc.indexOf('writeJSON(SNAPSHOT_FILE') < settleSrc.indexOf('fetch-candles.mjs'))
ok('★ --no-candles 로 건너뛸 수 있다', /--no-candles/.test(settleSrc))
ok('★★ 데몬이 살아 있으면 수집을 건너뛴다 — KIS 리미터는 프로세스 단위라 겹치면 손절 감시 시세가 밀린다',
  /runningDaemonPid/.test(fcSrc) && /건너뛴다/.test(fcSrc))
ok('★ 손상된 캔들 파일 하나가 나머지 종목을 막지 않는다 (readJSON 은 파싱 실패에 던진다)',
  /function readCandleFile/.test(fcSrc) && /catch/.test(fcSrc.slice(fcSrc.indexOf('function readCandleFile'))))
const quoteSrc = readSrc(new URL('../engine/kis/quote.mjs', import.meta.url), 'utf8')
ok('★★ getCandles 에 타임아웃이 걸려 있다 — 무응답 하나가 정산을 매달면 rollover-lines 가 안 돈다',
  /AbortSignal\.timeout\(CANDLE_TIMEOUT_MS\)/.test(quoteSrc))
ok('★ 캔들 push 는 스키마 캐시 지연에만 재시도한다 (다른 실패를 삼키지 않는다)',
  /isMissingSchema/.test(candlesSrc) && /SCHEMA_CACHE_RETRY/.test(candlesSrc))
const migrationRaw = readSrc(new URL('../supabase/migrations/0010_candles.sql', import.meta.url), 'utf8')
// SQL 주석을 걷어낸다. 헤더가 "dry_run 축이 없다" 를 설명하므로 원문으로 보면 반대로 잡힌다.
const migration = migrationRaw.split(/\r?\n/).filter((l) => !l.trim().startsWith('--')).join('\n')
ok('★★ 0010 은 candles 를 Realtime publication 에 등록하지 않는다 (구독 3종 불변)',
  !/alter publication/i.test(migration))
// 컬럼 정의만 본다. `comment on table` 문구가 "dry_run 축이 없다" 를 설명하므로 전체로 보면 반대로 잡힌다.
const createBlock = migration.slice(migration.indexOf('create table'), migration.indexOf(');'))
ok('★★ candles 에 dry_run 컬럼이 없다', !/dry_run/.test(createBlock), createBlock)
ok('★ authenticated 는 SELECT 만 받는다 (웹은 조회 전용)',
  /for select to authenticated/.test(migration) && !/for (insert|update|delete)/i.test(migration))
ok('schema_version 10 을 기록한다', /values \(10\)/.test(migration))

// ---------------------------------------------------------------------------
console.log('')
console.log('[v11] watchlist.trigger_price — 상세 차트 기준선 (차트 개정 6)')
// 웹과 GUI 가 같은 값을 "기준선" 이라 불러야 한다. GUI 는 스냅샷에서 entry.triggerPrice 를
// 이미 받고 있었고, 웹 미러만 진입 범위(min/max)밖에 올리지 않았다.
{
  const v11 = schema.loadMigrations().find((m) => m.version === 11)
  ok('v11 마이그레이션이 있다', v11 != null)
  ok('v11 이 watchlist 에 trigger_price 를 추가한다',
    v11 != null && v11.sql.includes('add column if not exists trigger_price'))
  ok('schema_version 11 을 기록한다', (v11?.sql ?? '').includes('values (11)'))

  const wlRow = map.watchlistRows(PLAN, false)[0]
  eq('watchlistRows 가 entry.triggerPrice 를 실어 보낸다', wlRow.trigger_price, 50000)
  // ★ 겸용 금지 — minPrice 는 갭하락 진입을 막는 하한선이고 triggerPrice 는 기준가다.
  //   둘을 같은 컬럼에 넣으면 차트 기준선이 "사지 않기로 한 가격" 을 가리킨다.
  ok('★ trigger_price 와 entry_min_price 는 서로 다른 값을 쓴다',
    wlRow.trigger_price !== wlRow.entry_min_price,
    `trigger=${wlRow.trigger_price} min=${wlRow.entry_min_price}`)
}

// ---------------------------------------------------------------------------
console.log('')
console.log('[v12] signals — 포착 이력 (후보 T-3 세션 1)')
// watchlist 는 계획에서 빠지면 행이 지워진다(staleTickerFilter). 채점 기록이 거기 있으면
// "사지 않은 후보가 그 뒤 어떻게 됐나" 를 영원히 알 수 없다 — 그래서 별도 테이블이다.
{
  const v12 = schema.loadMigrations().find((m) => m.version === 12)
  ok('v12 마이그레이션이 있다', v12 != null)
  const sql = v12?.sql ?? ''
  ok('v12 가 signals 테이블을 만든다', sql.includes('create table if not exists public.signals'))
  ok('PK 에 dry_run 이 들어간다 (파티션 격리)',
    sql.includes('primary key (ticker, capture_date, dry_run)'))
  // 포착가 없는 신호는 채점 기준이 없다 — DB 가 먼저 막는다.
  ok('★ captured_price 는 not null + 양수 CHECK',
    sql.includes('captured_price  numeric not null check (captured_price > 0)'))
  ok('authenticated 는 SELECT 만 (쓰기 정책 없음)',
    sql.includes('for select to authenticated') && !/for (insert|update|delete) to authenticated/.test(sql))
  ok('schema_version 12 를 기록한다', sql.includes('values (12)'))

  const META = map.signalMeta({ ...PLAN, regime: 'UPTREND' })
  const cand = META.byTicker.get('035720')
  ok('signalMeta 가 티커별 후보를 접어 둔다', cand?.ticker === '035720')
  eq('signalMeta 가 계획 날짜를 쓴다', META.captureDate, '2026-08-10')

  const row = map.signalRow(cand, META, 50100, false)
  eq('capture_date 는 실행일이 아니라 계획의 asOfDate', row.capture_date, '2026-08-10')
  eq('포착가가 그대로 박힌다', row.captured_price, 50100)
  eq('계획의 라인이 함께 남는다',
    [row.trigger_price, row.stop_loss, row.take_profit_1], [50000, 48500, 53000])
  eq('포착 당시 국면을 남긴다', row.regime, 'UPTREND')
  // ★ 포착 시점에 모르는 값을 지어내지 않는다. false 로 채우면 "진입 안 함" 이라고 단정한다.
  ok('★ entered·채점 컬럼은 포착 시점에 넣지 않는다',
    row.entered === undefined && row.horizon_close === undefined && row.hit_stop === undefined)
  ok('tracking_status 도 넣지 않는다 (DB default 가 소유)', row.tracking_status === undefined)

  // ★ 포착가가 없으면 행 자체를 만들지 않는다 — 0 이나 현재가로 메우면 채점이 통째로 거짓이 된다.
  ok('★ 포착가 null → 행을 만들지 않는다', map.signalRow(cand, META, null, false) === null)
  ok('★ 포착가 0 → 행을 만들지 않는다', map.signalRow(cand, META, 0, false) === null)
  ok('★ 계획 날짜가 없으면 행을 만들지 않는다',
    map.signalRow(cand, { captureDate: null, regime: 'UPTREND' }, 50100, false) === null)

  eq('드라이런 파티션이 갈린다', map.signalRow(cand, META, 50100, true).dry_run, true)
}

// ---------------------------------------------------------------------------
console.log('')
console.log('[T-3 S2] 신호 채점 — track-signals.mjs 순수 함수')
// 채점 결과가 "사지 않은 후보의 성과" 를 주장하므로, 여기서 틀리면 선발 규칙을 잘못된
// 근거로 고치게 된다. KIS·Supabase 는 타지 않는다 — 순수 함수만 잠근다.
{
  const ts = await import('./track-signals.mjs')

  // ── 날짜 산술 ──────────────────────────────────────────────────
  eq('plusDays 가 달을 넘는다', ts.plusDays('2026-08-24', 35), '20260928')
  eq('plusDays 가 해를 넘는다', ts.plusDays('2026-12-20', 35), '20270124')
  eq('plusDays 가 윤년 2월을 센다', ts.plusDays('2024-02-20', 10), '20240301')
  eq('compact 가 하이픈을 지운다', ts.compact('2026-08-24'), '20260824')

  // ── 채점 대상 선정 ─────────────────────────────────────────────
  const sig = (over = {}) => ({
    ticker: '035720', capture_date: '2026-07-01', dry_run: false,
    tracking_status: 'tracking', captured_price: 50000,
    stop_loss: 48500, take_profit_1: 53000, ...over,
  })
  eq('35일이 지나면 대상이다', ts.dueSignals([sig()], '2026-08-24').length, 1)
  // ★ 조기 채점은 되돌릴 수 없다 — 짧은 구간으로 닫힌 신호는 다시 열리지 않는다.
  eq('★ 34일째는 아직 대상이 아니다', ts.dueSignals([sig({ capture_date: '2026-07-22' })], '2026-08-24').length, 0)
  eq('이미 닫힌 신호는 다시 채점하지 않는다',
    ts.dueSignals([sig({ tracking_status: 'done' })], '2026-08-24').length, 0)
  eq('capture_date 가 없으면 제외', ts.dueSignals([sig({ capture_date: null })], '2026-08-24').length, 0)

  // ── 구간 집계 ──────────────────────────────────────────────────
  // 포착일 당일(0701) 봉 + 이후 3봉. 포착가 50000 · 손절 48500 · 익절 53000.
  const bars = [
    { date: '20260701', high: 51000, low: 49000, close: 50000 },
    { date: '20260702', high: 52000, low: 49500, close: 51500 },
    { date: '20260703', high: 54000, low: 51000, close: 53500 },
    { date: '20260706', high: 53000, low: 48000, close: 48200 },
  ]
  const r = ts.scoreSignal(sig(), bars)
  eq('채점이 done 으로 닫힌다', r.tracking_status, 'done')
  // ★ 포착 당일 봉을 세면 포착가(장중 첫 조회가)와 같은 날의 등락이 성과에 섞인다.
  eq('★ 포착일 당일 봉은 세지 않는다', r.bars_observed, 3)
  eq('horizon_close 는 마지막 봉의 종가', r.horizon_close, 48200)
  eq('구간 고가·저가', [r.max_high, r.min_low], [54000, 48000])
  eq('저가가 손절선을 뚫었다', r.hit_stop, true)
  eq('고가가 익절선에 닿았다', r.hit_target, true)
  // ★ 파생값은 저장하지 않는다 — captured_price 와 horizon_close 로 화면이 계산한다.
  ok('★ 수익률을 저장하지 않는다',
    r.return_pct === undefined && r.pnl_pct === undefined)

  const noHit = ts.scoreSignal(sig(), [
    { date: '20260702', high: 51000, low: 49000, close: 50500 },
  ])
  eq('닿지 않으면 false 다', [noHit.hit_stop, noHit.hit_target], [false, false])

  // ★ 기준선이 없으면 판정하지 않는다. false 는 "닿지 않았다" 는 주장이라 거짓이 된다.
  const noLine = ts.scoreSignal(sig({ stop_loss: null, take_profit_1: null }), bars)
  eq('★ 손절선이 없으면 hit_stop 은 null', noLine.hit_stop, null)
  eq('★ 익절선이 없으면 hit_target 은 null', noLine.hit_target, null)

  // 20봉 상한.
  const many = Array.from({ length: 40 }, (_, i) => ({
    date: `202607${String(i + 2).padStart(2, '0')}`, high: 100 + i, low: 100 - i, close: 100 + i,
  }))
  eq('20봉을 넘겨 세지 않는다', ts.scoreSignal(sig(), many).bars_observed, 20)

  // ★ 봉이 없으면 0 으로 채우지 않는다 — "20일 뒤 -100%" 로 보인다.
  const dead = ts.scoreSignal(sig(), [])
  eq('★ 봉이 없으면 failed 로 닫는다', dead.tracking_status, 'failed')
  eq('★ 봉이 없으면 horizon_close 를 만들지 않는다', dead.horizon_close, undefined)
  // 상장폐지·거래정지로 20봉이 안 되는 것은 사실대로 남긴다.
  eq('20봉 미만도 done 이고 실제 봉 수를 남긴다',
    [ts.scoreSignal(sig(), bars.slice(0, 2)).tracking_status,
     ts.scoreSignal(sig(), bars.slice(0, 2)).bars_observed], ['done', 1])

  // ── 진입 여부 ──────────────────────────────────────────────────
  const orders = [
    { ticker: '035720', side: 'buy', placed_at: '2026-07-02T09:10:00+09:00' },
    { ticker: '000660', side: 'buy', placed_at: '2026-07-02T09:10:00+09:00' },
    { ticker: '035720', side: 'sell', placed_at: '2026-07-05T13:00:00+09:00' },
  ]
  eq('포착 이후 매수가 있으면 entered', ts.enteredFrom(orders, sig()), true)
  // ★ 포착 전부터 들고 있던 것은 이 신호의 결과가 아니다.
  eq('★ 포착 이전 매수는 세지 않는다',
    ts.enteredFrom(orders, sig({ capture_date: '2026-07-03' })), false)
  eq('다른 종목의 매수는 세지 않는다', ts.enteredFrom(orders, sig({ ticker: '005930' })), false)
  eq('매도만 있으면 entered 가 아니다',
    ts.enteredFrom([orders[2]], sig()), false)
  // ★ 조회 실패를 false 로 접으면 산 종목이 "사지 않은 후보" 집계에 섞인다.
  eq('★ 주문을 못 읽었으면 null (false 로 접지 않는다)', ts.enteredFrom(null, sig()), null)
}

// ---------------------------------------------------------------------------
console.log('')
console.log('[v13] market_pulse — Market Pulse 3지수 (후보 X)')
// 지수는 시장 사실이라 파티션 축이 없다(스펙 §3.3). 두 테이블(pulse·meta)로 나뉜다 —
// 스파크라인 원본과 카드 헤더가 축이 다르기 때문이다.
{
  const v13 = schema.loadMigrations().find((m) => m.version === 13)
  ok('v13 마이그레이션이 있다', v13 != null)
  const sql = v13?.sql ?? ''
  ok('v13 이 market_pulse 테이블을 만든다', sql.includes('create table if not exists public.market_pulse'))
  ok('v13 이 market_pulse_meta 테이블을 만든다', sql.includes('create table if not exists public.market_pulse_meta'))
  ok('★ source CHECK 3소스 (KOSPI·KOSDAQ·QQQ) — 오타로 다른 값이 조용히 쌓이지 않는다',
    sql.includes("check (source in ('KOSPI', 'KOSDAQ', 'QQQ'))") ||
    sql.includes("check (source in ('KOSPI','KOSDAQ','QQQ'))"))
  ok('★★ market_pulse 에 dry_run 컬럼이 없다 — 지수는 시장 사실이다',
    !/dry_run/.test(sql.slice(sql.indexOf('create table if not exists public.market_pulse '),
      sql.indexOf(');', sql.indexOf('create table if not exists public.market_pulse ')))))
  ok('★ authenticated 는 SELECT 만 (웹은 조회 전용)',
    /for select to authenticated/.test(sql) && !/for (insert|update|delete) to authenticated/i.test(sql))
  ok('★★ Realtime publication 에 등록하지 않는다 (구독 3종 불변)',
    !/alter publication/i.test(sql))
  ok('schema_version 13 을 기록한다', /values \(13\)/.test(sql))
  // v13 은 표시용이라 프론트 게이트를 올리지 않는다(CLAUDE.md 확정 결정 · 스펙 §3.3).
  // 프론트 상수는 프론트 저장소가 소유하므로 여기서는 v13 이 DDL 로 그 값을 건드리지 않는지만 본다.
  const sqlNoComments = sql.split(/\r?\n/).filter((l) => !l.trim().startsWith('--')).join('\n')
  ok('★ v13 DDL 이 VITE_APP_MIN_SCHEMA_VERSION 을 건드리지 않는다 (표시용이라 없으면 카드만 빔)',
    !/VITE_APP_MIN_SCHEMA_VERSION/.test(sqlNoComments))

  // marketPulseRows — 튜플 [date, close] 검증
  const mp = map.marketPulseRows('KOSPI', [
    ['20260819', 3020.5],
    ['20260819', 3025.1],       // 같은 날짜 중복 — 마지막이 이긴다(PostgREST 방어)
    ['20260817', null],         // 종가 없음 → 버린다
    ['2026081', 3000],          // 8자리 아님 → 버린다
    ['20260820', '3050.75'],    // 문자열 종가도 수치로
    ['20260818', ''],           // 빈 문자열도 종가 없음
    'nottuple',                 // 튜플 아님 → 조용히 흘린다
    ['20260821', 3010],
  ])
  eq('★ 오래된 것부터 정렬 (스파크라인은 왼쪽이 과거다)',
    mp.map((r) => r.date), ['20260819', '20260820', '20260821'])
  eq('★ 중복은 마지막이 이긴다 (PostgREST 는 한 배치의 PK 중복에 던진다)', mp[0].close, 3025.1)
  eq('숫자 문자열을 수치로 바꾼다', mp[1].close, 3050.75)
  ok('★★ dry_run 컬럼이 없다 — 지수는 시장 사실이라 파티션 축을 두지 않는다',
    !('dry_run' in mp[0]), JSON.stringify(mp[0]))
  eq('컬럼은 3개 고정 (source·date·close)', Object.keys(mp[0]).sort(),
    ['close', 'date', 'source'])
  eq('★ 알 수 없는 source 는 빈 배열 (CHECK 가 거부할 값을 앞에서 막는다)',
    map.marketPulseRows('NASDAQ', mp).length, 0)
  eq('빈 배열은 빈 배열', map.marketPulseRows('KOSPI', []).length, 0)
  eq('null 도 죽지 않는다', map.marketPulseRows('KOSPI', null).length, 0)

  // marketPulseMetaRow — 카드 헤더용 한 행
  const meta = map.marketPulseMetaRow('QQQ', {
    name: 'QQQ · NASDAQ-100 ETF',
    market: 'NASDAQ',
    currency: 'USD',
    prevClose: 460.12,
    lastClose: 461.23,
    lastCloseAt: '2026-08-23',
    changePct: 0.24,
  })
  eq('meta 는 카드 헤더 필드를 그대로 옮긴다', meta.name, 'QQQ · NASDAQ-100 ETF')
  eq('changePct 그대로', meta.change_pct, 0.24)
  eq('★ last_close_at 형식이 YYYY-MM-DD (CHECK 가 거부할 값을 앞에서 막는다)',
    meta.last_close_at, '2026-08-23')
  ok('updated_at 이 붙는다', typeof meta.updated_at === 'string' && meta.updated_at.length > 0)
  ok('★ lastCloseAt 형식이 어긋나면 null (통째로 400 나는 것을 앞에서 막는다)',
    map.marketPulseMetaRow('KOSPI', {
      name: 'KOSPI', market: 'KOSPI', currency: 'KRW', lastCloseAt: '2026-8-1',
    }) === null)
  ok('★ 알 수 없는 source 는 null', map.marketPulseMetaRow('BTC', {
    name: 'Bitcoin', market: 'CRYPTO', currency: 'USD', lastCloseAt: '2026-08-23',
  }) === null)
  ok('필수 필드가 비면 null', map.marketPulseMetaRow('KOSPI', {
    name: '', market: 'KOSPI', currency: 'KRW', lastCloseAt: '2026-08-23',
  }) === null)

  // marketPulseFromFile — 스펙 §3.2 shape 를 그대로 분해
  const { pulseRows, metaRows } = map.marketPulseFromFile({
    updatedAt: '2026-08-24T15:45:00.000Z',
    asOfDateKst: '2026-08-24',
    sources: {
      KOSPI: {
        name: 'KOSPI', market: 'KOSPI', currency: 'KRW',
        closes: [['20260819', 3020], ['20260820', 3050]],
        prevClose: 3020, lastClose: 3050, lastCloseAt: '2026-08-20', changePct: 0.99,
      },
      QQQ: {
        name: 'QQQ · NASDAQ-100 ETF', market: 'NASDAQ', currency: 'USD',
        closes: [['20260819', 460]],
        prevClose: 458, lastClose: 460, lastCloseAt: '2026-08-19', changePct: 0.44,
      },
      // KOSDAQ 실패 → sources 에 없다 (§3.5 부분 실패)
    },
  })
  eq('★ 실패한 소스는 미러에도 안 나간다', pulseRows.length, 3) // KOSPI 2 + QQQ 1
  eq('meta 도 성공한 2소스만', metaRows.length, 2)
  ok('★ 소스별로 source 컬럼이 붙는다',
    pulseRows.filter((r) => r.source === 'KOSPI').length === 2 &&
    pulseRows.filter((r) => r.source === 'QQQ').length === 1)
  eq('스키마 하한은 13', map.MARKET_PULSE_MIN_SCHEMA_VERSION, 13)

  // 실패 처리 — 소스가 없는 파일은 빈 결과
  const empty = map.marketPulseFromFile(null)
  eq('null 파일은 빈 결과', empty.pulseRows.length + empty.metaRows.length, 0)
  const noSources = map.marketPulseFromFile({ updatedAt: 'x' })
  eq('sources 없는 파일도 빈 결과', noSources.pulseRows.length + noSources.metaRows.length, 0)
}

// ---------------------------------------------------------------------------
console.log('')
console.log('[X-src] Market Pulse — 수집 스크립트 · 미러 push · settle-day 훅')
// KIS 는 타지 않는다 — 순수 함수와 소스 불변식만 잠근다(fetch-candles 절과 같은 패턴).
{
  const fmp = await import('./fetch-market-pulse.mjs')

  // normalizeCloses — 유효한 것만 골라 오래된 것부터 정렬
  const closes = fmp.normalizeCloses([
    ['20260820', 3050],
    ['20260819', 3020],
    ['20260819', 3025],       // 중복 — 마지막이 이긴다
    ['2026081', 100],         // 8자리 아님 → 버린다
    ['20260821', null],       // 종가 없음 → 버린다
    ['20260818', 3010],
  ])
  eq('★ 오래된 것부터 정렬', closes.map((c) => c[0]),
    ['20260818', '20260819', '20260820'])
  eq('중복은 마지막이 이긴다', closes.find((c) => c[0] === '20260819')[1], 3025)

  // summarizeSource — 20일 자르고 changePct 계산
  const many = Array.from({ length: 25 }, (_, i) => [
    `2026080${(i % 9) + 1}`.slice(0, 8), // 대충 8자리 만들기 — 정렬 순서만 중요
    100 + i,
  ])
  const summary = fmp.summarizeSource(
    { name: 'X', market: 'Y', currency: 'Z' },
    fmp.normalizeCloses(many),
  )
  ok('★ 20일까지만 남긴다', summary.closes.length <= 20)
  ok('lastClose 는 마지막 값', summary.lastClose === summary.closes[summary.closes.length - 1][1])
  ok('lastCloseAt 은 YYYY-MM-DD', /^\d{4}-\d{2}-\d{2}$/.test(summary.lastCloseAt))
  ok('★ changePct 는 마지막 두 종가로 계산 (KIS 를 다시 부르지 않는다)',
    typeof summary.changePct === 'number')

  // 종가 1개짜리 — prev 가 없으면 changePct 는 null
  const oneClose = fmp.summarizeSource(
    { name: 'X', market: 'Y', currency: 'Z' },
    [['20260820', 3050]],
  )
  eq('★ 종가 1개면 changePct 는 null (지어내지 않는다)', oneClose.changePct, null)
  eq('prevClose 도 null', oneClose.prevClose, null)

  // marketPulsePath — 파티션 격리
  process.env.STOCK_ROOT = ROOT
  ok('★★ 실보유·드라이런 경로가 갈린다 (스펙 §6.1)',
    fmp.marketPulsePath(true) !== fmp.marketPulsePath(false))
  ok('★ dryRun 이 boolean 이 아니면 던진다 (실보유 파일 오염 방어)', (() => {
    try {
      fmp.marketPulsePath(undefined)
      return false
    } catch {
      return true
    }
  })())

  // 소스 불변식 — 코드가 스펙에서 이탈하면 여기서 잡는다
  const mpSrc = readSrc(new URL('./fetch-market-pulse.mjs', import.meta.url), 'utf8')
  ok('★ KIS 는 동적 import 다 — 회귀 테스트가 이 모듈을 읽는 것만으로 KIS 환경변수를 요구하면 안 된다',
    !/^import .*engine\/kis\//m.test(mpSrc))
  ok('★ pushMarketPulse 도 동적 import (미설정 사이트에서도 파일 저장은 되어야 한다)',
    !/^import .*mirror\/market-pulse/m.test(mpSrc))
  ok('★★ 드라이런은 미러 push 를 건너뛴다 (Supabase 오염 금지)',
    /dryRun.*미러 push 건너/.test(mpSrc.replace(/\s+/g, ' ')))
  ok('★★ QQQ 트id HHDFS76240000 — 국내와 다른 응답 필드(xymd·clos) 를 파싱한다',
    /HHDFS76240000/.test(mpSrc) && /xymd/.test(mpSrc) && /clos/.test(mpSrc))
  ok('★ 국내 지수는 FHPUP02120000 (market-indicators.mjs 와 같은 트id)',
    /FHPUP02120000/.test(mpSrc))
  ok('★ 20일까지만 남긴다 (스펙 §3.1 사용자 확정 3)', /KEEP_DAYS\s*=\s*20/.test(mpSrc))

  const mpMirror = readSrc(new URL('../engine/mirror/market-pulse.mjs', import.meta.url), 'utf8')
  ok('★★ 미러 push 는 하트비트를 건드리지 않는다 (candles 와 같은 규약)',
    !mpMirror.includes("from './index.mjs'") && !/markHeartbeat\(|initMirror\(/.test(mpMirror))
  ok('★ 스키마 캐시 지연에만 재시도한다',
    /isMissingSchema/.test(mpMirror) && /SCHEMA_CACHE_RETRY/.test(mpMirror))

  const settleSrcAgain = readSrc(new URL('./settle-day.mjs', import.meta.url), 'utf8')
  ok('★★ settle-day 는 Market Pulse 를 캔들 앞에 부른다 (스펙 §3.1)',
    settleSrcAgain.indexOf('fetch-market-pulse.mjs') < settleSrcAgain.indexOf('fetch-candles.mjs'))
  ok('★ Market Pulse 실패가 정산을 죽이지 않는다 (try/catch 로 접힌다)',
    /fetch-market-pulse[\s\S]*?catch/.test(settleSrcAgain))
}

// ── 후보 CO — 새 컬럼 마이그레이션 직후 settings PATCH 의 스키마 캐시 미스(400 PGRST204)는 상한 있는 재시도
//    `pushSettings` 를 직접 부른다. 상한 소진 뒤의 삼키기·daemon_logs 경고는 코드가 그대로이고 위 ⓕ(settings 4xx)가 양성으로 잰다.
{
  const patches = (from) => seen.slice(from).filter((q) => q.method === 'PATCH' && q.url.startsWith('/rest/v1/settings')).length
  const row = map.settingsRow({ ...SEED_SETTINGS }, LATEST, SEED_STRATEGIES)
  // 이 시점 env 는 비어 있어 미러는 비활성이지만 `log` 콜백은 심긴다 — 상한 소진 뒤 catch 분기의 mlog 줄로
  //   삼키기 경로 도달을 잰다(같은 분기의 daemon_logs 경고 전송은 위 ⓕ 가 활성 미러에서 양성으로 잰다).
  const mlogs = []
  await mirror.initMirror({ dryRun: true, mode: 'paper', log: (m) => mlogs.push(m) })
  const swallowed = (from) => mlogs.slice(from).filter((m) => /settings push 실패\(영구/.test(m)).length
  {
    const from = seen.length
    const m0 = mlogs.length
    settingsColumnMissLeft = 2
    eq('★★ G-CO1 캐시 미스 2회 뒤 받는다 — pushSettings true', await mirror.pushSettings(cfg, row, LATEST), true)
    eq('★★ G-CO1 PATCH 3회(재시도 2)', patches(from), 3)
    eq('★ G-CO1 삼키기 경로 0회 (실패 로그 없음)', swallowed(m0), 0)
  }
  {
    const from = seen.length
    const m0 = mlogs.length
    settingsColumnMissLeft = 1000
    eq('★★ G-CO2 계속 캐시 미스 → false (현행 영구 4xx 삼키기)', await mirror.pushSettings(cfg, row, LATEST), false)
    eq('★★ G-CO2 PATCH 는 상한 tries+1 회', patches(from), schema.SCHEMA_CACHE_RETRY.tries + 1)
    eq('★★ G-CO2 상한 소진 뒤 삼키기 경로 정확히 1회 (실패 로그 1건)', swallowed(m0), 1)
    settingsColumnMissLeft = 0
  }
  {
    const from = seen.length
    eq('★ G-CO3 다른 400(22P02)은 재시도 0 — false', await mirror.pushSettings(cfg, { ...row, commission_pct: '0.014' }, LATEST), false)
    eq('★ G-CO3 PATCH 1회', patches(from), 1)
  }
  await mirror.stopMirror({ mode: 'paper', running: false })
  const E = (status, body) => new rest.MirrorError('', { status, body })
  ok('★ G-CO4 isColumnCacheMiss — 400+PGRST204 참', E(400, '{"code":"PGRST204"}').isColumnCacheMiss === true)
  ok('★ G-CO4 400 다른 코드·404 PGRST205·500 거짓',
    [E(400, '{"code":"22P02"}'), E(404, '{"code":"PGRST205"}'), E(500, 'PGRST204')].every((e) => e.isColumnCacheMiss === false))
  ok('★ G-CO4 isTransient(400 PGRST204) 는 거짓 유지 — 일시 오류로 접지 않는다', E(400, '{"code":"PGRST204"}').isTransient === false)
}

// ── ★★ 후보 DI-2 G-DI10 — 섹터 지도는 드레인 맨 끝 · 표시용 실패가 자금 데이터·종료 하트비트를 볼모로 잡지 않는다
//    docs/WORK-2026-11-01-di-web-sector-tab.md §5 F · 스텁이 0035 테이블 부재·행 CHECK 를 흉내낸다(Z-8 교훈).
{
  const SM = (g, phase = 'EARLY') => ({ schema: 1, asOfDate: '2026-11-02', generatedAt: g, phase, stocks: [{ ticker: '005930' }] })
  const posts = (from, table) => seen.slice(from).filter((q) => q.method === 'POST' && q.url.startsWith(`/rest/v1/${table}`))
  const logsWith = (from, needle) => seen.slice(from).filter((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/daemon_logs') && q.body.includes(needle)).length
  const R = (d) => ({ asOfDate: d, regime: 'SIDEWAYS', confidence: 0.5 })
  const P = (t) => ({ updatedAt: '2026-11-02T00:00:00.000Z', positions: [{ ticker: t, qty: 1, avgPrice: 1000, stopLoss: { price: 900 }, takeProfit: [] }] })
  eq('G-DI10 sectorMapRow — v34 = null (404 를 만들지 않는다)', map.sectorMapRow(SM('a'), 34), null)
  eq('G-DI10 sectorMapRow — 배열·null 문서 = null', [map.sectorMapRow([], 35), map.sectorMapRow(null, 35)], [null, null])
  {
    const r = map.sectorMapRow(SM('a'), 35)
    ok('G-DI10 sectorMapRow — v35 = { id: 1, doc(통째), updated_at }', r && r.id === 1 && r.doc.generatedAt === 'a' && typeof r.updated_at === 'string' && Object.keys(r).length === 3)
  }
  const prevMode = mode
  mode = 'ok'
  process.env.SUPABASE_URL = `http://127.0.0.1:${port}`
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'SERVICEKEY'
  eq('G-DI10 전제: 미러 활성', (await mirror.initMirror({ dryRun: true, mode: 'paper', log: () => {} })).enabled, true)
  ok('G-DI10 전제: 스텁 DB 가 0035 이상이다', stubDbVersion >= 35, `stubDbVersion=${stubDbVersion}`)
  // ⓐ 정상 — 코얼레싱(최신 1건) · DB 가 받는다
  {
    const from = seen.length
    mirror.markSectorMap(SM('g1'))
    mirror.markSectorMap(SM('g2'))
    ok('G-DI10 ⓐ sector_map upsert 가 나간다', await waitFor(() => posts(from, 'sector_map').length > 0))
    await new Promise((r) => setTimeout(r, 2600))
    const p = posts(from, 'sector_map')
    eq('★ G-DI10 ⓐ 코얼레싱 — 두 번 찍어도 1건 · 최신 값', [p.length, JSON.parse(p[0].body)[0].doc.generatedAt], [1, 'g2'])
    ok('G-DI10 ⓐ on_conflict=id', p[0].url.includes('on_conflict=id'))
  }
  // ⓑ 4xx(영구) — 같은 드레인의 positions·regime 이 나가고 · 슬롯 폐기(재전송 0) · daemon_logs 경고 1건
  {
    const from = seen.length
    sectorMapFail = { status: 400, left: 1 }
    mirror.markPositions(P('820001'))
    mirror.markRegime(R('2026-11-21'))
    mirror.markSectorMap(SM('g3'))
    ok('G-DI10 ⓑ 전제: sector_map 이 4xx 를 받았다', await waitFor(() => posts(from, 'sector_map').length > 0))
    ok('★★ G-DI10 ⓑ 같은 드레인의 positions·regime 이 나갔다(볼모 0)',
      posts(from, 'positions').some((q) => q.body.includes('820001')) && posts(from, 'regime').some((q) => q.body.includes('2026-11-21')))
    ok('★ G-DI10 ⓑ daemon_logs 경고 1건', await waitFor(() => logsWith(from, '섹터 지도 push 실패') === 1), `n=${logsWith(from, '섹터 지도 push 실패')}`)
    await new Promise((r) => setTimeout(r, 4500))
    eq('★★ G-DI10 ⓑ 4xx 는 슬롯 폐기 — 다음 드레인에 재전송 0', posts(from, 'sector_map').length, 1)
  }
  // ⓒ 일시 실패(503) — 슬롯 유지 → 다음 드레인이 재전송해 받는다 · 경고 0
  {
    const from = seen.length
    sectorMapFail = { status: 503, left: 1 }
    mirror.markSectorMap(SM('g4'))
    ok('★★ G-DI10 ⓒ transient 는 슬롯 유지 — 재전송으로 성공', await waitFor(() => posts(from, 'sector_map').length >= 2, 8000), `n=${posts(from, 'sector_map').length}`)
    eq('G-DI10 ⓒ 재전송 본문 = 같은 지도', JSON.parse(posts(from, 'sector_map')[1].body)[0].doc.generatedAt, 'g4')
    eq('G-DI10 ⓒ transient 는 daemon_logs 경고 0', logsWith(from, '섹터 지도 push 실패'), 0)
  }
  // ⓔ 테이블 캐시 미반영 404(0035 를 막 적용한 날) — 슬롯 유지 → 다음 드레인이 받는다 · 경고 0
  {
    const from = seen.length
    sectorMapFail = { status: 404, left: 2, body: '{"code":"PGRST205","message":"Could not find the table \'public.sector_map\'"}' }
    mirror.markSectorMap(SM('g6'))
    ok('★★ G-DI10 ⓔ PGRST205 캐시 미스는 슬롯 유지 — 재전송으로 성공', await waitFor(() => posts(from, 'sector_map').length >= 3, 10000), `n=${posts(from, 'sector_map').length}`)
    await new Promise((r) => setTimeout(r, 2600))
    eq('G-DI10 ⓔ 성공 뒤 추가 전송 0', posts(from, 'sector_map').length, 3)
    eq('G-DI10 ⓔ 캐시 미스는 daemon_logs 경고 0', logsWith(from, '섹터 지도 push 실패'), 0)
  }
  // ⓕ 소스 — drainOnce 안에서 sector_map 블록이 포착가(watchPrices) 블록 뒤 · 맨 끝 · schemaVersion 게이트는 map 이 소유
  {
    const src = readSrc(new URL('../engine/mirror/index.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    const d0 = src.indexOf('async function drainOnce()')
    const d1 = src.indexOf('\n}\n', d0)
    const body = d0 >= 0 && d1 > d0 ? src.slice(d0, d1) : ''
    const iW = body.indexOf('state.slots.watchPrices?.size')
    const iS = body.indexOf('await pushSectorMap(cfg)')
    ok('★★ G-DI10 ⓕ sector_map 전송(pushSectorMap)이 watchPrices 블록 뒤', body.length > 0 && iW > 0 && iS > iW, `iW=${iW} iS=${iS}`)
    ok('★ G-DI10 ⓕ drainOnce 의 마지막 문장 = await pushSectorMap(cfg) (맨 끝)', iS > 0 && /^await pushSectorMap\(cfg\)\s*$/.test(body.slice(iS)))
    eq('G-DI10 ⓕ sector_map 직접 전송은 pushSectorMap 1곳', (src.match(/'sector_map'/g) ?? []).length, 1)
    const ps0 = src.indexOf('async function pushSectorMap(cfg)')
    const ps = ps0 >= 0 ? src.slice(ps0, src.indexOf('\n}\n', ps0)) : ''
    ok('★★ G-DI10 ⓕ pushSectorMap 은 다시 던지지 않는다(throw 0 · try/catch)', ps.includes("upsert(cfg, 'sector_map'") && !/\bthrow\b/.test(ps.replace(/\/\/.*$/gm, '')) && ps.includes('} catch (e) {'))
    // orders·fills 는 pushTrades(cfg) 가 보낸다
    for (const n of ["'positions'", "'daily_risk'", "'daemon_heartbeat'", 'pushTrades(cfg)', "'daemon_logs'"])
      ok(`G-DI10 ⓕ ${n} 가 sector_map 앞`, body.indexOf(n) > 0 && body.indexOf(n) < iS)
    const mk = src.slice(src.indexOf('export function markSectorMap('), src.indexOf('\n}\n', src.indexOf('export function markSectorMap(')))
    ok('G-DI10 ⓕ markSectorMap 이 schemaVersion 을 sectorMapRow 에 넘긴다', mk.includes('sectorMapRow(doc, state.schemaVersion)'))
  }
  // ⓓ 종료 드레인 — sector_map 4xx 여도 positions 와 종료 하트비트(running:false)가 나가고 stopMirror 는 던지지 않는다
  {
    const from = seen.length
    sectorMapFail = { status: 400, left: 1 }
    mirror.markPositions(P('820002'))
    mirror.markSectorMap(SM('g5', 'JUST_CLOSED'))
    let threw = false
    try { await mirror.stopMirror({ mode: 'paper', running: false }) } catch { threw = true }
    ok('★★ G-DI10 ⓓ stopMirror 가 던지지 않는다', !threw)
    ok('★★ G-DI10 ⓓ 종료 하트비트 running:false 가 나갔다',
      seen.slice(from).some((q) => q.method === 'POST' && q.url.startsWith('/rest/v1/daemon_heartbeat') && /"running":false/.test(q.body)))
    ok('★ G-DI10 ⓓ 같은 종료 드레인의 positions 가 나갔다', posts(from, 'positions').some((q) => q.body.includes('820002')))
    ok('G-DI10 ⓓ 종료 드레인에 sector_map 시도 1건', posts(from, 'sector_map').length === 1)
    const hbAt = seen.slice(from).findIndex((q) => q.url.startsWith('/rest/v1/daemon_heartbeat'))
    const smAt = seen.slice(from).findIndex((q) => q.url.startsWith('/rest/v1/sector_map'))
    ok('G-DI10 ⓓ sector_map 이 하트비트보다 뒤', hbAt >= 0 && smAt > hbAt)
  }
  sectorMapFail = { status: 200, left: 0 }
  delete process.env.SUPABASE_URL
  delete process.env.SUPABASE_SERVICE_ROLE_KEY
  mode = prevMode
}

// ---------------------------------------------------------------------------
server.close()
rmSync(ROOT, { recursive: true, force: true })

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass}건 통과 / ${fail}건 실패`)
process.exit(fail === 0 ? 0 : 1)
