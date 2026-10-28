/**
 * 차트 그리기(후보 AT · AT-4) — clipPath 폭을 rAF 로 0→전체 올린다(좌→우 reveal).
 * React 상태·재렌더 없음(속성 직접 갱신). `stroke-dashoffset` 은 non-scaling-stroke 와 충돌해 쓰지 않는다.
 * 두 트리(frontend/src/lib · gui/renderer/src/shared/lib)가 바이트 동일한 복제본이다(G-AT4).
 *
 * 재생 조건: `key` 가 바뀌고 `ready` 일 때만(폴링으로 데이터가 갱신돼도 key 는 같아 재생 0).
 * 항상 재생한다(사용자 판정 2026-10-26 · 효과 메뉴 제거 — 옵션·OS reduce 로 끄지 않는다).
 * 화면이 들어오는 중이면 다 들어온 뒤에 시작한다(2026-10-28 사용자 판정) — 탭 전환 진입(TabShell 의 `data-entering`)·
 * 앱 첫 진입(배경 효과의 `<html data-ambient-phase>` hold/enter). 그동안은 가려 둔다(폭 0).
 */
import { useId, useLayoutEffect, useRef } from 'react'

export const REVEAL_MS = 3000
/** 클립 사각형 여백(viewBox 단위) — 가장자리 선·마커 반쪽이 잘리지 않게 */
export const REVEAL_PAD = 8
/** 진입 대기 상한 — 표식이 안 지워져도(animationend 유실 등) 차트가 끝내 안 그려지는 일이 없게 */
export const ENTRY_WAIT_MAX_MS = 3000

/** 화면이 들어오는 중인가 — 탭 진입 표식(가장 가까운 조상) 또는 앱 첫 진입 단계(엑셀은 셸 진입이 없어 제외). */
function entering(el: Element): boolean {
  const root = document.documentElement
  if (el.closest('[data-entering]') != null) return true
  return /^(hold|enter)$/.test(root.getAttribute('data-ambient-phase') ?? '') && root.getAttribute('data-theme') !== 'excel'
}

/** 재생 기억 — "마지막으로 그린 key". 호출부가 넘기면 그 객체가, 없으면 훅 안 ref 가 소유한다. */
export interface RevealMemory {
  current: string | null
}

/**
 * `memory` 는 **탭 전환에는 언마운트되는 부모**(상세 패널)의 ref 를 넘긴다 — 조회 실패·빈 응답 뒤에는 차트가
 * 다시 마운트되므로 차트 안 ref 로는 기억이 리셋된다. 기간(D/W/M) 전환은 호출부가 key 에 주기를 넣어 매번 재생한다
 * (2026-10-27 사용자 판정 · 옛 "기간 전환은 재생 없음" 을 뒤집었다).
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
    let t0 = 0
    let raf = 0
    let started = false
    let mo: MutationObserver | null = null
    let wait = 0
    const start = () => {
      if (started) return
      started = true
      mo?.disconnect()
      window.clearTimeout(wait)
      t0 = performance.now()
      raf = requestAnimationFrame(step)
    }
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
    if (entering(rect)) {
      // 표식이 지워지는 순간(탭 진입 끝 · 배경 효과 loop)을 본다 — 폴링 없음
      mo = new MutationObserver(() => {
        if (!entering(rect)) start()
      })
      const host = rect.closest('[data-entering]')
      if (host) mo.observe(host, { attributes: true, attributeFilter: ['data-entering'] })
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ambient-phase'] })
      wait = window.setTimeout(start, ENTRY_WAIT_MAX_MS)
    } else {
      start()
    }
    return () => {
      mo?.disconnect()
      window.clearTimeout(wait)
      cancelAnimationFrame(raf)
      revealingRef.current = false
      rect.setAttribute('width', String(fullW))
    }
  }, [key, ready, fullW])

  return { rectRef, revealingRef, clipId }
}
