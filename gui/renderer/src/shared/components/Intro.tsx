import { useEffect, useRef, useState } from 'react'
import styles from './Intro.module.css'

/**
 * 시작 인트로(후보 AT · AT-3 · Cyber & Fintech 판) — 홀로그램 지구본 → 데이터 입자가 모여 차트 꼭짓점 → 우상향 라인 → 방패 → 페이드인.
 * 순수 시각 레이어. 장면 JSX 와 Intro.module.css 는 design/intro-cyber/generate.mjs 가 만든다(손으로 고치지 않는다).
 *
 * ★ 앱 자식의 마운트를 지연시키지 않는다 — 이 컴포넌트는 앱 **옆에** 얹히고, 끝나도 앱은 이미 떠 있다
 *   (GUI 자동 START·브리핑 타이머가 인트로 길이만큼 늦어지면 안 된다).
 * ★ 전 구간(0~2.0초) 입력 = 건너뛰기, 그 입력은 소비한다(건너뛰려던 클릭이 START/STOP 을 누르지 않게).
 * ★ 생략 기준은 세션당 1회뿐이다 — 옵션·OS reduce·안전 경고·live 로 생략하지 않는다(사용자 판정 2026-10-26 · 효과 메뉴 제거).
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
 * 판정 입력은 세션 플래그뿐이다 — 항상 재생한다(사용자 판정 2026-10-26). OS reduce 여도 재생한다(CSS 에서 전역 reduce 블록 예외).
 */
