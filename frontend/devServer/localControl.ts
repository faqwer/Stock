import { spawn, type ChildProcess } from 'node:child_process'
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolve } from 'node:path'

import { loadEnv, type Plugin } from 'vite'

// 순수 함수만 담은 모듈이라 vite가 설정 파일을 esbuild로 번들해도 안전하다(§A-8).
// engine/state.mjs는 import.meta.url로 경로를 계산하므로 **import하지 않는다** —
// 번들되면 경로가 임시 파일 기준으로 어긋난다. 상태 파일은 repoRoot에서 직접 조립한다.
import { summarizePositions } from '../../engine/summary.mjs'

/**
 * 로컬 전용 데몬 제어·관측 API (`/api/local/*`).
 *
 * **이 파일은 배포되지 않는다.** 두 겹으로 막는다.
 *  1. 플러그인이 `apply: 'serve'` — `vite build` 산출물에 포함되지 않는다.
 *  2. **`frontend/api/`에 두지 않는다.** Vercel 서버리스 함수는 그 디렉터리에서만
 *     생성되므로, 배포본에는 이 엔드포인트가 **존재할 수 없다.** 로컬 빌드가 금지라
 *     (운영규칙 6) 번들 grep으로 검증할 수 없어, 빌드 없이 확인 가능한 이쪽을 1차 방어로 둔다.
 *
 * **이 엔드포인트는 주문 엔진을 켤 수 있다.** localhost 바인딩·DNS 리바인딩·CSRF 방어를
 * vite 설정에 맡기지 않고 미들웨어 자체에 둔다(§A-3).
 *
 * **state/에 한 바이트도 쓰지 않는다**(§A-5). 상태 파일의 유일한 쓰기 주체는 데몬이다.
 * 이 불변식 덕분에 제어 서버는 후보 E-1의 동시 쓰기 경쟁에 원리적으로 참여할 수 없다.
 * 유일한 쓰기는 logs/의 로그 파일 열기다.
 */

// ---------------------------------------------------------------------------
// 프로세스 상태 (모듈 스코프 — dev 서버 수명과 같다)
// ---------------------------------------------------------------------------
let child: ChildProcess | null = null
let childDryRun: boolean | null = null
let logFd: number | null = null
let logFilePath: string | null = null
let lastExit: { code: number | null; signal: string | null; at: string } | null = null
/** spawn 진행 중 플래그. 연타로 자식이 둘 생기는 것을 막는다(409는 최종 방어선이다). */
let starting = false

const HEARTBEAT_STALE_MS = 120_000 // 틱은 limiter 대기로 수십 초 걸린다. 오경보는 진짜 경보를 죽인다
const LOG_TAIL_BYTES = 8192
const LOG_TAIL_LINES = 60
const LOG_LINE_MAX = 500

// ---------------------------------------------------------------------------
// 헬퍼
// ---------------------------------------------------------------------------

/** KST 기준 YYYY-MM-DD (en-CA 로캘이 그 형식을 낸다) */
function kstDate(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d)
}

function readJsonFile(path: string): any | null {
  try {
    if (!existsSync(path)) return null
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    // 데몬이 쓰는 중이거나 손상된 파일. 오류로 올리지 않고 "없음"으로 다룬다 —
    // 관측 실패가 화면을 깨뜨리면 안 된다.
    return null
  }
}

/** 프로세스 존재 확인. EPERM은 "다른 사용자 소유로 존재함"이므로 살아 있는 것이다. */
function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e: any) {
    return e?.code === 'EPERM'
  }
}

/** 로그 파일의 마지막 8KB만 읽어 최근 60줄, 줄당 500자로 자른다. */
function readLogTail(path: string | null): string[] {
  if (!path || !existsSync(path)) return []
  let fd: number | null = null
  try {
    fd = openSync(path, 'r')
    const size = fstatSync(fd).size
    const len = Math.min(LOG_TAIL_BYTES, size)
    if (len === 0) return []
    const buf = Buffer.alloc(len)
    readSync(fd, buf, 0, len, size - len)
    return buf
      .toString('utf8')
      .split(/\r?\n/)
      .filter((l) => l.trim() !== '')
      .slice(-LOG_TAIL_LINES)
      .map((l) => (l.length > LOG_LINE_MAX ? `${l.slice(0, LOG_LINE_MAX)}…` : l))
  } catch {
    return []
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  // CORS 응답 헤더를 일절 내보내지 않는다 — 교차 출처 요청은 브라우저가 차단한다.
  res.end(JSON.stringify(body))
}

async function readJsonBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const c of req) {
    total += c.length
    if (total > 8192) throw new Error('요청 본문이 너무 큽니다.')
    chunks.push(c as Buffer)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  return JSON.parse(raw)
}

