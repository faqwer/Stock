#!/usr/bin/env node
/**
 * 후보 `GZ` 0단계 — 모의 서버가 마감 단일가 매수와 개장 단일가 매도를 받는지 1주로 잰다 (2026-12-27)
 * 스펙: docs/WORK-2026-12-27-gz-overnight-paper-spec.md §2 (시작 조건 R1 · 주문 결과 R6 · 체결 확인 R7)
 *
 *   node --env-file=C:\code\StockData\.env scripts/analysis/auction-probe.mjs pm      # 거래일 15:15 까지 켠다(아침에 켜도 기다린다) → 15:32 에 끝난다(KIS 약 55건)
 *   node --env-file=C:\code\StockData\.env scripts/analysis/auction-probe.mjs am      # 다음 거래일 08:45 까지 켠다 → 09:05 에 끝난다(3~5건)
 *   node --env-file=C:\code\StockData\.env scripts/analysis/auction-probe.mjs check   # 판 날의 다음 거래일 아침 · 합격표만 다시(KIS 0)
 *
 * ── 이 파일의 계약 ──────────────────────────────────────────────────────────
 *  1. **모의 전용이다.** 실전 주소·실전 모드·모드 오타면 KIS 를 부르지 않고 끝난다. ⛔ 이 검사를 건너뛰는 옵션을 만들지 마라.
 *  2. 사는 것은 하루 1주, 파는 것은 **그 1주뿐**이다. 주문 전에 기록부터 쓰고, 접수됐거나 불명인 주문은 다시 실행해도 또 내지 않는다.
 *  3. ⛔ engine/·gui/·scripts/ 에서 import 하지 마라. positions.json·trades.jsonl·Supabase·텔레그램은 읽지도 쓰지도 않는다.
 *  4. `test-gate` 미등록 — 살아 있는 시장을 읽는 1회용 도구다. 실측이 끝나면 지워도 된다.
 * ──────────────────────────────────────────────────────────────────────────
 * 면책: 분석 도구이며 투자 자문이 아니다. 모의투자 결과는 실거래를 보장하지 않는다.
 */

import { spawnSync } from 'node:child_process'
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, statSync, writeSync } from 'node:fs'
import { uptime } from 'node:os'
import { join } from 'node:path'

import { acquireAccountLock } from '../../engine/accountLock.mjs'
import { isTradingDay, kstParts, lateOpenMinutes, nextTradingDay, previousTradingDay } from '../../engine/calendar.mjs'
import { runningBuildPlanPid, runningDaemonPid, runningRolloverPid } from '../../engine/daemonPid.mjs'
import { httpTimeoutMs, timeoutMessage } from '../../engine/httpTimeout.mjs'
import { commonHeaders, getToken, kisConfig, noteTokenFailure } from '../../engine/kis/auth.mjs'
import { getBalance, getExecutions, getExecutionSummary, getOrderableCash } from '../../engine/kis/balance.mjs'
import { acquire, CALL_GAP_MS } from '../../engine/kis/limiter.mjs'
import { buy, sell, tradingConfig } from '../../engine/kis/order.mjs'
import { DEFAULT_QUOTE_TIMEOUT_MS } from '../../engine/kis/quote.mjs'
import { cachePath, DATA_ROOT, REPO_ROOT, statePath } from '../../engine/paths.mjs'
import { floorToTick } from '../../engine/pricing.mjs'
import { readJSON, writeJSON } from '../../engine/state.mjs'
import { BT_EXT } from './bt-paths.mjs'

const TICKER = '005930'
const PAIR = ['005930', '000660'] // M3 ⓒ — 멀티종목 시세와 한 종목 시세를 맞춰 볼 두 종목
const SELL_SLOTS = [-600, -300, 5] // 개장 기준 초 — 08:50:00 · 08:55:00 · 09:00:05
const TIME_REJECT = ['40570000', '40580000'] // 모의투자 장시작전 · 장종료(스펙 F2 실측) — 시각 때문이라고 확인된 거부는 이 둘뿐이다
const NIGHT = statePath('night')
const OUT = cachePath('auction-probe')
const DAY_MS = 86_400_000

