/**
 * 전략 성과(Track Record) 순수 집계 함수.
 *
 * **데이터 출처:** Supabase `fills` + `orders` 조인 결과(`FillWithOrder`).
 * **엔진 정합:** `scripts/settle-day.mjs:estimateRealized`와 동일한 정의를 쓴다.
 *   - 거래 단위: `side='sell'` AND `qty > 0` AND `pnl IS NOT NULL`
 *   - % 분모: `avg_buy_price × qty` (취득원가 합)
 *   - `pnl IS NULL`: 지표에서 배제, `nullPnlCount`만 증가
 *   - MDD: 누적 원 기준 peak-to-trough (% MDD 없음 — §1.2 · §2 불변식 6)
 *
 * **불변식(§2):**
 *   1. dry_run 필터는 useFills가 책임진다 — 이 함수는 전달받은 배열만 본다.
 *   2. pnl IS NULL fill은 지표 어디에도 들어가지 않는다.
 *   3. 거래 정의(`side='sell'` AND `qty > 0`)를 바꾸지 않는다.
 *   4. % 분모는 `avg_buy_price × qty` 합.
 *   9. 빈 배열 → 모든 필드 null (0이 아님).
 */

import type { FillWithOrder } from './types'

// ---------------------------------------------------------------------------
// 헬퍼
// ---------------------------------------------------------------------------

/**
 * KST `YYYY-MM-DD` 문자열로 변환한다.
 * settle-day.mjs의 `kstDateOf` 와 동일 규약 (en-CA = YYYY-MM-DD).
 * 파싱 실패(NaN)면 null 반환 — 호출자가 해당 fill을 배제한다(§1.10).
 */
export function kstDate(isoStr: string): string | null {
  const t = new Date(isoStr)
  if (Number.isNaN(t.getTime())) return null
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(t)
}

/** KST `YYYY-MM` (월). kstDate 성공 전제. */
function kstMonth(isoStr: string): string | null {
  const d = kstDate(isoStr)
  return d ? d.slice(0, 7) : null
}

// ---------------------------------------------------------------------------
// 거래 필터 — 불변식 §2.3
// ---------------------------------------------------------------------------

/**
 * 유효 거래 판정: side='sell' AND qty > 0 AND pnl IS NOT NULL AND filled_at 파싱 가능.
 *
 * - pnl IS NULL인 경우는 여기서 걸러지지 않는다 — computeMetrics에서 별도로 센다.
 */
function isValidSell(f: FillWithOrder): boolean {
  return f.side === 'sell' && f.qty > 0 && kstDate(f.filled_at) !== null
}

// ---------------------------------------------------------------------------
// 지표 타입
// ---------------------------------------------------------------------------

export interface TrackMetrics {
  /** `Σ pnl` (원). null = 데이터 없음. */
  totalPnlKrw: number | null
  /** `Σ pnl / Σ (avg_buy_price × qty) × 100` (%). null = 데이터 없거나 분모 0. */
  totalPnlPct: number | null
  /** 유효 거래 횟수(pnl NOT NULL). */
  tradeCount: number | null
  /** `count(pnl > 0) / tradeCount × 100`. pnl==0은 승·패 어디도 아님. null = 거래 없음. */
  winRate: number | null
  /** 거래별 (pnl / (avg_buy_price × qty))의 산술평균 %. null = 거래 없음 또는 분모 문제. */
  avgPnlPct: number | null
  /** `Σ pnl / tradeCount` (원). null = 거래 없음. */
  avgPnlKrw: number | null
  /** 승 거래 평균 (원). null = 승 거래 없음. */
  avgWinKrw: number | null
  /** 승 거래 % 산술평균. null = 승 거래 없음. */
  avgWinPct: number | null
  /** 패 거래 평균 (원). null = 패 거래 없음. */
  avgLossKrw: number | null
  /** 패 거래 % 산술평균. null = 패 거래 없음. */
  avgLossPct: number | null
  /** abs(avgWinKrw / avgLossKrw). null = 평균 승 또는 패가 없음. */
  profitFactor: number | null
  /** 누적 pnl 곡선의 peak→trough 최대 낙폭 (원, 음수 또는 0). null = 데이터 없음. */
  mddKrw: number | null
  /** pnl IS NULL AND side='sell' AND qty > 0 건수 — 지표에서 배제된 수. */
  nullPnlCount: number
}

