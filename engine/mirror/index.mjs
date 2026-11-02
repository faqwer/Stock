/**
 * Supabase 미러 — 공개 API (docs/SystemDesign.md §6 · WORK-2026-08-10-supabase-mirror.md)
 *
 * **미러는 매매를 인질로 잡지 않는다.** 이 파일의 설계 전부가 그 한 문장에서 나온다.
 *
 *   - `mark*()`는 **동기 함수**다. 매핑만 하고 즉시 반환한다. tick은 네트워크를 기다리지 않는다.
 *   - 실제 push는 별도 드레인 루프가 `MIRROR_FLUSH_SEC`(기본 2초)마다 한다.
 *   - 슬롯은 **코얼레싱**된다. 30분 오프라인 뒤 복귀해도 밀린 요청 900건이 아니라 최신 1건이다.
 *   - 모든 요청에 타임아웃이 걸린다. 무응답 서버가 루프를 영구 점유하지 못한다.
 *   - 어떤 실패도 호출부로 던지지 않는다. 로그만 남기고 다음 주기에 재시도한다.
 *   - 부팅 때 스키마 확인이 **일시** 실패(네트워크·타임아웃·5xx·408·429)면 `MIRROR_SCHEMA_RETRY_MS`
 *     마다 다시 붙는다(후보 `CB`). **영구** 실패(부트스트랩 미적용·인증 4xx)는 그 세션 비활성이다.
 *
 * `SUPABASE_URL`·`SUPABASE_SERVICE_ROLE_KEY`가 비어 있으면 **전부 무동작**이다. 그게 기본이다.
 */

import { kstParts } from '../calendar.mjs'
import { readJSON, readJSONL, statePath, writeJSON } from '../state.mjs'
import { DAEMON_VERSION } from '../version.mjs'
import {
  dailyRiskRow,
  heartbeatRow,
  MULTI_STRATEGY_SCHEMA_VERSION,
  positionRows,
  regimeRow,
  sectorMapRow,
  settingsRow,
  signalMeta,
  signalRow,
  ownedTickerDeleteFilter,
  staleTickerFilter,
  strategyRows,
  tradeRows,
  watchlistRows,
} from './map.mjs'
import { insertIgnoreDuplicates, MirrorError, patch, readConfig, remove, select, upsert } from './rest.mjs'
import { ensureSchema, SCHEMA_CACHE_RETRY } from './schema.mjs'
import { configureWatchdog } from './watchdog.mjs'
import { S6_REMOVED_STRATEGY_KEYS } from '../../scripts/seed-strategies.mjs'
import { loadSettings, loadStrategies } from '../state.mjs'
import { readSyncBase } from '../sync/base.mjs'
import { configPushBlocked, planConfig } from '../sync/decide.mjs'

const CURSOR_FILE = () => statePath('mirror-cursor.json')
const TRADES_FILE = () => statePath('trades.jsonl')

const LOG_QUEUE_MAX = 200

/**
 * 부팅 스키마 확인이 일시 실패했을 때의 재시도 간격 (후보 `CB` R4). 고정 · 백오프 없음 · 설정 플래그
 * 없음. 실패한 시도 1회 = `GET schema_version` 1건이라 거래일 최악 ≤ 405건(정상 하트비트보다 적다).
 */
export const MIRROR_SCHEMA_RETRY_MS = 60_000

const state = {
  cfg: null,
  enabled: false,
  // 미러를 이번 세션에 쓰지 않기로 확정됐는가. markLog가 초기화 **전**에도 버퍼링하므로,
  // "아직 안 켜짐"과 "안 켜기로 끝남"을 구분해야 큐가 영원히 자라지 않는다.
  disabled: false,
  dryRun: false,
  schemaVersion: 0,
  // 이번 계획에서 포착가 PATCH 를 이미 시도한 티커. markWatchlist 가 리셋한다.
  capturedTried: null,
  // 신호 이력(T-3) 생성에 필요한 계획 메타 — { captureDate, regime, byTicker }.
  // 포착가는 장중에 확정되는데 그때는 계획 객체가 손에 없다(map.mjs signalMeta 참조).
  signalMeta: null,
  log: () => {},
  timer: null,
  draining: false,
  stopped: false,
  flushMs: 2000,
  heartbeatMs: 30_000,
  lastHeartbeatAt: 0,
  failStreak: 0,
  lastError: null,
  // 코얼레싱 슬롯 — null이 아니면 "보낼 게 있다".
  slots: {
    positions: null, // { rows, tickers }
    watchlist: null,
    // 포착 종목의 최근가. { ticker -> { price, at } }. 계획 갱신 때 비운다.
    watchPrices: null,
    regime: null,
    dailyRisk: null,
    heartbeat: null, // 최신 payload(시각은 전송 시점에 찍는다)
    strategies: null, // { rows } — 부팅 시 1회 + S3 편집 시(현재 미구현)
    settings: null, // 단일 행
    sectorMap: null, // 단일 행 { id: 1, doc, updated_at } — 후보 DI-2 · 최신 1건 코얼레싱
  },
  // `AU-2` R2-7 — 이번 세션에 settings·strategies 를 push 해도 되는가. `initMirror` 가 원격을
  // 읽고 정한다. 기본 false 다: 게이트가 돌지 않았으면(미러 비활성) 어차피 guard 가 막는다.
  configPushAllowed: false,
  // 후보 DI-2 — sector_map 드레인 블록의 실패 계수. `missingSchema` = 테이블 캐시 미반영 404 연속 횟수(상한
  // `SCHEMA_CACHE_RETRY.tries` 까지 슬롯 유지) · `transient` = 일시 실패 연속 횟수(로그 스로틀). 성공 시 0.
  sectorMapFails: { missingSchema: 0, transient: 0 },
  // 후보 `BT` R1 — 이 데몬 세션에서 `markPositions` 로 한 번이라도 로컬에 있었던 티커(단조 · 빼지 않는다).
  // 실거래 파티션의 positions 삭제는 이 집합 안에서만 한다 — 이 PC 가 모르는 원격 행은 다른 PC 의
  // 손절선 원천이다. `initMirror` 가 새 Set 으로 초기화한다.
  positionTickersSeen: new Set(),
  tradesDirty: false,
  logQueue: [],
  // 후보 `CB` — 부팅 스키마 확인이 일시 실패해 재시도 중인가. 이 동안 `cfg` 는 null 이고
  // `enabled` 는 false 다(드레인·stopMirror 의 활성 판정이 흔들리지 않게). R5 수용 규칙 참조.
  retrying: false,
  retryTimer: null,
  retryAttempts: 0,
  // 늦은 활성 1회당 정확히 1번 참을 돌려주는 래치 — 데몬이 재발행·폴러 시작에 쓴다(R7).
  lateActivated: false,
  // 데몬 부팅 시각(initMirror 호출 시각). 늦은 활성의 하트비트 `startedAt` 도 이 값이다.
  startedAt: null,
  // 활성화 시 버전 조회 응답의 서버 시각과 그 순간의 단조 시각 — 늦게 켜진 원격 STOP 폴러의
  // 기동 기준 시각 유도 원천(`commands.mjs::deriveBootServerMs` · R10).
  activatedServerMs: null,
  activatedPerfMs: null,
}

