/**
 * 지표 계층 — 순수 함수 · KIS·fetch·fs 접근 0 · 소비자 0.
 *
 * 스펙 ⑤ S1 (WORK-2026-09-04-strategy-engine-05-daily-strategies.md §5.1·§7.3·§12).
 * 이 파일은 **입력만 받아 값을 낸다.** 상태·시간·네트워크·파일을 만지지 않는다.
 *
 * ⚠️ **`ema()` 는 리포 전체에서 유일한 소유자다** (§11 S1 · G-D5 ⓒ·ⓓ).
 *    MACD 와 Chaikin Oscillator 가 **둘 다 이 파일의 `ema()`** 를 쓴다.
 *    - 사본을 만들지 마라. 평활계수 리터럴은 아래 `emaAlpha` 한 자리에서만 나와야 한다
 *      (G-D5 ⓒ 가 리포 전체 grep 으로 이걸 잠근다).
 *    - seed 는 **첫 n 값의 SMA** 다(0 seed 금지 · G-D5 ⓑ). AD 스케일(10⁸~10¹⁰)에서
 *      0 seed 는 `chaikinOsc` 부호를 뒤집는다.
 *
 * ⚠️ **암묵 falsy 연산자로 NaN·null 을 세탁하지 마라** (G-D49·G-D50).
 *    상한가·하한가 직행(`H === L`) 은 명시 분기로 처리하고 `flatBars` 로 관측 가능하게 낸다.
 *    `volume` 이 유한 수치가 아닌 봉도 조용히 접지 않는다.
 *
 * ⚠️ **입력 배열을 변형하지 않는다** (G-D8). `sort`·`reverse`·`splice`·`push` 금지 —
 *    필요하면 사본을 만든다. `for...of`·`for i`·`reduce` 만 쓴다.
 *
 * ## "당일 봉 제외" 규약 (§5.1 · G-D6·G-D7)
 *
 *  스펙은 판정이 **전일 종가 기준** — 오늘 봉은 확정되지 않았다.
 *  이 파일의 함수들은 **입력 배열을 그대로 소비한다.** "당일 봉 제외" 는 소비자가
 *  판정 시점 전까지의 배열을 넘겨서 지킨다 — 함수가 알아서 마지막 하나를 자르면
 *  같은 배열로 두 함수를 부를 때 뜻이 갈라진다(예: 오늘 종가로 저녁에 부르는
 *  `rollover-lines` 는 마지막 봉이 이미 t-1 이다).
 *
 *  따라서:
 *   - `high20([...20봉])` → 그 20봉의 max
 *   - `high50w([...250봉])` → 그 250봉의 max
 *   - `ma200Slope([...221봉])` → 뒤 200봉 SMA − 앞 200봉 SMA
 *   - `periodReturn([...period+1봉], period)` → 첫 봉 대비 마지막 봉 수익률
 */

// -----------------------------------------------------------------------------
// 이동평균
// -----------------------------------------------------------------------------

/**
 * SMA(period). 입력 길이가 period 미만이면 `null`. period 와 같으면 값 1개(스칼라 반환).
 * period 보다 길면 마지막 창의 평균(스칼라)만 반환한다 — 시계열이 필요하면 `smaSeries`.
 */
export function sma(values, period) {
  if (!Array.isArray(values) || !Number.isInteger(period) || period <= 0) return null
  if (values.length < period) return null
  let sum = 0
  for (let i = values.length - period; i < values.length; i += 1) sum += values[i]
  return sum / period
}

/**
 * SMA 시계열. 반환 배열 길이는 `values.length - period + 1`. period 미달이면 `null`.
 * 볼린저·bbWidthRank126 등이 소비한다.
 */
export function smaSeries(values, period) {
  if (!Array.isArray(values) || !Number.isInteger(period) || period <= 0) return null
  if (values.length < period) return null
  const out = new Array(values.length - period + 1)
  let sum = 0
  for (let i = 0; i < period; i += 1) sum += values[i]
  out[0] = sum / period
  for (let i = period; i < values.length; i += 1) {
    sum += values[i] - values[i - period]
    out[i - period + 1] = sum / period
  }
  return out
}

/**
 * ⚠️ **평활계수 α — 리포 전체에서 이 함수 하나만 이 리터럴을 갖는다** (G-D5 ⓒ).
 * MACD 도 Chaikin Oscillator 도 아래 `ema()` 를 통해 이 값을 쓴다.
 */
const emaAlpha = (n) => 2 / (n + 1)

