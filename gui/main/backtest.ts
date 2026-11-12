/**
 * GUI 백테스트 탭의 main 쪽 (후보 DU R6·R7 · 스펙 docs/WORK-2026-11-12-du-gui-backtest-tab-spec.md §10 IPC 계약)
 *
 * 분석 전용 · 매매 무관. 하는 일: 러너(`ds-account-run.mjs --single`·`--coverage`)와 KRX 재수집(`l-backtest.mjs --fetch`)을 spawn,
 * 결과를 `backtestStore.ts` 로 Supabase 에 1행 올리고 목록·상세를 돌려준다.
 *
 * 불변식:
 * - **기술적 상호 배제만**(R6-1 · Q2 사용자 판정) — 시각·데몬·브리핑·장후 패스에 따른 차단 0. 데몬이 살아 있으면 안내 1줄(차단 아님).
 *   ⛔ 시각 리터럴·`premarketRunning`·`postmarketRunning`·`STAGE_TIMES` 를 여기 들이지 마라(G-DU4).
 * - ⛔ **역방향 결합 금지**(R6-2) — `daemonControl`·`postmarket`·`premarket` 이 이 파일을 import 하지 않는다(G-DU5).
 *   유일한 결합 = 장후 원천 수집기(`backtestCollect.ts`)가 재수집 중이면 기다린다(분석끼리).
 * - 러너 자식은 **키 없이** 뜬다(`--env-file` 없음 · KIS·Supabase·텔레그램·KRX 자격 빈 문자열) → KIS 0(구조적 · G-DU3).
 *   재수집 자식만 `--env-file`(KRX 키) — `l-backtest.mjs` import 그래프에 KIS 0.
 * - 운영 `state/`·`.env` 쓰기 0 · `writeMapping*`·`writeStrategy` 호출 0(읽기 함수·상수만 · G-DU8).
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { ipcMain } from 'electron'

import { analysisBusy } from './analysisBusy'
import {
  listLocal,
  listRemote,
  MAP_CELLS,
  postRow,
  readHostId,
  readLocalSummary,
  readRemoteSummary,
  rowFromSummary,
  isRunId,
  type BacktestRow,
  type StoreResult,
  type StoreStatus,
} from './backtestStore'
import { run, tail } from './childProc'
import type { Roots } from './config'
import { daemonRunning } from './daemonControl'
import { isSet, readEnvText, valueOf } from './envFile'
import { DOWNTREND_ELIGIBLE_KEYS, readSettings, readStrategies } from './strategyFile'

/** R6-4 — U-2(🖧 company_pc 소요) 측정 전 상한. 클라우드 10년 실행 57초 · 3년 13초(2026-11-12). */
export const RUN_TIMEOUT_MS = 60 * 60_000
export const FETCH_TIMEOUT_MS = 40 * 60_000
const COVERAGE_TIMEOUT_MS = 2 * 60_000
/** Q7 — 1클릭 상한(작업 건수) · 하루 상한(장부 호출 수 · 쓰기 주체 l-backtest.mjs `DAILY_CALL_CAP` 과 같은 값) · 키 한도. */
export const CLICK_CAP = 2000
export const DAILY_CAP = 8000
export const KEY_DAILY_LIMIT = 10_000
export const EQUITIES = [10_000_000, 100_000_000] as const
export const DEFAULT_FROM = '2024-01-02'
export const CORE_KEY = 'core-monthly-factor'
const REGIME_OF_CELL: Record<(typeof MAP_CELLS)[number], string> = {
  uptrend_strategy_keys: 'UPTREND',
  sideways_strategy_keys: 'SIDEWAYS',
  correction_strategy_keys: 'CORRECTION',
  downtrend_strategy_keys: 'DOWNTREND',
}
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

// ---------------------------------------------------------------------------
// IPC 계약 — 렌더러(DU-3)는 이 타입과 preload `window.backtest` 만 본다. 스펙 §10 이 같은 내용을 갖는다.
// ⛔ 응답 객체에 `error` 키를 두지 마라 — 렌더러 `isIpcError`(`'error' in res`)가 정상 응답을 오류로 읽는다. 실패는 `ok:false` + `code`·`message`.
// ---------------------------------------------------------------------------
export type Cell = (typeof MAP_CELLS)[number]
export type MappingInput = Record<Cell, string[]>
export type GateReason = 'BUSY' | 'COLLECTING' | 'NO_KEY' | 'DAILY_CAP'
export type Notice = 'DAEMON_MEMORY'
export interface GateCtx {
  busy: boolean
  daemonAlive: boolean
  collecting: boolean
  krxKeySet: boolean
  /** 오늘(KST) 장부 호출 수 · 미지(원천 폴더 미확인) = null → 판정에서 빼고 수집기 자신의 상한이 막는다. */
  ledgerCalls: number | null
}
export type GateVerdict = { ok: true; notice: Notice | null } | { ok: false; reason: GateReason; message: string }

