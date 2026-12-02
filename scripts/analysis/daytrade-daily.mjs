#!/usr/bin/env node
/**
 * 단타 기법 일봉 근사 백테스트 — 갭하락 반등 · 시초가 갭상승 · 정적 VI 돌파 · 낙주 (분석 전용 · 2026-12-02 사용자 요청)
 *
 *     node scripts/analysis/daytrade-daily.mjs [--load-from 20150101] [--from 20160101] [--to 20231031] [--top 10] [--tag x]
 *       호출 0 · KRX 원천(raw/ · close-bet 과 같은 loadPeriod) → <BT_DIR>/daytrade-daily[-tag].json
 *       ⚠️ --load-from·--to 로 원천 구간을 잘라라(떨어진 두 기간을 한 번에 읽으면 시계열이 공백을 건너 이어 붙는다)
 *
 * 변형(사전 고정 · ⛔ 결과를 보고 임계를 고치지 마라 — 바꾸려면 새 변형을 추가하고 둘 다 남긴다):
 *   G1 갭하락 반등   시가 갭 −15% ~ −3% → t 시가 매수 · t 종가 매도(당일 청산)
 *   G2 시초가 갭상승 시가 갭 +3% ~ +10%(정적 VI 아래) → t 시가 매수 · t 종가 매도
 *   V1 정적 VI 돌파  t 고가 ≥ 전일 종가 × 1.10 → 진입가 = max(시가, 전일 종가 × 1.10) · t 종가 매도 · 시가 ≥ +29% 는 제외(이미 상한가 근처)
 *   V2 정적 VI 돌파 · 익일 시가 매도(V1 과 같은 진입 · 하룻밤 보유)
 *   N1 낙주          t 등락률 ≤ −10% 마감 → t 종가 매수 · t+1 시가 매도
 *   공통 유동성: 시가 진입(G1·G2·V1·V2)은 **전일** 거래대금(종가×거래량) ≥ 50억 — 진입 시점에 아는 값만 · N1 은 당일 거래대금 ≥ 50억.
 *   공통 가격: 전일 종가 ≥ MIN_PRICE · 보통주 6자리 · 상품명 제외 · 권리 이벤트 추정(일간 ±31% 초과) 제외.
 * 비용(close-bet-cost.mjs 와 같은 1벌): 수수료 편도 COMMISSION_PCT_DEFAULT · 매도일 기준 연도별 거래세 · S2 = 슬리피지 편도 0.05% 추가.
 * 포트폴리오: 매일 통과 종목 중 진입 시점에 아는 거래대금(시가 진입 = 전일 · N1 = 당일) 상위 --top(기본 10) 동일 비중 · 통과 0 = 현금.
 * 국면: 코스피 **전일** 종가 vs 20일선(시가 진입 시점에 아는 값).
 *
 * 알려진 한계:
 *   - 일봉 근사 — V1 은 +10% 터치 순서·체결을 모른다(그 가격 체결 가정 · 실제로는 VI 단일가 2분 뒤 체결가가 다르다).
 *     G1·G2 는 원 기법(장중 흐름을 보고 진입)이 아니라 시가 즉시 진입이다.
 *   - 당일 청산 변형(G1·G2·V1)은 운영 규칙(당일 강제 청산·새 시장가 매도 경로 금지 — 사용자 판정)과 충돌한다 — 결과가 좋아도 반영은 그 판정을 다시 여는 일이다.
 *   - 체결가 = 시가/종가/트리거가 · 동시호가 잔량·하한가 매수 체결 가능성 미반영.
 * 계약: 매매 경로 아님 · test-gate 미등록 · state/ 쓰기 0 · KIS·KRX 호출 0 · ⛔ 원천·산출물 커밋 금지(KRX 약관 §11②)
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { COMMISSION_PCT_DEFAULT } from '../seed-strategies.mjs'
import { BT_DIR, BT_RAW } from './bt-paths.mjs'
import { costOf, curveStats } from './close-bet-cost.mjs'
import { MIN_PRICE, isProductLike, loadPeriod } from './l-backtest-run.mjs'

const fin = (v) => typeof v === 'number' && Number.isFinite(v)
const JUMP = 0.31
const MIN_VALUE = 5e9
const VI = 0.1
export const SLIP_S2 = 0.05

/**
 * 한 종목·한 날의 매매 → { entry, exit, sellDay, rank } | null. b = t 봉 · p = t-1 봉 · n = t+1 봉(없을 수 있음).
 * rank = 진입 시점에 아는 거래대금(포트폴리오 상위 선택용).
 */
