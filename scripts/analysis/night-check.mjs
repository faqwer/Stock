#!/usr/bin/env node
/**
 * 백로그 3-92 "종가에 사서 다음 날 시가에 판다" 재확인 계산기 — 분석 전용 · KIS·LLM 0 · 매매 경로 아님
 *
 *     node scripts/analysis/night-check.mjs --from 20261202 --to 20270601
 *       [--raw <일봉 폴더>] [--model <신경망 JSON>] [--out <날짜별 JSON>] [--last <이 날짜 뒤 파일은 열지 않는다>]
 *
 * 규칙(고정 · 결과를 보고 고치지 않는다): 보통주 · 종가 ≥ 1,000원 · 상한가 근처 아님 · 20일 평균 거래대금(당일 포함) ≥ 50억.
 * 지표 50개를 20일 평균 거래대금 ≥ 10억 종목 안의 순위로 바꿔 신경망(2025년까지 학습 · 다시 학습하지 않는다)에 넣는다.
 * 그 50억 이상 종목의 평균 시가→종가 수익이 0보다 큰 날만 점수 상위 5 를 종가에 사서 다음 시가에 판다.
 * 실전 판정은 15:19 값이지만 여기서는 확정 종가를 쓴다. 2025-12-17~2026-11-20 에 산 밤의 상위 5 평균은 15:19 판 +0.557% · 확정 종가 판 +0.432% 로, 이 계산기가 조금 낮게 나온다.
 */
import fs from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { avg, FEE, LOOK, openBars, push, rank, taxOf } from './night-model.mjs' // 계산은 `scripts/night-pick.mjs`(후보 HB)와 함께 쓴다

const HERE = dirname(fileURLToPath(import.meta.url))
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const RAW = arg('raw', 'C:/code/StockData/backtest-data/raw-ext'), FROM = arg('from'), TO = arg('to'), LAST = arg('last', '99999999')
const MODEL = JSON.parse(fs.readFileSync(arg('model', join(HERE, 'night-check-model-2026.json')), 'utf8'))
if (!/^\d{8}$/.test(FROM ?? '') || !/^\d{8}$/.test(TO ?? '')) { console.error('--from YYYYMMDD --to YYYYMMDD 가 필요하다'); process.exit(1) }

const stat = (a) => { const n = a.length, m = avg(a), sd = Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (n - 1)); return { n, mean: m * 100, t: m / sd * Math.sqrt(n) } }

const { files: FILES, days: DAYS, half: HALF, rowsOf } = openBars(RAW, LAST)
if (HALF.length) { console.error(`한 시장의 일봉만 있는 날: ${HALF.join(' ')} — 다시 받은 뒤 돌린다`); process.exit(1) }
const LOST = [] // 2026-12-23 부터 파일이 아예 없는 평일 = 받지 못한 날(그 전 자료는 쉬는 날에도 파일이 없다)
for (let t = Date.UTC(2026, 11, 23); ; t += 864e5) { const x = new Date(t), d = x.toISOString().slice(0, 10).replaceAll('-', ''); if (d > (DAYS.at(-1) ?? '')) break; if (x.getUTCDay() % 6 && !FILES.has(`KOSPI-${d}.json`)) LOST.push(d) }
if (LOST.length) console.log(`⚠️ 일봉 파일이 없는 평일: ${LOST.join(' ')} — 쉬는 날이 아니면 받은 뒤 다시 돌린다`)

// 하루씩 밀고 가며 계산한다. 다음 시가는 그 종목이 다시 거래되는 첫날(거래정지면 재개일)
const e0 = DAYS.findIndex((d) => d >= FROM), e1 = DAYS.findLastIndex((d) => d <= TO), start = Math.max(0, e0 - LOOK + 1)
const H = new Map(), age = new Map(), open = [], nights = []
for (let e = 0; e <= DAYS.length - 1; e++) {
  const day = DAYS[e], R = rowsOf(day), now = new Map(R.map(([, r]) => [r[0], r]))
  for (const [, r] of R) if (r[5] > 0) age.set(r[0], (age.get(r[0]) ?? 0) + 1)
  for (let i = open.length - 1; i >= 0; i--) { // 어제까지 산 것(그리고 비교용 종목군)을 오늘 시가로 정산
    const p = open[i], b = now.get(p.c); if (!b) continue
    if (b[5] > 0) { const q = (b[5] - (b[11] ?? 0)) / p.prev; if (Math.abs(q - 1) > 1e-9) p.adj *= q; p.prev = b[5] }
    if (b[2] > 0) { p.on = b[2] / p.adj / p.buy - 1; p.net = p.on - FEE - taxOf(day); open.splice(i, 1) }
  }
  if (e > e1) { if (!open.length || e > e1 + 30) break; continue }
  if (e < start) continue
  push(H, e, R)
  if (e < e0) continue
  const { up, list } = rank(H, age, e, day, MODEL)
  const all = list.map((r) => { const p = { c: r.c, nm: r.nm, s: r.s, buy: now.get(r.c)[5], prev: now.get(r.c)[5], adj: 1, on: NaN, net: NaN }; open.push(p); return p })
  nights.push({ day, up, all })
}
const done = nights.map((x) => { const a = x.all.filter((p) => p.on === p.on), pick = (k) => a.slice(0, k); return { day: x.day, up: x.up, u: avg(a.map((p) => p.on)), n: a.length, p5: pick(5), p10: pick(10) } }).filter((x) => x.n >= 10)
if (!done.length) { console.error('잴 수 있는 밤이 없다 — 그 기간의 일봉이나 다음 거래일 시가가 아직 없다.'); process.exit(1) }
const show = (nm, a) => { if (a.length < 2) return console.log(`${nm.padEnd(34)} 밤 ${a.length}개 — 평균을 내지 않는다`); const s = stat(a); console.log(`${nm.padEnd(34)} ${s.mean >= 0 ? '+' : ''}${s.mean.toFixed(3)}%  t ${s.t.toFixed(2)}  ${s.n}밤`) }
console.log(`${done[0].day} ~ ${done.at(-1).day} · ${done.length}일 · 낮에 오른 날 ${done.filter((x) => x.up > 0).length}일`)
for (const k of ['p5', 'p10']) {
  const nm = `상위 ${k.slice(1)}`, on = done.filter((x) => x.up > 0)
  show(`${nm} · 규칙대로(비용 뒤)`, on.map((x) => avg(x[k].map((p) => p.net))))
  show(`${nm} · 매일(비용 뒤)`, done.map((x) => avg(x[k].map((p) => p.net))))
  show(`${nm} · 매일 − 같은 날 종목군`, done.map((x) => avg(x[k].map((p) => p.on)) - x.u))
}
const out = arg('out'); if (out) fs.writeFileSync(out, JSON.stringify(done.map((x) => ({ day: x.day, up: x.up, u: x.u, n: x.n, p10: x.p10.map((p) => [p.c, p.nm, p.s, p.net]) }))))
