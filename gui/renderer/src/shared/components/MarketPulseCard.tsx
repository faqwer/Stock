/**
 * Market Pulse 패널 — GUI 버전 (후보 X · 스펙 §3.7).
 *
 * 웹 버전과 로직은 같고, 데이터 소스가 다르다:
 *   - 웹: Supabase 60초 폴링
 *   - GUI: `window.marketPulse.read()` IPC 60초 폴링
 *
 * GUI CSS 컨벤션: rem 직접 값 (`--space-*` 토큰 없음 — CLAUDE.md 함정).
 * 색은 전부 토큰 참조.
 *
 * **읽기 전용.** 주문·편집 없음.
 * **스파크라인은 SVG 폴리라인 직접 그리기** — 라이브러리 도입 없음(스펙 결정 5).
 */

import { useMarketPulse } from '../../hooks/useMarketPulse'
import type { MarketPulseSourceData } from '../../types/daemon'
import styles from './MarketPulseCard.module.css'

const PULSE_SOURCES = ['KOSPI', 'KOSDAQ', 'QQQ'] as const

export default function MarketPulseCard() {
  const { data, loading, error } = useMarketPulse()

  const sources = data?.sources ?? {}
  const sourcesPresent = PULSE_SOURCES.filter((s) => s in sources)

  // 성공 소스가 0이면 패널 통째로 숨긴다(스펙 §3.5)
  if (!loading && !error && sourcesPresent.length === 0) return null

  const updatedAt = data?.updatedAt
  const updatedLabel = updatedAt
    ? new Date(updatedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })
    : ''

  return (
    <section className={styles.panel}>
      <div className={styles.panelHead}>
        <h2 className={styles.panelTitle}>시장 지표</h2>
        {updatedLabel && <span className={styles.panelMeta}>갱신 {updatedLabel}</span>}
      </div>

      {error && (
        <p className={styles.empty}>지표를 불러오지 못했습니다 — {error}</p>
      )}

      {loading && !error && (
        <p className={styles.empty}>불러오는 중…</p>
      )}

      {!loading && !error && sourcesPresent.length > 0 && (
        <>
          <div className={styles.grid}>
            {PULSE_SOURCES.map((key) => {
              const src = sources[key]
              if (!src) return null
              return <PulseSourceCard key={key} srcKey={key} src={src} updatedAt={data?.updatedAt} />
            })}
          </div>
          <p className={styles.footnote}>* 참고 지표 · 매매 판정에는 쓰지 않습니다.</p>
        </>
      )}
    </section>
  )
}

/* ── 개별 소스 카드 ──────────────────────────────────────── */

interface CardProps {
  srcKey: string
  src: MarketPulseSourceData
  updatedAt: string | undefined
}

function PulseSourceCard({ srcKey, src, updatedAt }: CardProps) {
  // 지적 4: undefined/빈 문자열 을 단일 경로로 처리.
  // updatedAt 없으면 낡음으로 간주하고 이후 계산 생략.
  const now = new Date()
  const updatedMs = updatedAt ? new Date(updatedAt).getTime() : NaN
  const isStale = !updatedAt || isNaN(updatedMs) || (now.getTime() - updatedMs) / (1000 * 60 * 60) > 24

  const badge = freshnessBadge(srcKey, src.lastCloseAt, isStale)

  const changePct = src.changePct
  const changeSign = changePct == null ? '' : changePct > 0 ? '▲' : changePct < 0 ? '▼' : ''
  const changeClass =
    changePct == null ? styles.flat : changePct > 0 ? styles.up : changePct < 0 ? styles.down : styles.flat

  const priceStr = formatPrice(src.lastClose, src.currency)
  const isQqq = srcKey === 'QQQ'

  return (
    <div className={`${styles.card} ${isStale ? styles.cardStale : ''}`}>
      <div className={styles.cardHead}>
        <span className={styles.cardName}>{srcKey}</span>
        <span className={`${styles.badge} ${badge.cls}`}>{badge.label}</span>
      </div>

      {isQqq && (
        <span className={styles.cardSub}>NASDAQ-100 ETF</span>
      )}

      <div className={styles.valueRow}>
        <span className={styles.price}>{priceStr}</span>
        {src.currency === 'USD' && <span className={styles.currency}>USD</span>}
      </div>

      {changePct != null ? (
        <span className={`${styles.change} ${changeClass}`}>
          {changeSign} {Math.abs(changePct).toFixed(2)}%
        </span>
      ) : (
        <span className={`${styles.change} ${styles.flat}`}>—</span>
      )}

      <Sparkline closes={src.closes} />
    </div>
  )
}

/* ── 신선도 배지 ─────────────────────────────────────────── */

function freshnessBadge(
  source: string,
  lastCloseAt: string | null | undefined,
  isStale: boolean,
): { label: string; cls: string } {
  if (isStale) return { label: '낡음', cls: styles.badgeStale }
  if (source === 'QQQ') return { label: '밤새 값', cls: styles.badgeOvernight }
  const todayKst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date())
  if (lastCloseAt && lastCloseAt >= todayKst) {
    return { label: '장 마감', cls: styles.badgeClosed }
  }
  return { label: '밤새 값', cls: styles.badgeOvernight }
}

/* ── 가격 포맷 ───────────────────────────────────────────── */

function formatPrice(price: number | null | undefined, currency: string): string {
  if (price == null) return '—'
  if (currency === 'KRW') {
    return new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 }).format(price)
  }
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(price)
}

/* ── SVG 스파크라인 ──────────────────────────────────────── */

const SPARK_W = 120
const SPARK_H = 32
const PAD_X = 2
const PAD_Y = 3

interface SparkProps {
  closes: Array<[string, number]>
}

function Sparkline({ closes }: SparkProps) {
  if (closes.length < 2) {
    return (
      <div className={styles.sparkWrap}>
        <svg
          className={styles.spark}
          viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        />
      </div>
    )
  }

  const values = closes.map(([, v]) => v)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = max - min || 1

  const toX = (i: number) => PAD_X + (i / (closes.length - 1)) * (SPARK_W - PAD_X * 2)
  const toY = (v: number) => PAD_Y + (1 - (v - min) / range) * (SPARK_H - PAD_Y * 2)

  const points = values.map((v, i) => `${toX(i).toFixed(1)},${toY(v).toFixed(1)}`).join(' ')

  const first = values[0]
  const last = values[values.length - 1]
  const colorVar = last > first ? 'var(--color-up)' : last < first ? 'var(--color-down)' : 'var(--color-flat)'

  const lastX = toX(closes.length - 1)
  const lastY = toY(last)

  return (
    <div className={styles.sparkWrap}>
      <svg
        className={styles.spark}
        viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
        preserveAspectRatio="none"
        role="img"
      >
        <title>최근 20영업일 종가 흐름</title>
        <polyline
          points={points}
          fill="none"
          stroke={colorVar}
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
        <circle
          cx={lastX}
          cy={lastY}
          r="2"
          fill={colorVar}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </div>
  )
}
