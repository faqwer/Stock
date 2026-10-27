import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Candle } from '../lib/types'
import { CANDLE_LIMIT } from '../lib/candleGeometry'

export interface CandlesState {
  /** `data` 가 어느 종목·주기의 봉인가 — 주기 전환 중에는 버튼 상태와 다르다(아래 setState 주석). */
  ticker: string | null
  period: 'D' | 'W' | 'M' | null
  data: Candle[] | null
  loading: boolean
  error: string | null
}

/**
 * 캔들 조회 훅 — ticker·period가 바뀔 때만 fetch(§7.4 계약).
 *
 * **★ 조회 계약 (§7.4 ★):** Supabase 는 upsert 라 옛 행이 누적된다.
 * `order=date.desc&limit=N` 으로 최신 구간만 읽고 로컬에서 뒤집는다.
 * 전부 읽으면 액면분할 전 스케일이 섞여 §2 불변식 4가 화면에서 깨진다.
 *
 * **`dry_run` 필터를 넣지 않는다.** 캔들 테이블에 `dry_run` 컬럼이 없다(§2 불변식 6).
 *
 * **폴링하지 않는다.** 캔들은 하루 1회 갱신이라 Realtime·폴링 모두 부적절하다.
 * ticker·period가 바뀔 때만(useEffect 의존성) 새로 받는다.
 */
export function useCandles(
  client: SupabaseClient,
  ticker: string | null,
  period: 'D' | 'W' | 'M',
): CandlesState {
  const [state, setState] = useState<CandlesState>({ ticker: null, period: null, data: null, loading: false, error: null })

  useEffect(() => {
    if (!ticker) {
      setState({ ticker: null, period: null, data: null, loading: false, error: null })
      return
    }

    let cancelled = false
    // 같은 종목의 D/W/M 전환은 새 봉이 올 때까지 이전 봉을 둔다 — 비우면 차트가 "불러오는 중…" 한 줄로
    // 접혔다가 다시 펴진다(2026-10-27 사용자 관측). 종목이 바뀌면 비운다(다른 종목 차트를 잠깐도 보이지 않게).
    setState((s) =>
      s.ticker === ticker
        ? { ...s, loading: true, error: null }
        : { ticker, period: null, data: null, loading: true, error: null },
    )

    const limit = CANDLE_LIMIT[period]

    // async IIFE — Supabase 쿼리 빌더는 PromiseLike 라 .catch() 가 없다.
    // try/catch 로 감싸 네트워크 단절 등 reject 시 unhandled rejection 방지.
    void (async () => {
      try {
        const { data, error } = await client
          .from('candles')
          .select('date,open,high,low,close,volume')
          .eq('ticker', ticker)
          .eq('period', period)
          .order('date', { ascending: false })
          .limit(limit)
        if (cancelled) return
        if (error) {
          setState({ ticker, period: null, data: null, loading: false, error: error.message })
          return
        }
        // DB 는 desc 로 읽었으니 오래된 것부터로 뒤집는다(차트 왼쪽 = 과거)
        const rows = (data ?? []).reverse() as Candle[]
        setState({ ticker, period, data: rows, loading: false, error: null })
      } catch (e: unknown) {
        if (cancelled) return
        const msg = e instanceof Error ? e.message : String(e)
        setState({ ticker, period: null, data: null, loading: false, error: msg })
      }
    })()

    return () => { cancelled = true }
  }, [client, ticker, period])

  // 종목이 바뀐 첫 렌더는 effect 가 비우기 전이라 state 가 이전 종목의 봉이다 — 반환에서 파생해 한 프레임도 섞지 않는다.
  return state.ticker === ticker ? state : { ticker, period: null, data: null, loading: ticker != null, error: null }
}
