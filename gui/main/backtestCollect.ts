/**
 * 백테스트 원천 수집 트리거 (2026-11-09 사용자 요청 · 분석 전용 · 매매 무관)
 *
 * 거래일 장후 정산 패스가 **끝난 뒤**(오늘 마커 finishedAt) 또는 22:00 이후(패스 미실행일)에
 * `scripts/collect-backtest-data.mjs` 를 **하루 1회** spawn 한다 — KRX 일봉 누락분 + KIS 1분봉(오늘 대상 종목).
 * KIS 과거 분봉은 조회 깊이가 약 1년이라 매일 쌓지 않으면 사라진다.
 *
 * ⛔ 장후 패스(`postmarket.ts`)의 단계로 넣지 마라 — 단계 순서·마커 스키마를 G-Y5 가 잠갔고, 이 수집은
 *    실패해도 정산 요약을 바꿀 이유가 없다. 결과는 콘솔·자식 로그·`<백테스트 폴더>/collect-status.json` 뿐(텔레그램 0건 —
 *    손절 경보와 같은 채널이다).
 * ⛔ 데몬이 살아 있으면 돌리지 않는다(스크립트도 시작·10건마다 재확인) — limiter 가 프로세스 단위라 손절 감시가 밀린다.
 * 소비 기록은 `state/backtest-collect-run.json`(날짜) — 판독 실패 = 부재(한 번 더 도는 쪽이 안전 · 받은 파일은 건너뛴다).
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { analysisBusy } from './analysisBusy'
import { dataDirEnv, MISSING_TEXT, readEnvTextOrNull, resolveSourceDir } from './backtestSourceDir'
import { run } from './childProc'
import type { Roots } from './config'
import { daemonRunning, kisChildEnv } from './daemonControl'
import { POSTMARKET_DEADLINE_MIN, POSTMARKET_START_MIN, postmarketRunning, readPostmarketMarker } from './postmarket'
import { loadCalendar, type CalendarApi } from './schedule'

const POLL_MS = 60_000
/** 하루 대상 ≈ 130종목 × 4호출 ≈ 11분 · 놓친 날 메우기 포함 상한 2,000호출 ≈ 42분 — 여유를 둔 강제 종료 상한. */
export const COLLECT_TIMEOUT_MS = 75 * 60_000


function markerPath(dataRoot: string): string {
  return resolve(dataRoot, 'state', 'backtest-collect-run.json')
}

/** 오늘 수집기가 돌았는가(시작 기록 날짜 · 백테스트 탭의 KRX 가용분이 수집기 예약을 풀 때 읽는다 — 읽기 전용). */
export function collectedDate(dataRoot: string): string | null {
  try {
    const j = JSON.parse(readFileSync(markerPath(dataRoot), 'utf8')) as { date?: unknown }
    return typeof j.date === 'string' ? j.date : null
  } catch {
    return null
  }
}

function writeCollected(dataRoot: string, body: Record<string, unknown>): void {
  const file = markerPath(dataRoot)
  mkdirSync(resolve(dataRoot, 'state'), { recursive: true })
  writeFileSync(`${file}.tmp`, `${JSON.stringify(body, null, 2)}\n`, 'utf8')
  renameSync(`${file}.tmp`, file)
}

/** §12 리뷰 권고 2 — 마지막 수집 결과(탭 `options()`·`status()` 가 싣는다 · 문구 main 원천). reason: null(성공) · 'SOURCE_DIR_MISSING' · 'EXIT' · 'ERROR' · 'RUNNING'(지금 도는 중 · ok:true) · 'UNFINISHED'(끝 기록 없이 중단됨). */
export interface CollectLast {
  date: string
  ok: boolean
  reason: 'SOURCE_DIR_MISSING' | 'EXIT' | 'ERROR' | 'RUNNING' | 'UNFINISHED' | null
  text: string
}
/**
 * 시작 기록 파일에서 읽는다(GUI 재시작 뒤에도 남는다 · 읽기 전용 · 판독 실패 = null).
 * 끝 기록이 없을 때 `running`(이 GUI 가 지금 수집기를 돌리고 있는가)으로 **실행 중**과 **도중에 중단됨**을 가른다 —
 * 한 문구로 뭉치면 수집이 도는 10분 동안 고장처럼 보인다(2026-11-13 사용자 혼동).
 */
export function readCollectLast(dataRoot: string, running: boolean = analysisBusy.collect): CollectLast | null {
  let j: { date?: unknown; startedAt?: unknown; finishedAt?: unknown; code?: unknown; line?: unknown; reason?: unknown; dir?: unknown }
  try {
    j = JSON.parse(readFileSync(markerPath(dataRoot), 'utf8')) as typeof j
  } catch {
    return null
  }
  if (!j || typeof j.date !== 'string') return null
  const date = j.date
  const line = typeof j.line === 'string' ? j.line : null
  if (j.finishedAt === null || j.finishedAt === undefined) {
    if (running) {
      const ms = typeof j.startedAt === 'string' ? Date.parse(j.startedAt) : NaN
      const at = Number.isFinite(ms) ? ` · 시작 ${new Date(ms + 9 * 3600_000).toISOString().slice(11, 16)}` : ''
      return { date, ok: true, reason: 'RUNNING', text: `${date} 장후 원천 수집 실행 중${at} — 끝나면 결과로 바뀐다` }
    }
    return { date, ok: false, reason: 'UNFINISHED', text: `${date} 장후 원천 수집이 도중에 중단됐다(끝 기록 없음 — GUI 가 수집 중에 꺼졌거나 재시작됨) · 그날은 다시 돌지 않는다` }
  }
  if (j.reason === 'SOURCE_DIR_MISSING') {
    return { date, ok: false, reason: 'SOURCE_DIR_MISSING', text: `${date} 장후 원천 수집 실패 — ${MISSING_TEXT}${typeof j.dir === 'string' ? ` (${j.dir})` : ''} · 그날 1분봉은 다시 받지 않는다` }
  }
  if (j.reason === 'ERROR') return { date, ok: false, reason: 'ERROR', text: `${date} 장후 원천 수집 실패 — 실행 예외${line ? ` · ${line}` : ''}` }
  if (j.code === 0) return { date, ok: true, reason: null, text: `${date} 장후 원천 수집 완료${line ? ` — ${line}` : ''}` }
  return { date, ok: false, reason: 'EXIT', text: `${date} 장후 원천 수집 실패 — exit ${String(j.code)}${line ? ` · ${line}` : ''}` }
}

