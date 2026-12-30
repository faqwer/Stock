/**
 * 계좌 단위 데몬 잠금 테스트 (단계 2.5 S2 · `engine/accountLock.mjs`).
 *
 * 실행:
 *   node scripts/test-account-lock.mjs      # 오프라인 · 계정·네트워크·빌드 불필요
 *
 * **여기서 지키는 불변식은 "같은 계좌에 데몬이 둘 뜨지 않는다"이다.** 뚫리면 같은 종목에
 * 주문이 두 번 나간다 — 손절 한 번에 매도가 두 번 체결되면 없는 수량을 판다.
 *
 * `state/daemon.pid`(기존 락)는 **데이터 루트 안**에 있어 루트가 다른 두 데몬이 서로를 보지
 * 못한다. 단계 2.5가 그 상황을 만들므로(설치본 GUI ↔ 리포 CLI) 이 잠금이 그 축을 덮는다.
 *
 * 테스트는 잠금 디렉터리를 주입(`dir`)해 `os.tmpdir()`을 오염시키지 않는다.
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir, uptime } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { accountLockPath, acquireAccountLock, maskAccount } from '../engine/accountLock.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

let fail = 0
const ok = (cond, name, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : ` — ${extra}`}`)
  if (!cond) fail++
}
const dir = () => mkdtempSync(join(tmpdir(), 'acct-lock-test-'))

/** 확실히 죽은 pid. 잡았다 놓으면 그 번호는 당분간 재사용되지 않는다. */
const DEAD_PID = 0x7ffffffe

/* ── 경로·키 ────────────────────────────────────────────── */

const d = dir()

ok(accountLockPath('', 'paper', d) === null, 'KIS_CANO가 비면 경로가 null이다 (잠그지 않는다)')
ok(accountLockPath('   ', 'paper', d) === null, '공백뿐인 KIS_CANO도 null이다')

const pathA = accountLockPath('12345678', 'paper', d)
const pathB = accountLockPath('87654321', 'paper', d)
const pathLive = accountLockPath('12345678', 'live', d)

ok(pathA !== null && pathA === accountLockPath('12345678', 'paper', d), '같은 계좌·모드는 같은 경로다')
ok(pathA !== pathB, '계좌가 다르면 경로가 다르다')
ok(pathA !== pathLive, 'TRADING_MODE가 다르면 경로가 다르다 — 모의와 실전은 다른 계좌다')
ok(
  accountLockPath('12345678', 'PAPER', d) === pathA,
  'mode 대소문자는 같은 잠금으로 본다 (TRADING_MODE는 소문자로 정규화된다)',
)

// ★ 계좌번호는 스냅샷 정책이 명시적으로 제외하는 민감정보다(ARCHITECTURE §11).
//   `/tmp`는 다중 사용자 시스템의 공유 디렉터리라 파일명에 박으면 `ls` 한 번에 샌다.
ok(!pathA.includes('12345678'), '★ 잠금 파일명에 계좌번호가 그대로 들어가지 않는다', pathA)

ok(maskAccount('12345678') === '****5678', '마스킹은 뒤 4자리만 남긴다', maskAccount('12345678'))
ok(maskAccount('') === '', '빈 계좌번호 마스킹이 예외를 내지 않는다')
ok(maskAccount('123') === '***', '4자 이하는 전부 가린다', maskAccount('123'))

/* ── 획득·거부 ──────────────────────────────────────────── */

const d2 = dir()
const first = acquireAccountLock({ cano: '12345678', mode: 'paper', pid: process.pid, dir: d2 })
ok(first.skipped !== true && existsSync(first.path), '첫 획득이 성공하고 파일이 생긴다')

const holder = JSON.parse(readFileSync(first.path, 'utf8'))
ok(holder.pid === process.pid, '잠금 파일에 자기 pid가 기록된다')
ok(!JSON.stringify(holder).includes('12345678'), '★ 잠금 파일 내용에도 계좌번호가 없다')

