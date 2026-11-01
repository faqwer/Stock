#!/usr/bin/env node
/**
 * 시가총액 순위 API 실측 — 후보 `DI` "하루 3장 지도" 의 장중 시세 원천 확인 (2026-11-01)
 *
 *     node --env-file=.env scripts/analysis/market-cap-probe.mjs
 *     node scripts/analysis/market-cap-probe.mjs --summary          # KIS 호출 0건 · 마지막 덤프 재출력
 *
 * 백로그 `DI` 절 ⏳ 실측 ⓐ~ⓔ 를 잰다.
 *  ⓐ 이 계좌(모의/실전)에서 **응답이 오는가** — 공식 예제에는 모의 TR 분기가 없다(정황일 뿐 증거가 아니다).
 *  ⓑ 1회 행 수 · 연속조회(응답 헤더 `tr_cont` = `M` → 다음 요청 `N`) 실제 동작.
 *  ⓒ 필드 실재·단위 — `mksc_shrn_iscd`·`stck_prpr`·`prdy_ctrt`·`stck_avls`·`lstn_stcn`·`data_rank`.
 *     `stck_avls` 단위는 `stck_prpr × lstn_stcn` 과 자릿수를 대조해 판독한다(추정하지 않는다).
 *  ⓓ KOSPI100 전부를 덮는 데 필요한 호출 수 — 최신 `state/sector-map.json` 의 종목과 대조한다.
 *  ⓔ 장중 값이 실시간인가 — **장후 실측은 이것을 답하지 못한다.** 덤프에 실행 시각을 남기므로
 *     장중(09:00~15:30)에 한 번 더 돌려 `stck_prpr` 가 움직이는지 본다(데몬 가동 중에는 거부된다 — 아래).
 *
 * 원천: KIS 공식 `open-trading-api/examples_llm/domestic_stock/market_cap/market_cap.py`
 *   API `/uapi/domestic-stock/v1/ranking/market-cap` · TR `FHPST01740000` · 조회 화면 키 `20174`
 *   `fid_input_iscd`: 0000 전체 · 0001 거래소 · 1001 코스닥 · 2001 코스피200
 *   `fid_div_cls_code`: 0 전체 · 1 보통주 · 2 우선주
 *
 * ── 이 파일의 계약 (sector-flow-probe.mjs 와 같다) ──────────────────────────
 *  1. **매매 경로가 아니다.** engine/·build-plan·daemon 어디서도 import 되지 않는다.
 *  2. **`test-gate` 에 등록하지 않는다** — 살아 있는 시장을 읽는 스크립트다.
 *  3. **`state/` 에 쓰지 않는다**(`sector-map.json` 은 읽기만). 산출물은 `cache/market-cap/` 뿐이다.
 *  4. **주문을 내지 않는다.** 조회(GET) 최대 `1 + 2×MAX_PAGES` = 11회 + 토큰(0.8건/초 → 약 14초).
 *  5. 데몬 가동 중에는 거부한다(limiter 가 프로세스 단위 — 손절 감시 시세가 EGW00201 로 밀린다).
 *     장중 재측정(ⓔ)은 데몬을 세우지 말고 **본 구현의 guest 임대 경로**로 미룬다 — 여기서는 잴 수 없으면 "미측정" 이다.
 *  6. 유지보수 의무 없음 — 실측이 끝나면 지워도 된다.
 * ──────────────────────────────────────────────────────────────────────────
 *
 * ⛔ **관측된 값만 스펙에 쓴다** (문서 추정 금지). ⛔ 모의에서 거부됐다고 "불가" 로 적지 마라 — "모의 미지원 · 실전 미측정".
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
const OUT_DIR = cachePath('market-cap')
const PATH = '/uapi/domestic-stock/v1/ranking/market-cap'
const TR_ID = 'FHPST01740000'
const MAX_PAGES = 5 // 연속조회가 끝나지 않아도 여기서 멈춘다 — 모르는 응답에 무한 루프 금지
const FIELDS = ['mksc_shrn_iscd', 'data_rank', 'hts_kor_isnm', 'stck_prpr', 'prdy_vrss_sign', 'prdy_ctrt', 'acml_vol', 'lstn_stcn', 'stck_avls', 'mrkt_whol_avls_rlim']

const pad = (v) => String(v).padStart(2, '0')

const params = (iscd, over = {}) => ({
  fid_input_price_2: '',
  fid_cond_mrkt_div_code: 'J',
  fid_cond_scr_div_code: '20174',
  fid_div_cls_code: '0',
  fid_input_iscd: iscd,
  fid_trgt_cls_code: '0',
  fid_trgt_exls_cls_code: '0',
  fid_input_price_1: '',
  fid_vol_cnt: '',
  ...over,
})

/**
 * 조회 목록. 첫 줄은 공식 예제 `chk_market_cap.py` 값 그대로(대조군 — "응답 없음" 이 파라미터 탓인지 가른다).
 * 나머지는 필터를 비워 덮는 범위를 잰다.
 */
