import { chmodSync, existsSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * `.env` 파일의 **순수** 판독·기록 계층 (SystemDesign §7.1.1·§7.1.3).
 *
 * electron을 import하지 않는다 — `daemonControl.ts`(기동 사전검사)와 `settings.ts`(편집 IPC)가
 * 같은 파서를 쓰기 위해서다. 파서가 두 벌이 되면 한쪽만 고쳐져 **기동 차단이 조용히 뚫린다**
 * (`TRADING_MODE="live" # 실전` 같은 형태를 한쪽만 놓치는 식).
 *
 * **값은 이 모듈 밖으로 필요한 만큼만 나간다.** 시크릿 값을 렌더러로 돌려보내지 않는 책임은
 * 호출부(`settings.ts`)에 있고, 여기서는 "무엇이 들어 있는가"를 정확히 답하는 것까지만 한다.
 */

/** `TRADING_MODE` → `KIS_BASE_URL`. 사용자가 URL을 직접 입력하지 않는 이유는 §7.1.3. */
export const BASE_URL_BY_MODE = {
  paper: 'https://openapivts.koreainvestment.com:29443',
  live: 'https://openapi.koreainvestment.com:9443',
} as const

export type TradingMode = keyof typeof BASE_URL_BY_MODE

/** `.env` 한 줄의 해석 결과. 주석·빈 줄·형식 불명은 null. */
interface EnvLine {
  /** `export ` 접두어 — 있으면 보존한다(셸에서 source 하는 사용자가 있다). */
  prefix: string
  key: string
  value: string
}

const LINE_RE = /^(?:(export\s+))?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/

/**
 * 값에서 따옴표와 줄 끝 주석을 벗긴다.
 *
 * `envDeclaresLive`(구 daemonControl)·`loadMaskTargets`(구 webPush → childProc)가 갖고 있던 규칙과
 * **같아야 한다.** 닫히지 않은 따옴표는 나머지 전부를 값으로 본다 — 판독을 포기하지 않는 쪽이
 * live 차단·마스킹 양쪽에서 안전하다.
 */
function unquote(raw: string): string {
  const v = raw.trim()
  const q = v[0]
  if (q === '"' || q === "'") {
    const end = v.indexOf(q, 1)
    return (end > 0 ? v.slice(1, end) : v.slice(1)).trim()
  }
  return v.split('#')[0].trim()
}

function parseLine(raw: string): EnvLine | null {
  const line = raw.trim()
  if (!line || line.startsWith('#')) return null
  const m = LINE_RE.exec(line)
  if (!m) return null
  return { prefix: m[1] ?? '', key: m[2], value: unquote(m[3]) }
}

/**
 * `.env` 원문. 파일이 없으면 null.
 *
 * **읽기 실패(EACCES·EBUSY·EISDIR 등)는 던진다.** 이걸 null로 접으면 두 곳이 위험해진다 —
 * 기동 사전검사는 live 선언을 못 보고 통과시키고, 부분 갱신은 기존 파일을 빈 문자열로 보고
 * **통째로 덮어쓴다.**
 */
export function readEnvText(dataRoot: string): string | null {
  try {
    // BOM을 벗긴다. 메모장이 UTF-8로 저장하면 붙는데, 남겨 두면 **첫 줄만** 파싱에서 빠진다 —
    // 첫 줄이 `TRADING_MODE=live`인 .env가 live 차단을 통과한다.
    return readFileSync(envPath(dataRoot), 'utf8').replace(/^\uFEFF/, '')
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') return null
    throw e
  }
}

export function envPath(dataRoot: string): string {
  return resolve(dataRoot, '.env')
}

/** 같은 키가 여러 번 선언된 경우 **모든** 값. 중복 시 어느 쪽이 유효한지는 파서마다 다르다. */
export function valuesOf(text: string, key: string): string[] {
  const out: string[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = parseLine(raw)
    if (line?.key === key) out.push(line.value)
  }
  return out
}

/**
 * 이게 없으면 아무것도 못 한다 (§7.1.1 표의 "필수" 4종).
 *
 * **설정 UI와 기동 게이트가 같은 목록을 봐야 한다.** 그래서 화면 쪽(`settings.ts`)이 아니라
 * 이 순수 모듈에 둔다 — 데몬 기동 사전검사(`daemonControl.ts`)도 여기서 가져간다.
 */
export const REQUIRED_KEYS = [
  'KIS_APP_KEY',
  'KIS_APP_SECRET',
  'KIS_CANO',
  'KIS_ACNT_PRDT_CD',
] as const

/** 숫자만(계좌번호·상품코드). `settings.ts` 의 화이트리스트와 GO-2 전환 검사(P3)가 같은 검증기를 쓴다. */
export const digits =
  (label: string) =>
  (v: string): string | null =>
    /^\d{1,20}$/.test(v) ? null : `${label}: 숫자만 입력하세요.`

/** 마스킹 하한과 같은 8자다 — 그보다 짧은 값은 `scrub()`이 가려주지 않아 로그로 샌다. */
export const secretLike =
  (label: string) =>
  (v: string): string | null =>
    !/^\S+$/.test(v)
      ? `${label}: 공백 없이 입력하세요.`
      : v.length < 8
        ? `${label}: 8자 이상이어야 합니다. 발급받은 값을 그대로 붙여넣으세요.`
        : null

/** 비어 있는 필수 키. 전부 있으면 빈 배열. */
export function missingRequired(text: string): string[] {
  return REQUIRED_KEYS.filter((k) => valueOf(text, k) === null)
}

/**
 * 유효값이 있는가 — **불리언만** 돌려준다(후보 DO). 값이 호출부로 나오면 안 되는 경로(배너 문구 조립)가 쓴다.
 * 판정은 `valueOf` 와 같다(미선언·빈 값 = 없음).
 */
export function isSet(text: string, key: string): boolean {
  return valueOf(text, key) !== null
}

/** 표시용 유효값. 중복이면 마지막 선언을 쓴다. 미선언·빈 값은 null. */
export function valueOf(text: string, key: string): string | null {
  const all = valuesOf(text, key).filter((v) => v !== '')
  return all.length > 0 ? all[all.length - 1] : null
}

/**
 * Supabase 키의 역할을 **값을 밖으로 내보내지 않고** 판별한다.
 *
 * 오설정이 두 방향으로 난다:
 *   1) service_role 칸에 anon → 미러가 조용히 안 올라간다(RLS 거부, 증상은 하나뿐이라 원인 추적이 어려움)
 *   2) anon 칸에 service_role → **브라우저 localStorage에 DB 전권 키가 들어간다** — 대참사
 *
 * 이 함수는 판별만 한다. 어느 방향을 경고/거부로 처리할지는 정책(`warningsFor`·`settings.ts`)이다.
 * 순수 모듈에 두는 이유는 `settings.ts`가 electron을 import해서 유닛테스트가 불가하기 때문 —
 * `scripts/test-env-config.mjs`가 여기서 이 함수를 검증한다.
 *
 * @returns 'service_role' | 'anon' | null(판별 불가 — 형식이 바뀌었을 수 있다)
 */
export function supabaseKeyRole(value: string): 'service_role' | 'anon' | null {
  // 신형 키 접두어
  if (value.startsWith('sb_secret_')) return 'service_role'
  if (value.startsWith('sb_publishable_')) return 'anon'
  // 구형 JWT — payload의 role 클레임. 서명은 검증하지 않는다(오설정 감지가 목적이다).
  const parts = value.split('.')
  if (parts.length !== 3) return null
  try {
    const role = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))?.role
    return role === 'service_role' || role === 'anon' ? role : null
  } catch {
    return null
  }
}

