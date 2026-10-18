#!/usr/bin/env node
/**
 * 손익 달력(후보 CI) 값 단언 — 스펙 §7 G-CI2~CI5 · CI7 · CI8 의 값 쪽 + CI1 의 조회 필터.
 *
 *   node scripts/test-pnl-calendar.mjs
 *
 * 네트워크·계좌·Supabase·Electron 불필요(완전 오프라인). 선행: npm --prefix frontend install ·
 * npm --prefix gui run build:main (GUI main 의 조회 필터를 `gui/dist/main/pnlCalendar.js` 로 잰다).
 *
 * ★ 실물 `.ts` 를 그대로 실행한다(`test-track-record.mjs` 와 같은 방식 · esbuild 는 번들까지 — pnlCalendar 가
 *   trackRecord 를 import 하므로). **웹·GUI 두 트리 사본 각각**에 같은 픽스처를 돌린다 — 사본이 갈라지면 여기서 잡힌다.
 *   소스 grep 쪽(G-CI*)은 `scripts/test-gate.mjs` 가 갖는다.
 */

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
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

/** `.ts` 를 번들(상대 import 포함)해 메모리에서 import 한다. 임시 파일·산출물이 남지 않는다. */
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

// `--only CI4` — 이름에 그 ID 가 든 테스트만 돈다(test-gate 가 ID 별로 부른다). 하나도 안 돌면 실패다(빈 초록 방지).
const ONLY = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null

let pass = 0
let fail = 0
const t = async (name, fn) => {
  if (ONLY && !name.includes(ONLY)) return
  try {
    await fn()
    pass += 1
  } catch (e) {
    fail += 1
    console.error(`실패: ${name}\n  ${e.message}`)
  }
}

const TREES = [
  { name: '웹', lib: 'frontend/src/lib' },
  { name: 'GUI', lib: 'gui/renderer/src/shared/lib' },
]

const fill = (o = {}) => ({
  ticker: '005930',
  side: 'sell',
  qty: 10,
  price: 71000,
  avg_buy_price: 70000,
  pnl: 10000,
  filled_at: '2026-10-13T01:00:00Z', // KST 10:00
  ...o,
})

