#!/usr/bin/env node
/**
 * 종가매매 비용·규모 민감도 — 실제 거래세(연도별)·수수료·슬리피지 × 하루 최대 종목 수 (분석 전용 · 2026-12-01 사용자 요청)
 *
 *     node scripts/analysis/close-bet-cost.mjs [--variant H] [--load-from 20150101] [--from 20160101] [--to …] [--fee 0.0140527] [--slip 0] [--sleeve 20] [--tag x]
 *       호출 0 · KRX 원천(close-bet.mjs 와 같은 판정) → <BT_DIR>/close-bet-cost[-tag].json
 *
 * 매매: 1단계와 같다 — t 종가 매수 → t+1 시가 매도(2단계 분봉에서 이 조합이 최선 · 15:19 재판정 통과율 92.5%).
 * 비용(건당 · 매수·매도 금액 대비):
 *   수수료 매수·매도 각 fee% (기본 = seed-strategies COMMISSION_PCT_DEFAULT · GUI 설정값과 같은 원천)
 *   거래세+농특세 매도 tax% — **매도일(t+1) 기준 연도별 표**(SELL_TAX_TABLE · 두 시장 합계 같음)
 *   슬리피지 매수·매도 각 slip% — 동시호가 단일가 체결이라 0 이 기준이지만 시나리오로 0.05·0.10 을 함께 본다
 * 시나리오: S0 세금만 · S1 세금+수수료 · S2 S1+슬리피지 0.05%×2 · S3 S1+슬리피지 0.10%×2 · (--fee/--slip 주면 S4 사용자값)
 * 규모: 하루 최대 N 종목(거래대금 상위) N ∈ {1,3,5,10,전부} · 동일 비중 · 통과 0 인 날 = 현금
 *   계좌 단위: 이 전략에 계좌의 --sleeve %(기본 20)를 배정하고 매일 그 비율로 맞춘다고 가정한 누적·MDD 도 함께
 *
 * 알려진 한계: close-bet.mjs 와 같다(확정 일봉 판정 · 분배·권리락 ±31% 제외 · 체결가 = 종가/시가) +
 *   거래세 표의 2016~2025 구간은 공개 자료 기준(아래 출처) — ⚠️ 법령 원문 미대조. 시장별 합계가 다른 해가 있으면 표를 시장별로 나눠야 한다.
 *   체결 가능 수량(동시호가 잔량)·호가 단위는 보지 않는다.
 * 계약: 매매 경로 아님 · test-gate 미등록 · state/ 쓰기 0 · 호출 0 · ⛔ 원천·산출물 커밋 금지
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { COMMISSION_PCT_DEFAULT } from '../seed-strategies.mjs'
import { BT_DIR } from './bt-paths.mjs'
import { VARIANTS, loadPeerMaps, run as runDaily } from './close-bet.mjs'

/**
 * 매도 거래세+농특세 합계(%) — 매도일 기준 · 적용일 오름차순.
 * 2026: 세정일보(taxtimes.co.kr no=272624) · 2022~2025: 공개 자료 표(wikidocs Insight_Lab) · 2016~2021: 증권거래세법 시행령 개정 이력(일반 공개 자료).
 * ⚠️ 법령 원문 미대조 — 운영 표(tradeCosts.ts SELL_TAX_TABLE)는 2026 구간만 둔다(이 표는 분석 전용 사본이 아니라 과거 구간 확장이다).
 */
export const SELL_TAX_HISTORY = [
  { from: '20000101', pct: 0.3 },
  { from: '20190603', pct: 0.25 },
  { from: '20210101', pct: 0.23 },
  { from: '20230101', pct: 0.2 },
  { from: '20240101', pct: 0.18 },
  { from: '20250101', pct: 0.15 },
  { from: '20260101', pct: 0.2 },
]
export const sellTaxPct = (ymd) => SELL_TAX_HISTORY.filter((x) => x.from <= ymd).at(-1).pct

export const SIZES = [1, 3, 5, 10, Infinity]
const pct = (x, d = 3) => Number((x * 100).toFixed(d))

/** 건당 비용(분수) — fee·slip 은 편도 %, 세금은 매도일 표. */
export const costOf = (sellDay, fee, slip) => (2 * fee + sellTaxPct(sellDay) + 2 * slip) / 100

