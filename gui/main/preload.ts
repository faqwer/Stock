import { contextBridge, ipcRenderer } from 'electron'

/**
 * 렌더러에 열어주는 유일한 통로(§E-2). `ipcRenderer` 원객체·`fs`·`child_process`·`process`는
 * 절대 노출하지 않는다. 여기 없는 채널은 렌더러에서 존재하지 않는다(채널명 whitelist).
 *
 * 채널명·시그니처의 단일 출처는 이 파일이다. sandbox:true 프리로드는 로컬 모듈을 require할 수
 * 없어(Electron 제약) main과 상수 객체를 런타임에 공유할 수 없다. 대신 main 쪽(세션 2의
 * daemonControl.ts)이 `typeof import('./preload').CHANNELS` 로 **타입만** 가져다 못을 박는다
 * — 채널명이 어긋나면 런타임이 아니라 컴파일이 깨진다.
 *
 * ⚠️ main에서 `import { CHANNELS } from './preload'`(값 import)를 절대 하지 말 것.
 *    main 프로세스가 이 파일을 실행하게 되고, 거기엔 contextBridge가 없어 기동 즉시 크래시한다.
 *    반드시 `typeof import('./preload')` 타입 위치로만 참조한다(컴파일 후 require가 남지 않는다).
 */
export const CHANNELS = {
  status: 'daemon:status',
  start: 'daemon:start',
  stop: 'daemon:stop',
  snapshot: 'state:snapshot',
  premarketRun: 'premarket:run',
  premarketStatus: 'premarket:status',
  rolloverRun: 'rollover:run',
  rolloverStatus: 'rollover:status',
  postmarketRun: 'postmarket:run',
  postmarketStatus: 'postmarket:status',
  syncStatus: 'sync:status',
  syncAdopt: 'sync:adopt',
  syncNow: 'sync:now',
  envRead: 'env:read',
  envSave: 'env:save',
  envMode: 'env:mode',
  settingsOpenData: 'settings:openDataFolder',
  settingsChooseData: 'settings:chooseDataFolder',
  qrPayload: 'qr:payload',
  loginItemRead: 'login-item:read',
  loginItemSet: 'login-item:set',
  keepAwakeStatus: 'keep-awake:status',
  keepAwakeSet: 'keep-awake:set',
  strategiesRead: 'strategies:read',
  strategiesSave: 'strategies:save',
  strategiesMapping: 'strategies:mapping',
  strategiesCapital: 'strategies:capital',
  strategiesCapitalValidate: 'strategies:capital-validate',
  strategiesCommission: 'strategies:commission',
  strategiesCommissionValidate: 'strategies:commission-validate',
  candlesRead: 'candles:read',
  marketPulseRead: 'market-pulse:read',
  sectorMapRead: 'sector-map:read',
  keyExpiryRead: 'key-expiry:read',
  operatingRulesRead: 'operating-rules:read',
  dailyRiskRead: 'daily-risk:read',
  signalsRead: 'signals:read',
  fillsRead: 'fills:read',
  pnlCalendarRead: 'pnl-calendar:read',
  positionsRead: 'positions:read',
  watchlistRead: 'watchlist:read',
  ordersRead: 'orders:read',
  // 후보 DU — 백테스트 탭(GUI 전용 · 분석). 응답 타입의 원천은 gui/main/backtest.ts(IPC 계약 절) · 스펙 §10.
  backtestOptions: 'backtest:options',
  backtestStatus: 'backtest:status',
  backtestCoverage: 'backtest:coverage',
  backtestRun: 'backtest:run',
  backtestFetch: 'backtest:fetch',
  backtestCancel: 'backtest:cancel',
  backtestList: 'backtest:list',
  backtestDetail: 'backtest:detail',
  backtestSendPending: 'backtest:send-pending',
  backtestPickSourceDir: 'backtest:pick-source-dir',
  backtestResetSourceDir: 'backtest:reset-source-dir',
} as const

