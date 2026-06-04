export type Verdict = '적극 매수' | '분할 매수' | '관망' | '비중 축소' | '매도'
export type Grade = 'A' | 'B' | 'C' | 'D'
export type Sentiment = '긍정' | '중립' | '부정'

export interface ReportTargets {
  targetReturnPctConservative: number | null
  targetReturnPctOptimistic: number | null
  targetPriceConservative: number | null
  targetPriceOptimistic: number | null
  stopLossPrice1: number | null
  stopLossPct1: number | null
  stopLossPriceAll: number | null
  stopLossPctAll: number | null
  fundamentalStopNote?: string | null
  entryTiming: string | null
  riskRewardRatioFirst: string | null
  riskRewardRatioAverage: string | null
}

export interface FinancialSignal {
  grade: Grade | null
  highlights: string[]
  risks: string[]
}

export interface NewsSentimentSignal {
  sentiment: Sentiment | null
  positiveCount: number | null
  negativeCount: number | null
  positives: string[]
  negatives: string[]
}

export interface IndustryOutlookSignal {
  outlook: Sentiment | null
  notes: string[]
}

export interface ReportSignals {
  financial: FinancialSignal
  newsSentiment: NewsSentimentSignal
  industryOutlook: IndustryOutlookSignal
}

export interface PriceMeta {
  previousClose: number | null
  changePct: number | null
  marketTimeISO: string | null
  currency: string | null
  source: string | null
}

export interface InvestmentReport {
  ticker: string
  name: string
  market: string
  currentPrice: number | null
  /** 0단계 시세 스크립트(`scripts/get-price.mjs`) 출력 메타 — 분석시점가의 출처/시각 추적용 */
  priceMeta?: PriceMeta | null
  generatedAt: string
  verdict: Verdict | null
  summary: string | null
  targets: ReportTargets
  signals: ReportSignals
  rationale: string[]
  conflicts: string[]
  disclaimer: string
}

/** 리포트 목록 항목 */
export interface ReportListItem {
  ticker: string
  name: string
  market: string
  verdict: Verdict | null
  generatedAt: string
  filePath: string
}

/* ── 유망 종목 발굴(Discovery) ──────────────────────────────
   emerging-stock-scout 에이전트가 산출하는 발굴 리스트 타입.
   가격 필드는 없음(LLM 추측가 금지 정책) — 모멘텀/테마/수급 신호만 담는다. */

export type RiskLevel = 'Low' | 'Medium' | 'High'

/** 발굴 성향: 성장·모멘텀(공격) / 안정·방어·배당 */
export type DiscoveryStyle = 'momentum' | 'stable'

/** 발굴된 개별 종목 */
export interface DiscoveredStock {
  /** 6자리 종목코드 */
  ticker: string
  name: string
  market: 'KOSPI' | 'KOSDAQ'
  /** 소속 섹터/테마 */
  sector: string
  /** 발굴 성향(없으면 momentum로 간주) */
  style?: DiscoveryStyle
  /** 추천강도 1~5 */
  conviction: number
  riskLevel: RiskLevel
  /** 켜진 신호(모멘텀 또는 안정 신호) */
  signals: string[]
  /** 2~3줄 코멘트 */
  comment: string
}

/** 현재 주도 섹터/테마 */
export interface LeadingTheme {
  name: string
  reason: string
}

/** 발굴 리스트 전체 — discovered-list.json 1개 파일로 전량 교체(최신화)된다 */
export interface DiscoveryListData {
  /** ISO — 갱신할 때마다 최신화 */
  generatedAt: string
  /** YYYY-MM-DD 기준일 */
  asOfDate: string
  /** 예: "KOSPI/KOSDAQ" */
  marketScope: string
  leadingThemes: LeadingTheme[]
  stocks: DiscoveredStock[]
  disclaimer: string
}
