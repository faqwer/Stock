#!/usr/bin/env node
/**
 * 정량 스크리닝 → 상위 N 후보 (docs/ARCHITECTURE.md §2.1-2 · 스펙 ⑤ S2)
 *
 * KOSPI/KOSDAQ 거래량 상위 종목을 KIS 순위 API로 확보한 뒤 가격·모멘텀 필터를 적용해
 * 12~15개로 압축한다. LLM(stock-screener)에는 이 결과만 전달.
 * ⚠️ **유동성 하한은 없다 — pool 구성(거래량 상위 30/시장)이 그 자리다** (후보 E-7 · 2026-09-14).
 *    그 30 은 **전 거래일 거래량 상위**다 — 장 전 KIS 순위 응답은 당일 누적 거래량(0) 순이라 무의미해서,
 *    장후 정산이 남긴 스냅샷(`cache/volume-pool/latest.json`)을 읽는다(후보 `DM`). ⛔ 1단계에서
 *    `volume-rank` 를 부르지 마라 · ⛔ 없는·낡은 스냅샷을 장 전 KIS 호출로 메우지 마라(그날은 캐시 풀만).
 *    후보 W(§2·§4): 그 풀에 **KOSPI100 캐시 풀**(장후 유니버스 패스가 채운 `state/candles/` · KIS 0)을
 *    합치고, 15건 컷 앞에서 **오늘 활성 전략 부합** 행을 먼저 세운다(정렬만 · 삭제 없음).
 *
 * 사용:
 *   node --env-file=.env scripts/screen-candidates.mjs [--regime UPTREND] [--limit 15] [--markets KOSPI,KOSDAQ]
 *     [--indicators <market-indicators 출력 JSON 경로>]   (CN R3 — 지수 수익률 · 없으면 rs* = null)
 *
 * 국면별 필터 강도:
 *   UPTREND    5일선 상회 + 5일 등락 상위
 *   SIDEWAYS   20일선 ±3% 근접
 *   CORRECTION 이평 근접 + 낙폭과대 (-5%~+2%)
 *   DOWNTREND  하락장 매핑(허용 목록 ∩ `settings.downtrend_strategy_keys`)에 활성 전략이 있으면 상대강도(rs20·rs60) 순 ·
 *              아니면 빈 리스트 (신규 진입 금지 · KIS 0 · CN R4)
 *
 * ⚠️ **⑤ S2 — 데몬 상호배제 (`ratelimit:` · G-D59).** KIS limiter 는 프로세스 in-memory 이고,
 *    이 스크립트가 도는 1단계 창에 GUI 가 데몬 자동 START 를 시도하면 합계 호출이
 *    한도(0.8건/초)를 넘어 그 tick 의 손절 판정이 조용히 유실된다. `build-plan.mjs:29` 와
 *    **같은 락**(`acquireBuildPlanLock`)을 잡아 GUI 의 `checkStartBlocked` 가 지연 사유
 *    (`AUTO_START_DEFER_REASON`)를 볼 수 있게 한다 — GUI 는 지연 상한(`AUTO_START_DEFER_DEADLINE_MIN`)까지 20초 간격으로 재시도한다.
 *    락은 `process.on('exit')` 로 해제된다(build-plan 이 곧이어 같은 락을 다시 잡아야 하기 때문).
 *
 * ⚠️ **⑤ S2 — 지표 계층 배선.** 종목당 250봉을 `fetchSeries`(fetch-candles 재사용)로 받고
 *    `engine/indicators.mjs` 로 §9.4 `indicators` 블록을 계산한다. 3회 호출 중 일부가 실패해도
 *    **종목을 버리지 않고 받은 만큼으로 계산**한다 — 요건 미달인 지표만 `null` (G-D10·G-D11).
 *    `filterByRegime`·`scoreForRegime` 는 그대로 산다(정합성 · §11.S2 마지막 문단).
 */

import { readFileSync } from 'node:fs'
import { getToken, kisConfig, commonHeaders, exitCodeFor, noteTokenFailure } from '../engine/kis/auth.mjs'
import { httpTimeoutMs, timeoutMessage } from '../engine/httpTimeout.mjs'
import { acquire, limiterRole } from '../engine/kis/limiter.mjs'
import { getOrderableCash } from '../engine/kis/balance.mjs'
import { getCandles, DEFAULT_QUOTE_TIMEOUT_MS } from '../engine/kis/quote.mjs'
import { acquireBuildPlanLock } from '../engine/daemonPid.mjs'
import { isTradingDay, kstParts, previousTradingDay, sessionPhaseByClock } from '../engine/calendar.mjs'
import { cachePath } from '../engine/paths.mjs'
import { isProductLike, MIN_PRICE } from '../engine/universe.mjs'
import { cacheDailyCandles, candleFilePath, fetchSeries, PERIOD_PLAN, todayKstDate, universeTickers } from './fetch-candles.mjs'
import {
  DOWNTREND_PANIC_REBOUND_KEY,
  DOWNTREND_SECOND_PULLBACK_KEY,
  loadSettings,
  loadStrategies,
  positionsPath,
  readJSON,
  writeJSON,
  resolveActiveStrategies,
  strategyCapacity,
  strategyHeldCount,
} from '../engine/state.mjs'
import { matchesCandidate } from '../engine/strategyRules.mjs'
import { baseEquityOf, oneShareBudget, strategyEligible } from './build-plan.mjs'
import { getFundamentals } from './financial-snapshot.mjs'
import { candleRows } from '../engine/mirror/map.mjs'
import {
  atr,
  bbWidthRank126,
  bollinger,
  chaikinOscFromCandles,
  high20,
  high50w,
  low10,
  ma200Slope,
  macd,
  periodReturn,
  rsi,
  sma,
} from '../engine/indicators.mjs'

const args = process.argv.slice(2)
const flag = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const REGIME = (flag('regime', 'UPTREND') || 'UPTREND').toUpperCase()
const LIMIT = Number(flag('limit', '15'))
const MARKETS = (flag('markets', 'KOSPI,KOSDAQ') || 'KOSPI,KOSDAQ').split(',').map((s) => s.trim().toUpperCase())
const INDICATORS_PATH = flag('indicators', null)
// `BJ` — 1단계 캔들 push 소요 예산. 이 프로세스는 premarket 이 종료까지 기다리는 임계 경로 위다
//   (premarketTimeoutMs 600초 · 가동 중 ×3 에 kill 되면 stage1 산출물이 유실된다). 1단계 정상 소요
//   6~8분 + 이 예산 30초 + 초과분 요청 1건(MIRROR_TIMEOUT_MS 8초) ≈ +38초 < 상한 여유.
const STAGE1_CANDLE_PUSH_BUDGET_MS = 30_000
const PER_MARKET_POOL = 30 // 각 시장에서 순위 API로 가져올 상위 N

const MAX_PRICE = 1_000_000 // 초고가주 제외
// 이름·최저가 필터의 소유자는 `engine/universe.mjs` 1벌이다(⛔ 사본 금지).

