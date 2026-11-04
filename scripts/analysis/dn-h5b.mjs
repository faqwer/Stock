#!/usr/bin/env node
/**
 * 후보 `DN` DN-1 H5b — 저회전 재측정 (사전 고정 · 스펙 docs/WORK-2026-11-04-dn1-h5b-low-turnover-adjusted.md) (2026-11-04)
 *
 *     node scripts/analysis/dn-h5b.mjs        # 호출 0 · 원천 cache/l-backtest/raw-ext(+ raw 의 지수) → cache/l-backtest/dn-h5b.json
 *
 * dn-h5.mjs 의 시뮬레이터·변형을 그대로 쓰고 데이터 층만 바꾼다: 시가총액 종목군 · 수정 가격(KRX 기준가 대비 연결) · 분수 주식.
 * ⛔ 결과를 보고 규칙을 바꾸지 마라. 봉인 평가 구간 미사용. 면책: 분석 도구이며 투자 자문이 아니다.
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { cachePath } from '../../engine/paths.mjs'
import { MIN_PRICE, isProductLike } from './l-backtest-run.mjs'
import { configure, runAll } from './dn-h5.mjs'

const OUT_DIR = cachePath('l-backtest')
const EXT_DIR = join(OUT_DIR, 'raw-ext')
const RAW_DIR = join(OUT_DIR, 'raw')
const fin = (v) => typeof v === 'number' && Number.isFinite(v)
const read = (p) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

/** raw-ext 행: [코드, 이름, 시, 고, 저, 종, 거래량, 거래대금, 시가총액, 상장주식수, 등락률%, 대비]. */
export function loadExt(P) {
  const loadTo = P.to ? new Date(Date.UTC(+P.to.slice(0, 4), +P.to.slice(4, 6) - 1, +P.to.slice(6, 8) + 30)).toISOString().slice(0, 10).replaceAll('-', '') : null
  const days = [...new Set(readdirSync(EXT_DIR).filter((f) => f.startsWith('KOSPI-')).map((f) => f.slice(6, 14)))]
    .filter((d) => d >= P.loadFrom && (!loadTo || d <= loadTo))
    .sort()
  const tradingDays = []
  const byDay = new Map()
  const idx = { KOSPI: [], KOSDAQ: [] }
  const series = new Map()
  let missingBase = 0
  for (const d of days) {
    const k = read(join(EXT_DIR, `KOSPI-${d}.json`))
    const q = existsSync(join(EXT_DIR, `KOSDAQ-${d}.json`)) ? read(join(EXT_DIR, `KOSDAQ-${d}.json`)) : null
    const ik = read(join(RAW_DIR, `IDX_KOSPI-${d}.json`))
    const iq = read(join(RAW_DIR, `IDX_KOSDAQ-${d}.json`))
    if (!Array.isArray(k) || !k.length || !Array.isArray(q) || !q.length || !fin(ik?.close) || !fin(iq?.close)) continue
    tradingDays.push(d)
    byDay.set(d, { KOSPI: k, KOSDAQ: q })
    idx.KOSPI.push({ date: d, close: ik.close })
    idx.KOSDAQ.push({ date: d, close: iq.close })
    for (const [market, rows] of [['KOSPI', k], ['KOSDAQ', q]]) {
      for (const [t, name, o, h, l, c, v, , mcap, , fluc, cmp] of rows) {
        if (!/^\d{6}$/.test(t) || !fin(c) || c <= 0) continue
        let s = series.get(t)
        if (!s) series.set(t, (s = { name, market, bars: [], at: new Map(), adj: null }))
        // 수정 종가 연결 — 기준가 = 종가 − 대비(권리락·분할 반영). 대비가 없으면 등락률. 둘 다 없으면 0% 로 잇고 센다.
        let r = null
        if (fin(cmp) && c - cmp > 0) r = c / (c - cmp) - 1
        else if (fin(fluc)) r = fluc / 100
        else missingBase++
        s.adj = s.adj === null ? c : s.adj * (1 + (r ?? 0))
        const f = s.adj / c
        s.at.set(d, s.bars.length)
        s.bars.push({ date: d, open: fin(o) ? o * f : o, high: fin(h) ? h * f : h, low: fin(l) ? l * f : l, close: s.adj, volume: v, mcap })
      }
    }
  }
  if (missingBase) process.stderr.write(`[h5b] 기준가 미상 행 ${missingBase} — 0% 로 연결\n`)
  return { tradingDays, series, byDay, idx }
}

/** t-1(y) 시가총액 상위 n(시장별) — 이름 필터 · 원가격 ≥ 3,000. */
function mcapUniverse(byDay, series, y, markets, n) {
  const out = []
  for (const m of markets) {
    const ok = byDay.get(y)[m].filter(([tk, name, , , , c, v, , mc]) => /^\d{6}$/.test(tk) && !isProductLike(name) && fin(c) && c >= MIN_PRICE && fin(v) && v > 0 && fin(mc) && mc > 0)
    out.push(...ok.sort((a, b) => b[8] - a[8]).slice(0, n).map((r) => r[0]))
  }
  return out
}

if (process.argv[1]?.endsWith('dn-h5b.mjs')) main()

function main() {
configure({ universe: mcapUniverse, fractional: true })
const out = runAll(loadExt, 'dn-h5b.json')
// 타당성 점검(스펙 · 판정 전): M0 와 KOSPI 지수가 같은 부호 · 차이 ±40%p 안
out.validity = Object.fromEntries(
  ['p2016', 'p2020', 'p2023'].map((t) => {
    const r = out.runs[`${t}|M0|0.35`]
    return [t, Math.sign(r.total) === Math.sign(r.kospi) && Math.abs(r.total - r.kospi) <= 0.4 ? 'OK' : 'FAIL']
  }),
)
writeFileSync(join(OUT_DIR, 'dn-h5b.json'), JSON.stringify(out, null, 2))
console.log('[타당성]', JSON.stringify(out.validity))
}
