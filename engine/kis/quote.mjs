/**
 * KIS 국내 시세 조회 (docs/ARCHITECTURE.md §5.2)
 *
 * 현재가(FHKST01010100)와 일/주/월봉(FHKST03010100) 두 API만 다룬다.
 * 해외 종목은 이 프로젝트 대상 밖(국내 KOSPI/KOSDAQ만).
 *
 * 모든 호출은 limiter.acquire()를 통과한다. 가격 sanity check(§9.4)는 호출자 책임.
 */

import { getToken, kisConfig, commonHeaders, noteTokenFailure } from './auth.mjs'
import { acquire } from './limiter.mjs'
import { httpTimeoutMs, timeoutMessage } from '../httpTimeout.mjs'

function num(v) {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'string' ? Number(v) : v
  return Number.isFinite(n) ? n : null
}

function assertTicker(ticker) {
  if (!/^\d{6}$/.test(String(ticker))) {
    throw new Error(`국내 ticker는 6자리 숫자여야 합니다: ${ticker}`)
  }
}

/**
 * `inquire-price` 응답의 종목 상태 플래그 (WORK-2026-08-06 §2.3-A).
 *
 * **2026-08-06 실호출로 필드 존재·값을 확인했다**(문서만 보고 쓰지 않는다 — 운영규칙 1).
 *
 * ⚠️ **`iscd_stat_cls_code`를 판정에 쓰지 마라 — 정상값이 `'00'`이 아니다.** 삼성전자·SK하이닉스가
 *    `'55'`(신용가능), JW신약·알트가 `'57'`(증거금100%)이고, 투자경고 종목이 `'53'`·투자주의가
 *    `'54'`였다. 이 필드는 서로 다른 개념을 한 칸에 욱여넣은 코드라 `!== '00'` 비교는
 *    **전 종목을 배제한다.** 그래서 여기에 담지도 않는다. 배제 판정은 아래 전용 Y/N 필드와
 *    `marketWarnCode`로 한다 — 둘 다 "해당없음" 값을 실호출로 관측했다(`'N'` / `'00'`).
 *
 * 키가 없으면 `null`을 넣는다. 소비처는 `null`을 **제외 사유로** 다뤄야 한다
 * (없는 필드를 `undefined` 비교로 "이상 없음" 통과시키는 것이 최악이다 — §9 `guess:`).
 */
function statusOf(o) {
  const yn = (v) => (v === 'Y' || v === 'N' ? v : null)
  const cap = num(o.hts_avls)
  return {
    marketWarnCode: /^\d{2}$/.test(o.mrkt_warn_cls_code ?? '') ? o.mrkt_warn_cls_code : null, // 00 없음/01 주의/02 경고/03 위험
    managedIssue: yn(o.mang_issu_cls_code), // 관리종목
    tempStop: yn(o.temp_stop_yn), // 거래정지
    liquidation: yn(o.sltr_yn), // 정리매매
    cautionIssue: yn(o.invt_caful_yn), // 투자유의
    shortOverheat: yn(o.short_over_yn), // 단기과열
    marketCapKRW: cap != null ? cap * 100_000_000 : null, // hts_avls는 억원 단위
    // 대표시장. 시장 라벨 원천(호가 표는 2023-01 개편 후 두 시장 동일) — 후보 파일의 `market` 라벨을 믿지 않기 위한 교차검증 원천이다.
    // 2026-08-06 실측: KOSPI 종목 'KOSPI200'·'KOSPI', KOSDAQ 종목 'KOSDAQ'·'KSQ150'.
    marketName: typeof o.rprs_mrkt_kor_name === 'string' && o.rprs_mrkt_kor_name ? o.rprs_mrkt_kor_name : null,
  }
}

