import { useCallback, useEffect, useRef, useState } from 'react'

import type { IpcError } from './useDaemon'
import type { LoginItemReadResult } from '../types/daemon'

/**
 * 로컬 설정(`.env`) 훅 — SystemDesign §7.1.
 *
 * **값을 들고 있지 않는다.** main이 시크릿 값을 내려보내지 않으므로(`set: true/false`만 온다)
 * 이 훅도, 화면도 현재 값을 알지 못한다. 입력칸은 언제나 비어서 시작하고, 비어 있는 칸은
 * "그대로 둬라"를 뜻한다 — 저장은 사용자가 실제로 친 항목만 보낸다.
 *
 * 폴링하지 않는다. `.env`는 이 화면에서만 바뀌므로 저장 직후 한 번 다시 읽으면 충분하다
 * (데몬 가동 여부는 `useDaemon`이 이미 5초로 폴링한다).
 */

export interface EnvFieldState {
  set: boolean
  /** 값은 있는데 형식이 틀리다(후보 AL · 판정은 main). 구 main 은 주지 않는다 → optional. */
  invalid?: boolean
  /** 시크릿이 아닌 키만 값이 온다. 시크릿은 항상 null이다. */
  value: string | null
}

export interface EnvState {
  exists: boolean
  readError: string | null
  mode: 'paper' | 'live'
  /** `TRADING_MODE`와 `KIS_BASE_URL`이 어긋난 사유(§7.1.3). 정합하면 null. */
  baseUrlMismatch: string | null
  /** `TRADING_MODE` 판독 실패 사유(main 판정). 정상이면 null. */
  modeProblem: string | null
  /** 데몬 또는 장전 브리핑이 도는 중이라 편집이 잠겼다. */
  locked: boolean
  lockReason: string | null
  missingRequired: string[]
  /**
   * 키별 상태. 후보 GO-2 — KIS 칸은 보관 10키(`KIS_PAPER_*`·`KIS_LIVE_*` 각 5: APP_KEY·APP_SECRET·CANO·ACNT_PRDT_CD·APP_KEY_EXPIRES)다.
   * 현재 모드 벌의 칸은 main 이 활성 키 값으로 판정해 보낸다(Q1). 활성 키(`KIS_APP_KEY` 등)는 표시 전용 — 저장하면 400.
   */
  fields: Record<string, EnvFieldState>
  /** 후보 GO-2 Q1 — 현재 모드 보관 벌이 `.env` 에 아직 복사되지 않았다(첫 저장·전환 때 같은 쓰기에서 채워진다). 구 main 은 주지 않는다. */
  kisVaultPending?: boolean
  /** 현재 모드 계좌에서 보관 값과 지금 쓰는 값이 다른 칸(키 이름). 구 main 은 주지 않는다. */
  kisVaultConflicts?: string[]
  paths: { repo: string; data: string }
}

/** 후보 GO-2 — 전환 전제 검사 ID(스펙 §2 C3 표). */
export type ModeSwitchCheckId = 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6' | 'P7'

/** `window.env.previewModeSwitch()` 결과 — 쓰기 0. 버튼 활성·사유·안내문 재료. */
export interface ModeSwitchPreview {
  ok: true
  /** 현재 모드(엄격 판독). 모드 불명이면 null. */
  from: 'paper' | 'live' | null
  /** 전환 대상(from 의 반대). */
  to: 'paper' | 'live' | null
  /** blockers 가 비었는가. remoteChecked=false 면 P6 은 전환 때 main 이 본다. */
  allowed: boolean
  blockers: { id: ModeSwitchCheckId; reason: string }[]
  /** 전환은 되지만 확인창에 1줄씩(대상 벌 만료 30일 이내 등). */
  warnings: string[]
  /** 안내문 재료 — 대상 벌 계좌 앞 4자리 · 상품코드 · 만료일(YYYY-MM-DD). 없거나 형식 오류면 null. */
  target: { canoHead: string | null; productCode: string | null; expires: string | null }
  remoteChecked: boolean
}

/** `window.env.setMode()` 전환 성공 결과. 백업은 데이터 폴더 안의 이름이다. */
export interface ModeSwitchOk {
  ok: true
  switched: true
  from: 'paper' | 'live'
  mode: 'paper' | 'live'
  envBackup: string
  stateBackup: string | null
  warnings: string[]
}

/** 전환 실패 — 전제 거부면 blockers 가 실린다 · 롤백까지 실패면 rollbackFailed(사유·백업 경로를 그대로 보이고 멈춘다). */
export interface ModeSwitchFail extends IpcError {
  blockers?: { id: ModeSwitchCheckId; reason: string }[]
  rollbackFailed?: boolean
}

/** 마지막 전환 시도의 결과. 저장·폴더 열기 같은 다른 동작이 지우지 않는다(롤백 실패면 백업 경로가 여기에만 있다). */
export type ModeSwitchOutcome = ModeSwitchOk | ModeSwitchFail

export interface SaveResult {
  ok: true
  saved: string[]
  cleared: string[]
  /** 저장은 됐지만 알려야 하는 것(예: KIS 호출 한도 상향). */
  warnings: string[]
}

