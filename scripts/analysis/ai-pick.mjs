#!/usr/bin/env node
/**
 * 후보 `HA` — AI 종목 고르기·피하기 기록 시험 (2026-12-29 · 스펙: docs/WORK-2026-12-29-ha-ai-pick-record-spec.md)
 *
 *   node scripts/analysis/ai-pick.mjs pick            # 거래일 08:00~08:57 · AI 1회(그날 두 번까지) → state/ai-pick/<날짜>.json
 *   node scripts/analysis/ai-pick.mjs pick --trial    # 시험 실행(아무 때나) → <날짜>.trial.json · 세지 않는다
 *   node scripts/analysis/ai-pick.mjs report          # 진행 상황 · 60일째 계속/중단 · 250일째 판정(호출 0)
 *
 * ── 이 파일의 계약 ──
 *  1. ⛔ 주문·계획·텔레그램·KIS 에 닿지 않는다. 이 기록을 읽는 곳은 아래 `report` 하나뿐이다(적용은 새 스펙과 리뷰를 거친 커밋으로만).
 *  2. ⛔ API 종량 과금 0 — 구독 확인·환경변수 정제·도구 제한은 `enrich-candidates.mjs`·`llm-providers.mjs` 것을 그대로 쓴다(사본 금지).
 *  3. AI 에게 보내는 것은 날짜와 종목코드·이름·시장뿐이다(KRX 가격을 밖으로 내보내지 않는다). AI 가 말한 가격은 쓰지 않는다.
 *  4. 그날 OK 가 있으면 다시 묻지 않는다. 놓친 날을 소급하지 않는다. 60일·250일 밖에서는 성적을 찍지 않는다.
 *  5. 목록·채점 규칙을 바꾸면 `RULES` 를 올린다 — 지시문과 함께 지문이 되고, 지문이 다른 기록은 세지 않는다(R9).
 * 면책: 분석 도구이며 투자 자문이 아니다. 기록에서 나온 성과는 실거래를 보장하지 않는다.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { isTradingDay, kstParts, nextTradingDay, previousTradingDay } from '../../engine/calendar.mjs'
import { DATA_ROOT, REPO_ROOT, statePath } from '../../engine/paths.mjs'
import { readJSON, writeJSON } from '../../engine/state.mjs'
import { llmChildEnv } from '../enrich-candidates.mjs'
import { CLAUDE_MODEL, EMPTY_OBS, PROVIDERS } from '../llm-providers.mjs'
import { BT_EXT } from './bt-paths.mjs'

const RULES = 1
const LIST_SIZE = 30
const PICKS = 5
const AVOIDS = 3
const MIN_CLOSE = 1000
const TIMEOUT_MS = 300_000
const BUSY_MS = TIMEOUT_MS + 30_000
const OPEN_MIN = 8 * 60 // 08:00 — 새벽에 미리 부르면 그날 아침 뉴스가 빠진 다른 시험이 된다
const CLOSE_MIN = 8 * 60 + 57
const MAX_CALLS = 2
/** 하루 2번에 세는 시도 — 켜진 뒤 막힌 것(`init` 이 남은 BILLING_GUARD)도 센다. */
const wasCalled = (a) => a.init || !['NO_LIST', 'BILLING_GUARD', 'CLI_NOT_FOUND'].includes(a.status)
const LIMIT_UP = 0.28
const CRASH = -0.1 + 1e-9 // 정확히 −10% 도 급락이다(소수 오차로 빠지지 않게)
const HALT_DAYS = 20 // 이만큼 거래가 없으면 마지막 종가로 끝낸다(한 종목 때문에 그날이 영원히 빠지지 않게)
const STOP_AT = 60
const JUDGE_AT = 250
const STOP_WINDOW = 75
const FEE_SLIP = 0.000140527 * 2 + 0.0005 * 2
const TAX = { 2026: 0.002, 2027: 0.002, 2028: 0.002 } // 세율이 바뀌면 여기만 고친다 · 없는 해는 던진다
const PROMPT_FILE = join(REPO_ROOT, 'scripts', 'prompts', 'ai-pick.md')
const SCHEMA = (() => {
  const text = { type: 'string', minLength: 1, maxLength: 200 }
  const items = {
    type: 'object',
    additionalProperties: false,
    required: ['ticker', 'confidence', 'reason'],
    properties: { ticker: { type: 'string' }, confidence: { enum: ['high', 'low'] }, reason: text },
  }
  return {
    type: 'object',
    additionalProperties: false,
    required: ['risk', 'riskReason', 'picks', 'avoid'],
    properties: {
      risk: { enum: ['normal', 'caution', 'danger'] },
      riskReason: text,
      picks: { type: 'array', items, minItems: PICKS, maxItems: PICKS },
      avoid: { type: 'array', items, minItems: AVOIDS, maxItems: AVOIDS },
    },
  }
})()

