/**
 * 후보 `DW`·`DY`·`EA` — 가상 스윙 흐름 (분석 전용 · 스펙 docs/archive/WORK-2026-11-14-swing-reversion-combo-spec.md · docs/archive/WORK-2026-11-16-dx-account-integration-spec.md · docs/archive/WORK-2026-11-16-ea-downtrend-vol-reversal-spec.md)
 *
 * 함수 10개(`applySwing`·`s2aOps`·`dxOps`·`eaOps`·`s2aPlan` · EB `coreVolScaleAt`·`coreVolScaleOf` · EG `pbOps`·`stockUptrendAt`·`pullbackSignalAt`) · 최상위 부작용 0 — import 만으로는 아무것도 등록하지 않는다(G-DW1·G-DY1·G-EA1 ⓑ).
 * 소비자는 `ds-account-run.mjs --single --virtual-swing s2a|dx-q1|dx-q2|ea-v0|ea-v1|pb-a|pb-b|pb-c` 하나다(1회성 자식 프로세스 · 한 프로세스 한 종류).
 * EA·EG(하락장 전용)는 매핑 3개를 건드리지 않고 `downtrend_strategy_keys = [VKEY]` + 가상 하락장 해석기(DV 와 같은 모양 · 운영 상한 상수)로 들어간다.
 * ⛔ `scripts/analysis/` 밖에서 import 하지 마라(G-DW1 ⓐ) — `strategyRules` 에 가상 규칙을 **프로세스 안에서** 등록한다.
 * 종류마다 다른 곳은 신호 원천·계획 손절폭·장후 판정 세 군데뿐이다 — 시뮬레이터는 `ops.swing = { tag, vkey, rankKey, signals, plan, eod }` 하나만 본다.
 * S2a 신호 = DN-5 `dn5-swing.mjs` S2a(:259-268) · DX 신호 = `dn6-leader-pead.mjs` 의 `peadSignals`·`near52Filter` import(사본 0).
 * 가격 축: 신호·ATR·청산 판정 = 수정 봉(그날까지만 · 미래 0) · 체결·손절·호가 = 원 주가(그날 원/수정 비율로 환산).
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { atr, rsi, sma } from '../../engine/indicators.mjs'
import { adjustedSeries, LEADER_L1_KEY, topByMcap } from '../../engine/leaderL1.mjs'
import { floorToTick } from '../../engine/pricing.mjs'
import { isSaneLossPct } from '../../engine/risk.mjs'
import { DOWNTREND_EXPOSURE_PCT, DOWNTREND_MAX_POSITIONS, resolveActiveStrategies } from '../../engine/state.mjs'
import { strategyRules } from '../../engine/strategyRules.mjs'
import { oneShareBudget } from '../build-plan.mjs'
import { DX_VARIANTS, loadEvents, near52Filter, peadSignals } from './dn6-leader-pead.mjs'

export const S2A_KEY = 'virtual-swing-s2a' // 리포에 없는 문자열(구현 시 grep 0 확인 · 2026-11-14)
const PREFIX = 'virtual-swing-' // 한 프로세스 한 종류 — 이 접두사의 등록이 하나라도 있으면 거부
const STOP_K = 2.5 // DN-5 S2a stopK — s2aPlan 기본값(s2a 호출값)
const MAX_POS = 3 // DW Q2 · DY Q1 기본 — L1 과 같은 크기
const SIZE_PCT = 10 // AC 20% 이내
const DX_TOP = 200 // dn6 near52Filter·dn5 simulate 'P' 의 종목군(시총 상위 200 · 원천이 export 하지 않는다)
const CHANDELIER_K = 3 // 원천 dn5-swing.mjs:250 `p.hiClose - 3 * a`(export 하지 않는다)
const EA_POOL = 100 // EA 규칙 1 — 시총 상위 100
const EA_PICK = 5 // EA 규칙 3 — 패자 하위 5(정원 2 의 여유분)
const EA_LOOKBACK = 5 // EA 규칙 2 — 5거래일 수익률(낙폭 순위)
const EA_VOL_N = 20 // EA 규칙 4 — 실현변동성 창(일간 로그수익률 20개)
const EA_VOL_WINDOW = 250 // EA 규칙 4 — 분위 창(J 미포함 직전 250거래일)
const EA_LIMIT_DOWN = -0.29 // EA 규칙 3 — J 종가가 전일 대비 이 이하 = 하한가(체결 불가 자리)
// 후보 EG(하락장 × 종목 상승 추세 눌림목 · docs/WORK-2026-11-18-eg-downtrend-pullback-spec.md) — 전부 사전 고정 리터럴
const PB_POOL = 100 // 규칙 1 — 시총 상위 100(EA 와 같은 종목군 크기)
const PB_PICK = 5 // 규칙 4 — 시총 순 상위 5(정원 2 의 여유분)
const PB_MAX_HOLD = 10 // 규칙 6 — 보유 10거래일째 장후 → 익일 시가
const PB_U_BARS = 65 // 규칙 2 — SMA60_{J−5} 에 필요한 봉 수(J 포함)
const PB_B_TOUCH = 1.01 // B — low_J ≤ SMA20 × 1.01
const PB_B_VOL_RATIO = 0.8 // B — 직전 3일 평균 거래량 < 그 앞 20일 평균 × 0.8
const PB_C_JUMP = 0.07 // C — 장대양봉 전일 대비 +7% 이상
const PB_C_VOL_MULT = 2 // C — 장대양봉 거래량 ≥ 직전 20일 평균 × 2
const PB_C_DRY = 0.5 // C — K+1~J 최대 거래량 ≤ vol_K × 0.5
// 후보 EH(두 번째 눌림목 · docs/WORK-2026-11-18-eh-second-pullback-spec.md) — B 의 하위 집합(B 조건 전부 + "두 번째" 조건) · 전부 사전 고정
const PB_B1_LOOK = 60 // ① — 직전 눌림·신고가를 찾는 창(J−60~J−1)
const PB_B2_HIGH_FROM = 20 // ② — 20일 고점 H 를 찾는 창 시작(J−20)
const PB_B2_HIGH_TO = 3 // ② — 창 끝(J−3 · 두 다리가 들어갈 자리)
const PB_B2_LEG = 0.02 // ② — 반등 ≥ +2% · 재하락 ≤ −2%(종가 기준)
const fin = (v) => typeof v === 'number' && Number.isFinite(v)

/** 종류 표(DY 규칙 A) — DX 수치는 DX_VARIANTS 에서 읽는다(⛔ 리터럴 사본 금지). */
const KINDS = Object.freeze({
  s2a: { vkey: S2A_KEY, rankKey: 's2aRank', top: 100, maxHold: 10, stopK: STOP_K }, // DN-5 S2a top·maxHold
  'dx-q1': { vkey: 'virtual-swing-dx-q1', rankKey: 'dxRank', top: DX_TOP, maxHold: DX_VARIANTS.Q1.maxHold, stopK: DX_VARIANTS.Q1.stopK },
  'dx-q2': { vkey: 'virtual-swing-dx-q2', rankKey: 'dxRank', top: DX_TOP, maxHold: DX_VARIANTS.Q2.maxHold, stopK: DX_VARIANTS.Q2.stopK },
  // EA — top = 순위 상한(EA_PICK · matchesCandidate) · 종목군 크기는 EA_POOL · downtrend = 하락장 전용(매핑 3개 무접촉) · volGate = V1
  'ea-v0': { vkey: 'virtual-swing-ea-v0', rankKey: 'eaRank', top: EA_PICK, maxHold: 5, stopK: STOP_K, downtrend: true, volGate: false },
  'ea-v1': { vkey: 'virtual-swing-ea-v1', rankKey: 'eaRank', top: EA_PICK, maxHold: 5, stopK: STOP_K, downtrend: true, volGate: true },
  // EG — 하락장 전용(EA 와 같은 경로) · 변형 = 신호·청산 정의(pbOps)
  'pb-a': { vkey: 'virtual-swing-pb-a', rankKey: 'pbRank', top: PB_PICK, maxHold: PB_MAX_HOLD, stopK: STOP_K, downtrend: true, pb: 'A' },
  'pb-b': { vkey: 'virtual-swing-pb-b', rankKey: 'pbRank', top: PB_PICK, maxHold: PB_MAX_HOLD, stopK: STOP_K, downtrend: true, pb: 'B' },
  'pb-c': { vkey: 'virtual-swing-pb-c', rankKey: 'pbRank', top: PB_PICK, maxHold: PB_MAX_HOLD, stopK: STOP_K, downtrend: true, pb: 'C' },
  // EH — B 하위 집합 두 정의(청산·상한은 B 와 같다)
  'pb-b1': { vkey: 'virtual-swing-pb-b1', rankKey: 'pbRank', top: PB_PICK, maxHold: PB_MAX_HOLD, stopK: STOP_K, downtrend: true, pb: 'B1' },
  'pb-b2': { vkey: 'virtual-swing-pb-b2', rankKey: 'pbRank', top: PB_PICK, maxHold: PB_MAX_HOLD, stopK: STOP_K, downtrend: true, pb: 'B2' },
  // 후보 EI-B(운영 설계 확인) — ① 와 같은 신호 · 20일선 이탈·시간 상한 청산을 "다음 날 시가" 대신 **당일 종가**(운영 15:00 시장가 매도의 일봉 근사)
  'pb-b1c': { vkey: 'virtual-swing-pb-b1c', rankKey: 'pbRank', top: PB_PICK, maxHold: PB_MAX_HOLD, stopK: STOP_K, downtrend: true, pb: 'B1', closeExit: true },
})
export const SWING_KINDS = Object.freeze(Object.keys(KINDS))
export const swingKey = (kind) => KINDS[kind]?.vkey ?? null

