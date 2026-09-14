import { useMemo, useRef, useState } from 'react'

import type { Mapping, Strategy, UseStrategies } from '../hooks/useStrategies'
import styles from './StrategiesView.module.css'

/**
 * 전략·활성 매핑 편집 화면 (WORK-2026-08-17-stage-4-strategies §④ S3 · ④ 다전략 §10.3 확장).
 *
 * **웹은 조회만 한다**(§0 G-2) — 편집 UI 는 여기(GUI) 만 소유한다. 매직링크 세션 탈취 시
 * 파라미터 변경으로 손실이 확대될 수 있어 웹 편집은 단계 5+ 재판단 사항이다.
 *
 * **데몬 가동 중 잠금**(§⑦ `race:` 방어). 데몬은 부팅 시점에 `state/strategies.json` ·
 * `state/settings.json` 을 캐시하므로, 지금 저장해도 화면과 실동작이 갈라진다 —
 * 데몬 재기동을 유도한다. 잠금 사유는 상단 배지로 보인다.
 *
 * **`strategy_key` 는 편집 대상이 아니다.** 이미 열린 포지션이 이 키를 참조하기 때문에
 * (감사·매도 판정 앵커, §④ S2 스펙 §⑦) 이름을 바꾸면 히스토리와 라이브 포지션이 끊긴다.
 * 이름을 바꾸려면 신규 전략을 추가하고 매핑을 옮긴 뒤 옛 전략을 비활성으로 감춘다 —
 * 신규 추가는 이번 단계 UI 에서 지원하지 않는다(main 이 400 으로 거부).
 *
 * **DOWNTREND 금지**: `allowed_regimes` 편집칸에 DOWNTREND 가 들어가면 main 이 400 을 낸다
 * (§③-3 · CHECK 제약과 이중). 화면도 DOWNTREND 를 선택지에서 제외한다.
 *
 * **국면별 매핑 카드 (④ §10.3)** — 국면 하나당 **새틀라이트 전략의 우선순위 배열** + 국면 동시보유 상한
 * (`max_positions`) + 국면 노출 상한(`exposure_pct`)을 함께 편집한다. 코어(`core-monthly-factor`)는
 * ③ 이 소유하는 상수라 이 화면에서는 별도 카드로 **읽기 전용** 표시만 한다 — 새틀라이트 배열에
 * 넣으려 하면 main 이 거부한다(§10.4).
 *
 * **검증의 소유자는 main 이다.** 여기서 하는 숫자 파싱·정수 검사는 입력 편의용 힌트일 뿐이고,
 * 저장 게이트(shape·존재성·중복·범위)는 `gui/main/strategyFile.ts::validateMapping` 이 다시 잠근다.
 */

interface Props {
  strategies: UseStrategies
}

/* 후보 V 에서 `onClose` 가 사라졌다 — 이 화면은 `운용 원칙 · 전략 관리` 탭 안에 있고,
   탭에는 돌아갈 자리가 없다(전체화면 전환이 아니다). */

const ALLOWED_REGIME_OPTIONS = ['UPTREND', 'SIDEWAYS', 'CORRECTION'] as const

const CORE_STRATEGY_KEY = 'core-monthly-factor'

const REGIMES = [
  { key: 'uptrend', label: 'UPTREND' },
  { key: 'sideways', label: 'SIDEWAYS' },
  { key: 'correction', label: 'CORRECTION' },
] as const

type RegimeKey = (typeof REGIMES)[number]['key']

type EditDraft = {
  display_name: string
  max_positions: string
  position_size_pct: string
  stop_loss_pct: string
  take_profit_1_pct: string
  take_profit_2_pct: string
  trailing_stop_pct: string
  max_daily_loss_pct: string
  allow_new_entry: boolean
  allowed_regimes: string[]
  active: boolean
}

function draftFrom(s: Strategy): EditDraft {
  return {
    display_name: s.display_name,
    max_positions: String(s.max_positions),
    position_size_pct: String(s.position_size_pct),
    stop_loss_pct: String(s.stop_loss_pct),
    take_profit_1_pct: String(s.take_profit_1_pct),
    take_profit_2_pct: s.take_profit_2_pct == null ? '' : String(s.take_profit_2_pct),
    trailing_stop_pct: String(s.trailing_stop_pct),
    max_daily_loss_pct: String(s.max_daily_loss_pct),
    allow_new_entry: s.allow_new_entry,
    allowed_regimes: [...s.allowed_regimes],
    active: s.active,
  }
}

