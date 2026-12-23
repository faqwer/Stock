import { useEffect, useRef, useState } from 'react'

import { useKeepAwake } from '../hooks/useKeepAwake'
import { useAmbientPref } from '../shared/lib/ambientPref'
import type { UseSettings } from '../hooks/useSettings'
import { draftIsDirty, kisHint, kisModeConfirmText, kisModeView, kisSectionBadge, needsKisModeConfirm, requiredLabel, type KisAccount } from './kisMode'
import { ModeSwitchPanel } from './ModeSwitch'
import styles from './Settings.module.css'

/**
 * 로컬 설정 화면 (SystemDesign §7.1.1·§7.1.2·§7.1.4·§7.1.5).
 *
 * **현재 값을 보여주지 않는 칸이 있다.** 시크릿(앱키·시크릿·텔레그램 봇 토큰)은 main이 값을
 * 내려보내지 않으므로 "등록됨 / 미등록"만 뜬다 — 수정은 곧 새로 입력이다. 실용적 손해는 없다:
 * API 키는 보고 고치는 값이 아니라 재발급받아 갈아끼우는 값이다.
 *
 * **비어 있는 칸은 "그대로 둬라"다.** 저장은 사용자가 실제로 입력한 항목만 보낸다. 지우려면
 * `지우기`를 눌러야 한다(필수 항목에는 없다 — 지우면 데몬이 뜨지 않는다).
 *
 * **`KIS_BASE_URL` 입력칸은 없다**(§7.1.3). 모드에서 파생되어 같은 쓰기에 함께 들어간다.
 * 두 값을 따로 받으면 "모드는 paper인데 주소는 실전"이 만들어지고, 그러면 모의투자인 줄 알고
 * 실주문이 나간다.
 */

interface FieldMeta {
  key: string
  label: string
  secret: boolean
  required: boolean
  /**
   * 필수 **표시**만인 칸(DN-3 KRX 키) — 지우기 버튼을 남긴다. 기동 게이트 필수(`envFile.REQUIRED_KEYS` · main 이 비우기를 400 으로
   * 거부)는 이 플래그가 없다. ⛔ KRX 를 REQUIRED_KEYS 에 넣지 마라(AJ/AK).
   */
  clearable?: boolean
  /**
   * 시크릿은 아니지만 값을 화면에 되돌리지 않는 칸(main의 `FieldSpec.hidden`과 짝).
   * 등록됨/미등록만 표시한다 — main이 값을 null로 내려보내므로 여기서 채울 값 자체가 없다.
   *
   * ★ **`secret` 으로 합치지 마라.** 아래에서 둘의 역할이 갈린다 —
   *   `masked`(= secret || hidden)는 **값 표시**를, `f.secret` 은 **입력 타입**을 정한다.
   *   합치면 anon 키 입력칸이 password 가 되어 붙여넣은 값을 눈으로 검산할 수 없다.
   */
  hidden?: boolean
  /** 입력칸 아래 한 줄 안내. 기본값이 있는 항목은 그 값을 여기 적는다. */
  hint?: string
  placeholder?: string
  /** 있으면 입력칸 대신 선택형. 값이 목록 밖(손편집)이면 그대로 보여 준다. */
  options?: { value: string; label: string }[]
  /**
   * 후보 DL — 이 칸이 어느 키의 **만료일**인지(날짜 입력 · 비시크릿 · 선택).
   * Q3 판정(키를 바꾸고 만료일을 안 적으면 비운다)은 main 이 한다 — 여기는 안내만 한다(D2).
   */
  expiryFor?: string
  /**
   * 후보 GO — KIS 계좌 칸(후보 GO-2: 모의·실전 보관 10칸). 모드 불명이면 입력을 잠근다(C6 · 저장 거부의 원천은 main `modeBoundSaveBlock`).
   */
  modeBound?: boolean
}

/** D1 — 만료일 칸 공통 안내. */
const EXPIRY_HINT = '개발자센터 화면에 보이는 만료일. 비워 두면 경고하지 않습니다.'

/** 키 칸 바로 아래 붙는 만료일 칸(D1). 값은 화면에 보인다(D3 — 비밀이 아니다). */
const expiryField = (key: string, label: string): FieldMeta => ({
  key: `${key}_EXPIRES`,
  label: `${label} 만료일(선택)`,
  secret: false,
  required: false,
  expiryFor: key,
  hint: EXPIRY_HINT,
})

/**
 * 장전 LLM 뉴스 점검(M1-S 섀도 관측). 값 목록은 main `PREMARKET_LLM_PROVIDER_VALUES` 와 같아야 한다(`G-LX-GUI`).
 * ⛔ 계획 적용을 켜는 항목이 아니다 — 관측 on/off 일 뿐이다.
 */
const LLM_FIELDS: FieldMeta[] = [
  {
    key: 'PREMARKET_LLM_PROVIDER',
    label: '뉴스 점검 (관측 전용)',
    secret: false,
    required: false,
    options: [
      { value: 'off', label: '끔 (기본)' },
      { value: 'claude-cli', label: 'Claude Pro 구독 (claude-cli)' },
    ],
    hint: '계획에는 반영되지 않는 관측 전용입니다 — 켜도 매매는 달라지지 않고 완료 알림에 1줄만 붙습니다. PC 한 대에서만 켜세요. 켜기 전에 과금 차단(구독 로그인, API 키 없음)을 확인하세요(스펙 §11-3). 저장하면 다음 장전 브리핑 시작 때부터 반영됩니다(GUI 재시작 불필요 · 브리핑·데몬이 도는 동안은 저장이 잠깁니다).',
  },
]

