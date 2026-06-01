import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  // 상대경로로 빌드 → 루트가 아닌 하위 경로/정적 서버에서도 자산을 찾도록
  base: './',
  plugins: [react()],
})
