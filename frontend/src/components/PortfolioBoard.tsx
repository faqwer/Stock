/**
 * PortfolioBoard — 보유·포착 통합 2단 보드.
 *
 * 구성: 좌측(상: 보유 리스트 / 하: 포착 리스트) + 우측(선택된 종목 상세).
 * 두 리스트가 **같은 선택 상태를 공유**한다 — 어느 쪽을 눌러도 우측이 바뀐다.
 *
 * 정렬 (스펙 §1.3.2 — 재추론 금지):
 * - 보유: entry_date 오름차순 · null·동률 → 티커 오름차순
 * - 포착: added_at 오름차순 · null·동률 → 티커 오름차순
 * **등락률로 정렬하지 않는다** — 폴링마다 순위가 바뀌면 방금 누른 종목이 자리를 옮긴다.
 *
 * 리스트 행 등락률 기준 (스펙 §1.3.1):
 * - 보유: (last_price − avg_price) / avg_price × 100
 * - 포착: (last_price − captured_price) / captured_price × 100
 * **한 식으로 합치지 마라** — 기준이 다르다.
 *
 * 값 없음은 `—` — `!= null` 로 가른다(스펙 §3 함정절).
 * 구버전 DB 는 새 컬럼 키 자체를 안 줄 수 있다 → undefined 가 산술로 흘러 NaN% 방지.
 *
 * 기본 선택: 보유 첫 종목 → 없으면 포착 첫 종목 → 둘 다 없으면 빈 상태 문구.
 * 선택 티커가 리스트에서 사라지면(청산·탈락) 자동으로 기본 선택으로 돌아간다.
 *
 * 반응형: ≥1024px 좌우 2단 / <1024px 세로 스택.
 * now prop 은 Main.tsx 의 useNow() 에서 온다 — 신선도 표기용.
 */

import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { PolledState } from '../hooks/usePolled'
import { useDragScroll } from '../hooks/useDragScroll'
import type { Position, WatchlistItem } from '../lib/types'
import { strategyDisplayName, type StrategyNameLookup } from '../lib/format'
import { shortStrategyName } from '../lib/strategyGroup'
import { BoardDetail } from './BoardDetail'
import type { MarkerFill } from '../lib/tradeMarkers'
import { useFreshKeys } from '../lib/changeFlash'
import { isNearStopLoss, isStopLossMissing } from '../lib/stopProximity'
import cf from './ChangeFlash.module.css'
import panels from './panels.module.css'
import styles from './PortfolioBoard.module.css'

/* ── 선택 상태 타입 ────────────────────────────────────── */

interface Selection {
  type: 'position' | 'watchlist'
  ticker: string
}

/* ── 정렬 ──────────────────────────────────────────────── */

function sortPositions(list: Position[]): Position[] {
  return [...list].sort((a, b) => {
    const da = a.entry_date ?? '￿'
    const db = b.entry_date ?? '￿'
    if (da !== db) return da < db ? -1 : 1
    return a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0
  })
}

function sortWatchlist(list: WatchlistItem[]): WatchlistItem[] {
  return [...list].sort((a, b) => {
    const da = a.added_at ?? '￿'
    const db = b.added_at ?? '￿'
    if (da !== db) return da < db ? -1 : 1
    return a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0
  })
}

/* ── 등락률 계산 ────────────────────────────────────────── */

/** 보유: (현재가 − 평단) / 평단 × 100. last_price == null → null */
function positionPct(p: Position): number | null {
  if (p.last_price == null || p.avg_price <= 0) return null
  return ((p.last_price - p.avg_price) / p.avg_price) * 100
}

/**
 * 포착: (현재가 − 포착가) / 포착가 × 100.
 * captured_price 또는 last_price 중 하나라도 null/undefined → null.
 * **`!= null` 으로 가른다** — undefined 가 산술로 흘러 NaN% 방지.
 */
function watchlistPct(w: WatchlistItem): number | null {
  if (w.captured_price == null || w.last_price == null || w.captured_price <= 0) return null
  return ((w.last_price - w.captured_price) / w.captured_price) * 100
}

/* ── pct 표시 ───────────────────────────────────────────── */

