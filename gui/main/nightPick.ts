import { resolve } from 'node:path'

import type { Roots } from './config'
import { dataDirEnv, readEnvTextOrNull } from './backtestSourceDir'
import { run } from './childProc'
import { loadCalendar, type CalendarApi } from './schedule'

/**
 * 종가 매수 종목 고르기 트리거 (후보 `HB` · docs/WORK-2026-12-30-hb-overnight-engine-merge-spec.md R1).
 *
 * `scripts/night-pick.mjs` 를 거래일 15:05~15:09 에 **하루 한 번** 띄우는 얇은 껍데기다. 돌지 말지(전략 켜짐·국면·데몬)는
 * 스크립트가 정하고, 전략이 꺼져 있으면 KIS·KRX 0회로 끝난다. **주문은 데몬만 낸다** — 여기는 주문도 데몬 조작도 하지 않는다.
 * 늦게 켠 날은 하지 않는다(소급 없음).
 * ⛔ limiter 역할 env 를 여기서 넣지 마라 — 스크립트가 자기 자식에게 심는다(이름의 소유자는 `engine/kis/limiter.mjs`).
 */
const NIGHT_POLL_MS = 20_000
const NIGHT_FROM_MIN = 15 * 60 + 5
const NIGHT_UNTIL_MIN = 15 * 60 + 10
/** 15:05 시작 · 시세 마감 15:26 + 여유. 스크립트의 자식 상한(25분)보다 길다. */
const NIGHT_TIMEOUT_MS = 26 * 60_000

/** 지금 띄울까(순수 함수 · 시각 주입). */
export function decideNightPick(cal: CalendarApi, now: Date, firedDate: string | null): boolean {
  const { hh, mm, isoDate } = cal.kstParts(now)
  const min = hh * 60 + mm
  return firedDate !== isoDate && min >= NIGHT_FROM_MIN && min < NIGHT_UNTIL_MIN && cal.isTradingDay(now)
}

/**
 * 자식 env. 일봉 폴더는 장후 수집기와 같은 `dataDirEnv` 로 넘긴다 — 빼면 고르기만 다른 폴더를 보고 그날 매수가 0 이다
 * (`--env-file` 은 GUI 지정 폴더를 모르고, `.env` 가 BOM 으로 시작하면 첫 줄의 키도 놓친다 · 2026-12-31 mini_pc 에서 `.env` 의 폴더를 놓치는 것을 관측 · 까닭이 BOM 인지는 미확인).
 */
export function nightPickEnv(dataRoot: string): Record<string, string> {
  return { ELECTRON_RUN_AS_NODE: '1', STOCK_ROOT: dataRoot, ...dataDirEnv(dataRoot, readEnvTextOrNull(dataRoot)) }
}

let firedDate: string | null = null

async function tick(roots: Roots, cal: CalendarApi): Promise<void> {
  const now = new Date()
  if (!decideNightPick(cal, now, firedDate)) return
  firedDate = cal.kstParts(now).isoDate // 첫 await 이전에 세운다 — 다음 폴링이 겹쳐 띄우지 않는다
  const r = await run(
    process.execPath,
    [`--env-file=${resolve(roots.data, '.env')}`, resolve(roots.repo, 'scripts', 'night-pick.mjs')],
    roots.repo,
    NIGHT_TIMEOUT_MS,
    nightPickEnv(roots.data),
    { dataRoot: roots.data, name: 'night-pick' },
  )
  const line = r.stdout.split(/\r?\n/).reverse().find((l) => l.startsWith('NIGHT_PICK_RESULT '))
  console.log(`[gui] 종가 매수 고르기 → ${line ? line.slice('NIGHT_PICK_RESULT '.length) : `결과 줄 없음 (종료 코드 ${r.code ?? '없음'})`}`)
}

export async function registerNightPick(roots: Roots): Promise<void> {
  const cal = await loadCalendar(roots.repo)
  const safe = (): void => {
    tick(roots, cal).catch((e: unknown) => console.error('[gui] 종가 매수 고르기 실행 실패:', e instanceof Error ? e.message : e))
  }
  safe()
  setInterval(safe, NIGHT_POLL_MS)
}
