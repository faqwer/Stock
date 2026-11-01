#!/usr/bin/env node
/**
 * 섹터 지도 산출 — KOSPI100 업종별 시가총액·등락률 + KOSPI 업종 지수 띠 (후보 `DH`)
 *   docs/WORK-2026-10-30-sector-heatmap.md §4
 *
 *     node --env-file=.env scripts/sector-map.mjs     # 수동 복구용 — settle-day 끝 블록과 같은 runSectorMap()
 *     node --env-file=.env scripts/sector-map.mjs --intraday EARLY|JUST_CLOSED
 *                                                     # 장중 2장(후보 `DI` §4) — GUI 슬롯이 부른다 · KIS 임대 guest 필수
 *                                                     # (env 이름은 limiter 의 LIMITER_ROLE_ENV — 리터럴은 limiter 하나 · G-BG7)
 *
 * ⚠️ **표시 전용이다.** 매매 판정 축(engine/·build-plan·apply-plan 등)은 이 파일·산출물을 0줄 읽는다
 * (불변식 1 · `G-DH1`). 섹터 흐름 신호는 `DG` 검증이 *근거 없음* 으로 판정했다.
 *
 * 판독 순서(§4 B — ⛔ 바꾸지 마라 · KIS 호출은 맨 마지막):
 *   A2 날짜 → B1 마스터(cache/master · 읽기만) → B2 분류 → B3 캔들 → B4 0종목이면 중단 → B5 업종 띠(KIS 1건)
 *   → B6 이름 → B7 원자적 쓰기. 앞 단계에서 멈추면 KIS 0건 · 파일 무접촉.
 * 드라이런 축 없음(A3) — 시장 사실이라 `--dry-run` 정산도 같은 파일을 쓴다.
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

import { isRegularSession, isTradingDay, kstParts, marketPhase } from '../engine/calendar.mjs'
import { runningDaemonPid } from '../engine/daemonPid.mjs'
import { httpTimeoutMs } from '../engine/httpTimeout.mjs'
import { readJSON, statePath, writeJSON } from '../engine/state.mjs'
import { closeOf } from '../engine/summary.mjs'
import { MASTER_PART2_LEN, masterZipPath, unzipFirstEntry } from './core-monthly.mjs'
import { candleFilePath } from './fetch-candles.mjs'

/**
 * KOSPI200 섹터 코드(마스터 part2 `[18]`) → 이름. 2026-10-30 사용자 승인 · R0-1 (KRX KOSPI200 섹터지수 11종 공식 이름).
 * ⛔ 추정 이름을 더하지 마라 — 표에 없는 코드(`0` 포함)는 '미분류'.
 */
export const K200_SECTOR_NAME = Object.freeze({
  1: '건설',
  2: '중공업',
  3: '철강/소재',
  4: '에너지/화학',
  5: '정보기술',
  6: '금융',
  7: '생활소비재',
  8: '경기소비재',
  9: '산업재',
  A: '헬스케어',
  B: '커뮤니케이션서비스',
})
const UNCLASSIFIED = '미분류'

/**
 * part2 칸 오프셋(R0-2 · 2026-10-30 실측 통과 · KIS 공식 field_specs 누적합).
 * 상장주수 단위 = 천주(k=1000 에서 비 중앙값 1.0000 · 100/100 이 ±3% 이내). 시가총액 칸은 쓰지 않는다(크기는 상장주수×종가).
 */
const SHARES_SLICE = [113, 128]
const SHARES_UNIT = 1000

/** 캔들 원천과 같은 필터(`fetch-candles.mjs::universeTickers`) — 영숫자 단축코드는 캔들이 없다(R0-4 `0126Z0`). */
const TICKER_RE = /^\d{6}$/

const MASTER_OLD_DAYS = 45
const BAND_TR_ID = 'FHPUP02140000'

/**
 * 장중 시세(후보 `DI` §1.1) — 관심종목(멀티종목) 시세. 1회 최대 30종목(`FID_INPUT_ISCD_1..30`) · 연속조회 없음.
 * 시가총액 순위 API 는 1회 30행 고정이라 기각됐다(U4). ⛔ 이 API 를 장후 지도 원천으로 쓰지 마라(U5).
 */
