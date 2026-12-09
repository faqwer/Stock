/**
 * GUI 백테스트 탭의 main 쪽 (후보 DU R6·R7 · 스펙 docs/archive/WORK-2026-11-12-du-gui-backtest-tab-spec.md §10 IPC 계약)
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
import { execFile } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { freemem, totalmem } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

import { dialog, ipcMain } from 'electron'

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
  coreModeOf,
  corePctOf,
  corePctOfSummary,
  isRunId,
  type BacktestRow,
  type StoreResult,
  type StoreStatus,
} from './backtestStore'
import { dataDirEnv, invalidDirReason, MISSING_TEXT, readEnvTextOrNull, resolveSourceDir, SOURCE_NOTICE, writePickedDir, type SourceDirInfo } from './backtestSourceDir'
import { collectedDate, readCollectLast, type CollectLast } from './backtestCollect'
import { run, tail } from './childProc'
import type { Roots } from './config'
import { daemonRunning } from './daemonControl'
import { isSet, valueOf } from './envFile'
import { DOWNTREND_ELIGIBLE_KEYS, readSettings, readStrategies, validateCapital } from './strategyFile'

/** R6-4 — U-2(🖧 company_pc 소요) 측정 전 상한. 클라우드 10년 실행 57초 · 3년 13초(2026-11-12). */
export const RUN_TIMEOUT_MS = 60 * 60_000
export const FETCH_TIMEOUT_MS = 40 * 60_000
const COVERAGE_TIMEOUT_MS = 2 * 60_000
/** Q7 — 1클릭 상한(작업 건수) · 키 한도(약관 §8④). 하루 상한은 고정값이 아니라 `krxBudget`(§12 R5 개정 — 한도 − 운영 예약 − 장부). */
export const CLICK_CAP = 2000
export const KEY_DAILY_LIMIT = 10_000
/**
 * §12 R5 개정 — 같은 `KRX_API_KEY` 를 쓰는 **매매 경로** 호출자의 하루 최악치(코드 상한 · 2026-11-13 코드 실측).
 * ⛔ `engine/krx.mjs`·매매 경로 스크립트에 계수기를 심지 마라 — 그쪽은 고치지 않고 이 상수 1벌로 예약한다(스펙 §12 표).
 *  - leaderL1 700: `scripts/leader-l1.mjs::MAX_CALLS`(실행당 상한 · 재시도 포함) — 평소 2~4건이지만 최초·공백 백필(316거래일 × 2시장
 *    = 632 + 재시도)이 하루 몫을 그대로 쓴다. 드물어도 넣는다 — 빼면 그날 재수집이 L1 원천을 굶겨 **주간 판정이 생략**된다(매매 영향).
 *    재수집 쪽 대가는 하루 최대 700건 덜 받는 것뿐이다(옛 고정 상한 8,000 보다 여전히 크다).
 *  - sectorMap 24: `gui/main/sectorDaily.ts` 시도 상한 12 × `sector-map.mjs` 시도당 2건(종목·지수).
 *  - coreMonthly 1: 옛 월간 보유 시총 1건(발동일만 · 장후 1회 · 운영 스크립트는 EU ② 에서 삭제 · 백테스트 재현은 `scripts/analysis/coreSim.mjs`).
 *  수동 분석 프로브(`scripts/analysis/krx-probe` 등)는 사람이 직접 돌리는 개발 도구라 예약하지 않는다.
 */
export const KRX_OPS_RESERVE = { leaderL1: 700, sectorMap: 24, coreMonthly: 1 } as const
export const KRX_OPS_RESERVE_TOTAL = KRX_OPS_RESERVE.leaderL1 + KRX_OPS_RESERVE.sectorMap + KRX_OPS_RESERVE.coreMonthly
/** 장후 수집기(GUI 가 띄운다) — 오늘 아직 안 돌았을 때만 예약. 돈 뒤에는 실제 건수가 장부에 있다(`fetchOne` 이 센다).
 *  최악 = 최근 10거래일 × 5서비스(주식 4 + ETF · EK-1) × (1 + 재시도 1) — `collect-backtest-data.mjs` 의 KRX_DAYS·KRX_SVC·1회 재시도. */
export const COLLECT_KRX_RESERVE = 10 * 5 * 2
/**
 * 후보 EJ — 시작 자금(탭 입력 단위 만원) 허용 범위. 러너 `ds-account-run.mjs::isStartEquity`(BAD_EQUITY)와 같은 범위(G-EJ2 가 경계를 둘 다 잰다).
 * ⛔ 범위 밖을 clamp 하지 마라 — 사용자가 넣지 않은 금액으로 결과가 쌓인다(거부만).
 */
export const EQUITY_MAN = { min: 10, max: 1_000_000, default: 1_000 } as const
export const isEquityKRW = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v % 10_000 === 0 && v >= EQUITY_MAN.min * 10_000 && v <= EQUITY_MAN.max * 10_000
export const DEFAULT_FROM = '2024-01-02'
/**
 * 후보 EK-2 — 월간 보유 "바구니 + ETF" 의 ETF 선택지. 코드 원천은 러너 `ds-account-run.mjs::CORE_ETF_CODES`(BAD_CORE_ETF 가 최종 거부) —
 * 이 표는 화면 이름을 붙인 거울이고 G-EK2 가 코드 집합 일치를 잰다. ⛔ 이름 패턴으로 넓히지 마라(스펙 §6 · 운영규칙 4).
 */
