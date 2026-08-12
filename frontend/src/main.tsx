import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { consumeAuthError, consumeQrFragment, saveConnection } from './lib/config'
import './index.css'

/**
 * ★ fragment는 **Supabase 클라이언트가 만들어지기 전에** 처리한다.
 *   `detectSessionInUrl`이 같은 fragment를 먼저 지우면 QR 값도 오류 사유도 함께 사라진다.
 *   반대로 QR payload가 아닐 때는 fragment를 건드리지 않아야 매직링크 토큰이 살아남는다
 *   (`consumeQrFragment`가 `url`·`anon`이 둘 다 있을 때만 소비한다).
 */
const qr = consumeQrFragment()
if (qr.kind === 'ok') saveConnection(qr.conn)

const initialNotice =
  qr.kind === 'invalid' ? `QR의 연결 정보를 쓸 수 없습니다 — ${qr.reason}` : consumeAuthError()

const root = document.getElementById('root')
if (!root) throw new Error('#root 엘리먼트가 없습니다.')

createRoot(root).render(
  <StrictMode>
    <App initialNotice={initialNotice} />
  </StrictMode>,
)
