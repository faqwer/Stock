/**
 * 월간 트랙 — 유니버스 조달 · 팩터 스코어링 · 월경계 편성 (스펙 ③)
 *   docs/WORK-2026-08-30-strategy-engine-03-monthly-track.md §5·§6·§7·§9·§10
 *
 * `build-plan.mjs` 가 `maybeMonthlyCoreRefresh()` 하나만 부른다. 나머지는 전부 순수 함수라
 * test-gate 가 네트워크 없이 잠근다.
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
import { inflateRawSync } from 'node:zlib'

import { isMonthlyTriggerDay, kstParts } from '../engine/calendar.mjs'
import { httpTimeoutMs, timeoutMessage } from '../engine/httpTimeout.mjs'
import { archivePath, cachePath, logsPath } from '../engine/paths.mjs'
import { readJSON, statePath, writeJSON } from '../engine/state.mjs'
import { candleFilePath } from './fetch-candles.mjs'
import { getFundamentals } from './financial-snapshot.mjs'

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
export function parseMasterFile(buf, { sourceUrl = MASTER_URL, sourceMTime = null, warnings = [] } = {}) {
  const text = new TextDecoder('euc-kr').decode(buf)
  const rows = text.split(/\r?\n/).filter((l) => l.length > 227)
  const tickers = []
  let kospi100Count = 0
  let kospi50Count = 0
  let kospi200SectorCount = 0
  for (const row of rows) {
    const p2 = row.slice(-227)
    const p1 = row.slice(0, row.length - 227)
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
// §7.2 월경계 트리거 — 12 절차
// ---------------------------------------------------------------------------

/** §7.4 강제 리밸런싱 요청 소비. **확인 즉시 삭제**한다 (후속 실패와 무관 · C7). */
function consumeRebalanceRequest() {
  const file = rebalanceRequestPath()
  let req
  try {
    req = readJSON(file)
  } catch {
    req = null // 손상된 요청 파일은 없는 것으로 본다 — 편성을 막을 이유가 아니다
  }
  if (req?.triggerNextBuildPlan !== true) return false
  try {
    // build-plan pid lock 보호 안이라 이중 소비 경쟁이 없다(§7.4-3).
    // **확인 즉시 지운다** — 뒤 절차가 실패해도 재소비되지 않는다. 감사 흔적은 파일이 아니라
    // 계획의 `CORE_FORCED_REBALANCE` warning 이 남긴다(§7.2 절차 2 가 그 자리로 지정했다).
    unlinkSync(file)
  } catch {
    /* 이미 사라졌다 — 소비 사실은 아래 warning 이 남긴다 */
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

/**
 * §7.2 — 월경계 트리거일이면 유니버스를 새로 조달해 팩터 상위 N 을 확정한다.
 *
 * **pid lock 은 호출자(build-plan)가 이미 잡았다** (절차 1 · §0.4). 이 함수는 그 보호 안에서
 * 절차 2~10 만 수행한다 — 락을 두 곳에서 잡으면 소유자가 갈린다.
 *
 * @returns `{ coreScoring, top, warnings, forcedRebalance }` · `top` 은 상위 N (없으면 [])
 */
export async function maybeMonthlyCoreRefresh({
  now = new Date(),
  fetchImpl = fetch,
  fundamentalsOf = getFundamentals,
  candlesOf = (t) => readJSON(candleFilePath(t)),
  log = () => {},
} = {}) {
  const warnings = []
  const monthKey = monthKeyOf(now)

  // 절차 2 — 강제 리밸런싱 요청 소비. 삭제와 표기가 **같은 자리**다(C7): 아래 절차가
  // 실패해 리턴해도 사용자는 warnings 로 "요청이 발동했고 실패했다" 를 관측할 수 있다.
  const forcedRebalance = consumeRebalanceRequest()
  if (forcedRebalance) {
    warnings.push(warn('CORE_FORCED_REBALANCE', 'info', '사용자 강제 리밸런싱 요청을 소비했다 — 월경계 트리거로 취급한다'))
  }

  // 절차 3 — 트리거 판정. 아닌 날은 이전 스냅샷을 그대로 소비한다.
  if (!forcedRebalance && !isMonthlyTriggerDay(now)) {
    // 손상된 스냅샷 하나가 **그날의 계획 편성 전체**를 죽이지 않게 한다 — `readJSON` 은
    // 파싱 실패에 던진다(상태 파일에는 옳지만, 이 파일은 표시·소비용이다).
    let latest = null
    try {
      latest = readJSON(factorsLatestPath())
    } catch {
      latest = null
    }
    if (latest?.monthKey !== monthKey) {
      warnings.push(
        warn('CORE_FACTOR_STALE', 'warn', `팩터 스냅샷이 이번 달(${monthKey}) 것이 아니다 (${latest?.monthKey ?? '없음'})`),
      )
      return { coreScoring: null, top: [], warnings, forcedRebalance }
    }
    // 월중에는 재편성하지 않는다 — 스냅샷은 있으나 신규 코어 후보는 트리거일에만 담긴다
    // (② §11-D-1 계약 · apply-plan 이 같은 규칙으로 거부한다).
    return { coreScoring: latest.coreScoring ?? null, top: [], warnings, forcedRebalance }
  }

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
      return { coreScoring: null, top: [], warnings, forcedRebalance }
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
      continue
    }
    if (f?.incomplete) continue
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
  // 절차 8 — 상위 N.
  const top = scored.slice(0, TOP_N)
  log(`팩터 계산 완료 — 유효 ${scored.length}/${universe.length}종목 · 상위 ${top.length}종목`)

  const coreScoring = {
    asOfDate: kstParts(now).isoDate,
    universe: UNIVERSE,
    universeSize: universe.length,
    factorSetVersion: FACTOR_SET_VERSION,
    topN: TOP_N,
    monthKey,
  }
  const snapshot = { monthKey, coreScoring, weights: FACTOR_WEIGHTS, scored: top }

  // 절차 9 — 원자적 저장 (`writeJSON` 이 tmp → rename).
  writeJSON(factorsLatestPath(), snapshot)

  // 절차 10 — 아카이빙. 실패해도 편성은 계속한다(§10.2).
  const archiveErr = archiveMonthly({ monthKey, factors: snapshot, universeTickers: universe.map((t) => t.ticker) })
  if (archiveErr) {
    warnings.push(warn('CORE_MASTER_STALE', 'warn', `월별 아카이빙 실패 (${monthKey}) — ${archiveErr}`))
  }

  return { coreScoring, top, warnings, forcedRebalance }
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
    return { ok: false, reason: `예산 ${budgetKRW}원으로 상한가(${maxPrice}원) 1주도 못 산다` }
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