export const CORE_ETF_CHOICES: readonly { code: string; name: string }[] = [
  { code: '069500', name: 'KODEX 200' },
  { code: '102110', name: 'TIGER 200' },
  { code: '148020', name: 'RISE 200' },
  { code: '105190', name: 'ACE 200' },
]
export const CORE_ETF_DEFAULT = '069500'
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
  /** 오늘 KRX 몫(`krxBudget`) · `run` 판정은 null(쓰지 않는다). 장부 손상 = `ledgerOk:false`·가용 0 → DAILY_CAP. */
  budget: KrxBudget | null
}
/** §12 R5 개정 — 재수집 가용분. 문구는 `budgetText`(main 원천). */
export interface KrxBudget {
  limit: number
  /** 운영 예약(매매 경로 상수 + 장후 수집기가 오늘 아직 안 돌았으면 그 몫). */
  reserve: number
  /** 오늘 장부(재수집 + 장후 수집기 실제 호출) · 손상이면 0(표시용 — 판정은 `ledgerOk`). */
  used: number
  /** 장부 판독 성공. false = 손상(파싱 불가·형식 위반) — 몫 미지라 가용 0(받지 않는다 · 0 으로 접지 않는다). */
  ledgerOk: boolean
  /** limit − reserve − used (0 아래는 0). */
  available: number
  text: string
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
  /** 후보 EJ — 시작 자금 입력 범위(만원) · 렌더러는 이 값으로 잠그고 main `validateRunInput` 이 최종 검증. */
  equityMan: { min: number; max: number }
  /** 후보 EJ — 운영 자금 배분(월간 보유 비중 입력의 기본값 · 판독 실패·손상 = null → 탭 잠금). */
  opsCapital: OpsCapital | null
  /** 후보 EK-2 — 월간 보유 ETF 선택지·기본값(main 원천 · 렌더러 사본 0). */
  coreEtf: { choices: readonly { code: string; name: string }[]; default: string }
  krxKeySet: boolean
  daemonNotice: Notice | null
  /** 안내 문구(main 이 원천 · 렌더러는 사본을 두지 않는다). daemonNotice 가 null 이면 null. */
  daemonNoticeText: string | null
  busy: BusyState | null
  limits: { clickCap: number; keyDailyLimit: number; opsReserve: number }
  hostId: string | null
  /** 원천 폴더 출처(§12) — 지정 / .env / 기본값 · 문구는 main 원천. */
  sourceDir: SourceDirInfo
  /** §12 리뷰 권고 2 — 장후 원천 수집기의 마지막 실행 결과(기록 없음 = null · 문구 `text` main 원천). */
  collectLast: CollectLast | null
  /** KRX 약관 안내 1줄(폴더 선택 근처에 늘 보인다). */
  sourceNotice: string
  /** 메모리 계획(§11 M-5) — 이번에 실행하면 쓸 실행기·힙 상한. 문구는 `text`(main 원천). */
  memory: MemoryInfo
}
export interface MemoryInfo {
  freeMB: number
  totalMB: number
  /** 이번 실행의 `--max-old-space-size`(MB) — 실행 중이면 그 실행에 쓴 값. */
  limitMB: number
  runner: 'node' | 'electron'
  nodeVersion: string
  /** M-3 — 실행 전 확인 대상인가(차단 아님 · `force:true` 로 실행). */
  low: boolean
  needMB: number
  text: string
}
export interface Coverage {
  range: [string, string]
  checkedTo: string
  raw: { count: number; first: string | null; last: string | null }
  ext: { count: number; first: string | null; last: string | null }
  /** EK-1 — ETF 원천(raw-etf/) 결측 · 표시·받기 대상일 뿐 실행 거부(BT_MISSING)에는 안 들어간다. */
  etf: { count: number; first: string | null; last: string | null }
  sourceRange: { raw: [string | null, string | null]; rawExt: [string | null, string | null] }
  /** 실제 원천 폴더(탭 머리 표시 · R2-4). */
  dir: string
}
export interface FetchEstimate {
  rawDays: number
  extDays: number
  etfDays: number
  /** raw 결측일 × 4 + ext 결측일 × 2 + etf 결측일 × 1 · 재시도 최악은 ×2. */
  calls: number
  callsWorst: number
  ledger: { date: string; calls: number } | null
  /** §12 R5 개정 — 오늘 KRX 몫(장부 손상 = `ledgerOk:false` · 가용 0). */
  budget: KrxBudget | null
  /** 이번 클릭 몫 = min(결측 호출, CLICK_CAP, 가용분) · 남는 몫은 다음 클릭(또는 내일). */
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
export type SourceDirResult = { ok: true; sourceDir: SourceDirInfo } | { ok: false; code: 'BUSY' | 'CANCELLED' | 'BAD_DIR' | 'WRITE_FAILED'; message: string }
export interface StatusResult {
  sourceDir: SourceDirInfo
  /** §12 R5 개정 — 오늘 KRX 몫(장부 손상 = `ledgerOk:false` · 가용 0). */
  budget: KrxBudget
  /** §12 리뷰 권고 2 — 장후 원천 수집기의 마지막 실행 결과. */
  collectLast: CollectLast | null
  memory: MemoryInfo
  busy: BusyState | null
  daemonNotice: Notice | null
  daemonNoticeText: string | null
  /** 오늘 장부(데이터 루트 `cache/krx-fetch-ledger.json`) · null = 손상(몫 미지). */
  ledger: { date: string; calls: number } | null
}
export type RunFailCode =
  | 'BUSY' | 'BAD_INPUT' | 'BT_MISSING' | 'RANGE_START' | 'RANGE_END' | 'BAD_PATCH' | 'NO_SECTOR_MASTER' | 'BAD_EQUITY' | 'BAD_RANGE'
  | 'NO_SOURCE' | 'ERROR' | 'CANCELLED' | 'TIMEOUT' | 'EXIT' | 'LOW_MEMORY' | 'MEMORY_ABORT' | 'SOURCE_DIR_MISSING'
export type RunResult =
  | { ok: true; runId: string; notice: Notice | null; store: StoreResult }
  | { ok: false; code: RunFailCode; message: string; missing?: Coverage; tail?: string[]; memory?: MemoryInfo }
export interface FetchDone {
  ok: number
  failed: number
  calls: number
  /** EK-1 — max-calls(실행 호출 상한) · rejected(키 거부·한도 초과 즉시 정지) · consecutive-fail(연속 실패 정지) — 받은 파일은 남는다. */
  stopped: null | 'max' | 'daily-cap' | 'max-calls' | 'rejected' | 'consecutive-fail'
  remaining: number
}
export type FetchResult =
  | { ok: true; raw: FetchDone | null; ext: FetchDone | null; etf: FetchDone | null; coverage: Coverage | null }
  | { ok: false; code: GateReason | 'BAD_INPUT' | 'NOTHING_MISSING' | 'CANCELLED' | 'TIMEOUT' | 'EXIT' | 'COVERAGE_FAILED'; message: string; raw?: FetchDone | null; ext?: FetchDone | null; etf?: FetchDone | null; tail?: string[] }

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
  /** 후보 EF 후속 — 규칙(`--core-mode` 값 · `v2` = EF 규칙) · null = DN-3 규칙. */
  coreMode: string | null
  /** 후보 EJ — 월간 보유 비중(요약 `settings.values.core_pct`) · 없음 = null. */
  corePct: number | null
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
  if (ctx.budget !== null && ctx.budget.available <= 0) return { ok: false, reason: 'DAILY_CAP', message: ctx.budget.ledgerOk ? `${ctx.budget.text} — 오늘 재수집 몫을 다 썼다. 내일 다시 누른다.` : ctx.budget.text }
  return { ok: true, notice: null }
}

/** §12 R5 개정 — 재수집 가용분(순수) = 키 한도 − 운영 예약 − 오늘 장부. 장부 판독은 호출부. */
export function krxBudget(used: number | null, collectorRanToday: boolean): KrxBudget {
  const reserve = KRX_OPS_RESERVE_TOTAL + (collectorRanToday ? 0 : COLLECT_KRX_RESERVE)
  const n = (v: number) => v.toLocaleString('ko-KR')
  // 손상(null·비정수·음수)은 0 으로 접지 않는다 — 몫 미지 = 받지 않는다(과소 집계의 대가가 그날 장후 leader-l1·core-monthly 거부다)
  if (used === null || !Number.isInteger(used) || used < 0) {
    return { limit: KEY_DAILY_LIMIT, reserve, used: 0, ledgerOk: false, available: 0, text: `KRX 호출 장부 판독 실패(cache/${LEDGER_FILE}) — 오늘 쓴 몫을 알 수 없어 받지 않는다(내일 자동 회복 · 오늘 손상)` }
  }
  const available = Math.max(0, KEY_DAILY_LIMIT - reserve - used)
  return { limit: KEY_DAILY_LIMIT, reserve, used, ledgerOk: true, available, text: `KRX 하루 한도 ${n(KEY_DAILY_LIMIT)} · 운영 예약 ${n(reserve)} · 오늘 재수집 ${n(used)} · 남은 몫 ${n(available)}` }
}

