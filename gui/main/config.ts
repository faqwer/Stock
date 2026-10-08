import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'

import { app, dialog } from 'electron'

/**
 * repoRoot(자동매매 리포 루트) 결정 — 스펙 §3의 3단 폴백.
 *   1순위 process.env.STOCK_REPO_ROOT → 2순위 userData/config.json → 3순위 디렉터리 선택 다이얼로그
 *
 * 세 경로 모두 같은 검증을 통과해야 한다. env가 틀렸다고 조용히 진행하지 않는다.
 *
 * dataRoot(런타임 데이터 루트) 결정은 아래 resolveDataRoot — SystemDesign §3.5.
 */

interface Candidate {
  source: string
  path: string
}

/**
 * 두 루트는 다를 수 있다. 설치본에서 코드는 NSIS가 지우는 설치 폴더 안에 있고, 데이터는
 * 그 **밖**에 있다 — 재설치 한 번에 `state/positions.json`이 사라지면 보유 포지션의
 * 손절선이 통째로 없어진다(SystemDesign §3.5).
 */
export interface Roots {
  /**
   * 코드가 사는 곳 — `engine/` · `scripts/` · `supabase/`. 설치본에서는 `resources/`다.
   *
   * **런타임 파일을 여기 쓰지 않는다.** 설치본에서 이곳은 NSIS가 관리하는 영역이라
   * 재설치 한 번에 사라진다(§3.5). `frontend/`는 더 이상 목록에 없다 — 웹은 Supabase를
   * 읽고, 마지막 남아 있던 스냅샷 경로도 단계 2.5 S1에서 데이터 루트로 옮겼다.
   */
  repo: string
  /** 런타임 파일이 사는 곳 — `.env` · `state/` · `logs/` · `cache/` */
  data: string
}

/**
 * 검증 통과면 null, 실패면 사유 문자열(문제된 값 포함).
 *
 * **`.git`은 더 이상 요구하지 않는다 (단계 2.5 S3).** 그 검증의 유일한 근거는
 * `gui/main/webPush.ts`가 스냅샷을 `git add`·`commit`·`push`하던 것이었다 — `.git`이 없으면
 * git이 부모 디렉터리로 올라가 **다른 리포**를 건드리기 때문이었다. 그 파일은 단계 2 S9에서
 * 폐기됐고(웹이 Supabase를 읽게 되어 읽는 사람 없는 데이터를 커밋하고 있었다) 지금
 * `gui/`·`scripts/` 어디에도 git 실행이 없다. 남겨 두면 **설치본 기동만 막는다** — 설치
 * 폴더에는 `.git`이 없다.
 *
 * **`engine/daemon.mjs` 존재 확인은 남긴다.** 패키징이 잘못돼 `extraResources`가 빠졌을 때
 * 조용히 도는 대신 기동 시점에 잡혀야 한다.
 */
function invalidReason(root: string): string | null {
  if (!root.trim()) return '경로가 비어 있습니다'
  if (!existsSync(root)) return `디렉터리가 존재하지 않습니다: ${root}`
  if (!existsSync(join(root, 'engine', 'daemon.mjs'))) {
    return `engine/daemon.mjs 가 없습니다 (자동매매 코드가 아닙니다): ${root}`
  }
  return null
}

/**
 * 데이터 루트 검증. 존재하지 않거나 쓸 수 없으면 **기동을 거부한다**(§3.5).
 *
 * 리포 루트와 달리 내용물을 요구하지 않는다 — 최초 실행에는 state/도 .env도 없는 것이 정상이다.
 */
function invalidDataReason(root: string): string | null {
  if (!root.trim()) return '경로가 비어 있습니다'
  // **engine/paths.mjs와 같은 규칙이어야 한다.** 여기서 통과시킨 값을 데몬이 거부하면
  // GUI는 정상으로 보이는데 기동만 실패한다. 상대경로는 두 프로세스의 cwd가 달라
  // 서로 다른 폴더로 풀린다 — 양쪽 모두 거부한다.
  if (!isAbsolute(root)) return `절대경로가 아닙니다: ${root}`
  let st
  try {
    st = statSync(root)
  } catch {
    return `디렉터리가 존재하지 않습니다: ${root}`
  }
  if (!st.isDirectory()) return `디렉터리가 아닙니다: ${root}`
  try {
    accessSync(root, constants.W_OK)
  } catch {
    return `쓰기 권한이 없습니다: ${root}`
  }
  return null
}

function configFile(): string {
  return join(app.getPath('userData'), 'config.json')
}

