import { resolve } from 'node:path'

import type { Roots } from './config'
import { run } from './childProc'
import { STAGE_TIMES } from './premarket'
import { loadCalendar, type ProbeCalendarApi } from './schedule'

/**
 * 섹터 지도 아침 1장 트리거 (후보 `DK-2` · docs/WORK-2026-11-03-dk-krx-sector-map.md §5 H).
 *
 * **표시 전용이다.** `scripts/sector-map.mjs`(KRX 전 거래일 지도 · KIS 0건)를 spawn 하는 얇은 껍데기다 —
 * 대상일·이미 있음·all-or-nothing 판정은 스크립트가 한다. 알림 0건 · state/ 쓰기 0 · 데몬을 켜거나 끄지 않는다 ·
 * 자동 START 지연 사유·브리핑 `busy` 사유가 아니다(H6 — KRX 는 KIS limiter 밖이라 겹쳐도 경쟁 0).
 * ⛔ KIS 임대 env(guest)·모드 env 를 넣지 마라(H3 · KIS 경로가 아니다).
 */

/** 폴링 주기 — 자체 타이머 1개(⛔ `premarket.ts` 에 타이머를 더하지 마라 · `G-AH7`). */
const SECTOR_POLL_MS = 60_000
/** 재시도 간격(간격 상수이지 시각 리터럴이 아니다 · Q1). */
export const SECTOR_KRX_RETRY_MS = 10 * 60_000
/**
 * 하루 시도 상한(그날 첫 시도부터 셈). 2026-11-03 판정 12회(게시 관측 08:21) → **24회로 상향(2026-12-13 · 백로그 3-12 ①)** —
 * mini_pc 실측 게시 시각 08:50~09:52 · 12-10 은 12번째(09:52)에 성공 · 12-03 은 상한 소진으로 미작성(22/23일).
 * 10분 간격이라 재시도 창이 1단계 시각 + 230분까지 넓어진다(KRX 빈 응답 기준 ≤ 25건/일 · 절대 최악 48 = 운영 예약 sectorMap 이 덮는다 · 무료 · KIS 0). 시작 시각은 그대로 `STAGE_TIMES[0]`.
 */
export const SECTOR_KRX_MAX_ATTEMPTS = 24
/** 자식 벽시계 kill 상한(KRX 2건 × 15초 + 마스터 판독). */
export const SECTOR_DAILY_TIMEOUT_MS = 60_000
/**
 * 그날 다시 시도해도 같은 결과(스크립트 `FINAL_REASONS` 의 계층 경계 사본 · `G-DK9` 가 두 값을 대조한다).
 * 결과 줄 없음·이 밖의 사유 = 재시도.
 */
export const FINAL_REASONS: readonly string[] = ['ALREADY', 'NO_KEY', 'KEY_REJECTED', 'MASTER_MISSING', 'NO_STOCKS']

export interface SectorDailyState {
  running: boolean
  /** 그날 최종 결과에 닿은 KST 날짜. */
  doneDate: string | null
  /** `attempts` 를 센 KST 날짜(바뀌면 0 으로 본다). */
  attemptsDate: string | null
  attempts: number
  lastAttemptMs: number | null
}

/** `HH:MM` → 0시 기준 분. */
const hhmmMin = (s: string): number => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5))

/**
 * 지금 할 일(순수 함수 · 시각 주입). `fire` = spawn · `cap` = 오늘 상한 도달(호출부가 로그 1줄 뒤 그날 끝) · `null` = 기다린다.
 * 요일 제한 없음(Q2) · 늦게 켠 날도 즉시(Q3). ⛔ 시각 리터럴 금지 — 시작은 `STAGE_TIMES[0]`.
 */
export function decideSectorDaily(cal: ProbeCalendarApi, now: Date, st: SectorDailyState): 'fire' | 'cap' | null {
  const { isoDate, hh, mm } = cal.kstParts(now)
  if (st.running || st.doneDate === isoDate) return null
  if (hh * 60 + mm < hhmmMin(STAGE_TIMES[0])) return null
  const attempts = st.attemptsDate === isoDate ? st.attempts : 0
  if (attempts >= SECTOR_KRX_MAX_ATTEMPTS) return 'cap'
  if (attempts > 0 && st.lastAttemptMs !== null && now.getTime() - st.lastAttemptMs < SECTOR_KRX_RETRY_MS) return null
  return 'fire'
}