/** 응답에 싣는 안내(코드 + 문구) — 렌더러가 문구 사본을 두지 않게(리뷰 권고). */
export function noticeOf(daemonAlive: boolean, mem: Pick<MemoryInfo, 'freeMB' | 'limitMB'>): { daemonNotice: Notice | null; daemonNoticeText: string | null } {
  return daemonAlive ? { daemonNotice: 'DAEMON_MEMORY', daemonNoticeText: NOTICE_TEXT.DAEMON_MEMORY(mem) } : { daemonNotice: null, daemonNoticeText: null }
}

/** 안내 문구 — 실제 수치 기반(M-7 · 옛 고정 문구 대체). */
export const NOTICE_TEXT: Record<Notice, (m: Pick<MemoryInfo, 'freeMB' | 'limitMB'>) => string> = {
  DAEMON_MEMORY: (m) => `데몬 가동 중 — 백테스트가 메모리를 최대 약 ${gb(m.limitMB)} 쓸 수 있다(지금 여유 ${gb(m.freeMB)}) · 실행 여부는 사용자 판단(차단 아님).`,
}

// ---------------------------------------------------------------------------
// 메모리 (스펙 §11 · 2026-11-12 사용자 판정 — 4GB 고정이 아니라 여유를 보고 정하고, 실행 중 바닥나면 자동 중단)
// ⛔ 시각·데몬 상태로 막지 않는다(Q2) — LOW_MEMORY 는 확인(force)이지 차단이 아니다.
// ---------------------------------------------------------------------------
export const MEM = {
  /** 다른 프로그램·데몬 몫(데몬 수백 MB · OS·GUI 여유) — 여유에서 먼저 뺀다. */
  RESERVE_MB: 2048,
  /** 이보다 작은 상한이면 확인 대상(클라우드 3년 실행 RSS 1.6GB · 힙은 그보다 작다). */
  FLOOR_MB: 2048,
  /** 총 메모리 대비 상한 — 여유가 넉넉해도 PC 를 통째로 쓰지 않는다. */
  CAP_RATIO: 0.75,
  /** Electron 내장 Node 의 힙 상한(포인터 압축 · U-1 실측) — 폴백 실행기는 이 값을 넘길 수 없다. */
  ELECTRON_CAP_MB: 4096,
  /** 필요 추정 — company_pc 실측 2026-11-13: L1 포함 · 2024-01-02~2026-11-06 · 1억 실행의 최대 RSS 5.7GB(일반 Node) + 여유.
   *  (옛 값 4096 은 L1 없는 시드 10년 실행 4.0GB 였다.) 요약 `runtime.peakRssMB` 실측이 쌓이면 다시 고친다. */
  NEED_MB: 6144,
  /** 실행 중 자동 중단 바닥 · 연속 횟수 · 주기(순간 요동 방지 = 2초 × 3회 연속). */
  ABORT_FREE_MB: 500,
  ABORT_STREAK: 3,
  POLL_MS: 2000,
} as const
/** 일반 Node 최소 메이저 — Electron 33 내장 Node(20.18)와 같은 줄(러너가 그 위에서 검증됐다). */
export const MIN_NODE_MAJOR = 20
const MB = 1024 * 1024
const gb = (mb: number) => `${(mb / 1024).toFixed(1)}GB`

/** M-2 — 상한 산정(순수). raw = 여유 − 예비 · 상한 = clamp(raw, 하한, 총×75%) · 폴백이면 min(…, 4096). low = raw < 하한 ∨ 여유 < 필요 추정. */
export function planMemory(freeMB: number, totalMB: number, runner: 'node' | 'electron'): { limitMB: number; low: boolean } {
  // 판독이 수가 아니면 상한을 지어내지 않는다 — 내장 상한 + 확인 창(힙 인자에 NaN 이 실려 나가지 않게)
  if (!Number.isFinite(freeMB) || !Number.isFinite(totalMB)) return { limitMB: MEM.ELECTRON_CAP_MB, low: true }
  const raw = Math.floor(freeMB - MEM.RESERVE_MB)
  let limitMB = Math.min(Math.max(raw, MEM.FLOOR_MB), Math.floor(totalMB * MEM.CAP_RATIO))
  if (runner === 'electron') limitMB = Math.min(limitMB, MEM.ELECTRON_CAP_MB)
  return { limitMB: Math.max(256, limitMB), low: raw < MEM.FLOOR_MB || freeMB < MEM.NEED_MB }
}

export interface RunnerInfo {
  runner: 'node' | 'electron'
  cmd: string
  nodeVersion: string
  /** 내장 폴백인 까닭 — 'none' 일반 Node 없음·버전 미달 · 'probing' 아직 확인 중 · 'timeout' 확인 시간 초과(다음 실행 때 다시 본다). */
  why?: 'none' | 'probing' | 'timeout'
}
type Probe = { status: number | null; stdout: string; error?: Error; timedOut?: boolean } | null
/** M-1 — 실행기 선택(순수). 탐색 결과가 절대경로 + 메이저 ≥ 20 이면 그 node, 아니면 Electron 내장(폴백 · 사유 구분). */
export function pickRunner(p: Probe, fallback: { cmd: string; nodeVersion: string }): RunnerInfo {
  if (p && !p.error && !p.timedOut && p.status === 0) {
    const [path, ver] = String(p.stdout).trim().split(/\r?\n/)
    const major = Number(/^(\d+)\./.exec(ver ?? '')?.[1])
    if (path && isAbsolute(path) && major >= MIN_NODE_MAJOR) return { runner: 'node', cmd: path, nodeVersion: ver }
  }
  return { runner: 'electron', cmd: fallback.cmd, nodeVersion: fallback.nodeVersion, why: p?.timedOut ? 'timeout' : 'none' }
}
/**
 * PATH 의 node 탐색 — **비동기**(⛔ 동기 spawn 금지: main 이벤트 루프가 최대 5초 멈추면 자동 START tick·생존 확인·START IPC 가 같이 멈춘다).
 * 셸 없음(Windows 는 libuv 가 node.exe 를 찾는다) · 5초 상한 · 던지지 않는다.
 */