export interface DaemonApi {
  status(): Promise<unknown>
  start(dryRun: boolean): Promise<unknown>
  stop(): Promise<unknown>
}

/**
 * 데이터 루트의 `state/snapshot.json`을 매 호출마다 다시 읽는다.
 * 렌더러 번들에 복사된 사본을 쓰면 빌드 시점에 화면이 고정된다(장후 정산이 반영 안 됨).
 * 경로는 main이 dataRoot 기준으로 고정한다 — 여기도 인자가 없다.
 */
export interface SnapshotApi {
  read(): Promise<unknown>
}

/**
 * 장전 브리핑(국면 판정 → 종목 선발 → 계획 생성 → 검증). **두 함수 모두 인자를 받지 않는다** —
 * 날짜·경로·모드를 렌더러가 지정할 수 있으면 검증 게이트를 우회할 수 있다(W-1의 정신).
 *
 * `run()`의 `result`: `done` | `failed` | `busy` | `blocked`. 데몬 가동은 차단 사유가 아니다(후보 BG-2) —
 * 브리핑이 KIS 한도를 임대받아 감시와 함께 돌고, 오늘 계획이 이미 있으면 `TODAY_PLAN` 으로 막힌다(교체 없음).
 *
 * **이 표면으로는 주문이 나가지 않는다.** 데몬 기동은 `daemon.start()`뿐이고, 그것은 사용자가
 * 직접 눌러야 한다(인간 관문).
 *
 * `status()`의 `gate`(`{ allowed, code, reason }`)가 **실행 가부의 권위**다 — 렌더러는 그것을
 * 표시할 뿐이고, `run()`도 실행 직전에 main에서 같은 판정을 다시 돌린다(후보 AH §5.2).
 * `code`: `BUSY` | `TODAY_PLAN` | `UNKNOWN_POSITIONS` | `DEADLINE`.
 */
export interface PremarketApi {
  run(): Promise<unknown>
  status(): Promise<unknown>
}

/**
 * 익일 라인 재배치 (§6.4 · 단계 2.5 S5).
 *
 * **`dryRun`은 필수 인자다 — 기본값이 없다.** `daemon.start`와 같은 방침이다: 추측하면
 * 드라이런 테스트가 실보유 포지션의 손절선을 재배치한다.
 */
export interface RolloverApi {
  run(opts: { dryRun: boolean; preview: boolean; force?: boolean }): Promise<unknown>
  status(): Promise<unknown>
}

/**
 * 장후 정산 패스 (후보 Y-5 · `settle-day` → `rollover-lines` → `core-monthly`).
 *
 * **`run()`은 인자를 받지 않는다.** 드라이런 여부는 main 이 오늘 하트비트에서 정한다 —
 * 렌더러가 모드를 지정할 수 있으면 짝 맞추기 가드가 통째로 무의미해진다(§4.7 · 판정 5).
 * 자동 실행이 기본이고 이 표면은 **복구용 수동 경로**다.
 */
export interface PostmarketApi {
  run(): Promise<unknown>
  status(): Promise<unknown>
}

/**
 * 상태 동기화 배지·수동 채택 (후보 AU R4-3·R4-5 · `gui/main/sync.ts`).
 *
 * `status()` 는 `state/sync-last.json` 을 그대로 반영한다(판정 입력이 아니다 — 관측 전용).
 * `adopt()` 는 충돌 배지의 두 버튼 전용이고, **사람이 고른 방향만** 받는다(R2-9) —
 * `'remote'|'local'` 외의 값은 main 이 거부하고 아무것도 spawn 하지 않는다.
 */
export interface SyncApi {
  status(): Promise<unknown>
  adopt(direction: 'remote' | 'local'): Promise<unknown>
  /** 인자 없는 `--sync` 단독 수동 실행(BT-2). */
  now(): Promise<unknown>
}

