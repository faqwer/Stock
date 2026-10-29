/**
 * CandleChart — SVG 캔들 차트 (스펙 §1.6).
 *
 * **GUI 사본 (T-1d 세션 3 · §1.8 A안).**
 * 원본: `frontend/src/components/CandleChart.tsx`.
 * import 경로만 GUI 트리에 맞게 바꿨다. 로직은 100% 동일.
 *
 * **차트 라이브러리를 넣지 않는다**(§2 불변식 7). 캔들은 사각형과 선분이고
 * 거래량은 막대다 — `<rect>` 와 `<line>` 몇 개로 끝난다.
 *
 * **렌더 순서:** 거래량(뒤) → 캔들(중간) → 이평선(앞) — 이평선이 캔들 위에 그려진다(§1.4).
 * **SVG 는 `preserveAspectRatio="none"`** 이라 안에 `<text>` 를 쓰면 찌그러진다.
 * 축 라벨·수평선 라벨·툴팁은 전부 HTML overlay 로 얹는다.
 *
 * `period` 를 prop 으로 받는다(세션 3 계약 — 내부 상태로 두지 않는다).
 * `candles` 는 이미 오래된 것부터 정렬된 상태다(훅이 보장).
 *
 * **줌·팬 (개정 7 · 2026-08-24 사용자 요구) — viewBox 를 건드리지 않는다.**
 * 개정 4~6 은 viewBox 를 좁혀 확대했다. 그러면 x 와 y 가 **함께** 커져서 캔들이
 * 세로로도 늘어나고, 가격 영역과 거래량 영역의 높이 비율까지 화면에서 달라졌다.
 *
 * 이제 확대는 **보이는 봉의 개수를 줄이는 것**이다:
 *   · viewBox 는 `0 0 600 200` 고정 — 가격 75% / 거래량 25% 높이가 절대 변하지 않는다.
 *   · 봉이 적어질수록 `slotW` 가 커져 **가로로만** 넓어진다.
 *   · y축은 `candleGeometry` 가 **보이는 구간의 고가·저가로 매번 다시 잡는다** —
 *     확대하면 그 구간이 위아래로 꽉 찬다(`PAD` 만큼의 여백을 두고).
 * 상태는 `{ count, offset }` 뿐이다. `offset` 은 **오른쪽 끝에서 몇 봉 떨어졌는가**라
 * 폴링으로 봉이 하나 늘어도 `offset=0` 이면 최신 봉에 계속 붙어 있는다.
 *
 * **개정 6 (사용자 요구 1·3·4·5·6):**
 * 1. **팬은 포인터가 차트를 벗어나면 끝난다** — `setPointerCapture` 를 걸지 않는다.
 *    캡처를 잡으면 창 밖까지 드래그가 따라다녀서, 손을 뗀 위치를 모른 채 차트가 계속 밀렸다.
 * 3. 기준선(평단/트리거가)을 실선으로 그린다 — 가격 게이지를 없앤 자리를 대신한다.
 * 4. 크로스헤어 + 툴팁(고가·저가·종가).
 * 5. 오른쪽 가격축 눈금.  6. 아래쪽 날짜축.
 *
 * **개정 9 — 드래그 소유권.** 팬이 가능한 동안 wrapper 에 `data-no-drag-scroll` 을 단다.
 * 부모 상세 패널의 `useDragScroll` 이 이 표식을 보고 물러선다. React 의
 * `stopPropagation()` 으로는 못 막는다 — 그 훅은 **네이티브** 리스너라 root 에 위임된
 * React 합성 이벤트보다 **먼저** 실행되고, 5px 만 움직여도 `setPointerCapture` 를
 * 채가서 차트가 pointermove 를 잃는다.
 *
 * **개정 10 — 매매 마커 (2026-10-29 사용자 요구).** 체결한 봉에 ▲(매수)·▼(매도)를, 포착 차트에는
 * 포착한 봉의 세로 점선과 진입 범위 띠를 그린다. 봉 매칭은 `lib/tradeMarkers` 가 소유한다.
 * 삼각형은 SVG 에 그리면 `preserveAspectRatio="none"` 에 찌그러지므로 HTML overlay 다.
 * 마커는 포인터를 받지 않는다 — 내용은 크로스헤어 툴팁이 그 봉을 가리킬 때 함께 읽는다.
 *
 * **개정 11 — 마커 등장 (2026-10-29 사용자 요구).** 차트를 그리는 동안(`revealingRef`)은 마커·포착을 숨기고,
 * 다 그려지면(폭 97% · `DRAWN_RATIO`) 마커가 시간순으로 하나씩 튀어나오고(0.8→1.1→1) 마지막 마커 뒤에 잠깐 쉬었다가
 * 포착(점선·라벨·띠)이 서서히 나타난다.
 * 차트 그리기와 같은 결로 **CSS 모션이 아니라 JS(Web Animations)** 다 — 차트 CSS 모션 0건(G-AT4). 리빌 훅은
 * 두 벌 바이트 동일 계약이라 손대지 않고 여기서 `revealingRef` 가 내려가기를 rAF 로 기다린다.
 * 재생은 차트를 새로 그릴 때뿐 — 폴링·줌·팬으로 다시 붙는 마커는 그대로 보인다.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Candle } from '../types/candles'
import {
  candleGeometry,
  formatCandleDate,
  pickTickIndices,
  CVB_W,
  CVB_H,
  PRICE_H,
  MA_WINDOWS,
} from '../lib/candleGeometry'
import { useChartReveal, REVEAL_PAD, type RevealMemory } from '../lib/useChartReveal'
import { tradeMarkers, type MarkerFill, type SideAgg } from '../lib/tradeMarkers'
import styles from './CandleChart.module.css'

/** 기본으로 보여줄 봉 수 — 데이터가 이보다 적으면 있는 만큼만. */
const DEFAULT_DISPLAY: Record<'D' | 'W' | 'M', number> = { D: 120, W: 60, M: 60 }

