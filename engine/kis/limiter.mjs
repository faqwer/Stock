/**
 * KIS 전역 rate limiter (docs/ARCHITECTURE.md §5.3)
 *
 * 토큰버킷. 모든 KIS 호출(auth 제외)은 반드시 이 acquire()를 통과해야 한다.
 * KIS_RATE_LIMIT_PER_SEC(기본 0.8) 기준. 모의계좌 실측 한도가 초당 1건이다(아래 참조).
 *
 * 동시 호출이 겹쳐 예산을 초과하지 않도록 요청을 큐잉해 순차 처리한다.
 * (naive setTimeout 대기만 하면 여러 waiter가 같은 시점에 동시에 깨어나 초과 발생)
 *
 * **프로세스 간 공유 — KIS 한도 임대 (후보 BG-1 · docs/WORK-2026-10-07-bg-briefing-watch-gap.md §3)**
 * 역할은 셋이다: `exclusive`(기본 · 토큰버킷 그대로) · `owner`(데몬 · `setLimiterRole('owner')`) ·
 * `guest`(장전 브리핑 자식 · env `KIS_LIMITER_ROLE=guest`). 두 역할이 **동시에 살아 있을 때만**
 * (owner: 유효 임대 · guest: 데몬 생존) 시간 칸(`SLOT_MS`)을 나눠 쓴다 — `k % 3 === 0` 칸은 guest,
 * 나머지는 owner. 독립된 두 토큰버킷은 합계가 같아도 **두 프로세스 호출 간 간격**을 아무도 보장하지
 * 않는다(스펙 P3) — 그래서 몫이 아니라 칸이다. 혼자일 때는 둘 다 현행 버킷 경로 그대로다.
 */

import { readFileSync, statSync, unlinkSync } from 'node:fs'

import { isPidAlive, runningDaemonPid } from '../daemonPid.mjs'
import { statePath } from '../paths.mjs'
import { writeJSON } from '../state.mjs'

// 기본 0.8건/초(=1,250ms 간격). 2026-07-29 모의계좌 실측(시세 inquire-price + 주문가능현금
// inquire-psbl-order 연속 호출):
//   2건/초(500ms) → 6/12 실패, 1.5건/초(667ms) → 4/12 실패, 1건/초(1,000ms) → 24건은 통과했으나
//   데몬 실행 중 간헐 실패(경계값). 0.8건/초 → 실패 0.
// 실패는 전부 EGW00201("초당 거래건수를 초과하였습니다", HTTP 500, output 없음).
// 모의계좌 실효 한도가 초당 1건이라 정확히 1,000ms 간격은 서버 수신 시각 지터로 같은 1초에
// 두 건이 걸리는 일이 생긴다. 20% 여유를 둔다.
// 종전 기본값 2는 시세 조회의 절반을 조용히 실패시켜 손절 감시에 구멍을 냈다(§5.3이 경고한 상황).
// 실전 계좌(초당 약 20건)로 옮길 때만 .env로 올린다.
// 숫자가 아닌 값(예: `abc`)은 기본 0.8 로 둔다 — NaN 이 칸 계산에 들어가면 공유 모드 대기가 await 없는
// 동기 무한루프가 되어 하트비트·손절 감시가 통째로 멈춘다. ⛔ 기동 거부로 바꾸지 마라(설정 오타 하나가
// 그날 감시를 0 으로 만드는 쪽이 더 나쁘다 · BB 와 같은 결).
const perSecRaw = Number(process.env.KIS_RATE_LIMIT_PER_SEC ?? 0.8)
if (!Number.isFinite(perSecRaw)) {
  process.stderr.write(`[limiter] ⚠️ KIS_RATE_LIMIT_PER_SEC 값이 숫자가 아니다 (받은 값: ${process.env.KIS_RATE_LIMIT_PER_SEC}) — 기본 0.8 로 둔다
`)
}
const perSec = Math.max(0.1, Number.isFinite(perSecRaw) ? perSecRaw : 0.8)

