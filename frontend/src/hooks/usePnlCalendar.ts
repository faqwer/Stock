import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchPnlCalendar, type PnlCalendarSnapshot } from '../lib/pnlCalendarQuery'
import { usePolled, type PolledState } from './usePolled'

/**
 * 손익 달력 폴링 — **300초**(`useFills` 와 같다 · 실현손익은 지금 이 순간 값이 결정적이지 않다).
 *
 * 이 훅은 **탭 컴포넌트 안에서만** 부른다 — TabShell 이 활성 탭만 렌더하므로 탭을 볼 때만 조회한다
 * (`Main.tsx` 의 "폴러는 탭과 무관하게 전부 돈다" 관례의 예외 · 이 데이터는 헤더·배너가 쓰지 않는다).
 * Realtime 구독을 걸지 않는다. 연도가 바뀌면 파티션이 바뀐 것이라 usePolled 가 이전 값을 버리고 즉시 재조회한다.
 */
export const CAL_POLL_MS = 300_000

export function usePnlCalendar(client: SupabaseClient, year: number): PolledState<PnlCalendarSnapshot> {
  return usePolled<PnlCalendarSnapshot>(client, CAL_POLL_MS, (c) => fetchPnlCalendar(c, year), [year])
}
