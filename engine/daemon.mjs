#!/usr/bin/env node
/**
 * 트레이딩 엔진 데몬 — 장중 감시·집행 (docs/ARCHITECTURE.md §1, §2, §6, §9)
 *
 * GUI 자동 START(`gui/main/daemonControl.ts::AUTO_START_TIMES`) 기동 → 15:40 종료. 이 사이 LLM 0토큰.
 * 매 tick(기본 5초)마다:
 *   1) pending 주문 체결 확인 (30s 주기)
 *   2) 보유 종목 리스크 판정 (10s 주기) — 손절·트레일링·익절
 *   3) 관심 종목 진입 판정 (60s 주기, 15:15 이전만)
 *
 * 안전장치:
 *   - PID lock: 중복 실행 방지 (§9.5)
 *   - --dry-run: 주문 전송 없이 전 로직 검증 (§9.7)
 *   - live 모드 명시적 경고
 *   - 가격 sanity check로 이상 시세 스킵 (§9.4)
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { acquireAccountLock } from './accountLock.mjs'
import { DAEMON_END_HHMM, canOpenNewPosition, isListedHoliday, isTradingDay, kstMinuteMs, kstParts, marketPhase, previousTradingDay, regularOpenMinutes } from './calendar.mjs'
import {
  affordableQty,
  inNightBuyWindow,
  isNightExit,
  isOvernight,
  isUnsettledNightBuy,
  NIGHT_EOD_EXIT,
  NIGHT_STOP_FILE,
  nightActive,
  nightBaseDue,
  nightPlanFile,
  nightPlanProblem,
  nightSellSignal,
  nightSellTargets,
  orderDays,
  OVERNIGHT_KEY,
  planNightOrders,
  soldToday,
  startedBeforeAuction,
  withoutUnsettledNightBuys,
} from './nightClose.mjs'
import { runningDaemonPid, runningRolloverPid, waitLockSettle } from './daemonPid.mjs'
import { guardRemoteDaemon, hostIdPath, readOrCreateHostId } from './hostGuard.mjs'
import { CLOSED_SUSPECT_MIN_TICKERS, VOLUME_CHANGE_INTERVAL_MS, createSessionWatch } from './sessionWatch.mjs'
import { resolveIntradayTrigger } from './intradayTrigger.mjs'
import { strategyEntryBlock } from './strategyRules.mjs'
import { collectMarketPulseIntraday } from './marketPulseIntraday.mjs'
// 계좌 잠금 거부 메시지에 홀더의 데이터 루트를 싣는다 — 이 잠금이 존재하는 이유가
// "루트가 다른 두 데몬"이라, pid만으로는 사용자가 어느 쪽을 끌지 모른다.
import { DATA_ROOT } from './paths.mjs'
import { getPrice } from './kis/quote.mjs'
import { kisConfig, takeTokenInvalidations } from './kis/auth.mjs'
import { EI_KEY, isEiPosition } from './secondPullback.mjs'
import { GUEST_SLOT_EVERY, setLimiterRole } from './kis/limiter.mjs'
import {
  DEFAULT_DAILY_LOSS_PCT,
  dailyLossExitSignals,
  evaluateEntry,
  isLossExit,
  evaluateEiAfternoonExit,
  evaluateEodExit,
  evaluateHolding,
  isDailyLossBreached,
  isSaneLossPct,
  dailyLossVerdict,
  isStopLossArmed,
  isUnpricedSellFill,
  REASON,
  openingBookOf,
  openingCarryKRW,
  upgradeOpeningBasis,
  applySeenBasis,
  priceIsSane,
  reconcilePositions,
  resolveDailyLossLimit,
  sellFailureKind,
  takeProfitRetryGate,
  takeProfitStageKey,
  TP_RETRY_MAX,
} from './risk.mjs'
import {
  attachPending,
  executeSignal,
  hasPendingOrder,
  isAccountOrderReject,
  isNoRemainingCancelError,
  pendingAgeMs,
  resolvePendingOrders,
} from './executor.mjs'
import { cancel } from './kis/order.mjs'
import { getBalance, getOrderableCash } from './kis/balance.mjs'
import { isConfigured as telegramConfigured, notifyBlock, sendText } from './notify/telegram.mjs'
import { accountReportMessage, buyFillMessage, buyMessage, isolatedPendingMessage, reconcileMessage, sellFillMessage, sellMessage, unconfirmedTimeoutMessage } from './notify/templates.mjs'
import {
  consumeLateMirrorActivation,
  initMirror,
  MIRROR_SCHEMA_RETRY_MS,
  mirrorStatus,
  markDailyRisk,
  markHeartbeat,
  markLog,
  markPositions,
  markRegime,
  markSectorMap,
  markSettings,
  markStrategies,
  markTrades,
  markWatchPrice,
  markWatchlist,
  stopMirror,
} from './mirror/index.mjs'
import { readConfig } from './mirror/rest.mjs'
import { deriveBootServerMs, startCommandPoller, stopCommandPoller } from './commands.mjs'
import {
  loadSettings,
  loadStrategies,
  positionBucket,
  positionsPath,
  readJSON,
  readJSONLTolerant,
  resolveActiveStrategies,
  DOWNTREND_MAX_POSITIONS,
  resolveActiveStrategy,
  statePath,
  terminateJSONLTail,
  writeJSON,
} from './state.mjs'
import { paramsFor } from '../scripts/decide-regime.mjs'
import { ensureLocalSeed } from '../scripts/seed-strategies.mjs'

const DRY_RUN = process.argv.includes('--dry-run')
const ONCE = process.argv.includes('--once') // 1틱 후 종료. 검증 자동화 전용.
const MODE = (process.env.TRADING_MODE ?? 'paper').toLowerCase()
const POLL_HOLDING_SEC = Number(process.env.POLL_HOLDING_SEC ?? 10)
const POLL_WATCH_SEC = Number(process.env.POLL_WATCH_SEC ?? 60)

/**
 * tick 시간 예산 — **관심종목 진입 탐색 루프에만** 건다 (WORK-2026-08-26-tick-budget).
 *
 * ★ **왜 필요한가.** 개별 호출은 전부 유계지만(fetch 13곳 타임아웃) **합계 예산이 없다.**
 *   `maybeHoldingPass` 가 관심 루프 안에서 후보마다 호출되고 시각을 매번 다시 읽으므로,
 *   보유 패스가 길어지면 다음 후보 앞에서 또 만기가 지나 **매 후보마다 보유 패스가 발동한다.**
 *   전면 지연(quote 5초 타임아웃) 시 tick 1회가 약 370초 — GUI 알림(180초)·클라우드
 *   v7(300초) 임계를 **정상 동작 중에 넘긴다.** 오경보가 반복되면 진짜 경보가 무시된다.
 *
 * ★ **자르는 대상이 진입 탐색인 이유.** 보유 감시·체결 조회·일일손실 청산은 반쪽에서 자르면
 *   손절을 잃거나 상태가 깨진다. 진입은 60초 주기라 원래 즉시성이 낮고, 잘려도 다음 바퀴가
 *   **끊긴 지점부터** 이어본다. `process.exit` 형 워치독을 쓰지 않는 이유는 스펙 §2 —
 *   데몬이 죽으면 손절 감시가 0 이 되고 재기동 경로가 없다(GUI 자동 START 는 `AUTO_START_TIMES` 슬롯 1회뿐).
 *
 * ★ **기본 120초의 근거.** 예산 검사가 후보 처리 **전**이라 통과 직후 최대 (보유 패스 31초 +
 *   quote 6.25초) ≈ 37초가 더 간다. 120 + 37 ≈ 157초 < 180초(GUI 알림 임계).
 *
 * ★ **clamp 한다.** 상한이 없으면 한 줄로 이 방어가 무력화되고, 하한이 없으면 관심 루프가
 *   통째로 죽는다. `httpTimeoutMs` 와 같은 규약(범위 밖·비수치는 조용히 기본값)이지만
 *   범위가 달라 재사용하지 않는다.
 */
export const TICK_BUDGET_DEFAULT_MS = 120_000
export const TICK_BUDGET_MIN_MS = 30_000
export const TICK_BUDGET_MAX_MS = 600_000

/**
 * `TICK_BUDGET_MS` 파싱. **export 하는 이유는 clamp 가 안전장치이기 때문이다** — 검증되지
 * 않는 안전장치는 조용히 회귀한다. 범위 밖·비수치는 던지지 않고 기본값으로 되돌린다
 * (`httpTimeoutMs`·`mirror/rest.mjs` 와 같은 규약 — 데몬을 기동 실패시키는 것보다
 * 안전한 기본값으로 도는 편이 낫다).
 */
export function parseTickBudgetMs(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return TICK_BUDGET_DEFAULT_MS
  const v = Number(raw)
  return Number.isFinite(v) && v >= TICK_BUDGET_MIN_MS && v <= TICK_BUDGET_MAX_MS
    ? v
    : TICK_BUDGET_DEFAULT_MS
}

const TICK_BUDGET_MS = parseTickBudgetMs(process.env.TICK_BUDGET_MS)

/**
 * 관심종목 라운드로빈 커서. **항상 0번부터 돌면 앞쪽 후보만 보고 뒤쪽은 영원히 못 본다** —
 * 예산으로 잘린 지점을 기억해 다음 tick 이 거기서 이어간다. 계획 길이는 장중에 바뀔 수
 * 있으므로(장중 브리핑) 범위를 넘으면 0 으로 되돌린다.
 */
let watchCursor = 0
// Market Pulse 일중 곡선 갱신 주기(초). 기본 1시간 — KIS 2회/회라 예산에 사실상 무영향이다
// (limiter 0.8건/초 = 48건/분). 0 이하면 끈다.
const MARKET_PULSE_INTRADAY_SEC = Number(process.env.MARKET_PULSE_INTRADAY_SEC ?? 3600)
// 기본값은 risk.mjs가 소유한다 — 두 곳에 두면 한쪽만 고쳤을 때 조용히 갈라진다.
const ENV_MAX_DAILY_LOSS_PCT = Number(process.env.MAX_DAILY_LOSS_PCT ?? DEFAULT_DAILY_LOSS_PCT)
// 국면값과 합쳐 기동 시 확정한다(main). 분모(baseEquityKRW)가 당일 고정이듯 한도도
// 고정이어야 한다 — 장중에 regime.json이 바뀌어 한도가 풀리면 트립 직전에 안전장치가
// 사라진다. 확정 전까지는 환경변수 값을 쓴다. 예외는 BG-2 규칙 31 의 **1회 강화** 하나뿐이다.
let maxDailyLossPct = ENV_MAX_DAILY_LOSS_PCT
// 후보 EF R4-2 — 계좌 단계 한도(env 하나 · `resolveDailyLossLimit(env, undefined)`). 기동 1곳에서만 대입한다.
//   `maxDailyLossPct` 는 이제 **단기 몫 단계** 한도다(현행 산식 · 하락장 −2 바닥 포함 · 규칙 31 강화 대상).
let accountDailyLossPct = ENV_MAX_DAILY_LOSS_PCT
// BG-2 규칙 31 ② — 기동 시 국면이 오늘 것이 아니었는가(기동 1회 대입) · 1회 강화 래치(되돌리지 않는다).
let bootRegimeStale = false
let lossLimitRechecked = false
const RESOLVE_PENDING_SEC = 30
const TICK_SEC = 5

const PID_FILE = statePath('daemon.pid')
// 드라이런이 실보유 포지션의 손절선·pending을 덮어쓰지 않게 파일을 가른다(state.positionsPath).
const POSITIONS_FILE = positionsPath(DRY_RUN)
const REGIME_FILE = statePath('regime.json')
// 드라이런과 실거래가 앵커를 공유하면, 장중 드라이런 기동이 아침 자동 START(`AUTO_START_TIMES`)에 확정한 실거래 기준을
// 덮어써 이후 재시작 때 잘못된 분모를 쓰게 된다. trades.jsonl처럼 여기도 분리한다.
const DAILY_RISK_FILE = statePath(DRY_RUN ? 'daily-risk.dryrun.json' : 'daily-risk.json')
const TRADES_FILE = statePath('trades.jsonl')
// 후보 BN R2-0 — 같은 날 재기동이 "과거 손상" 판정을 승계하는 마커. 파티션 무관 한 벌(trades.jsonl 이 한 벌이다).
const TRADES_DAMAGE_FILE = statePath('trades-damage.json')
// 하트비트 — 로컬 GUI 관측 전용. **어떤 판정에도 입력되지 않는다**(risk·rollover·settle-day
// 어느 것도 읽지 않는다). 그래서 드라이런/실거래로 파일을 가르지 않는다 — daemon.pid 공유로
// 두 모드는 애초에 동시 실행이 불가능하고(E-2), 하나여야 "마지막 세션이 어느 쪽이었나"를
// 장후에 알 수 있다.
const DAEMON_STATUS_FILE = statePath('daemon-status.json')
// 후보 DI-2 — 섹터 지도(표시 전용). 데몬은 읽어서 미러로 넘기기만 한다(어떤 판정에도 입력되지 않는다 · DI §7 불변식 1).
const SECTOR_MAP_FILE = statePath('sector-map.json')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * 표준출력 + 경보 줄만 클라우드 로그로 (SystemDesign §8.3 원격 지원).
 *
 * 패키징된 앱의 stdout은 어디에도 남지 않는다. 사용자가 문제를 보고해도 개발자는 그들의
 * PC를 볼 수 없으므로, **사람이 봐야 할 줄(🚨·⚠️)만** 골라 `daemon_logs`로 보낸다.
 * 미러 자신의 로그(`[mirror]`)는 제외한다 — 오프라인일 때 자기 실패를 자기가 밀어 올리려는
 * 무한 루프가 된다.
 */
const log = (msg) => {
  process.stdout.write(`${new Date().toISOString()} ${msg}\n`)
  if (msg.startsWith('[mirror]')) return
  if (msg.startsWith('🚨')) markLog('error', 'daemon', msg)
  // 🚫(차단 — 신규 진입 동결 등)도 사람이 봐야 할 줄이다(후보 BK 가 일부 경보를 🚨 에서 🚫 로 옮겼다).
  else if (msg.startsWith('⚠️') || msg.startsWith('🚫')) markLog('warn', 'daemon', msg)
}
const notifySafe = (msg) => sendText(msg).catch(() => ({ ok: false }))
// 여러 줄 알림 본문을 로그 한 줄로 접는다 — 알림과 로그가 같은 문장을 쓰는 곳(BM·BN)에서 GUI 로그 꼬리가 흩어지지 않게.
const oneLine = (msg) => msg.split('\n').filter(Boolean).join(' · ')

// 후보 `CB` R9-5 — 미러 사유 텔레그램은 세션당 최대 2건(실패 1 · 복구 1). 평문 · URL·키·사유 원문 미적재.
// 간격 숫자는 미러 상수에서 파생한다(리터럴을 두면 상수와 갈라진다).
const MIRROR_RETRY_MSG = [
  '⚠️ 웹 연결 끊김 — 매매·손절 감시는 정상',
  '웹 화면·원격 STOP·클라우드 감시자(Supabase)가 이 데몬을 못 봅니다.',
  `${MIRROR_SCHEMA_RETRY_MS / 1000}초마다 자동 재연결합니다(재시작 불필요).`,
].join('\n')
const mirrorRecoveredMsg = (min) => `✅ 웹 연결 복구 — 부팅 후 ${min}분\n웹 화면·원격 STOP·클라우드 감시자 재개`

// 후보 GV R3 — 파일에 쓰지 못한 보유 문서. 있는 동안은 **이것이 원본**이고 다음 tick 이 이어 쓴다.
// ⛔ 복사본을 두지 마라 — 같은 tick 의 뒤 변경(pending 부착·체결 반영)을 잃는다. 참조라야 그대로 따라온다.
let unsavedPositions = null
let unsavedRetryFails = 0 // tick 시작 재시도의 연속 실패(저장이 한 번이라도 되면 0)
let unsavedAlerted = false // 텔레그램은 프로세스당 1회
const UNSAVED_ALERT_FAILS = 3

/**
 * 포지션 저장. **`positions.json` 쓰기는 반드시 여기를 지난다** — 미러 갱신을 호출부마다
 * 따로 붙이면 언젠가 한 곳을 빠뜨리고, 그때 웹 화면이 실제와 다른 보유를 보여준다.
 * `markPositions`는 동기이며 매핑만 한다(네트워크는 드레인 루프가 담당).
 *
 * ⛔ **파일 쓰기 실패를 던지지 마라** (GV R3) — 던지면 그 tick 의 메모리가 버려져 방금 산 포지션이 사라지고(중복 매수·
 * 무감시 보유) 확정한 체결이 두 번 집계된다. Windows 에서는 다른 프로세스가 파일을 여는 순간 rename 이 `EPERM` 으로 진다.
 */
function savePositions(positionsData) {
  try {
    writeJSON(POSITIONS_FILE, positionsData)
    unsavedPositions = null
    unsavedRetryFails = 0
  } catch (e) {
    unsavedPositions = positionsData
    const why = e.code ?? e.message
    logTriggerOnce(`positions-save|${why}`, `⚠️ 보유 기록 저장 실패(${why}) — 메모리로 감시를 계속하고 다음 tick 에 다시 쓴다`)
  }
  markPositions(positionsData)
}

/** 지금 유효한 보유 문서 — 못 쓴 문서가 있으면 그것, 없으면 파일. **파일이 없으면 `null` 그대로다**(부재 = 모름 · 기본값은 호출부). */
function currentPositions() {
  return unsavedPositions ?? readJSON(POSITIONS_FILE)
}

/**
 * 못 쓴 보유 문서를 tick 시작에 1회 다시 쓴다 (GV R3-3·4). ⛔ 여기서 기다리며 반복하지 마라 — 동기 대기는 감시를 멈춘다.
 * tick 은 정상 완료되므로 하트비트 경보가 울리지 않는다 — 연속 실패의 신호는 이 알림뿐이다.
 */
function retryUnsavedPositions() {
  if (!unsavedPositions) return
  savePositions(unsavedPositions)
  if (!unsavedPositions) return
  unsavedRetryFails += 1
  if (unsavedRetryFails < UNSAVED_ALERT_FAILS || unsavedAlerted) return
  unsavedAlerted = true
  log(`🚨 보유 기록 저장 ${unsavedRetryFails}회 연속 실패 — 메모리로만 감시 중`)
  notifySafe(
    '🚨 보유 기록 저장 실패 — 파일에 쓰지 못하고 있습니다\n' +
      '손절·익절 감시는 메모리로 계속합니다. 지금 데몬이 꺼지면 최근 보유 변경이 사라집니다.\n' +
      '디스크가 가득 찼다면 주문이 걸린 종목은 체결 확인이 안 돼 감시가 멈춥니다.\n' +
      '→ 데몬을 끄지 말고 보유 기록 파일을 손으로 고치지 마세요 — 디스크 여유 공간을 먼저 확인하세요',
  )
}

// ---------- 하트비트 (GUI 관측 전용) ----------
// 쓰기 실패가 틱을 중단시키면 **관측이 감시를 죽인다.** 반드시 삼키고 로그만 남긴다.
// 종료 시 삭제하지 않는다 — 장후에 GUI가 "오늘 어느 모드로 돌았나"를 읽어 정산 명령을
// 안내한다(드라이런 플래그 짝 실수 방지).
let daemonStartedAt = null

function writeHeartbeat() {
  try {
    writeJSON(DAEMON_STATUS_FILE, {
      pid: process.pid,
      dryRun: DRY_RUN,
      mode: MODE,
      startedAt: daemonStartedAt,
      lastTickAt: new Date().toISOString(),
    })
  } catch (e) {
    log(`하트비트 기록 실패(무시): ${e.message}`)
  }
}

// ---------- PID lock (§9.5) ----------

/** @param running·say 시험 주입용. `say` 는 재확인과 덮어쓰기 사이에서 불린다. */
export function acquireLock({ running = () => runningDaemonPid({ strict: true }), say = log } = {}) {
  // ★ **데이터 루트가 비어 있을 수 있다** — 설치본의 첫 실행이 그렇다(단계 2.5 S4 실측).
  //   `writeJSON`은 스스로 mkdir하지만 아래 pid 쓰기는 raw `writeFileSync`이고, 그것이
  //   **데몬의 첫 쓰기**라 여기서 ENOENT가 나면 기동 자체가 불가능하다. 개발 모드에서는
  //   리포에 `state/`가 이미 있어 영영 드러나지 않는 결함이었다.
  mkdirSync(dirname(PID_FILE), { recursive: true })
  // 파일이 있는데 읽지 못하면 던진다 — 산 데몬의 락인지 모르는 채 덮지 않는다.
  const readText = () => {
    try {
      return readFileSync(PID_FILE, 'utf8')
    } catch (e) {
      if (e?.code === 'ENOENT') return null
      throw e
    }
  }
  // 판정하는 동안(조회 최대 5초) 다른 데몬이 잠금을 잡았을 수 있다 — 덮기 직전에 다시 읽어 다르면 처음부터(`GX` R3).
  let before
  let attempt = 1
  for (; ; attempt++) {
    before = readText()
    const existing = running()
    if (existing && existing !== process.pid) throw new Error(`daemon 이미 실행 중 (pid ${existing}). state/daemon.pid 확인.`)
    if (readText() === before) break
    if (attempt === 4) throw new Error('daemon 잠금을 잡지 못했습니다 — 판정하는 동안 state/daemon.pid 가 계속 바뀌었습니다.')
  }
  if (before !== null && Number(before) !== process.pid) say(`stale lock 감지 (pid ${Number(before)}), 재사용`)
  writeFileSync(PID_FILE, String(process.pid), { mode: 0o600 })
  const release = () => {
    try {
      const pid = Number(readFileSync(PID_FILE, 'utf8'))
      if (pid === process.pid) unlinkSync(PID_FILE)
    } catch {
      /* noop */
    }
  }
  process.on('exit', release)
  process.on('SIGINT', () => {
    log('SIGINT — 종료')
    release()
    process.exit(0)
  })
  process.on('SIGTERM', () => {
    log('SIGTERM — 종료')
    release()
    process.exit(0)
  })
  // ⛔ 남은 파일을 만난 기동은 1초 뒤에 자기 번호인지 다시 본다 — 위 재확인만으로는 두 기동이 함께 통과한다(32회 중 6회 실측 · `GX` F11).
  if (before !== null || attempt > 1) {
    waitLockSettle()
    if (readText() !== String(process.pid)) throw new Error('다른 데몬이 같은 순간에 잠금을 가져갔습니다 — 이 데몬은 기동하지 않습니다. state/daemon.pid 확인.')
  }
}

/**
 * 익일 라인 재배치가 도는 중이면 기동하지 않는다 (백로그 O-5 · `race:`).
 *
 * **`acquireLock()` 다음에 부른다 — 순서가 규칙이다.** 우리 `daemon.pid` 를 먼저 쓰고 상대를
 * 확인해야, 두 쪽이 "상대가 없다" 고 동시에 판단하는 창이 사라진다(재배치도 같은 순서로
 * `rollover.pid` 를 먼저 쓴다). 재배치가 `positions.json` 을 읽고 쓰는 사이에 데몬이 뜨면
 * 틱마다의 read-modify-write 가 **손절선 상향을 통째로 덮는다** — 조용히 사라지는 형태다.
 *
 * GUI 에도 같은 검사가 있지만(`checkStartBlocked`), 그것만으로는 `node engine/daemon.mjs`
 * 한 줄이 규칙을 우회한다. 여기서 던지면 `acquireLock` 이 걸어 둔 exit 훅이 pid 락을 지운다.
 */
export function refuseIfRolloverRunning() {
  const pid = runningRolloverPid()
  if (pid) {
    throw new Error(
      `익일 라인 재배치가 실행 중이다 (pid ${pid}). 지금 기동하면 포지션 파일을 덮어써 손절선 상향이 유실된다 — 완료 후 다시 시도하십시오. state/rollover.pid 확인.`,
    )
  }
}

/**
 * 계좌 단위 잠금 (단계 2.5 S2 · `accountLock.mjs`).
 *
 * **위 `acquireLock()` 다음에 부른다.** 같은 데이터 루트의 중복 기동은 그쪽이 더 구체적인
 * 메시지(`state/daemon.pid`)를 주므로 먼저 걸리게 두고, 이 잠금은 그것이 못 보는 축
 * — **루트가 다른데 계좌가 같은 경우** — 만 덮는다.
 *
 * 여기서 던지면 프로세스가 죽지만, `acquireLock`이 이미 `process.on('exit')`으로 pid 락
 * 해제를 걸어 둔 뒤라 파일이 남지 않는다.
 */
function acquireAccountLockOrExit() {
  const { release } = acquireAccountLock({
    cano: process.env.KIS_CANO,
    mode: MODE,
    root: DATA_ROOT,
    log,
  })
  // 잠그지 않은 경우(KIS_CANO 없음·생성 불가)에도 `release`는 no-op으로 온다 — 분기하지 않는다.
  // `exit`만으로 충분하다: `acquireLock`의 SIGINT·SIGTERM 핸들러가 `process.exit(0)`을
  // 부르고, 그것이 `exit`를 발생시킨다. 같은 신호에 핸들러를 두 벌 달면 어느 쪽이 먼저
  // 종료시키느냐에 해제가 걸리게 된다.
  process.on('exit', release)
}

// ---------- 플랜 로드 ----------

