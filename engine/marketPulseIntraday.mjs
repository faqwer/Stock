/**
 * Market Pulse 장중 수집 — 오늘 5분봉 곡선 (후보 X 확장 · 2026-08-25 사용자 요청)
 *
 * EOD 수집(`scripts/fetch-market-pulse.mjs`)은 최근 20영업일 **종가**를 하루 1회 담는다.
 * 이쪽은 **오늘 하루의 흐름**을 장중에 시간당 갱신한다. 둘은 파일도 테이블도 분리돼 있어
 * 서로를 덮지 않는다.
 *
 * **데몬 프로세스 안에서 돈다.** EOD 수집기가 `runningDaemonPid()` 로 데몬과의 겹침을 피하는
 * 것과 정반대 이유다 — KIS rate limiter 는 프로세스 단위라, 같은 프로세스에서 부르면 손절
 * 감시 호출과 한 큐에 서서 겹치지 않는다. 별도 프로세스로 빼면 그 보호가 사라진다.
 *
 * **호출량: 2회/시간** (KOSPI 1 + KOSDAQ 1). 한 응답에 오늘 곡선 전체(78봉 상한)가 들어오므로
 * 시간당 1회로 충분하다. limiter 예산(0.8건/초 = 48건/분) 대비 무시할 수준이다.
 *
 * **트id — 2026-08-25 실호출 확인**
 *   `FHKUP03500200` (inquire-time-indexchartprice · 국내업종 시간별지수).
 *   `FID_INPUT_HOUR_1` 은 조회 시각이 아니라 **봉 간격(초)** 이다 — `300` 이면 5분봉.
 *   `FID_ETC_CLS_CODE` 를 빠뜨리면 `ERROR INPUT FIELD NOT FOUND` 로 rt_cd=2 가 온다.
 *   응답 필드: `stck_bsop_date`(YYYYMMDD) · `stck_cntg_hour`(HHMMSS) · `bstp_nmix_prpr`(봉 종가).
 *   **최신 봉이 앞에 온다** — 저장은 오래된 것부터(스파크라인 좌표계가 왼쪽이 과거).
 *
 * **QQQ 는 없다.** 우리 장중에 미국장이 닫혀 있어 일중 곡선이 존재하지 않는다. QQQ 카드는
 * EOD 20일 종가를 그대로 쓴다.
 *
 * **던지지 않는다.** 표시용 참고 지표라 실패해도 다음 시각이 UPSERT 로 덮는다. 데몬 tick 을
 * 인질로 잡으면 손절 감시가 멈춘다.
 */

import { kstParts } from './calendar.mjs'
import { marketPulseIntradayFromFile } from './mirror/map.mjs'
import { pushMarketPulseIntraday } from './mirror/market-pulse.mjs'
import { readJSON, statePath, writeJSON } from './state.mjs'

/** 5분봉. KIS 는 `FID_INPUT_HOUR_1` 을 초 단위 간격으로 읽는다. */
const BAR_SEC = '300'

const SOURCES = [
  { key: 'KOSPI', code: '0001' },
  { key: 'KOSDAQ', code: '1001' },
]

const FILE = 'market-pulse-intraday.json'

function num(v) {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'string' ? Number(v) : v
  return Number.isFinite(n) ? n : null
}

/**
 * 업종 분봉 1소스 조회 → `{ date, points, lastValue, changePct, asOf }`
 * 실패하면 던진다 — 호출부가 소스별로 잡아 그 소스만 건너뛴다(§3.5 규약).
 */
