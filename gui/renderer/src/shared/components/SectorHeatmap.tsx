import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSectorMap } from '../../hooks/useSectorMap'
import {
  HEATMAP_SCALE_PCT,
  NONE_KEY,
  capText,
  closeReasonText,
  heatOf,
  layoutGroups,
  pctText,
  sortBand,
  type GroupBox,
  type HeatTone,
  type StockCell,
} from '../lib/sectorHeatmap'
import { kstToday } from '../lib/format'
import type { SectorMapFile, SectorMapStock } from '../../types/daemon'
import Disclaimer from './Disclaimer'
import styles from './SectorHeatmap.module.css'

/** 섹터 머리 띠 높이 1.25rem · 종목 칸에 글자를 넣는 최소 크기 4.5rem × 2.2rem (스펙 §5 G7). */
const HEAD_REM = 1.25
const LABEL_MIN_W_REM = 4.5
const LABEL_MIN_H_REM = 2.2
const UNCLASSIFIED = '미분류'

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
 * 섹터 탭 — KOSPI100 업종별 트리맵(칸 크기 = 시가총액 · 색 = 당일 등락률) + KOSPI 업종 지수 띠 (후보 DH).
 *
 * 표시 전용이다 — 매매 판정 축은 이 데이터를 읽지 않는다. 장후 하루 1회 종가 기준(`state/sector-map.json`).
 * 안전 표시는 `TabShell` 고정 헤더가 소유한다 — 여기에 달지 않는다. 거래일·장 국면 판정도 두지 않는다(AH):
 * 기준일이 오늘이 아니면 배지만 켠다.
 * 드릴다운: 전체(K200 섹터 11종 안에 종목 칸) → 섹터 클릭 → KRX 업종 소묶음 → 종목 칸. 상태는 로컬(저장 안 함).
 */
