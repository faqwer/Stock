#!/usr/bin/env node
/**
 * 종목 단위 수급 실측 — KIS 종목별 투자자 일별(`FHPTJ04160001`)의 **과거 깊이**·필드 확인
 * (2026-11-24 사용자 요청 · 종목 단위 수급 가설의 착수 선행 조건 · 섹터 단위는 `DG` 에서 기각됨)
 *
 *     node --env-file=.env scripts/analysis/stock-flow-probe.mjs
 *     node --env-file=.env scripts/analysis/stock-flow-probe.mjs --date 20261121 --ticker 005930 --max-pages 10
 *     node --env-file=.env scripts/analysis/stock-flow-probe.mjs --extra 000660,247540
 *     node scripts/analysis/stock-flow-probe.mjs --summary            # KIS 호출 0건 · 마지막 덤프 재출력
 *
 * 묻는 것은 세 가지다.
 *  ① **과거 깊이** — 1회 호출이 몇 거래일을 주는가 · 날짜를 거슬러 올려 다시 부르면 더 옛날이 오는가 ·
 *     어디서 끊기는가. 백테스트 가능 여부가 이 값 하나에 달렸다(사전 기준: 약 2년 = 500거래일).
 *  ② **필드** — 외국인·기관·개인 순매수 수량·대금 필드가 실제로 있고 0 이 아닌가 · 시장(KOSPI/KOSDAQ)에 따라 다른가.
 *  ③ **대조** — `FHKST01010900`(종목별 투자자 · 날짜 인자 없음)이 주는 행 수·범위.
 *
 * 깊이 탐색은 **날짜 역행 페이징**이다 — 응답의 가장 옛 날짜 하루 전을 `FID_INPUT_DATE_1` 로 다시 부른다.
 * 멈춤: 오류 · 빈 응답 · 더 옛 날짜가 안 옴 · `--max-pages`(기본 10 · 상한 40).
 *
 * ── 이 파일의 계약 (sector-flow-probe.mjs 와 같다) ──────────────────────────
 *  1. **매매 경로가 아니다.** engine/·build-plan·daemon 어디서도 import 되지 않는다.
 *  2. **`test-gate` 에 등록하지 않는다** — 살아 있는 시장을 읽는 스크립트다.
 *  3. **`state/` 를 건드리지 않는다.** 산출물은 `cache/stock-flow/` 뿐이다(gitignore 대상).
 *  4. **주문을 내지 않는다.** 조회(GET) 기본 최대 13회(깊이 10 + 추가 종목 2 + 대조 1) + 토큰뿐이다
 *     (limiter 0.8건/초 → 약 17초). 데몬이 떠 있으면 거부한다.
 *  5. 유지보수 의무 없음 — 실측이 끝나면 지워도 된다.
 * ──────────────────────────────────────────────────────────────────────────
 *
 * ⛔ **관측된 값만 스펙에 쓴다** (문서 추정 금지).
 * ⛔ 모의에서 거부됐다고 "불가" 로 적지 마라 — **"모의 미지원 · 실전 미측정"** 이다.
 * ⚠️ 기본 기준일은 **직전 거래일**이다 — 이 API 는 장중(00:00~15:40)에 당일 날짜를 주면 `OPSQ2001` 로 거부한다(`DG` 실측).
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { kstParts, previousTradingDay } from '../../engine/calendar.mjs'
import { runningDaemonPid } from '../../engine/daemonPid.mjs'
import { httpTimeoutMs, timeoutMessage } from '../../engine/httpTimeout.mjs'
import { commonHeaders, getToken, kisConfig } from '../../engine/kis/auth.mjs'
import { acquire } from '../../engine/kis/limiter.mjs'
import { cachePath } from '../../engine/paths.mjs'

const TIMEOUT_MS = httpTimeoutMs('KIS_QUOTE_TIMEOUT_MS', 5_000)
const OUT_DIR = cachePath('stock-flow')
const Q = '/uapi/domestic-stock/v1/quotations'
const MAX_PAGES_CAP = 40
/** 사전 기준 — 약 2년. 결과를 보고 바꾸지 않는다. */
const BACKTEST_MIN_DAYS = 500
/** 호출 추정용 풀 크기(KOSPI100 + 거래량 풀 30/시장 근사). 판정이 아니라 비용 안내다. */
const EST_POOL = 160