/** 미러 자신의 로그. **daemon_logs로 보내지 않는다** — 오프라인일 때 무한 루프가 된다. */
function mlog(msg) {
  state.log(`[mirror] ${msg}`)
}

// ---------------------------------------------------------------------------
// 초기화 / 종료
// ---------------------------------------------------------------------------

/**
 * @returns {{ enabled: boolean, reason?: string, version?: number, retrying?: true }}
 *          **던지지 않는다.** 클라우드 문제로 데몬 기동이 막히면 안 된다(§3.1).
 *          `retrying: true` = 스키마 확인이 일시 실패해 `MIRROR_SCHEMA_RETRY_MS` 마다 다시 붙는다(`CB`).
 *          `schemaRetryMs` 는 시험용이다 — 데몬은 넘기지 않는다.
 */
export async function initMirror({ dryRun, mode, log = () => {}, schemaRetryMs = MIRROR_SCHEMA_RETRY_MS } = {}) {
  state.log = log
  state.dryRun = !!dryRun
  state.stopped = false
  state.disabled = false
  // 후보 `BT` R1 — 세션 = 데몬 프로세스 1회. 지난 세션의 인지 집합을 들고 가면 이 세션이 모르는
  // 원격 행을 지울 수 있다. ⛔ `activate` 로 옮기지 마라(`CB` — 재시도가 공백 중 집합을 지운다).
  state.positionTickersSeen = new Set()
  state.sectorMapFails = { missingSchema: 0, transient: 0 }
  // 후보 `CB` — 세션 상태 초기화. 데몬은 1회 부르지만 싱글턴이라 시험이 여러 번 부른다.
  if (state.retryTimer) clearTimeout(state.retryTimer)
  state.retryTimer = null
  state.retrying = false
  state.retryAttempts = 0
  state.lateActivated = false
  state.activatedServerMs = state.activatedPerfMs = null
  state.enabled = false
  state.cfg = null
  state.lastHeartbeatAt = 0
  state.startedAt = new Date().toISOString()

  /** 이번 세션은 미러를 쓰지 않는다. 버퍼링해 둔 로그는 갈 곳이 없으므로 버린다. */
  const giveUp = (reason) => {
    state.disabled = true
    state.logQueue.length = 0
    return { enabled: false, reason }
  }

  let cfg
  try {
    cfg = readConfig()
  } catch (e) {
    mlog(`설정 오류 — 미러 비활성: ${e.message}`)
    return giveUp(e.message)
  }
  if (!cfg) {
    mlog('SUPABASE_URL·SUPABASE_SERVICE_ROLE_KEY 미설정 — 미러 비활성 (매매에는 영향 없음)')
    return giveUp('미설정')
  }

  const flush = Number(process.env.MIRROR_FLUSH_SEC ?? 2)
  const hb = Number(process.env.MIRROR_HEARTBEAT_SEC ?? 30)
  state.flushMs = (Number.isFinite(flush) && flush >= 1 ? flush : 2) * 1000
  state.heartbeatMs = (Number.isFinite(hb) && hb >= 5 ? hb : 30) * 1000

  const r = await activate(cfg, mode, { late: false })
  if (r.enabled) return r
  if (r.stopped) return giveUp('종료 중')
  if (r.transient !== true) {
    logSchemaFailure(r)
    return giveUp(r.reason)
  }
  // 후보 `CB` — 일시 실패는 세션 영구 비활성이 아니다(2026-10-12 PostgREST 장애 1회가 그날 웹·하트비트·
  // 원격 STOP 을 0 으로 만들었다). `cfg` 는 여기서 읽은 것을 클로저로 쥔다 — ⛔ 재시도마다 다시 읽지 마라.
  state.retrying = true
  scheduleSchemaRetry(cfg, mode, schemaRetryMs)
  mlog(`스키마 준비 실패 — ${MIRROR_SCHEMA_RETRY_MS / 1000}초마다 재시도 (매매 영향 없음): ${r.reason}`)
  return { enabled: false, reason: r.reason, retrying: true }
}

/** 영구 실패 로그 2종(현행 문구) — 부팅과 재시도가 공유한다. */
function logSchemaFailure(r) {
  mlog(`스키마 준비 실패 — 미러 비활성: ${r.reason}`)
  if (r.hint) for (const line of r.hint.split('\n')) mlog(line)
}

/**
 * 후보 `CB` R3 — 부팅·재시도가 공유하는 **유일한** 활성화 시퀀스. **순서가 규칙이다**
 * (`AU-2` R2-7: `configPushGate` 가 `markStrategies`·`markSettings` 보다 먼저 · `G-AU2 ⓘ` · `G-CB3`).
 *
 * `stopMirror` 와 경합하면(R6) 각 await 뒤에서 `{ stopped: true }` 로 끝난다 — 활성화·드레인 예약 없음.
 *
 * @returns {Promise<object>} 활성 `{ enabled: true, version }` · 경합 `{ stopped: true }` · 실패면 `ensureSchema` 결과 그대로
 */