/**
 * 값 자체는 유효하지만 알려야 하는 것.
 *
 * **막지 않고 알린다.** 계좌번호 자릿수처럼 "거의 항상 8자리지만 단정할 근거가 우리에게 없는"
 * 값은 거부하면 정상 사용자를 못 쓰게 만들 수 있다. 반대로 조용히 넘기면 오타가 주문 시점에야
 * 드러난다 — 그 사이를 경고가 메운다.
 *
 * **경고 문구에 값을 싣지 않는다**(자릿수 같은 파생 정보까지만). 키가 로그·스크린샷으로 샌다.
 *
 * `settings.ts`가 아니라 여기 있는 이유는 electron 없이 부를 수 있어야 하기 때문이다 —
 * anon 칸의 fail-open은 `scripts/test-env-config.mjs`가 잡는다.
 */
export function warningsFor(key: string, value: string): string[] {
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
  // ★ anon 칸은 **판별되지 않은 것도 경고한다**(fail-closed). validate가 막는 것은
  //   'service_role'로 확정된 키뿐인데, 형식이 바뀌어 판별이 null로 떨어지면 미검출
  //   service_role 키가 그대로 저장되고 QR을 타고 브라우저 localStorage로 나간다.
  //   회수 수단은 Supabase 대시보드의 키 회전뿐이다 — 경고가 없는 쪽이 대참사 방향이다.
  if (key === 'SUPABASE_ANON_KEY' && supabaseKeyRole(value) !== 'anon') {
    return [
      'anon 키로 확인되지 않았습니다. 이 값은 QR을 통해 휴대폰 브라우저에 저장됩니다 — service_role(DB 전권) 키라면 데이터베이스 전체가 열립니다. Project Settings → API 의 anon/public 항목이 맞는지 확인하세요.',
    ]
  }
  if (key === 'POLL_HOLDING_SEC' && Number(value) > 60) {
    return [
      `보유 종목 폴링이 ${value}초입니다. 손절 판정이 그만큼 늦어집니다 — 급락 시 손절선을 크게 지나친 가격에 체결될 수 있습니다.`,
    ]
  }
  return []
}

/**
 * `TRADING_MODE=live` 선언이 **하나라도** 있으면 true.
 *
 * 중복 정의 시 "마지막이 이긴다/처음이 이긴다"는 파서마다 다르므로 차단 판정에서는
 * 모호함을 안전한 쪽으로 접는다.
 */
export function declaresLive(text: string): boolean {
  return valuesOf(text, 'TRADING_MODE').some((v) => v.toLowerCase() === 'live')
}

/** 표시용 모드. 값이 없거나 인식 불가면 `paper`다(§7.1.2 — 파싱 실패가 실거래로 흐르지 않는다). */
export function modeOf(text: string): TradingMode {
  return declaresLive(text) ? 'live' : 'paper'
}

/** 비교용 정규화 — `engine/kis/auth.mjs:16`과 같은 규칙(공백 제거 + 끝 슬래시 제거). */
function normalizeUrl(v: string): string {
  return v.trim().replace(/\/$/, '')
}

/**
 * `TRADING_MODE`와 `KIS_BASE_URL`이 어긋났는가 (§7.1.3).
 *
 * **모드는 paper인데 URL이 실전 서버를 가리키면 모의투자인 줄 알고 실제 주문이 나간다.**
 * GUI가 두 값을 함께 쓰므로 정상 경로에서는 어긋날 수 없지만, `.env`를 손으로 고친 경우가
 * 남는다 — 그래서 기동 시점에 다시 본다.
 *
 * @returns 어긋난 사유, 정합하면 null
 */
export function baseUrlMismatch(text: string): string | null {
  const mode = modeOf(text)
  const expected = BASE_URL_BY_MODE[mode]
  const declared = valuesOf(text, 'KIS_BASE_URL').filter((v) => v !== '')
  if (declared.length === 0) {
    return `KIS_BASE_URL이 없습니다. 설정 화면에서 거래 모드를 저장하면 ${mode}용 주소가 자동으로 채워집니다.`
  }
  // 하나라도 어긋나면 막는다. 중복 선언 중 하나만 맞는 상태는 "정합"이 아니다.
  const bad = declared.find((v) => normalizeUrl(v) !== expected)
  if (bad !== undefined) {
    return `TRADING_MODE=${mode} 인데 KIS_BASE_URL이 ${bad} 입니다 (기대값 ${expected}). 모드와 주소가 어긋난 상태로는 기동하지 않습니다.`
  }
  return null
}

// ---------------------------------------------------------------------------
// 모드 원천 1곳 (L0 스펙 C3) — 판정 경로는 `childTradingEnv` 만 쓴다(⛔ 사본 금지)
// ---------------------------------------------------------------------------

