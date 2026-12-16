#!/usr/bin/env node
/**
 * 후보 `GI` — 시가 동시호가 매수 → 09:15 매도(장 초반 15분 드리프트) 검증 (분석 전용 · 백로그 3-58 사전 고정 2026-12-16)
 *
 *     node scripts/analysis/gi-open-drift.mjs --targets                 # 호출 0 · 1단계 후보 재현(날짜별 상위 15) → gi-targets.json
 *     node --env-file=.env scripts/analysis/gi-open-drift.mjs --fetch [--limit N]   # 대상마다 KIS 09:30 분봉 1호출 → minute-open/
 *     node scripts/analysis/gi-open-drift.mjs --judge                   # 호출 0 · 사전 고정 판정 ①~⑦ + 극단일 점검
 *     node scripts/analysis/gi-open-drift.mjs --selftest
 *
 * ── 계약 ─────────────────────────────────────────────────────────────
 *  1. 매매 경로가 아니다 · `test-gate` 미등록 · state/ 무접촉 · 쓰기는 백테스트 폴더의 `gi-targets.json`·`minute-open/` 뿐
 *  2. **데몬이 살아 있으면 수집하지 않는다** · **평일 08:00~22:00(KST)에도 수집하지 않는다** — 다른 PC 데몬이 같은 앱키를
 *     쓰면 이 PC 에서는 보이지 않으므로 시각으로 막는다(장후 자동 패스 창 15:50~22:00 의 캔들 수집과도 겹치지 않게 22:00)
 *  3. 요청 URL·헤더를 로그에 싣지 않는다(앱키) — 실패는 kis-minute 가 rt_cd·msg_cd·msg1 만 돌려준다
 *  4. 이미 받은 파일은 건너뛴다(중단 후 재실행 = 이어 받기) · 0봉 응답도 파일로 남겨 다시 부르지 않는다
 * ─────────────────────────────────────────────────────────────────────
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { BT_DIR, BT_MINUTE, BT_RAW } from './bt-paths.mjs'

const TARGETS = join(BT_DIR, 'gi-targets.json')
const OUT = join(BT_DIR, 'minute-open')
const LOAD_FROM = '20231101' // 251봉 워밍업
const FROM = '20250102'
const TO = '20261130' // 2026-12-01 이후 = 잠긴 검증 구간(판정 밖)
// 개정 2026-12-16(결과 열람 전 · 사용자 승인): KIS 분봉 조회 깊이 ≈ 1년 실측(2025-01~09 1,501건 전부 0봉) → 판정·수집을 이 날짜부터로 좁힌다
const JUDGE_FROM = '20251216'
const HALF = '20260601' // ④ 앞 반기 < HALF ≤ 뒤 반기
const argv = process.argv.slice(2)
const flag = (k) => argv.includes(`--${k}`)
const opt = (k) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : null)
const log = (s) => process.stdout.write(`${s}\n`)

// ── 비용(사전 고정) ──
const COMMISSION = 0.000140527
const SLIP = 0.0005
export const sellTaxOf = (day) => (day < '20260101' ? 0.0015 : 0.002)
/** 순수익률(%) · 매수 = 시가(슬리피지 0, 보수는 +0.05%) · 매도 = 가격 × (1 − 슬리피지) */
export function netPct(open, exit, day, conservative = false) {
  const buy = open * (1 + (conservative ? SLIP : 0)) * (1 + COMMISSION)
  const sell = exit * (1 - SLIP) * (1 - COMMISSION - sellTaxOf(day))
  return (sell / buy - 1) * 100
}
/** 라벨 ≤ hhmm 의 마지막 봉 종가(오래된 순 bars) · 없으면 null */
export function closeAt(bars, hhmm) {
  let c = null
  for (const b of bars) if (b[0] <= `${hhmm}00`) c = b[4]
  return c
}
export function tstat(xs) {
  const n = xs.length
  if (n < 2) return { n, avg: n ? xs[0] : NaN, t: NaN }
  const avg = xs.reduce((s, v) => s + v, 0) / n
  const sd = Math.sqrt(xs.reduce((s, v) => s + (v - avg) ** 2, 0) / (n - 1))
  return { n, avg, t: avg / (sd / Math.sqrt(n)) }
}

