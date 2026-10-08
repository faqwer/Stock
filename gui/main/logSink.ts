import { appendFileSync, createWriteStream, mkdirSync, readdirSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * `<STOCK_ROOT>/logs/` 의 경로·날짜·기록 싱크·보존 정리를 소유한다(후보 AQ).
 *
 * **왜 별도 파일인가.** `kstDate` 가 `daemonControl.ts` 안에 있으면 `childProc.ts` 가 그것을
 * 쓰려고 import 하는 순간 순환(daemonControl → childProc → daemonControl)이 되고, 복사하면
 * 날짜 함수가 두 벌이 된다. ⛔ `electron` 을 import 하지 마라 — 게이트가 `require` 로 직접 돌린다.
 * ⛔ `scrub` 을 여기로 옮기지 마라 — 마스킹의 소유자는 `childProc.ts` 하나이고 여기는 주입받는다.
 */

/** 줄바꿈 없이 이만큼 쌓이면 강제로 내보낸다 — 개행 없는 출력이 메모리를 무한히 먹지 않게. */
const PENDING_MAX = 64 * 1024

/** KST 기준 YYYY-MM-DD (en-CA 로캘이 그 형식을 낸다) */
export function kstDate(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d)
}

/** `logs/` 경로 리터럴의 유일한 소유자. */
export function logDir(dataRoot: string): string {
  return resolve(dataRoot, 'logs')
}

export function dailyLogPath(dataRoot: string, name: string, d?: Date): string {
  return resolve(logDir(dataRoot), `${name}-${kstDate(d)}.log`)
}

/**
 * 한 줄 append(후보 AL). 패키징 빌드의 main `console.error` 는 **어디에도 남지 않는다**(콘솔 미부착 ·
 * 리다이렉트 0건) — 남아야 하는 사실은 이 함수로 `logs/<이름>-<KST날짜>.log` 에 쓴다(`pruneLogs` 대상).
 * **실패는 삼킨다** — 로그가 알림·매매를 막지 않는다. ⛔ 마스킹을 여기서 하지 마라 — 호출부가 `scrub` 을 건다.
 */
export function appendLogLine(dataRoot: string, name: string, line: string): void {
  try {
    mkdirSync(logDir(dataRoot), { recursive: true })
    appendFileSync(dailyLogPath(dataRoot, name), `${new Date().toISOString()} ${line}\n`, 'utf8')
  } catch {
    // best-effort
  }
}

export interface LogSink {
  /** stdout·stderr 마다 하나씩 받는다 — 줄 버퍼가 스트림별이어야 두 스트림의 반쪽 줄이 섞이지 않는다. */
  feeder(): (s: string) => void
  /** 완전한 한 줄(헤더 등). 개행은 여기서 붙인다. */
  line(s: string): void
  /** 남은 반쪽 줄들을 내보내고 마지막 줄을 쓴 뒤 닫는다. 완료를 기다리지 않는다(best-effort). */
  end(lastLine: string): void
}

/**
 * append 전용 로그 싱크. **실패하면 `null`** — 로그를 못 쓴다고 배치를 막지 않는다(규칙 9 · `AJ` 승계).
 *
 * **줄 단위로 `scrubFn` 을 건다.** 청크 단위로 걸면 청크 경계에서 앱키가 쪼개진 날 평문이 파일에
 * 남는다(화면은 휘발이지만 파일은 영속이다). 마스킹 대상(키·계좌번호·URL 자격증명)은 줄바꿈을
 * 포함하지 않으므로 완전한 줄 묶음 단위면 안전하다.
 */
