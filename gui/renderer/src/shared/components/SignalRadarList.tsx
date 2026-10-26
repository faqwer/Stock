import { useId, useState, type ReactNode } from 'react'
import {
  filterByOutcome,
  groupByDate,
  listedSignals,
  returnPct,
  sameSelection,
  selectionKey,
  sortListed,
  type OutcomeFilter,
  type SignalSelection,
  type SignalSort,
  type StrategyTab,
} from '../lib/signalRadar'
import { plainTagDetail, strategyName, type StrategyNameRow } from '../lib/strategyGroup'
import styles from './SignalRadarList.module.css'

/**
 * 신호 레이더의 **전략 요약 표 + 목록**(후보 CY §2.3). 웹·GUI 두 카드가 같이 쓴다.
 *
 * 두 트리(`frontend/src/components` · `gui/renderer/src/shared/components`)가 **바이트 동일한 복제본**이다
 * (G-CY5) — 그래서 서식 함수도 트리별 `format.ts` 대신 여기 둔다(두 `format.ts` 는 갈라져 있다).
 *
 * ★ **집계는 이 컴포넌트가 하지 않는다.** 요약 숫자는 카드가 `summarize` 로 내고, 여기 필터(결과·정렬·
 *   더 보기)는 **목록만** 좁힌다 — 필터를 바꿨다고 승률이 바뀌면 숫자가 무엇의 숫자인지 흐려진다.
 */

type Signal = Parameters<typeof listedSignals>[0][number]

const PAGE = 20

const OUTCOMES: { value: OutcomeFilter; label: string }[] = [
  { value: 'all', label: '전체' },
  { value: 'target', label: '익절선 도달' },
  { value: 'stop', label: '손절선 터치' },
  { value: 'notEntered', label: '미진입만' },
]

interface Props {
  /** 고른 전략의 신호(추적 중 포함 — 목록에서는 뺀다). */
  signals: Signal[]
  tabs: StrategyTab[]
  selected: SignalSelection
  onSelect: (next: SignalSelection) => void
  strategies: StrategyNameRow[] | null | undefined
  /** 요약 지표 — 전략 표 **아래**, 목록 **위**에 놓인다(무엇을 보는지 → 숫자 → 목록 순). */
  metrics?: ReactNode
}

