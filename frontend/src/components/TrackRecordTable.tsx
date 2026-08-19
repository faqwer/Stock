import type { FillWithOrder } from '../lib/types'
import { DASH, formatPnlPair, krw, num, timeLabel } from '../lib/format'
import panels from './panels.module.css'
import styles from './TrackRecordCard.module.css'

/**
 * 체결 이력 표 — 최근 20건, `filled_at` 내림차순(§1.6 ③ · §1.10).
 *
 * **컬럼은 스펙이 잠갔다**: 시간·티커·수량·체결가·손익(원+%)·전략. 청산 사유(`reason`)는
 * 넣지 않는다 — 코드를 한글로 옮기는 매핑이 GUI 쪽에만 있어(`gui/renderer` 의 `REASON_KO`)
 * 여기에 쓰려면 사본이 하나 더 생긴다. 사유를 표에 세우려면 그 매핑을 `shared/` 로 올리는
 * 별건 작업이 먼저다.
 *
 * **가로 스크롤은 표만 한다.** 페이지 본문이 가로로 밀리면 모바일에서 다른 카드까지 흔들린다
 * (`PositionList` 와 같은 규약).
 */
export function TrackRecordTable({ rows }: { rows: FillWithOrder[] }) {
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">시각</th>
            <th scope="col">종목</th>
            <th scope="col" className={styles.numCol}>
              수량
            </th>
            <th scope="col" className={styles.numCol}>
              체결가
            </th>
            <th scope="col" className={styles.numCol}>
              손익
            </th>
            <th scope="col">전략</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const pnl = r.pnl == null ? null : Number(r.pnl)
            const base = Number(r.avg_buy_price ?? 0) * Number(r.qty)
            // % 는 취득원가가 있을 때만 만든다 — 없는 값을 0% 로 채우면 지표와 표가 어긋난다.
            const pct = pnl != null && base > 0 ? (pnl / base) * 100 : null
            const pair = formatPnlPair(pnl, pct)
            const tone = pnl == null || pnl === 0 ? '' : pnl > 0 ? panels.up : panels.down

            return (
              <tr key={r.id}>
                <td className={styles.timeCell}>{timeLabel(r.filled_at)}</td>
                <td className={styles.tickerCell}>{r.ticker}</td>
                <td className={styles.numCol}>{num(r.qty)}</td>
                <td className={styles.numCol}>{krw(r.price)}</td>
                <td className={`${styles.numCol} ${tone}`}>
                  {pair.line1}
                  {pair.line2 !== DASH && <span className={styles.cellSub}>{pair.line2}</span>}
                </td>
                <td className={styles.strategyCell}>{r.strategy_tag ?? DASH}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