for (const tree of TREES) {
  const cal = await loadTs(`${tree.lib}/pnlCalendar.ts`)
  const fmt = await loadTs(`${tree.lib}/format.ts`)
  const tc = await loadTs(`${tree.lib}/tradeCosts.ts`)
  const tr = await loadTs(`${tree.lib}/trackRecord.ts`)
  const P = (s) => `[${tree.name}] ${s}`

  // ── G-CI2 통화 ─────────────────────────────────────────
  await t(P('CI2 money · moneySigned · krw 위임'), () => {
    assert.equal(fmt.BASE_CURRENCY, 'KRW')
    assert.equal(fmt.money(1234567), '1,234,567원')
    assert.equal(fmt.moneySigned(-1000), '−1,000원')
    assert.equal(fmt.moneySigned(1000), '+1,000원')
    assert.equal(fmt.moneySigned(0), '0원')
    assert.equal(fmt.money(null), '—')
    assert.equal(fmt.money(undefined), '—')
    assert.equal(fmt.money(NaN), '—')
    assert.equal(fmt.moneySigned(NaN), '—')
    // 비 KRW — 기대값은 Intl 로 계산한다(리터럴 금지)
    const usd = new Intl.NumberFormat('ko-KR', { style: 'currency', currency: 'USD' }).format(1.5)
    assert.equal(fmt.money(1.5, 'USD'), usd)
    // 개편 전 출력과 동일(대표 값)
    assert.equal(fmt.krw(78500), '78,500원')
    assert.equal(fmt.krw(1234.6), `${new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 }).format(1234.6)}원`)
    assert.equal(fmt.krw(null), '—')
    assert.equal(fmt.krwSigned(-2500), '−2,500원')
    assert.equal(fmt.krwSigned(0), '0원')
    // compact — 칸용 축약
    assert.equal(fmt.moneySigned(123456, 'KRW', { compact: true }), '+12.3만원')
    assert.equal(fmt.moneySigned(-123456, 'KRW', { compact: true }), '−12.3만원')
  })

  // ── G-CI3 색 판정 ──────────────────────────────────────
  await t(P('CI3 toneOf'), () => {
    assert.equal(cal.toneOf(1), 'up')
    assert.equal(cal.toneOf(-1), 'down')
    assert.equal(cal.toneOf(0), null)
    assert.equal(cal.toneOf(null), null)
    assert.equal(cal.toneOf(NaN), null)
  })

  // ── G-CI4 집계 정의 ────────────────────────────────────
  await t(P('CI4 KST 경계 — 15:30Z 는 다음 날'), () => {
    const days = cal.groupByDay([
      fill({ filled_at: '2026-10-13T15:29:59Z', pnl: 100 }), // KST 10-14 00:29 → 10-14
      fill({ filled_at: '2026-10-13T14:59:59Z', pnl: 7 }), // KST 10-13 23:59
      fill({ filled_at: '2026-10-13T15:30:00Z', pnl: 5 }),
    ])
    assert.deepEqual([...days.keys()].sort(), ['2026-10-13', '2026-10-14'])
    assert.equal(days.get('2026-10-13').pnlSum, 7)
    assert.equal(days.get('2026-10-14').pnlSum, 105)
  })

  await t(P('CI4 매수·qty 0·파싱 실패 제외 / null·NaN 은 합 제외 + nullCount'), () => {
    const days = cal.groupByDay([
      fill({ pnl: 1000 }),
      fill({ pnl: -400, ticker: '000660' }),
      fill({ side: 'buy', pnl: 999 }),
      fill({ qty: 0, pnl: 999 }),
      fill({ filled_at: 'garbage', pnl: 999 }),
      fill({ pnl: null, ticker: 'N1' }),
      fill({ pnl: NaN, ticker: 'N2' }),
    ])
    const d = days.get('2026-10-13')
    assert.equal(days.size, 1)
    assert.equal(d.pnlSum, 600)
    assert.equal(d.usableCount, 2)
    assert.equal(d.nullCount, 2)
    assert.equal(d.rows.length, 4, '불명 매도도 행에는 남는다')
  })

  await t(P('CI4 불명만 있는 날 pnlSum=null(0 아님) · 합 0 인 날은 0'), () => {
    assert.equal(cal.groupByDay([fill({ pnl: null })]).get('2026-10-13').pnlSum, null)
    assert.equal(cal.groupByDay([fill({ pnl: 5 }), fill({ pnl: -5 })]).get('2026-10-13').pnlSum, 0)
  })

  await t(P('CI4 일 합 = 펼침 행 유효 pnl 합 · 시각 오름차순'), () => {
    const fills = [
      fill({ filled_at: '2026-10-13T06:00:00Z', pnl: 300.5 }),
      fill({ filled_at: '2026-10-13T01:00:00Z', pnl: -100 }),
      fill({ filled_at: '2026-10-13T03:00:00Z', pnl: null }),
    ]
    const d = cal.groupByDay(fills).get('2026-10-13')
    const sum = d.rows.filter((r) => r.pnl != null).reduce((a, r) => a + Number(r.pnl), 0)
    assert.equal(d.pnlSum, sum)
    assert.deepEqual(d.rows.map((r) => r.filled_at), [
      '2026-10-13T01:00:00Z',
      '2026-10-13T03:00:00Z',
      '2026-10-13T06:00:00Z',
    ])
  })

  await t(P('CI4 월 합계 · 월 격자 · 연 경계'), () => {
    const cells = cal.buildCells(
      [
        fill({ filled_at: '2026-10-13T01:00:00Z', pnl: 100 }),
        fill({ filled_at: '2026-10-20T01:00:00Z', pnl: -30 }),
        fill({ filled_at: '2026-10-20T02:00:00Z', pnl: null }),
        fill({ filled_at: '2026-09-30T01:00:00Z', pnl: 1000 }),
      ],
      null,
    )
    // netSum: 수수료율을 넘기지 않았다(null) → 순(추정) 전부 null(기본값으로 메우지 않는다 · 후보 CK)
    assert.deepEqual(cal.monthSummary(cells, 2026, 10), { pnlSum: 70, netSum: null, sellCount: 3 })
    assert.deepEqual(cal.monthSummary(cells, 2026, 11), { pnlSum: null, netSum: null, sellCount: 0 })
    // 2026-10-01 = 목요일 → 일요일 시작 앞 빈칸 4 · 31일
    assert.deepEqual(cal.monthGrid(2026, 10), { lead: 4, days: 31 })
    assert.deepEqual(cal.monthGrid(2024, 2), { lead: 4, days: 29 })
    assert.deepEqual(cal.yearBounds(2026), { lo: '2025-12-31T15:00:00Z', hi: '2026-12-31T15:00:00Z' })
    assert.equal(cal.yearOfIso('2025-12-31T15:00:00Z'), 2026) // KST 2026-01-01 00:00
    assert.equal(cal.yearOfIso('2025-12-31T14:59:59Z'), 2025)
    assert.equal(cal.yearOfIso('garbage'), null)
    assert.equal(cal.yearOfIso(undefined), null)
  })

  // ── G-CI5 % 분모 ───────────────────────────────────────
  await t(P('CI5 base 판독 — 부재·null·빈 문자열·0·음수·문자·NaN → null'), () => {
    for (const bad of [undefined, null, '', 0, -1, 'abc', NaN, '  ', '0', Infinity, {}, true]) {
      assert.equal(cal.finitePositive(bad), null, `base=${String(bad)} 는 null 이어야 한다`)
    }
    assert.equal(cal.finitePositive(1e8), 1e8)
    assert.equal(cal.finitePositive('1e8'), 1e8)
  })

  await t(P('CI5 일 % — 1e8 분모에 +1,000,000 = 1.00 · base 없으면 null'), () => {
    const risk = (base) => [{ trade_date: '2026-10-13', base_equity_krw: base, realized_pnl: 1000000 }]
    const fills = [fill({ pnl: 1000000 })]
    for (const base of [1e8, '100000000']) {
      const c = cal.buildCells(fills, risk(base)).get('2026-10-13')
      assert.equal(c.pct.toFixed(2), '1.00')
    }
    assert.equal(cal.buildCells(fills, risk(1e6)).get('2026-10-13').pct.toFixed(2), '100.00')
    for (const bad of [undefined, null, '', 0, -1, 'abc', NaN]) {
      assert.equal(cal.buildCells(fills, risk(bad)).get('2026-10-13').pct, null, `base=${String(bad)}`)
    }
    // 행 부재 / daily_risk 조회 실패(null) → % 없음
    assert.equal(cal.buildCells(fills, []).get('2026-10-13').pct, null)
    assert.equal(cal.buildCells(fills, null).get('2026-10-13').pct, null)
    // 불명만 있는 날은 % 도 없다(0% 아님)
    assert.equal(cal.buildCells([fill({ pnl: null })], risk(1e8)).get('2026-10-13').pct, null)
    // ⛔ 다른 날 분모로 메우지 않는다
    const other = [{ trade_date: '2026-10-12', base_equity_krw: 1e8, realized_pnl: 0 }]
    assert.equal(cal.buildCells(fills, other).get('2026-10-13').pct, null)
  })

  // ── G-CI7 daily_risk 실패 ──────────────────────────────
  await t(P('CI7 daily_risk 실패 — 금액 유지 · % · 대조 전부 null'), () => {
    const cells = cal.buildCells([fill({ pnl: 500 }), fill({ pnl: 1, filled_at: '2026-10-14T01:00:00Z' })], null)
    for (const c of cells.values()) {
      assert.equal(c.pct, null)
      assert.equal(c.mismatch, null)
    }
    assert.equal(cells.get('2026-10-13').bucket.pnlSum, 500)
  })

  // ── G-CI8 대조 ─────────────────────────────────────────
  await t(P('CI8 대조 판정'), () => {
    const day = (pnl) => cal.groupByDay([fill({ pnl })]).get('2026-10-13')
    const risk = (realized) => ({ trade_date: '2026-10-13', base_equity_krw: 1e8, realized_pnl: realized })
    assert.equal(cal.mismatch(day(3000), risk(5000)), true)
    assert.equal(cal.mismatch(day(5000), risk(5000)), false)
    assert.equal(cal.mismatch(day(5000.4), risk(5000)), false, '원 단위 반올림')
    assert.equal(cal.mismatch(day(5000), risk('5000')), false, '문자열 numeric')
    assert.equal(cal.mismatch(day(5000), undefined), null)
    assert.equal(cal.mismatch(day(5000), null), null)
    assert.equal(cal.mismatch(day(5000), risk(null)), null)
    assert.equal(cal.mismatch(day(5000), risk('')), null)
    assert.equal(cal.mismatch(day(5000), risk(NaN)), null)
    assert.equal(cal.mismatch(day(5000), risk('abc')), null)
    // fills 0건 · realized 7000 → true (칸이 버튼이 된다)
    assert.equal(cal.mismatch(undefined, risk(7000)), true)
    assert.equal(cal.mismatch(undefined, risk(0)), false)
    // 불명만 있는 날은 합 0 으로 대조한다(표시값은 아니다)
    assert.equal(cal.mismatch(day(null), risk(0)), false)
    const cells = cal.buildCells([], [risk(7000)])
    const c = cells.get('2026-10-13')
    assert.ok(c, '체결 0건이어도 mismatch 참이면 칸이 생긴다')
    assert.equal(c.bucket, null)
    assert.equal(c.mismatch, true)
    assert.equal(c.realized, 7000)
    // mismatch 거짓·체결 0건 → 칸 없음
    assert.equal(cal.buildCells([], [risk(0)]).size, 0)
  })

  // ── 후보 CK — 순손익(추정) ────────────────────────────
  const C0 = 0.0140527
  const near = (a, b, msg) => assert.ok(typeof a === 'number' && Math.abs(a - b) < 1e-9, `${msg}: ${a} ≠ ${b}`)

  await t(P('CK1 netPnlOf 정확한 값 · null 전파 · KST 경계 · readCommissionPct'), () => {
    // 10주 @10,000 · 평단 9,500 · pnl 5,000 · 2026-10-15
    const f = fill({ qty: 10, price: 10000, avg_buy_price: 9500, pnl: 5000, filled_at: '2026-10-15T01:00:00Z' })
    // 비용 = (95,000 + 100,000) × 0.0140527% + 100,000 × 0.20% = 27.402765 + 200
    near(tc.netPnlOf(f, C0), 5000 - (195000 * C0) / 100 - 200, '고정 픽스처')
    near(tc.netPnlOf(f, C0), 4772.597235, '고정 픽스처(리터럴)')
    assert.equal(tc.netPnlOf(f, null), null, 'C=null')
    assert.equal(tc.netPnlOf({ ...f, pnl: null }, C0), null, 'pnl=null')
    assert.equal(tc.netPnlOf({ ...f, price: null }, C0), null, 'price=null')
    assert.equal(tc.netPnlOf({ ...f, avg_buy_price: null }, C0), null, 'avg_buy_price=null')
    assert.equal(tc.netPnlOf({ ...f, avg_buy_price: 0 }, C0), null, 'avg_buy_price=0')
    assert.equal(tc.netPnlOf({ ...f, price: 0 }, C0), null, 'price=0')
    assert.equal(tc.netPnlOf({ ...f, filled_at: '2025-12-31T14:59:59Z' }, C0), null, 'KST 2025-12-31 — 세율 구간 밖')
    assert.equal(typeof tc.netPnlOf({ ...f, filled_at: '2025-12-31T15:00:00Z' }, C0), 'number', 'KST 2026-01-01 00:00 — 구간 안')
    assert.equal(tc.netPnlOf({ ...f, filled_at: 'garbage' }, C0), null, '파싱 실패')
    // C=0 이면 세금만 뺀다(0 은 null 이 아니다)
    near(tc.netPnlOf(f, 0), 4800, 'C=0')
    for (const bad of ['0.014', -0.1, 1.1, NaN, Infinity, null, undefined, {}, true]) {
      assert.equal(tc.readCommissionPct(bad), null, `readCommissionPct(${String(bad)})`)
    }
    for (const okv of [0, 1, C0]) assert.equal(tc.readCommissionPct(okv), okv)
  })

  await t(P('CK2 세율 표 — from 형식·오름차순 · source 비지 않음'), () => {
    const T = tc.SELL_TAX_TABLE
    assert.ok(Array.isArray(T) && T.length > 0)
    for (let i = 0; i < T.length; i++) {
      assert.match(T[i].from, /^\d{4}-\d{2}-\d{2}$/, `from 형식: ${T[i].from}`)
      assert.ok(typeof T[i].source === 'string' && T[i].source.trim().length > 0, `source 가 비었다: ${T[i].from}`)
      assert.ok(Number.isFinite(T[i].pct) && T[i].pct >= 0, `pct: ${T[i].pct}`)
      if (i > 0) assert.ok(T[i - 1].from < T[i].from, '적용일 오름차순이 아니다')
    }
    assert.equal(tc.rateLine(C0), `수수료 매수·매도 각 ${C0}% (설정값) · 거래세·농특세 매도 ${T.at(-1).pct}% (${T.at(-1).from}~)`)
  })

  await t(P('CK3 판정 입력은 총손익 — 총 +100 · 순 음수: 색 up · 승 1건 · 대조 false'), () => {
    const f = fill({ qty: 1, price: 10000, avg_buy_price: 9900, pnl: 100, filled_at: '2026-10-15T01:00:00Z' })
    const cells = cal.buildCells([f], [{ trade_date: '2026-10-15', base_equity_krw: 1e8, realized_pnl: 100 }], 1)
    const c = cells.get('2026-10-15')
    assert.ok(c.bucket.netSum < 0, `픽스처 전제 — 순이 음수여야 한다: ${c.bucket.netSum}`)
    assert.equal(cal.toneOf(c.bucket.pnlSum), 'up', '색은 총손익으로 가른다')
    assert.equal(c.mismatch, false, '대조는 총손익끼리만 비교한다')
    assert.equal(cal.mismatch(c.bucket, { trade_date: '2026-10-15', base_equity_krw: 1e8, realized_pnl: 100 }), false)
    const m = tr.computeMetrics([{ ...f, ord_no: null, reason: null, strategy_tag: null }]).metrics
    assert.equal(m.winRate, 100, '승률은 총손익 기준(순이 음수여도 승)')
    assert.equal(m.totalPnlKrw, 100, '누적 손익은 총손익 그대로')
    const n = tc.netTotals([f], 1)
    assert.ok(n.totalNetKrw < 0 && n.totalNetPct < 0, '순(추정) 합계는 별도 필드')
  })

  await t(P('CK4 부분 합 금지 — 하루 2행 중 1행 평단 null → netSum null · pnlSum 유지 · 월 전파'), () => {
    const rows = [
      fill({ filled_at: '2026-10-15T01:00:00Z', pnl: 1000 }),
      fill({ filled_at: '2026-10-15T02:00:00Z', pnl: 500, avg_buy_price: null }),
      fill({ filled_at: '2026-10-16T01:00:00Z', pnl: 300 }),
    ]
    const cells = cal.buildCells(rows, null, C0)
    assert.equal(cells.get('2026-10-15').bucket.pnlSum, 1500, '총손익은 유지')
    assert.equal(cells.get('2026-10-15').bucket.netSum, null, '부분 합을 냈다')
    assert.equal(typeof cells.get('2026-10-16').bucket.netSum, 'number')
    const ms = cal.monthSummary(cells, 2026, 10)
    assert.equal(ms.pnlSum, 1800)
    assert.equal(ms.netSum, null, '월 합계가 null 칸을 건너뛰고 부분 합을 냈다')
    assert.equal(tc.netTotals(rows, C0).totalNetKrw, null, '전략 성과 합계가 부분 합을 냈다')
    assert.equal(tc.sumNetPnl(rows, C0), null)
    // 불명(pnl null)만 있는 칸은 월 순 합계에서 건너뛴다 — 총손익에도 없다
    const cells2 = cal.buildCells([fill({ filled_at: '2026-10-16T01:00:00Z', pnl: 300 }), fill({ filled_at: '2026-10-17T01:00:00Z', pnl: null })], null, C0)
    assert.equal(cells2.get('2026-10-17').bucket.netSum, null)
    const ms2 = cal.monthSummary(cells2, 2026, 10)
    assert.equal(ms2.pnlSum, 300)
    near(ms2.netSum, cells2.get('2026-10-16').bucket.netSum, '불명 칸은 건너뛴다')
    // 일 합 = 행별 netPnlOf 합 (불명 행은 합에서 빠지고 netSum 은 유지)
    const cells3 = cal.buildCells([fill({ pnl: 1000 }), fill({ pnl: null, ticker: 'N' })], null, C0)
    near(cells3.get('2026-10-13').bucket.netSum, tc.netPnlOf(fill({ pnl: 1000 }), C0), '불명 행은 순 합에서도 빠진다')
  })
}

