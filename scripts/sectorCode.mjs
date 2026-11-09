/**
 * KIS 종목마스터 업종 코드 규칙 1벌 — 순수 함수 · import 0 · 부작용 0.
 *
 * 소비자: `scripts/sector-map.mjs`(섹터 지도 · 재내보내기) · `scripts/analysis/dn5-swing.mjs`(분석 도구).
 * 따로 둔 이유: `sector-map.mjs` 를 import 하는 파일은 0 이어야 한다(`G-DK8` · DK 불변식 1) — 분석 도구가 이 함수 하나
 * 때문에 지도 CLI 를 통째로 import 하던 것을 끊는다. ⛔ 사본을 만들지 마라 · ⛔ 매매 판정 경로(engine/·build-plan 등)에서
 * import 하지 마라(섹터는 표시 전용 축이다).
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