export function createLogSink(
  dataRoot: string,
  name: string,
  scrubFn: (s: string) => string,
): LogSink | null {
  let ws: ReturnType<typeof createWriteStream>
  try {
    mkdirSync(logDir(dataRoot), { recursive: true })
    // 'a' — 같은 날 재실행(09:03 자동 → 09:09 수동)이 앞 실행의 증거를 덮지 않는다(§1.4).
    ws = createWriteStream(dailyLogPath(dataRoot, name), { flags: 'a', mode: 0o600 })
  } catch (e) {
    console.error(`[gui] 배치 로그(${name}) 열기 실패 — 로그 없이 진행:`, e instanceof Error ? e.message : e)
    return null
  }
  let dead = false
  // open 실패(권한 등)는 비동기로 여기 온다. 이후 쓰기는 버린다 — 자식은 계속 돈다.
  ws.on('error', (e) => {
    if (!dead) console.error(`[gui] 배치 로그(${name}) 쓰기 실패 — 이후 기록 생략:`, e.message)
    dead = true
  })
  const write = (text: string) => {
    // ponytail: backpressure 는 무시한다 — 배치 출력은 수 MB 이하라 스트림 내부 버퍼로 충분하다.
    if (!dead) ws.write(scrubFn(text))
  }
  const feeds: { pending: string; skipping: boolean }[] = []
  return {
    feeder() {
      const f = { pending: '', skipping: false }
      feeds.push(f)
      return (s: string) => {
        if (f.skipping) {
          // 생략 중인 공백 없는 덩어리의 나머지를 버린다 — 첫 공백부터 평소대로 받는다.
          const w = s.search(/\s/)
          if (w < 0) return
          f.skipping = false
          s = s.slice(w)
        }
        f.pending += s
        const i = f.pending.lastIndexOf('\n')
        if (i >= 0) {
          write(f.pending.slice(0, i + 1))
          f.pending = f.pending.slice(i + 1)
        }
        // 강제 flush 는 **원문**을 **공백 경계**에서 자르고, 앞은 가려서 쓰고 꼬리는 **원문 그대로** 남긴다.
        // ⛔ 가린 문자열을 자르고 가린 꼬리를 남기지 마라 — 필요한 성질은 멱등이 아니라 합성 안정성
        // `scrub(scrub(A)+B) = scrub(A+B)` 인데 성립하지 않는다: 봇 토큰 숫자 10자만 도착한 채 가리면
        // 숫자 규칙이 앞조각을 라벨로 바꿔 놓아, 이어 오는 `:AAH…` 에 값 대조가 빗나가 평문으로 샌다.
        // 공백 경계가 안전한 이유: 마스킹 대상(`.env` 값 · `\d{8,}` · `//[^/\s@]+@`)은 공백을 품지 않으므로
        // 어느 규칙도 공백을 걸쳐 잘리지 않는다 → `scrub(앞) + scrub(뒤) = scrub(앞+뒤)`.
        // 자름선이 공백 문자 바로 뒤라 서로게이트 쌍(이모지 등)도 가르지 않는다.
        // ponytail: `.env` 값에 공백이 들어 있으면 이 전제가 깨진다 — 키·토큰·계좌번호류라 그런 값은 없다.
        if (f.pending.length > PENDING_MAX) {
          const p = f.pending
          // 마지막 공백에서 자른다 — 도착 중인 비밀값은 그 뒤에만 있다. 꼬리는 `PENDING_MAX` 이하로 두어
          // 메모리를 PENDING_MAX + 청크 1개로 유계에 둔다.
          const lo = p.length - PENDING_MAX
          let cut = p.length - 1
          while (cut >= lo && !/\s/.test(p[cut])) cut--
          if (cut >= lo) {
            write(`${p.slice(0, cut + 1)}\n`)
            f.pending = p.slice(cut + 1)
          } else {
            // 공백 없이 `PENDING_MAX` 자를 넘는 덩어리다. 어디를 잘라도 그 안에 비밀값이
            // 걸칠 수 있고, 조각이 남는 쪽은 평문 누설이다 → **덩어리 전체를 생략한다**(과잉 마스킹 쪽).
            // ponytail: 공백 없는 64KB 초과 출력(압축 JSON 덤프 등)은 그 덩어리 내용을 잃는다 — 배치 출력에
            // 그런 줄은 없다. 생기면 출처 스크립트가 줄바꿈·공백을 내게 고친다(여기서 자름을 추측하지 않는다).
            while (cut >= 0 && !/\s/.test(p[cut])) cut--
            write(`${p.slice(0, cut + 1)}[공백 없는 긴 덩어리 생략 — 비밀값 경계를 보장할 수 없음]\n`)
            // 두 루프가 `cut` 뒤에 공백이 없음을 이미 확인했다 — 덩어리는 아직 안 끝났다. 공백이 올 때까지 버린다.
            f.pending = ''
            f.skipping = true
          }
        }
      }
    },
    line(s: string) {
      write(`${s}\n`)
    },
    end(lastLine: string) {
      for (const f of feeds) {
        if (f.pending !== '') write(`${f.pending}\n`)
        f.pending = ''
      }
      write(`${lastLine}\n`)
      dead = true
      ws.end()
    },
  }
}

// ---------------------------------------------------------------------------
// 보존 정리 (규칙 6)
// ---------------------------------------------------------------------------

/** 보존 일수. 리터럴의 소유자는 여기 하나다. */
export const LOG_RETENTION_DAYS = 30

/** 날짜가 이름에 박힌 로그만 대상이다 — `telegram.log`(누적)·`monthly-track/`(디렉터리)는 여기 안 맞는다. */
const DATED_LOG = /^[a-z][a-z0-9-]*-(\d{4})-(\d{2})-(\d{2})\.log$/

/**
 * `logs/` 최상위의 `<이름>-YYYY-MM-DD.log` 중 KST 오늘 − `days` 일보다 과거인 것만 지운다.
 *
 * **판정은 이름으로만 한다** — `mtime` 은 백업·복사가 바꾼다. 날짜가 달력에 없는 이름은 건너뛴다.
 * ⛔ 정규식을 넓히거나 재귀 삭제로 바꾸지 마라 — 발송 이력·월간 트랙 원장이 같은 디렉터리에 있다.
 */
export function pruneLogs(
  dataRoot: string,
  { days = LOG_RETENTION_DAYS, now = new Date() }: { days?: number; now?: Date } = {},
): void {
  const dir = logDir(dataRoot)
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return // logs/ 가 아직 없다 — 지울 것이 없다.
  }
  const cutoff = new Date(Date.parse(`${kstDate(now)}T00:00:00Z`) - days * 86_400_000)
    .toISOString()
    .slice(0, 10)
  for (const ent of entries) {
    if (!ent.isFile()) continue
    const m = DATED_LOG.exec(ent.name)
    if (!m) continue
    const ymd = `${m[1]}-${m[2]}-${m[3]}`
    const t = Date.parse(`${ymd}T00:00:00Z`)
    // 왕복 일치 — 2026-13-45·2026-02-30 같은 이름은 무엇이 들어 있는지 모르니 건드리지 않는다.
    if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== ymd) continue
    if (ymd >= cutoff) continue
    try {
      unlinkSync(resolve(dir, ent.name))
    } catch (e) {
      console.error(`[gui] 로그 정리 실패(${ent.name}):`, e instanceof Error ? e.message : e)
    }
  }
}
