import { supabaseKeyRole, valueOf } from './envFile'

/**
 * 모바일 온보딩 QR payload 생성 (SystemDesign 단계 2 §4.1).
 *
 * **이 파일은 순수하다 — electron도 fs도 import하지 않는다.** `.env` 텍스트를 받아 문자열을
 * 돌려줄 뿐이다. IPC 등록은 `settings.ts`가 하고, 여기는 `scripts/test-env-config.mjs`가
 * 직접 부를 수 있어야 한다(electron을 import하는 모듈은 순수 node에서 로드되지 않는다).
 *
 * **payload에 들어가는 것은 anon 키까지다.** `SUPABASE_SERVICE_ROLE_KEY`는 어떤 경로로도
 * 여기 들어오지 않는다 — 이 파일은 그 키를 읽지조차 않는다.
 */

/**
 * 공용 웹 뷰어 주소 (2026-08-13 사용자 결정 — 전원이 같은 배포를 쓴다).
 *
 * **`.env`의 `WEB_APP_URL`이 있으면 그쪽이 이긴다.** 자기 Vercel로 옮길 자유를 남긴다.
 *
 * 왜 기본값을 두는가: 어차피 모두가 같은 값을 넣는데 손으로 입력하게 하면 오타가 난다.
 * 그리고 오타의 증상은 "매직링크가 실패한다"로만 나타나 원인을 찾기 어렵다(§4.4).
 *
 * ★ **데이터 격리는 이 주소가 아니라 각자의 Supabase 프로젝트가 만든다.** 같은 껍데기를 열어도
 *   브라우저마다 `localStorage`의 연결 정보가 다르고, RLS와 매직링크가 각자 프로젝트에서
 *   판정한다. 주소를 공유한다고 데이터가 섞이지 않는다.
 */
export const DEFAULT_WEB_APP_URL = 'https://stock-faqwer.vercel.app'

export interface QrPayloadOk {
  ok: true
  /** QR에 실을 문자열. `<웹앱주소>/#url=<b64url>&anon=<b64url>` */
  payload: string
  /** 사용자가 Supabase Redirect URLs에 등록할 값 — **끝 슬래시 포함**(§4.1 체크리스트 1). */
  redirectUrl: string
}

export interface QrPayloadFail {
  ok: false
  /** 사용자에게 그대로 보일 사유. **값을 넣지 않는다.** */
  reason: string
  /** 비어 있는 `.env` 키 이름. 화면이 "설정으로 이동"을 안내하는 데 쓴다. */
  missing: string[]
}

export type QrPayloadResult = QrPayloadOk | QrPayloadFail

/**
 * base64url. QR 스캐너의 특수문자 파싱 오차를 피한다(§4.1).
 * 웹의 `decodeBase64Url`(padding 보충 후 `atob`)과 짝이다.
 */
function base64url(v: string): string {
  return Buffer.from(v, 'utf8').toString('base64url')
}

/** 끝 슬래시를 정규화한다. Supabase의 Redirect URL 매칭은 glob이라 슬래시 하나가 결과를 가른다. */
function normalizeBase(v: string): string {
  return v.trim().replace(/\/+$/, '')
}

/**
 * `.env` 텍스트에서 QR payload를 만든다.
 *
 * **Supabase URL과 anon 키는 반드시 있어야 한다**(§4.1). 없으면 QR을 만들지 않는다 — 반쪽
 * payload를 스캔하면 모바일이 "값이 깨졌다"만 말하게 되고, 사용자는 PC와 폰을 오가며 원인을
 * 찾게 된다. 웹 앱 주소만 기본값이 있다(`DEFAULT_WEB_APP_URL`).
 *
 * ★ **anon 칸의 service_role 키를 여기서 한 번 더 막는다.** `settings.ts`가 저장 시점에
 *   거부하지만(§4.4), 그 검사가 붙기 전에 저장된 `.env`나 손으로 편집한 파일이 남아 있을 수
 *   있다. **QR로 나간 뒤에는 되돌릴 방법이 없다** — 세션 종료가 아니라 Supabase 대시보드에서
 *   키를 회전시켜야 한다. 발급 직전이 마지막 관문이다.
 */
export function buildQrPayload(envText: string | null): QrPayloadResult {
  const text = envText ?? ''
  // 빈 값이면 기본 배포를 쓴다. `.env`에 값이 있으면 그쪽이 이긴다.
  const configured = normalizeBase(valueOf(text, 'WEB_APP_URL') ?? '')
  const webAppUrl = configured === '' ? normalizeBase(DEFAULT_WEB_APP_URL) : configured
  const supabaseUrl = normalizeBase(valueOf(text, 'SUPABASE_URL') ?? '')
  const anonKey = (valueOf(text, 'SUPABASE_ANON_KEY') ?? '').trim()

  const missing: string[] = []
  if (supabaseUrl === '') missing.push('SUPABASE_URL')
  if (anonKey === '') missing.push('SUPABASE_ANON_KEY')
  if (missing.length > 0) {
    return {
      ok: false,
      reason: '모바일 조회에 필요한 설정이 비어 있습니다. 설정 화면에서 채우세요.',
      missing,
    }
  }

  // http를 허용하면 anon 키가 평문으로 흐르고, 매직링크 Redirect URL도 https만 실용적이다.
  //
  // ★ **`#`와 `?`를 반드시 막는다.** 주소에 fragment가 이미 붙어 있으면(`https://host/#x`)
  //   payload가 `…/#x/#url=…`이 되고, 웹의 `URLSearchParams`는 첫 키를 `x/#url`로 읽는다 —
  //   `get('url')`이 null이라 `consumeQrFragment`가 QR을 못 알아보고 조용히 지나간다.
  //   증상은 "스캔했는데 아무 일도 안 일어난다"뿐이라 원인 추적이 가장 어려운 부류다.
  if (!/^https:\/\/[^\s/#?]+(\/[^\s#?]*)?$/.test(webAppUrl)) {
    return {
      ok: false,
      reason:
        '웹 앱 주소: https:// 로 시작하고 ? 나 # 이 없는 주소여야 합니다 (예: https://your-app.vercel.app).',
      missing: ['WEB_APP_URL'],
    }
  }

  if (supabaseKeyRole(anonKey) === 'service_role') {
    return {
      ok: false,
      reason:
        'anon 키 칸에 service_role(DB 전권) 키가 들어 있습니다. QR을 만들지 않습니다 — 이 키가 브라우저로 나가면 데이터베이스 전체가 열립니다. 설정에서 anon/public 키로 바꾸세요.',
      missing: ['SUPABASE_ANON_KEY'],
    }
  }

  // 키 이름 `url`·`anon`은 웹의 `lib/config.ts:consumeQrFragment`가 읽는 이름이다.
  // **양쪽이 같아야 한다** — 바꾸면 모바일이 fragment를 못 알아보고 QR이 조용히 죽는다.
  const fragment = `url=${base64url(supabaseUrl)}&anon=${base64url(anonKey)}`
  return {
    ok: true,
    payload: `${webAppUrl}/#${fragment}`,
    redirectUrl: `${webAppUrl}/`,
  }
}
