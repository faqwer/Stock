/**
 * 백테스트 탭 IPC 계약의 렌더러 쪽 사본 (후보 DU-3).
 * 원천: gui/main/backtest.ts "IPC 계약" 절 + gui/main/backtestStore.ts(BacktestRow·StoreResult).
 * 두 tsc 그래프가 분리돼 있어 import 불가 — 어긋나면 이 파일을 먼저 고친다.
 * ⛔ 응답에 `error` 키 없음 — 실패는 `ok:false` + `code`·`message`.
 */
export type BtCell = 'uptrend_strategy_keys' | 'sideways_strategy_keys' | 'correction_strategy_keys' | 'downtrend_strategy_keys'
export type BtMapping = Record<BtCell, string[]>
export type BtNotice = 'DAEMON_MEMORY'
export type BtStoreStatus = 'SENT' | 'NOT_CONFIGURED' | 'NO_TABLE' | 'FAILED'
export interface BtStoreResult {
  status: BtStoreStatus
  detail: string | null
}
export interface BtCandidateKey {
  key: string
  displayName: string
  opsInactive: boolean
}
export interface BtBusy {
  kind: 'run' | 'fetch'
  startedAt: string
  elapsedMs: number
  lastLine: string | null
}
export interface BtOptions {
  candidates: Record<BtCell, BtCandidateKey[]>
  opsMapping: BtMapping | null
  defaults: { from: string; equity: number }
  /** 후보 EJ — 시작 자금 입력 범위(만원 · main 원천 · 최종 검증은 main). 옛 빌드 main 이면 없을 수 있다. */
  equityMan?: { min: number; max: number }
  /** 후보 EJ — 운영 자금 배분(월간 보유 비중 기본값) · null = 판독 실패·손상(입력칸 빈칸 + 실행 잠금). */
  opsCapital?: { core_pct: number; satellite_pct: number; core_max_positions: number } | null
  krxKeySet: boolean
  daemonNotice: BtNotice | null
  /** 안내 문구 — main 이 원천(렌더러 사본 0). */
  daemonNoticeText: string | null
  busy: BtBusy | null
  limits: { clickCap: number; keyDailyLimit: number; opsReserve?: number }
  hostId: string | null
  /** §12 원천 폴더 출처(옛 빌드 main 이면 없을 수 있다 — 화면은 부재를 견딘다). */
  sourceDir?: BtSourceDir
  /** KRX 약관 안내 1줄(main 원천). */
  sourceNotice?: string
  /** 장후 원천 수집기의 마지막 결과(옛 빌드 main 이면 없다). */
  collectLast?: BtCollectLast | null
  /** 메모리 계획(main 원천 · 옛 빌드 main 이면 없을 수 있다 — 화면은 부재를 견딘다). */
  memory?: BtMemory
  /** 후보 EK-2 — 월간 보유 ETF 선택지(main 원천 · 옛 빌드 main 이면 없다 — 그때는 바구니만). */
  coreEtf?: { choices: { code: string; name: string }[]; default: string }
}
export interface BtMemory {
  freeMB: number
  totalMB: number
  limitMB: number
  runner: 'node' | 'electron'
  nodeVersion: string
  low: boolean
  needMB: number
  text: string
}
/** §12 — 원천 폴더 출처. 문구 `text` 는 main 원천 · 렌더러는 경로를 만들지 않는다. */
export interface BtSourceDir {
  origin: 'picked' | 'env' | 'default'
  dir: string | null
  missing: boolean
  text: string
}
export type BtSourceDirResult = { ok: true; sourceDir: BtSourceDir } | { ok: false; code: 'BUSY' | 'CANCELLED' | 'BAD_DIR' | 'WRITE_FAILED'; message: string }
/** §12 R5 개정 — 오늘 KRX 몫(문구 `text` 는 main 원천). */
export interface BtBudget {
  limit: number
  reserve: number
  used: number
  /** false = 장부 손상(몫 미지) — available 0 · text 가 사유. 옛 빌드 main 이면 없다(= 판독 성공으로 본다). */
  ledgerOk?: boolean
  available: number
  text: string
}
/** 장후 원천 수집기의 마지막 결과(main `backtestCollect.ts::CollectLast` · text 는 main 원천). */
export interface BtCollectLast {
  date: string
  ok: boolean
  reason: null | 'SOURCE_DIR_MISSING' | 'EXIT' | 'ERROR' | 'RUNNING' | 'UNFINISHED'
  text: string
}
export interface BtStatus {
  sourceDir?: BtSourceDir
  /** 새 main 은 항상 객체 · 옛 main 은 없거나 null. */
  budget?: BtBudget | null
  collectLast?: BtCollectLast | null
  memory?: BtMemory
  busy: BtBusy | null
  daemonNotice: BtNotice | null
  daemonNoticeText: string | null
  /** 오늘 KRX 호출 장부 · null = 장부 손상(몫 미지 · 옛 "폴더 미지" 의미는 없다). */
  ledger: { date: string; calls: number } | null
}
export interface BtDays {
  count: number
  first: string | null
  last: string | null
}
export interface BtCoverage {
  range: [string, string]
  checkedTo: string
  raw: BtDays
  ext: BtDays
  /** EK-1 — ETF 원천(raw-etf/) 결측 · 실행 거부에는 안 들어간다(받기 대상만). */
  etf: BtDays
  sourceRange: { raw: [string | null, string | null]; rawExt: [string | null, string | null] }
  dir: string
}
export interface BtEstimate {
  rawDays: number
  extDays: number
  etfDays: number
  calls: number
  callsWorst: number
  /** 오늘 KRX 호출 장부 · null = 장부 손상(몫 미지 · 옛 "폴더 미지" 의미는 없다). */
  ledger: { date: string; calls: number } | null
  budget?: BtBudget | null
  thisClick: number
  remainingAfter: number
}
export type BtFail = { ok: false; code: string; message: string; tail?: string[] }
export type BtCoverageResult = { ok: true; coverage: BtCoverage; estimate: BtEstimate } | BtFail
export type BtRunResult = { ok: true; runId: string; notice: BtNotice | null; store: BtStoreResult } | (BtFail & { missing?: BtCoverage; memory?: BtMemory })
export interface BtFetchDone {
  ok: number
  failed: number
  calls: number
  stopped: null | 'max' | 'daily-cap' | 'max-calls' | 'rejected' | 'consecutive-fail'
  remaining: number
}
export type BtFetchResult = { ok: true; raw: BtFetchDone | null; ext: BtFetchDone | null; etf: BtFetchDone | null; coverage: BtCoverage | null } | (BtFail & { raw?: BtFetchDone | null; ext?: BtFetchDone | null; etf?: BtFetchDone | null })
export interface BtRow {
  run_id: string
  created_at: string
  host_id: string | null
  code_hash: string
  period_from: string
  period_to: string
  start_equity: number
  settings_sha256: string
  virtual: boolean
  mapping: Record<string, string[]>
  drift_warning: boolean
  cons_total: number | null
  cons_mdd: number | null
  cons_exposure: number | null
  cons_trades: number | null
  opt_total: number | null
  opt_mdd: number | null
  opt_exposure: number | null
  trip_days: number | null
}
export interface BtListItem {
  runId: string
  source: 'remote' | 'local'
  pending: boolean | null
  thisPc: boolean
  inputHash: string
  row: BtRow
  /** 규칙 — 'v2' = EF 규칙 · null = DN-3 규칙 · 그 밖 = 실험(명령줄) */
  coreMode: string | null
  /** 후보 EJ — 월간 보유 비중(요약 settings.values.core_pct) · null = 표기 없음(옛 요약). */
  corePct?: number | null
}
export interface BtListResult {
  items: BtListItem[]
  unreadable: string[]
  remote: BtStoreResult
  pendingCount: number
}
export type BtDetailResult = { ok: true; source: 'remote' | 'local'; summary: unknown } | { ok: false; code: string; message: string }
export interface BtSendPendingResult {
  sent: number
  total: number
  stoppedAt: BtStoreResult | null
}

export interface BacktestWindowApi {
  options(): Promise<BtOptions>
  status(): Promise<BtStatus>
  coverage(from: string, to: string): Promise<BtCoverageResult>
  /** `force:true` = LOW_MEMORY 확인 뒤 다시 부를 때만. */
  run(input: { mapping: BtMapping; from: string; to: string; equity: number; force?: boolean; rules?: 'ef'; corePct?: number; coreEtf?: string }): Promise<BtRunResult>
  fillSource(from: string, to: string): Promise<BtFetchResult>
  cancel(): Promise<{ cancelled: boolean }>
  list(): Promise<BtListResult>
  detail(runId: string, source: 'remote' | 'local'): Promise<BtDetailResult>
  sendPending(): Promise<BtSendPendingResult>
  /** §12 — main 의 폴더 선택 대화상자(인자 없음)·지정 해제. */
  pickSourceDir(): Promise<BtSourceDirResult>
  resetSourceDir(): Promise<BtSourceDirResult>
}
