import { spawn } from 'node:child_process'

import { readEnvText, valuesOf } from './envFile'
import { createLogSink } from './logSink'

/**
 * main 프로세스가 자식 스크립트를 1회 실행하고 출력을 거두는 공용 유틸.
 *
 * **마스킹 규칙이 두 벌이 되면 한쪽만 갱신되어 조용히 새는 경로가 생긴다.** 그래서
 * `scrub`·`tail`·`run`은 여기 하나뿐이고 `premarket.ts`·`settings.ts`·`index.ts`가
 * 이걸 함께 쓴다. 단계 2 S9에서 `webPush.ts`를 폐기하며 그 안에 있던 이 함수들을
 * 꺼내 온 것이다(백로그 후보 O-4가 지적한 중복 — 소유자가 사라지며 자연히 해소됐다).
 *
 * 후보 AQ 부터 `run()` 은 옵트인으로 자식 출력을 `logs/<이름>-<KST날짜>.log` 에 **같은 `scrub`** 을
 * 거쳐 남긴다. 파일의 경로·날짜·정리는 `logSink.ts` 가, 마스킹은 여전히 여기 하나가 소유한다.
 */

const CAPTURE_MAX = 16_000 // 파이프로 받는다(A-6 예외: 단발성·수초 종료). 상한을 둔다
const TAIL_LINES = 12
const TAIL_LINE_MAX = 300

/**
 * 마스킹 대상 비밀값 — `.env`에서 **값만** 읽어 둔다. 이 배열은 모듈 밖으로 나가지 않는다.
 *
 * **왜 `process.env`로는 안 되는가.** Electron main은 `--env-file` 없이 뜨므로 KIS 키가
 * 자기 `process.env`에 없다(키를 아는 것은 spawn된 자식뿐이다). 그대로 두면 아래 마스킹이
 * **항상 무동작**이고, 자식의 스택트레이스에 앱키가 실리는 순간 그대로 화면과 로그로 나간다.
 */
const maskTargets: string[] = []

/**
 * 값으로 가리는 비밀(후보 AQ 규칙 8 · DL 이 KRX·DART 를 더해 6종 · GO 가 모의 키 2종 · GO-2 가 실전 보관 키 2종을 더해 10종). `.env` 경로와 `process.env` 경로가 **같은 목록**을
 * 본다 — 두 벌이면 한쪽만 늘어난다.
 * ⛔ `SUPABASE_ANON_KEY` 는 넣지 마라(공개값 · 웹 번들에 들어간다 · 가리면 진단만 어려워진다).
 * ⛔ 토큰 "형태" 를 정규식으로 추정해 지우지 마라 — 오탐이 진단 문구를 뭉개고 실패해도 아무도 모른다.
 */
const MASK_KEYS = [
  'KIS_APP_KEY',
  'KIS_APP_SECRET',
  // 후보 GO C5 — live `.env` 의 분봉 수집용 모의 키(L0 C5). 실전 키와 똑같이 가린다.
  'KIS_PAPER_APP_KEY',
  'KIS_PAPER_APP_SECRET',
  // 후보 GO-2 C1-6 — 실전 보관 벌(활성과 같은 값일 때가 많지만 쉬는 벌일 때는 활성 목록에 없다).
  'KIS_LIVE_APP_KEY',
  'KIS_LIVE_APP_SECRET',
  'TELEGRAM_BOT_TOKEN',
  'SUPABASE_SERVICE_ROLE_KEY',
  // 후보 DL(Q2) — 설정 화면이 이 두 키도 받게 되면서 더했다. DART 키는 쿼리스트링(`crtfc_key`)에 실린다(`K`).
  'KRX_API_KEY',
  'DART_API_KEY',
]

/**
 * 값 대조로 가린 자리의 라벨. **어느 키였는지 말하지 않는다** — 한 목록이라 키별 라벨은 봇 토큰에
 * `KIS 키` 가 붙는 식의 오해만 만든다. **공백·`/`·`@` 를 넣지 마라** — 값 대조 뒤에 도는 URL 규칙
 * `//[^/\s@]+@` 가 `//user:<라벨>@` 를 못 잡아 `user` 가 평문으로 남는다.
 */
