/**
 * 카카오톡 "나에게 보내기" (docs/ARCHITECTURE.md §7)
 *
 * - access_token 6h → 장중 반드시 만료. 자동 갱신 필수.
 * - state/kakao-token.json 이 SSOT. .env 값은 최초 부트스트랩용.
 * - refresh 응답에 새 refresh_token이 오면 덮어써 보관(1개월 미만이면 자동 재발급).
 * - **전송 실패가 매매를 막지 않는다.** best-effort — 실패 시 logs/kakao.log에 기록.
 */

import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { readJSON, statePath, writeJSON } from '../state.mjs'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const LOG_DIR = join(ROOT, 'logs')
const TOKEN_FILE = statePath('kakao-token.json')

async function getAccessToken() {
  const cached = readJSON(TOKEN_FILE)
  const now = Math.floor(Date.now() / 1000)
  if (cached?.accessToken && (cached.accessTokenExpiresAt ?? 0) - 60 > now) {
    return cached.accessToken
  }
  const refreshToken = cached?.refreshToken ?? process.env.KAKAO_REFRESH_TOKEN
  return await refresh(refreshToken, cached)
}

async function refresh(refreshToken, prevState) {
  if (!refreshToken) throw new Error('KAKAO_REFRESH_TOKEN 없음 — .env 또는 state/kakao-token.json 확인')
  const key = (process.env.KAKAO_REST_API_KEY ?? '').trim()
  if (!key) throw new Error('KAKAO_REST_API_KEY 없음')

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: key,
    refresh_token: refreshToken,
  })
  const res = await fetch('https://kauth.kakao.com/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  })
  const text = await res.text()
  let j = {}
  try {
    j = text ? JSON.parse(text) : {}
  } catch {
    /* non-JSON */
  }
  if (!res.ok || !j.access_token) {
    throw new Error(`카카오 토큰 갱신 실패 (${res.status}): ${text.slice(0, 200)}`)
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
  return newState.accessToken
}

/**
 * 텍스트 메시지 1건 발송. 실패해도 예외를 throw하지 않고 { ok: false } 반환.
 * @param text 본문 (자동으로 1000자 트림)
 * @param link 상세로 보낼 링크 (선택). 미지정 시 대시보드 기본 URL
 */
export async function sendText(text, { link } = {}) {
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

function logKakao(msg) {
  try {
    mkdirSync(LOG_DIR, { recursive: true })
    appendFileSync(join(LOG_DIR, 'kakao.log'), `${new Date().toISOString()} ${msg}\n`)
  } catch {
    /* 로깅 실패도 무시 — 매매가 우선 */
  }
}
