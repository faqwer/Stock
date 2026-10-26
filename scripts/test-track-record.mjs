#!/usr/bin/env node
/**
 * 전략 성과(Track Record) 집계 회귀 테스트 — 스펙 §4.2 A~H.
 *
 *   node scripts/test-track-record.mjs
 *
 * 네트워크·계좌·Supabase 불필요(완전 오프라인). 선행 빌드도 없다.
 *
 * ★ **실물 `.ts` 소스를 그대로 실행한다.** 이전 판은 로직을 이 파일에 복사해 두고 그 사본을
 *   검증했다 — `trackRecord.ts` 를 고치든 망가뜨리든 전건 통과라 회귀 가치가 0이었고,
 *   스펙이 "이 파일이 §1.2 SSOT 를 잠근다"고 한 주장이 사실이 아니었다.
 *   Node v20 은 `--experimental-strip-types` 가 없으므로 esbuild(vite 의 전이 의존이라
 *   `frontend/node_modules` 에 이미 있다 · 새 의존성 0)로 타입만 벗겨 메모리에서 import 한다.
 *   없으면 아래에서 큰 소리로 죽는다 — 조용히 건너뛰지 않는다.
 */

import assert from 'node:assert/strict'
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

/**
 * `.ts` 를 번들(상대 import 포함)해 data URL 로 import 한다. 임시 파일도 빌드 산출물도 남기지 않는다.
 * 번들인 이유: `fillsQuery.ts` 가 `tradeCosts.ts`(→ `trackRecord.ts`)를 런타임 import 한다(후보 CK) —
 * data URL 은 상대 경로를 풀 수 없다(`test-pnl-calendar.mjs` 와 같은 방식).
 */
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
  computeMetrics,
  computeMonthly,
  filterByStrategy,
  filterLast30Days,
  kstDate,
  recentSells,
  sameSelection,
  selectionKey,
  summarizeStrategies,
  tradePctOf,
} = await loadTs('frontend/src/lib/trackRecord.ts')
const { formatPnlPair } = await loadTs('frontend/src/lib/format.ts')
const { fetchFills, FILL_LIMIT, ORD_CHUNK } = await loadTs('frontend/src/lib/fillsQuery.ts')
const { curveGeometry, toPolylinePoints, nearestIndex, VB_W, VB_H, PAD } =
  await loadTs('frontend/src/lib/chartGeometry.ts')

// ---------------------------------------------------------------------------
// 러너
// ---------------------------------------------------------------------------

let pass = 0
let fail = 0

const t = (name, fn) => {
  try {
    fn()
    pass += 1
  } catch (e) {
    fail += 1
    console.error(`실패: ${name}\n  ${e.message}`)
  }
}

const ta = async (name, fn) => {
  try {
    await fn()
    pass += 1
  } catch (e) {
    fail += 1
    console.error(`실패: ${name}\n  ${e.message}`)
  }
}

/** 부동소수 비교 — 지표는 % 라 엄격 비교가 의미 없다. */
const near = (actual, expected, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) < eps, `expected ~${expected}, got ${actual}`)

/** 기본형 sell fill. 필요한 필드만 덮어쓴다. */
const fill = (o = {}) => ({
  side: 'sell',
  qty: 10,
  pnl: 1000,
  avg_buy_price: 10000,
  filled_at: '2026-08-10T01:00:00Z',
  ticker: '005930',
  ord_no: 'A1',
  dry_run: false,
  reason: null,
  strategy_tag: null,
  ...o,
})

// ---------------------------------------------------------------------------
// A. 기본 지표 (§4.2 A)
// ---------------------------------------------------------------------------

// 승 +10000(+10%) · 승 +5000(+5%) · 패 -5000(-5%) — 취득원가는 셋 다 100,000원
const BASIC = [
  fill({ pnl: 10000, filled_at: '2026-08-10T01:00:00Z' }),
  fill({ pnl: 5000, filled_at: '2026-08-11T01:00:00Z' }),
  fill({ pnl: -5000, filled_at: '2026-08-12T01:00:00Z' }),
]

t('A-1 매수는 지표에 들어가지 않는다', () => {
  const withBuys = [
    ...BASIC,
    fill({ side: 'buy', pnl: 0 }),
    fill({ side: 'buy', pnl: null }),
    fill({ side: 'buy', pnl: 99999 }), // 매수에 pnl 이 실려도 무시된다
  ]
  const { metrics } = computeMetrics(withBuys)
  assert.equal(metrics.tradeCount, 3)
  assert.equal(metrics.totalPnlKrw, 10000)
  assert.equal(metrics.nullPnlCount, 0) // 매수의 null 은 "체결가 불명" 이 아니다
})

t('A-2 승률·손익비', () => {
  const { metrics } = computeMetrics(BASIC)
  near(metrics.winRate, (2 / 3) * 100)
  assert.equal(metrics.avgWinKrw, 7500)
  assert.equal(metrics.avgLossKrw, -5000)
  near(metrics.payoffRatio, 1.5)
})

t('A-3 누적 % 의 분모는 취득원가 합 (§1.2.1)', () => {
  const { metrics } = computeMetrics(BASIC)
  near(metrics.totalPnlPct, (10000 / 300000) * 100)
  // 평균 % 는 거래별 % 의 산술평균이지 누적%/건수가 아니다
  near(metrics.avgPnlPct, (10 + 5 - 5) / 3)
  assert.equal(metrics.avgPnlKrw, 3333)
})

