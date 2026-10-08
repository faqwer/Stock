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
 * 장후 종가 신선도 경고 대상(후보 `BR` R3). `lastPriceAt` 이 부재·파싱 불가·KST 날짜 ≠ 오늘·
 * KST 시각 < 15:30 인 포지션의 티커 배열 — 그 `lastPrice` 는 종가가 아니라 장중 관측값이다.
 * 종가 패스(데몬 15:30~15:40)가 못 돈 날을 **시끄럽게** 만드는 것이 목적이고 판정·저장은
 * 바꾸지 않는다(⛔ 이걸 근거로 재배치를 건너뛰면 어제 손절선이 남는다).
 * 이 모듈은 순수해야 해서(위 머리말) calendar.mjs 를 끌어오지 않는다 — KST 는 DST 가 없어 +9h 로 충분하다.
 *
 * @param {Array<object>} positions
 * @param {string} today - KST 오늘 날짜(`YYYY-MM-DD` 또는 `YYYYMMDD`)
 * @returns {string[]}
 */
export function staleCloseTickers(positions, today) {
  const todayKey = String(today).replaceAll('-', '')
  const out = []
  for (const p of positions ?? []) {
    const t = typeof p?.lastPriceAt === 'string' ? Date.parse(p.lastPriceAt) : NaN
    if (Number.isNaN(t)) {
      out.push(p?.ticker)
      continue
    }
    const kst = new Date(t + 9 * 3600_000).toISOString() // YYYY-MM-DDTHH:MM…(KST 벽시계)
    const day = kst.slice(0, 10).replaceAll('-', '')
    const hhmm = Number(kst.slice(11, 13)) * 100 + Number(kst.slice(14, 16))
    if (day !== todayKey || hhmm < 1530) out.push(p?.ticker)
  }
  return out
}