// ── 시각(KST) ──────────────────────────────────────────────────────────────
const kst = (t = Date.now()) => new Date(t + 9 * 3600_000).toISOString().slice(0, 19) // 'YYYY-MM-DDTHH:MM:SS'
const TODAY = kst().slice(0, 10)
const at = (hms) => Date.parse(`${TODAY}T${hms}+09:00`)
const clock = (stamp) => stamp.slice(11)
const noon = (day) => new Date(`${day}T12:00:00+09:00`)
/** 그날 개장 시각(ms) — 늦게 여는 날(2027-01-04 는 10시)이면 그만큼 뒤다. */
const openOf = (day) => Date.parse(`${day}T09:00:00+09:00`) + lateOpenMinutes(noon(day)) * 60_000
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)))
const say = (s) => console.log(`${clock(kst())}  ${s}`)
async function until(ms, what) {
  if (Date.now() < ms) say(`${clock(kst(ms))} 까지 기다립니다 — ${what}`)
  while (Date.now() < ms) await sleep(Math.min(ms - Date.now(), 30_000))
}

/** 조회 전용 재시도 — 일시 장애 한 번으로 그날 시험을 잃지 않게 세 번까지. ⛔ 주문에 쓰지 마라. */
async function thrice(ask) {
  for (let i = 1; ; i++) {
    try {
      return await ask()
    } catch (e) {
      if (i === 3) throw e
      await sleep(5_000)
    }
  }
}

const num = (v) => (v === undefined || v === null || String(v).trim() === '' ? NaN : Number(v)) // 빈 칸을 0 으로 읽지 않는다
const won = (v) => `${v.toLocaleString('ko-KR')}원`

// ── 일봉(KRX) — 종목 목록과 공식 시가·종가 ─────────────────────────────────
/** 하루치. 두 시장 파일이 다 있고 비어 있지 않을 때만(쉬는 날은 빈 파일 `[]`). 행 = [코드, 이름, 시, 고, 저, 종, 거래량, 거래대금, …] */
function bars(day) {
  const two = ['KOSPI', 'KOSDAQ'].map((m) => readJSON(join(BT_EXT, `${m}-${day.replaceAll('-', '')}.json`)))
  return two.every((r) => Array.isArray(r) && r.length > 0) ? new Map(two.flat().map((r) => [r[0], r])) : null
}
function lastBarDay() {
  const days = readdirSync(BT_EXT).map((f) => /^KOSPI-(\d{4})(\d{2})(\d{2})\.json$/.exec(f)).filter(Boolean).map((m) => m.slice(1).join('-'))
  const day = days.sort().findLast((d) => bars(d))
  if (!day) throw new Error(`일봉이 하나도 없습니다: ${BT_EXT}`)
  return day
}
/** 빠진 일봉 받기(R3-1) — 있는 파일은 받기 도구가 건너뛴다. 실패해도 시험은 계속한다. */
function fetchBars() {
  const ymd = (t) => kst(t).slice(0, 10).replaceAll('-', '')
  const range = ['--from', ymd(Date.parse(`${lastBarDay()}T12:00:00+09:00`) - 30 * DAY_MS), '--to', ymd(Date.now() - DAY_MS)]
  const r = spawnSync(process.execPath, [join(REPO_ROOT, 'scripts', 'analysis', 'l-backtest.mjs'), '--fetch', '--ext', ...range], { stdio: 'inherit', timeout: 120_000 })
  if (r.status !== 0) say('⚠️ 일봉 받기가 실패했습니다 — 이미 있는 일봉으로 계속합니다')
}
/** 45묶음 — 숫자 코드 44묶음(거래대금 순 · 대조할 두 종목은 맨 앞) + 영문 코드만 모은 마지막 1묶음(판정에서 뺀다). */
function bundles(day) {
  const common = [...bars(day).values()].filter(([code, name]) => /0$/.test(code) && !/스팩|리츠|제\d+호/.test(name)).sort((a, b) => b[7] - a[7])
  const plain = common.map((r) => r[0]).filter((c) => /^\d{6}$/.test(c) && !PAIR.includes(c))
  const alpha = common.map((r) => r[0]).filter((c) => !/^\d{6}$/.test(c)).slice(0, 30)
  const codes = [...PAIR, ...plain].slice(0, alpha.length ? 44 * 30 : 45 * 30)
  const out = []
  for (let i = 0; i < codes.length; i += 30) out.push(codes.slice(i, i + 30))
  return alpha.length ? [...out, alpha] : out
}

