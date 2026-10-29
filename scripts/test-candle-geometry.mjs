#!/usr/bin/env node
/**
 * candleGeometry 회귀 테스트 — 스펙 §4.
 *
 *   node scripts/test-candle-geometry.mjs
 *
 * 네트워크·계좌·Supabase 불필요(완전 오프라인). 선행 빌드도 없다.
 * esbuild 로 `.ts` 를 메모리에서 import — 임시 파일·빌드 산출물 안 남긴다.
 * (test-track-record.mjs 와 동일한 관습)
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

/** `.ts` 를 타입만 벗겨 data URL 로 import 한다. 임시 파일도 빌드 산출물도 남기지 않는다. */
async function loadTs(rel) {
  const src = readFileSync(join(ROOT, rel), 'utf8')
  const { code } = esbuild.transformSync(src, { loader: 'ts', format: 'esm', target: 'es2022' })
  const b64 = Buffer.from(code, 'utf8').toString('base64')
  return import(`data:text/javascript;base64,${b64}`)
}

/**
 * 두 사본을 모두 import 한다(§1.8 A안 · §세션 3 회귀 강화).
 * 같은 케이스를 각 사본에 대해 실행하므로 "23케이스 × 2사본 = 46통과".
 * 사본이 어긋나면 → 실패 케이스가 걸린다.
 */
const web = await loadTs('frontend/src/lib/candleGeometry.ts')
const gui = await loadTs('gui/renderer/src/shared/lib/candleGeometry.ts')

/** 현재 실행 중인 사본 — 케이스가 이 값을 읽어 export를 가져간다 */
let current = web

// 상수는 두 사본이 같아야 하므로 web 에서 한 번만 꺼낸다
const {
  candleGeometry: _wCandleGeometry,
  sma: _wSma,
  CANDLE_LIMIT,
  MA_WINDOWS,
  CVB_W,
  CVB_H,
  PRICE_H,
  VOL_H,
  PAD,
  PAD_RIGHT,
} = web

/** 현재 사본의 candleGeometry 를 호출하는 래퍼 — 케이스가 current를 통해 쓴다 */
function candleGeometry(...args) { return current.candleGeometry(...args) }
function sma(...args) { return current.sma(...args) }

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

const near = (actual, expected, eps = 1e-6) =>
  assert.ok(
    Math.abs(actual - expected) < eps,
    `expected ~${expected}, got ${actual}`,
  )

// ---------------------------------------------------------------------------
// 픽스처 생성
// ---------------------------------------------------------------------------

/** 기본 캔들 객체. 필요한 필드만 덮어쓴다. */
const candle = (o = {}) => ({
  ticker: '005930',
  period: 'D',
  date: '20260101',
  open: 10000,
  high: 11000,
  low:  9000,
  close: 10500,
  volume: 1000000,
  ...o,
})

/**
 * n 개의 캔들 배열(오래된 것부터). close 가 선형 증가(10000, 10100, ...).
 * 기본값: 양봉(open < close)
 */
function makeCandles(n, startClose = 10000, step = 100) {
  return Array.from({ length: n }, (_, i) => candle({
    date: String(20260100 + i + 1).padStart(8, '0'),
    open:  startClose + i * step - step * 0.3,  // open이 close보다 낮다(양봉)
    close: startClose + i * step,
    high:  startClose + i * step + step * 0.5,
    low:   startClose + i * step - step * 0.6,
    volume: 1000000 + i * 10000,
  }))
}

// ---------------------------------------------------------------------------
// §4.1 candleGeometry: 양봉/음봉 좌표
// ---------------------------------------------------------------------------

t('양봉: close >= open → bullish=true', () => {
  const cs = [candle({ open: 10000, close: 10500, high: 11000, low: 9500 })]
  const geo = candleGeometry(cs, 1, 'D')
  assert.equal(geo.empty, false)
  assert.equal(geo.candles[0].bullish, true)
})

t('음봉: close < open → bullish=false', () => {
  const cs = [candle({ open: 10500, close: 10000, high: 11000, low: 9500 })]
  const geo = candleGeometry(cs, 1, 'D')
  assert.equal(geo.candles[0].bullish, false)
})

t('도지봉(open=close): bodyH >= 1 (최소 1px)', () => {
  const cs = [candle({ open: 10000, close: 10000, high: 11000, low: 9000 })]
  const geo = candleGeometry(cs, 1, 'D')
  assert.ok(geo.candles[0].bodyH >= 1, `bodyH=${geo.candles[0].bodyH}`)
})

// ---------------------------------------------------------------------------
// §4.1 SVG y축 반전 검증: 고가일수록 y가 작아야 한다(화면 위)
// ---------------------------------------------------------------------------

t('고가(high)가 저가(low)보다 y가 작다 — SVG y 반전 확인', () => {
  const cs = [candle({ open: 10000, close: 10500, high: 12000, low: 8000 })]
  const geo = candleGeometry(cs, 1, 'D')
  const c = geo.candles[0]
  // highY < lowY: 고가가 화면 위(y 작음)
  assert.ok(c.highY < c.lowY, `highY(${c.highY}) should be < lowY(${c.lowY})`)
})

