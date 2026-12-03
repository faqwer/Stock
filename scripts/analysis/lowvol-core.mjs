#!/usr/bin/env node
/**
 * 저변동성 월간 바구니 — 변동성 낮은 종목 30개를 매월 담으면 지금 월간 보유(시총 상위 30)보다 위험 대비 나은가 (분석 전용 · 2026-12-03 사용자 요청)
 *
 *     node scripts/analysis/lowvol-core.mjs [--load-from 20150101] [--from 20160101] [--to 20231031] [--tag x]
 *       호출 0 · 원천 raw/(가격·지수) + raw-ext/(판정일 시가총액) → <BT_DIR>/lowvol-core[-tag].json
 *
 * 근거: 저변동성 이상현상(변동성 낮은 종목의 위험 대비 수익 우위 · 해외·국내 보고) · 리포 미검증 계열(EQ 기록 §14 예정).
 * 바구니(사전 고정 · ⛔ 결과를 보고 고치지 마라):
 *   판정일 d = 매월 마지막 거래일 · 교체 = 다음 거래일 t 시가(전 종목 동시).
 *   종목군(d): 보통주 6자리 · 상품명 제외 · 종가 ≥ MIN_PRICE · 20일 평균 거래대금(종가×거래량) ≥ 10억 · 두 시장 합산 시가총액 상위 200(raw-ext).
 *   변동성: 직전 252거래일 일간 종가 수익률 표준편차(일간 ±31% 초과 = 권리 이벤트 추정 → 제외) · 유효 수익률 ≥ 200개.
 *   LV30 = 변동성 낮은 30 · 동일 비중 / HV30 = 변동성 높은 30 · 동일 비중(대조 — 방향 확인)
 *   CAP30 = 시총 상위 30 · 시총가중 20% 상한(engine/coreIndex.mjs::cappedWeights · 운영 월간 보유와 같은 산식) / EW200 = 종목군 200 동일 비중
 * 체결·비용: 교체일 시가 체결 · 수수료 편도 COMMISSION_PCT_DEFAULT · 매도 거래세 = 매도일 연도별 표(close-bet-cost::sellTaxPct) ·
 *   S1 = 슬리피지 0 · S2 = 슬리피지 편도 0.05%. 보유 중 일간 ±31% 초과 변동은 권리 이벤트로 보고 0 으로 둔다(비수정주가 · 지어내지 않는다 — 실제 급등락은 가격제한 30% 안).
 *   봉 결측(거래정지·상장폐지) = 그날 값 유지 · 다음 교체일에 마지막 값으로 정리.
 * 통과 기준(사전 고정 · S2 · 두 구간 모두): LV30 의 MDD 가 CAP30 보다 얕고 ∧ Calmar(연수익 ÷ |MDD|) 가 CAP30 보다 크다.
 *   통과해도 운영 반영(월간 보유 대체·보완)은 DS 러너 계좌 재현 + 사용자 승인 사항이다.
 * 한계: 생존 편향 소량(raw-ext 에 있는 종목만) · 배당 미반영(저변동성 바구니는 배당이 많은 편이라 불리한 쪽) · 업종 쏠림 미통제.
 * 계약: 매매 경로 아님 · test-gate 미등록 · state/ 쓰기 0 · 호출 0 · ⛔ 원천·산출물 커밋 금지(KRX 약관 §11②)
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { cappedWeights } from '../../engine/coreIndex.mjs'
import { COMMISSION_PCT_DEFAULT } from '../seed-strategies.mjs'
import { BT_DIR, BT_RAW } from './bt-paths.mjs'
import { sellTaxPct } from './close-bet-cost.mjs'
import { MIN_PRICE, indexIndicators, isProductLike, loadPeriod, regimeFor } from './l-backtest-run.mjs'
import { readExt } from './swing-turnover-reversal.mjs'

const fin = (v) => typeof v === 'number' && Number.isFinite(v)
const JUMP = 0.31
const UNI_N = 200
const PICK_N = 30
const VOL_WIN = 252
const VOL_MIN = 200
const MIN_AVG_VALUE = 10e8
const pct = (x, d = 2) => (x === null || !fin(x) ? null : Number((x * 100).toFixed(d)))

const safeRet = (a, b) => (a > 0 && b > 0 && Math.abs(b / a - 1) <= JUMP ? b / a - 1 : 0)

/** d(인덱스 di) 의 종목군 + 변동성 · 시총. */
export function universeAt({ series, byDay, d, ext }) {
  const rows = []
  for (const m of ['KOSPI', 'KOSDAQ']) {
    for (const [tk, name] of byDay.get(d)[m]) {
      if (!/^\d{6}$/.test(tk) || isProductLike(name)) continue
      const e = ext.get(tk)
      const s = series.get(tk)
      const i = s?.at.get(d)
      if (!e || i === undefined || i < 20) continue
      const c = s.bars[i].close
      if (!fin(c) || c < MIN_PRICE) continue
      let val = 0
      for (let k = i - 19; k <= i; k++) val += s.bars[k].close * s.bars[k].volume
      if (!(val / 20 >= MIN_AVG_VALUE)) continue
      rows.push({ tk, s, i, mcap: e.mcap })
    }
  }
  const top = rows.sort((a, b) => b.mcap - a.mcap).slice(0, UNI_N)
  for (const x of top) {
    const rs = []
    for (let k = Math.max(1, x.i - VOL_WIN + 1); k <= x.i; k++) {
      const a = x.s.bars[k - 1].close, b = x.s.bars[k].close
      if (a > 0 && b > 0 && Math.abs(b / a - 1) <= JUMP) rs.push(b / a - 1)
    }
    if (rs.length >= VOL_MIN) {
      const m = rs.reduce((p, q) => p + q, 0) / rs.length
      x.vol = Math.sqrt(rs.reduce((p, q) => p + (q - m) ** 2, 0) / (rs.length - 1))
    } else x.vol = null
  }
  return top
}