/**
 * §A-3 접근 검사. 통과하면 null, 실패하면 사유 문자열.
 * 사유에는 경로·시크릿을 담지 않는다.
 */
function checkAccess(req: IncomingMessage): string | null {
  // 1) 소켓이 loopback인가
  const remote = req.socket.remoteAddress ?? ''
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote)) {
    return '로컬 요청이 아닙니다.'
  }

  // 2) Host 헤더 검사 — DNS 리바인딩 차단
  const host = req.headers.host ?? ''
  const hostname = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0]
  if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)) {
    return '허용되지 않은 Host입니다.'
  }

  // 3) Origin 검사 — 있으면 Host와 정확히 같아야 한다(동일 출처만 허용).
  //    포트를 하드코딩하지 않는다: Host는 이미 2번에서 localhost 계열로 검증됐다.
  const origin = req.headers.origin
  if (origin) {
    let originHost: string
    try {
      const u = new URL(origin)
      if (u.protocol !== 'http:') return '허용되지 않은 Origin입니다.'
      originHost = u.host
    } catch {
      return '허용되지 않은 Origin입니다.'
    }
    if (originHost !== host) return '허용되지 않은 Origin입니다.'
  }

  return null
}

// ---------------------------------------------------------------------------
// live 차단 사전 검사 (§A-4)
// ---------------------------------------------------------------------------
function checkStartBlocked(
  repoRoot: string,
  mode: string,
): { reason: string; detail: string } | null {
  if (!existsSync(resolve(repoRoot, '.env'))) {
    return {
      reason: '.env 없음',
      detail: '리포 루트에 .env가 없어 데몬이 KIS 인증을 할 수 없습니다.',
    }
  }
  // .env와 셸 환경변수 **양쪽**을 본다. Node --env-file의 우선순위가 어느 쪽이든
  // 여기서 막히므로 설계가 그 답에 의존하지 않는다.
  const fileMode = loadEnv(mode, repoRoot, 'TRADING_').TRADING_MODE
  const shellMode = process.env.TRADING_MODE
  if (fileMode?.trim().toLowerCase() === 'live' || shellMode?.trim().toLowerCase() === 'live') {
    return {
      reason: 'TRADING_MODE=live',
      detail: 'GUI에서는 실전 모드 데몬을 기동하지 않습니다. live는 CLI로만 실행하십시오.',
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// 상태 조립 (§B-3, §B-4)
// ---------------------------------------------------------------------------
function buildStatus(repoRoot: string, mode: string) {
  const statePathOf = (name: string) => resolve(repoRoot, 'state', name)
  const heartbeat = readJsonFile(statePathOf('daemon-status.json'))

  // --- 실행 상태 3분기 ---
  let running = false
  let owner: 'gui' | 'external' | null = null
  let pid: number | null = null

  if (child && child.exitCode === null && child.pid) {
    running = true
    owner = 'gui'
    pid = child.pid
  } else {
    const raw = readFileSync_safe(statePathOf('daemon.pid'))
    const filePid = raw ? Number(raw.trim()) : NaN
    if (pidAlive(filePid)) {
      running = true
      owner = 'external'
      pid = filePid
    }
  }

  // 하트비트는 pid가 일치할 때만 신뢰한다. 불일치면 모드 불명이다 —
  // 죽은 데몬의 stale 하트비트를 현재 프로세스의 모드로 오인하면 안 된다.
  const hbTrusted = heartbeat && pid != null && heartbeat.pid === pid ? heartbeat : null
  const lastTickAt = hbTrusted?.lastTickAt ?? null
  const heartbeatStale =
    running && lastTickAt ? Date.now() - Date.parse(lastTickAt) > HEARTBEAT_STALE_MS : false

  // --- 어느 포지션 파일을 읽는가 ---
  let posDryRun = false
  if (child && child.exitCode === null && childDryRun != null) {
    posDryRun = childDryRun
  } else if (heartbeat?.lastTickAt && kstDate(new Date(heartbeat.lastTickAt)) === kstDate()) {
    posDryRun = !!heartbeat.dryRun
  }

  const posFile = statePathOf(posDryRun ? 'positions.dryrun.json' : 'positions.json')
  const posData = readJsonFile(posFile)
  // 파일 부재와 "0종목"을 구분한다. 부재를 [](0종목)로 눙치면 클라이언트가 스냅샷의
  // 실보유 포지션을 빈 배열로 덮어 화면에서 사라뜨린다(드라이런 첫 기동·최초 설치 등).
  const summary = posData ? summarizePositions(posData.positions ?? []) : null
  const pendingCount = (posData?.positions ?? []).filter((p: any) => p?.pendingOrder).length

  // 오늘 하트비트가 있어야 장후 명령을 안내한다(§C-4). 근거 없는 명령은 새 실수의 원천이다.
  const todayHeartbeat =
    heartbeat?.lastTickAt && kstDate(new Date(heartbeat.lastTickAt)) === kstDate()
      ? { dryRun: !!heartbeat.dryRun }
      : null

  return {
    running,
    owner,
    pid,
    // 하트비트를 신뢰할 수 없으면 모드 불명(null)이다. 추측해서 채우지 않는다.
    dryRun: hbTrusted ? !!hbTrusted.dryRun : null,
    mode: hbTrusted?.mode ?? null,
    startedAt: hbTrusted?.startedAt ?? null,
    lastTickAt,
    heartbeatStale,
    pendingCount,
    startBlocked: checkStartBlocked(repoRoot, mode),
    lastExit,
    // positions === null은 "포지션 파일이 없다"는 명시 신호다(스펙 §C-3).
    // 클라이언트는 이때 오버레이 병합을 건너뛰고 스냅샷을 그대로 유지한다.
    positions: summary ? summary.positions : null,
    totalUnrealizedPct: summary ? summary.totalUnrealizedPct : 0,
    positionsCount: summary ? summary.positionsCount : 0,
    positionsUpdatedAt: posData?.updatedAt ?? null,
    positionsSource: posDryRun ? 'dryrun' : 'real',
    todayHeartbeat,
    serverTime: new Date().toISOString(),
    // 가동 중일 때로 한정하지 않는다 — **자식이 즉시 죽었을 때가 바로 원인을 봐야 할
    // 때다.** logFilePath는 이 dev 세션이 spawn했을 때만 설정되므로, CLI로 띄운 데몬의
    // 로그는 자연히 빈 배열이고 UI가 "해당 터미널에서 확인"을 안내한다.
    logTail: readLogTail(logFilePath),
  }
}

function readFileSync_safe(path: string): string | null {
  try {
    return existsSync(path) ? readFileSync(path, 'utf8') : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// 기동 / 정지
// ---------------------------------------------------------------------------
function startDaemon(repoRoot: string, mode: string, dryRun: boolean) {
  const blocked = checkStartBlocked(repoRoot, mode)
  if (blocked) return { status: 409, body: { error: `${blocked.reason} — ${blocked.detail}` } }

  if (starting) return { status: 409, body: { error: '기동 요청이 이미 진행 중입니다.' } }
  if (child && child.exitCode === null) {
    return { status: 409, body: { error: '데몬이 이미 가동 중입니다.' } }
  }
  const filePid = Number(readFileSync_safe(resolve(repoRoot, 'state', 'daemon.pid'))?.trim())
  if (pidAlive(filePid)) {
    return { status: 409, body: { error: `외부에서 기동된 데몬이 가동 중입니다 (pid ${filePid}).` } }
  }

  starting = true
  try {
    // 로그는 파일 fd로 받는다. 파이프를 쓰면 dev 서버가 죽는 순간 자식의 stdout이
    // EPIPE로 터져 **손절 감시 데몬이 뷰어와 함께 죽는다**(§A-6).
    const logDir = resolve(repoRoot, 'logs')
    // 제어 서버의 **유일한 쓰기**다. state/에는 한 바이트도 쓰지 않는다(§A-5).
    mkdirSync(logDir, { recursive: true })
    const path = resolve(logDir, `daemon-${kstDate()}.log`)
    logFd = openSync(path, 'a')
    logFilePath = path

    const args = [
      `--env-file=${resolve(repoRoot, '.env')}`,
      resolve(repoRoot, 'engine', 'daemon.mjs'),
      ...(dryRun ? ['--dry-run'] : []),
    ]

    // spawn이라 자식의 process.argv[1]이 데몬 경로와 일치한다 → daemon.mjs:949의
    // 기동 가드를 **만족시킨다**(우회가 아니다). import는 금지다 — 그 가드는 import만으로
    // 주문 루프가 떠서 실주문 사고가 났던 이력의 결과다.
    const c = spawn(process.execPath, args, {
      cwd: repoRoot,
      env: { ...process.env, TRADING_MODE: 'paper' }, // live로 갈 경로를 명시적으로 닫는다
      stdio: ['ignore', logFd, logFd],
      detached: true, // 뷰어를 닫아도 데몬은 돈다 — 멈춤은 안전이 아니라 손절 상실이다
      windowsHide: true,
    })

    child = c
    childDryRun = dryRun
    lastExit = null

    c.on('exit', (code, signal) => {
      lastExit = { code, signal, at: new Date().toISOString() }
      if (logFd !== null) {
        try {
          closeSync(logFd)
        } catch {
          /* noop */
        }
        logFd = null
      }
      if (child === c) {
        child = null
        childDryRun = null
      }
    })
    c.on('error', (e) => {
      // spawn 자체가 실패하면 'exit'가 안 올 수 있다(ENOENT 등). fd·child를 여기서
      // 정리하지 않으면 fd가 누수되고 이후 buildStatus에서 exitCode===null로 남아
      // "가동 중"으로 오판한다. 'exit'가 뒤따라도 exit 핸들러의 null 가드가 이중정리를 막는다.
      lastExit = { code: null, signal: null, at: new Date().toISOString() }
      if (logFd !== null) {
        try {
          closeSync(logFd)
        } catch {
          /* noop */
        }
        logFd = null
      }
      if (child === c) {
        child = null
        childDryRun = null
      }
      console.error(`[local-control] 데몬 기동 실패: ${e.message}`)
    })

    c.unref()
    return { status: 202, body: { pid: c.pid, dryRun } }
  } catch (e) {
    return {
      status: 409,
      body: { error: e instanceof Error ? e.message : '데몬 기동 중 알 수 없는 오류' },
    }
  } finally {
    starting = false
  }
}

function stopDaemon() {
  // **자기 자식만 정지한다.** 외부 기동 데몬은 건드리지 않는다 — pid가 재활용되면
  // 무관한 프로세스를 죽일 수 있다.
  if (!child || child.exitCode !== null) {
    return { status: 409, body: { error: 'GUI에서 기동한 데몬이 없습니다.' } }
  }
  // Windows에는 실제 시그널이 없어 즉시 강제 종료된다 — 데몬의 SIGTERM 핸들러가 돌지
  // 않아 daemon.pid가 남을 수 있다. acquireLock()이 stale 락을 재사용하므로 정상이다.
  child.kill('SIGTERM')
  return { status: 202, body: { stopped: true } }
}

// ---------------------------------------------------------------------------
// 플러그인
// ---------------------------------------------------------------------------
export function localControlApi(): Plugin {
  return {
    name: 'local-daemon-control',
    apply: 'serve', // 배포 산출물에 포함되지 않는다
    configureServer(server) {
      // 경로는 cwd·임시 번들 위치와 무관하게 얻는다(§A-8).
      const repoRoot = resolve(server.config.root, '..')
      const mode = server.config.mode

      server.middlewares.use('/api/local', async (req, res) => {
        const denied = checkAccess(req)
        if (denied) return sendJson(res, 403, { error: denied })

        const path = (req.url ?? '').split('?')[0].replace(/\/$/, '') || '/'
        const method = req.method ?? 'GET'

        try {
          if (path === '/status') {
            if (method !== 'GET') return sendJson(res, 405, { error: 'GET만 허용됩니다.' })
            return sendJson(res, 200, buildStatus(repoRoot, mode))
          }

          if (path === '/daemon/start' || path === '/daemon/stop') {
            if (method !== 'POST') return sendJson(res, 405, { error: 'POST만 허용됩니다.' })
            // CSRF: 커스텀 헤더는 단순 요청으로 보낼 수 없어 preflight가 필요하고,
            // CORS 응답 헤더를 내보내지 않으므로 교차 출처에서는 도달할 수 없다.
            if (req.headers['x-local-control'] !== '1') {
              return sendJson(res, 403, { error: '허용되지 않은 요청입니다.' })
            }

            if (path === '/daemon/stop') {
              const r = stopDaemon()
              return sendJson(res, r.status, r.body)
            }

            // 본문이 깨졌거나 너무 크면 **클라이언트 오류**다. 500으로 보고하면
            // 서버가 고장난 것처럼 읽혀 원인 추적이 엉뚱한 곳으로 간다.
            let body: any
            try {
              body = await readJsonBody(req)
            } catch (e) {
              return sendJson(res, 400, {
                error: e instanceof Error ? e.message : '요청 본문을 읽을 수 없습니다.',
              })
            }
            // 기본값으로 메우지 않는다 — 모드를 추측하면 드라이런이 실거래가 된다.
            if (typeof body?.dryRun !== 'boolean') {
              return sendJson(res, 400, { error: 'dryRun(boolean)이 필요합니다.' })
            }
            const r = startDaemon(repoRoot, mode, body.dryRun)
            return sendJson(res, r.status, r.body)
          }

          return sendJson(res, 404, { error: '알 수 없는 경로입니다.' })
        } catch (e) {
          return sendJson(res, 500, {
            error: e instanceof Error ? e.message : '제어 요청 중 알 수 없는 오류',
          })
        }
      })
    },
  }
}
