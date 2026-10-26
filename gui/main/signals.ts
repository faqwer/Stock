/**
 * 신호 레이더 IPC — `signals` (WORK-2026-08-25 §4.2)
 *
 * "스크리너가 고른 후보가 좋았는가" 에 답하는 데이터다. 누적 이력이라 로컬에 없다.
 *
 * ★ **`dry_run` 이 PK 의 일부다** — 필터를 빠뜨리면 드라이런 신호와 실거래 신호가 섞여
 *   "사지 않은 후보의 성과" 가 거짓이 된다.
 *
 * ★ **최근 100건만 싣는다.** 이력은 계속 쌓이지만 카드가 답하는 질문은 최근 추세다
 *   (웹 `SIGNAL_LIMIT` 과 같은 값 — 두 화면이 다른 표본을 보면 숫자가 어긋난다).
 *
 * 집계(평균·승률·전략별 갈래)는 **렌더러의 순수 함수**가 한다 — main 은 행만 넘긴다.
 */

import { ipcMain } from 'electron'

import type { Roots } from './config'
import { selectRows } from './supabaseRead'

/** 화면에 올리는 최대 신호 수. 웹 `SIGNAL_LIMIT` 과 같아야 한다. */
const SIGNAL_LIMIT = 100

/** Supabase `signals` 행. 웹 `lib/types.ts` 의 같은 이름 타입과 정합. */
export interface SignalRow {
  ticker: string
  capture_date: string
  dry_run: boolean
  name: string | null
  market: string | null
  source: string | null
  strategy_tag: string | null
  /** 포착 전략 키(후보 CY · v34). 0034 이전 행·v34 미만 DB 는 null/undefined. */
  strategy_key?: string | null
  rationale: string | null
  regime: string | null
  captured_price: number
  trigger_price: number | null
  stop_loss: number | null
  take_profit_1: number | null
  captured_at: string
  tracking_status: string
  bars_observed: number | null
  horizon_close: number | null
  max_high: number | null
  min_low: number | null
  hit_stop: boolean | null
  hit_target: boolean | null
  entered: boolean | null
}

export interface SignalsResult {
  rows: SignalRow[] | null
  error: string | null
}

export async function readSignals(roots: Roots, dryRun: boolean): Promise<SignalsResult> {
  return selectRows<SignalRow>(
    roots.data,
    'signals',
    `select=*&dry_run=is.${dryRun}&order=capture_date.desc&limit=${SIGNAL_LIMIT}`,
  )
}

/** `signals:read` 핸들러 등록. 인자: `{ dryRun }`. */
export function registerSignals(roots: Roots): void {
  ipcMain.handle(
    'signals:read',
    (_e, args: { dryRun?: unknown } = {}): Promise<SignalsResult> => readSignals(roots, args?.dryRun === true),
  )
}
