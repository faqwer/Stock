/**
 * 백테스트 탭 국면 칸 순위 변경 (후보 DU · 2026-11-13 사용자 요청 — 끌어서 놓기·키보드 화살표 공용).
 * 순수 함수 — `test-gate` `G-DU13` 이 값으로 잰다(⛔ React·DOM import 금지 · 타입 표기만 · 지울 수 있는 문법만).
 */

/** 순서 있는 키 배열에서 `from` 의 키를 최종 위치 `to` 로 옮긴 새 배열. `from` 이 범위 밖이면 그대로(복사) · `to` 는 양 끝으로 접는다. */
export function moveKey(list: readonly string[], from: number, to: number): string[] {
  const next = [...list]
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= next.length) return next
  const t = Math.max(0, Math.min(to, next.length - 1))
  const [k] = next.splice(from, 1)
  next.splice(t, 0, k)
  return next
}

/** 끌어서 놓기의 삽입 위치(행 사이 0..length) → `moveKey` 의 최종 위치. 자기 자리 위·아래 = 변화 없음. */
export function dropTarget(from: number, insertAt: number): number {
  return insertAt > from ? insertAt - 1 : insertAt
}