interface StoredConfig {
  repoRoot?: unknown
  dataRoot?: unknown
  /** 트레이 숨김 풍선 안내를 이미 보여줬는가(후보 AR ⓐ). 부재 = 아직 안 보여 줌. */
  trayHintShown?: unknown
  /** 절전 방지(후보 AY)를 사용자가 껐는가. `true` 일 때만 꺼짐 — 부재 = 켜짐(기본값). */
  keepAwakeDisabled?: unknown
}

/**
 * 읽기 실패가 "파일이 없음"(ENOENT)인지 판정한다 — 그 경우만 안전하게 새로 쓸 수 있다.
 * 그 밖(EBUSY·백신 잠금·권한 등 일시적 실패)은 **파일이 있는데 못 읽은 것**이라 병합 쓰기의
 * 원본으로 삼으면 안 된다. 순수 함수 — 값 단언 대상(G-AR1).
 */
export function isMissingFileError(e: unknown): boolean {
  return !!(e && typeof e === 'object' && 'code' in e && (e as NodeJS.ErrnoException).code === 'ENOENT')
}

/**
 * JSON 텍스트를 StoredConfig 로 파싱한다. 실패(손상된 JSON)면 `null`. 순수 함수 — 값 단언 대상.
 */
export function parseStoredConfig(raw: string): StoredConfig | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as StoredConfig) : {}
  } catch {
    return null
  }
}

/**
 * 저장된 설정 + 신뢰 가능 여부.
 *
 * `ok: false` 는 **파일은 있는데 읽기·파싱에 실패했다**(EBUSY·백신 잠금·JSON 손상 등)는 뜻이다.
 * 그 위에 병합 쓰기를 하면 `repoRoot`·`dataRoot` 가 지워지고, 다음 기동의 `resolveDataRoot`가
 * 빈 기본 폴더로 조용히 폴백해 08:55 자동 START 데몬이 손절 감시 없이 뜬다. 파일이 아예
 * 없는 것(ENOENT)은 잃을 값이 없으므로 `ok: true` 로 취급한다.
 */
function readConfigResult(): { config: StoredConfig; ok: boolean } {
  let raw: string
  try {
    raw = readFileSync(configFile(), 'utf8')
  } catch (e) {
    return { config: {}, ok: isMissingFileError(e) }
  }
  const parsed = parseStoredConfig(raw)
  return parsed === null ? { config: {}, ok: false } : { config: parsed, ok: true }
}

/** 저장된 설정. 파일이 없거나 깨졌으면 빈 객체 — 다음 순위로 넘어간다. (`saveRoot` 의 기존
 * fail-open 동작 그대로 — 이 함수를 쓰는 경로는 바꾸지 않는다.) */
function readConfig(): StoredConfig {
  return readConfigResult().config
}

function savedRoot(key: keyof StoredConfig): string | null {
  const value = readConfig()[key]
  return typeof value === 'string' && value.trim() ? value : null
}

/**
 * tmp→rename 원자적 쓰기. 저장 중 종료돼도 반쪽 JSON이 남지 않게.
 * **다른 키는 보존한다** — 한 키 저장이 나머지를 지우면 다음 기동이 그 값을 잃는다.
 */
function writeConfig(next: StoredConfig): void {
  const file = configFile()
  try {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    renameSync(tmp, file)
  } catch (e) {
    // 설정 저장 실패는 치명적이지 않다 — 다음 실행에서 다시 물어보면 된다.
    console.error(`[gui] 설정 저장 실패(${file}):`, e instanceof Error ? e.message : e)
  }
}

/** 검증을 통과한 경로만 저장한다. */
function saveRoot(key: keyof StoredConfig, root: string): void {
  writeConfig({ ...readConfig(), [key]: root })
}

/** 트레이 숨김 풍선 안내를 이미 보여줬는가(후보 AR ⓐ · R5-3). */
export function readTrayHintShown(): boolean {
  return readConfig().trayHintShown === true
}

/**
 * 풍선 안내를 보여준 뒤 1회만 표시되도록 플래그를 영속한다. 실패해도 치명적이지 않다(fail-safe).
 *
 * **읽기가 신뢰할 수 없으면(`ok: false`) 쓰지 않고 건너뛴다** — `repoRoot`·`dataRoot` 를 지우는
 * 것보다 안내가 한 번 더 뜨는 편이 낫다(readConfigResult 문서 참고).
 */
export function markTrayHintShown(): void {
  const { config, ok } = readConfigResult()
  if (!ok) {
    console.error(`[gui] 설정 파일을 신뢰할 수 없어 트레이 안내 플래그 저장을 건너뜁니다(${configFile()})`)
    return
  }
  writeConfig({ ...config, trayHintShown: true })
}

