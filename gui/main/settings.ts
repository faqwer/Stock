import { dialog, ipcMain, shell } from 'electron'

import { saveDataRoot, validateDataRoot, type Roots } from './config'
import { daemonRunning, guard, premarketRunning } from './daemonControl'
import {
  baseUrlMismatch,
  expiryClearUpdates,
  expiryReason,
  isKisSecretSlot,
  KEY_EXPIRY_FIELDS,
  KIS_ACTIVE_KEYS,
  KIS_VAULT_KEY_LIST,
  kisFieldReason,
  kisSlotOf,
  kisVaultSaveUpdates,
  missingRequired,
  modeBoundSaveBlock,
  modeOf,
  modeProblemOf,
  paperCoherenceUpdates,
  paperModeUpdates,
  readEnvText,
  REQUIRED_KEYS,
  secretLike,
  strictModeOf,
  supabaseKeyRole,
  valueOf,
  vaultConflicts,
  vaultPending,
  vaultSourceKey,
  warningsFor,
  writeEnvKeys,
} from './envFile'
import { loadMaskTargets } from './childProc'
import { checkKeyExpiryNow } from './keyExpiry'
import { logModeChange, previewModeSwitch, runModeSwitch, type ModeSwitchFail, type ModeSwitchOk } from './modeSwitch'
import { buildQrPayload } from './qrOnboarding'

/**
 * 로컬 설정 UI의 main 쪽 (IPC `env:read` / `env:save` / `env:mode` / `settings:*`).
 * SystemDesign §7.1 — 단계 0.5.
 *
 * **늘어나는 것은 쓰기지 읽기가 아니다.** 시크릿 값은 렌더러로 나가지 않는다 —
 * `set: true/false`만 보낸다. API 키는 "기존 값을 보고 고치는" 값이 아니라 "재발급받아 새로
 * 넣는" 값이라 수정 = 새로 입력으로 충분하고, 값이 렌더러(웹 기술)로 넘어가면 devtools·
 * 크래시 리포트로 샐 경로가 생긴다.
 *
 * **`.env`는 데몬·장전 브리핑이 멈춰 있을 때만 고친다.** 데몬은 기동 시점에 `--env-file`을
 * 읽으므로 가동 중 편집은 화면과 실제 동작이 어긋나는 상태를 만든다(계좌를 바꿔도 주문은
 * 옛 계좌로 나간다). 브리핑도 같은 이유로 막는다 — 그 파이프라인은 2~10분 돈다.
 *
 * **`KIS_BASE_URL`은 편집 대상이 아니다**(§7.1.3). `TRADING_MODE`에서 파생시켜 **같은 쓰기에서**
 * 함께 넣는다 — 둘이 어긋난 상태가 파일에 남는 순간이 없어야 한다.
 */

const CHANNELS: Pick<
  typeof import('./preload').CHANNELS,
  'envRead' | 'envSave' | 'envMode' | 'envModePreview' | 'settingsOpenData' | 'settingsChooseData' | 'qrPayload'
> = {
  envRead: 'env:read',
  envSave: 'env:save',
  envMode: 'env:mode',
  envModePreview: 'env:modeSwitchPreview',
  settingsOpenData: 'settings:openDataFolder',
  settingsChooseData: 'settings:chooseDataFolder',
  qrPayload: 'qr:payload',
}

// ---------------------------------------------------------------------------
// 편집 가능 키 (§7.1.1 표)
// ---------------------------------------------------------------------------

interface FieldSpec {
  /** 값을 렌더러로 돌려보내지 않는 키(진짜 시크릿). */
  secret: boolean
  /**
   * 시크릿은 아니지만 화면 값 노출을 원치 않는 키(등록됨/미등록만 표시).
   * anon 키가 대표 사례 — 공개돼도 되는 값이지만(§4.1), 오타 확인은 QR/온보딩 흐름의 몫이라
   * 화면에서 다시 보여줄 이유가 없다. 표기 없이 필드마다 판단이 갈리는 걸 방지하는 표식.
   *
   * ★ **`secret` 과 합치지 마라.** 이 파일에서는 둘의 동작이 같아 보이지만(236행), 렌더러는
   *   `secret` 으로 **입력 타입**을 정한다(`type={f.secret ? 'password' : 'text'}`).
   *   anon 키를 `secret: true` 로 바꾸면 입력칸이 password 가 되어, 붙여넣은 값이 맞는지
   *   눈으로 확인할 수 없다 — service_role 키를 잘못 넣는 사고를 잡을 마지막 기회가 사라진다.
   *   "되돌려주지 않는다"(hidden)와 "가리고 입력한다"(secret)는 다른 요구다.
   */
  hidden?: boolean
  /** 통과면 null, 실패면 사용자에게 보일 사유. **값을 사유에 넣지 않는다.** */
  validate: (v: string) => string | null
}

