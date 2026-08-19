import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchFills, type FillsSnapshot } from '../lib/fillsQuery'
import { usePolled, type PolledState } from './usePolled'

/**
 * 체결 이력 — **5분 폴링**(§1.7).
 *
 * 실현손익은 "지금 이 순간" 값이 결정적이지 않아 5분 지연을 허용한다.
 * `visibilitychange` 로 앱을 열면 최신 값이 된다(usePolled 내장).
 *
 * 조회·조인·`dry_run` 필터는 `lib/fillsQuery.ts` 가 소유한다(테스트 대상).
 * 여기서는 폴링·파티션 전환·에러 정책만 `usePolled` 에서 상속한다.
 */
export function useFills(client: SupabaseClient, dryRun: boolean): PolledState<FillsSnapshot> {
  return usePolled<FillsSnapshot>(client, 300_000, (c) => fetchFills(c, dryRun), [dryRun])
}
