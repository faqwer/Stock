import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Connection } from './config'

/**
 * Supabase 클라이언트 — **anon 키로 만들되, 데이터는 매직링크 세션이 있어야 읽힌다**(§3.1).
 *
 * 단계 1의 `0001_init.sql`이 전 테이블 RLS를 켜고 `authenticated`에게만 SELECT를 열었다.
 * anon에는 정책이 하나도 없으므로 로그인 전에는 전면 거부다 — 이 사실이 QR로 anon 키를
 * 옮기는 §4.2의 안전 근거다.
 */

let cached: { url: string; anon: string; client: SupabaseClient } | null = null

/** 같은 연결 정보면 인스턴스를 재사용한다 — 여러 개면 세션 갱신이 서로 엇갈린다. */
export function getSupabase(conn: Connection): SupabaseClient {
  if (cached && cached.url === conn.url && cached.anon === conn.anon) return cached.client

  const client = createClient(conn.url, conn.anon, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      // 매직링크로 돌아온 URL에서 세션을 세우고 토큰을 URL에서 지운다.
      detectSessionInUrl: true,
      // ★ implicit을 명시한다(supabase-js 기본값이지만 의도를 못박는다).
      //   PKCE는 code_verifier가 **링크를 연 바로 그 브라우저**에 있어야 한다. 모바일에서는
      //   메일 앱의 인앱 브라우저가 링크를 여는 경우가 흔해 그 조건이 자주 깨진다 —
      //   fragment의 토큰만으로 서는 implicit 쪽이 실패 모드가 적다.
      //   토큰은 fragment에 실리므로 서버 로그·referer에는 남지 않는다.
      flowType: 'implicit',
    },
  })
  cached = { url: conn.url, anon: conn.anon, client }
  return client
}

/**
 * 연결 정보를 갈아끼울 때. 다음 `getSupabase`가 새 인스턴스를 만든다.
 *
 * ★ 참조만 버리면 이전 인스턴스의 토큰 자동갱신 타이머가 계속 돈다. 같은 storageKey에
 *   두 클라이언트가 남아 갱신이 엇갈리므로, 버리기 전에 타이머를 멈춘다.
 */
export function resetSupabase(): void {
  if (cached) {
    void cached.client.auth.stopAutoRefresh().catch(() => {})
  }
  cached = null
}

/**
 * 매직링크가 돌아올 주소(§3.2).
 *
 * 쿼리·fragment를 떨군 **현재 디렉터리**를 쓴다 — `vite.config.ts`가 `base: './'`라
 * 하위 경로 배포도 성립해야 하고, 이 값이 그대로 사용자가 Supabase Redirect URLs에
 * 등록할 문자열이 된다.
 */
export function redirectUrl(): string {
  return new URL('.', window.location.href).href
}
