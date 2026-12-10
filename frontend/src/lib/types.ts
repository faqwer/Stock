/**
 * Supabase 테이블 row 타입 — 단계 1 스키마(`supabase/migrations/0001_init.sql`)를 그대로 반영한다.
 *
 * **웹은 읽기만 한다.** 어떤 타입에도 쓰기용 partial을 두지 않는다(§0 불변식 1).
 * 컬럼이 nullable이면 여기서도 nullable이다 — 데몬이 "모르는 값을 지어내지 않기" 때문에
 * (예: `positions.market`) 화면이 null을 반드시 다뤄야 한다.
 */

export type TradingMode = 'paper' | 'live'
export type RegimeKind = 'UPTREND' | 'SIDEWAYS' | 'CORRECTION' | 'DOWNTREND'
export type LogLevel = 'error' | 'warn' | 'info'
export type OrderSide = 'buy' | 'sell'

export interface DaemonHeartbeat {
  id: number
  last_seen_at: string
  daemon_version: string
  schema_version: number
  /** 스키마상 text다 — 알 수 없는 값이 오면 화면은 `live`가 아닌 쪽으로 접지 말고 그대로 보인다. */
  mode: TradingMode | string
  dry_run: boolean
  running: boolean
  active_strategy_key: string | null
  started_at: string | null
  pid: number | null
}

export interface DaemonLog {
  id: number
  at: string
  level: LogLevel | string
  scope: string | null
  message: string
  detail: unknown
}

export interface TrailingStop {
  activateAtPct?: number
  trailPct?: number
  active?: boolean
  peakPrice?: number
}

export interface Position {
  ticker: string
  dry_run: boolean
  name: string | null
  market: string | null
  qty: number
  avg_price: number
  last_price: number | null
  entry_date: string | null
  holding_days: number | null
  /** 자금 몫(0015 · v15 미만 원격엔 키 없음). `'core'` 는 옛 월간 보유 행의 판독용으로만 남는다(EU · 손절 예외 없음 — DB 컬럼 유지). */
  capital_bucket?: 'core' | 'satellite' | null
  /** null = 손절 감시 없음. **화면이 크게 알려야 한다**(0001_init.sql:56) — 예외 없음(`isStopLossMissing` · EU ③). */
  stop_loss: number | null
  take_profit_1: number | null
  take_profit_2: number | null
  trailing_stop: TrailingStop | null
  /** 미체결 주문 부착 = 손절·익절 판정 스킵 상태. */
  pending: boolean
  strategy_key: string | null
  rationale: string | null
  updated_at: string
}

export interface WatchlistItem {
  ticker: string
  dry_run: boolean
  name: string | null
  market: string | null
  added_at: string
  source: string | null
  rationale: string | null
  strategy_tag: string | null
  /**
   * 전략 키(v20 · `WATCHLIST_STRATEGY_KEY_SCHEMA_VERSION`). **`strategy_tag` 와 다른 값이다** —
   * 이쪽은 국면+지표 조각이 아니라 전략을 고르는 키다. v20 미적용 DB·미러 스키마 가드
   * 미만이면 컬럼 자체가 없으므로 `undefined` 가 온다 — `strategy_tag` 처럼 `!= null` 로 가른다.
   */
  strategy_key?: string | null
  entry_min_price: number | null
  entry_max_price: number | null
  /**
   * 진입 트리거가(v11 · 계획의 `entry.triggerPrice`). 상세 차트의 기준선이다.
   * **`entry_min_price` 와 다른 값이다** — minPrice 는 갭하락 진입을 막는 하한선이고
   * triggerPrice 는 "여기서 산다" 고 정한 기준가다.
   * v11 미적용 DB 에서는 키 자체가 없으므로 `!= null` 로 가른다.
   */
  trigger_price?: number | null
  stop_loss: number | null
  take_profit_1: number | null
  take_profit_2: number | null
  risk_reward: number | null
  budget_krw: number | null
  /**
   * 포착 당시 가격(v9). 데몬이 그 종목을 **처음 조회한 시점**에 확정하고 이후 덮어쓰지 않는다.
   * null = 아직 한 번도 조회 전(장전 계획만 올라온 상태).
   */
  captured_price: number | null
  /** 최근 조회가(v9 · 60초 폴링). */
  last_price: number | null
  /** `last_price` 를 본 시각. 오래됐으면 화면이 그 사실을 함께 표기한다. */
  last_price_at: string | null
  /** 게이트 판정(§7.3)은 단계 4에서 채운다 — 지금은 대부분 null이다. */
  gate_status: string | null
  gate_reason: string | null
  gate_checked_at: string | null
}

export interface Order {
  id: number
  client_key: string
  ticker: string
  side: OrderSide | string
  qty: number
  /** 시장가면 null. */
  price: number | null
  market_order: boolean
  ord_no: string | null
  org_no: string | null
  reason: string | null
  strategy_tag: string | null
  dry_run: boolean
  placed_at: string
}