async function buildTargets() {
  const { run } = await import('./l-backtest-run.mjs')
  const out = []
  const tmp = mkdtempSync(join(tmpdir(), 'gi-'))
  try {
    await run({
      rawDir: BT_RAW, outDir: tmp, from: FROM, to: TO, loadFrom: LOAD_FROM, H: 1, quiet: true,
      onDay: ({ t, regime, series, top }) => {
        for (const c of top) {
          const s = series.get(c.ticker)
          const ti = s?.at.get(t)
          if (ti === undefined || ti < 1) continue
          out.push({ ticker: c.ticker, day: t, regime, open: s.bars[ti].open, prevClose: s.bars[ti - 1].close })
        }
      },
    })
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
  writeFileSync(TARGETS, JSON.stringify({ generatedAt: new Date().toISOString(), from: FROM, to: TO, note: '1단계 후보 재현(l-backtest-run 상위 15 · 출하 기본 전략) · 시세 값은 일봉 시가·전일 종가뿐', count: out.length, targets: out }))
  log(`대상 ${out.length} 종목·일 · 날짜 ${new Set(out.map((x) => x.day)).size} → ${TARGETS}`)
}

function kstNow() {
  const d = new Date(Date.now() + 9 * 3600_000)
  return { dow: d.getUTCDay(), hm: d.getUTCHours() * 100 + d.getUTCMinutes() }
}

async function fetchAll() {
  const { runningDaemonPid } = await import('../../engine/daemonPid.mjs')
  const pid = runningDaemonPid()
  if (pid) { log(`데몬이 살아 있다(pid ${pid}) — 수집하지 않는다`); process.exit(1) }
  // --allow-market-hours: 사용자가 보유 0 을 확인한 날만(2026-12-16 사용자 지시) — 장중은 열되 장후 자동 패스 창(15:40~22:00)은 그대로 막는다
  // --allow-after-1610: 장후 자동 패스·백테스트 수집이 끝난 뒤(mini_pc 실측 15:50~16:05 · 2026-12-16)만 연다
  const mkt = process.argv.includes('--allow-market-hours')
  const hi = process.argv.includes('--allow-after-1610') ? 1610 : 2200
  const blocked = () => { const { dow, hm } = kstNow(); return dow >= 1 && dow <= 5 && ((hm >= 800 && hm < 1540 && !mkt) || (hm >= 1540 && hm < hi)) }
  if (blocked()) { log(`지금은 수집 금지 시각이다(평일 ${mkt ? '' : '08:00~15:40 · '}15:40~${hi === 1610 ? '16:10' : '22:00'} KST · 다른 PC 데몬·장후 자동 패스 캔들 수집과 같은 앱키 한도)`); process.exit(1) }
  const { getToken, kisConfig } = await import('../../engine/kis/auth.mjs')
  const { fetchChunk, TR_ID } = await import('./kis-minute.mjs')
  const { targets } = JSON.parse(readFileSync(TARGETS, 'utf8'))
  const kis = kisConfig()
  const token = await getToken(kis)
  const limit = Number(opt('limit') ?? Infinity)
  const todo = targets.filter((t) => t.day >= JUDGE_FROM && !existsSync(join(OUT, t.ticker, `${t.day}.json`)))
  log(`대상 ${targets.length} · 남은 ${todo.length} · 이번 최대 ${Number.isFinite(limit) ? limit : '전부'}`)
  let done = 0, fail = 0, empty = 0, streak = 0
  for (const t of todo) {
    if (done + fail >= limit) break
    if (blocked()) { log('금지 시각에 닿았다 — 중단(이어 받기 가능)'); break }
    const r = await fetchChunk(kis, token, t.ticker, t.day, '093000')
    if (!r.ok) { fail++; streak++; log(`  실패 ${t.ticker} ${t.day}: ${r.err}`); if (streak >= 20) { log('연속 실패 20 — 중단(이어 받기 가능)'); break } continue }
    streak = 0
    const bars = r.bars.slice().sort((a, b) => a[0].localeCompare(b[0]))
    if (!bars.length) empty++
    mkdirSync(join(OUT, t.ticker), { recursive: true })
    const dst = join(OUT, t.ticker, `${t.day}.json`)
    writeFileSync(`${dst}.tmp`, JSON.stringify({ ticker: t.ticker, day: t.day, tr: TR_ID, hour: '093000', fetchedAt: new Date().toISOString(), fields: ['hhmmss', 'open', 'high', 'low', 'close', 'volume'], bars }))
    renameSync(`${dst}.tmp`, dst) // 중단 시 반쪽 파일이 '받음'으로 남지 않게
    done++
    if (done % 200 === 0) log(`  ${done} 받음 · 0봉 ${empty} · 실패 ${fail}`)
  }
  log(`끝 · 받음 ${done} · 0봉 ${empty} · 실패 ${fail}`)
}

function judge() {
  const { targets } = JSON.parse(readFileSync(TARGETS, 'utf8'))
  const seen = new Set()
  if (existsSync(BT_MINUTE)) for (const tk of readdirSync(BT_MINUTE)) for (const f of readdirSync(join(BT_MINUTE, tk))) seen.add(`${tk}|${f.slice(0, 8)}`)
  const skip = { missing: 0, noBars: 0, no0900: 0, limitUp: 0, explored: 0, noExit: 0 }
  const rows = []
  const emptyBy = {}
  let firstBar = null
  for (const t of targets) {
    if (t.day < JUDGE_FROM || t.day > TO) continue
    if (seen.has(`${t.ticker}|${t.day}`)) { skip.explored++; continue }
    const f = join(OUT, t.ticker, `${t.day}.json`)
    if (!existsSync(f)) { skip.missing++; continue }
    const bars = JSON.parse(readFileSync(f, 'utf8')).bars
    if (!bars.length) { skip.noBars++; (emptyBy[t.day.slice(0, 4)] = (emptyBy[t.day.slice(0, 4)] ?? 0) + 1); continue }
    if (!firstBar || t.day < firstBar) firstBar = t.day
    if (bars[0][0] !== '090000') { skip.no0900++; continue }
    const open = bars[0][1]
    if (t.open >= t.prevClose * 1.29) { skip.limitUp++; continue } // 같은 일봉 출처끼리(분봉은 일부 종목·일이 수정주가 · 리뷰 차단 1)
    const x = {}
    for (const h of ['0910', '0915', '0920']) x[h] = closeAt(bars, h)
    if (!x['0915'] || !x['0910'] || !x['0920']) { skip.noExit++; continue }
    rows.push({ ...t, o: open, gross: (x['0915'] / open - 1) * 100, net: netPct(open, x['0915'], t.day), cons: netPct(open, x['0915'], t.day, true), n10: netPct(open, x['0910'], t.day), n20: netPct(open, x['0920'], t.day) })
  }
  const f2 = (v) => (Number.isFinite(v) ? v.toFixed(3) : 'NaN')
  log(`판정 구간 ${JUDGE_FROM}~${TO} · 거래 ${rows.length} · 제외 ${JSON.stringify(skip)}`)
  log(`조회 깊이 실측: 봉이 있는 최초 날짜 ${firstBar ?? '없음'} · 연도별 0봉 ${JSON.stringify(emptyBy)} · 매도 시점 = 라벨 09:15 봉(09:15:00~59) 종가`)
  if (!rows.length) return
  // 극단일 점검(GF ①)
  const byDay = new Map()
  for (const r of rows) (byDay.get(r.day) ?? byDay.set(r.day, []).get(r.day)).push(r)
  const dayAvg = [...byDay].map(([d, rs]) => ({ d, avg: rs.reduce((s, r) => s + r.net, 0) / rs.length, rs }))
  dayAvg.sort((a, b) => a.avg - b.avg)
  log('\n극단일 점검(비용 뒤 · 그날 거래 전부):')
  for (const g of [...dayAvg.slice(0, 3), ...dayAvg.slice(-3)]) log(`  ${g.d} 평균 ${f2(g.avg)}% · ${g.rs.map((r) => `${r.ticker} 시가 ${r.o} 비용전 ${f2(r.gross)}%`).join(' | ')}`)
  const all = tstat(rows.map((r) => r.net))
  const dayT = tstat(dayAvg.map((g) => g.avg))
  const h1 = tstat(rows.filter((r) => r.day < HALF).map((r) => r.net))
  const h2 = tstat(rows.filter((r) => r.day >= HALF).map((r) => r.net))
  const cons = tstat(rows.map((r) => r.cons))
  const a10 = tstat(rows.map((r) => r.n10))
  const a20 = tstat(rows.map((r) => r.n20))
  const gross = tstat(rows.map((r) => r.gross))
  const reg = {}
  for (const r of rows) (reg[r.regime] ??= []).push(r.net)
  const regS = Object.fromEntries(Object.entries(reg).map(([k, v]) => [k, tstat(v)]))
  log(`\n비용 전 평균 ${f2(gross.avg)}% · 승률(비용 뒤) ${((rows.filter((r) => r.net > 0).length / rows.length) * 100).toFixed(1)}%`)
  log(`국면별: ${Object.entries(regS).map(([k, s]) => `${k} n ${s.n} ${f2(s.avg)}%`).join(' · ')}`)
  const checks = [
    ['① n ≥ 300', all.n >= 300, `n ${all.n}`],
    ['② 비용 뒤 평균 > 0', all.avg > 0, `${f2(all.avg)}% (거래 t ${f2(all.t)})`],
    ['③ 날짜 묶음 t ≥ 3.0', dayT.t >= 3, `t ${f2(dayT.t)} · ${dayT.n}일`],
    ['④ 앞·뒤 반기 각각 > 0', h1.avg > 0 && h2.avg > 0, `~${HALF} 전 n ${h1.n} ${f2(h1.avg)}% · 이후 n ${h2.n} ${f2(h2.avg)}%`],
    ['⑤ 보수 비용 뒤 > 0', cons.avg > 0, `${f2(cons.avg)}%`],
    ['⑥ 09:10·09:20 도 > 0', a10.avg > 0 && a20.avg > 0, `09:10 ${f2(a10.avg)}% · 09:20 ${f2(a20.avg)}%`],
    ['⑦ 국면(n≥50) 평균 ≥ −0.20%', Object.values(regS).every((s) => s.n < 50 || s.avg >= -0.2), Object.entries(regS).filter(([, s]) => s.n >= 50).map(([k, s]) => `${k} ${f2(s.avg)}%`).join(' · ')],
  ]
  log('\n판정:')
  for (const [k, ok, v] of checks) log(`  ${ok ? '✅' : '❌'} ${k} — ${v}`)
  log(`\n결과: ${checks.every((c) => c[1]) ? '✅ 통과 → 다음 단계 = 모의 관측 스펙(별도 승인)' : '❌ 기각 · 운영 변경 없음'}`)
}

function selftest() {
  const ok = (c, m) => { if (!c) { log(`❌ ${m}`); process.exitCode = 1 } else log(`✅ ${m}`) }
  const bars = [['090000', 10000, 10100, 9990, 10050, 1], ['091400', 10060, 10100, 10050, 10100, 1], ['091500', 10100, 10200, 10100, 10200, 1], ['091600', 10200, 10300, 10200, 10300, 1]]
  ok(closeAt(bars, '0915') === 10200, '라벨 ≤ 09:15 마지막 봉 종가')
  ok(closeAt(bars, '0910') === 10050, '09:10 이전 봉이 09:00 뿐이면 그 종가')
  ok(closeAt([['090100', 1, 1, 1, 1, 1]], '0900') === null, '해당 봉 없음 = null')
  const n = netPct(10000, 10000, '20260105')
  ok(Math.abs(n - ((1 - 0.0005) * (1 - 0.000140527 - 0.002) / (1 + 0.000140527) - 1) * 100) < 1e-12, '2026 같은 가격 = 비용만큼 손실')
  ok(netPct(10000, 10000, '20250105') > n, '2025 매도세(0.15%)가 2026(0.20%)보다 싸다')
  ok(netPct(10000, 10100, '20260105', true) < netPct(10000, 10100, '20260105'), '보수 = 매수 슬리피지 추가')
  const s = tstat([1, 2, 3])
  ok(s.avg === 2 && Math.abs(s.t - 2 / (1 / Math.sqrt(3))) < 1e-12, 't 통계')
}

if (flag('selftest')) selftest()
else if (flag('targets')) await buildTargets()
else if (flag('fetch')) await fetchAll()
else if (flag('judge')) judge()
else log('사용법: --targets | --fetch [--limit N] | --judge | --selftest')
