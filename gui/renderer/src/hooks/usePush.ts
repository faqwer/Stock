import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * 웹 스냅샷 푸시 훅 (Electron 전용, IPC `web:push` / `web:pushStatus`).
 *
 * `gui/main/webPush.ts`가 소유한 응답 계약을 그대로 옮긴다 — 타입의 단일 출처는 main이지만
 * (§renderer는 main을 import할 수 없다) 여기서 값으로도 다시 선언한다.
 *
 * 폴링은 `useDaemon`과 같은 5초다(§스펙 "기존 5초 틱에 묶어도 무방"). 별도 훅으로 나눈 이유는
 * `daemonControl.ts`/`webPush.ts`가 main에서 이미 분리돼 있는 것과 대칭을 맞추기 위해서다 —
 * 하나의 useEffect에 두 폴링을 억지로 합치면 재시도·에러 상태가 서로 얽힌다.
 *
 * **W-4(조용한 실패 금지)를 지키는 핵심 설계:**
 * - `status.lastResult`(= `pushStatus()`가 돌려주는 값)는 main이 `busy`·`blocked`를
 *   절대 기록하지 않는 필드다(§webPush.ts `pushSnapshot` — 두 경우 모두 `running=true`가 되기
 *   *전에* early return한다). 즉 이 훅의 소비자는 `status.lastResult.result`가 항상
 *   `pushed|unchanged|settle-failed|git-failed` 중 하나임을 전제해도 된다 — "직전 시도 결과"
 *   패널이 `busy`/`blocked`로 덮이는 일이 없다.
 * - `busy`·`blocked`는 **클릭의 직접 응답**으로만 온다. 그 즉시성 정보는 `actionError`에
 *   실어 보여주되(재시도 유도), `status.lastResult`와는 분리된 채로 남긴다.
 */

export type PushResult =
  | 'pushed'
  | 'unchanged'
  | 'settle-failed'
  | 'git-failed'
  | 'busy'
  | 'blocked'
  // W-7: 스냅샷 외 파일을 건드린 미푸시 로컬 커밋이 있어 중단. push는 브랜치 단위라
  // 그대로 밀면 사용자가 요청한 적 없는 커밋까지 공개 리포로 나간다.
  | 'unpushed-commits'

export interface PushResponse {
  ok: boolean
  result: PushResult
  at?: string
  commit?: string
  stage?: 'settle' | 'add' | 'diff' | 'commit' | 'push'
  exitCode?: number | null
  stderrTail?: string[]
  reason?: string
}

export interface PushStatus {
  running: boolean
  lastPushAt: string | null
  lastResult: PushResponse | null
  staleToday: boolean
}

const POLL_MS = 5000

export interface UsePush {
  status: PushStatus | null
  busy: boolean
  /** 상태 조회·클릭 실패 사유(busy·blocked의 즉시 안내 포함). 조용히 삼키지 않는다. */
  actionError: string | null
  push: () => Promise<void>
}

function isIpcError(res: unknown): res is { error: string } {
  return typeof res === 'object' && res !== null && 'error' in res
}

export function usePush(): UsePush {
  const [status, setStatus] = useState<PushStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  // 폴링 오류와 액션 오류를 분리한다. 한 상태를 공유하면 push()의 finally가 부르는
  // refresh()가 방금 설정한 busy·blocked 안내를 즉시 지운다 — 버튼 비활성 판정은 5초
  // 폴링 값이라 그 창에서 클릭이 통과하는데, 안내까지 사라지면 클릭이 통째로 무반응이 된다.
  const [pollError, setPollError] = useState<string | null>(null)
  // 폴링 응답이 클릭 직후의 화면을 덮어쓰지 않게, 요청 중에는 조회를 건너뛴다(useDaemon과 동일).
  const busyRef = useRef(false)

  const refresh = useCallback(async () => {
    try {
      const res = await window.web.pushStatus()
      if (isIpcError(res)) {
        setPollError(`푸시 상태 조회 실패: ${res.error}`)
        return
      }
      setPollError(null)
      setStatus(res as PushStatus)
    } catch (e) {
      setPollError(`푸시 상태 조회 실패: ${e instanceof Error ? e.message : String(e)}`)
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

  const push = useCallback(async () => {
    setBusy(true)
    busyRef.current = true
    setActionError(null)
    try {
      const res = await window.web.push()
      if (isIpcError(res)) {
        setActionError(res.error)
      } else {
        const r = res as PushResponse
        // busy·blocked만 여기서 즉시 안내한다. pushed·unchanged·settle-failed·git-failed는
        // main이 이미 lastResult에 기록했으므로 아래 refresh() 이후 status.lastResult 패널
        // 하나로만 보여준다 — 같은 결과를 actionError와 패널 두 곳에 어긋나게 중복 표시하지 않는다.
        if (r.result === 'busy') {
          setActionError('다른 웹 갱신이 진행 중입니다. 잠시 후 다시 시도하세요.')
        } else if (r.result === 'blocked') {
          setActionError(r.reason ?? '웹 갱신이 차단되었습니다.')
        }
      }
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      busyRef.current = false
      await refresh()
    }
  }, [refresh])

  // 액션 사유가 우선한다 — 방금 누른 버튼의 결과가 배경 폴링 오류에 가려지면 안 된다.
  return { status, busy, actionError: actionError ?? pollError, push }
}
