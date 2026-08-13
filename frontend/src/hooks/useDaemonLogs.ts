import { useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { DaemonLog } from '../lib/types'

/** §8.1 확정 — warn·error 최근 200건. info는 노이즈라 아예 읽지 않는다. */
export const LOG_LIMIT = 200

export interface DaemonLogsState {
  data: DaemonLog[] | null
  error: string | null
  /** 첫 조회 중 — 보여줄 것이 아직 없다. */
  loading: boolean
  /** 재조회 중 — 이전 목록은 그대로 두고 버튼만 상태를 바꾼다. */
  refreshing: boolean
  /**
   * **마지막 성공 조회 시각**(ISO). 실패하면 갱신하지 않는다 — 화면에 남아 있는 목록이
   * 실제로 언제 것인지를 말해야 하고, 캡처를 받아 보는 쪽에는 그게 첫 번째 단서다.
   */
  fetchedAt: string | null
  refresh: () => void
}

/**
 * 데몬 경보 로그 — **진입 시 1회 조회 + 수동 새로고침**(§5·§8.1).
 *
 * **폴링도 Realtime도 아니다.** 다른 화면 조각과 유일하게 다른 갱신 규약이라 `usePolled`를
 * 쓰지 않는다. 로그는 200행 × JSON detail이라 한 번 읽는 무게가 다른 조회와 다르고, 이 화면의
 * 목적은 "지금 값을 계속 지켜보는 것"이 아니라 **문제가 생겼을 때 캡처해 보내는 것**이다
 * (§8.3 원격 지원). 화면을 열어둔 채 대역폭을 계속 쓰면 목적 대비 손해다.
 *
 * **조회 실패 시 이전 목록을 유지한다** — `usePolled`와 같은 정책. 새로고침 한 번이 실패했다고
 * 방금까지 읽던 로그가 사라지면, 사용자는 캡처하려던 화면을 잃는다.
 */
export function useDaemonLogs(client: SupabaseClient): DaemonLogsState {
  const [data, setData] = useState<DaemonLog[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)
  const [fetchedAt, setFetchedAt] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let alive = true
    setBusy(true)

    void (async () => {
      try {
        const res = await client
          .from('daemon_logs')
          .select('*')
          .in('level', ['warn', 'error'])
          .order('at', { ascending: false })
          // 같은 드레인 배치에서 올라간 행은 at이 밀리초까지 같을 수 있다. id를 2차 키로 두어야
          // 새로고침할 때마다 순서가 흔들리지 않는다.
          .order('id', { ascending: false })
          .limit(LOG_LIMIT)
        if (!alive) return
        if (res.error) {
          setError(res.error.message)
        } else {
          setData(res.data ?? [])
          setError(null)
          setFetchedAt(new Date().toISOString())
        }
      } catch (e) {
        if (alive) setError(String(e))
      } finally {
        if (alive) setBusy(false)
      }
    })()

    return () => {
      alive = false
    }
  }, [client, tick])

  const refresh = useCallback(() => setTick((t) => t + 1), [])

  return {
    data,
    error,
    loading: busy && data == null,
    refreshing: busy && data != null,
    fetchedAt,
    refresh,
  }
}
