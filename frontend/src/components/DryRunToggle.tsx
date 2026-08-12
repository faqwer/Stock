import styles from './panels.module.css'

interface Props {
  value: boolean
  onChange: (next: boolean) => void
}

/**
 * 드라이런 뷰 토글(§3.3).
 *
 * **기본은 실거래(false)다.** 저장하지 않으므로 새로고침하면 실거래로 돌아온다 — 드라이런
 * 화면을 실거래로 오인하는 방향의 사고를 구조적으로 막는다. 켜져 있을 때는 상단 배너가
 * 따로 뜬다(§3.3 요구사항).
 */
export function DryRunToggle({ value, onChange }: Props) {
  return (
    <button
      type="button"
      className={`${styles.toggle} ${value ? styles.toggleOn : ''}`}
      onClick={() => onChange(!value)}
      aria-pressed={value}
    >
      {value ? '드라이런 뷰' : '실거래 뷰'}
    </button>
  )
}
