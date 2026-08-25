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

import { useEffect, useRef, useState } from 'react'
import { useMarketPulse } from '../../hooks/useMarketPulse'
import type { MarketPulseIntradaySourceData, MarketPulseSourceData } from '../../types/daemon'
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
              return (
                <PulseSourceCard
                  key={key}
                  srcKey={key}
                  src={src}
                  intra={data?.intraday?.sources?.[key] ?? null}
                  updatedAt={data?.updatedAt}
                />
              )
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
  /** 오늘 5분봉 곡선. 없으면 EOD 20일 종가를 그린다. QQQ 는 항상 null. */
  intra: MarketPulseIntradaySourceData | null
  updatedAt: string | undefined
}

function PulseSourceCard({ srcKey, src, intra, updatedAt }: CardProps) {
  // 지적 4: undefined/빈 문자열 을 단일 경로로 처리.
  // updatedAt 없으면 낡음으로 간주하고 이후 계산 생략.
  const now = new Date()
  const updatedMs = updatedAt ? new Date(updatedAt).getTime() : NaN
  const eodStale = !updatedAt || isNaN(updatedMs) || (now.getTime() - updatedMs) / (1000 * 60 * 60) > 24

  // 오늘 일중 곡선이 있으면 그것이 카드의 원천이 된다 — 값·등락률·스파크라인이 함께 옮겨간다.
  // 절반만 옮기면 "20일 곡선 위에 장중 등락률" 같은 어긋난 카드가 된다.
  const live = intra != null && intra.points.length >= 2 && intra.date === todayKstCompact()

  // 일중 곡선이 살아 있으면 EOD 신선도는 의미가 없다 — 오늘 값을 보고 있다.
  const isStale = !live && eodStale

  const badge = live
    ? { label: '장중', cls: styles.badgeLive }
    : freshnessBadge(srcKey, src.lastCloseAt, isStale)

  const changePct = live ? intra.changePct : src.changePct
  const changeSign = changePct == null ? '' : changePct > 0 ? '▲' : changePct < 0 ? '▼' : ''
  const changeClass =
    changePct == null ? styles.flat : changePct > 0 ? styles.up : changePct < 0 ? styles.down : styles.flat

  const priceStr = formatPrice(live ? intra.lastValue : src.lastClose, src.currency)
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

      <Sparkline
        points={live ? intra.points : src.closes}
        label={live ? `오늘 · 5분 (${hhmmLabel(intra.asOf)} 기준)` : '최근 20영업일'}
      />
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


/** KST 오늘 YYYYMMDD. 일중 곡선은 오늘 것만 의미가 있다. */
function todayKstCompact(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date()).replace(/-/g, '')
}

/** '0920' → '09:20'. 일중 캡션 전용. */
function hhmmLabel(hhmm: string): string {
  return /^\d{4}$/.test(hhmm) ? `${hhmm.slice(0, 2)}:${hhmm.slice(2)}` : hhmm
}

/* ── SVG 스파크라인 ──────────────────────────────────────────
   래퍼 폭을 실측해 viewBox 를 1:1 로 맞춘다. preserveAspectRatio="none"
   으로 늘리면 좌표계가 x 축으로만 2~3배 늘어나 선이 찌그러져 보인다.
   끝점 마커 없음 — 실선만 (2026-08-25 사용자 요청). */

const SPARK_W_FALLBACK = 120
const SPARK_H = 32
const PAD_X = 2
const PAD_Y = 3

interface SparkProps {
  /** [x키, 값] — 오래된 것부터. EOD 면 [YYYYMMDD, 종가], 장중이면 [HHMM, 지수값]. */
  points: Array<[string, number]>
  /** 캡션 겸 접근성 텍스트. 어느 축을 보고 있는지 화면이 밝힌다. */
  label: string
}

function Sparkline({ points: input, label }: SparkProps) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(SPARK_W_FALLBACK)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const w = Math.round(entries[0].contentRect.width)
      if (w > 0) setWidth(w)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const values = input.map(([, v]) => v)
  const hasLine = values.length >= 2

  const min = hasLine ? Math.min(...values) : 0
  const max = hasLine ? Math.max(...values) : 0
  const range = max - min || 1

  const toX = (i: number) => PAD_X + (i / (values.length - 1)) * (width - PAD_X * 2)
  const toY = (v: number) => PAD_Y + (1 - (v - min) / range) * (SPARK_H - PAD_Y * 2)

  const points = hasLine
    ? values.map((v, i) => `${toX(i).toFixed(1)},${toY(v).toFixed(1)}`).join(' ')
    : ''

  // 색: 첫 점 vs 끝 점 기준
  const colorVar = !hasLine
    ? 'var(--color-flat)'
    : values[values.length - 1] > values[0]
      ? 'var(--color-up)'
      : values[values.length - 1] < values[0]
        ? 'var(--color-down)'
        : 'var(--color-flat)'

  return (
    <div className={styles.sparkWrap} ref={wrapRef}>
      <svg
        className={styles.spark}
        viewBox={`0 0 ${width} ${SPARK_H}`}
        role={hasLine ? 'img' : undefined}
        aria-hidden={hasLine ? undefined : true}
      >
        {hasLine && (
          <>
            <title>{label} 흐름</title>
            <polyline
              points={points}
              fill="none"
              stroke={colorVar}
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </>
        )}
      </svg>
      <span className={styles.sparkCaption}>{label}</span>
    </div>
  )
}