/**
 * 현재가 조회 1회 타임아웃 (E-5 · 2026-08-25).
 *
 * ★ **없으면 데몬이 통째로 멈춘다.** 응답하지 않는 서버는 예외를 던지지 않고 그냥 기다리게
 *   하는데, `daemon.mjs` 의 메인 루프는 `while (true) { writeHeartbeat(); await tick() }` 라
 *   `tick()` 이 안 끝나면 ① 그 뒤 모든 종목의 **손절·익절 감시가 정지**하고 ② **하트비트도
 *   갱신되지 않으며** ③ **원격 STOP 도 듣지 않는다**(`daemon.mjs` 의 폴러 주석이 같은 사실을
 *   인정한다). 예외가 아니라 대기라 **로그 한 줄 남지 않는다.**
 *
 * **5초인 이유:** 정상 응답이 수백 ms 라 10배 이상 여유가 있고, **보유 폴링 주기(10초)의
 * 절반**이라 한 종목이 한 주기를 통째로 먹지 않는다. 미러(8초)보다 짧게 잡는다 — 미러는
 * 실패해도 표시가 늦을 뿐이지만 시세는 **손절 판정의 입력**이라, 오래 매달리는 것보다 빨리
 * 포기하고 다음 틱에 다시 묻는 편이 낫다.
 *
 * **재시도하지 않는다.** 다음 폴링이 자연 재시도다 — 즉시 재시도는 limiter 예산을 두 배로
 * 태우고, 무응답 상황에서는 그 재시도도 매달릴 가능성이 높다.
 * `getPrice` 자신은 재시도하지 않는다 — 유일한 호출부 재시도는 `build-plan` 2단계(`BE`)이고
 * 데몬은 다음 tick 이 재시도다. 그 판정 재료로 **일시 오류(fetch reject · 5xx)에만**
 * Error 에 `transient = true` 를 단다 — 메시지 파싱으로 가르면 문구가 바뀔 때 조용히 죽는다.
 */
// 1단계 조회(지수·거래량 순위 · BH R3)도 이 값을 받는다 — 사본을 두지 않으려고 export 한다.
export const DEFAULT_QUOTE_TIMEOUT_MS = 5_000