export default function SectorHeatmap({ disclaimer }: { disclaimer: string }) {
  const { data, loading, error } = useSectorMap()
  const [sel, setSel] = useState<string | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const roRef = useRef<ResizeObserver | null>(null)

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
  useEffect(() => {
    if (sel != null && !selValid && data) setSel(null)
  }, [sel, selValid, data])

  // Esc = 전체로.
  useEffect(() => {
    if (activeSel == null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSel(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeSel])

  const rem = useMemo(() => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16, [])

  const groups: GroupBox[] = useMemo(() => {
    if (!data || size.w <= 0 || size.h <= 0) return []
    const rect = { x: 0, y: 0, w: size.w, h: size.h }
    const headPx = HEAD_REM * rem
    if (activeSel == null) {
      return layoutGroups(data.stocks, (s) => s.k200, k200Name, rect, headPx)
    }
    return layoutGroups(
      data.stocks.filter((s) => s.k200 === activeSel),
      (s) => s.krx ?? NONE_KEY,
      krxName,
      rect,
      headPx,
    )
  }, [data, size, activeSel, rem, k200Name, krxName])

  const band = useMemo(() => (data?.band ? sortBand(data.band) : null), [data])
  const hasMap = !!data && data.stocks.some((s) => s.marketCapKRW > 0)

  const tip = (s: SectorMapStock) =>
    [
      `${s.name}(${s.ticker})`,
      k200Name(s.k200),
      s.krx ? krxName(s.krx) : UNCLASSIFIED,
      s.changePct == null ? `종가 미검증(${closeReasonText(s.closeReason)})` : pctText(s.changePct),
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
        role="button"
        tabIndex={0}
        aria-label={`${g.label} 섹터 자세히 보기`}
        onClick={() => setSel(g.key)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setSel(g.key)
          }
        }}
      >
        {body}
      </div>
    )
  }

  if (!data) {
    return (
      <section className={styles.card}>
        <div className={styles.empty}>
          {loading
            ? '불러오는 중...'
            : error
              ? `섹터 지도를 읽지 못했습니다: ${error}`
              : '섹터 지도가 아직 없습니다 — 장후 정산이 끝나면 생깁니다'}
        </div>
        <Disclaimer text={disclaimer} />
      </section>
    )
  }

  const stale = data.asOfDate !== kstToday()
  return (
    <section className={styles.wrap}>
      {/* ① 기준일 줄 */}
      <div className={styles.asOf}>
        <span>기준일 {data.asOfDate} (장후 종가)</span>
        {stale && (
          <span className={styles.staleBadge} title="이 지도는 오늘 장후 정산 결과가 아닙니다">
            오늘 자료 아님
          </span>
        )}
      </div>

      {/* ② 업종 띠 */}
      <div className={styles.card}>
        <div className={styles.cardTitle}>KOSPI 업종 지수 (등락률 순)</div>
        {band && band.length > 0 ? (
          <div className={styles.band}>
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
        ) : (
          <div className={styles.empty}>
            업종 지수 없음 — {bandWhy(data)}
          </div>
        )}
      </div>

      {/* ③ 트리맵 */}
      <div className={styles.card}>
        <div className={styles.pathRow}>
          <nav className={styles.path} aria-label="섹터 경로">
            {activeSel == null ? (
              <span className={styles.pathHere}>전체</span>
            ) : (
              <>
                <button type="button" className={styles.pathLink} onClick={() => setSel(null)}>전체</button>
                <span aria-hidden="true"> › </span>
                <span className={styles.pathHere}>{k200Name(activeSel)}</span>
              </>
            )}
          </nav>
          {activeSel != null ? (
            <button type="button" className={styles.backBtn} onClick={() => setSel(null)}>← 전체</button>
          ) : (
            <span className={styles.hint}>섹터를 누르면 업종별로 펼쳐집니다</span>
          )}
        </div>
        {!hasMap ? (
          <div className={styles.empty}>표시할 종목이 없습니다</div>
        ) : (
          <div className={styles.map} ref={mapRef}>
            {groups.map(renderGroup)}
          </div>
        )}
        {activeSel != null && <div className={styles.hint}>업종 묶음 안의 종목 칸은 눌러도 동작하지 않습니다 — 마우스를 올리면 설명이 뜹니다</div>}

        {/* ④ 범례 */}
        <div className={styles.legend} aria-label={`범례: 등락률 -${HEATMAP_SCALE_PCT}% 에서 +${HEATMAP_SCALE_PCT}%`}>
          {[-3, -2, -1, 0, 1, 2, 3].map((v) => {
            const h = heatStyle(v)
            return (
              <span key={v} className={`${h.className} ${styles.swatch}`} style={h.style}>
                {v > 0 ? `+${v}` : v}%
              </span>
            )
          })}
          <span className={`${styles.heat} ${styles.toneNone} ${styles.swatch}`}>종가 미검증</span>
          <span className={styles.hint}>±{HEATMAP_SCALE_PCT}% 초과는 같은 색 · 빨강 상승 · 파랑 하락</span>
        </div>
      </div>

      {/* ⑤ 출처·경고 */}
      <div className={styles.source}>
        <div>
          분류: KRX 지수업종·KOSPI200 섹터(KIS 종목마스터 원문 그대로 · 마스터 기준 {data.source?.masterMTime?.slice(0, 10) ?? '미상'}) ·
          등락률: 일봉 종가 · 칸 크기: 상장주수×종가 · 업종 띠: KIS 업종지수 · 투자 자문 아님
        </div>
        {data.warnings?.map((w) => (
          <div key={w.code} className={styles.warn}>⚠️ {w.message}</div>
        ))}
      </div>

      {/* ⑥ 면책 */}
      <Disclaimer text={disclaimer} />
    </section>
  )
}

/** 업종 띠가 없는 이유 — 산출물 경고 중 BAND_* 의 메시지를 그대로 쓴다. */
function bandWhy(data: SectorMapFile): string {
  const w = (data.warnings ?? []).filter((x) => x.code.startsWith('BAND_'))
  return w.length > 0 ? w.map((x) => x.message).join(' · ') : '이번 정산에서 받지 못했습니다'
}
