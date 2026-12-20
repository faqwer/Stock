/**
 * KIS OAuth 토큰 발급·캐시 (docs/ARCHITECTURE.md §5.1)
 *
 * 토큰 캐시·발급의 유일한 구현이다(GJ · scripts/get-price.mjs 의 옛 사본을 걷어냈다 — ⛔ 사본 금지).
 * 토큰은 24h 유효 + 발급은 1분당 1회 제한(EGW00133)이므로 반드시 캐시가 필요하다.
 * 캐시 키는 baseUrl + appKey 앞부분(실전/모의 앱키 동시 사용 시 충돌 방지).
 */

import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import { httpTimeoutMs, timeoutMessage } from '../httpTimeout.mjs'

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

/**
 * 오류 본문에서 앱키·시크릿을 지운다(`mirror/rest.mjs` 의 `scrubKey` 와 같은 규약).
 * 길이가 짧은 값은 오탐이 크므로 건드리지 않는다.
 */
function scrubSecrets(text, config) {
  if (typeof text !== 'string') return ''
  let out = text
  for (const secret of [config?.appKey, config?.appSecret]) {
    if (typeof secret === 'string' && secret.length >= 8) out = out.split(secret).join('***')
  }
  return out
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

/**
 * 토큰 발급 1회 타임아웃 (E-5 · 2026-08-25).
 *
 * ★ **`getPrice` 와 같은 이유다.** 모든 KIS 조회가 이 함수를 거치므로, 여기가 매달리면
 *   시세 타임아웃을 넣어 둔 것이 무의미해진다 — 데몬 메인 루프가 그대로 정지하고
 *   하트비트·원격 STOP 까지 함께 멎는다.
 *
 * **8초인 이유:** POST + 인증이라 단순 조회보다 느릴 수 있고, 캐시가 있어 자주 부르지
 * 않는다(만료 시에만). 미러(`MIRROR_TIMEOUT_MS`)와 같은 값이다.
 */
const DEFAULT_AUTH_TIMEOUT_MS = 8_000

/**
 * 일시 오류 종료 코드 (BH R2) — 자식 스크립트가 **일시 장애로 끝났다**는 사실을 부모
 * (`premarket.mjs::runStage`)에 넘기는 유일한 통로다. 부모는 stderr 를 흘려보내므로(`inherit`)
 * 종료 코드 말고는 받을 것이 없고, 메시지를 파싱해 가르면 문구가 바뀌는 날 조용히 죽는다.
 * 75 = BSD `EX_TEMPFAIL`("다시 시도하면 될 수 있다") — 기존 `exit 1`·`exit 2`(sync-state 충돌)와 겹치지 않는다.
 * ⛔ 판정 사본을 스크립트마다 만들지 마라 — 정의는 여기 한 벌이다(`G-BH5 ⓒ`).
 */
export const EXIT_TRANSIENT = 75

/** 최상위 catch 의 종료 코드. 판정은 `transient === true` 엄격 비교 하나다(`BE` §4.1 규약). */
export function exitCodeFor(e) {
  return e?.transient === true ? EXIT_TRANSIENT : 1
}

/**
 * 토큰 발급 1분 1회 제한(`EGW00133`) 여부 — **서버 오류 코드 필드**의 동등 비교다(사람용 문구 아님).
 * 실물은 HTTP 403 + JSON `{"error_code":"EGW00133",…}`(2026-09-29 로그). 본문이 JSON 이 아니면 아니다.
 * 안내 문구(hint)와 일시 판정이 이 술어 하나를 함께 쓴다 — 두 벌이면 한쪽만 바뀐다.
 */
function isTokenRateLimited(status, text) {
  if (status !== 403) return false
  try {
    return JSON.parse(text)?.error_code === 'EGW00133'
  } catch {
    return false
  }
}

export async function getToken(config = kisConfig()) {
  const key = cacheKey(config)
  const cached = readCached(key)
  if (cached) return cached

  const timeoutMs = httpTimeoutMs('KIS_AUTH_TIMEOUT_MS', DEFAULT_AUTH_TIMEOUT_MS)
  let res
  try {
    res = await fetch(`${config.baseUrl}/oauth2/tokenP`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'client_credentials',
        appkey: config.appKey,
        appsecret: config.appSecret,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (e) {
    // 앱키·시크릿이 body 에 있으므로 **원본 예외를 그대로 흘리지 않는다**(timeoutMessage).
    // 무응답·네트워크 오류는 일시다(BH R1) — 다시 물으면 될 수 있다.
    const err = new Error(`KIS 토큰 발급 실패: ${timeoutMessage(e, timeoutMs)}`)
    err.transient = true
    throw err
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    const rateLimited = isTokenRateLimited(res.status, text)
    const hint = rateLimited ? ' — 토큰 발급은 1분당 1회 제한입니다. 약 1분 후 재시도하세요.' : ''
    // ★ **서버 본문을 그대로 싣지 않는다.** 요청 body 에 appkey·appsecret 이 들어가므로
    //   오류 응답이 그것을 되돌려줄 가능성을 배제할 수 없고(같은 이유로 notify/telegram.mjs 는
    //   client_id 가 오류 본문에 실려 오는 것을 실제로 관측했다), **이 메시지는 이제
    //   텔레그램 경보로도 나간다**(E-5 의 시세 연속 실패 알림 경로). 로그에서 stdout 을
    //   넘어 밖으로 나가는 문자열이라 검증 전에는 무해로 가정하지 않는다.
    const err = new Error(`KIS 토큰 발급 실패 (${res.status}): ${scrubSecrets(text, config).slice(0, 200)}${hint}`)
    // 5xx·발급 제한만 일시(BH R1). 그 밖 4xx 는 앱키·권한 문제라 다시 물어도 같다.
    if (res.status >= 500 || rateLimited) err.transient = true
    throw err
  }
  const j = await res.json()
  if (!j?.access_token) throw new Error(`KIS 토큰 응답이 비어 있음: ${JSON.stringify(j).slice(0, 200)}`)
  const expiresIn = Number(j?.expires_in ?? 0)
  const expiresAt = Math.floor(Date.now() / 1000) + (expiresIn > 0 ? expiresIn : 86400)
  writeCached(key, j.access_token, expiresAt)
  // GJ 규칙 6 — 6시간 이내 재요청은 KIS 가 기존 토큰을 그대로 돌려준다(공식 문서). 무효로 판정된
  //   그 토큰이면 다시 폐기하지 않는다(래치) — 결과는 만료까지 실패이고 E-5 연속 실패 경보가 알린다.
  if (invalidatedTokens.has(j.access_token)) {
    console.warn('[kis-auth] ⚠️ 재발급이 무효 판정된 같은 토큰을 돌려줌 — 만료까지 복구 불가')
  }
  return j.access_token
}

/**
 * 토큰 무효 응답 코드 → 한국어 라벨 (후보 GJ · 2026-12-20 모의 실측: 둘 다 HTTP 500).
 * ⛔ 사본 금지 — 코드 집합·라벨은 여기 1곳이다(데몬은 사건 객체의 라벨을 받아 쓴다).
 * ⛔ `EGW00133`(발급 제한)·`EGW00201`(호출 한도)을 넣지 마라 — 토큰과 무관하다.
 */
const TOKEN_INVALID_LABELS = {
  EGW00121: '유효하지 않은 토큰',
  EGW00123: '기간 만료 토큰',
}

/**
 * KIS 응답이 "토큰 무효" 인가. `body` = 원문 문자열 또는 파싱된 객체.
 * HTTP 상태를 보지 않고(200·4xx 로 와도 같다) `msg_cd` 동등 비교 하나만 한다 — ⛔ `msg1` 문구 파싱 금지.
 */
export function isTokenInvalidResponse(body) {
  let o = body
  if (typeof body === 'string') {
    try {
      o = JSON.parse(body)
    } catch {
      return false
    }
  }
  const code = o?.msg_cd
  return typeof code === 'string' && Object.hasOwn(TOKEN_INVALID_LABELS, code)
}

// 프로세스 내 래치 — 무효로 판정된 토큰. 토큰당 폐기 1회(= 재발급 루프 상한 · GJ 규칙 6).
// ⛔ 파일에 쓰지 마라 — 토큰 문자열은 메모리에만 둔다.
const invalidatedTokens = new Set()
// 데몬이 tick 경계에서 인출하는 사건 큐 `{ msgCd, label }` — 토큰 문자열은 싣지 않는다.
let tokenInvalidations = []

/**
 * KIS 오류 분기에서 부른다(후보 GJ). 무효 응답이면 이 토큰의 캐시 항목을 지워 **다음 `getToken`** 이
 * 새로 받게 한다. 반환 = 술어 결과(조회 경로는 이것으로 `transient` 를 단다 · 주문 경로는 달지 않는다).
 *
 * - ⛔ 여기서 재발급·원 요청 재시도를 하지 않는다(주문 POST 재전송 금지 · §6.2 멱등).
 * - 캐시 항목이 **그 토큰일 때만** 지운다 — 다른 프로세스가 이미 받아 둔 새 토큰을 지우지 않는다.
 * - 캐시 읽기·쓰기 실패는 삼킨다 — 호출부의 원래 오류가 묻히면 안 된다.
 */
export function noteTokenFailure(config, token, body) {
  if (!isTokenInvalidResponse(body)) return false
  if (invalidatedTokens.has(token)) return true
  invalidatedTokens.add(token)
  const msgCd = (typeof body === 'string' ? JSON.parse(body) : body).msg_cd
  const label = TOKEN_INVALID_LABELS[msgCd]
  let dropped = false
  try {
    const all = JSON.parse(readFileSync(TOKEN_CACHE_FILE, 'utf8'))
    const k = cacheKey(config)
    if (all && all[k]?.accessToken === token) {
      delete all[k]
      writeFileSync(TOKEN_CACHE_FILE, JSON.stringify(all), { mode: 0o600 })
      dropped = true
    }
  } catch {
    /* 캐시 없음·파손·쓰기 실패 — 삼킨다 */
  }
  // ⛔ 토큰 문자열(앞 몇 자도)을 싣지 마라 — 코드·라벨만.
  console.warn(`[kis-auth] ⚠️ KIS 토큰 무효 응답 ${label} (${msgCd}) — ${dropped ? '캐시 폐기 · 다음 조회에서 재발급' : '캐시는 이미 다른 토큰(폐기 생략)'}`)
  tokenInvalidations.push({ msgCd, label })
  return true
}

/** 사건 큐를 비우며 돌려준다(데몬 메인 루프 1곳 · GJ 규칙 8). */
export function takeTokenInvalidations() {
  const out = tokenInvalidations
  tokenInvalidations = []
  return out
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
