import { useEffect, useMemo, useState } from 'react'

import Disclaimer from './shared/components/Disclaimer'
import MarketPulseCard from './shared/components/MarketPulseCard'
import OperatingRulesCard from './shared/components/OperatingRulesCard'
import { downtrendMappingOf } from './shared/lib/operatingRules'
import { isStopLossMissing } from './shared/lib/stopProximity'
import DailyRiskCard from './shared/components/DailyRiskCard'
import SignalRadarCard from './shared/components/SignalRadarCard'
import SectorHeatmap from './shared/components/SectorHeatmap'
import { TabShell, type TabDef } from './shared/components/TabShell'
import { PnlCalendar } from './shared/components/PnlCalendar'
import { TrackRecordCard } from './shared/components/TrackRecordCard'
import { PortfolioBoard } from './shared/components/PortfolioBoard'
import PortfolioSummary from './shared/components/PortfolioSummary'
import RegimeBadge from './shared/components/RegimeBadge'
import { Intro } from './shared/components/Intro'
import ThemeToggle from './shared/components/ThemeToggle'
import { useTheme } from './shared/hooks/useTheme'
// 레이아웃 CSS도 웹과 공유한다 — 카드·그리드·배지 마크업을 두 벌 유지하지 않는다.
import sharedStyles from './shared/App.module.css'
import shell from './shared/components/TabShell.module.css'

import DaemonControl from './components/DaemonControl'
import DaemonStatusBar from './components/DaemonStatusBar'
import GlossaryDialog from './components/GlossaryDialog'
import MobileQrDialog from './components/MobileQrDialog'
// 헤더의 설정 버튼은 설정 화면과 같은 버튼 스타일을 쓴다 — 웹과 공유하는 App.module.css에
// Electron 전용 클래스를 새로 만들지 않는다.
import settingsStyles from './components/Settings.module.css'
import SettingsView, { type SettingsSection } from './components/SettingsView'
import { envModeView } from './components/kisMode'
import StatusBadges, { blockChipKeyOf } from './components/StatusBadges'
import StrategiesView from './components/StrategiesView'
import BacktestView from './components/BacktestView'
import { useDaemon } from './hooks/useDaemon'
import { usePremarket } from './hooks/usePremarket'
import { usePostmarket } from './hooks/usePostmarket'
import { useRollover } from './hooks/useRollover'
import { useSync } from './hooks/useSync'
import { useSettings } from './hooks/useSettings'
import { useKeyExpiry } from './hooks/useKeyExpiry'
import { KeyExpiryBanner } from './components/KeyExpiryBanner'
import { useStrategies } from './hooks/useStrategies'
import { useOperatingRules } from './hooks/useOperatingRules'
import { useDailyRisk } from './hooks/useDailyRisk'
import { useSignals } from './hooks/useSignals'
import { useFills } from './hooks/useFills'
import { useBoard } from './hooks/useBoard'
import { namesByTicker } from './shared/lib/strategyGroup'
import { kstToday } from './shared/lib/format'
import { useNow } from './hooks/useNow'
// 스냅샷은 IPC로 읽는다 — fetch(정적 파일) 방식은 loadFile()로 연 빌드 산출물에서 404가 난다.
import { useSnapshot } from './hooks/useSnapshot'
import { Ambient } from './shared/components/Ambient'
import { useAmbientPref } from './shared/lib/ambientPref'

/** 스냅샷이 없을 때도 면책 문구는 사라지지 않는다(운영규칙 9). 원문은 `settle-day.mjs`와 같다. */
const DISCLAIMER_FALLBACK = '본 정보는 자동매매 시스템의 스냅샷으로 투자 자문이 아닙니다.'