const QUOTE_TR_ID = 'FHKST11300006'
const QUOTE_PATH = '/uapi/domestic-stock/v1/quotations/intstock-multprice'
const QUOTE_BATCH = 30
const INTRADAY_PHASES = ['EARLY', 'JUST_CLOSED']

const round2 = (x) => Number(x.toFixed(2))

/**
 * 분류(B2). 중분류는 제조업에만 채워진다 — 있으면 중분류, 없으면 대분류, 둘 다 없거나 형식 밖이면 null(=미분류).
 */
export function krxSectorCode(big, mid) {
  const ok = (v) => typeof v === 'string' && /^\d{4}$/.test(v) && v !== '0000'
  if (ok(mid)) return mid
  if (ok(big)) return big
  return null
}

/**
 * 마스터 텍스트 → KOSPI100 행(B1). 6자리 숫자가 아닌 KOSPI100 티커는 `skipped` 로만 돌려준다.
 * 상장주수가 유한 양의 정수가 아니면 `shares: null`(크기 없음 → 호출부가 제외 · ⛔ 메우지 않는다).
 */
export function parseSectorMaster(text) {
  const rows = []
  const skipped = []
  for (const row of text.split(/\r?\n/)) {
    if (row.length <= MASTER_PART2_LEN) continue
    const p2 = row.slice(-MASTER_PART2_LEN)
    if (p2[19] !== 'Y') continue
    const p1 = row.slice(0, row.length - MASTER_PART2_LEN)
    const ticker = p1.slice(0, 9).trim()
    const name = p1.slice(21).trim()
    if (!TICKER_RE.test(ticker)) {
      skipped.push(`${ticker} ${name}`.trim())
      continue
    }
    // 공백·비숫자를 Number() 로 세탁하지 않는다 — Number('   ') 는 0 이다.
    const raw = p2.slice(...SHARES_SLICE).trim()
    const n = /^\d+$/.test(raw) ? Number(raw) : NaN
    rows.push({
      ticker,
      name,
      krx: krxSectorCode(p2.slice(3, 7), p2.slice(7, 11)),
      k200: p2[18],
      sharesK: Number.isSafeInteger(n) && n > 0 ? n : null,
    })
  }
  return { rows, skipped }
}

/**
 * 종목 행(B3). 등락률은 `closeOf` 를 그대로 탄다 — 종가 판정 사본 금지(BR-2 · 불변식 4).
 * 크기는 D 마지막 봉 close(날짜 무관 · 규모 표시). 크기가 없으면 null(제외).
 */
export function stockRow(m, candle, todayYmd) {
  const D = Array.isArray(candle?.periods?.D) ? candle.periods.D : null
  const sizePrice = D?.length ? D[D.length - 1]?.close : undefined
  if (m.sharesK === null || typeof sizePrice !== 'number' || !Number.isFinite(sizePrice) || sizePrice <= 0) return null
  const c = closeOf({ lastPrice: null, avgPrice: null }, D, todayYmd, candle?.updatedAt)
  let close = null
  let changePct = null
  if (c.source === 'CANDLE') {
    close = c.price
    const prevClose = D[D.length - 2].close // closeOf 가 CANDLE 판정에서 앞 봉 유효성을 이미 확인했다
    changePct = round2(((close - prevClose) / prevClose) * 100)
  }
  return {
    ticker: m.ticker,
    name: typeof candle?.name === 'string' && candle.name.trim() ? candle.name.trim() : m.name,
    k200: m.k200,
    krx: m.krx,
    marketCapKRW: Math.round(m.sharesK * SHARES_UNIT * sizePrice),
    close,
    changePct,
    closeReason: c.source === 'CANDLE' ? null : c.reason,
  }
}

/** 엄격한 숫자 판독 — 숫자 문자열이 아니면 null. ⛔ Number('') = 0 세탁 금지(가격 0 이 칸 크기·등락률로 새면 거짓이다). */
const NUM_RE = /^-?\d+(\.\d+)?$/
const strictNum = (v) => (typeof v === 'string' && NUM_RE.test(v.trim()) ? Number(v) : null)

