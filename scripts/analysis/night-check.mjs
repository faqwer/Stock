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

const HERE = dirname(fileURLToPath(import.meta.url))
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const RAW = arg('raw', 'C:/code/StockData/backtest-data/raw-ext'), FROM = arg('from'), TO = arg('to'), LAST = arg('last', '99999999')
const MODEL = JSON.parse(fs.readFileSync(arg('model', join(HERE, 'night-check-model-2026.json')), 'utf8'))
if (!/^\d{8}$/.test(FROM ?? '') || !/^\d{8}$/.test(TO ?? '')) { console.error('--from YYYYMMDD --to YYYYMMDD 가 필요하다'); process.exit(1) }

const LOOK = 270, AGE_FROM = '20100601', FEE = 0.000140527 * 2
const TAX = { 2018: .0030, 2019: .0027, 2020: .0025, 2021: .0023, 2022: .0023, 2023: .0020, 2024: .0018, 2025: .0015, 2026: .0020 }
const taxOf = (d) => TAX[d.slice(0, 4)] ?? (d < '2018' ? .0030 : TAX[2026]) // 2027 이후 세율이 바뀌면 여기만 고친다
const nan = NaN
const erf = (x) => { const s = x < 0 ? -1 : 1; x = Math.abs(x); if (x > 6) return s; let t = x, sum = x; for (let n = 1; n < 120; n++) { t *= -x * x / n; const u = t / (2 * n + 1); sum += u; if (Math.abs(u) < 1e-17) break } return s * sum * 2 / Math.sqrt(Math.PI) }
const gelu = (x) => x * .5 * (1 + erf(x / Math.SQRT2))
const avg = (a, min = 1) => { let s = 0, k = 0; for (const v of a) if (v === v) { s += v; k++ } return k >= min && k > 0 ? s / k : nan }
const layer = (x, M, b) => M.map((m, i) => { let s = b[i]; for (let k = 0; k < m.length; k++) s += m[k] * x[k]; return s })
const stat = (a) => { const n = a.length, m = avg(a), sd = Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (n - 1)); return { n, mean: m * 100, t: m / sd * Math.sqrt(n) } }

// 받기 도구(`l-backtest.mjs --fetch --ext`)는 쉬는 날에 빈 파일 `[]` 을 남긴다 — 날로 세면 지표 창이 밀려 점수가 조용히 달라진다
const FILES = new Set(fs.readdirSync(RAW)), has = (m, d) => FILES.has(`${m}-${d}.json`) && fs.statSync(`${RAW}/${m}-${d}.json`).size > 9
const SEEN = [...new Set([...FILES].filter((f) => /^KOS(PI|DAQ)-\d{8}\.json$/.test(f)).map((f) => f.slice(-13, -5)))].filter((d) => d >= AGE_FROM && d <= LAST).sort()
const HALF = SEEN.filter((d) => has('KOSPI', d) !== has('KOSDAQ', d)), DAYS = SEEN.filter((d) => has('KOSPI', d))
if (HALF.length) { console.error(`한 시장의 일봉만 있는 날: ${HALF.join(' ')} — 다시 받은 뒤 돌린다`); process.exit(1) }
const LOST = [] // 2026-12-23 부터 파일이 아예 없는 평일 = 받지 못한 날(그 전 자료는 쉬는 날에도 파일이 없다)
for (let t = Date.UTC(2026, 11, 23); ; t += 864e5) { const x = new Date(t), d = x.toISOString().slice(0, 10).replaceAll('-', ''); if (d > (DAYS.at(-1) ?? '')) break; if (x.getUTCDay() % 6 && !FILES.has(`KOSPI-${d}.json`)) LOST.push(d) }
if (LOST.length) console.log(`⚠️ 일봉 파일이 없는 평일: ${LOST.join(' ')} — 쉬는 날이 아니면 받은 뒤 다시 돌린다`)
const rowsOf = (d) => ['KOSPI', 'KOSDAQ'].flatMap((m) => { const f = `${RAW}/${m}-${d}.json`; return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).map((r) => [m === 'KOSDAQ' ? 1 : 0, r]) : [] })
// 행 = [코드, 이름, 시, 고, 저, 종, 거래량, 거래대금, 시총, _, _, 전일 대비] — 기준가 = 종가 − 전일 대비
const common = (code, name) => /0$/.test(code) && !/스팩|리츠|제\d+호/.test(name)

