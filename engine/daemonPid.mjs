/**
 * pid 락 파일 판독 (`state/*.pid`)
 *
 * 장후 스크립트들은 **데몬과 같은 파일·같은 KIS rate limiter 를 두고 경쟁한다.** 그래서
 * "상대가 지금 돌고 있는가" 를 전부 같은 방식으로 판정해야 한다 — 사본이 여러 벌이면
 * 한쪽만 고쳐져 조용히 갈라진다(2026-08-26 이전에 실제로 세 벌이었다).
 *
 * **stale 은 살아 있지 않은 것으로 본다.** 프로세스가 크래시로 파일을 남겨도 다음 실행이
 * 막히지 않는다 — 이 축에서 fail-closed 는 오답이다. 막는 대상이 몇 초짜리 작업인데
 * 대가가 하루치 손절 감시이기 때문이다.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { statePath } from './paths.mjs'

/**
 * `state/<file>` 이 가리키는 **살아 있는** 프로세스의 pid. 없거나 stale 이면 0.
 *
 * `EPERM` 은 "다른 사용자 소유로 **존재함**" 이므로 살아 있는 것이다. `ESRCH` 만 stale 로 본다.
 */
export function livePid(file) {
  const pidFile = statePath(file)
  // **읽기 실패를 던지지 않는다.** existsSync 직후 상대가 락을 지우면 ENOENT 가 나는데,
  // 이 함수의 소비자 하나가 **데몬 기동 경로**라 그 예외가 곧 기동 실패가 된다.
  // 경합 순간에 죽는 가드는 가드가 아니다.
  let pid = 0
  try {
    if (!existsSync(pidFile)) return 0
    pid = Number(String(readFileSync(pidFile, 'utf8')).trim())
  } catch {
    return 0
  }
  return isPidAlive(pid) ? pid : 0
}

/**
 * pid 생존 판정 — **소유자는 여기 하나다**(KIS 임대 `engine/kis/limiter.mjs` 도 이것을 쓴다).
 * `EPERM` 은 "다른 사용자 소유로 **존재함**" 이므로 살아 있는 것이다. `ESRCH` 만 사망이다.
 */
export function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0) // 존재 확인만 (신호 X)
    return true
  } catch (e) {
    return e?.code === 'EPERM'
  }
}

// 후보 GX — 남은 락의 번호를 다른 프로그램이 다시 쓰는 경우. GUI 사본(`gui/main/daemonControl.ts`)과 같은 값이다(G-GX5).
const START_MARGIN_MS = 60 * 1000 // 시계 보정 여유
const START_QUERY_TIMEOUT_MS = 5 * 1000
const START_FALSE_TTL_MS = 10 * 60 * 1000
const START_NULL_TTL_MS = 60 * 1000
const HEARTBEAT_TRUST_MS = 5 * 60 * 1000

/**
 * 프로세스 시작 시각(epoch ms). 모르면 null.
 * ⛔ 날짜 문자열로 받지 마라 — 시간대를 잘못 읽으면 산 데몬이 9시간 늦게 시작한 것이 된다.
 */
function queryStartMs(pid, spawn) {
  if (process.platform !== 'win32' || !process.env.SystemRoot) return null
  const r = spawn(
    join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', `([DateTimeOffset](Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CreationDate).ToUnixTimeMilliseconds()`],
    { encoding: 'utf8', timeout: START_QUERY_TIMEOUT_MS, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
  )
  const out = String(r.stdout ?? '').trim()
  return r.status === 0 && /^\d{13}$/.test(out) ? Number(out) : null
}

const startedAfterMemo = new Map()

/**
 * 그 번호의 프로세스가 `sinceMs`(락을 쓴 시각)보다 **나중에** 시작했는가 — true / false / null(모름).
 *
 * 데몬은 시작한 **뒤에** 락을 쓴다. 그러므로 `true` 면 락의 주인이 아니다.
 * ⛔ `null` 을 "주인 아님" 으로 쓰지 마라 — 산 데몬을 죽었다고 보면 데몬이 둘 뜬다(주문 두 번).
 *
 * @param spawn·now 시험 주입용.
 */
export function startedAfter(pid, sinceMs, { spawn = spawnSync, now = Date.now() } = {}) {
  // 1e12(2001년)보다 이른 기준 시각은 손상으로 본다 — 0 을 믿으면 모든 프로세스가 "나중에 시작" 이 된다.
  if (!Number.isInteger(pid) || pid <= 0 || !Number.isFinite(sinceMs) || sinceMs < 1e12) return null
  const key = `${pid}:${sinceMs}`
  const hit = startedAfterMemo.get(key)
  if (hit && (hit.value === true || Math.abs(now - hit.at) < (hit.value === false ? START_FALSE_TTL_MS : START_NULL_TTL_MS))) return hit.value
  const startMs = queryStartMs(pid, spawn)
  const value = startMs === null || startMs > now + START_MARGIN_MS ? null : startMs > sinceMs + START_MARGIN_MS
  startedAfterMemo.set(key, { value, at: now })
  return value
}

/** 낡은 락을 넘겨받은 뒤의 정착 대기(동기). 같은 락을 함께 넘겨받던 상대의 쓰기가 끝날 시간이다. */
export function waitLockSettle() {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000)
}

