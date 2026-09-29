/**
 * 표시 포맷 (GUI 판 · 웹 `frontend/src/lib/format.ts` 에서 필요한 것만 옮겼다).
 *
 * **없는 값과 0을 구분한다.** `null` 은 `—` 로, 0 은 `0` 으로 보인다 — 손익 0원과 미조회는
 * 완전히 다른 상태이고, 이걸 뭉개면 화면이 거짓말을 한다.
 *
 * GUI 트리는 컴포넌트마다 로컬 포맷 함수를 두는 관행이었지만, 여기 함수들은 카드 둘 이상이
 * 함께 쓰고 **규약(부호 글리프·null 표기)이 어긋나면 한 화면에서 마이너스 모양이 갈린다**.
 */

const KRW = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 })
const NUM = new Intl.NumberFormat('ko-KR')

export const DASH = '—'

/** 원화. 소수점은 버린다(주가·평가액 모두 원 단위로 본다). */
export function krw(v: number | null | undefined): string {
  return v == null ? DASH : `${KRW.format(v)}원`
}

/** 부호를 붙인 원화 — 손익용. 0 은 부호 없이. 음수는 U+2212(−). */
export function krwSigned(v: number | null | undefined): string {
  if (v == null) return DASH
  const sign = v > 0 ? '+' : v < 0 ? '−' : ''
  return `${sign}${KRW.format(Math.abs(v))}원`
}

export function num(v: number | null | undefined): string {
  return v == null ? DASH : NUM.format(v)
}

export function pct(v: number | null | undefined, digits = 1): string {
  return v == null ? DASH : `${v.toFixed(digits)}%`
}

/**
 * 수익률 표기 — **손익 자리의 규약**. 음수는 U+2212(−)이고 `pct()` 의 ASCII 하이픈과
 * 섞지 않는다. 값이 없으면 0% 가 아니라 `—` 다.
 */
export function signedReturnPct(v: number | null | undefined): string {
  if (v == null) return DASH
  const sign = v > 0 ? '+' : v < 0 ? '−' : ''
  return `${sign}${Math.abs(v).toFixed(2)}%`
}

/**
 * 원+% 병기 헬퍼 — 두 줄로 나눠 반환한다(좁은 창에서 한 줄이 잘린다).
 * - `line1`: 원화 부호 포함 — `+1,234,000원`
 * - `line2`: 퍼센트 부호 포함 — `+3.45%`
 *
 * null 입력 → `{ line1: DASH, line2: DASH }` (0원·0% 와 구분).
 *
 * **음수는 U+2212(−)** — `krwSigned` 와 같은 글리프다. `pct()` 는 `toFixed` 라 ASCII '-' 를
 * 내므로 **손익이 나오는 자리에는 이 함수만 쓴다**(한 카드에 섞으면 마이너스 모양이 갈린다).
 */
export function formatPnlPair(
  krwVal: number | null,
  pctVal: number | null,
): { line1: string; line2: string } {
  if (krwVal == null && pctVal == null) return { line1: DASH, line2: DASH }
  const line1 = krwSigned(krwVal)
  if (pctVal == null) return { line1, line2: DASH }
  const sign = pctVal > 0 ? '+' : pctVal < 0 ? '−' : ''
  return { line1, line2: `${sign}${Math.abs(pctVal).toFixed(2)}%` }
}

/**
 * 전략 키 → 표시 이름 (후보 `BI` 규칙 E-1).
 *
 * `strategies` 는 이미 로드된 `useOperatingRules` 결과를 그대로 넘긴다 — 이 함수는
 * 새 조회를 하지 않는다. `key` 가 없으면 표시하지 않고(`null`), 이름을 못 찾으면(원격
 * `strategies` 가 아직 push 게이트로 늦거나 사용자 정의 키인 날) **키 원문**으로 접는다 —
 * "알 수 없음"·빈칸으로 접으면 정상적으로 늦는 날을 결함으로 오독한다.
 */
export interface StrategyNameLookup {
  strategy_key: string
  display_name: string
}

export function strategyDisplayName(
  key: string | null | undefined,
  strategies: StrategyNameLookup[] | null | undefined,
): string | null {
  if (key == null || key === '') return null
  const found = strategies?.find((s) => s.strategy_key === key)
  const name = found?.display_name
  return name != null && name !== '' ? name : key
}

/** timestamptz → 로컬 시각 `08-12 15:40:12`. */
export function timeLabel(iso: string | null | undefined): string {
  if (!iso) return DASH
  const t = new Date(iso)
  if (Number.isNaN(t.getTime())) return DASH
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}:${p(t.getSeconds())}`
}

/**
 * KST 기준 오늘 (`YYYY-MM-DD`).
 *
 * **`trade_date` 가 오늘인지 판정하는 데 쓴다.** 일일 리스크는 "가장 최근 1건" 을 읽으므로,
 * 오늘 것인지 확인하지 않으면 어제 값을 오늘 상태로 주장하게 된다.
 */
export function kstToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date())
}

/** `2026-08-12` 같은 date 컬럼은 그대로 쓴다 — 타임존 변환을 끼우면 하루가 밀린다. */
export function tradeDate(v: string | null | undefined): string {
  return v == null || v === '' ? DASH : v
}