export const BASKETS = {
  LV30: (uni) => uni.filter((x) => x.vol !== null).sort((a, b) => a.vol - b.vol).slice(0, PICK_N).map((x) => [x.tk, 1 / PICK_N]),
  HV30: (uni) => uni.filter((x) => x.vol !== null).sort((a, b) => b.vol - a.vol).slice(0, PICK_N).map((x) => [x.tk, 1 / PICK_N]),
  CAP30: (uni) => {
    const t = uni.slice(0, PICK_N) // uni 는 시총 내림차순
    const w = cappedWeights(t.map((x) => x.mcap))
    return t.map((x, k) => [x.tk, w[k]])
  },
  EW200: (uni) => uni.map((x) => [x.tk, 1 / uni.length]),
}

/** 한 바구니 일간 시뮬레이션 → { daily: [{d, r}], turnover: [] }. targets: Map(교체일 → [[tk, w]]). */
function simulate({ tradingDays, series, startIdx, endIdx, targets, fee, slip }) {
  let hold = new Map() // tk → 값(원 단위 아님 · 계좌 1 기준)
  let cash = 1
  const daily = []
  const turnovers = []
  const px = (tk, i, f) => {
    const s = series.get(tk)
    const k = s?.at.get(tradingDays[i])
    return k === undefined ? null : s.bars[k][f]
  }
  const lastClose = new Map()
  for (let i = startIdx; i <= endIdx; i++) {
    const d = tradingDays[i]
    const V0 = cash + [...hold.values()].reduce((a, b) => a + b, 0)
    const tgt = targets.get(d)
    if (tgt) {
      // 밤사이(전일 종가 → 시가) 이동 후 교체
      for (const [tk, v] of hold) {
        const o = px(tk, i, 'open')
        const pc = lastClose.get(tk)
        if (o !== null && pc) hold.set(tk, v * (1 + safeRet(pc, o)))
      }
      const V = cash + [...hold.values()].reduce((a, b) => a + b, 0)
      const want = new Map(tgt.filter(([tk]) => px(tk, i, 'open') > 0).map(([tk, w]) => [tk, w]))
      const wsum = [...want.values()].reduce((a, b) => a + b, 0) || 1
      let sells = 0, buys = 0
      const tax = sellTaxPct(d) / 100
      const names = new Set([...hold.keys(), ...want.keys()])
      for (const tk of names) {
        const cur = hold.get(tk) ?? 0
        const tv = ((want.get(tk) ?? 0) / wsum) * V
        if (tv < cur) sells += cur - tv
        else buys += tv - cur
      }
      const cost = sells * (fee + tax + slip) + buys * (fee + slip)
      const net = V - cost
      if (want.size) {
        hold = new Map([...want].map(([tk, w]) => [tk, (w / wsum) * net]))
        cash = 0
      } else {
        hold = new Map() // 담을 종목이 없으면 현금(계좌를 0 으로 만들지 않는다)
        cash = net
      }
      turnovers.push(V > 0 ? (sells + buys) / (2 * V) : 0)
      // 시가 → 종가
      for (const [tk, v] of hold) {
        const o = px(tk, i, 'open'), c = px(tk, i, 'close')
        if (o !== null && c !== null) hold.set(tk, v * (1 + safeRet(o, c)))
        if (c > 0) lastClose.set(tk, c)
      }
    } else {
      for (const [tk, v] of hold) {
        const c = px(tk, i, 'close')
        const pc = lastClose.get(tk)
        if (c !== null && pc) hold.set(tk, v * (1 + safeRet(pc, c)))
        if (c > 0) lastClose.set(tk, c)
      }
    }
    const V1 = cash + [...hold.values()].reduce((a, b) => a + b, 0)
    if (i > startIdx) daily.push({ d, r: V1 / V0 - 1 })
    else daily.push({ d, r: V1 - 1 })
  }
  return { daily, turnovers }
}

