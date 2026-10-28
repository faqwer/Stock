#!/usr/bin/env node
/**
 * 후보 BT-2 값 단언 — `G-BT2 ⓐ·ⓑ` (docs/WORK-2026-10-18-bt2-gui-start-remote-positions-warning.md §7).
 *
 *   node scripts/test-bt2.mjs [--only BT2a]
 *
 * 완전 오프라인. 렌더러 `.ts` 를 esbuild 로 메모리 번들해 그대로 실행한다(test-pnl-calendar.mjs 와 같은 방식).
 * 선행: npm --prefix frontend install (esbuild). 소스 grep 쪽(ⓒ~ⓗ)은 test-gate.mjs 가 갖는다.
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

const { unknownRemotePositions: f } = await loadTs('gui/renderer/src/lib/unknownRemotePositions.ts')
const row = (ticker, o = {}) => ({ ticker, dry_run: false, name: null, qty: 1, stop_loss: null, ...o })
const tickers = (rows) => rows.map((r) => r.ticker)

await t('BT2a 차집합 — 로컬이 아는 티커 제외', () => {
  assert.deepEqual(tickers(f([row('A'), row('B')], [{ ticker: 'A' }])), ['B'])
})
await t('BT2a 로컬 null = 공집합(판정 불가가 아니다)', () => {
  assert.deepEqual(tickers(f([row('A'), row('B')], null)), ['A', 'B'])
})
await t('BT2a 원격 [] → []', () => {
  assert.deepEqual(f([], [{ ticker: 'A' }]), [])
})
await t('BT2a 정렬·중복 제거', () => {
  assert.deepEqual(tickers(f([row('B'), row('A'), row('A')], [])), ['A', 'B'])
})
await t('BT2a dry_run 행·빈 티커 행 무시', () => {
  assert.deepEqual(tickers(f([row('A', { dry_run: true }), row(''), row('B')], [])), ['B'])
})
await t('BT2b 원격 null → null([] 아님)', () => {
  assert.equal(f(null, [{ ticker: 'A' }]), null)
  assert.equal(f(null, null), null)
})

// 후보 DB — 동일성은 티커|진입일(sync-state idOf). 진입일을 모르면 티커로만(거짓 경고 금지).
const local = (ticker, entryDate) => ({ ticker, entryDate })
await t('DBa 같은 티커·다른 진입일 → 경고 + 로컬 진입일 표기(10-28 실관측 재현)', () => {
  const out = f([row('028050', { entry_date: '2026-10-28' })], [local('028050', '2026-09-30')])
  assert.deepEqual(tickers(out), ['028050'])
  assert.equal(out[0].staleLocalEntryDate, '2026-09-30')
  assert.equal(out[0].localOlder, true)
})
await t('DBa 반대 방향(원격이 옛 문서) → localOlder false — 로컬을 옛 문서라 부르지 않는다(리뷰 차단)', () => {
  const out = f([row('028050', { entry_date: '2026-09-30' })], [local('028050', '2026-10-28')])
  assert.equal(out[0].staleLocalEntryDate, '2026-10-28')
  assert.equal(out[0].localOlder, false)
  // 로컬 진입일이 원격 앞뒤로 섞이면 단정하지 않는다
  assert.equal(f([row('A', { entry_date: 'd5' })], [local('A', 'd1'), local('A', 'd9')])[0].localOlder, false)
})
await t('DBa 같은 티커·같은 진입일 → 경고 없음', () => {
  assert.deepEqual(f([row('A', { entry_date: '2026-10-28' })], [local('A', '2026-10-28')]), [])
})
await t('DBa 티커 자체를 모르면 staleLocalEntryDate null', () => {
  const out = f([row('B', { entry_date: '2026-10-28' })], [local('A', '2026-10-28')])
  assert.equal(out[0].staleLocalEntryDate, null)
  assert.equal(out[0].localOlder, false)
})
await t('DBa 로컬 여러 진입일 중 하나가 일치 → 경고 없음 · 전부 불일치 → 정렬해 잇는다', () => {
  assert.deepEqual(f([row('A', { entry_date: 'd2' })], [local('A', 'd3'), local('A', 'd2')]), [])
  assert.equal(f([row('A', { entry_date: 'd9' })], [local('A', 'd3'), local('A', 'd1')])[0].staleLocalEntryDate, 'd1, d3')
})
await t('DBb 진입일 미지(원격 null·로컬 부재/빈 문자열) → 티커로만 잰다(경고 없음)', () => {
  assert.deepEqual(f([row('A', { entry_date: null })], [local('A', '2026-09-30')]), [])
  assert.deepEqual(f([row('A', { entry_date: '2026-10-28' })], [{ ticker: 'A' }]), [])
  assert.deepEqual(f([row('A', { entry_date: '2026-10-28' })], [local('A', '')]), [])
})

console.log(`${pass}건 통과${fail ? ` · ${fail}건 실패` : ''}`)
process.exit(fail || pass === 0 ? 1 : 0)
