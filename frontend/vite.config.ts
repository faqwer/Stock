import { fileURLToPath } from 'node:url'

import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
// 코어 로직(getQuote)을 서버리스 함수와 공유한다. quote.ts의 @vercel/node는
// `import type`이라 런타임에서 erase되므로 dev 서버에서 import해도 영향이 없다.
import { getQuote, guardQuoteRequest, QuoteError } from './api/quote'

/**
 * 개발 서버용 /api/quote 미들웨어.
 * 프로덕션에선 Vercel 서버리스 함수(api/quote.ts)가 처리하지만,
 * `npm run dev`(Vite)는 /api를 모르므로 동일 로직을 개발 서버에 붙여
 * Vercel CLI 없이도 로컬에서 시세/차트를 확인할 수 있게 한다.
 *
 * 검증·레이트리밋(H-1)도 서버리스 핸들러와 **같은 guardQuoteRequest**를 쓴다.
 * 그러지 않으면 dev에서 통과한 요청이 프로덕션에서 400을 받는 괴리가 생기고,
 * 방어 로직을 로컬에서 검증할 방법이 사라진다.
 */
function devQuoteApi(): Plugin {
  return {
    name: 'dev-quote-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/quote', async (req, res) => {
        try {
          const params = new URL(req.url ?? '', 'http://localhost').searchParams
          const query: Record<string, string> = {}
          // get()은 중복 키의 첫 값 — Vercel(req.query 배열의 첫 값)과 동작을 맞춘다.
          for (const key of params.keys()) query[key] = params.get(key)!

          const guard = guardQuoteRequest({
            method: req.method ?? 'GET',
            query,
            headers: req.headers,
          })
          for (const [k, v] of Object.entries(guard.headers)) res.setHeader(k, v)
          res.setHeader('Content-Type', 'application/json')
          if (!guard.ok) {
            res.statusCode = guard.status ?? 400
            res.end(JSON.stringify({ error: guard.error }))
            return
          }

          const data = await getQuote(guard.params!)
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

export default defineConfig(({ mode }) => {
  // vite는 .env를 import.meta.env(VITE_ 접두사)로만 노출하고 process.env에는 넣지 않는다.
  // 위 미들웨어가 부르는 getQuote는 **서버측 코드**라 process.env를 읽으므로, 리포 루트의
  // .env에서 KIS_* 만 골라 주입한다. 그러지 않으면 로컬 dev의 /api/quote가 항상
  // "환경변수가 설정되지 않았습니다"로 500을 낸다.
  //
  // 접두사를 KIS_로 좁혀 카카오 토큰 등 다른 시크릿은 읽지 않는다. 값은 process.env에만
  // 들어가고 define으로 치환되지 않으므로 **클라이언트 번들에 포함되지 않는다.**
  // 프로덕션은 이 파일을 쓰지 않는다(Vercel 서버리스 함수 + 대시보드 환경변수).
  //
  // ALLOWED_ORIGINS(H-1 관측용)도 함께 읽는다 — 시크릿이 아니고, 이게 없으면 dev에서
  // origin 검사를 재현할 수 없다. 미설정이면 검사 자체를 건너뛰므로 로컬은 조용하다.
  const repoRoot = fileURLToPath(new URL('..', import.meta.url))
  for (const [k, v] of Object.entries(loadEnv(mode, repoRoot, ['KIS_', 'ALLOWED_ORIGINS']))) {
    // 셸에서 이미 내보낸 값이 있으면 그쪽을 우선한다.
    if (!process.env[k]) process.env[k] = v
  }

  return {
    // 상대경로로 빌드 → 루트가 아닌 하위 경로/정적 서버에서도 자산을 찾도록
    base: './',
    plugins: [react(), devQuoteApi()],
  }
})
