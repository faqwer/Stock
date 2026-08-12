import type { SupabaseClient } from '@supabase/supabase-js'
import type { DailyRisk } from '../lib/types'
import { usePolled, type PolledState } from './usePolled'

/**
 * 일일 리스크 — 60초 폴링(§3.4).
 *
 * ★ `dry_run`이 PK의 일부다(0001_init.sql:124). **필터를 빠뜨리면 드라이런 행과 실거래 행이
 *   섞여 어느 쪽 숫자인지 알 수 없게 된다** — 로컬에서 `positionsPath()`가 파일을 가르는
 *   것과 같은 이유다.
 *
 * 국면과 같은 이유로 오늘 행이 아니라 가장 최근 1건을 읽고, 화면이 `trade_date`를 함께 보인다.
 */
export function useDailyRisk(client: SupabaseClient, dryRun: boolean): PolledState<DailyRisk> {
  return usePolled<DailyRisk>(
    client,
    60_000,
    (c) =>
      c
        .from('daily_risk')
        .select('*')
        .eq('dry_run', dryRun)
        .order('trade_date', { ascending: false })
        .limit(1)
        .maybeSingle(),
    [dryRun],
  )
}
