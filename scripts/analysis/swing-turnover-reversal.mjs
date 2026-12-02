#!/usr/bin/env node
/**
 * 회전율로 나눈 주간 단기 반전 — 지난주 하락 종목 중 회전율 낮은 쪽이 다음 주에 되돌리는가 (분석 전용 · 2026-12-02 사용자 요청)
 *
 *     node scripts/analysis/swing-turnover-reversal.mjs [--load-from 20150101] [--from 20160101] [--to 20231031] [--top 20] [--tag x]
 *       호출 0 · 원천 raw/(가격 · loadPeriod) + raw-ext/(상장주식수·시가총액 · 판정일만) → <BT_DIR>/swing-turnover-reversal[-tag].json
 *
 * 근거(웹 조사 · EQ 기록 §11): Medhat·Schmeling — 회전율 낮은 종목은 단기 반전, 회전율 높은 종목은 단기 지속. Jegadeesh 외 — 반전은 개인 비중 높은 곳에서 강하다.
 * 리포 선행: DN-1 H3(단기 되돌림)·DN-5 S2(대형주 과매도) 기각 — **회전율 분리는 처음**이다.
 *
 * 규칙(사전 고정 · ⛔ 결과를 보고 고치지 마라 — 바꾸려면 변형을 추가하고 둘 다 남긴다):
 *   판정일 = 매주 첫 거래일 t(직전 거래일이 다른 ISO 주) · 판정 값은 전부 t-1 종가까지(진입 시점에 아는 값만).
 *   종목군: 보통주 6자리 · 상품명 제외 · t-1 종가 ≥ MIN_PRICE · t-1 시가총액 ≥ 1,000억 · 직전 20일 평균 거래대금(종가×거래량) ≥ 10억 ·
 *           직전 6봉에 일간 ±31% 초과(권리 이벤트 추정) 없음.
 *   지난주 수익률 r5 = t-1 종가 ÷ t-6 종가 − 1 · 회전율 = 직전 5일 평균 거래량 ÷ t-1 상장주식수.
 *   격자: 회전율 3분위(낮음·중간·높음) × r5 5분위(1 = 최하락 … 5 = 최상승) — 횡단면 순위.
 *   매매: t 시가 매수 → 다음 판정일 t' 시가 매도(약 1주) · 동일 비중 · 변형마다 매주 최대 --top(기본 20) 종목.
 *   변형: R1 회전율 낮음 ∧ 최하락 분위(반전 가설) · R2 회전율 높음 ∧ 최하락(대조 — 반전이 약해야 한다) ·
 *         R0 회전율 무관 최하락(기준선) · M1 회전율 높음 ∧ 최상승(지속 가설). 상위 선택 = R 은 r5 오름차순 · M1 은 r5 내림차순.
 *   비용: close-bet-cost 1벌 — 수수료 편도 COMMISSION_PCT_DEFAULT + 매도일 기준 연도별 거래세(S1) · S2 = 슬리피지 편도 0.05% 추가.
 * 한계: 체결가 = 시가 · 판정일 raw-ext 결측 주는 건너뛴다(건수 출력) · 상장주식수는 t-1 값을 5일에 걸쳐 쓴다 · 상장폐지 종목은 다음 판정일 시가가 없으면 그 건을 버린다(생존 편향 소량 잔존).
 * 계약: 매매 경로 아님 · test-gate 미등록 · state/ 쓰기 0 · KIS·KRX 호출 0 · ⛔ 원천·산출물 커밋 금지(KRX 약관 §11②)
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { COMMISSION_PCT_DEFAULT } from '../seed-strategies.mjs'
import { BT_DIR, BT_EXT, BT_RAW } from './bt-paths.mjs'
import { costOf } from './close-bet-cost.mjs'
import { MIN_PRICE, isProductLike, loadPeriod } from './l-backtest-run.mjs'

const fin = (v) => typeof v === 'number' && Number.isFinite(v)
const JUMP = 0.31
const MIN_MCAP = 1000e8
const MIN_AVG_VALUE = 10e8
const SLIP_S2 = 0.05
const pct = (x, d = 3) => Number((x * 100).toFixed(d))

/** 주 키 — 그 주 월요일 날짜(YYYYMMDD · UTC 달력). 같은 키 = 같은 주. */
export function isoWeek(ymd) {
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)))
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10).replaceAll('-', '')
}

