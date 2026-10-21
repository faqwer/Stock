#!/usr/bin/env node
/**
 * 진입 창 실측 — LW 갭 상한 skip · 터틀 `maxPrice` 컷 (스펙 ⑤ §8.4 · 8회차 · `S6` 이관)
 *
 *   node scripts/analysis/entry-fill-study.mjs
 *   node scripts/analysis/entry-fill-study.mjs --tickers 005930,000660
 *
 * **이 파일은 매매 경로가 아니다.** `engine/`·`scripts/build-plan.mjs`·`daemon.mjs` 어디서도
 * import 되지 않고, `test-gate.mjs` 에도 등록하지 않는다 — `state/candles/` 는 픽스처가 아니라
 * **환경 데이터**라, 게이트가 이걸 읽으면 데이터 없는 곳에서 실패하거나 조용히 건너뛴다.
 *
 * ── 계약 5줄 (§8.4.3) ──────────────────────────────────────────────────────
 *  1. **엔진 함수를 import 한다.** ⛔ 산식을 재구현하지 마라 — 시그니처가 바뀌면 **throw 로
 *     시끄럽게 깨지고**, 의미가 바뀌면 수치가 **따라 바뀌는 것이 옳다**.
 *  2. `test-gate` 에 넣지 않는다.
 *  3. **출력 첫 줄에 §8.4.3 한계 4가지를 찍는다** — 수치만 복사돼 절대 성과로 인용되는 것을 막는다.
 *  4. ⭐ **`exitMode` 두 모델을 항상 함께 출력한다** (`same-day-close` · `next-open`).
 *     8회차가 정확히 이 함정을 밟았다: 초판이 `same-day-close` 로만 재현해
 *     `B − A = +0.375%p` 를 얻고 *"skip 은 손실 필터다"* 로 인용했다가, 원전 모델
 *     (`next-open` = §7.2 `maxHoldingDays = 1`)로 다시 돌리자 **`+0.013%p` 로 무너져** 같은
 *     회차에 철회했다. **한쪽만 출력하면 어느 모델인지 모르는 수치가 다시 인용된다.**
 *  5. **유지보수 의무 없음** — 깨지면 고치거나 지운다. 이 파일 때문에 다른 코드를 바꾸지 않는다.
 * ──────────────────────────────────────────────────────────────────────────
 *
 * ⛔ **`exitMode` 를 명시하지 않은 수치를 스펙 어디에도 인용하지 마라.**
 * ⛔ **§8.4 의 음수 기대손익을 LW 의 절대 성과로 인용하지 마라** — 한계 ①~④ 가 그것을 막는다.
 */

import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'

import { statePath } from '../../engine/paths.mjs'
import { strategyRules } from '../../engine/strategyRules.mjs'
import { resolveIntradayTrigger } from '../../engine/intradayTrigger.mjs'
import { computeIndicators } from '../screen-candidates.mjs'
import { planCandidate, resolveEntryRef } from '../build-plan.mjs'

// 재현 파라미터. §8.4 가 쓴 값 그대로다 — 바꾸면 스펙의 수치와 대조가 안 된다.
const BASE_EQUITY_KRW = 100_000_000
const REGIME = 'UPTREND'
const WARMUP = 60 // 지표가 서려면 앞 봉이 필요하다. 첫 판정일은 이만큼 뒤부터.
const EXIT_STOP_PCT = -3 // 근사 청산 — 실제 전략 파라미터가 아니라 **양쪽에 같게 적용하는 잣대**다.
const EXIT_TP_PCT = 5

const LIMITS = [
  '① 표본 — 3종목(KOSPI 대형주) · 약 1년. 실운영 모집단이 아니다.',
  '② §7.9 공통 모멘텀 6조건 미적용 — 실제 배정과 분포가 다르다.',
  '③ 일봉 근사 — 장중 순서 미상. 손절·익절 동시 도달 건은 손절 우선으로 접었다.',
  '④ 청산 모델이 결론의 *근거*를 만들어 낼 수 있다 — 그래서 두 모델을 함께 낸다.',
]

const args = process.argv.slice(2)
const argOf = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : null
}

