import { execFile } from 'node:child_process'

import { ipcMain, powerMonitor, powerSaveBlocker } from 'electron'

import { readKeepAwakeDisabled, writeKeepAwakeDisabled, type Roots } from './config'
import { AUTO_START_DEFER_DEADLINE_MIN, sendAutoStartNotification } from './daemonControl'
import { POSTMARKET_DEADLINE_MIN, readPostmarketMarker } from './postmarket'
import { STAGE_TIMES } from './premarket'
import { loadCalendar, type CalendarApi } from './schedule'

/**
 * GUI 가 아침에 살아 있게 (후보 AY · [스펙](../../docs/archive/WORK-2026-10-08-ay-keep-awake.md)).
 *
 * 타이머의 주인이 GUI 다 — GUI 가 떠 있어도 PC 가 잠들면 08:00·08:55·09:03 이 발화하지 않는다.
 * 세 가지만 한다: ① 거래일 창 안에서 유휴 절전 방지 ② 아침 자동화 구간 절전 감지(알림·배지)
 * ③ Windows 업데이트 사용 시간 점검(읽기 전용 권고).
 *
 * ⛔ **매매 동작·아침 타이머를 바꾸지 않는다** — 기록·배지·알림뿐이다(소급 실행 없음 · 발화 경로는 `AX` 소유).
 * ⛔ 시각 리터럴을 만들지 마라 — 창은 `STAGE_TIMES`·`AUTO_START_DEFER_DEADLINE_MIN`·`POSTMARKET_DEADLINE_MIN` 에서 파생.
 */

// 채널명은 preload가 단일 출처다. 값 import는 금지(main이 preload를 실행하면 크래시).
const CHANNELS: Pick<typeof import('./preload').CHANNELS, 'keepAwakeStatus' | 'keepAwakeSet'> = {
  keepAwakeStatus: 'keep-awake:status',
  keepAwakeSet: 'keep-awake:set',
}

const POLL_MS = 20_000
/** 1단계 시작 전 여유(분). 창 시작 = `STAGE_TIMES[0]` − 이 값. */
const LEAD_MIN = 10

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

/** 창 시작(분 · KST). 등록 당시 08:20 은 1단계 08:30 시절 값이다 — 파생이라 1단계를 옮기면 따라간다. */
export const KEEP_AWAKE_START_MIN = minutesOf(STAGE_TIMES[0]) - LEAD_MIN

/**
 * 절전 방지가 걸려야 하는가 (스펙 §2-1 · 순수 함수).
 * 장후 마커가 오늘 날짜이고 `finishedAt` 이 있으면(패스 완료 또는 22:00 미실행 확정) 즉시 해제한다.
 * `finishedAt` 이 null 이면 패스가 도는 중이다 — 22:00 을 넘겨도 그날(자정)까지 유지한다
 * (최악 76분 패스가 22:00 을 넘길 수 있다 · 도중 유휴 절전 = 익일 손절선이 어제 값 · 리뷰 권고 2).
 */
export function shouldKeepAwake(
  cal: CalendarApi,
  now: Date,
  marker: { date: string; finishedAt: string | null } | null,
): boolean {
  if (!cal.isTradingDay(now)) return false
  const { hh, mm, isoDate } = cal.kstParts(now)
  const min = hh * 60 + mm
  if (min < KEEP_AWAKE_START_MIN) return false
  const todayMarker = marker?.date === isoDate ? marker : null
  if (todayMarker) return todayMarker.finishedAt === null
  return min < POSTMARKET_DEADLINE_MIN
}

/** KST 날짜 + 분 → epoch ms. */
function kstEpoch(isoDate: string, min: number): number {
  const hh = String(Math.floor(min / 60)).padStart(2, '0')
  const mm = String(min % 60).padStart(2, '0')
  return Date.parse(`${isoDate}T${hh}:${mm}:00+09:00`)
}

/** 절전 구간을 며칠까지 거슬러 볼지(긴 휴가 뒤 복귀에서 루프 상한). */
const MAX_SUSPEND_SCAN_DAYS = 14

/**
 * 절전 구간이 **어느 거래일의 아침 자동화 구간**과 겹쳤는가 (스펙 §2-3 · 순수 함수).
 * 구간 = [창 시작, 자동 START 지연 상한). 절전일~복귀일의 거래일을 전부 보고 **가장 최근** 겹친 날짜를
 * 돌려준다(없으면 null) — 복귀일만 보면 "금 08:30 절전 → 토 복귀" 가 0건이다(리뷰 권고 3).
 */
