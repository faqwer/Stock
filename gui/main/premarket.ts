import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

import { ipcMain } from 'electron'

import type { Roots } from './config'
import { daemonRunning, setPremarketProbe } from './daemonControl'
import { BASE_URL_BY_MODE } from './envFile'
import { run, scrub, tail } from './childProc'
import { dueTrigger, loadCalendar, type CalendarApi } from './schedule'

/**
 * 장전 브리핑 트리거 (IPC `premarket:run` / `premarket:status`).
 *
 * **판정 로직은 여기 없다.** `scripts/premarket.mjs`를 spawn하는 얇은 껍데기다 — GUI가
 * "DOWNTREND면 건너뛴다" 같은 규칙을 알면 규칙이 TypeScript와 Node 양쪽에 생겨 갈라진다
 * (§1 A-5′). spawn하는 프로세스도 **하나**다.
 *
 * **state/에 쓰지 않는다**(A-5′). 여기서 하는 파일 접근은 오늘자 계획 존재 확인(읽기)뿐이고,
 * 쓰기는 전부 spawn된 스크립트가 `state.writeJSON`(임시파일 → rename)으로 한다.
 *
 * **데몬 기동은 여기서 하지 않는다.** 계획 생성(주문 없음)과 데몬 기동(주문 있음)의 경계가
 * 인간 관문이다(§3.1). `daemon:start` 자동 트리거는 만들지 않는다.
 */

// 채널명은 preload가 단일 출처다. 값 import는 금지(main이 preload를 실행하면 크래시).
const CHANNELS: Pick<typeof import('./preload').CHANNELS, 'premarketRun' | 'premarketStatus'> = {
  premarketRun: 'premarket:run',
  premarketStatus: 'premarket:status',
}

/** KIS 초당 1건 제한 탓에 100건 안팎을 순차 조회한다(실측 약 2분). 기본 2분으로는 부족하다. */
const PREMARKET_TIMEOUT_MS = 600_000
const TRIGGER_POLL_MS = 20_000

/**
 * 자동 트리거 시각(§8 결정 6 — 08:30). 거래일만, 소급 실행 없음.
 *
 * ⚠️ **08:30 자동 실행은 기본 비활성이다.** 며칠 수동 버튼으로 결과를 확인한 뒤 켠다.
 * 켜는 법: 아래 `AUTO_TRIGGER_ENABLED`를 `true`로 바꾸고 `npm --prefix gui run build:main`
 * 후 앱 재시작. 끄고 켜는 데 코드 변경이 필요한 것은 의도다 — 무인 실행을 늘리는 결정은
 * 설정 파일 한 줄이 아니라 커밋으로 남아야 한다.
 */
const AUTO_TRIGGER_TIMES: readonly string[] = ['08:30']
// 타입을 boolean으로 명시한다(리터럴 false로 좁혀지면 아래 분기가 죽은 코드로 보인다).
const AUTO_TRIGGER_ENABLED: boolean = false

/** `scripts/premarket.mjs`가 stdout 마지막에 남기는 결과 줄의 접두어. */
const RESULT_MARKER = 'PREMARKET_RESULT'

export type PremarketResult = 'done' | 'failed' | 'busy' | 'blocked'

export interface PremarketResponse {
  ok: boolean
  result: PremarketResult
  at?: string
  /** 실패 시 어느 단계에서 멈췄는지(스크립트가 알려준 값). */
  stage?: string
  regime?: string
  candidateCount?: number
  /** 게이트에 걸려 빠진 종목 수. 후보 0건이 정상인지 아닌지를 화면에서 가르는 근거다. */
  skippedCount?: number
  totalBudgetKRW?: number
  exitCode?: number | null
  stderrTail?: string[]
  reason?: string
}

export interface PremarketStatus {
  running: boolean
  lastRunAt: string | null
  lastResult: PremarketResponse | null
  todayPlanExists: boolean
  /** 거래일인데 오늘 계획이 없다 — 앱이 꺼져 있어 자동 트리거를 놓친 경우가 여기 잡힌다. */
  staleToday: boolean
}

