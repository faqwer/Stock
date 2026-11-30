#!/usr/bin/env node
/**
 * 종가매매(종가배팅) 1단계 — 일봉 백테스트: t 종가 매수 → t+1 시가 매도 (분석 전용 · 2026-11-30 사용자 요청)
 *
 *     node scripts/analysis/close-bet.mjs [--load-from 20231101] [--from 20231201] [--to 20261127] [--top 5] [--tag x]
 *       호출 0 · KRX 원천(`bt-paths` 의 raw/ · `l-backtest.mjs --fetch` 가 받은 것) → <BT_DIR>/close-bet[-tag].json
 *       ⚠️ --load-from·--to 로 원천 구간을 잘라라 — 떨어진 두 기간을 한 번에 읽으면 시계열이 공백을 건너 이어 붙는다(l-backtest 와 같은 주의)
 *
 * 무엇을 재나:
 *   거래일 t 마다 KRX 전 종목(보통주 6자리 · 상품명 제외 · 종가 ≥ MIN_PRICE)에서 아래 **사전 고정 변형**의 조건을 t 일봉으로 판정하고,
 *   통과 종목을 t 종가에 사서 t+1 시가에 판 수익률을 센다(대조: t+1 종가 매도).
 *   변형(⛔ 결과를 보고 임계를 고치지 마라 — 고치면 과최적화다. 바꾸려면 새 변형을 **추가**하고 둘 다 남긴다):
 *     A  전체 종목(대조군)
 *     B  거래대금 상위 30/시장(종가×거래량 근사)
 *     C  B + 등락률 +3% ~ +15%
 *     D  C + 종가 위치 ≥ 0.8 (고가 근처 마감 = 장 막판까지 매수세)
 *     E  D + 20일 신고가 종가(t 종가 > t-20..t-1 최고가)
 *     F  D + 거래량 ≥ 20일 평균의 2배
 *     G  E ∩ F
 *     H  C + 윗꼬리 ≥ 40% (반대 검증 — 막판에 밀린 종목)
 *   포트폴리오 곡선: 매일 통과 종목 중 거래대금 상위 --top(기본 5)개 동일 비중 · 하루 보유 · 복리 · 왕복 비용 차감.
 *
 * 알려진 한계(결과와 함께 적는다):
 *   - **가벼운 미래 참조** — 조건을 t 의 확정 일봉(종가·고가·거래량)으로 판정한다. 실제로는 15:20 전 값으로 판정하고 동시호가에 산다.
 *     종가 위치·등락률은 동시호가에서 움직일 수 있어 결과가 실제보다 좋게 나올 수 있다.
 *   - 체결가 = 종가 가정(동시호가 슬리피지 0) · 매도 = 시가 가정(시초가 동시호가 체결).
 *   - 거래대금 = 종가×거래량 근사(KRX raw 에 거래대금 열이 없다).
 *   - 장중 수급(외국인·기관)·체결강도·미국장은 원천이 없어 재현하지 않는다.
 *   - KRX 비수정주가 — t→t+1 시가 변동 ±31% 초과·t+1 봉 없음(거래정지)은 버린다(건수를 따로 센다).
 *   - 비용: 왕복 0.25%·0.35% 두 가정(다른 분석 스크립트와 같은 값) — 수수료·거래세 실제 요율은 계좌마다 다르다.
 *
 * ── 계약 (l-backtest 계열과 같은 결) ──────────────────────────────────────
 *  1. 매매 경로가 아니다(엔진 판정 import 0) · 2. `test-gate` 미등록 · 3. `state/` 쓰기 0 — 산출물은 원천 폴더 아래 JSON 1개
 *  4. KIS·KRX 호출 0 · 5. ⛔ 원천·산출물 커밋·업로드 금지(KRX 약관 §11②) — 문서엔 집계만
 * ──────────────────────────────────────────────────────────────────────────
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { BT_DIR, BT_RAW } from './bt-paths.mjs'
import { MIN_PRICE, isProductLike, loadPeriod } from './l-backtest-run.mjs'

const fin = (v) => typeof v === 'number' && Number.isFinite(v)
const JUMP = 0.31
const POOL_N = 30
export const COSTS = [0.0025, 0.0035]

/** t 일봉 특징량. 필요한 과거 봉(20)이 없으면 null. */
export function features(s, ti) {
  if (ti < 20) return null
  const b = s.bars[ti]
  const p = s.bars[ti - 1]
  const { open: o, high: h, low: l, close: c, volume: v } = b
  if (![o, h, l, c, v, p.close].every(fin) || p.close <= 0 || o <= 0) return null
  const range = h - l
  let hi20 = -Infinity
  let vsum = 0
  for (let k = ti - 20; k < ti; k++) {
    hi20 = Math.max(hi20, s.bars[k].high)
    vsum += s.bars[k].volume
  }
  return {
    chg: c / p.close - 1,
    closeLoc: range > 0 ? (c - l) / range : null, // 상한가 등 H=L 은 null(조건 불통과)
    upperWick: range > 0 ? (h - Math.max(o, c)) / range : null,
    newHigh20: c > hi20,
    volRatio: vsum > 0 ? v / (vsum / 20) : null,
    value: c * v,
  }
}

