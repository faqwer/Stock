/**
 * 개장 여부를 **누적거래량 변화**로 판정한다 (후보 `AW` · 스펙 §2.2).
 *
 * 순수 모듈이다(import 0) — 확인 CLI(`AW-1`)와 데몬(`AW-2`)이 같은 함수·같은 간격을 쓴다.
 * 판별자가 둘로 갈라지면 한쪽만 고쳐져 정방향·반대 방향이 서로 다른 날을 "휴장" 으로 본다.
 *
 * ⛔ `open`·`quoteIsLive` 를 개장 판정에 쓰지 마라 — 휴장일 `stck_oprc` 는 직전 거래일 시가(>0)다
 *    (2026-09-25 추석 실측). 휴장일 시세는 **동결**이라 누적거래량이 한 자리도 변하지 않는다.
 */

/**
 * 두 조회 사이 간격(기간 · 시각 아님). 휴장일 등식은 9시간 간격에서 실측돼 길이가 CLOSED 신뢰도와
 * 무관하고, 모의 서버 시세 갱신 지연은 미측정이라 1분보다 여유를 둔다. 상한은 09:03 창 끝에서
 * 시작해도 브리핑 상한이 지연 상한(09:20)을 넘지 않도록 2분(§2.6 · BG-3 이후 자동 START 는 AW 가 무장한다).
 */
export const VOLUME_CHANGE_INTERVAL_MS = 120_000

const validVolume = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0

/**
 * 'OPEN' | 'CLOSED' | 'UNKNOWN'. ⛔ 순서 고정 · ⛔ `|| 0`·`?? 0` 세탁 금지 —
 * `(null, 100)` 이 OPEN 이 되면 **조회 실패가 기동을 만든다**.
 */
export function volumeVerdict(v1, v2) {
  if (!validVolume(v1) || !validVolume(v2)) return 'UNKNOWN'
  if (v2 > v1) return 'OPEN'
  if (v2 === v1) return 'CLOSED'
  // 누적값은 줄 수 없다 — 이상 응답을 어느 쪽으로도 접지 않는다.
  return 'UNKNOWN'
}

/** 반대 방향 경보에 필요한 "거래량 불변" 종목 수 — 한 종목의 거래정지가 거짓 경보를 만들지 않게(§4B). */
export const CLOSED_SUSPECT_MIN_TICKERS = 3

/**
 * 반대 방향(`AW-2`) — 달력은 개장인데 실제로는 휴장인 날을 데몬의 **기존 시세 응답**으로 알아챈다.
 * 추가 KIS 호출 0. `observe` 는 `'ALERT' | null` 만 돌려주고 **매매 판정에 쓰지 않는다**(증상 알림).
 *
 * ⛔ 규칙 순서 고정(스펙 §4B R5) · ⛔ 종목 1건으로 단정하지 마라 — 한 종목이라도 증가하면 그날은 LIVE 다.
 */
export function createSessionWatch() {
  let day = null
  let resolved = false
  let first = new Map()
  let flat = new Set()

  return {
    observe(ticker, volume, { phase, isoDate, listedHoliday, halted, nowMs }) {
      if (isoDate !== day) {
        day = isoDate
        resolved = false
        first = new Map()
        flat = new Set()
      }
      if (resolved) return null
      if (phase !== 'REGULAR') return null
      // 오버라이드 날 — `AW-1` 이 이미 OPEN 으로 확인했다.
      if (listedHoliday === true) {
        resolved = true
        return null
      }
      // 거래정지 종목은 개장일에도 거래량이 멈춰 있다 — 관측으로 치면 거짓 경보가 된다.
      if (halted === true) return null
      // 결측은 관측으로 치지 않는다(⛔ 0 으로 세탁 금지 — 결측 쌍이 CLOSED 가 된다).
      if (!validVolume(volume)) return null

      const f = first.get(ticker)
      if (!f) {
        first.set(ticker, { volume, atMs: nowMs })
        return null
      }
      if (nowMs - f.atMs < VOLUME_CHANGE_INTERVAL_MS) return null

      const v = volumeVerdict(f.volume, volume)
      if (v === 'OPEN') {
        resolved = true
        return null
      }
      if (v === 'CLOSED') {
        flat.add(ticker)
        if (flat.size >= CLOSED_SUSPECT_MIN_TICKERS) {
          resolved = true
          return 'ALERT'
        }
        return null
      }
      // 감소 — 이상 응답을 어느 쪽으로도 접지 않고 기준을 다시 잡는다.
      first.set(ticker, { volume, atMs: nowMs })
      return null
    },
  }
}

/**
 * 오늘 정규장 세션이 있었나 — 기준 종목 일봉에 **오늘 날짜 행**이 있는가 (후보 `BA` R1).
 * 'LIVE' | 'STALE' | 'UNKNOWN'. ⛔ 순서 고정.
 *
 * 판정은 **날짜 문자열 정확 일치**다 — 휴장일 `from=to=오늘` 조회가 빈 배열이 아니라 **직전 거래일 행
 * 1건**을 돌려줬다(2026-10-09 실측 M1). ⛔ `bars.length > 0` 으로 줄이지 마라(그 응답이 LIVE 가 된다) ·
 * ⛔ `>=`·`Number()`·`startsWith` 금지. ⛔ 달력·시각·거래량·시가를 섞지 마라 — 달력이 원천이면 달력에
 * 없는 휴장일을 못 잡는 같은 축이고, `quoteIsLive`(시가) 는 휴장일 동결값으로 통과한다(AW §1.1).
 */
export function sessionBarVerdict(bars, todayYmd) {
  if (typeof todayYmd !== 'string' || !/^\d{8}$/.test(todayYmd)) return 'UNKNOWN'
  if (!Array.isArray(bars)) return 'UNKNOWN'
  if (bars.some((b) => b?.date === todayYmd)) return 'LIVE'
  return 'STALE'
}
