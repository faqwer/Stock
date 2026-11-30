#!/usr/bin/env node
/**
 * 후보 `EO` — 하락장 판정일 인버스 ETF 보유 (분석 전용 · 사전 고정 스펙 `26ee9c3`
 * docs/archive/WORK-2026-11-30-eo-inverse-etf-downtrend-spec.md) — **운영규칙 4(레버리지·인버스 금지)는 그대로다.**
 *
 *     node scripts/analysis/eo-inverse.mjs            # KIS·KRX 호출 0 · 점검 4종 → P1·P2 판정 → <보관처>/eo-inverse.json
 *     node scripts/analysis/eo-inverse.mjs --unseal   # P1·P2 EDGE 변형만 봉인 S(2011~15) 단 1회
 *
 * 재사용(⛔ 사본 금지): ETF 원천·분배락 보정(개정 2)·시뮬레이터 = `en-etf.mjs` · 국면 = `l-backtest-run.mjs::indexIndicators`·`regimeFor`.
 * 스펙 해석(구현 시 확정 · 결과 전에 기록):
 *  ⓘ 날 t 의 국면 = t 이전 거래일까지의 지수 종가로 판정(운영 장전과 같다) · 지수 원천 = `raw/IDX_KOSPI-*`·`IDX_KOSDAQ-*`(없는 날은 건너뛴다).
 *  ⓘ 목표는 **국면 라벨이 바뀌는 날(과 기간 첫날)에만** 낸다 — 같은 비중의 매일 재조정(미세 거래·비용)을 만들지 않는다(점검 4 항등의 전제).
 *  ⓘ `bear-10` 은 `regimeFor` 의 기존 모드 — 호출부가 `ind.kospiCloses`(t−1 까지 KOSPI 종가 오름차순)를 싣는다.
 *  ⓘ **수정 1(2026-11-30 · 1차 실행 결과가 결함으로 판명 · 사용자 보고):** 분배락 보정이 인버스에도 적용돼 상승일마다 가격을 부풀렸다
 *     (연 +136~+558% · 승률 95~100%). `en-etf.mjs::adjust` 가 NAV↔기초지수 상관 ≤ 0.5 인 ETF 를 보정하지 않게 고치고,
 *     점검 2 는 **보정 후 시계열**(simulate 가 매매하는 값)로 재고 **연 누적 추종 ±5%p** 를 더한다 — 하루 중앙값만으로는
 *     같은 결함이 통과했다(보정을 강제로 켠 주입 실험 · 중앙 0.014%p). 연 누적 조건은 그 주입을 ❌ 로 잡는다.
 *  ⓘ 세금 = `simulate` 의 taxRates(114800 → 15.4% · 전량 매도 시 이익분 · 손실 상계 없음). 거래당 순 = 비용 전 − 왕복 비용 − 이익이면 × 15.4%.
 * ⛔ 결과를 보고 국면 모드·비중·기간을 바꾸지 마라. ⛔ test-gate 미등록 · 원천 커밋 금지(DN §13).
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { BT_DIR, BT_RAW } from './bt-paths.mjs'
import { loadEtf, simulate } from './en-etf.mjs'
import { indexIndicators, regimeFor } from './l-backtest-run.mjs'

const OUT = join(BT_DIR, 'eo-inverse.json')
const INV = '114800'
const LONG = '069500'
const COST = 0.001
const TAX = 0.154
const TAXES = new Map([[INV, TAX]])
const PERIODS = { P1: ['20160101', '20191231'], P2: ['20200101', '99991231'] }
const SEAL = ['20110101', '20151231']
const JUMP = 0.31

const fin = (v) => typeof v === 'number' && Number.isFinite(v)
const log = (s = '') => process.stdout.write(`${s}\n`)
const pct = (x, d = 2) => (fin(x) ? `${x >= 0 ? '+' : ''}${(x * 100).toFixed(d)}%` : '-')
const median = (a) => {
  const s = [...a].sort((x, y) => x - y)
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null
}
const readIdx = (name, d) => {
  const p = join(BT_RAW, `IDX_${name}-${d}.json`)
  if (!existsSync(p)) return null
  try {
    const j = JSON.parse(readFileSync(p, 'utf8'))
    return fin(j?.close) && j.close > 0 ? j.close : null
  } catch {
    return null
  }
}

/** ETF 거래일마다 그날 장전 국면(전 거래일까지 지수). 반환: 라벨 배열(ctx.days 와 같은 길이 · 미상 = null). */
function regimes(ctx, mode) {
  const ks = []
  const qs = []
  const out = new Array(ctx.days.length).fill(null)
  const st = {}
  ctx.days.forEach((d, i) => {
    if (ks.length >= 61 && qs.length >= 61) {
      const ind = { KOSPI: indexIndicators(ks), KOSDAQ: indexIndicators(qs), kospiCloses: ks.slice() }
      const r = regimeFor(mode, ind, st)
      out[i] = r.ok ? r.regime : null
    }
    const k = readIdx('KOSPI', d)
    const q = readIdx('KOSDAQ', d)
    if (fin(k) && fin(q)) {
      ks.push(k)
      qs.push(q)
    }
  })
  return out
}