// 버킷 용량을 1로 고정한다(버스트 금지). 용량을 perSec으로 두면 기동 직후 perSec건이 동시에
// 나가고 같은 1초 안에 리필분까지 더해져 최대 2×perSec건이 몰린다. 용량 1이면 호출 간격이
// 최소 1/perSec초로 균등해진다.
const BURST = 1

/**
 * 실효 호출 간격(ms). **이 값의 소유자는 이 파일 하나다** — 호출 간격을 가정하는 쪽
 * (`scripts/premarket.mjs`의 단계 간 간격 등)은 상수를 따로 두지 말고 여기서 파생한다.
 * `KIS_RATE_LIMIT_PER_SEC`를 내렸는데 그쪽 상수가 그대로면 경계에서 EGW00201이 난다.
 */
export const CALL_GAP_MS = Math.ceil(1000 / perSec)

/** 시간 칸 길이 — 호출 간격 그 자체다(파생 · ⛔ 리터럴 금지). 칸 번호 `k = floor(Date.now() / SLOT_MS)`. */
export const SLOT_MS = CALL_GAP_MS
/**
 * guest 칸 주기(Q2 · 1/3). ⛔ env·설정으로 받지 마라 — 정적 분할은 기각안이다(규칙 10).
 * 데몬이 줄어든 몫으로 도는 조건은 **유효 임대가 있는 동안**뿐이다.
 */
export const GUEST_SLOT_EVERY = 3
/**
 * 늦은 기상 허용(규칙 8). 칸 시작 + 이 값을 넘겨 깨면 그 칸을 버린다 — 그래야 두 프로세스의
 * 임의 두 호출 간격이 `SLOT_MS − LATE_TOLERANCE_MS`(기본 1,125ms > 실측 경계 1,000ms) 이상이다.
 */
export const LATE_TOLERANCE_MS = Math.floor(SLOT_MS / 10)
/**
 * 정착 칸 수(규칙 13·17). 상대가 나를 알아보기 전의 칸을 쓰지 않는다 — 상대의 모드 판정은 최대
 * 1칸 낡을 수 있으므로(버킷 대기 ≤ 1칸) 2칸이면 덮인다.
 */
export const SETTLE_SLOTS = 2
export const LEASE_RENEW_MS = 5_000
/** 임대 유효 상한 — hang(갱신 정지)·pid 재사용이 데몬 몫을 깎는 최대 시간이다(규칙 20·21). */
export const LEASE_TTL_MS = 30_000
/**
 * 갱신 쓰기 실패를 견디는 안전 창(BG-2 규칙 42 · 파생 · ⛔ 리터럴 금지). guest 의 마지막 허용 호출은
 * `renewedAt + 이 값` 칸이고 owner 는 `renewedAt + TTL` 뒤 판정부터 전체 한도로 간다 — 그 사이 정착 칸이
 * owner 판정 지연(≤1칸)을 덮는다.
 */
export const LEASE_SAFE_MS = LEASE_TTL_MS - SETTLE_SLOTS * SLOT_MS
/** guest 를 켜는 env 이름 — 소유자는 여기 하나(`scripts/premarket.mjs` 가 자식에게 심는다). */
export const LIMITER_ROLE_ENV = 'KIS_LIMITER_ROLE'
const LEASE_FILE = 'kis-lease.json'

// .env에 종전 값(2)이 남아 있으면 코드 기본값이 무력화되므로 실효값을 기동 시 1줄 알린다.
process.stderr.write(`[limiter] KIS 호출 한도 ${perSec}건/초 (간격 ${Math.round(1000 / perSec)}ms)\n`)
if (perSec > 1 && (process.env.TRADING_MODE ?? 'paper').trim().toLowerCase() !== 'live') {
  process.stderr.write(
    `[limiter] ⚠️ 모의계좌 실측 한도는 초당 1건입니다. ${perSec}건/초는 시세 조회를 EGW00201로 실패시켜 손절 감시에 구멍을 냅니다 — .env의 KIS_RATE_LIMIT_PER_SEC를 0.8로 낮추세요.\n`,
  )
}

