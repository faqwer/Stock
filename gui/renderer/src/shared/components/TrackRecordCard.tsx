import { useMemo, useState } from 'react'
import type { FillsHookState } from '../../hooks/useFills'
import {
  computeMetrics,
  computeMonthly,
  filterByStrategy,
  filterLast30Days,
  kstDate,
  recentSells,
  sameSelection,
  summarizeStrategies,
  type StrategySelection,
  type TrackMetrics,
} from '../lib/trackRecord'
import { netTotals, rateLine, readCommissionPct } from '../lib/tradeCosts'
import type { StrategyNameRow } from '../lib/strategyGroup'
import { TrackRecordChart } from './TrackRecordChart'
import { TrackRecordStrategies } from './TrackRecordStrategies'
import { TrackRecordMonthly } from './TrackRecordMonthly'
import { TrackRecordTable } from './TrackRecordTable'
import { DASH, formatPnlPair, krwSigned, num } from '../lib/format'

import styles from './TrackRecordCard.module.css'

/** 수수료율을 모를 때의 요율 줄(후보 CK §2.5) — ⛔ 기본값으로 메우지 않는다. */
const COMMISSION_UNSET = '수수료율 확인 필요 — GUI 전략 탭에서 설정하세요'

/**
 * 전략 성과(Track Record) 카드 — "이 시스템이 돈을 벌고 있는가" 에 답한다.
 *
 * **`fills` 0건이 1급 시나리오다**(§1.11). 정규장 데몬을 아직 돌린 적이 없어 이 화면은
 * 빈 상태로 배포된다 — 값 자리는 **`—`(DASH)** 이고 0원·0% 를 큰 숫자로 쓰지 않는다.
 * 0 으로 렌더하면 "손익 0" 으로 읽히는데, 실제로는 아직 매매가 없다는 뜻이라 다른 상태다.
 *
 * **손익이 나오는 자리에는 `formatPnlPair` 만 쓴다.** `pct()` 는 `toFixed` 라 ASCII
 * 하이픈을 내고 `krwSigned` 는 U+2212 를 내서, 한 카드에 섞으면 마이너스 글리프가 갈린다.
 *
 * 세션 2 범위는 요약 그리드 + 30일 배너 + 빈 상태다. 곡선(SVG polyline)과 체결 이력 표는
 * 세션 3, 월별 성과 표는 세션 4 가 이 카드 안에 붙인다 — 자리는 지금 잡아 둔다(§1.11:
 * 첫 매매 후 카드 높이가 갑자기 늘어나면 스크롤 위치 예측이 깨진다).
 */
/**
 * `fills` 조회 상한. **main 의 `FILL_LIMIT` 과 같아야 한다** — 배지 문구가 실제 상한과
 * 어긋나면 "1000건 중 1000건" 이 아니라 엉뚱한 분모를 보인다.
 */
const FILL_LIMIT = 1000

/** 전체 선택 — 모듈 상수(렌더마다 새 객체면 아래 useMemo 가 매번 무효가 돼 체결 표 변화 짚기의 버전이 흔들린다 · AT-5). */
const ALL_SELECTION: StrategySelection = { kind: 'all' }

