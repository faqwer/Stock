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
import { PnlCalendar } from '../components/PnlCalendar'
import { SectorHeatmap } from '../components/SectorHeatmap'
import { PortfolioBoard } from '../components/PortfolioBoard'
import { RegimeBadge } from '../components/RegimeBadge'
import { StatusBar } from '../components/StatusBar'
import { TabShell, type TabDef } from '../components/TabShell'
import { TrackRecordCard } from '../components/TrackRecordCard'
import { ThemeToggle } from '../components/ThemeToggle'
import { Ambient } from '../components/Ambient'
import { useDailyRisk } from '../hooks/useDailyRisk'
import { useHeartbeat } from '../hooks/useHeartbeat'
import { useOperatingRules } from '../hooks/useOperatingRules'
import { namesByTicker } from '../lib/strategyGroup'
import { OverviewStrip } from '../components/OverviewStrip'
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
import shell from '../components/TabShell.module.css'
import styles from './Main.module.css'

interface Props {
  client: SupabaseClient
  email: string | null
  onSignOut: () => void
  theme: Theme
  onChangeTheme: (t: Theme) => void
}

/**
 * 메인 조회 화면 — **고정 헤더 + 7탭**(후보 V · 2026-08-25).
 *
 * **이 화면의 목적은 "지금 뭐가 돌고 있고, 데몬이 살아있는가"다**(§1). 그래서 상태줄과
 * 배너가 `TabShell` 의 **고정 헤더**에 있고 — 어느 탭을 보고 있어도 사라지지 않는다 —
 * 값이 없을 때 빈칸 대신 이유를 쓴다.
 *
 * 탭이 카드를 나눠 가지므로 세로 스택이 사라졌다. 로그도 전체 화면 전환이 아니라 탭 하나다.
 */