/** 재배치가 자기 존재를 알리는 락 파일. 쓰는 쪽과 읽는 쪽이 같은 상수를 본다. */
const ROLLOVER_PID_FILE = 'rollover.pid'

/** 재배치 락의 나이 상한. 재배치 자체는 수초이고, 10분은 "그럴 리 없다" 쪽에 충분히 멀다. */
const ROLLOVER_LOCK_MAX_AGE_MS = 10 * 60 * 1000

/**
 * 가동 중인 데몬의 pid (없으면 0).
 *
 * 장후 스크립트가 이걸 보고 자기 일을 미루거나 거부한다 — KIS rate limiter 가 **프로세스
 * 단위**라 겹치면 손절 감시 시세가 `EGW00201` 로 밀리고, `positions.json` 을 쓰는 쪽은
 * 데몬의 read-modify-write 와 충돌한다.
 *
 * 번호가 살아 있어도 락보다 나중에 시작한 프로세스면 데몬이 아니다 (`GX`). ⛔ 하트비트가 낡았다는
 * 이유로 0 을 돌려주지 마라 — 하트비트는 "살아 있음" 쪽으로만 쓴다(조회 생략용).
 *
 * @param strict 파일이 있는데 읽지 못하면 던진다(데몬 기동용). 기본은 지금처럼 0.
 * @param after 시험 주입용.
 */
export function runningDaemonPid({ strict = false, after = startedAfter } = {}) {
  let seen = readDaemonPidFile(strict)
  for (let i = 0; i < 3; i++) {
    if (!isPidAlive(seen.pid)) return 0
    if (heartbeatFresh(seen.pid) || after(seen.pid, seen.mtimeMs) !== true) return seen.pid
    // 조회하는 동안 새 데몬이 락을 다시 썼을 수 있다 — 판정한 그 파일일 때만 "데몬 아님" 이다.
    const again = readDaemonPidFile(strict)
    if (again.pid === seen.pid && again.mtimeMs === seen.mtimeMs) return 0
    seen = again
  }
  return isPidAlive(seen.pid) ? seen.pid : 0
}

/** ⛔ 기준은 수정 시각이다 — 덮어쓴 파일의 생성 시각은 옛 값으로 남아 산 데몬이 "아님" 이 된다. */
function readDaemonPidFile(strict) {
  const file = statePath('daemon.pid')
  try {
    return { pid: Number(readFileSync(file, 'utf8').trim()), mtimeMs: statSync(file).mtimeMs }
  } catch (e) {
    if (strict && e?.code !== 'ENOENT') throw e
    return { pid: 0, mtimeMs: 0 }
  }
}

/** 하트비트가 그 번호의 것이고 마지막 tick 이 5분 이내인가. */
function heartbeatFresh(pid) {
  try {
    const hb = JSON.parse(readFileSync(statePath('daemon-status.json'), 'utf8'))
    return hb?.pid === pid && Math.abs(Date.now() - Date.parse(hb.lastTickAt)) <= HEARTBEAT_TRUST_MS
  } catch {
    return false
  }
}

/**
 * 익일 라인 재배치(`scripts/rollover-lines.mjs`)가 돌고 있으면 그 pid (없으면 0).
 *
 * **데몬 기동을 막기 위한 것이다.** 재배치가 `positions.json` 을 읽고 쓰는 사이에 데몬이
 * 뜨면 틱마다의 read-modify-write 가 **손절선 상향을 통째로 덮는다** — 조용히 사라지는
 * 형태라 다음 날 아침까지 아무도 모른다.
 */
