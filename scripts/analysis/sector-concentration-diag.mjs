#!/usr/bin/env node
/**
 * 업종 집중 진단 — 같은 업종 종목을 동시에 들고 있을 때 진입한 거래가 실제로 나빴는가 · 같은 업종 손실이 같은 날 몰렸는가
 * (분석 전용 · 2026-12-05 사용자 *"업종 집중 진단부터 만들자"* · 단서: TradingAgents 의 포트폴리오 위험 몫·동종 업종 묶음 · EQ 기록 §16)
 *
 *     node scripts/analysis/sector-concentration-diag.mjs [--file <ds-account 파일명 또는 runId 앞부분>] [--run 보수|낙관] [--tag x]
 *       호출 0 · DS 러너(`ds-account-run.mjs --single …`)가 남긴 상세 파일의 tradeList + cache/sector-master 업종 코드
 *       (--file 생략 = BT_DIR 의 가장 최근 ds-account-*Z-*.json) → <BT_DIR>/sector-concentration-diag[-tag].json
 *
 * 정의(사전 고정 · 결과 보기 전):
 *   대상 = 월간 보유(core)·ETF 를 뺀 거래(단기·L1). 업종 = close-bet.mjs::loadPeerMaps 의 시장별 업종 코드 1벌.
 *   보유 구간 = 진입일 ≤ d < 청산일(청산일 당일은 이미 나간 것으로 본다 — 보수적으로 "겹침" 을 적게 센다).
 *   **겹침 진입** = 진입하는 날 같은 업종의 다른 대상 포지션이 이미 열려 있었다(같은 날 진입끼리는 tradeList 순서상 앞선 것을 먼저 들고 있던 것으로 본다).
 *     겹침 진입을 빼는 것 = "업종당 1종목" 상한의 1차 근사(뺀 자리의 자금 재배치·다른 후보 대체 미반영).
 *   **단독 진입** = 업종은 알지만 같은 업종 보유가 없었다. **미상** = 업종 코드 없음(상장폐지·미분류) — 비교에서 뺀다.
 *   **동반 손실 묶음** = 같은 청산일 · 같은 업종 · 손실(ret < 0) 거래가 2건 이상. 그 손익 합계가 전체 손실에서 차지하는 몫을 센다.
 * 판정(사전 고정 · 단기·L1 몫 각각 · 몫 판정은 진입한 거래의 몫 기준 · "이미 열린" 포지션은 두 몫 모두 센다 — 집중은 계좌 단위다):
 *   겹침 진입이 그 몫 거래의 10% 이상 ∧ 겹침 거래당 평균 < 단독 거래당 평균 ∧ 겹침 손익 합계 < 0 이면 "상한 후보" — 정식 재현(DS 러너에
 *   업종 상한을 넣은 재실행 · 별도 스펙 · 사용자 승인)으로 넘긴다. 아니면 "효과 없음"(10% 미만이면 "드묾").
 * 한계: 업종 코드는 **현재** 마스터 파일 기준(과거 분류 변경·상장폐지 종목 미반영 → 미상) · 1차 근사 · 시뮬레이터 거래 정의를 그대로 받는다
 *   · 손절/익절 구분 없이 ret 부호로 손실을 판정한다(청산 사유 INTRADAY 가 둘을 가르지 않는다).
 * 계약: 매매 경로 아님 · test-gate 미등록 · state/ 쓰기 0 · 호출 0 · ⛔ 원천·산출물 커밋 금지(KRX 약관 §11②)
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { BT_DIR } from './bt-paths.mjs'
import { loadPeerMaps } from './close-bet.mjs'
import { newestDetail } from './overheat-filter-diag.mjs'

const ymd = (d) => String(d ?? '').replaceAll('-', '')
const pct = (x, d = 3) => Number((x * 100).toFixed(d))
const MIN_SHARE = 0.1

/** 거래마다 { tag: 'overlap'|'solo'|'unknown'|'excluded', sector, peers } — peers = 진입 시 같은 업종 열린 포지션 수. */
export function tagOverlap(trades, sectorOf) {
  const target = (t) => t.bucket !== 'core' && !t.etf
  const idx = trades.map((t, i) => i).filter((i) => target(trades[i]))
  // 진입일 순(같은 날은 tradeList 순) — 열린 포지션 판정은 앞선 진입만 본다
  idx.sort((a, b) => ymd(trades[a].day).localeCompare(ymd(trades[b].day)) || a - b)
  const out = trades.map((t) => ({ tag: target(t) ? 'unknown' : 'excluded', sector: null, peers: 0 }))
  const open = [] // { i, sector, exit }
  for (const i of idx) {
    const t = trades[i]
    const d = ymd(t.day)
    for (let k = open.length - 1; k >= 0; k--) if (!(open[k].exit > d)) open.splice(k, 1)
    const sector = sectorOf(t.ticker)
    const exit = ymd(t.exitDay) || '99999999'
    if (sector) {
      const peers = open.filter((o) => o.sector === sector).length
      out[i] = { tag: peers > 0 ? 'overlap' : 'solo', sector, peers }
    }
    if (exit > d) open.push({ i, sector, exit })
  }
  return out
}