/**
 * 로컬 설정 표면 (§7.1). **읽기는 좁고 쓰기는 단방향이다.**
 *
 * `read()`가 돌려주는 값에 **시크릿은 없다** — `set: true/false`뿐이다(main의 `settings.ts`가
 * 그렇게 만든다). 값이 렌더러로 넘어오는 순간 devtools·크래시 리포트로 샐 경로가 생긴다.
 *
 * `save()`는 사용자가 실제로 입력한 키만 담아 보낸다. 빈 칸은 "지워라"가 아니라 "그대로 둬라"이며,
 * 삭제는 `null`을 명시해야 한다. 허용 키는 main이 화이트리스트로 못 박는다.
 *
 * `setMode()`는 `paper`만 받는다 — GUI는 live로 전환하지 않는다(§7.1.2 단계 0.5 경계).
 * `KIS_BASE_URL`은 여기에도, 화면에도 없다. main이 모드에서 파생시킨다(§7.1.3).
 */
export interface EnvApi {
  read(): Promise<unknown>
  save(updates: Record<string, string | null>): Promise<unknown>
  setMode(mode: 'paper'): Promise<unknown>
}

/**
 * 데이터 폴더 열기·변경. **대상 경로는 main이 고정한다** — 렌더러가 지정할 수 있으면
 * `shell.openPath`가 임의 경로 실행 표면이 된다. 경로 **표시**는 `env.read()`가 함께 싣는다.
 *
 * `loginItem()`·`setLoginItem()`은 PC 로그인 시 GUI 자동 실행(후보 AS-1). 원천은 OS
 * (Windows Run 키) 하나이고 main의 `loginItem.ts`가 유일한 쓰기 지점을 갖는다 — 여기는
 * 그 두 채널을 그대로 잇는다.
 *
 * `keepAwake()`·`setKeepAwake()`은 거래일 절전 방지(후보 AY · main `keepAwake.ts`).
 */
export interface SettingsApi {
  openDataFolder(): Promise<unknown>
  chooseDataFolder(): Promise<unknown>
  loginItem(): Promise<unknown>
  setLoginItem(openAtLogin: boolean): Promise<unknown>
  keepAwake(): Promise<unknown>
  setKeepAwake(enabled: boolean): Promise<unknown>
}

/**
 * 모바일 온보딩 QR (§4.1). **인자가 없다** — 렌더러가 URL·키를 지정할 수 있으면 QR이 임의
 * 값을 실어 나르는 표면이 된다. main이 `.env`에서 읽어 조립한 문자열만 내려온다.
 *
 * **여기로 나오는 값은 anon 키까지다.** service_role 키는 이 경로에 없다 —
 * `qrOnboarding.ts`가 그 키를 읽지조차 않고, anon 칸에 들어와 있으면 발급을 거부한다.
 */
export interface QrApi {
  payload(): Promise<unknown>
}

/**
 * 캔들 조회 표면 (T-1d 세션 3).
 *
 * **읽기 전용** — 쓰기 없음. 파일이 없으면 null을 반환해 차트만 빈다.
 * 캔들은 표시용이라 조회 실패가 안전 기능을 막아선 안 된다.
 *
 * `period`: 'D' | 'W' | 'M'. `limit`: 최신 N봉(D=250, W/M=100).
 * 반환값은 오래된 것부터 정렬된 배열(fetch-candles.mjs 저장 순서와 동일).
 */
export interface CandlesApi {
  read(ticker: string, period: 'D' | 'W' | 'M', limit: number): Promise<CandleRow[] | null>
}

/** 캔들 단일 행 — 웹 `types.ts`의 Candle과 동일 shape(dry_run 없음 · §2 불변식 6). */
export interface CandleRow {
  date: string
  open: number
  high: number
  low: number
  close: number
  volume: number
}

