import { useEffect, useMemo, useRef, useState } from 'react'
import { krw, krwSigned, num, pct, timeLabel } from '../lib/format'
import type { Position, TrailingStop } from '../lib/types'
import panels from './panels.module.css'
import styles from './PositionDetail.module.css'

interface Props {
  position: Position
  onClose: () => void
}

/**
 * 보유 종목 상세 오버레이 — 단계 2 S6.
 *
 * **오버레이 선택 이유:** App.tsx 주석(§6.2)이 명시하듯 이 SPA는 URL 라우팅을 쓰지 않는다.
 * 별도 라우트를 만들면 정적 배포에서 rewrite가 필요하고, 라우팅 라이브러리를 새로 끌어야 한다.
 * 리스트에서 `useState`로 선택된 포지션을 받아 오버레이로 여는 방식이 최소 diff다.
 *
 * **핵심 기능:** 손절선 근접 경고 + 정적 가격 게이지.
 * - `stop_loss == null`이면 큰 경고 배너. 손절이 없는 포지션은 손실이 무제한이다(§4).
 * - 가격 게이지는 손절·평단·현재가·익절1·익절2·트레일 위치를 한 축에 배치한다.
 *   캔들 차트 없이 정적으로 표현한다(§5, §6.3).
 * - 손절선과 현재가의 거리가 2% 이내이면 경고 상태로 강조한다.
 *
 * **접근성:** ESC로 닫기, 오버레이 클릭으로 닫기, role="dialog" + aria-modal.
 */