let tokens = BURST
let lastRefill = Date.now()
let queue = Promise.resolve()

function refill() {
  const now = Date.now()
  const elapsedSec = (now - lastRefill) / 1000
  tokens = Math.min(BURST, tokens + elapsedSec * perSec)
  lastRefill = now
}

// ---------- 역할 ----------

// 모르는 값을 exclusive 로 접지 않는다 — guest 오타가 데몬 가동 중 전체 속도로 도는 경로가 된다.
// import 시점에 던지지 않고 첫 acquire 에서 던진다: 데몬은 setLimiterRole('owner') 로 덮으므로
// 잘못된 env 하나가 데몬 기동(= 손절 감시)을 막지 않는다.
const envRole = (process.env.KIS_LIMITER_ROLE ?? '').trim()
let role = envRole === '' ? 'exclusive' : envRole === 'guest' ? 'guest' : null

let notBefore = 0 // 정착 대기 — 이 시각 전에는 호출하지 않는다(exclusive 는 0 그대로)
let lastCallAt = -Infinity // 자기 직전 호출(공유 경로는 칸 시작 시각 · 규칙 7 ⓐ)
let leaseListener = null
let leaseActive = false
let unreadableSince = null // owner 전용 — 임대 판독 실패가 시작된 시각(규칙 43 · ⛔ guest 쪽에 두지 마라)

/**
 * 현재 역할 — `'exclusive' | 'owner' | 'guest'`, 잘못된 env 면 `null`(= guest 아님). 편성 락의 데몬 면제
 * 판정(BG-2 규칙 28)이 이것을 읽는다 — ⛔ 호출부가 env 문자열을 따로 읽지 마라(사본).
 */
export const limiterRole = () => role

/**
 * 데몬이 `acquireLock()` 직후(첫 KIS 호출보다 앞) 부른다(규칙 2). owner 만 받는다 — guest 는 env 로만.
 * @param {{ onLeaseChange?: (active: boolean) => void }} opts 임대 시작·종료 전이 통지(로그용 · 던져도 무시)
 */
export function setLimiterRole(r, { onLeaseChange } = {}) {
  if (r !== 'owner') {
    throw new Error(`setLimiterRole 은 'owner' 만 받는다 (받은 값: ${r}) — guest 는 env ${LIMITER_ROLE_ENV} 로만 켠다`)
  }
  role = 'owner'
  leaseListener = typeof onLeaseChange === 'function' ? onLeaseChange : null
  notBefore = Math.max(notBefore, Date.now() + SETTLE_SLOTS * SLOT_MS)
}

/** 칸 k 가 그 역할의 칸인가. 두 역할의 칸은 서로소이고 합집합이 전체다(규칙 6). */
export const isOwnSlot = (k, r) => (k % GUEST_SLOT_EVERY === 0) === (r === 'guest')

// ---------- 임대 판정 ----------

/** 임대 본문 파싱 — 판독 실패(파싱 실패·필드 결손)는 `null`. */
function parseLease(text) {
  let lease = null
  try {
    lease = JSON.parse(text)
  } catch {
    return null
  }
  return lease && Number.isInteger(lease.pid) && lease.pid > 0 && Number.isFinite(lease.renewedAt) ? lease : null
}

/**
 * owner 의 판독 실패 연속 시작 시각(규칙 43 · 순수 함수). 판독 실패 분기면 처음 본 시각을 유지하고,
 * 그 밖(부재·정상 판독)이면 리셋한다.
 */
export const trackUnreadable = (prev, text, now) => (text != null && parseLease(text) == null ? (prev ?? now) : null)

/**
 * owner 의 **유효 임대** 판정(규칙 16 · 순수 함수). 각 줄이 막는 경로가 다르다 — ⛔ 어느 것도 지우지 마라(규칙 22).
 * @param {{ text: string|null, mtimeMs: number, now: number, selfPid: number, isAlive: (pid:number)=>boolean,
 *   unreadableSince?: number|null }} a  text null = 파일 없음 · unreadableSince = `trackUnreadable` 의 값
 */
