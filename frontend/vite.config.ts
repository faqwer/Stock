import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 웹은 Supabase만 읽는다. 서버리스 시세 프록시(api/)와 그 dev 미들웨어는 단계 2 S2에서
// 폐기했다 — 거래소 앱키가 로컬 .env를 벗어나면 안 되기 때문(SystemDesign §4).
export default defineConfig({
  // 상대경로로 빌드 → 루트가 아닌 하위 경로/정적 서버에서도 자산을 찾도록.
  // S3 결정: 앱은 **단일 경로**로 남는다. URL 라우팅을 쓰지 않고 상태로 화면을 가르며,
  // 매직링크도 이 경로(`lib/supabase.ts`의 redirectUrl)로 돌아온다 — 중첩 라우트가 없으므로
  // vercel.json rewrites도 필요 없다.
  base: './',
  plugins: [react()],
})