export function PositionDetail({ position: p, onClose }: Props) {
  const name = p.name ?? p.ticker
  const [rationaleExpanded, setRationaleExpanded] = useState(false)
  const rationaleRef = useRef<HTMLParagraphElement>(null)
  const [rationaleClamped, setRationaleClamped] = useState(false)

  // 종목이 바뀌면 더보기 상태 초기화
  useEffect(() => setRationaleExpanded(false), [p.ticker])

  // 더보기 버튼이 실제로 필요한지 — 3줄 이하면 버튼을 내지 않는다
  useEffect(() => {
    if (rationaleExpanded) return
    const el = rationaleRef.current
    setRationaleClamped(!!el && el.scrollHeight > el.clientHeight + 1)
  }, [p.rationale, rationaleExpanded])

  // ESC로 닫기
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  // 미실현 손익
  const unrealizedPnl =
    p.last_price != null ? (p.last_price - p.avg_price) * p.qty : null
  const unrealizedPct =
    p.last_price != null && p.avg_price > 0
      ? ((p.last_price - p.avg_price) / p.avg_price) * 100
      : null

  // 손절선 근접 여부 (2% 이내). **UX 힌트다 — 엔진 손절 판정과 무관하다.**
  // 이 임계는 화면 소유이고 엔진의 손절폭·트레일링과 결합할 이유가 없다.
  const stopLossProximityPct =
    p.stop_loss != null && p.last_price != null && p.last_price > 0
      ? ((p.last_price - p.stop_loss) / p.last_price) * 100
      : null
  const nearStopLoss = stopLossProximityPct != null && stopLossProximityPct >= 0 && stopLossProximityPct <= 2

  // 트레일링 라인 계산
  const trail = p.trailing_stop
  const trailPrice = computeTrailPrice(trail)

  return (
    <div
      className={styles.overlay}
      onClick={onClose}
      role="presentation"
    >
      <div
        className={styles.panel}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={`${name} 상세`}
      >
        {/* ── 헤더 ── */}
        <header className={styles.header}>
          <div className={styles.headTitle}>
            <h2 className={styles.name}>{name}</h2>
            <span className={styles.ticker}>{p.ticker}</span>
            {p.market && <span className={styles.market}>{p.market}</span>}
            <span className={`${panels.badge} ${panels.toneNeutral}`}>보유</span>
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label="닫기"
          >
            ×
          </button>
        </header>

        {/* ── 현재가 행 ── */}
        <div className={styles.priceRow}>
          <div className={styles.priceMain}>
            <span className={styles.priceValue}>{krw(p.last_price)}</span>
            <span className={styles.priceSource}>
              {p.last_price != null ? `갱신 ${timeLabel(p.updated_at)}` : '현재가 없음'}
            </span>
          </div>
          {unrealizedPct != null && (
            <span
              className={`${styles.pnlBadge} ${
                unrealizedPct > 0
                  ? styles.up
                  : unrealizedPct < 0
                  ? styles.down
                  : ''
              }`}
            >
              {unrealizedPct > 0 ? '+' : ''}{unrealizedPct.toFixed(2)}%
            </span>
          )}
        </div>

        {/* ── 경고 배너: 손절선 없음 ── */}
        {p.stop_loss == null && (
          <div
            className={`${panels.banner} ${panels.bannerDanger}`}
            role="alert"
          >
            <span className={panels.bannerTitle}>손절선이 설정돼 있지 않습니다</span>
            {' '}— 이 종목은 손절 감시가 동작하지 않습니다.
            데몬이 손절·익절 판정을 건너뜁니다.
          </div>
        )}

        {/* ── 경고 배너: 손절선 근접 ── */}
        {nearStopLoss && (
          <div
            className={`${panels.banner} ${panels.bannerDanger}`}
            role="alert"
          >
            <span className={panels.bannerTitle}>손절선 근접</span>
            {' '}— 현재가와 손절선의 거리가{' '}
            <strong>{stopLossProximityPct!.toFixed(2)}%</strong>입니다. (기준: 2% 이내)
          </div>
        )}

        {/* ── 경고 배너: 미체결 대기 ── */}
        {p.pending && (
          <div
            className={`${panels.banner} ${panels.bannerWarn}`}
            role="status"
          >
            <span className={panels.bannerTitle}>미체결 주문 대기 중</span>
            {' '}— 이 종목은 손절·익절 판정이 스킵됩니다.
            같은 초에 주문이 두 번 나가는 것을 막는 안전장치입니다.
          </div>
        )}

        {/* ── 가격 게이지 ── */}
        <PriceGauge position={p} trailPrice={trailPrice} />

        {/* ── 보유 정보 ── */}
        <section className={styles.block}>
          <h3 className={styles.blockTitle}>보유 정보</h3>
          <dl className={styles.fields}>
            <FieldRow label="수량" value={`${num(p.qty)}주`} />
            <FieldRow label="평단가" value={krw(p.avg_price)} />
            <FieldRow label="현재가" value={krw(p.last_price)} />
            <FieldRow
              label="평가 손익"
              value={krwSigned(unrealizedPnl)}
              sub={unrealizedPct != null ? pct(unrealizedPct) : undefined}
              tone={toneOf(unrealizedPnl)}
            />
            <FieldRow
              label="손절선"
              value={krw(p.stop_loss)}
              tone="down"
              warn={p.stop_loss == null}
            />
            <FieldRow label="익절선 1" value={krw(p.take_profit_1)} tone="up" />
            <FieldRow label="익절선 2" value={krw(p.take_profit_2)} tone="up" />
            {trailPrice != null && (
              <FieldRow label="트레일 라인" value={krw(trailPrice)} />
            )}
            <FieldRow label="진입일" value={p.entry_date ?? '—'} />
            <FieldRow
              label="보유일"
              value={p.holding_days != null ? `${p.holding_days}일` : '—'}
            />
            {p.strategy_key && (
              <FieldRow label="전략" value={p.strategy_key} />
            )}
          </dl>
        </section>

        {/* ── 트레일링 스톱 ── */}
        {p.trailing_stop != null && (
          <section className={styles.block}>
            <h3 className={styles.blockTitle}>트레일링 스톱</h3>
            <TrailingDetail t={p.trailing_stop} />
          </section>
        )}

        {/* ── 진입 근거 ── */}
        <section className={styles.block}>
          <h3 className={styles.blockTitle}>진입 근거</h3>
          {p.rationale ? (
            <>
              <p
                ref={rationaleRef}
                className={`${styles.rationale} ${rationaleExpanded ? styles.rationaleExpanded : ''}`}
              >
                {p.rationale}
              </p>
              {(rationaleClamped || rationaleExpanded) && (
                <button
                  type="button"
                  className={styles.moreBtn}
                  onClick={() => setRationaleExpanded((v) => !v)}
                >
                  {rationaleExpanded ? '접기' : '더보기'}
                </button>
              )}
            </>
          ) : (
            <p className={styles.muted}>근거 기록 없음</p>
          )}
        </section>

        {/* ── 갱신 시각 ── */}
        <p className={styles.foot}>
          데이터 갱신: {timeLabel(p.updated_at)} · 이 화면은 Supabase에서 60초마다 폴링합니다.
        </p>
      </div>
    </div>
  )
}