/** 필수 여부의 출처는 `envFile.REQUIRED_KEYS` 하나다 — 여기서 다시 적으면 두 목록이 갈라진다. */
const isRequired = (key: string): boolean => (REQUIRED_KEYS as readonly string[]).includes(key)

/**
 * 텔레그램 자격증명의 형식 (후보 `AK` §7.2).
 *
 * 봇 토큰은 `<bot_id>:<시크릿>`, chat_id 는 정수(개인 양수 · 그룹 음수)다.
 * `.env.example` 의 한글 플레이스홀더가 그대로 남아 있으면 둘 다에서 탈락한다(비ASCII → 무효).
 *
 * ⚠️ **이 두 리터럴은 `engine/notify/telegram.mjs` 에도 같은 값으로 있다** — 계층 경계 때문에
 *    2벌이다(⛔ `gui/main` 이 엔진 모듈을 import 하게 만들지 마라 · 후보 `P` 조항).
 *    갈리면 **GUI 가 통과시킨 값을 엔진이 거부한다**(저장은 됐는데 알림은 안 온다 — 조용한 실패).
 *    게이트 `G-TG6` 가 문자 단위 동일성을 잰다. ⛔ 한쪽만 고치지 마라.
 */
const TELEGRAM_BOT_RE = /^\d{6,}:[A-Za-z0-9_-]{30,}$/
const TELEGRAM_CHAT_RE = /^-?\d{5,}$/

/**
 * 장전 LLM 뉴스 점검(`M1-S` 섀도 관측)의 켜기/끄기 값 (`PREMARKET_LLM_PROVIDER`).
 *
 * 엔진 `providerSetting`(scripts 의 장전 뉴스 점검 모듈) 이 받는 값 = `off` + `llm-providers.mjs::PROVIDERS` 의 키.
 * ⚠️ 2벌이다(⛔ `gui/main` 이 스크립트 모듈을 import 하지 마라 · 후보 `P`) — 게이트 `G-LX-GUI` 가 값 동일성을 잰다.
 * ⛔ 이 키는 관측 on/off 일 뿐 **계획 적용과 무관**하다 — 적용을 켜는 값을 여기 더하지 마라(M1-A 는 리뷰를 거친 커밋).
 * 빈 값(키 삭제) = 끔이라 `지우기`는 따로 허용된다. 대소문자·공백 정규화 금지(엔진도 안 한다).
 */
const PREMARKET_LLM_PROVIDER_VALUES = ['off', 'claude-cli']

const posInt =
  (label: string) =>
  (v: string): string | null =>
    /^\d+$/.test(v) && Number(v) >= 1 ? null : `${label}: 1 이상의 정수여야 합니다.`

/**
 * 편집을 허용하는 키의 **화이트리스트**. 여기 없는 키는 저장되지 않는다.
 *
 * `TRADING_MODE`·`KIS_BASE_URL`은 일부러 빠져 있다 — 사용자가 직접 넣는 값이 아니라
 * `envFile.paperCoherenceUpdates()`가 파생시키는 값이다.
 * LLM 키는 아직 없다(§11-6 미결). `SUPABASE_*` 두 개는 단계 1에서 붙었다 —
 * `engine/mirror/`가 실제로 읽는다.
 */