/** 일별 수익률(null = 현금) → 누적·CAGR·MDD·최장 수면 아래(거래일)·최악일. */
export function curveStats(daily) {
  let eq = 1, peak = 1, mdd = 0, under = 0, longest = 0, worst = 0
  for (const r of daily) {
    if (r !== null) {
      eq *= 1 + r
      worst = Math.min(worst, r)
    }
    if (eq >= peak) {
      peak = eq
      under = 0
    } else longest = Math.max(longest, ++under)
    mdd = Math.min(mdd, eq / peak - 1)
  }
  const years = daily.length / 252
  return { totalPct: pct(eq - 1, 2), cagrPct: years > 0 ? pct(eq ** (1 / years) - 1, 2) : null, mddPct: pct(mdd, 2), longestUnderwaterDays: longest, worstDayPct: pct(worst, 2) }
}

export function analyze({ picks, days, fee, slip, sleeve, custom }) {
  const scen = [
    { key: 'S0', label: '세금만', fee: 0, slip: 0 },
    { key: 'S1', label: '세금+수수료', fee, slip: 0 },
    { key: 'S2', label: 'S1+슬리피지0.05%', fee, slip: 0.05 },
    { key: 'S3', label: 'S1+슬리피지0.10%', fee, slip: 0.1 },
    ...(custom ? [{ key: 'S4', label: `사용자(수수료${custom.fee}%·슬리피지${custom.slip}%)`, fee: custom.fee, slip: custom.slip }] : []),
  ]
  const byDay = new Map()
  for (const p of picks) {
    const r = p.nextOpen / p.close - 1
    if (!Number.isFinite(r)) continue
    const list = byDay.get(p.day) ?? []
    list.push({ ...p, r }) // picks 는 그날 거래대금 내림차순으로 들어온다(close-bet.mjs collect)
    byDay.set(p.day, list)
  }
  const all = [...byDay.values()].flat()
  const gross = all.reduce((a, x) => a + x.r, 0) / (all.length || 1)

  const perTrade = {}
  for (const s of scen) {
    const nets = all.map((x) => x.r - costOf(x.next, s.fee, s.slip))
    const years = {}
    for (let i = 0; i < all.length; i++) (years[all[i].day.slice(0, 4)] ??= []).push(nets[i])
    perTrade[s.key] = {
      label: s.label,
      n: all.length,
      meanGross: pct(gross),
      meanCost: pct(all.reduce((a, x) => a + costOf(x.next, s.fee, s.slip), 0) / (all.length || 1)),
      meanNet: pct(nets.reduce((a, b) => a + b, 0) / (nets.length || 1)),
      winRateNet: pct(nets.filter((r) => r > 0).length / (nets.length || 1), 1),
      byYear: Object.fromEntries(Object.entries(years).map(([y, xs]) => [y, pct(xs.reduce((a, b) => a + b, 0) / xs.length)])),
    }
  }

  const sizing = {}
  for (const s of scen.filter((x) => x.key !== 'S0')) {
    sizing[s.key] = {}
    for (const N of SIZES) {
      const daily = []
      const yearDaily = {}
      let traded = 0, held = 0
      for (const d of days) {
        const list = byDay.get(d)
        let r = null
        if (list?.length) {
          const port = list.slice(0, N)
          r = port.reduce((a, x) => a + x.r - costOf(x.next, s.fee, s.slip), 0) / port.length
          traded++
          held += port.length
        }
        daily.push(r)
        ;(yearDaily[d.slice(0, 4)] ??= []).push(r)
      }
      sizing[s.key][N === Infinity ? 'all' : N] = {
        ...curveStats(daily),
        tradedDaysPct: pct(traded / (days.length || 1), 1),
        avgHeld: traded ? Number((held / traded).toFixed(2)) : 0,
        sleeve: { pct: sleeve, ...curveStats(daily.map((r) => (r === null ? null : (r * sleeve) / 100))) },
        byYearTotalPct: Object.fromEntries(Object.entries(yearDaily).map(([y, xs]) => [y, curveStats(xs).totalPct])),
      }
    }
  }
  return { scenarios: scen, perTrade, sizing, breakEvenRoundTripPct: pct(gross) }
}