const DEFAULT_DIR = statePath('ai-pick')
const noon = (iso) => new Date(`${iso}T12:00:00+09:00`)
const isoOf = (d) => kstParts(d).isoDate
const prevDay = (iso) => isoOf(previousTradingDay(noon(iso)))
const nextDay = (iso) => isoOf(nextTradingDay(noon(iso)))
const ymd = (iso) => iso.replaceAll('-', '')
const minuteOf = (ms) => Math.floor(((ms + 9 * 3600_000) % 86_400_000) / 60_000)
/** `iso` 까지 거꾸로 n 거래일(오래된 것부터). */
function daysBack(iso, n) {
  const out = [iso]
  while (out.length < n) out.unshift(prevDay(out[0]))
  return out
}
/** 지시문 + 규칙 번호의 지문. 줄바꿈을 맞춘다 — git 이 CRLF 로 바꿔도 같은 지시문이다. */
export const protocolOf = (promptFile = PROMPT_FILE) =>
  createHash('sha256').update(`${RULES}\n${readFileSync(promptFile, 'utf8').replaceAll('\r\n', '\n')}`).digest('hex')

// ── 일봉(raw-ext) ─────────────────────────────────────────────────────
/** 하루 두 시장. 파일이 하나라도 없거나 비었으면 `null`(아직 모름 — 쉰 날의 판정은 달력이 한다). 깨진 파일은 던진다. */
export function makeDays(dir = BT_EXT) {
  const memo = new Map()
  return (iso) => {
    if (memo.has(iso)) return memo.get(iso)
    const files = ['KOSPI', 'KOSDAQ'].map((m) => [m, join(dir, `${m}-${ymd(iso)}.json`)])
    let out = null
    if (files.every(([, f]) => existsSync(f))) {
      const rows = files.map(([m, f]) => [m, JSON.parse(readFileSync(f, 'utf8'))])
      if (rows.every(([, r]) => r.length > 0)) {
        out = new Map()
        for (const [market, r] of rows) {
          for (const x of r) {
            const [ticker, name, open, , , close, , value, cap] = x
            out.set(ticker, { ticker, name, market, open, close, value, cap, base: close - x[11] })
          }
        }
      }
    }
    memo.set(iso, out)
    return out
  }
}

/** R1 — 전전 거래일까지 5일 평균 거래대금 상위 30(순위순). 자료가 모자라면 `null`. */
export function buildList(day, listDate) {
  const maps = daysBack(listDate, 5).map(day)
  if (maps.includes(null)) return null
  const common = (r) => /0$/.test(r.ticker) && !/스팩|리츠|제\d+호/.test(r.name)
  const out = [...maps[4].values()]
    .filter((r) => common(r) && r.open > 0 && r.close >= MIN_CLOSE)
    .map((r) => ({ ticker: r.ticker, name: r.name, market: r.market, avg: maps.reduce((s, m) => s + (m.get(r.ticker)?.value ?? 0), 0) / 5 }))
    .sort((a, b) => b.avg - a.avg || (a.ticker < b.ticker ? -1 : 1))
    .slice(0, LIST_SIZE)
    .map(({ ticker, name, market }, i) => ({ ticker, name, market, rank: i + 1 }))
  return out.length === LIST_SIZE ? out : null
}

/** R2 — 모자란 일봉만 받는다. 키는 받는 자식만 읽는다(이 프로그램은 `.env` 를 열지 않는다). */
function fetchDaily(from, to) {
  const r = spawnSync(
    process.execPath,
    [`--env-file=${join(DATA_ROOT, '.env')}`, fileURLToPath(new URL('./l-backtest.mjs', import.meta.url)), '--fetch', '--ext', '--from', ymd(from), '--to', ymd(to), '--max-calls', '30'],
    { cwd: REPO_ROOT, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true, timeout: 90_000 },
  )
  return !r.error && r.status === 0
}