/**
 * Market Pulse 조회 표면 (후보 X).
 *
 * **읽기 전용 · 인자 없음.** 파일 하나(`state/market-pulse.json`) 를 통째로 반환한다.
 * 파일이 없거나 파싱 실패면 `null` — 카드만 빈다. 안전 기능이 아니라 참고 지표다.
 *
 * 반환 shape 는 fetch-market-pulse.mjs 가 저장하는 형태 그대로다(스펙 §3.2). 실패한
 * 소스는 `sources` 에서 통째로 빠져 있다 — 렌더러는 3소스가 모두 있다고 가정하지 않는다.
 */
export interface MarketPulseApi {
  read(): Promise<unknown>
}

/**
 * 섹터 히트맵 조회 (후보 DH). **읽기 전용 · 인자 없음.** `state/sector-map.json` 을 통째로 반환한다.
 * 파일 없음·파싱 실패·schema 불일치면 `null`.
 */
export interface SectorMapApi {
  read(): Promise<unknown>
}

/**
 * 인증키 만료 상태 조회 (후보 DL · 스펙 §4 B4). **읽기 전용 · 인자 없음.** 오늘 날짜(KST)와 배너 문구까지
 * main 이 만든다 — 렌더러는 날짜 계산 0. 표시·알림 전용이라 어떤 게이트도 이 값을 읽지 않는다.
 */
export interface KeyExpiryApi {
  read(): Promise<unknown>
}

/**
 * 운용 원칙 조회 (WORK-2026-08-25 §3). **읽기 전용 · 인자 없음.**
 *
 * 로컬 파일이 아니라 **Supabase** 를 읽는다 — 이 카드가 말해야 하는 것은 "지금 매매에 쓰이는
 * 값" 이고 그것은 데몬이 마지막 기동 때 올린 값이다. 로컬 파일(= 다음 기동부터 적용될 값)은
 * `strategies` API 가 소유한다.
 */
export interface OperatingRulesApi {
  read(): Promise<unknown>
}

/**
 * 일일 리스크 조회 (§4.1). **읽기 전용.**
 *
 * `dryRun` 은 **지금 도는 데몬의 모드**다 — `dry_run` 이 PK 의 일부라 빠뜨리면 드라이런 행과
 * 실거래 행이 섞인다. 웹의 `DryRunToggle` 에 해당하는 것이 GUI 에는 없다.
 */
export interface DailyRiskApi {
  read(dryRun: boolean): Promise<unknown>
}

/** 신호 레이더 조회 (§4.2). **읽기 전용.** `dryRun` 규약은 DailyRiskApi 와 같다. */
export interface SignalsApi {
  read(dryRun: boolean): Promise<unknown>
}

/** 체결 이력 조회 (§4.3) — `fills` + `orders` 조인. **읽기 전용.** */
export interface FillsApi {
  read(dryRun: boolean): Promise<unknown>
}

/** 손익 달력 조회 (후보 CI) — 실거래 파티션 고정이라 `dryRun` 인자가 없다. **읽기 전용.** */
export interface PnlCalendarApi {
  read(year: number): Promise<unknown>
}

/**
 * 통합 보드 조회 (§5) — 보유·포착·오늘 주문. **읽기 전용.**
 *
 * `positions`·`watchlist` 는 스냅샷(장후 기준)이 아니라 미러를 읽는다 — 포착 종목의
 * 현재가는 로컬 파일에 아예 없다(데몬이 미러에만 밀어 올린다).
 */
export interface BoardApi {
  read(dryRun: boolean): Promise<unknown>
}

/**
 * 전략·활성 매핑 편집 표면 (§④ S3).
 *
 * `read()` 는 시크릿을 담지 않는다(전략 파라미터는 시크릿이 아니다). `save()`·`saveMapping()`
 * 은 main 이 화이트리스트·검증한다 — 렌더러가 보낸 값에 신뢰를 두지 않는다. 데몬·장전 브리핑이
 * 도는 중이면 두 write 모두 409 로 거부되고, 화면은 배지로 잠금 사유를 보인다.
 *
 * **DOWNTREND 이중 방어**(§③-3): `allowed_regimes` 에 `DOWNTREND` 를 넣는 저장은 400 이다.
 * 마이그레이션 v6 의 CHECK 제약이 짝이다 — 스키마와 코드가 서로 다른 실수를 잡는다.
 * 예외는 하락장 전용 전략 키 하나뿐이다(CN R11 · `0031` 이 CHECK 를 키 한정으로 바꿨다).
 */
