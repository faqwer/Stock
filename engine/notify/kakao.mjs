/**
 * 카카오톡 "나에게 보내기" (docs/ARCHITECTURE.md §7)
 *
 * - access_token 6h → 장중 반드시 만료. 자동 갱신 필수.
 * - state/kakao-token.json 이 SSOT. .env 값은 최초 부트스트랩용.
 * - refresh 응답에 새 refresh_token이 오면 덮어써 보관(1개월 미만이면 자동 재발급).
 * - **전송 실패가 매매를 막지 않는다.** best-effort — 실패 시 logs/kakao.log에 기록.
 * - 토큰 미설정(.env 플레이스홀더 포함) 시 조용히 건너뛴다 — 네트워크 호출도 하지 않는다.
 */

import { appendFileSync, mkdirSync } from 'node:fs'

import { kstParts } from '../calendar.mjs'
import { httpTimeoutMs, timeoutMessage } from '../httpTimeout.mjs'
import { pushKakaoAccessToken } from '../mirror/watchdog.mjs'
import { logsPath } from '../paths.mjs'
import { readJSON, statePath, writeJSON } from '../state.mjs'

/**
 * 카카오 API 1회 타임아웃 (E-5 · 2026-08-25).
 *
 * ★ **알림 경로인데도 데몬을 멈출 수 있다.** 기동 시 잔고 대조가 `await notify(...)` 하므로,
 *   카카오가 응답하지 않으면 **데몬이 감시를 시작하기도 전에 멈춘다.** 장중 알림은 대부분
 *   `notifySafe`(무-await)라 무해하지만, 그 경로 하나가 hang 을 만든다.
 *   자세한 사정은 `engine/httpTimeout.mjs` 주석.
 *
 * **8초인 이유:** 외부 서비스라 KIS 보다 느릴 수 있고, 실패해도 매매에 영향이 없다
 * (best-effort). 그래도 무한 대기는 만들지 않는다.
 */
const DEFAULT_KAKAO_TIMEOUT_MS = 8_000

const LOG_FILE = logsPath('kakao.log')
const TOKEN_FILE = statePath('kakao-token.json')

// 카카오 토큰·앱키는 URL-safe base64 계열이다. .env.example의 한글 플레이스홀더가
// 남아 있으면 여기서 걸러진다(비ASCII → 무효).
const TOKEN_RE = /^[A-Za-z0-9._-]{10,}$/
const validToken = (v) => TOKEN_RE.test(String(v ?? '').trim())

/**
 * 발송에 필요한 자격증명이 갖춰졌는지. state 파일의 refresh_token이 우선이고,
 * 없으면 .env의 부트스트랩 값을 본다.
 */
export function isConfigured() {
  if (!validToken(process.env.KAKAO_REST_API_KEY)) return false
  return validToken(readJSON(TOKEN_FILE)?.refreshToken) || validToken(process.env.KAKAO_REFRESH_TOKEN)
}

async function getAccessToken() {
  const cached = readJSON(TOKEN_FILE)
  const now = Math.floor(Date.now() / 1000)
  if (cached?.accessToken && (cached.accessTokenExpiresAt ?? 0) - 60 > now) {
    return cached.accessToken
  }
  const refreshToken = validToken(cached?.refreshToken)
    ? cached.refreshToken
    : process.env.KAKAO_REFRESH_TOKEN
  return await refresh(refreshToken, cached)
}

async function refresh(refreshToken, prevState) {
  if (!validToken(refreshToken))
    throw new Error('KAKAO_REFRESH_TOKEN 없음 — .env 또는 state/kakao-token.json 확인')
  const key = (process.env.KAKAO_REST_API_KEY ?? '').trim()
  if (!validToken(key)) throw new Error('KAKAO_REST_API_KEY 없음')

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: key,
    refresh_token: refreshToken,
  })
  const timeoutMs = httpTimeoutMs('KAKAO_TIMEOUT_MS', DEFAULT_KAKAO_TIMEOUT_MS)
  let res
  try {
    res = await fetch('https://kauth.kakao.com/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (e) {
    // body 에 client_id·refresh_token 이 들어간다 — 원본 예외를 그대로 흘리지 않는다.
    throw new Error(`카카오 토큰 갱신 실패: ${timeoutMessage(e, timeoutMs)}`)
  }
  const text = await res.text()
  let j = {}
  try {
    j = text ? JSON.parse(text) : {}
  } catch {
    /* non-JSON */
  }
  if (!res.ok || !j.access_token) {
    // 카카오는 오류 본문에 client_id(앱키)를 그대로 담아 준다. 이 예외 메시지는
    // logs/kakao.log에 기록되므로 앱키를 마스킹한 뒤 던진다.
    throw new Error(`카카오 토큰 갱신 실패 (${res.status}): ${maskSecrets(text).slice(0, 200)}`)
  }
  const now = Math.floor(Date.now() / 1000)
  const newState = {
    accessToken: j.access_token,
    accessTokenExpiresAt: now + Number(j.expires_in ?? 21600),
    refreshToken: j.refresh_token ?? refreshToken,
    refreshTokenExpiresAt: j.refresh_token_expires_in
      ? now + Number(j.refresh_token_expires_in)
      : (prevState?.refreshTokenExpiresAt ?? null),
  }
  writeJSON(TOKEN_FILE, newState)

  // 클라우드 감시자(단계 5)가 데몬 없이 카톡을 보내려면 이 토큰이 Vault 에 있어야 한다.
  // **데몬이 살아 있을 때만 갱신된다** — 6시간 넘게 죽어 있으면 경보 발송이 만료로 실패한다
  // (§0 불변식 12, 수용된 리스크). 감시자를 안 쓰면 no-op 이고, 실패해도 알림을 막지 않는다.
  const pushed = await pushKakaoAccessToken(newState.accessToken)
  if (pushed.pushed === false && pushed.reason && !/비활성|미설정/.test(pushed.reason)) {
    logKakao(`watchdog token push 실패(무시): ${pushed.reason}`)
  }

  return newState.accessToken
}

