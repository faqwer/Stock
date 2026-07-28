/**
 * KIS OAuth 토큰 발급·캐시 (docs/ARCHITECTURE.md §5.1)
 *
 * scripts/get-price.mjs의 검증된 파일 캐시 로직을 공용 모듈로 추출한 것.
 * 토큰은 24h 유효 + 발급은 1분당 1회 제한(EGW00133)이므로 반드시 캐시가 필요하다.
 * 캐시 키는 baseUrl + appKey 앞부분(실전/모의 앱키 동시 사용 시 충돌 방지).
 */

import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'

const TOKEN_CACHE_FILE = join(tmpdir(), 'kis-token-cache.json')

export function kisConfig(overrides = {}) {
  const baseUrl = (overrides.baseUrl ?? process.env.KIS_BASE_URL ?? '').trim().replace(/\/$/, '')
  const appKey = (overrides.appKey ?? process.env.KIS_APP_KEY ?? '').trim()
  const appSecret = (overrides.appSecret ?? process.env.KIS_APP_SECRET ?? '').trim()
  if (!baseUrl || !appKey || !appSecret) {
    throw new Error('KIS 환경변수 누락: KIS_BASE_URL / KIS_APP_KEY / KIS_APP_SECRET')
  }
  return { baseUrl, appKey, appSecret, isVts: baseUrl.includes('openapivts') }
}

function cacheKey(config) {
  return `${config.baseUrl}|${config.appKey.slice(0, 8)}`
}

function readCached(key) {
  try {
    const all = JSON.parse(readFileSync(TOKEN_CACHE_FILE, 'utf8'))
    const entry = all?.[key]
    const now = Math.floor(Date.now() / 1000)
    if (entry?.accessToken && entry.expiresAt - 60 > now) return entry.accessToken
  } catch {
    /* 캐시 없음/파손 */
  }
  return null
}

function writeCached(key, accessToken, expiresAt) {
  let all = {}
  try {
    all = JSON.parse(readFileSync(TOKEN_CACHE_FILE, 'utf8')) ?? {}
  } catch {
    /* 신규 */
  }
  all[key] = { accessToken, expiresAt }
  try {
    writeFileSync(TOKEN_CACHE_FILE, JSON.stringify(all), { mode: 0o600 })
  } catch {
    /* 캐시 기록 실패는 치명적이지 않음 — 다음 호출에서 재발급 */
  }
}

export async function getToken(config = kisConfig()) {
  const key = cacheKey(config)
  const cached = readCached(key)
  if (cached) return cached

  const res = await fetch(`${config.baseUrl}/oauth2/tokenP`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'client_credentials',
      appkey: config.appKey,
      appsecret: config.appSecret,
    }),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    const hint = text.includes('EGW00133')
      ? ' — 토큰 발급은 1분당 1회 제한입니다. 약 1분 후 재시도하세요.'
      : ''
    throw new Error(`KIS 토큰 발급 실패 (${res.status}): ${text.slice(0, 200)}${hint}`)
  }
  const j = await res.json()
  if (!j?.access_token) throw new Error(`KIS 토큰 응답이 비어 있음: ${JSON.stringify(j).slice(0, 200)}`)
  const expiresIn = Number(j?.expires_in ?? 0)
  const expiresAt = Math.floor(Date.now() / 1000) + (expiresIn > 0 ? expiresIn : 86400)
  writeCached(key, j.access_token, expiresAt)
  return j.access_token
}

/** 조회·주문 공통 헤더. 주문은 추가로 hashkey 등이 필요할 수 있어 order.mjs가 확장한다. */
export function commonHeaders(config, token, trId) {
  return {
    authorization: `Bearer ${token}`,
    appkey: config.appKey,
    appsecret: config.appSecret,
    tr_id: trId,
    custtype: 'P',
    'content-type': 'application/json; charset=utf-8',
  }
}