// ---------------------------------------------------------------------------
// 모듈 상태 (앱 수명과 같다)
// ---------------------------------------------------------------------------
/** 동시 실행 가드. 첫 await 이전에 동기적으로 세운다(W-6과 같은 패턴). */
let running = false
let lastRunAt: string | null = null
let lastResult: PremarketResponse | null = null
/** 자동 트리거 중복 발화 방지 키(`YYYY-MM-DD HH:MM`). */
let lastFired: string | null = null

// ---------------------------------------------------------------------------
// 실행
// ---------------------------------------------------------------------------

function todayPlanPath(dataRoot: string, cal: CalendarApi): string {
  return resolve(dataRoot, 'state', `plan-${cal.kstParts(new Date()).isoDate}.json`)
}

/**
 * 오늘의 첫 자동 트리거 시각이 지났는가.
 *
 * 이게 없으면 거래일 00:00부터 "오늘 계획 없음" 경고가 뜬다 — **08:30 전에 계획이 없는 것은
 * 정상이다.** 매일 아침 켤 때마다 거짓 경고를 보면 진짜 경고를 무시하게 된다.
 */
function triggerTimePassed(cal: CalendarApi, now: Date): boolean {
  const [h, m] = (AUTO_TRIGGER_TIMES[0] ?? '08:30').split(':').map(Number)
  const { hh, mm } = cal.kstParts(now)
  return hh * 60 + mm >= h * 60 + m
}

/** 스크립트가 준 결과 줄을 읽는다. 자기 프로세스의 출력이라도 형식을 검증하고 마스킹한다. */
function parseResult(stdout: string): Partial<PremarketResponse> {
  const line = stdout
    .split(/\r?\n/)
    .reverse()
    .find((l) => l.startsWith(RESULT_MARKER))
  if (!line) return {}
  let o: unknown
  try {
    o = JSON.parse(line.slice(RESULT_MARKER.length))
  } catch {
    return {}
  }
  if (!o || typeof o !== 'object') return {}
  const r = o as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' ? scrub(v) : undefined)
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
  return {
    ok: r.ok === true,
    stage: str(r.stage),
    regime: str(r.regime),
    candidateCount: num(r.candidateCount),
    skippedCount: num(r.skippedCount),
    totalBudgetKRW: num(r.totalBudgetKRW),
    reason: str(r.reason),
  }
}

