/**
 * BoardDetail — 우측 상세 패널.
 *
 * `type: 'position' | 'watchlist'` 로 분기해 종류별로 다른 내용을 그린다.
 * - 보유: 헤더·경고·평가손익·가격·수량·라인·기타·**가격 게이지·트레일링·진입 근거·캔들 차트** — 처음부터 전부.
 * - 포착: 포착 후 등락률·포착가·현재가·예산·진입범위·라인·R:R·포착시각·포착 근거·캔들 차트 — 처음부터 전부.
 * 우측 패널은 스크롤하지 않는다 — 내용은 처음부터 그대로 노출된다(사용자 개정 2026-08-19).
 *
 * **`captured_price != null` 체크는 `!= null` 로 한다**(스펙 §3 함정절).
 * 구버전 DB 에서 새 컬럼이 키 자체를 안 줄 수 있어 `undefined` 가 올 수 있다.
 * `=== null` 로 가르면 `undefined` 가 산술로 흘러 NaN% 가 된다.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { useDragScroll } from '../hooks/useDragScroll'
import { useCandles } from '../hooks/useCandles'
import type { Candle, Position, TrailingStop, WatchlistItem } from '../lib/types'
import { krw, krwSigned, num, timeLabel } from '../lib/format'
import { candleGeometry } from '../lib/candleGeometry'
import { PriceGauge } from './PriceGauge'
import { CandleChart } from './CandleChart'
import panels from './panels.module.css'
import styles from './BoardDetail.module.css'

/* ── 신선도 임계: 5분(300 000 ms) ─────────────────────── */
const STALE_MS = 5 * 60 * 1000

interface PositionProps {
  type: 'position'
  item: Position
  now: number
  client: SupabaseClient
}

interface WatchlistProps {
  type: 'watchlist'
  item: WatchlistItem
  now: number
  client: SupabaseClient
}

type Props = PositionProps | WatchlistProps

export function BoardDetail(props: Props) {
  if (props.type === 'position') {
    return <PositionDetailPanel p={props.item} now={props.now} client={props.client} />
  }
  return <WatchlistDetailPanel w={props.item} now={props.now} client={props.client} />
}

/* ── 보유 종목 상세 ───────────────────────────────────── */

