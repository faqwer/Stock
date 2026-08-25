/**
 * useBoard — 통합 보드 데이터 (§5).
 *
 * `positions`·`watchlist`·오늘 `orders` 를 **60초**로 읽는다. 웹과 같은 주기다 —
 * 데몬이 보유 10초·관심 60초로 갱신하므로 그보다 짧게 물어도 같은 값을 받는다.
 *
 * ★ **`postgres_changes` 를 쓰지 않는다.** 여기는 main 의 REST 조회라 애초에 구독이
 *   아니지만, `positions`·`watchlist` 가 Realtime 금지 대상이라는 사실은 그대로다 —
 *   DELETE 가 RLS 를 우회하는데 데몬은 이 두 테이블의 행을 **실제로 지운다**(청산·탈락).
 *
 * 실패해도 마지막 성공 값을 유지한다 — 네트워크가 잠깐 끊겼다고 보유 목록이 비면
 * 사용자는 청산된 것으로 읽는다.
 */

import { useCallback, useEffect, useState } from 'react'
import type { OrderRow, PositionRow, WatchlistRow } from '../types/daemon'

const INTERVAL_MS = 60_000

export interface BoardState<T> {
  rows: T[] | null
  loading: boolean
  error: string | null
}

export interface BoardData {
  positions: BoardState<PositionRow>
  watchlist: BoardState<WatchlistRow>
  todayOrders: BoardState<OrderRow>
}

const initial = <T,>(): BoardState<T> => ({ rows: null, loading: true, error: null })

/**
 * 한 테이블을 읽어 상태에 넣는다.
 *
 * 제네릭 함수로 뽑은 이유: 세 API 를 배열로 묶으면 setState 시그니처가 교차 타입으로
 * 합쳐져 어느 행 타입도 받지 못한다.
 */
async function readInto<T>(
  api: { read(dryRun: boolean): Promise<{ rows: T[] | null; error: string | null }> } | undefined,
  dryRun: boolean,
  set: React.Dispatch<React.SetStateAction<BoardState<T>>>,
): Promise<void> {
  if (!api) {
    set({ rows: null, loading: false, error: null })
    return
  }
  try {
    const res = await api.read(dryRun)
    if (res.error) {
      set((prev) => ({ ...prev, loading: false, error: res.error }))
      return
    }
    set({ rows: res.rows ?? [], loading: false, error: null })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    set((prev) => ({ ...prev, loading: false, error: msg }))
  }
}

export function useBoard(dryRun: boolean): BoardData {
  const [positions, setPositions] = useState<BoardState<PositionRow>>(initial)
  const [watchlist, setWatchlist] = useState<BoardState<WatchlistRow>>(initial)
  const [todayOrders, setTodayOrders] = useState<BoardState<OrderRow>>(initial)

  const read = useCallback(async () => {
    // 셋을 나란히 부른다 — 순차로 돌리면 세 번의 왕복이 직렬로 쌓인다.
    await Promise.all([
      readInto(window.positionsBoard, dryRun, setPositions),
      readInto(window.watchlistBoard, dryRun, setWatchlist),
      readInto(window.ordersBoard, dryRun, setTodayOrders),
    ])
  }, [dryRun])

  useEffect(() => {
    void read()
    const id = window.setInterval(() => void read(), INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [read])

  return { positions, watchlist, todayOrders }
}