/**
 * Electron 렌더러 진입 화면 — **고정 헤더 + 탭 레일 + 스크롤 패널**(후보 V · 2026-08-25).
 *
 * 스냅샷 뷰 컴포넌트는 `./shared/`에 있다. **단계 2 S2a 이전에는 `frontend/src`를
 * `@shared` alias로 참조했으나**, 웹이 Supabase 뷰어로 전면 재작성되면서(단계 2) 두 트리가
 * 더 이상 같은 화면을 그리지 않게 됐다 — 공유를 끊고 이 트리 안으로 들여왔다.
 *
 * 장중 라이브 오버레이 병합(아래 useMemo)이 **이 화면의 핵심 가치다** — 스냅샷의
 * 장후 가격 위에 `window.daemon.status()`의 실시간 포지션을 덮어쓴다.
 *
 * ── 탭 구성 ──
 * `제어`는 GUI 전용이고(웹은 START/STOP 을 갖지 않는다) 나머지 5개는 웹과 같다 — GUI 가 웹의
 * 상위집합이라는 확정 결정을 탭 단위에서도 유지한다. **전략 관리·설정은 탭이 아니라 헤더
 * 버튼**이다(2026-08-25 사용자 선택): 온보딩 강제 진입 분기를 탭 로직에 섞지 않기 위해서다.
 *
 * ★ **스냅샷에 매이는 탭은 `현황` 하나뿐이다.** 예전에는 `{data && <main>…}` 로 화면 전체를
 *   묶어 두어, 정산 전이라 스냅샷이 없으면 Supabase 기반 카드(보드·성과·레이더·원칙)까지
 *   함께 사라졌다. 탭으로 갈리면서 그 종속이 끊겼다.
 *
 * ── 스냅샷 로딩 경로 ──
 * Electron은 `vite build` 산출물을 `loadFile()`로 여는 구조라(§아키텍처 결정 1) 정적 파일
 * fetch를 쓰면 렌더러 빌드 시점에 스냅샷이 고정된다. 그래서 `./hooks/useSnapshot`
 * (`window.snapshot.read()` = IPC `state:snapshot`)을 쓴다. main이 매 호출마다 **데이터 루트**의
 * `state/snapshot.json`을 다시 읽으므로 장후 정산 결과가 **재빌드 없이** 이 화면에
 * 반영된다(§검증 4).
 * **보유·포착은 통합 보드가 Supabase 에서 직접 읽는다**(§5 · 2026-08-25) — 스냅샷 오버레이가
 * 아니다. 스냅샷은 국면·포트폴리오 요약과 드라이런 배너 판정에만 남아 있다.
 *
 * 드라이런 배지·배너는 원본 그대로 유지한다 — 배지 없이 드라이런 포지션을 표시하지
 * 않는 것은 불변식이다.
 */
