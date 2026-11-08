/**
 * BoardDetail — 우측 상세 패널.
 *
 * `type: 'position' | 'watchlist'` 로 분기해 종류별로 다른 내용을 그린다.
 * - 보유: 헤더·경고·평가손익·가격·수량·라인·기타·**트레일링·진입 근거·캔들 차트** — 처음부터 전부.
 * - 포착: 포착 후 등락률·포착가·현재가·예산·진입범위·라인·R:R·포착시각·포착 근거·캔들 차트 — 처음부터 전부.
 * 우측 패널은 스크롤하지 않는다 — 내용은 처음부터 그대로 노출된다(사용자 개정 2026-08-19).
 *
 * **`captured_price != null` 체크는 `!= null` 로 한다**(스펙 §3 함정절).
 * 구버전 DB 에서 새 컬럼이 키 자체를 안 줄 수 있어 `undefined` 가 올 수 있다.
 * `=== null` 로 가르면 `undefined` 가 산술로 흘러 NaN% 가 된다.
 */

import { useEffect, useRef, useState } from 'react'

import { useCandles } from '../../hooks/useCandles'
import type { PositionRow as Position, TrailingStopRow as TrailingStop, WatchlistRow as WatchlistItem } from '../../types/daemon'
import type { Candle } from '../types/candles'
import type { FillRow, OrderRow } from '../../types/daemon'
import { krw, krwSigned, money, num, strategyDisplayName, timeLabel, type StrategyNameLookup } from '../lib/format'
import { CandleChart } from './CandleChart'
import { isNearStopLoss, isStopLossExempt, isStopLossMissing, stopProximityPct } from '../lib/stopProximity'
import type { RevealMemory } from '../lib/useChartReveal'
import type { MarkerFill } from '../lib/tradeMarkers'

import styles from './BoardDetail.module.css'

/* ── 신선도 임계: 5분(300 000 ms) ─────────────────────── */
const STALE_MS = 5 * 60 * 1000

/** 이 종목의 오늘 활동(§5.2) — 상세 창 안에서 종목별로 거른다. */
export interface ActivityProps {
  /** 전체 체결 이력(최근 1000건). 화면이 오늘·이 종목으로 거른다. */
  fills: FillRow[] | null
  /** 오늘 주문. main 이 이미 오늘로 걸러 온다. */
  orders: OrderRow[] | null
}

interface PositionProps {
  type: 'position'
  item: Position
  now: number
  activity: ActivityProps
  /** 전략 이름 원천(후보 `BI`) — 이미 로드된 `useOperatingRules` 결과. 새 쿼리 없음. */
  strategies: StrategyNameLookup[] | null
}

interface WatchlistProps {
  type: 'watchlist'
  item: WatchlistItem
  now: number
  activity: ActivityProps
  strategies: StrategyNameLookup[] | null
}

type Props = PositionProps | WatchlistProps

export function BoardDetail(props: Props) {
  if (props.type === 'position') {
    return <PositionDetailPanel p={props.item} now={props.now} activity={props.activity} strategies={props.strategies} />
  }
  return <WatchlistDetailPanel w={props.item} now={props.now} activity={props.activity} strategies={props.strategies} />
}

/* ── 보유 종목 상세 ───────────────────────────────────── */