export function runningRolloverPid() {
  const pid = livePid(ROLLOVER_PID_FILE)
  if (!pid) return 0
  // **pid 생존만으로는 부족하다.** Windows 에서 SIGTERM·작업 관리자 종료·`childProc.run` 의
  // timeout 은 exit 훅을 실행하지 않는다(실측) — 락이 남는다. 남은 파일은 보통 pid 검사로
  // 무해해지지만 **pid 가 재사용되면 그날 데몬 기동이 통째로 막힌다.** 재배치는 수초짜리
  // 작업이므로 나이 상한을 함께 본다. 상한을 넘은 락은 없는 것으로 취급한다(fail-open).
  try {
    const ageMs = Date.now() - statSync(statePath(ROLLOVER_PID_FILE)).mtimeMs
    if (ageMs > ROLLOVER_LOCK_MAX_AGE_MS) return 0
  } catch {
    return 0
  }
  return pid
}

/**
 * 재배치가 자기 존재를 알린다. **저장하는 실행만 부른다**(`--preview` 는 경합이 없다).
 *
 * **쓰고 나서 상대를 확인하는 순서가 규칙이다.** 두 쪽이 "상대가 없다" 고 동시에 판단하는
 * 창을 없앤다 — 각자 자기 락을 **먼저 쓰고** 상대를 보면 최소 한쪽은 반드시 상대를 본다.
 * 데몬도 같은 순서다(`daemon.mjs` 의 `acquireLock()` → `runningRolloverPid()`).
 *
 * 반환된 `release()` 를 직접 부를 필요는 없다 — `process.on('exit')` 에 걸어 둔다.
 * 크래시로 파일이 남아도 다음 실행은 막히지 않는다(`livePid` 가 stale 을 무시한다).
 */
export function acquireRolloverLock() {
  const file = statePath(ROLLOVER_PID_FILE)
  // **살아 있는 남의 락을 덮지 않는다**(`daemon.mjs` 의 `acquireLock()` 과 같은 규칙).
  // 덮으면 먼저 끝난 쪽의 release 가 소유자 검사를 통과해 파일을 지우고, 아직 도는 재배치가
  // 무방비가 된다 — 이 락이 닫으려던 바로 그 창이 되살아난다.
  const existing = runningRolloverPid()
  if (existing && existing !== process.pid) {
    throw new Error(`익일 라인 재배치가 이미 실행 중이다 (pid ${existing}). ${file} 확인.`)
  }
  // 빈 데이터 루트(설치본 첫 실행)에서 state/ 가 없을 수 있다 — daemon.mjs 가 밟았던 곳이다.
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, String(process.pid), { mode: 0o600 })
  const release = () => {
    try {
      if (Number(readFileSync(file, 'utf8')) === process.pid) unlinkSync(file)
    } catch {
      /* noop — 이미 지워졌거나 남의 락이다 */
    }
  }
  process.on('exit', release)
  return release
}

/** 계획 편성(`scripts/build-plan.mjs`)이 자기 존재를 알리는 락 파일 (스펙 ③ §0.4). */
const BUILD_PLAN_PID_FILE = 'build-plan.pid'

/**
 * build-plan 락의 나이 상한 — **15분** (③ §0.4.1 · 5회차 B5). 재배치(10분)와 다르다.
 *
 * ★ **실측 34.6분짜리 편성을 상한으로 덮지 않고 `touch` 로 덮는다.** 30분 상한은 정상
 *   실행이 30분 지점에서 **스스로를 stale 로 만들어** 두 번째 편성이 락을 얻게 했다
 *   (리뷰 차단 B5). touch 가 있으면 살아 있는 실행의 락 나이는 "touch 주기(60초) + 최장
 *   무-touch 구간(마스터 다운로드 타임아웃 30초)" ≈ 90초를 넘지 않는다.
 * ★ 그래서 상한의 남은 목적은 **pid 재사용 방어**뿐이고, 이 값은 짧을수록 좋다 — 죽은
 *   편성이 남긴 락이 데몬 자동 START 를 지연시키는 최악값이 그대로 이 값이다(③ §7.6).
 * ★ **GUI 사본(`gui/main/daemonControl.ts`)이 같은 값을 갖는다.** 갈라지면 두 쪽이 다른
 *   판정을 낸다 — `test-gate` G-M33 이 두 파일의 리터럴을 대조한다.
 */
const BUILD_PLAN_LOCK_MAX_AGE_MS = 15 * 60 * 1000

/** 락 mtime 갱신 주기(throttle). 나이 상한의 1/15 — mtime 만 만지므로 비용이 없다. */
const BUILD_PLAN_LOCK_TOUCH_MS = 60 * 1000

