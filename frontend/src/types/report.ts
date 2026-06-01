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
