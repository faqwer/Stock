/**
 * 순손익(추정) — 수수료·거래세를 요율로 추정해 뺀 값 (후보 CK · 표시 전용).
 *
 * **매매 판정값이 아니다.** 색·승패·손익비·MDD·대조 판정은 전부 총손익(`fills.pnl`) 그대로이고(`AB`),
 * 이 파일의 값은 총손익 옆에 중립 색으로 병기만 한다. 엔진 안에는 이 산식의 사본이 없다(`G-CK5`).
 * 산식은 `netPnlOf` 한 곳이다 — 컴포넌트·다른 lib 에 요율·산식 사본을 두지 마라.
 *
 * 수수료율은 **설정값**(`settings.commission_pct` · 사용자가 GUI 전략 탭에서 입력)이고 이 파일에는 기본값을
 * 두지 않는다 — 값이 없으면 `null`(순손익 미표시)이지 기본값이 아니다(사용자가 고르지 않은 요율로 숫자를
 * 사실처럼 펴지 않는다). 세율은 법정 상수라 아래 표가 원천이다.
 *
 * 두 트리(`frontend/src/lib` · `gui/renderer/src/shared/lib`)에 **바이트 동일 사본**으로 둔다(`G-CK2`).
 */

import { hasUsablePnl, isValidSell, kstDate } from './trackRecord'

/** 매도 체결 1건 — 달력(`CalFill`)·전략 성과(`FillWithOrder`) 행이 둘 다 만족하는 최소 모양. */
export interface CostFill {
  side: string
  qty: number
  price: number | null
  avg_buy_price: number | null
  pnl: number | null
  filled_at: string
}

export interface SellTaxRate {
  /** 적용 시작일(KST `YYYY-MM-DD` · 양도일 기준). 구간 = [from, 다음 from). */
  from: string
  /** 매도 금액 대비 %(거래세 + 농어촌특별세 합). */
  pct: number
  source: string
}

/**
 * 매도에만 부과되는 세율 표 — 적용일 오름차순. 2026-01-01 이전 구간은 두지 않는다(최초 체결 2026-07 이후)
 * → 그 이전 체결은 순손익 `null`. 2026 세율은 KOSPI(거래세 0.05% + 농특세 0.15%)와 KOSDAQ(거래세 0.20%)의
 * 합계가 같아 시장 구분이 필요 없다 — 합계가 갈리는 개정이 오면 `fills` 에 시장 필드가 필요하다(별도 스펙).
 */
export const SELL_TAX_TABLE: readonly SellTaxRate[] = [
  {
    from: '2026-01-01',
    pct: 0.2,
    source:
      '증권거래세법 시행령 개정 — KOSPI 거래세 0.05% + 농어촌특별세 0.15% · KOSDAQ 거래세 0.20% · 2026-01-01 양도분부터. ' +
      '출처: 세정일보 https://www.taxtimes.co.kr/news/article.html?no=272624 · ' +
      'studygov https://studygov.kr/blog/0337-2026-stock-transaction-tax/ — ⚠️ 법령 원문 미대조(국가법령정보센터 확인 필요)',
  },
]

/**
 * 수수료율 판독 — `number` 이고 유한하며 `0 ≤ v ≤ 1`(%) 일 때만 그 값. 그 밖(문자열·NaN·범위 밖·부재)은 `null`.
 * ⛔ `Number()` 세탁 금지 — 문자열 `'0.014'` 는 손상값이다(설정 파일·DB 에 숫자가 아닌 것이 들어간 상태).
 */
export function readCommissionPct(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1 ? v : null
}

/** 체결 시각의 매도 세율 구간 — KST 날짜로 고른다(⛔ `filled_at.slice`). 구간 밖·파싱 실패는 `null`. */
export function sellTaxOn(filledAt: string): SellTaxRate | null {
  const d = kstDate(filledAt)
  if (d == null) return null
  let hit: SellTaxRate | null = null
  for (const r of SELL_TAX_TABLE) if (r.from <= d) hit = r
  return hit
}

/** 지금 적용 중인(표의 마지막) 세율 — 각주 렌더용. */
export function currentSellTax(): SellTaxRate {
  return SELL_TAX_TABLE[SELL_TAX_TABLE.length - 1]
}

/** 각주 요율 줄 — 숫자는 값에서 렌더한다(문장에 박지 않는다). */
export function rateLine(commissionPct: number): string {
  const t = currentSellTax()
  return `수수료 매수·매도 각 ${commissionPct}% (설정값) · 거래세·농특세 매도 ${t.pct}% (${t.from}~)`
}

/**
 * 매도 1건의 추정 순손익 = `pnl − ((평단×수량 + 체결가×수량) × C/100 + 체결가×수량 × T/100)`.
 * 매수 수수료는 그 수량이 팔릴 때 이 매도 행에 귀속한다. 원 미만 반올림·절사 없음(표시는 기존 포맷).
 *
 * 하나라도 모르면 `null` — 수수료율 · pnl · 체결가(>0) · 평단(>0) · 수량(>0) · 세율 구간.
 * ⛔ `|| 0`·`?? 0` 금지(모르는 값을 0 으로 접으면 비용이 사라진 숫자가 사실처럼 뜬다).
 */
export function netPnlOf(f: CostFill, commissionPct: number | null): number | null {
  if (commissionPct === null || !hasUsablePnl(f)) return null
  if (f.price == null || f.avg_buy_price == null) return null
  const price = Number(f.price)
  const avg = Number(f.avg_buy_price)
  const qty = Number(f.qty)
  if (!Number.isFinite(price) || price <= 0) return null
  if (!Number.isFinite(avg) || avg <= 0) return null
  if (!Number.isFinite(qty) || qty <= 0) return null
  const tax = sellTaxOn(f.filled_at)
  if (tax == null) return null
  const buyAmt = avg * qty
  const sellAmt = price * qty
  const cost = ((buyAmt + sellAmt) * commissionPct) / 100 + (sellAmt * tax.pct) / 100
  return Number(f.pnl) - cost
}

/**
 * 순손익 합 — `rows` 중 **유효 매도(pnl 있음)** 의 `netPnlOf` 합. 유효 행이 0건이거나 **하나라도 `null` 이면 `null`**
 * (부분 합 금지 — 일부만 더한 값은 총손익과 비교할 수 없는 거짓 합계다).
 */
export function sumNetPnl(rows: readonly CostFill[], commissionPct: number | null): number | null {
  let sum: number | null = null
  for (const f of rows) {
    if (!isValidSell(f) || !hasUsablePnl(f)) continue
    const n = netPnlOf(f, commissionPct)
    if (n === null) return null
    sum = (sum === null ? 0 : sum) + n
  }
  return sum
}

/**
 * 전략 성과 합계 줄 — `totalNetKrw`(부분 합 금지) · `totalNetPct = totalNetKrw / Σ(평단×수량) × 100`
 * (`computeMetrics::totalPnlPct` 와 같은 분모 · 분모 ≤ 0 이면 `null`).
 */
export function netTotals(
  rows: readonly CostFill[],
  commissionPct: number | null,
): { totalNetKrw: number | null; totalNetPct: number | null } {
  const totalNetKrw = sumNetPnl(rows, commissionPct)
  if (totalNetKrw === null) return { totalNetKrw: null, totalNetPct: null }
  let base = 0
  for (const f of rows) {
    if (!isValidSell(f) || !hasUsablePnl(f)) continue
    base += Number(f.avg_buy_price) * Number(f.qty)
  }
  return { totalNetKrw, totalNetPct: base > 0 ? (totalNetKrw / base) * 100 : null }
}
