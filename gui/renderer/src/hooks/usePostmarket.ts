import { useCallback, useEffect, useRef, useState } from 'react'

import type { IpcError } from './useDaemon'

/**
 * 장후 정산 패스 훅 (후보 Y-5).
 *
 * **버튼은 복구 경로다.** 정상 경로는 GUI 타이머(거래일 15:50~22:00 창)이고, 이 훅은 그
 * 패스가 실패했거나 창 밖에서 다시 돌려야 할 때 쓴다 — `settle-day`·`core-monthly` 에는
 * 버튼이 없어 설치본 사용자가 `STOCK_ROOT` 를 손으로 걸어야 했다(`rollover.ts` 를 만든
 * 바로 그 문제).
 *
 * **`dryRun` 을 렌더러가 정하지 않는다.** main 이 오늘 하트비트에서 읽는다 — `run()` 에
 * 인자가 없는 이유다. 모드를 화면이 지정할 수 있으면 짝 맞추기 가드가 통째로 무의미해진다.
 *
 * 상태는 실행 전후로만 다시 읽는다 — 자동 패스는 20초 타이머가 돌리므로 화면이 놓칠 수
 * 있으나, 이 카드는 "지금 눌러도 되는가" 를 말하는 자리이고 판정은 main 이 한 번 더 한다.
 */

/** `gui/main/postmarket.ts` 의 마커·응답 계약. 스키마의 단일 출처는 그쪽이고 여기는 반영이다. */
export type PostmarketStepResult = 'ok' | 'alert' | 'already' | 'failed' | 'skipped'

export interface PostmarketMarker {
  date: string
  dryRun: boolean | null
  startedAt: string
  finishedAt: string | null
  steps: { settle: PostmarketStepResult; rollover: PostmarketStepResult; core: PostmarketStepResult }
  trigger: 'auto' | 'manual'
}

export interface PostmarketResponse {
  ok: boolean
  result: 'done' | 'busy' | 'blocked'
  reason?: string
}

export interface PostmarketStatus {
  marker: PostmarketMarker | null
  running: boolean
  /** null = 오늘 데몬 기동 이력 없음 → 실행 불가(모드를 추측하지 않는다). */
  todayDryRun: boolean | null
}

export interface UsePostmarket {
  status: PostmarketStatus | null
  busy: boolean
  actionError: string | null
  run(): Promise<void>
}

function isIpcError(v: unknown): v is IpcError {
  return typeof v === 'object' && v !== null && 'error' in v
}

export function usePostmarket(): UsePostmarket {
  const [status, setStatus] = useState<PostmarketStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const busyRef = useRef(false)

  const refresh = useCallback(async () => {
    try {
      const res = await window.postmarket.status()
      if (!isIpcError(res)) setStatus(res)
    } catch {
      // 상태 조회 실패는 화면을 막지 않는다 — 버튼은 main 이 어차피 한 번 더 검사한다.
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const run = useCallback(async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setActionError(null)
    try {
      const res = await window.postmarket.run()
      if (isIpcError(res)) {
        setActionError(res.error)
        return
      }
      // 결과 표시는 `status.marker`(실행 뒤 refresh)가 소유한다 — 응답 사본을 따로 들지 않는다.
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
  }, [refresh])

  return { status, busy, actionError, run }
}
