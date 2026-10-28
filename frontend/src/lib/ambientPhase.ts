/**
 * 배경 효과(Ambient)의 단계 판정 — JSX 없는 순수 모듈이라 게이트가 값으로 잰다(G-AT7 · 2026-10-28 리뷰 권고).
 * 셸이 0.8·투명(hold)에 남지 않게 하는 축이 전부 여기 있다: 인트로가 없으면 즉시 loop · 걷히는 순간을 놓쳐도 상한 뒤 enter ·
 * 정리(끄기·언마운트)하면 <html data-ambient-phase> 를 지워 셸이 바로 보인다.
 * 두 트리(frontend/src/lib · gui/renderer/src/shared/lib)가 바이트 동일한 복제본이다.
 */
export type AmbientPhase = 'hold' | 'enter' | 'loop'

/** 인트로 오버레이 감시. 반환값은 정리 함수. 인트로의 끝은 DOM 에서 오버레이가 사라지는 것으로만 안다(Intro 는 props 를 받지 않는다). */
export function watchIntro(setPhase: (next: (p: AmbientPhase) => AmbientPhase) => void, introMs: number): () => void {
  const intro = document.querySelector('[data-intro="root"]')
  if (!intro?.parentNode) {
    setPhase(() => 'loop')
    return () => {}
  }
  const enter = () => setPhase((p) => (p === 'hold' ? 'enter' : p))
  const mo = new MutationObserver(() => {
    if (!intro.isConnected) enter()
  })
  mo.observe(intro.parentNode, { childList: true })
  // 관찰을 놓쳐도 화면이 0.8·투명에 남지 않게 — 인트로 길이 + 여유
  const fallback = window.setTimeout(enter, introMs + 500)
  return () => {
    mo.disconnect()
    window.clearTimeout(fallback)
  }
}

/** 셸 진입 규칙이 읽는 <html data-ambient-phase>. 정리 함수가 지운다. */
export function markPhase(phase: AmbientPhase): () => void {
  document.documentElement.setAttribute('data-ambient-phase', phase)
  return () => document.documentElement.removeAttribute('data-ambient-phase')
}
