import styles from './panels.module.css'

/**
 * 시장 국면 배지.
 *
 * `DOWNTREND`가 위험색인 이유는 하락이 나빠서가 아니라 **그 국면에서 신규 진입이 금지**(예외: 하락장 매핑의 전용 전략 · CN-4)되기
 * 때문이다(CLAUDE.md 운영규칙 3) — 화면이 시스템의 동작 상태를 말한다.
 */

const TONE: Record<string, string> = {
  UPTREND: styles.toneStrong,
  SIDEWAYS: styles.toneNeutral,
  CORRECTION: styles.toneCaution,
  DOWNTREND: styles.toneDanger,
}

const LABEL: Record<string, string> = {
  UPTREND: '상승장',
  SIDEWAYS: '횡보장',
  CORRECTION: '조정장',
  DOWNTREND: '하락장',
}

export function RegimeBadge({ regime }: { regime: string }) {
  // 모르는 값은 원문 그대로 중립색으로 보인다 — 임의로 매핑하면 화면이 사실을 지어낸다.
  const tone = TONE[regime] ?? styles.toneNeutral
  const label = LABEL[regime] ?? regime
  return <span className={`${styles.badge} ${tone}`}>{label}</span>
}
