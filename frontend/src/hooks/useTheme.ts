import { useState, useEffect, useCallback } from 'react'

export type Theme = 'light' | 'dark' | 'excel'

export const THEMES: Theme[] = ['light', 'dark', 'excel']
const STORAGE_KEY = 'investment-report:theme'

function getInitialTheme(): Theme {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved && (THEMES as string[]).includes(saved)) return saved as Theme
  } catch {
    // localStorage 접근 불가 — 시스템 설정으로 폴백
  }
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark'
  }
  return 'light'
}

/**
 * 테마 상태(라이트/다크/엑셀)를 관리.
 * - 선택은 localStorage에 저장돼 새로고침 후에도 유지
 * - <html data-theme="..."> 속성으로 index.css의 테마 토큰을 전환
 * - 최초 진입 시 저장값 없으면 OS 다크모드 선호를 따름
 *   (index.html의 인라인 스크립트가 첫 페인트 전에 동일 로직으로 FOUC를 막는다)
 */
export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>(getInitialTheme)

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

  const setTheme = useCallback((t: Theme) => {
    setThemeState(t)
    try {
      localStorage.setItem(STORAGE_KEY, t)
    } catch {
      // 저장 실패는 무시(세션 내에서는 state로 동작)
    }
  }, [])

  return [theme, setTheme]
}
