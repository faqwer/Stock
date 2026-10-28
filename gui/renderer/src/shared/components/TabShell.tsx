import { Component, useEffect, useRef, type ReactNode, type RefObject } from 'react'
import styles from './TabShell.module.css'

export interface TabDef {
  key: string
  label: string
  /** 함수로 받는다 — 선택되지 않은 탭의 트리를 만들지 않기 위해서다(훅은 화면이 소유한다). */
  render: () => ReactNode
  /**
   * 패널 높이를 끝까지 채운다. **내부에 자체 스크롤을 가진 화면에만 준다**(보유·포착 보드) —
   * 바깥이 스크롤하는 대신 안쪽 리스트가 남은 높이를 전부 쓴다. 콘텐츠 높이대로 흐르는
   * 화면에 주면 짧은 카드가 억지로 늘어난다.
   */
  fill?: boolean
}

interface Props {
  /** 고정 헤더의 윗줄 — 타이틀·액션·`StatusBar`. */
  header: ReactNode
  /** 고정 헤더의 배너 영역 — `SafetyBanners` 등. 비면 자리까지 접힌다. */
  banners?: ReactNode
  tabs: TabDef[]
  active: string
  onChange: (key: string) => void
  /**
   * 탭 대신 패널 전체를 차지하는 화면(GUI 의 설정·전략 관리).
   * 있으면 탭 레일을 감추고 이것만 그린다 — 온보딩 강제 진입을 탭 로직에 섞지 않는다.
   */
  override?: ReactNode
}

/**
 * 웹·GUI 공통 셸 — **고정 헤더 + 탭 레일 + 스크롤되는 패널** (후보 V).
 *
 * ★ **안전 표시를 구조로 보장한다.** `StatusBar`·`SafetyBanners` 는 이 셸의 고정 헤더가
 *   렌더하므로, 탭이 몇 개로 늘어나든 개별 화면이 다시 달 필요가 없고 빠뜨릴 방법도 없다.
 *   화면마다 손으로 달던 시절의 실수(S7 로그 화면이 상태줄 없이 전체를 덮었던 리뷰 차단)가
 *   구조적으로 불가능해진다.
 *
 * ★ **문서 스크롤이 사라진다.** `.shell` 이 `100dvh` 를 차지하고 `.panel` 만 스크롤한다 —
 *   `window.scrollTo` 로 위치를 만지던 코드는 더 이상 동작하지 않는다.
 */