function num(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/**
 * 시장 구분은 **`FID_INPUT_ISCD`**가 한다 (0000 전체 / 0001 KOSPI / 1001 KOSDAQ / 2001 KOSPI200).
 *
 * ⚠️ **2026-08-06 실호출로 확인한 정정.** 이전 코드는 `FID_DIV_CLS_CODE`에 시장 코드를
 *    넣었는데(KOSPI→'1', KOSDAQ→'2'), 이 파라미터는 시장이 아니라 **주식 종류**다
 *    (0 전체 / 1 보통주 / 2 우선주). 그래서 실제로는:
 *      - "KOSPI" 풀 = 전 시장 보통주 (KOSDAQ 종목이 KOSPI로 라벨링됐다)
 *      - "KOSDAQ" 풀 = 전 시장 **우선주** (KOSDAQ 보통주가 한 종목도 안 들어왔다)
 *    `market` 라벨은 포지션 필드로 남는다. 호가 판정은 시장을 보지 않는다(2023-01-25 KRX
 *    호가 통일 · `engine/pricing.mjs` — 옛 코드는 KOSDAQ 5만원 이상을 100원으로 갈랐었다).
 */
const MARKET_ISCD = { KOSPI: '0001', KOSDAQ: '1001' }

/** 거래량 순위 상위 N (FHPST01710000). */
async function volumeRank(marketKey, kis, token) {
  const iscd = MARKET_ISCD[marketKey]
  if (!iscd) throw new Error(`unsupported market: ${marketKey}`)

  await acquire()
  const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/quotations/volume-rank`)
  const params = {
    FID_COND_MRKT_DIV_CODE: 'J',
    FID_COND_SCR_DIV_CODE: '20171',
    FID_INPUT_ISCD: iscd,
    FID_DIV_CLS_CODE: '1', // 보통주만. 우선주·ETF/ETN은 이 단계에서 빠진다
    FID_BLNG_CLS_CODE: '0',
    FID_TRGT_CLS_CODE: '111111111',
    FID_TRGT_EXLS_CLS_CODE: '0000000000',
    FID_INPUT_PRICE_1: String(MIN_PRICE),
    FID_INPUT_PRICE_2: String(MAX_PRICE),
    FID_VOL_CNT: '',
    FID_INPUT_DATE_1: '',
  }
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  // BH R3 — 타임아웃이 없으면 무응답 서버 하나가 이 자식과 부모 spawnSync 를 무한 대기시킨다.
  //   값은 getPrice 와 같은 env·기본값. 본문 수신까지 같은 신호 안에 둔다(헤더만 오고 멎는 경우).
  const timeoutMs = httpTimeoutMs('KIS_QUOTE_TIMEOUT_MS', DEFAULT_QUOTE_TIMEOUT_MS)
  let res
  let text
  try {
    res = await fetch(url, { headers: commonHeaders(kis, token, 'FHPST01710000'), signal: AbortSignal.timeout(timeoutMs) })
    text = await res.text()
  } catch (e) {
    // 무응답·네트워크 오류는 일시(BH R1) — 부모가 exit 75 로 받아 1단계를 다시 돌린다.
    throw Object.assign(new Error(`거래량 순위 조회 실패 [${marketKey}]: ${timeoutMessage(e, timeoutMs)}`), { transient: true })
  }
  let j = {}
  let parsed = false
  try {
    // 빈 본문도 "JSON 아님" 이다(영구) — market-indicators::fetchIndex 와 같은 분류(BH R1).
    j = JSON.parse(text)
    parsed = true
  } catch {
    /* non-JSON */
  }
  if (!res.ok || j?.rt_cd !== '0') {
    const err = new Error(`거래량 순위 조회 실패 [${marketKey}] (${res.status}): ${j?.msg1 ?? text.slice(0, 200)}`)
    // 5xx · 200+rt_cd≠'0'(파라미터 고정 조회 · Q1=A)만 일시. 4xx·200 비-JSON 은 영구(분류 불가를 일시로 접지 않는다).
    // 토큰 무효(GJ)는 상태와 무관하게 일시 — 캐시를 폐기했으니 BH 재시도가 새 토큰으로 성공한다.
    if (noteTokenFailure(kis, token, j) || res.status >= 500 || (res.ok && parsed && j?.rt_cd !== '0')) err.transient = true
    throw err
  }
  return (j.output ?? [])
    // 6자리 숫자가 아닌 코드는 보통주가 아니다(신주인수권·ETN 등 — `0039P0`·`Q530107` 실측).
    // getPrice/getCandles가 어차피 던지지만, 여기서 빼면 그만큼 KIS 호출을 아낀다.
    .filter((r) => /^\d{6}$/.test(r.mksc_shrn_iscd ?? ''))
    .filter((r) => !isProductLike(r.hts_kor_isnm))
    .slice(0, PER_MARKET_POOL)
    .map((r) => ({
      ticker: r.mksc_shrn_iscd,
      name: r.hts_kor_isnm,
      market: marketKey,
      price: num(r.stck_prpr),
      changePct: num(r.prdy_ctrt),
      volumeShares: num(r.acml_vol),
      // ⚠️ **단위 미확정 — 정렬 가중치 전용이다** (후보 E-7). `acml_tr_pbmn` 은 순위 API별로
      //    원/천원/백만원이 갈린다. `scoreForRegime` 의 log10 항은 모든 행이 같은 단위라
      //    **상수 이동**일 뿐이라 정렬에 무해하다(G-E7c). 하지만 **절대 임계와 비교하는 순간
      //    자릿수가 틀리면 후보가 전량 탈락하고, 그 상태는 "조용한 장" 과 구분되지 않는다.**
      //    ⛔ 임계 비교를 넣지 마라 — 단위·08:30 시간 의미 실측이 선결이고 소유자는 후보 W 다.
      tradeValueRaw: num(r.acml_tr_pbmn),
    }))
}

// ---------------------------------------------------------------------------
// 후보 `DM` — 거래량 풀 장후 스냅샷 (생산 = settle-day · 소비 = 다음 거래일 1단계)
// ---------------------------------------------------------------------------

export const VOLUME_POOL_SCHEMA = 1
export const volumePoolPath = () => cachePath('volume-pool', 'latest.json')

/**
 * 스냅샷의 대상 세션일(`YYYY-MM-DD`) — 거래일 15:30 이후면 오늘 · 거래일 08:30~15:30 이면 `null`(부분 거래량 ·
 * 쓰지 않는다) · 그 밖(장 전·휴장일)이면 직전 거래일. 경계는 `sessionPhaseByClock` 소유(새 시각 리터럴 0).
 */
export function volumePoolSessionDate(now = new Date()) {
  if (isTradingDay(now)) {
    const ph = sessionPhaseByClock(now)
    if (ph === 'CLOSED') return kstParts(now).isoDate
    // 동시호가(08:30~)부터 장 마감 전까지는 당일 체결분이 섞일 수 있어 쓰지 않는다(리뷰 권고 — 장전 거래량이
    //   0 이 아닌 날이 있다 · AG 09-15 관측). 미작성은 "후보가 줄어드는 쪽" 이다.
    if (ph === 'PRE_AUCTION' || ph === 'REGULAR' || ph === 'POST_AUCTION') return null
  }
  return kstParts(previousTradingDay(now)).isoDate
}

/**
 * 한 시장의 행이 "마감된 세션의 거래량 순위" 인가 — 성질 검사(DM R3). 통과면 `null`, 아니면 사유.
 * ③ 전 행 거래량 유한 양수(리셋 뒤 0 · 장 전 응답 거부) ④ 응답 순서대로 비증가(정렬 기준 확인).
 * ⛔ ③④ 를 빼지 마라 — 날짜 추정이 틀린 실행(새벽 수동 실행 등)을 막는 것은 이 검사다.
 */
export function volumePoolRowsInvalid(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return 'EMPTY'
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    if (!r || typeof r !== 'object' || typeof r.ticker !== 'string' || !/^\d{6}$/.test(r.ticker)) return 'BAD_ROW'
    if (!isFiniteNum(r.volumeShares) || r.volumeShares <= 0) return 'ZERO_VOLUME'
    if (i > 0 && r.volumeShares > rows[i - 1].volumeShares) return 'NOT_SORTED'
  }
  return null
}

/**
 * 장후 스냅샷 작성 (DM R1~R4) — `settle-day` 캔들 블록이 부른다. **던지지 않는다**(정산 규약 · 결과로만 보고).
 * 두 시장 all-or-nothing — 하나라도 실패·검증 위반이면 파일을 건드리지 않는다.
 * ⛔ 락을 잡지 마라(장후는 데몬이 없고, 데몬 생존 판정은 호출부 `settle-day` 의 규약이다).
 * @param {{ now?: Date, markets?: string[], fetchRank?: (market: string) => Promise<object[]>, path?: string }} [o]
 * @returns {Promise<{ written: boolean, sessionDate: string|null, counts?: Record<string, number>, reason?: string }>}
 */
export async function writeVolumePoolSnapshot({ now = new Date(), markets = ['KOSPI', 'KOSDAQ'], fetchRank = null, path = volumePoolPath() } = {}) {
  const sessionDate = volumePoolSessionDate(now)
  if (sessionDate === null) return { written: false, sessionDate, reason: 'SESSION_OPEN' }
  let rank = fetchRank
  if (!rank) {
    let auth = null
    rank = async (m) => {
      if (!auth) {
        const kis = kisConfig()
        auth = { kis, token: await getToken(kis) }
      }
      return volumeRank(m, auth.kis, auth.token)
    }
  }
  const out = {}
  for (const m of markets) {
    let rows
    try {
      rows = await rank(m)
    } catch (e) {
      return { written: false, sessionDate, reason: `FETCH_FAILED[${m}]: ${e instanceof Error ? e.message : String(e)}` }
    }
    const bad = volumePoolRowsInvalid(rows)
    if (bad) return { written: false, sessionDate, reason: `${bad}[${m}]` }
    out[m] = rows
  }
  try {
    writeJSON(path, { schema: VOLUME_POOL_SCHEMA, sessionDate, fetchedAt: now.toISOString(), markets: out })
  } catch (e) {
    return { written: false, sessionDate, reason: `WRITE_FAILED: ${e instanceof Error ? e.message : String(e)}` }
  }
  return { written: true, sessionDate, counts: Object.fromEntries(markets.map((m) => [m, out[m].length])) }
}

/**
 * 1단계의 거래량 풀 판독 (DM R5·R6). **던지지 않는다** — 실패는 `rows: []` + 사유(그날은 캐시 풀만).
 * 채택 = 판독 성공 · schema 일치 · `sessionDate === 직전 거래일(today)` · 요청 시장 전부가 검증 통과.
 * ⛔ 실패를 exit code 로 바꾸지 마라(파일은 기다려도 안 생긴다 · BH 재시도 사유 아님).
 * @returns {{ rows: object[], sessionDate: string|null, reason: 'MISSING'|'STALE'|'CORRUPT'|null }}
 */
export function readVolumePool(today = new Date(), { markets = ['KOSPI', 'KOSDAQ'], path = volumePoolPath() } = {}) {
  let doc
  try {
    doc = readJSON(path)
  } catch {
    return { rows: [], sessionDate: null, reason: 'CORRUPT' }
  }
  if (doc === null) return { rows: [], sessionDate: null, reason: 'MISSING' }
  if (!doc || typeof doc !== 'object' || doc.schema !== VOLUME_POOL_SCHEMA || typeof doc.sessionDate !== 'string') {
    return { rows: [], sessionDate: null, reason: 'CORRUPT' }
  }
  let want
  try {
    want = kstParts(previousTradingDay(today)).isoDate
  } catch {
    return { rows: [], sessionDate: doc.sessionDate, reason: 'STALE' }
  }
  if (doc.sessionDate !== want) return { rows: [], sessionDate: doc.sessionDate, reason: 'STALE' }
  const rows = []
  for (const m of markets) {
    const mr = doc.markets?.[m]
    if (volumePoolRowsInvalid(mr) || mr.some((r) => r.market !== m)) return { rows: [], sessionDate: doc.sessionDate, reason: 'CORRUPT' }
    rows.push(...mr)
  }
  return { rows, sessionDate: doc.sessionDate, reason: null }
}

// ---------------------------------------------------------------------------
// enrich — 종목당 250봉 3회 · `engine/indicators.mjs` 로 §9.4 블록 계산 (⑤ S2)
// ---------------------------------------------------------------------------

/** 유한 수치인가. 문자열 `"1000"` 은 false — 조용한 변환을 만들지 않는다 (§9.4.1 · G-D61 ⓑ). */
const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v)

/**
 * 순위 API가 준 현재가를 정렬 기준으로 쓸 수 있는가 (AG §2.2).
 *
 * **08:30 동시호가에는 `stck_prpr` 이 `0` 으로 오는 경로가 실제로 열린다.** 옛 `??` 는 `0` 을
 * 그대로 통과시켜 `priceVsMA20Pct = -100` 이 되고, 그러면 `filterByRegime` 이 **전 종목을
 * 조용히 탈락**시킨다 — 산출물은 "후보 0건" 이라 **조용한 장과 구분되지 않는다.**
 * 0·음수·비유한값은 전일 종가(`closes[last]`)로 대체한다. **이 단계는 가격선을 만들지 않으므로**
 * (손절·익절은 2단계 `build-plan` 이 소유한다) 전일 종가 대체는 순위 판단의 기준일 뿐이다.
 */
const isUsablePrice = (v) => isFiniteNum(v) && v > 0

/**
 * 마지막 원소가 t-1 인 오름차순 캔들 배열에서 §9.4 지표 블록을 계산한다.
 *
 * ★ **입력은 오름차순이다** — `fetchSeries` 가 이미 그렇게 준다(라인 191-194). 지표 함수들도
 *   오름차순을 계약으로 갖는다(engine/indicators.mjs 파일 상단 규약).
 * ★ **당일 봉 제외**는 소비자 책임 — 이 함수는 받은 배열을 그대로 소비한다. `enrich` 가 KIS
 *   요청 범위로 KST 실행일 봉을 받지 않는다(`BD`). 08:30 의 마지막 봉은 오늘 날짜의 **자리표시 봉**
 *   (H=L=C · 동시호가 거래량)이고 장중이면 **부분 봉**이라, 받으면 `prev*`·`sma*` 등이 그 봉을
 *   t-1 로 먹는다.
 * ★ **봉 수 미달은 `null`** (G-D11) — `bars` 로 일괄 게이트를 걸지 않는다. RSI2(4봉)까지도
 *   같이 죽이면 §5.3 마지막 경고를 밟는다.
 *
 * ⚠️ **이 함수 안에서 `slice(0, -1)` 이 두 종류로 돈다 — 대상 배열이 다르다** (⑤ S3.1 · §9.4.1).
 *   · `high20` → **`candles`** 를 자른다 (봉 객체 배열)
 *   · `sma5Prev`·`sma20Prev` → **`closes`** 를 자른다 (종가 숫자 배열)
 *   둘 다 "마지막(t-1) 원소를 뗀다" 는 같은 뜻이지만 배열이 다르므로 섞지 마라.
 *   ⛔ **`sma5`·`sma20`·`sma60`·`sma200`·`low10` 은 자르지 않는다** — t-1 기준이 그것들의 계약이다
 *   (§7.8 은 `sma5 > sma20`(t-1) 과 `sma5Prev <= sma20Prev`(t-2) 를 **함께** 본다).
 *   ⛔ 배열을 `reverse()` 하지 마라 — 입력이 오름차순이라 두 번 뒤집으면 t-1 대신 가장 오래된 봉이 떨어진다.
 */
function computeIndicators(candles, asOf) {
  const bars = candles.length
  const closes = candles.map((c) => c.close)
  const b = bollinger(closes, 20, 2)
  const m = macd(closes)
  // macdPrev/macdSignalPrev — S3 의 MACD 교차 판정(§7.7)이 t-1 vs t-2 를 본다.
  //  m.macdSeries·m.signalSeries 는 마지막이 t-1 값이므로 -2 인덱스가 t-2 다.
  const macdPrev = m?.macdSeries && m.macdSeries.length >= 2 ? m.macdSeries[m.macdSeries.length - 2] : null
  const macdSignalPrev =
    m?.signalSeries && m.signalSeries.length >= 2 ? m.signalSeries[m.signalSeries.length - 2] : null
  const co = chaikinOscFromCandles(candles)
  const last = candles[candles.length - 1] ?? null
  // 거래량 20봉 SMA (§7.4 · §9.4.1). 창은 **t-1 … t-20** — 여기는 자르지 않는다.
  // ⛔ `Number(v) || 0` 세탁 금지 — 결측 volume 하나가 평균을 거짓으로 만들면 뒤의 거래량
  //    동반 조건이 통째로 무의미해진다. 창에 유한 수치가 아닌 값이 하나라도 있으면 창째로 null.
  const volWindow = candles.slice(-20).map((c) => c.volume)
  const volAvg20 = volWindow.length === 20 && volWindow.every(isFiniteNum) ? sma(volWindow, 20) : null
  return {
    asOf,
    bars,
    // ⚠️ H===L·volume 결측 봉 카운터 (§9.4 · 진단용 · 판정 아님). co 가 null 이면
    //    "봉이 30 미만" 인 케이스라 flatBars 관측 대상이 아직 아니다 — 0 이 아니라 null.
    adFlatBars: co ? co.adFlatBars : null,
    // §7.9 · S3 · S4 가 소비
    // ⚠️ **터틀 진입 창은 `t-2 … t-21`** 이다 (⑤ S3.1 · 6회차 · §7.1 원전 System 1 =
    //    "판정일을 제외한 직전 20일 최고가 돌파"). 그래서 여기서 마지막 봉(t-1)을 떼고 넘긴다.
    //    ⛔ `engine/indicators.mjs::high20` 이 스스로 자르게 만들지 마라 — 저녁에 도는
    //    `rollover-lines` 는 마지막 봉이 이미 t-1 이라 함수가 자르면 t-2 를 본다.
    high20: high20(candles.slice(0, -1)),
    // ⚠️ **`low10` 은 자르지 않는다** (6회차 판정 ⑤). 창 규약은 "판정이 적용되는 날의 직전 N봉"
    //    인데 low10 은 **오늘(t) 진입분의 손절 후보**라 `t-1 … t-10` 이 맞다 — 이미 원전과 정합이다.
    low10: low10(candles),
    prevHigh: last ? last.high : null,
    prevLow: last ? last.low : null,
    prevClose: last ? last.close : null,
    // 전일 거래량 (§7.4 · §9.4.1). 유한 수치가 아니면 null — 0 으로 접지 않는다.
    prevVolume: last && isFiniteNum(last.volume) ? last.volume : null,
    volAvg20,
    // 볼린저 밴드 (§7.4·§7.5)
    bbUpper: b ? b.upper : null,
    bbMiddle: b ? b.middle : null,
    bbLower: b ? b.lower : null,
    bbWidthRank126: bbWidthRank126(closes),
    // RSI2 (§7.6)
    rsi2: rsi(closes, 2),
    // 이평선 (§7.8 골든크로스·§7.9) — **t-1 기준. 자르지 않는다.**
    sma5: sma(closes, 5),
    sma20: sma(closes, 20),
    sma60: sma(closes, 60),
    sma200: sma(closes, 200),
    // t-2 기준 이평 (§7.8 · §9.4.1) — 교차 판정에 5일선·20일선 **둘 다** 필요하다.
    //  자르는 대상은 `closes` 다(위 `high20` 의 `candles` 와 섞지 마라).
    sma5Prev: sma(closes.slice(0, -1), 5),
    sma20Prev: sma(closes.slice(0, -1), 20),
    // MACD (§7.7)
    macd: m ? m.macd : null,
    macdSignal: m ? m.signal : null,
    macdPrev,
    macdSignalPrev,
    // ATR (§7.9 청산선 검증)
    atr20: atr(candles, 20),
    // 공통 모멘텀 조건 §7.9
    high50w: high50w(candles),
    ma200Slope: ma200Slope(closes),
    // CN R3-3 — 상대강도 원천(종목 쪽). `closes` 는 이미 실행일 봉이 빠졌다(`BD` 요청 범위).
    ret20: periodReturn(closes, 20),
    ret60: periodReturn(closes, 60),
    // CN R3-4 — 지수 대비 초과 수익률. 지수 수익률은 이 함수의 입력이 아니라 `applyRelativeStrength`
    //  가 두 풀(거래량·캐시) 합집합에 한 번 채운다 — 여기서는 키만 둔다(G-D60 키 집합 · 모르면 null).
    rs20: null,
    rs60: null,
    ret63: periodReturn(closes, 63),
    ret126: periodReturn(closes, 126),
    ret250: periodReturn(closes, 250),
    // 차이킨 A/D (§7.3). chaikinOscPrev — S3 의 오실레이터 교차 판정이 t-1 vs t-2 를 볼 수 있게
    //  MACD 계열(macdPrev·macdSignalPrev)과 대칭. `series` 는 담지 않는다(계획 JSON 팽창).
    chaikinOsc: co ? co.value : null,
    chaikinOscPrev: co ? co.prev : null,
    adWindowFlat: co ? co.adWindowFlat : null,
  }
}

/**
 * 후보 하나를 250봉으로 보강한다.
 *
 * ★ **부분 실패 내성** (G-D10) — 3회 중 일부가 throw 해도 `fetchSeries` 는 그 시점까지 모은
 *   봉을 반환한다(라인 156~195 의 try/catch 는 없지만 각 호출은 별개). 우리는 그 반환값을
 *   그대로 지표에 넘기고, 봉 수 미달인 지표만 `null` 이 된다.
 * ★ **`fetchSeries` 안에서 throw 하면 어떻게 되나** — 첫 호출부터 throw 면 봉 0, 그러면
 *   `filterByRegime` 이 `priceVsMA20Pct == null` 로 걸러 낸다(기존 규약 유지).
 *   중간/마지막 호출에서 throw 하면 fetchSeries 가 부분 배열을 못 반환하고 통째로 throw 다.
 *   그 경우도 종목 전체 탈락 — G-D10 은 "3회 중 일부 실패" 를 mock 카운터의 `throw` 로
 *   지정하는데, `fetchSeries` 는 `await fetchFn()` 이 throw 면 그 자리에서 실패한다.
 *
 *   → **G-D10 을 정확히 만족하려면 부분 실패를 우리가 재구성해야 한다.**
 *   fetchSeries 를 그대로 쓰면 예외가 나온 시점의 부분 결과가 손실된다. 이를 지키려면
 *   여기서 창을 직접 굴리거나, fetchSeries 를 감싸 부분 실패를 삼키는 얇은 헬퍼가 필요하다.
 *   → **얇은 헬퍼로 간다** — fetchSeries 의 창 계산·중복 흡수 규약은 그대로 재사용하되
 *   각 창 호출을 try/catch 로 감싸는 병렬 구현 하나. 60줄이 안 된다.
 */
async function fetchCandlesResilient(ticker, fetchFn, today = todayKstDate()) {
  // fetchSeries 는 인자로 `fetchFn` 을 받아 그대로 호출한다 — 우리가 `fetchFn` 을 try/catch
  // 로 감싸면 fetchSeries 는 실패를 "빈 배열" 로 본다.
  //  ★ 빈 배열 = "이 구간에 봉이 없다" 로 처리돼 loop break (fetch-candles.mjs:180 규약).
  //    이러면 부분 실패 시 그 구간 이후를 안 부른다 = KIS 호출 절약 방향 + 부분 결과 유지.
  //    G-D10 은 "2번째 호출 실패 → 종목 유지 · 받은 만큼 계산" 이라 이 방향과 정합.
  const wrapped = async (...args) => {
    try {
      return await fetchFn(...args)
    } catch {
      return []
    }
  }
  // ★ 요청 범위의 끝을 **KST 실행일의 달력 전일**로 둔다(`BD`) — 실행일 봉(08:30 자리표시 봉 ·
  //   장중 부분 봉)을 애초에 받지 않는다. KIS 는 `to` 이하의 존재하는 봉만 주므로 월요일이면
  //   금요일, 연휴 뒤면 마지막 개장일까지 온다(거래일 달력 불필요). `fetchSeries` 는 여전히
  //   `want` 개를 채우므로 완성봉 251개 · 호출 수 불변.
  //   ⛔ `today:` 인자를 지우지 마라 · 받은 뒤 날짜로 거르는 방식으로 바꾸지 마라 — 이미
  //   `want` 로 잘린 배열에서 빼면 250봉 → `ret250` null → 추세추종 6전략 영구 0건(게이트는 초록).
  //   ⛔ `today` 를 `new Date()` 로컬 날짜로 만들지 마라 — 실행 머신 TZ 에 따라 하루 밀린다.
  const prevDay = new Date(today.getTime() - 86_400_000)
  return fetchSeries(ticker, 'D', wrapped, { plan: PERIOD_PLAN.D, today: prevDay })
}

async function enrich(candidate, { fetchFn = getCandles, today = todayKstDate(), sink } = {}) {
  // ★ **최소 봉 요건은 filterByRegime 이 정한다** — 여기서는 지표만 계산한다.
  //   기존 규약 유지: 20봉 미만이면 priceVsMA20Pct 가 null 이 되어 아래 filter 가 걸러 낸다.
  //   `fetchFn`·`today` 인자는 테스트 주입구 — 게이트가 mock 카운터를 세운다(G-D9·G-D10·G-BD1).
  const candles = await fetchCandlesResilient(candidate.ticker, fetchFn, today)
  // `BI` — 받은 봉을 호출자에게 넘길 뿐이다. ⛔ 여기서 파일을 쓰지 마라(게이트가 이 함수를
  //   직접 불러 실제 state/candles/ 를 덮는다) · ⛔ 반환 객체에 봉을 싣지 마라(stage1 파일 비대).
  if (sink instanceof Map && candles.length > 0) sink.set(candidate.ticker, candles)
  return rowFromCandles(candidate, candles)
}

/**
 * 봉 획득 **뒤**의 계산 — 거래량 풀(`enrich`)과 KOSPI100 캐시 풀(`readCachePool`)이 같이 부른다
 * (후보 W §2-6). ⛔ 경로별 사본을 만들지 마라 — 두 풀의 지표가 갈라지면 `matchesCandidate` 가
 * 같은 종목을 풀에 따라 다르게 판정한다.
 */
function rowFromCandles(candidate, candles) {
  const closes = candles.map((c) => c.close).filter((v) => v != null)
  if (closes.length === 0) return null
  const asOf = candles.length ? candles[candles.length - 1].date : null
  // 기존 필드 (filterByRegime·scoreForRegime 소비) — 오름차순 배열의 마지막이 최신이므로
  // "마지막 값 대비 n일 전" 을 봐야 한다(예전 내림차순 코드의 `closes[0]` 은 최신이었다).
  const last = closes.length - 1
  const ma5 = sma(closes, 5)
  const ma20 = sma(closes, 20)
  const ma60 = sma(closes, 60)
  // ⛔ `candidate.price ?? closes[last]` 로 되돌리지 마라 — `0` 이 통과한다(위 isUsablePrice 주석).
  const price = isUsablePrice(candidate.price) ? candidate.price : closes[last]
  return {
    ...candidate,
    ma5: ma5 != null ? Math.round(ma5) : null,
    ma20: ma20 != null ? Math.round(ma20) : null,
    ma60: ma60 != null ? Math.round(ma60) : null,
    priceVsMA5Pct: ma5 ? Number((((price - ma5) / ma5) * 100).toFixed(2)) : null,
    priceVsMA20Pct: ma20 ? Number((((price - ma20) / ma20) * 100).toFixed(2)) : null,
    change5DPct:
      closes.length >= 6 ? Number((((closes[last] - closes[last - 5]) / closes[last - 5]) * 100).toFixed(2)) : null,
    change20DPct:
      closes.length >= 21 ? Number((((closes[last] - closes[last - 20]) / closes[last - 20]) * 100).toFixed(2)) : null,
    // ⑤ S2 — §9.4 지표 블록. build-plan 이 통과만 시키고, S3 가 소비한다.
    indicators: computeIndicators(candles, asOf),
  }
}

// ---------------------------------------------------------------------------
// CN R3 — 상대강도 (지수 수익률은 market-indicators 가 이미 받은 일봉에서 · KIS +0)
// ---------------------------------------------------------------------------

/**
 * `--indicators` 파일(= premarket 1단계의 market-indicators 출력)에서 시장별 지수 수익률을 읽는다.
 * 인자 부재·판독 실패·형식 불일치 → 그 항목 `null`(→ rs `null` → R2 fail-closed).
 * ⛔ 0 으로 접지 마라 — 지수 0% 는 "모름" 이 아니라 사실이다.
 * @returns {{KOSPI: {ret20: number|null, ret60: number|null}, KOSDAQ: {ret20: number|null, ret60: number|null}}}
 */
function loadIndexReturns(path) {
  const pick = (o) => ({ ret20: isFiniteNum(o?.ret20) ? o.ret20 : null, ret60: isFiniteNum(o?.ret60) ? o.ret60 : null })
  let j = null
  if (path) {
    try {
      j = JSON.parse(readFileSync(path, 'utf8'))
    } catch (e) {
      process.stderr.write(`지수 수익률 판독 실패 — rs20·rs60 = null (${e.message})\n`)
    }
  }
  return { KOSPI: pick(j?.KOSPI), KOSDAQ: pick(j?.KOSDAQ) }
}

/**
 * rs20 = ret20 − 지수 ret20 · rs60 같은 식 (CN R3-4). 단위는 비율(0.05 = 5%p).
 * `row.market` 이 KOSPI/KOSDAQ 가 아니거나 어느 항이든 비유한 → `null`.
 * 두 풀 합집합에 **한 번** 적용한다(R3-5 · 경로별 사본 금지). 새 행 객체를 낸다(입력 무변형).
 */
function applyRelativeStrength(rows, idx) {
  const diff = (a, b) => (isFiniteNum(a) && isFiniteNum(b) ? a - b : null)
  return rows.map((r) => {
    if (!r?.indicators) return r
    const m = r.market === 'KOSPI' || r.market === 'KOSDAQ' ? idx?.[r.market] : null
    return {
      ...r,
      indicators: { ...r.indicators, rs20: diff(r.indicators.ret20, m?.ret20), rs60: diff(r.indicators.ret60, m?.ret60) },
    }
  })
}

// ---------------------------------------------------------------------------
// 후보 W §2 — KOSPI100 캐시 풀 (KIS 호출 0 · 파일만 읽는다)
// ---------------------------------------------------------------------------

/**
 * 장후 유니버스 패스가 채운 `state/candles/<ticker>.json` 에서 캐시 풀 행을 만든다.
 *
 * ★ **가산적이다** — 어떤 실패도 **그 행 제외 + 사유 집계**로만 끝난다(던지지 않는다). 캐시가 전부
 *   없으면 결과는 거래량 풀만의 결과와 같다(`G-W3`).
 * ★ `refDate` 는 거래량 풀이 방금 KIS 에서 받은 마지막 봉 날짜다(달력 오판에 기대지 않는다). 단 거래량
 *   풀이 빈 날(`DM` 스냅샷 없음)은 달력의 직전 거래일이다 — 달력이 틀린 날(`AW`)엔 봉 날짜와 어긋나 캐시 풀 0
 *   (후보가 줄어드는 쪽 · 수용). `BD` 에 의해 실행일 미만이고, 여기서 `date <= refDate` 만 취하므로 실행일 봉은 어느 경로로도 안 들어온다.
 * ⚠️ `updatedAt` 은 **거부 전용**이다(장중 수동 수집의 부분 봉 차단) — 채택 근거는 마지막 봉 = refDate.
 *
 * @param {string|null} refDate `YYYYMMDD`
 * @param {Set<string>} exclude 거래량 풀 티커 — 겹치면 거래량 풀 행이 이긴다(`tradeValueRaw` 보유)
 * @param {Map<string, object[]>|null} bars `BJ-2` — 주면 채택 행의 봉을 담는다(1단계 웹 push 원천 · 반환 모양 불변)
 * @returns {{ rows: object[], rejected: Record<string, number> }}
 */
function readCachePool(refDate, exclude, universe = universeTickers(), bars = null) {
  const rows = []
  const rejected = {}
  const reject = (why) => (rejected[why] = (rejected[why] ?? 0) + 1)
  if (typeof refDate !== 'string' || !/^\d{8}$/.test(refDate)) return { rows, rejected }
  // refDate 15:30 KST = 06:30 UTC
  const closedAt = Date.UTC(Number(refDate.slice(0, 4)), Number(refDate.slice(4, 6)) - 1, Number(refDate.slice(6, 8)), 6, 30)
  for (const t of universe) {
    if (exclude.has(t.ticker)) continue
    let file
    try {
      file = readJSON(candleFilePath(t.ticker))
    } catch {
      reject('unreadable') // ⛔ 빈 배열로 접지 마라 — 손상과 "봉 없음" 은 다른 사실이다
      continue
    }
    if (!file || typeof file !== 'object') {
      reject('missing')
      continue
    }
    const D = Array.isArray(file.periods?.D) ? file.periods.D.filter((c) => String(c?.date) <= refDate) : []
    if (String(D.at(-1)?.date) !== refDate) {
      reject('notRefDate')
      continue
    }
    if (!(Date.parse(file.updatedAt) >= closedAt)) {
      reject('updatedBeforeClose')
      continue
    }
    // 거래량 풀과 같은 길이 규약(251). 봉 수 미달은 제외하지 않는다 — 지표가 null 이 되어
    // matchesCandidate 가 fail-closed 한다(현행 규약).
    const candles = D.slice(-PERIOD_PLAN.D.want)
    const close = candles.at(-1).close
    const name = t.name ?? (typeof file.name === 'string' ? file.name : null)
    // 거래량 풀이 순위 API 파라미터로 받는 것과 같은 하드필터 · ⛔ 유동성 절대 임계를 넣지 마라(§5 판정).
    if (!(isFiniteNum(close) && close >= MIN_PRICE && close <= MAX_PRICE) || isProductLike(name)) {
      reject('outOfFilter')
      continue
    }
    // price:null → closes[last] 대체(isUsablePrice 경로) · tradeValueRaw:null — ⛔ close×volume 추정 금지(E-7).
    // 손상 봉(형식이 깨진 원소)이 지표 계산에서 던져도 그 행만 빠진다 — 1단계를 죽이지 않는다(규칙 요약 2).
    let row = null
    try {
      row = rowFromCandles({ ticker: t.ticker, name, market: 'KOSPI', price: null, tradeValueRaw: null }, candles)
    } catch {
      row = null
    }
    if (row) {
      rows.push(row)
      bars?.set(t.ticker, candles)
    } else reject('outOfFilter')
  }
  return { rows, rejected }
}

/**
 * 오늘 국면의 활성 전략 키 — **로컬 파일 판독만**. 못 읽거나 비면 `null`(= 부합 분할 생략).
 * ⛔ `ensureLocalSeed` 를 부르지 마라 — 시딩 소유자는 build-plan 의 락 안쪽이다(Z-2·Z-3).
 * 여기서 fail-closed 하지 않는 이유: 빈 전략의 게이트는 build-plan 이 소유한다 · **정렬은 판정이 아니다.**
 */
function activeStrategyKeys(regime) {
  const r = resolveActiveStrategies({ regime }, loadSettings(), loadStrategies())
  if (r.list.length === 0) {
    process.stderr.write(`활성 전략 판독 불가·없음 — 부합 분할 생략, 현행 순서 (${r.warnings.join(' · ') || regime})\n`)
    return null
  }
  // 2단계가 배정하지 않는 전략(신규 진입 정지 · tp2 없음 등)은 부합으로 세지 않는다 —
  // 세면 그 전략에만 맞는 행이 15건 컷 앞자리를 차지하고 2단계에서 버려진다(사용자 판정 2026-10-14).
  // ⛔ 술어 사본 금지 — 적격성 소유자는 build-plan 의 `strategyEligible` 하나다.
  const keys = r.list.filter((x) => strategyEligible(x.strategy, regime)).map((x) => x.key)
  if (keys.length === 0) {
    process.stderr.write(`배정 가능한 활성 전략 없음(신규 진입 정지 등) — 부합 분할 생략, 현행 순서 (${regime})\n`)
    return null
  }
  return keys
}

/**
 * 보유로 정원이 찬 활성 전략 키 (후보 `CL` R8-1) — **로컬 파일 판독만**(KIS 0 · 락 획득 0 ·
 * ⛔ `ensureLocalSeed` 금지 — 이미 `main` 이 쥔 편성 락 안이다).
 * 판독 실패는 `null`(= 재정렬 생략). ⛔ 실패를 빈 `Set`(= 보유 0 · 찬 전략 없음)으로 접지 마라.
 * ⛔ 파티션은 `positionsPath(false)` 고정 — 1단계에는 드라이런 축이 없고 2단계 `build-plan` 이 읽는
 *    파일과 같아야 정렬과 배정이 갈라지지 않는다(드라이런 파일 판독·합산 금지).
 * 정원 손상·0 인 전략은 보유 0 이어도 찬 전략이다(2단계 잔여 0 과 같은 판정 · R5 동치).
 */
function capacityFullKeys(activeKeys) {
  if (!activeKeys?.length) return null
  const fail = (why) => {
    process.stderr.write(`보유·전략 판독 불가 — 정원 재정렬 생략, 현행 순서 (${why})\n`)
    return null
  }
  const strategies = loadStrategies()
  if (!strategies || typeof strategies !== 'object') return fail('strategies.json')
  const { holdings, why } = readLiveHoldings()
  if (!holdings) return fail(why)
  const full = new Set()
  const notes = []
  for (const k of activeKeys) {
    const h = strategyHeldCount(holdings, k, strategies)
    const cap = strategyCapacity(strategies[k]) ?? 0
    if (h >= cap) {
      full.add(k)
      notes.push(`${k} 보유 ${h}/정원 ${cap}`)
    }
  }
  if (notes.length > 0) process.stderr.write(`정원 찬 전략(보유 기준): ${notes.join(' · ')}\n`)
  return full
}

/**
 * 실거래 파티션 보유 판독 — `CL`(정원)·`CV`(예산) 정렬이 공유한다(실패 의미가 같아야 한다 · CV R1-2).
 * 부재·손상·비배열은 `{ why }` = 미지. ⛔ 빈 배열(= 보유 0)로 접지 마라 · ⛔ 파티션 `false` 고정.
 */
function readLiveHoldings() {
  let data
  try {
    data = readJSON(positionsPath(false))
  } catch (e) {
    return { why: `positions.json ${e.message}` }
  }
  if (!data || !Array.isArray(data.positions)) return { why: 'positions.json 부재·형식' }
  return { holdings: data.positions }
}

/**
 * 1단계 예산 정렬의 기준자산 (후보 `CV` R1) — 주문가능현금은 호출자(`main`)가 락 안에서 1회 조회해 넘긴다.
 * 보유 판독은 `capacityFullKeys` 와 같은 파일·같은 실패 의미(부재·손상·비배열 = 미지)다.
 * 판독 실패·기준자산 비양수는 `null`(= 재정렬 생략 · 현행 순서). ⛔ 미지를 0·어제 값·추정으로 메우지 마라.
 */
function budgetContext(orderableCash) {
  const fail = (why) => {
    process.stderr.write(`기준자산 판독 불가 — 예산 재정렬 생략, 현행 순서 (${why})\n`)
    return null
  }
  const strategies = loadStrategies()
  if (!strategies || typeof strategies !== 'object') return fail('strategies.json')
  const { holdings, why } = readLiveHoldings()
  if (!holdings) return fail(why)
  const baseEquityKRW = baseEquityOf(orderableCash, holdings)
  if (!(isFiniteNum(baseEquityKRW) && baseEquityKRW > 0)) return fail(`기준자산 ${baseEquityKRW}`)
  process.stderr.write(`예산 재정렬: 기준자산 ${baseEquityKRW.toLocaleString('ko-KR')}원\n`)
  return { baseEquityKRW, strategies }
}

/**
 * 15건 컷 앞의 정렬 (후보 W §4 · `CL` R8-2) — 키 = (자리 있는 전략 부합 → 정원 찬 전략에만 부합 →
 * 비부합, 그 안에서 `scoreForRegime` desc).
 * ★ 안정 분할이다: 점수 정렬 뒤 묶음으로 가르기만 해서 그룹 안 순서는 점수 그대로다.
 * ⛔ 어떤 행도 버리지 마라 — 정렬만 한다(정원 찬 전략 전용 행도 **뒤로** 민다 · 09:00 청산으로 자리가 날 수 있다).
 * ⛔ 술어 사본 금지 — 판정은 `matchesCandidate` 하나.
 * `activeKeys` 가 없으면(판독 실패·빈 목록) 현행 순서 그대로 · `matchedSize: null`.
 * `fullKeys` 가 `null` 이면(옛 3인자 호출 · 보유 판독 실패) 정원 재정렬 생략 · `deprioritizedSize: null`.
 * `CV` R3 — `budgetCtx` 가 있으면 부합 전략 **어느 것으로도** 1주를 못 사는 행(`poor`)을 정원 찬 행 뒤 ·
 *   비부합 앞으로 민다(제외 아님 — 1단계 가격은 전일 종가라 2단계 기준가와 다르다 · 최종 판정은 `planCandidate`).
 *   `null` 이면(옛 호출 · 기준자산 미지) 현행 순서 · `poorSize: null`.
 */
function rankCandidates(rows, regime, activeKeys, fullKeys = null, budgetCtx = null) {
  const filtered = filterByRegime(rows, regime)
  filtered.sort((a, b) => scoreForRegime(b, regime) - scoreForRegime(a, regime))
  if (!activeKeys?.length) {
    return { ordered: filtered, filteredSize: filtered.length, matchedSize: null, deprioritizedSize: null, poorSize: null }
  }
  // CV R2 — 가격 미지는 순위를 흔들지 않는다(true). pct 손상 키는 "그 키로는 못 산다"(2단계 거부와 같은 결론) ·
  //   ⛔ `Number(v) || 0` 세탁 · 20% clamp 금지(AC) · ⛔ 예산 산식 사본 금지(oneShareBudget 1벌).
  const affordable = (c) => {
    const p = c.indicators?.prevClose
    if (!(isFiniteNum(p) && p > 0)) return true
    return activeKeys.some((k) => {
      const pct = budgetCtx.strategies[k]?.position_size_pct
      return isFiniteNum(pct) && pct > 0 && matchesCandidate(c, k) && oneShareBudget(budgetCtx.baseEquityKRW, pct, p).oneShare
    })
  }
  const open = []
  const late = []
  const poor = []
  const rest = []
  for (const c of filtered) {
    if (!activeKeys.some((k) => matchesCandidate(c, k))) rest.push(c)
    else if (budgetCtx && !affordable(c)) poor.push(c)
    else if (fullKeys && !activeKeys.some((k) => !fullKeys.has(k) && matchesCandidate(c, k))) late.push(c)
    else open.push(c)
  }
  return {
    ordered: [...open, ...late, ...poor, ...rest],
    filteredSize: filtered.length,
    matchedSize: open.length + late.length + poor.length,
    deprioritizedSize: fullKeys ? late.length : null,
    poorSize: budgetCtx ? poor.length : null,
  }
}

/**
 * 거래량 풀 enrich 결과 → 캐시 풀 합집합 → 국면 필터 → 부합 분할 → 컷 (규칙 요약 1).
 * KIS 를 부르지 않는다(`G-W4`) — 캐시 풀은 파일만 읽는다.
 */
function assembleCandidates(enriched, { regime, limit, activeKeys = null, fullKeys = null, budgetCtx = null, universe, indexReturns = null, fallbackRefDate = null } = {}) {
  // DM R7 — 거래량 풀 행이 기준일을 못 줄 때(스냅샷 없는 날)만 달력 값(직전 거래일 `YYYYMMDD`)을 쓴다.
  //   빠지면 그날 캐시 풀까지 0 이다. 거래량 풀 유래 값이 있으면 그것이 이긴다(정상일 동작 불변).
  const refDate = enriched.reduce((m, r) => {
    const d = r?.indicators?.asOf
    return typeof d === 'string' && (m === null || d > m) ? d : m
  }, null) ?? fallbackRefDate
  if (universe === undefined) {
    universe = universeTickers()
    if (universe.length === 0) process.stderr.write('KOSPI100 마스터 캐시 없음·판독 실패 — 캐시 풀 0행\n')
  }
  const poolBars = new Map() // `BJ-2` — 캐시 풀 채택 행의 봉(1단계 웹 push)
  const cache = refDate
    ? readCachePool(refDate, new Set(enriched.map((r) => r.ticker)), universe, poolBars)
    : { rows: [], rejected: {} }
  const { ordered, filteredSize, matchedSize, deprioritizedSize, poorSize } = rankCandidates(
    applyRelativeStrength([...enriched, ...cache.rows], indexReturns),
    regime,
    activeKeys,
    fullKeys,
    budgetCtx,
  )
  return {
    top: ordered.slice(0, limit),
    filteredSize,
    matchedSize,
    deprioritizedSize,
    poorSize,
    universeCache: cache.rows.length,
    universeCacheRejected: cache.rejected,
    poolBars,
  }
}

function filterByRegime(rows, regime) {
  return rows.filter((r) => {
    if (r.priceVsMA20Pct == null) return false
    // ⚠️ **유동성 하한은 없다** (후보 E-7 · 2026-09-14). pool 이 전 거래일 거래량 상위 30/시장(`DM` 장후 스냅샷)이라
    //    구조가 대신한다. ⛔ `tradeValueRaw` 로 컷을 넣지 마라 — 단위 미확정(위 volumeRank 주석) ·
    //    `G-E7b` 가 이 불변을 잰다. 절대 임계 도입은 후보 W 소유.
    switch (regime) {
      case 'UPTREND':
        return r.priceVsMA5Pct != null && r.priceVsMA5Pct > 0 && r.priceVsMA20Pct > -2
      case 'SIDEWAYS':
        return Math.abs(r.priceVsMA20Pct) <= 3
      case 'CORRECTION':
        return r.priceVsMA20Pct >= -5 && r.priceVsMA20Pct <= 2
      case 'DOWNTREND':
        // CN R5 — 상대강도를 모르는 행은 정렬 기준이 없다(전략 조건도 fail-closed 다).
        return r.indicators?.rs20 != null && r.indicators?.rs60 != null
      default:
        return true
    }
  })
}

/**
 * 재무 캐시 워밍 (AG §2.2.1) — **2단계의 소요를 유계로 만드는 최적화다. 게이트가 아니다.**
 *
 * 재무 D 게이트는 `build-plan` 이 **마지막**에 보고 캐시 미스면 종목당 KIS 6건이다. 워밍이
 * 없으면 09:03 2단계가 최악 +90건·+112초가 되어 데몬 자동 START 와 정면으로 겹친다. 재무는
 * **전일 데이터**라 08:30 에 채워도 판정이 바뀌지 않는다.
 *
 * **소유자가 이 파일인 이유:** 이 프로세스가 이미 후보 목록을 갖고, 이미 build-plan 락을
 * 쥐고 있으며, **같은 in-process limiter** 를 쓴다. 새 프로세스를 띄우면 limiter 가 갈라져
 * 합산 호출이 한도를 넘고 `EGW00201` 이 난다.
 *
 * ⛔ **결과로 후보를 거르지 마라** — 재무 D 게이트의 소유자는 `build-plan` 하나다(규칙이 두 벌이
 *    되면 갈라진다). 여기서는 **캐시만 채운다.**
 * ⛔ `{ refresh: true }` 금지 — 매일 전 종목 재수집이면 KIS 90건/일이 상설로 늘어난다.
 * ★ **실패는 전부 삼킨다**(종목별 try + 호출부 바깥 try). 워밍 실패의 대가는 2단계가 예전처럼
 *   미스를 물고 가는 것뿐이고, exit code 를 바꾸면 **선발 결과가 워밍 때문에 죽는다**(실패 모드 #19).
 *
 * 히트/수집 구분은 **반환값의 `fetchedAt`** 으로 잰다 — 소요 시간 같은 대리 지표가 아니다.
 * `incomplete` 는 캐시되지 않은 채 반환되므로(다음 실행이 재시도한다) 수집이 아니라 실패로 센다.
 */
export async function warmFundamentals(tickers, { fundamentalsOf = getFundamentals, startedAt = Date.now() } = {}) {
  let hit = 0
  let collected = 0
  let failed = 0
  for (const ticker of tickers) {
    try {
      const d = await fundamentalsOf(ticker)
      if (!d || d.incomplete) failed += 1
      else if (isFiniteNum(d.fetchedAt) && d.fetchedAt >= startedAt) collected += 1
      else hit += 1
    } catch {
      failed += 1
    }
  }
  return { total: tickers.length, hit, collected, failed }
}

function scoreForRegime(r, regime) {
  // tradeValueRaw 는 단위 미확정이지만 **거래량 풀 행끼리는 같은 단위**라 log10 항은 상수 이동 —
  // 그 안의 정렬 순서에 영향이 없다(G-E7c). ⛔ 임계 비교로 승격하지 마라.
  // 캐시 풀 행(`W` §2)은 null → 0 이라 **같은 부합 그룹 안에서 거래량 풀 행 뒤에 선다** — 수용한 편향(`W` §4-5).
  // ⛔ 추정값(close×volume)으로 메우지 마라(E-7).
  const trade = r.tradeValueRaw ?? 0
  const mom5 = r.change5DPct ?? 0
  const above20 = r.priceVsMA20Pct ?? 0
  if (regime === 'UPTREND') return mom5 * 2 + above20 + Math.log10(trade + 1)
  if (regime === 'CORRECTION') return -Math.abs(above20) + Math.log10(trade + 1)
  // CN R5 — 지수 대비 강한 순. filterByRegime 이 두 값의 존재를 이미 보장한다.
  if (regime === 'DOWNTREND') return r.indicators.rs60 + r.indicators.rs20
  return -Math.abs(above20) + Math.log10(trade + 1) // SIDEWAYS
}

async function main() {
  // DOWNTREND — 신규 진입 금지 (§7.9 · 운영규칙 3). KIS 호출·락 획득 앞에서 즉시 반환한다.
  //  ★ top-level 이 아니라 main() 안이어야 하는 이유:
  //    test-gate 가 `await import('./screen-candidates.mjs')` 를 하는 시점에 argv 에
  //    `--regime DOWNTREND` 가 흘러들면 top-level 분기는 게이트 프로세스를 통째로 죽인다.
  //    CLI 진입점 가드 뒤로 main() 만 옮긴 것으로는 부족하다 — 분기도 함께 안쪽으로.
  // CN R4 · CN-4 R3 — 하락장 매핑에 활성 전략이 있을 때만 통과한다(P2). 판독은 로컬 파일만(락·KIS 전) ·
  //  실패·부재·`[]` = 목록 빔 = 현행 반환(⛔ 판독 실패를 "활성" 으로 접지 마라 · ⛔ 시딩을 넣지 마라 —
  //  락 안쪽 시딩은 build-plan 소유).
  // 후보 EI §12.4-1 — 하락장 신고가 뒤 재눌림은 1단계 풀이 아니라 2단계 머리 신호 파일이 입력이다(별도 흐름) →
  //  EI 만 매핑한 날도 1단계 KIS 를 쓰지 않는다(빈 1단계 · 2단계 정상 진행). 그날은 매핑이 켜져 있으므로 `reason`(=
  //  "신규 진입 금지" 알림의 판정 원천 · premarket CN R13)을 싣지 않는다 — 실으면 진입하는 날에 금지라고 알린다.
  //  후보 FT-E §12.4-1 — 투매일 반등도 같은 별도 흐름이다(별도 흐름 키 2개를 뺀 목록이 빔 → 조기 반환).
  if (REGIME === 'DOWNTREND' && resolveActiveStrategies({ regime: 'DOWNTREND' }, loadSettings(), loadStrategies()).list.filter((x) => x.key !== DOWNTREND_SECOND_PULLBACK_KEY && x.key !== DOWNTREND_PANIC_REBOUND_KEY).length === 0) {
    const eiOnly = resolveActiveStrategies({ regime: 'DOWNTREND' }, loadSettings(), loadStrategies()).list.length > 0
    process.stdout.write(
      JSON.stringify(
        {
          // ⚠️ **KST 다.** 옛 코드는 `new Date().toISOString()`(UTC)이라 08:30 KST 에 **어제
          //    날짜**를 냈고, AG 2단계의 `asOfDate === 오늘` 게이트가 DOWNTREND 인 날마다
          //    `stage1-missing` 으로 막았다(§5 "DOWNTREND 에도 2단계는 빈 계획을 만든다" 위반).
          asOfDate: kstParts().isoDate,
          regime: 'DOWNTREND',
          candidates: [],
          ...(eiOnly ? {} : { reason: 'DOWNTREND 국면 — 신규 진입 금지' }),
        },
        null,
        2,
      ) + '\n',
    )
    return
  }

  // ⚠️ **데몬 상호배제 (G-D59).** build-plan 과 같은 락을 잡는다 — write-then-check.
  //    락 안에서 KIS 를 부르므로 GUI 자동 START 는 지연 상한(`AUTO_START_DEFER_DEADLINE_MIN`)까지 지연 재시도된다.
  //    실패 메시지는 acquireBuildPlanLock 이 낸다("데몬이 실행 중" · "편성이 이미 실행 중").
  //    BG-2 규칙 28 — KIS 한도 임대(guest)로 도는 장전 브리핑 자식만 데몬 거부를 면제한다(칸을 나눠 쓰므로
  //    손절 감시 시세가 밀리지 않는다). 그 밖의 실행은 오늘처럼 거부.
  try {
    acquireBuildPlanLock({ allowDaemon: limiterRole() === 'guest' })
  } catch (e) {
    process.stderr.write(`${e.message}\n`)
    process.exit(1)
  }

  // 후보 `DM` — 거래량 풀 = 장후 스냅샷(전 거래일 거래량 상위). ⛔ 여기서 volume-rank 를 부르지 마라(폴백 포함).
  const runDay = new Date()
  const vp = readVolumePool(runDay, { markets: MARKETS })
  const pools = vp.rows
  if (vp.reason) {
    process.stderr.write(`거래량 풀 없음 (${vp.reason}${vp.sessionDate ? ` · 스냅샷 ${vp.sessionDate}` : ''}) — 오늘은 KOSPI100 캐시 풀만\n`)
  } else {
    process.stderr.write(`거래량 풀 — 장후 스냅샷 ${vp.sessionDate} · ${pools.length}종목\n`)
  }
  // 종목당 3회 · 0.8건/초 → 60종목 이면 약 225초.
  process.stderr.write(
    `원시 후보 ${pools.length}개 — 250봉 3회 지표 계산 중 (약 ${Math.round(pools.length * 3 / 0.8)}초 소요)\n`,
  )

  // 전일 종가 대체 건수 (§2.2). 08:30 동시호가에서 `stck_prpr = 0` 이 오는지 실측 없이는
  // 알 수 없었던 값이고, 전 종목 조용한 탈락과 "정말 후보가 없는 날" 을 가르는 유일한 단서다.
  const priceFallbacks = pools.filter((c) => !isUsablePrice(c.price)).length
  if (priceFallbacks > 0) {
    process.stderr.write(`현재가 결측·0 → 전일 종가 대체 ${priceFallbacks}/${pools.length}종목\n`)
  }

  const enriched = []
  const sink = new Map()
  for (const c of pools) {
    const r = await enrich(c, { sink })
    if (r) enriched.push(r)
  }
  // 후보 W — 캐시 풀 합집합 · 부합 분할 (KIS 호출 0 · 실패는 그 행만 제외).
  // 후보 CL R8 — 보유로 정원이 찬 전략에만 맞는 행은 부합 묶음 맨 뒤로(제외 아님 · 로컬 파일 판독만).
  const activeKeys = activeStrategyKeys(REGIME)
  // CN R3 — 지수 수익률(상대강도 기준)은 premarket 이 넘긴 지표 파일에서(KIS +0 · 판독 실패 = null).
  const indexReturns = loadIndexReturns(INDICATORS_PATH)
  // 후보 CV R1 — 1주도 못 사는 행을 뒤로 미는 기준자산. KIS +1건(편성 락 안 · limiter 경유 · 재시도 없음).
  //   ⛔ 실패를 던지지 마라 — 정렬 보조 조회가 1단계 exit code(BH 75 재시도·실패 알림)를 바꾸면 안 된다.
  let budgetCtx = null
  try {
    const { orderableCash } = await getOrderableCash()
    budgetCtx = budgetContext(orderableCash)
  } catch (e) {
    process.stderr.write(`기준자산 판독 불가 — 예산 재정렬 생략, 현행 순서 (${e.message})\n`)
  }
  const fallbackRefDate = kstParts(previousTradingDay(runDay)).isoDate.replaceAll('-', '')
  const a = assembleCandidates(enriched, { regime: REGIME, limit: LIMIT, activeKeys, fullKeys: capacityFullKeys(activeKeys), budgetCtx, indexReturns, fallbackRefDate })
  const top = a.top
  process.stderr.write(
    `KOSPI100 캐시 풀 채택 ${a.universeCache} · 제외 ${JSON.stringify(a.universeCacheRejected)} · 부합 ${a.matchedSize ?? '생략'}` +
      ` · 정원 뒤로 ${a.deprioritizedSize ?? '생략'} · 예산 뒤로 ${a.poorSize ?? '생략'}\n`,
  )

  const out = {
    asOfDate: kstParts().isoDate,
    regime: REGIME,
    markets: MARKETS,
    poolSize: pools.length,
    filteredSize: a.filteredSize,
    // 관측용(후보 W §4-7). ⛔ 후보 행에 poolSource 를 싣지 마라 — 계획으로 전파돼 apply-plan 스키마에 닿는다.
    poolSizes: { volumeRank: pools.length, universeCache: a.universeCache, universeCacheRejected: a.universeCacheRejected },
    // 관측용(DM R6) — reason 이 있으면 그날 거래량 풀 0. ⛔ 후보 행에 싣지 마라.
    volumePool: { sessionDate: vp.sessionDate, reason: vp.reason },
    matchedSize: a.matchedSize,
    // 관측용(CL R8-5 · 컷 전 기준) — null = 재정렬 생략 · 0 = 판독 성공·뒤로 민 행 0. ⛔ 후보 행에 플래그 금지.
    deprioritizedByCapacity: a.deprioritizedSize,
    // 관측용(CV R4) — null = 기준자산 미지로 재정렬 생략 · 0 = 판독 성공·뒤로 민 행 0. ⛔ 후보 행에 플래그 금지.
    deprioritizedByBudget: a.poorSize,
    filters: {
      minPriceKRW: MIN_PRICE,
      maxPriceKRW: MAX_PRICE,
    },
    candidates: top,
  }
  process.stdout.write(JSON.stringify(out, null, 2) + '\n')

  // `BI` — top 후보의 D봉을 GUI 상세 차트 캐시에 남긴다(이미 받은 봉 · KIS +0).
  //   ★ 산출물 확정 **뒤** · exit code 무관 — 표시용 캐시 실패가 그날 선발을 죽이면 안 된다.
  //   ⛔ pools 로 넓히지 마라(포착 후보는 top 의 부분집합) · ⛔ stdout 금지(premarket 이 파싱한다).
  const pushRows = [] // `BJ` — 맨 끝 push 블록이 올린다
  let written = 0
  let pooled = 0 // `BJ-2` — 캐시 풀에서 올린 종목 수
  try {
    let unchanged = 0
    let failed = 0
    let fromCache = 0
    for (const c of top) {
      // 후보 W — 캐시 풀 행은 봉을 받지 않았다(파일이 원천) · 이번에 받은 거래량 풀 종목만 쓴다.
      if (!sink.has(c.ticker)) {
        fromCache += 1
        // `BJ-2` — 캐시 풀 후보도 웹에 올린다. 장후 유니버스 패스는 로컬에만 쓰므로 Supabase 에 이 종목 행이
        //   없을 수 있다(10-29 실측). 이미 읽은 봉이라 KIS·파일 재판독 0 · 로컬 캐시엔 쓰지 않는다.
        const bars = a.poolBars?.get(c.ticker)
        if (bars) {
          pooled += 1
          pushRows.push(...candleRows(c.ticker, 'D', bars))
        }
        continue
      }
      const r = cacheDailyCandles(c.ticker, c.name, sink.get(c.ticker))
      // `BJ` — 새로 쓴 종목만 웹에 올린다. 입력 봉(sink)이면 충분하다: mergedD 에만 있는 봉은
      //   입력 창보다 오래된 봉 = 장후 정산이 이미 올린 봉이다. unchanged 는 이미 올라가 있다.
      if (r.written) {
        written += 1
        pushRows.push(...candleRows(c.ticker, 'D', sink.get(c.ticker)))
      } else if (r.reason === 'unchanged') unchanged += 1
      else failed += 1
    }
    process.stderr.write(`캔들 캐시 ${top.length}종목 — 기록 ${written} · 변화없음 ${unchanged} · 실패 ${failed} · 캐시 풀 ${fromCache}\n`)
  } catch (e) {
    process.stderr.write(`캔들 캐시 생략 (${e.message})\n`)
  }

  // ★ **산출물이 확정된 뒤에** 워밍을 돈다(§2.2.1 규칙 1) — 순서가 뒤집히면 워밍 지연·예외가
  //   선발 결과를 죽인다. 대상은 출력된 후보뿐이다(⛔ pool 전체로 넓히면 60×6 = 360건).
  //   ⛔ stdout 에 쓰지 마라 — premarket 이 이 출력을 JSON 으로 파싱한다.
  try {
    const w = await warmFundamentals(top.map((c) => c.ticker))
    process.stderr.write(`재무 워밍 ${w.total}종목 — 히트 ${w.hit} · 수집 ${w.collected} · 실패 ${w.failed}\n`)
  } catch (e) {
    process.stderr.write(`재무 워밍 생략 (${e.message})\n`)
  }

  // `BJ` — 포착 후보 D봉을 웹(Supabase candles)에도 올린다. 표시용이라 **맨 끝**이다:
  //   워밍(2단계가 쓰는 재무 캐시)보다 덜 중요한 쪽이 더 중요한 쪽을 늦추면 안 된다.
  //   ⛔ stdout 금지(premarket 이 JSON 으로 파싱 — 한 줄이면 그날 1단계 실패) · exit code 무관.
  //   동적 import — 게이트가 이 파일을 import 하는 것만으로 미러 모듈을 끌어오지 않게.
  try {
    if (pushRows.length === 0) {
      process.stderr.write('캔들 push 대상 없음\n')
    } else {
      const { pushCandles } = await import('../engine/mirror/candles.mjs')
      const p = await pushCandles(pushRows, {
        log: (m) => process.stderr.write(`  [mirror] ${m}\n`),
        budgetMs: STAGE1_CANDLE_PUSH_BUDGET_MS,
      })
      if (p.skipped) process.stderr.write(`캔들 push 생략 (${p.skipped})\n`)
      else if (p.error) process.stderr.write(`캔들 push 실패 ${p.pushed}/${pushRows.length}행 (${p.error})\n`)
      else process.stderr.write(`캔들 push ${p.pushed}행 (기록 ${written}종목 · 캐시 풀 ${pooled}종목)\n`)
    }
  } catch (e) {
    process.stderr.write(`캔들 push 생략 (${e.message})\n`)
  }
}

// ★ 테스트 지점 — computeIndicators 는 순수 함수라 게이트가 직접 부른다.
export {
  activeStrategyKeys,
  applyRelativeStrength,
  assembleCandidates,
  capacityFullKeys,
  computeIndicators,
  enrich,
  fetchCandlesResilient,
  filterByRegime,
  loadIndexReturns,
  rankCandidates,
  readCachePool,
  volumeRank,
  rowFromCandles,
  scoreForRegime,
}

// CLI 로 직접 실행할 때만 main() — test-gate 가 이 파일을 import 하는 순간 KIS 를 부르지 않게.
import { pathToFileURL } from 'node:url'
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    process.stderr.write(`[screen-candidates] ${e.message}\n`)
    // 일시 장애면 75(BH R2). 락 획득 실패는 위에서 따로 exit 1 이다(영구).
    process.exit(exitCodeFor(e))
  })
}
