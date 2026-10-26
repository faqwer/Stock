import type { SignalRow as Signal } from '../../types/daemon'
import { groupKeyOf, groupLabel, groupTitle, sortGroupKeys, UNTAGGED, type GroupKey, type StrategyNameRow } from './strategyGroup'

/**
 * 신호 레이더 집계 — **순수 함수** (GUI 판).
 *
 * 웹 `frontend/src/lib/signalRadar.ts` 의 복제다. **두 트리는 코드를 공유하지 않는다**
 * (STATUS 트리별 역할) — 로직이 갈라지면 같은 신호를 두 화면이 다르게 채점한다.
 * 한쪽을 고치면 다른 쪽도 고친다.
 *
 * ★ **수익률은 저장값이 아니라 여기서 계산한다**(§2-3). `captured_price` 와
 *   `horizon_close` 두 관측값이 원천이고, 파생값을 DB 에 넣으면 갱신 누락 시 화면이
 *   거짓말을 한다(`watchlist` 등락률을 저장하지 않는 것과 같은 규약).
 *
 * ★ **이 카드가 답하려는 질문은 "사지 않은 후보가 어땠나" 다.** 그래서 전체 평균과
 *   **미진입 평균을 따로 낸다** — 산 종목의 성과는 이미 전략 성과(T-1)가 보여준다.
 *
 * ★ **모르는 값을 0으로 접지 않는다.** 채점 전(`tracking`)·채점 실패(`failed`)·
 *   `entered` 판정 불가(null)는 각각 집계에서 **빠진다**. 분모에 넣으면 승률이 조용히
 *   낮아지고, 0%로 넣으면 평균이 0 쪽으로 끌린다.
 */

/** 채점이 끝나 수익률을 낼 수 있는 신호인가. */
export function isScored(s: Signal): boolean {
  return s.tracking_status === 'done' && s.horizon_close != null && s.captured_price > 0
}

/**
 * 포착가 대비 20거래일 종가 수익률(%). 채점 전이거나 값이 없으면 null.
 *
 * **종가 기준이다**(§6). 구간 고가로 계산하면 장중 고점에 팔 수 있었다는 가정이 들어가는데,
 * 그건 관측이 아니라 희망이다. 고가·저가는 `hit_stop`·`hit_target` 판정에만 쓴다.
 */
export function returnPct(s: Signal): number | null {
  if (!isScored(s)) return null
  return ((s.horizon_close as number) / s.captured_price - 1) * 100
}

export interface RadarSummary {
  total: number
  tracking: number
  scored: number
  failed: number
  /** 채점된 신호의 평균 수익률(%). 채점된 게 없으면 null. */
  avgReturnPct: number | null
  /** ★ 진입하지 않은 신호만의 평균 — 이 카드의 핵심 숫자다. */
  avgReturnNotEntered: number | null
  /** 미진입 표본 수. 평균이 몇 건에서 나온 값인지 화면이 함께 보여야 한다. */
  notEnteredCount: number
  /** 채점된 신호 중 수익률 > 0 의 비율(%). */
  winRate: number | null
  /** 구간 저가가 손절선을 뚫은 비율(%). 판정 불가(기준선 없음)는 분모에서 빠진다. */
  hitStopRate: number | null
  /** 구간 고가가 1차 익절선에 닿은 비율(%). */
  hitTargetRate: number | null
}

const avg = (xs: number[]): number | null =>
  xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length

/** 참/거짓이 확정된 것만 세어 비율을 낸다. null(판정 불가)은 분모에서 뺀다. */
function rateOf(values: Array<boolean | null>): number | null {
  const decided = values.filter((v): v is boolean => v != null)
  if (decided.length === 0) return null
  return (decided.filter(Boolean).length / decided.length) * 100
}