/** 누적 손익 곡선 한 점. */
export interface CumulativePoint {
  /** UTC ISO (`filled_at`). 시간축 렌더에 쓴다. */
  filledAt: string
  /** 이 시점까지의 누적 pnl (원). */
  cumPnl: number
}

export interface TrackResult {
  metrics: TrackMetrics
  /** 곡선용 시계열 — `filled_at` 오름차순. */
  curve: CumulativePoint[]
}

// ---------------------------------------------------------------------------
// 월별 타입
// ---------------------------------------------------------------------------

export interface MonthlyRow {
  /** `YYYY-MM` (KST). */
  month: string
  tradeCount: number
  totalPnlKrw: number
  totalPnlPct: number | null
  winRate: number | null
}

// ---------------------------------------------------------------------------
// 핵심 집계 함수
// ---------------------------------------------------------------------------

/**
 * Fill 배열 → TrackResult.
 *
 * **빈 배열 입력 시 모든 metrics 필드가 null**(§1.11 · §2 불변식 9).
 * `nullPnlCount`는 항상 정수(0 포함).
 *
 * @param fills useFills가 반환한 FillWithOrder 배열 (dry_run 이미 필터됨)
 */
export function computeMetrics(fills: FillWithOrder[]): TrackResult {
  // pnl IS NULL인 sell fill 먼저 세기
  let nullPnlCount = 0
  for (const f of fills) {
    if (f.side === 'sell' && f.qty > 0 && f.pnl == null) {
      nullPnlCount += 1
    }
  }

  // 유효 거래 — pnl NOT NULL, qty > 0, side='sell', filled_at 파싱 가능
  const sells = fills.filter((f) => isValidSell(f) && f.pnl != null)

  if (sells.length === 0) {
    return {
      metrics: {
        totalPnlKrw: null,
        totalPnlPct: null,
        tradeCount: null,
        winRate: null,
        avgPnlPct: null,
        avgPnlKrw: null,
        avgWinKrw: null,
        avgWinPct: null,
        avgLossKrw: null,
        avgLossPct: null,
        profitFactor: null,
        mddKrw: null,
        nullPnlCount,
      },
      curve: [],
    }
  }

  // 누적 통계
  let totalPnl = 0
  let totalBase = 0 // Σ(avg_buy_price × qty)
  let winCount = 0
  let lossCount = 0
  let sumWinKrw = 0
  let sumWinPct = 0
  let sumLossKrw = 0
  let sumLossPct = 0
  const perTradePcts: number[] = []

  for (const f of sells) {
    const pnl = Number(f.pnl) // not null: 위에서 필터됨
    const base = Number(f.avg_buy_price ?? 0) * Number(f.qty)
    const tradePct = base > 0 ? (pnl / base) * 100 : null

    totalPnl += pnl
    if (Number.isFinite(base) && base > 0) totalBase += base
    if (tradePct != null) perTradePcts.push(tradePct)

    if (pnl > 0) {
      winCount += 1
      sumWinKrw += pnl
      if (tradePct != null) sumWinPct += tradePct
    } else if (pnl < 0) {
      lossCount += 1
      sumLossKrw += pnl
      if (tradePct != null) sumLossPct += tradePct
    }
    // pnl == 0: 분모에는 남되 승·패 어디도 아님 (§1.2 table)
  }

  const tradeCount = sells.length
  const totalPnlKrw = Math.round(totalPnl)
  const totalPnlPct = totalBase > 0 ? (totalPnl / totalBase) * 100 : null
  const winRate = tradeCount > 0 ? (winCount / tradeCount) * 100 : null
  const avgPnlKrw = tradeCount > 0 ? Math.round(totalPnl / tradeCount) : null
  // 거래별 % 산술평균 (§1.2.1)
  const avgPnlPct = perTradePcts.length > 0
    ? perTradePcts.reduce((a, b) => a + b, 0) / perTradePcts.length
    : null

  const avgWinKrw = winCount > 0 ? Math.round(sumWinKrw / winCount) : null
  const avgWinPct = winCount > 0 ? sumWinPct / winCount : null
  const avgLossKrw = lossCount > 0 ? Math.round(sumLossKrw / lossCount) : null
  const avgLossPct = lossCount > 0 ? sumLossPct / lossCount : null
  const profitFactor =
    avgWinKrw != null && avgLossKrw != null && avgLossKrw !== 0
      ? Math.abs(avgWinKrw / avgLossKrw)
      : null

  // MDD 곡선 — filled_at 오름차순
  const sorted = [...sells].sort((a, b) => {
    const ta = new Date(a.filled_at).getTime()
    const tb = new Date(b.filled_at).getTime()
    return ta - tb
  })

  const curve: CumulativePoint[] = []
  let cumPnl = 0
  let peak = 0
  let maxDd = 0

  for (const f of sorted) {
    cumPnl += Number(f.pnl)
    curve.push({ filledAt: f.filled_at, cumPnl: Math.round(cumPnl) })
    if (cumPnl > peak) peak = cumPnl
    const dd = peak - cumPnl
    if (dd > maxDd) maxDd = dd
  }

  // MDD: 음수 원 값(손실이 얼마나 컸나). 손실이 없으면 0.
  const mddKrw = -Math.round(maxDd)

  return {
    metrics: {
      totalPnlKrw,
      totalPnlPct,
      tradeCount,
      winRate,
      avgPnlPct,
      avgPnlKrw,
      avgWinKrw,
      avgWinPct,
      avgLossKrw,
      avgLossPct,
      profitFactor,
      mddKrw,
      nullPnlCount,
    },
    curve,
  }
}

