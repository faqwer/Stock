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
 * **스크롤 체이닝(개정 2026-08-24 · 사용자 요구 2):** 컨테이너가 위/아래 끝에 닿은
 * 뒤에도 계속 당기면 남은 거리가 **부모 스크롤 컨테이너로 넘어간다.** 휠은 CSS
 * `overscroll-behavior` 의 기본값(auto)이 알아서 넘겨주지만, 이 훅은 `scrollTop` 을
 * 직접 대입하므로 브라우저가 관여하지 않는다 — 넘길 거리를 여기서 손수 계산한다.
 * 그래서 `overscroll-behavior: contain` 을 걸어 둔 컨테이너가 있으면 휠만 갇힌다.
 *
 * **`[data-no-drag-scroll]` 안에서 시작한 제스처는 건드리지 않는다(개정 9).**
 * 캔들 차트처럼 스스로 드래그를 쓰는 자식이 있다. 이 훅은 **네이티브** 리스너라
 * 자식의 React `stopPropagation()` 으로는 막히지 않는다 — React 합성 이벤트는 root 에
 * 위임돼 있어서 중간 조상의 네이티브 리스너가 **먼저** 실행되기 때문이다. 자식이
 * 아무리 막아도 이 훅은 이미 캡처를 잡은 뒤였다. 그래서 소유권을 여기서 가른다.
 *
 * 반환된 ref 를 스크롤 컨테이너에 붙인다. **컨테이너는 `overflow-y: auto` 여야** 스크롤이
 * 실제로 일어난다.
 */

import { useEffect, useRef } from 'react'

const DRAG_THRESHOLD_PX = 5

/**
 * 실제로 세로 스크롤이 가능한 가장 가까운 조상을 찾는다.
 * 없으면 문서 스크롤러(`document.scrollingElement`)로 넘긴다 — 페이지 자체가 부모다.
 */
function findScrollParent(el: HTMLElement): Element | null {
  let node = el.parentElement
  while (node) {
    const style = getComputedStyle(node)
    const canScrollY = /(auto|scroll|overlay)/.test(style.overflowY)
    if (canScrollY && node.scrollHeight > node.clientHeight + 1) return node
    node = node.parentElement
  }
  const doc = document.scrollingElement
  if (doc && doc.scrollHeight > doc.clientHeight + 1) return doc
  return null
}

export function useDragScroll<T extends HTMLElement>() {
  const ref = useRef<T | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return

    let startY = 0
    let startScroll = 0
    let pointerId: number | null = null
    let didDrag = false
    // 스크롤 체이닝용 — pointerdown 시점의 부모와 그 스크롤 위치를 잡아 둔다.
    let parentEl: Element | null = null
    let parentStart = 0

    const onDown = (e: PointerEvent) => {
      // 마우스는 좌클릭만. 터치·펜은 그대로.
      if (e.pointerType === 'mouse' && e.button !== 0) return
      // 스스로 드래그를 쓰는 자식(캔들 차트) 안에서 시작했으면 손대지 않는다.
      if (e.target instanceof Element && e.target.closest('[data-no-drag-scroll]')) return
      pointerId = e.pointerId
      startY = e.clientY
      startScroll = el.scrollTop
      didDrag = false
      parentEl = findScrollParent(el)
      parentStart = parentEl ? parentEl.scrollTop : 0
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
        const desired = startScroll - dy
        const max = el.scrollHeight - el.clientHeight
        const clamped = Math.min(Math.max(desired, 0), max)
        el.scrollTop = clamped

        // 끝을 넘어선 만큼(위로는 음수, 아래로는 양수)을 부모에게 넘긴다.
        // parentStart 기준의 절대 대입이라 드래그를 되돌리면 부모도 되돌아온다.
        const overflowPx = desired - clamped
        if (parentEl && overflowPx !== 0) {
          parentEl.scrollTop = parentStart + overflowPx
        }
        e.preventDefault()
      }
    }
    const finish = (e: PointerEvent) => {
      if (pointerId !== e.pointerId) return
      pointerId = null
      parentEl = null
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