export interface StrategiesApi {
  read(): Promise<unknown>
  save(strategy: unknown): Promise<unknown>
  saveMapping(mapping: unknown): Promise<unknown>
  /** 자금 배분 저장(후보 BY R5) — 검증·409 는 main 이 한다. */
  saveCapital(capital: unknown): Promise<unknown>
  /** 자금 배분 검증만(쓰기 없음) — 렌더러가 빨강을 정하는 유일한 근거(⛔ 렌더러 산식 사본). */
  validateCapital(capital: unknown): Promise<unknown>
  /** 수수료율 저장(후보 CK · 표시 전용) — 입력 원문(문자열)을 그대로 넘긴다 · 검증은 main 이 한다. */
  saveCommission(raw: unknown): Promise<unknown>
  /** 수수료율 검증만(쓰기 없음) — 렌더러가 빨강을 정하는 유일한 근거(⛔ 렌더러 사본). */
  validateCommission(raw: unknown): Promise<unknown>
}

const daemon: DaemonApi = {
  status: () => ipcRenderer.invoke(CHANNELS.status),
  // dryRun 검증은 main 핸들러가 한다(§IPC 계약: boolean이 아니면 거부, 기본값으로 메우지 않음).
  // 프리로드에서 캐스팅·보정하면 잘못된 값이 정상 요청으로 둔갑한다.
  start: (dryRun) => ipcRenderer.invoke(CHANNELS.start, { dryRun }),
  stop: () => ipcRenderer.invoke(CHANNELS.stop),
}

const snapshot: SnapshotApi = {
  read: () => ipcRenderer.invoke(CHANNELS.snapshot),
}

const premarket: PremarketApi = {
  run: () => ipcRenderer.invoke(CHANNELS.premarketRun),
  status: () => ipcRenderer.invoke(CHANNELS.premarketStatus),
}

const rollover: RolloverApi = {
  // dryRun·preview 검증도 main이 한다(위 daemon.start와 같은 이유).
  run: (opts) => ipcRenderer.invoke(CHANNELS.rolloverRun, opts),
  status: () => ipcRenderer.invoke(CHANNELS.rolloverStatus),
}

const postmarket: PostmarketApi = {
  // 모드는 main 이 하트비트에서 정한다 — 인자가 없다(위 인터페이스 주석).
  run: () => ipcRenderer.invoke(CHANNELS.postmarketRun),
  status: () => ipcRenderer.invoke(CHANNELS.postmarketStatus),
}

const sync: SyncApi = {
  status: () => ipcRenderer.invoke(CHANNELS.syncStatus),
  // 검증(방향이 'remote'|'local' 인지)은 main 이 한다 — 여기서 보정하면 잘못된 값이 정상 요청으로 둔갑한다.
  adopt: (direction) => ipcRenderer.invoke(CHANNELS.syncAdopt, { direction }),
  now: () => ipcRenderer.invoke(CHANNELS.syncNow),
}

const env: EnvApi = {
  read: () => ipcRenderer.invoke(CHANNELS.envRead),
  // 검증은 main이 한다(화이트리스트 + 키별 형식). 여기서 보정하면 잘못된 값이 정상 요청으로 둔갑한다.
  save: (updates) => ipcRenderer.invoke(CHANNELS.envSave, { updates }),
  setMode: (mode) => ipcRenderer.invoke(CHANNELS.envMode, { mode }),
}

