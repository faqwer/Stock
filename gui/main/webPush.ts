import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { ipcMain } from 'electron'

import type { Roots } from './config'
import { dryRunDaemonRunning } from './daemonControl'
import { BASE_URL_BY_MODE, readEnvText, valuesOf } from './envFile'

/**
 * 웹 스냅샷 푸시 (IPC `web:push` / `web:pushStatus`) + 자동 트리거 타이머.
 *
 * **스냅샷 생성 코드를 새로 만들지 않는다.** `scripts/settle-day.mjs`를 그대로 spawn하는
 * 얇은 오케스트레이터다 — 두 번째 구현이 생기면 웹과 GUI 화면이 조용히 갈라진다.
 * `rollover-lines`는 여기서 실행하지 않는다(W-5 — positions.json read-modify-write는
 * 데몬과 동시 쓰기 경쟁을 만든다).
 *
 * git 명령은 `child_process` + git CLI로만 부른다. simple-git 등 라이브러리를 들이지 않는다.
 *
 * **state/에 쓰지 않는다**(§A-5). settle-day가 쓰는 것은 `frontend/public/state/snapshot.json`
 * 하나뿐이고 그건 엔진 상태가 아니라 프론트 자산이다.
 */

// 채널명은 preload가 단일 출처다. 값 import는 금지(main이 preload를 실행하면 크래시) —
// 타입 위치로만 못을 박는다. 이 모듈이 소유한 채널만 Pick으로 좁힌다.
const CHANNELS: Pick<typeof import('./preload').CHANNELS, 'webPush' | 'webPushStatus'> = {
  webPush: 'web:push',
  webPushStatus: 'web:pushStatus',
}

/**
 * W-1: `git add` 대상은 **이 리터럴 하나뿐이다.** `-A`·`.`·와일드카드·변수 조합을 쓰는 순간
 * `.env`·`state/`·`logs/`가 공개 리포로 나간다(운영규칙 7).
 */
const SNAPSHOT_REL = 'frontend/public/state/snapshot.json'

/** 웹 푸시 자동 트리거 시각. export는 test-gate가 이 값과 발화를 함께 잠그기 위한 것이다. */
export const TRIGGER_TIMES: readonly string[] = ['08:50', '15:45']
const TRIGGER_POLL_MS = 20_000 // 분 단위로 판정하므로 1분에 3회는 확인해야 놓치지 않는다
const SETTLE_TIMEOUT_MS = 120_000
const GIT_TIMEOUT_MS = 120_000
const CAPTURE_MAX = 16_000 // 파이프로 받는다(A-6 예외: 단발성·수초 종료). 상한을 둔다
const TAIL_LINES = 12
const TAIL_LINE_MAX = 300

export type PushResult =
  | 'pushed'
  | 'unchanged'
  | 'settle-failed'
  | 'git-failed'
  | 'busy'
  | 'blocked'
  /** 스냅샷 외의 미푸시 로컬 커밋이 있어 중단 — 사용자가 요청한 적 없는 코드를 배포하지 않는다 */
  | 'unpushed-commits'

export interface PushResponse {
  ok: boolean
  result: PushResult
  at?: string
  commit?: string
  stage?: 'settle' | 'add' | 'diff' | 'commit' | 'push'
  exitCode?: number | null
  stderrTail?: string[]
  reason?: string
}

export interface PushStatus {
  running: boolean
  lastPushAt: string | null
  lastResult: PushResponse | null
  staleToday: boolean
}

export interface CalendarApi {
  isTradingDay(d: Date): boolean
  kstParts(d: Date): { hh: number; mm: number; isoDate: string }
}

