import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import type { Capital, CapitalVerdict, CommissionVerdict, Mapping, Strategy, UseStrategies } from '../hooks/useStrategies'
import Dial from '../shared/components/Dial'
import {
  DOWNTREND_EXCEPTION_DAILY_LOSS_PCT,
  DOWNTREND_EXCEPTION_EXPOSURE_PCT,
  DOWNTREND_EXCEPTION_MAX_POSITIONS,
  LEADER_L1_KEY,
  LEADER_L1_STOP_TEXT,
  LEADER_L1_TP_TEXT,
  LEADER_L1_TRAIL_TEXT,
  fixedLineTexts,
} from '../shared/lib/operatingRules'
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
 * (§③-3 · CHECK 제약과 이중). 화면도 DOWNTREND 를 선택지에서 제외한다. **예외는 하락장 매핑의 전용 전략**
 * (`CN` R11) — 그 행은 허용 국면이 `DOWNTREND` 고정 표시이고 체크박스가 없다(저장 경계는 main 이 키로
 * 한정한다 · 렌더러는 키를 모른다: `allowed_regimes` 에 DOWNTREND 가 든 행 = 그 전략).
 * 국면별 매핑 선택기(`REGIMES` 는 3국면)는 `allowed_regimes.includes(국면)` 으로 거르므로 이 행은 **절대 제시되지 않는다**.
 * 하락장은 `REGIMES` 밖의 **별도 하락장 카드**(`CN-4`)가 소유한다 — 켜기·끄기의 원천은 매핑 배열이고 행의 `active` 는 거울이다.
 *
 * **국면별 매핑 카드 (④ §10.3)** — 국면 하나당 **단기 매매 전략의 우선순위 배열** + 국면 동시보유 상한
 * (`max_positions`) + 국면 노출 상한(`exposure_pct`)을 함께 편집한다. 월간 보유(`core-monthly-factor`)는
 * ③ 이 소유하는 상수라 이 화면에서는 별도 카드로 **읽기 전용** 표시만 한다 — 단기 매매 배열에
 * 넣으려 하면 main 이 거부한다(§10.4).
 *
 * **검증의 소유자는 main 이다.** 여기서 하는 숫자 파싱·정수 검사는 입력 편의용 힌트일 뿐이고,
 * 저장 게이트(shape·존재성·중복·범위)는 `gui/main/strategyFile.ts::validateMapping` 이 다시 잠근다.
 */

interface Props {
  strategies: UseStrategies
}

/* 후보 V 에서 `onClose` 가 사라졌다 — 이 화면은 `전략 관리` 탭(CH)이고,
   탭에는 돌아갈 자리가 없다(전체화면 전환이 아니다). */

const ALLOWED_REGIME_OPTIONS = ['UPTREND', 'SIDEWAYS', 'CORRECTION'] as const

const CORE_STRATEGY_KEY = 'core-monthly-factor'

/** DN-8 — 주도주 L1 편집기에서 숨기는 필드(판정에 쓰이지 않는 자리표시 % 4값). */
const L1_HIDDEN_FIELDS: readonly string[] = ['stop_loss_pct', 'take_profit_1_pct', 'take_profit_2_pct', 'trailing_stop_pct']

// ── 하락장 매핑 어긋남 경고 문구 (`CN-4` R12-4 · G-CN17 이 값을 잰다) ──
const DT_MISMATCH_TEXT = '하락장 매핑과 사용 여부가 어긋납니다 — 저장하면 맞춰집니다(지금은 꺼짐으로 동작)'
const DT_MISMATCH_OLD_BUILD_TEXT = '다른 PC·설치본이 옛 빌드면 켜져 있을 수 있습니다'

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
  /** 하락장 매핑 (`CN-4`). `null` = 저장된 설정에 키가 없다 → 카드 잠금 · 저장 페이로드에서 생략(R8-1). */
  downtrend_strategy_keys: string[] | null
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
    downtrend_strategy_keys: Array.isArray(m.downtrend_strategy_keys) ? [...m.downtrend_strategy_keys] : null,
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
      return { ok: false, error: `${label}: 단기 매매 전략을 최소 1개 등록하세요.` }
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
  // 하락장 칸 — 빈 목록 허용(= 꺼짐 · 정상). 잠겨 있으면(null) 페이로드에 싣지 않는다(main 이 파일 상태를 보존).
  if (draft.downtrend_strategy_keys !== null) out.downtrend_strategy_keys = draft.downtrend_strategy_keys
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

// ── 자금 배분 (후보 BY R7) ──
// ⛔ 검증 산식 사본을 두지 않는다 — 빨강·저장 거부는 main 의 `validateCapital`(IPC) 결과로만 정한다(R5-5).
const CAPITAL_SAVED_TEXT = '저장했습니다 — 다음 장전 편성(2단계)과 다음 데몬 기동부터 쓰입니다.'