export function judgeLease({ text, mtimeMs, now, selfPid, isAlive, unreadableSince = null }) {
  if (text == null) return false // 정상 종료(규칙 18) — guest exit 훅이 지웠다
  const lease = parseLease(text)
  if (!lease) {
    // 판독 실패는 양보 쪽 — 단 30초 상한 둘: mtime 기준(손상 파일 하나가 데몬 몫을 영구히 깎지 않게) ·
    // 연속 실패 기준(규칙 43 — 판독·stat 이 계속 실패하면 readLeaseFile 이 mtime 을 매번 "지금" 으로
    // 접어 mtime 상한만으로는 양보가 영구가 된다).
    return (
      Number.isFinite(mtimeMs) &&
      Math.abs(now - mtimeMs) <= LEASE_TTL_MS &&
      (unreadableSince == null || now - unreadableSince <= LEASE_TTL_MS)
    )
  }
  if (lease.pid === selfPid) return false
  if (!isAlive(lease.pid)) return false // 비정상 사망(규칙 19) — TTL 을 기다리지 않는다
  return Math.abs(now - lease.renewedAt) <= LEASE_TTL_MS // hang·pid 재사용(규칙 20·21)
}

/**
 * 판독은 던지지 않는다 — 없음은 `text: null`, 그 밖의 읽기 실패는 판독 실패(양보 쪽)로 접는다.
 * `stat` 은 시험용 주입점이다(ENOENT 아닌 stat 실패 재현).
 */
export function readLeaseFile(file = statePath(LEASE_FILE), { stat = statSync } = {}) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (e) {
    if (e?.code === 'ENOENT') return { text: null, mtimeMs: NaN }
    text = ''
  }
  let mtimeMs = NaN
  try {
    mtimeMs = stat(file).mtimeMs
  } catch (e) {
    // 사이에 지워졌으면(ENOENT) 묵은 것 = 무효. 그 밖의 stat 실패는 판독 실패 = 양보 쪽(스펙 §7) —
    // 판독 시각을 mtime 으로 둔다(파싱이 성공한 임대는 mtime 을 보지 않는다).
    mtimeMs = e?.code === 'ENOENT' ? NaN : Date.now()
  }
  return { text, mtimeMs }
}

// owner: 매 acquire 마다 파일을 읽는다(최대 0.8회/초). ⛔ 데몬 쪽은 어떤 실패도 던지지 않는다.
// 판독 실패 연속 상태(unreadableSince)의 갱신은 여기 한 곳뿐이다(규칙 43).
function ownerShared() {
  let active = false
  try {
    const now = Date.now()
    const f = readLeaseFile()
    unreadableSince = trackUnreadable(unreadableSince, f.text, now)
    active = judgeLease({ ...f, now, selfPid: process.pid, isAlive: isPidAlive, unreadableSince })
  } catch {
    active = false
  }
  if (active !== leaseActive) {
    leaseActive = active
    try {
      leaseListener?.(active)
    } catch {
      /* 관측이 감시를 죽이지 않는다 */
    }
  }
  return active
}

// ---------- guest 임대 쓰기 (단일 보유자) ----------

let leaseWrittenAt = 0 // 0 = 아직 안 씀 · 마지막으로 **성공한** 쓰기 시각
let leaseError = null // 다른 살아 있는 guest 의 임대를 만나면 이후 acquire 전부 던진다(sticky · 규칙 15)

/**
 * 임대 쓰기 결과 판정(BG-2 규칙 42 · 순수 함수). 갱신 쓰기 실패는 직전 임대가 owner 눈에 아직 살아 있는
 * 동안(`LEASE_SAFE_MS`)만 견딘다 — 그 안이면 칸 보장이 깨지지 않는다. 첫 기록 실패·창 초과 실패는 `fail`.
 * @returns {'ok'|'tolerate'|'fail'}
 */
