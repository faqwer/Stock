/**
 * 캔들 단일 행 — 웹 `frontend/src/lib/types.ts` 의 Candle 과 동일 shape.
 *
 * **`dry_run` 컬럼이 없다.** 캔들은 시장 사실이라 파티션 축이 없다(스펙 §1.2 · §2 불변식 6).
 * `date` 는 KIS 원문 'YYYYMMDD' 문자열이다.
 *
 * GUI 트리에 사본을 두는 이유: CLAUDE.md 원칙 "`shared/`에 코드 넣지 마라" —
 * 웹(`frontend/src/lib/types.ts`)과 GUI(`gui/renderer/src/shared/types/candles.ts`)가
 * 각자 자기 트리에 정의하고, 회귀(`scripts/test-candle-geometry.mjs`)가 갈림을 잡는다.
 */
export interface Candle {
  date: string   // 'YYYYMMDD'
  open: number
  high: number
  low: number
  close: number
  volume: number
}