function PositionDetailPanel({
  p,
  now,
  activity,
  strategies,
}: {
  p: Position
  now: number
  activity: ActivityProps
  strategies: StrategyNameLookup[] | null
}) {
  // 우측 상세도 넘칠 때만 조용히 스크롤한다(≥1024px 에서 board 고정 높이) — 마우스로 잡아 당길 수 있게.
  

  // 일/주/월 전환 — 기본 일봉(§1.7). 종목 바뀌면 일봉으로 초기화(§1.7 "새 종목을 열면 다시 일봉으로").
  const [period, setPeriod] = useState<'D' | 'W' | 'M'>('D')
  useEffect(() => { setPeriod('D') }, [p.ticker])
  // 차트 그리기(AT-4) 재생 기억 — 기간 전환엔 살아 있고 탭 전환엔 이 패널과 함께 사라진다.
  const revealMemory = useRef<string | null>(null)

  const candles = useCandles(p.ticker, period)

  const unrealizedPnl =
    p.last_price != null ? (p.last_price - p.avg_price) * p.qty : null
  const unrealizedPct =
    p.last_price != null && p.avg_price > 0
      ? ((p.last_price - p.avg_price) / p.avg_price) * 100
      : null

  // 손절선 근접 여부 (2% 이내) — 판정은 보유 목록 칩·U5 강조와 같은 함수 1벌(lib/stopProximity)
  const stopLossProximityPct = stopProximityPct(p)
  const nearStopLoss = isNearStopLoss(p)

  const stalePrice =
    p.last_price != null && p.updated_at != null
      ? now - new Date(p.updated_at).getTime() > STALE_MS
      : false

  const pnlTone =
    unrealizedPnl == null ? undefined : unrealizedPnl > 0 ? 'up' : unrealizedPnl < 0 ? 'down' : undefined

  return (
    <div className={styles.detail}>
        {/* 헤더 */}
        <header className={styles.head}>
          <div className={styles.headLeft}>
            <h2 className={styles.name}>{p.name ?? p.ticker}</h2>
            <div className={styles.headMeta}>
              <span className={styles.ticker}>{p.ticker}</span>
              {p.market && <span className={styles.market}>{p.market}</span>}
              {p.strategy_key && (
                <span className={`${styles.badge} ${styles.toneNeutral}`}>
                  {strategyDisplayName(p.strategy_key, strategies)}
                </span>
              )}
              <span className={`${styles.badge} ${styles.toneNeutral}`}>보유</span>
            </div>
          </div>
        </header>

        {/* 경고 배너: 손절선 없음 — 월간 보유는 손절 예외라 정상 상태다(DN-3 C-3) */}
        {isStopLossMissing(p) && (
          <div className={`${styles.banner} ${styles.bannerDanger}`} role="alert">
            <span className={styles.bannerTitle}>손절선이 설정돼 있지 않습니다</span>
            {' '}— 데몬이 손절·익절 판정을 건너뜁니다.
          </div>
        )}

        {/* 경고 배너: 손절선 근접 */}
        {nearStopLoss && (
          <div className={`${styles.banner} ${styles.bannerDanger}`} role="alert">
            <span className={styles.bannerTitle}>손절선 근접</span>
            {' '}— 현재가와 손절선의 거리가{' '}
            <strong>{stopLossProximityPct!.toFixed(2)}%</strong>입니다.
          </div>
        )}

        {/* 경고 배너: 미체결 */}
        {p.pending && (
          <div className={`${styles.banner} ${styles.bannerWarn}`} role="status">
            <span className={styles.bannerTitle}>미체결 주문 대기 중</span>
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
        {/* 가격·수량(예산)·라인·기타 — 넓은 화면은 여러 열로 나란히(2026-10-26 · 한 열이면 손절선·차트가 스크롤 아래로 밀렸다). */}
        <div className={styles.blockGrid}>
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
                value={isStopLossExempt(p) ? '월간 재조정 · 손절 없음' : krw(p.stop_loss)}
                tone={isStopLossMissing(p) || nearStopLoss ? 'down' : undefined}
                warn={isStopLossMissing(p) || nearStopLoss}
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
        </div>

        {/* 캔들 차트 — 손절·익절·평단선이 차트 안에 다 있다(개정 6: 가격 게이지 폐기) */}
        <ChartBlock
          candles={candles.data}
          candlesPeriod={candles.period}
          candlesLoading={candles.loading}
          candlesError={!!candles.error}
          period={period}
          onPeriodChange={setPeriod}
          stopLoss={isStopLossExempt(p) ? null : p.stop_loss}
          takeProfit1={p.take_profit_1}
          takeProfit2={p.take_profit_2}
          anchorPrice={p.avg_price}
          anchorLabel="평단"
          revealKey={p.ticker}
          revealMemory={revealMemory}
          ticker={p.ticker}
          fills={activity.fills}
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

        <TodayActivity ticker={p.ticker} fills={activity.fills} orders={activity.orders} />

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
      {/* 실효 손절가 — 가격 게이지가 라인으로 보여주던 값(개정 6에서 게이지를 없애며 옮겼다) */}
      {trailPriceOf(t) != null && (
        <FieldRow label="실효 손절가" value={krw(trailPriceOf(t))} tone="down" />
      )}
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

function WatchlistDetailPanel({
  w,
  now,
  activity,
  strategies,
}: {
  w: WatchlistItem
  now: number
  activity: ActivityProps
  strategies: StrategyNameLookup[] | null
}) {
  

  // 일/주/월 전환 — 기본 일봉(§1.7). 종목 바뀌면 일봉으로 초기화.
  const [period, setPeriod] = useState<'D' | 'W' | 'M'>('D')
  useEffect(() => { setPeriod('D') }, [w.ticker])
  const revealMemory = useRef<string | null>(null) // 차트 그리기(AT-4) 재생 기억

  const candles = useCandles(w.ticker, period)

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
  const watchStratName = strategyDisplayName(w.strategy_key, strategies)

  return (
    <div className={styles.detail}>
      {/* 헤더 */}
      <header className={styles.head}>
        <div className={styles.headLeft}>
          <h2 className={styles.name}>{w.name ?? w.ticker}</h2>
          <div className={styles.headMeta}>
            <span className={styles.ticker}>{w.ticker}</span>
            {w.market && <span className={styles.market}>{w.market}</span>}
            {watchStratName != null && (
              <span className={`${styles.badge} ${styles.toneNeutral}`}>{watchStratName}</span>
            )}
            {w.strategy_tag && (
              <span className={`${styles.badge} ${styles.toneNeutral}`}>{w.strategy_tag}</span>
            )}
            <span className={`${styles.badge} ${styles.toneNeutral}`}>포착</span>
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
      {/* 가격·수량(예산)·라인·기타 — 넓은 화면은 여러 열로 나란히(2026-10-26 · 한 열이면 손절선·차트가 스크롤 아래로 밀렸다). */}
      <div className={styles.blockGrid}>
        <section className={styles.block}>
          <h3 className={styles.blockTitle}>가격</h3>
          <dl className={styles.fields}>
            <FieldRow label="포착가" value={krw(w.captured_price)} />
            {w.trigger_price != null && (
              <FieldRow label="트리거가" value={krw(w.trigger_price)} />
            )}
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
      </div>

      {/* 캔들 차트 — 손절·익절·기준선이 차트 안에 다 있다(개정 6: 가격 게이지 폐기).
          기준선은 **진입 트리거가**다 — GUI 상세와 같은 값을 그린다(v11).
          v11 미적용 DB 는 키 자체가 없으므로 포착가로 접는다(`!= null` 로 가른다). */}
      <ChartBlock
        candles={candles.data}
        candlesPeriod={candles.period}
        candlesLoading={candles.loading}
        candlesError={!!candles.error}
        period={period}
        onPeriodChange={setPeriod}
        stopLoss={w.stop_loss}
        takeProfit1={w.take_profit_1}
        takeProfit2={w.take_profit_2}
        anchorPrice={w.trigger_price != null ? w.trigger_price : w.captured_price}
        anchorLabel={w.trigger_price != null ? '트리거' : '포착가'}
        revealKey={w.ticker}
        revealMemory={revealMemory}
        ticker={w.ticker}
        fills={activity.fills}
        capturedAt={w.added_at}
        entryMin={w.entry_min_price}
        entryMax={w.entry_max_price}
      />

      {/* 포착 근거 */}
      {w.rationale && (
        <section className={styles.block}>
          <h3 className={styles.blockTitle}>포착 근거</h3>
          <p className={styles.rationale}>{w.rationale}</p>
        </section>
      )}

      <TodayActivity ticker={w.ticker} fills={activity.fills} orders={activity.orders} />
    </div>
  )
}

/* ── 오늘 활동 — 이 종목의 체결·주문 ─────────────────────
 *
 * **종목별로 거른다** (2026-08-25 사용자 결정). 이전 GUI 는 "오늘 체결"·"오늘 주문" 을
 * 종목과 무관한 전체 목록으로 따로 뒀는데, 그러면 "이 종목이 왜 팔렸나" 를 눈으로 맞춰야
 * 했다. 전체 이력은 전략 성과 카드가 최근 20건 매도로 이미 보여준다.
 *
 * **체결이 없어도 주문은 있을 수 있다** — 미체결·거부가 그렇다. 둘을 한 블록에 나란히
 * 두는 이유이고, 주문만 있는 상태가 오히려 중요한 신호다.
 */

export function TodayActivity({
  ticker,
  fills,
  orders,
}: {
  ticker: string
  fills: FillRow[] | null
  orders: OrderRow[] | null
}) {
  const todayKst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date())
  const kstDay = (iso: string): string =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(iso))

  // fills 는 전체 이력(최근 1000건)이라 오늘·이 종목으로 두 번 거른다.
  // orders 는 main 이 이미 오늘로 걸러 왔다.
  const myFills = (fills ?? []).filter((f) => f.ticker === ticker && kstDay(f.filled_at) === todayKst)
  const myOrders = (orders ?? []).filter((o) => o.ticker === ticker)

  if (myFills.length === 0 && myOrders.length === 0) return null

  return (
    <section className={styles.block}>
      <h3 className={styles.blockTitle}>오늘 활동</h3>

      {myFills.length > 0 && (
        <dl className={styles.fields}>
          {myFills.map((f) => (
            <FieldRow
              key={f.client_key}
              label={`${hhmm(f.filled_at)} 체결 · ${f.side === 'buy' ? '매수' : '매도'}`}
              value={`${num(f.qty)}주${f.price != null ? ` @ ${krw(f.price)}` : ''}${
                f.pnl != null ? ` · ${krwSigned(f.pnl)}` : ''
              }`}
              tone={f.pnl == null || f.pnl === 0 ? undefined : f.pnl > 0 ? 'up' : 'down'}
            />
          ))}
        </dl>
      )}

      {myOrders.length > 0 && (
        <dl className={styles.fields}>
          {myOrders.map((o) => (
            <FieldRow
              key={o.client_key}
              label={`${hhmm(o.placed_at)} 주문 · ${o.side === 'buy' ? '매수' : '매도'}`}
              value={`${num(o.qty)}주 ${o.market_order ? '시장가' : o.price != null ? krw(o.price) : '—'}${
                o.reason ? ` · ${o.reason}` : ''
              }`}
            />
          ))}
        </dl>
      )}
    </section>
  )
}

/** timestamptz → `09:15`. 오늘 안의 일이라 날짜는 생략한다. */
function hhmm(iso: string): string {
  const t = new Date(iso)
  if (Number.isNaN(t.getTime())) return '—'
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(t.getHours())}:${p(t.getMinutes())}`
}

/* ── 유틸: 활성 트레일링 스톱의 실효 가격 (트레일링 상세에 값으로 낸다) ── */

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
  if (min != null && max != null) return `${num(min)} ~ ${money(max)}`
  if (max != null) return `≤ ${money(max)}`
  return `≥ ${money(min)}`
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
/* ── 차트 블록 (개정 6 · 2026-08-24) ──────────────────────────
 *
 * **가격 게이지를 없앴다.** 손절·익절선은 이미 차트가 그리고, 기준가(평단/포착가)까지
 * 차트 안 실선으로 들어오면서 게이지가 같은 정보를 두 번 보여주는 상태가 됐다
 * (사용자 판단 2026-08-24). 축을 맞추려고 wrapper 가 손절/익절선을 대신 소유하던
 * 구조(§15)도 함께 사라진다 — 이제 CandleChart 가 자기 라인을 전부 소유한다.
 */
interface ChartBlockProps {
  candles: Candle[] | null
  /** `candles` 의 주기 — D/W/M 전환 중에는 버튼(`period`)과 다르다. 차트·배지는 이것으로 그린다. */
  candlesPeriod: 'D' | 'W' | 'M' | null
  candlesLoading: boolean
  candlesError: boolean
  period: 'D' | 'W' | 'M'
  onPeriodChange: (p: 'D' | 'W' | 'M') => void
  stopLoss: number | null
  takeProfit1: number | null
  takeProfit2?: number | null
  /** 기준가 — 보유는 평단, 포착은 포착가 */
  anchorPrice: number | null
  anchorLabel: string
  /** 차트 그리기(AT-4) 재생 키 — 종목 코드 */
  revealKey: string
  /** 재생 기억 — 이 패널(탭 전환 시 언마운트)이 소유 */
  revealMemory: RevealMemory
  /** 매매 마커(개정 10) — 이 종목. 체결 이력은 상위가 이미 읽은 것을 그대로 받는다(새 쿼리 없음). */
  ticker: string
  fills: MarkerFill[] | null
  /** 포착 차트만 — 포착 시각·진입 범위 */
  capturedAt?: string | null
  entryMin?: number | null
  entryMax?: number | null
}

function ChartBlock({
  candles,
  candlesPeriod,
  candlesLoading,
  candlesError,
  period,
  onPeriodChange,
  stopLoss,
  takeProfit1,
  takeProfit2 = null,
  anchorPrice,
  anchorLabel,
  revealKey,
  revealMemory,
  ticker,
  fills,
  capturedAt = null,
  entryMin = null,
  entryMax = null,
}: ChartBlockProps) {
  const shownPeriod = candlesPeriod ?? period
  return (
    <section className={styles.block}>
      {/* 헤더: 차트 타이틀 + 배지 + 세그먼트 컨트롤 */}
      <div className={styles.chartHeader}>
        <h3 className={styles.blockTitle}>차트</h3>
        {(shownPeriod === 'W' || shownPeriod === 'M') && (
          <MaAccumulatingBadge candles={candles} />
        )}
        <PeriodSegment period={period} onChange={onPeriodChange} />
      </div>

      {candlesLoading && !candles?.length && <p className={styles.chartLoading}>불러오는 중…</p>}
      {candlesError && <p className={styles.chartError}>캔들 조회 실패</p>}
      {/* 주기 전환 중에는 이전 봉을 그대로 둔다(영역이 접혔다 펴지지 않게). 재생 키는 종목 + **그려진 봉의 주기** —
          새 주기 봉이 도착하는 순간 그 봉으로 다시 그린다(2026-10-27 사용자 판정 · 기간 전환마다 재생) */}
      {!candlesError && (candles?.length || !candlesLoading) && (
        <CandleChart
          candles={candles ?? []}
          revealKey={`${revealKey}:${shownPeriod}`}
          revealMemory={revealMemory}
          period={shownPeriod}
          stopLoss={stopLoss}
          takeProfit1={takeProfit1}
          takeProfit2={takeProfit2}
          anchorPrice={anchorPrice}
          anchorLabel={anchorLabel}
          ticker={ticker}
          fills={fills}
          capturedAt={capturedAt}
          entryMin={entryMin}
          entryMax={entryMax}
        />
      )}
    </section>
  )
}
