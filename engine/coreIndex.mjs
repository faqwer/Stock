/**
 * 월간 보유 — 지수 관점(DN-3 · docs/WORK-2026-11-05-dn3-index-core-spec.md Part C-1·C-2) 순수 함수 1벌.
 *
 * KOSPI 시가총액 상위 N · 시총가중 · 종목당 상한 20%(코어 예산 대비) · 월 1회 전 종목 목표 비중 재조정.
 * 소비자: `scripts/core-monthly.mjs`(스냅샷) · `scripts/build-plan.mjs`(재조정 계획) · `scripts/apply-plan.mjs`(검증) ·
 * `engine/risk.mjs`(데몬 판정) · `scripts/analysis/dn-h6.mjs`(백테스트). ⛔ 사본을 만들지 마라 — 계획을 만든 함수와
 * 검증하는 함수가 같아야 "LLM 이 지어낸 비중" 을 apply-plan 이 비트 단위로 잡는다.
 * I/O 0 · 시계 0.
 */

import { positionBucket } from './state.mjs'

/** 종목당 비중 상한(코어 예산 대비). `MAX_POSITION_SIZE_PCT`(계좌 대비 20%)와 같은 값이지만 축이 다르다. */
export const CORE_WEIGHT_CAP = 0.2

/** 시총 상위 N 의 N(사용자 판정 Q1 · 2026-11-05). 스냅샷은 언제나 이만큼 싣는다. */
export const CORE_INDEX_TOP_N = 30

/** 부동소수 비교 여유 — `cappedWeights` 의 고정 판정과 같은 값(검증이 생성 함수보다 엄격하면 정상 계획이 거부된다). */
export const CORE_WEIGHT_EPS = 1e-12

/**
 * 시총 비례 + 종목당 상한(초과분을 남은 종목에 시총 비례로 반복 재배분).
 * 상한으로 100% 를 못 채우는 종목 수(n × cap < 1)면 **전 종목 상한**이고 나머지는 현금으로 남는다 —
 * 동일비중(1/n)으로 접으면 상한을 넘는다(그 계획은 apply-plan 이 거부해 그날 단기 매매까지 잃는다).
 * ponytail: 백테스트(n = 10·30)는 이 분기에 닿지 않아 결과가 옮기기 전과 같다.
 */
export function cappedWeights(mcaps, cap = CORE_WEIGHT_CAP) {
  const n = mcaps.length
  if (!n) return []
  if (n * cap < 1) return mcaps.map(() => cap)
  const w = new Array(n).fill(0)
  const fixed = new Array(n).fill(false)
  for (let iter = 0; iter < n; iter++) {
    const freeSum = mcaps.reduce((a, m, i) => a + (fixed[i] ? 0 : m), 0)
    const left = 1 - w.reduce((a, x, i) => a + (fixed[i] ? x : 0), 0)
    let changed = false
    for (let i = 0; i < n; i++) if (!fixed[i]) w[i] = (left * mcaps[i]) / freeSum
    for (let i = 0; i < n; i++) if (!fixed[i] && w[i] > cap + CORE_WEIGHT_EPS) { w[i] = cap; fixed[i] = true; changed = true }
    if (!changed) break
  }
  return w
}

/**
 * 스냅샷 `scored`(시총 순위) → 목표 비중 상위 `n`. `n` 은 `settings.core_max_positions` 다(1~TOP_N 정수 ·
 * 손상이면 `null` → 호출자가 재조정하지 않는다). 순위·시총이 깨진 행이 하나라도 있으면 `null` — 일부만으로 비중을
 * 다시 나누면 남은 종목이 부풀어 상한 축이 거짓이 된다.
 * @returns `[{ ticker, name, rank, mktcap, weight }]` 순위 오름차순 | null
 */
export function coreTargetWeights(scored, n) {
  if (!Array.isArray(scored) || !Number.isInteger(n) || n < 1 || n > CORE_INDEX_TOP_N) return null
  const rows = [...scored].sort((a, b) => a?.rank - b?.rank)
  for (const r of rows) {
    if (!/^\d{6}$/.test(String(r?.ticker ?? '')) || !Number.isInteger(r?.rank) || !(Number.isFinite(r?.mktcap) && r.mktcap > 0)) return null
  }
  const top = rows.slice(0, n)
  if (top.length === 0) return null
  const w = cappedWeights(top.map((r) => r.mktcap))
  return top.map((r, i) => ({ ticker: String(r.ticker), name: r.name ?? null, rank: r.rank, mktcap: r.mktcap, weight: w[i] }))
}

