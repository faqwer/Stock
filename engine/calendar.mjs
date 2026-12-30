/**
 * 한국 증시 캘린더 — 영업일·장 시간·동시호가 판정
 *
 * KRX 시간(KST):
 *   08:30~09:00  장전 동시호가(PRE_AUCTION)
 *   09:00~15:20  정규 매매(REGULAR)
 *   ※ 지연 개장일(아래 `LATE_OPEN_MINUTES` · 예: 첫 개장일 10:00)은 09:00 경계만 그 분만큼 뒤로 민다(후보 `GN`).
 *   15:20~15:30  장마감 동시호가(POST_AUCTION)
 *   그 외        CLOSED / PRE_MARKET
 *
 * 휴장일은 매년 12월 초 KRX가 공지 → 아래 리스트를 매년 갱신해야 한다.
 * https://open.krx.co.kr/contents/OPN/01/01050002/OPN01050002.jsp
 */

const KST = 'Asia/Seoul'

// 2026·2027년 KRX 폐장일. 매년 KRX 공지 후 갱신(2027 은 공고 전 선등록 — 아래 주석). 임시공휴일·선거 시 추가 필요.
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
  // ⛔ **`2026-09-28`(월)을 다시 넣지 마라 — 그날은 개장한다** (2026-09-23 확인 · 사용자 판정).
  //    한 번 `'추석 연휴 대체 (9/26 토)'` 로 들어와 있었고, 그것은 **규정 오적용**이었다.
  //    **설날·추석 연휴의 대체공휴일은 일요일과 겹칠 때만** 생긴다 — 2026년 추석 연휴는
  //    9/24(목)~9/26(토)라 **토요일 겹침이고 대체 대상이 아니다**(인사혁신처: 28일 지정 논의 없음).
  //    ⚠️ **바로 아래 `10-05` 와 규정이 다르다** — 삼일절·광복절·개천절·한글날·어린이날·
  //    부처님오신날은 **토·일 모두** 대체지만 설날·추석은 **일요일만**이다. 이 둘을 같은 규칙으로
  //    읽은 것이 원인이었다. ⚠️ 정부가 **임시공휴일**로 지정하면 그때 더한다(별도 조치 · 2023년 10/2 전례).
  //    🚨 **틀리면 조용하다** — 폐장으로 잘못 넣으면 그날 브리핑·자동 START 가 서고
  //    **보유가 있으면 손절 감시가 0** 이다. 감시자 v8 은 데몬이 **마지막으로 심은**
  //    `is_trading_day`(직전 거래일의 true)를 보므로 달력 휴장 평일마다 울릴 수 있어 오판일과
  //    정상 휴장일을 가르지 못한다. 안전망은 `AW` 다 — GUI 가 달력 휴장 평일 정규장 개시 직후
  //    대표 종목 거래량 변화로 개장을 확인하고, 열렸으면 그날 하루만 아래 오버라이드로 개장 취급한다.
  '2026-10-05', // 개천절 대체 (10/3 토)
  '2026-10-09', // 한글날
  '2026-12-25', // 크리스마스
  '2026-12-31', // 연말 폐장
  // 2027년 — KRX 공식 휴장일 공고(통상 12월) 전 선등록(2026-11-10). 평일만 적는다(주말은 위 판정이 이미 휴장).
  //   출처: 우주항공청 「2027년 월력요항」(2026-06-29 발표 · 관보 · 천문우주지식정보 누리집) 보도·정리
  //   (세계일보 2026-06-29 · KB Think · month2k · publicholidays.co.kr · dallyeok.com 교차 확인) +
  //   「관공서의 공휴일에 관한 규정」 대체공휴일 조항. ⚠️ 원문(astro.kasi.re.kr)은 이 세션에서 열지 못했다 — 공고가 나오면 대조한다.
  //   2027 부터 노동절·제헌절이 관공서 공휴일(토·일·공휴일 겹침 시 대체) — 대체공휴일 7일(설·노동절·제헌절·광복절·개천절·한글날·성탄절).
  //   ⚠️ 미확정: 선거일·임시공휴일(월력요항에 없음) · 노동절·제헌절 대체공휴일의 KRX 휴장 여부(공고로 확인) · 현충일(6/6 일)은 대체 대상 아님.
  '2027-01-01', // 신정 (금)
  '2027-02-08', // 설날 연휴 (월 · 설날 2/7 일)
  '2027-02-09', // 설날 대체공휴일 (화 · 연휴가 일요일과 겹침)
  '2027-03-01', // 삼일절 (월)
  '2027-05-03', // 노동절 대체공휴일 (월 · 5/1 토) — ⚠️ KRX 휴장 여부 공고 확인
  '2027-05-05', // 어린이날 (수)
  '2027-05-13', // 부처님오신날 (목 · 음력 4/8)
  '2027-07-19', // 제헌절 대체공휴일 (월 · 7/17 토) — ⚠️ KRX 휴장 여부 공고 확인
  '2027-08-16', // 광복절 대체공휴일 (월 · 8/15 일)
  '2027-09-14', // 추석 연휴 (화)
  '2027-09-15', // 추석 (수)
  '2027-09-16', // 추석 연휴 (목) — 일요일 겹침 없음 → 대체 없음
  '2027-10-04', // 개천절 대체공휴일 (월 · 10/3 일)
  '2027-10-11', // 한글날 대체공휴일 (월 · 10/9 토)
  '2027-12-27', // 성탄절 대체공휴일 (월 · 12/25 토)
  '2027-12-31', // 연말 휴장 (금 · KRX 관례)
])