export function summarize(signals: Signal[]): RadarSummary {
  const list = signals ?? []
  const scored = list.filter(isScored)
  const returns = scored.map(returnPct).filter((v): v is number => v != null)
  // ★ `entered === false` 만 미진입이다. null(판정 불가)을 여기 넣으면 산 종목이 섞인다.
  const notEntered = scored.filter((s) => s.entered === false)

  return {
    total: list.length,
    tracking: list.filter((s) => s.tracking_status === 'tracking').length,
    scored: scored.length,
    failed: list.filter((s) => s.tracking_status === 'failed').length,
    avgReturnPct: avg(returns),
    avgReturnNotEntered: avg(notEntered.map(returnPct).filter((v): v is number => v != null)),
    notEnteredCount: notEntered.length,
    winRate: returns.length === 0 ? null : (returns.filter((r) => r > 0).length / returns.length) * 100,
    hitStopRate: rateOf(scored.map((s) => s.hit_stop)),
    hitTargetRate: rateOf(scored.map((s) => s.hit_target)),
  }
}

/* ── 전략별 갈래 ───────────────────────────────────────────────
 *
 * **승률·평균은 전략마다 다르다** — 뭉쳐 놓으면 "어느 선발 규칙이 맞았나" 에 답할 수 없다
 * (T-1b 가 전략 성과에서 같은 이유로 전략 선택 줄을 붙였다).
 *
 * 묶음은 `strategyGroup.ts::groupKeyOf` 하나가 정한다(후보 CY) — **전략 키 > 국면 > 미분류**.
 * 옛날처럼 `strategy_tag` 원문으로 묶으면 지표 숫자가 종목마다 달라 종목 하나가 갈래 하나가 됐다.
 * 선택의 `tag` 자리에는 태그 원문이 아니라 **묶음 키**가 들어간다.
 */

export type SignalSelection = { kind: 'all' } | { kind: 'tag'; tag: GroupKey } | { kind: 'untagged' }

export const ALL_SIGNALS: SignalSelection = { kind: 'all' }

/** 선택을 비교·식별하는 문자열 키. 실제 묶음 키와 충돌하지 않게 접두사를 붙인다. */
export function selectionKey(sel: SignalSelection): string {
  return sel.kind === 'tag' ? `tag:${sel.tag}` : sel.kind
}

export function sameSelection(a: SignalSelection, b: SignalSelection): boolean {
  return selectionKey(a) === selectionKey(b)
}

export function matchesSelection(s: Signal, sel: SignalSelection): boolean {
  if (sel.kind === 'all') return true
  const k = groupKeyOf(s)
  if (sel.kind === 'untagged') return k === UNTAGGED
  return k === sel.tag
}

export function filterBySelection(signals: Signal[], sel: SignalSelection): Signal[] {
  return (signals ?? []).filter((s) => matchesSelection(s, sel))
}

export interface StrategyTab {
  selection: SignalSelection
  label: string
  /** 원래 이름(짧게 줄이지 않은 라벨) — 괄호 보충만 다른 전략을 title 로 가른다. */
  title: string
  /** 그 전략의 신호 수(추적 중 포함). 표본이 몇 건인지 함께 보여야 승률을 읽을 수 있다. */
  count: number
  /** 채점된 신호 수. 승률·평균의 실제 분모다. */
  scored: number
  winRate: number | null
  avgReturnNotEntered: number | null
}

/**
 * 전략 요약 표의 갈래들.
 *
 * **순서는 고정이다** — 전체 → 전략(이름순) → 국면(전략 기록 없음) → 미분류(`sortGroupKeys`).
 * 성과순으로 정렬하면 5분 폴링마다 줄이 자리를 옮겨 방금 누른 것을 다시 찾아야 한다.
 */
export function strategyTabs(signals: Signal[], strategies?: StrategyNameRow[] | null): StrategyTab[] {
  const list = signals ?? []
  const tabOf = (selection: SignalSelection, label: string, title = label): StrategyTab => {
    const rows = filterBySelection(list, selection)
    const s = summarize(rows)
    return {
      selection,
      label,
      title,
      count: rows.length,
      scored: s.scored,
      winRate: s.winRate,
      avgReturnNotEntered: s.avgReturnNotEntered,
    }
  }

  const keys = sortGroupKeys(list.map(groupKeyOf), strategies)
  return [
    tabOf(ALL_SIGNALS, '전체'),
    ...keys.map((k) =>
      k === UNTAGGED
        ? tabOf({ kind: 'untagged' }, groupLabel(k, strategies))
        : tabOf({ kind: 'tag', tag: k }, groupLabel(k, strategies), groupTitle(k, strategies)),
    ),
  ]
}

