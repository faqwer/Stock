import { useEffect, useLayoutEffect, useState } from 'react'
import { INTRO_MS } from './Intro'
import styles from './Ambient.module.css'

/**
 * 배경 효과(2026-10-28) — 시작 인트로의 마지막 장면을 이어받아 느리게 반복하는 배경. 라이트·다크 전용(엑셀은 CSS 가 숨긴다).
 * 장면 JSX 와 Ambient.module.css 는 design/intro-cyber/generate.mjs 가 인트로와 같은 데이터로 만든다(손으로 고치지 않는다).
 *
 * 단계: hold(인트로가 덮고 있다 · 장면은 인트로 마지막 자세 · 화면은 0.8·투명) → enter(인트로가 걷혔다 · 장면이 펌핑하고,
 *   내려앉기 시작할 때 화면이 0.8·투명 → 1·불투명으로 들어온다) → loop. 인트로가 없으면(같은 세션 재방문 등) 곧바로 loop 다.
 * ★ 인트로를 기다리지 않는다 — 인트로의 끝은 DOM 에서 오버레이가 사라지는 것으로만 안다(Intro 는 props 를 받지 않는다 · G-AT3 ⓕ).
 *   화면 마운트·훅·타이머는 이 컴포넌트와 무관하게 처음부터 돈다.
 * ★ 입력을 받지 않는다(pointer-events none · 화면 뒤 z-index -1). 들어오기 대상은 셸 전체([data-shell] · 헤더 포함 — 2026-10-28 사용자 판정)이고
 *   그 1회 진입 뒤에는 움직이지 않는다.
 * ★ 켜고 끄는 판단은 부르는 쪽이다 — 웹은 항상 마운트, GUI 는 설정 탭의 `배경 효과`(shared/lib/ambientPref)로 가른다(2026-10-28 사용자 판정).
 *   마운트돼 있는 동안 `<html data-ambient="on">` 이 index.css 의 블러 유리 카드 토큰을 켠다.
 * 두 트리(frontend/src/components · gui/renderer/src/shared/components)가 같은 파일이다.
 */
export const AMBIENT_ENTER_MS = 1095

type Phase = 'hold' | 'enter' | 'loop'

export function Ambient() {
  const [phase, setPhase] = useState<Phase>('hold')

  useLayoutEffect(() => {
    document.documentElement.setAttribute('data-ambient', 'on')
    return () => document.documentElement.removeAttribute('data-ambient')
  }, [])

  // 인트로 오버레이가 있으면 걷힐 때까지 hold — 없으면 첫 페인트 전에 loop 로(레이아웃 effect).
  useLayoutEffect(() => {
    const intro = document.querySelector('[data-intro="root"]')
    if (!intro?.parentNode) {
      setPhase('loop')
      return
    }
    const enter = () => setPhase((p) => (p === 'hold' ? 'enter' : p))
    const mo = new MutationObserver(() => {
      if (!intro.isConnected) enter()
    })
    mo.observe(intro.parentNode, { childList: true })
    // 관찰을 놓쳐도 화면이 0.8 에 남지 않게 — 인트로 길이 + 여유
    const fallback = window.setTimeout(enter, INTRO_MS + 500)
    return () => {
      mo.disconnect()
      window.clearTimeout(fallback)
    }
  }, [])

  useEffect(() => {
    if (phase !== 'enter') return
    const t = window.setTimeout(() => setPhase('loop'), AMBIENT_ENTER_MS)
    return () => window.clearTimeout(t)
  }, [phase])

  // 화면 들어오기는 <html data-ambient-phase> 로 건다(셸은 이 컴포넌트 밖이다). 끄면 속성도 지운다.
  useLayoutEffect(() => {
    document.documentElement.setAttribute('data-ambient-phase', phase)
    return () => document.documentElement.removeAttribute('data-ambient-phase')
  }, [phase])

  return (
    <div className={styles.root} data-phase={phase} aria-hidden="true">
      <div className={`${styles.blob} ${styles.b1}`} />
      <div className={`${styles.blob} ${styles.b2}`} />
      <div className={`${styles.blob} ${styles.b3}`} />
      <div className={styles.stage}>
      <svg className={styles.svg} viewBox="0 0 400 400" preserveAspectRatio="xMidYMid meet">
        <g transform="translate(200 200)">
          <g className={styles.gHud}><circle className={styles.sHud} r="168" /><path className={styles.sHud} d="M168 0L156 0M162.28 43.48L156.48 41.93M145.49 84L140.3 81M118.79 118.79L114.55 114.55M84 145.49L81 140.3M43.48 162.28L41.93 156.48M0 168L0 156M-43.48 162.28L-41.93 156.48M-84 145.49L-81 140.3M-118.79 118.79L-114.55 114.55M-145.49 84L-140.3 81M-162.28 43.48L-156.48 41.93M-168 0L-156 0M-162.28 -43.48L-156.48 -41.93M-145.49 -84L-140.3 -81M-118.79 -118.79L-114.55 -114.55M-84 -145.49L-81 -140.3M-43.48 -162.28L-41.93 -156.48M0 -168L0 -156M43.48 -162.28L41.93 -156.48M84 -145.49L81 -140.3M118.79 -118.79L114.55 -114.55M145.49 -84L140.3 -81M162.28 -43.48L156.48 -41.93" /><circle className={`${styles.sHud} ${styles.sHudDots}`} r="178" /></g>
          <g className={styles.gGlobe}><circle className={`${styles.glow} ${styles.glowGlobe}`} r="112" /><circle className={styles.sGlobe} r="112" /><g className={styles.sLat}><ellipse cx="0" cy="-70" rx="87.43" ry="13.99" /><ellipse cx="0" cy="-35" rx="106.39" ry="17.02" /><ellipse cx="0" cy="0" rx="112" ry="17.92" /><ellipse cx="0" cy="35" rx="106.39" ry="17.02" /><ellipse cx="0" cy="70" rx="87.43" ry="13.99" /></g><path className={styles.sLat} d="M0 -112V112" /><g className={styles.gMer1}><ellipse className={styles.sLat} rx="112" ry="112" /></g><g className={styles.gMer2}><ellipse className={styles.sLat} rx="112" ry="112" /></g><g className={styles.gMer3}><ellipse className={styles.sLat} rx="112" ry="112" /></g><g className={styles.gMer4}><ellipse className={styles.sLat} rx="112" ry="112" /></g></g>
          <g className={styles.gOrbit}><ellipse className={styles.sOrbit} rx="158" ry="42" /></g>
          <g className={styles.gShield}><path className={styles.sShield} d="M0 -46L34 -34V2C34 26 18 40 0 48C-18 40 -34 26 -34 2V-34Z" /></g>
          <g>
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
<g>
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
    </div>
  )
}
