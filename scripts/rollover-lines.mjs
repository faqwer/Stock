#!/usr/bin/env node
/**
 * 익일 손절·익절선 재배치 (docs/ARCHITECTURE.md §6.4)
 *
 * 장후 정산 후 실행. 당일 미청산 포지션의 손절·익절을 룰 기반으로 재배치한다.
 * **LLM 토큰 0.** trade-strategist는 국면 변경·룰 처리 불가 케이스가 있을 때만 별도 호출.
 *
 * 불변식(§6.4):
 *   1) 손절선은 절대 아래로 내리지 않는다 — 상향만 허용
 *   2) 종가가 이미 손절선 이하면 익일 시초가 즉시 청산 예약
 *
 * 재배치 규칙:
 *   | 수익 +6% 이상          | 손절→평단(본전) 상향, 트레일링 활성            |
 *   | 수익 0~+6%             | 종가 기준 국면 손절% 재계산, 하향 금지         |
 *   | 손실 0~-2%             | 손절 유지, 익절 국면값으로 재계산              |
 *   | 손실 -2% 이하          | 손절 유지, 1차 익절 낮춰 탈출 우선            |
 *   | 보유 5일 초과 & 수익 <2% | eodExit 플래그 설정 (익일 시초가 청산 예약)  |
 *
 * 사용:
 *   node --env-file=.env scripts/rollover-lines.mjs [--dry-run]
 */

import { readJSON, statePath, writeJSON } from '../engine/state.mjs'

const DRY_RUN = process.argv.includes('--dry-run')

const positionsData = readJSON(statePath('positions.json'))
if (!positionsData?.positions?.length) {
  console.log('보유 포지션 없음 — rollover 스킵')
  process.exit(0)
}

const regime = readJSON(statePath('regime.json'))
if (!regime?.params) {
  process.stderr.write('state/regime.json 이 없거나 params 누락 — market-regime-analyst 먼저 실행\n')
  process.exit(1)
}
const params = regime.params

function round(v) {
  return Math.round(v)
}

function rollover(pos) {
  const closingPrice = pos.lastPrice ?? pos.avgPrice
  const pnlPct = ((closingPrice - pos.avgPrice) / pos.avgPrice) * 100
  const changes = []

  // 종가가 손절선 이하면 익일 시초가 청산 예약 (불변식 2)
  if (pos.stopLoss?.price && closingPrice <= pos.stopLoss.price) {
    return {
      ...pos,
      eodExit: { reason: 'STOP_BELOW_CLOSE', scheduledAt: 'NEXT_OPEN' },
      rolloverChanges: ['종가 <= 손절선 → 익일 시초가 청산 예약'],
    }
  }

  // 보유 5일 초과 & 수익 <+2% → 청산 예약
  if ((pos.holdingDays ?? 0) > 5 && pnlPct < 2) {
    return {
      ...pos,
      eodExit: { reason: 'STALE_POSITION', scheduledAt: 'NEXT_OPEN' },
      rolloverChanges: [`보유 ${pos.holdingDays}일 & 수익 ${pnlPct.toFixed(2)}% → 익일 시초가 청산`],
    }
  }

  const patch = {}

  if (pnlPct >= 6) {
    // 손절을 평단가(본전)로 상향
    const newStop = pos.avgPrice
    if (!pos.stopLoss?.price || newStop > pos.stopLoss.price) {
      patch.stopLoss = { price: round(newStop), pct: 0, rolledOver: true }
      changes.push(`손절 ${pos.stopLoss?.price ?? '-'} → ${round(newStop)} (본전 상향)`)
    }
    // 트레일링 활성화
    if (pos.trailingStop && !pos.trailingStop.active) {
      patch.trailingStop = { ...pos.trailingStop, active: true, peakPrice: closingPrice }
      changes.push('트레일링 활성')
    }
  } else if (pnlPct >= 0) {
    // 국면 손절% 재계산, 하향 금지
    const newStop = closingPrice * (1 + params.stopLossPct / 100)
    if (!pos.stopLoss?.price || newStop > pos.stopLoss.price) {
      patch.stopLoss = { price: round(newStop), pct: params.stopLossPct, rolledOver: true }
      changes.push(`손절 ${pos.stopLoss?.price ?? '-'} → ${round(newStop)} (국면 재계산)`)
    }
  } else if (pnlPct >= -2) {
    // 익절만 국면값으로 재계산 (아직 미체결 익절 단계만)
    if (pos.takeProfit?.[0] && !pos.takeProfit[0].filled) {
      const newTp1 = pos.avgPrice * (1 + params.takeProfit1Pct / 100)
      patch.takeProfit = pos.takeProfit.map((t, i) =>
        i === 0 ? { ...t, price: round(newTp1), pct: params.takeProfit1Pct, rolledOver: true } : t,
      )
      changes.push(`익절1 → ${round(newTp1)} (국면값 재계산)`)
    }
  } else {
    // 손실 -2% 이하: 1차 익절을 낮춰 탈출 우선 (평단 + 2%)
    if (pos.takeProfit?.[0] && !pos.takeProfit[0].filled) {
      const escapeTp = pos.avgPrice * 1.02
      // 현재 익절가보다 낮을 때만 조정 (임의로 올리지 않음)
      if (escapeTp < pos.takeProfit[0].price) {
        patch.takeProfit = pos.takeProfit.map((t, i) =>
          i === 0 ? { ...t, price: round(escapeTp), pct: 2, rolledOver: true, escape: true } : t,
        )
        changes.push(`익절1 → ${round(escapeTp)} (탈출 우선, +2%)`)
      }
    }
  }

  return { ...pos, ...patch, rolloverChanges: changes.length ? changes : ['변경 없음'] }
}

const now = new Date().toISOString()
const rolled = positionsData.positions.map((p) => ({
  ...rollover(p),
  holdingDays: (p.holdingDays ?? 0) + 1,
}))

const summary = rolled.map((p) => ({
  ticker: p.ticker,
  name: p.name,
  changes: p.rolloverChanges,
  stopLoss: p.stopLoss?.price,
  tp1: p.takeProfit?.[0]?.price,
  eodExit: p.eodExit ?? null,
}))

console.log('재배치 결과:')
for (const s of summary) {
  console.log(`  [${s.ticker}] ${s.name ?? ''}`)
  for (const c of s.changes) console.log(`    - ${c}`)
  console.log(`    현재 손절 ${s.stopLoss ?? '-'} / 익절1 ${s.tp1 ?? '-'}${s.eodExit ? ` / eodExit=${s.eodExit.reason}` : ''}`)
}

if (DRY_RUN) {
  console.log('\n--dry-run: 저장하지 않음')
  process.exit(0)
}

// 저장 (rolloverChanges 필드는 저장하지 않음 — 요약용)
const cleaned = rolled.map(({ rolloverChanges, ...rest }) => rest)
writeJSON(statePath('positions.json'), {
  updatedAt: now,
  rolledOverAt: now,
  positions: cleaned,
})
console.log(`\n✅ ${cleaned.length}개 포지션 재배치 완료`)