/**
 * 장중 종목 행(DI §4 B5). `q` 는 KIS 응답 행(외부 입력) · `isLive` 는 `build-plan.mjs::quoteIsLive`(호출부가 넘긴다 —
 * 이 파일은 settle-day 가 import 하므로 build-plan 그래프를 장후 경로에 정적으로 싣지 않는다).
 * 크기 = 상장주수 × 현재가(현재가가 유한 양수가 아니면 제외 · 메우지 않는다).
 * 색 = 시가가 형성됐고 전일 종가가 유한 양수일 때만 · 아니면 회색(`NOT_LIVE`). 가격 두 개로 계산한다(`prdy_ctrt` 미사용).
 */
export function intradayStockRow(m, q, isLive) {
  const price = strictNum(q?.inter2_prpr)
  if (m.sharesK === null || price === null || !(price > 0)) return null
  const prevClose = strictNum(q?.inter2_prdy_clpr)
  const live = isLive({ open: strictNum(q?.inter2_oprc) }) === true && prevClose !== null && prevClose > 0
  const nm = typeof q?.inter_kor_isnm === 'string' ? q.inter_kor_isnm.trim() : ''
  return {
    ticker: m.ticker,
    name: nm || m.name,
    k200: m.k200,
    krx: m.krx,
    marketCapKRW: Math.round(m.sharesK * SHARES_UNIT * price),
    close: live ? price : null,
    changePct: live ? round2(((price - prevClose) / prevClose) * 100) : null,
    closeReason: live ? null : 'NOT_LIVE',
  }
}

/**
 * 업종 띠 정규화(B5). `output2` 는 외부 입력 — 행 단위로 검증한다.
 * 필터 = KOSPI 산업 22업종(0005~0030 − 0021 금융 상위 집계 − 0027 제조 상위 집계).
 * @returns {{ band: Array, names: Map<string,string>, signMismatch: number }} names 는 필터 전 전체 행(B6 ①)
 */
export function normalizeBand(output2) {
  const names = new Map()
  const band = []
  let signMismatch = 0
  for (const r of output2) {
    const code = typeof r?.bstp_cls_code === 'string' ? r.bstp_cls_code.trim() : ''
    if (!/^\d{4}$/.test(code)) continue
    const nm = typeof r.hts_kor_isnm === 'string' ? r.hts_kor_isnm.trim() : ''
    if (nm) names.set(code, nm)
    const n = Number(code)
    if (n < 5 || n > 30 || code === '0021' || code === '0027') continue
    const rawPct = r.bstp_nmix_prdy_ctrt
    let changePct = typeof rawPct === 'string' && rawPct.trim() !== '' && Number.isFinite(Number(rawPct)) ? Number(rawPct) : null
    const sign = String(r.prdy_vrss_sign ?? '')
    // R0-3 실측은 음수 문자열이지만 계약이 아니다 — 부호 칸과 어긋나면 그 행 값을 믿지 않는다.
    if (changePct !== null && ((['4', '5'].includes(sign) && changePct > 0) || (['1', '2'].includes(sign) && changePct < 0))) {
      changePct = null
      signMismatch += 1
    }
    const rawTv = r.acml_tr_pbmn
    const tv = typeof rawTv === 'string' && rawTv.trim() !== '' ? Number(rawTv) : NaN
    band.push({ code, name: nm || null, changePct, tradeValueMillionKRW: Number.isFinite(tv) && tv >= 0 ? tv : null })
  }
  band.sort((a, b) => a.code.localeCompare(b.code))
  return { band, names, signMismatch }
}

/** 기본 인증 — 테스트가 갈아 끼운다(앱키·토큰은 헤더로만 · 로그·산출물에 싣지 않는다). */
async function defaultAuth(trId) {
  const { kisConfig, getToken, commonHeaders } = await import('../engine/kis/auth.mjs')
  const kis = kisConfig()
  const token = await getToken(kis)
  return { baseUrl: kis.baseUrl, headers: commonHeaders(kis, token, trId) }
}

