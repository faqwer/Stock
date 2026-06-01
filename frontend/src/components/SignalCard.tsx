import type { ReportSignals } from '../types/report'
import styles from './SignalCard.module.css'

/* ── 재무 분석 카드 ─────────────────────────────────── */
export function FinancialSignalCard({ signal }: { signal: ReportSignals['financial'] }) {
  function gradeClass(g: string | null) {
    switch (g) {
      case 'A': return styles.gradeA
      case 'B': return styles.gradeB
      case 'C': return styles.gradeC
      case 'D': return styles.gradeD
      default:  return ''
    }
  }

  return (
    <article className={styles.card} aria-label="재무 분석">
      <header className={styles.cardHeader}>
        <h3 className={styles.cardTitle}>재무 분석</h3>
        {signal.grade
          ? <span className={`${styles.gradeBadge} ${gradeClass(signal.grade)}`} aria-label={`재무 건전성 등급 ${signal.grade}`}>등급 {signal.grade}</span>
          : <span className={styles.missing}>등급 데이터 누락</span>
        }
      </header>

      <div className={styles.listGroup}>
        <div className={styles.listLabel + ' ' + styles.highlight}>긍정 요인</div>
        {signal.highlights.length > 0
          ? <ul className={styles.list} aria-label="긍정 요인 목록">
              {signal.highlights.map((h, i) => (
                <li key={i} className={styles.listItem}>
                  <span className={`${styles.bullet} ${styles.highlight}`} aria-hidden="true" />
                  {h}
                </li>
              ))}
            </ul>
          : <p className={styles.missing}>데이터 누락</p>
        }
      </div>

      <div className={styles.listGroup}>
        <div className={`${styles.listLabel} ${styles.risk}`}>리스크 요인</div>
        {signal.risks.length > 0
          ? <ul className={styles.list} aria-label="리스크 요인 목록">
              {signal.risks.map((r, i) => (
                <li key={i} className={styles.listItem}>
                  <span className={`${styles.bullet} ${styles.risk}`} aria-hidden="true" />
                  {r}
                </li>
              ))}
            </ul>
          : <p className={styles.missing}>데이터 누락</p>
        }
      </div>
    </article>
  )
}

/* ── 뉴스 감성 카드 ─────────────────────────────────── */
export function NewsSentimentCard({ signal }: { signal: ReportSignals['newsSentiment'] }) {
  function sentimentClass(s: string | null) {
    switch (s) {
      case '긍정': return styles.sentimentPositive
      case '중립': return styles.sentimentNeutral
      case '부정': return styles.sentimentNegative
      default:     return ''
    }
  }

  return (
    <article className={styles.card} aria-label="뉴스 감성 분석">
      <header className={styles.cardHeader}>
        <h3 className={styles.cardTitle}>뉴스 감성</h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          {signal.sentiment
            ? <span className={`${styles.sentimentBadge} ${sentimentClass(signal.sentiment)}`}>{signal.sentiment}</span>
            : <span className={styles.missing}>감성 데이터 누락</span>
          }
          {(signal.positiveCount !== null || signal.negativeCount !== null) && (
            <span className={styles.sentimentCount}>
              호재 {signal.positiveCount ?? '?'} / 악재 {signal.negativeCount ?? '?'}
            </span>
          )}
        </div>
      </header>

      <div className={styles.listGroup}>
        <div className={`${styles.listLabel} ${styles.positive}`}>호재</div>
        {signal.positives.length > 0
          ? <ul className={styles.list} aria-label="호재 목록">
              {signal.positives.map((p, i) => (
                <li key={i} className={styles.listItem}>
                  <span className={`${styles.bullet} ${styles.positive}`} aria-hidden="true" />
                  {p}
                </li>
              ))}
            </ul>
          : <p className={styles.missing}>데이터 누락</p>
        }
      </div>

      <div className={styles.listGroup}>
        <div className={`${styles.listLabel} ${styles.negative}`}>악재</div>
        {signal.negatives.length > 0
          ? <ul className={styles.list} aria-label="악재 목록">
              {signal.negatives.map((n, i) => (
                <li key={i} className={styles.listItem}>
                  <span className={`${styles.bullet} ${styles.negative}`} aria-hidden="true" />
                  {n}
                </li>
              ))}
            </ul>
          : <p className={styles.missing}>데이터 누락</p>
        }
      </div>
    </article>
  )
}

/* ── 업종 전망 카드 ─────────────────────────────────── */
export function IndustryOutlookCard({ signal }: { signal: ReportSignals['industryOutlook'] }) {
  function sentimentClass(s: string | null) {
    switch (s) {
      case '긍정': return styles.sentimentPositive
      case '중립': return styles.sentimentNeutral
      case '부정': return styles.sentimentNegative
      default:     return ''
    }
  }

  return (
    <article className={styles.card} aria-label="업종 전망">
      <header className={styles.cardHeader}>
        <h3 className={styles.cardTitle}>업종 전망</h3>
        {signal.outlook
          ? <span className={`${styles.sentimentBadge} ${sentimentClass(signal.outlook)}`}>{signal.outlook}</span>
          : <span className={styles.missing}>전망 데이터 누락</span>
        }
      </header>

      <div className={styles.listGroup}>
        <div className={`${styles.listLabel} ${styles.note}`}>주요 관찰</div>
        {signal.notes.length > 0
          ? <ul className={styles.list} aria-label="업종 주요 관찰 목록">
              {signal.notes.map((n, i) => (
                <li key={i} className={styles.listItem}>
                  <span className={`${styles.bullet} ${styles.note}`} aria-hidden="true" />
                  {n}
                </li>
              ))}
            </ul>
          : <p className={styles.missing}>데이터 누락</p>
        }
      </div>
    </article>
  )
}
