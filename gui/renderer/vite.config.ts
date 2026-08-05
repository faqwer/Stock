import { resolve } from 'node:path'

import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// gui/package.json이 CJS(preload sandbox 제약)라 vite가 이 설정을 CJS로 번들한다 —
// import.meta.url 대신 __dirname을 쓴다(vite가 두 형식 모두에 주입해 준다).
const root = __dirname

export default defineConfig({
  root,
  // file:// 로 로드되므로(§E-3 loadFile) 자산 경로는 반드시 상대경로여야 한다.
  base: './',
  // 뷰 컴포넌트는 웹(frontend/src)의 것을 재사용한다. 의존 방향은 gui → frontend 단방향(§2).
  resolve: { alias: { '@shared': resolve(root, '..', '..', 'frontend', 'src') } },
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
})
