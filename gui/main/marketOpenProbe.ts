import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import type { Roots } from './config'
import { run } from './childProc'
// 텔레그램 발송 훅 재사용(사본 금지 · 브리핑 자동 경로와 같은 이유). ⛔ 데몬 제어 호출로 넓히지 마라.
import { armAutoStartToday, AUTO_START_DEFER_DEADLINE_MIN, kisChildEnv, sendAutoStartNotification } from './daemonControl'
import {
  AUTO_TRIGGER_ENABLED,
  BLOCKED_CAUSE,
  PREMARKET_MAX_MINUTES,
  runPremarket,
  STAGE_TIMES,
  timePassed,
  type PremarketResponse,
} from './premarket'
import { loadCalendar, type ProbeCalendarApi } from './schedule'

/**
 * 달력 오판 확인 (후보 `AW-1` · 스펙 §4 R3·R4).
 *
 * 달력(`HOLIDAYS`)이 휴장이라는 **평일**의 정규장 개시 직후, 2단계 시각 전에 확인 CLI
 * (`scripts/market-open-probe.mjs`)를 하루 1회 spawn 한다. 대표 종목 누적거래량이 두 조회 사이에
 * 늘었으면(OPEN) 그날 하루만 개장일로 취급한다 — 이 main 프로세스의 env 에 오버라이드를 심으면
 * 달력을 import 한 GUI 판정과 GUI 가 띄우는 모든 자식(브리핑·데몬·장후 패스)이 함께 따라온다.
 *
 * **같은 문 원칙(§2.4):** 여기서 데몬을 켜지 않는다. 브리핑은 기존 실행 함수(AH 게이트가 실행
 * 직전에 재판정)로 부르고, 데몬은 **자동 START 를 1회 무장**만 한다(BG-3 규칙 38 · `armAutoStartToday`
 * → 자동 START 지연 경로가 게이트·브리핑 지연·상한·기동 확인을 그대로 판정한다). 자동 START 슬롯은
 * 개장 전이라 확인 창보다 항상 앞이고, 슬롯에 맡기면 그날 데몬이 뜨지 않는다.
 *
 * ⛔ 시세를 직접 조회하지 않는다(limiter 가 프로세스 단위라 데몬과 공유 불가) — CLI 가 한다.
 * ⛔ 시각 리터럴을 만들지 않는다 — 창·기동 판정은 전부 기존 상수에서 파생한다.
 */

/** 폴링 주기 — 다른 아침 타이머(20초)와 같은 해상도. */
const PROBE_POLL_MS = 20_000
/**
 * CLI 타임아웃 = `VOLUME_CHANGE_INTERVAL_MS`(120초 · `engine/sessionWatch.mjs`) + 60초 여유.
 * main 은 CommonJS 라 엔진 ESM 상수를 동기로 읽을 수 없어 파생식을 적고 게이트(G-AW1 ⓒ′)가
 * 두 값의 동일성을 잰다.
 */
export const PROBE_TIMEOUT_MS = 120_000 + 60_000
const MARKER = 'MARKET_OPEN_PROBE'

/** 오늘 확인을 이미 시작했는가(날짜 래치 — 창 안 재발화 방지). */
let lastProbeDate: string | null = null
/** CLI 가 도는 중인가(약 2분 · 다음 폴링이 겹치지 않게). */
let probing = false