function isIpcError(res: unknown): res is IpcError {
  return typeof res === 'object' && res !== null && 'error' in res
}

export interface UseSettings {
  env: EnvState | null
  loadError: string | null
  busy: boolean
  /** 마지막 액션의 실패 사유. 성공하면 null. */
  actionError: string | null
  /** 마지막 저장 결과(성공 안내·경고 표시용). */
  lastSave: SaveResult | null
  reload: () => Promise<void>
  save: (updates: Record<string, string | null>) => Promise<boolean>
  /** KIS 주소만 모의로 정리(모드 전환이 아니다 · 현재가 live 가 아닐 때만 부른다). */
  setPaperMode: () => Promise<boolean>
  /** 후보 GO-2 — 모드 전환. 전제 검사는 main 이 다시 한다. 진행 중 재호출은 무시한다. */
  switchMode: (target: 'paper' | 'live') => Promise<void>
  switchOutcome: ModeSwitchOutcome | null
  openDataFolder: () => Promise<void>
  chooseDataFolder: () => Promise<void>
  /**
   * PC 로그인 시 GUI 자동 실행(후보 AS-1). `null` = 아직 읽지 않음("확인 중…").
   * 폴링하지 않는다 — `refreshLoginItem()` 을 호출한 시점의 값만 담는다(R8-2).
   */
  loginItem: LoginItemReadResult | null
  refreshLoginItem: () => Promise<void>
  setLoginItem: (openAtLogin: boolean) => Promise<boolean>
}

export function useSettings(): UseSettings {
  const [env, setEnv] = useState<EnvState | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [lastSave, setLastSave] = useState<SaveResult | null>(null)
  const [loginItem, setLoginItemState] = useState<LoginItemReadResult | null>(null)

  const [switchOutcome, setSwitchOutcome] = useState<ModeSwitchOutcome | null>(null)
  const switching = useRef(false)

  const reload = useCallback(async () => {
    try {
      const res = await window.env.read()
      if (isIpcError(res)) {
        setLoadError(res.error)
        return
      }
      setLoadError(null)
      setEnv(res)
    } catch (e) {
      // 채널 호출 자체가 실패(preload 미로드 등). 삼키면 화면이 영구 로딩으로 남는다.
      setLoadError(`설정을 읽지 못했습니다: ${e instanceof Error ? e.message : String(e)}`)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  /** 공통 실행기 — 성공 여부를 boolean으로 돌려주고, 끝나면 항상 상태를 다시 읽는다. */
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
    async (updates: Record<string, string | null>) => {
      setLastSave(null)
      let result: SaveResult | null = null
      const ok = await run(async () => {
        const res = await window.env.save(updates)
        if (!isIpcError(res)) result = res
        return res
      })
      if (ok) setLastSave(result)
      return ok
    },
    [run],
  )

  const setPaperMode = useCallback(() => run(() => window.env.setMode('paper')), [run])

  const switchMode = useCallback(
    async (target: 'paper' | 'live') => {
      if (switching.current) return
      switching.current = true
      setBusy(true)
      setActionError(null)
      setLastSave(null)
      setSwitchOutcome(null)
      try {
        const res = await window.env.setMode(target)
        if (isIpcError(res)) setSwitchOutcome(res)
        else if (res.switched) setSwitchOutcome(res)
      } catch (e) {
        setSwitchOutcome({ error: e instanceof Error ? e.message : String(e), code: 500 })
      } finally {
        switching.current = false
        setBusy(false)
        await reload()
      }
    },
    [reload],
  )

  const openDataFolder = useCallback(async () => {
    await run(() => window.settings.openDataFolder())
  }, [run])

  const chooseDataFolder = useCallback(async () => {
    await run(() => window.settings.chooseDataFolder())
  }, [run])

  /** 폴링하지 않는다(R8-2) — 마운트 시 1회, `setLoginItem` 직후 다시 부른다. */
  const refreshLoginItem = useCallback(async () => {
    try {
      const res = await window.settings.loginItem()
      setLoginItemState(isIpcError(res) ? { state: 'unknown', reason: res.error } : res)
    } catch (e) {
      setLoginItemState({ state: 'unknown', reason: e instanceof Error ? e.message : String(e) })
    }
  }, [])

  const setLoginItem = useCallback(
    async (openAtLogin: boolean) => {
      // 이 액션만의 busy/actionError 를 쓰지 않고 공용 run()을 그대로 쓴다 — 성공/실패와
      // 무관하게 finally 에서 항상 refreshLoginItem() 을 부른다(R8-1 — 되읽은 값만 화면에
      // 남긴다).
      const ok = await run(() => window.settings.setLoginItem(openAtLogin))
      await refreshLoginItem()
      return ok
    },
    [run, refreshLoginItem],
  )

  return {
    env,
    loadError,
    busy,
    actionError,
    lastSave,
    reload,
    save,
    setPaperMode,
    switchMode,
    switchOutcome,
    openDataFolder,
    chooseDataFolder,
    loginItem,
    refreshLoginItem,
    setLoginItem,
  }
}