const SECRET_MASK = '[비밀값마스킹]'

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
  for (const key of MASK_KEYS) {
    for (const v of valuesOf(text, key)) {
      // 짧은 값은 마스킹 대상에서 뺀다 — 플레이스홀더가 본문 곳곳을 오염시킨다.
      if (v.length >= 8 && !maskTargets.includes(v)) maskTargets.push(v)
    }
  }
}

/**
 * 화면·로그에 실리는 텍스트에서 자격증명·계좌번호를 지운다.
 * 실패 사유를 보여주자고 원격 URL의 토큰이나 계좌번호를 남길 수 없다.
 */
export function scrub(text: string): string {
  // **값 대조가 정규식보다 먼저다.** 정규식이 먼저 돌면 값의 일부를 바꿔 놓아 값 대조가 빗나간다 —
  // 봇 토큰 `123456789:AAH…` 는 숫자 규칙이 접두부만 지우고 `:AAH…` 35자를 평문으로 남긴다.
  // 영숫자 키·시크릿도 8자리 이상 숫자 연속을 품으면 같은 식으로 샌다.
  let out = text
  for (const v of maskTargets) out = out.split(v).join(SECRET_MASK)
  // 셸에서 내보낸 채 GUI를 띄운 경우도 함께 가린다. 자식의 `--env-file` 은 이미 있는 환경변수를
  // 덮지 않으므로, 그 경우 자식이 실제로 쓰는(= 출력에 실을 수 있는) 값은 `.env` 가 아니라 이쪽이다.
  for (const key of MASK_KEYS) {
    const v = process.env[key]
    if (v && v.length >= 8) out = out.split(v).join(SECRET_MASK)
  }
  return out
    .replace(/\/\/[^/\s@]+@/g, '//[자격증명 마스킹됨]@') // https://user:token@host/...
    .replace(/\d{8,}/g, '[숫자 마스킹됨]') // 계좌번호·주문번호류
}

/** @param lines 기본 상한을 넘겨야 하는 호출부용(재배치 요약은 종목별 내역이 본문이다). */
export function tail(text: string, lines: number = TAIL_LINES): string[] {
  return scrub(text)
    .split(/\r?\n/)
    .filter((l) => l.trim() !== '')
    .slice(-lines)
    .map((l) => (l.length > TAIL_LINE_MAX ? `${l.slice(0, TAIL_LINE_MAX)}…` : l))
}

/**
 * 상한을 넘으면 **앞을 버린다.** 앞을 남기면 `premarket.mjs`의 `PREMARKET_RESULT` 마커가
 * stdout 맨 끝에 있어서 하위 스크립트가 수다스러워지는 날 마커째 잘리고 — **성공한 브리핑이
 * `failed`로 뒤집힌다.** 같은 이유로 `tail()`이 보여줄 마지막 줄들도 사라진다.
 * (`slice`는 문자열 단위다. 멀티바이트 경계는 `run()` 의 `setEncoding` 이 이미 풀어서 넘긴다.)
 */
function capTail(buf: string, chunk: string): string {
  const next = buf + chunk
  return next.length > CAPTURE_MAX ? next.slice(next.length - CAPTURE_MAX) : next
}

