#!/usr/bin/env node
/**
 * 캔들 수집 — 보유 + 포착 종목의 일/주/월봉 (후보 T-1d 세션 1)
 *   docs/WORK-2026-08-19-detail-chart.md §1.1~1.3
 *
 * 흐름:
 *   KIS getCandles → state/candles/<ticker>.json → Supabase candles
 *                          ↓                            ↓
 *                      GUI 가 읽음                   웹이 읽음
 *
 * 사용:
 *   node --env-file=.env scripts/fetch-candles.mjs [--date YYYY-MM-DD] [--dry-run]
 *                                                 [--ticker 005930]... [--no-push]
 *
 * **장후 정산(15:40) 1회만 돈다**(§1.2 — 장중 호출과 경합하지 않는다).
 * `scripts/settle-day.mjs` 가 정산을 마친 **뒤에** 부른다. 여기서 무슨 일이 나도
 * 정산 결과는 이미 저장돼 있다.
 *
 * **호출량**: 종목당 5회(일 3 + 주 1 + 월 1). 15종목 기준 75회 — 0.8건/초 리미터에서
 * 약 2분이다(§6 · 2026-08-19 사용자 승인). 건수 과금은 없다.
 *
 * **유니버스 경량 패스가 하나 더 있다** — `fetchUniverseCandles()` (스펙 ③ §6.1.1 · 아래).
 * KOSPI100 의 D봉 100개를 **종목당 1회**로 받아 팩터 모멘텀의 원천을 채운다. 화면용이 아니라
 * 엔진 입력이고, `settle-day` 가 위 본체 **직후**에 부른다.
 *
 * **드라이런은 따로 수집하지 않는다**(§1.2). 캔들은 시장 사실이라 파티션 축이 없고,
 * 드라이런 화면도 같은 캔들을 본다. `--dry-run` 이 가르는 것은 **대상 종목을 어느
 * positions 파일에서 읽느냐** 하나뿐이다.
 *
 * `--ticker`·`--no-push` 는 사람이 쓰는 손잡이다. 세션 2~3(차트 렌더)이 특정 종목의
 * 캔들만 로컬에 채워 보려면 정산 한 판을 통째로 돌릴 수는 없다.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'

import { kstParts } from '../engine/calendar.mjs'
import { candleRows } from '../engine/mirror/map.mjs'
import { runningDaemonPid } from '../engine/daemonPid.mjs'
import { cachePath } from '../engine/paths.mjs'
import { positionsPath, readJSON, statePath, writeJSON } from '../engine/state.mjs'

// ---------------------------------------------------------------------------
// 주기별 수집 계획 (§1.2 표 · §1.4 이평선 요구에서 역산)
//
// KIS 는 한 번에 100건까지 준다. 일봉 250 을 받으려면 창을 3번 나눠야 하고,
// 주봉·월봉 100 은 한 번에 들어온다.
//
// `want` 를 줄이지 마라 — 120일선의 첫 점이 나오려면 화면 밖 119봉이 필요하다
// (§2 불변식 3). 251 은 "표시 구간 + 계산 전용 구간" 을 함께 담는 값이다.
//
// ⚠️ **D 는 251 이다 — 250 으로 되돌리지 마라** (스펙 ⑤ 7회차 · §5.1 · §5.3 · §7.9-3).
//    `periodReturn(closes, period)` 는 **`period + 1` 봉**을 요구한다(첫 봉이 분모 ·
//    `engine/indicators.mjs::periodReturn` 의 `< period + 1` 가드). 그래서 §7.9 공통 모멘텀의
//    `ret250`(12개월 수익률)에는 **251봉**이 필요하다. 250 이면 `ret250` 이 전 종목에서 영구
//    `null` 이 되고, `MOMENTUM_INDICATORS` 가 fail-closed 되어 **추세추종 6전략이 배정 영구
//    0건**이 된다 — 게이트가 초록인 채로. `G-D62` ⓕⓖ 가 이 축을 잰다.
//    ⛔ `windowDays`·`maxCalls` 는 건드리지 마라 — 2창의 최대 커버가 ≤200봉이라 조기 break
//    (`byDate.size >= plan.want`)가 3회 전에 발동할 수 없고, 그래서 **250이든 251이든 호출 수가
//    같다**(§5.3 호출 수 불변 · KIS 호출 증가 0). 창을 넓히면 그 논증이 깨진다.
// ---------------------------------------------------------------------------
export const PERIOD_PLAN = {
  // 100 영업일 ≈ 달력 150일. 한 창이 100건을 넘지 않게 잡는다.
  D: { want: 251, windowDays: 150, maxCalls: 3 },
  // 100주 = 700일. 휴장 주가 있어도 100건을 채우도록 여유를 둔다.
  W: { want: 100, windowDays: 760, maxCalls: 1 },
  // 100개월 ≈ 3,044일.
  M: { want: 100, windowDays: 3100, maxCalls: 1 },
}

export const PERIODS = Object.keys(PERIOD_PLAN)

/**
 * 유니버스 모멘텀 전용 **경량 창** (스펙 ③ §6.1.1 · 2026-08-31 승인 · 백로그 Y-1).
 *
 * D 하나 · 100봉 · **종목당 KIS 1회.** 위 `PERIOD_PLAN`(D 3 + W 1 + M 1 = 5회)을 그대로
 * 쓰면 99종목 × 5 = 495회가 되는데, 팩터 모멘텀은 `periods.D` 만 읽고 요건은 63+1 봉이다.
 * 실측 99종목 1.9분 — 이 축은 응답(60ms)이 아니라 limiter 간격(0.8건/초)에 지배된다.
 */