/**
 * 패치를 적용한 설정 묶음 S → 가상 스윙 전략을 얹은 **사본**. 원본·파일 무접촉. 위반은 throw(호출부가 BAD_SWING 으로 바꾼다).
 * 반환: { ...S, settings, strategies, virtual: true, virtualSwing: kind, skey }
 */
export function applySwing(S, kind = 's2a') {
  if (!Object.hasOwn(KINDS, kind)) throw new Error(`알 수 없는 가상 스윙 종류 ${JSON.stringify(kind)} — ${SWING_KINDS.join('·')} 만`)
  const { vkey, rankKey, top: TOP, maxHold, downtrend = false } = KINDS[kind]
  const dk = S?.settings?.downtrend_strategy_keys
  if (!Array.isArray(dk) || dk.length !== 0) throw new Error(`downtrend_strategy_keys 가 [] 가 아니다 (${JSON.stringify(dk)}) — 하락장 전략과 섞지 않는다`)
  const l1 = S?.strategies?.[LEADER_L1_KEY]
  if (!l1 || typeof l1 !== 'object') throw new Error(`${LEADER_L1_KEY} 행 없음 — 가상 스윙 행 사본의 원천`)
  // 이중 등록(s2a 자기 키 포함)을 막는 유일한 검사 — G-DW1 ⓖ① 역주입 지점(문구가 아니라 "두 번째 호출이 throw" 로 잡힌다)
  const other = Object.keys(strategyRules).find((k) => k.startsWith(PREFIX))
  if (other) throw new Error(`strategyRules 에 가상 스윙 ${other} 가 등록돼 있다 — 한 프로세스 한 종류`)
  if (S.strategies[vkey]) throw new Error(`${vkey} 행이 이미 있다 — 가상 키가 실제 전략과 겹친다`)
  const settings = structuredClone(S.settings)
  const strategies = structuredClone(S.strategies)
  if (downtrend) {
    // EA 규칙 4·5 — 하락장 전용. 매핑 3개 무접촉 · 정원 = 운영 하락장 상수 · 비중 10%(× 2 = 운영 노출 상한 20%).
    strategies[vkey] = { ...strategies[LEADER_L1_KEY], strategy_key: vkey, allowed_regimes: ['DOWNTREND'], active: true, max_positions: DOWNTREND_MAX_POSITIONS, position_size_pct: SIZE_PCT }
    // DV 규칙 14 와 같은 근거 — 운영 computeDailyLossLimit 은 가상 키를 못 보고 하락장 폴백(−2)을 낸다. 행 값이 정상 범위이고 ≤ −2 일 때만
    //   운영이 냈을 값과 같다 → 아니면 거부(⛔ 값을 고치지 않는다).
    const loss = strategies[vkey].max_daily_loss_pct
    if (!isSaneLossPct(loss) || loss > -2) throw new Error(`${vkey} max_daily_loss_pct=${JSON.stringify(loss)} — 정상 범위이고 ≤ −2 여야 한다(운영 한도와 같아지는 조건)`)
    settings.downtrend_strategy_keys = [vkey]
  } else {
    // DW 규칙 9 — L1 행 사본(일일 손실 한도 등 승계 · 한도 불변은 러너가 세 국면으로 잰다)
    strategies[vkey] = { ...strategies[LEADER_L1_KEY], strategy_key: vkey, allowed_regimes: ['UPTREND', 'SIDEWAYS', 'CORRECTION'], active: true, max_positions: MAX_POS, position_size_pct: SIZE_PCT }
    // DW 규칙 10 — 매핑 끝에 붙인다(맨 뒤 흐름 = 기존 흐름 동작 0 변화 · DN-8 D7). 손상(배열 아님)은 고치지 않고 거부한다.
    // DY 규칙 2 — 빈 매핑([])은 사용자가 그 국면 신규 진입을 멈춘 상태다(⑤ S6 규칙 10) → 가상 키가 되살리지 않게 거부한다.
    for (const r of ['uptrend', 'sideways', 'correction']) {
      const k = `${r}_strategy_keys`
      if (!Array.isArray(settings[k])) throw new Error(`${k} 가 배열이 아니다 (${JSON.stringify(settings[k])})`)
      if (settings[k].length === 0) throw new Error(`${k} 가 [] 다 — 멈춘 국면을 가상 키로 되살리지 않는다`)
      settings[k] = [...settings[k], vkey]
    }
  }
  // DW 규칙 11 — 검사가 전부 끝난 뒤 1회 등록(실패 시 등록 0). fail-open 차단용(G-D13): rankKey 는 가상 흐름 입력만 갖는다 → 1단계 후보 배정 0.
  strategyRules[vkey] = {
    requiredIndicators: Object.freeze([rankKey]),
    entryMode: 'LIMIT_ON_DIP', // 쓰이지 않음(계획은 ops.swing.plan)
    triggerFrom: null,
    deriveLines: null,
    maxHoldingDays: maxHold,
    entryCutoffHhmm: null, // DE 비적용
    lossReentryBlock: false,
    matchesCandidate(candidate) {
      const r = candidate?.indicators?.[rankKey]
      return Number.isInteger(r) && r >= 1 && r <= TOP
    },
  }
  if (!downtrend) return { ...S, settings, strategies, virtual: true, virtualSwing: kind, skey: vkey }
  // EA — 러너가 S.resolveActive·downtrendEligible 을 picksFor·시뮬레이터에 주입한다(DV 와 같은 경로 · 운영 허용 목록 무접촉)
  return { ...S, settings, strategies, virtual: true, virtualSwing: kind, skey: vkey, resolveActive: downtrendResolver(vkey), downtrendEligible: [vkey] }
}

