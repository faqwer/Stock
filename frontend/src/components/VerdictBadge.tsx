import type { Verdict } from '../types/report'
import styles from './VerdictBadge.module.css'

interface Props {
  verdict: Verdict | null
}

function getVerdictClass(verdict: Verdict | null): string {
  switch (verdict) {
    case '적극 매수': return styles.aggressiveBuy
    case '분할 매수': return styles.splitBuy
    case '관망':     return styles.hold
    case '비중 축소': return styles.reduce
    case '매도':     return styles.sell
    default:         return styles.unknown
  }
}

function getVerdictIcon(verdict: Verdict | null): string {
  switch (verdict) {
    case '적극 매수': return '▲▲'
    case '분할 매수': return '▲'
    case '관망':     return '─'
    case '비중 축소': return '▼'
    case '매도':     return '▼▼'
    default:         return '?'
  }
}

export default function VerdictBadge({ verdict }: Props) {
  return (
    <span
      className={`${styles.badge} ${getVerdictClass(verdict)}`}
      role="status"
      aria-label={`최종 판정: ${verdict ?? '데이터 누락'}`}
    >
      <span aria-hidden="true">{getVerdictIcon(verdict)}</span>
      {verdict ?? '데이터 누락'}
    </span>
  )
}
