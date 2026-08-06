#!/usr/bin/env node
/**
 * 룰 기반 시장 국면 판정 (docs/WORK-2026-08-06-rule-based-premarket.md §2.2)
 *
 * `market-regime-analyst`(Sonnet) 에이전트가 하던 ①단계를 결정론적 임계값 비교로 대체한다.
 * 에이전트 정의의 판정 기준이 이미 표였으므로 새로 발명하는 규칙이 없다.
 *
 * 사용:
 *   node --env-file=.env scripts/market-indicators.mjs > /tmp/ind.json
 *   node scripts/decide-regime.mjs --indicators /tmp/ind.json
 *
 * 출력: `state/regime.json` (ARCHITECTURE §4.1 스키마)
 *
 * 설계 불변식:
 *  - **지표가 부족하면 판정하지 않는다.** `sampleCandles < 60`이면 `exit 1`이고 기존
 *    `regime.json`을 건드리지 않는다 — 국면을 추측으로 채우면 그날 모든 매매의 기준이 오염된다.
 *  - **거시 이벤트(FOMC·CPI)를 보지 않는다.** 그걸 반영하려면 새 정책을 발명해야 하고,
 *    LLM 0회가 목적이다. 필요하면 사용자가 그날 데몬을 켜지 않으면 된다(인간 관문).
 *  - **`confidence`는 관측용이다.** 파라미터를 조정하는 입력으로 쓰지 않는다.
 */

import { pathToFileURL } from 'node:url'

import { isTradingDay, kstParts } from '../engine/calendar.mjs'
import { readJSON, statePath, writeJSON } from '../engine/state.mjs'

/** 경계 완충대(%p). §8 결정 4 — 0.5로 시작하고 과거 재현 결과로 확정한다. */
export const BAND_PCT = 0.5

/** 판정에 쓰는 지수. 둘의 결과가 다르면 더 보수적인 쪽을 채택한다. */
const INDICES = ['KOSPI', 'KOSDAQ']

/** 보수 순서 — 앞일수록 보수적. 히스테리시스와 지수 불일치 해소가 이 순서를 쓴다. */
const CONSERVATIVE_ORDER = ['DOWNTREND', 'CORRECTION', 'SIDEWAYS', 'UPTREND']
const rank = (r) => CONSERVATIVE_ORDER.indexOf(r)

/**
 * ARCHITECTURE §4.1 국면별 기본 파라미터 표. **여기 값을 그대로 쓴다.**
 * LLM에게 허용했던 "지표가 강하면 조정 가능"은 룰에서 제거한다 — 조정 규칙을 발명하는 것이다.
 *
 * ⚠️ §4.1 표에 **없는 두 값**은 표의 예시 JSON과 운영 파일에서 유도했다
 * (근거는 스펙의 "세션 2 진행 결과" 절):
 *   - `trailingStopPct = |stopLossPct| × 0.75` — §4.1 예시(UPTREND: 3.0 / -4.0)와
 *     기존 운영 `regime.json`(DOWNTREND: 1.5 / -2.0)이 **둘 다 정확히 0.75배**다.
 *   - `maxDailyLossPct` — DOWNTREND만 -2.0으로 조인다(기존 운영값). 나머지는 env 기본과 같은
 *     -5.0이라 `risk.resolveDailyLossLimit`이 더 엄격한 쪽을 택하는 규칙상 무영향이다.
 */
const REGIME_TABLE = {
  UPTREND: { maxPositions: 5, positionSizePct: 15, stopLossPct: -4.0, takeProfit1Pct: 6.0, takeProfit2Pct: 12.0, maxDailyLossPct: -5.0, allowNewEntry: true },
  SIDEWAYS: { maxPositions: 3, positionSizePct: 10, stopLossPct: -3.0, takeProfit1Pct: 4.0, takeProfit2Pct: 8.0, maxDailyLossPct: -5.0, allowNewEntry: true },
  CORRECTION: { maxPositions: 2, positionSizePct: 8, stopLossPct: -2.5, takeProfit1Pct: 3.0, takeProfit2Pct: 6.0, maxDailyLossPct: -5.0, allowNewEntry: true },
  DOWNTREND: { maxPositions: 0, positionSizePct: 0, stopLossPct: -2.0, takeProfit1Pct: 2.0, takeProfit2Pct: null, maxDailyLossPct: -2.0, allowNewEntry: false },
}

export function paramsFor(regime) {
  const t = REGIME_TABLE[regime]
  if (!t) throw new Error(`알 수 없는 국면: ${regime}`)
  return { ...t, trailingStopPct: Number((Math.abs(t.stopLossPct) * 0.75).toFixed(2)) }
}

