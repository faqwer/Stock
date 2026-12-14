/**
 * 로컬 상태 JSON → Supabase row 매핑 (docs/WORK-2026-08-10-supabase-mirror.md §1.6)
 *
 * **전부 순수 함수다.** IO도 네트워크도 없다 — 회귀 테스트가 실제로 검증할 수 있는 곳을
 * 여기 한 덩어리로 모아 둔다.
 *
 * 원칙: **없는 값을 지어내지 않는다**(운영규칙 1). 로컬에 없는 필드는 null로 간다.
 * 특히 `stop_loss`가 null이면 그 포지션은 손절이 발동하지 않는 상태이며(risk.mjs의
 * 손절 분기가 조용히 건너뛴다), 화면이 그 사실을 크게 보여줘야 한다. 0이나 평단으로
 * 메우면 무감시가 숨는다.
 */

// CN — 하락장 전용 전략 키(원천 1벌). state.mjs 는 IO 를 export 하지만 여기서는 상수만 쓴다(함수는 여전히 순수).
import { DOWNTREND_ELIGIBLE_KEYS, DOWNTREND_PANIC_REBOUND_KEY, DOWNTREND_SECOND_PULLBACK_KEY, DOWNTREND_STRATEGY_KEY } from '../state.mjs'

/**
 * 수치 변환. **null·undefined·빈 문자열은 null로 남는다.**
 *
 * `Number(null)`도 `Number('')`도 0이다. 그대로 쓰면 "체결가 불명"(null)이 0원으로,
 * "집계 제외"(realizedPnl null)가 손익 0으로 바뀐다 — 화면이 손실 난 청산을 **무손실**로
 * 보여주는 실제 사고 경로다(WORK-2026-07-29-kakao-unpriced-sell). null은 결측이 아니라 정보다.
 */
const num = (v) => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const str = (v) => (v === undefined || v === null || v === '' ? null : String(v))

/**
 * 자금 구조 컬럼(`settings.core_pct`·`satellite_pct`·`positions.capital_bucket`)이 생긴 스키마 버전.
 *
 * ★ **미적용 DB 에 이 필드를 실으면 upsert 가 PGRST204 로 던진다.** `ensureSchema` 는
 *   마이그레이션이 실패해도 미러를 살려 둔다(`mirror/schema.mjs` 헤더의 의도된 동작) —
 *   그 상태가 실제로 존재하고, `drainOnce` 의 settings/positions 단계에서 던지면
 *   **슬롯이 비워지지 않아** 그 아래 orders·fills·daemon_logs 가 세션 내내 멈춘다.
 *   하트비트는 이미 나간 뒤라 감시자(v7·v8)도 안 울고 웹은 "데몬 정상" 을 띄운다.
 *
 *   v9(`watchlist.last_price`)에서 이미 밟고 `mirror/index.mjs` 에
 *   `state.schemaVersion >= 9` 가드를 넣으며 *"표시용 기능이 자금 데이터를 볼모로 잡으면
 *   안 된다"* 고 못 박은 축이다. 이번엔 자금 데이터 쪽이 같은 함정을 밟지 않게 **같은 형태의
 *   가드**를 건다.
 *
 *   기본값 0 은 "스키마 버전을 모른다" 이고 그때는 필드를 뺀다 — 호출자가 인자를 빠뜨려도
 *   미러가 멈추는 방향으로는 틀리지 않는다.
 */
export const CAPITAL_SCHEMA_VERSION = 15

/**
 * `settings.<regime>_strategy_keys`(배열 3컬럼)를 만든 마이그레이션 번호 (스펙 `Z-1` · 표시 축).
 *
 * 미만인 DB 에는 그 컬럼이 없다 — 보내면 PostgREST 가 거부하고, `settings` 는 drain 순서상
 * **맨 앞**이라 그 아래 positions·orders·fills 가 세션 내내 멈춘다. `CAPITAL_SCHEMA_VERSION`
 * 과 같은 형태의 가드이고 같은 이유다. 기본값 0("모른다")이면 필드를 뺀다.
 */
export const MULTI_STRATEGY_SCHEMA_VERSION = 17

/**
 * `positions.doc`·`regime.hysteresis_base` 를 만든 마이그레이션 번호 (후보 `AU-3` · 0022).
 *
 * 두 컬럼은 **동기화의 원격→로컬 원천**이다(행 컬럼은 손실 투영 — 스펙 §1 #4·#5). 미만인 DB 에
 * 실으면 PGRST204 로 positions·regime 슬롯이 안 비워져 드레인이 멈춘다 — `CAPITAL_SCHEMA_VERSION`
 * 과 같은 형태의 가드이고 같은 이유다. 기본값 0("모른다")이면 키를 뺀다.
 */
export const SYNC_DOC_SCHEMA_VERSION = 22

/**
 * `settings.core_max_positions`(월간 보유 상한)를 만든 마이그레이션 번호 (후보 BY · 0027).
 *
 * 미만인 DB 에는 그 컬럼이 없다 — 실으면 PATCH 가 4xx 로 영구 실패한다(settings 는 drain 맨 앞).
 * 같은 형태의 가드이고 같은 이유다. 기본값 0("모른다")이면 키를 뺀다.
 */
export const CORE_MAX_SCHEMA_VERSION = 27

/**
 * `settings.commission_pct`(표시 전용 수수료율)를 만든 마이그레이션 번호 (후보 CK · 0030).
 *
 * 미만인 DB 에는 그 컬럼이 없다 — 실으면 PATCH 가 PGRST204 로 영구 실패한다(settings 는 drain 맨 앞).
 * `CORE_MAX_SCHEMA_VERSION` 과 같은 형태의 가드이고 같은 이유다.
 */
export const COMMISSION_SCHEMA_VERSION = 30

/**
 * `settings.downtrend_strategy_keys`(하락장 매핑)를 만든 마이그레이션 번호 (후보 CN-4 · 0032).
 *
 * 미만인 DB 에는 그 컬럼이 없다 — 실으면 PATCH 가 PGRST204 로 영구 실패한다(settings 는 drain 맨 앞).
 * `CORE_MAX_SCHEMA_VERSION` 과 같은 형태의 가드이고 같은 이유다. 0032 는 default·CHECK·FK 트리거가 없어
 * 32 이상에서는 이 컬럼이 drain 을 멈출 경로가 없다.
 */
export const DOWNTREND_MAPPING_SCHEMA_VERSION = 32

// ---------------------------------------------------------------------------
// positions
// ---------------------------------------------------------------------------

