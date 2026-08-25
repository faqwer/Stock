import { useMemo, useState } from 'react'

import type { Mapping, Strategy, UseStrategies } from '../hooks/useStrategies'
import styles from './StrategiesView.module.css'

/**
 * 전략·활성 매핑 편집 화면 (WORK-2026-08-17-stage-4-strategies §④ S3).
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
 */

interface Props {
  strategies: UseStrategies
  /**
   * 닫기 버튼의 동작. **없으면 버튼 자체를 그리지 않는다** — 후보 V 에서 이 화면이
   * `운용 원칙 · 전략 관리` 탭 안으로 들어가면서, 돌아갈 자리가 없는 자리가 생겼다.
   */
  onClose?: () => void
}

const ALLOWED_REGIME_OPTIONS = ['UPTREND', 'SIDEWAYS', 'CORRECTION'] as const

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

export default function StrategiesView({ strategies, onClose }: Props) {
  const { state, loadError, busy, actionError, lastSave, save, saveMapping } = strategies
  const [editKey, setEditKey] = useState<string | null>(null)
  const [draft, setDraft] = useState<EditDraft | null>(null)
  const [draftError, setDraftError] = useState<string | null>(null)
  const [mappingDraft, setMappingDraft] = useState<Omit<Mapping, 'id'> | null>(null)

  const strategyList = useMemo(() => {
    if (!state?.strategies) return []
    return Object.values(state.strategies)
  }, [state])

  // 매핑에 걸린 키 집합 — 카드에 "매핑됨" 배지를 붙일 때 쓴다.
  const mappedKeys = useMemo(() => {
    const set = new Set<string>()
    if (state?.mapping) {
      set.add(state.mapping.uptrend_strategy_key)
      set.add(state.mapping.sideways_strategy_key)
      set.add(state.mapping.correction_strategy_key)
    }
    return set
  }, [state])

  if (loadError) {
    return (
      <section className={styles.panel}>
        <div className={styles.head}>
          <h2 className={styles.title}>전략 관리</h2>
          {onClose && (
            <button type="button" className={styles.btn} onClick={onClose}>
              닫기
            </button>
          )}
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

  const activeMapping = mappingDraft ?? state.mapping
  const mappingDirty =
    mappingDraft !== null &&
    state.mapping !== null &&
    (mappingDraft.uptrend_strategy_key !== state.mapping.uptrend_strategy_key ||
      mappingDraft.sideways_strategy_key !== state.mapping.sideways_strategy_key ||
      mappingDraft.correction_strategy_key !== state.mapping.correction_strategy_key)

  const submitMapping = async () => {
    if (!mappingDraft) return
    const ok = await saveMapping(mappingDraft)
    if (ok) setMappingDraft(null)
  }

  const startMappingEdit = () => {
    if (!state.mapping) return
    setMappingDraft({
      uptrend_strategy_key: state.mapping.uptrend_strategy_key,
      sideways_strategy_key: state.mapping.sideways_strategy_key,
      correction_strategy_key: state.mapping.correction_strategy_key,
    })
  }

  return (
    <section className={styles.panel}>
      <div className={styles.head}>
        <div>
          <h2 className={styles.title}>전략 관리</h2>
          <p className={styles.lead}>
            국면별 매매 파라미터와 활성 매핑을 편집합니다. 값은 이 PC 의{' '}
            <code>state/strategies.json</code> · <code>state/settings.json</code> 에 저장되고, 데몬
            재기동 시 반영됩니다.
          </p>
        </div>
        {onClose && (
          <button type="button" className={styles.btn} onClick={onClose}>
            닫기
          </button>
        )}
      </div>

      {locked && <p className={styles.warn}>▲ {state.lockReason}</p>}

      {/* ── 활성 매핑 ── */}
      <section className={styles.section}>
        <div className={styles.head}>
          <h3 className={styles.sectionTitle}>활성 매핑</h3>
          <p className={styles.sectionNote}>
            국면별로 어떤 전략을 쓸지 정합니다. DOWNTREND 는 매핑이 없어 신규 진입이 자연 스킵됩니다.
          </p>
        </div>
        {!state.mapping && (
          <p className={styles.warn}>
            ▲ <code>state/settings.json</code> 이 없습니다. 데몬을 한 번 기동해 시딩을 촉발하세요.
          </p>
        )}
        {state.mapping && (
          <>
            <div className={styles.mapping}>
              {(
                [
                  ['UPTREND', 'uptrend_strategy_key'],
                  ['SIDEWAYS', 'sideways_strategy_key'],
                  ['CORRECTION', 'correction_strategy_key'],
                ] as const
              ).map(([regime, col]) => (
                <div key={col} style={{ display: 'contents' }}>
                  <span className={styles.mappingLabel}>{regime}</span>
                  <select
                    className={styles.select}
                    disabled={locked || busy || mappingDraft === null}
                    value={activeMapping ? activeMapping[col] : ''}
                    onChange={(e) => {
                      if (!mappingDraft) return
                      setMappingDraft({ ...mappingDraft, [col]: e.target.value })
                    }}
                  >
                    {strategyList.map((s) => (
                      <option key={s.strategy_key} value={s.strategy_key} disabled={!s.active}>
                        {s.display_name} ({s.strategy_key}){!s.active ? ' — 비활성' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            <div className={styles.actions}>
              {mappingDraft === null ? (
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
                    disabled={locked || busy || !mappingDirty}
                    onClick={() => void submitMapping()}
                  >
                    매핑 저장
                  </button>
                  <button
                    type="button"
                    className={styles.btn}
                    disabled={busy}
                    onClick={() => setMappingDraft(null)}
                  >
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
            시딩된 3종은 편집만 지원합니다 — 신규 추가·삭제는 이번 단계에 없습니다.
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
                  <span className={styles.summaryLabel}>최대</span>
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
                  disabled={locked || busy}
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
                ['max_positions', '최대 종목 수', '정수 · 0 이상'],
                ['position_size_pct', '종목당 비중(%)', '0 이상'],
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
