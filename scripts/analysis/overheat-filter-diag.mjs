#!/usr/bin/env node
/**
 * 고회전 급등주 회피 진단 — 운영 전략의 백테스트 거래 중 "진입 전 거래일 기준 고회전 ∧ 지난주 급등" 이었던 거래가 실제로 나빴는가
 * (분석 전용 · 2026-12-02 사용자 *"급등주 회피 진단 진행하자"* · EQ 기록 §11)
 *
 *     node scripts/analysis/overheat-filter-diag.mjs [--file <BT_DIR 의 ds-account-<runId>.json>] [--run 보수|낙관] [--load-from 20150101] [--tag x]
 *       호출 0 · DS 러너(`ds-account-run.mjs --single …`)가 남긴 상세 파일의 tradeList 를 읽는다(--file 생략 = BT_DIR 의 가장 최근 ds-account-*Z-*.json)
 *       → <BT_DIR>/overheat-filter-diag[-tag].json
 *
 * 표식(사전 고정 · swing-turnover-reversal.mjs::crossSectionAt 1벌 — 같은 종목군·같은 정의):
 *   진입일 e 의 직전 거래일 y 종가까지로 횡단면(시총 ≥ 1,000억 · 20일 평균 거래대금 ≥ 10억 · 보통주) 을 만들고
 *   회전율 3분위 = 3(높음) ∧ 지난주(5거래일) 수익률 5분위 = 5(최상승) 이면 **과열**, 종목군 안이고 아니면 **보통**, 종목군 밖이면 **밖**.
 * 집계: 몫(core·l1·short)·전략 키별로 과열/보통/밖의 건수·거래당 평균 수익률(시뮬레이터 실현 손익 ÷ 원가 · 비용 반영됨)·손익 합계.
 *   "과열 제외 시 손익" = 전체 손익 − 과열 손익(1차 근사 — 그 자리에 다른 종목을 샀을 효과·자금 회전은 반영하지 않는다).
 * 판정(사전 고정): 단기·L1 몫 각각에서 과열 거래당 평균 < 보통 거래당 평균 이고 과열 손익 합계 < 0 이면 "회피 후보" — 그 몫만
 *   DS 러너에 조건을 넣은 정식 재현(별도 스펙 · 사용자 승인)으로 넘긴다. 아니면 "효과 없음".
 * 한계: 1차 근사(자금 재배치 미반영) · 시뮬레이터 거래의 정의(체결가·청산 규칙)를 그대로 받는다 · raw-ext 결측일의 거래는 "판정 불가" 로 센다.
 * 계약: 매매 경로 아님 · test-gate 미등록 · state/ 쓰기 0 · 호출 0 · ⛔ 원천·산출물 커밋 금지(KRX 약관 §11②)
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { BT_DIR, BT_RAW } from './bt-paths.mjs'
import { loadPeriod } from './l-backtest-run.mjs'
import { crossSectionAt, quantiles, readExt } from './swing-turnover-reversal.mjs'

const ymd = (d) => String(d).replaceAll('-', '')
const pct = (x, d = 3) => Number((x * 100).toFixed(d))

/** 거래 목록 + 원천 → 거래마다 'hot' | 'normal' | 'outside' | 'unknown'. 판정일 메모. */
export function tagTrades(trades, { series, byDay, tradingDays }) {
  const pos = new Map(tradingDays.map((d, i) => [d, i]))
  const memo = new Map()
  const flagsAt = (y) => {
    if (memo.has(y)) return memo.get(y)
    const ext = readExt(y)
    let m = null
    if (ext) {
      const cross = crossSectionAt({ series, byDay, y, ext })
      if (cross.length >= 30) {
        const tq = quantiles(cross, 'turn', 3)
        const rq = quantiles(cross, 'r5', 5)
        m = new Map(cross.map((x) => [x.tk, tq.get(x) === 3 && rq.get(x) === 5 ? 'hot' : 'normal']))
      }
    }
    memo.set(y, m)
    return m
  }
  return trades.map((t) => {
    const e = ymd(t.day)
    const i = pos.get(e)
    if (!(i > 0)) return 'unknown'
    const m = flagsAt(tradingDays[i - 1])
    if (!m) return 'unknown'
    return m.get(t.ticker) ?? 'outside'
  })
}