/** 이평선 CSS 변수 이름 */
const MA_VAR: Record<number, string> = {
  5: 'var(--ma-5)',
  20: 'var(--ma-20)',
  60: 'var(--ma-60)',
  120: 'var(--ma-120)',
}

/**
 * 최대 확대 = 봉 10개. 더 줄이면 이평선이 점 몇 개로 끊기고 y축이 한 봉의
 * 변동폭에 붙어 요동친다.
 */
const MIN_BARS = 10

/** 마커 등장(개정 11) — 한 개가 튀어나오는 시간 · 다음 마커까지 간격 · 마지막 마커 뒤 쉼 · 포착 페이드 시간 */
const POP_MS = 360
const POP_GAP_MS = 140
const CAP_PAUSE_MS = 350
const CAP_FADE_MS = 1200
/**
 * 그리기 폭이 이 비율에 닿으면 "다 그려졌다" 로 본다. 리빌은 3초 감속 곡선(1−(1−p)³)이라 97% 는 약 2.1초 —
 * 끝(3초)까지 기다리면 화면은 이미 다 그려졌는데 마커가 1초 가까이 안 나와 어색했다(사용자 관측 2026-10-29).
 */
const DRAWN_RATIO = 0.97
const POP_FRAMES: Keyframe[] = [
  { transform: 'scale(0.8)', opacity: 0 },
  { transform: 'scale(1.1)', opacity: 1, offset: 0.6 },
  { transform: 'scale(1)', opacity: 1 },
]

/** 날짜축에 찍을 눈금 최대 개수 — 더 많으면 라벨이 겹친다 */
const DATE_TICKS = 5

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

/**
 * 보이는 구간. `offset` 은 **오른쪽 끝(최신 봉)에서 떨어진 봉 수**다 —
 * 절대 인덱스로 두면 폴링으로 봉이 하나 늘 때마다 화면이 과거로 밀린다.
 */
interface View {
  count: number
  offset: number
}

export interface CandleChartProps {
  /** 오래된 것부터 정렬된 봉 배열. 이평선 계산은 전체로, 화면은 보이는 구간만. */
  candles: Candle[]
  /** 처음 보여줄 봉 수. 기본값은 period 별 DEFAULT_DISPLAY. */
  displayCount?: number
  period: 'D' | 'W' | 'M'
  stopLoss?: number | null
  takeProfit1?: number | null
  takeProfit2?: number | null
  /** 기준가 — 보유는 평단가, 포착은 트리거가. 실선으로 그린다. */
  anchorPrice?: number | null
  /** 기준선 라벨. 예: `평단`, `트리거`. */
  anchorLabel?: string
  /** 차트 그리기(AT-4) 재생 키 — 종목. 바뀌고 봉이 있을 때만 재생(폴링·기간·줌은 재생 안 함). */
  revealKey?: string
  /** 재생 기억(AT-4) — 탭 전환엔 언마운트되고 기간 전환엔 살아 있는 부모의 ref */
  revealMemory?: RevealMemory
  /** 매매 마커(개정 10) — 이 차트의 종목. 없으면 마커를 그리지 않는다. */
  ticker?: string
  /** 체결 이력. 다른 종목이 섞여 있어도 된다(`ticker` 로 거른다). */
  fills?: MarkerFill[] | null
  /**
   * 포착 시각(ISO) — 포착 차트만. **최초 포착 시각이다** — 미러가 `added_at` 을 싣지 않아
   * DB `default now()` 의 첫 삽입 시각이 upsert 에도 남는다(며칠 남은 종목은 첫날에 선다).
   */
  capturedAt?: string | null
  /** 진입 범위(포착) — 양 끝이 다 있어야 띠를 그린다. */
  entryMin?: number | null
  entryMax?: number | null
}

