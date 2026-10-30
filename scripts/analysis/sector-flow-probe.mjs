#!/usr/bin/env node
/**
 * 섹터 자금 흐름 실측 — 업종 시세·투자자(외국인·기관) 매매동향 API 가용성 확인
 * (2026-10-30 사용자 요청 · 섹터 유입/유출 신호 섀도 스펙의 착수 선행 조건)
 *
 *     node --env-file=.env scripts/analysis/sector-flow-probe.mjs
 *     node --env-file=.env scripts/analysis/sector-flow-probe.mjs --date 20261029
 *     node scripts/analysis/sector-flow-probe.mjs --summary       # KIS 호출 0건 · 마지막 덤프 재출력
 *
 * 묻는 것은 세 가지다.
 *  ① 이 계좌(모의/실전)에서 **응답이 오는가** — KIS 공식 예제(open-trading-api `examples_llm`)는
 *     `inquire-investor` 에만 `env_dv=demo` 분기가 있고, 업종 단위 수급 API 들에는 없다.
 *     **분기가 없다는 것은 "모의 미지원" 의 정황일 뿐 증거가 아니다** — 그래서 잰다.
 *  ② 응답에 **순매수 대금 필드**(`frgn_ntby_tr_pbmn`·`orgn_ntby_tr_pbmn`)가 실제로 있고 0 이 아닌가.
 *  ③ 업종 코드 체계 — `inquire-index-category-price` 가 돌려주는 `bstp_cls_code` 목록
 *     (우리 마스터의 KOSPI200 섹터 11종 `1`~`9`·`A`·`B` 와 **다른 체계**일 것으로 본다 · 확인 대상).
 *
 * ── 이 파일의 계약 (t0-premarket-probe.mjs 와 같다) ─────────────────────────
 *  1. **매매 경로가 아니다.** engine/·build-plan·daemon 어디서도 import 되지 않는다.
 *  2. **`test-gate` 에 등록하지 않는다** — 살아 있는 시장을 읽는 스크립트다.
 *  3. **`state/` 를 건드리지 않는다.** 산출물은 `cache/sector-flow/` 뿐이다(gitignore 대상).
 *  4. **주문을 내지 않는다.** 조회(GET) 8회 + 토큰뿐이다(0.8건/초 → 약 10초).
 *  5. 유지보수 의무 없음 — 실측이 끝나면 지워도 된다.
 * ──────────────────────────────────────────────────────────────────────────
 *
 * ⛔ **관측된 값만 스펙에 쓴다** (문서 추정 금지 — `iscd_stat_cls_code` 사건 재발 방지).
 * ⛔ 모의에서 거부됐다고 "불가" 로 적지 마라 — **"모의 미지원 · 실전 미측정"** 이다.
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { kstParts } from '../../engine/calendar.mjs'
import { runningDaemonPid } from '../../engine/daemonPid.mjs'
import { httpTimeoutMs, timeoutMessage } from '../../engine/httpTimeout.mjs'
import { commonHeaders, getToken, kisConfig } from '../../engine/kis/auth.mjs'
import { acquire } from '../../engine/kis/limiter.mjs'
import { cachePath } from '../../engine/paths.mjs'

const TIMEOUT_MS = httpTimeoutMs('KIS_QUOTE_TIMEOUT_MS', 5_000)
const OUT_DIR = cachePath('sector-flow')
const Q = '/uapi/domestic-stock/v1/quotations'

const arg = (name) => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : null
}
const pad = (v) => String(v).padStart(2, '0')

/** 공통 GET — 원문을 그대로 남긴다. 파싱·정규화를 하지 않는 것이 이 스크립트의 목적이다. */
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

/**
 * 조회 목록. 파라미터는 KIS 공식 예제(chk_*.py)의 case1 값 그대로다 — 다른 값으로 재면
 * "응답 없음" 이 파라미터 탓인지 미지원 탓인지 가를 수 없다.
 */
const probes = (date) => [
  ['업종별 시세 (KOSPI 전업종)', 'inquire-index-category-price', 'FHPUP02140000',
    { FID_COND_MRKT_DIV_CODE: 'U', FID_INPUT_ISCD: '0001', FID_COND_SCR_DIV_CODE: '20214', FID_MRKT_CLS_CODE: 'K', FID_BLNG_CLS_CODE: '0' }],
  ['업종별 시세 (KOSDAQ 전업종)', 'inquire-index-category-price', 'FHPUP02140000',
    { FID_COND_MRKT_DIV_CODE: 'U', FID_INPUT_ISCD: '1001', FID_COND_SCR_DIV_CODE: '20214', FID_MRKT_CLS_CODE: 'Q', FID_BLNG_CLS_CODE: '0' }],
  ['시장별 투자자 일별 (KOSPI)', 'inquire-investor-daily-by-market', 'FHPTJ04040000',
    { FID_COND_MRKT_DIV_CODE: 'U', FID_INPUT_ISCD: '0001', FID_INPUT_DATE_1: date, FID_INPUT_ISCD_1: 'KSP', FID_INPUT_DATE_2: date, FID_INPUT_ISCD_2: '0001' }],
  ['시장별 투자자 일별 (KOSPI 전기전자 0013)', 'inquire-investor-daily-by-market', 'FHPTJ04040000',
    { FID_COND_MRKT_DIV_CODE: 'U', FID_INPUT_ISCD: '0013', FID_INPUT_DATE_1: date, FID_INPUT_ISCD_1: 'KSP', FID_INPUT_DATE_2: date, FID_INPUT_ISCD_2: '0013' }],
  ['시장별 투자자 시간대 (예제값 999/S001)', 'inquire-investor-time-by-market', 'FHPTJ04030000',
    { FID_INPUT_ISCD: '999', FID_INPUT_ISCD_2: 'S001' }],
  ['종목별 투자자 (005930)', 'inquire-investor', 'FHKST01010900',
    { FID_COND_MRKT_DIV_CODE: 'J', FID_INPUT_ISCD: '005930' }],
  ['종목별 투자자 일별 (005930)', 'investor-trade-by-stock-daily', 'FHPTJ04160001',
    { FID_COND_MRKT_DIV_CODE: 'J', FID_INPUT_ISCD: '005930', FID_INPUT_DATE_1: date, FID_ORG_ADJ_PRC: '', FID_ETC_CLS_CODE: '' }],
  ['외국인·기관 매매종목 집계 (KOSPI 금액 순매수상위)', 'foreign-institution-total', 'FHPTJ04400000',
    { FID_COND_MRKT_DIV_CODE: 'V', FID_COND_SCR_DIV_CODE: '16449', FID_INPUT_ISCD: '0001', FID_DIV_CLS_CODE: '1', FID_RANK_SORT_CLS_CODE: '0', FID_ETC_CLS_CODE: '0' }],
]