export const VARIANTS = {
  G1: (b, p) => {
    const g = b.open / p.close - 1
    return g >= -0.15 && g <= -0.03 ? { entry: b.open, exit: b.close, sameDay: true, rank: p.close * p.volume } : null
  },
  G2: (b, p) => {
    const g = b.open / p.close - 1
    return g >= 0.03 && g < VI ? { entry: b.open, exit: b.close, sameDay: true, rank: p.close * p.volume } : null
  },
  V1: (b, p) => {
    const trig = p.close * (1 + VI)
    if (!(b.high >= trig) || b.open / p.close - 1 >= 0.29) return null
    return { entry: Math.max(b.open, trig), exit: b.close, sameDay: true, rank: p.close * p.volume }
  },
  V2: (b, p, n) => {
    const trig = p.close * (1 + VI)
    if (!n || !(b.high >= trig) || b.open / p.close - 1 >= 0.29) return null
    return { entry: Math.max(b.open, trig), exit: n.open, sameDay: false, rank: p.close * p.volume }
  },
  N1: (b, p, n) => {
    if (!n || !(b.close / p.close - 1 <= -0.1) || !(b.close * b.volume >= MIN_VALUE)) return null
    return { entry: b.close, exit: n.open, sameDay: false, rank: b.close * b.volume }
  },
}
const OPEN_ENTRY = new Set(['G1', 'G2', 'V1', 'V2'])
const pct = (x, d = 3) => Number((x * 100).toFixed(d))

export function run({ rawDir = BT_RAW, loadFrom = null, from = null, to = null, top = 10, fee = COMMISSION_PCT_DEFAULT } = {}) {
  const { tradingDays, series, byDay, idx } = loadPeriod({ rawDir, loadFrom, to })
  const kIdx = new Map(idx.KOSPI.map((x, i) => [x.date, i]))
  const keys = Object.keys(VARIANTS)
  const acc = Object.fromEntries(keys.map((k) => [k, { trades: [], daily1: [], daily2: [], dailyYear: [] }]))
  const evalDays = []
  let dropped = 0
  for (let di = 1; di < tradingDays.length; di++) {
    const t = tradingDays[di]
    const y = tradingDays[di - 1]
    const n1 = tradingDays[di + 1] ?? null
    if ((from && t < from) || (to && t > to)) continue
    evalDays.push(t)
    const ki = kIdx.get(y)
    const up = ki >= 19 ? idx.KOSPI[ki].close >= idx.KOSPI.slice(ki - 19, ki + 1).reduce((a, x) => a + x.close, 0) / 20 : null
    const picks = Object.fromEntries(keys.map((k) => [k, []]))
    for (const m of ['KOSPI', 'KOSDAQ']) {
      for (const [tk, name] of byDay.get(t)[m]) {
        if (!/^\d{6}$/.test(tk) || isProductLike(name)) continue
        const s = series.get(tk)
        const ti = s?.at.get(t)
        const pi = s?.at.get(y)
        if (ti === undefined || pi === undefined || pi !== ti - 1) continue
        const b = s.bars[ti]
        const p = s.bars[pi]
        if (![b.open, b.high, b.low, b.close, b.volume, p.close, p.volume].every(fin) || p.close < MIN_PRICE || b.open <= 0) continue
        if (Math.abs(b.open / p.close - 1) > JUMP || Math.abs(b.close / p.close - 1) > JUMP) {
          dropped++
          continue
        }
        const ni = n1 ? s.at.get(n1) : undefined
        const nb = ni !== undefined && ni === ti + 1 ? s.bars[ni] : null
        if (nb && (!fin(nb.open) || nb.open <= 0 || Math.abs(nb.open / b.close - 1) > JUMP)) {
          dropped++
          continue
        }
        for (const k of keys) {
          if (OPEN_ENTRY.has(k) && !(p.close * p.volume >= MIN_VALUE)) continue
          const tr = VARIANTS[k](b, p, nb)
          if (!tr || !(tr.entry > 0) || !(tr.exit > 0)) continue
          const sellDay = tr.sameDay ? t : n1
          const r = tr.exit / tr.entry - 1
          picks[k].push({ r, rank: tr.rank, c1: costOf(sellDay, fee, 0), c2: costOf(sellDay, fee, SLIP_S2), year: t.slice(0, 4), up })
        }
      }
    }
    for (const k of keys) {
      const a = acc[k]
      a.dailyYear.push(t.slice(0, 4))
      const list = picks[k]
      a.trades.push(...list)
      if (!list.length) {
        a.daily1.push(null)
        a.daily2.push(null)
        continue
      }
      const port = [...list].sort((x, z) => z.rank - x.rank).slice(0, top)
      a.daily1.push(port.reduce((s, x) => s + x.r - x.c1, 0) / port.length)
      a.daily2.push(port.reduce((s, x) => s + x.r - x.c2, 0) / port.length)
    }
  }

  const out = { days: evalDays.length, top, fee, dropped, variants: {} }
  for (const k of keys) {
    const a = acc[k]
    const T = a.trades
    const n = T.length
    const mean = (f) => (n ? T.reduce((s, x) => s + f(x), 0) / n : null)
    const sorted = T.map((x) => x.r).sort((x, z) => x - z)
    const years = {}
    for (const x of T) (years[x.year] ??= []).push(x.r - x.c1)
    const byYearCurve = {}
    for (const yr of new Set(a.dailyYear)) byYearCurve[yr] = curveStats(a.daily1.filter((_, i) => a.dailyYear[i] === yr)).totalPct
    const reg = (u) => {
      const xs = T.filter((x) => x.up === u)
      return xs.length ? { n: xs.length, meanNet1: pct(xs.reduce((s, x) => s + x.r - x.c1, 0) / xs.length) } : { n: 0 }
    }
    out.variants[k] = {
      n,
      tradeDays: a.daily1.filter((x) => x !== null).length,
      winRateGross: n ? pct(T.filter((x) => x.r > 0).length / n, 1) : null,
      meanGross: n ? pct(mean((x) => x.r)) : null,
      meanNet1: n ? pct(mean((x) => x.r - x.c1)) : null,
      meanNet2: n ? pct(mean((x) => x.r - x.c2)) : null,
      worst: n ? pct(sorted[0], 2) : null,
      le5pct: n ? pct(T.filter((x) => x.r <= -0.05).length / n, 2) : null,
      curveS1: curveStats(a.daily1),
      curveS2: curveStats(a.daily2),
      byYearMeanNet1: Object.fromEntries(Object.entries(years).map(([yr, xs]) => [yr, pct(xs.reduce((s, v) => s + v, 0) / xs.length)])),
      byYearCurveS1: byYearCurve,
      regime: { up: reg(true), down: reg(false) },
    }
  }
  return out
}

