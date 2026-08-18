/**
 * notify-daemon-stale — 감시자 경보를 카카오톡으로 옮기는 변환 계층
 *
 *   docs/WORK-2026-08-17-stage-5-failure-defense.md §③-4 · §④ S2
 *
 * **왜 이 함수가 있나.**
 *   `pg_net` 은 body 를 jsonb 로만 보내고 Content-Type 을 application/json 으로 강제한다.
 *   카카오 send API 는 application/x-www-form-urlencoded + `template_object=<JSON>` 을
 *   요구한다(S1 ⑧-4 실측). 둘 사이를 잇는 것이 이 함수의 전부다 — 판정도 상태도 여기 없다.
 *
 * **호출 경로.** pg_cron → check_daemon_alive() → pg_net → 여기 → kapi.kakao.com
 *
 * **인증.** `Authorization: Bearer <WATCHDOG_INVOKE_KEY>`. 이 값은 Vault(감시 함수)와
 *   함수 시크릿(여기) 양쪽에만 있다. 검증이 없으면 공개 URL 을 아무나 두들겨 사용자에게
 *   스팸 카톡을 보낼 수 있다. 플랫폼 JWT 검증은 끄고(`--no-verify-jwt`) 이 키 하나로
 *   지킨다 — anon 키는 공개값이라 관문이 되지 못하고, service_role 키를 쓰면 DB 전권 키가
 *   `.env` 밖으로 나간다.
 *
 * **시크릿 취급.** access_token 은 요청·응답 어디에도 싣지 않는다. RPC 로 꺼내 카카오로만
 *   보내고, 오류 응답에는 status·code 만 담는다(스택·본문 금지 — §⑦ `secret:`).
 *
 * 배포:
 *   supabase functions deploy notify-daemon-stale --no-verify-jwt
 *   supabase secrets set WATCHDOG_INVOKE_KEY=<.env 와 같은 값>
 */

const INVOKE_KEY = Deno.env.get('WATCHDOG_INVOKE_KEY') ?? ''
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const WEB_APP_URL = Deno.env.get('WEB_APP_URL') ?? 'https://stock-faqwer.vercel.app'

/** 길이·내용 어느 쪽으로도 정보를 흘리지 않는 비교. */
function safeEqual(a: string, b: string): boolean {
  const ab = new TextEncoder().encode(a)
  const bb = new TextEncoder().encode(b)
  // 길이가 다르면 어차피 실패다. 그래도 같은 횟수를 돌아 타이밍 차를 남기지 않는다.
  let diff = ab.length ^ bb.length
  const n = Math.max(ab.length, bb.length)
  for (let i = 0; i < n; i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0)
  return diff === 0
}

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })

/** Vault 의 카톡 access_token. 데몬이 6시간마다 갱신해 넣는다(§0 불변식 12). */
async function kakaoAccessToken(): Promise<string | null> {
  if (!SUPABASE_URL || !SERVICE_KEY) return null
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/watchdog_kakao_token`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_KEY,
      authorization: `Bearer ${SERVICE_KEY}`,
      'content-type': 'application/json',
    },
    body: '{}',
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) return null
  const token = await res.json().catch(() => null)
  return typeof token === 'string' && token.length > 0 ? token : null
}

Deno.serve(async (req) => {
  // health — 무인증. 배포 여부만 답하고 아무 상태도 노출하지 않는다(selftest 절 [8]).
  if (req.method === 'GET') return json(200, { ok: true, fn: 'notify-daemon-stale' })
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' })

  if (!INVOKE_KEY) return json(500, { error: 'invoke_key_not_configured' })
  const auth = req.headers.get('authorization') ?? ''
  const presented = auth.startsWith('Bearer ') ? auth.slice(7) : ''
  if (!safeEqual(presented, INVOKE_KEY)) return json(401, { error: 'unauthorized' })

  let text = ''
  try {
    const body = await req.json()
    text = String(body?.text ?? '').slice(0, 1000)
  } catch {
    return json(400, { error: 'invalid_json' })
  }
  if (!text) return json(400, { error: 'empty_text' })

  const token = await kakaoAccessToken().catch(() => null)
  // 데몬이 6시간 넘게 죽어 있으면 access_token 도 만료된다 — 갱신 주체가 데몬이기 때문이다
  // (§0 불변식 12, 수용된 리스크). 그 경우는 아래 카카오 응답이 401 로 돌아온다.
  if (!token) return json(500, { error: 'kakao_token_unavailable' })

  const template = {
    object_type: 'text',
    text,
    link: { web_url: WEB_APP_URL, mobile_web_url: WEB_APP_URL },
  }
  let res: Response
  try {
    res = await fetch('https://kapi.kakao.com/v2/api/talk/memo/default/send', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/x-www-form-urlencoded;charset=utf-8',
      },
      body: new URLSearchParams({ template_object: JSON.stringify(template) }),
      signal: AbortSignal.timeout(8000),
    })
  } catch {
    // 예외 메시지를 그대로 실으면 URL·헤더가 딸려 나올 수 있다. 사실만 답한다.
    return json(502, { error: 'kakao_unreachable' })
  }

  const payload = await res.json().catch(() => ({})) as { result_code?: number; code?: number }
  if (!res.ok || payload?.result_code !== 0) {
    // 카카오 오류 본문에는 앱키가 실려 오는 경우가 있다 — status 와 카카오 code 만 남긴다.
    return json(502, { error: 'kakao_send_failed', status: res.status, code: payload?.code ?? null })
  }
  return json(200, { ok: true })
})
