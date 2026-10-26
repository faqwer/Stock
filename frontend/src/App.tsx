import { useCallback, useState } from 'react'
import { useSession } from './hooks/useSession'
import { useTheme } from './hooks/useTheme'
import { clearConnection, loadConnection, saveConnection, type Connection } from './lib/config'
import { getSupabase, resetSupabase } from './lib/supabase'
import { Intro } from './components/Intro'
import { Main } from './routes/Main'
import { Onboarding } from './routes/Onboarding'
import styles from './App.module.css'

/**
 * 화면 게이트 — 연결 정보 → 세션 → 메인.
 *
 * **URL 라우팅을 쓰지 않는다.** fragment는 QR payload(`#url=…&anon=…`)와 매직링크 토큰이
 * 이미 쓰고 있고, 경로 라우팅은 정적 배포에서 rewrite 설정을 요구한다. 조회 전용 화면 몇 개에
 * 그 둘 중 하나를 끌어들일 이유가 없다 — 상태로만 가른다(§6.2에서 designer 재량).
 */
/**
 * ★ 시작 인트로는 화면 **옆에** 얹는다 — 화면(훅·세션·폴링)은 처음부터 마운트되고 인트로는 시각 레이어일 뿐이다.
 *   `{introDone && <화면/>}` 형태로 되돌리지 마라(G-AT3 ⓕ).
 */
export default function App({ initialNotice }: { initialNotice: string | null }) {
  return (
    <>
      <AppScreen initialNotice={initialNotice} />
      <Intro />
    </>
  )
}

function AppScreen({ initialNotice }: { initialNotice: string | null }) {
  const { theme, setTheme } = useTheme()
  const [conn, setConn] = useState<Connection | null>(loadConnection)
  const [notice, setNotice] = useState<string | null>(initialNotice)
  const { status, email, signOut } = useSession(conn)

  const handleConnect = useCallback((next: Connection) => {
    saveConnection(next)
    // 저장 시 정규화(끝 슬래시 제거 등)가 걸리므로 저장된 값을 다시 읽는다.
    setConn(loadConnection())
    setNotice(null)
  }, [])

  const handleReset = useCallback(async () => {
    // ★ 연결 정보만 지우면 Supabase auth 세션(`sb-<ref>-auth-token`)이 localStorage에
    //   그대로 남는다 — 같은 프로젝트를 다시 연결하는 순간 매직링크 없이 세션이 부활한다.
    //   "지웠다"는 화면을 보여준 뒤 그러면 안 된다.
    //   `scope:'local'`인 이유: 목적은 이 기기의 흔적 제거이고, 서버 왕복이 실패해도
    //   로컬 정리는 끝나야 한다.
    if (conn) {
      try {
        await getSupabase(conn).auth.signOut({ scope: 'local' })
      } catch {
        // 무시한다 — 아래 정리가 본체다.
      }
    }
    clearConnection()
    resetSupabase()
    setConn(null)
    setNotice(null)
  }, [conn])

  const dismissNotice = useCallback(() => setNotice(null), [])

  // 매직링크로 돌아온 직후 세션 교환이 끝나기 전 — 온보딩으로 튀었다 돌아오지 않게 붙잡는다.
  if (conn !== null && status === 'loading') {
    return <div className={styles.loading}>불러오는 중…</div>
  }

  if (conn === null || status === 'signed-out') {
    return (
      <Onboarding
        conn={conn}
        onConnect={handleConnect}
        onReset={() => void handleReset()}
        notice={notice}
        onDismissNotice={dismissNotice}
        theme={theme}
        onChangeTheme={setTheme}
      />
    )
  }

  return (
    <Main
      client={getSupabase(conn)}
      email={email}
      onSignOut={() => void signOut()}
      theme={theme}
      onChangeTheme={setTheme}
    />
  )
}