export function positionRow(p, dryRun, updatedAt, schemaVersion = 0) {
  return {
    ticker: String(p.ticker),
    dry_run: dryRun,
    name: str(p.name),
    // 시장(KOSPI/KOSDAQ). 데몬이 진입 시점에 계획 후보의 market 을 그대로 embed 한다
    // (engine/daemon.mjs newPos). 옛 포지션(단계 4 이전)은 null 로 남고 익일 rollover 가 자연 흡수한다.
    market: str(p.market),
    // 자금 몫 (스펙 ② §4.1 4-B). 옛 포지션은 null 로 간다 — DB CHECK 가 null 을 허용하고,
    // 소비 규약은 "null = 새틀라이트"(§6.2)다. 여기서 'satellite' 로 채우면 진입 당시 태그가
    // 아닌 값이 DB 에 박혀 ③ 의 코어 예외 분기가 잘못된 종목에 걸린다.
    // **0015 미적용 DB 에서는 키 자체를 싣지 않는다** (CAPITAL_SCHEMA_VERSION 주석 참조).
    ...(schemaVersion >= CAPITAL_SCHEMA_VERSION
      ? {
          capital_bucket:
            p.capitalBucket === 'core' || p.capitalBucket === 'satellite' ? p.capitalBucket : null,
        }
      : {}),
    qty: Number(p.qty) || 0,
    avg_price: num(p.avgPrice) ?? 0,
    last_price: num(p.lastPrice),
    entry_date: str(p.entryDate),
    holding_days: num(p.holdingDays),
    // null이면 "손절 감시 없음"이다. 이 null은 정보이지 결측이 아니다.
    stop_loss: num(p.stopLoss?.price),
    take_profit_1: num(p.takeProfit?.[0]?.price),
    take_profit_2: num(p.takeProfit?.[1]?.price),
    trailing_stop: p.trailingStop ?? null,
    // 미체결 주문이 붙어 있으면 손절·익절 판정이 통째로 스킵된다. 화면이 알아야 한다.
    pending: !!p.pendingOrder,
    // §④ S2 — 소스를 `p.strategyTag` (사람이 읽는 문자열) → `p.strategy_key` (시딩 키) 로 교체.
    // v6 마이그레이션이 `positions_strategy_key_fk` 를 부여했으므로 신규 INSERT/UPDATE 는 반드시
    // 시딩 키(`turtle-20d-breakout` 등)여야 FK 를 통과한다. 사람이 읽는 tag(예: "UPTREND · 20일선 +2.1%")
    // 는 positions 스키마에 별도 컬럼이 없어 미러 대상에서 뺀다 — 웹은 S3 에서 strategy_key 로
    // strategies.display_name 을 조회해 사람이 읽는 이름을 표시한다.
    // 옛 포지션(strategy_key 미기록) 은 null 로 간다 — FK 는 nullable 이라 허용된다.
    // CN R12 — 원격 v31 미만에는 하락장 전용 전략 행이 없다(`strategyRows` 가 생략) → 그 키로 올리면
    //   23503 으로 positions upsert 가 던져 드레인이 멈춘다. 그 경우만 null(FK nullable · 원본은 `doc` 에 남는다).
    //   EI — 새 키는 원격 v38(0038) 이상에만 행이 있다 · 술어는 `downtrendKeyPushable` 1벌(strategyRows 와 공유).
    strategy_key:
      DOWNTREND_ELIGIBLE_KEYS.includes(p.strategy_key) && !downtrendKeyPushable(p.strategy_key, schemaVersion) ? null : str(p.strategy_key),
    rationale: str(p.rationale),
    // 후보 AU-3 — 로컬 객체 전체(무손실). **JSON 왕복 사본**을 싣는다: 참조를 들고 있으면 드레인
    // 전에 데몬이 객체를 바꿔 반쯤 갱신된 문서가 올라가고(mark* 규약), undefined 필드는 jsonb 가
    // 어차피 버리므로 저장될 모양과 같게 맞춘다. 0022 미적용 DB 에서는 키 자체를 싣지 않는다.
    ...(schemaVersion >= SYNC_DOC_SCHEMA_VERSION ? { doc: JSON.parse(JSON.stringify(p)) } : {}),
    updated_at: updatedAt ?? new Date().toISOString(),
  }
}

export function positionRows(positionsData, dryRun, schemaVersion = 0) {
  const at = positionsData?.updatedAt ?? new Date().toISOString()
  return (positionsData?.positions ?? [])
    .filter((p) => p?.ticker)
    .map((p) => positionRow(p, dryRun, at, schemaVersion))
}

// ---------------------------------------------------------------------------
// watchlist — 오늘 계획의 후보
// ---------------------------------------------------------------------------

/**
 * `watchlist.strategy_key` 를 만든 마이그레이션 번호 (후보 `BI` · 표시 축).
 *
 * 미만인 DB 에 이 키를 실으면 PostgREST 가 거부(PGRST204)하고 슬롯이 안 비워져 drain 이
 * 멈춘다(v9 선례). `CAPITAL_SCHEMA_VERSION` 과 같은 형태 — 기본값 0("모른다")이면 키를 뺀다.
 */
export const WATCHLIST_STRATEGY_KEY_SCHEMA_VERSION = 20

/**
 * 0021 — `daemon_heartbeat.host_id` (후보 BB). 다른 PC 데몬 기동 차단의 판정 원천이다.
 * **미적용 DB 에서는 키 자체를 싣지 않는다** — 하트비트는 드레인 맨 앞이라 400 한 번이 드레인 전체를
 * 멈춘다.
 *
 * 값은 세 갈래다(스펙 §12 Q3 · 2026-09-29 사용자 판정 ⓑ):
 * - 문자열 → 그 값.
 * - **`null` → `host_id: null`** — 데몬이 자기 PC 식별자를 **모른다**(host-id 판독 실패)는 기록이다.
 *   생략하면 행에 **다른 PC 의 식별자가 남아**, 그 PC 가 뒤이어 뜰 때 `SELF` 로 claim 해 **경고 없이
 *   두 데몬이 돈다.** null 이면 그 PC 는 `LEGACY_LIVE`(경고 1건) 로 간다.
 * - `undefined`(심지 않은 옛 호출부·부팅 초) → **키 생략.** ⛔ `undefined` 를 null 로 접지 마라 —
 *   upsert(merge) 가 자기 식별자를 매 하트비트 지워 다음 부팅의 `SELF` 판정이 죽는다.
 */
export const HOST_ID_SCHEMA_VERSION = 21

export function watchlistRows(plan, dryRun, schemaVersion = 0) {
  return (plan?.candidates ?? [])
    .filter((c) => c?.ticker)
    .map((c) => ({
      ticker: String(c.ticker),
      dry_run: dryRun,
      name: str(c.name),
      market: str(c.market),
      source: 'screener',
      rationale: str(c.rationale),
      strategy_tag: str(c.strategyTag),
      // 전략 이름 표시의 원천(BI). strategy_tag 는 국면+지표 조각이라 이름이 아니다 — 둘 다 싣는다.
      ...(schemaVersion >= WATCHLIST_STRATEGY_KEY_SCHEMA_VERSION ? { strategy_key: str(c.strategyKey) } : {}),
      entry_min_price: num(c.entry?.minPrice),
      entry_max_price: num(c.entry?.maxPrice),
      // 상세 차트의 기준선(v11). minPrice(갭하락 하한선)와 다른 값이다 — 겸용 금지.
      trigger_price: num(c.entry?.triggerPrice),
      stop_loss: num(c.stopLoss?.price),
      take_profit_1: num(c.takeProfit?.[0]?.price),
      take_profit_2: num(c.takeProfit?.[1]?.price),
      risk_reward: num(c.riskReward),
      budget_krw: num(c.budgetKRW),
      // gate_* 는 채우지 않는다 — §7.3 판정은 단계 4 몫이다. 추측으로 'pass'를 넣으면
      // 화면이 "게이트 통과"라고 거짓말한다.
    }))
}

// ---------------------------------------------------------------------------
// signals — 포착 이력 (후보 T-3 세션 1)
// ---------------------------------------------------------------------------

/**
 * 계획 후보 1건 + 확정된 포착가 → `signals` 행.
 *
 * ★ **포착가 없이는 행을 만들지 않는다**(null 반환). 채점의 기준가가 없는 기록은 만들
 *   이유가 없고, 나중에 0 이나 현재가로 메우면 "포착 후 성과" 가 통째로 거짓이 된다
 *   (스펙 §2-1). 호출부는 **미러가 방금 포착가를 확정한 그 순간에만** 이 함수를 부른다.
 *
 * ★ **`capture_date` 는 계획의 `asOfDate` 다** — 실행 시각의 날짜가 아니다. 장 시작 전에
 *   만든 계획을 장중에 처음 조회해도 그 신호는 그날 계획의 것이고, 자정을 넘겨 도는
 *   경우에도 계획 날짜가 기준이어야 같은 계획이 두 날짜로 갈리지 않는다.
 *
 * ★ **`entered`·채점 컬럼은 넣지 않는다.** 포착 시점에 알 수 없는 값이고, 여기서 false 로
 *   채우면 "진입 안 함" 이라고 단정하는 셈이다(§3 — 지어내지 않는다).
 */
