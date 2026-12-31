#!/usr/bin/env node
/**
 * 후보 `HB` — 종가에 사서 다음 날 시가에 파는 전략의 **고르기** (스펙 docs/WORK-2026-12-30-hb-overnight-engine-merge-spec.md R1~R3)
 *
 *   node --env-file=.env scripts/night-pick.mjs      # GUI 타이머가 거래일 15:05 에 띄운다 · 전략이 꺼져 있으면 KIS·KRX 0회로 끝난다
 *
 * 15:20 에 멈춘 시세를 받아 순위를 매기고 `state/night-plan-<날짜>.json` 하나를 쓴다. **사는 것은 데몬이다.**
 *
 * ── 이 파일의 계약 ──────────────────────────────────────────────────────────
 *  1. ⛔ 주문 모듈(`engine/kis/order.mjs`·`engine/executor.mjs`)을 import 하지 마라 — 주문 경로는 데몬 하나다.
 *  2. ⛔ KIS 는 limiter 역할이 `guest` 일 때만 부른다. 기본값(exclusive)은 데몬과 한도를 나누지 않아 손절 시세가 밀린다.
 *     역할은 import 시점의 env 로 정해지므로 부모(이 파일)가 자식(이 파일 `--worker`)의 env 에 심는다.
 *  3. ⛔ 못 받은 묶음을 빼고 고르지 마라 — 점수가 전 종목 사이의 순위라 결과가 달라진다. 하나라도 비면 파일을 쓰지 않는다.
 *  4. 계산은 `scripts/analysis/night-model.mjs` 1벌이다(재확인 계산기와 공유). 규칙·문턱을 여기서 고치지 마라.
 * ──────────────────────────────────────────────────────────────────────────
 * 면책: 투자 자문이 아니다. 과거 성적은 앞으로의 수익을 보장하지 않는다.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { isTradingDay, kstParts, lateOpenMinutes, nextTradingDay, previousTradingDay } from '../engine/calendar.mjs'
import { runningDaemonPid } from '../engine/daemonPid.mjs'
import { timeoutMessage } from '../engine/httpTimeout.mjs'
import { commonHeaders, getToken, kisConfig, noteTokenFailure } from '../engine/kis/auth.mjs'
import { acquire, LIMITER_ROLE_ENV, limiterRole } from '../engine/kis/limiter.mjs'
import { nightPlanFile, OVERNIGHT_KEY } from '../engine/nightClose.mjs'
import { sendText } from '../engine/notify/telegram.mjs'
import { cachePath, REPO_ROOT, statePath } from '../engine/paths.mjs'
import { loadSettings, loadStrategies, readJSON, resolveActiveStrategies, writeJSON } from '../engine/state.mjs'
import { AGE_FROM, common, openBars, push, rank } from './analysis/night-model.mjs'

const SELF = fileURLToPath(import.meta.url)
const MODEL_FILE = join(REPO_ROOT, 'scripts', 'analysis', 'night-check-model-2026.json')
/** 시세 한 건을 본문까지 기다리는 시간 — 15:20 무렵 응답이 5초를 넘기도 한다(모의 스펙 F17 · env 로 받지 않는다). */
const QUOTE_TIMEOUT_MS = 10_000
export const GROUP = 30
export const MAX_RETRY = 15
const PICKS = 60
const DAY_MS = 86_400_000

