/**
 * 리스크 판정 — 손절·익절·트레일링·신규 진입 (docs/ARCHITECTURE.md §6)
 *
 * 순수 함수로만 구성. 상태 저장·주문 실행은 executor·daemon 책임.
 * 판정 우선순위(§6.1): 손절 → 트레일링 → 2차익절 → 1차익절 → 일일손실 → 신규진입
 * 손절이 항상 익절보다 먼저. 갭으로 동시 조건 발생 시 손실 회피 우선.
 */

// 몫의 정의는 한 벌이다(BY R3) — 순수 함수라 I/O 를 들여오지 않는다.
import { positionBucket, strategyCapacity, strategyHeldCount } from './state.mjs'
// DP — 지정가 호가 정렬의 원천(순수 → 순수). 신호 가격이 곧 KIS 전송가여야 미확정 매칭(executor)이 맞는다.
import { ceilToTick, floorToTick } from './pricing.mjs'
import { kstParts } from './calendar.mjs'
import { eiBasisOk, eiSma20, EXIT_FROM_HHMM, EXIT_TO_HHMM, isEiPosition, MAX_HOLD as EI_MAX_HOLD } from './secondPullback.mjs'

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
  // DN-3 C-2 — 월간 보유 전 종목 재조정 **매도**(전량·부분). 발동 메커니즘 축이다(AB — 손익 축 아님).
  CORE_REBALANCE: 'CORE_REBALANCE',
  // 후보 EI — 하락장 신고가 뒤 재눌림 전략의 15:00 판정 시장가 매도(20일선 이탈·보유 상한). 발동 메커니즘 축(AB — 손익 축 아님).
  //   ⛔ 다른 전략이 이 경로를 쓰게 하지 마라(2026-11-18 사용자 승인 · 이 전략 전용 1곳 · `evaluateEiAfternoonExit`).
  AFTERNOON_EXIT: 'AFTERNOON_EXIT',
})

/**
 * 후보 EI — 15:00 판정(순수 · 스펙 §12.5-2). `null` = 판정 없음(창 밖·래치·비대상) · 아니면 `{ verdict, sma20, signal }`.
 * verdict: `SELL_SMA20`(오늘 가격을 오늘 종가로 넣은 SMA20 아래) → `SELL_MAX_HOLD`(보유 10일째) → `HOLD` | `NO_BASIS`
 * (백테스트처럼 이탈이 시간 상한보다 먼저 · 기준이 없으면 시간 상한만 본다 · ⛔ 기준을 지어내지 않는다).
 * 하루 1판정 — 래치(`p.eiExitCheck.date === today`)는 호출부가 판정 직후 주문 **전에** 메모리에 세운다(재시도 0 ·
 * 실패·미체결은 장후 재배치가 `eodExit NEXT_OPEN` 으로 넘긴다 · ⛔ 데몬이 EI 에 `eodExit` 을 쓰지 마라 — 같은 날 재매도).
 * 손절 우선은 호출부 배선이 보장한다(`evaluateHolding` 시그널이 있는 패스에서는 부르지 않는다).
 * @param {{ price: number, previousClose: number, hhmm: number, today: string, prevTradingIso: string|null }} ctx
 */
export function evaluateEiAfternoonExit(p, { price, previousClose, hhmm, today, prevTradingIso }) {
  if (!isEiPosition(p)) return null
  if (!(Number.isInteger(hhmm) && EXIT_FROM_HHMM <= hhmm && hhmm < EXIT_TO_HHMM)) return null
  if (p.eiExitCheck?.date === today) return null
  if (!(p.qty > 0)) return null
  const basisOk = eiBasisOk(p.eiBasis, prevTradingIso, previousClose)
  const sma20 = basisOk ? eiSma20(p.eiBasis.closes19, price) : null
  const verdict =
    sma20 !== null && price < sma20
      ? 'SELL_SMA20'
      : (p.holdingDays ?? 0) + 1 >= EI_MAX_HOLD
        ? 'SELL_MAX_HOLD'
        : basisOk
          ? 'HOLD'
          : 'NO_BASIS'
  const signal = verdict === 'SELL_SMA20' || verdict === 'SELL_MAX_HOLD' ? sell(p, p.qty, true, REASON.AFTERNOON_EXIT) : null
  return { verdict, sma20, signal }
}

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
  // 후보 F — 사유 소멸 재검사. `UNARMED_STOPLOSS` 예약의 근거는 "손절 감시가 없다" 하나뿐이라,
  // 경보를 받은 사용자가 저녁에 손절선을 확정했으면 근거가 사라진 것이다. 그래도 팔면 교정 창이
  // 가짜가 된다. 필드는 지우지 않는다 — 데몬의 상태 변경 0이고, 손절선을 다시 비우면 서 있는
  // 예약이 그대로 발동해 시간 상한이 유지된다.
  // ⛔ 다른 `reason` 으로 번지게 하지 마라. `STOP_BELOW_CLOSE`·`STALE_POSITION`·`MAX_HOLDING_DAYS`
  //    는 arming 과 무관한 축이고, 새면 "손절선이 있으니 보유 상한을 무시한다" 가 되어 LW 의
  //    익일 시가 청산이 죽는다.
  if (eodExitDormant(position)) return null
  return sell(position, position.qty, true, REASON.EOD_LIQUIDATE)
}

/**
 * 서 있는 `eodExit` 예약이 **잠들었나**(발동하지 않나) — 후보 F 사유 소멸 재검사의 술어 1벌.
 * `evaluateEodExit` 와 재배치(L1 교체 예약이 기존 예약을 보존할지 · DN-8 권고 ①)가 함께 쓴다 —
 * 사본을 만들면 재배치가 "발동할 예약" 으로 믿고 보존한 것을 데몬이 팔지 않는 어긋남이 생긴다.
 */
