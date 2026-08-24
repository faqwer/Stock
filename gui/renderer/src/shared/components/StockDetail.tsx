import { useEffect, useMemo, useRef, useState } from 'react'

import type { Candle } from '../types/candles'
import type { PositionInfo, WatchlistItem } from '../types/snapshot'
import { useCandles } from '../../hooks/useCandles'
import { CandleChart } from './CandleChart'
import Disclaimer from './Disclaimer'
import { CONVICTION_LABEL } from './WatchlistPanel'
import styles from './StockDetail.module.css'

/**
 * 종목 상세 패널 — 보유 포지션과 전략 포착 종목이 공용한다.
 *
 * 두 축은 질문이 다르다.
 *  - 포지션: 왜 샀나 / 지금 손절·익절선 어디에 있나
 *  - 포착 종목: 왜 보고 있나 / 어떤 조건이면 사나 / 사면 어디서 자르나
 *
 * **이 패널은 시세를 스스로 조회하지 않는다.** 가격은 호출자가 넘긴 `target`에 실린
 * 값을 그대로 쓰고, 그 값이 언제 기준인지도 호출자가 `priceSource`로 알려준다 —
 * GUI는 데몬 IPC 라이브 오버레이가 덮인 배열을 넘기므로 장중에는 실시간 값이다.
 * 패널이 출처를 추측하면 같은 화면의 목록 헤더와 문구가 어긋난다.
 *
 * 단계 2 S2a에서 죽어 있던 CandleChart 를 T-1d 세션 3에서 IPC 로 되살렸다.
 * `window.candles.read()` → `dataRoot/state/candles/<ticker>.json` → CandleChart.
 */

export type DetailTarget =
  | { kind: 'position'; position: PositionInfo }
  | { kind: 'watch'; item: WatchlistItem }

