/**
 * 후보 `DW` — 되돌림 스윙 S2a 가상 흐름 (분석 전용 · 스펙 docs/WORK-2026-11-14-swing-reversion-combo-spec.md)
 *
 * 함수 3개(`applySwing`·`s2aOps`·`s2aPlan`) · 최상위 부작용 0 — import 만으로는 아무것도 등록하지 않는다(G-DW1 ⓑ).
 * 소비자는 `ds-account-run.mjs --single --virtual-swing s2a` 하나다(1회성 자식 프로세스).
 * ⛔ `scripts/analysis/` 밖에서 import 하지 마라(G-DW1 ⓐ) — `strategyRules` 에 가상 규칙을 **프로세스 안에서** 등록한다.
 * 신호는 DN-5 `dn5-swing.mjs` S2a(:259-268)를 운영 함수(`adjustedSeries`·`topByMcap`·`rsi`·`atr`·`sma`)로 옮긴 것이다.
 * 가격 축: 신호·5일선 = 수정 봉(J 까지만 · 미래 0) · 체결·손절·호가 = 원 주가(ATR 은 J 의 원/수정 비율로 환산).
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { atr, rsi, sma } from '../../engine/indicators.mjs'
import { adjustedSeries, LEADER_L1_KEY, topByMcap } from '../../engine/leaderL1.mjs'
import { floorToTick } from '../../engine/pricing.mjs'
import { strategyRules } from '../../engine/strategyRules.mjs'
import { oneShareBudget } from '../build-plan.mjs'

export const S2A_KEY = 'virtual-swing-s2a' // 리포에 없는 문자열(구현 시 grep 0 확인 · 2026-11-14)
const TOP = 100 // DN-5 S2a top
const STOP_K = 2.5 // DN-5 S2a stopK
const MAX_HOLD = 10 // DN-5 S2a maxHold — 장후 분기는 strategyRules[S2A_KEY].maxHoldingDays 로 이 값을 읽는다
const MAX_POS = 3 // Q2 기본 — L1 과 같은 크기
const SIZE_PCT = 10 // Q2 기본 — AC 20% 이내
const fin = (v) => typeof v === 'number' && Number.isFinite(v)

/**
 * 패치를 적용한 설정 묶음 S → S2a 가상 전략을 얹은 **사본**. 원본·파일 무접촉. 위반은 throw(호출부가 BAD_SWING 으로 바꾼다).
 * 반환: { ...S, settings, strategies, virtual: true, virtualSwing: 's2a', skey }
 */
export function applySwing(S) {
  const dk = S?.settings?.downtrend_strategy_keys
  if (!Array.isArray(dk) || dk.length !== 0) throw new Error(`downtrend_strategy_keys 가 [] 가 아니다 (${JSON.stringify(dk)}) — 하락장 전략과 섞지 않는다`)
  const l1 = S?.strategies?.[LEADER_L1_KEY]
  if (!l1 || typeof l1 !== 'object') throw new Error(`${LEADER_L1_KEY} 행 없음 — S2a 행 사본의 원천`)
  if (S2A_KEY in strategyRules) throw new Error(`strategyRules 에 ${S2A_KEY} 가 이미 있다 — 두 번 등록하지 않는다`)
  if (S.strategies[S2A_KEY]) throw new Error(`${S2A_KEY} 행이 이미 있다 — 가상 키가 실제 전략과 겹친다`)
  const settings = structuredClone(S.settings)
  const strategies = structuredClone(S.strategies)
  // 규칙 9 — L1 행 사본(일일 손실 한도 등 승계 · 한도 불변은 러너가 세 국면으로 잰다)
  strategies[S2A_KEY] = { ...strategies[LEADER_L1_KEY], strategy_key: S2A_KEY, allowed_regimes: ['UPTREND', 'SIDEWAYS', 'CORRECTION'], active: true, max_positions: MAX_POS, position_size_pct: SIZE_PCT }
  // 규칙 10 — 매핑 끝에 붙인다(맨 뒤 흐름 = 기존 흐름 동작 0 변화 · DN-8 D7). 손상(배열 아님)은 고치지 않고 거부한다.
  for (const r of ['uptrend', 'sideways', 'correction']) {
    const k = `${r}_strategy_keys`
    if (!Array.isArray(settings[k])) throw new Error(`${k} 가 배열이 아니다 (${JSON.stringify(settings[k])})`)
    settings[k] = [...settings[k], S2A_KEY]
  }
  // 규칙 11 — 검사가 전부 끝난 뒤 1회 등록(실패 시 등록 0). fail-open 차단용(G-D13): s2aRank 는 S2a 입력만 갖는다 → 1단계 후보 배정 0.
  strategyRules[S2A_KEY] = {
    requiredIndicators: Object.freeze(['s2aRank']),
    entryMode: 'LIMIT_ON_DIP', // 쓰이지 않음(계획은 s2aPlan)
    triggerFrom: null,
    deriveLines: null,
    maxHoldingDays: MAX_HOLD,
    entryCutoffHhmm: null, // DE 비적용
    lossReentryBlock: false,
    matchesCandidate(candidate) {
      const r = candidate?.indicators?.s2aRank
      return Number.isInteger(r) && r >= 1 && r <= TOP
    },
  }
  return { ...S, settings, strategies, virtual: true, virtualSwing: 's2a', skey: S2A_KEY }
}