/**
 * `TRADING_MODE` **엄격** 판독(C3-1). 선언 0개 = `paper`(현행 승계 — 모의 쪽이 안전 측) ·
 * 1개 이상이면 전부 같은 값이고 소문자·trim 후 `paper`|`live` 여야 한다.
 *
 * `modeOf`(표시용)와 축이 다르다 — 그쪽은 모르는 값을 `paper` 로 접는데, **판정**에서 그렇게 접으면
 * 오타 `lvie` 가 모의로 돌고 `paper`/`live` 혼재가 파서 우선순위에 따라 갈린다. 여기서는 거부한다.
 */
export function strictModeOf(text: string): { ok: true; mode: TradingMode } | { ok: false; reason: string } {
  const all = valuesOf(text, 'TRADING_MODE').map((v) => v.trim().toLowerCase())
  if (all.length === 0) return { ok: true, mode: 'paper' }
  const first = all[0]
  if ((first === 'paper' || first === 'live') && all.every((v) => v === first)) return { ok: true, mode: first }
  return { ok: false, reason: '거래 모드 판독 불가' }
}

// ---------------------------------------------------------------------------
// 후보 GO-2 — 모드 전환 진행 표식(전환 도중 실패·종료 감지)
// ---------------------------------------------------------------------------
//
// 전환은 `state` 이름 변경 → `.env` 쓰기 두 단계라, 그 사이에 멈추면 `.env` 는 옛 모드 그대로 정합이고 상태 폴더만 비어 있다.
// 모드·주소 검사는 이 상태를 못 본다 — 막지 않으면 live → paper 도중 멈춘 다음 날 빈 상태로 **실계좌** 자동 START 가 선다.

const PENDING_FILE = 'mode-switch.pending.json'
export interface PendingSwitch {
  to: TradingMode
  /** 상태 백업 폴더 이름(경로 아님). */
  stateBackup: string
}

/** 이름 변경 **직전**에 쓴다(tmp → rename). 실패하면 던진다 — 표식 없이 전환을 시작하지 않는다. */
export function writePendingSwitch(dataRoot: string, p: PendingSwitch): void {
  const file = resolve(dataRoot, PENDING_FILE)
  writeFileSync(`${file}.tmp`, JSON.stringify(p), 'utf8')
  renameSync(`${file}.tmp`, file)
}

/**
 * 전환·롤백이 끝났을 때 지운다. 지웠으면(또는 없으면) null, 못 지웠으면 사람에게 보일 경고.
 * 남은 표식은 당장은 끝난 전환으로 읽히지만, 나중에 `.env` 를 손으로 옛 모드로 되돌리면 거짓 "미완료" 가 된다.
 */
export function clearPendingSwitch(dataRoot: string): string | null {
  try {
    rmSync(resolve(dataRoot, PENDING_FILE), { force: true })
    return null
  } catch {
    return `전환 진행 표식(${PENDING_FILE})을 지우지 못했습니다 — 전환은 끝났으니 데이터 폴더에서 이 파일만 지우십시오.`
  }
}

/**
 * 전환이 **도중에 멈췄는가**. 멈췄으면 고치는 방법을 담은 문구, 아니면 null.
 * 표식이 있어도 `.env` 가 이미 대상 모드면 끝난 것이고(`.env` 쓰기가 마지막 단계), 백업 폴더가 없으면 되돌릴 것이 없다
 * (이름 변경 전에 멈췄거나 사람이 되돌렸다 — 폴더 이름만 되돌리면 저절로 풀린다). 표식 판독 실패는 막는 쪽이다.
 */
export function pendingSwitchReason(dataRoot: string, currentMode: TradingMode): string | null {
  const file = resolve(dataRoot, PENDING_FILE)
  if (!existsSync(file)) return null
  let p: Partial<PendingSwitch> | null = null
  try {
    p = JSON.parse(readFileSync(file, 'utf8')) as Partial<PendingSwitch> | null
  } catch {
    /* 아래에서 막는다 */
  }
  if (!p || (p.to !== 'paper' && p.to !== 'live') || typeof p.stateBackup !== 'string') {
    return `모드 전환 진행 표식(${PENDING_FILE})을 읽을 수 없습니다 — 데이터 폴더의 state 가 온전한지(백업 state.<모드>-<시각> 이 남았는지) 확인한 뒤 이 파일을 지우십시오.`
  }
  if (p.to === currentMode || !existsSync(resolve(dataRoot, p.stateBackup))) return null
  return `모드 전환이 도중에 멈춰 상태 폴더가 백업(${p.stateBackup})에 남아 있습니다. 데이터 폴더에서 state 폴더가 있으면 이름을 state.old 로 바꾸고, ${p.stateBackup} 의 이름을 state 로 되돌리면 풀립니다. .env 의 모드를 고치거나 백업 폴더를 다른 곳으로 옮기지 마십시오.`
}

/** 셸 값 — 빈 문자열·공백만이면 미설정으로 본다(설정 안 한 셸과 같다). */
function shellNonEmpty(v: string | undefined): string | null {
  const t = (v ?? '').trim()
  return t === '' ? null : t
}

export type ChildTradingEnv =
  | { ok: true; mode: TradingMode; env: { TRADING_MODE: TradingMode; KIS_BASE_URL: string } }
  | { ok: false; reason: string; detail: string }

/**
 * KIS 자식 spawn env 의 **유일한 원천**(C3-2·C3-3). `.env` 에서 파생한 정합 쌍 `{TRADING_MODE, KIS_BASE_URL}` 을 낸다.
 *
 * 자식 spawn env 에 이 둘을 그대로 심으면 `--env-file` 과 프로세스 env 중 **어느 쪽이 이기든 자식이 보는 값이 같다**
 * (둘 다 `.env` 출처). 옛 "paper 고정" 이 지키던 위험(셸 export 로 실전 주소 유출)은 셸 충돌 검사가 거부하고,
 * 통과해도 spawn env 가 덮는다. 사유 문자열은 렌더러 매핑(`BLOCK_CHIP_KEY`·`BLOCK_SECTION`)이 키로 쓴다 —
 * 바꾸면 그쪽과 `G-CZ2` 를 함께 본다. 상세 문구에는 키 이름·모드·주소(시크릿 아님)만 싣는다.
 * paper `.env` 에서 결과는 옛 리터럴(`TRADING_MODE: 'paper'` · 모의 주소)과 **같은 값**이다(G-LV2).
 */
