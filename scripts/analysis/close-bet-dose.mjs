#!/usr/bin/env node
/**
 * 종가매매 강도별 표(용량-반응) — 신호 세기 구간마다 익일 시가 매도 수익이 계단처럼 변하는가 (분석 전용 · 2026-12-02 사용자 요청)
 *
 *     node scripts/analysis/close-bet-dose.mjs [--load-from 20150101] [--from 20160101] [--to 20231031] [--tag x]
 *       호출 0 · close-bet.mjs 와 같은 후보·판정(run 의 onCand) → <BT_DIR>/close-bet-dose[-tag].json
 *
 * 목적: 기준값 하나를 고르기 **전에** 신호 세기와 효과의 관계를 본다. 세기가 커질수록 효과가 단조로 커지면(용량-반응) 현상일 가능성이 높고,
 *   들쭉날쭉하면 우연이다. 이 표는 기준값을 고르지 않는다 — 개선안은 표를 본 뒤 2016~2019 로 고르고 2020~ 으로 확인한다(EQ 기록 절차).
 * 표(구간 경계는 사전 고정):
 *   T1 윗꼬리 비율        기준 = 거래대금 상위 30/시장 ∧ 등락률 +3~+15%(변형 C)
 *   T2 고가 대비 밀린 폭   기준 = C · 1 − 종가/고가
 *   T3 등락률             기준 = 거래대금 상위 ∧ 윗꼬리 ≥ 40%(변형 H 의 등락률 구간 분해)
 *   T4 거래대금(종가×거래량) 기준 = 등락률 +3~+15% ∧ 윗꼬리 ≥ 40%(상위 30 제한 없음)
 *   T5 신호 겹침          기준 = C · 막판 밀림(윗꼬리 ≥ 40%) × 상한가 업종 짝꿍(J2 와 같은 업종 표식)
 * 칸: 건수 · 승률 · 건당 평균(비용 전) · 건당 순(S1 = 연도별 거래세 + 수수료 · 매도일 ≈ t 의 연도) · 연도별 평균(비용 전)
 * 한계: close-bet.mjs 와 같다(확정 일봉 판정 · 체결가 = 종가/시가 · 업종 = 현재 스냅샷). 계약: 매매 경로 아님 · test-gate 미등록 · state/ 쓰기 0 · 호출 0.
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { COMMISSION_PCT_DEFAULT } from '../seed-strategies.mjs'
import { BT_DIR } from './bt-paths.mjs'
import { costOf } from './close-bet-cost.mjs'
import { loadPeerMaps, run as runDaily } from './close-bet.mjs'

const inC = (c) => c.top && c.chg >= 0.03 && c.chg <= 0.15
const wickOK = (c) => c.upperWick !== null && c.upperWick >= 0.4
const BIL = 1e8 // 억원

/** 표 정의 — base(후보) · buckets: [라벨, 술어] (사전 고정). */
export const TABLES = {
  T1: {
    title: '윗꼬리 비율 (기준 C)',
    base: inC,
    buckets: [
      ['0~20%', (c) => c.upperWick !== null && c.upperWick < 0.2],
      ['20~40%', (c) => c.upperWick >= 0.2 && c.upperWick < 0.4],
      ['40~50%', (c) => c.upperWick >= 0.4 && c.upperWick < 0.5],
      ['50~60%', (c) => c.upperWick >= 0.5 && c.upperWick < 0.6],
      ['60~80%', (c) => c.upperWick >= 0.6 && c.upperWick < 0.8],
      ['80% 이상', (c) => c.upperWick >= 0.8],
    ],
  },
  T2: {
    title: '고가 대비 밀린 폭 (기준 C)',
    base: inC,
    buckets: [
      ['0~1%', (c) => c.drop < 0.01],
      ['1~2%', (c) => c.drop >= 0.01 && c.drop < 0.02],
      ['2~4%', (c) => c.drop >= 0.02 && c.drop < 0.04],
      ['4~6%', (c) => c.drop >= 0.04 && c.drop < 0.06],
      ['6~10%', (c) => c.drop >= 0.06 && c.drop < 0.1],
      ['10% 이상', (c) => c.drop >= 0.1],
    ],
  },
  T3: {
    title: '등락률 (기준 상위 30 ∧ 윗꼬리 ≥ 40%)',
    base: (c) => c.top && wickOK(c),
    buckets: [
      ['+3~5%', (c) => c.chg >= 0.03 && c.chg < 0.05],
      ['+5~8%', (c) => c.chg >= 0.05 && c.chg < 0.08],
      ['+8~11%', (c) => c.chg >= 0.08 && c.chg < 0.11],
      ['+11~15%', (c) => c.chg >= 0.11 && c.chg <= 0.15],
      ['+15~29%', (c) => c.chg > 0.15 && !c.isLimit],
    ],
  },
  T4: {
    title: '거래대금 (기준 +3~15% ∧ 윗꼬리 ≥ 40% · 상위 제한 없음)',
    base: (c) => c.chg >= 0.03 && c.chg <= 0.15 && wickOK(c),
    buckets: [
      ['50억 미만', (c) => c.value < 50 * BIL],
      ['50~100억', (c) => c.value >= 50 * BIL && c.value < 100 * BIL],
      ['100~300억', (c) => c.value >= 100 * BIL && c.value < 300 * BIL],
      ['300~1000억', (c) => c.value >= 300 * BIL && c.value < 1000 * BIL],
      ['1000억 이상', (c) => c.value >= 1000 * BIL],
    ],
  },
  T5: {
    title: '신호 겹침 (기준 C)',
    base: inC,
    buckets: [
      ['둘 다 아님', (c) => !wickOK(c) && !c.sectorPeer],
      ['업종 짝꿍만', (c) => !wickOK(c) && c.sectorPeer],
      ['막판 밀림만', (c) => wickOK(c) && !c.sectorPeer],
      ['둘 다', (c) => wickOK(c) && c.sectorPeer],
    ],
  },
}