// ---------------------------------------------------------------------------
// 모듈 상태 (앱 수명과 같다)
// ---------------------------------------------------------------------------
/** W-6 동시 실행 가드. 프로세스 간 경합은 단일 인스턴스 잠금(index.ts)이 담당한다. */
let running = false
let lastPushAt: string | null = null
let lastResult: PushResponse | null = null
/** 마지막으로 웹이 최신이 된 KST 날짜(pushed·unchanged 둘 다 "웹이 오늘 것"을 뜻한다). */
let lastSuccessDate: string | null = null
/** 자동 트리거 중복 발화 방지 키(`YYYY-MM-DD HH:MM`). */
let lastFired: string | null = null

// ---------------------------------------------------------------------------
// 헬퍼
// ---------------------------------------------------------------------------

/**
 * 응답에 실리는 텍스트에서 자격증명·계좌번호를 지운다.
 * 실패 사유를 보여주자고 원격 URL의 토큰이나 계좌번호를 화면·로그에 남길 수 없다.
 *
 * `premarket.ts`가 이 함수와 아래 `tail`·`run`·`loadCalendar`를 그대로 쓴다 — 마스킹 규칙이
 * 두 벌이 되면 한쪽만 갱신되어 조용히 새는 경로가 생긴다(파일 예산상 별도 공용 모듈은 두지 않는다).
 */
/**
 * 마스킹 대상 KIS 키 — `.env`에서 **값만** 읽어 둔다. 이 배열은 모듈 밖으로 나가지 않는다.
 *
 * **왜 `process.env`로는 안 되는가.** Electron main은 `--env-file` 없이 뜨므로 KIS 키가
 * 자기 `process.env`에 없다(키를 아는 것은 spawn된 자식뿐이다). 그대로 두면 아래 마스킹이
 * **항상 무동작**이고, 자식의 스택트레이스에 앱키가 실리는 순간 그대로 화면과 로그로 나간다.
 * 세션 4가 바로 그 "스크립트가 KIS를 만지는" 시점이다 — 하위 4개 스크립트가 전부 KIS를 부른다.
 */
const maskTargets: string[] = []

/**
 * 창을 만들기 전에 한 번, 그리고 **앱키가 바뀔 때마다**(`settings.ts`의 저장) 부른다.
 * `.env`가 없으면 조용히 지나간다(START는 어차피 막힌다).
 *
 * 파싱은 `envFile.ts`가 한다 — 따옴표·줄끝 주석·`export ` 규칙을 여기서 따로 들고 있으면
 * 한쪽만 고쳐져 마스킹이 조용히 새기 시작한다.
 *
 * **기존 대상을 지우지 않고 더한다.** 교체 저장 직후에도 그 전 키가 실린 자식 출력이 남아
 * 있을 수 있다(장전 브리핑이 도는 중의 인증 실패 로그 등). 옛 키를 목록에서 빼는 순간 그게
 * 화면에 그대로 뜬다. 앱 수명 동안 몇 개 쌓이는 것은 비용이 아니다.
 */
export function loadMaskTargets(dataRoot: string): void {
  let text: string | null
  try {
    text = readEnvText(dataRoot)
  } catch {
    return
  }
  if (text === null) return
  for (const key of ['KIS_APP_KEY', 'KIS_APP_SECRET']) {
    for (const v of valuesOf(text, key)) {
      // 짧은 값은 마스킹 대상에서 뺀다 — 플레이스홀더가 본문 곳곳을 오염시킨다.
      if (v.length >= 8 && !maskTargets.includes(v)) maskTargets.push(v)
    }
  }
}

export function scrub(text: string): string {
  let out = text
    .replace(/\/\/[^/\s@]+@/g, '//[자격증명 마스킹됨]@') // https://user:token@host/...
    .replace(/\d{8,}/g, '[숫자 마스킹됨]') // 계좌번호·주문번호류
  // KIS 앱키는 영숫자라 위 두 규칙에 걸리지 않는다.
  for (const v of maskTargets) out = out.split(v).join('[KIS 키 마스킹됨]')
  // 셸에서 KIS_*를 내보낸 채 GUI를 띄운 경우도 함께 가린다.
  for (const key of ['KIS_APP_KEY', 'KIS_APP_SECRET']) {
    const v = process.env[key]
    if (v && v.length >= 8) out = out.split(v).join(`[${key} 마스킹됨]`)
  }
  return out
}