/** 절전 방지(후보 AY)가 꺼져 있는가. 읽기 실패·부재 = 켜짐(⛔ 끈 상태를 기본값으로 만들지 마라). */
export function readKeepAwakeDisabled(): boolean {
  return readConfig().keepAwakeDisabled === true
}

/**
 * 절전 방지 토글 저장. 실패 사유 문자열 또는 null.
 * 읽기를 신뢰할 수 없으면 쓰지 않는다 — `repoRoot`·`dataRoot` 를 지우게 된다(readConfigResult 문서).
 * 저장 후 되읽어 확인한다(`writeConfig` 는 실패를 로그로만 남긴다 — 켰다고 믿는 사람이 침묵을 만나지 않게).
 */
export function writeKeepAwakeDisabled(disabled: boolean): string | null {
  const { config, ok } = readConfigResult()
  if (!ok) return `설정 파일을 신뢰할 수 없어 저장하지 않았습니다(${configFile()})`
  const next: StoredConfig = { ...config }
  if (disabled) next.keepAwakeDisabled = true
  else delete next.keepAwakeDisabled
  writeConfig(next)
  return readKeepAwakeDisabled() === disabled ? null : `설정을 저장하지 못했습니다(${configFile()})`
}

async function warn(what: 'repo' | 'data', source: string, reason: string): Promise<void> {
  const spec =
    what === 'repo'
      ? {
          title: '코드 경로가 올바르지 않습니다',
          hint: 'engine/daemon.mjs 가 있는 디렉터리를 선택해 주세요.',
        }
      : {
          title: '데이터 폴더 경로가 올바르지 않습니다',
          hint: '데이터가 없는 폴더로 기동하면 데몬이 보유 종목을 인식하지 못한 채 매매를 시작합니다.\n경로를 확인한 뒤 다시 실행해 주세요.',
        }
  console.error(`[gui] ${what}Root 거부 — ${source}: ${reason}`)
  await dialog.showMessageBox({
    type: 'warning',
    title: spec.title,
    message: `${source}의 경로를 쓸 수 없습니다.`,
    detail: `${reason}\n\n${spec.hint}`,
    buttons: ['확인'],
  })
}

/**
 * 코드 루트(`engine/`·`scripts/`·`supabase/`가 사는 곳)를 정한다.
 *
 * **패키징 여부로 갈린다 (단계 2.5 S3).**
 *
 *   설치본  →  `process.resourcesPath` 하나. **묻지 않는다.**
 *   개발     →  기존 3단 폴백 (STOCK_REPO_ROOT → config.json → 디렉터리 선택)
 *
 * 설치본에서 다이얼로그를 띄우지 않는 이유: 코드가 어디 있는지 **앱이 이미 안다.** 물으면
 * 사용자가 엉뚱한 폴더를 고를 여지만 생기고, 그 폴더의 `engine/`이 설치본과 다른 버전이면
 * "어느 코드가 돌고 있는지 모르는" 상태가 된다. 같은 이유로 설치본은 `config.json`도 읽지
 * 않는다 — 같은 PC의 개발 실행이 저장해 둔 리포 경로가 설치본으로 새면 안 된다.
 *
 * 검증에 실패하면 폴백하지 않고 종료한다. 설치본에서 이 검증이 깨지는 것은 사용자가 고칠 수
 * 있는 문제가 아니라 **패키징 결함**(`extraResources` 누락)이므로, 조용히 다른 경로로
 * 도는 것보다 기동을 막고 사유를 보여주는 편이 낫다.
 *
 * @returns 검증을 통과한 절대 경로. 사용자가 다이얼로그를 취소하면 null(→ 호출부가 앱을 종료한다).
 */
