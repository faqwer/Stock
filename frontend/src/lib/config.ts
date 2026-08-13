import { STORAGE_KEYS } from './constants'

/**
 * 연결 정보(Supabase URL + anon 키)의 저장·검증·QR 수신.
 *
 * **이 파일이 다루는 값은 anon 키까지다.** service_role 키는 어떤 경로로도 여기 들어오면
 * 안 되고(§4.2), `validateAnonKey`가 그것을 마지막으로 막는다.
 */

export interface Connection {
  url: string
  anon: string
}

/** GUI `envFile.ts`의 `SUPABASE_URL` 검증과 같은 규칙이다 — 양쪽이 갈리면 QR이 통과시킨 값을 웹이 거부한다. */
const URL_RE = /^https:\/\/[^\s/]+$/

/** 끝 슬래시는 저장 시점에 떨군다(`engine/kis/auth.mjs`·`envFile.ts`와 같은 정규화). */
function normalizeUrl(v: string): string {
  return v.trim().replace(/\/+$/, '')
}

/**
 * Supabase 키의 역할 판별. `gui/main/envFile.ts:127`의 `supabaseKeyRole`을 브라우저로 옮긴 것이다
 * (`Buffer` → `atob`). **서명은 검증하지 않는다** — 오설정 감지가 목적이다.
 *
 * @returns 'service_role' | 'anon' | null(판별 불가 — 형식이 바뀌었을 수 있다)
 */
export function supabaseKeyRole(value: string): 'service_role' | 'anon' | null {
  if (value.startsWith('sb_secret_')) return 'service_role'
  if (value.startsWith('sb_publishable_')) return 'anon'
  const parts = value.split('.')
  if (parts.length !== 3) return null
  try {
    const role = JSON.parse(decodeBase64Url(parts[1]))?.role
    return role === 'service_role' || role === 'anon' ? role : null
  } catch {
    return null
  }
}

/** 통과면 null, 실패면 사용자에게 보일 사유. */
export function validateUrl(raw: string): string | null {
  const v = normalizeUrl(raw)
  if (v === '') return 'Supabase URL을 입력하세요.'
  return URL_RE.test(v)
    ? null
    : 'URL 형식이 올바르지 않습니다 — https://<프로젝트ref>.supabase.co 형식이어야 합니다.'
}

/**
 * 통과면 null, 실패면 **저장을 거부할** 사유.
 *
 * ★ service_role 키가 브라우저 `localStorage`에 들어가면 그 자체로 대참사다(§4.4).
 *   되돌리는 방법은 세션 종료가 아니라 Supabase Dashboard의 키 회전뿐이다 — 여기서 막는다.
 */
export function validateAnonKey(raw: string): string | null {
  const v = raw.trim()
  if (v === '') return 'anon 키를 입력하세요.'
  if (supabaseKeyRole(v) === 'service_role') {
    return 'service_role(DB 전권) 키가 들어왔습니다. anon 키가 필요합니다 — Project Settings → API 의 anon/public 항목을 복사하세요. 이 값은 브라우저에 저장되므로 service_role 키라면 데이터베이스 전체가 열립니다.'
  }
  return null
}

/**
 * 저장은 되지만 알려야 하는 것. `envFile.ts:183`의 fail-closed 경고와 같은 판단이다 —
 * **판별되지 않은 키도 경고한다.** 형식이 바뀌어 판별이 null로 떨어지면 미검출 service_role
 * 키가 그대로 저장되는데, 회수 수단이 없는 방향이 그쪽이다.
 */
export function warnAnonKey(raw: string): string | null {
  const v = raw.trim()
  if (v === '' || supabaseKeyRole(v) === 'anon') return null
  return 'anon 키로 확인되지 않았습니다. Project Settings → API 의 anon/public 항목이 맞는지 확인하세요.'
}

/** 저장된 연결 정보. 둘 중 하나라도 없으면 null(온보딩으로 돌린다). */
export function loadConnection(): Connection | null {
  try {
    const url = localStorage.getItem(STORAGE_KEYS.SUPABASE_URL)
    const anon = localStorage.getItem(STORAGE_KEYS.SUPABASE_ANON)
    return url && anon ? { url, anon } : null
  } catch {
    return null
  }
}

/** 검증을 통과한 값만 부른다 — 이 함수는 다시 검증하지 않는다. */
export function saveConnection(conn: Connection): void {
  localStorage.setItem(STORAGE_KEYS.SUPABASE_URL, normalizeUrl(conn.url))
  localStorage.setItem(STORAGE_KEYS.SUPABASE_ANON, conn.anon.trim())
}

export function clearConnection(): void {
  localStorage.removeItem(STORAGE_KEYS.SUPABASE_URL)
  localStorage.removeItem(STORAGE_KEYS.SUPABASE_ANON)
}