/**
 * `signals.strategy_key`·`orders.strategy_key`·`orders.name` 을 만든 마이그레이션 번호 (후보 `CY` · 표시 축).
 * 미만 DB 에 이 키를 실으면 PostgREST 가 거부(PGRST204)하고 drain 이 멈춘다(v9·v20 선례) — 키 자체를 뺀다.
 */
export const STRATEGY_KEY_HISTORY_SCHEMA_VERSION = 34

export function signalRow(candidate, meta, capturedPrice, dryRun, schemaVersion = 0) {
  const price = num(capturedPrice)
  const captureDate = str(meta?.captureDate)
  if (!candidate?.ticker || !captureDate || price == null || price <= 0) return null
  return {
    ticker: String(candidate.ticker),
    capture_date: captureDate,
    dry_run: dryRun,
    name: str(candidate.name),
    market: str(candidate.market),
    source: 'screener',
    strategy_tag: str(candidate.strategyTag),
    // 전략 이름 표시의 원천(CY). strategy_tag 는 국면+지표 조각이라 이름이 아니다 — 둘 다 싣는다.
    ...(schemaVersion >= STRATEGY_KEY_HISTORY_SCHEMA_VERSION ? { strategy_key: str(candidate.strategyKey) } : {}),
    rationale: str(candidate.rationale),
    regime: str(meta?.regime),
    captured_price: price,
    trigger_price: num(candidate.entry?.triggerPrice),
    stop_loss: num(candidate.stopLoss?.price),
    take_profit_1: num(candidate.takeProfit?.[0]?.price),
    captured_at: new Date().toISOString(),
  }
}

/**
 * 계획 → 신호 생성에 필요한 메타 + 티커별 후보 원본.
 *
 * 미러는 포착가를 **장중에** 확정하는데(관심종목 루프의 첫 조회), 그때는 계획 객체가
 * 손에 없다. `markWatchlist` 가 계획을 받는 그 순간에 필요한 것만 접어 둔다.
 */
export function signalMeta(plan) {
  const byTicker = new Map()
  for (const c of plan?.candidates ?? []) {
    if (c?.ticker) byTicker.set(String(c.ticker), c)
  }
  return { captureDate: str(plan?.asOfDate), regime: str(plan?.regime), byTicker }
}

// ---------------------------------------------------------------------------
// orders / fills — trades.jsonl 파생
// ---------------------------------------------------------------------------

/**
 * 재전송 멱등 키. `orderId`만으로는 부족하다 — 같은 주문의 전송 레코드와 체결 레코드가
 * 각각 다른 테이블로 가고, KIS 주문번호는 일자별로 재사용될 수 있다.
 */
export function clientKey(rec) {
  const id = str(rec?.orderId)
  const ts = str(rec?.ts)
  return id && ts ? `${id}|${ts}` : null
}

/**
 * trades.jsonl 레코드 배열 → { orders, fills, skipped }
 *
 * 키를 만들 수 없는 레코드(orderId·ts 결손)는 **버린다.** 키 없이 넣으면 재시도마다
 * 중복 행이 쌓여 체결 이력과 손익 집계가 조용히 부풀어 오른다.
 */
export function tradeRows(records, schemaVersion = 0) {
  const orders = []
  const fills = []
  let skipped = 0

  for (const r of records ?? []) {
    const key = clientKey(r)
    if (!key || !r.ticker) {
      skipped += 1
      continue
    }
    if (r.event === 'FILL_CONFIRMED') {
      fills.push({
        client_key: key,
        ord_no: str(r.orderId),
        ticker: String(r.ticker),
        side: String(r.side ?? ''),
        qty: Number(r.filledQty) || 0,
        price: num(r.avgFillPrice),
        avg_buy_price: num(r.avgPrice),
        remaining_qty: num(r.remainingQty),
        // null은 "체결가 불명 → 집계 제외"다. 0으로 접으면 무손실 청산으로 오독된다.
        pnl: num(r.realizedPnl),
        dry_run: !!r.dryRun,
        filled_at: String(r.ts),
      })
      continue
    }
    if (r.event) {
      skipped += 1 // 미지의 이벤트 종류는 조용히 흘린다(스키마를 추측하지 않는다)
      continue
    }
    orders.push({
      client_key: key,
      ticker: String(r.ticker),
      side: String(r.side ?? ''),
      qty: Number(r.qty) || 0,
      price: num(r.price),
      market_order: !!r.market,
      ord_no: str(r.orderId),
      org_no: str(r.orgNo),
      reason: str(r.reason),
      strategy_tag: str(r.strategyTag),
      // CY — 전략 이름·종목명. 0034 이전에 쓴 레코드는 두 키가 없어 null 로 간다(소급 없음).
      ...(schemaVersion >= STRATEGY_KEY_HISTORY_SCHEMA_VERSION ? { strategy_key: str(r.strategyKey), name: str(r.name) } : {}),
      dry_run: !!r.dryRun,
      placed_at: String(r.ts),
    })
  }
  return { orders, fills, skipped }
}

// ---------------------------------------------------------------------------
// daily_risk / regime
// ---------------------------------------------------------------------------

export function dailyRiskRow(snapshot, dryRun) {
  if (!snapshot?.tradeDate) return null
  return {
    trade_date: String(snapshot.tradeDate),
    dry_run: dryRun,
    base_equity_krw: num(snapshot.baseEquityKRW),
    cash_krw: num(snapshot.cashKRW),
    cash_source: str(snapshot.cashSource),
    realized_pnl: num(snapshot.realizedPnlKRW),
    max_daily_loss_pct: num(snapshot.maxDailyLossPct),
    loss_limit_hit: !!snapshot.lossLimitHit,
    entries_count: num(snapshot.entriesCount),
    updated_at: new Date().toISOString(),
  }
}

export function regimeRow(regime, schemaVersion = 0) {
  if (!regime?.asOfDate || !regime?.regime) return null
  return {
    trade_date: String(regime.asOfDate),
    regime: String(regime.regime),
    confidence: num(regime.confidence),
    params: regime.params ?? null,
    evidence: regime.evidence ?? null,
    // 후보 AU-3 — 다음 날 판정 입력(decide-regime::hysteresisInput). 0022 미적용 DB 에는 싣지 않는다.
    ...(schemaVersion >= SYNC_DOC_SCHEMA_VERSION ? { hysteresis_base: str(regime.hysteresisBase) } : {}),
    updated_at: new Date().toISOString(),
  }
}

// ---------------------------------------------------------------------------
// sector_map (후보 DI-2 · 0035)
// ---------------------------------------------------------------------------

/** `0035` 가 `sector_map` 을 만든 버전. 그 미만 원격에는 싣지 않는다(404 를 만들지 않는다). */
export const SECTOR_MAP_SCHEMA_VERSION = 35

/**
 * 섹터 지도 문서 1장 → 단일 행(`id = 1`). 문서는 통째로 jsonb 에 싣는다 — 화면이 문서 1장을 읽는다(Q6).
 * 드라이런 축 없음(시장 사실 · `regimeRow` 와 같다). 형태 검사는 데몬 `markSectorMapIfChanged` 가 소유한다.
 */
export function sectorMapRow(doc, schemaVersion = 0) {
  if (schemaVersion < SECTOR_MAP_SCHEMA_VERSION) return null
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return null
  return { id: 1, doc, updated_at: new Date().toISOString() }
}

