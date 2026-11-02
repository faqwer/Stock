import { resolve } from 'node:path'

import type { Roots } from './config'
import { BASE_URL_BY_MODE } from './envFile'
import { run } from './childProc'
import {
  premarketRunningNow,
  setSectorIntradayProbe,
  stage2SlotConsumedToday,
  STAGE2_GUEST_END_MIN,
} from './premarket'
import { loadCalendar, type ProbeCalendarApi } from './schedule'

/**
 * 섹터 지도 장중 2장 자동 트리거 (후보 `DI-3` · docs/WORK-2026-11-01-di-web-sector-tab.md §6 H).
 *
 * **표시 전용이다.** `scripts/sector-map.mjs --intraday <EARLY|JUST_CLOSED>` 를 KIS 임대 guest 로 spawn 하는
 * 얇은 껍데기다 — 허용 구간·guest 강제·묶음 검증은 스크립트가 다시 판정한다(GUI 가 틀려도 스크립트가 막는다).
 * 알림 0건 · state/ 쓰기 0 · 데몬을 켜거나 끄지 않는다 · 자동 START 지연 사유가 아니다(H7).
 * ⛔ 이 모듈의 문자열에 공식 마감 가격을 뜻하는 낱말을 쓰지 마라(U6 · ② 는 장 마감 직후 관측값이다).
 */

/** 폴링 주기 — 자체 타이머 1개(⛔ `premarket.ts` 에 타이머를 더하지 마라 · `G-AH7`). */
const SECTOR_POLL_MS = 20_000
/** ② 시작 = 달력의 `CLOSED` 경계(소유자 `engine/calendar.mjs::sessionPhaseByClock`) + 이 지연. */
export const SECTOR_CLOSE_LAG_MS = 60_000
/** ② 상한(배타) = 데몬 종료 − 이 여유(분). 섹터 1회 소요 + 데몬 다음 tick 이 그 파일을 집어 올릴 시간. */
export const SECTOR_CLOSE_PUSH_MARGIN_MIN = 3
/**
 * 데몬 정상 종료 시각(KST HHMM) — **원천은 `engine/calendar.mjs::DAEMON_END_HHMM`** 이고 이것은 계층 경계
 * 리터럴 사본이다(TS 는 그 `.mjs` 를 정적 import 하지 않는다 · `G-DI16` 이 두 값을 대조한다 · `G-BG14` 선례).
 */
export const DAEMON_END_HHMM = 1540
/**
 * KIS 임대 역할 env 이름 — **원천은 `engine/kis/limiter.mjs::LIMITER_ROLE_ENV`**(계층 경계 리터럴 사본 ·
 * `G-DI4` 대조 · `G-BG7` 허용 목록 2파일 중 하나).
 */
export const LIMITER_ROLE_ENV = 'KIS_LIMITER_ROLE'
/** 자식 벽시계 kill 상한(소요). 데몬 공존 시 1회 약 20~40초. */
export const SECTOR_INTRADAY_TIMEOUT_MS = 120_000

export type SectorPhase = 'EARLY' | 'JUST_CLOSED'

export interface SectorTriggerInput {
  /** 오늘 2단계 자동 슬롯이 소비됐는가(`premarket.ts::stage2SlotConsumedToday`). */
  stage2Consumed: boolean
  /** 브리핑이 지금 도는가. */
  premarketRunning: boolean
  /** 섹터 장중 실행이 지금 도는가(H6 ⓐ). */
  sectorRunning: boolean
  /** 시점별 오늘 처리(발화·생략) 기록 — KST 날짜. */
  handled: Record<SectorPhase, string | null>
}

export type SectorDecision = { phase: SectorPhase; action: 'fire' | 'skip' } | null

const kstMin = (cal: ProbeCalendarApi, d: Date): number => {
  const { hh, mm } = cal.kstParts(d)
  return hh * 60 + mm
}

/**
 * 지금 할 일(순수 함수 · 시각 주입). `null` = 기다린다. `skip` = 오늘 그 시점은 상한을 넘겨 생략(로그 1줄 · 소급 없음).
 * 거래일만 · 시점마다 하루 1회. ⛔ 시각 리터럴 금지 — ① 상한은 `STAGE2_GUEST_END_MIN`, ② 경계는 달력 함수가 소유한다.
 */