/**
 * QR로 넘어온 fragment를 소비한다(§4.1).
 *
 * payload 형식: `<웹앱주소>#url=<base64url(URL)>&anon=<base64url(anon키)>`
 *
 * - **fragment를 쓰는 이유:** 쿼리(`?`)는 서버 로그·referer에 남지만 fragment는 서버로 전송되지 않는다.
 * - **소비 즉시 제거한다** — 브라우저 히스토리·URL 공유로 새는 경로를 닫는다.
 * - **`url`·`anon`이 둘 다 있을 때만 건드린다.** 매직링크 콜백도 fragment를 쓰므로
 *   (`#access_token=...`), 여기서 조건 없이 fragment를 지우면 세션 확립이 죽는다.
 *
 * `invalid`를 따로 두는 이유: 값이 깨진 QR을 조용히 버리면 사용자는 스캔이 무시된 이유를
 * 알 길이 없다 — 온보딩 화면이 사유를 보여준다.
 */
export type QrResult =
  | { kind: 'none' }
  | { kind: 'ok'; conn: Connection }
  | { kind: 'invalid'; reason: string }

export function consumeQrFragment(): QrResult {
  const hash = window.location.hash.replace(/^#/, '')
  if (hash === '') return { kind: 'none' }

  const params = new URLSearchParams(hash)
  const rawUrl = params.get('url')
  const rawAnon = params.get('anon')
  if (!rawUrl || !rawAnon) return { kind: 'none' }

  // 여기서부터는 QR payload가 확실하다 — 값이 깨졌더라도 fragment는 지운다.
  stripFragment()

  let conn: Connection
  try {
    conn = { url: normalizeUrl(decodeBase64Url(rawUrl)), anon: decodeBase64Url(rawAnon).trim() }
  } catch {
    return { kind: 'invalid', reason: '인코딩이 깨졌습니다.' }
  }
  const reason = validateUrl(conn.url) ?? validateAnonKey(conn.anon)
  return reason === null ? { kind: 'ok', conn } : { kind: 'invalid', reason }
}

/**
 * 매직링크가 실패해 돌아온 경우 fragment에 실리는 오류를 꺼낸다(§4.4 "콜백 세션 확립 실패").
 *
 * **Supabase 클라이언트를 만들기 전에 불러야 한다** — `detectSessionInUrl`이 같은 fragment를
 * 먼저 지우면 사용자는 아무 설명 없이 온보딩 화면만 다시 보게 된다.
 */
export function consumeAuthError(): string | null {
  const hash = window.location.hash.replace(/^#/, '')
  if (hash === '') return null
  const params = new URLSearchParams(hash)
  const code = params.get('error')
  if (!code) return null
  stripFragment()
  const desc = params.get('error_description')
  const raw = desc ? `${desc} (${code})` : code
  return `${raw}${explainCallbackError(raw)}`
}

/**
 * 콜백 오류 원문에 **다음에 뭘 할지**를 덧붙인다(§8.2.1 미해결 1건).
 *
 * **원문은 그대로 앞에 남긴다** — `explainOtpError`(발송 실패 쪽)와 같은 방침이다. 우리가
 * 분류를 틀려도 사용자가 원인을 볼 수 있어야 한다.
 *
 * S10 실측(2026-08-13)에서 "Email link is invalid or has expired"가 났고 재요청으로 풀렸다.
 * 원인은 옛 메일의 링크를 누른 것으로 추정된다 — **새 OTP를 발급하면 이전 것이 즉시 무효가
 * 된다.** 문구만 보면 시간 만료로 읽히므로 사용자가 링크를 다시 받는 대신 원인을 엉뚱한 데서
 * 찾는다. 흔한 경로라 여기서 닫는다.
 */
function explainCallbackError(raw: string): string {
  if (/expired|invalid|otp/i.test(raw)) {
    return ' — 링크를 여러 번 요청했다면 가장 마지막 메일의 링크만 유효합니다(새 링크가 이전 링크를 무효로 만듭니다). 마지막 메일인데도 같은 오류가 나면 Authentication → Users 에 이메일이 등록돼 있는지 확인하세요.'
  }
  return ''
}

/** fragment만 지운다 — 경로·쿼리와 히스토리 스택은 건드리지 않는다. */
function stripFragment(): void {
  const { pathname, search } = window.location
  window.history.replaceState(null, '', `${pathname}${search}`)
}

/** base64url → 문자열. QR 스캐너의 특수문자 파싱 오차를 피하려고 인코딩해 실어보낸다(§4.1). */
function decodeBase64Url(v: string): string {
  const b64 = v.replace(/-/g, '+').replace(/_/g, '/')
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
  const bin = atob(padded)
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}
