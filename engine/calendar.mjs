/**
 * 한국 증시 캘린더 — 영업일·장 시간·동시호가 판정
 *
 * KRX 시간(KST):
 *   08:30~09:00  장전 동시호가(PRE_AUCTION)
 *   09:00~15:20  정규 매매(REGULAR)
 *   15:20~15:30  장마감 동시호가(POST_AUCTION)
 *   그 외        CLOSED / PRE_MARKET
 *
 * 휴장일은 매년 12월 초 KRX가 공지 → 아래 리스트를 매년 갱신해야 한다.
 * https://open.krx.co.kr/contents/OPN/01/01050002/OPN01050002.jsp
 */

const KST = 'Asia/Seoul'

// 2026년 KRX 폐장일. 매년 KRX 공지 후 갱신. 임시공휴일·선거 시 추가 필요.
const HOLIDAYS = new Set([
  '2026-01-01', // 신정
  '2026-02-16', // 설 연휴
  '2026-02-17', // 설날
  '2026-02-18', // 설 연휴
  '2026-03-02', // 삼일절 대체 (3/1 일)
  '2026-05-01', // 근로자의 날
  '2026-05-05', // 어린이날
  '2026-05-25', // 부처님오신날 대체 (5/24 일)
  '2026-08-17', // 광복절 대체 (8/15 토)
  '2026-09-24', // 추석 연휴
  '2026-09-25', // 추석
  '2026-09-28', // 추석 연휴 대체 (9/26 토)
  '2026-10-05', // 개천절 대체 (10/3 토)
  '2026-10-09', // 한글날
  '2026-12-25', // 크리스마스
  '2026-12-31', // 연말 폐장
])

/** 현재 시각을 KST의 { y, m, d, hh, mm, wday } 로 분해. wday: 0=일, 6=토 */
export function kstParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: KST,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  }).formatToParts(date)
  const g = (t) => parts.find((p) => p.type === t).value
  const wdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
  return {
    y: Number(g('year')),
    m: Number(g('month')),
    d: Number(g('day')),
    hh: Number(g('hour')),
    mm: Number(g('minute')),
    wday: wdayMap[g('weekday')],
    isoDate: `${g('year')}-${g('month')}-${g('day')}`,
  }
}

export function isTradingDay(date = new Date()) {
  const p = kstParts(date)
  if (p.wday === 0 || p.wday === 6) return false
  if (HOLIDAYS.has(p.isoDate)) return false
  return true
}

/** 'HOLIDAY' | 'PRE_MARKET' | 'PRE_AUCTION' | 'REGULAR' | 'POST_AUCTION' | 'CLOSED' */
export function marketPhase(date = new Date()) {
  if (!isTradingDay(date)) return 'HOLIDAY'
  const { hh, mm } = kstParts(date)
  const t = hh * 100 + mm
  if (t < 830) return 'PRE_MARKET'
  if (t < 900) return 'PRE_AUCTION'
  if (t < 1520) return 'REGULAR'
  if (t < 1530) return 'POST_AUCTION'
  return 'CLOSED'
}

export function isRegularSession(date = new Date()) {
  return marketPhase(date) === 'REGULAR'
}

/** 신규 진입 허용 시간대. 15:15 이후는 슬리피지 회피로 금지 (§6.3) */
export function canOpenNewPosition(date = new Date()) {
  if (marketPhase(date) !== 'REGULAR') return false
  const { hh, mm } = kstParts(date)
  return hh * 100 + mm < 1515
}
