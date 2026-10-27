/**
 * useCandles — GUI IPC 훅 (T-1d 세션 3).
 *
 * 웹의 `frontend/src/hooks/useCandles.ts`(Supabase)와 달리 IPC 로 읽는다.
 * `window.candles.read(ticker, period, limit)` 를 호출해
 * `dataRoot/state/candles/<ticker>.json` 에서 최신 N봉을 반환받는다.
 *
 * **5초 폴링 없음** — 캔들은 하루 1회 갱신이라 폴링이 부적절하다.
 * ticker·period 가 바뀔 때만 새로 fetch 한다.
 *
 * 파일 없음 / 읽기 실패 → `data: null` (차트만 빔 · 조용한 fallback).
 */

import { useEffect, useState } from 'react'
import type { Candle } from '../shared/types/candles'

/** 조회 limit 상수 — 웹 `CANDLE_LIMIT` 과 동일 값이어야 한다(스펙 §7.4). */
const LIMIT: Record<'D' | 'W' | 'M', number> = { D: 250, W: 100, M: 100 }

export interface CandlesState {
  /** `data` 가 어느 종목·주기의 봉인가 — 주기 전환 중에는 버튼 상태와 다르다(아래 setState 주석). */
  ticker: string | null
  period: 'D' | 'W' | 'M' | null
  data: Candle[] | null
  loading: boolean
  error: string | null
}

/**
 * @param ticker  종목코드. null 이면 fetch 하지 않는다.
 * @param period  'D' | 'W' | 'M'
 */
export function useCandles(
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

    const limit = LIMIT[period]

    // preload 가 window.candles 를 노출한다(gui/main/preload.ts CHANNELS.candlesRead).
    // 타입은 gui/renderer/src/types/daemon.d.ts 의 Window 확장이 선언한다 — any 캐스팅 불필요.
    const api = window.candles
    if (!api) {
      // preload 가 노출하지 않은 환경(테스트·스토리북 등) — 조용히 빈다
      if (!cancelled) setState({ ticker, period: null, data: null, loading: false, error: null })
      return
    }

    api.read(ticker, period, limit)
      .then((rows) => {
        if (cancelled) return
        // main 핸들러는 이미 오래된 것부터 정렬해 반환한다(fetch-candles.mjs 저장 순서).
        setState({ ticker, period, data: rows ?? null, loading: false, error: null })
      })
      .catch((e: unknown) => {
        if (cancelled) return
        const msg = e instanceof Error ? e.message : String(e)
        setState({ ticker, period: null, data: null, loading: false, error: msg })
      })

    return () => { cancelled = true }
  }, [ticker, period])

  // 종목이 바뀐 첫 렌더는 effect 가 비우기 전이라 state 가 이전 종목의 봉이다 — 반환에서 파생해 한 프레임도 섞지 않는다.
  return state.ticker === ticker ? state : { ticker, period: null, data: null, loading: ticker != null, error: null }
}