function probeNode(): Promise<Probe> {
  return new Promise((done) => {
    try {
      execFile('node', ['-p', 'process.execPath + "\\n" + process.versions.node'], { encoding: 'utf8', timeout: 5000, windowsHide: true }, (err, stdout) => {
        if (!err) return done({ status: 0, stdout: String(stdout) })
        const e = err as Error & { killed?: boolean }
        done(e.killed ? { status: null, stdout: '', timedOut: true } : { status: null, stdout: '', error: e })
      })
    } catch {
      done(null)
    }
  })
}
/** 테스트가 바꿔 끼우는 의존(메모리 판독·주기·탐색). ⛔ 매매 경로와 무관 — 이 파일 안에서만 쓴다. */
const deps = {
  /** 폴더 선택 대화상자(테스트는 스텁) — 취소 = null. */
  pickDir: async (): Promise<string | null> => {
    const r = await dialog.showOpenDialog({ title: '백테스트 원천 폴더', properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : (r.filePaths[0] ?? null)
  },
  freemem: (): number => freemem(), totalmem: (): number => totalmem(), pollMs: MEM.POLL_MS as number, probeNode: probeNode as () => Probe | Promise<Probe> }
/** 확정된 실행기(일반 Node · 또는 "없음" 폴백). 시간 초과는 확정이 아니다 — 다음 실행 때 한 번 더 본다. */
let runnerCache: RunnerInfo | null = null
let probing: Promise<RunnerInfo> | null = null
let lastWhy: 'probing' | 'timeout' = 'probing'
const fallbackRunner = () => ({ cmd: process.execPath, nodeVersion: process.versions.node })
/** 탐색을 끝까지 기다려 실행기를 정한다(실행 직전 · 등록 시 미리 1회). 던지지 않는다. */
function ensureRunner(): Promise<RunnerInfo> {
  if (runnerCache) return Promise.resolve(runnerCache)
  probing ??= (async () => {
    let p: Probe = null
    try {
      p = await deps.probeNode()
    } catch {
      p = null
    }
    const r = pickRunner(p, fallbackRunner())
    if (r.why === 'timeout') lastWhy = 'timeout'
    else runnerCache = r
    probing = null
    return r
  })()
  return probing
}
/** 표시용(동기) — 확정 전에는 내장 Node 를 임시로 돌려준다(⛔ 여기서 탐색을 시작·대기하지 않는다 — status 폴링마다 spawn 금지). */
function runnerInfo(): RunnerInfo {
  return runnerCache ?? { runner: 'electron', ...fallbackRunner(), why: lastWhy }
}
const WHY_TEXT: Record<NonNullable<RunnerInfo['why']>, string> = {
  none: `PATH 에 Node ${MIN_NODE_MAJOR}+ 없음`,
  probing: '일반 Node 확인 중 — 실행할 때 확정',
  timeout: '일반 Node 확인 시간 초과 — 다음 실행 때 다시 확인',
}
export function memoryInfo(): MemoryInfo {
  const rn = runnerInfo()
  const freeMB = Math.floor(deps.freemem() / MB)
  const totalMB = Math.floor(deps.totalmem() / MB)
  const plan = slot?.kind === 'run' && slot.limitMB ? { limitMB: slot.limitMB, low: false } : planMemory(freeMB, totalMB, rn.runner)
  const who = rn.runner === 'node' ? `일반 Node ${rn.nodeVersion}` : `내장 Node — 상한 ${gb(MEM.ELECTRON_CAP_MB)}(${WHY_TEXT[rn.why ?? 'none']})`
  const text = `여유 ${gb(freeMB)} → 이번 실행 상한 ${gb(plan.limitMB)}(${who})${plan.low ? ` · 여유 부족 — 필요 약 ${gb(MEM.NEED_MB)}(실행 전 확인)` : ''}`
  return { freeMB, totalMB, limitMB: plan.limitMB, runner: rn.runner, nodeVersion: rn.nodeVersion, low: plan.low, needMB: MEM.NEED_MB, text }
}

/** R5-2 — 확인 창 수치(순수). */
export function estimateFetch(cov: Coverage, ledger: { date: string; calls: number } | null, budget: KrxBudget | null = null): FetchEstimate {
  const calls = cov.raw.count * 4 + cov.ext.count * 2 + cov.etf.count
  // 작업 1건 = 정상 호출 1건(재시도는 최악 ×2) — 1클릭 상한은 작업 건수 · 오늘 가용분을 넘지 않는다
  const thisClick = Math.min(calls, CLICK_CAP, budget ? budget.available : CLICK_CAP)
  return { rawDays: cov.raw.count, extDays: cov.ext.count, etfDays: cov.etf.count, calls, callsWorst: calls * 2, ledger, budget, thisClick, remainingAfter: calls - thisClick }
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
  const o = i as { mapping?: unknown; from?: unknown; to?: unknown; equity?: unknown; force?: unknown } | null
  if (!o || typeof o !== 'object') return '입력 없음'
  if (o.force !== undefined && typeof o.force !== 'boolean') return `force 는 boolean (받은 값 ${String(o.force)})`
  if (typeof o.from !== 'string' || !ISO_DATE.test(o.from) || typeof o.to !== 'string' || !ISO_DATE.test(o.to) || o.from > o.to) return `기간 형식 오류 (from=${String(o.from)} · to=${String(o.to)})`
  if (!isEquityKRW(o.equity)) return `시작 자금은 ${EQUITY_MAN.min.toLocaleString('ko-KR')}~${EQUITY_MAN.max.toLocaleString('ko-KR')}만원 정수 (받은 값 ${String(o.equity)}원)`
  const cp = (o as { corePct?: unknown }).corePct
  if (cp !== undefined && !(typeof cp === 'number' && Number.isInteger(cp))) return `월간 보유 비중은 정수 (받은 값 ${String(cp)})`
  const m = o.mapping as Record<string, unknown> | null
  if (!m || typeof m !== 'object') return '매핑 없음'
  for (const c of MAP_CELLS) {
    const v = m[c]
    if (!Array.isArray(v) || v.some((k) => typeof k !== 'string')) return `매핑 형식 오류 (${c})`
  }
  if (Object.keys(m).some((k) => !(MAP_CELLS as readonly string[]).includes(k))) return '매핑에 알 수 없는 칸'
  // 후보 EF 후속 — 규칙 선택(부재 = 하락장엔 재조정 미룸 · 'ef' = 매월 재조정(국면 무관) → 러너 `--core-mode v2` · 하락장 칸과 무관).
  const rules = (o as { rules?: unknown }).rules
  if (rules !== undefined && rules !== 'ef') return `규칙은 'ef' 만 (받은 값 ${String(rules)})`
  // 후보 EK-2 — 월간 보유 방식(부재 = 바구니 · 코드 = 바구니 + 그 ETF → 러너 `--core-etf`). 규칙·EI 와 함께 쓸 수 있다(러너 허용 조합).
  const ce = (o as { coreEtf?: unknown }).coreEtf
  if (ce !== undefined && !CORE_ETF_CHOICES.some((x) => x.code === ce)) return `월간 보유 ETF 는 ${CORE_ETF_CHOICES.map((x) => x.code).join('·')} 만 (받은 값 ${String(ce)})`
  // 후보 EI §13 — 이 전략은 러너의 별도 흐름(pb-b1c)으로 돈다. 다른 하락장 전략과의 합계 상한 공유는 검증되지 않았다 → 단독만.
  const dt = m.downtrend_strategy_keys as string[]
  if (dt.includes(EI_KEY) && dt.length > 1) return '하락장 신고가 뒤 재눌림은 하락장 칸에 혼자만 고를 수 있다 — 다른 하락장 전략과 함께 도는 경우(두 흐름의 합계 상한 공유)는 백테스트로 검증되지 않았다. 하나만 남기고 다시 실행한다.'
  return null
}

/**
 * 후보 EI §13 — 하락장 신고가 뒤 재눌림은 러너가 매핑으로 돌리지 못한다(KRX 시총 상위 100 신호 흐름).
 * 같은 규칙의 일봉 구현 = `--virtual-swing pb-b1c` — 매핑(=settings 패치)에서 키를 빼고 인자를 붙인다(러너가 하락장 칸 [] 만 받는다).
 */
export const EI_KEY = 'downtrend-second-pullback'
export function eiRunOf(mapping: MappingInput): { mapping: MappingInput; extra: string[] } {
  if (!mapping.downtrend_strategy_keys.includes(EI_KEY)) return { mapping, extra: [] }
  return { mapping: { ...mapping, downtrend_strategy_keys: mapping.downtrend_strategy_keys.filter((k) => k !== EI_KEY) }, extra: ['--virtual-swing', 'pb-b1c'] }
}

/**
 * R2-2·R3-3 — 운영 매핑과 같으면 매핑 패치 없음 · 다르면 4칸 + 선택 키 active:true.
 * 후보 EJ — 자금 배분 패치(`capitalPatchOf` 결과)가 있으면 같은 settings 에 얹는다(한 패치 · 러너는 얕은 병합). 둘 다 없으면 null(virtual:false).
 */
export function patchFor(mapping: MappingInput, ops: MappingInput | null, capital: CapitalPatch | null = null): string | null {
  const same = ops !== null && MAP_CELLS.every((c) => JSON.stringify(mapping[c]) === JSON.stringify(ops[c]))
  if (same && !capital) return null
  const keys = same ? [] : [...new Set(MAP_CELLS.flatMap((c) => mapping[c]))]
  const settings: Record<string, unknown> = same ? {} : Object.fromEntries(MAP_CELLS.map((c) => [c, mapping[c]]))
  if (capital) Object.assign(settings, capital)
  return JSON.stringify({ settings, strategies: Object.fromEntries(keys.map((k) => [k, { active: true }])) })
}

/** 후보 EJ — 운영 자금 배분. `core_max_positions` 는 입력 검증(`validateCapital`)에 그대로 쓴다(이번 범위 밖 · 운영값). */
export interface OpsCapital { core_pct: number; satellite_pct: number; core_max_positions: number }
export interface CapitalPatch { core_pct: number; satellite_pct: number }
/**
 * 운영 settings → 자금 배분(검증 통과분만 · 손상 = null — ⛔ 상수로 메우지 마라).
 * 미설정 모드(두 비중 0)는 그대로 돌려준다 — 입력이 운영 `core_pct` 와 같으면 패치를 만들지 않아 운영 그대로 돈다.
 */
export function opsCapitalOf(s: Record<string, unknown> | null): OpsCapital | null {
  if (!s) return null
  const unset = s.core_pct === 0 && s.satellite_pct === 0
  const v = validateCapital({ core_pct: s.core_pct, satellite_pct: unset ? 100 : s.satellite_pct, core_max_positions: s.core_max_positions })
  return v.ok ? { core_pct: v.value.core_pct, satellite_pct: s.satellite_pct as number, core_max_positions: v.value.core_max_positions } : null
}
/**
 * 후보 EJ — 탭의 월간 보유 비중 → 패치. 부재 = 운영 그대로(패치 없음) · 운영 `core_pct` 와 같음 = 패치 없음("운영과 같음").
 * 단기 몫 = 100 − 입력(자동). 검증은 `validateCapital` 1벌(⛔ 산식 사본 금지 · 값을 고치지 않고 거부만).
 */
export function capitalPatchOf(corePct: unknown, ops: OpsCapital | null): { ok: true; patch: CapitalPatch | null } | { ok: false; error: string } {
  if (corePct === undefined) return { ok: true, patch: null }
  if (!ops) return { ok: false, error: '운영 자금 배분(state/settings.json 의 core_pct·satellite_pct·core_max_positions)을 읽지 못해 월간 보유 비중을 정할 수 없다 — 전략 탭에서 자금 배분을 확인한다.' }
  const v = validateCapital({ core_pct: corePct, satellite_pct: typeof corePct === 'number' ? 100 - corePct : corePct, core_max_positions: ops.core_max_positions })
  if (!v.ok) return { ok: false, error: `월간 보유 비중 ${String(corePct)} — ${v.error}` }
  return { ok: true, patch: v.value.core_pct === ops.core_pct ? null : { core_pct: v.value.core_pct, satellite_pct: v.value.satellite_pct } }
}

// ---------------------------------------------------------------------------
// 실행 슬롯 (1개 · 백테스트·재수집 공용 — R6-1 표)
// ---------------------------------------------------------------------------
let slot: { kind: 'run' | 'fetch'; startedAt: number; lastLine: string | null; ctrl: AbortController; cancelled: boolean; limitMB?: number; memAbort?: number } | null = null
function busyState(): BusyState | null {
  return slot ? { kind: slot.kind, startedAt: new Date(slot.startedAt).toISOString(), elapsedMs: Date.now() - slot.startedAt, lastLine: slot.lastLine } : null
}

const envText = readEnvTextOrNull

/** 마지막 커버리지에서 안 원천 폴더 — 장부 이행(옛 위치 판독)에만 쓴다. 해석 사본을 두지 않고 러너의 답을 쓴다. */
let lastDir: string | null = null
const kstToday = (now = new Date()) => new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10)
/** 장부 파일 이름 — 쓰기 주체 `scripts/analysis/l-backtest.mjs::LEDGER_FILE` 과 같은 값. */
export const LEDGER_FILE = 'krx-fetch-ledger.json'
/** §12 리뷰 차단 — 장부는 원천 폴더가 아니라 **데이터 루트 고정**(한도는 인증키 단위 · 폴더를 바꿔도 오늘 장부가 이어진다). */
export const ledgerPath = (dataRoot: string): string => join(dataRoot, 'cache', LEDGER_FILE)
/**
 * 장부 판독(표시·게이트 전용 · 쓰기 0) — 규칙은 쓰기 주체 `l-backtest.mjs::readLedger` 와 같다(ESM 이라 import 불가 · G-DU12 가 같은 픽스처로 잰다).
 * 부재 = 0 · 날짜 ≠ 오늘 = 0 · 손상 = 오늘 쓰인 파일이면 **null(몫 미지)** · 어제 이전 파일이면 0. 새 위치 부재면 옛 위치(`<원천 폴더>/` · 이행 · 과대 집계 쪽)를 같은 규칙으로.
 */
export function readLedger(dataRoot: string, legacyDir: string | null, now = new Date()): { date: string; calls: number } | null {
  const today = kstToday(now)
  const one = (f: string): number | null | undefined => {
    let text: string
    try {
      text = readFileSync(f, 'utf8')
    } catch (e) {
      return (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? undefined : null
    }
    let j: unknown = null
    try {
      j = JSON.parse(text)
    } catch {
      /* 손상 */
    }
    const o = j as { date?: unknown; calls?: unknown } | null
    if (o && typeof o === 'object' && typeof o.date === 'string') {
      if (o.date !== today) return 0
      if (Number.isInteger(o.calls) && (o.calls as number) >= 0) return o.calls as number
    }
    try {
      if (kstToday(statSync(f).mtime) !== today) return 0
    } catch {
      /* 손상 */
    }
    return null
  }
  const main = ledgerPath(dataRoot)
  let v = one(main)
  if (v === undefined && legacyDir) {
    const legacy = join(legacyDir, LEDGER_FILE)
    if (legacy !== main) v = one(legacy)
  }
  if (v === null) return null
  return { date: today, calls: v ?? 0 }
}

/** 장부 + 장후 수집기 오늘 실행 여부 → 가용분(손상 = ledgerOk:false · 가용 0). */
function budgetOf(roots: Roots): KrxBudget {
  return krxBudget(readLedger(roots.data, lastDir)?.calls ?? null, collectedDate(roots.data) === kstToday())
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
    ...dataDirEnv(roots.data, text),
  }
}
export function runnerArgs(roots: Roots, extra: string[], limitMB: number = MEM.ELECTRON_CAP_MB): string[] {
  // 힙 상한은 메모리 계획(planMemory)이 정한다 — Electron 내장 Node 는 4096MB 위로 못 간다(U-1) · 일반 Node 는 인자대로(§11 실측)
  return [`--max-old-space-size=${Math.floor(limitMB)}`, resolve(roots.repo, 'scripts', 'analysis', 'ds-account-run.mjs'), ...extra]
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
    typeof o.checkedTo === 'string' && ISO_DATE.test(o.checkedTo) && days(o.raw) && days(o.ext) && days(o.etf) &&
    !!o.sourceRange && typeof o.sourceRange === 'object' && pair(o.sourceRange.raw) && pair(o.sourceRange.rawExt) && typeof o.dir === 'string'
  )
}

