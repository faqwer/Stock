#!/usr/bin/env node
/**
 * 2025~26 단기 전략 백테스트용 KIS 과거 1분봉 수집 (분석 전용 · 2026-11-09 사용자 요청)
 *
 *     node --env-file=.env scripts/analysis/minute-fetch.mjs --probe              # 조회 가능 깊이 실측(호출 ≤ 24)
 *     node --env-file=.env scripts/analysis/minute-fetch.mjs --ambiguous-only     # 일봉 모호일 먼저(281건 × ≤4호출)
 *     node --env-file=.env scripts/analysis/minute-fetch.mjs                      # 전체 940건(모호일 → 나머지 순)
 *     옵션: --limit N (이번 실행 최대 대상 수)
 *
 * 무엇을: `minute-targets-2025.json`(종목·날짜 목록 · 시세 값 없음)의 각 (종목, 날짜) 정규장 1분봉을
 *   KIS `inquire-time-dailychartprice`(주식일별분봉조회 · FHKST03010230)로 받는다. 한 응답이 조회 시각
 *   이전 최대 120봉이라 하루(09:00~15:30 = 391봉)는 15:30·13:30·11:30·09:30 네 번으로 덮는다.
 *   ⚠️ 이 TR 의 모의투자 지원·과거 조회 깊이는 **미실측**이다 — `--probe` 를 먼저 돌려라.
 *
 * ── 계약 ────────────────────────────────────────────────────────────────
 *  1. 매매 경로가 아니다(엔진은 KIS 인증·limiter 만 import) · `test-gate` 미등록
 *  2. **데몬이 살아 있으면 돌지 않는다** — limiter 는 프로세스 단위라 겹치면 손절 감시 시세가 EGW00201 로 밀린다
 *  3. 쓰기는 백테스트 폴더의 `minute/` 뿐(`bt-paths.mjs` · state/ 무접촉) · 이미 받은 파일은 건너뛴다(중단 후 재실행 = 이어 받기)
 *  4. 요청 URL·헤더를 로그에 싣지 않는다(앱키) — 실패는 rt_cd·msg_cd·msg1 만 적는다
 *  5. ⛔ 수집물 커밋 금지(백테스트 폴더는 gitignore)
 * ──────────────────────────────────────────────────────────────────────────
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { runningDaemonPid } from '../../engine/daemonPid.mjs'
import { getToken, kisConfig } from '../../engine/kis/auth.mjs'
import { BT_MINUTE } from './bt-paths.mjs'
import { HOURS, TR_ID, fetchChunk, fetchDay } from './kis-minute.mjs'

const OUT = BT_MINUTE
const argv = process.argv.slice(2)
const flag = (k) => argv.includes(`--${k}`)
const opt = (k) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : null)
const log = (s) => process.stdout.write(`${s}\n`)

const fileOf = (ticker, day) => join(OUT, ticker, `${day}.json`)

const pid = runningDaemonPid()
if (pid) {
  process.stderr.write(`⛔ 데몬이 실행 중이다(pid ${pid}) — KIS 호출 한도를 나눠 쓰면 손절 감시가 밀린다. 데몬을 멈춘 뒤(장후·주말) 다시 돌려라.\n`)
  process.exit(1)
}
const kis = kisConfig()
const token = await getToken(kis)
log(`[minute-fetch] 모드 ${process.env.TRADING_MODE ?? 'paper'} · 출력 ${OUT}`)

if (flag('probe')) {
  // 깊이 실측 — 대형주 1종목 × 최근→과거 날짜. 날짜가 휴장이면 0봉이니 인접 평일도 함께 본다.
  const days = ['20261102', '20261001', '20260803', '20260601', '20260302', '20251201', '20250901', '20250602', '20250303', '20250102']
  for (const day of days) {
    const r = await fetchChunk(kis, token, '005930', day, '153000')
    log(r.ok ? `  ${day}: 응답 ${r.returned}봉 · 그 날짜 ${r.bars.length}봉${r.bars.length ? ` (${r.bars.at(-1)[0]}~${r.bars[0][0]})` : ''}` : `  ${day}: 실패 ${r.err}`)
  }
  log('→ 그 날짜 봉이 0 이 되는 지점이 조회 깊이다. 모의투자에서 실패하면 실전 앱키가 필요할 수 있다(결정은 사용자).')
  process.exit(0)
}

const here = dirname(fileURLToPath(import.meta.url))
const { targets } = JSON.parse(readFileSync(join(here, 'minute-targets-2025.json'), 'utf8'))
const isAmb = (t) => t.why.some((w) => w !== 'ENTRY')
let queue = [...targets.filter(isAmb), ...(flag('ambiguous-only') ? [] : targets.filter((t) => !isAmb(t)))]
queue = queue.filter((t) => !existsSync(fileOf(t.ticker, t.day)))
const limit = Number(opt('limit'))
if (Number.isInteger(limit) && limit > 0) queue = queue.slice(0, limit)
log(`[minute-fetch] 대상 ${queue.length}건(이미 받은 것 제외) · 예상 호출 ≤ ${queue.length * HOURS.length}`)

let done = 0, empty = 0, failed = 0, calls = 0, consecutiveFail = 0
for (const t of queue) {
  const r = await fetchDay(kis, token, t.ticker, t.day)
  calls += r.calls
  if (r.err) {
    failed++
    consecutiveFail++
    log(`  ✗ ${t.ticker} ${t.day}: ${r.err}`)
    if (consecutiveFail >= 5) {
      log('⛔ 연속 5건 실패 — 중단한다(TR 미지원·한도·인증 문제일 수 있다). 메시지를 확인하고 다시 돌려라.')
      break
    }
    continue
  }
  consecutiveFail = 0
  mkdirSync(join(OUT, t.ticker), { recursive: true })
  // 0봉도 기록한다(조회 범위 밖 = 재시도 무의미) — bars:[] 로 구분
  writeFileSync(fileOf(t.ticker, t.day), JSON.stringify({ ticker: t.ticker, day: t.day, tr: TR_ID, fetchedAt: new Date().toISOString(), fields: ['hhmmss', 'open', 'high', 'low', 'close', 'volume'], bars: r.bars }))
  if (r.bars.length === 0) empty++
  done++
  if (done % 20 === 0) log(`  … ${done}/${queue.length} · 0봉 ${empty} · 실패 ${failed} · 호출 ${calls}`)
}
log(`[minute-fetch] 완료 ${done} · 0봉 ${empty} · 실패 ${failed} · 호출 ${calls}`)