export const UNIVERSE_D_PLAN = { want: 100, windowDays: 150, maxCalls: 1 }

// ---------------------------------------------------------------------------
// 날짜 — KST 기준으로 계산한다
//
// `new Date()` 의 로컬 시각을 그대로 쓰면 실행 머신의 TZ 에 따라 창이 하루 밀린다.
// 장 마감 직후(15:40 KST)에 도는 스크립트라 그 하루가 **오늘 봉의 유무**를 가른다.
// 산술은 UTC 자정 기준 Date 로 해서 DST·로컬 TZ 가 끼어들 여지를 없앤다.
// ---------------------------------------------------------------------------

export function todayKstDate(now = new Date()) {
  const p = kstParts(now)
  return new Date(Date.UTC(p.y, p.m - 1, p.d))
}

export function ymd(d) {
  return (
    `${d.getUTCFullYear()}` +
    `${String(d.getUTCMonth() + 1).padStart(2, '0')}` +
    `${String(d.getUTCDate()).padStart(2, '0')}`
  )
}

function parseYmd(s) {
  return new Date(Date.UTC(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8))))
}

const minusDays = (d, n) => new Date(d.getTime() - n * 86_400_000)

// ---------------------------------------------------------------------------
// 대상 종목 — 보유 ∪ 포착 (§1.2)
// ---------------------------------------------------------------------------

const TICKER_RE = /^\d{6}$/

/**
 * **순수 함수.** 상세 창이 열리는 대상이 보유와 포착 둘뿐이라 그 합집합이 수집 대상이다.
 *
 * 중복은 보유 쪽이 이긴다(이름이 더 정확하다 — 진입 시점에 확정된 값이다).
 * 티커 형식(6자리)을 여기서 거른다. 계획 파일에 손으로 넣은 오타가 KIS 호출 5회를
 * 태우고 실패하는 것을 앞에서 막는다.
 */
export function candleTargets(positionsData, plan) {
  const out = new Map()
  const add = (ticker, name) => {
    const t = String(ticker ?? '').trim()
    if (!TICKER_RE.test(t) || out.has(t)) return
    out.set(t, { ticker: t, name: name ? String(name) : null })
  }
  for (const p of positionsData?.positions ?? []) add(p?.ticker, p?.name)
  for (const c of plan?.candidates ?? []) add(c?.ticker, c?.name)
  return [...out.values()].sort((a, b) => (a.ticker < b.ticker ? -1 : 1))
}