/** 60초 폴링 1회. 반환은 게이트·로그용 상태 문자열. */
export async function tickBacktestCollect(roots: Roots, cal: CalendarApi, now: Date = new Date()): Promise<string> {
  if (analysisBusy.collect) return 'busy'
  if (!cal.isTradingDay(now)) return 'skipped'
  const { hh, mm, isoDate } = cal.kstParts(now)
  const minutes = hh * 60 + mm
  if (minutes < POSTMARKET_START_MIN) return 'skipped'
  if (collectedDate(roots.data) === isoDate) return 'skipped'
  if (postmarketRunning()) return 'waiting'
  const pm = readPostmarketMarker(roots.data)
  const passDone = pm?.date === isoDate && pm.finishedAt !== null
  if (!passDone && minutes < POSTMARKET_DEADLINE_MIN) return 'waiting'
  if (daemonRunning(roots.data)) return 'waiting'
  if (analysisBusy.backtestFetch) return 'waiting' // DU R6-2 — 탭의 KRX 에서 받기가 도는 중(분석끼리의 유일한 결합)

  analysisBusy.collect = true // 후보 DU — 탭의 KRX 에서 받기가 이 값으로 COLLECTING 을 판정한다
  const startedAt = new Date().toISOString()
  // 소비 기록을 먼저 남긴다 — 도중에 GUI 가 꺼져도 같은 날 다시 돌지 않는다(다음 거래일 실행이 직전 4거래일을 메운다)
  try {
    writeCollected(roots.data, { date: isoDate, startedAt, finishedAt: null, line: null })
  } catch (e) {
    analysisBusy.collect = false
    console.error('[gui] 백테스트 원천 수집 기록 실패 — 오늘은 건너뛴다:', e instanceof Error ? e.message : e)
    return 'blocked'
  }
  // 지정 폴더 없음은 자식이 import 시점에 던져(bt-paths) 사유를 남기지 못한다 — 사유는 여기서 판정해 시작 기록에 남긴다(권고 2)
  const envNow = readEnvTextOrNull(roots.data)
  const src = resolveSourceDir(roots.data, envNow)
  // L0 C5-4 — 모드·주소는 `.env` 파생 정합 쌍(수집기가 키 선택 분기에서 모드를 정확히 본다 · 주소는 수집기가 코드 상수만 쓴다).
  //   파생 실패면 spawn 0 · 오늘 기록에 사유만 남긴다(텔레그램 0 — 위 헤더 조항).
  const trading = kisChildEnv(roots.data)
  if (!trading.ok) {
    console.log(`[gui] 백테스트 원천 수집 실행 안 함 — ${trading.reason}`)
    try {
      writeCollected(roots.data, { date: isoDate, startedAt, finishedAt: new Date().toISOString(), code: null, line: trading.reason, reason: 'ERROR', dir: src.dir })
    } catch {}
    analysisBusy.collect = false
    return 'blocked'
  }
  try {
    const r = await run(
      process.execPath,
      [`--env-file=${resolve(roots.data, '.env')}`, resolve(roots.repo, 'scripts', 'collect-backtest-data.mjs')],
      roots.repo,
      COLLECT_TIMEOUT_MS,
      {
        // `postmarket.ts::defaultRunner` 와 같은 env — ⛔ STOCK_ROOT 를 빠뜨리지 마라(코드 루트의 빈 state/ 를 읽는다).
        ELECTRON_RUN_AS_NODE: '1',
        STOCK_ROOT: roots.data,
        ...trading.env,
        // 후보 DU §12 — 탭이 지정한 원천 폴더를 수집기도 본다(주입 1벌 · 지정 > .env > 기본값). 없으면 아무것도 넣지 않는다(종전과 같다).
        ...dataDirEnv(roots.data, envNow),
      },
      { dataRoot: roots.data, name: 'collect-backtest-data' },
    )
    const line = r.stdout.split('\n').filter((l) => l.startsWith('COLLECT_')).slice(-1)[0] ?? `exit ${r.code}`
    console.log(`[gui] 백테스트 원천 수집 — ${line}`)
    try {
      const reason = r.code === 0 ? null : src.missing ? 'SOURCE_DIR_MISSING' : 'EXIT'
      writeCollected(roots.data, { date: isoDate, startedAt, finishedAt: new Date().toISOString(), code: r.code, line, reason, dir: src.dir })
    } catch {}
    return 'done'
  } catch (e) {
    console.error('[gui] 백테스트 원천 수집 예외:', e instanceof Error ? e.message : e)
    try {
      writeCollected(roots.data, { date: isoDate, startedAt, finishedAt: new Date().toISOString(), code: null, line: e instanceof Error ? e.name : 'Error', reason: 'ERROR', dir: src.dir })
    } catch {}
    return 'failed'
  } finally {
    analysisBusy.collect = false
  }
}

export async function registerBacktestCollect(roots: Roots): Promise<void> {
  const cal = await loadCalendar(roots.repo)
  setInterval(() => void tickBacktestCollect(roots, cal), POLL_MS)
}