// ── KIS 조회 — 실패도 잰 결과라 던지지 않고 원문째 남긴다 ───────────────────
let kis, trading // R1 이 검사한 설정. 뒤의 모든 호출에 이것을 그대로 넘긴다
const rowsOf = (r) => [].concat(r?.body?.output ?? [])
const ok = (r) => r?.http === 200 && r.body?.rt_cd === '0' && rowsOf(r).length > 0
async function get(path, trId, params) {
  const timeoutMs = httpTimeoutMs('KIS_QUOTE_TIMEOUT_MS', DEFAULT_QUOTE_TIMEOUT_MS)
  try {
    const token = await getToken(kis)
    await acquire()
    const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/quotations/${path}`)
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
    const t0 = Date.now()
    const res = await fetch(url, { headers: commonHeaders(kis, token, trId), signal: AbortSignal.timeout(timeoutMs) })
    const text = await res.text()
    noteTokenFailure(kis, token, text)
    let body
    try {
      body = JSON.parse(text)
    } catch {
      body = text.slice(0, 300)
    }
    return { at: kst(t0), ms: Date.now() - t0, http: res.status, body }
  } catch (e) {
    return { at: kst(), error: timeoutMessage(e, timeoutMs) }
  }
}
const multi = async (codes) => ({ codes, ...(await get('intstock-multprice', 'FHKST11300006', Object.fromEntries(codes.flatMap((c, i) => [[`FID_COND_MRKT_DIV_CODE_${i + 1}`, 'J'], [`FID_INPUT_ISCD_${i + 1}`, c]])))) })
const single = async (code) => ({ code, ...(await get('inquire-price', 'FHKST01010100', { fid_cond_mrkt_div_code: 'J', fid_input_iscd: code })) })
const twice = async (ask) => {
  const r = await ask()
  return ok(r) ? r : ask()
}
/** 모든 묶음을 이어서 받고, 실패가 5묶음 이하일 때만 그 묶음을 한 번 더 받는다(R4). 늦어지면 멈춘다 — 매수가 15:28 을 넘기지 않게. */
async function quoteAll(list) {
  const t0 = Date.now()
  const calls = []
  for (const codes of list) calls.push(Date.now() < at('15:26:30') ? await multi(codes) : { codes, error: '시간 초과' })
  const bad = calls.flatMap((r, i) => (ok(r) ? [] : [i]))
  if (bad.length <= 5) for (const i of bad) calls[i] = { ...(await multi(list[i])), firstTry: calls[i] }
  return { ms: Date.now() - t0, calls }
}

/** 005930 지정가(R5) — 현재가 × 1.02 를 호가 단위로 내리고 상한가를 넘지 않는다. 값이 비면 던진다(지어내지 않는다). */
async function buyLimit() {
  const q = await single(TICKER)
  const o = ok(q) ? rowsOf(q)[0] : {}
  const [price, open, cap] = [o.stck_prpr, o.stck_oprc, o.stck_mxpr].map(num)
  if (!(price > 0 && open > 0 && cap > 0)) throw new Error(`현재가를 받지 못했습니다(${q.error ?? q.body?.msg1 ?? `HTTP ${q.http}`})`)
  return { q, limit: Math.min(floorToTick(price * 1.02), cap) }
}

// ── 주문 기록 — 산 날마다 파일 하나 { date, orders[], fills[] } ───────────────
const records = () => (existsSync(NIGHT) ? readdirSync(NIGHT).filter((f) => /^probe-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().map((f) => readJSON(join(NIGHT, f))) : [])
/** 디스크까지 내려쓴다(임시 파일 → 이름 바꾸기). 여기서 던지면 주문이 나가지 않는다. */
function save(rec) {
  mkdirSync(NIGHT, { recursive: true })
  const file = join(NIGHT, `probe-${rec.date}.json`)
  const fd = openSync(`${file}.tmp`, 'w')
  try {
    writeSync(fd, JSON.stringify(rec, null, 2))
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(`${file}.tmp`, file)
}
/** 다시 내면 안 되는 주문 — 접수 · 불명 · 결과가 적히지 않은 의도(보내던 중에 꺼졌다). */
const blocks = (o) => o.result !== '거부' && o.result !== '미전송'
const live = (rec, side) => rec.orders.find((o) => o.side === side && blocks(o))
/** 확인된 체결 수량 — 여러 번 조회했으면 가장 큰 값(한 번 체결된 것은 없어지지 않는다). 확인된 적이 없으면 null. */
const filled = (rec, side) => rec.fills.filter((f) => f.side === side && f.qty !== null).reduce((m, f) => Math.max(m ?? 0, f.qty), null)
/** 그 1주가 끝났나 — 팔린 것이 확인됐거나, 산 날이 지난 뒤에 다시 조회해도 산 것이 0 이다(산 날의 0 은 늦게 잡힌 것일 수 있다). */
const closed = (rec) => !live(rec, 'buy') || filled(rec, 'sell') === 1 || (filled(rec, 'buy') === 0 && rec.fills.some((f) => f.side === 'buy' && f.qty === 0 && f.at.slice(0, 10) > rec.date))

/** 의도를 먼저 쓰고 1주를 한 번만 보낸 뒤 결과를 적는다(R6). */
async function order(rec, side, args) {
  const o = { side, at: kst(), qty: 1, ...args }
  rec.orders.push(o)
  save(rec)
  try {
    const r = await (side === 'buy' ? buy : sell)({ ticker: TICKER, qty: 1, ...args }, kis, trading)
    Object.assign(o, { result: '접수', orderId: r.orderId, orderTime: r.orderTime })
  } catch (e) {
    const result = e.name === 'OrderTimeout' ? '불명' : 'msgCd' in e ? '거부' : '미전송'
    Object.assign(o, { result, msgCd: e.msgCd ?? null, msg: e.msg1 ?? e.message })
  }
  o.doneAt = kst()
  save(rec)
  say(`${side === 'buy' ? '매수' : '매도'} 주문 1주${args.price ? ` 지정가 ${won(args.price)}` : ' 시장가'} → ${o.result}${o.msg ? ` · ${o.msgCd ?? ''} ${o.msg}` : ` · 주문번호 ${o.orderId}`}`)
}

/** 그 주문의 체결을 조회해 기록에 더한다(R7) — 주문번호 행이 먼저이고, 행이 없으면 종목·방향 합계다. 모르면 qty = null. */
async function checkFill(rec, side) {
  const o = live(rec, side)
  const day = o.at.slice(0, 10).replaceAll('-', '')
  const f = { side, qty: null }
  try {
    Object.assign(f, await thrice(async () => {
      const rows = (await getExecutions({ from: day, to: day, ticker: TICKER, side }, kis, trading)).filter((r) => r.ticker === TICKER && r.side === side && !r.canceled)
      const hit = o.orderId ? rows.find((r) => r.orderId === o.orderId) : rows.length === 1 ? rows[0] : null
      if (hit) return { qty: hit.filledQty, price: hit.avgFillPrice, by: '주문번호' }
      const sum = await getExecutionSummary({ ticker: TICKER, side, date: day }, kis, trading)
      if (sum.ordQty > 1) return { why: `그날 같은 종목 주문이 ${sum.ordQty}주라 우리 1주를 가려낼 수 없습니다` }
      if (sum.ordQty === 0 && o.orderId) throw new Error('접수된 주문이 체결 조회에 보이지 않습니다') // 0주 체결이 아니라 모르는 것이다
      return { qty: sum.ccldQty, price: sum.ccldQty > 0 ? sum.ccldAmt / sum.ccldQty : null, by: '합계' }
    }))
  } catch (e) {
    f.why = e.message
  }
  f.at = kst()
  rec.fills.push(f)
  save(rec)
  say(`${side === 'buy' ? '매수' : '매도'} 체결 조회 → ${f.qty === null ? `모름 · ${f.why}` : `${f.qty}주${f.price > 0 ? ` · ${won(f.price)}` : ''}`}`)
}

// ── 명령 ───────────────────────────────────────────────────────────────────
/** R1 — 하나라도 어긋나면 KIS 를 부르지 않고 끝난다. */
function start() {
  if (!isTradingDay()) {
    say('오늘은 거래일이 아닙니다 — 할 일이 없습니다')
    process.exit(0)
  }
  kis = kisConfig()
  trading = tradingConfig()
  if (!kis.isVts || trading.mode !== 'paper') throw new Error('모의 계좌 설정이 아닙니다 — 이 프로그램은 모의 주소와 TRADING_MODE=paper 에서만 돕니다')
  // 재부팅 전에 남은 daemon.pid 는 세지 않는다 — 윈도우가 그 번호를 다른 프로그램에 다시 줬을 수 있다(accountLock 의 isStale 과 같은 규칙)
  const daemon = runningDaemonPid()
  const pid = (daemon && statSync(statePath('daemon.pid')).mtimeMs > Date.now() - uptime() * 1000 ? daemon : 0) || runningRolloverPid() || runningBuildPlanPid()
  if (pid) throw new Error(`이 PC 에서 매매 프로그램이 돌고 있습니다(pid ${pid} · ${statePath('*.pid')}) — 끝난 뒤에 실행하세요`)
  const lock = acquireAccountLock({ cano: trading.cano, mode: trading.mode, root: DATA_ROOT, log: say }) // 같은 계좌의 데몬·이 프로그램의 중복 실행이면 던진다
  if (!lock.path) throw new Error('계좌 잠금을 잡지 못해 시작하지 않습니다')
  process.on('exit', lock.release)
  process.on('SIGINT', () => process.exit(130))
}

async function pm() {
  start()
  if (lateOpenMinutes() || lateOpenMinutes(nextTradingDay())) throw new Error(`오늘은 사지 않는 날입니다 — 오늘이나 다음 거래일(${kstParts(nextTradingDay()).isoDate})의 개장이 늦습니다`)
  if (Date.now() >= at('15:26:00')) throw new Error('오늘은 늦었습니다 — 거래일 15:15 에 시작하세요(오늘 이미 산 1주가 있으면 다음 거래일 아침의 am 이 확인하고 팝니다)')
  const last = records().at(-1)
  if (last && last.date < TODAY && !closed(last)) throw new Error(`${last.date} 에 산 1주가 아직 정리되지 않았습니다 — 먼저 am 을 실행하세요`)
  const rec = last?.date === TODAY ? last : { date: TODAY, ticker: TICKER, orders: [], fills: [] }
  const file = join(OUT, `${TODAY}.json`)
  const data = readJSON(file) ?? { date: TODAY, callGapMs: CALL_GAP_MS } // 다시 실행하면 이미 잰 것은 두고 빠진 것만 잰다
  const keep = (part) => writeJSON(file, Object.assign(data, part))

  if (Date.now() < at('15:18:00')) fetchBars()
  const list = lastBarDay()
  if (list !== kstParts(previousTradingDay()).isoDate) say(`⚠️ 직전 거래일 일봉이 아직 없어 ${list} 의 종목으로 잽니다`)
  const cashNow = () => thrice(async () => (await getOrderableCash({}, kis, trading)).orderableCash)
  try {
    const b = await thrice(() => getBalance(kis, trading))
    const cash = await cashNow()
    data.account = { at: kst(), cash, held: b.positions.map((p) => [p.ticker, p.qty]) } // 다음 저장(keep)에 함께 들어간다
    say(`모의 계좌 확인 — 주문가능현금 ${won(cash)} · 보유 ${b.positions.length}종목`) // 미리 켰으면 키와 계좌가 살아 있는지 바로 보인다
  } catch (e) {
    say(`❌ 모의 계좌를 읽지 못했습니다 — 사기 직전에 다시 확인합니다 · ${e.message}`)
  }

  if (!data.first) await until(at('15:20:10'), '시세 45건')
  if (!data.first && Date.now() < at('15:25:00')) { // 더 늦으면 15:26:30 에 끊겨 불합격처럼 보인다
    keep({ listDay: list, first: await quoteAll(bundles(list)) })
    say(`시세 ${data.first.calls.length}건 · ${(data.first.ms / 1000).toFixed(1)}초 · 실패 ${data.first.calls.filter((c) => !ok(c)).length}`)
  }

  if (live(rec, 'buy')) say('오늘 매수 주문은 이미 냈습니다 — 다시 내지 않습니다')
  else {
    await until(at('15:21:30'), '1주 매수')
    let limit = null
    try {
      const b = await thrice(buyLimit)
      keep({ buyQuote: b.q })
      const cash = await cashNow() // 사기 직전의 값으로 정한다 — 켤 때 본 값은 몇 시간 전 것일 수 있다
      if (!(cash >= b.limit)) throw new Error('주문가능현금이 모자랍니다')
      if (Date.now() >= at('15:28:00')) throw new Error('15:28 이 지났습니다')
      limit = b.limit
    } catch (e) {
      say(`❌ 사지 않았습니다 — ${e.message}`)
    }
    if (limit !== null) {
      try {
        await order(rec, 'buy', { price: limit })
      } finally {
        if (live(rec, 'buy')?.result) say(`이 1주는 다음 거래일(${kstParts(nextTradingDay()).isoDate}) 아침의 am 이 확인하고 팝니다`) // 산 뒤의 기록 저장이 실패해도 이 줄은 나온다
      }
    }
  }

  await until(at('15:28:00'), '시세가 멈췄는지 다시 확인')
  if (data.first && !data.second && Date.now() < at('15:29:30')) {
    const calls = []
    const singles = []
    for (const c of data.first.calls.slice(0, 2)) calls.push(await twice(() => multi(c.codes)))
    for (const code of PAIR) singles.push(await twice(() => single(code)))
    keep({ second: { calls, singles } })
  }
  if (live(rec, 'buy')) {
    await until(at('15:32:00'), '체결 확인')
    await checkFill(rec, 'buy')
  }
  report(rec)
  console.log(live(rec, 'buy') ? `\n다음 할 일: ${kstParts(nextTradingDay()).isoDate} 08:45 에 am 을 실행하세요.` : '\n산 것이 없어 내일 아침에 할 일은 없습니다. 이 화면의 결과를 알려 주세요.')
}

async function am() {
  start()
  const rec = records().at(-1)
  if (!rec || !live(rec, 'buy')) return say('팔 것이 없습니다 — 접수된 매수 기록이 없습니다')
  if (rec.date >= TODAY) throw new Error('오늘 산 1주는 다음 거래일 아침에 팝니다')
  if (!live(rec, 'sell')) {
    await until(openOf(TODAY) - 15 * 60_000, '산 1주 확인')
    await checkFill(rec, 'buy')
    const held = filled(rec, 'buy') // 오늘 조회가 실패하거나 비어 와도 산 날 확인한 체결은 유효하다
    if (closed(rec)) return say('산 주문이 체결되지 않았습니다 — 팔 것이 없습니다')
    if (held !== 1) throw new Error('1주가 체결됐는지 확인하지 못해 팔지 않습니다 — 잠시 뒤 다시 실행하세요')
    const slots = SELL_SLOTS.map((sec) => openOf(TODAY) + sec * 1000).filter((t) => t > Date.now())
    if (slots.length < SELL_SLOTS.length) slots.unshift(Date.now()) // 늦게 시작했으면 지나간 차례 대신 바로 한 번
    for (const t of slots) {
      await until(t, '1주 매도')
      if (Date.now() >= at('15:20:00')) throw new Error('15:20 이 지나 오늘은 팔지 않습니다 — 1주는 모의 계좌에 있습니다. 다음 거래일 08:45 에 am 을 다시 실행하세요') // 늦게 켰거나 PC 가 잠들었다 깼다
      await order(rec, 'sell', { market: true })
      if (live(rec, 'sell')) break
    }
  }
  const sold = live(rec, 'sell')
  if (!sold) {
    report(rec)
    throw new Error('팔지 못했습니다 — 1주가 모의 계좌에 남아 있습니다. 이 화면의 결과를 알려 주세요')
  }
  if (sold.at.startsWith(TODAY)) await until(Math.max(openOf(TODAY) + 5 * 60_000, Date.parse(`${sold.at}+09:00`) + 60_000), '체결 확인')
  await checkFill(rec, 'sell')
  check() // 산 날의 공식 종가는 이 아침에 이미 나와 있다
  if (filled(rec, 'sell') !== 1) throw new Error('매도 주문은 냈지만 체결을 확인하지 못했습니다 — 1주가 모의 계좌에 남아 있을 수 있습니다. 잠시 뒤 am 을 다시 실행하면 조회만 다시 합니다')
  console.log('\n⏳ 는 공식 가격이 나오는 다음 거래일 아침에 채워집니다 — 그때의 am 이나 check 가 다시 찍습니다.')
}

function check() {
  fetchBars()
  const all = records()
  if (!all.length) say('시험 기록이 없습니다')
  for (const rec of all) report(rec)
}

// ── 합격표(스펙 §2 M1~M3) ───────────────────────────────────────────────────
function report(rec) {
  const prev = bars(kstParts(previousTradingDay(noon(rec.date))).isoDate)
  const day = bars(rec.date)
  const sold = live(rec, 'sell')
  const lines = [
    ['M1 종가 매수', ...leg(rec, 'buy', day?.get(TICKER)?.[5])],
    ['M2 시가 매도', ...leg(rec, 'sell', sold && bars(sold.at.slice(0, 10))?.get(TICKER)?.[2])],
    ...quoteLines(readJSON(join(OUT, `${rec.date}.json`)), prev, day),
  ]
  console.log(`\n[${rec.date} 에 산 1주]`)
  for (const [name, mark, text] of lines) console.log(`  ${mark} ${name} — ${text}`)
  console.log('  ※ 모의 계좌 실측이며 투자 자문이 아닙니다. 모의 결과는 실거래를 보장하지 않습니다.')
}

/** 매수·매도 한 줄 — ✅ 합격 · ❌ 불합격 · ⏳ 공식 가격 대기 · ➖ 판정하지 않음 */
function leg(rec, side, official) {
  const tries = rec.orders.filter((o) => o.side === side)
  if (!tries.length) return side === 'sell' && !closed(rec) ? ['⏳', '아직 팔지 않았습니다'] : ['➖', '주문을 내지 않았습니다']
  const log = tries.map((t) => `${clock(t.at)} ${t.result ?? '불명'}${t.msg ? `(${[t.msgCd, t.msg].filter(Boolean).join(' ')})` : ''}`).join(' → ')
  const o = tries.find(blocks)
  const late = (t) => side === 'sell' && Date.parse(`${t.at}+09:00`) >= openOf(t.at.slice(0, 10))
  const refused = tries.some((t) => TIME_REJECT.includes(t.msgCd) && !late(t))
  if (!o) return refused ? ['❌', log] : ['➖', `${log} · 시각 때문이라는 표시가 없어 판정하지 않습니다`]
  if (late(o)) return refused ? ['❌', `${log} · 개장 전에는 받지 않았습니다`] : ['➖', `${log} · 개장 뒤에 내서 잴 수 없습니다`]
  const mine = rec.fills.filter((x) => x.side === side)
  const f = mine.find((x) => x.qty !== null) // 처음 확인된 조회(매수 15:32 · 매도 09:05)
  if (!f) return ['➖', `${log} · 체결을 확인하지 못했습니다(${mine.at(-1)?.why ?? '조회 전'})`]
  if (f.qty !== 1) return o.result === '접수' ? ['❌', `${log} · ${clock(f.at)} 에 체결 ${f.qty}주${filled(rec, side) === 1 ? ' · 나중 조회에서 1주 확인' : ''}`] : ['➖', `${log} · 접수됐는지 알 수 없습니다`]
  if (!(f.price > 0)) return ['➖', `${log} · 체결됐지만 체결가가 비어 있습니다`]
  if (!(official > 0)) return ['⏳', `${log} · ${won(f.price)} 체결 · 공식 가격은 다음 거래일 아침에 나옵니다`]
  return [f.price === official ? '✅' : '❌', `${log} · ${won(f.price)} 체결 · 공식 ${won(official)}`]
}

function quoteLines(d, prev, day) {
  if (!d?.first) return [['M3 시세', '➖', '받지 않았습니다']]
  const n = (r, k) => num(r?.[k])
  const by = (calls) => new Map(calls.filter(ok).flatMap(rowsOf).map((r) => [r.inter_shrn_iscd, r]))
  const pct = (a, b) => (b ? (a / b) * 100 : 0)
  const plain = d.first.calls.filter((c) => c.codes.every((x) => /^\d{6}$/.test(x)))
  const alpha = d.first.calls.filter((c) => !plain.includes(c))
  const pass = (good, text) => [good ? '✅' : '❌', text]
  /** R4 — 온 행 · 시가가 있는 행 · 전일 종가가 KRX 와 같은 행 */
  const quality = (calls) => {
    const rows = [...by(calls)]
    return [
      pct(rows.length, calls.flatMap((c) => c.codes).length),
      pct(rows.filter(([, r]) => n(r, 'inter2_oprc') > 0).length, rows.length),
      prev ? pct(rows.filter(([c, r]) => n(r, 'inter2_prdy_clpr') === prev.get(c)?.[5]).length, rows.length) : null,
    ]
  }
  const text = ([a, b, c]) => `온 종목 ${a.toFixed(1)}% · 시가 있음 ${b.toFixed(1)}% · 전일 종가 일치 ${c === null ? '일봉 대기' : `${c.toFixed(1)}%`}`

  const first = by(plain)
  const bad = plain.filter((c) => !ok(c)).length
  const again = by(d.second?.calls ?? [])
  const head = plain.slice(0, 2).flatMap((c) => c.codes)
  const still = head.filter((c) => ['inter2_prpr', 'acml_tr_pbmn'].every((k) => n(first.get(c), k) === n(again.get(c), k))).length
  const SAME = { inter2_oprc: 'stck_oprc', inter2_hgpr: 'stck_hgpr', inter2_lwpr: 'stck_lwpr', inter2_prpr: 'stck_prpr', acml_tr_pbmn: 'acml_tr_pbmn' }
  const singles = d.second?.singles ?? []
  const diff = singles.flatMap((s) => Object.entries(SAME).filter(([m, o]) => n(again.get(s.code), m) !== n(rowsOf(s)[0], o)).map(([m, o]) => `${s.code} ${m} ${again.get(s.code)?.[m]}≠${rowsOf(s)[0]?.[o]}`))
  const missed = !d.second ? '15:28 에 다시 받지 못했습니다' : [...d.second.calls, ...singles].every(ok) ? null : '15:28 조회가 실패했습니다'
  const noBase = missed ?? (plain.slice(0, 2).every(ok) ? null : '15:20 조회가 실패했습니다')
  const moving = !noBase && still < head.length - 1
  const opens = [...first].filter(([c]) => day?.has(c))
  const openPct = pct(opens.filter(([c, r]) => n(r, 'inter2_oprc') === day.get(c)[2]).length, opens.length)
  const q = quality(plain)
  return [
    ['M3 ⓐ 받는 시간', ...pass(d.first.ms <= 75_000 && bad === 0, `${d.first.calls.length}건 ${(d.first.ms / 1000).toFixed(1)}초(75초 안) · 재시도 뒤 실패 ${bad}`)],
    ['M3 ⓑ 값이 멈췄나', ...(noBase ? ['➖', noBase] : pass(!moving, `${clock(d.first.calls[0].at)} 과 ${clock(d.second.calls[0].at)} 의 값이 같은 종목 ${still}/${head.length}`))],
    ['M3 ⓒ KRX 값인가', ...(missed ? ['➖', missed] : diff.length && moving ? ['➖', `값이 움직이는 중이라 가릴 수 없습니다 · ${diff.join(' · ')}`] : pass(diff.length === 0, diff.length ? diff.join(' · ') : '두 종목의 시·고·저·현재가·거래대금이 같습니다'))],
    ['M3 ⓓ 시가 일치', ...(!day ? ['⏳', '공식 시가는 다음 거래일 아침에 나옵니다'] : opens.length ? pass(openPct >= 99, `공식 시가와 같은 종목 ${openPct.toFixed(1)}%`) : ['➖', '받은 시세가 없습니다'])],
    ['M3 ⓔ 자료 합격선', ...(q[2] === null ? ['⏳', text(q)] : pass(bad === 0 && q[0] >= 99 && q[1] >= 90 && q[2] >= 98, text(q)))],
    ...(alpha.length ? [['참고 · 영문 코드', '➖', `${alpha.every(ok) ? '' : '묶음 실패 · '}${text(quality(alpha))}`]] : []),
  ]
}

// ── 시작 ───────────────────────────────────────────────────────────────────
try {
  const run = new Map(Object.entries({ pm, am, check })).get(process.argv[2])
  if (!run || process.argv.length > 3) throw new Error('사용법: auction-probe.mjs pm | am | check')
  for (const k of ['STOCK_ROOT', 'BACKTEST_DATA_DIR']) if (!process.env[k]?.trim()) throw new Error(`환경변수 ${k} 가 비어 있습니다 — 기록이 두 폴더로 갈리므로 시작하지 않습니다`)
  await run()
} catch (e) {
  say(`❌ ${e.message}`)
  process.exitCode = 1
}
