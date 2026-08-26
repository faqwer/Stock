import { spawn } from 'node:child_process'

import { readEnvText, valuesOf } from './envFile'

/**
 * main 프로세스가 자식 스크립트를 1회 실행하고 출력을 거두는 공용 유틸.
 *
 * **마스킹 규칙이 두 벌이 되면 한쪽만 갱신되어 조용히 새는 경로가 생긴다.** 그래서
 * `scrub`·`tail`·`run`은 여기 하나뿐이고 `premarket.ts`·`settings.ts`·`index.ts`가
 * 이걸 함께 쓴다. 단계 2 S9에서 `webPush.ts`를 폐기하며 그 안에 있던 이 함수들을
 * 꺼내 온 것이다(백로그 후보 O-4가 지적한 중복 — 소유자가 사라지며 자연히 해소됐다).
 */

const CAPTURE_MAX = 16_000 // 파이프로 받는다(A-6 예외: 단발성·수초 종료). 상한을 둔다
const TAIL_LINES = 12
const TAIL_LINE_MAX = 300

/**
 * 마스킹 대상 KIS 키 — `.env`에서 **값만** 읽어 둔다. 이 배열은 모듈 밖으로 나가지 않는다.
 *
 * **왜 `process.env`로는 안 되는가.** Electron main은 `--env-file` 없이 뜨므로 KIS 키가
 * 자기 `process.env`에 없다(키를 아는 것은 spawn된 자식뿐이다). 그대로 두면 아래 마스킹이
 * **항상 무동작**이고, 자식의 스택트레이스에 앱키가 실리는 순간 그대로 화면과 로그로 나간다.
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

/**
 * 화면·로그에 실리는 텍스트에서 자격증명·계좌번호를 지운다.
 * 실패 사유를 보여주자고 원격 URL의 토큰이나 계좌번호를 남길 수 없다.
 */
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
 * (chunk 경계에서 UTF-8 멀티바이트가 쪼개지는 문제는 종전과 같다. `slice`는 문자열 단위다.)
 */
function capTail(buf: string, chunk: Buffer): string {
  const next = buf + chunk.toString('utf8')
  return next.length > CAPTURE_MAX ? next.slice(next.length - CAPTURE_MAX) : next
}

/**
 * 자식 프로세스 1회 실행 후 출력 수집.
 *
 * 데몬 spawn과 달리 파이프를 쓴다(A-6 예외) — 단발성·수초 종료라 실패 사유를 UI에 실어야
 * 하고, 이 프로세스가 죽어도 자식이 EPIPE로 남을 시간이 없다.
 * `GIT_TERMINAL_PROMPT=0`: 자격증명 프롬프트가 뜨면 GUI에서는 아무도 답할 수 없어
 * 호출자가 영구히 멈춘다. timeout도 같은 이유의 2차 방어다.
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
      stdout = capTail(stdout, d)
    })
    child.stderr.on('data', (d: Buffer) => {
      stderr = capTail(stderr, d)
    })
    // 'error'와 'close'가 모두 올 수 있으나 Promise는 첫 resolve만 유효하다.
    child.on('error', (e) => done({ code: null, stdout, stderr: `${stderr}\n${e.message}` }))
    child.on('close', (code) => done({ code, stdout, stderr }))
  })
}
