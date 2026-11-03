import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { useSectorMap } from '../hooks/useSectorMap'
import {
  NONE_KEY,
  capText,
  heatOf,
  layoutGroups,
  asOfLabel,
  pctText,
  showStaleBadge,
  sortBand,
  unverifiedLabel,
  type GroupBox,
  type HeatTone,
  type StockCell,
} from '../lib/sectorHeatmap'
import { kstToday } from '../lib/format'
import type { SectorMapFile, SectorMapStock } from '../lib/types'
import styles from './SectorHeatmap.module.css'

/** 섹터 머리 띠 높이 1.25rem · 종목 칸에 글자를 넣는 최소 크기 4.5rem × 2.2rem (스펙 §5 G7). */
const HEAD_REM = 1.25
const LABEL_MIN_W_REM = 4.5
const LABEL_MIN_H_REM = 2.2
const UNCLASSIFIED = '미분류'
/** 섹터·업종 카드 사이 간격 0.4rem · 카드 안 여백 3px (2026-10-30 사용자 요청 3차). */
const GAP_REM = 0.4
const CARD_PAD_PX = 3

const toneClass: Record<HeatTone, string> = {
  up: styles.toneUp,
  down: styles.toneDown,
  flat: styles.toneFlat,
  none: styles.toneNone,
}

function heatStyle(pct: number | null) {
  const { tone, t } = heatOf(pct)
  return { className: `${styles.heat} ${toneClass[tone]}`, style: { '--t': t } as React.CSSProperties }
}

/**
 * 웹 섹터 탭 (후보 DI W3~W5) — GUI `gui/renderer/src/shared/components/SectorHeatmap.tsx` 와 같은 구성(GUI ⊇ 웹)
 * + 모바일 축(터치 = 섹터 진입 · 섹터 화면 종목 칸 동작 없음 · 호버는 마우스 장치만 · 높이 dvh).
 *
 * 표시 전용이다 — 매매 판정 축은 이 데이터를 읽지 않는다. 원천은 Supabase `sector_map`(데몬이 변경 시 올린다).
 * 원천·시점은 문서(`source.provider`·`phase`)가 말한다 — ⛔ 시각으로 추론하지 마라(KRX 전 거래일 지도 · 후보 DK).
 * 안전 표시는 `TabShell` 고정 헤더가 소유한다 — 여기에 달지 않는다. 거래일·장 국면 판정도 두지 않는다(AH):
 * KRX 문서는 `전 거래일 종가 기준 · 한국거래소 통계정보`(배지 없음) · 옛 문서만 기준일이 오늘이 아니면 배지.
 * 드릴다운: 전체(K200 섹터 11종 안에 종목 칸) → 섹터 클릭 → KRX 업종 소묶음 → 종목 칸. 상태는 로컬(저장 안 함).
 */