export function childTradingEnv(dataRoot: string, shellEnv: NodeJS.ProcessEnv = process.env): ChildTradingEnv {
  let text: string | null
  try {
    text = readEnvText(dataRoot)
  } catch {
    // 판독 실패를 "없음"·"paper" 로 접으면 live 선언을 못 본 채 자식이 뜬다.
    return {
      reason: '.env 판독 실패',
      ok: false,
      detail: '.env를 읽을 수 없어 TRADING_MODE를 확인하지 못했습니다. 모드가 불명이므로 실행하지 않습니다.',
    }
  }
  if (text === null) {
    return {
      reason: '.env 없음',
      ok: false,
      detail: `데이터 폴더에 .env가 없어 KIS 인증을 할 수 없습니다: ${envPath(dataRoot)}`,
    }
  }
  const m = strictModeOf(text)
  if (!m.ok) {
    return {
      reason: '거래 모드 판독 불가',
      ok: false,
      detail: `.env 의 TRADING_MODE 선언(${valuesOf(text, 'TRADING_MODE').length}개)이 paper 또는 live 한 값으로 읽히지 않습니다(오타·빈 값·서로 다른 값). 모드가 불명이므로 실행하지 않습니다.`,
    }
  }
  const mismatch = baseUrlMismatch(text)
  if (mismatch) return { reason: '모드·주소 불일치', ok: false, detail: mismatch }
  const expected = BASE_URL_BY_MODE[m.mode]
  const shellMode = shellNonEmpty(shellEnv.TRADING_MODE)
  const shellUrl = shellNonEmpty(shellEnv.KIS_BASE_URL)
  const conflicts = [
    shellMode !== null && shellMode.toLowerCase() !== m.mode ? 'TRADING_MODE' : null,
    shellUrl !== null && normalizeUrl(shellUrl) !== expected ? 'KIS_BASE_URL' : null,
    // 계좌 축(L0 리뷰 권고 · `live:`) — spawn env 가 셸을 상속하고 `--env-file` 은 이미 있는 값을 덮지 않아,
    // 셸에 남은 키·계좌가 `.env` 대신 쓰인다(live 에서 다른 계좌로 주문). `.env` 에 없고 셸에만 있어도 거부한다 —
    // `.env` 가 유일한 원천이고 START 도 `missingRequired(.env)` 로 셸-전용 구성을 이미 받지 않는다.
    // 셸에 `.env` 를 source 한 경우(같은 값)는 통과. ⛔ 값을 사유·상세에 싣지 마라 — 키 이름만.
    ...REQUIRED_KEYS.map((k) => {
      const sv = shellNonEmpty(shellEnv[k])
      return sv !== null && sv !== (valueOf(text, k)?.trim() ?? null) ? k : null
    }),
  ].filter((k): k is string => k !== null)
  if (conflicts.length > 0) {
    return {
      reason: '셸 환경변수 모드 충돌',
      ok: false,
      detail: `셸(프로세스) 환경변수 ${conflicts.join('·')} 이 .env(TRADING_MODE=${m.mode})와 다르거나 .env 에 없습니다. 셸에서 export 한 값을 지우고 GUI 를 다시 켜십시오.`,
    }
  }
  // 셸 충돌 검사 뒤 — 앞에 두면 `modeProblemOf` 가 셸 충돌을 못 본다.
  const pending = pendingSwitchReason(dataRoot, m.mode)
  if (pending) return { reason: '모드 전환 미완료', ok: false, detail: pending }
  return { ok: true, mode: m.mode, env: { TRADING_MODE: m.mode, KIS_BASE_URL: expected } }
}

/**
 * 설정 화면 env 상태의 `modeProblem`(C4-7). 모드 판독 축의 실패 사유만 — `.env` 판독 실패·부재·모드/주소 불일치는
 * env 상태에 이미 제 칸(`readError`·`exists`·`baseUrlMismatch`)이 있어 겹치지 않는다. 정상이면 null.
 */
export function modeProblemOf(dataRoot: string, shellEnv: NodeJS.ProcessEnv = process.env): string | null {
  const r = childTradingEnv(dataRoot, shellEnv)
  return !r.ok && (r.reason === '거래 모드 판독 불가' || r.reason === '셸 환경변수 모드 충돌') ? r.reason : null
}

/**
 * 후보 GO-2 — KIS 키는 **보관 2벌 + 활성 1벌**이다(스펙 §1 표). 엔진·스크립트가 읽는 것은 활성 1벌뿐이고
 * (⛔ 엔진에 보관 벌 판독을 넣지 마라), 활성 키를 쓰는 곳은 이 모듈의 두 경로(`kisVaultSaveUpdates` 저장 동기화 ·
 * `modeSwitch.ts` 전환) 뿐이다. 화면은 보관 벌만 편집한다.
 */
export const KIS_ACTIVE_KEYS = [
  'KIS_APP_KEY',
  'KIS_APP_SECRET',
  'KIS_CANO',
  'KIS_ACNT_PRDT_CD',
  'KIS_APP_KEY_EXPIRES',
] as const
export type KisActiveKey = (typeof KIS_ACTIVE_KEYS)[number]

/** 보관 키 이름 표(스펙 §1). `KIS_PAPER_APP_KEY/SECRET` 은 L0 C5 분봉 수집이 이미 읽는 이름 그대로다(판독자 1곳 · G-LV5). */
export const KIS_VAULT_KEYS: Record<TradingMode, Record<KisActiveKey, string>> = {
  paper: {
    KIS_APP_KEY: 'KIS_PAPER_APP_KEY',
    KIS_APP_SECRET: 'KIS_PAPER_APP_SECRET',
    KIS_CANO: 'KIS_PAPER_CANO',
    KIS_ACNT_PRDT_CD: 'KIS_PAPER_ACNT_PRDT_CD',
    KIS_APP_KEY_EXPIRES: 'KIS_PAPER_APP_KEY_EXPIRES',
  },
  live: {
    KIS_APP_KEY: 'KIS_LIVE_APP_KEY',
    KIS_APP_SECRET: 'KIS_LIVE_APP_SECRET',
    KIS_CANO: 'KIS_LIVE_CANO',
    KIS_ACNT_PRDT_CD: 'KIS_LIVE_ACNT_PRDT_CD',
    KIS_APP_KEY_EXPIRES: 'KIS_LIVE_APP_KEY_EXPIRES',
  },
}