// ── 답 검사 ───────────────────────────────────────────────────────────
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const onlyKeys = (o, keys) => isObj(o) && Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k))
const okText = (v) => typeof v === 'string' && v.trim() !== '' && [...v].length <= 200

/** R4 — 하나라도 어긋나면 `null`(통째로 버린다 · 일부만 살리지 않는다). */
export function parsePicks(text, tickers) {
  let j
  try {
    j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
  } catch {
    return null
  }
  if (!onlyKeys(j, ['risk', 'riskReason', 'picks', 'avoid'])) return null
  if (!['normal', 'caution', 'danger'].includes(j.risk) || !okText(j.riskReason)) return null
  if (!Array.isArray(j.picks) || j.picks.length !== PICKS || !Array.isArray(j.avoid) || j.avoid.length !== AVOIDS) return null
  const all = [...j.picks, ...j.avoid]
  if (!all.every((x) => onlyKeys(x, ['ticker', 'confidence', 'reason']) && tickers.includes(x.ticker) && ['high', 'low'].includes(x.confidence) && okText(x.reason))) return null
  return new Set(all.map((x) => x.ticker)).size === all.length ? j : null
}

// ── 아침 1회 ──────────────────────────────────────────────────────────
/** @returns {Promise<string>} 그날의 상태, 또는 부르지 않은 까닭(HOLIDAY·OUT_OF_HOURS·DONE·BUSY·LIMIT) */
export async function pick({ trial = false, nowMs = Date.now, dir = DEFAULT_DIR, extDir = BT_EXT, env = process.env, spawnImpl, spawnSyncImpl, fetchImpl = fetchDaily } = {}) {
  const today = isoOf(new Date(nowMs()))
  if (!trial) {
    if (!isTradingDay(noon(today))) return 'HOLIDAY'
    const m = minuteOf(nowMs())
    if (m < OPEN_MIN || m >= CLOSE_MIN) return 'OUT_OF_HOURS'
  }
  const file = join(dir, `${today}${trial ? '.trial' : ''}.json`)
  const protocol = protocolOf()
  /** 기록과, 부르면 안 되는 까닭. 깨졌거나 빈 파일이면 던진다 — 덮어쓰지 않는다. */
  const look = () => {
    if (!existsSync(file)) return [{ date: today, trial, attempts: [] }, null]
    const r = readJSON(file)
    if (!r) throw new Error(`기록 파일이 비었다: ${file}`)
    const last = r.attempts.at(-1)
    if (r.status === 'OK') return [r, 'DONE']
    if (r.attempts.filter(wasCalled).length >= MAX_CALLS) return [r, 'LIMIT']
    return [r, last?.status === 'STARTED' && nowMs() - Date.parse(last.startedAt) < BUSY_MS ? 'BUSY' : null]
  }
  const early = look()[1]
  if (early) return early

  const listDate = prevDay(prevDay(today))
  const want = daysBack(listDate, 10) // 채점에 쓸 날까지 메운다(며칠 꺼져 있던 PC)
  let day = makeDays(extDir)
  const missing = want.find((d) => !day(d))
  if (missing) {
    if (!fetchImpl(missing, listDate)) console.error('[ai-pick] 일봉 받기가 끝까지 되지 않았다')
    day = makeDays(extDir)
  }
  const list = buildList(day, listDate)

  // 받는 데 1분 넘게 걸릴 수 있다 — 그사이 다른 실행이 남긴 답을 덮지 않고, 늦을 것이 뻔한 호출도 하지 않는다.
  const [rec, stop] = look()
  if (stop) return stop
  if (!trial && minuteOf(nowMs()) >= CLOSE_MIN) return 'OUT_OF_HOURS'

  // 부르기 전에 먼저 적는다 — 도중에 꺼져도 하루 두 번을 넘지 않는다.
  const startMs = nowMs()
  const attempt = { startedAt: new Date(startMs).toISOString(), status: list ? 'STARTED' : 'NO_LIST' }
  Object.assign(rec, { protocol, listDate, list, status: attempt.status })
  rec.attempts.push(attempt)
  writeJSON(file, rec)
  if (!list) return 'NO_LIST'

  const send = list.map(({ ticker, name, market }) => ({ ticker, name, market })).sort((a, b) => (a.ticker < b.ticker ? -1 : 1))
  const user = `오늘(KST) ${today} 장 시작 전이다.\n종목 목록(JSON): ${JSON.stringify(send)}`
  // 공통 정제는 KRX·DART 키를 모른다 — 이 시험의 AI 는 어떤 키도 필요 없다(구독 로그인은 파일에 있다).
  const childEnv = Object.fromEntries(Object.entries(llmChildEnv(env)).filter(([k]) => !/KEY|SECRET|TOKEN|PASSW/i.test(k)))
  const res = await PROVIDERS['claude-cli'](
    { system: PROMPT_FILE, user, schema: JSON.stringify(SCHEMA) },
    { timeoutMs: TIMEOUT_MS, model: CLAUDE_MODEL, spawnImpl, spawnSyncImpl, env: childEnv },
  )
  const answer = res.ok ? parsePicks(res.text, send.map((s) => s.ticker)) : null
  const endMs = nowMs()
  const late = !trial && (isoOf(new Date(endMs)) !== today || minuteOf(endMs) >= CLOSE_MIN)
  const status = !res.ok ? res.status : late ? 'LATE' : answer ? 'OK' : 'INVALID'
  const obs = Object.fromEntries(Object.keys(EMPTY_OBS).map((k) => [k, res.meta?.[k] ?? null]))
  Object.assign(attempt, { endedAt: new Date(endMs).toISOString(), durationMs: endMs - startMs, status, exitCode: res.exitCode ?? null, subtype: res.subtype ?? null, guard: res.guard ?? res.meta?.guard ?? null, ...obs })
  rec.status = status
  if (status === 'OK') Object.assign(rec, { answer, noSearch: !(obs.toolUseCounts?.WebSearch > 0) })
  writeJSON(file, rec)
  return status
}

