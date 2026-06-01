import type { ReportListItem, Verdict } from '../types/report'
import styles from './ReportList.module.css'

interface Props {
  items: ReportListItem[]
  selectedTicker: string | null
  onSelect: (item: ReportListItem) => void
}

function verdictClass(verdict: Verdict | null): string {
  switch (verdict) {
    case '적극 매수': return styles.aggressiveBuy
    case '분할 매수': return styles.splitBuy
    case '관망':     return styles.hold
    case '비중 축소': return styles.reduce
    case '매도':     return styles.sell
    default:         return styles.unknown
  }
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`
}

export default function ReportList({ items, selectedTicker, onSelect }: Props) {
  return (
    <nav className={styles.sidebar} aria-label="종목 리포트 목록">
      <div className={styles.sidebarHeader}>
        <div className={styles.sidebarTitle}>분석 종목</div>
      </div>

      {items.length === 0
        ? <p className={styles.emptyMessage}>분석된 종목이 없습니다.</p>
        : <ul className={styles.list}>
            {items.map((item) => (
              <li key={item.ticker} className={styles.item}>
                <button
                  className={`${styles.itemButton} ${selectedTicker === item.ticker ? styles.active : ''}`}
                  onClick={() => onSelect(item)}
                  aria-pressed={selectedTicker === item.ticker}
                  aria-label={`${item.name} ${item.market} 리포트 선택`}
                >
                  <span className={styles.itemName}>{item.name}</span>
                  <span className={styles.itemMeta}>
                    <span className={styles.itemMarket}>{item.market} {item.ticker}</span>
                    <span className={`${styles.miniVerdict} ${verdictClass(item.verdict)}`}>
                      {item.verdict ?? '판정 없음'}
                    </span>
                  </span>
                  <span className={styles.itemDate}>{formatDate(item.generatedAt)} 분석</span>
                </button>
              </li>
            ))}
          </ul>
      }
    </nav>
  )
}
