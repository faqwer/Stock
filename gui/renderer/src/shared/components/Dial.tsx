import { useRef } from 'react'

import styles from './Dial.module.css'

/**
 * 시계 다이얼 (후보 BY R7 · BY-2 가 그대로 재사용한다 — 사본을 만들지 마라).
 *
 * 12시가 고정 경계이고 구간이 시계 방향으로 이어진다. 시침 = 인접 구간의 경계라 구간이 N 개면
 * 시침은 N−1 개다. 값은 정수 1% 단위(3.6°) · 시침은 이웃 시침을 넘지 못한다(입력 제약이고
 * 저장값을 고치는 clamp 가 아니다).
 *
 * ⛔ 이 부품은 검증을 하지 않는다 — 합이 100 이 아닌 값도 그대로 그린다(남는 부분은 빈 배경).
 *    빨강·저장 거부의 판정은 호출 화면이 main 의 검증 결과로 한다.
 * ⛔ 색을 고르지 않는다 — `color`·`fg` 는 호출 화면이 테마 변수(`var(--…)`)로 넘긴다.
 *
 * 모양은 파이 차트다(BY-2 판정 7). 라벨 `이름 N%` 는 칸 안에 들어갈 때만 안에 쓰고, 안 들어가면 그 칸만
 * 바깥 지시선 라벨로 뺀다(같은 쪽 라벨이 겹치면 위에서부터 결정론적으로 민다 · 숨기지 않는다).
 * 0% 칸은 부채꼴 없이 다이얼 아래에 `이름 0%` 로 적는다. 조작(경계 손잡이·키보드·입력 제약)은 그대로다.
 * 경계 손잡이는 보이지 않는다(판정 8) — 칸 경계 위 투명 잡기 영역 + 키보드 포커스 링만 있다.
 */

export interface DialSegment {
  value: number
  color: string
  label: string
  /** 칸 안 글자색(테마 변수). 칸 색 `color` 와 대비 AA 인 짝이어야 한다. 생략하면 본문색. */
  fg?: string
}

interface Props {
  /** 12시에서 시계 방향 순서. 정상 합은 100 이다. */
  segments: DialSegment[]
  /** 조작 순간 새 값 배열(정수). 사용자 행위에 대한 응답일 때만 불린다. */
  onChange: (values: number[]) => void
  /** 접근성 그룹 이름. */
  title: string
}

const W = 240
const H = 140
const CX = W / 2
const CY = 66
const R = 58
const THUMB = 9
const FONT = 7
const LABEL_GAP = 9 // 바깥 라벨 사이 최소 세로 간격
const INSET = 4 // 안쪽 라벨 상자와 칸 경계선·원 둘레 사이 최소 여유
const INSIDE_RADII = [0.6, 0.5, 0.7, 0.4] // 안쪽 라벨 반지름 후보(× R) — 앞에서부터 처음 맞는 자리

/** 중심에서 `pct`(누적 %, 12시 기준 시계 방향) 방향 반지름 `r` 위의 점. */
const pt = (pct: number, r: number): [number, number] => {
  const rad = (pct * 3.6 * Math.PI) / 180
  return [CX + r * Math.sin(rad), CY - r * Math.cos(rad)]
}

/** 시침 `i` 를 `pos`(누적 %)로 옮긴 새 값 배열. 이웃 시침 사이로 clamp 한다(입력 제약). */
function moveHand(values: number[], i: number, pos: number): number[] {
  const start = values.slice(0, i).reduce((a, b) => a + b, 0)
  const end = i + 1 < values.length - 1 ? start + values[i] + values[i + 1] : 100
  const p = Math.min(Math.max(Math.round(pos), start), Math.max(start, end))
  const next = [...values]
  next[i] = p - start
  next[i + 1] = end - p
  return next
}

