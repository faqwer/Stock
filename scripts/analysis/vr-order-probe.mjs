#!/usr/bin/env node
/**
 * 후보 `DM` 선행 실측 — 장 전 KIS "거래량 순위"(FHPST01710000) 응답은 **무엇으로 줄을 세우나** (2026-11-03)
 *
 *     node --env-file=.env scripts/analysis/vr-order-probe.mjs            # KIS 2회(KOSPI·KOSDAQ) · 거래일 07:45~07:55 에 1회
 *     node --env-file=.env scripts/analysis/vr-order-probe.mjs --krx      # 마지막 덤프를 KRX 전일 거래량 순위와 대조(KIS 0 · KRX ≤ 2회)
 *     node scripts/analysis/vr-order-probe.mjs --summary                  # 호출 0 · 마지막 덤프 재분석
 *
 * 왜: 후보 `L` ④-b(2026-11-03 mini_pc)에서 1단계 후보 109건의 응답 `acml_vol` 이 65건 0 이었다 — 장 전에는 당일 거래량이 없다.
 *   그런데도 30행이 오고 그것이 1단계 풀이 된다. 이 스크립트는 **응답 30행 전체**를 받아 숫자 칸마다
 *   "응답 순서대로 내림차순인 인접 쌍의 비율" 을 잰다 — 100% 인 칸이 정렬 기준이다(이름을 가정하지 않는다).
 *   9월 T0 덤프는 앞 3행만 남겨 이 판정을 못 한다.
 *
 * 파라미터는 `scripts/screen-candidates.mjs::volumeRank` 와 **같은 값**이다(⚠️ 사본 · 다르면 이 실측은 무효).
 *
 * ── 이 파일의 계약 (t0-premarket-probe.mjs 와 같은 결) ─────────────────────
 *  1. **매매 경로가 아니다.** engine/·build-plan·daemon 어디서도 import 되지 않는다.
 *  2. **`test-gate` 에 등록하지 않는다** — 살아 있는 시장을 읽는다.
 *  3. **`state/` 를 건드리지 않는다.** 산출물은 `cache/vr-order/` 뿐이다(gitignore).
 *  4. **주문을 내지 않는다.** 조회 1종(volume-rank) 2회뿐이다.
 *  5. **데몬이 돌고 있으면 거부한다** — limiter 는 프로세스 단위라 겹치면 손절 감시 시세가 EGW00201 로 밀린다.
 *     08:00 1단계(장전 브리핑)와도 겹치지 않게 **07:45~07:55** 에 돌린다(그 시각엔 데몬·브리핑 모두 없다).
 *  6. KRX 대조의 인증키는 헤더로만 보낸다 · 응답은 저장하지 않는다(약관 — 재배포 금지).
 *  7. 유지보수 의무 없음 — 실측이 끝나면 지워도 된다.
 * ──────────────────────────────────────────────────────────────────────────
 *
 * ⛔ **관측된 값만 백로그·스펙에 쓴다.** 면책: 분석 도구이며 투자 자문이 아니다.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { kstParts, previousTradingDay } from '../../engine/calendar.mjs'
import { runningDaemonPid } from '../../engine/daemonPid.mjs'
import { httpTimeoutMs, timeoutMessage } from '../../engine/httpTimeout.mjs'
import { commonHeaders, getToken, kisConfig } from '../../engine/kis/auth.mjs'
import { acquire } from '../../engine/kis/limiter.mjs'
import { cachePath } from '../../engine/paths.mjs'

const OUT_DIR = cachePath('vr-order')
const TIMEOUT_MS = httpTimeoutMs('KIS_QUOTE_TIMEOUT_MS', 5_000)
const MARKET_ISCD = { KOSPI: '0001', KOSDAQ: '1001' }
const KRX_SVC = { KOSPI: 'sto/stk_bydd_trd', KOSDAQ: 'sto/ksq_bydd_trd' }
const pad = (v) => String(v).padStart(2, '0')
const log = (s) => process.stdout.write(`${s}\n`)
const num = (v) => {
  if (v === undefined || v === null || v === '') return null
  const n = Number(String(v).replaceAll(',', ''))
  return Number.isFinite(n) ? n : null
}

async function volumeRank(kis, token, iscd) {
  await acquire()
  const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/quotations/volume-rank`)
  const params = {
    FID_COND_MRKT_DIV_CODE: 'J',
    FID_COND_SCR_DIV_CODE: '20171',
    FID_INPUT_ISCD: iscd,
    FID_DIV_CLS_CODE: '1',
    FID_BLNG_CLS_CODE: '0',
    FID_TRGT_CLS_CODE: '111111111',
    FID_TRGT_EXLS_CLS_CODE: '0000000000',
    FID_INPUT_PRICE_1: '3000',
    FID_INPUT_PRICE_2: '1000000',
    FID_VOL_CNT: '',
    FID_INPUT_DATE_1: '',
  }
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  let res
  try {
    res = await fetch(url, { headers: commonHeaders(kis, token, 'FHPST01710000'), signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e) {
    return { error: timeoutMessage(e, TIMEOUT_MS) }
  }
  const text = await res.text()
  try {
    const body = JSON.parse(text)
    return { httpStatus: res.status, rt_cd: body?.rt_cd ?? null, msg1: body?.msg1 ?? null, output: Array.isArray(body?.output) ? body.output : [] }
  } catch {
    return { httpStatus: res.status, nonJson: text.slice(0, 300) }
  }
}

/** 숫자 칸마다 "응답 순서상 인접 쌍이 내림차순(≥)인 비율" · 오름차순 비율도 함께. */
function orderReport(rows) {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))]
  const out = []
  for (const k of keys) {
    const vals = rows.map((r) => num(r[k]))
    if (vals.some((v) => v === null)) continue
    const distinct = new Set(vals).size
    if (distinct <= 1) {
      out.push({ key: k, desc: null, asc: null, distinct, sample: vals.slice(0, 3) })
      continue
    }
    let desc = 0
    let asc = 0
    for (let i = 1; i < vals.length; i++) {
      if (vals[i - 1] >= vals[i]) desc++
      if (vals[i - 1] <= vals[i]) asc++
    }
    const n = vals.length - 1
    out.push({ key: k, desc: Math.round((desc / n) * 1000) / 10, asc: Math.round((asc / n) * 1000) / 10, distinct, sample: vals.slice(0, 3) })
  }
  return out.sort((a, b) => (b.desc ?? -1) - (a.desc ?? -1))
}

