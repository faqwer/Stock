/**
 * 후보 `DV` — 하락장 가상 전략 D1·D2 (분석 전용 · 스펙 docs/archive/WORK-2026-11-14-regime-downtrend-experiment-spec.md §B)
 *
 * 함수 1개(`applyVirtual`) · 최상위 부작용 0 — import 만으로는 아무것도 등록하지 않는다(G-DV1 ⓑ).
 * 소비자는 `ds-account-run.mjs --single --virtual-downtrend <d1|d2>` 하나다(1회성 자식 프로세스).
 * ⛔ `scripts/analysis/` 밖에서 import 하지 마라(G-DV1 ⓐ) — D2 는 `strategyRules` 에 가상 규칙을 **프로세스 안에서** 등록한다.
 * ⛔ 운영 허용 목록(`DOWNTREND_ELIGIBLE_KEYS`)·해석기·DE·일일 손실 한도는 건드리지 않는다(CN · DE) — 가상 목록은 반환 객체 안에만 있다.
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { isSaneLossPct } from '../../engine/risk.mjs'
import { DOWNTREND_EXPOSURE_PCT, DOWNTREND_MAX_POSITIONS, resolveActiveStrategies } from '../../engine/state.mjs'
import { strategyRules } from '../../engine/strategyRules.mjs'
import { atrExit } from './dn-account-sim.mjs'

const D1_KEY = 'bollinger-lower-reversion'
const D2_KEY = 'virtual-dt-rs-high20' // 리포에 없는 문자열(구현 시 grep 0 확인 · 2026-11-14)
const D2_SOURCE_KEY = 'downtrend-rs-breakout'
// 규칙 11 드리프트 — engine/strategyRules.mjs `'downtrend-rs-breakout': defineRule({` ~ 다음 `}),` 본문(LF 정규화) 작성 시점 sha256
const DRIFT_D2_RULE = '0d3bee9d3553fbbbf219387caa76974982bbeda9d7ee557d1893eb2048b63895'
const D2_REQUIRED = Object.freeze(['rs20', 'rs60', 'prevClose', 'sma20', 'high20', 'atr20'])
const fin = (v) => typeof v === 'number' && Number.isFinite(v)

/**
 * 패치를 적용한 설정 묶음 S → 가상 하락장 전략을 얹은 **사본**. 원본·파일 무접촉. 위반은 throw(호출부가 BAD_VIRTUAL 로 바꾼다).
 * 반환: { ...S, settings, strategies, virtual: true, virtualDowntrend, vkey, virtualDrift, resolveActive, downtrendEligible, exitOf }
 */