type CapitalDraft = { core: string; max: string }

/** 파일 원값(타입 미보장)을 입력칸 원문으로. */
function rawText(v: unknown): string {
  if (v === undefined || v === null) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

/** 입력칸 원문 → 검증 IPC payload. 비어 있으면 null 을 보내 main 이 SHAPE/MAX_RANGE 로 판정하게 한다. */
function capitalPayload(core: string, max: string) {
  const c = core === '' ? null : Number(core)
  return {
    core_pct: c,
    satellite_pct: c === null ? null : 100 - c,
    core_max_positions: max === '' ? null : Number(max),
  }
}

export default function StrategiesView({ strategies }: Props) {
  const {
    state,
    loadError,
    busy,
    actionError,
    lastSave,
    save,
    saveMapping,
    saveCapital,
    validateCapital,
    saveCommission,
    validateCommission,
  } = strategies
  const [editKey, setEditKey] = useState<string | null>(null)
  const [draft, setDraft] = useState<EditDraft | null>(null)
  const [draftError, setDraftError] = useState<string | null>(null)
  const [mappingDraft, setMappingDraft] = useState<MappingDraft | null>(null)
  const [mappingError, setMappingError] = useState<string | null>(null)
  const [dtSelect, setDtSelect] = useState('')
  const [addSelect, setAddSelect] = useState<Record<RegimeKey, string>>({
    uptrend: '',
    sideways: '',
    correction: '',
  })
  const dragRef = useRef<{ regime: RegimeKey; index: number } | null>(null)

  // 자금 배분 — draft 가 null 이면 파일 값을 그대로 보여 준다(열기만 해서는 값이 바뀌지 않는다 · R7-5).
  const [capDraft, setCapDraft] = useState<CapitalDraft | null>(null)
  const [capVerdict, setCapVerdict] = useState<CapitalVerdict | null>(null)
  const [capAttempted, setCapAttempted] = useState(false)
  const [capSaved, setCapSaved] = useState(false)
  const capSeq = useRef(0)

  // 입력이 바뀔 때마다 main 에 검증을 묻는다(응답 순서가 뒤바뀌면 옛 응답을 버린다).
  useEffect(() => {
    if (!capDraft) {
      setCapVerdict(null)
      return
    }
    const seq = ++capSeq.current
    void validateCapital(capitalPayload(capDraft.core, capDraft.max)).then((v) => {
      if (seq === capSeq.current) setCapVerdict(v)
    })
  }, [capDraft, validateCapital])

  // 거래 비용(후보 CK · 표시 전용) — draft 가 null 이면 파일 원문을 그대로 보인다(손상값을 기본값으로 바꿔 보이지 않는다).
  const [comDraft, setComDraft] = useState<string | null>(null)
  const [comVerdict, setComVerdict] = useState<CommissionVerdict | null>(null)
  const [comAttempted, setComAttempted] = useState(false)
  const [comSaved, setComSaved] = useState(false)
  const comSeq = useRef(0)

  useEffect(() => {
    if (comDraft === null) {
      setComVerdict(null)
      return
    }
    const seq = ++comSeq.current
    void validateCommission(comDraft).then((v) => {
      if (seq === comSeq.current) setComVerdict(v)
    })
  }, [comDraft, validateCommission])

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

  // 매핑에 걸린 단기 매매 키 집합 — 카드에 "매핑됨" 배지를 붙일 때 쓴다.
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

  // ── 자금 배분 파생값 ──
  const capital = state.capital
  const coreText = capDraft
    ? capDraft.core
    : capital.unset
      ? '0'
      : capital.display
        ? String(capital.display.corePct)
        : rawText(capital.raw.core_pct)
  const maxText = capDraft
    ? capDraft.max
    : capital.raw.core_max_positions == null
      ? String(capital.limit)
      : rawText(capital.raw.core_max_positions)
  const satText = capDraft
    ? coreText === '' || !Number.isFinite(Number(coreText))
      ? ''
      : String(100 - Number(coreText))
    : capital.unset
      ? '100'
      : capital.display
        ? String(capital.display.satellitePct)
        : rawText(capital.raw.satellite_pct)
  // 다이얼: 정수가 아니면 빈 원(0/0) — 합이 100 이 아니면 있는 그대로 그린다.
  const dialCore = capDraft ? Number(coreText || 0) : capital.display ? capital.display.corePct : 0
  const dialSat = capDraft ? 100 - dialCore : capital.display ? capital.display.satellitePct : 0
  // 판정: 조작 전엔 파일 판독(verdict), 조작 후엔 검증 IPC 결과. IPC 가 실패하면(null) 빨강으로 단정하지 않는다.
  const capVerdictNow: { ok: boolean; code?: string; error?: string } = capDraft
    ? (capVerdict ?? { ok: true })
    : capital.verdict
  const coreRed = !capVerdictNow.ok && ['SHAPE', 'SUM', 'PER_NAME_CAP'].includes(capVerdictNow.code ?? '')
  const maxRed = !capVerdictNow.ok && ['MAX_RANGE', 'PER_NAME_CAP'].includes(capVerdictNow.code ?? '')
  // 거부 사유가 있으면 버튼을 미리 막는다(최종 거부는 main 저장 경로가 한 번 더 한다).
  const capSaveBlocked = !capVerdictNow.ok

  // 월간 보유 카드 (후보 CF) — 정원·비중은 전략 행의 자리표시값(0)이 아니라 **저장된** 자금 배분에서 온다.
  // ⛔ 드래프트를 쓰지 마라 — 저장 전 입력이 카드에 번지면 매매 중인 값처럼 보인다.
  // 부재 상한은 `capital.limit` 승계(main `capitalState` 와 같은 규약). 1~limit 밖은 엔진이 손상으로 보고
  // 코어를 편성하지 않는다(`build-plan` 종목당 예산 null) — 원문을 `손상` 표기로 보이고 비중은 '—'.
  const fileCoreMax = capital.raw.core_max_positions ?? capital.limit
  const coreMaxN =
    typeof fileCoreMax === 'number' && Number.isInteger(fileCoreMax) && fileCoreMax >= 1 && fileCoreMax <= capital.limit
      ? fileCoreMax
      : null
  const coreMaxText = coreMaxN === null ? `손상 ${JSON.stringify(fileCoreMax)}` : `${coreMaxN}종`
  // 비중은 엔진 `engine/state.mjs::capitalPcts` 술어를 따른다 — 두 값이 0~100 정수이고 합 ≤ 100 이 아니면
  // 엔진은 미설정 모드(코어 0%)다. ⛔ `capital.display` 로 거르지 마라(정수인지만 본다 · 합 110 을 통과시킨다).
  const fileCorePct = capital.raw.core_pct
  const fileSatPct = capital.raw.satellite_pct
  const pctOk = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100
  const coreUnsetMode = !(pctOk(fileCorePct) && pctOk(fileSatPct) && fileCorePct + fileSatPct <= 100)
  // DN-3 — 시총가중 · 종목당 상한 = 월간 보유 비중 × 20%(엔진 `engine/coreIndex.mjs::CORE_WEIGHT_CAP`) · 소수 1자리 내림.
  //   정수 연산으로 먼저 10배해 부동소수 오차를 피한다(× 0.2 = × 2 ÷ 10).
  const corePerNameText =
    coreMaxN === null
      ? '—'
      : coreUnsetMode
        ? '0% (월간 보유 미설정)'
        : `시총가중 · 종목당 최대 ${Math.floor((fileCorePct as number) * 2) / 10}% (${fileCorePct}% × 20%)`

  // ── 거래 비용 파생값 (후보 CK) ── 판정은 main(`validateCommission`) 결과로만 정한다.
  const commission = state.commission
  const comText = comDraft ?? rawText(commission.raw)
  const comRed = comDraft !== null && comVerdict !== null && !comVerdict.ok
  const comFileBad = comDraft === null && !commission.ok
  const comSaveBlocked = comDraft === null || comVerdict === null || !comVerdict.ok

  const submitCommission = async () => {
    if (comDraft === null) return
    setCapAttempted(false)
    setComAttempted(true)
    setComSaved(false)
    const ok = await saveCommission(comDraft)
    if (ok) {
      setComDraft(null)
      setComAttempted(false)
      setComSaved(true)
    }
  }

  const editCapital = (patch: Partial<CapitalDraft>) => {
    setCapSaved(false)
    setCapAttempted(false)
    setCapDraft({ core: coreText, max: maxText, ...patch })
  }

  const submitCapital = async () => {
    const p = capitalPayload(coreText, maxText)
    if (p.core_pct === null || p.satellite_pct === null || p.core_max_positions === null) return
    setCapAttempted(true)
    setCapSaved(false)
    const ok = await saveCapital(p as Capital)
    if (ok) {
      setCapDraft(null)
      setCapAttempted(false)
      setCapSaved(true)
    }
  }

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
    setCapAttempted(false)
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
    setCapAttempted(false)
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

  // ── 하락장 카드 (`CN-4`) — REGIMES 밖의 별도 블록. 후보 = 허용 국면에 DOWNTREND 가 든 행(`active` 로 거르지 않는다 ·
  //   거울이라 꺼진 키가 꺼져 보이는 것이 정상). 순서는 ▲▼ 로 바꾼다. ──
  const dtSaved: string[] | null =
    state.mapping && Array.isArray(state.mapping.downtrend_strategy_keys) ? state.mapping.downtrend_strategy_keys : null
  const dtKeys: string[] | null = mappingDraft ? mappingDraft.downtrend_strategy_keys : dtSaved
  const dtPool = strategyList.filter((s) => s.allowed_regimes.includes('DOWNTREND') && s.strategy_key !== CORE_STRATEGY_KEY)
  const dtEligible = dtPool.filter((s) => !(dtKeys ?? []).includes(s.strategy_key))
  const dtWarn = dtKeys ? capWarning(dtKeys, state.strategies, DOWNTREND_EXCEPTION_MAX_POSITIONS) : null
  // 어긋남은 **저장된** 상태로 잰다(편집 중 초안과 무관). 둘 다 엔진에서는 꺼짐이다(AND).
  const dtMismatch = dtSaved
    ? dtPool.filter((s) => dtSaved.includes(s.strategy_key) === (s.active === false))
    : []
  const dtMismatchOld = dtMismatch.some((s) => !dtSaved?.includes(s.strategy_key) && s.active !== false)
  const setDtKeys = (next: string[]) => updateRegimeDraft({ downtrend_strategy_keys: next })
  const addDowntrend = () => {
    if (!dtSelect || !dtKeys || dtKeys.includes(dtSelect)) return
    setDtKeys([...dtKeys, dtSelect])
    setDtSelect('')
  }
  const removeDowntrend = (key: string) => {
    if (dtKeys) setDtKeys(dtKeys.filter((k) => k !== key))
  }
  const moveDowntrend = (idx: number, to: number) => {
    if (!dtKeys || to < 0 || to >= dtKeys.length) return
    const next = [...dtKeys]
    const [moved] = next.splice(idx, 1)
    next.splice(to, 0, moved)
    setDtKeys(next)
  }

  return (
    <section className={styles.panel}>
      <div className={styles.head}>
        <div>
          <h2 className={styles.title}>전략 관리</h2>
          <p className={styles.lead}>
            국면별 매매 파라미터와 단기 매매 활성 매핑을 편집합니다. 값은 이 PC 의{' '}
            <code>state/strategies.json</code> · <code>state/settings.json</code> 에 저장되고, 데몬
            재기동 시 반영됩니다.
          </p>
        </div>
      </div>

      {locked && <p className={styles.warn}>▲ {state.lockReason}</p>}

      {/* ── 자금 배분 (후보 BY R7) ── */}
      <section className={styles.section}>
        <div className={styles.head}>
          <h3 className={styles.sectionTitle}>자금 배분</h3>
          <p className={styles.sectionNote}>
            자산을 월간 보유와 단기 매매로 나누는 비중입니다. 12시에서 시계 방향으로 월간 보유(빨강)가
            시작하고 나머지가 단기 매매(회색)입니다. 합은 항상 100 입니다.
          </p>
        </div>
        <div className={styles.capitalRow}>
          <Dial
            title="자금 배분 다이얼"
            segments={[
              { value: dialCore, color: 'var(--color-up)', fg: 'var(--dial-core-fg)', label: '월간 보유' },
              { value: dialSat, color: 'var(--dial-sat)', fg: 'var(--dial-sat-fg)', label: '단기 매매' },
            ]}
            onChange={([x]) => editCapital({ core: String(x) })}
          />
          <div className={styles.capitalFields}>
            <div className={styles.capitalLegend}>
              <span className={`${styles.swatch} ${styles.swatchCore}`} aria-hidden="true" />
              <label className={styles.label} htmlFor="cap-core">
                월간 보유(%)
              </label>
              <input
                id="cap-core"
                className={`${styles.input} ${styles.capitalInput} ${coreRed ? styles.inputError : ''}`}
                type="text"
                inputMode="numeric"
                value={coreText}
                aria-invalid={coreRed}
                onChange={(e) => {
                  const v = e.target.value
                  if (v !== '' && (!/^\d{1,3}$/.test(v) || Number(v) > 100)) return
                  editCapital({ core: v === '' ? '' : String(Number(v)) })
                }}
              />
            </div>
            <div className={styles.capitalLegend}>
              <span className={`${styles.swatch} ${styles.swatchSat}`} aria-hidden="true" />
              <span className={styles.label}>단기 매매(%)</span>
              <span className={styles.capitalReadout}>{satText === '' ? '—' : satText}</span>
            </div>
            <div className={styles.capitalLegend}>
              <span className={styles.swatch} aria-hidden="true" />
              <label className={styles.label} htmlFor="cap-max">
                월간 보유 — 시총 상위 N (기본 {capital.limit})
              </label>
              <input
                id="cap-max"
                className={`${styles.input} ${styles.capitalInput} ${maxRed ? styles.inputError : ''}`}
                type="text"
                inputMode="numeric"
                value={maxText}
                aria-invalid={maxRed}
                onChange={(e) => {
                  const v = e.target.value
                  if (v !== '' && (!/^[1-9]\d{0,2}$/.test(v) || Number(v) > capital.limit)) return
                  editCapital({ max: v })
                }}
              />
            </div>
            <p className={styles.sectionNote}>
              KOSPI 시가총액 상위 N 종목을 시총 비중으로 담습니다(종목당 최대 월간 보유 예산의 20% · 기본 {capital.limit}).
              계좌 대비 종목당 {capital.perNameCapPct}% 를 넘는 조합은 저장되지 않습니다.
            </p>
          </div>
        </div>
        {(coreRed || maxRed) && capVerdictNow.error && (
          <p className={styles.alert} role="alert">
            {capVerdictNow.error}
          </p>
        )}
        {capAttempted && actionError && <p className={styles.alert}>{actionError}</p>}
        {capSaved && <p className={styles.ok}>● {CAPITAL_SAVED_TEXT}</p>}
        <div className={styles.actions}>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={locked || busy || capSaveBlocked}
            title={locked ? (state.lockReason ?? undefined) : undefined}
            onClick={() => void submitCapital()}
          >
            자금 배분 저장
          </button>
          {locked && <span className={styles.sectionNote}>데몬·장전 브리핑 가동 중에는 저장할 수 없습니다.</span>}
        </div>
      </section>

      {/* ── 거래 비용 (표시 전용 · 후보 CK) ── 엔진 소비자 0 이라 데몬 가동 중에도 저장한다. */}
      <section className={styles.section}>
        <div className={styles.head}>
          <h3 className={styles.sectionTitle}>거래 비용 (표시 전용)</h3>
          <p className={styles.sectionNote}>
            기본값 {commission.defaultPct}% = 한국투자증권 뱅키스 온라인 표준 요율입니다. 본인 계좌의 요율로 바꾸세요.
          </p>
          <p className={styles.sectionNote}>
            손익 달력·전략 성과의 순(추정) 표시에만 쓰이며 매매·손절·손실 한도에는 영향이 없습니다.
          </p>
        </div>
        <div className={styles.capitalLegend}>
          <label className={styles.label} htmlFor="commission-pct">
            수수료율(%, 매수·매도 각각)
          </label>
          <input
            id="commission-pct"
            className={`${styles.input} ${styles.capitalInput} ${comRed || comFileBad ? styles.inputError : ''}`}
            type="text"
            inputMode="decimal"
            value={comText}
            aria-invalid={comRed || comFileBad}
            onChange={(e) => {
              setComSaved(false)
              setComAttempted(false)
              setComDraft(e.target.value)
            }}
          />
        </div>
        {comFileBad && (
          <p className={styles.alert} role="status">
            저장된 값 {commission.raw === undefined ? '(없음)' : JSON.stringify(commission.raw)} 은 확인 필요입니다 — 순(추정)
            계산에 쓰이지 않습니다. 0~1 사이 숫자로 다시 저장하세요.
          </p>
        )}
        {comRed && comVerdict && !comVerdict.ok && (
          <p className={styles.alert} role="alert">
            {comVerdict.error}
          </p>
        )}
        {comAttempted && actionError && <p className={styles.alert}>{actionError}</p>}
        {comSaved && <p className={styles.ok}>● 저장했습니다 — 손익 달력은 탭을 다시 열면, 전략 성과는 다음 조회(최대 5분) 때 반영됩니다.</p>}
        <p className={styles.sectionNote}>웹 화면에는 다음 동기화 뒤에 반영됩니다.</p>
        <div className={styles.actions}>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={busy || comSaveBlocked}
            onClick={() => void submitCommission()}
          >
            수수료율 저장
          </button>
        </div>
      </section>

      {/* ── 월간 보유 전략 (읽기 전용) ── */}
      <section className={styles.section}>
        <div className={styles.head}>
          <h3 className={styles.sectionTitle}>월간 보유 전략</h3>
          <p className={styles.sectionNote}>
            모든 국면 공통으로 편성되는 월간 보유 전략입니다 — KOSPI 시가총액 상위
            종목(정원 수만큼)을 시총 비중으로 담고(종목당 최대 20%) 매월 1~5번째 거래일 중 첫날(하락장 날에도)에 전 종목을
            목표 비중으로 다시 맞춥니다. 이 화면에서 편집할 수 없습니다 — 단기 매매 배열에 추가해도 저장 시 거부됩니다.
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
                <span className={`${styles.badge} ${styles.badgeCore}`}>월간 보유(KOSPI 시총가중) · GUI 편집 대상 아님</span>
              </div>
            </div>
            <div className={styles.summary}>
              <span className={styles.summaryItem}>
                <span className={styles.summaryLabel}>정원</span>
                {coreMaxText}
              </span>
              <span className={styles.summaryItem}>
                <span className={styles.summaryLabel}>비중</span>
                {corePerNameText}
              </span>
              <span className={styles.summaryItem}>
                <span className={styles.summaryLabel}>손절</span>
                {/* DN-3 C-3 — 월간 보유는 손절선이 없다(운영규칙 2 의 월간 보유 예외). 전략 행의 stop_loss_pct 는 DB CHECK 자리표시자다. */}
                없음 · 월간 재조정
              </span>
              <span className={styles.summaryItem}>
                <span className={styles.summaryLabel}>1익절</span>
                없음
              </span>
              <span className={styles.summaryItem}>
                <span className={styles.summaryLabel}>2익절</span>
                없음
              </span>
              <span className={styles.summaryItem}>
                <span className={styles.summaryLabel}>트레일</span>
                없음
              </span>
            </div>
          </div>
        )}
      </section>

      {/* ── 국면별 단기 매매 매핑 ── */}
      <section className={styles.section}>
        <div className={styles.head}>
          <h3 className={styles.sectionTitle}>국면별 단기 매매 매핑</h3>
          <p className={styles.sectionNote}>
            국면마다 활성 단기 매매 전략의 우선순위 배열 · 국면 동시보유 상한 · 노출 상한(%)을 정합니다.
            하락장(DOWNTREND)은 아래 별도 카드의 매핑에 넣은 하락장 전용 전략만 합계
            최대 {DOWNTREND_EXCEPTION_MAX_POSITIONS}종목 진입합니다(매핑이 비면 신규 진입 0). 목록 순서가 후보 배정 우선순위입니다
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
                        <li className={styles.priorityEmpty}>등록된 단기 매매 전략이 없습니다.</li>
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

            {/* ── 하락장 카드 (`CN-4` R12-1) — `REGIMES` 에 넣지 않는다: 상한·노출은 상수(읽기 전용)이고 "최소 1개" 규칙이 없다. ── */}
            <div className={styles.regimeGrid}>
              <div className={styles.regimeCard}>
                <div className={styles.regimeCardHead}>
                  <span className={styles.regimeLabel}>DOWNTREND (하락장)</span>
                </div>

                {dtKeys === null ? (
                  <p className={styles.warn}>
                    ▲ 하락장 매핑이 아직 없습니다 — 데몬을 한 번 기동하면 하락장 매핑이 채워집니다(기존 사용 여부 보존).
                    그 전에는 이 카드를 편집할 수 없고 저장해도 하락장 칸은 보내지 않습니다.
                  </p>
                ) : (
                  <>
                    <ol className={styles.priorityList}>
                      {dtKeys.length === 0 && (
                        <li className={styles.priorityEmpty}>비어 있음 — 하락장 신규 진입 0(정상)</li>
                      )}
                      {dtKeys.map((k, idx) => {
                        const row = state.strategies?.[k]
                        return (
                          <li key={k} className={styles.priorityRow}>
                            <span className={styles.priorityRank}>{idx + 1}</span>
                            <span className={styles.priorityName}>
                              {row ? row.display_name : k}
                              <span className={styles.cardKey}>{k}</span>
                            </span>
                            {editingMapping && (
                              <>
                                <button
                                  type="button"
                                  className={`${styles.btn} ${styles.btnSmall}`}
                                  disabled={busy || idx === 0}
                                  aria-label="우선순위 올리기"
                                  onClick={() => moveDowntrend(idx, idx - 1)}
                                >
                                  ▲
                                </button>
                                <button
                                  type="button"
                                  className={`${styles.btn} ${styles.btnSmall}`}
                                  disabled={busy || idx === dtKeys.length - 1}
                                  aria-label="우선순위 내리기"
                                  onClick={() => moveDowntrend(idx, idx + 1)}
                                >
                                  ▼
                                </button>
                                <button
                                  type="button"
                                  className={`${styles.btn} ${styles.btnSmall}`}
                                  disabled={busy}
                                  onClick={() => removeDowntrend(k)}
                                >
                                  삭제
                                </button>
                              </>
                            )}
                          </li>
                        )
                      })}
                    </ol>

                    {editingMapping && (
                      <div className={styles.addRow}>
                        <select
                          className={styles.select}
                          disabled={busy || dtEligible.length === 0}
                          value={dtSelect}
                          onChange={(e) => setDtSelect(e.target.value)}
                        >
                          <option value="">{dtEligible.length === 0 ? '추가할 전략 없음' : '전략 선택…'}</option>
                          {dtEligible.map((s) => (
                            <option key={s.strategy_key} value={s.strategy_key}>
                              {s.display_name} ({s.strategy_key})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className={`${styles.btn} ${styles.btnSmall}`}
                          disabled={busy || !dtSelect}
                          onClick={addDowntrend}
                        >
                          추가
                        </button>
                      </div>
                    )}
                  </>
                )}

                <p className={styles.hint}>
                  합계 최대 {DOWNTREND_EXCEPTION_MAX_POSITIONS}종목 · 노출 {DOWNTREND_EXCEPTION_EXPOSURE_PCT}% · 일일 손실 한도
                  −{Math.abs(DOWNTREND_EXCEPTION_DAILY_LOSS_PCT)}% · 바꿀 수 없음. 켜기·끄기는 이 매핑에 넣고 빼는 것으로 합니다.
                </p>

                {dtWarn && (
                  <p className={styles.warn}>
                    ⚠️ 앞선 전략의 정원 합({dtWarn.sum})이 하락장 상한({dtWarn.cap}) 이상입니다 —{' '}
                    <strong>{dtWarn.cutAfter}번째 이후 전략은 후보를 배정받아도 전부 잘립니다.</strong>
                  </p>
                )}
                {dtMismatch.length > 0 && (
                  <p className={styles.warn}>
                    ⚠️ {DT_MISMATCH_TEXT}. {dtMismatchOld && `${DT_MISMATCH_OLD_BUILD_TEXT}.`}
                  </p>
                )}
              </div>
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
          {strategyList.map((s) => {
            // 월간 보유 행의 정원·비중·익절·트레일은 자리표시값이다 — 위 월간 보유 카드와 같은 파생을 쓴다(후보 CF).
            // 일한도도 엔진이 읽지 않는다 — `resolveActiveStrategies` 가 이 키를 빼고 활성 단기 전략 중 가장 엄격한 값을 쓴다.
            const isCore = s.strategy_key === CORE_STRATEGY_KEY
            // DN-8 — 주도주 L1: % 4값은 DB 자리표시라 말하지 않는다(손절 ATR 고정 · 익절 없음 · 트레일링 없음). 표시 전용.
            const isL1 = s.strategy_key === LEADER_L1_KEY
            const fixedLines = fixedLineTexts(s.strategy_key)
            return (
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
                    <span className={`${styles.badge} ${styles.badgeCore}`}>월간 보유</span>
                  )}
                  {isL1 && <span className={`${styles.badge} ${styles.badgeCore}`}>주도주 L1</span>}
                  {s.allowed_regimes.includes('DOWNTREND') && (
                    <span className={`${styles.badge} ${styles.badgeCore}`}>하락장 전용</span>
                  )}
                  {s.allowed_regimes.includes('DOWNTREND') && dtSaved && (
                    <span
                      className={`${styles.badge} ${dtSaved.includes(s.strategy_key) ? styles.badgeActive : styles.badgeInactive}`}
                    >
                      {dtSaved.includes(s.strategy_key) ? '하락장 매핑됨' : '하락장 미사용'}
                    </span>
                  )}
                  {/* 출처 배지 — `builtinKeys` 가 null 이면(목록을 못 읽음) 아예 숨긴다.
                      모르는 것을 "사용자 정의" 로 단정하면 거짓 표시가 된다. */}
                  {builtinSet !== null &&
                    (builtinSet.has(s.strategy_key) ? (
                      <span className={`${styles.badge} ${styles.badgeBuiltin}`}>기본 제공</span>
                    ) : (
                      <span className={`${styles.badge} ${styles.badgeCustom}`}>사용자 정의</span>
                    ))}
                  {/* 하락장 행은 `active` 가 매핑의 거울이라 이 배지를 그리지 않는다(위 하락장 배지가 대신한다). */}
                  {!(s.allowed_regimes.includes('DOWNTREND') && dtSaved) && (
                  <span
                    className={`${styles.badge} ${s.active ? styles.badgeActive : styles.badgeInactive}`}
                  >
                    {s.active ? '활성' : '비활성'}
                  </span>
                  )}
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
                  {isCore ? coreMaxText : `${s.max_positions}종`}
                </span>
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>비중</span>
                  {isCore ? corePerNameText : `${s.position_size_pct}%`}
                </span>
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>손절</span>
                  {fixedLines ? fixedLines.stop : `${s.stop_loss_pct}%`}
                </span>
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>1익절</span>
                  {fixedLines ? fixedLines.tp : isCore ? '없음' : `${s.take_profit_1_pct}%`}
                </span>
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>2익절</span>
                  {fixedLines || isCore ? '없음' : s.take_profit_2_pct == null ? '—' : `${s.take_profit_2_pct}%`}
                </span>
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>트레일</span>
                  {fixedLines ? fixedLines.trail : isCore ? '없음' : `${s.trailing_stop_pct}%`}
                </span>
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>일한도</span>
                  {isCore ? '공통(활성 단기 전략 기준)' : `${s.max_daily_loss_pct}%`}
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
            )
          })}
        </div>
      </section>

      {actionError && !capAttempted && <p className={styles.alert}>{actionError}</p>}
      {lastSave && (
        <p className={styles.ok}>
          ● 저장했습니다 — {lastSave.saved}. 데몬을 재기동해야 새 값으로 매매합니다.
        </p>
      )}

      {/* ── 편집 다이얼로그 ── body 로 띄운다: 이 section 은 배경 효과가 켜지면 backdrop-filter 를 가져
          position:fixed 의 기준 상자가 되므로, 안에 두면 모달이 화면이 아니라 카드에 붙고 스크롤 영역에 잘린다(2026-10-28 리뷰). */}
      {editKey && draft && createPortal(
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
            )
              // DN-8 — 주도주 L1 은 % 4필드(손절·1차·2차 익절·트레일링)를 숨긴다. 숨긴 값은 draft 에 그대로 남아
              // 페이로드가 불변이다(DB 자리표시값 · 판정에 쓰이지 않는다).
              .filter(([key]) => editKey !== LEADER_L1_KEY || !L1_HIDDEN_FIELDS.includes(key))
              .map(([key, label, baseHint]) => {
              // 하락장 전용 전략의 정원은 1~2 만 저장된다(CN R11 · main 이 거부 · clamp 없음).
              const hint = key === 'max_positions' && draft.allowed_regimes.includes('DOWNTREND') ? `정수 · 1~${DOWNTREND_EXCEPTION_MAX_POSITIONS}` : baseHint
              return (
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
              )
            })}
            {editKey === LEADER_L1_KEY && (
              <p className={styles.sectionNote}>
                손절 {LEADER_L1_STOP_TEXT} · 익절 {LEADER_L1_TP_TEXT} · 트레일링 {LEADER_L1_TRAIL_TEXT} — 이 전략의 선은
                편입일 시가와 ATR 로 정해지고 이 화면에서 바꾸지 않습니다.
              </p>
            )}

            <div className={styles.field}>
              <span className={styles.label}>허용 국면</span>
              {draft.allowed_regimes.includes('DOWNTREND') ? (
                <>
                  <div className={styles.badgeRow}>
                    <span className={`${styles.badge} ${styles.badgeCore}`}>DOWNTREND (고정)</span>
                  </div>
                  <p className={styles.hint}>
                    하락장 전용 전략입니다 — 허용 국면은 DOWNTREND 하나로 고정이고 바꿀 수 없습니다. 하락장 동시 보유 {DOWNTREND_EXCEPTION_MAX_POSITIONS}종목 ·
                    노출 {DOWNTREND_EXCEPTION_EXPOSURE_PCT}% 이하 · 하루 보유(익일 시가 청산) · 일일 손실 한도 −{Math.abs(DOWNTREND_EXCEPTION_DAILY_LOSS_PCT)}% 보다 느슨하게 저장되지 않습니다.
                  </p>
                </>
              ) : (
                <>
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
                    DOWNTREND 는 선택할 수 없습니다 — 하락장 신규 진입은 하락장 허용 목록의 전용 전략만 가능합니다(§③-3 · CN).
                  </p>
                </>
              )}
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
                {/* 하락장 행의 `active` 는 매핑의 거울이다(`CN-4` R12-2) — 편집 저장은 **끄기만** 반영한다(켜기 false→true 는 main 이 400:
                    "하락장 전략은 전략 관리의 하락장 매핑에서 켭니다."). 그래서 저장된 값이 꺼짐이면 체크박스를 잠그고 이유를 보인다. */}
                <label className={styles.checkbox}>
                  <input
                    type="checkbox"
                    checked={draft.active}
                    disabled={draft.allowed_regimes.includes('DOWNTREND') && state.strategies?.[editKey]?.active !== true}
                    onChange={(e) => setDraft({ ...draft, active: e.target.checked })}
                  />
                  활성 (active)
                </label>
              </div>
              {draft.allowed_regimes.includes('DOWNTREND') && (
                <p className={styles.hint}>
                  하락장 전략은 전략 관리의 하락장 매핑에서 켭니다 — 여기서는 끄기만 가능합니다. 켜기·끄기는 '국면별 매핑'의 하락장 칸에서 합니다
                </p>
              )}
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
        </div>,
        document.body,
      )}
    </section>
  )
}