function analyze(dump) {
  log(`덤프 ${dump.stampKST} — 장 전 응답 정렬 기준 판정`)
  for (const m of Object.keys(MARKET_ISCD)) {
    const r = dump.volumeRank[m]
    const rows = r?.output ?? []
    log(`\n■ ${m}: ${rows.length}행 (rt_cd=${r?.rt_cd ?? r?.error ?? '-'} · ${r?.msg1 ?? ''})`)
    if (rows.length < 3) continue
    const zeroVol = rows.filter((x) => num(x.acml_vol) === 0).length
    log(`  acml_vol 0 인 행 ${zeroVol}/${rows.length}`)
    const rep = orderReport(rows)
    log('  칸별 내림차순 비율(100% = 그 칸 순서로 정렬) — 상위 12:')
    for (const x of rep.filter((y) => y.desc !== null).slice(0, 12)) {
      log(`   ${x.key.padEnd(24)} 내림 ${String(x.desc).padStart(5)}% · 오름 ${String(x.asc).padStart(5)}% · 고유값 ${x.distinct} · 앞 3 ${x.sample.join(' / ')}`)
    }
    const flat = rep.filter((y) => y.desc === null).map((y) => y.key)
    if (flat.length) log(`  전 행 같은 값(판정 불가): ${flat.join(', ')}`)
  }
}