const kst = (t = Date.now()) => new Date(t + 9 * 3600_000).toISOString().slice(0, 19)
const at = (hms, day = kst().slice(0, 10)) => Date.parse(`${day}T${hms}+09:00`)
const say = (s) => console.log(`${kst().slice(11)}  ${s}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)))
const num = (v) => (v === undefined || v === null || String(v).trim() === '' ? NaN : Number(v)) // 빈 칸을 0 으로 읽지 않는다

// ── 순수 함수(게이트가 부른다) ─────────────────────────────────────────────

/** R1 — 돌지 않는 까닭(문자열) 또는 null. KIS·KRX 0. */
export function skipReason({ now, regime, settings, strategies, daemonPid, heartbeat }) {
  const today = kstParts(now).isoDate
  if (!isTradingDay(now)) return '거래일이 아니다'
  if (lateOpenMinutes(now) || lateOpenMinutes(nextTradingDay(now))) return '오늘이나 다음 거래일의 개장이 늦다'
  if (regime?.asOfDate !== today) return '오늘 국면이 없다'
  if (regime.regime === 'DOWNTREND') return '하락장이다'
  const s = resolveActiveStrategies(regime, settings, strategies).list.find((x) => x.key === OVERNIGHT_KEY)
  if (!s || s.strategy.allow_new_entry === false) return '전략이 꺼져 있다'
  if (!daemonPid || heartbeat?.pid !== daemonPid) return '데몬이 떠 있지 않다'
  if (kst(now.getTime()).slice(11) >= '15:20:00') return '15:20 이 지났다'
  return null
}

/** 조회 대상 — 보통주 · 전일 종가 ≥ 900원 · 전일까지 20일 평균 거래대금 ≥ 7억(F7 · 문턱은 실제 규칙보다 넉넉하다). `e` = 전일의 날 번호. */
export function universe(H, e) {
  const out = []
  for (const [c, x] of H) {
    const p = x.b.get(e)
    if (!p || !common(c, x.nm) || !(p[5] >= 900)) continue
    let sum = 0
    for (let k = e - 19; k <= e; k++) sum += x.b.get(k)?.[7] || 0
    if (sum / 20 >= 7e8) out.push(c)
  }
  return out.sort()
}

/**
 * 일봉을 믿을 수 없는 까닭 또는 null. `prev` = 전 거래일(Date).
 * ⛔ 첫 날 검사를 빼지 마라 — 최근 몇 달치만 든 폴더는 오류 없이 **다른 종목**을 고른다(상장 뒤 날짜 수·270일 지표가 달라진다).
 */
export function barsProblem({ days, half }, prev) {
  const ymd = (d) => kstParts(d).isoDate.replaceAll('-', '')
  if (days[0] !== AGE_FROM) return `일봉이 ${AGE_FROM} 부터 있지 않다(첫 날 ${days[0] ?? '없음'})`
  if (half.length) return `한 시장의 일봉만 있는 날: ${half.slice(-3).join(' ')}`
  const known = new Set(days)
  for (let i = 0, d = prev; i < 10; i++, d = previousTradingDay(d)) if (!known.has(ymd(d))) return `${ymd(d)} 일봉이 없다`
  return null
}

/** 시세 한 행 → 오늘 막대(KRX 일봉과 같은 배열). 값이 하나라도 비었거나 전일 종가가 일봉과 다르면 null — 메우지 않는다. */
export function todayBar(q, prev) {
  const [o, h, l, c, vol, val, base, prdy] = [q.inter2_oprc, q.inter2_hgpr, q.inter2_lwpr, q.inter2_prpr, q.acml_vol, q.acml_tr_pbmn, q.inter2_sdpr, q.inter2_prdy_clpr].map(num)
  if (![o, h, l, c, vol, val, base, prdy].every(Number.isFinite) || !(c > 0) || !(base > 0) || prdy !== prev[5] || !(prev[8] > 0)) return null
  return [prev[0], prev[1], o, h, l, c, vol, val, (prev[8] * c) / prdy, null, null, c - base]
}

/** 자료 합격선(모의 스펙 R4) — 어긋난 까닭 또는 null. `rows` = 종목코드 → 시세 행. */
export function quoteProblem(codes, rows, prevClose) {
  const got = codes.filter((c) => rows.has(c))
  if (got.length < codes.length * 0.99) return `온 종목이 ${got.length}/${codes.length}`
  const opened = got.filter((c) => num(rows.get(c).inter2_oprc) > 0).length
  if (opened < got.length * 0.9) return `시가가 있는 종목이 ${opened}/${got.length}`
  const same = got.filter((c) => num(rows.get(c).inter2_prdy_clpr) === prevClose(c)).length
  if (same < got.length * 0.98) return `전일 종가가 일봉과 같은 종목이 ${same}/${got.length}`
  return null
}

/**
 * 모든 묶음을 차례로 받고 실패한 묶음만 다시 받는다(재시도 합계 15번). `ask(codes)` → `{ ok, rows }` 또는 `{ late: true }`(마감이 지나 보내지 않았다).
 * @returns {{ rows: Map|null, why: string|null, retries: number, fails: string[] }} 하나라도 비면 rows = null
 */
export async function collect(groups, ask) {
  const rows = new Map()
  const fails = []
  let retries = 0
  const one = async (i) => {
    const r = await ask(groups[i])
    if (r.ok) for (const q of r.rows) rows.set(String(q.inter_shrn_iscd), q)
    else if (!r.late) fails.push(r.why ?? '알 수 없음')
    return r
  }
  const late = () => ({ rows: null, why: '마감(15:26)까지 다 받지 못했다', retries, fails })
  const left = []
  for (let i = 0; i < groups.length; i++) {
    const r = await one(i)
    if (r.late) return late()
    if (!r.ok) left.push(i)
  }
  if (left.length > MAX_RETRY) return { rows: null, why: `첫 바퀴에 ${left.length}묶음이 실패했다`, retries, fails }
  while (left.length) {
    if (retries >= MAX_RETRY) return { rows: null, why: `재시도 ${MAX_RETRY}번으로도 ${left.length}묶음이 비었다`, retries, fails }
    retries++
    const i = left.shift()
    const r = await one(i)
    if (r.late) return late()
    if (!r.ok) left.push(i)
  }
  return { rows, why: null, retries, fails }
}

/** 순위 → 계획 파일(R3). 영문 코드는 주문할 수 없어 뺀다 — 순위 번호는 원래 값이다. 지정가·수량은 데몬만 계산한다. */
export function planOf({ date, heartbeat, generatedAt, up, list, rows }) {
  return {
    date,
    mode: heartbeat.mode,
    dryRun: heartbeat.dryRun === true,
    strategyKey: OVERNIGHT_KEY,
    generatedAt,
    complete: true,
    marketUp: up > 0, // NaN 이면 false — 계산이 안 된 날은 사지 않는다
    picks: list.slice(0, PICKS).flatMap((r, i) => (/^\d{6}$/.test(r.c) ? [{ rank: i + 1, ticker: r.c, name: r.nm, market: r.mk ? 'KOSDAQ' : 'KOSPI', price: num(rows.get(r.c).inter2_prpr), upperLimit: num(rows.get(r.c).inter2_mxpr) }] : [])),
  }
}

// ── 실행 ───────────────────────────────────────────────────────────────────

const result = (o) => console.log(`NIGHT_PICK_RESULT ${JSON.stringify(o)}`)
const inputs = () => ({
  now: new Date(),
  regime: readJSON(statePath('regime.json')),
  settings: loadSettings(),
  strategies: loadStrategies(),
  daemonPid: runningDaemonPid(),
  heartbeat: readJSON(statePath('daemon-status.json')),
})

/** 멀티종목 시세 1건(30종목 · KRX). 한도를 기다린 뒤 **보내기 직전에** 마감을 본다. */
async function askKis(kis, codes) {
  try {
    const token = await getToken(kis)
    await acquire()
    if (Date.now() >= at('15:26:00')) return { late: true }
    const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/quotations/intstock-multprice`)
    codes.forEach((c, i) => {
      url.searchParams.set(`FID_COND_MRKT_DIV_CODE_${i + 1}`, 'J')
      url.searchParams.set(`FID_INPUT_ISCD_${i + 1}`, c)
    })
    const res = await fetch(url, { headers: commonHeaders(kis, token, 'FHKST11300006'), signal: AbortSignal.timeout(QUOTE_TIMEOUT_MS) })
    const text = await res.text()
    noteTokenFailure(kis, token, text)
    const body = JSON.parse(text)
    const rows = [].concat(body.output ?? [])
    return res.ok && body.rt_cd === '0' && rows.length ? { ok: true, rows } : { ok: false, why: `HTTP ${res.status} ${body.msg_cd ?? ''}`.trim() }
  } catch (e) {
    return { ok: false, why: e instanceof SyntaxError ? '응답이 JSON 이 아니다' : timeoutMessage(e, QUOTE_TIMEOUT_MS) }
  }
}