export interface CandidateKey {
  key: string
  displayName: string
  /** 운영에서 꺼짐(`active:false`) — 보이되 표시(R3-1). 고르면 가상 active:true 로 돈다. */
  opsInactive: boolean
}
export interface OptionsResult {
  candidates: Record<Cell, CandidateKey[]>
  /** 운영 매핑(초기값 · R3-2). 판독 실패 = null(탭은 "설정 판독 실패" 를 보이고 실행을 막는다 — 러너도 거부한다). */
  opsMapping: MappingInput | null
  defaults: { from: string; equity: number }
  equities: number[]
  krxKeySet: boolean
  daemonNotice: Notice | null
  /** 안내 문구(main 이 원천 · 렌더러는 사본을 두지 않는다). daemonNotice 가 null 이면 null. */
  daemonNoticeText: string | null
  busy: BusyState | null
  limits: { clickCap: number; dailyCap: number; keyDailyLimit: number }
  hostId: string | null
}
export interface Coverage {
  range: [string, string]
  checkedTo: string
  raw: { count: number; first: string | null; last: string | null }
  ext: { count: number; first: string | null; last: string | null }
  sourceRange: { raw: [string | null, string | null]; rawExt: [string | null, string | null] }
  /** 실제 원천 폴더(탭 머리 표시 · R2-4). */
  dir: string
}
export interface FetchEstimate {
  rawDays: number
  extDays: number
  /** raw 결측일 × 4 + ext 결측일 × 2 · 재시도 최악은 ×2. */
  calls: number
  callsWorst: number
  ledger: { date: string; calls: number } | null
  /** 이번 클릭 몫(작업 건수 상한 CLICK_CAP) · 남는 몫은 다음 클릭(또는 내일). */
  thisClick: number
  remainingAfter: number
}
export type CoverageResult = { ok: true; coverage: Coverage; estimate: FetchEstimate } | { ok: false; code: string; message: string }

export interface BusyState {
  kind: 'run' | 'fetch'
  startedAt: string
  elapsedMs: number
  /** 자식 stdout 마지막 줄(`scrub` 통과) — 진행 표시. */
  lastLine: string | null
}
export interface StatusResult {
  busy: BusyState | null
  daemonNotice: Notice | null
  daemonNoticeText: string | null
  ledger: { date: string; calls: number } | null
}
export type RunFailCode =
  | 'BUSY' | 'BAD_INPUT' | 'BT_MISSING' | 'RANGE_START' | 'RANGE_END' | 'BAD_PATCH' | 'NO_SECTOR_MASTER' | 'BAD_EQUITY' | 'BAD_RANGE'
  | 'NO_SOURCE' | 'ERROR' | 'CANCELLED' | 'TIMEOUT' | 'EXIT'
export type RunResult =
  | { ok: true; runId: string; notice: Notice | null; store: StoreResult }
  | { ok: false; code: RunFailCode; message: string; missing?: Coverage; tail?: string[] }
export interface FetchDone {
  ok: number
  failed: number
  calls: number
  stopped: null | 'max' | 'daily-cap'
  remaining: number
}
export type FetchResult =
  | { ok: true; raw: FetchDone | null; ext: FetchDone | null; coverage: Coverage | null }
  | { ok: false; code: GateReason | 'BAD_INPUT' | 'NOTHING_MISSING' | 'CANCELLED' | 'TIMEOUT' | 'EXIT' | 'COVERAGE_FAILED'; message: string; raw?: FetchDone | null; ext?: FetchDone | null; tail?: string[] }

export interface ListItem {
  runId: string
  /** remote = Supabase 행 · local = 이 PC 의 로컬 파일만(원격에 없음 = 미전송 또는 원격 판독 실패). */
  source: 'remote' | 'local'
  /** 미전송인가 — 원격 판독 실패면 모름(null). */
  pending: boolean | null
  thisPc: boolean
  /** 같은 입력(설정·기간·자금·코드) 묶음 키 = run_id 의 해시 8자. */
  inputHash: string
  row: Omit<BacktestRow, 'summary'>
}
export interface ListResult {
  items: ListItem[]
  unreadable: string[]
  /** 원격 상태 — SENT 는 "원격 읽음" 의 뜻으로 재사용(목록 문맥). */
  remote: StoreResult
  pendingCount: number
}
export type DetailResult = { ok: true; source: 'remote' | 'local'; summary: unknown } | { ok: false; code: StoreStatus | 'BAD_INPUT' | 'NOT_FOUND'; message: string }
export interface SendPendingResult {
  sent: number
  total: number
  /** 첫 실패에서 멈춘다(설정 없음·테이블 없음은 나머지도 같다). */
  stoppedAt: StoreResult | null
}