export interface Fill {
  id: number
  client_key: string
  ord_no: string | null
  ticker: string
  side: OrderSide | string
  qty: number
  price: number | null
  avg_buy_price: number | null
  remaining_qty: number | null
  /** null = 체결가 불명이라 집계 제외. 0과 구분해야 한다. */
  pnl: number | null
  dry_run: boolean
  filled_at: string
}

/**
 * Fill + 조인된 Orders 필드. Supabase `fills` left join `orders` on `ord_no`.
 * `orders`측 컬럼이 없으면 null — 어제 낸 주문이 오늘 체결되면 조인 실패할 수 있다.
 */
export interface FillWithOrder extends Fill {
  reason: string | null
  strategy_tag: string | null
  /** 조인 결과(후보 CY · v34). 0034 이전 주문·v34 미만 DB 는 null — 지어내지 않는다. */
  strategy_key: string | null
  name: string | null
}

export interface DailyRisk {
  trade_date: string
  dry_run: boolean
  base_equity_krw: number | null
  cash_krw: number | null
  cash_source: string | null
  realized_pnl: number | null
  max_daily_loss_pct: number | null
  loss_limit_hit: boolean | null
  entries_count: number | null
  updated_at: string
}

export interface Regime {
  /** 국면은 시장 사실이라 `dry_run` 축이 없다. */
  trade_date: string
  regime: RegimeKind | string
  confidence: number | null
  params: unknown
  evidence: unknown
  updated_at: string
}

/**
 * candles 테이블 row — 마이그레이션 v10(0010_candles.sql).
 *
 * **`dry_run` 컬럼이 없다.** 캔들은 시장 사실이라 파티션 축이 없다(스펙 §1.2 · §2 불변식 6).
 * `date` 는 KIS 원문 'YYYYMMDD' 문자열이다.
 */
export interface Candle {
  ticker: string
  period: 'D' | 'W' | 'M'
  date: string   // 'YYYYMMDD'
  open: number
  high: number
  low: number
  close: number
  volume: number
}

/**
 * strategies 테이블 row — 마이그레이션 v6(0006_strategies_and_settings.sql).
 *
 * **로컬 `state/strategies.json` 이 SSOT 이고 이 테이블은 미러다**(SystemDesign §11-1 C안).
 * 데몬이 **부팅할 때** push 하므로, 여기 값은 *지금 데몬이 매매에 쓰는 값*이다 —
 * GUI 에서 방금 고쳐 저장한 값이 아니다(재기동 전까지 둘이 다르다).
 *
 * **`dry_run` 축이 없다.** 전략은 실행 파티션과 무관한 설정이다.
 */
export interface Strategy {
  strategy_key: string
  display_name: string
  max_positions: number
  position_size_pct: number
  /** 음수다(-4.0 = 매수가 대비 4% 하락). CHECK 제약이 강제한다. */
  stop_loss_pct: number
  take_profit_1_pct: number
  /** null 허용 — 2차 익절이 없는 전략이 있다. 0과 구분해야 한다. */
  take_profit_2_pct: number | null
  trailing_stop_pct: number
  /** 음수다(-5.0). */
  max_daily_loss_pct: number
  allow_new_entry: boolean
  /** CHECK 제약상 'DOWNTREND' 는 절대 들어오지 않는다(v6 §E-3). */
  allowed_regimes: string[]
  active: boolean
  updated_at: string
}

/**
 * settings 테이블 row — 단일 행(`id = 1`).
 *
 * **DOWNTREND 상한·노출 컬럼은 없다**(상수 · v6 C-3) — 하락장 매핑은 `downtrend_strategy_keys` 하나뿐이다(`CN-4`). 신규 진입이
 * 코드 게이트에서 막힌다 — 화면도 그 국면을 "전략 없음"이 아니라 "신규 진입 금지"로 쓴다.
 */
