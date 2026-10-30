/**
 * 섹터 히트맵 순수 함수 (후보 DH · 스펙 §5 G6~G8). 표시 전용 — 매매 판정 축은 이 값을 읽지 않는다.
 *
 * 색은 여기서 **강도(t)와 톤**만 계산하고 실제 색은 `SectorHeatmap.module.css` 가 토큰
 * (`--color-up`·`--color-down`)으로 칠한다 — 한국 관례 빨강=상승 · 파랑=하락, 초록 없음.
 */

import type { SectorMapBandRow, SectorMapStock } from '../../types/daemon'
import { squarify, type Rect } from './treemap'

/** 색 척도 — ±3% 에서 포화(그 이상은 같은 색). */
export const HEATMAP_SCALE_PCT = 3

export type HeatTone = 'up' | 'down' | 'flat' | 'none'

/** `none` = 종가 미검증(null) · `flat` = 0%. t ∈ [0,1] 은 up/down 에서만 의미가 있다. */
export function heatOf(changePct: number | null): { tone: HeatTone; t: number } {
  if (changePct == null || !Number.isFinite(changePct)) return { tone: 'none', t: 0 }
  if (changePct === 0) return { tone: 'flat', t: 0 }
  return {
    tone: changePct > 0 ? 'up' : 'down',
    t: Math.min(Math.abs(changePct), HEATMAP_SCALE_PCT) / HEATMAP_SCALE_PCT,
  }
}

/**
 * 시총가중 등락률 = Σ(시총·등락률) ÷ Σ시총. `changePct` null(미검증) 종목은 **분자·분모 모두** 제외한다.
 * 남는 종목이 없으면(빈 배열·전부 null) `null`.
 */
export function weightedChangePct(
  stocks: ReadonlyArray<Pick<SectorMapStock, 'marketCapKRW' | 'changePct'>>,
): number | null {
  let num = 0
  let den = 0
  for (const s of stocks) {
    if (s.changePct == null || !Number.isFinite(s.changePct)) continue
    if (!Number.isFinite(s.marketCapKRW) || !(s.marketCapKRW > 0)) continue
    num += s.marketCapKRW * s.changePct
    den += s.marketCapKRW
  }
  return den > 0 ? num / den : null
}

/** `+1.23%` / `-0.42%` / `0.00%` / `—`(모름). */
export function pctText(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—'
  const r = Math.round(v * 100) / 100
  return `${r > 0 ? '+' : ''}${r.toFixed(2)}%`
}

/** 원 → `N조 M억원` / `M억원` / `1억원 미만`. */
export function capText(krw: number | null): string {
  if (krw == null || !Number.isFinite(krw) || krw < 0) return '—'
  const eok = Math.floor(krw / 1e8)
  if (eok < 1) return '1억원 미만'
  const jo = Math.floor(eok / 10_000)
  const rest = eok % 10_000
  if (jo < 1) return `${rest.toLocaleString('ko-KR')}억원`
  return rest > 0 ? `${jo.toLocaleString('ko-KR')}조 ${rest.toLocaleString('ko-KR')}억원` : `${jo.toLocaleString('ko-KR')}조원`
}

const CLOSE_REASON_KO: Record<string, string> = {
  NO_TODAY_BAR: '오늘 봉 없음',
  COLLECTED_EARLY: '장 마감 전 수집',
  COLLECTED_LATE: '16:00 이후 수집',
}
export function closeReasonText(code: string | null): string {
  return (code != null && CLOSE_REASON_KO[code]) || '사유 불명'
}

/** 업종 띠 정렬 — 등락률 내림차순 · null 은 끝 · 동률은 코드 오름차순. */
export function sortBand(rows: ReadonlyArray<SectorMapBandRow>): SectorMapBandRow[] {
  const v = (r: SectorMapBandRow) => (r.changePct != null && Number.isFinite(r.changePct) ? r.changePct : null)
  return [...rows].sort((a, b) => {
    const x = v(a)
    const y = v(b)
    if (x == null && y == null) return a.code < b.code ? -1 : a.code > b.code ? 1 : 0
    if (x == null) return 1
    if (y == null) return -1
    return y - x || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)
  })
}

// ── 레이아웃 ─────────────────────────────────────────────

export interface StockCell extends Rect {
  kind: 'stock'
  stock: SectorMapStock
}

export interface GroupBox extends Rect {
  kind: 'group'
  /** 묶음 키(K200 코드 · KRX 코드 · 미분류는 `NONE`). */
  key: string
  label: string
  pct: number | null
  /** 머리 띠 높이(px). 0 이면 머리 띠 없음(상자가 너무 작다). */
  headH: number
  /** 좌표는 이 상자의 **안쪽 영역(머리 띠 아래)** 기준 상대값이다. */
  cells: StockCell[]
}

export const NONE_KEY = 'NONE'

/** 가중치 내림차순 · 동률은 티커 오름차순 — squarify 도 같은 순서로 정렬하지만 호출부가 결정론을 직접 본다. */
function byCap(a: SectorMapStock, b: SectorMapStock): number {
  return b.marketCapKRW - a.marketCapKRW || (a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0)
}

/**
 * 종목을 `keyOf` 로 묶어 한 단계 배치한다. 각 묶음은 머리 띠(headPx)를 떼고 안쪽에 종목 칸을 바로 배치한다.
 * 크기가 없는 종목(시총 비양수)은 squarify 가 제외한다 — 균등 크기로 메우지 않는다.
 */
export function layoutGroups(
  stocks: ReadonlyArray<SectorMapStock>,
  keyOf: (s: SectorMapStock) => string,
  nameOf: (key: string) => string,
  rect: Rect,
  headPx: number,
  pad = 2,
  /** 카드 사이 간격 px — 각 사각형을 gap/2 만큼 안쪽으로 줄인다(면적 왜곡은 gap 크기만큼만). 0 이면 붙는다. */
  gap = 0,
): GroupBox[] {
  const buckets = new Map<string, SectorMapStock[]>()
  for (const s of stocks) {
    if (!(s.marketCapKRW > 0)) continue
    const k = keyOf(s)
    const arr = buckets.get(k)
    if (arr) arr.push(s)
    else buckets.set(k, [s])
  }
  const items = [...buckets.entries()].map(([key, list]) => ({
    id: key,
    weight: list.reduce((a, s) => a + s.marketCapKRW, 0),
    data: list.sort(byCap),
  }))
  return squarify(items, rect).map((q) => {
    const g2 = Math.min(gap / 2, q.w / 4, q.h / 4)
    const p = { ...q, x: q.x + g2, y: q.y + g2, w: q.w - g2 * 2, h: q.h - g2 * 2 }
    const list = p.item.data as SectorMapStock[]
    const showHead = p.h >= headPx + 16 && p.w >= 48
    const headH = showHead ? headPx : 0
    const inner: Rect = {
      x: pad,
      y: pad,
      w: Math.max(0, p.w - pad * 2),
      h: Math.max(0, p.h - headH - pad * 2),
    }
    const cells = squarify(
      list.map((s) => ({ id: s.ticker, weight: s.marketCapKRW, data: s })),
      inner,
    ).map((c): StockCell => ({ kind: 'stock', x: c.x, y: c.y, w: c.w, h: c.h, stock: c.item.data as SectorMapStock }))
    return {
      kind: 'group',
      key: p.item.id,
      label: nameOf(p.item.id),
      pct: weightedChangePct(list),
      headH,
      x: p.x,
      y: p.y,
      w: p.w,
      h: p.h,
      cells,
    }
  })
}