function parseDraft(base: Strategy, draft: EditDraft): { ok: true; value: Strategy } | { ok: false; error: string } {
  const num = (raw: string): number => {
    const trimmed = raw.trim()
    if (trimmed === '') return NaN
    const n = Number(trimmed)
    // NaN 은 실패 신호. 실패한 필드가 여러 개일 수 있어 라벨은 사후에 조립하지 않는다 —
    // 아래에서 하나라도 NaN 이면 "숫자 칸을 확인하세요" 안내로 접는다.
    return Number.isFinite(n) ? n : NaN
  }

  const display_name = draft.display_name.trim()
  if (!display_name) return { ok: false, error: '표시 이름을 입력하세요.' }

  const max_positions = num(draft.max_positions)
  const position_size_pct = num(draft.position_size_pct)
  const stop_loss_pct = num(draft.stop_loss_pct)
  const take_profit_1_pct = num(draft.take_profit_1_pct)
  const trailing_stop_pct = num(draft.trailing_stop_pct)
  const max_daily_loss_pct = num(draft.max_daily_loss_pct)

  const anyNaN = [
    max_positions,
    position_size_pct,
    stop_loss_pct,
    take_profit_1_pct,
    trailing_stop_pct,
    max_daily_loss_pct,
  ].some((v) => Number.isNaN(v))
  if (anyNaN) return { ok: false, error: '숫자 칸에 유효한 값을 입력하세요.' }

  let take_profit_2_pct: number | null
  const tp2Raw = draft.take_profit_2_pct.trim()
  if (tp2Raw === '') {
    take_profit_2_pct = null
  } else {
    const n = Number(tp2Raw)
    if (!Number.isFinite(n)) return { ok: false, error: '2차 익절: 숫자이거나 비워 두세요.' }
    take_profit_2_pct = n
  }

  if (draft.allowed_regimes.length === 0) {
    return { ok: false, error: '허용 국면을 최소 하나 골라야 합니다.' }
  }

  return {
    ok: true,
    value: {
      strategy_key: base.strategy_key,
      display_name,
      max_positions,
      position_size_pct,
      stop_loss_pct,
      take_profit_1_pct,
      take_profit_2_pct,
      trailing_stop_pct,
      max_daily_loss_pct,
      allow_new_entry: draft.allow_new_entry,
      allowed_regimes: draft.allowed_regimes,
      active: draft.active,
    },
  }
}

// ── 국면별 매핑 드래프트 (④ §10.2·§10.3) ──
// 숫자 필드도 문자열로 들고 있다 — 입력 중 빈 칸·중간 상태를 표현해야 하기 때문이다
// (`EditDraft` 와 같은 패턴). 최종 변환·범위 검사는 main 의 `validateMapping` 이 다시 한다.
type MappingDraft = {
  uptrend_strategy_keys: string[]
  sideways_strategy_keys: string[]
  correction_strategy_keys: string[]
  uptrend_max_positions: string
  sideways_max_positions: string
  correction_max_positions: string
  uptrend_exposure_pct: string
  sideways_exposure_pct: string
  correction_exposure_pct: string
}

/**
 * 배열 부재 방어 (④ 리뷰 반환 · 2026-09-03 · 2층).
 *
 * 시딩(`ensureLocalSeed`)이 누락 키를 채워 정상 경로를 닫지만, 손편집·백업 복원으로 shape 이
 * 깨진 `state/settings.json` 은 여전히 남을 수 있다. 그대로 순회하면 `TypeError` 이고
 * **렌더러에 ErrorBoundary 가 없어 GUI 루트가 통째로 언마운트된다** — 데몬 START 버튼이 있는
 * 유일한 경로다. 그래서 크래시 대신 빈 목록으로 떨어지고 화면이 안내 문구를 띄운다.
 */
function keysOf(m: Mapping | null, regime: RegimeKey): string[] {
  const v = m?.[`${regime}_strategy_keys`] as string[] | undefined
  return Array.isArray(v) ? v : []
}

/** 값이 빠진 수치 필드가 화면에 `undefined` 로 새지 않게 한다 (같은 방어의 표시 축). */
function numText(v: number, fallback: string): string {
  return Number.isFinite(v) ? String(v) : fallback
}