export function shouldShowIntro(): boolean {
  return !shownBefore()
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
      <svg className={styles.svg} viewBox="0 0 400 400" preserveAspectRatio="xMidYMid meet">
        <g transform="translate(200 200)">
          <g className={styles.gHud}><circle className={styles.sHud} r="168" /><path className={styles.sHud} d="M168 0L156 0M162.28 43.48L156.48 41.93M145.49 84L140.3 81M118.79 118.79L114.55 114.55M84 145.49L81 140.3M43.48 162.28L41.93 156.48M0 168L0 156M-43.48 162.28L-41.93 156.48M-84 145.49L-81 140.3M-118.79 118.79L-114.55 114.55M-145.49 84L-140.3 81M-162.28 43.48L-156.48 41.93M-168 0L-156 0M-162.28 -43.48L-156.48 -41.93M-145.49 -84L-140.3 -81M-118.79 -118.79L-114.55 -114.55M-84 -145.49L-81 -140.3M-43.48 -162.28L-41.93 -156.48M0 -168L0 -156M43.48 -162.28L41.93 -156.48M84 -145.49L81 -140.3M118.79 -118.79L114.55 -114.55M145.49 -84L140.3 -81M162.28 -43.48L156.48 -41.93" /><circle className={`${styles.sHud} ${styles.sHudDots}`} r="178" /></g>
          <g className={styles.gGlobe} data-intro="globe"><circle className={`${styles.glow} ${styles.glowGlobe}`} r="112" /><circle className={styles.sGlobe} r="112" /><g className={styles.sLat}><ellipse cx="0" cy="-70" rx="87.43" ry="13.99" /><ellipse cx="0" cy="-35" rx="106.39" ry="17.02" /><ellipse cx="0" cy="0" rx="112" ry="17.92" /><ellipse cx="0" cy="35" rx="106.39" ry="17.02" /><ellipse cx="0" cy="70" rx="87.43" ry="13.99" /></g><path className={styles.sLat} d="M0 -112V112" /><g className={styles.gMer1}><ellipse className={styles.sLat} rx="112" ry="112" /></g><g className={styles.gMer2}><ellipse className={styles.sLat} rx="112" ry="112" /></g><g className={styles.gMer3}><ellipse className={styles.sLat} rx="112" ry="112" /></g><g className={styles.gMer4}><ellipse className={styles.sLat} rx="112" ry="112" /></g></g>
          <g className={styles.gOrbit}><ellipse className={styles.sOrbit} rx="158" ry="42" /></g>
          <g className={styles.gShield} data-intro="shield"><path className={styles.sShield} d="M0 -46L34 -34V2C34 26 18 40 0 48C-18 40 -34 26 -34 2V-34Z" /></g>
          <g data-intro="chart">
          <g transform="translate(-125 55)"><g className={styles.gSeg1}><path className={`${styles.glow} ${styles.cLine}`} d="M0 0L37 -25" /><path className={styles.sLine} d="M0 0L37 -25" /></g></g>
          <g transform="translate(-88 30)"><g className={styles.gSeg2}><path className={`${styles.glow} ${styles.cLine}`} d="M0 0L33 14" /><path className={styles.sLine} d="M0 0L33 14" /></g></g>
          <g transform="translate(-55 44)"><g className={styles.gSeg3}><path className={`${styles.glow} ${styles.cLine}`} d="M0 0L37 -40" /><path className={styles.sLine} d="M0 0L37 -40" /></g></g>
          <g transform="translate(-18 4)"><g className={styles.gSeg4}><path className={`${styles.glow} ${styles.cLine}`} d="M0 0L36 16" /><path className={styles.sLine} d="M0 0L36 16" /></g></g>
          <g transform="translate(18 20)"><g className={styles.gSeg5}><path className={`${styles.glow} ${styles.cLine}`} d="M0 0L36 -44" /><path className={styles.sLine} d="M0 0L36 -44" /></g></g>
          <g transform="translate(54 -24)"><g className={styles.gSeg6}><path className={`${styles.glow} ${styles.cLine}`} d="M0 0L34 16" /><path className={styles.sLine} d="M0 0L34 16" /></g></g>
          <g transform="translate(88 -8)"><g className={styles.gSeg7}><path className={`${styles.glow} ${styles.cLine}`} d="M0 0L38 -54" /><path className={styles.sLine} d="M0 0L38 -54" /></g></g>
          <g transform="translate(-125 55)"><g className={styles.gNode1}><circle className={`${styles.glow} ${styles.fLine}`} r="7" /><circle className={styles.fLine} r="3.6" /></g></g>
          <g transform="translate(-88 30)"><g className={styles.gNode2}><circle className={`${styles.glow} ${styles.fLine}`} r="7" /><circle className={styles.fLine} r="3.6" /></g></g>
          <g transform="translate(-55 44)"><g className={styles.gNode3}><circle className={`${styles.glow} ${styles.fLine}`} r="7" /><circle className={styles.fLine} r="3.6" /></g></g>
          <g transform="translate(-18 4)"><g className={styles.gNode4}><circle className={`${styles.glow} ${styles.fLine}`} r="7" /><circle className={styles.fLine} r="3.6" /></g></g>
          <g transform="translate(18 20)"><g className={styles.gNode5}><circle className={`${styles.glow} ${styles.fLine}`} r="7" /><circle className={styles.fLine} r="3.6" /></g></g>
          <g transform="translate(54 -24)"><g className={styles.gNode6}><circle className={`${styles.glow} ${styles.fLine}`} r="7" /><circle className={styles.fLine} r="3.6" /></g></g>
          <g transform="translate(88 -8)"><g className={styles.gNode7}><circle className={`${styles.glow} ${styles.fLine}`} r="7" /><circle className={styles.fLine} r="3.6" /></g></g>
          <g transform="translate(126 -62)"><g className={styles.gNode8}><circle className={`${styles.glow} ${styles.fLine}`} r="7" /><circle className={styles.fLine} r="3.6" /></g></g>
          <g transform="translate(126 -62)"><g className={styles.gPulse}><circle className={styles.sPulse} r="10" /></g></g>
          </g>
<g data-intro="particles">
          <g transform="translate(-125 55)"><g className={styles.gP01}><rect className={styles.fBit} x="-1.5" y="-5" width="3" height="10" /></g></g>
          <g transform="translate(-125 55)"><g className={styles.gP02}><ellipse className={styles.sBit} rx="3.2" ry="4.6" /></g></g>
          <g transform="translate(-125 55)"><g className={styles.gP03}><rect className={styles.fBit} x="-1.5" y="-5" width="3" height="10" /></g></g>
          <g transform="translate(-88 30)"><g className={styles.gP04}><ellipse className={styles.sBit} rx="3.2" ry="4.6" /></g></g>
          <g transform="translate(-88 30)"><g className={styles.gP05}><rect className={styles.fBit} x="-1.5" y="-5" width="3" height="10" /></g></g>
          <g transform="translate(-88 30)"><g className={styles.gP06}><ellipse className={styles.sBit} rx="3.2" ry="4.6" /></g></g>
          <g transform="translate(-55 44)"><g className={styles.gP07}><rect className={styles.fBit} x="-1.5" y="-5" width="3" height="10" /></g></g>
          <g transform="translate(-55 44)"><g className={styles.gP08}><ellipse className={styles.sBit} rx="3.2" ry="4.6" /></g></g>
          <g transform="translate(-55 44)"><g className={styles.gP09}><rect className={styles.fBit} x="-1.5" y="-5" width="3" height="10" /></g></g>
          <g transform="translate(-18 4)"><g className={styles.gP10}><ellipse className={styles.sBit} rx="3.2" ry="4.6" /></g></g>
          <g transform="translate(-18 4)"><g className={styles.gP11}><rect className={styles.fBit} x="-1.5" y="-5" width="3" height="10" /></g></g>
          <g transform="translate(-18 4)"><g className={styles.gP12}><ellipse className={styles.sBit} rx="3.2" ry="4.6" /></g></g>
          <g transform="translate(18 20)"><g className={styles.gP13}><rect className={styles.fBit} x="-1.5" y="-5" width="3" height="10" /></g></g>
          <g transform="translate(18 20)"><g className={styles.gP14}><ellipse className={styles.sBit} rx="3.2" ry="4.6" /></g></g>
          <g transform="translate(18 20)"><g className={styles.gP15}><rect className={styles.fBit} x="-1.5" y="-5" width="3" height="10" /></g></g>
          <g transform="translate(54 -24)"><g className={styles.gP16}><ellipse className={styles.sBit} rx="3.2" ry="4.6" /></g></g>
          <g transform="translate(54 -24)"><g className={styles.gP17}><rect className={styles.fBit} x="-1.5" y="-5" width="3" height="10" /></g></g>
          <g transform="translate(54 -24)"><g className={styles.gP18}><ellipse className={styles.sBit} rx="3.2" ry="4.6" /></g></g>
          <g transform="translate(88 -8)"><g className={styles.gP19}><rect className={styles.fBit} x="-1.5" y="-5" width="3" height="10" /></g></g>
          <g transform="translate(88 -8)"><g className={styles.gP20}><ellipse className={styles.sBit} rx="3.2" ry="4.6" /></g></g>
          <g transform="translate(88 -8)"><g className={styles.gP21}><rect className={styles.fBit} x="-1.5" y="-5" width="3" height="10" /></g></g>
          <g transform="translate(126 -62)"><g className={styles.gP22}><ellipse className={styles.sBit} rx="3.2" ry="4.6" /></g></g>
          <g transform="translate(126 -62)"><g className={styles.gP23}><rect className={styles.fBit} x="-1.5" y="-5" width="3" height="10" /></g></g>
          <g transform="translate(126 -62)"><g className={styles.gP24}><ellipse className={styles.sBit} rx="3.2" ry="4.6" /></g></g>
          </g>
        </g>
      </svg>
    </div>
  )
}
