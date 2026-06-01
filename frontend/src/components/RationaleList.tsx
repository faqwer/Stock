import styles from './RationaleList.module.css'

interface Props {
  rationale: string[]
  conflicts: string[]
}

export default function RationaleList({ rationale, conflicts }: Props) {
  return (
    <section className={styles.section} aria-labelledby="rationale-title">
      <h2 className={styles.sectionTitle} id="rationale-title">판정 근거 및 상충 신호</h2>

      <div className={styles.grid}>
        {/* 전략가 근거 */}
        <div className={styles.box}>
          <div className={`${styles.boxTitle} ${styles.rationale}`}>판정 근거</div>
          {rationale.length > 0
            ? <ol className={styles.list} aria-label="판정 근거 목록">
                {rationale.map((r, i) => (
                  <li key={i} className={styles.item}>
                    <span className={`${styles.index} ${styles.rationale}`} aria-hidden="true">{i + 1}</span>
                    {r}
                  </li>
                ))}
              </ol>
            : <p className={styles.missing}>데이터 누락</p>
          }
        </div>

        {/* 상충 신호 */}
        <div className={styles.box}>
          <div className={`${styles.boxTitle} ${styles.conflict}`}>상충 신호 해석</div>
          {conflicts.length > 0
            ? <ol className={styles.list} aria-label="상충 신호 목록">
                {conflicts.map((c, i) => (
                  <li key={i} className={styles.item}>
                    <span className={`${styles.index} ${styles.conflict}`} aria-hidden="true">{i + 1}</span>
                    {c}
                  </li>
                ))}
              </ol>
            : <p className={styles.missing}>데이터 누락</p>
          }
        </div>
      </div>
    </section>
  )
}
