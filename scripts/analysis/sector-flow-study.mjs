#!/usr/bin/env node
/**
 * 섹터 자금 흐름 과거 검증 — "가격 강도 + 외국인·기관 수급" 이 다음 N일 업종 초과수익을 가르는가
 * (2026-10-30 사용자 요청 · sector-flow-probe 2회차 실측으로 데이터 원천 확정 뒤)
 *
 *     node --env-file=.env scripts/analysis/sector-flow-study.mjs --date 20261030   # KIS 23건 1회
 *     node scripts/analysis/sector-flow-study.mjs --from-cache                     # KIS 0건 · 마지막 덤프 재분석
 *
 * 원천: FHPTJ04040000(시장별 투자자 일별) — 업종당 1회 호출에 **300거래일**이 온다(2회차 실측:
 * 2025-08-05~2026-10-29 · 빠진 평일 23일 = 휴장일). 한 행에 업종 지수 시가·종가와 투자자별
 * 순매수 대금(**백만원** — 2회차에서 업종 시세 거래대금과 자릿수 대조)이 함께 있다.
 *
 * ── 이 파일의 계약 (entry-fill-study.mjs 와 같다) ──────────────────────────
 *  1. **매매 경로가 아니다.** engine/·build-plan·daemon 어디서도 import 되지 않는다.
 *  2. **`test-gate` 에 등록하지 않는다** — 살아 있는 시장을 읽는다.
 *  3. **`state/` 를 건드리지 않는다.** 산출물은 `cache/sector-flow/study-*.json` 뿐이다.
 *  4. **주문을 내지 않는다.** 조회(GET) 23회 + 토큰(0.8건/초 → 약 30초) · 데몬 가동 중이면 거부.
 *  5. **출력 첫 줄에 한계를 찍는다** — 수치만 복사돼 성과로 인용되는 것을 막는다.
 *  6. 유지보수 의무 없음.
 * ──────────────────────────────────────────────────────────────────────────
 *
 * 미래 정보 차단: 신호는 **t일 종가까지**(장후 확정 수급)로 만들고, 수익은 **t+1 시가 → t+H 종가**
 * 로 잰다. 기준(KOSPI 0001)도 같은 구간이다.
 *
 * ⛔ 여기서 파라미터를 바꿔 가며 좋은 숫자를 고르지 마라 — 300일 표본 하나라 그 순간 과적합이다.
 *    아래 상수(L·H·삼분위·60일 표준편차)는 결과를 보기 **전에** 고정했다.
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
const BENCH = '0001'

/**
 * KOSPI 산업 업종 (2회차 실측 목록). 제외: 0001~0004 규모 지수 · 0021 금융(0024 증권·0025 보험을
 * 포함하는 상위 업종 — 넣으면 같은 돈을 두 번 센다) · 0027 제조(제조업 전체 집계) · 0163 이후 테마·전략 지수.
 */
const SECTORS = {
  '0005': '음식료·담배', '0006': '섬유·의류', '0007': '종이·목재', '0008': '화학', '0009': '제약',
  '0010': '비금속', '0011': '금속', '0012': '기계·장비', '0013': '전기·전자', '0014': '의료·정밀기기',
  '0015': '운송장비·부품', '0016': '유통', '0017': '전기·가스', '0018': '건설', '0019': '운송·창고',
  '0020': '통신', '0024': '증권', '0025': '보험', '0026': '일반서비스', '0028': '부동산',
  '0029': 'IT 서비스', '0030': '오락·문화',
}

const LOOKBACKS = [5, 20] // 신호 창 L (거래일)
const HORIZONS = [5, 20] // 보유 기간 H (거래일)
const STD_WINDOW = 60 // 수급 정규화용 표준편차 창 — 업종 규모 차이를 지운다
const TERTILE = 1 / 3
const GROUP_ORDER = [
  '전체(기준)', '가격 상위', '수급 상위', '가격+수급 상위 (유입 확인)', '가격 상위·수급 하위 (개인 주도)',
  '가격 하위', '수급 하위', '가격+수급 하위 (유출 확인)',
]

const LIMITS = [
  '⚠️ 한계 — 이 수치를 성과로 인용하지 마라:',
  '  ① 업종 **지수** 수익이다 — 우리가 사는 것은 개별 종목이고 거래비용·슬리피지가 없다.',
  '  ② 표본 300거래일 · 국면 하나(대체로 상승장)다. 다른 국면에서 같은 결과를 보장하지 않는다.',
  '  ③ 겹치는 표본(일별 신호 × H일 보유)은 독립이 아니다 — n 은 부풀려져 있다. "비중첩" 열을 함께 본다.',
  '  ④ KOSPI 22업종만이다 — KOSDAQ 은 업종 코드 원천이 미확정이라 빠졌다.',
].join('\n')

const arg = (name) => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : null
}
const pad = (v) => String(v).padStart(2, '0')

