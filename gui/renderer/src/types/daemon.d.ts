import type { DaemonStatus, IpcError } from '../hooks/useDaemon'
import type { PremarketResponse, PremarketStatus } from '../hooks/usePremarket'
import type { PostmarketResponse, PostmarketStatus } from '../hooks/usePostmarket'
import type { RolloverResponse, RolloverStatus } from '../hooks/useRollover'
import type { SyncAdoptResponse, SyncStatus } from '../hooks/useSync'
import type { EnvState, ModeSwitchFail, ModeSwitchOk, ModeSwitchPreview, SaveResult } from '../hooks/useSettings'
import type { CommissionVerdict, Mapping, StrategiesState, Strategy } from '../hooks/useStrategies'

import type { BacktestWindowApi } from './backtest'
import type { Candle } from '../shared/types/candles'
import type { Snapshot } from '../shared/types/snapshot'

/**
 * `gui/main/preload.ts`가 `contextBridge.exposeInMainWorld(...)`로 노출하는
 * 전역 표면(`window.daemon`·`window.snapshot`·`window.premarket`·`window.env`·
 * `window.settings`)의 렌더러측 타입. 채널명·시그니처의 단일 출처는 preload.ts이고, 이 파일은
 * 그 계약을 렌더러 쪽에서 타입으로만 반영한다(값은 없다 — 런타임 코드 생성 없음).
 *
 * preload.ts 쪽 인터페이스(`DaemonApi`·`SnapshotApi`·`PremarketApi`·`EnvApi`·
 * `SettingsApi`)는 `Promise<unknown>`으로 느슨하게 선언돼 있다 — main과 렌더러가 같은 tsc
 * 그래프에 있지 않기 때문이다(gui/tsconfig.json은 main만, gui/renderer/tsconfig.json은
 * renderer만 컴파일한다). 여기서 실제 응답 스키마로 좁혀 렌더러 쪽 타입 안전성을 확보한다 —
 * 필드가 어긋나면 이 파일을 고치기 전까지 컴파일이 깨진다.
 */
export {}

