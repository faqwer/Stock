/**
 * KIS 전역 rate limiter (docs/ARCHITECTURE.md §5.3)
 *
 * 토큰버킷. 모든 KIS 호출(auth 제외)은 반드시 이 acquire()를 통과해야 한다.
 * KIS_RATE_LIMIT_PER_SEC(기본 2) 기준. 모의계좌는 실전보다 한도가 낮아 보수치가 필요.
 *
 * 동시 호출이 겹쳐 예산을 초과하지 않도록 요청을 큐잉해 순차 처리한다.
 * (naive setTimeout 대기만 하면 여러 waiter가 같은 시점에 동시에 깨어나 초과 발생)
 */

const perSec = Math.max(0.1, Number(process.env.KIS_RATE_LIMIT_PER_SEC ?? 2))
let tokens = perSec
let lastRefill = Date.now()
let queue = Promise.resolve()

function refill() {
  const now = Date.now()
  const elapsedSec = (now - lastRefill) / 1000
  tokens = Math.min(perSec, tokens + elapsedSec * perSec)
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