/** output·output1·output2 중 행이 있는 것을 배열로. 단건 객체도 1행으로 센다. */
function rowsOf(body) {
  const out = {}
  for (const k of ['output', 'output1', 'output2']) {
    const v = body?.[k]
    if (v == null) continue
    out[k] = Array.isArray(v) ? v : [v]
  }
  return out
}

const FLOW_KEYS = ['frgn_ntby_tr_pbmn', 'orgn_ntby_tr_pbmn', 'prsn_ntby_tr_pbmn', 'frgn_ntby_qty', 'orgn_ntby_qty']

function summarize(dump) {
  console.log(`\n📋 ${dump.stampKST} · ${dump.isVts ? '모의(VTS)' : '실전'} 계좌 · 기준일 ${dump.date}\n`)
  for (const r of dump.results) {
    const ok = r.httpStatus === 200 && r.rt_cd === '0'
    const head = ok ? '✅' : '❌'
    const why = r.error ?? r.nonJson ?? `HTTP ${r.httpStatus} · rt_cd ${r.rt_cd} · ${r.msg_cd} ${r.msg1 ?? ''}`.trim()
    console.log(`${head} ${r.label}  [${r.trId}]`)
    console.log(`     ${why}`)
    if (!ok) continue
    for (const [k, rows] of Object.entries(rowsOf(r.body))) {
      const first = rows[0] ?? {}
      const flow = FLOW_KEYS.filter((f) => f in first).map((f) => `${f}=${first[f]}`)
      console.log(`     ${k}: ${rows.length}행 · 키 ${Object.keys(first).length}개${flow.length ? ' · ' + flow.join(' ') : ''}`)
      const codes = rows.map((x) => x.bstp_cls_code).filter(Boolean)
      if (codes.length) {
        console.log(`     업종코드 ${codes.length}종: ${rows.filter((x) => x.bstp_cls_code).map((x) => `${x.bstp_cls_code}:${x.hts_kor_isnm ?? '?'}`).join(' · ')}`)
      }
    }
  }
  console.log('\n  판정 규칙:')
  console.log('  · 수급 API 가 모의에서 ❌ 이면 → "모의 미지원 · 실전 미측정". 실전 키가 있으면 KIS_BASE_URL 을 실전으로 바꿔 한 번 더 잰다(조회 전용).')
  console.log('  · ✅ 인데 순매수 대금이 0·빈 값이면 → 기준일이 휴장일이거나 장중이다. 장후(15:40 이후) 거래일 날짜로 다시 잰다.')
  console.log('  · 업종코드 목록은 섹터 정의(KOSPI200 11종 대 KIS 업종)를 맞출 때 그대로 쓴다.\n')
}

function latestDump() {
  const files = readdirSync(OUT_DIR).filter((f) => f.endsWith('.json')).sort()
  if (!files.length) throw new Error(`${OUT_DIR} 에 덤프가 없다 — 먼저 --summary 없이 돌린다.`)
  return JSON.parse(readFileSync(join(OUT_DIR, files.at(-1)), 'utf8'))
}

async function probe() {
  const dateArg = arg('--date')
  if (dateArg !== null && !/^\d{8}$/.test(dateArg)) {
    console.error(`❌ --date 는 YYYYMMDD 8자리다: "${dateArg}"`)
    process.exit(1)
  }
  const { y, m, d, hh, mm } = kstParts(new Date())
  const date = dateArg ?? `${y}${pad(m)}${pad(d)}`

  const daemon = runningDaemonPid()
  if (daemon) {
    console.error(`❌ 데몬이 가동 중이다 (pid ${daemon}). limiter 가 프로세스 단위라 겹치면 손절 감시 시세가 EGW00201 로 밀린다.`)
    console.error('   데몬 종료 뒤(15:40 이후) 다시 돌린다.')
    process.exit(1)
  }

  const kis = kisConfig()
  const token = await getToken(kis)
  const results = []
  for (const [label, path, trId, params] of probes(date)) {
    results.push({ label, trId, ...(await raw(`${Q}/${path}`, params, trId, kis, token)) })
  }
  const dump = { stampKST: `${y}-${pad(m)}-${pad(d)} ${pad(hh)}:${pad(mm)}`, date, isVts: kis.isVts, results }
  mkdirSync(OUT_DIR, { recursive: true })
  const file = join(OUT_DIR, `sector-flow-${y}${pad(m)}${pad(d)}-${pad(hh)}${pad(mm)}-${kis.isVts ? 'vts' : 'real'}.json`)
  writeFileSync(file, JSON.stringify(dump, null, 2))
  summarize(dump)
  console.log(`  원문: ${file}\n`)
}

if (process.argv.includes('--summary')) summarize(latestDump())
else await probe()
