import type { WatchlistItem } from '../types/snapshot'
import styles from './WatchlistPanel.module.css'

interface Props {
  items: WatchlistItem[]
  onSelect: (ticker: string) => void
}

export const CONVICTION_LABEL: Record<string, string> = {
  HIGH: '높음',
  MEDIUM: '중간',
  LOW: '낮음',
}

export default function WatchlistPanel({ items, onSelect }: Props) {
  if (items.length === 0) {
    return <div className={styles.empty}>포착 종목 없음 (당일 계획 미수립 또는 DOWNTREND)</div>
  }
  return (
    <ul className={styles.list}>
      {items.map((it) => (
        <li
          key={it.ticker}
          className={styles.item}
          onClick={() => onSelect(it.ticker)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              onSelect(it.ticker)
            }
          }}
          role="button"
          tabIndex={0}
          aria-label={`${it.name ?? it.ticker} 상세 보기`}
        >
          <div className={styles.row}>
            <span className={styles.name}>{it.name ?? it.ticker}</span>
            <span className={styles.ticker}>{it.ticker}</span>
            {it.conviction && (
              <span className={`${styles.badge} ${styles[it.conviction.toLowerCase()]}`}>
                {CONVICTION_LABEL[it.conviction] ?? it.conviction}
              </span>
            )}
          </div>
          {it.strategyTag && <div className={styles.strategy}>{it.strategyTag}</div>}
        </li>
      ))}
    </ul>
  )
}
