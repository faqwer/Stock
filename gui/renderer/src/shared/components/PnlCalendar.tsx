import { useEffect, useMemo, useState } from 'react'
import { usePnlCalendar } from '../../hooks/usePnlCalendar'
import { BASE_CURRENCY, DASH, formatPnlPair, kstToday, money, moneySigned, num } from '../lib/format'
import {
  CAL_FILL_LIMIT,
  buildCells,
  dateKey,
  kstHm,
  monthGrid,
  monthSummary,
  rowPct,
  toneOf,
  type CalFill,
  type CalRisk,
  type DayCell,
} from '../lib/pnlCalendar'
import { rateLine, readCommissionPct } from '../lib/tradeCosts'
import { hasUsablePnl } from '../lib/trackRecord'
import styles from './PnlCalendar.module.css'

/**
 * 손익 달력 탭 — KST 날짜별 **매도 실현 손익**(원 · %), 날짜를 누르면 그날 매도 종목(후보 CI · 웹과 같은 화면).
 *
 * 실거래(`dry_run=false`) 고정이고 읽기 전용이다 — GUI 의 `riskDryRun`(지금 도는 데몬 모드)과 무관하다.
 * 원 금액의 정본은 `fills.pnl` 이며 `daily_risk` 는 % 분모와 대조 신호로만 쓴다(`lib/pnlCalendar.ts`).
 * 안전 표시는 `TabShell` 고정 헤더가 소유한다 — 여기에 달지 않는다. 면책 문구도 달지 않는다(운용 원칙 탭 소유).
 * 조회는 **이 탭이 열려 있을 때만** 돈다(`usePnlCalendar` 를 탭 컴포넌트 안에서 부른다 · 300초).
 */
export function PnlCalendar() {
  const today = kstToday()
  const [year, setYear] = useState(Number(today.slice(0, 4)))
  const state = usePnlCalendar(year)
  // 연도 전환 중 늦게 온 다른 해 값은 그리지 않는다.
  const data = state.data != null && state.data.year === year ? state.data : null
  return (
    <CalendarBody
      today={today}
      year={year}
      onYear={setYear}
      data={data}
      error={state.error}
      loading={state.loading}
    />
  )
}

/** 달력이 그리는 데이터 — 조회 계층이 성공한 결과만 여기로 온다(실패는 `data=null` + `error`). */
interface CalData {
  year: number
  fills: CalFill[]
  /** null = `daily_risk` 조회 실패(% · 대조 없음). */
  risks: CalRisk[] | null
  limitReached: boolean
  earliestYear: number | null
  /** 수수료율 원값(후보 CK) — 판정은 `readCommissionPct` 한 곳. 모르면 순(추정) `—`. */
  commissionPct: unknown
}

/** 수수료율을 모를 때의 요율 줄(후보 CK §2.5) — ⛔ 기본값으로 메우지 않는다. */
const COMMISSION_UNSET = '수수료율 확인 필요 — GUI 전략 탭에서 설정하세요'

const DOW = ['일', '월', '화', '수', '목', '금', '토']

/** 이익 빨강 · 손실 파랑 · 0·없음 무색 — 색은 CSS 변수만(3테마). */
function toneClass(v: number | null): string {
  const t = toneOf(v)
  return t === 'up' ? styles.up : t === 'down' ? styles.down : ''
}

