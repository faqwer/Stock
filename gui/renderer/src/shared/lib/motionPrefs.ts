/**
 * 화면 모션 취향(후보 AT · AT-1). localStorage 만 쓴다 — 모든 접근 try/catch, 손상값은 초기값.
 * 두 트리(frontend/src/lib · gui/renderer/src/shared/lib)가 PREFIX 한 줄만 다른 복제본이다(G-AT1 ⓒ).
 *
 * - 애니메이션 스킵(인트로 생략): 저장값('1'/'0')이 있으면 그것이 이긴다. 없으면 초기값을
 *   OS prefers-reduced-motion 에서 파생한다(reduce → 스킵). 옵션이 유일한 판정 기준이다.
 * - 차트 그리기: '1' 만 켬. 기본 꺼짐.
 */
const PREFIX = 'investment-report'
const KEY_SKIP = `${PREFIX}:anim-skip`
const KEY_CHART = `${PREFIX}:chart-draw`

/** OS 의 '동작 줄이기'. matchMedia 를 모르면 true — 모르면 움직이지 않는다. */
export function prefersReducedMotion(): boolean {
  try {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return true
  }
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? '1' : '0')
  } catch {
    // 저장 불가(프라이빗 모드 등) — 세션 내 표시 상태로만 동작
  }
}

/** 인트로를 생략할지. 저장값 > OS 설정 파생 초기값. */
export function getAnimSkip(): boolean {
  const v = read(KEY_SKIP)
  if (v === '1') return true
  if (v === '0') return false
  return prefersReducedMotion()
}

export function setAnimSkip(on: boolean): void {
  write(KEY_SKIP, on)
}

/** 차트 그리기 애니메이션. '1' 만 켬(부재·손상 = 꺼짐). */
export function getChartDraw(): boolean {
  return read(KEY_CHART) === '1'
}

export function setChartDraw(on: boolean): void {
  write(KEY_CHART, on)
}
