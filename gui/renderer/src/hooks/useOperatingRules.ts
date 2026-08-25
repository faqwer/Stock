/**
 * useOperatingRules — `operating-rules:read` IPC 폴링 (GUI↔웹 동등화 §3).
 *
 * **5분 폴링.** 웹과 같은 주기다 — 전략·매핑은 데몬 기동 시점에만 바뀌므로 더 자주 물어도
 * 같은 값이 온다. Supabase 왕복이라 `useMarketPulse`(로컬 파일 60초)보다 길게 잡는다.
 *
 * 실패해도 마지막 성공 값을 유지한다 — 네트워크가 잠깐 끊겼다고 화면이 비면, 사용자는
 * 전략 설정이 사라진 것으로 읽는다.
 */

import { useCallback, useEffect, useState } from 'react'
import type { OperatingRulesResult } from '../types/daemon'

const INTERVAL_MS = 300_000

export interface OperatingRulesHookState {
  data: OperatingRulesResult | null
  loading: boolean
  error: string | null
}

export function useOperatingRules(): OperatingRulesHookState {
  const [state, setState] = useState<OperatingRulesHookState>({
    data: null,
    loading: true,
    error: null,
  })

  const read = useCallback(async () => {
    const api = window.operatingRules
    if (!api) {
      setState({ data: null, loading: false, error: null })
      return
    }
    try {
      const res = await api.read()
      // main 이 `{ error }` 로 실패를 알린다 — 던지지 않는다(표시용 화면이 앱을 막지 않는다).
      if (res.error) {
        setState((prev) => ({ ...prev, loading: false, error: res.error }))
        return
      }
      setState({ data: res, loading: false, error: null })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setState((prev) => ({ ...prev, loading: false, error: msg }))
    }
  }, [])

  useEffect(() => {
    void read()
    const id = window.setInterval(() => void read(), INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [read])

  return state
}
