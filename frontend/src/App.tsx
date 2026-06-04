import { useState, useEffect, useCallback } from 'react'
import type { InvestmentReport, ReportListItem } from './types/report'
import { reportList } from './data/reportList'
import { useTheme } from './hooks/useTheme'
import ReportList from './components/ReportList'
import InvestmentReportView from './components/InvestmentReport'
import DiscoveryPanel from './components/DiscoveryPanel'
import ThemeToggle from './components/ThemeToggle'
import styles from './App.module.css'

type Tab = 'reports' | 'discovery'

const DELETED_TICKERS_KEY = 'investment-report:deleted-tickers'

function loadDeletedTickers(): Set<string> {
  try {
    const raw = localStorage.getItem(DELETED_TICKERS_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return new Set<string>(parsed)
  } catch {
    // 파싱 실패 시 빈 셋으로 초기화
  }
  return new Set()
}

function saveDeletedTickers(tickers: Set<string>): void {
  localStorage.setItem(DELETED_TICKERS_KEY, JSON.stringify([...tickers]))
}

export default function App() {
  const [theme, setTheme] = useTheme()
  const [tab, setTab] = useState<Tab>('reports')
  const [deletedTickers, setDeletedTickers] = useState<Set<string>>(loadDeletedTickers)

  const visibleItems = reportList.filter((item) => !deletedTickers.has(item.ticker))

  const [selectedItem, setSelectedItem] = useState<ReportListItem | null>(
    visibleItems.length > 0 ? visibleItems[0] : null
  )
  const [report, setReport] = useState<InvestmentReport | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadReport = useCallback(async (item: ReportListItem) => {
    setLoading(true)
    setError(null)
    setReport(null)
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}reports/${item.filePath}.json`)
      if (!res.ok) throw new Error(`리포트를 불러오지 못했습니다. (${res.status})`)
      const data: InvestmentReport = await res.json()
      setReport(data)
    } catch (e) {
      setError(e instanceof Error ? e.message : '알 수 없는 오류가 발생했습니다.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (selectedItem) {
      loadReport(selectedItem)
    } else {
      setReport(null)
      setError(null)
    }
  }, [selectedItem, loadReport])

  const handleDelete = useCallback((ticker: string) => {
    const target = reportList.find((i) => i.ticker === ticker)
    const name = target?.name ?? ticker
    if (!window.confirm(`"${name}" 리포트를 목록에서 삭제하시겠습니까?\n(새로고침 후에도 삭제 상태가 유지됩니다)`)) return

    setDeletedTickers((prev) => {
      const next = new Set(prev)
      next.add(ticker)
      saveDeletedTickers(next)
      return next
    })

    setSelectedItem((prev) => {
      if (prev?.ticker !== ticker) return prev
      // 삭제된 항목이 선택 중이면 다음 표시 가능 항목으로 이동
      const remaining = reportList.filter((i) => i.ticker !== ticker && !deletedTickers.has(i.ticker))
      return remaining.length > 0 ? remaining[0] : null
    })
  }, [deletedTickers])

  const handleRestore = useCallback(() => {
    setDeletedTickers(new Set())
    saveDeletedTickers(new Set())
    // 복원 후 첫 번째 항목 자동 선택
    if (reportList.length > 0) {
      setSelectedItem(reportList[0])
    }
  }, [])

  return (
    <div className={styles.shell}>
      <ThemeToggle theme={theme} onChange={setTheme} />
      <nav className={styles.tabBar} aria-label="페이지 탭">
        <button
          type="button"
          className={`${styles.tab} ${tab === 'reports' ? styles.active : ''}`}
          onClick={() => setTab('reports')}
          aria-current={tab === 'reports'}
        >
          종목 리포트
        </button>
        <button
          type="button"
          className={`${styles.tab} ${tab === 'discovery' ? styles.active : ''}`}
          onClick={() => setTab('discovery')}
          aria-current={tab === 'discovery'}
        >
          🚀 유망 발굴
        </button>
      </nav>

      {tab === 'reports' ? (
        <div className={styles.layout}>
          <ReportList
            items={visibleItems}
            selectedTicker={selectedItem?.ticker ?? null}
            onSelect={setSelectedItem}
            onDelete={handleDelete}
            hasDeleted={deletedTickers.size > 0}
            onRestore={handleRestore}
          />
          <InvestmentReportView report={report} loading={loading} error={error} />
        </div>
      ) : (
        <DiscoveryPanel />
      )}
    </div>
  )
}
