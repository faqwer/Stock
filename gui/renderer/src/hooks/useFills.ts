/**
 * useFills — `fills:read` 폴링 (§4.3).
 *
 * **5분.** 실현손익은 "지금 이 순간" 값이 결정적이지 않아 5분 지연을 허용한다
 * (웹과 같은 주기 · 두 화면이 다른 시점을 보면 숫자 대조가 안 된다).
 *
 * 조회·조인·`dry_run` 필터는 main 의 `fills.ts` 가 소유한다. 여기서는 폴링과 에러 정책만
 * 맡는다 — 실패해도 마지막 성공 값을 유지한다.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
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

const INITIAL: FillsHookState = {
  fills: null,
  limitReached: false,
  ordersJoinFailed: false,
  commissionPct: null,
  loading: true,
  error: null,
}

export function useFills(dryRun: boolean): FillsHookState {
  const [state, setState] = useState<FillsHookState>(INITIAL)
  // ★ 파티션 가드(AT-5 리뷰 차단 · `useBoard` 와 같은 규약) — ① 순번: 늦게 온 옛 파티션 응답이 새 값을 덮지 않게
  //   ② 렌더 시점: `dryRun` 이 바뀐 바로 그 렌더에 옛 파티션 체결을 내보내지 않게(체결 표 변화 짚기 기준선 오염 방지).
  const seq = useRef(0)
  const [loadedFor, setLoadedFor] = useState(dryRun)

  const read = useCallback(async () => {
    const mine = ++seq.current
    const api = window.fills
    if (!api) {
      setState({ fills: null, limitReached: false, ordersJoinFailed: false, commissionPct: null, loading: false, error: null })
      return
    }
    try {
      const res = await api.read(dryRun)
      if (mine !== seq.current) return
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
      if (mine !== seq.current) return
      setState((prev) => ({ ...prev, loading: false, error: e instanceof Error ? e.message : String(e) }))
    }
  }, [dryRun])

  useEffect(() => {
    seq.current += 1
    setState(INITIAL)
    setLoadedFor(dryRun)
    void read()
    const id = window.setInterval(() => void read(), INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [read, dryRun])

  return loadedFor === dryRun ? state : INITIAL
}