/**
 * 계획(규칙 13) — ref = E 원 주가 시가 · 손절 = 호가 내림(ref − 2.5×ATR원) · 예산 = 기준자산 × 10% · 익절 없음.
 * 위반(손절이 (0, ref) 밖 · 1주 불가 · 입력 비정상)은 null — 지어내지 않는다.
 */
export function s2aPlan({ ref, atr20Raw, market, baseEquityKRW }) {
  if (!fin(ref) || ref <= 0 || !fin(atr20Raw) || atr20Raw <= 0) return null
  const raw = ref - STOP_K * atr20Raw
  if (!(raw > 0)) return null
  const stop = floorToTick(raw, market)
  if (!(stop > 0 && stop < ref)) return null
  const { budgetKRW, oneShare } = oneShareBudget(baseEquityKRW, SIZE_PCT, ref)
  if (!oneShare) return null
  return { stop, budgetKRW }
}

/**
 * 신호·청산 판정(규칙 1~6 · 16). extDays = raw-ext 날짜별 행 · tradingDays = 러너 거래일 · from/to = 평가 구간(YYYYMMDD).
 * 반환: { vkey, signals: Map<E, row[]>(시총 순) , aboveSma5(ticker, t) → boolean, plan, universe }
 * ⚠️ signals 의 행은 실행 간 공유된다 — 소비자는 사본으로 배정한다(assignByPriority 가 strategyKey 를 심는다).
 */
export function s2aOps({ extDays, tradingDays, from, to }) {
  const extBy = new Map(extDays.map((d) => [d.date, d]))
  const tops = []
  const universe = new Set()
  for (let k = 1; k < tradingDays.length; k++) {
    const E = tradingDays[k]
    if ((from && E < from) || (to && E > to)) continue
    const J = tradingDays[k - 1] // 신호일 = E 직전 거래일 — J 종가까지의 봉만 쓴다
    const day = extBy.get(J)
    if (!day) continue // 규칙 1 — J 자료 없음 = 그날 신호 0
    const top = topByMcap(day, ['KOSPI', 'KOSDAQ'], TOP)
    tops.push({ E, J, top })
    for (const x of top) universe.add(x.tk)
  }
  // 규칙 3 — 종목군에 한 번이라도 든 티커만 남긴 사본(티커별 앞방향 연결이라 그 티커의 봉은 비트 동일 · 메모리만 준다)
  const keep = (rows) => rows.filter((r) => Array.isArray(r) && universe.has(r[0]))
  const { series } = adjustedSeries(extDays.map((d) => ({ date: d.date, KOSPI: keep(d.KOSPI), KOSDAQ: keep(d.KOSDAQ) })))
  const signals = new Map()
  for (const { E, J, top } of tops) {
    const rows = []
    top.forEach(({ tk }, i) => {
      const s = series.get(tk)
      const j = s?.at.get(J)
      if (j === undefined || j + 1 < 200) return // 40봉 · SMA200 둘 다 j+1 ≥ 200 이면 있다
      const closes = s.bars.slice(j - 199, j + 1).map((b) => b.close)
      const m200 = sma(closes, 200)
      const r2 = rsi(closes.slice(-40), 2)
      const b = s.bars[j]
      if (!fin(m200) || !fin(r2) || !(r2 < 5) || !(b.close > m200)) return
      const a = atr(s.bars.slice(j - 20, j + 1), 20)
      const atr20Raw = fin(a) ? (a * b.rawClose) / b.close : null // 규칙 5 — J 원 단위 환산
      if (!fin(atr20Raw) || atr20Raw <= 0) return
      rows.push({ ticker: tk, name: s.name, market: s.market, indicators: { s2aRank: i + 1, atr20Raw } })
    })
    if (rows.length) signals.set(E, rows)
  }
  // 규칙 16 — 수정 봉 종가_t > SMA5_t (DN-5 S2 청산 · 봉 부족·결측은 false = 청산 신호 없음)
  const aboveSma5 = (ticker, t) => {
    const s = series.get(ticker)
    const i = s?.at.get(t)
    if (i === undefined || i + 1 < 5) return false
    const m5 = sma(s.bars.slice(i - 4, i + 1).map((b) => b.close), 5)
    return fin(m5) && s.bars[i].close > m5
  }
  return { vkey: S2A_KEY, signals, aboveSma5, plan: s2aPlan, universe: universe.size }
}
