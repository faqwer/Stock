#!/usr/bin/env node
/**
 * DN-8 §9.3 parity — 운영 판정 함수(`engine/leaderL1.mjs::judgeL1`)를 백테스트 원천 `raw-ext` 에 그대로 넣어
 * p2020·p2023 의 **모든 주간 판정일 t** 에서 ① 상위 5(순서 포함) ② `LEAD_ON(t)` 를 참조 구현과 대조한다(호출 0 · mini_pc 1회).
 *
 *     node --max-old-space-size=8192 scripts/analysis/dn8-l1-parity.mjs [--master <kospi_code.mst 또는 .zip>]   # 생략 = cache/master/kospi_code.mst.zip
 *     node --max-old-space-size=8192 scripts/analysis/dn8-l1-parity.mjs --rank-only                              # 업종 마스터 없이 ① 만
 *
 * 참조 = 순위 `dn5-swing.mjs` S3c 식(287-299 · 여기 사본은 그 식의 재현이다 — 판정 함수는 고치지 않았다 · D2) ·
 *        LEAD_ON `dn6-leader-pead.mjs::leadOnSeries`(import). 운영 = 판정일 t 로 끝나는 316 거래일 창.
 * 합격 = 불일치 0, 또는 불일치 전부가 "창 안 봉 수 < 252(장기 거래정지)" · "|D − 중앙값| < 1e-12" · 부동소수 동률(엇갈린 쌍의 ratio 차이가
 *        참조·운영 양쪽 모두 |Δ| < 1e-12 · 2026-11-10 사용자 승인)로 설명. 설명 안 되는 1건 = 배포 차단.
 * ⛔ test-gate 미등록 · state/ 무접촉 · 원천 커밋 금지(KRX 약관). 면책: 분석 도구이며 투자 자문이 아니다.
 */

import { pathToFileURL } from 'node:url'

import { adjustedSeries as adjustedSeriesOf, judgeL1, SNAPSHOT_DAYS, TOP_N, weekKey } from '../../engine/leaderL1.mjs'
import { cachePath } from '../../engine/paths.mjs'
import { loadExt } from './dn-h5b.mjs'
import { PERIODS } from './dn-h5.mjs'
import { leadOnSeries } from './dn6-leader-pead.mjs'
import { loadSectors, topByMcap } from './dn5-swing.mjs'