/** 횡단면 분위 — 값 오름차순 순위로 k 등분(1..k). */
export function quantiles(items, key, k) {
  const sorted = [...items].sort((a, b) => a[key] - b[key])
  const out = new Map()
  sorted.forEach((x, i) => out.set(x, Math.min(k, 1 + Math.floor((i * k) / sorted.length))))
  return out
}

/** 주간 수익률 배열(null = 현금) → 누적·연환산(52주)·MDD·최장 수면(주). */
export function weeklyStats(rets) {
  let eq = 1, peak = 1, mdd = 0, under = 0, longest = 0
  for (const r of rets) {
    if (r !== null) eq *= 1 + r
    if (eq >= peak) {
      peak = eq
      under = 0
    } else longest = Math.max(longest, ++under)
    mdd = Math.min(mdd, eq / peak - 1)
  }
  const yrs = rets.length / 52
  return { totalPct: pct(eq - 1, 2), cagrPct: yrs > 0 ? pct(eq ** (1 / yrs) - 1, 2) : null, mddPct: pct(mdd, 2), longestUnderwaterWeeks: longest }
}

export const VARIANTS = {
  R1: { label: '회전율 낮음 · 최하락(반전)', pick: (g) => g.tq === 1 && g.rq === 1, asc: true },
  R2: { label: '회전율 높음 · 최하락(대조)', pick: (g) => g.tq === 3 && g.rq === 1, asc: true },
  R0: { label: '회전율 무관 · 최하락(기준선)', pick: (g) => g.rq === 1, asc: true },
  M1: { label: '회전율 높음 · 최상승(지속)', pick: (g) => g.tq === 3 && g.rq === 5, asc: false },
}

/**
 * y(판정 기준일 = 진입 전 거래일) 종가까지의 횡단면 종목군 1벌 — run() 과 overheat-filter-diag.mjs 가 같은 정의를 쓴다(사본 0).
 * 반환: [{ tk, s, yi, r5, turn }] · 필터 = 머리 주석 "종목군" 그대로.
 */
export function crossSectionAt({ series, byDay, y, ext }) {
  const out = []
  const day = byDay.get(y)
  if (!day || !ext) return out
  for (const m of ['KOSPI', 'KOSDAQ']) {
    for (const [tk, name] of day[m]) {
      if (!/^\d{6}$/.test(tk) || isProductLike(name)) continue
      const e = ext.get(tk)
      const s = series.get(tk)
      const yi = s?.at.get(y)
      if (!e || yi === undefined || yi < 20 || e.mcap < MIN_MCAP) continue
      const win = s.bars.slice(yi - 20, yi + 1)
      if (win.length !== 21 || win.some((b) => ![b.close, b.volume].every(fin) || b.close <= 0)) continue
      if (s.bars[yi].close < MIN_PRICE) continue
      if (win.slice(-6).some((b, i, a) => i > 0 && Math.abs(b.close / a[i - 1].close - 1) > JUMP)) continue
      const avgVal = win.slice(1).reduce((a, b) => a + b.close * b.volume, 0) / 20
      if (avgVal < MIN_AVG_VALUE) continue
      out.push({ tk, s, yi, r5: s.bars[yi].close / s.bars[yi - 5].close - 1, turn: win.slice(-5).reduce((a, b) => a + b.volume, 0) / 5 / e.shares })
    }
  }
  return out
}

export function readExt(day) {
  const m = new Map()
  for (const mk of ['KOSPI', 'KOSDAQ']) {
    const f = join(BT_EXT, `${mk}-${day}.json`)
    if (!existsSync(f)) return null
    let rows
    try {
      rows = JSON.parse(readFileSync(f, 'utf8'))
    } catch {
      return null
    }
    if (!Array.isArray(rows) || !rows.length) return null
    for (const r of rows) if (/^\d{6}$/.test(r[0]) && fin(r[8]) && fin(r[9]) && r[9] > 0) m.set(r[0], { mcap: r[8], shares: r[9] })
  }
  return m
}