// ★★ 이 케이스가 이 모듈의 존재 이유다. 데이터 루트가 달라도 계좌가 같으면 막혀야 한다.
let blocked = null
try {
  acquireAccountLock({ cano: '12345678', mode: 'paper', pid: process.pid + 1, dir: d2 })
} catch (e) {
  blocked = e
}
ok(blocked !== null, '★★ 같은 계좌의 두 번째 데몬이 거부된다')
ok(
  blocked !== null && blocked.message.includes(String(process.pid)),
  '거부 메시지가 먼저 뜬 데몬의 pid를 알려준다',
  blocked?.message,
)
ok(
  blocked !== null && blocked.message.includes('****5678') && !blocked.message.includes('12345678'),
  '★ 거부 메시지의 계좌번호가 마스킹된다 — GUI가 stdout을 로그 파일로 캡처한다',
  blocked?.message,
)

// 다른 계좌는 서로를 막지 않는다. 막으면 계좌를 나눠 쓰는 사용자가 하나를 못 띄운다.
let other = null
try {
  other = acquireAccountLock({ cano: '87654321', mode: 'paper', pid: process.pid + 1, dir: d2 })
} catch {
  /* 아래에서 잡힌다 */
}
ok(other !== null && existsSync(other.path), '다른 계좌는 동시에 잡을 수 있다')

// 같은 계좌라도 모드가 다르면 다른 계좌다.
let live = null
try {
  live = acquireAccountLock({ cano: '12345678', mode: 'live', pid: process.pid + 1, dir: d2 })
} catch {
  /* 아래에서 잡힌다 */
}
ok(live !== null && existsSync(live.path), 'paper 데몬이 떠 있어도 live는 잠기지 않는다')

/* ── stale · 해제 ───────────────────────────────────────── */

const d3 = dir()
const stalePath = accountLockPath('12345678', 'paper', d3)
writeFileSync(stalePath, `${JSON.stringify({ pid: DEAD_PID, mode: 'paper' })}\n`)
let reused = null
try {
  reused = acquireAccountLock({ cano: '12345678', mode: 'paper', pid: process.pid, dir: d3 })
} catch {
  /* 아래에서 잡힌다 */
}
ok(reused !== null, 'stale 잠금(죽은 pid)은 재사용된다 — 크래시 후 재기동이 막히면 안 된다')
ok(
  reused !== null && JSON.parse(readFileSync(stalePath, 'utf8')).pid === process.pid,
  'stale을 치운 뒤 자기 pid로 다시 쓴다',
)

// 깨진 파일도 재기동을 막지 않는다(전원이 끊긴 순간의 반쪽 쓰기 등).
const d4 = dir()
const brokenPath = accountLockPath('12345678', 'paper', d4)
writeFileSync(brokenPath, '{ 반쪽')
let recovered = null
try {
  recovered = acquireAccountLock({ cano: '12345678', mode: 'paper', pid: process.pid, dir: d4 })
} catch {
  /* 아래에서 잡힌다 */
}
ok(recovered !== null, '깨진 잠금 파일은 stale로 보고 덮어쓴다')

// 같은 프로세스의 재획득은 자기 잠금이므로 통과한다(기동 경로가 두 번 불려도 죽지 않는다).
const d5 = dir()
acquireAccountLock({ cano: '12345678', mode: 'paper', pid: process.pid, dir: d5 })
let again = null
try {
  again = acquireAccountLock({ cano: '12345678', mode: 'paper', pid: process.pid, dir: d5 })
} catch {
  /* 아래에서 잡힌다 */
}
ok(again !== null, '자기 자신의 잠금은 재획득이 가능하다')

// 해제
const d6 = dir()
const held = acquireAccountLock({ cano: '12345678', mode: 'paper', pid: process.pid, dir: d6 })
held.release()
ok(!existsSync(held.path), 'release()가 잠금 파일을 지운다')

