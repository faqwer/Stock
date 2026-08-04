import { useEffect, useMemo, useRef, useState } from 'react'

import { useQuote } from '../hooks/useQuote'
import type { Theme } from '../hooks/useTheme'
import type { PositionInfo, WatchlistItem } from '../types/snapshot'
import CandleChart, { type ChartLine, type ChartMarker } from './CandleChart'
import Disclaimer from './Disclaimer'
import { CONVICTION_LABEL } from './WatchlistPanel'
import styles from './StockDetail.module.css'

/**
 * 종목 상세 패널 — 보유 포지션과 관심종목이 공용한다.
 *
 * 두 축은 질문이 다르다.
 *  - 포지션: 왜 샀나 / 지금 손절·익절선 어디에 있나
 *  - 관심종목: 왜 보고 있나 / 어떤 조건이면 사나 / 사면 어디서 자르나
 *
 * 시세 조회가 실패해도 근거·손절선·보유일은 그대로 렌더한다(스펙 A-6).
 * 차트가 안 뜬다고 전략 설명까지 사라지면 안 된다.
 */

export type DetailTarget =
  | { kind: 'position'; position: PositionInfo }
  | { kind: 'watch'; item: WatchlistItem }

interface Props {
  target: DetailTarget
  theme: Theme
  disclaimer: string
  onClose: () => void
}

const ENTRY_MODE_LABEL: Record<string, string> = {
  MARKET_OPEN: '시초가 매수',
  LIMIT_ON_DIP: '지정가 눌림목',
  BREAKOUT: '돌파 추격',
}

function fmt(v: number | null | undefined): string {
  if (v == null) return '—'
  return v.toLocaleString('ko-KR')
}

