/**
 * 텔레그램 봇 알림 (docs/ARCHITECTURE.md §7 · 후보 `AK`)
 *
 * - **봇 토큰은 만료가 없다.** 그래서 갱신 기계(접근토큰 6시간 · 재발급 · 토큰 캐시 파일)가
 *   통째로 없다. 카카오 시절 "갱신 주체가 데몬" 이라 **데몬이 6시간 넘게 죽으면 클라우드
 *   감시자도 벙어리**가 됐다 — 경보 장치의 유효 시간이 사고 지속 시간에 반비례했다.
 *   ⛔ 이 파일에 토큰 갱신·만료 처리를 다시 만들지 마라.
 * - **전송 실패가 매매를 막지 않는다.** best-effort — 실패는 `{ ok: false }` + logs/telegram.log.
 * - 미설정(.env 플레이스홀더 포함) 시 조용히 건너뛴다 — **네트워크 호출도 하지 않는다.**
 * - 🚨 **토큰이 URL 경로에 있다**(`/bot<TOKEN>/sendMessage`). 카카오는 헤더였다 — 축이 다르다.
 *   ⛔ 요청 URL 을 로그·예외 메시지·반환값 어디에도 싣지 마라. `mask()` 가 그 방어다.
 */

import { appendFileSync, mkdirSync } from 'node:fs'

import { kstParts } from '../calendar.mjs'
import { httpTimeoutMs, timeoutMessage } from '../httpTimeout.mjs'
import { logsPath } from '../paths.mjs'
import { readJSON, statePath, writeJSON } from '../state.mjs'

/**
 * 텔레그램 API 1회 타임아웃 (E-5 · 2026-08-25).
 *
 * ★ **알림 경로인데도 데몬을 멈출 수 있다.** 기동 시 잔고 대조가 `await notify(...)` 하므로,
 *   텔레그램이 응답하지 않으면 **데몬이 감시를 시작하기도 전에 멈춘다.** 장중 알림은 대부분
 *   `notifySafe`(무-await)라 무해하지만, 그 경로 하나가 hang 을 만든다.
 *   자세한 사정은 `engine/httpTimeout.mjs` 주석.
 *
 * **8초인 이유:** 외부 서비스라 KIS 보다 느릴 수 있고, 실패해도 매매에 영향이 없다
 * (best-effort). 그래도 무한 대기는 만들지 않는다.
 */
const DEFAULT_TELEGRAM_TIMEOUT_MS = 8_000

const LOG_FILE = logsPath('telegram.log')

/** 텔레그램 `sendMessage` 의 text 상한. 넘기면 400 으로 **발송 자체가 실패**한다. */
const TEXT_LIMIT = 4096

// 봇 토큰은 `<bot_id>:<시크릿>`, chat_id 는 정수(개인 양수 · 그룹 음수).
// .env.example 의 한글 플레이스홀더가 남아 있으면 둘 다에서 탈락한다(비ASCII → 무효).
// ⚠️ 이 두 리터럴은 `gui/main/settings.ts` 에도 같은 값으로 있다(계층 경계 때문에 2벌).
const BOT_RE = /^\d{6,}:[A-Za-z0-9_-]{30,}$/
const CHAT_RE = /^-?\d{5,}$/

const envTrim = (name) => String(process.env[name] ?? '').trim()

/**
 * 발송에 필요한 자격증명이 갖춰졌는지.
 * **자격증명의 소유자는 `process.env` 하나다** — ⛔ 상태 파일을 읽지 마라.
 */
export function isConfigured() {
  return BOT_RE.test(envTrim('TELEGRAM_BOT_TOKEN')) && CHAT_RE.test(envTrim('TELEGRAM_CHAT_ID'))
}

/**
 * 텍스트 메시지 1건 발송. 실패해도 예외를 throw 하지 않고 `{ ok: false }` 반환.
 * @param text 본문 (4096자 초과 시 **앞을 남기고** 꼬리를 버린다 — `truncate` 참조)
 */
