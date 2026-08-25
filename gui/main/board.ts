/**
 * 통합 보드 IPC — `positions` · `watchlist` · `orders` (WORK-2026-08-25 §5)
 *
 * S4 는 **GUI 에 이미 있던 화면을 웹 것으로 바꾼다.** 기존 4개 섹션은 `snapshot.json`(장후
 * 기준)을 읽어 장중에는 오늘을 말하지 못했고, 포착 종목의 **현재가는 로컬 파일에 아예
 * 없었다** — 데몬이 `markWatchPrice()` 로 미러에만 밀어 올리기 때문이다.
 *
 * ★ **`postgres_changes` 를 쓰지 않는다.** 여기는 main 의 REST 조회라 애초에 구독이 아니지만,
 *   `positions`·`watchlist` 가 Realtime 금지 대상이라는 사실을 여기에도 적어 둔다 —
 *   DELETE 가 RLS 를 우회하는데 데몬은 이 두 테이블의 행을 **실제로 지운다**(청산·탈락).
 *
 * ★ **`dry_run` 파티션** — S2·S3 과 같은 규약. 빠뜨리면 가짜 보유가 실보유로 섞인다.
 *
 * ★ **정렬은 화면이 한다.** 여기서 `order=` 를 걸지 않는 이유는, 보유는 `entry_date`,
 *   포착은 `added_at` 오름차순인데 **둘 다 null 일 수 있고** 그때 티커순으로 떨어져야
 *   하기 때문이다. PostgREST 의 nulls 처리에 기대는 것보다 순수 함수가 명시적이다.
 */

import { ipcMain } from 'electron'

import type { Roots } from './config'
import { selectRows } from './supabaseRead'

export interface TrailingStopRow {
  activateAtPct?: number
  trailPct?: number
  active?: boolean
  peakPrice?: number
}
// ↑ **jsonb 안은 camelCase 다.** 컬럼명은 snake_case 지만 값은 엔진이 쓴 객체가
//   그대로 들어간다(engine/risk.mjs). 웹 `lib/types.ts` 의 TrailingStop 과 같은 형태여야 한다.

export interface PositionRow {
  ticker: string
  dry_run: boolean
  name: string | null
  market: string | null
  qty: number
  avg_price: number
  last_price: number | null
  entry_date: string | null
  holding_days: number | null
  /** null = 손절 감시 없음. **화면이 크게 알려야 한다.** */
  stop_loss: number | null
  take_profit_1: number | null
  take_profit_2: number | null
  trailing_stop: TrailingStopRow | null
  /** 미체결 주문 부착 = 손절·익절 판정 스킵 상태. */
  pending: boolean
  strategy_key: string | null
  rationale: string | null
  updated_at: string
}

export interface WatchlistRow {
  ticker: string
  dry_run: boolean
  name: string | null
  market: string | null
  added_at: string
  source: string | null
  rationale: string | null
  strategy_tag: string | null
  entry_min_price: number | null
  entry_max_price: number | null
  /** 진입 트리거가(v11). `entry_min_price` 와 다른 값이다 — v11 미적용 DB 는 키가 없다. */
  trigger_price?: number | null
  stop_loss: number | null
  take_profit_1: number | null
  take_profit_2: number | null
  risk_reward: number | null
  budget_krw: number | null
  /** 포착 당시 가격. 데몬이 처음 조회한 시점에 확정하고 이후 덮지 않는다. */
  captured_price: number | null
  /** 최근 조회가(60초 폴링). */
  last_price: number | null
  last_price_at: string | null
  gate_status: string | null
  gate_reason: string | null
  gate_checked_at: string | null
}

export interface OrderRow {
  id: number
  client_key: string
  ticker: string
  side: string
  qty: number
  /** 시장가면 null. */
  price: number | null
  market_order: boolean
  ord_no: string | null
  reason: string | null
  strategy_tag: string | null
  dry_run: boolean
  placed_at: string
}

export interface RowsResult<T> {
  rows: T[] | null
  error: string | null
}

export async function readPositions(roots: Roots, dryRun: boolean): Promise<RowsResult<PositionRow>> {
  return selectRows<PositionRow>(roots.data, 'positions', `select=*&dry_run=is.${dryRun}`)
}

export async function readWatchlist(roots: Roots, dryRun: boolean): Promise<RowsResult<WatchlistRow>> {
  return selectRows<WatchlistRow>(roots.data, 'watchlist', `select=*&dry_run=is.${dryRun}`)
}

/**
 * 오늘(KST) 낸 주문. 상세 창이 종목별로 걸러 쓴다.
 *
 * **KST 자정을 UTC 로 환산해 넘긴다** — `placed_at` 이 timestamptz 라 UTC 로 비교되고,
 * 로컬 날짜 문자열을 그대로 쓰면 00:00~09:00 KST 주문이 어제로 밀린다.
 */
export async function readTodayOrders(roots: Roots, dryRun: boolean): Promise<RowsResult<OrderRow>> {
  const kstMidnightUtc = kstMidnightAsUtcIso()
  return selectRows<OrderRow>(
    roots.data,
    'orders',
    `select=*&dry_run=is.${dryRun}&placed_at=gte.${encodeURIComponent(kstMidnightUtc)}&order=placed_at.desc`,
  )
}

/** 오늘 KST 자정의 UTC ISO 문자열. */
function kstMidnightAsUtcIso(): string {
  const kstNow = new Date(Date.now() + 9 * 3600 * 1000)
  const y = kstNow.getUTCFullYear()
  const m = kstNow.getUTCMonth()
  const d = kstNow.getUTCDate()
  // KST 자정 = 그날 00:00 KST = 전날 15:00 UTC
  return new Date(Date.UTC(y, m, d, 0, 0, 0) - 9 * 3600 * 1000).toISOString()
}

export function registerBoard(roots: Roots): void {
  ipcMain.handle('positions:read', (_e, a: { dryRun?: unknown } = {}) => readPositions(roots, a?.dryRun === true))
  ipcMain.handle('watchlist:read', (_e, a: { dryRun?: unknown } = {}) => readWatchlist(roots, a?.dryRun === true))
  ipcMain.handle('orders:read', (_e, a: { dryRun?: unknown } = {}) => readTodayOrders(roots, a?.dryRun === true))
}