/**
 * 편성이 돌고 있으면 그 pid (없거나 stale 이면 0).
 *
 * ★ **`engine/daemon.mjs` 도 `rollover-lines.mjs` 도 이 함수를 부르지 않는다 — 일부러
 *   비대칭이다**(③ §0.4 안 A). 데몬 기동을 이 락으로 fail-closed 하면 크래시로 남은 파일
 *   하나가 **하루치 손절 감시를 통째로 없앤다.**
 * ★ **예외는 GUI 자동 START 하나다**(③ §7.6 · 5회차). 그것도 차단이 아니라 **지연**이고,
 *   GUI main 은 이 모듈을 import 하지 않으므로 같은 규칙(pid 생존 + 15분 상한)을 그쪽에
 *   사본으로 두고 G-M33 이 상수 일치를 검사한다.
 */
export function runningBuildPlanPid() {
  const pid = livePid(BUILD_PLAN_PID_FILE)
  if (!pid) return 0
  try {
    const ageMs = Date.now() - statSync(statePath(BUILD_PLAN_PID_FILE)).mtimeMs
    if (ageMs > BUILD_PLAN_LOCK_MAX_AGE_MS) return 0
  } catch {
    return 0
  }
  return pid
}

/**
 * 편성이 자기 존재를 알린다. **write-then-check** — `acquireRolloverLock` 과 같은 규약이다.
 *
 * 자기 락을 **먼저 쓰고** 데몬·재배치를 확인한다. 두 축이 "상대가 없다" 고 동시에 판단하는
 * 창을 없앤다. 상대가 있으면 **자기 락을 먼저 지우고** 던진다 — 남겨 두면 15분간 자기
 * 자신의 재시도를 막는다.
 *
 * 반환된 `release()` 는 `process.on('exit')` 에 걸려 있어 직접 부를 필요가 없다.
 * 함께 돌려주는 `touch()` 는 **긴 구간(재무 수집)에서 주기적으로 부른다**(③ §0.4.1).
 *
 * `allowDaemon` (후보 BG-2 규칙 28) — **KIS 한도 임대(guest)로 도는 장전 브리핑 자식만** 데몬 거부를
 * 건너뛴다. 역할 판독은 호출부가 한다(`limiterRole() === 'guest'`) — ⛔ 이 파일이 limiter 를 import 하지
 * 마라(limiter 가 이 파일을 import 한다 · 순환 · 모든 소비자가 limiter 기동 로그를 떠안는다).
 * 락 쓰기·편성 중복 거부·재배치 거부·touch 는 그대로다(GUI 자동 START 지연 사유가 이 락을 본다).
 */
export function acquireBuildPlanLock({ allowDaemon = false } = {}) {
  const file = statePath(BUILD_PLAN_PID_FILE)
  const existing = runningBuildPlanPid()
  if (existing && existing !== process.pid) {
    throw new Error(`계획 편성이 이미 실행 중이다 (pid ${existing}). ${file} 확인.`)
  }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, String(process.pid), { mode: 0o600 })
  const release = () => {
    try {
      if (Number(readFileSync(file, 'utf8')) === process.pid) unlinkSync(file)
    } catch {
      /* noop — 이미 지워졌거나 남의 락이다 */
    }
  }
  process.on('exit', release)

  // 쓴 **뒤에** 상대를 확인한다. KIS limiter 는 프로세스 단위라 겹치면 손절 감시 시세가
  // `EGW00201` 로 밀리고, 재배치는 `positions.json` 을 두고 경쟁한다.
  const daemonPid = allowDaemon === true ? 0 : runningDaemonPid()
  if (daemonPid) {
    release()
    throw new Error(`데몬(pid=${daemonPid})이 실행 중이다. build-plan 은 데몬 종료 후 실행하라.`)
  }
  const rolloverPid = runningRolloverPid()
  if (rolloverPid) {
    release()
    throw new Error(`재배치(pid=${rolloverPid})가 실행 중이다. 완료 후 다시 실행하라.`)
  }

  // 진행 중 mtime 갱신 (③ §0.4.1 · B5).
  //  ★ **소유자 검사가 필수다** — 남의 락을 touch 하면 그 락이 영원히 늙지 않아 stale
  //    자동 무시가 통째로 무력해진다.
  //  ★ **실패는 삼킨다** — 락 갱신이 안 됐다고 34.6분짜리 수집을 죽이면 안 된다. 갱신이
  //    계속 실패하면 15분 뒤 stale 이 되는데, 그 방향은 fail-open 이고 이 파일의 규약과 같다.
  let lastTouch = Date.now()
  const touch = (now = Date.now()) => {
    if (now - lastTouch < BUILD_PLAN_LOCK_TOUCH_MS) return false
    try {
      if (Number(readFileSync(file, 'utf8')) !== process.pid) return false
      const t = new Date(now)
      utimesSync(file, t, t)
      lastTouch = now
      return true
    } catch {
      return false
    }
  }
  return { release, touch }
}