/** 현재가 조회. { price, previousClose, open, high, low, volume, changePct, status } */
export async function getPrice(ticker, config = kisConfig()) {
  assertTicker(ticker)
  const token = await getToken(config)
  await acquire()
  const url = new URL(`${config.baseUrl}/uapi/domestic-stock/v1/quotations/inquire-price`)
  url.searchParams.set('fid_cond_mrkt_div_code', 'J')
  url.searchParams.set('fid_input_iscd', ticker)
  const timeoutMs = httpTimeoutMs('KIS_QUOTE_TIMEOUT_MS', DEFAULT_QUOTE_TIMEOUT_MS)
  let res
  try {
    res = await fetch(url, {
      headers: commonHeaders(config, token, 'FHKST01010100'),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (e) {
    // 타임아웃을 **던진다** — 호출부(`daemon.mjs` 의 fetchPriceSafe)가 잡아 null 로 바꾸고
    // 그 종목을 스킵한다. 여기서 조용히 null 을 돌려주면 "시세 없음" 과 구분되지 않는다.
    const err = new Error(`KIS 현재가 조회 실패: ${timeoutMessage(e, timeoutMs)}`)
    err.transient = true
    throw err
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    const err = new Error(`KIS 현재가 조회 실패 (${res.status}): ${text.slice(0, 200)}`)
    // 4xx 는 요청 자체가 틀린 것이라 다시 물어도 같다 — 5xx 만 일시로 본다.
    // 토큰 무효(GJ)는 상태와 무관하게 일시다 — 캐시를 폐기했으니 다음 호출이 새 토큰으로 성공한다.
    if (noteTokenFailure(config, token, text) || res.status >= 500) err.transient = true
    throw err
  }
  const j = await res.json()
  if (j?.rt_cd && j.rt_cd !== '0') {
    const err = new Error(`KIS 응답 오류: ${j.msg1 ?? '시세 없음'}`)
    if (noteTokenFailure(config, token, j)) err.transient = true
    throw err
  }
  const o = j?.output ?? {}
  return {
    ticker,
    price: num(o.stck_prpr),
    previousClose: num(o.stck_prdy_clpr ?? o.stck_sdpr),
    open: num(o.stck_oprc),
    high: num(o.stck_hgpr),
    low: num(o.stck_lwpr),
    volume: num(o.acml_vol),
    changePct: num(o.prdy_ctrt),
    // 추가만 한다 — 기존 필드·시그니처는 무변경(데몬이 틱마다 쓰는 함수다).
    status: statusOf(o),
    asOfEpochSec: Math.floor(Date.now() / 1000),
  }
}

function yyyymmdd(d) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}${m}${day}`
}

/** 캔들 1회 조회 타임아웃. 100건 응답이라 넉넉히 잡되, 무한 대기는 만들지 않는다. */
const CANDLE_TIMEOUT_MS = 15_000

/**
 * 일/주/월봉 조회. period: 'D' | 'W' | 'M' | 'Y'
 * from/to 미지정 시 오늘 기준 최근 100 영업일 정도(달력 150일)로 자동 설정.
 * 반환: [{ date, open, high, low, close, volume }, ...] — 최신이 앞
 */
export async function getCandles(
  ticker,
  { period = 'D', from, to, adjusted = true } = {},
  config = kisConfig(),
) {
  assertTicker(ticker)
  const today = new Date()
  const start = from ?? yyyymmdd(new Date(today.getTime() - 150 * 86400_000))
  const end = to ?? yyyymmdd(today)

  const token = await getToken(config)
  await acquire()
  const url = new URL(`${config.baseUrl}/uapi/domestic-stock/v1/quotations/inquire-daily-itemchartprice`)
  url.searchParams.set('FID_COND_MRKT_DIV_CODE', 'J')
  url.searchParams.set('FID_INPUT_ISCD', ticker)
  url.searchParams.set('FID_INPUT_DATE_1', start)
  url.searchParams.set('FID_INPUT_DATE_2', end)
  url.searchParams.set('FID_PERIOD_DIV_CODE', period)
  url.searchParams.set('FID_ORG_ADJ_PRC', adjusted ? '0' : '1')

  // ★ 응답하지 않는 서버가 호출부를 **영구히** 붙잡지 못하게 한다 (T-1d S1 리뷰).
  //   이 함수는 장후 정산(scripts/fetch-candles.mjs)에서 종목당 5회 · 하루 75회 불린다.
  //   무응답 하나가 정산 프로세스를 매달면 그 뒤의 rollover-lines 가 안 돌고, 그것은
  //   **익일 손절선이 재배치되지 않는다**는 뜻이다. 표시용 조회가 그 값을 볼모로 잡으면 안 된다.
  //   (getPrice 에도 2026-08-25 에 들어갔다 — E-5. 값이 더 짧은 이유는 그 함수 주석 참조.)
  let res
  try {
    res = await fetch(url, {
      headers: commonHeaders(config, token, 'FHKST03010100'),
      signal: AbortSignal.timeout(CANDLE_TIMEOUT_MS),
    })
  } catch (e) {
    const msg = e?.name === 'TimeoutError' ? `타임아웃 ${CANDLE_TIMEOUT_MS}ms` : (e?.message ?? String(e))
    throw new Error(`KIS 캔들 조회 실패: ${msg}`)
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    const err = new Error(`KIS 캔들 조회 실패 (${res.status}): ${text.slice(0, 200)}`)
    if (noteTokenFailure(config, token, text)) err.transient = true
    throw err
  }
  const j = await res.json()
  if (j?.rt_cd && j.rt_cd !== '0') {
    const err = new Error(`KIS 응답 오류: ${j.msg1 ?? '캔들 없음'}`)
    if (noteTokenFailure(config, token, j)) err.transient = true
    throw err
  }
  const arr = Array.isArray(j?.output2) ? j.output2 : []
  return arr.map((r) => ({
    date: r.stck_bsop_date,
    open: num(r.stck_oprc),
    high: num(r.stck_hgpr),
    low: num(r.stck_lwpr),
    close: num(r.stck_clpr),
    volume: num(r.acml_vol),
  }))
}