const FIELDS: Record<string, FieldSpec> = {
  // 후보 GO-2 C1 — KIS 계좌 키 = 활성 4키(엔진이 읽는 1벌 · 화면 직접 저장은 400 — 상태 표시용으로만 둔다) + 보관 10키
  //   (모의·실전 계좌 섹션 · `KIS_PAPER_*` 5 · `KIS_LIVE_*` 5). 활성 만료일(`KIS_APP_KEY_EXPIRES`)은 아래 KEY_EXPIRY_FIELDS 가 낸다.
  //   검증기 원천은 `envFile.kisFieldReason` 1곳(보관 키는 활성 키의 검증기를 재사용 · C1-1). 앱키·시크릿 = secret.
  //   ⛔ 엔진·스크립트에 보관 키 판독을 넣지 마라 — 활성 1벌이 유일한 실행 원천이다(G-LV5 · GO-2 §3).
  //   보관 → 활성 복사는 `envFile.kisVaultSaveUpdates`(저장)·`modeSwitch.ts`(전환) 두 곳뿐이다.
  ...Object.fromEntries(
    [...KIS_ACTIVE_KEYS.filter((k) => k !== 'KIS_APP_KEY_EXPIRES'), ...KIS_VAULT_KEY_LIST].map((k): [string, FieldSpec] => [
      k,
      { secret: isKisSecretSlot(kisSlotOf(k)!.active), validate: (v) => kisFieldReason(k, v) },
    ]),
  ),
  // 후보 AK — 텔레그램 봇 알림. 값 검증은 `TELEGRAM_BOT_RE`·`TELEGRAM_CHAT_RE`(바로 위) 가 한다.
  //
  // ★ **`TELEGRAM_CHAT_ID` 는 `secret: false` 다.** 비밀이 아니고(봇 토큰 없이는 쓸모가 없다),
  //   화면에 값이 보여야 사용자가 오입력을 스스로 찾는다. 가리면 "알림이 안 온다" 의 원인이
  //   토큰인지 chat_id 인지 구분할 방법이 사라진다.
  //   ⛔ `hidden: true` 로도 바꾸지 마라 — 같은 이유다(값을 되돌려주지 않으면 진단이 불가능).
  TELEGRAM_BOT_TOKEN: {
    secret: true,
    validate: (v) =>
      TELEGRAM_BOT_RE.test(v)
        ? null
        : '텔레그램 봇 토큰: BotFather가 준 <숫자>:<영숫자> 형식을 그대로 붙여넣으세요.',
  },
  TELEGRAM_CHAT_ID: {
    secret: false,
    validate: (v) =>
      TELEGRAM_CHAT_RE.test(v)
        ? null
        : '텔레그램 chat_id: 숫자만 입력하세요 (그룹 채팅은 앞에 - 가 붙습니다).',
  },
  // 단계 1 — Supabase 미러. engine/mirror/rest.mjs 가 읽는다.
  SUPABASE_URL: {
    secret: false,
    // http를 허용하면 service_role 키가 평문으로 흐른다. rest.mjs도 기동 시 같은 검사를
    // 하지만, 거기서 걸리면 사용자는 "미러가 안 켜진다"만 보게 된다 — 저장 시점에 막는다.
    validate: (v) =>
      /^https:\/\/[^\s/]+$/.test(v.replace(/\/+$/, ''))
        ? null
        : 'Supabase URL: https://<프로젝트ref>.supabase.co 형식이어야 합니다.',
  },
  // ★ RLS를 우회하는 DB 전권 키다. secret: true — 저장 후 화면으로 내려오지 않는다.
  SUPABASE_SERVICE_ROLE_KEY: { secret: true, validate: secretLike('Supabase service_role 키') },
  // 단계 2 — 모바일 웹 QR 발급에 필수. 공개돼도 되는 값(RLS 위의 전제)이라 secret: false.
  // 다만 화면에는 등록됨/미등록만 표시한다(오타·오설정 시 시각 확인 부담을 줄이는 것보다,
  // 값을 렌더러로 내보내지 않는 규약을 일관되게 지키는 편이 안전하다).
  //
  // ★ anon 칸에 service_role 키가 들어오면 **저장 자체를 거부한다**(§4.4, §11.1).
  //   저장 후 QR로 나가면 브라우저 localStorage에 DB 전권 키가 박히는데, 그 시점에
  //   되돌릴 방법이 없다 — 세션 종료가 아니라 Supabase Dashboard의 키 회전이 필요하다.
  //   반대 방향(service_role 칸에 anon)은 미러가 조용히 안 올라가는 것뿐이라 경고면 족하다.
  SUPABASE_ANON_KEY: {
    secret: false,
    hidden: true,
    validate: (v) => {
      const base = secretLike('Supabase anon 키')(v)
      if (base !== null) return base
      if (supabaseKeyRole(v) === 'service_role') {
        return 'Supabase anon 키: service_role(DB 전권) 키가 들어왔습니다. anon 키가 필요합니다 — Project Settings → API 에서 anon/public 항목을 복사하세요. service_role 키가 웹으로 나가면 데이터베이스 전체가 열립니다.'
      }
      return null
    },
  },
  // 단계 2 — 모바일 웹 뷰어의 배포 주소. QR payload의 앞부분이자 Supabase Redirect URL의
  // 원본이다.
  //
  // **비워 두는 것이 기본이다**(2026-08-13 사용자 결정 — 전원이 같은 배포를 쓴다).
  // 빈 값이면 `qrOnboarding.DEFAULT_WEB_APP_URL`을 쓴다. 이 칸은 자기 Vercel에 따로 배포한
  // 사람을 위한 덮어쓰기다.
  //
  // 끝 슬래시 정규화와 `#`·`?` 거부는 `qrOnboarding.ts`가 한 곳에서 한다 — 다만 저장 시점에도
  // 같은 모양을 요구해야 사용자가 "저장은 됐는데 QR만 안 나온다"를 겪지 않는다.
  WEB_APP_URL: {
    secret: false,
    validate: (v) =>
      /^https:\/\/[^\s/#?]+(\/[^\s#?]*)?$/.test(v.trim())
        ? null
        : '웹 앱 주소: https://<프로젝트>.vercel.app 형식이어야 합니다 (? 나 # 은 넣지 마세요).',
  },
  PREMARKET_LLM_PROVIDER: {
    secret: false,
    validate: (v) =>
      PREMARKET_LLM_PROVIDER_VALUES.includes(v)
        ? null
        : `장전 뉴스 점검: ${PREMARKET_LLM_PROVIDER_VALUES.join(' / ')} 중 하나여야 합니다.`,
  },
  // 후보 DL(Q2) — KRX·DART 인증키. 선택(비움 = 그 기능 꺼짐) · 시크릿(값을 되돌려주지 않는다).
  //   소비자는 `scripts/sector-map.mjs`(KRX · 섹터 지도)·`scripts/dart-disclosures.mjs`(DART · 공시 배제)다.
  KRX_API_KEY: { secret: true, validate: secretLike('KRX 인증키') },
  DART_API_KEY: { secret: true, validate: secretLike('DART 인증키') },
  // 후보 DL(Q1) — 인증키 만료일(선택 · 비시크릿 · 표시·알림 전용). 키 목록의 원천은 `KEY_EXPIRY_FIELDS` 하나.
  ...Object.fromEntries(
    KEY_EXPIRY_FIELDS.map((f): [string, FieldSpec] => [
      f.expiresKey,
      { secret: false, validate: (v) => expiryReason(f.label, v) },
    ]),
  ),
  POLL_HOLDING_SEC: { secret: false, validate: posInt('보유 폴링 주기') },
  POLL_WATCH_SEC: { secret: false, validate: posInt('관심 폴링 주기') },
  KIS_RATE_LIMIT_PER_SEC: {
    secret: false,
    // limiter는 0.1 미만을 0.1로 올려 잡는다(engine/kis/limiter.mjs 의 `perSec`). 화면 값과 실동작이
    // 어긋나지 않게 여기서 막는다. 상향 경고는 아래 `warningsFor`가 따로 붙인다.
    validate: (v) =>
      Number.isFinite(Number(v)) && Number(v) >= 0.1
        ? null
        : '호출 한도: 0.1 이상의 숫자여야 합니다.',
  },
  MAX_DAILY_LOSS_PCT: {
    secret: false,
    // 범위는 engine/risk.mjs의 MIN_SANE_LOSS_PCT(-20) ~ MAX_SANE_LOSS_PCT(-0.5)와 같다.
    // 엔진은 범위를 벗어나면 경고 후 기본값(-5)으로 접는데, 그러면 화면의 값과 실제 한도가
    // 달라진다 — 저장 시점에 거부하는 편이 낫다.
    validate: (v) => {
      const n = Number(v)
      return Number.isFinite(n) && n <= -0.5 && n >= -20
        ? null
        : '일일 손실 한도: -20 ~ -0.5 사이의 **음수**여야 합니다 (예: -5).'
    },
  },
}

// ---------------------------------------------------------------------------
// 읽기
// ---------------------------------------------------------------------------

export interface EnvFieldState {
  set: boolean
  /**
   * 값은 있는데 `FIELDS[key].validate` 를 통과하지 못한다(후보 AL) — **`set` 과 별개 축**이다.
   * 손편집으로 형식이 틀린 값이 들어가면 엔진은 미설정으로 보는데 `set` 만 보면 화면이 침묵한다.
   * ⛔ 새 검증기를 만들지 마라 — 원천은 `FIELDS` 하나다(엔진 정규식과의 동일성은 `G-TG6`).
   */
  invalid: boolean
  /** 시크릿이 아닌 키만 값이 온다. 시크릿은 항상 null이다. */
  value: string | null
}

export interface EnvState {
  exists: boolean
  /** `.env`를 읽지 못했다 — 화면은 이 사유를 그대로 보여주고 편집을 막는다. */
  readError: string | null
  mode: 'paper' | 'live'
  baseUrlMismatch: string | null
  /**
   * 모드 판독 실패 사유(L0 C4-7) — `'거래 모드 판독 불가'`(`.env` TRADING_MODE 오타·빈 값·혼재) 또는
   * `'셸 환경변수 모드 충돌'`(셸 export 가 `.env` 와 다름). 정상이면 null. 원천은 `envFile.ts::modeProblemOf` 1곳 —
   * 렌더러는 이 문자열을 그대로 그린다(⛔ 렌더러가 `.env`·`process.env` 를 읽지 않는다).
   */
  modeProblem: string | null
  /** 데몬 또는 장전 브리핑이 도는 중 — 편집이 잠긴다. */
  locked: boolean
  lockReason: string | null
  missingRequired: string[]
  /**
   * 후보 GO-2 — 키별 상태. KIS 는 보관 10키(`KIS_PAPER_*`·`KIS_LIVE_*`)가 화면 칸이다. **현재 모드 벌의 칸은 활성 키 값으로
   * 판정한다**(Q1 지연 이행 — 이행 전 `.env` 는 보관 벌이 비어 있다 · 활성이 지금 실행 원천이다). 활성 4키도 실려 오지만
   * 표시 전용이다(직접 저장 = 400).
   */
  fields: Record<string, EnvFieldState>
  /**
   * 후보 GO-2 Q1 — 현재 모드 보관 벌이 `.env` 에서 아직 활성 키와 다르다(대개 이행 전이라 비어 있다). 화면 칸은 이미 활성 값으로
   * 보이고, **첫 저장·첫 전환 때 같은 쓰기에서** 보관 벌이 활성 값으로 채워진다(GUI 기동만으로는 `.env` 를 쓰지 않는다).
   * 모드 불명이면 false.
   */
  kisVaultPending: boolean
  /** 현재 모드 계좌에서 보관 값과 활성 값이 다른 필수 키 **이름**(값 없음). 이 칸은 같은 값이라도 다시 저장해야 풀린다. */
  kisVaultConflicts: string[]
  paths: { repo: string; data: string }
}

function buildState(roots: Roots): EnvState {
  const lock = lockReason(roots)
  const base = {
    mode: 'paper' as const,
    baseUrlMismatch: null as string | null,
    modeProblem: null as string | null,
    locked: lock !== null,
    lockReason: lock,
    kisVaultPending: false,
    kisVaultConflicts: [] as string[],
    paths: { repo: roots.repo, data: roots.data },
  }
  let text: string | null
  try {
    text = readEnvText(roots.data)
  } catch (e) {
    // 판독 실패를 "없음"으로 접지 않는다 — 빈 화면을 보고 처음부터 입력하면 저장 시점에
    // 같은 이유로 실패하거나, 최악의 경우 기존 설정을 잃는다.
    return {
      ...base,
      exists: true,
      readError: `.env를 읽을 수 없습니다: ${e instanceof Error ? e.message : String(e)}`,
      missingRequired: [],
      fields: {},
    }
  }

  // GO-2 — 현재 모드(엄격 판독 · .env 없음 = paper · 불명 = null). 현재 모드 보관 벌 칸의 원천은 활성 키다(Q1).
  const strict = text === null ? ({ ok: true, mode: 'paper' } as const) : strictModeOf(text)
  const currentMode = strict.ok ? strict.mode : null
  const fields: Record<string, EnvFieldState> = {}
  for (const [key, spec] of Object.entries(FIELDS)) {
    const raw = text === null ? null : valueOf(text, vaultSourceKey(key, currentMode))
    fields[key] = {
      set: raw !== null,
      invalid: raw !== null && spec.validate(raw) !== null,
      value: spec.secret || spec.hidden ? null : raw,
    }
  }
  return {
    ...base,
    exists: text !== null,
    readError: null,
    mode: text === null ? 'paper' : modeOf(text),
    baseUrlMismatch: text === null ? null : baseUrlMismatch(text),
    modeProblem: text === null ? null : modeProblemOf(roots.data),
    missingRequired: text === null ? [...REQUIRED_KEYS] : missingRequired(text),
    fields,
    kisVaultPending: vaultPending(text),
    kisVaultConflicts: currentMode === null ? [] : vaultConflicts(text, currentMode),
  }
}

// ---------------------------------------------------------------------------
// 쓰기
// ---------------------------------------------------------------------------

type IpcFail = { error: string; code: 400 | 409 | 500 }

/**
 * 지금 `.env`를 고쳐도 되는가. 안 되면 사유.
 *
 * 데몬과 장전 브리핑 **양쪽**을 본다. 브리핑 중 저장을 허용하면 파이프라인이 도는 도중에
 * 앱키가 바뀌어, 실행 중인 자식의 출력에 남은 옛 키가 화면으로 새는 창이 생긴다.
 */
function lockReason(roots: Roots): string | null {
  if (daemonRunning(roots.data)) {
    return '데몬이 가동 중입니다. 설정 변경은 정지 후에만 가능합니다 — 데몬은 기동 시점의 .env로 돌기 때문에, 지금 바꾸면 화면과 실제 주문이 서로 다른 설정을 씁니다.'
  }
  if (premarketRunning()) {
    return '장전 브리핑이 실행 중입니다. 완료 후 변경하십시오 — 지금 바꾸면 계획 생성이 반쪽 설정으로 끝납니다.'
  }
  return null
}

function blockedNow(roots: Roots): IpcFail | null {
  const reason = lockReason(roots)
  return reason ? { error: reason, code: 409 } : null
}

interface SaveResult {
  ok: true
  saved: string[]
  cleared: string[]
  warnings: string[]
}

/**
 * 부분 저장. 렌더러는 **사용자가 실제로 입력한 키만** 보낸다.
 *
 * 시크릿 입력칸이 비어 있는 것은 "지워라"가 아니라 "그대로 둬라"다(현재 값을 보여주지 않으므로
 * 비어 있는 것이 기본 상태다). 삭제는 `null`을 명시적으로 보내야 한다.
 */
function saveEnv(roots: Roots, payload: unknown): SaveResult | IpcFail {
  const blocked = blockedNow(roots)
  if (blocked) return blocked

  const updates = (payload as { updates?: unknown } | null)?.updates
  if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
    return { error: 'updates(object)가 필요합니다.', code: 400 }
  }

  const clean: Record<string, string | null> = {}
  const warnings: string[] = []
  for (const [key, raw] of Object.entries(updates as Record<string, unknown>)) {
    const spec = FIELDS[key]
    // 화이트리스트 밖은 조용히 무시하지 않는다 — 오타 난 키가 "저장됨"으로 보이면 안 된다.
    if (!spec) return { error: `편집할 수 없는 항목입니다: ${key}`, code: 400 }
    if (raw === null) {
      if (isRequired(key)) return { error: `${key}는 필수 항목이라 비울 수 없습니다.`, code: 400 }
      clean[key] = null
      continue
    }
    if (typeof raw !== 'string') return { error: `${key}: 문자열이어야 합니다.`, code: 400 }
    const value = raw.trim()
    if (value === '') return { error: `${key}: 값이 비어 있습니다.`, code: 400 }
    const reason = spec.validate(value)
    if (reason) return { error: reason, code: 400 }
    // 보관 키는 활성 슬롯 이름으로 경고를 고른다(계좌 자릿수 등 · 같은 규칙).
    warnings.push(...warningsFor(kisSlotOf(key)?.active ?? key, value))
    clean[key] = value
  }
  if (Object.keys(clean).length === 0) return { error: '변경할 항목이 없습니다.', code: 400 }

  // 후보 GO C6 · GO-2 C1-2·C1-4 — 활성 키 직접 저장 400 · 모드 불명이면 보관 키 409 · 현재 벌 필수 키 지우기 400.
  //   지우기(null)도 같은 문을 지난다.
  try {
    const modeBlock = modeBoundSaveBlock(readEnvText(roots.data), modeProblemOf(roots.data), clean)
    if (modeBlock) return modeBlock
  } catch (e) {
    return { error: `저장 실패: ${e instanceof Error ? e.message : String(e)}`, code: 500 }
  }

  let derived: Record<string, string>
  let expiryCleared: string[] = []
  let vault: Record<string, string | null> = {}
  try {
    // 모드·주소를 **같은 쓰기에** 얹는다. 나눠 쓰면 그 사이에 어긋난 파일이 남고,
    // 아예 안 쓰면 신규 설치가 KIS_BASE_URL 없이 기동 차단에 걸린다.
    const before = readEnvText(roots.data)
    derived = paperCoherenceUpdates(before)
    // 후보 DL(Q3 · D2) — 키를 바꿨는데 만료일을 같이 적지 않았으면 옛 만료일을 **같은 쓰기에서** 비운다.
    expiryCleared = Object.keys(expiryClearUpdates(before, clean))
    // 후보 GO-2 C1-3·C1-5 — 현재 모드 보관 벌이 바뀌면 활성 키도 **이 같은 쓰기**에서 갱신한다(이행 복사 포함 · 저장값을 이미 반영한다).
    vault = kisVaultSaveUpdates(before, clean)
    writeEnvKeys(roots.data, {
      ...clean,
      ...Object.fromEntries(expiryCleared.map((k) => [k, null])),
      ...vault,
      ...derived,
    })
  } catch (e) {
    // 예외 메시지에 값이 실리지 않게 한다 — formatValue·fs 오류 모두 키 이름까지만 말한다.
    return { error: `저장 실패: ${e instanceof Error ? e.message : String(e)}`, code: 500 }
  }
  if (derived.TRADING_MODE) logModeChange(roots.data, 'TRADING_MODE=paper (설정 저장 시 자동 기록)')
  // 앱키가 바뀌면 마스킹 대상도 바뀐다. 갱신하지 않으면 새 키가 자식 프로세스의 출력에
  // 그대로 실려 화면·로그로 나간다(childProc.ts의 scrub 전제).
  loadMaskTargets(roots.data)
  // 후보 DL — 키·만료일이 바뀐 저장이면 그 자리에서 만료 알림을 평가한다(주기 1시간을 기다리지 않는다 · 중복은 래치가 막는다).
  const written: Record<string, string | null> = { ...clean, ...vault }
  if (KEY_EXPIRY_FIELDS.some((f) => f.key in written || f.expiresKey in written)) checkKeyExpiryNow(roots)

  return {
    ok: true,
    saved: [...new Set([...Object.keys(written).filter((k) => written[k] !== null), ...Object.keys(derived)])],
    cleared: [...new Set([...Object.keys(written).filter((k) => written[k] === null), ...expiryCleared])],
    warnings,
  }
}