/** 한 종목의 최근 n 일 막대(없으면 undefined) → 지표 50개. 자격 미달이면 null */
function features(B, mk, age, day) {
  const n = B.length, L = n - 1, z = B[L]
  if (!z || !(z[2] > 0) || !(z[5] >= 1000)) return null
  const A = B.slice(-20).reduce((s, b) => s + (b?.[7] || 0), 0) / 20
  if (!(A >= 1e9)) return null
  const base0 = z[5] - (z[11] ?? 0), lim = day < '20150615' ? .14 : .29, rt = z[5] / base0 - 1
  if (!(rt < lim && rt > -lim)) return null
  const mk1 = () => Array(n).fill(nan), P = mk1(), hi = mk1(), lo = mk1(), gap = mk1(), id = mk1(), ret = mk1(), rg = mk1(), clv = mk1(), Q = mk1(), pre = mk1(), af = Array(n).fill(1), V = Array(n).fill(0)
  let pv = nan
  for (let k = 0; k < n; k++) { if (B[k]?.[5] > 0) pv = B[k][5]; pre[k] = pv }
  for (let k = n - 2; k >= 0; k--) { const b = B[k + 1]; let r = 1; if (b?.[5] > 0) { const q = (b[5] - (b[11] ?? 0)) / pre[k]; if (q > 0 && Math.abs(q - 1) > 1e-9) r = q } af[k] = af[k + 1] * r }
  for (let k = 0; k < n; k++) {
    const b = B[k]; P[k] = pre[k] * af[k]
    if (b) { V[k] = b[7] || 0; Q[k] = b[6] ?? nan }
    if (!b || !(b[2] > 0)) continue
    const base = b[5] - (b[11] ?? 0); hi[k] = b[3] * af[k]; lo[k] = b[4] * af[k]; rg[k] = (b[3] - b[4]) / base
    if (b[5] >= 1000) { gap[k] = b[2] / base - 1; id[k] = b[5] / b[2] - 1; ret[k] = b[5] / base - 1; clv[k] = b[3] > b[4] ? (b[5] - b[4]) / (b[3] - b[4]) : .5 }
  }
  const w = (a, m, e = L) => a.slice(Math.max(0, e - m + 1), e + 1), mean = (a, m, min = m * .6) => avg(w(a, m), min), fin = (a) => a.filter((v) => v === v)
  const sd = (a, m) => { const u = mean(a, m), s = avg(w(a, m).map((t) => t * t), m * .6); return Math.sqrt(Math.max(s - u * u, 0)) }
  const up = P.map((p, k) => { const d = k ? p - P[k - 1] : nan; return d === d ? Math.max(d, 0) : nan }), dn = P.map((p, k) => { const d = k ? p - P[k - 1] : nan; return d === d ? Math.max(-d, 0) : nan })
  const rsi = (m, min) => { const a = mean(up, m, min), b = mean(dn, m, min); return a / (a + b) }
  const lu = B.map((b) => (b?.[5] > 0 && b[5] / (b[5] - (b[11] ?? 0)) - 1 >= (day < '20150615' ? .145 : .295) ? 1 : 0)), A1 = V.slice(L - 20, L).reduce((s, v) => s + v, 0) / 20, yb = B[L - 1], g = {}
  g.id = id[L]; g.gap = gap[L]; g.ret = ret[L]; g.clv = clv[L]; g.utail = (z[3] - Math.max(z[2], z[5])) / base0; g.ltail = (Math.min(z[2], z[5]) - z[4]) / base0; g.range = rg[L]
  g.volr = Math.log((V[L] + 1) / (A1 + 1)); g.volr5 = Math.log((mean(B.map((b, k) => (b ? V[k] : nan)), 5) + 1) / (A + 1))
  for (const m of [5, 20, 60, 120]) g['on' + m] = mean(gap, m)
  for (const m of [5, 20, 60]) { g['id' + m] = mean(id, m); g['ma' + m] = P[L] / mean(P, m) - 1 }
  for (const m of [3, 5, 20, 60, 120, 250]) g['r' + m] = L - m >= 0 ? P[L] / P[L - m] - 1 : nan
  g.sd20 = sd(ret, 20); g.rng20 = mean(rg, 20); g.sdon60 = sd(gap, 60); g.lval = Math.log(A + 1); g.lcap = Math.log(z[8]); g.turn = Math.log((V[L] + 1) / z[8]); g.turn20 = Math.log((A + 1) / z[8])
  g.h250 = P[L] / Math.max(...fin(w(hi, 250))) - 1; g.h20 = P[L] / Math.max(...fin(w(hi, 20))) - 1; g.l20 = P[L] / Math.min(...fin(w(lo, 20))) - 1; g.px = Math.log(z[5]); g.mk = mk
  g.rsi14 = rsi(14); g.rsi2 = rsi(2, 2); g.bb = (P[L] - mean(P, 20)) / sd(P, 20)
  const y = yb && yb[2] > 0 && yb[5] >= 1000
  g.Lid = y ? id[L - 1] : nan; g.Lret = y ? ret[L - 1] : nan; g.Lgap = y ? gap[L - 1] : nan; g.Lclv = y ? clv[L - 1] : nan; g.Lcv = y && yb[6] > 0 ? yb[5] / (yb[7] / yb[6]) - 1 : nan
  g.lu5 = mean(lu, 5); g.lu20 = mean(lu, 20); g.max20 = Math.max(...fin(w(ret, 20))); g.age = Math.log1p(age); g.vol20 = Math.log((Q[L] + 1) / (mean(Q, 20) + 1))
  return { A, g, id: id[L], limitUp: z[5] >= base0 * 1.295 }
}

