/**
 * 후보 GO-2 C3 — 실전 전환의 "3초 길게 누르기" 판정(Q3 사용자 판정 2026-12-22).
 *
 * import 없는 순수 모듈이다 — 시계·타이머를 주입받아 게이트(`G-GO10`)가 2999ms/3000ms 를 값으로 잰다.
 * 컴포넌트(`ModeSwitch.tsx`)는 DOM 이벤트를 여기로 넘기기만 한다.
 *
 * 규칙: 3초를 다 채운 **타이머만** 전환을 부른다(1회). 그 전의 뗌·이탈·pointercancel·blur·언마운트·잠금은 전부 취소이고
 * 누른 시간은 0 으로 돌아간다. 키 반복(`repeat`)은 누름으로 치지 않는다. 전환이 끝나기 전에는 다시 시작하지 않는다.
 */

export const LIVE_SWITCH_HOLD_MS = 3000
/** 진행 막대 갱신 간격. 마지막 걸음은 남은 시간만큼만 잔다 — 3초를 넘겨 부르지도, 앞당기지도 않는다. */
const STEP_MS = 100

export interface HoldState {
  phase: 'idle' | 'holding' | 'firing'
  elapsedMs: number
}

export interface HoldDeps {
  now: () => number
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (handle: unknown) => void
}

export interface HoldController {
  pointerDown: (button: number) => void
  /** 누름 키(Space·Enter)면 true — 호출부는 `preventDefault` 한다(버튼의 기본 click 차단). */
  keyDown: (key: string, repeat: boolean) => boolean
  keyUp: (key: string) => boolean
  /** 뗌·이탈·pointercancel·blur·창 blur·언마운트. 전환이 시작된 뒤에는 아무것도 하지 않는다. */
  cancel: () => void
  /** 잠금·차단 상태. false 가 되는 순간 누르고 있던 것은 취소된다. */
  setEnabled: (enabled: boolean) => void
}

const isHoldKey = (key: string): boolean => key === ' ' || key === 'Enter'

export function createHold(opts: {
  deps: HoldDeps
  onFire: () => unknown
  onChange: (state: HoldState) => void
}): HoldController {
  const { deps, onFire, onChange } = opts
  let phase: HoldState['phase'] = 'idle'
  let enabled = true
  let startedAt = 0
  let timer: unknown = null

  const set = (next: HoldState['phase'], elapsedMs: number) => {
    phase = next
    onChange({ phase, elapsedMs })
  }
  const stop = () => {
    if (timer !== null) deps.clearTimer(timer)
    timer = null
  }
  const done = () => set('idle', 0)
  const step = () => {
    timer = null
    if (phase !== 'holding') return
    const elapsed = deps.now() - startedAt
    if (elapsed < LIVE_SWITCH_HOLD_MS) {
      set('holding', elapsed)
      timer = deps.setTimer(step, Math.min(STEP_MS, LIVE_SWITCH_HOLD_MS - elapsed))
      return
    }
    set('firing', LIVE_SWITCH_HOLD_MS)
    try {
      void Promise.resolve(onFire()).then(done, done)
    } catch {
      done()
    }
  }
  const press = () => {
    if (!enabled || phase !== 'idle') return
    startedAt = deps.now()
    set('holding', 0)
    timer = deps.setTimer(step, STEP_MS)
  }
  const cancel = () => {
    if (phase !== 'holding') return
    stop()
    set('idle', 0)
  }

  return {
    pointerDown: (button) => {
      if (button === 0) press()
    },
    keyDown: (key, repeat) => {
      if (!isHoldKey(key)) return false
      if (!repeat) press()
      return true
    },
    keyUp: (key) => {
      if (!isHoldKey(key)) return false
      cancel()
      return true
    },
    cancel,
    setEnabled: (next) => {
      enabled = next
      if (!next) cancel()
    },
  }
}