const inChg = (f) => f.chg >= 0.03 && f.chg <= 0.15
const D = (f) => f.top && inChg(f) && f.closeLoc !== null && f.closeLoc >= 0.8
const F = (f) => D(f) && f.volRatio !== null && f.volRatio >= 2
export const VARIANTS = {
  A: () => true,
  B: (f) => f.top,
  C: (f) => f.top && inChg(f),
  D,
  E: (f) => D(f) && f.newHigh20,
  F,
  G: (f) => F(f) && f.newHigh20,
  H: (f) => f.top && inChg(f) && f.upperWick !== null && f.upperWick >= 0.4,
}

/** 수익률 배열 → 요약. */
function summarize(rets) {
  const n = rets.length
  if (!n) return { n: 0 }
  const sorted = [...rets].sort((a, b) => a - b)
  const mean = rets.reduce((a, b) => a + b, 0) / n
  const pct = (x) => Number((x * 100).toFixed(3))
  const out = { n, winRate: pct(rets.filter((r) => r > 0).length / n), meanGross: pct(mean), median: pct(sorted[Math.floor(n / 2)]) }
  for (const c of COSTS) out[`meanNet${c * 1e4}bp`] = pct(mean - c)
  return out
}

/** 일별 포트폴리오 수익률 → 복리·MDD. */
function curve(daily, cost) {
  let eq = 1
  let peak = 1
  let mdd = 0
  for (const r of daily) {
    if (r === null) continue // 통과 0 인 날 = 현금(비용 0)
    eq *= 1 + r - cost
    peak = Math.max(peak, eq)
    mdd = Math.min(mdd, eq / peak - 1)
  }
  return { totalPct: Number(((eq - 1) * 100).toFixed(2)), mddPct: Number((mdd * 100).toFixed(2)) }
}