// ---------------------------------------------------------------------------
// strategies · settings (§④ S2)
//
// 로컬 SSOT (`state/strategies.json`·`state/settings.json`) 를 Supabase 미러 컬럼 shape 로
// 옮긴다. **로컬은 snake_case, 스키마도 snake_case** 라 필드명 변환은 없다 — 값만 정규화한다.
// S3 에서 GUI 편집이 붙으면 이 함수 소비처가 늘어난다.
// ---------------------------------------------------------------------------

/**
 * CN R12 — `0031` 이 strategies CHECK 를 키 한정으로 바꾼 버전. 그 미만 원격에 `allowed_regimes` 에
 * DOWNTREND 가 든 행을 올리면 23514(4xx) 로 던지고, strategies upsert 는 예외를 삼키지 않아
 * `drainOnce` 가 슬롯을 못 비운 채 매 주기 같은 자리에서 멈춘다 — settings·positions·trades 가 세션 내내
 * 0건이고 하트비트는 앞서 나가 웹·감시자는 초록이다(`Z-8` 유형 · 2026-10-20 코드 실측 ·
 * `test-supabase-mirror` 가 0006 CHECK 스텁으로 재현). 그래서 **행 단위로 생략**한다 — 새 행이라
 * 생략의 대가는 웹에 그 전략이 안 보이는 것뿐이다. ⛔ 이 가드를 지우지 마라.
 */
export const DOWNTREND_STRATEGY_SCHEMA_VERSION = 31
/** 후보 EI — `0038` 이 CHECK 키 리터럴에 `downtrend-second-pullback` 을 더한 버전(그 미만 원격에 올리면 23514 · 위와 같은 결). */
export const DOWNTREND_SECOND_PULLBACK_SCHEMA_VERSION = 38
/** 후보 FT-E — `0039` 가 CHECK 키 리터럴에 `downtrend-panic-rebound` 를 더한 버전(그 미만 원격에 올리면 23514 · 위와 같은 결). */
export const DOWNTREND_PANIC_REBOUND_SCHEMA_VERSION = 39

/**
 * 하락장 허용 키의 행·참조를 원격에 올려도 되나 — 키별 버전 술어 1벌(`strategyRows` · `positionRow` 공유).
 * ⛔ 키별 버전 밖으로 넓히지 마라(그 버전 미만 원격의 CHECK·FK 가 드레인을 세션 내내 멈춘다).
 */
export function downtrendKeyPushable(key, schemaVersion) {
  return (key === DOWNTREND_STRATEGY_KEY && schemaVersion >= DOWNTREND_STRATEGY_SCHEMA_VERSION) ||
    (key === DOWNTREND_SECOND_PULLBACK_KEY && schemaVersion >= DOWNTREND_SECOND_PULLBACK_SCHEMA_VERSION) ||
    (key === DOWNTREND_PANIC_REBOUND_KEY && schemaVersion >= DOWNTREND_PANIC_REBOUND_SCHEMA_VERSION)
}

/**
 * @param {object|null} strategies 로컬 전략 맵
 * @param {number} schemaVersion 원격 스키마 버전. **부재 = 0**(모르면 DOWNTREND 행을 싣지 않는다 —
 *        드레인을 멈출 수 있는 행을 추측으로 보내지 않는다).
 */
export function strategyRows(strategies, schemaVersion = 0) {
  if (!strategies || typeof strategies !== 'object') return []
  return Object.values(strategies)
    .filter((s) => s?.strategy_key)
    // 술어는 0031 CHECK 와 **같다** — DOWNTREND 를 담은 행은 v31 이상 · 하락장 전용 키 · 정확히
    // ['DOWNTREND'] 일 때만 싣는다. 손편집으로 다른 키에 DOWNTREND 를 담은 행은 어느 버전에서도 생략한다
    // (실으면 v31 에서도 23514 로 드레인이 멈춘다).
    .filter((s) => {
      const ar = Array.isArray(s.allowed_regimes) ? s.allowed_regimes.map(String) : []
      if (!ar.includes('DOWNTREND')) return true
      return downtrendKeyPushable(s.strategy_key, schemaVersion) && ar.length === 1
    })
    .map((s) => ({
      strategy_key: String(s.strategy_key),
      display_name: str(s.display_name),
      max_positions: Number(s.max_positions) || 0,
      position_size_pct: num(s.position_size_pct) ?? 0,
      stop_loss_pct: num(s.stop_loss_pct) ?? 0,
      take_profit_1_pct: num(s.take_profit_1_pct) ?? 0,
      // take_profit_2 는 nullable — 없는 전략이 있을 수 있다 (§③-1)
      take_profit_2_pct: num(s.take_profit_2_pct),
      trailing_stop_pct: num(s.trailing_stop_pct) ?? 0,
      max_daily_loss_pct: num(s.max_daily_loss_pct) ?? 0,
      allow_new_entry: !!s.allow_new_entry,
      allowed_regimes: Array.isArray(s.allowed_regimes) ? s.allowed_regimes.map(String) : [],
      active: s.active !== false, // 기본 true
      updated_at: new Date().toISOString(),
    }))
}

/**
 * @param {object} settings 로컬 `state/settings.json` 의 settings 객체
 * @param {number} schemaVersion 미러가 확인한 DB 스키마 버전
 * @param {object|null} strategies 로컬 전략 맵. **주면 무효 참조를 검사한다**(⑤ §9.3.2)
 * @param {((msg: string) => void)|null} log 스킵 사유 1줄
 */