export function morningSuspendDate(cal: CalendarApi, suspendAt: Date, resumeAt: Date): string | null {
  const first = cal.kstParts(suspendAt).isoDate
  let day = cal.kstParts(resumeAt).isoDate
  for (let i = 0; i < MAX_SUSPEND_SCAN_DAYS && day >= first; i++) {
    const noon = new Date(kstEpoch(day, 12 * 60))
    if (cal.isTradingDay(noon)) {
      const from = kstEpoch(day, KEEP_AWAKE_START_MIN)
      const to = kstEpoch(day, AUTO_START_DEFER_DEADLINE_MIN)
      if (suspendAt.getTime() < to && resumeAt.getTime() > from) return day
    }
    day = cal.kstParts(new Date(noon.getTime() - 86_400_000)).isoDate
  }
  return null
}

export type ActiveHoursCheck =
  | { state: 'covered' | 'uncovered'; start: number; end: number; needStart: number; needEnd: number }
  | { state: 'unknown'; reason: string }
  | { state: 'unsupported' }

/** 덮어야 하는 시(時) 구간 [needStart, needEnd). */
export const ACTIVE_HOURS_NEED_START = Math.floor(KEEP_AWAKE_START_MIN / 60)
export const ACTIVE_HOURS_NEED_END = Math.ceil(POSTMARKET_DEADLINE_MIN / 60)

/**
 * `reg query` 출력에서 사용 시간을 읽어 분류한다 (스펙 §2-4 · 순수 함수).
 * ⛔ 미지를 "덮음" 으로 접지 마라 — 값 결측·범위 밖·시작=끝은 전부 `unknown`.
 */
export function classifyActiveHours(regOutput: string): ActiveHoursCheck {
  const read = (name: string): number | null => {
    const m = regOutput.match(new RegExp(`^\\s*${name}\\s+REG_DWORD\\s+0x([0-9a-f]+)\\s*$`, 'im'))
    return m ? parseInt(m[1], 16) : null
  }
  // 자동 조정(SmartActiveHoursState=1)이면 Windows 가 값을 스스로 바꾼다 — 지금 값으로 단정하지 않는다(리뷰 권고 6).
  if (read('SmartActiveHoursState') === 1) return { state: 'unknown', reason: '사용 시간 자동 조정이 켜져 있어 고정 구간을 확인할 수 없습니다' }
  const start = read('ActiveHoursStart')
  const end = read('ActiveHoursEnd')
  if (start === null || end === null) return { state: 'unknown', reason: '사용 시간 값을 찾지 못했습니다' }
  if (start > 23 || end > 23 || start === end) {
    return { state: 'unknown', reason: `사용 시간 값이 해석 불가입니다(${start}~${end})` }
  }
  const needStart = ACTIVE_HOURS_NEED_START
  const needEnd = ACTIVE_HOURS_NEED_END
  // start < end: [start, end) · start > end: 자정을 넘는다 = [start, 24) ∪ [0, end).
  const covered = start < end ? start <= needStart && end >= needEnd : start <= needStart || end >= needEnd
  return { state: covered ? 'covered' : 'uncovered', start, end, needStart, needEnd }
}

const ACTIVE_HOURS_KEY = 'HKLM\\SOFTWARE\\Microsoft\\WindowsUpdate\\UX\\Settings'

/** 읽기 전용(`reg query`). ⛔ `reg add` 금지. 실패는 `unknown`. */
function readActiveHours(): Promise<ActiveHoursCheck> {
  if (process.platform !== 'win32') return Promise.resolve({ state: 'unsupported' })
  return new Promise((resolve) => {
    execFile('reg', ['query', ACTIVE_HOURS_KEY], { timeout: 5_000, windowsHide: true }, (err, stdout) => {
      if (err) resolve({ state: 'unknown', reason: err.message })
      else resolve(classifyActiveHours(stdout))
    })
  })
}

/** 제어 탭 배지가 상태를 폴링하므로 `reg` spawn 을 10분 캐시한다(사용자가 바꾸면 늦어도 10분 뒤 반영). */
let activeHoursCache: { at: number; value: ActiveHoursCheck } | null = null
async function cachedActiveHours(): Promise<ActiveHoursCheck> {
  if (activeHoursCache && Date.now() - activeHoursCache.at < 600_000) return activeHoursCache.value
  const value = await readActiveHours()
  activeHoursCache = { at: Date.now(), value }
  return value
}

// ---------------------------------------------------------------------------
// 런타임 상태
// ---------------------------------------------------------------------------
let blockerId: number | null = null
let blockerError: string | null = null
let suspendAt: Date | null = null
/** 오늘 아침 절전 — 배지 원천. 날짜 래치를 겸한다(그날 알림 1건). */
let morningSuspend: { date: string; from: string; to: string } | null = null
/** 알림을 보낸 거래일(그날 1건 래치). */
let notifiedDate: string | null = null

function blockerActive(): boolean {
  return blockerId !== null && powerSaveBlocker.isStarted(blockerId)
}