export default function App() {
  const [theme, setTheme] = useTheme()
  const [ambientOn] = useAmbientPref()
  const snapshot = useSnapshot()
  const daemon = useDaemon()
  const premarket = usePremarket()
  const rollover = useRollover()
  const postmarket = usePostmarket()
  const sync = useSync()
  const settings = useSettings()
  // 후보 DL — 인증키 만료 배너. 설정을 다시 읽을 때(저장 직후) 함께 다시 읽는다.
  const keyExpiry = useKeyExpiry(settings.env)
  const strategiesHook = useStrategies()
  // 하락장 매핑(CN-4)이 켜져 있는가 — **로컬 파일**(브리핑이 읽는 원천) 두 개만 본다: `settings.json` 의 하락장 매핑과
  // `strategies.json` 의 행. 판정 식은 엔진 AND 와 같다(`downtrendMappingOf` · 매핑 ∩ 허용 행 ∩ active !== false).
  // `null` = 파일을 못 읽었거나 매핑 키 부재(모름 · 꺼짐 아님) · `none` = 허용 행 없음 · `off` = 매핑 `[]`/통과 0.
  // 시각·달력·국면 재판정 없음(AH).
  const localStrategies = strategiesHook.state?.strategies
  const downtrendStrategy: 'on' | 'off' | 'none' | null = downtrendMappingOf(
    strategiesHook.state?.mapping?.downtrend_strategy_keys,
    localStrategies ? Object.values(localStrategies) : null,
  ).state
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
  const board = useBoard(riskDryRun)
  // 보드가 포착 시세의 신선도("N분 전")를 표시하는 데 쓴다. 네트워크 호출이 아니다.
  const nowMs = useNow()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [focusSection, setFocusSection] = useState<SettingsSection | null>(null)
  const [qrOpen, setQrOpen] = useState(false)
  const [glossaryOpen, setGlossaryOpen] = useState(false)
  // 데몬 제어가 첫 탭이다 — GUI 를 여는 이유가 대개 START/STOP 이다.
  const [tab, setTab] = useState('control')

  const live = daemon.status

  // 설정 화면의 "가동 중이라 잠김" 판정은 main이 env:read 시점에 넣어 준다. 이 훅은
  // 폴링하지 않으므로, 잠금을 만드는 **두 가지**(데몬·장전 브리핑)가 바뀔 때 다시 읽는다.
  // 빠뜨리면 저장은 main이 409로 막는데 화면만 열려 있는 것처럼 보인다.
  const daemonUp = daemon.status?.running ?? null
  const premarketUp = premarket.status?.running ?? null
  const planBlocks = premarket.status?.todayPlanBlocks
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
  const openSettings = (section: SettingsSection | null) => {
    setFocusSection(section)
    setSettingsOpen(true)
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

  // 메모하지 않는다: deps 의 `board`·`daemon`·`signals` 등이 매 렌더 새 객체라 캐시가 한 번도
  // 적중하지 않고, `render` 는 인라인 호출이라 메모해서 얻는 것도 없다.
  const tabs: TabDef[] = [
    {
      key: 'control',
      label: '제어',
      render: () => (
        <>
          {/* 무엇이 되고 무엇이 안 되는지 — 누르면 설정의 해당 항목으로 간다(§7.1.5).
              모바일 QR 버튼도 이 줄에 함께 선다 — 실제 payload 생성 가능 여부는 main이 다시
              판정하므로, 여기 조건은 버튼을 보일지 말지를 정하는 편의 판정이다. */}
          <StatusBadges
            env={settings.env}
            onOpen={openSettings}
            onOpenQr={qrReady ? () => setQrOpen(true) : undefined}
            onOpenGlossary={() => setGlossaryOpen(true)}
            // 후보 CZ R3 — 아래 패널의 차단 상자가 말하는 그 사유의 칩만 숨긴다(상자가 없으면 null · 다른 사유 칩은 남는다).
            suppressKey={blockChipKeyOf(daemon.status?.startBlocked?.reason)}
          />
          <DaemonControl
            onOpenSettings={openSettings}
            daemon={daemon}
            modeView={envModeView(settings.env)}
            premarket={premarket}
            rollover={rollover}
            postmarket={postmarket}
            sync={sync}
            remotePositions={riskDryRun ? null : board.positions}
            downtrendStrategy={downtrendStrategy}
          />
        </>
      ),
    },
    {
      key: 'overview',
      label: '현황',
      render: () => (
        <>
          {/* 손절선 없는 보유 수(2026-10-26 · 웹 현황 요약 줄과 같은 경고 — GUI 는 웹의 상위집합). 판정은 isStopLossMissing(손절선 없음 · 예외 없음 · EU ③),
              보유를 못 읽었으면(rows null) 내지 않는다 — 모름을 0 으로도, 경고로도 접지 않는다. */}
          {(() => {
            const n = (board.positions.rows ?? []).filter(isStopLossMissing).length
            return n > 0 ? (
              <div className={sharedStyles.stateError} role="status">
                ⚠️ 손절선이 없는 보유 {n}종목 — 데몬이 손절·익절 판정을 건너뜁니다. 보유 · 포착 탭에서 확인하세요.
              </div>
            ) : null
          })()}
          {snapshot.status === 'loading' && (
            <div className={sharedStyles.state}>스냅샷 불러오는 중...</div>
          )}

          {snapshot.status === 'error' && (
            <div className={sharedStyles.stateError}>
              <div>스냅샷 로드 실패: {snapshot.message}</div>
              <div className={sharedStyles.hint}>
                {/* ⛔ CLI 명령을 적지 마라(DaemonControl 의 2026-09-22 조항) — 복사된 명령은 드라이런 짝·동시 실행·
                    데몬 생존 가드를 전부 우회한다. 명령은 docs/COMMANDS.md 가 소유한다. */}
                거래일 장후에는 자동으로 만들어집니다. 오늘 데몬을 기동한 날은 <strong>제어</strong> 탭의{' '}
                <strong>장후 정산 지금 실행</strong> 으로 바로 만들 수 있습니다.
              </div>
            </div>
          )}

          {data && (
            <section className={sharedStyles.overview}>
              <RegimeBadge regime={data.regime} />
              {/* 오늘 실현은 일일 리스크 오늘 행에서(웹 현황 요약 줄 OverviewStrip 과 같은 규약) — 스냅샷 값은 어제 것일 수 있다. */}
              {(() => {
                const today = kstToday()
                const row = dailyRisk.error == null ? dailyRisk.row : null
                const riskToday = row != null && row.trade_date === today ? row : null
                return (
                  <PortfolioSummary
                    data={data.portfolio}
                    todayRealizedKRW={riskToday?.realized_pnl ?? null}
                    noTodayRecord={row != null && riskToday == null}
                    // 배지는 스냅샷 건수다 — 같은 날·같은 파티션일 때만(다른 파티션 건수를 이 값 옆에 붙이지 않는다).
                    snapshotToday={data.date === today && (data.dryRun ?? false) === riskDryRun}
                  />
                )
              })()}
            </section>
          )}

          {/* 국면 판정의 재료가 된 바깥 상황 — 국면 카드 옆(스펙 §3.7).
              오늘의 리스크 소진 현황도 같은 줄이다: 한도에 닿으면 신규 진입이 막힌다. */}
          <div className={shell.grid}>
            <MarketPulseCard />
            <DailyRiskCard
              row={dailyRisk.row}
              loading={dailyRisk.loading}
              error={dailyRisk.error}
              dryRun={riskDryRun}
            />
          </div>
        </>
      ),
    },
    {
      // 보유·포착 통합 보드 — 기존 4개 섹션(보유 포지션·오늘 체결·오늘 주문·전략 포착
      // 종목)을 대체한다(§5). 셋이 스냅샷(장후 기준)이라 장중에는 오늘을 말하지 못했고,
      // 포착 종목의 현재가는 로컬 파일에 아예 없었다.
      key: 'board',
      label: '보유 · 포착',
      // 보드는 안쪽 리스트가 스크롤한다 — 패널 높이를 끝까지 준다.
      // ★ 섹션 제목("보유 · 포착 / 60초 폴링 / DRY RUN")을 걷어냈다(2026-08-25 사용자 지시):
      //   탭 이름이 이미 같은 말을 한다.
      fill: true,
      render: () => (
        <>
          {/* ★ 이 보드가 어느 파티션을 보고 있는지는 **`riskDryRun`** 이 정한다 —
              헤더의 DRY RUN 배지는 `snapshot.dryRun`(장후 스냅샷)이라 **다른 변수다.**
              스냅샷이 없거나 스냅샷은 실거래인데 데몬이 드라이런이면, 이 표시가 없으면
              드라이런 더미 보유가 아무 경고 없이 실보유로 보인다(리뷰 차단). */}
          {riskDryRun && (
            <div className={sharedStyles.dryRunBanner}>
              ⚠️ 아래 <strong>보유 · 포착</strong>은 <strong>드라이런</strong> 파티션입니다 —
              실보유가 아닙니다.
            </div>
          )}
          <PortfolioBoard
            key={riskDryRun ? 'dry' : 'live'}
            positions={board.positions}
            watchlist={board.watchlist}
            now={nowMs}
            activity={{ fills: fillsState.fills, orders: board.todayOrders.rows }}
            strategies={rules.data?.strategies ?? null}
          />
        </>
      ),
    },
    {
      // "이 시스템이 돈을 벌고 있는가" — 산 종목의 성과.
      // ★ 파티션이 바뀌면 key 로 재마운트해 전략 선택을 초기화한다(웹과 같은 규약) —
      //   드라이런에서 고른 전략이 실거래 화면에 남으면 없는 전략을 고른 상태가 된다.
      key: 'record',
      label: '전략 성과',
      render: () => (
        <TrackRecordCard
          key={riskDryRun ? 'dry' : 'live'}
          state={fillsState}
          strategyNames={rules.data?.strategies ?? null}
          names={namesByTicker(board.positions.rows, board.watchlist.rows, signals.rows)}
        />
      ),
    },
    {
      // 날짜별 매도 실현 손익(웹과 같은 화면 · 후보 CI). 실거래 고정 — `riskDryRun` 과 무관.
      // 조회 훅은 탭 컴포넌트 안에 있어 이 탭을 볼 때만 돈다.
      key: 'calendar',
      label: '손익 달력',
      render: () => <PnlCalendar />,
    },
    {
      // 산 종목의 성과가 아니라 **사지 않은 후보**의 성과다(웹과 같은 자리).
      key: 'radar',
      label: '신호 레이더',
      render: () => (
        <SignalRadarCard
          rows={signals.rows}
          loading={signals.loading}
          error={signals.error}
          dryRun={riskDryRun}
          strategies={rules.data?.strategies ?? null}
        />
      ),
    },
    {
      // KOSPI100 업종별 트리맵 + 업종 지수 띠(후보 DH) — 장후 종가 기준 표시 전용. GUI 단독(웹은 후속 후보).
      key: 'sector',
      label: '섹터',
      render: () => <SectorHeatmap />,
    },
    {
      key: 'rules',
      // "지금 쓰는 값"(운용 원칙 · Supabase). 전략 관리는 바로 다음 탭이다(후보 CH · 2026-10-14
      // 사용자 판정 — 2026-08-25 지시 6 의 한 탭 합치기를 뒤집었다).
      label: '운용 원칙',
      render: () => (
        <>
          <OperatingRulesCard
            strategies={rules.data?.strategies ?? null}
            settings={rules.data?.settings ?? null}
            activeStrategyKey={rules.data?.activeStrategyKey ?? null}
            // 데몬이 안 돌거나 하트비트가 낡았으면 "지금 사용 중" 을 말하지 않는다.
            daemonStopped={!daemon.status?.running || daemon.status?.heartbeatStale === true}
            loading={rules.loading}
            loadError={rules.error}
          />
          {/* 운영규칙 9 — **탭마다 반복하지 않고 여기 한 번만 둔다**(2026-08-25 사용자 지시 · CH: 운용 원칙 탭에만). */}
          <Disclaimer text={data?.disclaimer ?? DISCLAIMER_FALLBACK} />
        </>
      ),
    },
    {
      key: 'strategies',
      // "다음 기동부터 쓸 값"(로컬 파일 · 편집). **웹에는 없다** — 전략 편집은 GUI 전용.
      label: '전략 관리',
      render: () => <StrategiesView strategies={strategiesHook} />,
    },
    {
      // 후보 DU — 과거 원천 재현(분석). GUI 전용 · 웹에 없다. 주문 경로 0.
      key: 'backtest',
      label: '백테스트',
      render: () => <BacktestView />,
    },
  ]


  return (
    <>
      <TabShell
        tabs={tabs}
        active={tab}
        onChange={setTab}
        override={
          showSettings ? (
            <SettingsView
              settings={settings}
              onboarding={onboarding}
              onClose={() => {
                setSettingsOpen(false)
                setFocusSection(null)
              }}
              focusSection={focusSection}
              autoStartTime={daemon.status?.autoStart.triggerTime ?? null}
            />
          ) : undefined
        }
        header={
          <>
          <div className={sharedStyles.header}>
            <div>
              <h1 className={sharedStyles.title}>자동매매 데몬 제어 GUI</h1>
              <p className={sharedStyles.subtitle}>KIS 자동매매 · 데몬 제어(로컬) + 스냅샷 관측</p>
            </div>
            <div className={sharedStyles.headerActions}>
              {snapshot.status === 'ready' && (
                <div className={sharedStyles.freshness}>
                  {/* loadedAt(fetch 시각)을 쓰면 불변인 번들 사본을 30초마다 다시 읽을 때마다
                      시계만 앞으로 가 실시간으로 갱신되는 것처럼 보인다. 생성 시각을 쓴다. */}
                  스냅샷 {snapshot.data.date} · 생성{' '}
                  {new Date(snapshot.data.generatedAt).toLocaleTimeString('ko-KR')}
                  {snapshot.data.mode === 'live' && (
                    <span className={sharedStyles.liveBadge}>LIVE</span>
                  )}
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
              {/* 전략 관리 버튼은 없앴다(사용자 지시 6) — `전략 관리` 탭이 그 자리다(CH).
                  설정만 헤더에 남는다: 온보딩이 강제로 여는 화면이라 탭 밖이어야 한다(§7.1.5). */}
              {!onboarding && (
                <button
                  type="button"
                  className={settingsStyles.btn}
                  onClick={() => (settingsOpen ? setSettingsOpen(false) : openSettings(null))}
                  aria-pressed={settingsOpen}
                >
                  {settingsOpen ? '← 돌아가기' : '⚙ 설정'}
                </button>
              )}
              <ThemeToggle theme={theme} onChange={setTheme} />
            </div>
          </div>

          {/* ★ 모드·가동·하트비트는 **어느 탭에서도 사라지지 않는다**(§7 · 리뷰 차단).
              이 표시가 `DaemonControl` 안에만 있던 동안에는 `제어` 탭을 벗어나는 순간
              데몬이 죽어도 화면이 말하지 않았다. */}
          <DaemonStatusBar status={daemon.status} />
          </>
        }
        banners={
          <>
            {settings.loadError && (
              <div className={sharedStyles.stateError}>{settings.loadError}</div>
            )}

            {/* 인증키 만료(DL) — 표시 전용 · 닫기 없음 · 문구는 main 이 만든다. */}
            <KeyExpiryBanner items={keyExpiry} />

            {/* 드라이런 포지션을 실거래 체결내역 옆에 아무 표시 없이 얹으면 가짜 보유를
                실보유로 오독한다. 불변식 — 경고 없이 렌더되면 안 된다.
                ★ 고정 헤더에 있으므로 어느 탭을 보고 있어도 사라지지 않는다. */}
            {live?.positionsSource === 'dryrun' && live.positions && live.positions.length > 0 && (
              <div className={sharedStyles.dryRunBanner}>
                ⚠️ <strong>보유 포지션</strong>은 <strong>드라이런</strong> 기록입니다 — 실보유가
                아닙니다. 체결·주문·실현손익은 장후 실거래 스냅샷 기준입니다.
              </div>
            )}

            {/* 계획 경고(Y-7) — 값만 표시한다(날짜·등급 판정은 main). 닫기 없음·행동 버튼 없음. */}
            {planBlocks === null && (
              <div className={sharedStyles.stateError}>
                ⚠️ 오늘 계획 파일을 읽지 못해 계획 경고를 확인할 수 없습니다.
              </div>
            )}
            {Array.isArray(planBlocks) && planBlocks.length > 0 && (
              <div className={sharedStyles.stateError}>
                ⚠️ 오늘 계획에 차단 경고 {planBlocks.length}건 — 보유 종목 손절 감시는 영향받지 않습니다.
                {planBlocks.map((b, i) => (
                  <div key={i} title={b.code}>
                    · {b.message}
                  </div>
                ))}
              </div>
            )}
          </>
        }
      />

      {/* QR은 열려 있는 동안만 존재한다 — 닫으면 언마운트되어 payload가 메모리에 남지 않는다. */}
      {qrOpen && <MobileQrDialog onClose={() => setQrOpen(false)} />}

      {/* 용어 가이드(S8b). 사전은 번들에 인라인돼 있어 IPC도 네트워크도 타지 않는다. */}
      {glossaryOpen && <GlossaryDialog onClose={() => setGlossaryOpen(false)} />}

      {/* 시작 인트로(AT-3) — TabShell 옆에 얹는 시각 레이어. 훅·자동 START/브리핑 타이머는 처음부터 돈다
          (⛔ 인트로가 끝나야 셸을 마운트하는 형태 금지 · G-AT3 ⓕ). */}
      <Intro />

      {/* 배경 효과 — 설정 탭에서 끈다(이 PC 의 화면 편의 · 매매와 무관) · 엑셀은 CSS 가 숨긴다 */}
      {ambientOn && <Ambient />}
    </>
  )
}
