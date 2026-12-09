import { useCallback, useEffect, useRef, useState } from 'react'

import type { IpcError } from './useDaemon'

/**
 * 장후 정산 패스 훅 (후보 Y-5).
 *
 * **버튼은 복구 경로다.** 정상 경로는 GUI 타이머(거래일 15:50~22:00 창)이고, 이 훅은 그
 * 패스가 실패했거나 창 밖에서 다시 돌려야 할 때 쓴다 — `settle-day`·`kis-master` 에는
 * 버튼이 없어 설치본 사용자가 `STOCK_ROOT` 를 손으로 걸어야 했다(`rollover.ts` 를 만든
 * 바로 그 문제).
 *
 * **`dryRun` 을 렌더러가 정하지 않는다.** main 이 오늘 하트비트에서 읽는다 — `run()` 에
 * 인자가 없는 이유다. 모드를 화면이 지정할 수 있으면 짝 맞추기 가드가 통째로 무의미해진다.
 *
 * **폴링한다(`usePremarket.ts` 와 같은 골격).** GUI 는 15:50 창 전부터 떠 있을 수 있고, 자동
 * 패스는 GUI 의 20초 타이머가 스스로 돌린다 — 버튼을 누르지 않아도 `steps`(정산·재배치·월간 보유 편성·
 * 동기화)가 바뀐다. 실행 전후로만 다시 읽으면 자동 패스가 끝나도 카드가 그 결과를 반영하지
 * 못한다(리뷰 차단 `bug:` — 특히 `steps.sync` 가 낡은 채 남는다).
 */

/** `gui/main/postmarket.ts` 의 마커·응답 계약. 스키마의 단일 출처는 그쪽이고 여기는 반영이다. */
export type PostmarketStepResult = 'ok' | 'alert' | 'already' | 'failed' | 'skipped'

export interface PostmarketMarker {
  date: string
  dryRun: boolean | null
  startedAt: string
  finishedAt: string | null
  steps: {
    settle: PostmarketStepResult
    /** 주도주 L1 판정(DN-8 R5 · 정산 뒤 · 재배치 앞). 옛 마커는 main 이 `skipped` 로 읽어 보낸다. */
    leader: PostmarketStepResult
    rollover: PostmarketStepResult
    /** 종목마스터 갱신(후보 EU ① · 옛 `core` 월간 보유 편성 자리). 옛 마커는 main 이 `skipped` 로 읽어 보낸다. */
    master: PostmarketStepResult
    /** 상태 동기화(후보 AU R4-2). `alert` = exit 2(충돌 묶음만 무변경) · `skipped` = 미설정 등 미실행. */
    sync: PostmarketStepResult
  }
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

/** `usePremarket.ts` 와 같은 값. */
const POLL_MS = 20_000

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
