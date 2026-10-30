/**
 * 월간 트랙 — 유니버스 조달 · 팩터 스코어링 · 월경계 편성 (스펙 ③)
 *   docs/archive/WORK-2026-08-30-strategy-engine-03-monthly-track.md §5·§6·§7·§9·§10
 *
 * **두 단계로 갈린다 (5회차 · §7.2).**
 *   단계 A — **장후** `node --env-file=.env scripts/core-monthly.mjs` (이 파일의 CLI).
 *            마스터 조달 + 재무 수집(실측 34.6분) + 팩터 + 스냅샷 저장 + 아카이빙.
 *   단계 B — **장전** `build-plan.mjs` 가 `loadCoreSnapshot()` 으로 **읽기만** 한다 (KIS 0회).
 * 무거운 KIS 축이 장전에 있으면 데몬 자동 START(`AUTO_START_TIMES`)와 겹쳐 개장 직후 손절 감시 시세가
 * `EGW00201` 로 밀린다(리뷰 차단 B4). 나머지는 전부 순수 함수라 test-gate 가 잠근다.
 *
 * 설계 불변식:
 *  - **자기검증 없이는 편성하지 않는다** (§5.3). KIS 종목마스터는 REST 포털 밖이라 버전
 *    관리가 없다 — 포맷이 바뀌면 파싱은 조용히 성공하고 팩터 점수만 근거를 잃는다.
 *  - **결측 축은 0 으로 치환하지 않는다** (§6.1). 근거 없는 값이 순위를 왜곡한다.
 *  - **시세를 새로 조회하지 않는다** (§6.5 · ② §11-D-3). 모멘텀은 캔들 캐시만 쓰고,
 *    코어 노출액은 build-plan 이 계산한 `capitalPlan.coreReservedByHoldings` 를 읽는다.
 *  - 마스터 파일 다운로드는 KIS 도메인이 아니라 **limiter 예산을 쓰지 않는다** (§5.1).
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { inflateRawSync } from 'node:zlib'

import { CORE_REFRESH_MAX_ORDINAL, isTradingDay, kstParts, nextTradingDay, tradingDayOrdinalInMonth } from '../engine/calendar.mjs'
import { acquireBuildPlanLock } from '../engine/daemonPid.mjs'
import { httpTimeoutMs, timeoutMessage } from '../engine/httpTimeout.mjs'
import { archivePath, cachePath, logsPath } from '../engine/paths.mjs'
import { positionBucket, readJSON, REGIME_MULTIPLIER, statePath, writeJSON } from '../engine/state.mjs'
import { factorDocProblem, factorGenCmp } from '../engine/sync/decide.mjs'
import { candleFilePath } from './fetch-candles.mjs'
import { getFundamentals } from './financial-snapshot.mjs'
import { ensureLocalSeed } from './seed-strategies.mjs'

// ---------------------------------------------------------------------------
// 상수 (스펙에서 확정된 값 — 임의로 바꾸지 않는다)
// ---------------------------------------------------------------------------

/** §5.1 — KIS 종목마스터. REST 포털이 아닌 별 도메인이라 앱키가 필요 없다. */
export const MASTER_URL = 'https://new.real.download.dws.co.kr/common/master/kospi_code.mst.zip'

/** §2.3 — ③ 마감 시점 코어는 단일 로직이다. ④ 가 이 자리를 다전략으로 연다. */
export const CORE_STRATEGY_KEY = 'core-monthly-factor'

/** §6.2 — 팩터 스코어링 스키마 버전. 가중치·축이 바뀌면 올린다(아카이브 해석의 앵커). */
export const FACTOR_SET_VERSION = 1

/** §5.4 D-2 — 유니버스 초기값. KOSPI200 확장은 ④ 의 GUI 와 함께. */
export const UNIVERSE = 'KOSPI100'

/** §6.4 D-13 — 팩터 상위 N. */
export const TOP_N = 10

/** §6.2 — 5축 가중치 (합 1.0). */
export const FACTOR_WEIGHTS = Object.freeze({
  value: 0.2,
  profitability: 0.25,
  growth: 0.2,
  stability: 0.15,
  momentum: 0.2,
})

/** §6.1 — 모멘텀 축의 창. 약 3개월. */
export const MOMENTUM_LOOKBACK = 63

/** §5.5 — 이전 마스터 파일을 계속 써도 되는 나이 상한 (U-1 실측 후 확정). */
export const MASTER_MAX_AGE_MS = 15 * 24 * 60 * 60 * 1000

/** §4.4 — `MARKET_OPEN` 진입 창. 기준가는 **전일 종가**다. */
export const GAP_DOWN_PCT = 0.05
export const GAP_UP_PCT = 0.05

/** §4.5 — 코어 손절폭. 월 단위 보유가 목표라 일간의 -2.5~-4% 를 그대로 쓸 수 없다. */
export const CORE_STOP_LOSS_PCT = -8

/**
 * §6.6 — 채점 커버리지 fail-closed 임계 (B2 · ⚠️ money). **AND 조건이다.**
 *
 * 비율 0.70: percentile rank 는 **유니버스 안 순위**를 뜻한다. 30% 넘게 빠지면 "KOSPI100
 *   상위 10%" 라는 진술 자체가 거짓이 된다.
 * 절대 30: 비율만 두면 유니버스가 작아질 때 무의미해진다. `TOP_N = 10` 이 채점 집합의
 *   1/3 을 넘지 않게 하는 하한 — 그보다 작으면 "상위 N 선발" 이 아니라 "남은 것 전부" 다.
 */
export const COVERAGE_MIN_RATIO = 0.7
export const COVERAGE_MIN_SCORED = 30

export const masterZipPath = () => cachePath('master', 'kospi_code.mst.zip')
export const masterParsedPath = () => cachePath('master', 'kospi_code.parsed.json')
export const factorsLatestPath = () => cachePath('factors', 'latest.json')
export const rebalanceRequestPath = () => statePath('rebalance-request.json')

const monthKeyOf = (date = new Date()) => kstParts(date).isoDate.slice(0, 7)

const warn = (code, severity, message, at = new Date().toISOString()) => ({ code, severity, message, at })

// ---------------------------------------------------------------------------
// §5.1~5.3 마스터 파일 — 다운로드 · 파싱 · 자기검증
// ---------------------------------------------------------------------------

/**
 * zip 안의 **첫 엔트리**를 편다. 마스터 zip 은 항상 `kospi_code.mst` 하나뿐이다.
 *
 * 의존성을 늘리지 않으려고 local file header 만 읽는다(사다리 3번 — `node:zlib` 이 이미 있다).
 * 형식이 예상 밖이면 **던진다** — 조용히 빈 문자열을 돌려주면 자기검증이 "0 종목" 으로
 * 통과 실패하며 원인을 잃는다.
 */
export function unzipFirstEntry(zip) {
  if (!Buffer.isBuffer(zip) || zip.length < 30) throw new Error(`zip 이 너무 짧다 (${zip?.length ?? 0} bytes)`)
  if (zip.readUInt32LE(0) !== 0x04034b50) {
    throw new Error(`zip local file header 서명이 아니다 (0x${zip.readUInt32LE(0).toString(16)})`)
  }
  const method = zip.readUInt16LE(8)
  const csize = zip.readUInt32LE(18)
  const start = 30 + zip.readUInt16LE(26) + zip.readUInt16LE(28)
  const body = csize > 0 ? zip.subarray(start, start + csize) : zip.subarray(start)
  if (method === 0) return body
  if (method !== 8) throw new Error(`지원하지 않는 압축 방식 (method=${method})`)
  return inflateRawSync(body)
}