const hhmmOf = (cal: ProbeCalendarApi, d: Date): string => {
  const { hh, mm } = cal.kstParts(d)
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

/**
 * 확인 창인가 — 달력 휴장 평일 · 시계상 정규장 · 2단계 시각 전 · 오늘 아직 안 함.
 *
 * ⛔ 휴장 술어를 `!isTradingDay` 로 바꾸지 마라 — 주말에 발화하고, 오버라이드를 심은 뒤에는
 *    거래일이 되어 술어가 뒤집힌다(재수화가 창을 닫아 버린다). `isListedHoliday` 는 오버라이드를
 *    보지 않는다.
 * ⛔ 창의 끝을 늦추지 마라 — 판정은 시작 + 2분 뒤에 나오므로 늦게 시작하면 브리핑이 2단계 슬롯·
 *    지연 상한과 비결정적으로 경합한다(§2.3).
 */
export function probeDue(cal: ProbeCalendarApi, now: Date, firedDate: string | null): boolean {
  return (
    cal.isListedHoliday(now) &&
    cal.sessionPhaseByClock(now) === 'REGULAR' &&
    !timePassed(cal, now, STAGE_TIMES[1]) &&
    firedDate !== cal.kstParts(now).isoDate
  )
}

export type WakeDecision = 'WAKE' | 'TOO_LATE' | 'AUTO_OFF'

/**
 * OPEN 판정 뒤 브리핑을 깨울 것인가. `minutesOfDay` 는 **판정(마커 수신) 시각**이다.
 *
 * ⓑ 브리핑 타임아웃 상한을 더해 지연 상한을 넘으면 늦었다 — 브리핑이 지연 사유로 남은 채
 *    상한에 닿으면 그날 데몬이 뜨지 않는다. 이 식이 참이면 브리핑은 반드시 상한 전에 끝난다.
 *
 * ⛔ 옛 ⓐ(*"자동 START 슬롯 이후면 늦었다"*)를 되살리지 마라 (BG-3 규칙 38) — 자동 START 슬롯은 확인 창보다
 *    항상 앞이라 **늘 TOO_LATE** 가 된다. 무장은 OPEN 이면 갈래와 무관하게 한다(`tickMarketOpenProbe`).
 */
export function wakeDecision(i: {
  minutesOfDay: number
  deferDeadlineMin: number
  premarketMaxMin: number
  autoTriggerEnabled: boolean
}): WakeDecision {
  if (!i.autoTriggerEnabled) return 'AUTO_OFF'
  if (i.minutesOfDay + i.premarketMaxMin > i.deferDeadlineMin) return 'TOO_LATE'
  return 'WAKE'
}

/** 기록 파일 → 오늘의 오버라이드 값. 오늘 날짜의 OPEN 만 인정한다(어제 기록·손상값 → null). */
export function overrideFromRecord(rec: unknown, today: string): string | null {
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return null
  const r = rec as Record<string, unknown>
  return r.date === today && r.verdict === 'OPEN' ? today : null
}

const recordPath = (dataRoot: string, date: string) =>
  resolve(dataRoot, 'state', `market-open-probe-${date}.json`)

/** 판독 실패·부재는 `undefined` — 존재 여부와 내용을 함께 돌려준다. */
function readRecord(dataRoot: string, date: string): { exists: boolean; rec: unknown } {
  let raw: string
  try {
    raw = readFileSync(recordPath(dataRoot, date), 'utf8')
  } catch (e) {
    return { exists: (e as NodeJS.ErrnoException)?.code !== 'ENOENT', rec: undefined }
  }
  try {
    return { exists: true, rec: JSON.parse(raw) }
  } catch {
    return { exists: true, rec: undefined }
  }
}

/** 재시작 뒤에도 오늘의 개장 취급을 잇는다(멱등). 판독 실패 = 오버라이드 없음. */
function rehydrate(roots: Roots, cal: ProbeCalendarApi, now: Date): void {
  const today = cal.kstParts(now).isoDate
  const v = overrideFromRecord(readRecord(roots.data, today).rec, today)
  if (v) process.env[cal.openOverrideEnv] = v
}

interface ProbeMarker {
  verdict: string
  date?: unknown
  ticker?: unknown
  volume1?: unknown
  volume2?: unknown
  intervalMs?: unknown
  recorded?: unknown
  checkedAt?: unknown
}

/** 마지막 마커 줄을 읽는다. 형식이 어긋나면 `null`(= 판정 미지). */
function parseMarker(stdout: string): ProbeMarker | null {
  const line = stdout
    .split(/\r?\n/)
    .reverse()
    .find((l) => l.startsWith(MARKER))
  if (!line) return null
  try {
    const o = JSON.parse(line.slice(MARKER.length)) as unknown
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null
    const m = o as ProbeMarker
    return typeof m.verdict === 'string' ? m : null
  } catch {
    return null
  }
}

export interface ProbeDeps {
  run: typeof run
  notify: (roots: Roots, text: string) => Promise<void>
  runPremarket: typeof runPremarket
  /** 오늘 자동 START 1회 무장(BG-3 규칙 38) — 소유자는 `daemonControl.ts::armAutoStartToday`. */
  armAutoStart: (cal: ProbeCalendarApi, now: Date) => boolean
  clock: () => Date
}

/**
 * KIS 자식 실행 — 모드·주소는 `.env` 파생 정합 쌍(L0 C4-3 · `kisChildEnv`). 파생 실패면 spawn 0 · 비0 종료로 접어
 * 기존 "판정 미지 → 알림·기동 없음" 경로를 탄다(새 알림 경로 0). 그날 START 도 같은 원천으로 막히므로 갈라지지 않는다.
 */
const runKisChild: typeof run = (cmd, args, cwd, timeoutMs, extraEnv = {}, log, opts) => {
  const dataRoot = log?.dataRoot ?? extraEnv.STOCK_ROOT
  const trading = dataRoot ? kisChildEnv(dataRoot) : null
  if (!trading?.ok) {
    const why = trading ? `${trading.reason} — ${trading.detail}` : '데이터 루트 미지정'
    console.log(`[gui] 달력 오판 확인 실행 안 함 — ${why}`)
    return Promise.resolve({ code: null, stdout: '', stderr: why })
  }
  return run(cmd, args, cwd, timeoutMs, { ...extraEnv, ...trading.env }, log, opts)
}

const PROD_DEPS: ProbeDeps = {
  run: runKisChild,
  notify: sendAutoStartNotification,
  runPremarket,
  armAutoStart: armAutoStartToday,
  clock: () => new Date(),
}

export type ProbeOutcome =
  | 'busy'
  | 'skipped'
  | 'already-done'
  | 'unknown'
  | 'open-woken'
  | 'open-too-late'
  | 'open-auto-off'
  | string // CLI 가 돌려준 OPEN 외 판정(CLOSED·UNKNOWN·SKIPPED_DAEMON·NOT_IN_SESSION)

const numText = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('ko-KR') : '?')

