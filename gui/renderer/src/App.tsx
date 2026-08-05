import { useMemo, useState } from 'react'

import Disclaimer from '@shared/components/Disclaimer'
import FillLog from '@shared/components/FillLog'
import PortfolioSummary from '@shared/components/PortfolioSummary'
import PositionList from '@shared/components/PositionList'
import RegimeBadge from '@shared/components/RegimeBadge'
import StockDetail, { type DetailTarget } from '@shared/components/StockDetail'
import ThemeToggle from '@shared/components/ThemeToggle'
import TradeLog from '@shared/components/TradeLog'
import WatchlistPanel from '@shared/components/WatchlistPanel'
import { useSnapshot } from '@shared/hooks/useSnapshot'
import { useTheme } from '@shared/hooks/useTheme'
// 레이아웃 CSS도 웹과 공유한다 — 카드·그리드·배지 마크업을 두 벌 유지하지 않는다.
import sharedStyles from '@shared/App.module.css'

import DaemonControl from './components/DaemonControl'
import { useDaemon } from './hooks/useDaemon'

/**
 * Electron 렌더러 진입 화면.
 *
 * `frontend/src`의 스냅샷 뷰 컴포넌트를 `@shared` alias로 그대로 재사용한다
 * (§아키텍처 결정 2 — 복제하면 표시 로직이 조용히 갈라진다). `DaemonControl`·`useDaemon`만
 * Electron 전용(gui/renderer/src)이다.
 *
 * 장중 라이브 오버레이 병합(아래 useMemo)은 원본 웹 App.tsx의 로직을 그대로 옮겼다 —
 * **이게 Electron 화면의 핵심 가치다**(웹은 세션 4에서 이 병합을 제거하고 푸시된
 * 스냅샷만 보여준다).
 *
 * ── 스냅샷 로딩 경로의 차이(웹 대비) ──
 * `useSnapshot`(@shared)은 원본 그대로 `fetch('${BASE_URL}state/snapshot.json')`을 쓴다.
 * 웹은 Vercel이 매 배포마다 이 정적 파일을 새로 서빙하지만, Electron은 `vite build` 산출물을
 * `loadFile()`로 여는 구조라서(§아키텍처 결정 1) 이 스냅샷도 **렌더러 빌드 시점에 고정**된다
 * — `gui/renderer/vite.config.ts`의 `publicDir`이 `frontend/public`을 가리키게 해서 같은
 * 파일을 그대로 번들에 포함시켰다. 즉 리포의 `frontend/public/state/snapshot.json`이 바뀌어도
 * (예: 세션 3의 "웹 갱신" 푸시) **렌더러를 다시 빌드하기 전까지는 반영되지 않는다.**
 * 장중 포지션만은 `window.daemon.status()`의 라이브 오버레이로 실시간 갱신되므로(위 useMemo)
 * "보유 포지션" 카드는 최신이지만, watchlist·체결·주문·국면·면책 문구 등 나머지 필드는
 * 마지막 빌드 시점 값이다. 라이브 파일 재읽기가 필요해지면 별도 IPC 채널(예: `state:read`)이
 * 필요하며, 이는 이번 세션 범위(gui/main 변경 금지) 밖이라 보고로 남긴다.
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
  const [selected, setSelected] = useState<Selected>(null)

  const live = daemon.status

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
          <ThemeToggle theme={theme} onChange={setTheme} />
        </div>
      </header>

      <DaemonControl daemon={daemon} />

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
              <h2 className={sharedStyles.sectionTitle}>관심 종목</h2>
              <WatchlistPanel
                items={data.watchlist}
                onSelect={(ticker) => setSelected({ kind: 'watch', ticker })}
              />
            </div>
          </section>

          <Disclaimer text={data.disclaimer} />
        </main>
      )}

      {target && data && (
        <StockDetail
          target={target}
          theme={theme}
          disclaimer={data.disclaimer}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  )
}
