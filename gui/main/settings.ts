import { appendFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

import { dialog, ipcMain, shell } from 'electron'

import { saveDataRoot, validateDataRoot, type Roots } from './config'
import { daemonRunning, guard, premarketRunning } from './daemonControl'
import {
  BASE_URL_BY_MODE,
  baseUrlMismatch,
  declaresLive,
  missingRequired,
  modeOf,
  paperCoherenceUpdates,
  readEnvText,
  REQUIRED_KEYS,
  supabaseKeyRole,
  valueOf,
  writeEnvKeys,
} from './envFile'
import { loadMaskTargets } from './webPush'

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
  'envRead' | 'envSave' | 'envMode' | 'settingsOpenData' | 'settingsChooseData'
> = {
  envRead: 'env:read',
  envSave: 'env:save',
  envMode: 'env:mode',
  settingsOpenData: 'settings:openDataFolder',
  settingsChooseData: 'settings:chooseDataFolder',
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
   */
  hidden?: boolean
  /** 통과면 null, 실패면 사용자에게 보일 사유. **값을 사유에 넣지 않는다.** */
  validate: (v: string) => string | null
}

/** 필수 여부의 출처는 `envFile.REQUIRED_KEYS` 하나다 — 여기서 다시 적으면 두 목록이 갈라진다. */
const isRequired = (key: string): boolean => (REQUIRED_KEYS as readonly string[]).includes(key)

const nonBlank =
  (label: string) =>
  (v: string): string | null =>
    /^\S+$/.test(v) ? null : `${label}: 공백 없이 입력하세요.`

const digits =
  (label: string) =>
  (v: string): string | null =>
    /^\d{1,20}$/.test(v) ? null : `${label}: 숫자만 입력하세요.`

/** 마스킹 하한과 같은 8자다 — 그보다 짧은 값은 `scrub()`이 가려주지 않아 로그로 샌다. */
const secretLike =
  (label: string) =>
  (v: string): string | null =>
    !/^\S+$/.test(v)
      ? `${label}: 공백 없이 입력하세요.`
      : v.length < 8
        ? `${label}: 8자 이상이어야 합니다. 발급받은 값을 그대로 붙여넣으세요.`
        : null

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
  KIS_APP_KEY: { secret: true, validate: secretLike('앱키') },
  KIS_APP_SECRET: { secret: true, validate: secretLike('앱시크릿') },
  KIS_CANO: { secret: false, validate: digits('계좌번호') },
  KIS_ACNT_PRDT_CD: { secret: false, validate: digits('상품코드') },
  KAKAO_REST_API_KEY: { secret: true, validate: nonBlank('카카오 REST API 키') },
  KAKAO_REFRESH_TOKEN: { secret: true, validate: secretLike('카카오 refresh token') },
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
  POLL_HOLDING_SEC: { secret: false, validate: posInt('보유 폴링 주기') },
  POLL_WATCH_SEC: { secret: false, validate: posInt('관심 폴링 주기') },
  KIS_RATE_LIMIT_PER_SEC: {
    secret: false,
    // limiter는 0.1 미만을 0.1로 올려 잡는다(engine/kis/limiter.mjs:20). 화면 값과 실동작이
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

/**
 * 값 자체는 유효하지만 알려야 하는 것.
 *
 * **막지 않고 알린다.** 계좌번호 자릿수처럼 "거의 항상 8자리지만 단정할 근거가 우리에게 없는"
 * 값은 거부하면 정상 사용자를 못 쓰게 만들 수 있다. 반대로 조용히 넘기면 오타가 주문 시점에야
 * 드러난다 — 그 사이를 경고가 메운다.
 */
function warningsFor(key: string, value: string): string[] {
  if (key === 'KIS_RATE_LIMIT_PER_SEC' && Number(value) > 1) {
    return [
      '모의계좌 실측 한도는 초당 1건입니다. 1을 넘기면 시세 조회가 EGW00201로 실패해 손절 감시에 구멍이 생깁니다(2026-07-29 실측). 실전 계좌로 옮길 때만 올리세요.',
    ]
  }
  if (key === 'KIS_CANO' && value.length !== 8) {
    return [`계좌번호가 ${value.length}자리입니다. KIS 종합계좌번호는 보통 앞 8자리입니다 — 오타가 아닌지 확인하세요.`]
  }
  if (key === 'KIS_ACNT_PRDT_CD' && value.length !== 2) {
    return [`상품코드가 ${value.length}자리입니다. 보통 2자리(예: 01)입니다 — 오타가 아닌지 확인하세요.`]
  }
  if (key === 'SUPABASE_SERVICE_ROLE_KEY') {
    const role = supabaseKeyRole(value)
    if (role === 'anon') {
      return [
        'anon(공개) 키로 보입니다. 데몬은 RLS를 우회해 써야 하므로 service_role 키가 필요합니다 — anon 키로는 쓰기가 전부 거부되고, 화면에는 "미러가 안 올라간다"로만 보입니다. Project Settings → API 에서 service_role 을 복사하세요.',
      ]
    }
    if (role === null) {
      return [
        '키 형식을 알아보지 못했습니다. service_role 키가 맞는지 확인하세요 — 잘못된 키는 기동 시점에야 드러납니다.',
      ]
    }
  }
  if (key === 'POLL_HOLDING_SEC' && Number(value) > 60) {
    return [
      `보유 종목 폴링이 ${value}초입니다. 손절 판정이 그만큼 늦어집니다 — 급락 시 손절선을 크게 지나친 가격에 체결될 수 있습니다.`,
    ]
  }
  return []
}

// ---------------------------------------------------------------------------
// 모드 이력 (§7.1.2)
// ---------------------------------------------------------------------------

/** 전환 이력은 `logs/`에 남긴다(§7.1.2) — 패키징된 앱의 stdout은 어디에도 남지 않는다. */
function logModeChange(dataRoot: string, line: string): void {
  try {
    const dir = resolve(dataRoot, 'logs')
    mkdirSync(dir, { recursive: true })
    appendFileSync(resolve(dir, 'mode-changes.log'), `${new Date().toISOString()} ${line}\n`, 'utf8')
  } catch (e) {
    // 이력 실패로 설정 변경 자체를 되돌리지는 않는다. 사실만 남긴다.
    console.error('[gui] 모드 이력 기록 실패:', e instanceof Error ? e.message : e)
  }
}

// ---------------------------------------------------------------------------
// 읽기
// ---------------------------------------------------------------------------

export interface EnvFieldState {
  set: boolean
  /** 시크릿이 아닌 키만 값이 온다. 시크릿은 항상 null이다. */
  value: string | null
}

export interface EnvState {
  exists: boolean
  /** `.env`를 읽지 못했다 — 화면은 이 사유를 그대로 보여주고 편집을 막는다. */
  readError: string | null
  mode: 'paper' | 'live'
  baseUrlMismatch: string | null
  /** 데몬 또는 장전 브리핑이 도는 중 — 편집이 잠긴다. */
  locked: boolean
  lockReason: string | null
  missingRequired: string[]
  fields: Record<string, EnvFieldState>
  paths: { repo: string; data: string }
}

function buildState(roots: Roots): EnvState {
  const lock = lockReason(roots)
  const base = {
    mode: 'paper' as const,
    baseUrlMismatch: null as string | null,
    locked: lock !== null,
    lockReason: lock,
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

  const fields: Record<string, EnvFieldState> = {}
  for (const [key, spec] of Object.entries(FIELDS)) {
    const raw = text === null ? null : valueOf(text, key)
    fields[key] = { set: raw !== null, value: spec.secret || spec.hidden ? null : raw }
  }
  return {
    ...base,
    exists: text !== null,
    readError: null,
    mode: text === null ? 'paper' : modeOf(text),
    baseUrlMismatch: text === null ? null : baseUrlMismatch(text),
    missingRequired: text === null ? [...REQUIRED_KEYS] : missingRequired(text),
    fields,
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
    warnings.push(...warningsFor(key, value))
    clean[key] = value
  }
  if (Object.keys(clean).length === 0) return { error: '변경할 항목이 없습니다.', code: 400 }

  let derived: Record<string, string>
  try {
    // 모드·주소를 **같은 쓰기에** 얹는다. 나눠 쓰면 그 사이에 어긋난 파일이 남고,
    // 아예 안 쓰면 신규 설치가 KIS_BASE_URL 없이 기동 차단에 걸린다.
    derived = paperCoherenceUpdates(readEnvText(roots.data))
    writeEnvKeys(roots.data, { ...clean, ...derived })
  } catch (e) {
    // 예외 메시지에 값이 실리지 않게 한다 — formatValue·fs 오류 모두 키 이름까지만 말한다.
    return { error: `저장 실패: ${e instanceof Error ? e.message : String(e)}`, code: 500 }
  }
  if (derived.TRADING_MODE) logModeChange(roots.data, 'TRADING_MODE=paper (설정 저장 시 자동 기록)')
  // 앱키가 바뀌면 마스킹 대상도 바뀐다. 갱신하지 않으면 새 키가 자식 프로세스의 출력에
  // 그대로 실려 화면·로그로 나간다(webPush.ts의 전제).
  loadMaskTargets(roots.data)

  return {
    ok: true,
    saved: [...Object.keys(clean).filter((k) => clean[k] !== null), ...Object.keys(derived)],
    cleared: Object.keys(clean).filter((k) => clean[k] === null),
    warnings,
  }
}

/**
 * 거래 모드 전환 (§7.1.2).
 *
 * **GUI는 `live`로 바꾸지 않는다.** 방향에 따라 비대칭인 것은 설계 그대로이되, 단계 0.5의
 * 경계는 여기다:
 * - `live → paper`(및 어긋난 주소 정리): 즉시 허용. 안전한 방향이고, 손으로 `live`를 박아 둔
 *   `.env`를 GUI에서 되돌릴 수 있어야 데몬 기동 차단(§A-4)이 풀린다.
 * - `paper → live`: 거부. GUI는 애초에 live 데몬을 기동하지 않으므로(daemonControl의
 *   `checkStartBlocked`) 여기서 전환만 시켜 주면 **아무것도 기동할 수 없는 상태**가 된다.
 *   실전 전환은 사용자의 명시적 승인과 별도 스펙이 있어야 한다(CLAUDE.md 운영규칙 5).
 *
 * `KIS_BASE_URL`을 **같은 쓰기에** 넣는 것이 이 함수의 핵심이다(§7.1.3).
 */
function setMode(roots: Roots, payload: unknown): { ok: true; mode: 'paper' } | IpcFail {
  const blocked = blockedNow(roots)
  if (blocked) return blocked

  const mode = (payload as { mode?: unknown } | null)?.mode
  if (mode === 'live') {
    return {
      error:
        '실전(live) 전환은 GUI에서 제공하지 않습니다. GUI는 live 데몬을 기동하지 않으므로(안전장치) 전환만 하면 아무것도 실행할 수 없습니다. 실전 전환은 별도 승인·스펙이 필요합니다.',
      code: 409,
    }
  }
  if (mode !== 'paper') return { error: "mode는 'paper'여야 합니다.", code: 400 }

  let wasLive = false
  try {
    const text = readEnvText(roots.data)
    wasLive = text !== null && declaresLive(text)
    // 두 값을 한 번에 쓴다. 나눠 쓰면 그 사이에 "모드는 paper인데 주소는 실전"인 파일이 남는다.
    writeEnvKeys(roots.data, {
      TRADING_MODE: 'paper',
      KIS_BASE_URL: BASE_URL_BY_MODE.paper,
    })
  } catch (e) {
    return { error: `저장 실패: ${e instanceof Error ? e.message : String(e)}`, code: 500 }
  }
  // 사고 시 첫 번째 질문이 "언제 바뀌었나"다(§7.1.2). 값이 아니라 사실만 남긴다.
  logModeChange(roots.data, wasLive ? 'live → paper (사용자 전환)' : 'paper 주소 정합 정리')
  return { ok: true, mode: 'paper' }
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
  ipcMain.handle(CHANNELS.envMode, (_e, payload: unknown) => guard(() => setMode(roots, payload)))

  // 탐색기로 여는 대상은 main이 고정한 데이터 루트뿐이다 — 렌더러가 경로를 지정하면
  // shell.openPath가 임의 경로 실행 표면이 된다.
  ipcMain.handle(CHANNELS.settingsOpenData, async () => {
    const err = await shell.openPath(roots.data)
    return err ? { error: err, code: 500 as const } : { ok: true as const }
  })

  ipcMain.handle(CHANNELS.settingsChooseData, () => chooseDataFolder(roots))
}
