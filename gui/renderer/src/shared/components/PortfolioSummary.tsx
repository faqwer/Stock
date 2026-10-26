import { krwSigned } from '../lib/format'
import type { PortfolioSummary as Data } from '../types/snapshot'
import styles from './PortfolioSummary.module.css'

interface Props {
  data: Data
  /**
   * 오늘 실현손익(원) — **일일 리스크(Supabase) 오늘 행**의 `realized_pnl`(2026-10-26).
   * 스냅샷의 `todayRealizedPnlPct` 는 장후 정산이 만든 **그날 값**이라 다음 날 종일 "오늘" 이름으로 남았다
   * (10-23 스냅샷의 0.00% 가 10-26 에 보였다). 오늘 행이 없거나 못 읽었으면 null → `—`(0 으로 접지 않는다).
   */
  todayRealizedKRW: number | null
  /** 일일 리스크의 최근 행이 오늘 것이 아니다 — "오늘 기록 없음" 보조 문구. */
  noTodayRecord: boolean
  /** 스냅샷이 오늘 것인가 — 스냅샷에서 온 "체결가 불명" 배지는 그날에만 단다(어제 건수를 오늘 값 옆에 붙이지 않는다). */
  snapshotToday: boolean
}

function pctClass(v: number): string {
  if (v > 0) return styles.up
  if (v < 0) return styles.down
  return styles.flat
}

function fmtPct(v: number): string {
  const s = v > 0 ? '+' : ''
  return `${s}${v.toFixed(2)}%`
}

export default function PortfolioSummary({ data, todayRealizedKRW, noTodayRecord, snapshotToday }: Props) {
  const unpricedCount = snapshotToday ? data.unpricedSellCount ?? 0 : 0
  const noOrder = data.todayTradeCount === 0
  return (
    <div className={styles.grid}>
      <Stat label="보유 종목" value={String(data.positionsCount)} suffix="종목" />
      <Stat
        label="미실현 손익"
        value={fmtPct(data.totalUnrealizedPct)}
        valueClass={pctClass(data.totalUnrealizedPct)}
      />
      <Stat
        label="오늘 실현"
        value={krwSigned(todayRealizedKRW)}
        valueClass={todayRealizedKRW == null ? styles.flat : pctClass(todayRealizedKRW)}
        badge={
          noTodayRecord ? '오늘 기록 없음' : unpricedCount > 0 ? `체결가 불명 ${unpricedCount}건 제외` : undefined
        }
      />
      {/* todayTradeCount는 주문 이벤트 건수다(settle-day.mjs: !t.event). 체결 건수가 아니므로
          "체결"로 표기하면 어제 주문분이 오늘 체결된 날 "체결 없음"이 거짓이 된다. */}
      <Stat
        label="주문"
        value={noOrder ? '주문 없음' : String(data.todayTradeCount)}
        suffix={noOrder ? undefined : '건'}
        valueClass={noOrder ? styles.flat : undefined}
      />
    </div>
  )
}

function Stat({ label, value, valueClass, suffix, badge }: { label: string; value: string; valueClass?: string; suffix?: string; badge?: string }) {
  return (
    <div className={styles.stat}>
      <div className={styles.label}>{label}</div>
      <div className={`${styles.value} ${valueClass ?? ''}`}>
        {value}
        {suffix && <span className={styles.suffix}>{suffix}</span>}
      </div>
      {badge && <div className={styles.badge}>{badge}</div>}
    </div>
  )
}
