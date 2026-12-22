import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * 자동 트리거 시각 판정 + 휴장일 달력.
 *
 * 단계 2 S9에서 `webPush.ts`를 폐기하며 꺼내 왔다. 지금 유일한 소비자는
 * 장전 브리핑 트리거(`premarket.ts`)와 데몬 자동 START(`daemonControl.ts`)이지만, **`engine/calendar.mjs`를
 * 유일한 휴장일 판정 출처로 유지**하는 것이 이 모듈의 존재 이유다 —
 * main 프로세스가 달력을 자체 구현하는 순간 엔진과 갈라진다.
 */

export interface CalendarApi {
  isTradingDay(d: Date): boolean
  kstParts(d: Date): { hh: number; mm: number; isoDate: string }
}

/**
 * 달력 오판 확인(후보 `AW`)이 추가로 쓰는 달력 함수 — `CalendarApi` 를 넓히지 않는다
 * (기존 소비자·테스트 스텁이 두 함수만으로 계속 성립해야 한다).
 * `openOverrideEnv` 는 오버라이드 환경변수 **이름** — 리터럴 소유자는 `engine/calendar.mjs` 하나다.
 */
/**
 * 지연 개장 표(`engine/calendar.mjs::lateOpenMinutes` · 후보 `GN`)를 읽는 달력 — 장전 브리핑 트리거가 쓴다.
 * `CalendarApi` 를 넓히지 않는다(다른 소비자·테스트 스텁은 두 함수만으로 성립해야 한다 · `ProbeCalendarApi` 전례).
 */
export interface StageCalendarApi extends CalendarApi {
  lateOpenMinutes(d: Date): number
}

export interface ProbeCalendarApi extends StageCalendarApi {
  isListedHoliday(d: Date): boolean
  sessionPhaseByClock(d: Date): string
  openOverrideEnv: string
}

/** 분(hh*60+mm) → `HH:MM`. 시각 문구·파생 시각에 두 번째 리터럴을 만들지 않으려고 둔다(갈라지면 거짓말이 된다). */
export function hhmmOfMinutes(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
}

/**
 * 지금 자동 트리거가 발화해야 하면 슬롯 키(`YYYY-MM-DD HH:MM`)를, 아니면 null.
 *
 * 순수 함수다 — 시각을 주입해 검증한다(실시간 대기 불필요).
 * 분 단위 정확 일치라 **소급 실행이 없다**: 앱이 그 시각에 꺼져 있었으면 그 회차는 건너뛴다
 * (뒤늦은 재시도는 예측 불가능한 시점의 실행을 만든다).
 *
 * `times`는 인자다(기본값 없음) — 트리거 시각은 호출자가 소유한다.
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

/** `engine/calendar.mjs`(ESM)를 repoRoot 기준으로 불러온다 — 휴장일 판정을 복제하지 않는다. */
export async function loadCalendar(repoRoot: string): Promise<ProbeCalendarApi> {
  const url = pathToFileURL(resolve(repoRoot, 'engine', 'calendar.mjs')).href
  const mod = (await import(url)) as Partial<Omit<ProbeCalendarApi, 'openOverrideEnv'>> & {
    MARKET_OPEN_OVERRIDE_ENV?: unknown
  }
  if (typeof mod.isTradingDay !== 'function' || typeof mod.kstParts !== 'function') {
    throw new Error(`engine/calendar.mjs에서 isTradingDay·kstParts를 찾을 수 없습니다: ${url}`)
  }
  if (
    typeof mod.isListedHoliday !== 'function' ||
    typeof mod.sessionPhaseByClock !== 'function' ||
    typeof mod.MARKET_OPEN_OVERRIDE_ENV !== 'string'
  ) {
    throw new Error(`engine/calendar.mjs에서 isListedHoliday·sessionPhaseByClock·MARKET_OPEN_OVERRIDE_ENV를 찾을 수 없습니다: ${url}`)
  }
  // GN — ⛔ "없으면 0" 폴백 금지: 옛 calendar.mjs 와 새 GUI 가 섞이면 지연일에 조용히 09:03 에 돌아 그날 진입 0 이 재현된다.
  if (typeof mod.lateOpenMinutes !== 'function') {
    throw new Error(`engine/calendar.mjs에서 lateOpenMinutes를 찾을 수 없습니다: ${url}`)
  }
  return {
    lateOpenMinutes: mod.lateOpenMinutes,
    isTradingDay: mod.isTradingDay,
    kstParts: mod.kstParts,
    isListedHoliday: mod.isListedHoliday,
    sessionPhaseByClock: mod.sessionPhaseByClock,
    openOverrideEnv: mod.MARKET_OPEN_OVERRIDE_ENV,
  }
}