/**
 * 후보 GO-2 C2 — KIS 계좌 칸은 **보관 키**(`KIS_PAPER_*`·`KIS_LIVE_*`)다. 활성 키(`KIS_APP_KEY` 등)는 편집 대상이 아니다
 * (저장하면 400 · main 이 현재 모드 계좌 저장·전환 때 함께 쓴다). 안내 문구는 `kisMode.ts::kisHint` 가 키로 고른다.
 * `required`(`*`)는 여기서 정하지 않는다 — **지금 쓰는 계좌**에만 렌더 때 붙인다.
 */
const kisAccountFields = (account: KisAccount): FieldMeta[] => {
  const p = account === 'live' ? 'KIS_LIVE' : 'KIS_PAPER'
  return [
    { key: `${p}_APP_KEY`, label: '앱키', secret: true, required: false, modeBound: true },
    { ...expiryField(`${p}_APP_KEY`, '앱키'), modeBound: true },
    { key: `${p}_APP_SECRET`, label: '앱시크릿', secret: true, required: false, modeBound: true },
    { key: `${p}_CANO`, label: '계좌번호(앞 8자리)', secret: false, required: false, placeholder: '00000000', modeBound: true },
    { key: `${p}_ACNT_PRDT_CD`, label: '상품코드', secret: false, required: false, placeholder: '01', modeBound: true },
  ]
}

/** 섹션 순서는 모드와 무관하게 고정이다 — 자리가 바뀌면 다른 계좌 칸에 키를 넣게 된다. */
const KIS_ACCOUNTS: { account: KisAccount; title: string; note: string; fields: FieldMeta[] }[] = [
  {
    account: 'paper',
    title: '모의 계좌(KIS 모의투자)',
    note: '모의(paper) 모드에서 주문이 나가는 계좌입니다. 실전(live)에서는 분봉 수집만 이 모의 키를 씁니다(비우면 수집만 건너뜁니다 · 매매 무영향).',
    fields: kisAccountFields('paper'),
  },
  {
    account: 'live',
    title: '실전 계좌',
    note: '실전(live) 모드에서 실계좌 주문이 나가는 계좌입니다. 여기 저장만으로는 모드가 바뀌지 않습니다 — 전환은 아래 거래 모드에서 합니다.',
    fields: kisAccountFields('live'),
  },
]

/**
 * 후보 AK — 텔레그램 봇 알림.
 *
 * ★ **`chat_id` 는 `secret: false` 다** — 비밀이 아니고(봇 토큰 없이는 쓸모가 없다), 값이 보여야
 *   사용자가 오입력을 스스로 찾는다. 봇 토큰만 가린다(기존 시크릿 칸과 같은 규칙).
 *   판정의 정본은 main 의 `FieldSpec` 이고 여기 `secret` 은 **입력 타입**을 정한다 — 두 값이
 *   갈리면 password 칸에 넣은 값이 화면으로 되돌아온다. ⛔ 한쪽만 바꾸지 마라.
 */
const TELEGRAM_FIELDS: FieldMeta[] = [
  {
    key: 'TELEGRAM_BOT_TOKEN',
    label: '봇 토큰',
    secret: true,
    required: false,
    hint: '텔레그램에서 @BotFather 에게 /newbot — 받은 <숫자>:<영숫자> 를 그대로 붙여넣습니다. 만료되지 않습니다.',
  },
  {
    key: 'TELEGRAM_CHAT_ID',
    label: 'chat_id',
    secret: false,
    required: false,
    placeholder: '123456789',
    hint: '봇에게 아무 메시지나 1건 보낸 뒤 확인합니다(봇은 먼저 말을 걸 수 없습니다). 그룹 채팅은 앞에 - 가 붙습니다.',
  },
]

/**
 * 후보 DL(Q2) — 외부 데이터 인증키. **KRX 는 필수 표시**(주도주 L1 주간 판정·섹터 지도가 의존 · 옛 월간 보유 시가총액 선발은 EU 로 삭제) · DART 는 선택. ⚠️ 필수는 **표시만**이다 — `envFile.REQUIRED_KEYS`(데몬 기동 게이트)에 넣지 마라(AJ/AK 승계:
 * 키 하나가 그날 손절 감시를 0 으로 만들면 안 된다).
 * `secret: true` 는 main `FieldSpec` 과 짝이다(값을 되돌려주지 않는다 · 입력은 password).
 */
const DATA_KEY_FIELDS: FieldMeta[] = [
  {
    key: 'KRX_API_KEY',
    label: 'KRX 인증키',
    secret: true,
    required: true,
    clearable: true,
    hint: '필수 — 주도주 L1 · 섹터 지도. KRX Open API(openapi.krx.co.kr)에서 발급 · 서비스별 이용 신청이 따로 필요합니다. 비우면 주도주 L1 주간 판정이 실패하고(텔레그램 알림) 섹터 지도가 꺼집니다 — 데몬 기동·손절 감시는 그대로입니다. 발급일부터 1년 유효합니다.',
  },
  expiryField('KRX_API_KEY', 'KRX 인증키'),
  {
    key: 'DART_API_KEY',
    label: 'DART 인증키',
    secret: true,
    required: false,
    hint: 'OpenDART(opendart.fss.or.kr)에서 발급. 비우면 장전 공시 배제가 꺼집니다(계획은 그대로 만들어집니다). 화면에 만료일이 없어 만료일 칸은 두지 않습니다 — 키가 거부되면 장전 2단계 알림에 경고 줄이 붙습니다.',
  },
]

