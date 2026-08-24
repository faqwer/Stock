/**
 * Market Pulse push — **일회성 경로** (후보 X · docs/WORK-2026-08-24-t-x-market-pulse.md §3.4)
 *
 * `candles.mjs` 와 동일한 규약이다 — 두 파일의 차이는 대상 테이블·최소 스키마 버전뿐이다:
 *
 *   · **`initMirror` 를 부르지 않는다.** 정산 프로세스가 하트비트를 찍으면 감시자(v7)에게
 *     "데몬이 살아 있다"고 거짓말이 된다.
 *   · **던지지 않는다.** Market Pulse 는 표시용 참고 지표라 실패해도 다음 실행이 UPSERT 로
 *     덮는다(멱등). 정산·rollover 를 인질로 잡으면 안 된다.
 *   · **`--dry-run` 축이 없다.** 지수는 시장 사실이라 파티션이 없다(스펙 §4-6). 드라이런
 *     실행에서는 호출부(fetch-market-pulse.mjs) 가 이 함수 자체를 부르지 않는다 — 여기서 다시
 *     확인하지 않는다(권한 축이 두 겹이면 어느 쪽이 게이트인지 모호해진다).
 *
 * **호출량이 60행 규모라 CHUNK 를 두지 않는다.** 캔들처럼 6,750행이 아니라 하루 3소스 × 20일
 * = 60행이 상한이다. 청킹이 필요 없고, 한 번의 upsert 로 끝난다.
 */

import { MARKET_PULSE_MIN_SCHEMA_VERSION } from './map.mjs'
import { MirrorError, readConfig, upsert } from './rest.mjs'
import { ensureSchema, SCHEMA_CACHE_RETRY } from './schema.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * "테이블이 아직 없다" 에만 짧게 기다렸다 다시 민다. `candles.mjs` 의 upsertCandles 와 같은
 * 이유 — `ensureSchema` 는 `daemon_heartbeat` 로만 캐시를 기다리는데, 방금 만든 두 테이블은
 * `notify pgrst` 가 비동기라 첫 upsert 가 404(PGRST205) 로 튕긴다. v13 을 받은 그날 저녁
 * 정산만 조용히 실패하는 경로다.
 */
async function upsertWithSchemaRetry(cfg, table, rows, conflict) {
  for (let i = 0; ; i++) {
    try {
      return await upsert(cfg, table, rows, conflict)
    } catch (e) {
      const cacheMiss = e instanceof MirrorError && e.isMissingSchema
      if (!cacheMiss || i >= SCHEMA_CACHE_RETRY.tries) throw e
      await sleep(SCHEMA_CACHE_RETRY.delayMs)
    }
  }
}

/**
 * @param {{ pulseRows: object[], metaRows: object[] }} rows `marketPulseFromFile()` 산출
 * @returns {{ pushed: number, skipped?: string, error?: string }}
 *          `pushed` 는 두 테이블 합계. `skipped` 는 "올릴 수 없는 상태"(미설정·구스키마),
 *          `error` 는 "올리다 실패" — candles 와 같은 규약.
 */
export async function pushMarketPulse({ pulseRows = [], metaRows = [] } = {}, { log = () => {} } = {}) {
  if (!pulseRows.length && !metaRows.length) return { pushed: 0 }

  let cfg
  try {
    cfg = readConfig()
  } catch (e) {
    return { pushed: 0, skipped: e.message }
  }
  if (!cfg) return { pushed: 0, skipped: 'SUPABASE_URL·SUPABASE_SERVICE_ROLE_KEY 미설정' }

  // 캔들과 같은 이유로 정산 프로세스에서도 스키마를 맞춘다 — 데몬만 마이그레이션을 적용하면
  // v13 을 받은 날 저녁 정산이 데몬 재기동 전까지 404 로 튕긴다.
  const r = await ensureSchema(cfg, { log })
  if (!r.ok) return { pushed: 0, skipped: r.reason }
  if (r.version < MARKET_PULSE_MIN_SCHEMA_VERSION) {
    return {
      pushed: 0,
      skipped: `스키마 v${r.version} — market_pulse 는 v${MARKET_PULSE_MIN_SCHEMA_VERSION} 부터`,
    }
  }

  let pushed = 0
  try {
    // 순서: pulse 먼저, meta 나중. meta 는 카드 헤더용이라 값이 반영 안 돼도 스파크라인은 뜬다
    // (§3.5 부분 실패의 화면 우선순위). 순서를 바꿔도 정합에는 영향 없다 — 두 테이블은 FK 로
    // 이어져 있지 않다.
    if (pulseRows.length) {
      await upsertWithSchemaRetry(cfg, 'market_pulse', pulseRows, 'source,date')
      pushed += pulseRows.length
    }
    if (metaRows.length) {
      await upsertWithSchemaRetry(cfg, 'market_pulse_meta', metaRows, 'source')
      pushed += metaRows.length
    }
  } catch (e) {
    // 몇 행까지 올라갔는지는 알린다. 다음 실행이 나머지를 덮어쓴다(upsert 라 멱등).
    return { pushed, error: e.message }
  }
  return { pushed }
}