// ---------------------------------------------------------------------------
// 배제 판정 (순수 · R6-1 · 순서가 규칙의 일부)
// ---------------------------------------------------------------------------
export function evaluateBacktestGate(kind: 'run' | 'fetch', ctx: GateCtx): GateVerdict {
  if (ctx.busy) return { ok: false, reason: 'BUSY', message: '백테스트 또는 KRX 에서 받기가 이미 실행 중이다 — 끝나거나 취소한 뒤 다시 누른다.' }
  if (kind === 'run') return { ok: true, notice: ctx.daemonAlive ? 'DAEMON_MEMORY' : null }
  if (ctx.collecting) return { ok: false, reason: 'COLLECTING', message: '장후 원천 수집기가 실행 중이다 — 같은 원천 파일을 쓰므로 끝난 뒤 다시 누른다.' }
  if (!ctx.krxKeySet) return { ok: false, reason: 'NO_KEY', message: 'KRX_API_KEY 미설정 — 설정 탭에서 KRX 인증키를 넣어야 [KRX 에서 받기] 를 쓸 수 있다.' }
  if (ctx.ledgerCalls !== null && ctx.ledgerCalls >= DAILY_CAP) return { ok: false, reason: 'DAILY_CAP', message: `오늘 KRX 호출 ${ctx.ledgerCalls}건 — 하루 상한 ${DAILY_CAP}건에 닿았다. 내일 다시 누른다.` }
  return { ok: true, notice: null }
}

/** 응답에 싣는 안내(코드 + 문구) — 렌더러가 문구 사본을 두지 않게(리뷰 권고). */
export function noticeOf(daemonAlive: boolean): { daemonNotice: Notice | null; daemonNoticeText: string | null } {
  return daemonAlive ? { daemonNotice: 'DAEMON_MEMORY', daemonNoticeText: NOTICE_TEXT.DAEMON_MEMORY } : { daemonNotice: null, daemonNoticeText: null }
}

export const NOTICE_TEXT: Record<Notice, string> = {
  DAEMON_MEMORY: '데몬 가동 중 — 백테스트가 메모리를 많이 쓴다(최대 약 4~8GB) · 실행 여부는 사용자 판단(차단 아님).',
}

/** R5-2 — 확인 창 수치(순수). */
export function estimateFetch(cov: Coverage, ledger: { date: string; calls: number } | null): FetchEstimate {
  const calls = cov.raw.count * 4 + cov.ext.count * 2
  // 작업 1건 = 정상 호출 1건(재시도는 최악 ×2) — 1클릭 상한은 작업 건수
  const thisClick = Math.min(calls, CLICK_CAP)
  return { rawDays: cov.raw.count, extDays: cov.ext.count, calls, callsWorst: calls * 2, ledger, thisClick, remainingAfter: calls - thisClick }
}

/** 마지막 마커 줄(BT_* · FETCH_DONE) — 마지막 줄이 아니어도 마지막 마커를 찾는다(Windows 파이프에서 console.log 가 마커 뒤에 올 수 있다). */
export function lastMarker(stdout: string, prefix: RegExp): string | null {
  const lines = stdout.split(/\r?\n/).filter((l) => prefix.test(l))
  return lines.length ? lines[lines.length - 1] : null
}

/** R6-5 — 러너 종료 → 결과(순수). */
export function parseRunExit(r: { code: number | null; stdout: string; stderr: string }, cancelled: boolean): { runId: string } | Extract<RunResult, { ok: false }> {
  const m = lastMarker(r.stdout, /^BT_(RESULT|MISSING|FAILED) /)
  if (m?.startsWith('BT_RESULT ') && r.code === 0) {
    const id = m.slice('BT_RESULT '.length).trim()
    if (isRunId(id)) return { runId: id }
  }
  if (m?.startsWith('BT_MISSING ')) {
    let missing: Coverage | undefined
    try {
      missing = JSON.parse(m.slice('BT_MISSING '.length)) as Coverage
    } catch {
      missing = undefined
    }
    return { ok: false, code: 'BT_MISSING', message: '원천에 빠진 날이 있다 — [KRX 에서 받기] 로 채운 뒤 다시 실행한다.', missing }
  }
  if (m?.startsWith('BT_FAILED ')) {
    const rest = m.slice('BT_FAILED '.length)
    const sp = rest.indexOf(' ')
    const code = (sp < 0 ? rest : rest.slice(0, sp)) as RunFailCode
    const known: RunFailCode[] = ['RANGE_START', 'RANGE_END', 'BAD_PATCH', 'NO_SECTOR_MASTER', 'BAD_EQUITY', 'BAD_RANGE', 'NO_SOURCE', 'ERROR']
    return { ok: false, code: known.includes(code) ? code : 'ERROR', message: sp < 0 ? code : rest.slice(sp + 1), tail: tail(`${r.stderr}\n${r.stdout}`) }
  }
  if (r.code === null) return cancelled ? { ok: false, code: 'CANCELLED', message: '취소했다 — 결과 파일·행 없음.' } : { ok: false, code: 'TIMEOUT', message: `시간 초과(${RUN_TIMEOUT_MS / 60_000}분) — 결과 파일·행 없음.` }
  return { ok: false, code: 'EXIT', message: `exit ${r.code}`, tail: tail(`${r.stderr}\n${r.stdout}`) }
}

