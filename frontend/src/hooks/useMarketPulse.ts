/**
 * Market Pulse — 60초 폴링 (후보 X · 스펙 §3.6).
 *
 * **Realtime 구독을 만들지 않는다.** EOD 는 하루 1회, 일중 곡선은 장중 시간당 1회 갱신이라
 * 60초 폴링이 데이터보다 이미 촘촘하다. `market_pulse` 는 Realtime 구독 금지 목록
 * (positions·watchlist)과 다른 계열이나 어차피 구독의 이득이 없다(스펙 §3.3).
 *
 * **두 테이블을 별개로 조회한다.** `market_pulse_meta`(카드 헤더)와
 * `market_pulse`(스파크라인 원본)은 축이 달라 같은 쿼리로 합칠 수 없다.
 *
 * 실패한 소스는 `sources` 에서 통째로 빠진다(스펙 §3.5).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { useCallback, useEffect, useRef, useState } from 'react'

export interface MarketPulseSource {
  source: string
  name: string
  market: string
  currency: string
  prevClose: number | null
  lastClose: number | null
  lastCloseAt: string | null
  changePct: number | null
  updatedAt: string
  /** [YYYYMMDD, close] 튜플 20개 — 오래된 것부터. */
  closes: Array<[string, number]>
  /** 오늘 5분봉 곡선. 장중 데몬이 시간당 갱신한다. 없으면 null(QQQ 는 항상 null). */
  intraday: MarketPulseIntraday | null
}

/** 오늘 일중 곡선(후보 X 확장 · 0014). */
export interface MarketPulseIntraday {
  /** 봉들의 영업일 YYYYMMDD. */
  date: string
  /** [HHMM, 지수값] — 오래된 것부터. */
  points: Array<[string, number]>
  lastValue: number | null
  changePct: number | null
  asOf: string
}

export interface MarketPulseState {
  sources: Record<string, MarketPulseSource>
  loading: boolean
  error: string | null
}

/** 소스 3개 고정 순서(카드 배치 순서). 없으면 해당 카드 안 그린다. */
export const PULSE_SOURCES = ['KOSPI', 'KOSDAQ', 'QQQ'] as const

const INTERVAL_MS = 60_000

/** KST 오늘 YYYYMMDD. 일중 곡선은 오늘 것만 의미가 있다. */
export function todayKstCompact(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date()).replace(/-/g, '')
}

/**
 * `market_pulse_intraday(_meta)` 조회 — source → 곡선 맵.
 *
 * **던지지 않는다.** 0014 미적용 프로젝트에서 이 두 테이블은 존재하지 않는데, 그 실패가
 * 위로 번지면 EOD 카드 3장까지 함께 사라진다. 없으면 없는 대로 빈 맵을 준다.
 */
async function fetchIntraday(c: SupabaseClient): Promise<Record<string, MarketPulseIntraday>> {
  const today = todayKstCompact()
  try {
    const { data: meta, error: metaErr } = await c
      .from('market_pulse_intraday_meta')
      .select('source, date, last_value, change_pct, as_of')
      .eq('date', today)
    if (metaErr || !meta || meta.length === 0) return {}

    const { data: points, error: pointsErr } = await c
      .from('market_pulse_intraday')
      .select('source, hhmm, close')
      .eq('date', today)
      .order('hhmm', { ascending: true })
    if (pointsErr) return {}

    const pointsMap: Record<string, Array<[string, number]>> = {}
    for (const row of points ?? []) {
      if (!pointsMap[row.source]) pointsMap[row.source] = []
      pointsMap[row.source].push([row.hhmm as string, Number(row.close)])
    }

    const out: Record<string, MarketPulseIntraday> = {}
    for (const m of meta) {
      out[m.source] = {
        date: m.date,
        points: pointsMap[m.source] ?? [],
        lastValue: m.last_value != null ? Number(m.last_value) : null,
        changePct: m.change_pct != null ? Number(m.change_pct) : null,
        asOf: m.as_of,
      }
    }
    return out
  } catch {
    return {}
  }
}

export function useMarketPulse(client: SupabaseClient): MarketPulseState {
  const [state, setState] = useState<MarketPulseState>({
    sources: {},
    loading: true,
    error: null,
  })
  const clientRef = useRef(client)
  clientRef.current = client

  // 지적 1: 전역 fetch 섀도잉 방지 — refresh 로 명명
  const refresh = useCallback(async () => {
    const c = clientRef.current
    try {
      // 1) 메타(카드 헤더용) — source별 최신 1행
      const { data: meta, error: metaErr } = await c
        .from('market_pulse_meta')
        .select('source, name, market, currency, prev_close, last_close, last_close_at, change_pct, updated_at')

      if (metaErr) throw new Error(metaErr.message)
      if (!meta || meta.length === 0) {
        // 데이터 없음 — 테이블이 비어 있거나 마이그레이션 미적용
        setState((prev) => ({ ...prev, loading: false, sources: {} }))
        return
      }

      // 2) 스파크라인 — source별 최근 20행
      const { data: closes, error: closesErr } = await c
        .from('market_pulse')
        .select('source, date, close')
        .order('source')
        .order('date', { ascending: true })

      if (closesErr) throw new Error(closesErr.message)

      // source → closes 맵
      const closesMap: Record<string, Array<[string, number]>> = {}
      for (const row of closes ?? []) {
        if (!closesMap[row.source]) closesMap[row.source] = []
        closesMap[row.source].push([row.date as string, Number(row.close)])
      }
      // 최근 20개만 유지
      for (const src of Object.keys(closesMap)) {
        closesMap[src] = closesMap[src].slice(-20)
      }

      // 3) 오늘 일중 곡선 — **실패를 삼킨다.**
      //    VITE_APP_MIN_SCHEMA_VERSION 을 올리지 않았으므로(CLAUDE.md 확정) 0014 미적용
      //    사용자가 있다. 여기서 던지면 EOD 카드까지 통째로 사라진다.
      const intradayMap = await fetchIntraday(c)

      const sources: Record<string, MarketPulseSource> = {}
      for (const m of meta) {
        sources[m.source] = {
          source: m.source,
          name: m.name,
          market: m.market,
          currency: m.currency,
          prevClose: m.prev_close != null ? Number(m.prev_close) : null,
          lastClose: m.last_close != null ? Number(m.last_close) : null,
          lastCloseAt: m.last_close_at ?? null,
          changePct: m.change_pct != null ? Number(m.change_pct) : null,
          updatedAt: m.updated_at,
          closes: closesMap[m.source] ?? [],
          intraday: intradayMap[m.source] ?? null,
        }
      }

      setState({ sources, loading: false, error: null })
    } catch (e) {
      // 지적 3(B안): catch 시 sources 유지 · fetchedAt 제거 후 error만 갱신.
      // 신선도는 sources 내 각 updatedAt 기반으로 판정하므로 fetchedAt 불필요.
      setState((prev) => ({
        ...prev,
        loading: false,
        error: e instanceof Error ? e.message : String(e),
      }))
    }
  }, [])

  // 지적 2: tick 제거 — interval 재생성 없이 60초 주기 유지
  useEffect(() => {
    void refresh()
    const id = window.setInterval(() => void refresh(), INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [refresh])

  // 탭 복귀 시 즉시 갱신 — setTick 대신 refresh 직접 호출
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [refresh])

  return state
}