export async function resolveRepoRoot(): Promise<string | null> {
  if (app.isPackaged) {
    const root = resolve(process.resourcesPath)
    const reason = invalidReason(root)
    if (!reason) return root
    await warn('repo', '앱에 동봉된 코드(resources)', reason)
    return null
  }

  const candidates: Candidate[] = []
  const fromEnv = process.env.STOCK_REPO_ROOT
  if (fromEnv) candidates.push({ source: 'STOCK_REPO_ROOT 환경변수', path: fromEnv })
  const fromConfig = savedRoot('repoRoot')
  if (fromConfig) candidates.push({ source: `설정 파일(${configFile()})`, path: fromConfig })

  for (const candidate of candidates) {
    const root = resolve(candidate.path)
    const reason = invalidReason(root)
    if (!reason) return root
    await warn('repo', candidate.source, reason)
  }

  // 3순위: 유효한 경로를 고르거나 취소할 때까지 반복한다.
  for (;;) {
    const picked = await dialog.showOpenDialog({
      title: '자동매매 코드 루트를 선택하세요 (engine/daemon.mjs 가 있는 폴더)',
      properties: ['openDirectory'],
    })
    if (picked.canceled || !picked.filePaths[0]) return null

    const root = resolve(picked.filePaths[0])
    const reason = invalidReason(root)
    if (reason) {
      await warn('repo', '선택한 폴더', reason)
      continue
    }
    saveRoot('repoRoot', root)
    return root
  }
}

/**
 * dataRoot 결정 (SystemDesign §3.5) — `.env`·`state/`·`logs/`·`cache/`가 사는 곳.
 *   1순위 process.env.STOCK_ROOT → 2순위 userData/config.json → 3순위 기본값
 *
 * 기본값은 **설치 폴더 밖**이다: 패키징 실행은 `%LOCALAPPDATA%\StockDaemon`, 개발 실행은
 * 리포 루트(현행 동작 그대로이며 `engine/paths.mjs`의 폴백과 같은 값이다).
 *
 * **명시된 경로가 틀리면 기본값으로 접지 않고 실패한다.** 조용한 폴백은 데몬을 빈 state/로
 * 띄우고, 그 데몬은 보유 종목을 모른 채 매매를 시작한다.
 *
 * 경로 **변경**은 설정 화면이 `saveDataRoot`로 한다(§7.1) — 저장만 하고, 적용은 다음 실행부터다.
 * 이 함수는 기동 시점에 읽기만 한다.
 *
 * @returns 검증을 통과한 절대 경로, 실패면 null(→ 호출부가 앱을 종료한다).
 */
export async function resolveDataRoot(repoRoot: string): Promise<string | null> {
  const candidates: Candidate[] = []
  const fromEnv = process.env.STOCK_ROOT
  if (fromEnv) candidates.push({ source: 'STOCK_ROOT 환경변수', path: fromEnv })
  const fromConfig = savedRoot('dataRoot')
  if (fromConfig) candidates.push({ source: `설정 파일(${configFile()})`, path: fromConfig })

  for (const candidate of candidates) {
    // resolve()로 먼저 절대화하지 않는다 — 상대경로를 GUI의 cwd 기준으로 풀어 버리면
    // 위 검사가 무의미해지고, 데몬은 자기 cwd 기준으로 다른 폴더를 본다.
    const root = candidate.path.trim()
    const reason = invalidDataReason(root)
    if (!reason) return resolve(root)
    await warn('data', candidate.source, reason)
  }

  // **명시된 경로가 하나라도 있었는데 전부 거부됐다면 기본값으로 접지 않는다.** 조용한 폴백은
  // 데몬을 빈 state/로 띄우고, 그 데몬은 보유 종목을 모른 채 매매를 시작한다.
  if (candidates.length > 0) return null

  if (!app.isPackaged) return repoRoot

  // Electron의 getPath에는 localAppData가 없다. 없을 때만 Roaming으로 접는다.
  const base = process.env.LOCALAPPDATA ?? app.getPath('appData')
  const fallback = join(base, 'StockDaemon')
  try {
    // 기본값은 첫 실행에 존재하지 않는 것이 정상이다 — 여기서만 만든다.
    mkdirSync(fallback, { recursive: true })
  } catch (e) {
    await warn('data', '기본 데이터 폴더', `만들 수 없습니다: ${fallback} (${e instanceof Error ? e.message : e})`)
    return null
  }
  return fallback
}

/**
 * 데이터 폴더 후보 검증 — 설정 화면(§7.1)이 선택한 폴더를 저장하기 전에 부른다.
 * 기동 경로와 **같은 규칙**을 쓴다(위 `invalidDataReason`). 통과면 null.
 */
export function validateDataRoot(root: string): string | null {
  return invalidDataReason(root)
}

/**
 * 데이터 폴더를 설정 파일에 기록한다. **적용은 다음 실행부터다** — 이미 뜬 데몬·핸들러가
 * 잡고 있는 경로를 도중에 바꾸면 GUI와 데몬이 서로 다른 `state/`를 보게 된다.
 *
 * 검증(`validateDataRoot`)을 통과한 값만 넘길 것.
 */
export function saveDataRoot(root: string): void {
  saveRoot('dataRoot', resolve(root))
}
