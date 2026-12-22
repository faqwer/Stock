#!/usr/bin/env node
/**
 * 장후 백테스트 원천 수집 — KRX 일봉(누락분) + KIS 1분봉(오늘 · 대상 종목) (2026-11-09 사용자 요청)
 *
 *     node --env-file=.env scripts/collect-backtest-data.mjs                 # GUI 가 장후 패스 뒤에 자동으로 부른다
 *     옵션: --date YYYY-MM-DD(기준일 · 기본 오늘 KST) · --max-calls N(KIS 상한 · 기본 2000)
 *
 * 왜: KIS 과거 분봉은 조회 깊이가 약 1년이라 매일 쌓지 않으면 사라진다(백테스트 문서 §6·§7).
 * 무엇을 (백테스트 폴더 `bt-paths.mjs` 아래):
 *   1. `raw/` — KRX 일봉 4서비스 + `raw-etf/` ETF 일별(EK-1 · 5번째), 최근 10거래일 중 없는 날만. 거래일의 0행은 미공개로 보고 쓰지 않는다(다음 날 재시도).
 *   2. `minute/<종목>/<날짜>.json` — 기준일 1분봉. 대상 = **직전 5거래일 거래량 풀(상위 30/시장 · 백테스트 유니버스와 같은
 *      함수 `volumePoolRows`)의 합집합** ∪ 보유(실거래·드라이런) ∪ 그날 계획·1단계 선발 종목. 대상 목록은 `minute/_targets/` 에 남긴다.
 *      기준일 뒤에는 직전 4거래일 중 못 받은 날을 같은 규칙으로 메운다(GUI 를 못 켠 날 · 상한 안에서).
 *
 * ── 계약 ────────────────────────────────────────────────────────────────
 *  1. **매매 경로가 아니다** — 판정·주문·state 쓰기 0(state/ 는 읽기만) · 실패해도 exit 0(분석 원천일 뿐 장후 정산을 흔들지 않는다)
 *     ⚠️ 예외: 원천 폴더 해석(`bt-paths.mjs`)이 import 시점에 던지면(`BACKTEST_DATA_DIR`·GUI 지정 폴더가 없음 · DU §12-A) exit≠0 이고
 *     `collect-status.json` 도 남지 않는다 — GUI 가 시작 기록에 사유(`SOURCE_DIR_MISSING`)를 남기고 탭이 보인다. 그날은 다시 돌지 않으므로
 *     KIS 1분봉(조회 깊이 약 1년)은 다음 거래일의 직전 4거래일 메우기 범위 안에서만 회복된다. 장후 다른 스텝에는 영향 없음.
 *  2. **데몬이 살아 있으면 KIS 를 부르지 않는다** — 매 건 확인, 뜨면 즉시 멈춘다(limiter 가 프로세스 단위라 손절 감시가 밀린다).
 *     장후 패스가 도는 중(오늘 마커 finishedAt null)에도 멈춘다(settle-day 캔들 수집과 한도를 나눠 쓴다) ·
 *     거래일 07:30~15:40 에는 KIS 단계를 거부한다(수동 CLI 가 아침 브리핑·08:55 자동 START 와 겹치지 않게)
 *  3. 이미 받은 파일은 건너뛴다(재실행 = 이어 받기) · 0봉도 기록(조회 범위 밖 · 재시도 무의미)
 *  4. 키는 헤더로만 · 로그에 URL 금지(KRX `fetchOne`·KIS `kis-minute.mjs` 가 소유)
 *  5. ⛔ 수집물 커밋 금지(백테스트 폴더는 gitignore · KRX 약관 §11②)
 *  6. **KIS 키 = 모의 키 전용**(L0 C5 · `kis-minute.mjs::minuteKisSource`) — `KIS_PAPER_APP_KEY`/`SECRET` + 모의 주소 상수 ·
 *     없으면 paper `.env` 일 때만 현행 키 · live 인데 없으면 `COLLECT_SKIPPED NO_PAPER_KEY`(⛔ 실전 키 폴백 금지)
 *  stdout 마지막 줄 = `COLLECT_DONE …` 또는 `COLLECT_SKIPPED <사유>` (GUI 가 로그로만 쓴다)
 * ──────────────────────────────────────────────────────────────────────────
 * 면책: 분석 도구이며 투자 자문이 아니다.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { isTradingDay, kstParts, previousTradingDay } from '../engine/calendar.mjs'
import { runningDaemonPid } from '../engine/daemonPid.mjs'
import { getToken, kisConfig } from '../engine/kis/auth.mjs'
import { cachePath, statePath } from '../engine/paths.mjs'
import { BT_DIR, BT_ETF, BT_MINUTE, BT_RAW } from './analysis/bt-paths.mjs'
import { HOURS, TR_ID, fetchDay, minuteKisSource } from './analysis/kis-minute.mjs'
import { fetchOne } from './analysis/l-backtest.mjs'
import { volumePoolRows } from './analysis/l-backtest-run.mjs'

const argv = process.argv.slice(2)
const opt = (k) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : null)
const log = (s) => process.stdout.write(`${s}\n`)
const POOL_DAYS = 5 // 직전 5거래일 풀(2026-11-09 사용자 판정)
const CATCHUP_DAYS = 4
const KRX_DAYS = 10
const MAX_CALLS = Number(opt('max-calls')) > 0 ? Number(opt('max-calls')) : 2000
const KRX_SVC = ['KOSPI', 'KOSDAQ', 'IDX_KOSPI', 'IDX_KOSDAQ', 'ETF'] // ETF = EK-1(별도 폴더 raw-etf/ · 하루 +1호출)

const toDate = (iso) => new Date(`${iso}T00:00:00Z`)
const isoOf = (d) => kstParts(d).isoDate
const compact = (iso) => iso.replaceAll('-', '')
/** tmp → rename — 끊긴 반쪽 파일을 이어 받기(existsSync)가 영구히 건너뛰지 않게. */
const writeAtomic = (f, text) => {
  writeFileSync(`${f}.tmp`, text)
  renameSync(`${f}.tmp`, f)
}
const readJSONOr = (f, def = null) => {
  try {
    return JSON.parse(readFileSync(f, 'utf8'))
  } catch {
    return def
  }
}
/** 객체 트리에서 6자리 ticker 를 모은다(파일 형식이 바뀌어도 조용히 0건이 되지 않게 깊이 4까지). */
function tickersIn(v, out = new Set(), depth = 0) {
  if (!v || typeof v !== 'object' || depth > 4) return out
  if (Array.isArray(v)) for (const x of v) tickersIn(x, out, depth + 1)
  else {
    if (typeof v.ticker === 'string' && /^\d{6}$/.test(v.ticker)) out.add(v.ticker)
    for (const x of Object.values(v)) if (x && typeof x === 'object') tickersIn(x, out, depth + 1)
  }
  return out
}
/** 기준일 직전 n 거래일(ISO · 최근 → 과거). */
function prevSessions(iso, n) {
  const out = []
  let d = toDate(iso)
  while (out.length < n) {
    d = previousTradingDay(d)
    out.push(isoOf(d))
  }
  return out
}