const pct = (n, d) => (d > 0 ? `${((n / d) * 100).toFixed(1)}%` : '—')
const avg = (xs) => (xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const median = (xs) => {
  if (xs.length === 0) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const fmt = (n, digits = 3) => (n === null ? '—' : `${n >= 0 ? '+' : ''}${n.toFixed(digits)}%`)

// ── 캔들 로드 ───────────────────────────────────────────────────────────────
const dir = statePath('candles')
if (!existsSync(dir)) {
  console.error(`캔들 디렉터리가 없다: ${dir}\n워크플로우 C 의 settle-day 로 먼저 수집한다.`)
  process.exit(1)
}
const wanted = argOf('--tickers')?.split(',').map((s) => s.trim()).filter(Boolean) ?? null
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .filter((f) => !wanted || wanted.includes(f.replace('.json', '')))
if (files.length === 0) {
  console.error(`대상 캔들이 없다 (${dir}${wanted ? ` · --tickers ${wanted.join(',')}` : ''})`)
  process.exit(1)
}

/**
 * 근사 청산. **두 모델을 각각 돌린다** — 어느 쪽인지 라벨 없이 인용되는 것을 막는 것이 목적이다.
 *
 * @param bars   진입 다음 봉부터의 D봉 배열
 * @param entry  진입가
 * @param exitMode `'same-day-close'` | `'next-open'`
 * @returns {number|null} 수익률(%) — 판정할 봉이 없으면 null
 */
function simulateExit(bars, entry, exitMode) {
  const stop = entry * (1 + EXIT_STOP_PCT / 100)
  const tp = entry * (1 + EXIT_TP_PCT / 100)
  const b = bars[0]
  if (!b) return null
  // 한계 ③ — 장중 순서를 모른다. 동시 도달은 **손절 우선**으로 접는다(운영규칙 2 와 같은 방향).
  if (b.low <= stop) return EXIT_STOP_PCT
  if (b.high >= tp) return EXIT_TP_PCT
  if (exitMode === 'same-day-close') return ((b.close - entry) / entry) * 100
  // `next-open` 이 §7.2 원전이다 (`maxHoldingDays = 1` · 익일 시가 청산) — **인용 대상**.
  const nxt = bars[1]
  return nxt ? ((nxt.open - entry) / entry) * 100 : ((b.close - entry) / entry) * 100
}

const LW = 'volatility-breakout-lw'
const TURTLE = 'turtle-20d-breakout'

// 전략 파라미터는 시딩 상수를 그대로 쓴다 — 값을 여기서 발명하지 않는다(운영규칙 1 과 같은 결).
const paramsOf = async (key) => {
  const { STRATEGIES } = await import('../seed-strategies.mjs')
  const s = STRATEGIES[key]
  if (!s) throw new Error(`시딩 상수에 ${key} 가 없다 — 전략이 지워졌거나 키가 바뀌었다`)
  return {
    stopLossPct: s.stop_loss_pct,
    takeProfit1Pct: s.take_profit_1_pct,
    takeProfit2Pct: s.take_profit_2_pct,
    positionSizePct: s.position_size_pct,
    trailingStopPct: s.trailing_stop_pct,
  }
}

const lwParams = await paramsOf(LW)
const turtleParams = await paramsOf(TURTLE)

const lw = {
  days: 0,
  skipGap: 0,
  skipOther: 0,
  reached: 0,
  filled: 0,
  skipMinGap: Infinity,
  keptMaxGap: -Infinity,
  gapDayOpenToClose: [],
  reachDayOpenToClose: [],
  // 반사실 대조 — A = skip 된 날에 만약 진입했다면 · B = 실제 진입일
  A: { 'same-day-close': [], 'next-open': [] },
  B: { 'same-day-close': [], 'next-open': [] },
}
const turtle = {
  days: 0,
  condMet: 0,
  aboveMax: 0,
  overshoot: [],
  reached: 0,
  filled: 0,
}

for (const f of files) {
  const raw = JSON.parse(readFileSync(join(dir, f), 'utf8'))
  const bars = raw?.periods?.D
  if (!Array.isArray(bars) || bars.length < WARMUP + 5) {
    console.error(`  (건너뜀 ${f} — D봉 ${bars?.length ?? 0}개)`)
    continue
  }
  const ticker = raw.ticker ?? f.replace('.json', '')
  const market = raw.market ?? 'KOSPI'

  // t = 판정이 적용되는 날. 지표는 t-1 까지의 봉으로 만든다(§5.1 창 규약).
  for (let t = WARMUP; t < bars.length; t++) {
    const hist = bars.slice(0, t) // … t-1
    const today = bars[t]
    const after = bars.slice(t + 1)
    const ind = computeIndicators(hist, today.date)
    const prevClose = hist[hist.length - 1].close

    // ── LW ────────────────────────────────────────────────────────────────
    {
      lw.days++
      const rule = strategyRules[LW]
      // CU — LW 목표가는 당일 시가 기준이다(`today.open`). 안 넘기면 전부 null 이라 분석이 조용히 0건이 된다.
      const trigger = rule.triggerFrom(ind, today.open)
      if (Number.isFinite(trigger) && trigger > 0) {
        const er = resolveEntryRef(LW, ind, prevClose, market, today.open)
        const plan =
          er.ref === null
            ? { ok: false }
            : planCandidate({
                ticker,
                name: raw.name ?? ticker,
                market,
                ref: er.ref,
                params: lwParams,
                baseEquityKRW: BASE_EQUITY_KRW,
                regime: REGIME,
                strategyKey: LW,
                entryMode: er.entryMode,
              })
        if (plan.ok) {
          // §9.4 — 장중 트리거 해석기는 `candidate.indicators` 에서 `prevHigh`·`prevLow` 를
          // 읽는다(장중 조회 0건). 계획이 싣는 것과 같은 필드를 그대로 붙인다.
          const cand = {
            ticker,
            entry: plan.candidate.entry,
            indicators: { prevHigh: ind.prevHigh, prevLow: ind.prevLow, prevClose: ind.prevClose },
          }
          const quote = { open: today.open, price: today.open, previousClose: prevClose }
          const trig = resolveIntradayTrigger(cand, quote, LW)
          const gapPct = ((today.open - prevClose) / prevClose) * 100
          if (trig.skip) {
            if (String(trig.reason).includes('maxPrice')) {
              lw.skipGap++
              lw.skipMinGap = Math.min(lw.skipMinGap, gapPct)
              lw.gapDayOpenToClose.push(((today.close - today.open) / today.open) * 100)
              // 반사실 A — 이 날 만약 진입했다면. 진입가는 실제 트리거가(T_real).
              const tReal = trig.triggerPrice ?? cand.entry.triggerPrice
              if (Number.isFinite(tReal) && today.high >= tReal) {
                for (const mode of ['same-day-close', 'next-open']) {
                  const r = simulateExit([today, ...after], tReal, mode)
                  if (r !== null) lw.A[mode].push(r)
                }
              }
            } else {
              lw.skipOther++
            }
          } else {
            lw.keptMaxGap = Math.max(lw.keptMaxGap, gapPct)
            const tReal = trig.triggerPrice
            if (Number.isFinite(tReal) && today.high >= tReal) {
              lw.reached++
              lw.reachDayOpenToClose.push(((today.close - today.open) / today.open) * 100)
              // 지정가 = 트리거가(§8.2.1 · CU 이후 계획 ref 가 시가 기준이라 T_plan = T_real 호가 올림) — 도달했으면 체결로 본다.
              lw.filled++
              for (const mode of ['same-day-close', 'next-open']) {
                const r = simulateExit([today, ...after], tReal, mode)
                if (r !== null) lw.B[mode].push(r)
              }
            }
          }
        }
      }
    }

    // ── 터틀 ──────────────────────────────────────────────────────────────
    {
      turtle.days++
      const high20 = ind.high20
      if (Number.isFinite(high20) && prevClose >= high20) {
        turtle.condMet++
        const er = resolveEntryRef(TURTLE, ind, prevClose, market)
        if (er.ref !== null) {
          const plan = planCandidate({
            ticker,
            name: raw.name ?? ticker,
            market,
            ref: er.ref,
            params: turtleParams,
            baseEquityKRW: BASE_EQUITY_KRW,
            regime: REGIME,
            strategyKey: TURTLE,
            entryMode: er.entryMode,
          })
          if (plan.ok) {
            const maxPrice = plan.candidate.entry?.maxPrice
            // ⭐ `G-D63` 이 실운영에서 세는 것과 같은 축이다 — "창 위에서 개장" 빈도.
            if (Number.isFinite(maxPrice) && today.open > maxPrice) {
              turtle.aboveMax++
              turtle.overshoot.push(((today.open - maxPrice) / maxPrice) * 100)
            }
            const limit = plan.candidate.entry?.splits?.[0]?.price ?? plan.candidate.entry?.triggerPrice
            if (Number.isFinite(limit) && today.high >= limit) {
              turtle.reached++
              // 상한 아래로 내려와야 지정가가 체결된다.
              if (!Number.isFinite(maxPrice) || today.low <= maxPrice) turtle.filled++
            }
          }
        }
      }
    }
  }
}

// ── 출력 ────────────────────────────────────────────────────────────────────
console.log('⛔ 표본 한계 — 이 수치를 LW·터틀의 절대 성과로 인용하지 마라 (스펙 ⑤ §8.4.3):')
for (const l of LIMITS) console.log(`   ${l}`)
console.log(`\n대상: ${files.map((f) => f.replace('.json', '')).join(', ')} · 워밍업 ${WARMUP}봉`)
console.log(`근사 청산 잣대: ${EXIT_STOP_PCT}% / +${EXIT_TP_PCT}% (양쪽에 같게 적용 — 전략 파라미터가 아니다)`)

console.log('\n── LW (변동성 돌파) ──────────────────────────────────────────')
console.log(`판정일                 ${lw.days}`)
console.log(`갭 상한 skip           ${lw.skipGap} (${pct(lw.skipGap, lw.days)}) · 기타 사유 skip ${lw.skipOther}`)
console.log(`트리거 도달            ${lw.reached} (${pct(lw.reached, lw.days)})`)
console.log(`도달일 중 지정가 체결  ${lw.filled} (${pct(lw.filled, lw.reached)})`)
if (Number.isFinite(lw.skipMinGap) && Number.isFinite(lw.keptMaxGap)) {
  console.log(`skip 경계              skip 최소 갭 ${fmt(lw.skipMinGap)} / 미skip 최대 갭 ${fmt(lw.keptMaxGap)}`)
}
console.log(`갭 초과일 시가→종가    평균 ${fmt(avg(lw.gapDayOpenToClose), 2)} · 중앙 ${fmt(median(lw.gapDayOpenToClose), 2)}`)
console.log(`도달일 시가→종가       평균 ${fmt(avg(lw.reachDayOpenToClose), 2)}`)

console.log('\n반사실 대조 — A = skip 된 날에 만약 진입했다면 · B = 실제 진입일')
console.log('⭐ 두 모델을 함께 낸다. **인용 대상은 next-open** — §7.2 원전(maxHoldingDays = 1)이다.')
for (const mode of ['same-day-close', 'next-open']) {
  const a = avg(lw.A[mode])
  const b = avg(lw.B[mode])
  const label = mode === 'next-open' ? '✅ 인용 대상' : '⛔ 아티팩트 — 인용 금지'
  const diff = a === null || b === null ? '—' : `${b - a >= 0 ? '+' : ''}${(b - a).toFixed(3)}%p`
  console.log(
    `  exitMode=${mode.padEnd(15)} A ${fmt(a)} (${lw.A[mode].length}건) · ` +
      `B ${fmt(b)} (${lw.B[mode].length}건) · B−A ${diff}   ${label}`,
  )
}

console.log('\n── 터틀 (20일 신고가 돌파) ───────────────────────────────────')
console.log(`판정일                 ${turtle.days}`)
console.log(`진입 조건 성립         ${turtle.condMet} (${pct(turtle.condMet, turtle.days)})`)
console.log(
  `그중 창 위에서 개장    ${turtle.aboveMax} (${pct(turtle.aboveMax, turtle.condMet)}) · ` +
    `초과폭 중앙 ${fmt(median(turtle.overshoot), 2)} · 최대 ${fmt(Math.max(...turtle.overshoot, 0), 2)}`,
)
console.log(`조건 성립일 중 도달    ${turtle.reached} (${pct(turtle.reached, turtle.condMet)})`)
console.log(`최종 체결              ${turtle.filled} (${pct(turtle.filled, turtle.condMet)})`)

console.log(
  '\n⚠️ 이 수치는 **게이트·주문가 축의 방향 판단**과 **컷·skip 빈도의 크기 감각**에만 쓴다.\n' +
    '   절대 성과·실운영 배정 빈도로 읽지 마라 (한계 ①②).\n' +
    '   본 산출물은 투자 자문이 아니며 모의투자 성과는 실거래를 보장하지 않는다.',
)
