import { useCallback, useEffect, useState } from 'react'

import type { IpcError } from './useDaemon'

/**
 * 전략·활성 매핑 편집 훅 (§④ S3).
 *
 * `useSettings` 와 같은 규약:
 *
 *   - 폴링하지 않는다. 파일은 이 화면에서만 바뀌므로 저장 직후 한 번 다시 읽으면 충분하다.
 *   - 데몬·장전 브리핑 가동 여부는 `useDaemon`·`usePremarket` 이 이미 5초로 폴링한다 —
 *     그 두 훅의 상태가 바뀔 때 App.tsx 에서 `reload()` 를 부른다(잠금 배지 갱신).
 *   - main 이 시크릿을 담지 않으므로(전략 파라미터에는 시크릿이 없다) 훅도 그대로 노출한다.
 */

// strategyFile.ts 의 shape 를 렌더러 쪽에서 다시 선언한다 — main 은 CJS·렌더러는 ESM 이라
// 값 import 대신 타입만 옮긴다. **필드가 어긋나면 화이트리스트 검증(main) 에서 400 이 난다.**
export interface Strategy {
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
  allowed_regimes: string[]
  active: boolean
}

/**
 * 국면 → 단기 매매 전략 매핑 (④ §10.2).
 *
 * **15회차 P7 2단계(종착) — 배열·상한 6필드가 required 로 승격됐다** — `StrategiesView.tsx`
 * (④ §10.3)가 국면별 편집 카드로 옮겨가면서 단수 키 드래프트를 걷어냈다. main 의
 * `validateMapping`(④ §10.4)이 이미 이 9필드를 required 로 검증하므로, 저장 게이트는 이 승격
 * 전에도 느슨해진 적이 없다(fail-closed) — 이번 승격은 렌더러 타입을 그 실제 계약에 맞춘 것뿐이다.
 */
export interface Mapping {
  id: 1
  /** 우선순위 순서 배열 — 데몬이 이 순서대로 정원을 소진한다. */
  uptrend_strategy_keys: string[]
  sideways_strategy_keys: string[]
  correction_strategy_keys: string[]
  /** 국면 동시보유 상한 (정수). */
  uptrend_max_positions: number
  sideways_max_positions: number
  correction_max_positions: number
  /** 국면 노출 상한 % — **0~100 정수** (소수는 저장 시 거부된다 · 7회차 Z3). */
  uptrend_exposure_pct: number
  sideways_exposure_pct: number
  correction_exposure_pct: number
  /**
   * 하락장 매핑 (`CN-4`) — 허용 목록 원소만 · 순서 = 우선순위 · `[]` = 꺼짐(정상). **선택 필드**: 부재면 하락장 카드가
   * 잠기고 저장 페이로드에서 빠진다(R8-1). 저장 시 main 의 `writeMappingMirrored` 가 그 행 `active` 를 거울로 맞춘다.
   */
  downtrend_strategy_keys?: string[]
}

export interface StrategiesState {
  locked: boolean
  lockReason: string | null
  /** null = 파일 부재(시딩 전). 화면은 안내를 보인다. */
  strategies: Record<string, Strategy> | null
  strategiesUpdatedAt: string | null
  mapping: Mapping | null
  mappingUpdatedAt: string | null
  /**
   * 설치와 함께 심어지는 전략 키(`scripts/seed-strategies.mjs::STRATEGIES`) — main 이 채운다.
   * **`null` 이면 목록을 못 읽은 것이고, 그때 화면은 배지를 아예 숨긴다** — 모르는 것을
   * "사용자 정의" 로 단정하면 거짓 표시가 된다. ⛔ 렌더러에 키를 하드코딩하지 마라.
   */
  builtinKeys: string[] | null
  /** 자금 배분 다이얼 판독값 — main `strategies.ts::capitalState` 가 채운다(후보 BY R5-4). */
  capital: CapitalState
  /** 수수료율 카드 판독값 — main `strategies.ts::commissionState` 가 채운다(후보 CK · 표시 전용). */
  commission: CommissionState
}

export interface CommissionState {
  /** 파일 원값 — 타입이 보장되지 않는다(손편집 `"0.014"` 도 그대로 온다 · 화면은 원문을 보인다). */
  raw: unknown
  /** 원값이 main `validateCommission` 을 통과하는 숫자인가. false 면 "확인 필요". */
  ok: boolean
  /** 안내 문구용 기본값 — ⛔ 손상값 대신 보이지 마라. */
  defaultPct: number
}

/** main `validateCommission` 결과. ⛔ 렌더러에서 이 판정을 다시 계산하지 마라. */
export type CommissionVerdict = { ok: true; value: number } | { ok: false; code: 'SHAPE' | 'RANGE'; error: string }

/** 자금 배분 3키 — main `strategyFile.ts::Capital` 과 같은 shape. */
export interface Capital {
  core_pct: number
  satellite_pct: number
  core_max_positions: number
}

export type CapitalCode = 'SHAPE' | 'SUM' | 'MAX_RANGE' | 'PER_NAME_CAP'

/** main `validateCapital` 결과. ⛔ 렌더러에서 이 판정을 다시 계산하지 마라 — 규칙은 main 한 벌이다. */
export type CapitalVerdict = { ok: true; value: Capital } | { ok: false; code: CapitalCode; error: string }

