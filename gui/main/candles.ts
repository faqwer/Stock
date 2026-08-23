/**
 * 캔들 IPC 핸들러 (T-1d 세션 3).
 *
 * `dataRoot/state/candles/<ticker>.json` 을 읽어 `periods[period]` 배열의
 * 뒤에서 `limit` 개만 반환한다. 파일이 없거나 읽기 실패면 null — 캔들은
 * 표시용이라 없으면 차트만 비면 된다(스펙 §세션 3 · CLAUDE.md 함정).
 *
 * **읽기 전용 · 쓰기 없음.** 캔들은 fetch-candles.mjs 가 쓰고 이 핸들러는
 * 읽기만 한다.
 *
 * **하트비트를 건드리지 않는다.** 읽기 전용 핸들러가 initMirror 를 부르면
 * 감시자에게 "데몬이 살아 있다"는 거짓 신호를 보낸다(세션 1 §7.1(1) 같은 이유).
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { ipcMain } from 'electron'

import type { Roots } from './config'

/** 로컬 캔들 파일 shape — fetch-candles.mjs 가 저장하는 형태 */
interface CandleRow {
  date: string
  open: number
  high: number
  low: number
  close: number
  volume: number
}

interface CandleFile {
  ticker: string
  name: string | null
  updatedAt: string
  periods: {
    D?: CandleRow[]
    W?: CandleRow[]
    M?: CandleRow[]
  }
}

/** KIS 종목코드: 6자리 숫자(005930·000660 등). path traversal 차단. */
const TICKER_RE = /^[0-9]{6}$/

/**
 * 입력 검증 + 파일 읽기를 순수 함수로 분리한다.
 *
 * IPC 핸들러는 이 함수를 얇게 감싸므로 `scripts/test-candles-ipc.mjs` 가
 * Electron 없이 순수하게 부를 수 있다.
 *
 * **ticker 검증 순서 (path traversal 방어):**
 * 1. typeof 'string' → 2. TICKER_RE(/^[0-9]{6}$/) → 3. period → 4. limit → 파일 읽기.
 *
 * regex 실패는 로그를 남기지 않는다 — DoS 로그 홍수 방지(§10 조용히 fallback 결정).
 */
export function readCandles(
  roots: Roots,
  args: unknown,
): CandleRow[] | null {
  if (!args || typeof args !== 'object') return null
  const { ticker, period, limit } = args as Record<string, unknown>

  // 1. typeof
  if (typeof ticker !== 'string') return null
  // 2. regex — 6자리 숫자만 통과. `..`, `/`, `\`, 유니코드 등 전부 차단.
  if (!TICKER_RE.test(ticker)) return null
  // 3. period 화이트리스트
  if (period !== 'D' && period !== 'W' && period !== 'M') return null
  // 4. limit — 정수 1~1000. 소수를 통과시키면 slice(-1.5) 처럼 예측 어려운 크기가 나온다.
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 1000) return null

  const filePath = join(roots.data, 'state', 'candles', `${ticker}.json`)

  let parsed: CandleFile
  try {
    const raw = readFileSync(filePath, 'utf8')
    parsed = JSON.parse(raw) as CandleFile
  } catch {
    // 파일 없음 또는 읽기 실패 → null. 차트만 빈다.
    return null
  }

  const rows = parsed?.periods?.[period]
  if (!Array.isArray(rows) || rows.length === 0) return null

  // 파일은 오래된 것부터 저장돼 있다(fetch-candles.mjs §7.2 저장 순서).
  // limit 개만 내보낸다 — 뒤에서 자른다(최신 N봉).
  return rows.slice(-limit)
}

/**
 * `candles:read` 핸들러를 ipcMain 에 등록한다.
 *
 * 호출 파라미터: `{ ticker: string, period: 'D'|'W'|'M', limit: number }`.
 * 반환: `CandleRow[]` (오래된 것부터 정렬, limit 개) 또는 `null`.
 */
export function registerCandles(roots: Roots): void {
  ipcMain.handle('candles:read', (_event, args: unknown): CandleRow[] | null => {
    return readCandles(roots, args)
  })
}
