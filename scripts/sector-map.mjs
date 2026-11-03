#!/usr/bin/env node
/**
 * 섹터 지도 산출 — KRX 전 거래일 지도 하루 1장 (후보 `DK` · docs/WORK-2026-11-03-dk-krx-sector-map.md §4)
 *
 *     node --env-file=.env scripts/sector-map.mjs     # GUI 아침 트리거(`gui/main/sectorDaily.ts`)가 spawn · 수동 복구도 같다
 *
 * ⚠️ **표시 전용이다.** 매매 판정 축(engine/·build-plan·apply-plan 등)은 이 파일·산출물을 0줄 읽는다(`G-DK8`).
 * ⚠️ **KIS 를 부르지 않는다**(DH 장후 띠 · DI 장중 2장 제거 · `G-DK7`). 값(종가·등락률·시가총액·업종 지수)은 KRX 그대로,
 *    KIS 종목마스터(cache/master · 읽기만 · 소유자 core-monthly)는 KOSPI100 소속·업종 코드·K200 섹터만 맡는다
 *    (KRX Open API 에 업종분류·구성종목 서비스가 없다 · 스펙 §1.1).
 * ⚠️ **약관(U3):** 인증키는 헤더로만 · URL·응답 본문·키를 로그·예외·파일에 싣지 않는다 · 원천 응답을 저장하지 않는다
 *    (산출물은 state/sector-map.json 1개) · 화면은 "한국거래소 통계정보" 를 표기한다.
 *
 * 판독 순서(§4 A·B — ⛔ 바꾸지 마라): 대상일 → 키 → 이미 있음 → 마스터 → 종목(KRX 1) → 날짜 검증 → 지수(KRX 1) → 쓰기.
 * 앞 단계에서 멈추면 KRX 0건 · 파일 무접촉. 두 응답이 다 있어야 쓴다(all-or-nothing). 재시도는 GUI 의 다음 시도다.
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

import { kstParts, nextTradingDay, previousTradingDay } from '../engine/calendar.mjs'
import { httpTimeoutMs } from '../engine/httpTimeout.mjs'
import { readJSON, statePath, writeJSON } from '../engine/state.mjs'
import { MASTER_PART2_LEN, masterZipPath, unzipFirstEntry } from './core-monthly.mjs'

/**
 * KOSPI200 섹터 코드(마스터 part2 `[18]`) → 이름. 2026-10-30 사용자 승인 · R0-1 (KRX KOSPI200 섹터지수 11종 공식 이름 —
 * DK-0 의 `코스피 200 <섹터>` 11종과 같다). ⛔ 추정 이름을 더하지 마라 — 표에 없는 코드(`0` 포함)는 '미분류'.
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
 * 업종 목록 — KRX 기준 24칸(스펙 §1.3.1 · 사용자 판정 2026-11-03). 이름 = KRX `IDX_NM` 그대로(DK-0 실측) ·
 * 코드 = 마스터 업종 분류 칸과 같은 코드 공간(지도 안에서 종목을 업종에 묶는 열쇠). KRX 지수 응답에는 코드 칸이 없어
 * **이름 정확 일치**가 유일한 연결이다. ⛔ 표에 없는 이름을 더하지 마라 · ⛔ 포함 관계·정규화 매칭 금지.
 */
export const KRX_SECTORS = Object.freeze(
  [
    ['0005', '음식료·담배'], ['0006', '섬유·의류'], ['0007', '종이·목재'], ['0008', '화학'], ['0009', '제약'],
    ['0010', '비금속'], ['0011', '금속'], ['0012', '기계·장비'], ['0013', '전기전자'], ['0014', '의료·정밀기기'],
    ['0015', '운송장비·부품'], ['0016', '유통'], ['0017', '전기·가스'], ['0018', '건설'], ['0019', '운송·창고'],
    ['0020', '통신'], ['0021', '금융'], ['0024', '증권'], ['0025', '보험'], ['0026', '일반서비스'],
    ['0027', '제조'], ['0028', '부동산'], ['0029', 'IT 서비스'], ['0030', '오락·문화'],
  ].map(([code, idxName]) => Object.freeze({ code, idxName })),
)
const SECTOR_NAME_BY_CODE = new Map(KRX_SECTORS.map((s) => [s.code, s.idxName]))

