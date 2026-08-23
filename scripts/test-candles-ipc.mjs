#!/usr/bin/env node
/**
 * candles:read IPC 핸들러 입력 검증 회귀 테스트 — 스펙 §10.x S3 리뷰 반영.
 *
 *   node scripts/test-candles-ipc.mjs
 *
 * 네트워크·계좌·Supabase·Electron 불필요(완전 오프라인).
 * 선행: npm --prefix gui run build:main
 *   (gui/dist/main/candles.js 에 readCandles 가 export 돼야 한다)
 *
 * **커버 범위:** `gui/main/candles.ts` 의 `readCandles` 순수 함수.
 * IPC 핸들러(`registerCandles`)는 Electron 없이 부를 수 없으므로 테스트하지 않는다.
 * 핸들러는 `readCandles` 를 얇게 감싸기만 하므로 이 테스트로 IPC 검증을 대체한다.
 *
 * **path traversal 차단 케이스가 핵심이다.** ticker 화이트리스트(`/^[0-9]{6}$/`)가
 * `..`, `/`, `\`, 유니코드 정규화 우회, 컨트롤 문자를 전부 차단하는지 확인한다.
 */

import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const _require = createRequire(import.meta.url)

/* ── 빌드 산출물 로드 ──────────────────────────────────────── */

const candlesJs = join(ROOT, 'gui', 'dist', 'main', 'candles.js')
let readCandles
try {
  const mod = _require(candlesJs)
  readCandles = mod.readCandles
} catch (e) {
  console.error('candles.js 로드 실패 — 선행: npm --prefix gui run build:main')
  console.error(e.message)
  process.exit(1)
}

if (typeof readCandles !== 'function') {
  console.error(
    'readCandles 가 export 되지 않았다.\n' +
    '  gui/main/candles.ts 에 `export function readCandles` 가 있는지 확인하고\n' +
    '  npm --prefix gui run build:main 을 다시 실행한다.',
  )
  process.exit(1)
}

/* ── 테스트 픽스처 ──────────────────────────────────────────── */

/** 임시 candles 디렉토리와 더미 파일을 만든다. */
const TMP = join(tmpdir(), `test-candles-ipc-${process.pid}`)
const CANDLES_DIR = join(TMP, 'state', 'candles')
mkdirSync(CANDLES_DIR, { recursive: true })

/** 더미 캔들 파일 — 정상 티커(005930)에만 존재 */
const DUMMY_ROW = { date: '20240101', open: 70000, high: 71000, low: 69000, close: 70500, volume: 1000000 }
const DUMMY_FILE = {
  ticker: '005930',
  name: '삼성전자',
  updatedAt: '2024-01-01T00:00:00Z',
  periods: {
    D: Array.from({ length: 5 }, (_, i) => ({ ...DUMMY_ROW, date: `2024010${i + 1}` })),
    W: [DUMMY_ROW],
    M: [DUMMY_ROW],
  },
}
writeFileSync(join(CANDLES_DIR, '005930.json'), JSON.stringify(DUMMY_FILE), 'utf8')

/** 테스트용 roots mock */
const roots = { repo: ROOT, data: TMP }

/* ── 테스트 러너 ─────────────────────────────────────────────── */

let passed = 0
let failed = 0

function check(label, fn) {
  try {
    fn()
    console.log(`  pass  ${label}`)
    passed++
  } catch (e) {
    console.error(`  FAIL  ${label}`)
    console.error(`        ${e.message}`)
    failed++
  }
}

/* ── 1. 정상 케이스 ─────────────────────────────────────────── */

console.log('\n정상 케이스')

check('6자리 숫자 ticker + D + limit 5 → CandleRow[] 반환', () => {
  const result = readCandles(roots, { ticker: '005930', period: 'D', limit: 5 })
  assert.ok(Array.isArray(result), `배열이어야 한다, 실제: ${result}`)
  assert.ok(result.length > 0, '빈 배열이 아니어야 한다')
})

check('limit 이 데이터보다 크면 데이터 전체 반환 (slice(-250)이 전체)', () => {
  const result = readCandles(roots, { ticker: '005930', period: 'D', limit: 250 })
  assert.ok(Array.isArray(result))
})

check('파일이 없는 정상 ticker → null (차트만 빔)', () => {
  const result = readCandles(roots, { ticker: '000660', period: 'D', limit: 250 })
  assert.strictEqual(result, null)
})

check('limit 1 → 정상', () => {
  const result = readCandles(roots, { ticker: '005930', period: 'D', limit: 1 })
  assert.ok(Array.isArray(result) && result.length === 1)
})

check('limit 1000 → 정상', () => {
  const result = readCandles(roots, { ticker: '005930', period: 'D', limit: 1000 })
  assert.ok(Array.isArray(result))
})

check('period W → 정상', () => {
  const result = readCandles(roots, { ticker: '005930', period: 'W', limit: 100 })
  assert.ok(Array.isArray(result))
})

check('period M → 정상', () => {
  const result = readCandles(roots, { ticker: '005930', period: 'M', limit: 100 })
  assert.ok(Array.isArray(result))
})

/* ── 2. ticker 화이트리스트 — path traversal 및 형식 위반 ────── */