export interface CapitalState {
  /** 파일 원값 — 타입이 보장되지 않는다(손편집 `"30"`·`40.5` 도 그대로 온다). */
  raw: { core_pct: unknown; satellite_pct: unknown; core_max_positions: unknown }
  /** 두 비중이 정수면 원값 · 아니면 null(다이얼은 빈 원). `unset` 이면 0/100. */
  display: { corePct: number; satellitePct: number } | null
  verdict: { ok: true } | { ok: false; code: CapitalCode; error: string }
  /** 두 비중이 모두 0 이거나 모두 부재 — 0/100 으로 보이고 빨강 아님(판정 6). */
  unset: boolean
  /** 월간 보유 상한 입력칸의 상한(`CORE_MAX_POSITIONS_LIMIT`). */
  limit: number
  /** 종목당 비중 상한 %(`MAX_POSITION_SIZE_PCT`) — 힌트 문구용. */
  perNameCapPct: number
}

interface SaveResult {
  ok: true
  saved: string
}

function isIpcError(res: unknown): res is IpcError {
  return typeof res === 'object' && res !== null && 'error' in res
}

export interface UseStrategies {
  state: StrategiesState | null
  loadError: string | null
  busy: boolean
  actionError: string | null
  lastSave: SaveResult | null
  reload: () => Promise<void>
  save: (strategy: Strategy) => Promise<boolean>
  saveMapping: (mapping: Omit<Mapping, 'id'>) => Promise<boolean>
  /** 자금 배분 저장(후보 BY R5) — 성공 문구는 호출 화면이 정한다(`lastSave` 를 쓰지 않는다). */
  saveCapital: (capital: Capital) => Promise<boolean>
  /** 검증만 — 쓰기 없음. 실패(IPC 오류)는 null — 화면은 빨강으로 단정하지 않는다. */
  validateCapital: (capital: unknown) => Promise<CapitalVerdict | null>
  /** 수수료율 저장(후보 CK) — 데몬 가동 중에도 허용(엔진 소비자 0). */
  saveCommission: (raw: string) => Promise<boolean>
  /** 검증만 — IPC 오류는 null(빨강으로 단정하지 않는다). */
  validateCommission: (raw: string) => Promise<CommissionVerdict | null>
}

export function useStrategies(): UseStrategies {
  const [state, setState] = useState<StrategiesState | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [lastSave, setLastSave] = useState<SaveResult | null>(null)

  const reload = useCallback(async () => {
    try {
      const res = (await window.strategies.read()) as StrategiesState | IpcError
      if (isIpcError(res)) {
        setLoadError(res.error)
        return
      }
      setLoadError(null)
      setState(res)
    } catch (e) {
      setLoadError(`전략을 읽지 못했습니다: ${e instanceof Error ? e.message : String(e)}`)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  const run = useCallback(
    async (fn: () => Promise<unknown>): Promise<boolean> => {
      setBusy(true)
      setActionError(null)
      try {
        const res = await fn()
        if (isIpcError(res)) {
          setActionError(res.error)
          return false
        }
        return true
      } catch (e) {
        setActionError(e instanceof Error ? e.message : String(e))
        return false
      } finally {
        setBusy(false)
        await reload()
      }
    },
    [reload],
  )

  const save = useCallback(
    async (strategy: Strategy) => {
      setLastSave(null)
      let result: SaveResult | null = null
      const ok = await run(async () => {
        const res = await window.strategies.save(strategy)
        if (!isIpcError(res)) result = res as SaveResult
        return res
      })
      if (ok) setLastSave(result)
      return ok
    },
    [run],
  )

  const saveMapping = useCallback(
    async (mapping: Omit<Mapping, 'id'>) => {
      setLastSave(null)
      let result: SaveResult | null = null
      const ok = await run(async () => {
        const res = await window.strategies.saveMapping({ id: 1, ...mapping })
        if (!isIpcError(res)) result = res as SaveResult
        return res
      })
      if (ok) setLastSave(result)
      return ok
    },
    [run],
  )

  const saveCapital = useCallback(
    async (capital: Capital) => {
      setLastSave(null)
      return run(() => window.strategies.saveCapital(capital))
    },
    [run],
  )

  const validateCapital = useCallback(async (capital: unknown): Promise<CapitalVerdict | null> => {
    try {
      const res = await window.strategies.validateCapital(capital)
      return isIpcError(res) ? null : res
    } catch {
      return null
    }
  }, [])

  const saveCommission = useCallback(
    async (raw: string) => {
      setLastSave(null)
      return run(() => window.strategies.saveCommission(raw))
    },
    [run],
  )

  const validateCommission = useCallback(async (raw: string): Promise<CommissionVerdict | null> => {
    try {
      const res = await window.strategies.validateCommission(raw)
      return isIpcError(res) ? null : res
    } catch {
      return null
    }
  }, [])

  return {
    state,
    loadError,
    busy,
    actionError,
    lastSave,
    reload,
    save,
    saveMapping,
    saveCapital,
    validateCapital,
    saveCommission,
    validateCommission,
  }
}