export function summarize(trades, tags) {
  const groups = {}
  trades.forEach((t, i) => {
    const b = t.bucket ?? 'short'
    for (const g of [`${b}`, `${b}|${t.key}`]) {
      const G = (groups[g] ??= { hot: [], normal: [], outside: [], unknown: [] })
      G[tags[i]].push(t)
    }
  })
  const stat = (xs) => (xs.length ? { n: xs.length, meanRet: pct(xs.reduce((a, x) => a + x.ret, 0) / xs.length), pnlKRW: Math.round(xs.reduce((a, x) => a + (x.pnlKRW ?? 0), 0)) } : { n: 0 })
  const out = {}
  for (const [g, G] of Object.entries(groups)) {
    const s = Object.fromEntries(Object.entries(G).map(([k, xs]) => [k, stat(xs)]))
    const total = Object.values(s).reduce((a, x) => a + (x.pnlKRW ?? 0), 0)
    const verdict = s.hot.n && s.normal.n ? (s.hot.meanRet < s.normal.meanRet && (s.hot.pnlKRW ?? 0) < 0 ? '회피 후보' : '효과 없음') : '표본 없음'
    out[g] = { ...s, totalPnlKRW: total, pnlWithoutHotKRW: total - (s.hot.pnlKRW ?? 0), verdict }
  }
  return out
}

export function newestDetail() {
  const xs = readdirSync(BT_DIR).filter((f) => /^ds-account-\d{8}T\d{6}Z-.+\.json$/.test(f)).map((f) => ({ f, t: statSync(join(BT_DIR, f)).mtimeMs })).sort((a, b) => b.t - a.t)
  if (!xs.length) throw new Error(`${BT_DIR} 에 ds-account-<runId>.json 이 없다 — 먼저 ds-account-run.mjs --single 을 돌려라`)
  return join(BT_DIR, xs[0].f)
}

function print(res, meta) {
  const log = (s) => process.stdout.write(`${s}\n`)
  const pad = (v, w) => String(v ?? '-').padStart(w)
  const won = (v) => (typeof v === 'number' ? `${(v / 1e4).toFixed(0)}만` : '-')
  log(`고회전 급등주 회피 진단 · ${meta.file} · ${meta.run} · 기간 ${meta.period?.join(' ~ ') ?? '?'} · 거래 ${meta.n}건 (판정 불가 ${meta.unknown})`)
  log('표식: 진입 전 거래일 기준 회전율 상위 1/3 ∧ 지난주 수익률 상위 1/5 = 과열 · 종목군(시총 ≥ 1,000억 · 거래대금 ≥ 10억) 안의 나머지 = 보통 · 밖 = 종목군 밖')
  log('')
  log('  묶음                                   | 과열 n · 평균% · 손익 | 보통 n · 평균% · 손익 | 밖 n · 평균% · 손익 | 전체 손익 → 과열 제외 | 판정')
  const order = Object.keys(res).sort((a, b) => (a.includes('|') - b.includes('|')) || a.localeCompare(b))
  for (const g of order) {
    const x = res[g]
    const c = (s) => (s.n ? `${s.n} · ${s.meanRet} · ${won(s.pnlKRW)}` : '-')
    log(`  ${g.padEnd(38)} | ${pad(c(x.hot), 21)} | ${pad(c(x.normal), 21)} | ${pad(c(x.outside), 19)} | ${won(x.totalPnlKRW)} → ${won(x.pnlWithoutHotKRW)} | ${x.verdict}`)
  }
  log('')
  log('※ 1차 근사(과열 거래를 뺀 자리의 자금 재배치 미반영) · 판정 "회피 후보" 는 정식 재현(별도 스펙)으로 넘길 근거일 뿐 운영 반영 근거가 아니다. 투자 자문 아님.')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2)
  const opt = (k) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : null)
  const file = opt('file') ? (opt('file').includes('/') || opt('file').includes('\\') ? opt('file') : join(BT_DIR, opt('file'))) : newestDetail()
  const runKey = opt('run') ?? '보수'
  const D = JSON.parse(readFileSync(file, 'utf8'))
  const trades = D.runs?.[runKey]?.tradeList
  if (!Array.isArray(trades) || !trades.length) throw new Error(`${file} 의 runs.${runKey}.tradeList 가 비었다`)
  const days = trades.map((t) => ymd(t.day)).sort()
  const { series, byDay, tradingDays } = loadPeriod({ rawDir: BT_RAW, loadFrom: opt('load-from') ?? String(+days[0].slice(0, 4) - 1) + '0101', to: days.at(-1) })
  const tags = tagTrades(trades, { series, byDay, tradingDays })
  const res = summarize(trades, tags)
  const meta = { file, run: runKey, period: D.period ?? null, n: trades.length, unknown: tags.filter((t) => t === 'unknown').length }
  print(res, meta)
  const out = join(BT_DIR, `overheat-filter-diag${opt('tag') ? `-${opt('tag')}` : ''}.json`)
  writeFileSync(out, `${JSON.stringify({ ...meta, groups: res }, null, 2)}\n`)
  process.stdout.write(`→ ${out}\n`)
}