async function fetchInvestorDaily(kis, token, code, date) {
  await acquire()
  const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/quotations/inquire-investor-daily-by-market`)
  const params = { FID_COND_MRKT_DIV_CODE: 'U', FID_INPUT_ISCD: code, FID_INPUT_DATE_1: date, FID_INPUT_ISCD_1: 'KSP', FID_INPUT_DATE_2: date, FID_INPUT_ISCD_2: code }
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  try {
    const res = await fetch(url, { headers: commonHeaders(kis, token, 'FHPTJ04040000'), signal: AbortSignal.timeout(TIMEOUT_MS) })
    const body = await res.json().catch(() => null)
    return { httpStatus: res.status, rt_cd: body?.rt_cd ?? null, msg1: body?.msg1 ?? null, output: Array.isArray(body?.output) ? body.output : [] }
  } catch (e) {
    return { error: timeoutMessage(e, TIMEOUT_MS), output: [] }
  }
}

/** 원문 행 → 오름차순 {date, open, close, flow}. 숫자가 아니면 그 행을 버린다(0 으로 메우지 않는다). */
function toSeries(rows) {
  const out = []
  for (const r of rows) {
    const open = Number(r.bstp_nmix_oprc)
    const close = Number(r.bstp_nmix_prpr)
    const frgn = Number(r.frgn_ntby_tr_pbmn)
    const orgn = Number(r.orgn_ntby_tr_pbmn)
    if (!/^\d{8}$/.test(r.stck_bsop_date ?? '')) continue
    if (![open, close, frgn, orgn].every(Number.isFinite) || open <= 0 || close <= 0) continue
    out.push({ date: r.stck_bsop_date, open, close, flow: frgn + orgn })
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1))
}

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length
const std = (xs) => {
  const m = mean(xs)
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1))
}

function study(dump) {
  const bench = toSeries(dump.raw[BENCH]?.output ?? [])
  const dates = bench.map((x) => x.date)
  const at = (s) => new Map(s.map((x) => [x.date, x]))
  const benchAt = at(bench)
  const secs = Object.keys(SECTORS)
    .map((code) => ({ code, by: at(toSeries(dump.raw[code]?.output ?? [])) }))
    .filter((s) => s.by.size > 0)

  console.log(LIMITS)
  console.log(`\n📊 기준일 ${dump.date} · ${dump.isVts ? '모의' : '실전'} · KOSPI ${bench.length}거래일 (${dates[0]} ~ ${dates.at(-1)}) · 업종 ${secs.length}/${Object.keys(SECTORS).length}`)
  const missing = Object.keys(SECTORS).filter((c) => !secs.find((s) => s.code === c))
  if (missing.length) console.log(`   ⚠️ 데이터 없는 업종: ${missing.map((c) => `${c}:${SECTORS[c]}`).join(' · ')}`)

  for (const L of LOOKBACKS) {
    for (const H of HORIZONS) {
      const groups = {}
      const add = (g, v, nonOverlap) => {
        groups[g] ??= { all: [], no: [] }
        groups[g].all.push(v)
        if (nonOverlap) groups[g].no.push(v)
      }
      let pfTopSizes = []
      const start = Math.max(STD_WINDOW - 1, L)
      for (let i = start; i + H < dates.length; i++) {
        const d = dates[i]
        const b0 = benchAt.get(dates[i - L])
        const b1 = benchAt.get(d)
        const bIn = benchAt.get(dates[i + 1])
        const bOut = benchAt.get(dates[i + H])
        const benchRet = b1.close / b0.close - 1
        const benchFwd = bOut.close / bIn.open - 1
        const nonOverlap = (i - start) % H === 0

        const rows = []
        for (const s of secs) {
          const win = dates.slice(i - STD_WINDOW + 1, i + 1).map((x) => s.by.get(x))
          const p0 = s.by.get(dates[i - L])
          const pIn = s.by.get(dates[i + 1])
          const pOut = s.by.get(dates[i + H])
          if (win.some((x) => !x) || !p0 || !pIn || !pOut) continue
          const sd = std(win.map((x) => x.flow))
          if (!(sd > 0)) continue
          const flowSum = win.slice(-L).reduce((a, x) => a + x.flow, 0)
          rows.push({
            rs: win.at(-1).close / p0.close - 1 - benchRet,
            flow: flowSum / (sd * Math.sqrt(L)),
            fwd: pOut.close / pIn.open - 1 - benchFwd,
          })
        }
        if (rows.length < 9) continue
        const k = Math.floor(rows.length * TERTILE)
        const rank = (key) => {
          const sorted = [...rows].sort((a, b) => b[key] - a[key])
          return { top: new Set(sorted.slice(0, k)), bot: new Set(sorted.slice(-k)) }
        }
        const P = rank('rs')
        const F = rank('flow')
        let pfTop = 0
        for (const r of rows) {
          add('전체(기준)', r.fwd, nonOverlap)
          if (P.top.has(r)) add('가격 상위', r.fwd, nonOverlap)
          if (F.top.has(r)) add('수급 상위', r.fwd, nonOverlap)
          if (P.top.has(r) && F.top.has(r)) { add('가격+수급 상위 (유입 확인)', r.fwd, nonOverlap); pfTop++ }
          if (P.top.has(r) && F.bot.has(r)) add('가격 상위·수급 하위 (개인 주도)', r.fwd, nonOverlap)
          if (P.bot.has(r)) add('가격 하위', r.fwd, nonOverlap)
          if (F.bot.has(r)) add('수급 하위', r.fwd, nonOverlap)
          if (P.bot.has(r) && F.bot.has(r)) add('가격+수급 하위 (유출 확인)', r.fwd, nonOverlap)
        }
        pfTopSizes.push(pfTop)
      }

      console.log(`\n── 신호 창 L=${L}일 · 보유 H=${H}일 (t+1 시가 → t+${H} 종가 · KOSPI 대비 초과수익) ──`)
      console.log('   그룹'.padEnd(34) + '평균초과%'.padStart(10) + '승률%'.padStart(8) + 'n'.padStart(7) + '  │ 비중첩 평균%'.padStart(14) + '승률%'.padStart(8) + 'n'.padStart(6))
      for (const g of GROUP_ORDER) {
        const v = groups[g] ?? { all: [], no: [] }
        const line = (xs) => (xs.length ? [(mean(xs) * 100).toFixed(2), ((xs.filter((x) => x > 0).length / xs.length) * 100).toFixed(0), String(xs.length)] : ['-', '-', '0'])
        const [m, h, n] = line(v.all)
        const [mn, hn, nn] = line(v.no)
        console.log(`   ${g}`.padEnd(34) + m.padStart(10) + h.padStart(8) + n.padStart(7) + '  │ ' + mn.padStart(11) + hn.padStart(8) + nn.padStart(6))
      }
      const zero = pfTopSizes.filter((x) => x === 0).length
      console.log(`   (유입 확인 업종 수/일: 평균 ${mean(pfTopSizes).toFixed(1)} · 0개인 날 ${zero}/${pfTopSizes.length})`)
    }
  }
  console.log('\n  읽는 법: "가격+수급 상위" 가 "가격 상위" 보다 **비중첩 열에서도** 높아야 수급이 정보를 더한다.')
  console.log('  "전체(기준)" 와의 차이가 0.5%p 안쪽이면 노이즈로 본다(③). 결론은 사람이 내린다.\n')
}

function latestDump() {
  const files = readdirSync(OUT_DIR).filter((f) => f.startsWith('study-') && f.endsWith('.json')).sort()
  if (!files.length) throw new Error(`${OUT_DIR} 에 study 덤프가 없다 — 먼저 --from-cache 없이 돌린다.`)
  return JSON.parse(readFileSync(join(OUT_DIR, files.at(-1)), 'utf8'))
}

async function collect() {
  const dateArg = arg('--date')
  if (!/^\d{8}$/.test(dateArg ?? '')) {
    console.error('❌ --date YYYYMMDD 가 필요하다 (직전 거래일 · 오늘이면 15:40 이후).')
    process.exit(1)
  }
  const { y, m, d, hh, mm } = kstParts(new Date())
  const today = `${y}${pad(m)}${pad(d)}`
  // 장중의 오늘 행은 부분값이다(1회차 실측: 005930 당일 행 대금 빈 값 · 업종 지수 분 단위로 변동).
  if (dateArg === today && hh * 60 + mm < 15 * 60 + 40) {
    console.error('❌ 오늘 날짜는 15:40 이후에만 — 그 전의 당일 행은 부분값이다. 직전 거래일을 넣는다.')
    process.exit(1)
  }
  const daemon = runningDaemonPid()
  if (daemon) {
    console.error(`❌ 데몬이 가동 중이다 (pid ${daemon}). limiter 가 프로세스 단위라 겹치면 손절 감시 시세가 EGW00201 로 밀린다.`)
    console.error('   데몬 종료 뒤(15:40 이후) 다시 돌린다.')
    process.exit(1)
  }

  const kis = kisConfig()
  const token = await getToken(kis)
  const raw = {}
  for (const code of [BENCH, ...Object.keys(SECTORS)]) {
    const r = await fetchInvestorDaily(kis, token, code, dateArg)
    raw[code] = r
    if (r.error || r.rt_cd !== '0') console.error(`⚠️ ${code}: ${r.error ?? `HTTP ${r.httpStatus} · rt_cd ${r.rt_cd} · ${r.msg1}`}`)
  }
  const dump = { stampKST: `${y}-${pad(m)}-${pad(d)} ${pad(hh)}:${pad(mm)}`, date: dateArg, isVts: kis.isVts, raw }
  mkdirSync(OUT_DIR, { recursive: true })
  const file = join(OUT_DIR, `study-${dateArg}-${y}${pad(m)}${pad(d)}${pad(hh)}${pad(mm)}.json`)
  writeFileSync(file, JSON.stringify(dump))
  console.log(`원문: ${file}\n`)
  return dump
}

study(process.argv.includes('--from-cache') ? latestDump() : await collect())