/** 단계 1 — Supabase 미러 (SystemDesign §5·§6). 없어도 매매는 그대로 동작한다. */
const SUPABASE_FIELDS: FieldMeta[] = [
  {
    key: 'SUPABASE_URL',
    label: '프로젝트 URL',
    secret: false,
    required: false,
    placeholder: 'https://xxxxxxxx.supabase.co',
    hint: 'Supabase 대시보드 → Project Settings → API 의 Project URL.',
  },
  {
    key: 'SUPABASE_SERVICE_ROLE_KEY',
    label: 'service_role 키',
    secret: true,
    required: false,
    hint: '같은 화면의 service_role 키(anon 키가 아닙니다). 이 PC를 벗어나지 않습니다.',
  },
  // 단계 2 — 휴대폰 조회에 필수(§11.1). 시크릿은 아니지만(RLS가 지킨다) 값은 화면에 되돌리지
  // 않는다: main의 FieldSpec이 hidden으로 잠가 두었고, 여기 hidden은 그 짝이다.
  {
    key: 'SUPABASE_ANON_KEY',
    label: 'anon 키',
    secret: false,
    hidden: true,
    required: false,
    hint: '같은 화면의 anon/public 키. 휴대폰으로 보내는 QR에 이 값이 들어갑니다 — service_role 키를 넣으면 저장이 거부됩니다.',
  },
  // 단계 2 S8 — QR payload의 앞부분이자 Supabase Redirect URL의 원본.
  // **비워 두는 것이 기본**이고(공용 배포를 쓴다), 자기 Vercel에 따로 배포했을 때만 채운다.
  {
    key: 'WEB_APP_URL',
    label: '웹 앱 주소',
    secret: false,
    required: false,
    placeholder: 'https://stock-faqwer.vercel.app (기본값)',
    hint: '비워 두면 공용 배포 주소를 씁니다 — 자기 Vercel에 따로 배포했을 때만 채우세요. QR과 Supabase Redirect URL이 이 값에서 만들어집니다.',
  },
]

const ADVANCED_FIELDS: FieldMeta[] = [
  {
    key: 'POLL_HOLDING_SEC',
    label: '보유 폴링(초)',
    secret: false,
    required: false,
    hint: '기본 10. 보유 종목은 손절 리스크가 있어 짧게 봅니다.',
  },
  {
    key: 'POLL_WATCH_SEC',
    label: '관심 폴링(초)',
    secret: false,
    required: false,
    hint: '기본 60.',
  },
  {
    key: 'KIS_RATE_LIMIT_PER_SEC',
    label: 'KIS 호출 한도(초당)',
    secret: false,
    required: false,
    hint: '기본 0.8. ⚠️ 모의계좌 실측 한도는 초당 1건입니다 — 올리면 시세 조회가 실패해 손절 감시에 구멍이 생깁니다.',
  },
  {
    key: 'MAX_DAILY_LOSS_PCT',
    label: '일일 손실 한도(%)',
    secret: false,
    required: false,
    hint: '기본 -5. -20 ~ -0.5 사이의 음수. 넘으면 전량 청산 + 당일 신규 진입 중단.',
  },
]

export type SettingsSection = 'kis' | 'telegram' | 'supabase' | 'mode' | 'data'

interface Props {
  settings: UseSettings
  /** 온보딩(필수 미충족)이면 닫기 버튼을 숨긴다 — 돌아갈 메인이 아직 없다. */
  onboarding: boolean
  onClose: () => void
  /** 메인의 배지를 눌러 들어온 경우 해당 섹션으로 스크롤한다(§7.1.5 딥링크). */
  focusSection?: SettingsSection | null
  /** 데몬 자동 START 시각(전환 안내문용). */
  autoStartTime?: string | null
}