function PositionDetailPanel({ p, now, client }: { p: Position; now: number; client: SupabaseClient }) {
  // 우측 상세도 넘칠 때만 조용히 스크롤한다(≥1024px 에서 board 고정 높이) — 마우스로 잡아 당길 수 있게.
  const detailRef = useDragScroll<HTMLDivElement>()

  // 일/주/월 전환 — 기본 일봉(§1.7). 종목 바뀌면 일봉으로 초기화(§1.7 "새 종목을 열면 다시 일봉으로").
  const [period, setPeriod] = useState<'D' | 'W' | 'M'>('D')
  useEffect(() => { setPeriod('D') }, [p.ticker])

  const candles = useCandles(client, p.ticker, period)

  const unrealizedPnl =
    p.last_price != null ? (p.last_price - p.avg_price) * p.qty : null
  const unrealizedPct =
    p.last_price != null && p.avg_price > 0
      ? ((p.last_price - p.avg_price) / p.avg_price) * 100
      : null

  // 손절선 근접 여부 (2% 이내)
  const stopLossProximityPct =
    p.stop_loss != null && p.last_price != null && p.last_price > 0
      ? ((p.last_price - p.stop_loss) / p.last_price) * 100
      : null
  const nearStopLoss =
    stopLossProximityPct != null &&
    stopLossProximityPct >= 0 &&
    stopLossProximityPct <= 2

  const stalePrice =
    p.last_price != null && p.updated_at != null
      ? now - new Date(p.updated_at).getTime() > STALE_MS
      : false

  const pnlTone =
    unrealizedPnl == null ? undefined : unrealizedPnl > 0 ? 'up' : unrealizedPnl < 0 ? 'down' : undefined

  return (
    <div className={styles.detail} ref={detailRef}>
        {/* 헤더 */}
        <header className={styles.head}>
          <div className={styles.headLeft}>
            <h2 className={styles.name}>{p.name ?? p.ticker}</h2>
            <div className={styles.headMeta}>
              <span className={styles.ticker}>{p.ticker}</span>
              {p.market && <span className={styles.market}>{p.market}</span>}
              {p.strategy_key && (
                <span className={`${panels.badge} ${panels.toneNeutral}`}>{p.strategy_key}</span>
              )}
              <span className={`${panels.badge} ${panels.toneNeutral}`}>보유</span>
            </div>
          </div>
        </header>

        {/* 경고 배너: 손절선 없음 */}
        {p.stop_loss == null && (
          <div className={`${panels.banner} ${panels.bannerDanger}`} role="alert">
            <span className={panels.bannerTitle}>손절선이 설정돼 있지 않습니다</span>
            {' '}— 데몬이 손절·익절 판정을 건너뜁니다.
          </div>
        )}

        {/* 경고 배너: 손절선 근접 */}
        {nearStopLoss && (
          <div className={`${panels.banner} ${panels.bannerDanger}`} role="alert">
            <span className={panels.bannerTitle}>손절선 근접</span>
            {' '}— 현재가와 손절선의 거리가{' '}
            <strong>{stopLossProximityPct!.toFixed(2)}%</strong>입니다.
          </div>
        )}

        {/* 경고 배너: 미체결 */}
        {p.pending && (
          <div className={`${panels.banner} ${panels.bannerWarn}`} role="status">
            <span className={panels.bannerTitle}>미체결 주문 대기 중</span>
            {' '}— 손절·익절 판정이 스킵됩니다.
          </div>
        )}

        {/* 큰 숫자: 평가손익 */}
        <div className={styles.bigBlock}>
          <span className={styles.bigLabel}>평가손익</span>
          <span className={`${styles.bigValue} ${pnlTone === 'up' ? styles.up : pnlTone === 'down' ? styles.down : ''}`}>
            {krwSigned(unrealizedPnl)}
          </span>
          {unrealizedPct != null && (
            <span className={`${styles.bigSub} ${pnlTone === 'up' ? styles.up : pnlTone === 'down' ? styles.down : ''}`}>
              {unrealizedPct > 0 ? '+' : unrealizedPct < 0 ? '−' : ''}
              {Math.abs(unrealizedPct).toFixed(2)}%
            </span>
          )}
        </div>

        {/* 가격 */}
        <section className={styles.block}>
          <h3 className={styles.blockTitle}>가격</h3>
          <dl className={styles.fields}>
            <FieldRow label="평단가" value={krw(p.avg_price)} />
            <FieldRow
              label="현재가"
              value={krw(p.last_price)}
              hint={stalePrice ? `(${timeLabel(p.updated_at)})` : undefined}
            />
          </dl>
        </section>

        {/* 수량 */}
        <section className={styles.block}>
          <h3 className={styles.blockTitle}>수량</h3>
          <dl className={styles.fields}>
            <FieldRow label="보유 수량" value={`${num(p.qty)}주`} />
            <FieldRow
              label="평가금액"
              value={
                p.last_price != null
                  ? krw(p.last_price * p.qty)
                  : '—'
              }
            />
          </dl>
        </section>

        {/* 라인 */}
        <section className={styles.block}>
          <h3 className={styles.blockTitle}>라인</h3>
          <dl className={styles.fields}>
            <FieldRow
              label="손절선"
              value={krw(p.stop_loss)}
              tone={p.stop_loss == null ? 'down' : nearStopLoss ? 'down' : undefined}
              warn={p.stop_loss == null || nearStopLoss}
            />
            <FieldRow label="익절선 1" value={krw(p.take_profit_1)} tone="up" />
            <FieldRow label="익절선 2" value={krw(p.take_profit_2)} tone="up" />
            {p.trailing_stop != null && (
              <FieldRow
                label="트레일링"
                value={trailingLabel(p.trailing_stop)}
              />
            )}
          </dl>
        </section>

        {/* 기타 */}
        <section className={styles.block}>
          <h3 className={styles.blockTitle}>기타</h3>
          <dl className={styles.fields}>
            <FieldRow label="진입일" value={p.entry_date ?? '—'} />
            <FieldRow
              label="보유일"
              value={p.holding_days != null ? `${p.holding_days}일` : '—'}
            />
            <FieldRow label="미체결" value={p.pending ? '있음' : '없음'} />
          </dl>
        </section>

        {/* 차트 + 가격 게이지 — flex row로 y축 공유(개정 2) */}
        <ChartWithGauge
          candles={candles.data}
          candlesLoading={candles.loading}
          candlesError={!!candles.error}
          period={period}
          onPeriodChange={setPeriod}
          stopLoss={p.stop_loss}
          takeProfit1={p.take_profit_1}
          takeProfit2={p.take_profit_2}
          currentPrice={p.last_price}
          anchorPrice={p.avg_price}
          anchorLabel="평단"
          trailPrice={trailPriceOf(p.trailing_stop)}
        />

        {p.trailing_stop != null && (
          <section className={styles.block}>
            <h3 className={styles.blockTitle}>트레일링 스톱</h3>
            <TrailingDetail t={p.trailing_stop} />
          </section>
        )}

        <section className={styles.block}>
          <h3 className={styles.blockTitle}>진입 근거</h3>
          <RationaleBlock text={p.rationale} />
        </section>

        <p className={styles.foot}>
          데이터 갱신: {timeLabel(p.updated_at)} · 60초 폴링
        </p>
    </div>
  )
}

