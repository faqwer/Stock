#!/usr/bin/env node
/**
 * 후보 W `W-1` — KOSPI100 캐시 풀의 후보 공급량 재현 (docs/archive/WORK-2026-09-28-w-candidate-pool.md §7)
 *
 *   node --env-file=.env scripts/analysis/w-pool-study.mjs              # KIS 수집(~400건 · ~8분) + 표
 *   node --env-file=.env scripts/analysis/w-pool-study.mjs --no-fetch   # KIS 0건 · 캐시만 판독
 *
 * **매매 경로가 아니다.** 어디서도 import 되지 않고 `test-gate` 에 등록하지 않는다(환경 데이터 ·
 * `entry-fill-study` 선례). 산식은 전부 엔진 것을 import 한다 — 사본을 두지 않는다.
 *
 * 쓰는 곳은 `cache/analysis/w-pool/<ticker>.json` 하나다. ⛔ `state/candles/` 에 쓰지 마라
 * (운영 캐시와 경합 · 길이 규약 오염 · §7-1).
 */

import { existsSync, readdirSync } from 'node:fs'

import { kstParts } from '../../engine/calendar.mjs'
import { acquireBuildPlanLock, runningDaemonPid } from '../../engine/daemonPid.mjs'
import { cachePath, statePath } from '../../engine/paths.mjs'
import { loadSettings, loadStrategies, readJSON, resolveActiveStrategies, writeJSON } from '../../engine/state.mjs'
import { MOMENTUM_CONDITIONS, MOMENTUM_INDICATORS, matchesCandidate, strategyRules } from '../../engine/strategyRules.mjs'
import { enrich, filterByRegime } from '../screen-candidates.mjs'
import { fetchSeries, todayKstDate, universeTickers } from '../fetch-candles.mjs'

const NO_FETCH = process.argv.includes('--no-fetch')
const REPLAY_DAYS = 60
// 251(PERIOD_PLAN.D.want · ret250 요건) + 재현 60거래일. 창·호출 상한은 PERIOD_PLAN.D 와 같은 계산
// (150일 ≈ 100봉/회) — 311봉이면 4회. 99종목 × 4 ≈ 400건(§11 Q1 승인 범위).
const STUDY_D_PLAN = { want: 251 + REPLAY_DAYS, windowDays: 150, maxCalls: 4 }
const REGIMES = ['UPTREND', 'SIDEWAYS', 'CORRECTION']
const PASS_RATIO = 0.5 // §11 Q2 사용자 판정 — 측정 전에 고정
const dir = cachePath('analysis', 'w-pool')
const fileOf = (t) => cachePath('analysis', 'w-pool', `${t}.json`)
const fin = (v) => typeof v === 'number' && Number.isFinite(v)
const err = (m) => process.stderr.write(`${m}\n`)

// ---------------------------------------------------------------------------
// 실행 가드 — 수집 모드만. `--no-fetch` 는 KIS 를 부르지 않으므로 막을 이유가 없다.
//
// 시각의 원천은 TS(`gui/main/premarket.ts::STAGE_TIMES[0]` 08:00 · `daemonControl.ts::AUTO_START_TIMES`
// 08:55 · 자동 START 지연 상한 09:20 · `postmarket.ts` 15:50~22:00)라 .mjs 가 import 할 수 없고,
// 15:40(데몬 종료)은 이 분석 스크립트의 실측 당시 리터럴로 남긴다 — 현행 원천은 `engine/calendar.mjs::DAEMON_END_HHMM`(DI-2 이후 import 가능 · 분석 도구라 미이행).
// 장중 창을 "거래일" 이 아니라 **평일**로 거는 이유: 달력 오판일(`AW`)에도 다른 PC 데몬이 같은 앱키로
// 돌 수 있다 — 분석 도구는 기다리는 쪽이 싸다.
// ⛔ 우회 플래그를 만들지 마라(지시 · 같은 앱키의 limiter 는 프로세스 간 공유가 안 된다).
//
// ★ **시작 1회가 아니라 매 종목 직전에 다시 판정한다** (W-1 리뷰 race:). 07:50 에 돌던 수집이
//   08:00 에 편성 락을 쥐고 있으면 1단계 screen-candidates 가 exit 1(재시도 대상 아님)로 그날 죽고,
//   장후 자동 패스(편성 락을 안 본다)와는 KIS 가 겹친다. CLI 데몬 기동도 락을 안 보므로 pid
//   재확인이 유일한 감지다.
// ---------------------------------------------------------------------------
const minOf = (hh, mm) => hh * 60 + mm
/** 1단계 시각 — 원천 `STAGE_TIMES[0]` ('08:00'). 아래 두 경계는 여기서만 파생한다. */
const STAGE1_MIN = minOf(8, 0)
// 시작 거부 07:30 = 08:00 − 30분 — 예상 소요 ~8.3분의 3배 이상(지연·재시도 꼬리 흡수 · 사용자 판정).
const START_CUTOFF_MIN = STAGE1_MIN - 30
// 반복 중 중단 07:45 = 08:00 − 15분 — 한 종목 최악(4회 × 캔들 타임아웃 15초)이 끝나도 락이 08:00 전에 풀린다.
const LOOP_CUTOFF_MIN = STAGE1_MIN - 15
const PREMARKET_END_MIN = minOf(9, 20) // 자동 START 지연 상한
const INTRADAY = [minOf(8, 55), minOf(15, 40)] // 자동 START ~ 데몬 종료
// 장후 패스 완료 뒤 여유 — finishedAt 뒤 core-monthly·sync-state 꼬리(다른 PC 포함)를 비켜 간다(사용자 판정).
const POSTMARKET_GRACE_MS = 10 * 60_000