/**
 * `--ticker` 로 받은 목록 → 대상. **순수 함수.**
 *
 * 형식 검사와 중복 제거를 **여기서** 한다:
 *   · 형식 — 이 값이 파일 경로(`state/candles/<ticker>.json`)가 된다. KIS 의 assertTicker 에만
 *     맡기면 호출 순서가 바뀌는 날 경로 조작이 열린다.
 *   · 중복 — 같은 티커를 두 번 주면 같은 (ticker,period,date) 가 한 배치에 두 번 실려
 *     PostgREST 가 "ON CONFLICT ... cannot affect row a second time" 로 **push 전체**를
 *     거부한다. `candleRows` 는 자기 배열 안만 접으므로 여기서 접어야 한다.
 */
export function cliTargets(tickers) {
  const bad = (tickers ?? []).filter((t) => !TICKER_RE.test(String(t).trim()))
  if (bad.length > 0) throw new Error(`ticker 는 6자리 숫자여야 합니다: ${bad.join(', ')}`)
  const out = new Map()
  for (const t of tickers ?? []) {
    const k = String(t).trim()
    if (!out.has(k)) out.set(k, { ticker: k, name: null })
  }
  return [...out.values()]
}

// ---------------------------------------------------------------------------
// 수집
// ---------------------------------------------------------------------------

/**
 * 한 종목·한 주기의 봉을 `want` 개까지 모은다. **오래된 것부터** 정렬해 반환한다.
 *
 * KIS 는 한 창에 100건까지만 주므로 창을 과거로 밀며 이어 붙인다. 창 경계의 봉이
 * 양쪽에 걸쳐 중복으로 오는데, Map 이 흡수한다.
 *
 * @param fetchFn `engine/kis/quote.mjs` 의 `getCandles` 시그니처. 테스트가 주입한다.
 */
export async function fetchSeries(ticker, period, fetchFn, { today = todayKstDate(), plan: planOverride = null } = {}) {
  // `plan` 주입은 §6.1.1 경량 패스 전용이다 — 같은 창 계산·중복 흡수 로직을 두 벌로 만들지 않는다.
  const plan = planOverride ?? PERIOD_PLAN[period]
  if (!plan) throw new Error(`알 수 없는 주기: ${period}`)

  const byDate = new Map()
  let to = today
  for (let call = 0; call < plan.maxCalls; call++) {
    const rows = await fetchFn(ticker, {
      period,
      from: ymd(minusDays(to, plan.windowDays)),
      to: ymd(to),
      // §2 불변식 4 — 수정주가. 액면분할이 섞이면 이평선이 튄다.
      adjusted: true,
    })

    let oldest = null
    for (const r of rows ?? []) {
      const d = String(r?.date ?? '')
      if (!/^\d{8}$/.test(d)) continue
      byDate.set(d, r)
      if (oldest === null || d < oldest) oldest = d
    }

    // 빈 응답 = 이 구간에 봉이 없다. 더 과거로 가도 나올 게 없다(신규 상장 종목).
    if (oldest === null) break
    if (byDate.size >= plan.want) break

    const next = minusDays(parseYmd(oldest), 1)
    // 창이 전진하지 않으면 같은 구간을 영원히 다시 부른다. maxCalls 로도 막히지만,
    // 루프 조건은 자기 자신이 지키게 둔다.
    if (next >= to) break
    to = next
  }

  return [...byDate.keys()]
    .sort()
    .slice(-plan.want)
    .map((d) => byDate.get(d))
}

