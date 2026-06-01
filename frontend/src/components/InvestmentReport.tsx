import type { InvestmentReport as IReport } from '../types/report'
import VerdictBadge from './VerdictBadge'
import TargetMetrics from './TargetMetrics'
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

function formatPrice(n: number | null): string {
  if (n === null) return '—'
  return (n / 10000).toLocaleString('ko-KR', { maximumFractionDigits: 1 }) + '만원'
}

export default function InvestmentReport({ report, loading, error }: Props) {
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
          {report.currentPrice !== null && (
            <span className={styles.currentPrice}>현재가 {formatPrice(report.currentPrice)}</span>
          )}
        </div>

        {report.summary && (
          <p className={styles.summary}>{report.summary}</p>
        )}

        <p className={styles.analysisDate}>{formatDate(report.generatedAt)}</p>
      </header>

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
