/**
 * 체결 이력 조회 — `fills` + `orders` 클라이언트 조인.
 *
 * **React 를 import 하지 않는다.** 훅(`useFills`)에서 떼어 낸 이유는 하나다 — 이 파일이
 * `dry_run` 필터를 실제로 거는지 회귀 테스트가 스텁 클라이언트로 검증할 수 있어야 하기
 * 때문이다(§2 불변식 1 · 스펙 §1.4 L99 가 "회귀 테스트가 반드시 잡는다"고 약속한 지점).
 * 훅 안에 클로저로 두면 Node 에서 부를 방법이 없어 그 약속이 지켜지지 않는다.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { readCommissionPct } from './tradeCosts'
import type { FillWithOrder } from './types'

/** `fills` 조회 상한(§1.7). 800건 도달 시 페이지네이션 스펙을 연다 — 재판단 트리거. */
export const FILL_LIMIT = 1000

/**
 * `orders` 조인 시 한 요청에 넣는 `ord_no` 개수.
 *
 * PostgREST 는 GET 쿼리스트링이라 `in.(...)` 이 URL 길이 상한(헤더 버퍼 ~8KB)에 걸린다.
 * 1000건을 한 번에 보내면 414 로 죽고, 그 실패가 조용히 삼켜져 **전 건의 사유·전략이 빈다.**
 */
export const ORD_CHUNK = 200

/** 체결 이력 스냅샷 — 배열만으로는 전할 수 없는 두 신호를 함께 싣는다. */
export interface FillsSnapshot {
  fills: FillWithOrder[]
  /**
   * 조회가 상한에 닿았는가(§1.7 · §2 불변식 10).
   *
   * **배열 길이로 판정하게 두면 안 된다** — 세션 2 가 필터된 배열을 보는 순간 배지가
   * 영영 안 뜨고, 지표가 실제와 어긋난다는 신호가 화면에서 사라진다.
   */
  limitReached: boolean
  /** `orders` 조인이 실패했는가. 지표는 멀쩡하지만 사유·전략 컬럼이 통째로 빈다. */
  ordersJoinFailed: boolean
  /**
   * `settings.commission_pct`(후보 CK · 표시 전용). **null = 모름**(0030 미적용 스키마·행 부재·비숫자·범위 밖·조회 실패)
   * → 순(추정) 미표시. ⛔ 기본값으로 메우지 마라 — 웹에는 기본값 상수 자체가 없다(사용자가 GUI 에서 다른 값을
   * 넣었는데 웹이 기본값으로 계산하면 고르지 않은 요율로 숫자를 사실처럼 편다).
   */
  commissionPct: number | null
}

/**
 * 수수료율 별도 조회 (후보 CK §2.5). **fills 쿼리에 섞지 않는다** — 옛 스키마(0030 미적용)의 컬럼 부재 오류가
 * fills 까지 실패시키면 총손익·건수가 통째로 사라진다. 이 조회의 실패는 **순손익만 끈다**(null).
 * 던지지 않는다 — 호출부가 fills 결과와 함께 기다린다.
 */
export async function fetchCommissionPct(c: SupabaseClient): Promise<number | null> {
  try {
    const res = await c.from('settings').select('commission_pct').eq('id', 1).maybeSingle()
    if (res.error || res.data == null) return null
    return readCommissionPct((res.data as { commission_pct?: unknown }).commission_pct)
  } catch {
    return null
  }
}

/**
 * `fills` 를 읽고 `orders` 의 사유·전략을 붙인다.
 *
 * **`dry_run` 파티션 필수**(§1.4 · §2 불변식 1). 필터 누락 시 드라이런·실거래 지표가
 * 섞여 전부 거짓이 된다. **두 쿼리 모두에 건다** — 드라이런 주문 ID 가 `DRYRUN-` 접두사라
 * (`executor.mjs:84`) 지금은 교차 조인이 물리적으로 불가능하지만, 그 안전이 우연이 아니라
 * 명시가 되게 한다.
 *
 * **조인 방식**: `fills.ord_no` → `orders.ord_no` 는 FK 가 아니라 soft 조인이라
 * PostgREST 의 embedded relationship(`select('*, orders(...)')`)을 쓸 수 없다.
 *
 * **조인 실패 정책**: `fills` 실패만 전체 실패로 올린다. `orders` 실패는 `reason`·
 * `strategy_tag` 를 null 로 두고 `ordersJoinFailed` 로 알린다 — 정산 스크립트의
 * 규약(`settle-day.mjs:144`)과 동일하다. 손익 지표는 이 두 필드를 쓰지 않으므로
 * 숫자는 영향받지 않는다.
 */
export async function fetchFills(
  c: SupabaseClient,
  dryRun: boolean,
): Promise<{ data: FillsSnapshot | null; error: { message: string } | null }> {
  // 수수료율은 fills 와 나란히 띄운다(던지지 않는 promise — fills 가 실패해 일찍 끝나도 거부가 새지 않는다).
  const commissionP = fetchCommissionPct(c)
  const fillsRes = await c
    .from('fills')
    .select('*')
    .eq('dry_run', dryRun)
    .order('filled_at', { ascending: false })
    .limit(FILL_LIMIT)

  if (fillsRes.error) return { data: null, error: fillsRes.error }

  const fills: FillWithOrder[] = fillsRes.data ?? []
  const limitReached = fills.length >= FILL_LIMIT

  const ordNos = [...new Set(fills.map((f) => f.ord_no).filter((v): v is string => v != null))]

  const orderMap = new Map<
    string,
    { reason: string | null; strategy_tag: string | null; strategy_key: string | null; name: string | null }
  >()
  let ordersJoinFailed = false

  for (let i = 0; i < ordNos.length; i += ORD_CHUNK) {
    const chunk = ordNos.slice(i, i + ORD_CHUNK)
    const ordersRes = await c
      .from('orders')
      // ★ `*` 다(후보 CY) — 컬럼을 이름으로 고르면 v34 미만 DB 에서 strategy_key·name 이 없어 400 → 조인 통째 실패.
      .select('*')
      .eq('dry_run', dryRun)
      .in('ord_no', chunk)

    if (ordersRes.error || !ordersRes.data) {
      ordersJoinFailed = true
      continue // 이 청크만 포기한다 — 나머지 사유는 살린다
    }

    for (const o of ordersRes.data) {
      if (!o.ord_no) continue
      // ticker 를 키에 포함해 ODNO 재사용 시 다른 종목의 사유가 붙는 것을 막는다
      // (`settle-day.mjs:148` 의 ticker 검증과 같은 취지 · 웹은 버리는 대신 맞는 쪽을 찾는다)
      orderMap.set(`${o.ord_no}|${o.ticker}`, {
        reason: o.reason ?? null,
        strategy_tag: o.strategy_tag ?? null,
        strategy_key: o.strategy_key ?? null,
        name: o.name ?? null,
      })
    }
  }

  const joined: FillWithOrder[] = fills.map((f) => {
    const meta = f.ord_no ? orderMap.get(`${f.ord_no}|${f.ticker}`) : undefined
    return {
      ...f,
      reason: meta?.reason ?? null,
      strategy_tag: meta?.strategy_tag ?? null,
      strategy_key: meta?.strategy_key ?? null,
      name: meta?.name ?? null,
    }
  })

  return { data: { fills: joined, limitReached, ordersJoinFailed, commissionPct: await commissionP }, error: null }
}
