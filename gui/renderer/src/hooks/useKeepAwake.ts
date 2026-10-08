import { useCallback, useEffect, useState } from 'react'

import type { IpcError } from './useDaemon'
import type { KeepAwakeStatus } from '../types/daemon'

/**
 * 거래일 절전 방지 상태(후보 AY). 판정은 main(`keepAwake.ts`)이 소유한다 — 여기는 그리기만 한다.
 * 60초 폴링 — 창 경계·장후 패스 완료로 상태가 바뀌고, 아침 절전 배지는 복귀 직후 떠야 한다.
 */
export interface UseKeepAwake {
  status: KeepAwakeStatus | null
  loadError: string | null
  /** 켜기/끄기 실패 — 되읽기 성공이 이 오류를 지우지 않는다(실패가 조용히 사라지지 않게). */
  actionError: string | null
  busy: boolean
  setEnabled: (enabled: boolean) => Promise<void>
}

const POLL_MS = 60_000

function isIpcError(res: unknown): res is IpcError {
  return typeof res === 'object' && res !== null && 'error' in res
}

export function useKeepAwake(): UseKeepAwake {
  const [status, setStatus] = useState<KeepAwakeStatus | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    try {
      const res = await window.settings.keepAwake()
      if (isIpcError(res)) setLoadError(res.error)
      else {
        setStatus(res)
        setLoadError(null)
      }
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  useEffect(() => {
    void refresh()
    const id = setInterval(() => void refresh(), POLL_MS)
    return () => clearInterval(id)
  }, [refresh])

  const setEnabled = useCallback(
    async (enabled: boolean) => {
      setBusy(true)
      setActionError(null)
      try {
        const res = await window.settings.setKeepAwake(enabled)
        if (isIpcError(res)) setActionError(res.error)
      } catch (e) {
        setActionError(e instanceof Error ? e.message : String(e))
      } finally {
        // 성공·실패와 무관하게 되읽은 값만 화면에 남긴다.
        await refresh()
        setBusy(false)
      }
    },
    [refresh],
  )

  return { status, loadError, actionError, busy, setEnabled }
}