export function SignalRadarList({ signals, tabs, selected, onSelect, strategies, metrics }: Props) {
  const [outcome, setOutcome] = useState<OutcomeFilter>('all')
  const [sort, setSort] = useState<SignalSort>('recent')
  const [limit, setLimit] = useState(PAGE)
  // 필터·정렬·전략을 바꾸면 처음 20건으로 되돌린다 — 이전 "더 보기" 깊이가 다른 목록에 남으면 혼란스럽다.
  const [scope, setScope] = useState('')
  const scopeNow = `${selectionKey(selected)}|${outcome}|${sort}`
  if (scope !== scopeNow) {
    setScope(scopeNow)
    setLimit(PAGE)
  }

  const listed = sortListed(filterByOutcome(listedSignals(signals), outcome), sort)
  const shown = listed.slice(0, limit)
  const rest = listed.length - shown.length

  // 간격은 이 래퍼가 소유한다 — 카드(panels.card)는 flex 가 아니라 자식 사이 간격이 0 이었다.
  return (
    <div className={styles.stack}>
      <SummaryTable tabs={tabs} selected={selected} onSelect={onSelect} />
      {metrics && <div className={styles.metricsWrap}>{metrics}</div>}

      <div className={styles.toolbar}>
        <div className={styles.seg} role="group" aria-label="결과 필터">
          {OUTCOMES.map((o) => (
            <button
              key={o.value}
              type="button"
              className={`${styles.segBtn} ${outcome === o.value ? styles.segOn : ''}`}
              aria-pressed={outcome === o.value}
              onClick={() => setOutcome(o.value)}
            >
              {o.label}
            </button>
          ))}
        </div>
        <select
          className={styles.sort}
          value={sort}
          onChange={(e) => setSort(e.target.value as SignalSort)}
          aria-label="정렬"
        >
          <option value="recent">최신순</option>
          <option value="returnDesc">수익률 높은순</option>
          <option value="returnAsc">수익률 낮은순</option>
        </select>
      </div>

      {listed.length === 0 ? (
        <p className={styles.empty}>
          {outcome === 'all'
            ? '아직 채점된 신호가 없습니다. 추적 중인 신호는 포착 후 20거래일이 지나면 여기 나타납니다.'
            : '이 조건에 맞는 신호가 없습니다.'}
        </p>
      ) : (
        // 넓은 화면은 목록이 높이 상한 안에서 스크롤한다(머리줄 고정) — 포착이 쌓여도 카드가 끝없이 길어지지 않는다.
        // 좁은 화면은 화면 스크롤 하나만 둔다(겹친 스크롤에 손가락이 갇힌다) — 끊어 보기는 "더 보기" 가 한다.
        <div className={`${styles.tableWrap} ${styles.listScroll}`}>
          <table className={styles.list}>
            <thead>
              <tr>
                <th scope="col">종목</th>
                <th scope="col">전략 · 근거</th>
                <th scope="col" className={styles.num}>포착가 → 20일 뒤 (원)</th>
                <th scope="col" className={styles.num}>수익률</th>
                <th scope="col">결과</th>
              </tr>
            </thead>
            {sort === 'recent' ? (
              groupByDate(shown).map((g) => (
                <tbody key={g.date}>
                  <tr className={styles.day}>
                    <td colSpan={5}>
                      {dayLabel(g.date)} · {g.signals.length}건
                    </td>
                  </tr>
                  {g.signals.map((s) => (
                    <Row key={`${s.ticker}-${s.capture_date}`} s={s} strategies={strategies} />
                  ))}
                </tbody>
              ))
            ) : (
              <tbody>
                {shown.map((s) => (
                  <Row key={`${s.ticker}-${s.capture_date}`} s={s} strategies={strategies} showDate />
                ))}
              </tbody>
            )}
          </table>
        </div>
      )}

      {rest > 0 && (
        <button type="button" className={styles.more} onClick={() => setLimit((n) => n + PAGE)}>
          더 보기 ({rest}건 남음)
        </button>
      )}
    </div>
  )
}

/**
 * 전략 요약 표 — 줄을 누르면 목록·요약이 그 전략만 남는다. **무엇을 보고 있는지가 숫자보다 먼저 읽혀야 한다**
 * (T-1b 규약)라 카드 위쪽이다. 갈래가 하나뿐이면 고를 것이 없으니 표를 내지 않는다.
 */
