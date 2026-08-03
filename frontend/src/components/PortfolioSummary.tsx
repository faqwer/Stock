import type { PortfolioSummary as Data } from '../types/snapshot'
import styles from './PortfolioSummary.module.css'

interface Props {
  data: Data
}

function pctClass(v: number): string {
  if (v > 0) return styles.up
  if (v < 0) return styles.down
  return styles.flat
}

function fmtPct(v: number): string {
  const s = v > 0 ? '+' : ''
  return `${s}${v.toFixed(2)}%`
}

export default function PortfolioSummary({ data }: Props) {
  const unpricedCount = data.unpricedSellCount ?? 0
  const noOrder = data.todayTradeCount === 0
  return (
    <div className={styles.grid}>
      <Stat label="보유 종목" value={String(data.positionsCount)} suffix="종목" />
      <Stat
        label="미실현 손익"
        value={fmtPct(data.totalUnrealizedPct)}
        valueClass={pctClass(data.totalUnrealizedPct)}
      />
      <Stat
        label="오늘 실현"
        value={fmtPct(data.todayRealizedPnlPct)}
        valueClass={pctClass(data.todayRealizedPnlPct)}
        badge={unpricedCount > 0 ? `체결가 불명 ${unpricedCount}건 제외` : undefined}
      />
      {/* todayTradeCount는 주문 이벤트 건수다(settle-day.mjs: !t.event). 체결 건수가 아니므로
          "체결"로 표기하면 어제 주문분이 오늘 체결된 날 "체결 없음"이 거짓이 된다. */}
      <Stat
        label="주문"
        value={noOrder ? '주문 없음' : String(data.todayTradeCount)}
        suffix={noOrder ? undefined : '건'}
        valueClass={noOrder ? styles.flat : undefined}
      />
    </div>
  )
}

function Stat({ label, value, valueClass, suffix, badge }: { label: string; value: string; valueClass?: string; suffix?: string; badge?: string }) {
  return (
    <div className={styles.stat}>
      <div className={styles.label}>{label}</div>
      <div className={`${styles.value} ${valueClass ?? ''}`}>
        {value}
        {suffix && <span className={styles.suffix}>{suffix}</span>}
      </div>
      {badge && <div className={styles.badge}>{badge}</div>}
    </div>
  )
}