/** 빠진 일봉을 받고 전부 읽는다. 최근 10거래일이 하나라도 비면 던진다(하루가 비면 지표가 밀린다). */
async function loadBars() {
  const { BT_EXT } = await import('./analysis/bt-paths.mjs')
  const ymd = (d) => kstParts(d).isoDate.replaceAll('-', '')
  const prev = previousTradingDay()
  const old = openBars(BT_EXT)
  const have = old.days.at(-1)
  if (!have) throw new Error(`일봉이 하나도 없다: ${BT_EXT}`)
  if (have < ymd(prev) || old.half.length) { // 한 시장만 받아진 날도 다시 받는다
    const from = ymd(new Date(Date.parse(`${have.slice(0, 4)}-${have.slice(4, 6)}-${have.slice(6)}T12:00:00+09:00`) - 30 * DAY_MS))
    const r = spawnSync(process.execPath, [join(REPO_ROOT, 'scripts', 'analysis', 'l-backtest.mjs'), '--fetch', '--ext', '--from', from, '--to', ymd(new Date(Date.now() - DAY_MS))], { stdio: 'inherit', timeout: 300_000, windowsHide: true })
    if (r.status !== 0) say('⚠️ 일봉 받기 실패 — 있는 일봉으로 확인한다')
  }
  const { days, half, rowsOf } = openBars(BT_EXT, ymd(prev))
  const bad = barsProblem({ days, half }, prev)
  if (bad) throw new Error(bad)
  const H = new Map()
  const age = new Map()
  days.forEach((d, e) => {
    const R = rowsOf(d)
    for (const [, r] of R) if (r[5] > 0) age.set(r[0], (age.get(r[0]) ?? 0) + 1) // 상장 뒤 날짜 수는 처음부터 센다
    push(H, e, R)
  })
  return { H, age, last: days.length - 1 }
}

