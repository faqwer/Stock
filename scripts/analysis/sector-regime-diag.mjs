#!/usr/bin/env node
/**
 * 하락장 × 업종 강도 진단 — 시장이 하락장이어도 "강한 업종" 안의 종목은 이후 수익이 나은가 (분석 전용 · 2026-12-03 사용자 요청 1단계)
 *
 *     node scripts/analysis/sector-regime-diag.mjs [--load-from 20150101] [--from 20160101] [--to 20231031] [--tag x]
 *       호출 0 · 원천 raw/(가격 · 지수) + raw-ext/(종목군 시총·상장주식수) + cache/sector-master/*.mst.zip(업종 · 현재 스냅샷) → <BT_DIR>/sector-regime-diag[-tag].json
 *
 * 질문: 운영규칙 3(하락장 신규 진입 금지)을 "업종별 국면" 으로 바꾸면 의미가 있나 — 그 전에 원천 현상이 있는지만 본다(매매 경로·운영 변경 0).
 * 선행: EG·EH(하락장 × 종목 추세 9방식 표본 밖 0) · EC · DN-5 S1(업종 회전 — 상승장 의존) — 업종 단위 국면 필터는 처음이다.
 *
 * 정의(사전 고정 · ⛔ 결과를 보고 고치지 마라):
 *   국면: 운영과 같은 `regimeFor('default')` · 진입일 e(= d+1) 의 국면 = d 종가까지의 지수로 판정(아침에 아는 값) — e 가 DOWNTREND 인 날이 대상.
 *   종목군(매일 d): swing-turnover-reversal.mjs::crossSectionAt 1벌 — 보통주 · 시총 ≥ 1,000억 · 20일 평균 거래대금 ≥ 10억 · 종가 ≥ MIN_PRICE.
 *   업종: KIS 마스터 업종 코드(close-bet.mjs::loadPeerMaps · 중분류 우선 · 시장별 코드 공간 분리 · 현재 스냅샷).
 *   업종 지수: 그날 종목군 안 구성 종목의 일간 수익률 **동일 가중** 평균을 누적(구성 종목 < 5 인 날은 그 업종 지수 갱신 안 함).
 *   강한 업종(d 종가 기준): 업종 지수 ≥ 그 지수의 20일 단순이동평균 ∧ 20일 이력 있음 ∧ 그날 구성 종목 ≥ 5.
 *   전방 수익: e 시가 매수 → d+5 종가(5거래일) · d+20 종가(20거래일) · 창 안 일간 ±31% 초과(권리 이벤트 추정)·봉 결측은 제외.
 *   초과 수익: 같은 날 종목군 전체 평균 대비(시장 방향 제거).
 * 통과 기준(사전 고정 · 두 구간 모두): ① 하락장 날 강한 업종 20일 평균 − 약한 업종 20일 평균 > 0
 *   ② 하락장 날 강한 업종 20일 평균(절대) > 0.26%(연도별 거래세+수수료 왕복 근사). 둘 다면 2단계(DS 러너 가상 모드 · 스펙 먼저)로 넘긴다.
 * 2차(2026-12-03 · 1차 결과 열람 **뒤** 추가 — 사후 변형이라 통과해도 증거의 무게는 약하다 · 사용자 *"업종마다 어떤 장인지 따로 판단하면?"*):
 *   업종 국면 = 운영 판정 `decideRegime` 을 업종 지수 1개에 그대로 적용({KOSPI: 업종, KOSDAQ: 업종} · 업종별 히스테리시스 상태 · 60봉 미만·판정 실패 = 판정 없음).
 *   시장 하락장 날에 "업종이 하락장 아님(= 새 규칙이면 진입 허용)" vs "업종도 하락장" 의 20일 전방 비교 + 시장 국면 × 업종 국면 전체 표.
 *   통과(두 구간 모두): ① 허용 쪽 20일 평균 > 차단 쪽 ② 허용 쪽 20일 절대 > 0.26%.
 * 한계: 업종 = 현재 스냅샷(상장폐지·업종 변경 미반영) · 동일 가중 · 20일 창 겹침(관측 독립 아님) · 비용·한도·정원 미반영(진단).
 * 계약: 매매 경로 아님 · test-gate 미등록 · state/ 쓰기 0 · KIS·KRX 호출 0 · ⛔ 원천·산출물 커밋 금지(KRX 약관 §11②)
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { BT_DIR, BT_RAW } from './bt-paths.mjs'
import { loadPeerMaps } from './close-bet.mjs'
import { decideRegime } from '../decide-regime.mjs'
import { indexIndicators, loadPeriod, regimeFor } from './l-backtest-run.mjs'
import { crossSectionAt, readExt } from './swing-turnover-reversal.mjs'

const fin = (v) => typeof v === 'number' && Number.isFinite(v)
const JUMP = 0.31
const MIN_MEMBERS = 5
const MA = 20
export const COST_HURDLE = 0.0026
const pct = (x, d = 3) => (x === null ? null : Number((x * 100).toFixed(d)))
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

/** 전방 수익 — e 시가 → (ei-1+h) 종가 · 창 안 ±31% 초과·결측 = null. */
export function fwd(s, di, h) {
  const ei = di + 1
  const xi = di + h
  if (xi >= s.bars.length || ei >= s.bars.length) return null
  const o = s.bars[ei].open
  const c = s.bars[xi].close
  if (!(o > 0) || !(c > 0)) return null
  for (let k = di + 1; k <= xi; k++) {
    const a = s.bars[k - 1].close, b = s.bars[k].close
    if (!(a > 0) || !(b > 0) || Math.abs(b / a - 1) > JUMP) return null
  }
  return c / o - 1
}

