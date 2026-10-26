/**
 * 포지션 요약 매핑 — 장중(제어 서버)과 장후(settle-day.mjs)가 **공유하는** 순수 함수.
 *
 * 두 곳이 각자 매핑을 들고 있으면 필드가 하나 추가될 때 장중 화면과 장후 스냅샷이
 * 조용히 갈라진다. 한 함수를 부르게 해서 그 갈라짐을 원천 차단한다.
 *
 * **파일 I/O·경로 계산을 두지 않는다.** vite는 설정 파일을 esbuild로 번들해 임시 파일로
 * 실행하는데, 거기에 `import.meta.url`을 쓰는 모듈이 끌려 들어가면 경로가 임시 파일
 * 기준으로 바뀐다. 이 모듈이 순수한 한 번들되어도 안전하다.
 *
 * 여기로 옮기지 **않은** 것: todayTrades·todayFills·실현손익 집계. 이들은 §4.4의 필터
 * 등식(dryRun 경계, filledQty > 0, side === 'sell')에 의존하므로 제어 서버가 재현하면
 * 두 집계가 어긋난다. 장중 화면에서 그 값들은 장후 스냅샷 값을 그대로 둔다.
 */

// ⛔ 말단 모듈만 import 한다 — risk.mjs·state.mjs·paths.mjs 를 끌면 GUI main 의 loadSummarize(창 뜨기 전)가
//    `STOCK_ROOT` 불량에 던져 GUI 기동이 실패한다(BR-2 리뷰 · G-BR2-4).
import { priceIsSane } from './priceSanity.mjs'

// rationale은 LLM이 쓴 자연어다. 스냅샷은 공개 URL로 배포되는 파일이라 임의 길이·임의
// 개행이 그대로 실리면 안 된다. 길이 제한을 쓰기 측에 두면 소비처가 늘어도 한 곳에서 잠긴다.
// (XSS는 React 기본 이스케이프가 막는다 — 소비 측에서 dangerouslySetInnerHTML을 쓰지 않는다.)
const RATIONALE_MAX = 300

export function normalizeRationale(v) {
  if (typeof v !== 'string') return null
  const s = v
    .replace(/\r\n?/g, '\n') // CRLF·CR → LF
    .replace(/\n{3,}/g, '\n\n') // 3연속 이상 개행은 2개로
    .trim()
  if (!s) return null
  return s.length > RATIONALE_MAX ? `${s.slice(0, RATIONALE_MAX)}…` : s
}

/**
 * positions 배열 → 대시보드가 소비하는 요약(민감정보 제외, §11).
 *
 * @param {Array<object>} positions - positions.json의 positions 배열
 * @returns {{ positions: Array<object>, totalUnrealizedPct: number, positionsCount: number }}
 */
export function summarizePositions(positions) {
  const rows = (positions ?? []).map((p) => {
    const last = p.lastPrice ?? p.avgPrice
    const unrealizedPct = p.avgPrice
      ? Number((((last - p.avgPrice) / p.avgPrice) * 100).toFixed(2))
      : null
    return {
      ticker: p.ticker,
      name: p.name,
      qty: p.qty,
      avgPrice: p.avgPrice,
      lastPrice: last,
      unrealizedPct,
      holdingDays: p.holdingDays ?? 0,
      strategyTag: p.strategyTag ?? null,
      stopLoss: p.stopLoss?.price ?? null,
      tp1: p.takeProfit?.[0]?.price ?? null,
      tp2: p.takeProfit?.[1]?.price ?? null,
      trailingActive: !!p.trailingStop?.active,
      eodExit: p.eodExit ?? null,
      // 상세 뷰용(2026-08-04). rationale은 daemon이 진입 시 기록한다 — 그 이전 보유분은
      // null이고 UI가 "근거 기록 없음"을 표기한다(소급 조인하지 않는다).
      rationale: normalizeRationale(p.rationale),
      entryDate: p.entryDate ?? null, // 캔들 위 진입 마커용
      // 트레일링선을 그리려면 기준값이 있어야 한다. trailingActive 불리언만으로는 못 그린다.
      peakPrice: p.trailingStop?.peakPrice ?? null,
      trailPct: p.trailingStop?.trailPct ?? null,
    }
  })
  const totalUnreal = rows.reduce(
    (s, r) => s + (r.unrealizedPct ?? 0) * (r.avgPrice ?? 0) * (r.qty ?? 0),
    0,
  )
  const totalBase = rows.reduce((s, r) => s + (r.avgPrice ?? 0) * (r.qty ?? 0), 0)
  return {
    positions: rows,
    totalUnrealizedPct: totalBase > 0 ? Number((totalUnreal / totalBase).toFixed(2)) : 0,
    positionsCount: rows.length,
  }
}

/**
 * 오늘 D봉을 종가로 믿는 수집 시각 상한(KST HHMM · 후보 `BR-2` §1.2 V2 분기). 2026-10-26 실측(3/3 종목)에서
 * 16:00 이후 수집한 오늘 D봉 close·거래량·저가가 15:50 수집값과 달랐다 — KRX 애프터마켓(16:00~20:00 ·
 * 2026-09-14~) 체결이 반영된다. 그 뒤에 받은 봉은 종가가 아니다.
 * ⛔ 환경변수·설정 플래그로 바꾸지 마라(늦추면 오염된 봉으로 손절선을 긋는다).
 */
export const CANDLE_CLOSE_TRUST_BEFORE_HHMM = 1600

