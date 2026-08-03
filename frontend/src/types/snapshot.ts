/**
 * 대시보드가 소비하는 스냅샷 스키마.
 * 생성자: scripts/settle-day.mjs (docs/ARCHITECTURE.md §11)
 * 위치: frontend/public/state/snapshot.json
 */

export type Regime = 'UPTREND' | 'SIDEWAYS' | 'CORRECTION' | 'DOWNTREND'
export type Side = 'buy' | 'sell'
export type Conviction = 'HIGH' | 'MEDIUM' | 'LOW'
export type TradingMode = 'paper' | 'live'

export interface RegimeInfo {
  regime: Regime
  confidence: number
  evidence: string[]
}

export interface PortfolioSummary {
  positionsCount: number
  totalUnrealizedPct: number
  todayRealizedPnlPct: number
  // 주문 이벤트 건수다(settle-day.mjs가 !t.event로 집계). 체결 건수가 아니다 —
  // 어제 주문이 오늘 체결되면 이 값은 0이면서 unpricedSellCount는 0이 아닐 수 있다.
  todayTradeCount: number
  // 신규(2026-07-29): settle-day.estimateRealized 재작성. 대시보드에서 참조하지 않아도
  // 스냅샷과 타입이 어긋나지 않게 optional로 노출한다. 표기는 dashboard-designer 담당.
  todayRealizedPnlKRW?: number
  todayRealizedBaseKRW?: number
  unpricedSellCount?: number
}

export interface EodExit {
  reason: string
  scheduledAt: string
}

export interface PositionInfo {
  ticker: string
  name: string | null
  qty: number
  avgPrice: number
  lastPrice: number
  unrealizedPct: number | null
  holdingDays: number
  strategyTag: string | null
  stopLoss: number | null
  tp1: number | null
  tp2: number | null
  trailingActive: boolean
  eodExit: EodExit | null
}

export interface TradeInfo {
  time: string | null
  ticker: string
  side: Side
  qty: number
  price: number | null
  reason: string
  strategyTag: string | null
  dryRun: boolean
}

export interface WatchlistItem {
  ticker: string
  name: string | null
  strategyTag: string | null
  conviction: Conviction | null
}

export interface Snapshot {
  date: string
  generatedAt: string
  mode: TradingMode
  regime: RegimeInfo | null
  portfolio: PortfolioSummary
  positions: PositionInfo[]
  todayTrades: TradeInfo[]
  watchlist: WatchlistItem[]
  disclaimer: string
}
