/**
 * useDailyRisk — `daily-risk:read` 폴링 (§4.1).
 *
 * **60초.** 장중에 실현손익·진입횟수가 바뀌므로 운용 원칙(5분)보다 짧다.
 *
 * `dryRun` 이 바뀌면 즉시 다시 읽는다 — 모드가 바뀌었는데 이전 파티션의 숫자가 남아 있으면
 * 화면이 다른 계정의 손익을 말하는 셈이 된다.
 *
 * 실패해도 마지막 성공 값을 유지한다(네트워크가 잠깐 끊겼다고 카드가 비면 사용자는 정산이
 * 사라진 것으로 읽는다).
 */

import { useCallback, useEffect, useState } from 'react'
import type { DailyRiskRow } from '../types/daemon'

const INTERVAL_MS = 60_000

export interface DailyRiskHookState {
  row: DailyRiskRow | null
  loading: boolean
  error: string | null
}

export function useDailyRisk(dryRun: boolean): DailyRiskHookState {
  const [state, setState] = useState<DailyRiskHookState>({ row: null, loading: true, error: null })

  const read = useCallback(async () => {
    const api = window.dailyRisk
    if (!api) {
      setState({ row: null, loading: false, error: null })
      return
    }
    try {
      const res = await api.read(dryRun)
      if (res.error) {
        setState((prev) => ({ ...prev, loading: false, error: res.error }))
        return
      }
      setState({ row: res.row, loading: false, error: null })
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