/**
 * 텍스트 메시지 1건 발송. 실패해도 예외를 throw하지 않고 { ok: false } 반환.
 * @param text 본문 (자동으로 1000자 트림)
 * @param link 상세로 보낼 링크 (선택). 미지정 시 대시보드 기본 URL
 */
export async function sendText(text, { link } = {}) {
  if (!isConfigured()) {
    warnUnconfiguredOnce()
    return { ok: false, skipped: true, reason: 'kakao-not-configured' }
  }
  const safeText = String(text ?? '').slice(0, 1000)
  const linkObj = link ?? {
    web_url: 'https://localhost:3000',
    mobile_web_url: 'https://localhost:3000',
  }
  try {
    const token = await getAccessToken()
    const template = { object_type: 'text', text: safeText, link: linkObj }
    const body = new URLSearchParams({ template_object: JSON.stringify(template) })
    const res = await fetch('https://kapi.kakao.com/v2/api/talk/memo/default/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'content-type': 'application/x-www-form-urlencoded;charset=utf-8',
      },
      body,
      // 실패는 아래 catch 가 로그로 접는다(best-effort) — 여기서는 **매달리지 않는 것**만 본다.
      signal: AbortSignal.timeout(httpTimeoutMs('KAKAO_TIMEOUT_MS', DEFAULT_KAKAO_TIMEOUT_MS)),
    })
    const j = await res.json().catch(() => ({}))
    if (!res.ok || j.result_code !== 0) {
      logKakao(`send failed ${res.status}: ${JSON.stringify(j).slice(0, 300)}`)
      return { ok: false, status: res.status, response: j }
    }
    return { ok: true }
  } catch (e) {
    logKakao(`send exception: ${e instanceof Error ? e.message : String(e)}`)
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/**
 * 차단성 경보 1건 — **하루 1회** (스펙 ④ §6.1 fallback · §11.5 rollover 로드 실패).
 *
 * fail-closed 로 접힌 사실을 사용자에게 알리는 축이다. 호출부가 매 tick 돌 수 있으므로 마커
 * 파일(`state/notif-<marker>-<KST 날짜>.json`)로 그날 첫 발화만 보낸다 — 이후는 호출자 로그만
 * 남는다. **마커를 보내기 전에 쓴다**: 발송이 느릴 때 다음 tick 이 중복 발화하는 것을 막는 쪽이,
 * best-effort 알림 1건을 잃는 것보다 낫다(카톡 폭주는 그 자체로 경보를 못 보게 만든다).
 *
 * **전송 실패가 매매를 막지 않는다** — 예외를 삼키고 `{ ok: false }` 를 준다. 호출자는 `await`
 * 없이 불러도 된다(`notifySafe` 와 같은 패턴).
 *
 * @param {{title: string, cause: string, guide?: string, marker: string}} p
 *        `marker` 는 마커 파일 이름 조각이다(경보 축마다 다른 값 · 호출자가 소유).
 */
export async function notifyKakaoBlock({ title, cause, guide, marker }) {
  try {
    const p = kstParts()
    const date = `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
    const file = statePath(`notif-${marker}-${date}.json`)
    if (readJSON(file)) return { ok: false, skipped: true, reason: 'rate-limited-daily' }
    writeJSON(file, { marker, title, cause, at: new Date().toISOString() })
    const body = `🚫 ${title}\n원인: ${cause}` + (guide ? `\n조치: ${guide}` : '')
    return await sendText(body)
  } catch (e) {
    logKakao(`notifyKakaoBlock 실패(무시): ${e instanceof Error ? e.message : String(e)}`)
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** 로그·예외 메시지에 실릴 응답 본문에서 앱키·토큰을 가린다. 앞 4자만 남긴다. */
function maskSecrets(text) {
  let out = String(text ?? '')
  for (const secret of [process.env.KAKAO_REST_API_KEY, process.env.KAKAO_REFRESH_TOKEN]) {
    const s = (secret ?? '').trim()
    if (s.length >= 8) out = out.split(s).join(`${s.slice(0, 4)}***`)
  }
  // .env 값과 다른 키가 응답에 실려 오는 경우(오설정·구키)까지 가린다.
  return out.replace(/(client_id\s*\[)([^\]]{8,})(\])/gi, (_, a, id, c) => `${a}${id.slice(0, 4)}***${c}`)
}

// 미설정 상태에서 장중 알림이 수십 건 발생해도 로그는 프로세스당 1줄만 남긴다.
let warnedUnconfigured = false
function warnUnconfiguredOnce() {
  if (warnedUnconfigured) return
  warnedUnconfigured = true
  logKakao('skip: 카카오 토큰 미설정 — 이 프로세스에서 알림을 보내지 않습니다')
}

function logKakao(msg) {
  try {
    mkdirSync(logsPath(), { recursive: true })
    appendFileSync(LOG_FILE, `${new Date().toISOString()} ${msg}\n`)
  } catch {
    /* 로깅 실패도 무시 — 매매가 우선 */
  }
}