export async function runPremarket(roots: Roots): Promise<PremarketResponse> {
  // 두 가드 모두 첫 await 이전에 동기적으로 돈다 — 사이에 다른 요청이 끼어들 틈이 없다.
  if (running) return { ok: false, result: 'busy' }
  // 데몬은 틱마다 계획·국면 파일을 다시 읽는다. 가동 중에 갈아치우면 장중에 진입 판정과
  // 손절폭이 바뀐다(§3.2). 모드를 가리지 않고 막는다.
  if (daemonRunning(roots.data)) {
    return {
      ok: false,
      result: 'blocked',
      reason: '데몬이 가동 중입니다. 정지 후 장전 브리핑을 실행하십시오.',
    }
  }
  running = true
  try {
    const r = await run(
      process.execPath,
      [
        `--env-file=${resolve(roots.data, '.env')}`,
        resolve(roots.repo, 'scripts', 'premarket.mjs'),
      ],
      roots.repo,
      PREMARKET_TIMEOUT_MS,
      // process.execPath는 electron.exe다. ELECTRON_RUN_AS_NODE가 없으면 자식이 두 번째
      // 앱으로 뜬다. STOCK_ROOT를 빠뜨리면 계획이 다른 폴더의 state/에 쓰여 데몬이 못 읽는다.
      // 모드·주소는 데몬 spawn과 같은 값으로 못 박는다 — 이 파이프라인은 KIS 시세를 부르고
      // 그 값으로 진입가·손절선을 정한다. 셸에 실전 값이 export돼 있으면 실계좌 세션이 열린다.
      {
        ELECTRON_RUN_AS_NODE: '1',
        STOCK_ROOT: roots.data,
        TRADING_MODE: 'paper',
        KIS_BASE_URL: BASE_URL_BY_MODE.paper,
      },
    )
    const summary = parseResult(r.stdout)
    const at = new Date().toISOString()
    const res: PremarketResponse =
      r.code === 0 && summary.ok === true
        ? { ok: true, result: 'done', at, ...summary }
        : {
            ok: false,
            result: 'failed',
            at,
            stage: summary.stage,
            regime: summary.regime,
            reason: summary.reason,
            exitCode: r.code,
            // **stdout이 아니라 stderr가 뒤에 온다.** tail은 마지막 N줄만 남기는데, 하위
            // 스크립트의 성공 로그와 PREMARKET_RESULT 줄이 stdout을 채우고 있어 순서가
            // 반대면 정작 실패 사유(검증 오류 목록 등)가 화면에서 밀려난다.
            stderrTail: tail(`${r.stdout}\n${r.stderr}`),
          }
    // 실패도 반드시 기록한다 — 조용한 실패가 "오늘은 후보가 없었나 보다"로 읽히면 안 된다.
    lastRunAt = at
    lastResult = res
    return res
  } finally {
    running = false
  }
}

// ---------------------------------------------------------------------------
// 등록
// ---------------------------------------------------------------------------
export async function registerPremarket(roots: Roots): Promise<void> {
  // 휴장일 판정은 engine/calendar.mjs 하나뿐이다(schedule.ts의 loadCalendar가 그것만 읽는다).
  const cal = await loadCalendar(roots.repo)

  // 브리핑이 도는 동안 데몬 기동을 막는다(역방향 가드). 이쪽 `running`이 유일한 출처다.
  setPremarketProbe(() => running)

  ipcMain.handle(CHANNELS.premarketRun, () => runPremarket(roots))

  ipcMain.handle(CHANNELS.premarketStatus, (): PremarketStatus => {
    const planExists = existsSync(todayPlanPath(roots.data, cal))
    return {
      running,
      lastRunAt,
      lastResult,
      todayPlanExists: planExists,
      staleToday:
        cal.isTradingDay(new Date()) && triggerTimePassed(cal, new Date()) && !planExists,
    }
  })

  // 자동 트리거는 기본 비활성이다(위 상수 주석). 꺼져 있으면 타이머 자체를 걸지 않는다.
  if (!AUTO_TRIGGER_ENABLED) {
    console.log('[gui] 장전 브리핑 자동 트리거 비활성 — 수동 버튼으로만 실행됩니다.')
    return
  }
  setInterval(() => {
    const key = dueTrigger(cal, new Date(), lastFired, AUTO_TRIGGER_TIMES)
    if (!key) return
    // 발화 기록을 **먼저** 남긴다. 실행이 길어져도 다음 폴링이 같은 슬롯을 다시 쏘지 않는다.
    lastFired = key
    // 자동 실행만 오늘자 계획이 있으면 건너뛴다. 수동 버튼은 사용자가 명시적으로 누른 것이라
    // 재실행을 허용한다(§3.2).
    if (existsSync(todayPlanPath(roots.data, cal))) {
      console.log(`[gui] 장전 브리핑 ${key} 건너뜀 — 오늘 계획이 이미 있습니다.`)
      return
    }
    void runPremarket(roots).then((r) => {
      console.log(
        `[gui] 장전 브리핑 ${key} → ${r.result}` +
          `${r.regime ? ` (${r.regime}, 후보 ${r.candidateCount ?? '?'}종목)` : ''}` +
          `${r.reason ? ` (${r.reason})` : ''}`,
      )
    })
  }, TRIGGER_POLL_MS)
}