/**
 * EA 가상 하락장 해석기 — 비-DOWNTREND 는 운영 결과 그대로 · DOWNTREND 는 운영 분기와 같은 순서로 매핑을 돌되 허용 목록 = [vkey]
 * (virtual-downtrend.mjs 규칙 9 와 같은 모양 · 그쪽은 applyVirtual 안 클로저라 import 불가). 상한 = 운영 상수(리터럴 0).
 */
function downtrendResolver(vkey) {
  return (regimeData, st, sg) => {
    if (regimeData?.regime !== 'DOWNTREND') return resolveActiveStrategies(regimeData, st, sg)
    const empty = (warnings) => ({ list: [], warnings, regimeMaxPositions: 0, regimeExposurePct: 0 })
    const keys = st?.downtrend_strategy_keys
    if (!Array.isArray(keys) || keys.length === 0 || !sg || typeof sg !== 'object') return empty([])
    const list = []
    const warnings = []
    for (const key of new Set(keys)) {
      if (key !== vkey) {
        warnings.push(`${key} 는 가상 허용 목록 밖 — 제외`)
        continue
      }
      const s = sg[key]
      if (!s || typeof s !== 'object' || s.active === false || !Array.isArray(s.allowed_regimes) || !s.allowed_regimes.includes('DOWNTREND')) {
        warnings.push(`${key} 행 없음·꺼짐·DOWNTREND 미허용 — 제외`)
        continue
      }
      list.push({ strategy: s, key })
    }
    return list.length ? { list, warnings, regimeMaxPositions: DOWNTREND_MAX_POSITIONS, regimeExposurePct: DOWNTREND_EXPOSURE_PCT } : empty(warnings)
  }
}

/**
 * 계획(DW 규칙 13 · DY 규칙 10) — ref = E 원 주가 시가 · 손절 = 호가 내림(ref − k×ATR원) · 예산 = 기준자산 × 10% · 익절 없음.
 * 위반(손절이 (0, ref) 밖 · 1주 불가 · 입력 비정상)은 null — 지어내지 않는다.
 */
