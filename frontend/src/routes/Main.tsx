import { useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { DailyRiskCard } from '../components/DailyRiskCard'
import { DaemonStopControl } from '../components/DaemonStopControl'
import { Disclaimer } from '../components/Disclaimer'
import { DryRunToggle } from '../components/DryRunToggle'
import { MarketPulseCard } from '../components/MarketPulseCard'
import { OperatingRulesCard } from '../components/OperatingRulesCard'
import { SafetyBanners } from '../components/SafetyBanners'
import { SignalRadarCard } from '../components/SignalRadarCard'
import { PortfolioBoard } from '../components/PortfolioBoard'
import { RegimeBadge } from '../components/RegimeBadge'
import { StatusBar } from '../components/StatusBar'
import { TrackRecordCard } from '../components/TrackRecordCard'
import { ThemeToggle } from '../components/ThemeToggle'
import { useDailyRisk } from '../hooks/useDailyRisk'
import { useHeartbeat } from '../hooks/useHeartbeat'
import { useOperatingRules } from '../hooks/useOperatingRules'
import { useNow } from '../hooks/useNow'
import { usePositions } from '../hooks/usePositions'
import { useFills } from '../hooks/useFills'
import { useRegime } from '../hooks/useRegime'
import { useSignals } from '../hooks/useSignals'
import { useWatchlist } from '../hooks/useWatchlist'
import type { Theme } from '../hooks/useTheme'
import { APP_NAME, MIN_DAEMON_VERSION, MIN_SCHEMA_VERSION } from '../lib/constants'
import { freshnessOf } from '../lib/freshness'
import { kstToday, pct, timeLabel, tradeDate } from '../lib/format'
import { versionSkewOf } from '../lib/version'
import { Logs } from './Logs'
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
  // 로그 화면 전환. App.tsx가 아니라 여기서 가르는 이유는 **드라이런 토글을 잃지 않기 위해서**다
  // — 로그를 보고 돌아왔더니 실거래 뷰로 되돌아가 있으면, 같은 화면이 다른 값을 보인다.
  const [showLogs, setShowLogs] = useState(false)

  const now = useNow()
  const heartbeat = useHeartbeat(client)
  const regime = useRegime(client)
  const risk = useDailyRisk(client, dryRun)
  const positions = usePositions(client, dryRun)
  const watchlist = useWatchlist(client, dryRun)
  // 5분 폴링 — 실현손익은 "지금 이 순간" 값이 결정적이지 않다(§1.7).
  const fills = useFills(client, dryRun)
  // 전략·매핑은 데몬 부팅 때만 바뀐다 — 5분 폴링(T-2 §5). `dry_run` 축이 없다.
  const rules = useOperatingRules(client)
  // 포착 신호 이력 — 5분 폴링(T-3 S3). dry_run 파티션을 가른다.
  const signals = useSignals(client, dryRun)

  const hb = heartbeat.data
  const freshness = freshnessOf(hb?.last_seen_at, now)
  const skew = versionSkewOf(hb)
  // §9.4 배너가 위험의 크기를 말할 수 있도록 보유 종목 수를 넘긴다. **미상과 0을 나눈다** —
  // 조회가 아직 못 돌아왔거나 실패하면 `null`이고, 그때 배너는 손절 경고 문장을 접지 않는다.
  const positionCount = positions.data == null ? null : positions.data.length

  // ★ 훅을 전부 부른 뒤에 가른다(훅 순서 규칙). 이 화면의 폴러들은 로그를 보는 동안에도 계속
  //   돌아 — 60초짜리 네 개다 — 돌아왔을 때 값이 이미 최신이다.
  if (showLogs) {
    return (
      <Logs
        client={client}
        onBack={() => setShowLogs(false)}
        theme={theme}
        onCycleTheme={onCycleTheme}
        // ★ 로그 화면도 헤더에 모드·하트비트를 달고 안전 배너를 띄운다(§7). 이 값들을 넘기지
        //   않으면 로그를 읽는 동안 `live` 배지와 단절 경고가 화면에서 사라진다.
        //   `dryRun`까지 넘기는 이유는 `positionCount`가 그 파티션의 값이기 때문이다 —
        //   드라이런 뷰의 0종목을 실보유 0종목으로 읽으면 손절 경고가 조용해진다.
        hb={hb}
        freshness={freshness}
        positionCount={positionCount}
        dryRun={dryRun}
      />
    )
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerTop}>
          <h1 className={styles.title}>{APP_NAME}</h1>
          <div className={styles.headerActions}>
            <ThemeToggle theme={theme} onCycle={onCycleTheme} />
            <button type="button" className={styles.signOut} onClick={() => setShowLogs(true)}>
              로그
            </button>
            <button type="button" className={styles.signOut} onClick={onSignOut}>
              로그아웃
            </button>
          </div>
        </div>

        <StatusBar hb={hb} freshness={freshness}>
          <DryRunToggle value={dryRun} onChange={setDryRun} />
        </StatusBar>

        {email && <p className={styles.email}>{email}</p>}
      </header>

      <div className={styles.banners}>
        <SafetyBanners
          freshness={freshness}
          positionCount={positionCount}
          dryRun={dryRun}
          daemonDryRun={hb?.dry_run ?? null}
        />

        {/* 아래 둘은 이 화면이 읽는 데이터에 대한 말이라 공유하지 않는다. */}
        {skew.any && (
          <div className={`${panels.banner} ${panels.bannerWarn}`} role="status">
            <span className={panels.bannerTitle}>데몬 업데이트 필요</span> — 데몬 {hb?.daemon_version ?? '?'} ·
            스키마 v{hb?.schema_version ?? '?'} 입니다. 이 화면은 데몬 {MIN_DAEMON_VERSION} · 스키마 v
            {MIN_SCHEMA_VERSION} 이상을 기대합니다. 일부 값이 비어 보일 수 있고{' '}
            <strong>원격 중지 기능도 사용 불가</strong>입니다.
          </div>
        )}

        {heartbeat.error && (
          <div className={`${panels.banner} ${panels.bannerDanger}`} role="alert">
            <span className={panels.bannerTitle}>하트비트를 읽지 못했습니다</span> — {heartbeat.error}
          </div>
        )}
      </div>

      {/* 원격 STOP 컨트롤 — SafetyBanners 아래, sections 위(§③-5). */}
      <DaemonStopControl client={client} hb={hb} schemaSkew={skew.schema} />

      <div className={styles.sections}>
        <RegimeCard state={regime} />
        {/* 국면 판정의 재료가 된 바깥 상황 — RegimeCard 바로 아래(스펙 §3.6 배치 근거). */}
        <MarketPulseCard client={client} />
        <DailyRiskCard state={risk} />
        <PortfolioBoard positions={positions} watchlist={watchlist} now={now} client={client} />
        <TrackRecordCard key={dryRun ? 'dry' : 'live'} state={fills} />
        {/* 전략 성과(산 종목) 바로 아래에 그 반대편(사지 않은 후보)을 둔다 — 둘을 나란히
            봐야 "게이트가 좋은 종목을 걸러낸 건 아닌가" 를 판단할 수 있다. */}
        <SignalRadarCard state={signals} />
        {/* 매일 바뀌지 않는 값이라 맨 아래다(T-2 §3) — 위쪽 자리는 오늘의 상태가 쓴다. */}
        <OperatingRulesCard
          state={rules}
          activeStrategyKey={hb?.active_strategy_key ?? null}
          stale={freshness.state === 'stale'}
        />
      </div>

      <Disclaimer />
    </div>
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