/** 수집을 막을 사유 문자열, 없으면 null. `inLoop` 면 장전 경계가 07:45 로 늦춰진다. */
function fetchBlockReason({ inLoop = false } = {}) {
  const k = kstParts()
  const m = minOf(k.hh, k.mm)
  const weekday = k.wday >= 1 && k.wday <= 5
  const at = `KST ${k.isoDate} ${String(k.hh).padStart(2, '0')}:${String(k.mm).padStart(2, '0')}`
  const pre = inLoop ? LOOP_CUTOFF_MIN : START_CUTOFF_MIN
  const hm = (x) => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`
  if (m >= pre && m < PREMARKET_END_MIN) {
    return `장전 창 ${hm(pre)}~09:20 (1단계 08:00·자동 START·2단계가 같은 앱키를 쓴다 · ${at})`
  }
  if (weekday && m >= INTRADAY[0] && m < INTRADAY[1]) {
    return `평일 장중 08:55~15:40 (데몬이 이 PC 또는 다른 PC 에서 같은 앱키로 돈다 · ${at})`
  }
  if (weekday && m >= INTRADAY[1]) {
    // 장후 자동 패스 마커(`gui/main/postmarket.ts` · 판독 규약 그대로: 손상 = 부재 · date 문자열만 신뢰).
    // ⚠️ 다른 PC 의 GUI 가 패스의 주인이면 이 PC 마커로는 모른다 — 그 경우 이 가드는 거부 쪽으로 기운다.
    let marker = null
    try {
      marker = readJSON(statePath('postmarket-run.json'))
    } catch {
      marker = null
    }
    const ranToday = !!marker && typeof marker.date === 'string' && marker.date === k.isoDate
    if (!ranToday) {
      return m >= minOf(22, 0)
        ? `평일 22:00 이후인데 오늘 장후 자동 패스 기록이 없다 — 오늘 패스 미실행일이다(GUI 꺼짐 등). 다음 07:30 전·주말에 돌리거나 GUI 장후 패스를 먼저 끝낸다 (${at})`
        : `평일 15:40 이후인데 오늘 장후 자동 패스 기록이 없다 — 15:50~22:00 창의 패스가 언제든 시작될 수 있다 (${at})`
    }
    // finishedAt 이 null 이면 패스가 도는 중이다(GUI 가 도중에 죽었어도 그날은 그렇게 남는다 — 거부가 안전).
    if (!marker.finishedAt) return `장후 자동 패스가 실행 중이다 (state/postmarket-run.json finishedAt 없음 · ${at})`
    const done = Date.parse(marker.finishedAt)
    if (!Number.isFinite(done)) return `장후 패스 finishedAt 판독 불가 (${JSON.stringify(marker.finishedAt)} · ${at})`
    if (Date.now() - done < POSTMARKET_GRACE_MS) {
      return `장후 패스 종료(${marker.finishedAt}) 뒤 10분이 지나지 않았다 (${at})`
    }
  }
  const pid = runningDaemonPid()
  if (pid) return `데몬 실행 중 (pid ${pid})`
  return null
}

// ---------------------------------------------------------------------------
// 수집
// ---------------------------------------------------------------------------
async function fetchAll(universe) {
  const refuse = (why) => {
    err(`수집 거부 — ${why}. 캐시만 보려면 --no-fetch.`)
    process.exit(1)
  }
  const block = fetchBlockReason()
  if (block) refuse(block)
  // 편성 락 — screen-candidates·core-monthly·재배치와 KIS 를 겹치지 않게 한다(write-then-check ·
  // 데몬·재배치 재확인 포함). GUI 자동 START 도 이 락을 지연 사유로 본다. 실패 메시지는 락이 낸다.
  let lock
  try {
    lock = acquireBuildPlanLock()
  } catch (e) {
    refuse(e.message)
  }
  const { getCandles } = await import('../../engine/kis/quote.mjs') // limiter·타임아웃 경유
  // `BD` 규약 — 요청 끝을 KST 전일로. 실행일의 자리표시·부분 봉이 캐시·유동성 분포에 섞이지 않게.
  const today = todayKstDate()
  const prevDay = new Date(today.getTime() - 86_400_000)
  const failed = []
  try {
    for (const [i, u] of universe.entries()) {
      const why = fetchBlockReason({ inLoop: true })
      if (why) {
        // 받은 캐시는 남긴다 — 다음 허용 시각에 다시 돌리면 덮어쓴다.
        failed.push(`중단(${why}) — 미수집 ${universe.length - i}종목`)
        err(`  수집 중단 — ${why}`)
        break
      }
      lock.touch() // 편성 락 나이 상한(15분)보다 길게 돈다
      try {
        const bars = await fetchSeries(u.ticker, 'D', getCandles, { plan: STUDY_D_PLAN, today: prevDay })
        if (bars.length === 0) throw new Error('봉 0개')
        writeJSON(fileOf(u.ticker), { ticker: u.ticker, name: u.name, fetchedAt: new Date().toISOString(), bars })
        err(`  [${i + 1}/${universe.length}] ${u.ticker} ${bars.length}봉`)
      } catch (e) {
        failed.push(`${u.ticker}(${e.message})`)
        err(`  [${i + 1}/${universe.length}] ${u.ticker} 실패: ${e.message}`)
      }
    }
  } finally {
    lock.release() // 재현(KIS 0건) 동안 락을 쥐지 않는다
  }
  return failed
}

// ---------------------------------------------------------------------------
// 판독 — 캐시는 우리가 쓴 파일이지만 손상·손편집을 가정한다
// ---------------------------------------------------------------------------
function loadBars(ticker) {
  let j
  try {
    j = readJSON(fileOf(ticker))
  } catch (e) {
    return { error: `JSON 손상: ${e.message}` }
  }
  if (!j) return { error: '파일 없음' }
  const bars = j.bars
  if (!Array.isArray(bars) || bars.length === 0) return { error: 'bars 없음' }
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    if (!/^\d{8}$/.test(String(b?.date ?? '')) || !fin(b.close) || (i > 0 && b.date <= bars[i - 1].date)) {
      return { error: `봉 형식 오류 (index ${i}: ${JSON.stringify(b)?.slice(0, 80)})` }
    }
  }
  return { bars }
}

/**
 * 20일 평균 close×volume — 근사 거래대금(§5 · 캔들에 거래대금 필드가 없다). 20봉 미만·결측이면 null.
 */
function avgTradeValue20(bars) {
  const w = bars.slice(-20)
  if (w.length < 20 || !w.every((b) => fin(b.close) && fin(b.volume))) return null
  return w.reduce((s, b) => s + b.close * b.volume, 0) / 20
}

const toUtc = (ymd) => new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)))

/**
 * 캐시를 KIS `getCandles` 처럼 보이게 한다 — `enrich` → `fetchCandlesResilient` → `fetchSeries` 의 창·
 * `date <= d-1` 요청 범위(`BD`)를 **그대로** 태우기 위해서다(슬라이스 규약을 여기서 재발명하지 않는다).
 * KIS 처럼 창마다 최신 100건 · 최신이 앞.
 */
const cacheFetchFn = (bars) => async (_t, { from, to }) =>
  bars.filter((b) => b.date >= from && b.date <= to).slice(-100).reverse()

/** 후보 1건(enrich 결과)의 집계 단위. */
function evaluate(c, activeKeys) {
  const ind = c.indicators
  const enough = MOMENTUM_INDICATORS.every((k) => fin(ind?.[k]))
  const cond = Object.fromEntries(
    Object.entries(MOMENTUM_CONDITIONS).map(([k, f]) => [k, enough && f(ind)]),
  )
  const strat = Object.fromEntries(Object.keys(strategyRules).map((k) => [k, matchesCandidate(c, k)]))
  const active = {}
  for (const r of REGIMES) {
    const keys = activeKeys[r]
    active[r] = keys ? filterByRegime([c], r).length === 1 && keys.some((k) => matchesCandidate(c, k)) : null
  }
  return { enough, cond, momOk: enough && Object.values(cond).every(Boolean), strat, active }
}

function tally(rows, activeKeys) {
  const t = {
    n: rows.length,
    lack: 0,
    cond: Object.fromEntries(Object.keys(MOMENTUM_CONDITIONS).map((k) => [k, 0])),
    momOk: 0,
    strat: Object.fromEntries(Object.keys(strategyRules).map((k) => [k, 0])),
    active: Object.fromEntries(REGIMES.map((r) => [r, activeKeys[r] ? false : null])),
  }
  for (const c of rows) {
    const e = evaluate(c, activeKeys)
    if (!e.enough) t.lack += 1
    for (const k in e.cond) t.cond[k] += e.cond[k] ? 1 : 0
    t.momOk += e.momOk ? 1 : 0
    for (const k in e.strat) t.strat[k] += e.strat[k] ? 1 : 0
    for (const r of REGIMES) if (e.active[r]) t.active[r] = true
  }
  return t
}

const quantiles = (xs) => {
  if (xs.length === 0) return '표본 0'
  const s = [...xs].sort((a, b) => a - b)
  const q = (p) => s[Math.max(0, Math.ceil(p * s.length) - 1)]
  const krw = (v) => `${(v / 1e8).toFixed(1)}억원`
  return `n=${s.length} · min ${krw(s[0])} · p10 ${krw(q(0.1))} · 중앙값 ${krw(q(0.5))}`
}

// ---------------------------------------------------------------------------
// 본체
// ---------------------------------------------------------------------------
const STRAT_ABBR = {
  'turtle-20d-breakout': 'TUR',
  'volatility-breakout-lw': 'LW',
  'bollinger-squeeze-breakout': 'BSQ',
  'bollinger-lower-reversion': 'BLR',
  'rsi2-pullback': 'RS2',
  'macd-cross': 'MAC',
  'golden-cross-align': 'GCA',
  'chaikin-ad-line': 'CAD',
}
const abbr = (k) => STRAT_ABBR[k] ?? k
const COND_ABBR = { ret63: 'r63', ret126: 'r126', ret250: 'r250', aboveSma200: '>200', ma200Rising: 'slp', nearHigh50w: '50w' }
const iso = (d) => (d ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : '?')
const yn = (v) => (v === null ? '?' : v ? 'Y' : '.')

async function main() {
  const universe = universeTickers()
  if (universe.length === 0) {
    err(`KOSPI100 목록 없음 — ${cachePath('master', 'kospi_code.parsed.json')} (core-monthly 가 만든다)`)
    process.exit(1)
  }

  const fetchFailed = NO_FETCH ? [] : await fetchAll(universe)

  // 활성 전략 — 로컬 전략 맵·설정 그대로. 판독 실패를 빈 집합으로 접지 않는다(null = 산출 불가).
  const settings = loadSettings()
  const strategies = loadStrategies()
  const activeKeys = {}
  const activeNote = []
  for (const r of REGIMES) {
    const { list, warnings } = resolveActiveStrategies({ regime: r }, settings, strategies)
    activeKeys[r] = list.length > 0 ? list.map((x) => x.key) : null
    activeNote.push(
      `  ${r}: ${list.length > 0 ? list.map((x) => abbr(x.key)).join(',') : '판독 실패 · 산출 불가'}` +
        (warnings.length ? ` (경고: ${warnings.join(' · ')})` : ''),
    )
  }
  let todayRegime = null
  try {
    const rj = readJSON(statePath('regime.json'))
    todayRegime = rj?.regime ? { regime: String(rj.regime), asOf: rj.asOfDate ?? '?' } : null
  } catch {
    todayRegime = null
  }

  // 캐시 판독
  const series = new Map()
  const loadErrors = []
  for (const u of universe) {
    const r = loadBars(u.ticker)
    if (r.error) loadErrors.push(`${u.ticker}(${r.error})`)
    else series.set(u.ticker, r.bars)
  }
  if (series.size === 0) {
    err(`캐시가 비었다 — ${dir}. --no-fetch 없이 수집부터.`)
    process.exit(1)
  }

  const allDates = [...new Set([...series.values()].flatMap((b) => b.map((x) => x.date)))].sort()
  const days = allDates.slice(-REPLAY_DAYS)

  // 재현 — d 마다 `date <= d-1` 봉만(enrich 의 요청 범위가 자른다)
  const perDay = []
  for (const d of days) {
    const rows = []
    for (const [ticker, bars] of series) {
      const c = await enrich({ ticker }, { fetchFn: cacheFetchFn(bars), today: toUtc(d) })
      if (c) rows.push(c)
    }
    perDay.push({ d, t: tally(rows, activeKeys) })
  }

  // 거래량 풀 대조 — 1단계 산출(국면 필터·15건 컷 **이후** 표본)
  const stage1 = []
  const poolLiq = []
  const sdir = statePath()
  const s1files = existsSync(sdir) ? readdirSync(sdir).filter((f) => /^premarket-stage1-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort() : []
  for (const f of s1files) {
    let j
    try {
      j = readJSON(statePath(f))
    } catch (e) {
      stage1.push({ f, error: `JSON 손상: ${e.message}` })
      continue
    }
    const cands = Array.isArray(j?.candidates) ? j.candidates : null
    if (!cands) {
      stage1.push({ f, error: 'candidates 없음' })
      continue
    }
    const regime = typeof j.regime === 'string' ? j.regime : null
    const keys = REGIMES.includes(regime) ? { ...Object.fromEntries(REGIMES.map((r) => [r, null])), [regime]: activeKeys[regime] } : {}
    stage1.push({ f, regime, poolSize: j.poolSize, filteredSize: j.filteredSize, t: tally(cands, keys) })
    // 같은 지표(20일 평균 close×volume) — 운영 캔들 캐시를 **읽기만** 한다 · asOfDate 전일까지
    const cutoff = String(j.asOfDate ?? '').replaceAll('-', '')
    for (const c of cands) {
      try {
        const D = readJSON(statePath('candles', `${c.ticker}.json`))?.periods?.D
        if (!Array.isArray(D) || !/^\d{8}$/.test(cutoff)) continue
        const v = avgTradeValue20(D.filter((b) => String(b?.date) < cutoff))
        if (v !== null) poolLiq.push(v)
      } catch {
        /* 손상 캔들 파일은 표본에서 뺀다 */
      }
    }
  }

  // ── 출력 ──
  const condKeys = Object.keys(MOMENTUM_CONDITIONS)
  const stratKeys = Object.keys(strategyRules)
  const head = ['날짜', '표본', '부족', ...condKeys.map((k) => COND_ABBR[k]), '모멘텀', ...stratKeys.map(abbr), 'U', 'S', 'C']
  const line = (cells) => cells.map((c, i) => String(c).padStart(i === 0 ? 10 : 5)).join(' ')
  const out = []
  out.push(`# W-1 KOSPI100 캐시 풀 재현 — ${iso(days[0])} ~ ${iso(days.at(-1))} (${days.length}거래일 · 종목 ${series.size}/${universe.length})`)
  out.push(`모드: ${NO_FETCH ? '--no-fetch (KIS 0건)' : `수집 (실패·중단 ${fetchFailed.length}건)`} · 캐시 ${dir}`)
  if (fetchFailed.length) out.push(`수집 실패: ${fetchFailed.join(', ')}`)
  if (loadErrors.length) out.push(`판독 제외 ${loadErrors.length}종목: ${loadErrors.join(', ')}`)
  out.push(`오늘 국면: ${todayRegime ? `${todayRegime.regime} (regime.json asOfDate ${todayRegime.asOf})` : '판독 실패'}`)
  out.push('활성 전략 (settings·strategies 로컬 판독):', ...activeNote)
  out.push('')
  out.push(line(head))
  const sum = { n: 0, lack: 0, momOk: 0, cond: {}, strat: {} }
  for (const { d, t } of perDay) {
    sum.n += t.n
    sum.lack += t.lack
    sum.momOk += t.momOk
    for (const k of condKeys) sum.cond[k] = (sum.cond[k] ?? 0) + t.cond[k]
    for (const k of stratKeys) sum.strat[k] = (sum.strat[k] ?? 0) + t.strat[k]
    out.push(line([iso(d), t.n, t.lack, ...condKeys.map((k) => t.cond[k]), t.momOk, ...stratKeys.map((k) => t.strat[k]), ...REGIMES.map((r) => yn(t.active[r]))]))
  }
  out.push(line(['합계', sum.n, sum.lack, ...condKeys.map((k) => sum.cond[k] ?? 0), sum.momOk, ...stratKeys.map((k) => sum.strat[k] ?? 0), '', '', '']))
  out.push('')
  for (const r of REGIMES) {
    const mark = todayRegime?.regime === r ? ' · 오늘 국면' : ''
    if (!activeKeys[r]) {
      out.push(`활성 전략 부합 ≥1 인 날 비율 [${r}${mark}]: 산출 불가(활성 전략 판독 실패) · 판정 기준 ${PASS_RATIO * 100}%`)
      continue
    }
    const hit = perDay.filter((x) => x.t.active[r]).length
    const pct = days.length ? ((hit / days.length) * 100).toFixed(1) : '—'
    out.push(`활성 전략 부합 ≥1 인 날 비율 [${r}${mark}]: ${hit}/${days.length} = ${pct}% · 판정 기준 ${PASS_RATIO * 100}%`)
  }
  out.push('')
  out.push(`## 거래량 풀 대조 (state/premarket-stage1-*.json · ${stage1.length}파일 · 국면 필터·15건 컷 이후 표본)`)
  out.push(line(['파일', '국면', '풀', '필터', '표본', '부족', '모멘텀', ...stratKeys.map(abbr), '활성≥1']))
  for (const s of stage1) {
    const date = s.f.slice('premarket-stage1-'.length, -'.json'.length)
    if (s.error) {
      out.push(`${date} 판독 실패: ${s.error}`)
      continue
    }
    out.push(line([date, s.regime ?? '?', s.poolSize ?? '?', s.filteredSize ?? '?', s.t.n, s.t.lack, s.t.momOk, ...stratKeys.map((k) => s.t.strat[k]), yn(REGIMES.includes(s.regime) ? s.t.active[s.regime] : null)]))
  }
  out.push('')
  out.push('## 유동성 — 20일 평균 close×volume (근사 거래대금 · 캔들에 거래대금 필드 없음)')
  out.push(`KOSPI100 (캐시 최신 20봉): ${quantiles([...series.values()].map(avgTradeValue20).filter((v) => v !== null))}`)
  out.push(`거래량 풀 (1단계 후보 × state/candles · asOfDate 전일까지): ${quantiles(poolLiq)}`)
  out.push('')
  out.push('범례: 부족=모멘텀 지표 결측(251봉 미만 등) · r63/r126/r250/>200/slp/50w = §7.9 6조건 각각 · 모멘텀=6조건 전부 · 전략 열=국면 필터 없이 규칙 부합 수')
  out.push('      U/S/C = 그 국면 필터 통과 ∧ 그 국면 활성 전략 부합 종목 ≥1 (Y · . · ?=판독 실패) · 15건 컷 미적용 · 가격대(3,000~1,000,000원) 필터 미적용')
  out.push(`      전략: ${stratKeys.map((k) => `${abbr(k)}=${k}`).join(' ')}`)
  out.push('각주 ① 생존 편향 — 현재 KOSPI100 편입 종목만으로 과거를 재현했다(편출 종목 누락).')
  out.push('각주 ② 국면 편중 — 재현 기간의 실제 국면이 한쪽에 몰려 있을 수 있다(날짜별 실제 국면은 재현하지 않았다).')
  out.push('각주 ③ 투자 성과가 아니라 후보 공급량이다 — 부합 = 진입·수익이 아니다.')
  out.push('투자 자문 아님 · 모의투자 성과는 실거래를 보장하지 않는다.')
  process.stdout.write(out.join('\n') + '\n')
}

main().catch((e) => {
  err(`[w-pool-study] ${e instanceof Error ? e.stack : String(e)}`)
  process.exit(1)
})
