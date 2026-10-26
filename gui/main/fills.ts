/**
 * 체결 이력 IPC — `fills` + `orders` 조인 (WORK-2026-08-25 §4.3)
 *
 * 웹 `frontend/src/lib/fillsQuery.ts` 의 GUI 판이다. 같은 두 쿼리, 같은 조인 규약.
 *
 * ★ **`dry_run` 파티션 필수.** 필터 누락 시 드라이런·실거래 지표가 섞여 전부 거짓이 된다.
 *   **두 쿼리 모두에 건다** — 드라이런 주문 ID 가 `DRYRUN-` 접두사라(`executor.mjs`) 지금은
 *   교차 조인이 물리적으로 불가능하지만, 그 안전이 우연이 아니라 명시가 되게 한다.
 *
 * ★ **조인 방식**: `fills.ord_no` → `orders.ord_no` 는 FK 가 아니라 soft 조인이라
 *   PostgREST 의 embedded relationship(`select=*,orders(...)`)을 쓸 수 없다. 두 번 읽고
 *   여기서 합친다.
 *
 * ★ **조인 실패 정책**: `fills` 실패만 전체 실패로 올린다. `orders` 실패는 `reason`·
 *   `strategy_tag` 를 null 로 두고 `ordersJoinFailed` 로 알린다 — 정산 스크립트의 규약과
 *   같다. 손익 지표는 이 두 필드를 쓰지 않으므로 숫자는 영향받지 않는다.
 *
 * ★ **`ORD_CHUNK`**: PostgREST 는 GET 쿼리스트링이라 `in.(...)` 이 URL 길이 상한(헤더 버퍼
 *   ~8KB)에 걸린다. 1000건을 한 번에 보내면 414 로 죽고, 그 실패가 조용히 삼켜져 **전 건의
 *   사유·전략이 빈다.**
 */

import { ipcMain } from 'electron'

import type { Roots } from './config'
import { readSettings } from './strategyFile'
import { selectRows } from './supabaseRead'

/** `fills` 조회 상한. 웹 `FILL_LIMIT` 과 같아야 한다 — 표본이 다르면 두 화면의 지표가 어긋난다. */
export const FILL_LIMIT = 1000

/** `orders` 조인 시 한 요청에 넣는 `ord_no` 개수. */
export const ORD_CHUNK = 200

export interface FillRow {
  id: number
  client_key: string
  ord_no: string | null
  ticker: string
  side: string
  qty: number
  price: number | null
  avg_buy_price: number | null
  remaining_qty: number | null
  /** null = 체결가 불명이라 집계 제외. 0 과 구분해야 한다. */
  pnl: number | null
  dry_run: boolean
  filled_at: string
  /** 조인 결과. `orders` 를 못 읽었으면 null 이다. */
  reason: string | null
  strategy_tag: string | null
  /** 조인 결과(후보 CY · v34). 0034 이전 주문·v34 미만 DB 는 null — 지어내지 않는다. */
  strategy_key: string | null
  name: string | null
}

export interface FillsResult {
  fills: FillRow[] | null
  /**
   * 조회가 상한에 닿았는가.
   *
   * **배열 길이로 판정하게 두면 안 된다** — 화면이 필터된 배열을 보는 순간 배지가 영영
   * 안 뜨고, 지표가 실제와 어긋난다는 신호가 사라진다.
   */
  limitReached: boolean
  /** `orders` 조인이 실패했는가. 지표는 멀쩡하지만 사유·전략 컬럼이 통째로 빈다. */
  ordersJoinFailed: boolean
  /**
   * 로컬 `state/settings.json` 의 `commission_pct` **원값**(후보 CK · 표시 전용) — 판정은 렌더러 `tradeCosts.ts`
   * 한 곳이다. 로컬을 읽는 이유: 사용자가 방금 GUI 에서 바꾼 값이 동기화를 기다리지 않고 보인다(§2.5).
   */
  commissionPct: unknown
  error: string | null
}

/**
 * 로컬 수수료율 원값 — 파일 부재·판독 실패·키 부재는 null. ⛔ 기본값으로 메우지 않는다(손상값도 그대로 넘겨
 * 렌더러가 null 로 판정한다 · "확인 필요").
 */
export function readLocalCommissionPct(roots: Roots): unknown {
  const v = readSettings(roots.data)?.settings as Record<string, unknown> | undefined
  return v?.commission_pct === undefined ? null : v.commission_pct
}

interface OrderMeta {
  reason: string | null
  strategy_tag: string | null
  strategy_key?: string | null
  name?: string | null
}

export async function readFills(roots: Roots, dryRun: boolean): Promise<FillsResult> {
  const fillsRes = await selectRows<FillRow>(
    roots.data,
    'fills',
    `select=*&dry_run=is.${dryRun}&order=filled_at.desc&limit=${FILL_LIMIT}`,
  )
  if (fillsRes.error) {
    return { fills: null, limitReached: false, ordersJoinFailed: false, commissionPct: null, error: fillsRes.error }
  }

  const fills = fillsRes.rows ?? []
  const limitReached = fills.length >= FILL_LIMIT

  const ordNos = [...new Set(fills.map((f) => f.ord_no).filter((v): v is string => v != null))]
  const orderMap = new Map<string, OrderMeta>()
  let ordersJoinFailed = false

  for (let i = 0; i < ordNos.length; i += ORD_CHUNK) {
    const chunk = ordNos.slice(i, i + ORD_CHUNK)
    // PostgREST `in.(a,b,c)` — 값에 콤마·괄호가 들어가면 깨지므로 큰따옴표로 감싼다.
    // ODNO 는 숫자 문자열이지만 드라이런은 `DRYRUN-` 접두사가 붙는다.
    const list = chunk.map((v) => `"${v.replace(/"/g, '')}"`).join(',')
    const res = await selectRows<{ ord_no: string | null; ticker: string } & OrderMeta>(
      roots.data,
      'orders',
      // ★ `*` 다(후보 CY) — 컬럼을 이름으로 고르면 v34 미만 DB 에서 strategy_key·name 이 없어 400 → 조인 통째 실패.
      `select=*&dry_run=is.${dryRun}&ord_no=in.(${encodeURIComponent(list)})`,
    )
    if (res.error || !res.rows) {
      ordersJoinFailed = true
      continue // 이 청크만 포기한다 — 나머지 사유는 살린다
    }
    for (const o of res.rows) {
      if (!o.ord_no) continue
      // ticker 를 키에 포함해 ODNO 재사용 시 다른 종목의 사유가 붙는 것을 막는다.
      orderMap.set(`${o.ord_no}|${o.ticker}`, {
        reason: o.reason ?? null,
        strategy_tag: o.strategy_tag ?? null,
        strategy_key: o.strategy_key ?? null,
        name: o.name ?? null,
      })
    }
  }

  const joined = fills.map((f) => {
    const meta = f.ord_no ? orderMap.get(`${f.ord_no}|${f.ticker}`) : undefined
    return {
      ...f,
      reason: meta?.reason ?? null,
      strategy_tag: meta?.strategy_tag ?? null,
      strategy_key: meta?.strategy_key ?? null,
      name: meta?.name ?? null,
    }
  })

  return { fills: joined, limitReached, ordersJoinFailed, commissionPct: readLocalCommissionPct(roots), error: null }
}

/** `fills:read` 핸들러 등록. 인자: `{ dryRun }`. */
export function registerFills(roots: Roots): void {
  ipcMain.handle(
    'fills:read',
    (_e, args: { dryRun?: unknown } = {}): Promise<FillsResult> => readFills(roots, args?.dryRun === true),
  )
}