export function Main({ client, email, onSignOut, theme, onChangeTheme }: Props) {
  // 기본은 실거래 뷰다(§3.3). 저장하지 않으므로 새로고침하면 여기로 돌아온다.
  const [dryRun, setDryRun] = useState(false)
  // 탭도 저장하지 않는다 — 드라이런 토글과 같은 규약. 탭을 옮겨도 토글은 유지된다(같은 화면).
  const [tab, setTab] = useState('overview')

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
  // `running` 을 함께 넘긴다 — 정상 종료(`false`)는 응답 없음 배너 대상이 아니다(후보 `CW`).
  const freshness = freshnessOf(hb?.last_seen_at, now, hb?.running)
  const skew = versionSkewOf(hb)
  // §9.4 배너가 위험의 크기를 말할 수 있도록 보유 종목 수를 넘긴다. **미상과 0을 나눈다** —
  // 조회가 아직 못 돌아왔거나 실패하면 `null`이고, 그때 배너는 손절 경고 문장을 접지 않는다.
  //
  // ★ **`error` 도 미상이다.** 조회가 실패한 뒤 `data` 에는 직전 파티션의 마지막 값이 남을 수
  //   있고(usePolled 의 "같은 파티션이면 유지"), 그 값의 길이를 지금 보유 수로 쓰면 배너가
  //   낡은 근거로 경고를 접는다. 못 읽었으면 모르는 것이다.
  const positionCount =
    positions.error != null || positions.data == null ? null : positions.data.length

  // ★ 폴러는 탭과 무관하게 전부 돈다 — 다른 탭을 보다 돌아왔을 때 값이 이미 최신이다.
  //   훅을 탭 컴포넌트 안으로 옮기면 탭을 열 때마다 처음부터 불러오게 된다.
  //
  // 메모하지 않는다: deps 의 `positions`·`watchlist` 등이 매 렌더 새 객체라(usePolled 가
  // 객체 리터럴을 반환한다) 캐시가 한 번도 적중하지 않고, `render` 는 인라인 호출이라
  // 메모해서 얻는 것도 없다.
  const tabs: TabDef[] = [
    {
      key: 'overview',
      label: '현황',
      render: () => (
        <>
          {/* 요약 숫자 줄 — 열자마자 "지금 계좌가 어떤가" (2026-10-26 · 새 조회 없음). */}
          <OverviewStrip positions={positions} risk={risk} />
          <div className={shell.grid}>
            <RegimeCard state={regime} />
            {/* 국면 판정의 재료가 된 바깥 상황 — 국면 카드 옆(스펙 §3.6 배치 근거). */}
            {/* CR — 두 행을 차지해 국면·일일 리스크가 왼쪽 열에 이어 쌓인다(빈칸 제거). */}
            <div className={shell.spanRows2}>
              <MarketPulseCard client={client} />
            </div>
            <DailyRiskCard state={risk} />
          </div>
          {/* 원격 STOP — 넓은 화면에서도 전체 폭을 준다(§③-5). 상태 카드 아래 — 화면의 첫 시선이 파괴적 동작이
              아니라 현재 상태에 가게 한다(2026-10-26). */}
          <DaemonStopControl client={client} hb={hb} schemaSkew={skew.schema} />
        </>
      ),
    },
    {
      key: 'board',
      label: '보유 · 포착',
      // 보드는 안쪽 리스트가 스크롤한다 — 패널 높이를 끝까지 준다.
      fill: true,
      render: () => (
        <PortfolioBoard
          key={dryRun ? 'dry' : 'live'}
          positions={positions}
          watchlist={watchlist}
          now={now}
          client={client}
          strategies={rules.data?.strategies ?? null}
          fills={fills.data?.fills ?? null}
        />
      ),
    },
    {
      key: 'record',
      label: '전략 성과',
      render: () => (
        <TrackRecordCard
          key={dryRun ? 'dry' : 'live'}
          state={fills}
          strategyNames={rules.data?.strategies ?? null}
          names={namesByTicker(positions.data, watchlist.data, signals.data)}
        />
      ),
    },
    {
      // 날짜별 매도 실현 손익 — 실거래 고정(드라이런 토글과 무관). 조회 훅은 **탭 안**에 있어
      // 이 탭을 볼 때만 돈다(위 "폴러는 탭과 무관하게 전부 돈다" 관례의 예외 · 후보 CI).
      key: 'calendar',
      label: '손익 달력',
      render: () => <PnlCalendar client={client} />,
    },
    {
      // 산 종목의 성과가 아니라 **사지 않은 후보**의 성과다 — 둘을 나란히 봐야
      // "게이트가 좋은 종목을 걸러낸 건 아닌가" 를 판단할 수 있다(탭이 이웃한 이유).
      key: 'radar',
      label: '신호 레이더',
      render: () => <SignalRadarCard state={signals} strategies={rules.data?.strategies ?? null} />,
    },
    {
      // 후보 DI — KOSPI100 섹터 지도(장 초반 · 장 마감 직후 · 장후 · 표시 전용). 조회 훅은 **탭 안**이라 이 탭을 볼 때만
      // 60초 폴링한다(PnlCalendar 선례 · Realtime 없음). GUI 섹터 탭과 같은 화면(GUI ⊇ 웹).
      key: 'sector',
      label: '섹터',
      render: () => <SectorHeatmap client={client} />,
    },
    {
      key: 'rules',
      label: '운용 원칙',
      render: () => (
        <>
          <OperatingRulesCard
            state={rules}
            activeStrategyKey={hb?.active_strategy_key ?? null}
            stale={freshness.state === 'stale' || freshness.state === 'stopped'}
          />
          {/* 운영규칙 9 — **탭마다 반복하지 않고 여기 한 번만 둔다**(2026-08-25 사용자 지시).
              이 화면이 무엇을 근거로 무엇을 하는지 설명하는 탭이라 문구의 자리로도 맞다. */}
          <Disclaimer />
        </>
      ),
    },
    { key: 'logs', label: '데몬 로그', render: () => <Logs client={client} /> },
  ]

  return (
    <>
    {/* 배경 효과 — 웹은 항상 켜짐(2026-10-28 사용자 판정 · 끄는 설정은 GUI 에만) · 엑셀은 CSS 가 숨긴다 */}
    <Ambient />
    <TabShell
      tabs={tabs}
      active={tab}
      onChange={setTab}
      header={
        <>
          <div className={styles.headerTop}>
            <h1 className={styles.title}>{APP_NAME}</h1>
            <div className={styles.headerActions}>
              {email && <span className={styles.email}>{email}</span>}
              <ThemeToggle theme={theme} onChange={onChangeTheme} />
              <button type="button" className={styles.signOut} onClick={onSignOut}>
                로그아웃
              </button>
            </div>
          </div>

          {/* ★ 모드·하트비트는 고정 헤더에 있다(§7) — 어느 탭에서도 사라지지 않는다. */}
          <StatusBar hb={hb} freshness={freshness}>
            <DryRunToggle value={dryRun} onChange={setDryRun} />
          </StatusBar>
        </>
      }
      banners={
        <>
          <SafetyBanners
            freshness={freshness}
            positionCount={positionCount}
            dryRun={dryRun}
            daemonDryRun={hb?.dry_run ?? null}
          />

          {/* 아래 둘은 화면이 읽는 데이터에 대한 말이라 SafetyBanners가 갖지 않는다. */}
          {skew.any && (
            <div className={`${panels.banner} ${panels.bannerWarn}`} role="status">
              <span className={panels.bannerTitle}>데몬 업데이트 필요</span> — 데몬{' '}
              {hb?.daemon_version ?? '?'} · 스키마 v{hb?.schema_version ?? '?'} 입니다. 이 화면은 데몬{' '}
              {MIN_DAEMON_VERSION} · 스키마 v{MIN_SCHEMA_VERSION} 이상을 기대합니다. 일부 값이 비어
              보일 수 있고 <strong>원격 중지 기능도 사용 불가</strong>입니다.
            </div>
          )}

          {heartbeat.error && (
            <div className={`${panels.banner} ${panels.bannerDanger}`} role="alert">
              <span className={panels.bannerTitle}>하트비트를 읽지 못했습니다</span> —{' '}
              {heartbeat.error}
            </div>
          )}
        </>
      }
    />
    </>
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
