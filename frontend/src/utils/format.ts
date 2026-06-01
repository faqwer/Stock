/** 가격을 "만원" 단위로 표기 (예: 123000 → "12.3만원") */
export function formatPrice(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—'
  return (n / 10000).toLocaleString('ko-KR', { maximumFractionDigits: 1 }) + '만원'
}

/** 원 단위 정수 표기 (예: 123000 → "123,000원") */
export function formatWon(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—'
  return Math.round(n).toLocaleString('ko-KR') + '원'
}

/** unix seconds → "M월 D일 HH:MM" (KST 가정, 브라우저 로캘 사용) */
export function formatMarketTime(unixSeconds: number | null | undefined): string {
  if (!unixSeconds) return ''
  const d = new Date(unixSeconds * 1000)
  const mm = d.getMonth() + 1
  const dd = d.getDate()
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}월 ${dd}일 ${hh}:${mi}`
}