export function tail(text: string): string[] {
  return scrub(text)
    .split(/\r?\n/)
    .filter((l) => l.trim() !== '')
    .slice(-TAIL_LINES)
    .map((l) => (l.length > TAIL_LINE_MAX ? `${l.slice(0, TAIL_LINE_MAX)}…` : l))
}

/**
 * 자식 프로세스 1회 실행 후 출력 수집.
 *
 * 데몬 spawn과 달리 파이프를 쓴다(A-6 예외) — 단발성·수초 종료라 실패 사유를 UI에 실어야
 * 하고, 이 프로세스가 죽어도 자식이 EPIPE로 남을 시간이 없다.
 * `GIT_TERMINAL_PROMPT=0`: 자격증명 프롬프트가 뜨면 GUI에서는 아무도 답할 수 없어
 * running=true인 채로 영구히 멈춘다. timeout도 같은 이유의 2차 방어다.
 */
export function run(
  cmd: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
  extraEnv: Record<string, string> = {},
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const child = spawn(cmd, args, {
      cwd,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...extraEnv },
      windowsHide: true,
      timeout: timeoutMs,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d: Buffer) => {
      if (stdout.length < CAPTURE_MAX) stdout += d.toString('utf8')
    })
    child.stderr.on('data', (d: Buffer) => {
      if (stderr.length < CAPTURE_MAX) stderr += d.toString('utf8')
    })
    // 'error'와 'close'가 모두 올 수 있으나 Promise는 첫 resolve만 유효하다.
    child.on('error', (e) => done({ code: null, stdout, stderr: `${stderr}\n${e.message}` }))
    child.on('close', (code) => done({ code, stdout, stderr }))
  })
}

const git = (repoRoot: string, args: string[]) => run('git', args, repoRoot, GIT_TIMEOUT_MS)

// ---------------------------------------------------------------------------
// 푸시 본체
// ---------------------------------------------------------------------------
export async function pushSnapshot(roots: Roots, cal: CalendarApi): Promise<PushResponse> {
  // W-6: 첫 await 이전에 동기적으로 잠근다 — 사이에 다른 요청이 끼어들 틈이 없다.
  if (running) return { ok: false, result: 'busy' }
  // W-2: 산출물은 항상 실거래 경로라 동작상 안전하지만, "드라이런 결과가 웹에 올라간다"는
  // 오해를 없앤다. 모드 불명(외부 데몬 + 하트비트 불일치)은 막지 않는다 — stale pid 하나로
  // 푸시가 영구 차단되는 쪽이 더 나쁘다.
  if (dryRunDaemonRunning(roots.data)) {
    return {
      ok: false,
      result: 'blocked',
      reason: '드라이런 데몬이 가동 중입니다. 정지 후 푸시하십시오.',
    }
  }
  running = true
  try {
    const res = await runPush(roots, cal)
    // busy·blocked만 기록에서 뺀다(시도가 아니다). 실패도 반드시 남긴다 — 조용한 실패가
    // "웹이 최신"이라는 오독을 만든다(W-4).
    lastPushAt = res.at ?? new Date().toISOString()
    lastResult = res
    // 둘 다 "원격이 오늘 것"을 뜻한다 — unchanged는 ahead===0일 때만 반환되므로 거짓이 아니다.
    if (res.result === 'pushed' || res.result === 'unchanged') {
      lastSuccessDate = cal.kstParts(new Date()).isoDate
    }
    return res
  } finally {
    running = false
  }
}

