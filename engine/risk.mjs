/**
 * 리스크 판정 — 손절·익절·트레일링·신규 진입 (docs/ARCHITECTURE.md §6)
 *
 * 순수 함수로만 구성. 상태 저장·주문 실행은 executor·daemon 책임.
 * 판정 우선순위(§6.1): 손절 → 트레일링 → 2차익절 → 1차익절 → 일일손실 → 신규진입
 * 손절이 항상 익절보다 먼저. 갭으로 동시 조건 발생 시 손실 회피 우선.
 */

export const REASON = Object.freeze({
  STOP_LOSS: 'STOP_LOSS',
  TRAILING_STOP: 'TRAILING_STOP',
  TAKE_PROFIT_1: 'TAKE_PROFIT_1',
  TAKE_PROFIT_2: 'TAKE_PROFIT_2',
  DAILY_LOSS_LIQUIDATE: 'DAILY_LOSS_LIQUIDATE',
  EOD_LIQUIDATE: 'EOD_LIQUIDATE',
  REGIME_EXIT: 'REGIME_EXIT',
  PLAN_ENTRY_1: 'PLAN_ENTRY_1',
  PLAN_ENTRY_2: 'PLAN_ENTRY_2',
})

/**
 * 보유 포지션 1개 평가. 매 틱 호출.
 * @param position state/positions.json의 한 요소
 * @param price 현재가 (숫자)
 * @returns { signal, patch } — signal은 주문 시그널(null이면 액션 없음),
 *                              patch는 positions.json에 병합할 부분 수정(null이면 변경 없음)
 */
export function evaluateHolding(position, price) {
  if (!Number.isFinite(price) || price <= 0) return { signal: null, patch: null }

  // 1) 전량 손절 (최우선)
  if (position.stopLoss?.price && price <= position.stopLoss.price) {
    return { signal: sell(position, position.qty, true, REASON.STOP_LOSS), patch: null }
  }

  // 2) 트레일링 스톱 (활성 상태에서만)
  const ts = position.trailingStop
  if (ts?.active) {
    if (ts.peakPrice != null) {
      const trigger = ts.peakPrice * (1 - ts.trailPct / 100)
      if (price <= trigger) {
        return { signal: sell(position, position.qty, true, REASON.TRAILING_STOP), patch: null }
      }
    }
    if (ts.peakPrice == null || price > ts.peakPrice) {
      return { signal: null, patch: { trailingStop: { ...ts, peakPrice: price } } }
    }
  }

  // 3) 2차 익절 — 잔량 전량 매도
  const tp2 = position.takeProfit?.[1]
  if (tp2 && !tp2.filled && price >= tp2.price) {
    const patch = withTakeProfitFilled(position, 1)
    return { signal: sell(position, position.qty, false, REASON.TAKE_PROFIT_2, tp2.price), patch }
  }

  // 4) 1차 익절 — 지정 비율 매도 + 트레일링 활성화
  const tp1 = position.takeProfit?.[0]
  if (tp1 && !tp1.filled && price >= tp1.price) {
    const sellQty = Math.floor(position.qty * (tp1.sellPctOfPosition / 100))
    if (sellQty > 0) {
      const patch = withTakeProfitFilled(position, 0)
      if (ts && !ts.active) patch.trailingStop = { ...ts, active: true, peakPrice: price }
      return { signal: sell(position, sellQty, false, REASON.TAKE_PROFIT_1, tp1.price), patch }
    }
  }

  return { signal: null, patch: null }
}

/** 일일 손실 한도 초과 시 전 포지션 시장가 청산 시그널 배열. */
export function evaluateDailyLoss(portfolioPnlPct, maxDailyLossPct, positions) {
  if (!(portfolioPnlPct <= maxDailyLossPct)) return []
  return positions.map((p) => sell(p, p.qty, true, REASON.DAILY_LOSS_LIQUIDATE))
}

/**
 * 계획 후보 1건에 대한 진입 시그널.
 * @param candidate plan.candidates[i]
 * @param price 현재가
 * @param portfolio { positionsCount, holdings: [{ticker,...}] }
 * @param regimeParams state/regime.json.params
 */
export function evaluateEntry(candidate, price, portfolio, regimeParams) {
  if (!regimeParams?.allowNewEntry) return null
  if (portfolio.positionsCount >= regimeParams.maxPositions) return null
  if (portfolio.holdings.some((h) => h.ticker === candidate.ticker)) return null
  if (!Number.isFinite(price) || price <= 0) return null

  const entry = candidate.entry
  const split1 = entry?.splits?.[0]
  if (!split1) return null

  let triggered = false
  if (entry.mode === 'MARKET_OPEN') triggered = true
  else if (entry.mode === 'LIMIT_ON_DIP') triggered = price <= split1.price
  else if (entry.mode === 'BREAKOUT') triggered = price >= (entry.triggerPrice ?? split1.price)
  if (!triggered) return null

  const orderPrice = entry.mode === 'MARKET_OPEN' ? price : split1.price
  const qty = Math.floor((candidate.budgetKRW * (split1.pctOfBudget / 100)) / orderPrice)
  if (qty <= 0) return null

  return {
    type: REASON.PLAN_ENTRY_1,
    ticker: candidate.ticker,
    side: 'buy',
    qty,
    market: entry.mode === 'MARKET_OPEN',
    price: entry.mode === 'MARKET_OPEN' ? null : split1.price,
    reason: REASON.PLAN_ENTRY_1,
    strategyTag: candidate.strategyTag,
  }
}

// ---------- helpers ----------

function sell(position, qty, market, reason, price = null) {
  return {
    type: reason,
    ticker: position.ticker,
    side: 'sell',
    qty,
    market,
    price: market ? null : price,
    reason,
    strategyTag: position.strategyTag,
  }
}

function withTakeProfitFilled(position, idx) {
  const tp = position.takeProfit.map((t, i) => (i === idx ? { ...t, filled: true } : t))
  return { takeProfit: tp }
}

/** 가격 sanity check (§9.4) — 전일종가 대비 ±30% 밖이면 이상치. */
export function priceIsSane(price, previousClose) {
  if (!Number.isFinite(price) || !Number.isFinite(previousClose) || previousClose <= 0) return false
  const change = Math.abs(price - previousClose) / previousClose
  return change <= 0.30
}
