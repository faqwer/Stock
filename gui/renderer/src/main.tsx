import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// 테마 토큰(라이트·다크·엑셀)의 단일 출처. 웹과 동일한 CSS를 그대로 재사용한다 —
// 색을 이 파일 밖에서 하드코딩하지 않는다(§표시 규칙).
import './shared/index.css'

import App from './App'

const root = document.getElementById('root')
if (!root) throw new Error('root 엘리먼트를 찾을 수 없습니다.')

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