function alertText(cal: ProbeCalendarApi, today: string, m: ProbeMarker, d: WakeDecision): string {
  const at = typeof m.checkedAt === 'string' && !Number.isNaN(new Date(m.checkedAt).getTime())
    ? hhmmOf(cal, new Date(m.checkedAt))
    : '?'
  const minutes = typeof m.intervalMs === 'number' && Number.isFinite(m.intervalMs) ? m.intervalMs / 60_000 : '?'
  const ticker = typeof m.ticker === 'string' ? m.ticker : '?'
  const action =
    d === 'WAKE'
      ? '장전 브리핑(1·2단계)을 지금 실행하고 데몬 자동 START 를 오늘 1회 예약합니다(브리핑이 끝나면 기동 판정 · 결과는 이어지는 알림으로 옵니다 · 데몬이 이미 가동 중이면 알림 없음).'
      : d === 'TOO_LATE'
        ? '브리핑 자동 실행 시각이 지나 브리핑은 하지 않습니다. 데몬 자동 START 는 오늘 1회 예약합니다 — 보유 종목 손절 감시용 · 결과는 이어지는 알림으로 옵니다(데몬이 이미 가동 중이면 알림 없음).'
        : '브리핑 자동 실행이 꺼져 있어 브리핑은 하지 않습니다. 데몬 자동 START 는 오늘 1회 예약합니다 — 보유 종목 손절 감시용 · 결과는 이어지는 알림으로 옵니다(데몬이 이미 가동 중이면 알림 없음).'
  // 후보 BK — 첫 줄은 무엇만(날짜·근거는 아래로) · 리포 상대 경로는 행동 줄(→)에서만(§4.3).
  return (
    `🚨 달력 오판 — 휴장일인데 장이 열렸습니다\n` +
    `오늘(${today})을 개장일로 취급합니다(자정에 자동 소멸 · GUI 밖 명령줄 실행에는 적용되지 않습니다).\n` +
    `${action}\n` +
    `→ engine/calendar.mjs 의 HOLIDAYS 에서 ${today} 를 지우세요(다음 실행부터 달력이 바로잡힙니다)` +
    (m.recorded === true ? '' : '\n⚠️ 판정 기록을 저장하지 못했습니다 — GUI 를 재시작하면 오늘의 개장 취급이 사라집니다.') +
    `\n\n근거 ${ticker} 누적거래량 ${numText(m.volume1)} → ${numText(m.volume2)} (${minutes}분 사이 증가 · ${at} 판정)`
  )
}