/** 라벨이 바뀌는 날(과 기간 첫날)에만 목표를 낸다. map(label) → Map(code → 비중). */
function targetFrom(ctx, labels, from, map) {
  const i0 = ctx.days.findIndex((d) => d >= from)
  let last = null
  return (i) => {
    const key = labels[i] === 'DOWNTREND' ? 'D' : 'N'
    if (i !== i0 && key === last) return null
    last = key
    return map(key)
  }
}
const W = (code) => new Map([[code, 1]])
const CASH = new Map()

function run(ctx, lab, from, to) {
  const lb = { default: lab.default, 'bear-10': lab['bear-10'] }
  const i1 = simulate(ctx, from, to, targetFrom(ctx, lb.default, from, (k) => (k === 'D' ? W(INV) : CASH)), COST, TAXES)
  const i2 = simulate(ctx, from, to, targetFrom(ctx, lb['bear-10'], from, (k) => (k === 'D' ? W(INV) : CASH)), COST, TAXES)
  const i3 = simulate(ctx, from, to, targetFrom(ctx, lb.default, from, (k) => (k === 'D' ? W(INV) : W(LONG))), COST, TAXES)
  const pre = {
    I1: simulate(ctx, from, to, targetFrom(ctx, lb.default, from, (k) => (k === 'D' ? W(INV) : CASH)), COST),
    I2: simulate(ctx, from, to, targetFrom(ctx, lb['bear-10'], from, (k) => (k === 'D' ? W(INV) : CASH)), COST),
    I3: simulate(ctx, from, to, targetFrom(ctx, lb.default, from, (k) => (k === 'D' ? W(INV) : W(LONG))), COST),
  }
  const i0 = ctx.days.findIndex((d) => d >= from)
  const B = simulate(ctx, from, to, (i) => (i === i0 ? W(LONG) : null), COST)
  return { I1: i1, I2: i2, I3: i3, pre, B }
}

const tradeNet = (t) => t.gross - COST - (t.gross > 0 ? t.gross * t.taxRate : 0)
function stats(r, code = INV) {
  const ts = r.trades.filter((t) => t.code === code)
  return {
    n: ts.length,
    meanNet: ts.length ? ts.reduce((a, t) => a + tradeNet(t), 0) / ts.length : null,
    win: ts.length ? ts.filter((t) => tradeNet(t) > 0).length / ts.length : null,
    hold: ts.length ? ts.reduce((a, t) => a + t.days, 0) / ts.length : null,
  }
}
function judge(g, r, B) {
  if (g === 'I3') return r.ann >= B.ann && r.mdd >= B.mdd + 0.05
  const s = stats(r)
  return r.ann > 0 && fin(s.meanNet) && s.meanNet > 0 && s.n >= 10 && r.mdd >= -0.2
}

