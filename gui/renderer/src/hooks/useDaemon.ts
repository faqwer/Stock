import { useCallback, useEffect, useRef, useState } from 'react'

import { envModeView, startConfirmText, type KisModeView } from '../components/kisMode'
import type { PositionInfo } from '../shared/types/snapshot'

/**
 * Electron 데몬 제어·관측 훅.
 *
 * `frontend/src/hooks/useDaemon.ts`(웹 dev 전용)의 이관본이다. **필드·의미는 완전히
 * 동일**하고, 통신 수단만 `fetch('/api/local/...')`에서 `window.daemon.*()`(IPC)로
 * 바뀌었다. 원본의 `res.ok` 분기는 여기서 `'error' in res` 분기로 1:1 대응한다 —
 * IPC 핸들러는 절대 reject하지 않고 실패도 `{ error, code }` 객체로 resolve한다
 * (gui/main/preload.ts, gui/main/daemonControl.ts의 `guard()`).
 *
 * 원본과 달리 "제어 서버 없음 → status:null → 패널 숨김" 분기가 없다. Electron에서는
 * `window.daemon` 채널이 앱 수명 내내 존재하므로(gui/main/index.ts가 창을 띄우기 전에
 * registerDaemonControl을 등록) 그 케이스가 발생하지 않는다. `status`가 null인 유일한
 * 순간은 "아직 첫 조회가 끝나지 않음"뿐이다 — 컴포넌트 쪽에서 로딩으로 표시한다.
 *
 * 버튼 비활성 판정과 확인 대화상자 게이트가 **표시가 아니라 안전 규칙**이라 여기서 잠근다.
 * main의 409는 최종 방어선이지 1차 방어가 아니다.
 *
 * 폴링은 이 훅 **하나·5초**뿐이다(§4 결정 — push로 바꾸지 않는다). IPC라 네트워크 왕복이
 * 없고, KIS를 부르지 않고 로컬 파일만 읽으므로 어떤 한도도 건드리지 않는다.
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
  /** null이면 포지션 파일이 없음 — 오버레이 병합을 건너뛰고 스냅샷을 유지한다. 빈 배열로 바꾸지 않는다. */
  positions: PositionInfo[] | null
  totalUnrealizedPct: number
  positionsCount: number
  positionsUpdatedAt: string | null
  positionsSource: 'dryrun' | 'real'
  /** 오늘(KST) 기동 이력이 있을 때만 값이 있다. 없으면 장후 명령을 띄우지 않는다. */
  todayHeartbeat: { dryRun: boolean } | null
  /**
   * 자동 START(WORK-2026-08-18 U-2 · WORK-2026-09-23 AP) 상태.
   * `phase` 는 main(`buildAutoStart`)이 판정하는 단일 열거값이다 — 렌더러는 그리기만
   * 한다(CLAUDE.md `AH` 축과 같은 결 — 판정을 렌더러에서 되짚지 않는다).
   *
   * - `NONE` — 배지 없음(휴장일 · 아직 차례가 아님)
   * - `DEFERRED` — 설계대로 지연 중, 끝나면 자동 기동(중립 안내 · 수동 기동 지시 금지)
   * - `STARTED` — 오늘 이미 데몬이 떴다(자동·수동 무관, 배지 없음)
   * - `NOT_STARTED` — 오늘 슬롯이 발화했으나 기동하지 못했다(경고 + `notStartedReason`)
   * - `MISSED` — 슬롯 분이 끝났는데 발화도 지연도 기동도 없다 = 진짜 놓침(경고)
   *
   * ⛔ **주석에도 시각 리터럴을 적지 마라.** `triggerTime`·`deferDeadline` 은 main 의
   * `AUTO_START_TIMES[0]`·`AUTO_START_DEFER_DEADLINE_MIN` 하나가 소유하고 실제로
   * 움직였다(AG §2.7.2). 사본은 조용히 낡는다 — 화면이 거짓말을 한다.
   */
  autoStart: {
    triggerTime: string
    deferDeadline: string
    phase: 'NONE' | 'DEFERRED' | 'STARTED' | 'NOT_STARTED' | 'MISSED'
    notStartedReason: string | null
  }
  serverTime: string
  /** running:false일 때도 채워진다 — 자식이 즉시 죽었을 때 원인을 보여줘야 한다. */
  logTail: string[]
}

export interface IpcError {
  error: string
  code: 400 | 409 | 500
}