function score(rows) {
  const X = rows.map(() => [])
  for (const k of MODEL.names) {
    const good = rows.map((r, i) => [Math.fround(r.g[k]), i]).filter((a) => a[0] === a[0]).sort((a, b) => a[0] - b[0] || a[1] - b[1]), r = Array(rows.length).fill(0)
    good.forEach((a, p) => { r[a[1]] = p / Math.max(good.length - 1, 1) - .5 }); r.forEach((v, i) => X[i].push(v * 2))
  }
  rows.forEach((r, i) => { r.s = avg(MODEL.nets.map((N) => layer(layer(layer(X[i], N.w0, N.b0).map(gelu), N.w1, N.b1).map(gelu), N.w2, N.b2)[0])) })
}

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
  for (const [mk, r] of R) { let x = H.get(r[0]); if (!x) H.set(r[0], x = { b: new Map() }); x.nm = r[1]; x.mk = mk; x.b.set(e, r); x.b.delete(e - LOOK) }
  if (e < e0) continue
  const rows = []
  for (const [c, x] of H) { if (!x.b.has(e) || !common(c, x.nm)) continue; const B = Array.from({ length: LOOK }, (_, k) => x.b.get(e - LOOK + 1 + k)), f = features(B, x.mk, age.get(c) ?? 0, day); if (f) rows.push({ c, nm: x.nm, ...f }) }
  rows.sort((a, b) => (a.c < b.c ? -1 : 1)); score(rows)
  const U = rows.filter((r) => r.A >= 5e9), up = avg(U.map((r) => r.id)), all = U.filter((r) => !r.limitUp).sort((a, b) => b.s - a.s).map((r) => { const p = { c: r.c, nm: r.nm, s: r.s, buy: now.get(r.c)[5], prev: now.get(r.c)[5], adj: 1, on: nan, net: nan }; open.push(p); return p })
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