declare global {
  interface Window {
    daemon: {
      status(): Promise<DaemonStatus | IpcError>
      start(dryRun: boolean): Promise<{ pid: number | undefined; dryRun: boolean } | IpcError>
      stop(): Promise<{ stopped: true } | IpcError>
    }
    /** 데이터 루트의 `state/snapshot.json`을 매 호출 다시 읽는다. null=파일 부재. */
    snapshot: {
      read(): Promise<Snapshot | null | IpcError>
    }
    /** 장전 브리핑(국면→선발→계획→검증). 인자 없음 — 날짜·모드를 렌더러가 지정할 수 없다. */
    premarket: {
      run(): Promise<PremarketResponse | IpcError>
      status(): Promise<PremarketStatus | IpcError>
    }
    /**
     * 익일 라인 재배치(§6.4). **`dryRun`은 필수다** — 기본값이 없다. 추측하면 드라이런
     * 테스트가 실보유 포지션의 손절선을 재배치한다. `preview`는 계산만 하고 저장하지 않는다.
     */
    rollover: {
      run(opts: {
        dryRun: boolean
        preview: boolean
        force?: boolean
      }): Promise<RolloverResponse | IpcError>
      status(): Promise<RolloverStatus | IpcError>
    }
    /**
     * 장후 정산 패스(후보 Y-5 · `settle-day` → `rollover-lines` → `kis-master`).
     * **`run()` 은 인자가 없다** — 드라이런 여부는 main 이 오늘 하트비트에서 정한다.
     * 정상 경로는 GUI 타이머(15:50~22:00 창)이고 이 표면은 복구용 수동 경로다.
     */
    postmarket: {
      run(): Promise<PostmarketResponse | IpcError>
      status(): Promise<PostmarketStatus | IpcError>
    }
    /**
     * 상태 동기화 배지·수동 채택(후보 AU R4-3·R4-5). `adopt()` 는 충돌 배지의 두 버튼
     * 전용이고 사람이 고른 방향만 받는다(R2-9) — `'remote'|'local'` 외의 값은 main 이 거부한다.
     */
    sync: {
      status(): Promise<SyncStatus | IpcError>
      adopt(direction: 'remote' | 'local'): Promise<SyncAdoptResponse | IpcError>
      /** `--sync` 단독 수동 실행(BT-2). 인자 없음. */
      now(): Promise<SyncAdoptResponse | IpcError>
    }
    /**
     * 로컬 설정(§7.1). **시크릿 값은 이 표면으로 내려오지 않는다** — `set: true/false`뿐이다.
     * `setMode(mode)` — 현재 모드와 다르면 양방향 전환(후보 GO-2 · 전제 P1~P7 은 main 이 다시 판정) · 같은 paper 면 주소 정합 정리.
     * `previewModeSwitch` — 쓰기 0. `{ remote: true }` 만 원격 GET 1건(P6) · ⛔ 폴링에 켜지 마라.
     */
    env: {
      read(): Promise<EnvState | IpcError>
      save(updates: Record<string, string | null>): Promise<SaveResult | IpcError>
      setMode(mode: 'paper' | 'live'): Promise<{ ok: true; mode: 'paper'; switched: false } | ModeSwitchOk | ModeSwitchFail | IpcError>
      previewModeSwitch(opts?: { remote?: boolean }): Promise<ModeSwitchPreview | IpcError>
    }
    settings: {
      openDataFolder(): Promise<{ ok: true } | IpcError>
      /** `path: null` = 사용자가 취소함(실패가 아니다). */
      chooseDataFolder(): Promise<{ ok: true; path: string | null } | IpcError>
      /**
       * PC 로그인 시 GUI 자동 실행 상태 읽기(후보 AS-1). 원천은 Windows Run 키 하나 — 이
       * 표면은 읽기 전용이고 폴링하지 않는다(설정 화면 마운트 시 1회 · R8-2).
       */
      loginItem(): Promise<LoginItemReadResult | IpcError>
      /**
       * 켜기/끄기. 성공하면 되읽은 실제 상태를 돌려준다(main의 `applyLoginItem`이 쓰기 직후
       * 되읽어 확인한다 — Electron의 `setLoginItemSettings`는 반환값·예외가 없다).
       */
      setLoginItem(openAtLogin: boolean): Promise<{ ok: true; state: LoginItemState } | IpcError>
      /** 거래일 절전 방지 상태(후보 AY · main `keepAwake.ts`). 사용 시간 판독은 main 이 10분 캐시한다. */
      keepAwake(): Promise<KeepAwakeStatus | IpcError>
      setKeepAwake(enabled: boolean): Promise<{ ok: true } | IpcError>
    }
    /**
     * 모바일 온보딩 QR(§4.1). **인자 없음** — main이 `.env`에서 조립한 문자열만 내려온다.
     * `ok: false`는 선행 설정 부족이거나 anon 칸에 service_role 키가 들어 있는 경우다.
     */
    qr: {
      payload(): Promise<QrPayloadResult | IpcError>
    }
    /**
     * 전략·활성 매핑 편집(§④ S3). 값은 시크릿이 아니므로 그대로 오간다.
     * 데몬·장전 브리핑 가동 중에는 두 write 가 409 로 잠긴다 — 화면이 배지로 사유를 보인다.
     * `save()` 는 기존 전략의 편집만 허용(신규 추가는 지원 안 함) · `saveMapping()` 은
     * 세 매핑 키가 모두 `strategies` 에 존재해야 통과한다.
     */
    strategies: {
      read(): Promise<StrategiesState | IpcError>
      save(strategy: Strategy): Promise<{ ok: true; saved: string } | IpcError>
      saveMapping(mapping: Mapping): Promise<{ ok: true; saved: string } | IpcError>
      /** 수수료율 저장(후보 CK · 표시 전용) — 잠금 없음 · 검증 실패 400(문구는 main `validateCommission`). */
      saveCommission(raw: string): Promise<{ ok: true; saved: string } | IpcError>
      /** 검증만 — 쓰기 없음. */
      validateCommission(raw: string): Promise<CommissionVerdict | IpcError>
    }
    /**
     * 캔들 조회(T-1d 세션 3). **읽기 전용** — 파일 없으면 null(차트만 빔).
     * preload.ts 의 CandlesApi 와 같은 계약이다. `any` 캐스팅 없이 접근하기 위해 여기 선언한다.
     */
    candles: {
      read(ticker: string, period: 'D' | 'W' | 'M', limit: number): Promise<Candle[] | null>
    }
    /**
     * Market Pulse 조회 (후보 X). **읽기 전용 · 인자 없음.**
     * `state/market-pulse.json` 을 통째로 반환한다. 파일 없으면 null — 카드만 빈다.
     * 실패한 소스는 `sources` 에서 통째로 빠져 있다(스펙 §3.5).
     */
    marketPulse: {
      read(): Promise<MarketPulseFile | null>
    }
    /** 섹터 히트맵 조회 (후보 DH). **읽기 전용 · 인자 없음.** 파일 없음·schema 불일치면 null. */
    sectorMap: {
      read(): Promise<SectorMapFile | null>
    }
    /** 인증키 만료 상태 (후보 DL). **읽기 전용 · 인자 없음.** 오늘 날짜·문구까지 main 이 만든다. */
    keyExpiry: {
      read(): Promise<KeyExpiryState>
    }
    /**
     * 운용 원칙 조회 (GUI↔웹 동등화 §3). **읽기 전용 · 인자 없음.**
     * 로컬 파일이 아니라 Supabase 를 읽는다 — "지금 매매에 쓰이는 값" 이라야 웹 카드와
     * 같은 화면이 된다. 로컬 파일(다음 기동부터 적용될 값)은 `strategies` 가 소유한다.
     */
    operatingRules: {
      read(): Promise<OperatingRulesResult>
    }
    /**
     * 일일 리스크 조회 (§4.1). `dryRun` 은 지금 도는 데몬의 모드 — `dry_run` 이 PK 의
     * 일부라 빠뜨리면 드라이런 행과 실거래 행이 섞인다.
     */
    dailyRisk: {
      read(dryRun: boolean): Promise<DailyRiskResult>
    }
    /** 신호 레이더 조회 (§4.2). 최근 100건. `dryRun` 규약은 dailyRisk 와 같다. */
    signals: {
      read(dryRun: boolean): Promise<SignalsResult>
    }
    /** 체결 이력 조회 (§4.3) — fills + orders 조인. `dryRun` 규약은 dailyRisk 와 같다. */
    fills: {
      read(dryRun: boolean): Promise<FillsResult>
    }
    /** 손익 달력 조회 (후보 CI). **실거래 파티션 고정**이라 `dryRun` 인자가 없다. */
    pnlCalendar: {
      read(year: number): Promise<PnlCalendarResult>
    }
    /**
     * 통합 보드 조회 (§5) — 보유·포착·오늘 주문.
     *
     * **스냅샷(장후 기준)이 아니라 미러를 읽는다.** 포착 종목의 현재가는 로컬 파일에
     * 아예 없다 — 데몬이 markWatchPrice() 로 미러에만 밀어 올린다.
     */
    positionsBoard: {
      read(dryRun: boolean): Promise<RowsResult<PositionRow>>
    }
    watchlistBoard: {
      read(dryRun: boolean): Promise<RowsResult<WatchlistRow>>
    }
    ordersBoard: {
      read(dryRun: boolean): Promise<RowsResult<OrderRow>>
    }
    /** 백테스트 탭(후보 DU · GUI 전용). 계약 원천: gui/main/backtest.ts · 렌더러 사본: ./backtest.ts */
    backtest: BacktestWindowApi
  }
}