/** 캔들 원천과 같은 필터 — 영숫자 단축코드는 대조 대상이 아니다(R0-4 `0126Z0`). */
const TICKER_RE = /^\d{6}$/
const MASTER_OLD_DAYS = 45

const KRX_BASE = 'https://data-dbg.krx.co.kr/svc/apis'
const KRX_KEY_ENV = 'KRX_API_KEY'
const STOCK_PATH = 'sto/stk_bydd_trd'
const INDEX_PATH = 'idx/kospi_dd_trd'

/** 결과 사유 — 최종(그날 다시 시도해도 같다) / 재시도(GUI 가 간격 뒤 다시 부른다). */
export const FINAL_REASONS = Object.freeze(['ALREADY', 'NO_KEY', 'KEY_REJECTED', 'MASTER_MISSING', 'NO_STOCKS'])
export const RETRY_REASONS = Object.freeze(['NOT_PUBLISHED', 'FETCH_FAILED', 'BAD_RESPONSE', 'ERROR'])

/**
 * 분류. 중분류는 제조업에만 채워진다 — 있으면 중분류, 없으면 대분류, 둘 다 없거나 형식 밖이면 null(=미분류).
 */
export function krxSectorCode(big, mid) {
  const ok = (v) => typeof v === 'string' && /^\d{4}$/.test(v) && v !== '0000'
  if (ok(mid)) return mid
  if (ok(big)) return big
  return null
}

/**
 * 마스터 텍스트 → KOSPI100 행. 6자리 숫자가 아닌 KOSPI100 티커는 `skipped` 로만 돌려준다.
 * (상장주수 칸은 더 이상 읽지 않는다 — 크기는 KRX `MKTCAP` · Q6.)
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
    rows.push({ ticker, name, krx: krxSectorCode(p2.slice(3, 7), p2.slice(7, 11)), k200: p2[18] })
  }
  return { rows, skipped }
}

/**
 * KRX 숫자 판독(1벌 · DK-0 ⓑ 형식만). 쉼표 천 단위(지수 칸에서 관측) 또는 쉼표 없는 숫자만 받는다.
 * ⛔ `Number('')` = 0 · `|| 0` 세탁 금지 — 그 밖·빈 값·비문자열은 null.
 */
export function krxNum(v) {
  if (typeof v !== 'string') return null
  const t = v.trim()
  if (!/^-?\d{1,3}(,\d{3})*(\.\d+)?$/.test(t) && !/^-?\d+(\.\d+)?$/.test(t)) return null
  const n = Number(t.replaceAll(',', ''))
  return Number.isFinite(n) ? n : null
}

/**
 * 종목 행(B5). `r` = KRX 일별매매 행(외부 입력) 또는 undefined(= KRX 에 없음 → null · 호출부가 NOT_IN_KRX).
 * 값은 KRX 그대로 — ⛔ 등락률 재계산·반올림 금지(약관 §6③) · ⛔ 크기를 상장주수×종가로 메우지 마라(Q6).
 * @returns {null | { row: object } | { noSize: true }}
 */
export function krxStockRow(m, r) {
  if (!r) return null
  const marketCapKRW = krxNum(r.MKTCAP)
  if (marketCapKRW === null || !(marketCapKRW > 0)) return { noSize: true }
  const close = krxNum(r.TDD_CLSPRC)
  const changePct = krxNum(r.FLUC_RT)
  const ok = close !== null && changePct !== null
  const nm = typeof r.ISU_NM === 'string' ? r.ISU_NM.trim() : ''
  return {
    row: {
      ticker: m.ticker,
      name: nm || m.name,
      k200: m.k200,
      krx: m.krx,
      marketCapKRW,
      close: ok ? close : null,
      changePct: ok ? changePct : null,
      closeReason: ok ? null : 'KRX_NO_VALUE',
    },
  }
}