/**
 * 1회 판정 + 실행. 폴링 타이머가 부른다. 순서(⛔ 바꾸지 마라 · 스펙 R3):
 *   0) 재수화  1) 실행 중이면 busy  2) 창 밖이면 skipped  3) 날짜 래치를 **먼저**
 *   4) 오늘 기록이 있으면 already-done  5) CLI spawn  6) OPEN 이 아니면 알림 0건
 *   7) OPEN: env 대입 → 기동 판정 → (WAKE) 브리핑 호출 → 자동 START 무장(세 갈래 모두) — **사이에 await 없음**
 *      (2단계 슬롯이 끼어들 틈을 없앤다 · 브리핑의 실행 중 플래그가 첫 await 전에 서서 무장된
 *      자동 START 는 브리핑이 끝날 때까지 지연된다)
 *   8) 경보 1건  9) 브리핑 결과가 차단·중복·무마커 실패면 후속 1건
 */
export async function tickMarketOpenProbe(
  roots: Roots,
  cal: ProbeCalendarApi,
  now: Date = new Date(),
  deps: ProbeDeps = PROD_DEPS,
): Promise<ProbeOutcome> {
  const today = cal.kstParts(now).isoDate
  rehydrate(roots, cal, now)
  if (probing) return 'busy'
  if (!probeDue(cal, now, lastProbeDate)) return 'skipped'
  // 래치를 먼저 — CLI 가 실패해도 오늘 다시 부르지 않는다(재시도 금지 · 비용 승인 범위 하루 2건).
  lastProbeDate = today
  if (readRecord(roots.data, today).exists) return 'already-done'

  let r: { code: number | null; stdout: string; stderr: string }
  probing = true
  try {
    r = await deps.run(
      process.execPath,
      [`--env-file=${resolve(roots.data, '.env')}`, resolve(roots.repo, 'scripts', 'market-open-probe.mjs')],
      roots.repo,
      PROBE_TIMEOUT_MS,
      // 모드·주소는 `deps.run`(프로덕션 = `runKisChild`)이 `.env` 파생 정합 쌍으로 얹는다 — 브리핑 spawn 과 같은 원천.
      {
        ELECTRON_RUN_AS_NODE: '1',
        STOCK_ROOT: roots.data,
      },
      { dataRoot: roots.data, name: 'market-open-probe' },
    )
  } finally {
    probing = false
  }

  const m = r.code === 0 ? parseMarker(r.stdout) : null
  // 날짜가 어긋난 마커도 미지로 접는다 — 어제 날짜의 OPEN 으로 오늘을 열지 않는다.
  if (!m || m.date !== today) {
    console.log(`[gui] 달력 오판 확인 ${today} → 판정 미지(종료 코드 ${r.code ?? '없음'}) — 알림·기동 없음`)
    return 'unknown'
  }
  if (m.verdict !== 'OPEN') {
    // CLOSED·UNKNOWN·SKIPPED_DAEMON·NOT_IN_SESSION — 정상 휴장이거나 확인 실패. 알림 0건(사용자 판정).
    console.log(`[gui] 달력 오판 확인 ${today} → ${m.verdict} — 알림·기동 없음`)
    return m.verdict
  }

  process.env[cal.openOverrideEnv] = today
  const t = cal.kstParts(deps.clock())
  const d = wakeDecision({
    minutesOfDay: t.hh * 60 + t.mm,
    deferDeadlineMin: AUTO_START_DEFER_DEADLINE_MIN,
    premarketMaxMin: PREMARKET_MAX_MINUTES,
    autoTriggerEnabled: AUTO_TRIGGER_ENABLED,
  })
  const brief: Promise<PremarketResponse | null> | null =
    d === 'WAKE' ? deps.runPremarket(roots, cal, null).catch(() => null) : null
  // BG-3 규칙 38 — OPEN 이면 갈래(WAKE·TOO_LATE·AUTO_OFF)와 무관하게 오늘 자동 START 를 1회 무장한다.
  //   브리핑은 WAKE 만 돌리지만 보유 감시는 브리핑과 별개다 — 무장이 없으면 그날 데몬이 뜨지 않는다(손절 감시 0).
  //   브리핑이 없는 갈래는 지연 사유가 없어 다음 폴링에 바로 기동된다. ⛔ `AUTO_TRIGGER_ENABLED` 에 묶지 마라
  //   (`daemonControl.ts` 자동 START 시각 조항). 브리핑 호출 **뒤**라 WAKE 의 첫 지연 판정이 실행 중 플래그를 본다.
  deps.armAutoStart(cal, now)
  console.log(`[gui] 🚨 달력 오판 확인 ${today} → OPEN — 오늘을 개장일로 취급 · ${d}`)

  // 알림 실패가 판정·기동을 바꾸지 않는다(best-effort).
  try {
    await deps.notify(roots, alertText(cal, today, m, d))
  } catch (e) {
    console.error('[gui] 달력 오판 경보 발송 실패:', e instanceof Error ? e.message : e)
  }

  if (brief) {
    const res = await brief
    const cause =
      res === null
        ? '스크립트가 결과를 남기지 못하고 종료'
        : res.result === 'blocked'
          ? `차단 — ${res.gateCode ? BLOCKED_CAUSE[res.gateCode] : '차단 사유를 확인하지 못했습니다'}`
          : res.result === 'busy'
            ? '이미 실행 중'
            : res.result === 'failed' && res.resultLineSeen !== true
              ? '스크립트가 결과를 남기지 못하고 종료'
              : null
    console.log(`[gui] 달력 오판일 장전 브리핑 → ${res?.result ?? '예외'}`)
    if (cause) {
      // ⛔ 기동 약속·정지 지시 금지 — 사실만 적는다(자동 브리핑 알림과 같은 규약).
      try {
        await deps.notify(
          roots,
          `⚠️ 달력 오판일 브리핑 이상 — 신규 진입 0 가능\n` +
            `보유 종목 손절 감시는 데몬 자동 START 결과를 따릅니다.\n` +
            `결과: ${cause}`,
        )
      } catch (e) {
        console.error('[gui] 달력 오판 후속 알림 발송 실패:', e instanceof Error ? e.message : e)
      }
    }
    return 'open-woken'
  }
  return d === 'TOO_LATE' ? 'open-too-late' : 'open-auto-off'
}

/** ⚠️ 데몬 제어 등록보다 **먼저** 부른다 — 재시작 직후 재수화가 다른 아침 판정보다 앞서야 한다. */
export async function registerMarketOpenProbe(roots: Roots): Promise<void> {
  const cal = await loadCalendar(roots.repo)
  rehydrate(roots, cal, new Date())
  setInterval(() => void tickMarketOpenProbe(roots, cal), PROBE_POLL_MS)
}
