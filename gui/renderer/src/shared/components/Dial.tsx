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
 * ⛔ 색을 고르지 않는다 — `color` 는 호출 화면이 테마 변수(`var(--…)`)로 넘긴다.
 */

export interface DialSegment {
  value: number
  color: string
  label: string
}

interface Props {
  /** 12시에서 시계 방향 순서. 정상 합은 100 이다. */
  segments: DialSegment[]
  /** 조작 순간 새 값 배열(정수). 사용자 행위에 대한 응답일 때만 불린다. */
  onChange: (values: number[]) => void
  /** 접근성 그룹 이름. */
  title: string
}

const CX = 60
const CY = 60
const R = 46
const STROKE = 14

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
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return cur
    const dx = e.clientX - (rect.left + rect.width / 2)
    const dy = e.clientY - (rect.top + rect.height / 2)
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
  let offset = 0

  return (
    <svg
      ref={svgRef}
      className={styles.dial}
      viewBox="0 0 120 120"
      role="group"
      aria-label={title}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <circle className={styles.track} cx={CX} cy={CY} r={R} strokeWidth={STROKE} />
      {segments.map((s, k) => {
        const start = offset
        const v = Math.max(0, Math.min(100 - start, values[k])) // 합이 100 을 넘어도 원을 한 바퀴 넘겨 그리지 않는다
        offset += v
        if (v === 0) return null
        return (
          <circle
            key={`arc-${k}`}
            className={styles.arc}
            cx={CX}
            cy={CY}
            r={R}
            pathLength={100}
            strokeWidth={STROKE}
            stroke={s.color}
            strokeDasharray={`${v} ${100 - v}`}
            strokeDashoffset={-start}
            transform={`rotate(-90 ${CX} ${CY})`}
          />
        )
      })}
      <line className={styles.noon} x1={CX} y1={CY - R - STROKE / 2} x2={CX} y2={CY - R + STROKE / 2} />
      {cum.slice(0, hands).map((c, k) => {
        const rad = (Math.min(100, Math.max(0, c)) * 3.6 * Math.PI) / 180
        const x = CX + R * Math.sin(rad)
        const y = CY - R * Math.cos(rad)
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
            <line className={styles.needle} x1={CX} y1={CY} x2={x} y2={y} />
            <circle className={styles.hub} cx={CX} cy={CY} r={3} />
            <circle className={styles.thumb} cx={x} cy={y} r={STROKE / 2 + 2} />
          </g>
        )
      })}
    </svg>
  )
}