/** stdout 의 `SECTOR_MAP_RESULT {...}` 마지막 줄. 없거나 깨지면 null. */
export function parseSectorResult(stdout: string): { written?: unknown; reason?: unknown; asOfDate?: unknown; stocks?: unknown } | null {
  const line = stdout.split(/\r?\n/).reverse().find((l) => l.startsWith('SECTOR_MAP_RESULT '))
  if (!line) return null
  try {
    const v = JSON.parse(line.slice('SECTOR_MAP_RESULT '.length))
    return v && typeof v === 'object' ? v : null
  } catch {
    return null
  }
}

/** 결과가 그날 최종인가 — 작성 또는 최종 사유. */
export function isFinalResult(r: ReturnType<typeof parseSectorResult>): boolean {
  return !!r && (r.written === true || (typeof r.reason === 'string' && FINAL_REASONS.includes(r.reason)))
}

// ---------------------------------------------------------------------------
// 상태 · 실행
// ---------------------------------------------------------------------------

const state: SectorDailyState = { running: false, doneDate: null, attemptsDate: null, attempts: 0, lastAttemptMs: null }

/** 폴링 1회. 시도 기록(`lastAttemptMs`·`attempts`)을 spawn **전에** 남긴다 — 실행이 길어도 다음 폴링이 겹쳐 쏘지 않는다. */
export async function tickSectorDaily(roots: Roots, cal: ProbeCalendarApi, now: Date = new Date(), st: SectorDailyState = state): Promise<'fire' | 'cap' | null> {
  const d = decideSectorDaily(cal, now, st)
  if (!d) return null
  const today = cal.kstParts(now).isoDate
  if (d === 'cap') {
    st.doneDate = today
    console.log(`[gui] 섹터 지도(KRX) → 오늘 시도 상한 ${SECTOR_KRX_MAX_ATTEMPTS}회 — 내일 다시 시도합니다(직전 지도 유지).`)
    return d
  }
  // 첫 await 이전에 동기적으로 세운다.
  st.running = true
  if (st.attemptsDate !== today) {
    st.attemptsDate = today
    st.attempts = 0
  }
  st.attempts += 1
  st.lastAttemptMs = now.getTime()
  try {
    const r = await run(
      process.execPath,
      [`--env-file=${resolve(roots.data, '.env')}`, resolve(roots.repo, 'scripts', 'sector-map.mjs')],
      roots.repo,
      SECTOR_DAILY_TIMEOUT_MS,
      { ELECTRON_RUN_AS_NODE: '1', STOCK_ROOT: roots.data },
      { dataRoot: roots.data, name: 'sector-daily' },
    )
    const s = parseSectorResult(r.stdout)
    if (isFinalResult(s)) st.doneDate = today
    const out = s
      ? `${s.written === true ? '작성' : String(s.reason ?? '미작성')} · 기준일 ${String(s.asOfDate ?? '?')} · 종목 ${String(s.stocks ?? '?')}`
      : `결과 줄 없음 (종료 코드 ${r.code ?? '없음'})`
    console.log(`[gui] 섹터 지도(KRX) → ${out} (시도 ${st.attempts}/${SECTOR_KRX_MAX_ATTEMPTS})`)
  } catch (e) {
    console.log(`[gui] 섹터 지도(KRX) → 실행 실패: ${e instanceof Error ? e.message : String(e)} (시도 ${st.attempts}/${SECTOR_KRX_MAX_ATTEMPTS})`)
  } finally {
    st.running = false
  }
  return d
}

// ---------------------------------------------------------------------------
// 등록
// ---------------------------------------------------------------------------
export async function registerSectorDaily(roots: Roots): Promise<void> {
  const cal = await loadCalendar(roots.repo)
  void tickSectorDaily(roots, cal)
  setInterval(() => void tickSectorDaily(roots, cal), SECTOR_POLL_MS)
}