t('양봉: bodyY(top) < bodyY+bodyH(bottom) — 몸통 상단이 하단보다 위', () => {
  const cs = [candle({ open: 10000, close: 10500, high: 11000, low: 9000 })]
  const geo = candleGeometry(cs, 1, 'D')
  const c = geo.candles[0]
  assert.ok(c.bodyY >= 0, `bodyY should be >= 0, got ${c.bodyY}`)
  assert.ok(c.bodyH > 0, `bodyH should be > 0`)
  // 양봉 몸통: 상단=close 좌표(y 작음), 하단=open 좌표(y 큼)
  // bodyY는 py(max(open,close))로, bodyY < PRICE_H
  assert.ok(c.bodyY < CVB_H, `bodyY(${c.bodyY}) should be < CVB_H(${CVB_H})`)
})

// ---------------------------------------------------------------------------
// §4.1 y축 범위에 손절선·익절선 포함(§2 불변식 5)
// ---------------------------------------------------------------------------

t('손절선이 low보다 낮으면 y축이 확장된다 — 손절선이 화면 밖으로 잘리지 않는다', () => {
  // 캔들 가격대: 10000~11000. 손절선 8000 (low보다 낮다)
  const cs = [candle({ open: 10000, close: 10500, high: 11000, low: 10000 })]
  const geo = candleGeometry(cs, 1, 'D', 8000)

  // 손절선 y가 PRICE_H - PAD 안에 있어야 한다(잘리지 않음)
  const stopLine = geo.hLines.find((h) => h.kind === 'stop')
  assert.ok(stopLine != null, '손절선 hLine 이 없다')
  assert.ok(stopLine.y <= PRICE_H - PAD, `손절선 y(${stopLine.y})가 가격 영역 밖: PRICE_H-PAD=${PRICE_H - PAD}`)
  assert.ok(stopLine.y >= PAD, `손절선 y(${stopLine.y})가 PAD(${PAD})보다 위`)
})

t('익절선이 high보다 높으면 y축이 확장된다', () => {
  const cs = [candle({ open: 10000, close: 10500, high: 11000, low: 9000 })]
  const geo = candleGeometry(cs, 1, 'D', null, 15000)

  const tpLine = geo.hLines.find((h) => h.kind === 'tp')
  assert.ok(tpLine != null, '익절선 hLine 이 없다')
  assert.ok(tpLine.y >= PAD, `익절선 y(${tpLine.y})가 PAD(${PAD})보다 위`)
})

// ---------------------------------------------------------------------------
// §4.1 거래량 영역이 가격 영역과 분리
// ---------------------------------------------------------------------------

t('거래량 막대는 PRICE_H(가격 경계) 아래에만 위치한다', () => {
  const cs = makeCandles(5)
  const geo = candleGeometry(cs, 5, 'D')
  for (const v of geo.volumes) {
    assert.ok(v.y >= PRICE_H, `거래량 막대 y(${v.y})가 PRICE_H(${PRICE_H})보다 위`)
    assert.ok(v.y + v.h <= CVB_H, `거래량 막대가 CVB_H(${CVB_H})를 넘는다: y=${v.y}, h=${v.h}`)
  }
})

t('캔들 몸통은 PRICE_H(가격 경계) 위에만 위치한다', () => {
  const cs = makeCandles(5)
  const geo = candleGeometry(cs, 5, 'D')
  for (const c of geo.candles) {
    assert.ok(c.bodyY >= 0, `bodyY(${c.bodyY}) < 0`)
    assert.ok(c.bodyY + c.bodyH <= PRICE_H + 1, `캔들이 PRICE_H(${PRICE_H})를 넘는다: bodyY=${c.bodyY}, bodyH=${c.bodyH}`)
  }
})

// ---------------------------------------------------------------------------
// §4.2 이평선이 표시 구간 밖 봉으로 계산된다(§2 불변식 3)
//
// 핵심 검증: 120일선의 표시 첫 점이 앞 119봉 + 그 봉 = 120봉 평균과 일치해야 한다.
// candles 250개 중 앞 130개는 계산 전용, 뒤 120개를 화면에 보인다.
// ---------------------------------------------------------------------------

