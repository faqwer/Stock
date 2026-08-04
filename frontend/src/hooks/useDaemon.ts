import { useCallback, useEffect, useRef, useState } from 'react'

import type { PositionInfo } from '../types/snapshot'

/**
 * 로컬 데몬 제어·관측 훅.
 *
 * 버튼 비활성 판정과 확인 대화상자 게이트가 **표시가 아니라 안전 규칙**이라 여기서 잠근다.
 * 서버의 409는 최종 방어선이지 1차 방어가 아니다.
 *
 * 폴링은 이 훅 **하나·5초**뿐이다. 엔드포인트를 나누어 타이머를 늘리지 않는다.
 * KIS를 부르지 않고 로컬 파일만 읽으므로 어떤 한도도 건드리지 않는다.
 */

export interface DaemonStatus {
  running: boolean
  owner: 'gui' | 'external' | null
  pid: number | null
  /** null이면 모드 불명(외부 기동 + 하트비트 불일치). 추측해 채우지 않는다. */
  dryRun: boolean | null
  mode: string | null
  startedAt: string | null
  lastTickAt: string | null
  heartbeatStale: boolean
  pendingCount: number
  startBlocked: { reason: string; detail: string } | null
  lastExit: { code: number | null; signal: string | null; at: string } | null
  /** null이면 포지션 파일이 없음 — 오버레이 병합을 건너뛰고 스냅샷을 유지한다(§C-3). */
  positions: PositionInfo[] | null
  totalUnrealizedPct: number
  positionsCount: number
  positionsUpdatedAt: string | null
  positionsSource: 'dryrun' | 'real'
  /** 오늘(KST) 기동 이력이 있을 때만 값이 있다. 없으면 장후 명령을 띄우지 않는다. */
  todayHeartbeat: { dryRun: boolean } | null
  serverTime: string
  logTail: string[]
}

const POLL_MS = 5000

export interface UseDaemon {
  /** null이면 제어 서버 없음(배포본·dev 미가동) — 패널을 통째로 숨긴다. */
  status: DaemonStatus | null
  busy: boolean
  actionError: string | null
  canStart: boolean
  canStop: boolean
  /** 버튼이 비활성인 이유. 활성이면 null. */
  blockReason: string | null
  start: (dryRun: boolean) => Promise<void>
  stop: () => Promise<void>
}

export function useDaemon(): UseDaemon {
  const [status, setStatus] = useState<DaemonStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  // 폴링 응답이 액션 직후의 상태를 덮어쓰지 않게, 요청 중에는 갱신을 건너뛴다.
  const busyRef = useRef(false)

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/local/status', { cache: 'no-store' })
      if (!res.ok) throw new Error(String(res.status))
      setStatus((await res.json()) as DaemonStatus)
    } catch {
      // 배포본에서는 이 엔드포인트가 **존재하지 않는 것이 정상**이다.
      // 오류 배너를 띄우지 않고 패널을 숨긴다.
      setStatus(null)
    }
  }, [])

  useEffect(() => {
    // 배포본에는 이 엔드포인트가 존재하지 않는다(§A-2). 폴링조차 하지 않는다 —
    // 5초마다 404를 내는 것은 낭비이고 콘솔을 더럽힌다. DEV는 빌드 시 false로 치환된다.
    if (!import.meta.env.DEV) return

    let cancelled = false
    const tick = async () => {
      if (cancelled || busyRef.current) return
      await refresh()
    }
    tick()
    const id = window.setInterval(tick, POLL_MS)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [refresh])

  const post = useCallback(
    async (path: string, body?: unknown) => {
      setBusy(true)
      busyRef.current = true
      setActionError(null)
      try {
        const res = await fetch(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Local-Control': '1' },
          body: JSON.stringify(body ?? {}),
        })
        const data = await res.json().catch(() => null)
        if (!res.ok) throw new Error(data?.error ?? `요청 실패 (${res.status})`)
      } catch (e) {
        // 조용한 실패를 만들지 않는다. 사유를 패널에 그대로 띄운다.
        setActionError(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
        busyRef.current = false
        await refresh()
      }
    },
    [refresh],
  )

  const start = useCallback(
    async (dryRun: boolean) => {
      if (!dryRun) {
        // paper는 실제 모의계좌 주문이 나간다. 확인 없이 띄우지 않는다.
        const ok = window.confirm(
          '모의(paper) 모드로 데몬을 기동합니다.\n\n' +
            '실제 모의계좌 주문이 나갑니다.\n' +
            '대시보드를 닫아도 데몬은 계속 동작합니다.',
        )
        if (!ok) return
      }
      await post('/api/local/daemon/start', { dryRun })
    },
    [post],
  )

  const stop = useCallback(async () => {
    const pending = status?.pendingCount ?? 0
    const ok = window.confirm(
      '데몬을 정지합니다. 즉시 종료됩니다.' +
        (pending > 0
          ? `\n\n⚠️ 미체결 주문 ${pending}건 — 정지하면 취소 요청이 나가지 않습니다.`
          : ''),
    )
    if (!ok) return
    await post('/api/local/daemon/stop')
  }, [post, status?.pendingCount])

  // ---- 버튼 게이트 (안전 규칙) ----
  let blockReason: string | null = null
  if (!status) blockReason = '제어 서버에 연결되지 않았습니다.'
  else if (busy) blockReason = '요청 처리 중…'
  else if (status.startBlocked) blockReason = status.startBlocked.detail
  else if (status.owner === 'external') blockReason = `외부 데몬 가동 중 (pid ${status.pid})`
  else if (status.running) blockReason = '이미 가동 중'

  const canStart = !!status && !busy && !status.startBlocked && !status.running
  // 정지는 **자기 자식일 때만**. 외부 데몬은 pid 재사용 위험 때문에 건드리지 않는다.
  const canStop = !!status && !busy && status.running && status.owner === 'gui'

  return { status, busy, actionError, canStart, canStop, blockReason, start, stop }
}
