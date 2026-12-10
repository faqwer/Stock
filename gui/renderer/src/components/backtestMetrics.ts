/**
 * 백테스트 상세 — 성과 지표 표시 헬퍼 (후보 EV · 2026-12-10).
 * 순수 함수 — `test-gate` `G-EV4` 가 값으로 잰다(⛔ React·DOM import 금지 · 타입 표기만 · 지울 수 있는 문법만).
 * 입력은 summary 에서 온 `unknown` 이다 — 옛 결과에는 `risk`·`byMonth` 가 없다(Q3: 숨기지 않고 `—` 로 보인다 · 던지지 않는다).
 */

export interface MonthRow { year: string; months: (number | null)[]; annual: number | null }

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** `{ 'YYYY-MM': ret }` → 연도별 12칸 + 연간(있는 달의 복리 · 한 달도 없으면 null). 형식 밖 키·비유한 값은 버린다. */
export function monthGrid(byMonth: unknown): MonthRow[] {
  if (!obj(byMonth)) return []
  const years = new Map<string, (number | null)[]>()
  for (const [k, v] of Object.entries(byMonth)) {
    const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(k)
    if (!m || !fin(v)) continue
    const row = years.get(m[1]) ?? Array.from({ length: 12 }, () => null)
    row[Number(m[2]) - 1] = v
    years.set(m[1], row)
  }
  return [...years.keys()].sort().map((year) => {
    const months = years.get(year) as (number | null)[]
    const have = months.filter(fin)
    return { year, months, annual: have.length ? have.reduce((a, r) => a * (1 + r), 1) - 1 : null }
  })
}

const iso = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

/** MDD 기간 문구 — `2024-01-30 → 2024-01-31 (1거래일) · 회복 2거래일` / `· 미회복`(날짜를 모르면 `고점 → 저점`). 저점이 없으면(옛 결과·MDD 0) null. */
export function mddSpanLabel(risk: unknown): string | null {
  if (!obj(risk) || !fin(risk.mddDays)) return null
  const rec = fin(risk.recoveryDays) ? `회복 ${risk.recoveryDays}거래일` : '미회복'
  const span = iso(risk.mddPeakDay) && iso(risk.mddTroughDay) ? `${risk.mddPeakDay} → ${risk.mddTroughDay}` : '고점 → 저점'
  return `${span} (${risk.mddDays}거래일) · ${rec}`
}