// ---------------------------------------------------------------------------
// B. null·경계 (§4.2 B) + 리뷰 차단 회귀
// ---------------------------------------------------------------------------

t('B-4 pnl NULL 매도는 지표에서 빠지고 nullPnlCount 만 오른다', () => {
  const { metrics } = computeMetrics([
    ...BASIC,
    fill({ pnl: null }),
    fill({ pnl: null, ticker: '000660' }),
  ])
  assert.equal(metrics.tradeCount, 3)
  assert.equal(metrics.totalPnlKrw, 10000)
  assert.equal(metrics.nullPnlCount, 2)
})

t('B-5 qty=0(취소 잔재)은 통째로 배제', () => {
  const { metrics } = computeMetrics([
    ...BASIC,
    fill({ qty: 0, pnl: 99999 }),
    fill({ qty: 0, pnl: null }),
  ])
  assert.equal(metrics.tradeCount, 3)
  assert.equal(metrics.totalPnlKrw, 10000)
  assert.equal(metrics.nullPnlCount, 0) // qty=0 은 "체결가 불명" 도 아니다
})

t('B-6 pnl=0 은 승도 패도 아니지만 분모에는 남는다', () => {
  const { metrics } = computeMetrics([fill({ pnl: 0 })])
  assert.equal(metrics.tradeCount, 1)
  assert.equal(metrics.winRate, 0)
  assert.equal(metrics.avgWinKrw, null)
  assert.equal(metrics.avgLossKrw, null)
  assert.equal(metrics.payoffRatio, null)
})

t('B-7 filled_at 파싱 실패는 배제 (§1.10)', () => {
  const { metrics } = computeMetrics([...BASIC, fill({ filled_at: 'not-a-date', pnl: 50000 })])
  assert.equal(metrics.tradeCount, 3)
  assert.equal(metrics.totalPnlKrw, 10000)
  assert.equal(metrics.nullPnlCount, 0)
})

t('B-7b avg_buy_price 가 null 인 거래는 평균 % 의 분모에서도 빠진다', () => {
  // 리뷰 차단(money) 회귀: 분모를 winCount 로 쓰면 avgWinPct 가 2.0 이 아니라 1.0 이 된다.
  const { metrics } = computeMetrics([
    fill({ pnl: 1000, avg_buy_price: null }), // % 계산 불가
    fill({ pnl: 2000, avg_buy_price: 10000, qty: 10 }), // +2%
    fill({ pnl: -1000, avg_buy_price: null }), // % 계산 불가
    fill({ pnl: -3000, avg_buy_price: 10000, qty: 10 }), // -3%
  ])
  assert.equal(metrics.avgWinKrw, 1500) // 원은 전 건으로 나눈다
  near(metrics.avgWinPct, 2.0) // % 는 % 를 만들 수 있었던 건으로만
  assert.equal(metrics.avgLossKrw, -2000)
  near(metrics.avgLossPct, -3.0)
  near(metrics.totalPnlPct, (-1000 / 200000) * 100)
})

t('B-7c avg_buy_price=0 도 같은 경로로 배제된다', () => {
  const { metrics } = computeMetrics([
    fill({ pnl: 500, avg_buy_price: 0 }),
    fill({ pnl: 2000, avg_buy_price: 10000, qty: 10 }),
  ])
  near(metrics.avgWinPct, 2.0)
  assert.equal(metrics.avgWinKrw, 1250)
})

t('B-7d pnl 이 비유한값이면 지표를 오염시키지 않는다 (엔진 settle-day.mjs:125 동형)', () => {
  const { metrics } = computeMetrics([...BASIC, fill({ pnl: NaN }), fill({ pnl: Infinity })])
  assert.equal(metrics.tradeCount, 3)
  assert.equal(metrics.totalPnlKrw, 10000)
  assert.ok(Number.isFinite(metrics.totalPnlPct))
  // 지표에서 빠진 건 배지에 남아야 한다 — null 만 세면 흔적 없이 사라지는 체결이 생긴다
  assert.equal(metrics.nullPnlCount, 2)
})

t('B-7f tradePctOf 가 집계와 표의 유일한 % 정의다', () => {
  assert.equal(tradePctOf(fill({ pnl: 2000, avg_buy_price: 10000, qty: 10 })), 2)
  assert.equal(tradePctOf(fill({ pnl: 1000, avg_buy_price: null })), null)
  assert.equal(tradePctOf(fill({ pnl: 1000, avg_buy_price: 0 })), null)
  assert.equal(tradePctOf(fill({ pnl: null })), null)
  assert.equal(tradePctOf(fill({ pnl: NaN })), null)
  // 문자열 numeric 도 같은 값을 낸다
  assert.equal(tradePctOf(fill({ pnl: '2000', avg_buy_price: '10000', qty: 10 })), 2)
})

t('B-7e numeric 이 문자열로 와도 숫자로 다룬다', () => {
  const { metrics } = computeMetrics([
    fill({ pnl: '1000', avg_buy_price: '10000', qty: 10 }),
    fill({ pnl: '1000', avg_buy_price: '10000', qty: 10 }),
  ])
  assert.equal(metrics.totalPnlKrw, 2000) // 문자열 연결이면 '10001000'
  near(metrics.totalPnlPct, 1)
})

// ---------------------------------------------------------------------------
// C. 드라이런 격리 (§4.2 C · §2 불변식 1)
// ---------------------------------------------------------------------------