/** 인증키 만료 항목 (후보 DL · main `keyExpiry.ts::KeyExpiryItem` 과 같은 모양). `none` 은 오지 않는다. */
export interface KeyExpiryItem {
  key: 'KIS_APP_KEY' | 'KRX_API_KEY'
  label: string
  expiry: string | null
  /** `missing` = 키 자체가 비었다(후보 DO · KRX 만 · 🚨). */
  level: 'soon' | 'urgent' | 'expired' | 'invalid' | 'missing'
  daysLeft: number | null
  /** 배너 1줄 — main 이 만든다(키 값 0). */
  message: string
}

export interface KeyExpiryState {
  today: string
  readError: boolean
  items: KeyExpiryItem[]
}

/** 보드 IPC 공통 반환 — gui/main/board.ts 와 정합. */
export interface RowsResult<T> {
  rows: T[] | null
  error: string | null
}

export interface TrailingStopRow {
  activateAtPct?: number
  trailPct?: number
  active?: boolean
  peakPrice?: number
}
// ↑ **jsonb 안은 camelCase 다.** 컬럼명은 snake_case 지만 값은 엔진이 쓴 객체가
//   그대로 들어간다(engine/risk.mjs). 웹 `lib/types.ts` 의 TrailingStop 과 같은 형태여야 한다.

