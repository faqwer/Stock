import { useCallback, useEffect, useRef, useState } from 'react'

import type { IpcError } from './useDaemon'

/**
 * 상태 동기화 배지·수동 채택 훅 (후보 AU R4-3·R4-5).
 *
 * **판정은 여기 없다.** `gui/main/sync.ts` 가 `state/sync-last.json` 을 판독 전용으로
 * 반영할 뿐이고, 이 훅은 그 값을 그대로 옮긴다 — 스키마의 단일 출처는
 * `scripts/sync-state.mjs::recordLast` 다.
 *
 * `adopt()` 는 충돌 배지의 두 버튼 전용이다. **누르기 전에 차이 보고(`conflicts`)를 화면에
 * 먼저 펼쳐 보이는 것은 이 훅의 일이 아니다** — 소비자(컴포넌트)가 `status.last.conflicts` 를
 * 직접 렌더한 뒤에만 버튼을 보여야 한다(R4-5 · 보고 없이 방향만 고르게 하지 않는다).
 *
 * **폴링한다(`usePremarket.ts` 와 같은 골격).** GUI 는 장전 브리핑 1단계 전부터 떠 있을 수
 * 있고, 그 1단계·장후 4단계가 `state/sync-last.json` 을 **그동안** 새로 쓴다 — 마운트 때 1회만
 * 읽으면 배지가 하루 종일 "오늘 동기화 없음" 에 머물고 충돌 보고·버튼이 뜨지 않는다(리뷰 차단 `bug:`).
 */

export type SyncResult = 'synced' | 'unchanged' | 'conflict' | 'unconfigured' | 'remote-live' | 'failed'

/** `gui/main/sync.ts::SyncLastFile` 과 정합. */
export interface SyncLast {
  date: string
  at: string
  result: SyncResult
  summary: string
  conflicts: string[]
  adoptable: boolean
}

export interface SyncStatus {
  last: SyncLast | null
}

export type SyncAdoptResult = 'done' | 'alert' | 'skipped' | 'failed' | 'busy'

export interface SyncAdoptResponse {
  ok: boolean
  result: SyncAdoptResult
  reason?: string
  exitCode?: number | null
  output?: string[]
}

export interface UseSync {
  status: SyncStatus | null
  busy: boolean
  actionError: string | null
  lastOutput: string[] | null
  adopt(direction: 'remote' | 'local'): Promise<void>
  /** `--sync` 단독 수동 실행(BT-2 R4). 방향을 고르지 않는다. */
  syncNow(): Promise<void>
}

/** `usePremarket.ts` 와 같은 값 — 브리핑 1단계·장후 4단계 사이 간격보다 훨씬 짧으면 된다. */
const POLL_MS = 20_000

function isIpcError(v: unknown): v is IpcError {
  return typeof v === 'object' && v !== null && 'error' in v
}

export function useSync(): UseSync {
  const [status, setStatus] = useState<SyncStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [lastOutput, setLastOutput] = useState<string[] | null>(null)
  const busyRef = useRef(false)

  const refresh = useCallback(async () => {
    try {
      const res = await window.sync.status()
      if (!isIpcError(res)) setStatus(res)
    } catch {
      // 배지 조회 실패는 화면을 막지 않는다 — 버튼은 main이 어차피 한 번 더 검사한다.
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const tick = async () => {
      if (cancelled) return
      await refresh()
    }
    void tick()
    const id = window.setInterval(tick, POLL_MS)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [refresh])

  const runAction = useCallback(
    async (call: () => Promise<SyncAdoptResponse | IpcError>) => {
      if (busyRef.current) return
      busyRef.current = true
      setBusy(true)
      setActionError(null)
      try {
        const res = await call()
        if (isIpcError(res)) {
          setActionError(res.error)
          return
        }
        setLastOutput(res.output ?? null)
        if (!res.ok) {
          setActionError(res.reason ?? (res.result === 'busy' ? '이미 실행 중입니다.' : '실행하지 못했습니다.'))
        }
      } catch (e) {
        setActionError(e instanceof Error ? e.message : String(e))
      } finally {
        busyRef.current = false
        setBusy(false)
        await refresh()
      }
    },
    [refresh],
  )

  const adopt = useCallback(
    (direction: 'remote' | 'local') => runAction(() => window.sync.adopt(direction)),
    [runAction],
  )
  const syncNow = useCallback(() => runAction(() => window.sync.now()), [runAction])

  return { status, busy, actionError, lastOutput, adopt, syncNow }
}
