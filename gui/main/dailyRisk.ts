/**
 * 일일 리스크 IPC — `daily_risk` (WORK-2026-08-25 §4.1)
 *
 * **로컬 `state/daily-risk.json` 이 아니다.** 그 파일에는 `baseEquityKRW`·`cashKRW`·
 * `cashSource` 뿐이고, 이 카드가 보여주는 **실현손익·진입횟수·손실한도·한도도달**은 데몬
 * 메모리에서 `dailyRiskRow()` 를 거쳐 미러로 바로 나간다(`engine/mirror/map.mjs`). 웹과
 * 같은 원천을 읽는 이유이자, 로컬 경로가 애초에 불가능한 이유다.
 *
 * ★ **`dry_run` 이 PK 의 일부다.** 필터를 빠뜨리면 드라이런 행과 실거래 행이 섞여 어느 쪽
 *   숫자인지 알 수 없게 된다 — 로컬에서 `positionsPath()` 가 파일을 가르는 것과 같은 이유다.
 *
 * ★ **오늘 행이 아닐 수 있다.** 국면과 같은 이유로 "가장 최근 1건" 을 읽는다. 한도는 **일
 *   단위로 리셋**되므로 어제의 `loss_limit_hit` 을 오늘 상태로 주장하면 화면이 거짓말을
 *   한다 — `trade_date` 를 함께 넘겨 화면이 판정하게 한다.
 */

import { ipcMain } from 'electron'

import type { Roots } from './config'
import { selectRows } from './supabaseRead'

/** Supabase `daily_risk` 행. 웹 `lib/types.ts` 의 같은 이름 타입과 정합. */
export interface DailyRiskRow {
  trade_date: string
  dry_run: boolean
  base_equity_krw: number | null
  cash_krw: number | null
  cash_source: string | null
  realized_pnl: number | null
  max_daily_loss_pct: number | null
  loss_limit_hit: boolean | null
  entries_count: number | null
  updated_at: string | null
}

export interface DailyRiskResult {
  row: DailyRiskRow | null
  error: string | null
}

export async function readDailyRisk(roots: Roots, dryRun: boolean): Promise<DailyRiskResult> {
  const res = await selectRows<DailyRiskRow>(
    roots.data,
    'daily_risk',
    `select=*&dry_run=is.${dryRun}&order=trade_date.desc&limit=1`,
  )
  if (res.error) return { row: null, error: res.error }
  return { row: res.rows?.[0] ?? null, error: null }
}

/** `daily-risk:read` 핸들러 등록. 인자: `{ dryRun }` — 지금 도는 데몬의 모드다. */
export function registerDailyRisk(roots: Roots): void {
  ipcMain.handle(
    'daily-risk:read',
    (_e, args: { dryRun?: unknown } = {}): Promise<DailyRiskResult> =>
      // 렌더러가 무엇을 보내든 boolean 으로 못박는다 — PostgREST 에 그대로 흘리면
      // `dry_run=is.undefined` 같은 쿼리가 나가 400 이 된다.
      readDailyRisk(roots, args?.dryRun === true),
  )
}
