import type { MonthlyRow } from '../lib/trackRecord'
import { DASH, formatPnlPair, num, pct } from '../lib/format'
import panels from './panels.module.css'
import styles from './TrackRecordCard.module.css'

/**
 * 월별 성과 표 — 최신 월 상단(§1.9).
 *
 * **컬럼은 4개로 잠겨 있다**: 월·거래 횟수·누적 손익(원+%)·승률. 늘리는 것은 스펙 개정
 * 대상이지 코드 커밋으로 할 일이 아니다(§2 불변식 7). MDD 를 넣지 않는 이유는 월 단위
 * 창이 좁아 우연이 지배하기 때문이고, 평균·손익비를 넣지 않는 이유는 모바일에서 표 폭이
 * 터지기 때문이다 — 둘 다 요약 그리드에 이미 있다.
 *
 * **거래가 없던 달은 행이 없다**(§1.9 빈 월 처리). "왜 6월이 빠졌지" 는 그 달에 매매가
 * 없었다는 뜻이고, 별도 안내 문구를 넣으면 스크롤만 길어진다.
 *
 * **모바일은 표가 아니라 카드 스택이다**(§1.9). 4컬럼이라 표 형태의 정보이득이 크지 않은데,
 * 가로 스크롤로 두면 다음 달이 시야 밖으로 밀려 사용자가 놓친다. 분기점은 640px.
 * 라벨은 CSS `content` 가 아니라 **실제 span** 으로 넣는다 — 스크린리더가 확실히 읽고,
 * 데스크톱에서는 `display: none` 이라 헤더와 중복되지 않는다.
 */
export function TrackRecordMonthly({ rows }: { rows: MonthlyRow[] }) {
  return (
    <table className={styles.monthly}>
      <thead>
        <tr>
          <th scope="col">월</th>
          <th scope="col" className={styles.numCol}>
            거래
          </th>
          <th scope="col" className={styles.numCol}>
            누적 손익
          </th>
          <th scope="col" className={styles.numCol}>
            승률
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const pair = formatPnlPair(r.totalPnlKrw, r.totalPnlPct)
          const tone = r.totalPnlKrw === 0 ? '' : r.totalPnlKrw > 0 ? panels.up : panels.down

          return (
            <tr key={r.month}>
              <td className={styles.monthCell}>
                <span className={styles.cellLabel}>월</span>
                {r.month}
              </td>
              <td className={styles.numCol}>
                <span className={styles.cellLabel}>거래</span>
                {num(r.tradeCount)}건
              </td>
              <td className={`${styles.numCol} ${tone}`}>
                <span className={styles.cellLabel}>누적 손익</span>
                <span className={styles.pnlCell}>
                  {pair.line1}
                  {pair.line2 !== DASH && <span className={styles.cellSub}>{pair.line2}</span>}
                </span>
              </td>
              <td className={styles.numCol}>
                <span className={styles.cellLabel}>승률</span>
                {pct(r.winRate)}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
