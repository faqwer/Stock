import { formatPrice, formatMarketTime } from '../utils/format'
import styles from './LivePrice.module.css'

interface Props {
  /** 분석 시점 가격 (report.currentPrice) */
  snapshot: number | null
  /** 실시간(지연) 현재가 */
  live: number | null | undefined
  /** 시세 기준 시각 (unix seconds) */
  marketTime: number | null | undefined
  loading: boolean
  error: string | null
}

export default function LivePrice({ snapshot, live, marketTime, loading, error }: Props) {
  // 분석시점가 대비 변동률 (둘 다 있을 때만)
  const hasChange = snapshot != null && snapshot !== 0 && live != null
  const changePct = hasChange ? ((live! - snapshot!) / snapshot!) * 100 : null
  // 한국 관례: 상승=빨강, 하락=파랑
  const dir = changePct == null ? 'flat' : changePct > 0 ? 'up' : changePct < 0 ? 'down' : 'flat'
  const sign = changePct != null && changePct > 0 ? '+' : ''

  return (
    <div className={styles.wrap}>
      {/* 분석시점가 */}
      <div className={styles.block}>
        <span className={styles.label}>분석시점가</span>
        <span className={styles.snapshot}>{formatPrice(snapshot)}</span>
      </div>

      <span className={styles.arrow} aria-hidden="true">→</span>

      {/* 실시간(지연) 현재가 */}
      <div className={styles.block}>
        <span className={styles.label}>
          현재가 <span className={styles.delayedBadge}>지연 시세</span>
        </span>
        {loading ? (
          <span className={styles.muted}>불러오는 중…</span>
        ) : error || live == null ? (
          <span className={styles.muted} title={error ?? undefined}>시세 없음</span>
        ) : (
          <span className={`${styles.live} ${styles[dir]}`}>
            {formatPrice(live)}
            {changePct != null && (
              <span className={styles.change}>
                {sign}
                {changePct.toFixed(2)}%
              </span>
            )}
          </span>
        )}
      </div>

      {marketTime != null && !loading && !error && (
        <span className={styles.time}>{formatMarketTime(marketTime)} 기준</span>
      )}
    </div>
  )
}