const MODE_LABEL: Record<TradingMode, string> = { paper: '모의', live: '실전' }
const SLOT_LABEL: Record<KisActiveKey, string> = {
  KIS_APP_KEY: '앱키',
  KIS_APP_SECRET: '앱시크릿',
  KIS_CANO: '계좌번호',
  KIS_ACNT_PRDT_CD: '상품코드',
  KIS_APP_KEY_EXPIRES: 'KIS 앱키',
}

/** 키 → (보관 모드 · 활성 슬롯). 활성 키면 `mode: null`. KIS 계좌 키가 아니면 null. */
export function kisSlotOf(key: string): { mode: TradingMode | null; active: KisActiveKey } | null {
  if ((KIS_ACTIVE_KEYS as readonly string[]).includes(key)) return { mode: null, active: key as KisActiveKey }
  for (const mode of ['paper', 'live'] as const) {
    for (const active of KIS_ACTIVE_KEYS) if (KIS_VAULT_KEYS[mode][active] === key) return { mode, active }
  }
  return null
}

/** 보관 키 10개(화면 편집 대상 · 화이트리스트 원천). */
export const KIS_VAULT_KEY_LIST: string[] = (['paper', 'live'] as const).flatMap((m) =>
  KIS_ACTIVE_KEYS.map((a) => KIS_VAULT_KEYS[m][a]),
)

/** 앱키·시크릿 슬롯 = 진짜 시크릿(값 미반환 · 마스킹). 계좌·상품코드·만료일은 비시크릿. */
export const isKisSecretSlot = (active: KisActiveKey): boolean => active === 'KIS_APP_KEY' || active === 'KIS_APP_SECRET'

/**
 * KIS 계좌 키(활성·보관 공통)의 형식 사유 — **검증기 원천 1곳**(보관 키는 활성 키의 검증기를 재사용한다 · 스펙 C1-1).
 * 통과면 null. 사유에 값을 싣지 않는다. KIS 계좌 키가 아니면 null(호출부 책임).
 */
export function kisFieldReason(key: string, v: string): string | null {
  const slot = kisSlotOf(key)
  if (!slot) return null
  const label = slot.mode === null ? SLOT_LABEL[slot.active] : `${MODE_LABEL[slot.mode]} ${SLOT_LABEL[slot.active]}`
  switch (slot.active) {
    case 'KIS_APP_KEY':
    case 'KIS_APP_SECRET':
      return secretLike(label)(v)
    case 'KIS_CANO':
    case 'KIS_ACNT_PRDT_CD':
      return digits(label)(v)
    case 'KIS_APP_KEY_EXPIRES':
      return expiryReason(label, v)
  }
}

/** 엄격 모드(.env 없음 = paper · 판독 불가 = null). */
function strictModeOrNull(text: string | null): TradingMode | null {
  if (text === null) return 'paper'
  const m = strictModeOf(text)
  return m.ok ? m.mode : null
}

/**
 * 한 모드 보관 벌의 **표시·판정 값**. 현재 모드 벌은 활성 키 값을 쓴다 — 활성이 실행 원천이고,
 * 지연 이행(Q1) 전에는 보관 벌이 비어 있다. 첫 저장·첫 전환이 같은 쓰기에서 활성 → 보관을 채운다
 * (`vaultMaterializeUpdates`). 쉬는 모드 벌은 보관 키 그대로다.
 */
export function vaultSourceKey(key: string, currentMode: TradingMode | null): string {
  const slot = kisSlotOf(key)
  return slot && slot.mode !== null && slot.mode === currentMode ? slot.active : key
}

/**
 * 현재 모드의 필수 4키 중 활성과 보관이 **둘 다 있는데 다른** 보관 키 이름. 어느 쪽이 맞는지 코드는 모른다
 * (`.env` 를 손으로 고쳤거나 모드 줄만 되돌린 파일) — 저장·전환이 한쪽을 덮어 키를 잃지 않도록 거부하는 데 쓴다.
 */
export function vaultConflicts(text: string | null, currentMode: TradingMode): string[] {
  if (text === null) return []
  return REQUIRED_KEYS.filter((a) => {
    const av = valueOf(text, a)
    const vv = valueOf(text, KIS_VAULT_KEYS[currentMode][a])
    return av !== null && vv !== null && av !== vv
  }).map((a) => KIS_VAULT_KEYS[currentMode][a])
}

/**
 * 이행(Q1 · C1-5) — 현재 모드 보관 벌의 **빈 슬롯**을 활성 값으로 채운다. ⛔ 활성이 비었다고 보관 값을 지우지 마라.
 * 필수 4키의 어긋남(`vaultConflicts`)은 여기 오기 전에 거부된다. 만료일(표시용)만 활성 쪽으로 맞춘다.
 */
export function vaultMaterializeUpdates(text: string | null, currentMode: TradingMode): Record<string, string | null> {
  const out: Record<string, string | null> = {}
  if (text === null) return out
  for (const a of KIS_ACTIVE_KEYS) {
    const vk = KIS_VAULT_KEYS[currentMode][a]
    const av = valueOf(text, a)
    const vv = valueOf(text, vk)
    if (av !== null && vv !== av && (vv === null || a === 'KIS_APP_KEY_EXPIRES')) out[vk] = av
  }
  return out
}

/** 현재 모드 보관 벌이 활성과 다르다(이행 전 · 손편집) — 화면 안내용. 첫 저장·전환이 맞춘다. */
export function vaultPending(text: string | null): boolean {
  const cur = strictModeOrNull(text)
  return cur !== null && (Object.keys(vaultMaterializeUpdates(text, cur)).length > 0 || vaultConflicts(text, cur).length > 0)
}