function SummaryTable({
  tabs,
  selected,
  onSelect,
}: {
  tabs: StrategyTab[]
  selected: SignalSelection
  onSelect: (next: SignalSelection) => void
}) {
  // 좁은 화면은 고른 줄만 보이고 "전략별 보기" 로 펼친다 — 표 전체가 첫 화면을 차지해 목록이 밀렸다(2026-10-26).
  // 넓은 화면은 CSS 가 언제나 전부 보인다(버튼도 숨는다).
  const [open, setOpen] = useState(false)
  const tableId = useId()
  if (tabs.length <= 1) return null
  return (
    <div className={styles.tableWrap}>
      <button type="button" className={styles.sumToggle} aria-expanded={open} aria-controls={tableId} onClick={() => setOpen((v) => !v)}>
        {open ? '전략별 보기 접기 ▴' : `전략별 보기 (${tabs.length - 1}) ▾`}
      </button>
      <table id={tableId} className={`${styles.summary} ${open ? '' : styles.summaryCollapsed}`}>
        <thead>
          <tr>
            <th scope="col">전략</th>
            <th scope="col" className={styles.num}>건수</th>
            <th scope="col" className={styles.num}>승률</th>
            <th scope="col" className={styles.num}>미진입 평균</th>
          </tr>
        </thead>
        <tbody>
          {tabs.map((t) => {
            const on = sameSelection(t.selection, selected)
            return (
              <tr key={selectionKey(t.selection)} className={on ? styles.sumOn : undefined}>
                <td>
                  <button
                    type="button"
                    className={styles.sumBtn}
                    aria-pressed={on}
                    title={t.title}
                    onClick={() => {
                      onSelect(t.selection)
                      setOpen(false)
                    }}
                  >
                    {t.label}
                  </button>
                </td>
                {/* 승률의 분모는 **채점된 건수**다 — 3건짜리 100%를 20건짜리 60%와 같은 무게로 읽지 않게 함께 보인다. */}
                <td className={styles.num}>{t.scored > 0 ? `${t.scored}/${t.count}` : `${t.count}`}</td>
                <td className={styles.num}>
                  {t.winRate == null ? (
                    <span className={styles.muted}>채점 전</span>
                  ) : (
                    <>
                      {t.winRate.toFixed(0)}%
                      <span className={styles.bar} aria-hidden="true">
                        <i style={{ width: `${Math.max(0, Math.min(100, t.winRate))}%` }} />
                      </span>
                    </>
                  )}
                </td>
                <td className={`${styles.num} ${toneClass(t.avgReturnNotEntered)}`}>{signedPct(t.avgReturnNotEntered)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function Row({ s, strategies, showDate = false }: { s: Signal; strategies: StrategyNameRow[] | null | undefined; showDate?: boolean }) {
  const r = returnPct(s)
  const key = s.strategy_key
  const detail = plainTagDetail(s.strategy_tag)
  return (
    <tr className={styles.row}>
      <td className={styles.stock}>
        <b>{s.name ?? s.ticker}</b>
        <small>
          {s.name ? s.ticker : ''}
          {s.market ? `${s.name ? ' · ' : ''}${s.market}` : ''}
          {showDate ? ` · ${s.capture_date}` : ''}
        </small>
      </td>
      <td className={styles.strat}>
        {/* 키가 없는 옛 행은 "전략 기록 없음" — 국면·태그로 전략을 추측하지 않는다(CY §1.5). */}
        {key != null && key !== '' ? (
          <span title={strategyName(key, strategies)}>{strategyName(key, strategies, true)}</span>
        ) : (
          <span>전략 기록 없음</span>
        )}
        {detail && <small>{detail}</small>}
      </td>
      <td className={`${styles.num} ${styles.price}`}>
        {won(s.captured_price)}
        {s.horizon_close != null && <small>→ {won(s.horizon_close)}</small>}
      </td>
      <td className={`${styles.num} ${styles.ret}`}>
        {s.tracking_status === 'failed' ? (
          // 봉을 받지 못했다(상장폐지·거래정지 등). 0% 로 접지 않고 사실대로 쓴다.
          <span className={styles.muted}>채점 불가</span>
        ) : (
          <span className={toneClass(r)}>
            {signedPct(r)}
            {s.bars_observed != null && s.bars_observed < 20 && <small> · {s.bars_observed}봉</small>}
          </span>
        )}
      </td>
      <td className={styles.badges}>
        {/* 진입 여부는 셋으로 갈린다 — 샀다 / 안 샀다 / 판정 불가(null · 배지 없음). null 을 "미진입" 으로 접지 않는다. */}
        {s.hit_target === true && <span className={`${styles.badge} ${styles.bStrong}`}>익절선 도달</span>}
        {s.hit_stop === true && <span className={`${styles.badge} ${styles.bDanger}`}>손절선 터치</span>}
        {s.entered === true && <span className={`${styles.badge} ${styles.bCaution}`}>진입함</span>}
        {s.entered === false && <span className={`${styles.badge} ${styles.bNeutral}`}>미진입</span>}
      </td>
    </tr>
  )
}

const WEEK = ['일', '월', '화', '수', '목', '금', '토']

/** `2026-10-24` → `10-24 (금)`. 형식이 다르면 원문. */
function dayLabel(d: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d)
  if (!m) return d
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return `${m[2]}-${m[3]} (${WEEK[dt.getDay()]})`
}

const WON = new Intl.NumberFormat('ko-KR')
function won(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v) ? '—' : WON.format(v)
}

/** 손익 자리 규약 — 음수는 U+2212(−) · 값이 없으면 `—`(0% 가 아니다). */
function signedPct(v: number | null): string {
  if (v == null) return '—'
  const sign = v > 0 ? '+' : v < 0 ? '−' : ''
  return `${sign}${Math.abs(v).toFixed(2)}%`
}

function toneClass(v: number | null): string {
  return v == null || v === 0 ? styles.muted : v > 0 ? styles.up : styles.down
}