export function renewVerdict({ now, leaseWrittenAt: at, writeOk }) {
  if (writeOk) return 'ok'
  if (at > 0 && now - at <= LEASE_SAFE_MS) return 'tolerate'
  return 'fail'
}

/**
 * 공유 칸이 임대 안전 창 안인가(BG-2 규칙 42 · 순수 함수). tolerate 판정은 `acquire()` 진입 시각이지만 실제
 * 호출은 `waitOwnSlot` 이 고른 **칸 시작**에 나간다(최대 수 칸 뒤). 마지막 성공 쓰기(`renewedAt`)에서 칸 시작까지가
 * `LEASE_SAFE_MS` 를 넘으면 owner 가 그 칸 무렵 임대를 만료로 보고 전체 버킷으로 돌 수 있다 — 호출하지 않는다.
 */
export const slotWithinLease = ({ start, leaseWrittenAt: at }) => at > 0 && start - at <= LEASE_SAFE_MS

// ⛔ 동기 sleep 재시도 루프를 만들지 마라(이벤트 루프를 막는다) — 재시도 주체는 다음 acquire 다.
// fail 은 sticky 가 아니다: 다음 acquire 가 다시 쓴다(일시적 EPERM 하나가 브리핑 전체를 죽이지 않게).
// 반환: 이번에 쓰기가 성공했는가(tolerate 면 false).
// `readErr` 가 있으면 쓰지 않고 그것을 쓰기 실패로 판정한다(재기록 전 임대 판독 실패 — 권고 3).
function renewLease(now, readErr = null) {
  let err = readErr
  if (!err) {
    try {
      writeJSON(statePath(LEASE_FILE), { pid: process.pid, renewedAt: now, every: GUEST_SLOT_EVERY })
    } catch (e) {
      err = e
    }
  }
  const v = renewVerdict({ now, leaseWrittenAt, writeOk: !err })
  if (v === 'fail') throw new Error(`KIS 임대 파일 쓰기 실패 — 브리핑을 멈춘다(데몬 무영향): ${err.message}`)
  if (v === 'tolerate') {
    process.stderr.write(`[limiter] ⚠️ KIS 임대 갱신 쓰기 실패 — 직전 임대가 유효한 동안 진행한다(${now - leaseWrittenAt}ms 경과): ${err.message}\n`)
    return false
  }
  leaseWrittenAt = now
  return true
}

function releaseLease() {
  try {
    const file = statePath(LEASE_FILE)
    if (JSON.parse(readFileSync(file, 'utf8'))?.pid === process.pid) unlinkSync(file)
  } catch {
    /* 이미 없거나 남의 임대다 */
  }
}

// 갱신은 **진행 기반**이다(BG-2 규칙 41) — 타이머로 살리지 않는다. KIS 호출이 멈추면(hang·긴 비KIS
// 구간) 임대는 TTL 뒤 자연 만료되고 owner 가 전체 한도로 돌아간다. ⛔ 타이머 갱신을 되살리지 마라
// (hang 상한이 30초에서 GUI 타임아웃 30분으로 늘어난다).
function guestLeaseStep(now) {
  if (leaseError) throw leaseError
  if (leaseWrittenAt > 0 && now - leaseWrittenAt < LEASE_RENEW_MS) return
  // 첫 기록(데몬 생존과 무관하게 항상 · 규칙 12), 또는 갱신이 TTL 근처까지 밀린 재기록 — owner 가 그사이
  // 임대를 무효로 보고 전체 속도로 돌았을 수 있다. 둘 다 같은 검사(다른 살아 있는 guest 의 신선한 임대는
  // 덮지 않는다)와 정착 칸을 거친다(규칙 41).
  const fresh = leaseWrittenAt === 0 || now - leaseWrittenAt > LEASE_TTL_MS - SLOT_MS
  let readErr = null
  if (fresh) {
    const f = readLeaseFile()
    if (judgeLease({ ...f, now, selfPid: process.pid, isAlive: isPidAlive })) {
      // 판독은 됐고 남의 살아 있는 신선한 임대다 — sticky 거부.
      if (f.text != null && parseLease(f.text)) {
        leaseError = new Error(`다른 프로세스가 KIS 임대를 쥐고 있다 (${statePath(LEASE_FILE)}) — 브리핑을 멈춘다`)
        throw leaseError
      }
      // 판독 실패(EBUSY·반쪽 파일 등 — 자기 임대일 수도 있다)는 남의 것으로 단정하지 않는다. 덮어쓰지도 않고
      // 이번 갱신을 쓰기 실패와 같이 판정한다(sticky 아님 · 다음 acquire 가 다시 읽는다 · 권고 3).
      readErr = new Error('임대 파일 판독 실패')
    }
  }
  const first = leaseWrittenAt === 0
  if (!renewLease(now, readErr)) return // tolerate — 직전 임대로 진행
  if (first) process.on('exit', releaseLease)
  if (fresh) notBefore = Math.max(notBefore, now + SETTLE_SLOTS * SLOT_MS)
}

