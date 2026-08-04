import type { PositionInfo } from '../types/snapshot'
import PositionCard from './PositionCard'
import styles from './PositionList.module.css'

interface Props {
  positions: PositionInfo[]
  onSelect: (ticker: string) => void
}

export default function PositionList({ positions, onSelect }: Props) {
  if (positions.length === 0) {
    return <div className={styles.empty}>보유 포지션 없음</div>
  }
  return (
    <div className={styles.list}>
      {positions.map((p) => (
        <PositionCard key={p.ticker} position={p} onSelect={onSelect} />
      ))}
    </div>
  )
}
