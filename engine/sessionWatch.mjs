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
 * 시작해도 09:05 슬롯과 경합하지 않도록 2분(§2.6).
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