/** §12 — 지정 폴더가 사라졌으면 자식을 띄우지 않는다(bt-paths 가 던진다) — 사유를 돌려주고 화면이 다시 고르게 한다. 통과 = null. */
function sourceMissing(roots: Roots, text: string | null): { ok: false; code: 'SOURCE_DIR_MISSING'; message: string } | null {
  const s = resolveSourceDir(roots.data, text)
  return s.missing ? { ok: false, code: 'SOURCE_DIR_MISSING', message: `${MISSING_TEXT} (${s.dir})` } : null
}

async function runCoverage(roots: Roots, from: string, to: string): Promise<CoverageResult> {
  const text = envText(roots.data)
  const gone = sourceMissing(roots, text)
  if (gone) return gone
  const askedDir = resolveSourceDir(roots.data, text).dir
  const r = await run(process.execPath, runnerArgs(roots, ['--coverage', '--from', from, '--to', to]), roots.repo, COVERAGE_TIMEOUT_MS, runnerEnv(roots, text))
  const m = lastMarker(r.stdout, /^BT_(COVERAGE|FAILED) /)
  if (m?.startsWith('BT_COVERAGE ')) {
    try {
      const coverage: unknown = JSON.parse(m.slice('BT_COVERAGE '.length))
      if (!isCoverage(coverage)) return { ok: false, code: 'BAD_COVERAGE', message: `커버리지 응답 모양 오류 — ${m.slice(0, 200)}` }
      // 늦게 온 응답이 폴더 변경 뒤의 lastDir 를 옛 폴더로 되돌리지 않게(요청 시점 폴더 = 지금 폴더일 때만)
      if (resolveSourceDir(roots.data, envText(roots.data)).dir === askedDir) lastDir = coverage.dir
      return { ok: true, coverage, estimate: estimateFetch(coverage, readLedger(roots.data, lastDir), budgetOf(roots)) }
    } catch {
      /* 아래 */
    }
  }
  if (m?.startsWith('BT_FAILED ')) return { ok: false, code: m.split(' ')[1] ?? 'ERROR', message: m.split(' ').slice(2).join(' ') }
  return { ok: false, code: 'EXIT', message: `exit ${r.code} · ${tail(`${r.stderr}\n${r.stdout}`, 3).join(' / ')}` }
}