const iso = (ymd) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`

/** 참조 ratio(전 이력 수정 봉 · 마지막 252봉) — 없으면 null. */
function refRatio(d, tk, t) {
  const s = d.series.get(tk)
  const i = s?.at.get(t)
  if (i === undefined) return null
  const h = s.bars.slice(Math.max(0, i - 251), i + 1)
  return h.length < 252 ? null : h.at(-1).close / Math.max(...h.map((x) => x.close))
}

/** 참조 순위 — dn5-swing S3c 와 같은 식(전 이력 수정 봉 · 마지막 252봉). */
function refTop(d, t) {
  const ranked = []
  for (const { tk } of topByMcap(d.byDay.get(t), ['KOSPI', 'KOSDAQ'], 200)) {
    const s = d.series.get(tk)
    const i = s?.at.get(t)
    if (i === undefined) continue
    const h = s.bars.slice(Math.max(0, i - 251), i + 1)
    if (h.length < 252) continue
    ranked.push({ tk, ratio: h.at(-1).close / Math.max(...h.map((x) => x.close)) })
  }
  ranked.sort((a, b) => b.ratio - a.ratio || (a.tk < b.tk ? -1 : 1))
  return ranked.slice(0, TOP_N).map((x) => x.tk)
}

async function main() {
  const args = process.argv.slice(2)
  const rankOnly = args.includes('--rank-only')
  const mi = args.indexOf('--master')
  const sectors = rankOnly ? null : await loadSectors(mi >= 0 ? args[mi + 1] : cachePath('master', 'kospi_code.mst.zip'))
  if (sectors) console.log(`[업종] 마스터 ${sectors.size}종목`)
  const report = { checked: 0, rankMismatch: [], leadMismatch: [], unexplained: [] }
  for (const P of PERIODS.filter((p) => p.tag === 'p2020' || p.tag === 'p2023')) {
    const d = loadExt(P)
    const ref = sectors ? leadOnSeries(d, sectors) : null
    const { tradingDays } = d
    for (let di = SNAPSHOT_DAYS - 1; di + 1 < tradingDays.length; di++) {
      const t = tradingDays[di]
      if (t < P.from || (P.to && t > P.to)) continue
      if (weekKey(iso(tradingDays[di + 1])) === weekKey(iso(t))) continue
      const days = tradingDays.slice(di - SNAPSHOT_DAYS + 1, di + 1).map((date) => ({ date, ...d.byDay.get(date) }))
      const r = judgeL1({ days, sectors })
      report.checked++
      if (!r.ok) {
        report.unexplained.push({ t, why: `운영 판정 불가: ${r.reason}` })
        continue
      }
      const want = refTop(d, t)
      const got = r.top.map((x) => x.ticker)
      if (want.join() !== got.join()) {
        // 설명: 참조 상위에 있으나 창 안 봉 수 < 252 인 종목(장기 거래정지)
        const winDates = new Set(days.map((x) => x.date))
        const short = want.filter((tk) => !got.includes(tk) && d.series.get(tk).bars.filter((b) => winDates.has(b.date)).length < 252)
        // 부동소수 동률(floatTie · 2026-11-10 사용자 승인 허용 범주) — 순서가 엇갈린 종목 쌍마다 두 종목의 ratio 차이가
        //   참조·운영 계산 **양쪽 모두** |Δ| < 1e-12 이면 수학적 동률(52주 고가 같은 값)의 반올림 잡음이다.
        //   엇갈린 쌍 = 합집합에서 참조 순서(참조 상위 5 → 그 밖)와 운영 순서(운영 상위 5 → 그 밖)가 뒤집힌 쌍.
        //   한쪽 상위 5 에만 있는 두 종목의 쌍 = 상위 5 경계(5/6위) 교차.
        const { series: ops } = adjustedSeriesOf(days)
        const opRatio = (tk) => {
          const s = ops.get(tk)
          const i = s?.at.get(t)
          if (i === undefined || i + 1 < 252) return null
          const h = s.bars.slice(i - 251, i + 1)
          return h.at(-1).close / Math.max(...h.map((x) => x.close))
        }
        const union = [...new Set([...want, ...got])]
        const refOrder = [...want, ...got.filter((x) => !want.includes(x))]
        const opOrder = [...got, ...want.filter((x) => !got.includes(x))]
        const pairs = []
        for (let i = 0; i < union.length; i++) {
          for (let j = i + 1; j < union.length; j++) {
            const [a, b] = [union[i], union[j]]
            if (Math.sign(refOrder.indexOf(a) - refOrder.indexOf(b)) !== Math.sign(opOrder.indexOf(a) - opOrder.indexOf(b))) {
              const ra = refRatio(d, a, t), rb = refRatio(d, b, t), oa = opRatio(a), ob = opRatio(b)
              const tied = [ra, rb, oa, ob].every((v) => v !== null) && Math.abs(ra - rb) < 1e-12 && Math.abs(oa - ob) < 1e-12
              const boundary = (want.includes(a) !== got.includes(a)) && (want.includes(b) !== got.includes(b))
              pairs.push({ a, b, refDelta: ra !== null && rb !== null ? ra - rb : null, opDelta: oa !== null && ob !== null ? oa - ob : null, tied, boundary })
            }
          }
        }
        const floatTie = pairs.length > 0 && pairs.every((x) => x.tied)
        const boundaryCross = floatTie && pairs.some((x) => x.boundary)
        const item = { t, want, got, explainedBy: short.length ? `창 안 봉 < 252: ${short.join(',')}` : floatTie ? '부동소수 동률(엇갈린 쌍 |Δ| < 1e-12 · 양쪽)' : null, floatTie, boundaryCross, pairs }
        report.rankMismatch.push(item)
        if (!item.explainedBy) report.unexplained.push({ t, why: `순위 불일치 ${want} ≠ ${got}` })
      }
      if (ref) {
        const wantOn = ref.leadOn.get(t) === true
        if (wantOn !== r.leadOn) {
          const Dt = ref.D.get(t)
          const near = Number.isFinite(Dt) && Number.isFinite(r.lead.median) && Math.abs(Dt - r.lead.median) < 1e-12
          report.leadMismatch.push({ t, want: wantOn, got: r.leadOn, D: r.lead.D, median: r.lead.median, explainedBy: near ? '|D − 중앙값| < 1e-12' : null })
          if (!near) report.unexplained.push({ t, why: `LEAD_ON 불일치 ${wantOn} ≠ ${r.leadOn}` })
        }
      }
    }
    console.log(`[${P.tag}] 누적 판정일 ${report.checked} · 순위 불일치 ${report.rankMismatch.length} · LEAD_ON 불일치 ${report.leadMismatch.length}`)
  }
  console.log(JSON.stringify(report, null, 1))
  const ties = report.rankMismatch.filter((x) => x.floatTie)
  const scope = rankOnly ? '순위만 · LEAD_ON 미대조' : '순위 + LEAD_ON'
  console.log(`[집계] 판정일 ${report.checked} · 순위 불일치 ${report.rankMismatch.length}(부동소수 동률 ${ties.length} · 그중 상위 5 경계(5/6위) 교차 ${ties.filter((x) => x.boundaryCross).length}) · LEAD_ON 불일치 ${report.leadMismatch.length} · 설명 안 됨 ${report.unexplained.length}`)
  console.log(
    report.unexplained.length > 0
      ? `❌ 설명 안 되는 불일치 ${report.unexplained.length}건 — 배포 차단`
      : report.rankMismatch.length + report.leadMismatch.length === 0
        ? `✅ parity 통과 — 불일치 0 (${scope})`
        : `✅ parity 통과(허용 차이만) — 부동소수 동률 ${ties.length}건 · 그 밖 설명된 차이 ${report.rankMismatch.length + report.leadMismatch.length - ties.length}건 (${scope})`,
  )
  if (report.unexplained.length) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