export function settingsRow(settings, schemaVersion = 0, strategies = null, log = null) {
  if (!settings || typeof settings !== 'object') return null
  if (settings.id !== 1) return null // 단일 행 (§③-4)
  // ⑤ §9.3.2 — 단수 키가 `strategies` 에 없으면 **이 행 push 를 건너뛴다**.
  // `settings.<regime>_strategy_key` 는 DB 에서 `not null references strategies` 라, ⑤ 가 지운
  // `default-*` 를 가리키는 기존 설치가 그대로 push 하면 **FK 위반으로 던진다** → settings 는
  // drain 순서상 앞이라 슬롯이 안 비고 그 아래 positions·orders·fills 가 세션 내내 멈춘다.
  // **표시 축이다 — 매매와 무관하고 데몬은 계속 돈다**(웹의 이 행만 옛 값에서 멈춘다).
  // ⛔ 배열 첫 원소로 **치환하지 마라** — `ensureLocalSeed` 규칙 10 의 "치환 금지" 를 미러가
  //    스스로 깨는 것이고, 사용자가 고르지 않은 값이 웹에 사실처럼 뜬다.
  if (strategies && typeof strategies === 'object') {
    const missing = ['uptrend', 'sideways', 'correction']
      .map((p) => `${p}_strategy_key`)
      .filter((f) => {
        // ⚠️ `null`·`''`·부재도 막는다 — 그 값을 그대로 보내면 `not null` 컬럼에서 `23502` 로
        //    던지고, settings 는 drain 순서상 맨 앞이라 **가드가 막으려던 것과 같은 정지**가
        //    난다(리뷰 2바퀴 권고). 스킵은 표시 축이고 매매는 계속 돈다.
        const k = str(settings[f])
        return k === null || !Object.hasOwn(strategies, k)
      })
    if (missing.length > 0) {
      log?.(
        `settings push 건너뜀 — 단수 키가 strategies 에 없다: ${missing
          .map((f) => `${f}=${settings[f]}`)
          .join(' · ')} (표시 축 · 매매 무관 · GUI 전략 탭에서 재선택하면 해소)`,
      )
      return null
    }
  }
  // ★ `Z-1` — 국면별 **전략 배열**을 싣는다(표시 축). 이것이 없으면 두 화면의 운용 원칙 카드가
  //   단수 키 하나만 보고 **사용자가 고르지 않은 전략의 손절·비중을 사실처럼 편다.**
  //
  //   ⚠️ **가드는 컬럼 단위 생략이지 행 전체 스킵이 아니다.** 배열 컬럼은 `not null` 이라
  //   **어떤 경우에도 DB 의 옛 배열을 지울 수 없다** — 행을 통째로 스킵해 봐야 그 컬럼의
  //   진실성은 하나도 나아지지 않고 `core_pct`·단수 키·`updated_at` 까지 함께 얼어붙는다.
  //   단수 키 가드가 행 스킵인 이유는 *"보내면 FK 로 던진다"* 이고, 여기서는
  //   *"안 보내면 안 던진다"* 가 성립한다 — **축이 다르다.**
  //
  //   ⛔ **원소를 걸러서 보내지 마라** — 유효성의 소유자는 ⑤ 규칙 10 하나다. 미러가 거르면
  //   사용자가 고른 것보다 **좁은 목록이 웹에 사실처럼 뜨고**, 전부 걸러지면 빈 배열이 되어
  //   0017 의 `nonempty` CHECK 로 **결국 드레인이 멈춘다**(가드가 막으려던 바로 그 정지).
  //   ⛔ 정렬·중복 제거 금지 — **배열 순서가 곧 우선순위**다(④ §5.2).
  const arrayCols = {}
  if (schemaVersion >= MULTI_STRATEGY_SCHEMA_VERSION) {
    for (const p of ['uptrend', 'sideways', 'correction']) {
      const field = `${p}_strategy_keys`
      const arr = settings[field]
      // 0017 의 제약 셋을 그대로 뒤집은 판정이다: not null · nonempty CHECK · FK 트리거.
      let skip = null
      // ★★ **맵이 없으면 검사하지 않고 *생략*한다 — 통과시키지 않는다.**
      //   ⛔ 단수 키의 "맵 미제공이면 무검사 통과"(아래 ⓓ 계약)를 여기로 전용하지 마라.
      //   축이 다르다: 단수 키는 **시딩이 소유**해 DB(0006·0018)에 항상 존재하지만, 배열
      //   원소는 **사용자가 소유**한다(GUI 가 임의 키를 만든다). `loadStrategies()` 는 손상
      //   JSON 에 null 을 내고 `daemon.mjs` 는 그때도 `markSettings(settings, null)` 을 부르므로,
      //   무검사로 실으면 DB `strategies` 에 없는 키 하나가 0017 FK 트리거를 던지고 —
      //   `drainOnce` 가 슬롯을 비우지 않아 **positions·orders·fills 가 세션 내내 멈춘다**
      //   (하트비트는 계속 초록이라 경보도 안 뜬다 = 가드가 막으려던 바로 그 정지).
      //   생략의 대가는 0이다: 컬럼이 not null 이라 DB 의 옛 배열이 그대로 산다.
      if (!strategies || typeof strategies !== 'object') skip = '전략 맵 없음 — 원소를 검증할 수 없다'
      else if (!Array.isArray(arr)) skip = `배열이 아님 (${JSON.stringify(arr)})`
      else if (arr.length === 0) skip = '빈 배열 — 0017 nonempty CHECK 위반'
      else {
        const unknown = arr.filter((k) => {
          const key = str(k)
          // ★ 맵에 키가 있는 것만으로는 부족하다 — DB 에 실제로 올라가는 것은 `strategyRows` 가
          //   **값 객체의 `s.strategy_key`** 로 만든 행이다(§4 규칙 7 의 함의가 깨지는 자리).
          //   그래서 존재 확인이 아니라 **그 값이 이 키와 같은지**를 본다: 값에 `strategy_key` 가
          //   없으면 `strategyRows` 가 떨구고, 다른 키가 들어 있으면 DB 에는 *그* 키가 올라가
          //   둘 다 이 원소가 DB 에 없는 상태가 된다 → 0017 FK 트리거 → drain 정지.
          return key === null || strategies[key]?.strategy_key !== key
        })
        if (unknown.length > 0) skip = `strategies 에 없는 원소: ${unknown.join(', ')}`
      }
      if (skip) {
        log?.(
          `settings.${field} 컬럼 생략 — ${skip} ` +
            `(표시 축 · 매매 무관 · GUI 전략 탭에서 재선택하면 해소)`,
        )
        continue
      }
      arrayCols[field] = arr.map(String)
    }
  }

  // ★ `Z-8` — 국면 **동시보유 상한**을 싣는다(표시 축). 카드는 지금까지 전략 정원을
  //   "최대 보유" 로 불렀고, 진입을 실제로 막는 이 값(`risk.mjs` 가 쓰는 값)은 두 화면
  //   어디에도 없었다.
  //
  //   ⚠️ **가드는 컬럼 단위 생략이다** — 배열 컬럼과 같은 축이고 행 전체 스킵이 아니다.
  //   0017 의 컬럼은 `not null` + default 라 **안 보내면 DB 의 옛 값이 그대로 산다**
  //   (= 화면이 옛 값에서 멈출 뿐이고 그 사실은 카드 각주가 이미 말한다). 반대로 보내면
  //   던진다: `-1` → nonneg CHECK(23514) · `"150"`·`3.5` → 22P02 · `2147483648` → int4
  //   overflow(22003). `settings` 는 drain 맨 앞이라 하나만 던져도 그 아래
  //   positions·orders·fills 가 세션 내내 멈춘다(하트비트는 초록이라 경보도 없다).
  //
  //   ⛔ **clamp·기본값 대체 금지** — 손상값을 5/3/2 나 0 으로 바꾸면 **사용자가 넣지 않은
  //   숫자가 화면에 사실처럼 뜬다.** `loadSettings` 가 손상을 고치지 않는 이유와 같은 축이고,
  //   중간에 세탁이 하나 들어가면 그 연쇄가 통째로 무의미해진다(④ §4.2).
  //   ⛔ 여기서 범위 정책을 재발명하지 마라 — 이 층의 판정 기준은 **"DB 가 받아들이는가"**
  //   하나이고, 값의 타당성은 마지막 게이트(`apply-plan` 의 `intIn`)가 거부한다.
  const capCols = {}
  if (schemaVersion >= MULTI_STRATEGY_SCHEMA_VERSION) {
    for (const p of ['uptrend', 'sideways', 'correction']) {
      const field = `${p}_max_positions`
      const v = settings[field]
      // 0017 의 제약을 그대로 뒤집은 판정이다: int4 · not null · `>= 0` CHECK.
      let skip = null
      if (!Number.isInteger(v)) skip = `정수가 아님 (${JSON.stringify(v)})`
      else if (v < 0) skip = `음수 — 0017 nonneg CHECK 위반 (${v})`
      // GUI 전략 탭은 정수 ≥ 0 이면 무조건 저장한다 — 손편집이 아니어도 도달하는 경로다.
      else if (v > 2147483647) skip = `int4 범위 초과 (${v})`
      if (skip) {
        log?.(
          `settings.${field} 컬럼 생략 — ${skip} ` +
            `(표시 축 · 매매 무관 · GUI 전략 탭에서 고치면 해소)`,
        )
        continue
      }
      capCols[field] = v
    }
    // ★ `AU-2` R2-1 — 국면 **노출 상한**도 싣는다(push 무손실화). 0017 이 컬럼을 만들고 default
    //   100 으로 채웠지만 지금까지 싣지 않아 **원격 값은 로컬과 무관한 100** 이었다 — 그 상태로는
    //   동기화가 이 값을 받아 올 수 없다(무손실이 아니면 pull 불가).
    //   가드는 `_max_positions` 와 **같은 컬럼 단위 생략**이다. 0017 제약을 그대로 뒤집은 판정:
    //   int4 · not null · `between 0 and 100` CHECK. 던지면 settings 가 drain 맨 앞이라
    //   positions 이하가 세션 내내 멈춘다. ⛔ clamp·기본값 대체 금지(위와 같은 이유).
    for (const p of ['uptrend', 'sideways', 'correction']) {
      const field = `${p}_exposure_pct`
      const v = settings[field]
      let skip = null
      if (!Number.isInteger(v)) skip = `정수가 아님 (${JSON.stringify(v)})`
      else if (v < 0 || v > 100) skip = `0~100 밖 — 0017 range CHECK 위반 (${v})`
      if (skip) {
        log?.(
          `settings.${field} 컬럼 생략 — ${skip} ` +
            `(표시 축 · 매매 무관 · GUI 전략 탭에서 고치면 해소)`,
        )
        continue
      }
      capCols[field] = v
    }
  }
  // ★ BY R2 — 월간 보유 상한. 로컬 SSOT 에 시딩되는 키라 투영이 안 실으면 동기화가 settings 묶음을
  //   매번 unsyncable 로 본다. 가드는 위와 같은 **컬럼 단위 생략**이고 판정 기준은 "DB 가 받아들이는가"
  //   하나다(int4 · not null · `>= 1` CHECK) — 정책 상한(`TOP_N`)을 넘는 손편집(15)도 **싣는다**
  //   (거부는 apply-plan 의 몫 · 그래야 왕복이 무손실이다). ⛔ clamp·기본값 대체 금지.
  // EU ③ R3-3 — 옛 키라 신규 설치에는 없다(시딩 백필 삭제). **부재는 조용히 생략**(지어내지 않는다 · 왕복 무손실).
  if (schemaVersion >= CORE_MAX_SCHEMA_VERSION && Object.hasOwn(settings, 'core_max_positions')) {
    const v = settings.core_max_positions
    let skip = null
    if (!Number.isInteger(v)) skip = `정수가 아님 (${JSON.stringify(v)})`
    else if (v < 1) skip = `1 미만 — 0027 CHECK 위반 (${v})`
    else if (v > 2147483647) skip = `int4 범위 초과 (${v})`
    if (skip) {
      log?.(
        `settings.core_max_positions 컬럼 생략 — ${skip} ` +
          `(표시 축 · 매매 무관 · GUI 전략 탭에서 고치면 해소)`,
      )
    } else {
      capCols.core_max_positions = v
    }
  }
  // ★ CK §2.3 — 수수료율(표시 전용 · 엔진 소비자 0). 로컬 SSOT 에 시딩되는 키라 투영이 안 실으면
  //   동기화가 settings 묶음을 unsyncable 로 본다. 판정 기준은 "DB(float8 · CHECK 없음)가 받는가" 하나 —
  //   범위 밖 유한값(5)도 **그대로 싣는다**(왕복 무손실 · 범위 정책은 GUI 저장 검증·표시층 판독 소유).
  //   ⛔ clamp·기본값 대체 금지 — 사용자가 넣지 않은 요율이 웹에 사실처럼 뜬다.
  if (schemaVersion >= COMMISSION_SCHEMA_VERSION) {
    const v = settings.commission_pct
    if (typeof v === 'number' && Number.isFinite(v)) {
      capCols.commission_pct = v
    } else {
      log?.(
        `settings.commission_pct 컬럼 생략 — 유한한 숫자가 아님 (${JSON.stringify(v)}) ` +
          `(표시 축 · 매매 무관 · GUI 전략 탭에서 고치면 해소)`,
      )
    }
  }

  // ★ CN-4 R10 — 하락장 매핑(표시 축 · 동기화 원천). 판정 기준은 "DB(text[] · nullable · 제약 0)가 받는가"
  //   하나 — 원소가 전부 비어 있지 않은 문자열이면 **그대로**(`[]` 포함 · 허용 목록 밖 원소도 싣는다 =
  //   왕복 무손실 · 판정은 엔진 P1 소유). 부재는 생략(지어내지 않는다) · 그 밖은 생략 + 로그.
  //   ⛔ 원소 필터·정렬·중복 제거 금지(배열 순서 = 우선순위).
  if (schemaVersion >= DOWNTREND_MAPPING_SCHEMA_VERSION && settings.downtrend_strategy_keys !== undefined) {
    const v = settings.downtrend_strategy_keys
    if (Array.isArray(v) && v.every((k) => typeof k === 'string' && k !== '')) {
      capCols.downtrend_strategy_keys = v.map(String)
    } else {
      log?.(
        `settings.downtrend_strategy_keys 컬럼 생략 — 문자열 배열이 아님 (${JSON.stringify(v)}) ` +
          `(표시 축 · 매매 무관 · GUI 전략 탭 하락장 칸에서 다시 저장하면 해소)`,
      )
    }
  }

  return {
    id: 1,
    uptrend_strategy_key: str(settings.uptrend_strategy_key),
    sideways_strategy_key: str(settings.sideways_strategy_key),
    correction_strategy_key: str(settings.correction_strategy_key),
    ...arrayCols,
    ...capCols,
    // 옛 코어/새틀라이트 몫 (스펙 ② §4.1 4-A · EU 로 엔진은 읽지 않는다). EU ③ R3-3 — 로컬에 **키가 있을 때만**
    // 싣는다: 기존 파일은 죽은 키를 지우지 않으므로(R3-3-1) 실어야 동기화 왕복이 무손실이고(Q5 ⓑ), 신규 설치는
    // 시딩이 키를 만들지 않으므로 실으면 왕복 손실이 된다(PATCH 라 생략해도 DB 기본 0 이 남는다 · `Z-8`).
    // 키가 있는데 정수가 아니면 옛 규약대로 0(왕복 손실로 settings 묶음이 막힌다 — 손상은 고치지 않는다).
    // **0015 미적용 DB 에서는 두 키를 싣지 않는다** (CAPITAL_SCHEMA_VERSION 주석 참조).
    // settings 는 drain 순서상 positions·orders·fills 보다 **앞**이라 여기서 던지면 그 뒤가 전부 멈춘다.
    ...(schemaVersion >= CAPITAL_SCHEMA_VERSION && (Object.hasOwn(settings, 'core_pct') || Object.hasOwn(settings, 'satellite_pct'))
      ? {
          core_pct: Number.isInteger(settings.core_pct) ? settings.core_pct : 0,
          satellite_pct: Number.isInteger(settings.satellite_pct) ? settings.satellite_pct : 0,
        }
      : {}),
    updated_at: new Date().toISOString(),
  }
}