/**
 * EMA(period).
 *
 * ⚠️ **seed = 첫 n 값의 SMA** (G-D5 ⓑ · 4회차 차단 8).
 *    - `ema([1..n], n) === SMA([1..n], n)` 이 계약이다.
 *    - 0 seed 는 AD Line 처럼 큰 스케일에서 `chaikinOsc` 부호를 뒤집는다.
 * 입력 길이 < period → `null`. 스칼라(마지막 EMA) 반환.
 */
export function ema(values, period) {
  if (!Array.isArray(values) || !Number.isInteger(period) || period <= 0) return null
  if (values.length < period) return null
  const α = emaAlpha(period)
  let seed = 0
  for (let i = 0; i < period; i += 1) seed += values[i]
  let e = seed / period // SMA seed
  for (let i = period; i < values.length; i += 1) {
    e = values[i] * α + e * (1 - α)
  }
  return e
}

/**
 * EMA 시계열. 반환 배열 길이는 `values.length - period + 1`. period 미만이면 `null`.
 * seed 계약은 위와 같다.
 */
export function emaSeries(values, period) {
  if (!Array.isArray(values) || !Number.isInteger(period) || period <= 0) return null
  if (values.length < period) return null
  const α = emaAlpha(period)
  const out = new Array(values.length - period + 1)
  let seed = 0
  for (let i = 0; i < period; i += 1) seed += values[i]
  out[0] = seed / period
  for (let i = period; i < values.length; i += 1) {
    out[i - period + 1] = values[i] * α + out[i - period] * (1 - α)
  }
  return out
}

// -----------------------------------------------------------------------------
// RSI (Wilder)
// -----------------------------------------------------------------------------

/**
 * RSI(period) — Wilder 스무딩. 표준 정의.
 *
 * 최소 봉 = period + 2 (첫 delta 하나 손해 + Wilder 시드 하나 필요). 스펙 G-D2 는
 * period=2 에서 봉 4개 미만이면 `null` 을 요구한다.
 *
 * 전 구간 상승 → 100 근처(정확히 100), 전 구간 하락 → 0 근처(정확히 0).
 */
export function rsi(values, period) {
  if (!Array.isArray(values) || !Number.isInteger(period) || period <= 0) return null
  if (values.length < period + 2) return null
  // 첫 period 개 delta 의 평균으로 시드
  let gainSum = 0
  let lossSum = 0
  for (let i = 1; i <= period; i += 1) {
    const d = values[i] - values[i - 1]
    if (d > 0) gainSum += d
    else lossSum -= d
  }
  let avgGain = gainSum / period
  let avgLoss = lossSum / period
  // Wilder 스무딩
  for (let i = period + 1; i < values.length; i += 1) {
    const d = values[i] - values[i - 1]
    const gain = d > 0 ? d : 0
    const loss = d < 0 ? -d : 0
    avgGain = (avgGain * (period - 1) + gain) / period
    avgLoss = (avgLoss * (period - 1) + loss) / period
  }
  if (avgLoss === 0) return 100
  const rs = avgGain / avgLoss
  return 100 - 100 / (1 + rs)
}

// -----------------------------------------------------------------------------
// 볼린저(period, k σ)
// -----------------------------------------------------------------------------

/**
 * 볼린저 밴드(period, k σ). 스칼라 하나(마지막 밴드) 반환.
 * `{ middle, upper, lower, bandWidth }`. `bandWidth = (upper - lower) / middle` (§7.4).
 * σ 는 표본 아닌 **모집단 표준편차**(N 으로 나눔) — Bollinger 원전.
 */
export function bollinger(values, period = 20, k = 2) {
  if (!Array.isArray(values) || !Number.isInteger(period) || period <= 0) return null
  if (values.length < period) return null
  const slice = values.slice(values.length - period)
  const middle = slice.reduce((s, v) => s + v, 0) / period
  let variance = 0
  for (const v of slice) variance += (v - middle) ** 2
  variance /= period
  const std = Math.sqrt(variance)
  const upper = middle + k * std
  const lower = middle - k * std
  const bandWidth = middle === 0 ? 0 : (upper - lower) / middle
  return { middle, upper, lower, bandWidth }
}

/**
 * 밴드폭 시계열의 마지막 값이 최근 126봉 중 **최저이면 1**, 두 번째로 낮으면 2, ...
 * `values.length < 126 + 20 = 146` 이면 `null` (§5.1 · G-D4).
 * 스퀴즈 판정용 (`bollinger-squeeze-breakout` §7.4).
 */
