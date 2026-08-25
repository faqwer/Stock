import { useEffect, useMemo, useState } from 'react'

import Disclaimer from './shared/components/Disclaimer'
import FillLog from './shared/components/FillLog'
import MarketPulseCard from './shared/components/MarketPulseCard'
import OperatingRulesCard from './shared/components/OperatingRulesCard'
import DailyRiskCard from './shared/components/DailyRiskCard'
import SignalRadarCard from './shared/components/SignalRadarCard'
import { TrackRecordCard } from './shared/components/TrackRecordCard'
import PortfolioSummary from './shared/components/PortfolioSummary'
import PositionList from './shared/components/PositionList'
import RegimeBadge from './shared/components/RegimeBadge'
import StockDetail, { type DetailTarget } from './shared/components/StockDetail'
import ThemeToggle from './shared/components/ThemeToggle'
import TradeLog from './shared/components/TradeLog'
import WatchlistPanel from './shared/components/WatchlistPanel'
import { useTheme } from './shared/hooks/useTheme'
// 레이아웃 CSS도 웹과 공유한다 — 카드·그리드·배지 마크업을 두 벌 유지하지 않는다.
import sharedStyles from './shared/App.module.css'

import DaemonControl from './components/DaemonControl'
import GlossaryDialog from './components/GlossaryDialog'
import MobileQrDialog from './components/MobileQrDialog'
// 헤더의 설정 버튼은 설정 화면과 같은 버튼 스타일을 쓴다 — 웹과 공유하는 App.module.css에
// Electron 전용 클래스를 새로 만들지 않는다.
import settingsStyles from './components/Settings.module.css'
import SettingsView, { type SettingsSection } from './components/SettingsView'
import StatusBadges from './components/StatusBadges'
import StrategiesView from './components/StrategiesView'
import { useDaemon } from './hooks/useDaemon'
import { usePremarket } from './hooks/usePremarket'
import { useRollover } from './hooks/useRollover'
import { useSettings } from './hooks/useSettings'
import { useStrategies } from './hooks/useStrategies'
import { useOperatingRules } from './hooks/useOperatingRules'
import { useDailyRisk } from './hooks/useDailyRisk'
import { useSignals } from './hooks/useSignals'
import { useFills } from './hooks/useFills'
// 스냅샷은 IPC로 읽는다 — fetch(정적 파일) 방식은 loadFile()로 연 빌드 산출물에서 404가 난다.
import { useSnapshot } from './hooks/useSnapshot'

/**
 * Electron 렌더러 진입 화면.
 *
 * 스냅샷 뷰 컴포넌트는 `./shared/`에 있다. **단계 2 S2a 이전에는 `frontend/src`를
 * `@shared` alias로 참조했으나**, 웹이 Supabase 뷰어로 전면 재작성되면서(단계 2) 두 트리가
 * 더 이상 같은 화면을 그리지 않게 됐다 — 공유를 끊고 이 트리 안으로 들여왔다.
 * 같은 세션에서 죽어 있던 시세·차트 경로(`useQuote`·`CandleChart`)도 함께 걷어냈다:
 * 렌더러는 `file://`로 뜨므로 `/api/quote` 상대경로 fetch가 성립하지 않았다.
 *
 * 장중 라이브 오버레이 병합(아래 useMemo)이 **이 화면의 핵심 가치다** — 스냅샷의
 * 장후 가격 위에 `window.daemon.status()`의 실시간 포지션을 덮어쓴다.
 *
 * ── 스냅샷 로딩 경로 ──
 * Electron은 `vite build` 산출물을 `loadFile()`로 여는 구조라(§아키텍처 결정 1) 정적 파일
 * fetch를 쓰면 렌더러 빌드 시점에 스냅샷이 고정된다. 그래서 `./hooks/useSnapshot`
 * (`window.snapshot.read()` = IPC `state:snapshot`)을 쓴다. main이 매 호출마다 **데이터 루트**의
 * `state/snapshot.json`을 다시 읽으므로 장후 정산 결과가 **재빌드 없이** 이 화면에
 * 반영된다(§검증 4). 그 파일을 git으로 밀어 올리던 "웹 갱신"은 S9에서 폐기했고(웹이 스냅샷을
 * 읽지 않게 되어 읽는 사람 없는 데이터를 커밋하고 있었다), 코드 루트의
 * `frontend/public/state/`에 남아 있던 위치도 단계 2.5 S1에서 데이터 루트로 옮겼다 —
 * 설치본에는 `frontend/`가 없다.
 * 장중 포지션은 추가로 `window.daemon.status()`의 라이브 오버레이로 갱신되므로(위 useMemo)
 * "보유 포지션" 카드는 스냅샷 폴링 주기보다도 더 자주 최신화된다.
 *
 * 드라이런 배지·배너는 원본 그대로 유지한다 — 배지 없이 드라이런 포지션을 표시하지
 * 않는 것은 불변식이다.
 */