/**
 * ★ **감시자 컬럼(`stale_alerted_at`·`last_alive_check_at`)을 여기 넣지 마라** (단계 5 S2).
 *
 * 둘은 v7 감시자(`check_daemon_alive()`)가 소유하는 상태 기계다. 이 payload 에 섞이면
 * upsert 가 매 30초 `stale_alerted_at` 을 덮어써 "한 사이클 1회" 규약이 무너지고, 데몬이
 * 죽은 동안 **매 분 알림이 나간다.** 이 함수가 화이트리스트인 것이 그 방어선이고,
 * `scripts/test-supabase-mirror.mjs` 가 회귀로 잡는다. 데몬은 두 컬럼을 읽지도 않는다.
 *
 * ★ **v8 (`is_trading_day`) 는 여기 들어간다 — 감시자 컬럼이 아니다** (0008 §1).
 *   감시자가 공휴일 판정을 하려면 데몬이 실어 줘야 한다(§③-1). null 은 unknown 으로 접혀
 *   무경보 방향으로 안전하게 접힌다(§⑥). 매 하트비트마다 최신 값을 실어 보내야 하루가 넘어가는
 *   상황에서도 정합이 유지된다.
 */
export function heartbeatRow({
  daemonVersion,
  schemaVersion,
  mode,
  dryRun,
  running,
  startedAt,
  pid,
  activeStrategyKey,
  isTradingDay,
  tickAt,
  hostId,
}) {
  return {
    id: 1,
    // ★ **`last_seen_at` 은 tick 의 생존을 말한다** (2026-08-25).
    //
    //   예전에는 여기서 `new Date()` 를 찍었다. 그런데 이 함수를 부르는 드레인은 **독립
    //   `setTimeout` 루프**이고 `state.slots.heartbeat` 는 push 후에도 지워지지 않는다 —
    //   그래서 데몬의 `tick()` 이 `await` 에 매달려 손절 감시가 멎어도, 드레인은 30초마다
    //   돌며 **새 타임스탬프를 계속 올렸다.** 웹과 감시자(v7)는 그동안 "살아 있음" 으로
    //   봤고, 경보는 영원히 나가지 않았다.
    //
    //   이제 데몬이 tick 을 **정상 완료**할 때 심어 주는 시각을 쓴다. 미러가 죽으면 값
    //   자체가 안 올라가므로, 이 컬럼은 **tick 생존 ∧ 미러 생존** 이 된다 — 그것이
    //   "데몬이 제 일을 하고 있다" 의 정확한 정의다.
    //
    //   폴백(`new Date()`)은 호환용이다: 부팅 직후 아직 tickAt 이 없는 짧은 구간과,
    //   이 필드를 심지 않는 옛 호출부를 위한 것이다.
    last_seen_at: typeof tickAt === 'string' && tickAt ? tickAt : new Date().toISOString(),
    daemon_version: String(daemonVersion),
    schema_version: Number(schemaVersion) || 0,
    mode: String(mode),
    dry_run: !!dryRun,
    running: !!running,
    // §④ S2 — 국면 전환 시 매 하트비트에 함께 push. FK 는 걸지 않는다(하트비트는 로그성이라
    // 전략이 나중에 비활성화돼도 옛 하트비트가 참조 무결성으로 막히면 안 된다 — 0006 §5 참조).
    active_strategy_key: str(activeStrategyKey),
    // 0008 v8 — 공휴일 판정. 데몬의 isTradingDay(new Date()) 결과가 여기로 실린다.
    // undefined/null 은 null 로 저장 → SQL 의 `is is true` 판정에서 unknown → 무경보 방향.
    is_trading_day: typeof isTradingDay === 'boolean' ? isTradingDay : null,
    started_at: startedAt ?? null,
    pid: Number.isFinite(pid) ? pid : null,
    // 후보 BB — 스키마 가드 뒤에서만. 문자열 → 값 · null → null · 그 밖 → 생략(HOST_ID_SCHEMA_VERSION 주석).
    ...(schemaVersion >= HOST_ID_SCHEMA_VERSION && ((typeof hostId === 'string' && hostId) || hostId === null)
      ? { host_id: hostId }
      : {}),
  }
}