export function bbWidthRank126(values, period = 20, k = 2, window = 126) {
  if (!Array.isArray(values)) return null
  if (values.length < period + window) return null
  // 최근 window+period-1 개 값에 대해 밴드폭 시계열을 만든다
  const need = window + period - 1
  const tail = values.slice(values.length - need)
  const middles = smaSeries(tail, period)
  if (!middles) return null
  const widths = new Array(middles.length)
  for (let i = 0; i < middles.length; i += 1) {
    const slice = tail.slice(i, i + period)
    const m = middles[i]
    let variance = 0
    for (const v of slice) variance += (v - m) ** 2
    variance /= period
    const std = Math.sqrt(variance)
    widths[i] = m === 0 ? 0 : (2 * k * std) / m
  }
  const last = widths[widths.length - 1]
  let rank = 1
  for (let i = 0; i < widths.length - 1; i += 1) {
    if (widths[i] < last) rank += 1
  }
  return rank
}

// -----------------------------------------------------------------------------
// MACD(12, 26, 9)
// -----------------------------------------------------------------------------

/**
 * MACD(fast=12, slow=26, signal=9). 스펙 §5.1 · §7.7 · G-D5·G-D21.
 *
 * 반환: `{ macd, signal, histogram, macdSeries, signalSeries }`.
 *  - `macd` = 마지막 시점의 (EMA_fast − EMA_slow) 스칼라
 *  - `signal` = 마지막 시점의 macd 의 EMA(signal) 스칼라
 *  - 시계열은 S3 가 `t-1` · `t-2` 를 뽑는 데 쓴다(G-D21: `macdPrev <= signalPrev` 등).
 *
 * 최소 봉 = slow + signal - 1 = 34 (macdSeries 길이가 signal 이상 되려면). 그러나 EMA 안정성을
 * 위해 스펙 §5.1 은 **60봉 이상**을 요구한다 → 60 미만이면 `null` (G-D5 ⓐ).
 *
 * ⚠️ **이 함수는 위의 `ema` 를 통해서만** 평활을 한다 — 인라인 EMA 재구현 금지(G-D5 ⓒ·ⓓ).
 */
export function macd(values, { fast = 12, slow = 26, signal = 9 } = {}) {
  if (!Array.isArray(values)) return null
  if (values.length < 60) return null
  const emaFast = emaSeries(values, fast)
  const emaSlow = emaSeries(values, slow)
  if (!emaFast || !emaSlow) return null
  // 시계열 길이를 slow 기준으로 정렬 (emaFast 가 더 길다)
  const offset = emaFast.length - emaSlow.length
  const macdSeries = new Array(emaSlow.length)
  for (let i = 0; i < emaSlow.length; i += 1) {
    macdSeries[i] = emaFast[i + offset] - emaSlow[i]
  }
  const signalSeries = emaSeries(macdSeries, signal)
  if (!signalSeries) return null
  const macdVal = macdSeries[macdSeries.length - 1]
  const signalVal = signalSeries[signalSeries.length - 1]
  return {
    macd: macdVal,
    signal: signalVal,
    histogram: macdVal - signalVal,
    macdSeries,
    signalSeries,
  }
}

// -----------------------------------------------------------------------------
// ATR(20) · high20 · low10 · high50w · MA200 slope · 기간 수익률
// -----------------------------------------------------------------------------

/**
 * ATR(period=20) — True Range 의 이동평균 (스펙 §5.1 · G-D6).
 * `candles[i]` = `{ high, low, close }`. TR = max(H-L, |H-Cprev|, |L-Cprev|).
 * 시드 = 첫 period 개 TR 의 SMA. 이후는 게이트 문구대로 **이동평균**(단순 롤링) —
 * 검증 대상이 청산선(사이징 아님)이라 Wilder 대신 SMA 로 두는 편이 문구에 정확히 맞고
 * 발명값이 없다. `candles.length < period + 1` 이면 `null` (첫 TR 에 prev close 가 필요).
 */
export function atr(candles, period = 20) {
  if (!Array.isArray(candles) || !Number.isInteger(period) || period <= 0) return null
  if (candles.length < period + 1) return null
  const trs = new Array(candles.length - 1)
  for (let i = 1; i < candles.length; i += 1) {
    const c = candles[i]
    const prev = candles[i - 1]
    const hl = c.high - c.low
    const hc = Math.abs(c.high - prev.close)
    const lc = Math.abs(c.low - prev.close)
    trs[i - 1] = Math.max(hl, hc, lc)
  }
  // 마지막 period 개 TR 의 SMA
  return sma(trs, period)
}

/**
 * 최근 20봉의 고가 최대 (§5.1 · G-D6). `candles.length < 20` → `null`.
 * **소비자가 "t-1 까지" 를 지키려면 당일 봉을 뺀 배열을 넘긴다** — 파일 최상단 규약 참조.
 */