export function CandleChart({
  candles,
  displayCount,
  period,
  stopLoss,
  takeProfit1,
  takeProfit2,
  anchorPrice = null,
  anchorLabel = '평단',
  revealKey = '',
  revealMemory,
  ticker,
  fills = null,
  capturedAt = null,
  entryMin = null,
  entryMax = null,
}: CandleChartProps) {
  const baseCount = displayCount ?? DEFAULT_DISPLAY[period]

  // ── 줌·팬 상태 ────────────────────────────────────────────
  const [rawView, setRawView] = useState<View>({ count: baseCount, offset: 0 })

  // ── 크로스헤어 상태 (개정 6 요구 4) ───────────────────────
  //
  // **봉 인덱스만 갖는다(개정 8).** 가로선은 포인터 y 가 아니라 그 봉의 **종가**에 붙는다 —
  // 십자의 교점이 실제 캔들에 걸려야 "이 날 이 가격" 을 읽는 도구가 된다.
  // 포인터를 따라다니면 아무 가격이나 가리키는 선이 된다(사용자 지적).
  const [cursor, setCursor] = useState<number | null>(null)

  // period 전환 시 초기화 — 스펙: "useEffect([ticker, period])". period 는 버튼이 아니라 **봉의 주기**라
  // 새 봉이 도착한 시점에 리셋된다(주기 전환 중 이전 봉을 유지 · 2026-10-27 · 재마운트 없음).
  // ticker 는 상위(BoardDetail·StockDetail)가 period 를 'D' 로 되돌려 간접 처리한다.
  // candles 참조를 의존에 걸면 폴링마다 리셋되므로 period 만 건다 — 배열 길이가
  // 달라져도 아래 정규화가 범위를 알아서 맞춘다.
  useEffect(() => {
    setRawView({ count: displayCount ?? DEFAULT_DISPLAY[period], offset: 0 })
    setCursor(null)
  }, [period, displayCount])

  // ── 드래그 팬 ─────────────────────────────────────────────
  const dragRef = useRef<{ startX: number; startOffset: number } | null>(null)

  // ── 터치 핀치 ─────────────────────────────────────────────
  const touchRef = useRef<{ dist: number; count: number } | null>(null)

  // ── native wheel listener (passive:false) — 개정 3 §14 / 개정 5 §16 ───
  // React onWheel 은 passive 로 등록돼 preventDefault() 가 무시된다.
  // native 로 다시 등록해 Ctrl+휠을 항상 차단한다.
  //
  // 결함 2(§16): 더 확대할 수 없는 상태에서도 브라우저 축소가 실행됐다.
  // 수정: Ctrl+휠이면 확대 계산·상태 변경과 **무관하게 항상 먼저** preventDefault().
  // Ctrl 없으면 페이지 스크롤을 통과시킨다 — 개정 6 요구 2(스크롤 체이닝)의 전제다.
  const chartWrapRef = useRef<HTMLDivElement>(null)
  const reveal = useChartReveal(revealKey, candles.length > 0, CVB_W, revealMemory)

  useEffect(() => {
    const el = chartWrapRef.current
    if (!el) return
    function onNativeWheel(e: WheelEvent) {
      if (!e.ctrlKey) return
      e.preventDefault()
    }
    el.addEventListener('wheel', onNativeWheel, { passive: false })
    return () => el.removeEventListener('wheel', onNativeWheel)
  }, [])

  // ── 마커 등장(개정 11) ────────────────────────────────────
  // 리빌 훅의 layout effect 가 먼저 돌아(선언 순서) 이번에 그릴지가 `revealingRef` 에 이미 실려 있다.
  // 안 그리면(같은 key · 봉 없음) 마커를 바로 보인다. 그리면 숨기고 끝나기를 기다린다 — 첫 페인트 전에 숨기려고 layout effect.
  const [marksShown, setMarksShown] = useState(false)
  const [introSeq, setIntroSeq] = useState(0)
  const drawn = candles.length > 0
  useLayoutEffect(() => {
    if (!reveal.revealingRef.current) {
      setMarksShown(true)
      return
    }
    setMarksShown(false)
    let raf = 0
    const drawnWidth = (CVB_W + REVEAL_PAD * 2) * DRAWN_RATIO
    const wait = () => {
      if (reveal.revealingRef.current && Number(reveal.rectRef.current?.getAttribute('width')) < drawnWidth) {
        raf = requestAnimationFrame(wait)
        return
      }
      setMarksShown(true)
      setIntroSeq((n) => n + 1)
    }
    raf = requestAnimationFrame(wait)
    return () => cancelAnimationFrame(raf)
  }, [revealKey, drawn]) // 리빌 훅의 재생 조건(key·ready)과 같은 축

  // 다 그려진 뒤 1회 — 마커는 DOM 순서(= 시간순)로 하나씩, 포착은 마지막 마커가 끝난 뒤 서서히
  useEffect(() => {
    const el = chartWrapRef.current
    if (introSeq === 0 || !el) return
    const pops = Array.from(el.querySelectorAll<HTMLElement>('[data-pop]'))
    const anims = pops.map((p, i) =>
      p.animate(POP_FRAMES, { duration: POP_MS, delay: i * POP_GAP_MS, easing: 'ease-out', fill: 'backwards' }),
    )
    const capDelay = pops.length > 0 ? (pops.length - 1) * POP_GAP_MS + POP_MS + CAP_PAUSE_MS : 0
    // 시작(offset 0)만 준다 — 끝은 각 요소의 CSS 불투명도(띠 · 점선)여야 한다.
    // ⚠️ offset 을 빼면 단일 키프레임이 **끝**(offset 1)이 되어 페이드아웃이 된다.
    for (const c of el.querySelectorAll('[data-cap]')) {
      anims.push(c.animate([{ opacity: 0, offset: 0 }], { duration: CAP_FADE_MS, delay: capDelay, easing: 'ease-in-out', fill: 'backwards' }))
    }
    return () => anims.forEach((a) => a.cancel())
  }, [introSeq])

  if (candles.length === 0) {
    return (
      <div className={styles.empty} role="status">
        캔들 데이터 없음
      </div>
    )
  }

  const total = candles.length

  // ── 보이는 구간 정규화 ────────────────────────────────────
  // **렌더마다 다시 맞춘다.** 폴링으로 봉이 늘거나 종목이 바뀌어 배열이 짧아져도
  // 상태를 손대지 않고 범위가 따라온다(useEffect 로 맞추면 한 프레임 어긋난다).
  const count = clamp(rawView.count, Math.min(MIN_BARS, total), total)
  const offset = clamp(rawView.offset, 0, Math.max(0, total - count))
  const end = total - 1 - offset // 보이는 마지막 봉(candles 인덱스)

  // 보이는 구간까지 잘라 넘긴다 — 이평선은 그 앞 봉 전체로 계산되므로 정확하다.
  const geo = candleGeometry(
    candles.slice(0, end + 1),
    count,
    period,
    stopLoss,
    takeProfit1,
    takeProfit2,
    { price: anchorPrice, label: anchorLabel },
    { min: entryMin, max: entryMax },
  )

  if (geo.empty) {
    return (
      <div className={styles.empty} role="status">
        캔들 데이터 없음
      </div>
    )
  }

  const n = geo.shown.length
  const slotW = geo.slotW || 1
  /** 봉 중심 x (viewBox 좌표) — 캔들이 실제로 그려진 좌표를 그대로 쓴다 */
  const cx = (i: number): number => geo.candles[i]?.highX ?? i * slotW + slotW / 2
  /** viewBox 좌표 → 컨테이너 기준 % (viewBox 가 고정이라 단순 비율이다) */
  const xPct = (vx: number): number => (vx / CVB_W) * 100
  const yPct = (vy: number): string => `${(vy / CVB_H) * 100}%`

  /** 전체를 다 보고 있으면 팬할 곳이 없다 */
  const canPan = n < total
  /** 기본 상태보다 확대됐는가 — 모바일에서 페이지 스크롤을 넘길지 가른다 */
  const zoomed = count < Math.min(baseCount, total)
  const zoomFactor = Math.min(baseCount, total) / count

  // 매매 마커(개정 10) — 보이는 봉에 떨어지는 것만
  const markers = ticker ? tradeMarkers(geo.shown, period, fills, ticker, capturedAt) : []
  const hasTrades = markers.some((m) => m.buy || m.sell)
  const hasCaptured = markers.some((m) => m.captured)

  // 유효한 이평선(선을 그릴 수 있는 점 2개 이상)만 범례에 낸다(§2 불변식 2)
  const activeMaWindows = MA_WINDOWS[period].filter((w) => {
    const line = geo.maLines.find((m) => m.window === w)
    return line && line.points.length >= 2
  })

  const ariaLabel =
    `${period === 'D' ? '일봉' : period === 'W' ? '주봉' : '월봉'} 캔들 차트. ` +
    `${n}개 봉 표시(전체 ${total}개).` +
    (stopLoss != null ? ` 손절선 ${stopLoss}.` : '') +
    (takeProfit1 != null ? ` 익절선1 ${takeProfit1}.` : '') +
    (hasTrades ? ` 매매 마커 ${markers.filter((m) => m.buy || m.sell).length}개 봉.` : '')

  // ── 날짜축 눈금 (개정 6 요구 6) ──────────────────────────
  // 보이는 봉이 곧 전부라 그 안에서 균등하게 고르면 된다.
  const dateTicks = pickTickIndices(0, n - 1, DATE_TICKS).map((i) => ({
    i,
    x: xPct(cx(i)),
    label: formatCandleDate(geo.shown[i].date, period),
  }))

  // ── 크로스헤어가 가리키는 봉 ──────────────────────────────
  const hoverIdx = cursor != null && cursor >= 0 && cursor < n ? cursor : null
  const hover = hoverIdx != null ? geo.shown[hoverIdx] : null
  const hoverBar = hoverIdx != null ? geo.candles[hoverIdx] : null
  const hoverXPct = hoverIdx != null ? xPct(cx(hoverIdx)) : 0
  const hoverMark = hoverIdx != null ? markers.find((m) => m.index === hoverIdx) ?? null : null

  // ── 보이는 구간 갱신 헬퍼 ─────────────────────────────────

  /**
   * 봉 개수를 바꾸되 `pivotIdx`(현재 화면의 봉 인덱스) 아래의 봉이 제자리에 있게 한다.
   * 마우스 밑 / 두 손가락 사이의 봉이 튀지 않아야 확대가 자연스럽다.
   */
  function zoomAround(pivotIdx: number, nextCountRaw: number) {
    const nextCount = clamp(Math.round(nextCountRaw), Math.min(MIN_BARS, total), total)
    if (nextCount === count) return
    const viewStart = end - n + 1 // 보이는 첫 봉(candles 인덱스)
    const pivotGlobal = viewStart + clamp(pivotIdx, 0, n - 1)
    const ratio = n <= 1 ? 0 : clamp(pivotIdx, 0, n - 1) / n
    const nextStart = Math.round(pivotGlobal - ratio * nextCount)
    const nextEnd = nextStart + nextCount - 1
    setRawView({
      count: nextCount,
      offset: clamp(total - 1 - nextEnd, 0, Math.max(0, total - nextCount)),
    })
  }

  // ── 이벤트 핸들러 ─────────────────────────────────────────

  /** 화면 x → 봉 인덱스. 폭을 못 재면 null. */
  function idxAt(clientX: number, el: HTMLElement): number | null {
    const rect = el.getBoundingClientRect()
    if (rect.width === 0) return null
    const vx = ((clientX - rect.left) / rect.width) * CVB_W
    return clamp(Math.floor(vx / slotW), 0, n - 1)
  }

  /** 화면 좌표 → 크로스헤어가 가리킬 봉. 차트 밖이면 null. */
  function cursorAt(clientX: number, clientY: number, el: HTMLElement): number | null {
    const rect = el.getBoundingClientRect()
    if (reveal.revealingRef.current) return null // 그리는 중(REVEAL_MS)에는 아직 안 그려진 봉을 읽지 않는다
    if (rect.width === 0 || rect.height === 0) return null
    const inside =
      clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom
    if (!inside) return null
    return idxAt(clientX, el)
  }

  function handleWheel(e: React.WheelEvent<HTMLDivElement>) {
    if (!e.ctrlKey) return // Ctrl 없으면 페이지 스크롤에 넘긴다(개정 6 요구 2)
    e.preventDefault()
    const pivot = idxAt(e.clientX, e.currentTarget)
    if (pivot == null) return
    // 아래로 굴리면 축소(봉을 더 본다), 위로 굴리면 확대(봉을 줄인다)
    zoomAround(pivot, e.deltaY > 0 ? count * 1.18 : count * 0.85)
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    // 조상의 **React** 핸들러(카드 선택 등)에게 이 제스처가 흘러가지 않게 한다.
    // 부모의 드래그 스크롤(`useDragScroll`)은 이걸로 못 막는다 — 네이티브 리스너라
    // React root 위임보다 먼저 실행되기 때문이다. 그쪽은 `data-no-drag-scroll` 표식이
    // 맡는다(위 JSX 주석 · 개정 9).
    //
    // **팬할 여지가 있을 때만 막는다.** 전체가 다 보이면 차트는 가로로 움직일 데가
    // 없으니 부모가 세로로 스크롤하는 게 맞다. 세로 스크롤 수단도 남는다 —
    // 휠은 Ctrl 없이 그대로 통과하고(개정 6 요구 2), 터치 세로 스와이프는
    // `touch-action: pan-y` 로 브라우저가 처리한다.
    if (canPan) e.stopPropagation()

    if (e.pointerType === 'touch') return // 터치는 handleTouch* 가 담당
    if (!canPan) return
    // **포인터 캡처를 잡지 않는다**(개정 6 요구 1) — 차트를 벗어나면 pointerleave 로 끝나야 한다.
    dragRef.current = { startX: e.clientX, startOffset: offset }
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'touch') return
    if (dragRef.current) {
      panTo(dragRef.current, e.clientX, e.currentTarget)
      setCursor(null) // 팬 중에는 크로스헤어를 감춘다 — 값을 읽는 동작이 아니다
      return
    }
    setCursor(cursorAt(e.clientX, e.clientY, e.currentTarget))
  }

  /** 드래그 시작점 기준 절대 이동 — 되돌리면 원위치로 돌아온다 */
  function panTo(drag: { startX: number; startOffset: number }, clientX: number, el: HTMLElement) {
    const rect = el.getBoundingClientRect()
    if (rect.width === 0) return
    // 오른쪽으로 끌면 과거를 본다 → offset 증가
    const dBars = Math.round(((clientX - drag.startX) / rect.width) * count)
    setRawView({ count, offset: clamp(drag.startOffset + dBars, 0, Math.max(0, total - count)) })
  }

  /** 팬·크로스헤어를 함께 끝낸다 — 이탈·버튼 해제·취소가 모두 같은 종료다(개정 6 요구 1). */
  function endInteraction() {
    dragRef.current = null
    touchRef.current = null
    setCursor(null)
  }

  function handlePointerUp() {
    dragRef.current = null
  }

  function touchDist(t: React.TouchList): number {
    if (t.length < 2) return 0
    const dx = t[0].clientX - t[1].clientX
    const dy = t[0].clientY - t[1].clientY
    return Math.sqrt(dx * dx + dy * dy)
  }

  function handleTouchStart(e: React.TouchEvent<HTMLDivElement>) {
    if (e.touches.length === 2) {
      touchRef.current = { dist: touchDist(e.touches), count }
      setCursor(null)
      return
    }
    if (e.touches.length === 1) {
      // 단일 터치는 값 읽기(크로스헤어)로 시작한다. 팬은 움직이기 시작하면 넘겨받는다.
      setCursor(cursorAt(e.touches[0].clientX, e.touches[0].clientY, e.currentTarget))
    }
  }

  function handleTouchMove(e: React.TouchEvent<HTMLDivElement>) {
    if (e.touches.length === 2 && touchRef.current) {
      // 핀치: 손가락을 벌리면 확대(봉 수 감소)
      const newDist = touchDist(e.touches)
      if (touchRef.current.dist === 0) return
      const ratio = newDist / touchRef.current.dist
      const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2
      const pivot = idxAt(midX, e.currentTarget)
      if (pivot == null) return
      zoomAround(pivot, touchRef.current.count / ratio)
      return
    }

    if (e.touches.length !== 1) return
    const t = e.touches[0]
    const rect = e.currentTarget.getBoundingClientRect()
    const outside =
      t.clientX < rect.left || t.clientX > rect.right || t.clientY < rect.top || t.clientY > rect.bottom

    // **터치가 차트를 벗어나면 그 자리에서 끝낸다**(개정 6 요구 1).
    // touchmove 는 시작 요소로 계속 배달되므로 좌표로 직접 판정해야 한다.
    if (outside) {
      endInteraction()
      return
    }

    if (canPan) {
      if (!dragRef.current) {
        dragRef.current = { startX: t.clientX, startOffset: offset }
        setCursor(null)
        return
      }
      panTo(dragRef.current, t.clientX, e.currentTarget)
      return
    }

    // 팬할 곳이 없으면 크로스헤어를 끌고 다닌다
    setCursor(cursorAt(t.clientX, t.clientY, e.currentTarget))
  }

  return (
    <div className={styles.wrap}>
      {/* 이평선 범례 — 유효한 것만(§2 불변식 2) */}
      {activeMaWindows.length > 0 && (
        <div className={styles.legend} aria-hidden="true">
          {activeMaWindows.map((w) => (
            <span key={w} className={styles.legendItem}>
              <span
                className={styles.legendDot}
                style={{ background: MA_VAR[w] }}
              />
              {w}일
            </span>
          ))}
          {hasTrades && (
            <>
              <span className={styles.legendItem}><span className={`${styles.swatch} ${styles.swatchBuy}`}>▲</span>매수</span>
              <span className={styles.legendItem}><span className={`${styles.swatch} ${styles.swatchSell}`}>▼</span>매도</span>
            </>
          )}
          {hasCaptured && (
            <span className={styles.legendItem}><span className={`${styles.swatch} ${styles.swatchCap}`}>■</span>포착</span>
          )}
          <span className={styles.zoomBadge} aria-hidden="true">
            {n}봉{zoomed ? ` · ${zoomFactor.toFixed(1)}×` : ''}
          </span>
        </div>
      )}

      {/* 차트 영역: SVG + HTML overlay (수평선 라벨·가격축·툴팁) */}
      <div
        ref={chartWrapRef}
        className={`${styles.chartWrap} ${canPan ? styles.pannable : ''}`}
        data-no-drag-scroll={canPan ? '' : undefined}
        data-marks={marksShown ? undefined : 'hidden'}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={endInteraction}
        onPointerLeave={endInteraction}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={endInteraction}
        onTouchCancel={endInteraction}
        style={{ touchAction: zoomed ? 'none' : 'pan-y' }}
      >
        {/* **viewBox 고정** — 확대해도 가격/거래량 영역 높이가 변하지 않는다(개정 7) */}
        <svg
          className={styles.svg}
          viewBox={`0 0 ${CVB_W} ${CVB_H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={ariaLabel}
        >
          {/* ── 가격축 그리드 (가장 뒤) ── */}
          {geo.priceTicks.map((t) => (
            <line
              key={`grid-${t.price}`}
              className={styles.grid}
              x1={0} y1={t.y}
              x2={CVB_W} y2={t.y}
              vectorEffect="non-scaling-stroke"
            />
          ))}

          {/* ── 가격 영역 배경 구분선 ── */}
          <line
            className={styles.divider}
            x1={0} y1={PRICE_H}
            x2={CVB_W} y2={PRICE_H}
            vectorEffect="non-scaling-stroke"
          />

          {/* ── 진입 범위 띠 (포착 · 개정 10) — 그리드 위, 캔들 아래 ── */}
          {geo.band != null && (
            <rect
              data-cap=""
              className={styles.band}
              x={0}
              y={geo.band.top}
              width={CVB_W}
              height={Math.max(1, geo.band.bottom - geo.band.top)}
            />
          )}

          {/* 차트 그리기(AT-4): 데이터 레이어만 clipPath 로 감싼다. 그리드·손절/익절/기준선·라벨은 밖 — 즉시 표시. */}
          <clipPath id={reveal.clipId}>
            <rect ref={reveal.rectRef} x={-REVEAL_PAD} y={-REVEAL_PAD} width={CVB_W + REVEAL_PAD * 2} height={CVB_H + REVEAL_PAD * 2} />
          </clipPath>
          <g clipPath={`url(#${reveal.clipId})`}>
          {/* ── 거래량 막대 (뒤쪽) ── */}
          {geo.volumes.map((v) => (
            <rect
              key={v.index}
              className={v.bullish ? styles.volUp : styles.volDown}
              x={v.x}
              y={v.y}
              width={v.w}
              height={v.h}
              vectorEffect="non-scaling-stroke"
            />
          ))}

          {/* ── 캔들 (중간) ── */}
          {geo.candles.map((c) => (
            <g key={c.index}>
              {/* 꼬리(위아래 모두 같은 색 — 몸통이 방향을 말한다) */}
              <line
                className={c.bullish ? styles.wickUp : styles.wickDown}
                x1={c.highX} y1={c.highY}
                x2={c.highX} y2={c.lowY}
                vectorEffect="non-scaling-stroke"
              />
              {/* 몸통 */}
              <rect
                className={c.bullish ? styles.bodyUp : styles.bodyDown}
                x={c.bodyX}
                y={c.bodyY}
                width={c.bodyW}
                height={c.bodyH}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          ))}

          {/* ── 이평선 (앞쪽 — 캔들보다 나중에 그린다. §1.4) ── */}
          {geo.maLines.map((ma) => {
            if (ma.points.length < 2) return null
            const d = ma.points
              .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`)
              .join(' ')
            return (
              <path
                key={ma.window}
                d={d}
                fill="none"
                stroke={MA_VAR[ma.window]}
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
                opacity={0.6}
              />
            )
          })}

          </g>

          {/* ── 손절/익절/기준 수평선 ──
              기준선(anchor)만 실선이다(개정 6 요구 3) — 손절·익절은 "앞으로의 선"이고
              기준선은 "이미 일어난 사실"이라 시각적으로 갈라야 한다. */}
          {geo.hLines.map((h) => (
            <line
              key={h.label}
              className={
                h.kind === 'stop' ? styles.hStop : h.kind === 'tp' ? styles.hTp : styles.hAnchor
              }
              x1={0} y1={h.y}
              x2={CVB_W} y2={h.y}
              strokeDasharray={h.kind === 'anchor' ? undefined : '4 3'}
              vectorEffect="non-scaling-stroke"
            />
          ))}

          {/* ── 포착 봉 세로선 (개정 10) ── */}
          {markers.filter((m) => m.captured).map((m) => (
            <line
              key={`cap-${m.index}`}
              data-cap=""
              className={styles.capLine}
              x1={cx(m.index)} y1={0}
              x2={cx(m.index)} y2={PRICE_H}
              strokeDasharray="2 3"
              vectorEffect="non-scaling-stroke"
            />
          ))}

          {/* ── 크로스헤어 (맨 앞 · 개정 6 요구 4) ── */}
          {hoverBar != null && (
            <g className={styles.crosshair} aria-hidden="true">
              {/* 세로선: 봉 중심에 스냅 — 봉 사이 빈틈을 가리키지 않는다 */}
              <line
                x1={hoverBar.highX} y1={0}
                x2={hoverBar.highX} y2={CVB_H}
                vectorEffect="non-scaling-stroke"
                strokeDasharray="3 3"
              />
              {/* 가로선: 그 봉의 종가 — 포인터 y 가 아니다(개정 8) */}
              <line
                x1={0} y1={hoverBar.closeY}
                x2={CVB_W} y2={hoverBar.closeY}
                vectorEffect="non-scaling-stroke"
                strokeDasharray="3 3"
              />
              {/* 교점 — 십자가 어느 캔들에 걸렸는지 못 박는다 */}
              <circle
                className={styles.crosshairDot}
                cx={hoverBar.highX}
                cy={hoverBar.closeY}
                r={2}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          )}
        </svg>

        {/* HTML overlay: 수평선 라벨 — 왼쪽에 붙인다(오른쪽은 가격축 자리다) */}
        {geo.hLines.map((h) => (
          <span
            key={h.label}
            className={`${styles.hLabel} ${
              h.kind === 'stop'
                ? styles.hLabelStop
                : h.kind === 'tp'
                  ? styles.hLabelTp
                  : styles.hLabelAnchor
            }`}
            style={{ top: yPct(h.y) }}
            aria-hidden="true"
          >
            {h.label}
          </span>
        ))}

        {/* HTML overlay: 매매 마커 (개정 10) — 매수는 저가 아래 ▲, 매도는 고가 위 ▼ */}
        {markers.map((m) => {
          const bar = geo.candles[m.index]
          if (!bar) return null
          const left = `${xPct(cx(m.index))}%`
          return (
            <span key={`mk-${m.index}`} aria-hidden="true">
              {/* 위치(translate)는 바깥 · 튀어나옴(scale)은 안쪽 — 한 요소에 두면 등장 애니가 위치를 덮어쓴다 */}
              {m.buy && (
                <span className={`${styles.marker} ${styles.markerBuy}`} style={{ left, top: yPct(bar.lowY) }}>
                  <span className={styles.pop} data-pop="">▲</span>
                </span>
              )}
              {m.sell && (
                <span className={`${styles.marker} ${styles.markerSell}`} style={{ left, top: yPct(bar.highY) }}>
                  <span className={styles.pop} data-pop="">▼</span>
                </span>
              )}
              {m.captured && <span className={styles.capLabel} style={{ left }} data-cap="">포착</span>}
            </span>
          )
        })}

        {/* HTML overlay: 오른쪽 가격축 (개정 6 요구 5) */}
        <div className={styles.priceAxis} aria-hidden="true">
          {geo.priceTicks.map((t) => (
            <span key={t.price} className={styles.priceTick} style={{ top: yPct(t.y) }}>
              {t.label}
            </span>
          ))}
          {/* 크로스헤어가 가리키는 종가 — 눈금 위에 덮어 그린다(개정 8) */}
          {hover != null && hoverBar != null && (
            <span className={styles.priceTickActive} style={{ top: yPct(hoverBar.closeY) }}>
              {fmtNum(hover.close)}
            </span>
          )}
        </div>

        {/* HTML overlay: 크로스헤어 툴팁 (개정 6 요구 4) */}
        {hover != null && (
          <div
            className={styles.tooltip}
            style={
              hoverXPct > 55
                ? { right: `${100 - hoverXPct}%`, marginRight: '0.5rem' }
                : { left: `${hoverXPct}%`, marginLeft: '0.5rem' }
            }
            role="status"
          >
            <span className={styles.tooltipDate}>{formatCandleDate(hover.date, period)}</span>
            <span className={styles.tooltipRow}>
              <span className={styles.tooltipKey}>고가</span>
              <span className={styles.tooltipVal}>{fmtNum(hover.high)}</span>
            </span>
            <span className={styles.tooltipRow}>
              <span className={styles.tooltipKey}>저가</span>
              <span className={styles.tooltipVal}>{fmtNum(hover.low)}</span>
            </span>
            <span className={styles.tooltipRow}>
              <span className={styles.tooltipKey}>종가</span>
              <span className={styles.tooltipVal}>{fmtNum(hover.close)}</span>
            </span>
            {hoverMark?.buy && <TradeRow kind="매수" agg={hoverMark.buy} />}
            {hoverMark?.sell && <TradeRow kind="매도" agg={hoverMark.sell} />}
            {hoverMark?.captured && (
              <span className={styles.tooltipRow}>
                <span className={styles.tooltipKey}>
                  <span className={`${styles.swatch} ${styles.swatchCap}`}>■</span>최초 포착
                </span>
              </span>
            )}
          </div>
        )}
      </div>

      {/* 날짜축 (개정 6 요구 6) */}
      <div className={styles.dateAxis} aria-hidden="true">
        {dateTicks.map((t) => (
          <span
            key={t.i}
            className={styles.dateTick}
            style={{
              left: `${t.x}%`,
              transform: t.x < 5 ? 'none' : t.x > 95 ? 'translateX(-100%)' : 'translateX(-50%)',
            }}
          >
            {t.label}
          </span>
        ))}
      </div>

      {/* 조작 안내 */}
      <div className={styles.volLabel} aria-hidden="true">
        거래량 · Ctrl+휠로 줌{canPan ? ', 드래그로 이동' : ''}
      </div>
    </div>
  )
}

/** 툴팁의 매매 행 — `매수 19주 @78,500`. 체결가를 모르면 수량만(지어내지 않는다). */
function TradeRow({ kind, agg }: { kind: '매수' | '매도'; agg: SideAgg }) {
  return (
    <span className={styles.tooltipRow}>
      <span className={styles.tooltipKey}>
        <span className={`${styles.swatch} ${kind === '매수' ? styles.swatchBuy : styles.swatchSell}`}>
          {kind === '매수' ? '▲' : '▼'}
        </span>
        {kind}{agg.count > 1 ? ` ${agg.count}건` : ''}
      </span>
      <span className={styles.tooltipVal}>
        {fmtNum(agg.qty)}주{agg.avgPrice != null ? ` @${fmtNum(agg.avgPrice)}` : ''}
      </span>
    </span>
  )
}

/** 툴팁 숫자 — 천단위 콤마 */
function fmtNum(v: number): string {
  return new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 }).format(v)
}