/** Supabase `positions` 행. */
export interface PositionRow {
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
  /** null = 손절 감시 없음. **화면이 크게 알려야 한다** — 예외 없음(`isStopLossMissing` · EU ③). */
  stop_loss: number | null
  take_profit_1: number | null
  take_profit_2: number | null
  trailing_stop: TrailingStopRow | null
  /** 미체결 주문 부착 = 손절·익절 판정 스킵 상태. */
  pending: boolean
  strategy_key: string | null
  rationale: string | null
  updated_at: string
}

/** Supabase `watchlist` 행. */
export interface WatchlistRow {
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
  /** 진입 트리거가(v11). `entry_min_price` 와 다른 값이다 — v11 미적용 DB 는 키가 없다. */
  trigger_price?: number | null
  stop_loss: number | null
  take_profit_1: number | null
  take_profit_2: number | null
  risk_reward: number | null
  budget_krw: number | null
  /** 포착 당시 가격. 데몬이 처음 조회한 시점에 확정하고 이후 덮지 않는다. */
  captured_price: number | null
  /** 최근 조회가(60초 폴링). */
  last_price: number | null
  last_price_at: string | null
  gate_status: string | null
  gate_reason: string | null
  gate_checked_at: string | null
}

/** Supabase `orders` 행. */
export interface OrderRow {
  id: number
  client_key: string
  ticker: string
  side: string
  qty: number
  /** 시장가면 null. */
  price: number | null
  market_order: boolean
  ord_no: string | null
  reason: string | null
  strategy_tag: string | null
  dry_run: boolean
  placed_at: string
}

/** `fills:read` 반환 행 — gui/main/fills.ts 와 정합. */
export interface FillRow {
  id: number
  client_key: string
  ord_no: string | null
  ticker: string
  side: string
  qty: number
  price: number | null
  avg_buy_price: number | null
  remaining_qty: number | null
  /** null = 체결가 불명이라 집계 제외. 0 과 구분해야 한다. */
  pnl: number | null
  dry_run: boolean
  filled_at: string
  /** 조인 결과. `orders` 를 못 읽었으면 null 이다. */
  reason: string | null
  strategy_tag: string | null
  /** 조인 결과(후보 CY · v34). 0034 이전 주문·v34 미만 DB 는 null — 지어내지 않는다. */
  strategy_key: string | null
  name: string | null
}

export interface FillsResult {
  fills: FillRow[] | null
  /** 조회가 상한(1000건)에 닿았는가. **배열 길이로 판정하면 안 된다.** */
  limitReached: boolean
  /** orders 조인 실패 — 지표는 멀쩡하지만 사유·전략 컬럼이 빈다. */
  ordersJoinFailed: boolean
  /** 로컬 settings `commission_pct` 원값(후보 CK) — 판정은 `shared/lib/tradeCosts.ts::readCommissionPct`. */
  commissionPct: unknown
  error: string | null
}