const today = opt('date') ?? kstParts().isoDate
const summary = { date: today, krx: { ok: 0, failed: 0, unpublished: 0 }, minute: { ok: 0, empty: 0, failed: 0 }, calls: 0, targets: 0, stopped: null }
const finish = (line) => {
  try {
    writeFileSync(join(BT_DIR, 'collect-status.json'), JSON.stringify({ ...summary, finishedAt: new Date().toISOString(), line }, null, 2))
  } catch {}
  log(line)
  process.exit(0)
}

try {
  if (!isTradingDay(toDate(today))) finish(`COLLECT_SKIPPED 휴장일 ${today}`)
  mkdirSync(BT_RAW, { recursive: true })
  mkdirSync(join(BT_MINUTE, '_targets'), { recursive: true })

  // ── 1. KRX 일봉 — 최근 10거래일(기준일 포함) 중 없는 날 ──────────────────
  const krxKey = process.env.KRX_API_KEY
  if (!krxKey) log('[collect] KRX_API_KEY 없음 — 일봉 수집 생략(분봉 대상은 있는 일봉·거래량 스냅샷으로 만든다)')
  else {
    for (const iso of [today, ...prevSessions(today, KRX_DAYS - 1)]) {
      for (const svc of KRX_SVC) {
        const f = join(svc === 'ETF' ? BT_ETF : BT_RAW, `${svc}-${compact(iso)}.json`)
        // 거래일인데 `[]` 인 기존 파일 = 옛 `l-backtest --fetch` 가 당일 미공개를 휴장으로 남긴 것 → 다시 받는다
        if (existsSync(f) && !(isTradingDay(toDate(iso)) && readFileSync(f, 'utf8') === '[]')) continue
        let r = await fetchOne(svc, compact(iso), krxKey, { refuseEmpty: true })
        if (!r.ok && r.why !== '0행(미공개)') r = await fetchOne(svc, compact(iso), krxKey, { refuseEmpty: true })
        if (r.ok) summary.krx.ok++
        else if (r.why === '0행(미공개)') summary.krx.unpublished++
        else {
          summary.krx.failed++
          log(`[collect] KRX ${svc} ${iso} 실패: ${r.why}`)
        }
      }
    }
  }

  // ── 2. 분봉 대상 ─────────────────────────────────────────────────────────
  const poolMemo = new Map()
  const poolOf = (iso) => {
    if (poolMemo.has(iso)) return poolMemo.get(iso)
    const set = new Set()
    let ok = true
    for (const m of ['KOSPI', 'KOSDAQ']) {
      const rows = readJSONOr(join(BT_RAW, `${m}-${compact(iso)}.json`))
      if (!Array.isArray(rows) || rows.length === 0) ok = false
      else for (const r of volumePoolRows(rows)) set.add(r[0])
    }
    const v = ok ? set : null
    poolMemo.set(iso, v)
    return v
  }
  const targetsFor = (iso) => {
    const set = new Set()
    const missingPools = []
    for (const s of prevSessions(iso, POOL_DAYS)) {
      const p = poolOf(s)
      if (p) for (const t of p) set.add(t)
      else missingPools.push(s)
    }
    // 직전 거래일 일봉이 아직 없으면(KRX 미공개·키 없음) 장후 거래량 스냅샷으로 메운다(운영 1단계 풀 원천 · DM)
    if (missingPools.length) for (const t of tickersIn(readJSONOr(cachePath('volume-pool', 'latest.json')))) set.add(t)
    for (const f of [statePath('positions.json'), statePath('positions.dryrun.json'), statePath(`plan-${iso}.json`), statePath(`premarket-stage1-${iso}.json`)]) {
      for (const t of tickersIn(readJSONOr(f))) set.add(t)
    }
    return { tickers: [...set].sort(), missingPools }
  }

  const days = [today, ...prevSessions(today, CATCHUP_DAYS)]
  const queue = []
  for (const iso of days) {
    const manifest = join(BT_MINUTE, '_targets', `${compact(iso)}.json`)
    // 과거 날짜는 그날 남긴 목록을 우선한다(그날의 보유·계획이 들어 있다) — 없으면 같은 규칙으로 다시 만든다
    const saved = iso === today ? null : readJSONOr(manifest)
    const { tickers, missingPools } = saved?.tickers ? { tickers: saved.tickers, missingPools: saved.missingPools ?? [] } : targetsFor(iso)
    if (!saved) writeAtomic(manifest, JSON.stringify({ day: iso, builtAt: new Date().toISOString(), poolDays: POOL_DAYS, missingPools, count: tickers.length, tickers }))
    if (iso === today) {
      summary.targets = tickers.length
      log(`[collect] ${iso} 분봉 대상 ${tickers.length}종목${missingPools.length ? ` · 일봉 없는 풀 날짜 ${missingPools.join(',')}(거래량 스냅샷으로 대체)` : ''}`)
    }
    for (const t of tickers) if (!existsSync(join(BT_MINUTE, t, `${compact(iso)}.json`))) queue.push({ ticker: t, iso })
  }
  if (!queue.length) finish(`COLLECT_DONE 분봉 새로 받을 것 없음 · KRX ${JSON.stringify(summary.krx)}`)

  // ── 3. KIS 분봉 ──────────────────────────────────────────────────────────
  const nowP = kstParts()
  const nowMin = nowP.hh * 60 + nowP.mm
  if (isTradingDay(new Date()) && nowMin >= 7 * 60 + 30 && nowMin < 15 * 60 + 40) {
    summary.stopped = 'market-hours'
    finish(`COLLECT_SKIPPED 거래일 07:30~15:40 — 브리핑·데몬과 KIS 한도를 나눠 쓰지 않는다(분봉 ${queue.length}건 미수집)`)
  }
  /** 장후 패스가 도는 중인가 — 오늘 마커가 있고 finishedAt 이 null. 판독 실패 = 아님(마커는 GUI 소유). */
  const passRunning = () => {
    const m = readJSONOr(statePath('postmarket-run.json'))
    return m?.date === kstParts().isoDate && m.finishedAt === null
  }
  if (runningDaemonPid()) {
    summary.stopped = 'daemon'
    finish(`COLLECT_SKIPPED 데몬 가동 중 — 분봉 ${queue.length}건 미수집(다음 실행이 이어 받는다)`)
  }
  // L0 C5 — 분봉 수집 = 모의 키 전용(`minuteKisSource` 1곳). live 인데 모의 키가 없으면 KIS 단계를 건너뛴다(KRX 는 위에서 이미 돌았다).
  //   ⛔ live 에서 KIS_APP_KEY(실전 매매 키)로 폴백하지 마라 — 데몬과 같은 키 한도를 나눈다. 로그는 키 출처만(값 0).
  const keySrc = minuteKisSource(process.env)
  log(`[collect] KIS 키 출처 ${keySrc.source}`)
  if (keySrc.source === 'skipped') {
    summary.stopped = 'no-paper-key'
    finish(`COLLECT_SKIPPED NO_PAPER_KEY — 실전 모드인데 KIS_PAPER_APP_KEY·KIS_PAPER_APP_SECRET 이 없다(분봉 ${queue.length}건 미수집 · KRX ${JSON.stringify(summary.krx)})`)
  }
  const kis = kisConfig(keySrc.overrides)
  const token = await getToken(kis)
  log(`[collect] 분봉 ${queue.length}건 · 호출 상한 ${MAX_CALLS} · 예상 ≤ ${queue.length * HOURS.length}`)
  let consecutiveFail = 0
  for (let i = 0; i < queue.length; i++) {
    if (summary.calls + HOURS.length > MAX_CALLS) {
      summary.stopped = 'max-calls'
      break
    }
    if (runningDaemonPid()) {
      summary.stopped = 'daemon'
      break
    }
    if (passRunning()) {
      summary.stopped = 'postmarket-pass'
      break
    }
    const { ticker, iso } = queue[i]
    const r = await fetchDay(kis, token, ticker, compact(iso))
    summary.calls += r.calls
    if (r.err) {
      summary.minute.failed++
      log(`[collect] ✗ ${ticker} ${iso}: ${r.err}`)
      if (++consecutiveFail >= 5) {
        summary.stopped = 'consecutive-fail'
        break
      }
      continue
    }
    consecutiveFail = 0
    mkdirSync(join(BT_MINUTE, ticker), { recursive: true })
    writeAtomic(join(BT_MINUTE, ticker, `${compact(iso)}.json`), JSON.stringify({ ticker, day: compact(iso), tr: TR_ID, fetchedAt: new Date().toISOString(), fields: ['hhmmss', 'open', 'high', 'low', 'close', 'volume'], bars: r.bars }))
    if (r.bars.length) summary.minute.ok++
    else summary.minute.empty++
  }
  finish(`COLLECT_DONE 분봉 ${JSON.stringify(summary.minute)} · 호출 ${summary.calls}${summary.stopped ? ` · 중단 ${summary.stopped}` : ''} · KRX ${JSON.stringify(summary.krx)}`)
} catch (e) {
  // 분석 원천 수집이라 장후 정산을 흔들지 않는다 — 사유만 남기고 0 으로 끝낸다(메시지에 URL 이 없는 경로만 지난다)
  summary.stopped = `error:${e?.name ?? 'Error'}`
  finish(`COLLECT_DONE 오류로 중단(${e?.message ?? e?.name}) · 분봉 ${JSON.stringify(summary.minute)} · 호출 ${summary.calls}`)
}
