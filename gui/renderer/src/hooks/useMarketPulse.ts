/**
 * useMarketPulse — GUI IPC 훅 (후보 X · 스펙 §3.7).
 *
 * `window.marketPulse.read()` 로 `state/market-pulse.json` 을 읽는다.
 * 60초 폴링 — 로컬 파일 읽기라 부담이 없고 웹과 주기를 통일한다(스펙 §3.7).
 *
 * 파일 없음 / 파싱 실패 → `data: null`. 카드만 빈다.
 */

import { useEffect, useState } from 'react'
import type { MarketPulseFile } from '../types/daemon'

const INTERVAL_MS = 60_000

export interface MarketPulseHookState {
  data: MarketPulseFile | null
  loading: boolean
  error: string | null
}

export function useMarketPulse(): MarketPulseHookState {
  const [state, setState] = useState<MarketPulseHookState>({
    data: null,
    loading: true,
    error: null,
  })

  useEffect(() => {
    let cancelled = false

    const read = async () => {
      const api = window.marketPulse
      if (!api) {
        if (!cancelled) setState({ data: null, loading: false, error: null })
        return
      }
      try {
        const result = await api.read()
        if (!cancelled) setState({ data: result, loading: false, error: null })
      } catch (e) {
        if (!cancelled) {
          const msg = e instanceof Error ? e.message : String(e)
          setState((prev) => ({ ...prev, loading: false, error: msg }))
        }
      }
    }

    void read()
    const id = window.setInterval(() => void read(), INTERVAL_MS)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [])

  return state
}