// ---------------------------------------------------------------------------
// 판정
// ---------------------------------------------------------------------------
/** 지수 하나의 국면과 조건 만족 내역. 순서 자체가 보수성이다 — 나쁜 것부터 본다. */
function classifyIndex(ix, band) {
  const checks = [
    // ⚠️ **60일선 이탈 하나만 본다.** 초안 스펙(§2.2.2)의 `change5DPct < 0`과 `aboveMA60Days === 0`
    //    연언을 둘 다 뺐다 — 두 조건 모두 아래 CORRECTION이 60일선 지지(`p60 ≥ -B`)를 요구하는
    //    탓에 **하락장을 기본값 SIDEWAYS로 흘려보내는 갭**을 만든다. SIDEWAYS는
    //    `allowNewEntry: true`라 하락장 한복판에서 신규 진입이 열린다.
    //      · `change5DPct < 0`: 60일선 -17%인 장이 5일 반등 한 번에 탈락(과거 재현 41일 중 6~13일).
    //      · `aboveMA60Days === 0`: `priceVsMA60Pct`는 **실시간 지수**로, `aboveMA60Days`는
    //        **캔들 종가**로 계산된다. 두 원천이 어긋나는 순간(갭하락 개장·일봉 미갱신)
    //        `p60 = -3%`인데 `aboveMA60Days = 2`가 되어 탈락한다. 원천이 일치하는 정상 상황에서는
    //        `p60 < -B`에 이미 함의되어 아무 일도 하지 않는다 — **무해할 때 무의미하고,
    //        어긋날 때만 구멍**이다.
    //    이탈의 지속성·반등은 히스테리시스가 통제한다(20일선을 2B 넘게 회복해야 완화).
    ['DOWNTREND', [ix.priceVsMA60Pct < -band]],
    // 60일선은 지지하는데 20일선만 이탈한 상태 = 눌림목. 하락장과 갈림길은 60일선이다.
    ['CORRECTION', [ix.priceVsMA20Pct < -band, ix.priceVsMA60Pct >= -band]],
    ['UPTREND', [ix.priceVsMA20Pct > band, ix.priceVsMA60Pct > band, ix.aboveMA20Days >= 2]],
  ]
  let met = 0
  let total = 0
  let regime = null
  for (const [name, conds] of checks) {
    total += conds.length
    met += conds.filter(Boolean).length
    if (regime === null && conds.every(Boolean)) regime = name
  }
  // 어느 조건도 만족하지 않으면 중립대에 있다는 뜻 — 밴드의 기본 귀착지가 중립 국면이다.
  return { regime: regime ?? 'SIDEWAYS', met, total }
}

const fmt = (v) => (Number.isFinite(v) ? `${v > 0 ? '+' : ''}${v}%` : 'n/a')

/**
 * 국면 판정. **순수 함수** — 네트워크·파일·현재시각에 의존하지 않는다.
 *
 * @param indicators `market-indicators.mjs` 출력 (`{ KOSPI: {...}, KOSDAQ: {...} }`)
 * @param prevRegime 어제 국면 문자열. **유효성(날짜 신선도) 판단은 호출자가 한다.**
 *                   낡았거나 없으면 `null`을 넘긴다.
 * @returns {{ok: true, regime, confidence, evidence} | {ok: false, reason: string}}
 */