async function worker() {
  // ⛔ 이 검사를 KIS 호출 뒤로 옮기지 마라(계약 2)
  if (limiterRole() !== 'guest') throw new Error('limiter 역할이 guest 가 아니다')
  const { now, heartbeat, ...rest } = inputs()
  const why = skipReason({ now, heartbeat, ...rest })
  if (why) return result({ written: false, reason: why })
  const kis = kisConfig()
  if ((heartbeat.mode === 'live') === kis.isVts) throw new Error('데몬의 모드와 KIS 주소가 다르다')
  const date = kstParts(now).isoDate
  const file = nightPlanFile(date)
  if (existsSync(file)) return result({ written: false, reason: '오늘 파일이 이미 있다' })

  const { H, age, last } = await loadBars()
  const codes = universe(H, last)
  const groups = []
  for (let i = 0; i < codes.length; i += GROUP) groups.push(codes.slice(i, i + GROUP))
  if (!groups.length) throw new Error('조회 대상이 없다')
  say(`일봉 ${last + 1}일 · 조회 대상 ${codes.length}종목 · ${groups.length}묶음`)
  while (Date.now() < at('15:20:10')) await sleep(Math.min(at('15:20:10') - Date.now(), 30_000))

  const t0 = Date.now()
  const q = await collect(groups, (c) => askKis(kis, c))
  const log = { date, codes: codes.length, groups: groups.length, startedAt: kst(t0), quotesDoneAt: kst(), quotesMs: Date.now() - t0, retries: q.retries, fails: q.fails }
  try {
    if (!q.rows) throw new Error(q.why)
    const prevRow = (c) => H.get(c).b.get(last)
    const bad = quoteProblem(codes, q.rows, (c) => prevRow(c)[5])
    if (bad) throw new Error(bad)
    const today = codes.flatMap((c) => { const b = q.rows.has(c) && todayBar(q.rows.get(c), prevRow(c)); return b ? [[H.get(c).mk, b]] : [] })
    for (const [, r] of today) age.set(r[0], (age.get(r[0]) ?? 0) + 1)
    push(H, last + 1, today)
    const { up, list } = rank(H, age, last + 1, date.replaceAll('-', ''), JSON.parse(readFileSync(MODEL_FILE, 'utf8')))
    const plan = planOf({ date, heartbeat, generatedAt: new Date().toISOString(), up, list, rows: q.rows })
    writeJSON(file, plan)
    Object.assign(log, { doneAt: kst(), up, picks: plan.picks.slice(0, 10).map((p) => [p.rank, p.ticker, p.name, p.price]) })
    const stop = existsSync(statePath('NIGHT_STOP'))
    await sendText(
      plan.marketUp
        ? `🌙 종가 매수 후보 — ${plan.picks.slice(0, 3).map((p) => p.name).join(' · ')}\n${stop ? '매수 정지 파일이 있어 사지 않습니다.' : '자리와 현금이 남는 만큼 위에서부터 삽니다.'}`
        : '🌙 오늘은 종가에 사지 않습니다 — 시장이 낮 동안 오르지 않았습니다.',
    )
    result({ written: true, marketUp: plan.marketUp, picks: plan.picks.length, seconds: Math.round((Date.now() - t0) / 1000), retries: q.retries })
  } finally {
    // 되짚어 볼 원본일 뿐이다 — 못 써도 계획은 이미 유효하다(여기서 던지면 '사지 않습니다' 알림이 나가고 데몬은 산다).
    try {
      writeJSON(cachePath('night', `${date}.json`), { ...log, rows: q.rows ? [...q.rows.values()] : null })
    } catch (e) {
      say(`⚠️ 원본 저장 실패(계획은 그대로): ${e.message}`)
    }
  }
}

async function main() {
  if (process.argv.includes('--worker')) {
    try {
      await worker()
    } catch (e) {
      say(`❌ ${e.message}`)
      result({ written: false, reason: e.message })
      await sendText('⚠️ 오늘은 종가에 사지 않습니다 — 시세나 일봉을 다 받지 못했습니다. 보유 종목 감시는 그대로입니다.')
      process.exitCode = 1
    }
    return
  }
  const why = skipReason(inputs())
  if (why) return result({ written: false, reason: why })
  const r = spawnSync(process.execPath, [...process.execArgv, SELF, '--worker'], { stdio: 'inherit', env: { ...process.env, [LIMITER_ROLE_ENV]: 'guest' }, timeout: 25 * 60_000, windowsHide: true })
  process.exitCode = r.status ?? 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
