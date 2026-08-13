/**
 * 대시보드가 소비하는 스냅샷 스키마.
 * 생성자: scripts/settle-day.mjs (docs/ARCHITECTURE.md §11)
 * 위치: 데이터 루트(`STOCK_ROOT`)의 state/snapshot.json — 드라이런은 state/snapshot.dryrun.json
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
  /**
   * 신규(2026-08-04) — 상세 뷰. 전부 optional이라 옛 스냅샷이 그대로 로드된다.
   * rationale은 엔진이 진입 시 기록하므로 그 이전 보유분은 null이다(소급 없음).
   * settle-day가 300자로 자르고 개행을 정규화해서 싣는다 — 소비 측에서 다시 자르지 않는다.
   */
  rationale?: string | null
  /** 'YYYY-MM-DD'(KST). 캔들 위 진입 마커용 */
  entryDate?: string | null
  /** 트레일링선 = peakPrice × (1 - trailPct/100). trailingActive 불리언만으로는 못 그린다. */
  peakPrice?: number | null
  trailPct?: number | null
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

/**
 * 실제 체결 결과(trades.jsonl의 FILL_CONFIRMED). TradeInfo는 주문 이벤트라 별개다.
 * reason·strategyTag는 orderId 조인 결과라 어제 주문의 오늘 체결에서는 null일 수 있다.
 */
export interface FillInfo {
  time: string | null
  ticker: string
  side: Side
  filledQty: number | null
  avgFillPrice: number | null
  /** 매도만 값을 갖는다. null이면 매수이거나 체결가 미확인 — side로 구분한다. */
  realizedPnl: number | null
  reason: string | null
  strategyTag: string | null
  dryRun: boolean
}

/** plan-*.json의 entry.mode. 진입 조건의 성격을 가른다. */
export type EntryMode = 'MARKET_OPEN' | 'LIMIT_ON_DIP' | 'BREAKOUT'

export interface WatchlistItem {
  ticker: string
  name: string | null
  strategyTag: string | null
  conviction: Conviction | null
  /**
   * 신규(2026-08-04) — 상세 뷰. 전부 optional(옛 스냅샷은 4필드만 갖는다).
   * 출처는 전부 plan-*.json의 candidates[]다. budgetKRW·entry.splits[]는 의도적으로
   * 빠져 있다 — 예산 절대액·비중은 계좌 규모를 역산하는 단서다(§11).
   */
  rationale?: string | null
  financialGrade?: string | null
  entryMode?: EntryMode | null
  triggerPrice?: number | null
  maxPrice?: number | null
  plannedStopLoss?: number | null
  plannedTp1?: number | null
  plannedTp2?: number | null
  riskReward?: number | null
}

export interface Snapshot {
  date: string
  generatedAt: string
  mode: TradingMode
  /**
   * 신규(2026-08-03). mode와 별개 축이다 — paper여도 실제 모의주문이 나가므로 dryRun=false다.
   * true면 이 스냅샷 전체가 드라이런 실행 기준이라 실거래 실적이 아니다.
   * 매매 집계는 trades.jsonl의 dryRun 표식으로, 포지션은 positions.dryrun.json 분리로
   * 각각 격리된다(S-1). 옛 스냅샷에는 필드가 없어 optional.
   * 스냅샷 파일 자체도 모드별로 갈린다(S-3) — 드라이런은 state/snapshot.dryrun.json에 쓰고
   * 커밋되지 않는다. 배포된 이 파일에 dryRun: true가 보인다면 수동 복사 등 비정상 경로다.
   */
  dryRun?: boolean
  regime: RegimeInfo | null
  portfolio: PortfolioSummary
  positions: PositionInfo[]
  todayTrades: TradeInfo[]
  /** 신규(2026-08-03). 옛 스냅샷에는 없으므로 optional — 소비 측에서 `?? []`로 방어한다. */
  todayFills?: FillInfo[]
  watchlist: WatchlistItem[]
  disclaimer: string
}