/* ── 가격 게이지 ─────────────────────────────────────────── */

/**
 * 정적 가격 게이지 — lightweight-charts 없이 CSS만으로.
 *
 * 손절·평단·현재가·익절1·익절2·트레일 값을 하나의 수직 축에 배치한다.
 * 축의 min/max는 실제 값에서 5% 여유를 두어 손절이 축 밖으로 나가지 않게 한다.
 * 없는 값(null)은 그리지 않는다.
 */
function PriceGauge({
  position: p,
  trailPrice,
}: {
  position: Position
  trailPrice: number | null
}) {
  // 게이지에 올릴 수 있는 값들을 모은다. null인 것은 빠진다.
  const candidates = useMemo(() => {
    const vals: number[] = []
    if (p.avg_price != null) vals.push(p.avg_price)
    if (p.last_price != null) vals.push(p.last_price)
    if (p.stop_loss != null) vals.push(p.stop_loss)
    if (p.take_profit_1 != null) vals.push(p.take_profit_1)
    if (p.take_profit_2 != null) vals.push(p.take_profit_2)
    if (trailPrice != null) vals.push(trailPrice)
    return vals
  }, [p.avg_price, p.last_price, p.stop_loss, p.take_profit_1, p.take_profit_2, trailPrice])

  if (candidates.length < 2) {
    // 값이 1개 이하면 게이지를 그릴 수 없다
    return null
  }

  const rawMin = Math.min(...candidates)
  const rawMax = Math.max(...candidates)
  const range = rawMax - rawMin || 1

  // 양 끝에 5% 여유: 손절과 익절이 게이지 끝에 붙지 않게
  const pad = range * 0.12
  const axisMin = rawMin - pad
  const axisMax = rawMax + pad
  const axisRange = axisMax - axisMin

  /** 값을 게이지 위치(0% = 아래, 100% = 위)로 변환 */
  function toPos(v: number): number {
    return ((v - axisMin) / axisRange) * 100
  }

  interface Line {
    price: number
    label: string
    cssVar: string
    style: 'solid' | 'dashed'
    isCurrent?: boolean
  }

  const lines: Line[] = []

  if (p.stop_loss != null)
    lines.push({ price: p.stop_loss, label: '손절', cssVar: '--tone-danger-border', style: 'solid' })
  if (p.avg_price != null)
    lines.push({ price: p.avg_price, label: '평단', cssVar: '--color-text-faint', style: 'dashed' })
  if (trailPrice != null)
    lines.push({ price: trailPrice, label: '트레일', cssVar: '--tone-caution-border', style: 'dashed' })
  if (p.take_profit_1 != null)
    lines.push({ price: p.take_profit_1, label: '익절1', cssVar: '--tone-strong-border', style: 'solid' })
  if (p.take_profit_2 != null)
    lines.push({ price: p.take_profit_2, label: '익절2', cssVar: '--tone-strong-border', style: 'dashed' })
  if (p.last_price != null)
    lines.push({ price: p.last_price, label: '현재', cssVar: '--color-accent', style: 'solid', isCurrent: true })

  // 현재가가 없으면 게이지는 값 관계를 보여주는 것으로만
  const hasCurrentPrice = p.last_price != null

  return (
    <section className={styles.block}>
      <h3 className={styles.blockTitle}>
        가격 위치
        {!hasCurrentPrice && (
          <span className={styles.gaugeNote}> — 현재가 없음, 기준 가격만 표시</span>
        )}
      </h3>
      <div className={styles.gauge} role="img" aria-label="가격 게이지">
        {/* 수직 축 */}
        <div className={styles.gaugeAxis} />

        {/* 현재가 범위 채우기: 평단~현재가 */}
        {p.last_price != null && p.avg_price != null && (
          <div
            className={`${styles.gaugeFill} ${p.last_price >= p.avg_price ? styles.gaugeFillUp : styles.gaugeFillDown}`}
            style={{
              bottom: `${toPos(Math.min(p.last_price, p.avg_price))}%`,
              height: `${Math.abs(toPos(p.last_price) - toPos(p.avg_price))}%`,
            }}
          />
        )}

        {/* 선들 */}
        {lines.map((l) => {
          const bottom = toPos(l.price)
          return (
            <div
              key={l.label}
              className={`${styles.gaugeLine} ${l.isCurrent ? styles.gaugeLineCurrent : ''}`}
              style={{
                bottom: `${bottom}%`,
                borderTopStyle: l.style === 'dashed' ? 'dashed' : 'solid',
                borderTopColor: `var(${l.cssVar})`,
                borderTopWidth: l.isCurrent ? '2.5px' : '1.5px',
              }}
            >
              <span
                className={`${styles.gaugeLabel} ${l.isCurrent ? styles.gaugeLabelCurrent : ''}`}
                style={{ color: `var(${l.cssVar})` }}
              >
                {l.label} {krw(l.price)}
              </span>
            </div>
          )
        })}
      </div>
    </section>
  )
}

