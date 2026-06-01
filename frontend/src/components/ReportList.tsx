import type { ReportListItem, Verdict } from '../types/report'
import styles from './ReportList.module.css'

interface Props {
  items: ReportListItem[]
  selectedTicker: string | null
  onSelect: (item: ReportListItem) => void
  onDelete: (ticker: string) => void
  hasDeleted: boolean
  onRestore: () => void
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

export default function ReportList({ items, selectedTicker, onSelect, onDelete, hasDeleted, onRestore }: Props) {
  return (
    <nav className={styles.sidebar} aria-label="종목 리포트 목록">
      <div className={styles.sidebarHeader}>
        <div className={styles.sidebarTitle}>분석 종목</div>
      </div>

      {items.length === 0
        ? (
          <div className={styles.emptyState}>
            <p className={styles.emptyMessage}>표시할 리포트가 없습니다.</p>
            {hasDeleted && (
              <button
                className={styles.restoreButton}
                onClick={onRestore}
                aria-label="삭제된 모든 리포트 복원"
              >
                전체 복원
              </button>
            )}
          </div>
        )
        : (
          <>
            <ul className={styles.list}>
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
                  <button
                    className={styles.deleteButton}
                    onClick={(e) => { e.stopPropagation(); onDelete(item.ticker) }}
                    aria-label={`${item.name} 리포트 삭제`}
                    title={`${item.name} 삭제`}
                    tabIndex={0}
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <polyline points="3 6 5 6 21 6" />
                      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                      <path d="M10 11v6" />
                      <path d="M14 11v6" />
                      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                    </svg>
                  </button>
                </li>
              ))}
            </ul>
            {hasDeleted && (
              <div className={styles.restoreBar}>
                <button
                  className={styles.restoreButton}
                  onClick={onRestore}
                  aria-label="삭제된 모든 리포트 복원"
                >
                  삭제된 항목 복원
                </button>
              </div>
            )}
          </>
        )
      }
    </nav>
  )
}