export function s2aPlan({ ref, atr20Raw, market, baseEquityKRW, stopK = STOP_K }) {
  if (!fin(ref) || ref <= 0 || !fin(atr20Raw) || atr20Raw <= 0 || !fin(stopK) || stopK <= 0) return null
  const raw = ref - stopK * atr20Raw
  if (!(raw > 0)) return null
  const stop = floorToTick(raw, market)
  if (!(stop > 0 && stop < ref)) return null
  const { budgetKRW, oneShare } = oneShareBudget(baseEquityKRW, SIZE_PCT, ref)
  if (!oneShare) return null
  return { stop, budgetKRW }
}

/** 평가 구간 E 마다 J(직전 거래일) 시총 상위 top · 종목군 티커 집합(DW 규칙 1·3 — S2a·DX 공용). */
function topsOf(extDays, tradingDays, from, to, top) {
  const extBy = new Map(extDays.map((d) => [d.date, d]))
  const tops = []
  const universe = new Set()
  for (let k = 1; k < tradingDays.length; k++) {
    const E = tradingDays[k]
    if ((from && E < from) || (to && E > to)) continue
    const J = tradingDays[k - 1] // 신호일 = E 직전 거래일 — J 종가까지의 봉만 쓴다
    const day = extBy.get(J)
    if (!day) continue // J 자료 없음 = 그날 신호 0
    const t = topByMcap(day, ['KOSPI', 'KOSDAQ'], top)
    tops.push({ E, J, top: t })
    for (const x of t) universe.add(x.tk)
  }
  // 종목군에 한 번이라도 든 티커만 남긴 사본(티커별 앞방향 연결이라 그 티커의 봉은 비트 동일 · 메모리만 준다)
  const keep = (rows) => rows.filter((r) => Array.isArray(r) && universe.has(r[0]))
  const kept = extDays.map((d) => ({ date: d.date, KOSPI: keep(d.KOSPI), KOSDAQ: keep(d.KOSDAQ) }))
  return { tops, universe, kept, extBy }
}

/** J 원 단위 ATR — atr(J 까지 21봉, 20) × rawClose_J / close_J(DW 규칙 5 · DY 규칙 6). 21봉 미만·비정상은 null. */
function atrRawAt(s, j) {
  if (j === undefined || j < 20) return null
  const a = atr(s.bars.slice(j - 20, j + 1), 20)
  const b = s.bars[j]
  const v = fin(a) ? (a * b.rawClose) / b.close : null
  return fin(v) && v > 0 ? v : null
}

/**
 * S2a 신호·청산 판정(DW 규칙 1~6 · 16). extDays = raw-ext 날짜별 행 · tradingDays = 러너 거래일 · from/to = 평가 구간(YYYYMMDD).
 * 반환: { tag, vkey, rankKey, signals: Map<E, row[]>(시총 순), aboveSma5(ticker, t), eod(p, t), plan, universe }
 * ⚠️ signals 의 행은 실행 간 공유된다 — 소비자는 사본으로 배정한다(assignByPriority 가 strategyKey 를 심는다).
 */
export function s2aOps({ extDays, tradingDays, from, to }) {
  const { tops, universe, kept } = topsOf(extDays, tradingDays, from, to, KINDS.s2a.top)
  const { series } = adjustedSeries(kept)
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
      const atr20Raw = atrRawAt(s, j)
      if (atr20Raw === null) return
      rows.push({ ticker: tk, name: s.name, market: s.market, indicators: { s2aRank: i + 1, atr20Raw } })
    })
    if (rows.length) signals.set(E, rows)
  }
  const aboveSma5 = aboveSma5Of(series)
  const eod = (p, t) => (aboveSma5(p.ticker, t) ? { exit: 'S2A_ABOVE_SMA5' } : {})
  return { tag: 's2a', vkey: S2A_KEY, rankKey: 's2aRank', signals, aboveSma5, eod, plan: s2aPlan, universe: universe.size }
}

/** DW 규칙 16 — 수정 봉 종가_t > SMA5_t (DN-5 S2 청산 · 봉 부족·결측은 false = 청산 신호 없음 · S2a·EA 공용). */
function aboveSma5Of(series) {
  return (ticker, t) => {
    const s = series.get(ticker)
    const i = s?.at.get(t)
    if (i === undefined || i + 1 < 5) return false
    const m5 = sma(s.bars.slice(i - 4, i + 1).map((b) => b.close), 5)
    return fin(m5) && s.bars[i].close > m5
  }
}

/**
 * KOSPI 일간 로그수익률 20개의 표본표준편차 — closes[i-20..i] 21개가 전부 양수일 때만(아니면 null · ⛔ 0 으로 메우지 않는다).
 */
function vol20At(closes, i) {
  if (i < EA_VOL_N) return null
  const r = []
  for (let k = i - EA_VOL_N + 1; k <= i; k++) {
    const a = closes[k - 1]
    const b = closes[k]
    if (!fin(a) || !fin(b) || a <= 0 || b <= 0) return null
    r.push(Math.log(b / a))
  }
  const m = r.reduce((x, y) => x + y, 0) / r.length
  const v = r.reduce((x, y) => x + (y - m) ** 2, 0) / (r.length - 1)
  return Math.sqrt(v)
}

/**
 * EA V1 관문(규칙 4) — vol20_J ≥ p67(J 이전 250거래일의 vol20) · p67 = 오름차순 정렬의 index floor((n−1)×2/3) · 창에 J 미포함(미래 0).
 * 반환: true(열림) · false(닫힘) · null(창 부족·결측 = 그날 진입 0).
 */
export function eaVolGate(closes, i) {
  const v = vol20At(closes, i)
  if (v === null || i - EA_VOL_WINDOW < 0) return null
  const w = []
  for (let k = i - EA_VOL_WINDOW; k < i; k++) {
    const x = vol20At(closes, k)
    if (x === null) return null
    w.push(x)
  }
  w.sort((a, b) => a - b)
  return v >= w[Math.floor(((w.length - 1) * 2) / 3)]
}

