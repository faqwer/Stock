import type { FillWithOrder } from '../lib/types'
import { tradePctOf } from '../lib/trackRecord'
import { plainTagDetail, strategyName, type StrategyNameRow } from '../lib/strategyGroup'
import { DASH, formatPnlPair, krw, num, timeLabel } from '../lib/format'
import panels from './panels.module.css'
import styles from './TrackRecordCard.module.css'
import { useFreshKeys } from '../lib/changeFlash'
import cf from './ChangeFlash.module.css'

/**
 * 체결 이력 표 — 최근 20건, `filled_at` 내림차순(§1.6 ③ · §1.10).
 *
 * **컬럼은 스펙이 잠갔다**: 시간·종목(이름+티커 · 후보 CY)·수량·체결가·손익(원+%)·전략(이름+근거 · CY). 청산 사유(`reason`)는
 * 넣지 않는다 — 코드를 한글로 옮기는 매핑이 엔진 쪽에만 있어(`engine/notify/templates.mjs`
 * 의 `REASON_KO`) 두 프런트 어느 쪽에 써도 사본이 하나 더 생긴다. 사유를 표에 세우려면
 * 별건으로 다시 판단해야 한다.
 *
 * **가로 스크롤은 표만 한다.** 페이지 본문이 가로로 밀리면 모바일에서 다른 카드까지 흔들린다
 * (`PositionList` 와 같은 규약).
 */
export function TrackRecordTable({
  rows,
  strategyNames,
  names,
}: {
  rows: FillWithOrder[]
  strategyNames?: StrategyNameRow[] | null
  names?: Record<string, string> | null
}) {
  // U3(AT-5) — 직전 갱신에 없던 체결 행을 1회 강조하고 `신규` 칩을 다음 갱신 1회분 붙인다. 첫 로드·탭 복귀는 면제.
  const fresh = useFreshKeys(rows.map((r) => String(r.id)), rows)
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
            // 비유한값(numeric 'NaN')은 null 과 같이 다룬다 — 가드가 없으면 "NaN원" 이
            // 그것도 손실 색으로 렌더된다(NaN > 0 이 false 라 down 으로 떨어진다).
            const raw = r.pnl == null ? null : Number(r.pnl)
            const pnl = raw != null && Number.isFinite(raw) ? raw : null
            // % 는 집계와 같은 함수를 쓴다 — 수식을 여기 다시 쓰면 한쪽만 고쳐질 때 갈린다.
            const pair = formatPnlPair(pnl, tradePctOf(r))
            const tone = pnl == null || pnl === 0 ? '' : pnl > 0 ? panels.up : panels.down
            const isNew = fresh.has(String(r.id))

            return (
              <tr key={r.id} className={isNew ? cf.flashNew : undefined}>
                <td className={styles.timeCell}>{timeLabel(r.filled_at)}</td>
                <td className={styles.tickerCell}>
                  {/* 이름은 주문 기록(v34) → 같은 화면의 보조 사전 → 없으면 티커만. 지어내지 않는다. */}
                  {(() => {
                    const nm = r.name ?? names?.[r.ticker] ?? null
                    return nm ? (
                      <>
                        {nm}
                        <span className={styles.cellSub}>{r.ticker}</span>
                      </>
                    ) : (
                      r.ticker
                    )
                  })()}
                  {isNew && <span className={cf.chip}>신규</span>}
                </td>
                <td className={styles.numCol}>{num(r.qty)}</td>
                <td className={styles.numCol}>{krw(r.price)}</td>
                <td className={`${styles.numCol} ${tone}`}>
                  {pair.line1}
                  {pair.line2 !== DASH && <span className={styles.cellSub}>{pair.line2}</span>}
                </td>
                <td className={styles.strategyCell}>
                  {/* 키가 없는 옛 주문은 "전략 기록 없음" — 국면·태그로 전략을 추측하지 않는다(CY §1.5). */}
                  {r.strategy_key ? (
                    <span title={strategyName(r.strategy_key, strategyNames)}>{strategyName(r.strategy_key, strategyNames, true)}</span>
                  ) : r.strategy_tag ? (
                    '전략 기록 없음'
                  ) : (
                    DASH
                  )}
                  {plainTagDetail(r.strategy_tag) && <span className={styles.cellSub}>{plainTagDetail(r.strategy_tag)}</span>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