function CalendarBody(props: {
  today: string
  year: number
  onYear: (y: number) => void
  data: CalData | null
  error: string | null
  loading: boolean
}) {
  const { today, year, onYear, data, error, loading } = props
  const thisYear = Number(today.slice(0, 4))
  // 탭을 열면 오늘이 속한 연·월이다(규칙 13). 저장하지 않는다.
  const [month, setMonth] = useState(Number(today.slice(5, 7)))
  const [open, setOpen] = useState<string | null>(null)

  // 연도 선택 후보의 시작 연도. 연도를 바꾸면 snapshot 이 잠시 비므로(파티션 전환) 마지막으로 알게 된 값을 쥔다 —
  // 안 그러면 선택이 로딩마다 깜빡이며 사라진다.
  const [earliest, setEarliest] = useState<number | null>(null)
  const seenEarliest = data?.earliestYear ?? null
  useEffect(() => {
    if (seenEarliest != null) setEarliest(seenEarliest)
  }, [seenEarliest])
  const years: number[] = []
  if (earliest != null && earliest < thisYear) {
    for (let y = thisYear; y >= earliest; y--) years.push(y)
  }

  // 순(추정) 전용 요율 — 색·대조 판정은 이 값을 보지 않는다(총손익 `pnlSum` 만 · `AB`).
  const commission = data ? readCommissionPct(data.commissionPct) : null
  const cells = useMemo(
    () => (data ? buildCells(data.fills, data.risks, readCommissionPct(data.commissionPct)) : null),
    [data],
  )
  const summary = useMemo(() => (cells ? monthSummary(cells, year, month) : null), [cells, year, month])
  const { lead, days } = monthGrid(year, month)
  const openCell = open != null && cells ? (cells.get(open) ?? null) : null

  const goMonth = (m: number) => {
    setMonth(m)
    setOpen(null)
  }
  const goYear = (y: number) => {
    onYear(y)
    setOpen(null)
  }

  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2 className={styles.cardTitle}>손익 달력</h2>
        <span className={styles.cardMeta}>실거래 · 매도 실현 손익</span>
      </div>

      <div className={styles.nav}>
        <button
          type="button"
          className={styles.navBtn}
          onClick={() => goMonth(month - 1)}
          disabled={month <= 1}
          aria-label="이전 달"
        >
          ‹
        </button>
        <span className={styles.navTitle}>
          {year}년 {month}월
        </span>
        <button
          type="button"
          className={styles.navBtn}
          onClick={() => goMonth(month + 1)}
          disabled={month >= 12}
          aria-label="다음 달"
        >
          ›
        </button>
        {years.length > 0 && (
          <select
            className={styles.select}
            value={year}
            onChange={(e) => goYear(Number(e.target.value))}
            aria-label="연도"
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}년
              </option>
            ))}
          </select>
        )}
      </div>

      {/* 실패는 빈 달·0원으로 접지 않는다 — 문구를 보이고, 같은 연도의 직전 성공 값이 있으면 그것을 함께 그린다. */}
      {error && <p className={`${styles.error} ${styles.notice}`}>불러오지 못했습니다 — {error}</p>}
      {!error && loading && data == null && <p className={styles.empty}>불러오는 중…</p>}

      {data != null && cells != null && summary != null && (
        <>
          {data.limitReached && (
            <p className={`${styles.badgeRow} ${styles.notice}`} role="status">
              <span className={`${styles.badge} ${styles.toneCaution}`}>
                이 해 매도가 {num(CAL_FILL_LIMIT)}건 이상이라 일부가 빠졌을 수 있습니다
              </span>
            </p>
          )}
          {data.risks == null && (
            <p className={`${styles.note} ${styles.notice}`} role="status">
              기준 자산을 읽지 못해 % 를 표시하지 않습니다.
            </p>
          )}

          <p className={styles.monthSum}>
            {summary.sellCount > 0 ? (
              <>
                <span className={styles.monthSumLabel}>{month}월 합계</span>
                <span className={`${styles.monthSumValue} ${toneClass(summary.pnlSum)}`}>
                  {moneySigned(summary.pnlSum)}
                </span>
                <span className={styles.monthSumLabel}>· 매도 {num(summary.sellCount)}건</span>
                <span className={styles.monthSumLabel}>· {netText(summary.netSum)}</span>
              </>
            ) : (
              <span className={styles.empty}>이 달 매도 기록이 없습니다.</span>
            )}
          </p>

          <div className={styles.grid} role="group" aria-label={`${year}년 ${month}월 손익 달력`}>
            {DOW.map((d, i) => (
              <div key={d} className={`${styles.dow} ${i === 0 || i === 6 ? styles.weekend : ''}`}>
                {d}
              </div>
            ))}
            {Array.from({ length: lead }, (_, i) => (
              <div key={`b${i}`} className={styles.blank} aria-hidden="true" />
            ))}
            {Array.from({ length: days }, (_, i) => {
              const day = i + 1
              const key = dateKey(year, month, day)
              const weekend = (lead + i) % 7 === 0 || (lead + i) % 7 === 6
              const cell = cells.get(key)
              const cls = [styles.day, weekend ? styles.weekend : '', key === today ? styles.today : '']
              if (!cell) {
                return (
                  <div key={key} className={cls.join(' ')}>
                    <span className={styles.dayNum}>{day}</span>
                  </div>
                )
              }
              const sum = cell.bucket?.pnlSum ?? null
              const warn = (cell.bucket != null && cell.bucket.nullCount > 0) || cell.mismatch === true
              const isOpen = open === key
              return (
                <button
                  key={key}
                  type="button"
                 
                  className={`${cls.join(' ')} ${styles.dayBtn} ${isOpen ? styles.dayOpen : ''}`}
                  aria-expanded={isOpen}
                  aria-label={`${key} 실현 손익 ${moneySigned(sum)}${warn ? ' · 확인 필요' : ''}`}
                  onClick={() => setOpen(isOpen ? null : key)}
                >
                  <span className={styles.dayNum}>{day}</span>
                  {warn && <span className={styles.dot} aria-hidden="true" />}
                  {sum == null ? (
                    <span className={`${styles.amt} ${styles.caution}`}>{DASH}</span>
                  ) : (
                    <>
                      <span className={`${styles.amt} ${toneClass(sum)}`}>
                        {moneySigned(sum, BASE_CURRENCY, { compact: true })}
                      </span>
                      <span className={`${styles.pctLine} ${toneClass(sum)}`}>{formatPnlPair(sum, cell.pct).line2}</span>
                    </>
                  )}
                </button>
              )
            })}
          </div>

          {openCell != null && <DayPanel cell={openCell} />}

          {/* 손익 정의 — 전략 성과 탭과 같은 문구다(`AB` · 후보 CK). 증권사 앱의 예수금 증가분과 대조해 차이를 결함으로 읽지 않게 한다.
              요율 줄의 숫자는 값에서 렌더한다(문장에 박지 않는다). */}
          {summary.sellCount > 0 && (
            <>
              <p className={`${styles.note} ${styles.foot}`}>
                손익은 (체결가 − 매수 평단) × 수량입니다. 순(추정)은 여기서 수수료와 거래세·농특세를 요율로 추정해 뺀 값이며 실제 정산액과 다를 수 있습니다.
              </p>
              <p className={styles.note}>{commission == null ? COMMISSION_UNSET : rateLine(commission)}</p>
            </>
          )}
        </>
      )}
    </section>
  )
}