/* ── 트레일링 상세 (확장 시) ──────────────────────────── */

function TrailingDetail({ t }: { t: TrailingStop }) {
  const { activateAtPct, trailPct, active, peakPrice } = t
  return (
    <dl className={styles.fields}>
      <FieldRow label="상태" value={active ? '활성' : '대기'} tone={active ? 'up' : undefined} />
      {activateAtPct != null && <FieldRow label="발동 조건" value={`+${activateAtPct}%`} />}
      {trailPct != null && <FieldRow label="트레일폭" value={`−${trailPct}%`} />}
      {active && peakPrice != null && <FieldRow label="고점가" value={krw(peakPrice)} />}
    </dl>
  )
}

/* ── 근거 (확장 시) — 3줄 잘림 + 더 보기 ─────────────── */

function RationaleBlock({ text }: { text: string | null }) {
  const [full, setFull] = useState(false)
  const ref = useRef<HTMLParagraphElement>(null)
  const [clamped, setClamped] = useState(false)

  useEffect(() => setFull(false), [text])
  useEffect(() => {
    if (full) return
    const el = ref.current
    setClamped(!!el && el.scrollHeight > el.clientHeight + 1)
  }, [text, full])

  if (!text) return <p className={styles.rationaleMuted}>근거 기록 없음</p>

  return (
    <>
      <p ref={ref} className={`${styles.rationale} ${full ? styles.rationaleExpanded : ''}`}>
        {text}
      </p>
      {(clamped || full) && (
        <button
          type="button"
          className={styles.linkBtn}
          onClick={() => setFull((v) => !v)}
        >
          {full ? '접기' : '더 보기'}
        </button>
      )}
    </>
  )
}

/* ── 포착 종목 상세 ───────────────────────────────────── */

