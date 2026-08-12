import type { SupabaseClient } from '@supabase/supabase-js'
import type { Position } from '../lib/types'
import { usePolled, type PolledState } from './usePolled'

/**
 * 보유 포지션 — **60초 폴링만**(§3.4). Realtime 구독 금지 — DELETE 이벤트가 RLS를 우회한다.
 *
 * `dry_run`이 PK의 일부(0001_init.sql:64)라 파티션을 넘겨야 한다. 필터를 빠뜨리면 두 뷰의
 * 행이 섞여 어느 쪽 포지션인지 알 수 없다.
 *
 * 정렬은 `updated_at desc` — 방금 상태가 변한 종목이 위로 온다. 진입일이 없는 이월 포지션도
 * 있으므로 그것으로 정렬하면 안정적이지 않다.
 */
export function usePositions(client: SupabaseClient, dryRun: boolean): PolledState<Position[]> {
  return usePolled<Position[]>(
    client,
    60_000,
    (c) =>
      c
        .from('positions')
        .select('*')
        .eq('dry_run', dryRun)
        .order('updated_at', { ascending: false }),
    [dryRun],
  )
}