function stats(daily) {
  let eq = 1, peak = 1, mdd = 0
  const rs = daily.map((x) => x.r)
  for (const r of rs) {
    eq *= 1 + r
    peak = Math.max(peak, eq)
    mdd = Math.min(mdd, eq / peak - 1)
  }
  const yrs = rs.length / 252
  const cagr = yrs > 0 ? eq ** (1 / yrs) - 1 : null
  const m = rs.reduce((a, b) => a + b, 0) / (rs.length || 1)
  const vol = Math.sqrt(rs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, rs.length - 1)) * Math.sqrt(252)
  return { totalPct: pct(eq - 1), cagrPct: pct(cagr), volPct: pct(vol), mddPct: pct(mdd), calmar: mdd < 0 && cagr !== null ? Number((cagr / -mdd).toFixed(3)) : null }
}

export function run({ rawDir = BT_RAW, loadFrom = null, from = null, to = null, fee = COMMISSION_PCT_DEFAULT / 100 } = {}) {
  const { tradingDays, series, byDay, idx } = loadPeriod({ rawDir, loadFrom, to })
  // 국면(교체일 아침 기준)
  const regimeAt = new Map()
  const st = {}
  for (let di = 1; di < tradingDays.length; di++) {
    const ind = {}
    for (const m of ['KOSPI', 'KOSDAQ']) ind[m] = indexIndicators(idx[m].slice(0, di).map((x) => x.close))
    const r = regimeFor('default', ind, st)
    regimeAt.set(tradingDays[di], r.ok ? r.regime : null)
  }
  // 판정일(월 마지막 거래일) → 교체일
  const targets = Object.fromEntries(Object.keys(BASKETS).map((k) => [k, new Map()]))
  const rebal = []
  let extMissing = 0
  for (let i = 0; i + 1 < tradingDays.length; i++) {
    const d = tradingDays[i], t = tradingDays[i + 1]
    if (d.slice(0, 6) === t.slice(0, 6)) continue
    if ((from && t < from) || (to && t > to)) continue
    const ext = readExt(d)
    if (!ext) {
      extMissing++
      continue
    }
    const uni = universeAt({ series, byDay, d, ext })
    if (uni.length < 100) continue
    const picks = Object.fromEntries(Object.entries(BASKETS).map(([k, f]) => [k, f(uni)]))
    // 모든 바구니가 다 찰 때부터 센다(변동성 252일 이력 부족 달 제외 — 바구니마다 다른 시작점이면 비교가 거짓이 된다)
    if (picks.LV30.length < PICK_N || picks.HV30.length < PICK_N) {
      if (!rebal.length) continue
    }
    rebal.push(t)
    for (const k of Object.keys(BASKETS)) targets[k].set(t, picks[k])
  }
  if (!rebal.length) throw new Error('교체일이 없다 — 기간·원천을 확인하라')
  const startIdx = tradingDays.indexOf(rebal[0])
  let endIdx = tradingDays.length - 1
  if (to) while (endIdx > 0 && tradingDays[endIdx] > to) endIdx--
  const out = { rebalances: rebal.length, extMissing, period: [tradingDays[startIdx], tradingDays[endIdx]], scenarios: {} }
  const kospi = new Map(idx.KOSPI.map((x) => [x.date, x.close]))
  for (const [sk, slip] of [['S1', 0], ['S2', 0.0005]]) {
    const res = {}
    for (const k of Object.keys(BASKETS)) {
      const { daily, turnovers } = simulate({ tradingDays, series, startIdx, endIdx, targets: targets[k], fee, slip })
      // 월별 수익 + 교체일 국면
      const months = new Map()
      for (const x of daily) {
        const mk = x.d.slice(0, 6)
        months.set(mk, (months.get(mk) ?? 1) * (1 + x.r))
      }
      const byYear = {}
      for (const x of daily) byYear[x.d.slice(0, 4)] = (byYear[x.d.slice(0, 4)] ?? 1) * (1 + x.r)
      const regMonths = { DOWN: [], OTHER: [] }
      for (const t of rebal) {
        const mk = t.slice(0, 6)
        if (!months.has(mk)) continue
        regMonths[regimeAt.get(t) === 'DOWNTREND' ? 'DOWN' : 'OTHER'].push(months.get(mk) - 1)
      }
      const avg = (xs) => (xs.length ? pct(xs.reduce((a, b) => a + b, 0) / xs.length) : null)
      res[k] = {
        ...stats(daily),
        avgMonthlyTurnoverPct: pct(turnovers.reduce((a, b) => a + b, 0) / (turnovers.length || 1), 1),
        byYearPct: Object.fromEntries(Object.entries(byYear).map(([y, v]) => [y, pct(v - 1, 1)])),
        monthlyByRegime: { down: { n: regMonths.DOWN.length, avgPct: avg(regMonths.DOWN) }, other: { n: regMonths.OTHER.length, avgPct: avg(regMonths.OTHER) } },
      }
    }
    out.scenarios[sk] = res
  }
  const k0 = kospi.get(tradingDays[startIdx - 1] ?? tradingDays[startIdx]), k1 = kospi.get(tradingDays[endIdx])
  out.kospiTotalPct = k0 && k1 ? pct(k1 / k0 - 1) : null
  const L = out.scenarios.S2.LV30, C = out.scenarios.S2.CAP30
  out.criteria = { mddShallower: fin(L.mddPct) && fin(C.mddPct) && L.mddPct > C.mddPct, calmarHigher: fin(L.calmar) && fin(C.calmar) && L.calmar > C.calmar }
  out.criteria.pass = out.criteria.mddShallower && out.criteria.calmarHigher
  return out
}