async function activate(cfg, mode, { late }) {
  let srv = null
  let perf = null
  const r = await ensureSchema(cfg, {
    log: mlog,
    onDate: (ms) => {
      srv = ms
      perf = performance.now()
    },
  })
  if (state.stopped) return { stopped: true }
  if (!r.ok) return r
  state.cfg = cfg
  state.schemaVersion = r.version
  state.activatedServerMs = Number.isFinite(srv) ? srv : null
  state.activatedPerfMs = Number.isFinite(srv) ? perf : null
  state.retrying = false
  state.enabled = true

  // `AU-2` R2-7 — settings·strategies push 게이트. **`markStrategies`·`markSettings` 보다 먼저**
  // 원격을 읽어야 한다(데몬은 활성화 뒤에 두 mark 를 부른다 — 늦은 활성이면 재발행 블록이). 판독
  // 실패는 push 를 건너뛸 뿐 미러·매매·기동에는 영향이 없다 — 표시 축이고, 던지면 손절 감시가 늦어진다.
  state.configPushAllowed = await configPushGate(cfg)
  if (state.stopped) return { stopped: true }

  // 부분 실패 — 미러는 살았지만 최신 스키마가 아니다(§8.1). 삼키면 사용자는 Realtime 이
  // 안 걸린 줄도 모른 채 "화면이 늦게 갱신된다"만 겪는다. 로그와 경보 양쪽에 남긴다.
  if (r.reason) {
    mlog(`⚠️ 스키마 v${r.version}에서 멈췄다 (미러는 동작): ${r.reason}`)
    if (r.hint) for (const line of r.hint.split('\n')) mlog(line)
    markLog('warn', 'mirror', `스키마 마이그레이션 미완료 — v${r.version}: ${r.reason}`, {
      schemaVersion: r.version,
      applied: r.applied,
    })
  }

  // 커서가 없으면 **오늘 것부터** 시작한다. 전체 이력 백필은 이 단계의 요구가 아니고,
  // 첫 기동에서 수천 행을 밀어 올리면 무료 티어 대역폭만 태운다.
  initCursorIfMissing()

  // 클라우드 감시자(v7)에 자기 주소·호출 키를 남긴다 (단계 5 S2). 감시자를 안 쓰면 no-op 이고,
  // 실패해도 미러·매매에는 영향이 없다 — 경보 채널만 조용히 꺼진다.
  // 경고를 삼키는 조건은 **"안 쓴다"(미설정) 하나뿐이다.** 잘못 설정한 경우(키가 짧음 등)는
  // 사용자가 켰다고 믿는 상태라 반드시 알려야 한다 — 조용히 접으면 안전 기능이 침묵한다.
  const w = await configureWatchdog(cfg, { log: mlog })
  if (state.stopped) return { stopped: true }
  if (!w.configured && w.reason && !/미설정/.test(w.reason)) {
    markLog('warn', 'mirror', `감시자 설정 실패 — 하트비트 단절 경보가 나가지 않습니다: ${w.reason}`)
  }

  mlog(
    `활성화 — 스키마 v${r.version} · 드레인 ${state.flushMs / 1000}초 · 하트비트 ${state.heartbeatMs / 1000}초` +
      (late ? ` · 부팅 후 재시도 ${state.retryAttempts}회 뒤` : ''),
  )
  // ⛔ startedAt 을 활성화 시각으로 찍지 마라 — 늦은 활성이 데몬 시작 시각을 거짓으로 늦춘다(`CB`).
  markHeartbeat({ mode, running: true, startedAt: state.startedAt, pid: process.pid })
  schedule()
  if (late) {
    state.lateActivated = true
    // `[mirror]` 로그는 원격에 안 가므로 웹에서 보이게 1건을 따로 남긴다.
    markLog(
      'warn',
      'mirror',
      `미러 지연 활성 — 부팅 때 Supabase 스키마 확인 실패 · 재시도 ${state.retryAttempts}회 뒤 연결 · ` +
        '그 사이 원격 기록(하트비트·포지션·명령) 없음 · 매매 무영향',
    )
  }
  return { enabled: true, version: r.version }
}

/**
 * 후보 `CB` R4 — 재귀 `setTimeout` + `unref` (겹침 원리적 0 · 데몬 종료를 붙잡지 않는다). tick 밖
 * 타이머라 매매를 기다리게 하지 않는다. **시도 횟수 상한 없음** — 세션이 상한이다(상한 뒤가 오늘의 결함).
 */
function scheduleSchemaRetry(cfg, mode, ms) {
  state.retryTimer = setTimeout(() => void schemaRetry(cfg, mode, ms), ms)
  state.retryTimer.unref?.()
}

async function schemaRetry(cfg, mode, ms) {
  state.retryTimer = null
  if (state.stopped || !state.retrying) return
  state.retryAttempts += 1
  let r
  try {
    r = await activate(cfg, mode, { late: true })
  } catch (e) {
    // 타이머 콜백의 거부는 프로세스를 죽인다(unhandled rejection) — 미러가 매매를 인질로 잡으면 안 된다.
    mlog(`스키마 재시도 예외(무시): ${e?.message ?? e}`)
    // `enabled = true` 뒤에서 던졌으면(예: 커서 쓰기 실패) schedule·늦은 활성 래치 없이 "켜짐" 으로
    // 남는다 = 드레인 0 · 원격 STOP 폴러 0 이 조용히 지속된다(`CB` 가 없애려던 상태). 미활성으로 되돌려 재시도한다.
    if (state.enabled && !state.lateActivated) {
      state.enabled = false
      state.retrying = true
    }
    if (!state.enabled && !state.stopped && state.retrying) scheduleSchemaRetry(cfg, mode, ms)
    return
  }
  if (r.enabled || r.stopped) return
  if (r.transient !== true) {
    // 영구로 확정 — 부팅 영구 실패와 같은 상태로 접는다(이후 요청 0 · 로그 버퍼 중단).
    logSchemaFailure(r)
    state.retrying = false
    state.disabled = true
    state.logQueue.length = 0
    state.slots.heartbeat = null
    return
  }
  if (state.retryAttempts % 10 === 0) mlog(`스키마 재시도 ${state.retryAttempts}회째 실패 (계속): ${r.reason}`)
  scheduleSchemaRetry(cfg, mode, ms)
}

/**
 * `AU-2` R2-7 — 데몬 부팅 settings·strategies push 게이트. **던지지 않는다.**
 *
 * ★ **이 게이트가 없으면 양방향 동기화가 무너진다.** 새 PC 의 데몬이 출하 기본 설정을 push 하면
 *   옛 PC 가 다음 동기화에서 그것을 `pull` 한다 — 사용자가 고른 전략이 사라진다. 그래서 원격을
 *   읽고 `sync-state` 와 **같은 계획 함수**(`planConfig`)로 판정해 `push`/`agree` 일 때만 올린다.
 *   `pull`·`conflict`(기준 없는 첫 대면 포함)·`unsyncable`·판독 실패는 이번 세션 push 를 건너뛴다.
 *
 * 로컬 값은 데몬이 방금 쓴 것과 **같은 로더**로 다시 읽는다(데몬 diff 0 · 사이에 GUI 가 저장했으면
 * 최신 파일로 판정한다 — 틀려도 다음 동기화가 충돌로 드러낸다). 원격 2건은 병렬이다(타임아웃
 * 합이 아니라 최댓값만 부팅을 늦춘다).
 *
 * `[mirror]` 로그는 원격에 안 가므로 건너뛸 때는 `markLog` 1건을 따로 남긴다(웹에서 보이게).
 *
 * @returns {Promise<boolean>} push 허용 여부
 */
async function configPushGate(cfg) {
  let reason
  try {
    const [settingsRows, strategyRowsRemote] = await Promise.all([
      select(cfg, 'settings', 'select=*&id=eq.1'),
      select(cfg, 'strategies', 'select=*'),
    ])
    if (!Array.isArray(settingsRows) || !Array.isArray(strategyRowsRemote)) {
      throw new Error('원격 settings·strategies 응답이 배열이 아니다')
    }
    const plan = planConfig(
      {
        schemaVersion: state.schemaVersion,
        local: { settings: loadSettings(), strategies: loadStrategies() },
        remote: { settings: settingsRows[0] ?? null, strategies: strategyRowsRemote },
        base: readSyncBase().base,
        adopt: null, // ⛔ 데몬은 채택 방향을 정하지 않는다(R2-9)
        removedKeys: S6_REMOVED_STRATEGY_KEYS,
      },
      { settingsRow, strategyRows },
    )
    reason = configPushBlocked(plan)
    if (!reason) return true
  } catch (e) {
    reason = `원격 판독 실패 — ${e.message}`
  }
  const msg = `settings·strategies push 건너뜀 (R2-7) — ${reason} · 매매 무관 · node --env-file=.env scripts/sync-state.mjs --check 로 확인`
  mlog(msg)
  markLog('warn', 'mirror', msg)
  return false
}