/**
 * 지연 개장일 표 (후보 `GN` · 2026-12-22) — 키 `YYYY-MM-DD`(KST) · 값 = 정규장 개장 지연 **분**(양의 정수).
 * 세션 경계(`sessionPhaseByClock`)와 2단계 자동 트리거(`gui/main/premarket.ts::stageTimesToday`)가 **여기서만** 파생한다.
 *
 * ⛔ **KRX 공고(보도) 확인 뒤에만 넣는다 — 관례로 선등록하지 마라 · "매년 첫 거래일 +60" 같은 규칙 파생 금지.**
 *    비대칭이 근거다: 표에 **없는** 지연일은 그날 신규 진입 0(손실 아님)으로 끝나지만, 표에 **잘못 있는** 정상일은
 *    09:00~ 정규장을 `PRE_AUCTION` 으로 보아 **그 시간만큼 손절 감시가 0** 이다. 갱신은 매년 `Y-3`(휴장일 대조)와 한 묶음.
 * ⛔ 파일·환경변수를 보지 않는다(`HOLIDAYS` 와 같은 이유 — 판독 실패가 세션 판정을 흔들면 안 된다).
 * 불변식(`G-GN2`): 키는 거래일(평일 ∧ `HOLIDAYS` 밖) · 값은 정수 ≥ 1 · 09:00 + 값 < 15:15(신규 진입 마감).
 */
const LATE_OPEN_MINUTES = new Map([
  ['2027-01-04', 60], // 첫 개장일 정규장 10:00 개장(종료 15:30 그대로) — 2026-12-17 보도(KRX 발표 · SBS Biz·비즈워치) · 실측 선례 2026-01-02 1분봉 첫 봉 10:00
])

/** 그날(KST) 정규장 개장 지연 분 — 표에 없으면 0. */
export function lateOpenMinutes(date = new Date()) {
  return LATE_OPEN_MINUTES.get(kstParts(date).isoDate) ?? 0
}

/** 그날(KST) 정규장 개장 시각 — 자정부터의 분(지연 개장 반영 · 후보 HB). */
export function regularOpenMinutes(date = new Date()) {
  return 9 * 60 + lateOpenMinutes(date)
}

/** `date` 의 KST 날짜에서 자정부터 `minutes` 분이 지난 순간의 epoch ms — 초 단위로 비교해야 하는 창이 쓴다(후보 HB). */
export function kstMinuteMs(minutes, date = new Date()) {
  return Date.parse(`${kstParts(date).isoDate}T00:00:00+09:00`) + minutes * 60_000
}

/** 표 사본(게이트 `G-GN2` 의 불변식 검사용 · 소비자 판정에 쓰지 마라 — 판정은 `lateOpenMinutes`). */
export function lateOpenEntries() {
  return [...LATE_OPEN_MINUTES.entries()]
}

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