/** `.eq()`·`.in()` 호출을 기록하는 최소 PostgREST 스텁. */
function stubClient({ fills = [], orders = [], fillsError = null, ordersError = null } = {}) {
  const calls = []
  const builder = (table, result) => {
    const b = {
      select: () => b,
      order: () => b,
      limit: () => b,
      maybeSingle: () => b,
      eq(col, val) {
        calls.push({ table, op: 'eq', col, val })
        return b
      },
      in(col, vals) {
        calls.push({ table, op: 'in', col, values: [...vals] })
        return b
      },
      then: (res, rej) => Promise.resolve(result).then(res, rej),
    }
    return b
  }
  return {
    calls,
    from(table) {
      if (table === 'fills') return builder('fills', { data: fillsError ? null : fills, error: fillsError })
      if (table === 'orders') return builder('orders', { data: ordersError ? null : orders, error: ordersError })
      // 후보 CK — 수수료율 별도 조회(`fetchCommissionPct`). 행 없음 = 순(추정) 미표시 · 지표와 무관하다.
      if (table === 'settings') return builder('settings', { data: null, error: null })
      throw new Error(`예상치 못한 테이블: ${table}`)
    },
  }
}

await ta('C-8 fills·orders 두 쿼리 모두 dry_run 필터를 건다', async () => {
  const c = stubClient({
    fills: [fill({ ord_no: 'A1' })],
    orders: [
      { ord_no: 'A1', ticker: '005930', reason: 'STOP_LOSS', strategy_tag: 'turtle-20d-breakout' },
    ],
  })
  const { data } = await fetchFills(c, true)
  const eqs = c.calls.filter((x) => x.op === 'eq' && x.col === 'dry_run')
  assert.equal(eqs.length, 2, 'fills·orders 각각 한 번씩 걸려야 한다')
  assert.ok(eqs.every((x) => x.val === true))
  assert.deepEqual(
    eqs.map((x) => x.table).sort(),
    ['fills', 'orders'],
  )
  assert.equal(data.fills[0].reason, 'STOP_LOSS')
  assert.equal(data.fills[0].strategy_tag, 'turtle-20d-breakout')
})

await ta('C-8b 실거래 뷰는 dry_run=false 로 조회한다', async () => {
  const c = stubClient({ fills: [fill()] })
  await fetchFills(c, false)
  const eqs = c.calls.filter((x) => x.op === 'eq' && x.col === 'dry_run')
  assert.equal(eqs.length, 2)
  assert.ok(eqs.every((x) => x.val === false))
})

await ta('C-8c ord_no 는 URL 길이 상한을 피해 청크로 나눠 보낸다', async () => {
  const many = Array.from({ length: ORD_CHUNK * 2 + 1 }, (_, i) =>
    fill({ ord_no: `O${i}`, ticker: `T${i}` }),
  )
  const c = stubClient({ fills: many })
  await fetchFills(c, false)
  const ins = c.calls.filter((x) => x.op === 'in')
  assert.equal(ins.length, 3)
  assert.ok(ins.every((x) => x.values.length <= ORD_CHUNK))
  // ★ 개수만 보면 slice 의 off-by-one(ord_no 유실)이 그대로 통과한다 — 값을 대조한다
  assert.deepEqual(
    ins.flatMap((x) => x.values).sort(),
    many.map((f) => f.ord_no).sort(),
  )
})

await ta('C-8d orders 실패는 지표를 죽이지 않고 신호로만 남는다', async () => {
  const c = stubClient({ fills: [fill()], ordersError: { message: 'boom' } })
  const { data, error } = await fetchFills(c, false)
  assert.equal(error, null)
  assert.equal(data.ordersJoinFailed, true)
  assert.equal(data.fills[0].reason, null)
  assert.equal(computeMetrics(data.fills).metrics.totalPnlKrw, 1000) // 숫자는 멀쩡하다
})

await ta('C-8e fills 실패는 전체 실패로 올린다', async () => {
  const c = stubClient({ fillsError: { message: 'down' } })
  const { data, error } = await fetchFills(c, false)
  assert.equal(data, null)
  assert.equal(error.message, 'down')
})

await ta('C-8f 상한 도달은 배열 길이가 아니라 명시 플래그로 전달된다 (§2 불변식 10)', async () => {
  const full = Array.from({ length: FILL_LIMIT }, (_, i) => fill({ ord_no: `O${i}` }))
  const { data } = await fetchFills(stubClient({ fills: full }), false)
  assert.equal(data.limitReached, true)

  const few = await fetchFills(stubClient({ fills: [fill()] }), false)
  assert.equal(few.data.limitReached, false)

  const none = await fetchFills(stubClient({ fills: [] }), false)
  assert.equal(none.data.limitReached, false)
  assert.deepEqual(none.data.fills, [])
})

await ta('C-8g 같은 ODNO 라도 종목이 다르면 사유가 섞이지 않는다', async () => {
  const c = stubClient({
    fills: [fill({ ord_no: 'DUP', ticker: '005930' }), fill({ ord_no: 'DUP', ticker: '000660' })],
    orders: [
      { ord_no: 'DUP', ticker: '005930', reason: 'TAKE_PROFIT', strategy_tag: 's1' },
      { ord_no: 'DUP', ticker: '000660', reason: 'STOP_LOSS', strategy_tag: 's2' },
    ],
  })
  const { data } = await fetchFills(c, false)
  assert.equal(data.fills.find((f) => f.ticker === '005930').reason, 'TAKE_PROFIT')
  assert.equal(data.fills.find((f) => f.ticker === '000660').reason, 'STOP_LOSS')
})