/**
 * 거래 모드 (§7.1.2 · 후보 GO-2 C3 — L0 C4-7 의 "live 거부 유지" 를 뒤집었다 · 2026-12-22 사용자 판정).
 *
 * - **요청 모드 ≠ 현재 모드(엄격 판독)** → 양방향 전환(`modeSwitch.ts::runModeSwitch`). 전제 P1~P7 을 main 이 다시 판정한다
 *   (렌더러를 믿지 않는다). ⚠️ 버튼이 있는 것은 live 승인이 아니다 — 첫 실전 전환은 L0 §1 선행 조건 뒤 사용자가 직접 누른다.
 * - **`paper` 요청이고 현재가 live 가 아니다**(paper 그대로 · 모드 판독 불가) → 옛 "주소 정합 정리": 모드·주소 짝만 쓴다
 *   (키·상태 폴더 무접촉). 판독 불가(`lvie` 등)의 수리 출구이기도 하다.
 * - `live` 요청인데 이미 live(또는 모드 불명) → 400(실전 주소를 자동으로 고쳐 넣는 무장은 하지 않는다).
 *
 * `KIS_BASE_URL`을 **같은 쓰기에** 넣는 것이 이 함수의 핵심이다(§7.1.3).
 */
async function setMode(
  roots: Roots,
  payload: unknown,
): Promise<{ ok: true; mode: 'paper'; switched: false } | ModeSwitchOk | ModeSwitchFail | IpcFail> {
  const mode = (payload as { mode?: unknown } | null)?.mode
  if (mode !== 'paper' && mode !== 'live') return { error: "mode는 'paper' 또는 'live' 여야 합니다.", code: 400 }

  let text: string | null
  try {
    text = readEnvText(roots.data)
  } catch (e) {
    return { error: `.env 를 읽을 수 없습니다: ${e instanceof Error ? e.message : String(e)}`, code: 500 }
  }
  const strict = text === null ? ({ ok: true, mode: 'paper' } as const) : strictModeOf(text)
  if (strict.ok && strict.mode !== mode) {
    const r = await runModeSwitch(roots, mode)
    // 활성 앱키가 바뀌었다 — 만료 배너·알림을 그 자리에서 다시 평가한다(주기 1시간을 기다리지 않는다).
    if ('switched' in r) checkKeyExpiryNow(roots)
    return r
  }
  if (mode === 'live') {
    return {
      error: strict.ok
        ? '이미 실전(live) 모드입니다.'
        : '거래 모드를 확정할 수 없어 실전(live)으로 전환하지 않습니다 — .env 의 TRADING_MODE 를 먼저 고치십시오.',
      code: 400,
    }
  }

  // paper 주소 정합 정리(현행) — 데몬·브리핑이 돌면 막는다.
  const blocked = blockedNow(roots)
  if (blocked) return blocked
  try {
    // 두 값을 한 번에 쓴다. 나눠 쓰면 그 사이에 "모드는 paper인데 주소는 실전"인 파일이 남는다.
    writeEnvKeys(roots.data, paperModeUpdates())
  } catch (e) {
    return { error: `저장 실패: ${e instanceof Error ? e.message : String(e)}`, code: 500 }
  }
  // 사고 시 첫 번째 질문이 "언제 바뀌었나"다(§7.1.2). 값이 아니라 사실만 남긴다.
  logModeChange(roots.data, strict.ok ? 'paper 주소 정합 정리' : '모드 판독 불가 → paper 모드·주소 정리(키·상태 폴더 무변경)')
  return { ok: true, mode: 'paper', switched: false }
}