/**
 * 로컬 파일과 병합한다. **새로 못 받은 주기는 옛 값을 지우지 않는다.**
 *
 * KIS 가 한 주기만 실패해도 전체를 덮어쓰면 차트가 그날 통째로 빈다. 병합해 두면
 * 실패는 "갱신이 하루 밀림" 으로 끝난다. 같은 날짜는 새 값이 이긴다(수정주가 반영).
 */
export function mergeSeries(existing, incoming, want) {
  const byDate = new Map()
  for (const c of existing ?? []) if (c?.date) byDate.set(String(c.date), c)
  for (const c of incoming ?? []) if (c?.date) byDate.set(String(c.date), c)
  return [...byDate.keys()]
    .sort()
    .slice(-want)
    .map((d) => byDate.get(d))
}

export const candleFilePath = (ticker) => statePath('candles', `${ticker}.json`)

/**
 * 손상된 캔들 파일 하나가 나머지 종목을 막지 않게 한다.
 *
 * `readJSON` 은 파싱 실패에 던진다(그게 상태 파일에는 옳다 — 데몬이 반쪽 포지션으로
 * 매매하면 안 되니까). 하지만 캔들은 표시용이고, 여기서 던지면 **그 뒤 종목이 통째로**
 * 수집되지 않는다. 못 읽은 파일은 이번에 새로 받아 덮어쓰면 그만이다.
 */
function readCandleFile(ticker) {
  try {
    return readJSON(candleFilePath(ticker))
  } catch {
    return null
  }
}

/**
 * 장전 1단계가 **이미 받은** D봉을 캐시에 병합한다 (후보 `BI` 규칙 A · KIS +0).
 *
 * **동기 함수 · 던지지 않는다.** 표시용 캐시라 실패가 선발을 죽이면 안 된다.
 * 판독과 쓰기 사이에 `await` 가 없어야 겹친 장후 수집과의 lost update 창이 ms 로 묶인다.
 *
 * @returns {{written: boolean, reason: 'written'|'unchanged'|'empty'|'bad-ticker'|'read-failed'|'write-failed'}}
 */
export function cacheDailyCandles(ticker, name, candles) {
  // 파일 경로가 되는 값이다 — `../x` 가 캐시 밖을 쓰게 두지 않는다.
  if (typeof ticker !== 'string' || !TICKER_RE.test(ticker)) return { written: false, reason: 'bad-ticker' }
  if (!Array.isArray(candles) || candles.length === 0) return { written: false, reason: 'empty' }
  const path = candleFilePath(ticker)
  // ★ 3분기 판독 — 부재·실패를 접지 마라(`readCandleFile` 의 null 금지). 잠긴 파일(EBUSY)
  //   하나가 W·M 을 지운 D-only 파일로 덮인다.
  let prev = null
  if (existsSync(path)) {
    try {
      prev = JSON.parse(readFileSync(path, 'utf8'))
      if (!prev || typeof prev !== 'object' || Array.isArray(prev)) throw new Error('객체 아님')
    } catch {
      return { written: false, reason: 'read-failed' }
    }
  }
  const prevD = Array.isArray(prev?.periods?.D) ? prev.periods.D : []
  // 다른 경로로 더 길게 쌓인 파일을 자르지 않는다(fetchUniverseCandles 와 같은 max).
  const want = Math.max(prevD.length, PERIOD_PLAN.D.want)
  const mergedD = mergeSeries(prevD, candles, want)
  // 새 정보가 없으면 쓰지 않는다 — 장후 정산이 이미 받은 종목은 여기서 빠져 경합 면이 줄어든다.
  const prevDates = new Set(prevD.map((c) => String(c?.date)))
  if (prev && mergedD.length === prevDates.size && mergedD.every((c) => prevDates.has(String(c.date)))) {
    return { written: false, reason: 'unchanged' }
  }
  // ★ 프로세스 고유 tmp — 공용 `.tmp` 는 겹친 장후 수집의 rename 을 ENOENT 로 만든다(그쪽
  //   writeJSON 은 try 밖이라 그날 캔들 수집 나머지와 미러 push 가 날아간다).
  const tmp = `${path}.${process.pid}.tmp`
  try {
    mkdirSync(dirname(path), { recursive: true })
    const data = {
      ticker,
      name: prev?.name ?? name ?? null,
      updatedAt: new Date().toISOString(),
      // periods 스프레드로 W·M 을 그대로 둔다.
      periods: { ...(prev?.periods ?? {}), D: mergedD },
    }
    writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
    renameSync(tmp, path)
    return { written: true, reason: 'written' }
  } catch {
    try {
      rmSync(tmp, { force: true })
    } catch {
      // 잔여물 정리 실패는 무시 — 다음 쓰기가 같은 이름을 덮는다.
    }
    return { written: false, reason: 'write-failed' }
  }
}

