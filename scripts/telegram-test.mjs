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
 * ⚠️ 미설정은 **실패가 아니다** — 알림만 꺼지고 매매는 그대로 돈다. exit 0 으로 끝낸다.
 *    (⛔ `isConfigured()` 를 기동 게이트로 승격시키지 마라 — 알림 설정 하나가 그날 손절 감시를
 *     0으로 만든다.)
 *
 * 🚨 **다만 조용히 끝내지는 않는다.** exit 0 만 보면 호출자(`gui/main/daemonControl.ts` 의
 *    `sendAutoStartNotification`)가 미설정을 **발송 성공으로 읽는다** — 그러면 자동 START·장전
 *    `blocked`·장후 미실행 알림이 한 줄의 로그도 없이 사라진다. 그래서 마지막 줄에 기계가 읽는
 *    마커를 찍는다. ⛔ 이 마커를 지우거나 문자열을 바꾸지 마라(호출부에 같은 리터럴이 있고,
 *    갈리면 미설정이 다시 성공으로 읽힌다) · ⛔ 성공 경로에서 찍지 마라 · ⛔ exit 1 로 되돌리지 마라.
 */

import { isConfigured, sendText } from '../engine/notify/telegram.mjs'

const custom = process.argv.slice(2).join(' ').trim()
const text =
  custom ||
  `텔레그램 연동 점검 — 자동매매\n\n시각: ${new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}\n환경: ${(process.env.TRADING_MODE ?? 'paper').toUpperCase()}\n\n이 메시지가 보이면 매매 알림이 정상 동작합니다.`

/**
 * 미설정을 알리는 stdout 마커. **`gui/main/daemonControl.ts` 에 같은 리터럴이 있다**(2벌 —
 * GUI main 은 이 ESM 스크립트를 import 하지 않는다). 게이트가 두 벌의 동일성을 잰다.
 * ⛔ 값을 바꾸지 마라 — 갈리면 미설정이 "발송 성공" 으로 읽힌다.
 */
const SKIPPED_MARKER = '##TELEGRAM:SKIPPED##'

if (!isConfigured()) {
  console.log(
    '⏭️  텔레그램 미설정 — 건너뜁니다.\n' +
      '   .env 의 TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID 를 확인하세요.\n' +
      '   (.env.example 의 플레이스홀더가 그대로 남아 있어도 미설정으로 봅니다)\n' +
      '   엔진은 이 상태로도 동작하며, 매매 알림만 건너뜁니다.',
  )
  // 마커는 **맨 마지막 줄**이다 — 호출부가 출력 상한(16KB)을 넘길 때 앞을 버리기 때문이다.
  console.log(SKIPPED_MARKER)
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