// ---------------------------------------------------------------------------
// D. MDD 곡선 (§4.2 D)
// ---------------------------------------------------------------------------

const at = (day, pnl) =>
  fill({ pnl, filled_at: `2026-08-${String(day).padStart(2, '0')}T01:00:00Z` })

t('D-9 peak → trough 최대 낙폭', () => {
  // 누적: +10000 → +4000 → +9000 → -1000 → +2000 · peak 10000 · trough -1000
  const { metrics, curve } = computeMetrics([
    at(10, 10000),
    at(11, -6000),
    at(12, 5000),
    at(13, -10000),
    at(14, 3000),
  ])
  assert.equal(metrics.mddKrw, -11000)
  assert.deepEqual(
    curve.map((p) => p.cumPnl),
    [10000, 4000, 9000, -1000, 2000],
  )
})

t('D-9b 곡선은 입력 순서와 무관하게 filled_at 오름차순', () => {
  const { curve } = computeMetrics([at(14, 3000), at(10, 10000), at(12, 5000)])
  assert.deepEqual(
    curve.map((p) => p.cumPnl),
    [10000, 15000, 18000],
  )
})

t('D-10 단조 증가면 MDD 는 0', () => {
  const { metrics } = computeMetrics([at(10, 1000), at(11, 2000), at(12, 3000)])
  assert.equal(metrics.mddKrw, 0)
})

t('D-11 첫 거래가 손실이면 원점 대비 손실이 MDD', () => {
  const { metrics } = computeMetrics([at(10, -8000)])
  assert.equal(metrics.mddKrw, -8000)
})

t('D-11b MDD 0 은 -0 이 아니다 (세션 2 의 `mdd < 0` 색 분기)', () => {
  const { metrics } = computeMetrics([at(10, 1000)])
  assert.ok(Object.is(metrics.mddKrw, 0), '-0 이면 색 분기가 뒤집힌다')
})

t('D-12 MDD 구간의 peak·trough 가 곡선 인덱스를 가리킨다', () => {
  const { curve, mddRange, metrics } = computeMetrics([
    at(10, 10000),
    at(11, -6000),
    at(12, 5000),
    at(13, -10000),
    at(14, 3000),
  ])
  // 고점은 index 0(+10000), 저점은 index 3(-1000)
  assert.deepEqual(mddRange, { peakIndex: 0, troughIndex: 3 })
  assert.equal(curve[mddRange.peakIndex].cumPnl - curve[mddRange.troughIndex].cumPnl, -metrics.mddKrw)
})

t('D-12b 낙폭이 없으면 구간도 없다', () => {
  assert.equal(computeMetrics([at(10, 1000), at(11, 2000)]).mddRange, null)
  assert.equal(computeMetrics([]).mddRange, null)
})

t('D-12c 첫 거래가 손실이면 고점은 원점(-1)이다', () => {
  // 곡선 위에 대응하는 점이 없다 — 화면이 마커를 y=0 에 놓을지 생략할지 가르는 신호
  const { mddRange } = computeMetrics([at(10, -8000), at(11, 2000)])
  assert.deepEqual(mddRange, { peakIndex: -1, troughIndex: 0 })
})

// ---------------------------------------------------------------------------
// E. 30일 자름 (§4.2 E · §1.3)
// ---------------------------------------------------------------------------

t('E-12 30일 경계 — 롤링 720시간 창', () => {
  const now = Date.parse('2026-08-19T00:30:00Z') // KST 09:30
  const inside = fill({ filled_at: '2026-07-20T00:40:00Z' }) // 컷오프 10분 뒤
  const outside = fill({ filled_at: '2026-07-20T00:20:00Z' }) // 컷오프 10분 전
  const broken = fill({ filled_at: 'nope' })
  const kept = filterLast30Days([inside, outside, broken], now)
  assert.equal(kept.length, 1)
  assert.equal(kept[0].filled_at, '2026-07-20T00:40:00Z')
})

// ---------------------------------------------------------------------------
// F. 월별 그룹핑 (§4.2 F · §1.9)
// ---------------------------------------------------------------------------

t('F-13 월 경계는 KST — UTC 8/31 23:00 은 9월이다', () => {
  assert.equal(kstDate('2026-08-31T23:00:00Z'), '2026-09-01')
  const rows = computeMonthly([fill({ filled_at: '2026-08-31T23:00:00Z' })])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].month, '2026-09')
})

t('F-14 여러 달의 지표가 각 달 안에서만 집계된다', () => {
  const rows = computeMonthly([
    fill({ filled_at: '2026-06-10T01:00:00Z', pnl: 1000 }),
    fill({ filled_at: '2026-06-20T01:00:00Z', pnl: -3000 }),
    fill({ filled_at: '2026-08-05T01:00:00Z', pnl: 2000 }),
    fill({ filled_at: '2026-08-06T01:00:00Z', pnl: 4000 }),
    fill({ filled_at: '2026-08-07T01:00:00Z', pnl: null }), // 배제
  ])
  const by = Object.fromEntries(rows.map((r) => [r.month, r]))
  assert.equal(by['2026-06'].tradeCount, 2)
  assert.equal(by['2026-06'].totalPnlKrw, -2000)
  near(by['2026-06'].winRate, 50)
  near(by['2026-06'].totalPnlPct, (-2000 / 200000) * 100)
  assert.equal(by['2026-08'].tradeCount, 2)
  assert.equal(by['2026-08'].totalPnlKrw, 6000)
  near(by['2026-08'].winRate, 100)
})