/**
 * 수집 본체.
 *
 * `date` 는 **어느 계획 파일에서 포착 종목을 읽을지**만 가른다 — 캔들 창은 항상 오늘
 * 기준이다. 과거 날짜로 재정산해도 "그날까지의 캔들" 이 아니라 오늘까지가 들어온다.
 * 캔들은 시장 사실이라 과거를 재현할 이유가 없고, 최신이 항상 옳다.
 *
 * @returns {{targets:number, ok:number, failed:string[], bars:number,
 *            pushed:number, skipped?:string, error?:string}}
 */
export async function fetchCandles({ dryRun = false, date = null, tickers = null, push = true } = {}) {
  const log = (m) => console.log(m)
  const targetDate = date ?? kstParts().isoDate

  // ★ 데몬이 살아 있으면 수집하지 않는다.
  //
  //   KIS rate limiter 는 **프로세스 단위**다(engine/kis/limiter.mjs). 데몬이 도는 중에
  //   여기서 75회를 더 태우면 합산 호출이 모의계좌 실측 한도(초당 1건)를 넘고, 넘친 쪽이
  //   데몬의 시세 조회면 EGW00201 로 실패해 **손절 감시에 구멍이 난다**(§5.3 이 경고한 상황).
  //   캔들은 표시용이라 하루 미뤄도 잃는 게 없다 — 다음 정산이 같은 구간을 다시 받는다.
  //   워크플로우 C 대로 데몬 종료 뒤에 정산하면 이 분기는 타지 않는다.
  const pid = runningDaemonPid()
  if (pid) {
    log(`⚠️ 데몬(pid ${pid}) 실행 중 — 캔들 수집을 건너뛴다. KIS 호출이 겹치면 손절 감시 시세가 밀린다.`)
    return { targets: 0, ok: 0, failed: [], bars: 0, pushed: 0, skipped: `데몬 실행 중 (pid ${pid})` }
  }

  let targets
  if (tickers?.length) {
    targets = cliTargets(tickers)
  } else {
    const positionsData = readJSON(positionsPath(dryRun)) ?? { positions: [] }
    const plan = readJSON(statePath(`plan-${targetDate}.json`))
    targets = candleTargets(positionsData, plan)
  }

  if (targets.length === 0) {
    log('수집 대상 없음 — 보유·포착 종목이 비어 있다.')
    return { targets: 0, ok: 0, failed: [], bars: 0, pushed: 0 }
  }

  // KIS 는 **여기서** 불러온다. 위에서 static import 하면 회귀 테스트가 이 모듈을
  // 읽는 것만으로 limiter 의 기동 로그와 KIS 환경변수 요구를 떠안는다.
  const { getCandles } = await import('../engine/kis/quote.mjs')

  const rows = []
  const failed = []
  let ok = 0
  let bars = 0

  for (const t of targets) {
    const label = t.name ? `${t.ticker} ${t.name}` : t.ticker
    const prev = readCandleFile(t.ticker)
    const periods = { ...(prev?.periods ?? {}) }
    const errors = []

    for (const period of PERIODS) {
      try {
        const got = await fetchSeries(t.ticker, period, getCandles)
        if (got.length === 0) {
          errors.push(`${period}: 빈 응답`)
          continue
        }
        periods[period] = mergeSeries(periods[period], got, PERIOD_PLAN[period].want)
      } catch (e) {
        // 한 종목·한 주기의 실패가 나머지를 막지 않는다. 다음 거래일 정산이 다시 받는다.
        errors.push(`${period}: ${e.message}`)
      }
    }

    if (errors.length === PERIODS.length) {
      failed.push(t.ticker)
      log(`  ✗ ${label} — ${errors.join(' · ')}`)
      continue
    }

    writeJSON(candleFilePath(t.ticker), {
      ticker: t.ticker,
      name: t.name ?? prev?.name ?? null,
      updatedAt: new Date().toISOString(),
      // **오래된 것부터**다. KIS 는 최신이 앞이지만, 차트는 왼쪽이 과거라 저장 시점에
      // 한 번 뒤집어 두면 소비처(GUI·웹·이평선 계산)가 매번 정렬하지 않는다.
      periods,
    })
    ok += 1
    for (const p of PERIODS) {
      const list = periods[p] ?? []
      bars += list.length
      rows.push(...candleRows(t.ticker, p, list))
    }
    const counts = PERIODS.map((p) => `${p}${periods[p]?.length ?? 0}`).join('/')
    log(`  ✓ ${label} — ${counts}${errors.length ? ` (일부 실패: ${errors.join(' · ')})` : ''}`)
  }

  if (!push) return { targets: targets.length, ok, failed, bars, pushed: 0 }

  const { pushCandles } = await import('../engine/mirror/candles.mjs')
  const res = await pushCandles(rows, { log: (m) => log(`  [mirror] ${m}`) })
  return { targets: targets.length, ok, failed, bars, ...res }
}