// ---------------------------------------------------------------------------
// 데이터 폴더 (§3.5 · §7.1)
// ---------------------------------------------------------------------------

async function chooseDataFolder(roots: Roots): Promise<{ ok: true; path: string | null } | IpcFail> {
  const blocked = blockedNow(roots)
  if (blocked) return blocked

  const picked = await dialog.showOpenDialog({
    title: '데이터 폴더를 선택하세요 (.env · state · logs 가 저장됩니다)',
    defaultPath: roots.data,
    properties: ['openDirectory', 'createDirectory'],
  })
  // 취소는 실패가 아니다 — path:null로 알린다(화면에 빨간 오류를 띄우지 않는다).
  if (picked.canceled || !picked.filePaths[0]) return { ok: true, path: null }

  // 다이얼로그가 열려 있는 동안 데몬이 떴을 수 있다. 그 상태로 경로를 바꾸면 다음 실행의
  // GUI와 지금 도는 데몬이 서로 다른 state/를 보고, pid 락도 폴더별이라 이중 기동이 된다.
  const blockedAfter = blockedNow(roots)
  if (blockedAfter) return blockedAfter

  const path = picked.filePaths[0]
  const reason = validateDataRoot(path)
  if (reason) return { error: reason, code: 400 }
  saveDataRoot(path)

  // **파일을 옮겨 주지 않는다.** state/를 자동으로 복사하면 두 폴더에 손절선이 갈리고, 어느
  // 쪽이 진짜인지 알 수 없게 된다. 새 폴더가 비어 있으면 온보딩부터 다시 하는 것이 맞다.
  await dialog.showMessageBox({
    type: 'info',
    title: '데이터 폴더 변경됨',
    message: '다음 실행부터 새 폴더를 사용합니다.',
    detail: `${path}\n\n기존 폴더의 .env·state·logs는 옮기지 않았습니다. 이어서 쓰려면 직접 복사한 뒤 앱을 다시 시작하세요.`,
    buttons: ['확인'],
  })
  return { ok: true, path }
}

