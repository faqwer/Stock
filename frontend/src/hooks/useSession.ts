import { useCallback, useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import type { Connection } from '../lib/config'
import { getSupabase } from '../lib/supabase'

/**
 * Supabase Auth 세션 상태(§3.2).
 *
 * `loading` 단계가 필요한 이유: 매직링크로 돌아온 직후 `detectSessionInUrl`이 fragment를
 * 비동기로 교환한다. 그 사이를 `signed-out`으로 보면 화면이 온보딩으로 한 번 튀었다가
 * 메인으로 다시 돌아온다.
 */

export type SessionStatus = 'loading' | 'signed-in' | 'signed-out'

export interface SessionState {
  status: SessionStatus
  session: Session | null
  email: string | null
}

export function useSession(conn: Connection | null): SessionState & { signOut: () => Promise<void> } {
  const [state, setState] = useState<SessionState>({
    status: conn ? 'loading' : 'signed-out',
    session: null,
    email: null,
  })

  const url = conn?.url ?? null
  const anon = conn?.anon ?? null

  useEffect(() => {
    if (!url || !anon) {
      setState({ status: 'signed-out', session: null, email: null })
      return
    }

    // conn이 바뀌어 다시 들어온 경우에도 loading으로 접는다 — 초기화자는 첫 마운트에만
    // 도는데, 그 상태로 두면 세션 확립 중 온보딩 화면이 한 번 번쩍인다.
    setState({ status: 'loading', session: null, email: null })

    const client = getSupabase({ url, anon })
    let alive = true

    const apply = (session: Session | null) => {
      if (!alive) return
      setState({
        status: session ? 'signed-in' : 'signed-out',
        session,
        email: session?.user?.email ?? null,
      })
    }

    client.auth
      .getSession()
      .then(({ data }) => apply(data.session))
      // 조회 자체가 실패하면(잘못된 URL 등) 세션 없음으로 접는다 — 온보딩이 원인을 묻는다.
      .catch(() => apply(null))

    // 만료·갱신·다른 탭의 로그아웃까지 여기로 들어온다.
    const { data: sub } = client.auth.onAuthStateChange((_event, session) => apply(session))

    return () => {
      alive = false
      sub.subscription.unsubscribe()
    }
  }, [url, anon])

  const signOut = useCallback(async () => {
    if (!url || !anon) return
    await getSupabase({ url, anon }).auth.signOut()
  }, [url, anon])

  return { ...state, signOut }
}