export function decideSectorIntraday(cal: ProbeCalendarApi, now: Date, input: SectorTriggerInput): SectorDecision {
  if (!cal.isTradingDay(now)) return null
  const today = cal.kstParts(now).isoDate
  const min = kstMin(cal, now)

  // ① EARLY — 2단계 슬롯 소비 뒤 + 브리핑이 돌지 않는 첫 폴링(H2 · Q2). 2단계 결과는 묻지 않는다.
  if (input.handled.EARLY !== today) {
    if (min >= STAGE2_GUEST_END_MIN) return { phase: 'EARLY', action: 'skip' }
    if (input.stage2Consumed && !input.premarketRunning && !input.sectorRunning) return { phase: 'EARLY', action: 'fire' }
  }

  // ② JUST_CLOSED — CLOSED 경계 + LAG ~ 데몬 종료 − 여유(H3). ★ 지금도 CLOSED 여야 한다 — 없으면 00:00:xx 에
  //   `now − LAG` 가 전날 23:59(CLOSED)라 발화해 그날 ② 를 소비한다(스크립트는 거부 · 기록만 남아 장 마감 직후 실행이 사라진다 · DI-3 리뷰).
  if (
    input.handled.JUST_CLOSED !== today &&
    cal.sessionPhaseByClock(now) === 'CLOSED' &&
    cal.sessionPhaseByClock(new Date(now.getTime() - SECTOR_CLOSE_LAG_MS)) === 'CLOSED'
  ) {
    const endMin = Math.floor(DAEMON_END_HHMM / 100) * 60 + (DAEMON_END_HHMM % 100)
    if (min >= endMin - SECTOR_CLOSE_PUSH_MARGIN_MIN) return { phase: 'JUST_CLOSED', action: 'skip' }
    if (!input.sectorRunning) return { phase: 'JUST_CLOSED', action: 'fire' }
  }
  return null
}

/** stdout 의 `SECTOR_MAP_RESULT {...}` 마지막 줄. 없거나 깨지면 null. */
export function parseSectorResult(stdout: string): { written?: unknown; reason?: unknown; stocks?: unknown; live?: unknown } | null {
  const line = stdout.split(/\r?\n/).reverse().find((l) => l.startsWith('SECTOR_MAP_RESULT '))
  if (!line) return null
  try {
    const v = JSON.parse(line.slice('SECTOR_MAP_RESULT '.length))
    return v && typeof v === 'object' ? v : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// 상태 · 실행
// ---------------------------------------------------------------------------

/** 동시 실행 가드(H6 ⓐ) — 첫 await 이전에 동기적으로 세운다. */
let running = false
const handled: Record<SectorPhase, string | null> = { EARLY: null, JUST_CLOSED: null }

export function sectorIntradayRunning(): boolean {
  return running
}

/** 1회 실행. 결과는 콘솔 로그 1줄뿐(H5 · 알림 0). */
export async function runSectorIntraday(roots: Roots, phase: SectorPhase): Promise<string> {
  if (running) return 'busy'
  running = true
  try {
    const r = await run(
      process.execPath,
      [`--env-file=${resolve(roots.data, '.env')}`, resolve(roots.repo, 'scripts', 'sector-map.mjs'), '--intraday', phase],
      roots.repo,
      SECTOR_INTRADAY_TIMEOUT_MS,
      // 브리핑 spawn 규약 + guest(H4). 모드·주소를 못 박는다 — 셸의 실전 값으로 시세 세션을 열지 않는다.
      {
        ELECTRON_RUN_AS_NODE: '1',
        STOCK_ROOT: roots.data,
        TRADING_MODE: 'paper',
        KIS_BASE_URL: BASE_URL_BY_MODE.paper,
        [LIMITER_ROLE_ENV]: 'guest',
      },
      { dataRoot: roots.data, name: 'sector-intraday' },
    )
    const s = parseSectorResult(r.stdout)
    const out = s
      ? `${s.written === true ? '작성' : '미작성'} (${String(s.reason ?? 'OK')} · 종목 ${String(s.stocks ?? '?')} · 라이브 ${String(s.live ?? '?')})`
      : `결과 줄 없음 (종료 코드 ${r.code ?? '없음'})`
    console.log(`[gui] 섹터 지도 ${phase} → ${out}`)
    return out
  } catch (e) {
    console.log(`[gui] 섹터 지도 ${phase} → 실행 실패: ${e instanceof Error ? e.message : String(e)}`)
    return 'error'
  } finally {
    running = false
  }
}

/** 폴링 1회. 발화·생략 기록을 **먼저** 남긴다(실행이 길어도 다음 폴링이 같은 시점을 다시 쏘지 않는다). */
export async function tickSectorIntraday(roots: Roots, cal: ProbeCalendarApi, now: Date = new Date()): Promise<SectorDecision> {
  const d = decideSectorIntraday(cal, now, {
    stage2Consumed: stage2SlotConsumedToday(cal, now),
    premarketRunning: premarketRunningNow(),
    sectorRunning: running,
    handled,
  })
  if (!d) return null
  handled[d.phase] = cal.kstParts(now).isoDate
  if (d.action === 'skip') {
    console.log(`[gui] 섹터 지도 ${d.phase} 생략 — 오늘 허용 시각을 넘겼습니다(소급 없음).`)
    return d
  }
  await runSectorIntraday(roots, d.phase)
  return d
}

// ---------------------------------------------------------------------------
// 등록
// ---------------------------------------------------------------------------
export async function registerSectorIntraday(roots: Roots): Promise<void> {
  const cal = await loadCalendar(roots.repo)
  // H6 ⓑ — 섹터가 도는 동안 브리핑은 기존 `busy`.
  setSectorIntradayProbe(sectorIntradayRunning)
  setInterval(() => void tickSectorIntraday(roots, cal), SECTOR_POLL_MS)
}
