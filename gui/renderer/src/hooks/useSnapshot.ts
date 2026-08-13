import { useEffect, useState } from 'react'

import type { Snapshot } from '../shared/types/snapshot'

/**
 * `frontend/src/hooks/useSnapshot.ts`(웹 전용)의 Electron 대체 훅.
 *
 * 웹은 `fetch('state/snapshot.json')`으로 정적 파일을 받지만, Electron 렌더러는
 * `loadFile()`로 연 빌드 산출물이라 그 방식이 통하지 않는다(§WORK-2026-08-05-electron-gui
 * 아키텍처 결정 4 — `state:snapshot` IPC). `window.snapshot.read()`가 매 호출마다
 * main에서 **데이터 루트**의 `state/snapshot.json`을 다시 읽어 돌려준다(단계 2.5 S1에서
 * 코드 루트의 `frontend/public/state/`에서 옮겼다 — 설치본에는 `frontend/`가 없다).
 *
 * **폴링 주기: 5초.** 원본(웹)의 30초는 `fetch` 네트워크 왕복 비용을 감안한 값이었다.
 * IPC는 로컬 파일 읽기라 그 비용이 없고, 이미 `useDaemon`이 5초 틱으로 돌고 있어
 * 주기를 맞추면 "장중 실시간처럼 보이는 오버레이(포지션)"와 "스냅샷 나머지 필드"의
 * 갱신 체감 지연 차이를 줄인다. 성능 이유로 30초를 유지할 필요가 없다(YAGNI).
 *
 * `null` = 파일 부재(§IPC 계약). 빈 스냅샷으로 대체하지 않고 기존 에러 표시(App.tsx의
 * "스냅샷 로드 실패" + settle-day 안내)를 그대로 재사용한다 — 부재도 "지금 못 불러왔다"는
 * 점에서 사용자가 취할 조치(스크립트 실행)가 동일하기 때문이다.
 */

export type SnapshotState =
  | { status: 'loading' }
  | { status: 'ready'; data: Snapshot; loadedAt: Date }
  | { status: 'error'; message: string }

const POLL_MS = 5000

/** guard()가 예외를 삼키지 못한 극히 드문 경우를 대비한 방어(§보고 — 계약상 발생하지 않음). */
function isErrorShape(v: unknown): v is { error: string } {
  return typeof v === 'object' && v !== null && 'error' in v
}

export function useSnapshot(): SnapshotState {
  const [state, setState] = useState<SnapshotState>({ status: 'loading' })

  useEffect(() => {
    let cancelled = false

    const load = async () => {
      try {
        const res = await window.snapshot.read()
        if (cancelled) return
        if (res === null) {
          setState({
            status: 'error',
            message: '스냅샷 파일이 없습니다 (데이터 폴더의 state/snapshot.json)',
          })
          return
        }
        if (isErrorShape(res)) {
          setState({ status: 'error', message: `스냅샷 조회 실패: ${res.error}` })
          return
        }
        setState({ status: 'ready', data: res, loadedAt: new Date() })
      } catch (e) {
        if (!cancelled) {
          setState({ status: 'error', message: e instanceof Error ? e.message : String(e) })
        }
      }
    }

    load()
    const id = window.setInterval(load, POLL_MS)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [])

  return state
}