/**
 * §5.2 파싱 + §5.3 자기검증 (D-3 · fail-closed).
 *
 * ⚠️ **오프셋은 227 이다.** 공식 `kis_kospi_code_mst.py` 의 `row[-228:]` 는 파이썬이 줄
 * 끝의 `\n` 을 포함한 채 자르기 때문이고, 실데이터는 227자다(스펙 §5.2 본문도 그렇게 적었다).
 * 228 로 자르면 전 필드가 한 칸씩 밀려 **K100 이 0 건**으로 나온다(2026-08-31 실측).
 *
 * @returns 성공이면 파싱 결과, 자기검증 실패면 `null` (호출자가 fail-closed 를 실행한다)
 */
/** part2(행 끝 고정폭 블록) 길이 — 위 주석의 227. 섹터 지도(후보 DH)가 같은 값을 import 한다(사본 방지). */
export const MASTER_PART2_LEN = 227

export function parseMasterFile(buf, { sourceUrl = MASTER_URL, sourceMTime = null, warnings = [] } = {}) {
  const text = new TextDecoder('euc-kr').decode(buf)
  const rows = text.split(/\r?\n/).filter((l) => l.length > MASTER_PART2_LEN)
  const tickers = []
  let kospi100Count = 0
  let kospi50Count = 0
  let kospi200SectorCount = 0
  for (const row of rows) {
    const p2 = row.slice(-MASTER_PART2_LEN)
    const p1 = row.slice(0, row.length - MASTER_PART2_LEN)
    const ticker = p1.slice(0, 9).trim()
    const kospi100 = p2[19] === 'Y'
    const kospi50 = p2[20] === 'Y'
    const sector = p2[18]
    if (kospi100) kospi100Count += 1
    if (kospi50) kospi50Count += 1
    if (sector !== '0') kospi200SectorCount += 1
    tickers.push({
      ticker,
      standardCode: p1.slice(9, 21).trim(),
      name: p1.slice(21).trim(),
      kospi100,
      kospi50,
      kospi200Sector: sector,
    })
  }

  // D-3 자기검증. 포맷이 바뀌면 여기서 멈춘다 — 근거 없는 팩터 점수를 만드는 것보다 낫다.
  if (kospi100Count !== 100 || kospi50Count !== 50) {
    warnings.push(
      warn(
        'CORE_MASTER_STALE',
        'warn',
        `마스터 파일 자기검증 실패 (K100=${kospi100Count}, K50=${kospi50Count}) — 신규 코어 편성을 건너뛴다`,
      ),
    )
    return null
  }

  return {
    parsedAt: new Date().toISOString(),
    sourceUrl,
    sourceMTime,
    rowCount: rows.length,
    kospi100Count,
    kospi50Count,
    kospi200SectorCount,
    tickers,
  }
}

/**
 * §5.1 다운로드. **타임아웃 필수** — 새 아웃바운드 fetch 는 예외 없이 `httpTimeoutMs` 를 단다.
 * @returns `{ buf, lastModified }` · 실패 시 던진다
 */