export interface Settings {
  id: number
  /**
   * 국면별 전략 **배열** — 순서가 곧 우선순위다(④ §5.2 · 미러가 `Z-1` 에서 push 를 시작했다).
   *
   * ⛔ **옛 단수 컬럼(`<regime>_strategy_key`)을 여기에 되살리지 마라.** 그 값의 소유자는
   * 규칙 12 와 미러 가드 둘뿐이고 **둘 다 출하 기본값을 쓴다** — 사용자가 GUI 에서 고른 값이
   * 아니다. 그것을 읽으면 화면이 **사용자가 고르지 않은 전략의 손절·비중을 사실처럼 편다**
   * (`Z-1` 이 없앤 거짓말). DB 에는 `not null` FK 자리표시자로 남아 있을 뿐이다.
   */
  uptrend_strategy_keys: string[]
  sideways_strategy_keys: string[]
  correction_strategy_keys: string[]
  /**
   * 국면 **동시보유 상한** (`Z-8` · 0017 컬럼 · 미러가 v17+ 에서 push 한다).
   *
   * 전략 정원(`Strategy.max_positions`)과 **다른 축이다** — 이쪽은 국면 단위로 단기 매매 보유 수를
   * 세고(전 보유 · EU ②), 전략 정원은 그 전략의 단기 매매 보유 수를 센다 — 데몬은 둘 다로 진입을 막는다(CL). 미러가 손상값을 **컬럼 단위로
   * 생략**하므로 도착하지 않을 수 있다 → `null`.
   */
  uptrend_max_positions: number | null
  sideways_max_positions: number | null
  correction_max_positions: number | null
  /**
   * 하락장 매핑 (`CN-4` · 0032/v32 · 허용 목록 원소만 · 순서 = 우선순위 · `[]` = 꺼짐(정상)).
   * **선택·nullable** — 컬럼이 없거나(v32 미만) `null`(데몬이 아직 안 올림)이면 **모름**이다(꺼짐 아님).
   */
  downtrend_strategy_keys?: string[] | null
  updated_at: string
}

/**
 * signals 테이블 row — 마이그레이션 v12(0012_signals.sql · 후보 T-3).
 *
 * **`watchlist` 와 다르다.** 저쪽은 "지금 감시 중" 이라 계획에서 빠지면 행이 지워진다.
 * 여기는 지워지지 않는 포착 이력이고, 20거래일 뒤 채점 결과가 붙는다.
 *
 * **채점 컬럼은 전부 nullable 이다** — 추적 중이면 아직 없고, 기준선이 없으면
 * `hit_stop`·`hit_target` 은 판정 자체를 하지 않는다(false 는 "닿지 않았다" 는 주장이다).
 */
export interface Signal {
  ticker: string
  /** 계획의 `asOfDate`. 같은 종목이 며칠 뒤 다시 포착되면 별개 신호다. */
  capture_date: string
  dry_run: boolean
  name: string | null
  market: string | null
  source: string | null
  strategy_tag: string | null
  /** 포착 전략 키(후보 CY · v34). 0034 이전 행·v34 미만 DB 는 null/undefined — `!= null` 로 가른다. */
  strategy_key?: string | null
  rationale: string | null
  regime: string | null
  /** 포착 당시 가격. 불변이고 항상 있다(스키마가 not null + 양수를 강제한다). */
  captured_price: number
  trigger_price: number | null
  stop_loss: number | null
  take_profit_1: number | null
  captured_at: string
  tracking_status: 'tracking' | 'done' | 'failed' | string
  /** 채점에 실제로 쓴 봉 수(최대 20). 20 미만이면 그만큼밖에 없었다는 뜻이다. */
  bars_observed: number | null
  horizon_close: number | null
  max_high: number | null
  min_low: number | null
  hit_stop: boolean | null
  hit_target: boolean | null
  /** null = 판정 불가(주문 조회 실패). false 로 접으면 산 종목이 집계에 섞인다. */
  entered: boolean | null
  outcome_at: string | null
}

/**
 * 섹터 지도 (후보 DI · `sector_map.doc` · `0035`) — `state/sector-map.json` 문서 그대로(`schema: 1`).
 * GUI 사본 `gui/renderer/src/types/daemon.d.ts::SectorMapFile` 과 같은 모양. 표시 전용.
 */
export interface SectorMapStock {
  ticker: string
  name: string
  /** KOSPI200 섹터 코드(`1`~`9`·`A`·`B`·그 밖은 미분류). */
  k200: string
  /** KRX 지수업종 코드. null = 미분류. */
  krx: string | null
  marketCapKRW: number
  close: number | null
  /** 검증을 통과했을 때만 숫자. 아니면 null(회색). */
  changePct: number | null
  closeReason: string | null
}

export interface SectorMapBandRow {
  code: string
  name: string
  changePct: number | null
  tradeValueMillionKRW: number | null
}

export interface SectorMapFile {
  schema: 1
  /** 시점. 부재 = 'CLOSE'(화면은 `phaseOf` 로만 읽는다). */
  phase?: 'EARLY' | 'JUST_CLOSED' | 'CLOSE'
  /** 장중 2장만 — 첫 시세 호출 직전 시각(ISO). */
  priceAt?: string
  asOfDate: string
  generatedAt: string
  /** 후보 DK — `provider: 'KRX'` = KRX 전 거래일 지도(부재 = KIS 시절 옛 문서). */
  source: { provider?: string; masterMTime: string | null; bandAt: string | null }
  k200Sectors: Array<{ code: string; name: string }>
  krxSectors: Array<{ code: string; name: string }>
  stocks: SectorMapStock[]
  band: SectorMapBandRow[] | null
  warnings: Array<{ code: string; count: number; message: string }>
}
