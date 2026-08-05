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
import { useSnapshot } from './hooks/useSnapshot'
import { useTheme } from './hooks/useTheme'
import styles from './App.module.css'

/** 상세 패널 선택 상태. 라우터를 두지 않는다 — 화면 하나에 오버레이 하나다. */
type Selected = { kind: 'position' | 'watch'; ticker: string } | null

export default function App() {
  const [theme, setTheme] = useTheme()
  const snapshot = useSnapshot()
  const [selected, setSelected] = useState<Selected>(null)

  // 웹은 Electron이 밀어올린 스냅샷만 렌더한다(세션 4·스펙 §6·§B).
  // 장중 라이브 오버레이·드라이런 배너는 데몬 제어와 함께 제거됐다 — 배포 스냅샷은
  // S-3에 의해 실거래만 올라오고, 드라이런 판정은 W-2가 GUI에서 차단한다.
  const data = snapshot.status === 'ready' ? snapshot.data : null

  // 티커만 들고 있다가 렌더 시점의 데이터에서 찾는다. 종목이 사라지면(정산으로 청산)
  // target이 null이 되어 패널이 닫힌다.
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
            </div>
          )}
          <ThemeToggle theme={theme} onChange={setTheme} />
        </div>
      </header>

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
            <h2 className={styles.sectionTitle}>보유 포지션</h2>
            <PositionList
              positions={data.positions}
              onSelect={(ticker) => setSelected({ kind: 'position', ticker })}
            />
          </section>

          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>오늘 체결</h2>
            <FillLog fills={data.todayFills ?? []} />
          </section>

          <section className={styles.grid2}>
            <div>
              <h2 className={styles.sectionTitle}>오늘 주문</h2>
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
