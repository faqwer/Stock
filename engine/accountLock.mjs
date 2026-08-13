/**
 * 계좌 단위 데몬 잠금 (docs/WORK-2026-08-13-stage-2_5-installer.md §3.3)
 *
 * **왜 `state/daemon.pid`만으로 부족한가.** 그 락은 **데이터 루트 안**에 있어서, 루트가 다른
 * 두 데몬은 서로를 보지 못한다. 단계 2.5가 정확히 그 상황을 만든다 — 설치본 GUI는
 * `%LOCALAPPDATA%\StockDaemon`을, 리포 CLI는 리포 루트를 데이터 루트로 쓴다. 둘 다 같은
 * `.env`의 같은 KIS 계좌에 붙으므로 **같은 종목에 주문이 두 번 나갈 수 있다.**
 *
 * 그래서 축을 하나 더 건다: **데이터 루트 밖의 고정 위치에, 계좌 단위로.**
 *
 *   `state/daemon.pid`   같은 데이터 루트의 중복 기동을 막는다  (기존 · 그대로 둔다)
 *   이 모듈               같은 **계좌**의 중복 기동을 막는다      (신규 · 루트를 가로지른다)
 *
 * 대체가 아니라 덧셈이다. 기존 락이 못 보는 축만 덮는다.
 *
 * ── 설계 결정 ──
 *
 * **위치는 `os.tmpdir()`다.** 데이터 루트에 두면 지금 문제가 그대로 반복된다. 데이터 루트를
 * 가로지르면서 사용자 설정과 무관하게 고정된 자리가 필요하다.
 *
 * ★ **단, "재부팅하면 사라진다"에 기대지 않는다.** Windows의 `%LOCALAPPDATA%\Temp`는 부팅
 *   시 비워지지 않는다 — 강제 종료·정전으로 남은 잠금이 재부팅 뒤에도 살아 있고, 그 pid를
 *   무관한 프로세스가 재사용하면 `isAlive`가 참이 되어 **장중에 데몬이 기동을 거부한다.**
 *   그래서 아래 `isStale()`이 부팅 시각을 함께 본다: 홀더가 부팅보다 먼저 시작됐다면 그
 *   프로세스는 이미 없다.
 *
 * **파일명은 계좌번호를 해시한다.** `/tmp`는 다중 사용자 시스템에서 공유 디렉터리이고,
 * 계좌번호는 스냅샷 정책이 명시적으로 제외하는 민감정보다(ARCHITECTURE §11). 파일명에
 * 그대로 박으면 `ls /tmp` 한 번에 샌다.
 *
 * ★ **해시는 `ls` 우회일 뿐 기밀 경계가 아니다.** 8자리 계좌 × 모드 2종이면 탐색 공간이
 *   2×10^8이라 무염 sha256은 초 단위로 역산된다. 계좌번호를 **숨기는** 수단으로 이 해시에
 *   기대지 마라 — 우연히 눈에 띄는 것을 막을 뿐이다.
 *
 * **잠금 키에 `TRADING_MODE`를 섞는다.** 모의와 실전은 애초에 다른 계좌이므로 함께 잠글
 * 이유가 없다. `--dry-run`은 **키에 넣지 않는다** — 드라이런 데몬도 같은 계좌를 조회하고,
 * 무엇보다 실거래 데몬이 도는 계좌에 드라이런을 겹쳐 띄우는 것 자체가 사용자의 실수다
 * (기존 `daemon.pid`도 같은 이유로 모드를 가르지 않는다).
 *
 * **`KIS_CANO`가 없으면 건너뛴다 — 여기만 fail-open이다.** 계좌번호가 없으면 주문 자체가
 * 불가능해 `kis/order.mjs`가 먼저 막고, 무엇보다 **잠금이 기동을 막는 새로운 이유가 되면
 * 안 된다.** 그때도 기존 `daemon.pid`는 여전히 살아 있다.
 */

import { createHash } from 'node:crypto'
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir, uptime } from 'node:os'
import { join } from 'node:path'

/** 계좌번호를 로그에 남길 때의 형태. 뒤 4자리만 남긴다(`scrub`의 `\d{8,}` 규칙과 같은 방향). */
export function maskAccount(cano) {
  const v = String(cano ?? '').trim()
  if (v.length <= 4) return '*'.repeat(v.length)
  return `${'*'.repeat(v.length - 4)}${v.slice(-4)}`
}

/**
 * 잠금 파일 경로. `cano`가 비면 null — 호출부가 "잠그지 않는다"로 읽는다.
 *
 * @param dir 테스트 주입용. 기본은 `os.tmpdir()`.
 */
export function accountLockPath(cano, mode, dir = tmpdir()) {
  const account = String(cano ?? '').trim()
  if (account === '') return null
  const key = `${String(mode ?? '').trim().toLowerCase()}:${account}`
  const hash = createHash('sha256').update(key).digest('hex').slice(0, 16)
  return join(dir, `stock-daemon-account-${hash}.lock`)
}

/**
 * 프로세스 생존 확인. 신호를 보내지 않고 존재만 본다.
 *
 * `EPERM`은 **살아 있다**로 읽는다 — 프로세스가 있는데 우리 권한이 닿지 않는 경우다.
 * 여기서 죽었다고 판정하면 남의 락을 빼앗아 같은 계좌에 데몬이 둘 뜬다.
 */
function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}

