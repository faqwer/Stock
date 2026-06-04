import { useEffect, useMemo, useState } from 'react'
import type { DiscoveryListData, DiscoveryStyle, RiskLevel } from '../types/report'
import styles from './DiscoveryPanel.module.css'

/** 위험등급 → 톤 클래스 (Low=좋음/녹색, Medium=보통, High=위험/빨강) */
const RISK_CLASS: Record<RiskLevel, string> = {
  Low: styles.riskLow,
  Medium: styles.riskMedium,
  High: styles.riskHigh,
}

const RISK_LABEL: Record<RiskLevel, string> = {
  Low: '낮음',
  Medium: '보통',
  High: '높음',
}

const STYLE_LABEL: Record<DiscoveryStyle, string> = {
  momentum: '모멘텀',
  stable: '안정',
}

/** style 미지정은 momentum으로 간주 */
function styleOf(s: { style?: DiscoveryStyle }): DiscoveryStyle {
  return s.style ?? 'momentum'
}

/** 로컬 기준 오늘 날짜 YYYY-MM-DD */
function todayLocal(): string {
  const d = new Date()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${mm}-${dd}`
}

/** 추천강도(1~5)를 별로 표기 */
function convictionStars(n: number): string {
  const filled = Math.max(0, Math.min(5, Math.round(n)))
  return '★'.repeat(filled) + '☆'.repeat(5 - filled)
}

type StyleFilter = 'all' | DiscoveryStyle

export default function DiscoveryPanel() {
  const [data, setData] = useState<DiscoveryListData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [styleFilter, setStyleFilter] = useState<StyleFilter>('all')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    fetch(`${import.meta.env.BASE_URL}discovery/discovered-list.json`)
      .then((res) => {
        if (!res.ok) throw new Error(`발굴 리스트를 불러오지 못했습니다. (${res.status})`)
        return res.json()
      })
      .then((json: DiscoveryListData) => {
        if (!cancelled) setData(json)
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : '알 수 없는 오류가 발생했습니다.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // 다른 날에 조회하면 초기화: 데이터의 기준일이 오늘과 다르면 리스트를 비운 것으로 취급
  const isStale = !!data && (!data.asOfDate || data.asOfDate !== todayLocal())
  const fresh = data && !isStale ? data : null

  const counts = useMemo(() => {
    const all = fresh?.stocks ?? []
    return {
      all: all.length,
      momentum: all.filter((s) => styleOf(s) === 'momentum').length,
      stable: all.filter((s) => styleOf(s) === 'stable').length,
    }
  }, [fresh])

  const visibleStocks = useMemo(() => {
    const all = fresh?.stocks ?? []
    if (styleFilter === 'all') return all
    return all.filter((s) => styleOf(s) === styleFilter)
  }, [fresh, styleFilter])

  if (loading) {
    return (
      <main className={styles.panel}>
        <p className={styles.stateMessage}>발굴 리스트를 불러오는 중…</p>
      </main>
    )
  }

  if (error) {
    return (
      <main className={styles.panel}>
        <p className={styles.stateMessage}>{error}</p>
      </main>
    )
  }

  const hasFresh = fresh && fresh.stocks.length > 0

  return (
    <main className={styles.panel}>
      <header className={styles.header}>
        <div className={styles.titleRow}>
          <h1 className={styles.title}>🚀 유망 종목 발굴</h1>
          <span className={styles.scope}>{data?.marketScope || 'KOSPI/KOSDAQ'}</span>
        </div>
        {hasFresh ? (
          <p className={styles.asOf}>기준일 {fresh!.asOfDate} · 성장·모멘텀 + 안정형 탐색 스캔</p>
        ) : (
          <p className={styles.asOf}>성장·모멘텀 + 안정형 탐색 스캔</p>
        )}
      </header>

      {!hasFresh ? (
        <div className={styles.empty}>
          <p className={styles.emptyTitle}>
            {isStale ? '오늘 발굴된 리스트가 없습니다.' : '아직 발굴 리스트가 없습니다.'}
          </p>
          <p className={styles.emptyHint}>
            {isStale
              ? `이전 발굴 리스트(${data?.asOfDate})는 오늘 날짜와 달라 초기화되었습니다. "유망한 종목 발굴해줘"로 새로 생성하세요.`
              : '"요즘 유망한 종목 발굴해줘" 라고 요청하면 현재 시장의 주도 테마와 종목 리스트가 여기에 채워집니다.'}
          </p>
        </div>
      ) : (
        <>
          {fresh!.leadingThemes.length > 0 && (
            <section className={styles.themes}>
              <h2 className={styles.sectionTitle}>주도 섹터/테마</h2>
              <ul className={styles.themeList}>
                {fresh!.leadingThemes.map((t) => (
                  <li key={t.name} className={styles.themeChip}>
                    <span className={styles.themeName}>{t.name}</span>
                    <span className={styles.themeReason}>{t.reason}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className={styles.listSection}>
            <div className={styles.listHeader}>
              <h2 className={styles.sectionTitle}>발굴 종목 ({visibleStocks.length})</h2>
              <div className={styles.filterGroup} role="group" aria-label="유형 필터">
                <button
                  type="button"
                  className={`${styles.filterBtn} ${styleFilter === 'all' ? styles.filterActive : ''}`}
                  onClick={() => setStyleFilter('all')}
                >
                  전체 {counts.all}
                </button>
                <button
                  type="button"
                  className={`${styles.filterBtn} ${styleFilter === 'momentum' ? styles.filterActive : ''}`}
                  onClick={() => setStyleFilter('momentum')}
                >
                  모멘텀 {counts.momentum}
                </button>
                <button
                  type="button"
                  className={`${styles.filterBtn} ${styleFilter === 'stable' ? styles.filterActive : ''}`}
                  onClick={() => setStyleFilter('stable')}
                >
                  안정 {counts.stable}
                </button>
              </div>
            </div>

            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th className={styles.colRank}>#</th>
                    <th className={styles.colName}>종목</th>
                    <th className={styles.colStyle}>유형</th>
                    <th className={styles.colSector}>섹터/테마</th>
                    <th className={styles.colConv}>추천강도</th>
                    <th className={styles.colRisk}>위험</th>
                    <th className={styles.colSignals}>핵심 신호</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleStocks.map((s, i) => {
                    const st = styleOf(s)
                    return (
                      <tr key={s.ticker}>
                        <td className={styles.colRank}>{i + 1}</td>
                        <td className={styles.colName}>
                          <span className={styles.stockName}>{s.name}</span>
                          <span className={styles.stockMeta}>
                            {s.ticker} · {s.market}
                          </span>
                          {s.comment && <span className={styles.stockComment}>{s.comment}</span>}
                        </td>
                        <td className={styles.colStyle}>
                          <span className={`${styles.styleBadge} ${st === 'stable' ? styles.styleStable : styles.styleMomentum}`}>
                            {STYLE_LABEL[st]}
                          </span>
                        </td>
                        <td className={styles.colSector}>{s.sector}</td>
                        <td className={styles.colConv}>
                          <span className={styles.stars} title={`추천강도 ${s.conviction}/5`}>
                            {convictionStars(s.conviction)}
                          </span>
                        </td>
                        <td className={styles.colRisk}>
                          <span className={`${styles.riskBadge} ${RISK_CLASS[s.riskLevel] ?? ''}`}>
                            {RISK_LABEL[s.riskLevel] ?? s.riskLevel}
                          </span>
                        </td>
                        <td className={styles.colSignals}>
                          <span className={styles.signalTags}>
                            {s.signals.map((sig) => (
                              <span key={sig} className={styles.signalTag}>
                                {sig}
                              </span>
                            ))}
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <p className={styles.nextStep}>
            관심 종목은 <strong>"○○ 분석해줘"</strong>로 재무·뉴스·업종 종합 분석을 실행해 정량 검증하세요.
          </p>
        </>
      )}

      <footer className={styles.disclaimer}>
        {data?.disclaimer || '본 자료는 정보 제공 목적의 탐색적 스캔이며 투자 권유가 아닙니다.'}
      </footer>
    </main>
  )
}
