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
      />
      <Stat label="체결" value={String(data.todayTradeCount)} suffix="건" />
    </div>
  )
}

function Stat({ label, value, valueClass, suffix }: { label: string; value: string; valueClass?: string; suffix?: string }) {
  return (
    <div className={styles.stat}>
      <div className={styles.label}>{label}</div>
      <div className={`${styles.value} ${valueClass ?? ''}`}>
        {value}
        {suffix && <span className={styles.suffix}>{suffix}</span>}
      </div>
    </div>
  )
}
