#!/usr/bin/env node
/**
 * 신호 채점 — 포착 종목의 20거래일 사후 성과 (후보 T-3 세션 2)
 *   docs/WORK-2026-08-24-candidate-t3-signal-radar.md §4
 *
 * 사용:
 *   node --env-file=.env scripts/track-signals.mjs [--dry-run] [--date YYYY-MM-DD] [--no-push]
 *
 * **장후 정산이 캔들 수집을 마친 뒤에 부른다.** `settle-day.mjs` 가 배선을 갖는다.
 *
 * ── KIS 호출 (제0원칙 · 2026-08-24 사용자 승인 A안) ─────────────────────
 * **신호 1건당 정확히 1회.** 일봉은 한 창에 100건까지 오므로 20거래일 구간 전체를
 * 한 번에 받는다. 추적 중 매일 갱신하는 B안은 동시 추적 100~160종목 × 1회 =
 * 하루 +100~160회라 기각됐다. 여기 호출량은 **그날 추적이 끝나는 신호 수**와 같고,
 * 그것은 하루 신규 포착 수(5~8)와 같은 규모다.
 *
 * 그래서 `fetchSeries()` 를 쓰지 않는다 — 그쪽은 일봉 250개를 채우려고 **3회** 부른다.
 * 여기서 그걸 재사용하면 승인 범위를 조용히 3배로 넘긴다.
 *
 * **던지지 않는다.** 채점은 표시용이다. 실패해도 정산 결과는 이미 저장돼 있고,
 * 실패한 신호는 `tracking_status='failed'` 로 닫아 **다음 날 재시도하지 않는다** —
 * 무한 재시도는 호출량을 조용히 늘린다.
 */

import { pathToFileURL } from 'node:url'

import { runningDaemonPid } from '../engine/daemonPid.mjs'
import { kstParts } from '../engine/calendar.mjs'
import { candleRows } from '../engine/mirror/map.mjs'
import { patch, readConfig, select } from '../engine/mirror/rest.mjs'

/** 채점 구간 — 포착 다음 봉부터 20개. 바꾸려면 스펙을 다시 연다(§6). */
export const HORIZON_BARS = 20

/**
 * 채점 대상으로 삼기까지 기다리는 **달력** 일수.
 *
 * 20거래일은 주말만 끼면 26일, 연휴가 끼면 33일까지 늘어난다. 30일로 자르면 설·추석이
 * 낀 구간에서 봉이 20개에 못 미친 채 채점이 닫힌다 — 그 신호만 짧은 구간으로 평가되고
 * 다른 신호와 비교가 안 된다. 35일이면 어느 달력에서도 20거래일이 들어온다.
 */
export const DUE_CALENDAR_DAYS = 35

/** 조회 창의 끝 — 포착일 + 이만큼. 봉 35개 안팎이라 100건 한 창에 넉넉히 들어간다. */
const WINDOW_DAYS = 50

// ---------------------------------------------------------------------------
// 순수 함수 — 회귀 테스트가 여기를 잠근다
// ---------------------------------------------------------------------------

/**
 * 수치 변환. **null·undefined·빈 문자열은 null 로 남는다.**
 *
 * ★ `Number(null)` 도 `Number('')` 도 **0** 이다. 그대로 쓰면 익절선이 없는 신호에서
 *   `maxHigh >= 0` 이 참이 되어 **"익절선 도달" 로 기록된다** — 닿은 적 없는 선에 닿았다고
 *   주장하는 것이고, 그 값으로 선발 규칙을 고치면 근거 자체가 거짓이다. 고가·저가·종가도
 *   같다: null 이 0 으로 접히면 구간 저가가 0 원이 된다.
 *   `engine/mirror/map.mjs` 의 `num()` 이 존재하는 이유와 같은 함정이다(회귀가 실제로 잡았다).
 */
const toNum = (v) => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** 'YYYY-MM-DD' -> 'YYYYMMDD'. 캔들의 date 는 KIS 원문 형식이라 맞춰야 비교가 된다. */
export const compact = (isoDate) => String(isoDate ?? '').replaceAll('-', '')

/** 'YYYY-MM-DD' + n일 -> 'YYYYMMDD'. UTC 자정 기준이라 로컬 TZ·DST가 끼어들지 않는다. */
export function plusDays(isoDate, n) {
  const [y, m, d] = String(isoDate).split('-').map(Number)
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return ''
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return (
    `${t.getUTCFullYear()}` +
    `${String(t.getUTCMonth() + 1).padStart(2, '0')}` +
    `${String(t.getUTCDate()).padStart(2, '0')}`
  )
}

/**
 * 오늘 채점할 신호를 고른다.
 *
 * 서버 쿼리가 이미 같은 조건으로 거르지만, **여기서 한 번 더 본다.** 필터가 어긋난 채로
 * 응답이 오면(쿼리 오타·PostgREST 동작 변화) 아직 추적 중인 신호를 조기 채점하게 되고,
 * 그 신호는 짧은 구간으로 닫힌 채 다시 열리지 않는다.
 */
