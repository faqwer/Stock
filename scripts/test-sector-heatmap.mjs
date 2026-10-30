#!/usr/bin/env node
/**
 * 섹터 히트맵 GUI 쪽(후보 DH) 값·소스 단언 — 스펙 §8 G-DH10 · G-DH11 · G-DH12 · G-DH13.
 *
 *   node scripts/test-sector-heatmap.mjs [--only DH11]
 *
 * 네트워크·Electron 불필요(완전 오프라인). 선행: npm --prefix frontend install (esbuild 로 .ts 를 메모리에서 import).
 * `--only DH11` — 이름에 그 ID 가 든 테스트만 돈다(test-gate 가 ID 별로 부른다). 하나도 안 돌면 실패다(빈 초록 방지).
 * 판정은 exit code 로만 한다.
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

/** 주석 제거 — 소스 grep 이 설명문에 걸리지 않게(문자열 리터럴 안의 `//` 는 이 대상 파일들에 없다). */
const src = (rel) =>
  readFileSync(join(ROOT, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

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

const MAIN = 'gui/main/sectorMap.ts'
const PRELOAD = 'gui/main/preload.ts'
const TSX = 'gui/renderer/src/shared/components/SectorHeatmap.tsx'
const CSS = 'gui/renderer/src/shared/components/SectorHeatmap.module.css'
const LIB = 'gui/renderer/src/shared/lib/sectorHeatmap.ts'
const TREEMAP = 'gui/renderer/src/shared/lib/treemap.ts'

const { squarify } = await loadTs(TREEMAP)
const { weightedChangePct, HEATMAP_SCALE_PCT, heatOf, sortBand, layoutGroups } = await loadTs(LIB)

// ── G-DH10 ─────────────────────────────────────────────
await t('G-DH10 GUI main 읽기 전용 — 쓰기·mkdir·rename·kis 0 · 채널 sector-map:read 인자 0', () => {
  const m = src(MAIN)
  for (const bad of ['writeFileSync', 'writeFile', 'renameSync', 'mkdirSync', 'appendFileSync', 'rmSync', 'unlinkSync'])
    assert.ok(!m.includes(bad), `sectorMap.ts 에 ${bad}`)
  assert.ok(!/kis/i.test(m), 'sectorMap.ts 에 kis')
  assert.ok(!/initMirror|heartbeat/i.test(m), 'sectorMap.ts 가 미러·하트비트에 접촉')
  assert.match(m, /ipcMain\.handle\('sector-map:read',\s*\(\)\s*[:=]/, '핸들러가 인자 0 이어야 한다')
  const p = src(PRELOAD)
  assert.match(p, /sectorMapRead:\s*'sector-map:read'/)
  assert.match(p, /ipcRenderer\.invoke\(CHANNELS\.sectorMapRead\)/, 'preload 가 인자 없이 invoke 해야 한다')
  assert.match(src('gui/main/index.ts'), /registerSectorMap\(roots\)/)
})

// ── G-DH11 ─────────────────────────────────────────────
const area = (r) => r.w * r.h
const overlap = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1e-6 &&
  Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1e-6

await t('G-DH11 squarify — 면적 합·경계·겹침 0·결정론·무효 가중치 제외', () => {
  let seed = 11
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (const rect of [{ x: 0, y: 0, w: 1000, h: 560 }, { x: 5, y: 7, w: 300, h: 900 }, { x: 0, y: 0, w: 97.3, h: 41.9 }]) {
    const items = Array.from({ length: 40 }, (_, i) => ({ id: `t${String(i).padStart(3, '0')}`, weight: 1 + Math.floor(rnd() ** 3 * 1e6) }))
    const out = squarify(items, rect)
    assert.equal(out.length, items.length)
    const sum = out.reduce((s, r) => s + area(r), 0)
    assert.ok(Math.abs(sum - rect.w * rect.h) < 1e-6 * Math.max(1, rect.w * rect.h) + 1e-6, `면적 합 ${sum} ≠ ${rect.w * rect.h}`)
    for (const r of out) {
      assert.ok(r.x >= rect.x - 1e-6 && r.y >= rect.y - 1e-6 && r.x + r.w <= rect.x + rect.w + 1e-6 && r.y + r.h <= rect.y + rect.h + 1e-6, '경계 밖')
      assert.ok(r.w > 0 && r.h > 0)
    }
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) assert.ok(!overlap(out[i], out[j]), `겹침 ${i},${j}`)
    // 면적 ∝ 가중치
    const total = items.reduce((s, it) => s + it.weight, 0)
    for (const r of out) assert.ok(Math.abs(area(r) / (rect.w * rect.h) - r.item.weight / total) < 1e-9)
    assert.deepEqual(squarify(items, rect), out, '같은 입력 → 같은 출력')
    assert.deepEqual(squarify([...items].reverse(), rect).map((r) => r.item.id), out.map((r) => r.item.id), '입력 순서와 무관')
  }
  const bad = squarify(
    [{ id: 'a', weight: 5 }, { id: 'z', weight: 0 }, { id: 'n', weight: -3 }, { id: 'x', weight: NaN }, { id: 'i', weight: Infinity }, { id: 'b', weight: 5 }],
    { x: 0, y: 0, w: 10, h: 10 },
  )
  assert.deepEqual(bad.map((r) => r.item.id).sort(), ['a', 'b'], '무효 가중치는 제외')
  assert.ok(Math.abs(bad.reduce((s, r) => s + area(r), 0) - 100) < 1e-9)
  assert.deepEqual(squarify([], { x: 0, y: 0, w: 10, h: 10 }), [])
  assert.deepEqual(squarify([{ id: 'a', weight: 1 }], { x: 0, y: 0, w: 0, h: 10 }), [])
})

await t('G-DH11 layoutGroups — 시총 없는 종목은 칸이 없다(균등 크기로 메우지 않는다) · 묶음 가중치 = 자식 합', () => {
  const st = (ticker, k200, cap, pct) => ({ ticker, name: ticker, k200, krx: '0013', marketCapKRW: cap, close: 1, changePct: pct, closeReason: null })
  const g = layoutGroups([st('a', '5', 300, 1), st('b', '5', 100, -1), st('c', '6', 0, 2), st('d', '6', 100, null)], (s) => s.k200, (k) => k, { x: 0, y: 0, w: 400, h: 400 }, 20)
  assert.deepEqual(g.map((x) => x.key).sort(), ['5', '6'])
  assert.equal(g.flatMap((x) => x.cells).length, 3, 'c(시총 0)는 칸이 없다')
  const g5 = g.find((x) => x.key === '5')
  const g6 = g.find((x) => x.key === '6')
  assert.ok(Math.abs(area(g5) / area(g6) - 4) < 1e-9, '묶음 면적비 = 자식 시총 합의 비(400:100)')
  assert.ok(Math.abs(g5.pct - 0.5) < 1e-9)
  assert.equal(g6.pct, null, '전부 미검증이면 —')
})

// ── G-DH12 ─────────────────────────────────────────────
await t('G-DH12 색 규칙 — 토큰만 · hex·초록·--space- 0 · HEATMAP_SCALE_PCT = 3', () => {
  const css = src(CSS)
  assert.ok(css.includes('--color-up') && css.includes('--color-down'), 'CSS 가 --color-up·--color-down 을 쓴다')
  for (const [name, text] of [['css', css], ['lib', src(LIB)], ['tsx', src(TSX)]]) {
    assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(text), `${name} 에 hex 색 리터럴`)
    assert.ok(!/green|--color-success|rgb\(|hsl\(/i.test(text), `${name} 에 초록·직접 색 함수`)
    assert.ok(!text.includes('--space-'), `${name} 에 --space-`)
  }
  assert.match(src(LIB), /HEATMAP_SCALE_PCT\s*=\s*3\b/)
  assert.equal(HEATMAP_SCALE_PCT, 3)
  assert.deepEqual(heatOf(null), { tone: 'none', t: 0 })
  assert.deepEqual(heatOf(0), { tone: 'flat', t: 0 })
  assert.deepEqual(heatOf(1.5), { tone: 'up', t: 0.5 })
  assert.deepEqual(heatOf(-9), { tone: 'down', t: 1 }, '3% 초과는 같은 색')
  assert.deepEqual(sortBand([{ code: 'b', changePct: null }, { code: 'z', changePct: 1 }, { code: 'a', changePct: 1 }, { code: 'c', changePct: 2 }]).map((r) => r.code), ['c', 'a', 'z', 'b'])
})

// ── G-DH13 ─────────────────────────────────────────────
await t('G-DH13 weightedChangePct — 시총가중 · null 은 분자·분모 모두 제외 · 전부 null/빈 → null', () => {
  const S = (marketCapKRW, changePct) => ({ marketCapKRW, changePct })
  assert.equal(weightedChangePct([S(300, 2), S(100, -2)]), (300 * 2 + 100 * -2) / 400)
  assert.equal(weightedChangePct([S(300, 2), S(100, null)]), 2, 'null 종목은 분모에서도 빠진다')
  assert.equal(weightedChangePct([S(100, null), S(5, null)]), null)
  assert.equal(weightedChangePct([]), null)
  assert.equal(weightedChangePct([S(100, 0)]), 0, '0% 는 모름이 아니다')
  // 역주입: null 을 분모에만 넣는 구현이면 이 픽스처가 구분해야 한다.
  const wrong = (xs) => xs.reduce((a, s) => a + s.marketCapKRW * (s.changePct ?? 0), 0) / xs.reduce((a, s) => a + s.marketCapKRW, 0)
  assert.notEqual(wrong([S(300, 2), S(100, null)]), 2)
})

await t('G-DH13 배선 — Escape · 오버레이 돌아가기 버튼(경로 줄 없음) · 섹터 영역 role=button·tabIndex·Enter/Space·aria-label', () => {
  const c = src(TSX)
  assert.match(c, /e\.key !== 'Escape'/)
  assert.ok(c.includes('aria-modal') && c.includes('e.defaultPrevented'), 'Esc 는 다른 모달·처리된 이벤트면 무시')
  assert.match(c, /aria-label="전체 섹터로 돌아가기"/, '오버레이 돌아가기 버튼')
  assert.match(c, /className=\{styles\.backOverlay\}/)
  assert.ok(!/pathRow|aria-label="섹터 경로"/.test(c), '경로 줄이 되살아났다')
  assert.match(c, /\[aria-modal="true"\], dialog\[open\]'\)\) return\s*goAll\(\)/, 'Esc → 전체')
  assert.match(c, /data-sector=\{g\.key\}/, '복귀 후 포커스 대상')
  assert.match(c, /role="button"/)
  assert.match(c, /tabIndex=\{0\}/)
  assert.ok(/e\.key === 'Enter' \|\| e\.key === ' '/.test(c))
  assert.match(c, /섹터 자세히 보기/)
  assert.ok(!/kstToday\(\).*isTradingDay|isTradingDay|marketPhase/.test(c), '렌더러에 거래일·국면 판정 금지')
})

await t('G-DH14 2차 요청 — 범례·머리 줄·출처·경고·면책 제거 · 마키 복제본 aria-hidden · reduce 처리 · 호버 규칙 · 마스크', () => {
  const c = src(TSX)
  const css = src(CSS)
  for (const bad of ['styles.legend', 'styles.swatch', 'styles.hint', 'styles.cardTitle', 'Disclaimer', 'styles.source', 'data.warnings?.map'])
    assert.ok(!c.includes(bad), `tsx 에 ${bad}`)
  assert.match(c, /aria-hidden=\{dup \? 'true' : undefined\}/, '마키 복제본 aria-hidden')
  assert.match(css, /prefers-reduced-motion: reduce\)\s*\{[^]*?\.bandTrack[^]*?animation:\s*none/, 'reduce 에서 마키·줌 animation: none')
  assert.ok(!/\.card\b/.test(css) && !c.includes('styles.card'), '바깥 카드 상자 없음(3차)')
  assert.ok(!/backdrop-filter|glass-fade/.test(css), '블러·유리 페이드 없음')
  assert.ok(!/focus-within/.test(css), '정지 선택자 focus-within(영영 참이 안 된다)')
  assert.ok(!/\.bandWrap\s*\{[^}]*(border|box-shadow)/.test(css), '업종 띠 카드 상자 금지')
  assert.match(css, /\.group\s*\{[^}]*border-radius:\s*var\(--radius-card\)/, '섹터 카드 둥근 모서리')
  assert.equal((css.match(/^\.groupBtn\s*\{/gm) || []).length, 1, '.groupBtn 블록 1개')
  assert.match(css, /\.groupBtn:hover\s*\{[^}]*filter:\s*brightness/, '섹터 영역 호버')
  assert.match(css, /\.mapDrill \.inner > \.heat:hover\s*\{[^}]*filter:\s*brightness/, '종목 칸 호버(섹터 화면)')
  assert.ok(/-webkit-mask-image: linear-gradient/.test(css) && /\bmask-image: linear-gradient/.test(css), '양끝 마스크')
  assert.ok(!/backdrop-filter/.test(css.slice(css.indexOf('.backOverlay'), css.indexOf('.backOverlay') + 600)), '오버레이 버튼에 블러 금지(G-AT2 자기 페이드 규칙)')
})

if (ONLY && pass + fail === 0) {
  console.error(`--only ${ONLY}: 돈 테스트가 0건 — ID 오타`)
  process.exit(1)
}
console.log(`섹터 히트맵 GUI: ${pass}건 통과 · ${fail}건 실패`)
process.exit(fail > 0 ? 1 : 0)