/**
 * 후보 EB 규칙 3(V3) — 코어 변동성 배율 s = min(1, median(vol20, i 이전 250개) / vol20_i) · i = 재조정일 직전 거래일(J).
 * 창 부족·결측·vol20_i ≤ 0 = 1(⛔ 0 으로 접지 않는다 — 결측이 "전량 매도" 가 되면 안 된다). 창에 i 미포함(미래 0).
 */
export function coreVolScaleAt(closes, i) {
  const v = vol20At(closes, i)
  if (v === null || !(v > 0) || i - EA_VOL_WINDOW < 0) return 1
  const w = []
  for (let k = i - EA_VOL_WINDOW; k < i; k++) {
    const x = vol20At(closes, k)
    if (x === null) return 1
    w.push(x)
  }
  w.sort((a, b) => a - b)
  const med = (w[w.length / 2 - 1] + w[w.length / 2]) / 2 // 250개(짝수) 중앙값
  return Math.min(1, med / v)
}

/** 후보 EB — 지수 종가 Map(날짜 → 종가) → t 의 s(J = t 직전 지수 거래일). t 가 지수 날짜에 없으면 1. */
export function coreVolScaleOf(idxKospi) {
  const idx = [...(idxKospi ?? new Map())].filter(([, c]) => fin(c) && c > 0).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  const at = new Map(idx.map(([d], i) => [d, i]))
  const closes = idx.map((x) => x[1])
  return (t) => {
    const i = at.get(t)
    return i === undefined || i < 1 ? 1 : coreVolScaleAt(closes, i - 1)
  }
}

/**
 * EA 신호·청산 판정(규칙 1~4 · 7). idxBy = { KOSPI: Map<날짜, 지수 종가> } · kind = 'ea-v0'|'ea-v1'.
 * 신호는 매 E 에 만들고(국면 무관) 진입 허용 국면(DOWNTREND)은 시뮬레이터가 해석기(applySwing 의 downtrendResolver)로 판정한다.
 * 반환: { tag: 'ea', vkey, rankKey, signals: Map<E, row[]>(eaRank 순), aboveSma5, eod, plan, universe, stats }
 */
export function eaOps({ extDays, tradingDays, idxBy, from, to, kind }) {
  const K = KINDS[kind]
  if (!K?.downtrend) throw new Error(`EA 종류가 아니다 (${JSON.stringify(kind)})`)
  const idx = [...(idxBy?.KOSPI ?? new Map())].filter(([, c]) => fin(c) && c > 0).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  const idxDates = idx.map((x) => x[0])
  const idxCloses = idx.map((x) => x[1])
  const idxAt = new Map(idxDates.map((d, i) => [d, i]))
  const { tops, universe, kept } = topsOf(extDays, tradingDays, from, to, EA_POOL)
  const { series } = adjustedSeries(kept)
  const signals = new Map()
  const stats = { evalDays: 0, gateDays: 0, gateClosedDays: 0, windowShortDays: 0, noIndexDays: 0 }
  for (const { E, J, top } of tops) {
    stats.evalDays++
    const iJ = idxAt.get(J)
    if (iJ === undefined || iJ < EA_LOOKBACK) {
      stats.noIndexDays++
      continue
    }
    if (K.volGate) {
      const g = eaVolGate(idxCloses, iJ)
      if (g === null) {
        stats.windowShortDays++
        continue
      }
      if (!g) {
        stats.gateClosedDays++
        continue
      }
    }
    stats.gateDays++
    const J5 = idxDates[iJ - EA_LOOKBACK] // 5거래일 전(지수 거래일 축 · 시장 수익률은 같은 날 상수라 순위에 영향이 없어 빼지 않는다)
    const rows = []
    top.forEach(({ tk }, mi) => {
      const s = series.get(tk)
      const j = s?.at.get(J)
      const j5 = s?.at.get(J5)
      if (j === undefined || j5 === undefined || j < 1) return
      const b = s.bars[j]
      if (!(b.volume > 0)) return // J 거래정지
      if (!fin(b.close) || !fin(s.bars[j - 1].close) || s.bars[j - 1].close <= 0 || b.close / s.bars[j - 1].close - 1 <= EA_LIMIT_DOWN) return // 하한가·결측
      const c5 = s.bars[j5].close
      if (!fin(c5) || c5 <= 0) return
      const atr20Raw = atrRawAt(s, j)
      if (atr20Raw === null) return
      rows.push({ ticker: tk, name: s.name, market: s.market, r5: b.close / c5 - 1, mi, atr20Raw })
    })
    rows.sort((a, b) => a.r5 - b.r5 || a.mi - b.mi)
    const picked = rows.slice(0, EA_PICK).map((r, i) => ({ ticker: r.ticker, name: r.name, market: r.market, indicators: { eaRank: i + 1, atr20Raw: r.atr20Raw } }))
    if (picked.length) signals.set(E, picked)
  }
  const aboveSma5 = aboveSma5Of(series)
  const eod = (p, t) => (aboveSma5(p.ticker, t) ? { exit: 'EA_ABOVE_SMA5' } : {})
  return { tag: 'ea', vkey: K.vkey, rankKey: K.rankKey, signals, aboveSma5, eod, plan: s2aPlan, universe: universe.size, stats }
}

/**
 * EG 규칙 2 — 종목 상승 추세 U(J): close_J > SMA60_J ∧ SMA20_J > SMA60_J ∧ SMA20_J > SMA20_{J−5} ∧ SMA60_J > SMA60_{J−5}.
 * bars = 수정 봉 · j = J 인덱스(J 까지만 읽는다 · 미래 0). 봉 부족·결측 = false(⛔ 참으로 접지 않는다).
 */