/**
 * 달력 오판일 개장 오버라이드 (후보 `AW` · 스펙 §2.5). 값 = `YYYY-MM-DD`(KST).
 *
 * 그 날짜와 같을 때만 `HOLIDAYS` 를 무시한다 — 수명은 비교식이 정한다(자정 자연 소멸).
 * 설정 주체는 GUI 하나이고(거래량 변화로 개장이 **실측된** 날만) 자식 프로세스는 env 상속으로 받는다.
 * ⛔ 이 이름 리터럴을 다른 곳에 복사하지 마라 — 소비자는 이 상수를 import 한다.
 */
export const MARKET_OPEN_OVERRIDE_ENV = 'STOCK_MARKET_OPEN_OVERRIDE'

// 파일·네트워크를 보지 않는다 — 판독 실패가 매매일 판정을 흔들면 안 된다.
// 형식이 정확히 맞지 않으면 없는 것으로 본다(⛔ trim·정규화 금지 — 손상값을 살려 쓰지 않는다).
function openOverrideDate() {
  if (typeof process === 'undefined') return null
  const v = process.env?.[MARKET_OPEN_OVERRIDE_ENV]
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null
}

export function isTradingDay(date = new Date()) {
  const p = kstParts(date)
  // ⛔ 주말 검사가 오버라이드보다 **앞**이다 — 오버라이드는 휴장 → 개장 한 방향 · 평일만.
  if (p.wday === 0 || p.wday === 6) return false
  if (HOLIDAYS.has(p.isoDate) && p.isoDate !== openOverrideDate()) return false
  return true
}

/** 달력(`HOLIDAYS`)상 평일 휴장일인가. **오버라이드를 보지 않는다** — AW 확인 대상 판정용. */
export function isListedHoliday(date = new Date()) {
  const p = kstParts(date)
  return p.wday !== 0 && p.wday !== 6 && HOLIDAYS.has(p.isoDate)
}

/**
 * 시계로 본 세션 구간 — 휴장 달력(`HOLIDAYS`)은 보지 않는다 · 지연 개장 표(`LATE_OPEN_MINUTES`)는 본다(`GN`).
 * 경계 리터럴의 소유자는 이 함수 하나다. 'PRE_MARKET' | 'PRE_AUCTION' | 'REGULAR' | 'POST_AUCTION' | 'CLOSED'
 * ⛔ 분(minutes-of-day) 산수다 — HHMM 정수에 지연 분을 더하지 마라(900 + 90 = 990 은 없는 시각).
 * 지연일에 밀리는 것은 PRE_AUCTION → REGULAR 경계 하나뿐이다(08:30·15:20·15:30 무변경).
 */
export function sessionPhaseByClock(date = new Date()) {
  const { hh, mm } = kstParts(date)
  const t = hh * 60 + mm
  if (t < 8 * 60 + 30) return 'PRE_MARKET'
  if (t < 9 * 60 + lateOpenMinutes(date)) return 'PRE_AUCTION'
  if (t < 15 * 60 + 20) return 'REGULAR'
  if (t < 15 * 60 + 30) return 'POST_AUCTION'
  return 'CLOSED'
}

// 데몬 정상 종료 시각(KST HHMM). 메인 루프의 종료 판정과 종가 패스의 끝이 같은 값을 본다 — 갈라지면
// 종가 패스가 종료 뒤로 밀리거나(무의미) 종료를 KIS 조회로 늦춘다. 리터럴의 소유자는 여기 하나다 —
// `engine/daemon.mjs` 는 재export 만 한다(후보 `DI-2` · settle-day·장중 섹터 자식이 데몬 그래프를 끌지 않게).
export const DAEMON_END_HHMM = 1540