// ---------------------------------------------------------------------------
// 유니버스 경량 패스 (스펙 ③ §6.1.1 · B1)
// ---------------------------------------------------------------------------

/**
 * 유니버스 목록. **원천은 `cache/master/kospi_code.parsed.json` 하나다** — 이 파일을
 * 만드는 소유자는 `kis-master.mjs`(장후 패스 단계 3 · 후보 EU ①)이고, 여기서는 **읽기만** 한다
 * (마스터 다운로드를 여기서 새로 하지 않는다 · §6.1.1 규칙 7).
 *
 * 파일이 없으면 빈 배열 — 그날 유니버스 패스를 건너뛴다. 정산은 계속된다.
 *
 * ⚠️ `/^\d{6}$/` 필터는 §5.4 와 같은 규칙이다. KOSPI100 에는 영숫자 단축코드가 실재하고
 * (`0126Z0`), `getCandles` 가 그 형식을 거부한다.
 */
export function universeTickers() {
  let parsed = null
  try {
    // 경로는 리터럴로 둔다(`kis-master.mjs::masterParsedPath` 와 같은 파일) — 이 파일은 KIS 를 동적으로만 읽고
    // 옛 소유자(core-monthly)를 import 하면 financial-snapshot → KIS 모듈까지 딸려 왔다.
    parsed = readJSON(cachePath('master', 'kospi_code.parsed.json'))
  } catch {
    parsed = null // 손상된 마스터 캐시 하나가 정산을 죽이지 않는다
  }
  return (parsed?.tickers ?? [])
    .filter((t) => t?.kospi100 && TICKER_RE.test(String(t?.ticker ?? '')))
    .map((t) => ({ ticker: String(t.ticker), name: t.name ? String(t.name) : null }))
}

