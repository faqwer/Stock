import type { SupabaseClient } from '@supabase/supabase-js'
import type { FillWithOrder } from '../lib/types'
import { usePolled, type PolledState } from './usePolled'

/**
 * 체결 이력 — `fills` + `orders` left join. **5분 폴링**(§1.7).
 *
 * 실현손익은 "지금 이 순간" 값이 결정적이지 않아 5분 지연을 허용한다.
 * `visibilitychange`로 앱을 열면 최신 값이 된다(usePolled 내장).
 *
 * **`dry_run` 파티션 필수**(§1.4). 필터 누락 시 dryrRun·실거래 지표가 섞여 전부 거짓이 된다.
 *
 * **`limit(1000)` 상한**(§1.7). 800건 근접 배지는 TrackRecordCard에서 `fills.length === 1000` 조건으로 표시한다.
 *
 * **조인 방식**: Supabase JS v2의 `.select('*, orders!fills_ord_no_fkey(reason, strategy_tag)')`는
 * FK 없이 `ord_no`로 연결된 이 스키마에서 쓸 수 없다(FK 대신 soft 조인 — §1.1.6).
 * 대신 `orders` 컬럼을 직접 임베드하는 방식 대신 클라이언트에서 두 테이블을 각각 읽고 조인한다.
 * 이 방식이 FK 없는 스키마에서 유일하게 안전하다.
 *
 * fills 쿼리와 orders 쿼리를 함께 실행 → 클라이언트 조인 → FillWithOrder[] 반환.
 * `usePolled`를 커스텀 query 함수로 재사용해 폴링·파티션 전환·에러 정책을 상속한다.
 */
export function useFills(client: SupabaseClient, dryRun: boolean): PolledState<FillWithOrder[]> {
  return usePolled<FillWithOrder[]>(
    client,
    300_000, // 5분
    async (c) => {
      // fills 조회
      const fillsRes = await c
        .from('fills')
        .select('*')
        .eq('dry_run', dryRun)
        .order('filled_at', { ascending: false })
        .limit(1000)

      if (fillsRes.error) return { data: null, error: fillsRes.error }

      const fills = fillsRes.data ?? []

      if (fills.length === 0) return { data: [], error: null }

      // ord_no 목록 수집 (null 제거)
      const ordNos = [...new Set(fills.map((f) => f.ord_no).filter((v): v is string => v != null))]

      // orders 조회 — `fills.side='sell'` 체결에 reason·strategy_tag를 붙이기 위해
      // ord_no가 있는 fills에 대해서만 orders를 읽는다.
      let orderMap = new Map<string, { reason: string | null; strategy_tag: string | null }>()

      if (ordNos.length > 0) {
        const ordersRes = await c
          .from('orders')
          .select('ord_no, reason, strategy_tag, ticker')
          .in('ord_no', ordNos)

        if (!ordersRes.error && ordersRes.data) {
          for (const o of ordersRes.data) {
            if (o.ord_no) {
              // ticker를 키에 포함해 동일 ord_no 다른 종목 조인 방지 (settle-day.mjs:148 동일 규약)
              orderMap.set(`${o.ord_no}|${o.ticker}`, {
                reason: o.reason ?? null,
                strategy_tag: o.strategy_tag ?? null,
              })
            }
          }
        }
        // orders 조회 실패는 fills 조회를 막지 않는다 — reason/strategy_tag가 null로 남는다
      }

      const result: FillWithOrder[] = fills.map((f) => {
        const meta = f.ord_no ? orderMap.get(`${f.ord_no}|${f.ticker}`) : undefined
        return {
          ...f,
          reason: meta?.reason ?? null,
          strategy_tag: meta?.strategy_tag ?? null,
        }
      })

      return { data: result, error: null }
    },
    [dryRun],
  )
}
