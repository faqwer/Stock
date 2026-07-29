#!/usr/bin/env node
/**
 * 카카오톡 연동 점검 CLI.
 *
 * 사용:
 *   node --env-file=.env scripts/kakao-test.mjs
 *   node --env-file=.env scripts/kakao-test.mjs "임의 메시지"
 *
 * 검증 항목:
 *   1) KAKAO_REST_API_KEY / KAKAO_REFRESH_TOKEN 로드 여부
 *   2) access_token 자동 갱신 (state/kakao-token.json)
 *   3) 실제 "나에게 보내기" 발송 성공
 */

import { readJSON, statePath } from '../engine/state.mjs'
import { isConfigured, sendText } from '../engine/notify/kakao.mjs'

const custom = process.argv.slice(2).join(' ').trim()
const text =
  custom ||
  `카카오톡 연동 점검 — 자동매매\n\n시각: ${new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}\n환경: ${(process.env.TRADING_MODE ?? 'paper').toUpperCase()}\n\n이 메시지가 보이면 매매 알림이 정상 동작합니다.`

if (!isConfigured()) {
  process.stderr.write(
    '❌ 카카오 토큰 미설정 — .env의 KAKAO_REST_API_KEY / KAKAO_REFRESH_TOKEN 을 확인하세요.\n' +
      '   (.env.example의 플레이스홀더가 그대로 남아 있어도 미설정으로 봅니다)\n' +
      '   엔진은 이 상태로도 동작하며, 매매 알림만 건너뜁니다.\n',
  )
  process.exit(1)
}

console.log('메시지 발송 중...')
const r = await sendText(text)
if (r.ok) {
  console.log('✅ 발송 성공')
  const st = readJSON(statePath('kakao-token.json'))
  if (st?.accessTokenExpiresAt) {
    const remaining = st.accessTokenExpiresAt - Math.floor(Date.now() / 1000)
    console.log(`   access_token 만료까지 ${Math.floor(remaining / 60)}분 남음`)
  }
  process.exit(0)
} else {
  console.error('❌ 발송 실패:', r.error ?? r.response ?? r)
  process.exit(1)
}
