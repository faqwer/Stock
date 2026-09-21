/**
 * 클라우드 감시자 설정 주입 (docs/archive/WORK-2026-09-21-ak-telegram-notify.md §5.2 · 후보 `AK` TG2)
 *
 * 감시자(`supabase/migrations/0007_daemon_watchdog.sql`)는 DB 안에서 혼자 도는 SQL 함수라
 * 자기가 호출할 Edge Function 주소도, 경보를 보낼 텔레그램 자격도 스스로 알 수 없다.
 * **데몬이 채워 준다.**
 *
 * - `WATCHDOG_FUNCTION_URL` — `SUPABASE_URL` 에서 파생. 사람이 옮겨 적을 값이 아니다.
 * - `WATCHDOG_INVOKE_KEY`   — `.env` 값. Edge Function 시크릿과 같은 값이어야 한다.
 * - `TELEGRAM_BOT_TOKEN`    — `.env` 값. **만료가 없다** — 갱신 훅이 없는 이유 전부다.
 * - `TELEGRAM_CHAT_ID`      — `.env` 값.
 *
 * ⛔ **여기에 토큰 갱신·만료 처리를 만들지 마라.** 카카오 시절 접근토큰은 6시간짜리였고
 *   **갱신 주체가 데몬**이라, 데몬이 6시간 넘게 죽으면 **감시자도 벙어리**가 됐다 — 경보
 *   장치의 유효 시간이 사고 지속 시간에 반비례했다. 봇 토큰은 그 결함을 통째로 없앤다.
 *
 * 이 배치가 지키는 것: **`.env` 가 SSOT 로 남는다**(§0 불변식 5). 사용자는 SQL Editor 에서
 * 시크릿을 손으로 만들지 않는다 — 값이 두 곳에 적히면 반드시 갈라진다.
 *
 * **감시자를 안 쓰면 아무것도 올라가지 않는다.** `WATCHDOG_INVOKE_KEY` 가 비어 있으면 이
 * 모듈 전체가 no-op 이다. 안 쓰는 기능 때문에 봇 토큰이 클라우드로 올라갈 이유는 없다.
 *
 * **실패는 삼킨다.** 감시자 설정이 안 됐다고 매매가 멈추면 안 된다 — 미러 전체가 그 원칙
 * 위에 서 있다(§3.1).
 */

import { isConfigured as telegramConfigured } from '../notify/telegram.mjs'
import { rpc } from './rest.mjs'

const FUNCTION_NAME = 'notify-daemon-stale'

/** 이 모듈이 push 하는 값들을 메시지에서 가린다. `rest.mjs` 의 scrubKey 와 같은 역할·다른 대상. */
function scrubValues(text, values) {
  let out = String(text ?? '')
  for (const v of values) {
    if (typeof v === 'string' && v.length >= 8) out = out.split(v).join('***')
  }
  return out
}

/** `.env` 의 호출 키. 없으면 감시자 미사용으로 본다. */
export function invokeKey(env = process.env) {
  const v = (env.WATCHDOG_INVOKE_KEY ?? '').trim()
  return v.length >= 16 ? v : null
}

/**
 * 키의 **상태**. `invokeKey()` 하나로는 "안 쓴다"와 "잘못 넣었다"가 구분되지 않는다.
 *
 * ★ 이 구분이 없으면 짧은 키를 넣은 사용자에게 **안전 기능이 조용히 꺼진다** — 호출부들이
 *   "미설정"을 정상으로 접기 때문이다(index.mjs 의 경고 필터, selftest 의 관대 모드).
 *   켰다고 믿는 사람이 사고 때 아무 알림도 못 받는 것이 이 기능의 최악의 실패 방식이다.
 *
 * @returns 'ok' | 'unset' | 'too-short'
 */
export function invokeKeyState(env = process.env) {
  const v = (env.WATCHDOG_INVOKE_KEY ?? '').trim()
  if (v.length === 0) return 'unset'
  return v.length >= 16 ? 'ok' : 'too-short'
}

const TOO_SHORT_HINT =
  'WATCHDOG_INVOKE_KEY 가 너무 짧습니다(16자 이상 필요) — 감시자가 꺼진 상태입니다. ' +
  '.env.example 의 생성 명령으로 다시 만들고 Edge Function 시크릿과 같은 값으로 맞추세요.'

/**
 * 텔레그램 자격이 없어 감시자를 켜지 않았다는 사유.
 *
 * ⛔ **이 문자열에 "미설정" 이라는 낱말을 넣지 마라.** `engine/mirror/index.mjs` 가
 *   `!/미설정/.test(w.reason)` 로 원격 로그 경고를 삼킨다 — 여기서 삼키면 *"호출 키는 넣었는데
 *   경보는 안 오는"* 상태가 **조용해진다.** 켰다고 믿는 사람이 사고 때 아무 알림도 못 받는 것이
 *   이 기능의 최악의 실패 방식이다.
 */
const NO_TELEGRAM_HINT =
  'TELEGRAM_BOT_TOKEN·TELEGRAM_CHAT_ID 가 없어 감시자 경보 채널이 없습니다 — 감시자를 켜지 않았습니다'

/**
 * Edge Function 주소. `SUPABASE_URL` 에서 파생한다 — 프로젝트마다 다른 값을 마이그레이션
 * 파일에 하드코딩할 수 없고(모든 사용자가 같은 파일을 쓴다), 사용자에게 또 하나의 `.env`
 * 항목을 요구할 이유도 없다.
 */
