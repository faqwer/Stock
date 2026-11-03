/**
 * useKeyExpiry — 인증키 만료 상태 IPC 훅 (후보 DL · 스펙 §4 B4).
 *
 * `window.keyExpiry.read()` 로 main 이 만든 상태(오늘 KST · 등급 · 배너 문구)를 읽는다.
 * **렌더러는 날짜 계산 0** — 날짜가 바뀌는 것도 main 이 판정하므로 10분마다 다시 읽기만 한다
 * (로컬 `.env` 읽기 · 네트워크 0). `refreshKey` 가 바뀌면(설정 저장 직후) 즉시 다시 읽는다.
 * 실패·구버전 main(API 부재)은 빈 목록 — 표시 전용이라 없음이 안전한 쪽이다.
 */

import { useEffect, useState } from 'react'
import type { KeyExpiryItem } from '../types/daemon'

const INTERVAL_MS = 10 * 60_000

export function useKeyExpiry(refreshKey: unknown): KeyExpiryItem[] {
  const [items, setItems] = useState<KeyExpiryItem[]>([])

  useEffect(() => {
    let cancelled = false
    const read = async () => {
      const api = window.keyExpiry
      if (!api) return
      try {
        const r = await api.read()
        // 렌더러엔 ErrorBoundary 가 없다 — 모양이 어긋난 원소가 렌더에서 던지면 창이 하얗게 되고 START 경로를 잃는다.
        //   표시 전용이라 걸러 버려도 잃을 것이 없다.
        const ok = r && Array.isArray(r.items) ? r.items.filter((it) => typeof it?.key === 'string' && typeof it?.message === 'string' && typeof it?.level === 'string') : []
        if (!cancelled) setItems(ok)
      } catch {
        if (!cancelled) setItems([])
      }
    }
    void read()
    const id = window.setInterval(() => void read(), INTERVAL_MS)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [refreshKey])

  return items
}