// 백테스트 러너가 신호를 만들지 못하는 전략 — 고르면 거래 0건이 표시 없이 결과가 된다(오해). 지금은 없다(EI 는 eiRunOf 로 pb-b1c 흐름에 싣는다 · §13).
const BACKTEST_UNSUPPORTED_KEYS: readonly string[] = []

function optionsOf(roots: Roots): OptionsResult {
  const memory = memoryInfo()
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
        ? cand((r) => DOWNTREND_ELIGIBLE_KEYS.includes(r.strategy_key) && !BACKTEST_UNSUPPORTED_KEYS.includes(r.strategy_key) && r.allowed_regimes.length === 1 && r.allowed_regimes[0] === 'DOWNTREND')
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
    defaults: { from: DEFAULT_FROM, equity: EQUITY_MAN.default * 10_000 },
    equityMan: { min: EQUITY_MAN.min, max: EQUITY_MAN.max },
    opsCapital: opsCapitalOf(st ? (st.settings as unknown as Record<string, unknown>) : null),
    coreEtf: { choices: CORE_ETF_CHOICES, default: CORE_ETF_DEFAULT },
    krxKeySet: text ? isSet(text, 'KRX_API_KEY') : false,
    ...noticeOf(daemonRunning(roots.data), memory),
    busy: busyState(),
    limits: { clickCap: CLICK_CAP, keyDailyLimit: KEY_DAILY_LIMIT, opsReserve: KRX_OPS_RESERVE_TOTAL },
    hostId: readHostId(),
    sourceDir: resolveSourceDir(roots.data, text),
    sourceNotice: SOURCE_NOTICE,
    collectLast: readCollectLast(roots.data),
    memory,
  }
}