/** `pnl-calendar:read` 반환 — gui/main/pnlCalendar.ts 와 정합. */
export interface PnlCalendarResult {
  year: number
  /** null = 조회 실패. 빈 배열이 아니다. */
  fills: CalFillRow[] | null
  /** null = daily_risk 조회 실패(% · 대조를 끈다). */
  risks: CalRiskRow[] | null
  riskError: string | null
  limitReached: boolean
  earliestYear: number | null
  /** 로컬 settings `commission_pct` 원값(후보 CK) — 판정은 `shared/lib/tradeCosts.ts::readCommissionPct`. */
  commissionPct: unknown
  error: string | null
}

export interface CalFillRow {
  ticker: string
  side: string
  qty: number
  price: number | null
  avg_buy_price: number | null
  pnl: number | null
  filled_at: string
}

export interface CalRiskRow {
  trade_date: string
  base_equity_krw: unknown
  realized_pnl: unknown
}

/** `daily-risk:read` 반환 — gui/main/dailyRisk.ts 와 정합. */
export interface DailyRiskRow {
  trade_date: string
  dry_run: boolean
  base_equity_krw: number | null
  cash_krw: number | null
  cash_source: string | null
  realized_pnl: number | null
  max_daily_loss_pct: number | null
  loss_limit_hit: boolean | null
  entries_count: number | null
  updated_at: string | null
}

export interface DailyRiskResult {
  row: DailyRiskRow | null
  error: string | null
}

/** `signals:read` 반환 행 — gui/main/signals.ts 와 정합. */
export interface SignalRow {
  ticker: string
  capture_date: string
  dry_run: boolean
  name: string | null
  market: string | null
  source: string | null
  strategy_tag: string | null
  /** 포착 전략 키(후보 CY · v34). 0034 이전 행·v34 미만 DB 는 null/undefined. */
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
}

export interface SignalsResult {
  rows: SignalRow[] | null
  error: string | null
}

/** `operating-rules:read` 반환 — gui/main/operatingRules.ts 와 정합. */
export interface OperatingRulesStrategy {
  strategy_key: string
  display_name: string
  max_positions: number
  position_size_pct: number
  stop_loss_pct: number
  take_profit_1_pct: number
  take_profit_2_pct: number | null
  trailing_stop_pct: number
  max_daily_loss_pct: number
  allow_new_entry: boolean
  /** `Z-1` — `isExcluded` 판정에 쓴다. CHECK 제약상 'DOWNTREND' 는 들어오지 않는다. */
  allowed_regimes: string[]
  active: boolean
  updated_at: string | null
}

export interface OperatingRulesSettings {
  id: number
  /**
   * 국면별 전략 **배열** — 순서가 곧 우선순위다(④ §5.2 · 미러가 `Z-1` 에서 push 를 시작했다).
   *
   * ⛔ **옛 단수 컬럼(`<regime>_strategy_key`)을 여기에 되살리지 마라.** 그 값의 소유자는
   * 규칙 12 와 미러 가드 둘뿐이고 **둘 다 출하 기본값을 쓴다** — 사용자가 GUI 에서 고른 값이
   * 아니다. 그것을 읽으면 화면이 **사용자가 고르지 않은 전략의 손절·비중을 사실처럼 편다**
   * (`Z-1` 이 없앤 거짓말). DB 에는 `not null` FK 자리표시자로 남아 있을 뿐이다.
   */
  uptrend_strategy_keys: string[] | null
  sideways_strategy_keys: string[] | null
  correction_strategy_keys: string[] | null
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
  /** 하락장 매핑 (`CN-4` · v32) — 부재·`null` 은 **모름**(꺼짐 아님). */
  downtrend_strategy_keys?: string[] | null
  updated_at: string | null
}

export interface OperatingRulesResult {
  strategies: OperatingRulesStrategy[] | null
  settings: OperatingRulesSettings | null
  activeStrategyKey: string | null
  error: string | null
}

/** `state/market-pulse.json` shape — fetch-market-pulse.mjs 저장 형태. */
export interface MarketPulseSourceData {
  name: string
  market: string
  currency: string
  closes: Array<[string, number]>
  changePct: number | null
  prevClose: number | null
  lastClose: number | null
  lastCloseAt: string | null
}

