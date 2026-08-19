/**
 * 마우스·터치·펜으로 컨테이너를 잡아 세로로 당겨 스크롤한다.
 *
 * `overflow-y: auto` 는 휠·터치 스와이프만 지원한다 — 데스크톱에서 마우스로 리스트나
 * 상세 패널을 잡아 당기려면 이 훅이 필요하다.
 *
 * 클릭과 드래그 분간: pointerdown 뒤 이동 거리가 5px 를 넘기면 드래그로 판정하고
 * 뒤이어 오는 click 을 capture 단계에서 삼킨다 — 리스트 행 선택 같은 클릭 동작이
 * 실수로 발동되지 않게.
 *
 * 반환된 ref 를 스크롤 컨테이너에 붙인다. **컨테이너는 `overflow-y: auto` 여야** 스크롤이
 * 실제로 일어난다.
 */

import { useEffect, useRef } from 'react'

const DRAG_THRESHOLD_PX = 5

export function useDragScroll<T extends HTMLElement>() {
  const ref = useRef<T | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return

    let startY = 0
    let startScroll = 0
    let pointerId: number | null = null
    let didDrag = false

    const onDown = (e: PointerEvent) => {
      // 마우스는 좌클릭만. 터치·펜은 그대로.
      if (e.pointerType === 'mouse' && e.button !== 0) return
      pointerId = e.pointerId
      startY = e.clientY
      startScroll = el.scrollTop
      didDrag = false
    }
    const onMove = (e: PointerEvent) => {
      if (pointerId !== e.pointerId) return
      const dy = e.clientY - startY
      if (!didDrag && Math.abs(dy) > DRAG_THRESHOLD_PX) {
        didDrag = true
        // 드래그가 확정된 뒤에만 캡처 — 그 전엔 정상 클릭 흐름을 방해하지 않는다.
        el.setPointerCapture(e.pointerId)
        el.style.cursor = 'grabbing'
        el.style.userSelect = 'none'
      }
      if (didDrag) {
        el.scrollTop = startScroll - dy
        e.preventDefault()
      }
    }
    const finish = (e: PointerEvent) => {
      if (pointerId !== e.pointerId) return
      pointerId = null
      if (didDrag) {
        el.style.cursor = ''
        el.style.userSelect = ''
        try { el.releasePointerCapture(e.pointerId) } catch { /* already released */ }
      }
    }
    // 드래그 뒤에 오는 click 을 capture 단계에서 삼킨다 — 종목 선택·버튼 클릭이 오작동하지 않게.
    const onClickCapture = (e: MouseEvent) => {
      if (didDrag) {
        e.stopPropagation()
        e.preventDefault()
        didDrag = false
      }
    }

    el.addEventListener('pointerdown', onDown)
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', finish)
    el.addEventListener('pointercancel', finish)
    el.addEventListener('click', onClickCapture, true)
    return () => {
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', finish)
      el.removeEventListener('pointercancel', finish)
      el.removeEventListener('click', onClickCapture, true)
    }
  }, [])
  return ref
}