function print(r, meta) {
  const log = (s) => process.stdout.write(`${s}\n`)
  const pad = (v, w) => String(v ?? '-').padStart(w)
  log(`저변동성 월간 바구니 · ${r.period.join(' ~ ')} · 교체 ${r.rebalances}회 (raw-ext 결측 판정일 ${r.extMissing}) · KOSPI 단순 ${r.kospiTotalPct}%(배당 제외)`)
  log('종목군 = 시총 상위 200(거래대금 ≥ 10억) · LV30/HV30 = 252일 변동성 하위/상위 30 동일 비중 · CAP30 = 시총 상위 30 시총가중 20% 상한(운영 월간 보유 산식) · EW200 = 200 동일 비중')
  for (const sk of ['S1', 'S2']) {
    log('')
    log(`[${sk}${sk === 'S2' ? ' · 슬리피지 편도 0.05%' : ' · 슬리피지 0'}] 바구니 | 누적% | 연% | 연변동성% | MDD% | Calmar | 월 회전% | 하락장 월 평균%(n) | 그 외 월 평균%(n)`)
    for (const [k, x] of Object.entries(r.scenarios[sk])) {
      log(`  ${k.padEnd(5)} | ${pad(x.totalPct, 8)} | ${pad(x.cagrPct, 6)} | ${pad(x.volPct, 6)} | ${pad(x.mddPct, 7)} | ${pad(x.calmar, 6)} | ${pad(x.avgMonthlyTurnoverPct, 5)} | ${pad(`${x.monthlyByRegime.down.avgPct} (${x.monthlyByRegime.down.n})`, 13)} | ${pad(`${x.monthlyByRegime.other.avgPct} (${x.monthlyByRegime.other.n})`, 13)}`)
    }
  }
  const years = Object.keys(r.scenarios.S2.LV30.byYearPct)
  log('')
  log(`[S2 연도별 %] ${years.map((y) => pad(y, 7)).join('')}`)
  for (const [k, x] of Object.entries(r.scenarios.S2)) log(`  ${k.padEnd(10)} ${years.map((y) => pad(x.byYearPct[y], 7)).join('')}`)
  log('')
  log(`[사전 기준 · S2] LV30 MDD 가 CAP30 보다 얕음 → ${r.criteria.mddShallower ? '충족' : '미충족'} · Calmar 가 CAP30 보다 큼 → ${r.criteria.calmarHigher ? '충족' : '미충족'} · 이 구간 ${r.criteria.pass ? '통과' : '미통과'}(두 구간 모두 통과해야 다음 단계)`)
  log('※ 배당 미반영 · 생존 편향 소량 · 업종 쏠림 미통제. 투자 자문 아님.')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2)
  const opt = (k) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : null)
  const meta = { from: opt('from'), to: opt('to') }
  const r = run({ loadFrom: opt('load-from'), from: meta.from, to: meta.to })
  print(r, meta)
  const out = join(BT_DIR, `lowvol-core${opt('tag') ? `-${opt('tag')}` : ''}.json`)
  writeFileSync(out, `${JSON.stringify({ ...meta, ...r }, null, 2)}\n`)
  process.stdout.write(`→ ${out}\n`)
}
