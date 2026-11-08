import type { PolledState } from '../hooks/usePolled'
import { krwSigned, kstToday } from '../lib/format'
import type { DailyRisk, Position } from '../lib/types'
import { isStopLossMissing } from '../lib/stopProximity'
import panels from './panels.module.css'
import styles from './OverviewStrip.module.css'

/**
 * 현황 맨 위 요약 숫자 줄(2026-10-26) — 앱을 열자마자 "지금 계좌가 어떤가" 에 답한다.
 *
 * ★ **새 조회가 없다.** 이미 도는 보유(60초)·일일 리스크 폴링 결과를 접기만 한다.
 * ★ **모르는 값을 0 으로 접지 않는다.** 조회 실패·로딩은 `—` 이고, 현재가가 없는 보유는 평가손익 합에서
 *   빼되 "N종목 시세 없음" 으로 그 사실을 함께 쓴다(일부만 더한 합을 전체처럼 보이지 않게).
 * ★ 안전 표시(모드·하트비트)는 고정 헤더 소유다 — 여기 다시 달지 않는다. 손절선 없는 보유 수만 덧붙인다
 *   (상세에 들어가야 보이던 경고를 첫 화면에서 센다 · 판정은 `isStopLossMissing` — 손절선 없음 ∧ 월간 보유 아님 · DN-3 C-3).
 */
export function OverviewStrip({ positions, risk }: { positions: PolledState<Position[]>; risk: PolledState<DailyRisk> }) {
  const list = positions.error == null ? positions.data : null
  const count = list == null ? null : list.length
  const priced = (list ?? []).filter((p) => p.last_price != null && Number.isFinite(p.last_price))
  const unpriced = (list?.length ?? 0) - priced.length
  // 보유 0건은 아는 값(0원)이다 — 시세가 하나도 없는 보유만 모름(—).
  const unrealized =
    list == null ? null : list.length === 0 ? 0 : priced.length === 0 ? null : priced.reduce((a, p) => a + ((p.last_price as number) - p.avg_price) * p.qty, 0)
  const noStop = (list ?? []).filter(isStopLossMissing).length // 월간 보유는 손절 예외라 세지 않는다(DN-3 C-3)
  // ★ 일일 리스크는 "가장 최근 1건" 이다 — 장전·주말·데몬 미기동 날은 어제 행이다. 오늘 행이 아니면 오늘 실현을 모른다
  //   (DailyRiskCard 의 `trade_date === kstToday()` 검사와 같은 규약 · 어제 값을 오늘 이름으로 보이지 않는다).
  const riskToday = risk.error == null && risk.data != null && risk.data.trade_date === kstToday() ? risk.data : null
  const realized = riskToday?.realized_pnl ?? null

  return (
    <div className={styles.strip} aria-label="계좌 요약">
      <Kpi label="보유" value={count == null ? '—' : `${count}종목`} />
      <Kpi
        label="평가손익"
        value={krwSigned(unrealized)}
        tone={toneOf(unrealized)}
        sub={unpriced > 0 ? `${unpriced}종목 시세 없음 · 합계 제외` : undefined}
      />
      <Kpi
        label="오늘 실현"
        value={krwSigned(realized)}
        tone={toneOf(realized)}
        sub={riskToday == null && risk.data != null ? '오늘 기록 없음' : undefined}
      />
      {noStop > 0 && (
        <span className={`${panels.badge} ${panels.toneDanger} ${styles.alert}`}>손절선 없음 {noStop}종목</span>
      )}
    </div>
  )
}

function Kpi({ label, value, tone, sub }: { label: string; value: string; tone?: 'up' | 'down'; sub?: string }) {
  return (
    <div className={styles.kpi}>
      <span className={styles.label}>{label}</span>
      <span className={`${styles.value} ${tone === 'up' ? panels.up : tone === 'down' ? panels.down : ''}`}>{value}</span>
      {sub && <span className={styles.sub}>{sub}</span>}
    </div>
  )
}

const toneOf = (v: number | null): 'up' | 'down' | undefined => (v == null || v === 0 ? undefined : v > 0 ? 'up' : 'down')