export function high20(candles) {
  if (!Array.isArray(candles) || candles.length < 20) return null
  let max = -Infinity
  for (let i = candles.length - 20; i < candles.length; i += 1) {
    const h = candles[i].high
    if (h > max) max = h
  }
  return max
}

/**
 * 최근 10봉의 저가 최소 (§5.1 · G-D6). `candles.length < 10` → `null`.
 */
export function low10(candles) {
  if (!Array.isArray(candles) || candles.length < 10) return null
  let min = Infinity
  for (let i = candles.length - 10; i < candles.length; i += 1) {
    const l = candles[i].low
    if (l < min) min = l
  }
  return min
}

/**
 * 50주(250봉) 신고가 (§5.1 · §7.9 · G-D7). `candles.length < 250` → `null` (249봉이면 null).
 */
export function high50w(candles) {
  if (!Array.isArray(candles) || candles.length < 250) return null
  let max = -Infinity
  for (let i = candles.length - 250; i < candles.length; i += 1) {
    const h = candles[i].high
    if (h > max) max = h
  }
  return max
}

/**
 * MA200 slope = SMA200(마지막 200봉) − SMA200(그 20봉 앞 창 200봉) (§7.9 · G-D7).
 * 양수면 상승 추세. `closes.length < 221` → `null`.
 *
 * 정의: 소비자가 t-1 까지의 종가 220+1=221봉을 넘긴다는 가정에서
 *   SMA200(t-1)  = closes[last-199 .. last]  (뒤 200봉)
 *   SMA200(t-21) = closes[last-219 .. last-20]  (그 20봉 앞 창)
 * 차이 = (뒤 200봉 합 − 앞 200봉 합) / 200 = (closes[last-19..last] − closes[last-219..last-200]) / 200
 * ... 두 창이 200봉씩 겹치므로 슬라이딩 차분으로 계산 가능하다.
 */
export function ma200Slope(closes) {
  if (!Array.isArray(closes) || closes.length < 221) return null
  const n = closes.length
  let a = 0 // 뒤 창 (SMA200(t-1))
  for (let i = n - 200; i < n; i += 1) a += closes[i]
  let b = 0 // 앞 창 (SMA200(t-21))
  for (let i = n - 220; i < n - 20; i += 1) b += closes[i]
  return (a - b) / 200
}

/**
 * 기간 수익률: (마지막 값 / (마지막 - period) 번째 값) − 1 (§7.9 · G-D7).
 * `closes.length < period + 1` → `null`.
 */
export function periodReturn(closes, period) {
  if (!Array.isArray(closes) || !Number.isInteger(period) || period <= 0) return null
  if (closes.length < period + 1) return null
  const last = closes.length - 1
  const base = closes[last - period]
  if (!Number.isFinite(base) || base === 0) return null
  return closes[last] / base - 1
}

// -----------------------------------------------------------------------------
// 차이킨 A/D Line · Chaikin Oscillator (Marc Chaikin · §7.3)
// -----------------------------------------------------------------------------

/**
 * `volume` 이 유한 수치인가. `0` 은 유한 수치이므로 `true` 를 반환한다 —
 * "0 은 정상 · null·문자열은 fail-closed" 규약(§7.3.3 · G-D50).
 */
const isFiniteVolume = (v) => typeof v === 'number' && Number.isFinite(v)

/**
 * 차이킨 A/D Line (누적).
 *  - CLV = ((C-L) - (H-C)) / (H-L)   (Chaikin 원전 · Money Flow Multiplier 오형 금지)
 *  - AD(t) = AD(t-1) + CLV(t) × volume(t)   · 시작점 AD = 0 (§7.3.2 상쇄 근거로 절대값 안 씀)
 *
 * ⚠️ **`H === L` 은 명시 분기로 `CLV = 0`** — 암묵 falsy 로 세탁하지 마라 (G-D49).
 *    그 봉은 `flatBars` 를 1 증가시킨다. 상한가·하한가 직행 관측이 축이다.
 *
 * ⚠️ **`volume` 이 유한 수치가 아니면 그 봉은 기여 0** — `flatBars` 증가.
 *    `null × CLV = NaN` 이 누적을 통째로 오염시키므로 명시 분기가 필수다 (G-D50).
 *    `volume === 0` 은 자연 산식대로 기여 0 이 되므로 `flatBars` 증가 없음.
 *
 * 반환: `{ series, flatBars }`.
 *  - `series[i]` = 누적 AD 값 (candles[0]..candles[i] 까지)
 *  - `flatBars` = 전 구간에서 `H===L` 또는 `volume` 비수치 봉의 개수 (진단용 · 판정 아님)
 */