// ── G-CI1 · CI7 웹 조회 — 스텁 클라이언트가 받은 필터 ─────────────
{
  const q = await loadTs('frontend/src/lib/pnlCalendarQuery.ts')

  /** `.eq` `.gt` `.gte` `.lt` `.lte` 를 기록하는 최소 PostgREST 스텁. */
  const stubClient = ({ fills = [], earliest = [], risk = [], fillsError = null, riskError = null, earliestError = null, settings = [{ commission_pct: 0.0140527 }], settingsError = null } = {}) => {
    const calls = []
    let fillsCall = 0
    const builder = (table, result) => {
      const b = { then: (res, rej) => Promise.resolve(result).then(res, rej) }
      for (const op of ['eq', 'gt', 'gte', 'lt', 'lte']) {
        b[op] = (col, val) => (calls.push({ table, op, col, val }), b)
      }
      b.select = () => b
      b.order = () => b
      b.limit = (n) => (calls.push({ table, op: 'limit', val: n }), b)
      b.select = (cols) => (calls.push({ table, op: 'select', val: cols }), b)
      // maybeSingle — 0행 null · 1행 객체(PostgREST 와 같은 모양)
      b.maybeSingle = () => ({ then: (res, rej) => Promise.resolve(result.error ? result : { data: result.data?.[0] ?? null, error: null }).then(res, rej) })
      return b
    }
    return {
      calls,
      from(table) {
        if (table === 'fills') {
          fillsCall += 1
          return fillsCall === 1
            ? builder('fills', { data: fillsError ? null : fills, error: fillsError })
            : builder('fills', { data: earliestError ? null : earliest, error: earliestError })
        }
        if (table === 'daily_risk') return builder('daily_risk', { data: riskError ? null : risk, error: riskError })
        if (table === 'settings') return builder('settings', { data: settingsError ? null : settings, error: settingsError })
        throw new Error(`예상치 못한 테이블: ${table}`)
      },
    }
  }

  await t('[웹] CI1 세 조회 모두 dry_run=false', async () => {
    const c = stubClient({ fills: [fill()], earliest: [{ filled_at: '2025-03-04T01:00:00Z' }] })
    const { data, error } = await q.fetchPnlCalendar(c, 2026)
    assert.equal(error, null)
    const eqs = c.calls.filter((x) => x.op === 'eq' && x.col === 'dry_run')
    assert.equal(eqs.length, 3, 'fills 2 · daily_risk 1')
    assert.ok(eqs.every((x) => x.val === false))
    assert.deepEqual(eqs.map((x) => x.table).sort(), ['daily_risk', 'fills', 'fills'])
    // 연도 경계 · 매도 · qty>0
    const f1 = c.calls.filter((x) => x.table === 'fills')
    assert.ok(f1.some((x) => x.op === 'gte' && x.col === 'filled_at' && x.val === '2025-12-31T15:00:00Z'))
    assert.ok(f1.some((x) => x.op === 'lt' && x.col === 'filled_at' && x.val === '2026-12-31T15:00:00Z'))
    assert.equal(f1.filter((x) => x.op === 'eq' && x.col === 'side' && x.val === 'sell').length, 2)
    assert.equal(f1.filter((x) => x.op === 'gt' && x.col === 'qty' && x.val === 0).length, 2)
    assert.ok(c.calls.some((x) => x.op === 'limit' && x.val === 1000))
    assert.equal(data.earliestYear, 2025)
    assert.equal(data.limitReached, false)
  })

  await t('[웹] CI1 상한 도달 신호는 조회 계층이 만든다', async () => {
    const many = Array.from({ length: 1000 }, () => fill())
    const { data } = await q.fetchPnlCalendar(stubClient({ fills: many }), 2026)
    assert.equal(data.limitReached, true)
  })

  await t('[웹] CI7 fills 실패 → data=null · error≠null(빈 배열 아님)', async () => {
    const { data, error } = await q.fetchPnlCalendar(stubClient({ fillsError: { message: 'down' } }), 2026)
    assert.equal(data, null)
    assert.equal(error.message, 'down')
  })

  await t('[웹] CI7 daily_risk 실패 → 금액 유지 · risks=null', async () => {
    const { data, error } = await q.fetchPnlCalendar(stubClient({ fills: [fill()], riskError: { message: 'rls' } }), 2026)
    assert.equal(error, null)
    assert.equal(data.fills.length, 1)
    assert.equal(data.risks, null)
    assert.equal(data.riskError, 'rls')
  })

  await t('[웹] CI7 최초 연도 실패·0건 → earliestYear=null (달력은 그대로)', async () => {
    for (const opts of [{ earliestError: { message: 'x' } }, { earliest: [] }]) {
      const { data, error } = await q.fetchPnlCalendar(stubClient({ fills: [fill()], ...opts }), 2026)
      assert.equal(error, null)
      assert.equal(data.earliestYear, null)
      assert.equal(data.fills.length, 1)
    }
  })

  // ── 후보 CK10 — 설정 쿼리 실패는 순(추정)만 끈다 · fills select 에 commission_pct 0건 ──
  await t('[웹] CK10 settings 오류(42703 컬럼 부재) → fills 정상 · commissionPct=null', async () => {
    const c = stubClient({ fills: [fill()], settingsError: { code: '42703', message: 'column settings.commission_pct does not exist' } })
    const { data, error } = await q.fetchPnlCalendar(c, 2026)
    assert.equal(error, null)
    assert.equal(data.fills.length, 1)
    assert.equal(data.commissionPct, null, '설정 실패를 기본값으로 메웠다')
    const fsel = c.calls.filter((x) => x.table === 'fills' && x.op === 'select')
    assert.ok(fsel.length === 2 && fsel.every((x) => !String(x.val).includes('commission_pct')), 'fills select 에 commission_pct 가 섞였다')
  })

  await t('[웹] CK10 settings 판독 — 숫자 그대로 · 행 부재·문자열·범위 밖 → null', async () => {
    const at = async (settings) => (await q.fetchPnlCalendar(stubClient({ fills: [fill()], settings }), 2026)).data.commissionPct
    assert.equal(await at([{ commission_pct: 0.0140527 }]), 0.0140527)
    assert.equal(await at([{ commission_pct: 0.02 }]), 0.02)
    assert.equal(await at([]), null, '행 부재')
    assert.equal(await at([{ commission_pct: '0.014' }]), null, '문자열(numeric 응답)')
    assert.equal(await at([{ commission_pct: 5 }]), null, '범위 밖')
    assert.equal(await at([{}]), null, '컬럼 없음')
  })

  await t('[웹] CK10 전략 성과 fetchFills — settings 실패여도 fills 정상 · commissionPct=null', async () => {
    const fq = await loadTs('frontend/src/lib/fillsQuery.ts')
    const mk = (settingsRes) => {
      const b = (result) => {
        const o = { then: (res, rej) => Promise.resolve(result).then(res, rej) }
        for (const op of ['select', 'eq', 'in', 'order', 'limit']) o[op] = () => o
        o.maybeSingle = () => ({ then: (res, rej) => Promise.resolve(result).then(res, rej) })
        return o
      }
      return {
        from(table) {
          if (table === 'fills') return b({ data: [fill({ ord_no: null })], error: null })
          if (table === 'orders') return b({ data: [], error: null })
          if (table === 'settings') return b(settingsRes)
          throw new Error(`예상치 못한 테이블: ${table}`)
        },
      }
    }
    const bad = await fq.fetchFills(mk({ data: null, error: { code: '42703', message: 'x' } }), false)
    assert.equal(bad.error, null)
    assert.equal(bad.data.fills.length, 1)
    assert.equal(bad.data.commissionPct, null)
    const good = await fq.fetchFills(mk({ data: { commission_pct: 0.0140527 }, error: null }), false)
    assert.equal(good.data.commissionPct, 0.0140527)
  })
}