export function TabShell({ header, banners, tabs, active, onChange, override }: Props) {
  const panelRef = useRef<HTMLDivElement>(null)
  const railRef = useRailDrag<HTMLElement>(override == null)
  useRailFade(railRef, override == null, tabs.length)

  // 탭을 바꾸면 새 화면은 맨 위에서 시작한다. 문서가 아니라 패널을 되감는다.
  useEffect(() => {
    panelRef.current?.scrollTo(0, 0)
  }, [active])

  const current = tabs.find((t) => t.key === active) ?? tabs[0]

  // 진입 애니메이션(AT-2) — 최초 표시(인트로와 겹침)는 면제하고, **첫 탭 전환 이후의 노드**에만
  // 클래스를 붙인다. 클래스는 노드 생성 시점부터 있고(key 변경 = 새 노드 → 1회 재생) 이후 리렌더
  // (1초 갱신 등)에서도 유지되므로 진행 중인 애니메이션이 끊기거나 재시작하지 않는다.
  // `data-entering` 은 진입이 끝나면(animationend) DOM 에서 직접 지운다 — 차트 그리기(useChartReveal)가
  // 이 표식이 사라질 때까지 기다린다(2026-10-28 사용자 판정: 화면 안 애니메이션은 화면이 다 나온 뒤).
  // React 는 같은 값('')을 다시 쓰지 않으므로 지운 표식이 리렌더로 되살아나지 않는다.
  const panelKey = override != null ? 'override' : (current?.key ?? '')
  const firstKey = useRef(panelKey)
  const switched = useRef(false)
  if (panelKey !== firstKey.current) switched.current = true
  const entering = switched.current

  return (
    // data-shell — 배경 효과(Ambient)가 인트로 뒤 1회 들어오기(0.8·투명 → 1·불투명)를 건다(헤더 포함 · 2026-10-28 사용자 판정).
    <div className={styles.shell} data-shell="">
      <header className={styles.header}>
        {header}
        <div className={styles.banners}>{banners}</div>
      </header>

      <div className={styles.body}>
        {override == null && (
          <nav className={styles.rail} role="tablist" ref={railRef}>
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                id={`tab-${t.key}`}
                aria-selected={t.key === current?.key}
                aria-controls="tab-panel"
                className={`${styles.tab} ${t.key === current?.key ? styles.tabActive : ''}`}
                onClick={() => onChange(t.key)}
              >
                {t.label}
              </button>
            ))}
          </nav>
        )}

        <div
          className={styles.panel}
          ref={panelRef}
          id="tab-panel"
          role={override == null ? 'tabpanel' : undefined}
          aria-labelledby={override == null && current ? `tab-${current.key}` : undefined}
          // 스크롤바를 감춘 뒤로 **키보드만으로는 패널을 스크롤할 방법이 없다** — 포커스
          // 가능한 자식이 없는 탭에서 특히. 패널 자신이 포커스를 받으면 방향키가 듣는다.
          tabIndex={0}
        >
          <ExitSnapshot swapKey={panelKey} panelRef={panelRef}>
            <div
              key={panelKey}
              className={`${styles.panelInner} ${override == null && current?.fill ? styles.panelFill : ''} ${entering ? styles.panelEnter : ''}`}
              data-panel-inner=""
              data-entering={entering ? '' : undefined}
              onAnimationEnd={(e) => {
                if (e.target === e.currentTarget) e.currentTarget.removeAttribute('data-entering')
              }}
            >
              {override ?? current?.render()}
            </div>
          </ExitSnapshot>
        </div>
      </div>
    </div>
  )
}

/**
 * 탭 레일 양 끝 그라데이션 페이드 — **가려진 탭이 있는 쪽에만** 켠다(2026-10-26 사용자 지시).
 * 스크롤바를 감춰서 "옆에 탭이 더 있다" 는 신호가 없었다. 판정은 data 속성 두 개뿐이고
 * 그리기는 CSS(`.rail[data-fade-start]::before` · `[data-fade-end]::after`)가 한다 — React 상태·재렌더 없음.
 * 세로 레일(넓은 화면)은 가로로 넘치지 않아 두 속성이 붙지 않는다.
 */