console.log('\nticker 검증 (6자리 숫자 외 → null)')

check('5자리 → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: '05930', period: 'D', limit: 10 }), null)
})

check('7자리 → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: '0059300', period: 'D', limit: 10 }), null)
})

check('문자 섞임(A05930) → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: 'A05930', period: 'D', limit: 10 }), null)
})

check('빈 문자열 → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: '', period: 'D', limit: 10 }), null)
})

check('null → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: null, period: 'D', limit: 10 }), null)
})

check('객체 → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: {}, period: 'D', limit: 10 }), null)
})

check('숫자 → null (typeof !== string)', () => {
  assert.strictEqual(readCandles(roots, { ticker: 5930, period: 'D', limit: 10 }), null)
})

check('공백만 → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: '      ', period: 'D', limit: 10 }), null)
})

// path traversal — join 이 정규화하더라도 regex 가 먼저 차단해야 한다
check('..\\..\\(Windows) → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: '..\\..\\', period: 'D', limit: 10 }), null)
})

check('../(Unix) → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: '../', period: 'D', limit: 10 }), null)
})

check('../../ → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: '../../etc/passwd', period: 'D', limit: 10 }), null)
})

check('절대경로(/etc/passwd) → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: '/etc/passwd', period: 'D', limit: 10 }), null)
})

check('backslash 포함(005\\930) → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: '005\\930', period: 'D', limit: 10 }), null)
})

check('슬래시 포함(005/930) → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: '005/930', period: 'D', limit: 10 }), null)
})

check('컨트롤 문자(\\x00) → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: '00593\x000', period: 'D', limit: 10 }), null)
})

check('컨트롤 문자(\\n) → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: '00593\n0', period: 'D', limit: 10 }), null)
})

// 유니코드 정규화 우회 — NFD 로 쓴 "0" 처럼 보이는 문자
check('유니코드 NFD 우회(U+FF10 전각 0) → null', () => {
  // '０' (U+FF10) 는 /^[0-9]{6}$/ 를 통과하지 않아야 한다
  const ticker = '０１２３４５' // ０１２３４５
  assert.strictEqual(readCandles(roots, { ticker, period: 'D', limit: 10 }), null)
})

check('ticker 없음(undefined) → null', () => {
  assert.strictEqual(readCandles(roots, { period: 'D', limit: 10 }), null)
})

/* ── 3. period 화이트리스트 ────────────────────────────────── */

console.log('\nperiod 검증 (D|W|M 외 → null)')

check("'d'(소문자) → null", () => {
  assert.strictEqual(readCandles(roots, { ticker: '005930', period: 'd', limit: 10 }), null)
})

check("'day' → null", () => {
  assert.strictEqual(readCandles(roots, { ticker: '005930', period: 'day', limit: 10 }), null)
})

check("빈 문자열 → null", () => {
  assert.strictEqual(readCandles(roots, { ticker: '005930', period: '', limit: 10 }), null)
})

check("null → null", () => {
  assert.strictEqual(readCandles(roots, { ticker: '005930', period: null, limit: 10 }), null)
})

check("숫자 → null", () => {
  assert.strictEqual(readCandles(roots, { ticker: '005930', period: 1, limit: 10 }), null)
})

check("undefined(필드 없음) → null", () => {
  assert.strictEqual(readCandles(roots, { ticker: '005930', limit: 10 }), null)
})

/* ── 4. limit 범위 ────────────────────────────────────────── */

console.log('\nlimit 범위 (1~1000 · 그 외 → null)')

check('0 → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: '005930', period: 'D', limit: 0 }), null)
})

check('-1 → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: '005930', period: 'D', limit: -1 }), null)
})

check('1001 → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: '005930', period: 'D', limit: 1001 }), null)
})

check('1.5(소수) → null', () => {
  // 정수 화이트리스트 — slice(-1.5) 같은 예측 어려운 크기를 원천 차단
  assert.strictEqual(readCandles(roots, { ticker: '005930', period: 'D', limit: 1.5 }), null)
})

check('문자열 "10" → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: '005930', period: 'D', limit: '10' }), null)
})

check('undefined(필드 없음) → null', () => {
  assert.strictEqual(readCandles(roots, { ticker: '005930', period: 'D' }), null)
})

/* ── 5. args 최상위 검증 ───────────────────────────────────── */

console.log('\nargs 최상위 검증')

check('null → null', () => {
  assert.strictEqual(readCandles(roots, null), null)
})

check('undefined → null', () => {
  assert.strictEqual(readCandles(roots, undefined), null)
})

check('문자열 → null', () => {
  assert.strictEqual(readCandles(roots, '005930'), null)
})

check('숫자 → null', () => {
  assert.strictEqual(readCandles(roots, 42), null)
})

check('빈 객체 → null', () => {
  assert.strictEqual(readCandles(roots, {}), null)
})

/* ── 정리 + 결과 ────────────────────────────────────────────── */

try {
  rmSync(TMP, { recursive: true, force: true })
} catch {
  // 정리 실패는 테스트 결과에 영향을 주지 않는다
}

console.log(`\n${passed + failed}건 중 ${passed}건 통과, ${failed}건 실패`)
if (failed > 0) process.exit(1)
