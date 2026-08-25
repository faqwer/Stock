import { useEffect, useState } from 'react'

/**
 * 1초마다 갱신되는 현재 시각.
 *
 * 보드가 포착 종목의 시세 신선도("N분 전")를 표시하는 데 쓴다. **네트워크 호출이 아니다** —
 * 마지막으로 조회한 `last_price_at` 과 로컬 시각을 다시 빼는 것뿐이라, 이 훅이 1초 간격이어도
 * Supabase 요청량은 폴링 주기(60초) 그대로다.
 */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])

  return now
}