/**
 * 목록에 싣는 신호 — **추적 중은 뺀다**(2026-08-24 사용자 결정).
 *
 * 추적 중인 종목은 대개 오늘 계획에도 들어 있어 **전략 포착 종목 패널이 이미 보여준다**
 * (포착가·현재가까지). 같은 줄이 두 카드에 뜨면 화면이 같은 말을 두 번 하는 셈이라,
 * 여기서는 요약 지표의 "추적 중 N건" 으로만 남긴다.
 *
 * **채점 불가(`failed`)는 남긴다** — 왜 그 신호가 표본에서 빠졌는지 화면이 말해야 한다.
 */
export function listedSignals(signals: Signal[]): Signal[] {
  return sortSignals((signals ?? []).filter((s) => s.tracking_status !== 'tracking'))
}

/**
 * 표시 순서 — **포착일 최신순**, 같은 날이면 티커순.
 *
 * 추적 중인 것을 위로 올리지 않는다. 사용자가 보는 축은 "언제 포착했나" 이고,
 * 상태는 행 안의 배지가 말한다 — 두 축으로 정렬하면 같은 날 신호가 흩어진다.
 */
export function sortSignals(signals: Signal[]): Signal[] {
  return [...(signals ?? [])].sort((a, b) => {
    if (a.capture_date !== b.capture_date) return a.capture_date < b.capture_date ? 1 : -1
    return a.ticker.localeCompare(b.ticker)
  })
}

/* ── 목록 필터·정렬·날짜 묶음 (후보 CY §2.3) ─────────────────────
 *
 * 포착이 쌓이면 한 줄짜리 카드 더미가 읽히지 않았다. 결과로 거르고, 수익률로 줄 세우고,
 * 최신순일 때는 날짜 머리줄로 묶는다. **집계(`summarize`)는 이 필터를 타지 않는다** — 요약 숫자는
 * 고른 전략의 전체를 말하고, 필터는 목록을 좁히는 도구일 뿐이다.
 */

export type OutcomeFilter = 'all' | 'target' | 'stop' | 'notEntered'
export type SignalSort = 'recent' | 'returnDesc' | 'returnAsc'

/** 결과 필터. `hit_*`·`entered` 가 null(판정 불가)이면 해당 필터에 넣지 않는다 — 추측하지 않는다. */
export function filterByOutcome(signals: Signal[], f: OutcomeFilter): Signal[] {
  const list = signals ?? []
  if (f === 'target') return list.filter((s) => s.hit_target === true)
  if (f === 'stop') return list.filter((s) => s.hit_stop === true)
  if (f === 'notEntered') return list.filter((s) => s.entered === false)
  return list
}

/**
 * 정렬. 수익률 정렬에서 채점 불가(수익률 null)는 **맨 뒤**다 — 0% 로 접어 가운데 끼우지 않는다.
 * 같은 값이면 최신순 규칙(`sortSignals`)으로 고정한다(폴링마다 순서가 흔들리지 않게).
 */
export function sortListed(signals: Signal[], sort: SignalSort): Signal[] {
  const base = sortSignals(signals)
  if (sort === 'recent') return base
  const dir = sort === 'returnDesc' ? -1 : 1
  return base
    .map((s, i) => ({ s, i, r: returnPct(s) }))
    .sort((a, b) => {
      if (a.r == null && b.r == null) return a.i - b.i
      if (a.r == null) return 1
      if (b.r == null) return -1
      return a.r === b.r ? a.i - b.i : (a.r - b.r) * dir
    })
    .map((x) => x.s)
}

export interface DayGroup {
  date: string
  signals: Signal[]
}

/** 이미 정렬된 목록을 포착일로 잘라 묶는다(순서 보존). */
export function groupByDate(signals: Signal[]): DayGroup[] {
  const out: DayGroup[] = []
  for (const s of signals ?? []) {
    const last = out[out.length - 1]
    if (last && last.date === s.capture_date) last.signals.push(s)
    else out.push({ date: s.capture_date, signals: [s] })
  }
  return out
}