export function parseFetchDone(stdout: string): FetchDone | null {
  const m = lastMarker(stdout, /^FETCH_DONE /)
  if (!m) return null
  try {
    const j = JSON.parse(m.slice('FETCH_DONE '.length)) as FetchDone
    return Number.isInteger(j.ok) && Number.isInteger(j.failed) && Number.isInteger(j.calls) && Number.isInteger(j.remaining) ? j : null
  } catch {
    return null
  }
}

/** 입력 검증(렌더러는 신뢰 경계 밖). 통과 = null. */
export function validateRunInput(i: unknown): string | null {
  const o = i as { mapping?: unknown; from?: unknown; to?: unknown; equity?: unknown } | null
  if (!o || typeof o !== 'object') return '입력 없음'
  if (typeof o.from !== 'string' || !ISO_DATE.test(o.from) || typeof o.to !== 'string' || !ISO_DATE.test(o.to) || o.from > o.to) return `기간 형식 오류 (from=${String(o.from)} · to=${String(o.to)})`
  if (!EQUITIES.includes(o.equity as (typeof EQUITIES)[number])) return `시작 자금은 1,000만·1억 중 하나 (받은 값 ${String(o.equity)})`
  const m = o.mapping as Record<string, unknown> | null
  if (!m || typeof m !== 'object') return '매핑 없음'
  for (const c of MAP_CELLS) {
    const v = m[c]
    if (!Array.isArray(v) || v.some((k) => typeof k !== 'string')) return `매핑 형식 오류 (${c})`
  }
  if (Object.keys(m).some((k) => !(MAP_CELLS as readonly string[]).includes(k))) return '매핑에 알 수 없는 칸'
  return null
}

/** R2-2·R3-3 — 운영 매핑과 같으면 패치 없음(virtual:false) · 다르면 4칸 + 선택 키 active:true. */
export function patchFor(mapping: MappingInput, ops: MappingInput | null): string | null {
  const same = ops !== null && MAP_CELLS.every((c) => JSON.stringify(mapping[c]) === JSON.stringify(ops[c]))
  if (same) return null
  const keys = [...new Set(MAP_CELLS.flatMap((c) => mapping[c]))]
  return JSON.stringify({ settings: Object.fromEntries(MAP_CELLS.map((c) => [c, mapping[c]])), strategies: Object.fromEntries(keys.map((k) => [k, { active: true }])) })
}

// ---------------------------------------------------------------------------
// 실행 슬롯 (1개 · 백테스트·재수집 공용 — R6-1 표)
// ---------------------------------------------------------------------------
let slot: { kind: 'run' | 'fetch'; startedAt: number; lastLine: string | null; ctrl: AbortController; cancelled: boolean } | null = null
function busyState(): BusyState | null {
  return slot ? { kind: slot.kind, startedAt: new Date(slot.startedAt).toISOString(), elapsedMs: Date.now() - slot.startedAt, lastLine: slot.lastLine } : null
}

function envText(dataRoot: string): string | null {
  try {
    return readEnvText(dataRoot)
  } catch {
    return null
  }
}

/** 마지막 커버리지에서 안 원천 폴더(장부 위치) — 해석 사본을 두지 않고 러너의 답을 쓴다. */
let lastDir: string | null = null
const kstToday = (now = new Date()) => new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10)
/** 장부 판독(표시·게이트 전용 · 쓰기 0). 날짜가 오늘이 아니면 0 · 폴더 미지 = null. */
export function readLedger(dir: string | null, now = new Date()): { date: string; calls: number } | null {
  if (!dir) return null
  const today = kstToday(now)
  try {
    const j = JSON.parse(readFileSync(join(dir, 'krx-fetch-ledger.json'), 'utf8')) as { date?: unknown; calls?: unknown }
    return j.date === today && Number.isInteger(j.calls) ? { date: today, calls: j.calls as number } : { date: today, calls: 0 }
  } catch {
    return { date: today, calls: 0 }
  }
}