const POLL_MS = 5000

export interface UseDaemon {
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

function isIpcError(res: unknown): res is IpcError {
  return typeof res === 'object' && res !== null && 'error' in res
}

export function useDaemon(): UseDaemon {
  const [status, setStatus] = useState<DaemonStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  // 폴링 오류와 액션 오류를 분리한다. 한 상태를 공유하면 run()의 finally가 부르는
  // refresh()가 방금 설정한 실패 사유를 즉시 지워, 버튼을 눌러도 화면에 아무 변화가
  // 없는 것처럼 보인다(409 "외부 데몬 가동 중" 등이 통째로 사라진다).
  const [pollError, setPollError] = useState<string | null>(null)
  // 폴링 응답이 액션 직후의 상태를 덮어쓰지 않게, 요청 중에는 갱신을 건너뛴다.
  const busyRef = useRef(false)

  const refresh = useCallback(async () => {
    try {
      const res = await window.daemon.status()
      if (isIpcError(res)) {
        // main에서 상태 조립 중 예외(code:500). 화면이 깜빡이며 비는 것보다 마지막으로
        // 알려진 상태를 유지하는 편이 오독을 줄인다 — status는 건드리지 않는다.
        setPollError(`상태 조회 실패: ${res.error}`)
        return
      }
      setPollError(null)
      setStatus(res)
    } catch (e) {
      // 채널 호출 자체가 실패한 경우(preload 미로드로 window.daemon이 undefined, invoke reject 등).
      // 삼키면 status가 영구히 null로 남아 세 버튼이 !!status 게이트에 잠긴 채
      // "상태 조회 중…"만 표시된다 — 데몬을 띄울 유일한 표면이 사유 없이 막힌다.
      setPollError(`상태 조회 실패: ${e instanceof Error ? e.message : String(e)}`)
    }
  }, [])

  useEffect(() => {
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

  const run = useCallback(
    async (fn: () => Promise<unknown>) => {
      setBusy(true)
      busyRef.current = true
      setActionError(null)
      try {
        const res = await fn()
        // 조용한 실패를 만들지 않는다. 사유를 패널에 그대로 띄운다.
        if (isIpcError(res)) setActionError(res.error)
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
      await run(async () => {
        if (!dryRun) {
          // 실제 주문이 나간다. 확인 없이 띄우지 않는다 — 어느 계좌인지는 누른 순간의 .env 로 말한다
          // (화면이 들고 있는 값은 낡았을 수 있고, main 은 이 시점의 .env 모드로 띄운다). 못 읽으면 불명이라고 적는다.
          let view: KisModeView = 'unknown'
          try {
            const env = await window.env.read()
            if (!isIpcError(env)) view = envModeView(env)
          } catch {}
          if (!window.confirm(startConfirmText(view))) return undefined
        }
        return window.daemon.start(dryRun)
      })
    },
    [run],
  )

  const stop = useCallback(async () => {
    const pending = status?.pendingCount ?? 0
    const ok = window.confirm(
      '데몬을 정지합니다. 진행 중인 tick 을 마치고 내려갑니다(최대 30초).' +
        (pending > 0
          ? `\n\n⚠️ 미체결 주문 ${pending}건 — 정지하면 취소 요청이 나가지 않습니다.`
          : ''),
    )
    if (!ok) return
    await run(() => window.daemon.stop())
  }, [run, status?.pendingCount])

  // ---- 버튼 게이트 (안전 규칙) ----
  let blockReason: string | null = null
  if (!status) blockReason = '상태 조회 중…'
  else if (busy) blockReason = '요청 처리 중…'
  else if (status.startBlocked) blockReason = status.startBlocked.detail
  else if (status.owner === 'external') blockReason = `외부 데몬 가동 중 (pid ${status.pid})`
  else if (status.running) blockReason = '이미 가동 중'

  const canStart = !!status && !busy && !status.startBlocked && !status.running
  // 정지는 **자기 자식일 때만**. 외부 데몬은 pid 재사용 위험 때문에 건드리지 않는다.
  const canStop = !!status && !busy && status.running && status.owner === 'gui'

  // 액션 사유가 우선한다 — 방금 누른 버튼의 결과가 배경 폴링 오류에 가려지면 안 된다.
  return {
    status,
    busy,
    actionError: actionError ?? pollError,
    canStart,
    canStop,
    blockReason,
    start,
    stop,
  }
}
