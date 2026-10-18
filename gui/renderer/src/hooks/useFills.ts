/**
 * useFills — `fills:read` 폴링 (§4.3).
 *
 * **5분.** 실현손익은 "지금 이 순간" 값이 결정적이지 않아 5분 지연을 허용한다
 * (웹과 같은 주기 · 두 화면이 다른 시점을 보면 숫자 대조가 안 된다).
 *
 * 조회·조인·`dry_run` 필터는 main 의 `fills.ts` 가 소유한다. 여기서는 폴링과 에러 정책만
 * 맡는다 — 실패해도 마지막 성공 값을 유지한다.
 */

import { useCallback, useEffect, useState } from 'react'
import type { FillRow } from '../types/daemon'

const INTERVAL_MS = 300_000

export interface FillsHookState {
  fills: FillRow[] | null
  limitReached: boolean
  ordersJoinFailed: boolean
  /** 로컬 settings `commission_pct` 원값(후보 CK · 표시 전용) — 판정은 `tradeCosts.ts::readCommissionPct`. */
  commissionPct: unknown
  loading: boolean
  error: string | null
}

export function useFills(dryRun: boolean): FillsHookState {
  const [state, setState] = useState<FillsHookState>({
    fills: null,
    limitReached: false,
    ordersJoinFailed: false,
    commissionPct: null,
    loading: true,
    error: null,
  })

  const read = useCallback(async () => {
    const api = window.fills
    if (!api) {
      setState({ fills: null, limitReached: false, ordersJoinFailed: false, commissionPct: null, loading: false, error: null })
      return
    }
    try {
      const res = await api.read(dryRun)
      if (res.error) {
        setState((prev) => ({ ...prev, loading: false, error: res.error }))
        return
      }
      setState({
        fills: res.fills ?? [],
        limitReached: res.limitReached,
        ordersJoinFailed: res.ordersJoinFailed,
        commissionPct: res.commissionPct,
        loading: false,
        error: null,
      })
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