export function TrackRecordCard({
  state,
  strategyNames,
  names,
}: {
  state: FillsHookState
  /** 전략 이름 원천(후보 CY) — 이미 로드된 운용 원칙의 전략 목록. 새 조회 없음. */
  strategyNames?: StrategyNameRow[] | null
  /** 티커 → 종목명 보조 사전 — 주문에 이름이 없는 옛 체결용(같은 화면이 이미 읽은 보유·포착·신호에서). */
  names?: Record<string, string> | null
}) {
  const { fills: allFills, limitReached, ordersJoinFailed, error, loading } = state
  const data = allFills == null ? null : { limitReached, ordersJoinFailed }

  // 전략 선택(T-1b §1.4). 저장하지 않는다 — 새로고침하면 전체로 돌아온다.
  // 드라이런 파티션 전환 시 초기화는 `Main` 이 key 로 재마운트해 처리한다(§2 불변식 4).
  const [selected, setSelected] = useState<StrategySelection>({ kind: 'all' })
  const strategies = useMemo(() => summarizeStrategies(allFills ?? [], strategyNames), [allFills, strategyNames])

  // 고른 전략이 목록에서 사라질 수 있다(폴링 사이에 데이터가 바뀌면). 그때 빈 화면을
  // 보여주는 대신 전체로 되돌린다 — 사용자가 아무것도 안 했는데 화면이 비면 고장으로 읽힌다.
  const known = strategies.some((r) => sameSelection(r.selection, selected))
  const active: StrategySelection = known ? selected : ALL_SELECTION

  const fills = useMemo(() => filterByStrategy(allFills ?? [], active), [allFills, active])

  // 전체(기록 시작 이후) · 최근 30일 — 같은 조인 결과를 두 번 접는다(RPC 없음 · §1.1).
  const all = useMemo(() => computeMetrics(fills ?? []), [fills])
  const recent = useMemo(() => computeMetrics(filterLast30Days(fills ?? [])), [fills])

  const m = all.metrics
  // 순(추정) — 합계 줄 전용(후보 CK · Q1). 나머지 지표·색·승률은 총손익 그대로다(`AB`).
  const commission = readCommissionPct(state.commissionPct)
  const net = useMemo(() => netTotals(fills ?? [], commission), [fills, commission])
  const netPair = formatPnlPair(net.totalNetKrw, net.totalNetPct)
  const hasTrades = m.tradeCount != null
  // 곡선은 filled_at 오름차순이라 첫 점이 가장 오래된 유효 거래다.
  // **`tradeDate` 를 쓰지 마라** — 그건 date 컬럼 전용이라 timestamptz 를 그대로 흘리고
  // UTC 라 00:00~09:00 KST 체결이 하루 앞으로 밀린다. 여기는 집계와 같은 `kstDate` 를 쓴다.
  const since = all.curve[0]?.filledAt ?? null
  const sinceDate = since ? kstDate(since) : null
  // 표는 지표와 다른 모수를 쓴다 — pnl 불명 매도도 "체결은 있었다" 는 이력이라 남긴다(§1.6 ③).
  const rows = useMemo(() => recentSells(fills ?? []), [fills])
  const monthly = useMemo(() => computeMonthly(fills ?? []), [fills])

  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2 className={styles.cardTitle}>전략 성과</h2>
        <span className={styles.cardMeta}>{sinceDate ? `${sinceDate}부터` : ''}</span>
      </div>

      {/* 에러 줄은 따로 낸다 — 데이터가 있으면 그대로 그린다(`usePolled` 의 "마지막 값 유지"
          정책 · `PositionList` 규약). 지우면 흔들림 한 번에 카드가 빈다. */}
      {error && <p className={`${styles.error} ${styles.notice}`}>불러오지 못했습니다 — {error}</p>}
      {!error && loading && <p className={styles.empty}>불러오는 중…</p>}

      {data != null && (
        <>
          {/* 조회가 상한에 닿으면 오래된 체결이 통째로 빠져 누적·MDD 가 실제와 다르다.
              **`fills.length` 로 판정하지 마라** — 이 신호는 조회 계층이 만든다(§2 불변식 10). */}
          {data.limitReached && (
            <div className={`${styles.banner} ${styles.bannerWarn} ${styles.notice}`} role="status">
              <span className={styles.bannerTitle}>
                체결 기록이 상한 근처입니다({num(fills?.length ?? 0)}/{num(FILL_LIMIT)})
              </span>{' '}
              — 지표가 실제와 다를 수 있어 재판단이 필요합니다.
            </div>
          )}

          {/* 사유·전략 조인만 실패한 경우. 숫자는 멀쩡하다는 것을 명시해야 사용자가 지표를 의심하지 않는다. */}
          {data.ordersJoinFailed && (
            <p className={`${styles.note} ${styles.notice}`} role="status">
              매매 사유·전략을 불러오지 못했습니다 — 손익 지표는 정상입니다.
            </p>
          )}

          <TrackRecordStrategies rows={strategies} selected={active} onSelect={setSelected} />

          {!hasTrades && (
            <p className={`${styles.empty} ${styles.notice}`}>
              매매 기록이 없습니다. 첫 매도 체결 후 지표가 계산됩니다.
            </p>
          )}

          <div className={styles.grid}>
            <Cell
              label="누적 손익"
              hint="기록 시작 이후"
              pair={formatPnlPair(m.totalPnlKrw, m.totalPnlPct)}
              tone={toneOf(m.totalPnlKrw)}
              extra={`순(추정) ${netPair.line1}${netPair.line2 === DASH ? '' : ` (${netPair.line2})`}`}
            />
            <Cell label="거래 횟수" value={m.tradeCount == null ? DASH : `${num(m.tradeCount)}건`} />
            <Cell label="승률" value={m.winRate == null ? DASH : `${m.winRate.toFixed(1)}%`} />
            <Cell
              label="평균 손익"
              pair={formatPnlPair(m.avgPnlKrw, m.avgPnlPct)}
              tone={toneOf(m.avgPnlKrw)}
            />
            <Cell
              label="평균 승"
              pair={formatPnlPair(m.avgWinKrw, m.avgWinPct)}
              tone={m.avgWinKrw == null ? undefined : styles.up}
            />
            <Cell
              label="평균 패"
              pair={formatPnlPair(m.avgLossKrw, m.avgLossPct)}
              tone={m.avgLossKrw == null ? undefined : styles.down}
            />
            <Cell
              label="손익비"
              value={m.payoffRatio == null ? DASH : m.payoffRatio.toFixed(2)}
            />
            {/* MDD 는 원 기준 하나뿐이다(§2 불변식 6). % 로 병기하면 초기 소액 거래의 낙폭이
                후기 대규모 거래보다 커 보인다 — 감내 대상은 원 금액이다. */}
            <Cell
              label="최대 낙폭"
              hint="peak → trough"
              value={krwSigned(m.mddKrw)}
              tone={m.mddKrw != null && m.mddKrw < 0 ? styles.down : undefined}
            />
          </div>

          {/* 손익 정의는 (체결가 − 평단) × 수량이고 매매 판정 축에는 비용 모델이 없다(CLAUDE.md `AB`). 순(추정)은
              표시 전용 추정이다(후보 CK · `tradeCosts.ts`). 적어 두지 않으면 증권사 앱의 예수금 증가분과 대조해 차이를
              결함으로 읽는다(2026-10-14 실제 질문). 요율 줄의 숫자는 값에서 렌더한다. */}
          {hasTrades && (
            <>
              <p className={`${styles.note} ${styles.notice}`}>
                손익은 (체결가 − 매수 평단) × 수량입니다. 순(추정)은 여기서 수수료와 거래세·농특세를 요율로 추정해 뺀 값이며 실제 정산액과 다를 수 있습니다.
              </p>
              <p className={styles.note}>{commission == null ? COMMISSION_UNSET : rateLine(commission)}</p>
            </>
          )}

          {/* pnl 이 없는 매도는 지표 어디에도 안 들어간다(§2 불변식 2). 몇 건이 빠졌는지는 알려야
              사용자가 숫자의 신뢰도를 판단할 수 있다 — 정산 스크립트도 같은 힌트를 쓴다. */}
          {m.nullPnlCount > 0 && (
            <p className={styles.badgeRow}>
              <span className={`${styles.badge} ${styles.toneCaution}`}>
                체결가 불명 {m.nullPnlCount}건
              </span>
              <span className={styles.empty}>지표에서 제외됨</span>
            </p>
          )}

          <Recent30 metrics={recent.metrics} />

          {/* 세션 3·4 자리. 지금 높이를 잡아 두면 첫 매매 후 카드가 갑자기 커지지 않는다(§1.11). */}
          <div className={styles.section}>
            <h3 className={styles.sectionTitle}>누적 손익 곡선</h3>
            <div className={styles.chartSlot}>
              {all.curve.length > 0 ? (
                <TrackRecordChart curve={all.curve} mddRange={all.mddRange} mddKrw={m.mddKrw} />
              ) : (
                <p className={styles.empty}>체결이 쌓이면 곡선이 그려집니다.</p>
              )}
            </div>

            {/* 마커·점선의 뜻을 화면에 적어 둔다. 안 적으면 "이 파란 점선이 뭐냐" 를
                사용자가 물어야 알 수 있다 — 실제로 그 질문이 나왔다. */}
            {all.mddRange != null && (
              <p className={styles.chartLegend}>
                <span className={styles.legendItem}>
                  <span className={`${styles.legendDot} ${styles.legendPeak}`} />
                  고점
                </span>
                <span className={styles.legendItem}>
                  <span className={`${styles.legendDot} ${styles.legendTrough}`} />
                  저점
                </span>
                <span className={styles.legendItem}>
                  <span className={styles.legendLine} />
                  최대 낙폭 구간 {krwSigned(m.mddKrw)}
                </span>
                <span className={styles.legendItem}>
                  <span className={styles.legendZero} />
                  본전선
                </span>
              </p>
            )}
          </div>

          <div className={styles.section}>
            <div className={styles.sectionHead}>
              <h3 className={styles.sectionTitle}>체결 이력</h3>
              {rows.length > 0 && <span className={styles.cardMeta}>최근 {rows.length}건</span>}
            </div>
            {rows.length > 0 ? (
              <TrackRecordTable
                key={JSON.stringify(active)}
                rows={rows}
                strategyNames={strategyNames}
                names={names}
              />
            ) : (
              <p className={styles.empty}>체결 이력이 없습니다.</p>
            )}
          </div>

          <div className={styles.section}>
            <div className={styles.sectionHead}>
              <h3 className={styles.sectionTitle}>월별 성과</h3>
              {monthly.length > 0 && (
                <span className={styles.cardMeta}>{monthly.length}개월</span>
              )}
            </div>
            {monthly.length > 0 ? (
              <TrackRecordMonthly rows={monthly} />
            ) : (
              <p className={styles.empty}>월별 성과가 없습니다.</p>
            )}
          </div>
        </>
      )}
    </section>
  )
}