function mappingDraftFrom(m: Mapping): MappingDraft {
  return {
    uptrend_strategy_keys: [...keysOf(m, 'uptrend')],
    sideways_strategy_keys: [...keysOf(m, 'sideways')],
    correction_strategy_keys: [...keysOf(m, 'correction')],
    uptrend_max_positions: numText(m.uptrend_max_positions, ''),
    sideways_max_positions: numText(m.sideways_max_positions, ''),
    correction_max_positions: numText(m.correction_max_positions, ''),
    uptrend_exposure_pct: numText(m.uptrend_exposure_pct, ''),
    sideways_exposure_pct: numText(m.sideways_exposure_pct, ''),
    correction_exposure_pct: numText(m.correction_exposure_pct, ''),
  }
}

function parseMappingDraft(
  draft: MappingDraft,
): { ok: true; value: Omit<Mapping, 'id'> } | { ok: false; error: string } {
  const out: Record<string, unknown> = {}
  for (const { key, label } of REGIMES) {
    const keysField = `${key}_strategy_keys` as const
    const keys = draft[keysField]
    if (keys.length === 0) {
      return { ok: false, error: `${label}: 새틀라이트 전략을 최소 1개 등록하세요.` }
    }
    out[keysField] = keys

    const maxField = `${key}_max_positions` as const
    const maxRaw = draft[maxField].trim()
    const maxNum = Number(maxRaw)
    if (maxRaw === '' || !Number.isInteger(maxNum) || maxNum < 0) {
      return { ok: false, error: `${label}: 국면 동시보유 상한은 0 이상 정수여야 합니다.` }
    }
    out[maxField] = maxNum

    const expField = `${key}_exposure_pct` as const
    const expRaw = draft[expField].trim()
    const expNum = Number(expRaw)
    if (expRaw === '' || !Number.isInteger(expNum) || expNum < 0 || expNum > 100) {
      return { ok: false, error: `${label}: 노출 상한(%)은 0~100 정수여야 합니다.` }
    }
    out[expField] = expNum
  }
  return { ok: true, value: out as Omit<Mapping, 'id'> }
}

/**
 * 실효 부등식 경고 (④ 9회차 P2). 목록 앞쪽 전략들의 정원 합이 국면 동시보유 상한에 먼저 도달하면
 * 그 뒤 전략은 후보를 배정받아도 전부 잘린다 — 저장을 막지는 않고 카드에 알리기만 한다.
 */
function capWarning(
  keys: string[],
  strategyMap: Record<string, Strategy> | null,
  regimeCap: number,
): { sum: number; cap: number; cutAfter: number } | null {
  if (keys.length < 2 || !strategyMap || !Number.isFinite(regimeCap)) return null
  let cum = 0
  for (let i = 0; i < keys.length - 1; i++) {
    const sp = strategyMap[keys[i]]
    cum += sp ? sp.max_positions : 0
    if (cum >= regimeCap) {
      return { sum: cum, cap: regimeCap, cutAfter: i + 1 }
    }
  }
  return null
}

