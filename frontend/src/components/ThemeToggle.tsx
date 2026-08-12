import { THEME_LABEL, type Theme } from '../hooks/useTheme'
import styles from './ThemeToggle.module.css'

interface Props {
  theme: Theme
  onCycle: () => void
}

/**
 * 3테마 순환 버튼. 상태는 소유하지 않는다 — `useTheme`를 앱에서 한 번만 호출해
 * 여러 인스턴스가 서로 다른 값을 들고 있는 상황을 만들지 않는다.
 */
export function ThemeToggle({ theme, onCycle }: Props) {
  return (
    <button
      type="button"
      className={styles.root}
      onClick={onCycle}
      aria-label={`테마 변경 (현재 ${THEME_LABEL[theme]})`}
      title="테마 변경"
    >
      {THEME_LABEL[theme]}
    </button>
  )
}
