/**
 * KIS 과거 1분봉 조회 1벌 — `minute-fetch.mjs`(일괄 백필)·`collect-backtest-data.mjs`(장후 수집)가 공유한다.
 * TR `FHKST03010230`(inquire-time-dailychartprice · 주식일별분봉조회) · 한 응답 = 조회 시각 이전 최대 120봉 ·
 * 모의 앱키 동작 · 조회 깊이 ≈ 1년(2026-11-09 probe 실측). 호출은 엔진 limiter(`acquire`)를 지난다.
 * ⛔ 요청 URL·헤더를 로그·예외에 싣지 마라(앱키) — 실패는 rt_cd·msg_cd·msg1 · 네트워크 예외는 e.name 만.
 * 면책: 분석 도구이며 투자 자문이 아니다.
 */
import { httpTimeoutMs } from '../../engine/httpTimeout.mjs'
import { commonHeaders } from '../../engine/kis/auth.mjs'
import { acquire } from '../../engine/kis/limiter.mjs'

export const TR_ID = 'FHKST03010230'
export const HOURS = ['153000', '133000', '113000', '093000']
const TIMEOUT_MS = httpTimeoutMs('KIS_QUOTE_TIMEOUT_MS', 15_000)
const num = (v) => {
  const n = Number(v)
  return v !== '' && v != null && Number.isFinite(n) ? n : null
}

/** 한 번 호출 → { ok, bars:[[hhmmss, o, h, l, c, v]], err } · bars 는 그 날짜(day)의 봉만. */
export async function fetchChunk(kis, token, ticker, day, hour) {
  await acquire()
  const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/quotations/inquire-time-dailychartprice`)
  url.searchParams.set('FID_COND_MRKT_DIV_CODE', 'J')
  url.searchParams.set('FID_INPUT_ISCD', ticker)
  url.searchParams.set('FID_INPUT_HOUR_1', hour)
  url.searchParams.set('FID_INPUT_DATE_1', day)
  url.searchParams.set('FID_PW_DATA_INCU_YN', 'N')
  url.searchParams.set('FID_FAKE_TICK_INCU_YN', '')
  let res
  try {
    res = await fetch(url, { headers: commonHeaders(kis, token, TR_ID), signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e) {
    return { ok: false, err: e?.name ?? 'FetchError' }
  }
  const text = await res.text().catch(() => '')
  let j = null
  try {
    j = JSON.parse(text)
  } catch {
    return { ok: false, err: `HTTP ${res.status} 비JSON` }
  }
  if (!res.ok || j.rt_cd !== '0') return { ok: false, err: `HTTP ${res.status} rt_cd=${j?.rt_cd} ${j?.msg_cd ?? ''} ${j?.msg1 ?? ''}`.trim() }
  const bars = []
  for (const r of Array.isArray(j.output2) ? j.output2 : []) {
    if (String(r?.stck_bsop_date) !== day) continue
    const t = String(r?.stck_cntg_hour ?? '')
    const o = num(r?.stck_oprc), h = num(r?.stck_hgpr), l = num(r?.stck_lwpr), c = num(r?.stck_prpr), v = num(r?.cntg_vol)
    if (!/^\d{6}$/.test(t) || !(o > 0 && h > 0 && l > 0 && c > 0)) continue
    bars.push([t, o, h, l, c, v])
  }
  return { ok: true, bars, returned: Array.isArray(j.output2) ? j.output2.length : 0 }
}

/** 하루치 → { bars(오래된 순 · 중복 제거), calls, err } */
export async function fetchDay(kis, token, ticker, day) {
  const byT = new Map()
  let calls = 0
  for (const hour of HOURS) {
    let r = await fetchChunk(kis, token, ticker, day, hour)
    calls++
    // EGW00201(초당 건수 초과)는 일시 오류 — 2·4·8초 쉬고 다시(최대 3회). 그래도 실패면 파일을 안 쓰므로 재실행이 다시 받는다.
    for (let a = 1; !r.ok && /EGW00201/.test(r.err) && a <= 3; a++) {
      await new Promise((res) => setTimeout(res, 1000 * 2 ** a))
      r = await fetchChunk(kis, token, ticker, day, hour)
      calls++
    }
    if (!r.ok) return { bars: null, calls, err: r.err }
    for (const b of r.bars) byT.set(b[0], b)
    if (r.bars.length === 0) break // 그 날짜 봉이 없다(휴장·조회 범위 밖) — 더 이른 시각도 없다
  }
  return { bars: [...byT.values()].sort((a, b) => a[0].localeCompare(b[0])), calls, err: null }
}