// ---------------------------------------------------------------------------
// 삭제 필터 — 로컬에서 사라진 행을 미러에서도 지운다
// ---------------------------------------------------------------------------

/**
 * `dry_run` 파티션 안에서 `keep`에 없는 티커를 지우는 PostgREST 필터.
 *
 * **비었을 때 필터를 통째로 비우지 않는다.** 그러면 파티션 구분 없이 전체가 지워진다 —
 * 드라이런 데몬이 실거래 미러를 날리는 경로가 바로 그것이다.
 */
export function staleTickerFilter(keep, dryRun) {
  const base = `dry_run=eq.${dryRun ? 'true' : 'false'}`
  const list = (keep ?? []).filter(Boolean).map((t) => encodeURIComponent(`"${String(t)}"`))
  return list.length === 0 ? base : `${base}&ticker=not.in.(${list.join(',')})`
}

/**
 * 후보 `BT` — **실거래 파티션 전용** positions 삭제 필터. 이 데몬 세션이 로컬에 가졌다가 이제
 * 없는 티커만 지정해 지운다(`ticker=in.(…)`).
 *
 * ★ `staleTickerFilter` 의 `not.in` 은 *"내가 모르는 것 전부"* 라서, 로컬 0건 PC 의 부팅 drain 이
 *   다른 PC 의 실보유 손절선 원천을 지웠다(2026-10-01 · 028050). 원격 전용 행의 삭제는 KIS 잔고로
 *   중재하는 `sync-state` 만 한다.
 *
 * ⛔ 어떤 입력에서도 `ticker=` 조건 없는 필터를 내지 않는다 — 빈 입력은 `null`(호출부가 DELETE 를
 *    보내지 않는다). ⛔ `not.in` 금지. ⛔ 파티션 인자 없음(드라이런은 `staleTickerFilter` 유지).
 */
export function ownedTickerDeleteFilter(tickers) {
  const list = (tickers ?? []).filter(Boolean).map((t) => encodeURIComponent(`"${String(t)}"`))
  return list.length === 0 ? null : `dry_run=eq.false&ticker=in.(${list.join(',')})`
}

// ---------------------------------------------------------------------------
// candles — 일/주/월봉 (후보 T-1d 세션 1 · 0010)
//
// **`dry_run` 컬럼이 없다.** 캔들은 시장 사실이라 파티션 축을 두지 않는다(스펙 §1.3).
// 넣으면 같은 봉이 두 벌로 갈리고, 드라이런으로 한 번 돌린 날의 차트가 실거래 차트와
// 다른 데이터를 보게 된다.
// ---------------------------------------------------------------------------

/** 스키마에 `candles` 가 들어온 버전. 이 값 미만이면 push 를 시도하지 않는다. */
export const CANDLES_MIN_SCHEMA_VERSION = 10

const PERIODS = new Set(['D', 'W', 'M'])

/**
 * 캔들 배열 → Supabase row 배열. **순수 함수.**
 *
 * 버리는 것:
 *   · `date` 가 8자리 숫자가 아닌 행 — DB CHECK 가 어차피 거부한다. 한 행 때문에
 *     그 종목의 upsert 배치가 통째로 400 나는 것을 여기서 막는다.
 *   · `close` 가 없는 행 — 종가 없는 봉은 그릴 수 없다. 0으로 메우면 차트에
 *     바닥까지 떨어지는 가짜 봉이 생긴다(운영규칙 1 — 없는 값을 지어내지 않는다).
 *   · 같은 date 의 중복 — 마지막 값이 남는다. PostgREST 는 한 배치 안에 같은 PK 가
 *     두 번 오면 "ON CONFLICT DO UPDATE command cannot affect row a second time" 로
 *     던진다. 수집기가 여러 창을 이어 붙이므로 경계에서 실제로 겹친다.
 *
 * 거래량(`volume`)은 null 을 허용한다 — 없어도 가격 차트는 성립하고, 0으로 메우면
 * "거래가 없던 날" 과 "값을 못 받은 날" 이 화면에서 구분되지 않는다.
 */
