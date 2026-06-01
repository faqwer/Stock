import type { ReportTargets } from '../types/report'
import styles from './TargetMetrics.module.css'

interface Props {
  targets: ReportTargets
  currentPrice: number | null
}

function fmtPrice(n: number | null): string {
  if (n === null) return '데이터 누락'
  return (n / 10000).toLocaleString('ko-KR', { maximumFractionDigits: 1 }) + '만원'
}

export default function TargetMetrics({ targets, currentPrice }: Props) {
  const isMissing = (v: unknown) => v === null || v === undefined || v === ''

  return (
    <section className={styles.section} aria-labelledby="target-title">
      <h2 className={styles.sectionTitle} id="target-title">목표 수치</h2>

      <div className={styles.grid}>
        {/* 현재가 */}
        <div className={styles.metricCard}>
          <span className={styles.metricLabel}>현재가</span>
          <span className={`${styles.metricValue} ${styles.neutral}`}>
            {isMissing(currentPrice) ? <span className={styles.missing}>데이터 누락</span> : fmtPrice(currentPrice)}
          </span>
        </div>

        {/* 목표가 보수적 */}
        <div className={styles.metricCard}>
          <span className={styles.metricLabel}>목표가 (보수적)</span>
          <span className={`${styles.metricValue} ${styles.positive}`}>
            {isMissing(targets.targetPriceConservative)
              ? <span className={styles.missing}>데이터 누락</span>
              : fmtPrice(targets.targetPriceConservative)}
          </span>
          {!isMissing(targets.targetReturnPctConservative) && (
            <span className={styles.metricSub}>+{targets.targetReturnPctConservative}%</span>
          )}
        </div>

        {/* 목표가 낙관적 */}
        <div className={styles.metricCard}>
          <span className={styles.metricLabel}>목표가 (낙관)</span>
          <span className={`${styles.metricValue} ${styles.positive}`}>
            {isMissing(targets.targetPriceOptimistic)
              ? <span className={styles.missing}>데이터 누락</span>
              : fmtPrice(targets.targetPriceOptimistic)}
          </span>
          {!isMissing(targets.targetReturnPctOptimistic) && (
            <span className={styles.metricSub}>+{targets.targetReturnPctOptimistic}%</span>
          )}
        </div>

        {/* 1차 손절 */}
        <div className={styles.metricCard}>
          <span className={styles.metricLabel}>1차 손절라인</span>
          <span className={`${styles.metricValue} ${styles.negative}`}>
            {isMissing(targets.stopLossPrice1)
              ? <span className={styles.missing}>데이터 누락</span>
              : fmtPrice(targets.stopLossPrice1)}
          </span>
          {!isMissing(targets.stopLossPct1) && (
            <span className={styles.metricSub}>{targets.stopLossPct1}%</span>
          )}
        </div>

        {/* 전량 손절 */}
        <div className={styles.metricCard}>
          <span className={styles.metricLabel}>전량 손절라인</span>
          <span className={`${styles.metricValue} ${styles.negative}`}>
            {isMissing(targets.stopLossPriceAll)
              ? <span className={styles.missing}>데이터 누락</span>
              : fmtPrice(targets.stopLossPriceAll)}
          </span>
          {!isMissing(targets.stopLossPctAll) && (
            <span className={styles.metricSub}>{targets.stopLossPctAll}%</span>
          )}
        </div>

        {/* R:R 1차 */}
        <div className={styles.metricCard}>
          <span className={styles.metricLabel}>R:R (1차 진입)</span>
          <span className={`${styles.metricValue} ${styles.neutral}`}>
            {isMissing(targets.riskRewardRatioFirst)
              ? <span className={styles.missing}>데이터 누락</span>
              : targets.riskRewardRatioFirst}
          </span>
        </div>

        {/* R:R 평균 */}
        <div className={styles.metricCard}>
          <span className={styles.metricLabel}>R:R (평균 단가)</span>
          <span className={`${styles.metricValue} ${styles.neutral}`}>
            {isMissing(targets.riskRewardRatioAverage)
              ? <span className={styles.missing}>데이터 누락</span>
              : targets.riskRewardRatioAverage}
          </span>
        </div>
      </div>

      {/* 진입 타이밍 */}
      <div className={styles.entryBox}>
        <div className={styles.entryLabel}>진입 타이밍</div>
        <div className={styles.entryText}>
          {isMissing(targets.entryTiming)
            ? <span className={styles.missing}>데이터 누락</span>
            : targets.entryTiming}
        </div>
      </div>

      {/* 펀더멘털 손절 트리거 (있을 때만 표시) */}
      {!isMissing(targets.fundamentalStopNote) && (
        <div className={styles.fundamentalStopBox} role="note" aria-label="펀더멘털 손절 트리거">
          <div className={styles.fundamentalStopLabel}>펀더멘털 손절 트리거</div>
          <div className={styles.fundamentalStopText}>{targets.fundamentalStopNote}</div>
        </div>
      )}
    </section>
  )
}