// ── G-CI1 · CI7 GUI main — `gui/dist/main/pnlCalendar.js` 를 fetch 스텁으로 ──
{
  // electron 은 로드만 되면 된다(ipcMain 등록은 부르지 않는다) — 설치 여부와 무관하게 가짜로 막는다.
  const Module = require('node:module')
  const origLoad = Module._load
  Module._load = function (request, ...rest) {
    if (request === 'electron') return { ipcMain: { handle() {} } }
    return origLoad.call(this, request, ...rest)
  }
  let mod
  try {
    mod = require(join(ROOT, 'gui', 'dist', 'main', 'pnlCalendar.js'))
  } catch (e) {
    console.error('pnlCalendar.js 로드 실패 — 선행: npm --prefix gui run build:main\n' + e.message)
    process.exit(1)
  } finally {
    Module._load = origLoad
  }

  const tmp = mkdtempSync(join(tmpdir(), 'test-pnl-cal-'))
  mkdirSync(tmp, { recursive: true })
  writeFileSync(join(tmp, '.env'), 'SUPABASE_URL=http://stub.invalid\nSUPABASE_SERVICE_ROLE_KEY=stubkey-0123456789\n')
  const roots = { data: tmp, code: tmp }
  const realFetch = globalThis.fetch

  /** table → {rows} | {status} 응답을 주는 fetch 스텁. 요청 URL 을 기록한다. */
  const stubFetch = (plan) => {
    const urls = []
    globalThis.fetch = async (url) => {
      urls.push(String(url))
      const u = new URL(String(url))
      const table = u.pathname.split('/').pop()
      const isEarliest = table === 'fills' && u.searchParams.get('limit') === '1'
      const r = plan[isEarliest ? 'earliest' : table]
      if (r.status) return new Response('boom', { status: r.status })
      return new Response(JSON.stringify(r.rows), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return urls
  }

  try {
    await t('[GUI] CI1 세 조회 모두 dry_run=is.false · 연도 경계 · 매도 · qty>0', async () => {
      const urls = stubFetch({ fills: { rows: [fill()] }, daily_risk: { rows: [] }, earliest: { rows: [{ filled_at: '2024-12-31T15:00:00Z' }] } })
      const r = await mod.readPnlCalendar(roots, 2026)
      assert.equal(r.error, null)
      assert.equal(urls.length, 3)
      for (const u of urls) assert.ok(u.includes('dry_run=is.false'), `dry_run 필터 누락: ${u}`)
      const f = urls.find((u) => u.includes('/fills?') && u.includes('limit=1000'))
      assert.ok(f && f.includes('side=eq.sell') && f.includes('qty=gt.0'))
      assert.ok(f.includes('filled_at=gte.2025-12-31T15:00:00Z') && f.includes('filled_at=lt.2026-12-31T15:00:00Z'))
      const d = urls.find((u) => u.includes('/daily_risk?'))
      assert.ok(d.includes('trade_date=gte.2026-01-01') && d.includes('trade_date=lte.2026-12-31'))
      assert.equal(r.earliestYear, 2025) // KST 2025-01-01
      assert.equal(r.limitReached, false)
    })

    await t('[GUI] CK10 로컬 수수료율 — 원값 그대로(판정은 렌더러) · 파일 부재 null · fills 실패면 null', async () => {
      stubFetch({ fills: { rows: [fill()] }, daily_risk: { rows: [] }, earliest: { rows: [] } })
      assert.equal((await mod.readPnlCalendar(roots, 2026)).commissionPct, null, '파일 부재인데 값을 지어냈다')
      mkdirSync(join(tmp, 'state'), { recursive: true })
      for (const v of [0.015, '0.014']) {
        writeFileSync(join(tmp, 'state', 'settings.json'), JSON.stringify({ updatedAt: 'T', settings: { commission_pct: v } }))
        assert.equal((await mod.readPnlCalendar(roots, 2026)).commissionPct, v)
      }
      stubFetch({ fills: { status: 500 }, daily_risk: { rows: [] }, earliest: { rows: [] } })
      assert.equal((await mod.readPnlCalendar(roots, 2026)).commissionPct, null)
      rmSync(join(tmp, 'state'), { recursive: true, force: true })
    })

    await t('[GUI] CI7 fills 실패 → fills=null · error≠null', async () => {
      stubFetch({ fills: { status: 500 }, daily_risk: { rows: [] }, earliest: { rows: [] } })
      const r = await mod.readPnlCalendar(roots, 2026)
      assert.equal(r.fills, null)
      assert.ok(r.error)
    })

    await t('[GUI] CI7 daily_risk 실패 → 금액 유지 · risks=null', async () => {
      stubFetch({ fills: { rows: [fill()] }, daily_risk: { status: 403 }, earliest: { rows: [] } })
      const r = await mod.readPnlCalendar(roots, 2026)
      assert.equal(r.error, null)
      assert.equal(r.fills.length, 1)
      assert.equal(r.risks, null)
      assert.ok(r.riskError)
      assert.equal(r.earliestYear, null)
    })

    await t('[GUI] CI1 렌더러 입력 검증 — 정수 연도만 쿼리에 들어간다', async () => {
      const urls = stubFetch({ fills: { rows: [] }, daily_risk: { rows: [] }, earliest: { rows: [] } })
      for (const bad of [undefined, '2026', 2026.5, 1999, 2101, NaN, '2026&dry_run=is.true']) {
        const r = await mod.readPnlCalendar(roots, bad)
        assert.ok(r.error && r.fills === null, `year=${String(bad)}`)
      }
      assert.equal(urls.length, 0, '잘못된 연도로는 요청이 나가지 않는다')
    })
  } finally {
    globalThis.fetch = realFetch
    rmSync(tmp, { recursive: true, force: true })
  }
}

console.log(`${pass}건 통과${fail ? ` · ${fail}건 실패` : ''}`)
process.exit(fail || pass === 0 ? 1 : 0)
