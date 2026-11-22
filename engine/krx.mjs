/**
 * KRX Open API 공용 판독 1벌 — GET 1건 · 숫자 판독 (후보 DK B1 에서 이동 · DN-3 C-1 월간 보유 시총 선발과 공유).
 *
 * 소비자: 섹터 지도 산출(표시 전용 · `scripts/` 의 지도 CLI) · `scripts/core-monthly.mjs`(시총 상위 30 스냅샷) ·
 * `scripts/leader-l1.mjs`(DN-8 주도주 L1 일별 스냅샷 · 두 시장).
 * 매매 경로는 표시 전용 지도 CLI 를 import 하지 않는다(DK 격리 · G-DK8) — 그래서 공용 부분을 여기 둔다. ⛔ 사본 금지.
 * ⚠️ 약관(U3): 인증키는 헤더로만 · URL·응답 본문·키를 로그·예외·파일에 싣지 않는다. KIS 가 아니라 limiter 밖이다.
 */

import { httpTimeoutMs } from './httpTimeout.mjs'

const KRX_BASE = 'https://data-dbg.krx.co.kr/svc/apis'
export const KRX_KEY_ENV = 'KRX_API_KEY'
/** 유가증권(KOSPI) 일별매매정보 — 종가·거래량·시가총액(`MKTCAP`). */
export const KRX_KOSPI_STOCK_PATH = 'sto/stk_bydd_trd'
/** 코스닥 일별매매정보 — 같은 필드 형식(DN-5·6·7 백테스트 원천 · DN-8 주도주 L1 스냅샷). */
export const KRX_KOSDAQ_STOCK_PATH = 'sto/ksq_bydd_trd'
/** ETF 일별매매정보(EK-1 · 백테스트 원천 전용) — ⚠️ 주식과 키가 다르다: `ISU_CD` 가 6자리 단축코드 · `ISU_SRT_CD`·`MKT_NM` 없음. */
export const KRX_ETF_PATH = 'etp/etf_bydd_trd'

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
 * KRX GET 1건(B1). 재시도 없음. 인증키는 헤더로만. 실패 사유는 e.name·HTTP 상태까지 —
 * ⛔ URL·헤더·응답 본문을 싣지 않는다(본문이 키를 메아리칠 수 있다).
 * @returns {Promise<{ ok: true, rows: Array } | { ok: false, reason: string, detail: string }>}
 */
export async function krxGet(fetchImpl, key, path, basDd) {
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