// ── 채점 ──────────────────────────────────────────────────────────────
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length
const tOf = (a) => {
  const m = mean(a)
  return m / Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1) / a.length)
}

/**
 * R8 — 한 종목의 시가 → 다음 거래된 날 시가. 권리락·분할은 기준가(종가 − 전일 대비)로 잇는다.
 * @returns {'NO_BUY' | 'WAIT' | {ret:number, intraday:number, night:number, halted:boolean, exit:string}}
 */
export function tradeOf(day, date, ticker) {
  const a = day(date).get(ticker)
  if (!a || !(a.open > 0) || !(a.base > 0) || a.open / a.base - 1 >= LIMIT_UP) return 'NO_BUY'
  const done = (price, halted, exit) => ({ ret: price / a.open - 1, intraday: a.close / a.open - 1, night: price / a.close - 1, halted, exit })
  let adj = 1
  let prev = a.close
  let d = date
  for (let n = 1; n <= HALT_DAYS; ) {
    d = nextDay(d)
    const m = day(d)
    if (!m) return 'WAIT'
    n += 1
    const r = m.get(ticker)
    if (!r) continue
    if (r.base > 0) adj *= prev / r.base
    prev = r.close
    if (r.open > 0) return done(r.open * adj, n > 2, d)
  }
  return done(prev * adj, true, d)
}

/** 하루 채점. `VOID` = 세지 않는 날 · `WAIT` = 일봉이 아직 없다. */
export function scoreDay(day, rec) {
  if (!isTradingDay(noon(rec.date))) return 'VOID' // 기록한 뒤에 휴장으로 달력에 들어온 날
  const m = day(rec.date)
  if (!m) return 'WAIT'
  const T = new Map(rec.list.map((s) => [s.ticker, tradeOf(day, rec.date, s.ticker)]))
  const got = (tickers) => tickers.map((t) => T.get(t)).filter((x) => x !== 'NO_BUY')
  const picks = got(rec.answer.picks.map((p) => p.ticker))
  if (picks.length === 0) return 'VOID'
  if ([...T.values()].includes('WAIT')) return 'WAIT'
  const list = got([...T.keys()])
  const top = got(rec.list.filter((s) => s.rank <= PICKS).map((s) => s.ticker))
  const avoid = got(rec.answer.avoid.map((p) => p.ticker))
  const avg = (a, k = 'ret') => (a.length ? mean(a.map((x) => x[k])) : null)
  const exitYear = picks[0].exit.slice(0, 4)
  if (!TAX[exitYear]) throw new Error(`${exitYear}년 거래세가 표에 없다 — ai-pick.mjs 의 TAX 를 채워라`)
  const crash = (a) => a.filter((x) => x.ret <= CRASH).length
  return {
    date: rec.date,
    pick: avg(picks),
    list: avg(list),
    top: avg(top),
    avoid: avg(avoid),
    diff: avg(picks) - avg(list),
    net: avg(picks) - FEE_SLIP - TAX[exitYear],
    dayDiff: avg(picks, 'intraday') - avg(list, 'intraday'),
    nightDiff: avg(picks, 'night') - avg(list, 'night'),
    crash: [crash(avoid), avoid.length, crash(list), list.length],
    halted: list.filter((x) => x.halted).length,
    byConf: rec.answer.picks.map((p) => [p.confidence, T.get(p.ticker)]).filter(([, x]) => x !== 'NO_BUY').map(([c, x]) => [c, x.ret - avg(list)]),
    risk: rec.answer.risk,
    model: rec.attempts.at(-1).init?.model ?? '모름',
    noSearch: rec.noSearch,
  }
}

