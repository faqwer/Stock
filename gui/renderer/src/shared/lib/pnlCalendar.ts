/**
 * 손익 달력(후보 CI) 순수 집계 — KST 날짜별 **매도 실현 손익**.
 *
 * **원 금액의 정본은 `fills.pnl` 하나다.** `daily_risk` 는 % 분모(`base_equity_krw`)와 대조 신호
 * (`realized_pnl`)로만 쓴다 — 두 원천을 더하거나 한쪽이 비면 다른 쪽으로 메우지 않는다(거짓 합계).
 * 이 파일은 React·네트워크 비의존이다(`scripts/test-pnl-calendar.mjs` 가 두 트리 사본에 같은 픽스처를 돌린다).
 *
 * 두 트리(`frontend/src/lib` · `gui/renderer/src/shared/lib`)에 **바이트 동일 사본**으로 둔다.
 */

import { sumNetPnl } from './tradeCosts'
import { hasUsablePnl, isValidSell, kstDate, tradePctOf } from './trackRecord'

/** 한 해 매도 조회 상한. 닿으면 화면이 경고 배지를 낸다(조회 계층이 `limitReached` 를 판정한다). */
export const CAL_FILL_LIMIT = 1000

/** 달력이 읽는 `fills` 컬럼 — 조회 select 와 같다. */
export interface CalFill {
  ticker: string
  side: string
  qty: number
  price: number | null
  avg_buy_price: number | null
  /** null = 체결가 불명. 0 과 구분한다. */
  pnl: number | null
  filled_at: string
}

/** 달력이 읽는 `daily_risk` 컬럼. numeric 이 문자열로 올 수 있어 unknown 으로 받고 여기서 판독한다. */
export interface CalRisk {
  trade_date: string
  base_equity_krw: unknown
  realized_pnl: unknown
}

export interface DayBucket {
  /** KST `YYYY-MM-DD`. */
  date: string
  /** 유효 pnl 합. **유효 pnl 이 0건이면 null**(0 이 아니다 — 불명 매도만 있는 날이 "무손익" 이 된다). */
  pnlSum: number | null
  /**
   * 추정 순손익 합(후보 CK · 표시 전용 · 중립 색). 유효 행 하나라도 `netPnlOf` 가 null 이면 null(부분 합 금지) ·
   * `pnlSum` 이 null 이면 null. ⛔ 색·대조 판정에 쓰지 마라 — 판정 입력은 `pnlSum` 뿐이다(`AB`).
   */
  netSum: number | null
  usableCount: number
  /** pnl 이 null·비유한인 매도 건수 — 합계에서 빠진 수. */
  nullCount: number
  /** 유효 매도 전부(불명 포함) · `filled_at` 오름차순. */
  rows: CalFill[]
}

/** 색 판정 — 이익 `up`(빨강) · 손실 `down`(파랑) · 0·없음은 색 없음. */
export function toneOf(v: number | null | undefined): 'up' | 'down' | null {
  if (v == null) return null
  return v > 0 ? 'up' : v < 0 ? 'down' : null
}

/**
 * 규칙 1~4·7: 매도 행 → KST 일 버킷. 입력은 이미 `dry_run=false` 로 조회된 배열이다(조회 계층 소유).
 * `commissionPct` 는 `readCommissionPct` 를 통과한 값이다 — null 이면 순손익 전부 null(기본값으로 메우지 않는다).
 */
export function groupByDay(fills: readonly CalFill[], commissionPct: number | null = null): Map<string, DayBucket> {
  const days = new Map<string, DayBucket>()
  const sorted = fills
    .filter((f) => isValidSell(f))
    .sort((a, b) => new Date(a.filled_at).getTime() - new Date(b.filled_at).getTime())
  for (const f of sorted) {
    // KST 날짜 — UTC ISO 를 slice 하지 않는다(00:00~09:00 KST 체결이 하루 앞으로 밀린다).
    const date = kstDate(f.filled_at)
    if (date == null) continue
    let d = days.get(date)
    if (!d) days.set(date, (d = { date, pnlSum: null, netSum: null, usableCount: 0, nullCount: 0, rows: [] }))
    d.rows.push(f)
    if (hasUsablePnl(f)) {
      d.pnlSum = (d.pnlSum == null ? 0 : d.pnlSum) + Number(f.pnl)
      d.usableCount += 1
    } else {
      d.nullCount += 1
    }
  }
  // 순손익은 버킷이 다 찬 뒤 한 번에 — 산식은 `tradeCosts.ts` 한 곳(규칙 5) · 유효 행이 없으면 null.
  for (const d of days.values()) d.netSum = d.pnlSum == null ? null : sumNetPnl(d.rows, commissionPct)
  return days
}

/**
 * 규칙 5: % 분모 판독. 숫자 또는 숫자 문자열 중 **유한하고 0 초과**만 통과 — 그 밖(부재·null·''·0·음수·NaN)은 null.
 * ⛔ 다른 날 기준 자산으로 대체하지 않는다.
 */
export function finitePositive(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : null
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v)
    return Number.isFinite(n) && n > 0 ? n : null
  }
  return null
}

/** 일 % = `pnlSum / base × 100`. 합계나 분모를 모르면 null(% 미표시). */
export function dayPct(pnlSum: number | null, base: number | null): number | null {
  if (pnlSum == null || base == null) return null
  return (pnlSum / base) * 100
}

