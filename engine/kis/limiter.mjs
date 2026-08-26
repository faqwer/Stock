/**
 * KIS 전역 rate limiter (docs/ARCHITECTURE.md §5.3)
 *
 * 토큰버킷. 모든 KIS 호출(auth 제외)은 반드시 이 acquire()를 통과해야 한다.
 * KIS_RATE_LIMIT_PER_SEC(기본 0.8) 기준. 모의계좌 실측 한도가 초당 1건이다(아래 참조).
 *
 * 동시 호출이 겹쳐 예산을 초과하지 않도록 요청을 큐잉해 순차 처리한다.
 * (naive setTimeout 대기만 하면 여러 waiter가 같은 시점에 동시에 깨어나 초과 발생)
 */

// 기본 0.8건/초(=1,250ms 간격). 2026-07-29 모의계좌 실측(시세 inquire-price + 주문가능현금
// inquire-psbl-order 연속 호출):
//   2건/초(500ms) → 6/12 실패, 1.5건/초(667ms) → 4/12 실패, 1건/초(1,000ms) → 24건은 통과했으나
//   데몬 실행 중 간헐 실패(경계값). 0.8건/초 → 실패 0.
// 실패는 전부 EGW00201("초당 거래건수를 초과하였습니다", HTTP 500, output 없음).
// 모의계좌 실효 한도가 초당 1건이라 정확히 1,000ms 간격은 서버 수신 시각 지터로 같은 1초에
// 두 건이 걸리는 일이 생긴다. 20% 여유를 둔다.
// 종전 기본값 2는 시세 조회의 절반을 조용히 실패시켜 손절 감시에 구멍을 냈다(§5.3이 경고한 상황).
// 실전 계좌(초당 약 20건)로 옮길 때만 .env로 올린다.
const perSec = Math.max(0.1, Number(process.env.KIS_RATE_LIMIT_PER_SEC ?? 0.8))

// 버킷 용량을 1로 고정한다(버스트 금지). 용량을 perSec으로 두면 기동 직후 perSec건이 동시에
// 나가고 같은 1초 안에 리필분까지 더해져 최대 2×perSec건이 몰린다. 용량 1이면 호출 간격이
// 최소 1/perSec초로 균등해진다.
const BURST = 1

/**
 * 실효 호출 간격(ms). **이 값의 소유자는 이 파일 하나다** — 호출 간격을 가정하는 쪽
 * (`scripts/premarket.mjs`의 단계 간 간격 등)은 상수를 따로 두지 말고 여기서 파생한다.
 * `KIS_RATE_LIMIT_PER_SEC`를 내렸는데 그쪽 상수가 그대로면 경계에서 EGW00201이 난다.
 */
export const CALL_GAP_MS = Math.ceil(1000 / perSec)

// .env에 종전 값(2)이 남아 있으면 코드 기본값이 무력화되므로 실효값을 기동 시 1줄 알린다.
process.stderr.write(`[limiter] KIS 호출 한도 ${perSec}건/초 (간격 ${Math.round(1000 / perSec)}ms)\n`)
if (perSec > 1 && (process.env.TRADING_MODE ?? 'paper').trim().toLowerCase() !== 'live') {
  process.stderr.write(
    `[limiter] ⚠️ 모의계좌 실측 한도는 초당 1건입니다. ${perSec}건/초는 시세 조회를 EGW00201로 실패시켜 손절 감시에 구멍을 냅니다 — .env의 KIS_RATE_LIMIT_PER_SEC를 0.8로 낮추세요.\n`,
  )
}

let tokens = BURST
let lastRefill = Date.now()
let queue = Promise.resolve()

function refill() {
  const now = Date.now()
  const elapsedSec = (now - lastRefill) / 1000
  tokens = Math.min(BURST, tokens + elapsedSec * perSec)
  lastRefill = now
}

export function acquire() {
  const next = queue.then(async () => {
    refill()
    if (tokens < 1) {
      const waitMs = ((1 - tokens) / perSec) * 1000
      await new Promise((r) => setTimeout(r, waitMs))
      refill()
    }
    tokens -= 1
  })
  queue = next.catch(() => {})
  return next
}