/** 코스피 20일선 위인가 — 전 거래일까지의 시가총액 가중 등락률을 이어 만든다. 자료가 모자라면 `null`. */
export function aboveMa20(day, date) {
  let level = 1
  const levels = []
  for (const d of daysBack(prevDay(date), 20)) {
    const m = day(d)
    if (!m) return null
    let now = 0
    let before = 0
    for (const r of m.values()) {
      if (r.market !== 'KOSPI' || !(r.close > 0) || !(r.base > 0) || !(r.cap > 0)) continue
      now += r.cap
      before += (r.cap * r.base) / r.close
    }
    if (before > 0) level *= now / before
    levels.push(level)
  }
  return level >= mean(levels)
}

/** §4 — 250일 판정. `s` 는 채점된 날(날짜순), `up` 은 같은 순서의 20일선 위 여부. */
export function judge(s, up) {
  const diff = s.map((x) => x.diff)
  const m = mean(diff)
  const part = (f) => s.filter(f)
  const avgDiff = (a) => (a.length ? mean(a.map((x) => x.diff)) : null)
  const quarters = [0, 1, 2, 3].map((q) => avgDiff(s.slice(Math.floor((q * s.length) / 4), Math.floor(((q + 1) * s.length) / 4))))
  const no3 = mean([...diff].sort((a, b) => b - a).slice(3))
  const sides = [true, false].map((v) => avgDiff(part((_, i) => up[i] === v)))
  const t = tOf(diff)
  const net = mean(s.map((x) => x.net))
  const top = mean(part((x) => x.top !== null).map((x) => x.pick - x.top))
  const sum = [0, 1, 2, 3].map((i) => s.reduce((a, x) => a + x.crash[i], 0))
  const crash = [sum[0] / sum[1], sum[2] / sum[3]]
  const withAvoid = part((x) => x.avoid !== null)
  const avoidDiff = mean(withAvoid.map((x) => x.avoid - x.list))
  return {
    mean: m, t, net, top, quarters, no3, sides, crash, avoidDiff,
    pick: [m > 0 && t >= 2, net > 0, top > 0, quarters.filter((x) => x > 0).length >= 3, no3 > 0, sides.every((x) => x !== null && x > 0)],
    avoid: [sum[2] > 0 && crash[0] >= 1.5 * crash[1], avoidDiff < 0],
  }
}