/** R2-4 — `.env` 의 그 키만 읽어 자식 env 로(없으면 넣지 않는다 — 러너의 bt-paths 우선순위가 정한다). */
function dataDirEnv(text: string | null): Record<string, string> {
  const v = text ? valueOf(text, 'BACKTEST_DATA_DIR') : null
  return v ? { BACKTEST_DATA_DIR: v.trim() } : {}
}

/** R6-3 — 러너 자식 env. ⛔ `--env-file` 금지 · 자격 전부 빈 문자열(셸에서 내보낸 값이 상속되지 않게). */
export function runnerEnv(roots: Roots, text: string | null): Record<string, string> {
  return {
    ELECTRON_RUN_AS_NODE: '1',
    STOCK_ROOT: roots.data,
    TRADING_MODE: 'paper',
    KIS_APP_KEY: '',
    KIS_APP_SECRET: '',
    SUPABASE_SERVICE_ROLE_KEY: '',
    TELEGRAM_BOT_TOKEN: '',
    KRX_API_KEY: '',
    DART_API_KEY: '',
    ...dataDirEnv(text),
  }
}
export function runnerArgs(roots: Roots, extra: string[]): string[] {
  // U-1: Electron 33 은 이 인자를 받지만 힙 상한은 4096MB 다(포인터 압축) — 클라우드 10년 실행이 그 안에서 끝났다(2026-11-12).
  return ['--max-old-space-size=8192', resolve(roots.repo, 'scripts', 'analysis', 'ds-account-run.mjs'), ...extra]
}

/** BT_COVERAGE 모양 검증 — 렌더러가 직접 읽는 칸이 빠지면 화면이 TypeError 로 죽는다(ErrorBoundary 0 = START 경로 상실). */
export function isCoverage(x: unknown): x is Coverage {
  const o = x as Coverage | null
  const day = (v: unknown) => v === null || (typeof v === 'string' && ISO_DATE.test(v))
  const days = (d: unknown) => {
    const q = d as Coverage['raw'] | null
    return !!q && typeof q === 'object' && Number.isInteger(q.count) && q.count >= 0 && day(q.first) && day(q.last)
  }
  const pair = (p: unknown) => Array.isArray(p) && p.length === 2 && p.every(day)
  return (
    !!o && typeof o === 'object' && Array.isArray(o.range) && o.range.length === 2 && o.range.every((v) => typeof v === 'string' && ISO_DATE.test(v)) &&
    typeof o.checkedTo === 'string' && ISO_DATE.test(o.checkedTo) && days(o.raw) && days(o.ext) &&
    !!o.sourceRange && typeof o.sourceRange === 'object' && pair(o.sourceRange.raw) && pair(o.sourceRange.rawExt) && typeof o.dir === 'string'
  )
}

async function runCoverage(roots: Roots, from: string, to: string): Promise<CoverageResult> {
  const text = envText(roots.data)
  const r = await run(process.execPath, runnerArgs(roots, ['--coverage', '--from', from, '--to', to]), roots.repo, COVERAGE_TIMEOUT_MS, runnerEnv(roots, text))
  const m = lastMarker(r.stdout, /^BT_(COVERAGE|FAILED) /)
  if (m?.startsWith('BT_COVERAGE ')) {
    try {
      const coverage: unknown = JSON.parse(m.slice('BT_COVERAGE '.length))
      if (!isCoverage(coverage)) return { ok: false, code: 'BAD_COVERAGE', message: `커버리지 응답 모양 오류 — ${m.slice(0, 200)}` }
      lastDir = coverage.dir
      return { ok: true, coverage, estimate: estimateFetch(coverage, readLedger(lastDir)) }
    } catch {
      /* 아래 */
    }
  }
  if (m?.startsWith('BT_FAILED ')) return { ok: false, code: m.split(' ')[1] ?? 'ERROR', message: m.split(' ').slice(2).join(' ') }
  return { ok: false, code: 'EXIT', message: `exit ${r.code} · ${tail(`${r.stderr}\n${r.stdout}`, 3).join(' / ')}` }
}