/** 정상 종료 경로 전용. 마지막으로 남은 것을 밀어 올리고 `running=false`를 찍는다. */
export async function stopMirror({ mode, running = false } = {}) {
  if (!state.enabled) {
    // 후보 `CB` R6 — 재시도 중이면 타이머를 끊는다. 네트워크 0(미러가 켜진 적이 없다). 진행 중인
    // 시도는 `activate` 의 `stopped` 검사로 활성화·드레인 예약 없이 끝난다.
    state.stopped = true
    if (state.retryTimer) clearTimeout(state.retryTimer)
    state.retryTimer = null
    state.retrying = false
    return
  }
  state.stopped = true
  if (state.timer) clearTimeout(state.timer)
  state.timer = null
  markHeartbeat({ mode, running })
  state.lastHeartbeatAt = 0 // 주기와 무관하게 마지막 한 번은 반드시 보낸다
  try {
    await drainOnce()
  } catch (e) {
    mlog(`종료 플러시 실패(무시): ${e.message}`)
  }
}

export function mirrorStatus() {
  return {
    enabled: state.enabled,
    schemaVersion: state.schemaVersion,
    failStreak: state.failStreak,
    lastError: state.lastError,
    // 후보 `CB` R10 — 늦게 켜진 원격 STOP 폴러의 기동 기준 시각 유도 원천. 활성 전 null.
    activatedServerMs: state.activatedServerMs,
    activatedPerfMs: state.activatedPerfMs,
  }
}

/**
 * 후보 `CB` R7 — 미러가 부팅 뒤 재시도로 늦게 켜졌는가. **늦은 활성 1회당 정확히 1번 true** —
 * 데몬이 이것을 보고 부팅 때 버려진 push 를 재발행하고 원격 STOP 폴러를 시작한다.
 */
export function consumeLateMirrorActivation() {
  if (!state.lateActivated) return false
  state.lateActivated = false
  return true
}

// ---------------------------------------------------------------------------
// mark*() — 전부 동기. 매핑은 **지금** 한다.
//
// 호출부가 넘기는 객체(positionsData 등)는 이후 tick에서 계속 변형된다. 참조만 들고
// 있다가 2초 뒤에 읽으면 반쯤 갱신된 상태를 밀어 올리게 된다.
// ---------------------------------------------------------------------------

/**
 * `whileRetrying` — 후보 `CB` R5. 스키마 재시도 중에도 받아 둘 mark 인가. 매핑이 `schemaVersion`·
 * `configPushAllowed` 에 의존하지 않는 것(하트비트 병합·trades 플래그·positions 인지 집합)만 받는다.
 */
const guard = (fn, whileRetrying = false) => {
  if (!state.enabled && !(whileRetrying && state.retrying)) return
  try {
    fn()
  } catch (e) {
    mlog(`mark 실패(무시): ${e.message}`)
  }
}

export function markPositions(positionsData) {
  guard(() => {
    // 후보 `CB` R5 — 재시도 중에는 슬롯을 버리고 **인지 집합에만** 기록한다(매핑에 스키마 버전이 필요하다).
    // 공백 중 청산된 종목이 집합에 없으면 활성 뒤 그 원격 행이 영영 안 지워진다(`BT` 집합의 정의 =
    // "이 세션에 로컬에 가졌던 티커"). 티커 필터는 `positionRows` 그대로다.
    if (!state.enabled) {
      for (const r of positionRows(positionsData, state.dryRun)) state.positionTickersSeen.add(r.ticker)
      return
    }
    // 0015 미적용 DB 에 capital_bucket 을 실으면 이 슬롯이 안 비워져 그 뒤 drain 이 통째로
    // 멈춘다(v9 선례와 같은 축). 버전 판정은 map 이 갖고, 여기서는 값만 넘긴다.
    const rows = positionRows(positionsData, state.dryRun, state.schemaVersion)
    state.slots.positions = { rows, tickers: rows.map((r) => r.ticker) }
    // 후보 `BT` R2 — drain 시점이 아니라 **여기서** 기록한다. 슬롯은 코얼레싱이라 drain 전에
    // 덮인 중간 payload 의 티커도 "이 세션이 가졌던 것" 에 들어가야 그 청산이 지워진다
    // (원격에 올라간 적 없는 티커의 DELETE 는 0행이라 무해).
    for (const r of rows) state.positionTickersSeen.add(r.ticker)
  }, true)
}

export function markWatchlist(plan) {
  guard(() => {
    const rows = watchlistRows(plan, state.dryRun, state.schemaVersion)
    state.slots.watchlist = { rows, tickers: rows.map((r) => r.ticker) }
    // 계획이 새로 오면 포착가를 다시 시도한다 — 빠졌다 들어온 종목은 새 포착이다.
    state.capturedTried = new Set()
    state.signalMeta = signalMeta(plan)
  })
}

/**
 * 포착 종목의 최근 조회가를 기록한다(후보 T-1c).
 *
 * **KIS 를 새로 부르지 않는다.** 데몬이 관심종목 루프에서 이미 가져온 값을 넘겨받을 뿐이다.
 * 같은 틱에 여러 번 들어와도 마지막 값만 남는다(Map).
 *
 * 호출자는 `priceIsSane` 을 통과한 가격만 넘긴다(§2 불변식 4) — 동시호가에 전일 종가가
 * 오는 경로를 여기서 다시 막지는 않는다.
 */
export function markWatchPrice(ticker, price) {
  guard(() => {
    const p = Number(price)
    if (!ticker || !Number.isFinite(p) || p <= 0) return
    if (!state.slots.watchPrices) state.slots.watchPrices = new Map()
    state.slots.watchPrices.set(String(ticker), { price: p, at: new Date().toISOString() })
  })
}

export function markRegime(regime) {
  guard(() => {
    const row = regimeRow(regime, state.schemaVersion)
    if (row) state.slots.regime = row
  })
}

/**
 * 후보 DI-2 — 섹터 지도 문서 1장(표시 전용). 최신 1건만 남긴다(코얼레싱). `0035` 미만이면 행이 null 이라 버린다.
 * 호출부(데몬)가 변경 시에만 부른다 — 여기는 매핑만.
 */
export function markSectorMap(doc) {
  guard(() => {
    const row = sectorMapRow(doc, state.schemaVersion)
    if (row) state.slots.sectorMap = row
  })
}

export function markDailyRisk(snapshot) {
  guard(() => {
    const row = dailyRiskRow(snapshot, state.dryRun)
    if (row) state.slots.dailyRisk = row
  })
}

/** trades.jsonl에 새 줄이 붙었다. 실제 읽기는 드레인이 커서 기준으로 한다. */
export function markTrades() {
  guard(() => {
    state.tradesDirty = true
  }, true) // `CB` R5 — 커서 기반이라 스키마 무관
}