export function dueSignals(rows, todayIso, dueDays = DUE_CALENDAR_DAYS) {
  const today = compact(todayIso)
  return (rows ?? []).filter((s) => {
    if (s?.tracking_status !== 'tracking') return false
    if (!s?.capture_date) return false
    const due = plusDays(s.capture_date, dueDays)
    return due !== '' && due <= today
  })
}

/**
 * 봉 배열 -> 채점 결과.
 *
 * ★ **포착일 다음 봉부터 센다.** 포착 당일 봉을 넣으면 포착가와 같은 날의 등락이 성과에
 *   섞인다 — 포착가는 장중 첫 조회가라 그날 시가·종가 어느 쪽도 아니다.
 *
 * ★ **수익률을 저장하지 않는다**(§2-3). `captured_price` 와 `horizon_close` 로 화면이
 *   계산한다. 대신 `hit_stop`·`hit_target` 은 저장한다 — 구간 고가·저가는 봉이 정리되면
 *   되살릴 수 없는 **관측 결과**다.
 *
 * ★ **고가·저가는 hit 판정에만 쓴다**(§6). 수익률은 종가 기준이다 — 장중 고점에 팔 수
 *   있었다는 보장이 없다.
 *
 * @param {object} signal `signals` 행 (capture_date·stop_loss·take_profit_1)
 * @param {Array<{date:string,high:number,low:number,close:number}>} bars
 */
export function scoreSignal(signal, bars, horizon = HORIZON_BARS) {
  const from = compact(signal?.capture_date)
  const after = (bars ?? [])
    .filter((b) => /^\d{8}$/.test(String(b?.date ?? '')) && String(b.date) > from)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .slice(0, horizon)

  // 봉이 하나도 없다 = 상장폐지·거래정지·신규상장 직후 등. 채점할 수 없으니 사실대로 닫는다.
  // 0으로 채우면 "20일 뒤 -100%" 처럼 보인다.
  if (after.length === 0) {
    return {
      tracking_status: 'failed',
      bars_observed: 0,
      outcome_at: new Date().toISOString(),
    }
  }

  const nums = (key) => after.map((b) => toNum(b[key])).filter((v) => v != null)
  const highs = nums('high')
  const lows = nums('low')
  const lastClose = toNum(after[after.length - 1]?.close)

  const maxHigh = highs.length ? Math.max(...highs) : null
  const minLow = lows.length ? Math.min(...lows) : null
  const stop = toNum(signal?.stop_loss)
  const target = toNum(signal?.take_profit_1)

  return {
    tracking_status: 'done',
    bars_observed: after.length,
    horizon_close: lastClose,
    max_high: maxHigh,
    min_low: minLow,
    // 기준선이 없으면 판정하지 않는다 — false 는 "닿지 않았다" 는 주장이라 거짓이 된다.
    hit_stop: stop != null && minLow != null ? minLow <= stop : null,
    hit_target: target != null && maxHigh != null ? maxHigh >= target : null,
    outcome_at: new Date().toISOString(),
  }
}

/**
 * 매수 주문 목록 -> "이 신호로 실제 진입했나".
 *
 * 포착일 **이후**의 매수만 센다. 같은 종목을 그 전부터 들고 있었다면 그건 이 신호의
 * 결과가 아니다. 판정 불가(주문 조회 실패)는 `null` 로 남긴다 — false 는 "안 샀다" 는
 * 단정이고, 그 값으로 "사지 않은 후보의 성과" 를 집계하면 산 종목이 섞인다.
 */
export function enteredFrom(orders, signal) {
  if (!Array.isArray(orders)) return null
  const from = compact(signal?.capture_date)
  return orders.some(
    (o) =>
      String(o?.ticker) === String(signal?.ticker) &&
      String(o?.side) === 'buy' &&
      compact(String(o?.placed_at ?? '').slice(0, 10)) >= from,
  )
}

// ---------------------------------------------------------------------------
// 실행
// ---------------------------------------------------------------------------

/**
 * @returns {{due:number, done:number, failed:number, calls:number,
 *            pushed:number, skipped?:string, error?:string}}
 */