/**
 * KIS GET 1건(업종 띠·장중 시세 공용). 재시도 없음. 실패 사유는 e.name·HTTP 상태·msg1 까지만 — URL·헤더를 싣지 않는다.
 * 순서 = 토큰(getAuth) → acquire() → fetch (BG-2 규칙 40 — 만료 토큰 발급이 칸 안에서 나가면 요청이 상대 칸으로 밀린다).
 */
async function kisGet(fetchImpl, getAuth, trId, path, params) {
  let auth
  try {
    auth = await getAuth(trId)
  } catch (e) {
    throw new Error(`인증 실패(${e?.name ?? 'Error'})`)
  }
  const url = new URL(`${auth.baseUrl}${path}`)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  const { acquire } = await import('../engine/kis/limiter.mjs')
  let res
  let j
  try {
    // rate limiter 경유 필수 — 데몬과 겹치지 않는 시점이어도 예산 규약은 같다.
    await acquire()
    res = await fetchImpl(url, { headers: auth.headers, signal: AbortSignal.timeout(httpTimeoutMs('KIS_QUOTE_TIMEOUT_MS', 5_000)) })
    if (res?.status !== 200) throw Object.assign(new Error(`HTTP ${res?.status}`), { safe: true })
    j = await res.json()
  } catch (e) {
    throw new Error(e?.safe ? e.message : `요청 실패(${e?.name ?? 'Error'})`)
  }
  if (j?.rt_cd !== '0') throw new Error(`rt_cd=${String(j?.rt_cd).slice(0, 8)} ${String(j?.msg1 ?? '').slice(0, 100)}`.trim())
  return j
}

/** 업종 띠 원천(KIS 1건 · 날짜 인자 없음 = 호출 시점 값). */
async function fetchBandRows(fetchImpl, getAuth) {
  const j = await kisGet(fetchImpl, getAuth, BAND_TR_ID, '/uapi/domestic-stock/v1/quotations/inquire-index-category-price', {
    FID_COND_MRKT_DIV_CODE: 'U',
    FID_INPUT_ISCD: '0001',
    FID_COND_SCR_DIV_CODE: '20214',
    FID_MRKT_CLS_CODE: 'K',
    FID_BLNG_CLS_CODE: '0',
  })
  if (!Array.isArray(j.output2)) throw new Error('output2 가 배열이 아니다')
  return j.output2
}

/**
 * 마스터 판독(DH B1 · 장후·장중 공용). 읽기만(소유자 core-monthly · 다운로드·쓰기 0).
 * @returns {null | { rows, masterMTime: Date, warnings: Array }} null = MASTER_MISSING(로그는 여기서 남긴다)
 */
function readMaster(now, log) {
  const zipPath = masterZipPath()
  let text
  let masterMTime
  try {
    if (!existsSync(zipPath)) throw new Error('파일 없음')
    masterMTime = statSync(zipPath).mtime
    text = new TextDecoder('euc-kr').decode(unzipFirstEntry(readFileSync(zipPath)))
  } catch (e) {
    log(`   섹터 지도 생략(MASTER_MISSING): 종목마스터 판독 불가 — ${e instanceof Error ? e.message : String(e)}`)
    return null
  }
  const warnings = []
  const ageDays = Math.floor((now.getTime() - masterMTime.getTime()) / 86_400_000)
  if (ageDays > MASTER_OLD_DAYS) warnings.push({ code: 'MASTER_OLD', count: ageDays, message: `종목마스터가 ${ageDays}일 전 것 — 분류가 낡았을 수 있음` })
  const { rows, skipped } = parseSectorMaster(text)
  if (skipped.length) {
    warnings.push({ code: 'TICKER_FORMAT', count: skipped.length, message: `6자리 숫자가 아닌 티커 ${skipped.length}종목 제외(캔들 원천 없음): ${skipped.join(' · ')}` })
  }
  return { rows, masterMTime, warnings }
}

/**
 * 업종 이름(DH B6) + 문서 조립 + 원자적 쓰기(장후·장중 공용 · 쓰기 지점 1곳).
 * `phase` 는 언제나 싣고 `priceAt` 은 장중 2장만(DI §4 D · `schema: 1` 유지 — 올리면 옛 GUI 가 지도를 지운다).
 */
