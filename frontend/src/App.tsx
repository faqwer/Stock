import { useCallback, useState } from 'react'
import { Disclaimer } from './components/Disclaimer'
import { ThemeToggle } from './components/ThemeToggle'
import { useSession } from './hooks/useSession'
import { useTheme } from './hooks/useTheme'
import { clearConnection, loadConnection, saveConnection, type Connection } from './lib/config'
import { APP_NAME } from './lib/constants'
import { getSupabase, resetSupabase } from './lib/supabase'
import { Onboarding } from './routes/Onboarding'
import styles from './App.module.css'

/**
 * 화면 게이트 — 연결 정보 → 세션 → 메인.
 *
 * **URL 라우팅을 쓰지 않는다.** fragment는 QR payload(`#url=…&anon=…`)와 매직링크 토큰이
 * 이미 쓰고 있고, 경로 라우팅은 정적 배포에서 rewrite 설정을 요구한다. 조회 전용 화면 몇 개에
 * 그 둘 중 하나를 끌어들일 이유가 없다 — 상태로만 가른다(§6.2에서 designer 재량).
 */
export default function App({ initialNotice }: { initialNotice: string | null }) {
  const { theme, cycle } = useTheme()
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
        onCycleTheme={cycle}
      />
    )
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>{APP_NAME}</h1>
        <div className={styles.headerActions}>
          <ThemeToggle theme={theme} onCycle={cycle} />
          <button type="button" className={styles.signOut} onClick={() => void signOut()}>
            로그아웃
          </button>
        </div>
      </header>

      {/* S4가 이 자리에 헤더(모드·하트비트)·국면·일일리스크를, S5~S7이 나머지 화면을 채운다. */}
      <section className={styles.placeholder}>
        <p className={styles.placeholderTitle}>연결됨</p>
        <p className={styles.placeholderBody}>
          {email ?? '로그인'} 세션으로 Supabase에 접속했습니다. 포지션·관심종목 화면은 준비 중입니다.
        </p>
      </section>

      <Disclaimer />
    </div>
  )
}