/* ── 최근 30일 밴드 ──────────────────────────────────────── */

/**
 * 최근 30일 요약(§1.6 ②). **롤링 720시간이지 달력일 경계가 아니다**(§1.3).
 *
 * 매매가 없으면 지표 자리를 렌더하지 않고 문구 한 줄로 접는다 — 전체 지표와 나란히 `—` 를
 * 여섯 개 늘어놓으면 어느 쪽이 비었는지 읽기 어렵다.
 */
function Recent30({ metrics }: { metrics: TrackMetrics }) {
  if (metrics.tradeCount == null) {
    return (
      <div className={styles.band}>
        <span className={styles.bandLabel}>최근 30일</span>
        <span className={styles.empty}>매매 없음</span>
      </div>
    )
  }

  const total = formatPnlPair(metrics.totalPnlKrw, metrics.totalPnlPct)
  const avg = formatPnlPair(metrics.avgPnlKrw, metrics.avgPnlPct)

  return (
    <div className={styles.band}>
      <span className={styles.bandLabel}>최근 30일</span>
      <BandItem label="누적" value={total.line1} sub={total.line2} tone={toneOf(metrics.totalPnlKrw)} />
      <BandItem label="거래" value={`${num(metrics.tradeCount)}건`} />
      <BandItem
        label="승률"
        value={metrics.winRate == null ? DASH : `${metrics.winRate.toFixed(1)}%`}
      />
      <BandItem label="평균" value={avg.line1} sub={avg.line2} tone={toneOf(metrics.avgPnlKrw)} />
      <BandItem
        label="MDD"
        value={krwSigned(metrics.mddKrw)}
        tone={metrics.mddKrw != null && metrics.mddKrw < 0 ? styles.down : undefined}
      />
    </div>
  )
}