/** 원하는 상태로 맞춘다. 켜려 했는데 되읽기가 아니면 오류를 남긴다(⛔ 조용히 삼키지 않는다). */
function applyBlocker(want: boolean): void {
  try {
    if (want && !blockerActive()) {
      // 되읽기가 false 였던 옛 id 는 먼저 놓는다(20초마다 id 가 쌓이지 않게 · 리뷰 권고 4).
      if (blockerId !== null) powerSaveBlocker.stop(blockerId)
      blockerId = powerSaveBlocker.start('prevent-app-suspension')
      blockerError = powerSaveBlocker.isStarted(blockerId) ? null : '절전 방지를 켰지만 OS 가 적용하지 않았습니다'
      if (!blockerError) console.log('[gui] 절전 방지 켬 (거래일 창)')
    } else if (!want) {
      if (blockerId !== null) {
        powerSaveBlocker.stop(blockerId)
        blockerId = null
        console.log('[gui] 절전 방지 해제 (창 밖 · 장후 패스 완료 · 또는 설정 꺼짐)')
      }
      blockerError = null // 창 밖에서 지난 실패를 계속 보이지 않는다
    }
  } catch (e) {
    blockerError = e instanceof Error ? e.message : String(e)
    console.error('[gui] 절전 방지 적용 실패:', blockerError)
  }
}

function hhmmKst(d: Date, cal: CalendarApi): string {
  const { hh, mm } = cal.kstParts(d)
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

export interface KeepAwakeStatus {
  enabled: boolean
  /** 지금 창 안이라 걸려 있어야 하는가. */
  wanted: boolean
  /** OS 되읽기(`isStarted`). */
  active: boolean
  /** 적용 실패 사유. ⛔ 이름을 `error` 로 두지 마라 — 렌더러 `isIpcError`(`'error' in res`)가 정상 응답을 오류로 읽는다. */
  blockerError: string | null
  windowStart: string
  activeHours: ActiveHoursCheck
  /** 오늘 아침 자동화 구간에 절전이 있었으면 그 구간(KST HH:MM). */
  morningSuspend: { from: string; to: string } | null
}

export type KeepAwakeSetResponse = { ok: true } | { error: string; code: 500 }

export async function registerKeepAwake(roots: Roots): Promise<void> {
  const cal = await loadCalendar(roots.repo)
  const tick = () => {
    const want = !readKeepAwakeDisabled() && shouldKeepAwake(cal, new Date(), readPostmarketMarker(roots.data))
    applyBlocker(want)
  }
  tick()
  setInterval(tick, POLL_MS)

  powerMonitor.on('suspend', () => {
    suspendAt = new Date()
    console.log('[gui] PC 절전 진입 감지')
  })
  powerMonitor.on('resume', () => {
    const resumeAt = new Date()
    const from = suspendAt
    suspendAt = null
    console.log('[gui] PC 절전 복귀 감지')
    tick()
    if (!from) return
    const day = morningSuspendDate(cal, from, resumeAt)
    if (!day) return
    if (notifiedDate === day) return // 그날 1건(래치)
    notifiedDate = day
    morningSuspend = { date: cal.kstParts(resumeAt).isoDate, from: `${cal.kstParts(from).isoDate} ${hhmmKst(from, cal)}`, to: hhmmKst(resumeAt, cal) }
    void sendAutoStartNotification(
      roots,
      `⚠️ PC 가 아침 자동화 구간에 절전했습니다\n` +
        `절전 중에는 장전 브리핑·데몬 자동 START 가 발화하지 않으며 소급 실행되지 않습니다.\n` +
        `→ GUI 제어 탭에서 데몬·브리핑 상태를 확인하세요\n\n` +
        `${day} 아침 · 절전 ${morningSuspend.from} → 복귀 ${morningSuspend.to}`,
    )
  })

  ipcMain.handle(CHANNELS.keepAwakeStatus, async (): Promise<KeepAwakeStatus> => {
    const now = new Date()
    const { isoDate } = cal.kstParts(now)
    const enabled = !readKeepAwakeDisabled()
    return {
      enabled,
      wanted: enabled && shouldKeepAwake(cal, now, readPostmarketMarker(roots.data)),
      active: blockerActive(),
      blockerError,
      windowStart: `${String(Math.floor(KEEP_AWAKE_START_MIN / 60)).padStart(2, '0')}:${String(KEEP_AWAKE_START_MIN % 60).padStart(2, '0')}`,
      activeHours: await cachedActiveHours(),
      morningSuspend: morningSuspend?.date === isoDate ? { from: morningSuspend.from, to: morningSuspend.to } : null,
    }
  })

  ipcMain.handle(CHANNELS.keepAwakeSet, (_e, payload: unknown): KeepAwakeSetResponse | { error: string; code: 400 } => {
    const enabled = (payload as { enabled?: unknown } | null)?.enabled
    if (typeof enabled !== 'boolean') return { error: 'enabled(boolean)이 필요합니다.', code: 400 }
    const err = writeKeepAwakeDisabled(!enabled)
    if (err) return { error: err, code: 500 }
    tick()
    return { ok: true }
  })
}