export default function StrategiesView({ strategies }: Props) {
  const { state, loadError, busy, actionError, lastSave, save, saveMapping } = strategies
  const [editKey, setEditKey] = useState<string | null>(null)
  const [draft, setDraft] = useState<EditDraft | null>(null)
  const [draftError, setDraftError] = useState<string | null>(null)
  const [mappingDraft, setMappingDraft] = useState<MappingDraft | null>(null)
  const [mappingError, setMappingError] = useState<string | null>(null)
  const [addSelect, setAddSelect] = useState<Record<RegimeKey, string>>({
    uptrend: '',
    sideways: '',
    correction: '',
  })
  const dragRef = useRef<{ regime: RegimeKey; index: number } | null>(null)

  const strategyList = useMemo(() => {
    if (!state?.strategies) return []
    return Object.values(state.strategies)
  }, [state])

  /**
   * 설치와 함께 심어지는 전략 키 집합. **원천은 `scripts/seed-strategies.mjs::STRATEGIES`
   * 하나**이고 main 이 읽어 넘긴다 — ⛔ 여기에 키를 하드코딩하지 마라(전략이 늘 때마다
   * 조용히 갈라진다). `null` 이면 목록을 못 읽은 것이고 배지를 숨긴다.
   */
  const builtinSet = useMemo(
    () => (state?.builtinKeys ? new Set(state.builtinKeys) : null),
    [state],
  )

  // 매핑에 걸린 새틀라이트 키 집합 — 카드에 "매핑됨" 배지를 붙일 때 쓴다.
  const mappedKeys = useMemo(() => {
    const set = new Set<string>()
    for (const { key } of REGIMES) {
      for (const k of keysOf(state?.mapping ?? null, key)) set.add(k)
    }
    return set
  }, [state])

  const coreStrategy = state?.strategies?.[CORE_STRATEGY_KEY] ?? null

  if (loadError) {
    return (
      <section className={styles.panel}>
        <div className={styles.head}>
          <h2 className={styles.title}>전략 관리</h2>
        </div>
        <p className={styles.alert}>{loadError}</p>
      </section>
    )
  }
  if (!state) {
    return (
      <section className={styles.panel}>
        <p className={styles.sectionNote}>전략을 읽는 중…</p>
      </section>
    )
  }

  const locked = state.locked

  // 배열이 빠진 국면 — 시딩 보강이 정상 경로를 닫지만 손편집 파일은 남는다(위 keysOf 주석).
  const brokenRegimes = REGIMES.filter(
    ({ key }) => state.mapping && !Array.isArray(state.mapping[`${key}_strategy_keys`]),
  ).map(({ label }) => label)

  // 배열은 있지만 원소가 0개인 국면 (§9.3 규칙 10) — `ensureLocalSeed` 가 삭제된 전략 키
  // (⑤ S6 이 지운 옛 기본 전략 3종 등)를 제거만 하고 채우지 않아 생긴다. brokenRegimes 와 달리
  // **데몬을 재기동해도 채워지지 않는다** — 사용자가 직접 전략을 골라 저장해야 복귀한다.
  // 두 집합은 판정 조건이 서로 배타적이라(형식 깨짐 vs 형식은 온전하고 빈 배열) 겹치지 않는다.
  const emptyRegimes = REGIMES.filter(({ key }) => {
    const v = state.mapping?.[`${key}_strategy_keys`]
    return Array.isArray(v) && v.length === 0
  }).map(({ label }) => label)

  const openEdit = (key: string) => {
    const s = state.strategies?.[key]
    if (!s) return
    setEditKey(key)
    setDraft(draftFrom(s))
    setDraftError(null)
  }
  const closeEdit = () => {
    setEditKey(null)
    setDraft(null)
    setDraftError(null)
  }

  const submitEdit = async () => {
    if (!editKey || !draft) return
    const base = state.strategies?.[editKey]
    if (!base) return
    const parsed = parseDraft(base, draft)
    if (!parsed.ok) {
      setDraftError(parsed.error)
      return
    }
    const ok = await save(parsed.value)
    if (ok) closeEdit()
  }

  const editingMapping = mappingDraft !== null

  const startMappingEdit = () => {
    if (!state.mapping) return
    setMappingDraft(mappingDraftFrom(state.mapping))
    setMappingError(null)
    setAddSelect({ uptrend: '', sideways: '', correction: '' })
  }

  const cancelMappingEdit = () => {
    setMappingDraft(null)
    setMappingError(null)
  }

  const submitMapping = async () => {
    if (!mappingDraft) return
    const parsed = parseMappingDraft(mappingDraft)
    if (!parsed.ok) {
      setMappingError(parsed.error)
      return
    }
    setMappingError(null)
    const ok = await saveMapping(parsed.value)
    if (ok) setMappingDraft(null)
  }

  const updateRegimeDraft = (patch: Partial<MappingDraft>) => {
    setMappingDraft((prev) => (prev ? { ...prev, ...patch } : prev))
  }

  const addSatellite = (regime: RegimeKey) => {
    const picked = addSelect[regime]
    if (!picked || !mappingDraft) return
    const field = `${regime}_strategy_keys` as const
    if (mappingDraft[field].includes(picked)) return
    updateRegimeDraft({ [field]: [...mappingDraft[field], picked] } as Partial<MappingDraft>)
    setAddSelect((prev) => ({ ...prev, [regime]: '' }))
  }

  const removeSatellite = (regime: RegimeKey, key: string) => {
    if (!mappingDraft) return
    const field = `${regime}_strategy_keys` as const
    updateRegimeDraft({
      [field]: mappingDraft[field].filter((k) => k !== key),
    } as Partial<MappingDraft>)
  }

  const reorderSatellite = (regime: RegimeKey, from: number, to: number) => {
    if (!mappingDraft || from === to) return
    const field = `${regime}_strategy_keys` as const
    const next = [...mappingDraft[field]]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    updateRegimeDraft({ [field]: next } as Partial<MappingDraft>)
  }

  return (
    <section className={styles.panel}>
      <div className={styles.head}>
        <div>
          <h2 className={styles.title}>전략 관리</h2>
          <p className={styles.lead}>
            국면별 매매 파라미터와 새틀라이트 활성 매핑을 편집합니다. 값은 이 PC 의{' '}
            <code>state/strategies.json</code> · <code>state/settings.json</code> 에 저장되고, 데몬
            재기동 시 반영됩니다.
          </p>
        </div>
      </div>

      {locked && <p className={styles.warn}>▲ {state.lockReason}</p>}

      {/* ── 코어 전략 (읽기 전용) ── */}
      <section className={styles.section}>
        <div className={styles.head}>
          <h3 className={styles.sectionTitle}>코어 전략</h3>
          <p className={styles.sectionNote}>
            모든 국면(UPTREND · SIDEWAYS · CORRECTION) 공통으로 편성되는 월간 팩터 코어입니다. 이
            화면에서 편집할 수 없습니다 — 새틀라이트 배열에 추가해도 저장 시 거부됩니다.
          </p>
        </div>
        {!coreStrategy && (
          <p className={styles.sectionNote}>
            <code>{CORE_STRATEGY_KEY}</code> 가 아직 시딩되지 않았습니다. 데몬을 한 번 기동하세요.
          </p>
        )}
        {coreStrategy && (
          <div className={`${styles.card} ${styles.coreCard}`}>
            <div className={styles.cardHead}>
              <div>
                <h4 className={styles.cardTitle}>
                  {coreStrategy.display_name}
                  <span className={styles.cardKey}>{coreStrategy.strategy_key}</span>
                </h4>
              </div>
              <div className={styles.badgeRow}>
                <span className={`${styles.badge} ${styles.badgeCore}`}>③ 월간 팩터 코어 · GUI 편집 대상 아님</span>
              </div>
            </div>
            <div className={styles.summary}>
              <span className={styles.summaryItem}>
                <span className={styles.summaryLabel}>정원</span>
                {coreStrategy.max_positions}종
              </span>
              <span className={styles.summaryItem}>
                <span className={styles.summaryLabel}>비중</span>
                {coreStrategy.position_size_pct}%
              </span>
              <span className={styles.summaryItem}>
                <span className={styles.summaryLabel}>손절</span>
                {coreStrategy.stop_loss_pct}%
              </span>
              <span className={styles.summaryItem}>
                <span className={styles.summaryLabel}>1익절</span>
                {coreStrategy.take_profit_1_pct}%
              </span>
              <span className={styles.summaryItem}>
                <span className={styles.summaryLabel}>2익절</span>
                {coreStrategy.take_profit_2_pct == null ? '—' : `${coreStrategy.take_profit_2_pct}%`}
              </span>
              <span className={styles.summaryItem}>
                <span className={styles.summaryLabel}>트레일</span>
                {coreStrategy.trailing_stop_pct}%
              </span>
            </div>
          </div>
        )}
      </section>

      {/* ── 국면별 새틀라이트 매핑 ── */}
      <section className={styles.section}>
        <div className={styles.head}>
          <h3 className={styles.sectionTitle}>국면별 새틀라이트 매핑</h3>
          <p className={styles.sectionNote}>
            국면마다 활성 새틀라이트 전략의 우선순위 배열 · 국면 동시보유 상한 · 노출 상한(%)을 정합니다.
            DOWNTREND 는 매핑이 없어 신규 진입이 자연 스킵됩니다. 목록 순서가 후보 배정 우선순위입니다
            — 위쪽 전략이 정원을 먼저 채웁니다.
          </p>
        </div>

        {!state.mapping && (
          <p className={styles.warn}>
            ▲ <code>state/settings.json</code> 이 없습니다. 데몬을 한 번 기동해 시딩을 촉발하세요.
          </p>
        )}

        {brokenRegimes.length > 0 && (
          <p className={styles.warn}>
            ▲ <code>state/settings.json</code> 에 {brokenRegimes.join(' · ')} 의 전략 목록이
            없거나 형식이 깨졌습니다 — 빈 목록으로 표시합니다. 데몬을 한 번 기동하면 누락 키가
            채워집니다(기존 값은 보존). 그 국면은 지금 신규 진입이 나가지 않습니다.
          </p>
        )}

        {emptyRegimes.length > 0 && (
          <p className={styles.warn}>
            ▲ {emptyRegimes.join(' · ')} 의 전략 목록이 비어 있습니다 — 아래에서 전략을 선택해
            저장하세요. 선택 전까지 그 국면의 신규 진입이 멈춥니다. <strong>데몬을 다시 기동해도
            채워지지 않습니다</strong> — 삭제된 전략(예: 폐기된 <code>default-*</code>)이 참조에서
            빠졌을 뿐, 자동으로 다른 전략이 채워지지 않기 때문입니다.
          </p>
        )}

        {state.mapping && (
          <>
            <div className={styles.regimeGrid}>
              {REGIMES.map(({ key: regime, label }) => {
                const keysField = `${regime}_strategy_keys` as const
                const maxField = `${regime}_max_positions` as const
                const expField = `${regime}_exposure_pct` as const

                const savedKeys = keysOf(state.mapping, regime)
                const draftKeys = mappingDraft ? mappingDraft[keysField] : savedKeys
                const capRaw = editingMapping
                  ? Number(mappingDraft![maxField])
                  : state.mapping![maxField]
                const warn = capWarning(draftKeys, state.strategies, capRaw)

                const eligible = strategyList.filter(
                  (s) =>
                    s.strategy_key !== CORE_STRATEGY_KEY &&
                    s.allowed_regimes.includes(label) &&
                    s.active !== false &&
                    !draftKeys.includes(s.strategy_key),
                )

                return (
                  <div key={regime} className={styles.regimeCard}>
                    <div className={styles.regimeCardHead}>
                      <span className={styles.regimeLabel}>{label}</span>
                    </div>

                    <ol className={styles.priorityList}>
                      {draftKeys.length === 0 && (
                        <li className={styles.priorityEmpty}>등록된 새틀라이트 전략이 없습니다.</li>
                      )}
                      {draftKeys.map((k, idx) => {
                        const s = state.strategies?.[k]
                        return (
                          <li
                            key={k}
                            className={styles.priorityRow}
                            draggable={editingMapping}
                            onDragStart={() => {
                              dragRef.current = { regime, index: idx }
                            }}
                            onDragOver={(e) => {
                              if (editingMapping) e.preventDefault()
                            }}
                            onDrop={(e) => {
                              e.preventDefault()
                              const from = dragRef.current
                              if (!from || from.regime !== regime) return
                              reorderSatellite(regime, from.index, idx)
                              dragRef.current = null
                            }}
                          >
                            {editingMapping && <span className={styles.dragHandle}>⠿</span>}
                            <span className={styles.priorityRank}>{idx + 1}</span>
                            <span className={styles.priorityName}>
                              {s ? s.display_name : k}
                              <span className={styles.cardKey}>{k}</span>
                            </span>
                            {editingMapping && (
                              <button
                                type="button"
                                className={`${styles.btn} ${styles.btnSmall}`}
                                disabled={busy}
                                onClick={() => removeSatellite(regime, k)}
                              >
                                삭제
                              </button>
                            )}
                          </li>
                        )
                      })}
                    </ol>

                    {editingMapping && (
                      <div className={styles.addRow}>
                        <select
                          className={styles.select}
                          disabled={busy || eligible.length === 0}
                          value={addSelect[regime]}
                          onChange={(e) => setAddSelect((prev) => ({ ...prev, [regime]: e.target.value }))}
                        >
                          <option value="">
                            {eligible.length === 0 ? '추가할 전략 없음' : '전략 선택…'}
                          </option>
                          {eligible.map((s) => (
                            <option key={s.strategy_key} value={s.strategy_key}>
                              {s.display_name} ({s.strategy_key})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className={`${styles.btn} ${styles.btnSmall}`}
                          disabled={busy || !addSelect[regime]}
                          onClick={() => addSatellite(regime)}
                        >
                          추가
                        </button>
                      </div>
                    )}

                    <div className={styles.field}>
                      <label className={styles.label} htmlFor={`cap-${regime}`}>
                        국면 동시보유 상한(종목 수)
                      </label>
                      {editingMapping ? (
                        <input
                          id={`cap-${regime}`}
                          className={styles.input}
                          type="text"
                          inputMode="numeric"
                          value={mappingDraft![maxField]}
                          onChange={(e) => updateRegimeDraft({ [maxField]: e.target.value } as Partial<MappingDraft>)}
                        />
                      ) : (
                        <span className={styles.readValue}>
                          {numText(state.mapping![maxField], '—')}종
                        </span>
                      )}
                    </div>

                    <div className={styles.field}>
                      <label className={styles.label} htmlFor={`exp-${regime}`}>
                        노출 상한(%)
                      </label>
                      {editingMapping ? (
                        <input
                          id={`exp-${regime}`}
                          className={styles.input}
                          type="text"
                          inputMode="numeric"
                          value={mappingDraft![expField]}
                          onChange={(e) => updateRegimeDraft({ [expField]: e.target.value } as Partial<MappingDraft>)}
                        />
                      ) : (
                        <span className={styles.readValue}>
                          {numText(state.mapping![expField], '—')}%
                        </span>
                      )}
                      <p className={styles.hint}>0~100 정수만 허용됩니다.</p>
                    </div>

                    {warn && (
                      <p className={styles.warn}>
                        ⚠️ 앞선 전략의 정원 합({warn.sum})이 국면 동시보유 상한({warn.cap}) 이상입니다 —{' '}
                        <strong>{warn.cutAfter}번째 이후 전략은 후보를 배정받아도 전부 잘립니다.</strong>{' '}
                        각 전략의 정원을 줄이거나 국면 동시보유 상한을 늘리세요.
                      </p>
                    )}
                  </div>
                )
              })}
            </div>

            {mappingError && <p className={styles.alert}>{mappingError}</p>}

            <div className={styles.actions}>
              {!editingMapping ? (
                <button
                  type="button"
                  className={styles.btn}
                  disabled={locked || busy}
                  onClick={startMappingEdit}
                >
                  매핑 편집
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnPrimary}`}
                    disabled={locked || busy}
                    onClick={() => void submitMapping()}
                  >
                    매핑 저장
                  </button>
                  <button type="button" className={styles.btn} disabled={busy} onClick={cancelMappingEdit}>
                    취소
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </section>

      {/* ── 전략 목록 ── */}
      <section className={styles.section}>
        <div className={styles.head}>
          <h3 className={styles.sectionTitle}>전략 목록</h3>
          <p className={styles.sectionNote}>
            시딩된 전략은 편집만 지원합니다 — 신규 추가·삭제는 이번 단계에 없습니다.
          </p>
        </div>
        {strategyList.length === 0 && (
          <p className={styles.warn}>
            ▲ <code>state/strategies.json</code> 이 없거나 비어 있습니다. 데몬을 한 번 기동해
            시딩을 촉발하세요.
          </p>
        )}
        <div className={styles.list}>
          {strategyList.map((s) => (
            <div key={s.strategy_key} className={styles.card}>
              <div className={styles.cardHead}>
                <div>
                  <h4 className={styles.cardTitle}>
                    {s.display_name}
                    <span className={styles.cardKey}>{s.strategy_key}</span>
                  </h4>
                </div>
                <div className={styles.badgeRow}>
                  {mappedKeys.has(s.strategy_key) && (
                    <span className={`${styles.badge} ${styles.badgeMapped}`}>매핑됨</span>
                  )}
                  {s.strategy_key === CORE_STRATEGY_KEY && (
                    <span className={`${styles.badge} ${styles.badgeCore}`}>코어</span>
                  )}
                  {/* 출처 배지 — `builtinKeys` 가 null 이면(목록을 못 읽음) 아예 숨긴다.
                      모르는 것을 "사용자 정의" 로 단정하면 거짓 표시가 된다. */}
                  {builtinSet !== null &&
                    (builtinSet.has(s.strategy_key) ? (
                      <span className={`${styles.badge} ${styles.badgeBuiltin}`}>기본 제공</span>
                    ) : (
                      <span className={`${styles.badge} ${styles.badgeCustom}`}>사용자 정의</span>
                    ))}
                  <span
                    className={`${styles.badge} ${s.active ? styles.badgeActive : styles.badgeInactive}`}
                  >
                    {s.active ? '활성' : '비활성'}
                  </span>
                  {!s.allow_new_entry && (
                    <span className={`${styles.badge} ${styles.badgeEntryOff}`}>진입 잠금</span>
                  )}
                </div>
              </div>
              <div className={styles.summary}>
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>국면</span>
                  {s.allowed_regimes.join(' · ')}
                </span>
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>정원</span>
                  {s.max_positions}종
                </span>
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>비중</span>
                  {s.position_size_pct}%
                </span>
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>손절</span>
                  {s.stop_loss_pct}%
                </span>
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>1익절</span>
                  {s.take_profit_1_pct}%
                </span>
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>2익절</span>
                  {s.take_profit_2_pct == null ? '—' : `${s.take_profit_2_pct}%`}
                </span>
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>트레일</span>
                  {s.trailing_stop_pct}%
                </span>
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>일한도</span>
                  {s.max_daily_loss_pct}%
                </span>
              </div>
              <div className={styles.cardActions}>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnSmall}`}
                  disabled={locked || busy || s.strategy_key === CORE_STRATEGY_KEY}
                  onClick={() => openEdit(s.strategy_key)}
                >
                  편집
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {actionError && <p className={styles.alert}>{actionError}</p>}
      {lastSave && (
        <p className={styles.ok}>
          ● 저장했습니다 — {lastSave.saved}. 데몬을 재기동해야 새 값으로 매매합니다.
        </p>
      )}

      {/* ── 편집 다이얼로그 ── */}
      {editKey && draft && (
        <div className={styles.modalBackdrop} role="dialog" aria-modal="true">
          <div className={styles.modal}>
            <div className={styles.modalHead}>
              <h3 className={styles.title}>
                {state.strategies?.[editKey]?.display_name}{' '}
                <span className={styles.cardKey}>{editKey}</span>
              </h3>
              <button type="button" className={styles.btn} onClick={closeEdit} disabled={busy}>
                취소
              </button>
            </div>
            <p className={styles.sectionNote}>
              <code>strategy_key</code> 는 이미 열린 포지션이 참조하므로 편집할 수 없습니다. 이름을
              바꾸려면 (이번 단계 미제공) 신규 전략을 만들고 매핑을 옮겨야 합니다.
            </p>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="s-display">
                표시 이름
              </label>
              <input
                id="s-display"
                className={styles.input}
                type="text"
                value={draft.display_name}
                onChange={(e) => setDraft({ ...draft, display_name: e.target.value })}
              />
            </div>

            {(
              [
                ['max_positions', '전략 정원(종목 수)', '정수 · 0 이상'],
                // 상한 20 은 `gui/main/strategyFile.ts::MAX_POSITION_SIZE_PCT` 가 소유한다 —
                // 여기는 표시 문구다(범위 판정은 main 이 한다 · 후보 AC · `G-AC2` 가 일치를 잰다).
                ['position_size_pct', '종목당 비중(%)', '0 이상 20 이하'],
                ['stop_loss_pct', '손절(%)', '음수 (예: -4)'],
                ['take_profit_1_pct', '1차 익절(%)', '양수 (예: 6)'],
                ['take_profit_2_pct', '2차 익절(%)', '양수 또는 비움'],
                ['trailing_stop_pct', '트레일링(%)', '양수'],
                ['max_daily_loss_pct', '일일 손실 한도(%)', '음수 (예: -5)'],
              ] as const
            ).map(([key, label, hint]) => (
              <div className={styles.field} key={key}>
                <label className={styles.label} htmlFor={`s-${key}`}>
                  {label}
                </label>
                <input
                  id={`s-${key}`}
                  className={styles.input}
                  type="text"
                  inputMode="decimal"
                  value={draft[key]}
                  onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                />
                <p className={styles.hint}>{hint}</p>
              </div>
            ))}

            <div className={styles.field}>
              <span className={styles.label}>허용 국면</span>
              <div className={styles.badgeRow}>
                {ALLOWED_REGIME_OPTIONS.map((regime) => {
                  const on = draft.allowed_regimes.includes(regime)
                  return (
                    <label key={regime} className={styles.checkbox}>
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? [...draft.allowed_regimes, regime]
                            : draft.allowed_regimes.filter((r) => r !== regime)
                          setDraft({ ...draft, allowed_regimes: next })
                        }}
                      />
                      {regime}
                    </label>
                  )
                })}
              </div>
              <p className={styles.hint}>
                DOWNTREND 는 선택할 수 없습니다 — 하락장에서는 신규 진입이 금지됩니다(§③-3).
              </p>
            </div>

            <div className={styles.field}>
              <span className={styles.label}>플래그</span>
              <div className={styles.badgeRow}>
                <label className={styles.checkbox}>
                  <input
                    type="checkbox"
                    checked={draft.allow_new_entry}
                    onChange={(e) => setDraft({ ...draft, allow_new_entry: e.target.checked })}
                  />
                  신규 진입 허용 (allow_new_entry)
                </label>
                <label className={styles.checkbox}>
                  <input
                    type="checkbox"
                    checked={draft.active}
                    onChange={(e) => setDraft({ ...draft, active: e.target.checked })}
                  />
                  활성 (active)
                </label>
              </div>
            </div>

            {draftError && <p className={styles.alert}>{draftError}</p>}
            <div className={styles.actions}>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnPrimary}`}
                disabled={locked || busy}
                onClick={() => void submitEdit()}
              >
                저장
              </button>
              <button type="button" className={styles.btn} onClick={closeEdit} disabled={busy}>
                취소
              </button>
              {busy && <span className={styles.sectionNote}>처리 중…</span>}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
