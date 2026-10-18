import type { PositionRow } from '../types/daemon'

/**
 * 원격 실거래 보유 중 이 PC 가 모르는 종목 (후보 BT-2 R1 · 순수 함수 · 표시 전용).
 *
 * - 원격 행을 못 읽었으면 `null`(판정 불가) — 빈 배열로 접지 않는다.
 * - 로컬 목록이 `null`(파일 부재·판독 실패)이면 로컬 티커 집합은 공집합이다(이 PC 는 모른다).
 * - 결과는 티커 오름차순·중복 제거.
 */
export function unknownRemotePositions(
  remoteRows: PositionRow[] | null,
  localPositions: { ticker: string }[] | null,
): PositionRow[] | null {
  if (remoteRows === null) return null
  const known = new Set<string>((localPositions ?? []).map((p) => p.ticker))
  const seen = new Set<string>()
  const out: PositionRow[] = []
  for (const r of remoteRows) {
    if (r.dry_run !== false) continue
    if (typeof r.ticker !== 'string' || r.ticker === '') continue
    if (known.has(r.ticker) || seen.has(r.ticker)) continue
    seen.add(r.ticker)
    out.push(r)
  }
  return out.sort((a, b) => (a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0))
}