const PROBES = [
  ['예제값 그대로 (0000 · 가격 5만~100만 · 거래량 1000~)', params('0000', { fid_input_price_1: '50000', fid_input_price_2: '1000000', fid_vol_cnt: '1000' }), 1],
  ['코스피200 (2001 · 필터 없음)', params('2001'), MAX_PAGES],
  ['거래소 (0001 · 필터 없음)', params('0001'), MAX_PAGES],
]

/** 한 페이지 GET — 원문과 응답 헤더 `tr_cont` 를 그대로 남긴다. */
async function page(kis, token, query, trCont) {
  await acquire()
  const url = new URL(`${kis.baseUrl}${PATH}`)
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v)
  const t0 = Date.now()
  let res
  try {
    res = await fetch(url, { headers: { ...commonHeaders(kis, token, TR_ID), tr_cont: trCont }, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e) {
    return { error: timeoutMessage(e, TIMEOUT_MS) }
  }
  const text = await res.text()
  const meta = { httpStatus: res.status, respTrCont: res.headers.get('tr_cont'), ms: Date.now() - t0 }
  try {
    const body = text ? JSON.parse(text) : null
    return { ...meta, rt_cd: body?.rt_cd ?? null, msg_cd: body?.msg_cd ?? null, msg1: body?.msg1 ?? null, body }
  } catch {
    return { ...meta, nonJson: text.slice(0, 300) }
  }
}

const okPage = (p) => p.httpStatus === 200 && p.rt_cd === '0'
const rowsOf = (p) => (Array.isArray(p.body?.output) ? p.body.output : p.body?.output ? [p.body.output] : [])

/** 최신 섹터 지도의 KOSPI100 티커 — 없으면 null(ⓓ 미판정). */
function kospi100Tickers() {
  const f = statePath('sector-map.json')
  if (!existsSync(f)) return null
  try {
    const j = JSON.parse(readFileSync(f, 'utf8'))
    return { asOf: j.asOfDate ?? j.generatedAt ?? '?', tickers: (j.stocks ?? []).map((s) => s.ticker) }
  } catch {
    return null
  }
}

function summarize(dump) {
  console.log(`\n📋 ${dump.stampKST} · ${dump.isVts ? '모의(VTS)' : '실전'} 계좌 · TR ${TR_ID}\n`)
  const k100 = dump.kospi100
  for (const r of dump.results) {
    const pages = r.pages
    const okAll = pages.length > 0 && pages.every(okPage)
    console.log(`${okAll ? '✅' : '❌'} ${r.label}`)
    pages.forEach((p, i) => {
      const why = p.error ?? p.nonJson ?? `HTTP ${p.httpStatus} · rt_cd ${p.rt_cd} · ${p.msg_cd ?? ''} ${p.msg1 ?? ''}`.trim()
      console.log(`     p${i + 1}: ${why} · 행 ${okPage(p) ? rowsOf(p).length : '-'} · 응답 tr_cont=${JSON.stringify(p.respTrCont)} · ${p.ms ?? '-'}ms`)
    })
    const rows = pages.filter(okPage).flatMap(rowsOf)
    if (!rows.length) continue
    const first = rows[0]
    console.log(`     키 ${Object.keys(first).length}개: ${Object.keys(first).join(',')}`)
    console.log(`     빠진 예제 필드: ${FIELDS.filter((f) => !(f in first)).join(',') || '없음'}`)
    console.log(`     1위: ${first.mksc_shrn_iscd} ${first.hts_kor_isnm} · 현재가 ${first.stck_prpr} · 등락 ${first.prdy_ctrt}% · 시총 ${first.stck_avls} · 상장주수 ${first.lstn_stcn}`)
    const px = Number(first.stck_prpr)
    const sh = Number(first.lstn_stcn)
    const cap = Number(first.stck_avls)
    if ([px, sh, cap].every((x) => Number.isFinite(x) && x > 0)) {
      console.log(`     단위 대조: 현재가×상장주수 / stck_avls = ${(px * sh / cap).toExponential(3)}  (1e8 이면 억원 · 1e0 이면 원)`)
    }
    const ranks = rows.map((x) => Number(x.data_rank))
    const dup = rows.length - new Set(rows.map((x) => x.mksc_shrn_iscd)).size
    console.log(`     누적 ${rows.length}행 · 순위 ${Math.min(...ranks)}~${Math.max(...ranks)} · 중복 티커 ${dup}`)
    if (k100) {
      const got = new Set(rows.map((x) => x.mksc_shrn_iscd))
      const miss = k100.tickers.filter((t) => !got.has(t))
      // 몇 행(=몇 페이지)째에 KOSPI100 마지막 종목이 나오는가
      const lastIdx = Math.max(-1, ...k100.tickers.map((t) => rows.findIndex((x) => x.mksc_shrn_iscd === t)))
      console.log(`     KOSPI100(섹터 지도 ${k100.asOf} · ${k100.tickers.length}종) 덮음 ${k100.tickers.length - miss.length} · 누락 ${miss.length}${miss.length ? ' — ' + miss.slice(0, 15).join(' ') + (miss.length > 15 ? ' …' : '') : ''}`)
      if (lastIdx >= 0) console.log(`     덮은 것 중 가장 깊은 순위 행 = ${lastIdx + 1}번째`)
    }
  }
  if (!k100) console.log('\n  ⚠️ state/sector-map.json 이 없다 — ⓓ(KOSPI100 덮는 호출 수) 미판정. 장후 settle-day 뒤에 다시 돌린다.')
  console.log('\n  판정 규칙:')
  console.log('  · 모의에서 ❌ → "모의 미지원 · 실전 미측정"(⛔ "불가" 로 적지 마라).')
  console.log('  · 응답 tr_cont 가 M 인데 다음 페이지가 같은 행이면 → 연속조회 미지원(1회 상한 = 그 행 수).')
  console.log('  · KOSPI100 누락이 남으면 → 그 수만큼 종목별 현재가 보충이 필요하다(장중 KIS 증가분을 다시 묻는다 · 제0원칙).')
  console.log('  · 장후 실측은 ⓔ(장중 실시간 여부)를 답하지 못한다 — 덤프 시각을 보고 판단한다.\n')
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
    console.error('   데몬 종료 뒤(15:40 이후) 다시 돌린다.')
    process.exit(1)
  }
  const { y, m, d, hh, mm } = kstParts(new Date())
  const kis = kisConfig()
  const token = await getToken(kis)
  const results = []
  for (const [label, query, maxPages] of PROBES) {
    const pages = []
    let trCont = ''
    for (let i = 0; i < maxPages; i++) {
      const p = await page(kis, token, query, trCont)
      pages.push(p)
      if (!okPage(p) || String(p.respTrCont ?? '').trim().toUpperCase() !== 'M') break
      trCont = 'N'
    }
    results.push({ label, query, pages })
  }
  const dump = { stampKST: `${y}-${pad(m)}-${pad(d)} ${pad(hh)}:${pad(mm)}`, isVts: kis.isVts, kospi100: kospi100Tickers(), results }
  mkdirSync(OUT_DIR, { recursive: true })
  const file = join(OUT_DIR, `market-cap-${y}${pad(m)}${pad(d)}-${pad(hh)}${pad(mm)}-${kis.isVts ? 'vts' : 'real'}.json`)
  writeFileSync(file, JSON.stringify(dump, null, 2))
  summarize(dump)
  console.log(`  원문: ${file}\n`)
}

if (process.argv.includes('--summary')) summarize(latestDump())
else await probe()