function main() {
  const t0 = Date.now()
  const unseal = process.argv.includes('--unseal')
  const ctx = loadEtf()
  const inv = ctx.series.get(INV)
  const lng = ctx.series.get(LONG)
  if (!inv || !lng) throw new Error(`${INV}·${LONG} 행이 원천에 없다`)
  const lab = { default: regimes(ctx, 'default'), 'bear-10': regimes(ctx, 'bear-10') }

  // ── 점검 ───────────────────────────────────────────────────────────────────
  const checks = []
  const ranges = { ...PERIODS, S: SEAL }
  const cover = Object.fromEntries(Object.entries(ranges).map(([k, [a, z]]) => {
    const ds = ctx.days.filter((d) => d >= a && d <= z)
    const miss = (f) => (ds.length ? 1 - ds.filter(f).length / ds.length : 1)
    return [k, { days: ds.length, inv: miss((d) => inv.at.has(d)), long: miss((d) => lng.at.has(d)), idx: miss((d) => fin(readIdx('KOSPI', d)) && fin(readIdx('KOSDAQ', d))) }]
  }))
  const okCover = Object.values(cover).every((c) => c.days > 0 && c.inv <= 0.005 && c.long <= 0.005 && c.idx <= 0.005)
  let invJump = false
  inv.bars.forEach((b, i) => {
    if (i > 0 && Math.abs(b.close / inv.bars[i - 1].close - 1) > JUMP) invJump = true
  })
  checks.push({ id: '1 원천', ok: okCover && !invJump, detail: { cover, invJump } })

  const dev = []
  for (let i = 1; i < inv.bars.length; i++) {
    const b = inv.bars[i]
    const p = inv.bars[i - 1]
    if (b.date < SEAL[0]) continue
    const lb = lng.bars[lng.at.get(b.date)]
    const lp = lng.bars[lng.at.get(p.date)]
    if (!lb || !lp || !fin(lb.idxClose) || !fin(lp.idxClose)) continue
    dev.push(Math.abs(b.aClose / p.aClose - 1 + (lb.idxClose / lp.idxClose - 1)))
  }
  const devMed = median(dev)
  // 연간 누적 추종(수정 1 보강): 하루 이탈의 중앙값은 *"상승일 다음날만"* 끼는 결함을 못 본다(주입 실험 확인) →
  // 완결된 해마다 보정 후 인버스 누적 수익 vs KOSPI200 일수익 −1배 연결 누적 수익 차 ≤ 5%p.
  const yearly = {}
  for (let i = 1; i < inv.bars.length; i++) {
    const b = inv.bars[i]
    const p = inv.bars[i - 1]
    const y = b.date.slice(0, 4)
    if (b.date < SEAL[0] || Number(y) > Number(ctx.days.at(-1).slice(0, 4)) - 1) continue
    const lb = lng.bars[lng.at.get(b.date)]
    const lp = lng.bars[lng.at.get(p.date)]
    if (!lb || !lp || !fin(lb.idxClose) || !fin(lp.idxClose)) continue
    const e = (yearly[y] ??= { inv: 1, mirror: 1 })
    e.inv *= b.aClose / p.aClose
    e.mirror *= 1 - (lb.idxClose / lp.idxClose - 1)
  }
  const yearDiff = Object.fromEntries(Object.entries(yearly).map(([y, e]) => [y, e.inv - e.mirror]))
  const yearOk = Object.keys(yearDiff).length > 0 && Object.values(yearDiff).every((v) => Math.abs(v) <= 0.05)
  checks.push({ id: '2 인버스 추종(보정 후 = 매매 시계열) — 하루 |r_inv + r_k200| 중앙 ≤ 0.3%p · 연 누적 차 ±5%p', ok: fin(devMed) && devMed <= 0.003 && yearOk, detail: { median: devMed, n: dev.length, yearDiff, invAdjSkipped: inv.adjSkipped, invTrackCorr: inv.trackCorr, invDistDates: inv.distDates.length } })

  const span = ctx.days.map((d, i) => i).filter((i) => ctx.days[i] >= PERIODS.P1[0])
  const known = span.filter((i) => lab.default[i] !== null)
  const downShare = known.length ? known.filter((i) => lab.default[i] === 'DOWNTREND').length / known.length : null
  checks.push({ id: '3 국면 재현 DOWNTREND 비율 40~70%', ok: fin(downShare) && downShare >= 0.4 && downShare <= 0.7, detail: { downShare, known: known.length, of: span.length, bear10Share: known.filter((i) => lab['bear-10'][i] === 'DOWNTREND').length / known.length } })

  const never = new Array(ctx.days.length).fill('UPTREND')
  const idDiffs = Object.values(PERIODS).map(([a, z]) => {
    const i0 = ctx.days.findIndex((d) => d >= a)
    const x = simulate(ctx, a, z, targetFrom(ctx, never, a, (k) => (k === 'D' ? W(INV) : W(LONG))), COST, TAXES)
    const b = simulate(ctx, a, z, (i) => (i === i0 ? W(LONG) : null), COST)
    return Math.abs(x.ann - b.ann)
  })
  checks.push({ id: '4 시뮬레이터 항등(I3 ∧ 하락장 없음 = 069500 보유 ±0.01%p)', ok: idDiffs.every((v) => v <= 0.0001), detail: { diffs: idDiffs } })

  log(`\n🔎 결과 열람 전 점검 (분석 전용 · 운영규칙 4 불변 · 원천 ${ctx.days[0]}~${ctx.days.at(-1)})`)
  for (const c of checks) log(`  ${c.ok ? '✅' : '❌'} ${c.id} — ${JSON.stringify(c.detail)}`)
  const out = { spec: '26ee9c3', at: new Date().toISOString(), checks }
  if (!checks.every((c) => c.ok)) {
    writeFileSync(OUT, JSON.stringify(out, null, 2))
    log(`\n⛔ 점검 실패 — 스펙대로 변형 결과를 계산하지 않는다. 원자료: ${OUT}\n`)
    process.exit(1)
  }

  // ── 변형 ───────────────────────────────────────────────────────────────────
  const strip = (r) => ({ ...r, trades: r.trades.length })
  const show = (pk, v) => {
    log(`\n  [${pk}] ${v.B.from}~${v.B.to} · 기준: 현금 0% · 069500 보유 연 ${pct(v.B.ann)} · MDD ${pct(v.B.mdd, 1)}`)
    log('   변형 | 연환산(세후 순) | 세전 | MDD | 인버스 거래 | 거래당 세후 순 | 승률 | 평균 보유 | 노출 | 세금(원) | 판정')
    const res = {}
    for (const g of ['I1', 'I2', 'I3']) {
      const r = v[g]
      const s = stats(r)
      const ok = judge(g, r, v.B)
      res[g] = { r: strip(r), pre: strip(v.pre[g]), stats: s, ok }
      log(`   ${g} | ${pct(r.ann)} | ${pct(v.pre[g].ann)} | ${pct(r.mdd, 1)} | ${s.n} | ${pct(s.meanNet)} | ${fin(s.win) ? (s.win * 100).toFixed(0) + '%' : '-'} | ${fin(s.hold) ? s.hold.toFixed(1) + '일' : '-'} | ${(r.exposure * 100).toFixed(0)}% | ${Math.round(r.taxTotal).toLocaleString()} | ${ok ? '✅' : '❌'}`)
    }
    return res
  }
  log(`\n📊 판정 기간 (왕복 ${(COST * 100).toFixed(2)}%p · 인버스 이익 ${TAX * 100}% 과세 · 시작 1억)`)
  out.periods = {}
  for (const [pk, [a, z]] of Object.entries(PERIODS)) {
    const v = run(ctx, lab, a, z)
    out.periods[pk] = { B: strip(v.B), rows: show(pk, v) }
  }
  const verdict = Object.fromEntries(['I1', 'I2', 'I3'].map((g) => [g, Object.values(out.periods).every((p) => p.rows[g].ok) ? 'EDGE' : 'NOT_REPRODUCED']))
  out.verdict = verdict
  log(`\n  판정: ${Object.entries(verdict).map(([g, x]) => `${g} ${x}`).join(' · ')}`)

  const sealed = Object.entries(verdict).filter(([, x]) => x === 'EDGE').map(([g]) => g)
  if (!sealed.length) log('\n  봉인 S 대상 없음 — 봉인은 쓰지 않은 채 남는다.')
  else if (!unseal) log(`\n  🔒 봉인 S(2011~15) 대상: ${sealed.join(' · ')} — 확인은 \`--unseal\` 로 단 1회.`)
  else {
    const v = run(ctx, lab, ...SEAL)
    log('\n🔓 봉인 S')
    const rows = show('S', v)
    out.seal = Object.fromEntries(sealed.map((g) => [g, { ...rows[g], verdict: rows[g].ok ? 'PASS' : 'FAIL' }]))
    log(`\n  봉인 판정: ${sealed.map((g) => `${g} ${out.seal[g].verdict}`).join(' · ')}`)
  }
  writeFileSync(OUT, JSON.stringify(out, null, 2))
  log(`\n  원자료: ${OUT} · ${((Date.now() - t0) / 1000).toFixed(0)}초`)
  log('  ⛔ 결과를 보고 국면 모드·비중·기간을 바꾸지 마라. EDGE 여도 운영규칙 4 완화는 사용자 승인 + 별도 스펙이다.')
  log('  ※ 정보 제공 목적이며 투자 자문이 아닙니다.\n')
}

main()
