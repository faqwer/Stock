import { useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { DailyRiskCard } from '../components/DailyRiskCard'
import { Disclaimer } from '../components/Disclaimer'
import { DryRunToggle } from '../components/DryRunToggle'
import { HeartbeatBanner } from '../components/HeartbeatBanner'
import { PositionList } from '../components/PositionList'
import { RegimeBadge } from '../components/RegimeBadge'
import { ThemeToggle } from '../components/ThemeToggle'
import { WatchlistPanel } from '../components/WatchlistPanel'
import { useDailyRisk } from '../hooks/useDailyRisk'
import { useHeartbeat } from '../hooks/useHeartbeat'
import { useNow } from '../hooks/useNow'
import { usePositions } from '../hooks/usePositions'
import { useRegime } from '../hooks/useRegime'
import { useWatchlist } from '../hooks/useWatchlist'
import type { Theme } from '../hooks/useTheme'
import { APP_NAME, MIN_DAEMON_VERSION, MIN_SCHEMA_VERSION } from '../lib/constants'
import { freshnessOf } from '../lib/freshness'
import { kstToday, pct, timeLabel, tradeDate } from '../lib/format'
import { versionSkewOf } from '../lib/version'
import panels from '../components/panels.module.css'
import styles from './Main.module.css'

interface Props {
  client: SupabaseClient
  email: string | null
  onSignOut: () => void
  theme: Theme
  onCycleTheme: () => void
}

/**
 * 메인 조회 화면 — 단계 2 S4(헤더 + 국면 + 일일리스크).
 *
 * 포지션·관심종목·체결·상세는 S5~S7이 `.sections` 아래에 붙인다.
 *
 * **이 화면의 목적은 "지금 뭐가 돌고 있고, 데몬이 살아있는가"다**(§1). 그래서 배너가 카드보다
 * 위에 있고, 값이 없을 때 빈칸 대신 이유를 쓴다.
 */
export function Main({ client, email, onSignOut, theme, onCycleTheme }: Props) {
  // 기본은 실거래 뷰다(§3.3). 저장하지 않으므로 새로고침하면 여기로 돌아온다.
  const [dryRun, setDryRun] = useState(false)

  const now = useNow()
  const heartbeat = useHeartbeat(client)
  const regime = useRegime(client)
  const risk = useDailyRisk(client, dryRun)
  const positions = usePositions(client, dryRun)
  const watchlist = useWatchlist(client, dryRun)

  const hb = heartbeat.data
  const freshness = freshnessOf(hb?.last_seen_at, now)
  const skew = versionSkewOf(hb)
  // §9.4 배너가 위험의 크기를 말할 수 있도록 보유 종목 수를 넘긴다. **미상과 0을 나눈다** —
  // 조회가 아직 못 돌아왔거나 실패하면 `null`이고, 그때 배너는 손절 경고 문장을 접지 않는다.
  const positionCount = positions.data == null ? null : positions.data.length

  // 데몬이 드라이런으로 도는데 실거래 뷰를 보고 있으면, 화면의 값은 갱신되지 않는 옛 값이다.
  // ★ 하트비트가 낡았으면 이 주장을 하지 않는다 — 데몬이 멈춘 뒤에는 "돌고 있습니다"가
  //   사실이 아니고, 그 상황은 하트비트 배너가 더 중요한 말로 이미 덮는다.
  const daemonDryRunMismatch =
    hb != null && hb.dry_run === true && dryRun === false && freshness.state === 'ok'

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerTop}>
          <h1 className={styles.title}>{APP_NAME}</h1>
          <div className={styles.headerActions}>
            <ThemeToggle theme={theme} onCycle={onCycleTheme} />
            <button type="button" className={styles.signOut} onClick={onSignOut}>
              로그아웃
            </button>
          </div>
        </div>

        <div className={styles.statusRow}>
          <ModeBadge mode={hb?.mode ?? null} />
          <RunningBadge running={hb?.running ?? null} stale={freshness.state === 'stale'} />
          <HeartbeatBadge state={freshness.state} label={freshness.label} />
          <DryRunToggle value={dryRun} onChange={setDryRun} />
        </div>

        {email && <p className={styles.email}>{email}</p>}
      </header>

      <div className={styles.banners}>
        {/* data가 null이면 "미상"이다 — 배너가 0종목으로 접지 않고 그렇게 말한다(§9.4). */}
        <HeartbeatBanner freshness={freshness} positionCount={positionCount} />

        {dryRun && (
          <div className={`${panels.banner} ${panels.bannerWarn}`} role="status">
            <span className={panels.bannerTitle}>드라이런 뷰</span> — 실거래 데이터가 아닙니다.
          </div>
        )}

        {daemonDryRunMismatch && (
          <div className={`${panels.banner} ${panels.bannerWarn}`} role="status">
            <span className={panels.bannerTitle}>데몬이 드라이런으로 돌고 있습니다</span> — 지금 보는 실거래
            값은 갱신되지 않습니다.
          </div>
        )}

        {skew.any && (
          <div className={`${panels.banner} ${panels.bannerWarn}`} role="status">
            <span className={panels.bannerTitle}>데몬 업데이트 필요</span> — 데몬 {hb?.daemon_version ?? '?'} ·
            스키마 v{hb?.schema_version ?? '?'} 입니다. 이 화면은 데몬 {MIN_DAEMON_VERSION} · 스키마 v
            {MIN_SCHEMA_VERSION} 이상을 기대합니다. 일부 값이 비어 보일 수 있습니다.
          </div>
        )}

        {heartbeat.error && (
          <div className={`${panels.banner} ${panels.bannerDanger}`} role="alert">
            <span className={panels.bannerTitle}>하트비트를 읽지 못했습니다</span> — {heartbeat.error}
          </div>
        )}
      </div>

      <div className={styles.sections}>
        <RegimeCard state={regime} />
        <DailyRiskCard state={risk} />
        <PositionList state={positions} />
        <WatchlistPanel state={watchlist} />
      </div>

      <Disclaimer />
    </div>
  )
}

