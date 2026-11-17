/**
 * 일일 리스크 — 기준자산·현금·실현손익·진입 횟수·손실 한도 (웹 카드의 GUI 판).
 *
 * **`loss_limit_hit` 이 이 카드에서 가장 중요한 값이다.** 참이면 그날 신규 진입이 막힌
 * 상태이고, 사용자가 "왜 아무것도 안 사지?" 를 묻기 전에 화면이 먼저 말해야 한다.
 *
 * ★ **로컬 `daily-risk.json` 이 아니라 Supabase 를 읽는다.** 그 파일에는 기준자산·현금만
 *   있고 실현손익·진입횟수·한도도달은 데몬 메모리에서 미러로 바로 나간다 — 로컬 경로가
 *   애초에 불가능하다(`gui/main/dailyRisk.ts` 헤더).
 *
 * ★ **"가장 최근 1건" 을 읽으므로 오늘 것이 아닐 수 있다.** 한도는 **일 단위로 리셋**되므로
 *   어제의 `loss_limit_hit` 을 오늘 상태로 주장하면 화면이 거짓말을 한다.
 */

import { krw, krwSigned, kstToday, num, pct, tradeDate } from '../lib/format'
import type { DailyRiskRow } from '../../types/daemon'
import styles from './DailyRiskCard.module.css'

interface Props {
  row: DailyRiskRow | null
  loading: boolean
  error: string | null
  /** 지금 조회 중인 파티션. 카드 머리에 밝혀 둔다 — 어느 쪽 숫자인지 보이게. */
  dryRun: boolean
}

export default function DailyRiskCard({ row, loading, error, dryRun }: Props) {
  const isToday = row != null && row.trade_date === kstToday()
  const hit = row?.loss_limit_hit === true

  return (
    <section className={styles.panel}>
      <div className={styles.panelHead}>
        <h2 className={styles.panelTitle}>일일 리스크</h2>
        <span className={styles.panelMeta}>
          {dryRun ? '드라이런 · ' : ''}
          {row ? tradeDate(row.trade_date) : ''}
          {row && !isToday ? ' · 과거 기록' : ''}
        </span>
      </div>

      {error && <p className={styles.empty}>불러오지 못했습니다 — {error}</p>}
      {!error && loading && <p className={styles.empty}>불러오는 중…</p>}
      {!error && !loading && !row && (
        <p className={styles.empty}>기록이 없습니다. 데몬이 아직 이 모드로 정산하지 않았습니다.</p>
      )}

      {!error && row && (
        <>
          {hit && isToday && (
            <p className={`${styles.banner} ${styles.bannerDanger}`}>
              <strong>일일 손실 한도 도달</strong> — 신규 진입이 차단된 상태입니다.
            </p>
          )}
          {!isToday && (
            <p className={`${styles.banner} ${styles.bannerWarn}`}>
              <strong>오늘 기록이 아닙니다</strong> — 아래 값은 {tradeDate(row.trade_date)} 의 정산
              결과입니다. 손실 한도는 매일 리셋됩니다.
            </p>
          )}

          <div className={styles.metrics}>
            <Metric label="기준 자산" value={krw(row.base_equity_krw)} />
            <Metric label="시작 현금" value={krw(row.cash_krw)} note={cashSourceNote(row.cash_source)} />
            <Metric
              label="실현 손익"
              value={krwSigned(row.realized_pnl)}
              tone={
                row.realized_pnl == null || row.realized_pnl === 0
                  ? undefined
                  : row.realized_pnl > 0
                    ? 'up'
                    : 'down'
              }
            />
            <Metric label="진입 횟수" value={num(row.entries_count)} />
            <Metric label="단기 매매 손실 한도" value={pct(row.max_daily_loss_pct)} note="계좌 전체 한도는 .env(월간 보유까지 청산)" />
            <Metric label="한도 도달" value={hit ? '예' : '아니오'} tone={hit ? 'down' : undefined} />
          </div>
          <p className={styles.footnote}>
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
