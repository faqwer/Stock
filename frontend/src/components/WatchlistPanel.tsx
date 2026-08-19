import type { PolledState } from '../hooks/usePolled'
import type { WatchlistItem } from '../lib/types'
import { krw, num, timeLabel } from '../lib/format'
import styles from './panels.module.css'

/**
 * 전략 포착 종목 리스트 카드.
 *
 * **이 목록은 "사용자가 골라 담은 것" 이 아니다** — 장전에 국면 판정 → 스크리닝 → 재무
 * 검증 → 전략가를 거쳐 **전략이 포착한 결과**다. 그래서 이름이 관심종목이 아니라 포착이다.
 *
 * **계획(plan-*.json)에서 온다.** 장전 브리핑이 안 돌았거나 국면이 `DOWNTREND`
 * 여서 후보 0건인 날은 빈 리스트가 정상이다 — 빈 화면 문구가 이 사실을 말한다.
 *
 * `gate_status`는 단계 4에서 채워지는 값이라 지금은 대부분 `null`이다(§0001_init.sql:83).
 * 값이 있으면 배지로 올린다.
 */
export function WatchlistPanel({ state }: { state: PolledState<WatchlistItem[]> }) {
  const { data, error, loading } = state
  const list = data ?? []

  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2 className={styles.cardTitle}>전략 포착 종목</h2>
        <span className={styles.cardMeta}>{data ? `${list.length}종목` : ''}</span>
      </div>

      {error && <p className={styles.error}>불러오지 못했습니다 — {error}</p>}
      {!error && loading && <p className={styles.empty}>불러오는 중…</p>}
      {!error && !loading && list.length === 0 && (
        <p className={styles.empty}>
          포착된 종목이 없습니다. 장전 브리핑이 아직 돌지 않았거나 오늘 후보가 0건입니다.
        </p>
      )}

      {list.length > 0 && (
        <div className={styles.list}>
          {list.map((w) => (
            <WatchlistCard key={w.ticker} w={w} />
          ))}
        </div>
      )}
    </section>
  )
}

function WatchlistCard({ w }: { w: WatchlistItem }) {
  const entryRange = rangeLabel(w.entry_min_price, w.entry_max_price)
  const gateTone = gateToneClass(w.gate_status)

  return (
    <article className={styles.item}>
      <header className={styles.itemHead}>
        <div className={styles.itemTitleRow}>
          <span className={styles.itemTicker}>{w.ticker}</span>
          {w.name && <span className={styles.itemName}>{w.name}</span>}
          {w.market && <span className={styles.itemMarket}>{w.market}</span>}
        </div>
        <div className={styles.itemBadges}>
          {w.source && <span className={`${styles.badge} ${styles.toneNeutral}`}>{sourceLabel(w.source)}</span>}
          {w.gate_status && (
            <span className={`${styles.badge} ${gateTone}`}>게이트 {w.gate_status}</span>
          )}
        </div>
      </header>

      <div className={styles.itemMetrics}>
        <Cell label="진입 범위" value={entryRange} />
        <Cell label="손절선" value={krw(w.stop_loss)} />
        <Cell label="익절선 1" value={krw(w.take_profit_1)} />
        <Cell label="익절선 2" value={krw(w.take_profit_2)} />
        <Cell label="R:R" value={w.risk_reward != null ? w.risk_reward.toFixed(2) : '—'} />
        <Cell label="예산" value={krw(w.budget_krw)} />
      </div>

      {w.rationale && <p className={styles.itemRationale}>{w.rationale}</p>}
      {w.gate_reason && <p className={styles.itemRationale}>{w.gate_reason}</p>}

      <div className={styles.itemFoot}>
        {`편입 ${timeLabel(w.added_at)}`}
        {w.strategy_tag ? ` · ${w.strategy_tag}` : ''}
        {w.gate_checked_at ? ` · 게이트 확인 ${timeLabel(w.gate_checked_at)}` : ''}
      </div>
    </article>
  )
}

function Cell({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.metric}>
      <span className={styles.metricLabel}>{label}</span>
      <span className={styles.metricValue}>{value}</span>
    </div>
  )
}

/**
 * 범위 표시 — 한쪽만 있으면 그 방향 표기(예: `≤ 12,300원`), 둘 다 있으면 `A ~ B`.
 *
 * **한쪽 미상을 상대 값으로 지어내지 않는다** — `null`을 0이나 무한대로 채우면 화면이
 * 없는 조건을 있는 것처럼 말한다.
 */
function rangeLabel(min: number | null, max: number | null): string {
  if (min == null && max == null) return '—'
  if (min != null && max != null) return `${num(min)} ~ ${num(max)}원`
  if (max != null) return `≤ ${num(max)}원`
  return `≥ ${num(min)}원`
}

function sourceLabel(source: string): string {
  if (source === 'screener') return '자동 선발'
  if (source === 'manual') return '수동 추가'
  return source
}

/**
 * 게이트 상태 색상. `PASS`만 강조색, 나머지는 원인 확인이 필요한 상태로 본다.
 */
function gateToneClass(status: string | null): string {
  if (status == null) return styles.toneNeutral
  const s = status.toUpperCase()
  if (s === 'PASS' || s === 'OK') return styles.toneStrong
  if (s === 'FAIL' || s === 'BLOCKED') return styles.toneDanger
  return styles.toneCaution
}
