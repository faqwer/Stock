import { useCallback, useEffect, useRef, useState } from 'react'

import type { IpcError } from './useDaemon'

/**
 * 익일 라인 재배치 훅 (§6.4 · 단계 2.5 S5).
 *
 * **`dryRun`을 이 훅이 정하지 않는다.** 호출부가 넘긴다. 기본값을 여기 두면 화면과 훅 두
 * 곳에 짝 맞추기 규칙이 생기고, 한쪽만 고쳐지는 순간 드라이런 테스트가 실보유 포지션의
 * 손절선을 재배치한다(워크플로우 C). main도 같은 판정을 한 번 더 한다 — 렌더러의 비활성만
 * 믿으면 그 조건이 회귀할 때 실거래 재배치가 그대로 통과한다.
 *
 * 상태는 **실행 전후로만** 다시 읽는다. 폴링하지 않는 이유는 자동 트리거가 없어서다 —
 * 포지션 수와 "오늘 이미 돌았는지"는 사용자가 버튼을 누를 때 말고는 바뀌지 않는다.
 */

/** `gui/main/rollover.ts`의 응답 계약. 스키마의 단일 출처는 그쪽이고 여기는 반영이다. */
export interface RolloverResponse {
  ok: boolean
  /** `alert` = 저장은 됐고 손절 감시 경보가 있다(익일 청산 예약 또는 잔여 무감시 · 실패가 아니다). */
  result: 'done' | 'alert' | 'failed' | 'busy' | 'blocked'
  at?: string
  dryRun?: boolean
  preview?: boolean
  reason?: string
  exitCode?: number | null
  output?: string[]
}

export interface RolloverStatus {
  todayDryRun: boolean | null
  counts: { real: number; dryrun: number }
  rolledToday: { real: boolean; dryrun: boolean }
}

export interface UseRollover {
  status: RolloverStatus | null
  busy: boolean
  actionError: string | null
  last: RolloverResponse | null
  run(opts: { dryRun: boolean; preview: boolean; force?: boolean }): Promise<void>
}

function isIpcError(v: unknown): v is IpcError {
  return typeof v === 'object' && v !== null && 'error' in v
}

export function useRollover(): UseRollover {
  const [status, setStatus] = useState<RolloverStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [last, setLast] = useState<RolloverResponse | null>(null)
  const busyRef = useRef(false)

  const refresh = useCallback(async () => {
    try {
      const res = await window.rollover.status()
      if (!isIpcError(res)) setStatus(res)
    } catch {
      // 상태 조회 실패는 화면을 막지 않는다 — 버튼은 main이 어차피 한 번 더 검사한다.
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const run = useCallback(
    async (opts: { dryRun: boolean; preview: boolean; force?: boolean }) => {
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
        // 저장됐으면 `rolledToday`가 바뀐다 — 두 번 누르는 것을 화면이 먼저 막게 한다.
        await refresh()
      }
    },
    [refresh],
  )

  return { status, busy, actionError, last, run }
}
