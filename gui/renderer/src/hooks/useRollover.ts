import { useCallback, useRef, useState } from 'react'

import type { IpcError } from './useDaemon'

/**
 * 익일 라인 재배치 실행 훅 (§6.4 · 단계 2.5 S5).
 *
 * **폴링하지 않는다.** 장전 브리핑과 달리 이 작업은 자동 트리거도, 외부에서 시작되는 경로도
 * 없다 — 상태를 물어볼 상대가 없다. 사용자가 누른 결과만 들고 있으면 된다.
 *
 * **`dryRun`을 이 훅이 정하지 않는다.** 호출부가 넘긴다. 기본값을 여기 두면 화면과 훅 두
 * 곳에 짝 맞추기 규칙이 생기고, 한쪽만 고쳐지는 순간 드라이런 테스트가 실보유 포지션의
 * 손절선을 재배치한다(워크플로우 C).
 */

/** `gui/main/rollover.ts`의 응답 계약. 스키마의 단일 출처는 그쪽이고 여기는 반영이다. */
export interface RolloverResponse {
  ok: boolean
  result: 'done' | 'failed' | 'busy' | 'blocked'
  at?: string
  dryRun?: boolean
  preview?: boolean
  reason?: string
  exitCode?: number | null
  output?: string[]
}

export interface UseRollover {
  busy: boolean
  actionError: string | null
  last: RolloverResponse | null
  run(opts: { dryRun: boolean; preview: boolean }): Promise<void>
}

function isIpcError(v: unknown): v is IpcError {
  return typeof v === 'object' && v !== null && 'error' in v
}

export function useRollover(): UseRollover {
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [last, setLast] = useState<RolloverResponse | null>(null)
  const busyRef = useRef(false)

  const run = useCallback(async (opts: { dryRun: boolean; preview: boolean }) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setActionError(null)
    try {
      const res = await window.rollover.run(opts)
      if (isIpcError(res)) {
        setActionError(res.error)
        return
      }
      setLast(res)
      if (!res.ok) {
        // busy·blocked는 결과 블록에 실을 내용이 없다 — 사유는 여기서만 보여줄 수 있다.
        setActionError(
          res.reason ??
            (res.result === 'busy'
              ? '이미 실행 중입니다.'
              : '재배치가 실패했습니다. 아래 출력을 확인하세요.'),
        )
      }
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }, [])

  return { busy, actionError, last, run }
}