const settings: SettingsApi = {
  openDataFolder: () => ipcRenderer.invoke(CHANNELS.settingsOpenData),
  chooseDataFolder: () => ipcRenderer.invoke(CHANNELS.settingsChooseData),
  loginItem: () => ipcRenderer.invoke(CHANNELS.loginItemRead),
  // 검증(boolean 여부)은 main이 한다(§IPC 계약과 같은 이유) — 여기서 캐스팅하지 않는다.
  setLoginItem: (openAtLogin) => ipcRenderer.invoke(CHANNELS.loginItemSet, { openAtLogin }),
  keepAwake: () => ipcRenderer.invoke(CHANNELS.keepAwakeStatus),
  setKeepAwake: (enabled) => ipcRenderer.invoke(CHANNELS.keepAwakeSet, { enabled }),
}

const qr: QrApi = {
  payload: () => ipcRenderer.invoke(CHANNELS.qrPayload),
}

const strategies: StrategiesApi = {
  read: () => ipcRenderer.invoke(CHANNELS.strategiesRead),
  // 검증은 main 이 한다(§④ S3 화이트리스트·CHECK 제약). 여기서 정규화하면
  // 잘못된 값이 정상 요청으로 둔갑한다.
  save: (strategy) => ipcRenderer.invoke(CHANNELS.strategiesSave, { strategy }),
  saveMapping: (mapping) => ipcRenderer.invoke(CHANNELS.strategiesMapping, { mapping }),
  saveCapital: (capital) => ipcRenderer.invoke(CHANNELS.strategiesCapital, { capital }),
  validateCapital: (capital) => ipcRenderer.invoke(CHANNELS.strategiesCapitalValidate, { capital }),
  saveCommission: (raw) => ipcRenderer.invoke(CHANNELS.strategiesCommission, { raw }),
  validateCommission: (raw) => ipcRenderer.invoke(CHANNELS.strategiesCommissionValidate, { raw }),
}

/**
 * 백테스트 탭 (후보 DU · GUI 전용 · 매매 무관). 응답 모양은 `gui/main/backtest.ts` 의 IPC 계약 타입
 * (`OptionsResult`·`CoverageResult`·`RunResult`·`FetchResult`·`ListResult`·`DetailResult`·`SendPendingResult`)이 원천이다.
 * `run`·`fillSource` 는 끝날 때까지 기다린다(최대 60분·40분×2) — 진행은 `status()` 를 폴링한다. 실패는 `ok:false` + `code`·`message`(`error` 키 없음).
 */
export interface BacktestApi {
  options(): Promise<unknown>
  status(): Promise<unknown>
  coverage(from: string, to: string): Promise<unknown>
  run(input: { mapping: Record<string, string[]>; from: string; to: string; equity: number; force?: boolean; rules?: 'ef'; corePct?: number }): Promise<unknown>
  /** [KRX 에서 받기] — 메서드 이름을 fetch 로 두지 않는다(후보 P 정적 검사가 gui/main 의 fetch 호출을 전부 Supabase REST 로 본다). */
  fillSource(from: string, to: string): Promise<unknown>
  cancel(): Promise<unknown>
  list(): Promise<unknown>
  detail(runId: string, source: 'remote' | 'local'): Promise<unknown>
  sendPending(): Promise<unknown>
  /** §12 — 원천 폴더 지정(main 의 폴더 선택 대화상자 · 인자 없음 — 렌더러는 경로를 만들지 않는다)·해제. */
  pickSourceDir(): Promise<unknown>
  resetSourceDir(): Promise<unknown>
}