async function fetchIndexIntraday(code, kis, token) {
  const { acquire } = await import('./kis/limiter.mjs')
  const { commonHeaders, noteTokenFailure } = await import('./kis/auth.mjs')
  await acquire()

  const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/quotations/inquire-time-indexchartprice`)
  url.searchParams.set('FID_COND_MRKT_DIV_CODE', 'U')
  url.searchParams.set('FID_INPUT_ISCD', code)
  url.searchParams.set('FID_INPUT_HOUR_1', BAR_SEC)
  url.searchParams.set('FID_PW_DATA_INCU_YN', 'N')
  url.searchParams.set('FID_ETC_CLS_CODE', '0')

  let res
  try {
    res = await fetch(url, {
      headers: commonHeaders(kis, token, 'FHKUP03500200'),
      // 응답하지 않는 서버가 데몬 tick 을 멈추지 못하게 한다.
      signal: AbortSignal.timeout(15_000),
    })
  } catch (e) {
    const msg = e?.name === 'TimeoutError' ? '타임아웃 15000ms' : (e?.message ?? String(e))
    throw new Error(`지수 분봉 조회 실패 (${code}): ${msg}`)
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    const err = new Error(`지수 분봉 조회 실패 (${code}, HTTP ${res.status}): ${text.slice(0, 200)}`)
    if (noteTokenFailure(kis, token, text)) err.transient = true // GJ — 캐시 폐기 · 다음 조회가 새 토큰
    throw err
  }
  const j = await res.json()
  if (j.rt_cd !== '0') {
    const err = new Error(`지수 분봉 응답 오류 (${code}): ${j.msg1 ?? '알 수 없음'}`)
    if (noteTokenFailure(kis, token, j)) err.transient = true
    throw err
  }

  const rows = Array.isArray(j.output2) ? j.output2 : []
  const points = []
  let date = null
  // 최신이 앞이라 뒤에서부터 읽어 오래된 것부터 담는다.
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]
    const hour = String(r?.stck_cntg_hour ?? '')
    const close = num(r?.bstp_nmix_prpr)
    if (!/^\d{6}$/.test(hour) || close === null) continue
    if (!date) {
      const d = String(r?.stck_bsop_date ?? '')
      if (/^\d{8}$/.test(d)) date = d
    }
    points.push([hour.slice(0, 4), close])
  }
  if (!date || points.length === 0) throw new Error(`지수 분봉 응답에 유효한 봉이 없음 (${code})`)

  return {
    date,
    points,
    // 현재값·등락률은 KIS 가 준 값을 그대로 쓴다 — 계산으로 지어내지 않는다(운영규칙 1).
    lastValue: num(j.output1?.bstp_nmix_prpr) ?? points[points.length - 1][1],
    changePct: num(j.output1?.bstp_nmix_prdy_ctrt),
    asOf: points[points.length - 1][0],
  }
}

/**
 * 이전 파일과 병합. 같은 영업일이면 봉을 합치고(HHMM 키 upsert), 날이 바뀌었으면 버린다.
 *
 * 왜 병합하는가: KIS 응답 건수에 상한이 있어 장 후반에 앞부분 봉이 잘려 올 수 있다. 그때
 * 통째로 덮으면 오전 곡선이 사라진다. 병합해 두면 잘려도 이미 받은 구간이 남는다.
 */
function mergePoints(prevSrc, next) {
  if (!prevSrc || prevSrc.date !== next.date) return next.points
  const byHhmm = new Map()
  for (const row of prevSrc.points ?? []) {
    if (Array.isArray(row) && row.length >= 2) byHhmm.set(String(row[0]), row[1])
  }
  for (const [hhmm, close] of next.points) byHhmm.set(hhmm, close)
  return [...byHhmm.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([hhmm, close]) => [hhmm, close])
}

export function intradayFilePath() {
  return statePath(FILE)
}

/**
 * 한 바퀴: KIS 2회 → `state/market-pulse-intraday.json` → Supabase.
 *
 * @returns {{ ok: number, failed: string[], pushed: number, skipped?: string, error?: string }}
 */
export async function collectMarketPulseIntraday({ log = () => {}, push = true } = {}) {
  const { kisConfig, getToken } = await import('./kis/auth.mjs')
  const kis = kisConfig()
  const token = await getToken(kis)

  const target = intradayFilePath()
  const prev = readJSON(target)
  const sources = {}
  const failed = []

  for (const src of SOURCES) {
    try {
      const got = await fetchIndexIntraday(src.code, kis, token)
      sources[src.key] = { ...got, points: mergePoints(prev?.sources?.[src.key], got) }
    } catch (e) {
      failed.push(`${src.key}: ${e.message}`)
      // 이번 회차에 실패한 소스는 이전 값을 그대로 남긴다 — 카드가 빈 채로 깜빡이지 않는다.
      const keep = prev?.sources?.[src.key]
      if (keep) sources[src.key] = keep
    }
  }

  const ok = SOURCES.length - failed.length
  // 전 소스 실패 + 남길 이전 값도 없음 → 파일을 건드리지 않는다(EOD §3.5-3 과 같은 규약).
  if (Object.keys(sources).length === 0) {
    return { ok: 0, failed, pushed: 0, skipped: '수집 0건' }
  }

  const { isoDate } = kstParts()
  const file = { updatedAt: new Date().toISOString(), asOfDateKst: isoDate, sources }
  writeJSON(target, file)
  log(`일중 곡선 저장: ${ok}/${SOURCES.length} 소스` + (failed.length ? ` (실패 ${failed.join(' · ')})` : ''))

  if (!push) return { ok, failed, pushed: 0, skipped: '--no-push' }

  const res = await pushMarketPulseIntraday(marketPulseIntradayFromFile(file), {
    log: (m) => log(`[mirror] ${m}`),
  })
  return { ok, failed, ...res }
}
