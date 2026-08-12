import type { SupabaseClient } from '@supabase/supabase-js'
import type { WatchlistItem } from '../lib/types'
import { usePolled, type PolledState } from './usePolled'

/**
 * 관심종목 — **60초 폴링만**(§3.4). Realtime 구독 금지 — DELETE 이벤트가 RLS를 우회한다
 * (관심종목은 계획 재생성 시 데몬이 실제로 행을 지운다).
 *
 * `dry_run` 파티션. 정렬은 `added_at desc` — 방금 편입된 종목이 위.
 *
 * `gate_status`·`gate_reason`·`gate_checked_at`은 단계 4까지 대부분 null이다(§0001_init.sql:83).
 * 카드가 `null`을 자연스럽게 다뤄야 한다.
 */
export function useWatchlist(client: SupabaseClient, dryRun: boolean): PolledState<WatchlistItem[]> {
  return usePolled<WatchlistItem[]>(
    client,
    60_000,
    (c) =>
      c
        .from('watchlist')
        .select('*')
        .eq('dry_run', dryRun)
        .order('added_at', { ascending: false }),
    [dryRun],
  )
}