const stat = (xs) =>
  xs.length
    ? {
        n: xs.length,
        meanRet: pct(xs.reduce((a, x) => a + x.ret, 0) / xs.length),
        lossRate: pct(xs.filter((x) => x.ret < 0).length / xs.length, 1),
        pnlKRW: Math.round(xs.reduce((a, x) => a + (x.pnlKRW ?? 0), 0)),
      }
    : { n: 0 }

export function summarize(trades, tags) {
  const out = {}
  for (const b of ['short', 'l1']) {
    const G = { overlap: [], solo: [], unknown: [] }
    trades.forEach((t, i) => {
      if ((t.bucket ?? 'short') === b && tags[i].tag !== 'excluded') G[tags[i].tag].push(t)
    })
    const s = Object.fromEntries(Object.entries(G).map(([k, xs]) => [k, stat(xs)]))
    const all = G.overlap.length + G.solo.length + G.unknown.length
    const share = all ? G.overlap.length / all : 0
    const total = Object.values(s).reduce((a, x) => a + (x.pnlKRW ?? 0), 0)
    let verdict
    if (!s.overlap.n || !s.solo.n) verdict = '표본 없음'
    else if (share < MIN_SHARE) verdict = '드묾'
    else verdict = s.overlap.meanRet < s.solo.meanRet && s.overlap.pnlKRW < 0 ? '상한 후보' : '효과 없음'
    // 겹침 정도별(같은 업종 이미 1개 · 2개 이상)
    const byPeers = {}
    trades.forEach((t, i) => {
      if ((t.bucket ?? 'short') !== b || tags[i].tag !== 'overlap') return
      ;(byPeers[tags[i].peers >= 2 ? '2+' : '1'] ??= []).push(t)
    })
    out[b] = {
      ...s,
      overlapShare: pct(share, 1),
      totalPnlKRW: total,
      pnlWithoutOverlapKRW: total - (s.overlap.pnlKRW ?? 0),
      byPeers: Object.fromEntries(Object.entries(byPeers).map(([k, xs]) => [k, stat(xs)])),
      verdict,
    }
  }
  return out
}

/** 같은 청산일 · 같은 업종 · 손실 2건 이상 묶음. */
export function coLoss(trades, tags) {
  const g = new Map()
  let lossSum = 0
  trades.forEach((t, i) => {
    if (tags[i].tag === 'excluded' || !(t.ret < 0)) return
    lossSum += t.pnlKRW ?? 0
    if (!tags[i].sector || !t.exitDay) return
    const k = `${ymd(t.exitDay)}|${tags[i].sector}`
    if (!g.has(k)) g.set(k, [])
    g.get(k).push(t)
  })
  const clusters = [...g.entries()].filter(([, xs]) => xs.length >= 2)
  const cSum = clusters.reduce((a, [, xs]) => a + xs.reduce((s, x) => s + (x.pnlKRW ?? 0), 0), 0)
  const worst = clusters
    .map(([k, xs]) => ({ day: k.split('|')[0], sector: k.split('|')[1], n: xs.length, pnlKRW: Math.round(xs.reduce((s, x) => s + (x.pnlKRW ?? 0), 0)) }))
    .sort((a, b) => a.pnlKRW - b.pnlKRW)
    .slice(0, 5)
  return {
    clusters: clusters.length,
    tradesInClusters: clusters.reduce((a, [, xs]) => a + xs.length, 0),
    clusterLossKRW: Math.round(cSum),
    totalLossKRW: Math.round(lossSum),
    clusterLossShare: lossSum ? pct(cSum / lossSum, 1) : null,
    worst,
  }
}