export function markHeartbeat(patch) {
  // `CB` R5 — 재시도 중에도 병합한다(매핑은 드레인 시점). ⛔ 빼지 마라: 늦은 활성 직후 `tickAt` 이
  // 비어 map 이 드레인 시각으로 폴백하면 tick hang 이 살아 보인다(2026-08-25 결함).
  guard(() => {
    state.slots.heartbeat = { ...(state.slots.heartbeat ?? {}), ...patch }
  }, true)
}

/**
 * 전략 테이블 push (§④ S2). 부팅 시 1회 호출 — GUI 편집 UI 가 붙는 S3 부터 편집마다 호출된다.
 * upsert 는 strategy_key PK 로 병합되므로 재실행 안전.
 */
export function markStrategies(strategies) {
  guard(() => {
    if (!state.configPushAllowed) return // R2-7 — 사유는 initMirror 가 이미 남겼다
    // CN R12 — 원격 v31 미만이면 하락장 전용 전략 행을 생략한다(23514 → 드레인 정지 방지).
    const rows = strategyRows(strategies, state.schemaVersion)
    if (rows.length > 0) state.slots.strategies = { rows }
  })
}

/**
 * settings 단일 행 push (§④ S2). 부팅 시 1회 + S3 편집 시.
 *
 * `strategies` 를 함께 넘긴다 — 단수 키가 그 맵에 없으면 `settingsRow` 가 null 을 내고
 * 이 행 push 를 건너뛴다(⑤ §9.3.2 · 표시 축). 다른 테이블 push 는 그대로 진행된다.
 */
export function markSettings(settings, strategies = null) {
  guard(() => {
    if (!state.configPushAllowed) return // R2-7 — 사유는 initMirror 가 이미 남겼다
    const row = settingsRow(settings, state.schemaVersion, strategies, mlog)
    if (row) state.slots.settings = row
  })
}

/**
 * 원격 지원용 로그 1건 (§8.3). **큐는 유한하다** — 오프라인이 길어져도 메모리를 먹지 않는다.
 * 미러 자신의 오류는 여기 들어오지 않는다(mlog 참조).
 *
 * **다른 mark*()와 달리 `enabled`를 기다리지 않는다.** `initMirror`는 잔고 대조·손절선 점검
 * **뒤**에 오는데(클라우드 왕복이 손절 감시 준비를 지연시키면 안 되므로), 정작 원격 지원에
 * 가장 필요한 경보 — "손절 감시 없음", "잔고 대조 불일치" — 가 전부 그 앞에서 난다.
 * 활성화를 기다리면 그 줄들이 통째로 유실된다. 그래서 미리 버퍼에 담고 활성화 후 밀어 올린다.
 * 미러가 결국 안 켜지면 `initMirror`가 큐를 비운다.
 */
export function markLog(level, scope, message, detail = null) {
  if (state.disabled) return
  try {
    if (state.logQueue.length >= LOG_QUEUE_MAX) state.logQueue.shift()
    state.logQueue.push({
      at: new Date().toISOString(),
      level: String(level),
      scope: scope ? String(scope) : null,
      message: String(message).slice(0, 4000),
      detail,
    })
  } catch {
    /* 로그 적재 실패가 매매를 멈추지 않는다 */
  }
}

// ---------------------------------------------------------------------------
// 드레인
// ---------------------------------------------------------------------------

function schedule() {
  if (state.stopped || !state.enabled) return
  state.timer = setTimeout(run, state.flushMs)
  state.timer.unref?.() // 미러 타이머가 데몬 종료를 붙잡지 않게
}

async function run() {
  if (state.draining) return schedule()
  state.draining = true
  try {
    await drainOnce()
    if (state.failStreak > 0) {
      mlog(`복구 — ${state.failStreak}회 연속 실패 후 정상`)
      state.failStreak = 0
      state.lastError = null
    }
  } catch (e) {
    state.failStreak += 1
    state.lastError = e.message
    // 오프라인이 30분이면 900줄이 쌓인다. 처음과 이후 10회마다만 남긴다.
    if (state.failStreak === 1 || state.failStreak % 10 === 0) {
      mlog(`push 실패 ${state.failStreak}회 (매매 영향 없음): ${e.message}`)
    }
  } finally {
    state.draining = false
    schedule()
  }
}

/** 0017 이 `not null` 로 만들었지만 **default 를 주지 않은** 컬럼 (그 파일 절차 3 주석). */
const NAKED_NOT_NULL_SETTINGS_COLS = [
  'uptrend_strategy_keys',
  'sideways_strategy_keys',
  'correction_strategy_keys',
]

/**
 * settings 단일 행 push. **upsert 가 아니라 PATCH 다** (2026-09-13 실측 결함).
 *
 * ⛔ **`upsert(cfg, 'settings', ...)` 로 되돌리지 마라.** `POST ...?on_conflict=id` 는
 *    `INSERT ... ON CONFLICT` 이고, Postgres 는 **BEFORE INSERT 트리거를 충돌 판정보다 먼저**
 *    돌린다. 그때 NEW 는 *제안된 INSERT 튜플*이라 `settingsRow` 가 생략한 배열 컬럼이 `NULL`
 *    이고(0017 이 배열에 default 를 일부러 안 줬다), `settings_strategy_keys_fk` 의
 *    `foreach k in array new.<...>_strategy_keys` 가 **22004 (FOREACH expression must not be
 *    null)** 로 던진다. 실측: `state/settings.json` 의 배열이 ⑤ 시딩으로 비어 `Z-1` 가드가 세
 *    컬럼을 생략한 상태에서 HTTP 400 → settings 는 drain **맨 앞**이라 그 아래
 *    positions·watchlist·regime·daily_risk·trades 가 세션 내내 0건이었다(하트비트는 이미
 *    나간 뒤라 웹·감시자는 초록). **`Z-1` 의 "안 보내면 안 던진다" 는 upsert 경로에서 거짓이었다.**
 *
 * PATCH 는 INSERT 튜플을 만들지 않으므로 트리거가 **기존 행의 배열 값**을 본다 — 컬럼 단위
 * 생략이 비로소 실제로 동작한다. 행은 항상 있다(`0006:119` 가 id=1 을 심고 `ensureSchema` 가
 * `schedule()` 보다 먼저 돈다).
 *
 * `id` 는 본문에 그대로 둔다 — filter 와 같은 값이라 PATCH 에서는 무동작이고, 아래 폴백
 * INSERT 는 그 값을 **필요로 한다**(`settingsRow` 반환을 두 경로가 공유한다).
 *
 * **export 한다 (`AU-2` R2-3)** — `scripts/sync-state.mjs` 의 settings push 가 이 함수 하나를
 * 쓴다(⛔ 사본 · ⛔ `upsert(cfg, 'settings', …)`). 그쪽은 미러를 초기화하지 않으므로 스키마
 * 버전을 인자로 받는다.
 *
 * @returns {Promise<boolean>} 원격 행이 실제로 갱신됐으면 true. **삼킨 영구 오류·0행 무INSERT 는
 *          false** — 드레인은 무시하지만 동기화는 이 값으로 기준 파일을 쓸지 정한다(성공이 아닌데
 *          기준을 심으면 다음 실행이 원격의 옛 값을 `pull` 한다).
 */