/**
 * 푸시 범위 검사 — **`git push`의 단위는 파일이 아니라 브랜치다.** W-1이 `git add`만 좁혔을
 * 뿐이라, 미푸시 로컬 커밋이 남아 있으면 사용자가 요청한 적 없는 코드가 공개 리포로 나가고
 * Vercel이 그것으로 재배포한다(운영규칙 5 위반).
 *
 * **커밋을 만들기 전에** 본다. 커밋 후에 보면 중단할 때마다 ahead가 하나씩 늘어 영구히 막힌다.
 *
 * 스냅샷 경로만 건드린 미푸시 커밋은 통과시킨다 — push 실패 후 재시도까지 막으면 기능이 죽는다.
 * 판정에 `git diff @{u}..HEAD`가 아니라 `git log --name-only`를 쓰는 이유: 전자는 양 끝만
 * 비교해서 "`.env`를 커밋했다가 지운" 이력을 놓친다. 히스토리에 남으면 그것도 유출이다.
 *
 * @returns `{ blocked }` 있으면 중단 사유, 없으면 `ahead`(스냅샷 전용 미푸시 커밋 수).
 */
async function checkPushScope(repoRoot: string): Promise<{ blocked?: string; ahead: number }> {
  const up = await git(repoRoot, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])
  // 업스트림이 없으면 push가 어디로 갈지 알 수 없다. 모르면 하지 않는다.
  if (up.code !== 0) return { blocked: '업스트림 브랜치가 없어 푸시 범위를 확인할 수 없습니다.', ahead: 0 }

  const log = await git(repoRoot, ['log', '--format=', '--name-only', '@{u}..HEAD'])
  if (log.code !== 0) return { blocked: '미푸시 커밋 목록을 확인하지 못했습니다.', ahead: 0 }
  const files = [...new Set(log.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean))]
  const foreign = files.filter((f) => f !== SNAPSHOT_REL)

  const count = await git(repoRoot, ['rev-list', '--count', '@{u}..HEAD'])
  const ahead = Number(count.stdout.trim())
  if (foreign.length > 0) {
    return {
      blocked:
        `푸시되지 않은 로컬 커밋 ${Number.isFinite(ahead) ? ahead : '?'}건이 있어 웹 갱신을 중단했습니다 ` +
        `(${foreign.slice(0, 3).join(', ')}${foreign.length > 3 ? ' 외' : ''}). ` +
        '먼저 커밋을 푸시하거나 정리하십시오.',
      ahead: 0,
    }
  }
  return { ahead: Number.isFinite(ahead) ? ahead : 0 }
}

