#!/usr/bin/env node
/**
 * 섹터 히트맵 두 사본 동치 + 시점 라벨 (후보 DI · 스펙 §6 W1·W2·W6 · §8.1 G-DI14 · G-DI18 라벨 · G-DI8 렌더러 phaseOf).
 *
 *   node scripts/test-sector-heatmap-parity.mjs [--only DI14]
 *
 * 같은 케이스 배열을 GUI(`gui/renderer/src/shared/lib/`)·웹(`frontend/src/lib/`) 사본에 돌려 출력이 같은지 잰다
 * (`test-candle-geometry.mjs` 의 loadTs 패턴). 네트워크·Electron 불필요. 선행: npm --prefix frontend install.
 * `--only` 는 이름에 그 ID 가 든 테스트만 돈다(하나도 안 돌면 실패). 판정은 exit code 로만 한다.
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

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
  const out = esbuild.buildSync({
    entryPoints: [join(ROOT, rel)],
    bundle: true,
    write: false,
    format: 'esm',
    target: 'es2022',
    platform: 'node',
    logLevel: 'silent',
  })
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text, 'utf8').toString('base64')}`)
}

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

const COPIES = {
  gui: { lib: await loadTs('gui/renderer/src/shared/lib/sectorHeatmap.ts'), tm: await loadTs('gui/renderer/src/shared/lib/treemap.ts') },
  web: { lib: await loadTs('frontend/src/lib/sectorHeatmap.ts'), tm: await loadTs('frontend/src/lib/treemap.ts') },
}
/** 두 사본에 같은 함수를 돌려 결과가 같은지 + 그 결과를 돌려준다. */
const both = (pick, ...args) => {
  const g = pick(COPIES.gui)(...args)
  const w = pick(COPIES.web)(...args)
  assert.deepEqual(w, g, `웹 사본 출력이 GUI 와 다르다: ${JSON.stringify(args).slice(0, 200)}`)
  return g
}

const ITEMS = [
  { id: 'a', weight: 50 }, { id: 'b', weight: 30 }, { id: 'c', weight: 30 }, { id: 'd', weight: 7 },
  { id: 'e', weight: 0 }, { id: 'f', weight: -3 }, { id: 'g', weight: Number.NaN }, { id: 'h', weight: 1 },
]
const RECT = { x: 0, y: 0, w: 400, h: 240 }
const S = (ticker, cap, pct, k200 = '5', krx = '0013') => ({ ticker, name: `N${ticker}`, k200, krx, marketCapKRW: cap, close: null, changePct: pct, closeReason: pct == null ? 'NOT_LIVE' : null })