t('120일선 첫 점 = 앞 119봉 포함 120봉 평균 (§2 불변식 3)', () => {
  const cs = makeCandles(250)
  const displayCount = 120
  const geo = candleGeometry(cs, displayCount, 'D')

  const ma120 = geo.maLines.find((m) => m.window === 120)
  assert.ok(ma120 != null, '120일선이 없다')
  assert.ok(ma120.points.length > 0, '120일선 점이 없다')

  // 표시 구간 시작: candles[250 - 120] = candles[130]
  // 120일선 첫 점은 candles[130]에서 계산 → candles[11]~candles[130] 평균(120개)
  // ★ candles[130]에서 window=120이므로 candles[130 - 120 + 1 .. 130] = [11..130]
  const showStart = 250 - displayCount  // = 130
  // 첫 점이 그려지는 show 인덱스: candles[showStart + j]에서 j=0 이 첫 점인데
  // ci = showStart + 0 = 130, 130 >= 120-1=119 이므로 첫 점이 있다.
  const ciFirst = showStart  // = 130
  const expected = cs.slice(ciFirst - 120 + 1, ciFirst + 1).reduce((s, c) => s + c.close, 0) / 120

  // candleGeometry를 관통한 y좌표가 py(expectedSma)와 일치하는지 직접 검증한다.
  // (자기 자신과 비교하는 형태의 near(a, a)는 항상 통과 — 실제 결함을 잡지 못한다)
  //
  // py 공식 재현: PAD + ((maxPrice - price) / priceSpan) * (PRICE_H - PAD*2)
  // 표시 구간(show = cs[130..249])의 high/low로 minPrice/maxPrice를 산출한다.
  const show = cs.slice(250 - displayCount)
  const maxPrice = Math.max(...show.map((c) => c.high))
  const minPrice = Math.min(...show.map((c) => c.low))
  const priceSpan = maxPrice - minPrice || 1
  const roundFn = (v) => Math.round(v * 100) / 100
  const pyFn = (price) =>
    roundFn(PAD + ((maxPrice - price) / priceSpan) * (PRICE_H - PAD * 2))

  const expectedY = pyFn(expected)
  near(ma120.points[0].y, expectedY, 0.01)  // round 오차 1/100 이내

  // SMA 값 자체도 검증한다(기존 검증 유지)
  const actualSma = sma(cs.map((c) => c.close), ciFirst, 120)
  near(actualSma, expected, 1e-6)
})

t('20일선 첫 점 = 앞 19봉 포함 20봉 평균', () => {
  const cs = makeCandles(100)
  const displayCount = 60

  const showStart = 100 - displayCount  // = 40
  // 첫 점: ci = showStart = 40. 20일선이면 candles[21]~candles[40]
  const expected = cs.slice(40 - 20 + 1, 41).reduce((s, c) => s + c.close, 0) / 20
  const actual = sma(cs.map((c) => c.close), 40, 20)
  near(actual, expected, 1e-6)
})

// ---------------------------------------------------------------------------
// §4.3 데이터 부족 이평선은 빈 배열(§2 불변식 2)
// ---------------------------------------------------------------------------

t('봉 5개로 5일선만 계산된다 — 20·60·120일선은 빈 배열', () => {
  const cs = makeCandles(5)
  const geo = candleGeometry(cs, 5, 'D')

  const ma5   = geo.maLines.find((m) => m.window === 5)
  const ma20  = geo.maLines.find((m) => m.window === 20)
  const ma60  = geo.maLines.find((m) => m.window === 60)
  const ma120 = geo.maLines.find((m) => m.window === 120)

  // 5일선: 5개 봉이 있으므로 첫 점이 계산된다
  // showStart = 5 - 5 = 0, ci = 0, 0 >= 5-1=4 → false → j=0 건너뜀
  // ci = 4 → 4 >= 4 → 점이 1개
  assert.ok(ma5 && ma5.points.length > 0, '5일선에 점이 없다')

  // 나머지는 데이터 부족 → 빈 배열
  assert.equal(ma20?.points.length  ?? 0, 0, '봉 5개에서 20일선이 있어선 안 된다')
  assert.equal(ma60?.points.length  ?? 0, 0, '봉 5개에서 60일선이 있어선 안 된다')
  assert.equal(ma120?.points.length ?? 0, 0, '봉 5개에서 120일선이 있어선 안 된다')
})

t('봉 4개로 5일선도 빈 배열(데이터 부족)', () => {
  const cs = makeCandles(4)
  const geo = candleGeometry(cs, 4, 'D')
  const ma5 = geo.maLines.find((m) => m.window === 5)
  assert.equal(ma5?.points.length ?? 0, 0, '봉 4개에서 5일선이 있어선 안 된다')
})

// ---------------------------------------------------------------------------
// §4.4 봉이 1개·0개일 때 죽지 않는다
// ---------------------------------------------------------------------------

t('봉 0개: empty=true, 배열들이 빈 배열', () => {
  const geo = candleGeometry([], 10, 'D')
  assert.equal(geo.empty, true)
  assert.equal(geo.candles.length, 0)
  assert.equal(geo.volumes.length, 0)
})

t('봉 1개: 죽지 않고 candle 1개가 반환된다', () => {
  const cs = [candle()]
  const geo = candleGeometry(cs, 1, 'D')
  assert.equal(geo.empty, false)
  assert.equal(geo.candles.length, 1)
  assert.equal(geo.volumes.length, 1)
})

t('봉 1개: 5일선 빈 배열(데이터 부족)', () => {
  const cs = [candle()]
  const geo = candleGeometry(cs, 1, 'D')
  const ma5 = geo.maLines.find((m) => m.window === 5)
  assert.equal(ma5?.points.length ?? 0, 0)
})

// ---------------------------------------------------------------------------
// §4.5 SMA 경계: window=5일 때 첫 4봉은 값 없음, 5번째 봉부터 값
// ---------------------------------------------------------------------------

t('sma: 봉이 window-1개일 때 null(데이터 부족)', () => {
  const closes = [100, 200, 300, 400]  // 4개
  assert.equal(sma(closes, 3, 5), null, '인덱스 3에서 window 5는 null')
})