/**
 * 오늘 D봉을 종가로 믿는 수집 시각 하한(KST HHMM · BR-2). 그 전에 받은 오늘 봉은 08:30 자리표시 봉·장중
 * 부분 봉·종가 단일가(랜덤엔드 ~15:30:30) 미확정 값일 수 있다. 데몬 종가 패스 시작(`daemon.mjs`
 * `CLOSING_PASS_START_HHMM`)과 같은 값이지만 축이 다르다(관측 시각 vs 캔들 수집 시각) — ⛔ 서로 import 하지 마라.
 */
export const CANDLE_CLOSE_TRUST_FROM_HHMM = 1535

/**
 * 장후 종가 판정(후보 `BR-2` R2) — 재배치(`rollover-lines`)와 정산 경고(`settle-day`)가 공유하는
 * **유일한** 종가 판정이다(⛔ 사본 금지). 데몬 종가 패스의 `lastPrice` 는 관측값이고 2/2 표본에서
 * 종가와 달랐다 — 그래서 오늘 D봉 `close`(KIS `stck_clpr` · settle-day 가 이미 받는다)를 주 원천으로
 * 쓰고, 없으면 관측값으로 돌되 `source: 'OBSERVED'` 로 **시끄럽게** 만든다(호출부가 경고한다).
 * 오늘 D봉이라도 캔들 파일 `updatedAt` 이 KST 오늘 [15:35, 16:00) 밖이면(부재·파싱 불가 포함) 미검증이다
 * (15:35 전 = 미확정 · 16:00 이후 = V2 애프터마켓 오염).
 * ⛔ 두 값을 평균·최댓값·최솟값으로 섞지 마라 · ⛔ 신선하지 않은 D봉이면 다른 날 봉의 close 를 쓰지 마라.
 * 이 모듈은 순수해야 해서 calendar.mjs 를 끌어오지 않는다 — KST 는 DST 가 없어 +9h 로 충분하다.
 *
 * @param {object} pos - 포지션(`lastPrice`·`avgPrice`)
 * @param {Array<object>|null} dailyBars - 캔들 파일의 `periods.D`(오래된 것부터) · 판독 실패·부재는 `null`
 * @param {string} todayYmd - KST 오늘 `YYYYMMDD`
 * @param {string|undefined} candleUpdatedAt - 캔들 파일의 `updatedAt`(ISO)
 * @returns {{ price: number, source: 'CANDLE'|'OBSERVED', mismatch: boolean, observed: number,
 *   reason: null|'NO_TODAY_BAR'|'COLLECTED_EARLY'|'COLLECTED_LATE' }} reason 은 OBSERVED 의 사유(경고 문구용)
 */
/** `closeOf` 의 OBSERVED 사유 → 경고 문구. rollover-lines·settle-day 가 공유한다(⛔ 호출부 사본 금지). */
export const CLOSE_REASON_KO = Object.freeze({
  NO_TODAY_BAR: '오늘 D봉 없음(--no-candles·수집 실패·데몬 생존일)',
  COLLECTED_EARLY: '15:35 이전 수집 — 장중·단일가 전 값일 수 있음',
  COLLECTED_LATE: '16:00 이후 수집 또는 수집 시각 불명 — 애프터마켓 반영 가능',
})

export function closeOf(pos, dailyBars, todayYmd, candleUpdatedAt) {
  const observed = pos.lastPrice ?? pos.avgPrice
  const n = Array.isArray(dailyBars) ? dailyBars.length : 0
  const last = n >= 2 ? dailyBars[n - 1] : null
  const prev = n >= 2 ? dailyBars[n - 2] : null
  const close = last?.close
  const prevClose = prev?.close
  // 신선 = 마지막 봉이 오늘 · 오늘 close 와 앞 봉 close 가 유한 양수 · 앞 봉 대비 ±30% 이내.
  // typeof 검사가 먼저다 — 문자열 "81700" 을 숫자로 세탁하지 않는다(손상은 미검증 경로).
  const todayBar =
    last !== null &&
    String(last.date) === todayYmd &&
    typeof close === 'number' && Number.isFinite(close) && close > 0 &&
    typeof prevClose === 'number' && Number.isFinite(prevClose) && prevClose > 0 &&
    priceIsSane(close, prevClose)
  if (!todayBar) return { price: observed, source: 'OBSERVED', mismatch: false, observed, reason: 'NO_TODAY_BAR' }
  const t = typeof candleUpdatedAt === 'string' ? Date.parse(candleUpdatedAt) : NaN
  const kst = Number.isNaN(t) ? null : new Date(t + 9 * 3600_000).toISOString() // KST 벽시계
  const sameDay = kst !== null && kst.slice(0, 10).replaceAll('-', '') === todayYmd
  const hhmm = sameDay ? Number(kst.slice(11, 13)) * 100 + Number(kst.slice(14, 16)) : NaN
  if (sameDay && hhmm < CANDLE_CLOSE_TRUST_FROM_HHMM) {
    return { price: observed, source: 'OBSERVED', mismatch: false, observed, reason: 'COLLECTED_EARLY' }
  }
  // 날짜가 다르거나 · 부재·파싱 불가 · 16:00 이후 — 전부 미검증(NaN 비교는 거짓이라 !(… < …) 로 쓴다)
  if (!(sameDay && hhmm < CANDLE_CLOSE_TRUST_BEFORE_HHMM)) {
    return { price: observed, source: 'OBSERVED', mismatch: false, observed, reason: 'COLLECTED_LATE' }
  }
  return { price: close, source: 'CANDLE', mismatch: observed !== close, observed, reason: null }
}