await t('G-DI14 ★ 원문 동일 — 머리 주석·타입 import·사본 안내 줄을 뺀 나머지가 바이트 단위로 같다(케이스가 닿지 않는 분기의 드리프트도 잡는다)', () => {
  const norm = (rel) =>
    readFileSync(join(ROOT, rel), 'utf8')
      .replace(/\r\n/g, '\n')
      .replace(/^\/\*\*[\s\S]*?\*\/\n/, '') // 첫 머리 주석 블록
      .split('\n')
      .filter((l) => !/^import type \{ SectorMapBandRow, SectorMapStock \} from /.test(l) && !/^\/\/ ⚠️ (웹|GUI) 사본 `/.test(l))
      .join('\n')
  for (const f of ['sectorHeatmap.ts', 'treemap.ts']) {
    const g = norm(`gui/renderer/src/shared/lib/${f}`)
    const w = norm(`frontend/src/lib/${f}`)
    assert.ok(g.length > 1000, `${f} 정규화 결과가 비었다(죽은 단언 방지)`)
    assert.equal(w, g, `${f}: 웹 사본이 GUI 원문과 다르다 — 한쪽만 고치지 마라`)
  }
})

await t('G-DI14 ★ squarify — 두 사본 같은 출력 · 면적 합 = 컨테이너 · 경계 안 · 겹침 0 · 결정론 · 비양수 제외', () => {
  const out = both((c) => c.tm.squarify, ITEMS, RECT)
  assert.deepEqual(out.map((p) => p.item.id), ['a', 'b', 'c', 'd', 'h'], '비양수·NaN 가중치를 제외하지 않았거나 정렬이 다르다')
  const area = out.reduce((s, p) => s + p.w * p.h, 0)
  assert.ok(Math.abs(area - RECT.w * RECT.h) < 1e-6, `면적 합 ${area}`)
  for (const p of out) assert.ok(p.x >= -1e-9 && p.y >= -1e-9 && p.x + p.w <= RECT.w + 1e-9 && p.y + p.h <= RECT.h + 1e-9, '경계 밖')
  for (let i = 0; i < out.length; i++)
    for (let j = i + 1; j < out.length; j++) {
      const a = out[i]
      const b = out[j]
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
      assert.ok(!(ox > 1e-6 && oy > 1e-6), `겹침 ${a.item.id}·${b.item.id}`)
    }
  assert.deepEqual(both((c) => c.tm.squarify, [...ITEMS].reverse(), RECT), out, '입력 순서가 결과를 바꾼다(결정론)')
  assert.deepEqual(both((c) => c.tm.squarify, ITEMS, { x: 0, y: 0, w: 0, h: 10 }), [])
})

await t('G-DI14 ★ weightedChangePct — null 은 분자·분모 모두 제외 · 크기 비양수 제외 · 전부 null = null', () => {
  assert.equal(both((c) => c.lib.weightedChangePct, [S('1', 100, 2), S('2', 300, -2), S('3', 1000, null)]), -1)
  assert.equal(both((c) => c.lib.weightedChangePct, [S('1', 100, null), S('2', 0, 5)]), null)
  assert.equal(both((c) => c.lib.weightedChangePct, []), null)
})

await t('G-DI14 heatOf · pctText · capText · sortBand · layoutGroups — 두 사본 같은 출력', () => {
  for (const v of [null, 0, 1.5, -4, Number.NaN]) both((c) => c.lib.heatOf, v)
  for (const v of [null, 0, 1.234, -0.005, 12]) both((c) => c.lib.pctText, v)
  for (const v of [null, 5e7, 3.2e11, 1.23456e13, -1]) both((c) => c.lib.capText, v)
  both((c) => c.lib.sortBand, [
    { code: '0013', name: 'A', changePct: null, tradeValueMillionKRW: null },
    { code: '0005', name: 'B', changePct: 1, tradeValueMillionKRW: 1 },
    { code: '0002', name: 'C', changePct: 1, tradeValueMillionKRW: 2 },
  ])
  const stocks = [S('1', 900, 1, '5'), S('2', 300, -1, '5', null), S('3', 500, null, '6'), S('4', 0, 2, '6')]
  both((c) => (...a) => c.lib.layoutGroups(...a, (s) => s.k200, (k) => `K${k}`, RECT, 20, 3, 6), stocks)
})

await t('G-DI14 ★ closeReasonText(NOT_LIVE 포함) · unverifiedText · kstHHMM — 두 사본 같은 출력', () => {
  assert.equal(both((c) => c.lib.closeReasonText, 'NOT_LIVE'), '시가 미형성')
  for (const code of ['NO_TODAY_BAR', 'COLLECTED_EARLY', 'COLLECTED_LATE', 'X', null]) both((c) => c.lib.closeReasonText, code)
  assert.equal(both((c) => c.lib.unverifiedText, 'EARLY', 'NOT_LIVE'), '시세 미확인(시가 미형성)')
  assert.equal(both((c) => c.lib.unverifiedText, 'JUST_CLOSED', 'NOT_LIVE'), '시세 미확인(시가 미형성)')
  assert.equal(both((c) => c.lib.unverifiedText, 'CLOSE', 'COLLECTED_LATE'), '종가 미검증(16:00 이후 수집)', '③ 툴팁 문구가 바뀌었다')
  assert.equal(both((c) => c.lib.kstHHMM, '2026-11-02T06:31:05.000Z'), '15:31')
  assert.equal(both((c) => c.lib.kstHHMM, '2026-11-02T00:03:59Z'), '09:03')
  for (const v of [null, '', 'nope', undefined]) assert.equal(both((c) => c.lib.kstHHMM, v), null)
})

await t('G-DI8 ★ (렌더러) phaseOf — 닫힌 집합 그대로 · 부재·모르는 값 = CLOSE · 두 사본 같은 출력', () => {
  assert.equal(both((c) => c.lib.phaseOf, { phase: 'EARLY' }), 'EARLY')
  assert.equal(both((c) => c.lib.phaseOf, { phase: 'JUST_CLOSED' }), 'JUST_CLOSED')
  assert.equal(both((c) => c.lib.phaseOf, { phase: 'CLOSE' }), 'CLOSE')
  for (const d of [{}, null, undefined, { phase: 'early' }, { phase: 1 }, { phase: 'INTRADAY' }]) assert.equal(both((c) => c.lib.phaseOf, d), 'CLOSE')
})

await t('G-DI18 ★ (라벨) JUST_CLOSED 라벨에 "종가" 0 · "장 마감 직후" 포함 · CLOSE = "장후 종가" 불변 · EARLY = "장 초반 HH:MM" · 두 사본 같은 출력', () => {
  const jc = both((c) => c.lib.phaseLabel, 'JUST_CLOSED', '15:32')
  assert.equal(jc, '장 마감 직후(15:32 관측)')
  assert.ok(!jc.includes('종가'), 'JUST_CLOSED 라벨에 "종가"')
  const jcNo = both((c) => c.lib.phaseLabel, 'JUST_CLOSED', null)
  assert.equal(jcNo, '장 마감 직후(관측)')
  assert.ok(!jcNo.includes('종가'))
  assert.equal(both((c) => c.lib.phaseLabel, 'CLOSE', null), '장후 종가')
  assert.equal(both((c) => c.lib.phaseLabel, 'CLOSE', '15:50'), '장후 종가', '③ 라벨이 시각을 싣는다')
  assert.equal(both((c) => c.lib.phaseLabel, 'EARLY', '09:04'), '장 초반 09:04')
  assert.ok(!both((c) => c.lib.phaseLabel, 'EARLY', '09:04').includes('종가'))
  assert.ok(!both((c) => c.lib.unverifiedText, 'JUST_CLOSED', null).includes('종가'), '장중 회색 칸 툴팁에 "종가"')
})

await t('G-DK10 ★ (원천) providerOf · asOfLabel · showStaleBadge · unverifiedLabel · KRX_NO_VALUE — KRX 문서 = 전 거래일 종가 기준 · 한국거래소 통계정보 · 배지 없음 · 옛 문서 = 현행 · 두 사본 같은 출력', () => {
  const KRX = { asOfDate: '2026-11-02', phase: 'CLOSE', source: { provider: 'KRX' } }
  const OLD = { asOfDate: '2026-11-02', phase: 'JUST_CLOSED', priceAt: '2026-11-02T06:32:00Z', source: { masterMTime: null } }
  assert.equal(both((c) => () => c.lib.KRX_ATTRIBUTION), '한국거래소 통계정보', '약관 §10③ 출처 문구가 바뀌었다')
  assert.equal(both((c) => c.lib.providerOf, KRX), 'KRX')
  for (const d of [OLD, {}, null, undefined, { source: { provider: 'krx' } }, { source: null }]) assert.equal(both((c) => c.lib.providerOf, d), null)
  assert.equal(both((c) => c.lib.asOfLabel, KRX), '전 거래일 종가 기준 · 한국거래소 통계정보')
  assert.equal(both((c) => c.lib.asOfLabel, OLD), '장 마감 직후(15:32 관측)', '옛 문서 라벨이 바뀌었다')
  assert.equal(both((c) => c.lib.asOfLabel, { asOfDate: '2026-11-02' }), '장후 종가')
  assert.ok(!both((c) => c.lib.asOfLabel, OLD).includes('한국거래소') && !both((c) => c.lib.asOfLabel, OLD).includes('전 거래일'), '옛 문서에 거래소 출처·전 거래일 문구')
  // 배지 — KRX 는 어떤 날짜에도 false(최신 자료 아님 배지 없음 · 2026-11-03 판정) · 옛 문서는 기준일 ≠ 오늘
  for (const today of ['2026-11-02', '2026-11-03', '2026-11-10']) assert.equal(both((c) => c.lib.showStaleBadge, KRX, today), false, `KRX 문서에 배지(${today})`)
  assert.equal(both((c) => c.lib.showStaleBadge, OLD, '2026-11-02'), false)
  assert.equal(both((c) => c.lib.showStaleBadge, OLD, '2026-11-03'), true)
  assert.equal(both((c) => c.lib.closeReasonText, 'KRX_NO_VALUE'), '거래소 값 없음')
  assert.equal(both((c) => c.lib.unverifiedLabel, KRX, 'KRX_NO_VALUE'), '값 없음(거래소 값 없음)')
  assert.equal(both((c) => c.lib.unverifiedLabel, OLD, 'NOT_LIVE'), '시세 미확인(시가 미형성)')
  assert.equal(both((c) => c.lib.unverifiedLabel, { asOfDate: 'x' }, 'COLLECTED_LATE'), '종가 미검증(16:00 이후 수집)')
})

if (ONLY && pass + fail === 0) {
  console.error(`--only ${ONLY}: 돈 테스트가 0건 — ID 오타`)
  process.exit(1)
}
console.log(`섹터 히트맵 두 사본 동치: ${pass}건 통과 · ${fail}건 실패`)
process.exit(fail > 0 ? 1 : 0)
