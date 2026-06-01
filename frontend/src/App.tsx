import { useState, useEffect, useCallback } from 'react'
import type { InvestmentReport, ReportListItem } from './types/report'
import { reportList } from './data/reportList'
import ReportList from './components/ReportList'
import InvestmentReportView from './components/InvestmentReport'
import styles from './App.module.css'

export default function App() {
  const [selectedItem, setSelectedItem] = useState<ReportListItem | null>(
    reportList.length > 0 ? reportList[0] : null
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
    }
  }, [selectedItem, loadReport])

  return (
    <div className={styles.layout}>
      <ReportList
        items={reportList}
        selectedTicker={selectedItem?.ticker ?? null}
        onSelect={setSelectedItem}
      />
      <InvestmentReportView report={report} loading={loading} error={error} />
    </div>
  )
}
