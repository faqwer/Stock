/**
 * 캔들 push — **일회성 경로** (후보 T-1d 세션 1 · docs/WORK-2026-08-19-detail-chart.md §1.1)
 *
 * **왜 `index.mjs` 의 코얼레싱 슬롯이 아닌가.**
 *   슬롯은 데몬(아침 자동 START `AUTO_START_TIMES` ~ 15:40)이 도는 동안 2초마다 도는 드레인 루프가 비운다. 그런데 캔들
 *   수집 시점은 **장후 정산(15:40)** 이고, 그때 데몬은 이미 내려가 있다(§1.2 — 장중 호출과
 *   경합하지 않는다). 슬롯에 넣으면 오늘 캔들이 **다음 날 아침 기동 때** 올라간다.
 *   그래서 정산 프로세스가 직접 밀어 올리는 짧은 경로를 따로 둔다.
 *
 * **하트비트를 건드리지 않는다.** `initMirror` 를 부르지 않으므로 `running=true` 가
 * 찍히지 않는다 — 정산 스크립트가 감시자(v7)에게 "데몬이 살아 있다"고 거짓말하면
 * 진짜 단절이 묻힌다.
 *
 * **던지지 않는다.** 캔들은 표시용이다. 실패해도 정산은 이미 끝나 있어야 하고,
 * 다음 거래일 정산이 같은 upsert 를 다시 한다(멱등).
 */

import { CANDLES_MIN_SCHEMA_VERSION } from './map.mjs'
import { MirrorError, readConfig, upsert } from './rest.mjs'
import { ensureSchema, SCHEMA_CACHE_RETRY } from './schema.mjs'

/**
 * 한 요청에 담는 행 수. 종목 15개 × 450봉 = 6,750행이라 한 번에 보내면 700KB 짜리
 * POST 가 된다. 500행이면 요청 1건이 약 50KB 이고, 중간에 끊겨도 앞쪽은 이미 저장돼
 * 다음 실행이 나머지만 다시 올린다(upsert 라 재전송 안전).
 */
const CHUNK = 500

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * ★ **v10 을 방금 적용한 그 실행이 이 재시도의 이유다** (S1 리뷰 차단 1).
 *
 * `ensureSchema` 는 마이그레이션 적용 후 `waitForSchemaCache` 를 **`daemon_heartbeat`
 * 으로만** 부른다. 그 테이블은 이미 있어서 첫 시도에 즉시 통과하는데, `notify pgrst` 는
 * 비동기라 방금 만든 `candles` 는 아직 PostgREST 캐시에 없다. 곧바로 POST 하면
 * 404(PGRST205)로 튕기고, 재시도가 없으면 **v10 을 받은 바로 그날 저녁 정산만** 캔들이
 * 안 올라간다 — §7.1(2)가 노린 것의 정반대다.
 *
 * 그래서 "테이블이 아직 없다" 는 응답에만 짧게 기다렸다 다시 민다. 다른 실패는 그대로 던져
 * 호출부가 사유를 그대로 보고하게 한다.
 */
async function upsertCandles(cfg, rows, overBudget) {
  for (let i = 0; ; i++) {
    try {
      return await upsert(cfg, 'candles', rows, 'ticker,period,date')
    } catch (e) {
      const cacheMiss = e instanceof MirrorError && e.isMissingSchema
      // 예산 검사 ③(`BJ` A-3) — sleep **전**에 본다. 재시도 8회 × 750ms 가 예산을 넘기지 않게.
      if (!cacheMiss || i >= SCHEMA_CACHE_RETRY.tries || overBudget()) throw e
      await sleep(SCHEMA_CACHE_RETRY.delayMs)
    }
  }
}

/**
 * @param {Array<object>} rows `map.candleRows()` 산출물들을 이어 붙인 평평한 배열
 * @returns {{ pushed: number, skipped?: string, error?: string }}
 *          `skipped` 는 "올릴 수 없는 상태"(미설정·구스키마), `error` 는 "올리다 실패".
 *          둘을 가르는 이유는 전자가 정상 상태이기 때문이다 — 미러를 안 쓰는 설치도 있다.
 */
export async function pushCandles(rows, { log = () => {}, budgetMs } = {}) {
  if (!rows?.length) return { pushed: 0 }

  // 소요 예산(`BJ` 규칙 A · 선택). 1단계(`screen-candidates`)는 premarket 소요 상한에 kill 되면
  // 그날 stage1 산출물이 사라지므로 표시용 push 가 무계로 늘면 안 된다. 생략 = 현행(무계).
  // ★ 단조 시계 — 벽시계는 보정(NTP)이 예산을 늘리거나 줄인다.
  // ⛔ 진행 중 요청을 끊지 않는다 — 검사는 await 사이에서만(초과 상한 = 요청 1건).
  const t0 = performance.now()
  const hasBudget = typeof budgetMs === 'number' && Number.isFinite(budgetMs) && budgetMs > 0
  const overBudget = () => hasBudget && performance.now() - t0 > budgetMs

  let cfg
  try {
    cfg = readConfig()
  } catch (e) {
    return { pushed: 0, skipped: e.message }
  }
  if (!cfg) return { pushed: 0, skipped: 'SUPABASE_URL·SUPABASE_SERVICE_ROLE_KEY 미설정' }

  // 스키마를 여기서도 맞춘다. 데몬만 마이그레이션을 적용하면, v10 을 받은 날 저녁 정산이
  // **데몬을 한 번 더 띄우기 전까지** 404 로 튕긴다. `ensureSchema` 는 멱등이고 던지지 않는다.
  const r = await ensureSchema(cfg, { log })
  if (!r.ok) return { pushed: 0, skipped: r.reason }
  if (r.version < CANDLES_MIN_SCHEMA_VERSION) {
    return { pushed: 0, skipped: `스키마 v${r.version} — candles 는 v${CANDLES_MIN_SCHEMA_VERSION} 부터` }
  }
  // 예산 초과는 skipped 가 아니라 error 다 — 올릴 수 있었는데 다 못 올렸다.
  // ensureSchema 내부(마이그레이션 적용)는 자르지 않는다 — 반쯤 적용된 DDL 을 만들 이유가 없다.
  const overMsg = (pushed) => `예산 ${budgetMs}ms 초과 — ${pushed}/${rows.length}행`
  if (overBudget()) return { pushed: 0, error: overMsg(0) } // 검사 ①

  let pushed = 0
  try {
    for (let i = 0; i < rows.length; i += CHUNK) {
      if (overBudget()) return { pushed, error: overMsg(pushed) } // 검사 ② — 청크 전
      const chunk = rows.slice(i, i + CHUNK)
      await upsertCandles(cfg, chunk, overBudget)
      pushed += chunk.length
    }
  } catch (e) {
    // 몇 행까지 올라갔는지는 알린다. 0 이면 통째로 실패, 그 외는 부분 성공이고
    // 다음 정산이 나머지를 덮어쓴다.
    return { pushed, error: e.message }
  }
  return { pushed }
}
