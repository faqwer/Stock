import type { SupabaseClient } from '@supabase/supabase-js'
import type { SectorMapFile } from '../lib/types'
import { usePolled, type PolledState } from './usePolled'

/**
 * 섹터 지도 폴링 — **60초**(후보 DI W3 · `sector_map` 단일 행 · `0035`).
 *
 * 이 훅은 **탭 컴포넌트 안에서만** 부른다 — TabShell 이 활성 탭만 렌더하므로 섹터 탭을 볼 때만 조회한다
 * (`PnlCalendar` 선례). ⛔ Realtime 구독(`channel(`·`postgres_changes`) 금지 · ⛔ 쓰기 0.
 * 행 없음·테이블 없음(v35 미만)·`schema !== 1`·`stocks` 비배열 → `data: null`(화면은 "아직 없습니다" 1줄).
 */
export const SECTOR_POLL_MS = 60_000

/**
 * 테이블이 없는 설치(v35 미만)는 오류가 아니라 "아직 없음" 이다 — PGRST205·42P01 만 빈 값으로 접는다.
 * ⛔ "does not exist" 같은 넓은 문구 매칭 금지(컬럼 부재 42703 까지 삼켜 진단이 사라진다).
 */
function missingTable(err: { message: string; code?: string } | null): boolean {
  return !!err && (err.code === 'PGRST205' || err.code === '42P01')
}

export function useSectorMap(client: SupabaseClient): PolledState<SectorMapFile> {
  return usePolled<SectorMapFile>(client, SECTOR_POLL_MS, async (c) => {
    const { data, error } = await c.from('sector_map').select('doc').eq('id', 1).maybeSingle()
    if (error) return missingTable(error) ? { data: null, error: null } : { data: null, error }
    const doc = (data as { doc?: unknown } | null)?.doc as Partial<SectorMapFile> | undefined
    const ok = !!doc && typeof doc === 'object' && doc.schema === 1 && Array.isArray(doc.stocks) && typeof doc.asOfDate === 'string'
    return { data: ok ? (doc as SectorMapFile) : null, error: null }
  })
}