t('F-15 매매가 없던 달은 행이 생기지 않는다', () => {
  const rows = computeMonthly([
    fill({ filled_at: '2026-06-10T01:00:00Z' }),
    fill({ filled_at: '2026-08-10T01:00:00Z' }),
  ])
  assert.deepEqual(
    rows.map((r) => r.month),
    ['2026-08', '2026-06'],
  )
})

t('F-16 최신 월이 위 (§1.9 내림차순)', () => {
  const rows = computeMonthly([
    fill({ filled_at: '2026-07-10T01:00:00Z' }),
    fill({ filled_at: '2026-09-10T01:00:00Z' }),
    fill({ filled_at: '2026-08-10T01:00:00Z' }),
  ])
  assert.deepEqual(
    rows.map((r) => r.month),
    ['2026-09', '2026-08', '2026-07'],
  )
})

t('F-16b 월별도 같은 배제 규칙을 쓴다 (qty=0 · 매수 · 파싱 실패)', () => {
  const rows = computeMonthly([
    fill({ filled_at: '2026-08-10T01:00:00Z', pnl: 1000 }),
    fill({ filled_at: '2026-08-11T01:00:00Z', qty: 0, pnl: 9999 }),
    fill({ filled_at: '2026-08-12T01:00:00Z', side: 'buy', pnl: 9999 }),
    fill({ filled_at: 'broken', pnl: 9999 }),
  ])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].tradeCount, 1)
  assert.equal(rows[0].totalPnlKrw, 1000)
})

// ---------------------------------------------------------------------------
// G. 원+% 병기 포맷 (§4.2 G · §1.10)
// ---------------------------------------------------------------------------

t('G-17 양수는 부호·콤마·소수 2자리', () => {
  assert.deepEqual(formatPnlPair(1234000, 3.45), { line1: '+1,234,000원', line2: '+3.45%' })
})

t('G-18 0 은 부호 없이', () => {
  assert.deepEqual(formatPnlPair(0, 0), { line1: '0원', line2: '0.00%' })
})

t('G-19 둘 다 null 이면 대시', () => {
  assert.deepEqual(formatPnlPair(null, null), { line1: '—', line2: '—' })
})

t('G-19b 음수는 유니코드 마이너스(U+2212) 로 통일 — 두 줄이 같은 글리프', () => {
  const r = formatPnlPair(-23000, -1.05)
  assert.equal(r.line1, '−23,000원')
  assert.equal(r.line2, '−1.05%')
})

t('G-19c 한쪽만 null 이면 그쪽만 대시', () => {
  assert.deepEqual(formatPnlPair(1000, null), { line1: '+1,000원', line2: '—' })
  assert.deepEqual(formatPnlPair(null, 1.5), { line1: '—', line2: '+1.50%' })
})

// ---------------------------------------------------------------------------
// H. 빈 상태 (§4.2 H · §1.11 · §2 불변식 9)
// ---------------------------------------------------------------------------

t('H-20 매매가 없으면 전 지표가 null 이다 — 0 이 아니라', () => {
  const { metrics, curve } = computeMetrics([])
  for (const k of [
    'totalPnlKrw',
    'totalPnlPct',
    'tradeCount',
    'winRate',
    'avgPnlPct',
    'avgPnlKrw',
    'avgWinKrw',
    'avgWinPct',
    'avgLossKrw',
    'avgLossPct',
    'payoffRatio',
    'mddKrw',
  ]) {
    assert.equal(metrics[k], null, `${k} 가 null 이 아니다: ${metrics[k]}`)
  }
  assert.equal(metrics.nullPnlCount, 0) // 건수만 정수
  assert.deepEqual(curve, [])
})

t('H-20b 매도가 전부 pnl NULL 이어도 지표는 null 이고 배지 건수만 남는다', () => {
  const { metrics } = computeMetrics([fill({ pnl: null }), fill({ pnl: null })])
  assert.equal(metrics.totalPnlKrw, null)
  assert.equal(metrics.tradeCount, null)
  assert.equal(metrics.nullPnlCount, 2)
})

t('H-21 월별은 빈 배열을 낸다 (안내 문구는 컴포넌트 몫)', () => {
  assert.deepEqual(computeMonthly([]), [])
  assert.deepEqual(computeMonthly([fill({ side: 'buy' })]), [])
})

// ---------------------------------------------------------------------------
// I. 체결 이력 표 (§1.6 ③ · 세션 3)
// ---------------------------------------------------------------------------

t('I-22 최신 체결이 위 · 상한만큼만', () => {
  const rows = recentSells(
    [at(10, 1000), at(14, 2000), at(12, 3000), at(11, 4000)],
    2,
  )
  assert.deepEqual(
    rows.map((r) => r.filled_at.slice(0, 10)),
    ['2026-08-14', '2026-08-12'],
  )
})

t('I-23 매수는 표에 없다 — 손익 칸이 비는 행으로 이력이 흐려진다', () => {
  const rows = recentSells([fill({ side: 'buy' }), fill({ side: 'sell' })])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].side, 'sell')
})

t('I-24 pnl 불명 매도는 표에 남는다 (배지 건수와 표가 서로를 설명한다)', () => {
  const rows = recentSells([fill({ pnl: null })])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].pnl, null)
})

t('I-25 qty=0·filled_at 파싱 실패는 제외 (체결이 아니거나 시간축이 없다)', () => {
  const rows = recentSells([fill({ qty: 0 }), fill({ filled_at: 'nope' }), fill()])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].qty, 10)
})

