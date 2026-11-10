/**
 * KIS 종목마스터 업종 코드 규칙 1벌 — 순수 함수 · import 0 · 부작용 0.
 *
 * 소비자: `scripts/sector-map.mjs`(섹터 지도 · 재내보내기) · `scripts/analysis/dn5-swing.mjs`(분석 도구) ·
 * `scripts/leader-l1.mjs`(DN-8 `LEAD_ON` 업종 원천).
 * 따로 둔 이유: `sector-map.mjs` 를 import 하는 파일은 0 이어야 한다(`G-DK8` · DK 불변식 1) — 분석 도구가 이 함수 하나
 * 때문에 지도 CLI 를 통째로 import 하던 것을 끊는다. ⛔ 사본을 만들지 마라.
 * **매매 판정 소비자는 `scripts/leader-l1.mjs` 1곳**이다(DN-8 `LEAD_ON` · 마스터 판독 실패 = `LEAD_ON=false` = 신규 0 ·
 * 보수 방향). 그 밖의 매매 판정 경로(engine/·build-plan 등)에서 import 하지 마라(`G-DK8b` 목록 리터럴 1건 · `G-L1-12`).
 * `engine/` 은 업종 맵을 **인자로만** 받는다.
 */

/**
 * 분류. 중분류는 제조업에만 채워진다 — 있으면 중분류, 없으면 대분류, 둘 다 없거나 형식 밖이면 null(=미분류).
 */
export function krxSectorCode(big, mid) {
  const ok = (v) => typeof v === 'string' && /^\d{4}$/.test(v) && v !== '0000'
  if (ok(mid)) return mid
  if (ok(big)) return big
  return null
}

/**
 * KOSPI 마스터 본문(EUC-KR 디코드 뒤 텍스트) → `Map<ticker, 업종 코드>` (중분류 우선 · 미분류 종목은 넣지 않는다).
 * `part2Len` 은 `core-monthly.mjs::MASTER_PART2_LEN` 을 호출부가 넘긴다 — 이 파일은 import 0 이라 그 상수를 받는다(⛔ 리터럴 사본 금지).
 * 본문은 `dn5-swing.mjs::loadSectors` 에서 옮겼다(분석 도구·DN-8 이 같은 판독 1벌).
 */
export function masterSectorMap(text, part2Len) {
  if (typeof text !== 'string' || !Number.isInteger(part2Len) || part2Len <= 0) throw new TypeError('masterSectorMap(text, part2Len): 문자열·양의 정수가 필요하다')
  const m = new Map()
  for (const row of text.split(/\r?\n/)) {
    if (row.length <= part2Len) continue
    const p2 = row.slice(-part2Len)
    const ticker = row.slice(0, row.length - part2Len).slice(0, 9).trim()
    if (!/^\d{6}$/.test(ticker)) continue
    const code = krxSectorCode(p2.slice(3, 7), p2.slice(7, 11))
    if (code) m.set(ticker, code)
  }
  return m
}