type Selected = { kind: 'position' | 'watch'; ticker: string } | null

/** unix ISO → 'HH:MM:SS'. 낡음을 숨기지 않으려면 브라우저 fetch 시각이 아니라 원천 시각을 쓴다. */
function clock(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isFinite(d.getTime()) ? d.toLocaleTimeString('ko-KR', { hour12: false }) : '—'
}

export default function App() {
  const [theme, setTheme] = useTheme()
  const snapshot = useSnapshot()
  const daemon = useDaemon()
  const premarket = usePremarket()
  const rollover = useRollover()
  const settings = useSettings()
  const strategiesHook = useStrategies()
  // 운용 원칙 카드는 **Supabase** 를 읽는다 — 위 useStrategies(로컬 파일 · 편집용)와
  // 원천이 다르다. 로컬은 "다음 기동부터 적용될 값", 이쪽은 "지금 매매에 쓰이는 값".
  const rules = useOperatingRules()
  // ★ `dry_run` 은 daily_risk·signals 의 PK 일부다 — 빠뜨리면 두 파티션이 섞인다.
  //   웹의 DryRunToggle 에 해당하는 것이 GUI 에는 없다: **지금 도는 데몬의 모드가 곧 답**이고,
  //   데몬이 멈춰 있으면 오늘 마지막 기동 모드를 쓴다. 둘 다 모르면 실거래로 본다
  //   (드라이런 파티션에는 화면 확인용 더미가 남아 있어, 모를 때 그쪽을 보이면 거짓이 커진다).
  const riskDryRun = daemon.status?.dryRun ?? daemon.status?.todayHeartbeat?.dryRun ?? false
  const dailyRisk = useDailyRisk(riskDryRun)
  const signals = useSignals(riskDryRun)
  const fillsState = useFills(riskDryRun)
  const [selected, setSelected] = useState<Selected>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [focusSection, setFocusSection] = useState<SettingsSection | null>(null)
  const [qrOpen, setQrOpen] = useState(false)
  const [glossaryOpen, setGlossaryOpen] = useState(false)
  const [strategiesOpen, setStrategiesOpen] = useState(false)

  const live = daemon.status

  // 설정 화면의 "가동 중이라 잠김" 판정은 main이 env:read 시점에 넣어 준다. 이 훅은
  // 폴링하지 않으므로, 잠금을 만드는 **두 가지**(데몬·장전 브리핑)가 바뀔 때 다시 읽는다.
  // 빠뜨리면 저장은 main이 409로 막는데 화면만 열려 있는 것처럼 보인다.
  const daemonUp = daemon.status?.running ?? null
  const premarketUp = premarket.status?.running ?? null
  const reloadEnv = settings.reload
  const reloadStrategies = strategiesHook.reload
  useEffect(() => {
    if (daemonUp === null && premarketUp === null) return
    void reloadEnv()
    // 전략 관리 화면의 잠금 배지 원천도 데몬·브리핑 상태다. `.env` 저장 화면과 같은 축으로
    // 새로 읽는다 — 빠뜨리면 사용자가 데몬을 정지했는데도 저장 버튼이 잠긴 채로 남는다.
    void reloadStrategies()
  }, [daemonUp, premarketUp, reloadEnv, reloadStrategies])

  // 필수 4종이 하나라도 없으면 온보딩이다(§7.1.5) — 선택 항목이 비었다고 보내지 않는다.
  const onboarding = settings.env !== null && settings.env.missingRequired.length > 0

  // QR 선행 조건(§4.1). 값이 아니라 등록 여부만 본다 — anon 키 값은 렌더러로 오지 않는다.
  //
  // ★ **`SUPABASE_SERVICE_ROLE_KEY`도 본다.** payload에는 안 들어가지만, 이 키가 없으면
  //   데몬의 미러가 통째로 꺼져(`engine/mirror/index.mjs`) Supabase에 아무것도 올라가지
  //   않는다 — QR을 찍은 사용자는 로그인에 성공한 뒤 영구히 빈 화면을 본다.
  //
  // `WEB_APP_URL`은 여기 없다: 비어 있으면 main이 공용 배포 주소(`DEFAULT_WEB_APP_URL`)를 쓴다.
  const qrReady =
    settings.env !== null &&
    ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY'].every(
      (k) => settings.env?.fields[k]?.set,
    )
  const showSettings = onboarding || settingsOpen
  const showStrategies = !onboarding && strategiesOpen
  const openSettings = (section: SettingsSection | null) => {
    setFocusSection(section)
    setSettingsOpen(true)
    setStrategiesOpen(false)
  }
  const openStrategies = () => {
    setStrategiesOpen(true)
    setSettingsOpen(false)
  }

  // 장중 라이브 오버레이: 데몬이 틱마다 갱신하는 positions.json을 스냅샷 위에 덮는다.
  // 포지션 배열은 **통째로 교체**한다 — 오늘 새로 진입한 종목이 장후 스냅샷에 없던
  // 문제까지 함께 풀린다.
  // 덮지 **않는 것**: todayTrades·todayFills·실현손익·watchlist·regime. 이들은 장후 기준
  // 필터 등식에 의존해서 데몬이 재현하면 두 집계가 조용히 어긋난다(장후 기준 유지).
  const data = useMemo(() => {
    if (snapshot.status !== 'ready') return null
    const base = snapshot.data
    if (!live?.positions) return base
    return {
      ...base,
      positions: live.positions,
      portfolio: {
        ...base.portfolio,
        positionsCount: live.positionsCount,
        totalUnrealizedPct: live.totalUnrealizedPct,
      },
    }
  }, [snapshot, live])

  // 티커만 들고 있다가 렌더 시점의 데이터에서 찾는다 — 병합된 배열을 쓰므로 상세 뷰의
  // 손절선·트레일링선도 장중 갱신값을 반영한다.
  // 종목이 사라지면(정산으로 청산) target이 null이 되어 패널이 닫힌다.
  const target = useMemo<DetailTarget | null>(() => {
    if (!selected || !data) return null
    if (selected.kind === 'position') {
      const p = data.positions.find((x) => x.ticker === selected.ticker)
      return p ? { kind: 'position', position: p } : null
    }
    const w = data.watchlist.find((x) => x.ticker === selected.ticker)
    return w ? { kind: 'watch', item: w } : null
  }, [selected, data])

  return (
    <div className={sharedStyles.shell}>
      <header className={sharedStyles.header}>
        <div>
          <h1 className={sharedStyles.title}>자동매매 데몬 제어 GUI</h1>
          <p className={sharedStyles.subtitle}>
            KIS 모의투자 · 데몬 제어(로컬) + 스냅샷 관측
          </p>
        </div>
        <div className={sharedStyles.headerActions}>
          {snapshot.status === 'ready' && (
            <div className={sharedStyles.freshness}>
              {/* loadedAt(fetch 시각)을 쓰면 불변인 번들 사본을 30초마다 다시 읽을 때마다
                  시계만 앞으로 가 실시간으로 갱신되는 것처럼 보인다. 생성 시각을 쓴다. */}
              스냅샷 {snapshot.data.date} · 생성{' '}
              {new Date(snapshot.data.generatedAt).toLocaleTimeString('ko-KR')}
              {snapshot.data.mode === 'live' && <span className={sharedStyles.liveBadge}>LIVE</span>}
              {/* 드라이런은 실적이 아니다. mode와 별개 축이라 LIVE와 함께 뜰 수 있다. */}
              {snapshot.data.dryRun && (
                <span
                  className={sharedStyles.dryRunBadge}
                  title="이 스냅샷은 드라이런 실행 기준입니다. 실거래 실적이 아닙니다."
                >
                  DRY RUN
                </span>
              )}
            </div>
          )}
          {/* 설정 재진입 경로는 상시 열려 있어야 한다(§7.1.5). 온보딩 중에는 이미 설정 화면이다. */}
          {!onboarding && (
            <>
              <button
                type="button"
                className={settingsStyles.btn}
                onClick={() => (strategiesOpen ? setStrategiesOpen(false) : openStrategies())}
                aria-pressed={strategiesOpen}
              >
                {strategiesOpen ? '← 돌아가기' : '전략 관리'}
              </button>
              <button
                type="button"
                className={settingsStyles.btn}
                onClick={() => (settingsOpen ? setSettingsOpen(false) : openSettings(null))}
                aria-pressed={settingsOpen}
              >
                {settingsOpen ? '← 돌아가기' : '⚙ 설정'}
              </button>
            </>
          )}
          <ThemeToggle theme={theme} onChange={setTheme} />
        </div>
      </header>

      {settings.loadError && <div className={sharedStyles.stateError}>{settings.loadError}</div>}

      {showSettings ? (
        <SettingsView
          settings={settings}
          onboarding={onboarding}
          onClose={() => {
            setSettingsOpen(false)
            setFocusSection(null)
          }}
          focusSection={focusSection}
        />
      ) : showStrategies ? (
        <StrategiesView strategies={strategiesHook} onClose={() => setStrategiesOpen(false)} />
      ) : (
        <>
          {/* 무엇이 되고 무엇이 안 되는지 — 누르면 설정의 해당 항목으로 간다(§7.1.5).
              모바일 QR 버튼도 이 줄에 함께 선다 — 실제 payload 생성 가능 여부는 main이 다시
              판정하므로, 여기 조건은 버튼을 보일지 말지를 정하는 편의 판정이다. */}
          <StatusBadges
            env={settings.env}
            onOpen={openSettings}
            onOpenQr={qrReady ? () => setQrOpen(true) : undefined}
            onOpenGlossary={() => setGlossaryOpen(true)}
          />

          <DaemonControl daemon={daemon} premarket={premarket} rollover={rollover} />

          {/* 드라이런 포지션을 실거래 체결내역 옆에 아무 표시 없이 얹으면 가짜 보유를
              실보유로 오독한다. 불변식 — 경고 없이 렌더되면 안 된다. */}
          {live?.positionsSource === 'dryrun' && live.positions && live.positions.length > 0 && (
            <div className={sharedStyles.dryRunBanner}>
              ⚠️ 아래 <strong>보유 포지션</strong>은 <strong>드라이런</strong> 기록입니다 — 실보유가
              아닙니다. 체결·주문·실현손익은 장후 실거래 스냅샷 기준입니다.
            </div>
          )}

          {snapshot.status === 'loading' && (
            <div className={sharedStyles.state}>스냅샷 불러오는 중...</div>
          )}

          {snapshot.status === 'error' && (
            <div className={sharedStyles.stateError}>
              <div>스냅샷 로드 실패: {snapshot.message}</div>
              <div className={sharedStyles.hint}>
                <code>node --env-file=.env scripts/settle-day.mjs</code> 를 먼저 실행해 스냅샷을 생성하세요.
              </div>
            </div>
          )}

          {data && (
            <main className={sharedStyles.main}>
              <section className={sharedStyles.overview}>
                <RegimeBadge regime={data.regime} />
                <PortfolioSummary data={data.portfolio} />
              </section>

              {/* 국면 판정의 재료가 된 바깥 상황 — 국면 카드 바로 아래(스펙 §3.7). */}
              <MarketPulseCard />

              <section className={sharedStyles.section}>
                <h2 className={sharedStyles.sectionTitle}>
                  보유 포지션
                  {/* 기준 시각은 positions 파일의 updatedAt이다. 브라우저 fetch 시각을 쓰면
                      낡음이 숨는다. */}
                  {live && (
                    <span className={sharedStyles.sectionMeta}>
                      {live.running
                        ? `장중 실시간 · ${clock(live.positionsUpdatedAt)} 기준`
                        : `마지막 기록 ${clock(live.positionsUpdatedAt)}`}
                      {live.positionsSource === 'dryrun' && (
                        <span className={sharedStyles.dryRunBadge}>DRY RUN</span>
                      )}
                    </span>
                  )}
                </h2>
                <PositionList
                  positions={data.positions}
                  onSelect={(ticker) => setSelected({ kind: 'position', ticker })}
                />
              </section>

              <section className={sharedStyles.section}>
                <h2 className={sharedStyles.sectionTitle}>
                  오늘 체결
                  {live && <span className={sharedStyles.sectionMeta}>장후 기준</span>}
                </h2>
                <FillLog fills={data.todayFills ?? []} />
              </section>

              <section className={sharedStyles.grid2}>
                <div>
                  <h2 className={sharedStyles.sectionTitle}>
                    오늘 주문
                    {live && <span className={sharedStyles.sectionMeta}>장후 기준</span>}
                  </h2>
                  <TradeLog trades={data.todayTrades} />
                </div>
                <div>
                  <h2 className={sharedStyles.sectionTitle}>전략 포착 종목</h2>
                  <WatchlistPanel
                    items={data.watchlist}
                    onSelect={(ticker) => setSelected({ kind: 'watch', ticker })}
                  />
                </div>
              </section>

              {/* 오늘의 리스크 소진 현황 — 한도에 닿으면 신규 진입이 막히므로 위쪽이다. */}
              <DailyRiskCard
                row={dailyRisk.row}
                loading={dailyRisk.loading}
                error={dailyRisk.error}
                dryRun={riskDryRun}
              />

              {/* "이 시스템이 돈을 벌고 있는가" — 산 종목의 성과.
                  ★ 파티션이 바뀌면 key 로 재마운트해 전략 선택을 초기화한다(웹과 같은 규약) —
                  드라이런에서 고른 전략이 실거래 화면에 남으면 없는 전략을 고른 상태가 된다. */}
              <TrackRecordCard key={riskDryRun ? 'dry' : 'live'} state={fillsState} />

              {/* 산 종목의 성과가 아니라 **사지 않은 후보**의 성과다(웹과 같은 자리). */}
              <SignalRadarCard
                rows={signals.rows}
                loading={signals.loading}
                error={signals.error}
                dryRun={riskDryRun}
              />

              {/* 매일 바뀌지 않는 값이라 맨 아래다(웹 배치와 같다) — 위쪽 자리는 오늘의 상태가 쓴다. */}
              <OperatingRulesCard
                strategies={rules.data?.strategies ?? null}
                settings={rules.data?.settings ?? null}
                activeStrategyKey={rules.data?.activeStrategyKey ?? null}
                // 데몬이 안 돌거나 하트비트가 낡았으면 "지금 사용 중" 을 말하지 않는다.
                daemonStopped={!daemon.status?.running || daemon.status?.heartbeatStale === true}
                loading={rules.loading}
                loadError={rules.error}
              />

              <Disclaimer text={data.disclaimer} />
            </main>
          )}

          {target && data && (
            <StockDetail
              target={target}
              // 목록 헤더(위 "보유 포지션" 섹션)와 **같은 문구**를 넘긴다. 상세 패널이
              // 출처를 따로 추측하면 같은 화면에서 두 문구가 어긋난다.
              priceSource={
                live?.positions
                  ? live.running
                    ? `장중 실시간 · ${clock(live.positionsUpdatedAt)} 기준`
                    : `마지막 기록 ${clock(live.positionsUpdatedAt)}`
                  : '장후 기준'
              }
              disclaimer={data.disclaimer}
              onClose={() => setSelected(null)}
            />
          )}

          {/* QR은 열려 있는 동안만 존재한다 — 닫으면 언마운트되어 payload가 메모리에 남지 않는다. */}
          {qrOpen && <MobileQrDialog onClose={() => setQrOpen(false)} />}

          {/* 용어 가이드(S8b). 사전은 번들에 인라인돼 있어 IPC도 네트워크도 타지 않는다. */}
          {glossaryOpen && <GlossaryDialog onClose={() => setGlossaryOpen(false)} />}
        </>
      )}
    </div>
  )
}
