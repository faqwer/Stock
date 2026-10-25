/**
 * 차트 그리기(후보 AT · AT-4) — clipPath 폭을 rAF 로 0→전체 올린다(좌→우 reveal).
 * React 상태·재렌더 없음(속성 직접 갱신). `stroke-dashoffset` 은 non-scaling-stroke 와 충돌해 쓰지 않는다.
 * 두 트리(frontend/src/lib · gui/renderer/src/shared/lib)가 바이트 동일한 복제본이다(G-AT4).
 *
 * 재생 조건: `key` 가 바뀌고 `ready` 일 때만(폴링으로 데이터가 갱신돼도 key 는 같아 재생 0).
 * 옵션 꺼짐·OS reduce 면 호출부가 clip 래퍼를 만들지 않아 rectRef 가 null → 아무것도 하지 않는다.
 */
import { useId, useLayoutEffect, useRef } from 'react'
import { getChartDraw, prefersReducedMotion } from './motionPrefs'

export const REVEAL_MS = 3000
/** 클립 사각형 여백(viewBox 단위) — 가장자리 선·마커 반쪽이 잘리지 않게 */
export const REVEAL_PAD = 8

/** 옵션이 켜져 있고 OS reduce 가 아닐 때만 clip 래퍼를 만든다(꺼짐 = 기존 DOM 과 동일). */
export function chartDrawEnabled(): boolean {
  return getChartDraw() && !prefersReducedMotion()
}

/** 재생 기억 — "마지막으로 그린 key". 호출부가 넘기면 그 객체가, 없으면 훅 안 ref 가 소유한다. */
export interface RevealMemory {
  current: string | null
}

/**
 * `memory` 는 **기간 전환에는 살아 있고 탭 전환에는 언마운트되는 부모**(상세 패널)의 ref 를 넘긴다 —
 * 기간 전환은 `useCandles` loading 으로 차트를 재마운트시키므로 차트 안 ref 로는 기억이 리셋된다.
 * 탭을 나갔다 오면 부모가 언마운트돼 기억도 사라진다(= 다시 그린다 · 사용자 판정 2026-10-19).
 * 생략하면 마운트마다 그린다(곡선).
 */
export function useChartReveal(key: string, ready: boolean, vbW: number, memory?: RevealMemory) {
  const rectRef = useRef<SVGRectElement>(null)
  const revealingRef = useRef(false)
  const localMemory = useRef<string | null>(null)
  const mem = memory ?? localMemory
  const clipId = `reveal-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const fullW = vbW + REVEAL_PAD * 2

  useLayoutEffect(() => {
    const rect = rectRef.current
    if (!ready || !rect || mem.current === key) return
    revealingRef.current = true
    rect.setAttribute('width', '0') // 첫 페인트 전에 가린다(전체가 번쩍였다 사라지는 것 방지)
    const t0 = performance.now()
    let raf = 0
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / REVEAL_MS)
      rect.setAttribute('width', String(fullW * (1 - (1 - p) * (1 - p) * (1 - p))))
      if (p < 1) {
        raf = requestAnimationFrame(step)
      } else {
        revealingRef.current = false
        mem.current = key
      }
    }
    raf = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(raf)
      revealingRef.current = false
      rect.setAttribute('width', String(fullW))
    }
  }, [key, ready, fullW])

  return { rectRef, revealingRef, clipId }
}
