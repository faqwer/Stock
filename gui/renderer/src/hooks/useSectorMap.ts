/**
 * useSectorMap — GUI IPC 훅 (후보 DH · 스펙 §5 G2).
 *
 * `window.sectorMap.read()` 로 `state/sector-map.json` 을 읽는다. 섹터 탭이 마운트될 때 1회 +
 * 마운트 중 60초 재판독(로컬 파일 읽기 — 네트워크 0). 재빌드 없이 장후 결과가 반영된다.
 * 파일 없음·schema 불일치 → `data: null`.
 */

import { useEffect, useState } from 'react'
import type { SectorMapFile } from '../types/daemon'

const INTERVAL_MS = 60_000

export interface SectorMapHookState {
  data: SectorMapFile | null
  loading: boolean
  error: string | null
}

export function useSectorMap(): SectorMapHookState {
  const [state, setState] = useState<SectorMapHookState>({ data: null, loading: true, error: null })

  useEffect(() => {
    let cancelled = false
    const read = async () => {
      const api = window.sectorMap
      if (!api) {
        if (!cancelled) setState({ data: null, loading: false, error: null })
        return
      }
      try {
        const result = await api.read()
        // 방어: IPC 가 준 값이 배열 필드를 갖지 않으면 없는 것으로 본다.
        const ok = result != null && Array.isArray(result.stocks)
        if (!cancelled) setState({ data: ok ? result : null, loading: false, error: null })
      } catch (e) {
        if (!cancelled) {
          const msg = e instanceof Error ? e.message : String(e)
          setState((prev) => ({ ...prev, loading: false, error: msg }))
        }
      }
    }
    void read()
    const id = window.setInterval(() => void read(), INTERVAL_MS)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [])

  return state
}