t('I-26 기본 상한은 20건', () => {
  const many = Array.from({ length: 30 }, (_, i) => at(10, 1000 + i))
  assert.equal(recentSells(many).length, 20)
  assert.deepEqual(recentSells([]), [])
})

t('I-27 입력 배열을 뒤집지 않는다 (같은 배열을 집계도 쓴다)', () => {
  const input = [at(10, 1000), at(14, 2000)]
  const before = input.map((f) => f.filled_at)
  recentSells(input)
  assert.deepEqual(input.map((f) => f.filled_at), before)
})

// ---------------------------------------------------------------------------
// K. 전략별 성과 (T-1b §1.2~1.4)
// ---------------------------------------------------------------------------

// 후보 CY — 카드 축은 strategy_key 다(태그 원문 아님). 태그에는 종목마다 다른 지표 숫자를 일부러 넣는다.
let tagSeq = 0
const tagged = (key, pnl, extra = {}) =>
  fill({
    strategy_key: key,
    strategy_tag: key ? `UPTREND · 20일선 +${(tagSeq++ % 7) + 0.5}%` : null,
    pnl,
    ord_no: `O${Math.random()}`,
    ...extra,
  })

t('K-37 카드는 전체 → 전략 이름순 고정 (성과순 아님)', () => {
  const rows = summarizeStrategies([
    tagged('zeta', 5000),
    tagged('alpha', 1000),
    tagged('mid', 90000), // 성과가 제일 좋아도 순서는 이름순이다
  ])
  assert.deepEqual(
    rows.map((r) => r.label),
    ['전체', 'alpha', 'mid', 'zeta'],
  )
  assert.equal(rows[0].selection.kind, 'all')
})

t('K-38 각 카드의 값이 그 전략만의 집계와 같다', () => {
  const fills = [
    tagged('a', 10000, { avg_buy_price: 10000, qty: 10 }), // +10%
    tagged('a', -5000, { avg_buy_price: 10000, qty: 10 }), // -5%
    tagged('b', 20000, { avg_buy_price: 10000, qty: 10 }),
  ]
  const rows = summarizeStrategies(fills)
  const by = Object.fromEntries(rows.map((r) => [r.label, r]))
  assert.equal(by['전체'].totalPnlKrw, 25000)
  assert.equal(by['전체'].tradeCount, 3)
  assert.equal(by['a'].totalPnlKrw, 5000)
  assert.equal(by['a'].tradeCount, 2)
  near(by['a'].totalPnlPct, (5000 / 200000) * 100)
  assert.equal(by['b'].totalPnlKrw, 20000)
  assert.equal(by['b'].tradeCount, 1)
})

t('K-39 미분류는 있을 때만, 그리고 마지막에', () => {
  const withNull = summarizeStrategies([tagged('a', 1000), tagged(null, 2000)])
  assert.deepEqual(
    withNull.map((r) => r.label),
    ['전체', 'a', '미분류'],
  )
  assert.equal(withNull[2].totalPnlKrw, 2000)

  const without = summarizeStrategies([tagged('a', 1000)])
  assert.deepEqual(
    without.map((r) => r.label),
    ['전체', 'a'],
  )
})

t('K-40 지표에 안 들어가는 체결은 카드도 만들지 않는다', () => {
  // 매수만 있는 태그 · qty=0 · pnl 불명 — 전부 유효 거래가 아니다
  const rows = summarizeStrategies([
    tagged('buyonly', 0, { side: 'buy' }),
    tagged('cancelled', 5000, { qty: 0 }),
    tagged('unpriced', null),
    tagged('real', 1000),
  ])
  assert.deepEqual(
    rows.map((r) => r.label),
    ['전체', 'real'],
  )
})

t('K-41 filterByStrategy 가 올바른 부분집합을 낸다', () => {
  const fills = [tagged('a', 1000), tagged('b', 2000), tagged(null, 3000)]
  assert.equal(filterByStrategy(fills, { kind: 'all' }).length, 3)
  assert.equal(filterByStrategy(fills, { kind: 'tag', tag: 'key:a' }).length, 1)
  assert.equal(filterByStrategy(fills, { kind: 'tag', tag: 'key:없는키' }).length, 0)
  const un = filterByStrategy(fills, { kind: 'untagged' })
  assert.equal(un.length, 1)
  assert.equal(un[0].pnl, 3000)
})

t('K-44 ★ CY — 지표 숫자가 다른 태그도 한 카드로 묶인다(키 없는 옛 체결은 국면 · 전략 기록 없음)', () => {
  const old = (tag, pnl) => fill({ strategy_tag: tag, pnl, ord_no: `O${Math.random()}` })
  const rows = summarizeStrategies([
    old('UPTREND · 20일선 +2.1% · 5일 +1.5%', 1000),
    old('UPTREND · 20일선 +4.8% · 5일 +3.2%', 2000),
    tagged('rsi2-pullback', 500),
  ], [{ strategy_key: 'rsi2-pullback', display_name: 'RSI(2) 눌림목' }])
  assert.deepEqual(rows.map((r) => r.label), ['전체', 'RSI(2) 눌림목', '상승장 · 전략 기록 없음'])
  assert.equal(rows[2].totalPnlKrw, 3000)
  assert.equal(rows[2].tradeCount, 2)
})

t('K-42 빈 입력 → 전체 카드 하나, 값은 전부 null', () => {
  const rows = summarizeStrategies([])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].label, '전체')
  assert.equal(rows[0].totalPnlKrw, null)
  assert.equal(rows[0].tradeCount, null)
})