const pct = (x, d = 3) => Number((x * 100).toFixed(d))

export function collect({ loadFrom, from, to, peers, fee = COMMISSION_PCT_DEFAULT }) {
  const acc = Object.fromEntries(Object.entries(TABLES).map(([k, T]) => [k, T.buckets.map(() => [])]))
  runDaily({
    loadFrom,
    from,
    to,
    peers,
    top: 5,
    onCand: (t, c) => {
      const x = { ...c, drop: c.bar?.high > 0 ? 1 - c.close / c.bar.high : null }
      const row = { r: c.rOpen, net: c.rOpen - costOf(t, fee, 0), y: t.slice(0, 4) }
      for (const [k, T] of Object.entries(TABLES)) {
        if (!T.base(x)) continue
        T.buckets.forEach(([, pred], i) => {
          if (pred(x)) acc[k][i].push(row)
        })
      }
    },
  })
  const out = {}
  for (const [k, T] of Object.entries(TABLES)) {
    out[k] = {
      title: T.title,
      rows: T.buckets.map(([label], i) => {
        const xs = acc[k][i]
        const n = xs.length
        const years = {}
        for (const x of xs) (years[x.y] ??= []).push(x.r)
        return n
          ? {
              label,
              n,
              winRate: pct(xs.filter((x) => x.r > 0).length / n, 1),
              meanGross: pct(xs.reduce((s, x) => s + x.r, 0) / n),
              meanNetS1: pct(xs.reduce((s, x) => s + x.net, 0) / n),
              byYear: Object.fromEntries(Object.entries(years).map(([y, v]) => [y, { n: v.length, mean: pct(v.reduce((s, r) => s + r, 0) / v.length, 2) }])),
            }
          : { label, n: 0 }
      }),
    }
  }
  return out
}

function print(res, meta) {
  const log = (s) => process.stdout.write(`${s}\n`)
  const pad = (v, w) => String(v ?? '-').padStart(w)
  log(`강도별 표 · ${meta.from ?? '처음'}~${meta.to ?? '끝'} · 종가 매수 → 익일 시가 매도 · 순 S1 = 연도별 거래세 + 수수료 편도 ${COMMISSION_PCT_DEFAULT}%`)
  log(`짝꿍 원천: ${meta.peerNotes.join(' · ')}`)
  for (const T of Object.values(res)) {
    const years = [...new Set(T.rows.flatMap((r) => Object.keys(r.byYear ?? {})))].sort()
    log('')
    log(`[${T.title}]`)
    log(`  구간         |     건수 | 승률% | 평균(총)% | 순 S1% | 연도별 평균(총)%: ${years.join(' ')}`)
    for (const r of T.rows) {
      if (!r.n) {
        log(`  ${r.label.padEnd(12)} | 0건`)
        continue
      }
      log(`  ${r.label.padEnd(12)} | ${pad(r.n, 8)} | ${pad(r.winRate, 5)} | ${pad(r.meanGross, 8)} | ${pad(r.meanNetS1, 6)} | ${years.map((y) => pad(r.byYear[y]?.mean, 6)).join(' ')}`)
    }
  }
  log('')
  log('※ 기준값을 고르는 표가 아니다 — 세기에 따라 효과가 계단처럼 변하는지만 본다. 확정 일봉 판정·체결가 = 종가/시가. 투자 자문 아님.')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2)
  const opt = (k) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : null)
  const peers = await loadPeerMaps()
  const meta = { from: opt('from'), to: opt('to'), peerNotes: peers.notes }
  const res = collect({ loadFrom: opt('load-from'), from: meta.from, to: meta.to, peers })
  print(res, meta)
  const out = join(BT_DIR, `close-bet-dose${opt('tag') ? `-${opt('tag')}` : ''}.json`)
  writeFileSync(out, `${JSON.stringify({ ...meta, tables: res }, null, 2)}\n`)
  process.stdout.write(`→ ${out}\n`)
}
