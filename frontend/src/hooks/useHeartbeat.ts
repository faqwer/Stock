import { useEffect } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { DaemonHeartbeat } from '../lib/types'
import { usePolled, type PolledState } from './usePolled'

/**
 * 데몬 하트비트 — **30초 폴링 + Realtime 구독 시도**(§3.4).
 *
 * `daemon_heartbeat`는 데몬이 **upsert만** 하는 테이블이라 publication에 남아 있다(§5).
 * DELETE가 나지 않으므로 RLS를 우회하는 유출 경로가 없다.
 *
 * **Realtime은 보조다.** 이벤트를 받으면 payload를 쓰지 않고 `refresh()`로 다시 읽는다 —
 * 한 왕복이 더 들지만 RLS를 통과한 select 결과만 화면에 올라가고, 구독이 실패해도
 * 폴링이 그대로 돌아 데이터가 끊기지 않는다.
 */
export function useHeartbeat(client: SupabaseClient): PolledState<DaemonHeartbeat> {
  const state = usePolled<DaemonHeartbeat>(client, 30_000, (c) =>
    c.from('daemon_heartbeat').select('*').eq('id', 1).maybeSingle(),
  )

  const { refresh } = state
  useEffect(() => {
    const channel = client
      .channel('daemon_heartbeat_watch')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'daemon_heartbeat' }, () => refresh())
      .subscribe()

    return () => {
      void client.removeChannel(channel)
    }
  }, [client, refresh])

  return state
}