export async function trackSignals({ dryRun = false, date = null, push = true } = {}) {
  const log = (m) => console.log(m)
  const todayIso = date ?? kstParts().isoDate

  // ★ 데몬이 살아 있으면 채점하지 않는다 — `fetch-candles.mjs` 와 같은 규약이다.
  //   KIS rate limiter 는 프로세스 단위라, 겹치면 넘친 호출이 데몬의 시세 조회일 수 있고
  //   그것은 손절 감시에 구멍이 난다는 뜻이다. 채점은 하루 미뤄도 잃는 게 없다.
  const pid = runningDaemonPid()
  if (pid) {
    log(`⚠️ 데몬(pid ${pid}) 실행 중 — 신호 채점을 건너뛴다. KIS 호출이 겹치면 손절 감시 시세가 밀린다.`)
    return { due: 0, done: 0, failed: 0, calls: 0, pushed: 0, skipped: `데몬 실행 중 (pid ${pid})` }
  }

  let cfg
  try {
    cfg = readConfig()
  } catch (e) {
    return { due: 0, done: 0, failed: 0, calls: 0, pushed: 0, skipped: `미러 미설정: ${e.message}` }
  }

  // 채점 대상 — 서버에서 1차로 거른다(전건을 끌어오면 이력이 쌓일수록 응답이 커진다).
  let rows
  try {
    rows = await select(
      cfg,
      'signals',
      `select=*&tracking_status=eq.tracking&dry_run=is.${dryRun}` +
        `&capture_date=lte.${todayIso}&order=capture_date.asc`,
    )
  } catch (e) {
    return { due: 0, done: 0, failed: 0, calls: 0, pushed: 0, error: `signals 조회 실패: ${e.message}` }
  }

  const due = dueSignals(rows, todayIso)
  if (due.length === 0) {
    log('채점 대상 없음 — 20거래일이 지난 추적 중 신호가 없다.')
    return { due: 0, done: 0, failed: 0, calls: 0, pushed: 0 }
  }
  log(`채점 대상 ${due.length}건 (KIS ${due.length}회 예정 — 신호당 1회)`)

  // 진입 여부 대조용 매수 주문 — **한 번만 조회한다**(KIS 아님, Supabase 라 비용 0).
  // 실패하면 `entered` 를 건드리지 않는다(null 유지) — 지어내지 않는다.
  let orders = null
  try {
    const oldest = due[0].capture_date
    orders = await select(
      cfg,
      'orders',
      `select=ticker,side,placed_at&side=eq.buy&dry_run=is.${dryRun}&placed_at=gte.${oldest}`,
    )
  } catch (e) {
    log(`  ⚠️ orders 조회 실패 — entered 를 채우지 않는다: ${e.message}`)
  }

  const { getCandles } = await import('../engine/kis/quote.mjs')

  const candleAcc = []
  let done = 0
  let failed = 0
  let calls = 0

  for (const s of due) {
    const label = s.name ? `${s.ticker} ${s.name}` : s.ticker
    let result
    try {
      // ★ 신호당 1회. `fetchSeries` 를 쓰면 3회가 된다(승인 범위 초과).
      const bars = await getCandles(s.ticker, {
        period: 'D',
        from: compact(s.capture_date),
        to: plusDays(s.capture_date, WINDOW_DAYS),
        adjusted: true,
      })
      calls += 1
      result = scoreSignal(s, bars)
      // 받은 봉은 candles 에도 올린다 — **추가 호출 0**이고, 웹 차트가 그 구간을 갖게 된다.
      if (Array.isArray(bars) && bars.length) candleAcc.push(...candleRows(s.ticker, 'D', bars))
    } catch (e) {
      calls += 1
      log(`  ✗ ${label} — 조회 실패: ${e.message}`)
      result = { tracking_status: 'failed', bars_observed: null, outcome_at: new Date().toISOString() }
    }

    const entered = enteredFrom(orders, s)
    if (entered !== null) result.entered = entered

    try {
      await patch(
        cfg,
        'signals',
        `ticker=eq.${encodeURIComponent(s.ticker)}&capture_date=eq.${s.capture_date}` +
          `&dry_run=is.${dryRun}&tracking_status=eq.tracking`,
        result,
        'return=minimal',
      )
      if (result.tracking_status === 'done') {
        done += 1
        const pct =
          result.horizon_close != null && Number(s.captured_price) > 0
            ? ((result.horizon_close / Number(s.captured_price) - 1) * 100).toFixed(2)
            : '?'
        log(
          `  ✓ ${label} — ${result.bars_observed}봉 · ${pct}%` +
            `${result.hit_stop ? ' · 손절선 터치' : ''}${result.hit_target ? ' · 익절선 도달' : ''}` +
            `${entered === true ? ' · 진입함' : ''}`,
        )
      } else {
        failed += 1
        log(`  ⚠️ ${label} — 채점 불가로 닫음(재시도하지 않는다)`)
      }
    } catch (e) {
      // PATCH 실패는 다음 실행이 다시 시도한다(status 가 아직 'tracking' 이라 대상에 남는다).
      log(`  ✗ ${label} — 기록 실패(다음 실행이 재시도): ${e.message}`)
    }
  }

  if (!push || candleAcc.length === 0) return { due: due.length, done, failed, calls, pushed: 0 }

  const { pushCandles } = await import('../engine/mirror/candles.mjs')
  const res = await pushCandles(candleAcc, { log: (m) => log(`  [mirror] ${m}`) })
  return { due: due.length, done, failed, calls, ...res }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2)
  const dateIdx = args.indexOf('--date')
  const r = await trackSignals({
    dryRun: args.includes('--dry-run'),
    date: dateIdx >= 0 ? args[dateIdx + 1] : null,
    push: !args.includes('--no-push'),
  })
  if (r.skipped) console.log(`생략: ${r.skipped}`)
  else if (r.error) console.log(`실패: ${r.error}`)
  else console.log(`\n대상 ${r.due}건 · 채점 ${r.done} · 불가 ${r.failed} · KIS ${r.calls}회 · 캔들 ${r.pushed}행`)
}
