/**
 * 웹 뷰어의 고정 값. 시크릿은 하나도 없다.
 *
 * 단계 2 — WORK-2026-08-11-mobile-web-viewer.md
 */

/**
 * 운영규칙 9(모든 산출물에 면책 문구).
 *
 * ★ 원문 그대로다 — `scripts/settle-day.mjs`의 스냅샷 `disclaimer` 값을 백업본을 거쳐
 *   이관했다(§6.1.1). 백업(`docs/legacy-frontend-assets/`)은 이관 확인 후 삭제했다.
 *   **임의로 바꾸지 마라.** 스냅샷 뷰어가 폐기되며 문구의 원 소스(`settle-day.mjs`)와
 *   소비자가 갈렸고, 웹은 이 상수를 자기 사본으로 보유한다.
 */
export const DISCLAIMER_TEXT = '본 정보는 자동매매 시스템의 스냅샷으로 투자 자문이 아닙니다.'

/** 앱 표시명. `index.html`의 `<title>`과 맞춘다. */
export const APP_NAME = '자동매매 모니터'

/**
 * localStorage 키.
 *
 * ★ `THEME`는 `index.html`의 FOUC 방지 인라인 스크립트가 **같은 문자열을 하드코딩**한다
 *   (번들 로드 전에 실행되므로 import가 불가능하다). 바꾸면 양쪽을 함께 고친다(§6.2).
 */
export const STORAGE_KEYS = {
  THEME: 'stock-viewer:theme',
  SUPABASE_URL: 'stock-viewer:supabase-url',
  SUPABASE_ANON: 'stock-viewer:supabase-anon',
} as const

/**
 * 버전 스큐 배너의 기준(§7·§8.2). 공개 상수라 번들에 박혀도 무해하다.
 *
 * - 데몬: `engine/version.mjs`의 `DAEMON_VERSION`(semver 문자열)과 비교한다.
 * - 스키마: **6**이다. v6(strategies·settings + positions.strategy_key FK +
 *   daemon_heartbeat.active_strategy_key)는 웹 StatusBar 가 활성 전략 이름을 표시하는 데 쓴다
 *   (단계 4 S3). v6 미달이면 배너 + 원격 STOP 비활성이 필요하다 —
 *   v5(daemon_commands)는 v6 안에 포함된다.
 */
export const MIN_DAEMON_VERSION = import.meta.env.VITE_APP_MIN_DAEMON_VERSION || '1.0.0'

/**
 * ★ `??`가 아니라 유한수 검사다. Vercel에 키가 **빈 값으로** 등록되면 `''`은 undefined가
 *   아니라 `Number('')` → 0이 되고, 배너 판정이 영원히 침묵한다(fail-open).
 */
export const MIN_SCHEMA_VERSION = (() => {
  const n = Number(import.meta.env.VITE_APP_MIN_SCHEMA_VERSION)
  // **v9(포착가·현재가)를 이유로 올리지 않는다.** 이 값은 배너뿐 아니라 원격 STOP 버튼도
  // 잠그는데(Main.tsx → DaemonStopControl), 표시 전용 기능 때문에 안전장치를 끄는 것은
  // 맞바꿈이 성립하지 않는다. 컬럼이 없으면 화면이 `—` 로 열화하면 그만이다.
  return Number.isFinite(n) && n > 0 ? n : 6
})()

/** 사용자가 자기 Supabase 프로젝트에 등록해야 하는 Redirect URL 안내(§4.3). */
export const SUPABASE_REDIRECT_HINT =
  'Supabase Dashboard → Authentication → URL Configuration → Redirect URLs'