function print(res, co, meta) {
  const log = (s) => process.stdout.write(`${s}\n`)
  const won = (v) => (typeof v === 'number' ? `${(v / 1e4).toFixed(0)}만` : '-')
  const c = (s) => (s?.n ? `${s.n}건 · 평균 ${s.meanRet}% · 손실률 ${s.lossRate}% · ${won(s.pnlKRW)}` : '-')
  log(`업종 집중 진단 · ${meta.file} · ${meta.run} · 기간 ${meta.period?.join(' ~ ') ?? '?'} · 대상 거래 ${meta.n}건(코어·ETF 제외) · 업종 미상 ${meta.unknown}`)
  log(`업종 원천: ${meta.notes.join(' · ')}`)
  log('정의: 겹침 = 진입 시 같은 업종 단기·L1 포지션이 이미 열려 있었다 · 단독 = 없었다 · 겹침을 빼는 것 = "업종당 1종목" 상한의 1차 근사')
  for (const [b, x] of Object.entries(res)) {
    log('')
    log(`[${b}] 겹침 비율 ${x.overlapShare}% · 판정 ${x.verdict}`)
    log(`  겹침  ${c(x.overlap)}`)
    for (const [k, s] of Object.entries(x.byPeers)) log(`    └ 같은 업종 이미 ${k}개  ${c(s)}`)
    log(`  단독  ${c(x.solo)}`)
    log(`  미상  ${c(x.unknown)}`)
    log(`  손익 합계 ${won(x.totalPnlKRW)} → 겹침 제외 ${won(x.pnlWithoutOverlapKRW)}`)
  }
  log('')
  log(`동반 손실(같은 청산일·같은 업종 손실 2건 이상): 묶음 ${co.clusters}개 · 거래 ${co.tradesInClusters}건 · 손실 ${won(co.clusterLossKRW)} / 전체 손실 ${won(co.totalLossKRW)} (${co.clusterLossShare ?? '-'}%)`)
  for (const w of co.worst) log(`  ${w.day} ${w.sector} ${w.n}건 ${won(w.pnlKRW)}`)
  log('')
  log('※ 1차 근사(뺀 자리의 자금 재배치 미반영) · 업종은 현재 마스터 기준 · "상한 후보" 는 정식 재현(별도 스펙)으로 넘길 근거일 뿐 운영 반영 근거가 아니다. 투자 자문 아님.')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2)
  const opt = (k) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : null)
  const pick = (v) => {
    if (v.includes('/') || v.includes('\\')) return v
    if (existsSync(join(BT_DIR, v))) return join(BT_DIR, v)
    // runId 앞부분만 줘도 된다(예: --file 20261202T234532Z) — 정확히 1개만 맞아야 한다
    const xs = readdirSync(BT_DIR).filter((f) => f.startsWith(`ds-account-${v}`) && f.endsWith('.json'))
    if (xs.length !== 1) throw new Error(`--file ${v} — ${BT_DIR} 에서 맞는 ds-account 파일이 ${xs.length}개다`)
    return join(BT_DIR, xs[0])
  }
  const file = opt('file') ? pick(opt('file')) : newestDetail()
  const runKey = opt('run') ?? '보수'
  const D = JSON.parse(readFileSync(file, 'utf8'))
  const trades = D.runs?.[runKey]?.tradeList
  if (!Array.isArray(trades) || !trades.length) throw new Error(`${file} 의 runs.${runKey}.tradeList 가 비었다`)
  const peers = await loadPeerMaps()
  if (!peers.sector) throw new Error(`업종 원천 없음 — cache/sector-master 의 kospi_code·kosdaq_code.mst.zip 확인 (${peers.notes.join(' · ')})`)
  const sectorOf = (tk) => peers.sector.get(String(tk)) ?? null
  const tags = tagOverlap(trades, sectorOf)
  const res = summarize(trades, tags)
  const co = coLoss(trades, tags)
  const meta = {
    file,
    run: runKey,
    period: D.period ?? null,
    n: tags.filter((t) => t.tag !== 'excluded').length,
    unknown: tags.filter((t) => t.tag === 'unknown').length,
    notes: peers.notes,
  }
  print(res, co, meta)
  const out = join(BT_DIR, `sector-concentration-diag${opt('tag') ? `-${opt('tag')}` : ''}.json`)
  writeFileSync(out, `${JSON.stringify({ ...meta, buckets: res, coLoss: co }, null, 2)}\n`)
  process.stdout.write(`→ ${out}\n`)
}