export function run({ rawDir = BT_RAW, loadFrom = null, from = null, to = null, peers }) {
  if (!peers?.sector) throw new Error('업종 원천 없음 — node scripts/analysis/sector-master-probe.mjs 를 먼저 돌려라(공개 다운로드 · 앱키 불요)')
  const P = loadPeriod({ rawDir, loadFrom, to })
  const { tradingDays, series, byDay, idx } = P
  // 국면(진입일 기준 · d 종가까지)
  const regimeAt = new Map()
  const st = {}
  for (let di = 1; di < tradingDays.length; di++) {
    const ind = {}
    for (const m of ['KOSPI', 'KOSDAQ']) ind[m] = indexIndicators(idx[m].slice(0, di).map((x) => x.close))
    const r = regimeFor('default', ind, st)
    regimeAt.set(tradingDays[di], r.ok ? r.regime : null)
  }
  const level = new Map() // 업종 → 누적 지수 이력 [{d, v}]
  const secState = new Map() // 업종 → 직전 국면(히스테리시스)
  const REGS = ['UPTREND', 'SIDEWAYS', 'CORRECTION', 'DOWNTREND']
  const grid = Object.fromEntries(['DOWN', 'OTHER'].map((m) => [m, Object.fromEntries([...REGS, 'NA'].map((r) => [r, []]))]))
  const byYear2 = {}
  const groups = { DOWN: { strong: [], weak: [], days: 0, strongSectorShare: [] }, OTHER: { strong: [], weak: [], days: 0, strongSectorShare: [] } }
  const byYear = {}
  let extMissing = 0
  for (let di = 1; di + 20 < tradingDays.length; di++) {
    const d = tradingDays[di]
    const ext = readExt(d)
    if (!ext) {
      extMissing++
      continue
    }
    const cross = crossSectionAt({ series, byDay, y: d, ext })
    // 업종 지수 갱신(그날 종목군 · 동일 가중 일간 수익률)
    const members = new Map()
    for (const x of cross) {
      const sc = peers.sector.get(x.tk)
      if (!sc) continue
      const p0 = x.s.bars[x.yi - 1]?.close
      const p1 = x.s.bars[x.yi].close
      if (!(p0 > 0) || Math.abs(p1 / p0 - 1) > JUMP) continue
      if (!members.has(sc)) members.set(sc, [])
      members.get(sc).push({ x, r: p1 / p0 - 1 })
    }
    const strongSet = new Set()
    const secRegime = new Map()
    let eligibleSectors = 0
    for (const [sc, ms] of members) {
      const hist = level.get(sc) ?? []
      if (ms.length >= MIN_MEMBERS) {
        const prev = hist.length ? hist.at(-1).v : 1
        hist.push({ d, v: prev * (1 + mean(ms.map((m) => m.r))) })
        level.set(sc, hist)
      }
      if (ms.length >= MIN_MEMBERS && hist.length >= 60 && hist.at(-1).d === d) {
        const ind = indexIndicators(hist.map((h) => h.v))
        const rg = decideRegime({ KOSPI: ind, KOSDAQ: ind }, secState.get(sc) ?? null)
        if (rg.ok) {
          secState.set(sc, rg.regime)
          secRegime.set(sc, rg.regime)
        }
      }
      if (ms.length >= MIN_MEMBERS && hist.length >= MA && hist.at(-1).d === d) {
        eligibleSectors++
        const sma = mean(hist.slice(-MA).map((h) => h.v))
        if (hist.at(-1).v >= sma) strongSet.add(sc)
      }
    }
    if ((from && d < from) || (to && d > to)) continue
    const e = tradingDays[di + 1]
    const reg = regimeAt.get(e)
    if (!reg) continue
    const g = groups[reg === 'DOWNTREND' ? 'DOWN' : 'OTHER']
    g.days++
    if (eligibleSectors) g.strongSectorShare.push(strongSet.size / eligibleSectors)
    // 전방 수익 · 같은 날 종목군 평균 대비 초과
    const rows = []
    for (const [sc, ms] of members) {
      if (ms.length < MIN_MEMBERS) continue
      for (const { x } of ms) {
        const r5 = fwd(x.s, x.yi, 5)
        const r20 = fwd(x.s, x.yi, 20)
        if (r5 === null || r20 === null) continue
        rows.push({ strong: strongSet.has(sc), sreg: secRegime.get(sc) ?? 'NA', r5, r20 })
      }
    }
    if (rows.length < 30) continue
    const m5 = mean(rows.map((r) => r.r5)), m20 = mean(rows.map((r) => r.r20))
    const y = d.slice(0, 4)
    for (const r of rows) {
      const rec = { r5: r.r5, r20: r.r20, x5: r.r5 - m5, x20: r.r20 - m20 }
      g[r.strong ? 'strong' : 'weak'].push(rec)
      if (reg === 'DOWNTREND') ((byYear[y] ??= { strong: [], weak: [], days: new Set() })[r.strong ? 'strong' : 'weak']).push(rec), byYear[y].days.add(d)
      grid[reg === 'DOWNTREND' ? 'DOWN' : 'OTHER'][r.sreg].push(rec)
      if (reg === 'DOWNTREND' && r.sreg !== 'NA') ((byYear2[y] ??= { allowed: [], blocked: [] })[r.sreg === 'DOWNTREND' ? 'blocked' : 'allowed']).push(rec)
    }
  }
  const sum = (xs) => ({
    n: xs.length,
    mean5: pct(mean(xs.map((x) => x.r5))),
    mean20: pct(mean(xs.map((x) => x.r20))),
    win20: xs.length ? pct(xs.filter((x) => x.r20 > 0).length / xs.length, 1) : null,
    excess5: pct(mean(xs.map((x) => x.x5))),
    excess20: pct(mean(xs.map((x) => x.x20))),
  })
  const out = { extMissing, groups: {}, byYearDown: {} }
  for (const [k, g] of Object.entries(groups)) {
    out.groups[k] = { days: g.days, avgStrongSectorSharePct: pct(mean(g.strongSectorShare), 1), strong: sum(g.strong), weak: sum(g.weak) }
  }
  for (const [y, v] of Object.entries(byYear).sort()) out.byYearDown[y] = { days: v.days.size, strong: sum(v.strong), weak: sum(v.weak) }
  const D = out.groups.DOWN
  const spread = D.strong.mean20 !== null && D.weak.mean20 !== null ? D.strong.mean20 - D.weak.mean20 : null
  out.criteria = {
    spread20Pct: spread === null ? null : Number(spread.toFixed(3)),
    c1_strongBeatsWeak: spread !== null && spread > 0,
    c2_strongAbsAboveCost: D.strong.mean20 !== null && D.strong.mean20 > COST_HURDLE * 100,
  }
  out.criteria.pass = out.criteria.c1_strongBeatsWeak && out.criteria.c2_strongAbsAboveCost
  // 2차 — 업종 국면
  out.sectorRegime = { grid: Object.fromEntries(Object.entries(grid).map(([m, g]) => [m, Object.fromEntries(Object.entries(g).map(([r, xs]) => [r, sum(xs)]))])) }
  const allowed = [...grid.DOWN.UPTREND, ...grid.DOWN.SIDEWAYS, ...grid.DOWN.CORRECTION]
  const A = sum(allowed), Bk = sum(grid.DOWN.DOWNTREND)
  const sp2 = A.mean20 !== null && Bk.mean20 !== null ? A.mean20 - Bk.mean20 : null
  out.sectorRegime.down = { allowed: A, blocked: Bk }
  out.sectorRegime.byYearDown = Object.fromEntries(Object.entries(byYear2).sort().map(([y, v]) => [y, { allowed: sum(v.allowed), blocked: sum(v.blocked) }]))
  out.sectorRegime.criteria = { spread20Pct: sp2 === null ? null : Number(sp2.toFixed(3)), c1_allowedBeatsBlocked: sp2 !== null && sp2 > 0, c2_allowedAbsAboveCost: A.mean20 !== null && A.mean20 > COST_HURDLE * 100 }
  out.sectorRegime.criteria.pass = out.sectorRegime.criteria.c1_allowedBeatsBlocked && out.sectorRegime.criteria.c2_allowedAbsAboveCost
  return out
}

