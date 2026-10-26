/**
 * **GUI 판 — 웹 `frontend/src/lib/` 의 복제다.** 두 트리는 코드를 공유하지 않는다
 * (STATUS 트리별 역할). 로직이 갈라지면 같은 체결을 두 화면이 다르게 집계한다 —
 * 한쪽을 고치면 다른 쪽도 고친다.
 *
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
 *   1. dry_run 필터는 fillsQuery.ts가 책임진다 — 이 함수는 전달받은 배열만 본다.
 *   2. pnl IS NULL fill은 지표 어디에도 들어가지 않는다.
 *   3. 거래 정의(`side='sell'` AND `qty > 0`)를 바꾸지 않는다.
 *   4. % 분모는 `avg_buy_price × qty` 합.
 *   9. 빈 배열 → 모든 필드 null (0이 아님).
 */

import type { FillRow as FillWithOrder } from '../../types/daemon'
import { groupKeyOf, groupLabel, groupTitle, sortGroupKeys, UNTAGGED, type StrategyNameRow } from './strategyGroup'

// ---------------------------------------------------------------------------
// 헬퍼
// ---------------------------------------------------------------------------

/**
 * KST `YYYY-MM-DD` 문자열로 변환한다.
 * settle-day.mjs의 `kstDateOf` 와 동일 규약 (en-CA = YYYY-MM-DD).
 * 파싱 실패(NaN)면 null 반환 — 호출자가 해당 fill을 배제한다(§1.10).
 */
const KST_DATE_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' })