async function runBacktest(roots: Roots, input: unknown): Promise<RunResult> {
  const bad = validateRunInput(input)
  if (bad) return { ok: false, code: 'BAD_INPUT', message: bad }
  // 실행기는 탐색이 끝난 뒤에 정한다(탐색 중에 눌러 내장 4GB 로 고정되지 않게) — ⛔ 이 await 는 슬롯·게이트 판정 앞이다(뒤에 두면 BUSY 판정과 슬롯 설정 사이가 벌어진다)
  const rn = await ensureRunner()
  const { mapping, from, to, equity, force, rules, corePct, coreEtf } = input as { mapping: MappingInput; from: string; to: string; equity: number; force?: boolean; rules?: 'ef'; corePct?: number; coreEtf?: string }
  const gate = evaluateBacktestGate('run', { busy: slot !== null, daemonAlive: daemonRunning(roots.data), collecting: analysisBusy.collect, krxKeySet: true, budget: null })
  if (!gate.ok) return { ok: false, code: 'BUSY', message: gate.message }
  const text = envText(roots.data)
  const gone = sourceMissing(roots, text)
  if (gone) return gone
  const args = ['--single', '--equity', String(equity), '--from', from, '--to', to]
  const ei = eiRunOf(mapping)
  const ops = optionsOf(roots)
  // 후보 EJ — 월간 보유 비중(운영과 같으면 null) · 매핑 패치와 한 settings 로 합친다
  const cap = capitalPatchOf(corePct, ops.opsCapital)
  if (!cap.ok) return { ok: false, code: 'BAD_INPUT', message: cap.error }
  const patch = patchFor(ei.mapping, ops.opsMapping, cap.patch)
  if (patch) args.push('--settings-patch', patch)
  args.push(...ei.extra)
  // 후보 EF 후속 — EF 규칙(국면 무관 재조정 + 일일 손실 한도 2단) = 러너 EB V2. 부재면 DN-3 규칙(G-DV1 기본 출력 불변).
  if (rules === 'ef') args.push('--core-mode', 'v2')
  // 후보 EK-2 — 바구니 + ETF(부재 = 바구니만 · 기본 출력 불변)
  if (coreEtf !== undefined) args.push('--core-etf', coreEtf)
  // R2-3 — 일일 손실 env 는 `.env` 의 그 키만(없으면 생략 = 러너 기본 −5 · daemon.mjs 와 같은 판독)
  const dl = text ? valueOf(text, 'MAX_DAILY_LOSS_PCT') : null
  if (dl !== null) args.push('--env-daily-loss', dl.trim())
  // M-3 — 여유가 모자라면 실행하지 않고 수치를 돌려준다(확인 창 → force:true 로 다시). ⛔ 차단이 아니다.
  const mem = memoryInfo()
  if (mem.low && force !== true) return { ok: false, code: 'LOW_MEMORY', message: `메모리 여유 ${gb(mem.freeMB)} / 필요 약 ${gb(mem.needMB)} — 그래도 실행하려면 확인한다(실행 중 여유가 ${MEM.ABORT_FREE_MB}MB 아래로 ${MEM.ABORT_STREAK}회 연속 떨어지면 자동 중단).`, memory: mem }
  const ctrl = new AbortController()
  slot = { kind: 'run', startedAt: Date.now(), lastLine: null, ctrl, cancelled: false, limitMB: mem.limitMB }
  const mine = slot
  // M-4 — 실행 중 여유 감시(연속 N회 바닥 = 자동 중단 · 기존 취소 경로) · 타이머는 finally 에서 반드시 정리
  let streak = 0
  const watch = setInterval(() => {
    const f = Math.floor(deps.freemem() / MB)
    streak = f < MEM.ABORT_FREE_MB ? streak + 1 : 0
    if (streak >= MEM.ABORT_STREAK && mine.memAbort === undefined) {
      mine.memAbort = f
      ctrl.abort()
    }
  }, deps.pollMs)
  watch.unref() // 감시 타이머가 프로세스 종료를 붙잡지 않게(정리는 finally 의 clearInterval)
  try {
    // 실행기만 갈린다 — 인자·env(자격 비움 · env 파일 인자 없음)는 한 벌(G-DU3)
    const r = await run(rn.cmd, runnerArgs(roots, args, mem.limitMB), roots.repo, RUN_TIMEOUT_MS, runnerEnv(roots, text), { dataRoot: roots.data, name: 'backtest-run' }, {
      signal: ctrl.signal,
      onStdout: (l) => {
        mine.lastLine = l
      },
    })
    const parsed = parseRunExit(r, mine.cancelled || mine.memAbort !== undefined)
    if (!('runId' in parsed) && mine.memAbort !== undefined) {
      return { ok: false, code: 'MEMORY_ABORT', message: `메모리 여유가 ${MEM.ABORT_FREE_MB}MB 아래로 ${MEM.ABORT_STREAK}회 연속 떨어져 자동 중단했다(마지막 여유 ${mine.memAbort}MB · 상한 ${gb(mem.limitMB)}) — 결과 파일·행 없음. 다른 프로그램을 닫고 다시 실행한다.`, memory: { ...mem, freeMB: mine.memAbort } }
    }
    if (!('runId' in parsed)) return parsed
    const summary = readLocalSummary(roots.data, parsed.runId)
    const row = summary ? rowFromSummary(summary, readHostId()) : null
    const store: StoreResult = row ? await postRow(roots.data, row) : { status: 'FAILED', detail: `로컬 요약 판독 실패 (${parsed.runId})` }
    return { ok: true, runId: parsed.runId, notice: gate.notice, store }
  } finally {
    clearInterval(watch)
    slot = null
  }
}

async function fetchSource(roots: Roots, input: unknown): Promise<FetchResult> {
  const o = input as { from?: unknown; to?: unknown } | null
  if (!o || typeof o.from !== 'string' || typeof o.to !== 'string' || !ISO_DATE.test(o.from) || !ISO_DATE.test(o.to) || o.from > o.to) return { ok: false, code: 'BAD_INPUT', message: '기간 형식 오류' }
  const text = envText(roots.data)
  const ctx = (): GateCtx => ({ busy: slot !== null, daemonAlive: daemonRunning(roots.data), collecting: analysisBusy.collect, krxKeySet: text ? isSet(text, 'KRX_API_KEY') : false, budget: budgetOf(roots) })
  const g0 = evaluateBacktestGate('fetch', ctx())
  if (!g0.ok) return { ok: false, code: g0.reason, message: g0.message }
  const ctrl = new AbortController()
  slot = { kind: 'fetch', startedAt: Date.now(), lastLine: '결측 확인 중', ctrl, cancelled: false }
  // 장후 수집기(`backtestCollect.ts`)가 읽는다 — 받는 중이면 그쪽이 기다린다(같은 raw/ 파일 · 같은 .tmp 이름 · KRX 한도 공유). 슬롯과 같은 자리에서 켜고 끈다.
  analysisBusy.backtestFetch = true
  const mine = slot
  let raw: FetchDone | null = null
  let ext: FetchDone | null = null
  let etf: FetchDone | null = null
  try {
    // 대상 = [loadFrom(from), min(to, 직전 거래일)] 의 결측일만 — 범위·결측의 원천은 러너 `--coverage` 1벌(R5-1 · 사본 0)
    const cov = await runCoverage(roots, o.from, o.to)
    if (!cov.ok) return { ok: false, code: 'COVERAGE_FAILED', message: `${cov.code} ${cov.message}` }
    const g1 = evaluateBacktestGate('fetch', { ...ctx(), busy: false }) // 장부 위치를 이제 안다 — DAILY_CAP 재판정
    if (!g1.ok) return { ok: false, code: g1.reason, message: g1.message }
    const c = cov.coverage
    if (c.raw.count + c.ext.count + c.etf.count === 0) return { ok: false, code: 'NOTHING_MISSING', message: '이 기간에 빠진 날이 없다.' }
    // §12 R5 개정 — 1클릭 몫 = min(CLICK_CAP, 가용분) · 자식은 장부가 (한도 − 예약)에 닿으면 그 자리에서 멈춘다(재시도 포함 · daily-cap)
    const budget = budgetOf(roots)
    const share = Math.min(CLICK_CAP, budget.available)
    const ledgerCap = budget.limit - budget.reserve
    const span = ['--from', c.range[0].replaceAll('-', ''), '--to', c.checkedTo.replaceAll('-', '')]
    // mode — raw(주식 4서비스) · ext(--ext) · etf(--etf · EK-1 · 별도 폴더 raw-etf/ · 순차) — 셋 다 같은 백필·장부·상한·정지 규칙(l-backtest.mjs::backfill 1벌)
    const child = async (mode: 'raw' | 'ext' | 'etf', max: number) => {
      const r = await run(
        process.execPath,
        [`--env-file=${resolve(roots.data, '.env')}`, resolve(roots.repo, 'scripts', 'analysis', 'l-backtest.mjs'), '--fetch', ...(mode === 'raw' ? [] : [`--${mode}`]), ...span, '--max', String(max), '--ledger-cap', String(ledgerCap)],
        roots.repo,
        FETCH_TIMEOUT_MS,
        { ELECTRON_RUN_AS_NODE: '1', STOCK_ROOT: roots.data, TRADING_MODE: 'paper', ...dataDirEnv(roots.data, text) },
        { dataRoot: roots.data, name: 'backtest-fetch' },
        { signal: ctrl.signal, onStdout: (l) => (mine.lastLine = `${mode === 'raw' ? 'raw' : `raw-${mode}`} · ${l}`) },
      )
      return { r, done: parseFetchDone(r.stdout) }
    }
    // 순서 = raw → ext → etf(ext·etf 결측은 raw 가 있어야 판정된다 · `EXT`·`ETF_MODE` 가 모듈 전역이라 자식 3회 · P8)
    // 다음 자식은 앞 자식이 하루 상한·키 거부로 멈추지 않았고 1클릭 몫이 남았을 때만 — 키 거부 뒤에 또 보내면 거부만 쌓인다
    const goOn = (d: FetchDone) => d.stopped !== 'daily-cap' && d.stopped !== 'rejected'
    const a = await child('raw', share)
    raw = a.done
    if (!raw) return failOf(a.r, mine.cancelled, raw, ext, etf)
    let left = share - raw.calls
    if (goOn(raw) && left > 0) {
      const b = await child('ext', left)
      ext = b.done
      if (!ext) return failOf(b.r, mine.cancelled, raw, ext, etf)
      left -= ext.calls
    }
    if (goOn(raw) && (!ext || goOn(ext)) && left > 0) {
      const e = await child('etf', left)
      etf = e.done
      if (!etf) return failOf(e.r, mine.cancelled, raw, ext, etf)
    }
    const after = await runCoverage(roots, o.from, o.to)
    return { ok: true, raw, ext, etf, coverage: after.ok ? after.coverage : null }
  } finally {
    slot = null
    analysisBusy.backtestFetch = false
  }
}