export function decideRegime(indicators, prevRegime = null, { band = BAND_PCT } = {}) {
  const per = {}
  const evidence = []

  for (const key of INDICES) {
    const ix = indicators?.[key]
    if (!ix) return { ok: false, reason: `${key} 지표가 없다` }
    // 60일선을 못 만들면 CORRECTION/DOWNTREND의 갈림길 자체를 판정할 수 없다.
    if (!Number.isFinite(ix.sampleCandles) || ix.sampleCandles < 60) {
      return { ok: false, reason: `${key} 표본 부족 (sampleCandles=${ix.sampleCandles}, 60 필요)` }
    }
    // 판정에 **실제로 쓰이는** 값만 필수로 본다. `change5DPct`·`aboveMA60Days`는 evidence
    // 표시용이라 없어도 판정이 성립하고(`fmt`가 'n/a' 처리), 판정 거부는 국면 손실한도가
    // env로 되돌아가는 **느슨해지는** 결과라 거부 확률을 괜히 올리지 않는다.
    for (const f of ['priceVsMA20Pct', 'priceVsMA60Pct', 'aboveMA20Days']) {
      if (!Number.isFinite(ix[f])) return { ok: false, reason: `${key}.${f}가 수치가 아니다 (${ix[f]})` }
    }
    per[key] = classifyIndex(ix, band)
    evidence.push(
      `${key} 20일선 대비 ${fmt(ix.priceVsMA20Pct)} · 60일선 대비 ${fmt(ix.priceVsMA60Pct)} · ` +
        `60일선 상회 ${Number.isFinite(ix.aboveMA60Days) ? `${ix.aboveMA60Days}일` : 'n/a'} · ` +
        `5일 변화 ${fmt(ix.change5DPct)} → ${per[key].regime}`,
    )
  }

  // 두 지수가 다르면 더 보수적인 쪽을 채택한다.
  let regime = INDICES.map((k) => per[k].regime).sort((a, b) => rank(a) - rank(b))[0]
  if (per.KOSPI.regime !== per.KOSDAQ.regime) {
    evidence.push(`두 지수 불일치(KOSPI ${per.KOSPI.regime} / KOSDAQ ${per.KOSDAQ.regime}) → 보수적인 ${regime} 채택`)
  }

  // 히스테리시스 — 나빠지는 방향은 즉시, 좋아지는 방향은 확인 후.
  // 임계값 하나로 가르면 국면이 하루걸러 뒤집히고, rollover-lines가 매일 다른 폭으로
  // 라인을 재계산한다.
  // 완화는 **확인과 점진성을 둘 다** 요구한다(§2.2.3-2 본문 + 괄호 예시).
  //   · 2B 이하 개선이면 완화하지 않는다 — 이전 국면을 유지한다.
  //   · 2B 초과여도 **한 단계씩만** 내려온다. 개선이 지속돼야 그다음 단계가 열린다.
  // 인접 단계(예: SIDEWAYS → UPTREND)만 확인을 면제하면 비중 10→15%·종목 3→5가
  // 검증 없이 열리는 구멍이 된다.
  if (prevRegime && rank(prevRegime) < rank(regime)) {
    const minVsMA20 = Math.min(...INDICES.map((k) => indicators[k].priceVsMA20Pct))
    const step = 2 * band
    if (minVsMA20 > step) {
      const eased = CONSERVATIVE_ORDER[Math.min(rank(prevRegime) + 1, rank(regime))]
      if (eased !== regime) {
        evidence.push(`어제 ${prevRegime} → 후보 ${regime}이나 한 단계씩만 완화 → ${eased} (개선폭 ${fmt(minVsMA20)})`)
      }
      regime = eased
    } else {
      evidence.push(
        `어제 ${prevRegime} → 후보 ${regime}이나 개선폭 ${fmt(minVsMA20)}이 +${step}%p 이하 → 완화 보류(${prevRegime} 유지)`,
      )
      regime = prevRegime
    }
  }

  // confidence = **검사한 전체 조건 중 만족한 비율**(두 지수 평균). 채택되지 않은 국면의
  // 조건까지 분모에 들어가므로 1에 가까워지지 않는다 — "확신도"가 아니라 지표 간 일치도의
  // 거친 관측값이다. 카톡·거래기록에 실리니 이 정의를 알고 읽어야 한다.
  // **파라미터 조정 입력으로 쓰지 않는다**(조정 규칙을 만드는 순간 근거 없는 숫자가 생긴다).
  const confidence = Number(
    (INDICES.reduce((s, k) => s + per[k].met / per[k].total, 0) / INDICES.length).toFixed(2),
  )
  // 두 지수가 같은 국면이고 히스테리시스도 안 걸리면 위 항목이 2개뿐이라 §4.1의 "3~5개"에
  // 못 미친다. 판정에 실제로 쓰인 밴드·이전 국면을 남겨 그날 결과를 나중에 재현할 수 있게 한다.
  evidence.push(
    `판정 ${regime} · 밴드 ±${band}%p · 신뢰도 ${confidence} · 이전 국면 ${prevRegime ?? '없음(또는 5거래일 초과로 미적용)'}`,
  )
  // 자르지 않는다. 최대가 정확히 5개(지수 2 + 불일치 1 + 히스테리시스 1 + 요약 1)이고,
  // 자른다면 하필 마지막인 **요약 줄**을 버려 재현 정보를 잃는다.
  return { ok: true, regime, confidence, evidence }
}

// ---------------------------------------------------------------------------
// 실행
// ---------------------------------------------------------------------------
/**
 * 히스테리시스의 입력이 될 "이전 국면"을 고른다. **재실행이 완화를 누적하지 못하게 막는다.**
 *
 * `isPrevFresh`는 오늘 날짜를 신선으로 본다(같은 날 재실행은 정상 경로다). 그런데 그대로
 * `prev.regime`을 쓰면 **자기 출력을 어제 국면으로 다시 읽어** 한 단계 완화가 실행마다
 * 한 번씩 더 적용된다 — 같은 지표로 3번 돌리면 DOWNTREND가 UPTREND가 되고
 * `allowNewEntry`·비중·종목수가 통째로 열린다. 08:30 수동 버튼과 파이프라인 재시도가
 * 정확히 이 경로다.
 *
 * 그래서 오늘 파일을 읽을 때는 **그때 완화의 기준이 됐던 `hysteresisBase`**를 쓴다.
 * N회 실행이 1회와 같은 결과를 낸다.
 */
