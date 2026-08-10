import { useCallback, useEffect, useRef, useState } from 'react'

import type { IpcError } from './useDaemon'

/**
 * 장전 브리핑 훅 — `gui/main/premarket.ts`(세션 4)의 렌더러 쪽 호출부.
 *
 * 그 IPC는 지금까지 **호출부가 없어 죽어 있었다.** 이 훅과 `DaemonControl`의 버튼이 그 유일한
 * 실행 경로다(08:30 자동 트리거는 여전히 기본 비활성 — `premarket.ts`의 `AUTO_TRIGGER_ENABLED`).
 *
 * **버튼은 계획 생성까지만 한다.** 데몬 기동은 별도 버튼이고, 그 경계가 인간 관문이다.
 *
 * 폴링 주기는 데몬(5초)보다 길게 잡는다 — 계획 파일 존재 여부는 초 단위로 바뀌는 값이 아니다.
 * 파이프라인이 도는 동안에는 KIS 초당 1건 제한 탓에 수 분이 걸리므로 실행 중에도 이 주기로 충분하다.
 */

export type PremarketResult = 'done' | 'failed' | 'busy' | 'blocked'

export interface PremarketResponse {
  ok: boolean
  result: PremarketResult
  at?: string
  stage?: string
  regime?: string
  candidateCount?: number
  /** 게이트에 걸려 빠진 종목 수. 후보 0건이 정상인지 아닌지를 화면에서 가르는 근거다. */
  skippedCount?: number
  totalBudgetKRW?: number
  exitCode?: number | null
  stderrTail?: string[]
  reason?: string
}

export interface PremarketStatus {
  running: boolean
  lastRunAt: string | null
  lastResult: PremarketResponse | null
  todayPlanExists: boolean
  /** 거래일인데 오늘 계획이 없다 — 트리거 시각(08:30)이 지난 뒤에만 참이다. */
  staleToday: boolean
}

const POLL_MS = 15000

function isIpcError(res: unknown): res is IpcError {
  return typeof res === 'object' && res !== null && 'error' in res
}

export interface UsePremarket {
  status: PremarketStatus | null
  busy: boolean
  actionError: string | null
  run: () => Promise<void>
}

export function usePremarket(): UsePremarket {
  const [status, setStatus] = useState<PremarketStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const busyRef = useRef(false)

  const refresh = useCallback(async () => {
    try {
      const res = await window.premarket.status()
      if (isIpcError(res)) {
        setActionError(`장전 브리핑 상태 조회 실패: ${res.error}`)
        return
      }
      setStatus(res)
    } catch (e) {
      setActionError(`장전 브리핑 상태 조회 실패: ${e instanceof Error ? e.message : String(e)}`)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const tick = async () => {
      // 실행 중에는 건너뛰지 않는다 — running 표시를 갱신해야 한다. busy는 클릭 왕복 중일 때만이다.
      if (cancelled) return
      await refresh()
    }
    void tick()
    const id = window.setInterval(tick, POLL_MS)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [refresh])

  const run = useCallback(async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setActionError(null)
    try {
      const res = await window.premarket.run()
      if (isIpcError(res)) {
        setActionError(res.error)
      } else if (!res.ok) {
        // busy·blocked는 main이 lastResult에 남기지 않는다 — 여기서만 보여줄 수 있다.
        setActionError(
          res.reason ??
            (res.result === 'busy'
              ? '이미 실행 중입니다.'
              : res.result === 'blocked'
                ? '데몬 가동 중에는 실행할 수 없습니다.'
                : '장전 브리핑이 실패했습니다. 아래 실패 원인을 확인하세요.'),
        )
      }
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e))
    } finally {
      busyRef.current = false
      setBusy(false)
      await refresh()
    }
  }, [refresh])

  return { status, busy, actionError, run }
}