// ---------------------------------------------------------------------------
// 30일 필터
// ---------------------------------------------------------------------------

/**
 * KST 기준 30일 이내 fill만 필터한다.
 *
 * settle-day.mjs의 `kstDateOf` 규약과 동일: UTC ISO → KST 날짜 비교.
 * `filled_at` 파싱 실패 fill은 배제된다(§1.10).
 *
 * @param fills 전체 fill 배열
 * @param nowMs 기준 시각 ms (테스트 주입용, 기본값 Date.now())
 */
export function filterLast30Days(fills: FillWithOrder[], nowMs = Date.now()): FillWithOrder[] {
  const cutoffMs = nowMs - 30 * 24 * 60 * 60 * 1000
  return fills.filter((f) => {
    const t = new Date(f.filled_at).getTime()
    if (Number.isNaN(t)) return false
    return t >= cutoffMs
  })
}

// ---------------------------------------------------------------------------
// 월별 그룹핑
// ---------------------------------------------------------------------------

/**
 * Fill 배열 → 월별 성과 배열 (KST 기준, YYYY-MM desc 정렬).
 *
 * - 거래 0건인 월은 배열에 포함하지 않는다(§1.9 빈 월 처리).
 * - 빈 배열 입력 → 빈 배열 반환(§4.2 H-21).
 * - pnl IS NULL인 sell은 이 함수에서도 지표 배제(§2 불변식 2).
 */
export function computeMonthly(fills: FillWithOrder[]): MonthlyRow[] {
  if (fills.length === 0) return []

  // 유효 거래만 추출 (pnl NOT NULL)
  const sells = fills.filter((f) => isValidSell(f) && f.pnl != null)

  // 월별 그룹핑
  const groups = new Map<
    string,
    { pnlSum: number; baseSum: number; count: number; winCount: number; perTradePcts: number[] }
  >()

  for (const f of sells) {
    const month = kstMonth(f.filled_at)
    if (!month) continue

    const pnl = Number(f.pnl)
    const base = Number(f.avg_buy_price ?? 0) * Number(f.qty)
    const tradePct = base > 0 ? (pnl / base) * 100 : null

    if (!groups.has(month)) {
      groups.set(month, { pnlSum: 0, baseSum: 0, count: 0, winCount: 0, perTradePcts: [] })
    }
    const g = groups.get(month)!
    g.pnlSum += pnl
    if (Number.isFinite(base) && base > 0) g.baseSum += base
    g.count += 1
    if (pnl > 0) g.winCount += 1
    if (tradePct != null) g.perTradePcts.push(tradePct)
  }

  const rows: MonthlyRow[] = []
  for (const [month, g] of groups) {
    rows.push({
      month,
      tradeCount: g.count,
      totalPnlKrw: Math.round(g.pnlSum),
      totalPnlPct: g.baseSum > 0 ? (g.pnlSum / g.baseSum) * 100 : null,
      winRate: g.count > 0 ? (g.winCount / g.count) * 100 : null,
    })
  }

  // YYYY-MM 내림차순 (§1.9)
  rows.sort((a, b) => b.month.localeCompare(a.month))

  return rows
}
