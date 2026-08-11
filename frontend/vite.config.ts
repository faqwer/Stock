import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 웹은 Supabase만 읽는다. 서버리스 시세 프록시(api/)와 그 dev 미들웨어는 단계 2 S2에서
// 폐기했다 — 거래소 앱키가 로컬 .env를 벗어나면 안 되기 때문(SystemDesign §4).
export default defineConfig({
  // 상대경로로 빌드 → 루트가 아닌 하위 경로/정적 서버에서도 자산을 찾도록.
  // S3 주의: 매직링크 콜백(/callback) 등 중첩 라우트를 쓰려면 해시 라우팅을 택하거나
  // base:'/' + vercel.json rewrites로 바꿔야 한다. 지금 값은 단일 경로 전제다.
  base: './',
  plugins: [react()],
})
