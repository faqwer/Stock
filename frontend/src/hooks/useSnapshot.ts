import { useEffect, useState } from 'react'

import type { Snapshot } from '../types/snapshot'

export type SnapshotState =
  | { status: 'loading' }
  | { status: 'ready'; data: Snapshot; loadedAt: Date }
  | { status: 'error'; message: string }

const POLL_INTERVAL_MS = 30_000

/**
 * frontend/public/state/snapshot.json 을 로드하고 주기적으로 재조회한다.
 * 스냅샷은 settle-day.mjs가 장후에 갱신하므로 장중에는 값이 정지 상태.
 */
export function useSnapshot(): SnapshotState {
  const [state, setState] = useState<SnapshotState>({ status: 'loading' })

  useEffect(() => {
    let cancelled = false

    const load = async () => {
      try {
        const url = `${import.meta.env.BASE_URL}state/snapshot.json?t=${Date.now()}`
        const res = await fetch(url, { cache: 'no-store' })
        if (!res.ok) throw new Error(`snapshot 로드 실패 (${res.status})`)
        const data: Snapshot = await res.json()
        if (!cancelled) setState({ status: 'ready', data, loadedAt: new Date() })
      } catch (e) {
        if (!cancelled) {
          setState({ status: 'error', message: e instanceof Error ? e.message : String(e) })
        }
      }
    }

    load()
    const id = window.setInterval(load, POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [])

  return state
}
