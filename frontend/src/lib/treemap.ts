/**
 * squarified 트리맵 — 웹 사본(후보 DI W6 · 원본 gui/renderer/src/shared/lib/treemap.ts · 한쪽만 고치지 마라) (Bruls·Huizing·van Wijk 2000) — 순수 함수 · 의존성 0 (후보 DH).
 *
 * 입력은 가중치 항목, 출력은 컨테이너를 빈틈없이 채우는 사각형이다(면적 ∝ 가중치).
 * 가중치가 유한한 양수가 아닌 항목은 **제외**한다(0 면적 칸을 만들지 않는다). 같은 입력 → 같은 출력:
 * 가중치 내림차순 · 동률은 id 오름차순으로 먼저 정렬한다.
 */

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface TreemapItem<T = unknown> {
  id: string
  weight: number
  data?: T
}

export interface Placed<T = unknown> extends Rect {
  item: TreemapItem<T>
}

/** 한 줄(row)의 최악 가로세로비 — areas 는 이미 컨테이너 면적 단위로 환산된 값. */
function worst(row: number[], side: number): number {
  let sum = 0
  let min = Infinity
  let max = 0
  for (const a of row) {
    sum += a
    if (a < min) min = a
    if (a > max) max = a
  }
  const s2 = sum * sum
  const w2 = side * side
  return Math.max((w2 * max) / s2, s2 / (w2 * min))
}

export function squarify<T>(items: TreemapItem<T>[], rect: Rect): Placed<T>[] {
  if (!(rect.w > 0) || !(rect.h > 0) || !Number.isFinite(rect.w) || !Number.isFinite(rect.h)) return []
  const list = items
    .filter((it) => Number.isFinite(it.weight) && it.weight > 0)
    .sort((a, b) => b.weight - a.weight || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  if (list.length === 0) return []

  const total = list.reduce((s, it) => s + it.weight, 0)
  const scale = (rect.w * rect.h) / total
  const areas = list.map((it) => it.weight * scale)

  const out: Placed<T>[] = []
  let { x, y, w, h } = rect
  let start = 0

  const layoutRow = (from: number, to: number) => {
    let sum = 0
    for (let k = from; k < to; k++) sum += areas[k]
    if (w >= h) {
      // 짧은 변(h)을 따라 세로 기둥을 왼쪽에 세운다.
      const colW = sum / h
      let cy = y
      for (let k = from; k < to; k++) {
        const ch = areas[k] / colW
        out.push({ x, y: cy, w: colW, h: ch, item: list[k] })
        cy += ch
      }
      x += colW
      w -= colW
    } else {
      const rowH = sum / w
      let cx = x
      for (let k = from; k < to; k++) {
        const cw = areas[k] / rowH
        out.push({ x: cx, y, w: cw, h: rowH, item: list[k] })
        cx += cw
      }
      y += rowH
      h -= rowH
    }
  }

  for (let i = 1; i <= list.length; i++) {
    if (i === list.length) {
      layoutRow(start, i)
      break
    }
    const side = Math.min(w, h)
    const cur = areas.slice(start, i)
    if (worst(areas.slice(start, i + 1), side) > worst(cur, side)) {
      layoutRow(start, i)
      start = i
    }
  }
  return out
}