// ★ 남의 잠금은 지우지 않는다. 지우면 중복 기동이 그대로 열린다.
const d7 = dir()
const mine = acquireAccountLock({ cano: '12345678', mode: 'paper', pid: process.pid, dir: d7 })
writeFileSync(mine.path, `${JSON.stringify({ pid: process.pid + 1, mode: 'paper' })}\n`)
mine.release()
ok(existsSync(mine.path), '★ 남이 잡고 있는 잠금은 release()가 지우지 않는다')

/* ── fail-open ──────────────────────────────────────────── */

// KIS_CANO가 없으면 주문 자체가 불가능해 kis/order.mjs가 먼저 막는다. 잠금이 기동을 막는
// **새로운** 이유가 되면 안 된다 — 그때도 기존 state/daemon.pid는 살아 있다.
const d8 = dir()
const skipped = acquireAccountLock({ cano: '', mode: 'paper', pid: process.pid, dir: d8 })
ok(skipped.skipped === true, 'KIS_CANO가 없으면 잠금을 건너뛴다 (fail-open)')
ok(typeof skipped.release === 'function', '건너뛴 경우에도 release가 호출 가능하다 (호출부 분기 불필요)')
skipped.release()

ok(
  acquireAccountLock({ cano: undefined, mode: 'paper', dir: d8 }).skipped === true,
  'KIS_CANO가 undefined여도 예외 없이 건너뛴다',
)

// 잠금 인프라 자체가 실패하면(EACCES·ENOSPC·읽기 전용 tmp) **기동을 막지 않는다.**
// 잠금은 안전장치이지 기동 조건이 아니다 — 같은 루트의 중복은 state/daemon.pid가 여전히 막는다.
const warned = []
const degraded = acquireAccountLock({
  cano: '12345678',
  mode: 'paper',
  dir: join(dir(), '없는-하위-폴더'),
  log: (m) => warned.push(m),
})
ok(degraded.degraded === true, '잠금 파일을 만들 수 없어도 기동을 막지 않는다 (fail-open)')
ok(
  warned.some((m) => m.startsWith('⚠️')),
  '★ 조용히 넘어가지 않는다 — 감시가 줄었다는 사실을 경고로 남긴다',
  warned.join(' | '),
)

/* ── 재부팅을 넘긴 잠금 (Windows tmpdir은 부팅 시 안 비워진다) ─── */

// ★ 강제 종료·정전으로 남은 잠금이 재부팅 뒤에도 살아 있고, 그 pid를 무관한 프로세스가
//   재사용하면 isAlive가 참이 된다 → **장중에 데몬이 영영 기동을 거부한다.**
//   홀더의 시작 시각이 부팅보다 이르면 그 프로세스는 이미 없다.
const d9 = dir()
const rebootPath = accountLockPath('12345678', 'paper', d9)
const beforeBoot = new Date(Date.now() - uptime() * 1000 - 60_000).toISOString()
// pid는 **살아 있는** 것을 쓴다(자기 자신) — 부팅 시각 판정이 없으면 이 케이스는 거부된다.
writeFileSync(
  rebootPath,
  `${JSON.stringify({ pid: process.pid, mode: 'paper', startedAt: beforeBoot })}\n`,
)
let afterReboot = null
try {
  afterReboot = acquireAccountLock({ cano: '12345678', mode: 'paper', pid: process.pid + 1, dir: d9 })
} catch {
  /* 아래에서 잡힌다 */
}
ok(
  afterReboot !== null,
  '★ 부팅보다 먼저 시작된 홀더는 stale이다 — pid가 살아 있어도(재사용) 기동을 막지 않는다',
)

// 위는 Windows 에서 시작 시각 조회로 통과한다. 조회가 안 되는 PC 에 남는 부팅 시각 판정은 따로 잰다(`GX`).
const d9b = dir()
writeFileSync(
  accountLockPath('12345678', 'paper', d9b),
  `${JSON.stringify({ pid: process.pid, mode: 'paper', startedAt: beforeBoot })}\n`,
)
let byBootTime = null
try {
  byBootTime = acquireAccountLock({ cano: '12345678', mode: 'paper', pid: process.pid + 1, dir: d9b, after: () => null })
} catch {
  /* 아래에서 잡힌다 */
}
ok(byBootTime !== null, '★ 시작 시각을 조회할 수 없으면 부팅 시각으로 판정한다')