function useRailFade(ref: RefObject<HTMLElement | null>, enabled: boolean, count: number) {
  useEffect(() => {
    const el = ref.current
    if (!enabled || !el) return
    const update = () => {
      const rest = el.scrollWidth - el.clientWidth - el.scrollLeft
      el.toggleAttribute('data-fade-start', el.scrollLeft > 1)
      el.toggleAttribute('data-fade-end', rest > 1)
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null
    ro?.observe(el)
    // 탭 수가 같아도 라벨 폭(문구·폰트 로드)이 바뀌면 넘침이 바뀐다 — 버튼도 본다.
    for (const c of el.children) ro?.observe(c)
    return () => {
      el.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
      ro?.disconnect()
    }
  }, [ref, enabled, count])
}

const DRAG_THRESHOLD_PX = 5

/**
 * 탭 레일을 **잡아 끌어 슬라이드**한다 — 마우스·터치·펜 (2026-08-25 사용자 지시 3).
 *
 * 레일은 스크롤바를 감췄으므로(지시 2) 넘치는 탭에 닿을 방법이 이것뿐이다. 좁은 화면의
 * 터치 스와이프는 브라우저가 이미 해 주지만, **데스크톱 마우스**에는 대체 수단이 없다.
 *
 * ★ `hooks/useDragScroll` 을 쓰지 않는다 — 그쪽은 세로 전용이고, 스크롤 체이닝·
 *   `[data-no-drag-scroll]` 같은 리스트 전용 규약을 얹고 있다. 레일이 필요한 것은
 *   **넘치는 축 하나를 끄는 것**뿐이라 여기서 짧게 끝낸다.
 *
 * 축은 pointerdown 시점에 정한다: 가로로 넘치면 가로, 아니면 세로(넓은 화면의 세로 레일).
 * 5px 를 넘겨야 드래그로 판정하고, 그 뒤에 오는 click 을 capture 단계에서 삼킨다 —
 * 탭을 끌었을 뿐인데 손을 뗀 자리의 탭이 선택되면 안 된다.
 */
function useRailDrag<T extends HTMLElement>(enabled: boolean) {
  const ref = useRef<T | null>(null)

  // ★ `enabled` 가 deps 에 있어야 한다. 레일은 `override` 가 걸리면 언마운트되는데
  //   (GUI 온보딩·설정), deps 가 `[]` 면 돌아온 새 노드에 리스너가 다시 붙지 않아
  //   **레일 드래그가 조용히 죽는다**(리뷰 차단).
  useEffect(() => {
    const el = ref.current
    if (!el || !enabled) return

    let pointerId: number | null = null
    let horizontal = true
    let start = 0
    let startScroll = 0
    let didDrag = false

    const onDown = (e: PointerEvent) => {
      // ★ **리셋이 먼저다.** 앞선 제스처가 레일 밖에서 끝나면 `pointerup` 이 이 요소로
      //   오지 않아 `pointerId` 가 살아남는다. 그 상태로 아래 early return 을 타면 옛
      //   `start` 가 남아, 다음 `pointermove` 가 엉뚱한 delta 로 드래그를 확정하고
      //   그 다음 탭 클릭을 삼킨다.
      pointerId = null
      didDrag = false

      // 마우스는 좌클릭만. 터치·펜은 그대로.
      if (e.pointerType === 'mouse' && e.button !== 0) return
      horizontal = el.scrollWidth - el.clientWidth > 1
      // 넘치지 않으면 끌 것이 없다 — 클릭 흐름을 건드리지 않고 빠진다.
      if (!horizontal && el.scrollHeight - el.clientHeight <= 1) return
      pointerId = e.pointerId
      start = horizontal ? e.clientX : e.clientY
      startScroll = horizontal ? el.scrollLeft : el.scrollTop
    }

    const onMove = (e: PointerEvent) => {
      if (pointerId !== e.pointerId) return
      const delta = (horizontal ? e.clientX : e.clientY) - start
      if (!didDrag && Math.abs(delta) > DRAG_THRESHOLD_PX) {
        didDrag = true
        // 드래그가 확정된 뒤에만 캡처 — 그 전엔 정상 클릭 흐름을 방해하지 않는다.
        el.setPointerCapture(e.pointerId)
        el.style.cursor = 'grabbing'
        el.style.userSelect = 'none'
      }
      if (!didDrag) return
      if (horizontal) el.scrollLeft = startScroll - delta
      else el.scrollTop = startScroll - delta
      e.preventDefault()
    }

    const finish = (e: PointerEvent) => {
      if (pointerId !== e.pointerId) return
      pointerId = null
      if (!didDrag) return
      el.style.cursor = ''
      el.style.userSelect = ''
      try {
        el.releasePointerCapture(e.pointerId)
      } catch {
        /* already released */
      }
      // ★ 드래그 뒤의 click 은 **같은 태스크 직후**에 온다. 그 뒤에도 플래그가 남아 있으면
      //   (창 밖에서 손을 떼 click 이 아예 오지 않는 경우) 다음 클릭 하나를 잘못 삼킨다.
      //   click 을 삼킬 기회를 한 번 준 다음 무조건 지운다.
      window.setTimeout(() => {
        didDrag = false
      }, 0)
    }

    // 끌고 난 뒤의 click 을 삼킨다 — 놓은 자리의 탭이 선택되지 않게.
    const onClickCapture = (e: MouseEvent) => {
      if (!didDrag) return
      e.stopPropagation()
      e.preventDefault()
      didDrag = false
    }

    el.addEventListener('pointerdown', onDown)
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', finish)
    el.addEventListener('pointercancel', finish)
    el.addEventListener('click', onClickCapture, true)
    return () => {
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', finish)
      el.removeEventListener('pointercancel', finish)
      el.removeEventListener('click', onClickCapture, true)
    }
  }, [enabled])

  return ref
}

interface ExitSnap {
  clone: HTMLElement
  top: number
  height: number
}

/**
 * 탭 전환의 사라지는 화면(2026-10-28 사용자 판정) — React 는 key 가 바뀌면 옛 화면을 바로 지우므로,
 * 지우기 **직전**(getSnapshotBeforeUpdate · 클래스에만 있는 생명주기)에 옛 화면 DOM 을 복제해 두고
 * 커밋 뒤 패널과 같은 자리에 얹어 `.panelExit` 로 내보낸 다음 지운다.
 * ★ 복제본은 그림일 뿐이다 — 컴포넌트를 다시 그리지 않으므로 조회·폴링·타이머가 새로 돌지 않는다.
 *   입력·보조기술에서 빠진다(inert · aria-hidden · pointer-events none) · 문서 id 는 지운다(같은 id 가 둘이 되지 않게).
 * ★ 복제본은 스크롤 영역(패널) **밖**, 패널의 부모(.body)에 패널과 같은 상자로 얹는다 — 패널이 되감기든(탭 전환) 안 되감기든
 *   (설정 화면 전환은 active 가 그대로라 되감지 않는다 · 2026-10-28 리뷰) 보이던 자리 그대로 사라진다. 옛 scrollTop 만큼 올려 붙인다.
 */
class ExitSnapshot extends Component<{ swapKey: string; panelRef: RefObject<HTMLDivElement | null>; children: ReactNode }> {
  getSnapshotBeforeUpdate(prev: Readonly<{ swapKey: string }>): ExitSnap | null {
    if (prev.swapKey === this.props.swapKey) return null
    const panel = this.props.panelRef.current
    const inner = panel?.querySelector<HTMLElement>(':scope > [data-panel-inner]')
    if (!panel || !inner) return null
    return { clone: inner.cloneNode(true) as HTMLElement, top: panel.scrollTop, height: panel.clientHeight }
  }

  componentDidUpdate(_p: unknown, _s: unknown, snap: ExitSnap | null) {
    const panel = this.props.panelRef.current
    if (!snap || !panel) return
    const { clone } = snap
    // 옛 화면이 아직 들어오는 중이었어도 복제본에서 진입을 다시 재생하지 않는다
    clone.className = clone.className.replace(styles.panelEnter, '')
    clone.removeAttribute('data-entering')
    clone.removeAttribute('data-panel-inner')
    // SVG 리소스(clipPath 등) id 는 남긴다 — 지우면 그 참조가 깨져 사라지는 동안 차트가 통째로 안 그려진다(원본은 커밋 때 이미 지워져 겹치지 않는다)
    for (const n of clone.querySelectorAll('[id]:not(clipPath, linearGradient, radialGradient, pattern, mask, marker, filter)')) n.removeAttribute('id')
    clone.style.marginTop = `${-snap.top}px`
    const host = panel.parentElement
    if (!host) return
    const wrap = document.createElement('div')
    wrap.className = styles.panelExit
    wrap.style.top = `${panel.offsetTop}px`
    wrap.style.left = `${panel.offsetLeft}px`
    wrap.style.width = `${panel.clientWidth}px`
    wrap.style.height = `${snap.height}px`
    wrap.setAttribute('aria-hidden', 'true')
    wrap.setAttribute('inert', '')
    wrap.append(clone)
    host.append(wrap)
    const done = () => wrap.remove()
    wrap.addEventListener('animationend', (e) => {
      if (e.target === wrap) done()
    })
    // animationend 를 놓쳐도(탭이 숨겨진 사이 등) 복제본이 남지 않게
    window.setTimeout(done, 1000)
  }

  render() {
    return this.props.children
  }
}
