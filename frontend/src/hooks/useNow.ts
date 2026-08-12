import { useEffect, useState } from 'react'

/**
 * 1초마다 갱신되는 현재 시각(§9.3).
 *
 * 하트비트 나이는 "N초 전"이 흘러야 사용자가 살아있는 화면으로 인식한다. **네트워크 호출이
 * 아니다** — 마지막으로 조회한 `last_seen_at`과 브라우저 시각을 다시 빼는 것뿐이라, 이 훅이
 * 1초 간격이어도 Supabase 요청량은 §3.4의 폴링 주기 그대로다.
 */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])

  return now
}