// 반대 방향: 부팅 이후에 시작된 살아 있는 홀더는 그대로 막아야 한다. 위 판정이 잠금을
// 통째로 무력화하지 않았는지 확인한다.
const d10 = dir()
const livePath = accountLockPath('12345678', 'paper', d10)
writeFileSync(
  livePath,
  `${JSON.stringify({ pid: process.pid, mode: 'paper', startedAt: new Date().toISOString() })}\n`,
)
let stillBlocked = null
try {
  acquireAccountLock({ cano: '12345678', mode: 'paper', pid: process.pid + 1, dir: d10 })
} catch (e) {
  stillBlocked = e
}
ok(stillBlocked !== null, '★ 부팅 이후 시작된 살아 있는 홀더는 여전히 막는다')

// startedAt이 없는 구버전 잠금 파일은 isAlive 하나로 판정한다 — 살아 있다고 보는 쪽이 안전하다.
const d11 = dir()
writeFileSync(
  accountLockPath('12345678', 'paper', d11),
  `${JSON.stringify({ pid: process.pid, mode: 'paper' })}\n`,
)
let legacy = null
try {
  acquireAccountLock({ cano: '12345678', mode: 'paper', pid: process.pid + 1, dir: d11 })
} catch (e) {
  legacy = e
}
ok(legacy !== null, 'startedAt이 없는 잠금 파일은 살아 있는 것으로 본다 (안전 방향)')

/* ── 데이터 루트 표시 ───────────────────────────────────── */

const d12 = dir()
acquireAccountLock({ cano: '12345678', mode: 'paper', pid: process.pid, root: 'S:/some/root', dir: d12 })
let withRoot = null
try {
  acquireAccountLock({ cano: '12345678', mode: 'paper', pid: process.pid + 1, dir: d12 })
} catch (e) {
  withRoot = e
}
ok(
  withRoot !== null && withRoot.message.includes('S:/some/root'),
  '거부 메시지가 먼저 뜬 데몬의 데이터 폴더를 알려준다 — 이 잠금은 루트가 다른 경우를 위한 것이다',
  withRoot?.message,
)

/* ── 배선 회귀 ──────────────────────────────────────────── */

// ★★ 위 26건은 모듈만 본다. daemon.mjs가 이 모듈을 **부르지 않으면** 전부 통과하면서
//    기능은 0이다 — 기능 전체가 호출 한 줄이다. `test-env-config`가 qrOnboarding을
//    다루는 방식대로 배선 자체를 검사한다.
const daemonSrc = readFileSync(join(repoRoot, 'engine', 'daemon.mjs'), 'utf8')
ok(
  /acquireAccountLock\s*\(/.test(daemonSrc) && /acquireAccountLockOrExit\s*\(\s*\)/.test(daemonSrc),
  '★★ daemon.mjs가 계좌 잠금을 실제로 부른다 (배선 회귀)',
)
// 호출부만 본다. `function acquireLock() {`(정의)를 잡으면 정의가 늘 앞이라 언제나 통과한다.
const pidCall = daemonSrc.search(/\n[ \t]*acquireLock\(\)[ \t]*\n/)
const acctCall = daemonSrc.search(/\n[ \t]*acquireAccountLockOrExit\(\)[ \t]*\n/)
ok(pidCall >= 0 && acctCall >= 0, '두 잠금의 호출부를 찾을 수 있다', `pid=${pidCall} acct=${acctCall}`)
ok(
  pidCall >= 0 && acctCall >= 0 && pidCall < acctCall,
  '★ 계좌 잠금이 pid 락 **다음**에 온다 — 순서가 바뀌면 두 번째 루트에 유령 daemon.pid가 남는다',
)

console.log(fail === 0 ? '\n전부 통과' : `\n${fail}건 실패`)
process.exit(fail === 0 ? 0 : 1)