export async function pushSettings(cfg, row, schemaVersion = state.schemaVersion) {
  // 배열 컬럼이 하나라도 생략됐으면 INSERT 로는 만들 수 없는 payload 다. v17 미만 DB 에는
  // 그 컬럼 자체가 없으므로 "완전" 이다.
  const insertable =
    schemaVersion < MULTI_STRATEGY_SCHEMA_VERSION ||
    NAKED_NOT_NULL_SETTINGS_COLS.every((c) => c in row)

  try {
    // 후보 `CO` R2 — 새 컬럼 마이그레이션 직후 스키마 캐시 미갱신(400 PGRST204)에만 상한 있는 재시도.
    //   `ensureSchema` 의 캐시 대기는 기존 테이블만 재서 새 **컬럼**을 못 기다린다(2026-10-20 · 적용 0.7초 뒤 거부).
    //   상한을 넘기면 아래 catch 의 영구 4xx 삼키기 그대로다(⛔ 일시 오류로 바꾸지 마라 — 컬럼이 진짜 없으면 무한 재시도).
    let updated
    for (let i = 0; ; i++) {
      try {
        updated = await patch(cfg, 'settings', 'id=eq.1', row)
        break
      } catch (e) {
        if (!(e instanceof MirrorError && e.isColumnCacheMiss) || i >= SCHEMA_CACHE_RETRY.tries) throw e
        await new Promise((r) => setTimeout(r, SCHEMA_CACHE_RETRY.delayMs))
      }
    }
    // representation 이라 갱신된 행이 돌아온다. 1행 이상이면 끝.
    if (Array.isArray(updated) && updated.length > 0) return true

    // 0행 = id=1 행이 사라진 설치(수동 삭제 · 0006 은 schema_version 이 높아 재적용되지 않는다).
    if (!insertable) {
      mlog(
        'settings PATCH 0행 — id=1 행이 없는데 배열 컬럼이 생략된 payload 라 INSERT 할 수 없다 ' +
          '(표시 축 · 매매 무관 · GUI 전략 탭에서 국면별 전략을 고르면 해소)',
      )
      return false
    }
    await upsert(cfg, 'settings', [row], 'id')
    return true
  } catch (e) {
    // ★ **영구 오류만 삼킨다.** settings 는 표시 축인데 drain 맨 앞이라, 제약 위반 하나가
    //   그 아래 자금 데이터(positions·orders·fills)를 세션 내내 볼모로 잡는다 — 이 결함의
    //   본체가 정확히 그것이었다. 4xx(22004·23502·23514·23503 …)는 재시도해도 영구히 같은
    //   결과라 슬롯을 붙들 이유가 없다. 다음 `markSettings` 가 다시 시도한다.
    //
    // ⛔ **전부 삼키지 마라.** 네트워크 오류·타임아웃·5xx 는 *일시적*이라 다시 던져 기존
    //    재시도 기계(`run()` 의 `failStreak`·슬롯 미소거)에 맡긴다 — 삼키면 한 번의 blip 이
    //    웹의 운용 원칙을 **다음 부팅까지** 옛 값에 묶어 두고(`markSettings` 는 부팅당 1회다)
    //    `mirrorStatus()` 는 그동안 정상으로 보고한다. 던져서 잃는 것도 없다: 그 상황이면
    //    아래 슬롯도 어차피 같은 이유로 실패한다.
    const permanent = Number.isInteger(e?.status) && e.status >= 400 && e.status < 500
    if (!permanent) throw e
    mlog(`settings push 실패(영구 · 무시): ${e.message}`)
    // `[mirror]` 접두사 로그는 원격 push 대상에서 제외된다(자기 실패를 자기가 밀어 올리지
    // 않는다 · daemon.mjs). 그래서 이 한 건은 **따로** daemon_logs 에 남긴다 — 안 그러면
    // 표시 축이 로컬 콘솔에서만 죽고 웹은 옛 값을 사실처럼 편다. `initMirror` 의 스키마
    // 경고와 같은 패턴이다.
    markLog('warn', 'mirror', `settings push 실패 — 웹의 운용 원칙이 옛 값에서 멈춘다: ${e.message}`)
    return false
  }
}

/**
 * 밀린 것을 한 번에 밀어 올린다. **성공한 슬롯만 비운다** — 중간에 던져도 남은 것은
 * 다음 주기에 다시 시도된다.
 */