t('K-43 선택 비교·키가 태그를 구분한다', () => {
  assert.ok(sameSelection({ kind: 'all' }, { kind: 'all' }))
  assert.ok(sameSelection({ kind: 'tag', tag: 'a' }, { kind: 'tag', tag: 'a' }))
  assert.ok(!sameSelection({ kind: 'tag', tag: 'a' }, { kind: 'tag', tag: 'b' }))
  assert.ok(!sameSelection({ kind: 'all' }, { kind: 'untagged' }))
  // 키는 서로 겹치지 않는다 — 태그가 'all' 이나 'untagged' 라도
  assert.notEqual(selectionKey({ kind: 'tag', tag: 'all' }), selectionKey({ kind: 'all' }))
  assert.notEqual(
    selectionKey({ kind: 'tag', tag: 'untagged' }),
    selectionKey({ kind: 'untagged' }),
  )
})

// ---------------------------------------------------------------------------
// J. 곡선 좌표 (§1.6 ③ · 세션 3)
//    fills 0건 동안에는 화면으로 확인할 수 없다 — y 반전을 틀리면 번 것이 잃은 것처럼 그려진다.
// ---------------------------------------------------------------------------

t('J-28 값이 클수록 y 가 작다 (SVG 는 아래로 증가한다)', () => {
  const { curve, mddRange } = computeMetrics([at(10, 1000), at(11, 5000), at(12, -3000)])
  const { points } = curveGeometry(curve, mddRange)
  // 누적 1000 → 6000 → 3000. 최고점(6000)이 화면에서 가장 위여야 한다.
  assert.ok(points[1].y < points[0].y, '더 번 지점이 아래로 갔다 — y 반전 오류')
  assert.ok(points[1].y < points[2].y)
  assert.ok(points[2].y < points[0].y) // 누적 3000 > 1000
})

t('J-29 모든 점이 viewBox 안에 있다', () => {
  const { curve, mddRange } = computeMetrics([at(10, -50000), at(11, 120000), at(12, -3000)])
  const { points, zeroY } = curveGeometry(curve, mddRange)
  for (const p of points) {
    assert.ok(p.x >= PAD - 0.001 && p.x <= VB_W - PAD + 0.001, `x 이탈: ${p.x}`)
    assert.ok(p.y >= PAD - 0.001 && p.y <= VB_H - PAD + 0.001, `y 이탈: ${p.y}`)
  }
  assert.ok(zeroY >= 0 && zeroY <= VB_H)
})

t('J-30 본전선은 이익/손실 구간 사이에 놓인다', () => {
  const { curve, mddRange } = computeMetrics([at(10, -5000), at(11, 10000)])
  const { points, zeroY } = curveGeometry(curve, mddRange)
  // 누적 -5000(손실) → +5000(이익)
  assert.ok(points[0].y > zeroY, '손실 지점이 본전선 위에 있다')
  assert.ok(points[1].y < zeroY, '이익 지점이 본전선 아래에 있다')
})

t('J-31 전 구간이 이익이어도 본전선이 보인다', () => {
  const { curve, mddRange } = computeMetrics([at(10, 1000), at(11, 2000)])
  const { points, zeroY } = curveGeometry(curve, mddRange)
  assert.ok(zeroY <= VB_H && zeroY >= 0)
  assert.ok(points.every((p) => p.y < zeroY), '이익인데 본전선 아래로 안 갔다')
})

t('J-32 x 는 시간 비례다 — 쉰 기간이 넓게 벌어진다', () => {
  // 8/10, 8/11, 8/31: 앞 두 건은 하루, 뒤는 20일 간격
  const { curve, mddRange } = computeMetrics([at(10, 1000), at(11, 1000), at(31, 1000)])
  const { points } = curveGeometry(curve, mddRange)
  const gap1 = points[1].x - points[0].x
  const gap2 = points[2].x - points[1].x
  assert.ok(gap2 > gap1 * 15, `시간 비례가 아니다: ${gap1} vs ${gap2}`)
})

t('J-33 체결이 한 건이면 가운데 점 하나', () => {
  const { curve, mddRange } = computeMetrics([at(10, 1000)])
  const g = curveGeometry(curve, mddRange)
  assert.equal(g.single, true)
  assert.equal(g.points[0].x, VB_W / 2)
})

t('J-33b 같은 시각 체결만 있으면 선을 그리지 않는다 (0 나눗셈)', () => {
  const same = [fill({ pnl: 1000, ord_no: 'A' }), fill({ pnl: 2000, ord_no: 'B' })]
  const { curve, mddRange } = computeMetrics(same)
  const g = curveGeometry(curve, mddRange)
  assert.equal(g.single, true)
  assert.ok(g.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)))
})

t('J-34 MDD 마커가 고점·저점에 놓인다', () => {
  const { curve, mddRange } = computeMetrics([at(10, 10000), at(11, -6000), at(12, 5000)])
  const g = curveGeometry(curve, mddRange)
  assert.deepEqual(g.peak, g.points[0]) // 누적 10000 이 고점
  assert.deepEqual(g.trough, g.points[1]) // 누적 4000 이 저점
})

t('J-34b 첫 거래가 손실이면 고점 마커가 본전선 위에 온다', () => {
  const { curve, mddRange } = computeMetrics([at(10, -8000), at(11, 3000)])
  const g = curveGeometry(curve, mddRange)
  assert.equal(g.peak.y, g.zeroY, '원점 고점인데 본전선에 안 놓였다')
})

