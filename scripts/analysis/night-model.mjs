/**
 * 종가에 사서 다음 날 시가에 파는 규칙(백로그 3-92)의 계산 1벌 — 순수 함수 · KIS·LLM·파일 쓰기 0.
 *
 * 쓰는 곳은 둘이다: 재확인 계산기 `night-check.mjs`(확정 일봉)와 `scripts/night-pick.mjs`(후보 `HB` · 15:20 시세).
 * ⛔ 규칙·지표·문턱을 여기서 고치지 마라 — 2027년 6월 재확인은 고정된 규칙을 한 번 재는 것이다.
 * ⛔ `engine/`·`gui/` 에서 import 하지 마라 — 데몬은 고른 결과 파일만 읽는다(HB 스펙 R2).
 * 면책: 분석 도구이며 투자 자문이 아니다.
 */
import fs from 'node:fs'

export const LOOK = 270, AGE_FROM = '20100601', FEE = 0.000140527 * 2
const TAX = { 2018: .0030, 2019: .0027, 2020: .0025, 2021: .0023, 2022: .0023, 2023: .0020, 2024: .0018, 2025: .0015, 2026: .0020 }
export const taxOf = (d) => TAX[d.slice(0, 4)] ?? (d < '2018' ? .0030 : TAX[2026]) // 2027 이후 세율이 바뀌면 여기만 고친다
const nan = NaN
const erf = (x) => { const s = x < 0 ? -1 : 1; x = Math.abs(x); if (x > 6) return s; let t = x, sum = x; for (let n = 1; n < 120; n++) { t *= -x * x / n; const u = t / (2 * n + 1); sum += u; if (Math.abs(u) < 1e-17) break } return s * sum * 2 / Math.sqrt(Math.PI) }
const gelu = (x) => x * .5 * (1 + erf(x / Math.SQRT2))
export const avg = (a, min = 1) => { let s = 0, k = 0; for (const v of a) if (v === v) { s += v; k++ } return k >= min && k > 0 ? s / k : nan }
const layer = (x, M, b) => M.map((m, i) => { let s = b[i]; for (let k = 0; k < m.length; k++) s += m[k] * x[k]; return s })

/** 일봉 폴더 읽기 — 빈 파일(`[]` · 쉬는 날)은 날로 세지 않고, 한 시장만 있는 날은 `half` 로 알린다. */
export function openBars(RAW, last = '99999999') {
  // 받기 도구(`l-backtest.mjs --fetch --ext`)는 쉬는 날에 빈 파일을 남긴다 — 날로 세면 지표 창이 밀려 점수가 조용히 달라진다
  const FILES = new Set(fs.readdirSync(RAW)), has = (m, d) => FILES.has(`${m}-${d}.json`) && fs.statSync(`${RAW}/${m}-${d}.json`).size > 9
  const SEEN = [...new Set([...FILES].filter((f) => /^KOS(PI|DAQ)-\d{8}\.json$/.test(f)).map((f) => f.slice(-13, -5)))].filter((d) => d >= AGE_FROM && d <= last).sort()
  const half = SEEN.filter((d) => has('KOSPI', d) !== has('KOSDAQ', d)), days = SEEN.filter((d) => has('KOSPI', d))
  const rowsOf = (d) => ['KOSPI', 'KOSDAQ'].flatMap((m) => { const f = `${RAW}/${m}-${d}.json`; return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).map((r) => [m === 'KOSDAQ' ? 1 : 0, r]) : [] })
  return { files: FILES, days, half, rowsOf }
}
// 행 = [코드, 이름, 시, 고, 저, 종, 거래량, 거래대금, 시총, _, _, 전일 대비] — 기준가 = 종가 − 전일 대비
export const common = (code, name) => /0$/.test(code) && !/스팩|리츠|제\d+호/.test(name)

/** 한 종목의 최근 n 일 막대(없으면 undefined) → 지표 50개. 자격 미달이면 null */
export function features(B, mk, age, day) {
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

export function score(rows, MODEL) {
  const X = rows.map(() => [])
  for (const k of MODEL.names) {
    const good = rows.map((r, i) => [Math.fround(r.g[k]), i]).filter((a) => a[0] === a[0]).sort((a, b) => a[0] - b[0] || a[1] - b[1]), r = Array(rows.length).fill(0)
    good.forEach((a, p) => { r[a[1]] = p / Math.max(good.length - 1, 1) - .5 }); r.forEach((v, i) => X[i].push(v * 2))
  }
  rows.forEach((r, i) => { r.s = avg(MODEL.nets.map((N) => layer(layer(layer(X[i], N.w0, N.b0).map(gelu), N.w1, N.b1).map(gelu), N.w2, N.b2)[0])) })
}

/** 하루치 막대를 종목별 최근 270일 창과 상장 뒤 날짜 수에 더한다. `e` 는 날 번호(1씩 는다). */
export function push(H, e, R) {
  for (const [mk, r] of R) { let x = H.get(r[0]); if (!x) H.set(r[0], x = { b: new Map() }); x.nm = r[1]; x.mk = mk; x.b.set(e, r); x.b.delete(e - LOOK) }
}

/** 그날 고르기 — `up` = 50억 이상 종목의 평균 시가→종가 수익(0보다 커야 산다) · `list` = 점수 순(상한가 제외). */
export function rank(H, age, e, day, MODEL) {
  const rows = []
  for (const [c, x] of H) { if (!x.b.has(e) || !common(c, x.nm)) continue; const B = Array.from({ length: LOOK }, (_, k) => x.b.get(e - LOOK + 1 + k)), f = features(B, x.mk, age.get(c) ?? 0, day); if (f) rows.push({ c, nm: x.nm, mk: x.mk, ...f }) }
  rows.sort((a, b) => (a.c < b.c ? -1 : 1)); score(rows, MODEL) // 코드 순으로 먼저 세운다 — 값이 같을 때의 순위가 여기 걸려 있다
  const U = rows.filter((r) => r.A >= 5e9)
  return { up: avg(U.map((r) => r.id)), list: U.filter((r) => !r.limitUp).sort((a, b) => b.s - a.s) }
}
