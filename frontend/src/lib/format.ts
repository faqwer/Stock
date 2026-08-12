/**
 * 표시 포맷.
 *
 * **없는 값과 0을 구분한다.** `null`은 `—`로, 0은 `0`으로 보인다 — 손익 0원과 미조회는
 * 완전히 다른 상태이고, 이걸 뭉개면 화면이 거짓말을 한다.
 */

const KRW = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 })
const NUM = new Intl.NumberFormat('ko-KR')

export const DASH = '—'

/** 원화. 소수점은 버린다(주가·평가액 모두 원 단위로 본다). */
export function krw(v: number | null | undefined): string {
  return v == null ? DASH : `${KRW.format(v)}원`
}

/** 부호를 붙인 원화 — 손익용. 0은 부호 없이. */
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
 * KST 기준 오늘 (`YYYY-MM-DD`).
 *
 * **`trade_date`가 오늘인지 판정하는 데 쓴다.** 국면·일일리스크는 "가장 최근 1건"을 읽으므로,
 * 오늘 것인지 확인하지 않으면 어제 값을 오늘 상태로 주장하게 된다 — 엔진도 같은 판정을 한다
 * (`daemon.mjs:993`: 국면이 오늘 것이 아니면 그 파라미터를 아예 쓰지 않는다).
 *
 * `en-CA`는 `YYYY-MM-DD`를 낸다. 브라우저 로컬 타임존과 무관하게 KST로 고정한다.
 */
export function kstToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date())
}

/** `2026-08-12` 같은 date 컬럼은 그대로 쓴다 — 타임존 변환을 끼우면 하루가 밀린다. */
export function tradeDate(v: string | null | undefined): string {
  return v == null || v === '' ? DASH : v
}

/** timestamptz → 로컬 시각 `08-12 15:40:12`. */
export function timeLabel(iso: string | null | undefined): string {
  if (!iso) return DASH
  const t = new Date(iso)
  if (Number.isNaN(t.getTime())) return DASH
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}:${p(t.getSeconds())}`
}