/**
 * 팩터 모멘텀 원천 조달 (스펙 ③ §6.1.1 · 리뷰 차단 B1).
 *
 * **왜 있는가:** 팩터 스코어링은 `state/candles/<ticker>.json` 의 D봉을 읽는데, 위 본체는
 * **보유 ∪ 당일 계획 후보**만 수집한다. 실측 3건이었고, 그래서 99종목 유니버스가 실제로는
 * 3종목이 되어 percentile 이 0/0.5/1 이 되고 **그 3건이 전부 상위 N 으로 실매수됐다.**
 *
 * 규약 (§6.1.1 · 후보 W §3 자기치유 · `W-2`):
 *  - 대상 = 유니버스 − `candleTargets` (겹치면 **기존 전체 계획 D251/W/M 이 이긴다**)
 *  - 기존 D 가 `PERIOD_PLAN.D.want`(251) 미만이면 **`PERIOD_PLAN.D`(최대 3회)로 수집**한다.
 *    ⛔ 경량 창(100)만 쓰면 KOSPI100 캐시가 영구 100봉이라 1단계 캐시 풀(`W-3`)의
 *    `ret250`·`sma200` 이 `null` → 추세추종 전부 fail-closed(게이트 초록인 채 0건).
 *  - 251 이상이면 경량 창 1회 + **겹침 검사** — 받은 첫 봉이 기존 마지막 봉보다 뒤면(공백 >100봉)
 *    `PERIOD_PLAN.D` 로 다시 받는다. ⛔ 겹침 없이 병합하지 마라 — 날짜가 끊긴 251봉이 되어
 *    `sma200`·`ret250` 이 **조용히 거짓**이 된다.
 *  - 병합 `want = max(기존 D 길이, PERIOD_PLAN.D.want)` — ⛔ 줄이지 마라(보유 종목 250봉 보호 승계).
 *    `UNIVERSE_D_PLAN` 상수는 불변(팩터 모멘텀 요건 63+1 · 경량 창의 정의다).
 *  - `periods` 스프레드 유지 — D-only 패스가 W·M 을 지우지 않는다
 *  - 개별 실패는 그 종목만 · 재시도 없음(다음 거래일 정산이 받는다) · **미러 push 없음**
 */
