/**
 * 운용 원칙 IPC — `strategies` · `settings` · `daemon_heartbeat` (WORK-2026-08-25 §3)
 *
 * **웹 `useOperatingRules` 와 같은 원천을 읽는다.** 로컬 `state/strategies.json` 이 아니다 —
 * 그쪽은 "다음 기동부터 적용될 값" 이고, 이 카드가 말해야 하는 것은 **지금 매매에 쓰이는 값**
 * (= 데몬이 마지막 기동 때 읽어 미러로 올린 것)이다. 편집 화면(`StrategiesView`)이 로컬
 * 파일을 소유하므로, 두 화면이 나란히 놓이면 그 차이가 그대로 드러난다.
 *
 * **읽기 전용 · main 프로세스 전용.** 서비스 롤 키는 `supabaseRead.ts` 를 벗어나지 않는다.
 *
 * **하트비트 실패는 카드를 막지 않는다** — 활성 전략 강조만 빠지고 나머지는 그대로 뜬다.
 * 반대로 `strategies`·`settings` 는 **하나라도 실패하면 부분 데이터를 내놓지 않는다**:
 * 매핑만 온 상태는 모든 행이 "전략 없음" 으로 보여 사용자가 설정이 날아갔다고 오해한다
 * (웹 훅의 같은 판단).
 */

import { ipcMain } from 'electron'

import type { Roots } from './config'
import { selectRows } from './supabaseRead'

/** Supabase `strategies` 행. 웹 `lib/types.ts` 의 같은 이름 타입과 정합. */
export interface StrategyRow {
  strategy_key: string
  display_name: string
  max_positions: number
  position_size_pct: number
  stop_loss_pct: number
  take_profit_1_pct: number
  take_profit_2_pct: number | null
  trailing_stop_pct: number
  max_daily_loss_pct: number
  allow_new_entry: boolean
  /** `Z-1` — 렌더러의 `isExcluded` 판정에 쓴다. */
  allowed_regimes: string[]
  active: boolean
  updated_at: string | null
}

/** Supabase `settings` 행(id=1 하나). */
export interface SettingsRow {
  id: number
  // `Z-1` — 표시층은 **배열만** 읽는다. 쿼리가 `select=*` 라 컬럼 추가는 없다.
  uptrend_strategy_keys: string[] | null
  sideways_strategy_keys: string[] | null
  correction_strategy_keys: string[] | null
  /**
   * 국면 **동시보유 상한** (`Z-8` · 0017 컬럼 · 미러가 v17+ 에서 push 한다).
   *
   * 전략 정원(`Strategy.max_positions`)과 **다른 축이다** — 이쪽은 국면 단위로 단기 매매 보유 수를
   * 세고(월간 보유 제외 · BY), 전략 정원은 그 전략의 단기 매매 보유 수를 센다 — 데몬은 둘 다로 진입을
   * 막는다(CL). 미러가 손상값을 **컬럼 단위로
   * 생략**하므로 도착하지 않을 수 있다 → `null`.
   */
  uptrend_max_positions: number | null
  sideways_max_positions: number | null
  correction_max_positions: number | null
  updated_at: string | null
}

export interface OperatingRulesResult {
  strategies: StrategyRow[] | null
  settings: SettingsRow | null
  /** `daemon_heartbeat.active_strategy_key`. 국면 × 매핑으로 유도하지 않는다. */
  activeStrategyKey: string | null
  error: string | null
}

export async function readOperatingRules(roots: Roots): Promise<OperatingRulesResult> {
  const [list, settings] = await Promise.all([
    selectRows<StrategyRow>(roots.data, 'strategies', 'select=*&order=strategy_key.asc'),
    selectRows<SettingsRow>(roots.data, 'settings', 'select=*&id=eq.1&limit=1'),
  ])

  const err = list.error ?? settings.error
  if (err) return { strategies: null, settings: null, activeStrategyKey: null, error: err }

  // 하트비트는 있으면 좋고 없으면 마는 값이다 — 실패해도 카드는 뜬다.
  const hb = await selectRows<{ active_strategy_key: string | null }>(
    roots.data,
    'daemon_heartbeat',
    'select=active_strategy_key&id=eq.1&limit=1',
  )

  return {
    strategies: list.rows ?? [],
    settings: settings.rows?.[0] ?? null,
    activeStrategyKey: hb.rows?.[0]?.active_strategy_key ?? null,
    error: null,
  }
}

/** `operating-rules:read` 핸들러 등록. 인자 없음. */
export function registerOperatingRules(roots: Roots): void {
  ipcMain.handle('operating-rules:read', (): Promise<OperatingRulesResult> => readOperatingRules(roots))
}
