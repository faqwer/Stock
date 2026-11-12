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
  equities: number[]
  krxKeySet: boolean
  daemonNotice: BtNotice | null
  /** 안내 문구 — main 이 원천(렌더러 사본 0). */
  daemonNoticeText: string | null
  busy: BtBusy | null
  limits: { clickCap: number; dailyCap: number; keyDailyLimit: number }
  hostId: string | null
  /** 메모리 계획(main 원천 · 옛 빌드 main 이면 없을 수 있다 — 화면은 부재를 견딘다). */
  memory?: BtMemory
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
export interface BtStatus {
  memory?: BtMemory
  busy: BtBusy | null
  daemonNotice: BtNotice | null
  daemonNoticeText: string | null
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
  sourceRange: { raw: [string | null, string | null]; rawExt: [string | null, string | null] }
  dir: string
}
export interface BtEstimate {
  rawDays: number
  extDays: number
  calls: number
  callsWorst: number
  ledger: { date: string; calls: number } | null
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
  stopped: null | 'max' | 'daily-cap'
  remaining: number
}
export type BtFetchResult = { ok: true; raw: BtFetchDone | null; ext: BtFetchDone | null; coverage: BtCoverage | null } | (BtFail & { raw?: BtFetchDone | null; ext?: BtFetchDone | null })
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
  run(input: { mapping: BtMapping; from: string; to: string; equity: number; force?: boolean }): Promise<BtRunResult>
  fillSource(from: string, to: string): Promise<BtFetchResult>
  cancel(): Promise<{ cancelled: boolean }>
  list(): Promise<BtListResult>
  detail(runId: string, source: 'remote' | 'local'): Promise<BtDetailResult>
  sendPending(): Promise<BtSendPendingResult>
}
