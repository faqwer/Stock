import { krw, krwSigned, num, pct, timeLabel } from '../lib/format'
import type { Position } from '../lib/types'
import styles from './panels.module.css'

/**
 * 보유 종목 한 건.
 *
 * **가장 중요한 값은 손절선이다.** null이면 "손절 감시 없음"을 눈에 띄게 알린다
 * (0001_init.sql:56의 주석 그대로 — 데몬이 판정을 스킵하는 상태다). 익절이 없어도 사고는
 * 나지 않지만 손절이 없으면 위험이 열려 있는 것이다.
 *
 * `pending`도 배지로 올린다 — 미체결 주문이 붙어 있으면 데몬이 손절·익절 판정을 **스킵한다**
 * (같은 초에 두 주문이 나가는 것을 막는 안전장치). 사용자가 이 상태를 이해해야 한다.
 */
export function PositionCard({ p, onClick }: { p: Position; onClick?: () => void }) {
  const unrealizedPnl =
    p.last_price != null ? (p.last_price - p.avg_price) * p.qty : null
  const unrealizedPct =
    p.last_price != null && p.avg_price > 0
      ? ((p.last_price - p.avg_price) / p.avg_price) * 100
      : null

  const trail = p.trailing_stop
  const trailLabel = trailingLabel(trail)

  return (
    // onClick이 있으면 카드 전체를 클릭 가능하게 만든다 — 상세 오버레이를 열기 위해 S6가 붙인다.
    <article
      className={`${styles.item} ${onClick ? styles.itemClickable : ''}`}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') onClick() } : undefined}
      aria-label={onClick ? `${p.name ?? p.ticker} 상세 보기` : undefined}
    >
      <header className={styles.itemHead}>
        <div className={styles.itemTitleRow}>
          <span className={styles.itemTicker}>{p.ticker}</span>
          {p.name && <span className={styles.itemName}>{p.name}</span>}
          {p.market && <span className={styles.itemMarket}>{p.market}</span>}
        </div>
        <div className={styles.itemBadges}>
          {p.stop_loss == null && (
            <span className={`${styles.badge} ${styles.toneDanger}`}>손절 감시 없음</span>
          )}
          {p.pending && (
            <span className={`${styles.badge} ${styles.toneCaution}`}>미체결 대기 · 판정 스킵</span>
          )}
        </div>
      </header>

      <div className={styles.itemMetrics}>
        <Cell label="수량" value={num(p.qty)} />
        <Cell label="평단" value={krw(p.avg_price)} />
        <Cell label="현재가" value={krw(p.last_price)} />
        <Cell
          label="평가 손익"
          value={krwSigned(unrealizedPnl)}
          sub={pct(unrealizedPct)}
          tone={toneOf(unrealizedPnl)}
        />
        <Cell label="손절선" value={krw(p.stop_loss)} tone={p.stop_loss == null ? 'down' : undefined} />
        <Cell label="익절선 1" value={krw(p.take_profit_1)} />
        <Cell label="익절선 2" value={krw(p.take_profit_2)} />
        {trailLabel && <Cell label="트레일링" value={trailLabel} />}
      </div>

      {p.rationale && <p className={styles.itemRationale}>{p.rationale}</p>}

      <div className={styles.itemFoot}>
        {p.entry_date ? `진입 ${p.entry_date}` : '진입일 미상'}
        {p.holding_days != null ? ` · 보유 ${p.holding_days}일` : ''}
        {p.strategy_key ? ` · ${p.strategy_key}` : ''}
        {` · 갱신 ${timeLabel(p.updated_at)}`}
        {onClick && <span className={styles.itemDetailHint}> · 탭하여 상세 보기</span>}
      </div>
    </article>
  )
}

function Cell({
  label,
  value,
  sub,
  tone,
}: {
  label: string
  value: string
  sub?: string
  tone?: 'up' | 'down'
}) {
  const toneClass = tone === 'up' ? styles.up : tone === 'down' ? styles.down : ''
  return (
    <div className={styles.metric}>
      <span className={styles.metricLabel}>{label}</span>
      <span className={`${styles.metricValue} ${toneClass}`}>
        {value}
        {sub ? <span className={styles.itemMarket}> · {sub}</span> : null}
      </span>
    </div>
  )
}

function toneOf(v: number | null | undefined): 'up' | 'down' | undefined {
  if (v == null) return undefined
  if (v > 0) return 'up'
  if (v < 0) return 'down'
  return undefined
}

/**
 * 트레일링 스톱 요약 — 활성 여부·트리거·트레일폭. 값이 하나도 없으면 안 보인다.
 *
 * 미활성이면 "발동 조건"을, 활성이면 "고점 · 트레일폭"을 보인다 — 두 상태의 사용자 관심사가
 * 다르다.
 */
function trailingLabel(t: Position['trailing_stop']): string | null {
  if (t == null) return null
  const { activateAtPct, trailPct, active, peakPrice } = t
  if (active) {
    const peak = peakPrice != null ? krw(peakPrice) : '고점 미상'
    return trailPct != null ? `가동 · ${peak} · −${trailPct}%` : `가동 · ${peak}`
  }
  if (activateAtPct == null && trailPct == null) return null
  const activate = activateAtPct != null ? `+${activateAtPct}%` : '?'
  const trail = trailPct != null ? `−${trailPct}%` : '?'
  return `대기 · ${activate}에 가동, 이후 ${trail}`
}