t('sma: 정확히 window개일 때 평균 반환', () => {
  const closes = [100, 200, 300, 400, 500]
  const result = sma(closes, 4, 5)
  assert.notEqual(result, null)
  near(result, 300, 1e-9)  // (100+200+300+400+500)/5 = 300
})

t('sma: 중간 인덱스에서 슬라이딩 윈도우 계산', () => {
  const closes = [100, 200, 300, 400, 500, 600]
  // endIdx=5, window=5 → [200, 300, 400, 500, 600] → 400
  const result = sma(closes, 5, 5)
  near(result, 400, 1e-9)
})

t('sma: endIdx=0, window=1 → closes[0]', () => {
  const closes = [999]
  near(sma(closes, 0, 1), 999)
})

// ---------------------------------------------------------------------------
// 상수 계약
// ---------------------------------------------------------------------------

t('CANDLE_LIMIT: D=250, W=100, M=100', () => {
  assert.equal(CANDLE_LIMIT.D, 250)
  assert.equal(CANDLE_LIMIT.W, 100)
  assert.equal(CANDLE_LIMIT.M, 100)
})

t('MA_WINDOWS: D 에만 120이 있다', () => {
  assert.ok(MA_WINDOWS.D.includes(120), 'D 에 120 없음')
  assert.ok(!MA_WINDOWS.W.includes(120), 'W 에 120 있어선 안 됨')
  assert.ok(!MA_WINDOWS.M.includes(120), 'M 에 120 있어선 안 됨')
})

t('viewBox: PRICE_H + VOL_H = CVB_H', () => {
  assert.equal(PRICE_H + VOL_H, CVB_H)
})

// ---------------------------------------------------------------------------
// 두 사본에 대해 케이스 실행 (§1.8 A안 · §세션 3)
// ---------------------------------------------------------------------------

/** 케이스 목록을 수집해 두 사본에 각각 실행한다 */
const cases = []
const collectT = (name, fn) => cases.push({ name, fn })

// 위의 모든 t() 호출이 두 사본 모두에 적용되도록, 케이스를 재정의한 runner로 한 번 더 돈다.
// 단순화: 전체 파일을 두 번 실행하는 대신 cases 배열을 채워 재사용한다.

// ── web 사본 (이미 위에서 pass/fail 에 결과가 담겼다) ──
// 위의 t() 호출은 이미 current = web 상태에서 돌았다.

// ── gui 사본 ──
current = gui