/* ── 트레일링 상세 ─────────────────────────────────────────── */

function TrailingDetail({ t }: { t: TrailingStop }) {
  const { activateAtPct, trailPct, active, peakPrice } = t
  return (
    <dl className={styles.fields}>
      <FieldRow label="상태" value={active ? '활성' : '대기'} tone={active ? 'up' : undefined} />
      {activateAtPct != null && (
        <FieldRow label="발동 조건" value={`+${activateAtPct}%`} />
      )}
      {trailPct != null && <FieldRow label="트레일폭" value={`−${trailPct}%`} />}
      {active && peakPrice != null && (
        <FieldRow label="고점가" value={krw(peakPrice)} />
      )}
    </dl>
  )
}

/* ── 공통 필드 행 ─────────────────────────────────────────── */

function FieldRow({
  label,
  value,
  sub,
  tone,
  warn,
}: {
  label: string
  value: string
  sub?: string
  tone?: 'up' | 'down'
  warn?: boolean
}) {
  const toneClass = tone === 'up' ? styles.up : tone === 'down' ? styles.down : ''
  return (
    <div className={`${styles.field} ${warn ? styles.fieldWarn : ''}`}>
      <dt className={styles.fieldLabel}>{label}</dt>
      <dd className={`${styles.fieldValue} ${toneClass}`}>
        {value}
        {sub ? <span className={styles.fieldSub}> · {sub}</span> : null}
      </dd>
    </div>
  )
}

/* ── 유틸 ─────────────────────────────────────────────────── */

function toneOf(v: number | null | undefined): 'up' | 'down' | undefined {
  if (v == null) return undefined
  if (v > 0) return 'up'
  if (v < 0) return 'down'
  return undefined
}

function computeTrailPrice(t: TrailingStop | null): number | null {
  if (t == null) return null
  const { active, peakPrice, trailPct } = t
  if (!active || peakPrice == null || trailPct == null) return null
  return Math.round(peakPrice * (1 - trailPct / 100))
}
