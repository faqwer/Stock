import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// gui/package.json이 CJS(preload sandbox 제약)라 vite가 이 설정을 CJS로 번들한다 —
// import.meta.url 대신 __dirname을 쓴다(vite가 두 형식 모두에 주입해 준다).
const root = __dirname

export default defineConfig({
  root,
  // file:// 로 로드되므로(§E-3 loadFile) 자산 경로는 반드시 상대경로여야 한다.
  base: './',
  // 뷰 컴포넌트·테마 토큰·정적 자산은 전부 gui/renderer 안에 있다(단계 2 S2a).
  // frontend/를 가리키던 @shared alias와 publicDir은 제거했다 — 웹은 Supabase 뷰어로
  // 재작성되므로(단계 2 S3) 두 트리는 더 이상 화면을 공유하지 않는다.
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
})
