import { useState, type FormEvent } from 'react'
import { Disclaimer } from '../components/Disclaimer'
import { ThemeToggle } from '../components/ThemeToggle'
import type { Theme } from '../hooks/useTheme'
import { APP_NAME, SUPABASE_REDIRECT_HINT } from '../lib/constants'
import { validateAnonKey, validateUrl, warnAnonKey, type Connection } from '../lib/config'
import { getSupabase, redirectUrl } from '../lib/supabase'
import styles from './Onboarding.module.css'

interface Props {
  /** null이면 연결 정보 입력 단계, 있으면 매직링크 단계(§4.3). */
  conn: Connection | null
  onConnect: (conn: Connection) => void
  onReset: () => void
  /** QR 오류·매직링크 콜백 실패 등 진입 시점에 전달된 사유(§4.4). */
  notice: string | null
  onDismissNotice: () => void
  theme: Theme
  onChangeTheme: (t: Theme) => void
}

export function Onboarding({ conn, onConnect, onReset, notice, onDismissNotice, theme, onChangeTheme }: Props) {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>{APP_NAME}</h1>
        <ThemeToggle theme={theme} onChange={onChangeTheme} />
      </header>

      {notice && (
        <div className={styles.notice} role="alert">
          <span>{notice}</span>
          <button type="button" className={styles.noticeClose} onClick={onDismissNotice} aria-label="닫기">
            ×
          </button>
        </div>
      )}

      {conn === null ? <ConnectStep onConnect={onConnect} /> : <MagicLinkStep conn={conn} onReset={onReset} />}

      <Disclaimer />
    </div>
  )
}

/* ── 1단계: Supabase 연결 정보 ───────────────────────────── */

function ConnectStep({ onConnect }: { onConnect: (c: Connection) => void }) {
  const [url, setUrl] = useState('')
  const [anon, setAnon] = useState('')
  const [error, setError] = useState<string | null>(null)

  // 저장을 막지는 않지만 알려야 하는 것(판별 불가 키 등) — 입력 중 즉시 보인다.
  const anonWarning = warnAnonKey(anon)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const reason = validateUrl(url) ?? validateAnonKey(anon)
    if (reason !== null) {
      setError(reason)
      return
    }
    setError(null)
    onConnect({ url, anon })
  }

  return (
    <section className={styles.card}>
      <h2 className={styles.cardTitle}>Supabase 연결</h2>
      <p className={styles.lead}>
        PC 앱의 <strong>모바일 QR</strong> 버튼으로 표시한 코드를 카메라로 스캔하면 아래 값이 자동으로
        채워집니다. 스캔이 어려우면 직접 입력하세요.
      </p>

      <form onSubmit={submit} className={styles.form}>
        <label className={styles.field}>
          <span className={styles.label}>Supabase URL</span>
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://xxxxxxxx.supabase.co"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        </label>

        <label className={styles.field}>
          <span className={styles.label}>anon (공개) 키</span>
          {/* ★ password가 아닌 text다 — 붙여넣은 값이 anon 키가 맞는지 눈으로 확인할 수 있어야
              service_role 키를 잘못 넣는 사고를 잡는다(gui/main/settings.ts:64의 같은 판단). */}
          <input
            type="text"
            value={anon}
            onChange={(e) => setAnon(e.target.value)}
            placeholder="eyJ... 또는 sb_publishable_..."
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
          {anonWarning && <span className={styles.warn}>{anonWarning}</span>}
        </label>

        {error && <p className={styles.error}>{error}</p>}

        <button type="submit" className={styles.primary}>
          저장하고 계속
        </button>
      </form>

      <p className={styles.footnote}>
        anon 키는 이 브라우저에만 저장됩니다. 데이터는 아래 단계의 로그인을 마쳐야 열립니다 — 키만으로는
        아무것도 읽히지 않습니다.
      </p>
    </section>
  )
}

/* ── 2단계: 매직링크 ─────────────────────────────────────── */