/**
 * 후보 GO / GO-2 — 설정 저장 중 KIS 계좌 키의 거부 사유. 통과면 null.
 *
 * - 활성 키 5개 직접 저장 = 400(GO-2 C1-2 — 보관 벌에 저장한다 · 활성은 동기화·전환만 쓴다).
 * - 모드 불명(`modeProblemOf` · 엄격 판독 실패)이면 보관 키 저장 409(GO C6 승계 — 어느 벌이 활성과 묶였는지 확정 불가).
 * - 현재 모드 계좌를 저장하는데 활성과 보관이 어긋난 필수 키가 **이번 저장에 없으면** 409(어느 쪽이 맞는지 모른다 · 새로 입력하면 풀린다).
 * - 현재 모드 보관 벌의 필수 4키 지우기 = 400(활성 필수 키가 함께 지워진다 · `REQUIRED_KEYS`).
 * - ⚠️ 옛 GO C4 "paper 에서 `KIS_PAPER_*` 저장 거부" 는 **폐지**다 — 모의 보관 벌은 언제나 저장한다.
 * 사유 문구에 값을 싣지 않는다(키 이름·모드만).
 */
export function modeBoundSaveBlock(
  text: string | null,
  modeProblem: string | null,
  clean: Record<string, string | null>,
): { error: string; code: 400 | 409 } | null {
  const keys = Object.keys(clean)
  const active = keys.filter((k) => kisSlotOf(k)?.mode === null)
  if (active.length > 0) {
    return {
      error: `활성 KIS 키는 직접 저장하지 않습니다 — 보관 벌(모의/실전 계좌)에 저장하십시오. 현재 모드의 계좌에 저장하면 활성 키가 함께 바뀝니다: ${active.join(', ')}`,
      code: 400,
    }
  }
  const vault = keys.filter((k) => kisSlotOf(k)?.mode != null)
  if (vault.length === 0) return null
  const cur = strictModeOrNull(text)
  if (modeProblem !== null || cur === null) {
    const problem = modeProblem ?? '거래 모드 판독 불가'
    // 사유별 안내(리뷰 권고 2) — 셸 충돌은 `.env` 가 아니라 셸에 남은 export 가 원인이다.
    const fix =
      problem === '셸 환경변수 모드 충돌'
        ? '셸(프로세스)에서 export 한 KIS_*·TRADING_MODE 값을 지우고 GUI 를 다시 켜십시오'
        : '.env 의 TRADING_MODE 를 먼저 고치십시오'
    return {
      error: `거래 모드를 확정할 수 없어(${problem}) KIS 앱키·계좌를 저장하지 않습니다 — 어느 계좌가 활성인지 알 수 없습니다. ${fix}: ${vault.join(', ')}`,
      code: 409,
    }
  }
  const requiredCleared = REQUIRED_KEYS.map((k) => KIS_VAULT_KEYS[cur][k]).filter((vk) => clean[vk] === null)
  if (requiredCleared.length > 0) {
    return {
      error: `현재 사용 중인 ${MODE_LABEL[cur]} 계좌의 필수 항목이라 비울 수 없습니다(데몬이 쓰는 활성 키가 함께 지워집니다): ${requiredCleared.join(', ')}`,
      code: 400,
    }
  }
  const touchesCurrent = vault.some((k) => kisSlotOf(k)?.mode === cur)
  const conflicts = touchesCurrent ? vaultConflicts(text, cur).filter((vk) => !(vk in clean)) : []
  if (conflicts.length > 0) {
    return {
      error: `${MODE_LABEL[cur]} 계좌의 보관 값과 지금 쓰는 활성 값이 서로 달라 어느 쪽이 맞는지 알 수 없습니다(.env 를 직접 고친 적이 있는지 확인하십시오). 다음 항목을 이번 저장에 함께 입력하십시오: ${conflicts.join(', ')}`,
      code: 409,
    }
  }
  return null
}

/**
 * GO-2 C1-3·C1-5 — 보관 키 저장의 **같은 쓰기** 갱신분. `modeBoundSaveBlock` 을 통과한 `clean` 만 받는다.
 *
 * 결과 = {현재 모드 이행(보관 := 활성) → 저장값(보관) → 만료일 정리(보관) → 활성 동기화(현재 모드 벌만)}.
 * 호출부는 `{ ...clean, ...이 결과 }` 로 `writeEnvKeys` **한 번**에 쓴다(나눠 쓰면 그 사이 보관 ≠ 활성인 파일이 남는다).
 * 쉬는 모드 벌의 저장은 활성을 건드리지 않는다. 보관 키가 없으면 빈 객체(무의미한 쓰기 0).
 *
 * 만료일 정리(DL Q3 승계): 앱키가 **바뀐** 저장에 그 벌의 만료일이 없으면 옛 만료일을 비운다(거짓 경고 방지).
 */
export function kisVaultSaveUpdates(
  text: string | null,
  clean: Record<string, string | null>,
): Record<string, string | null> {
  const touched = (['paper', 'live'] as const).filter((m) => KIS_ACTIVE_KEYS.some((a) => KIS_VAULT_KEYS[m][a] in clean))
  if (touched.length === 0) return {}
  const cur = strictModeOrNull(text)
  if (cur === null) throw new Error('거래 모드 판독 불가 — 보관 벌을 저장하지 않습니다(modeBoundSaveBlock 을 먼저 지나야 한다)')
  const out: Record<string, string | null> = touched.includes(cur) ? vaultMaterializeUpdates(text, cur) : {}
  for (const m of touched) {
    const keys = KIS_VAULT_KEYS[m]
    for (const a of KIS_ACTIVE_KEYS) if (keys[a] in clean) out[keys[a]] = clean[keys[a]]
    const appKey = keys.KIS_APP_KEY
    const before = text === null ? null : valueOf(text, vaultSourceKey(appKey, cur))
    if (appKey in clean && !(keys.KIS_APP_KEY_EXPIRES in clean) && clean[appKey] !== before && text !== null && [keys.KIS_APP_KEY_EXPIRES, vaultSourceKey(keys.KIS_APP_KEY_EXPIRES, cur)].some((k) => valuesOf(text, k).length > 0)) {
      out[keys.KIS_APP_KEY_EXPIRES] = null
    }
  }
  if (touched.includes(cur)) {
    for (const a of KIS_ACTIVE_KEYS) {
      const vk = KIS_VAULT_KEYS[cur][a]
      if (vk in out) out[a] = out[vk]
      // 활성이 비고 보관만 있던 슬롯(손으로 보관 벌만 채운 .env) — 활성을 채운다.
      else if (text !== null && valueOf(text, a) === null && valueOf(text, vk) !== null) out[a] = valueOf(text, vk)
    }
  }
  return out
}