/* ── 헤더 배지들 ─────────────────────────────────────────── */

/**
 * ★ **`live` 배지는 어느 화면에서도 사라지지 않아야 한다**(§7). 모드를 모르는 상태(하트비트
 *   없음)를 `paper`로 접지 않는 이유도 같다 — 모르면 모른다고 쓴다.
 *
 * **`running`과 달리 stale이어도 그대로 보인다.** 모드는 재기동해도 거의 바뀌지 않는 값이고,
 * 낡았다는 이유로 `live` 배지를 감추는 쪽이 훨씬 위험하다 — 두 값의 위험 방향이 반대다.
 */
function ModeBadge({ mode }: { mode: string | null }) {
  if (mode == null) return <span className={`${panels.badge} ${panels.toneNeutral}`}>모드 불명</span>
  if (mode === 'live') return <span className={`${panels.badge} ${panels.toneDanger}`}>실거래 LIVE</span>
  if (mode === 'paper') return <span className={`${panels.badge} ${panels.toneNeutral}`}>모의 paper</span>
  return <span className={`${panels.badge} ${panels.toneCaution}`}>{mode}</span>
}

/**
 * ★ **하트비트가 낡으면 이 값도 낡았다.**
 *
 * 데몬은 멈출 때 `running: false`를 남기지 못한다 — 마지막으로 쓴 행이 `가동 중`인 채로
 * 얼어붙는다. 그대로 초록 배지를 보이면 "응답 없음" 배너 바로 옆에서 "아직 돌고 있다"고
 * 말하는 셈이고, 사용자는 더 안심되는 쪽을 믿기 쉽다.
 *
 * **틀리는 방향이 한쪽뿐이다** — 살아 있지 않으면 `false`를 쓸 수도 없으므로, stale일 때의
 * `true`는 거짓 안심이고 `false`는 사실이다. 어느 쪽이든 지금 상태의 근거가 아니므로 불명으로
 * 접는다(fail-closed).
 */
function RunningBadge({ running, stale }: { running: boolean | null; stale: boolean }) {
  if (running == null) return null
  if (stale) return <span className={`${panels.badge} ${panels.toneNeutral}`}>가동 여부 불명</span>
  return running ? (
    <span className={`${panels.badge} ${panels.toneStrong}`}>매매 루프 가동</span>
  ) : (
    <span className={`${panels.badge} ${panels.toneCaution}`}>매매 루프 정지</span>
  )
}

function HeartbeatBadge({ state, label }: { state: 'ok' | 'stale' | 'unknown'; label: string }) {
  const tone =
    state === 'ok' ? panels.toneStrong : state === 'stale' ? panels.toneDanger : panels.toneNeutral
  return (
    <span className={`${panels.badge} ${tone}`}>
      <span className={panels.dot} aria-hidden="true" />
      {label}
    </span>
  )
}

/* ── 국면 카드 ───────────────────────────────────────────── */

function RegimeCard({ state }: { state: ReturnType<typeof useRegime> }) {
  const { data, error, loading } = state
  // ★ "가장 최근 1건"이라 오늘 판정이 아닐 수 있다. **엔진은 오늘 것이 아닌 국면의 파라미터를
  //   아예 쓰지 않는다**(`engine/daemon.mjs:993` — 어제 DOWNTREND의 -2%가 오늘 한도가 되면
  //   1억 계좌가 200만 원에서 전량 청산된다). 화면이 그 사실을 숨기면 엔진과 다른 이야기를 한다.
  const isToday = data != null && data.trade_date === kstToday()

  return (
    <section className={panels.card}>
      <div className={panels.cardHead}>
        <h2 className={panels.cardTitle}>시장 국면</h2>
        <span className={panels.cardMeta}>{data ? tradeDate(data.trade_date) : ''}</span>
      </div>

      {error && <p className={panels.error}>불러오지 못했습니다 — {error}</p>}
      {!error && loading && <p className={panels.empty}>불러오는 중…</p>}
      {!error && !loading && !data && (
        <p className={panels.empty}>판정 기록이 없습니다. 장전 브리핑이 아직 돌지 않았습니다.</p>
      )}

      {data && (
        <>
          <div className={styles.regimeLine}>
            <RegimeBadge regime={data.regime} />
            {!isToday && <span className={`${panels.badge} ${panels.toneCaution}`}>오늘 판정 아님</span>}
            {data.confidence != null && (
              <span className={styles.regimeMeta}>신뢰도 {pct(data.confidence * 100, 0)}</span>
            )}
            <span className={styles.regimeMeta}>갱신 {timeLabel(data.updated_at)}</span>
          </div>
          {!isToday && (
            <p className={panels.empty} style={{ marginTop: 'var(--space-3)' }}>
              데몬은 오늘 것이 아닌 국면의 손실 한도를 쓰지 않고 환경변수 값으로 돌아갑니다. 장전 브리핑이
              돌았는지 확인하세요.
            </p>
          )}
        </>
      )}
    </section>
  )
}