export interface MarketPulseFile {
  updatedAt: string
  asOfDateKst: string
  sources: Record<string, MarketPulseSourceData>
  /** 오늘 5분봉 곡선(후보 X 확장). 장중 데몬이 시간당 갱신한다. 없으면 null. */
  intraday: MarketPulseIntradayFile | null
}

/** `state/market-pulse-intraday.json` shape — engine/marketPulseIntraday.mjs 저장 형태. */
export interface MarketPulseIntradaySourceData {
  /** 봉들의 영업일 YYYYMMDD. 오늘이 아니면 화면이 쓰지 않는다. */
  date: string
  /** [HHMM, 지수값] — 오래된 것부터. */
  points: Array<[string, number]>
  lastValue: number | null
  changePct: number | null
  asOf: string
}

export interface MarketPulseIntradayFile {
  updatedAt: string
  asOfDateKst: string
  /** KOSPI·KOSDAQ 만. QQQ 는 우리 장중에 미국장이 닫혀 있어 일중 곡선이 없다. */
  sources: Record<string, MarketPulseIntradaySourceData>
}

/**
 * `gui/main/qrOnboarding.ts`의 `QrPayloadResult`를 그대로 옮긴 것.
 *
 * ★ **판별 유니온이어야 한다.** `ok: boolean` + 전 필드 optional로 두면 `ok: true`인데
 *   `redirectUrl`이 없는 상태가 타입상 합법이 되고, 화면이 `?? ''`로 접어 **빈 복사줄**을
 *   조용히 렌더한다 — 체크리스트 1번(Redirect URL 등록)이 통째로 무의미해진다.
 */
export type QrPayloadResult =
  | { ok: true; payload: string; redirectUrl: string }
  | { ok: false; reason: string; missing: string[] }

/**
 * PC 로그인 시 GUI 자동 실행 상태(후보 AS-1) — `gui/main/loginItem.ts::classifyLoginItem`
 * 과 정합. `unsupported`=개발 실행 · `unknown`=되읽기 실패 또는 판독 불가(미지를 `on`으로
 * 접지 않는다) · `blocked`=등록돼 있지만 Windows 시작 프로그램에서 꺼져 있다.
 */
export type LoginItemState = 'unsupported' | 'on' | 'off' | 'blocked' | 'unknown'

/** `gui/main/keepAwake.ts::KeepAwakeStatus` 와 정합(후보 AY). */
export type ActiveHoursCheck =
  | { state: 'covered' | 'uncovered'; start: number; end: number; needStart: number; needEnd: number }
  | { state: 'unknown'; reason: string }
  | { state: 'unsupported' }

export interface KeepAwakeStatus {
  enabled: boolean
  wanted: boolean
  /** OS 되읽기 — 켰다고 믿지 않고 실제 상태를 보인다. */
  active: boolean
  /** ⛔ `error` 로 이름 짓지 마라 — `isIpcError` 가 정상 응답을 오류로 읽는다(2026-10-08 실물에서 "확인 중…" 고착). */
  blockerError: string | null
  windowStart: string
  activeHours: ActiveHoursCheck
  morningSuspend: { from: string; to: string } | null
}

export interface LoginItemReadResult {
  state: LoginItemState
  /** 되읽기 실패 사유. `state: 'unknown'` 이 아니면 null. */
  reason: string | null
}

/** `state/sector-map.json` shape (`schema: 1`) — scripts/sector-map.mjs 저장 형태(스펙 DH §4 C). */
export interface SectorMapStock {
  ticker: string
  name: string
  /** KOSPI200 섹터 코드(`1`~`9`·`A`·`B`·그 밖은 미분류). */
  k200: string
  /** KRX 지수업종 코드. null = 미분류. */
  krx: string | null
  marketCapKRW: number
  close: number | null
  /** 종가 검증을 통과했을 때만 숫자. 아니면 null(회색). */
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
  /** 후보 DI — 시점. 부재 = 'CLOSE'(DI 이전 파일 · 화면은 `phaseOf` 로만 읽는다). */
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
