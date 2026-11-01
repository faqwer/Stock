#!/usr/bin/env node
/**
 * 관심종목(멀티종목) 시세 API 실측 — 후보 `DI` "하루 3장 지도" 의 장중 시세 원천 2차 확인 (2026-11-01)
 *
 *     node --env-file=.env scripts/analysis/multprice-probe.mjs
 *     node scripts/analysis/multprice-probe.mjs --summary          # KIS 호출 0건 · 마지막 덤프 재출력
 *
 * 1차(`market-cap-probe.mjs`)에서 시가총액 순위는 **1회 30행 · 연속조회 없음 · KOSPI100 30/99** 였다.
 * 이 API 는 종목을 직접 지정한다 — 섹터 지도의 KOSPI100 티커를 30개씩 나눠 부른다.
 *  ⓐ 모의 계좌 응답 여부(공식 예제에 모의 분기 없음 — 정황일 뿐).
 *  ⓑ 1회 실제 행 수(예제 docstring "최대 30종목") · 요청 순서와 응답 순서가 같은가 · 빠지는 티커.
 *  ⓒ 필드 실재 — `inter_shrn_iscd`·`inter2_prpr`·`prdy_ctrt`·`inter2_oprc`·`inter2_prdy_clpr`·`prdy_vrss_sign`.
 *     시가총액 필드는 **없다**(예제 매핑 기준) → 지도 크기는 섹터 지도의 상장주수 × 현재가로 만든다(확인 대상: 현재가 실재).
 *  ⓓ KOSPI100 전부를 덮는 호출 수 = ⌈티커 수 / 30⌉.
 *  ⓔ 장중 실시간 여부는 장후 실측이 답하지 못한다. 대신 `inter2_prpr` 를 섹터 지도의 `close`(직전 장후 종가)와
 *     대조해 **같은 날 종가를 돌려주는지**만 본다 · `inter2_oprc > 0` 비율(`quoteIsLive` 규칙의 판별자)도 남긴다.
 *
 * 원천: KIS 공식 `open-trading-api/examples_llm/domestic_stock/intstock_multprice/intstock_multprice.py`
 *   API `/uapi/domestic-stock/v1/quotations/intstock-multprice` · TR `FHKST11300006`
 *   `FID_COND_MRKT_DIV_CODE_n`(J) · `FID_INPUT_ISCD_n` · n = 1..30
 *
 * ── 이 파일의 계약 (market-cap-probe.mjs 와 같다) ────────────────────────────
 *  1. **매매 경로가 아니다.** engine/·build-plan·daemon 어디서도 import 되지 않는다.
 *  2. **`test-gate` 에 등록하지 않는다** — 살아 있는 시장을 읽는 스크립트다.
 *  3. **`state/` 에 쓰지 않는다**(`sector-map.json` 은 읽기만). 산출물은 `cache/multprice/` 뿐이다.
 *  4. **주문을 내지 않는다.** 조회(GET) ⌈티커/30⌉ = 4회 안팎 + 토큰.
 *  5. 데몬 가동 중에는 거부한다(limiter 가 프로세스 단위).
 *  6. 유지보수 의무 없음 — 실측이 끝나면 지워도 된다.
 * ──────────────────────────────────────────────────────────────────────────
 *
 * ⛔ **관측된 값만 스펙에 쓴다**. ⛔ 모의에서 거부됐다고 "불가" 로 적지 마라 — "모의 미지원 · 실전 미측정".
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { kstParts } from '../../engine/calendar.mjs'
import { runningDaemonPid } from '../../engine/daemonPid.mjs'
import { httpTimeoutMs, timeoutMessage } from '../../engine/httpTimeout.mjs'
import { commonHeaders, getToken, kisConfig } from '../../engine/kis/auth.mjs'
import { acquire } from '../../engine/kis/limiter.mjs'
import { cachePath } from '../../engine/paths.mjs'
import { statePath } from '../../engine/state.mjs'

const TIMEOUT_MS = httpTimeoutMs('KIS_QUOTE_TIMEOUT_MS', 5_000)
const OUT_DIR = cachePath('multprice')
const PATH = '/uapi/domestic-stock/v1/quotations/intstock-multprice'
const TR_ID = 'FHKST11300006'
const CHUNK = 30
const FIELDS = ['inter_shrn_iscd', 'inter_kor_isnm', 'inter2_prpr', 'prdy_vrss_sign', 'prdy_ctrt', 'inter2_oprc', 'inter2_prdy_clpr', 'acml_vol', 'acml_tr_pbmn', 'hour_cls_code']

const pad = (v) => String(v).padStart(2, '0')

function sectorMap() {
  const f = statePath('sector-map.json')
  if (!existsSync(f)) return null
  const j = JSON.parse(readFileSync(f, 'utf8'))
  return { asOf: j.asOfDate ?? '?', stocks: (j.stocks ?? []).map((s) => ({ ticker: s.ticker, close: s.close, changePct: s.changePct })) }
}

async function call(kis, token, tickers) {
  await acquire()
  const url = new URL(`${kis.baseUrl}${PATH}`)
  tickers.forEach((t, i) => {
    url.searchParams.set(`FID_COND_MRKT_DIV_CODE_${i + 1}`, 'J')
    url.searchParams.set(`FID_INPUT_ISCD_${i + 1}`, t)
  })
  const t0 = Date.now()
  let res
  try {
    res = await fetch(url, { headers: commonHeaders(kis, token, TR_ID), signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e) {
    return { tickers, error: timeoutMessage(e, TIMEOUT_MS) }
  }
  const text = await res.text()
  const meta = { tickers, httpStatus: res.status, respTrCont: res.headers.get('tr_cont'), ms: Date.now() - t0 }
  try {
    const body = text ? JSON.parse(text) : null
    return { ...meta, rt_cd: body?.rt_cd ?? null, msg_cd: body?.msg_cd ?? null, msg1: body?.msg1 ?? null, body }
  } catch {
    return { ...meta, nonJson: text.slice(0, 300) }
  }
}

const ok = (p) => p.httpStatus === 200 && p.rt_cd === '0'
const rowsOf = (p) => (Array.isArray(p.body?.output) ? p.body.output : p.body?.output ? [p.body.output] : [])

function summarize(dump) {
  console.log(`\n📋 ${dump.stampKST} · ${dump.isVts ? '모의(VTS)' : '실전'} 계좌 · TR ${TR_ID} · 섹터 지도 ${dump.asOf} · 티커 ${dump.total}종\n`)
  const all = []
  dump.calls.forEach((p, i) => {
    const why = p.error ?? p.nonJson ?? `HTTP ${p.httpStatus} · rt_cd ${p.rt_cd} · ${p.msg_cd ?? ''} ${p.msg1 ?? ''}`.trim()
    const rows = ok(p) ? rowsOf(p) : []
    const got = rows.map((r) => r.inter_shrn_iscd)
    const sameOrder = got.length === p.tickers.length && got.every((t, k) => t === p.tickers[k])
    const missing = p.tickers.filter((t) => !got.includes(t))
    console.log(`${ok(p) ? '✅' : '❌'} 호출 ${i + 1}: 요청 ${p.tickers.length}종 → ${why} · 행 ${ok(p) ? rows.length : '-'} · 순서 일치 ${ok(p) ? (sameOrder ? '예' : '아니오') : '-'} · 응답 tr_cont=${JSON.stringify(p.respTrCont)} · ${p.ms ?? '-'}ms`)
    if (missing.length) console.log(`     응답에 없는 티커 ${missing.length}: ${missing.join(' ')}`)
    all.push(...rows)
  })
  if (!all.length) return
  const first = all[0]
  console.log(`\n  키 ${Object.keys(first).length}개: ${Object.keys(first).join(',')}`)
  console.log(`  빠진 필드: ${FIELDS.filter((f) => !(f in first)).join(',') || '없음'}`)
  console.log(`  첫 행: ${first.inter_shrn_iscd} ${first.inter_kor_isnm} · 현재가 ${first.inter2_prpr} · 등락 ${first.prdy_ctrt}% · 부호 ${first.prdy_vrss_sign} · 시가 ${first.inter2_oprc} · 전일종가 ${first.inter2_prdy_clpr} · hour_cls_code ${first.hour_cls_code}`)
  const byTicker = new Map(dump.stocks.map((s) => [s.ticker, s]))
  let cmp = 0, sameClose = 0, samePct = 0, live = 0, badPrice = 0
  const diffs = []
  for (const r of all) {
    const px = Number(r.inter2_prpr)
    if (!(Number.isFinite(px) && px > 0)) badPrice++
    if (Number(r.inter2_oprc) > 0) live++
    const s = byTicker.get(r.inter_shrn_iscd)
    if (!s || typeof s.close !== 'number') continue
    cmp++
    if (px === s.close) sameClose++
    else if (diffs.length < 8) diffs.push(`${r.inter_shrn_iscd} ${px}≠${s.close}`)
    if (typeof s.changePct === 'number' && Math.abs(Number(r.prdy_ctrt) - s.changePct) < 0.011) samePct++
  }
  console.log(`  응답 행 ${all.length} / 요청 ${dump.total} · 현재가 비정상(≤0·비숫자) ${badPrice} · 시가>0 ${live}`)
  console.log(`  섹터 지도 종가 대조(${cmp}종): 현재가=종가 ${sameClose} · 등락률 일치(±0.01) ${samePct}${diffs.length ? ' · 불일치 예 ' + diffs.join(' · ') : ''}`)
  console.log('\n  판정 규칙:')
  console.log('  · 모의에서 ❌ → "모의 미지원 · 실전 미측정"(⛔ "불가" 로 적지 마라).')
  console.log('  · 행 수 = 요청 수이고 응답에 없는 티커 0 이면 → 덮는 호출 수 = ⌈티커/30⌉.')
  console.log('  · 섹터 지도 asOf 이후 거래일이 있었다면 종가 불일치는 정상이다(지도가 옛 날짜) — asOf 와 덤프 시각을 함께 본다.')
  console.log('  · 장후 실측은 장중 실시간 여부를 답하지 못한다.\n')
}

function latestDump() {
  const files = readdirSync(OUT_DIR).filter((f) => f.endsWith('.json')).sort()
  if (!files.length) throw new Error(`${OUT_DIR} 에 덤프가 없다 — 먼저 --summary 없이 돌린다.`)
  return JSON.parse(readFileSync(join(OUT_DIR, files.at(-1)), 'utf8'))
}

async function probe() {
  const daemon = runningDaemonPid()
  if (daemon) {
    console.error(`❌ 데몬이 가동 중이다 (pid ${daemon}). limiter 가 프로세스 단위라 겹치면 손절 감시 시세가 EGW00201 로 밀린다.`)
    process.exit(1)
  }
  const sm = sectorMap()
  if (!sm || !sm.stocks.length) {
    console.error('❌ state/sector-map.json 이 없거나 비었다 — 장후 settle-day 뒤에 돌린다(KIS 호출 0건).')
    process.exit(1)
  }
  const { y, m, d, hh, mm } = kstParts(new Date())
  const kis = kisConfig()
  const token = await getToken(kis)
  const tickers = sm.stocks.map((s) => s.ticker)
  const calls = []
  for (let i = 0; i < tickers.length; i += CHUNK) calls.push(await call(kis, token, tickers.slice(i, i + CHUNK)))
  const dump = { stampKST: `${y}-${pad(m)}-${pad(d)} ${pad(hh)}:${pad(mm)}`, isVts: kis.isVts, asOf: sm.asOf, total: tickers.length, stocks: sm.stocks, calls }
  mkdirSync(OUT_DIR, { recursive: true })
  const file = join(OUT_DIR, `multprice-${y}${pad(m)}${pad(d)}-${pad(hh)}${pad(mm)}-${kis.isVts ? 'vts' : 'real'}.json`)
  writeFileSync(file, JSON.stringify(dump, null, 2))
  summarize(dump)
  console.log(`  원문: ${file}\n`)
}

if (process.argv.includes('--summary')) summarize(latestDump())
else await probe()