export function eodExitDormant(position) {
  return position?.eodExit?.reason === 'UNARMED_STOPLOSS' && isStopLossArmed(position)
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

/**
 * 손절선을 두지 않는 몫인가 — **월간 보유(`capitalBucket: 'core'`)만 참이다** (DN-3 C-3 · 운영규칙 2 의 월간 보유 예외 ·
 * 2026-11-05 사용자 승인 Q4 ⓒ · docs/WORK-2026-11-05-dn3-index-core-spec.md). 월간 보유의 청산은 월간 재조정·일일 손실 한도
 * 둘뿐이고 손절선 부재가 **정상 상태**다 — 무감시 경보·`UNARMED_STOPLOSS` 예약·손절 판정이 이 술어 하나를 본다.
 *
 * ⛔ 몫 판정은 `positionBucket` 1벌이다(`capitalBucket` 이 null·옛 값이면 단기 매매 몫 = **손절 필수** 그대로).
 * ⛔ 이 예외를 단기 매매 몫·사용자 정의 전략·다른 축(전략 키·국면)으로 넓히지 마라 — 넓히는 것은 사용자 승인 사항이다(`G-DN17`).
 */
export function stopLossExempt(position) {
  return positionBucket(position) === 'core'
}

/**
 * 파일 포지션 ↔ KIS 실잔고 대조. **순수 함수 — I/O·네트워크·부작용 0.**
 *
 * `isStopLossArmed`와 같은 성격이라 여기 둔다: 가격 판정이 아니라 "이 포지션이 감시받고
 * 있는가"의 판정이다. 파일에 없는 실보유는 손절·트레일링·익절·일일손실 청산 **어느 경로에도
 * 걸리지 않는다** — 경보할 대상조차 없는 상태를 판정 가능한 사실로 만든다.
 *
 * 판정만 하고 아무것도 고치지 않는다. 자동 편입은 손절선을 모르는 포지션을 파일에 심어
 * 무감시를 숨기고, 일일손실 트립 시 사용자의 수동 보유분까지 시장가 청산 대상으로 만든다.
 *
 * @param filePositions state/positions.json의 positions
 * @param brokerPositions getBalance().positions
 * @returns { untracked, phantom, qtyOver, qtyUnder, excludedCount, comparedCount, clean }
 *   comparedCount는 실제로 대조한 파일 포지션 수(qty>0 && 미체결 제외)다. 정상 로그의
 *   "대조 대상 N건"이 이 값이며, 호출부가 같은 필터를 복제하면 규칙 변경 시 로그만
 *   조용히 거짓이 되므로 여기서 낸다.
 */
export function reconcilePositions(filePositions, brokerPositions) {
  const file = Array.isArray(filePositions) ? filePositions : []
  const broker = Array.isArray(brokerPositions) ? brokerPositions : []
  // 티커는 문자열로만 비교한다. Number()를 쓰면 '005930'의 앞 0이 사라져 전 종목이 오분류된다.
  const key = (t) => String(t ?? '')

  // 미체결 주문이 붙은 포지션은 파일과 잔고가 어긋나는 것이 **정상**이다(체결 대기 구간).
  // 30초마다 도는 resolvePendingOrders가 이 수렴의 정본이므로, 기동 대조가 같은 사실을
  // 다른 이름으로 다시 알리지 않는다 — 오경보는 진짜 경보를 죽인다.
  const excluded = file.filter((p) => p?.pendingOrder)
  const target = file.filter((p) => p?.qty > 0 && !p?.pendingOrder)

  const brokerByTicker = new Map()
  for (const b of broker) if (b?.qty > 0) brokerByTicker.set(key(b.ticker), b)

  // UNTRACKED 판정용 인덱스에는 pending 항목도 넣는다 — 미체결 매수 종목이 잔고에 먼저
  // 잡혔을 때 "미추적 실보유"로 뒤집어 세지 않기 위해서다.
  const known = new Set([...target, ...excluded].map((p) => key(p.ticker)))

  const untracked = []
  for (const [ticker, b] of brokerByTicker) {
    if (known.has(ticker)) continue
    untracked.push({ ticker, name: b.name ?? null, qty: b.qty, avgPrice: b.avgPrice ?? null })
  }

  const phantom = []
  const qtyOver = []
  const qtyUnder = []
  for (const p of target) {
    const ticker = key(p.ticker)
    const b = brokerByTicker.get(ticker)
    if (!b) {
      phantom.push({ ticker, name: p.name ?? null, fileQty: p.qty })
      continue
    }
    const fileQty = Number(p.qty)
    const brokerQty = Number(b.qty)
    if (fileQty === brokerQty) continue
    const row = { ticker, name: p.name ?? b.name ?? null, fileQty, brokerQty }
    ;(fileQty > brokerQty ? qtyOver : qtyUnder).push(row)
  }

  return {
    untracked,
    phantom,
    qtyOver,
    qtyUnder,
    // 실제로 잔고와 맞춰 본 파일 포지션 수. 호출부의 정상 로그가 "파일 N건 / 잔고 M건"을
    // 찍을 때 두 수치의 축이 달라(파일은 pending·잔량0 포함, 잔고는 qty>0만) 정상 상태가
    // 불일치로 오독됐다. 대상 판정 규칙은 여기 하나뿐이므로 건수도 여기서 낸다 —
    // 호출부가 필터를 복제하면 규칙이 바뀔 때 로그만 조용히 거짓이 된다.
    comparedCount: target.length,
    excludedCount: excluded.length,
    clean:
      untracked.length === 0 && phantom.length === 0 && qtyOver.length === 0 && qtyUnder.length === 0,
  }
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
 * @returns { signal, patch, sentPatch } — 3키 항상(없으면 null).
 *   signal    주문 시그널(null이면 액션 없음)
 *   patch     즉시 병합할 부분 수정(트레일링 peak·1차 익절의 트레일링 활성 — null이면 변경 없음)
 *   sentPatch 그 시그널의 매도가 **전송 수락(또는 미확정 등록)된 뒤에만** 병합할 수정(익절 `filled` · DQ R1).
 *             선반영하면 거부·억제·미전송에도 단계가 소비돼 그 익절이 영영 다시 나가지 않는다.
 */
export function evaluateHolding(position, price) {
  if (!Number.isFinite(price) || price <= 0) return { signal: null, patch: null, sentPatch: null }

  // 1) 전량 손절 (최우선) — 월간 보유는 손절 예외다(DN-3 C-3 · 배포 전 −8% 손절선이 남은 옛 포지션도 발동하지 않는다).
  if (!stopLossExempt(position) && position.stopLoss?.price && price <= position.stopLoss.price) {
    return { signal: sell(position, position.qty, true, REASON.STOP_LOSS), patch: null, sentPatch: null }
  }

  // 2) 트레일링 스톱 (활성 상태에서만)
  const ts = position.trailingStop
  if (ts?.active) {
    if (ts.peakPrice != null) {
      const trigger = ts.peakPrice * (1 - ts.trailPct / 100)
      if (price <= trigger) {
        return { signal: sell(position, position.qty, true, REASON.TRAILING_STOP), patch: null, sentPatch: null }
      }
    }
    if (ts.peakPrice == null || price > ts.peakPrice) {
      return { signal: null, patch: { trailingStop: { ...ts, peakPrice: price } }, sentPatch: null }
    }
  }

  // 3) 2차 익절 — 잔량 전량 매도
  // DP R2-3 — 지정가가 정렬 불가(0·NaN 등)면 `sell()` 이 null 이다. 그때는 patch 도 내지 않는다:
  //   filled 를 찍으면 주문 없이 익절 단계가 소멸하고(그 뒤 영원히 익절 0), 주문을 내면 KIS 거부로
  //   매도 실패 스트릭만 쌓여 손절 억제 문턱을 낮춘다. 손절·트레일링보다 뒤의 일이라 우선순위 불변(R6).
  const tp2 = position.takeProfit?.[1]
  if (tp2 && !tp2.filled && price >= tp2.price) {
    const signal = sell(position, position.qty, false, REASON.TAKE_PROFIT_2, tp2.price)
    if (signal) return { signal, patch: null, sentPatch: withTakeProfitFilled(position, 1) }
  }

  // 4) 1차 익절 — 지정 비율 매도 + 트레일링 활성화
  // DQ Q1 ⓐ — 트레일링 활성은 신호 시점 즉시(patch · 청산 트리거를 더하기만 한다) · `filled` 만 전송 수락 뒤(sentPatch).
  const tp1 = position.takeProfit?.[0]
  if (tp1 && !tp1.filled && price >= tp1.price) {
    const sellQty = Math.floor(position.qty * (tp1.sellPctOfPosition / 100))
    const signal = sellQty > 0 ? sell(position, sellQty, false, REASON.TAKE_PROFIT_1, tp1.price) : null
    if (signal) {
      const patch = ts && !ts.active ? { trailingStop: { ...ts, active: true, peakPrice: price } } : null
      return { signal, patch, sentPatch: withTakeProfitFilled(position, 0) }
    }
  }

  return { signal: null, patch: null, sentPatch: null }
}

/**
 * DQ Q2 ⓐ — 익절 재시도 상한. 단계(티커·차수)당 프로세스 내 최대 3회 · 시도 간격 ≥ 60초.
 * 일시 장애(5xx·EGW00201)는 약 2분을 덮고, 지속 거부(거래정지 등)는 하루 3회로 묶인다(제0원칙 호출량 상한).
 */
export const TP_RETRY_MAX = 3
export const TP_RETRY_GAP_SEC = 60

/**
 * 익절 단계의 다음 시도를 허용하는가(순수). `rec` = `{ count, lastAt(ms) }` 또는 undefined(실패 이력 없음).
 * @returns 'ALLOW' | 'WAIT' | 'GAVE_UP'
 */
export function takeProfitRetryGate(rec, nowMs) {
  if (!rec) return 'ALLOW'
  if (rec.count >= TP_RETRY_MAX) return 'GAVE_UP'
  if (nowMs - rec.lastAt < TP_RETRY_GAP_SEC * 1000) return 'WAIT'
  return 'ALLOW'
}

/**
 * 매도 실패를 어느 카운터에 셀지(DQ Q3 ⓐ). 익절 실패가 `sellFailStreak` 을 소비하면 손절 억제 문턱이 낮아진다.
 * ⛔ 목록을 넓히지 마라 — 손절·트레일링·일일손실·EOD·재조정 사유가 'TAKE_PROFIT' 로 새면 손절 억제 문턱이 꺼진다.
 *    미지·undefined 는 'SELL'(보수 쪽).
 */
export function sellFailureKind(reason) {
  return reason === REASON.TAKE_PROFIT_1 || reason === REASON.TAKE_PROFIT_2 ? 'TAKE_PROFIT' : 'SELL'
}

/**
 * 익절 단계 키 `${ticker}|${차수 idx}`(2차 1 · 1차 0) — 재시도 게이트·실패 카운터·알림 래치가 같은 키를 봐야 한다.
 * 사본이 갈라지면 게이트가 카운터를 못 보고 상한 없이 재전송한다(DQ · 1벌).
 */
export function takeProfitStageKey(ticker, reason) {
  return `${ticker}|${reason === REASON.TAKE_PROFIT_2 ? 1 : 0}`
}

/** 두 원천이 모두 탈락했을 때의 최종 폴백. 한도가 통째로 사라지는 것보다 낫다. */
export const DEFAULT_DAILY_LOSS_PCT = -5

/**
 * 일일 손실 한도로 성립하는 범위. **이 검사가 이 함수의 핵심이다.**
 *
 * `regime.json`은 LLM(market-regime-analyst)이 쓰고 스키마 검증을 거치지 않는데, 이 값은
 * **전 포지션 시장가 청산 트리거**다. 퍼센트/비율 혼동으로 `-0.02`가 들어오면 1억 계좌가
 * 평가손 2만 원에 통째로 청산된다.
 *
 * 부호만 보면 위험한 이유: **아래의 "엄격한 쪽" 규칙이 스케일 오류를 골라서 증폭한다.**
 * 느슨한 오류(`-200`)는 `Math.max`가 무해하게 걸러내지만, 엄격한 오류(`-0.02`)는 정확히
 * 통과한다. 그래서 크기 하한이 반드시 있어야 한다.
 */
const MIN_SANE_LOSS_PCT = -20 // 이보다 느슨하면 한도로서 의미가 없다
const MAX_SANE_LOSS_PCT = -0.5 // 이보다 엄격하면 스케일 오류로 본다

export function isSaneLossPct(v) {
  return Number.isFinite(v) && v <= MAX_SANE_LOSS_PCT && v >= MIN_SANE_LOSS_PCT
}

/**
 * 당일 손실 한도를 확정한다. 원천이 둘이라 **더 엄격한(0에 가까운) 쪽**을 쓴다.
 *
 * - 환경변수 `MAX_DAILY_LOSS_PCT` — 운영자가 건 하드 상한(안전망)
 * - `regime.params.maxDailyLossPct` — 국면별 조임. 하락장일수록 한도를 좁힌다(§4.1)
 *
 * 어느 한쪽만 쓰면 각각 구멍이 난다. 국면값만 쓰면 국면 파일이 잘못됐을 때 한도가 통째로
 * 느슨해지고, 환경변수만 쓰면 국면별 조임이 죽는다(이 결함이 실재했다 — DOWNTREND에서
 * -2%를 의도했는데 -5%로 동작했다). 둘 다 음수이므로 `Math.max`가 엄격한 쪽이다.
 *
 * **탈락한 입력은 조용히 넘기지 않는다.** `MAX_DAILY_LOSS_PCT=2`(부호 누락 오타)를 말없이
 * `-5`로 대체하면 운영자가 의도한 -2보다 3%p 늦게 트립하는데, 그건 이 작업이 고치려던
 * 결함과 똑같은 손해다. `warnings`로 돌려 호출부가 로그에 남기게 한다.
 *
 * @param envPct 환경변수 값
 * @param regimePct regime.params.maxDailyLossPct (없거나 오염됐을 수 있음)
 * @returns { pct, source, warnings } source: 'env' | 'regime' | 'default'
 */
export function resolveDailyLossLimit(envPct, regimePct) {
  const warnings = []
  const envOk = isSaneLossPct(envPct)
  const regimeOk = isSaneLossPct(regimePct)

  if (envPct != null && !envOk) {
    warnings.push(`환경변수 MAX_DAILY_LOSS_PCT=${envPct} 은(는) 한도로 쓸 수 없다 (${MIN_SANE_LOSS_PCT}~${MAX_SANE_LOSS_PCT} 범위의 음수여야 함)`)
  }
  if (regimePct != null && !regimeOk) {
    warnings.push(`국면 maxDailyLossPct=${regimePct} 은(는) 한도로 쓸 수 없다 (${MIN_SANE_LOSS_PCT}~${MAX_SANE_LOSS_PCT} 범위의 음수여야 함)`)
  }

  if (!envOk && !regimeOk) {
    warnings.push(`두 원천 모두 무효 — 기본값 ${DEFAULT_DAILY_LOSS_PCT}% 사용`)
    return { pct: DEFAULT_DAILY_LOSS_PCT, source: 'default', warnings }
  }
  if (!regimeOk) return { pct: envPct, source: 'env', warnings }
  if (!envOk) return { pct: regimePct, source: 'regime', warnings }
  // 둘 다 유효 — 엄격한(0에 가까운) 쪽
  return regimePct > envPct
    ? { pct: regimePct, source: 'regime', warnings }
    : { pct: envPct, source: 'env', warnings }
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
 * 후보 `EF` R4 — 일일 손실 한도 2단 판정(순수 · DZ ⓑ3 와 같은 정의).
 * ⓘ 단기 몫 지표(실현·미실현·이월분 전부 비-코어만) × `shortLimitPct`(현행 한도 · 하락장 −2 바닥 포함) → 단기·L1 청산.
 * ⓙ 계좌 지표(현행 산식) × `accountLimitPct`(env) → 전량 청산.
 * 기준 자산이 양수가 아니면 판정하지 않는다(현행 `dailyPnlPct` 의 0 반환과 같은 결 · BM 동결이 따로 막는다).
 * ⛔ ⓘ 지표에 코어 손익을 섞지 마라 — 섞으면 월간 보유 평가손이 단기 몫 한도(−2)를 트립시켜 EF 가 막으려던 경로가 돌아온다.
 * @returns {{ metricAll: number, metricShort: number, all: boolean, short: boolean }}
 */
export function splitDailyLossVerdict({ baseEquityKRW, realizedAllKRW, realizedShortKRW, unrealAllKRW, unrealShortKRW, carryAllKRW, carryShortKRW, shortLimitPct, accountLimitPct }) {
  if (!(baseEquityKRW > 0)) return { metricAll: 0, metricShort: 0, all: false, short: false }
  const metricAll = ((realizedAllKRW + unrealAllKRW - carryAllKRW) / baseEquityKRW) * 100
  const metricShort = ((realizedShortKRW + unrealShortKRW - carryShortKRW) / baseEquityKRW) * 100
  return { metricAll, metricShort, all: isDailyLossBreached(metricAll, accountLimitPct), short: isDailyLossBreached(metricShort, shortLimitPct) }
}

/** EF R4-3 — 단기 몫 청산·지표 대상 술어(1벌). 몫 미상(`capitalBucket` 없음·옛 값)은 단기 몫이다(`positionBucket` 규약). */
export function isShortBucket(p) {
  return positionBucket(p) !== 'core'
}

/**
 * EF R4-4 — 2단 트립 전이(순수). 계좌 단계가 이미 섰으면 더 없음 · 계좌 단계 위반이면 `'all'`(단기 단계 트립 뒤 격상 포함 · 같은 판정에
 * 둘 다면 전량) · 단기 단계는 아직 아무 래치도 없을 때만 `'short'` · 그 밖 `null`. ⛔ 순서를 뒤집지 마라(둘 다 위반한 패스에 단기만 청산된다).
 */
export function dailyLossTripAction({ tripped, allTripped }, v) {
  if (allTripped) return null
  if (v.all) return 'all'
  if (v.short && !tripped) return 'short'
  return null
}

/** EF R4-1 — 일일 손실 청산 대상(순수). 계좌 단계면 전부 · 아니면 단기 몫만(코어 제외 · 몫 미상 포함). */
export function dailyLossScope(positions, allTripped) {
  return allTripped ? positions : positions.filter(isShortBucket)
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
 * 후보 `DE` — **손실 청산**인가. 체결된(`filledQty > 0`) 매도이고 실현손익이 0 이상으로 **확인되지 않은** 것.
 * `realizedPnl` 이 `null`(체결가 미확인)이면 손실로 본다(⚠️ JS 에서 `null >= 0` 은 참이라 타입을 먼저 본다) — 모르면 다시 사지 않는다(진입을 줄이는 쪽).
 * 원천은 `trades.jsonl` 의 `FILL_CONFIRMED` 행과 `resolvePendingOrders` 의 `fills` 둘이고 같은 필드를 쓴다.
 */
export function isLossExit(f) {
  return f?.side === 'sell' && Number.isInteger(f.filledQty) && f.filledQty > 0 && !(typeof f.realizedPnl === 'number' && f.realizedPnl >= 0)
}

// ---------- 후보 DT — 일일 손실 지표의 이월분(carry) ----------
// 평균단가법에서 실현(평단) + 미실현(평단) − Σ_장 시작 보유 (기준가 − 평단) × 수량 = 전일 기준가 대비 당일 손익.
// 기존 실현·미실현 산식은 그대로 두고 장 시작 보유 장부(openingBook) 1벌과 뺄셈 1항만 더한다(스펙 §2).

/**
 * 후보 DT R8 — 체결가 불명 매도(실현손익 집계에서 빠진 체결)인가. 원천은 `trades.jsonl` 의 `FILL_CONFIRMED` 행과
 * `resolvePendingOrders` 의 `fills` 둘이고 같은 필드를 쓴다. ⛔ `unpricedSells` 를 쓰지 마라 — 0주 취소가 섞인다(P15).
 */
export function isUnpricedSellFill(f) {
  return f?.side === 'sell' && Number.isInteger(f.filledQty) && f.filledQty > 0 && !Number.isFinite(f.realizedPnl)
}

/**
 * 후보 DT R2 — 장 시작 보유 장부. 기준 자산 확정 시점(오늘 주문 행 0)의 보유 = 장 시작 보유다.
 * 오늘 산 포지션은 평단 = 체결가라 넣지 않는다 · 매수 pending 수량은 미실현과 같은 식으로 뺀다(BO R10).
 * 기준가는 파일 `lastPrice`(전일 종가 패스 값)를 **잠정**으로만 쓴다 — 유한 양수가 아니면 `null`(⛔ 평단·문자열로 메우지 않는다).
 * §Q-보완-B — 그 값의 관측 시각 `lastPriceAt` 의 KST 날짜가 `prevTradingDay`(직전 거래일 ISO)일 때만 잠정값이다. 그 전 날짜
 *   (전 거래일 데몬 미가동)·오늘(지연 확정 전 장중 관측)·부재·판독 불가는 `null` — 그날 시세 전에 팔리는 포지션은 승격을 못 받아
 *   낡은 잠정값이 끝까지 남고 (기준가 − 잠정값)·수량만큼 지표가 느슨해진다. `prevTradingDay` 가 문자열이 아니면 전 원소 `null`.
 */
export function openingBookOf(positions, today, prevTradingDay) {
  const book = []
  for (const p of positions ?? []) {
    if (p?.entryDate === today) continue
    const qty0 = p?.pendingOrder?.side === 'buy' ? Math.max(0, p.qty - p.pendingOrder.qty) : p?.qty
    if (!Number.isInteger(qty0) || qty0 <= 0) continue
    if (!(typeof p.avgPrice === 'number' && Number.isFinite(p.avgPrice) && p.avgPrice > 0)) continue
    const atMs = typeof p.lastPriceAt === 'string' ? Date.parse(p.lastPriceAt) : NaN
    const fresh = typeof prevTradingDay === 'string' && Number.isFinite(atMs) && kstParts(new Date(atMs)).isoDate === prevTradingDay
    const basis = fresh && typeof p.lastPrice === 'number' && Number.isFinite(p.lastPrice) && p.lastPrice > 0 ? p.lastPrice : null
    // EF R4-6 — 월간 보유 행에만 `bucket: 'core'` 를 싣는다(단기 몫 이월분에서 뺄 행). 부재 = 단기 몫(엄격 · 몫 미상과 같은 결).
    book.push({ ticker: p.ticker, qty: qty0, avgPrice: p.avgPrice, basis, basisSource: basis === null ? null : 'file', ...(positionBucket(p) === 'core' ? { bucket: 'core' } : {}) })
  }
  return book
}

/** R1 모양의 원소인가. 아니면 그 원소는 기준가 미지(이월분 0 = 현행 산식)로 취급한다(R6 · 파일은 고쳐 쓰지 않는다). */
function bookEntryUsable(e) {
  return (
    typeof e?.ticker === 'string' &&
    Number.isInteger(e.qty) &&
    e.qty > 0 &&
    typeof e.avgPrice === 'number' &&
    Number.isFinite(e.avgPrice) &&
    e.avgPrice > 0 &&
    typeof e.basis === 'number' &&
    Number.isFinite(e.basis) &&
    e.basis > 0
  )
}

/**
 * 후보 DT R3 — 이월분 K(원). 부재·`null` 장부 → 0(Q7 · 현행 산식). 기준가 미지 원소 → 0(Q5 · 그 포지션만 현행 산식 ·
 * ⛔ 기여 0 으로 접지 않는다 — 평단 기준 미실현이 그대로 남는다). 체결가 불명 매도 티커는 `max(K_t, 0)`(Q6 — 지난
 * 손실이 실현에서 빠졌는데 이월분만 빼면 지표가 느슨해진다). `unpricedTickers === null` = 모름(기동 판독 실패) →
 * 모든 티커를 불명으로 본다(엄격 쪽 · 후보 DE 의 `null` 과 같은 결).
 */
export function openingCarryKRW(book, unpricedTickers) {
  if (!Array.isArray(book)) return 0
  const byTicker = new Map()
  for (const e of book) {
    if (!bookEntryUsable(e)) continue
    byTicker.set(e.ticker, (byTicker.get(e.ticker) ?? 0) + (e.basis - e.avgPrice) * e.qty)
  }
  let carry = 0
  for (const [t, k] of byTicker) carry += unpricedTickers === null || unpricedTickers?.has(t) ? Math.max(k, 0) : k
  return carry
}

/**
 * 후보 DT R4 — 기준가를 그날 첫 정상 시세의 `previousClose`(=`stck_sdpr` 기준가)로 티커당 1회 승격. 순수.
 * @returns 바뀐 새 배열 · 변경이 없으면 `null`. 이미 `'kis'` 면 다시 쓰지 않는다 — 기준가는 그날 불변이고
 *   반복 쓰기는 보유 패스마다 파일 쓰기 폭주다.
 */
export function upgradeOpeningBasis(book, ticker, previousClose) {
  if (!Array.isArray(book)) return null
  if (!(typeof previousClose === 'number' && Number.isFinite(previousClose) && previousClose > 0)) return null
  let changed = false
  const next = book.map((e) => {
    if (e === null || typeof e !== 'object' || e.ticker !== ticker || e.basisSource === 'kis') return e
    changed = true
    return { ...e, basis: previousClose, basisSource: 'kis' }
  })
  return changed ? next : null
}

/**
 * 후보 DT §Q-보완-D — 기준 자산이 **지연 확정**되는 날, 확정 전 보유 패스가 이미 받은 기준가(`stck_sdpr`)를 장부에 싣는다. 순수.
 * 그날은 확정 전 보유 패스가 `lastPriceAt` 을 오늘로 덮어 잠정 기준가가 전부 미지(§Q-보완-B)가 되고, 이것이 없으면 확정 뒤
 * 첫 루프 앞 판정이 현행 산식(매수 이후 누적)으로 돌아 장 시작 누적 평가손 트립(T7)이 남는다.
 * `seen` = Map(티커 → { date: KST ISO 날짜, basis }) · `date === today` 인 것만 쓴다(다른 날 관측·모양 손상은 버린다 = 미지 · Q5).
 * 값 검증·티커당 1회는 `upgradeOpeningBasis` 가 소유한다(사본 0). 본 적 없는 티커는 미지 그대로 — 보유 패스 승격을 기다린다.
 */
export function applySeenBasis(book, seen, today) {
  if (!Array.isArray(book) || !(seen instanceof Map) || typeof today !== 'string') return book
  let out = book
  for (const [ticker, s] of seen) {
    if (s?.date !== today) continue
    out = upgradeOpeningBasis(out, ticker, s.basis) ?? out
  }
  return out
}

/**
 * 계획 후보 1건에 대한 진입 시그널.
 * @param candidate plan.candidates[i]
 * @param price 현재가
 * @param portfolio { holdings: [{ticker, capitalBucket, strategy_key,...}], strategies?: 전략 맵 | null } (CL R4)
 * @param regimeParams { allowNewEntry, maxPositions, coreMaxPositions } (daemon `currentRegimeParams`)
 */
export function evaluateEntry(candidate, price, portfolio, regimeParams) {
  // EF R3-1 — 하락장 날 월간 보유 **재조정 매수**(코어 몫 · `rebalance` 있음)는 국면 게이트 두 개를 지난다.
  //   `coreRebalanceAllowed` 는 하락장 분기에서만 실린다(비-하락장은 키가 없어 현행 그대로). 멱등·상한·창은 아래 그대로.
  //   ⛔ 이 면제를 `rebalance` 없는 코어 후보·단기 몫·몫 미상으로 넓히지 마라(운영규칙 3).
  const coreRebalanceBypass =
    regimeParams?.coreRebalanceAllowed === true && candidate?.rebalance !== undefined && positionBucket(candidate) === 'core'
  if (!regimeParams?.allowNewEntry && !coreRebalanceBypass) return null
  // CN R8-2 (P5) — 진입 가능 키 화이트리스트. DOWNTREND 에서만 `currentRegimeParams` 가 싣는다
  // (비-DOWNTREND 는 키 자체가 없어 현행 그대로). 장중 국면이 DOWNTREND 로 바뀐 날 아침 계획의
  // 다른 전략 후보가 진입하지 못하게 하는 이중 방어다 — ⛔ 지우지 마라.
  if (!coreRebalanceBypass && Array.isArray(regimeParams.entryStrategyKeys) && !regimeParams.entryStrategyKeys.includes(candidate.strategyKey)) {
    return null
  }
  // BY R3 — 보유 수 상한은 **몫별**이다. 국면 최대 종목 수(`maxPositions`)는 단기 매매 보유만 세고,
  // 월간 보유는 `coreMaxPositions` 로 따로 센다. `build-plan` 빈 슬롯·`allocateCandidates`·
  // `apply-plan` 후보 수와 같은 규약이라 한 곳만 되돌리면 계획은 담는데 여기서 거부한다.
  // 비정수 상한(손상·누락)은 진입 0 — fail-closed(비교가 false 로 새면 상한이 풀린다).
  const bucket = positionBucket(candidate)
  // DN-3 C-2 — 월간 보유 재조정 매수(신규·추가). 수량은 계획의 `목표 − 계획 당시 보유` 다(예산으로 다시 나누지 않는다).
  //   ★ 멱등: **지금 보유 수량이 계획 당시 보유와 같을 때만** 산다. 주문이 나가면 포지션 수량이 목표로 바뀌어(낙관 반영)
  //     같은 tick·다음 tick·재기동 어디서 다시 불려도 이 조건이 거짓이다 = 이중 매수 없음. 체결 0주 취소면 보유가
  //     계획 당시로 돌아와 다시 살 수 있다(신규 진입과 같은 규약). 부분 체결이면 보유가 그 사이 값이라 다시 사지 않는다.
  //   주문 대기 중·단기 매매 보유·같은 티커 다중 포지션이면 사지 않는다. 형식이 어긋나면 null(외부 입력 · 지어내지 않는다).
  const rb = candidate.rebalance
  let rebalanceQty = null
  if (rb !== undefined) {
    if (bucket !== 'core') return null
    if (!rb || !Number.isInteger(rb.baseQty) || rb.baseQty < 0 || !Number.isInteger(rb.targetQty) || rb.targetQty <= rb.baseQty) return null
    const same = portfolio.holdings.filter((h) => h.ticker === candidate.ticker)
    if (same.length > 1) return null
    const h = same[0]
    if (h && (positionBucket(h) !== 'core' || h.pendingOrder)) return null
    if ((h ? h.qty : 0) !== rb.baseQty) return null
    rebalanceQty = rb.targetQty - rb.baseQty
  }
  const cap = bucket === 'core' ? regimeParams.coreMaxPositions : regimeParams.maxPositions
  const held = portfolio.holdings.filter((h) => positionBucket(h) === bucket).length
  // 추가 매수는 보유 종목 수를 늘리지 않는다 — 상한 검사는 새 종목(보유 0)일 때만이다. 상한 손상은 그래도 진입 0(fail-closed).
  if (!Number.isInteger(cap) || (held >= cap && !(rebalanceQty !== null && rb.baseQty > 0))) return null
  // 후보 `CL` R4 — 전략 정원(그 전략 단기 매매 보유 수 상한) 이중 방어. 계획 밖 경로(LLM·손편집 계획 ·
  // 장중 정원 축소 후 재기동)를 막는다. ⛔ 월간 보유 후보에는 걸지 마라 — `core-monthly-factor` 정원은
  // 자리표시 0 이라 걸면 월간 보유 진입이 전멸한다. `strategies` 맵을 모르면(로드 실패) 생략 —
  // 데몬의 `allow_new_entry` 와 같은 규약(파일 손상 하나가 그날 진입을 통째로 없애지 않는다).
  if (bucket === 'satellite' && portfolio.strategies && typeof portfolio.strategies === 'object') {
    const sCap = strategyCapacity(portfolio.strategies[candidate.strategyKey])
    if (sCap === null) return null
    if (strategyHeldCount(portfolio.holdings, candidate.strategyKey, portfolio.strategies) >= sCap) return null
  }
  if (rebalanceQty === null && portfolio.holdings.some((h) => h.ticker === candidate.ticker)) return null
  if (!Number.isFinite(price) || price <= 0) return null

  const entry = candidate.entry
  const split1 = entry?.splits?.[0]
  if (!split1) return null

  // 갭하락 하한. LIMIT_ON_DIP는 `price <= splits[0].price`면 진입하는데 **하한이 없어서**,
  // 개장가가 기준가보다 손절폭보다 깊게 빠지면 손절선이 이미 진입가 위에 놓인다 —
  // 진입 즉시 손절이 나간다. minPrice가 없는 계획(구버전)은 이 검사를 건너뛴다.
  if (Number.isFinite(entry.minPrice) && price < entry.minPrice) return null

  // 갭상승 상한. MARKET_OPEN이 개장가로 그냥 사는데 **상한이 없어서**, 기준가보다 크게 뛴
  // 개장가에 진입하면 익절폭이 이미 반쯤 사라진 자리에서 시작한다. minPrice와 대칭이고,
  // maxPrice가 없는 계획(구버전)은 이 검사를 건너뛴다.
  // LIMIT_ON_DIP은 진입 조건(price <= splits[0].price)이 이미 상한 아래라 영향이 없고,
  // BREAKOUT에서 triggerPrice > maxPrice인 계획은 apply-plan이 미리 거부한다.
  if (Number.isFinite(entry.maxPrice) && price > entry.maxPrice) return null

  let triggered = false
  if (entry.mode === 'MARKET_OPEN') triggered = true
  else if (entry.mode === 'LIMIT_ON_DIP') triggered = price <= split1.price
  else if (entry.mode === 'BREAKOUT') triggered = price >= (entry.triggerPrice ?? split1.price)
  if (!triggered) return null

  // DP R3 — 지정가는 호가 격자에 맞춰 보낸다(트리거 판정은 위에서 원래 값으로 끝났다). 방향은 즉시 체결
  //   가능한 쪽: 돌파는 올림(현재가 ≥ trigger ⇒ 현재가 ≥ ceil · ⑤ §8.2 진입 기준가 올림과 같은 결) · 눌림은
  //   내림(현재가 ≤ split ⇒ 현재가 ≤ floor). 정렬 불가 값이면 진입하지 않는다 — 비적합가는 KIS 거부 →
  //   관심 tick 마다 재주문 루프였다.
  //   창 재검사: 위의 min/maxPrice 검사는 **현재가**만 잰다. 정례 계획(triggerPrice == splits[0].price)이면
  //   현재가가 격자 위라 정렬가도 창 안에 있지만, 트리거와 split 이 다른 계획(LLM·손편집)에서는 돌파 올림이
  //   maxPrice 를 넘거나 눌림 내림이 minPrice 아래로 갈 수 있다(예: trigger 49,000 · split 50,020 →
  //   50,100 올림 > maxPrice 50,050). 그 tick 은 진입하지 않는다 — 정렬 불가와 같은 처리(상태 변경·래치 없음).
  let orderPrice = price
  if (entry.mode !== 'MARKET_OPEN') {
    orderPrice = entry.mode === 'LIMIT_ON_DIP' ? floorToTick(split1.price, candidate.market) : ceilToTick(split1.price, candidate.market)
    if (!isPositiveFinite(orderPrice)) return null
    if (Number.isFinite(entry.maxPrice) && orderPrice > entry.maxPrice) return null
    if (Number.isFinite(entry.minPrice) && orderPrice < entry.minPrice) return null
  }
  // 수량은 정렬된 가격으로 — 실제 전송가 기준이어야 현금 게이트·예산이 맞는다(재조정 매수는 수량 불변).
  const qty = rebalanceQty ?? Math.floor((candidate.budgetKRW * (split1.pctOfBudget / 100)) / orderPrice)
  if (!(qty > 0)) return null // NaN도 걸러낸다 (qty <= 0 은 NaN을 통과시킨다)

  return {
    type: REASON.PLAN_ENTRY_1,
    ticker: candidate.ticker,
    side: 'buy',
    qty,
    market: entry.mode === 'MARKET_OPEN',
    price: entry.mode === 'MARKET_OPEN' ? null : orderPrice,
    // DP R4 — 기록 전용(데몬 주문 로그 1줄). 판정·executor·trades 스키마는 읽지 않는다 · 같으면 키 없음.
    ...(entry.mode !== 'MARKET_OPEN' && orderPrice !== split1.price ? { unalignedPrice: split1.price } : {}),
    reason: REASON.PLAN_ENTRY_1,
    strategyTag: candidate.strategyTag,
    // 기록 전용(후보 CY) — 주문 이력에 전략 이름·종목명을 남긴다. 판정에는 쓰지 않는다 · 없으면 null.
    strategyKey: candidate.strategyKey ?? null,
    name: candidate.name ?? null,
    // 시장가 주문은 price가 null이라 executor의 현금 게이트가 금액을 계산할 수 없다.
    // 판정 시점 현재가를 넘겨 게이트가 슬리피지 여유를 얹어 쓰게 한다. 매도에는 붙이지 않는다.
    refPrice: price,
  }
}

/**
 * DN-3 C-2 — 월간 보유 재조정 **매도**(전량·부분) 시그널. 계획 `coreRebalance.items` 의 매도 항목 1건과 포지션 1건.
 * 수량 = 지금 보유 − 목표(시장가). 기존 매도 실행 경로(`executeSellSignal` → `executeSignal` 의 `hldg_qty` 상한·
 * pendingOrder·체결 조회)를 그대로 지난다 — 새 주문 유형이 아니다.
 *
 * ★ 멱등: 매도가 체결되면 보유 = 목표라 다시 거짓이고, 주문 중에는 호출부가 `hasPendingOrder` 로 건너뛴다.
 * ★ **지금 보유가 계획 당시보다 많으면 팔지 않는다** — 계획이 모르는 수량을 계획 수량으로 팔면 판정 근거가 없다.
 * 손절·트레일링·익절이 먼저다(호출부가 `evaluateHolding` 시그널이 없을 때만 부른다 · §6.1 손절 우선).
 * @returns 시그널 또는 null
 */
export function evaluateCoreRebalanceSell(position, item) {
  if (!item || positionBucket(position) !== 'core') return null
  if (!Number.isInteger(item.baseQty) || !Number.isInteger(item.targetQty) || item.targetQty < 0 || item.targetQty >= item.baseQty) return null
  const qty = position?.qty
  if (!Number.isInteger(qty) || qty <= item.targetQty || qty > item.baseQty) return null
  return sell(position, qty - item.targetQty, true, REASON.CORE_REBALANCE)
}

// ---------- helpers ----------

// 지정가(`market === false` = 익절)는 호가 올림으로 정렬해 보낸다(DP R2). 현재가 ≥ tp ⇒ 현재가 ≥ ceil(tp) 라
// 트리거된 순간 즉시 체결 가능하다. 정렬 불가(0·NaN 등)면 null — 호출부가 그 익절 단계를 소비하지 않는다.
// 시장가 경로(손절·트레일링·일일손실·EOD·재조정)는 정렬 함수를 부르지 않는다(I1).
function sell(position, qty, market, reason, price = null) {
  let aligned = null
  if (!market) {
    aligned = ceilToTick(price, position.market)
    if (!isPositiveFinite(aligned)) return null
  }
  return {
    type: reason,
    ticker: position.ticker,
    side: 'sell',
    qty,
    market,
    price: market ? null : aligned,
    // DP R4 — 기록 전용(데몬 주문 로그 1줄) · 같으면 키 없음.
    ...(!market && aligned !== price ? { unalignedPrice: price } : {}),
    reason,
    strategyTag: position.strategyTag,
    // 기록 전용(후보 CY) — 진입 당시 전략(포지션의 snake `strategy_key` · §5.2.1)·종목명. 없으면 null.
    strategyKey: position.strategy_key ?? null,
    name: position.name ?? null,
  }
}

function withTakeProfitFilled(position, idx) {
  const tp = position.takeProfit.map((t, i) => (i === idx ? { ...t, filled: true } : t))
  return { takeProfit: tp }
}

// 가격 sanity check (§9.4) — 본문은 말단 모듈 `priceSanity.mjs` 가 소유한다(BR-2 · summary.mjs 가 import 없이
// 쓰기 위해). 기존 소비자(daemon·build-plan·apply-plan)는 이 re-export 를 그대로 쓴다.
export { priceIsSane } from './priceSanity.mjs'