/** 'HOLIDAY' | 'PRE_MARKET' | 'PRE_AUCTION' | 'REGULAR' | 'POST_AUCTION' | 'CLOSED' */
export function marketPhase(date = new Date()) {
  return isTradingDay(date) ? sessionPhaseByClock(date) : 'HOLIDAY'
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

/**
 * 이번 달의 **몇 번째 거래일**인가 (1부터). 거래일이 아니면 0. (스펙 ③ §7.1 · 5회차)
 *
 * 달력의 1일이 아니라 **거래일** 기준이다 — 주말·공휴일·임시공휴일이 앞에 놓이면 그 다음
 * 영업일이 1번째가 된다. 임시공휴일은 위 `HOLIDAYS` 에 등록되는 순간 자동 반영된다.
 */
export function tradingDayOrdinalInMonth(date = new Date()) {
  if (!isTradingDay(date)) return 0
  const today = kstParts(date)
  let n = 1
  // UTC 자정 = KST 09:00 이라 같은 날짜로 되돌아온다(로컬 TZ 가 끼어들지 않는다).
  for (let d = 1; d < today.d; d++) {
    if (isTradingDay(new Date(Date.UTC(today.y, today.m - 1, d)))) n++
  }
  return n
}

/**
 * 오늘이 **이번 달의 첫 KIS 거래일**인가 (스펙 ③ §7.1 · D-6).
 *
 * ★ **`tradingDayOrdinalInMonth` 위에 세운다** (5회차 · B6). 재시도 창(1~5번째 거래일)이
 *   같은 셈을 쓰는데 두 함수를 따로 두면 판정이 갈라진다 — 한쪽만 고쳐지는 날 코어가
 *   한 달에 두 번 편성되거나 통째로 빠진다.
 *
 * ℹ️ **지금 프로덕션 호출자는 0건이다** (리뷰 2회차 `delete:`). 5회차에서 apply-plan·
 *   core-monthly 가 전부 재시도 창(ordinal ≤ 5) 판정으로 갈아탔기 때문이다. 그래도 남기는
 *   이유: ① **스펙 ③ §7.1 이 "기존 계약 그대로" 로 명시한 이름**이라 삭제는 스펙 이탈이고
 *   기획자 승인 사항이다 ② `tradingDayOrdinalInMonth` 의 **1줄 파생이라 갈라질 수 없다**
 *   (test-gate G-M38 이 두 값의 동치를 잠근다) ③ 유지 비용이 이 한 줄뿐이다.
 *   **새 코드는 이것을 쓰지 마라** — 편성 가능 여부는 재시도 창이 결정한다(§7.3 규칙 1).
 *
 * ⚠️ **뒤늦게 등록된 임시공휴일은 흡수하지 못한다** — 트리거가 이미 발동한 뒤에 등록되면
 * 그 달의 코어 편성은 하루 이른 날짜로 끝난 상태다. 대비책은 강제 리밸런싱(§7.4)이다.
 */
export const isMonthlyTriggerDay = (date = new Date()) => tradingDayOrdinalInMonth(date) === 1

/**
 * 그 달의 코어 편성이 허용되는 거래일 범위의 상한 (스펙 ③ §7.1 · 5회차 · B6).
 * 1 = 첫 거래일(정상) · 2~5 = 재시도. 6번째부터는 그 달을 코어 없이 보낸다(§7.5).
 */
export const CORE_REFRESH_MAX_ORDINAL = 5

/**
 * `date` **직전의** 거래일 (후보 `DE` — 손실 청산 재진입 차단 창). `nextTradingDay` 와 같은 14일 상한 · 같은 이유로 던진다.
 */
export function previousTradingDay(date = new Date()) {
  const p = kstParts(date)
  for (let i = 1; i <= 14; i++) {
    const d = new Date(Date.UTC(p.y, p.m - 1, p.d - i))
    if (isTradingDay(d)) return d
  }
  throw new Error(`직전 거래일을 14일 안에서 찾지 못했다 (기준 ${p.isoDate}) — HOLIDAYS 표를 확인하라.`)
}

/**
 * `date` **다음의** 거래일 (스펙 ③ §7.1). 장후 편성이 "내일 기준" 으로 판정하는 데 쓴다.
 *
 * 최대 14일 앞까지만 본다 — 그보다 멀면 `HOLIDAYS` 가 오염됐다는 뜻이고, 조용히 엉뚱한
 * 날짜를 돌려주는 것보다 던지는 편이 낫다(그 값이 곧 그 달의 자금 배분 여부를 가른다).
 */
export function nextTradingDay(date = new Date()) {
  const p = kstParts(date)
  for (let i = 1; i <= 14; i++) {
    const d = new Date(Date.UTC(p.y, p.m - 1, p.d + i))
    if (isTradingDay(d)) return d
  }
  throw new Error(`다음 거래일을 14일 안에서 찾지 못했다 (기준 ${p.isoDate}) — HOLIDAYS 표를 확인하라.`)
}