export function kstDate(isoStr: string): string | null {
  const t = new Date(isoStr)
  if (Number.isNaN(t.getTime())) return null
  return KST_DATE_FMT.format(t)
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
 * 지표에 쓸 수 있는 pnl 인가. 엔진 `settle-day.mjs:125`의
 * `if (!Number.isFinite(t.realizedPnl)) continue` 와 동형이다.
 *
 * DB 는 웹에게 신뢰 경계라(수기 INSERT·다른 클라이언트) numeric 'NaN' 이 들어올 수 있다.
 * 가드가 없으면 그 1건이 전 지표를 NaN 으로 오염시킨다.
 */
export function hasUsablePnl(f: Pick<FillWithOrder, 'pnl'>): boolean {
  return f.pnl != null && Number.isFinite(Number(f.pnl))
}

/**
 * 거래 하나로 세는가: `side='sell'` AND `qty > 0` AND `filled_at` 파싱 가능 (§2 불변식 3).
 *
 * **pnl 은 보지 않는다** — `pnl IS NULL` 인 매도는 "체결가 불명" 배지로 따로 세야 하므로
 * 여기서 걸러 버리면 그 건수가 사라진다.
 */
/**
 * 거래 하나의 손익률 % — `pnl / (avg_buy_price × qty) × 100` (§1.2.1).
 *
 * **집계와 표가 이 함수 하나를 쓴다.** 수식을 두 곳에 두면 한쪽만 고쳐도 조용히 갈린다 —
 * 실제로 세션 3 리뷰에서 표 쪽만 비유한값 가드가 빠져 있는 것이 발견됐다.
 * 취득원가가 없거나 0 이면 % 를 만들 수 없다(0 으로 채우지 않는다).
 */
export function tradePctOf(
  f: Pick<FillWithOrder, 'pnl' | 'avg_buy_price' | 'qty'>,
): number | null {
  if (!hasUsablePnl(f)) return null
  const base = Number(f.avg_buy_price ?? 0) * Number(f.qty)
  if (!Number.isFinite(base) || base <= 0) return null
  return (Number(f.pnl) / base) * 100
}

export function isValidSell(f: Pick<FillWithOrder, 'side' | 'qty' | 'filled_at'>): boolean {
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
  /**
   * 손익비 = abs(평균 승 원 / 평균 패 원) (§1.2). null = 평균 승 또는 패가 없음.
   *
   * 통상의 profit factor(Σ이익/Σ손실)가 **아니다** — 스펙이 정의한 것은 payoff ratio 다.
   */
  payoffRatio: number | null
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
  /**
   * **이 체결 자체의 손익** (원). 누적과 다르다.
   *
   * 툴팁이 이걸 쓴다 — 누적만 보이면 "여기서 무슨 일이 있었길래 꺾였나" 를 읽을 수 없다.
   */
  pnl: number
  ticker: string
}

/**
 * MDD 가 발생한 구간 — 곡선의 peak·trough 마커 위치(§1.6 ③).
 *
 * **`peakIndex` 가 `-1` 이면 원점(누적 0)이 고점이다.** 첫 거래부터 손실이면 곡선 위에
 * 대응하는 점이 없다 — 화면은 이 경우 마커를 y=0 선에 놓거나 생략한다.
 */
export interface MddRange {
  peakIndex: number
  troughIndex: number
}

export interface TrackResult {
  metrics: TrackMetrics
  /** 곡선용 시계열 — `filled_at` 오름차순. */
  curve: CumulativePoint[]
  /** 최대 낙폭 구간. 낙폭이 없으면(단조 증가) null. */
  mddRange: MddRange | null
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
 * @param fills fetchFills가 반환한 FillWithOrder 배열 (dry_run 이미 필터됨)
 */
export function computeMetrics(fills: FillWithOrder[]): TrackResult {
  // pnl IS NULL인 sell fill 먼저 세기
  let nullPnlCount = 0
  for (const f of fills) {
    // null 뿐 아니라 비유한값(numeric 'NaN')도 센다 — 둘 다 지표에서 빠지는데
    // 한쪽만 세면 화면에 흔적 없이 사라지는 체결이 생긴다.
    if (isValidSell(f) && !hasUsablePnl(f)) {
      nullPnlCount += 1
    }
  }

  // 유효 거래 — pnl NOT NULL, qty > 0, side='sell', filled_at 파싱 가능
  const sells = fills.filter((f) => isValidSell(f) && hasUsablePnl(f))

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
        payoffRatio: null,
        mddKrw: null,
        nullPnlCount,
      },
      curve: [],
      mddRange: null,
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
  // ★ % 의 분모는 원의 분모(winCount·lossCount)와 다르다 — avg_buy_price 가 null/0 이면
  //   그 거래는 % 를 만들 수 없어 합계에 안 들어간다. 같은 분모로 나누면 평균 % 가 작아진다.
  let winPctCount = 0
  let lossPctCount = 0
  const perTradePcts: number[] = []

  for (const f of sells) {
    const pnl = Number(f.pnl) // not null: 위에서 필터됨
    const base = Number(f.avg_buy_price ?? 0) * Number(f.qty)
    const tradePct = tradePctOf(f)

    totalPnl += pnl
    if (Number.isFinite(base) && base > 0) totalBase += base
    if (tradePct != null) perTradePcts.push(tradePct)

    if (pnl > 0) {
      winCount += 1
      sumWinKrw += pnl
      if (tradePct != null) {
        sumWinPct += tradePct
        winPctCount += 1
      }
    } else if (pnl < 0) {
      lossCount += 1
      sumLossKrw += pnl
      if (tradePct != null) {
        sumLossPct += tradePct
        lossPctCount += 1
      }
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
  const avgWinPct = winPctCount > 0 ? sumWinPct / winPctCount : null
  // `|| 0` 은 -0 을 0 으로 접는다 — -0 이면 payoffRatio 가 null 이 되고 색 분기도 뒤집힌다
  const avgLossKrw = lossCount > 0 ? Math.round(sumLossKrw / lossCount) || 0 : null
  const avgLossPct = lossPctCount > 0 ? sumLossPct / lossPctCount : null
  const payoffRatio =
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
  // -1 = 원점(누적 0). 첫 거래가 손실이면 고점이 곡선 위가 아니라 원점이다.
  let peakIdx = -1
  let mddPeakIdx = -1
  let mddTroughIdx = -1

  for (let i = 0; i < sorted.length; i++) {
    cumPnl += Number(sorted[i].pnl)
    curve.push({
      filledAt: sorted[i].filled_at,
      cumPnl: Math.round(cumPnl),
      pnl: Math.round(Number(sorted[i].pnl)),
      ticker: sorted[i].ticker,
    })
    if (cumPnl > peak) {
      peak = cumPnl
      peakIdx = i
    }
    const dd = peak - cumPnl
    if (dd > maxDd) {
      maxDd = dd
      mddPeakIdx = peakIdx
      mddTroughIdx = i
    }
  }

  // MDD: 음수 원 값(손실이 얼마나 컸나). 손실이 없으면 0.
  const mddKrw = maxDd > 0 ? -Math.round(maxDd) : 0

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
      payoffRatio,
      mddKrw,
      nullPnlCount,
    },
    curve,
    mddRange: maxDd > 0 ? { peakIndex: mddPeakIdx, troughIndex: mddTroughIdx } : null,
  }
}

/**
 * 체결 이력 표에 낼 최근 매도 N건 (`filled_at` 내림차순 · §1.6 ③ · §1.10).
 *
 * **매수는 넣지 않는다.** 표의 컬럼이 손익 중심(원·%·사유)이라 매수 행은 그 칸이 전부 비고,
 * 20칸 중 절반이 빈 행이 되면 성과를 읽는 목적이 흐려진다.
 *
 * **`pnl` 이 없는 매도는 넣는다.** 지표에서는 빠지지만(§2 불변식 2) "체결은 있었다" 는
 * 사실 자체가 이력이고, 손익 칸은 `—` 로 남는다. (상한 20건 밖으로 밀린 불명 건은 표에
 * 안 보인다 — 배지 건수와 표의 행 수가 항상 맞지는 않는다.)
 * `filled_at` 파싱 실패·`qty=0` 은 제외한다 — 시간축이 없거나 체결이 아니다.
 */
export function recentSells(fills: FillWithOrder[], limit = 20): FillWithOrder[] {
  return fills
    .filter((f) => isValidSell(f))
    .sort((a, b) => new Date(b.filled_at).getTime() - new Date(a.filled_at).getTime())
    .slice(0, limit)
}

// ---------------------------------------------------------------------------
// 전략별 성과 (후보 T-1b §1.2~1.4)
// ---------------------------------------------------------------------------

/**
 * 지금 어느 전략을 보고 있는가.
 *
 * **배열 인덱스로 두지 마라**(§2 불변식 3) — 새 전략이 첫 거래를 내는 순간 목록이 바뀌어
 * 엉뚱한 카드가 선택된다. 묶음 키가 정체성이다.
 *
 * ★ `tag` 자리는 `strategy_tag` 원문이 아니라 **묶음 키**(`strategyGroup.ts::groupKeyOf` — 전략 키 > 국면)다
 *   (후보 CY). 태그 원문은 지표 숫자가 종목마다 달라 거래 하나가 카드 하나가 됐다.
 */
export type StrategySelection =
  | { kind: 'all' }
  | { kind: 'tag'; tag: string }
  | { kind: 'untagged' }

/** 전략 카드 한 장. */
export interface StrategySummary {
  selection: StrategySelection
  /** 카드에 찍는 이름(짧은 이름 · CY). */
  label: string
  /** 원래 이름 — 카드 title. 괄호 보충만 다른 전략을 가른다. */
  title: string
  totalPnlKrw: number | null
  totalPnlPct: number | null
  /** **거래 수를 반드시 함께 낸다**(§1.2) — 수익률만 보면 1건짜리 전략이 과대평가된다. */
  tradeCount: number | null
}

/** 두 선택이 같은가. React key·비교에 쓴다. */
export function sameSelection(a: StrategySelection, b: StrategySelection): boolean {
  if (a.kind !== b.kind) return false
  return a.kind !== 'tag' || b.kind !== 'tag' || a.tag === b.tag
}

/** 선택을 안정적인 문자열 키로. (`tag` 는 사용자 데이터라 접두사로 네임스페이스를 가른다.) */
export function selectionKey(sel: StrategySelection): string {
  return sel.kind === 'tag' ? `tag:${sel.tag}` : sel.kind
}

/**
 * 선택에 해당하는 fill 만 남긴다.
 *
 * `all` 이면 입력을 그대로 돌려준다(복사본을 만들지 않는다 — 집계가 어차피 읽기만 한다).
 */
export function filterByStrategy(
  fills: FillWithOrder[],
  sel: StrategySelection,
): FillWithOrder[] {
  if (sel.kind === 'all') return fills
  if (sel.kind === 'untagged') return fills.filter((f) => groupKeyOf(f) === UNTAGGED)
  return fills.filter((f) => groupKeyOf(f) === sel.tag)
}

/**
 * 전략 카드 목록 — **전체 → 전략(이름순) → 국면(전략 기록 없음) → 미분류** 고정 순서(§1.3 · §2 불변식 2 · CY).
 *
 * **성과순으로 정렬하지 않는다.** 5분 폴링마다 순위가 바뀌면 카드가 자리를 옮겨,
 * 방금 누른 카드를 다시 찾아야 한다. 비교는 카드에 적힌 숫자로 한다.
 *
 * 미분류 카드는 해당 거래가 **1건이라도 있을 때만** 낸다(`orders` 조인 실패·구버전 데이터).
 * 여기서 "거래" 는 지표에 쓰이는 유효 매도이므로, 매수만 있는 태그는 카드가 생기지 않는다.
 */
export function summarizeStrategies(
  fills: FillWithOrder[],
  strategies?: StrategyNameRow[] | null,
): StrategySummary[] {
  const of = (sel: StrategySelection, label: string, title = label): StrategySummary => {
    const { metrics } = computeMetrics(filterByStrategy(fills, sel))
    return {
      selection: sel,
      label,
      title,
      totalPnlKrw: metrics.totalPnlKrw,
      totalPnlPct: metrics.totalPnlPct,
      tradeCount: metrics.tradeCount,
    }
  }

  const keys: string[] = []
  for (const f of fills) {
    if (!isValidSell(f) || !hasUsablePnl(f)) continue
    keys.push(groupKeyOf(f))
  }

  const rows = [of({ kind: 'all' }, '전체')]
  for (const k of sortGroupKeys(keys, strategies)) {
    rows.push(
      k === UNTAGGED
        ? of({ kind: 'untagged' }, groupLabel(k, strategies))
        : of({ kind: 'tag', tag: k }, groupLabel(k, strategies), groupTitle(k, strategies)),
    )
  }
  return rows
}

// ---------------------------------------------------------------------------
// 30일 필터
// ---------------------------------------------------------------------------

/**
 * 최근 30일 fill 만 필터한다 — 스펙 §1.3 `filled_at >= now() - 30d` 그대로.
 *
 * **롤링 720시간 창이지 KST 달력일 경계가 아니다.** 타임존과 무관하므로
 * `kstDateOf` 규약(월 그룹핑·§1.9)과는 다른 축이다 — 혼동하지 마라.
 * `filled_at` 파싱 실패 fill 은 배제된다(§1.10).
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
  // 유효 거래만 추출 (pnl NOT NULL · 유한값)
  const sells = fills.filter((f) => isValidSell(f) && hasUsablePnl(f))

  // 월별 그룹핑
  const groups = new Map<
    string,
    { pnlSum: number; baseSum: number; count: number; winCount: number }
  >()

  for (const f of sells) {
    const month = kstMonth(f.filled_at)
    if (!month) continue

    const pnl = Number(f.pnl)
    const base = Number(f.avg_buy_price ?? 0) * Number(f.qty)

    let g = groups.get(month)
    if (!g) groups.set(month, (g = { pnlSum: 0, baseSum: 0, count: 0, winCount: 0 }))
    g.pnlSum += pnl
    if (Number.isFinite(base) && base > 0) g.baseSum += base
    g.count += 1
    if (pnl > 0) g.winCount += 1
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
