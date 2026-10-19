import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { getAnimSkip } from '../lib/motionPrefs'
import styles from './Intro.module.css'

/**
 * 시작 인트로(후보 AT · AT-3) — 지구 → 개미 탑승 → 로켓 이륙 → 확대 → 페이드인. 순수 시각 레이어.
 *
 * ★ 앱 자식의 마운트를 지연시키지 않는다 — 이 컴포넌트는 앱 **옆에** 얹히고, 끝나도 앱은 이미 떠 있다
 *   (GUI 자동 START·브리핑 타이머가 인트로 길이만큼 늦어지면 안 된다).
 * ★ 전 구간(0~2.0초) 입력 = 건너뛰기, 그 입력은 소비한다(건너뛰려던 클릭이 START/STOP 을 누르지 않게).
 * ★ 생략의 유일한 기준은 옵션 '애니메이션 스킵'(+ 세션당 1회). 안전 경고·live 로 자동 생략하지 않는다(사용자 판정).
 * 두 트리(frontend/src/components · gui/renderer/src/shared/components)가 PREFIX·PERSIST_SESSION 두 줄만 다른 복제본이다.
 */
export const INTRO_MS = 2000
const INTRO_OUT_MS = 150
/** 건너뛴 뒤 느린 탭에서 click 이 아래로 새지 않게 소비 리스너를 남기는 상한(건너뛴 시점부터) */
const INTRO_TAIL_MS = 500

const PREFIX = 'investment-report'
const PERSIST_SESSION = false
const KEY = `${PREFIX}:intro-shown`

let shownInMemory = false

