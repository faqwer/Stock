/**
 * 리스크 판정 — 손절·익절·트레일링·신규 진입 (docs/ARCHITECTURE.md §6)
 *
 * 순수 함수로만 구성. 상태 저장·주문 실행은 executor·daemon 책임.
 * 판정 우선순위(§6.1): 손절 → 트레일링 → 2차익절 → 1차익절 → 일일손실 → 신규진입
 * 손절이 항상 익절보다 먼저. 갭으로 동시 조건 발생 시 손실 회피 우선.
 */

/**
 * 매수 금액에 얹는 현금 여유분(수수료·호가 반올림). apply-plan의 예산 축소와
 * executor의 매수 게이트가 같은 값을 써야 하므로 여기 한 곳에만 둔다. .env로 노출하지 않는다.
 */
export const CASH_RESERVE_RATIO = 0.005

/**
 * 시장가 매수에 얹는 슬리피지 여유(비율). executor의 게이트가 필요 금액을 계산할 때와
 * apply-plan이 예산을 축소할 때 같은 값을 써야 한다 — 한쪽만 반영하면 축소된 계획의
 * 마지막 후보가 게이트에 걸려 통째로 진입 불가가 된다.
 * CASH_RESERVE_RATIO와 같은 "비율" 규약이다(배수가 아니다). 쓸 때는 `1 + 이 값`.
 */
export const MARKET_SLIPPAGE_RATIO = 0.03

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
 * `eodExit`이 설정된 포지션의 시초가 청산 시그널. rollover-lines가 심은 필드를 소비한다.
 * REGULAR 첫 tick에서 손절·익절 판정보다 먼저 호출된다(§6.4 불변식 2).
 *
 * 함수 자체는 phase를 검사하지 않는다 — 호출부가 phase === 'REGULAR' 게이트를 걸고,
 * pendingOrder 가드로 중복 주문을 막는다. 여기서는 필드 유무와 수량만 본다.
 *
 * @returns 시그널 또는 null (필드 없음/수량 0)
 */
export function evaluateEodExit(position) {
  if (!position?.eodExit) return null
  if (!(position.qty > 0)) return null
  return sell(position, position.qty, true, REASON.EOD_LIQUIDATE)
}

/**
 * 이 포지션의 손절 감시가 살아 있는가.
 *
 * `evaluateHolding`의 손절 분기(`stopLoss?.price &&`)는 값이 falsy면 **조용히 건너뛴다.**
 * 그 자체는 옳은 동작이지만(없는 손절선으로 팔 수는 없다), 문제는 아무도 모른다는 것이다.
 * `rollover-lines`가 불완전한 국면 파라미터로 NaN을 계산하면 JSON에 `null`로 저장되고,
 * 그 포지션은 이후 무한정 무감시가 된다(S-2에서 실제 재현).
 *
 * 감시 불가를 판정 가능한 상태로 만들어 데몬이 경보하게 한다. 손절 판정과 같은 계약이
 * 되도록 이 파일에 둔다 — 한쪽만 고치면 다시 어긋난다.
 *
 * @param position state/positions.json의 한 요소
 * @returns true면 손절 감시 정상. false면 손절이 절대 발동하지 않는다.
 */
export function isStopLossArmed(position) {
  const p = position?.stopLoss?.price
  return Number.isFinite(p) && p > 0
}

const isPositiveFinite = (v) => Number.isFinite(v) && v > 0

/**
 * 손절선으로 쓸 수 있는 값인가. **기준가 아래**여야 한다.
 *
 * 유한한 양수인 것만으로는 부족하다 — 종가 위에 놓인 손절선은 익일 첫 틱에
 * `price <= stopLoss.price`로 전량 시장가 청산을 낸다(CLAUDE.md 운영규칙 1).
 * `apply-plan.mjs`가 진입 경로에 거는 불변식과 같은 계약을 재배치 경로에도 건다.
 *
 * @param newStop 후보 손절가
 * @param refPrice 기준가 (재배치는 종가, 진입은 현재가)
 */
export function isValidStopPrice(newStop, refPrice) {
  return isPositiveFinite(newStop) && isPositiveFinite(refPrice) && newStop < refPrice
}

/**
 * 익절선으로 쓸 수 있는 값인가. **기준가 위**여야 한다.
 * 아래에 놓이면 다음 틱에 즉시 익절이 발동해 의도하지 않은 청산이 된다.
 */
export function isValidTakeProfitPrice(newTp, refPrice) {
  return isPositiveFinite(newTp) && isPositiveFinite(refPrice) && newTp > refPrice
}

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

/**
 * 포트폴리오 손익률이 일일 손실 한도에 도달했는가. **임계 판정 전용.**
 * 시그널 생성과 분리해 둔 이유: 한 함수가 겸하면 트립 이후 재시도 패스에서 평가손이
 * 회복됐을 때 빈 배열을 반환해 청산이 중도 중단된다(안전장치의 자기 무장 해제).
 * NaN이면 false.
 */
export function isDailyLossBreached(portfolioPnlPct, maxDailyLossPct) {
  return portfolioPnlPct <= maxDailyLossPct
}

/**
 * 일일 손실 청산 대상 시그널. **임계 판정을 하지 않는다** — 호출부가 이미 트립을
 * 래치했다는 전제로 동작한다.
 * @param positions state/positions.json의 positions
 * @param excludeTickers 이미 청산 주문이 나갔거나 시도 상한을 소진한 티커
 */
export function dailyLossExitSignals(positions, excludeTickers = new Set()) {
  return positions
    .filter(
      (p) =>
        p.qty > 0 &&
        // 미체결 주문이 있는 종목에는 청산 주문을 겹쳐 내지 않는다. 그 주문 자체가 이미
        // 나가 있는 청산이며, 덮어쓰면 먼저 낸 orderId가 유실돼 체결 추적이 끊긴다.
        // side가 buy든 sell이든 동일하게 보류한다(미체결 매수분은 아직 보유 물량이 아니다).
        !p.pendingOrder &&
        !excludeTickers.has(p.ticker),
    )
    .map((p) => sell(p, p.qty, true, REASON.DAILY_LOSS_LIQUIDATE))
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
  if (!(qty > 0)) return null // NaN도 걸러낸다 (qty <= 0 은 NaN을 통과시킨다)

  return {
    type: REASON.PLAN_ENTRY_1,
    ticker: candidate.ticker,
    side: 'buy',
    qty,
    market: entry.mode === 'MARKET_OPEN',
    price: entry.mode === 'MARKET_OPEN' ? null : split1.price,
    reason: REASON.PLAN_ENTRY_1,
    strategyTag: candidate.strategyTag,
    // 시장가 주문은 price가 null이라 executor의 현금 게이트가 금액을 계산할 수 없다.
    // 판정 시점 현재가를 넘겨 게이트가 슬리피지 여유를 얹어 쓰게 한다. 매도에는 붙이지 않는다.
    refPrice: price,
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