export function run({ rawDir = BT_RAW, loadFrom = null, from = null, to = null, top = 20, fee = COMMISSION_PCT_DEFAULT } = {}) {
  const { tradingDays, series, byDay } = loadPeriod({ rawDir, loadFrom, to })
  // 판정일 = 매주 첫 거래일
  const decision = []
  for (let i = 1; i < tradingDays.length; i++) if (isoWeek(tradingDays[i]) !== isoWeek(tradingDays[i - 1])) decision.push(i)
  const keys = Object.keys(VARIANTS)
  const acc = Object.fromEntries(keys.map((k) => [k, { trades: [], w1: [], w2: [], wYear: [] }]))
  const grid = Array.from({ length: 3 }, () => Array.from({ length: 5 }, () => []))
  let weeks = 0, extMissing = 0
  for (let j = 0; j + 1 < decision.length; j++) {
    const ti = decision[j]
    const t = tradingDays[ti]
    const t2 = tradingDays[decision[j + 1]]
    if ((from && t < from) || (to && t > to)) continue
    const y = tradingDays[ti - 1]
    const ext = readExt(y)
    if (!ext) {
      extMissing++
      for (const k of keys) {
        acc[k].w1.push(null)
        acc[k].w2.push(null)
        acc[k].wYear.push(t.slice(0, 4))
      }
      continue
    }
    weeks++
    const uni = []
    for (const { tk, s, yi, r5, turn } of crossSectionAt({ series, byDay, y, ext })) {
      {
        // 매매: t 시가 → t2 시가
        const ei = s.at.get(t)
        const xi = s.at.get(t2)
        if (ei !== yi + 1 || xi === undefined) continue
        const eo = s.bars[ei].open
        const xo = s.bars[xi].open
        if (!(eo > 0) || !(xo > 0) || Math.abs(eo / s.bars[yi].close - 1) > JUMP || Math.abs(xo / eo - 1) > 0.6) continue
        uni.push({ tk, r5, turn, r: xo / eo - 1 })
      }
    }
    if (uni.length < 30) {
      for (const k of keys) {
        acc[k].w1.push(null)
        acc[k].w2.push(null)
        acc[k].wYear.push(t.slice(0, 4))
      }
      continue
    }
    const tq = quantiles(uni, 'turn', 3)
    const rq = quantiles(uni, 'r5', 5)
    const c1 = costOf(t2, fee, 0)
    const c2 = costOf(t2, fee, SLIP_S2)
    for (const x of uni) grid[tq.get(x) - 1][rq.get(x) - 1].push(x.r)
    for (const k of keys) {
      const V = VARIANTS[k]
      const a = acc[k]
      a.wYear.push(t.slice(0, 4))
      const picks = uni.filter((x) => V.pick({ tq: tq.get(x), rq: rq.get(x) })).sort((p, q) => (V.asc ? p.r5 - q.r5 : q.r5 - p.r5)).slice(0, top)
      if (!picks.length) {
        a.w1.push(null)
        a.w2.push(null)
        continue
      }
      for (const p of picks) a.trades.push({ r: p.r, c1, c2, y: t.slice(0, 4) })
      a.w1.push(picks.reduce((s, p) => s + p.r - c1, 0) / picks.length)
      a.w2.push(picks.reduce((s, p) => s + p.r - c2, 0) / picks.length)
    }
  }
  const out = { weeks, extMissing, top, fee, grid: grid.map((row) => row.map((xs) => (xs.length ? { n: xs.length, meanGross: pct(xs.reduce((s, v) => s + v, 0) / xs.length) } : { n: 0 }))), variants: {} }
  for (const k of keys) {
    const a = acc[k]
    const T = a.trades
    const n = T.length
    const years = {}
    for (const x of T) (years[x.y] ??= []).push(x.r - x.c1)
    const yCurve = {}
    for (const yr of new Set(a.wYear)) yCurve[yr] = weeklyStats(a.w1.filter((_, i) => a.wYear[i] === yr)).totalPct
    out.variants[k] = {
      label: VARIANTS[k].label,
      n,
      winRateGross: n ? pct(T.filter((x) => x.r > 0).length / n, 1) : null,
      meanGross: n ? pct(T.reduce((s, x) => s + x.r, 0) / n) : null,
      meanNet1: n ? pct(T.reduce((s, x) => s + x.r - x.c1, 0) / n) : null,
      meanNet2: n ? pct(T.reduce((s, x) => s + x.r - x.c2, 0) / n) : null,
      curveS1: weeklyStats(a.w1),
      curveS2: weeklyStats(a.w2),
      byYearMeanNet1: Object.fromEntries(Object.entries(years).map(([yr, xs]) => [yr, pct(xs.reduce((s, v) => s + v, 0) / xs.length)])),
      byYearCurveS1: yCurve,
    }
  }
  return out
}