/**
 * 업종 띠(B6). `KRX_SECTORS` 각 항목을 `IDX_NM` **정확 일치**로 찾는다. 없으면 생략 + missing.
 * 거래대금 = 원 → 백만원(DK-0 ⓔ 원 단위 확인).
 */
export function krxBand(rows) {
  const byName = new Map()
  for (const r of rows) if (typeof r?.IDX_NM === 'string') byName.set(r.IDX_NM, r)
  const band = []
  const missing = []
  for (const s of KRX_SECTORS) {
    const r = byName.get(s.idxName)
    if (!r) {
      missing.push(s.idxName)
      continue
    }
    const tv = krxNum(r.ACC_TRDVAL)
    band.push({ code: s.code, name: s.idxName, changePct: krxNum(r.FLUC_RT), tradeValueMillionKRW: tv === null ? null : tv / 1e6 })
  }
  return { band, missing }
}

/** YYYY-MM-DD 다음 달력일(UTC 정오 기준 — 달력 판정 아님 · 날짜 산술). */
const nextCalendarDay = (iso) => {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

/**
 * 오래됨 경계(Q4) — 이 날까지 화면은 `전 거래일 종가 기준` · 뒤엔 배지. = nextTradingDay(asOfDate) 의 다음 날(1일 유예).
 * 달력 판정은 여기(생산자)만 한다 — 화면은 문자열 비교만.
 */
export function staleAfterOf(asOfDate) {
  return nextCalendarDay(kstParts(nextTradingDay(new Date(`${asOfDate}T12:00:00+09:00`))).isoDate)
}

/**
 * KRX GET 1건(B1). 재시도 없음. 인증키는 헤더로만. 실패 사유는 e.name·HTTP 상태까지 —
 * ⛔ URL·헤더·응답 본문을 싣지 않는다(본문이 키를 메아리칠 수 있다).
 * @returns {Promise<{ ok: true, rows: Array } | { ok: false, reason: string, detail: string }>}
 */
async function krxGet(fetchImpl, key, path, basDd) {
  const url = new URL(`${KRX_BASE}/${path}`)
  url.searchParams.set('basDd', basDd)
  let res
  try {
    res = await fetchImpl(url, { headers: { AUTH_KEY: key, Accept: 'application/json' }, signal: AbortSignal.timeout(httpTimeoutMs('KRX_TIMEOUT_MS', 15_000)) })
  } catch (e) {
    return { ok: false, reason: 'FETCH_FAILED', detail: `요청 실패(${e?.name ?? 'Error'})` }
  }
  if (res?.status === 401 || res?.status === 403) return { ok: false, reason: 'KEY_REJECTED', detail: `HTTP ${res.status}` }
  if (res?.status !== 200) return { ok: false, reason: 'FETCH_FAILED', detail: `HTTP ${res?.status}` }
  let j
  try {
    j = await res.json()
  } catch (e) {
    return { ok: false, reason: 'BAD_RESPONSE', detail: `JSON 아님(${e?.name ?? 'Error'})` }
  }
  if (!Array.isArray(j?.OutBlock_1)) return { ok: false, reason: 'BAD_RESPONSE', detail: 'OutBlock_1 이 배열이 아니다' }
  return { ok: true, rows: j.OutBlock_1 }
}

/**
 * 마스터 판독(읽기만 · 소유자 core-monthly · 다운로드·쓰기 0).
 * @returns {null | { rows, masterMTime: Date, warnings: Array }} null = MASTER_MISSING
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
    warnings.push({ code: 'TICKER_FORMAT', count: skipped.length, message: `6자리 숫자가 아닌 티커 ${skipped.length}종목 제외: ${skipped.join(' · ')}` })
  }
  return { rows, masterMTime, warnings }
}

/** 문서 조립 + 원자적 쓰기(쓰기 지점 1곳 · `schema: 1` 유지 — 올리면 옛 GUI 가 지도를 지운다). */
function writeSectorDoc({ now, asOfDate, masterMTime, bandAt, stocks, band, warnings }) {
  const outPath = statePath('sector-map.json')
  stocks.sort((a, b) => a.ticker.localeCompare(b.ticker))
  const uniq = (xs) => [...new Set(xs)].sort()
  const doc = {
    schema: 1,
    phase: 'CLOSE',
    asOfDate,
    staleAfter: staleAfterOf(asOfDate),
    generatedAt: now.toISOString(),
    source: { provider: 'KRX', masterMTime: masterMTime.toISOString(), bandAt },
    k200Sectors: uniq(stocks.map((s) => s.k200)).map((code) => ({ code, name: Object.hasOwn(K200_SECTOR_NAME, code) ? K200_SECTOR_NAME[code] : UNCLASSIFIED })),
    // B7 — KRX 목록 → `업종 <코드>`. ⛔ 직전 파일 이름 승계 금지(옛 KIS 표기가 섞인다 · U3).
    krxSectors: uniq(stocks.map((s) => s.krx).filter((c) => c !== null)).map((code) => ({ code, name: SECTOR_NAME_BY_CODE.get(code) ?? `업종 ${code}` })),
    stocks,
    band,
    warnings,
  }
  writeJSON(outPath, doc)
  return doc
}

/**
 * @returns {Promise<{ written: boolean, reason: string|null, asOfDate: string|null, stocks: number }>}
 */
export async function runSectorMapKrx({ now = new Date(), fetchImpl = fetch, env = process.env, log = (s) => console.log(s) } = {}) {
  const result = (reason, asOfDate = null, stocks = 0) => ({ written: reason === null, reason, asOfDate, stocks })

  // A1 — 대상일 = KST 오늘 이전 마지막 거래일(요일 제한 없음 · Q2).
  let asOfDate
  try {
    asOfDate = kstParts(previousTradingDay(now)).isoDate
  } catch (e) {
    log(`   섹터 지도 생략(ERROR): 대상일 계산 실패 — ${e instanceof Error ? e.message : String(e)}`)
    return result('ERROR')
  }
  const basDd = asOfDate.replaceAll('-', '')

  // A2 — 키(존재 여부만 · 값은 어디에도 싣지 않는다).
  const key = typeof env[KRX_KEY_ENV] === 'string' ? env[KRX_KEY_ENV].trim() : ''
  if (!key) {
    log(`   섹터 지도 생략(NO_KEY): ${KRX_KEY_ENV} 미설정 — KRX 호출 0건`)
    return result('NO_KEY', asOfDate)
  }

  // A3 — 이미 있음. 손상·부재·KIS 시절 문서는 "없음".
  try {
    const prev = readJSON(statePath('sector-map.json'))
    if (prev?.source?.provider === 'KRX' && prev?.asOfDate === asOfDate) {
      log(`   섹터 지도 — 기준일 ${asOfDate} KRX 지도가 이미 있다(ALREADY · KRX 0건)`)
      return result('ALREADY', asOfDate, Array.isArray(prev.stocks) ? prev.stocks.length : 0)
    }
  } catch {
    // 손상 = 부재
  }

  // A4 — 마스터.
  const master = readMaster(now, log)
  if (!master) return result('MASTER_MISSING', asOfDate)
  const { rows, masterMTime, warnings } = master
  if (rows.length === 0) {
    log('   섹터 지도 생략(NO_STOCKS): KOSPI100 행 0')
    return result('NO_STOCKS', asOfDate)
  }
  const warn = (code, count, message) => warnings.push({ code, count, message })
  const fail = (r, what) => {
    log(`   섹터 지도 생략(${r.reason}): ${what} — ${r.detail} — 직전 지도 유지`)
    return result(r.reason, asOfDate)
  }

  // B2·B3 — 종목(KRX 1건) · 0행 = 미게시(지수 호출 안 함) · 날짜 검증.
  const stk = await krxGet(fetchImpl, key, STOCK_PATH, basDd)
  if (!stk.ok) return fail(stk, '종목 일별매매')
  if (stk.rows.length === 0) {
    log(`   섹터 지도 — 기준일 ${asOfDate} 자료 미게시(NOT_PUBLISHED) — 다음 시도에서 다시 본다`)
    return result('NOT_PUBLISHED', asOfDate)
  }
  if (stk.rows.some((r) => r?.BAS_DD !== basDd)) return fail({ reason: 'BAD_RESPONSE', detail: '응답 행 기준일 불일치' }, '종목 일별매매')

  // B4 — 지수(KRX 1건) · 같은 규칙 · 전체 미작성(all-or-nothing).
  const idx = await krxGet(fetchImpl, key, INDEX_PATH, basDd)
  if (!idx.ok) return fail(idx, 'KOSPI 시리즈 지수')
  const bandAt = new Date().toISOString() // 지수 응답 시각(§4 C · 벽시계 — 표시용)
  if (idx.rows.length === 0) {
    log(`   섹터 지도 — 기준일 ${asOfDate} 지수 미게시(NOT_PUBLISHED) — 다음 시도에서 다시 본다`)
    return result('NOT_PUBLISHED', asOfDate)
  }
  if (idx.rows.some((r) => r?.BAS_DD !== basDd)) return fail({ reason: 'BAD_RESPONSE', detail: '응답 행 기준일 불일치' }, 'KOSPI 시리즈 지수')

  // B5 — 종목 행.
  const byTicker = new Map()
  for (const r of stk.rows) if (typeof r?.ISU_CD === 'string') byTicker.set(r.ISU_CD, r)
  const stocks = []
  const notInKrx = []
  const noSize = []
  for (const m of rows) {
    const s = krxStockRow(m, byTicker.get(m.ticker))
    if (s === null) notInKrx.push(m.ticker)
    else if (s.noSize) noSize.push(m.ticker)
    else stocks.push(s.row)
  }
  if (notInKrx.length) warn('NOT_IN_KRX', notInKrx.length, `KRX 일별매매에 없는 종목 ${notInKrx.length}개 제외: ${notInKrx.join(' · ')}`)
  if (noSize.length) warn('NO_SIZE', noSize.length, `시가총액 없음 ${noSize.length}종목 제외: ${noSize.join(' · ')}`)
  const noValue = stocks.filter((s) => s.changePct === null).length
  if (noValue) warn('KRX_NO_VALUE', noValue, `거래소 값 없음 ${noValue}종목 — 회색 표시`)
  if (stocks.length === 0) {
    log('   섹터 지도 생략(NO_STOCKS): 포함 종목 0 — 직전 지도 유지')
    return result('NO_STOCKS', asOfDate)
  }

  // B6 — 업종 띠.
  const { band, missing } = krxBand(idx.rows)
  if (missing.length) warn('BAND_MISSING', missing.length, `업종 지수 없음 ${missing.length}칸: ${missing.join(' · ')}`)

  // B8 — 쓰기.
  writeSectorDoc({ now, asOfDate, masterMTime, bandAt, stocks, band, warnings })
  log(
    `   섹터 지도(KRX) — 기준일 ${asOfDate} · ${stocks.length}종목 · 업종 띠 ${band.length}칸` +
      (warnings.length ? ` · 경고 ${warnings.map((w) => `${w.code}(${w.count})`).join(' ')}` : ''),
  )
  return result(null, asOfDate, stocks.length)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // 결과 줄은 stdout 마지막 줄(GUI 로그용 · 알림 0). process.exit 대신 exitCode — Windows 파이프에서 마지막 줄이 잘리지 않게.
  const extra = process.argv.slice(2)
  const run = extra.length
    ? Promise.resolve().then(() => {
        console.error(`[sector-map] 알 수 없는 인자: ${extra.join(' ').slice(0, 60)} — 인자 없이 실행한다(장중 모드는 DK 에서 제거)`)
        return { written: false, reason: 'ERROR', asOfDate: null, stocks: 0 }
      })
    : runSectorMapKrx().catch((e) => {
        console.error(`[sector-map] ${e instanceof Error ? e.message : String(e)}`)
        return { written: false, reason: 'ERROR', asOfDate: null, stocks: 0 }
      })
  run.then((r) => {
    console.log(`SECTOR_MAP_RESULT ${JSON.stringify(r)}`)
    process.exitCode = r.written ? 0 : 1
  })
}