async function runPush(roots: Roots, cal: CalendarApi): Promise<PushResponse> {
  const at = () => new Date().toISOString()
  // git과 스냅샷 파일은 전부 코드 루트 기준이다(스냅샷은 `frontend/public/` 안에 있다).
  const repoRoot = roots.repo

  // 0) 범위 검사가 가장 먼저다 — 중단할 거면 파일도 건드리지 않는다.
  const scope = await checkPushScope(repoRoot)
  if (scope.blocked) return { ok: false, result: 'unpushed-commits', at: at(), reason: scope.blocked }

  // 1) 스냅샷 생성 — **--dry-run 없이**(실거래 경로 산출물만 웹에 올린다, S-3).
  //    ELECTRON_RUN_AS_NODE: process.execPath가 electron.exe라 이게 없으면 두 번째 앱이 뜬다.
  const settle = await run(
    process.execPath,
    [`--env-file=${resolve(roots.data, '.env')}`, resolve(repoRoot, 'scripts', 'settle-day.mjs')],
    repoRoot,
    SETTLE_TIMEOUT_MS,
    // STOCK_ROOT를 빠뜨리면 settle-day가 다른 폴더의 state/를 정산한다(§3.5).
    // 모드·주소는 데몬 spawn과 같은 값으로 못 박는다 — settle-day는 주문을 내지 않지만
    // **잔고·체결을 읽어 공개 리포 스냅샷으로 push한다.** 셸에 실전 값이 export돼 있으면
    // 실계좌 데이터가 웹으로 나간다.
    {
      ELECTRON_RUN_AS_NODE: '1',
      STOCK_ROOT: roots.data,
      TRADING_MODE: 'paper',
      KIS_BASE_URL: BASE_URL_BY_MODE.paper,
    },
  )
  // W-3: 실패하면 여기서 끝. 옛 스냅샷을 새 커밋으로 다시 밀어 "갱신됨"처럼 보이게 하지 않는다.
  if (settle.code !== 0) {
    return {
      ok: false,
      result: 'settle-failed',
      at: at(),
      stage: 'settle',
      exitCode: settle.code,
      stderrTail: tail(`${settle.stderr}\n${settle.stdout}`),
    }
  }

  // 2) 스테이징 — W-1 단일 리터럴. `--`로 옵션 해석도 막는다.
  const add = await git(repoRoot, ['add', '--', SNAPSHOT_REL])
  if (add.code !== 0) return gitFailed('add', add, at())

  // 3) 변경이 없으면 빈 커밋을 만들지 않는다. (git commit은 스테이지가 비면 exit 1이라
  //    이 가드가 없으면 "변경 없음"이 git-failed 오경보로 둔갑한다.)
  const diff = await git(repoRoot, ['diff', '--cached', '--quiet', '--', SNAPSHOT_REL])
  if (diff.code !== 0 && diff.code !== 1) return gitFailed('diff', diff, at()) // 1=차이 있음
  const changed = diff.code === 1

  // 내용이 같고 원격도 최신이면 진짜 "변경 없음"이다. 반면 미푸시 스냅샷 커밋이 남아 있으면
  // (직전 push 실패) 파일이 같아도 **웹은 낡았다** — 커밋을 건너뛰고 push만 재시도한다.
  if (!changed && scope.ahead === 0) return { ok: true, result: 'unchanged', at: at() }

  if (changed) {
    const { isoDate, hh, mm } = cal.kstParts(new Date())
    const stamp = `${isoDate} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
    // pathspec을 반드시 붙인다(`--only` 의미). 없으면 **인덱스 전체**가 커밋되어,
    // 사용자가 미리 스테이징해 둔 `.env`·`state/`가 자동 트리거 커밋에 흡수된다.
    // 이 인자가 있으면 사용자의 나머지 스테이징은 인덱스에 그대로 남는다.
    const commit = await git(repoRoot, [
      'commit',
      '-m',
      `chore(snapshot): 웹 갱신 ${stamp} KST`,
      '--',
      SNAPSHOT_REL,
    ])
    if (commit.code !== 0) return gitFailed('commit', commit, at())
  }

  const rev = await git(repoRoot, ['rev-parse', '--short', 'HEAD'])
  const push = await git(repoRoot, ['push'])
  if (push.code !== 0) return gitFailed('push', push, at())

  return { ok: true, result: 'pushed', at: at(), commit: rev.stdout.trim() || undefined }
}

function gitFailed(
  stage: 'add' | 'diff' | 'commit' | 'push',
  r: { code: number | null; stdout: string; stderr: string },
  at: string,
): PushResponse {
  return {
    ok: false,
    result: 'git-failed',
    at,
    stage,
    exitCode: r.code,
    stderrTail: tail(`${r.stderr}\n${r.stdout}`),
  }
}

// ---------------------------------------------------------------------------
// 자동 트리거
// ---------------------------------------------------------------------------

/**
 * 지금 자동 트리거가 발화해야 하면 슬롯 키(`YYYY-MM-DD HH:MM`)를, 아니면 null.
 *
 * 순수 함수다 — 시각을 주입해 검증한다(실시간 대기 불필요).
 * 분 단위 정확 일치라 **소급 실행이 없다**: 앱이 그 시각에 꺼져 있었으면 그 회차는 건너뛴다
 * (뒤늦은 재시도는 예측 불가능한 시점의 커밋을 만든다). 대신 staleToday로 알린다.
 *
 * `times`는 인자다(기본값 없음) — 장전 브리핑 트리거(`premarket.ts`, 08:30)가 이 함수를
 * 그대로 쓴다. 복제하면 휴장일 판정·중복 발화 규칙이 두 벌이 되어 갈라진다(§3.2).
 */
export function dueTrigger(
  cal: CalendarApi,
  now: Date,
  fired: string | null,
  times: readonly string[],
): string | null {
  if (!cal.isTradingDay(now)) return null // 휴장일 미실행
  const { hh, mm, isoDate } = cal.kstParts(now)
  const hhmm = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
  if (!times.includes(hhmm)) return null
  const key = `${isoDate} ${hhmm}`
  return key === fired ? null : key // 같은 분에 여러 번 걸려도 한 번만
}

// ---------------------------------------------------------------------------
// 등록
// ---------------------------------------------------------------------------

/** `engine/calendar.mjs`(ESM)를 repoRoot 기준으로 불러온다 — 휴장일 판정을 복제하지 않는다. */
export async function loadCalendar(repoRoot: string): Promise<CalendarApi> {
  const url = pathToFileURL(resolve(repoRoot, 'engine', 'calendar.mjs')).href
  const mod = (await import(url)) as Partial<CalendarApi>
  if (typeof mod.isTradingDay !== 'function' || typeof mod.kstParts !== 'function') {
    throw new Error(`engine/calendar.mjs에서 isTradingDay·kstParts를 찾을 수 없습니다: ${url}`)
  }
  return { isTradingDay: mod.isTradingDay, kstParts: mod.kstParts }
}

export async function registerWebPush(roots: Roots): Promise<void> {
  const repoRoot = roots.repo
  const cal = await loadCalendar(repoRoot)

  // 앱을 껐다 켜면 메모리 기록이 사라져 이미 올린 날도 staleToday=true가 된다 —
  // 불필요한 커밋·재배포를 부른다. 마지막 스냅샷 커밋 시각을 git에서 한 번 읽어 초기값으로 쓴다.
  //
  // **로컬 HEAD가 아니라 원격추적 ref(@{u})를 본다.** HEAD를 보면 "커밋 성공 + push 실패"
  // 상태로 앱을 재시작했을 때 오늘 올린 것으로 복원되어(메모리의 실패 기록은 사라진 뒤)
  // 웹이 낡았는데 경고가 하나도 남지 않는다. @{u}는 push가 성공해야만 움직인다.
  // 업스트림이 없으면 복원하지 않는다 — 모르면 stale로 두는 쪽이 안전하다.
  const log = await git(repoRoot, ['log', '-1', '--format=%cI', '@{u}', '--', SNAPSHOT_REL])
  const lastCommitAt = log.code === 0 ? log.stdout.trim() : ''
  if (lastCommitAt) {
    const d = new Date(lastCommitAt)
    if (Number.isFinite(d.getTime())) lastSuccessDate = cal.kstParts(d).isoDate
  }

  ipcMain.handle(CHANNELS.webPush, () => pushSnapshot(roots, cal))

  ipcMain.handle(
    CHANNELS.webPushStatus,
    (): PushStatus => ({
      running,
      lastPushAt,
      lastResult,
      // 오늘이 거래일인데 오늘자 성공 기록이 없으면 웹이 낡았다는 뜻이다.
      staleToday: cal.isTradingDay(new Date()) && lastSuccessDate !== cal.kstParts(new Date()).isoDate,
    }),
  )

  setInterval(() => {
    const key = dueTrigger(cal, new Date(), lastFired, TRIGGER_TIMES)
    if (!key) return
    // 발화 기록을 **먼저** 남긴다. 푸시가 오래 걸려도 다음 틱이 같은 슬롯을 다시 쏘지 않는다.
    lastFired = key
    void pushSnapshot(roots, cal).then((r) => {
      // 자동 트리거는 사용자가 보고 있지 않다. 결과를 로그에 남긴다(화면은 pushStatus로 본다).
      console.log(`[gui] 자동 푸시 ${key} → ${r.result}${r.reason ? ` (${r.reason})` : ''}`)
    })
  }, TRIGGER_POLL_MS)
}
