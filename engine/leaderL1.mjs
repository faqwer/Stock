/**
 * DN-8 주도주 L1 — 상수·키·순수 함수 1벌 (스펙 docs/WORK-2026-11-09-dn8-leader-paper-spec.md R1·R3·R4·R6·R7-5·R8-2).
 *
 * DN-6 L1 = 52주 고가 근접 상위 5 · 주간 교체 · `LEAD_ON` 일 때만 신규 편입 · 2×ATR(20) **고정** 손절 · 익절 없음(Q9 ⓐ).
 * 판정 원천은 KRX 일별 스냅샷(두 시장 · `SNAPSHOT_DAYS` 거래일 · 백테스트 `raw-ext` 와 같은 12필드 행)이다.
 *
 * I/O 0 — 파일·네트워크·시계를 보지 않는다(달력은 순수 함수 · 시각은 인자). 업종 맵은 **인자로만** 받는다
 * (업종 코드 모듈을 import 하지 않는다 · `G-DK8b` · `G-L1-12`).
 * ⛔ 상수·식 사본 금지 — 분석 도구(`dn5-swing`·`dn6-leader-pead`)는 고치지 않고 §9.3 parity 로 동치를 잰다(D2).
 * ⛔ `stopLossExempt` 와 합치지 마라 — L1 은 손절선이 **있고 움직이지 않는** 축이다(R6-1).
 */

import { isTradingDay, kstParts, nextTradingDay, previousTradingDay } from './calendar.mjs'
import { atr } from './indicators.mjs'
import { ceilToTick, floorToTick } from './pricing.mjs'
import { positionBucket } from './state.mjs'
import { isProductLike, MIN_PRICE } from './universe.mjs'

// ---------------------------------------------------------------------------
// R1 상수 — ⛔ 사본 금지 · 값 변경은 사용자 판정(DN-6 사전 고정)
// ---------------------------------------------------------------------------
export const LEADER_L1_KEY = 'leader-52w-weekly'
export const TOP_N = 5
export const UNIVERSE_N = 200
export const HIGH_WIN = 252
export const ATR_N = 20
export const STOP_K = 2
export const MIN_K = 1
export const LEAD_WIN = 63
export const LEAD_LOOK = 252
export const LEAD_MIN_MEMBERS = 3
export const LEAD_UNIVERSE_N = 200
/** 252(중앙값 이력) + 63(업종 수익률 창) + 1(첫 일간 수익률의 전일) — P3. */
export const SNAPSHOT_DAYS = LEAD_LOOK + LEAD_WIN + 1
export const MAX_PRICE_MULT = 1.01
/** D10 — 판정 종가(J) 이후 상장 이벤트(분할·병합) 가드. 일간 가격제한폭과 같다. */
export const BASIS_GAP_MAX = 0.3
/**
 * 코스닥 일별매매 응답 행 수 하한 — 이보다 적으면 부분 응답으로 보고 저장하지 않는다(KOSPI 는 `core-monthly::KRX_MIN_ROWS` 700).
 * 실측 1,831행(2026-11-05·06 `KRX_KOSDAQ_STOCK_PATH` 응답 · 2026-11-09 착수 세션 1회 측정 · 저장 원천 2025-06~2026-11 범위 1,794~1,831) × 0.75 내림.
 * ponytail: 상장 종목 수가 크게 줄면 이 값을 내린다(core-monthly `KRX_MIN_ROWS` 와 같은 결).
 */
export const KRX_MIN_ROWS_KOSDAQ = 1373
export const JUDGMENT_VERSION = 1
export const JUDGMENT_RULE = 'DN6_L1'

const fin = (v) => typeof v === 'number' && Number.isFinite(v)
const MARKETS = ['KOSPI', 'KOSDAQ']

// ---------------------------------------------------------------------------
// R3-1·R3-2 판정일 · 기준일 · 체결일
// ---------------------------------------------------------------------------

