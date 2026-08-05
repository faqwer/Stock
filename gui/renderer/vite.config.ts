import { rmSync } from 'node:fs'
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
  // frontend/public의 정적 자산(favicon·icons)은 그대로 번들에 포함한다.
  publicDir: resolve(root, '..', '..', 'frontend', 'public'),
  plugins: [
    react(),
    {
      // 단, state/snapshot.json은 **번들에 넣지 않는다.** 복사본은 빌드 시점에 고정돼
      // 장후 정산·웹 푸시로 파일이 갱신돼도 화면이 옛 데이터에 멈춘다. 렌더러는
      // `window.snapshot.read()`(IPC `state:snapshot`)로 리포의 원본을 매번 읽는다.
      // publicDir은 부분 제외를 지원하지 않으므로 복사 후 지운다.
      name: 'drop-bundled-snapshot',
      apply: 'build',
      closeBundle() {
        rmSync(resolve(root, 'dist', 'state'), { recursive: true, force: true })
      },
    },
  ],
  build: { outDir: 'dist', emptyOutDir: true },
})
