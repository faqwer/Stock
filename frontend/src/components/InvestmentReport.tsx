import { useState } from 'react'
import type { InvestmentReport as IReport } from '../types/report'
import { useQuote, type ChartInterval } from '../hooks/useQuote'
import VerdictBadge from './VerdictBadge'
import TargetMetrics from './TargetMetrics'
import LivePrice from './LivePrice'
import PriceChart from './PriceChart'
import { FinancialSignalCard, NewsSentimentCard, IndustryOutlookCard } from './SignalCard'
import RationaleList from './RationaleList'
import Disclaimer from './Disclaimer'
import styles from './InvestmentReport.module.css'

interface Props {
  report: IReport | null
  loading: boolean
  error: string | null
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 분석`
}

export default function InvestmentReport({ report, loading, error }: Props) {
  // 차트 주기(주봉/월봉) — 훅은 조기 return 전에 호출해야 하므로 최상단에 둔다.
  const [chartInterval, setChartInterval] = useState<ChartInterval>('1wk')
  const quote = useQuote(report?.ticker ?? null, report?.market ?? null, chartInterval)

  if (loading) {
    return <div className={styles.emptyState} role="status" aria-live="polite">리포트를 불러오는 중...</div>
  }

  if (error) {
    return <div className={styles.emptyState} role="alert">{error}</div>
  }

  if (!report) {
    return <div className={styles.emptyState}>좌측 목록에서 종목을 선택하세요.</div>
  }

  return (
    <main className={styles.report} aria-label={`${report.name} 투자 분석 리포트`}>
      {/* 헤더 */}
      <header className={styles.reportHeader}>
        <div className={styles.tickerRow}>
          <h1 className={styles.tickerName}>{report.name}</h1>
          <span className={styles.tickerMeta}>{report.market} {report.ticker}</span>
        </div>

        <div className={styles.verdictRow}>
          <VerdictBadge verdict={report.verdict} />
        </div>

        {/* 분석시점가 vs 실시간(지연) 현재가 */}
        <LivePrice
          snapshot={report.currentPrice}
          live={quote.data?.price}
          marketTime={quote.data?.marketTime}
          loading={quote.loading}
          error={quote.error}
        />

        {report.summary && (
          <p className={styles.summary}>{report.summary}</p>
        )}

        <p className={styles.analysisDate}>{formatDate(report.generatedAt)}</p>
      </header>

      {/* 주가 차트 (주봉/월봉) */}
      <PriceChart
        candles={quote.data?.candles}
        interval={chartInterval}
        onIntervalChange={setChartInterval}
        analysisPrice={report.currentPrice}
        loading={quote.loading}
        error={quote.error}
      />

      {/* 목표 수치 */}
      <TargetMetrics targets={report.targets} currentPrice={report.currentPrice} />

      {/* 신호 카드 3종 */}
      <section className={styles.signalsSection} aria-labelledby="signals-title">
        <h2 className={styles.sectionTitle} id="signals-title">분석가 신호</h2>
        <div className={styles.signalsGrid}>
          <FinancialSignalCard signal={report.signals.financial} />
          <NewsSentimentCard signal={report.signals.newsSentiment} />
          <IndustryOutlookCard signal={report.signals.industryOutlook} />
        </div>
      </section>

      {/* 판정 근거 및 상충 신호 */}
      <RationaleList rationale={report.rationale} conflicts={report.conflicts} />

      {/* 면책 문구 */}
      <Disclaimer text={report.disclaimer} />
    </main>
  )
}
