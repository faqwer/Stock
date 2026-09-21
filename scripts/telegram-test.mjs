#!/usr/bin/env node
/**
 * 텔레그램 연동 점검 CLI.
 *
 * 사용:
 *   node --env-file=.env scripts/telegram-test.mjs
 *   node --env-file=.env scripts/telegram-test.mjs "임의 메시지"
 *
 * 검증 항목:
 *   1) TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID 로드 여부
 *   2) 실제 발송 성공 (봇 토큰은 만료가 없어 갱신 단계가 없다)
 *
 * ⚠️ 미설정은 **실패가 아니다** — 알림만 꺼지고 매매는 그대로 돈다. 조용히 exit 0 으로 끝낸다.
 *    (⛔ `isConfigured()` 를 기동 게이트로 승격시키지 마라 — 알림 설정 하나가 그날 손절 감시를
 *     0으로 만든다.)
 */

import { isConfigured, sendText } from '../engine/notify/telegram.mjs'

const custom = process.argv.slice(2).join(' ').trim()
const text =
  custom ||
  `텔레그램 연동 점검 — 자동매매\n\n시각: ${new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}\n환경: ${(process.env.TRADING_MODE ?? 'paper').toUpperCase()}\n\n이 메시지가 보이면 매매 알림이 정상 동작합니다.`

if (!isConfigured()) {
  console.log(
    '⏭️  텔레그램 미설정 — 건너뜁니다.\n' +
      '   .env 의 TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID 를 확인하세요.\n' +
      '   (.env.example 의 플레이스홀더가 그대로 남아 있어도 미설정으로 봅니다)\n' +
      '   엔진은 이 상태로도 동작하며, 매매 알림만 건너뜁니다.',
  )
  process.exit(0)
}

console.log('메시지 발송 중...')
const r = await sendText(text)
if (r.ok) {
  console.log('✅ 발송 성공')
  process.exit(0)
} else {
  // ⛔ r 전체를 그대로 찍지 마라 — 응답 본문·예외 메시지는 이미 마스킹을 통과했지만
  //    새 필드가 붙으면 그것까지 새어 나간다. 진단에 필요한 두 축만 남긴다.
  console.error('❌ 발송 실패:', r.error ?? `status=${r.status ?? '?'} ${JSON.stringify(r.response ?? null)}`)
  process.exit(1)
}