const backtest: BacktestApi = {
  options: () => ipcRenderer.invoke(CHANNELS.backtestOptions),
  status: () => ipcRenderer.invoke(CHANNELS.backtestStatus),
  coverage: (from, to) => ipcRenderer.invoke(CHANNELS.backtestCoverage, { from, to }),
  run: (input) => ipcRenderer.invoke(CHANNELS.backtestRun, input),
  fillSource: (from, to) => ipcRenderer.invoke(CHANNELS.backtestFetch, { from, to }),
  cancel: () => ipcRenderer.invoke(CHANNELS.backtestCancel),
  list: () => ipcRenderer.invoke(CHANNELS.backtestList),
  detail: (runId, source) => ipcRenderer.invoke(CHANNELS.backtestDetail, { runId, source }),
  sendPending: () => ipcRenderer.invoke(CHANNELS.backtestSendPending),
  pickSourceDir: () => ipcRenderer.invoke(CHANNELS.backtestPickSourceDir),
  resetSourceDir: () => ipcRenderer.invoke(CHANNELS.backtestResetSourceDir),
}

const candles: CandlesApi = {
  read: (ticker, period, limit) => ipcRenderer.invoke(CHANNELS.candlesRead, { ticker, period, limit }),
}

const marketPulse: MarketPulseApi = {
  read: () => ipcRenderer.invoke(CHANNELS.marketPulseRead),
}

const sectorMap: SectorMapApi = {
  read: () => ipcRenderer.invoke(CHANNELS.sectorMapRead),
}

const keyExpiry: KeyExpiryApi = {
  read: () => ipcRenderer.invoke(CHANNELS.keyExpiryRead),
}

const operatingRules: OperatingRulesApi = {
  read: () => ipcRenderer.invoke(CHANNELS.operatingRulesRead),
}

const dailyRisk: DailyRiskApi = {
  read: (dryRun) => ipcRenderer.invoke(CHANNELS.dailyRiskRead, { dryRun }),
}

const signals: SignalsApi = {
  read: (dryRun) => ipcRenderer.invoke(CHANNELS.signalsRead, { dryRun }),
}

const fills: FillsApi = {
  read: (dryRun) => ipcRenderer.invoke(CHANNELS.fillsRead, { dryRun }),
}

const pnlCalendar: PnlCalendarApi = {
  read: (year) => ipcRenderer.invoke(CHANNELS.pnlCalendarRead, { year }),
}

const positions: BoardApi = {
  read: (dryRun) => ipcRenderer.invoke(CHANNELS.positionsRead, { dryRun }),
}

const watchlist: BoardApi = {
  read: (dryRun) => ipcRenderer.invoke(CHANNELS.watchlistRead, { dryRun }),
}

const orders: BoardApi = {
  read: (dryRun) => ipcRenderer.invoke(CHANNELS.ordersRead, { dryRun }),
}

contextBridge.exposeInMainWorld('daemon', daemon)
contextBridge.exposeInMainWorld('snapshot', snapshot)
contextBridge.exposeInMainWorld('premarket', premarket)
contextBridge.exposeInMainWorld('rollover', rollover)
contextBridge.exposeInMainWorld('postmarket', postmarket)
contextBridge.exposeInMainWorld('sync', sync)
contextBridge.exposeInMainWorld('env', env)
contextBridge.exposeInMainWorld('settings', settings)
contextBridge.exposeInMainWorld('qr', qr)
contextBridge.exposeInMainWorld('strategies', strategies)
contextBridge.exposeInMainWorld('candles', candles)
contextBridge.exposeInMainWorld('marketPulse', marketPulse)
contextBridge.exposeInMainWorld('sectorMap', sectorMap)
contextBridge.exposeInMainWorld('keyExpiry', keyExpiry)
contextBridge.exposeInMainWorld('operatingRules', operatingRules)
contextBridge.exposeInMainWorld('dailyRisk', dailyRisk)
contextBridge.exposeInMainWorld('signals', signals)
contextBridge.exposeInMainWorld('fills', fills)
contextBridge.exposeInMainWorld('pnlCalendar', pnlCalendar)
contextBridge.exposeInMainWorld('positionsBoard', positions)
contextBridge.exposeInMainWorld('watchlistBoard', watchlist)
contextBridge.exposeInMainWorld('ordersBoard', orders)
contextBridge.exposeInMainWorld('backtest', backtest)