export function hysteresisInput(prev, now = new Date()) {
  if (!prev) return null
  const todayIso = kstParts(now).isoDate
  if (prev.asOfDate === todayIso) {
    return CONSERVATIVE_ORDER.includes(prev.hysteresisBase) ? prev.hysteresisBase : null
  }
  if (!CONSERVATIVE_ORDER.includes(prev.regime)) return null
  if (!isPrevFresh(prev.asOfDate, now)) return null
  return prev.regime
}

/** 이전 국면을 쓸 수 있는가 — 5거래일 이상 낡았으면 근거로 쓰지 않는다. */
export function isPrevFresh(prevIso, now = new Date()) {
  if (typeof prevIso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(prevIso)) return false
  const todayIso = kstParts(now).isoDate
  if (prevIso > todayIso) return false // 미래 날짜는 오염
  if (prevIso === todayIso) return true
  let count = 0
  const d = new Date(`${prevIso}T00:00:00+09:00`)
  for (let i = 0; i < 40; i++) {
    d.setDate(d.getDate() + 1)
    if (isTradingDay(d)) count += 1
    if (kstParts(d).isoDate >= todayIso) break
  }
  return count <= 5
}

async function main() {
  const args = process.argv.slice(2)
  const i = args.indexOf('--indicators')
  const indPath = i >= 0 ? args[i + 1] : null
  if (!indPath) {
    process.stderr.write(
      '사용: node scripts/decide-regime.mjs --indicators <market-indicators 출력.json>\n',
    )
    process.exit(2)
  }

  const indicators = readJSON(indPath)
  if (!indicators) {
    process.stderr.write(`지표 파일을 읽을 수 없다: ${indPath}\n`)
    process.exit(1)
  }

  const today = kstParts().isoDate
  // 지표가 오늘 것이 아니면 판정하지 않는다. 어제 덤프로 만든 국면에 오늘 날짜를 찍으면
  // build-plan(§2.1)과 daemon의 stale 게이트가 **둘 다 통과해버린다** — 낡음이 숨는다.
  // 같은 리포가 이미 이 사고를 겪었다(market-indicators.mjs: 6개월 낡은 이평으로 국면이 역전).
  if (indicators.asOfDate !== today) {
    process.stderr.write(
      `지표가 오늘 것이 아니다 (asOfDate=${indicators.asOfDate}, 오늘=${today}). market-indicators를 다시 실행하라.\n`,
    )
    process.exit(1)
  }

  const outPath = statePath('regime.json')
  const prev = readJSON(outPath)
  const prevRegime = hysteresisInput(prev)
  if (prev && !prevRegime) {
    if (prev.asOfDate === today) {
      process.stderr.write('오늘 판정을 다시 실행한다 — 완화 기준을 처음과 같게 유지한다.\n')
    } else if (!CONSERVATIVE_ORDER.includes(prev.regime)) {
      // rank()가 -1을 반환해 DOWNTREND로 조용히 고정되는 것을 막는다. 결과는 같아도 우연이다.
      process.stderr.write(`이전 국면 값이 알 수 없는 형식이라 무시한다: ${prev.regime}\n`)
    } else {
      process.stderr.write(`이전 국면(${prev.asOfDate})이 5거래일을 넘겨 히스테리시스를 적용하지 않는다.\n`)
    }
  }

  const r = decideRegime(indicators, prevRegime)
  if (!r.ok) {
    // 판정 거부 — 기존 regime.json을 건드리지 않는다.
    process.stderr.write(`국면 판정 거부: ${r.reason}\n`)
    process.exit(1)
  }

  writeJSON(outPath, {
    asOfDate: today,
    regime: r.regime,
    confidence: r.confidence,
    evidence: r.evidence,
    params: paramsFor(r.regime),
    // 이번 완화의 기준이 된 국면. 같은 날 재실행이 이 값을 다시 입력으로 써서
    // 완화가 누적되지 않게 한다(§4.1 스키마 외 관측·멱등 필드).
    hysteresisBase: prevRegime,
  })

  console.log(`✅ 국면 판정: ${r.regime} (신뢰도 ${r.confidence})`)
  for (const e of r.evidence) console.log(`   · ${e}`)
  console.log(`   저장: ${outPath}`)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((e) => {
    process.stderr.write(`[decide-regime] ${e.message}\n`)
    process.exit(1)
  })
}