/** 주(월~일) 키 — 그 주 월요일 `YYYY-MM-DD` (`dn5-swing.mjs::weekKey` 와 같은 정의 · 입력은 ISO 날짜). */
export function weekKey(isoDate) {
  const d = new Date(`${isoDate}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10)
}

/**
 * 오늘(KST)이 판정일 F 인가 — 거래일이고 다음 거래일이 다른 주(R3-1).
 * J = F 직전 거래일(Q10 ⓐ — KRX 는 익일 게시라 F 장후에는 J 자료까지만 있다) · E = 다음 거래일(체결일).
 * ponytail: 달력이 모르는 KRX 휴장일이 J 자리에 오면 J 자료가 0행이라 그 주 판정이 빠진다(신규 0 · 보유 유지 — 보수 방향).
 */
export function judgmentSchedule(now = new Date()) {
  if (!isTradingDay(now)) return { judgeDay: false, F: null, J: null, E: null }
  const F = kstParts(now).isoDate
  const E = kstParts(nextTradingDay(now)).isoDate
  if (weekKey(E) === weekKey(F)) return { judgeDay: false, F, J: null, E }
  return { judgeDay: true, F, J: kstParts(previousTradingDay(now)).isoDate, E }
}

// ---------------------------------------------------------------------------
// R3-4 수정 연결 · R3-5 종목군
// ---------------------------------------------------------------------------

/**
 * 거래일 수열(`days[i] = { date: 'YYYYMMDD', KOSPI: rows, KOSDAQ: rows }` · 오래된 → 최근) → 종목별 수정 봉.
 * 일간 수익률 = 대비(기준가 = 종가 − 대비) → 없으면 등락률 → 둘 다 없으면 0%(건수 `missingBase`).
 * 봉은 `dn-h5b::loadExt` 와 **같은 연산 순서**의 앞방향 연결이다(비율·순위·`LEAD_ON` 이 백테스트와 비트 단위로 같다 — §9.3 parity).
 * **후방 고정**은 배율 `toJ`(= 마지막 원 종가 ÷ 마지막 수정 종가)로 낸다 — `봉 × toJ` 가 J 원 종가 기준 가격이다(ATR 원 단위).
 * ⚠️ 봉을 미리 `toJ` 로 곱하지 마라 — 곱셈 1회의 반올림이 52주 고가 동률(ratio = 1)을 깨 순위가 백테스트와 갈렸다(parity 11/329 실측).
 */
export function adjustedSeries(days) {
  const series = new Map()
  let missingBase = 0
  for (const day of days) {
    for (const market of MARKETS) {
      for (const row of day[market]) {
        if (!Array.isArray(row)) continue
        const [t, name, o, h, l, c, v, , mcap, , fluc, cmp] = row
        if (typeof t !== 'string' || !/^\d{6}$/.test(t) || !fin(c) || c <= 0) continue
        let s = series.get(t)
        if (!s) series.set(t, (s = { name, market, bars: [], at: new Map(), adj: null }))
        s.name = name
        s.market = market
        let r = null
        if (fin(cmp) && c - cmp > 0) r = c / (c - cmp) - 1
        else if (fin(fluc)) r = fluc / 100
        else missingBase++
        s.adj = s.adj === null ? c : s.adj * (1 + (r ?? 0))
        const f = s.adj / c
        s.at.set(day.date, s.bars.length)
        s.bars.push({ date: day.date, open: fin(o) ? o * f : o, high: fin(h) ? h * f : h, low: fin(l) ? l * f : l, close: s.adj, rawClose: c, volume: v, mcap })
      }
    }
  }
  for (const s of series.values()) s.toJ = s.bars.at(-1).rawClose / s.bars.at(-1).close
  return { series, missingBase }
}

/**
 * 그날 시가총액 상위 n(시장 합산) — 이름 필터 · 원가격 ≥ 3,000 · 거래량 > 0 · 시총 > 0
 * (`dn5-swing.mjs::topByMcap` 과 같은 필터·정렬 — 시총 내림차순 · 같으면 입력 순서).
 */
export function topByMcap(day, markets, n) {
  const rows = []
  for (const m of markets) {
    for (const r of day[m]) {
      if (!Array.isArray(r)) continue
      const [tk, name, , , , c, v, , mc] = r
      if (typeof tk === 'string' && /^\d{6}$/.test(tk) && !isProductLike(name) && fin(c) && c >= MIN_PRICE && fin(v) && v > 0 && fin(mc) && mc > 0) rows.push(r)
    }
  }
  return rows.sort((a, b) => b[8] - a[8]).slice(0, n).map((r) => ({ tk: r[0], mcap: r[8] }))
}

// ---------------------------------------------------------------------------
// R3-8 LEAD_ON
// ---------------------------------------------------------------------------

/** 모집단 표준편차(n ≥ 2) · 아니면 null (`dn6-leader-pead.mjs::popStd` 와 같은 식). */
export function popStd(xs) {
  if (xs.length < 2) return null
  const m = xs.reduce((a, x) => a + x, 0) / xs.length
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / xs.length)
}

/** 중앙값 — 짝수 개면 가운데 둘 평균. */
export function median(xs) {
  const s = [...xs].sort((a, b) => a - b)
  const h = s.length >> 1
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2
}

/** `D[i]`(null 허용) → `LEAD_ON[i]` — 직전 `look` 개 D 가 **전부** 있고 `D[i] ≥ 그 중앙값` 일 때만 true. */
export function leadOnFromD(D, look = LEAD_LOOK) {
  return D.map((x, i) => {
    if (!fin(x) || i < look) return false
    const prev = D.slice(i - look, i)
    return prev.every(fin) && x >= median(prev)
  })
}

/**
 * 업종 63일 수익률의 업종 간 표준편차 `D(t)` 수열 + 기준일(마지막 날) 판정.
 * 업종 일간 수익률(t) = 전일 y 의 KOSPI 시총 상위 200 중 업종 있는 종목으로 t·y 봉이 다 있는 것의 y 시총 가중 평균.
 * `D(t)` = t 의 KOSPI 상위 200 · 업종 있는 종목 · 구성 3 이상 업종마다 직전 63 거래일 연결 수준 − 1 의 모집단 표준편차.
 * @param {Map<string,string>} sectors ticker → 업종 코드(인자 · ⛔ 여기서 마스터를 읽지 않는다)
 */
export function leadOnSeriesOf(days, series, sectors) {
  const dates = days.map((d) => d.date)
  const close = (s, t) => {
    const i = s?.at.get(t)
    return i === undefined ? null : s.bars[i].close
  }
  const secRet = new Map()
  for (let di = 1; di < dates.length; di++) {
    const t = dates[di]
    const y = dates[di - 1]
    const acc = new Map()
    for (const { tk, mcap } of topByMcap(days[di - 1], ['KOSPI'], LEAD_UNIVERSE_N)) {
      const sec = sectors.get(tk)
      if (!sec) continue
      const s = series.get(tk)
      const b = close(s, t)
      const p = close(s, y)
      if (b === null || p === null || !(p > 0)) continue
      const a = acc.get(sec) ?? { w: 0, wr: 0 }
      a.w += mcap
      a.wr += mcap * (b / p - 1)
      acc.set(sec, a)
    }
    secRet.set(t, new Map([...acc].map(([k, a]) => [k, a.wr / a.w])))
  }
  const sectorsAt = []
  const D = dates.map((t, di) => {
    if (di < 1) {
      sectorsAt.push(0)
      return null
    }
    const members = new Map()
    for (const { tk } of topByMcap(days[di], ['KOSPI'], LEAD_UNIVERSE_N)) {
      const sec = sectors.get(tk)
      if (sec) members.set(sec, (members.get(sec) ?? 0) + 1)
    }
    const lvls = []
    for (const [sec, n] of members) {
      if (n < LEAD_MIN_MEMBERS) continue
      let lvl = 1
      let k = 0
      // 결측일은 곱하지 않되 일수는 센다(`dn5-swing.mjs::sectorStrength` 와 같다)
      for (let j = di; j > di - LEAD_WIN && j >= 1; j--) {
        const r = secRet.get(dates[j])?.get(sec)
        if (fin(r)) lvl *= 1 + r
        k++
      }
      if (k === LEAD_WIN) lvls.push(lvl - 1)
    }
    sectorsAt.push(lvls.length)
    return popStd(lvls)
  })
  return { D, sectorsAt }
}

/** 기준일(수열 마지막) `LEAD_ON` — `{ leadOn, D, median, sectors, reason }` · reason 은 거짓일 때만. */
export function leadOnAtLast(days, series, sectors) {
  if (!(sectors instanceof Map) || sectors.size === 0) {
    return { leadOn: false, D: null, median: null, sectors: 0, reason: 'MASTER_UNAVAILABLE' }
  }
  const { D, sectorsAt } = leadOnSeriesOf(days, series, sectors)
  const i = D.length - 1
  const x = D[i]
  const prev = i >= LEAD_LOOK ? D.slice(i - LEAD_LOOK, i) : null
  const complete = prev !== null && prev.every(fin)
  const med = complete ? median(prev) : null
  const on = leadOnFromD(D)[i]
  const reason = on ? null : !fin(x) ? 'D_MISSING' : !complete ? 'HISTORY_INCOMPLETE' : 'BELOW_MEDIAN'
  return { leadOn: on, D: fin(x) ? x : null, median: med, sectors: sectorsAt[i], reason }
}

// ---------------------------------------------------------------------------
// R3 판정 (순위 · ATR · LEAD_ON)
// ---------------------------------------------------------------------------

/**
 * 주간 판정 — `days` = 기준일 J 로 끝나는 비어 있지 않은 스냅샷 `SNAPSHOT_DAYS` 일(두 시장 모두 행이 있어야 한 날).
 * 부분 원천 판정 금지(불변식 5) — 일수가 다르거나 한 시장이 비면 `{ ok:false }`.
 * @returns {{ ok: true, basisDate, top, leadOn, lead, universeSize, missingBase } | { ok: false, reason }}
 */
export function judgeL1({ days, sectors }) {
  if (!Array.isArray(days) || days.length !== SNAPSHOT_DAYS) {
    return { ok: false, reason: `원천 ${Array.isArray(days) ? days.length : 0}/${SNAPSHOT_DAYS}일` }
  }
  for (const d of days) {
    if (typeof d?.date !== 'string' || !/^\d{8}$/.test(d.date)) return { ok: false, reason: `날짜 형식 위반 (${d?.date})` }
    for (const m of MARKETS) {
      if (!Array.isArray(d[m]) || d[m].length === 0) return { ok: false, reason: `${d.date} ${m} 행 없음` }
    }
  }
  for (let i = 1; i < days.length; i++) {
    if (!(days[i - 1].date < days[i].date)) return { ok: false, reason: `날짜 순서 위반 (${days[i - 1].date} → ${days[i].date})` }
  }
  const J = days.at(-1).date
  const { series, missingBase } = adjustedSeries(days)
  const U = topByMcap(days.at(-1), MARKETS, UNIVERSE_N)
  const ranked = []
  for (const { tk } of U) {
    const s = series.get(tk)
    const i = s?.at.get(J)
    if (i === undefined || i + 1 < HIGH_WIN) continue
    const h = s.bars.slice(i - HIGH_WIN + 1, i + 1)
    ranked.push({ tk, s, i, ratio: h.at(-1).close / Math.max(...h.map((x) => x.close)) })
  }
  ranked.sort((a, b) => b.ratio - a.ratio || (a.tk < b.tk ? -1 : 1))
  if (ranked.length < TOP_N) return { ok: false, reason: `순위 대상 ${ranked.length}종목 < ${TOP_N}` }
  const top = ranked.slice(0, TOP_N).map((x, k) => {
    // 원 단위(후방 고정) ATR = 수정 봉 ATR × toJ — J 는 마지막 봉이라 toJ 가 그 종목의 J 배율이다.
    const a = atr(x.s.bars.slice(Math.max(0, x.i - ATR_N), x.i + 1), ATR_N) * x.s.toJ
    return {
      rank: k + 1,
      ticker: x.tk,
      name: x.s.name,
      market: x.s.market,
      ratio: x.ratio,
      closeJ: x.s.bars[x.i].rawClose,
      atr20: fin(a) && a > 0 ? a : null,
    }
  })
  const lead = leadOnAtLast(days, series, sectors)
  return {
    ok: true,
    basisDate: J,
    top,
    leadOn: lead.leadOn,
    lead: { D: lead.D, median: lead.median, sectors: lead.sectors, reason: lead.reason },
    universeSize: U.length,
    missingBase,
  }
}

// ---------------------------------------------------------------------------
// R4 판정 파일 형식 — 소비자(재배치·계획·마지막 게이트)가 같은 검사 1벌을 쓴다
// ---------------------------------------------------------------------------

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * 판정 파일(외부 입력) 형식 검사 + `effectiveDate` 대조. 통과하면 문서 그대로, 아니면 `{ doc: null, reason }`.
 * ⛔ 값을 고치거나 채우지 않는다(손상 = 없음).
 */
export function checkJudgment(doc, effectiveDate) {
  const bad = (reason) => ({ doc: null, reason })
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return bad('객체가 아니다')
  if (doc.version !== JUDGMENT_VERSION || doc.rule !== JUDGMENT_RULE) return bad(`version/rule 불일치 (${doc.version}/${doc.rule})`)
  for (const k of ['judgedOn', 'basisDate', 'effectiveDate']) if (typeof doc[k] !== 'string' || !ISO_DATE.test(doc[k])) return bad(`${k} 형식 위반`)
  if (doc.effectiveDate !== effectiveDate) return bad(`effectiveDate ${doc.effectiveDate} ≠ ${effectiveDate}`)
  if (typeof doc.leadOn !== 'boolean') return bad('leadOn 이 boolean 이 아니다')
  if (!Array.isArray(doc.top) || doc.top.length !== TOP_N) return bad(`top 이 ${TOP_N}개가 아니다`)
  const seen = new Set()
  for (let i = 0; i < doc.top.length; i++) {
    const x = doc.top[i]
    if (!x || typeof x !== 'object') return bad(`top[${i}] 객체 아님`)
    if (x.rank !== i + 1) return bad(`top[${i}].rank ${x.rank}`)
    if (typeof x.ticker !== 'string' || !/^\d{6}$/.test(x.ticker) || seen.has(x.ticker)) return bad(`top[${i}].ticker 형식·중복 위반`)
    seen.add(x.ticker)
    if (typeof x.name !== 'string' || !x.name) return bad(`top[${i}].name 없음`)
    if (!MARKETS.includes(x.market)) return bad(`top[${i}].market ${x.market}`)
    if (!(fin(x.ratio) && x.ratio > 0 && x.ratio <= 1)) return bad(`top[${i}].ratio ${x.ratio}`)
    if (!(fin(x.closeJ) && x.closeJ > 0)) return bad(`top[${i}].closeJ ${x.closeJ}`)
    if (!(x.atr20 === null || (fin(x.atr20) && x.atr20 > 0))) return bad(`top[${i}].atr20 ${x.atr20}`)
  }
  return { doc, reason: null }
}

/**
 * R7-2 — 2단계 L1 입력. 판정 파일이 형식을 지키고 `effectiveDate === 오늘` · `leadOn === true` 일 때만 `top` 순위순.
 * @returns {{ inputs: object[], reason: string|null }} reason = 입력 0 의 사유(stderr 1줄 · 계획을 막지 않는다)
 */
export function leaderInputsFrom(doc, today) {
  const { doc: ok, reason } = checkJudgment(doc, today)
  if (!ok) return { inputs: [], reason: `판정 파일 무효 — ${reason}` }
  if (ok.leadOn !== true) return { inputs: [], reason: `LEAD_ON 거짓(${ok.lead?.reason ?? '사유 미상'}) — 신규 편입 없음` }
  return {
    inputs: ok.top.map((x) => ({
      ticker: x.ticker,
      name: x.name,
      market: x.market,
      indicators: { leaderRank: x.rank, highRatio: x.ratio, atr20: x.atr20, closeJ: x.closeJ },
      basisDate: ok.basisDate,
    })),
    reason: null,
  }
}

// ---------------------------------------------------------------------------
// R7-5 편입선 · R8-2 대조
// ---------------------------------------------------------------------------

/** 기준가(당일 시가)·ATR 로 L1 가격선 — 손절·하한 내림 · 상한·지정가 올림(`G-D23b`). 산식 1벌(build-plan·apply-plan 공용). */
export function leaderLines(ref, atr20, market) {
  return {
    stop: floorToTick(ref - STOP_K * atr20, market),
    minPrice: floorToTick(ref - MIN_K * atr20, market),
    maxPrice: ceilToTick(ref * MAX_PRICE_MULT, market),
  }
}

/**
 * 후보 `ES` — L1 위험 기준(손절 거리) 사이징의 기준 거리(%) · 2016-01~2023-10 DS 실행의 L1 손절 거리 중앙값(EQ 연구 §17 이 소유).
 * ⛔ 설정값으로 올리지 마라(스키마·시딩이 따라온다 · 스펙 Q2) · 바꾸는 것은 별도 커밋 + 사용자 승인.
 */
export const L1_RISK_REF_PCT = 8.3
/**
 * 후보 `ES` — 위험 기준 배율이 만들 수 있는 예산의 상한(기준자산 대비 %) · 스펙 Q1(종목당 20%).
 * 종목당 비중 상한(`AC` · `apply-plan`·`strategyFile.ts` 2벌)의 사본이 아니라 **사이징 설계값**이고, `G-ES1` 이
 * 이 값 ≤ `AC` 상한을 잰다(넘으면 계획마다 apply-plan 이 거부한다). ⛔ `AC` 상한 검사를 L1 에서 면제하지 마라.
 */
export const L1_RISK_CAP_PCT = 20

/**
 * 후보 `ES` R1 — L1 예산 = 기본 예산 × min(L1_RISK_REF_PCT / d, L1_RISK_CAP_PCT / 비중) (내림) · 상한 = floor(기준자산 × L1_RISK_CAP_PCT/100).
 * d = (P − S)/P × 100 · P = 계획 매수 지정가(`entry.splits[0].price` = maxPrice · 수량 산정 가격) · S = 손절가.
 * 기본 예산은 `build-plan.mjs::oneShareBudget` 결과를 받는다(⛔ 예산 산식 사본 금지). 입력이 하나라도 이상하면 null(지어내지 않는다).
 * @returns {{ budgetKRW: number, d: number, m: number } | null}
 */
export function leaderRiskBudget({ baseBudgetKRW, baseEquityKRW, positionSizePct, price, stop }) {
  if (![baseBudgetKRW, baseEquityKRW, positionSizePct, price, stop].every((v) => fin(v) && v > 0) || !(stop < price)) return null
  const d = ((price - stop) / price) * 100
  const m = Math.min(L1_RISK_REF_PCT / d, L1_RISK_CAP_PCT / positionSizePct)
  const budgetKRW = Math.min(Math.floor(baseBudgetKRW * m), Math.floor((baseEquityKRW * L1_RISK_CAP_PCT) / 100))
  return { budgetKRW, d, m }
}

/**
 * 후보 `ES` R4 — L1 후보 예산이 R1 재산출과 정확히 같은지(null = 통과 · 아니면 위반 문구). ⛔ 허용오차·Number() 세탁 금지.
 * 손 초안이 L1 키로 부풀린 예산을 얻는 길을 닫는다(`Y-6` 결). `oneShareBudget` 은 주입받는다(engine 은 scripts 를 import 하지 않는다).
 */
export function leaderBudgetViolation(c, { baseEquityKRW, positionSizePct, oneShareBudget }) {
  const P = c?.entry?.splits?.[0]?.price
  const S = c?.stopLoss?.price
  const base = fin(baseEquityKRW) && fin(positionSizePct) && fin(P) ? oneShareBudget(baseEquityKRW, positionSizePct, P).budgetKRW : null
  const want = leaderRiskBudget({ baseBudgetKRW: base, baseEquityKRW, positionSizePct, price: P, stop: S })
  if (!want) return `주도주 L1 예산을 재산출할 수 없다 (기준자산 ${baseEquityKRW} · 비중 ${positionSizePct} · 지정가 ${P} · 손절 ${S})`
  if (c.budgetKRW !== want.budgetKRW) return `주도주 L1 budgetKRW ${c.budgetKRW} ≠ 위험 기준 재산출 ${want.budgetKRW}`
  return null
}

/**
 * L1 계획 후보 1건 (R7-5 · 순수). 익절·트레일링·R:R 은 **두지 않는다**(Q9 ⓐ — 이익 실현은 주간 교체 매도가 맡는다).
 * ⛔ `planCandidate` 를 거치지 마라(익절 2단·R:R ≥ 1.5 가 L1 을 전부 거부한다) · ⛔ 익절을 지어 넣지 마라.
 * `oneShareBudget` 은 `build-plan.mjs` 1벌을 주입받는다(⛔ 예산 산식 사본 금지 · engine 은 scripts 를 import 하지 않는다).
 * @returns {{ ok: true, candidate } | { ok: false, reason, code? }}
 */
export function planLeaderCandidate({ ticker, name, market, open, previousClose, atr20, closeJ, rank, ratio, basisDate, baseEquityKRW, positionSizePct, regime, oneShareBudget }) {
  const no = (reason, code) => ({ ok: false, reason, ...(code ? { code } : {}) })
  if (!(fin(atr20) && atr20 > 0)) return no(`ATR(20) 없음 (${atr20})`)
  if (!(fin(closeJ) && closeJ > 0)) return no(`판정 종가 없음 (${closeJ})`)
  if (!(fin(open) && open > 0)) return no(`시가 없음 (${open})`)
  if (!(fin(previousClose) && previousClose > 0)) return no(`전일 종가 없음 (${previousClose})`)
  // D10 — J 이후 분할·병합이면 원 단위 ATR 이 엉뚱한 손절선을 만든다.
  const gap = previousClose / closeJ - 1
  if (Math.abs(gap) > BASIS_GAP_MAX) return no(`판정 종가 ${closeJ} 대비 전일 종가 ${previousClose} 괴리 ${(gap * 100).toFixed(1)}% — 상장 이벤트 의심`)
  const ref = open
  const { stop, minPrice, maxPrice } = leaderLines(ref, atr20, market)
  if (!(0 < stop && stop < minPrice && minPrice <= ref && ref < maxPrice)) {
    return no(`가격선 부등식 위반 (0 < 손절 ${stop} < 하한 ${minPrice} ≤ 시가 ${ref} < 상한 ${maxPrice})`)
  }
  if (!(fin(baseEquityKRW) && baseEquityKRW > 0)) return no(`기준자산 이상 (${baseEquityKRW})`)
  if (!(fin(positionSizePct) && positionSizePct > 0)) return no(`비중 이상 (${positionSizePct})`)
  const { budgetKRW: baseBudgetKRW } = oneShareBudget(baseEquityKRW, positionSizePct, maxPrice)
  if (!(fin(baseBudgetKRW) && baseBudgetKRW > 0)) return no(`예산 이상 (${baseBudgetKRW})`)
  // 후보 ES — 위험 기준(손절 거리) 사이징 · 1주 판정은 바뀐 예산으로(BUDGET_BELOW_ONE_SHARE 는 맨 끝 그대로)
  const rb = leaderRiskBudget({ baseBudgetKRW, baseEquityKRW, positionSizePct, price: maxPrice, stop })
  if (!rb || !(rb.budgetKRW > 0)) return no(`위험 기준 예산 산출 실패 (지정가 ${maxPrice} · 손절 ${stop})`)
  const budgetKRW = rb.budgetKRW
  if (Math.floor(budgetKRW / maxPrice) < 1) return no(`예산 ${budgetKRW}원으로 1주(${maxPrice}원)도 못 산다`, 'BUDGET_BELOW_ONE_SHARE')
  const pct = Math.round(((stop - ref) / ref) * 10000) / 100
  return {
    ok: true,
    candidate: {
      ticker,
      name,
      market,
      capitalBucket: 'satellite',
      strategyKey: LEADER_L1_KEY,
      conviction: 'MEDIUM',
      strategyTag: `${regime} · 주도주 L1 ${rank}위 · 52주고가비 ${(ratio * 100).toFixed(1)}%`,
      financialGrade: null,
      entry: { mode: 'LIMIT_ON_DIP', minPrice, maxPrice, splits: [{ seq: 1, pctOfBudget: 100, price: maxPrice }] },
      budgetKRW,
      stopLoss: { price: stop, pct },
      takeProfit: [],
      leader: { rank, ratio, atr20, closeJ, basisDate, ref },
      rationale: `주도주 L1(DN-6) · 52주 고가 근접 ${rank}위 · LEAD_ON · 손절 2×ATR(20) 고정 ${pct}% · 익절 없음(주간 교체) · 위험 기준 ×${rb.m.toFixed(2)}(지정가 기준 손절 거리 ${rb.d.toFixed(2)}%)`,
    },
  }
}

/**
 * R8-2 — L1 후보 1건을 판정 파일과 대조한다(위반 문구 목록 · 빈 배열 = 통과). 문서는 `checkJudgment` 를 지난 것.
 * 손 초안이 키만 달아 빈 익절·고정 손절 예외를 얻는 길을 닫는다(D9 · `Y-6` 결). `ref` 자체의 KIS 대조는 `leaderRefViolation`(R8-3).
 */
export function leaderCandidateViolations(c, doc, asOfDate) {
  const out = []
  if (doc.effectiveDate !== asOfDate) out.push(`판정 파일 effectiveDate ${doc.effectiveDate} ≠ 계획 ${asOfDate}`)
  if (doc.leadOn !== true) out.push('판정 파일 leadOn 이 참이 아니다 — 신규 편입 불가')
  const x = doc.top.find((t) => t.ticker === String(c?.ticker))
  if (!x) out.push(`판정 상위 ${TOP_N} 밖 종목 (${c?.ticker})`)
  if (c?.capitalBucket !== 'satellite') out.push(`capitalBucket 이 satellite 가 아니다 (${c?.capitalBucket})`)
  const e = c?.entry
  if (e?.mode !== 'LIMIT_ON_DIP') out.push(`entry.mode 가 LIMIT_ON_DIP 이 아니다 (${e?.mode})`)
  if (!(Array.isArray(e?.splits) && e.splits.length === 1 && e.splits[0]?.price === e.maxPrice)) out.push('entry.splits 는 1개 · 가격 = maxPrice 여야 한다')
  if (!(Array.isArray(c?.takeProfit) && c.takeProfit.length === 0)) out.push('takeProfit 은 정확히 [] 여야 한다(익절 없음 · Q9 ⓐ)')
  if (c && 'trailingStop' in c) out.push('trailingStop 이 있으면 안 된다')
  if (c && 'riskReward' in c) out.push('riskReward 가 있으면 안 된다')
  const L = c?.leader
  if (!L || typeof L !== 'object') {
    out.push('leader 블록 없음')
    return out
  }
  if (x) {
    if (L.rank !== x.rank) out.push(`leader.rank ${L.rank} ≠ 판정 ${x.rank}`)
    if (L.atr20 !== x.atr20) out.push(`leader.atr20 ${L.atr20} ≠ 판정 ${x.atr20}`)
  }
  if (!(fin(L.ref) && L.ref > 0 && fin(L.atr20) && L.atr20 > 0)) {
    out.push(`leader.ref·atr20 이 양수가 아니다 (${L.ref} · ${L.atr20})`)
    return out
  }
  const want = leaderLines(L.ref, L.atr20, c.market)
  if (c.stopLoss?.price !== want.stop) out.push(`stopLoss.price ${c.stopLoss?.price} ≠ 재산출 ${want.stop}`)
  if (e?.minPrice !== want.minPrice) out.push(`entry.minPrice ${e?.minPrice} ≠ 재산출 ${want.minPrice}`)
  if (e?.maxPrice !== want.maxPrice) out.push(`entry.maxPrice ${e?.maxPrice} ≠ 재산출 ${want.maxPrice}`)
  return out
}

/**
 * R8-3 — L1 기준가(`leader.ref`)가 KIS 당일 시가(`q.open`)와 같은지(null = 통과 · 아니면 위반 문구).
 * R8-2 는 손절·하한·상한을 `ref` 로 다시 내 대조할 뿐이라, 지어낸 `ref` 와 그 `ref` 로 낸 선은 서로 맞는다 —
 * 그래서 `ref` 자체를 시가와 잰다. 정확 일치: 시가는 단일가로 한 번 정해지면 그날 바뀌지 않고 build-plan 이
 * 같은 조회의 `q.open` 을 그대로 `ref` 에 넣는다(R7-5). ⛔ 허용오차·`==`·Number() 세탁 금지(가격 추측 금지).
 */
export function leaderRefViolation(c, q) {
  // typeof 가드 — 둘 다 누락(undefined === undefined)을 통과로 접지 않는다.
  if (typeof q?.open === 'number' && c?.leader?.ref === q.open) return null
  return `주도주 L1 기준가 ≠ 당일 시가 (ref=${c?.leader?.ref} · open=${q?.open})`
}

// ---------------------------------------------------------------------------
// R6 포지션 술어
// ---------------------------------------------------------------------------

/** 단기 매매 몫 ∧ L1 키 — 재배치 L1 분기·중단 기준 감시가 이것만 본다. ⛔ `stopLossExempt` 와 합치지 마라. */
export function isLeaderL1Position(p) {
  return positionBucket(p) === 'satellite' && p?.strategy_key === LEADER_L1_KEY
}
