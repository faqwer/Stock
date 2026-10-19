import { useEffect, useRef, useState } from 'react'
import { getAnimSkip, getChartDraw, setAnimSkip, setChartDraw } from '../lib/motionPrefs'
import styles from './MotionMenu.module.css'

/**
 * 화면 효과 옵션(후보 AT · AT-1). 소비자는 AT-2~4 가 붙는다 — 여기서는 저장만 한다.
 * 안전 표시가 아니다(StatusBar·SafetyBanners 와 무관).
 */
export function MotionMenu() {
  const [skip, setSkip] = useState(getAnimSkip)
  const [chart, setChart] = useState(getChartDraw)
  const [open, setOpen] = useState(false)
  // 패널은 position:fixed 다 — TabShell 헤더가 overflow 를 가져 absolute 는 잘리거나 헤더를 스크롤시킨다.
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null)
  const rootRef = useRef<HTMLDetailsElement>(null)

  useEffect(() => {
    if (!open) return
    const close = () => {
      setOpen(false)
      setPos(null)
    }
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [open])

  return (
    <details
      ref={rootRef}
      className={styles.root}
      open={open}
      onToggle={(e) => {
        const isOpen = (e.currentTarget as HTMLDetailsElement).open
        if (isOpen && rootRef.current) {
          const r = rootRef.current.getBoundingClientRect()
          setPos({ top: r.bottom + 4, right: Math.max(0, window.innerWidth - r.right) })
        }
        setOpen(isOpen)
      }}
    >
      <summary className={styles.summary} title="화면 효과">
        효과
      </summary>
      <div className={styles.panel} style={pos ? { top: pos.top, right: pos.right } : { visibility: 'hidden' }}>
        <label className={styles.row}>
          <input
            type="checkbox"
            checked={skip}
            onChange={(e) => {
              setSkip(e.target.checked)
              setAnimSkip(e.target.checked)
            }}
          />
          <span>애니메이션 스킵</span>
        </label>
        <label className={styles.row}>
          <input
            type="checkbox"
            checked={chart}
            onChange={(e) => {
              setChart(e.target.checked)
              setChartDraw(e.target.checked)
            }}
          />
          <span>차트 그리기</span>
        </label>
      </div>
    </details>
  )
}