function BandItem({
  label,
  value,
  sub,
  tone,
}: {
  label: string
  value: string
  sub?: string
  tone?: string
}) {
  return (
    <span className={styles.bandItem}>
      <span className={styles.bandItemLabel}>{label}</span>
      <span className={`${styles.bandItemValue} ${tone ?? ''}`}>
        {value}
        {sub && sub !== DASH && <span className={styles.bandItemSub}>{sub}</span>}
      </span>
    </span>
  )
}

/* ── 지표 셀 ─────────────────────────────────────────────── */

/**
 * 지표 한 칸.
 *
 * **원+% 병기는 세로 2줄이다**(§2 불변식 8). 한 줄에 `+1,234,000원 (+3.45%)` 로 붙이면
 * 360px 폭에서 잘린다. 원만 있는 칸(손익비·MDD)도 같은 자리를 차지하도록 두 번째 줄을
 * 비워 두지 않고 접는다 — 카드 높이는 그리드가 맞춘다.
 */
function Cell({
  label,
  hint,
  value,
  pair,
  tone,
  extra,
}: {
  label: string
  hint?: string
  value?: string
  pair?: { line1: string; line2: string }
  tone?: string
  /** 셋째 줄 — 순(추정) 병기 전용(후보 CK). **중립 색**이다 — `tone` 을 입히지 않는다. */
  extra?: string
}) {
  const line1 = pair ? pair.line1 : (value ?? DASH)
  // 원+% 칸은 둘째 줄을 접지 않는다 — `avg_buy_price` 가 비어 % 만 못 만든 칸이 혼자 1줄이
  // 되면 그리드에서 그 칸만 높이가 갈린다(§1.6 정보밀도 계약).
  const line2 = pair ? pair.line2 : null

  return (
    <div className={styles.metric}>
      <span className={styles.metricLabel}>
        {label}
        {hint && <span className={styles.hint}> {hint}</span>}
      </span>
      <span className={`${styles.metricValue} ${tone ?? ''}`}>{line1}</span>
      {line2 && <span className={styles.sub}>{line2}</span>}
      {extra && <span className={styles.sub}>{extra}</span>}
    </div>
  )
}

/** 손익 부호 → 색. 0 과 null 은 색을 입히지 않는다(중립). */
function toneOf(v: number | null): string | undefined {
  if (v == null || v === 0) return undefined
  return v > 0 ? styles.up : styles.down
}