/** 한 모드의 모드·주소 짝(전환 쓰기용). 주소 리터럴의 소유자가 이 모듈이라 여기 둔다(G-LV3). */
export function modeUpdates(mode: TradingMode): { TRADING_MODE: TradingMode; KIS_BASE_URL: string } {
  return { TRADING_MODE: mode, KIS_BASE_URL: BASE_URL_BY_MODE[mode] }
}

/** 최초 생성·paper 주소 정합 정리의 갱신분(모드·주소 짝). 주소 리터럴의 소유자가 이 모듈이라 여기 둔다. */
export function paperModeUpdates(): { TRADING_MODE: 'paper'; KIS_BASE_URL: string } {
  return { TRADING_MODE: 'paper', KIS_BASE_URL: BASE_URL_BY_MODE.paper }
}

/**
 * `TRADING_MODE`·`KIS_BASE_URL`을 정합 상태로 만드는 갱신분. 이미 맞으면 빈 객체.
 *
 * **어떤 저장이든 이걸 함께 쓴다.** 그러지 않으면 신규 설치가 막다른 길이 된다 — GUI가 만든
 * `.env`에는 편집 화이트리스트 키만 들어가고, `KIS_BASE_URL`이 없으면 기동 게이트가 영구히
 * 막는데(`engine/kis/auth.mjs`도 이 값이 없으면 던진다) 사용자가 GUI로 채울 방법이 없다.
 *
 * **`live` 선언이 있으면 손대지 않는다.** 실전 주소를 자동으로 채워 넣는 것은 사용자가 요청한
 * 적 없는 무장이다. 그 경우의 출구는 화면의 "모의(paper)로 되돌리기" 하나뿐이다.
 */
export function paperCoherenceUpdates(text: string | null): Record<string, string> {
  if (text !== null && declaresLive(text)) return {}
  if (text !== null && valueOf(text, 'TRADING_MODE') !== null && baseUrlMismatch(text) === null) {
    return {}
  }
  // §7.1.2 — 최초 생성 시 TRADING_MODE=paper를 명시적으로 써넣는다. 엔진 기본값에 기대지 않는다.
  return paperModeUpdates()
}

// ---------------------------------------------------------------------------
// 인증키 만료일 (후보 DL · 스펙 §4 A · 표시·알림 전용)
// ---------------------------------------------------------------------------
//
// ⛔ **어떤 실행 경로도 이 값을 읽지 않는다**(START·장전·데몬·스크립트 — 스펙 §5-1 · G-DL5).
//    판독은 GUI main 의 `keyExpiry.ts`(배너·알림)·`settings.ts`(저장) 뿐이다.
// ⛔ 만료일은 사용자가 적은 값이 유일한 원천이다(U1) — KIS 접근 토큰의 24시간 만료와 혼동하지 마라.

/**
 * 만료일을 받는 키 2종. `impact` 는 만료 시 멈추는 것(배너·알림 문구 · 키 값 0).
 * ⛔ DART 는 넣지 마라(2026-11-03 사용자 판정) — OpenDART 화면에 만료일이 없고 유효기간 규정도 공식 확인이 안 된다.
 *    키가 죽으면 2단계 알림의 `📑` 경고 줄이 이미 알린다(`K`).
 */
/*
 * `warnIfMissing` — 키 자체가 비면 배너(후보 DO · 표시 전용). KIS 는 `REQUIRED_KEYS` 라 START 사전검사가 이미 막는다.
 * ⛔ 이 표식을 기동 게이트로 승격하지 마라(`KRX_API_KEY` 는 `REQUIRED_KEYS` 밖 — CLAUDE.md `DN`).
 */
export const KEY_EXPIRY_FIELDS = [
  { key: 'KIS_APP_KEY', expiresKey: 'KIS_APP_KEY_EXPIRES', label: 'KIS 앱키', site: 'KIS 개발자센터', impact: '손절 감시·주문이 멈춥니다', warnIfMissing: false },
  { key: 'KRX_API_KEY', expiresKey: 'KRX_API_KEY_EXPIRES', label: 'KRX 인증키', site: 'KRX Open API', impact: '주도주 L1 주간 판정·섹터 지도가 멈춥니다', warnIfMissing: true },
] as const

export type KeyExpiryField = (typeof KEY_EXPIRY_FIELDS)[number]

/** 문턱(Q4) — 상수다(⛔ 설정으로 빼지 마라 · 스펙 §2 만들지 않는 것). */
export const EXPIRY_SOON_DAYS = 30
export const EXPIRY_URGENT_DAYS = 7

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * A1 — 엄격 `YYYY-MM-DD` + 실재 날짜(UTC 왕복 일치)면 그 문자열 · 빈 값·부재 → `null`(= 경고 없음) ·
 * 그 밖 → `'INVALID'`. ⛔ 손상을 고치지 마라(공백 제거·구분자 치환 금지 — A3).
 */
export function parseExpiry(v: string | null | undefined): string | null | 'INVALID' {
  if (v === null || v === undefined || v === '') return null
  if (!ISO_DATE_RE.test(v)) return 'INVALID'
  const d = new Date(`${v}T00:00:00Z`)
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : 'INVALID'
}

export type ExpiryLevel = 'none' | 'soon' | 'urgent' | 'expired' | 'invalid'

/** 두 KST 날짜 문자열의 달력일 차(b − a). 둘 다 `parseExpiry` 를 통과한 값이어야 한다. */
function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
}

/**
 * A2 — `daysLeft` = 만료일 − 오늘(KST 날짜 문자열 · 달력일). `null` → none · `≤ 0` → expired ·
 * `≤ 7` → urgent · `≤ 30` → soon · 그 밖 none · `'INVALID'` → invalid.
 */