export function candleRows(ticker, period, candles) {
  const t = str(ticker)
  const p = str(period)
  if (!t || !p || !PERIODS.has(p)) return []

  const byDate = new Map()
  for (const c of candles ?? []) {
    const date = str(c?.date)
    if (!date || !/^\d{8}$/.test(date)) continue
    const close = num(c.close)
    if (close === null) continue
    byDate.set(date, {
      ticker: t,
      period: p,
      date,
      open: num(c.open),
      high: num(c.high),
      low: num(c.low),
      close,
      volume: num(c.volume),
    })
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

// ---------------------------------------------------------------------------
// market_pulse — Market Pulse 3지수(KOSPI·KOSDAQ·QQQ) 종가 20일 + 카드 메타
// (후보 X · docs/WORK-2026-08-24-t-x-market-pulse.md §3.3)
//
// **`dry_run` 축이 없다.** 지수·ETF 는 시장 사실이라 캔들과 같은 규약이다(스펙 §4-6).
// 드라이런 축이 붙으면 같은 봉이 두 벌로 갈리고 화면이 어긋난다.
//
// 두 테이블로 나누는 이유(§3.3): market_pulse 는 스파크라인 원본(3소스 × 20일 = 60행/일),
// market_pulse_meta 는 카드 헤더용(항상 3행). 축이 달라 한 테이블에 접으면 매 upsert 마다
// meta 값이 20 번 복사된다.
// ---------------------------------------------------------------------------

/** 스키마에 `market_pulse`·`market_pulse_meta` 가 들어온 버전. */
export const MARKET_PULSE_MIN_SCHEMA_VERSION = 13

const MARKET_PULSE_SOURCES = new Set(['KOSPI', 'KOSDAQ', 'QQQ'])

/**
 * 한 소스의 종가 배열 → market_pulse row 배열. **순수 함수.**
 *
 * `closes` shape: `[[YYYYMMDD, close], ...]` (스펙 §3.2)
 *
 * 버리는 것:
 *   · `date` 가 8자리 숫자가 아닌 행 — DB CHECK 가 거부한다
 *   · `close` 가 없는 행 — 스파크라인 좌표가 없다(운영규칙 1 — 지어내지 않는다)
 *   · 같은 date 의 중복 — PostgREST 는 한 배치의 PK 중복에 던진다. 마지막 값이 남는다
 */
export function marketPulseRows(source, closes) {
  const s = str(source)
  if (!s || !MARKET_PULSE_SOURCES.has(s)) return []

  const byDate = new Map()
  for (const row of closes ?? []) {
    // `[date, close]` 튜플. 방어적으로 배열 여부·길이 검사.
    if (!Array.isArray(row) || row.length < 2) continue
    const date = str(row[0])
    if (!date || !/^\d{8}$/.test(date)) continue
    const close = num(row[1])
    if (close === null) continue
    byDate.set(date, { source: s, date, close })
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

/**
 * 소스 메타 객체 → market_pulse_meta row 하나. **순수 함수.**
 *
 * 스펙 §3.2 shape:
 *   { name, market, currency, prevClose, lastClose, lastCloseAt, changePct }
 *
 * `lastCloseAt` 형식(YYYY-MM-DD) 은 DB CHECK 가 거부하므로 여기서 미리 거른다 — 통째로 400이
 * 나는 것을 앞에서 막는다.
 */
export function marketPulseMetaRow(source, meta) {
  const s = str(source)
  if (!s || !MARKET_PULSE_SOURCES.has(s)) return null
  if (!meta || typeof meta !== 'object') return null
  const lastCloseAt = str(meta.lastCloseAt)
  if (!lastCloseAt || !/^\d{4}-\d{2}-\d{2}$/.test(lastCloseAt)) return null
  const name = str(meta.name)
  const market = str(meta.market)
  const currency = str(meta.currency)
  if (!name || !market || !currency) return null
  return {
    source: s,
    name,
    market,
    currency,
    prev_close: num(meta.prevClose),
    last_close: num(meta.lastClose),
    last_close_at: lastCloseAt,
    change_pct: num(meta.changePct),
    updated_at: new Date().toISOString(),
  }
}

/**
 * `state/market-pulse.json` 전체 → { pulseRows, metaRows }
 * 실패해 sources 에 없는 키는 미러에도 나가지 않는다(§3.5 — 해당 소스 통째로 생략).
 */
export function marketPulseFromFile(file) {
  const sources = file?.sources
  if (!sources || typeof sources !== 'object') return { pulseRows: [], metaRows: [] }
  const pulseRows = []
  const metaRows = []
  for (const key of Object.keys(sources)) {
    const src = sources[key]
    if (!src || typeof src !== 'object') continue
    pulseRows.push(...marketPulseRows(key, src.closes))
    const meta = marketPulseMetaRow(key, src)
    if (meta) metaRows.push(meta)
  }
  return { pulseRows, metaRows }
}

// ---------------------------------------------------------------------------
// Market Pulse 일중 곡선 (후보 X 확장 · 0014)
//
// EOD 매핑(위)과 나란히 두되 소스 집합이 다르다 — QQQ 는 우리 장중에 미국장이 닫혀 있어
// 일중 곡선이 없다. 여기서 걸러두면 잘못된 소스가 DB CHECK 에 400 으로 튕기는 대신 조용히
// 빠진다(§3.5 부분 실패 규약).
// ---------------------------------------------------------------------------

/** 스키마에 `market_pulse_intraday`·`_meta` 가 들어온 버전. */
export const MARKET_PULSE_INTRADAY_MIN_SCHEMA_VERSION = 14

const MARKET_PULSE_INTRADAY_SOURCES = new Set(['KOSPI', 'KOSDAQ'])

/**
 * 한 소스의 일중 봉 배열 → market_pulse_intraday row 배열. **순수 함수.**
 *
 * `points` shape: `[[HHMM, close], ...]` (오래된 것부터)
 * `date` 는 그 봉들의 영업일 YYYYMMDD.
 */
export function marketPulseIntradayRows(source, date, points) {
  const s = str(source)
  if (!s || !MARKET_PULSE_INTRADAY_SOURCES.has(s)) return []
  const d = str(date)
  if (!d || !/^\d{8}$/.test(d)) return []

  const byHhmm = new Map()
  for (const row of points ?? []) {
    if (!Array.isArray(row) || row.length < 2) continue
    const hhmm = str(row[0])
    if (!hhmm || !/^\d{4}$/.test(hhmm)) continue
    const close = num(row[1])
    if (close === null) continue
    byHhmm.set(hhmm, { source: s, date: d, hhmm, close })
  }
  return [...byHhmm.values()].sort((a, b) => (a.hhmm < b.hhmm ? -1 : a.hhmm > b.hhmm ? 1 : 0))
}

/**
 * 소스 메타 → market_pulse_intraday_meta row 하나. **순수 함수.**
 *
 * shape: `{ date, lastValue, changePct, asOf }` — `asOf` 는 마지막 봉의 HHMM.
 */
export function marketPulseIntradayMetaRow(source, meta) {
  const s = str(source)
  if (!s || !MARKET_PULSE_INTRADAY_SOURCES.has(s)) return null
  if (!meta || typeof meta !== 'object') return null
  const date = str(meta.date)
  if (!date || !/^\d{8}$/.test(date)) return null
  const asOf = str(meta.asOf)
  if (!asOf || !/^\d{4}$/.test(asOf)) return null
  return {
    source: s,
    date,
    last_value: num(meta.lastValue),
    change_pct: num(meta.changePct),
    as_of: asOf,
    updated_at: new Date().toISOString(),
  }
}

/** `state/market-pulse-intraday.json` 전체 → { pulseRows, metaRows } */
export function marketPulseIntradayFromFile(file) {
  const sources = file?.sources
  if (!sources || typeof sources !== 'object') return { pulseRows: [], metaRows: [] }
  const pulseRows = []
  const metaRows = []
  for (const key of Object.keys(sources)) {
    const src = sources[key]
    if (!src || typeof src !== 'object') continue
    pulseRows.push(...marketPulseIntradayRows(key, src.date, src.points))
    const meta = marketPulseIntradayMetaRow(key, src)
    if (meta) metaRows.push(meta)
  }
  return { pulseRows, metaRows }
}
