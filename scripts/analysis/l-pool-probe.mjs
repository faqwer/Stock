#!/usr/bin/env node
/**
 * 후보 `L`(선발 규칙 백테스트) 선행 실측 — KRX 일별매매정보로 과거 거래량 풀을 복원할 수 있는가 (2026-11-03)
 *
 *     node --env-file=.env scripts/analysis/l-pool-probe.mjs              # 실측 전체(KRX 조회 ≈ 150회 · 약 3~5분)
 *     node --env-file=.env scripts/analysis/l-pool-probe.mjs --days 120   # ③ 수정주가 대조 창(거래일 · 기본 60)
 *     node scripts/analysis/l-pool-probe.mjs --summary                    # 호출 0건 · 마지막 결과 재출력
 *
 * 무엇을 재나(백로그 후보 L "착수 전 실측 4건" + 백테스트 성립 조건):
 *  ① 이력 깊이 — 1·2·3·5·7·10년 전 날짜에 KOSPI(`sto/stk_bydd_trd`)·KOSDAQ(`sto/ksq_bydd_trd`) 행이 오는가.
 *     ⚠️ 달력 `HOLIDAYS` 는 2026 만 있다 — 옛 날짜가 공휴일이면 0행이라 하루씩 앞으로 최대 7번 물러난다.
 *  ② 생존 편향 — 3년·5년 전 종목 코드 중 최근 거래일(두 시장 합집합)에 없는 코드 수. **> 0 이면 상장폐지 종목이
 *     그날 기준으로 들어 있다**(= 생존 편향 없이 복원 가능). 시장 이전(KOSDAQ→KOSPI)은 합집합이라 빠진다.
 *  ③ 수정주가 — 캔들 캐시(`state/candles/<티커>.json` D봉 · **KIS 수정주가**)와 최근 N거래일 종가·거래량 비율.
 *     비율이 전 구간 1 = 일치 · 날짜 경계에서 비율이 바뀜 = 그 날짜 전후로 분할·증자 등 권리 이벤트(KRX 가 비수정주가라는 신호)
 *     · 판정은 사람이 한다(티커·날짜·비율을 그대로 남긴다).
 *  ④ 풀 재현 — 실제로 돈 1단계 파일(`state/premarket-stage1-<날짜>.json`)의 후보 중 **KOSPI100 밖 종목**(= 거래량 순위에서만 올 수 있다)이,
 *     직전 거래일 KRX 데이터를 현행 풀 규칙(시장별 · 보통주 6자리 · 상품명 제외 · 가격 3,000~1,000,000 · 거래량 내림차순)으로
 *     정렬했을 때 몇 위인가. 상위 30 포함률이 높으면 KRX 로 과거 풀을 복원할 수 있다는 뜻이다.
 *     ⚠️ 1단계 파일에는 원시 풀이 아니라 최종 후보만 남는다 — 포함률(재현율의 하한 관측)만 잰다 · KOSPI100 안 종목은 출처가 갈려 제외.
 *  ④-b 원인 가르기 — 같은 후보 행에 남은 KIS 순위 응답 값(`volumeShares`=acml_vol · `price`=stck_prpr)을 KRX 전일·전전일 거래량,
 *     전일 종가와 비교한다. 전일과 같으면 KIS 가 전일 값을 **다른 기준**으로 정렬한 것 · 0·아주 작으면 **장 전 거래량**으로 정렬한 것(2026-11-03 ④ 28% 후속).
 *  ⑤ 약관 — 코드로 못 잰다. 끝에 확인 목록만 출력한다.
 *  + 거래대금 단위는 `DK` 실측에서 이미 **원**으로 확정됐다(DK 스펙 §1.1) — 다시 재지 않는다.
 *
 * ── 이 파일의 계약 (krx-probe.mjs 와 같은 결) ───────────────────────────────
 *  1. **매매 경로가 아니다.** engine/·build-plan·daemon 어디서도 import 되지 않는다.
 *  2. **`test-gate` 에 등록하지 않는다** — 살아 있는 외부 API 와 환경 데이터(`state/`)를 읽는다.
 *  3. **`state/` 에 쓰지 않는다**(읽기만). 산출물은 `cache/l-pool-probe/` 뿐이다(KRX 응답 캐시 포함 — 재실행 시 호출 절약).
 *  4. **KIS 를 부르지 않는다** — 데몬 가동 중에도 돌려도 된다(KRX 는 KIS limiter 와 별개 · 한도 10,000회/일).
 *  5. **인증키를 어디에도 싣지 않는다** — 헤더 `AUTH_KEY` 로만 보내고(DK 확정 · ⛔ 쿼리 폴백 금지) 예외는 `e.name` 만 본다.
 *  6. **원천 데이터 재배포 금지(약관)** — 응답 캐시·결과는 로컬 `cache/` 에만 둔다. ⛔ 커밋·업로드 금지.
 *  7. 유지보수 의무 없음 — 실측이 끝나면 지워도 된다.
 * ──────────────────────────────────────────────────────────────────────────
 *
 * ⛔ **관측된 값만 백로그·스펙에 쓴다.** 면책: 분석 도구이며 투자 자문이 아니다.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { kstParts, previousTradingDay } from '../../engine/calendar.mjs'
import { httpTimeoutMs } from '../../engine/httpTimeout.mjs'
import { cachePath } from '../../engine/paths.mjs'
import { statePath } from '../../engine/state.mjs'

const BASE = 'https://data-dbg.krx.co.kr/svc/apis'
const KEY_ENV = 'KRX_API_KEY'
const TIMEOUT_MS = httpTimeoutMs('KRX_TIMEOUT_MS', 15_000)
const OUT_DIR = cachePath('l-pool-probe')
const RAW_DIR = join(OUT_DIR, 'raw')
const SERVICES = { KOSPI: 'sto/stk_bydd_trd', KOSDAQ: 'sto/ksq_bydd_trd' }

// 현행 풀 규칙 — scripts/screen-candidates.mjs 와 같은 값(⚠️ 사본이다 · 바뀌면 이 실측 결과는 옛 규칙 기준이다)
const PER_MARKET_POOL = 30
const MIN_PRICE = 3000
const MAX_PRICE = 1_000_000
const EXCLUDE_NAME_PATTERNS = [
  /KODEX/i, /TIGER/i, /ARIRANG/i, /KINDEX/i, /SOL /i, /HANARO/i, /KOSEF/i, /KBSTAR/i,
  /인버스/, /레버리지/, /선물/, /채권/, /스팩/, /우$/, /2우B$/, /3우B$/,
]
const isProductLike = (name) => EXCLUDE_NAME_PATTERNS.some((r) => r.test(name ?? ''))

const ymdOf = (d) => kstParts(d).isoDate.replaceAll('-', '')
const iso = (s) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`
const dateOf = (s) => new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), 3))
const log = (s) => process.stdout.write(`${s}\n`)

// ── 호출(헤더 인증 · 응답 캐시) ─────────────────────────────────────────
let calls = 0
const mem = new Map()

/** @returns {{ status: number|null, rows: object[]|null, error?: string }} — rows null = 실패 · [] = 0행(휴장·미게시) */
async function fetchDay(market, basDd, key) {
  const id = `${market}-${basDd}`
  if (mem.has(id)) return mem.get(id)
  const file = join(RAW_DIR, `${id}.json`)
  if (existsSync(file)) {
    try {
      const rows = JSON.parse(readFileSync(file, 'utf8'))
      if (Array.isArray(rows) && rows.length > 0) {
        const r = { status: 200, rows, cached: true }
        mem.set(id, r)
        return r
      }
    } catch {
      /* 손상 캐시는 다시 받는다 */
    }
  }
  const url = new URL(`${BASE}/${SERVICES[market]}`)
  url.searchParams.set('basDd', basDd)
  calls++
  let res
  try {
    res = await fetch(url, { headers: { Accept: 'application/json', AUTH_KEY: key }, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e) {
    return { status: null, rows: null, error: e?.name ?? 'Error' } // ⛔ e.message 금지
  }
  let body = null
  try {
    body = JSON.parse(await res.text())
  } catch {
    body = null
  }
  const rows = res.ok && Array.isArray(body?.OutBlock_1) ? body.OutBlock_1 : null
  const r = { status: res.status, rows }
  // 0행(휴장·미게시)은 캐시하지 않는다 — 나중에 게시될 수 있다
  if (rows && rows.length > 0) {
    mkdirSync(RAW_DIR, { recursive: true })
    writeFileSync(file, JSON.stringify(rows))
  }
  mem.set(id, r)
  return r
}

// ── 필드(DK-0 확정: ISU_CD 6자리 · 쉼표 없음) ───────────────────────────
const num = (v) => {
  if (v === undefined || v === null || v === '' || v === '-') return null
  const n = Number(String(v).replaceAll(',', ''))
  return Number.isFinite(n) ? n : null
}
const codeOf = (r) => {
  const c = String(r?.ISU_CD ?? r?.ISU_SRT_CD ?? '')
  return c.length === 12 ? c.slice(3, 9) : c
}

/** 현행 풀 규칙으로 정렬한 순위표 Map<티커, 순위(1부터)> */
function rankPool(rows) {
  const ok = rows
    .map((r) => ({ t: codeOf(r), name: String(r.ISU_NM ?? ''), close: num(r.TDD_CLSPRC), vol: num(r.ACC_TRDVOL) }))
    .filter((x) => /^\d{6}$/.test(x.t) && !isProductLike(x.name) && x.close !== null && x.close >= MIN_PRICE && x.close <= MAX_PRICE && x.vol !== null)
    .sort((a, b) => b.vol - a.vol)
  return new Map(ok.map((x, i) => [x.t, i + 1]))
}

/** 해당 달력일 또는 그 전 평일 중 행이 있는 첫 날(최대 7번 물러남). */
async function firstDayWithRows(market, d, key) {
  let cur = new Date(d)
  for (let i = 0; i < 7; i++) {
    const p = kstParts(cur)
    if (p.wday !== 0 && p.wday !== 6) {
      const r = await fetchDay(market, ymdOf(cur), key)
      if (r.rows === null) return { date: ymdOf(cur), status: r.status, error: r.error, rows: null }
      if (r.rows.length > 0) return { date: ymdOf(cur), status: r.status, rows: r.rows }
    }
    cur = new Date(cur.getTime() - 86_400_000)
  }
  return { date: ymdOf(cur), status: 200, rows: [] }
}

function readJSONSafe(f) {
  try {
    return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null
  } catch {
    return null
  }
}

function kospi100Set() {
  const parsed = readJSONSafe(cachePath('master', 'kospi_code.parsed.json'))
  return new Set((parsed?.tickers ?? []).filter((t) => t?.kospi100).map((t) => String(t.ticker)))
}

// ── 실측 ────────────────────────────────────────────────────────────────
async function runAll(key, days) {
  const R = { at: new Date().toISOString(), calls: 0 }
  const latest = previousTradingDay(new Date())

  // ⓪ 접근 — 두 서비스 이용 승인 여부
  const access = {}
  for (const m of Object.keys(SERVICES)) {
    const r = await firstDayWithRows(m, latest, key)
    access[m] = { date: r.date, status: r.status, rows: r.rows?.length ?? null, error: r.error ?? null }
    log(`⓪ ${m} 접근 ${iso(r.date)} → status ${r.status ?? r.error} · ${r.rows ? `${r.rows.length}행` : '조회 실패'}${r.status === 401 || r.status === 403 ? ' (서비스 이용 신청·승인 필요?)' : ''}`)
  }
  R.access = access
  const live = Object.keys(SERVICES).filter((m) => access[m].rows > 0)
  if (live.length === 0) {
    log('두 서비스 모두 행이 없다 — 키·이용 승인을 확인하라. 중단.')
    return R
  }

  // ① 이력 깊이
  R.history = []
  for (const y of [1, 2, 3, 5, 7, 10]) {
    const p = kstParts(latest)
    const d = new Date(Date.UTC(p.y - y, p.m - 1, p.d, 3))
    const row = { yearsAgo: y }
    for (const m of live) {
      const r = await firstDayWithRows(m, d, key)
      row[m] = { date: iso(r.date), rows: r.rows?.length ?? null, status: r.status, error: r.error ?? null }
    }
    R.history.push(row)
    log(`① ${y}년 전 — ${live.map((m) => `${m} ${row[m].date} ${row[m].rows ?? `실패(${row[m].status ?? row[m].error})`}행`).join(' · ')}`)
  }

  // ② 생존 편향(합집합 기준)
  const latestSet = new Set()
  for (const m of live) for (const r of (await firstDayWithRows(m, latest, key)).rows ?? []) latestSet.add(codeOf(r))
  R.survivorship = []
  for (const y of [3, 5]) {
    const p = kstParts(latest)
    const d = new Date(Date.UTC(p.y - y, p.m - 1, p.d, 3))
    const oldRows = []
    let date = null
    for (const m of live) {
      const r = await firstDayWithRows(m, d, key)
      date = r.date
      for (const x of r.rows ?? []) oldRows.push(x)
    }
    if (oldRows.length === 0) {
      R.survivorship.push({ yearsAgo: y, date: date && iso(date), oldCount: 0 })
      log(`② ${y}년 전 — 행 없음(이력 밖)`)
      continue
    }
    const gone = oldRows.filter((x) => !latestSet.has(codeOf(x)))
    R.survivorship.push({ yearsAgo: y, date: iso(date), oldCount: oldRows.length, latestCount: latestSet.size, goneCount: gone.length, goneSample: gone.slice(0, 15).map((x) => `${codeOf(x)} ${x.ISU_NM ?? ''}`) })
    log(`② ${y}년 전(${iso(date)}) ${oldRows.length}종목 중 최근(${iso(ymdOf(latest))}) 에 없는 코드 ${gone.length}개 ${gone.length > 0 ? '→ 상장폐지 종목이 그날 기준으로 들어 있다' : '→ ⚠️ 생존 종목만 온다(생존 편향)'}`)
  }

  // 최근 N거래일 목록(달력 기준 · 0행 날은 뒤에서 건너뜀)
  const recent = []
  let cur = latest
  while (recent.length < days) {
    recent.push(ymdOf(cur))
    cur = previousTradingDay(cur)
  }

  // ③ 수정주가 — 캔들 캐시 대조
  const candleDir = statePath('candles')
  const tickers = existsSync(candleDir) ? readdirSync(candleDir).filter((f) => /^\d{6}\.json$/.test(f)).map((f) => f.slice(0, 6)) : []
  const byDate = new Map() // ymd → Map<ticker,row>
  for (const d of recent) {
    const m = new Map()
    for (const mk of live) for (const r of (await fetchDay(mk, d, key)).rows ?? []) m.set(codeOf(r), r)
    if (m.size > 0) byDate.set(d, m)
  }
  const adj = { tickers: 0, compared: 0, allMatch: 0, steps: [], constantOff: [], volumeOff: 0 }
  for (const t of tickers) {
    const c = readJSONSafe(join(candleDir, `${t}.json`))
    const D = Array.isArray(c?.periods?.D) ? c.periods.D : []
    if (!D.length) continue
    const byD = new Map(D.map((x) => [x?.date, x]))
    const pts = []
    for (const [d, m] of [...byDate].sort((a, b) => a[0].localeCompare(b[0]))) {
      const k = byD.get(d)
      const r = m.get(t)
      const kc = k?.close
      const rc = num(r?.TDD_CLSPRC)
      if (!(kc > 0) || !(rc > 0)) continue
      pts.push({ d, ratio: Math.round((kc / rc) * 10_000) / 10_000, volOk: num(r.ACC_TRDVOL) === k.volume })
    }
    if (pts.length === 0) continue
    adj.tickers++
    adj.compared += pts.length
    adj.volumeOff += pts.filter((p) => !p.volOk).length
    const off = pts.filter((p) => p.ratio !== 1)
    if (off.length === 0) {
      adj.allMatch++
      continue
    }
    // 비율이 바뀌는 경계 = 권리 이벤트 후보
    const change = pts.findIndex((p, i) => i > 0 && p.ratio !== pts[i - 1].ratio)
    if (change > 0) adj.steps.push({ ticker: t, name: c?.name ?? null, before: pts[change - 1].ratio, after: pts[change].ratio, boundary: `${iso(pts[change - 1].d)}→${iso(pts[change].d)}` })
    else adj.constantOff.push({ ticker: t, name: c?.name ?? null, ratio: off[0].ratio })
  }
  R.adjustment = { ...adj, krxDays: byDate.size, steps: adj.steps.slice(0, 40), constantOff: adj.constantOff.slice(0, 40) }
  log(`③ 수정주가 — 캔들 ${adj.tickers}종목 × 최근 ${byDate.size}거래일 = ${adj.compared}점 · 종가 전 구간 일치 ${adj.allMatch}종목 · 비율 경계(권리 이벤트 후보) ${adj.steps.length} · 상수 어긋남 ${adj.constantOff.length} · 거래량 불일치 ${adj.volumeOff}점`)
  for (const s of adj.steps.slice(0, 10)) log(`   경계 ${s.ticker} ${s.name ?? ''} ${s.boundary} 비율 ${s.before} → ${s.after}`)

  // ④ 풀 재현 — 1단계 후보(KOSPI100 밖)의 KRX 순위
  const k100 = kospi100Set()
  const stage1 = existsSync(statePath()) ? readdirSync(statePath()).filter((f) => /^premarket-stage1-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().slice(-40) : []
  const pool = { files: stage1.length, kospi100Known: k100.size > 0, checked: 0, within30: 0, ranks: [], misses: [], noData: 0 }
  if (k100.size === 0) log('④ ⚠️ KOSPI100 마스터 캐시가 없다 — 출처 구분이 불가해 전 후보를 잰다(포함률이 낮게 나올 수 있다)')
  for (const f of stage1) {
    const doc = readJSONSafe(statePath(f))
    const asOf = String(doc?.asOfDate ?? f.match(/\d{4}-\d{2}-\d{2}/)[0])
    const krxDay = ymdOf(previousTradingDay(dateOf(asOf.replaceAll('-', ''))))
    const ranks = {}
    for (const mk of live) {
      const r = await fetchDay(mk, krxDay, key)
      ranks[mk] = r.rows && r.rows.length > 0 ? rankPool(r.rows) : null
    }
    for (const c of Array.isArray(doc?.candidates) ? doc.candidates : []) {
      const t = String(c?.ticker ?? '')
      if (!/^\d{6}$/.test(t) || k100.has(t)) continue
      const mk = c?.market === 'KOSDAQ' ? 'KOSDAQ' : 'KOSPI'
      const table = ranks[mk]
      if (!table) {
        pool.noData++
        continue
      }
      pool.checked++
      const rank = table.get(t) ?? null
      pool.ranks.push(rank)
      if (rank !== null && rank <= PER_MARKET_POOL) pool.within30++
      else if (pool.misses.length < 30) pool.misses.push({ stage1: asOf, krxDay: iso(krxDay), ticker: t, name: c?.name ?? null, market: mk, rank })
    }
  }
  // ④-b 원인 가르기 — 1단계 후보 행에 남은 KIS 순위 응답 값(volumeShares = acml_vol · price = stck_prpr)을
  //   KRX 전일·전전일 거래량, 전일 종가와 비교한다. 같으면 "전일 값으로 다른 기준 정렬" · 0·아주 작으면 "장 전 거래량 정렬".
  const vb = { withField: 0, zero: 0, eqPrev: 0, eqPrev2: 0, small: 0, other: 0, priceEqPrevClose: 0, priceSeen: 0, ratios: [], samples: [] }
  for (const f of stage1) {
    const doc = readJSONSafe(statePath(f))
    const asOf = String(doc?.asOfDate ?? f.match(/\d{4}-\d{2}-\d{2}/)[0])
    const prevDay = previousTradingDay(dateOf(asOf.replaceAll('-', '')))
    const d1 = ymdOf(prevDay)
    const d2 = ymdOf(previousTradingDay(prevDay))
    for (const c of Array.isArray(doc?.candidates) ? doc.candidates : []) {
      const t = String(c?.ticker ?? '')
      if (!/^\d{6}$/.test(t) || k100.has(t)) continue
      const mk = c?.market === 'KOSDAQ' ? 'KOSDAQ' : 'KOSPI'
      if (!live.includes(mk)) continue
      const row1 = ((await fetchDay(mk, d1, key)).rows ?? []).find((r) => codeOf(r) === t)
      const row2 = ((await fetchDay(mk, d2, key)).rows ?? []).find((r) => codeOf(r) === t)
      const kv = typeof c?.volumeShares === 'number' ? c.volumeShares : null
      const v1 = num(row1?.ACC_TRDVOL)
      const v2 = num(row2?.ACC_TRDVOL)
      if (typeof c?.price === 'number' && num(row1?.TDD_CLSPRC) !== null) {
        vb.priceSeen++
        if (c.price === num(row1.TDD_CLSPRC)) vb.priceEqPrevClose++
      }
      if (kv === null) continue
      vb.withField++
      const near = (a, b) => b > 0 && Math.abs(a / b - 1) <= 0.02
      if (kv === 0) vb.zero++
      else if (v1 !== null && near(kv, v1)) vb.eqPrev++
      else if (v2 !== null && near(kv, v2)) vb.eqPrev2++
      else if (v1 !== null && v1 > 0 && kv / v1 < 0.1) vb.small++
      else vb.other++
      if (v1 > 0) vb.ratios.push(kv / v1)
      if (vb.samples.length < 12) vb.samples.push({ stage1: asOf, ticker: t, name: c?.name ?? null, kisVol: kv, krxPrevVol: v1, krxPrev2Vol: v2, kisPrice: c?.price ?? null, krxPrevClose: num(row1?.TDD_CLSPRC) })
    }
  }
  const rs = vb.ratios.sort((a, b) => a - b)
  const rq = (p) => (rs.length ? Math.round(rs[Math.min(rs.length - 1, Math.floor(p * rs.length))] * 1000) / 1000 : null)
  R.volumeBasis = { ...vb, ratios: undefined, ratioP10: rq(0.1), ratioP50: rq(0.5), ratioP90: rq(0.9) }
  log(`④-b 원인 — 후보 행 volumeShares 있음 ${vb.withField}건: 0 ${vb.zero} · 전일 KRX 거래량과 같음(±2%) ${vb.eqPrev} · 전전일과 같음 ${vb.eqPrev2} · 전일의 10% 미만 ${vb.small} · 그 밖 ${vb.other} · KIS÷KRX전일 비율 10%/50%/90% = ${R.volumeBasis.ratioP10}/${R.volumeBasis.ratioP50}/${R.volumeBasis.ratioP90} · 후보 price = KRX 전일 종가 ${vb.priceEqPrevClose}/${vb.priceSeen}`)
  for (const s of vb.samples.slice(0, 8)) log(`   표본 ${s.stage1} ${s.ticker} ${s.name ?? ''} KIS거래량 ${s.kisVol} · KRX 전일 ${s.krxPrevVol} · 전전일 ${s.krxPrev2Vol} · KIS가격 ${s.kisPrice} · KRX 전일종가 ${s.krxPrevClose}`)
  if (vb.withField === 0) log('   ⚠️ 1단계 후보 행에 volumeShares 가 없다 — 원인 판정 불가(후보 행 필드가 정리되는 경로일 수 있다)')

  const sorted = pool.ranks.filter((x) => x !== null).sort((a, b) => a - b)
  const q = (p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : null)
  R.poolReplay = { ...pool, ranks: undefined, notRanked: pool.ranks.filter((x) => x === null).length, rankP50: q(0.5), rankP90: q(0.9), rankMax: sorted.at(-1) ?? null }
  log(`④ 풀 재현 — 1단계 파일 ${pool.files}개 · KOSPI100 밖 후보 ${pool.checked}건 · KRX 상위 ${PER_MARKET_POOL} 안 ${pool.within30}건(${pool.checked ? Math.round((pool.within30 / pool.checked) * 100) : 0}%) · 순위 중앙 ${R.poolReplay.rankP50} · 90% ${R.poolReplay.rankP90} · 최대 ${R.poolReplay.rankMax} · 순위표에 없음 ${R.poolReplay.notRanked} · KRX 데이터 없음 ${pool.noData}`)
  for (const m of pool.misses.slice(0, 10)) log(`   밖 ${m.stage1}(KRX ${m.krxDay}) ${m.ticker} ${m.name ?? ''} ${m.market} 순위 ${m.rank ?? '없음'}`)

  R.calls = calls
  return R
}

function printTerms() {
  log('\n⑤ 약관 — 사람이 openapi.krx.co.kr 이용약관에서 확인할 것:')
  log('   · 비상업적 이용 범위에 "개인 모의투자 규칙 검증(백테스트)" 이 드는가')
  log('   · 받은 데이터를 로컬에 저장·가공해 쓰는 것이 허용되는가(재배포는 금지 — 확인됨 · DK)')
  log('   · 이용계약 종료(1년 만료·12개월 미사용 삭제) 뒤 로컬 캐시 사용 중지 의무(약관 §11③ — 백로그 기록)')
}

function lastResult() {
  const f = join(OUT_DIR, 'result.json')
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null
}

// ── CLI ─────────────────────────────────────────────────────────────────
const args = process.argv.slice(2)
if (args.includes('--summary')) {
  const r = lastResult()
  if (!r) {
    log('결과 없음 — 먼저 실측을 돌려라.')
    process.exit(1)
  }
  log(JSON.stringify(r, null, 2))
  process.exit(0)
}
const key = process.env[KEY_ENV]
if (!key) {
  log(`${KEY_ENV} 가 비어 있다 — node --env-file=.env 로 실행하라.`)
  process.exit(1)
}
const di = args.indexOf('--days')
const days = di >= 0 ? Math.max(5, Math.min(250, Number(args[di + 1]) || 60)) : 60
log(`후보 L 선행 실측 — KRX 일별매매정보 · 수정주가 대조 창 ${days}거래일 · 응답 캐시 ${RAW_DIR}\n`)
const R = await runAll(key, days)
mkdirSync(OUT_DIR, { recursive: true })
writeFileSync(join(OUT_DIR, 'result.json'), JSON.stringify(R, null, 2))
printTerms()
log(`\nKRX 호출 ${calls}회(캐시 제외) · 결과 ${join(OUT_DIR, 'result.json')}`)
log('⚠️ 결과·응답 캐시는 로컬 전용이다(약관 — 재배포 금지 · 커밋 금지). 결과 줄만 복사해 알려 주면 된다.')