const LABEL = { G1: '갭하락 반등(시가→종가)', G2: '시초가 갭상승(시가→종가)', V1: '정적VI 돌파(→종가)', V2: '정적VI 돌파(→익일 시가)', N1: '낙주(종가→익일 시가)' }

function print(r) {
  const log = (s) => process.stdout.write(`${s}\n`)
  const pad = (v, w) => String(v ?? '-').padStart(w)
  log(`평가 거래일 ${r.days} · 권리 이벤트 추정 제외 ${r.dropped} · 포트폴리오 = 매일 상위 ${r.top} 동일 비중 · 수수료 편도 ${r.fee}% · 거래세 = 매도일 연도별 표`)
  log('')
  log('[건당] 변형                     |     건수 | 거래일 | 승률% | 평균(총)% | 순 S1% | 순 S2% | 최악% | ≤−5%(%)')
  for (const [k, v] of Object.entries(r.variants)) {
    if (!v.n) {
      log(`  ${k} ${LABEL[k].padEnd(22)} | 0건`)
      continue
    }
    log(`  ${k} ${LABEL[k].padEnd(22)} | ${pad(v.n, 8)} | ${pad(v.tradeDays, 6)} | ${pad(v.winRateGross, 5)} | ${pad(v.meanGross, 8)} | ${pad(v.meanNet1, 6)} | ${pad(v.meanNet2, 6)} | ${pad(v.worst, 6)} | ${pad(v.le5pct, 6)}`)
  }
  log('')
  log('[곡선] 변형 | S1 누적% / 연% / MDD% / 최장 수면(일) | S2 누적% / 연% / MDD%')
  for (const [k, v] of Object.entries(r.variants)) {
    if (!v.n) continue
    const a = v.curveS1, b = v.curveS2
    log(`  ${k} | ${a.totalPct} / ${a.cagrPct} / ${a.mddPct} / ${a.longestUnderwaterDays} | ${b.totalPct} / ${b.cagrPct} / ${b.mddPct}`)
  }
  const years = [...new Set(Object.values(r.variants).flatMap((v) => Object.keys(v.byYearMeanNet1 ?? {})))].sort()
  log('')
  log(`[연도별] 칸 = 건당 순 S1% / 그해 곡선 S1 누적%`)
  log(`  변형 | ${years.map((y) => pad(y, 16)).join(' | ')}`)
  for (const [k, v] of Object.entries(r.variants)) {
    if (!v.n) continue
    log(`  ${k}   | ${years.map((y) => pad(v.byYearMeanNet1[y] !== undefined ? `${v.byYearMeanNet1[y]} / ${v.byYearCurveS1[y]}%` : '-', 16)).join(' | ')}`)
  }
  log('')
  log('[국면별] 코스피 전일 종가 vs 20일선 — 칸 = 건수 · 건당 순 S1%')
  for (const [k, v] of Object.entries(r.variants)) {
    if (!v.n) continue
    const f = (x) => (x.n ? `${x.n} · ${x.meanNet1}` : '-')
    log(`  ${k} | 위 ${f(v.regime.up)} | 아래 ${f(v.regime.down)}`)
  }
  log('')
  log('※ 일봉 근사(진입 순서·VI 단일가 체결 미반영) · 체결가 = 시가/종가/트리거가 · 당일 청산 변형은 운영 규칙과 충돌. 투자 자문 아님.')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2)
  const opt = (k) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : null)
  const top = Number(opt('top') ?? 10)
  if (!(Number.isInteger(top) && top > 0)) throw new Error('--top 은 양의 정수')
  const r = run({ loadFrom: opt('load-from'), from: opt('from'), to: opt('to'), top })
  print(r)
  const out = join(BT_DIR, `daytrade-daily${opt('tag') ? `-${opt('tag')}` : ''}.json`)
  writeFileSync(out, `${JSON.stringify(r, null, 2)}\n`)
  process.stdout.write(`→ ${out}\n`)
}
