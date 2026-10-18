/**
 * 손익 달력 조회 — `fills`(매도 · KST 연도 1개) + `daily_risk` + 최초 매도 연도 (후보 CI §4.1).
 *
 * **React 를 import 하지 않는다**(`fillsQuery.ts` 와 같은 이유 — 스텁 클라이언트로 필터를 검증한다).
 *
 * ★ **`dry_run=false` 고정이다 — 인자로 받지 않는다.** 웹의 `DryRunToggle` 과 무관하게 실거래 파티션만 본다.
 *   세 조회 모두에 건다(fills 2 · daily_risk 1).
 * ★ 실패의 방향이 다르다: `fills` 실패 = 전체 실패(빈 달·0원으로 접지 않는다) · `daily_risk` 실패 = % 와
 *   대조만 끈다 · 최초 연도 실패·0건 = 연도 선택만 끈다 · 수수료율(`settings`) 실패 = 순(추정)만 끈다(후보 CK).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchCommissionPct } from './fillsQuery'
import { CAL_FILL_LIMIT, yearBounds, yearOfIso, type CalFill, type CalRisk } from './pnlCalendar'

/** `limitReached` 는 여기서 판정한다 — **배열 길이 판정을 화면에 맡기지 않는다**(`fillsQuery.ts` 규약). 상한은 `pnlCalendar.ts`. */

export interface PnlCalendarSnapshot {
  year: number
  fills: CalFill[]
  /** null = `daily_risk` 조회 실패(% · 대조 전부 끈다). */
  risks: CalRisk[] | null
  riskError: string | null
  limitReached: boolean
  /** null = 조회 실패·기록 없음(연도 선택을 숨긴다). */
  earliestYear: number | null
  /** `settings.commission_pct` 판독값(후보 CK). null = 모름 → 순(추정) 미표시 · ⛔ 기본값으로 메우지 않는다. */
  commissionPct: number | null
}

export async function fetchPnlCalendar(
  c: SupabaseClient,
  year: number,
): Promise<{ data: PnlCalendarSnapshot | null; error: { message: string } | null }> {
  const { lo, hi } = yearBounds(year)
  const [fillsRes, riskRes, earliestRes, commissionPct] = await Promise.all([
    c
      .from('fills')
      .select('ticker,side,qty,price,avg_buy_price,pnl,filled_at')
      .eq('dry_run', false)
      .eq('side', 'sell')
      .gt('qty', 0)
      .gte('filled_at', lo)
      .lt('filled_at', hi)
      .order('filled_at', { ascending: true })
      .limit(CAL_FILL_LIMIT),
    c
      .from('daily_risk')
      .select('trade_date,base_equity_krw,realized_pnl')
      .eq('dry_run', false)
      .gte('trade_date', `${year}-01-01`)
      .lte('trade_date', `${year}-12-31`),
    c
      .from('fills')
      .select('filled_at')
      .eq('dry_run', false)
      .eq('side', 'sell')
      .gt('qty', 0)
      .order('filled_at', { ascending: true })
      .limit(1),
    // 별도 쿼리 — fills select 에 섞으면 0030 미적용 스키마의 컬럼 부재가 달력 전체를 실패시킨다.
    fetchCommissionPct(c),
  ])

  if (fillsRes.error) return { data: null, error: fillsRes.error }

  const fills = (fillsRes.data ?? []) as CalFill[]
  const earliest = earliestRes.error ? null : yearOfIso(earliestRes.data?.[0]?.filled_at)
  return {
    data: {
      year,
      fills,
      risks: riskRes.error ? null : ((riskRes.data ?? []) as CalRisk[]),
      riskError: riskRes.error?.message ?? null,
      limitReached: fills.length >= CAL_FILL_LIMIT,
      earliestYear: earliest,
      commissionPct,
    },
    error: null,
  }
}