/**
 * 종목별 목표 예산 = 코어 상한 × 비중 (`build-plan` 의 옛 `corePerNameBudgetKRW` = 예산 ÷ 상한 을 대체).
 * 비중이 0~상한 밖이거나 예산이 0 이상 유한이 아니면 `null`(편성하지 않는다 · 지어내지 않는다).
 */
export function coreTargetBudgetKRW(coreCapKRW, weight) {
  if (!Number.isFinite(coreCapKRW) || coreCapKRW < 0) return null
  if (!Number.isFinite(weight) || weight < 0 || weight > CORE_WEIGHT_CAP + CORE_WEIGHT_EPS) return null
  return Math.floor(coreCapKRW * weight)
}

/** 목표 수량 = floor(목표 예산 ÷ 기준가). 1주 미만이면 0 — ⛔ 수량을 올려 메우지 않는다. */
export function coreTargetQty(coreCapKRW, weight, refPrice) {
  const b = coreTargetBudgetKRW(coreCapKRW, weight)
  if (b === null || !(Number.isFinite(refPrice) && refPrice > 0)) return null
  return Math.floor(b / refPrice)
}

/**
 * 재조정 계획의 매도 항목 — 목표가 계획 당시 보유보다 작은 것(전량·부분).
 * 계획 파일은 외부 입력이라 형식이 어긋난 항목은 **버린다**(팔지 않는다).
 */
export function coreSellItems(plan) {
  const items = plan?.coreRebalance?.items
  if (!Array.isArray(items)) return []
  return items.filter(
    (it) =>
      /^\d{6}$/.test(String(it?.ticker ?? '')) &&
      Number.isInteger(it.baseQty) &&
      Number.isInteger(it.targetQty) &&
      it.targetQty >= 0 &&
      it.targetQty < it.baseQty,
  )
}

/**
 * 재조정 매도 대금(계획 시가 기준) — apply-plan 현금 순액 규칙과 build-plan 현금 상한(후보 ES R7)의 **공용 원천**(⛔ 사본 금지).
 * 시가를 모르는 항목은 0(대금을 지어내지 않는다 = 필요 현금을 크게 보는 안전 방향).
 */
export function coreSellProceedsKRW(plan) {
  return coreSellItems(plan).reduce((a, it) => a + (Number.isFinite(it.refPrice) && it.refPrice > 0 ? (it.baseQty - it.targetQty) * it.refPrice : 0), 0)
}

/**
 * 재조정 매도가 아직 끝나지 않았는가 — 매수는 이것이 false 일 때만 나간다(매도 먼저 → 체결 확인 → 매수 · 운영규칙 4).
 * 그 종목 월간 보유 포지션이 있고 ㈀ 주문이 걸려 있거나 ㈁ 목표보다 많이 남았으면 미완료다.
 * 포지션이 사라졌으면(전량 매도 체결·손절) 완료다. 팔 수 없는 상태가 이어지면 그날 매수가 0 이다 — 안전 방향.
 */
export function coreSellsOutstanding(plan, positions) {
  const list = Array.isArray(positions) ? positions : []
  return coreSellItems(plan).some((it) =>
    list.some((p) => String(p?.ticker) === String(it.ticker) && positionBucket(p) === 'core' && (p.pendingOrder || p.qty > it.targetQty)),
  )
}

/**
 * 재조정 매수가 하나도 나가지 않았는가 (리뷰 권고 6 · 장 마감 판정용 · 순수 함수).
 * 매수 후보(`rebalance`)가 있고, 그 전부가 **지금도 계획 당시 보유 그대로**(주문 대기 0 · 수량 무변화)면 true.
 * 상태(포지션)로만 판정한다 — 데몬 재기동으로 메모리 계수가 지워져도 같은 답이다. 형식이 어긋난 후보는 세지 않는다.
 */
export function coreRebalanceBuysStalled(plan, positions) {
  const list = Array.isArray(positions) ? positions : []
  const buys = (Array.isArray(plan?.candidates) ? plan.candidates : []).filter(
    (c) => positionBucket(c) === 'core' && Number.isInteger(c?.rebalance?.baseQty) && Number.isInteger(c?.rebalance?.targetQty) && c.rebalance.targetQty > c.rebalance.baseQty,
  )
  if (buys.length === 0) return false
  return buys.every((c) => {
    const mine = list.filter((p) => String(p?.ticker) === String(c.ticker) && positionBucket(p) === 'core')
    const qty = mine.reduce((a, p) => a + (Number.isInteger(p.qty) ? p.qty : 0), 0)
    return !mine.some((p) => p.pendingOrder) && qty === c.rebalance.baseQty
  })
}
