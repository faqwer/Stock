import type { RegimeInfo } from '../types/snapshot'
import styles from './RegimeBadge.module.css'

const REGIME_KO: Record<string, { label: string; tone: string }> = {
  UPTREND: { label: '상승장', tone: styles.up },
  SIDEWAYS: { label: '횡보장', tone: styles.side },
  CORRECTION: { label: '조정장', tone: styles.correction },
  DOWNTREND: { label: '하락장', tone: styles.down },
}

interface Props {
  regime: RegimeInfo | null
}

export default function RegimeBadge({ regime }: Props) {
  if (!regime) {
    return <div className={styles.badge}>국면 정보 없음</div>
  }
  const meta = REGIME_KO[regime.regime] ?? { label: regime.regime, tone: styles.side }
  const conf = Math.round(regime.confidence * 100)
  return (
    <div className={`${styles.card} ${meta.tone}`}>
      <div className={styles.header}>
        <span className={styles.label}>시장 국면</span>
        <span className={styles.confidence}>신뢰도 {conf}%</span>
      </div>
      <div className={styles.name}>{meta.label}</div>
      {regime.evidence.length > 0 && (
        <ul className={styles.evidence}>
          {regime.evidence.slice(0, 3).map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
