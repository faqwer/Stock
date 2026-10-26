import { useEffect, useRef, useState } from 'react'
import type { StrategySelection, StrategySummary } from '../lib/trackRecord'
import { sameSelection, selectionKey } from '../lib/trackRecord'
import { formatPnlPair, num } from '../lib/format'
import panels from './panels.module.css'
import styles from './TrackRecordCard.module.css'

/** 이 거리(px)를 넘게 끌었으면 선택이 아니라 스크롤로 본다. */
const DRAG_SLOP = 6

/**
 * 전략 선택 카드 행 — **카드 최상단**(§1.3).
 *
 * 선택이 카드 전체(요약 지표·30일 밴드·곡선·이력·월별)를 바꾸므로, **무엇을 보고 있는지가
 * 숫자보다 먼저 읽혀야 한다.** 아래에 두면 지표를 다 읽은 뒤에야 그것이 어느 전략의 것인지
 * 알게 된다.
 *
 * **한 줄 가로 슬라이드.** 전략은 계속 늘어난다 — 줄바꿈으로 쌓으면 카드 높이가 자라
 * 요약 지표가 화면 밖으로 밀린다.
 *
 * **스크롤바는 감추고 카드를 끌어서 민다.** 터치는 원래 스와이프되지만 마우스는 그렇지
 * 않아서, 스크롤바까지 없애면 데스크톱에서 넘길 방법이 사라진다. 끌기와 클릭은
 * `DRAG_SLOP` 으로 가른다 — 안 그러면 밀 때마다 손이 놓인 카드가 선택된다.
 *
 * **순서는 고정이다**(전체 → 태그 오름차순 → 미분류 · §2 불변식 2). 성과순으로 정렬하면
 * 5분 폴링마다 카드가 자리를 옮겨 방금 누른 것을 다시 찾아야 한다.
 */
export function TrackRecordStrategies({
  rows,
  selected,
  onSelect,
}: {
  rows: StrategySummary[]
  selected: StrategySelection
  onSelect: (next: StrategySelection) => void
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const drag = useRef({ active: false, startX: 0, startLeft: 0, moved: 0 })
  const [dragging, setDragging] = useState(false)

  // 가장자리 페이드(2026-10-26) — 가려진 카드가 있는 쪽에만 data 속성을 붙이고 CSS mask 가 그린다.
  // 스크롤바를 감춰서 "옆에 카드가 더 있다" 는 신호가 없었다(탭 레일 `useRailFade` 와 같은 판정).
  const many = rows.length > 1
  useEffect(() => {
    const el = scroller.current
    if (!many || !el) return
    const update = () => {
      el.toggleAttribute('data-fade-start', el.scrollLeft > 1)
      el.toggleAttribute('data-fade-end', el.scrollWidth - el.clientWidth - el.scrollLeft > 1)
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    // 창 크기가 같아도 칸 폭·카드 내용이 바뀌면 넘침이 바뀐다 — 자신과 카드를 함께 본다.
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null
    ro?.observe(el)
    for (const c of el.children) ro?.observe(c)
    return () => {
      el.removeEventListener('scroll', update)
      ro?.disconnect()
    }
  }, [many, rows.length])

  // 전략이 하나뿐이면 "전체" 카드만 남는다 — 고를 것이 없으니 줄 자체를 내지 않는다.
  if (rows.length <= 1) return null

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // 터치·펜은 브라우저의 관성 스크롤이 이미 더 낫다. 마우스만 가로챈다.
    if (e.pointerType !== 'mouse') return
    const el = scroller.current
    if (!el) return
    drag.current = { active: true, startX: e.clientX, startLeft: el.scrollLeft, moved: 0 }
    setDragging(true)
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = scroller.current
    if (!drag.current.active || !el) return
    const dx = e.clientX - drag.current.startX
    drag.current.moved = Math.max(drag.current.moved, Math.abs(dx))
    el.scrollLeft = drag.current.startLeft - dx
  }

  const endDrag = () => {
    if (!drag.current.active) return
    drag.current.active = false
    setDragging(false)
  }

  return (
    <div
      ref={scroller}
      className={`${styles.strategyRow} ${dragging ? styles.strategyRowDragging : ''}`}
      role="group"
      aria-label="전략 선택"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerLeave={endDrag}
    >
      {rows.map((r) => {
        const on = sameSelection(r.selection, selected)
        const pair = formatPnlPair(r.totalPnlKrw, r.totalPnlPct)
        const tone = !r.totalPnlKrw ? '' : r.totalPnlKrw > 0 ? panels.up : panels.down

        return (
          <button
            key={selectionKey(r.selection)}
            type="button"
            className={`${styles.strategyCard} ${on ? styles.strategyCardOn : ''}`}
            aria-pressed={on}
            title={r.title}
            onClick={() => {
              // 끌어서 민 것이면 선택이 아니다.
              if (drag.current.moved > DRAG_SLOP) return
              onSelect(r.selection)
            }}
          >
            <span className={styles.strategyName}>{r.label}</span>
            <span className={`${styles.strategyPct} ${tone}`}>{pair.line2}</span>
            <span className={`${styles.strategyKrw} ${tone}`}>{pair.line1}</span>
            <span className={styles.strategyCount}>
              {r.tradeCount == null ? '거래 없음' : `${num(r.tradeCount)}건`}
            </span>
          </button>
        )
      })}
    </div>
  )
}