function WatchlistDetailPanel({ w, now, client }: { w: WatchlistItem; now: number; client: SupabaseClient }) {
  const detailRef = useDragScroll<HTMLDivElement>()

  // 일/주/월 전환 — 기본 일봉(§1.7). 종목 바뀌면 일봉으로 초기화.
  const [period, setPeriod] = useState<'D' | 'W' | 'M'>('D')
  useEffect(() => { setPeriod('D') }, [w.ticker])

  const candles = useCandles(client, w.ticker, period)

  // 포착 후 등락률
  // **`!= null` 으로 가른다** — undefined 는 `=== null` 을 통과해 NaN% 로 흐른다
  const capturePct =
    w.captured_price != null && w.last_price != null && w.captured_price > 0
      ? ((w.last_price - w.captured_price) / w.captured_price) * 100
      : null

  const capTone =
    capturePct == null ? undefined : capturePct > 0 ? 'up' : capturePct < 0 ? 'down' : undefined

  const staleLast =
    w.last_price != null && w.last_price_at != null
      ? now - new Date(w.last_price_at).getTime() > STALE_MS
      : false

  const entryRange = rangeLabel(w.entry_min_price, w.entry_max_price)

  return (
    <div className={styles.detail} ref={detailRef}>
      {/* 헤더 */}
      <header className={styles.head}>
        <div className={styles.headLeft}>
          <h2 className={styles.name}>{w.name ?? w.ticker}</h2>
          <div className={styles.headMeta}>
            <span className={styles.ticker}>{w.ticker}</span>
            {w.market && <span className={styles.market}>{w.market}</span>}
            {w.strategy_tag && (
              <span className={`${panels.badge} ${panels.toneNeutral}`}>{w.strategy_tag}</span>
            )}
            <span className={`${panels.badge} ${panels.toneNeutral}`}>포착</span>
          </div>
        </div>
      </header>

      {/* 큰 숫자: 포착 후 등락률 */}
      <div className={styles.bigBlock}>
        <span className={styles.bigLabel}>포착 후 등락률</span>
        <span className={`${styles.bigValue} ${capTone === 'up' ? styles.up : capTone === 'down' ? styles.down : ''}`}>
          {capturePct == null
            ? '—'
            : `${capturePct > 0 ? '+' : capturePct < 0 ? '−' : ''}${Math.abs(capturePct).toFixed(2)}%`}
        </span>
        {w.captured_price == null && (
          <span className={styles.bigHint}>포착가 미확정(데몬 첫 조회 전)</span>
        )}
      </div>

      {/* 가격 */}
      <section className={styles.block}>
        <h3 className={styles.blockTitle}>가격</h3>
        <dl className={styles.fields}>
          <FieldRow label="포착가" value={krw(w.captured_price)} />
          <FieldRow
            label="현재가"
            value={krw(w.last_price)}
            hint={staleLast && w.last_price_at != null ? `(${timeLabel(w.last_price_at)})` : undefined}
          />
        </dl>
      </section>

      {/* 수량/예산 */}
      <section className={styles.block}>
        <h3 className={styles.blockTitle}>예산</h3>
        <dl className={styles.fields}>
          <FieldRow label="예산" value={krw(w.budget_krw)} />
          <FieldRow label="R:R" value={w.risk_reward != null ? w.risk_reward.toFixed(2) : '—'} />
        </dl>
      </section>

      {/* 라인 */}
      <section className={styles.block}>
        <h3 className={styles.blockTitle}>라인</h3>
        <dl className={styles.fields}>
          <FieldRow label="진입 범위" value={entryRange} />
          <FieldRow label="손절선" value={krw(w.stop_loss)} tone="down" />
          <FieldRow label="익절선 1" value={krw(w.take_profit_1)} tone="up" />
          <FieldRow label="익절선 2" value={krw(w.take_profit_2)} tone="up" />
        </dl>
      </section>

      {/* 기타 */}
      <section className={styles.block}>
        <h3 className={styles.blockTitle}>기타</h3>
        <dl className={styles.fields}>
          <FieldRow label="포착 시각" value={timeLabel(w.added_at)} />
          {w.source && <FieldRow label="포착 경로" value={sourceLabel(w.source)} />}
          {w.gate_status && (
            <FieldRow label="게이트" value={w.gate_status} />
          )}
        </dl>
      </section>

      {/* 차트 + 가격 게이지 — flex row로 y축 공유(개정 2) */}
      <ChartWithGauge
        candles={candles.data}
        candlesLoading={candles.loading}
        candlesError={!!candles.error}
        period={period}
        onPeriodChange={setPeriod}
        stopLoss={w.stop_loss}
        takeProfit1={w.take_profit_1}
        takeProfit2={w.take_profit_2}
        currentPrice={w.last_price}
        anchorPrice={w.captured_price}
        anchorLabel="포착가"
      />

      {/* 포착 근거 */}
      {w.rationale && (
        <section className={styles.block}>
          <h3 className={styles.blockTitle}>포착 근거</h3>
          <p className={styles.rationale}>{w.rationale}</p>
        </section>
      )}
    </div>
  )
}

/* ── 유틸: 활성 트레일링 스톱의 실효 가격 (게이지에 라인으로 얹는다) ── */

function trailPriceOf(t: TrailingStop | null): number | null {
  if (t == null) return null
  const { active, peakPrice, trailPct } = t
  if (!active || peakPrice == null || trailPct == null) return null
  return Math.round(peakPrice * (1 - trailPct / 100))
}

/* ── 공통 필드 행 ─────────────────────────────────────── */

function FieldRow({
  label,
  value,
  tone,
  warn,
  hint,
}: {
  label: string
  value: string
  tone?: 'up' | 'down'
  warn?: boolean
  hint?: string
}) {
  const toneClass = tone === 'up' ? styles.up : tone === 'down' ? styles.down : ''
  return (
    <div className={`${styles.field} ${warn ? styles.fieldWarn : ''}`}>
      <dt className={styles.fieldLabel}>{label}</dt>
      <dd className={`${styles.fieldValue} ${toneClass}`}>
        {value}
        {hint && <span className={styles.fieldHint}> {hint}</span>}
      </dd>
    </div>
  )
}

/* ── 유틸 ─────────────────────────────────────────────── */

