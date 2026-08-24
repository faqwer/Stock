import type { SupabaseClient } from '@supabase/supabase-js'
import type { Signal } from '../lib/types'
import { usePolled, type PolledState } from './usePolled'

/** 화면에 올리는 최대 신호 수. 이력은 계속 쌓이지만 카드가 답하는 질문은 최근 추세다. */
export const SIGNAL_LIMIT = 100

/**
 * 포착 신호 이력 — **5분 폴링**(T-3 S3).
 *
 * **60초가 아닌 이유.** 이 테이블은 하루 두 번만 바뀐다 — 장중에 포착가가 확정될 때
 * insert, 장후 정산의 채점 때 update. 60초로 돌리면 하루 1,440회 조회해 거의 항상
 * 같은 값을 받는다(`useFills`·`useOperatingRules` 와 같은 판단).
 *
 * ★ `dry_run` 이 PK 의 일부다 — **필터를 빠뜨리면 드라이런 신호와 실거래 신호가 섞여**
 *   "사지 않은 후보의 성과" 가 거짓이 된다.
 *
 * **구독하지 않는다** — `signals` 는 Realtime publication 3종에 없다.
 */
export function useSignals(client: SupabaseClient, dryRun: boolean): PolledState<Signal[]> {
  return usePolled<Signal[]>(
    client,
    300_000,
    (c) =>
      c
        .from('signals')
        .select('*')
        .eq('dry_run', dryRun)
        .order('capture_date', { ascending: false })
        .limit(SIGNAL_LIMIT),
    [dryRun],
  )
}
