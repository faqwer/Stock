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

import { useCallback, useEffect, useRef, useState } from 'react'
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
  /** 이 요청이 아직 최신인가. 늦게 온 옛 응답을 버리는 유일한 근거다. */
  isCurrent: () => boolean,
): Promise<void> {
  if (!api) {
    if (isCurrent()) set({ rows: null, loading: false, error: null })
    return
  }
  try {
    const res = await api.read(dryRun)
    if (!isCurrent()) return
    if (res.error) {
      set((prev) => ({ ...prev, loading: false, error: res.error }))
      return
    }
    set({ rows: res.rows ?? [], loading: false, error: null })
  } catch (e) {
    if (!isCurrent()) return
    const msg = e instanceof Error ? e.message : String(e)
    set((prev) => ({ ...prev, loading: false, error: msg }))
  }
}

export function useBoard(dryRun: boolean): BoardData {
  const [positions, setPositions] = useState<BoardState<PositionRow>>(initial)
  const [watchlist, setWatchlist] = useState<BoardState<WatchlistRow>>(initial)
  const [todayOrders, setTodayOrders] = useState<BoardState<OrderRow>>(initial)

  // ★ **실행 순번.** `dryRun` 은 마운트 직후 `false`(데몬 상태 미도착)로 시작해 데몬의
  //   실제 모드로 뒤집히므로, **두 파티션 요청이 실제로 겹친다.** 순번이 없으면 늦게 온
  //   옛 파티션 응답이 새 값을 덮고 다음 폴링(60초)까지 남는다 — 드라이런 더미가 실거래
  //   화면에 앉아 있는 그 상황이다. 웹 `usePolled` 는 파티션 키로 같은 것을 막는다.
  const seq = useRef(0)
  // ★ **렌더 시점 파티션 가드**(웹 `usePolled` 와 같은 규약 · AT-5 리뷰 차단). 아래 effect 의 초기화는 렌더 **뒤**에 돌아,
  //   `dryRun` 이 바뀐 바로 그 렌더에는 옛 파티션 행이 그대로 나간다 — 새로 마운트된 화면이 그 행으로
  //   변화 짚기 기준선을 잡으면 새 파티션 행이 전부 '새것' 이 된다. 읽은 파티션이 다르면 렌더에서 null 로 가린다.
  const [loadedFor, setLoadedFor] = useState(dryRun)

  const read = useCallback(async () => {
    const mine = ++seq.current
    const isCurrent = () => mine === seq.current
    // 셋을 나란히 부른다 — 순차로 돌리면 세 번의 왕복이 직렬로 쌓인다.
    await Promise.all([
      readInto(window.positionsBoard, dryRun, setPositions, isCurrent),
      readInto(window.watchlistBoard, dryRun, setWatchlist, isCurrent),
      readInto(window.ordersBoard, dryRun, setTodayOrders, isCurrent),
    ])
  }, [dryRun])

  useEffect(() => {
    // 파티션이 바뀌면 **이전 값을 즉시 버린다.** 드라이런 배너 아래에 실거래 보유가
    // 남아 있는 순간이 있으면 안 된다(웹 §3.3 과 같은 규약).
    seq.current += 1
    setPositions(initial)
    setWatchlist(initial)
    setTodayOrders(initial)
    setLoadedFor(dryRun)

    void read()
    const id = window.setInterval(() => void read(), INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [read, dryRun])

  if (loadedFor !== dryRun) return { positions: initial(), watchlist: initial(), todayOrders: initial() }
  return { positions, watchlist, todayOrders }
}
