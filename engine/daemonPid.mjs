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

import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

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
  if (!Number.isInteger(pid) || pid <= 0) return 0
  try {
    process.kill(pid, 0) // 존재 확인만 (신호 X)
    return pid
  } catch (e) {
    return e?.code === 'EPERM' ? pid : 0
  }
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
 */
export const runningDaemonPid = () => livePid('daemon.pid')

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
 * build-plan 락의 나이 상한 — **30분**. 재배치(10분)와 다르다.
 *
 * 월경계 트리거일의 편성은 KOSPI100 재무 수집(600회 · limiter 0.8건/초 · 이론 12.5분)을
 * 통째로 포함한다. 10분 상한을 그대로 쓰면 정상 실행이 스스로를 stale 로 만든다.
 */
const BUILD_PLAN_LOCK_MAX_AGE_MS = 30 * 60 * 1000

/**
 * 편성이 돌고 있으면 그 pid (없거나 stale 이면 0).
 *
 * ★ **데몬도 재배치도 이 함수를 부르지 않는다 — 일부러 비대칭이다**(③ §0.4 안 A).
 *   build-plan 은 장전(08:30~08:50)에 돌고 데몬 자동 START 는 08:50 게이트라 시간대가
 *   겹치지 않는다. 반대로 데몬 기동을 build-plan 락으로 막으면 크래시로 남은 파일 하나가
 *   **하루치 손절 감시를 통째로 없앤다** — 그 방향의 fail-closed 는 오답이다.
 *   이 함수는 `acquireBuildPlanLock` 의 자기 소유 확인용이다.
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
 * 창을 없앤다. 상대가 있으면 **자기 락을 먼저 지우고** 던진다 — 남겨 두면 30분간 자기
 * 자신의 재시도를 막는다.
 *
 * 반환된 `release()` 는 `process.on('exit')` 에 걸려 있어 직접 부를 필요가 없다.
 */
export function acquireBuildPlanLock() {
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
  const daemonPid = runningDaemonPid()
  if (daemonPid) {
    release()
    throw new Error(`데몬(pid=${daemonPid})이 실행 중이다. build-plan 은 데몬 종료 후 실행하라.`)
  }
  const rolloverPid = runningRolloverPid()
  if (rolloverPid) {
    release()
    throw new Error(`재배치(pid=${rolloverPid})가 실행 중이다. 완료 후 다시 실행하라.`)
  }
  return release
}