function todayPlanPath() {
  const p = kstParts()
  const date = `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
  return statePath(`plan-${date}.json`)
}

function loadTodayPlan() {
  return readJSON(todayPlanPath())
}

// ---------- 시세 안전 조회 ----------

/**
 * 시세 조회 연속 실패 경보 임계 (E-5 · 2026-08-25).
 *
 * **5회인 이유:** 보유 3종목이면 두 바퀴 남짓(약 20초)이다. 3회는 한 바퀴 안에서도 닿아
 * 네트워크 흔들림에 울고, 10회는 1분을 넘겨 손절 감시 공백이 길어진다.
 */
const QUOTE_FAIL_ALERT_STREAK = 5

// 종목별이 아니라 **조회 경로 단위** 스트릭이다 — 종목당 1회 실패는 흔하지만(EGW00201),
// 연속으로 이어지면 개별 종목 문제가 아니라 경로 문제다. 성공 1건이면 리셋된다.
let quoteFailStreak = 0
let quoteFailNotified = false

/**
 * 반대 방향 달력 점검(후보 `AW-2`) — 달력은 개장인데 정규장 시세의 누적거래량이 여러 종목에서
 * 간격 이상 멈춰 있으면 1회 알린다. 이미 받은 응답만 보고 KIS 호출은 0건이다.
 * ⛔ 반환값으로 어떤 분기도 바꾸지 마라 — 증상 알림이지 매매 차단이 아니다(스펙 §4B R6).
 */
const sessionWatch = createSessionWatch()
function alertSessionSuspect(isoDate) {
  const msg = [
    '⚠️ 달력 점검 — 휴장일 누락 의심',
    `오늘(${isoDate}) 정규장인데 ${CLOSED_SUSPECT_MIN_TICKERS}종목 누적거래량이 ${VOLUME_CHANGE_INTERVAL_MS / 60000}분 넘게 그대로입니다.`,
    '→ 휴장이 맞다면 engine/calendar.mjs 의 HOLIDAYS 에 추가하세요',
    '매매 판정은 바뀌지 않습니다.',
  ].join('\n')
  log(`⚠️ [AW] ${oneLine(msg)}`)
  notifySafe(msg)
}

/**
 * 시세 조회 + 실패 흡수.
 *
 * ★ **실패를 조용히 넘기지 않는다**(E-5). 예전에는 로그만 남기고 `null` 을 돌려줬는데,
 *   시세가 계속 오지 않으면 **손절 감시가 사실상 죽은 것인데도 사용자가 모른다.**
 *   `cashCheckFailStreak`(현금 조회) 와 같은 모양이되 **동결은 하지 않는다** — 감시를
 *   끄는 것이 목적이 아니다. 경보만 보내고 판정은 계속 돈다.
 *
 * `countFailure: false` — 실패를 `quoteFailStreak`(손절·익절 감시 경보)에 세지 않는다. 장 마감 뒤
 *   종가 패스(BR R2) 전용이다: 그 시각에는 감시가 없으므로 "감시가 값을 못 받는다" 경보는 거짓이다.
 *   로그 1줄은 그대로 남긴다. ⛔ 장중 경로에서 쓰지 마라 — 감시 구멍이 경보 밖으로 빠진다.
 */
async function fetchPriceSafe(ticker, { countFailure = true } = {}) {
  let q = null
  let reason = null
  try {
    q = await getPrice(ticker)
    // ★ **200 응답이라고 값을 받은 것이 아니다.** KIS 는 `rt_cd=0` 으로도 `stck_prpr` 가 빈
    //   응답을 준다. 그때 `q.price` 는 null 이고 호출부는 `priceIsSane(null, ·)` 에서 스킵하는데,
    //   이것을 성공으로 세면 **"값을 못 받는데 조용함" 의 절반이 경보 밖으로 빠진다.**
    //   실패와 같은 축으로 센다(2026-08-25 리뷰).
    if (q?.price == null) {
      reason = '응답에 현재가 없음(price=null)'
      q = null
    }
  } catch (e) {
    reason = e.message
  }

  if (reason == null) {
    // 성공하면 경보도 재무장한다 — 다음 연속 실패 구간에서 다시 알린다.
    quoteFailStreak = 0
    quoteFailNotified = false
    // 달력 점검(`AW-2`)이 무엇을 던져도 손절 감시 시세를 잃지 않는다.
    try {
      const now = new Date()
      const isoDate = kstParts(now).isoDate
      const seen = sessionWatch.observe(ticker, q.volume, {
        phase: marketPhase(now),
        isoDate,
        listedHoliday: isListedHoliday(now),
        halted: q.status?.tempStop === 'Y',
        nowMs: now.getTime(),
      })
      if (seen === 'ALERT') {
        alertSessionSuspect(isoDate)
      }
    } catch (e) {
      log(`[AW] 달력 점검 관측 실패(무시): ${e.message}`)
    }
    return q
  }

  if (!countFailure) {
    log(`[${ticker}] 시세 조회 실패(종가 패스 · 감시 경보 집계 제외): ${reason}`)
    return null
  }
  quoteFailStreak += 1
  log(`[${ticker}] 시세 조회 실패(${quoteFailStreak}회 연속): ${reason}`)
  if (quoteFailStreak >= QUOTE_FAIL_ALERT_STREAK && !quoteFailNotified) {
    quoteFailNotified = true
    log(`⚠️ 시세 조회 ${quoteFailStreak}회 연속 실패 — 손절·익절 감시가 값을 받지 못하고 있습니다`)
    // 원 오류(reason)는 위 로그에만 — 본문은 사람 말(후보 BK §4.3).
    notifySafe(
      `🚨 시세 조회 ${quoteFailStreak}회 연속 실패\n` +
        `손절·익절 감시가 값을 받지 못하고 있습니다.\n` +
        `→ 보유 종목이 있다면 HTS 에서 직접 확인하세요`,
    )
  }
  return null
}

// ---------- 상태 ----------

let lastHoldingTick = 0
let lastWatchTick = 0

// ---------- 보유 가격 저장 스로틀 · 종가 패스 (후보 BR) ----------
// 보유 패스는 10초마다 시세를 받지만 tick 마다 파일을 다시 읽으므로, 저장하지 않은 관측값은 그 tick
// 이 끝나면 버려진다 — 화면·정산·재배치·일일 손실 판정이 묵은 값을 먹었다. 가격만 바뀐 경우는
// **60초에 1회 이하 · 변했을 때만** 기존 `savePositions` 로 남긴다(파일+미러 동반 · 새 경로 없음 ·
// 2026-10-01/10-08 사용자 승인 범위 · 환경변수 아님).
const PRICE_SAVE_SEC = 60
let lastPriceSaveSec = 0

/** 가격만 바뀐 저장을 지금 할 것인가. `changed` 저장이 이미 같은 일을 하므로 그때는 거짓. */
export function priceSaveDue({ changed, priceDirty, nowSec, lastPriceSaveSec: last }) {
  return !changed && priceDirty && nowSec - last >= PRICE_SAVE_SEC
}

// 15:35~15:40 종가 1회 기록. 데몬의 마지막 보유 패스는 15:29:5x(POST_AUCTION)라 그 값은 15:20 직전
// 체결가다(AU-3 의 "15:20 관측값 < 종가"). 래치는 프로세스 단위 — 같은 날 재기동이면 다시 돌지만
// 종가를 다시 쓰는 것이라 무해하다. 시도 상한 3회 · 30초 간격(KIS 최대 3N/일 · 2026-10-08 승인).
// 시작이 15:35 인 이유(BR-2 R1): 15:30:0x 관측값이 2/2 표본에서 D봉 종가와 달랐다(종가 단일가
// 마감 직후 미확정 추정). 5분 여유를 둔다 — ⛔ 시도 횟수·간격·연속 동일 확인을 더하지 마라(KIS 증가 · 제0원칙).
// 이 값은 이제 표시·폴백용이다 — 장후 재배치의 종가 원천은 오늘 D봉(`engine/summary.mjs::closeOf`).
export const CLOSING_PASS_START_HHMM = 1535
// 데몬 종료 시각(KST HHMM) — 리터럴의 소유자는 `engine/calendar.mjs` 다(DI-2). 기존 소비자를 위해 재export 한다.
export { DAEMON_END_HHMM }
const CLOSING_PASS_MAX_TRIES = 3
const CLOSING_PASS_GAP_SEC = 30
const closingPass = { done: false, attempts: 0, lastAttemptSec: 0 }

// 거래일 조건은 `phase === 'CLOSED'` 가 소유하고 시작 시각은 그 위의 하한(15:35)이다 — `marketPhase` 는 비거래일을 HOLIDAY 로,
// 거래일 15:30 이후만 CLOSED 로 낸다(calendar.mjs::sessionPhaseByClock · 그 전 시각은 PRE_MARKET).
// 끝 시각은 남긴다 — 15:40 이후 tick(종료 판정 직전)이나 늦은 수동 기동이 KIS 를 부르지 않게.
export function closingPassDue({ phase, hhmm, done, attempts, nowSec, lastAttemptSec }) {
  return (
    phase === 'CLOSED' &&
    hhmm >= CLOSING_PASS_START_HHMM &&
    hhmm < DAEMON_END_HHMM &&
    !done &&
    attempts < CLOSING_PASS_MAX_TRIES &&
    nowSec - lastAttemptSec >= CLOSING_PASS_GAP_SEC
  )
}

// ---------- KIS 임대 관측 (BG-1 규칙 26 · 실측 M1 의 원천) ----------
// 임대(브리핑과 한도를 시간 칸으로 나누는 구간) 동안 보유 패스 시작 시각을 모아 종료 시 1줄로 남긴다.
// ⛔ 텔레그램 금지 — 손절 경보와 같은 채널이다. 로그 접두사도 ⚠️·🚨 를 쓰지 않는다(원격 로그 대상 아님).
let leaseStartedMs = null
let leaseHoldingStarts = []

/**
 * 보유 패스 시작 시각들 → 횟수·간격 평균·최대(초). 간격이 없으면(0·1건) 평균·최대는 null.
 * @param {number[]} startsMs
 */
export function summarizeHoldingIntervals(startsMs) {
  const gaps = []
  for (let i = 1; i < startsMs.length; i++) gaps.push((startsMs[i] - startsMs[i - 1]) / 1000)
  return {
    count: startsMs.length,
    avgSec: gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null,
    maxSec: gaps.length ? Math.max(...gaps) : null,
  }
}

function onLeaseChange(active) {
  if (active) {
    leaseStartedMs = Date.now()
    leaseHoldingStarts = []
    log(`KIS 임대 시작 — 브리핑과 한도를 시간 칸으로 나눈다 (데몬 ${GUEST_SLOT_EVERY - 1}/${GUEST_SLOT_EVERY} 칸)`)
    return
  }
  if (leaseStartedMs === null) return
  const s = summarizeHoldingIntervals(leaseHoldingStarts)
  const f = (v) => (v === null ? '-' : v.toFixed(1))
  log(
    `KIS 임대 종료 — 전체 한도 복귀 · 임대 구간 ${Math.round((Date.now() - leaseStartedMs) / 1000)}초 · ` +
      `보유 패스 ${s.count}회 · 간격 평균 ${f(s.avgSec)}초 · 최대 ${f(s.maxSec)}초`,
  )
  leaseStartedMs = null
}
let lastResolveTick = 0
let cashCheckFailStreak = 0 // 주문가능현금 조회 연속 실패
let entryFrozen = false // 신규 진입만 동결. 손절·익절 감시는 계속 돈다.
const insufficientCashNotified = new Set() // 현금 부족 알림은 종목당 하루 1회
const invalidAmountNotified = new Set() // 주문금액 산출 실패 알림도 종목당 하루 1회

// ---------- 매도 수량 원장 (E-6 §4.2) ----------
//
// 기동 잔고 대조가 **이미 받아 온** 스냅샷을 상한으로 삼는다 — KIS 호출은 1회도 늘지 않는다.
// `null` = 전 종목 미지(가드 no-op). ⚠️ **조회 실패를 빈 Map 으로 두지 마라** — 빈 Map 은
// "전 종목 보유 0" 이라 그날 매도가 전멸한다. 드라이런·조회 실패·예외는 전부 null 이다.
// 파일·DB 에 쓰지 않는다(프로세스 메모리 전용 · 재기동하면 실측 스냅샷이 다시 심긴다).
let heldQtyByTicker = null
// L0 C2 — 기동 대조가 이미 받은 `getBalance()` 응답의 계좌 요약(예수금·총평가). **보고 전용**이다 —
// 어떤 판정도 이 값을 읽지 않는다(⛔ 판정 입력으로 쓰지 마라 · KIS 호출 +0 의 근거가 이 재사용이다).
// `null` = 조회하지 않았거나(드라이런) 실패했다 — 보고서는 "확인 불가" 로 적는다.
let bootBalanceSummary = null
const sellClampNotified = new Set() // 매도 수량 하향 알림은 종목당 하루 1회
const noSellableQtyNotified = new Set() // 보유 0 차단 알림도 종목당 하루 1회
const unknownSellNotified = new Set() // 매도 접수 불명 알림도 종목당 하루 1회 (GV R4-2)

/**
 * 기동 잔고 스냅샷 → 원장. **`qty`(=hldg_qty)를 쓴다.**
 * ⛔ `availableQty`(ord_psbl_qty)를 쓰지 마라 — 그 값은 미체결 매도만큼 줄어들어
 *    **우리 자신의 pending 이 다음 매도를 깎는다.**
 * 키는 문자열이다 — `Number()` 로 바꾸면 '005930' 의 앞 0 이 사라진다.
 */
export function initHeldQty(brokerPositions) {
  const map = new Map()
  for (const p of brokerPositions ?? []) {
    // 손상값·0 이하는 키를 만들지 않는다(= 미지로 남긴다 → 무검사 통과).
    // 티커 부재를 String() 에 넘기면 'undefined' 키가 생겨 그 규약이 깨진다.
    if (p?.ticker == null || p.ticker === '') continue
    if (Number.isInteger(p.qty) && p.qty > 0) map.set(String(p.ticker), p.qty)
  }
  return map
}

/**
 * 확정 체결을 원장에 반영한다 (GW). 확정 뒤 보유 = **주문 전 보유(`baseQty`) ± 체결수량** — 매도는 거기에 "기동 잔고를 넘지 않는다" 를 더한다.
 * ⛔ 원장의 지금 값에 체결을 더하거나 빼는 식으로 되돌리지 마라 — 재기동 전에 낸 주문의 체결은 기동 잔고에 이미 들어 있어 두 번 세고
 *    (10주 중 5주 익절 → 재기동 → 원장 0 → 남은 5주의 손절이 "보유 0" 으로 막힌다), 산 종목은 두 배로 센다. 재기동이 없으면 두 식이 같다 —
 *    종목당 미체결은 하나라, 확정까지 원장은 주문을 낼 때의 값(= baseQty) 그대로다.
 * `baseQty` 가 없으면(원장 없던 프로세스가 낸 주문) 체결이 지금 값에 들었는지 모른다 — 매도는 지금 값이 상한이라 그대로 두고, 매수는 모름으로 되돌린다.
 * 매도에서 지금 값이 `baseQty` 보다 크면 `baseQty` 가 작게 틀렸거나(먼젓번 기동 잔고가 산 수량을 일부만 봤다) 앞선 매도가 아직 잔고에 안 보이는 것이다.
 * 둘을 구분할 수 없어 지금 값을 둔다 — 앞의 경우에 빼면 남은 보유의 손절이 막힌다.
 * **추정으로는 없던 키를 만들지 않는다** — 스냅샷에 없던 티커의 실보유는 우리가 모르는 값이고(UNTRACKED 가능), 추정 상한으로 매도를 깎으면
 * 손절이 부분 집행된다. `baseQty` 는 기동 잔고 원장(키 부재 = 0)에서 온 값이라 추정이 아니고, 오늘 산 종목의 키를 만든다(후보 BO R9).
 * 체결 수량이 손상값이거나 결과가 음수면 키를 지운다(= 모르게 됐다).
 */
export function applyFillToHeldQty(map, fill) {
  if (!map) return
  const key = String(fill?.ticker)
  const { filledQty: q, baseQty: base, side } = fill ?? {}
  const intact = Number.isInteger(q) && q >= 0
  if (intact && side !== 'buy' && (!Number.isInteger(base) || map.get(key) > base)) return
  const held = side === 'buy' ? base + q : Math.min(map.get(key) ?? Infinity, base - q)
  if (intact && Number.isInteger(base) && held >= 0) map.set(key, held)
  else map.delete(key)
}

/** 키 삭제 = 미지로 되돌림. 미확정 **매수** 상한 만료(접수 여부를 모르게 된 순간)가 부른다. */
export function forgetHeldQty(map, ticker) {
  if (!map) return
  map.delete(String(ticker))
}

/** 원장이 아는 상한. 모르면 null(=무검사 통과). */
const heldQtyOf = (ticker) => heldQtyByTicker?.get(String(ticker)) ?? null

/**
 * 주문 전 브로커 보유 = `pendingOrder.baseQty` (후보 BO §3.1 · KIS 0회). 잔고 증분 확정의 기준점이다.
 * - 원장 null(드라이런·기동 잔고 실패) → null
 * - 키 있음 → 그 값
 * - 키 없음 · 매수 · 로컬에 그 종목 포지션 없음(신규 진입) → 0 (기동 스냅샷에 없었고, 이후 데몬
 *   매수는 R9 로 키를 만든다)
 * - 그 밖 → null (모른다 — 기준점을 지어내지 않는다)
 */
export function baseQtyOf(map, ticker, side, positions) {
  if (!map) return null
  const key = String(ticker)
  if (map.has(key)) return map.get(key)
  // ponytail: 0 은 KIS 값이 아니라 "기동 잔고 원장에 키가 없으면 0 으로 본다" 는 추론이다 — 기동 뒤 HTS 로
  //   같은 종목을 정확히 Q주 수동 매수하고 우리 주문이 미체결이면 FILLED 로 오판할 수 있다(Q4 운영 전제로 수용).
  if (side === 'buy' && !(positions ?? []).some((p) => String(p.ticker) === key)) return 0
  return null
}

// ---------- 전략 테이블 (WORK-2026-08-17-stage-4-strategies §④ S2) ----------
//
// **기동 시 1회 로드하고 장중에 갱신하지 않는다.** 활성 매핑을 장중에 바꾸면 진입 게이트가
// 틱 사이에 흔들리는데, 그 자체가 사용자에게 예측 불가능한 매매 동작이다. GUI 편집은 데몬
// 재기동을 유도한다(스펙 §④ S3 · "데몬 가동 중 편집 잠금"). 이 상수는 재기동 게이트가
// 없어도 값이 흔들리지 않게 한다.
//
// **호환 fallback.** 파일이 없거나 매핑에서 활성 전략을 못 찾으면 `paramsFor()`(구 경로)로
// 자연스럽게 폴백한다 — S1 이전에 열린 포지션이나 GUI UI 도입 전 사용자에게 매매가 끊기지
// 않게 한다. fallback 은 로그로 사실을 남긴다(조용히 접지 않는다).
let strategies = null // strategy_key → strategy (snake_case)

/**
 * 알림 표시용 전략 이름(후보 DJ · 웹 칩과 같은 `display_name`). **표시 전용** — 판정은 이 값을 읽지 않는다.
 * 키·맵·이름을 모르면 null(알림은 종전 `전략 <진입 근거 요약>` 으로 돌아간다 · 지어내지 않는다).
 */
function strategyDisplayName(key) {
  const name = key != null ? strategies?.[key]?.display_name : null
  return typeof name === 'string' && name.trim() !== '' ? name.trim() : null
}
let settings = null // { uptrend_strategy_keys: [...], <regime>_max_positions, <regime>_exposure_pct, ... }
let activeStrategyKey = null // 현재 국면의 활성 전략 key (하트비트가 이 값을 옮긴다)

let lastFallbackCause = null // 같은 원인의 fallback 로그 중복 억제 (④ §6.1 · 14회차 R2)

/**
 * 현재 국면의 **포트폴리오 단위** 진입 게이트 파라미터 (스펙 ④ §6.1 · §6.3). 판정 시점의
 * `regime.regime` 을 그대로 인자로 받는다 — 저장된 activeStrategyKey 는 하트비트용이지 판정
 * 원천이 아니다(장중 국면 전환이 있으면 새 국면의 매핑을 즉시 반영해야 한다).
 *
 * **후보별 전략 파라미터를 반환하지 않는다** — 손절·익절·수량은 계획 편성 시점에 후보에
 * embedded 로 확정됐고 tick 은 그 값만 소비한다(매 tick 재조회는 이중 진실 · §6.5).
 * 여기서 정하는 것은 `evaluateEntry` 의 두 게이트뿐이다: `allowNewEntry`(risk.mjs:319) ·
 * `maxPositions`(국면 동시보유 상한 · 전 보유 · EU ②).
 *
 * 활성 전략이 하나도 없으면 fail-closed 로 접는다 — 두 필드를 **명시적으로** 0/false 로 덮는다.
 * `...base` 는 `paramsFor(실제 국면)` 이라 UPTREND 면 maxPositions=5 를 물려받는데, 그걸 안
 * 덮으면 실제 방어가 `allowNewEntry` 하나뿐이 된다(④ 7회차 Z6).
 */
function currentRegimeParams(regime) {
  const r = resolveActiveStrategies(regime, settings, strategies)
  activeStrategyKey = r.list[0]?.key ?? null // 하트비트 표시용 첫 번째 (④ §9)

  if (r.list.length === 0) {
    // settings 로드 실패 · 매핑 실패 · 활성 전략 0 · DOWNTREND. 신규 진입 0 이 안전 방향이다.
    // **경보는 warnings 가 있을 때만** — warnings 가 비었다는 것은 §5.2 절차 1 반환(DOWNTREND ·
    // 국면 미판정)이고 그건 정상이고 장기 지속되는 상태다. 무조건 울리면 DOWNTREND 인 날마다
    // 알림 1건 + 하루 ~2,000줄 로그가 나가고 그 피로가 진짜 실패를 덮는다.
    // ⚠️ 아래 fallback return 은 이 조건 밖이다 — 매매 동작은 warnings 유무와 무관하게 같다.
    if (r.warnings.length > 0) {
      const cause = r.warnings.join(' · ')
      // 진짜 실패는 사용자가 고칠 때까지 매 tick 재현된다 — 같은 문장이 쌓이면 loadSettings 의
      // stderr 가 GUI readLogTail 에서 자기 경보에 밀린다. 원인이 바뀔 때만 다시 찍는다.
      if (cause !== lastFallbackCause) {
        log(`⚠️ 활성 전략 결정 실패 — ${cause} · fail-closed (신규 진입 0)`)
        lastFallbackCause = cause
      }
      notifyBlock({
        title: '활성 전략 결정 실패',
        cause,
        // ⑤ §9.3.3 — 배열이 비는 경로(규칙 10 이 무효 참조를 제거)에서는 사용자가 **직접 고르기
        // 전까지 신규 진입이 멈춘다.** 그 사실을 문구가 말하지 않으면 원인을 알 수 없다.
        guide:
          'GUI 전략 탭에서 국면별 전략을 선택하세요 · 선택 전까지 신규 진입이 멈춥니다 ' +
          '(state/settings.json · state/strategies.json 확인)',
        marker: 'strategy-fallback',
      })
    }
    let base
    try {
      base = paramsFor(regime?.regime ?? 'DOWNTREND')
    } catch {
      base = paramsFor('DOWNTREND') // 알 수 없는 국면 문자열
    }
    return { ...base, maxPositions: 0, allowNewEntry: false }
  }

  lastFallbackCause = null // 복구되면 리셋 — 재발 시 다시 한 번 찍힌다
  if (regime?.regime === 'DOWNTREND') {
    // CN R8-1 · CN-4 R5 — 하락장 예외. 목록은 resolveActiveStrategies 가 허용 목록 ∩ 하락장 매핑으로
    // 만든다(P1). `entryStrategyKeys` 는 **여기서만** 싣는다 — evaluateEntry 가 그 밖 후보를 거부한다(P5 ·
    // 매핑에서 뺀 키의 손편집 계획도 여기서 막힌다). 국면 상한은 상수(합산 · 목록 길이 무관).
    return {
      maxPositions: DOWNTREND_MAX_POSITIONS,
      allowNewEntry: r.list.some((x) => x.strategy.allow_new_entry),
      entryStrategyKeys: r.list.map((x) => x.key),
    }
  }
  return {
    // 국면 동시보유 상한 — 원천은 settings.<regime>_max_positions (④ §6.3 · 전략 정원과 별개 축).
    maxPositions: r.regimeMaxPositions,
    // ⚠️ 이 OR 은 **국면 전체 정지** 축이다(전 전략이 false → 국면 진입 0). 전략별 정지는
    //    계획 편성(§7.2)과 후보 루프(§7.4b)가 따로 잡는다 — A(true)·B(false) 조합에서 이 값은
    //    true 라 B 를 못 막는다. 세 층은 역할이 다르므로 전부 남긴다.
    allowNewEntry: r.list.some((x) => x.strategy.allow_new_entry),
  }
}

// 일일 손실 청산 (§6.1-5, §9.2)
const DAILY_LOSS_EXIT_DEADLINE_SEC = 300 // 트립 후 5분

// 미체결 지정가 주문 만료 (§6.2)
const PENDING_STALE_SEC = 90
const PENDING_CANCEL_MAX = 3
const PENDING_CANCEL_RETRY_SEC = 60
const pendingCancelAlerted = new Set() // 취소 실패 경보는 종목당 1회

let dailyLossTripped = false // **영구 래치** — 어떤 경로에서도 false로 되돌리지 않는다 · 트립 = 전 포지션 청산 + 오늘 신규 매수 0
let dailyLossTrippedAt = 0 // epoch sec
let dailyLossSettledLogged = false // "청산 완료" 로그 1회
const dailyLossGivenUpAlerted = new Set() // 포기 경보는 티커당 1회
let dailyLossOverdueAlerted = false // 데드라인 경보 1회

// 원격 STOP flag (WORK-2026-08-16 §③-4). 명령 큐 폴러가 세우고, tick 은 신규 진입만 스킵한다.
// 종료 자체는 main() while 루프가 tick 완료 후 결정한다 — in-flight 매도·pending 해제가
// 반쪽에서 잘리지 않게. SIGTERM 자기전송이 아닌 이유가 이것이다.
let shutdownRequested = false
// tick 이 60초 넘게 안 끝나는 병리적 상황용 fail-safe(스펙 §③-4 후단).
const SHUTDOWN_DEADLINE_SEC = 60

// 당일 손익 지표 (§6.1-5)
// 당일 시작 자산. **한 번 양수로 확정되면 불변** — 분모가 수축하면 과잉 트립한다(BM R3).
// 0 → 양수 전이는 기동 확정과 `lateBaseEquityPass` 두 곳뿐이고 양수 → 다른 값 전이는 없다.
// 0 인 동안은 일일 손실 판정이 비활성이고 신규 진입이 동결된다(BM R5).
let baseEquityKRW = 0
// BM — 기동 조회가 **실패**로 끝났을 때만 채워진다. null = 재시도 대상 아님(확정됨·진짜 0·포기).
let lateBase = null // { attempts, lastAttemptMs, error }
// BM — 기동 시 오늘 주문 행 때문에 KIS 확정을 포기했다(M3 는 이미 나갔다 · 기동 경고 중복 방지).
let baseEquityGaveUp = false
let realizedPnlToday = 0 // 당일 실현손익 누계(원)
// 후보 DE — 오늘·직전 거래일 손실 청산 종목(티커 문자열). `null` = 모름(기동 판독 실패) → 그 규칙을 가진
// 전략만 진입하지 않는다(`strategyEntryBlock`). 기동 1회 재생 + 장중 확정 매도로만 늘어난다(줄지 않는다 —
// 자정을 넘겨 도는 데몬은 어제 것을 하루 더 들고 가는데, 그 방향은 진입을 줄이는 쪽이다).
let lossExitTickers = null
// 후보 DT — 장 시작 보유 장부(R1). `null` = 장부 없음(이행일·기준 자산 미확정) → 이월분 0(현행 산식 · Q7).
// 대입은 기준 자산 확정(commitBaseEquity)·같은 날 재기동 판독·보유 패스 기준가 승격 세 곳뿐이다.
let openingBook = null
// 후보 DT §Q-보완-D — 지연 확정 대기(`lateBase`) 동안 보유 패스가 받은 기준가(stck_sdpr). 티커 → { date(KST), basis }.
// 확정 시 장부에 `basisSource:'kis'` 로 싣는다 — 없으면 확정 뒤 첫 판정이 현행 산식이다(T7 잔존). 메모리 전용 · KIS +0.
// 쓰는 곳 = 보유 패스 1곳 · 읽는 곳 = 지연 확정 1곳(성공·포기 모두 비운다). 기동 확정 경로는 쓰지 않는다(시세 전이라 비어 있다).
const lateSeenBasis = new Map()
// 후보 DT R8 — 오늘 체결가 불명 매도가 난 티커. `null` = 모름(기동 판독 실패) → 이월분이 전 티커 엄격 쪽(`max(K,0)`).
// 기동 1회 재생 + 장중 확정 체결로만 늘어난다(줄지 않는다).
let unpricedSellTickers = new Set()

// 매도 주문 실패 스트릭 (§9.6). 손절·익절·청산 **모든** 매도 경로가 같은 상한을 받는다.
const sellFailStreak = new Map() // ticker → { count, lastAt }
const sellFailAlerted = new Set() // 연속 실패 경보는 티커당 1회
// DQ Q2·Q3 — 익절 실패는 위 스트릭 밖에서 센다(손절 억제 문턱을 낮추지 않게). 키 `${ticker}|${차수 idx}`.
// 메모리 전용(R6) — 재기동 시 지워져 다음 기동에 재개된다(저장 상태 불변 · 같은 파일의 sellFailStreak 관례).
const tpFailStreak = new Map() // key → { count, lastAt(ms) }
const tpGaveUpAlerted = new Set() // 익절 보류 알림은 (티커·차수)당 1회
const stopLossUnarmedAlerted = new Set() // 손절 감시 없음 경보도 티커당 1회 (틱마다 쏘면 마비된다)
// 장중 트리거 로그는 **종목·사유당 1회** (모든 틱에 발동하는 경로다). 티커만 키로 쓰면
// 사유가 바뀌었을 때(산출 불가 → maxPrice 초과) 두 번째 사유가 조용히 묻힌다.
// clear 지점은 없다 — 데몬은 매 거래일 재기동되므로 사실상 하루치다(위 세 Set 과 같은 관례).
const triggerLogged = new Set()
function logTriggerOnce(key, msg) {
  if (triggerLogged.has(key)) return
  triggerLogged.add(key)
  log(msg)
}

/**
 * ⭐ **터틀 `maxPrice` 컷 관측 로그** (스펙 ⑤ §14 M-11 잔여 · `G-D63`).
 *
 * 돌파 후보가 진입 상한 위에서 돌면 `engine/risk.mjs:338` 이 **조용히** 컷한다. 그래서 진입 0 인
 * 날에 *배정이 애초에 없었던 것*인지 *매일 상한에 잘린 것*인지 구분이 안 된다 — 그 침묵이
 * `S3.1` 에 리뷰 6바퀴를 태웠다. 여기서 재는 것은 체결률이 아니라 **침묵 감지**다.
 *
 * ⛔ **로그만 한다** — `continue`·`return` 을 넣지 마라. 컷의 소유자는 `risk.mjs` 하나이고
 *    제어 흐름을 이중화하면 판정이 두 곳으로 갈린다.
 * ⛔ **`BREAKOUT` 한정이다** — `LIMIT_ON_DIP`(눌림목)은 상한 위에서 도는 것이 **정상 상태**라
 *    조건을 빼면 후보 전원이 매일 찍어 로그가 마비된다(§8.3 규칙 5 가 경계한 것).
 */
function noteAboveMax(c, price) {
  const e = c?.entry
  if (e?.mode !== 'BREAKOUT') return
  if (!Number.isFinite(e.maxPrice) || !(price > e.maxPrice)) return
  logTriggerOnce(
    `${c.ticker}|above-max`,
    `${c.ticker} 진입 상한 초과 [above-max] — 현재가 ${price} > maxPrice ${e.maxPrice} (관측용 · 컷은 risk.mjs)`,
  )
}
const SELL_FAIL_MAX = 3
// 상한 도달 후 이 시간이 지나면 1회 재시도를 허용한다. 영구 중단이면 30초짜리 일시 장애
// (EGW00201·5xx·네트워크)로 그 종목의 손절이 당일 봉인된다 — 손절 상실이 예산 소모보다 비싸다.
const SELL_FAIL_COOLDOWN_SEC = 60

// ---------- 메인 tick ----------

async function tick() {
  const now = Math.floor(Date.now() / 1000)
  // 관심 루프 예산의 기준점. **tick 시작**이지 루프 시작이 아니다 — 예산이 지키려는 것은
  // 루프 길이가 아니라 tick 전체 소요(=하트비트 간격)다.
  const tickStartMs = Date.now()
  const phase = marketPhase()

  if (phase === 'HOLIDAY') return
  if (phase === 'PRE_MARKET') return

  const positionsData = currentPositions() ?? { updatedAt: null, positions: [] }
  retryUnsavedPositions()
  const regime = readJSON(REGIME_FILE) ?? { params: {} }
  // BG-2 규칙 31 ③ — 기동 시 국면이 stale 이었던 날, 데몬 가동 중 브리핑이 오늘 국면을 처음 쓰면 한도를
  //   **1회 · 강화 방향으로만** 다시 계산한다(예전엔 장중 브리핑 = STOP→START 재기동이 이 일을 했다).
  //   보유 패스·일일 손실 판정보다 앞이어야 그 tick 판정이 새 한도를 본다. 실패해도 데몬은 죽지 않는다.
  const lossRecheck = recheckDailyLossLimit({
    bootRegimeStale,
    rechecked: lossLimitRechecked,
    regime,
    today: kstDate(),
    current: maxDailyLossPct,
    compute: () => computeDailyLossLimit({ regimeRaw: regime, today: kstDate(), settings, strategies }),
  })
  lossLimitRechecked = lossRecheck.rechecked
  if (lossRecheck.action !== 'skip') {
    if (lossRecheck.action === 'tighten') maxDailyLossPct = lossRecheck.pct
    log(`일일 손실 한도 재검사(오늘 국면 첫 관측 · 1회) — ${lossRecheck.detail}`)
  }
  const plan = loadTodayPlan()
  // 진입 게이트 파라미터의 원천을 여기서 확정한다 (§④ S2 · 스펙 ④ §6.1). 활성 전략 목록에서
  // 뽑은 포트폴리오 값이 `regime.params` 위치를 대체한다. **regime 객체 자체를 mutate 하지 않는다** —
  // markPlanAndRegime 이 미러로 밀어 올리는 원본이라 소급 오염이 걱정된다.
  const regimeParams = currentRegimeParams(regime)
  // 활성 전략 키를 하트비트 슬롯에 심는다 — coalescing 이라 매 tick 심어도 push 는 하트비트
  // 주기(기본 30초)에 한 번이다. 웹이 이 값을 읽어 "지금 어떤 전략" 을 표시한다(S3 스코프).
  // 0008 v8 — isTradingDay 도 함께 심는다. 감시자 SQL 이 공휴일 판정에 이 값을 쓴다
  // (§③-1 · 매 tick 갱신이라 자정 넘겨도 다음 tick 에 새 값이 반영된다).
  markHeartbeat({ activeStrategyKey, isTradingDay: isTradingDay() })
  // 장중에 장전 브리핑을 뒤늦게 돌리는 경우가 있다 — 기동 시 1회만 밀면 그 계획이 웹에 안 뜬다.
  markPlanAndRegime(regime, plan)
  // 후보 DI-2 — 섹터 지도는 CLOSED(15:30~)에서도 여기 도달한다(② 장 마감 직후 지도가 보통 이 줄로 오른다).
  markSectorMapIfChanged()

  // 1) 미체결 주문 체결 확인 (30s)
  if (now - lastResolveTick >= RESOLVE_PENDING_SEC && positionsData.positions.some(hasPendingOrder)) {
    lastResolveTick = now
    try {
      // 배열에서 포지션을 제거하는 곳은 여기 한 곳뿐이다. 판정 루프들은 인덱스 순회 중
      // 길이를 바꾸지 않는다.
      const r = await resolvePendingOrders(positionsData.positions, { dryRun: DRY_RUN })
      positionsData.positions = r.positions
      realizedPnlToday += r.realizedPnlKRW
      // 매도 수량 원장은 **확정 체결로만** 바뀐다 (E-6 §4.2 · 확정 뒤 값은 주문 전 보유에서 계산한다 — GW).
      for (const f of r.fills ?? []) applyFillToHeldQty(heldQtyByTicker, f)
      for (const f of r.fills ?? []) if (lossExitTickers && isLossExit(f)) lossExitTickers.add(String(f.ticker))
      // 후보 DT R8 — 실현에서 빠진 체결가 불명 매도. 원천은 fills(체결수량 > 0)뿐 — 0주 취소가 섞인 목록은 쓰지 않는다(P15).
      for (const f of r.fills ?? []) if (unpricedSellTickers && isUnpricedSellFill(f)) unpricedSellTickers.add(String(f.ticker))
      for (const t of r.unpricedSells) log(`[${t}] 체결가 불명 — 실현손익 집계 제외`)
      // 미확정 pending → orderId 회수 로그 (§③-3-c).
      for (const m of r.matchLog ?? []) log(`[${m.ticker}] 미확정 주문 매칭 성공 (orderId=${m.orderId})`)
      // 매도 체결 확정 알림 (후보 DA) — 주문 시점 알림은 "주문" 이고 체결가·실현손익(0주 취소 포함)은 여기서만 확정된다.
      // 미확정에서 매칭된 매도(§③-3-d)도 같은 길이다. 예외가 다음 종목 알림을 막지 않게 개별로 감싼다.
      for (const s of r.sellFillsToNotify ?? []) {
        try {
          notifySafe(sellFillMessage({ ...s, mode: MODE, dryRun: DRY_RUN, ts: new Date() }))
        } catch (e) {
          log(`[${s.ticker}] 매도 체결 확정 알림 생성 실패: ${e.message}`)
        }
      }
      // 매수 체결 확정 알림 (후보 CX) — 0주 취소도 알린다(주문 알림만 남으면 재주문이 중복 매수로 보인다).
      for (const b of r.buyFillsToNotify ?? []) {
        try {
          notifySafe(buyFillMessage({ ...b, mode: MODE, dryRun: DRY_RUN, ts: new Date() }))
        } catch (e) {
          log(`[${b.ticker}] 매수 체결 알림 생성 실패: ${e.message}`)
        }
      }
      // 미확정 상한 도달 (§③-4 · BO §3.4). 매수는 미접수 증명이면 제거 · 아니면 격리(가드 유지) ·
      // 매도는 pendingOrder 만 제거.
      for (const u of r.unconfirmedExpired ?? []) {
        // 미확정 **매수** 제거는 원장 상한을 미지로 되돌린다. 격리는 원장 무접촉(BO §3.6 · G-E6h ⑤).
        if (u.side === 'buy' && u.outcome === 'REMOVED') forgetHeldQty(heldQtyByTicker, u.ticker)
        // 후보 HB — 접수되지 않았다고 증명된 매도는 '오늘 판 것' 이 아니다. 정규장 청산이 다시 판다(장부 판정 `soldToday` 와 같은 기준).
        if (u.side === 'sell' && u.reasonCode === 'NOT_ACCEPTED') nightSold.delete(`${kstDate()}|${u.ticker}`)
        try {
          notifySafe(unconfirmedTimeoutMessage({ ...u, mode: MODE, dryRun: DRY_RUN, ts: new Date() }))
        } catch (e) {
          log(`[${u.ticker}] 미확정 상한 알림 생성 실패: ${e.message}`)
        }
        const what = { REMOVED: '포지션 제거', REVERTED: `추가 매수 되돌림 — 보유 ${u.prevQty}주 유지`, ISOLATED: `격리 — 가드 유지 (${u.reasonCode ?? '-'})`, RELEASED: 'pendingOrder 해제 · 손절 감시 부활' }
        log(`⚠️ [${u.ticker}] 주문 미확정 ${u.unconfirmedSec}초 — ${what[u.outcome] ?? u.outcome}`)
      }
      // 상세 행 없는 체결의 대체 확정 (BO R5·R6). 조회 실패는 로그 1줄 — pending 은 무변경이다.
      for (const f of r.fallbackLog ?? []) log(`[${f.ticker}] ${f.msg}`)
      for (const [list, gaveUp] of [[r.isolated ?? [], false], [r.isolatedGaveUp ?? [], true]]) {
        for (const d of list) {
          log(
            `⚠️ [${d.ticker}] 체결 확정 불가 ${d.elapsedSec}초 — 격리(가드 유지)${gaveUp ? ' · 자동 점검 종료' : ''} ` +
              `사유=${d.reasonCode} 잔고=${d.brokerQty ?? '-'} baseQty=${d.baseQty ?? '-'} 점검=${d.checkCount}`,
          )
          try {
            notifySafe(isolatedPendingMessage({ ...d, gaveUp, mode: MODE, dryRun: DRY_RUN, ts: new Date() }))
          } catch (e) {
            log(`[${d.ticker}] 격리 알림 생성 실패: ${e.message}`)
          }
        }
      }
      if (
        r.resolved.length ||
        r.removed.length ||
        (r.unconfirmedExpired?.length ?? 0) > 0 ||
        (r.matchLog?.length ?? 0) > 0 ||
        (r.checked?.length ?? 0) > 0
      ) {
        positionsData.updatedAt = new Date().toISOString()
        savePositions(positionsData)
        markTrades() // resolvePendingOrders가 FILL_CONFIRMED/ORDER_UNCONFIRMED_TIMEOUT 를 append했다
        markDailyRiskIfChanged(positionsData)
        log(
          `체결 반영 → 해제: ${r.resolved.join(', ') || '-'}` +
            (r.removed.length ? ` / 청산완료 제거: ${r.removed.join(', ')}` : '') +
            ` | 당일 실현손익 누계 ${Math.round(realizedPnlToday).toLocaleString('ko-KR')}원`,
        )
      }
    } catch (e) {
      // 조회 실패 시 pending을 임의로 닫지 않는다 — 미체결을 체결로 오인하면 재매도가 나간다.
      log(`체결 조회 실패: ${e.message}`)
    }
    await cancelStalePendings(positionsData)
  }

  // 1-1) 후보 HB — 어제 종가에 산 종목의 개장 전 매도. 위 정리(산 수량 확인) 뒤여야 한다(R8). 대상이 없으면 아무 일도 하지 않는다.
  await nightExitPass(positionsData)

  // 2) 보유 종목 리스크 판정 (10s)
  await maybeHoldingPass(positionsData, phase, plan)
  // 2-1) 종가 1회 기록 (15:30~15:40 CLOSED · 후보 BR R2) — 판정·주문 없음
  await maybeClosingPass(positionsData, phase)

  // 3) 신규 진입 (60s, 15:15 이전). shutdownRequested 는 매도·pending 해제는 건드리지 않고
  // 여기만 막는다(스펙 §③-4 — "매도·pending 해제는 계속. 신규 진입만 스킵").
  if (
    canOpenNewPosition() &&
    !dailyLossTripped &&
    !entryFrozen &&
    // BM R5 — 기준 자산 미확정이면 일일 손실 한도가 없다. 노출을 늘리지 않는다(entryFrozen 과
    // 별개 축: 그쪽은 자동 해제 금지, 이쪽은 확정되는 순간 풀린다).
    baseEquityKRW > 0 &&
    !shutdownRequested &&
    now - lastWatchTick >= POLL_WATCH_SEC &&
    plan?.candidates?.length
  ) {
    // ★ **`lastWatchTick` 을 여기서 찍지 않는다** (WORK-2026-08-26-tick-budget §3.3).
    //   예산으로 잘린 뒤 60초를 더 기다리면 후보 한 바퀴에 여러 분이 걸린다. **완주했을
    //   때만** 아래에서 찍어, 미완주면 다음 tick 이 곧바로 이어가게 한다. 루프 안에서 예외가
    //   나도 미갱신이라 다음 tick 이 재시도하는데, 그것도 의도한 동작이다.
    const cands = plan.candidates
    // 계획이 짧아졌으면(장중 브리핑) 커서가 범위 밖일 수 있다.
    if (watchCursor >= cands.length) watchCursor = 0
    let scanned = 0
    let budgetExceeded = false

    while (scanned < cands.length) {
      // ★ **예산 검사는 후보 처리 앞에 온다** — 뒤에 두면 마지막 1건이 넘겨도 이미 늦다.
      //   보유 패스는 예산 대상이 아니다(§3.1) — 손절 감시를 자르는 일이다.
      if (Date.now() - tickStartMs > TICK_BUDGET_MS) {
        budgetExceeded = true
        log(
          `관심 루프 예산 초과 (${TICK_BUDGET_MS}ms) — ${scanned}/${cands.length} 검사 후 다음 tick 으로 이월`,
        )
        break
      }

      const c = cands[watchCursor]
      // 커서·검사수는 **본문 앞에서** 올린다 — 아래 `continue` 경로들이 건너뛰면 라운드로빈이
      // 같은 후보에 갇힌다.
      watchCursor = (watchCursor + 1) % cands.length
      scanned += 1

      // 관심종목 한 바퀴가 limiter 때문에 수십 초 걸린다. 후보 1건마다 보유 감시 만기를
      // 확인해 손절 판정이 뒤로 밀리지 않게 한다 (§5.3 보유 감시 우선).
      await maybeHoldingPass(positionsData, phase, plan)
      // 재검사는 반드시 이 **뒤**에 온다. 루프 내 유일한 트립 유발 지점이 maybeHoldingPass이고,
      // 앞에만 두면 같은 반복이 그대로 내려가 강제 청산 중에 매수 1건을 낸다(§6.1 우선순위).
      // canOpenNewPosition()도 다시 본다 — 인터리브로 루프가 수십 초 늘어나 15:15 컷오프를
      // 넘길 수 있는데, 틱 시작의 판정을 그대로 쓰면 마감 후 진입이 나간다(§6.3).
      if (entryFrozen || !(baseEquityKRW > 0) || dailyLossTripped || shutdownRequested || !canOpenNewPosition()) break

      const q = await fetchPriceSafe(c.ticker)
      if (!q) continue
      if (!priceIsSane(q.price, q.previousClose)) continue
      // 이미 받은 값을 미러로 넘긴다 — KIS 호출은 늘지 않는다(후보 T-1c §2 불변식 3).
      // priceIsSane 뒤에 둔다: 동시호가의 전일 종가가 포착가로 굳으면 성과가 거짓이 된다.
      markWatchPrice(c.ticker, q.price)
      // 매도 체결 처리로 positions 배열이 교체될 수 있어 매번 최신 상태로 판정한다.
      // 보유 수는 evaluateEntry 가 holdings 에서 몫별로 센다(BY R3 — 전체 보유 수를 넘기지 않는다).
      // `strategies` 는 전략 정원 검사용 기동 시 메모리 맵(CL R4 · I/O 0 · null 이면 검사 생략).
      const portfolio = { holdings: positionsData.positions, strategies }
      // ⚠️ 전략별 진입 정지 (스펙 ④ §7.4b · `order:`). 계획은 장전에 편성됐고 그 뒤 사용자가
      //    이 전략을 껐을 수 있다 — 위 `regimeParams.allowNewEntry` 는 국면 단위 OR 집계라
      //    다른 전략이 켜져 있으면 true 다. `strategies` 는 기동 시 1회 로드된 메모리 맵이라
      //    비용 0. `?.` 는 필수다: 로드 실패(null)면 통과시킨다 — 정지 정보를 모르는 상태에서
      //    막으면 strategies.json 손상 하나가 그날 진입을 통째로 없앤다(그 방어는 §6.1 fallback).
      if (strategies?.[c.strategyKey]?.allow_new_entry === false) continue
      // 후보 DE — 전략별 진입 마감·손실 청산 재진입 차단(규칙이 있는 전략만 · 하락장 1종). 시세는 위에서 이미
      // 받았다(관심 표시 유지) — KIS 호출은 늘지도 줄지도 않는다.
      const { hh: nowHh, mm: nowMm } = kstParts(new Date())
      const entryBlock = strategyEntryBlock(c.strategyKey, c.ticker, { hhmm: nowHh * 100 + nowMm, lossExitTickers })
      if (entryBlock) {
        logTriggerOnce(`${c.ticker}|de|${entryBlock}`, `${c.ticker} 진입 제외 — ${entryBlock} (${c.strategyKey})`)
        continue
      }

      // ⭐ **장중 트리거 해석** (스펙 ⑤ §8.3 · `order:`). LW 만 목표가가 **당일 시가**에
      //   의존해 장전 계획 단계(`STAGE_TIMES`)에 실제 값이 없다 — 나머지 7전략은 no-op 이다.
      //   `q` 는 바로 위에서 받은 응답이라 **KIS 호출은 늘지 않는다.**
      //   ⚠️ **계획 객체도 계획 파일도 고치지 않는다** — 얕은 사본 하나만 만들어 넘긴다.
      const trig = resolveIntradayTrigger(c, q, c.strategyKey)
      if (trig.skip) {
        logTriggerOnce(`${c.ticker}|${trig.reason}`, `${c.ticker} 진입 제외 — ${trig.reason}`)
        continue
      }
      const cc =
        trig.triggerPrice === c.entry?.triggerPrice
          ? c
          : { ...c, entry: { ...c.entry, triggerPrice: trig.triggerPrice } }
      // 상향은 **진입 문턱이 오른 것**이라 관측 대상이다. 미러는 계획값(`trigger_price`)을 밀므로
      // 로그가 없으면 화면은 계획 트리거를, 데몬은 상향된 트리거를 보는 상태가 조용히 남는다.
      if (cc !== c) {
        logTriggerOnce(
          `${c.ticker}|raised`,
          `${c.ticker} 장중 트리거 상향 ${c.entry?.triggerPrice} → ${trig.triggerPrice} (화면·미러는 계획값을 보여준다)`,
        )
      }
      noteAboveMax(cc, q.price)
      const sig = evaluateEntry(cc, q.price, portfolio, regimeParams)
      if (!sig) continue

      try {
        // baseQty = 주문 전 브로커 보유(BO §3.1 단계 2 기준점). 매수는 heldQty 축이 아니다(E-6).
        const result = await executeSignal(sig, {
          dryRun: DRY_RUN,
          baseQty: baseQtyOf(heldQtyByTicker, sig.ticker, 'buy', positionsData.positions),
        })
        // 현금 게이트에 막힌 경우: 주문이 나가지 않았으므로 포지션도 만들지 않는다.
        if (result.skipped) {
          handleEntrySkip(c, result)
          continue
        }
        cashCheckFailStreak = 0
        const { pending, timedOut, detail } = result
        // ★ **미확정 매수도 낙관적으로 포지션을 만든다** (WORK-2026-08-25-order-timeout §③-3-a).
        //   접수됐으면 다음 resolve 사이클에 매칭돼 avgPrice·strategy_key·rationale 근거가 그대로
        //   실현손익 산정에 쓰인다. 매칭 못 하고 180초를 넘으면 resolvePendingOrders 가 요약·잔고로
        //   확정을 시도하고, 미접수 증명이면 포지션을 제거 · 아니면 격리(가드 유지)한다(BO §3.4).
        const newPos = {
          ticker: c.ticker,
          name: c.name,
          // 시장(KOSPI/KOSDAQ). 2023-01-25 호가 통일 이후 호가 판정에는 쓰이지 않는다(engine/pricing.mjs).
          // build-plan 이 후보에 심어 두었다(scripts/build-plan.mjs:417). 지어내지 않는 원칙은 유지 —
          // c.market 이 없으면 undefined 를 그대로 넣는다(mirror가 str() 로 null 정규화).
          market: c.market,
          // 자금 몫 태그 — **진입 당시 확정 · 이후 불변**(스펙 ② §4.4 · 불변식 3). 리밸런싱으로
          // 몫 비율이 바뀌어도 기존 포지션의 태그는 그대로다. 계획 후보의 값을 그대로 embed 하고,
          // 없으면 지어내지 않고 null 로 둔다 — null 은 새틀라이트로 취급된다(§6.2).
          capitalBucket: c.capitalBucket ?? null,
          qty: sig.qty,
          avgPrice: sig.market ? q.price : sig.price,
          entryDate: kstDate(),
          holdingDays: 0,
          strategyTag: c.strategyTag,
          // **후보에 배정된 전략** (스펙 ④ §7.5 · ③ 리뷰 권고 P1 해소). 국면 활성 전략(단수)으로
          //   덮으면 다전략에서 종목마다 다른 전략이 한 값으로 뭉개진다.
          // 진입 당시 전략 key — 감사·표시·정산 조인 앵커이자 rollover(§11) 재배치 원천.
          // 이 한 줄이 SystemDesign §5.2.1 "전략 전환 시 진입 당시 전략 유지"의 실현이다.
          // 매도 판정 파라미터 원천은 아래 stopLoss/takeProfit/trailingStop 의 embedded 값이고
          // 매 tick 그것만 본다 — strategies[position.strategy_key] 로 조회하지 마라(이중 진실).
          strategy_key: c.strategyKey,
          // 진입 근거(LLM 자연어). 알림(:280)에만 나가던 값을 포지션에도 남겨
          // settle-day → 스냅샷 → 대시보드 상세 뷰까지 흐르게 한다. 소급 적용은 없다.
          rationale: c.rationale ?? null,
          stopLoss: c.stopLoss,
          takeProfit: c.takeProfit,
          trailingStop: c.trailingStop,
          lastPrice: q.price,
          // 진입 시각이 곧 이 값의 시각이다 — 비워 두면 build-plan 이 그날 오후까지 이 종목만
          // stale 로 보고 KIS 를 다시 부른다(안전하지만 예산 낭비다 · ③ §2.2).
          lastPriceAt: new Date().toISOString(),
          pendingOrder: pending,
          // 후보 EI — 15:00 20일선 판정의 기준(신호일 J 와 원 단위 종가 19개 · apply-plan 이 신호 파일과 대조한 값).
          //   진입 당시 확정 · 이후 바꾸는 곳은 장후 재배치 EI 분기 하나(롤포워드). 형식이 어긋나면 null(⛔ 지어내지 않는다 —
          //   null 이면 15:00 판정은 시간 상한만 본다 · 손절은 그대로). 다른 키는 필드를 싣지 않는다.
          ...(c.strategyKey === EI_KEY ? { eiBasis: eiBasisFromCandidate(c) } : {}),
        }
        positionsData.positions.push(newPos)
        positionsData.updatedAt = new Date().toISOString()
        savePositions(positionsData)
        markTrades()
        if (timedOut) {
          // ★ 미확정 진입 — 접수 여부 불명. "매수 주문" 알림은 오독을 부르므로 여기서 보내지
          //   않는다(§②-2). 매칭돼 체결이 확정되면 `buyFillsToNotify` 가 "매수 체결" 을 알리고(후보 CX),
          //   상한 만료는 `unconfirmedTimeoutMessage` 가 알린다.
          log(
            `[${c.ticker}] 진입 주문 접수 여부 불명 (${sig.qty}주 @ ${sig.market ? '시장가' : sig.price}) — 미확정 pending 등록${sig.unalignedPrice != null ? ` (호가 정렬 ${sig.unalignedPrice}→${sig.price})` : ''} — ${detail}`,
          )
          continue
        }
        // DP R4 — 호가 정렬이 일어났으면 같은 줄에 원래 값을 병기한다(주문 1건당 1줄 · 텔레그램 0).
        log(`[${c.ticker}] 진입 주문 전송 (${sig.qty}주 @ ${sig.market ? '시장가' : sig.price})${sig.unalignedPrice != null ? ` (호가 정렬 ${sig.unalignedPrice}→${sig.price})` : ''}`)
        // 주문 시점 알림 — 제목은 "매수 주문"이다(후보 CX). 체결은 resolve 사이클의 buyFillMessage 가 따로 알린다.
        notifySafe(
          buyMessage({
            ticker: c.ticker,
            name: c.name,
            price: sig.market ? q.price : sig.price,
            qty: sig.qty,
            strategyTag: c.strategyTag,
            strategyName: strategyDisplayName(c.strategyKey),
            regime: regime.regime,
            regimeConfidence: regime.confidence,
            rationale: c.rationale,
            stopLoss: c.stopLoss,
            tp1: c.takeProfit?.[0]
              ? { ...c.takeProfit[0], sellPct: c.takeProfit[0].sellPctOfPosition }
              : null,
            tp2: c.takeProfit?.[1],
            riskReward: c.riskReward,
            mode: MODE,
            dryRun: DRY_RUN,
            ts: new Date(),
          }),
        )
      } catch (e) {
        log(`[${c.ticker}] 진입 주문 실패: ${e.message}`)
        // 계좌 단위 영구 거부 (후보 BP) — 종목을 바꿔도 같은 답이 온다. E-6 래치를 재사용해 그날
        // 신규 진입만 동결한다(해제는 재기동뿐 · 루프 머리의 entryFrozen break 가 같은 tick 의
        // 나머지 후보도 멈춘다). 매도 경로는 이 래치를 보지 않는다.
        if (isAccountOrderReject(e) && !entryFrozen) {
          entryFrozen = true
          log(`🚨 계좌 단위 주문 거부 — 당일 신규 매수 중단 (보유 감시는 계속): ${e.message}`)
          notifySafe(
            `🚫 계좌 주문 거부 — 당일 신규 매수 중단\n` +
              `손절·익절 감시는 계속 돌지만 매도 주문도 같은 사유로 거부될 수 있습니다.\n` +
              `→ KIS 계좌 상태(모의투자 신청·만료)와 .env 의 계좌번호를 확인한 뒤 데몬을 재기동하세요\n` +
              `KIS 응답: ${e.msg1 ?? '-'}` +
              (e.msgCd ? `\n코드 ${e.msgCd}` : ''),
          )
        }
      }
    }

    // ★ **예산 초과만 미완주다.** 진입 게이트로 인한 break(`canOpenNewPosition()` false 등)는
    //   완주로 취급한다 — 다음 tick 에서도 진입 조건 자체에 걸리므로 즉시 재진입에 의미가 없고,
    //   재진입하면 60초 주기가 사실상 사라져 limiter 예산을 태운다.
    if (!budgetExceeded) lastWatchTick = Math.floor(Date.now() / 1000)
  }

  // 3-1) 후보 HB — 종가 매수(15:20~15:28 · 하루 한 번). 위 `canOpenNewPosition` 창과 별도 판정이다 — ⛔ 그 함수를 넓히지 마라(낮 전략까지 15:15 뒤에 산다).
  //   여기서 던져도 tick 은 산다 — 매수 판정의 결함이 하트비트를 멈추면 거짓 '데몬 단절' 경보가 난다.
  try {
    await nightEntryPass(positionsData, regime, () => ({
      settings,
      strategies,
      baseEquityKRW,
      startedAt: daemonStartedAt,
      blocked: dailyLossTripped || entryFrozen || !(baseEquityKRW > 0) || shutdownRequested,
    }))
  } catch (e) {
    logTriggerOnce(`night-entry|${e.message}`, `⚠️ 종가 매수 판정 오류: ${e.stack ?? e.message}`)
  }

  // 4) Market Pulse 일중 곡선 (시간당 1회 · 후보 X 확장)
  await maybeMarketPulseIntraday(phase)
}

// ---------- Market Pulse 일중 곡선 ----------
//
// **tick 의 맨 끝에 온다.** 손절·진입을 전부 처리한 뒤라야 limiter 큐에서 감시 호출 뒤로
// 밀린다 — 그것이 "손절 우선"(§6.1)의 실제 실현이다.
//
// **데몬 안에서 부르는 이유**: KIS rate limiter 는 프로세스 단위다. 별도 프로세스로 빼면
// 손절 감시 시세와 겹쳐 EGW00201 이 난다(EOD 수집기가 runningDaemonPid 로 데몬을 피하는
// 것과 같은 사실의 뒷면).
//
// 실패해도 tick 을 죽이지 않는다 — 표시용 참고 지표다.

let lastMarketPulseIntradayTick = 0

async function maybeMarketPulseIntraday(phase) {
  if (MARKET_PULSE_INTRADAY_SEC <= 0) return
  // 정규장·종가 단일가까지만. 그 밖 시간대는 새 봉이 생기지 않는다.
  if (phase !== 'REGULAR' && phase !== 'POST_AUCTION') return

  const now = Math.floor(Date.now() / 1000)
  if (now - lastMarketPulseIntradayTick < MARKET_PULSE_INTRADAY_SEC) return
  // 실패해도 시각을 갱신한다 — 매 tick 재시도하면 KIS 예산을 태우고 손절 감시를 밀어낸다.
  lastMarketPulseIntradayTick = now

  try {
    const r = await collectMarketPulseIntraday({ log: (m) => log(`[pulse] ${m}`) })
    if (r.error) log(`[pulse] 미러 push 실패: ${r.error}`)
    else if (r.skipped) log(`[pulse] 미러 push 건너뜀: ${r.skipped}`)
  } catch (e) {
    log(`[pulse] 일중 곡선 수집 실패: ${e.message}`)
  }
}

/**
 * 보유 감시 한 바퀴. 주기(POLL_HOLDING_SEC)가 지났을 때만 돈다.
 *
 * 틱 시작뿐 아니라 **관심종목 루프 중간에서도** 호출된다. limiter가 초당 0.8건이라
 * 관심 15종목 한 바퀴가 19초쯤 걸리는데, 그동안 손절 판정이 통째로 굶기 때문이다(§5.3).
 * 시각을 인자로 받지 않고 매번 다시 읽는 이유도 같다 — 틱 시작 시각을 쓰면 루프 중간 호출이
 * 영원히 만기 판정을 통과하지 못한다.
 */
export async function maybeHoldingPass(positionsData, phase, plan = null) {
  if (phase !== 'REGULAR' && phase !== 'POST_AUCTION') return
  const now = Math.floor(Date.now() / 1000)
  if (now - lastHoldingTick < POLL_HOLDING_SEC) return
  lastHoldingTick = now
  if (leaseStartedMs !== null) leaseHoldingStarts.push(Date.now())
  let changed = false
  // 가격만 바뀌었는가(BR R1). 비교 기준 `p` 는 positionsData 의 현재 값이다 — tick 의 첫 보유 패스면
  //   파일에서 읽은 값이지만, 관심 루프 중간에 호출된 두 번째 이후 패스는 앞 패스가 메모리에서 이미
  //   갱신한 값과 비교한다. 그래서 스로틀로 미룬 저장은 그 tick 에서 dirty 로 다시 잡히지 않을 수 있고
  //   다음 tick(파일 재판독)에서 잡힌다 — 값 유실이 아니라 지연이다.
  let priceDirty = false
  const todayKst = kstDate()

  const nowSec = Math.floor(Date.now() / 1000)

  // 일일 손실 한도 — 루프 앞(안전망: 루프 중간 예외에도 패스당 1회는 판정한다 · BZ 안 ① 기각 사유)
  tripDailyLossIfBreached(positionsData.positions, nowSec)

  // 청산 진행 — 종료 플래그로 막지 않는다. 대상이 없으면 KIS 호출 0으로 즉시 반환한다.
  // (게이트로 막았더니 "완료" 오판정이 감시까지 함께 꺼버렸다.)
  if (dailyLossTripped) {
    changed = (await runDailyLossExit(positionsData, nowSec)) || changed
  }

  // 종목별 판정. **트립 중에도 계속 돈다** — qty가 체결로 줄고 0이면 포지션이 제거되므로,
  // 여기 남아 있다는 건 아직 팔 수량이 남았다는 뜻이다. 중복 매도는 pendingOrder 가드가 막는다
  // (청산 루프가 먼저 돌아 주문을 내고 pendingOrder를 붙인다).
  for (let i = 0; i < positionsData.positions.length; i++) {
    const p = positionsData.positions[i]
    if (p.qty <= 0) continue // 방어 — 정상 경로에선 제거되어 존재하지 않는다

    // 손절선이 무효면 evaluateHolding의 손절 분기가 조용히 건너뛴다 — 이 포지션은
    // 가격이 얼마가 되든 손절이 발동하지 않는다(S-2). 감시 구멍을 시끄럽게 만든다.
    // 자동 청산은 하지 않는다: 손절선을 모르는 상태의 임의 청산은 새 리스크다(§2.3).
    warnIfStopLossUnarmed(p)

    if (hasPendingOrder(p)) continue

    // eodExit(§6.4 불변식 2) — 손절·익절 판정보다 먼저. REGULAR에서만, PRE/POST_AUCTION은
    // 슬리피지 회피로 배제한다(§6.3과 일관). pendingOrder 가드는 위에서 이미 통과했으므로
    // 중복 방지가 보장된다.
    // 후보 HB — 종가 매수분의 예약은 체결될 때까지 지우지 않으므로, 산 날이거나 오늘 이미 매도를 냈으면 여기서 다시 팔지 않는다(손절 판정은 아래에서 그대로 돈다).
    if (phase === 'REGULAR' && p.eodExit && !(isNightExit(p) && (p.entryDate === todayKst || nightSoldToday(p.ticker, todayKst)))) {
      const sig = evaluateEodExit(p)
      if (sig) {
        // 시장가 청산 — 주문 알림에 체결가·손익을 싣지 않으므로(후보 DA) 알림용 시세 조회도 하지 않는다.
        const sent = await executeSellSignal(sig, positionsData, {
          name: p.name,
          avgBuyPrice: p.avgPrice,
          reasonLabel: eodExitLabel(p.eodExit.reason),
        })
        // 전송 성공 시에만 eodExit 제거. 실패 시 유지해 다음 tick 재시도(스펙 불변식).
        // ⛔ 접수 불명(`unconfirmed`)이면 지우지 않는다 (GV R5) — 미접수로 풀리면 다음 바퀴가 다시 판다. 중복은 루프 앞
        //   hasPendingOrder 가 막고, 체결이 확인되면 포지션째 사라진다.
        if (sent) {
          positionsData.positions = positionsData.positions.map((x) =>
            x.ticker === p.ticker && x.pendingOrder?.status !== 'unconfirmed' && !isNightExit(x) ? removeEodExit(x) : x,
          )
          if (isNightExit(p)) nightSold.add(`${todayKst}|${p.ticker}`)
          changed = true
        }
        continue // 같은 tick에서 손절·익절 재평가 금지 (pending도 붙어 있다)
      }
    }

    const q = await fetchPriceSafe(p.ticker)
    if (!q) continue
    if (!priceIsSane(q.price, q.previousClose)) {
      log(`[${p.ticker}] 가격 이상치 (${q.price} vs 전일 ${q.previousClose}) — 스킵`)
      continue
    }
    // 후보 DT R5 — 장부 기준가를 KIS 기준가(stck_sdpr)로 티커당 1회 승격. 이미 받은 시세라 KIS 호출 +0.
    //   승격은 이 1곳뿐이다(종가 패스·관심 루프 금지). 저장 실패는 메모리 값으로 판정을 계속한다.
    const upgradedBook = upgradeOpeningBasis(openingBook, p.ticker, q.previousClose)
    if (upgradedBook) {
      openingBook = upgradedBook
      saveOpeningBook(upgradedBook)
    } else if (lateBase) {
      // §Q-보완-D — 기준 자산 미확정(지연 재시도 중): 장부가 아직 없다. 같은 시세의 기준가를 기억해 확정 때 싣는다.
      lateSeenBasis.set(p.ticker, { date: todayKst, basis: q.previousClose })
    }

    let { signal, patch, sentPatch } = evaluateHolding(p, q.price)
    // DQ R3-2 — 익절은 단계당 재시도 상한·간격을 먼저 본다. 막히면 이번 tick 은 주문 0 · patch(트레일링)만 반영.
    //   손절·트레일링 판정은 evaluateHolding 안에서 이미 끝났다(§6.1 손절 우선 · I1).
    if (signal && sellFailureKind(signal.reason) === 'TAKE_PROFIT') {
      if (takeProfitRetryGate(tpFailStreak.get(takeProfitStageKey(p.ticker, signal.reason)), Date.now()) !== 'ALLOW') {
        signal = null
        sentPatch = null
      }
    }
    // `lastPriceAt` — **그 종목의** 시세 갱신 시각(스펙 ③ §2.2). 파일 `updatedAt` 은 다른
    // 종목이 갱신돼도 새로 찍혀서, build-plan 의 코어 예약 계산이 17시간 묵은 값을 "오늘 것"
    // 으로 믿는 창이 있었다(② §11-B-1 의 남는 미지). 값과 시각을 **같은 자리에서** 쓴다 —
    // 갈라놓으면 한쪽만 갱신되는 경로가 생긴다.
    const lastPriceAt = new Date().toISOString()
    // ⛔ 시각 차이만으로 dirty 로 보지 마라 — 매 패스 dirty 가 되어 "가격 변화 시만" 승인 범위를 넘는다.
    //   날짜 조건은 lastPriceAt 이 없거나 어제 것인 포지션을 첫 패스에 채우기 위함이다.
    const seenAtMs = Date.parse(p.lastPriceAt)
    if (q.price !== p.lastPrice || Number.isNaN(seenAtMs) || kstParts(new Date(seenAtMs)).isoDate !== todayKst) {
      priceDirty = true
    }
    if (patch) {
      positionsData.positions[i] = { ...p, ...patch, lastPrice: q.price, lastPriceAt }
      changed = true
    } else {
      positionsData.positions[i] = { ...p, lastPrice: q.price, lastPriceAt }
    }
    if (signal) {
      const sent = await executeSellSignal(signal, positionsData, {
        name: p.name,
        avgBuyPrice: p.avgPrice,
      })
      changed = true
      // DQ R3-4 — 익절 `filled` 는 KIS 에 닿았을 수 있을 때만(수락 · 미확정 pending · 접수 불명 throw — Q4-보완).
      //   억제·미전송·KIS 확정 거부(msgCd)는 단계를 소비하지 않는다(재시도 대상).
      //   attachPending 이 배열을 새로 만들었으므로 인덱스가 아니라 티커로 찾는다(pendingOrder 보존).
      //   ⛔ 이 병합을 executeSellSignal 앞으로 옮기지 마라 — 거부된 익절이 조용히 소멸한다.
      if (sent && sentPatch) {
        positionsData.positions = positionsData.positions.map((x) => (x.ticker === p.ticker ? { ...x, ...sentPatch } : x))
      }
    } else if (phase === 'REGULAR' && !dailyLossTripped && isEiPosition(p)) {
      // 후보 EI — 15:00 판정 시장가 매도(이 전략 전용 1곳 · 2026-11-18 사용자 승인). 손절·트레일링·익절 시그널이 없을 때만
      //   (위 `if (signal)` 이 먼저 먹는다 = 손절 우선 §6.1) · 일일 손실 트립 중이면 그 청산이 소유한다 · 미체결 주문이 있는 포지션은
      //   루프 앞 `hasPendingOrder` 가 이미 건너뛰었다(이중 매도 0). 시세는 이번 패스가 받은 `q`(KIS +0).
      //   래치(`eiExitCheck.date`)를 주문 **전에** 메모리에 세우고 반환값과 무관하게 재시도 0 — 실패·거부·미체결은 장후 재배치가
      //   `eodExit NEXT_OPEN` 으로 넘긴다. ⛔ 여기서 `eodExit` 을 쓰지 마라(REGULAR eodExit 분기가 같은 날 즉시 재매도한다).
      const { hh, mm } = kstParts()
      const r = evaluateEiAfternoonExit(positionsData.positions[i], {
        price: q.price,
        previousClose: q.previousClose,
        hhmm: hh * 100 + mm,
        today: todayKst,
        prevTradingIso: prevTradingIsoOrNull(),
      })
      if (r) {
        positionsData.positions[i] = { ...positionsData.positions[i], eiExitCheck: { date: todayKst, verdict: r.verdict, price: q.price, sma20: r.sma20 } }
        changed = true
        log(`[${p.ticker}] 15시 판정 ${r.verdict} (현재가 ${q.price} · 20일선 ${r.sma20 ?? '기준 없음'})`)
        if (r.signal) {
          await executeSellSignal(r.signal, positionsData, { name: p.name, avgBuyPrice: p.avgPrice, reasonLabel: afternoonExitLabel(r.verdict) })
        }
      }
    }
  }

  // 일일 손실 한도 — 루프 뒤(BZ). 위 루프가 방금 받은 시세를 positionsData 에 반영했으므로 그 값으로
  //   한 번 더 판정한다(파일 lastPrice 는 최대 ~85초 묵는다). 이번 호출이 새로 트립시켰을 때만 청산한다 —
  //   이미 트립된 경우의 재시도는 다음 패스의 루프 앞 경로가 소유한다(한 패스 청산 2회 = 실패 스트릭 2배 소모).
  //   ⛔ if (changed) 저장 블록 앞이어야 청산 pendingOrder 와 래치가 같은 패스에 저장·미러된다.
  if (tripDailyLossIfBreached(positionsData.positions, nowSec)) {
    changed = (await runDailyLossExit(positionsData, nowSec)) || changed
  }

  if (changed) {
    positionsData.updatedAt = new Date().toISOString()
    savePositions(positionsData)
    lastPriceSaveSec = nowSec
  } else if (priceSaveDue({ changed, priceDirty, nowSec, lastPriceSaveSec })) {
    // 관측값 저장이 tick 을 죽이면 그 tick 의 진입·하트비트 스탬프가 사라진다(하트비트 파일과 같은 원칙).
    // 파일 쓰기 실패는 savePositions 가(GV R3 · 다음 tick 이 다시 쓴다), 미러 매핑 예외는 미러의 guard 가 삼킨다 — 이 catch 는 그 둘이 바뀌는 날의 방어다. 같은 사유는 1회만 적는다 —
    // ⚠️ 로그는 원격 daemon_logs 로 가므로 10초마다 쌓이면 안 된다.
    try {
      positionsData.updatedAt = new Date().toISOString()
      savePositions(positionsData)
      lastPriceSaveSec = nowSec
    } catch (e) {
      logTriggerOnce(`price-save|${e.message}`, `⚠️ 보유 현재가 저장 실패(다음 패스 재시도): ${e.message}`)
    }
  }

  // 트립 래치·진입 건수는 체결 경로 밖에서도 바뀐다. 키가 같으면 무동작이라 매 패스 불러도 싸다.
  // ⛔ 위 저장 블록 앞으로 옮기지 마라 (GV R3-7) — daily-risk 파일을 읽다 던지면 방금 낸 매도의 pending 이 저장되지 않아 같은 매도가 또 나간다.
  markDailyRiskIfChanged(positionsData)
}

/**
 * 종가 패스 (후보 BR R2 · BR-2 R1). 15:35~15:40 `CLOSED` 에 보유 종목 시세를 읽어 `lastPrice` 로 남긴다 —
 * `settle-day` 스냅샷·화면이 파일 `lastPrice` 를 쓰고, `rollover-lines` 는 오늘 D봉이 없을 때 폴백으로 쓴다.
 * ⛔ 판정·주문 0건 — pendingOrder 가 붙은 포지션도 가격만 갱신한다. 시세 경로는 `fetchPriceSafe`
 *    하나(연속 실패 경보 소유 · limiter 경유). 실패한 종목은 기존 값 유지(⛔ 지어내지 마라).
 * 종료 요청 중이면 KIS 로 종료를 늦추지 않는다(lateBaseEquityPass 와 같은 이유).
 */
async function maybeClosingPass(positionsData, phase) {
  if (shutdownRequested) return
  const nowSec = Math.floor(Date.now() / 1000)
  const { hh, mm } = kstParts()
  const due = closingPassDue({ phase, hhmm: hh * 100 + mm, ...closingPass, nowSec })
  if (!due) return
  // 시도 전에 올린다 — 무엇이 던져도 다음 시도는 간격 뒤이고 상한을 넘지 않는다.
  closingPass.attempts += 1
  closingPass.lastAttemptSec = nowSec
  let updated = 0
  const failed = []
  for (let i = 0; i < positionsData.positions.length; i++) {
    const p = positionsData.positions[i]
    if (!(p.qty > 0)) continue
    const q = await fetchPriceSafe(p.ticker, { countFailure: false })
    if (q && priceIsSane(q.price, q.previousClose)) {
      positionsData.positions[i] = { ...p, lastPrice: q.price, lastPriceAt: new Date().toISOString() }
      updated += 1
    } else {
      failed.push(p.ticker)
    }
  }
  if (updated > 0) {
    positionsData.updatedAt = new Date().toISOString()
    savePositions(positionsData)
  }
  if (failed.length === 0) closingPass.done = true
  if (updated > 0 || failed.length > 0) {
    const last = failed.length > 0 && closingPass.attempts >= CLOSING_PASS_MAX_TRIES
    log(
      `${last ? '⚠️ ' : ''}종가 패스 ${closingPass.attempts}회차 — 갱신 ${updated}건` +
        (failed.length ? ` · 실패 ${failed.join(', ')}${last ? ' (시도 상한 · 장후 재배치가 장중 관측값을 쓴다)' : ''}` : ''),
    )
  }
}

/**
 * 일일 손실 한도 트립 판정 (§6.1-5 · 후보 EU ② R2-4 단일 판정). maybeHoldingPass 의 루프 앞·뒤 2곳이 부른다(BZ).
 * 단기 한도(`maxDailyLossPct` · 하락장 −2 바닥 포함)와 계좌 한도(`accountDailyLossPct` · env) 중 먼저 닿는 쪽에서 트립 →
 * 전 포지션 청산 + 그날 신규 매수 0. 래치는 프로세스당 1회라 알림도 1회다.
 * @returns 이번 호출이 래치를 새로 세웠는지 — 이미 트립됐거나 미달이면 false
 */
function tripDailyLossIfBreached(positions, nowSec) {
  if (dailyLossTripped) return false
  const v = dailyLossVerdictNow(positions)
  if (!v.tripped) return false
  dailyLossTripped = true // 첫 청산 주문 전송보다 반드시 먼저 — 진입 게이트 2곳이 이 플래그를 본다
  dailyLossTrippedAt = nowSec
  // 표시용 한도 = 먼저 닿은(0 에 가까운) 쪽. 판정 원천은 `dailyLossVerdict` 1벌이다.
  const limit = Math.max(maxDailyLossPct, accountDailyLossPct)
  log(`⚠️ 일일 손실 한도 도달 (${v.metric.toFixed(2)}% · 한도 ${limit}%) — 전 포지션 시장가 청산`)
  notifySafe(`🚨 일일 손실 한도 도달 (${v.metric.toFixed(2)}%)\n전 포지션 시장가 청산 + 당일 신규 진입 중단`)
  return true
}

/**
 * 지금 상태로 일일 손실 판정(모듈 상태 판독 · 판정 자체는 `dailyLossVerdict` 1벌).
 * 지표 = (실현 + 미실현 − 장 시작 보유 이월분) / 당일 시작 자산(옛 `dailyPnlPct` 산식 · 분모 고정 · 실현 포함 — 체결로 손실이
 * 증발하거나 분모가 수축하지 않게). 후보 DT — 이월분을 빼야 "당일" 손익이다(보유 누적 평가손이 첫 판정에서 트립시키지 않게).
 */
function dailyLossVerdictNow(positions) {
  return dailyLossVerdict({
    baseEquityKRW,
    realizedKRW: realizedPnlToday,
    unrealKRW: unrealizedPnlKRW(positions),
    carryKRW: openingCarryKRW(openingBook, unpricedSellTickers),
    shortLimitPct: maxDailyLossPct,
    accountLimitPct: accountDailyLossPct,
  })
}

/**
 * 일일 손실 청산 시도. 트립된 동안 매 홀딩 패스마다 호출된다 — 종료 플래그로 막지 않는다.
 *
 * 완료 기준은 **주문 전송이 아니라 보유 잔량**이다. 전송을 기준으로 삼으면 미체결·부분체결이
 * 즉시 "완료"로 판정돼 잔량이 무감시로 남는다.
 * 미체결 주문이 있는 종목은 dailyLossExitSignals가 걸러내므로 attempts가 오르지 않는다
 * — **대기는 시도가 아니다.**
 *
 * @returns 주문을 1건이라도 전송했는지
 */
async function runDailyLossExit(positionsData, nowSec) {
  // 포기 판정은 매도 실패 스트릭 하나로 통일한다 — 청산 전송 실패 후 같은 패스의 손절 경로가
  // 대체 재시도로 나가도 같은 상한을 소비하므로 상한 밖으로 새지 않는다.
  const givenUpOf = () =>
    new Set(
      positionsData.positions
        .filter((p) => (sellFailStreak.get(p.ticker)?.count ?? 0) >= SELL_FAIL_MAX)
        .map((p) => p.ticker),
    )

  let sent = false
  for (const sig of dailyLossExitSignals(positionsData.positions, givenUpOf())) {
    if (await executeSellSignal(sig, positionsData, { name: findName(positionsData, sig.ticker) })) {
      sent = true
    }
  }

  const givenUp = givenUpOf()
  // 대기 중인 종목도 미완료로 센다. 체결로 qty가 0이 되면 포지션 자체가 제거된다.
  const outstanding = positionsData.positions.filter((p) => p.qty > 0 && !givenUp.has(p.ticker))

  if (outstanding.length === 0) {
    // 포기 종목이 나중에 손절로 정리돼도 완료가 찍히도록, givenUp 유무로 막지 않는다.
    if (!dailyLossSettledLogged) {
      dailyLossSettledLogged = true
      const note = givenUp.size ? ` (재시도 포기 ${givenUp.size}건 포함)` : ''
      log(`일일손실 청산 완료 — 보유 잔량 0${note}`) // 개별 매도 알림이 이미 나갔으므로 추가 알림 없음
    }
    return sent
  }

  // 경보 래치를 원인별로 나눈다. 하나로 묶으면 포기로 먼저 울린 뒤 데드라인 경과가 침묵한다.
  const fresh = [...givenUp].filter((t) => !dailyLossGivenUpAlerted.has(t))
  const overdue = nowSec - dailyLossTrippedAt >= DAILY_LOSS_EXIT_DEADLINE_SEC
  if (fresh.length || (overdue && !dailyLossOverdueAlerted)) {
    for (const t of fresh) dailyLossGivenUpAlerted.add(t)
    if (overdue) dailyLossOverdueAlerted = true
    const tickers = [...new Set([...outstanding.map((p) => p.ticker), ...givenUp])].join(', ')
    log(`⚠️ 일일손실 청산 미완료 — 미청산: ${tickers} (대기 ${outstanding.length} / 포기 ${givenUp.size})`)
    notifySafe(
      `🚨 일일손실 청산 미완료 — ${outstanding.length + givenUp.size}종목 남음\n` +
        '손절·익절 감시는 계속되지만 청산되지 않은 잔량이 있습니다.\n' +
        '→ HTS 에서 잔량을 확인하고 필요하면 수동으로 매도하세요\n' +
        `미청산: ${tickers} (대기 ${outstanding.length} / 재시도 포기 ${givenUp.size})`,
    )
  }
  // 데드라인은 절차를 끝내지 않는다 — 사실을 알릴 뿐이다. 이후에도 재시도와 감시는 계속된다.
  return sent
}

/** 현금 게이트에 막힌 진입 처리. 포지션·알림·positions.json 어느 것도 건드리지 않는다. */
function handleEntrySkip(candidate, result) {
  // 계획·시그널 결함(수량/가격 이상). API는 멀쩡하므로 조회 실패 스트릭을 건드리지 않는다.
  // 다만 로그만 남기면 60초마다 영원히 조용히 반복되므로 종목당 1회는 알린다.
  if (result.reason === 'INVALID_ORDER_AMOUNT') {
    log(`[${candidate.ticker}] 진입 스킵 — ${result.detail}`)
    if (!invalidAmountNotified.has(candidate.ticker)) {
      invalidAmountNotified.add(candidate.ticker)
      // 원문(result.detail)은 위 로그에만 — 본문은 사람 말(후보 BK §4.3).
      notifySafe(
        `⚠️ 진입 불가 — ${candidate.name}(${candidate.ticker})\n` +
          `주문금액을 산출하지 못했습니다(계획의 수량·가격 이상).\n` +
          `→ 오늘 계획의 이 종목 수량·가격을 확인하세요`,
      )
    }
    return
  }

  // 미수 상태 (E-6 §5.2). **계좌 단위 사건**이라 종목 Set 이 아니라 entryFrozen 하나로 막는다 —
  // 그 tick 이후 진입 루프가 623·662 행에서 아예 진입 판정에 도달하지 않아 알림도 1건으로 수렴한다.
  // **해제는 데몬 재기동뿐이다** — ord_psbl_cash 가 양수로 돌아온 것이 반대매매 결과일 수 있다.
  if (result.reason === 'MARGIN_DEBT') {
    const { orderableCash } = result.detail ?? {}
    cashCheckFailStreak = 0 // 조회는 성공했다 — 실패 스트릭과 섞지 않는다
    const amount = Number(orderableCash).toLocaleString('ko-KR')
    if (!entryFrozen) {
      entryFrozen = true
      log(`🚨 미수 상태 감지 (주문가능현금 ${amount}원) — 당일 신규 매수 전면 중단 (보유 감시는 계속)`)
      // "신규 매수" 라고 쓴다 — "매매 중단" 으로 쓰면 손절까지 멈춘 것으로 오독된다.
      notifySafe(
        `🚨 미수 상태 감지 — 신규 매수 전면 중단\n` +
          `손절·익절 감시는 계속 돌아갑니다. D+2 까지 미납이면 반대매매가 나갑니다.\n` +
          `→ HTS 에서 예수금·미수금을 확인하세요\n` +
          `주문가능현금 ${amount}원`,
      )
    }
    return
  }

  if (result.reason === 'INSUFFICIENT_CASH') {
    const { needed, orderableCash } = result.detail ?? {}
    cashCheckFailStreak = 0 // 조회가 성공했다는 증거 — 흩어진 실패로 동결되지 않게 리셋
    log(`[${candidate.ticker}] 현금 부족 — 진입 스킵 (필요 ${needed}원 / 주문가능 ${orderableCash}원)`)
    // 60초마다 재판정되므로 알림은 종목당 하루 1회로 억제한다.
    if (!insufficientCashNotified.has(candidate.ticker)) {
      insufficientCashNotified.add(candidate.ticker)
      notifySafe(
        `⚠️ 진입 보류(현금 부족) — ${candidate.name}(${candidate.ticker})\n` +
          `필요 ${Number(needed).toLocaleString('ko-KR')}원 / 가용 ${Number(orderableCash).toLocaleString('ko-KR')}원`,
      )
    }
    return // 현금 부족은 정상 응답이므로 조회 실패 카운터에 넣지 않는다
  }

  cashCheckFailStreak += 1
  log(
    `[${candidate.ticker}] 주문가능현금 조회 실패(${cashCheckFailStreak}회 연속) — 진입 스킵: ${result.detail}`,
  )
  if (cashCheckFailStreak >= 3 && !entryFrozen) {
    entryFrozen = true
    log('⚠️ 주문가능현금 조회 3회 연속 실패 — 당일 신규 진입 동결 (보유 감시는 계속)')
    notifySafe('🚫 신규 진입 동결 — 현금 조회 3회 실패\n주문가능현금을 확인하지 못해 오늘 신규 진입을 멈춥니다. 보유 감시는 계속됩니다.')
  }
}

/**
 * 매도 주문 전송. **모든** 매도 경로(손절·트레일링·익절·일일손실 청산)가 여기를 지나므로
 * 실패 상한도 여기 한 곳에 둔다 — 예전에는 일일손실 경로에만 상한이 있어, 거래정지 종목의
 * 손절이 10초마다 무한 재주문하며 limiter 예산을 태웠다(§9.6).
 * @returns 주문이 KIS 에 닿았을 수 있는가 — true = 수락 · 미확정 pending · 익절의 접수 불명 throw(DQ Q4-보완 ·
 *   단계를 소비해 재전송 0). false = 확실히 접수 안 됨(억제 · 미전송 · KIS 확정 거부 · 익절 밖의 모든 throw).
 */
async function executeSellSignal(sig, positionsData, ctx) {
  if (isSellBlocked(sig.ticker)) {
    log(`[${sig.ticker}] 매도 주문 억제 중 — 전송 생략 (reason=${sig.reason})`)
    return false // 주문 API를 호출하지 않는다. 예산 보호가 목적이다.
  }
  try {
    // 매도 수량 상한(E-6 §6.2). 원장이 모르면 null 이고 거동은 이 스펙 이전과 동일하다.
    const result = await executeSignal(sig, { dryRun: DRY_RUN, heldQty: heldQtyOf(sig.ticker), baseQty: baseQtyOf(heldQtyByTicker, sig.ticker, 'sell', positionsData.positions) })
    const { pending, timedOut, detail } = result
    // 매도는 현금 게이트를 거치지 않으므로 도달하지 않는 경로지만, attachPending(null)이
    // 기존 pendingOrder를 지워 멱등성 가드를 무력화하므로 막아 둔다.
    if (result.skipped || !pending) {
      log(`[${sig.ticker}] 매도 주문 미전송 (${result.reason ?? 'pending 없음'})`)
      // 이 차단은 KIS 를 1회도 부르지 않으므로 스트릭을 소비해도 예산 손해가 없다.
      if (result.reason === 'NO_SELLABLE_QTY' && !noSellableQtyNotified.has(sig.ticker)) {
        noSellableQtyNotified.add(sig.ticker)
        notifySafe(
          `🚨 매도 미전송 — ${ctx.name ?? sig.ticker}(${sig.ticker})\n` +
            `기동 잔고 기준 보유가 0주라 매도 주문 ${sig.qty}주를 보내지 않았습니다.\n` +
            `→ HTS 에서 보유 수량을 확인하세요 — 보유 기록과 실잔고가 어긋났습니다\n` +
            `코드 ${sig.reason}`,
        )
      }
      recordSellFailure(sig, ctx.name, result.reason ?? 'pending 없음')
      return false
    }
    // ★ **미확정 매도 pending 은 성공으로 처리한다** (WORK-2026-08-25-order-timeout §③-3-b).
    //   noteSellFailure 를 부르지 않는다 — 실패 상한은 미확정 상한(§③-4) 이 담당한다.
    //   `hasPendingOrder` 가드가 다음 손절 판정을 스킵하므로 매도가 실제로 접수되지 않았다면
    //   180초 뒤 resolvePendingOrders 가 pendingOrder 를 제거해 손절 감시가 부활한다.
    sellFailStreak.delete(sig.ticker)
    // **실제로 나간 수량**이다(하향됐을 수 있다). 로그·알림·실현손익이 전부 이 값을 쓴다 —
    // sig.qty 를 그대로 쓰면 사용자가 팔리지 않은 수량을 팔린 것으로 읽는다.
    const sentQty = pending.qty
    if (result.clampedFrom) {
      log(
        `⚠️ [${sig.ticker}] 매도 수량 하향 ${result.clampedFrom}주 → ${sentQty}주 (기동 잔고 기준) reason=${sig.reason}`,
      )
      if (!sellClampNotified.has(sig.ticker)) {
        sellClampNotified.add(sig.ticker)
        notifySafe(
          `⚠️ 매도 수량 축소 — ${ctx.name ?? sig.ticker}(${sig.ticker})\n` +
            `기동 잔고 기준 보유가 적어 ${result.clampedFrom}주 → ${sentQty}주 로 줄여 전송했습니다.\n` +
            `→ HTS 에서 실제 보유 수량을 확인하세요\n` +
            `코드 ${sig.reason}`,
        )
      }
    }
    positionsData.positions = attachPending(positionsData.positions, sig.ticker, pending)
    markTrades() // executeSignal이 trades.jsonl에 주문 레코드를 append했다
    if (timedOut) {
      // 매도 미확정 — 접수 여부 불명이라 주문 알림을 보내지 않는다(접수 안 된 주문을 "주문했습니다" 로 알리지 않는다).
      // 확정 알림은 공통 경로(resolvePendingOrders 의 sellFillsToNotify · 후보 DA)가 내고, 주문 알림이 없었으므로
      // 그 통에 사유 줄을 싣는다(unconfirmed).
      log(
        `[${sig.ticker}] 매도 주문 접수 여부 불명 (${sentQty}주 ${sig.market ? '시장가' : `@${sig.price}`}) — 미확정 pending 등록 (${sig.reason})${sig.unalignedPrice != null ? ` (호가 정렬 ${sig.unalignedPrice}→${sig.price})` : ''} — ${detail}`,
      )
      // GV R4-2 — 등록 즉시 알린다. 미확정이 풀릴 때까지 hasPendingOrder 가 이 종목의 손절 판정을 건너뛴다 — 만료 알림(3분 뒤)만으로는
      // 사람이 HTS 로 팔 시간을 잃는다. 오류 원문은 위 로그에만 싣는다. 모든 매도 사유가 이 1곳을 지난다.
      if (!unknownSellNotified.has(sig.ticker)) {
        unknownSellNotified.add(sig.ticker)
        notifySafe(
          `🚨 매도 접수 여부 불명 — ${ctx.name ?? sig.ticker}(${sig.ticker})\n` +
            `KIS 가 매도 ${sentQty}주를 받았는지 모릅니다. 확인될 때까지 이 종목의 손절 감시가 멈춥니다.\n` +
            `→ HTS 에서 체결을 확인하세요\n` +
            `코드 ${sig.reason}`,
        )
      }
      return true // pending 등록 성공. 다음 tick 이 hasPendingOrder 로 스킵.
    }
    log(
      `[${sig.ticker}] 매도 주문 전송 (${sentQty}주 ${sig.market ? '시장가' : `@${sig.price}`}) reason=${sig.reason}${sig.unalignedPrice != null ? ` (호가 정렬 ${sig.unalignedPrice}→${sig.price})` : ''}`,
    )
    // 주문 시점 알림(후보 DA) — 체결가·실현손익은 모른다(시장가는 주문 뒤에 정해진다). 추정값을 싣지 않는다 —
    // 확정 알림은 resolvePendingOrders 의 sellFillsToNotify 가 실체결가로 낸다(2026-10-27 81,700 표시 ↔ 81,400 체결).
    notifySafe(
      sellMessage({
        ticker: sig.ticker,
        name: ctx.name,
        market: sig.market === true,
        price: sig.price,
        qty: sentQty,
        reason: sig.reason,
        reasonLabel: ctx.reasonLabel, // eodExit 하위 사유 문구 우회
        strategyTag: sig.strategyTag,
        strategyName: strategyDisplayName(sig.strategyKey),
        avgBuyPrice: ctx.avgBuyPrice,
        mode: MODE,
        dryRun: DRY_RUN,
        ts: new Date(),
      }),
    )
    return true
  } catch (e) {
    log(`[${sig.ticker}] 매도 주문 실패: ${e.message}`)
    // 익절의 접수 불명 throw 는 true(단계 소비) — KIS 가 받은 뒤에도 throw 가 난다(DQ Q4-보완).
    return recordSellFailure(sig, ctx.name, e.message, e)
  }
}

/**
 * 오래 미체결된 **지정가** pending을 취소 요청한다 (§6.2).
 *
 * pendingOrder는 중복 주문을 막는 가드인데, 지정가가 부분체결 후 남으면 그 가드가 영구화되어
 * 잔량이 손절·익절 판정을 영영 못 받는다(1차 익절 부분체결 직후 급락이 실제 경로다).
 *
 * **시장가 pending은 대상이 아니다** — 90초 미체결이면 거래정지·상하한가이고, 취소 후
 * 재주문해도 같은 이유로 안 붙는다. 원 주문을 살려두는 편이 낫다.
 * **취소가 확인되기 전에는 로컬에서 pendingOrder를 지우지 않는다** — 다음 resolve 패스가
 * canceled를 보고 부분체결분까지 반영해 닫는다(이중 매도 방지 > 감시 복구 속도).
 */
async function cancelStalePendings(positionsData) {
  const nowMs = Date.now()
  let changed = false
  for (const p of positionsData.positions) {
    const po = p.pendingOrder
    if (!po || po.market === true) continue
    if (po.reason === REASON.OVERNIGHT_ENTRY) continue // 후보 HB R7 — 마감 단일가를 기다리는 주문이다. 닫는 것은 15:35 뒤의 체결 확인이 한다.
    // 취소할 잔량이 없다고 KIS 가 이미 말했다(ⓐ · BO R8) — 재취소도 3회 실패 경보도 없다.
    // 확정은 resolvePendingOrders 의 체결 요약이 즉시 점검으로 한다.
    if (po.noRemainingAt) continue
    if (pendingAgeMs(po, nowMs) < PENDING_STALE_SEC * 1000) continue

    const attempts = po.cancelAttempts ?? 0
    if (attempts >= PENDING_CANCEL_MAX) {
      if (!pendingCancelAlerted.has(p.ticker)) {
        pendingCancelAlerted.add(p.ticker)
        log(`⚠️ [${p.ticker}] 미체결 주문 취소 ${PENDING_CANCEL_MAX}회 실패 — 잔량이 감시 밖`)
        notifySafe(
          `🚨 미체결 주문 취소 실패 — ${p.name ?? p.ticker}\n잔량 ${p.qty}주가 손절 감시 밖에 있습니다.\n→ HTS 에서 미체결 주문을 직접 취소하세요`,
        )
      }
      continue
    }
    const since = po.cancelRequestedAt ? (nowMs - Date.parse(po.cancelRequestedAt)) / 1000 : Infinity
    if (since < PENDING_CANCEL_RETRY_SEC) continue

    // ★ **`orgNo` 없이 취소를 부를 수 없다** (WORK-2026-08-25-order-timeout §③-3-c 한계 · §⑨-2).
    //   미확정 pending 이 매칭으로 회수될 때 `orderId` 는 KIS 체결 조회에서 얻지만 `orgNo` 는
    //   응답 필드에 없어 null 로 남는다. 취소를 시도해도 order.mjs 가 assert 로 던진다.
    //   시도 자체를 스킵하고 알림으로 승격시켜 사용자가 HTS 로 수동 취소하게 한다.
    if (!po.orgNo) {
      if (!pendingCancelAlerted.has(p.ticker)) {
        pendingCancelAlerted.add(p.ticker)
        log(`⚠️ [${p.ticker}] 미체결 주문 취소 불가 — orgNo 없음(미확정에서 회수된 주문). 수동 확인 필요`)
        notifySafe(
          `🚨 미체결 주문 취소 불가 — ${p.name ?? p.ticker}\n` +
            `잔량 ${p.qty}주가 손절 감시 밖에 있습니다(주문번호를 몰라 자동 취소 불가).\n` +
            `→ HTS 에서 미체결 주문을 직접 취소하세요`,
        )
      }
      continue
    }

    if (DRY_RUN) {
      log(`[${p.ticker}] (드라이런) 미체결 지정가 ${Math.round(pendingAgeMs(po, nowMs) / 1000)}초 — 취소 대상`)
      continue
    }
    try {
      // qty를 넘기지 않는다 — order.mjs가 QTY_ALL_ORD_YN='Y'(잔량 전부 취소)로 보낸다.
      // 원주문 수량을 넘기면 부분체결분만큼 취소가능수량이 줄어 있어 KIS가 수량 초과로 거부하는데,
      // 그게 바로 이 기능이 막으려는 시나리오(부분체결 후 잔량이 영구 pending)다.
      await cancel({ ticker: p.ticker, orderId: po.orderId, orgNo: po.orgNo })
      // 수락(rt_cd 0) 시각 — 이후 이 주문에 새 체결이 없다(잔량 전부 취소). 정착 ① 의 기준점(BU R1).
      // ⛔ catch·공통 꼬리로 옮기지 마라 — 실패한 취소가 체결 0 확정의 증거가 된다.
      if (!po.cancelAcceptedAt) po.cancelAcceptedAt = new Date().toISOString()
      log(`[${p.ticker}] 미체결 주문 취소 요청 (${po.orderId})`)
    } catch (e) {
      // ⓐ "정정/취소할 수량이 없습니다" = 전량 체결(또는 이미 취소) — 실패가 아니다(BO R8).
      //    실패로 세면 3회 뒤 거짓 "잔량이 감시 밖" 경보가 나간다. **cancelAttempts 증가 앞**이어야 한다.
      if (isNoRemainingCancelError(e)) {
        po.noRemainingAt = new Date().toISOString()
        log(`[${p.ticker}] 취소할 잔량 없음 (msg_cd=${e.msgCd ?? '-'}) — 체결 요약으로 확정한다`)
        changed = true
        continue
      }
      log(`[${p.ticker}] 취소 요청 실패: ${e.message}`)
    }
    // 성공·실패 무관하게 기록한다. 실패도 재시도 간격·상한의 대상이다.
    po.cancelRequestedAt = new Date().toISOString()
    po.cancelAttempts = attempts + 1
    changed = true
  }
  if (changed) {
    positionsData.updatedAt = new Date().toISOString()
    savePositions(positionsData)
  }
}

// ---------- 후보 HB — 종가 매수 · 다음 거래일 시가 매도 (판정은 `nightClose.mjs` · 여기는 파일·주문·저장) ----------

let nightBuyDate = null // 오늘 매수를 시도했다(또는 안 사기로 했다) — 주문 **전에** 세운다. 같은 날 두 번째 파일·다음 tick 이 또 사지 않게.
const nightSellTried = new Set() // `날짜|티커` — 개장 전 매도는 종목마다 하루 한 번이다. 거부돼도 다시 내지 않는다(정규장 청산이 받는다).
const nightSold = new Set() // `날짜|티커` — 오늘 매도 주문이 접수됐거나 접수됐을 수 있다. 미접수가 증명되면 tick 의 정리 결과 처리가 지운다.

/** 오늘 이 종목의 매도 주문을 이미 냈나. 다시 떠도 같도록 장부를 본다. 장부를 못 읽으면 막지 않는다(BN — 매도를 막지 않는다 · 걸린 주문 가드는 따로 있다). */
function nightSoldToday(ticker, today) {
  const key = `${today}|${ticker}`
  if (nightSold.has(key)) return true
  try {
    const { rows } = readJSONLTolerant(TRADES_FILE)
    if (!soldToday(rows, { dryRun: DRY_RUN, ticker, today })) return false
  } catch (e) {
    logTriggerOnce(`night-sold|${e.message}`, `⚠️ 오늘 매도 여부 확인 실패 — 매도를 막지 않는다: ${e.message}`)
    return false
  }
  nightSold.add(key)
  return true
}

/**
 * 개장 전 매도(R8). 파는 때·대상은 `nightSellTargets` 가 정한다. ⛔ 여기서 `eodExit` 을 지우지 마라 — 거래정지로 안 팔리면 다음 거래일에
 * 다시 팔아야 한다. 체결되면 포지션째 사라진다. ⛔ 다른 전략의 청산을 이 경로로 옮기지 마라.
 */
export async function nightExitPass(positionsData, waiting = !!lateBase) {
  const today = kstDate()
  const { sell, unknown } = nightSellTargets(positionsData.positions, { nowMs: Date.now(), today, waiting })
  for (const p of unknown) {
    const key = `${today}|${p.ticker}`
    if (nightSellTried.has(`${key}|unknown`)) continue
    nightSellTried.add(`${key}|unknown`)
    log(`⚠️ [${p.ticker}] 어제 종가 매수의 체결 수량을 확인하지 못했다 — 개장 전 매도를 내지 않는다`)
    notifySafe(
      `⚠️ 시가 매도 보류 — ${p.name ?? p.ticker}(${p.ticker})\n` +
        `어제 종가에 산 수량을 KIS 에서 확인하지 못해 팔지 않았습니다. 확인되면 바로 팝니다.\n` +
        `→ HTS 에서 보유 수량을 확인하고 필요하면 직접 파세요`,
    )
  }
  for (const p of sell) {
    const key = `${today}|${p.ticker}`
    if (nightSellTried.has(key) || nightSoldToday(p.ticker, today)) continue
    nightSellTried.add(key)
    if (await executeSellSignal(nightSellSignal(p), positionsData, { name: p.name, avgBuyPrice: p.avgPrice })) {
      nightSold.add(key)
      positionsData.updatedAt = new Date().toISOString()
      savePositions(positionsData) // 종목마다 바로 저장한다 — 다음 주문 도중 꺼져도 이 매도의 pending 이 남는다
    } else {
      notifySafe(
        `⚠️ 시가 매도 주문 실패 — ${p.name ?? p.ticker}(${p.ticker})\n` +
          `개장 전 매도가 접수되지 않았습니다. 정규장이 열리면 바로 다시 팝니다(시가는 놓칩니다).`,
      )
    }
  }
}

/** 오늘은 종가에 사지 않는다 — 까닭을 한 번만 남긴다. */
function nightGiveUp(why, alert = true) {
  nightBuyDate = kstDate()
  log(`종가 매수 안 함 — ${why}`)
  if (alert) notifySafe(`ℹ️ 오늘 종가 매수 안 함\n${why}\n보유 종목 감시와 매도는 그대로입니다.`)
}

/**
 * 종가 매수(R4~R6). `context()` 는 지금의 데몬 상태 — 주문마다 다시 읽는다(루프 중에 손실 한도·동결이 걸릴 수 있다).
 * 전략이 꺼져 있으면 파일을 하나도 열지 않는다.
 */
export async function nightEntryPass(positionsData, regime, context) {
  const today = kstDate()
  const c = context()
  if (nightBuyDate === today || !inNightBuyWindow(Date.now()) || c.blocked || marketPhase() !== 'POST_AUCTION') return
  const active = nightActive(regime, c.settings, c.strategies, today)
  if (!active) return
  if (existsSync(NIGHT_STOP_FILE)) return logTriggerOnce('night-stop', '종가 매수 안 함 — state/NIGHT_STOP 파일이 있다')
  if (!startedBeforeAuction(c.startedAt, Date.now())) return nightGiveUp('데몬이 15:20 뒤에 켜졌습니다 — 이미 낸 주문이 있는지 확실하지 않습니다.')

  let doc
  try {
    doc = readJSON(nightPlanFile(today))
  } catch (e) {
    return logTriggerOnce(`night-plan|${e.message}`, `⚠️ 종가 매수 계획을 읽지 못했다(다음 tick 재시도): ${e.message}`)
  }
  if (!doc) return // 아직 고르는 중이다
  const bad = nightPlanProblem(doc, { today, mode: MODE, dryRun: DRY_RUN, nowMs: Date.now() })
  if (bad) return nightGiveUp(`계획 파일을 쓸 수 없습니다 — ${bad}`)
  if (!doc.marketUp) return nightGiveUp('시장이 낮 동안 오르지 않았다', false) // 고르는 쪽이 이미 알렸다

  // 오늘 이미 냈는지는 장부가 답한다. ⛔ 깨진 줄이 하나라도 있으면 사지 않는다 — 그 줄이 오늘의 매수였을 수 있다(R4-6).
  let ledger
  try {
    ledger = readJSONLTolerant(TRADES_FILE)
  } catch (e) {
    return nightGiveUp(`거래 기록을 읽지 못했습니다 (${e.code ?? e.name}).`)
  }
  if (ledger.bad.length > 0) return nightGiveUp('거래 기록에 깨진 줄이 있습니다.')
  if (orderDays(ledger.rows, DRY_RUN, (r) => r.side === 'buy' && r.strategyKey === OVERNIGHT_KEY).some((d) => d === null || d === today)) {
    return nightGiveUp('오늘 이미 종가 매수를 냈다', false)
  }

  const { orders, reason } = planNightOrders({
    picks: doc.picks,
    positions: positionsData.positions,
    baseEquityKRW: c.baseEquityKRW,
    active,
    strategies: c.strategies,
    lossTickers: lossExitTickersFrom(ledger.rows, [today]),
  })
  if (orders.length === 0) return nightGiveUp(`${reason}.`)
  nightBuyDate = today
  for (const o of orders) {
    if (context().blocked || !inNightBuyWindow(Date.now())) return log(`종가 매수 중단 — ${o.rank}위 ${o.ticker} 부터 내지 않았다`)
    await nightBuy(o, positionsData, regime, doc.generatedAt)
  }
}

/** 종가 매수 1건 — 지정가는 마감 단일가에서 종가로 체결된다. 현금이 모자라면 아는 현금만큼 줄여 한 번만 다시 낸다(R5 ⑤). */
async function nightBuy(o, positionsData, regime, seenAt) {
  const strategyTag = `${regime.regime} · 종가 매수 ${o.rank}위`
  const send = (qty) =>
    executeSignal(
      {
        type: REASON.OVERNIGHT_ENTRY,
        ticker: o.ticker,
        side: 'buy',
        qty,
        market: false,
        price: o.limit,
        reason: REASON.OVERNIGHT_ENTRY,
        strategyTag,
        strategyKey: OVERNIGHT_KEY,
        name: o.name,
        refPrice: o.price,
      },
      { dryRun: DRY_RUN, baseQty: baseQtyOf(heldQtyByTicker, o.ticker, 'buy', positionsData.positions) },
    )
  try {
    let r = await send(o.qty)
    if (r.reason === 'INSUFFICIENT_CASH') {
      const less = affordableQty(r.detail.orderableCash, o.limit)
      if (less > 0 && less < o.qty) r = await send(less)
    }
    if (r.skipped) {
      handleEntrySkip(o, r)
      // 낮 매수는 60초 뒤 다시 보지만 이 매수는 하루 한 번이다 — 조회 실패로 못 산 것을 말해 둔다.
      if (r.reason === 'CASH_CHECK_FAILED') notifySafe(`⚠️ 종가 매수 못 함 — ${o.name}(${o.ticker})\n주문가능현금을 확인하지 못했습니다.`)
      return
    }
    cashCheckFailStreak = 0
    const { pending, timedOut, detail } = r
    const stopLoss = { price: o.stop, pct: Math.round((o.stop / o.limit - 1) * 10_000) / 100 }
    const rationale = '종가에 사서 다음 거래일 시가에 판다 · 익절 없음'
    positionsData.positions.push({
      ticker: o.ticker,
      name: o.name,
      market: o.market,
      capitalBucket: 'satellite',
      qty: pending.qty,
      avgPrice: o.limit, // 체결되면 실제 체결가로 바뀐다
      entryDate: kstDate(),
      holdingDays: 0,
      strategyTag,
      strategy_key: OVERNIGHT_KEY,
      rationale,
      stopLoss,
      takeProfit: [],
      lastPrice: o.price,
      lastPriceAt: seenAt,
      pendingOrder: pending,
      // ⛔ 나중에 붙이지 마라 — 그 사이 꺼지면 팔 예정을 잊는다(R6).
      eodExit: { ...NIGHT_EOD_EXIT },
    })
    positionsData.updatedAt = new Date().toISOString()
    savePositions(positionsData)
    markTrades()
    if (timedOut) return log(`[${o.ticker}] 종가 매수 접수 여부 불명 (${pending.qty}주 @ ${o.limit}) — 미확정 pending 등록 — ${detail}`)
    log(`[${o.ticker}] 종가 매수 주문 전송 (${o.rank}위 · ${pending.qty}주 @ ${o.limit})`)
    notifySafe(
      buyMessage({
        ticker: o.ticker,
        name: o.name,
        price: o.limit,
        qty: pending.qty,
        strategyTag,
        strategyName: strategyDisplayName(OVERNIGHT_KEY),
        regime: regime.regime,
        regimeConfidence: regime.confidence,
        rationale,
        stopLoss,
        mode: MODE,
        dryRun: DRY_RUN,
        ts: new Date(),
      }),
    )
  } catch (e) {
    log(`[${o.ticker}] 종가 매수 주문 실패: ${e.message}`)
    // 계좌 단위 거부면 다음 종목도 같은 답이다 — 낮 매수와 같은 래치를 쓴다(BP · 해제는 재기동).
    if (isAccountOrderReject(e)) entryFrozen = true
    notifySafe(
      `🚫 종가 매수 주문 실패 — ${o.name}(${o.ticker})\n오늘은 이 종목을 다시 주문하지 않습니다.\nKIS 응답: ${e.msg1 ?? '-'}` + (e.msgCd ? `\n코드 ${e.msgCd}` : ''),
    )
  }
}

/**
 * 매도 주문을 지금 억제해야 하는가. 상한에 걸렸어도 쿨다운이 지나면 1회 재시도를 허용한다
 * — 일시 장애로 손절이 당일 봉인되는 것을 막는다.
 */
function isSellBlocked(ticker) {
  const rec = sellFailStreak.get(ticker)
  if (!rec || rec.count < SELL_FAIL_MAX) return false
  return (Date.now() - rec.lastAt) / 1000 < SELL_FAIL_COOLDOWN_SEC
}

/** 매도 전송 실패 1건 기록. 상한 도달 시 알리고, 쿨다운 동안 재전송을 억제한다(§9.6). */
function noteSellFailure(ticker, name) {
  const n = (sellFailStreak.get(ticker)?.count ?? 0) + 1
  sellFailStreak.set(ticker, { count: n, lastAt: Date.now() })
  if (n >= SELL_FAIL_MAX && !sellFailAlerted.has(ticker)) {
    sellFailAlerted.add(ticker)
    // ⛔ "중단합니다" 로 되돌리지 마라 (BP-2) — 손절·익절·eodExit 경로는 `isSellBlocked` 쿨다운 뒤 신호가
    //   다시 서면 재전송한다(일시 장애로 손절이 당일 봉인되지 않게). 단 **일일손실 청산은 `givenUpOf` 로 이
    //   종목을 다시 시도하지 않는다** — 문구가 두 경로를 모두 참으로 말해야 한다(리뷰 차단 · `G-BP2`).
    log(
      `⚠️ [${ticker}] 매도 주문 ${SELL_FAIL_MAX}회 연속 실패 — 매도 조건이 유지되면 ${SELL_FAIL_COOLDOWN_SEC}초 뒤 재시도 · 일일손실 청산은 재시도 안 함`,
    )
    notifySafe(
      `⚠️ 매도 ${SELL_FAIL_MAX}회 연속 실패 — ${name ?? ticker}(${ticker})\n` +
        `매도 조건(손절·익절·트레일링·장 마감 청산)이 유지되면 ${SELL_FAIL_COOLDOWN_SEC}초 뒤 다시 시도합니다.\n` +
        `→ HTS 에서 계좌·주문 상태를 확인하고 필요하면 수동으로 매도하세요\n` +
        `일일손실 청산은 이 종목을 더 시도하지 않습니다. (이 알림은 오늘 이 종목에 1회)`,
    )
  }
}

/**
 * 매도 실패 1건을 사유별로 기록한다(DQ R4-2 · Q4-보완). 익절은 익절 전용 축만 · 그 밖은 기존 스트릭(§9.6).
 * ⛔ 익절 실패를 noteSellFailure 로 보내지 마라 — 익절 재시도가 손절 억제 문턱(SELL_FAIL_MAX)을 소비한다.
 * @param thrown catch 갈래의 오류(미전송 갈래는 생략 = 확실히 안 보냄)
 * @returns 단계를 소비할 것인가 — 익절의 접수 불명 throw 만 true
 */
function recordSellFailure(sig, name, detail, thrown = null) {
  if (sellFailureKind(sig.reason) !== 'TAKE_PROFIT') {
    noteSellFailure(sig.ticker, name)
    return false
  }
  // 접수 불명 판정(DQ Q4-보완 · 이 1곳). 확정 거부의 유일한 근거는 kis/order.mjs 거부 분기가 싣는 msgCd 다 —
  //   그 밖의 throw 는 KIS 가 이미 받았을 수 있어서(본문 중단·5xx 비JSON·append 실패는 GV 뒤로 order.mjs·executor 가
  //   미확정 pending 으로 보낸다 — 이 갈래는 남는 throw 의 안전망이다), 재시도하면 같은 차수 익절이 겹쳐 나간다(1차 50% 가 겹치면 사실상 전량 매도). 단계 소비 + 사람 확인.
  //   ⛔ 재시도로 되돌리지 마라 · 카운터·sellFailStreak 를 올리지 않는다(Q3).
  if (thrown && !thrown.msgCd) {
    const key = takeProfitStageKey(sig.ticker, sig.reason)
    const nth = Number(key.slice(-1)) + 1
    log(`[${sig.ticker}] 익절 주문 접수 불명 (${nth}차) — 단계 소비 · 재전송 안 함 — ${detail}`)
    if (!tpGaveUpAlerted.has(key)) {
      tpGaveUpAlerted.add(key)
      notifySafe(
        `⚠️ 익절 주문 접수 여부 불명 — ${name ?? sig.ticker}(${sig.ticker}) ${nth}차\n` +
          `중복 매도를 막으려고 이 익절 단계를 소비했습니다 — 다시 보내지 않습니다.\n` +
          `손절·트레일링 감시는 계속됩니다.\n` +
          `→ HTS 에서 KIS 체결 내역을 확인하세요(체결됐다면 보유 수량이 줄었을 수 있습니다)\n` +
          `오류: ${detail}`,
      )
    }
    return true
  }
  noteTakeProfitFailure(sig, name, detail)
  return false
}

/** 익절 주문 실패 1건(DQ R4-3). 상한 도달 시 (티커·차수)당 1회 알린다 — 시도마다 알림 0(Q5). */
function noteTakeProfitFailure(sig, name, detail) {
  const key = takeProfitStageKey(sig.ticker, sig.reason)
  const nth = Number(key.slice(-1)) + 1
  const n = (tpFailStreak.get(key)?.count ?? 0) + 1
  tpFailStreak.set(key, { count: n, lastAt: Date.now() })
  log(`[${sig.ticker}] 익절 주문 실패 (${nth}차 ${n}회) — ${detail}`)
  if (n === TP_RETRY_MAX && !tpGaveUpAlerted.has(key)) {
    tpGaveUpAlerted.add(key)
    // detail 은 KIS 오류 문구(status·msg_cd·msg1)다 — URL·토큰을 싣지 않는다.
    notifySafe(
      `⚠️ 익절 주문 ${TP_RETRY_MAX}회 실패 — ${name ?? sig.ticker}(${sig.ticker}) ${nth}차\n` +
        `오늘은 이 익절을 더 보내지 않습니다. 익절선은 그대로 남아 데몬이 다시 기동되면 다시 시도합니다.\n` +
        `손절·트레일링 감시는 계속됩니다.\n` +
        `→ HTS 에서 종목 상태(거래정지·VI)와 주문을 확인하세요\n` +
        `마지막 오류: ${detail}`,
    )
  }
}

/**
 * 손절 감시가 죽은 포지션을 알린다.
 *
 * `evaluateHolding`의 손절 분기는 `stopLoss.price`가 falsy면 조용히 건너뛴다 — 그 포지션은
 * 가격이 얼마가 되든 팔리지 않는다. `rollover-lines`가 불완전한 국면 파라미터로 NaN을
 * 계산해 `null`로 저장하면 이 상태가 된다(S-2에서 실제 재현). 운영규칙 2가 "손절 우선"인데
 * 손절 자체가 없는 것이므로, 감시 구멍을 조용히 두지 않는다.
 *
 * 틱마다 쏘면 알림이 마비되므로 종목당 1회만. **데몬은** 자동 청산하지 않는다 — 손절선을 모르는
 * 상태에서 장중에 임의 청산하는 것은 새 리스크다. 사용자가 판단하도록 알리는 데서 멈춘다(§2.3).
 * 다만 **무한정 방치되지도 않는다**: 무감시 지속 시간의 상한(최대 1거래일)은 장후 재배치가
 * `eodExit: UNARMED_STOPLOSS` 예약으로 건다(후보 F · §6.4).
 * 잔여 코어도 예외가 아니다(EU ② · 손절 예외 삭제) — 손절선이 없으면 여기서 경보하고 장후 F 가 다음 장 시가 매도를 예약한다.
 */
function warnIfStopLossUnarmed(position) {
  if (isStopLossArmed(position)) return
  if (stopLossUnarmedAlerted.has(position.ticker)) return
  stopLossUnarmedAlerted.add(position.ticker)
  const raw = JSON.stringify(position.stopLoss ?? null)
  log(`🚨 [${position.ticker}] 손절선 무효(${raw}) — 이 포지션은 손절이 발동하지 않는다`)
  // 손절선 원값(raw)은 위 로그에만 — 본문은 사람 말(후보 BK §4.3).
  notifySafe(
    `🚨 손절 감시 없음 — ${position.name ?? position.ticker}(${position.ticker})\n` +
      `손절선이 비어 있거나 잘못돼 가격이 떨어져도 자동 손절되지 않습니다.\n` +
      `→ state/regime.json 의 국면 파라미터를 확인하고 손절선을 다시 설정하세요\n` +
      `보유 ${position.qty}주 · 평단 ${position.avgPrice?.toLocaleString('ko-KR') ?? '불명'}원`,
  )
}

/** EU ① R2-1 — 잔여 월간 보유 안내의 날짜 래치(KST 날짜). 메모리뿐이다 — 같은 날 재기동 시 1회 재발송은 수용(새 상태 파일 0). */
let residualCoreNoticeDate = null

/** GJ 규칙 8 — 토큰 무효 알림의 날짜 래치(KST). 메모리뿐 — 같은 날 재기동 시 1건 재발송은 수용(파일 래치 0). */
let tokenAlertDateKst = null

/**
 * 후보 GJ 규칙 8 — KIS 토큰 무효 사건(`auth.mjs` 가 캐시를 폐기했다) 알림. **데몬 프로세스당 KST 날짜당 1건.**
 * 메인 루프가 tick 한 바퀴 뒤(예외로 끝난 바퀴 포함) auth.mjs 의 사건 큐를 인출해 넘겨 부른다.
 *
 * - 래치를 **먼저** 세운다 — 발송 실패에도 그대로(재시도 없음 · 손절 경보와 같은 채널이라 반복 발송을 막는 쪽이 낫다).
 * - ⛔ 던지지 마라 · ⛔ 토큰 문자열·요청 URL·원 오류 본문을 싣지 마라(사건 객체는 코드·라벨만 갖는다).
 * - 계속 실패하는 경우는 E-5 시세 연속 실패 경보가 따로 알린다.
 *
 * @returns 발송을 시도했으면 true
 */
export function noticeTokenInvalid(events, { today = kstParts().isoDate, send = notifySafe, logFn = log } = {}) {
  try {
    if (!Array.isArray(events) || events.length === 0) return false
    const head = events[0]
    const why = `${head?.label} (${head?.msgCd})${events.length > 1 ? ` 외 ${events.length - 1}건` : ''}`
    if (tokenAlertDateKst === today) {
      logFn(`⚠️ [GJ] KIS 토큰 무효 응답 — 캐시 폐기·재발급 (${why}) · 오늘 알림은 이미 보냄`)
      return false
    }
    tokenAlertDateKst = today
    logFn(`⚠️ [GJ] KIS 토큰 무효 응답 — 캐시 폐기·재발급 (${why}) · 텔레그램 1건(오늘 1회)`)
    Promise.resolve()
      .then(() =>
        send(
          '🔑 KIS 토큰 무효 응답 — 토큰 캐시를 비우고 재발급합니다\n' +
            `사유: ${why}\n` +
            '다음 조회부터 새 토큰으로 손절 감시가 이어집니다.\n' +
            "→ 계속 실패하면 '시세 조회 연속 실패' 경보가 따로 갑니다 (이 알림은 오늘 다시 보내지 않습니다)",
        ),
      )
      .catch(() => {})
    return true
  } catch {
    return false
  }
}

/**
 * 후보 EU ① R2-1 — 잔여 월간 보유(코어) 기동 감지. 자기 파티션의 `positions[]` 에서 `positionBucket === 'core'`
 * (수량 > 0)을 세어 1건 이상이면 로그 1줄 + 텔레그램 1건 · **같은 KST 날짜에 1회**.
 *
 * ⛔ 판정·주문·매매 동작을 바꾸지 마라 — 안내만 한다. ② 이후 잔여 코어는 단기 매매와 같이 취급된다(손절 예외 삭제):
 * 손절선이 없으면 무감시 경보(`warnIfStopLossUnarmed`)가 뜨고 장후 재배치 F 가 다음 장 시가 매도를 예약한다.
 * ⛔ 기동을 막지 마라 · 던지지 마라 — 발송 실패는 삼킨다(기동 거부 = 그날 전 종목 손절 감시 0 · `AK`·`AJ` 결).
 *
 * @returns 발송을 시도했으면 잔여 건수, 아니면 0
 */
export function noticeResidualCore(positions, { today = kstParts().isoDate, send = notifySafe, logFn = log } = {}) {
  try {
    const core = (Array.isArray(positions) ? positions : []).filter((p) => positionBucket(p) === 'core' && p?.qty > 0)
    if (core.length === 0 || residualCoreNoticeDate === today) return 0
    residualCoreNoticeDate = today
    const list = core.map((p) => `${p.name ?? p.ticker}(${p.ticker}) ${p.qty}주`).join(' · ')
    logFn(`⚠️ 남은 월간 보유 ${core.length}건 — 월간 보유 기능 삭제(EU) · KIS 앱에서 직접 정리 필요: ${list}`)
    Promise.resolve()
      .then(() =>
        send(
          `⚠️ 월간 보유 기능이 삭제 예정/삭제됨 — 남은 월간 보유 ${core.length}건: ${list}\n` +
            'KIS(모의) 앱에서 직접 정리하세요. 엔진은 손절선을 만들지 않습니다 — 손절선이 없으면 장후 재배치가 다음 장 시가 매도를 예약합니다.',
        ),
      )
      .catch(() => {})
    return core.length
  } catch {
    return 0
  }
}

/**
 * 기동 시 파일 포지션 ↔ KIS 실잔고 대조 (§9-8). **경보로 끝낸다.**
 *
 * 감시 루프는 positions 파일에 있는 종목만 순회한다 — 파일에 없는 실보유는 가격 조회조차
 * 되지 않아 손절·익절·청산 어느 경로에도 걸리지 않는다. 파일 소실·모드 혼동(--dry-run)·
 * 수동 매수·체결 직후 크래시가 모두 이 상태를 만들며, 지금까지는 로그 한 줄도 남지 않았다.
 *
 * **파일을 고치지 않는다.** 잔고 API는 수량·평단만 주고 손절선을 모른다. 편입하면
 * isStopLossArmed가 즉시 false인 포지션이 생겨 무감시를 숨기기만 하고, 일일손실 트립 시
 * dailyLossExitSignals가 사용자의 수동 보유분까지 시장가로 판다.
 * **기동도 막지 않는다.** 불일치 1건으로 거부하면 정상 감시 중이던 포지션까지 전부 무감시가
 * 된다 — 이 시스템에서 멈춤은 안전이 아니라 손절 상실이다. 그래서 이 함수는 **어떤
 * 경로에서도 throw하지 않는다**(main()의 catch가 process.exit(1)이다).
 */
async function reconcileWithBroker(filePositions) {
  // 갈리는 축은 --dry-run이지 TRADING_MODE가 아니다(paper 주문도 실제로 나가므로 대조 대상).
  // 드라이런 포지션은 가상이라 실잔고와 항상 어긋나고, 그 경보는 정보량이 0이면서
  // 사용자가 이 경보를 무시하도록 학습시킨다 → 실거래 기동의 진짜 경보까지 죽는다.
  if (DRY_RUN) {
    log('잔고 대조 생략 — 드라이런 포지션은 가상이라 실잔고와 대조할 대상이 아니다 (KIS 호출 0)')
    return
  }
  // ── 1단계: 조회·판정. 여기서 실패하면 **아무것도 모르는 상태**다.
  let broker
  let r
  try {
    const bal = await getBalance()
    broker = bal.positions
    bootBalanceSummary = bal.summary ?? null
    // 조회 성공 = 매도 수량 상한을 안다 (E-6 §6.3). 이 한 줄이 KIS 호출을 늘리지 않는 근거다
    // — 이미 받아 온 응답을 그대로 원장으로 삼는다.
    heldQtyByTicker = initHeldQty(broker)
    r = reconcilePositions(filePositions, broker)
  } catch (e) {
    // "대조 실패"와 "불일치 0건"은 다른 사건이다. 같은 문구로 알리면 사용자가 무감시를
    // "이상 없음"으로 오독한다. 재시도하지 않는다 — 기동 지연이 개장 전 시간을 먹는다.
    log(`🚨 잔고 대조 실패 — 무감시 실보유 여부를 확인할 수 없다: ${e.message}`)
    // 원 예외(e.message)는 위 로그에만 — 본문은 사람 말(후보 BK §4.3).
    await notifySafe(
      `🚨 잔고 대조 실패 — 무감시 보유 확인 불가\n` +
        `KIS 잔고를 조회하지 못했습니다 — "불일치 없음"이 아니라 "확인 불가"입니다. 감시는 보유 기록 기준으로 계속됩니다.\n` +
        `→ HTS/MTS 에서 실보유를 직접 확인하세요`,
    )
    return
  }

  // ── 2단계: 포맷·통지. **1단계와 catch를 공유하지 않는다.** 포맷 단계의 예외가 위 catch로
  // 떨어지면 "KIS 잔고를 조회하지 못했다"고 알리게 되는데, 실제로는 조회에 성공했고 불일치
  // 판정도 이미 로그에 남은 상태다 — 두 실패는 운영자가 취할 조치가 다르다.
  // 두 try 사이에 있으므로 여기서 던지면 그대로 main()의 process.exit(1)로 간다(=탈락시킨
  // fail-fast). 옵셔널 체이닝으로 어떤 반환값에도 던지지 않게 고정한다.
  const total =
    (r.untracked?.length ?? 0) +
    (r.phantom?.length ?? 0) +
    (r.qtyOver?.length ?? 0) +
    (r.qtyUnder?.length ?? 0)
  try {
    const excl = r.excludedCount ? ` / 미체결로 대조 제외 ${r.excludedCount}건` : ''
    if (r.clean) {
      // 조용한 정상은 조용한 오류와 구분되지 않는다 — 0건/0건이어도 한 줄 남긴다.
      // 판정 결과(불일치 0건)를 맨 앞에 둔다. 뒤의 두 수치는 축이 달라서(대조 대상은
      // qty>0·미체결 제외, 잔고는 qty>0 전부) 서로 다를 수 있고, 그 자체는 정상이다.
      log(`잔고 대조 정상 — 불일치 0건 (대조 대상 ${r.comparedCount}건 / 잔고 보유 ${broker.length}건${excl})`)
      return
    }
    // 로그는 절단 없이 전 종목을 남긴다. 유형당 5종목 상한은 알림에만 걸린다.
    log(`🚨 잔고 대조 불일치 ${total}건${excl} — 자동 보정하지 않는다(손절선 미상). 감시는 파일 기준으로 계속된다.`)
    for (const p of r.untracked) {
      log(`  [미추적 실보유] ${p.name ?? ''}(${p.ticker}) 잔고 ${p.qty}주 평단 ${p.avgPrice ?? '불명'} — 손절·익절·청산 어느 경로에도 없다`)
    }
    for (const p of r.phantom) log(`  [유령 포지션] ${p.name ?? ''}(${p.ticker}) 파일 ${p.fileQty}주 / 잔고 없음`)
    for (const p of r.qtyOver) log(`  [수량 초과] ${p.name ?? ''}(${p.ticker}) 파일 ${p.fileQty}주 > 잔고 ${p.brokerQty}주`)
    for (const p of r.qtyUnder) log(`  [수량 부족] ${p.name ?? ''}(${p.ticker}) 파일 ${p.fileQty}주 < 잔고 ${p.brokerQty}주`)
    // 기동당 최대 1건으로 합친다. --once가 곧바로 exit해도 전송이 끊기지 않게 여기서만 await한다.
    // 후보 `BT` R6 — 잔고 대조는 initMirror 보다 앞이라 미러 상태를 못 쓴다 → 설정 판독의 소유자(readConfig)를
    // 네트워크 없이 부른다. 설정 오류는 "안 씀" 과 같게 접는다(안내문 한 블록의 유무일 뿐).
    let mirrorConfigured = false
    try {
      mirrorConfigured = !!readConfig()
    } catch {}
    await notifySafe(reconcileMessage(r, { mode: MODE, mirrorConfigured }))
  } catch (e) {
    // 조회는 됐고 판정도 났는데 알림을 못 만든 경우. 위 상세 로그는 이미 남아 있으므로
    // 그 사실을 명시한다 — "조회 실패"로 알리면 운영자가 엉뚱한 곳(KIS 인증·계좌)을 본다.
    log(`⚠️ 잔고 대조 알림 생성 실패 — 조회·판정은 완료됐다(불일치 ${total}건). 위 상세 로그를 확인하라: ${e.message}`)
    await notifySafe(
      `⚠️ 잔고 대조 알림 생성 실패 — 불일치 ${total}건\n` +
        `조회·대조는 완료됐고 알림 본문만 만들지 못했습니다(조회 실패 아님). 감시는 보유 기록 기준으로 계속됩니다.\n` +
        `→ 데몬 로그의 "잔고 대조 불일치" 줄을 확인하세요`,
    )
  }
}

// ---------- 미러 갱신 (SystemDesign §6) ----------
//
// **변경 시에만 push한다.** 슬롯이 코얼레싱되므로 매 tick 호출해도 전송량이 폭증하지는
// 않지만, 그때마다 JSON 매핑과 파일 재판독이 tick 안에서 돈다. 값이 그대로면 아무것도 하지
// 않는 편이 싸고, "무엇이 언제 바뀌었나"가 로그에서도 읽힌다.

let lastRegimeKey = null
let lastPlanKey = null
let lastDailyRiskKey = null

function markPlanAndRegime(regime, plan) {
  const rKey = regime?.asOfDate && regime?.regime ? `${regime.asOfDate}|${regime.regime}` : null
  if (rKey && rKey !== lastRegimeKey) {
    lastRegimeKey = rKey
    markRegime(regime)
  }
  const pKey = plan ? `${plan.asOfDate}|${plan.generatedAt}|${plan.candidates?.length ?? 0}` : 'none'
  if (pKey !== lastPlanKey) {
    lastPlanKey = pKey
    markWatchlist(plan)
  }
}

// 후보 DI-2 — 섹터 지도 "변경 시 재발행"(U2). mtime 이 같으면 파일을 읽지도 않는다 · 키가 같으면 보내지 않는다.
// ⚠️ `CB` 늦은 활성 재발행은 키 **와** mtime 둘 다 지운다 — 키만 지우면 mtime 단락이 재발행을 막는다(E4).
let lastSectorMapKey = null
let lastSectorMapMtimeMs = null

/**
 * 동기 · 네트워크 0 · **어떤 실패도 던지지 않는다**(E2). 문서는 `markSectorMap` 인자로만 쓴다(E5).
 * `deps` 는 게이트 주입용(G-DI9) — 운영 경로는 기본값 하나다.
 */
export function markSectorMapIfChanged({
  stat = () => statSync(SECTOR_MAP_FILE),
  read = () => readJSON(SECTOR_MAP_FILE),
  mark = markSectorMap,
  logLine = log,
} = {}) {
  try {
    let mtimeMs
    try {
      mtimeMs = stat().mtimeMs
    } catch {
      return // 부재 포함 — 로그 0
    }
    if (mtimeMs === lastSectorMapMtimeMs) return
    lastSectorMapMtimeMs = mtimeMs
    let doc
    try {
      doc = read()
    } catch (e) {
      logLine(`섹터 지도 판독 실패(웹 전파 건너뜀 · 매매 무관): ${e?.name ?? 'Error'}`)
      return
    }
    if (
      !doc ||
      typeof doc !== 'object' ||
      doc.schema !== 1 ||
      typeof doc.asOfDate !== 'string' ||
      typeof doc.generatedAt !== 'string' ||
      !Array.isArray(doc.stocks)
    ) {
      logLine('섹터 지도 형식 불일치(웹 전파 건너뜀 · 매매 무관)')
      return
    }
    const key = `${doc.asOfDate}|${doc.generatedAt}|${doc.phase ?? 'CLOSE'}`
    if (key === lastSectorMapKey) return
    lastSectorMapKey = key
    mark(doc)
  } catch (e) {
    try {
      logLine(`섹터 지도 재발행 실패(무시 · 매매 무관): ${e?.message ?? String(e)}`)
    } catch {}
  }
}

function markDailyRiskIfChanged(positionsData) {
  const today = kstDate()
  const entriesCount = (positionsData?.positions ?? []).filter((p) => p.entryDate === today).length
  const key = `${realizedPnlToday}|${dailyLossTripped}|${entriesCount}|${baseEquityKRW}`
  if (key === lastDailyRiskKey) return
  lastDailyRiskKey = key
  // 현금·출처는 establishBaseEquity가 확정한 값을 그대로 옮긴다. 여기서 다시 계산하면
  // 화면의 분모와 판정의 분모가 갈린다.
  const saved = readJSON(DAILY_RISK_FILE)
  const sameDay = saved?.date === today
  markDailyRisk({
    tradeDate: today,
    baseEquityKRW,
    cashKRW: sameDay ? saved.cashKRW : null,
    cashSource: sameDay ? saved.cashSource : null,
    realizedPnlKRW: realizedPnlToday,
    maxDailyLossPct,
    lossLimitHit: dailyLossTripped,
    entriesCount,
  })
}

// ---------- helpers ----------

/** 일일 손실 산식의 미실현 합(원). 순수 함수 — 게이트가 값으로 잰다(G-BO8). */
export function unrealizedPnlKRW(positions) {
  let unreal = 0
  for (const p of positions) {
    // 매수 pending 의 주문 수량은 체결 확정 전이라 평가손익이 없다(BO R10). 넣으면 체결됐는지
    // 모르는 수량의 **없는 손실**이 한도를 트립시켜 실보유 전 종목을 강제 청산할 수 있다.
    // 매도 pending 은 그대로 — 주식은 체결 확정 전까지 보유다(실현손익은 확정 시 들어온다).
    const q = p.pendingOrder?.side === 'buy' ? Math.max(0, p.qty - p.pendingOrder.qty) : p.qty
    unreal += ((p.lastPrice ?? p.avgPrice) - p.avgPrice) * q
  }
  return unreal
}

/**
 * 당일 시작 자산을 확정한다. 기동 시 1회. KIS 추가 조회 없음 —
 * plan.cashKRW는 apply-plan이 KIS 실측 orderableCash로 덮어쓴 값이고 avgPrice는 체결가다.
 * 같은 날 재시작이면 저장값을 그대로 써서 분모가 흔들리지 않게 한다.
 * `ledger` 는 main 이 기동 시 1회 읽은 `readTradesLedger()` 결과다 — 같은 기동의 포기 판정과
 * 실현손익 재생이 서로 다른 판독을 보지 않게 넘겨받는다(BN R3-2). 미제공(단독 호출)이면 스스로 읽는다.
 */
export async function establishBaseEquity(positionsData, plan, ledger) {
  const today = kstDate()
  const saved = readJSON(DAILY_RISK_FILE)
  if (saved?.date === today && Number(saved.baseEquityKRW) > 0) {
    // 후보 DT R6 — 장부는 확정 시점 것만 믿는다. ⛔ 현재 보유로 재구성하지 마라(오늘 판 종목·추가 매수가 섞인다 · Q7 ⓑ).
    openingBook = Array.isArray(saved.openingBook) ? saved.openingBook : null
    if (!openingBook) logNoOpeningBook('오늘 파일에 장부 없음')
    return Number(saved.baseEquityKRW)
  }

  // 후보 HB R8 — 어제 종가 매수가 아직 정리되지 않았으면 산 수량을 모른다. 그대로 확정하면 안 산 몫까지 자산으로 세어 분모가 부푼다.
  //   첫 tick 이 정리한 뒤 지연 확정(BM)이 바로 잇고, 개장 3분 전까지 모르면 그 주문을 빼고 확정한다(`lateBaseEquityPass`). 실패가 아니므로 기동 경고(M1)를 내지 않는다(`night`).
  //   그 시각 뒤에 켜졌으면 미루지 않고 여기서 같은 규칙으로 확정한다 — 미루면 첫 tick 의 매도가 먼저 나가 그날 한도가 꺼진다.
  const night = positionsData.positions.some((p) => isUnsettledNightBuy(p, today))
  if (night && !nightBaseDue(Date.now())) {
    log('기준 자산 확정을 미룬다 — 어제 종가 매수의 체결 수량 확인이 먼저다')
    lateBase = { attempts: 0, lastAttemptMs: 0, error: null, night }
    return 0
  }
  if (night) positionsData = { ...positionsData, positions: withoutUnsettledNightBuys(positionsData.positions, today) }

  // plan.cashKRW는 apply-plan의 현금 검증을 통과한 날에만 KIS 실측값이다.
  // DOWNTREND(후보 0건)·--no-cash-check·계획 없음(이월 포지션만)에서는 추정치거나 아예 없어서,
  // 그대로 쓰면 분모가 통째로 빠진다 — 보유 2천만·현금 8천만이면 -5% 한도가 실제 -1%에서
  // 발동해 전량 강제 청산이 나간다. 못 믿는 날은 KIS에서 직접 가져온다(기동 시 1콜).
  let cash = plan?.cashCheck?.skipped === false ? Number(plan.cashKRW) : NaN
  let cashSource = 'plan'
  // BM — 오늘 주문이 이미 있으면 KIS 현금은 시작 자산이 아니다(미체결 매수가 깎고 체결 매도가
  // 실현손익을 섞는다 → 과잉 트립). 지연 확정 포기 뒤 같은 날 재기동이 이 경로로 들어온다.
  // 판독 실패도 "주문 없음" 을 증명하지 못하므로 포기 쪽으로 접는다(신규 진입 동결 = 안전 측).
  // BN — 오늘 것일 수 있는 깨진 줄(suspect)도 같다. 그 줄이 오늘 주문이었을 수 있다.
  // §Q-보완-C — 같은 판정이 장부도 가른다: plan 현금 경로는 아래 포기를 건너뛰지만, 사유가 있으면 이 시점 보유는
  //   장 시작 보유가 아니다(오늘 판·산 수량이 섞인다) → 장부 없음(그날 현행 산식). ⛔ 분모 확정은 그대로다(BM).
  //   판정 위치: plan 판독 뒤 · KIS 분기 앞(G-BM7 순서) · 분기 **밖**(plan 경로도 지난다).
  const lg = ledger ?? readTradesLedger(today)
  let reason = null
  if (lg.error) reason = `거래 기록 판독 실패: ${lg.error}`
  else if (lg.suspectLines.length > 0) reason = '거래 기록 손상 — 오늘 주문 여부 판정 불가'
  else if (countTodayTradeRows(lg.rows, today, DRY_RUN) > 0) reason = '오늘 주문 발생'
  if (!Number.isFinite(cash) || cash < 0) {
    if (reason) {
      baseEquityGaveUp = true // lateBase 를 만들지 않는다 — 지연 재시도 없음
      const msg = baseEquityMessage('M3', { reason })
      log(oneLine(msg))
      notifySafe(msg)
      return 0
    }
    try {
      cash = (await getOrderableCash()).orderableCash
      cashSource = 'kis'
    } catch (e) {
      log(`기준 자산 확정 실패 — 주문가능현금 조회 오류: ${e.message}`)
      // 추측으로 메우지 않는다. 판정 비활성 + 신규 진입 동결 + 지연 확정(BM). 동기 재시도를
      // 하지 않는 이유: 기동 직후 첫 tick 의 손절 감시를 수십 초 늦춘다. 기동 조회도 1회로 친다.
      lateBase = { attempts: 1, lastAttemptMs: Date.now(), error: e.message, ...(night ? { night } : {}) }
      return 0
    }
  }
  return commitBaseEquity(positionsData, cash, cashSource, reason)
}

/** 후보 DT — "장부 없음" 로그의 유일한 출처(같은 날 판독·확정 두 경로가 1줄씩만 남긴다). */
function logNoOpeningBook(why) {
  log(`장 시작 보유 장부 없음 — 오늘은 이월분 0(현행 산식) · ${why}`)
}

/** 후보 DT R9 — 텔레그램 0 · 로그 1줄(기동 확정 · 지연 확정 공통 · 장부가 없으면 `logNoOpeningBook` 이 이미 적었다). */
function logOpeningCarry() {
  if (!Array.isArray(openingBook)) return
  const carry = openingCarryKRW(openingBook, unpricedSellTickers)
  const prov = openingBook.filter((e) => e?.basisSource === 'file').length
  const unknown = openingBook.filter((e) => !(typeof e?.basis === 'number' && e.basis > 0)).length
  log(`장 시작 보유 이월 평가손익 ${Math.round(carry).toLocaleString('ko-KR')}원 (장부 ${openingBook.length}건 · 기준가 잠정 ${prov} · 미지 ${unknown})`)
}

/**
 * 기준 자산 = 현금 + Σ(취득원가). 기동·지연 확정이 같은 식·같은 파일 형태를 쓴다(원자적 쓰기).
 * `noBookReason` — 오늘 주문 행 판정 사유(`establishBaseEquity` 의 BM 판정 · 지연 확정은 `lateBaseEquityStep` 이 이미 0 행만 통과시킨다).
 */
function commitBaseEquity(positionsData, cash, cashSource, noBookReason = null, seenBasis = null) {
  let base = cash
  for (const p of positionsData.positions) base += p.avgPrice * p.qty
  // 후보 DT R2 — 장부를 기준 자산과 같은 쓰기 1회에 싣는다(둘이 갈라진 파일이 남지 않게). 오늘 주문 행 0 일 때만 이 시점
  //   보유 = 장 시작 보유다 — 아니면 장부 없음(§Q-보완-C · ⛔ 장중 보유로 재구성하지 않는다).
  //   직전 거래일 판정이 던지면(HOLIDAYS 표 문제) 잠정 기준가 전부 미지 — 확정 쓰기·기동을 막지 않는다(§Q-보완-B).
  let prevDay = null
  try {
    prevDay = kstParts(previousTradingDay()).isoDate
  } catch (e) {
    log(`⚠️  직전 거래일 판정 실패 — 장부 잠정 기준가 전부 미지(시세 승격 대기): ${e.message}`)
  }
  // §Q-보완-D — 지연 확정만 `seenBasis`(확정 전 보유 패스가 받은 기준가)를 넘긴다 · 기동 확정은 null(그대로).
  const book = noBookReason ? null : applySeenBasis(openingBookOf(positionsData.positions, kstDate(), prevDay), seenBasis, kstDate())
  if (!book) logNoOpeningBook(noBookReason)
  writeJSON(DAILY_RISK_FILE, {
    date: kstDate(),
    dryRun: DRY_RUN,
    baseEquityKRW: base,
    cashKRW: cash,
    cashSource,
    establishedAt: new Date().toISOString(),
    openingBook: book,
  })
  openingBook = book
  return base
}

/**
 * 후보 DT R5 — 승격된 장부만 같은 파일에 되쓴다. 기준 자산·현금·출처·확정 시각·날짜는 읽은 그대로(BM R3 — 분모 불변).
 * 파일이 오늘 것이 아니면 쓰지 않는다. **던지지 않는다** — 쓰기 실패는 메모리 장부로 판정을 계속한다(손절 패스를 죽이지 않는다).
 */
function saveOpeningBook(book) {
  try {
    const saved = readJSON(DAILY_RISK_FILE)
    if (saved?.date !== kstDate()) return
    writeJSON(DAILY_RISK_FILE, { ...saved, openingBook: book })
  } catch (e) {
    logTriggerOnce(`opening-book-save|${e.message}`, `⚠️ 장 시작 보유 장부 저장 실패(메모리 값으로 판정 계속): ${e.message}`)
  }
}

const LATE_BASE_FAST_MS = 61_000 // KIS 토큰 발급 1분 1회 제한(EGW00133) 위
const LATE_BASE_SLOW_MS = 300_000
const LATE_BASE_FAST_TRIES = 10

/**
 * BM R1 — 기준 자산 지연 확정 판정. 순수·동기. **검사 순서가 규칙이다.**
 * ① 오늘 주문 행이 하나라도 있으면 포기: 미체결 매수는 `ord_psbl_cash` 를 깎고(분모 과소 →
 *    과잉 트립 = 전량 강제 청산) 체결된 매도는 실현손익을 분모에 섞는다. 보정식은 미실측 전제다.
 * ② 정규장이 끝났으면 포기(더 확정할 이유가 없다) · 08:30 전은 대기.
 * ③ pending 이 붙은 포지션이 있으면 대기 · ④ 간격 미달이면 대기 · ⑤ 시도.
 * 오류 분류는 하지 않는다 — 분 단위 재조회라 영구 오류여도 호출이 상한 안에 갇힌다.
 * @returns {'TRY'|'WAIT'|'GIVE_UP'}
 */
export function lateBaseEquityStep({ nowMs, phase, attempts, lastAttemptMs, todayRows, anyPending }) {
  if (todayRows > 0) return 'GIVE_UP'
  if (phase === 'POST_AUCTION' || phase === 'CLOSED' || phase === 'HOLIDAY') return 'GIVE_UP'
  if (phase === 'PRE_MARKET') return 'WAIT'
  if (anyPending) return 'WAIT'
  if (nowMs - lastAttemptMs < (attempts < LATE_BASE_FAST_TRIES ? LATE_BASE_FAST_MS : LATE_BASE_SLOW_MS)) return 'WAIT'
  return 'TRY'
}

/**
 * 오늘(KST)·같은 파티션의 trades.jsonl 행 수 — 이벤트 종류 무관(주문·타임아웃·체결·미확정 전부).
 * 날짜·파티션 판정은 `restoreRealizedToday` 와 같은 식이다(ts 는 UTC ISO — slice 로 자르지 않는다).
 * ts 가 판독 불가인 행은 날짜를 모르므로 세지 않는다(한 줄 때문에 그날 확정을 영구 포기하지 않는다).
 */
export function countTodayTradeRows(rows, today, dryRun) {
  let n = 0
  for (const r of rows) {
    if (!!r?.dryRun !== dryRun) continue
    // 후보 HB — 단일가 주문의 **정리** 줄은 새 주문이 아니다(어제 주문을 오늘 아침에 닫은 줄). 오늘 낸 것이면 그 주문 줄이 따로 세어진다.
    if (isOvernight(r) && (r.event === 'FILL_CONFIRMED' || r.event === 'ORDER_UNCONFIRMED_TIMEOUT')) continue
    const d = new Date(r?.ts)
    if (Number.isNaN(d.getTime())) continue
    if (kstParts(d).isoDate === today) n += 1
  }
  return n
}

/**
 * BM R4 — 텔레그램·로그 문구(M1 기동 실패 · M2 지연 확정 · M3 포기 · NIGHT 종가 매수 정리 때문에 미뤘는데 개장까지 미확정). 로그와 알림이 같은 문장을 쓴다(로그는 `oneLine`).
 * 후보 BK — 원 예외 문자열은 싣지 않는다(기동 실패 원문은 `establishBaseEquity` 의 로그가 갖는다) · M3 는 차단(🚫)이다.
 */
export function baseEquityMessage(kind, d) {
  if (kind === 'M1') {
    return [
      '⚠️ 기준 자산 미확정 — 신규 진입 동결',
      '주문가능현금 조회 실패로 일일 손실 한도가 비활성입니다. 종목별 손절·익절은 계속 동작합니다.',
      `${LATE_BASE_FAST_MS / 1000}초 뒤부터 재시도합니다.`,
    ].join('\n')
  }
  if (kind === 'M2') {
    return [
      `✅ 기준 자산 확정(지연 ${d.attempt}회차) ${Math.round(d.base).toLocaleString('ko-KR')}원`,
      `일일 손실 한도 ${d.pct}% 활성 · 신규 진입 동결 해제`,
    ].join('\n')
  }
  if (kind === 'NIGHT') {
    return [
      '⚠️ 기준 자산 미확정 — 신규 진입 동결',
      '장이 열렸지만 어제 종가 매수의 정리나 주문가능현금 조회가 끝나지 않아 일일 손실 한도가 비활성입니다. 종목별 손절·익절은 계속 동작합니다.',
      '확인되는 대로 확정하고 다시 알립니다.',
    ].join('\n')
  }
  return [
    `🚫 기준 자산 오늘 확정 불가 — ${d.reason}`,
    '종일 일일 손실 한도 비활성 · 종일 신규 진입 동결. 종목별 손절·익절은 계속 동작합니다.',
  ].join('\n')
}

/**
 * BM R2 — 메인 루프가 `tick()` 완료 뒤 1회 부른다. ⛔ tick·maybeHoldingPass 안에 넣지 않는다
 * (관심 루프 예산·손절 패스를 건드리지 않는다). **어떤 예외도 던지지 않는다.**
 * 멱등: 성공·포기 모두 `lateBase = null` 로 끝나 같은 날 두 번째 전이·알림이 없다(각 ≤1건).
 * 시도 전에 attempts·lastAttemptMs 를 먼저 올린다 — 무엇이 던지든 다음 시도는 간격 뒤다.
 *
 * 후보 HB — 종가 매수의 산 수량 때문에 미룬 날(`night`)만 다르다: **개장 3분 전까지도 모르면 그 주문 수량을 뺀 보유로 확정한다**(개장 전 매도보다 먼저). 기다리기만 하면
 * 계좌 전체의 일일 손실 한도가 하루 종일(그 주문이 풀릴 때까지 며칠이고) 꺼진다. 분모가 작아질 뿐이라 한도는 더 일찍 걸린다(미실현 손익도
 * 미확정 매수를 뺀다 · BO R10). 다른 주문이 걸려 있으면 그대로 기다린다. 나중에 수량이 확인돼도 다시 정하지 않는다.
 */
export async function lateBaseEquityPass(nowMs = Date.now(), phase = marketPhase()) {
  // 종료 요청 중이면 KIS 1콜로 종료를 늦추지 않는다.
  if (!lateBase || baseEquityKRW > 0 || shutdownRequested) return
  let nightOpen = false
  try {
    nightOpen = lateBase.night === true && nowMs >= kstMinuteMs(regularOpenMinutes(new Date(nowMs)), new Date(nowMs))
    let positionsData = currentPositions() ?? { positions: [] }
    if (lateBase.night === true && nightBaseDue(nowMs)) positionsData = { ...positionsData, positions: withoutUnsettledNightBuys(positionsData.positions ?? [], kstDate()) }
    // BN R6 — 관대한 판독(깨진 줄 하나로 영구 WAIT 가 되지 않게). 손상 판정(R2)은 기동 1회의 소유라
    // 여기서 부르지 않는다 — R4 이후 mtime 이 오늘로 바뀌어 기동과 다른 판정을 낸다.
    const todayRows = countTodayTradeRows(readJSONLTolerant(TRADES_FILE).rows, kstDate(), DRY_RUN)
    const step = lateBaseEquityStep({
      nowMs,
      phase,
      attempts: lateBase.attempts,
      lastAttemptMs: lateBase.lastAttemptMs,
      todayRows,
      anyPending: (positionsData.positions ?? []).some(hasPendingOrder),
    })
    if (step === 'WAIT') return
    if (step === 'GIVE_UP') {
      lateBase = null
      lateSeenBasis.clear()
      const msg = baseEquityMessage('M3', { reason: todayRows > 0 ? '오늘 주문 발생' : '정규장 종료' })
      log(oneLine(msg))
      notifySafe(msg)
      return
    }
    lateBase.attempts += 1
    lateBase.lastAttemptMs = nowMs
    const attempt = lateBase.attempts
    let cash
    try {
      cash = (await getOrderableCash()).orderableCash
    } catch (e) {
      lateBase.error = e.message
      log(`기준 자산 지연 확정 ${attempt}회차 실패 — ${e.message}`)
      return
    }
    const base = commitBaseEquity(positionsData, cash, 'kis', todayRows > 0 ? '오늘 주문 발생' : null, lateSeenBasis)
    lateBase = null
    lateSeenBasis.clear()
    if (!(base > 0)) {
      // 진짜 0(현금 0·보유 0) — 재시도 대상이 아니다. 동결은 현금 게이트와 같은 결과다.
      log(`⚠️  기준 자산 지연 확정 ${attempt}회차 — 양수가 아니다(${base}) · 재시도 종료 · 판정 비활성 유지`)
      return
    }
    baseEquityKRW = base
    markDailyRiskIfChanged(positionsData)
    const msg = baseEquityMessage('M2', { attempt, base, pct: maxDailyLossPct })
    log(oneLine(msg))
    logOpeningCarry()
    notifySafe(msg)
  } catch (e) {
    // 상태 파일 판독 실패 등 — tick 마다 부르므로 같은 사유는 1회만 적는다.
    logTriggerOnce(`late-base|${e.message}`, `⚠️  기준 자산 지연 확정 판정 오류(다음 tick 재평가): ${e.message}`)
  } finally {
    // 후보 HB — 개장했는데 아직이면 한 번 알린다. 이 갈래는 기동 경고(M1)를 내지 않았으므로 여기서 말하지 않으면 정규장이 끝날 때까지 조용하다.
    if (nightOpen && lateBase && !lateBase.warned) {
      lateBase.warned = true
      const msg = baseEquityMessage('NIGHT')
      log(oneLine(msg))
      notifySafe(msg)
    }
  }
}

/**
 * 당일 실현손익을 trades.jsonl 행(기동 판독 1회분)에서 재생한다. 기동 시 1회.
 * 별도 파일에 누계를 저장하지 않는 이유: append-only 로그에서 파생 가능한 값을 이중으로
 * 관리하면 두 개의 진실이 생긴다. 날짜 미상 행은 건너뛴다(던지면 그날 손절 감시가 0 · BN) —
 * 그 행이 빠진 과소 복원은 `classifyTradesDamage` 가 따로 세어 신규 진입을 동결한다.
 */
export function restoreRealizedToday(rows, today = kstDate(), dryRun = DRY_RUN) {
  let sum = 0
  for (const r of rows) {
    if (r?.event !== 'FILL_CONFIRMED') continue
    if (!Number.isFinite(r.realizedPnl)) continue
    if (!!r.dryRun !== dryRun) continue
    if (tradeKstDay(r.ts) !== today) continue
    sum += r.realizedPnl
  }
  return sum
}

/**
 * 후보 DE — `days`(KST `YYYY-MM-DD` 목록)에 손실 청산(`isLossExit`)된 티커 집합. 기동 판독 1회분 행에서 재생한다.
 * 파티션(`dryRun`)이 다른 행·날짜 미상 행은 건너뛴다(후자는 BN 동결이 따로 막는다).
 */
export function lossExitTickersFrom(rows, days, dryRun = DRY_RUN) {
  const want = new Set(days)
  const out = new Set()
  for (const r of rows) {
    if (r?.event !== 'FILL_CONFIRMED' || !!r.dryRun !== dryRun) continue
    if (!want.has(tradeKstDay(r.ts))) continue
    if (isLossExit(r)) out.add(String(r.ticker))
  }
  return out
}

/**
 * 후보 DT R8-1 — 오늘·같은 파티션의 체결가 불명 매도 티커(술어는 `risk.mjs::isUnpricedSellFill` 1벌). 기동 판독 1회분 행에서 재생한다.
 */
export function unpricedSellTickersFrom(rows, today, dryRun = DRY_RUN) {
  const out = new Set()
  for (const r of rows ?? []) {
    if (r?.event !== 'FILL_CONFIRMED' || !!r.dryRun !== dryRun || tradeKstDay(r.ts) !== today) continue
    if (isUnpricedSellFill(r)) out.add(String(r.ticker))
  }
  return out
}

/**
 * ts → KST `YYYY-MM-DD`, 판독 불가면 null. ts 는 UTC ISO 다 — slice(0,10) 으로 자르면
 * 08:50~09:00 KST 가 전일 UTC 로 잡혀 하루가 쪼개진다. Invalid Date 는 kstParts 가 RangeError 로
 * 던지므로 먼저 거른다. 문자열만 받는 이유: `new Date(null)` 은 1970 이 되어 날짜 미상 행이
 * "과거 증거" 로 둔갑하고, 그 행의 손익은 재생에서 조용히 빠진다.
 */
function tradeKstDay(ts) {
  if (typeof ts !== 'string') return null
  const d = new Date(ts)
  return Number.isNaN(d.getTime()) ? null : kstParts(d).isoDate
}

/**
 * 후보 BN R2 — trades.jsonl 손상 판정. 순수(입력 → 판정 · I/O 없음). "오늘 기록일 수 있는가" 만 가린다.
 * 날짜 미상 항목 = ⓐ 깨진 줄 ⓑ 오늘 실현손익에 들어갈 수 있는데(체결·유한 손익·같은 파티션) 날짜 미상인 행.
 * 항목마다 ① 오늘 마커의 (lineNo, sha256) 둘 다 일치 → past(승계) ② 파일 mtime 이 오늘 이전 → past
 * ③ 파일상 뒤에 KST 오늘 이전 행이 있으면 past(append 순서 = 시간 순서 · 쓰는 주체가 데몬 하나 ·
 * 뒤 행의 파티션은 묻지 않는다) ④ 그 밖에는 suspect(날짜를 모르면 오늘 것으로 본다 · 보수).
 * ①이 있는 이유: R4 의 개행 덧붙임이 mtime 을 오늘로 바꿔, 없으면 같은 날 재기동이 어제 손상을
 * suspect 로 뒤집는다(판정이 기동 횟수에 좌우). ⛔ suspect 는 승계하지 않는다 — 과거 증명만 승계한다.
 * @returns {{ suspectLines: number[], pastLines: number[], past: { lineNo: number, sha256: string }[] }}
 *   `past` 는 오늘 마커에 기록할 항목(pastLines 의 해시 포함판).
 */
export function classifyTradesDamage({ rows, rowLineNos, bad, mtimeMs }, today, dryRun, marker = null) {
  const sha = (b) => createHash('sha256').update(b).digest('hex')
  // after = 이 항목보다 파일상 뒤에 있는 rows 의 시작 인덱스
  const items = bad.map((b) => ({ lineNo: b.lineNo, after: b.rowsBefore, sha256: sha(b.raw) }))
  rows.forEach((r, i) => {
    if (r?.event !== 'FILL_CONFIRMED' || !Number.isFinite(r.realizedPnl) || !!r.dryRun !== dryRun) return
    if (tradeKstDay(r.ts) !== null) return
    // ponytail: 파싱된 행은 원문 바이트를 들고 있지 않아 재직렬화를 해시한다 — 값이 바뀌면 해시도
    // 바뀌고 공백만 바뀐 편집은 같은 행으로 본다(의미 불변). 원문 해시가 필요해지면 판독기가 raw 를 싣는다.
    items.push({ lineNo: rowLineNos[i], after: i + 1, sha256: sha(JSON.stringify(r)) })
  })
  items.sort((a, b) => a.lineNo - b.lineNo)
  const inherited = marker?.date === today && Array.isArray(marker.past) ? marker.past : []
  const mtimeDay = Number.isFinite(mtimeMs) ? kstParts(new Date(mtimeMs)).isoDate : null
  const suspectLines = []
  const past = []
  for (const it of items) {
    const isPast =
      inherited.some((p) => p?.lineNo === it.lineNo && p?.sha256 === it.sha256) ||
      (mtimeDay !== null && mtimeDay < today) ||
      rows.slice(it.after).some((r) => {
        const day = tradeKstDay(r?.ts)
        return day !== null && day < today
      })
    if (isPast) past.push({ lineNo: it.lineNo, sha256: it.sha256 })
    else suspectLines.push(it.lineNo)
  }
  return { suspectLines, pastLines: past.map((p) => p.lineNo), past }
}

/**
 * 기동 판독 1회: stat(mtime) → 관대한 판독 → 손상 판정. **던지지 않는다.** I/O 예외는 `error`
 * (호출자가 "판독 불가" = 포기·동결로 처리 · ⛔ 빈 배열로 접지 마라 = "오늘 거래 0").
 * `error` 는 오류 코드만 싣는다 — 메시지에는 절대 경로가 들어 있어 텔레그램으로 샌다.
 */
export function readTradesLedger(today = kstDate()) {
  let marker = null
  try {
    marker = readJSON(TRADES_DAMAGE_FILE)
  } catch {
    // 마커 판독 실패 = 승계 없음(첫 판정과 같다 · 동결 쪽으로 기운다)
  }
  try {
    let mtimeMs = NaN
    try {
      mtimeMs = statSync(TRADES_FILE).mtimeMs
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
    const parsed = readJSONLTolerant(TRADES_FILE)
    return { rows: parsed.rows, error: null, ...classifyTradesDamage({ ...parsed, mtimeMs }, today, DRY_RUN, marker) }
  } catch (e) {
    return { rows: [], error: String(e.code ?? e.message), suspectLines: [], pastLines: [], past: [] }
  }
}

/**
 * BN R5 — M4(동결) · M5(과거 손상). 절대 경로·깨진 줄 내용을 싣지 않는다. 리포 상대 경로는 사람이 그 파일을
 * 고쳐야 하므로 행동 줄(→)에만 둔다(후보 BK §4.3). M4 는 신규 진입 동결이라 차단(🚫)이다.
 */
export function tradesDamageMessage(kind, ledger) {
  const lines = (ns) => `${ns.slice(0, 5).join(', ')}번째 줄${ns.length > 5 ? ` 외 ${ns.length - 5}` : ''}`
  if (kind === 'M4') {
    const where = ledger.error ? `판독 불가(${ledger.error})` : lines(ledger.suspectLines)
    return [
      '🚫 거래 기록 손상 — 종일 신규 진입을 동결',
      '오늘 실현손익이 과소 복원되어 일일 손실 한도가 느슨할 수 있습니다. 종목별 손절·익절은 계속 동작합니다.',
      `→ state/trades.jsonl ${where} 을 고친 뒤 재기동하면 해제됩니다(원문은 그대로 두었습니다)`,
    ].join('\n')
  }
  return [
    '⚠️ 과거 거래 기록 손상 — 오늘 매매 영향 없음',
    '장후 정산·웹 체결 표시가 멈춥니다.',
    `→ state/trades.jsonl ${lines(ledger.pastLines)} 을 고쳐 주세요(원문은 그대로 두었습니다)`,
  ].join('\n')
}

function findName(positionsData, ticker) {
  return positionsData.positions.find((p) => p.ticker === ticker)?.name
}

/** eodExit 하위 사유별 알림 라벨 (스펙 §1.4). 미지정 코드는 기본 EOD 라벨을 쓴다. */
export function eodExitLabel(reason) {
  if (reason === 'STOP_BELOW_CLOSE') return '🔴 장전 손절선 하회 청산'
  if (reason === 'STALE_POSITION') return '🔴 보유 장기화 청산'
  // ⑤ S5 §6.6 — LW 원전(익일 시가 청산). 모르는 값이면 일반 문구로 폴백하므로 없어도 안전하지만,
  //   사용자가 '왜 팔렸나' 를 알아야 해서 라벨을 준다. 매매 경로는 기존 eodExit 그대로다.
  if (reason === 'MAX_HOLDING_DAYS') return '🔵 보유 상한 도달 청산'
  // 후보 F — 장후 재배치가 무감시 포지션에 건 시간 상한(최대 1거래일). 발동 메커니즘만 말한다.
  if (reason === 'UNARMED_STOPLOSS') return '🔴 손절선 미확정 청산'
  // 후보 CA — 월간 보유가 새 팩터 스냅샷 상위에서 빠졌다(장후 재배치가 예약). REASON 은 EOD_LIQUIDATE 그대로(AB).
  if (reason === 'CORE_REBALANCE_OUT') return '🔵 월간 보유 리밸런싱 탈락 청산'
  // 후보 Y-2 — 국면 배율 축소(DN-3 C-3 에서 제거 · 새 예약 0). 배포 전 옛 빌드가 심은 예약 잔여의 라벨로만 남는다(REASON 무변경 · AB).
  if (reason === 'CORE_REGIME_SHRINK') return '🔵 월간 보유 국면 축소 청산'
  // DN-8 — 주도주 L1 이 주간 판정 상위 5 밖으로 나갔다(장후 재배치가 예약 · 단기 매매 몫 L1 키만). REASON 은 EOD_LIQUIDATE 그대로(AB) ·
  //   ⛔ 옛 CORE_REBALANCE_OUT 를 재사용하지 마라(대상·키가 다르다).
  if (reason === 'L1_ROTATION_OUT') return '🔵 주도주 주간 교체 청산'
  // 후보 EI — 15:00 매도가 체결되지 않았거나 그날 판정을 못 해 장후 재배치가 넘긴 20일선 이탈(REASON 은 EOD_LIQUIDATE 그대로 · AB).
  if (reason === 'BELOW_SMA20') return '🔵 20일선 이탈 청산'
  // 후보 HB — 개장 전에 못 판 종가 매수분을 정규장에서 판다(개장 전 매도는 이 라벨을 지나지 않는다).
  if (reason === NIGHT_EOD_EXIT.reason) return '🟠 종가 매수분 매도 · 시가 놓침'
  return null // sellMessage가 REASON_KO['EOD_LIQUIDATE']로 폴백
}

/** 후보 EI — 15:00 판정 매도의 하위 라벨(REASON 은 AFTERNOON_EXIT 하나 · 라벨만 판정을 말한다 · AB). */
export function afternoonExitLabel(verdict) {
  if (verdict === 'SELL_SMA20') return '🔵 20일선 이탈 15시 청산'
  if (verdict === 'SELL_MAX_HOLD') return '🔵 보유 상한 15시 청산'
  return null
}

/** 후보 EI — 진입 후보의 20일선 기준. 형식(ISO 날짜 · 종가 19개 유한 양수)이 어긋나면 null(⛔ 지어내지 않는다). */
export function eiBasisFromCandidate(c) {
  const d = c?.ei?.signalDate
  const cs = c?.ei?.closes19
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null
  if (!(Array.isArray(cs) && cs.length === 19 && cs.every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0))) return null
  return { basisDate: d, closes19: [...cs] }
}

/** 직전 거래일 ISO — 달력 표 결함으로 던지면 null(15:00 판정은 기준 없음 = 시간 상한만 · 패스를 죽이지 않는다). */
function prevTradingIsoOrNull() {
  try {
    return kstParts(previousTradingDay()).isoDate
  } catch {
    return null
  }
}

/** eodExit만 제거한 새 포지션 객체 반환. 다른 필드는 유지. */
function removeEodExit(position) {
  const { eodExit, ...rest } = position
  return rest
}

function kstDate() {
  const p = kstParts()
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
}

/**
 * 다전략에서 가장 **엄격한** 값 — **음수 필드 전용** (스펙 ④ §6.4 · 불변식 11b · `money:`).
 *
 * `max_daily_loss_pct` 는 음수다. `min(-5, -3) = -5` 는 "5% 빠질 때까지 안 판다" 는 뜻이라
 * **느슨한 쪽**이고, 엄격한 쪽은 0 에 가까운 `-3` = `Math.max` 다(risk.mjs:247 · :275~279 와
 * 같은 규약 — 두 곳이 갈라지면 한쪽만 고쳐진다). 양수 필드(take_profit_*·max_positions)에
 * 그대로 쓰면 반대로 가장 느슨한 값을 고른다 — 쓰려면 그 필드용 헬퍼를 따로 만든다.
 *
 * **`list.length > 0` 이 보장된 곳에서만 부른다** — 빈 배열이면 `-Infinity` 라 일일손실 청산이
 * 영구 미발동한다(조용한 실패). risk.mjs 의 `isSaneLossPct` 가 한 겹 더 막지만 도달시키지 않는다.
 */
function strictestOf(list, field) {
  return Math.max(...list.map((x) => x.strategy[field]))
}

/**
 * 일일 손실 한도 계산 (§6.1-5 · BG-2 규칙 31 ①). **기동과 tick 재검사가 이 함수 하나를 부른다** — ⛔ 사본 금지.
 * 활성 전략 값(다전략은 가장 엄격한 값)·없으면 `paramsFor` fallback 을 env 와 합쳐 더 엄격한 쪽을 고른다.
 * 국면이 오늘 것이 아니면(stale) 국면 원천을 쓰지 않는다 — 어제 DOWNTREND 의 -2% 가 오늘 청산 트리거가 된다.
 */
export function computeDailyLossLimit({ regimeRaw, today, settings: st, strategies: sg, envPct = ENV_MAX_DAILY_LOSS_PCT }) {
  const regimeStale = regimeRaw?.asOfDate !== today
  // §④ S2: `resolveDailyLossLimit` 의 `regimePct` 인자 소스를 활성 전략(`max_daily_loss_pct`) 으로
  // 교체한다. 우선순위 규칙은 그대로 — env 와 전략값 중 **더 엄격한 쪽**을 채택한다(§6.1-5).
  // 활성 전략을 못 정한 경우(파일 없음·매핑 실패·DOWNTREND) 는 fallback 으로 paramsFor 를 쓴다 —
  // 옛 regime.params.maxDailyLossPct 경로와 정합이며, stale 국면은 여기서도 무시한다.
  let strategyLossPct
  let regimeSource
  if (!regimeStale && regimeRaw?.regime) {
    const active = resolveActiveStrategies(regimeRaw, st, sg)
    if (active.list.length > 0) {
      // 다전략에서는 **가장 엄격한(0 에 가까운) 값**을 채택한다 (④ §6.4). list[0] 을 쓰면
      // 느슨한 전략을 배열 첫 자리에 두는 것만으로 엄격한 전략의 한도가 통째로 무시된다.
      strategyLossPct = strictestOf(active.list, 'max_daily_loss_pct')
      regimeSource = `strategy=${active.list.map((x) => x.key).join('+')}`
      if (regimeRaw.regime === 'DOWNTREND') {
        // CN R9 — 하락장 −2 바닥. 전략 행을 −5 로 편집해도(혹은 손상돼도) 국면 표 값보다 느슨해지지
        // 않는다(더 엄격한 쪽 = 0 에 가까운 쪽 · strictestOf 방향). ⛔ 이 바닥을 빼지 마라.
        // ★ 비교는 **정상 범위 값일 때만**이다 — −0.3 처럼 범위 밖(너무 엄격) 값을 그대로 넘기면
        //   resolveDailyLossLimit 가 무효로 보고 env(−5)로 풀린다. 범위 밖은 바닥으로 접는다(완화가 아니라 −2).
        const floor = paramsFor('DOWNTREND').maxDailyLossPct
        strategyLossPct = isSaneLossPct(strategyLossPct) ? Math.max(strategyLossPct, floor) : floor
        regimeSource += ` · DOWNTREND 바닥 ${floor}%`
      }
    } else {
      // fallback: 전략 파일이 없거나 매핑에서 못 찾음. paramsFor 가 국면 기본을 준다.
      try {
        strategyLossPct = paramsFor(regimeRaw.regime).maxDailyLossPct
        regimeSource = `paramsFor(${regimeRaw.regime})`
      } catch {
        strategyLossPct = undefined
        regimeSource = '알 수 없는 국면'
      }
    }
  }
  const limit = resolveDailyLossLimit(envPct, strategyLossPct)
  return { pct: limit.pct, source: limit.source, strategyLossPct, regimeSource, regimeStale, warnings: limit.warnings }
}

/**
 * 일일 손실 한도 1회 강화 판정 (BG-2 규칙 31 ③ · 순수 함수 — `compute` 만 주입).
 * - 기동 시 국면이 신선했던 날 · 이미 재검사한 뒤 · 국면이 아직 오늘 것이 아니면 `skip`(무접촉).
 * - 그 밖에는 **래치를 판정 전에 세운다** — `compute` 가 던져도 재시도하지 않는다(`error` · 기존 값 유지).
 * - 새 값이 더 엄격(음수라 0 에 더 가까운 쪽 · `strictestOf` 와 같은 방향)할 때만 `tighten`. 같거나 느슨하면 `keep`.
 * ⛔ 완화 방향 금지 · ⛔ 두 번째 변경 금지.
 * @returns {{ rechecked: boolean, action: 'skip'|'tighten'|'keep'|'error', pct: number, detail?: string }}
 */
export function recheckDailyLossLimit({ bootRegimeStale: stale, rechecked, regime, today, current, compute }) {
  if (!stale || rechecked || regime?.asOfDate !== today) return { rechecked, action: 'skip', pct: current }
  let next
  try {
    next = compute()
  } catch (e) {
    return { rechecked: true, action: 'error', pct: current, detail: `계산 실패 — ${current}% 유지: ${e?.message ?? e}` }
  }
  const src = `${next.source}${next.regimeSource ? ` [${next.regimeSource}]` : ''}`
  if (Number.isFinite(next?.pct) && next.pct > current) {
    return { rechecked: true, action: 'tighten', pct: next.pct, detail: `${current}% → ${next.pct}% (강화 · ${src})` }
  }
  return { rechecked: true, action: 'keep', pct: current, detail: `${current}% 유지 (재계산 ${next?.pct}% · ${src} · 같거나 느슨함)` }
}

// ---------- 메인 ----------

/**
 * L0 C1 — 기동 모드·주소 정합. 순수 함수 · 어긋난 사유(문자열) 또는 null.
 *
 * 엔진은 모드(`TRADING_MODE` → TR·`isPaper`)와 서버(`KIS_BASE_URL`)를 **따로** 읽는다. 둘이 어긋나면
 * "모의인 줄 알고 실서버에 주문" 또는 "실전 TR 을 모의 서버로" 가 된다 — GUI 는 정합 쌍을 심지만(C3)
 * CLI·손편집 `.env` 는 이 검사가 마지막 방어다. 메시지에는 모드와 주소(시크릿 아님)만 싣는다.
 * `isVts` 는 `kisConfig()` 와 같은 규칙(주소에 `openapivts`)이다 — 판정 사본을 두지 않는다.
 */
export function bootModeError(mode, { baseUrl, isVts }) {
  if (mode !== 'paper' && mode !== 'live') {
    return `TRADING_MODE 값을 판독할 수 없다 (${JSON.stringify(mode)}) — paper 또는 live 만 허용한다. 기동하지 않는다.`
  }
  if ((mode === 'live') === isVts) {
    return `TRADING_MODE=${mode} 인데 KIS_BASE_URL=${baseUrl} 이다 — 모드와 주소가 어긋난 상태로는 기동하지 않는다.`
  }
  return null
}

/**
 * L0 C2 — 기동 계좌 보고 본문. 순수 함수 · 보낼 본문 또는 null(보내지 않음).
 *
 * live·실주문 기동에서만 보낸다 — paper·드라이런 출력은 바이트 불변(NQ5). 값은 전부 **이미 받은 것**이다:
 * 예수금·총평가 = 기동 대조의 `getBalance()` 요약 · 주문가능현금 = 기준 자산 확정이 남긴 `daily-risk` 의 현금.
 * ⛔ KIS 를 더 부르지 마라 · ⛔ 이 값으로 경보·동결을 만들지 마라(실전 `ord_psbl_cash` 의미 미실측 — L-6).
 * 모르는 값은 0 이 아니라 "확인 불가"(⛔ `|| 0`) — 템플릿이 그 문구를 소유한다.
 */
export function bootAccountReport({ mode, dryRun, summary, dailyRisk, today, cashFrozen, baseEquity, holdings }) {
  if (mode !== 'live' || dryRun) return null
  const sameDay = dailyRisk?.date === today
  return accountReportMessage({
    deposit: summary ? summary.cash : null,
    totalAssets: summary ? summary.totalAssets : null,
    orderableCash: !cashFrozen && sameDay ? dailyRisk.cashKRW : null,
    cashSource: !cashFrozen && sameDay ? dailyRisk.cashSource : null,
    cashFrozen,
    baseEquity: cashFrozen ? null : baseEquity,
    holdings,
  })
}

async function main() {
  // GV R7 — 로그 파일을 못 쓰면(디스크 부족) 출력 스트림의 'error' 가 데몬을 죽인다. 로그만 잃고 감시는 잇는다. ⛔ 첫 문장이어야 한다.
  for (const s of [process.stdout, process.stderr]) s.on('error', () => {})
  // L0 C1 — **KIS·미러·hostGuard·잔고 대조·pid 락 전부 앞**이다. 실패한 기동이 원격·로컬 어디에도 흔적을 남기지
  // 않는다. `--dry-run` 에도 건다(드라이런도 시세는 실서버에서 받는다). ⛔ acquireLock 뒤로 옮기지 마라.
  // 던지면 main().catch → exit 1(⛔ process.exit 를 더하지 마라 — 종료 경로는 하나다).
  const kisForMode = kisConfig()
  const modeErr = bootModeError(MODE, kisForMode)
  if (modeErr) throw new Error(modeErr)
  log(`자동매매 엔진 시작 (mode=${MODE}, dryRun=${DRY_RUN}, tick=${TICK_SEC}s)`)
  if (MODE === 'live') log('⚠️  TRADING_MODE=live — 실전 주문이 나갑니다!')
  // 알림은 데몬의 유일한 대사용자 채널이다. 미설정이면 하루치 알림이 조용히 사라지므로 기동 시 알린다.
  log(
    telegramConfigured()
      ? '텔레그램 알림: 사용 가능'
      : '⚠️  텔레그램 알림: 미설정 — 매매 알림이 발송되지 않습니다 (.env의 TELEGRAM_* 확인)',
  )
  acquireLock()
  // BG-1 규칙 2 — 첫 KIS 호출보다 앞. pid 락을 쓴 **뒤**라야 guest 가 데몬 생존을 본다.
  //   이후 첫 호출은 정착 2칸 뒤다(규칙 17). 임대가 없으면 현행 버킷과 같은 경로다.
  setLimiterRole('owner', { onLeaseChange })
  refuseIfRolloverRunning()
  acquireAccountLockOrExit()
  // 다른 PC 데몬 기동 차단 (후보 BB · engine/hostGuard.mjs). 계좌 잠금이 못 보는 PC 간 축만 덮는다.
  // ⛔ initMirror·KIS 판독 뒤로 옮기지 마라 — initMirror 의 markHeartbeat({ running: true }) + 드레인이
  //   다른 PC 의 살아 있는 행을 덮고, KIS 판독은 같은 앱키를 쓰는 그 데몬의 서버측 한도를 깎는다.
  //   이 자리면 거부 시 로컬 상태 파일·원격 행·KIS 어느 것도 건드리지 않은 채 끝난다.
  // ⛔ 판독 실패·가드 예외를 거부로 바꾸지 마라 — 막는 사유는 OTHER_HOST_LIVE·LOST_RACE 둘뿐이다.
  const hostIdResult = readOrCreateHostId(hostIdPath())
  // 후보 `CB` R10 — 늦게 켜진 원격 STOP 폴러의 기동 기준 유도점. 가드 SELECT **앞**이라 유도값이 이른 쪽으로 기운다.
  const bootPerfMs = performance.now()
  const hostGuard = await guardRemoteDaemon({ hostIdResult, mode: MODE, dryRun: DRY_RUN })
  log(`원격 데몬 확인 — ${hostGuard.code}`)
  // 진단 원문(detail · 사유 코드 + 마스킹된 예외)은 로그로만 — 텔레그램 본문에서 뺐다(후보 BK §4.3).
  if (hostGuard.detail) log(`원격 데몬 확인 상세 — ${hostGuard.detail}`)
  if (hostGuard.warn) {
    await notifySafe(hostGuard.warn)
    log(hostGuard.warn.split('\n')[0])
  }
  if (hostGuard.action === 'REFUSE') {
    // 선례 2건(재배치·계좌 잠금)과 같은 종료 경로 — main().catch → exit(1) · exit 훅이 락을 푼다.
    // ⛔ stopMirror 금지(미러가 뜨지도 않았다 · 원격에 쓰면 안 된다).
    await notifySafe(hostGuard.refuse)
    throw new Error(hostGuard.refuse.split('\n')[0])
  }
  const hostId = hostIdResult.id ?? null
  daemonStartedAt = new Date().toISOString()
  writeHeartbeat()

  // 로컬 SSOT 시딩 (§④ S2). 사용자가 seed-strategies.mjs 를 수동으로 안 돌려도 매매가
  // 끊기지 않게 부팅 시 1회 확인한다. 파일이 있으면 **누락 키만 채운다** — 기존 값은
  // 그대로 두고, 채울 것이 없으면 쓰지도 않는다(스펙 ④ 리뷰 반환 · 채운 내용은 log 로 남는다).
  // 데이터 루트 쓰기 실패는 여기서 던지고 main().catch 가 exit(1) — 상태 파일을 못 만드는
  // 환경은 정상 매매가 불가능하다.
  const seedResult = ensureLocalSeed(log)
  if (seedResult.wrote > 0) log(`전략·설정 SSOT 시딩 완료 — 신규 ${seedResult.wrote}건 · 보존 ${seedResult.kept}건`)

  // 전략·설정 로드 (§④ S2). null 이면 fallback(paramsFor) 을 태우고 매매는 계속된다.
  strategies = loadStrategies()
  settings = loadSettings()
  if (!strategies) log('⚠️  strategies 로드 실패 — 국면별 활성 전략 결정 시 paramsFor() 로 fallback')
  if (!settings) log('⚠️  settings 로드 실패 — 국면별 활성 전략 결정 시 paramsFor() 로 fallback')
  if (strategies && settings) {
    // 부팅 시점 국면별 활성 매핑 요약. 사용자가 로그 첫 화면에서 "지금 어떤 전략으로 도나"를 본다.
    // CN-4 — DOWNTREND 는 하락장 매핑(허용 목록 ∩ settings.downtrend_strategy_keys) · `[]`(꺼짐)은 (없음)으로 보인다.
    const mapping = ['UPTREND', 'SIDEWAYS', 'CORRECTION', 'DOWNTREND']
      .map((r) => {
        const { key } = resolveActiveStrategy({ regime: r }, settings, strategies)
        return `${r}=${key ?? '(없음)'}`
      })
      .join(' · ')
    log(`활성 전략 매핑 — ${mapping}`)
  }

  // 당일 손익 지표 초기화 (§6.1-5). 기준 자산은 재시작해도 흔들리면 안 되고,
  // 실현손익은 재시작 시 유실되면 한도가 리셋된다 — 둘 다 기동 시 1회 복원한다.
  // 국면별 손실 한도를 반영한다(§6.1-5). 환경변수는 운영자의 하드 상한, 국면값은 그 안에서
  // 조이는 용도라 **더 엄격한 쪽**을 쓴다 — 어느 방향으로도 한도가 느슨해지지 않는다.
  // 기동 시 1회 확정: 분모(baseEquityKRW)가 당일 고정이듯 한도도 장중에 흔들리면 안 된다.
  // 어제 국면을 오늘 청산 트리거로 쓰지 않는다. 장전 워크플로우 A가 돌지 않은 날
  // (운영자 부재·LLM 예산 소진) regime.json에는 전일 값이 그대로 남는데, 어제 DOWNTREND의
  // -2%가 오늘 한도가 되면 1억 계좌가 200만 원 손실에서 전량 청산된다.
  // establishBaseEquity가 daily-risk에 거는 날짜 게이트와 같은 방침이다 — 그쪽은 stale해도
  // 분모만 틀리지만, 여기는 stale이 곧 주문이라 더 엄격해야 한다.
  const regimeRaw = readJSON(REGIME_FILE)
  const regimeStale = regimeRaw?.asOfDate !== kstDate()
  bootRegimeStale = regimeStale // 규칙 31 ② — tick 의 1회 강화 재검사가 이 값을 본다
  if (regimeStale && regimeRaw?.params?.maxDailyLossPct != null) {
    log(
      `⚠️  국면 파일이 오늘 것이 아니다 (asOfDate=${regimeRaw?.asOfDate ?? '없음'}, 오늘=${kstDate()})` +
        ` — 국면 손실 한도를 무시하고 환경변수를 쓴다. 장전 브리핑(워크플로우 A)을 확인하라.`,
    )
  }
  const limit = computeDailyLossLimit({ regimeRaw, today: kstDate(), settings, strategies })
  const { strategyLossPct, regimeSource } = limit
  maxDailyLossPct = limit.pct // **대입은 기동 1곳 + 규칙 31 의 1회 강화 1곳뿐** — 그 밖에는 장중에 바꾸지 않는다
  for (const w of limit.warnings) log(`⚠️  ${w}`)
  // 후보 EF R4-2 · Q5 ⓐ — 계좌 단계 한도는 env 하나(무효면 기본값 · 경고는 위 limit.warnings 가 이미 같은 env 를 판정했다).
  accountDailyLossPct = resolveDailyLossLimit(ENV_MAX_DAILY_LOSS_PCT, undefined).pct
  log(
    `일일 손실 한도 ${maxDailyLossPct}% ` +
      `(env ${ENV_MAX_DAILY_LOSS_PCT}% / 국면원천 ${strategyLossPct ?? (regimeStale ? 'stale' : '없음')}` +
      `${regimeSource ? ` [${regimeSource}]` : ''} → ${limit.source} 채택 · 단기 매매 몫 단계) · 계좌 단계 ${accountDailyLossPct}% (env · 전량 청산)`,
  )

  const startupPositions = readJSON(POSITIONS_FILE) ?? { positions: [] }
  // BN R3 — **순서가 규칙이다.** 판독 1회 → 기준 자산 → 실현손익 → 동결·알림 → 마커 → 개행 종단.
  // 개행 종단이 판정·마커보다 앞이면 판정이 자기 쓰기의 mtime(오늘)을 읽어 어제 손상을 suspect 로 뒤집는다.
  // 개행 종단은 첫 append 가능 지점(reconcileWithBroker)보다 앞이어야 잘린 꼬리가 다음 레코드를 먹지 않는다.
  const bootToday = kstDate()
  const ledger = readTradesLedger(bootToday)
  baseEquityKRW = await establishBaseEquity(startupPositions, loadTodayPlan(), ledger)
  realizedPnlToday = restoreRealizedToday(ledger.rows, bootToday)
  // 후보 DT R8-1 — 판독 행에서 재생한다(판독 실패면 rows 는 []). 미지(판독 실패·의심 줄)면 아래 M4 분기가 `null` 로 덮는다
  //   (§Q-보완-A · 술어는 M4 의 그 조건 1벌 — 사본을 두지 않는다 · 루프 시작 전이라 그 사이 판정 0).
  unpricedSellTickers = unpricedSellTickersFrom(ledger.rows, bootToday, DRY_RUN)
  // 후보 DE — 판독 실패면 `null` 로 둔다(그날은 아래 M4 동결이 신규 진입 전체를 이미 막는다).
  if (!ledger.error) {
    try {
      lossExitTickers = lossExitTickersFrom(ledger.rows, [bootToday, kstParts(previousTradingDay()).isoDate], DRY_RUN)
      if (lossExitTickers.size > 0) log(`손실 청산 재진입 차단 대상(오늘·직전 거래일): ${[...lossExitTickers].join(', ')}`)
    } catch (e) {
      log(`⚠️  손실 청산 이력 판정 실패 — 해당 규칙 전략은 오늘 진입하지 않는다: ${e.message}`)
    }
  }
  if (ledger.error || ledger.suspectLines.length > 0) {
    // E-6 래치 재사용 — 종일 동결 · 자동 해제 없음 · 재기동 시 재판정. 매도 경로는 이 래치를 보지 않는다.
    entryFrozen = true
    // 후보 DT §Q-보완-A — 불명 매도 집합도 미지(`null` → 이월분 전 티커 max(K,0)). 빈 집합·재생 결과로 두면 깨진 줄이 손실 이월
    //   종목의 매도 확정이었을 때 그 손실은 실현에서 빠지고 K(<0)만 빠져 현행보다 느슨해진다(Q6 이 막으려던 경로).
    unpricedSellTickers = null
    const msg = tradesDamageMessage('M4', ledger)
    log(oneLine(msg))
    notifySafe(msg)
  } else if (ledger.pastLines.length > 0) {
    const msg = tradesDamageMessage('M5', ledger)
    log(oneLine(msg))
    notifySafe(msg)
  }
  if (ledger.past.length > 0) {
    try {
      writeJSON(TRADES_DAMAGE_FILE, { date: bootToday, past: ledger.past })
    } catch (e) {
      // 실패해도 결과는 같은 날 재기동이 동결 쪽으로 기우는 것뿐 — 기동을 막지 않는다.
      log(`⚠️  거래 기록 손상 마커 기록 실패(같은 날 재기동은 재판정): ${e.code ?? e.message}`)
    }
  }
  try {
    if (terminateJSONLTail(TRADES_FILE)) log('trades.jsonl 끝에 개행 1바이트를 덧붙였다(잘린 꼬리 뒤 다음 기록 보호 · 원문 무변경)')
  } catch (e) {
    log(`⚠️  trades.jsonl 개행 종단 실패: ${e.code ?? e.message}`)
  }

  // 손절 감시 점검은 **기동 시**가 핵심이다. 오염은 장후 rollover에서 생기는데
  // 감시 루프는 REGULAR/POST_AUCTION에만 돌아, 거기에만 두면 다음 날 장이 열려야 알게 된다.
  // 아침 자동 START(`AUTO_START_TIMES` · 개장 전) 기동에서 알리면 장 시작 전에 손절선을 고칠 시간이 있다.
  // qty<=0은 감시 루프와 같은 기준으로 건너뛴다 — 잔여 0주에 오경보를 내지 않는다.
  for (const p of startupPositions.positions ?? []) {
    if (p.qty > 0) warnIfStopLossUnarmed(p)
  }
  // EU ① R2-1 — 잔여 월간 보유 안내(하루 1회 · 매매 동작 불변 · 던지지 않는다).
  noticeResidualCore(startupPositions.positions)
  // 파일에 **있는** 포지션의 감시 유효성은 위에서 봤다. 파일에 **없는** 실보유는 위 루프가
  // 볼 수 없으므로 증권사에 직접 묻는다. 파일 재읽기 없이 같은 스냅샷을 쓴다.
  await reconcileWithBroker(startupPositions.positions ?? [])
  // L0 C2 — 기동당 최대 1건(대조 알림과 별개). 기준 자산 확정(establishBaseEquity) 뒤 · 미러 앞.
  //   --once 가 곧바로 끝나도 끊기지 않게 await 한다(대조 알림과 같은 이유) · 송신 실패는 notifySafe 가 삼킨다.
  const accountReport = bootAccountReport({
    mode: MODE,
    dryRun: DRY_RUN,
    summary: bootBalanceSummary,
    dailyRisk: MODE === 'live' && !DRY_RUN ? readJSON(DAILY_RISK_FILE) : null,
    today: kstDate(),
    cashFrozen: !!lateBase || baseEquityGaveUp,
    baseEquity: baseEquityKRW,
    holdings: (startupPositions.positions ?? []).filter((p) => p.qty > 0).length,
  })
  if (accountReport) await notifySafe(accountReport)

  // ── Supabase 미러 (SystemDesign §12 단계 1). **매매의 전제가 아니다.**
  // 어느 경우에도 던지지 않는다. 미설정·부트스트랩 미적용·인증 오류는 그 세션 비활성이고, 네트워크·
  // 타임아웃·5xx 같은 일시 장애는 미러가 스스로 주기 재시도한다(후보 `CB` — 늦게 붙으면 아래 루프의
  // 늦은 활성 블록이 버려진 push 를 재발행하고 원격 STOP 폴러를 켠다).
  // 여기가 감시 준비(잔고 대조·손절선 점검)보다 **뒤**인 이유: 클라우드 왕복이 개장 전 시간을
  // 먹더라도 손절 감시 준비가 먼저 끝나 있어야 한다.
  const mirrorResult = await initMirror({ dryRun: DRY_RUN, mode: MODE, log })
  if (mirrorResult?.retrying) {
    log('⚠️  Supabase 미러 연결 실패 — 주기 재시도 중 (웹·원격 STOP·감시자 공백 · 매매 무영향)')
    notifySafe(MIRROR_RETRY_MSG)
  }
  // 0008 v8 — 첫 하트비트에도 거래일 판정을 실어 보낸다. tick 이 markHeartbeat 로 채우지만
  // 첫 드레인(flushMs=2초)이 첫 tick 보다 먼저 도착할 수 있고, `phase===HOLIDAY|PRE_MARKET`
  // 에서는 tick 이 line 364 markHeartbeat 에 도달조차 못 한다 — 부팅 스탬프가 없으면 v8
  // 마이그레이션 직후 하루 종일 is_trading_day=null 로 남아 감시자가 판정 불가 상태가 된다.
  // ★ `tickAt` 초기값도 여기서 심는다 (2026-08-25). 없으면 map 이 드레인 시각으로 폴백하는데,
  //   그러면 **첫 tick 이 hang 인 경우 하트비트가 영원히 싱싱해 보인다** — 부팅 스탬프를
  //   박아 두면 그 구간부터 시각이 멈춘다. 첫 tick 이 정상 완료하면 곧바로 덮인다.
  markHeartbeat({ isTradingDay: isTradingDay(), tickAt: new Date().toISOString(), hostId })
  // 부팅 시 1회 전략·설정 push (§④ S2). GUI 편집 UI 가 붙는 S3 부터 편집마다 갱신된다.
  // upsert 라 재기동 시 재실행 안전. 로드 실패면 null 이라 markStrategies/markSettings 가
  // 조용히 스킵한다(guard).
  if (strategies) markStrategies(strategies)
  // 전략 맵을 함께 넘긴다 — 삭제된 전략을 가리키는 단수 키면 settings push 만 건너뛴다(⑤ §9.3.2).
  if (settings) markSettings(settings, strategies)
  markPositions(startupPositions)
  markPlanAndRegime(regimeRaw, loadTodayPlan())
  markSectorMapIfChanged()
  markDailyRiskIfChanged(startupPositions)
  // 장중 재기동이면 커서 뒤에 오늘치 체결이 남아 있다. 여기서 한 번 밀지 않으면 다음 매매
  // 이벤트가 날 때까지 웹에 안 뜬다 — 조용한 오후에는 그게 장 마감까지다.
  markTrades()

  // ── 명령 큐 폴러 (WORK-2026-08-16 §④ S2). 미러가 활성일 때만 켠다 — Supabase 미설정이면
  // 원격 STOP INSERT 자체가 있을 수 없어 폴러도 없는 게 정합이다. 폴러가 세우는 shutdown
  // flag 는 tick 이 아니라 while 루프가 tick 완료 후 감지해 정상 종료 경로를 탄다(§③-4).
  // 폴러 시작은 이 함수 하나 — 부팅(미러 활성)과 늦은 활성(`CB` R9) 두 경로가 공유한다. 래치로 세션당 1회.
  // 기동 기준 시각(서버 시계 · 후보 AZ) — 이보다 먼저 요청된 명령은 이전 데몬을 향한 것이라 실행하지 않는다.
  // 가드가 못 읽었으면 미러 활성 시각에서 유도한다(`CB` R10 · 오차는 이른 쪽).
  let remoteStopStarted = false
  const startRemoteStop = () => {
    if (remoteStopStarted) return
    remoteStopStarted = true
    const { activatedServerMs, activatedPerfMs } = mirrorStatus()
    startCommandPoller({
      log,
      notify: notifySafe,
      bootServerMs: deriveBootServerMs({ guardServerMs: hostGuard.serverDateMs, activatedServerMs, activatedPerfMs, bootPerfMs }),
      onStop: () => {
        // 두 번째 호출은 no-op(멱등). 같은 폴에 STOP 2건이 들어와도 알림·로그가 한 번만 나간다.
        if (shutdownRequested) return
        shutdownRequested = true
        log('🛑 원격 STOP 수신 · 현재 tick 마감 후 종료')
        notifySafe('ℹ️ 원격 STOP 수신 — 감시 주기 마감 후 종료')

        // Fail-safe: flag 세워지고 SHUTDOWN_DEADLINE_SEC 안에 정상 종료가 안 되면 강제 종료.
        // 병리적 상황(외부 API 무응답 · limiter 데드락으로 tick 자체가 await 미해결) 대비다.
        // while 루프 안에 두면 tick 이 hang 인 경우 이 검사에 도달조차 못 한다 — 이벤트 루프에
        // 별도 타이머로 걸어야 반드시 발동한다. process.exit(1) 이 pid 파일 정리는 안 하지만
        // acquireLock 의 process.on('exit') 이 대신 처리한다.
        setTimeout(() => {
          log(`🚨 원격 STOP 후 ${SHUTDOWN_DEADLINE_SEC}초 초과 — 강제 종료`)
          // 텔레그램 전송을 기다리지 않는다 — hang 자체가 원인일 수 있다. best-effort.
          notifySafe(
            `🚨 데몬 강제 종료 — 원격 STOP 후 ${SHUTDOWN_DEADLINE_SEC}초 초과\n` +
              '감시 주기가 끝나지 않아 강제 종료했습니다. 지금 손절 감시가 없습니다.\n' +
              '→ 필요하면 GUI 에서 START 하세요',
          )
          stopCommandPoller()
          process.exit(1)
        }, SHUTDOWN_DEADLINE_SEC * 1000).unref?.()
        // unref: 정상 종료 경로에서 while 이 먼저 break 하면 process.exit(0) 이 이벤트 루프를
        // 즉시 닫아야 한다. 이 타이머가 참조를 유지하면 데몬이 60초 매달린다.
      },
    })
  }
  if (mirrorResult?.enabled) startRemoteStop()

  if (baseEquityKRW > 0) {
    log(
      `당일 기준 자산 ${baseEquityKRW.toLocaleString('ko-KR')}원` +
        ` / 실현손익 누계 ${Math.round(realizedPnlToday).toLocaleString('ko-KR')}원` +
        ` (한도 ${maxDailyLossPct}%)`,
    )
    logOpeningCarry()
  } else if (lateBase?.night) {
    // 후보 HB — 실패가 아니라 순서다. 까닭은 establishBaseEquity 가 이미 로그로 남겼고 첫 바퀴 정리 뒤에 확정된다(알림 0).
  } else if (lateBase) {
    // 조회 **실패**다 — 진짜 0 분기의 사유 문구는 여기서 거짓이라 쓰지 않는다(BM R4 M1).
    // 원 오류는 기동 조회 실패 로그(establishBaseEquity)가 이미 남겼다 — 본문에는 싣지 않는다(후보 BK).
    const msg = baseEquityMessage('M1')
    log(oneLine(msg))
    notifySafe(msg)
  } else if (!baseEquityGaveUp) {
    log('⚠️  기준 자산 0 — 일일 손실 한도 판정 비활성 · 신규 진입 동결 (계획·보유 없음)')
    notifySafe('🚫 기준 자산 0 — 신규 진입 동결\n계획·보유가 없어 일일 손실 한도 판정이 비활성이고 신규 진입이 동결됩니다.')
  }

  while (true) {
    const tickStart = Date.now()
    writeHeartbeat()
    try {
      await tick()
      // ★ **tick 이 정상 완료했을 때만 심는다** — 이 값이 클라우드의 `last_seen_at` 이 된다
      //   (2026-08-25). 예전에는 미러 드레인이 자기 시각을 찍어서, tick 이 hang 이어도
      //   웹과 감시자(v7)가 "살아 있음" 으로 봤다.
      //
      //   **예외로 끝난 바퀴는 심지 않는다(fail-closed).** 하트비트는 "손절 감시가 돌고
      //   있다" 를 말하는 값이고, tick 이 던졌으면 그 바퀴는 감시를 못 했다 — 반복되면
      //   경보가 나는 쪽이 맞다.
      markHeartbeat({ tickAt: new Date().toISOString() })
    } catch (e) {
      log(`tick 예외: ${e instanceof Error ? e.stack : String(e)}`)
    }
    // GJ 규칙 8 — 토큰 무효 사건 알림. try 밖이다: 무효 응답은 대개 예외로 끝난 바퀴에서 난다. 던지지 않는다.
    noticeTokenInvalid(takeTokenInvalidations())
    // BM R2 — tick 완료 뒤 1회. 기동 조회가 실패한 날만 일한다(그 외 즉시 반환). 던지지 않는다.
    await lateBaseEquityPass()

    // 후보 `CB` R9-4 — 미러가 부팅 뒤 재시도로 늦게 켜졌다. 공백 중 버려진 push 를 tick 경계에서 1회
    // 재발행하고 원격 STOP 폴러를 켠다(tick 도중이면 반쯤 갱신된 상태를 올린다). 하트비트·trades 플래그는
    // 재시도 중에도 슬롯이 받았다. ⛔ 여기서 다른 PC 가드를 다시 부르지 마라(BB — 막는 것은 기동뿐).
    if (!shutdownRequested && consumeLateMirrorActivation()) {
      try {
        if (strategies) markStrategies(strategies)
        if (settings) markSettings(settings, strategies)
        // 판독 실패·부재는 미지다 — 빈 목록으로 접으면 실거래 파티션에서 집합 안 티커를 지우는 DELETE 가 된다.
        let latePos = null
        try {
          const p = currentPositions()
          if (p && Array.isArray(p.positions)) latePos = p
        } catch (e) {
          log(`⚠️  미러 지연 활성 — positions 판독 실패(재발행 건너뜀): ${e.message}`)
        }
        if (latePos) markPositions(latePos)
        // 메모 키 리셋 — markPlanAndRegime·markDailyRiskIfChanged 는 mark 전에 키를 전진시켜서,
        // 미러가 꺼져 있던 동안 버려진 국면·계획·손익이 리셋 없이는 영영 안 나간다.
        lastRegimeKey = null
        lastPlanKey = null
        lastDailyRiskKey = null
        // DI-2 E4 — 키와 mtime 둘 다. mtime 만 남으면 같은 파일이라 읽지도 않고 지나간다.
        lastSectorMapKey = null
        lastSectorMapMtimeMs = null
        try {
          markPlanAndRegime(readJSON(REGIME_FILE), loadTodayPlan())
        } catch (e) {
          log(`⚠️  미러 지연 활성 — 국면·계획 재발행 실패: ${e.message}`)
        }
        markSectorMapIfChanged()
        if (latePos) markDailyRiskIfChanged(latePos)
        markTrades()
      } catch (e) {
        log(`⚠️  미러 지연 활성 — 재발행 일부 실패(매매 무관): ${e.message}`)
      } finally {
        // 재발행 실패와 무관하게 원격 STOP 은 산다.
        startRemoteStop()
        const min = Math.round((performance.now() - bootPerfMs) / 60000)
        log(`Supabase 미러 지연 활성 — 부팅 후 ${min}분 · 원격 STOP 폴러 시작`)
        notifySafe(mirrorRecoveredMsg(min))
      }
    }

    if (ONCE) {
      log('--once — 1틱 후 종료')
      break
    }

    // 원격 STOP flag 감지 — tick 이 정상 마감된 뒤 여기서 break 한다(§③-4). SIGTERM 자기전송이
    // 아닌 이유가 이것 — in-flight 매도·pending 해제가 반쪽에서 잘리지 않게 한다.
    // Fail-safe 상한은 여기가 아니라 폴러 onStop 안에서 setTimeout 으로 걸어 둔다 — tick 이
    // 무한 hang(await 미해결)이면 이 while 도 못 돌기 때문이다.
    if (shutdownRequested) {
      log('원격 STOP flag 감지 — 정상 종료 경로')
      break
    }

    // 15:40 이후 종료 (평일에만; 휴장일에는 즉시 재확인 후 계속 대기)
    if (isTradingDay()) {
      const { hh, mm } = kstParts()
      if (hh * 100 + mm >= DAEMON_END_HHMM) {
        log('15:40 도달 — 데몬 종료')
        break
      }
    }

    // 틱 자체가 이미 수 초~수십 초 걸린다(limiter 대기). 고정 5초를 더 자면 손절 감지가
    // 그만큼 늦어지므로 소요 시간을 뺀 만큼만 쉰다.
    await sleep(Math.max(0, TICK_SEC * 1000 - (Date.now() - tickStart)))
  }
  // GV R3-5 — 못 쓴 보유 문서를 마지막으로 1회 더 쓴다. 여기서도 지면 메모리와 함께 사라지므로 종목·수량을 로그에 남긴다.
  if (unsavedPositions) savePositions(unsavedPositions)
  if (unsavedPositions) log(`🚨 보유 기록을 파일에 쓰지 못한 채 종료 — 재기동 전에 HTS 와 대조 필요: ${unsavedPositions.positions.map((p) => `${p.ticker} ${p.qty}주`).join(', ') || '보유 0종목'}`)
  // 정상 종료 경로에서만 `running=false`를 남긴다. SIGINT·크래시·정전은 남길 수 없으므로
  // 웹의 생사 판정은 `last_seen_at` 신선도가 담당한다(§9.1).
  // 후보 DI-2 E3 ④ — 종료 직전 확인 1회(원격 STOP·15:40 두 break 가 모두 지난다). 마지막 tick 뒤에 쓰인 지도가
  // stopMirror 의 마지막 드레인으로 나간다. 동기·무네트워크 · 던지지 않는다 — ⛔ 새 대기·재시도·별도 드레인 금지 ·
  // ⛔ stopMirror 뒤로 옮기지 마라(드레인이 이미 끝나 있다).
  markSectorMapIfChanged()
  await stopMirror({ mode: MODE, running: false })
  process.exit(0)
}

// import만으로 주문 루프가 기동하면 live 모드에서 실주문 사고로 직결된다(실제 사고 이력 있음).
// 로드 검증은 이 가드 덕에 안전하고, 동작 확인은 --dry-run/--once로 한다.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    log(`fatal: ${e instanceof Error ? e.stack : String(e)}`)
    process.exit(1)
  })
}