// ── 보고 ──────────────────────────────────────────────────────────────
const pct = (x) => (x === null ? '없음' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(3)}%`)

/** 찍을 줄들. 60일·250일 밖에서는 수익 숫자를 하나도 싣지 않는다(D6 · G-HA8). */
export function report({ dir = DEFAULT_DIR, extDir = BT_EXT, today = isoOf(new Date()) } = {}) {
  const protocol = protocolOf()
  const broken = []
  const all = (existsSync(dir) ? readdirSync(dir) : []).filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort().flatMap((f) => {
    try {
      const r = readJSON(join(dir, f))
      if (r) return [r]
    } catch {
      // 아래에서 파일 이름을 알린다
    }
    broken.push(f)
    return []
  })
  const recs = all.filter((r) => r.protocol === protocol)
  const out = ['AI 종목 고르기 기록 시험 — 투자 자문이 아니다']
  if (all.length > recs.length) out.push(`지시문·규칙이 다른 옛 기록 ${all.length - recs.length}일은 세지 않는다`)
  if (broken.length) out.push(`⚠️ 깨진 기록 ${broken.join(', ')} — 세지 않는다`)
  if (!recs.length) return [...out, '아직 기록이 없다']

  const byDate = new Map(recs.map((r) => [r.date, r]))
  const start = recs[0].date
  const days = []
  for (let d = start; d <= today; d = nextDay(d)) days.push(d)
  // 오늘 아침 기록이 아직 없을 수 있다 — 연속 실패는 기록이 있거나 이미 지난 날만 센다.
  const past = days.filter((d) => d < today || byDate.has(d))
  const okDay = (d) => byDate.get(d)?.status === 'OK'
  const fails = past.length - 1 - past.findLastIndex(okDay)
  const day = makeDays(extDir)
  const scored = recs.filter((r) => r.status === 'OK').map((r) => [r, scoreDay(day, r)]).filter(([, s]) => s !== 'VOID')
  const count = {}
  for (const d of past) {
    const s = byDate.get(d)?.status ?? '기록 없음'
    count[s] = (count[s] ?? 0) + 1
  }
  out.push(`시작 ${start} · 지난 거래일 ${past.length} · 세는 날 ${scored.length} (채점 끝 ${scored.filter(([, s]) => s !== 'WAIT').length})`)
  out.push(`상태 ${Object.entries(count).map(([k, v]) => `${k} ${v}`).join(' · ')}`)
  if (fails >= 3) out.push(`⚠️ ${fails}거래일 연속 실패 — 원인을 고칠 때까지 예약을 꺼 두세요`)

  // 달력에 없는 휴장이 끼면 채점과 20일선이 멈춘다 — 조용히 두지 않는다.
  const gaps = past.slice(0, -5).filter((d) => !day(d))
  if (gaps.length) out.push(`⚠️ 일봉이 없는 날 ${gaps.slice(0, 5).join(', ')} — 휴장이었으면 engine/calendar.mjs 에 넣고, 아니면 일봉을 다시 받으세요`)

  /** 앞에서부터 n일이 모두 채점됐을 때만 연다 — 늦게 채점되는 날 때문에 표본이 바뀌지 않게. */
  const first = (n) => {
    const s = scored.slice(0, n).map(([, x]) => x)
    return s.length === n && !s.includes('WAIT') ? s : null
  }
  // 75거래일 안에 60일을 못 채웠으면 나중에 채워져도 중단이다 — 그래서 먼저 본다. 중단이면 250일 성적도 열지 않는다.
  // 75번째 날은 두 번째 예약이 남아 있을 수 있으니 그날이 지난 뒤에 판정한다.
  if (today > past[STOP_WINDOW - 1] && scored.filter(([r]) => r.date <= past[STOP_WINDOW - 1]).length < STOP_AT) {
    return [...out, `⚠️ [60일 점검] 중단 — ${STOP_WINDOW}거래일이 지났는데 세는 날이 ${STOP_AT}일에 못 미친다`]
  }
  const s60 = first(STOP_AT)
  if (s60) {
    const t = tOf(s60.map((x) => x.diff))
    if (t <= -2) return [...out, `⚠️ [60일 점검] 중단 — 목록 평균보다 뚜렷이 나쁘다(t ${t.toFixed(2)})`]
    out.push(`[60일 점검] 계속 — 통과했다는 뜻이 아니다 · 검색 없이 답한 날 ${s60.filter((x) => x.noSearch).length}/60`)
    out.push('  따로 청구된 돈이 있는지는 claude.ai 결제 내역에서 직접 확인하세요(1원이라도 있으면 중단)')
  }
  const s250 = first(JUDGE_AT)
  if (!s250) return [...out, `성적은 ${JUDGE_AT}일이 찼을 때 한 번만 보여 준다`]

  const up = s250.map((x) => aboveMa20(day, x.date))
  const j = judge(s250, up)
  const nUp = (v) => up.filter((x) => x === v).length
  const mark = (b) => (b ? '통과' : '실패')
  const group = (label, key) => {
    const g = {}
    for (const x of s250) (g[x[key]] ??= []).push(x)
    return Object.entries(g).map(([k, a]) => `  ${label} ${k}: ${a.length}일 · 목록 대비 ${pct(mean(a.map((x) => x.diff)))} · 목록 평균 ${pct(mean(a.map((x) => x.list)))}`)
  }
  const conf = (c) => s250.flatMap((x) => x.byConf).filter(([k]) => k === c).map(([, v]) => v)
  return [
    ...out,
    `[250일 판정 · 고르기] ${j.pick.every(Boolean) ? '통과 — 모의투자를 설계할 자격만 생긴다' : '실패'}`,
    `  1 목록 평균 대비 ${pct(j.mean)} · t ${j.t.toFixed(2)} — ${mark(j.pick[0])}`,
    `  2 비용 뒤 평균 ${pct(j.net)} — ${mark(j.pick[1])}`,
    `  3 거래대금 상위 5 대비 ${pct(j.top)} — ${mark(j.pick[2])}`,
    `  4 네 구간 ${j.quarters.map(pct).join(' · ')} — ${mark(j.pick[3])}`,
    `  5 가장 좋은 3일 빼고 ${pct(j.no3)} — ${mark(j.pick[4])}`,
    `  6 코스피 20일선 위 ${nUp(true)}일 ${pct(j.sides[0])} · 아래 ${nUp(false)}일 ${pct(j.sides[1])} · 모름 ${nUp(null)}일 — ${mark(j.pick[5])}`,
    `[250일 판정 · 피하기] ${j.avoid.every(Boolean) ? '통과 — 빼기 전용 적용을 설계할 자격만 생긴다' : '실패'}`,
    `  1 10% 이상 급락 비율 ${pct(j.crash[0])} · 목록 ${pct(j.crash[1])} — ${mark(j.avoid[0])}`,
    `  2 목록 평균 대비 ${pct(j.avoidDiff)} — ${mark(j.avoid[1])}`,
    '[참고 — 판정에 쓰지 않는다]',
    `  낮 ${pct(mean(s250.map((x) => x.dayDiff)))} · 밤 ${pct(mean(s250.map((x) => x.nightDiff)))} (목록 대비)`,
    ...['high', 'low'].map((c) => `  확신 ${c}: ${conf(c).length}건 · 목록 대비 ${conf(c).length ? pct(mean(conf(c))) : '없음'}`),
    ...group('위험도', 'risk'),
    ...group('모델', 'model'),
    `  다음 날 거래가 없던 종목 ${s250.reduce((a, x) => a + x.halted, 0)}건`,
    '다른 프로그램으로 한 번 더 계산해 맞춘 뒤에 판정하세요(스펙 §5)',
  ]
}

const SAY = {
  OK: '기록했다',
  HOLIDAY: '쉬는 날이라 하지 않는다',
  OUT_OF_HOURS: '08:00~08:57 에만 기록한다(놓친 날은 소급하지 않는다)',
  DONE: '오늘 기록이 이미 있다 — 다시 묻지 않는다',
  BUSY: '다른 실행이 진행 중이다',
  LIMIT: `오늘 AI 를 이미 ${MAX_CALLS}번 불렀다`,
  NO_LIST: '전전 거래일까지의 일봉이 모자라 목록을 만들지 못했다',
  LATE: '08:57 을 넘겨 받은 답이라 세지 않는다',
  INVALID: '답의 형식이 어긋나 버렸다',
  BILLING_GUARD: '구독 로그인이 확인되지 않아 부르지 않았다',
  CLI_NOT_FOUND: 'claude.exe 를 찾지 못했다(PATH 확인)',
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, ...rest] = process.argv.slice(2)
  if (cmd === 'pick' && rest.every((a) => a === '--trial')) {
    const trial = rest.length > 0
    const s = await pick({ trial })
    console.log(`[ai-pick] ${s} — ${SAY[s] ?? 'AI 호출이 실패했다'}`)
    if (!trial) for (const l of report().filter((x) => x.startsWith('⚠️'))) console.log(l)
    process.exitCode = ['OK', 'HOLIDAY', 'DONE'].includes(s) ? 0 : 1
    setTimeout(() => process.exit(), 1000).unref() // 죽지 않은 자식의 파이프가 붙잡아도 끝낸다
  } else if (cmd === 'report' && rest.length === 0) console.log(report().join('\n'))
  else {
    console.error('사용법: node scripts/analysis/ai-pick.mjs pick [--trial] | report')
    process.exitCode = 2
  }
}
