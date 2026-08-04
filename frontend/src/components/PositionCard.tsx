import type { PositionInfo } from '../types/snapshot'
import styles from './PositionCard.module.css'

interface Props {
  position: PositionInfo
  onSelect: (ticker: string) => void
}

function fmt(v: number | null): string {
  if (v == null) return '-'
  return v.toLocaleString('ko-KR')
}
function fmtPct(v: number | null): string {
  if (v == null) return '-'
  const s = v > 0 ? '+' : ''
  return `${s}${v.toFixed(2)}%`
}
function pctClass(v: number | null): string {
  if (v == null || v === 0) return styles.flat
  return v > 0 ? styles.up : styles.down
}

/**
 * 손절선/현재가/익절선 상대 위치를 게이지로 표시.
 * 손절가를 0, 2차 익절가를 100으로 두고 현재가·평단가·1차 익절가를 매핑.
 */
function gaugePercent(value: number | null, min: number | null, max: number | null): number | null {
  if (value == null || min == null || max == null || max <= min) return null
  const p = ((value - min) / (max - min)) * 100
  return Math.max(0, Math.min(100, p))
}

export default function PositionCard({ position: p, onSelect }: Props) {
  const min = p.stopLoss
  const max = p.tp2 ?? p.tp1 ?? (p.avgPrice * 1.12)
  const posCurrent = gaugePercent(p.lastPrice, min, max)
  const posAvg = gaugePercent(p.avgPrice, min, max)
  const posTp1 = gaugePercent(p.tp1, min, max)

  return (
    <article
      className={styles.card}
      onClick={() => onSelect(p.ticker)}
      // 카드 전체가 클릭 대상이라 키보드로도 열려야 한다.
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect(p.ticker)
        }
      }}
      role="button"
      tabIndex={0}
      aria-label={`${p.name ?? p.ticker} 상세 보기`}
    >
      <header className={styles.header}>
        <div>
          <h3 className={styles.name}>{p.name ?? p.ticker}</h3>
          <div className={styles.meta}>
            <span className={styles.ticker}>{p.ticker}</span>
            <span className={styles.qty}>{p.qty}주</span>
            <span className={styles.days}>보유 {p.holdingDays}일</span>
            {p.trailingActive && <span className={styles.trailing}>트레일링 활성</span>}
            {p.eodExit && <span className={styles.eodExit}>익일 시초가 청산 예약</span>}
          </div>
        </div>
        <div className={`${styles.pnl} ${pctClass(p.unrealizedPct)}`}>
          {fmtPct(p.unrealizedPct)}
        </div>
      </header>

      {p.strategyTag && <div className={styles.strategy}>{p.strategyTag}</div>}

      <div className={styles.gaugeRow}>
        <div className={styles.gaugeTrack}>
          {posAvg != null && <div className={styles.avgMark} style={{ left: `${posAvg}%` }} title="평단가" />}
          {posTp1 != null && <div className={styles.tp1Mark} style={{ left: `${posTp1}%` }} title="1차 익절" />}
          {posCurrent != null && <div className={styles.currentMark} style={{ left: `${posCurrent}%` }} title="현재가" />}
        </div>
      </div>

      <div className={styles.priceRow}>
        <PriceCol label="🛑 손절" value={fmt(p.stopLoss)} tone="down" />
        <PriceCol label="평단" value={fmt(p.avgPrice)} />
        <PriceCol label="현재" value={fmt(p.lastPrice)} bold />
        <PriceCol label="🎯 익절1" value={fmt(p.tp1)} tone="up" />
        {p.tp2 != null && <PriceCol label="🎯 익절2" value={fmt(p.tp2)} tone="up" />}
      </div>
    </article>
  )
}

function PriceCol({ label, value, tone, bold }: { label: string; value: string; tone?: 'up' | 'down'; bold?: boolean }) {
  const toneClass = tone === 'up' ? styles.up : tone === 'down' ? styles.down : ''
  return (
    <div className={styles.priceCol}>
      <div className={styles.priceLabel}>{label}</div>
      <div className={`${styles.priceValue} ${toneClass} ${bold ? styles.bold : ''}`}>{value}</div>
    </div>
  )
}