/**
 * 규칙 9: 대조 판정 — 그날 `daily_risk` 행이 있고 `realized_pnl` 이 유한값일 때만 비교한다.
 * 데몬 기록과 체결 합이 다르면 true. 행 부재·비유한·조회 실패(`risk` 없음) → null(비교 안 함).
 * 체결 0건인 날의 대조용 0 은 표시값이 아니다(표시값은 `pnlSum` 의 null 규칙).
 */
export function mismatch(bucket: DayBucket | undefined | null, risk: CalRisk | undefined | null): boolean | null {
  if (risk == null) return null
  const r = risk.realized_pnl
  if (r == null || r === '') return null
  const realized = Number(r)
  if (!Number.isFinite(realized)) return null
  const mine = bucket == null || bucket.pnlSum == null ? 0 : bucket.pnlSum
  return Math.round(mine) !== Math.round(realized)
}

/** 칸 하나의 표시 재료. */
export interface DayCell {
  date: string
  bucket: DayBucket | null
  /** 그날 % 분모. null = 모름. */
  base: number | null
  pct: number | null
  /** null = 비교 안 함. */
  mismatch: boolean | null
  /** `daily_risk.realized_pnl` — 대조 문구의 별도 라벨 전용(합계에 섞지 않는다). */
  realized: number | null
}

/**
 * 날짜 → 칸. **기록 있는 칸**(유효 매도 ≥1 또는 mismatch 참)만 담는다.
 * `risks` 가 null 이면 조회 실패 — % 와 대조 전부 null(금액은 유지).
 */
export function buildCells(
  fills: readonly CalFill[],
  risks: readonly CalRisk[] | null,
  commissionPct: number | null = null,
): Map<string, DayCell> {
  const days = groupByDay(fills, commissionPct)
  const riskBy = new Map<string, CalRisk>()
  for (const r of risks ?? []) riskBy.set(r.trade_date, r)
  const cells = new Map<string, DayCell>()
  for (const date of new Set([...days.keys(), ...riskBy.keys()])) {
    const bucket = days.get(date) ?? null
    const risk = riskBy.get(date) ?? null
    const mm = mismatch(bucket, risk)
    if (bucket == null && mm !== true) continue
    const base = finitePositive(risk?.base_equity_krw)
    const rv = risk == null || risk.realized_pnl == null || risk.realized_pnl === '' ? null : Number(risk.realized_pnl)
    cells.set(date, {
      date,
      bucket,
      base,
      pct: dayPct(bucket?.pnlSum ?? null, base),
      mismatch: mm,
      realized: rv != null && Number.isFinite(rv) ? rv : null,
    })
  }
  return cells
}

export interface MonthSummary {
  /** 그 달 유효 pnl 합 — 유효 pnl 이 하나도 없으면 null. */
  pnlSum: number | null
  /** 그 달 추정 순손익 합 — `pnlSum` 이 있는 칸 중 하나라도 `netSum` 이 null 이면 null(부분 합 금지 · 후보 CK). */
  netSum: number | null
  /** 그 달 매도 건수(불명 포함 · 월 % 는 정의가 없어 내지 않는다 — 일마다 분모가 다르다). */
  sellCount: number
}

export function monthSummary(cells: ReadonlyMap<string, DayCell>, year: number, month: number): MonthSummary {
  const prefix = `${year}-${String(month).padStart(2, '0')}-`
  let pnlSum: number | null = null
  let netSum: number | null = null
  let netBroken = false
  let sellCount = 0
  for (const [date, c] of cells) {
    if (!date.startsWith(prefix) || c.bucket == null) continue
    sellCount += c.bucket.rows.length
    if (c.bucket.pnlSum == null) continue // 불명만 있는 칸은 총손익에도 없다 — 순손익도 건너뛴다
    pnlSum = (pnlSum == null ? 0 : pnlSum) + c.bucket.pnlSum
    if (c.bucket.netSum == null) netBroken = true
    else netSum = (netSum == null ? 0 : netSum) + c.bucket.netSum
  }
  return { pnlSum, netSum: netBroken ? null : netSum, sellCount }
}

/** 월 격자 — 일요일 시작. 달력 산술이라 타임존과 무관하다(UTC 로 계산). */
export function monthGrid(year: number, month: number): { lead: number; days: number } {
  return {
    lead: new Date(Date.UTC(year, month - 1, 1)).getUTCDay(),
    days: new Date(Date.UTC(year, month, 0)).getUTCDate(),
  }
}

export function dateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** KST 연도 `Y` 의 UTC 경계(조회용): `[(Y-1)-12-31T15:00:00Z, Y-12-31T15:00:00Z)`. */
export function yearBounds(year: number): { lo: string; hi: string } {
  return { lo: `${year - 1}-12-31T15:00:00Z`, hi: `${year}-12-31T15:00:00Z` }
}

/** 가장 이른 매도의 KST 연도 — 파싱 실패 null. */
export function yearOfIso(iso: string | null | undefined): number | null {
  if (iso == null) return null
  const d = kstDate(iso)
  return d == null ? null : Number(d.slice(0, 4))
}

/** 종목 행 % — 전략 성과 탭과 같은 정의(`tradePctOf`). */
export const rowPct = tradePctOf

/** 규칙 18: 시각 `HH:MM`(KST). */
const HM = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
export function kstHm(iso: string): string {
  const t = new Date(iso)
  return Number.isNaN(t.getTime()) ? '' : HM.format(t)
}