interface Props {
  target: DetailTarget
  /** 현재가가 언제 기준인지 — 목록 헤더와 같은 문구를 호출자가 넘긴다. */
  priceSource: string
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

export default function StockDetail({ target, priceSource, disclaimer, onClose }: Props) {
  const ticker = target.kind === 'position' ? target.position.ticker : target.item.ticker
  const name = target.kind === 'position' ? target.position.name : target.item.name
  const [expanded, setExpanded] = useState(false)

  // 일/주/월 전환 — 기본 일봉(§1.7). 종목 바뀌면 일봉으로 초기화.
  const [period, setPeriod] = useState<'D' | 'W' | 'M'>('D')
  useEffect(() => { setPeriod('D') }, [ticker])

  const candles = useCandles(ticker, period)

  // 종목이 바뀌면 "더보기" 상태를 되돌린다 — 다른 종목의 펼침 상태를 물려받지 않게.
  useEffect(() => setExpanded(false), [ticker])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // 현재가·미실현%는 둘 다 같은 target에서 온다 — 기준 시각이 어긋날 여지가 없다.
  const priceValue = target.kind === 'position' ? target.position.lastPrice : null
  const unrealizedPct = target.kind === 'position' ? target.position.unrealizedPct : null

  // useSnapshot이 30초마다 스냅샷을 다시 읽어 target의 **참조**가 매번 바뀐다.
  // 객체를 그대로 의존에 걸면 값이 그대로여도 선 목록이 매번 새 배열로 재생성된다.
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
  const wTrigger = w?.triggerPrice ?? null
  const wMax = w?.maxPrice ?? null
  const wStop = w?.plannedStopLoss ?? null
  const wTp1 = w?.plannedTp1 ?? null
  const wTp2 = w?.plannedTp2 ?? null

  interface PriceLine {
    price: number
    cssVar: string
    title: string
  }

  const lines = useMemo<PriceLine[]>(() => {
    const out: PriceLine[] = []
    const add = (price: number | null | undefined, cssVar: string, label: string) => {
      // null인 선은 그리지 않는다. 없는 값을 0이나 추정치로 메우지 않는다.
      if (price == null) return
      out.push({ price, cssVar, title: `${label} ${price.toLocaleString('ko-KR')}` })
    }

    if (kind === 'position') {
      add(pStop, '--tone-danger-border', '손절')
      add(pAvg, '--color-text-faint', '평단')
      add(pTp1, '--tone-strong-border', '익절1')
      add(pTp2, '--tone-strong-border', '익절2')
      // 트레일링선은 기준값이 둘 다 있을 때만 계산된다(peakPrice·trailPct).
      if (pTrailActive && pPeak != null && pTrailPct != null) {
        add(Math.round(pPeak * (1 - pTrailPct / 100)), '--tone-caution-border', '트레일')
      }
    } else {
      add(wTrigger, '--color-accent', '진입 트리거')
      add(wMax, '--color-accent', '최대 매수가')
      add(wStop, '--tone-danger-border', '예정 손절')
      add(wTp1, '--tone-strong-border', '예정 익절1')
      add(wTp2, '--tone-strong-border', '예정 익절2')
    }
    return out
  }, [kind, pStop, pAvg, pTp1, pTp2, pTrailActive, pPeak, pTrailPct, wTrigger, wMax, wStop, wTp1, wTp2])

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

  // **배경 클릭으로 닫지 않는다(개정 9).** 차트를 드래그하다 포인터가 패널 밖으로
  // 나가면 배경에서 click 이 떨어져 창이 통째로 닫혔다(사용자 지적).
  // 닫는 길은 닫기 버튼과 Escape 두 가지다.
  return (
    <div className={styles.overlay} role="presentation">
      <div
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-label={`${name ?? ticker} 상세`}
      >
        <header className={styles.header}>
          <div className={styles.headTitle}>
            <h2 className={styles.name}>{name ?? ticker}</h2>
            <span className={styles.ticker}>{ticker}</span>
            <span className={styles.kindBadge}>
              {target.kind === 'position' ? '보유' : '포착'}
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
              {target.kind === 'position' ? priceSource : '시세 없음'}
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
        </div>

        {stopLossValue == null && (
          <div className={styles.alert}>
            {kind === 'position'
              ? '⚠️ 손절선이 설정돼 있지 않습니다 — 이 종목은 손절 감시가 동작하지 않습니다.'
              : '⚠️ 예정 손절가가 계획에 없습니다 — 진입 전에 손절선을 확정해야 합니다.'}
          </div>
        )}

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

        {/* 캔들 차트 — T-1d 세션 3 · IPC 경로.
            기준선(anchor)은 보유=평단가 · 포착=진입 트리거가다 —
            GUI 스냅샷에는 웹의 captured_price 에 해당하는 값이 없다(개정 6). */}
        <section className={styles.block}>
          <div className={styles.chartHeader}>
            <h3 className={styles.blockTitle}>차트</h3>
            {(period === 'W' || period === 'M') && candles.data != null && (
              <MaAccumulatingBadge candles={candles.data} styles={styles} />
            )}
            <PeriodSegment period={period} onChange={setPeriod} styles={styles} />
          </div>
          {candles.loading && <p className={styles.muted}>불러오는 중…</p>}
          {candles.error && <p className={styles.muted}>캔들 조회 실패</p>}
          {!candles.loading && !candles.error && (
            <CandleChart
              candles={candles.data ?? []}
              period={period}
              stopLoss={stopLossValue}
              takeProfit1={kind === 'position' ? pTp1 : wTp1}
              takeProfit2={kind === 'position' ? pTp2 : wTp2}
              anchorPrice={kind === 'position' ? pAvg : wTrigger}
              anchorLabel={kind === 'position' ? '평단' : '트리거'}
            />
          )}
        </section>

        <Disclaimer text={disclaimer} />
      </div>
    </div>
  )
}

/* ── 일/주/월 세그먼트 컨트롤 ───────────────────────────── */

function PeriodSegment({
  period,
  onChange,
  styles,
}: {
  period: 'D' | 'W' | 'M'
  onChange: (p: 'D' | 'W' | 'M') => void
  styles: Record<string, string>
}) {
  const options: Array<{ value: 'D' | 'W' | 'M'; label: string }> = [
    { value: 'D', label: '일' },
    { value: 'W', label: '주' },
    { value: 'M', label: '월' },
  ]
  return (
    <div className={styles.periodSegment} role="group" aria-label="봉 주기 선택">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className={`${styles.periodBtn} ${period === o.value ? styles.periodBtnActive : ''}`}
          onClick={() => onChange(o.value)}
          aria-pressed={period === o.value}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/* ── W/M 60이평선 데이터 축적 배지 ─────────────────────── */

function MaAccumulatingBadge({
  candles,
  styles,
}: {
  candles: Candle[]
  styles: Record<string, string>
}) {
  const DISPLAY = 60
  const MA_60 = 60
  const show = candles.slice(Math.max(0, candles.length - DISPLAY))
  const showStart = candles.length - show.length

  let ma60Count = 0
  for (let j = 0; j < show.length; j++) {
    const ci = showStart + j
    if (ci >= MA_60 - 1) ma60Count++
  }

  if (ma60Count >= 41) return null

  return (
    <span className={styles.maAccumBadge} title="60이평선 계산에 필요한 데이터가 축적 중입니다">
      60이평 축적 중
    </span>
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