// ---------------------------------------------------------------------------
// 등록
// ---------------------------------------------------------------------------

export function registerSettings(roots: Roots): void {
  ipcMain.handle(CHANNELS.envRead, () => guard(() => buildState(roots)))
  ipcMain.handle(CHANNELS.envSave, (_e, payload: unknown) => guard(() => saveEnv(roots, payload)))
  // 후보 GO-2 — 전환은 비동기(P6 원격 GET 1건)라 `guard`(동기) 대신 같은 응답 계약의 try/catch 로 접는다.
  ipcMain.handle(CHANNELS.envMode, async (_e, payload: unknown) => {
    try {
      return await setMode(roots, payload)
    } catch (e) {
      return { error: e instanceof Error ? e.message : '모드 전환 중 알 수 없는 오류', code: 500 as const }
    }
  })
  // 미리보기 — 쓰기 0. `{ remote: true }` 일 때만 P6 원격 GET 1건(⛔ 화면 폴링에 켜지 마라 · 전환이 어차피 다시 본다).
  ipcMain.handle(CHANNELS.envModePreview, async (_e, payload: unknown) => {
    try {
      return await previewModeSwitch(roots, { remote: (payload as { remote?: unknown } | null)?.remote === true })
    } catch (e) {
      return { error: e instanceof Error ? e.message : '전환 미리보기 중 알 수 없는 오류', code: 500 as const }
    }
  })

  // 탐색기로 여는 대상은 main이 고정한 데이터 루트뿐이다 — 렌더러가 경로를 지정하면
  // shell.openPath가 임의 경로 실행 표면이 된다.
  ipcMain.handle(CHANNELS.settingsOpenData, async () => {
    const err = await shell.openPath(roots.data)
    return err ? { error: err, code: 500 as const } : { ok: true as const }
  })

  ipcMain.handle(CHANNELS.settingsChooseData, () => chooseDataFolder(roots))

  // 모바일 온보딩 QR (§4.1). **payload는 요청할 때마다 `.env`에서 다시 만든다** — 캐시해 두면
  // 사용자가 설정을 고친 뒤에도 옛 anon 키가 QR로 나간다. 선행 조건·service_role 판별은
  // 순수 모듈이 하고, 여기서는 파일 읽기만 얹는다.
  ipcMain.handle(CHANNELS.qrPayload, () => guard(() => buildQrPayload(readEnvText(roots.data))))
}