export function applyVirtual(S, kind) {
  if (kind !== 'd1' && kind !== 'd2') throw new Error(`가상 종류는 d1·d2 만 (받은 값 ${kind})`)
  const dk = S?.settings?.downtrend_strategy_keys
  // 규칙 7 — 실제 하락장 전략과 섞지 않는다(단독 효과)
  if (!Array.isArray(dk) || dk.length !== 0) throw new Error(`downtrend_strategy_keys 가 [] 가 아니다 (${JSON.stringify(dk)}) — 실제 하락장 전략과 섞지 않는다`)
  const settings = structuredClone(S.settings)
  const strategies = structuredClone(S.strategies)
  const VKEY = kind === 'd1' ? D1_KEY : D2_KEY
  if (kind === 'd1') {
    const row = strategies[D1_KEY]
    if (!row || !Array.isArray(row.allowed_regimes)) throw new Error(`${D1_KEY} 행 없음·allowed_regimes 배열 아님`)
    row.allowed_regimes = [...new Set([...row.allowed_regimes, 'DOWNTREND'])]
  } else {
    const src = strategies[D2_SOURCE_KEY]
    if (!src) throw new Error(`${D2_SOURCE_KEY} 행 없음 — D2 행 사본의 원천`)
    if (strategies[VKEY]) throw new Error(`${VKEY} 행이 이미 있다 — 가상 키가 실제 전략과 겹친다`)
    if (VKEY in strategyRules) throw new Error(`strategyRules 에 ${VKEY} 가 이미 있다 — 두 번 등록하지 않는다`)
    strategies[VKEY] = { ...src, strategy_key: VKEY, allowed_regimes: ['DOWNTREND'], active: true, max_positions: 2, position_size_pct: 5 }
  }
  // 규칙 14 — 가상 DOWNTREND 날 운영 computeDailyLossLimit 은 가상 키를 못 보고 paramsFor('DOWNTREND')(−2) 폴백을 낸다.
  //   행 값이 정상 범위이고 ≤ −2 이면 운영이 냈을 값(−2 바닥과의 엄격한 쪽)과 같다. 아니면 거부(⛔ 값을 고치지 않는다).
  const loss = strategies[VKEY].max_daily_loss_pct
  if (!isSaneLossPct(loss) || loss > -2) throw new Error(`${VKEY} max_daily_loss_pct=${JSON.stringify(loss)} — 정상 범위이고 ≤ −2 여야 한다(운영 한도와 같아지는 조건)`)
  settings.downtrend_strategy_keys = [VKEY]

  let virtualDrift = false
  if (kind === 'd2') {
    const text = readFileSync(new URL('../../engine/strategyRules.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    const a = text.indexOf(`'${D2_SOURCE_KEY}': defineRule({`)
    const body = a < 0 ? null : text.slice(a, text.indexOf('}),', a) + 3)
    virtualDrift = !body || createHash('sha256').update(body).digest('hex') !== DRIFT_D2_RULE
    if (virtualDrift) process.stderr.write(`⚠️ [DV] ${D2_SOURCE_KEY} 규칙 본문이 작성 시점과 다르다 — virtual-downtrend.mjs 의 D2 규칙(VRULE)을 원천과 대조하라\n`)
    // 규칙 11 — defineRule 반환과 같은 키 모양(미export 라 사본). 검사는 전부 끝난 뒤 마지막에 1회 등록한다(실패 시 등록 0).
    strategyRules[VKEY] = {
      requiredIndicators: D2_REQUIRED,
      entryMode: 'BREAKOUT',
      triggerFrom: (ind) => (fin(ind?.high20) ? ind.high20 : null), // 터틀과 같은 식 · 장중 20일 고가 돌파(Q1 ⓐ — prevClose ≥ high20 미적용)
      deriveLines: null,
      maxHoldingDays: null,
      entryCutoffHhmm: null, // 규칙 13 — DE 비적용
      lossReentryBlock: false,
      matchesCandidate(candidate) {
        const ind = candidate?.indicators
        if (!ind || typeof ind !== 'object' || !D2_REQUIRED.every((k) => fin(ind[k]))) return false
        return ind.rs20 > 0 && ind.rs60 > 0 && ind.prevClose > ind.sma20
      },
    }
  }

  // 규칙 9 — 가상 해석기. 비-DOWNTREND 는 운영 결과 그대로 · DOWNTREND 는 운영 분기와 같은 순서로 매핑을 돌되 허용 목록 = [VKEY].
  const resolveActive = (regimeData, st, sg) => {
    if (regimeData?.regime !== 'DOWNTREND') return resolveActiveStrategies(regimeData, st, sg)
    const empty = (warnings) => ({ list: [], warnings, regimeMaxPositions: 0, regimeExposurePct: 0 })
    const keys = st?.downtrend_strategy_keys
    if (!Array.isArray(keys) || keys.length === 0 || !sg || typeof sg !== 'object') return empty([])
    const list = []
    const warnings = []
    const seen = new Set()
    for (const key of keys) {
      if (seen.has(key)) continue
      seen.add(key)
      if (key !== VKEY) {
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

  return {
    ...S, settings, strategies, virtual: true, virtualDowntrend: kind, vkey: VKEY, virtualDrift,
    resolveActive,
    downtrendEligible: [VKEY],
    exitOf: kind === 'd2' ? { [VKEY]: atrExit } : null, // 규칙 12 — DN-1 H2 V4 그대로(사본 0)
  }
}