function shownBefore(): boolean {
  if (shownInMemory) return true
  if (!PERSIST_SESSION) return false
  try {
    return sessionStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

function markShown(): void {
  shownInMemory = true
  if (!PERSIST_SESSION) return
  try {
    sessionStorage.setItem(KEY, '1')
  } catch {
    // 저장 불가 — 모듈 변수로만 막는다
  }
}

/**
 * 첫 렌더에서 동기로 결정한다(앱이 보였다가 덮이는 깜빡임 방지). 순수 — 표식은 effect 에서 찍는다(StrictMode 이중 호출).
 * 판정 입력은 옵션 '애니메이션 스킵'과 세션 플래그뿐이다 — OS reduce 는 옵션의 저장값이 없을 때의 초기값으로만
 * 들어간다(getAnimSkip). 옵션이 '재생'이면 OS reduce 여도 재생한다(사용자 판정 2026-10-19 · CSS 에서 전역 reduce 블록 예외).
 */
export function shouldShowIntro(): boolean {
  return !getAnimSkip() && !shownBefore()
}

function dx(px: number): CSSProperties {
  return { ['--dx' as string]: `${px}px` }
}

/**
 * 인트로 수명 제어(타이머 · 건너뛰기 · 입력 소비). 반환값은 effect cleanup 이다.
 * - 전 구간 입력을 window 캡처 단계에서 끊는다(건너뛰려던 클릭이 START/STOP 을 누르지 않게).
 * - 건너뛴 경우 cleanup 이후에도 첫 click(없으면 INTRO_TAIL_MS 상한)까지 소비 리스너를 남긴다 —
 *   포인터를 오래 누르면 click 이 오버레이가 사라진 뒤에 도착해 아래 버튼을 누른다.
 * - 브라우저 단축키(Ctrl/⌘/Alt 조합)는 건드리지 않는다(새로고침·창 닫기가 2초간 막히면 안 된다).
 */
export function runIntro(el: HTMLElement | null, done: () => void): () => void {
  let leaving = false
  let unmounted = false
  let skippedAt = 0
  let tail = 0
  let timer = window.setTimeout(done, INTRO_MS)

  const skip = () => {
    if (leaving) return
    leaving = true
    skippedAt = Date.now()
    window.clearTimeout(timer)
    if (el) {
      // 페이드 도중 건너뛰어도 불투명으로 되돌아가지 않게 현재 값에서 이어서 150ms 로 내린다.
      const o = getComputedStyle(el).opacity
      el.style.setProperty('animation', 'none', 'important') // reduce 예외의 !important 규칙보다 이긴다
      el.style.opacity = o
      void el.offsetWidth
      el.classList.add(styles.leaving)
      el.style.opacity = '0'
    }
    timer = window.setTimeout(done, INTRO_OUT_MS)
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    e.preventDefault()
    e.stopPropagation()
    if (e.type === 'keydown') skip()
  }
  const onPointer = (e: Event) => {
    e.preventDefault()
    e.stopPropagation()
    if (e.type === 'pointerdown') skip()
    if (e.type === 'click' && unmounted) detach() // 꼬리 구간의 첫 click 을 삼켰으면 끝
  }
  const keyEvents = ['keydown', 'keyup'] as const
  const pointerEvents = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click'] as const
  const detach = () => {
    window.clearTimeout(tail)
    for (const t of keyEvents) window.removeEventListener(t, onKey, true)
    for (const t of pointerEvents) window.removeEventListener(t, onPointer, true)
  }
  for (const t of keyEvents) window.addEventListener(t, onKey, true)
  for (const t of pointerEvents) window.addEventListener(t, onPointer, true)

  return () => {
    window.clearTimeout(timer)
    unmounted = true
    if (!leaving) {
      detach()
      return
    }
    tail = window.setTimeout(detach, Math.max(0, INTRO_TAIL_MS - (Date.now() - skippedAt)))
  }
}

export function Intro() {
  const [show, setShow] = useState(shouldShowIntro)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!show) return
    markShown()
    return runIntro(rootRef.current, () => setShow(false))
  }, [show])

  if (!show) return null

  return (
    <div ref={rootRef} className={styles.root} aria-hidden="true" data-intro="root">
      <svg className={styles.svg} viewBox="0 0 400 600" preserveAspectRatio="xMidYMid meet">
        <defs>
          <symbol id="intro-ant" viewBox="0 0 24 14">
            <ellipse cx="5" cy="8" rx="5" ry="3.5" stroke="none" />
            <ellipse cx="13" cy="8" rx="3.5" ry="2.8" stroke="none" />
            <circle cx="20" cy="7.5" r="3" stroke="none" />
            <path d="M21.5 5 L23.5 1 M19.5 5 L20.5 1" fill="none" strokeWidth="1" />
            <path d="M9 10 L7 13 M13 10 L13 13.5 M16 10 L18 13" fill="none" strokeWidth="1" />
          </symbol>
        </defs>
        <g className={styles.stage}>
          <g className={styles.scene}>
            <g className={styles.earthG} data-intro="earth">
              <circle className={styles.earth} cx="200" cy="1700" r="1200" />
              <circle className={styles.atmo} cx="200" cy="1700" r="1208" />
              <ellipse className={styles.land} cx="90" cy="540" rx="70" ry="10" />
              <ellipse className={styles.land} cx="330" cy="552" rx="55" ry="12" />
              <ellipse className={styles.land} cx="210" cy="575" rx="40" ry="8" />
            </g>
            <g className={styles.rocketG} data-intro="rocket">
              <polygon className={styles.flame} points="273,500 297,500 285,540" />
              <path className={styles.rocket} d="M263 470 L243 510 L263 498 Z M307 470 L327 510 L307 498 Z" />
              <path
                className={styles.rocket}
                d="M285 376 C305 396 307 430 307 470 L307 500 L263 500 L263 470 C263 430 265 396 285 376 Z"
              />
              <rect className={styles.accent} x="276" y="464" width="18" height="36" rx="2" />
              <circle className={styles.accent} cx="285" cy="425" r="11" />
              <g className={`${styles.faces} ${styles.ant}`}>
                <circle cx="279" cy="425" r="2.2" stroke="none" />
                <circle cx="285" cy="425" r="2.2" stroke="none" />
                <circle cx="291" cy="425" r="2.2" stroke="none" />
              </g>
            </g>
            <g data-intro="ants">
              <g className={styles.ant1} style={dx(233)}>
                <use className={styles.ant} href="#intro-ant" x="40" y="492" width="24" height="14" />
              </g>
              <g className={styles.ant2} style={dx(193)}>
                <use className={styles.ant} href="#intro-ant" x="80" y="492" width="24" height="14" />
              </g>
              <g className={styles.ant3} style={dx(153)}>
                <use className={styles.ant} href="#intro-ant" x="120" y="492" width="24" height="14" />
              </g>
            </g>
          </g>
        </g>
      </svg>
    </div>
  )
}
