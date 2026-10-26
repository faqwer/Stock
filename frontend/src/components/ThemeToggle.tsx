import { THEME_LABEL, THEMES, type Theme } from '../hooks/useTheme'
import styles from './ThemeToggle.module.css'

const ICON: Record<Theme, string> = { light: '☀', dark: '☾', excel: '▦' }

interface Props {
  theme: Theme
  onChange: (t: Theme) => void
}

/**
 * 3테마 선택 — GUI 와 같은 분할 버튼(2026-10-26 · 예전엔 순환 버튼 하나라 지금 무엇이 고를 수 있는지 안 보였다).
 * 상태는 소유하지 않는다 — `useTheme`를 앱에서 한 번만 호출해 여러 인스턴스가 서로 다른 값을 들고 있는
 * 상황을 만들지 않는다. 좁은 화면에서는 아이콘만 남긴다.
 */
export function ThemeToggle({ theme, onChange }: Props) {
  return (
    <div className={styles.toggle} role="group" aria-label="테마 선택">
      {THEMES.map((t) => (
        <button
          key={t}
          type="button"
          className={`${styles.btn} ${theme === t ? styles.active : ''}`}
          aria-pressed={theme === t}
          aria-label={`${THEME_LABEL[t]} 테마`}
          onClick={() => onChange(t)}
          title={`${THEME_LABEL[t]} 테마`}
        >
          <span className={styles.icon} aria-hidden="true">{ICON[t]}</span>
          <span className={styles.label}>{THEME_LABEL[t]}</span>
        </button>
      ))}
    </div>
  )
}
