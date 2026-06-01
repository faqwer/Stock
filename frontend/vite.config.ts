import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
// 코어 로직(getQuote)을 서버리스 함수와 공유한다. quote.ts의 @vercel/node는
// `import type`이라 런타임에서 erase되므로 dev 서버에서 import해도 영향이 없다.
import { getQuote, QuoteError } from './api/quote'

/**
 * 개발 서버용 /api/quote 미들웨어.
 * 프로덕션에선 Vercel 서버리스 함수(api/quote.ts)가 처리하지만,
 * `npm run dev`(Vite)는 /api를 모르므로 동일 로직을 개발 서버에 붙여
 * Vercel CLI 없이도 로컬에서 시세/차트를 확인할 수 있게 한다.
 */
function devQuoteApi(): Plugin {
  return {
    name: 'dev-quote-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/quote', async (req, res) => {
        try {
          const params = new URL(req.url ?? '', 'http://localhost').searchParams
          const data = await getQuote({
            ticker: params.get('ticker') ?? '',
            market: params.get('market') ?? 'KOSPI',
            interval: params.get('interval') ?? '1wk',
            range: params.get('range') ?? '2y',
          })
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(data))
        } catch (e) {
          const status = e instanceof QuoteError ? e.status : 500
          const message = e instanceof Error ? e.message : '시세 조회 중 알 수 없는 오류'
          res.statusCode = status
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: message }))
        }
      })
    },
  }
}

export default defineConfig({
  // 상대경로로 빌드 → 루트가 아닌 하위 경로/정적 서버에서도 자산을 찾도록
  base: './',
  plugins: [react(), devQuoteApi()],
})