function readHolder(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    const pid = Number(parsed?.pid)
    return Number.isFinite(pid) && pid > 0 ? { ...parsed, pid } : null
  } catch {
    // 깨졌거나 없는 파일은 홀더 없음으로 본다 — 아래에서 stale로 처리해 덮어쓴다.
    return null
  }
}

/**
 * 홀더가 죽었는가.
 *
 * `isAlive`만으로는 부족하다. tmpdir이 부팅 시 비워지지 않는 환경(Windows)에서 잠금이
 * 재부팅을 넘어 살아남고, **그 pid를 무관한 프로세스가 재사용하면 영원히 "실행 중"이 된다.**
 * 그래서 부팅 시각을 함께 본다 — 홀더의 시작 시각이 부팅보다 이르면 그 프로세스는 없다.
 *
 * `startedAt`이 없거나 깨졌으면 이 판정을 쓰지 않는다(구버전 잠금 파일). 그때는 `isAlive`
 * 하나로 돌아가며, **살아 있다고 보는 쪽이 안전한 방향**이다.
 */
function isStale(holder) {
  if (!isAlive(holder.pid)) return true
  const startedAt = Date.parse(holder.startedAt ?? '')
  if (!Number.isFinite(startedAt)) return false
  const bootedAt = Date.now() - uptime() * 1000
  return startedAt < bootedAt
}

/**
 * 계좌 잠금을 잡는다.
 *
 * @param root 홀더의 데이터 루트. 거부 메시지에 실린다 — 이 잠금이 존재하는 이유가 "루트가
 *             다른 두 데몬"이므로, pid만 주면 사용자가 어느 쪽인지 모른 채 찾아다닌다.
 * @returns `{ skipped: true }`(KIS_CANO 없음) · `{ degraded: true }`(잠금 파일 생성 불가)
 *          · `{ path, release }`(정상). 셋 다 `release`가 있어 호출부는 분기하지 않는다.
 * @throws 같은 계좌의 **살아 있는** 데몬이 이미 있으면.
 */
export function acquireAccountLock({
  cano,
  mode,
  pid = process.pid,
  root = null,
  dir = tmpdir(),
  log,
} = {}) {
  const path = accountLockPath(cano, mode, dir)
  if (path === null) return { skipped: true, release: () => {} }

  // 'wx' = 없을 때만 생성. 두 데몬이 동시에 "파일 없음"을 보고 둘 다 쓰는 경합을 막는다
  // (체크 후 쓰기로 나누면 그 틈이 그대로 남는다).
  // 시도가 2회인 이유: stale을 치운 뒤 1회만 재시도한다. 그 사이 남이 잡았으면 그쪽이 이긴다.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const body = JSON.stringify({ pid, mode, root, startedAt: new Date().toISOString() })
      writeFileSync(path, `${body}\n`, { flag: 'wx', mode: 0o600 })
      // ★ 쓰기 성공만으로는 부족하다. 아래 stale 정리는 `unlink → wx`라, 둘이 같은 stale을
      //   보면 A의 wx가 성공한 뒤 B의 unlink가 그것을 지우고 B도 성공할 수 있다. 창은
      //   마이크로초지만 **이 모듈의 유일한 불변식이 뚫리는 유일한 경로**라 다시 확인한다.
      if (readHolder(path)?.pid !== pid) continue
      return { path, release: () => releaseIfOurs(path, pid) }
    } catch (e) {
      if (e.code !== 'EEXIST') {
        // ★ 잠금 인프라의 실패(EACCES·ENOSPC·읽기 전용 tmp)로 **기동을 막지 않는다.**
        //   이 모듈의 원칙과 같다 — 잠금은 안전장치이지 기동 조건이 아니다. 같은 데이터
        //   루트의 중복은 `state/daemon.pid`가 여전히 막고, 감시가 줄었다는 사실은 시끄럽게
        //   알린다(⚠️는 daemon.log가 daemon_logs로 올린다).
        if (log) log(`⚠️  계좌 잠금을 만들 수 없습니다 (${e.code ?? e.message}) — 중복 기동 감시 없이 계속합니다: ${path}`)
        return { degraded: true, release: () => {} }
      }
    }

    const holder = readHolder(path)
    if (holder !== null && holder.pid !== pid && !isStale(holder)) {
      throw new Error(
        `같은 계좌에 데몬이 이미 실행 중입니다 (pid ${holder.pid}, mode=${holder.mode ?? '?'}, ` +
          `계좌 ${maskAccount(cano)}${holder.root ? `, 데이터 폴더 ${holder.root}` : ''}). ` +
          `데이터 폴더가 달라도 계좌가 같으면 함께 잠깁니다 — 먼저 뜬 데몬을 끄고 다시 ` +
          `시도하세요. 잠금 파일: ${path}`,
      )
    }

    // 우리 것이거나(재기동) 죽은 홀더다. 치우고 한 번 더 잡는다.
    if (holder !== null && holder.pid !== pid && log) {
      log(`계좌 잠금 stale 감지 (pid ${holder.pid}), 재사용`)
    }
    try {
      unlinkSync(path)
    } catch {
      /* 남이 먼저 치웠으면 다음 시도가 잡는다 */
    }
  }

  throw new Error(`계좌 잠금을 잡지 못했습니다 (경합). 잠금 파일: ${path}`)
}

/** 내가 잡은 잠금일 때만 지운다 — 남의 락을 지우면 중복 기동이 열린다. */
function releaseIfOurs(path, pid) {
  const holder = readHolder(path)
  if (holder?.pid !== pid) return
  try {
    unlinkSync(path)
  } catch {
    /* noop */
  }
}