export function functionUrl(supabaseUrl) {
  const base = String(supabaseUrl ?? '').trim().replace(/\/+$/, '')
  return base ? `${base}/functions/v1/${FUNCTION_NAME}` : null
}

/**
 * 부팅 시 1회. 함수 주소·호출 키·텔레그램 자격 4종을 Vault 에 채운다.
 *
 * ★ **전부 아니면 전무다.** 텔레그램 자격이 없는데 URL·KEY 만 올리면 `check_daemon_alive()` 가
 *   stale 을 **claim 하고**(`stale_alerted_at` 소비) Edge Function 이 토큰을 못 찾아 실패한다 —
 *   **그 사이클 경보가 조용히 유실되고 다시 울리지 않는다.** 반대로 URL·KEY 를 아예 올리지
 *   않으면 `0007` 이 claim 을 되돌려(`:207-212`) 설정이 끝난 뒤 첫 주기에 울린다. 그래서
 *   **아무것도 올리지 않는 것**이 fail-closed 다 — 새 SQL 분기를 만들지 않고 기존 경로를 쓴다.
 *
 * 자격 판정은 `engine/notify/telegram.mjs::isConfigured()` 하나를 쓴다 — 정규식을 여기에
 * 또 한 벌 두면 갈라지고, 갈라지면 엔진이 보내는 채널과 감시자가 보내는 채널이 달라진다.
 *
 * @returns {{ configured: boolean, reason?: string }} 던지지 않는다.
 */
export async function configureWatchdog(cfg, { log = () => {} } = {}) {
  const state = invokeKeyState()
  if (state === 'too-short') {
    log(`⚠️ ${TOO_SHORT_HINT}`)
    return { configured: false, reason: TOO_SHORT_HINT }
  }
  if (state === 'unset') return { configured: false, reason: 'WATCHDOG_INVOKE_KEY 미설정 — 감시자 비활성' }
  const key = invokeKey()
  const url = functionUrl(cfg?.url)
  if (!url) return { configured: false, reason: 'SUPABASE_URL 없음' }

  if (!telegramConfigured()) {
    log(`⚠️ ${NO_TELEGRAM_HINT}`)
    return { configured: false, reason: NO_TELEGRAM_HINT }
  }
  const botToken = String(process.env.TELEGRAM_BOT_TOKEN ?? '').trim()
  const chatId = String(process.env.TELEGRAM_CHAT_ID ?? '').trim()

  try {
    // 🚨 **순서가 규칙의 일부다 — DB 가 발사 스위치로 보는 값(URL·KEY)을 마지막에 올린다.**
    //
    //   `check_daemon_alive()`(0007:205-212)는 **URL·KEY 둘만 보고** 발사할지 claim 을 되돌릴지
    //   정한다 — 텔레그램 자격은 **DB 에 노출조차 하지 않는 것이 설계**(§5.3-3)라 그쪽에서 볼
    //   방법이 없다. 그래서 URL·KEY 가 먼저 올라간 뒤 BOT/CHAT push 가 실패하면, DB 는
    //   "채널 준비됨" 으로 보고 `stale_alerted_at` 을 **claim 한 채** 발사한다 → Edge Function 이
    //   `telegram_not_configured` 로 실패 → **그 사이클 경보가 유실되고 다시 울리지 않는다.**
    //   이 순서면 어디서 실패해도 URL·KEY 가 아직 없어 `0007:207-212` 의 claim 되돌리기가 돌고,
    //   설정이 끝난 뒤 첫 주기에 울린다.
    //
    //   ⚠️ 이 순서가 실제로 의미를 갖는 이유는 **`0019` 의 Vault 정리가 URL·KEY 를 지우고 같은
    //   부팅이 다시 채우기** 때문이다(§5.3-6). 옛 값이 남아 있으면 순서가 무의미해진다.
    await rpc(cfg, 'watchdog_set_secret', { p_name: 'TELEGRAM_BOT_TOKEN', p_value: botToken })
    await rpc(cfg, 'watchdog_set_secret', { p_name: 'TELEGRAM_CHAT_ID', p_value: chatId })
    await rpc(cfg, 'watchdog_set_secret', { p_name: 'WATCHDOG_FUNCTION_URL', p_value: url })
    await rpc(cfg, 'watchdog_set_secret', { p_name: 'WATCHDOG_INVOKE_KEY', p_value: key })
  } catch (e) {
    // v7 미적용(함수 없음)·권한 오류 모두 여기로 온다. 감시자만 못 켜는 것이므로 계속 간다.
    //
    // ★ **사유를 그대로 흘리지 않는다.** rest.mjs 의 scrub 은 service_role 키만 가리는데,
    //   이 경로가 보내는 값은 봇 토큰·호출 키다. 호출부(index.mjs)가 이 문자열을 markLog 로
    //   daemon_logs 에 남기고 그것이 웹 로그 화면까지 간다 — 값이 실릴 경로를 찾지 못했더라도
    //   방어선은 값이 지나가는 쪽에 둔다.
    //   ⛔ `chat_id` 는 대상이 아니다 — 비밀이 아니고, 가리면 오설정 진단이 불가능해진다.
    const reason = scrubValues(e.message, [key, botToken])
    log(`⚠️ 감시자 설정 실패 (계속) — 경보가 나가지 않습니다: ${reason}`)
    return { configured: false, reason }
  }
  log(`감시자 설정 완료 — 하트비트 단절 시 ${FUNCTION_NAME} 으로 경보`)
  return { configured: true }
}