function optionsOf(roots: Roots): OptionsResult {
  const sf = readStrategies(roots.data)
  const st = readSettings(roots.data)
  const rows = sf ? Object.values(sf.strategies) : []
  const cand = (pred: (r: (typeof rows)[number]) => boolean): CandidateKey[] =>
    rows.filter((r) => r && typeof r.strategy_key === 'string' && Array.isArray(r.allowed_regimes) && pred(r)).map((r) => ({ key: r.strategy_key, displayName: typeof r.display_name === 'string' ? r.display_name : r.strategy_key, opsInactive: r.active === false }))
  const candidates = {} as Record<Cell, CandidateKey[]>
  for (const c of MAP_CELLS) {
    const regime = REGIME_OF_CELL[c]
    candidates[c] =
      regime === 'DOWNTREND'
        ? cand((r) => DOWNTREND_ELIGIBLE_KEYS.includes(r.strategy_key) && r.allowed_regimes.length === 1 && r.allowed_regimes[0] === 'DOWNTREND')
        : cand((r) => r.allowed_regimes.includes(regime) && r.strategy_key !== CORE_KEY && !DOWNTREND_ELIGIBLE_KEYS.includes(r.strategy_key))
  }
  let opsMapping: MappingInput | null = null
  if (st) {
    const s = st.settings as unknown as Record<string, unknown>
    const arr = (v: unknown) => (Array.isArray(v) && v.every((k) => typeof k === 'string') ? (v as string[]) : null)
    const cells = MAP_CELLS.map((c) => [c, c === 'downtrend_strategy_keys' ? (s[c] === undefined ? [] : arr(s[c])) : arr(s[c])] as const)
    if (cells.every(([, v]) => v !== null)) opsMapping = Object.fromEntries(cells) as MappingInput
  }
  const text = envText(roots.data)
  return {
    candidates,
    opsMapping,
    defaults: { from: DEFAULT_FROM, equity: 100_000_000 },
    equities: [...EQUITIES],
    krxKeySet: text ? isSet(text, 'KRX_API_KEY') : false,
    ...noticeOf(daemonRunning(roots.data)),
    busy: busyState(),
    limits: { clickCap: CLICK_CAP, dailyCap: DAILY_CAP, keyDailyLimit: KEY_DAILY_LIMIT },
    hostId: readHostId(),
  }
}

async function runBacktest(roots: Roots, input: unknown): Promise<RunResult> {
  const bad = validateRunInput(input)
  if (bad) return { ok: false, code: 'BAD_INPUT', message: bad }
  const { mapping, from, to, equity } = input as { mapping: MappingInput; from: string; to: string; equity: number }
  const gate = evaluateBacktestGate('run', { busy: slot !== null, daemonAlive: daemonRunning(roots.data), collecting: analysisBusy.collect, krxKeySet: true, ledgerCalls: null })
  if (!gate.ok) return { ok: false, code: 'BUSY', message: gate.message }
  const text = envText(roots.data)
  const args = ['--single', '--equity', String(equity), '--from', from, '--to', to]
  const patch = patchFor(mapping, optionsOf(roots).opsMapping)
  if (patch) args.push('--settings-patch', patch)
  // R2-3 — 일일 손실 env 는 `.env` 의 그 키만(없으면 생략 = 러너 기본 −5 · daemon.mjs 와 같은 판독)
  const dl = text ? valueOf(text, 'MAX_DAILY_LOSS_PCT') : null
  if (dl !== null) args.push('--env-daily-loss', dl.trim())
  const ctrl = new AbortController()
  slot = { kind: 'run', startedAt: Date.now(), lastLine: null, ctrl, cancelled: false }
  const mine = slot
  try {
    const r = await run(process.execPath, runnerArgs(roots, args), roots.repo, RUN_TIMEOUT_MS, runnerEnv(roots, text), { dataRoot: roots.data, name: 'backtest-run' }, {
      signal: ctrl.signal,
      onStdout: (l) => {
        mine.lastLine = l
      },
    })
    const parsed = parseRunExit(r, mine.cancelled)
    if (!('runId' in parsed)) return parsed
    const summary = readLocalSummary(roots.data, parsed.runId)
    const row = summary ? rowFromSummary(summary, readHostId()) : null
    const store: StoreResult = row ? await postRow(roots.data, row) : { status: 'FAILED', detail: `로컬 요약 판독 실패 (${parsed.runId})` }
    return { ok: true, runId: parsed.runId, notice: gate.notice, store }
  } finally {
    slot = null
  }
}

