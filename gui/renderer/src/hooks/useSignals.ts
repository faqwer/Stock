/**
 * useSignals — `signals:read` 폴링 (§4.2).
 *
 * **5분.** 이 테이블은 하루 두 번만 바뀐다 — 장중 포착가 확정 시 insert, 장후 정산의 채점 때
 * update. 60초로 돌리면 하루 1,440회 조회해 거의 항상 같은 값을 받는다(웹과 같은 판단).
 *
 * `dryRun` 규약은 `useDailyRisk` 와 같다.
 */

import { useCallback, useEffect, useState } from 'react'
import type { SignalRow } from '../types/daemon'

const INTERVAL_MS = 300_000

export interface SignalsHookState {
  rows: SignalRow[] | null
  loading: boolean
  error: string | null
}

export function useSignals(dryRun: boolean): SignalsHookState {
  const [state, setState] = useState<SignalsHookState>({ rows: null, loading: true, error: null })

  const read = useCallback(async () => {
    const api = window.signals
    if (!api) {
      setState({ rows: null, loading: false, error: null })
      return
    }
    try {
      const res = await api.read(dryRun)
      if (res.error) {
        setState((prev) => ({ ...prev, loading: false, error: res.error }))
        return
      }
      setState({ rows: res.rows ?? [], loading: false, error: null })
    } catch (e) {
      setState((prev) => ({ ...prev, loading: false, error: e instanceof Error ? e.message : String(e) }))
    }
  }, [dryRun])

  useEffect(() => {
    void read()
    const id = window.setInterval(() => void read(), INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [read])

  return state
}