t('J-35 빈 곡선은 점을 내지 않는다', () => {
  const g = curveGeometry([], null)
  assert.deepEqual(g.points, [])
  assert.equal(g.peak, null)
  assert.equal(toPolylinePoints(g.points), '')
})

t('L-44 y축 눈금은 최대·0·최소 셋이고 곡선 범위 안에 있다', () => {
  const { curve, mddRange } = computeMetrics([at(10, 10000), at(11, -25000), at(12, 5000)])
  const { yTicks, zeroY } = curveGeometry(curve, mddRange)
  assert.deepEqual(yTicks.map((t) => t.value).sort((a, b) => a - b), [-15000, 0, 10000])
  for (const t of yTicks) {
    assert.ok(t.pos >= PAD - 0.001 && t.pos <= VB_H - PAD + 0.001, `눈금 이탈: ${t.pos}`)
  }
  // 0 눈금은 본전선과 같은 자리다
  assert.equal(yTicks.find((t) => t.value === 0).pos, zeroY)
  // 큰 값은 축약된다 — 전체 자릿수는 140px 높이에서 곡선을 덮는다
  assert.equal(yTicks.find((t) => t.value === 10000).label, '+10K')
})

t('L-44b 전 구간 이익이면 음수 눈금이 없다 (0 과 겹치는 라벨을 만들지 않는다)', () => {
  const { curve, mddRange } = computeMetrics([at(10, 1000), at(11, 2000)])
  const { yTicks } = curveGeometry(curve, mddRange)
  assert.deepEqual(yTicks.map((t) => t.value), [3000, 0])
})

t('L-45 x축 눈금은 첫·마지막 체결일 (KST MM-DD)', () => {
  const { curve, mddRange } = computeMetrics([at(10, 1000), at(14, 2000), at(12, 3000)])
  const { xTicks } = curveGeometry(curve, mddRange)
  assert.deepEqual(xTicks.map((t) => t.label), ['08-10', '08-14'])
})

t('L-45b UTC 자정 근처는 KST 로 찍힌다', () => {
  // 2026-08-31T23:00Z = KST 09-01
  const { curve, mddRange } = computeMetrics([
    fill({ filled_at: '2026-08-31T23:00:00Z', pnl: 1000, ord_no: 'X1' }),
    fill({ filled_at: '2026-09-02T01:00:00Z', pnl: 1000, ord_no: 'X2' }),
  ])
  const { xTicks } = curveGeometry(curve, mddRange)
  assert.deepEqual(xTicks.map((t) => t.label), ['09-01', '09-02'])
})

t('L-46 커서는 가까운 데이터 점으로 스냅한다 (보간하지 않는다)', () => {
  const { curve, mddRange } = computeMetrics([at(10, 1000), at(20, 1000), at(30, 1000)])
  const { points } = curveGeometry(curve, mddRange)
  // 첫 점과 둘째 점 사이 — 40% 지점이면 첫 점이 가깝다
  const mid = points[0].x + (points[1].x - points[0].x) * 0.4
  assert.equal(nearestIndex(points, mid), 0)
  const mid2 = points[0].x + (points[1].x - points[0].x) * 0.6
  assert.equal(nearestIndex(points, mid2), 1)
})

t('L-47 양 끝을 넘어가면 첫 점·마지막 점에 붙는다', () => {
  const { curve, mddRange } = computeMetrics([at(10, 1000), at(20, 1000)])
  const { points } = curveGeometry(curve, mddRange)
  assert.equal(nearestIndex(points, -9999), 0)
  assert.equal(nearestIndex(points, 99999), points.length - 1)
})

t('L-48 점이 하나면 어디를 가리켜도 그 점', () => {
  const { curve, mddRange } = computeMetrics([at(10, 1000)])
  const { points } = curveGeometry(curve, mddRange)
  assert.equal(nearestIndex(points, 0), 0)
  assert.equal(nearestIndex(points, VB_W), 0)
})

t('L-49 빈 곡선은 스냅할 점이 없다', () => {
  assert.equal(nearestIndex([], 100), null)
  const g = curveGeometry([], null)
  assert.deepEqual(g.yTicks, [])
  assert.deepEqual(g.xTicks, [])
})

t('L-50 곡선 점이 그 거래의 손익·종목을 들고 있다 (툴팁이 읽는다)', () => {
  const { curve } = computeMetrics([
    fill({ filled_at: '2026-08-10T01:00:00Z', pnl: 1000, ticker: '005930', ord_no: 'A' }),
    fill({ filled_at: '2026-08-11T01:00:00Z', pnl: -400, ticker: '000660', ord_no: 'B' }),
  ])
  assert.deepEqual(
    curve.map((p) => [p.ticker, p.pnl, p.cumPnl]),
    [
      ['005930', 1000, 1000],
      ['000660', -400, 600],
    ],
  )
})

t('J-36 polyline 속성은 좌표쌍 문자열이다', () => {
  const { curve, mddRange } = computeMetrics([at(10, 1000), at(11, 2000)])
  const str = toPolylinePoints(curveGeometry(curve, mddRange).points)
  assert.ok(/^[0-9.]+,[0-9.]+ [0-9.]+,[0-9.]+$/.test(str), str)
})

// ---------------------------------------------------------------------------

console.log(`\n${pass}건 통과${fail ? ` · ${fail}건 실패` : ''}`)
process.exit(fail ? 1 : 0)
