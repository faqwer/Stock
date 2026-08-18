/**
 * 클라우드 감시자 설정 주입 (docs/WORK-2026-08-17-stage-5-failure-defense.md §④ S2)
 *
 * 감시자(`supabase/migrations/0007_daemon_watchdog.sql`)는 DB 안에서 혼자 도는 SQL 함수라
 * 자기가 호출할 Edge Function 주소도, 카톡 access_token 도 스스로 알 수 없다. **데몬이
 * 채워 준다.**
 *
 * - `WATCHDOG_FUNCTION_URL` — `SUPABASE_URL` 에서 파생. 사람이 옮겨 적을 값이 아니다.
 * - `WATCHDOG_INVOKE_KEY`   — `.env` 값. Edge Function 시크릿과 같은 값이어야 한다.
 * - `KAKAO_ACCESS_TOKEN`    — `engine/notify/kakao.mjs` 가 갱신할 때마다 밀어 넣는다.
 *
 * 이 배치가 지키는 것: **`.env` 가 SSOT 로 남는다**(§0 불변식 5). 사용자는 SQL Editor 에서
 * 시크릿을 손으로 만들지 않는다 — 값이 두 곳에 적히면 반드시 갈라진다.
 *
 * **감시자를 안 쓰면 아무것도 올라가지 않는다.** `WATCHDOG_INVOKE_KEY` 가 비어 있으면 이
 * 모듈 전체가 no-op 이다. 안 쓰는 기능 때문에 카톡 토큰이 클라우드로 올라갈 이유는 없다.
 *
 * **실패는 삼킨다.** 감시자 설정이 안 됐다고 매매가 멈추면 안 된다 — 미러 전체가 그 원칙
 * 위에 서 있다(§3.1).
 */

import { readJSON, statePath } from '../state.mjs'
import { readConfig, rpc } from './rest.mjs'

const FUNCTION_NAME = 'notify-daemon-stale'

/** 이 모듈이 push 하는 값들을 메시지에서 가린다. `rest.mjs` 의 scrubKey 와 같은 역할·다른 대상. */
function scrubValues(text, values) {
  let out = String(text ?? '')
  for (const v of values) {
    if (typeof v === 'string' && v.length >= 8) out = out.split(v).join('***')
  }
  return out
}

/**
 * 지금 유효한 카톡 access_token. 없거나 만료면 null.
 *
 * **`kakao.mjs` 를 import 하지 않고 토큰 파일을 직접 읽는다** — 그쪽이 이미 이 모듈을
 * import 하므로(갱신 훅) 서로 부르면 순환이 된다. 파일이 SSOT 라 읽기만으로 충분하다.
 */
function cachedAccessToken() {
  const c = readJSON(statePath('kakao-token.json'))
  const now = Math.floor(Date.now() / 1000)
  return c?.accessToken && (c.accessTokenExpiresAt ?? 0) - 60 > now ? c.accessToken : null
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
 * Edge Function 주소. `SUPABASE_URL` 에서 파생한다 — 프로젝트마다 다른 값을 마이그레이션
 * 파일에 하드코딩할 수 없고(모든 사용자가 같은 파일을 쓴다), 사용자에게 또 하나의 `.env`
 * 항목을 요구할 이유도 없다.
 */
export function functionUrl(supabaseUrl) {
  const base = String(supabaseUrl ?? '').trim().replace(/\/+$/, '')
  return base ? `${base}/functions/v1/${FUNCTION_NAME}` : null
}

/**
 * 부팅 시 1회. URL·호출 키를 Vault 에 채운다.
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

  // ★ **토큰도 여기서 한 번 올린다.** 갱신 훅(kakao.mjs)만 두면, 캐시된 토큰이 아직 유효한
  //   동안은 Vault 가 비어 있어 감시자가 경보를 못 보낸다 — 감시자를 처음 켠 직후가 정확히
  //   그 상태다. 부팅 시 1회 push 가 그 구멍을 메운다(둘은 서로를 보완한다).
  const token = cachedAccessToken()

  try {
    await rpc(cfg, 'watchdog_set_secret', { p_name: 'WATCHDOG_FUNCTION_URL', p_value: url })
    await rpc(cfg, 'watchdog_set_secret', { p_name: 'WATCHDOG_INVOKE_KEY', p_value: key })
    if (token) await rpc(cfg, 'watchdog_set_secret', { p_name: 'KAKAO_ACCESS_TOKEN', p_value: token })
  } catch (e) {
    // v7 미적용(함수 없음)·권한 오류 모두 여기로 온다. 감시자만 못 켜는 것이므로 계속 간다.
    //
    // ★ **사유를 그대로 흘리지 않는다.** rest.mjs 의 scrub 은 service_role 키만 가리는데,
    //   이 경로가 보내는 값은 카톡 access_token·호출 키다. 호출부(index.mjs)가 이 문자열을
    //   markLog 로 daemon_logs 에 남기고 그것이 웹 로그 화면까지 간다 — 값이 실릴 경로를
    //   찾지 못했더라도 방어선은 값이 지나가는 쪽에 둔다.
    const reason = scrubValues(e.message, [key, token])
    log(`⚠️ 감시자 설정 실패 (계속) — 경보가 나가지 않습니다: ${reason}`)
    return { configured: false, reason }
  }
  log(
    `감시자 설정 완료 — 하트비트 단절 시 ${FUNCTION_NAME} 으로 경보` +
      (token ? '' : ' (⚠️ 카톡 토큰이 아직 Vault 에 없습니다 — 다음 토큰 갱신 때 채워집니다)'),
  )
  return { configured: true, tokenPushed: !!token }
}

/**
 * 카톡 access_token 을 Vault 로 밀어 넣는다. `kakao.mjs` 가 토큰을 갱신할 때마다 호출한다.
 *
 * 데몬이 살아 있는 동안만 갱신되므로 **감시자의 유효 창구는 마지막 갱신 후 6시간**이다
 * (§0 불변식 12 — 수용된 리스크). 6시간을 넘겨 죽어 있으면 경보 발송이 401 로 실패한다.
 *
 * 미러 미설정·감시자 미사용·v7 미적용에서 전부 조용히 no-op 이다. **던지지 않는다** —
 * 카톡 발송 경로 위에 있으므로 여기서 던지면 알림이 통째로 막힌다.
 */
export async function pushKakaoAccessToken(token, env = process.env) {
  if (!invokeKey(env)) return { pushed: false, reason: '감시자 비활성' }
  if (!token) return { pushed: false, reason: '토큰 없음' }
  let cfg = null
  try {
    cfg = readConfig()
  } catch {
    return { pushed: false, reason: '미러 설정 오류' }
  }
  if (!cfg) return { pushed: false, reason: '미러 미설정' }
  try {
    await rpc(cfg, 'watchdog_set_secret', { p_name: 'KAKAO_ACCESS_TOKEN', p_value: token })
    return { pushed: true }
  } catch (e) {
    return { pushed: false, reason: scrubValues(e.message, [token]) }
  }
}
