import type { StrategySelection, StrategySummary } from '../lib/trackRecord'
import { sameSelection, selectionKey } from '../lib/trackRecord'
import { formatPnlPair, num } from '../lib/format'
import panels from './panels.module.css'
import styles from './TrackRecordCard.module.css'

/**
 * 전략 선택 카드 행 — **카드 최상단**(§1.3).
 *
 * 선택이 카드 전체(요약 지표·30일 밴드·곡선·이력·월별)를 바꾸므로, **무엇을 보고 있는지가
 * 숫자보다 먼저 읽혀야 한다.** 아래에 두면 지표를 다 읽은 뒤에야 그것이 어느 전략의 것인지
 * 알게 된다.
 *
 * **한 줄 가로 슬라이드.** 전략은 계속 늘어난다 — 줄바꿈으로 쌓으면 카드 높이가 자라
 * 요약 지표가 화면 밖으로 밀린다. 가로 스크롤은 이 줄 안에서만 일어난다.
 *
 * **순서는 고정이다**(전체 → 태그 오름차순 → 미분류 · §2 불변식 2). 성과순으로 정렬하면
 * 5분 폴링마다 카드가 자리를 옮겨 방금 누른 것을 다시 찾아야 한다.
 */
export function TrackRecordStrategies({
  rows,
  selected,
  onSelect,
}: {
  rows: StrategySummary[]
  selected: StrategySelection
  onSelect: (next: StrategySelection) => void
}) {
  // 전략이 하나뿐이면 "전체" 카드만 남는다 — 고를 것이 없으니 줄 자체를 내지 않는다.
  if (rows.length <= 1) return null

  return (
    <div className={styles.strategyRow} role="group" aria-label="전략 선택">
      {rows.map((r) => {
        const on = sameSelection(r.selection, selected)
        const pair = formatPnlPair(r.totalPnlKrw, r.totalPnlPct)
        const tone = !r.totalPnlKrw ? '' : r.totalPnlKrw > 0 ? panels.up : panels.down

        return (
          <button
            key={selectionKey(r.selection)}
            type="button"
            className={`${styles.strategyCard} ${on ? styles.strategyCardOn : ''}`}
            aria-pressed={on}
            onClick={() => onSelect(r.selection)}
          >
            <span className={styles.strategyName}>{r.label}</span>
            <span className={`${styles.strategyPct} ${tone}`}>{pair.line2}</span>
            <span className={`${styles.strategyKrw} ${tone}`}>{pair.line1}</span>
            <span className={styles.strategyCount}>
              {r.tradeCount == null ? '거래 없음' : `${num(r.tradeCount)}건`}
            </span>
          </button>
        )
      })}
    </div>
  )
}