function print(res, meta) {
  const log = (s) => process.stdout.write(`${s}\n`)
  const pad = (v, n) => String(v ?? '-').padStart(n)
  log(`변형 ${meta.variant} · ${meta.from ?? '처음'}~${meta.to ?? '끝'} · 평가 거래일 ${meta.days} · 수수료 편도 ${meta.fee}% · 거래세 = 매도일 연도별 표`)
  log(`손익분기 왕복 비용 = 건당 평균(총) ${res.breakEvenRoundTripPct}% — 실제 왕복 비용이 이보다 크면 평균적으로 손실`)
  log('')
  log('[건당] 시나리오 | 평균(총)% | 평균 비용% | 평균(순)% | 순 승률%')
  for (const s of res.scenarios) {
    const x = res.perTrade[s.key]
    log(`  ${s.key} ${x.label.padEnd(18)} | ${pad(x.meanGross, 7)} | ${pad(x.meanCost, 8)} | ${pad(x.meanNet, 8)} | ${pad(x.winRateNet, 6)}`)
  }
  const years = Object.keys(res.perTrade.S1.byYear)
  log('')
  log(`[건당 · 연도별 평균(순)%] ${years.map((y) => pad(y, 7)).join(' ')}`)
  for (const s of res.scenarios) log(`  ${s.key.padEnd(23)} ${years.map((y) => pad(res.perTrade[s.key].byYear[y], 7)).join(' ')}`)
  for (const key of ['S1', 'S2']) {
    log('')
    log(`[규모 · ${key} ${res.perTrade[key].label}] 하루 최대 N 종목 · 전략 몫 100% 기준 / 계좌 ${meta.sleeve}% 배정 기준`)
    log('  N   | 누적%      | 연%    | MDD%    | 최장 수면(일) | 최악일% | 거래일% | 평균 보유 | 계좌 누적% / MDD%')
    for (const [N, x] of Object.entries(res.sizing[key])) {
      log(`  ${pad(N === 'all' ? '전부' : N, 3)} | ${pad(x.totalPct, 10)} | ${pad(x.cagrPct, 6)} | ${pad(x.mddPct, 7)} | ${pad(x.longestUnderwaterDays, 12)} | ${pad(x.worstDayPct, 7)} | ${pad(x.tradedDaysPct, 6)} | ${pad(x.avgHeld, 8)} | ${x.sleeve.totalPct} / ${x.sleeve.mddPct}`)
    }
    log(`  연도별 누적%(N=5 · N=전부): ${Object.keys(res.sizing[key][5].byYearTotalPct).map((y) => `${y} ${res.sizing[key][5].byYearTotalPct[y]}·${res.sizing[key].all.byYearTotalPct[y]}`).join(' | ')}`)
  }
  log('')
  log('※ 확정 일봉 판정·체결가 = 종가/시가 가정 · 거래세 2016~2025 구간 법령 원문 미대조. 투자 자문 아님.')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2)
  const opt = (k) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : null)
  const variant = opt('variant') ?? 'H'
  if (!VARIANTS[variant]) throw new Error(`알 수 없는 변형: ${variant}`)
  const fee = opt('fee') !== null ? Number(opt('fee')) : COMMISSION_PCT_DEFAULT
  const custom = opt('fee') !== null || opt('slip') !== null ? { fee, slip: Number(opt('slip') ?? 0) } : null
  const sleeve = Number(opt('sleeve') ?? 20)
  if (![fee, sleeve, custom?.slip ?? 0].every((v) => Number.isFinite(v) && v >= 0) || sleeve > 100) throw new Error('--fee·--slip·--sleeve 는 0 이상 숫자(--sleeve ≤ 100)')
  const meta = { variant, from: opt('from'), to: opt('to'), fee, sleeve }
  const r = runDaily({ loadFrom: opt('load-from'), from: meta.from, to: meta.to, top: Infinity, collect: variant, peers: await loadPeerMaps() })
  // 평가 거래일 목록 — picks 가 없는 날도 현금 일로 세야 CAGR·MDD 가 맞다
  meta.days = r.days
  const days = r.evalDays
  const res = analyze({ picks: r.picks, days, fee, slip: 0, sleeve, custom })
  print(res, meta)
  const out = join(BT_DIR, `close-bet-cost${opt('tag') ? `-${opt('tag')}` : ''}.json`)
  writeFileSync(out, `${JSON.stringify({ ...meta, ...res }, null, 2)}\n`)
  process.stdout.write(`→ ${out}\n`)
}
