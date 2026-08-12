import type { SupabaseClient } from '@supabase/supabase-js'
import { usePolled, type PolledState } from './usePolled'

/**
 * 보유 종목 **수**만 읽는다 — §9.4의 배너 문구가 "보유 N종목의 손절 감시가 멈춰 있을 수
 * 있습니다"를 요구하기 때문이다. N 없이는 배너가 위험의 크기를 말하지 못한다.
 *
 * ★ **S5에서 지운다.** S5의 `usePositions`가 포지션 목록을 가져오면 N은 거기서 파생된다 —
 *   같은 테이블을 두 번 조회할 이유가 없다.
 *
 * `head: true`라 행 본문은 전송되지 않는다(count만). `positions`는 폴링 전용 테이블이므로
 * 여기서도 구독하지 않는다(§3.4 — DELETE 이벤트가 RLS를 우회한다).
 */
export function usePositionCount(client: SupabaseClient, dryRun: boolean): PolledState<number> {
  return usePolled<number>(
    client,
    60_000,
    async (c) => {
      const { count, error } = await c
        .from('positions')
        .select('ticker', { count: 'exact', head: true })
        .eq('dry_run', dryRun)
      // ★ `count ?? 0`으로 접지 마라. 조회 실패를 "보유 0종목"으로 읽으면 §9.4 배너에서
      //   손절 경고 문장이 통째로 사라진다 — 데몬이 죽은 그 순간에. **미상과 0은 다르다.**
      return { data: count ?? null, error }
    },
    [dryRun],
  )
}
