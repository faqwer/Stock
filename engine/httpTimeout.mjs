/**
 * HTTP 요청 타임아웃 값 파싱 (E-5 · 2026-08-25).
 *
 * ★ **왜 이 모듈이 따로 있나.** 데몬 메인 루프는 `while (true) { writeHeartbeat(); await tick() }`
 *   라 **직렬**이다. `tick()` 안의 `await fetch` 하나가 응답을 못 받으면 ① 그 뒤 모든 종목의
 *   손절·익절 감시가 정지하고 ② 로컬 하트비트가 갱신되지 않으며 ③ 원격 STOP 도 듣지 않는다.
 *   예외가 아니라 **대기**라 로그 한 줄 남지 않는다.
 *
 * ★ **그리고 클라우드는 그 사실을 모른다.** `daemon_heartbeat.last_seen_at` 은 tick 이 아니라
 *   **미러 드레인 시각**에 찍히고(`mirror/map.mjs`), 드레인은 독립 `setTimeout` 이라 tick 이
 *   매달려도 30초마다 계속 돈다 — `state.slots.heartbeat` 이 push 후에도 지워지지 않기
 *   때문이다. 즉 **hang 중에도 웹과 감시자(v7)는 "살아 있음" 으로 본다.** 그래서 hang 을
 *   나중에 감지하는 것에 기댈 수 없고, **애초에 만들지 않는 것**이 유일한 방어다.
 *
 * 그래서 이 프로젝트의 모든 아웃바운드 `fetch` 는 `AbortSignal.timeout` 을 단다.
 *
 * **상한이 하한만큼 중요하다.** 하한(1초)이 없으면 정상 조회가 실패하고, **상한(60초)이
 * 없으면 `KIS_QUOTE_TIMEOUT_MS=600000` 한 줄로 이 방어가 통째로 무력화된다.**
 * 범위를 벗어난 값·비수치는 조용히 기본값으로 되돌린다 — 데몬을 기동 실패시키는 것보다
 * 안전한 기본값으로 도는 편이 낫다(`mirror/rest.mjs` 와 같은 규약).
 */

const MIN_MS = 1000
const MAX_MS = 60_000

/**
 * @param {string} envName 환경변수 이름
 * @param {number} defaultMs 기본값. 범위를 벗어난 env 값은 이것으로 되돌아간다
 * @returns {number} 1000 이상 60000 이하의 밀리초
 */
export function httpTimeoutMs(envName, defaultMs) {
  const raw = process.env[envName]
  if (raw === undefined || raw === null || String(raw).trim() === '') return defaultMs
  const v = Number(raw)
  return Number.isFinite(v) && v >= MIN_MS && v <= MAX_MS ? v : defaultMs
}

/**
 * `AbortSignal.timeout` 예외를 사람이 읽을 문구로 바꾼다.
 *
 * **원본 예외를 그대로 흘리지 않는다** — 요청 body 에 앱키·시크릿이 든 경로가 있어서
 * (토큰 발급·카카오), 메시지에 무엇이 섞일지 가정하지 않는 편이 안전하다.
 */
export function timeoutMessage(e, timeoutMs) {
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return `타임아웃 ${timeoutMs}ms`
  return e?.message ?? String(e)
}