export async function sendText(text) {
  if (!isConfigured()) {
    warnUnconfiguredOnce()
    return { ok: false, skipped: true, reason: 'telegram-not-configured' }
  }
  const body = truncate(String(text ?? ''))
  const timeoutMs = httpTimeoutMs('TELEGRAM_TIMEOUT_MS', DEFAULT_TELEGRAM_TIMEOUT_MS)
  try {
    // ⛔ 이 URL 을 변수로 빼 로그·예외에 싣지 마라 — 토큰이 경로에 있다.
    const res = await fetch(`https://api.telegram.org/bot${envTrim('TELEGRAM_BOT_TOKEN')}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // ⛔ 마크다운·HTML 파싱 모드를 켜지 마라 — 본문의 `*`·`_`·`-`·`(` 가 400 을 만들거나
      //    표시가 깨진다. 평문만 보낸다(G-TG4 가 이 키의 부재를 잰다).
      body: JSON.stringify({ chat_id: envTrim('TELEGRAM_CHAT_ID'), text: body }),
      // 실패는 아래 catch 가 로그로 접는다(best-effort) — 여기서는 **매달리지 않는 것**만 본다.
      signal: AbortSignal.timeout(timeoutMs),
    })
    const j = await res.json().catch(() => ({}))
    // 텔레그램은 200 에 `ok:false` 를 싣는 경우가 있다 — res.ok 만 보면 실패를 성공으로 읽는다.
    if (!res.ok || j.ok !== true) {
      // ⛔ 원본 `j` 를 그대로 반환하지 마라 — 오류 본문이 요청 URL·토큰을 되돌려 줄 수 있고,
      //    반환값은 호출부 로그·stdout 으로 흘러간다. 마스킹한 사본만 내보낸다.
      const masked = mask(JSON.stringify(j))
      logTelegram(`send failed ${res.status}: ${masked.slice(0, 300)}`)
      let response = {}
      try {
        response = JSON.parse(masked)
      } catch {
        /* 마스킹 뒤 파싱이 깨지면 버린다 — 진단값 하나보다 유출 0 이 우선이다 */
      }
      return { ok: false, status: res.status, response }
    }
    return { ok: true }
  } catch (e) {
    // 예외 객체가 URL·토큰을 품을 수 있다(오류 본문 echo·프록시 메시지) — 마스킹을 통과시킨다.
    const msg = mask(timeoutMessage(e, timeoutMs))
    logTelegram(`send exception: ${msg}`)
    return { ok: false, error: msg }
  }
}

/**
 * 차단성 경보 1건 — **하루 1회** (스펙 ④ §6.1 fallback · §11.5 rollover 로드 실패).
 *
 * fail-closed 로 접힌 사실을 사용자에게 알리는 축이다. 호출부가 매 tick 돌 수 있으므로 마커
 * 파일(`state/notif-<marker>-<KST 날짜>.json`)로 그날 첫 발화만 보낸다 — 이후는 호출자 로그만
 * 남는다. **마커를 보내기 전에 쓴다**: 발송이 느릴 때 다음 tick 이 중복 발화하는 것을 막는 쪽이,
 * best-effort 알림 1건을 잃는 것보다 낫다(알림 폭주는 그 자체로 경보를 못 보게 만든다).
 * ⛔ **마커 파일 이름을 바꾸지 마라** — 바꾸면 채널 전환 당일 이미 발화한 경보가 한 번 더 나간다.
 *
 * **전송 실패가 매매를 막지 않는다** — 예외를 삼키고 `{ ok: false }` 를 준다. 호출자는 `await`
 * 없이 불러도 된다(`notifySafe` 와 같은 패턴).
 *
 * @param {{title: string, cause: string, guide?: string, marker: string}} p
 *        `marker` 는 마커 파일 이름 조각이다(경보 축마다 다른 값 · 호출자가 소유).
 *        `head` 는 첫 글자 등급(후보 BK Q5) — 기본 `🚫`(차단). 차단이 아니라 예약 통지인 호출자만
 *        `⚠️` 를 넘긴다. 마커·하루 1회 규약은 머리와 무관하다.
 */
export async function notifyBlock({ title, cause, guide, marker, head = '🚫' }) {
  try {
    const p = kstParts()
    const date = `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
    const file = statePath(`notif-${marker}-${date}.json`)
    if (readJSON(file)) return { ok: false, skipped: true, reason: 'rate-limited-daily' }
    writeJSON(file, { marker, title, cause, at: new Date().toISOString() })
    const body = `${head} ${title}\n원인: ${cause}` + (guide ? `\n조치: ${guide}` : '')
    return await sendText(body)
  } catch (e) {
    const msg = mask(e instanceof Error ? e.message : String(e))
    logTelegram(`notifyBlock 실패(무시): ${msg}`)
    return { ok: false, error: msg }
  }
}

/**
 * 4096자 상한. **앞을 남기고 꼬리를 버리며, 잘린 사실을 본문에 적는다.**
 *
 * 앞인 이유: 이 리포의 모든 템플릿이 **첫 줄에 무엇/왜** 를 둔다(`🔵 매수 체결 — …` ·
 * `🚫 <제목>\n원인: …`). 꼬리를 남기면 무엇에 대한 메시지인지가 사라진다.
 * ⛔ 여러 건으로 쪼개지 마라(초당 1건 제한에 걸려 뒷부분이 유실된다) ·
 * ⛔ 조용히 자르지 마라 — 구 카카오 경로는 1000자에서 **표기 없이** 잘랐다.
 */
function truncate(s) {
  if (s.length <= TEXT_LIMIT) return s
  const markFor = (n) => `\n…(${n}자 잘림)`
  // 표시 길이가 자릿수에 따라 변하므로 수렴할 때까지 재계산한다(최대 2회면 수렴).
  let keep = TEXT_LIMIT
  for (let i = 0; i < 4; i += 1) {
    const m = markFor(s.length - keep)
    if (keep + m.length <= TEXT_LIMIT) break
    keep = TEXT_LIMIT - m.length
  }
  let head = s.slice(0, keep)
  // 이모지 중간(짝 없는 상위 서러게이트)에서 잘린 문자열은 400 을 부른다.
  const last = head.charCodeAt(head.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) head = head.slice(0, -1)
  return head + markFor(s.length - head.length)
}

/**
 * 로그·예외 메시지·반환값에 실릴 문자열에서 **요청 URL과 봇 토큰**을 가린다.
 *
 * `chat_id` 는 대상이 아니다 — 비밀이 아니고(토큰 없이는 쓸모없다), 가리면 오설정 진단이
 * 불가능해진다.
 */
function mask(text) {
  let out = String(text ?? '')
  // ① URL 통째로. 토큰이 **경로에** 있으므로 호스트까지 함께 지운다(카카오는 헤더였다 — 축이 다르다).
  //
  // ⚠️ 이 치환이 실제로 값을 하는 곳은 **오류 본문이 요청 URL 을 echo 하는 경로**다.
  //    ⛔ *"`connect ECONNREFUSED https://…` 류 예외에 호스트가 남는다"* 를 근거로 적지 마라 —
  //    실측상 Node 20 undici 의 `e.message` 는 `"fetch failed"` 뿐이고 URL 은 `cause` 에만 있는데
  //    이 코드는 `cause` 를 쓰지 않는다(2026-09-21 리뷰 실측).
  // ⛔ `\S*` 로 되돌리지 마라 — greedy 라 URL 이 JSON 문자열 값 끝에 오면 닫는 `"}` 까지 먹어
  //    `JSON.parse` 가 깨지고 `response` 진단값이 통째로 사라진다(유출 방향으로는 안전하나 눈이 먼다).
  out = out.replace(/https?:\/\/api\.telegram\.org\/[^\s"'<>\\]*/gi, '<텔레그램 API>')
  // ② .env 값 그대로가 실려 온 경우.
  const token = envTrim('TELEGRAM_BOT_TOKEN')
  if (token.length >= 8) out = out.split(token).join(`${token.slice(0, 4)}***`)
  // ③ .env 와 다른 토큰(오설정·구키)이 실려 온 경우까지 덮는다.
  return out.replace(/bot\d{6,}:[A-Za-z0-9_-]+/g, 'bot***')
}

// 미설정 상태에서 장중 알림이 수십 건 발생해도 로그는 프로세스당 1줄만 남긴다.
let warnedUnconfigured = false
function warnUnconfiguredOnce() {
  if (warnedUnconfigured) return
  warnedUnconfigured = true
  logTelegram('skip: 텔레그램 미설정 — 이 프로세스에서 알림을 보내지 않습니다')
}

function logTelegram(msg) {
  try {
    mkdirSync(logsPath(), { recursive: true })
    appendFileSync(LOG_FILE, `${new Date().toISOString()} ${msg}\n`)
  } catch {
    /* 로깅 실패도 무시 — 매매가 우선 */
  }
}
