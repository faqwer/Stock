import type { TradeInfo } from '../types/snapshot'
import styles from './TradeLog.module.css'

interface Props {
  trades: TradeInfo[]
}

const REASON_KO: Record<string, string> = {
  PLAN_ENTRY_1: '진입 1차',
  PLAN_ENTRY_2: '진입 2차',
  STOP_LOSS: '손절',
  TRAILING_STOP: '트레일링',
  TAKE_PROFIT_1: '1차 익절',
  TAKE_PROFIT_2: '2차 익절',
  DAILY_LOSS_LIQUIDATE: '일일손실 청산',
  EOD_LIQUIDATE: '장마감 청산',
  REGIME_EXIT: '국면 청산',
}

function fmt(v: number | null): string {
  return v == null ? '-' : v.toLocaleString('ko-KR')
}

export default function TradeLog({ trades }: Props) {
  if (trades.length === 0) {
    return <div className={styles.empty}>오늘 체결 없음</div>
  }
  return (
    <div className={styles.wrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>시각</th>
            <th>종목</th>
            <th>구분</th>
            <th className={styles.num}>수량</th>
            <th className={styles.num}>가격</th>
            <th>사유</th>
          </tr>
        </thead>
        <tbody>
          {trades.map((t, i) => (
            <tr key={i}>
              <td className={styles.time}>{t.time ?? '-'}</td>
              <td>
                {t.ticker}
                {t.strategyTag && <div className={styles.strategy}>{t.strategyTag}</div>}
              </td>
              <td>
                <span className={t.side === 'BUY' ? styles.buy : styles.sell}>
                  {t.side === 'BUY' ? '매수' : '매도'}
                </span>
                {t.dryRun && <span className={styles.dryrun}>DRY</span>}
              </td>
              <td className={styles.num}>{fmt(t.qty)}</td>
              <td className={styles.num}>{fmt(t.price)}</td>
              <td className={styles.reason}>{REASON_KO[t.reason] ?? t.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