export async function downloadMasterFile({ fetchImpl = fetch, url = MASTER_URL } = {}) {
  const timeoutMs = httpTimeoutMs('MASTER_DOWNLOAD_TIMEOUT_MS', 30_000)
  let res
  try {
    res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) })
  } catch (e) {
    throw new Error(`마스터 파일 다운로드 실패 (${url}): ${timeoutMessage(e, timeoutMs)}`)
  }
  if (!res?.ok) throw new Error(`마스터 파일 응답 이상 (${url}): HTTP ${res?.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length < 1024) throw new Error(`마스터 파일이 비정상적으로 작다 (${buf.length} bytes)`)
  return { buf, lastModified: res.headers?.get?.('last-modified') ?? null }
}

// ---------------------------------------------------------------------------
// §6 팩터 스코어링 — 순수 함수 (결정론 필수)
// ---------------------------------------------------------------------------

/** 최근 `lookback` 거래일 수익률(%). 봉이 모자라면 `null` — 지어내지 않는다. */
export function momentumPct(dailyCandles, lookback = MOMENTUM_LOOKBACK) {
  const rows = Array.isArray(dailyCandles) ? dailyCandles : []
  if (rows.length < lookback + 1) return null
  const last = Number(rows[rows.length - 1]?.close)
  const base = Number(rows[rows.length - 1 - lookback]?.close)
  if (!Number.isFinite(last) || !Number.isFinite(base) || base <= 0) return null
  return ((last - base) / base) * 100
}

/**
 * 결측을 숫자로 접지 않는다. **`Number(null)` 은 0 이다** — 그대로 쓰면 ROE 미공시 종목이
 * "ROE 0%" 로 순위에 들어가 근거 없는 점수를 받는다(§6.1 이 금지하는 바로 그 치환).
 */
const numOrNaN = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v))

/** 종목 1건의 5축 원값. 하나라도 결측이면 `null` (§6.1 — 유니버스에서 제외). */
export function factorAxes(fundamentals, dailyCandles) {
  const per = numOrNaN(fundamentals?.valuation?.per)
  const roe = numOrNaN(fundamentals?.profitability?.roe)
  const growth = numOrNaN(fundamentals?.profitability?.revenueGrowthPct)
  const debt = numOrNaN(fundamentals?.stability?.debtRatioPct)
  const mom = momentumPct(dailyCandles)
  // 역수 축은 분모가 양수일 때만 성립한다. per ≤ 0 (적자) · 부채비율 ≤ 0 은 순위를 뒤집는다.
  if (!(per > 0) || !Number.isFinite(roe) || !Number.isFinite(growth) || !(debt > 0) || !Number.isFinite(mom)) {
    return null
  }
  return { value: 1 / per, profitability: roe, growth, stability: 1 / debt, momentum: mom }
}

/**
 * §6.2 정규화(percentile rank) + 가중합 · §6.3 결정론.
 *
 * z-score 를 쓰지 않는 이유: 이상치 하나가 다른 축의 신호를 통째로 덮는다. percentile rank 는
 * 유니버스 안 순위만 반영해 결정론적이다.
 *
 * @param entries `[{ ticker, axes }]` — `axes` 가 null 인 원소는 호출자가 이미 걸렀다
 * @returns 점수 내림차순 · 동점은 **티커 오름차순** (tie-breaker · §6.3)
 */
export function computeFactorScores(entries) {
  const rows = (entries ?? []).filter((e) => e?.axes && /^\d{6}$/.test(String(e.ticker ?? '')))
  const n = rows.length
  if (n === 0) return []

  const axisNames = Object.keys(FACTOR_WEIGHTS)
  const rankByAxis = {}
  for (const axis of axisNames) {
    // 오름차순 정렬 후 위치가 곧 percentile — 값이 클수록 좋은 축으로 통일돼 있다(§6.1 표).
    // 동점은 티커 오름차순으로 갈라 같은 입력이 항상 같은 순위를 낸다.
    const sorted = [...rows].sort((a, b) => a.axes[axis] - b.axes[axis] || (a.ticker < b.ticker ? -1 : 1))
    const m = new Map()
    sorted.forEach((r, i) => m.set(r.ticker, n === 1 ? 1 : i / (n - 1)))
    rankByAxis[axis] = m
  }

  const scored = rows.map((r) => {
    const ranks = {}
    let score = 0
    for (const axis of axisNames) {
      const pr = rankByAxis[axis].get(r.ticker)
      ranks[axis] = Number(pr.toFixed(6))
      score += FACTOR_WEIGHTS[axis] * pr
    }
    // 부동소수 오차 대비 — 저장 시 소수점 6자리 (§6.3).
    return { ticker: r.ticker, name: r.name ?? null, factorScore: Number(score.toFixed(6)), ranks }
  })

  scored.sort((a, b) => b.factorScore - a.factorScore || (a.ticker < b.ticker ? -1 : 1))
  return scored.map((s, i) => ({ ...s, factorRank: i + 1 }))
}

// ---------------------------------------------------------------------------
// §9.3 월중 배율 축소 대상 선정 — 순수 함수
// ---------------------------------------------------------------------------

/**
 * 코어 노출이 상한을 넘었을 때 **어느 종목부터 정리하는가** (§9.3 · D-9).
 *
 * 팩터 **하위 순** — 상위 순으로 편성한 논리와 대칭이다. 손실 큰 순은 손절(-8%)과 이중
 * 매도가 되고, 균등 비례는 전 종목에 주문이 나가 회전율을 올린다(둘 다 §9.3 에서 기각).
 *
 * **`factorRank` 를 모르는 포지션이 가장 먼저다.** 이번 달 상위 N 에 없다는 뜻이고, 그것이
 * 곧 "팩터 최하위" 다 — 모르는 것을 상위로 접으면 신호가 강한 종목이 먼저 팔린다.
 *
 * ⚠️ **이 함수는 대상만 고른다. 주문을 내지 않는다** — 데몬 배선은 ③ 범위 밖이다(보고 참조).
 */
export function selectShrinkTargets(corePositions, { exposureKRW, capKRW }) {
  if (!Number.isFinite(exposureKRW) || !Number.isFinite(capKRW)) return []
  let over = exposureKRW - capKRW
  if (!(over > 0)) return []
  const ordered = [...(corePositions ?? [])].sort((a, b) => {
    const ra = Number.isFinite(a?.factorRank) ? a.factorRank : Infinity
    const rb = Number.isFinite(b?.factorRank) ? b.factorRank : Infinity
    if (ra !== rb) return rb - ra // 순위 숫자가 클수록(=하위일수록) 먼저
    return String(a?.ticker) < String(b?.ticker) ? -1 : 1
  })
  const targets = []
  for (const p of ordered) {
    if (!(over > 0)) break
    const value = (Number(p?.qty) || 0) * (Number(p?.lastPrice) || 0)
    if (!(value > 0)) continue
    targets.push(p)
    over -= value
  }
  return targets
}

// ---------------------------------------------------------------------------
// 후보 Y-2 — 월간 보유 국면 배율 축소 판정 (③ §9 · docs/archive/WORK-2026-10-13-y2-monthly-shrink-sell.md R1)
//   판정은 장후 재배치(`rollover-lines`) 1곳에서만 부른다 — ⛔ 데몬 tick 으로 옮기지 마라(P5).
// ---------------------------------------------------------------------------

/** 발동 밴드 — 노출이 상한의 이 배수를 넘을 때만 판다(Q3 (A)). 정리 목표는 밴드가 아니라 상한이다. */
export const SHRINK_TRIGGER_RATIO = 1.2

/** 지속 조건 — 배율 <1 국면이 이만큼 **거래일** 연속이어야 판다(Q6 (A)). 하루짜리 국면에 반응하지 않는다. */
export const SHRINK_STREAK_DAYS = 3

/**
 * 배율 <1 국면이 `n` 거래일 연속인가 (R1-10 · 순수 함수 — 판독은 `readStage1(date)` 주입).
 *
 * 원천은 `premarket-stage1-<날짜>.json` 의 `regime` 이다(계획 파일은 2단계가 완주한 날만 있어 이력으로 불완전 · H2).
 * 새 날짜부터 보고 **첫 결론에서 멈춘다** — 알려진 정상 국면이 연속을 끊으면 더 오래된 날의 미지는 결과를 바꾸지 못한다.
 * ⛔ 거래일은 `isTradingDay` 로 센다(달력일 n일은 주말·연휴를 끼면 거짓 연속이다 · 휴장일 표 사본 금지).
 * ⛔ 유효성은 `Object.hasOwn(REGIME_MULTIPLIER, regime)` — `regimeMultiplierFor` 는 모르는 문자열을 0.5 로 접어
 *    **손상이 축소(매도)를 켠다**(H8).
 *
 * @returns `{ status:'UNKNOWN', missing, days }` · `{ status:'OK', persistent:false, brokenAt, days }` · `{ status:'OK', persistent:true, days:n }`
 *          (`days` = 끊기거나 미지가 나기 전까지 센 배율 <1 연속 거래일 수)
 */
export function regimeShrinkStreak({ today, planRegime, n, readStage1 }) {
  if (typeof today !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(today) || !Number.isInteger(n) || n < 1) {
    return { status: 'UNKNOWN', missing: null, days: 0 }
  }
  const [y, m, d] = today.split('-').map(Number)
  let days = 0
  // 60일 상한 — 넘으면 HOLIDAYS 가 오염됐다는 뜻이다. 미지로 접는다(= 팔지 않는다).
  for (let back = 0; days < n; back++) {
    if (back > 60) return { status: 'UNKNOWN', missing: null, days }
    // UTC 자정 = KST 09:00 이라 같은 날짜다(`nextTradingDay` 와 같은 규약).
    const date = new Date(Date.UTC(y, m - 1, d - back))
    if (!isTradingDay(date)) continue
    const iso = kstParts(date).isoDate
    let doc
    try {
      doc = readStage1(iso)
    } catch {
      doc = null
    }
    const valid =
      doc !== null &&
      typeof doc === 'object' &&
      doc.asOfDate === iso &&
      typeof doc.regime === 'string' &&
      Object.hasOwn(REGIME_MULTIPLIER, doc.regime)
    if (!valid) return { status: 'UNKNOWN', missing: iso, days }
    // 1단계 뒤 국면을 손으로 다시 판정한 날 — 어느 쪽이 맞는지 모른다.
    if (iso === today && doc.regime !== planRegime) return { status: 'UNKNOWN', missing: iso, days }
    if (REGIME_MULTIPLIER[doc.regime] >= 1) return { status: 'OK', persistent: false, brokenAt: iso, days }
    days++
  }
  return { status: 'OK', persistent: true, days: n }
}

/**
 * 월간 보유 축소 판정 (R1 · 순수 함수). 순서대로 첫 결론을 반환한다 — **순서가 규칙의 일부다.**
 *
 * - 모르면 팔지 않는다: 계획(`NO_PLAN`) · 비중 설정(`unsetFallback` → `OFF`) · 시세(`UNKNOWN_PRICE`) · 국면 이력(`HISTORY_UNKNOWN`).
 * - ⛔ 지속 판정(9)을 밴드 판정(8) 앞으로 옮기지 마라 — 이력 미지 경보(exit 2)가 DOWNTREND 날마다 헛경보가 된다.
 * - 정리 목표는 `capKRW` 다(밴드 아님 · Q3 (A)). 다이얼 0% 면 상한 0 → 전량(Q5 (A)).
 * - 순위는 **메모리 사본에만** 싣고, `targets` 는 입력 포지션 객체 그대로 돌려준다(⛔ 포지션 `factorRank` 덮어쓰기).
 */
export function coreShrinkPlan({ positions, capitalPlan, snap, streak }) {
  const m = capitalPlan?.regimeMultiplier
  const capKRW = capitalPlan?.coreExposureCapKRW
  if (
    capitalPlan === null ||
    typeof capitalPlan !== 'object' ||
    !Number.isFinite(m) ||
    m < 0 ||
    m > 1 ||
    !Number.isFinite(capKRW) ||
    capKRW < 0
  ) {
    return { status: 'NO_PLAN', targets: [] }
  }
  // 가격 상승으로 노출이 상한을 넘은 것은 축소 사유가 아니다 — 배율이 줄어든 날만 판다.
  if (m >= 1) return { status: 'OFF', targets: [], capKRW }
  if (capitalPlan.unsetFallback === true) return { status: 'OFF', targets: [], capKRW }

  // 이미 eodExit(손절 STOP_BELOW_CLOSE·CA 탈락 등)이 걸린 보유는 내일 시가에 나가므로 노출에서도 대상에서도 뺀다.
  const pool = (positions ?? []).filter((p) => positionBucket(p) === 'core' && !p.eodExit && p.qty > 0)
  if (pool.length === 0) return { status: 'NONE', targets: [], capKRW }

  // 운영규칙 1 — 시세를 추측하지 않는다. lastPriceAt 신선도로 판정을 바꾸지 않는다(BR).
  const unknown = pool.filter((p) => !(Number.isFinite(p.lastPrice) && p.lastPrice > 0)).map((p) => p.ticker)
  if (unknown.length) return { status: 'UNKNOWN_PRICE', targets: [], capKRW, tickers: unknown }

  const exposureKRW = pool.reduce((s, p) => s + p.qty * p.lastPrice, 0)
  if (exposureKRW <= capKRW * SHRINK_TRIGGER_RATIO) return { status: 'UNDER_BAND', targets: [], exposureKRW, capKRW }

  if (streak?.status === 'UNKNOWN') return { status: 'HISTORY_UNKNOWN', targets: [], exposureKRW, capKRW, streak }
  if (streak?.persistent !== true) return { status: 'NOT_PERSISTENT', targets: [], exposureKRW, capKRW, streak }

  // R1-11 — 스냅샷이 유효하면 그 순위(없으면 null = 맨 먼저) · 모르면 진입 시 embed 값.
  const snapOk = factorDocProblem(snap) === null && Array.isArray(snap.scored)
  const snapRank = snapOk ? new Map(snap.scored.map((s) => [String(s?.ticker), s?.factorRank])) : null
  const rankOf = (p) => {
    const r = snapRank ? snapRank.get(String(p.ticker)) : p.factorRank
    return Number.isInteger(r) ? r : null
  }
  const ranked = pool.map((p) => ({ ...p, factorRank: rankOf(p) }))
  const targets = selectShrinkTargets(ranked, { exposureKRW, capKRW }).map((c) => pool[ranked.indexOf(c)])
  return { status: 'RESERVE', targets, exposureKRW, capKRW }
}

// ---------------------------------------------------------------------------
// §9.2 계측 로그 — 왕복 상한 없이 배율을 켰으므로(D-9) 실측이 유일한 판단 근거다
// ---------------------------------------------------------------------------

/** `logs/monthly-track/YYYY-MM.json` 에 배율 전환·매매를 누적한다. 실패는 삼킨다(부수 효과). */
export function appendMonthlyTrackLog(entry, { now = new Date() } = {}) {
  const monthKey = monthKeyOf(now)
  const file = logsPath('monthly-track', `${monthKey}.json`)
  try {
    const prev = readJSON(file) ?? { monthKey, multiplierTransitions: [], trades: [], cumulativeVolumeKRW: 0 }
    if (entry?.kind === 'transition') {
      const last = prev.multiplierTransitions.at(-1)
      // 같은 배율이 이어지면 기록하지 않는다 — 매일 같은 줄이 쌓이면 전환 횟수가 거짓이 된다.
      if (last && last.to === entry.to) return prev
      prev.multiplierTransitions.push({ at: now.toISOString(), from: last?.to ?? null, to: entry.to, regime: entry.regime })
    } else if (entry?.kind === 'trade') {
      prev.trades.push({ at: now.toISOString(), ...entry.trade })
      prev.cumulativeVolumeKRW += Number(entry.trade?.krw) || 0
    } else {
      return prev
    }
    writeJSON(file, prev)
    return prev
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// §10 아카이빙 — 저장 실패가 계획 편성을 막지 않는다 (§10.2)
// ---------------------------------------------------------------------------

/** `writeJSON` 과 같은 tmp → rename. 바이너리(zip)라 별도 경로가 필요하다. */
function copyAtomic(src, dest) {
  mkdirSync(dirname(dest), { recursive: true })
  const tmp = `${dest}.tmp`
  copyFileSync(src, tmp)
  renameSync(tmp, dest)
}

/**
 * §10.1 — 마스터 원본 · 팩터 스냅샷 · 유니버스 종목의 재무 스냅샷을 월별로 보존한다.
 * 이미 있는 파일은 덮어쓰지 않는다(그 달의 "그 시점" 값이 백테스트의 앵커다).
 * @returns 실패 사유 문자열 (성공이면 null)
 */
export function archiveMonthly({ monthKey, factors, universeTickers }) {
  try {
    const zip = masterZipPath()
    const zipDest = archivePath('master', `${monthKey}.mst.zip`)
    if (existsSync(zip) && !existsSync(zipDest)) copyAtomic(zip, zipDest)

    const factorsDest = archivePath('factors', `${monthKey}.json`)
    if (!existsSync(factorsDest)) writeJSON(factorsDest, factors)

    for (const t of universeTickers ?? []) {
      const src = cachePath('fundamentals-raw', `${t}.json`)
      const dest = archivePath('fundamentals-raw', monthKey, `${t}.json`)
      if (existsSync(src) && !existsSync(dest)) copyAtomic(src, dest)
    }
    return null
  } catch (e) {
    return e.message
  }
}

// ---------------------------------------------------------------------------
// §7.2 월경계 트리거 — 단계 A(장후 편성) / 단계 B(장전 소비)
//
// ★ **5회차에 시간대가 갈렸다 (B4).** 재무 수집 실측이 34.6분이라 장전 1단계(`STAGE_TIMES[0]`) 시작이면
//   자동 START(`AUTO_START_TIMES`)를 넘겨서야 끝난다 — 데몬과 겹쳐 KIS 예산 0.8건/초를 갈라 쓰고, 넘친
//   쪽이 데몬 시세면 `EGW00201` → **개장 직후 손절 판정이 조용히 유실된다.**
//   무거운 KIS 축을 장후로 옮기면 겹치는 창이 **구조적으로 존재하지 않는다.**
//   팩터 스냅샷은 월 단위 산출물이라 전날 저녁 값과 당일 아침 값이 같다.
// ---------------------------------------------------------------------------

/** §7.4-4 (P4) — 이 나이를 넘긴 요청은 소비하지 않는다. */
export const REBALANCE_REQUEST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

/**
 * §7.4 강제 리밸런싱 요청 소비. **확인 즉시 삭제**한다 (후속 실패와 무관 · C7).
 *
 * ⚠️ **나이 상한이 있다 (P4 · 5회차).** `DOWNTREND` 가 몇 주 이어지면 요청 파일이 그대로
 * 남아 **3주 전 요청이 예고 없이 발동**한다. `requestedAt` 이 없거나 파싱 불가여도 같은
 * 처리다 — 나이를 모르는 요청을 발동시키지 않는다(삭제만 하고 false).
 */
export function consumeRebalanceRequest({ now = new Date(), log = () => {} } = {}) {
  const file = rebalanceRequestPath()
  let req
  try {
    req = readJSON(file)
  } catch {
    req = null // 손상된 요청 파일은 없는 것으로 본다 — 편성을 막을 이유가 아니다
  }
  if (req?.triggerNextBuildPlan !== true) return false

  const requestedAt = Date.parse(req.requestedAt ?? '')
  const ageMs = Number.isFinite(requestedAt) ? now.getTime() - requestedAt : null
  const expired = ageMs === null || ageMs > REBALANCE_REQUEST_MAX_AGE_MS
  try {
    // build-plan pid lock 보호 안이라 이중 소비 경쟁이 없다(§7.4-3).
    // **확인 즉시 지운다** — 뒤 절차가 실패해도 재소비되지 않는다.
    unlinkSync(file)
  } catch {
    /* 이미 사라졌다 — 소비 사실은 아래 warning 이 남긴다 */
  }
  if (expired) {
    log(`강제 리밸런싱 요청을 폐기했다 (requestedAt=${req.requestedAt ?? '없음'}) — 나이 상한 7일 초과·불명`)
    return false
  }
  return true
}

/** 이전 마스터 파일이 아직 쓸 만한가 (§5.5 축 A 경로 (a)). */
function previousMasterAge() {
  try {
    return Date.now() - statSync(masterZipPath()).mtimeMs
  } catch {
    return null
  }
}

/** 손상된 스냅샷 하나가 그날 편성 전체를 죽이지 않게 한다 — 표시·소비용 파일이다. */
function readFactorSnapshot() {
  try {
    return readJSON(factorsLatestPath())
  } catch {
    return null
  }
}

/**
 * §7.2.A **단계 A — 장후 코어 스냅샷 편성.** 무거운 KIS 축(마스터 + 재무 34.6분 + 팩터)이
 * 전부 여기 있다. 진입점은 이 파일의 CLI(`node scripts/core-monthly.mjs`)다.
 *
 * **pid lock 은 호출자가 잡는다** (절차 1 · §0.4) — 락을 두 곳에서 잡으면 소유자가 갈린다.
 * 긴 구간에서는 넘겨받은 `touch()` 를 부른다(§0.4.1 · 60초 throttle).
 *
 * **`monthKey` 는 `N`(다음 거래일) 기준이다** — 7/31 장후에 만든 스냅샷의 monthKey 는
 * `2026-08` 이고 `coreScoring.asOfDate` 는 실행일(7-31)이다. 둘이 다른 것이 정상이다.
 *
 * @returns `{ due, ok, monthKey, coreScoring, top, warnings, forcedRebalance }`
 */
export async function maybeMonthlyCoreRefresh({
  now = new Date(),
  fetchImpl = fetch,
  fundamentalsOf = getFundamentals,
  candlesOf = (t) => readJSON(candleFilePath(t)),
  touch = () => {},
  log = () => {},
} = {}) {
  const warnings = []
  const target = nextTradingDay(now)
  const monthKey = monthKeyOf(target)
  const ordinal = tradingDayOrdinalInMonth(target)

  // 절차 2 — 강제 리밸런싱 요청 소비. 삭제와 표기가 같은 자리다(C7).
  const forcedRebalance = consumeRebalanceRequest({ now, log })
  const failed = () => ({ due: true, ok: false, monthKey, coreScoring: null, top: [], warnings, forcedRebalance })

  // 절차 3 — 발동 조건 (§7.2.A). 전부 파일·달력만 읽어 결정론적이다.
  //  (A1) 그 달 마지막 거래일 장후에는 N 이 다음 달 ordinal 1 이고 스냅샷은 이번 달이라
  //       자동으로 불일치가 된다 — `isLastTradingDayOfMonth` 같은 새 개념이 필요 없다.
  //  (A2) 실패해서 스냅샷이 안 생기면 다음 장후에도 불일치라 ordinal 2~5 동안 계속 발동한다.
  //  (멱등) 스냅샷이 한 번 만들어지면 monthKey 가 일치해 더 이상 발동하지 않는다.
  const latest = readFactorSnapshot()
  const due = forcedRebalance || (ordinal <= CORE_REFRESH_MAX_ORDINAL && latest?.monthKey !== monthKey)
  if (!due) {
    log(
      `발동 조건 미충족 — 다음 거래일 ${kstParts(target).isoDate}(${monthKey} ${ordinal}번째) · ` +
        `스냅샷 ${latest?.monthKey ?? '없음'}`,
    )
    // `coreScoring` 은 null 이다 — 단계 A 의 소비자(CLI)는 due·ok·warnings·monthKey 만 본다.
    // 스냅샷을 읽는 것은 단계 B(`loadCoreSnapshot`)의 몫이다(5회차 분리).
    return { due: false, ok: false, monthKey, coreScoring: null, top: [], warnings, forcedRebalance }
  }
  if (forcedRebalance) {
    warnings.push(warn('CORE_FORCED_REBALANCE', 'info', '사용자 강제 리밸런싱 요청을 소비했다 — 월경계 트리거로 취급한다'))
  }
  log(
    `편성 시작 — 대상 달 ${monthKey} (다음 거래일 ${kstParts(target).isoDate} · ${ordinal}번째)` +
      `${forcedRebalance ? ' · 강제 리밸런싱' : ''}`,
  )

  // 절차 4 — 마스터 파일 조달 (§5.1~5.3). 실패는 §5.5 축 A 의 두 경로로 갈린다.
  let parsed = null
  try {
    const { buf, lastModified } = await downloadMasterFile({ fetchImpl })
    parsed = parseMasterFile(unzipFirstEntry(buf), { sourceMTime: lastModified, warnings })
    // ★ **자기검증을 통과한 파일만 캐시를 덮는다.** 먼저 덮으면 포맷이 바뀐 날 §5.5 경로 (a)
    //   ("이전 파일로 계속 편성")가 영원히 불가능해진다 — 이전 좋은 파일을 우리가 지운다.
    if (parsed) {
      mkdirSync(dirname(masterZipPath()), { recursive: true })
      const tmp = `${masterZipPath()}.tmp`
      writeFileSync(tmp, buf, { mode: 0o600 })
      renameSync(tmp, masterZipPath())
      writeJSON(masterParsedPath(), parsed)
    }
  } catch (e) {
    log(`마스터 파일 조달 실패: ${e.message}`)
    warnings.push(warn('CORE_MASTER_STALE', 'warn', `마스터 파일 조달 실패 — ${e.message}`))
  }
  touch() // 다운로드 30초 + 파싱. 락 나이를 여기서 한 번 끊는다(§0.4.1 지점 2)

  if (!parsed) {
    // 경로 (a) — 이전 파일이 15일 이내면 그것으로 계속 편성한다.
    const age = previousMasterAge()
    if (age !== null && age <= MASTER_MAX_AGE_MS) {
      try {
        // 이전 파일도 자기검증을 다시 통과해야 한다 — 검증 실패는 warnings 를 두 번 쌓지
        // 않도록 별 배열로 받아 버린다(원인은 이미 위에서 기록됐다).
        parsed = parseMasterFile(unzipFirstEntry(readFileSync(masterZipPath())), { sourceMTime: null, warnings: [] })
      } catch {
        parsed = null
      }
    }
    if (!parsed) {
      // 경로 (b) — 신규 편성 없이 리턴. `block` 은 **알림 축**이지 apply-plan 게이트가 아니다(§4.3 C6).
      warnings.push(
        warn('CORE_MASTER_STALE', 'block', `유니버스를 조달하지 못해 이번 사이클의 신규 코어 편성을 건너뛴다 (${monthKey})`),
      )
      return failed()
    }
    log('마스터 파일 이전 스냅샷으로 편성을 계속한다 (15일 이내)')
  }

  // 절차 5 — 유니버스 선정 (§5.4).
  //
  // ⚠️ **6자리 숫자가 아닌 단축코드는 뺀다.** KOSPI100 에 실제로 영숫자 코드가 섞여 있다
  // (2026-08-31 실측: `0126Z0` 삼성에피스홀딩스). 이 코드는 `getFundamentals`·`getPrice`·
  // `apply-plan` 이 전부 `/^\d{6}$/` 로 거부하므로 **이 시스템이 매매할 수 없는 종목**이다 —
  // 여기서 빼지 않으면 매달 재무 수집이 던지고 계획이 통째로 거부된다.
  // 자기검증(K100===100)은 **파싱**의 계약이고, 아래 `universe.length` 는 **매매 가능한**
  // 유니버스라 둘이 달라질 수 있다.
  const universe = parsed.tickers.filter((t) => t.kospi100 && /^\d{6}$/.test(t.ticker))
  const dropped = parsed.kospi100Count - universe.length
  log(
    `${UNIVERSE} ${universe.length}종목${dropped ? ` (영숫자 단축코드 ${dropped}건 제외)` : ''} · ` +
      '재무 스냅샷 확보 시작 (캐시 미스만 KIS 6건/종목)',
  )

  // 절차 6~7 — 재무 확보 + 팩터 축. 개별 실패는 그 종목만 제외한다(§6.1).
  const entries = []
  for (const t of universe) {
    let f
    try {
      f = await fundamentalsOf(t.ticker)
    } catch {
      f = null
    }
    // ★ **매 종목 직후 touch** (§0.4.1 지점 1 · 필수). 종목당 21.0초라 여기가 유일한
    //   장구간이다 — 갱신이 없으면 정상 실행이 스스로를 stale 로 만든다(B5).
    touch()
    if (!f || f.incomplete) continue
    let candles = null
    try {
      candles = candlesOf(t.ticker)?.periods?.D ?? null
    } catch {
      candles = null
    }
    const axes = factorAxes(f, candles)
    if (!axes) continue
    entries.push({ ticker: t.ticker, name: t.name, axes })
  }

  const scored = computeFactorScores(entries)

  // 절차 8 — 채점 커버리지 fail-closed (§6.6 · B2 · ⚠️ money).
  //
  // ★ **`universeSize` 와 `scoredCount` 는 다른 값이다.** 전에는 99 만 기록하면서 실제로는
  //   3종목을 채점했고, 계획·아카이브·apply-plan 이 전부 "99종목에서 뽑았다" 고 말했다 —
  //   증거 위조다. 원천이 대량으로 비면 percentile 이 "상위 10%" 를 뜻하지 않는다.
  const scoredCount = scored.length
  const universeSize = universe.length
  const ratio = universeSize > 0 ? scoredCount / universeSize : 0
  if (!(ratio >= COVERAGE_MIN_RATIO) || scoredCount < COVERAGE_MIN_SCORED) {
    warnings.push(
      warn(
        'CORE_FACTOR_STALE',
        'block',
        `채점 커버리지 미달 — 유효 ${scoredCount}/${universeSize}종목 (${ratio.toFixed(3)}) · ` +
          `임계 ${COVERAGE_MIN_RATIO} 이상 AND ${COVERAGE_MIN_SCORED}종목 이상. 이번 달 코어 편성 0건 (${monthKey})`,
      ),
    )
    // 스냅샷을 쓰지 않는다(이전 달 것이 그대로 남는다) · 아카이빙도 하지 않는다 —
    // 부실한 달의 스냅샷을 미래 백테스트가 사실로 읽으면 안 된다(§6.6-4 · §10.1).
    log(`채점 커버리지 미달 ${scoredCount}/${universeSize} — 스냅샷·아카이브를 갱신하지 않는다`)
    return failed()
  }

  // 절차 9 — 상위 N + 원자적 저장 (`writeJSON` 이 tmp → rename).
  const top = scored.slice(0, TOP_N)
  log(`팩터 계산 완료 — 유효 ${scoredCount}/${universeSize}종목 · 상위 ${top.length}종목`)

  const coreScoring = {
    asOfDate: kstParts(now).isoDate, // 스코어를 **확정한 날** (실행일 · §4.1)
    universe: UNIVERSE,
    universeSize,
    scoredCount,
    factorSetVersion: FACTOR_SET_VERSION,
    topN: TOP_N,
    monthKey,
  }
  const snapshot = { monthKey, coreScoring, weights: FACTOR_WEIGHTS, scored: top, forcedRebalance, consumedOnDate: null }
  writeJSON(factorsLatestPath(), snapshot)

  // 절차 10 — 아카이빙. 실패해도 편성은 계속한다(§10.2).
  const archiveErr = archiveMonthly({ monthKey, factors: snapshot, universeTickers: universe.map((t) => t.ticker) })
  if (archiveErr) {
    warnings.push(warn('CORE_MASTER_STALE', 'warn', `월별 아카이빙 실패 (${monthKey}) — ${archiveErr}`))
  }
  touch() // §0.4.1 지점 3

  return { due: true, ok: true, monthKey, coreScoring, top, warnings, forcedRebalance }
}

/**
 * §7.2.B **단계 B — 장전 스냅샷 소비.** `build-plan.mjs` 가 부른다.
 *
 * **KIS 호출 0회 · 파일 읽기 몇 건 (µs~ms).** 데몬 START(`AUTO_START_TIMES`)와 겹칠 시간 축이 없다.
 *
 * 분기 (§7.2.B):
 *   (a) 없음·달 불일치 → 코어 0건 + `CORE_FACTOR_STALE`(재시도 창 안이면 warn · 밖이면 block)
 *   (b) 일치 · 미소비 또는 오늘 소비 · **재시도 창 안(ordinal 1~5)** → 코어 편성
 *       (같은 날 재실행은 같은 결과 — 멱등). 창 밖이면 코어 0건 + `CORE_FACTOR_STALE` block
 *   (c) 일치 · 어제 이전 소비 → 코어 0건 · warning 없음  ← **월중 정상 경로**
 *
 * @returns `{ coreScoring, top, warnings, forcedRebalance }` — **읽기 전용이다.**
 *          소비 표기(`consumedOnDate`)는 여기서 찍지 않는다 — `markSnapshotConsumed` 를
 *          `apply-plan` 이 검증 통과 뒤에 부른다(§7.3.2).
 */
export function loadCoreSnapshot({ now = new Date() } = {}) {
  const warnings = []
  const monthKey = monthKeyOf(now)
  const today = kstParts(now).isoDate
  const empty = { coreScoring: null, top: [], warnings, forcedRebalance: false }

  // 재시도 창 판정의 **소유자는 여기 하나다** — 아래 두 분기가 같은 값을 쓴다.
  const ordinal = tradingDayOrdinalInMonth(now)
  const inRetryWindow = ordinal >= 1 && ordinal <= CORE_REFRESH_MAX_ORDINAL

  const snap = readFactorSnapshot()
  if (!snap || snap.monthKey !== monthKey) {
    // 재시도 창(1~5번째 거래일) 안이면 아직 회복 가능하다 — 창을 넘기면 그 달은 코어 없이
    // 지나가므로 알림·배너가 뜨는 `block` 으로 올린다(§4.3 · §7.5).
    const severity = inRetryWindow ? 'warn' : 'block'
    warnings.push(
      warn(
        'CORE_FACTOR_STALE',
        severity,
        `팩터 스냅샷이 이번 달(${monthKey}) 것이 아니다 (${snap?.monthKey ?? '없음'}) — 코어 편성 0건` +
          (severity === 'block' ? ` · 재시도 창(${CORE_REFRESH_MAX_ORDINAL}거래일)을 넘겼다` : ''),
      ),
    )
    return empty
  }

  const consumed = snap.consumedOnDate ?? null
  if (consumed !== null && consumed !== today) return empty // (c) 월중 정상 — 조용하다

  // 강제 리밸런싱은 **월중 어느 날이든** 허용된다 (§7.4 · apply-plan 규칙 1 과 같은 조건).
  // 아래 재시도 창 게이트보다 먼저 읽어야 한다 — 뒤에 두면 사용자가 월중에 요청한 재편성이
  // 그 다음 날 아침 소비되지 못해 §7.4 경로가 통째로 죽는다.
  const forcedRebalance = snap.forcedRebalance === true

  // ⚠️ **재시도 창은 일치 경로에도 적용된다** (§7.2.B 3-(b) · 리뷰 2회차 차단).
  //
  //   1~5거래일이 전부 DOWNTREND(또는 빈 슬롯 0 · 활성 전략 없음)면 `consumedOnDate` 가
  //   찍히지 않는다. 그 상태로 창을 넘긴 뒤 국면이 풀리면 build-plan 이 코어 후보를 담고
  //   **`apply-plan` 규칙 1(ordinal > 5)이 계획 전체를 거부한다** — 그날 새틀라이트 편성까지
  //   함께 잃는다(`apply-plan.mjs` 가 "안전 축 초과 반응" 으로 금지한 바로 그 상태다).
  //   여기서 0건으로 끝내면 새틀라이트는 정상 편성된다.
  //
  //   severity 는 `block` 이다 — §4.3 격상 조건 ㈏("재시도 창을 넘겨 그 달 코어 편성이
  //   확정 실패")가 정확히 이 상태다. 조용히 0건으로 끝내면 **코어 예산(자산의 40%)이 그
  //   달 내내 노는 것을 아무도 모른다.** 회복 경로는 강제 리밸런싱(§7.4)이고, 그것을
  //   사용자에게 알리는 유일한 신호가 이 warning 이다.
  if (!inRetryWindow && !forcedRebalance) {
    warnings.push(
      warn(
        'CORE_FACTOR_STALE',
        'block',
        `이번 달(${monthKey}) 팩터 스냅샷이 아직 미소비인데 재시도 창(${CORE_REFRESH_MAX_ORDINAL}거래일)을 ` +
          `넘겼다 (${ordinal}번째 거래일) — 그 달 코어 편성 확정 실패. 되살리려면 강제 리밸런싱(§7.4)이 필요하다`,
      ),
    )
    return empty
  }

  if (forcedRebalance) {
    warnings.push(warn('CORE_FORCED_REBALANCE', 'info', '강제 리밸런싱으로 편성된 스냅샷을 소비한다 (§7.4)'))
  }
  return { coreScoring: snap.coreScoring ?? null, top: snap.scored ?? [], warnings, forcedRebalance }
}

/**
 * §7.3.2 — 스냅샷에 **소비 표기**를 찍는다. **소유자는 `apply-plan` 하나다.**
 *
 * ★ **build-plan 이 찍으면 안 된다** (리뷰 2회차 · 기획자 판정). 편성 시점에 찍으면
 *   apply-plan 이 그 계획을 **코어와 무관한 사유**(장전 갭 · 시세 조회 실패 · 현금 부족 —
 *   전부 정상 운영에서 난다)로 거부했을 때 소비가 **되돌아오지 않는다.** 다음 날은
 *   §7.2.B (c) 로 떨어져 코어 0건 · warning 0건이라 그 달 코어(자산의 40%)가 **조용히**
 *   빠진다. 그래서 표기는 계획이 **승인된 뒤**에만 일어난다.
 *
 * 원자적 쓰기(`writeJSON` 의 tmp → rename)이고, 스냅샷 전체를 다시 쓴다.
 * @returns 실패 사유 문자열 (성공이면 null)
 */
export function markSnapshotConsumed(asOfDate) {
  try {
    const snap = readFactorSnapshot()
    if (!snap) return '팩터 스냅샷이 없다'
    writeJSON(factorsLatestPath(), { ...snap, consumedOnDate: asOfDate })
    return null
  } catch (e) {
    return e.message
  }
}

// ---------------------------------------------------------------------------
// 후보 CA — 월간 보유 리밸런싱 탈락 판정 (③ §4.5 ㈎) · 순수 함수
// ---------------------------------------------------------------------------

/**
 * 포지션 세대 `{ monthKey, asOfDate }` — 형식이 맞으면 그 둘만 담은 새 객체, 아니면 `null`.
 * 데몬이 진입 시 계획 `coreScoring` 에서 심고(`newPos.coreGen`) 탈락 판정이 같은 함수로 읽는다 —
 * 쓰는 쪽과 읽는 쪽의 형식 정의가 한 벌이어야 "심었는데 UNKNOWN" 이 생기지 않는다.
 * ⛔ 지어내지 않는다 — 형식 위반은 `null`(코어면 탈락 판정이 `UNKNOWN` 으로 시끄럽게 남는다).
 */
export function coreGenOf(g) {
  if (!g || typeof g !== 'object') return null
  const { monthKey, asOfDate } = g
  if (typeof monthKey !== 'string' || !/^\d{4}-\d{2}$/.test(monthKey)) return null
  if (typeof asOfDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) return null
  return { monthKey, asOfDate }
}

/**
 * 월간 보유 종목이 새 팩터 스냅샷에서 탈락했는가 (후보 CA R1). `'OUT' | 'KEEP' | 'UNKNOWN'`.
 * 재배치(`rollover-lines` 탈락 예약)와 편성 보류 게이트(`build-plan`)가 **이 한 벌**을 쓴다.
 *
 * 원칙: 스냅샷을 모르면 팔지 않는다 · 세대를 모르면 팔지 않는다(`UNKNOWN` — 호출자가 시끄럽게 남긴다).
 * ⛔ 세대 비교는 `factorGenCmp` 하나다 — 날짜 비교(`entryDate` 대 `asOfDate` 등)로 바꾸지 마라(AU-5 와 같은 결).
 */
export function coreRebalanceVerdict(pos, snap) {
  if (positionBucket(pos) !== 'core') return 'KEEP'
  if (factorDocProblem(snap) !== null || !Array.isArray(snap.scored)) return 'KEEP'
  const gen = coreGenOf(pos.coreGen)
  if (!gen) return 'UNKNOWN'
  // 그 세대 또는 더 새 세대로 산 종목 — 로컬 스냅샷이 묵은 PC 에서 거짓 매도를 막는다.
  if (factorGenCmp(snap, { monthKey: gen.monthKey, coreScoring: { asOfDate: gen.asOfDate } }) <= 0) return 'KEEP'
  // 같은 달의 비강제 새 세대는 정상 경로에 없다(AU-5 이상 상태) — 팔지 않는다. 강제 리밸런싱 세대는 적용(Q4 (A)).
  if (snap.monthKey === gen.monthKey && snap.forcedRebalance !== true) return 'KEEP'
  // Q1 (A) — 새 스냅샷 상위(`scored` = TOP_N)에 있으면 잔류. 티커 타입이 갈려도 문자열로 비교한다.
  if (snap.scored.some((s) => String(s?.ticker) === String(pos.ticker))) return 'KEEP'
  return 'OUT'
}

// ---------------------------------------------------------------------------
// §4.1~4.5 코어 후보 조립
// ---------------------------------------------------------------------------

/**
 * 코어 후보 1건 (§4.2·§4.4·§4.5). `planCandidate` 와 달리 국면 익절폭을 쓰지 않는다 —
 * 코어의 청산 신호는 **월간 리밸런싱 탈락**이고 익절선을 두지 않는다(§4.5).
 *
 * ⚠️ **기준가는 전일 종가다** (§4.4). `MARKET_OPEN` 은 시가에 사므로 현재가를 기준으로
 * 창을 잡으면 08:30 동시호가의 흔들림이 그대로 상·하한이 된다.
 *
 * @returns `{ ok: true, candidate }` 또는 `{ ok: false, reason }`
 */
export function planCoreCandidate({ ticker, name, market, ref, budgetKRW, factorScore, factorRank, floorTick, ceilTick }) {
  if (!Number.isFinite(ref) || ref <= 0) return { ok: false, reason: `전일 종가 이상 (${ref})` }
  if (!Number.isFinite(budgetKRW) || budgetKRW <= 0) return { ok: false, reason: `예산 이상 (${budgetKRW})` }
  const minPrice = floorTick(ref * (1 - GAP_DOWN_PCT), market)
  const maxPrice = ceilTick(ref * (1 + GAP_UP_PCT), market)
  const stopPrice = floorTick(ref * (1 + CORE_STOP_LOSS_PCT / 100), market)
  if (![minPrice, maxPrice, stopPrice].every(Number.isFinite)) {
    return { ok: false, reason: '가격 계산이 유한하지 않음' }
  }
  // 손절선이 진입 하한 위에 놓이면 갭하락 진입 즉시 청산된다 — apply-plan 이 거부하는 조합이다.
  if (!(stopPrice < minPrice && minPrice < maxPrice)) {
    return { ok: false, reason: `가격 창 역전 (손절 ${stopPrice} / 하한 ${minPrice} / 상한 ${maxPrice})` }
  }
  if (Math.floor(budgetKRW / maxPrice) < 1) {
    return { ok: false, code: 'BUDGET_BELOW_ONE_SHARE', reason: `예산 ${budgetKRW}원으로 상한가(${maxPrice}원) 1주도 못 산다` }
  }
  return {
    ok: true,
    candidate: {
      ticker,
      name,
      market,
      capitalBucket: 'core',
      strategyKey: CORE_STRATEGY_KEY,
      factorScore,
      factorRank,
      conviction: 'MEDIUM',
      strategyTag: `월간 코어 · 팩터 ${factorRank}위`,
      financialGrade: null,
      entry: {
        mode: 'MARKET_OPEN',
        minPrice,
        maxPrice,
        splits: [{ seq: 1, pctOfBudget: 100, price: ref }],
      },
      budgetKRW,
      stopLoss: { price: stopPrice, pct: CORE_STOP_LOSS_PCT },
      // §4.5 — 익절선 없음. 청산은 월간 리밸런싱 탈락이 낸다. 빈 배열이 그 사실의 표기이고,
      // `evaluateHolding` 은 `takeProfit?.[0]` 이라 손절만 남는다.
      takeProfit: [],
      rationale: `월간 코어 · 팩터 종합 ${factorScore} (${factorRank}위) · 손절 ${CORE_STOP_LOSS_PCT}% · 청산은 월간 리밸런싱`,
    },
  }
}

// ---------------------------------------------------------------------------
// CLI — §7.2.A 단계 A 진입점 (워크플로우 C 장후 정산 3번)
//
//   node --env-file=.env scripts/core-monthly.mjs
//
// **발동 조건을 스스로 판정한다** — 매 거래일 장후에 무조건 걸어도 된다. 조건이 아니면
// 아무것도 쓰지 않고 exit 0 으로 끝난다(같은 저녁에 두 번 돌려도 두 번째는 no-op).
// ---------------------------------------------------------------------------

async function main() {
  // 절차 1 — pid lock. 장중에 누가 손으로 돌리면 여기서 exit 1 이다(데몬 존재 확인) —
  // 594회 KIS 소비가 손절 감시 시세를 밀어내는 경로를 원천 차단한다(§7.4 장중 경합).
  let lock
  try {
    lock = acquireBuildPlanLock()
  } catch (e) {
    process.stderr.write(`${e.message}\n`)
    process.exit(1)
  }

  // 절차 1-1 — 로컬 SSOT 시딩 (Z-2). **발동 조건 판정보다 앞**이어야 한다: 트리거일이 아닌
  // 날(no-op 경로)에도 시딩이 물질화되어야 다음 아침 브리핑이 `core-monthly-factor` 를 찾는다.
  // 락 안쪽이라 데몬과 동시 쓰기가 없고, 채울 것이 0 이면 쓰지도 출력하지도 않는다.
  ensureLocalSeed((m) => process.stderr.write(`⚠️ [시딩] ${m}\n`))

  const log = (m) => console.log(`  [코어편성] ${m}`)
  const r = await maybeMonthlyCoreRefresh({ touch: lock.touch, log })

  for (const w of r.warnings) console.log(`  [${w.severity}] ${w.code}: ${w.message}`)
  if (!r.due) {
    console.log('발동 조건 미충족 — 스냅샷·아카이브를 건드리지 않았다.')
    return
  }
  if (r.ok) {
    console.log(`✅ 팩터 스냅샷 저장 (${r.monthKey}) — 상위 ${r.top.length}종목 · 다음 거래일 장전에 소비된다.`)
    return
  }

  // 실패 알림 (§7.2.A). 계획 파일이 아직 없어 warnings 를 실을 자리가 없다 —
  // stdout + 알림 1건이 유일한 관측 지점이다. **알림 실패가 정산을 막지 않는다.**
  console.log(`⚠️ 이번 사이클의 코어 편성에 실패했다 (${r.monthKey}) — 다음 거래일 장후에 재시도한다.`)
  try {
    const { sendText } = await import('../engine/notify/telegram.mjs')
    // 후보 BK — 머리는 등급 이모지(옛 대괄호 접두 제거 · Q2) · 판정 코드는 꼬리 한 줄로만(Q4).
    const codes = [...new Set(r.warnings.map((w) => w.code).filter(Boolean))]
    await sendText(
      `⚠️ 월간 보유 종목 선정 실패 — ${r.monthKey}\n` +
        '보유 종목 손절 감시는 영향받지 않습니다. 다음 거래일 장후 정산이 자동으로 재시도합니다 (그 달 5번째 거래일까지).\n' +
        (r.forcedRebalance ? '→ 강제 리밸런싱 요청을 소비했으나 편성이 실패했습니다 — 필요하면 다시 요청하세요\n' : '') +
        r.warnings.map((w) => `\n· ${w.message}`).join('') +
        (codes.length ? `\n\n코드 ${codes.join(' · ')}` : ''),
    )
  } catch (e) {
    console.log(`   텔레그램 알림 실패 (편성 결과에는 영향 없음): ${e instanceof Error ? e.message : String(e)}`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`[core-monthly] ${e instanceof Error ? e.message : String(e)}`)
    process.exit(1)
  })
}