function failOf(r: { code: number | null; stdout: string; stderr: string }, cancelled: boolean, raw: FetchDone | null, ext: FetchDone | null, etf: FetchDone | null): FetchResult {
  const t = tail(`${r.stderr}\n${r.stdout}`)
  if (r.code === null) return cancelled ? { ok: false, code: 'CANCELLED', message: '중단했다 — 받은 파일은 온전히 남는다(같은 버튼으로 이어 받는다).', raw, ext, etf, tail: t } : { ok: false, code: 'TIMEOUT', message: `시간 초과(${FETCH_TIMEOUT_MS / 60_000}분) — 받은 파일은 남는다.`, raw, ext, etf, tail: t }
  return { ok: false, code: 'EXIT', message: `exit ${r.code}`, raw, ext, etf, tail: t }
}

/** §12 — 원천 폴더 지정·해제. 실행·받기 중에는 거부(도는 자식과 다음 자식이 다른 폴더를 보지 않게). ⛔ 렌더러가 경로를 넘기지 않는다 — main 의 대화상자만. */
async function setSourceDir(roots: Roots, mode: 'pick' | 'reset'): Promise<SourceDirResult> {
  // 장후 수집기도 같은 폴더에 쓴다 — 도는 중에 바꾸면 한 번의 수집이 두 폴더로 갈린다
  const busyNow = (): SourceDirResult | null => (slot !== null || analysisBusy.collect ? { ok: false, code: 'BUSY', message: '백테스트·KRX 에서 받기·장후 원천 수집 중 하나가 실행 중이다 — 끝난 뒤 폴더를 바꾼다.' } : null)
  const b0 = busyNow()
  if (b0) return b0
  let dir: string | null = null
  if (mode === 'pick') {
    dir = await deps.pickDir()
    if (dir === null) return { ok: false, code: 'CANCELLED', message: '폴더를 고르지 않았다 — 바뀐 것 없음.' }
    const bad = invalidDirReason(dir)
    if (bad) return { ok: false, code: 'BAD_DIR', message: bad }
    const b1 = busyNow() // 대화상자가 떠 있는 동안 실행이 시작됐을 수 있다
    if (b1) return b1
  }
  try {
    writePickedDir(roots.data, dir)
  } catch (e) {
    return { ok: false, code: 'WRITE_FAILED', message: `설정 저장 실패 (${e instanceof Error ? e.message : String(e)})` }
  }
  lastDir = null // 이행용 옛 장부 위치는 다음 커버리지가 다시 알려 준다(장부 자체는 데이터 루트 고정)
  return { ok: true, sourceDir: resolveSourceDir(roots.data, envText(roots.data)) }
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
    for (const { core_mode, core_pct, ...r } of remote.rows) {
      seen.add(r.run_id)
      items.push({ runId: r.run_id, source: 'remote', pending: false, thisPc: hostId !== null && r.host_id === hostId, inputHash: hash(r.run_id), row: r, coreMode: typeof core_mode === 'string' ? core_mode : null, corePct: corePctOf(core_pct) })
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
    items.push({ runId: l.runId, source: 'local', pending, thisPc: true, inputHash: hash(l.runId), row: strip(row), coreMode: coreModeOf(l.summary), corePct: corePctOfSummary(l.summary) })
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
  // 일반 Node 탐색을 미리 1회(비동기 · 기다리지 않는다 · 던지지 않는다) — 탭을 열 때 표시가 "확인 중" 에 머물지 않게. 기동·START 경로를 늦추지 않는다.
  void ensureRunner()
  ipcMain.handle('backtest:options', () => optionsOf(roots))
  ipcMain.handle('backtest:status', (): StatusResult => {
    const memory = memoryInfo()
    const ledger = readLedger(roots.data, lastDir)
    return { sourceDir: resolveSourceDir(roots.data, envText(roots.data)), memory, busy: busyState(), ...noticeOf(daemonRunning(roots.data), memory), ledger, budget: budgetOf(roots), collectLast: readCollectLast(roots.data) }
  })
  ipcMain.handle('backtest:coverage', (_e, a: { from?: unknown; to?: unknown }) => {
    if (!a || typeof a.from !== 'string' || typeof a.to !== 'string' || !ISO_DATE.test(a.from) || !ISO_DATE.test(a.to)) return { ok: false, code: 'BAD_INPUT', message: '기간 형식 오류' }
    return runCoverage(roots, a.from, a.to)
  })
  ipcMain.handle('backtest:run', (_e, a: unknown) => runBacktest(roots, a))
  ipcMain.handle('backtest:fetch', (_e, a: unknown) => fetchSource(roots, a))
  ipcMain.handle('backtest:cancel', () => cancel())
  ipcMain.handle('backtest:pick-source-dir', () => setSourceDir(roots, 'pick'))
  ipcMain.handle('backtest:reset-source-dir', () => setSourceDir(roots, 'reset'))
  ipcMain.handle('backtest:list', () => listRuns(roots))
  ipcMain.handle('backtest:detail', (_e, a: unknown) => detail(roots, a))
  ipcMain.handle('backtest:send-pending', () => sendPending(roots))
}

/** 테스트 전용 내부 진입점(렌더러 없이 단위 호출 · DU-2 완료 조건 ①). ⛔ 매매 경로에서 쓰지 마라. */
export const __test = {
  runBacktest, fetchSource, cancel, listRuns, detail, sendPending, optionsOf, runCoverage, setSourceDir, deps,
  ensureRunner,
  resetRunner: () => {
    runnerCache = null
    probing = null
    lastWhy = 'probing'
  },
}
