import type { SupabaseClient } from '@supabase/supabase-js'
import type { Regime } from '../lib/types'
import { usePolled, type PolledState } from './usePolled'

/**
 * 시장 국면 — 60초 폴링(§3.4). 하루에 몇 번만 바뀌므로 구독하지 않는다.
 *
 * **오늘 날짜로 조회하지 않고 가장 최근 1건을 읽는다.** 장전 브리핑이 아직 안 돌았거나
 * 휴장일이면 오늘 행이 없는데, 그때 빈 화면을 보여주는 것보다 "언제 판정된 국면인가"를
 * 날짜와 함께 보여주는 편이 정확하다 — 화면이 `trade_date`를 함께 표시한다.
 *
 * 국면은 시장 사실이라 `dry_run` 축이 없다(0001_init.sql:138).
 */
export function useRegime(client: SupabaseClient): PolledState<Regime> {
  return usePolled<Regime>(client, 60_000, (c) =>
    c.from('regime').select('*').order('trade_date', { ascending: false }).limit(1).maybeSingle(),
  )
}