export function run({ rawDir = BT_RAW, loadFrom = null, from = null, to = null, top = 5, collect = null } = {}) {
  const { tradingDays, series, byDay, idx } = loadPeriod({ rawDir, loadFrom, to })
  const kIdx = new Map(idx.KOSPI.map((x, i) => [x.date, i]))
  const keys = Object.keys(VARIANTS)
  const acc = Object.fromEntries(keys.map((k) => [k, { open: [], close: [], gapUp: 0, byYear: {}, byTrend: { up: [], down: [] }, daily: [], tradeDays: 0 }]))
  const picksOut = [] // collect 변형의 일별 포트폴리오 종목(2단계 분봉 대상)
  let dropped = { jump: 0, halted: 0 }
  let days = 0

  for (let di = 0; di + 1 < tradingDays.length; di++) {
    const t = tradingDays[di]
    const n1 = tradingDays[di + 1]
    if ((from && t < from) || (to && t > to)) continue
    days++
    // 지수 추세(대조용 구분): KOSPI t 종가 vs 20일 평균
    const ki = kIdx.get(t)
    let trend = null
    if (ki >= 19) {
      const m20 = idx.KOSPI.slice(ki - 19, ki + 1).reduce((a, x) => a + x.close, 0) / 20
      trend = idx.KOSPI[ki].close >= m20 ? 'up' : 'down'
    }
    const cands = []
    for (const m of ['KOSPI', 'KOSDAQ']) {
      const rows = byDay.get(t)[m].filter(([tk, name, , , , c, v]) => /^\d{6}$/.test(tk) && !isProductLike(name) && fin(c) && c >= MIN_PRICE && fin(v) && v > 0)
      const topSet = new Set([...rows].sort((a, b) => b[5] * b[6] - a[5] * a[6]).slice(0, POOL_N).map((r) => r[0]))
      for (const [tk] of rows) {
        const s = series.get(tk)
        const ti = s?.at.get(t)
        if (ti === undefined) continue
        const f = features(s, ti)
        if (!f) continue
        const ni = s.at.get(n1)
        if (ni === undefined) {
          dropped.halted++
          continue
        }
        const c = s.bars[ti].close
        const nb = s.bars[ni]
        if (!fin(nb.open) || nb.open <= 0 || Math.abs(nb.open / c - 1) > JUMP || Math.abs(nb.close / c - 1) > JUMP) {
          dropped.jump++
          continue
        }
        cands.push({ ...f, ticker: tk, close: c, nextOpen: nb.open, top: topSet.has(tk), rOpen: nb.open / c - 1, rClose: nb.close / c - 1 })
      }
    }
    for (const k of keys) {
      const picks = cands.filter(VARIANTS[k])
      const a = acc[k]
      if (!picks.length) {
        a.daily.push(null)
        continue
      }
      a.tradeDays++
      const y = t.slice(0, 4)
      for (const p of picks) {
        a.open.push(p.rOpen)
        a.close.push(p.rClose)
        if (p.rOpen > 0) a.gapUp++
        ;(a.byYear[y] ??= []).push(p.rOpen)
        if (trend) a.byTrend[trend].push(p.rOpen)
      }
      const port = [...picks].sort((x, z) => z.value - x.value).slice(0, top)
      a.daily.push(port.reduce((s, p) => s + p.rOpen, 0) / port.length)
      if (k === collect) for (const p of port) picksOut.push({ day: t, next: n1, ticker: p.ticker, close: p.close, nextOpen: p.nextOpen })
    }
  }

  const result = { days, top, dropped, variants: {}, ...(collect ? { picks: picksOut } : {}) }
  for (const k of keys) {
    const a = acc[k]
    const curves = Object.fromEntries(COSTS.map((c) => [`${c * 1e4}bp`, curve(a.daily, c)]))
    result.variants[k] = {
      exitNextOpen: summarize(a.open),
      exitNextClose: summarize(a.close),
      gapUpRate: a.open.length ? Number(((a.gapUp / a.open.length) * 100).toFixed(2)) : null,
      tradeDays: a.tradeDays,
      portfolioTop: curves,
      byYear: Object.fromEntries(Object.entries(a.byYear).map(([y, r]) => [y, summarize(r)])),
      byKospiTrend: { up: summarize(a.byTrend.up), down: summarize(a.byTrend.down) },
    }
  }
  return result
}

function print(r) {
  const log = (s) => process.stdout.write(`${s}\n`)
  log(`평가 거래일 ${r.days} · 제외(거래정지 ${r.dropped.halted} · ±31% ${r.dropped.jump}) · 포트폴리오 = 매일 거래대금 상위 ${r.top}`)
  log('변형 |     건수 | 거래일 | 승률% | 평균(총)% | 순0.25% | 순0.35% | 갭상승% | 익일종가매도 평균% | 곡선0.25% 누적/MDD')
  for (const [k, v] of Object.entries(r.variants)) {
    const o = v.exitNextOpen
    if (!o.n) {
      log(`  ${k}  | 0건`)
      continue
    }
    const c = v.portfolioTop['25bp']
    log(`  ${k}  | ${String(o.n).padStart(8)} | ${String(v.tradeDays).padStart(6)} | ${String(o.winRate).padStart(5)} | ${String(o.meanGross).padStart(8)} | ${String(o.meanNet25bp).padStart(7)} | ${String(o.meanNet35bp).padStart(7)} | ${String(v.gapUpRate).padStart(6)} | ${String(v.exitNextClose.meanGross).padStart(8)} | ${c.totalPct}% / ${c.mddPct}%`)
  }
  log('※ 미래 참조(확정 일봉 판정)·동시호가 슬리피지 0 가정 — 실제보다 좋게 나올 수 있다. 투자 자문 아님.')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (name) => {
    const i = process.argv.indexOf(name)
    return i > 0 ? process.argv[i + 1] : null
  }
  const tag = arg('--tag')
  const r = run({ loadFrom: arg('--load-from'), from: arg('--from'), to: arg('--to'), top: Number(arg('--top') ?? 5) })
  print(r)
  const out = join(BT_DIR, `close-bet${tag ? `-${tag}` : ''}.json`)
  writeFileSync(out, `${JSON.stringify(r, null, 2)}\n`)
  process.stdout.write(`→ ${out}\n`)
}