function MagicLinkStep({ conn, onReset }: { conn: Connection; onReset: () => void }) {
  const [email, setEmail] = useState('')
  const [sending, setSending] = useState(false)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const redirect = redirectUrl()
  const host = hostOf(conn.url)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const addr = email.trim()
    if (addr === '') {
      setError('이메일을 입력하세요.')
      return
    }
    setSending(true)
    setError(null)
    try {
      const { error: err } = await getSupabase(conn).auth.signInWithOtp({
        email: addr,
        options: {
          emailRedirectTo: redirect,
          // ★ **가장 중요한 한 줄이다.** 기본값(true)이면 처음 보는 주소로 요청이 와도
          //   auth.users에 계정을 만들고 매직링크를 보낸다. QR을 어깨너머로 본 제3자가
          //   **자기 이메일**을 넣으면 자기 받은편지함으로 링크를 받아 authenticated 세션을
          //   얻고, 0001_init.sql의 `for select to authenticated using (true)`가 포지션·
          //   주문·체결·손절선을 전부 연다 — §13.3 시나리오 A가 "이메일 소유 여부가 최종
          //   방어선"이라고 한 전제가 그대로 무너진다.
          //
          //   ★ 이 플래그만으로는 부족하다. anon 키를 쥔 쪽은 우리 화면을 거치지 않고
          //     auth API를 직접 부를 수 있다 — **Supabase 프로젝트의 신규 가입을 꺼야**
          //     서버측에서 닫힌다. 아래 안내(details)가 그 절차를 요구한다.
          shouldCreateUser: false,
        },
      })
      if (err) {
        setError(explainOtpError(err.message))
        return
      }
      setSentTo(addr)
    } catch (err) {
      setError(`매직링크를 보내지 못했습니다: ${String(err)}`)
    } finally {
      setSending(false)
    }
  }

  return (
    <section className={styles.card}>
      <h2 className={styles.cardTitle}>로그인</h2>
      <p className={styles.lead}>
        연결된 프로젝트: <code className={styles.code}>{host}</code>
      </p>

      {sentTo ? (
        <div className={styles.sent} role="status">
          <p>
            <strong>{sentTo}</strong> 으로 로그인 링크를 보냈습니다. 메일의 링크를 이 기기에서 열면 로그인이
            끝납니다.
          </p>
          {/* 이메일 열거 방지가 켜진 프로젝트는 미등록 주소에도 오류 없이 200을 돌려주고 메일만
              보내지 않는다 — 그러면 이 화면이 뜬 채로 사용자가 원인 없이 기다린다. 분기를 늘리는
              대신 안내 한 줄로 닫는다. (S10 실측 대상) */}
          <p className={styles.sentHint}>
            몇 분이 지나도 오지 않으면 아래 <strong>로그인이 안 되나요?</strong> 의 2번(Users 등록)을
            확인하세요.
          </p>
          {/* S10 실측(2026-08-13)이 남긴 것 — "Email link is invalid or has expired"가 한 번 났고
              재요청으로 풀렸다. **새 링크를 받으면 이전 링크가 그 즉시 무효가 되는데**, 화면에
              그 사실을 알리는 문구가 없어 만료·네트워크 문제로 오해하기 쉬웠다. 링크를 두 번
              이상 요청하는 것은 흔한 일이라 안내를 앞에 둔다. */}
          <p className={styles.sentHint}>
            링크를 눌렀는데 <strong>무효하거나 만료됐다</strong>고 나오면, 여러 번 요청했을 때
            <strong> 가장 마지막에 온 메일</strong>의 링크인지 확인하세요 — 새로 받은 링크가 이전
            링크를 무효로 만듭니다. 마지막 메일인데도 같다면 2번(Users 등록)을 확인하세요.
          </p>
          <button type="button" className={styles.secondary} onClick={() => setSentTo(null)}>
            다른 주소로 다시 보내기
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className={styles.form}>
          <label className={styles.field}>
            <span className={styles.label}>이메일</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
            />
          </label>

          {error && <p className={styles.error}>{error}</p>}

          <button type="submit" className={styles.primary} disabled={sending}>
            {sending ? '보내는 중…' : '로그인 링크 받기'}
          </button>
        </form>
      )}

      <details className={styles.details}>
        <summary>로그인이 안 되나요?</summary>
        <p>자기 Supabase 프로젝트에서 두 가지를 확인하세요.</p>
        <ol className={styles.steps}>
          <li>
            {SUPABASE_REDIRECT_HINT} 에 아래 주소가 <strong>끝 슬래시까지 그대로</strong> 등록돼 있을 것.
            <code className={styles.code}>{redirect}</code>
          </li>
          <li>
            Authentication → Users 에 <strong>본인 이메일이 등록돼 있을 것</strong>, 그리고 Authentication
            설정에서 <strong>신규 가입(Sign Ups)을 꺼둘 것</strong>. 이 앱은 새 계정을 만들지 않습니다 — 켜져
            있으면 QR을 본 사람이 자기 이메일로 가입해 보유 종목·주문·손절선을 그대로 볼 수 있습니다.
          </li>
        </ol>
      </details>

      <button type="button" className={styles.reset} onClick={onReset}>
        연결 정보 지우기
      </button>
    </section>
  )
}

/**
 * GoTrue 응답을 사용자가 다음에 뭘 할지 아는 문장으로 바꾼다(§4.4).
 *
 * **원문(`message`)을 앞에 그대로 남긴다** — 우리가 분류를 틀려도 사용자가 원인을 볼 수 있어야 한다.
 * 분기 순서가 의미를 갖는다: 발송 한도 문구가 다른 갈래에 먼저 걸리지 않도록 맨 앞에 둔다.
 */
function explainOtpError(message: string): string {
  // 실측(2026-08-12): 내장 SMTP에서 "Email rate limit exceeded"가 뜬다. 초 단위 재시도 제한은
  // "For security purposes, you can only request this after N seconds" 형태로 온다.
  if (/rate limit|too many requests|only request this after/i.test(message)) {
    return `${message} — 메일 발송 한도에 걸렸습니다. 이메일 주소나 Redirect URL 문제가 아닙니다. Supabase 무료 프로젝트의 내장 SMTP는 시간당 발송 수가 매우 적습니다(기본 2건) — 잠시 후 다시 시도하거나, Authentication → Emails 에서 커스텀 SMTP를 설정하세요.`
  }
  // `shouldCreateUser: false`가 만드는 정상적 거절.
  if (/signup|sign up|not allowed|not found/i.test(message)) {
    return `${message} — 이 주소는 아직 등록된 사용자가 아닙니다. 자기 Supabase 프로젝트의 Authentication → Users 에서 계정을 먼저 추가하세요(아래 안내 참고).`
  }
  return `${message} — 이메일 오타나 Redirect URL 미등록 여부를 확인하세요.`
}

/** URL 전체 대신 호스트만 보인다 — 화면 캡처로 프로젝트 ref가 통째로 새는 것을 조금이라도 줄인다. */
function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