/**
 * 자식 프로세스 1회 실행 후 출력 수집.
 *
 * 데몬 spawn과 달리 파이프를 쓴다(A-6 예외) — 단발성·수초 종료라 실패 사유를 UI에 실어야
 * 하고, 이 프로세스가 죽어도 자식이 EPIPE로 남을 시간이 없다.
 * `GIT_TERMINAL_PROMPT=0`: 자격증명 프롬프트가 뜨면 GUI에서는 아무도 답할 수 없어
 * 호출자가 영구히 멈춘다. timeout도 같은 이유의 2차 방어다.
 *
 * `log` 를 주면 출력 **전문**을 `logs/<name>-<KST날짜>.log` 에 append 한다(후보 AQ · 16KB 상한과
 * 무관 · 파일에 들어가는 모든 문자열은 `scrub` 을 지난다). `name` 은 호출부 리터럴이다 —
 * ⛔ `args` 에서 파생시키지 마라(다음에 더해지는 자식이 아무도 모르게 로깅 대상이 된다).
 * ⛔ `extraEnv` 는 기록하지 않는다(다음에 키가 하나 들어오는 날부터 조용히 샌다).
 * 로그를 못 열어도 자식은 그대로 돌고 반환값도 같다.
 *
 * 후보 DU(R6-3) 선택 인자 `opts` — 기존 호출부는 넘기지 않는다(동작 불변):
 *   `signal` 취소 = 자식 종료 → `code: null`(타임아웃과 같은 꼴 · 구분은 호출부가 자기 신호로 한다) ·
 *   `onStdout` 완성된 stdout 줄마다 1회 — **`scrub` 을 지난 문자열만** 넘긴다(화면 진행 표시용 · 마커 판독은 반환 `stdout` 원문으로).
 */
export function run(
  cmd: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
  extraEnv: Record<string, string> = {},
  log?: { dataRoot: string; name: string },
  opts: { signal?: AbortSignal; onStdout?: (line: string) => void } = {},
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const child = spawn(cmd, args, {
      cwd,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...extraEnv },
      windowsHide: true,
      timeout: timeoutMs,
      ...(opts.signal ? { signal: opts.signal } : {}),
    })
    let partial = ''
    // spawn 뒤에 연다 — 출력 이벤트는 비동기라 헤더가 먼저 들어가고, spawn 이 동기로 던지면 fd 가 안 샌다.
    const started = Date.now()
    const sink = log ? createLogSink(log.dataRoot, log.name, scrub) : null
    sink?.line(`===== ${new Date(started).toISOString()} START ${log?.name} =====`)
    sink?.line(`args: ${args.join(' ')}`)
    const toOut = sink?.feeder()
    const toErr = sink?.feeder()
    let stdout = ''
    let stderr = ''
    // 디코딩은 1회 — 같은 문자열이 화면 버퍼와 파일 양쪽으로 간다. 청크마다 `toString` 하면 청크 경계에
    // 걸친 한글(UTF-8 3바이트)이 U+FFFD 로 깨진다 — `setEncoding` 은 StringDecoder 로 남은 바이트를 넘겨 받는다.
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (s: string) => {
      stdout = capTail(stdout, s)
      toOut?.(s)
      if (opts.onStdout) {
        const lines = (partial + s).split(/\r?\n/)
        partial = (lines.pop() ?? '').slice(-TAIL_LINE_MAX * 4) // 개행 없는 거대 출력이 메모리를 무한히 잡지 않게
        for (const l of lines) if (l.trim() !== '') opts.onStdout(scrub(l))
      }
    })
    child.stderr.on('data', (s: string) => {
      stderr = capTail(stderr, s)
      toErr?.(s)
    })
    // 'error'와 'close'가 모두 올 수 있으나 Promise는 첫 resolve만 유효하다. 푸터도 한 번만 쓴다.
    let finished = false
    const finish = (code: number | null, note?: string) => {
      if (finished) return
      finished = true
      if (note !== undefined) sink?.line(note)
      // code=null 은 타임아웃 강제 종료(또는 spawn 실패)다 — "35분 배치가 왜 반토막 났나" 를 이 줄이 가른다.
      sink?.end(`===== ${new Date().toISOString()} END ${log?.name} code=${code} ms=${Date.now() - started} =====`)
    }
    child.on('error', (e) => {
      finish(null, `spawn error: ${e.message}`)
      done({ code: null, stdout, stderr: `${stderr}\n${e.message}` })
    })
    child.on('close', (code) => {
      finish(code)
      done({ code, stdout, stderr })
    })
  })
}
