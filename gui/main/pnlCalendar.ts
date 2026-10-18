/**
 * 손익 달력 IPC — `fills`(매도 · KST 연도 1개) + `daily_risk` + 최초 매도 연도 (후보 CI §4.1)
 *
 * 웹 `frontend/src/lib/pnlCalendarQuery.ts` 의 GUI 판이다. 같은 3건, 같은 실패 정책.
 * **Supabase `selectRows` 만 쓴다 — KIS 무관**(후보 P 종결 규약 · `gui/main` 은 KIS 에 닿지 않는다).
 *
 * ★ **`dry_run=false` 고정이다 — 인자로 받지 않는다.** GUI 의 `riskDryRun`(지금 도는 데몬 모드)과 무관하게
 *   실거래 파티션만 본다. 세 조회 모두에 건다.
 * ★ 실패의 방향이 다르다: `fills` 실패 = 전체 실패 · `daily_risk` 실패 = % 와 대조만 끈다 · 최초 연도 실패·0건
 *   = 연도 선택만 끈다.
 */

import { ipcMain } from 'electron'

import type { Roots } from './config'
import { readLocalCommissionPct } from './fills'
import { selectRows } from './supabaseRead'

/** 한 해 매도 조회 상한. 웹 `CAL_FILL_LIMIT` 과 같아야 한다. */
export const CAL_FILL_LIMIT = 1000

export interface CalFill {
  ticker: string
  side: string
  qty: number
  price: number | null
  avg_buy_price: number | null
  /** null = 체결가 불명. 0 과 구분한다. */
  pnl: number | null
  filled_at: string
}

export interface CalRisk {
  trade_date: string
  base_equity_krw: unknown
  realized_pnl: unknown
}

export interface PnlCalendarResult {
  year: number
  /** null = 조회 실패(`error` 에 사유). 빈 배열이 아니다. */
  fills: CalFill[] | null
  /** null = `daily_risk` 조회 실패. */
  risks: CalRisk[] | null
  riskError: string | null
  limitReached: boolean
  earliestYear: number | null
  /**
   * 로컬 `state/settings.json` 의 `commission_pct` **원값**(후보 CK · 표시 전용). 판정(`readCommissionPct`)은
   * 렌더러 `shared/lib/tradeCosts.ts` 한 곳이 한다 — main 에 판독 사본을 두지 않는다. 파일 부재·판독 실패는 null.
   */
  commissionPct: unknown
  error: string | null
}

/** KST 연도 `Y` 의 UTC 경계 — 웹 `yearBounds` 와 같다. */
function yearBounds(year: number): { lo: string; hi: string } {
  return { lo: `${year - 1}-12-31T15:00:00Z`, hi: `${year}-12-31T15:00:00Z` }
}

const KST_YEAR = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric' })

export async function readPnlCalendar(roots: Roots, year: unknown): Promise<PnlCalendarResult> {
  // 렌더러 입력은 믿지 않는다 — 정수 연도만 쿼리스트링에 들어간다.
  if (typeof year !== 'number' || !Number.isInteger(year) || year < 2000 || year > 2100) {
    return { year: 0, fills: null, risks: null, riskError: null, limitReached: false, earliestYear: null, commissionPct: null, error: '연도가 올바르지 않습니다.' }
  }
  const { lo, hi } = yearBounds(year)
  const [fillsRes, riskRes, earliestRes] = await Promise.all([
    selectRows<CalFill>(
      roots.data,
      'fills',
      `select=ticker,side,qty,price,avg_buy_price,pnl,filled_at&dry_run=is.false&side=eq.sell&qty=gt.0&filled_at=gte.${lo}&filled_at=lt.${hi}&order=filled_at.asc&limit=${CAL_FILL_LIMIT}`,
    ),
    selectRows<CalRisk>(
      roots.data,
      'daily_risk',
      `select=trade_date,base_equity_krw,realized_pnl&dry_run=is.false&trade_date=gte.${year}-01-01&trade_date=lte.${year}-12-31`,
    ),
    selectRows<{ filled_at: string }>(
      roots.data,
      'fills',
      'select=filled_at&dry_run=is.false&side=eq.sell&qty=gt.0&order=filled_at.asc&limit=1',
    ),
  ])

  if (fillsRes.error) {
    return { year, fills: null, risks: null, riskError: null, limitReached: false, earliestYear: null, commissionPct: null, error: fillsRes.error }
  }
  const fills = fillsRes.rows ?? []

  let earliestYear: number | null = null
  const first = earliestRes.error ? undefined : earliestRes.rows?.[0]?.filled_at
  if (first) {
    const t = new Date(first)
    if (!Number.isNaN(t.getTime())) earliestYear = Number(KST_YEAR.format(t))
  }

  return {
    year,
    fills,
    risks: riskRes.error ? null : (riskRes.rows ?? []),
    riskError: riskRes.error,
    limitReached: fills.length >= CAL_FILL_LIMIT,
    earliestYear,
    commissionPct: readLocalCommissionPct(roots),
    error: null,
  }
}

/** `pnl-calendar:read` 핸들러 등록. 인자: `{ year }`. */
export function registerPnlCalendar(roots: Roots): void {
  ipcMain.handle(
    'pnl-calendar:read',
    (_e, args: { year?: unknown } = {}): Promise<PnlCalendarResult> => readPnlCalendar(roots, args?.year),
  )
}
