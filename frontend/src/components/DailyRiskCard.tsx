import { krw, krwSigned, kstToday, num, pct, tradeDate } from '../lib/format'
import type { DailyRisk } from '../lib/types'
import type { PolledState } from '../hooks/usePolled'
import styles from './panels.module.css'

/**
 * 일일 리스크 — 기준자산·현금·실현손익·진입 횟수·손실 한도.
 *
 * **`loss_limit_hit`이 이 카드에서 가장 중요한 값이다.** 참이면 그날 신규 진입이 막힌 상태이고,
 * 사용자가 "왜 아무것도 안 사지?"를 묻기 전에 화면이 먼저 말해야 한다.
 */
export function DailyRiskCard({ state }: { state: PolledState<DailyRisk> }) {
  const { data, error, loading } = state
  // ★ "가장 최근 1건"을 읽으므로 오늘 것이 아닐 수 있다. 한도는 **일 단위로 리셋**되므로,
  //   어제의 `loss_limit_hit`을 오늘 상태로 주장하면 화면이 거짓말을 한다.
  const isToday = data != null && data.trade_date === kstToday()
  const hit = data?.loss_limit_hit === true

  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2 className={styles.cardTitle}>일일 리스크</h2>
        <span className={styles.cardMeta}>
          {data ? tradeDate(data.trade_date) : ''}
          {data && !isToday ? ' · 과거 기록' : ''}
        </span>
      </div>

      {error && <p className={styles.error}>불러오지 못했습니다 — {error}</p>}
      {!error && loading && <p className={styles.empty}>불러오는 중…</p>}
      {!error && !loading && !data && (
        <p className={styles.empty}>기록이 없습니다. 데몬이 아직 이 계정으로 정산하지 않았습니다.</p>
      )}

      {data && (
        <>
          {hit && isToday && (
            <p className={`${styles.banner} ${styles.bannerDanger}`} style={{ marginBottom: 'var(--space-3)' }}>
              <span className={styles.bannerTitle}>일일 손실 한도 도달</span> — 신규 진입이 차단된 상태입니다.
            </p>
          )}
          {!isToday && (
            <p className={`${styles.banner} ${styles.bannerWarn}`} style={{ marginBottom: 'var(--space-3)' }}>
              <span className={styles.bannerTitle}>오늘 기록이 아닙니다</span> — 아래 값은 {tradeDate(data.trade_date)}
              의 정산 결과입니다. 손실 한도는 매일 리셋됩니다.
            </p>
          )}
          <div className={styles.metrics}>
            <Metric label="기준 자산" value={krw(data.base_equity_krw)} />
            <Metric label="시작 현금" value={krw(data.cash_krw)} note={cashSourceNote(data.cash_source)} />
            <Metric
              label="실현 손익"
              value={krwSigned(data.realized_pnl)}
              tone={data.realized_pnl == null ? undefined : data.realized_pnl > 0 ? 'up' : data.realized_pnl < 0 ? 'down' : undefined}
            />
            <Metric label="진입 횟수" value={num(data.entries_count)} />
            <Metric label="단기 매매 손실 한도" value={pct(data.max_daily_loss_pct)} note="계좌 전체 한도는 .env(월간 보유까지 청산)" />
            <Metric label="한도 도달" value={hit ? '예' : '아니오'} tone={hit ? 'down' : undefined} />
          </div>
          <p className={styles.empty} style={{ marginTop: 'var(--space-3)' }}>
            시작 현금은 손실 한도의 기준을 잡으려고 그날 주문가능현금을 한 번 조회해 고정한 값입니다 —
            장중 체결은 반영되지 않습니다. 지금 잔고·예수금은 증권사 앱에서 확인하세요.
          </p>
        </>
      )}
    </section>
  )
}

/**
 * `cash_source` 꼬리표를 사람 말로 — 둘 다 KIS 주문가능현금이고 **조회 시점**만 다르다.
 * 원시값(`kis`)을 그대로 붙이면 "KIS 의 현재 현금" 으로 읽혀 앱 예수금과 대조된다(2026-10-14 실제 질문).
 */
function cashSourceNote(source: string | null): string | undefined {
  if (source === 'kis') return '데몬이 조회'
  if (source === 'plan') return '계획 수립 시 조회'
  return source ?? undefined
}

function Metric({
  label,
  value,
  note,
  tone,
}: {
  label: string
  value: string
  note?: string
  tone?: 'up' | 'down'
}) {
  const toneClass = tone === 'up' ? styles.up : tone === 'down' ? styles.down : ''
  return (
    <div className={styles.metric}>
      <span className={styles.metricLabel}>
        {label}
        {note ? ` · ${note}` : ''}
      </span>
      <span className={`${styles.metricValue} ${toneClass}`}>{value}</span>
    </div>
  )
}
