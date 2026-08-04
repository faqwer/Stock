import { useCallback, useEffect, useState } from 'react'

/**
 * /api/quote(KIS 프록시) 조회 훅.
 *
 * **자동 폴링을 넣지 않는다.** 상세 패널을 열 때 정확히 1회 호출하고, 이후 갱신은
 * 사용자가 새로고침 버튼을 누를 때만 일어난다. 주기 호출은 KIS 초당 한도를 상시
 * 잠식해 데몬의 손절 감시 예산을 갉아먹는다(스펙 A-1) — setInterval 금지.
 */

// 응답 타입은 서버(api/quote.ts)에서 직접 가져온다. 손으로 복제하면 응답 형태가
// 바뀌어도 tsc가 잡아주지 못한다. `import type`은 컴파일에서 완전히 지워지므로
// 서버 코드가 클라이언트 번들에 딸려오지 않는다.
//
// 주의: QuoteResult.marketTime은 마지막 **봉**의 시각이지 현재가의 시각이 아니다.
// 낡음 표기에는 fetchedAt만 쓴다(A-5).
import type { Candle, QuoteResult } from '../../api/quote'

export type { Candle }
export type Quote = QuoteResult

export type QuoteState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; data: Quote }
  | { status: 'error'; message: string }

/**
 * 진행 중인 요청을 티커별로 공유한다(A-3). 연타·빠른 종목 전환이 KIS 호출을
 * 곱하지 않게 한다. 완료되면 항목을 지우므로 세션 캐시가 아니다 — 재조회의
 * 흡수는 CDN(s-maxage=60)이 담당한다.
 */
const inflight = new Map<string, Promise<Quote>>()

function fetchQuote(ticker: string): Promise<Quote> {
  const existing = inflight.get(ticker)
  if (existing) return existing

  // market은 항상 KOSPI로 보낸다. api/quote의 국내 경로는 fid_cond_mrkt_div_code='J'
  // 고정이라 KOSDAQ 종목도 동일하게 조회된다 — 스냅샷에 시장 구분 필드가 없는 이유다.
  const url = `/api/quote?ticker=${encodeURIComponent(ticker)}&market=KOSPI&interval=1d&range=3mo`

  const p = fetch(url)
    .then(async (res) => {
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        throw new Error(body?.error ?? `시세 조회 실패 (${res.status})`)
      }
      return (await res.json()) as Quote
    })
    .finally(() => {
      inflight.delete(ticker)
    })

  inflight.set(ticker, p)
  return p
}

export function useQuote(ticker: string | null): { state: QuoteState; refresh: () => void } {
  const [state, setState] = useState<QuoteState>({ status: 'idle' })
  // 수동 새로고침 트리거. 값이 바뀌면 아래 effect가 다시 돈다.
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    if (!ticker) {
      setState({ status: 'idle' })
      return
    }
    // 패널을 닫거나 종목을 바꾸면 진행 중 요청의 결과를 버린다(useSnapshot과 같은 패턴).
    let cancelled = false
    setState({ status: 'loading' })

    fetchQuote(ticker).then(
      (data) => {
        if (!cancelled) setState({ status: 'ready', data })
      },
      (e: unknown) => {
        if (!cancelled) {
          setState({ status: 'error', message: e instanceof Error ? e.message : String(e) })
        }
      },
    )

    return () => {
      cancelled = true
    }
  }, [ticker, nonce])

  const refresh = useCallback(() => setNonce((n) => n + 1), [])

  return { state, refresh }
}