function print(r, meta) {
  const log = (s) => process.stdout.write(`${s}\n`)
  const pad = (v, w) => String(v ?? '-').padStart(w)
  log(`회전율 × 주간 반전 · ${meta.from ?? '처음'}~${meta.to ?? '끝'} · 판정 주 ${r.weeks} (raw-ext 결측 ${r.extMissing}주 건너뜀) · 매주 최대 ${r.top}종목 · t 시가 → 다음 판정일 시가`)
  log('')
  log('[격자] 다음 주 평균 수익률(비용 전 %) — 행 = 회전율 3분위, 열 = 지난주 수익률 5분위(1 = 최하락 … 5 = 최상승)')
  log(`  회전율 \\ 지난주 | ${[1, 2, 3, 4, 5].map((q) => pad(`Q${q}`, 14)).join('')}`)
  ;['낮음', '중간', '높음'].forEach((lab, i) => log(`  ${lab.padEnd(13)} | ${r.grid[i].map((c) => pad(c.n ? `${c.meanGross} (${c.n})` : '-', 14)).join('')}`))
  log('')
  log('[변형] 건당 · 곡선(주간 복리 · 연 = 52주)')
  log('  변형 |     건수 | 승률% | 평균(총)% | 순 S1% | 순 S2% | S1 누적% / 연% / MDD% / 최장 수면(주) | S2 누적% / 연% / MDD%')
  for (const [k, v] of Object.entries(r.variants)) {
    if (!v.n) {
      log(`  ${k}  | 0건 — ${v.label}`)
      continue
    }
    const a = v.curveS1, b = v.curveS2
    log(`  ${k}  | ${pad(v.n, 8)} | ${pad(v.winRateGross, 5)} | ${pad(v.meanGross, 8)} | ${pad(v.meanNet1, 6)} | ${pad(v.meanNet2, 6)} | ${a.totalPct} / ${a.cagrPct} / ${a.mddPct} / ${a.longestUnderwaterWeeks} | ${b.totalPct} / ${b.cagrPct} / ${b.mddPct}   ${v.label}`)
  }
  const years = [...new Set(Object.values(r.variants).flatMap((v) => Object.keys(v.byYearMeanNet1)))].sort()
  log('')
  log('[연도별] 칸 = 건당 순 S1% / 그해 곡선 S1 누적%')
  log(`  변형 | ${years.map((y) => pad(y, 15)).join(' | ')}`)
  for (const [k, v] of Object.entries(r.variants)) {
    if (!v.n) continue
    log(`  ${k}   | ${years.map((y) => pad(v.byYearMeanNet1[y] !== undefined ? `${v.byYearMeanNet1[y]} / ${v.byYearCurveS1[y]}%` : '-', 15)).join(' | ')}`)
  }
  log('')
  log('※ 체결가 = 시가 · 판정 값은 전부 직전 거래일까지. 투자 자문 아님.')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2)
  const opt = (k) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : null)
  const top = Number(opt('top') ?? 20)
  if (!(Number.isInteger(top) && top > 0)) throw new Error('--top 은 양의 정수')
  const meta = { from: opt('from'), to: opt('to') }
  const r = run({ loadFrom: opt('load-from'), from: meta.from, to: meta.to, top })
  print(r, meta)
  const out = join(BT_DIR, `swing-turnover-reversal${opt('tag') ? `-${opt('tag')}` : ''}.json`)
  writeFileSync(out, `${JSON.stringify({ ...meta, ...r }, null, 2)}\n`)
  process.stdout.write(`→ ${out}\n`)
}