export default function SettingsView({ settings, onboarding, onClose, focusSection, autoStartTime }: Props) {
  const { env, loadError, busy, actionError, lastSave, save, setPaperMode, switchMode, switchOutcome } = settings
  const { reload, loginItem, refreshLoginItem, setLoginItem } = settings
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [ambientOn, setAmbientOn] = useAmbientPref()
  // 섹션 엘리먼트를 한 ref 객체에 모은다. 섹션마다 useRef를 두면 매 렌더 새 객체가 만들어져
  // 아래 useEffect가 계속 다시 돌고 스크롤이 튄다.
  const sections = useRef<Partial<Record<SettingsSection, HTMLElement | null>>>({})
  const bind = (name: SettingsSection) => (el: HTMLElement | null) => {
    sections.current[name] = el
  }

  useEffect(() => {
    if (!focusSection) return
    sections.current[focusSection]?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [focusSection])

  // 후보 AS-1 R8-2 — 마운트 시 1회만 읽는다. 폴링하지 않는다(원천은 OS 하나 · 값 변경은
  // 이 화면의 버튼 또는 설치 화면(AS-2)에서만 일어난다).
  useEffect(() => {
    void refreshLoginItem()
  }, [refreshLoginItem])

  if (loadError) {
    return (
      <section className={styles.panel}>
        <p className={styles.alert}>{loadError}</p>
      </section>
    )
  }
  if (!env) {
    return (
      <section className={styles.panel}>
        <p className={styles.sectionNote}>설정을 읽는 중…</p>
      </section>
    )
  }

  const locked = env.locked
  // 후보 GO — 모드 원천은 main 의 env.mode·env.modeProblem 뿐이다(⛔ 렌더러 `.env` 판독 금지 · G-LV8).
  const kisView = kisModeView(env.mode, env.modeProblem)
  const missing = new Set(env.missingRequired)
  // 후보 DL — 만료일 칸 메타(키 → 그 칸). Q3 와 짝을 맞추는 데 쓴다.
  const fieldMeta = new Map(
    [...KIS_ACCOUNTS.flatMap((a) => a.fields), ...DATA_KEY_FIELDS].map((f): [string, FieldMeta] => [f.key, f]),
  )
  const dirtyKeys = Object.keys(draft).filter((k) => {
    const v = draft[k].trim()
    if (v === '') return false
    // 리뷰 차단(DL-2) — 키를 바꾸는 저장에서는 만료일 초안을 **같은 값이라도** 보낸다. 빠지면 main 의 Q3 가
    // "만료일 없이 키만 바뀜" 으로 보고 그 만료일을 지운다(화면에 보이던 날짜와 저장 결과가 갈린다).
    const meta = fieldMeta.get(k)
    if (meta?.expiryFor && draft[meta.expiryFor]?.trim()) return true
    // 값이 보이는 항목은 실제로 달라졌을 때만 보낸다. 같은 값을 다시 쓰는 것은 무해하지만,
    // "저장됨" 목록에 안 바꾼 항목이 뜨면 사용자가 자기가 뭘 했는지 헷갈린다.
    return draftIsDirty(k, v, env.fields[k]?.value, env.kisVaultConflicts ?? [])
  })

  const submit = async () => {
    const updates: Record<string, string> = {}
    for (const k of dirtyKeys) updates[k] = draft[k].trim()
    // 후보 GO C3(Q2)·GO-2 — 지금 쓰는 계좌의 앱키·시크릿·계좌번호가 바뀌는 저장만 현재 모드를 확인받는다.
    if (needsKisModeConfirm(Object.keys(updates), kisView) && !window.confirm(kisModeConfirmText(kisView))) return
    const ok = await save(updates)
    if (ok) setDraft({})
  }

  const clearKey = async (key: string, label: string) => {
    const account = KIS_ACCOUNTS.find((a) => a.fields.some((f) => f.key === key))
    if (!window.confirm(`${account ? `${account.title} · ` : ''}${label} 값을 .env에서 삭제합니다. 계속할까요?`)) return
    await save({ [key]: null })
  }

  /** 이 만료일 칸의 키를 지금 새로 입력하는 중인가(D2 — 그 경우 옛 만료일은 새 키의 것이 아니다). */
  const editingKeyFor = (f: FieldMeta): boolean => !!f.expiryFor && !!draft[f.expiryFor]?.trim()

  /** 빈 필수 칸(활성 키 이름) → 지금 쓰는 계좌 칸. */
  const missingFields = new Set(
    kisView === 'unknown' ? [] : [...missing].map((k) => k.replace(/^KIS_/, `KIS_${kisView.toUpperCase()}_`)),
  )

  const renderField = (f: FieldMeta) => {
    const state = env.fields[f.key]
    const isMissing = missing.has(f.key) || missingFields.has(f.key)
    // 후보 GO C6(Q1) — 모드 불명이면 모드에 묶인 칸을 잠근다.
    const fieldLocked = locked || (!!f.modeBound && kisView === 'unknown')
    const hint = (f.modeBound ? kisHint(f.key) : null) ?? f.hint
    // 값이 화면으로 안 내려오는 칸(시크릿 + hidden)은 표시 방식이 같다 — 빈 칸 + 등록 여부 배지.
    const masked = f.secret || !!f.hidden
    // 키를 고치는 중이면 만료일 칸은 저장된 (옛 키의) 값을 보여 주지 않는다 — 보이는 그대로 저장된다.
    const value = draft[f.key] ?? (masked ? '' : editingKeyFor(f) ? '' : (state?.value ?? ''))
    return (
      <div className={styles.field} key={f.key}>
        <label className={styles.label} htmlFor={`env-${f.key}`}>
          {f.required && (
            <span className={styles.req} aria-label="필수">
              *
            </span>
          )}
          {f.label}
        </label>
        <div className={styles.inputRow}>
          {f.options ? (
            <select
              id={`env-${f.key}`}
              className={styles.input}
              disabled={fieldLocked}
              value={value === '' ? f.options[0].value : value}
              onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
            >
              {value !== '' && !f.options.some((o) => o.value === value) && (
                <option value={value}>잘못된 값: {value} (엔진은 설정 오류로 봅니다)</option>
              )}
              {f.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          ) : (
          <input
            id={`env-${f.key}`}
            className={`${styles.input} ${isMissing && !draft[f.key] ? styles.inputMissing : ''}`}
            type={f.secret ? 'password' : f.expiryFor ? 'date' : 'text'}
            // 브라우저 자동완성이 시크릿 칸에 엉뚱한 값을 채우지 않게 한다.
            autoComplete="off"
            spellCheck={false}
            disabled={fieldLocked}
            placeholder={
              masked ? (state?.set ? '등록됨 — 새 값을 넣으면 교체됩니다' : '미등록') : f.placeholder
            }
            value={value}
            onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
          />
          )}
          {masked && (
            <span
              className={`${styles.fieldState} ${state?.set ? styles.fieldStateSet : ''}`}
              // 값이 아니라 등록 여부만 말한다.
              title="키 값은 화면으로 내려오지 않습니다."
            >
              {state?.set ? '등록됨' : '미등록'}
            </span>
          )}
          {(!f.required || f.clearable) && state?.set && (
            <button
              type="button"
              className={`${styles.btn} ${styles.btnGhost}`}
              disabled={fieldLocked || busy}
              onClick={() => void clearKey(f.key, f.label)}
            >
              지우기
            </button>
          )}
        </div>
        {f.expiryFor && state?.invalid && (
          <p className={`${styles.warn} ${styles.fieldWarn}`}>▲ 저장된 만료일의 형식이 맞지 않습니다 — 날짜를 다시 고르거나 지우세요.</p>
        )}
        {editingKeyFor(f) && !draft[f.key]?.trim() && state?.set ? (
          // D2·Q3 — 키를 고치는 중이면 새 키의 만료일을 안내한다(판정은 main · 여기는 안내만).
          // 시크릿이라 렌더러는 새 키가 옛 키와 같은지 모른다 — 그래서 조건부 문구다.
          <p className={`${styles.warn} ${styles.fieldWarn}`}>▲ 새 키의 만료일(선택) — 비워 두고 저장하면, 키가 바뀐 경우 기존 만료일은 지워집니다.</p>
        ) : editingKeyFor(f) ? (
          <p className={styles.hint}>새 키의 만료일(선택). {EXPIRY_HINT}</p>
        ) : (
          hint && <p className={styles.hint}>{hint}</p>
        )}
      </div>
    )
  }

  // 부재·null 을 견딘다 — main 이 이 키를 안 내려보내는 구버전이면 `?.set` 이 undefined 다.
  // 후보 AL — 형식이 틀린 값도 엔진(`isConfigured`)에게는 꺼짐이다. `invalid` 부재(구 main)는 옛 판정 그대로.
  const telegramInvalid =
    env.fields.TELEGRAM_BOT_TOKEN?.invalid === true || env.fields.TELEGRAM_CHAT_ID?.invalid === true
  const telegramOff =
    !env.fields.TELEGRAM_BOT_TOKEN?.set || !env.fields.TELEGRAM_CHAT_ID?.set || telegramInvalid

  return (
    <section className={styles.panel}>
      <div className={styles.head}>
        <div>
          <h2 className={styles.title}>설정</h2>
          <p className={styles.lead}>
            {onboarding
              ? '데몬을 기동하려면 지금 쓰는 계좌의 필수 항목(*)을 먼저 채워야 합니다. 값은 이 PC의 .env 파일에만 저장되며 어디로도 전송되지 않습니다.'
              : '값은 이 PC의 .env 파일에만 저장됩니다. 앱키·토큰은 저장 후 화면으로 다시 내려오지 않습니다.'}
          </p>
        </div>
        {!onboarding && (
          <button type="button" className={styles.btn} onClick={onClose}>
            닫기
          </button>
        )}
      </div>

      {locked && <p className={styles.warn}>▲ {env.lockReason}</p>}
      {env.readError && <p className={styles.alert}>{env.readError}</p>}
      {env.baseUrlMismatch && (
        <p className={styles.alert}>
          ✕ 거래 모드와 KIS 주소가 어긋났습니다 — {env.baseUrlMismatch} 아래{' '}
          <strong>거래 모드</strong> 항목을 확인하세요.
          {env.mode !== 'live' && ' (필수 항목을 저장할 때도 자동으로 함께 맞춰집니다.)'}
        </p>
      )}

      {/* ── 필수: KIS 계좌 2벌 (후보 GO-2 C2) ── */}
      {missing.size > 0 && (
        <p className={styles.alert}>
          ✕ 필수 항목 {missing.size}개가 비어 있습니다 — 데몬을 기동할 수 없습니다:{' '}
          {[...missing].map((k) => requiredLabel(k, kisView)).join(' · ')}
        </p>
      )}
      {KIS_ACCOUNTS.map(({ account, title, note, fields }) => {
        const inUse = kisView === account
        const badge = kisSectionBadge(account, kisView)
        const badgeClass = {
          inUse: styles.chipInUse,
          inUseLive: styles.badgeBlocked,
          idle: styles.badgeNeutral,
          unknown: styles.badgeWarn,
        }[badge.tone]
        // 딥링크('kis')는 지금 쓰는 계좌로 간다(모드 불명이면 첫 섹션).
        const anchor = account === (env.mode === 'live' ? 'live' : 'paper')
        return (
          <section
            key={account}
            data-kis-account={account}
            className={`${styles.section} ${inUse ? (account === 'live' ? styles.accountInUseLive : styles.accountInUse) : ''}`}
            ref={anchor ? bind('kis') : undefined}
          >
            <div className={styles.sectionHead}>
              <h3 className={styles.sectionTitle}>{title}</h3>
              <span className={`${styles.badge} ${styles.chip} ${badgeClass}`}>{badge.text}</span>
              {inUse && <span className={styles.req}>* 필수</span>}
            </div>
            <p className={styles.sectionNote}>{note}</p>
            {inUse && (env.kisVaultConflicts ?? []).length > 0 && (
              <p className={styles.warn}>
                ▲ 보관해 둔 값과 지금 쓰는 값이 다릅니다. 맞는 값을 다시 입력해 저장하세요(같은 값이어도 다시 입력):{' '}
                {fields.filter((f) => env.kisVaultConflicts?.includes(f.key)).map((f) => f.label).join(' · ')}
              </p>
            )}
            {fields.map((f) =>
              // 필수 4칸 = 만료일을 뺀 지금 쓰는 계좌 칸(지우기 버튼 없음 · main 도 400).
              renderField({ ...f, required: inUse && !f.expiryFor }),
            )}
          </section>
        )
      })}

      {/* ── 권장: 텔레그램 ── */}
      <section className={styles.section} ref={bind('telegram')}>
        <div className={styles.sectionHead}>
          <h3 className={styles.sectionTitle}>텔레그램 알림</h3>
          <span className={styles.sectionNote}>선택 — 그러나 강력 권장</span>
        </div>
        {telegramOff && (
          <p className={styles.warn}>
            ▲ 알림이 꺼져 있습니다 — 체결·손절이 나가도 알려주지 않습니다. 매매는 정상 동작하지만,
            무슨 일이 일어나는지 모른 채 돈이 움직입니다.
            {/* 토큰은 값이 가려져 있어 어느 칸이 틀렸는지 칸 이름으로 말한다. */}
            {telegramInvalid &&
              ` ${[
                env.fields.TELEGRAM_BOT_TOKEN?.invalid === true ? '봇 토큰' : null,
                env.fields.TELEGRAM_CHAT_ID?.invalid === true ? 'chat_id' : null,
              ]
                .filter(Boolean)
                .join('·')} 값의 형식이 맞지 않습니다 — 아래 칸에 다시 붙여넣으세요.`}
          </p>
        )}
        {TELEGRAM_FIELDS.map(renderField)}
        <p className={styles.sectionNote}>
          봇 토큰은 <strong>만료되지 않습니다</strong> — 주기적으로 재발급할 필요가 없습니다.
        </p>
      </section>

      {/* ── 선택: 외부 데이터 인증키 (후보 DL · Q2) ── */}
      <section className={styles.section}>
        <div className={styles.sectionHead}>
          <h3 className={styles.sectionTitle}>외부 데이터 인증키</h3>
          <span className={styles.sectionNote}>KRX 필수 · DART 선택</span>
        </div>
        <p className={styles.sectionNote}>
          주도주 L1·섹터 지도(KRX · 필수)와 장전 공시 배제(DART · 선택)에 쓰는 키입니다. KRX 키가 없으면 주도주 L1
          주간 판정이 실패하고 섹터 지도가 꺼집니다 — 데몬 기동과 손절 감시는 키와 무관하게 그대로 동작합니다. 만료일을 적어 두면 만료 30일 전부터 화면 위쪽과 텔레그램으로 알려 줍니다.
        </p>
        {DATA_KEY_FIELDS.map(renderField)}
      </section>

      {/* ── 선택: Supabase 미러 (단계 1) ── */}
      <section className={styles.section} ref={bind('supabase')}>
        <div className={styles.sectionHead}>
          <h3 className={styles.sectionTitle}>모바일 조회 (Supabase)</h3>
          <span className={styles.sectionNote}>선택</span>
        </div>
        <p className={styles.sectionNote}>
          데몬이 포지션·체결·생존신호를 <strong>본인 소유의</strong> Supabase 프로젝트로 올려, 밖에서
          휴대폰으로 확인할 수 있게 합니다. 올라가는 것은 매매 <strong>결과</strong>뿐이며 KIS
          앱키·텔레그램 봇 토큰은 이 PC를 벗어나지 않습니다. 비워 두면 기능이 꺼질 뿐 매매는 그대로
          동작합니다.
        </p>
        {SUPABASE_FIELDS.map(renderField)}
        <p className={styles.warn}>
          ▲ 처음 한 번은 Supabase 대시보드의 <strong>SQL Editor</strong>에서 리포의{' '}
          <code>supabase/0000_bootstrap.sql</code> 을 실행해야 합니다. 이후 스키마 변경은 데몬이
          자동으로 적용합니다.
        </p>
        <p className={styles.sectionNote}>
          service_role 키는 그 데이터베이스의 <strong>전권 키</strong>입니다. 웹사이트나 다른 사람에게
          주지 마세요 — 모바일 웹이 쓰는 것은 별도의 anon 키입니다.
        </p>
      </section>

      {/* ── 거래 모드 (§7.1.2) ── */}
      <section className={styles.section} ref={bind('mode')}>
        <h3 className={styles.sectionTitle}>거래 모드</h3>
        {env.modeProblem && <p className={styles.alert}>✕ {env.modeProblem} — 기동할 수 없습니다.</p>}
        {env.mode === 'live' ? (
          <p className={styles.alert}>
            ▲ <strong>실전(live)</strong> 모드 — GUI 자동화가 <strong>실계좌</strong>로 주문합니다.
          </p>
        ) : env.modeProblem ? null : (
          <p className={styles.sectionNote}>
            현재 <strong>모의(paper)</strong> — KIS 모의투자 서버로 주문이 나갑니다. KIS 주소는 모드에서
            자동으로 정해지므로 따로 입력하지 않습니다.
          </p>
        )}
        <ModeSwitchPanel
          env={env}
          busy={busy}
          dirty={dirtyKeys.length > 0}
          outcome={switchOutcome}
          onSwitch={async (target) => {
            // 전환 뒤에는 칸의 원천이 바뀐다 — 옛 초안을 남기지 않는다.
            setDraft({})
            await switchMode(target)
          }}
          onNormalize={() => void setPaperMode()}
          onRecheck={() => void reload()}
          autoStartTime={autoStartTime}
        />

        {/* §7.1.4 — paper에서는 강제하지 않되 언제든 열람할 수 있게 둔다. */}
        <details>
          <summary className={styles.foldToggle}>증권사 사전 설정 체크리스트 (실전 전 필수)</summary>
          <ul className={styles.checklist}>
            <li>
              <strong>① 증거금률 100% 설정</strong> — 미수거래를 원천 차단하는 가장 확실한 방법입니다.
              매수 금액 전체가 위탁증거금으로 잡혀 미수가 발생할 수 없습니다. 위탁계좌별 설정이라 이
              시스템에 연결한 계좌에 걸어야 합니다.
            </li>
            <li>
              <strong>② 신용거래(융자·대주) 미약정</strong> — 약정돼 있으면 해지합니다.
            </li>
            <li>
              <strong>③ 파생상품 계좌를 연결하지 않기</strong> — 위 계좌번호가 주식 위탁계좌인지
              확인합니다.
            </li>
            <li>
              <strong>④ 이 계좌로 수동 매매를 병행하지 않기</strong>(권장) — 시스템이 모르는 주문이
              섞이면 잔고가 어긋나고 매수 여력이 계획과 달라집니다.
            </li>
          </ul>
          <p className={styles.warn}>
            미수가 발생하면 D+2까지 대금을 채우지 못할 경우 증권사가 <strong>반대매매로 강제 청산</strong>
            합니다. 이 시스템의 손절선 관리와 <strong>무관하게</strong> 포지션이 정리됩니다. 또한 다음
            날부터 30일간 위탁증거금을 현금으로 100% 징수하는 미수동결제도가 적용됩니다.
          </p>
          <p className={styles.sectionNote}>
            체크 여부를 시스템이 검증할 수는 없습니다. 위 항목은 증권사 계좌 설정이라 사용자가 직접
            확인해야 합니다. 모의투자 계좌에는 ①②가 적용되지 않습니다.
          </p>
        </details>
      </section>

      {/* ── 선택: 장전 뉴스 점검 (M1-S 섀도 관측) ── */}
      <section className={styles.section}>
        <div className={styles.sectionHead}>
          <h3 className={styles.sectionTitle}>장전 뉴스 점검</h3>
          <span className={styles.sectionNote}>선택 · 관측 전용</span>
        </div>
        {LLM_FIELDS.map(renderField)}
      </section>

      {/* ── 고급 ── */}
      <section className={styles.section}>
        <button
          type="button"
          className={`${styles.btn} ${styles.btnGhost}`}
          onClick={() => setAdvancedOpen((v) => !v)}
          aria-expanded={advancedOpen}
        >
          {advancedOpen ? '▾' : '▸'} 고급 설정 (기본값으로 두어도 됩니다)
        </button>
        {advancedOpen && ADVANCED_FIELDS.map(renderField)}
      </section>

      {/* ── 데이터 폴더 (§3.5) ── */}
      <section className={styles.section} ref={bind('data')}>
        <h3 className={styles.sectionTitle}>데이터 폴더</h3>
        <p className={styles.sectionNote}>
          .env · state · logs · cache 가 저장되는 곳입니다. 설치 폴더 <strong>밖</strong>에 두어야
          재설치 때 보유 포지션의 손절선이 사라지지 않습니다.
        </p>
        <div className={styles.path}>{env.paths.data}</div>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.btn}
            disabled={busy}
            onClick={() => void settings.openDataFolder()}
          >
            탐색기로 열기
          </button>
          <button
            type="button"
            className={styles.btn}
            disabled={locked || busy}
            onClick={() => void settings.chooseDataFolder()}
          >
            위치 변경…
          </button>
        </div>
        <p className={styles.sectionNote}>
          위치를 바꿔도 파일은 옮기지 않습니다. 적용은 앱을 다시 시작한 뒤부터입니다.
        </p>
      </section>

      {/* ── 화면: 배경 효과 (2026-10-28) — 이 PC 의 화면 편의 설정 · .env·데몬과 무관 · 즉시 적용 ── */}
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>배경 효과</h3>
        <div className={styles.actions}>
          <p className={styles.sectionNote}>
            {ambientOn
              ? '켜짐 — 인트로 장면이 배경에서 천천히 돌고 카드가 유리처럼 비칩니다(라이트·다크).'
              : '꺼짐 — 정지 배경과 불투명 카드로 표시합니다.'}
          </p>
          <button type="button" className={styles.btn} onClick={() => setAmbientOn(!ambientOn)}>
            {ambientOn ? '끄기' : '켜기'}
          </button>
        </div>
        <p className={styles.sectionNote}>
          장중 내내 켜 두는 창이라 PC 가 버거우면 끄세요. 매매·데몬에는 영향이 없습니다.
        </p>
      </section>

      {/* ── PC 시작 시 실행 (후보 AS-1 · 설치본 전용) ── */}
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>PC 시작 시 실행</h3>
        {loginItem === null && <p className={styles.sectionNote}>확인 중…</p>}
        {loginItem?.state === 'unsupported' && (
          <p className={styles.sectionNote}>
            개발 실행에서는 설정할 수 없습니다 — 설치본(Stock Daemon GUI)에서 켜세요.
          </p>
        )}
        {loginItem?.state === 'unknown' && (
          <p className={styles.alert}>
            ✕ 등록 상태를 읽지 못했습니다{loginItem.reason ? ` — ${loginItem.reason}` : ''}
          </p>
        )}
        {loginItem?.state === 'on' && (
          <div className={styles.actions}>
            <p className={styles.sectionNote}>켜짐 — Windows 에 로그인하면 GUI 창이 자동으로 뜹니다.</p>
            <button
              type="button"
              className={styles.btn}
              disabled={busy}
              onClick={() => void setLoginItem(false)}
            >
              끄기
            </button>
          </div>
        )}
        {loginItem?.state === 'off' && (
          <div className={styles.actions}>
            <p className={styles.sectionNote}>꺼짐</p>
            <button
              type="button"
              className={styles.btn}
              disabled={busy}
              onClick={() => void setLoginItem(true)}
            >
              켜기
            </button>
          </div>
        )}
        {loginItem?.state === 'blocked' && (
          <div className={styles.actions}>
            <p className={styles.warn}>
              ▲ 등록돼 있지만 Windows 시작 프로그램에서 꺼져 있어 실행되지 않습니다. [켜기]를
              누르면 다시 허용합니다.
            </p>
            <button
              type="button"
              className={styles.btn}
              disabled={busy}
              onClick={() => void setLoginItem(true)}
            >
              켜기
            </button>
          </div>
        )}
        <p className={styles.sectionNote}>
          이 설정은 GUI 창을 띄우는 것까지입니다. 데몬 기동은 기존 자동 START 규칙과 기동
          게이트가 정합니다. PC 를 켠 뒤 Windows 에 로그인해야 실행됩니다.
        </p>
      </section>

      <KeepAwakeSection />

      {/* ── 저장 ── */}
      <div className={styles.actions}>
        <button
          type="button"
          className={`${styles.btn} ${styles.btnPrimary}`}
          disabled={locked || busy || dirtyKeys.length === 0}
          onClick={() => void submit()}
          title={
            locked
              ? '데몬 정지 후 저장할 수 있습니다.'
              : dirtyKeys.length === 0
                ? '변경한 항목이 없습니다.'
                : ''
          }
        >
          저장{dirtyKeys.length > 0 ? ` (${dirtyKeys.length}항목)` : ''}
        </button>
        {dirtyKeys.length > 0 && (
          <button type="button" className={styles.btn} disabled={busy} onClick={() => setDraft({})}>
            입력 취소
          </button>
        )}
        {busy && <span className={styles.sectionNote}>처리 중…</span>}
      </div>

      {actionError && <p className={styles.alert}>{actionError}</p>}
      {lastSave && (
        <>
          <p className={styles.ok}>
            ● 저장했습니다
            {lastSave.saved.length > 0 && ` — ${lastSave.saved.join(' · ')}`}
            {lastSave.cleared.length > 0 && ` (삭제: ${lastSave.cleared.join(' · ')})`}
          </p>
          {lastSave.warnings.map((w) => (
            <p className={styles.warn} key={w}>
              ▲ {w}
            </p>
          ))}
        </>
      )}
    </section>
  )
}

/**
 * 거래일 절전 방지 (후보 AY). 판정·되읽기는 main 이 소유한다 — 여기는 그리기만 한다.
 * ⛔ 사용 시간 `unknown` 을 "정상" 으로 그리지 마라 · ⛔ 자동 로그인을 권하지 마라.
 */
function KeepAwakeSection() {
  const { status, loadError, actionError, busy, setEnabled } = useKeepAwake()
  const ah = status?.activeHours
  const hh = (h: number) => `${String(h).padStart(2, '0')}시`
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>거래일 절전 방지</h3>
      {status === null && !loadError && <p className={styles.sectionNote}>확인 중…</p>}
      {loadError && <p className={styles.alert}>✕ 상태를 읽지 못했습니다 — {loadError}</p>}
      {status && (
        <div className={styles.actions}>
          <p className={status.enabled ? styles.sectionNote : styles.warn}>
            {status.enabled
              ? status.active
                ? '켜짐 — 지금 절전을 막고 있습니다.'
                : status.wanted
                  ? '켜짐 — 하지만 OS 에 적용되지 않았습니다.'
                  : '켜짐 — 지금은 창 밖이라 절전을 막지 않습니다.'
              : '▲ 꺼짐 — PC 가 유휴 절전에 들어가면 아침 자동화가 발화하지 않습니다.'}
          </p>
          <button type="button" className={styles.btn} disabled={busy} onClick={() => void setEnabled(!status.enabled)}>
            {status.enabled ? '끄기' : '켜기'}
          </button>
        </div>
      )}
      {status?.blockerError && <p className={styles.alert}>✕ 절전 방지 적용 실패 — {status.blockerError}</p>}
      {actionError && <p className={styles.alert}>✕ {actionError}</p>}
      {status && (
        <p className={styles.sectionNote}>
          거래일 {status.windowStart} 부터 장후 자동 정산이 끝날 때까지(늦어도 마감 시각) 유휴 절전만 막습니다. 덮개
          닫기·전원 버튼·직접 고른 절전은 막지 못하며, 아침 자동화 구간에 절전이 있었으면 텔레그램과 제어 탭으로
          알립니다.
        </p>
      )}
      {ah?.state === 'covered' && (
        <p className={styles.sectionNote}>
          Windows 업데이트 사용 시간 {hh(ah.start)}~{hh(ah.end)} — 자동화 구간을 덮습니다.
        </p>
      )}
      {ah?.state === 'uncovered' && (
        <p className={styles.warn}>
          ▲ Windows 업데이트 사용 시간이 {hh(ah.start)}~{hh(ah.end)} 입니다 — 자동화 구간({hh(ah.needStart)}~
          {hh(ah.needEnd)})을 덮지 않아 그 사이 업데이트 재시작이 날 수 있습니다. Windows 설정 › 업데이트 › 사용
          시간에서 {hh(ah.needStart)}~{hh(ah.needEnd)} 로 바꾸기를 권합니다.
        </p>
      )}
      {ah?.state === 'unknown' && (
        <p className={styles.warn}>▲ Windows 업데이트 사용 시간 확인 불가 — {ah.reason}</p>
      )}
      <p className={styles.sectionNote}>재부팅 뒤에는 Windows 에 로그인하기 전까지 자동화가 돌지 않습니다.</p>
    </section>
  )
}