function fmtPct(v: number | null | undefined): string {
  if (v == null) return '—'
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`
}

/** unix seconds → 'HH:MM:SS' (브라우저 로캘 시각) */
function fmtClock(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleTimeString('ko-KR', { hour12: false })
}

/** 'YYYY-MM-DD'(KST) → 국내 일봉의 봉 시각(15:30 KST = 06:30 UTC) */
function entryDateToBarTime(entryDate: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(entryDate)
  if (!m) return null
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 6, 30) / 1000)
}

export default function StockDetail({ target, theme, disclaimer, onClose }: Props) {
  const ticker = target.kind === 'position' ? target.position.ticker : target.item.ticker
  const name = target.kind === 'position' ? target.position.name : target.item.name
  const { state, refresh } = useQuote(ticker)
  const [expanded, setExpanded] = useState(false)

  // 종목이 바뀌면 "더보기" 상태를 되돌린다 — 다른 종목의 펼침 상태를 물려받지 않게.
  useEffect(() => setExpanded(false), [ticker])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const quote = state.status === 'ready' ? state.data : null

  // 시세가 오면 현재가·미실현%를 그 값으로 다시 계산한다. 현재가만 실시간이고 손익률이
  // 장후 값이면 두 숫자가 서로 모순돼 보인다 — 같은 기준 시각을 공유하게 한다.
  const live = quote?.price ?? null
  const priceValue =
    live ?? (target.kind === 'position' ? target.position.lastPrice : null)
  const priceIsLive = live != null
  const unrealizedPct =
    target.kind === 'position'
      ? priceIsLive && target.position.avgPrice
        ? ((live - target.position.avgPrice) / target.position.avgPrice) * 100
        : target.position.unrealizedPct
      : null

  // useSnapshot이 30초마다 스냅샷을 다시 읽어 target의 **참조**가 매번 바뀐다.
  // 객체를 그대로 의존에 걸면 값이 그대로여도 차트가 30초마다 파괴·재생성돼 깜빡인다.
  // 그래서 선에 실제로 쓰이는 원시값만 뽑아 의존에 건다.
  const kind = target.kind
  const p = target.kind === 'position' ? target.position : null
  const w = target.kind === 'watch' ? target.item : null

  const pStop = p?.stopLoss ?? null
  const pAvg = p?.avgPrice ?? null
  const pTp1 = p?.tp1 ?? null
  const pTp2 = p?.tp2 ?? null
  const pTrailActive = p?.trailingActive ?? false
  const pPeak = p?.peakPrice ?? null
  const pTrailPct = p?.trailPct ?? null
  const pEntryDate = p?.entryDate ?? null
  const wTrigger = w?.triggerPrice ?? null
  const wMax = w?.maxPrice ?? null
  const wStop = w?.plannedStopLoss ?? null
  const wTp1 = w?.plannedTp1 ?? null
  const wTp2 = w?.plannedTp2 ?? null

  const lines = useMemo<ChartLine[]>(() => {
    const out: ChartLine[] = []
    const add = (
      price: number | null | undefined,
      cssVar: string,
      style: ChartLine['style'],
      label: string,
      bold?: boolean,
    ) => {
      // null인 선은 그리지 않는다. 없는 값을 0이나 추정치로 메우지 않는다.
      if (price == null) return
      out.push({ price, cssVar, style, title: `${label} ${price.toLocaleString('ko-KR')}`, bold })
    }

    if (kind === 'position') {
      add(pStop, '--tone-danger-border', 'solid', '손절', true)
      add(pAvg, '--chart-baseline', 'dashed', '평단')
      add(pTp1, '--tone-strong-border', 'solid', '익절1')
      add(pTp2, '--tone-strong-border', 'dotted', '익절2')
      // 트레일링선은 기준값이 둘 다 있을 때만 계산된다(peakPrice·trailPct).
      if (pTrailActive && pPeak != null && pTrailPct != null) {
        add(Math.round(pPeak * (1 - pTrailPct / 100)), '--tone-caution-border', 'dashed', '트레일')
      }
    } else {
      add(wTrigger, '--color-accent', 'dashed', '진입 트리거')
      add(wMax, '--color-accent', 'dotted', '최대 매수가')
      add(wStop, '--tone-danger-border', 'solid', '예정 손절', true)
      add(wTp1, '--tone-strong-border', 'solid', '예정 익절1')
      add(wTp2, '--tone-strong-border', 'dotted', '예정 익절2')
    }
    return out
  }, [kind, pStop, pAvg, pTp1, pTp2, pTrailActive, pPeak, pTrailPct, wTrigger, wMax, wStop, wTp1, wTp2])

  // 진입 마커는 정확히 일치하는 봉이 있을 때만 찍는다. 휴장일·조회범위 밖이면 생략 —
  // 없는 시각에 마커를 꽂으면 차트가 거짓말을 한다.
  const marker = useMemo<ChartMarker | null>(() => {
    if (kind !== 'position' || !quote || !pEntryDate) return null
    const t = entryDateToBarTime(pEntryDate)
    if (t == null || !quote.candles.some((c) => c.time === t)) return null
    return { time: t, text: '진입' }
  }, [kind, pEntryDate, quote])

  const rationale = target.kind === 'position' ? target.position.rationale : target.item.rationale
  const stopLossValue = kind === 'position' ? pStop : wStop

  // "더보기"는 실제로 잘렸을 때만 낸다. 3줄 이하인데 버튼이 있으면 눌러도 아무 일이
  // 없다. 펼친 상태에서는 재측정하지 않는다 — clientHeight가 커져 "접기"가 사라진다.
  const rationaleRef = useRef<HTMLParagraphElement>(null)
  const [clamped, setClamped] = useState(false)
  useEffect(() => {
    if (expanded) return
    const el = rationaleRef.current
    setClamped(!!el && el.scrollHeight > el.clientHeight + 1)
  }, [rationale, expanded])

  return (
    <div className={styles.overlay} onClick={onClose} role="presentation">
      <div
        className={styles.panel}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={`${name ?? ticker} 상세`}
      >
        <header className={styles.header}>
          <div className={styles.headTitle}>
            <h2 className={styles.name}>{name ?? ticker}</h2>
            <span className={styles.ticker}>{ticker}</span>
            <span className={styles.kindBadge}>
              {target.kind === 'position' ? '보유' : '관심종목'}
            </span>
          </div>
          <button type="button" className={styles.close} onClick={onClose} aria-label="닫기">
            ×
          </button>
        </header>

        <div className={styles.priceRow}>
          <div className={styles.priceMain}>
            <span className={styles.priceValue}>{fmt(priceValue)}</span>
            <span className={styles.priceSource}>
              {priceIsLive && quote
                ? `${fmtClock(quote.fetchedAt)} 기준`
                : target.kind === 'position'
                  ? '장후 기준'
                  : '시세 없음'}
            </span>
          </div>
          {target.kind === 'position' && (
            <div
              className={`${styles.pnl} ${
                unrealizedPct == null || unrealizedPct === 0
                  ? styles.flat
                  : unrealizedPct > 0
                    ? styles.up
                    : styles.down
              }`}
            >
              {fmtPct(unrealizedPct)}
            </div>
          )}
          <button
            type="button"
            className={styles.refresh}
            onClick={refresh}
            disabled={state.status === 'loading'}
            // 자동 폴링이 없는 이유를 화면에서 드러낸다(A-1).
            title="시세를 다시 조회합니다. 자동 갱신은 하지 않습니다."
          >
            {state.status === 'loading' ? '조회 중…' : '↻ 새로고침'}
          </button>
        </div>

        {stopLossValue == null && (
          <div className={styles.alert}>
            {kind === 'position'
              ? '⚠️ 손절선이 설정돼 있지 않습니다 — 이 종목은 손절 감시가 동작하지 않습니다.'
              : '⚠️ 예정 손절가가 계획에 없습니다 — 진입 전에 손절선을 확정해야 합니다.'}
          </div>
        )}

        <div className={styles.chartArea}>
          {state.status === 'loading' && <div className={styles.skeleton}>시세 불러오는 중…</div>}
          {state.status === 'error' && (
            <div className={styles.chartError}>
              시세 조회 실패 — 손절·익절선은 장후 스냅샷 기준입니다.
              <div className={styles.chartErrorMsg}>{state.message}</div>
            </div>
          )}
          {state.status === 'ready' && (
            <CandleChart candles={state.data.candles} lines={lines} marker={marker} theme={theme} />
          )}
        </div>

        <div className={styles.legend}>
          {lines.map((l) => (
            <span key={l.title} className={styles.legendItem}>
              <i className={styles.swatch} style={{ background: `var(${l.cssVar})` }} />
              {l.title}
            </span>
          ))}
        </div>

        {target.kind === 'position' ? (
          <PositionBody p={target.position} />
        ) : (
          <WatchBody w={target.item} />
        )}

        <section className={styles.block}>
          <h3 className={styles.blockTitle}>근거</h3>
          {rationale ? (
            <>
              {/* rationale은 settle-day가 이미 300자로 자르고 개행을 정규화했다.
                  여기서 다시 자르지 않는다. React 기본 이스케이프에 의존한다 —
                  dangerouslySetInnerHTML·마크다운 렌더러를 쓰지 않는다. */}
              <p
                ref={rationaleRef}
                className={`${styles.rationale} ${expanded ? styles.expanded : ''}`}
              >
                {rationale}
              </p>
              {(clamped || expanded) && (
                <button
                  type="button"
                  className={styles.moreBtn}
                  onClick={() => setExpanded((v) => !v)}
                >
                  {expanded ? '접기' : '더보기'}
                </button>
              )}
            </>
          ) : (
            <p className={styles.muted}>근거 기록 없음(진입 시점에 기록되지 않음)</p>
          )}
        </section>

        <Disclaimer text={disclaimer} />
      </div>
    </div>
  )
}

function Field({ label, value, tone }: { label: string; value: string; tone?: 'danger' | 'good' }) {
  const toneClass = tone === 'danger' ? styles.down : tone === 'good' ? styles.up : ''
  return (
    <div className={styles.field}>
      <dt className={styles.fieldLabel}>{label}</dt>
      <dd className={`${styles.fieldValue} ${toneClass}`}>{value}</dd>
    </div>
  )
}

function PositionBody({ p }: { p: PositionInfo }) {
  const trailLine =
    p.trailingActive && p.peakPrice != null && p.trailPct != null
      ? `활성 · 고점 ${fmt(p.peakPrice)} 대비 -${p.trailPct}%`
      : p.trailingActive
        ? '활성 (기준값 없음)'
        : '비활성'

  return (
    <section className={styles.block}>
      <h3 className={styles.blockTitle}>보유 정보</h3>
      {p.strategyTag && <div className={styles.strategy}>{p.strategyTag}</div>}
      {p.eodExit && (
        <div className={styles.eodExit}>
          익일 시초가 청산 예약 — {p.eodExit.reason}
        </div>
      )}
      <dl className={styles.fields}>
        <Field label="수량" value={`${p.qty}주`} />
        <Field label="평단" value={fmt(p.avgPrice)} />
        <Field label="진입일" value={p.entryDate ?? '—'} />
        <Field label="보유일" value={`${p.holdingDays}일`} />
        <Field label="손절" value={fmt(p.stopLoss)} tone="danger" />
        <Field label="익절1" value={fmt(p.tp1)} tone="good" />
        <Field label="익절2" value={fmt(p.tp2)} tone="good" />
        <Field label="트레일링" value={trailLine} />
      </dl>
    </section>
  )
}

function WatchBody({ w }: { w: WatchlistItem }) {
  return (
    <section className={styles.block}>
      <h3 className={styles.blockTitle}>진입 조건</h3>
      {w.strategyTag && <div className={styles.strategy}>{w.strategyTag}</div>}
      <dl className={styles.fields}>
        <Field
          label="확신도"
          value={w.conviction ? (CONVICTION_LABEL[w.conviction] ?? w.conviction) : '—'}
        />
        <Field label="재무등급" value={w.financialGrade ?? '—'} />
        <Field
          label="진입 방식"
          value={w.entryMode ? (ENTRY_MODE_LABEL[w.entryMode] ?? w.entryMode) : '—'}
        />
        <Field label="트리거가" value={fmt(w.triggerPrice)} />
        <Field label="최대 매수가" value={fmt(w.maxPrice)} />
        <Field label="예정 손절" value={fmt(w.plannedStopLoss)} tone="danger" />
        <Field label="예정 익절1" value={fmt(w.plannedTp1)} tone="good" />
        <Field label="예정 익절2" value={fmt(w.plannedTp2)} tone="good" />
        <Field label="손익비" value={w.riskReward != null ? `${w.riskReward}` : '—'} />
      </dl>
    </section>
  )
}
