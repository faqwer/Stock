/**
 * 백테스트 결과 저장소 (후보 DU R8 · 스펙 docs/archive/WORK-2026-11-12-du-gui-backtest-tab-spec.md)
 *
 * - **원본 = 로컬 요약 파일** `<데이터 루트>/backtest-results/<run_id>.json`(러너가 원자적으로 쓴다 · 여기는 읽기만 ·
 *   ⛔ 삭제·수정 0). **사본 = Supabase `backtest_runs`**(1실행 = 1행 · 두 PC 의 결과를 한 표로).
 * - **작성자는 이 파일 하나다**(GUI main · 서비스 롤 키). ⛔ 미러·데몬·`engine/` 이 `backtest_runs` 를 참조하지 않는다 —
 *   한 테이블 한 작성자(`supabaseRead.ts` 머리 주석의 원칙).
 * - **던지지 않는다.** 결과 분류(`SENT`·`NOT_CONFIGURED`·`NO_TABLE`·`FAILED`)를 돌려준다 · 자동 재시도 루프 없음 —
 *   로컬 파일이 원본이고 목록이 미전송을 드러낸다(R8-3·R8-4).
 * - ⛔ 요약을 고치지 않는다 — `summary` 컬럼은 러너 화이트리스트(R4-3) JSON 그대로(티커·거래 목록 0 은 러너가 보장 · G-DU2).
 */
import { readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { readConfig, scrubKey, selectRows } from './supabaseRead'

const POST_TIMEOUT_MS = 10_000
const LIST_LIMIT = 500
export const TABLE = 'backtest_runs'
export const MAP_CELLS = ['uptrend_strategy_keys', 'sideways_strategy_keys', 'correction_strategy_keys', 'downtrend_strategy_keys'] as const

/** 목록·정렬용 스칼라 컬럼(목록 GET 이 `summary` 를 끌어오지 않게 · R9-2). */
export const SCALAR_COLUMNS = [
  'run_id', 'created_at', 'host_id', 'code_hash', 'period_from', 'period_to', 'start_equity', 'settings_sha256', 'virtual', 'mapping',
  'drift_warning', 'cons_total', 'cons_mdd', 'cons_exposure', 'cons_trades', 'opt_total', 'opt_mdd', 'opt_exposure', 'trip_days',
] as const

export type StoreStatus = 'SENT' | 'NOT_CONFIGURED' | 'NO_TABLE' | 'FAILED'
export interface StoreResult {
  status: StoreStatus
  /** 사람이 읽는 사유(키는 `scrubKey` 로 씻었다). SENT 면 null. ⛔ 이름을 `error` 로 두지 마라(렌더러 `isIpcError`). */
  detail: string | null
}

export interface BacktestRow {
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
  summary?: unknown
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const fin = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const RUN_ID = /^\d{8}T\d{6}Z-[0-9a-f]{8}-[0-9a-f]{4}$/
export const isRunId = (v: unknown): v is string => typeof v === 'string' && RUN_ID.test(v)
// hostGuard.mjs 의 UUID_RE 와 같다(v4) — 형식이 아니면 null(⛔ 고치거나 만들지 않는다)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/** 노출: 몫별 객체면 전체(`all`), 수치면 그대로. */
const exposureOf = (e: unknown): number | null => (isObj(e) ? fin(e.all) : fin(e))

/**
 * R8-2 — 로컬 요약 → 행(순수 함수). 형식이 어긋나면 null(⛔ 기본값으로 메우지 않는다 — 판독 불가 행으로 보인다).
 * `summary` 는 받은 객체를 **그대로** 싣는다(무변형).
 */
export function rowFromSummary(summary: unknown, hostId: string | null): BacktestRow | null {
  if (!isObj(summary) || summary.schema !== 1 || !isRunId(summary.run_id)) return null
  const p = summary.period
  const st = summary.settings
  const runs = summary.runs
  if (!Array.isArray(p) || !ISO_DATE.test(String(p[0])) || !ISO_DATE.test(String(p[1]))) return null
  if (!isObj(st) || typeof st.sha256 !== 'string' || !isObj(st.mapping) || !isObj(runs)) return null
  if (typeof summary.codeHash !== 'string' || typeof summary.generatedAt !== 'string' || Number.isNaN(Date.parse(summary.generatedAt))) return null
  const eq = fin(summary.startEquity)
  if (eq === null) return null
  const mapping: Record<string, string[]> = {}
  for (const c of MAP_CELLS) {
    const v = (st.mapping as Obj)[c]
    mapping[c] = Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : []
  }
  const c = isObj(runs['보수']) ? runs['보수'] : {}
  const o = isObj(runs['낙관']) ? runs['낙관'] : {}
  return {
    run_id: summary.run_id,
    created_at: summary.generatedAt,
    host_id: hostId,
    code_hash: summary.codeHash,
    period_from: String(p[0]),
    period_to: String(p[1]),
    start_equity: eq,
    settings_sha256: st.sha256,
    virtual: st.virtual === true,
    mapping,
    drift_warning: summary.driftWarning === true,
    cons_total: fin(c.total),
    cons_mdd: fin(c.mdd),
    cons_exposure: exposureOf(c.exposure),
    cons_trades: isObj(c.trades) ? fin(c.trades.n) : null,
    opt_total: fin(o.total),
    opt_mdd: fin(o.mdd),
    opt_exposure: exposureOf(o.exposure),
    trip_days: isObj(c.dailyLoss) ? fin(c.dailyLoss.tripDays) : null,
    summary,
  }
}

/** 원격 응답·오류 문구가 "테이블 없음(0037 미적용)" 인가 — 404 · PGRST205(스키마 캐시에 없음) · 42P01(relation 없음). */
export function isNoTable(status: number | null, body: string): boolean {
  return status === 404 || /PGRST205|42P01/.test(body)
}

/** R8-3 — POST 응답 분류(순수). */
export function classifyPost(status: number, body: string): StoreResult {
  if (status >= 200 && status < 300) return { status: 'SENT', detail: null }
  if (isNoTable(status, body)) return { status: 'NO_TABLE', detail: NO_TABLE_TEXT }
  return { status: 'FAILED', detail: `HTTP ${status} ${body.slice(0, 200)}` }
}

export const NOT_CONFIGURED_TEXT = 'Supabase 미설정 — 결과는 이 PC 의 로컬 파일에만 남는다(.env 의 SUPABASE_URL·SUPABASE_SERVICE_ROLE_KEY).'
export const NO_TABLE_TEXT = '결과 테이블 없음(스키마 미적용) — 새 빌드로 데몬을 한 번 기동하면 스키마가 적용된다. 그때까지 로컬에만 남는다.'

/** R8-2 — 1행 POST(멱등: 같은 run_id 재전송은 무시). 던지지 않는다. */
export async function postRow(dataRoot: string, row: BacktestRow): Promise<StoreResult> {
  const cfg = readConfig(dataRoot)
  if (!cfg) return { status: 'NOT_CONFIGURED', detail: NOT_CONFIGURED_TEXT }
  try {
    const res = await fetch(`${cfg.url}/rest/v1/${TABLE}?on_conflict=run_id`, {
      method: 'POST',
      headers: {
        apikey: cfg.key,
        authorization: `Bearer ${cfg.key}`,
        'content-type': 'application/json',
        // 같은 run_id 가 이미 있으면 아무것도 하지 않는다 — [미전송 보내기] 를 몇 번 눌러도 행 1개(R8-2 · daemon_commands 선례)
        prefer: 'return=minimal,resolution=ignore-duplicates',
      },
      body: JSON.stringify(row),
      // 응답 없는 서버가 IPC 를 영구 점유하지 않게(새 아웃바운드 fetch 규약)
      signal: AbortSignal.timeout(POST_TIMEOUT_MS),
    })
    const body = res.ok ? '' : await res.text().catch(() => '')
    const r = classifyPost(res.status, body)
    return r.detail ? { ...r, detail: scrubKey(r.detail, cfg.key) } : r
  } catch (e) {
    const err = e as { name?: string; message?: string }
    const msg = err?.name === 'TimeoutError' ? `타임아웃 ${POST_TIMEOUT_MS}ms` : (err?.message ?? String(e))
    return { status: 'FAILED', detail: scrubKey(msg, cfg.key) }
  }
}

/** 원격 목록 행 — 스칼라 + 규칙 별칭(`core_mode` · 없으면 null = 현행 규칙). */
export type RemoteListRow = BacktestRow & { core_mode?: string | null; core_pct?: unknown }

/** 요약의 규칙 표식(`experiment.coreMode`) — 없으면 null(현행 규칙). 로컬 목록이 원격 별칭과 같은 값을 낸다. */
export function coreModeOf(summary: unknown): string | null {
  const e = isObj(summary) && isObj(summary.experiment) ? summary.experiment : null
  return e && typeof e.coreMode === 'string' ? e.coreMode : null
}

/** 후보 EJ — 요약의 월간 보유 비중(`settings.values.core_pct` · 러너가 실제로 쓴 값) — 0~100 정수가 아니면 null(옛 요약·손상 = 표기 없음). 원격 별칭도 이 함수로 거른다. */
export function corePctOf(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100 ? v : null
}
export const corePctOfSummary = (summary: unknown): number | null =>
  corePctOf(isObj(summary) && isObj(summary.settings) && isObj(summary.settings.values) ? summary.settings.values.core_pct : null)

/** R8-4 — 원격 목록(스칼라만 · 최신순 500). 실패는 분류해 돌려준다(던지지 않는다). */
export async function listRemote(dataRoot: string): Promise<{ rows: RemoteListRow[] } | StoreResult> {
  if (!readConfig(dataRoot)) return { status: 'NOT_CONFIGURED', detail: NOT_CONFIGURED_TEXT }
  // 후보 EF 후속 — 규칙(`summary.experiment.coreMode`)은 컬럼이 아니라 JSON 경로 별칭으로 읽는다(스키마 변경 0 · ⛔ BacktestRow 에 넣지 마라 — POST 가 모르는 컬럼으로 거부된다)
  const r = await selectRows<RemoteListRow>(dataRoot, TABLE, `select=${SCALAR_COLUMNS.join(',')},core_pct:summary->settings->values->core_pct,core_mode:summary->experiment->>coreMode&order=created_at.desc&limit=${LIST_LIMIT}`)
  if (r.rows) return { rows: r.rows.filter((x) => isObj(x) && isRunId(x.run_id)) }
  const msg = r.error ?? ''
  const m = /^HTTP (\d+)/.exec(msg)
  if (isNoTable(m ? Number(m[1]) : null, msg)) return { status: 'NO_TABLE', detail: NO_TABLE_TEXT }
  return { status: 'FAILED', detail: msg }
}

/** R8-5 — 원격 1행의 `summary`. */
export async function readRemoteSummary(dataRoot: string, runId: string): Promise<{ summary: unknown } | StoreResult> {
  if (!isRunId(runId)) return { status: 'FAILED', detail: `run_id 형식 오류 (${String(runId).slice(0, 60)})` }
  if (!readConfig(dataRoot)) return { status: 'NOT_CONFIGURED', detail: NOT_CONFIGURED_TEXT }
  const r = await selectRows<{ summary: unknown }>(dataRoot, TABLE, `select=summary&run_id=eq.${encodeURIComponent(runId)}`)
  if (r.rows && r.rows.length === 1) return { summary: r.rows[0].summary }
  if (r.rows) return { status: 'FAILED', detail: `원격에 행 없음 (${runId})` }
  const msg = r.error ?? ''
  return isNoTable(/^HTTP 404/.test(msg) ? 404 : null, msg) ? { status: 'NO_TABLE', detail: NO_TABLE_TEXT } : { status: 'FAILED', detail: msg }
}

// ---------------------------------------------------------------------------
// 로컬 원본 (읽기만)
// ---------------------------------------------------------------------------
export function resultsDir(dataRoot: string): string {
  return join(dataRoot, 'backtest-results')
}

export type LocalSummary = { runId: string; summary: Obj } | { runId: null; file: string; unreadable: true }

/** R4-5 — 로컬 요약 전부. 판독 실패 파일은 "판독 불가" 1건(⛔ 지우지 않는다). 폴더 없음 = []. */
export function listLocal(dataRoot: string): LocalSummary[] {
  let files: string[]
  try {
    files = readdirSync(resultsDir(dataRoot)).filter((f) => f.endsWith('.json'))
  } catch {
    return []
  }
  const out: LocalSummary[] = []
  for (const file of files.sort().reverse()) {
    try {
      const j = JSON.parse(readFileSync(join(resultsDir(dataRoot), file), 'utf8')) as unknown
      if (isObj(j) && isRunId(j.run_id) && `${j.run_id}.json` === file) out.push({ runId: j.run_id, summary: j })
      else out.push({ runId: null, file, unreadable: true })
    } catch {
      out.push({ runId: null, file, unreadable: true })
    }
  }
  return out
}

export function readLocalSummary(dataRoot: string, runId: string): Obj | null {
  if (!isRunId(runId)) return null
  try {
    const j = JSON.parse(readFileSync(join(resultsDir(dataRoot), `${runId}.json`), 'utf8')) as unknown
    return isObj(j) && j.run_id === runId ? j : null
  } catch {
    return null
  }
}

/**
 * R8-6 — 이 PC 의 host-id(데몬 하트비트와 같은 값 · `engine/hostGuard.mjs::hostIdPath` 와 같은 경로).
 * **읽기만** — 없음·형식 오류 = null(⛔ 생성·수정 금지 · 소유자는 hostGuard). ESM 모듈이라 경로 1줄을 옮겨 둔다.
 */
export function readHostId(env: NodeJS.ProcessEnv = process.env): string | null {
  try {
    const v = readFileSync(join(env.LOCALAPPDATA || homedir(), 'StockDaemonHost', 'host-id'), 'utf8').trim()
    return UUID_RE.test(v) ? v : null
  } catch {
    return null
  }
}