function writeSectorDoc({ now, today, phase, priceAt = null, masterMTime, bandAt, stocks, band, bandNames, warnings }) {
  // 오늘 응답 → 직전 파일 → `업종 <코드>`.
  const outPath = statePath('sector-map.json')
  const prevNames = new Map()
  try {
    for (const s of readJSON(outPath)?.krxSectors ?? []) {
      if (typeof s?.code === 'string' && typeof s?.name === 'string' && s.name.trim()) prevNames.set(s.code, s.name)
    }
  } catch {
    // 직전 파일 손상 = 부재 — 이름이 `업종 <코드>` 로 내려갈 뿐이다.
  }
  const nameOf = (code) => bandNames.get(code) ?? prevNames.get(code) ?? `업종 ${code}`
  if (band) for (const b of band) b.name = b.name ?? nameOf(b.code)

  stocks.sort((a, b) => a.ticker.localeCompare(b.ticker))
  const uniq = (xs) => [...new Set(xs)].sort()
  const doc = {
    schema: 1,
    phase,
    ...(priceAt ? { priceAt } : {}),
    asOfDate: today,
    generatedAt: now.toISOString(),
    source: { masterMTime: masterMTime.toISOString(), bandAt },
    k200Sectors: uniq(stocks.map((s) => s.k200)).map((code) => ({ code, name: Object.hasOwn(K200_SECTOR_NAME, code) ? K200_SECTOR_NAME[code] : UNCLASSIFIED })),
    krxSectors: uniq(stocks.map((s) => s.krx).filter((c) => c !== null)).map((code) => ({ code, name: nameOf(code) })),
    stocks,
    band,
    warnings,
  }
  // mkdir → tmp → rename(원자적).
  writeJSON(outPath, doc)
  return doc
}

/**
 * @param {object} o
 * @param {string} [o.targetDate] settle-day 정산일(YYYY-MM-DD) · 기본 KST 오늘
 * @returns {Promise<{ skipped?: string, written: boolean, stocks?: number, band?: number|null, warnings?: Array }>}
 */