async function fetchSource(roots: Roots, input: unknown): Promise<FetchResult> {
  const o = input as { from?: unknown; to?: unknown } | null
  if (!o || typeof o.from !== 'string' || typeof o.to !== 'string' || !ISO_DATE.test(o.from) || !ISO_DATE.test(o.to) || o.from > o.to) return { ok: false, code: 'BAD_INPUT', message: '기간 형식 오류' }
  const text = envText(roots.data)
  const ctx = (): GateCtx => ({ busy: slot !== null, daemonAlive: daemonRunning(roots.data), collecting: analysisBusy.collect, krxKeySet: text ? isSet(text, 'KRX_API_KEY') : false, ledgerCalls: readLedger(lastDir)?.calls ?? null })
  const g0 = evaluateBacktestGate('fetch', ctx())
  if (!g0.ok) return { ok: false, code: g0.reason, message: g0.message }
  const ctrl = new AbortController()
  slot = { kind: 'fetch', startedAt: Date.now(), lastLine: '결측 확인 중', ctrl, cancelled: false }
  // 장후 수집기(`backtestCollect.ts`)가 읽는다 — 받는 중이면 그쪽이 기다린다(같은 raw/ 파일 · 같은 .tmp 이름 · KRX 한도 공유). 슬롯과 같은 자리에서 켜고 끈다.
  analysisBusy.backtestFetch = true
  const mine = slot
  let raw: FetchDone | null = null
  let ext: FetchDone | null = null
  try {
    // 대상 = [loadFrom(from), min(to, 직전 거래일)] 의 결측일만 — 범위·결측의 원천은 러너 `--coverage` 1벌(R5-1 · 사본 0)
    const cov = await runCoverage(roots, o.from, o.to)
    if (!cov.ok) return { ok: false, code: 'COVERAGE_FAILED', message: `${cov.code} ${cov.message}` }
    const g1 = evaluateBacktestGate('fetch', { ...ctx(), busy: false }) // 장부 위치를 이제 안다 — DAILY_CAP 재판정
    if (!g1.ok) return { ok: false, code: g1.reason, message: g1.message }
    const c = cov.coverage
    if (c.raw.count + c.ext.count === 0) return { ok: false, code: 'NOTHING_MISSING', message: '이 기간에 빠진 날이 없다.' }
    const span = ['--from', c.range[0].replaceAll('-', ''), '--to', c.checkedTo.replaceAll('-', '')]
    const child = async (extFlag: boolean, max: number) => {
      const r = await run(
        process.execPath,
        [`--env-file=${resolve(roots.data, '.env')}`, resolve(roots.repo, 'scripts', 'analysis', 'l-backtest.mjs'), '--fetch', ...(extFlag ? ['--ext'] : []), ...span, '--max', String(max)],
        roots.repo,
        FETCH_TIMEOUT_MS,
        { ELECTRON_RUN_AS_NODE: '1', STOCK_ROOT: roots.data, TRADING_MODE: 'paper', ...dataDirEnv(text) },
        { dataRoot: roots.data, name: 'backtest-fetch' },
        { signal: ctrl.signal, onStdout: (l) => (mine.lastLine = `${extFlag ? 'raw-ext' : 'raw'} · ${l}`) },
      )
      return { r, done: parseFetchDone(r.stdout) }
    }
    // 순서 = raw → ext(ext 결측은 raw 가 있어야 판정된다 · `EXT` 가 모듈 전역이라 자식 2회 · P8)
    const a = await child(false, CLICK_CAP)
    raw = a.done
    if (!raw) return failOf(a.r, mine.cancelled, raw, ext)
    const left = CLICK_CAP - raw.calls
    if (raw.stopped !== 'daily-cap' && left > 0) {
      const b = await child(true, left)
      ext = b.done
      if (!ext) return failOf(b.r, mine.cancelled, raw, ext)
    }
    const after = await runCoverage(roots, o.from, o.to)
    return { ok: true, raw, ext, coverage: after.ok ? after.coverage : null }
  } finally {
    slot = null
    analysisBusy.backtestFetch = false
  }
}

function failOf(r: { code: number | null; stdout: string; stderr: string }, cancelled: boolean, raw: FetchDone | null, ext: FetchDone | null): FetchResult {
  const t = tail(`${r.stderr}\n${r.stdout}`)
  if (r.code === null) return cancelled ? { ok: false, code: 'CANCELLED', message: '중단했다 — 받은 파일은 온전히 남는다(같은 버튼으로 이어 받는다).', raw, ext, tail: t } : { ok: false, code: 'TIMEOUT', message: `시간 초과(${FETCH_TIMEOUT_MS / 60_000}분) — 받은 파일은 남는다.`, raw, ext, tail: t }
  return { ok: false, code: 'EXIT', message: `exit ${r.code}`, raw, ext, tail: t }
}

function cancel(): { cancelled: boolean } {
  if (!slot) return { cancelled: false }
  slot.cancelled = true
  slot.ctrl.abort()
  return { cancelled: true }
}

