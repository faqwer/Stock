/**
 * usePnlCalendar — `pnl-calendar:read` 폴링 (후보 CI §4.2).
 *
 * **300초**(웹·`useFills` 와 같다). 이 훅은 **탭 컴포넌트 안에서만** 부른다 — TabShell 이 활성 탭만
 * 렌더하므로 탭을 볼 때만 조회한다. 연도가 바뀌면 즉시 1회 · 월 이동은 조회 없음.
 *
 * 조회·`dry_run=false` 고정은 main 의 `pnlCalendar.ts` 가 소유한다. 여기서는 폴링·에러 정책만 맡는다:
 * `fills` 실패는 **같은 연도의 마지막 성공 값을 유지**하고 오류를 함께 보인다(다른 연도로 넘어가면 버린다 —
 * 연도 선택은 파티션이다). 실패를 빈 배열로 접지 않는다.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { CalFillRow, PnlCalendarResult } from '../types/daemon'

export const CAL_POLL_MS = 300_000

/** 성공한 결과 — `fills` 는 항상 배열이다(실패는 이 타입으로 오지 않는다). */
export type PnlCalendarOk = PnlCalendarResult & { fills: CalFillRow[] }

export interface PnlCalendarState {
  /** 마지막 성공 결과(같은 연도). */
  data: PnlCalendarOk | null
  error: string | null
  loading: boolean
}

export function usePnlCalendar(year: number): PnlCalendarState {
  const [state, setState] = useState<PnlCalendarState>({ data: null, error: null, loading: true })
  // 늦게 도착한 다른 연도의 응답이 현재 연도 상태를 덮지 않게 한다(연도 전환 중 요청 겹침).
  const yearRef = useRef(year)
  yearRef.current = year

  const read = useCallback(async () => {
    const api = window.pnlCalendar
    if (!api) {
      setState({ data: null, error: '손익 달력 API 를 사용할 수 없습니다.', loading: false })
      return
    }
    try {
      const res = await api.read(year)
      if (yearRef.current !== year) return
      setState((prev) => {
        if (res.error || res.fills == null) {
          const keep = prev.data?.year === year ? prev.data : null
          return { data: keep, error: res.error ?? '조회 결과가 비어 있습니다.', loading: false }
        }
        return { data: { ...res, fills: res.fills }, error: null, loading: false }
      })
    } catch (e) {
      if (yearRef.current !== year) return
      setState((prev) => ({
        data: prev.data?.year === year ? prev.data : null,
        error: e instanceof Error ? e.message : String(e),
        loading: false,
      }))
    }
  }, [year])

  useEffect(() => {
    // 연도가 바뀌면 이전 연도 값을 즉시 버린다 — 다른 해의 금액을 이 해 칸에 그리지 않는다.
    setState((prev) => (prev.data?.year === year ? prev : { data: null, error: null, loading: true }))
    void read()
    const id = window.setInterval(() => void read(), CAL_POLL_MS)
    return () => window.clearInterval(id)
  }, [read, year])

  return state
}