// ---------- 대기 ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)))

/** 공유 모드 — 자기 칸의 시작까지 기다린다(규칙 7·8). 반환값 = 쓴 칸의 시작 시각. */
async function waitOwnSlot(r) {
  for (;;) {
    const earliest = Math.max(Date.now(), lastCallAt + SLOT_MS, notBefore)
    let k = Math.ceil(earliest / SLOT_MS)
    while (!isOwnSlot(k, r)) k += 1
    const start = k * SLOT_MS
    // 타이머는 이르게 깰 수 있다 — 칸 시작 전 호출은 상대 칸의 꼬리를 먹는다.
    while (Date.now() < start) await sleep(start - Date.now())
    // 늦게 깼거나 대기 중 정착 시각이 밀렸으면 그 칸을 버린다.
    if (Date.now() - start <= LATE_TOLERANCE_MS && start >= notBefore) return start
  }
}

export function acquire() {
  const next = queue.then(async () => {
    if (!role) throw new Error(`${LIMITER_ROLE_ENV} 값이 올바르지 않다 (받은 값: ${envRole} · 허용: guest 또는 비움)`)
    if (role === 'guest') guestLeaseStep(Date.now())
    // 정착 대기는 모드 판정보다 **먼저** — 판정이 대기만큼 낡지 않게 한다.
    while (Date.now() < notBefore) await sleep(notBefore - Date.now())
    const shared = role === 'owner' ? ownerShared() : role === 'guest' ? runningDaemonPid() > 0 : false
    if (shared) {
      const start = await waitOwnSlot(role)
      // 규칙 42 — 안전 창 판정은 **칸 시작** 기준이다(진입 시각 기준이면 대기한 칸들만큼 owner 의 만료 판정을
      // 넘어 전체 버킷의 owner 호출과 붙을 수 있다). 밖이면 호출 0 · throw(sticky 아님 — 다음 acquire 가 갱신).
      if (role === 'guest' && !slotWithinLease({ start, leaseWrittenAt })) {
        throw new Error(`KIS 임대 파일 쓰기 실패 — 칸 시작이 임대 안전 창 밖이라 호출하지 않는다(마지막 갱신 후 ${start - leaseWrittenAt}ms · 데몬 무영향)`)
      }
      lastCallAt = start
      // 버킷도 소비한 것으로 맞춘다 — 공유가 끝난 직후 버킷이 가득 찬 채로 바로 쏘면 자기 직전 호출과 붙는다.
      tokens = 0
      lastRefill = Date.now()
      return
    }
    // 비공유 = 현행 버킷 경로 그대로(규칙 9). ⛔ 칸 정렬을 여기 적용하지 마라(처리량을 깎는다).
    refill()
    if (tokens < 1) {
      const waitMs = ((1 - tokens) / perSec) * 1000
      await new Promise((r) => setTimeout(r, waitMs))
      refill()
    }
    tokens -= 1
    lastCallAt = Date.now()
  })
  queue = next.catch(() => {})
  return next
}