async function drainOnce() {
  const cfg = state.cfg
  if (!cfg) return

  // 하트비트가 먼저다. 다른 push가 실패해도 "데몬은 살아 있다"는 사실은 전해져야 한다.
  const now = Date.now()
  if (state.slots.heartbeat && now - state.lastHeartbeatAt >= state.heartbeatMs) {
    const row = heartbeatRow({
      daemonVersion: DAEMON_VERSION,
      schemaVersion: state.schemaVersion,
      dryRun: state.dryRun,
      mode: state.slots.heartbeat.mode ?? 'paper',
      running: state.slots.heartbeat.running ?? true,
      startedAt: state.slots.heartbeat.startedAt ?? null,
      pid: state.slots.heartbeat.pid ?? null,
      // §④ S2 — 데몬이 markHeartbeat({activeStrategyKey}) 로 최신 값을 심는다. 부팅 초·DOWNTREND
      // 국면·매핑 실패에서는 null 이 정상값이다(웹이 "전략 없음" 을 표시하게 한다).
      activeStrategyKey: state.slots.heartbeat.activeStrategyKey ?? null,
      // 0008 v8 — 데몬이 markHeartbeat({isTradingDay}) 로 심는다. 아직 못 심은 부팅 초에는
      // undefined 라 map 이 null 로 저장 → 감시자 SQL 에서 무경보 방향.
      isTradingDay: state.slots.heartbeat.isTradingDay,
      // ★ tick 이 마지막으로 **정상 완료**한 시각. 이 값이 `last_seen_at` 이 된다 —
      //   드레인 시각을 쓰면 tick 이 hang 이어도 하트비트가 계속 살아 있는 것처럼 보인다
      //   (2026-08-25). 데몬이 안 심으면 map 이 현재 시각으로 폴백한다(호환).
      tickAt: state.slots.heartbeat.tickAt,
      // 후보 BB — 데몬이 부팅 markHeartbeat 로 심는다. map 이 스키마 가드 뒤에서만 싣는다.
      hostId: state.slots.heartbeat.hostId,
    })
    await upsert(cfg, 'daemon_heartbeat', [row], 'id')
    state.lastHeartbeatAt = now
  }

  // strategies·settings 가 positions 보다 먼저다 — positions.strategy_key FK 가 이 두 테이블을
  // 참조한다. 신규 프로젝트에서 positions 를 먼저 밀면 FK 위반으로 통째로 실패한다.
  //
  // 후보 `CD` R1 — 슬롯은 **보낸 것과 같을 때만** 비운다. `mark*()` 는 동기라 아래 await 사이에 새 객체로
  // 슬롯을 교체할 수 있고, 무조건 `= null` 이면 그 새 값이 지워진다(regime·dailyRisk 는 데몬 메모 키 때문에
  // 키가 바뀔 때까지 재전송이 없다). 모든 `mark*` 가 새 객체로 교체하므로 참조 비교로 충분하다.
  // ⛔ 큐잉·버전 번호 금지 — 코얼레싱(최신 1건)이 설계다.
  if (state.slots.strategies) {
    const sent = state.slots.strategies
    await upsert(cfg, 'strategies', sent.rows, 'strategy_key')
    if (state.slots.strategies === sent) state.slots.strategies = null
  }
  if (state.slots.settings) {
    const sent = state.slots.settings
    await pushSettings(cfg, sent)
    if (state.slots.settings === sent) state.slots.settings = null
  }

  if (state.slots.positions) {
    const sent = state.slots.positions
    const { rows, tickers } = sent
    // upsert가 먼저다. 지우기부터 하면 upsert 실패 시 미러가 빈 채로 남는다.
    await upsert(cfg, 'positions', rows, 'ticker,dry_run')
    if (state.dryRun) {
      // 후보 `BT` R5 — 드라이런 파티션은 동기화 대상 밖이라 유령 행을 지울 주체가 없다 → 로컬이 진실(기존 동작).
      await remove(cfg, 'positions', staleTickerFilter(tickers, true))
    } else {
      // 후보 `BT` R3 — 실거래는 **이 세션이 가졌다가 지금 없는 티커만** 지운다. ⛔ `not.in`/파티션 단독
      // 필터로 되돌리지 마라: 로컬 0건 PC 의 부팅 drain 이 다른 PC 의 손절선 원천을 지운다(2026-10-01).
      // 실패하면 슬롯이 남고 인지 집합도 그대로라 다음 drain 이 같은 필터로 재시도한다(멱등).
      const keep = new Set(tickers)
      const filter = ownedTickerDeleteFilter([...state.positionTickersSeen].filter((t) => !keep.has(t)))
      if (filter) await remove(cfg, 'positions', filter)
    }
    if (state.slots.positions === sent) state.slots.positions = null
  }

  if (state.slots.watchlist) {
    const sent = state.slots.watchlist
    const { rows, tickers } = sent
    await upsert(cfg, 'watchlist', rows, 'ticker,dry_run')
    await remove(cfg, 'watchlist', staleTickerFilter(tickers, state.dryRun))
    if (state.slots.watchlist === sent) state.slots.watchlist = null
  }

  if (state.slots.regime) {
    const sent = state.slots.regime
    await upsert(cfg, 'regime', [sent], 'trade_date')
    if (state.slots.regime === sent) state.slots.regime = null
  }

  if (state.slots.dailyRisk) {
    const sent = state.slots.dailyRisk
    await upsert(cfg, 'daily_risk', [sent], 'trade_date,dry_run')
    if (state.slots.dailyRisk === sent) state.slots.dailyRisk = null
  }

  if (state.tradesDirty) await pushTrades(cfg)

  if (state.logQueue.length > 0) {
    const batch = state.logQueue.slice(0, 50)
    await insertIgnoreDuplicates(cfg, 'daemon_logs', batch)
    state.logQueue.splice(0, batch.length)
  }

  // ★ **맨 마지막이다.** v9 미적용 DB 에서 이 PATCH 는 400(PGRST204)으로 던지는데,
  //   앞에 두면 그 예외가 orders·fills·daily_risk·daemon_logs 를 **세션 내내 막는다**.
  //   하트비트는 이미 나간 뒤라 감시자도 안 울고, 웹은 "데몬 정상"을 띄운 채 체결이 멈춘다.
  //   가드까지 이중으로 건다 — 표시용 기능이 자금 데이터를 볼모로 잡으면 안 된다.
  if (state.schemaVersion >= 9 && state.slots.watchPrices?.size) {
    const pending = state.slots.watchPrices
    if (!state.capturedTried) state.capturedTried = new Set()

    for (const [ticker, entry] of [...pending]) {
      const { price, at } = entry
      const key = `ticker=eq.${encodeURIComponent(ticker)}&dry_run=is.${state.dryRun}`
      await patch(cfg, 'watchlist', key, { last_price: price, last_price_at: at }, 'return=minimal')
      // 성공한 것만 지운다 — 중간에 던지면 남은 티커는 다음 드레인이 다시 시도한다.
      // 후보 `CD` R2 — 보낸 항목 그대로일 때만. patch await 중 `markWatchPrice` 가 같은 티커에 넣은 최신가를 지우지 않는다.
      if (pending.get(ticker) === entry) pending.delete(ticker)

      // 포착가는 비어 있을 때만 채운다. 조건을 DB 가 지키므로 재기동·중복에도 안전하다
      // (§2 불변식 1 — 포착가가 움직이면 "포착 후 성과" 가 무의미해진다).
      if (!state.capturedTried.has(ticker)) {
        const claimed = await patch(
          cfg,
          'watchlist',
          `${key}&captured_price=is.null`,
          { captured_price: price },
          // representation 으로 받는 이유: **갱신된 행 수가 "이번에 포착가를 확정했다" 는
          // 신호**다. 0행이면 이미 채워져 있었다는 뜻이고, 그때 이 가격으로 신호를 만들면
          // 진짜 포착가가 아닌 값이 이력에 박힌다(T-3 §2-1).
          'return=representation',
        )
        // ★ **성공한 뒤에** 표시한다. 앞에 두면 타임아웃 한 번에 그 티커의 포착가가
        //   세션 내내 null 로 남는다.
        state.capturedTried.add(ticker)

        // ── 신호 이력 (T-3 세션 1) ────────────────────────────────────
        // 포착가를 **방금 확정한** 종목만 신호가 된다. watchlist 는 계획에서 빠지면
        // 행이 지워지므로(staleTickerFilter), 채점 기록은 여기 남겨야 산다.
        //
        // ★ 스키마 게이트 + 가드. v12 미적용 프로젝트에서 404 가 나면 이 드레인 전체가
        //   멈춰 orders·fills·daily_risk 까지 막힌다 — **표시용 기능이 자금 데이터를
        //   볼모로 잡으면 안 된다**(바로 위 포착가 블록과 같은 규약).
        if (state.schemaVersion >= 12 && Array.isArray(claimed) && claimed.length > 0) {
          const candidate = state.signalMeta?.byTicker?.get(ticker)
          const row = candidate ? signalRow(candidate, state.signalMeta, price, state.dryRun, state.schemaVersion) : null
          if (row) {
            try {
              await insertIgnoreDuplicates(cfg, 'signals', [row])
            } catch (e) {
              mlog(`signals insert 실패(무시): ${ticker} — ${e.message}`)
            }
          }
        }
      }
    }

    if (pending.size === 0) state.slots.watchPrices = null
  }

  // 후보 DI-2 — 섹터 지도(표시 전용) · ★ 포착가 블록보다도 뒤 · **맨 끝** · 던지지 않는다(아래 pushSectorMap). ⛔ 앞으로 옮기지 마라(G-DI10).
  await pushSectorMap(cfg)
}