export function adLine(candles) {
  if (!Array.isArray(candles)) return { series: [], flatBars: 0 }
  const series = new Array(candles.length)
  let ad = 0
  let flatBars = 0
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i]
    const h = c.high
    const l = c.low
    const cl = c.close
    const v = c.volume
    // ⚠️ H === L 는 조용히 접지 않는다 (§7.3.1 · G-D49) — 명시 분기 + 카운터.
    //    (0/0 → NaN) 을 falsy 연산자로 덮으면 flatBars 가 0 이라 관측이 사라진다.
    if (h === l) {
      flatBars += 1
      // 기여 0. ad 유지.
    } else if (!isFiniteVolume(v)) {
      // ⚠️ volume 이 null·undefined·문자열 등이면 그 봉은 기여 0 + flat 카운트 (§7.3.3 · G-D50).
      //    Number(v) 를 falsy 연산자로 세탁하면 뒤의 판정이 통째로 무의미해진다.
      flatBars += 1
    } else {
      const clv = ((cl - l) - (h - cl)) / (h - l)
      ad += clv * v
    }
    series[i] = ad
  }
  return { series, flatBars }
}

/**
 * Chaikin Oscillator = EMA3(AD) − EMA10(AD)  (Marc Chaikin 원전 · U-5 ⓒ).
 *
 * ⚠️ 위의 `ema()` 를 그대로 사용한다 (§11 S1 · G-D5 ⓓ) — 사본 금지.
 *
 * "판정 창" = 최근 30봉 (EMA10 의 실효 구간 · §7.3.5).
 *  - 창 안에 flat 봉(H===L 또는 volume 비수치)이 있으면 `adWindowFlat = true` (fail-closed 축)
 *  - 창 밖의 flat 봉은 `adFlatBars` 로만 관측된다(판정 무관)
 *
 * `candles.length < 30` 이면 `null` (§7.3.5).
 *
 * 반환: `{ value, prev, series, adWindowFlat, adFlatBars }`.
 *  - `value` = 마지막 봉의 오실레이터 값
 *  - `prev` = 마지막-1 봉의 오실레이터 값 (S3 가 "t-1 vs t-2" 를 볼 수 있게)
 *  - `series` = 오실레이터 시계열 전체(길이 = candles.length - 9)
 */
export function chaikinOscFromCandles(candles) {
  if (!Array.isArray(candles) || candles.length < 30) return null
  const { series: adSeries, flatBars: adFlatBars } = adLine(candles)
  const ema3 = emaSeries(adSeries, 3)
  const ema10 = emaSeries(adSeries, 10)
  if (!ema3 || !ema10) return null
  // ema10 이 더 짧다(첫 10 봉 뒤 시작). 길이 맞추기.
  const offset = ema3.length - ema10.length
  const oscSeries = new Array(ema10.length)
  for (let i = 0; i < ema10.length; i += 1) {
    oscSeries[i] = ema3[i + offset] - ema10[i]
  }
  // 판정 창 = 최근 30봉. 그 안에 flat 봉이 있는가.
  const windowStart = candles.length - 30
  let adWindowFlat = false
  for (let i = windowStart; i < candles.length; i += 1) {
    const c = candles[i]
    if (c.high === c.low || !isFiniteVolume(c.volume)) {
      adWindowFlat = true
      break
    }
  }
  return {
    value: oscSeries[oscSeries.length - 1],
    prev: oscSeries.length >= 2 ? oscSeries[oscSeries.length - 2] : null,
    series: oscSeries,
    adWindowFlat,
    adFlatBars,
  }
}

/**
 * `adSeries` 를 직접 받아 Chaikin Oscillator 를 낸다. `chaikinOscFromCandles` 의
 * 내부 헬퍼이자, AD 를 이미 갖고 있는 소비자용. 봉 수 판정과 창 판정은 여기서 하지 않는다.
 * `adSeries.length < 10` 이면 `null`.
 *
 * ⚠️ 위의 `ema()` 를 그대로 쓴다 (G-D5 ⓓ).
 */
export function chaikinOsc(adSeries) {
  if (!Array.isArray(adSeries) || adSeries.length < 10) return null
  const ema3 = emaSeries(adSeries, 3)
  const ema10 = emaSeries(adSeries, 10)
  if (!ema3 || !ema10) return null
  const offset = ema3.length - ema10.length
  const out = new Array(ema10.length)
  for (let i = 0; i < ema10.length; i += 1) {
    out[i] = ema3[i + offset] - ema10[i]
  }
  return out
}