/** 펼침 패널 — 일 합계(전체 자릿수) · 그날 매도 종목 · 불명/대조 안내. 합계와 표는 같은 배열에서 나온다. */
function DayPanel({ cell }: { cell: DayCell }) {
  const b = cell.bucket
  const sum = b?.pnlSum ?? null
  const head = formatPnlPair(sum, cell.pct)
  return (
    <div className={styles.panel} role="region" aria-label={`${cell.date} 매도 내역`}>
      <div className={styles.panelHead}>
        <span className={styles.panelDate}>{cell.date}</span>
        <span className={`${styles.panelSum} ${toneClass(sum)}`}>{moneySigned(sum)}</span>
        <span className={`${styles.panelPct} ${toneClass(sum)}`}>{head.line2}</span>
        {/* 순(추정)은 중립 색이다 — 색·승패는 총손익만 가른다(`AB`). */}
        <span className={styles.panelPct}>{netText(b?.netSum ?? null)}</span>
      </div>

      {b != null && b.nullCount > 0 && (
        <p className={styles.badgeRow}>
          <span className={`${styles.badge} ${styles.toneCaution}`}>
            체결가 불명 {b.nullCount}건 — 합계에서 제외
          </span>
        </p>
      )}
      {cell.mismatch === true && (
        <p className={`${styles.note} ${styles.notice}`} role="status">
          데몬 일 기록과 체결 합계가 다릅니다(데몬 기록 {cell.realized == null ? DASH : moneySigned(cell.realized)}) — 체결 기록이 늦게 올라왔거나 빠졌을 수 있습니다.
        </p>
      )}

      {b != null && (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <colgroup>
              <col className={styles.colTime} />
              <col className={styles.colTicker} />
              <col className={styles.colQty} />
              <col className={styles.colPrice} />
              <col className={styles.colPnl} />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">시각</th>
                <th scope="col">종목</th>
                <th scope="col" className={styles.numCol}>
                  수량
                </th>
                <th scope="col" className={styles.numCol}>
                  체결가
                </th>
                <th scope="col" className={styles.numCol}>
                  손익
                </th>
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, i) => {
                const usable = hasUsablePnl(r)
                const pnl = usable ? Number(r.pnl) : null
                const pair = formatPnlPair(pnl, rowPct(r))
                return (
                  <tr key={`${r.filled_at}|${r.ticker}|${i}`}>
                    <td className={styles.timeCell}>{kstHm(r.filled_at)}</td>
                    <td className={styles.tickerCell}>{r.ticker}</td>
                    <td className={styles.numCol}>{num(r.qty)}</td>
                    <td className={styles.numCol}>{money(r.price)}</td>
                    <td className={`${styles.numCol} ${toneClass(pnl)}`}>
                      {pnl == null ? DASH : moneySigned(pnl)}
                      {pnl != null && pair.line2 !== DASH && <span className={styles.cellSub}>{pair.line2}</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

/** 순(추정) 표기 — 없는 값은 `—`(0 이 아니다). */
function netText(v: number | null): string {
  return `순(추정) ${moneySigned(v)}`
}