async function pushSectorMap(cfg) {
  // 후보 DI-2 — 섹터 지도(표시 전용). ★ **포착가 블록보다도 뒤 · 맨 끝이다.** 앞에 두면 이 블록의 실패가
  //   positions·orders·fills·daily_risk·종료 하트비트를 볼모로 잡는다. 그래서 **어떤 실패도 다시 던지지 않는다**:
  //   일시 실패(`isTransient`)면 슬롯을 남겨 다음 드레인이 다시 보내고(종료 드레인이면 그날은 유실 · 다음 부팅이 갱신),
  //   그 밖(4xx 등 영구)이면 슬롯을 버리고 `daemon_logs` 에 1건 남긴다(`[mirror]` 로그는 원격에 안 간다).
  //   예외: 테이블 캐시 미반영 404(PGRST205)는 `0035` 를 이 부팅이 막 적용한 날의 정상 상태다(`ensureSchema` 는
  //   `daemon_heartbeat` 로만 캐시를 기다린다 · `market-pulse.mjs`·`candles.mjs` 선례) — 상한
  //   `SCHEMA_CACHE_RETRY.tries` 회까지는 슬롯을 남겨 **다음 드레인**이 다시 보낸다(⛔ 여기서 sleep 금지 — 종료 드레인을 늦춘다).
  //   ⚠️ 종료 드레인의 4xx 경고는 `daemon_logs` 블록이 이미 지난 뒤라 원격에 가지 않는다(수용 · 로컬 mlog 는 남는다).
  //   ⛔ throw 금지 · ⛔ 이 블록을 앞으로 옮기지 마라(G-DI10).
  if (!state.slots.sectorMap) return
  const sent = state.slots.sectorMap
  const fails = state.sectorMapFails
  try {
    await upsert(cfg, 'sector_map', [sent], 'id')
    // 후보 `CD` R1 — 보낸 것과 같을 때만 비운다. await 중 들어온 새 지도를 지우지 않는다.
    if (state.slots.sectorMap === sent) state.slots.sectorMap = null
    fails.missingSchema = fails.transient = 0
  } catch (e) {
    const cacheMiss = e instanceof MirrorError && e.isMissingSchema && fails.missingSchema < SCHEMA_CACHE_RETRY.tries
    if (cacheMiss) {
      fails.missingSchema += 1
      mlog(`sector_map 테이블 캐시 미반영 — 다음 드레인에 재시도(${fails.missingSchema}/${SCHEMA_CACHE_RETRY.tries})`)
    } else if (e instanceof MirrorError && e.isTransient) {
      fails.transient += 1
      if (fails.transient === 1 || fails.transient % 10 === 0) mlog(`sector_map push 일시 실패(${fails.transient}회 연속) — 다음 드레인에 재시도: ${e.message}`)
    } else {
      fails.missingSchema = fails.transient = 0
      if (state.slots.sectorMap === sent) state.slots.sectorMap = null
      markLog('warn', 'mirror', `섹터 지도 push 실패 — 웹 섹터 탭이 옛 지도에 머문다: ${e?.message ?? String(e)}`)
    }
  }
}

// ---------------------------------------------------------------------------
// 주문·체결 커서 (§1.4)
// ---------------------------------------------------------------------------

function readCursor() {
  const c = readJSON(CURSOR_FILE())
  const n = Number(c?.tradesLine)
  return Number.isFinite(n) && n >= 0 ? n : null
}

function writeCursor(n) {
  writeJSON(CURSOR_FILE(), { tradesLine: n, updatedAt: new Date().toISOString() })
}

function readTrades() {
  try {
    return readJSONL(TRADES_FILE())
  } catch (e) {
    // 손상된 줄 하나가 미러를 영구히 막지 않게 한다. 매매는 이 파일을 읽지 않는다.
    mlog(`trades.jsonl 판독 실패(무시): ${e.message}`)
    return null
  }
}

/** 커서가 없으면 **오늘(KST) 첫 레코드**에 맞춘다. 과거 이력은 백필하지 않는다. */
function initCursorIfMissing() {
  if (readCursor() !== null) return
  const records = readTrades()
  if (records === null) return
  const today = kstParts().isoDate
  let idx = records.length
  for (let i = 0; i < records.length; i++) {
    const ts = records[i]?.ts
    if (!ts) continue
    let d
    try {
      d = kstParts(new Date(ts)).isoDate
    } catch {
      continue
    }
    if (d === today) {
      idx = i
      break
    }
  }
  writeCursor(idx)
  mlog(`커서 초기화 — trades.jsonl ${idx}행부터 (오늘 ${today} 이전 이력은 밀어 올리지 않는다)`)
}

/**
 * 커서 이후의 레코드를 orders·fills로 밀어 올린다.
 *
 * **성공해야 커서가 전진한다.** 실패하면 같은 줄을 다음 주기에 다시 보내고,
 * `client_key` UNIQUE + `ignore-duplicates`가 중복을 흡수한다.
 */
async function pushTrades(cfg) {
  // 후보 `CD` R3 — 판독 **전에** 내린다. 아래 insert await 중 `markTrades` 가 다시 세운 신호를 끝에서
  // 지우면 새 체결이 다음 `markTrades` 까지 원격에 안 간다. 파일 손상·커서 최신 갈래는 내린 채로 둔다.
  state.tradesDirty = false
  let skipped = 0
  try {
    const records = readTrades()
    if (records === null) return // 파일이 깨졌다 — 재시도해도 같다
    const cursor = readCursor() ?? 0
    if (cursor >= records.length) return

    const rows = tradeRows(records.slice(cursor), state.schemaVersion)
    skipped = rows.skipped
    // orders가 먼저다. fills.ord_no가 가리킬 주문이 먼저 있어야 화면 조인이 비지 않는다.
    // ⛔ `client_key` 를 빼지 마라(`CE`) — 생략하면 충돌 대상이 PK 라 중복 재전송이 409 로 영구 실패한다.
    await insertIgnoreDuplicates(cfg, 'orders', rows.orders, 'client_key')
    await insertIgnoreDuplicates(cfg, 'fills', rows.fills, 'client_key')
    writeCursor(records.length)
  } catch (e) {
    // 어디서 던지든 옛 코드처럼 플래그를 남겨 다음 주기에 재시도한다(`failStreak` 는 run() 이 센다).
    state.tradesDirty = true
    throw e
  }
  if (skipped > 0) mlog(`trades ${skipped}건은 키 결손·미지 이벤트라 미러에서 제외했다`)
}
