import { useCallback, useEffect, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * 주기 폴링 조회의 공통 뼈대.
 *
 * **왜 폴링이 기본인가(§3.4).** Realtime은 붙일 수 있는 곳에만 보조로 붙인다 — 무료 티어의
 * 동시 연결 한도에 걸려도 데이터가 끊기지 않아야 하고, `positions`·`watchlist`는 **DELETE
 * 이벤트가 RLS를 우회하기 때문에 구독 자체가 금지**다(CLAUDE.md 확정 결정).
 *
 * 조회 실패를 던지지 않고 `error` 문자열로 돌려준다. 화면 한 조각이 실패했다고 전체가
 * 흰 화면이 되면 "지금 뭐가 돌고 있나"를 확인하려는 목적 자체가 사라진다.
 *
 * **두 가지 실패 방향을 반대로 다룬다:**
 * - *같은* 파티션의 조회 실패 → 마지막 값을 **유지한다.** 일시적 401·네트워크 흔들림마다
 *   헤더의 `live` 배지가 사라지면 §7("어느 화면에서도 사라지지 않는다")이 깨진다.
 * - *다른* 파티션(`deps` 변경, 예: `dry_run` 토글) → 이전 값을 **즉시 버린다.** 드라이런
 *   배너 아래에 실거래 현금이 남아 있는 순간이 있으면 §3.3이 막으려는 오인 그대로다.
 */

export interface PolledState<T> {
  data: T | null
  error: string | null
  /** 첫 조회가 끝나기 전에만 true. 이후 갱신은 조용히 일어난다(화면이 깜빡이지 않게). */
  loading: boolean
  /** 즉시 재조회. Realtime 이벤트를 받았을 때도 이걸 부른다. */
  refresh: () => void
}

type QueryResult<T> = { data: T | null; error: { message: string } | null }

interface Snapshot<T> {
  data: T | null
  error: string | null
  loading: boolean
  /** 이 값이 **어느 파티션에서 온 것인지**. 지금 요청한 파티션과 다르면 렌더하지 않는다. */
  key: string
}

/**
 * @param deps 파티션 키. **원시값만 넣는다** — 키를 `JSON.stringify`로 만들기 때문에
 *   `undefined`와 `null`이 같은 키가 되고, 객체는 필드 순서에 따라 키가 갈린다.
 */
export function usePolled<T>(
  client: SupabaseClient,
  intervalMs: number,
  query: (c: SupabaseClient) => PromiseLike<QueryResult<T>>,
  deps: readonly unknown[] = [],
): PolledState<T> {
  const key = JSON.stringify(deps)
  const [snap, setSnap] = useState<Snapshot<T>>({ data: null, error: null, loading: true, key })
  const [tick, setTick] = useState(0)

  // query는 매 렌더 새 함수라 deps에 넣으면 폴링이 매번 재시작한다. 최신 것만 참조한다.
  const queryRef = useRef(query)
  queryRef.current = query

  useEffect(() => {
    let alive = true
    // 실행 순번 — RTT가 폴링 주기보다 길면 요청이 겹친다. 늦게 도착한 옛 응답이 최신 값을
    // 덮지 않게 막는다(out-of-order).
    let seq = 0

    const run = async () => {
      const mine = ++seq
      try {
        // ★ **RLS 거부는 에러가 아니라 200 `[]` 로 온다.** 정책이 `for select to authenticated`
        //   뿐인데, supabase-js 는 세션이 없으면 액세스 토큰 자리에 anon 키를 넣어 요청을
        //   보낸다 — 조회는 성공하고 행만 0건이다. 그대로 두면 화면이 "보유 종목이 없습니다"
        //   를 그리고, 더 나쁘게는 `positionCount = 0` 이 §9.4 의 손절 경고를 접는다.
        //   **없는 것과 못 읽는 것을 여기서 가른다** — 세션이 없으면 조회를 보내지 않는다.
        //   (`getSession()` 은 만료된 토큰이면 refresh 를 시도하고, 그것마저 실패할 때만
        //   `null` 을 준다. 로컬 저장소 읽기라 정상 경로에서는 네트워크를 타지 않는다.)
        const { data: auth } = await client.auth.getSession()
        if (!alive || mine !== seq) return
        if (!auth.session) {
          setSnap((prev) => ({
            data: prev.key === key ? prev.data : null,
            error: '로그인 세션이 없습니다 — 다시 로그인해 주세요.',
            loading: false,
            key,
          }))
          return
        }

        const { data, error } = await queryRef.current(client)
        if (!alive || mine !== seq) return
        setSnap((prev) => ({
          // 실패면 같은 파티션의 마지막 값을 남긴다. 파티션이 바뀐 뒤라면 남길 것이 없다.
          data: error ? (prev.key === key ? prev.data : null) : (data ?? null),
          error: error?.message ?? null,
          loading: false,
          key,
        }))
      } catch (e) {
        if (!alive || mine !== seq) return
        setSnap((prev) => ({
          data: prev.key === key ? prev.data : null,
          error: String(e),
          loading: false,
          key,
        }))
      }
    }

    void run()
    const id = window.setInterval(run, intervalMs)
    return () => {
      alive = false
      window.clearInterval(id)
    }
  }, [client, intervalMs, key, tick])

  const refresh = useCallback(() => setTick((t) => t + 1), [])

  // ★ 탭이 백그라운드로 가면 브라우저가 타이머를 늦추거나 멈춘다(모바일에서 특히). 복귀 직후엔
  //   모든 값이 정지 시점 그대로라, 하트비트의 경우 나이가 껑충 뛰어 보여 다음 폴링(최대 30초)까지
  //   **"데몬 응답 없음 · 손절 감시 멈춤" 빨강 배너가 잘못 떠 있는다.** 앱을 열 때마다 재현되는
  //   오탐이라 §9.5가 감내하기로 한 "네트워크 흔들림"과 성격이 다르다.
  //   폴러 전부에 해당하는 문제라 여기 둔다 — 복귀당 요청 몇 건은 무료 티어에서 무의미한 양이고,
  //   사용자가 앱을 여는 순간 화면 전체가 최신이 된다.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [refresh])

  // ★ 파티션이 방금 바뀌었다면(state가 아직 이전 것) 렌더 단계에서 걸러낸다. setState는
  //   다음 렌더에야 반영되므로, 이 가드가 없으면 한 프레임 동안 남의 파티션 값이 보인다.
  const current = snap.key === key
  return {
    data: current ? snap.data : null,
    error: current ? snap.error : null,
    loading: current ? snap.loading : true,
    refresh,
  }
}