export async function fetchUniverseCandles({
  dryRun = false,
  date = null,
  log = (m) => console.log(m),
  // 테스트 주입구. 기본값은 아래에서 **동적 import** 한다 — 위에서 static import 하면 이
  // 모듈을 읽는 것만으로 limiter 기동과 KIS 환경변수 요구를 떠안는다(본체와 같은 규약).
  getCandlesImpl = null,
} = {}) {
  // 데몬 스킵 규약을 그대로 상속한다 — limiter 가 프로세스 단위라 겹치면 손절 감시 시세가
  // `EGW00201` 로 밀린다(본체와 같은 이유).
  const pid = runningDaemonPid()
  if (pid) return { targets: 0, ok: 0, failed: [], skipped: `데몬 실행 중 (pid ${pid})` }

  const universe = universeTickers()
  if (universe.length === 0) {
    return { targets: 0, ok: 0, failed: [], skipped: '마스터 파싱 캐시 없음 (cache/master/kospi_code.parsed.json)' }
  }

  const targetDate = date ?? kstParts().isoDate
  const positionsData = readJSON(positionsPath(dryRun)) ?? { positions: [] }
  const plan = readJSON(statePath(`plan-${targetDate}.json`))
  // 본체가 이미 전체 계획으로 받은 종목은 건드리지 않는다 — 같은 정산에서 두 번 부르지 않는다.
  const done = new Set(candleTargets(positionsData, plan).map((t) => t.ticker))
  const targets = universe.filter((t) => !done.has(t.ticker))
  if (targets.length === 0) return { targets: 0, ok: 0, failed: [] }

  const getCandles = getCandlesImpl ?? (await import('../engine/kis/quote.mjs')).getCandles
  const failed = []
  let ok = 0
  for (const t of targets) {
    try {
      // 수집 계획 판단용 판독 — 병합은 아래에서 **다시 읽는다**(판독과 쓰기 사이에 KIS 대기가
      // 끼면 그 사이 다른 경로의 쓰기를 덮는다 · 옛 순서의 lost update 창을 넓히지 않는다).
      const planD = readCandleFile(t.ticker)?.periods?.D
      const prevD = Array.isArray(planD) ? planD : []
      let got
      if (prevD.length < PERIOD_PLAN.D.want) {
        got = await fetchSeries(t.ticker, 'D', getCandles)
      } else {
        got = await fetchSeries(t.ticker, 'D', getCandles, { plan: UNIVERSE_D_PLAN })
        // 겹침 검사 — 첫 봉이 기존 마지막 봉 이하여야 이어 붙일 수 있다. 날짜는 YYYYMMDD 문자열.
        if (got.length > 0 && !(String(got[0].date) <= String(prevD.at(-1)?.date ?? ''))) {
          got = await fetchSeries(t.ticker, 'D', getCandles)
        }
      }
      if (got.length === 0) {
        failed.push(t.ticker)
        continue
      }
      const prev = readCandleFile(t.ticker)
      const periods = { ...(prev?.periods ?? {}) }
      // ⚠️ 이 max 가 없으면 다른 경로로 쌓인 긴 파일을 자른다.
      const want = Math.max(periods.D?.length ?? 0, PERIOD_PLAN.D.want)
      periods.D = mergeSeries(periods.D, got, want)
      writeJSON(candleFilePath(t.ticker), {
        ticker: t.ticker,
        name: prev?.name ?? t.name ?? null,
        updatedAt: new Date().toISOString(),
        periods,
      })
      ok += 1
    } catch {
      // 다음 거래일 정산이 다시 받는다. 매일 돌리는 이유가 이것이다.
      failed.push(t.ticker)
    }
  }
  if (failed.length) log(`  ✗ 유니버스 캔들 실패 ${failed.length}종목: ${failed.join(', ')}`)
  return { targets: targets.length, ok, failed }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export function parseArgs(argv) {
  const dateIdx = argv.indexOf('--date')
  let date = null
  if (dateIdx >= 0) {
    const v = argv[dateIdx + 1]
    // settle-day 와 같은 검증. `--date --dry-run` 순서면 v 가 플래그다 — 조용한 오답보다
    // 즉시 실패가 낫다.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v ?? '')) {
      throw new Error(`--date 값이 YYYY-MM-DD 형식이 아닙니다: ${v ?? '(없음)'}`)
    }
    date = v
  }
  const tickers = []
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--ticker') tickers.push(String(argv[i + 1] ?? '').trim())
  }
  return {
    date,
    dryRun: argv.includes('--dry-run'),
    push: !argv.includes('--no-push'),
    tickers: tickers.filter(Boolean),
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  console.log(
    `캔들 수집 — ${opts.date ?? kstParts().isoDate} · ${opts.dryRun ? '드라이런' : '실거래'} 보유 기준` +
      `${opts.push ? '' : ' · push 안 함'}`,
  )
  const r = await fetchCandles(opts)
  console.log(
    `\n대상 ${r.targets}종목 · 성공 ${r.ok} · 실패 ${r.failed.length}` +
      (r.failed.length ? ` (${r.failed.join(', ')})` : '') +
      ` · 봉 ${r.bars}개`,
  )
  if (r.skipped) console.log(`   미러 push 생략: ${r.skipped}`)
  else if (r.error) console.log(`   ⚠️ 미러 push 실패(${r.pushed}행까지 저장됨): ${r.error}`)
  else if (opts.push) console.log(`   미러 push: ${r.pushed}행`)
  console.log(`   로컬: ${statePath('candles')}`)
  // 전 종목이 실패해도 exit 0 이다. 이 스크립트는 워크플로우 C 의 정산 뒤에 붙는데,
  // 표시용 데이터 수집 실패가 파이프라인을 멈추면 rollover-lines 가 안 돈다.
  // 실패는 위 줄로 말한다.
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`[fetch-candles] ${e instanceof Error ? e.message : String(e)}`)
    process.exit(1)
  })
}