export function expiryStatus(
  expiry: string | null | 'INVALID',
  todayIso: string,
): { level: ExpiryLevel; daysLeft: number | null } {
  if (expiry === null) return { level: 'none', daysLeft: null }
  if (expiry === 'INVALID') return { level: 'invalid', daysLeft: null }
  const daysLeft = dayDiff(todayIso, expiry)
  if (daysLeft <= 0) return { level: 'expired', daysLeft }
  if (daysLeft <= EXPIRY_URGENT_DAYS) return { level: 'urgent', daysLeft }
  if (daysLeft <= EXPIRY_SOON_DAYS) return { level: 'soon', daysLeft }
  return { level: 'none', daysLeft }
}

/** 설정 저장 검증기(A3 — 형식 오류는 저장 거부). 통과면 null. 사유에 값을 싣지 않는다. */
export function expiryReason(label: string, v: string): string | null {
  return parseExpiry(v) === v ? null : `${label} 만료일: YYYY-MM-DD 형식의 실제 날짜여야 합니다 (예: 2027-11-02).`
}

/**
 * D2·Q3 — 키 값이 **바뀐** 저장에서 같은 저장에 그 키의 만료일이 없으면 만료일을 비우는 갱신분.
 * 옛 키의 만료일이 남으면 새 키에 거짓 경고가 선다(거짓 경고가 진짜 경고를 죽인다).
 *
 * - "바뀜" = 갱신분에 그 키가 있고 값이 현재 `.env` 의 유효값과 다르다(삭제 `null` 포함).
 * - 같은 값을 다시 넣은 저장은 바뀜이 아니다(만료일 불변).
 * - 현재 만료일이 이미 없으면 지울 것이 없다(빈 갱신 — 무의미한 쓰기 0).
 *
 * @param text 저장 직전 `.env` 원문(없으면 null)
 * @param updates 검증을 마친 갱신분
 */
export function expiryClearUpdates(
  text: string | null,
  updates: Record<string, string | null>,
): Record<string, null> {
  const out: Record<string, null> = {}
  for (const f of KEY_EXPIRY_FIELDS) {
    if (!(f.key in updates) || f.expiresKey in updates) continue
    const before = text === null ? null : valueOf(text, f.key)
    if (updates[f.key] === before) continue
    if (text !== null && valuesOf(text, f.expiresKey).length > 0) out[f.expiresKey] = null
  }
  return out
}

// ---------------------------------------------------------------------------
// 쓰기
// ---------------------------------------------------------------------------

/** 따옴표 없이 그대로 써도 되는 값(대부분의 키·URL·숫자가 여기 들어온다). */
const BARE_SAFE_RE = /^[A-Za-z0-9_\-.:/@+]+$/

/**
 * 값을 `.env` 표기로 바꾼다. 표현할 수 없는 값은 **던진다** — 조용히 잘라 쓰면
 * 화면에는 저장됐다고 뜨는데 엔진은 다른 값을 읽는다.
 */
function formatValue(key: string, value: string): string {
  if (/[\r\n\0]/.test(value)) throw new Error(`${key}: 줄바꿈·제어문자는 넣을 수 없습니다.`)
  if (BARE_SAFE_RE.test(value)) return value
  if (value.includes('"') || value.includes('\\')) {
    throw new Error(`${key}: 큰따옴표·역슬래시가 포함된 값은 저장할 수 없습니다.`)
  }
  return `"${value}"`
}

/**
 * 지정한 키만 갈아끼운다 (§7.1.1 — 전체를 덮어쓰면 주석과 다른 설정이 날아간다).
 *
 * - `null` 값은 **줄 삭제**다.
 * - 같은 키가 여러 줄에 있으면 첫 줄을 교체하고 **나머지 중복은 지운다.** 남겨 두면 파서에
 *   따라 저장한 값이 무시될 수 있다 — 저장 성공 표시와 실제 동작이 어긋나는 최악의 경우다.
 * - `tmp → rename`. 쓰다가 죽어도 반쪽 `.env`가 남지 않는다(`config.ts:110`과 같은 패턴).
 * - 값은 **호출부가 검증한 것만** 온다. 여기서는 표기 가능성만 본다.
 */
export function writeEnvKeys(dataRoot: string, updates: Record<string, string | null>): void {
  const keys = Object.keys(updates)
  if (keys.length === 0) return

  const original = readEnvText(dataRoot)
  const eol = original?.includes('\r\n') ? '\r\n' : '\n'
  const lines = original === null ? [] : original.split(/\r?\n/)

  // 표기 불가 값은 파일에 손대기 전에 전부 걸러낸다(부분 반영 금지).
  const rendered = new Map<string, string | null>()
  for (const key of keys) {
    const v = updates[key]
    rendered.set(key, v === null ? null : formatValue(key, v))
  }

  const pending = new Set(keys)
  const out: string[] = []
  for (const raw of lines) {
    const parsed = parseLine(raw)
    if (!parsed || !rendered.has(parsed.key)) {
      out.push(raw)
      continue
    }
    const value = rendered.get(parsed.key)
    if (pending.has(parsed.key)) {
      pending.delete(parsed.key)
      if (value !== null) out.push(`${parsed.prefix}${parsed.key}=${value}`)
    }
    // 중복 선언은 버린다(위 주석).
  }

  // 파일 끝 빈 줄을 먼저 정리한다. **추가 키가 없을 때도 해야 한다** — 아래 join이 항상
  // 개행 하나를 더 붙이므로, 교체만 하는 저장을 반복하면 파일 끝 개행이 매번 하나씩 늘어난다.
  while (out.length > 0 && out[out.length - 1].trim() === '') out.pop()
  for (const key of pending) {
    const value = rendered.get(key)
    if (value !== null) out.push(`${key}=${value}`)
  }

  const path = envPath(dataRoot)
  const tmp = `${path}.tmp`
  try {
    // 0600 — 같은 PC의 다른 계정이 앱키를 읽지 못하게. Windows에서는 사실상 무동작이지만
    // 해가 없고, WSL·네트워크 드라이브 등에서는 실제로 걸린다.
    writeFileSync(tmp, `${out.join(eol)}${eol}`, { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, path)
    try {
      chmodSync(path, 0o600)
    } catch {
      /* 파일시스템이 지원하지 않으면 넘어간다 */
    }
  } catch (e) {
    try {
      unlinkSync(tmp)
    } catch {
      /* 이미 없으면 그만 */
    }
    throw e
  }
}