function PctLabel({ value }: { value: number | null }) {
  if (value == null) {
    return <span className={styles.rowPct}>—</span>
  }
  const tone =
    value > 0 ? styles.rowPctUp : value < 0 ? styles.rowPctDown : styles.rowPct
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  return (
    <span className={`${styles.rowPct} ${tone}`}>
      {sign}{Math.abs(value).toFixed(2)}%
    </span>
  )
}

/* ── 메인 컴포넌트 ─────────────────────────────────────── */

interface Props {
  positions: PolledState<Position[]>
  watchlist: PolledState<WatchlistItem[]>
  now: number
  client: SupabaseClient
  /**
   * 전략 이름 원천(후보 `BI`) — **이미 로드된** `useOperatingRules` 결과 그대로.
   * 새 쿼리를 만들지 않는다. 로드 실패·미로드는 `null`.
   */
  strategies: StrategyNameLookup[] | null
  /** 차트 매매 마커 원천 — `Main` 이 이미 읽은 `useFills` 결과(같은 dry_run 파티션). 새 쿼리 없음. */
  fills: MarkerFill[] | null
}

export function PortfolioBoard({ positions, watchlist, now, client, strategies, fills }: Props) {
  const posList = positions.data == null ? [] : sortPositions(positions.data)
  // U5(AT-5) — 손절선 2% 이내로 **들어온 순간**만 행을 1회 강조한다(머무는 동안은 정적 칩만). 첫 로드·탭 복귀·조회 실패는 면제.
  const nearTickers = posList.filter(isNearStopLoss).map((p) => p.ticker)
  const nearFresh = useFreshKeys(positions.data == null ? null : nearTickers, positions.data)
  const watchList = watchlist.data == null ? [] : sortWatchlist(watchlist.data)

  // 두 리스트 각각에 드래그 스크롤 — 마우스로 잡아 당길 수 있다.
  const posBodyRef = useDragScroll<HTMLDivElement>()
  const watchBodyRef = useDragScroll<HTMLDivElement>()

  // 기본 선택: 보유 첫 종목 → 없으면 포착 첫 종목
  function defaultSelection(): Selection | null {
    if (posList.length > 0) return { type: 'position', ticker: posList[0].ticker }
    if (watchList.length > 0) return { type: 'watchlist', ticker: watchList[0].ticker }
    return null
  }

  const [selected, setSelected] = useState<Selection | null>(() => defaultSelection())

  // 선택된 티커가 리스트에서 사라지면(청산·탈락) 기본 선택으로 돌아간다
  useEffect(() => {
    if (selected == null) {
      const def = defaultSelection()
      if (def != null) setSelected(def)
      return
    }
    if (selected.type === 'position') {
      const still = posList.some((p) => p.ticker === selected.ticker)
      if (!still) setSelected(defaultSelection())
    } else {
      const still = watchList.some((w) => w.ticker === selected.ticker)
      if (!still) setSelected(defaultSelection())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posList.map((p) => p.ticker).join(','), watchList.map((w) => w.ticker).join(',')])

  // 선택된 아이템 찾기
  const selectedPosition =
    selected?.type === 'position'
      ? posList.find((p) => p.ticker === selected.ticker) ?? null
      : null
  const selectedWatchlist =
    selected?.type === 'watchlist'
      ? watchList.find((w) => w.ticker === selected.ticker) ?? null
      : null

  return (
    <div className={styles.board}>
      {/* ── 좌측: 보유(상) + 포착(하) ─────────────────── */}
      <div className={styles.left}>
        {/* 보유 섹션 */}
        <div className={styles.section}>
          <div className={styles.sectionHead}>
            <span className={styles.sectionTitle}>보유 종목</span>
            <span className={styles.sectionMeta}>
              {positions.data != null ? `${posList.length}종목` : ''}
            </span>
          </div>
          <div className={styles.sectionBody} ref={posBodyRef}>
            {positions.error && (
              <p className={styles.sectionError}>불러오지 못했습니다 — {positions.error}</p>
            )}
            {!positions.error && positions.loading && (
              <p className={styles.sectionEmpty}>불러오는 중…</p>
            )}
            {!positions.error && !positions.loading && posList.length === 0 && (
              <p className={styles.sectionEmpty}>보유 종목이 없습니다.</p>
            )}
            {posList.map((p) => {
              const pv = positionPct(p)
              const isSelected = selected?.type === 'position' && selected.ticker === p.ticker
              return (
                <div
                  key={p.ticker}
                  className={`${styles.row} ${isSelected ? styles.rowSelected : ''} ${nearFresh.has(p.ticker) ? cf.flashDanger : ''}`}
                  onClick={() => setSelected({ type: 'position', ticker: p.ticker })}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ')
                      setSelected({ type: 'position', ticker: p.ticker })
                  }}
                  aria-pressed={isSelected}
                  aria-label={`${p.name ?? p.ticker} 선택`}
                >
                  <div className={styles.rowLeft}>
                    <span className={styles.rowName}>{p.name ?? p.ticker}</span>
                    <span className={styles.rowSub}>{p.ticker}</span>
                    {isNearStopLoss(p) && <span className={`${cf.chip} ${cf.chipDanger} ${cf.chipRow}`}>⚠ 손절 근접</span>}
                    {/* 손절 감시가 없는 보유 — 상세를 열어야만 보이던 경고를 목록에서 바로 보인다(0001_init.sql:56 "화면이 크게 알려야 한다"). */}
                    {isStopLossMissing(p) && <span className={`${cf.chip} ${cf.chipDanger} ${cf.chipRow}`}>⚠ 손절선 없음</span>}
                  </div>
                  <PctLabel value={pv} />
                </div>
              )
            })}
          </div>
        </div>

        {/* 포착 섹션 */}
        <div className={styles.section}>
          <div className={styles.sectionHead}>
            <span className={styles.sectionTitle}>전략 포착 종목</span>
            <span className={styles.sectionMeta}>
              {watchlist.data != null ? `${watchList.length}종목` : ''}
            </span>
          </div>
          <div className={styles.sectionBody} ref={watchBodyRef}>
            {watchlist.error && (
              <p className={styles.sectionError}>불러오지 못했습니다 — {watchlist.error}</p>
            )}
            {!watchlist.error && watchlist.loading && (
              <p className={styles.sectionEmpty}>불러오는 중…</p>
            )}
            {!watchlist.error && !watchlist.loading && watchList.length === 0 && (
              <p className={styles.sectionEmpty}>
                포착된 종목이 없습니다. 장전 브리핑이 아직 돌지 않았거나 오늘 후보가 0건입니다.
              </p>
            )}
            {watchList.map((w) => {
              const wv = watchlistPct(w)
              const isSelected = selected?.type === 'watchlist' && selected.ticker === w.ticker
              // 목록 줄은 짧은 이름 · 원래 이름은 title(2026-10-26 — "변동성 돌파 (래리 윌…" 로 잘렸다). 상세 배지는 원래 이름 그대로.
              const stratFull = strategyDisplayName(w.strategy_key, strategies)
              const stratName = stratFull == null ? null : shortStrategyName(stratFull)
              return (
                <div
                  key={w.ticker}
                  className={`${styles.row} ${isSelected ? styles.rowSelected : ''}`}
                  onClick={() => setSelected({ type: 'watchlist', ticker: w.ticker })}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ')
                      setSelected({ type: 'watchlist', ticker: w.ticker })
                  }}
                  aria-pressed={isSelected}
                  aria-label={`${w.name ?? w.ticker} 선택`}
                >
                  <div className={styles.rowLeft}>
                    <span className={styles.rowName}>{w.name ?? w.ticker}</span>
                    <span className={styles.rowSub} title={stratFull ?? undefined}>
                      {w.ticker}{stratName != null ? ` · ${stratName}` : ''}
                    </span>
                  </div>
                  <PctLabel value={wv} />
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* ── 우측: 상세 패널 ─────────────────────────────── */}
      <div className={styles.right}>
        <div className={`${panels.card} ${styles.detail}`}>
          {selected == null && (
            <div className={styles.detailEmpty}>
              <span>보유 또는 포착 종목이 없습니다.</span>
            </div>
          )}
          {selected != null && selectedPosition != null && (
            <BoardDetail
              type="position"
              item={selectedPosition}
              now={now}
              client={client}
              strategies={strategies}
              fills={fills}
            />
          )}
          {selected != null && selectedWatchlist != null && (
            <BoardDetail
              type="watchlist"
              item={selectedWatchlist}
              now={now}
              client={client}
              strategies={strategies}
              fills={fills}
            />
          )}
        </div>
      </div>
    </div>
  )
}
