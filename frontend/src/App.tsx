import { useMemo, useState } from 'react'

import Disclaimer from './components/Disclaimer'
import PortfolioSummary from './components/PortfolioSummary'
import PositionList from './components/PositionList'
import RegimeBadge from './components/RegimeBadge'
import ThemeToggle from './components/ThemeToggle'
import TradeLog from './components/TradeLog'
import FillLog from './components/FillLog'
import WatchlistPanel from './components/WatchlistPanel'
import StockDetail, { type DetailTarget } from './components/StockDetail'
import DaemonControl from './components/DaemonControl'
import { useDaemon } from './hooks/useDaemon'
import { useSnapshot } from './hooks/useSnapshot'
import { useTheme } from './hooks/useTheme'
import styles from './App.module.css'

/** 상세 패널 선택 상태. 라우터를 두지 않는다 — 화면 하나에 오버레이 하나다. */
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
  // 덮지 **않는 것**: todayTrades·todayFills·실현손익·watchlist·regime. 이들은 §4.4의
  // 필터 등식에 의존해서 제어 서버가 재현하면 두 집계가 조용히 어긋난다(장후 기준 유지).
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
    <div className={styles.shell}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>자동매매 대시보드</h1>
          <p className={styles.subtitle}>
            KIS 모의투자 · 장전 브리핑 → 장중 데몬 → 장후 정산
          </p>
        </div>
        <div className={styles.headerActions}>
          {snapshot.status === 'ready' && (
            <div className={styles.freshness}>
              스냅샷 {snapshot.data.date} · 갱신 {snapshot.loadedAt.toLocaleTimeString('ko-KR')}
              {snapshot.data.mode === 'live' && <span className={styles.liveBadge}>LIVE</span>}
              {/* 드라이런은 실적이 아니다. mode와 별개 축이라 LIVE와 함께 뜰 수 있다.
                  2026-08-03(S-1)부터 포지션 파일도 모드별로 분리돼 스냅샷 전체가
                  드라이런 기준이다 — "집계" 한정을 걷어냈다. */}
              {snapshot.data.dryRun && (
                <span
                  className={styles.dryRunBadge}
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

      {/* 로컬 dev 전용. 배포본에서는 status가 null이라 패널이 렌더되지 않는다. */}
      <DaemonControl daemon={daemon} />

      {/* 드라이런 포지션을 실거래 체결내역 옆에 아무 표시 없이 얹으면 가짜 보유를
          실보유로 오독한다. 배포 스냅샷은 실거래 전용이므로(S-3) 경고가 필수다. */}
      {live?.positionsSource === 'dryrun' && live.positions && live.positions.length > 0 && (
        <div className={styles.dryRunBanner}>
          ⚠️ 아래 <strong>보유 포지션</strong>은 <strong>드라이런</strong> 기록입니다 — 실보유가
          아닙니다. 체결·주문·실현손익은 장후 실거래 스냅샷 기준입니다.
        </div>
      )}

      {snapshot.status === 'loading' && (
        <div className={styles.state}>스냅샷 불러오는 중...</div>
      )}

      {snapshot.status === 'error' && (
        <div className={styles.stateError}>
          <div>스냅샷 로드 실패: {snapshot.message}</div>
          <div className={styles.hint}>
            <code>node --env-file=.env scripts/settle-day.mjs</code> 를 먼저 실행해 스냅샷을 생성하세요.
          </div>
        </div>
      )}

      {data && (
        <main className={styles.main}>
          <section className={styles.overview}>
            <RegimeBadge regime={data.regime} />
            <PortfolioSummary data={data.portfolio} />
          </section>

          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>
              보유 포지션
              {/* 기준 시각은 positions 파일의 updatedAt이다. 브라우저 fetch 시각을 쓰면
                  낡음이 숨는다(상세 뷰 A-5와 같은 규칙). */}
              {live && (
                <span className={styles.sectionMeta}>
                  {live.running
                    ? `장중 실시간 · ${clock(live.positionsUpdatedAt)} 기준`
                    : `마지막 기록 ${clock(live.positionsUpdatedAt)}`}
                  {live.positionsSource === 'dryrun' && (
                    <span className={styles.dryRunBadge}>DRY RUN</span>
                  )}
                </span>
              )}
            </h2>
            <PositionList
              positions={data.positions}
              onSelect={(ticker) => setSelected({ kind: 'position', ticker })}
            />
          </section>

          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>
              오늘 체결
              {live && <span className={styles.sectionMeta}>장후 기준</span>}
            </h2>
            <FillLog fills={data.todayFills ?? []} />
          </section>

          <section className={styles.grid2}>
            <div>
              <h2 className={styles.sectionTitle}>
                오늘 주문
                {live && <span className={styles.sectionMeta}>장후 기준</span>}
              </h2>
              <TradeLog trades={data.todayTrades} />
            </div>
            <div>
              <h2 className={styles.sectionTitle}>관심 종목</h2>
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
