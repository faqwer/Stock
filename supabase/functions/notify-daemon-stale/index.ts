/**
 * notify-daemon-stale — 감시자 경보를 텔레그램으로 내보내는 발송 계층
 *
 *   docs/archive/WORK-2026-09-21-ak-telegram-notify.md §2.4 · §5.4 (후보 `AK` TG2)
 *
 * **왜 이 함수가 있나 (근거 둘 — 2026-09-21 사용자 판정).**
 *   ① 🔐 **봇 토큰이 URL 경로에 있다**(`/bot<TOKEN>/sendMessage`). `pg_net` 이 텔레그램을 직접
 *      부르면 그 URL 이 요청 큐·응답 테이블(`net.http_request_queue`·`net._http_response`)에
 *      남을 수 있고, 텔레그램은 **헤더 인증을 지원하지 않아** 회피할 수단이 없다. 이 함수를
 *      경유하면 DB 가 보는 URL 은 **우리 함수 주소**뿐이고 토큰은 Vault→함수 메모리에만 있다.
 *   ② 🧱 **`WATCHDOG_INVOKE_KEY` 관문이 산다.** 이 키는 *"감시자를 쓰는가"* 의 on/off 이자
 *      이 함수의 인증 관문이다. 함수를 없애면 키의 의미가 절반만 남는다.
 *
 *   ⚠️ 옛 존립 근거(*"pg_net 은 form-urlencoded 를 못 보내는데 카카오가 그걸 요구한다"*)는
 *      **더 이상 유효하지 않다** — 텔레그램은 application/json 을 그대로 받는다. 틀린 근거를
 *      남겨 두면 다음 세션이 "그럼 없애도 되겠네" 로 읽는다.
 *
 * **호출 경로.** pg_cron → check_daemon_alive() → pg_net → 여기 → api.telegram.org
 *
 * **인증.** `Authorization: Bearer <WATCHDOG_INVOKE_KEY>`. 이 값은 Vault(감시 함수)와
 *   함수 시크릿(여기) 양쪽에만 있다. 검증이 없으면 공개 URL 을 아무나 두들겨 사용자에게
 *   스팸 알림을 보낼 수 있다. 플랫폼 JWT 검증은 끄고(`--no-verify-jwt`) 이 키 하나로
 *   지킨다 — anon 키는 공개값이라 관문이 되지 못하고, service_role 키를 쓰면 DB 전권 키가
 *   `.env` 밖으로 나간다.
 *
 * **시크릿 취급.** 봇 토큰은 요청 URL 에만 있고 응답 어디에도 싣지 않는다.
 *   ⛔ 오류 응답에 `description`·URL·스택을 담지 마라 — status 와 텔레그램 `error_code` 만
 *   남긴다(§⑦ `secret:`).
 *
 * ⛔ **`parse_mode` 를 켜지 마라.** 본문의 `*`·`_`·`-`·`(` 가 400 을 만들거나 표시가 깨진다.
 *
 * 배포:
 *   supabase functions deploy notify-daemon-stale --no-verify-jwt
 *   supabase secrets set WATCHDOG_INVOKE_KEY=<.env 와 같은 값>
 */

const INVOKE_KEY = Deno.env.get('WATCHDOG_INVOKE_KEY') ?? ''
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''

/** 텔레그램 `sendMessage` 의 text 상한. 넘기면 400 으로 발송 자체가 실패한다. */
const TEXT_LIMIT = 4096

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

/**
 * Vault 의 텔레그램 자격. 데몬이 부팅 시 `.env` 에서 읽어 채운다.
 * **하나라도 비면 null** — 둘 중 하나만으로는 발송이 불가능하다.
 *
 * ★ 봇 토큰은 **만료가 없다**(BotFather 에서 폐기할 때만 무효). 카카오 시절의
 *   *"데몬이 6시간 넘게 죽으면 감시자도 벙어리"* 가 이 전환으로 사라졌다.
 */
async function telegramConfig(): Promise<{ botToken: string; chatId: string } | null> {
  if (!SUPABASE_URL || !SERVICE_KEY) return null
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/watchdog_telegram_config`, {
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
  const cfg = await res.json().catch(() => null) as { bot_token?: unknown; chat_id?: unknown } | null
  const botToken = typeof cfg?.bot_token === 'string' ? cfg.bot_token : ''
  const chatId = typeof cfg?.chat_id === 'string' ? cfg.chat_id : ''
  return botToken && chatId ? { botToken, chatId } : null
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
    text = String(body?.text ?? '').slice(0, TEXT_LIMIT)
  } catch {
    return json(400, { error: 'invalid_json' })
  }
  if (!text) return json(400, { error: 'empty_text' })

  const cfg = await telegramConfig().catch(() => null)
  // 데몬이 텔레그램 자격을 아직 안 올렸거나(첫 부팅 전) `.env` 에 값이 없다.
  // `engine/mirror/watchdog.mjs` 는 **전부 아니면 전무**로 올리므로 부분 상태는 없다.
  if (!cfg) return json(500, { error: 'telegram_not_configured' })

  let res: Response
  try {
    // ⛔ 이 URL 을 응답·로그에 싣지 마라 — 토큰이 경로에 있다.
    res = await fetch(`https://api.telegram.org/bot${cfg.botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // ⛔ `parse_mode` 를 넣지 마라(평문만 보낸다). 그 밖의 필드도 넣지 마라.
      body: JSON.stringify({ chat_id: cfg.chatId, text }),
      signal: AbortSignal.timeout(8000),
    })
  } catch {
    // 예외 메시지를 그대로 실으면 URL(= 토큰)이 딸려 나올 수 있다. 사실만 답한다.
    return json(502, { error: 'telegram_unreachable' })
  }

  const payload = await res.json().catch(() => ({})) as { ok?: boolean; error_code?: number }
  // 텔레그램은 200 에 `ok:false` 를 싣는 경우가 있다 — res.ok 만 보면 실패를 성공으로 읽는다.
  if (!res.ok || payload?.ok !== true) {
    // ⛔ `description` 을 싣지 마라 — 오류 본문이 요청 URL 을 echo 할 수 있다.
    return json(502, { error: 'telegram_send_failed', status: res.status, code: payload?.error_code ?? null })
  }
  return json(200, { ok: true })
})
