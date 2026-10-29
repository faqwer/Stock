/**
 * 차트 매매 마커 — 체결(매수·매도)과 포착 시각을 **보이는 봉**에 붙인다(순수 함수).
 *
 * **GUI 사본.** 원본: `frontend/src/lib/tradeMarkers.ts`. import 경로만 GUI 트리에 맞게 바꿨다 —
 * `scripts/test-candle-geometry.mjs` 가 두 사본을 같은 케이스로 태운다.
 *
 * **봉 매칭은 날짜 규약에 기대지 않는다.** 주봉·월봉의 `date` 가 주·월의 첫 거래일인지
 * 마지막 거래일인지 가정하면 규약이 바뀌는 날 마커가 한 봉씩 밀린다. 그래서 체결일과 봉
 * 날짜를 **같은 키**로 접는다 — D 는 날짜, W 는 그 주의 월요일, M 은 연월.
 *
 * **봉이 없으면 마커도 없다.** 오늘 체결은 장후 캔들 수집(15:35~) 전까지 오늘 일봉이 없다 —
 * 가까운 봉에 붙이지 않는다(다른 날의 매매로 읽힌다).
 *
 * **체결 시각은 KST 로 접는다.** `filled_at` 은 timestamptz(UTC ISO)라 그대로 자르면
 * 09:00 KST 이전 체결이 전날 봉에 붙는다.
 *
 * ponytail: 입력은 화면이 이미 읽은 최근 체결(`FILL_LIMIT` 1000건)이다 — 상한에 닿으면 가장 오래된
 * 체결이 든 봉의 합계가 일부만 센 값이 된다. 지금 이력 규모에선 닿지 않아 경계 봉 처리를 두지 않았다.
 */

import type { Candle } from '../types/candles'

/** 마커가 읽는 체결 필드 — 웹 `FillWithOrder` · GUI `FillRow` 의 공통 부분 */
export interface MarkerFill {
  ticker: string
  side: string
  qty: number
  /** null = 체결가 불명. 수량은 세고 평균가에서는 뺀다. */
  price: number | null
  filled_at: string
}

/** 한 봉·한 방향의 체결 합계 */
export interface SideAgg {
  qty: number
  /** 체결가를 아는 행의 수량가중 평균. 하나도 모르면 null. */
  avgPrice: number | null
  count: number
}

export interface BarMarker {
  /** `shown` 인덱스 */
  index: number
  buy: SideAgg | null
  sell: SideAgg | null
  captured: boolean
}

/** KST 시차(UTC+9) — 개장 시각이 아니다(G-AH10 이 렌더러의 개장 시각 리터럴을 잰다 — 분 단위 곱으로 쓰지 않는다). */
const KST_MS = 9 * 3_600_000

/** ISO 시각 → KST 'YYYYMMDD'. 파싱 실패는 null. */
export function kstDate(iso: string | null | undefined): string | null {
  if (!iso) return null
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return null
  const d = new Date(t + KST_MS)
  return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
}

/** 'YYYYMMDD' → 봉 주기 키. 형식이 아니면 null. */
export function barKey(date: string, period: 'D' | 'W' | 'M'): string | null {
  if (!/^\d{8}$/.test(date)) return null
  if (period === 'D') return date
  if (period === 'M') return date.slice(0, 6)
  const t = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8)))
  const d = new Date(t)
  const monday = new Date(t - ((d.getUTCDay() + 6) % 7) * 86400000)
  return ymd(monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate())
}

function ymd(y: number, m: number, d: number): string {
  return `${y}${String(m).padStart(2, '0')}${String(d).padStart(2, '0')}`
}

/** 합산 중간값 — 평균가는 끝에서 한 번 낸다 */
interface Acc {
  qty: number
  count: number
  pricedQty: number
  notional: number
}

function addTo(a: Acc | undefined, f: MarkerFill): Acc {
  const next = a ?? { qty: 0, count: 0, pricedQty: 0, notional: 0 }
  next.qty += f.qty
  next.count += 1
  if (f.price != null && f.price > 0) {
    next.pricedQty += f.qty
    next.notional += f.price * f.qty
  }
  return next
}

function finish(a: Acc | undefined): SideAgg | null {
  if (!a) return null
  return { qty: a.qty, count: a.count, avgPrice: a.pricedQty > 0 ? a.notional / a.pricedQty : null }
}

/**
 * 보이는 봉마다 마커를 만든다.
 *
 * @param shown  화면에 그린 봉(`candleGeometry().shown`) — 인덱스가 곧 좌표다
 * @param fills  체결 행(다른 종목이 섞여 있어도 된다 — 여기서 거른다)
 * @param ticker 이 차트의 종목
 * @param capturedAt 포착 시각(ISO). 보유 차트는 null.
 */
export function tradeMarkers(
  shown: Candle[],
  period: 'D' | 'W' | 'M',
  fills: MarkerFill[] | null | undefined,
  ticker: string,
  capturedAt?: string | null,
): BarMarker[] {
  const byKey = new Map<string, number>()
  shown.forEach((c, i) => {
    const k = barKey(c.date, period)
    if (k != null) byKey.set(k, i) // 같은 키가 둘이면 뒤쪽(최신) 봉
  })

  const out = new Map<number, { buy?: Acc; sell?: Acc; captured: boolean }>()
  const at = (i: number) => {
    let m = out.get(i)
    if (!m) {
      m = { captured: false }
      out.set(i, m)
    }
    return m
  }
  const indexOf = (iso: string | null | undefined): number | undefined => {
    const d = kstDate(iso)
    const k = d != null ? barKey(d, period) : null
    return k != null ? byKey.get(k) : undefined
  }

  for (const f of fills ?? []) {
    if (f.ticker !== ticker || !(f.qty > 0)) continue
    if (f.side !== 'buy' && f.side !== 'sell') continue
    const i = indexOf(f.filled_at)
    if (i === undefined) continue
    const m = at(i)
    if (f.side === 'buy') m.buy = addTo(m.buy, f)
    else m.sell = addTo(m.sell, f)
  }

  const ci = indexOf(capturedAt)
  if (ci !== undefined) at(ci).captured = true

  return [...out.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, m]) => ({ index, buy: finish(m.buy), sell: finish(m.sell), captured: m.captured }))
}