async function krxCompare(dump) {
  const key = process.env.KRX_API_KEY
  if (!key) {
    log('KRX_API_KEY 없음 — KRX 대조 생략')
    return
  }
  const [y, m, d] = dump.stampKST.slice(0, 10).split('-').map(Number)
  const prev = kstParts(previousTradingDay(new Date(Date.UTC(y, m - 1, d, 3)))).isoDate.replaceAll('-', '')
  log(`\n■ KRX 대조 — 직전 거래일 ${prev} 거래량 순위(현행 풀 규칙: 보통주 6자리 · 가격 3,000~1,000,000) 와 응답 30행`)
  for (const mk of Object.keys(MARKET_ISCD)) {
    const url = new URL(`https://data-dbg.krx.co.kr/svc/apis/${KRX_SVC[mk]}`)
    url.searchParams.set('basDd', prev)
    let rows = null
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json', AUTH_KEY: key }, signal: AbortSignal.timeout(httpTimeoutMs('KRX_TIMEOUT_MS', 15_000)) })
      const body = res.ok ? await res.json() : null
      rows = Array.isArray(body?.OutBlock_1) ? body.OutBlock_1 : null
    } catch (e) {
      log(`  ${mk} KRX 조회 실패 (${e?.name ?? 'Error'})`) // ⛔ e.message 금지(URL)
      continue
    }
    if (!rows || rows.length === 0) {
      log(`  ${mk} KRX ${prev} 0행 — 아직 미게시(관측 08:21 경) · 나중에 --krx 로 다시`)
      continue
    }
    const ranked = rows
      .map((r) => ({ t: String(r.ISU_CD ?? ''), close: num(r.TDD_CLSPRC), vol: num(r.ACC_TRDVOL) }))
      .filter((x) => /^\d{6}$/.test(x.t) && x.close >= 3000 && x.close <= 1_000_000 && x.vol !== null)
      .sort((a, b) => b.vol - a.vol)
    const rank = new Map(ranked.map((x, i) => [x.t, i + 1]))
    const vr = (dump.volumeRank[mk]?.output ?? []).map((r) => r.mksc_shrn_iscd).filter((t) => /^\d{6}$/.test(t ?? ''))
    const rs = vr.map((t) => rank.get(t) ?? null)
    const in30 = rs.filter((r) => r !== null && r <= 30).length
    log(`  ${mk}: 응답 ${vr.length}종목 중 KRX 전일 거래량 상위 30 안 ${in30} · 순위(응답 순서대로) ${rs.map((r) => r ?? '-').join(' ')}`)
  }
}

function latestDump() {
  if (!existsSync(OUT_DIR)) return null
  const f = readdirSync(OUT_DIR).filter((x) => x.endsWith('.json')).sort().at(-1)
  return f ? JSON.parse(readFileSync(join(OUT_DIR, f), 'utf8')) : null
}

// ── CLI ─────────────────────────────────────────────────────────────────
const args = process.argv.slice(2)
if (args.includes('--summary') || args.includes('--krx')) {
  const dump = latestDump()
  if (!dump) {
    log('덤프 없음 — 먼저 인자 없이 실행하라.')
    process.exit(1)
  }
  analyze(dump)
  if (args.includes('--krx')) await krxCompare(dump)
  process.exit(0)
}

const daemon = runningDaemonPid()
if (daemon) {
  log(`⛔ 데몬이 가동 중이다 (pid ${daemon}) — limiter 가 갈라져 손절 감시 시세가 밀릴 수 있다. 데몬이 없을 때(07:45~07:55) 다시 돌려라.`)
  process.exit(1)
}
const p = kstParts(new Date())
const stampKST = `${p.isoDate} ${pad(p.hh)}:${pad(p.mm)}`
const kis = kisConfig()
const token = await getToken(kis)
const dump = { stampKST, volumeRank: {} }
for (const [m, iscd] of Object.entries(MARKET_ISCD)) dump.volumeRank[m] = await volumeRank(kis, token, iscd)
mkdirSync(OUT_DIR, { recursive: true })
const file = join(OUT_DIR, `vr-${p.isoDate.replaceAll('-', '')}-${pad(p.hh)}${pad(p.mm)}.json`)
writeFileSync(file, JSON.stringify(dump, null, 2))
analyze(dump)
await krxCompare(dump)
log(`\n덤프 ${file} · KIS 2회 · ⚠️ 로컬 전용(커밋 금지)`)
