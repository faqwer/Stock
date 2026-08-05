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
  // frontend/public(favicon·icons·state/snapshot.json)을 그대로 번들에 포함한다 —
  // @shared/hooks/useSnapshot이 원본 그대로 fetch('state/snapshot.json')을 쓰므로
  // 같은 상대경로에 실제 파일이 있어야 한다. 단, 이 복사는 **빌드 시점 스냅샷**이다 —
  // Electron은 loadFile()로 빌드 산출물을 여는 구조라(dev 서버 없음) 리포의 원본 파일이
  // 바뀌어도 렌더러를 재빌드하기 전까지 반영되지 않는다(App.tsx 상단 주석 참조).
  publicDir: resolve(root, '..', '..', 'frontend', 'public'),
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
})