function print(r, meta) {
  const log = (s) => process.stdout.write(`${s}\n`)
  const pad = (v, w) => String(v ?? '-').padStart(w)
  log(`하락장 × 업종 강도 진단 · ${meta.from ?? '처음'}~${meta.to ?? '끝'} · raw-ext 결측일 ${r.extMissing} · 업종 원천: ${meta.peerNotes.join(' · ')}`)
  log('강한 업종 = 업종 지수(종목군 동일 가중) ≥ 20일선 · 전방 = 다음 날 시가 매수 → 5·20거래일 종가 · 초과 = 같은 날 종목군 평균 대비')
  log('')
  log('  국면(진입일)   | 날수 | 강한 업종 비중% | 묶음   |     n | 5일 평균% | 20일 평균% | 20일 승률% | 5일 초과% | 20일 초과%')
  for (const [k, g] of Object.entries(r.groups)) {
    for (const s of ['strong', 'weak']) {
      const x = g[s]
      log(`  ${(k === 'DOWN' ? '하락장' : '그 외').padEnd(12)} | ${pad(g.days, 4)} | ${pad(g.avgStrongSectorSharePct, 14)} | ${s === 'strong' ? '강한  ' : '약한  '} | ${pad(x.n, 5)} | ${pad(x.mean5, 8)} | ${pad(x.mean20, 9)} | ${pad(x.win20, 9)} | ${pad(x.excess5, 8)} | ${pad(x.excess20, 9)}`)
    }
  }
  log('')
  log('[하락장 날 · 연도별] 칸 = 날수 · 강한 20일 평균% / 약한 20일 평균% (강한 n / 약한 n)')
  for (const [y, v] of Object.entries(r.byYearDown)) log(`  ${y} | ${pad(v.days, 3)}일 | ${pad(v.strong.mean20, 7)} / ${pad(v.weak.mean20, 7)} (${v.strong.n} / ${v.weak.n})`)
  log('')
  const c = r.criteria
  log(`[사전 기준] ① 강한 − 약한 20일 = ${c.spread20Pct}%p → ${c.c1_strongBeatsWeak ? '충족' : '미충족'} · ② 강한 20일 절대 > ${COST_HURDLE * 100}% → ${c.c2_strongAbsAboveCost ? '충족' : '미충족'} · 이 구간 ${c.pass ? '통과' : '미통과'}(두 구간 모두 통과해야 2단계)`)
  const S = r.sectorRegime
  const LAB = { UPTREND: '상승', SIDEWAYS: '횡보', CORRECTION: '조정', DOWNTREND: '하락', NA: '판정없음' }
  log('')
  log('[2차 · 업종별 국면] 업종 지수에 운영 국면 판정을 그대로 적용 — 칸 = n · 20일 평균% · 20일 승률% · 20일 초과%')
  log(`  시장 \\ 업종 | ${Object.keys(LAB).map((k) => pad(LAB[k], 26)).join(' |')}`)
  for (const [m, g] of Object.entries(S.grid)) log(`  ${(m === 'DOWN' ? '시장 하락장' : '시장 그 외').padEnd(10)} | ${Object.keys(LAB).map((k) => pad(g[k].n ? `${g[k].n} · ${g[k].mean20} · ${g[k].win20} · ${g[k].excess20}` : '-', 26)).join(' |')}`)
  log('')
  log(`  시장 하락장 날 · 업종 하락장 아님(허용) ${S.down.allowed.n} · 20일 ${S.down.allowed.mean20}% / 업종도 하락장(차단) ${S.down.blocked.n} · 20일 ${S.down.blocked.mean20}%`)
  log(`  연도별(허용 / 차단 20일 평균%): ${Object.entries(S.byYearDown).map(([y, v]) => `${y} ${v.allowed.mean20}/${v.blocked.mean20}`).join(' · ')}`)
  const c2 = S.criteria
  log(`[2차 사전 기준] ① 허용 − 차단 20일 = ${c2.spread20Pct}%p → ${c2.c1_allowedBeatsBlocked ? '충족' : '미충족'} · ② 허용 20일 절대 > ${COST_HURDLE * 100}% → ${c2.c2_allowedAbsAboveCost ? '충족' : '미충족'} · 이 구간 ${c2.pass ? '통과' : '미통과'}(사후 변형 · 두 구간 모두 통과해야 2단계)`)
  log('※ 업종 = 현재 스냅샷 · 동일 가중 · 20일 창 겹침 · 비용·한도 미반영(진단). 투자 자문 아님.')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2)
  const opt = (k) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : null)
  const peers = await loadPeerMaps()
  const meta = { from: opt('from'), to: opt('to'), peerNotes: peers.notes }
  const r = run({ loadFrom: opt('load-from'), from: meta.from, to: meta.to, peers })
  print(r, meta)
  const out = join(BT_DIR, `sector-regime-diag${opt('tag') ? `-${opt('tag')}` : ''}.json`)
  writeFileSync(out, `${JSON.stringify({ ...meta, ...r }, null, 2)}\n`)
  process.stdout.write(`→ ${out}\n`)
}