// 동일 케이스 재실행(gui 사본 대상)
function runCases() {
  // §4.1 candleGeometry: 양봉/음봉 좌표
  t('GUI: 양봉: close >= open → bullish=true', () => {
    const cs = [candle({ open: 10000, close: 10500, high: 11000, low: 9500 })]
    const geo = candleGeometry(cs, 1, 'D')
    assert.equal(geo.empty, false)
    assert.equal(geo.candles[0].bullish, true)
  })

  t('GUI: 음봉: close < open → bullish=false', () => {
    const cs = [candle({ open: 10500, close: 10000, high: 11000, low: 9500 })]
    const geo = candleGeometry(cs, 1, 'D')
    assert.equal(geo.candles[0].bullish, false)
  })

  t('GUI: 도지봉(open=close): bodyH >= 1 (최소 1px)', () => {
    const cs = [candle({ open: 10000, close: 10000, high: 11000, low: 9000 })]
    const geo = candleGeometry(cs, 1, 'D')
    assert.ok(geo.candles[0].bodyH >= 1, `bodyH=${geo.candles[0].bodyH}`)
  })

  // §4.1 SVG y축 반전
  t('GUI: 고가(high)가 저가(low)보다 y가 작다 — SVG y 반전 확인', () => {
    const cs = [candle({ open: 10000, close: 10500, high: 12000, low: 8000 })]
    const geo = candleGeometry(cs, 1, 'D')
    const c = geo.candles[0]
    assert.ok(c.highY < c.lowY, `highY(${c.highY}) should be < lowY(${c.lowY})`)
  })

  t('GUI: 양봉: bodyY(top) < bodyY+bodyH(bottom)', () => {
    const cs = [candle({ open: 10000, close: 10500, high: 11000, low: 9000 })]
    const geo = candleGeometry(cs, 1, 'D')
    const c = geo.candles[0]
    assert.ok(c.bodyY >= 0, `bodyY should be >= 0, got ${c.bodyY}`)
    assert.ok(c.bodyH > 0, `bodyH should be > 0`)
    assert.ok(c.bodyY < CVB_H, `bodyY(${c.bodyY}) should be < CVB_H(${CVB_H})`)
  })

  // §4.1 손절·익절 포함 y축
  t('GUI: 손절선이 low보다 낮으면 y축이 확장된다', () => {
    const cs = [candle({ open: 10000, close: 10500, high: 11000, low: 10000 })]
    const geo = candleGeometry(cs, 1, 'D', 8000)
    const stopLine = geo.hLines.find((h) => h.kind === 'stop')
    assert.ok(stopLine != null, '손절선 hLine 이 없다')
    assert.ok(stopLine.y <= PRICE_H - PAD, `손절선 y(${stopLine.y})가 가격 영역 밖`)
    assert.ok(stopLine.y >= PAD, `손절선 y(${stopLine.y})가 PAD(${PAD})보다 위`)
  })

  t('GUI: 익절선이 high보다 높으면 y축이 확장된다', () => {
    const cs = [candle({ open: 10000, close: 10500, high: 11000, low: 9000 })]
    const geo = candleGeometry(cs, 1, 'D', null, 15000)
    const tpLine = geo.hLines.find((h) => h.kind === 'tp')
    assert.ok(tpLine != null, '익절선 hLine 이 없다')
    assert.ok(tpLine.y >= PAD, `익절선 y(${tpLine.y})가 PAD(${PAD})보다 위`)
  })

  // §4.1 거래량 영역 분리
  t('GUI: 거래량 막대는 PRICE_H 아래에만 위치한다', () => {
    const cs = makeCandles(5)
    const geo = candleGeometry(cs, 5, 'D')
    for (const v of geo.volumes) {
      assert.ok(v.y >= PRICE_H, `거래량 막대 y(${v.y})가 PRICE_H(${PRICE_H})보다 위`)
      assert.ok(v.y + v.h <= CVB_H, `거래량 막대가 CVB_H(${CVB_H})를 넘는다`)
    }
  })

  t('GUI: 캔들 몸통은 PRICE_H 위에만 위치한다', () => {
    const cs = makeCandles(5)
    const geo = candleGeometry(cs, 5, 'D')
    for (const c of geo.candles) {
      assert.ok(c.bodyY >= 0, `bodyY(${c.bodyY}) < 0`)
      assert.ok(c.bodyY + c.bodyH <= PRICE_H + 1, `캔들이 PRICE_H(${PRICE_H})를 넘는다`)
    }
  })

  // §4.2 이평선 — 표시 구간 밖 봉으로 계산
  t('GUI: 120일선 첫 점 = 앞 119봉 포함 120봉 평균 (§2 불변식 3)', () => {
    const cs = makeCandles(250)
    const displayCount = 120
    const geo = candleGeometry(cs, displayCount, 'D')
    const ma120 = geo.maLines.find((m) => m.window === 120)
    assert.ok(ma120 != null, '120일선이 없다')
    assert.ok(ma120.points.length > 0, '120일선 점이 없다')

    const showStart = 250 - displayCount
    const ciFirst = showStart
    const expected = cs.slice(ciFirst - 120 + 1, ciFirst + 1).reduce((s, c) => s + c.close, 0) / 120

    const show = cs.slice(250 - displayCount)
    const maxPrice = Math.max(...show.map((c) => c.high))
    const minPrice = Math.min(...show.map((c) => c.low))
    const priceSpan = maxPrice - minPrice || 1
    const roundFn = (v) => Math.round(v * 100) / 100
    const pyFn = (price) =>
      roundFn(PAD + ((maxPrice - price) / priceSpan) * (PRICE_H - PAD * 2))

    const expectedY = pyFn(expected)
    near(ma120.points[0].y, expectedY, 0.01)

    const actualSma = sma(cs.map((c) => c.close), ciFirst, 120)
    near(actualSma, expected, 1e-6)
  })

  t('GUI: 20일선 첫 점 = 앞 19봉 포함 20봉 평균', () => {
    const cs = makeCandles(100)
    const showStart = 100 - 60
    const expected = cs.slice(40 - 20 + 1, 41).reduce((s, c) => s + c.close, 0) / 20
    const actual = sma(cs.map((c) => c.close), 40, 20)
    near(actual, expected, 1e-6)
  })

  // §4.3 데이터 부족 이평선 빈 배열
  t('GUI: 봉 5개로 5일선만 계산 — 20·60·120일선은 빈 배열', () => {
    const cs = makeCandles(5)
    const geo = candleGeometry(cs, 5, 'D')
    const ma5   = geo.maLines.find((m) => m.window === 5)
    const ma20  = geo.maLines.find((m) => m.window === 20)
    const ma60  = geo.maLines.find((m) => m.window === 60)
    const ma120 = geo.maLines.find((m) => m.window === 120)
    assert.ok(ma5 && ma5.points.length > 0, '5일선에 점이 없다')
    assert.equal(ma20?.points.length  ?? 0, 0, '봉 5개에서 20일선이 있어선 안 된다')
    assert.equal(ma60?.points.length  ?? 0, 0, '봉 5개에서 60일선이 있어선 안 된다')
    assert.equal(ma120?.points.length ?? 0, 0, '봉 5개에서 120일선이 있어선 안 된다')
  })

  t('GUI: 봉 4개로 5일선도 빈 배열', () => {
    const cs = makeCandles(4)
    const geo = candleGeometry(cs, 4, 'D')
    const ma5 = geo.maLines.find((m) => m.window === 5)
    assert.equal(ma5?.points.length ?? 0, 0, '봉 4개에서 5일선이 있어선 안 된다')
  })

  // §4.4 봉 0·1개
  t('GUI: 봉 0개: empty=true', () => {
    const geo = candleGeometry([], 10, 'D')
    assert.equal(geo.empty, true)
    assert.equal(geo.candles.length, 0)
  })

  t('GUI: 봉 1개: 죽지 않고 candle 1개', () => {
    const cs = [candle()]
    const geo = candleGeometry(cs, 1, 'D')
    assert.equal(geo.empty, false)
    assert.equal(geo.candles.length, 1)
  })

  t('GUI: 봉 1개: 5일선 빈 배열', () => {
    const cs = [candle()]
    const geo = candleGeometry(cs, 1, 'D')
    const ma5 = geo.maLines.find((m) => m.window === 5)
    assert.equal(ma5?.points.length ?? 0, 0)
  })

  // §4.5 SMA 경계
  t('GUI: sma: 봉이 window-1개일 때 null', () => {
    const closes = [100, 200, 300, 400]
    assert.equal(sma(closes, 3, 5), null)
  })

  t('GUI: sma: 정확히 window개일 때 평균 반환', () => {
    const closes = [100, 200, 300, 400, 500]
    const result = sma(closes, 4, 5)
    assert.notEqual(result, null)
    near(result, 300, 1e-9)
  })

  t('GUI: sma: 중간 인덱스에서 슬라이딩 윈도우', () => {
    const closes = [100, 200, 300, 400, 500, 600]
    const result = sma(closes, 5, 5)
    near(result, 400, 1e-9)
  })

  t('GUI: sma: endIdx=0, window=1 → closes[0]', () => {
    const closes = [999]
    near(sma(closes, 0, 1), 999)
  })

  // 상수 계약 (GUI 사본도 같아야)
  t('GUI: CANDLE_LIMIT: D=250, W=100, M=100', () => {
    assert.equal(gui.CANDLE_LIMIT.D, 250)
    assert.equal(gui.CANDLE_LIMIT.W, 100)
    assert.equal(gui.CANDLE_LIMIT.M, 100)
  })

  t('GUI: MA_WINDOWS: D 에만 120이 있다', () => {
    assert.ok(gui.MA_WINDOWS.D.includes(120))
    assert.ok(!gui.MA_WINDOWS.W.includes(120))
    assert.ok(!gui.MA_WINDOWS.M.includes(120))
  })

  t('GUI: viewBox: PRICE_H + VOL_H = CVB_H', () => {
    assert.equal(gui.PRICE_H + gui.VOL_H, gui.CVB_H)
  })
}