export function SectorHeatmap({ client }: { client: SupabaseClient }) {
  // 조회 훅은 **탭 안**이다 — 섹터 탭을 볼 때만 60초 폴링(W3 · PnlCalendar 선례).
  const { data, loading, error } = useSectorMap(client)
  const [sel, setSel] = useState<string | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const roRef = useRef<ResizeObserver | null>(null)
  // 드릴다운 줌 전환(2026-10-30 사용자 요청 · 섹터 탭 한정) — 방향과 확대 중심(클릭한 섹터 중심, 지도 좌표 px).
  const [zoom, setZoom] = useState<{ dir: 'in' | 'out'; ox: number; oy: number } | null>(null)
  const originRef = useRef({ ox: 0, oy: 0 })
  const backRef = useRef<HTMLButtonElement | null>(null)
  const frameRef = useRef<HTMLDivElement | null>(null)
  const returnFocusKey = useRef<string | null>(null)
  const selRef = useRef<string | null>(null)
  const goAll = useCallback(() => {
    returnFocusKey.current = selRef.current
    setZoom({ dir: 'out', ...originRef.current })
    setSel(null)
  }, [])
  const goSector = (g: GroupBox) => {
    originRef.current = { ox: g.x + g.w / 2, oy: g.y + g.h / 2 }
    setZoom({ dir: 'in', ...originRef.current })
    setSel(g.key)
  }

  // 컨테이너 크기 — 폭·높이 모두 CSS(`max(28rem, 60vh)`)가 정하고 여기서는 읽기만 한다.
  const mapRef = useCallback((el: HTMLDivElement | null) => {
    roRef.current?.disconnect()
    roRef.current = null
    if (!el) return
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    roRef.current = ro
  }, [])

  const k200Name = useMemo(() => {
    const m = new Map<string, string>()
    for (const s of data?.k200Sectors ?? []) m.set(s.code, s.name)
    return (code: string) => m.get(code) ?? UNCLASSIFIED
  }, [data])
  const krxName = useMemo(() => {
    const m = new Map<string, string>()
    for (const s of data?.krxSectors ?? []) m.set(s.code, s.name)
    return (code: string) => (code === NONE_KEY ? UNCLASSIFIED : (m.get(code) ?? `업종 ${code}`))
  }, [data])

  // 재판독 뒤 선택 섹터가 데이터에서 사라지면 전체 화면으로 되돌린다.
  const selValid = sel != null && !!data?.stocks.some((s) => s.k200 === sel && s.marketCapKRW > 0)
  const activeSel = selValid ? sel : null
  selRef.current = activeSel
  useEffect(() => {
    if (sel != null && !selValid && data) {
      setZoom(null)
      setSel(null)
    }
  }, [sel, selValid, data])

  // 섹터 화면에 들어가면 돌아가기 버튼으로 포커스(키보드 사용자).
  useEffect(() => {
    if (activeSel != null) backRef.current?.focus({ preventScroll: true })
  }, [activeSel])

  // 전체로 돌아온 뒤 진입했던 섹터 카드로 포커스(키보드 사용자 · 포커스가 body 로 떨어지지 않게).
  useEffect(() => {
    if (activeSel != null || returnFocusKey.current == null) return
    const key = returnFocusKey.current
    returnFocusKey.current = null
    const el = Array.from(frameRef.current?.querySelectorAll<HTMLElement>('[data-sector]') ?? []).find((n) => n.dataset.sector === key)
    el?.focus({ preventScroll: true })
  }, [activeSel])

  // Esc = 전체로.
  useEffect(() => {
    if (activeSel == null) return
    const onKey = (e: KeyboardEvent) => {
      // 설정 등 다른 모달이 떠 있거나 이미 처리된 Esc 는 무시한다.
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[aria-modal="true"], dialog[open]')) return
      goAll()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeSel, goAll])

  const rem = useMemo(() => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16, [])

  const groups: GroupBox[] = useMemo(() => {
    if (!data || size.w <= 0 || size.h <= 0) return []
    const rect = { x: 0, y: 0, w: size.w, h: size.h }
    const headPx = HEAD_REM * rem
    const gapPx = GAP_REM * rem
    if (activeSel == null) {
      return layoutGroups(data.stocks, (s) => s.k200, k200Name, rect, headPx, CARD_PAD_PX, gapPx)
    }
    return layoutGroups(
      data.stocks.filter((s) => s.k200 === activeSel),
      (s) => s.krx ?? NONE_KEY,
      krxName,
      rect,
      headPx,
      CARD_PAD_PX,
      gapPx,
    )
  }, [data, size, activeSel, rem, k200Name, krxName])

  const band = useMemo(() => (data?.band ? sortBand(data.band) : null), [data])
  const hasMap = !!data && data.stocks.some((s) => s.marketCapKRW > 0)

  const tip = (s: SectorMapStock) =>
    [
      `${s.name}(${s.ticker})`,
      k200Name(s.k200),
      s.krx ? krxName(s.krx) : UNCLASSIFIED,
      s.changePct == null ? unverifiedLabel(data, s.closeReason) : pctText(s.changePct),
      `시총 ${capText(s.marketCapKRW)}`,
    ].join(' · ')

  const renderCell = (c: StockCell) => {
    const h = heatStyle(c.stock.changePct)
    const showLabel = c.w >= LABEL_MIN_W_REM * rem && c.h >= LABEL_MIN_H_REM * rem
    return (
      <div
        key={c.stock.ticker}
        className={h.className}
        style={{ ...h.style, left: c.x, top: c.y, width: c.w, height: c.h }}
        title={tip(c.stock)}
      >
        {showLabel && (
          <>
            <span className={styles.cName}>{c.stock.name}</span>
            <span className={styles.cPct}>{pctText(c.stock.changePct)}</span>
          </>
        )}
      </div>
    )
  }

  const renderGroup = (g: GroupBox) => {
    const drill = activeSel == null
    const body = (
      <>
        {g.headH > 0 && (
          <div className={styles.head} style={{ height: g.headH }}>
            <span className={styles.headName}>{g.label}</span>
            <span className={styles.headPct}>{pctText(g.pct)}</span>
          </div>
        )}
        <div className={styles.inner} style={{ top: g.headH }}>
          {g.cells.map(renderCell)}
        </div>
      </>
    )
    const pos = { left: g.x, top: g.y, width: g.w, height: g.h }
    if (!drill) {
      return (
        <div key={g.key} className={styles.group} style={pos} title={`${g.label} · 시총가중 ${pctText(g.pct)}`}>
          {body}
        </div>
      )
    }
    return (
      <div
        key={g.key}
        className={`${styles.group} ${styles.groupBtn}`}
        style={pos}
        data-sector={g.key}
        role="button"
        tabIndex={0}
        aria-label={`${g.label} 섹터 자세히 보기`}
        onClick={() => goSector(g)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            goSector(g)
          }
        }}
      >
        {body}
      </div>
    )
  }

  if (!data) {
    return (
      <section className={styles.emptyBlock}>
        <div className={styles.empty}>
          {loading
            ? '불러오는 중...'
            : error
              ? `섹터 지도를 읽지 못했습니다: ${error}`
              : '섹터 지도가 아직 없습니다 — 매일 아침 한국거래소 자료가 게시되면 데몬이 올립니다'}
        </div>
      </section>
    )
  }

  // 후보 DK — KRX 문서는 언제나 전 거래일 지도라 배지를 띄우지 않는다(옛 문서만 현행 규칙 · 시점·원천은 문서가 소유한다).
  const stale = showStaleBadge(data, kstToday())
  return (
    <section className={styles.wrap}>
      {/* ① 기준일 줄 */}
      <div className={styles.asOf}>
        <span>
          기준일 {data.asOfDate} · {asOfLabel(data)}
        </span>
        {/* 한 번 읽은 뒤 갱신이 실패하면 옛 지도를 그대로 두고 실패만 알린다(조용히 옛 값이 남지 않게). */}
        {error && <span className={styles.empty}>갱신 실패: {error}</span>}
        {stale && (
          <span className={styles.staleBadge} title="이 지도는 오늘 자료가 아닙니다">
            오늘 자료 아님
          </span>
        )}
      </div>

      {/* ② 업종 띠 */}
      <div className={styles.bandWrap}>
        {band && band.length > 0 ? (
          <div className={styles.band} role="region" aria-label="KOSPI 업종 지수 (등락률 순)" data-no-drag-scroll>
            <div className={styles.bandTrack} style={{ '--marquee-s': `${Math.min(60, Math.max(40, band.length * 1.5))}s` } as React.CSSProperties}>
              {[false, true].map((dup) => (
                <div key={dup ? 'b' : 'a'} className={styles.bandSet} aria-hidden={dup ? 'true' : undefined}>
                  {band.map((r) => {
                    const h = heatStyle(r.changePct)
                    const tv =
                      r.tradeValueMillionKRW != null ? ` · 거래대금 ${capText(r.tradeValueMillionKRW * 1e6)}` : ''
                    return (
                      <div key={r.code} className={`${h.className} ${styles.bandCell}`} style={h.style} title={`${r.name} ${pctText(r.changePct)}${tv}`}>
                        <span className={styles.cName}>{r.name}</span>
                        <span className={styles.cPct}>{pctText(r.changePct)}</span>
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className={styles.empty}>
            업종 지수 없음 — {bandWhy(data)}
          </div>
        )}
      </div>

      {/* ③ 트리맵 */}
      {!hasMap ? (
        <div className={`${styles.empty} ${styles.emptyBlock}`}>표시할 종목이 없습니다</div>
      ) : (
        <div className={styles.mapFrame} ref={frameRef} data-no-drag-scroll>
          {activeSel != null && (
            <button
              type="button"
              ref={backRef}
              className={styles.backOverlay}
              aria-label="전체 섹터로 돌아가기"
              title={`${k200Name(activeSel)} → 전체 섹터`}
              onClick={goAll}
            >
              {/* 되돌아가기(U자 왼쪽 화살표) 아이콘 하나만 — 색은 currentColor = 테마 토큰(2026-10-30 사용자 요청 4차) */}
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
                <path
                  d="M9 5 3.5 10.5 9 16M4 10.5h10.5a5 5 0 0 1 0 10H12"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
          <div
            key={activeSel ?? 'all'}
            className={`${styles.map} ${activeSel != null ? styles.mapDrill : ''} ${zoom ? (zoom.dir === 'in' ? styles.zoomIn : styles.zoomOut) : ''}`}
            style={zoom ? ({ '--zox': `${zoom.ox}px`, '--zoy': `${zoom.oy}px` } as React.CSSProperties) : undefined}
            ref={mapRef}
          >
            {groups.map(renderGroup)}
          </div>
        </div>
      )}
    </section>
  )
}

/** 업종 띠가 없는 이유 — 산출물 경고 중 BAND_* 의 메시지를 그대로 쓴다. */
function bandWhy(data: SectorMapFile): string {
  const w = (data.warnings ?? []).filter((x) => x.code.startsWith('BAND_'))
  return w.length > 0 ? w.map((x) => x.message).join(' · ') : '이번 지도에서 받지 못했습니다'
}
