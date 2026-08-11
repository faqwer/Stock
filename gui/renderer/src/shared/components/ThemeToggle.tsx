import type { Theme } from '../hooks/useTheme'
import styles from './ThemeToggle.module.css'

const OPTIONS: { value: Theme; label: string; icon: string }[] = [
  { value: 'light', label: '라이트', icon: '☀' },
  { value: 'dark', label: '다크', icon: '☾' },
  { value: 'excel', label: '엑셀', icon: '▦' },
]

interface Props {
  theme: Theme
  onChange: (t: Theme) => void
}

export default function ThemeToggle({ theme, onChange }: Props) {
  return (
    <div className={styles.toggle} role="group" aria-label="테마 선택">
      {OPTIONS.map((opt) => (
        <button
          key={opt.value}
          type="button"
          className={`${styles.btn} ${theme === opt.value ? styles.active : ''}`}
          aria-pressed={theme === opt.value}
          onClick={() => onChange(opt.value)}
          title={`${opt.label} 모드`}
        >
          <span className={styles.icon} aria-hidden="true">{opt.icon}</span>
          <span className={styles.label}>{opt.label}</span>
        </button>
      ))}
    </div>
  )
}
