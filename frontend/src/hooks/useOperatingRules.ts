import type { SupabaseClient } from '@supabase/supabase-js'
import type { Settings, Strategy } from '../lib/types'
import { usePolled, type PolledState } from './usePolled'

export interface OperatingRules {
  /** 단일 행(`id = 1`). 없으면 데몬이 아직 한 번도 미러에 push 하지 않은 것이다. */
  settings: Settings | null
  strategies: Strategy[]
}

/**
 * 전략·매핑 — **5분 폴링**(T-2 스펙 §5).
 *
 * **60초가 아닌 이유.** 이 값은 데몬이 **부팅할 때만** push 한다(`markStrategies`).
 * 60초로 돌리면 하루 1,440회 조회해서 거의 항상 같은 값을 받는다 — 무료 티어를 쓰는
 * 이유가 없다. 사용자가 전략을 고치고 데몬을 재기동해도 5분 안에 반영되고,
 * `usePolled` 가 탭 복귀 시 즉시 재조회하므로 실제 체감은 더 빠르다.
 *
 * **구독하지 않는다** — `strategies`·`settings` 는 Realtime publication 3종에 없다.
 *
 * **두 쿼리를 한 폴러로 묶는다.** 따로 돌리면 화면이 "매핑은 새 값 · 전략은 옛 값" 인
 * 중간 상태를 잠깐 보인다 — 그 순간 `missing` 경고가 헛뜬다.
 *
 * `dry_run` 축이 없다(전략은 실행 파티션과 무관한 설정이다).
 */
export function useOperatingRules(client: SupabaseClient): PolledState<OperatingRules> {
  return usePolled<OperatingRules>(client, 300_000, async (c) => {
    const [list, mapping] = await Promise.all([
      c.from('strategies').select('*').order('strategy_key', { ascending: true }),
      c.from('settings').select('*').eq('id', 1).maybeSingle(),
    ])
    // 어느 한쪽이라도 실패하면 부분 데이터를 내놓지 않는다 — 매핑만 온 상태는
    // 모든 행이 "전략 없음"으로 보여 사용자가 설정이 날아갔다고 오해한다.
    const err = list.error ?? mapping.error
    if (err) return { data: null, error: { message: err.message } }
    return {
      data: {
        settings: (mapping.data as Settings | null) ?? null,
        strategies: (list.data as Strategy[] | null) ?? [],
      },
      error: null,
    }
  })
}
