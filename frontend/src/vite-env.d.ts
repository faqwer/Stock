/// <reference types="vite/client" />

/**
 * 빌드 타임에 번들로 박히는 공개 상수만 선언한다(§11.2).
 *
 * ★ `VITE_SUPABASE_URL`·`VITE_SUPABASE_ANON_KEY`를 여기 추가하지 마라.
 *   사용자마다 자기 Supabase 프로젝트를 쓴다 — 연결 정보는 온보딩 시 주입만 허용한다(§4.2).
 */
interface ImportMetaEnv {
  readonly VITE_APP_MIN_DAEMON_VERSION?: string
  readonly VITE_APP_MIN_SCHEMA_VERSION?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
