import { useCallback, useEffect, useState } from 'react'
import { STORAGE_KEYS } from '../lib/constants'

/**
 * 3테마 — 라이트 · 다크 · 엑셀.
 *
 * 전환은 `<html data-theme="...">` 속성으로만 한다. 색은 전부 `index.css`의 CSS 변수라
 * 속성 하나가 팔레트 전체를 바꾼다.
 *
 * ★ `index.html`의 FOUC 방지 인라인 스크립트가 **같은 localStorage 키와 같은 기본값 규칙**을
 *   하드코딩한다(번들 로드 전에 실행되므로 import할 수 없다). 한쪽만 고치면 첫 페인트에서
 *   색이 깜빡인다.
 */

export const THEMES = ['light', 'dark', 'excel'] as const
export type Theme = (typeof THEMES)[number]

export const THEME_LABEL: Record<Theme, string> = {
  light: '라이트',
  dark: '다크',
  excel: '엑셀',
}

function isTheme(v: unknown): v is Theme {
  return typeof v === 'string' && (THEMES as readonly string[]).includes(v)
}

/** 저장값 → 시스템 선호 → 라이트. FOUC 스크립트와 같은 순서다. */
function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.THEME)
    if (isTheme(saved)) return saved
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(initialTheme)

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    try {
      localStorage.setItem(STORAGE_KEYS.THEME, theme)
    } catch {
      // 시크릿 모드 등에서 저장이 막혀도 화면은 돌아야 한다.
    }
  }, [theme])

  /** 다음 테마로. 토글 버튼 하나로 3테마를 도는 편이 모바일에서 손이 덜 간다. */
  const cycle = useCallback(() => {
    setTheme((t) => THEMES[(THEMES.indexOf(t) + 1) % THEMES.length])
  }, [])

  return { theme, cycle }
}
