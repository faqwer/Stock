import type { PositionRow } from '../types/daemon'

/**
 * 경고 대상 원격 행. `staleLocalEntryDate` 는 **같은 티커를 이 PC 가 다른 진입일 문서로 갖고 있을 때만** 그 진입일
 * (여럿이면 ', ' 로 잇는다)이고, 티커 자체를 모르면 `null` 이다(후보 DB).
 */
export type UnknownRemoteRow = PositionRow & {
  staleLocalEntryDate: string | null
  /**
   * 로컬 진입일이 **전부** 원격보다 이른가(`YYYY-MM-DD` 문자열 비교). `true` 일 때만 로컬 쪽을 옛 문서라 부를 수 있다 —
   * 원격 행은 마지막에 push 한 PC 의 것이라 원격이 옛 문서일 수도 있다(리뷰 차단 2026-10-28). 티커를 모르면 `false`.
   */
  localOlder: boolean
}

/**
 * 원격 실거래 보유 중 이 PC 가 모르는 보유 (후보 BT-2 R1 · DB · 순수 함수 · 표시 전용).
 *
 * - 원격 행을 못 읽었으면 `null`(판정 불가) — 빈 배열로 접지 않는다.
 * - 로컬 목록이 `null`(파일 부재·판독 실패)이면 로컬 집합은 공집합이다(이 PC 는 모른다).
 * - 동일성은 `sync-state` 와 같은 `티커|진입일`(`engine/sync/decide.mjs::idOf`)이다 — 티커만 보면 이미 정리된 옛 보유
 *   문서가 같은 티커의 새 보유를 가린다(2026-10-28 실관측 · 그 상태의 동기화는 R3-7 로 멈춘다).
 *   진입일을 어느 한쪽이라도 모르면 티커로만 잰다 — 모르는 것을 "다르다" 로 접어 거짓 경고를 내지 않는다.
 * - 결과는 티커 오름차순·티커 중복 제거.
 */
export function unknownRemotePositions(
  remoteRows: PositionRow[] | null,
  localPositions: { ticker: string; entryDate?: string | null }[] | null,
): UnknownRemoteRow[] | null {
  if (remoteRows === null) return null
  const local = new Map<string, Set<string | null>>()
  for (const p of localPositions ?? []) {
    const dates = local.get(p.ticker) ?? new Set<string | null>()
    dates.add(typeof p.entryDate === 'string' && p.entryDate !== '' ? p.entryDate : null)
    local.set(p.ticker, dates)
  }
  const seen = new Set<string>()
  const out: UnknownRemoteRow[] = []
  for (const r of remoteRows) {
    if (r.dry_run !== false) continue
    if (typeof r.ticker !== 'string' || r.ticker === '') continue
    if (seen.has(r.ticker)) continue
    const dates = local.get(r.ticker)
    let staleLocalEntryDate: string | null = null
    let localOlder = false
    if (dates) {
      const remoteDate = typeof r.entry_date === 'string' && r.entry_date !== '' ? r.entry_date : null
      if (remoteDate === null || dates.has(null) || dates.has(remoteDate)) continue
      const sorted = [...dates].filter((d): d is string => d !== null).sort()
      staleLocalEntryDate = sorted.join(', ')
      localOlder = sorted.every((d) => d < remoteDate)
    }
    seen.add(r.ticker)
    out.push({ ...r, staleLocalEntryDate, localOlder })
  }
  return out.sort((a, b) => (a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0))
}