export async function runSectorMap({
  targetDate = null,
  now = new Date(),
  fetchImpl = fetch,
  daemonPid = runningDaemonPid,
  getAuth = defaultAuth,
  log = (s) => console.log(s),
} = {}) {
  const kp = kstParts(now)
  const today = kp.isoDate
  // A2 — 업종 띠는 날짜 인자가 없어 과거일 정산에 오늘 값이 섞인다. 휴장일도 생략.
  if ((targetDate ?? today) !== today || !isTradingDay(now)) {
    log(`   섹터 지도 생략: 정산일 ${targetDate ?? today} · 오늘 ${today}${isTradingDay(now) ? '' : '(휴장일)'} — 오늘 거래일 정산에서만 만든다`)
    return { skipped: 'DATE', written: false }
  }

  // B1 — 마스터는 읽기만(소유자 core-monthly · 다운로드·쓰기 0).
  const master = readMaster(now, log)
  if (!master) return { skipped: 'MASTER_MISSING', written: false }
  const { rows, masterMTime, warnings } = master
  const warn = (code, count, message) => warnings.push({ code, count, message })

  // B3 — 종목 행. 캔들 손상 = 부재.
  const todayYmd = today.replaceAll('-', '')
  const stocks = []
  const noSize = []
  for (const m of rows) {
    let candle = null
    try {
      candle = readJSON(candleFilePath(m.ticker))
    } catch {
      candle = null
    }
    const s = stockRow(m, candle, todayYmd)
    if (s) stocks.push(s)
    else noSize.push(m.ticker)
  }
  if (noSize.length) warn('NO_SIZE', noSize.length, `칸 크기 계산 불가 ${noSize.length}종목 제외(상장주수·종가 없음): ${noSize.join(' · ')}`)
  const unverified = stocks.filter((s) => s.changePct === null).length
  if (unverified) warn('CLOSE_UNVERIFIED', unverified, `종가 미검증 ${unverified}종목 — 회색 표시`)

  // B4 — 0종목이면 옛 파일 유지 · KIS 도 부르지 않는다.
  if (stocks.length === 0) {
    log(`   섹터 지도 생략: 포함 종목 0 (KOSPI100 행 ${rows.length} · 크기 없음 ${noSize.length}) — 옛 파일 유지`)
    return { skipped: 'NO_STOCKS', written: false }
  }

  // B5 — 업종 띠. 맨 마지막 · 1건.
  let band = null
  let bandAt = null
  let bandNames = new Map()
  // 업종 띠는 장후 값이어야 한다(날짜 인자 없는 API = 호출 시점 값). 경계 = 데몬 정상 종료 시각 — 소유자는 daemon.mjs(⛔ 사본 금지 · DI G-DI7).
  const { DAEMON_END_HHMM } = await import('../engine/daemon.mjs')
  const pid = daemonPid()
  if (pid) {
    warn('BAND_SKIPPED_DAEMON', 1, `데몬 실행 중(pid ${pid}) — 업종 지수 조회 생략(손절 감시 시세 보호)`)
  } else if (kp.hh * 100 + kp.mm < DAEMON_END_HHMM) {
    const end = String(DAEMON_END_HHMM).padStart(4, '0')
    warn('BAND_TOO_EARLY', 1, `${end.slice(0, 2)}:${end.slice(2)} 전 실행 — 업종 지수 조회 생략(장후 종가가 아니다)`)
  } else {
    try {
      bandAt = now.toISOString()
      const nb = normalizeBand(await fetchBandRows(fetchImpl, getAuth))
      band = nb.band
      bandNames = nb.names
      if (nb.signMismatch) warn('BAND_SIGN_MISMATCH', nb.signMismatch, `업종 지수 부호 불일치 ${nb.signMismatch}업종 — 등락률 비움`)
    } catch (e) {
      band = null
      bandAt = null
      warn('BAND_FAILED', 1, `업종 지수 조회 실패: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // B6 이름 · B7 원자적 쓰기. 장후 지도 = `phase: 'CLOSE'`(DI §4 C1 · priceAt 없음 · 15:50 에 장중 ② 를 덮는 것이 정상).
  writeSectorDoc({ now, today, phase: 'CLOSE', masterMTime, bandAt, stocks, band, bandNames, warnings })
  log(
    `   섹터 지도 — ${stocks.length}종목 · 업종 띠 ${band ? `${band.length}칸` : '없음'}` +
      (warnings.length ? ` · 경고 ${warnings.map((w) => `${w.code}(${w.count})`).join(' ')}` : ''),
  )
  return { written: true, stocks: stocks.length, band: band ? band.length : null, warnings }
}

/**
 * 장중 2장(후보 `DI` §4) — ① `EARLY`(2단계 자동 슬롯 뒤) · ② `JUST_CLOSED`(정규장 마감 뒤 ~ 데몬 종료 전).
 * 시점은 호출자(GUI 슬롯)가 넘기고 여기서는 그 시점이 지금 허용되는지만 잰다(A1·A2). 앞에서 멈추면 KIS 0건 · 파일 무접촉.
 * ⛔ 이 함수의 사람이 읽는 문자열에 그 낱말(U6 · 공식 마감가)을 쓰지 마라 — ② 는 15:3x 관측값이다(BR-2 에서 D봉과 2/2 달랐다).
 * ⛔ runningDaemonPid 로 거부하지 마라(Q1 — 장중엔 데몬 가동이 정상) · ⛔ 편성 락을 잡지 마라(데몬 기동을 막는다).
 * 표시 전용 — 실패는 아무것도 막지 않는다(직전 지도 유지 · 알림 0).
 * @returns {Promise<{ written: boolean, phase: string|null, stocks: number, live: number, reason: string|null }>}
 */
export async function runSectorMapIntraday({ phase, now = new Date(), fetchImpl = fetch, getAuth = defaultAuth, log = (s) => console.log(s) } = {}) {
  const okPhase = INTRADAY_PHASES.includes(phase) ? phase : null
  const result = (reason, stocks = 0, live = 0) => ({ written: reason === null, phase: okPhase, stocks, live, reason })
  const tag = `섹터 지도(장중 ${okPhase ?? '?'})`

  // A1 — 시점 인자.
  if (!okPhase) {
    log(`   ${tag} 거부(BAD_PHASE): 시점 인자 ${JSON.stringify(String(phase ?? '')).slice(0, 40)} — EARLY 또는 JUST_CLOSED`)
    return result('BAD_PHASE')
  }

  // A2 — 시점별 허용 구간. 종료 시각은 데몬이 소유한다(⛔ 사본 금지 · 동적 import = 장후 경로에 데몬 그래프를 싣지 않는다).
  // JUST_CLOSED 는 `CLOSED`(거래일 · 정규장 마감 뒤)만 — 동시호가(POST_AUCTION) 값과 데몬 종료 뒤 시간외 값(U5)을 막는다.
  const { DAEMON_END_HHMM } = await import('../engine/daemon.mjs')
  const kp = kstParts(now)
  const ph = marketPhase(now)
  const allowed = okPhase === 'EARLY' ? isRegularSession(now) : ph === 'CLOSED' && kp.hh * 100 + kp.mm < DAEMON_END_HHMM
  if (!allowed) {
    log(`   ${tag} 생략(OUT_OF_WINDOW): ${kp.isoDate} ${String(kp.hh).padStart(2, '0')}:${String(kp.mm).padStart(2, '0')} · ${ph} — 허용 구간 밖`)
    return result('OUT_OF_WINDOW')
  }

  // A3 — guest 임대 강제. env 는 limiter 가 모듈 로드 시 읽으므로 여기서 심어도 늦다(⛔ 심지 마라).
  const { limiterRole, LIMITER_ROLE_ENV } = await import('../engine/kis/limiter.mjs')
  if (limiterRole() !== 'guest') {
    log(`   ${tag} 거부(NOT_GUEST): KIS 임대 guest 로만 돈다 — 수동 실행은 ${LIMITER_ROLE_ENV}=guest node --env-file=.env scripts/sector-map.mjs --intraday ${okPhase}`)
    return result('NOT_GUEST')
  }
  const { quoteIsLive } = await import('./build-plan.mjs')

  // B1 마스터 · B2 요청 대상(상장주수 있는 행만 · 티커 오름차순).
  const master = readMaster(now, log)
  if (!master) return result('MASTER_MISSING')
  const { rows, masterMTime, warnings } = master
  const targets = rows.filter((m) => m.sharesK !== null).sort((a, b) => a.ticker.localeCompare(b.ticker))
  const noSize = rows.filter((m) => m.sharesK === null).map((m) => m.ticker)
  if (targets.length === 0) {
    log(`   ${tag} 생략(NO_TARGETS): 상장주수 있는 종목 0 — 직전 지도 유지`)
    return result('NO_TARGETS')
  }

  // B3·B4 — 30종목씩 직렬 · 재시도 없음 · 묶음 하나라도 어긋나면 그 장 전체를 버린다(남의 등락률이 칸에 칠해지는 것보다 직전 지도가 낫다).
  // ponytail: priceAt 은 실행 시작 시각 — 첫 호출까지 마스터 판독 + guest 임대 대기로 수 초 늦을 수 있다
  //   (분 경계에서 표시 HH:MM 이 1분 이를 수 있음 · 화면은 HH:MM 만 쓴다).
  const priceAt = now.toISOString()
  const quotes = []
  for (let i = 0; i < targets.length; i += QUOTE_BATCH) {
    const batch = targets.slice(i, i + QUOTE_BATCH).map((m) => m.ticker)
    const params = {}
    batch.forEach((t, k) => {
      params[`FID_COND_MRKT_DIV_CODE_${k + 1}`] = 'J'
      params[`FID_INPUT_ISCD_${k + 1}`] = t
    })
    try {
      const out = (await kisGet(fetchImpl, getAuth, QUOTE_TR_ID, QUOTE_PATH, params)).output
      if (!Array.isArray(out)) throw new Error('output 이 배열이 아니다')
      if (out.length !== batch.length) throw new Error(`응답 ${out.length}행 ≠ 요청 ${batch.length}종목`)
      // 순서 일치는 실측 사실이지 계약이 아니다 — 어긋나면 남의 등락률이 칸에 칠해진다.
      const bad = batch.findIndex((t, k) => out[k]?.inter_shrn_iscd !== t)
      if (bad >= 0) throw new Error(`응답 ${bad + 1}번째 행 티커 불일치(요청 ${batch[bad]})`)
      quotes.push(...out)
    } catch (e) {
      log(`   ${tag} 생략(QUOTE_FAILED): 시세 묶음 ${i / QUOTE_BATCH + 1} — ${e instanceof Error ? e.message : String(e)} — 직전 지도 유지`)
      return result('QUOTE_FAILED')
    }
  }

  // B5 — 종목 행.
  const stocks = []
  targets.forEach((m, k) => {
    const s = intradayStockRow(m, quotes[k], quoteIsLive)
    if (s) stocks.push(s)
    else noSize.push(m.ticker)
  })
  const live = stocks.filter((s) => s.changePct !== null).length
  // B6 — 전 종목 미라이브(지연 개장 등) = 쓰지 않는다 · 업종 띠도 안 부른다.
  if (live === 0) {
    log(`   ${tag} 생략(ALL_NOT_LIVE): 시가 형성 종목 0 / ${stocks.length} — 직전 지도 유지`)
    return result('ALL_NOT_LIVE', stocks.length, 0)
  }
  const warn = (code, count, message) => warnings.push({ code, count, message })
  if (noSize.length) warn('NO_SIZE', noSize.length, `칸 크기 계산 불가 ${noSize.length}종목 제외(상장주수·현재가 없음): ${noSize.sort().join(' · ')}`)
  if (stocks.length > live) warn('NOT_LIVE', stocks.length - live, `시가 미형성 ${stocks.length - live}종목 — 회색 표시`)

  // B7 — 업종 띠 1건(마지막). 장중엔 BAND_TOO_EARLY·BAND_SKIPPED_DAEMON 을 쓰지 않는다 — guest 임대가 그 보호를 대신한다.
  let band = null
  let bandAt = null
  let bandNames = new Map()
  try {
    bandAt = now.toISOString()
    const nb = normalizeBand(await fetchBandRows(fetchImpl, getAuth))
    band = nb.band
    bandNames = nb.names
    if (nb.signMismatch) warn('BAND_SIGN_MISMATCH', nb.signMismatch, `업종 지수 부호 불일치 ${nb.signMismatch}업종 — 등락률 비움`)
  } catch (e) {
    band = null
    bandAt = null
    warn('BAND_FAILED', 1, `업종 지수 조회 실패: ${e instanceof Error ? e.message : String(e)}`)
  }

  // B8 이름 · B9 원자적 쓰기(같은 파일 · 한 장 덮어쓰기).
  writeSectorDoc({ now, today: kp.isoDate, phase: okPhase, priceAt, masterMTime, bandAt, stocks, band, bandNames, warnings })
  log(`   ${tag} — ${stocks.length}종목(시가 형성 ${live}) · 업종 띠 ${band ? `${band.length}칸` : '없음'}` + (warnings.length ? ` · 경고 ${warnings.map((w) => `${w.code}(${w.count})`).join(' ')}` : ''))
  return result(null, stocks.length, live)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf('--intraday')
  if (at >= 0) {
    // 결과 줄은 stdout 마지막 줄(GUI 로그용 · 알림 0). process.exit 대신 exitCode — Windows 파이프에서 마지막 줄이 잘리지 않게.
    runSectorMapIntraday({ phase: process.argv[at + 1] })
      .catch((e) => {
        console.error(`[sector-map] ${e instanceof Error ? e.message : String(e)}`)
        return { written: false, phase: null, stocks: 0, live: 0, reason: 'ERROR' }
      })
      .then((r) => {
        console.log(`SECTOR_MAP_RESULT ${JSON.stringify(r)}`)
        process.exitCode = r.written ? 0 : 1
      })
  } else {
    runSectorMap().catch((e) => {
      console.error(`[sector-map] ${e instanceof Error ? e.message : String(e)}`)
      process.exit(1)
    })
  }
}