const arg = (name) => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : null
}
const pad = (v) => String(v).padStart(2, '0')
const ymd = (d) => {
  const p = kstParts(d)
  return `${p.y}${pad(p.m)}${pad(p.d)}`
}
/** YYYYMMDD 의 하루 전(달력일). 휴장일이면 API 가 그 이전 거래일부터 줄 것으로 본다 — 관측 대상. */
const dayBefore = (s) => {
  const t = Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)) - 86_400_000
  return new Date(t).toISOString().slice(0, 10).replaceAll('-', '')
}

/** 공통 GET — 원문을 그대로 남긴다. ⛔ URL 을 로그·덤프에 싣지 않는다. */
async function raw(path, params, trId, kis, token) {
  await acquire()
  const url = new URL(`${kis.baseUrl}${path}`)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  let res
  try {
    res = await fetch(url, { headers: commonHeaders(kis, token, trId), signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e) {
    return { error: timeoutMessage(e, TIMEOUT_MS) }
  }
  const text = await res.text()
  try {
    const body = text ? JSON.parse(text) : null
    return { httpStatus: res.status, rt_cd: body?.rt_cd ?? null, msg_cd: body?.msg_cd ?? null, msg1: body?.msg1 ?? null, body }
  } catch {
    return { httpStatus: res.status, nonJson: text.slice(0, 300) }
  }
}

const ok = (r) => r.httpStatus === 200 && r.rt_cd === '0'
const asRows = (v) => (v == null ? [] : Array.isArray(v) ? v : [v])
/** 일별 행 — 날짜 필드가 있는 쪽(output2 우선 · 없으면 output). */
const dailyRows = (body) => {
  for (const k of ['output2', 'output', 'output1']) {
    const rows = asRows(body?.[k]).filter((x) => /^\d{8}$/.test(x?.stck_bsop_date ?? ''))
    if (rows.length) return rows
  }
  return []
}

const byStockDaily = (ticker, date) => ['investor-trade-by-stock-daily', 'FHPTJ04160001',
  { FID_COND_MRKT_DIV_CODE: 'J', FID_INPUT_ISCD: ticker, FID_INPUT_DATE_1: date, FID_ORG_ADJ_PRC: '', FID_ETC_CLS_CODE: '' }]

function pageInfo(r) {
  const rows = ok(r) ? dailyRows(r.body) : []
  const dates = rows.map((x) => x.stck_bsop_date).sort()
  return { rows: rows.length, oldest: dates[0] ?? null, newest: dates.at(-1) ?? null }
}

async function probe() {
  const dateArg = arg('--date')
  if (dateArg !== null && !/^\d{8}$/.test(dateArg)) {
    console.error(`❌ --date 는 YYYYMMDD 8자리다: "${dateArg}"`)
    process.exit(1)
  }
  const ticker = arg('--ticker') ?? '005930'
  const extra = (arg('--extra') ?? '000660,247540').split(',').map((s) => s.trim()).filter(Boolean)
  for (const t of [ticker, ...extra]) {
    if (!/^[0-9A-Z]{6}$/.test(t)) {
      console.error(`❌ 종목코드는 6자리다: "${t}"`)
      process.exit(1)
    }
  }
  const maxPagesRaw = Number(arg('--max-pages') ?? 10)
  if (!Number.isInteger(maxPagesRaw) || maxPagesRaw < 1 || maxPagesRaw > MAX_PAGES_CAP) {
    console.error(`❌ --max-pages 는 1~${MAX_PAGES_CAP} 정수다: "${arg('--max-pages')}"`)
    process.exit(1)
  }
  const date = dateArg ?? ymd(previousTradingDay(new Date()))

  const daemon = runningDaemonPid()
  if (daemon) {
    console.error(`❌ 데몬이 가동 중이다 (pid ${daemon}). limiter 가 프로세스 단위라 겹치면 손절 감시 시세가 EGW00201 로 밀린다.`)
    console.error('   데몬 종료 뒤(15:40 이후) 다시 돌린다.')
    process.exit(1)
  }

  const kis = kisConfig()
  const token = await getToken(kis)
  const results = []
  const call = async (label, kind, [path, trId, params]) => {
    const r = { label, kind, trId, params, ...(await raw(`${Q}/${path}`, params, trId, kis, token)) }
    results.push(r)
    return r
  }

  // ① 깊이 — 날짜 역행 페이징
  let cursor = date
  let prevOldest = null
  for (let page = 1; page <= maxPagesRaw; page++) {
    const r = await call(`깊이 ${ticker} p${page} (기준 ${cursor})`, 'depth', byStockDaily(ticker, cursor))
    const info = pageInfo(r)
    process.stdout.write(`  · p${page} ${cursor}: ${ok(r) ? `${info.rows}행 ${info.oldest ?? '-'}~${info.newest ?? '-'}` : `실패 ${r.msg_cd ?? r.error ?? r.httpStatus}`}\n`)
    if (!ok(r) || !info.rows || !info.oldest) break
    if (prevOldest && info.oldest >= prevOldest) break // 더 옛날이 오지 않는다 = 끝
    prevOldest = info.oldest
    cursor = dayBefore(info.oldest)
  }
  // ② 다른 종목·시장 — 1페이지씩
  for (const t of extra) await call(`필드 ${t} (기준 ${date})`, 'extra', byStockDaily(t, date))
  // ③ 대조 — 날짜 인자 없는 종목별 투자자
  await call(`대조 ${ticker} 종목별 투자자`, 'compare', ['inquire-investor', 'FHKST01010900', { FID_COND_MRKT_DIV_CODE: 'J', FID_INPUT_ISCD: ticker }])

  const { y, m, d, hh, mm } = kstParts(new Date())
  const dump = { stampKST: `${y}-${pad(m)}-${pad(d)} ${pad(hh)}:${pad(mm)}`, date, ticker, maxPages: maxPagesRaw, isVts: kis.isVts, results }
  mkdirSync(OUT_DIR, { recursive: true })
  const file = join(OUT_DIR, `stock-flow-${y}${pad(m)}${pad(d)}-${pad(hh)}${pad(mm)}-${kis.isVts ? 'vts' : 'real'}.json`)
  writeFileSync(file, JSON.stringify(dump, null, 2))
  summarize(dump)
  console.log(`  원문: ${file}\n`)
}

const FLOW_RE = /_(ntby|seln|shnu)_(qty|tr_pbmn)$/

function flowFields(rows) {
  const keys = Object.keys(rows[0] ?? {}).filter((k) => FLOW_RE.test(k))
  return keys.map((k) => {
    const nonZero = rows.filter((x) => x[k] != null && x[k] !== '' && Number(x[k]) !== 0).length
    return `${k} ${nonZero}/${rows.length}`
  })
}

function summarize(dump) {
  console.log(`\n📋 ${dump.stampKST} · ${dump.isVts ? '모의(VTS)' : '실전'} 계좌 · 기준일 ${dump.date} · 깊이 종목 ${dump.ticker}\n`)
  for (const r of dump.results) {
    const why = r.error ?? r.nonJson ?? `HTTP ${r.httpStatus} · rt_cd ${r.rt_cd} · ${r.msg_cd} ${r.msg1 ?? ''}`.trim()
    console.log(`${ok(r) ? '✅' : '❌'} ${r.label}  [${r.trId}]  ${why}`)
    if (!ok(r)) continue
    const rows = dailyRows(r.body)
    const info = pageInfo(r)
    const outKeys = ['output', 'output1', 'output2'].filter((k) => r.body?.[k] != null).map((k) => `${k}:${asRows(r.body[k]).length}`)
    console.log(`     ${outKeys.join(' · ')} · 일별 ${info.rows}행 ${info.oldest ?? '-'}~${info.newest ?? '-'}`)
    if (r.kind !== 'depth' || r === dump.results.find((x) => x.kind === 'depth')) {
      const ff = flowFields(rows)
      console.log(`     수급 필드(0 아닌 행): ${ff.length ? ff.join(' · ') : '없음'}`)
      if (rows[0]) console.log(`     첫 행 키: ${Object.keys(rows[0]).join(',')}`)
    }
  }

  // 깊이 판정
  const depth = dump.results.filter((x) => x.kind === 'depth' && ok(x))
  const dates = new Set(depth.flatMap((r) => dailyRows(r.body).map((x) => x.stck_bsop_date)))
  const sorted = [...dates].sort()
  const perPage = depth.length ? Math.max(...depth.map((r) => pageInfo(r).rows)) : 0
  const hitCap = dump.results.filter((x) => x.kind === 'depth').length >= dump.maxPages && ok(dump.results.filter((x) => x.kind === 'depth').at(-1))
  console.log('\n📏 깊이')
  console.log(`   고유 거래일 ${dates.size}일 · ${sorted[0] ?? '-'} ~ ${sorted.at(-1) ?? '-'} · 페이지당 최대 ${perPage}행 · 페이지 ${depth.length}`)
  if (hitCap) console.log(`   ⚠️ --max-pages(${dump.maxPages})에서 멈췄다 — 끝이 아니다. 더 깊이 재려면 상한을 올려 다시 돈다.`)
  if (dates.size >= BACKTEST_MIN_DAYS) {
    console.log(`   ✅ 사전 기준(${BACKTEST_MIN_DAYS}거래일) 충족 — 백테스트 원천으로 쓸 수 있다.`)
  } else if (!hitCap) {
    console.log(`   ❌ 사전 기준(${BACKTEST_MIN_DAYS}거래일) 미달 — 과거 검증 불가. 남는 길은 앞으로 쌓는 것(장후 누적)뿐이다.`)
  } else {
    console.log(`   ⏸ 판정 보류 — 상한에서 멈춰 끝을 모른다.`)
  }
  if (perPage > 0) {
    const pages = Math.ceil(BACKTEST_MIN_DAYS / perPage)
    const calls = pages * EST_POOL
    console.log(`   💡 호출 추정: ${BACKTEST_MIN_DAYS}거래일 × ${EST_POOL}종목 ≈ ${pages}페이지/종목 × ${EST_POOL} = ${calls}회 (0.8건/초 ≈ ${Math.ceil(calls / 0.8 / 60)}분) · 운영 누적은 +${EST_POOL}회/일`)
    console.log('      ⚠️ 운영 반영은 제0원칙 승인 사항이다(KIS 호출 증가). 이 숫자는 판정이 아니라 비용 안내다.')
  }
  console.log('\n  판정 규칙:')
  console.log('  · 모의에서 ❌ 면 "모의 미지원 · 실전 미측정".')
  console.log('  · ✅ 인데 수급 필드가 전부 0 이면 기준일이 휴장일·장중이다 — 장후 거래일 날짜로 다시 잰다.')
  console.log('  · 역행 페이징이 같은 범위를 되풀이하면 이 API 는 날짜 인자로 과거를 넘기지 않는 것이다(깊이 = 1페이지).\n')
}

function latestDump() {
  const files = readdirSync(OUT_DIR).filter((f) => f.endsWith('.json')).sort()
  if (!files.length) throw new Error(`${OUT_DIR} 에 덤프가 없다 — 먼저 --summary 없이 돌린다.`)
  return JSON.parse(readFileSync(join(OUT_DIR, files.at(-1)), 'utf8'))
}

if (process.argv.includes('--summary')) summarize(latestDump())
else await probe()