async function listRuns(roots: Roots): Promise<ListResult> {
  const hostId = readHostId()
  const local = listLocal(roots.data)
  const unreadable = local.filter((x): x is Extract<typeof x, { unreadable: true }> => x.runId === null).map((x) => x.file)
  const remote = await listRemote(roots.data)
  const items: ListItem[] = []
  const strip = (r: BacktestRow): Omit<BacktestRow, 'summary'> => {
    const { summary: _s, ...rest } = r
    void _s
    return rest
  }
  const hash = (id: string) => id.split('-')[1] ?? ''
  const seen = new Set<string>()
  if ('rows' in remote) {
    for (const r of remote.rows) {
      seen.add(r.run_id)
      items.push({ runId: r.run_id, source: 'remote', pending: false, thisPc: hostId !== null && r.host_id === hostId, inputHash: hash(r.run_id), row: r })
    }
  }
  let pendingCount = 0
  for (const l of local) {
    if (l.runId === null || seen.has(l.runId)) continue
    const row = rowFromSummary(l.summary, hostId)
    if (!row) {
      unreadable.push(`${l.runId}.json`)
      continue
    }
    const pending = 'rows' in remote ? true : null
    if (pending) pendingCount++
    items.push({ runId: l.runId, source: 'local', pending, thisPc: true, inputHash: hash(l.runId), row: strip(row) })
  }
  items.sort((a, b) => (a.row.created_at < b.row.created_at ? 1 : a.row.created_at > b.row.created_at ? -1 : 0))
  return { items, unreadable, remote: 'rows' in remote ? { status: 'SENT', detail: null } : remote, pendingCount }
}

async function detail(roots: Roots, input: unknown): Promise<DetailResult> {
  const o = input as { runId?: unknown; source?: unknown } | null
  if (!o || !isRunId(o.runId) || (o.source !== 'remote' && o.source !== 'local')) return { ok: false, code: 'BAD_INPUT', message: 'runId·source 형식 오류' }
  if (o.source === 'local') {
    const s = readLocalSummary(roots.data, o.runId)
    return s ? { ok: true, source: 'local', summary: s } : { ok: false, code: 'NOT_FOUND', message: `로컬 파일 없음·판독 불가 (${o.runId})` }
  }
  const r = await readRemoteSummary(roots.data, o.runId)
  return 'summary' in r ? { ok: true, source: 'remote', summary: r.summary } : { ok: false, code: r.status, message: r.detail ?? '' }
}

async function sendPending(roots: Roots): Promise<SendPendingResult> {
  const remote = await listRemote(roots.data)
  if (!('rows' in remote)) return { sent: 0, total: 0, stoppedAt: remote }
  const have = new Set(remote.rows.map((r) => r.run_id))
  const hostId = readHostId()
  const todo = listLocal(roots.data).filter((l): l is Extract<typeof l, { runId: string }> => l.runId !== null && !have.has(l.runId))
  let sent = 0
  for (const l of todo) {
    const row = rowFromSummary(l.summary, hostId)
    if (!row) continue
    const r = await postRow(roots.data, row)
    if (r.status !== 'SENT') return { sent, total: todo.length, stoppedAt: r }
    sent++
  }
  return { sent, total: todo.length, stoppedAt: null }
}

/** 채널 이름의 원천은 preload.ts `CHANNELS`(backtest*) — 같은 문자열. */
export function registerBacktest(roots: Roots): void {
  ipcMain.handle('backtest:options', () => optionsOf(roots))
  ipcMain.handle('backtest:status', (): StatusResult => ({ busy: busyState(), ...noticeOf(daemonRunning(roots.data)), ledger: readLedger(lastDir) }))
  ipcMain.handle('backtest:coverage', (_e, a: { from?: unknown; to?: unknown }) => {
    if (!a || typeof a.from !== 'string' || typeof a.to !== 'string' || !ISO_DATE.test(a.from) || !ISO_DATE.test(a.to)) return { ok: false, code: 'BAD_INPUT', message: '기간 형식 오류' }
    return runCoverage(roots, a.from, a.to)
  })
  ipcMain.handle('backtest:run', (_e, a: unknown) => runBacktest(roots, a))
  ipcMain.handle('backtest:fetch', (_e, a: unknown) => fetchSource(roots, a))
  ipcMain.handle('backtest:cancel', () => cancel())
  ipcMain.handle('backtest:list', () => listRuns(roots))
  ipcMain.handle('backtest:detail', (_e, a: unknown) => detail(roots, a))
  ipcMain.handle('backtest:send-pending', () => sendPending(roots))
}

/** 테스트 전용 내부 진입점(렌더러 없이 단위 호출 · DU-2 완료 조건 ①). ⛔ 매매 경로에서 쓰지 마라. */
export const __test = { runBacktest, fetchSource, cancel, listRuns, detail, sendPending, optionsOf, runCoverage }
