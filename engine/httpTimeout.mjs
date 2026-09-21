/**
 * HTTP 요청 타임아웃 값 파싱 (E-5 · 2026-08-25).
 *
 * ★ **왜 이 모듈이 따로 있나.** 데몬 메인 루프는 `while (true) { writeHeartbeat(); await tick() }`
 *   라 **직렬**이다. `tick()` 안의 `await fetch` 하나가 응답을 못 받으면 ① 그 뒤 모든 종목의
 *   손절·익절 감시가 정지하고 ② 로컬 하트비트가 갱신되지 않으며 ③ 원격 STOP 도 듣지 않는다.
 *   예외가 아니라 **대기**라 로그 한 줄 남지 않는다.
 *
 * ★ **감지는 사후적이다 — 그래서 타임아웃이 1차 방어로 남는다.** 이 주석은 원래
 *   *"클라우드는 hang 을 모른다"* 고 적고 있었다(`last_seen_at` 이 미러 드레인 시각이라
 *   tick 이 매달려도 갱신됐다). **그 상태는 같은 날 `58d938d` 가 해소했다** — 이제
 *   `markHeartbeat` 은 **tick 이 정상 완료할 때만** 찍히므로 hang 이면 하트비트가 멈추고
 *   GUI 로컬 감시(3분)·클라우드 감시자 v7(5분)이 잡는다.
 *
 *   **그래도 결론은 그대로다.** 잡는 시점은 hang 이 이미 수 분 이어진 뒤이고 그동안 손절
 *   감시는 멈춰 있다. **애초에 만들지 않는 것**이 여전히 유일하게 값싼 방어다.
 *
 * ★ **개별 타임아웃은 tick 전체의 상한을 보장하지 않는다.** 호출 하나하나가 유계여도 합계는
 *   무계에 가까웠다 — 관심 루프 × 보유 패스의 곱으로 tick 이 분 단위가 된다. 그 축은
 *   `daemon.mjs` 의 `TICK_BUDGET_MS`(2026-08-26)가 따로 맡는다. 두 방어는 대체가 아니라
 *   직교한다: 여기는 **한 호출**의 상한, 저기는 **한 바퀴**의 상한이다.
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
 * (토큰 발급·텔레그램), 메시지에 무엇이 섞일지 가정하지 않는 편이 안전하다.
 */
export function timeoutMessage(e, timeoutMs) {
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return `타임아웃 ${timeoutMs}ms`
  return e?.message ?? String(e)
}
