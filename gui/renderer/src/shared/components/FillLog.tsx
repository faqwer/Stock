import type { FillInfo } from '../types/snapshot'
import { REASON_KO, fmt } from './TradeLog'
// 테이블 골격이 TradeLog와 같아 스타일을 공유한다.
import styles from './TradeLog.module.css'

interface Props {
  fills: FillInfo[]
}

/**
 * 실현손익 셀. 세 경우가 시각적으로 달라야 한다:
 *  - 매수: 실현손익 개념이 없다. 0원으로 표기하면 손익이 확정된 것처럼 오독된다.
 *  - 매도 + realizedPnl === null: 체결가가 안 넘어와 계산에서 제외된 건.
 *    PortfolioSummary의 "체결가 불명 N건 제외" 배지에 잡힌 행이 바로 이것이다.
 *    문구는 카톡 templates.mjs의 pricingUnknown 표기와 맞춘다.
 *  - 그 외: 부호 포함 금액.
 *
 * 판별은 sell을 양성으로 본다. buy도 sell도 아닌 값이 들어오면 "체결가 미확인"으로
 * 흘려보내지 않고 '-'로 떨어뜨린다 — 없는 손익을 있는 것처럼 보이게 하지 않는다.
 */
function PnlCell({ fill }: { fill: FillInfo }) {
  if (fill.side !== 'sell') return <span>-</span>
  if (fill.realizedPnl == null) return <span className={styles.unpriced}>체결가 미확인</span>
  const sign = fill.realizedPnl > 0 ? '+' : ''
  const cls = fill.realizedPnl > 0 ? styles.pnlUp : fill.realizedPnl < 0 ? styles.pnlDown : undefined
  return <span className={cls}>{`${sign}${fill.realizedPnl.toLocaleString('ko-KR')}원`}</span>
}

export default function FillLog({ fills }: Props) {
  if (fills.length === 0) {
    return <div className={styles.empty}>오늘 체결 없음</div>
  }
  return (
    <div className={styles.wrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>시각</th>
            <th>종목</th>
            <th>구분</th>
            <th className={styles.num}>체결수량</th>
            <th className={styles.num}>체결단가</th>
            <th className={styles.num}>실현손익</th>
            <th>사유</th>
          </tr>
        </thead>
        <tbody>
          {fills.map((f, i) => (
            <tr key={i}>
              <td className={styles.time}>{f.time ?? '-'}</td>
              <td>
                {f.ticker}
                {f.strategyTag && <div className={styles.strategy}>{f.strategyTag}</div>}
              </td>
              <td>
                <span className={f.side === 'buy' ? styles.buy : styles.sell}>
                  {f.side === 'buy' ? '매수' : '매도'}
                </span>
                {f.dryRun && <span className={styles.dryrun}>DRY</span>}
              </td>
              <td className={styles.num}>{fmt(f.filledQty)}</td>
              <td className={styles.num}>{fmt(f.avgFillPrice)}</td>
              <td className={styles.num}>
                <PnlCell fill={f} />
              </td>
              {/* reason은 orderId 조인 결과다. 어제 주문이 오늘 체결되면 비어 있을 수 있다. */}
              <td className={styles.reason}>{f.reason ? (REASON_KO[f.reason] ?? f.reason) : '-'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