export default function Dial({ segments, onChange, title }: Props) {
  const svgRef = useRef<SVGSVGElement | null>(null)
  const handRefs = useRef<(SVGGElement | null)[]>([])
  const dragging = useRef<number | null>(null)

  const values = segments.map((s) => (Number.isFinite(s.value) ? s.value : 0))
  const hands = segments.length - 1
  const cum: number[] = []
  values.reduce((acc, v) => {
    cum.push(acc + v)
    return acc + v
  }, 0)

  const emit = (next: number[]) => {
    if (next.some((v, k) => v !== values[k])) onChange(next)
  }

  const posFromPointer = (e: React.PointerEvent, cur: number): number => {
    // 화면 좌표 → viewBox 좌표로 바꾼 뒤 원 중심 (CX, CY) 기준으로 잰다. 원 중심은 그림 상자의
    // 정중앙이 아니고(CY ≠ H/2), 상자가 줄면 위아래 여백도 생기므로 CTM 역변환이 유일하게 맞는 기준이다.
    const ctm = svgRef.current?.getScreenCTM()
    if (!ctm) return cur
    const p0 = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse())
    const dx = p0.x - CX
    const dy = p0.y - CY
    const deg = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360
    let p = Math.round(deg / 3.6)
    // 12시를 가로지르는 점프(0 ↔ 100)는 현재 위치에서 가까운 쪽으로 푼다.
    if (p - cur > 50) p -= 100
    else if (p - cur < -50) p += 100
    return p
  }

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (hands < 1) return
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return
    // 누른 자리에서 가장 가까운 시침을 잡는다.
    const target = ((posFromPointer(e, 0) % 100) + 100) % 100
    let best = 0
    let bestDist = Infinity
    cum.slice(0, hands).forEach((c, k) => {
      const d = Math.min(Math.abs(c - target), 100 - Math.abs(c - target))
      if (d < bestDist) {
        bestDist = d
        best = k
      }
    })
    dragging.current = best
    e.currentTarget.setPointerCapture(e.pointerId)
    handRefs.current[best]?.focus()
    emit(moveHand(values, best, posFromPointer(e, cum[best])))
  }

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const k = dragging.current
    if (k === null) return
    emit(moveHand(values, k, posFromPointer(e, cum[k])))
  }

  const endDrag = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragging.current === null) return
    dragging.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }

  const onKeyDown = (e: React.KeyboardEvent, k: number) => {
    let delta = 0
    let to: number | null = null
    const start = cum[k] - values[k]
    const maxSeg = (k + 1 < hands ? cum[k + 1] : 100) - start // 이웃 시침(또는 100)까지
    switch (e.key) {
      case 'ArrowLeft':
      case 'ArrowDown':
        delta = -1
        break
      case 'ArrowRight':
      case 'ArrowUp':
        delta = 1
        break
      case 'PageDown':
        delta = -10
        break
      case 'PageUp':
        delta = 10
        break
      case 'Home':
        to = 0
        break
      case 'End':
        to = maxSeg
        break
      default:
        return
    }
    e.preventDefault()
    const nextSeg = to ?? values[k] + delta
    emit(moveHand(values, k, start + nextSeg))
  }

  const valueText = segments.map((s, k) => `${s.label} ${values[k]}%`).join(' · ')

  // 칸 기하 — 합이 100 을 넘어도 원을 한 바퀴 넘겨 그리지 않는다(남는 부분은 빈 배경).
  let offset = 0
  const geo = segments.map((s, k) => {
    const start = offset
    const v = Math.max(0, Math.min(100 - start, values[k]))
    offset += v
    return { s, k, start, v, mid: start + v / 2 }
  })
  const shown = geo.filter((g) => g.v > 0)
  // 전 칸이 0(호출 화면이 값을 모를 때 넘기는 빈 원 0/0)이면 목록을 쓰지 않는다 — 모르는 값을 `0%` 로 단정하지 않는다.
  const zeros = shown.length > 0 ? geo.filter((g) => g.v === 0) : []
  const text = (g: (typeof geo)[number]) => `${g.s.label} ${values[g.k]}%`
  // 안쪽 라벨은 이름·% 두 줄이다. 라벨 상자의 네 모서리가 칸 경계선(양쪽 반지름)과 원 둘레에서 모두 INSET 이상
  // 떨어지는 반지름을 정해진 순서(INSIDE_RADII)로 찾고, 없으면 그 칸만 바깥 지시선 라벨로 뺀다(결정론).
  const insidePos = (g: (typeof geo)[number]): [number, number] | null => {
    const w = Math.max(g.s.label.length, String(values[g.k]).length + 1) * FONT * 1.05
    const h = FONT * 2.4
    const span = (g.v * 3.6 * Math.PI) / 180
    for (const f of INSIDE_RADII) {
      const [x, y] = pt(g.mid, R * f)
      const ok = [-1, 1].every((sx) =>
        [-1, 1].every((sy) => {
          const dx = x + (sx * w) / 2 - CX
          const dy = y + (sy * h) / 2 - CY
          const r = Math.hypot(dx, dy)
          if (r > R - INSET) return false
          if (g.v >= 100) return true
          // 모서리의 각(12시 기준 시계 방향 · rad)이 칸 안이고, 가까운 경계 반지름까지의 수직 거리가 INSET 이상.
          const a = (Math.atan2(dx, -dy) + 2 * Math.PI) % (2 * Math.PI)
          const rel = (a - (g.start * 3.6 * Math.PI) / 180 + 2 * Math.PI) % (2 * Math.PI)
          if (rel > span) return false
          const edge = Math.min(rel, span - rel)
          return (edge >= Math.PI / 2 ? r : r * Math.sin(edge)) >= INSET
        }),
      )
      if (ok) return [x, y]
    }
    return null
  }
  const fitsInside = (g: (typeof geo)[number]) => insidePos(g) !== null

  // 바깥 라벨 — 좌·우 쪽별로 y 순 정렬 뒤 위에서부터 최소 간격을 지키게 민다.
  const outside = shown
    .filter((g) => !fitsInside(g))
    .map((g) => {
      const [rx, ry] = pt(g.mid, R)
      const [ex, ey] = pt(g.mid, R + 7)
      return { g, rx, ry, ex, ey, ty: ey, right: ex >= CX }
    })
  for (const right of [true, false]) {
    const side = outside.filter((o) => o.right === right).sort((a, b) => a.ey - b.ey || a.g.k - b.g.k)
    side.forEach((o, n) => {
      o.ty = Math.max(o.ty, n > 0 ? side[n - 1].ty + LABEL_GAP : 8)
      o.ty = Math.min(o.ty, H - 18)
    })
  }

  return (
    <svg
      ref={svgRef}
      className={styles.dial}
      viewBox={`0 0 ${W} ${H}`}
      role="group"
      aria-label={title}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <circle className={styles.track} cx={CX} cy={CY} r={R} />
      {shown.map((g) =>
        g.v >= 100 ? (
          <circle key={`arc-${g.k}`} className={styles.wedge} cx={CX} cy={CY} r={R} fill={g.s.color} />
        ) : (
          <path
            key={`arc-${g.k}`}
            className={styles.wedge}
            fill={g.s.color}
            d={`M ${CX} ${CY} L ${pt(g.start, R)[0]} ${pt(g.start, R)[1]} A ${R} ${R} 0 ${g.v > 50 ? 1 : 0} 1 ${pt(g.start + g.v, R)[0]} ${pt(g.start + g.v, R)[1]} Z`}
          />
        ),
      )}
      {shown
        .filter(fitsInside)
        .map((g) => {
          const [x, y] = insidePos(g) as [number, number]
          return (
            <text key={`in-${g.k}`} className={styles.inLabel} x={x} y={y} fill={g.s.fg ?? 'var(--color-text-primary)'} fontSize={FONT} textAnchor="middle">
              <tspan x={x} dy="-0.2em">{g.s.label}</tspan>
              <tspan x={x} dy="1.2em">{values[g.k]}%</tspan>
            </text>
          )
        })}
      {outside.map((o) => (
        <g key={`out-${o.g.k}`}>
          <polyline className={styles.leader} points={`${o.rx},${o.ry} ${o.ex},${o.ey} ${o.ex + (o.right ? 3 : -3)},${o.ty}`} />
          <text className={styles.outLabel} x={o.ex + (o.right ? 5 : -5)} y={o.ty} fontSize={FONT} textAnchor={o.right ? 'start' : 'end'} dominantBaseline="middle">
            {text(o.g)}
          </text>
        </g>
      ))}
      {zeros.length > 0 && (
        <text className={styles.outLabel} x={CX} y={H - 6} fontSize={FONT} textAnchor="middle">
          {zeros.map(text).join(' · ')}
        </text>
      )}
      {cum.slice(0, hands).map((c, k) => {
        const [x, y] = pt(Math.min(100, Math.max(0, c)), R)
        const max = (k + 1 < hands ? cum[k + 1] : 100) - (c - values[k])
        return (
          <g
            key={`hand-${k}`}
            ref={(el) => {
              handRefs.current[k] = el
            }}
            className={styles.hand}
            role="slider"
            tabIndex={0}
            aria-label={`${segments[k].label} 비중`}
            aria-valuemin={0}
            aria-valuemax={Math.max(0, max)}
            aria-valuenow={values[k]}
            aria-valuetext={valueText}
            onKeyDown={(e) => onKeyDown(e, k)}
          >
            {/* 손잡이는 보이지 않는다(판정 8) — 투명한 잡기 영역만 두고, 키보드 포커스일 때만 링을 그린다. */}
            <circle className={styles.thumb} cx={x} cy={y} r={THUMB} />
          </g>
        )
      })}
    </svg>
  )
}
