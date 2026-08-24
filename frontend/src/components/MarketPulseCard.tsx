/**
 * Market Pulse 패널 — KOSPI · KOSDAQ · QQQ 카드 3개 (후보 X · 스펙 §3.6).
 *
 * **읽기 전용.** 주문 버튼 없음.
 * **스파크라인은 SVG 폴리라인 직접 그리기** — 라이브러리 도입 없음(스펙 결정 5).
 * **색은 토큰 참조만.** 하드코딩 없음.
 *
 * 소스가 0이면 패널 전체를 숨긴다(스펙 §3.5).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { PULSE_SOURCES, useMarketPulse, type MarketPulseSource } from '../hooks/useMarketPulse'
import styles from './MarketPulseCard.module.css'

interface Props {
  client: SupabaseClient
}

export function MarketPulseCard({ client }: Props) {
  const state = useMarketPulse(client)
  const { sources, loading, error } = state

  const sourcesPresent = PULSE_SOURCES.filter((s) => s in sources)

  // 성공 소스가 0이면 패널 통째로 숨긴다
  if (!loading && !error && sourcesPresent.length === 0) return null

  // 지적 3(B안): 신선도는 updatedAt(엔진이 준 파일 시각) 기반.
  // 소스 중 가장 최신 updatedAt 을 패널 갱신 시각으로 표시한다.
  const latestUpdatedAt = sourcesPresent.length > 0
    ? sourcesPresent.reduce<string | null>((acc, key) => {
        const at = sources[key]?.updatedAt ?? null
        if (acc === null) return at
        if (at === null) return acc
        return at > acc ? at : acc
      }, null)
    : null

  const updatedLabel = latestUpdatedAt
    ? new Date(latestUpdatedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })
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
              return <PulseSourceCard key={key} src={src} />
            })}
          </div>
          <p className={styles.footnote}>* 참고 지표 · 매매 판정에는 쓰지 않습니다.</p>
        </>
      )}
    </section>
  )
}

/* ── 개별 소스 카드 ──────────────────────────────────────── */

function PulseSourceCard({ src }: { src: MarketPulseSource }) {
  const now = new Date()
  const updatedAt = new Date(src.updatedAt)
  const hoursOld = (now.getTime() - updatedAt.getTime()) / (1000 * 60 * 60)
  const isStale = hoursOld > 24

  // 신선도 배지
  const badge = freshnessBadge(src.source, src.lastCloseAt, isStale)

  // 등락
  const changePct = src.changePct
  const changeSign = changePct == null ? '' : changePct > 0 ? '▲' : changePct < 0 ? '▼' : ''
  const changeClass =
    changePct == null ? styles.flat : changePct > 0 ? styles.up : changePct < 0 ? styles.down : styles.flat

  // 가격 표기
  const priceStr = formatPrice(src.lastClose, src.currency)

  // QQQ 부제
  const isQqq = src.source === 'QQQ'

  return (
    <div className={`${styles.card} ${isStale ? styles.cardStale : ''}`}>
      <div className={styles.cardHead}>
        <span className={styles.cardName}>{src.source}</span>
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

/* ── 신선도 배지 계산 ────────────────────────────────────── */

function freshnessBadge(
  source: string,
  lastCloseAt: string | null,
  isStale: boolean,
): { label: string; cls: string } {
  if (isStale) return { label: '낡음', cls: styles.badgeStale }

  // QQQ는 우리 장 시간에 닫혀 있어 항상 밤새 값
  if (source === 'QQQ') return { label: '밤새 값', cls: styles.badgeOvernight }

  // 오늘 KST 날짜와 비교
  const todayKst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date())
  if (lastCloseAt && lastCloseAt >= todayKst) {
    return { label: '장 마감', cls: styles.badgeClosed }
  }
  return { label: '밤새 값', cls: styles.badgeOvernight }
}

/* ── 가격 포맷 ───────────────────────────────────────────── */

function formatPrice(price: number | null, currency: string): string {
  if (price == null) return '—'
  if (currency === 'KRW') {
    return new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 }).format(price)
  }
  // USD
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

  // 색: 첫 점 vs 끝 점 기준
  const first = values[0]
  const last = values[values.length - 1]
  const colorVar = last > first ? 'var(--color-up)' : last < first ? 'var(--color-down)' : 'var(--color-flat)'

  // 마지막 점 강조 원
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