runCases()

// ---------------------------------------------------------------------------
// 개정 6 (2026-08-24 · 사용자 요구 3·5·6) — 기준선 / 가격축 / 날짜축
//
// 위 23케이스는 사본별로 손수 복제돼 있지만, 여기서는 같은 케이스를 루프로 두 번 돌린다.
// 케이스가 늘 때마다 본문을 두 벌 유지하는 비용을 더 지지 않기 위해서다.
// ---------------------------------------------------------------------------

const EXTRA_CASES = 9

for (const [tag, mod] of [['', web], ['GUI: ', gui]]) {
  current = mod

  t(`${tag}기준선: anchor 를 주면 hLines 에 kind='anchor' 가 들어간다`, () => {
    const cs = makeCandles(10)
    const geo = candleGeometry(cs, 10, 'D', null, null, null, { price: 10400, label: '평단' })
    const anchor = geo.hLines.find((h) => h.kind === 'anchor')
    assert.ok(anchor, 'anchor 라인이 없다')
    assert.equal(anchor.value, 10400)
    assert.ok(anchor.label.startsWith('평단'), `라벨이 기준가 이름으로 시작해야 한다: ${anchor.label}`)
  })

  t(`${tag}기준선: 축 밖 기준가는 y축을 넓힌다(잘리면 안 된다)`, () => {
    const cs = makeCandles(10)
    const geo = candleGeometry(cs, 10, 'D', null, null, null, { price: 5000, label: '평단' })
    assert.ok(geo.axisMinPrice <= 5000, `axisMin=${geo.axisMinPrice} 가 기준가를 못 담았다`)
    const anchor = geo.hLines.find((h) => h.kind === 'anchor')
    assert.ok(anchor.y <= PRICE_H - PAD + 0.01, `기준선이 가격 영역 밖: y=${anchor.y}`)
    assert.ok(anchor.y >= PAD - 0.01, `기준선이 가격 영역 밖: y=${anchor.y}`)
  })

  t(`${tag}기준선: null·0·미지정이면 anchor 라인이 없다`, () => {
    const cs = makeCandles(5)
    for (const a of [null, undefined, { price: null, label: '평단' }, { price: 0, label: '평단' }]) {
      const geo = candleGeometry(cs, 5, 'D', null, null, null, a)
      assert.equal(geo.hLines.filter((h) => h.kind === 'anchor').length, 0)
    }
  })

  t(`${tag}가격축: priceTicks 는 축 범위 안이고 y 가 가격 영역 안이다`, () => {
    const cs = makeCandles(30)
    const geo = candleGeometry(cs, 30, 'D', 9000, 13000)
    assert.ok(geo.priceTicks.length >= 2, `눈금이 너무 적다: ${geo.priceTicks.length}`)
    for (const tick of geo.priceTicks) {
      assert.ok(tick.price >= geo.axisMinPrice - 1e-6 && tick.price <= geo.axisMaxPrice + 1e-6,
        `눈금 ${tick.price} 가 축 [${geo.axisMinPrice}, ${geo.axisMaxPrice}] 밖`)
      assert.ok(tick.y >= PAD - 0.01 && tick.y <= PRICE_H - PAD + 0.01,
        `눈금 y=${tick.y} 가 가격 영역 밖`)
      assert.ok(tick.label.length > 0)
    }
    const sorted = [...geo.priceTicks].sort((a, b) => a.price - b.price)
    for (let i = 1; i < sorted.length; i++) {
      assert.ok(sorted[i].y < sorted[i - 1].y, '가격이 큰 눈금의 y 가 더 작아야 한다')
    }
  })

  t(`${tag}niceTicks: 간격이 1·2·5 × 10ⁿ 이다`, () => {
    const ticks = mod.niceTicks(9820, 11310, 4)
    assert.ok(ticks.length >= 2)
    const step = ticks[1] - ticks[0]
    const mag = Math.pow(10, Math.floor(Math.log10(step)))
    const norm = Math.round((step / mag) * 1000) / 1000
    assert.ok([1, 2, 5, 10].includes(norm), `간격 ${step} 이 nice 하지 않다(norm=${norm})`)
    assert.deepEqual(mod.niceTicks(100, 100, 4), [100])
  })

  t(`${tag}pickTickIndices: 양 끝을 포함하고 개수를 넘지 않는다`, () => {
    const idx = mod.pickTickIndices(0, 119, 5)
    assert.equal(idx[0], 0)
    assert.equal(idx[idx.length - 1], 119)
    assert.ok(idx.length <= 5)
    assert.deepEqual(mod.pickTickIndices(3, 5, 5), [3, 4, 5])
    assert.deepEqual(mod.pickTickIndices(5, 4, 5), [])
  })

  t(`${tag}formatCandleDate: 일·주는 MM/DD, 월은 YY/MM`, () => {
    assert.equal(mod.formatCandleDate('20260824', 'D'), '08/24')
    assert.equal(mod.formatCandleDate('20260824', 'W'), '08/24')
    assert.equal(mod.formatCandleDate('20260824', 'M'), '26/08')
  })

  t(`${tag}closeY: 종가 y 가 py(close) 와 일치한다 (크로스헤어 가로선이 붙는 자리)`, () => {
    const cs = [
      candle({ open: 10000, close: 10500, high: 11000, low: 9500 }),  // 양봉
      candle({ open: 10500, close: 10000, high: 11000, low: 9500 }),  // 음봉
      candle({ open: 10200, close: 10200, high: 11000, low: 9500 }),  // 도지
    ]
    const geo = candleGeometry(cs, 3, 'D')
    const minP = 9500
    const maxP = 11000
    const pyOf = (price) => PAD + ((maxP - price) / (maxP - minP)) * (PRICE_H - PAD * 2)
    cs.forEach((c, i) => {
      near(geo.candles[i].closeY, Math.round(pyOf(c.close) * 100) / 100, 0.02)
    })
    // 양봉은 몸통 위쪽이 곧 종가다 — 몸통 좌표와 어긋나면 십자가 캔들에서 뜬다
    near(geo.candles[0].closeY, geo.candles[0].bodyY, 0.02)
    // **도지도 어긋나지 않아야 한다** — 몸통에는 최소 1px 보정이 걸리지만 closeY 는 원값이다
    near(geo.candles[2].closeY, Math.round(pyOf(10200) * 100) / 100, 0.02)
  })

  t(`${tag}shown·slotW: 표시 구간과 봉 폭이 크로스헤어 역산에 맞는다`, () => {
    const cs = makeCandles(50)
    const geo = candleGeometry(cs, 20, 'D')
    assert.equal(geo.shown.length, 20)
    assert.equal(geo.shown[0].date, cs[30].date, 'shown 은 뒤쪽 displayCount 개여야 한다')
    near(geo.slotW * 20, CVB_W - PAD_RIGHT, 0.5)
    const lastCx = 19 * geo.slotW + geo.slotW / 2
    assert.ok(lastCx < CVB_W - PAD_RIGHT, '마지막 봉 중심이 가격축 영역을 침범했다')
  })
}