export function stockUptrendAt(bars, j) {
  if (!Array.isArray(bars) || !Number.isInteger(j) || j + 1 < PB_U_BARS || j >= bars.length) return false
  const closes = (a, b) => bars.slice(a, b + 1).map((x) => x?.close)
  const m20 = sma(closes(j - 19, j), 20)
  const m20p = sma(closes(j - 24, j - 5), 20)
  const m60 = sma(closes(j - 59, j), 60)
  const m60p = sma(closes(j - 64, j - 5), 60)
  const c = bars[j]?.close
  if (![m20, m20p, m60, m60p, c].every(fin)) return false
  return c > m60 && m20 > m60 && m20 > m20p && m60 > m60p
}

const meanOf = (xs) => (xs.length && xs.every(fin) ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
/** t 의 SMA20(수정 종가 t−19~t) · 봉 부족·결측 = null. */
const sma20At = (bars, t) => (t >= 19 ? sma(bars.slice(t - 19, t + 1).map((x) => x?.close), 20) : null)
/** t 에 20일선을 건드렸나(low_t ≤ SMA20_t × 1.01) · 판정 불가 = null. */
const touchAt = (bars, t) => {
  const m = sma20At(bars, t)
  return fin(m) && fin(bars[t]?.low) ? bars[t].low <= m * PB_B_TOUCH : null
}

/**
 * EH ① — 신고가 뒤 재눌림(2차 이상): J−60~J−2 중 가장 최근의 20일 종가 신고가일 h 가 있고 · h 앞(J−60~h−1)에 20일선 터치(직전 눌림)가
 * 있고 · h+1~J−1 에는 터치가 없다(J 가 신고가 뒤 첫 재눌림). J 까지만 읽는다 · 판정 불가 = false.
 */
export function secondPullbackAfterHigh(bars, j) {
  if (!Number.isInteger(j) || j - PB_B1_LOOK < 19) return false
  let h = -1
  for (let t = j - 2; t >= j - PB_B1_LOOK; t--) {
    const w = bars.slice(t - 19, t + 1).map((x) => x?.close)
    if (!w.every(fin)) return false
    if (bars[t].close >= Math.max(...w)) {
      h = t
      break
    }
  }
  if (h < 0) return false
  for (let t = h + 1; t < j; t++) {
    const x = touchAt(bars, t)
    if (x === null) return false
    if (x) return false // 신고가 뒤에 이미 눌렸다 — J 는 첫 재눌림이 아니다
  }
  for (let t = h - 1; t >= j - PB_B1_LOOK; t--) {
    const x = touchAt(bars, t)
    if (x === null) return false
    if (x) return true
  }
  return false
}

/**
 * EH ② — 두 다리 눌림: H = J−20~J−3 중 최고 종가일(같으면 최근) · a = H+1~J−2 중 최저 종가일(첫 다리 저점) · b = a+1~J−1 중 최고 종가일(반등) ·
 * close_b ≥ close_a × 1.02 ∧ close_b < close_H(전 고점 미달) ∧ close_{J−1} ≤ close_b × 0.98(두 번째 다리). J 까지만 읽는다 · 판정 불가 = false.
 */
export function twoLeggedPullback(bars, j) {
  if (!Number.isInteger(j) || j - PB_B2_HIGH_FROM < 0) return false
  const c = (t) => bars[t]?.close
  for (let t = j - PB_B2_HIGH_FROM; t < j; t++) if (!fin(c(t))) return false
  let H = j - PB_B2_HIGH_FROM
  for (let t = H; t <= j - PB_B2_HIGH_TO; t++) if (c(t) >= c(H)) H = t
  if (H + 1 > j - 2) return false
  let a = H + 1
  for (let t = a; t <= j - 2; t++) if (c(t) < c(a)) a = t
  let b = a + 1
  for (let t = b; t <= j - 1; t++) if (c(t) > c(b)) b = t
  return c(b) >= c(a) * (1 + PB_B2_LEG) && c(b) < c(H) && c(j - 1) <= c(b) * (1 - PB_B2_LEG)
}

/**
 * EG 변형별 신호(J · U 와 AND) — 순수 함수 · J 까지만 읽는다. 통과면 { ok: true, midK? } · 아니면 null.
 * A = RSI(2) < 5 ∧ close > SMA200 · B = 20일선 터치·지지 양봉 ∧ 눌림 중 거래량 감소 · C = 장대양봉 뒤 거래량 급감 눌림(중간가 지지).
 */
export function pullbackSignalAt(variant, bars, j) {
  if (!stockUptrendAt(bars, j)) return null
  const b = bars[j]
  if (variant === 'A') {
    if (j + 1 < 200) return null
    const closes = bars.slice(j - 199, j + 1).map((x) => x?.close)
    const m200 = sma(closes, 200)
    const r2 = rsi(closes.slice(-40), 2)
    return fin(m200) && fin(r2) && r2 < 5 && b.close > m200 ? { ok: true } : null
  }
  if (variant === 'B1' || variant === 'B2') {
    // EH — B 의 하위 집합: B 신호가 먼저 참이어야 하고 "두 번째" 조건을 더한다(⛔ B 조건을 빼지 마라 — 비교가 깨진다)
    const base = pullbackSignalAt('B', bars, j)
    if (!base) return null
    return (variant === 'B1' ? secondPullbackAfterHigh(bars, j) : twoLeggedPullback(bars, j)) ? base : null
  }
  if (variant === 'B') {
    if (j < 23) return null
    const m20 = sma(bars.slice(j - 19, j + 1).map((x) => x?.close), 20)
    const v3 = meanOf(bars.slice(j - 3, j).map((x) => x?.volume))
    const v20 = meanOf(bars.slice(j - 23, j - 3).map((x) => x?.volume))
    if (![m20, v3, v20, b.low, b.open, b.close].every(fin) || !(v20 > 0)) return null
    return b.low <= m20 * PB_B_TOUCH && b.close >= m20 && b.close > b.open && v3 < v20 * PB_B_VOL_RATIO ? { ok: true } : null
  }
  if (variant === 'C') {
    for (let k = j - 2; k >= j - 5; k--) {
      if (k < 20) return null // K 직전 20일 평균을 못 낸다 — 판정 불가
      const K = bars[k]
      const prev = bars[k - 1]
      const v20 = meanOf(bars.slice(k - 20, k).map((x) => x?.volume))
      // 결측 = 이 봉이 장대양봉인지 모른다 → 더 앞의 K 로 넘어가지 않고 판정 불가("가장 최근 K 하나만" · 리뷰 권고)
      if (![K?.open, K?.close, K?.volume, prev?.close, v20].every(fin) || !(prev.close > 0) || !(v20 > 0)) return null
      if (!(K.close / prev.close - 1 >= PB_C_JUMP && K.close > K.open && K.volume >= PB_C_VOL_MULT * v20)) continue
      // 가장 최근의 장대양봉 K 하나만 본다(규칙 C) — 아래 조건이 깨지면 더 앞의 K 로 넘어가지 않는다
      const after = bars.slice(k + 1, j + 1)
      const midK = (K.open + K.close) / 2
      if (!after.every((x) => fin(x?.volume) && fin(x?.low))) return null
      const dry = Math.max(...after.map((x) => x.volume)) <= PB_C_DRY * K.volume
      const held = Math.min(...after.map((x) => x.low)) >= midK
      return dry && held && b.close < K.close ? { ok: true, midK } : null
    }
    return null
  }
  throw new Error(`EG·EH 변형은 A·B·C·B1·B2 만 (${JSON.stringify(variant)})`)
}

/**
 * EG 신호·청산 판정(규칙 1~7). 신호는 매 E 에 만들고(국면 무관) 진입 허용 국면(DOWNTREND)은 시뮬레이터가 해석기로 판정한다(EA 와 같다).
 * 반환: { tag: 'pb', vkey, rankKey, signals: Map<E, row[]>(시총 순), eod, plan, universe, stats }
 */
export function pbOps({ extDays, tradingDays, from, to, kind }) {
  const K = KINDS[kind]
  if (!K?.pb) throw new Error(`EG 종류가 아니다 (${JSON.stringify(kind)})`)
  const { tops, universe, kept } = topsOf(extDays, tradingDays, from, to, PB_POOL)
  const { series } = adjustedSeries(kept)
  const signals = new Map()
  const midBy = new Map() // C — `${E}|${ticker}` → mid_K(진입일·티커로 청산 판정에서 찾는다)
  const stats = { evalDays: 0, uptrendRows: 0, signalDays: 0, signalRows: 0 }
  for (const { E, J, top } of tops) {
    stats.evalDays++
    const rows = []
    for (const { tk } of top) {
      const s = series.get(tk)
      const j = s?.at.get(J)
      if (j === undefined) continue
      if (stockUptrendAt(s.bars, j)) stats.uptrendRows++
      const sig = pullbackSignalAt(K.pb, s.bars, j)
      if (!sig) continue
      const atr20Raw = atrRawAt(s, j)
      if (atr20Raw === null) continue
      rows.push({ ticker: tk, name: s.name, market: s.market, atr20Raw, midK: sig.midK ?? null })
    }
    const picked = rows.slice(0, PB_PICK).map((r, i) => {
      if (r.midK !== null) midBy.set(`${E}|${r.ticker}`, r.midK)
      return { ticker: r.ticker, name: r.name, market: r.market, indicators: { pbRank: i + 1, atr20Raw: r.atr20Raw } }
    })
    if (picked.length) {
      signals.set(E, picked)
      stats.signalDays++
      stats.signalRows += picked.length
    }
  }
  const closeAt = (ticker, t) => {
    const s = series.get(ticker)
    const i = s?.at.get(t)
    return i === undefined ? { s, i: null } : { s, i }
  }
  const aboveSma5 = aboveSma5Of(series)
  let eod
  if (K.pb === 'A') eod = (p, t) => (aboveSma5(p.ticker, t) ? { exit: 'PB_ABOVE_SMA5' } : {})
  else if (K.pb === 'B' || K.pb === 'B1' || K.pb === 'B2') {
    eod = (p, t) => {
      const { s, i } = closeAt(p.ticker, t)
      if (i === null || i + 1 < 20) return {}
      const m20 = sma(s.bars.slice(i - 19, i + 1).map((b) => b.close), 20)
      return fin(m20) && s.bars[i].close < m20 ? { exit: 'PB_BELOW_SMA20' } : {}
    }
  } else {
    eod = (p, t) => {
      const mid = midBy.get(`${p.entryDay}|${p.ticker}`)
      const { s, i } = closeAt(p.ticker, t)
      if (!fin(mid) || i === null) return {}
      return s.bars[i].close < mid ? { exit: 'PB_BELOW_MIDK' } : {}
    }
  }
  return { tag: 'pb', vkey: K.vkey, rankKey: K.rankKey, signals, eod, plan: s2aPlan, universe: universe.size, stats, ...(K.closeExit ? { closeExit: true } : {}) }
}

/**
 * DX 신호·청산 판정(DY 규칙 4~8 · 13). idxBy = { KOSPI|KOSDAQ: Map<날짜, 지수 종가> } · kind = 'dx-q1'|'dx-q2' · dartDir = 검사용(생략 = 원천).
 * DART 결측 달·`fetchedOn ≤ to` 인 진행 중 달은 throw(⛔ 건너뛰고 진행 금지 — 부분 원천으로 판정하지 않는다).
 * 반환: { tag: 'dx', vkey, rankKey, signals: Map<E, row[]>(J 시총 순), eod(p, t), plan, universe, stats }
 */
export function dxOps({ extDays, tradingDays, idxBy, from, to, kind, dartDir }) {
  if (kind !== 'dx-q1' && kind !== 'dx-q2') throw new Error(`dxOps 종류는 dx-q1·dx-q2 만 (${JSON.stringify(kind)})`)
  if (!/^\d{8}$/.test(String(from)) || !/^\d{8}$/.test(String(to))) throw new Error(`dxOps 구간 형식 오류 from=${from} to=${to}(YYYYMMDD)`)
  const K = KINDS[kind]
  // 규칙 4 — from 이 속한 달의 직전 달 1일부터(DX run 과 같은 범위 규칙 · EAR 의 d−1 · 신호 t1 = d+1)
  const fromM = new Date(Date.UTC(+from.slice(0, 4), +from.slice(4, 6) - 2, 1)).toISOString().slice(0, 10).replaceAll('-', '')
  const ev = loadEvents(fromM, to, dartDir) // 결측 달 = throw 그대로 전파
  for (const p of ev.partial) {
    const m = /^(\d{6})\((\d{8})\)$/.exec(p)
    if (!m) throw new Error(`DART 진행 중 달 표기를 읽지 못했다 (${p}) — 수집일을 모르면 판정하지 않는다`)
    if (!(m[2] > to)) throw new Error(`DART ${m[1]} 이 진행 중(수집 ${m[2]} ≤ 구간 끝 ${to}) — 구간 안 공시가 빠졌을 수 있다(--collect-dart 로 다시 받는다)`)
  }
  // 규칙 5 — DX 입력 d 조립
  const { tops, universe, kept, extBy } = topsOf(extDays, tradingDays, from, to, K.top)
  const idx = {}
  for (const m of ['KOSPI', 'KOSDAQ']) {
    idx[m] = tradingDays.map((date) => {
      const close = idxBy?.[m]?.get(date)
      if (!fin(close)) throw new Error(`${m} 지수 종가 없음 ${date} (${close}) — 거래일·지수 정렬이 어긋나면 EAR 이 틀린다`)
      return { date, close }
    })
  }
  // 시장 = 그 티커가 extDays 에 처음 나온 시장(loadExt 와 같다 · adjustedSeries 는 마지막 시장 = 이전 상장이 미래 정보로 샌다 · 함정 1)
  const firstMarket = new Map()
  for (const day of kept) for (const m of ['KOSPI', 'KOSDAQ']) for (const r of day[m]) if (!firstMarket.has(r[0])) firstMarket.set(r[0], m)
  const series = new Map([...adjustedSeries(kept).series].map(([tk, s]) => [tk, { ...s, market: firstMarket.get(tk) ?? s.market }]))
  const d = { tradingDays, byDay: extBy, idx, series }
  // 규칙 6 — 신호 = EAR·거래량(peadSignals) → 52주 고가 근접 상위 30%(near52Filter) · 키 = 신호일 J(체결 E = J+1 시가)
  const pead = peadSignals(d, ev.events)
  const near = near52Filter(d, pead.signals).signals
  const signals = new Map()
  // 규칙 8 — J ∈ [from, to] 만 센다. ⚠️ series 가 종목군 티커뿐이라 signalsInRange 는 DX near52.signalsBefore 보다 작을 수 있다
  //   (종목군 밖 공시 = noSeries) · nearInRange 는 같다(near52Filter 는 그날 시총 상위 200 안만 본다).
  const inR = (t) => t >= from && t <= to
  const stats = { events: ev.events.length, signalsInRange: 0, nearInRange: 0, partialMonths: [...ev.partial] }
  for (const [t, tks] of pead.signals) if (inR(t)) stats.signalsInRange += tks.length
  for (const [t, tks] of near) if (inR(t)) stats.nearInRange += tks.length
  for (const { E, J, top } of tops) {
    const want = new Set(near.get(J) ?? [])
    if (!want.size) continue
    const rows = []
    top.forEach(({ tk }, i) => {
      if (!want.has(tk)) return
      const s = series.get(tk)
      const atr20Raw = atrRawAt(s, s?.at.get(J)) // 21봉 미만 = 제외(DX 는 손절 없이 진입 · 차이 7)
      if (atr20Raw === null) return
      rows.push({ ticker: tk, name: s.name, market: s.market, indicators: { dxRank: i + 1, atr20Raw } })
    })
    if (rows.length) signals.set(E, rows)
  }
  // 규칙 13 — 샹들리에(Q2): t 까지의 수정 봉만 · hi = max(E 수정 시가, E..t 수정 종가) · 후보선 = 호가 내림((hi − 3·ATR_t) × 원/수정_t) · 상향만
  const eod = kind === 'dx-q1'
    ? () => ({}) // Q1 — 손절 고정 · 청산 신호 없음(보유 상한은 시뮬레이터가 maxHoldingDays 로)
    : (p, t) => {
        const s = series.get(p.ticker)
        const iE = s?.at.get(p.entryDay)
        const it = s?.at.get(t)
        if (iE === undefined || it === undefined || it < iE) return {}
        const a = atr(s.bars.slice(Math.max(0, it - 20), it + 1), 20)
        if (!fin(a)) return {}
        let hi = s.bars[iE].open
        for (let i = iE; i <= it; i++) hi = Math.max(hi, s.bars[i].close)
        const raw = ((hi - CHANDELIER_K * a) * s.bars[it].rawClose) / s.bars[it].close
        if (!fin(raw)) return {}
        if (!(raw > 0)) return { stop: p.stop }
        const cand = floorToTick(raw, p.market)
        return { stop: Math.max(p.stop, cand) }
      }
  const plan = (a) => s2aPlan({ ...a, stopK: K.stopK })
  return { tag: 'dx', vkey: K.vkey, rankKey: 'dxRank', signals, eod, plan, universe: universe.size, stats }
}