function trailingLabel(t: Position['trailing_stop']): string {
  if (t == null) return '—'
  const { activateAtPct, trailPct, active, peakPrice } = t
  if (active) {
    const peak = peakPrice != null ? krw(peakPrice) : '고점 미상'
    return trailPct != null ? `가동 · ${peak} · −${trailPct}%` : `가동 · ${peak}`
  }
  if (activateAtPct == null && trailPct == null) return '—'
  const activate = activateAtPct != null ? `+${activateAtPct}%` : '?'
  const trail = trailPct != null ? `−${trailPct}%` : '?'
  return `대기 · ${activate}에 가동, 이후 ${trail}`
}

function rangeLabel(min: number | null, max: number | null): string {
  if (min == null && max == null) return '—'
  if (min != null && max != null) return `${num(min)} ~ ${num(max)}원`
  if (max != null) return `≤ ${num(max)}원`
  return `≥ ${num(min!)}원`
}

function sourceLabel(source: string): string {
  if (source === 'screener') return '자동 선발'
  if (source === 'manual') return '수동 추가'
  return source
}

/* ── 일/주/월 세그먼트 컨트롤 ───────────────────────────── */

function PeriodSegment({
  period,
  onChange,
}: {
  period: 'D' | 'W' | 'M'
  onChange: (p: 'D' | 'W' | 'M') => void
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

/**
 * 표시 60봉 중 60이평선 점 수 < 41이면 배지 표시(스펙 §세션 3).
 * 저장 100봉·표시 60봉이면 항상 41점이 나오지만, 초기 데이터 부족 구간에서는
 * 앞 표시봉들이 이평선 없이 비어 보인다 — 사용자가 알아야 한다.
 * W/M 에서만 표시한다(호출처가 이미 period == 'W' | 'M' 조건을 가림).
 */
function MaAccumulatingBadge({ candles }: { candles: Candle[] | null }) {
  if (!candles || candles.length === 0) return null

  // 표시 60봉 중 60이평선이 몇 점 찍히는지 계산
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

/* ── 차트 + 가격 게이지 통합 뷰 (§15 wrapper 소유 개정) ──────
 *
 * 차트와 게이지를 flex row로 나란히 배치한다.
 * candleGeometry 의 axisMinPrice/axisMaxPrice 를 두 뷰에 공유해
 * y축 스케일을 맞춘다.
 *
 * **손절/익절선은 이 wrapper 가 소유한다.**
 * CandleChart 는 hideHorizontalLines=true, PriceGauge 는 hideStopTakeLines=true 로
 * 각자 안에서는 렌더하지 않는다. wrapper 의 position:relative 컨테이너에
 * CSS `<div>` 3개를 절대 배치해 차트+게이지 전체 폭을 관통하는 라인을 그린다.
 *
 * y 위치: top% = (axisMax - price) / (axisMax - axisMin) * 75
 * (가격 영역 = wrapper 높이의 상단 75%, 하단 25%는 거래량)
 * 확대(zoom)는 x축만 바뀌므로 y선은 항상 그 자리 — 어긋남 원천 소멸.
 */
interface ChartWithGaugeProps {
  candles: Candle[] | null
  candlesLoading: boolean
  candlesError: boolean
  period: 'D' | 'W' | 'M'
  onPeriodChange: (p: 'D' | 'W' | 'M') => void
  stopLoss: number | null
  takeProfit1: number | null
  takeProfit2?: number | null
  currentPrice: number | null
  anchorPrice: number | null
  anchorLabel: string
  trailPrice?: number | null
}

function ChartWithGauge({
  candles,
  candlesLoading,
  candlesError,
  period,
  onPeriodChange,
  stopLoss,
  takeProfit1,
  takeProfit2 = null,
  currentPrice,
  anchorPrice,
  anchorLabel,
  trailPrice = null,
}: ChartWithGaugeProps) {
  // candleGeometry 로 axisMin/axisMax 를 계산한다 — 라인 y 위치·PriceGauge y축의 공통 기준.
  // candles 가 없거나 비어 있으면 null 로 두고 게이지는 자체 계산을 쓴다(하위 호환).
  // 확대(zoom) 상태에서도 이 값은 그대로 — candleGeometry 는 zoom 무관.
  const axisRange = useMemo(() => {
    if (!candles || candles.length === 0) return null
    const geo = candleGeometry(candles, candles.length, period, stopLoss, takeProfit1, takeProfit2)
    if (geo.empty) return null
    return { min: geo.axisMinPrice, max: geo.axisMaxPrice }
  }, [candles, period, stopLoss, takeProfit1, takeProfit2])

  // wrapper 가 소유하는 손절/익절선 목록.
  // y위치: top% = (axisMax - price) / (axisMax - axisMin) * 75
  // — 가격 영역은 wrapper 높이의 상단 75% (viewBox 600×200 = 가격 150 + 거래량 50).
  // axisRange 가 없으면(데이터 없음) 빈 배열 → 라인 렌더 없음.
  const wrapperLines = useMemo(() => {
    type WrapperLine = { key: string; pct: number; kind: 'stop' | 'tp'; label: string; labelOffset: number }

    if (!axisRange) return []
    const span = axisRange.max - axisRange.min
    if (span <= 0) return []

    const toTopPct = (price: number) => ((axisRange.max - price) / span) * 75

    const raw: WrapperLine[] = []
    if (stopLoss != null && stopLoss > 0)
      raw.push({ key: 'stop', pct: toTopPct(stopLoss), kind: 'stop', label: '손절', labelOffset: 0 })
    if (takeProfit1 != null && takeProfit1 > 0)
      raw.push({ key: 'tp1', pct: toTopPct(takeProfit1), kind: 'tp', label: '익절1', labelOffset: 0 })
    if (takeProfit2 != null && takeProfit2 > 0)
      raw.push({ key: 'tp2', pct: toTopPct(takeProfit2), kind: 'tp', label: '익절2', labelOffset: 0 })

    // 라벨 겹침 방지: top%가 3% 미만 차이이면 뒤쪽 라벨을 +1.1rem 내린다.
    // CSS transform 으로 처리하므로 DOM(라인) 위치는 top% 그대로.
    for (let i = 1; i < raw.length; i++) {
      for (let j = 0; j < i; j++) {
        if (Math.abs(raw[i].pct - raw[j].pct) < 3) {
          raw[i].labelOffset = raw[j].labelOffset + 1.1
        }
      }
    }

    return raw
  }, [axisRange, stopLoss, takeProfit1, takeProfit2])

  return (
    <section className={styles.block}>
      {/* 헤더: 차트 타이틀 + 배지 + 세그먼트 컨트롤 */}
      <div className={styles.chartHeader}>
        <h3 className={styles.blockTitle}>차트 / 가격 위치</h3>
        {(period === 'W' || period === 'M') && (
          <MaAccumulatingBadge candles={candles} />
        )}
        <PeriodSegment period={period} onChange={onPeriodChange} />
      </div>

      {/* 차트 + 게이지 행 — position:relative 로 손절/익절 라인을 절대 배치한다 */}
      <div className={styles.chartGaugeRow}>
        <div className={styles.chartGaugeChart}>
          {candlesLoading && <p className={styles.chartLoading}>불러오는 중…</p>}
          {candlesError && <p className={styles.chartError}>캔들 조회 실패</p>}
          {!candlesLoading && !candlesError && (
            <CandleChart
              candles={candles ?? []}
              period={period}
              stopLoss={stopLoss}
              takeProfit1={takeProfit1}
              takeProfit2={takeProfit2}
              hideHLabels={true}
              hideHorizontalLines={true}
            />
          )}
        </div>
        <div className={styles.chartGaugeGauge}>
          <PriceGauge
            currentPrice={currentPrice}
            anchorPrice={anchorPrice}
            anchorLabel={anchorLabel}
            stopLoss={stopLoss}
            takeProfit1={takeProfit1}
            takeProfit2={takeProfit2}
            trailPrice={trailPrice}
            axisMin={axisRange?.min ?? null}
            axisMax={axisRange?.max ?? null}
            hideStopTakeLines={true}
          />
        </div>

        {/* wrapper 소유 손절/익절선 — 차트+게이지 전체 폭 관통 */}
        {wrapperLines.map((l) => (
          <div
            key={l.key}
            className={`${styles.wrapperLine} ${l.kind === 'stop' ? styles.wrapperLineStop : styles.wrapperLineTp}`}
            style={{ top: `${l.pct}%` }}
            aria-hidden="true"
          >
            <span
              className={`${styles.wrapperLinePill} ${l.kind === 'stop' ? styles.wrapperLinePillStop : styles.wrapperLinePillTp}`}
              style={{ transform: l.labelOffset !== 0 ? `translateY(calc(-50% + ${l.labelOffset}rem))` : 'translateY(-50%)' }}
            >
              {l.label}
            </span>
          </div>
        ))}
      </div>
    </section>
  )
}