// ---------------------------------------------------------------------------
// 매매 마커(개정 10 · 2026-10-29) — tradeMarkers 두 사본 + candleGeometry 진입 범위 띠
// ---------------------------------------------------------------------------
const webTm = await loadTs('frontend/src/lib/tradeMarkers.ts')
const guiTm = await loadTs('gui/renderer/src/shared/lib/tradeMarkers.ts')
const MARKER_CASES = 7

for (const [tag, geoMod, tm] of [['', web, webTm], ['GUI: ', gui, guiTm]]) {
  const fill = (o) => ({ ticker: '005930', side: 'buy', qty: 10, price: 10000, filled_at: '2026-10-28T01:00:00Z', ...o })
  const day = (date) => candle({ date })

  t(`${tag}kstDate: UTC 시각을 KST 날짜로 접는다 (09:00 KST 이전 체결이 전날로 가지 않는다)`, () => {
    assert.equal(tm.kstDate('2026-10-28T23:30:00Z'), '20261029') // KST 10-29 08:30
    assert.equal(tm.kstDate('2026-10-28T14:59:59Z'), '20261028') // KST 10-28 23:59
    assert.equal(tm.kstDate('not-a-date'), null)
    assert.equal(tm.kstDate(null), null)
  })

  t(`${tag}barKey: 주봉은 그 주 월요일 · 월봉은 연월 — 봉 날짜 규약(주 첫날/끝날)과 무관`, () => {
    for (const d of ['20261026', '20261028', '20261030', '20261101']) {
      assert.equal(tm.barKey(d, 'W'), '20261026', d)
    }
    assert.equal(tm.barKey('20261102', 'W'), '20261102')
    assert.equal(tm.barKey('20261028', 'M'), '202610')
    assert.equal(tm.barKey('20261028', 'D'), '20261028')
    assert.equal(tm.barKey('2026-10-28', 'D'), null)
  })

  t(`${tag}tradeMarkers D: 같은 날 매수는 합산(수량가중 평균) · 다른 종목·봉 없는 날은 버린다`, () => {
    const shown = [day('20261027'), day('20261028'), day('20261029')]
    const ms = tm.tradeMarkers(shown, 'D', [
      fill({ qty: 10, price: 10000 }),
      fill({ qty: 30, price: 10400, filled_at: '2026-10-28T05:00:00Z' }),
      fill({ side: 'sell', qty: 40, price: 11000, filled_at: '2026-10-29T03:00:00Z' }),
      fill({ ticker: '000660' }),                                // 다른 종목
      fill({ filled_at: '2026-10-30T01:00:00Z' }),               // 봉 없음(오늘 · 수집 전)
      fill({ side: 'cancel' }),                                  // 매수·매도가 아니다
    ], '005930')
    assert.equal(ms.length, 2)
    assert.equal(ms[0].index, 1)
    assert.equal(ms[0].buy.qty, 40)
    assert.equal(ms[0].buy.count, 2)
    near(ms[0].buy.avgPrice, (10 * 10000 + 30 * 10400) / 40)
    assert.equal(ms[0].sell, null)
    assert.equal(ms[1].index, 2)
    assert.equal(ms[1].sell.qty, 40)
    assert.equal(ms[1].buy, null)
  })

  t(`${tag}tradeMarkers: 체결가 미상은 수량만 세고 평균가에서 뺀다 (지어내지 않는다)`, () => {
    const shown = [day('20261028')]
    const ms = tm.tradeMarkers(shown, 'D', [fill({ price: null, qty: 5 }), fill({ price: 10000, qty: 5 })], '005930')
    assert.equal(ms[0].buy.qty, 10)
    near(ms[0].buy.avgPrice, 10000)
    const none = tm.tradeMarkers(shown, 'D', [fill({ price: null })], '005930')
    assert.equal(none[0].buy.avgPrice, null)
  })

  t(`${tag}tradeMarkers W: 주 중간 체결이 금요일 날짜 주봉에도 월요일 날짜 주봉에도 붙는다`, () => {
    const fri = tm.tradeMarkers([day('20261023'), day('20261030')], 'W', [fill({})], '005930')
    assert.equal(fri.length, 1)
    assert.equal(fri[0].index, 1)
    const mon = tm.tradeMarkers([day('20261019'), day('20261026')], 'W', [fill({})], '005930')
    assert.equal(mon[0].index, 1)
    const mo = tm.tradeMarkers([day('20260901'), day('20261001')], 'M', [fill({})], '005930')
    assert.equal(mo[0].index, 1)
  })

  t(`${tag}tradeMarkers: 포착 시각은 그 봉에 captured · null 이면 없음`, () => {
    const shown = [day('20261027'), day('20261028')]
    const ms = tm.tradeMarkers(shown, 'D', [], '005930', '2026-10-26T23:10:00Z') // KST 10-27 08:10
    assert.equal(ms.length, 1)
    assert.equal(ms[0].index, 0)
    assert.equal(ms[0].captured, true)
    assert.equal(ms[0].buy, null)
    assert.equal(tm.tradeMarkers(shown, 'D', null, '005930', null).length, 0)
  })

  t(`${tag}entryBand: 진입 범위가 y축에 포함되고 위가 아래보다 작다 · 한쪽만 있으면 띠 없음`, () => {
    const cs = [candle({ high: 11000, low: 9000 })]
    const g = geoMod.candleGeometry(cs, 1, 'D', null, null, null, null, { min: 11500, max: 12000 })
    assert.ok(g.band, '띠가 있어야 한다')
    assert.ok(g.band.top < g.band.bottom, 'SVG y 반전 — 높은 가격이 위')
    assert.equal(g.axisMaxPrice, 12000)
    near(g.band.top, PAD, 0.02)
    assert.equal(geoMod.candleGeometry(cs, 1, 'D', null, null, null, null, { min: 11500, max: null }).band, null)
    assert.equal(geoMod.candleGeometry(cs, 1, 'D').band, null)
  })
}


// ---------------------------------------------------------------------------
// 결과
// ---------------------------------------------------------------------------

const total = pass + fail
const perCopy = 23 + EXTRA_CASES + MARKER_CASES
const copies = 2
console.log(`\n캔들 지오메트리 회귀: ${pass}/${total} 통과 (${perCopy}케이스 × ${copies}사본 = ${perCopy * copies} 예상)${fail > 0 ? ` — ${fail}건 실패` : ''}`)
if (fail > 0) process.exit(1)
